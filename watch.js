/* Token-free, bounded extension page. All Reader calls go through the worker. */
(() => {
  const C = globalThis.MVSReaderCore, W = globalThis.MVSReaderWatchCore;
  const $ = id => document.getElementById(id), grid = $('videos');
  const feedback = globalThis.MVSWatchFeedback.create({ routine: $('toast'), error: $('error-toast'), live: $('announcements') });
  const rows = new Map(), errors = new Map(), pending = new Set();
  const rememberError = (url, text) => {
    errors.delete(url); errors.set(url, text);
    while (errors.size > 100) errors.delete(errors.keys().next().value);
  };
  let items = [], filter = 'watch', query = '', channelFilter = '', tagFilter = '', cursors = [null], hasNext = false, nextCursor = null, pageRequest = 0, refreshRequest = 0;
  let refreshing = false, loaded = false, reloadTimer, deletion = null, deleting = false, theme = 'system';
  // Request readiness must not hide the last settled view during local search.
  let hasSettledView = false, displayedSearch = false, displayedPage = 1;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const transport = globalThis.MVSWatchTransport;
  let liveRefresh;
  const cloudView = () => ({ filter, query, channel: channelFilter, tag: tagFilter, cursor: cursors.at(-1) });
  const send = message => transport ? transport.send(message) : new Promise(resolve => {
    let settled = false;
    const finish = reply => { if (!settled) { settled = true; clearTimeout(timer); resolve(reply || { ok: false, code: 'runtime_error' }); } };
    const timer = setTimeout(() => finish({ ok: false, code: 'request_uncertain' }), 20000);
    try { chrome.runtime.sendMessage(message, reply => finish(chrome.runtime.lastError ? { ok: false, code: 'runtime_error' } : reply)); }
    catch { finish({ ok: false, code: 'runtime_error' }); }
  });
  const messageFor = result => transport?.messageFor?.(result) || ({ missing_token: 'Add your Reader token in Options, then refresh.', unauthorized: 'Reader rejected the token. Check Options.',
    unlinked: 'Reader ID not retained. Open the video page to link it; this list does not scan Reader history.',
    not_found: 'The matched Reader document is no longer available.', document_changed: 'The document changed. Refresh and review it before trying again.',
    delete_conflict: 'Reader changed since it was checked. Review the current document before choosing Trash again.',
    invalid_confirmation: 'Deletion approval expired or was already used. Choose Trash again to check the current document.',
    delete_target_missing: 'The matched document was not found; no DELETE was sent. Refresh before trying again.',
    delete_not_confirmed: 'Reader did not confirm deletion. Refresh to check its current state.',
    delete_still_present: 'Reader still lists this video. Refresh to check again before retrying.',
    delete_uncertain: 'Deletion could not be confirmed. Refresh to check Reader before trying again.' + (result.rateLimitSource ? ' ' + C.rateLimitMessage(result) : ''),
    delete_unverified: 'The extension did not verify deletion. Refresh before trying again.',
    delete_cache_error: 'Reader confirmed deletion, but local indicators could not be updated. Refresh to check.',
    watch_storage_error: 'Local Recent saves storage is unavailable or full. Reader may already have changed; check Reader before retrying. Free storage and reopen this page.',
    progress_not_applied: 'Reader has not reported 100% progress. Refresh to check before trying again.',
    progress_uncertain: 'Watched status could not be confirmed. Refresh to check Reader before trying again.',
    archive_watched_uncertain: 'Archive and watched could not be confirmed. Refresh to check Reader before trying again.',
    network_error: 'Reader could not be reached. Cached videos are still available.', location_conflict: 'Reader’s location changed. Review its current location before moving again.',
    location_not_applied: 'Reader kept a different location. That destination may not be enabled in your Library.',
    location_uncertain: 'The move could not be confirmed. Refresh before moving again.', location_cache_error: 'Reader changed, but the local list could not be updated. Refresh to check.',
    auth_changed: 'Reader credentials changed. Refresh before continuing.', invalid_sender: 'This extension page is no longer current. Reopen Recent saves.',
    request_uncertain: 'The request could not be confirmed. Refresh before trying again.', runtime_error: 'The extension is unavailable. Reload the extension and reopen Recent saves.'
  })[result.code] || (result.code === 'rate_limited' ? C.rateLimitMessage(result) : 'Reader could not complete this request. Try Refresh.');
  const announce = (text, error = false, key) => feedback.show(text, error, key);
  const cardActions = globalThis.MVSWatchCardActions.create({ send, announce });
  const node = (tag, text, parent, className) => { const n = document.createElement(tag); if (text) n.textContent = text; if (className) n.className = className; parent?.append(n); return n; };
  const icon = (parent, commands) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', commands); svg.append(path); parent.append(svg);
  };
  const menuCurrent = target => loaded && !refreshing && !pending.size && !deletion && items.some(item => item.videoUrl === target.videoUrl && item.readerId === target.id && item.location === target.location && item.status === 'saved');
  const locationMenu = globalThis.MVSWatchLocationMenu.create({ isCurrent: menuCurrent, choose: (target, value, event) => {
    if (value === 'trash') void prepareDelete(target.videoUrl, target.trigger, event.metaKey === true);
    else if (value === 'archive-watched') void mutate(target.videoUrl, 'archive', target.trigger, true);
    else void mutate(target.videoUrl, value, target.trigger);
  } });
  const restoreActionFocus = origin => {
    const active = document.activeElement;
    if (active && active !== document.body && active !== origin && !$('deletion').contains(active) && active.isConnected) return;
    if (origin?.isConnected && !origin.disabled) origin.focus({ preventScroll: true });
    else $('filters').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  };
  const controls = () => {
    $('refresh').disabled = refreshing || pending.size > 0 || Boolean(deletion);
    $('refresh').textContent = refreshing ? 'Refreshing…' : 'Refresh this page';
    $('previous').disabled = !loaded || cursors.length < 2 || pending.size > 0 || Boolean(deletion);
    $('next').disabled = !loaded || !hasNext || pending.size > 0 || Boolean(deletion);
    $('page-label').textContent = `Page ${displayedPage} · ${items.length} ${displayedSearch ? 'match' + (items.length === 1 ? '' : 'es') : 'video' + (items.length === 1 ? '' : 's')}`;
    $('search').disabled = pending.size > 0 || Boolean(deletion);
    $('clear-search').disabled = $('search').disabled || !query && !channelFilter && !tagFilter;
    $('channel-filter').disabled = $('search').disabled;
    $('tag-filter').disabled = $('search').disabled;
    for (const b of $('filters').children) { b.setAttribute('aria-pressed', String(b.dataset.filter === filter)); b.disabled = pending.size > 0 || Boolean(deletion); }
  };
  const undoButton = (parent, videoUrl, className) => {
    const button = node('button', 'Undo', parent, className);
    button.type = 'button';
    button.addEventListener('click', async () => {
      button.disabled = true;
      const result = await send({ type: 'watch-list-undo-delete', videoUrl, id: button.dataset.id });
      await load();
      announce(result.ok ? 'Queued action cancelled.' : 'Could not cancel. Check the current status.', !result.ok);
    });
    return button;
  };
  const actionLabel = job => job.kind === 'refresh' ? 'Refresh summary' : job.markWatched ? 'Archive and mark watched' : job.location ? 'Move to ' + C.locationLabel(job.location) : 'Delete';
  const retryLabel = job => job.state === 'waiting' ? 'Retrying at ' + new Date(job.retryAt).toLocaleTimeString()
    : job.state === 'checking' ? 'Checking result…' : 'Checking Reader…';
  let lastQueue;
  const showQueue = (queue = []) => {
    const panel = $('delete-queue');
    if (!panel) return;
    const signature = JSON.stringify(queue);
    if (signature === lastQueue) return;
    lastQueue = signature;
    panel.hidden = !queue.length;
    const list = $('queue-list');
    list.replaceChildren();
    if (!queue.length) { panel.open = true; return; }
    $('queue-heading').textContent = queue.length === 1 ? '1 pending change' : queue.length + ' pending changes';
    for (const job of queue) {
      const row = node('div', '', list, 'queue-entry');
      const copy = node('div', '', row);
      const title = job.title || job.videoUrl;
      node('strong', title, copy).title = title;
      node('span', actionLabel(job) + ' · ' + retryLabel(job), copy);
      if (job.state === 'waiting') {
        const undo = undoButton(row, job.videoUrl, 'queue-undo');
        undo.dataset.id = job.id;
        undo.setAttribute('aria-label', 'Undo ' + actionLabel(job) + ' for ' + title);
      }
    }
  };
  const makeRow = item => {
    const card = node('article', '', null, 'video'); card.dataset.url = item.videoUrl;
    const mediaBox = node('div', '', card, 'video-media'), thumbnailLink = node('a', '', mediaBox, 'thumbnail-link');
    thumbnailLink.href = item.videoUrl; thumbnailLink.target = '_blank'; thumbnailLink.rel = 'noopener noreferrer';
    const image = node('img', '', thumbnailLink, 'thumbnail');
    const duration = node('span', '', thumbnailLink, 'duration-badge'); duration.hidden = true;
    const thumbnail = globalThis.MVSWatchThumbnail.attach(image, item.videoUrl, { onUnavailable: () => { thumbnailLink.dataset.thumbnailUnavailable = 'true'; } });
    const copy = node('div', '', card, 'video-copy'), heading = node('h2', '', copy), link = node('a', '', heading);
    link.href = item.videoUrl; link.target = '_blank'; link.rel = 'noopener noreferrer';
    const metadata = node('dl', '', copy, 'metadata');
    const field = label => { const group = node('div', '', metadata); node('dt', label, group, 'sr-only'); return node('dd', '', group); };
    const channelLine = field('Channel and tags'); channelLine.className = 'channel-tags';
    const channel = node('button', '', channelLine, 'channel-filter-button'); channel.type = 'button';
    channel.addEventListener('click', () => { const current = items.find(row => row.videoUrl === item.videoUrl); if (loaded && current?.author && !pending.size && !deletion) search.setChannel(current.author); });
    const tagList = node('span', '', channelLine, 'inline-tags'); tagList.hidden = true;
    tagList.setAttribute('role', 'group'); tagList.setAttribute('aria-label', 'Reader tags');
    const locationRow = node('div', '', copy, 'location-row'), move = node('button', '', locationRow, 'location-trigger'); move.type = 'button';
    move.setAttribute('aria-haspopup', 'menu'); move.setAttribute('aria-expanded', 'false'); move.setAttribute('aria-controls', locationMenu.id);
    const locationActions = node('div', '', locationRow, 'location-actions destination-actions');
    locationActions.setAttribute('role', 'group'); locationActions.setAttribute('aria-label', 'Video actions');
    const refresh = node('button', '', locationActions, 'card-refresh destination-action'); refresh.type = 'button';
    icon(refresh, 'M20 7v5h-5M20 12a8 8 0 1 0-2.3 5.7');
    const readerLink = node('a', '', locationActions, 'reader-link destination-action'); readerLink.target = '_blank'; readerLink.rel = 'noopener noreferrer'; readerLink.title = 'Open in Reader';
    icon(readerLink, 'M14 3h7v7M10 14 21 3M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5');
    if (globalThis.Watchlater) {
      const documentButton = node('button', '', locationActions, 'wl-reader-document destination-action');
      documentButton.type = 'button';
      documentButton.title = documentButton.ariaLabel = 'Reader document';
      icon(documentButton, 'M14 2H5a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9ZM14 2v7h7M7 13h10M7 17h6');
      documentButton.onclick = () => {
        const current = items.find(row => row.videoUrl === item.videoUrl);
        if (current && loaded && !deletion && !refreshing) Watchlater.openReader(current);
      };
    }
    const actions = cardActions.attach(locationActions, item.videoUrl);
    const summary = node('p', '', copy, 'summary-text');
    const footer = node('div', '', copy, 'card-footer'), footerDetails = node('div', '', footer, 'footer-details');
    const note = node('p', '', footerDetails, 'row-status'); note.setAttribute('role', 'status');
    const footerMeta = node('div', '', footerDetails, 'footer-meta'), date = node('time', '', footerMeta);
    const footerActions = node('div', '', footer, 'footer-actions');
    const watched = node('button', 'Mark as watched', footerActions, 'card-watched'); watched.type = 'button';
    watched.addEventListener('click', () => void markWatched(item.videoUrl, watched));
    const trash = node('button', '', footerActions, 'card-trash'); trash.type = 'button'; trash.title = 'Delete from Reader';
    icon(trash, 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7');
    trash.addEventListener('click', event => void prepareDelete(item.videoUrl, trash, event.metaKey === true));
    const undo = undoButton(footerActions, item.videoUrl, 'undo-delete');
    const target = () => {
      const current = items.find(row => row.videoUrl === item.videoUrl);
      return current && { videoUrl: current.videoUrl, id: current.readerId, location: current.location, title: current.title, trigger: move };
    };
    move.addEventListener('click', () => { const captured = target(); if (captured) locationMenu.toggle(captured); });
    move.addEventListener('keydown', event => {
      if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); const captured = target(); if (captured) locationMenu.open(captured, event.key === 'ArrowUp' ? 'last' : 'first'); }
    });
    refresh.addEventListener('click', () => void refreshCard(item.videoUrl, refresh));
    const extras = globalThis.MVSWatchExtras?.attach({ card, mediaBox, copy, item, announce, reload: reloadLocal });
    return { card, undo, link, channel, tagList, date, duration, summary, move, readerLink, refresh, watched, trash, note, thumbnailLink, thumbnail, actions, extras };
  };
  const render = () => {
    const order = items.map(item => item.videoUrl);
    for (const url of rows.keys()) if (!order.includes(url)) { rows.get(url).thumbnail.destroy(); rows.get(url).actions.destroy(); rows.get(url).extras?.destroy(); rows.delete(url); }
    const cards = [];
    for (const item of items) {
      let row = rows.get(item.videoUrl); if (!row) { row = makeRow(item); rows.set(item.videoUrl, row); }
      const job = item.queuedAction, queued = Boolean(job && job.state !== 'failed');
      row.card.dataset.queued = String(queued);
      row.undo.hidden = job?.state !== 'waiting';
      row.undo.dataset.id = item.readerId;
      row.undo.setAttribute('aria-label', 'Undo ' + (job ? actionLabel(job) : '') + ' for ' + (item.title || item.videoUrl));
      row.trash.hidden = row.watched.hidden = queued;
      row.undo.disabled = row.undo.hidden;
      row.actions.update(item.title, !queued && loaded && !refreshing && !deletion && !pending.size);
      row.extras?.update(item, loaded && !refreshing && !deletion && !pending.size);
      row.link.textContent = item.title || `YouTube video · ${new URL(item.videoUrl).searchParams.get('v')}`;
      row.thumbnailLink.setAttribute('aria-label', `Watch ${item.title || 'video'} on YouTube`); row.thumbnailLink.title = 'Open on YouTube';
      row.channel.textContent = item.author || 'Not retained';
      row.channel.disabled = !item.author || !loaded || pending.size > 0 || Boolean(deletion);
      row.channel.setAttribute('aria-label', item.author ? `Filter by exact channel: ${item.author}` : 'Channel not retained');
      const tags = item.status === 'saved' ? [...new Set(W.tags(item.tags).map(tag => tag.trim()))] : [];
      const tagKey = JSON.stringify(tags);
      if (row.tagList.dataset.key !== tagKey) {
        row.tagList.dataset.key = tagKey; row.tagList.replaceChildren();
        if (tags.length) {
          const symbol = node('span', '', row.tagList, 'tag-symbol');
          icon(symbol, 'M20 13 13 20a2 2 0 0 1-3 0L2 12V3h9l9 8a2 2 0 0 1 0 2ZM7 7h.01');
          for (const tag of tags) {
            const button = node('button', tag, row.tagList, 'tag-filter-button'); button.type = 'button';
            button.setAttribute('aria-label', `Filter by exact tag: ${tag}`);
            button.addEventListener('click', event => {
              event.preventDefault(); event.stopPropagation();
              const current = items.find(row => row.videoUrl === item.videoUrl);
              if (loaded && !refreshing && !pending.size && !deletion && current?.status === 'saved' && W.tags(current.tags).some(value => value.trim() === tag)) search.setTag(tag);
            });
          }
        }
      }
      row.tagList.hidden = !tags.length;
      for (const button of row.tagList.children) if (button.tagName.toLowerCase() === 'button') {
        button.disabled = !loaded || refreshing || pending.size > 0 || Boolean(deletion);
        button.setAttribute('aria-pressed', String(W.normalize(button.textContent) === W.normalize(tagFilter)));
      }
      const savedDate = new Date(item.savedAt), hasSavedDate = Number.isFinite(savedDate.getTime());
      row.date.textContent = hasSavedDate ? `Saved ${savedDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}` : 'Saved date unavailable';
      row.date.dateTime = hasSavedDate ? savedDate.toISOString() : ''; row.date.setAttribute('aria-label', hasSavedDate ? `Saved date: ${savedDate.toLocaleString()}` : 'Saved date unavailable');
      row.duration.textContent = item.durationIsLive ? '' : C.formatVideoDuration(item.durationSeconds);
      row.duration.hidden = !row.duration.textContent;
      row.duration.setAttribute('aria-label', row.duration.textContent ? `Video duration: ${row.duration.textContent}` : '');
      if (row.duration.textContent) row.thumbnailLink.setAttribute('aria-label', `Watch ${item.title || 'video'} on YouTube, duration ${row.duration.textContent}`);
      row.move.textContent = item.status === 'missing' ? 'Not found in Reader' : item.checkedAt ? C.locationLabel(item.location) : 'Not checked';
      const text = item.summary || (item.summaryJob?.code ? messageFor(item.summaryJob) : item.summaryJob && item.summaryJob.status !== 'ready' ? C.summaryMessage(item.summaryJob) : null) || (item.summary == null ? 'Summary not fetched. Refresh this card to check Reader.' : item.summary || 'Summary not available yet. Reader may still be processing it. Refresh this card to check again.');
      row.summary.textContent = text + (item.summaryTruncated ? '\n\nCached excerpt. Open Reader for the full summary.' : '');
      row.summary.dataset.empty = String(!item.summary);
      row.move.disabled = queued || pending.size > 0 || refreshing || Boolean(deletion) || !item.readerId || item.status !== 'saved' || !loaded;
      row.watched.textContent = item.readingProgress === 1 ? 'Watched' : 'Mark as watched';
      row.watched.disabled = row.move.disabled || item.readingProgress === 1;
      row.watched.dataset.watched = String(item.readingProgress === 1);
      row.watched.setAttribute('aria-label', item.readingProgress === 1 ? `${item.title || 'Video'} watched` : `Mark ${item.title || 'video'} as watched`);
      row.trash.disabled = row.move.disabled; row.trash.setAttribute('aria-label', `Trash ${item.title || 'video'} from Reader`);
      row.refresh.disabled = queued || pending.size > 0 || refreshing || Boolean(deletion) || !item.readerId || item.status === 'deleted' || !loaded;
      row.move.setAttribute('aria-label', `Saved location for ${item.title || 'video'}`);
      row.refresh.setAttribute('aria-label', `Refresh ${item.title || 'video'} from Reader`); row.refresh.title = 'Refresh this card from Reader';
      const working = pending.has(item.videoUrl) || deleting && deletion?.videoUrl === item.videoUrl;
      row.card.setAttribute('aria-busy', String(working || refreshing));
      row.readerLink.hidden = !item.readerId; if (item.readerId) row.readerLink.href = C.readerUrl(item.readerId);
      row.readerLink.setAttribute('aria-label', `Open ${item.title || 'video'} in Reader`);
      row.note.textContent = working ? 'Working…' : errors.get(item.videoUrl) || (!item.readerId ? 'Reader ID not retained; open the video page to link it.' : '');
      if (job && !working) {
        if (job.state === 'failed') row.note.textContent = messageFor(job);
        else if (job.state === 'checking') row.note.textContent = 'Checking the result with Reader…';
        else if (job.state === 'running') row.note.textContent = 'Checking Reader…';
        else row.note.textContent = (job.kind === 'refresh' ? 'Summary refresh queued' : job.location ? actionLabel(job) + ' queued' : 'Queued for deletion') + ' · ' + retryLabel(job);
      }
      row.note.dataset.error = String(job?.state === 'failed' || errors.has(item.videoUrl)); cards.push(row.card);
    }
    if (Array.from(grid.children).map(n => n.dataset.url).join('|') !== order.join('|')) {
      locationMenu.close(); grid.replaceChildren(...cards);
    }
    locationMenu.refresh();
    grid.hidden = hasSettledView && items.length === 0; $('empty').hidden = !hasSettledView || items.length > 0;
    const searching = displayedSearch;
    $('empty-title').textContent = searching ? 'No matching videos' : 'No videos in this view';
    $('empty-description').textContent = searching ? 'Try a different search or reset the tag, channel and location filters. Only retained titles, channel names, tags and available cached summaries are searchable.' :
      globalThis.Watchlater ? 'Use the bookmark on a Library video to save it to Reader, or try All saves.' :
      'Save a YouTube video with the extension’s Reader button, or try All saves. Retained older saves may need their Reader ID linked on the video page.';
    $('reset-view').hidden = !searching && filter === 'all';
    grid.setAttribute('aria-busy', String(!loaded)); controls();
  };
  const load = async ({ clearStatus = false } = {}) => {
    const view = cloudView();
    const request = ++pageRequest, result = await send({ type: 'watch-list-page', ...view });
    if (request !== pageRequest) return;
    if (!result.ok) { announce(messageFor(result), true); controls(); return; }
    showQueue(result.actionQueue);
    items = result.items.filter(item => C.canonical(item.videoUrl) === item.videoUrl && (!item.readerId || C.validId(item.readerId)));
    hasNext = result.hasNext; nextCursor = result.nextCursor; loaded = hasSettledView = true;
    liveRefresh?.setSnapshot(view, result.version);
    displayedSearch = Boolean(query.trim() || channelFilter || tagFilter); displayedPage = cursors.length; render();
    $('search-status').textContent = `${items.length} ${query.trim() || channelFilter || tagFilter ? 'matching ' : ''}video${items.length === 1 ? '' : 's'} on page ${cursors.length}${hasNext ? '. More results available.' : '.'}`;
    if (clearStatus && !refreshing && pending.size === 0 && !deletion) announce('');
  };
  const reloadLocal = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => { if (!refreshing && !pending.size && !deletion) void load(); }, 100); };
  const invalidateView = () => { locationMenu.close(); refreshRequest++; pageRequest++; refreshing = false; loaded = false; render(); };
  const changePage = () => { invalidateView(); void load({ clearStatus: true }); };
  const refreshCard = async (url, origin) => {
    const item = items.find(row => row.videoUrl === url);
    if (!item?.readerId || !loaded || refreshing || pending.size || deletion) return;
    const request = refreshRequest, id = item.readerId;
    pending.add(url); errors.delete(url); render();
    const reply = await send({ type: 'watch-list-refresh', videoUrl: url, id });
    pending.delete(url);
    if (request !== refreshRequest || !items.some(row => row.videoUrl === url && row.readerId === id)) { render(); return; }
    if (!reply.ok) rememberError(url, messageFor(reply));
    await load(); announce(reply.queued ? '' : reply.summaryState === 'pending' && reply.ok ? 'Summary is still processing.' : reply.ok ? 'Card updated from Reader.' : messageFor(reply), !reply.ok); restoreActionFocus(origin);
  };
  const markWatched = async (url, origin) => {
    const item = items.find(row => row.videoUrl === url);
    if (!item?.readerId || item.status !== 'saved' || item.readingProgress === 1 || !loaded || refreshing || pending.size || deletion) return;
    locationMenu.close();
    const request = refreshRequest, id = item.readerId;
    pending.add(url); errors.delete(url); render();
    const reply = await send({ type: 'watch-list-mark-watched', videoUrl: url, id });
    pending.delete(url);
    if (request !== refreshRequest || !items.some(row => row.videoUrl === url && row.readerId === id)) { render(); return; }
    if (!reply.ok) rememberError(url, messageFor(reply));
    await load(); announce(reply.ok ? 'Marked as watched in Reader.' : messageFor(reply), !reply.ok); restoreActionFocus(origin);
  };
  const mutate = async (url, destination, origin, markWatched = false) => {
    const item = items.find(row => row.videoUrl === url); if (!item || pending.has(url)) return;
    const request = refreshRequest;
    pending.add(url); errors.delete(url); render();
    const reply = await send({ type: 'watch-list-move', videoUrl: url, id: item.readerId, location: destination, baseLocation: item.location,
      ...(markWatched ? { markWatched: true } : {}) });
    pending.delete(url);
    if (request !== refreshRequest) { render(); return; }
    if (!reply.ok) rememberError(url, messageFor(reply));
    const success = markWatched ? 'Archived and marked as watched in Reader.' : `Moved to ${C.locationLabel(destination)}.`;
    await load(); announce(reply.queued ? '' : reply.ok ? success : messageFor(reply), !reply.ok); restoreActionFocus(origin);
  };
  const prepareDelete = async (url, origin, skipConfirmation = false) => {
    const item = items.find(row => row.videoUrl === url);
    if (!item?.readerId || item.status !== 'saved' || !loaded || refreshing || pending.size || deletion) return;
    const request = refreshRequest;
    pending.add(url); errors.delete(url); render();
    const reply = await send({ type: 'watch-list-prepare-delete', videoUrl: url, id: item.readerId });
    pending.delete(url); render();
    if (request !== refreshRequest || !items.some(row => row.videoUrl === url && row.readerId === item.readerId)) return;
    if (!reply.ok) { rememberError(url, messageFor(reply)); render(); announce(messageFor(reply), true); restoreActionFocus(origin); return; }
    deletion = { ...reply, origin, skipConfirmation };
    if (skipConfirmation) { void deleteDocument(); render(); return; }
    $('delete-title').textContent = reply.title || 'Untitled Reader video';
    $('delete-identity').textContent = `${reply.videoUrl} · Reader ID: ${reply.id}`;
    $('delete-status').textContent = ''; $('delete-status').dataset.error = 'false'; $('confirm-delete').disabled = false; $('cancel-delete').disabled = false;
    $('deletion').showModal(); $('cancel-delete').focus(); render();
  };
  const closeDelete = () => {
    if (deleting) return;
    const origin = deletion?.origin; $('deletion').close(); deletion = null; controls();
    void load().then(() => restoreActionFocus(origin));
  };
  $('cancel-delete').addEventListener('click', closeDelete);
  $('deletion').addEventListener('cancel', event => { event.preventDefault(); closeDelete(); });
  const deleteDocument = async () => {
    if (!deletion || deleting) return;
    const captured = deletion; deleting = true; $('delete-status').textContent = 'Checking Reader before deleting…';
    $('confirm-delete').disabled = $('cancel-delete').disabled = true;
    const result = await send({ type: 'watch-list-delete', token: captured.token, confirmed: true });
    deleting = false;
    if (result.ok) {
      feedback.clearError(captured.id);
      closeDelete(); announce(result.queued ? '' : 'Deleted from Reader.');
    } else if (captured.skipConfirmation) {
      rememberError(captured.videoUrl, messageFor(result));
      closeDelete(); render(); announce(messageFor(result), true, captured.id);
    } else { $('delete-status').textContent = messageFor(result); $('delete-status').dataset.error = 'true'; $('cancel-delete').disabled = false; $('cancel-delete').focus(); }
  };
  $('confirm-delete').addEventListener('click', () => void deleteDocument());
  $('refresh').addEventListener('click', async () => {
    if (!loaded) { await load(); return; }
    const request = ++refreshRequest, captured = items.filter(item => !item.queuedAction || item.queuedAction.state === 'failed'); refreshing = true; render();
    let count = 0, queued = 0, failure = null;
    for (const item of captured) {
      if (request !== refreshRequest) return;
      if (!item.readerId || item.status === 'deleted') continue;
      announce(`Checking ${++count} of ${captured.filter(row => row.readerId).length} videos…`);
      const result = await send({ type: 'watch-list-refresh', videoUrl: item.videoUrl, id: item.readerId });
      if (request !== refreshRequest) return;
      if (!result.ok) { rememberError(item.videoUrl, messageFor(result)); failure = result; if (['rate_limited', 'unauthorized', 'missing_token'].includes(result.code)) break; }
      else { errors.delete(item.videoUrl); if (result.queued) queued++; }
    }
    if (request !== refreshRequest) return;
    refreshing = false; await load(); announce(failure ? messageFor(failure) : queued ? `${queued} summary refresh${queued === 1 ? '' : 'es'} queued.` : count ? `Checked ${count} video${count === 1 ? '' : 's'} in Reader.` : 'No linked Reader IDs on this page. Open a video page to link an older save.', Boolean(failure));
  });
  for (const [value, label] of Object.entries(W.filters)) {
    const button = node('button', label, $('filters')); button.type = 'button'; button.dataset.filter = value;
    button.addEventListener('click', () => { filter = value; cursors = [null]; changePage(); });
  }
  const search = globalThis.MVSWatchSearch.create({ input: $('search'), clear: $('clear-search'), chip: $('channel-filter'), tagChip: $('tag-filter'), onChange: criteria => {
    query = criteria.query; channelFilter = criteria.channel; tagFilter = criteria.tag; cursors = [null]; invalidateView();
    const request = pageRequest;
    return () => { if (request === pageRequest) void load({ clearStatus: true }); };
  } });
  $('reset-view').addEventListener('click', () => { filter = 'all'; search.reset(); $('search').focus({ preventScroll: true }); });
  $('previous').addEventListener('click', () => { if (cursors.length > 1) { cursors.pop(); changePage(); } });
  $('next').addEventListener('click', () => { if (nextCursor) { cursors.push(nextCursor); changePage(); } });
  const applyTheme = () => { document.documentElement.dataset.theme = theme === 'system' ? media.matches ? 'dark' : 'light' : theme; };
  media.addEventListener('change', applyTheme);
  if (transport) {
    liveRefresh = globalThis.MVSWatchLiveRefresh?.create({ transport, onChange: () => load(),
      canRefresh: () => loaded && !refreshing && !pending.size && !deletion &&
        !document.querySelector('.cloud-player, .cloud-details[open], [aria-haspopup][aria-expanded="true"]') &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) });
    transport.subscribe(status => { theme = ['system', 'dark', 'light'].includes(status.theme) ? status.theme : 'system'; applyTheme(); });
  } else {
  chrome.storage.local.get({ readerPanelTheme: 'system' }, data => { theme = ['system', 'dark', 'light'].includes(data.readerPanelTheme) ? data.readerPanelTheme : 'system'; applyTheme(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.readerPanelTheme) { theme = ['system', 'dark', 'light'].includes(changes.readerPanelTheme.newValue) ? changes.readerPanelTheme.newValue : 'system'; applyTheme(); }
    if (changes.readerDeleteQueue || changes.ytListsDurationCache || changes.ytListsFeedCache || changes.readerSummaryJobs || changes.readerWatchChanged || changes.readerDocuments || changes.readerDocumentUpdates || changes.readerDeletedVideos) reloadLocal();
    if (changes.readerToken) {
      locationMenu.close(); refreshRequest++; refreshing = false;
      if (deletion && !deleting) closeDelete();
      render(); announce('Reader connection changed. Refresh to check current data.', true);
    }
  });
  }
  if (transport) void transport.ready.then(status => { if (status.authenticated) return load({ clearStatus: true }); });
  else void load({ clearStatus: true });
})();
