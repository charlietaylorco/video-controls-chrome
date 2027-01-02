/* Extension cards use existing worker actions and local flags, never credentials. */
(() => {
  const create = ({ send, announce, summaries = false }) => {
    const C = globalThis.MVSReaderCore, rows = new Set(), pending = new Set(), statuses = new Map(), statusTimers = new Map();
    const specs = {
      ...(summaries ? { reader: { flags: 'readerSavedUrls', idle: 'Save to Reader', done: 'Open in Reader', working: 'Saving to Reader…',
        path: 'M7 3h10a2 2 0 0 1 2 2v16l-7-4-7 4V5a2 2 0 0 1 2-2Z' } } : {}),
      raindrop: { setting: 'showRaindrop', flags: 'raindropSavedUrls', idle: summaries ? 'Save to Raindrop' : 'Save video to Raindrop', done: 'Saved in Raindrop', working: 'Saving to Raindrop…',
        path: 'M6 19h12a4 4 0 0 0 .7-7.94A7 7 0 0 0 5.2 9.1 5 5 0 0 0 6 19Z' },
      downie: { setting: 'showDownie', flags: 'downieSentUrls', idle: summaries ? 'Open in Downie' : 'Send to Downie', done: 'Sent to Downie', working: 'Sending to Downie…',
        path: 'M12 4v9m-3.5-2.5 3.5 3.5 3.5-3.5M5 18h14' }
    };
    let ready = false, config = {};
    const initialChanges = {};
    const saved = { reader: new Set(), raindrop: new Set(), downie: new Set() };
    const visible = spec => ready && (summaries || config[spec.setting] !== false);
    const readFlags = (action, flags) => { saved[action] = new Set(Object.entries(flags && typeof flags === 'object' ? flags : {}).filter(([, at]) => at).map(([url]) => C.canonical(url)).filter(Boolean)); };
    const isSaved = (action, url) => {
      const flagged = saved[action].has(url);
      return action === 'reader' ? C.readerSaveState(config.readerDocuments?.[url], config.readerDeletedVideos?.[url], flagged).saved : flagged;
    };
    const render = row => {
      for (const [action, button] of Object.entries(row.buttons)) {
        const spec = specs[action], key = `${action}:${row.url}`, busy = pending.has(key);
        button.hidden = !visible(spec);
        button.disabled = !row.enabled || busy;
        const marked = isSaved(action,row.url);
        const label = busy ? spec.working : marked ? spec.done : spec.idle;
        button.title = label; button.setAttribute('aria-label', `${label}: ${row.title}`);
        button.setAttribute('aria-busy', String(busy)); button.dataset.saved = String(marked);
        button.dataset.status = busy ? 'loading' : statuses.get(key) || '';
      }
      row.group.hidden = Object.values(row.buttons).every(button => button.hidden);
    };
    const renderAll = () => rows.forEach(render);
    chrome.storage.local.get({ showRaindrop: true, showDownie: true, raindropSavedUrls: {}, downieSentUrls: {}, ...(summaries ? { readerSavedUrls: {}, readerDocuments: {}, readerDeletedVideos: {} } : {}) }, data => {
      if (chrome.runtime.lastError) { config = { showRaindrop: false, showDownie: false }; ready = true; renderAll(); return; }
      config = { ...data, ...initialChanges }; ready = true;
      for (const [action, spec] of Object.entries(specs)) readFlags(action, config[spec.flags]);
      renderAll();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (summaries) for (const key of ['readerDocuments','readerDeletedVideos']) {
        if (!changes[key]) continue;
        config[key] = changes[key].newValue;
        if (!ready) initialChanges[key] = config[key];
      }
      for (const [action, spec] of Object.entries(specs)) {
        if (changes[spec.setting]) { config[spec.setting] = changes[spec.setting].newValue; if (!ready) initialChanges[spec.setting] = changes[spec.setting].newValue; }
        if (changes[spec.flags]) { readFlags(action, changes[spec.flags].newValue); if (!ready) initialChanges[spec.flags] = changes[spec.flags].newValue; }
      }
      renderAll();
    });
    const failure = (action, reply) => {
      if (globalThis.Watchlater) {
        if (reply.code === 'cancelled') return 'Save cancelled.';
        if (reply.code === 'runtime_error') return 'Could not contact Watchlater. Reopen this page and try again.';
        if (reply.code === 'missing_token' || reply.code === 'unauthorized' || [401,403].includes(reply.status))
          return (reply.code === 'missing_token' ? 'Add' : 'Check') + ' your ' + (action === 'reader' ? 'Reader' : 'Raindrop') + ' token in Settings.';
      }
      if (reply.code === 'request_uncertain' || reply.uncertain) return 'The request could not be confirmed. Check ' + ({ reader: 'Reader', raindrop: 'Raindrop', downie: 'Downie' })[action] + ' before trying again.';
      if (reply.code === 'runtime_error') return 'The extension is unavailable. Reopen this page after reloading the extension.';
      if (action === 'reader') {
        if (reply.code === 'missing_token') return 'Add your Reader token in extension Options.';
        if ([401, 403].includes(reply.status)) return 'Check your Reader token in extension Options.';
        return 'Could not confirm the save. Check Reader before trying again.';
      }
      if (action === 'raindrop') return reply.code === 'missing_token' ? 'Add your Raindrop token in extension Options.'
        : reply.code === 'unauthorized' ? 'Check your Raindrop token in extension Options.' : 'Raindrop save failed. Try again.';
      return 'Could not send to Downie. Check that Downie is installed and its browser prompt is allowed, then try again.';
    };
    const activate = async (row, action) => {
      const key = `${action}:${row.url}`;
      if (!visible(specs[action]) || !row.enabled || !row.group.isConnected || pending.has(key) || C.canonical(row.url) !== row.url) return;
      const origin = row.buttons[action], hadFocus = document.activeElement === origin;
      clearTimeout(statusTimers.get(key)); statuses.delete(key);
      pending.add(key); renderAll();
      const openExisting = action === 'reader' && isSaved(action,row.url);
      const message = { type: 'watch-card-action', action, pageUrl: row.url };
      if (action === 'reader') Object.assign(message, { title: row.title, author: row.author, openExisting });
      const reply = await send(message);
      let opened = false;
      if (openExisting && reply.ok && reply.url?.startsWith('https://read.readwise.io/')) {
        opened = (await send({ type: 'open-reader-url', url: reply.url })).ok;
      }
      pending.delete(key);
      if (reply.ok) saved[action].add(row.url);
      if ([...rows].some(current => current.url === row.url)) {
        statuses.set(key, reply.ok ? 'success' : 'error');
        statusTimers.set(key, setTimeout(() => { statuses.delete(key); statusTimers.delete(key); renderAll(); }, 1400));
      }
      renderAll();
      if (hadFocus && rows.has(row) && row.group.isConnected && !origin.disabled && !origin.hidden && document.activeElement === document.body) origin.focus({ preventScroll: true });
      if (!reply.ok) return announce(failure(action, reply), true, key, row.title);
      const success = { reader: opened ? 'Opened in Reader.' : 'Saved to Reader.', raindrop: 'Saved to Raindrop.', downie: 'Sent to Downie.' };
      const warning = openExisting && !opened ? ' Could not open the Reader tab.' : reply.stateWarning ? ' Local status could not be saved.' : '';
      announce(success[action] + warning, Boolean(warning), key, row.title);
    };
    const attach = (parent, url, { author } = {}) => {
      const group = document.createElement('div'); group.className = 'card-destination-actions'; group.setAttribute('role', 'group'); group.setAttribute('aria-label', summaries ? 'Reader, Raindrop and Downie' : 'Raindrop and Downie'); parent.append(group);
      const row = { group, url, author, title: 'video', enabled: false, buttons: {} }; rows.add(row);
      for (const [action, spec] of Object.entries(specs)) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'destination-action card-destination-action'; button.dataset.action = action;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', spec.path); svg.append(path); button.append(svg); group.append(button); row.buttons[action] = button;
        button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); void activate(row, action); });
      }
      render(row);
      return { update(title, enabled, {author} = row) {
        row.title = title || 'video'; row.enabled = enabled;
        row.author = author;
        render(row);
      }, destroy() {
        row.enabled = false; rows.delete(row);
        // The card and finished-video panel share a status timer for each destination.
        if (!statusTimers.size || [...rows].some(other => other.url === row.url)) return;
        for (const action of Object.keys(specs)) { const key = `${action}:${row.url}`; clearTimeout(statusTimers.get(key)); statusTimers.delete(key); statuses.delete(key); }
      } };
    };
    return { attach };
  };
  globalThis.MVSWatchCardActions = { create };
})();
