/* Isolated-world card UI. No credentials, page events carrying API data, or remote HTML. */
(() => {
  const create = ({ button, getTarget, local = false, onHold = () => {}, onClose = () => {}, onDeleted = () => {}, now = Date.now }) => {
    const C = globalThis.MVSReaderCore, cache = new Map();
    const media = matchMedia('(prefers-color-scheme: dark)');
    let session = null, host, root, ui, intent, leave, theme = 'system', suppressFocus = false, scrollingUntil = 0;
    let clickedSparkle = false;
    const send = message => new Promise(resolve => {
      try { chrome.runtime.sendMessage(message, reply => resolve(chrome.runtime.lastError ? { ok: false, code: 'runtime_error' } : reply || { ok: false, code: 'runtime_error' })); }
      catch { resolve({ ok: false, code: 'runtime_error' }); }
    });
    const pageKey = () => C.pageKey(location.href) || (local && C.youtubeEmbed(location.href));
    const valid = s => {
      const target = getTarget();
      return session === s && target && target.source === s.source && target.source.isConnected &&
        C.canonical(target.videoUrl) === s.url && pageKey() === s.page;
    };
    const owns = event => Boolean(host && event.composedPath().includes(host));
    const close = (focus = false) => {
      clearTimeout(intent); clearTimeout(leave);
      if (!session) return;
      session = null;
      if (host) host.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (focus && button.isConnected) { suppressFocus = true; button.focus(); }
      onClose();
    };
    const node = (tag, text, parent, attrs = {}) => {
      const el = document.createElement(tag); el.textContent = text;
      for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
      parent?.append(el); return el;
    };
    const glyph = (parent, paths) => {
      const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
      for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
      for (const d of paths) { const path = document.createElementNS(ns, 'path'); path.setAttribute('d', d); svg.append(path); } parent.append(svg);
    };
    const applyTheme = () => {
      if (host) host.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
    };
    const place = () => {
      if (!session || !host || host.hidden) return;
      if (!valid(session)) { close(); return; }
      const a = button.getBoundingClientRect(), box = host.getBoundingClientRect();
      if (a.bottom <= 0 || a.top >= innerHeight || a.right <= 0 || a.left >= innerWidth) { close(); return; }
      const gap = 6, margin = 8;
      const top = a.bottom + gap + box.height <= innerHeight - margin ? a.bottom + gap : a.top - gap - box.height;
      host.style.left = `${Math.max(margin, Math.min(a.left, innerWidth - box.width - margin))}px`;
      host.style.top = `${Math.max(margin, Math.min(top, innerHeight - box.height - margin))}px`;
    };
    const errorText = reply => ({
      missing_token: 'Add your Reader token in Extension options.', unauthorized: 'Reader rejected the token. Check Extension options.',
      invalid_sender: 'This card changed. Hover its Reader icon again.', document_changed: 'The Reader document changed. Refresh and review it before deleting.',
      delete_uncertain: 'Deletion could not be confirmed. Refresh to check Reader before trying again.' + (reply.rateLimitSource ? ' ' + C.rateLimitMessage(reply) : ''),
      delete_target_missing: 'The matched Reader document was not found. No DELETE was sent. Refresh to find the current document.',
      delete_not_confirmed: 'Reader did not confirm deletion of this document. Refresh to find its current state.',
      delete_still_present: 'Reader accepted DELETE but still returns this document. Refresh to check its current state; deletion has not been verified.',
      delete_unverified: 'The extension did not verify deletion. Refresh to check Reader before trying again.',
      delete_cache_error: 'Reader confirmed deletion, but local saved indicators could not be cleared. Refresh to check.',
      auth_changed: 'Reader credentials changed. Refresh before continuing.', network_error: 'Reader could not be reached. Try Refresh when connected.',
      runtime_error: 'The extension is unavailable. Copy any unsaved notes before reloading.',
      storage_error: 'Extension storage is unavailable. Try again later.'
    })[reply.code] || (reply.code === 'rate_limited' ? C.rateLimitMessage(reply, now()) : 'Reader could not complete this request. Try Refresh later.');
    const mount = () => {
      if (host) return;
      host = document.createElement('div'); host.id = local ? 'mvs-luna-preview' : 'mvs-reader-card-preview'; host.hidden = true;
      root = host.attachShadow({ mode: 'closed' });
      const style = node('style', '', root);
      style.textContent = `
        .promotion{margin:0 0 8px;border-left:2px solid var(--focus);padding-left:8px;font-size:12px}
        .list-heading{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
        .lists-toggle{display:flex;align-items:center;gap:5px;font-size:12px;padding:2px 7px;border-radius:6px}
        .lists-toggle::after{content:"";width:5px;height:5px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:-3px 2px 0}
        .lists-toggle[aria-expanded=true]{background:var(--hover)}.lists-toggle[aria-expanded=true]::after{transform:rotate(225deg);margin-top:2px}
        .lists label{display:flex;align-items:center;gap:8px;padding:6px;border-radius:6px;cursor:pointer}
        .lists label:hover,.lists label:focus-within{background:var(--hover)}
        .lists input{margin:0;cursor:pointer;flex-shrink:0}.lists small{margin-left:auto;color:var(--muted)}
        .moment{text-decoration:none}.moment span{font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
        :host{position:fixed;z-index:2147483001;width:min(340px,calc(100vw - 16px));height:min(292px,calc(100dvh - 16px));font:13px/1.6 Roboto,Arial,sans-serif;color:var(--fg);color-scheme:light;--bg:#fff;--fg:#202124;--muted:#5f6368;--border:#dadce0;--hover:#e5e7eb;--error:#b3261e;--focus:#8a5b00}
        :host(#mvs-luna-preview){font-family:"Cornelius Sans",Roboto,Arial,sans-serif}
        :host([hidden]){display:none}:host([data-theme=dark]){color-scheme:dark;--bg:#202124;--fg:#f1f3f4;--muted:#bcc1c8;--border:#54575d;--hover:#3c4047;--error:#ffb4ab;--focus:#e8ba62}*{box-sizing:border-box}[hidden]{display:none!important}
        .popover{height:100%;display:grid;grid-template-rows:35px minmax(0,1fr) 29px;border:1px solid var(--border);border-radius:10px;background:var(--bg);box-shadow:0 7px 28px #0003;overflow:hidden}header{display:flex;gap:2px;align-items:center;padding:4px 6px;border-bottom:1px solid var(--border)}header>span{flex:1;min-width:0;font-size:12px;font-weight:600}button,a{font:inherit;color:inherit;cursor:pointer}button{border:0;background:transparent}button:hover,a:hover{background:var(--hover)}button:focus-visible,a:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--focus);outline-offset:-2px}button:disabled{opacity:.4;cursor:default}.icon{display:grid;place-items:center;width:25px;height:25px;border-radius:5px;padding:4px}svg{width:17px;height:17px}.body{padding:10px 12px;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}.title{font-size:12px;font-weight:600;margin:0 0 8px;white-space:pre-wrap}.summary{white-space:pre-wrap;user-select:text}footer{padding:3px 12px;font-size:11px;color:var(--muted);border-top:1px solid var(--border);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.error{color:var(--error)}.confirmation{font-size:12px}.identity{font-size:10px;color:var(--muted);user-select:text}.confirmation p{margin:0 0 8px}.buttons{display:flex;gap:8px;justify-content:flex-end}.small{padding:4px 9px;border:1px solid var(--border);border-radius:14px}.destructive{color:var(--error);border-color:currentColor}
      `;
      const box = node('section', '', root, { class: 'popover', role: 'dialog', 'aria-modal': 'false', 'aria-label': local ? 'Watchlater summary' : 'Reader card summary' });
      const header = node('header', '', box);
      const heading = node('span', local ? 'Watchlater summary' : 'Reader summary', header, {class:'list-heading'});
      const iconButton = (label, paths) => { const el = node('button', '', header, { class: 'icon', type: 'button', title: label, 'aria-label': label }); glyph(el, paths); return el; };
      const body = node('div', '', box, { class: 'body', tabindex: '0' });
      const display = node('div', '', body), title = node('p', '', display, { class: 'title' });
      const promotion = local && node('p','',display,{class:'promotion'});
      const summary = node('div', '', display, { class: 'summary' });
      const status = node('footer', '', box, { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
      const openGlyph = ['M14 3h7v7', 'M10 14 21 3', 'M10 3H4v17h17v-6'];
      ui = { body, display, title, promotion, summary, status, heading };
      if (local) {
        ui.toggle = node('button','Lists',header,{class:'lists-toggle',type:'button','aria-controls':'lists','aria-expanded':'false'});
        ui.lists = node('div','',body,{id:'lists',class:'lists',role:'group','aria-label':'Video lists'});
        ui.toggle.addEventListener('click',()=>{
          if (!session || !valid(session)) return close();
          session.choosing = !session.choosing;
          ui.body.scrollTop = 0;
          renderLocal();
        });
        const open = iconButton('Open Summaries', openGlyph);
        open.addEventListener('click', () => {
          if (session && valid(session)) void send({ type: 'luna-open' });
          close();
        });
      } else {
        mountReaderActions(header, iconButton, openGlyph);
      }
      ui.dismiss = iconButton('Close summary', ['m6 6 12 12', 'M6 18 18 6']);
      ui.dismiss.addEventListener('click', () => close(true));
      host.addEventListener('pointerenter', () => { clearTimeout(leave); onHold(); });
      host.addEventListener('pointerleave', () => scheduleClose());
      host.addEventListener('focusin', () => { clearTimeout(leave); onHold(); });
      root.addEventListener('focusout', event => { if (!root.contains(event.relatedTarget) && event.relatedTarget !== button) scheduleClose(); });
      document.documentElement.append(host); applyTheme();
    };
    const mountReaderActions = (header, iconButton, openGlyph) => {
      const refresh = iconButton('Refresh summary', ['M20 7v5h-5', 'M20 12a8 8 0 1 0-2 5']);
      const link = node('a', '', header, { class: 'icon', title: 'Open in Reader', 'aria-label': 'Open in Reader', target: '_blank', rel: 'noopener noreferrer' });
      glyph(link, openGlyph);
      const trash = iconButton('Delete from Reader', ['M3 6h18', 'M9 6V3h6v3', 'm5 6 1 15h12l1-15', 'M10 10v7', 'M14 10v7']);
      const { body } = ui;
      const confirmation = node('div', '', body, { class: 'confirmation', role: 'alertdialog', 'aria-modal': 'false', 'aria-label': 'Delete this video from Reader?' });
      const deleteTitle = node('p', '', confirmation, { class: 'title' }), identity = node('p', '', confirmation, { class: 'identity' });
      node('p', 'Delete this Reader document, including its highlights and notes? This extension cannot undo deletion. Unsaved local notes in open Reader panels stay in their tabs; copy them before closing or reloading.', confirmation);
      const buttons = node('div', '', confirmation, { class: 'buttons' });
      const cancel = node('button', 'Cancel', buttons, { class: 'small', type: 'button' });
      const confirm = node('button', 'Delete document', buttons, { class: 'small destructive', type: 'button' });
      refresh.addEventListener('click', () => {
        const s = session; if (!s || s.busy || s.confirm) return;
        cache.delete(s.url); void load(s, true);
      });
      trash.addEventListener('click', event => {
        const s = session; if (s?.busy) return;
        if (!s?.doc || !valid(s)) { close(); return; }
        s.confirm = true;
        if (event.metaKey === true) { void remove(); return; }
        render(); cancel.focus();
      });
      cancel.addEventListener('click', () => { if (session) { session.confirm = false; render(); trash.focus(); } });
      confirm.addEventListener('click', () => void remove());
      link.addEventListener('click', event => { if (!session || !valid(session)) { event.preventDefault(); close(); } });
      Object.assign(ui, { refresh, trash, link, confirmation, deleteTitle, identity, cancel, confirm });
    };
    const renderLists = (s,item) => {
      const lists = item.lists || [], count = lists.filter(list=>list.selected).length;
      ui.heading.textContent = s.choosing ? item.title || s.title : 'Watchlater summary';
      ui.heading.title = ui.heading.textContent;
      ui.toggle.hidden = !lists.length;
      ui.toggle.textContent = count ? 'Lists · ' + count : 'Lists';
      ui.toggle.title = lists.filter(list=>list.selected).map(list=>list.name).join(', ') || 'Edit lists';
      ui.toggle.setAttribute('aria-expanded',String(!!s.choosing));
      ui.display.hidden = !!s.choosing;
      ui.lists.hidden = !s.choosing;
      if (!s.choosing) return;
      const key = JSON.stringify([item.job,lists.map(({id,name,hidden})=>[id,name,hidden])]);
      if (key !== s.listKey) {
        s.listKey = key;
        ui.lists.replaceChildren();
        s.checks = lists.map(list=>{
          const label = node('label','',ui.lists);
          const check = node('input','',label,{type:'checkbox'});
          node('span',list.name,label);
          if (list.hidden) node('small','Hidden',label);
          check.addEventListener('change',async event=>{
            if (!event.isTrusted || !valid(s) || getTarget().item.job !== item.job) return close();
            // Keep keyboard focus inside the preview while the write is pending.
            if (check.ariaBusy === 'true') { check.checked = !check.checked; return; }
            const add = check.checked;
            check.ariaBusy = 'true';
            const result = await send({type:'luna-membership',pageUrl:s.url,job:item.job,listId:list.id,add});
            if (!valid(s) || s.listKey !== key) return;
            check.ariaBusy = 'false';
            if (!result.ok) {
              check.checked = !add;
              ui.status.textContent = 'Couldn’t update lists. Reopen the preview to retry.';
            }
          });
          return check;
        });
      }
      lists.forEach((list,i)=>{ if (s.checks[i].ariaBusy !== 'true') s.checks[i].checked = list.selected; });
      ui.status.textContent = 'Changes save automatically';
      ui.status.title = '';
    };
    const renderLocal = () => {
      const item = getTarget()?.item;
      if (!item || item.videoUrl !== session.url) { close(); return; }
      const state = { saved: 'Saved only', queued: 'Queued', captions: 'Reading YouTube captions', translating: 'Translating captions to English', generating: 'Summarising with Luna', failed: 'Open Summaries to retry' }[item.status];
      const text = item.summary || (item.status === 'saved' ? 'Saved without a summary. Choose Generate summary in Summaries when you’re ready.' : item.status === 'failed' ? 'Couldn’t generate this summary.' : 'Your summary will appear here when it’s ready.');
      ui.title.textContent = item.title || session.title;
      const points = globalThis.MVSLunaPoints;
      const promotion = item.promotion?.label;
      ui.promotion.hidden = !promotion;
      ui.promotion.textContent = promotion ? promotion + ' · ' + item.promotion.reason : '';
      const key = JSON.stringify([item.videoUrl, text, item.times]);
      if (ui.localText !== key) {
        ui.localText = key;
        if (points) points.render(ui.summary, item.videoUrl, text, item.times);
        else ui.summary.textContent = text;
      }
      const topic = item.topic ? item.topic[0].toUpperCase() + item.topic.slice(1) : '';
      ui.status.textContent = state || [item.dated && 'May be dated', points?.verdict[item.watch], topic].filter(Boolean).join(' · ') || 'Saved in Summaries';
      ui.status.title = item.why || '';
      renderLists(session,item);
      place();
    };
    const render = () => {
      if (!session || !ui) return;
      const s = session;
      ui.display.hidden = Boolean(s.confirm); ui.confirmation.hidden = !s.confirm;
      ui.title.textContent = s.doc?.title || s.title;
      ui.summary.textContent = s.text || s.doc?.summary || 'Summary not available yet. Reader may still be processing it. Try Refresh later.';
      ui.summary.className = `summary${s.error ? ' error' : ''}`;
      ui.deleteTitle.textContent = s.doc?.title || s.title;
      ui.identity.textContent = `${s.url} · Reader ID: ${s.doc?.id || ''}`;
      ui.refresh.disabled = s.busy || Boolean(s.confirm);
      ui.trash.disabled = s.busy || !s.doc || Boolean(s.confirm);
      ui.link.href = s.doc ? C.readerUrl(s.doc.id) : 'https://read.readwise.io/';
      const status = s.busy ? (s.action === 'delete' ? 'Deleting…' : 'Loading…') : s.error ? 'Check Reader' : s.deleted ? 'Removed from Reader' : s.summaryState === 'pending' ? 'Preparing summary' : s.doc ? 'Saved in Reader' : 'Summary unavailable';
      if (ui.status.textContent !== status) ui.status.textContent = status;
      place();
    };
    const startRequest = (s, action, text, interactive) => {
      s.busy = true; s.action = action; s.holdRequest = interactive; s.error = false; s.text = text;
      // Explicit actions disable/hide the clicked control. Move focus before
      // rendering so native blur cannot turn that request into a hover dismissal.
      // Initial hover reads retain their ordinary leave/cancellation behavior.
      if (interactive) { ui.body.focus({ preventScroll: true }); clearTimeout(leave); }
    };
    const load = async (s, interactive = false) => {
      if (!valid(s) || s.busy || s.confirm) return;
      s.started = true; s.deleted = false;
      startRequest(s, 'read', 'Loading Reader summary…', interactive); render();
      const cached = cache.get(s.url);
      const reply = cached?.expires > now() ? cached.reply : await send({ type: 'reader-card-get', pageUrl: s.page, targetUrl: s.url, lease: s.lease, fresh: interactive });
      if (!valid(s)) { if (session === s) close(); return; }
      s.busy = false; s.holdRequest = false; s.summaryState = reply.summaryState;
      if (!reply.ok) { s.error = true; s.doc = null; s.text = errorText(reply); }
      else {
        s.doc = reply.document && reply.document.videoUrl === s.url && C.validId(reply.document.id) ? reply.document : null;
        s.text = reply.summaryState === 'pending' && !s.doc?.summary ? C.summaryMessage(reply) : s.doc ? '' : reply.code === 'not_saved' ? 'This video is not marked saved in Reader.' : 'This older save could not be linked. Open Reader or use the watch-page Reader panel to find it.';
      }
      cache.delete(s.url);
      if (!['invalid_sender', 'auth_changed', 'runtime_error'].includes(reply.code))
        cache.set(s.url, { reply, expires: now() + (reply.code === 'rate_limited' ? Math.max(1000, (reply.retryAt || now() + 60000) - now()) : reply.ok ? (s.doc?.summary ? 60000 : 15000) : 5000) });
      while (cache.size > 50) cache.delete(cache.keys().next().value);
      render();
      if (s.summaryRefresh) { s.summaryRefresh = false; cache.delete(s.url); void load(s); }
    };
    const remove = async () => {
      const s = session;
      if (!s || s.busy) return; // A repeated activation must not cancel the accepted request.
      if (!s.confirm || !s.doc || !valid(s)) { close(); return; }
      const doc = s.doc;
      startRequest(s, 'delete', 'Checking Reader before deleting…', true);
      s.confirm = false; render();
      const reply = await send({ type: 'reader-card-delete', pageUrl: s.page, targetUrl: s.url, lease: s.lease,
        id: doc.id, confirmed: true, title: doc.title, baseNotes: doc.notes, updatedAt: doc.updatedAt });
      cache.delete(s.url);
      if (!valid(s)) { if (session === s) close(); return; }
      s.busy = false; s.holdRequest = false;
      if (reply.ok && reply.id === doc.id && reply.targetUrl === s.url && reply.deleted === true &&
          reply.deleteStatus === 204 && reply.verifiedAbsent === true) {
        s.doc = null; s.deleted = true; s.text = 'Deleted from Reader.';
        onDeleted(s.url);
      } else {
        s.error = true; s.doc = null; s.deleted = false;
        if (reply.code === 'delete_conflict') {
          s.text = 'Reader changed since the confirmation. Refresh and review the document before choosing Delete again.';
        } else s.text = errorText(reply.ok ? { code: 'delete_unverified' } : reply);
      }
      render();
    };
    const scheduleClose = () => {
      clearTimeout(intent); clearTimeout(leave);
      leave = setTimeout(() => {
        // Implicit departure cannot revoke an accepted control action.
        // Explicit dismissal, navigation, recycled cards and credential changes
        // still close the session and retain all background identity guards.
        if (session?.busy && session.holdRequest) return;
        if (session && !root?.activeElement && button.getRootNode().activeElement !== button) close();
      }, 180);
    };
    const begin = (immediate = false) => {
      clearTimeout(leave);
      if (document.hidden || (!immediate && (clickedSparkle || now() < scrollingUntil))) return;
      const target = getTarget(), url = C.canonical(target?.videoUrl), page = pageKey();
      if (!target?.saved || !target.source?.isConnected || !url || !page) { close(); return; }
      if (session && valid(session) && !immediate) return;
      if (session && valid(session) && host && !host.hidden) { ui.dismiss.focus(); return; }
      clearTimeout(intent);
      if (!session || !valid(session)) {
        close();
        session = { source: target.source, url, page, title: target.title || 'Saved YouTube video', lease: crypto.randomUUID(), busy: false, started: false, doc: null };
      }
      onHold();
      const show = () => {
        const s = session; if (!s || !valid(s)) { close(); return; }
        mount(); host.hidden = false; button.setAttribute('aria-expanded', 'true');
        ui.body.scrollTop = 0;
        if (local) { s.started = true; renderLocal(); }
        else { render(); void load(s); }
        if (immediate && session === s) ui.dismiss.focus();
      };
      if (immediate) show(); else intent = setTimeout(show, 300);
    };
    button.addEventListener('pointerenter', () => { clickedSparkle = suppressFocus = false; begin(); });
    button.addEventListener('pointerleave', scheduleClose);
    button.addEventListener('focusin', () => {
      if (!button.matches(':hover')) clickedSparkle = false;
      if (!suppressFocus) begin();
    });
    button.addEventListener('focusout', () => { suppressFocus = false; scheduleClose(); });
    button.addEventListener('click', () => {
      // A sidebar click leaves the pointer or focus on the sparkle. Saving and
      // generation updates must not reopen its preview underneath the user.
      if (local) clickedSparkle = true;
      close();
    });
    button.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' && getTarget()?.saved) { event.preventDefault(); event.stopPropagation(); begin(true); }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && session && (owns(event) || event.composedPath().includes(button))) {
        event.preventDefault(); event.stopPropagation();
        if (session.choosing) { session.choosing = false; renderLocal(); ui.toggle.focus(); return; }
        if (session.confirm) { session.confirm = false; render(); ui.trash.focus(); } else close(true);
      }
    }, true);
    document.addEventListener('pointerdown', event => { if (session && !owns(event) && !event.composedPath().includes(button)) close(); }, true);
    new MutationObserver(() => { if (session && !valid(session)) close(); }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['href'] });
    for (const event of ['yt-navigate-finish', 'yt-page-data-updated']) document.addEventListener(event, () => { if (session && !valid(session)) close(); });
    window.addEventListener('popstate', () => close());
    window.addEventListener('resize', place);
    window.addEventListener('scroll', event => {
      if (owns(event)) return; // Summary text can scroll without cancelling its preview.
      scrollingUntil = now() + 200;
      if (session && !session.started) close(); else place();
    }, true);
    document.addEventListener('visibilitychange', () => { if (document.hidden) close(); });
    if (!local) chrome.runtime.onMessage.addListener((message, sender, reply) => {
      if (message?.type !== 'reader-card-validate') return;
      const s = session;
      const ok = sender.id === chrome.runtime.id && s && valid(s) && message.lease === s.lease && message.pageUrl === s.page && message.targetUrl === s.url;
      reply({ ok: Boolean(ok), lease: message.lease, pageUrl: message.pageUrl, targetUrl: message.targetUrl });
    });
    chrome.storage.local.get({ readerPanelTheme: 'system' }, data => { theme = ['light', 'dark'].includes(data.readerPanelTheme) ? data.readerPanelTheme : 'system'; applyTheme(); });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.readerPanelTheme) { theme = ['light', 'dark'].includes(changes.readerPanelTheme.newValue) ? changes.readerPanelTheme.newValue : 'system'; applyTheme(); }
      if (local) return;
      if (changes.readerToken) { cache.clear(); close(); }
      if (changes.readerDocumentUpdates) {
        const change = changes.readerDocumentUpdates.newValue;
        if (change) {
          cache.delete(change.videoUrl);
          if (session?.url === change.videoUrl && session.doc?.id === change.id && !session.busy) {
            session.confirm = false; session.doc = null; session.text = 'Reader changed. Refresh before continuing.'; render();
          }
        }
      }
      let invalidated = false;
      if (changes.readerDocuments) {
        const { oldValue = {}, newValue = {} } = changes.readerDocuments;
        for (const [url, entry] of cache) {
          if (oldValue[url]?.id !== newValue[url]?.id && entry.reply.document?.id !== newValue[url]?.id) cache.delete(url);
        }
        if (session?.doc && oldValue[session.url]?.id === session.doc.id && newValue[session.url]?.id !== session.doc.id) invalidated = true;
      }
      if (changes.readerSavedUrls) {
        cache.clear();
        const marked = (flags, url) => Object.entries(flags || {}).some(([key, saved]) => saved && C.canonical(key) === url);
        if (session && marked(changes.readerSavedUrls.oldValue, session.url) && !marked(changes.readerSavedUrls.newValue, session.url)) invalidated = true;
      }
      if (changes.readerSummaryJobs) {
        const { oldValue = {}, newValue = {} } = changes.readerSummaryJobs;
        for (const url of new Set([...Object.keys(oldValue), ...Object.keys(newValue)])) {
          if (JSON.stringify(oldValue[url]) === JSON.stringify(newValue[url])) continue;
          cache.delete(url);
          const s = session, job = newValue[url];
          if (!s || s.url !== url || !valid(s) || s.confirm || s.deleted || !job) continue;
          s.summaryState = job.status;
          if (job.status === 'ready') {
            if (s.busy) s.summaryRefresh = true; else void load(s);
          } else if (!s.busy && !s.doc?.summary) {
            s.error = Boolean(job.code); s.text = job.code ? errorText(job) : C.summaryMessage(job); render();
          }
        }
      }
      // A discovery lookup's own newly linked id must not erase the summary
      // when its storage event arrives after the response. Only invalidate an
      // existing target identity that was actually removed/replaced.
      if (invalidated && session && !session.busy && !session.deleted) {
        session.doc = null; session.confirm = false; session.text = 'Reader changed. Refresh to check its current summary.'; render();
      }
    });
    media.addEventListener('change', () => { if (theme === 'system') applyTheme(); });
    return { close, owns, isActive: () => Boolean(session), update() {
      const target = getTarget();
      if (session && (!valid(session) || (local && !target?.saved))) close();
      if (local && session?.started) renderLocal();
      button.setAttribute('aria-haspopup', target?.saved ? 'dialog' : 'false');
      if (!session) button.setAttribute('aria-expanded', 'false');
      if (target?.saved) button.setAttribute('aria-description', local ? 'Hover or press ArrowDown to preview and edit lists.' : 'Hover or press ArrowDown for the summary. Click to open Reader.');
      else if (local) button.setAttribute('aria-description','Command-click to save without generating a summary.');
      else button.removeAttribute('aria-description');
      if (!session && !suppressFocus && target?.saved && (button.matches(':hover') || button.getRootNode().activeElement === button)) begin();
    } };
  };
  globalThis.MVSReaderCardPreview = { create };
})();
