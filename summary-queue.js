// Share the order across Summaries tabs. Each entry identifies one specific save.
globalThis.MVSSummaryQueue = function createQueue({cards,play,focus,feedback,label,change,requestDelete,destinations}) {
  const toggle = document.querySelector('#queue-toggle');
  const menu = document.querySelector('#play-queue');
  const tabs = [...menu.querySelectorAll('[role=tab]')];
  const filters = MVSQueueFilters(applyFilters);
  menu.querySelector('.queue-history').before(filters.trigger);
  menu.querySelector('header').after(filters.pills,filters.panel);
  const upNext = menu.querySelector('#up-next');
  const inProgress = menu.querySelector('#in-progress');
  const list = upNext.querySelector('ol');
  const resumeList = inProgress.querySelector('ol');
  const includeHidden = inProgress.querySelector('#queue-include-hidden');
  const hiddenKey = 'summariesQueueIncludeHidden';
  const resumeTemplate = document.querySelector('#queue-resume');
  const primary = menu.querySelector('.primary');
  const template = document.querySelector('#queue-item');
  const control = document.querySelector('#queue-control');
  const controlRows = new WeakMap();
  const now = menu.querySelector('.queue-current');
  const remaining = menu.querySelector('.queue-remaining');
  const confirm = menu.querySelector('.queue-confirm');
  const autoplaySwitch = menu.querySelector('.queue-autoplay');
  const clear = menu.querySelector('.clear-queue');
  const cancel = confirm.querySelector('.cancel');
  const details = document.querySelector('#queue-details');
  const key = 'summariesQueue';
  const countdown = document.querySelector('#queue-countdown');
  const finished = countdown.querySelector('.queue-finished');
  const actions = finished.querySelector('.queue-finished-actions');
  const saves = actions.querySelector('.destination-actions');
  const upcoming = countdown.querySelector('.queue-next-video');
  const next = countdown.querySelector('.primary');
  const seconds = value=>Number.isInteger(value) && value >= 0 && value <= 60 ? value : 5;
  let delay = 5, autoplay = false, addFirst = false, pending;
  function setAutoplay(value) {
    autoplay = value;
    feedback.clearError('queue-autoplay');
    autoplaySwitch.ariaChecked = String(autoplay);
    autoplaySwitch.title = (autoplay ? 'Autoplay on' : 'Autoplay off') + ' for all Summaries videos';
    if (pending) setCountdown();
    if (menu.matches(':popover-open')) draw();
  }
  // Only a saved change should start a countdown or change what Play does.
  autoplaySwitch.onclick = ()=>{
    chrome.storage.local.set({summariesQueueAutoplay:!autoplay}).catch(()=>{
      feedback.show('Couldn’t save the autoplay setting.',true,'queue-autoplay');
    });
  };
  // Keep playing entries ahead of Up next in storage. An extension reload can
  // invalidate the page before pagehide has a chance to put them back.
  const inFlight = new Map();
  // Remember which players joined the queue even if another tab removes them.
  const queuedPlayers = new WeakSet();
  function track(node,row) {
    queuedPlayers.add(node);
    inFlight.set(row.id,{id:row.id,savedAt:row.savedAt,playingIn:documentId});
  }
  let documentId = globalThis.Watchlater?.documentId || crypto.randomUUID();
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  let entries = [], items = [], unfinished = [], migrate = false, cancelDrag, owner, byId, lists;
  let hasUnfinished = false;
  // Keep the saved order (and card positions) independent of this tab's filters.
  const {active:filtering,matches} = filters;
  const visible = rows=>filtering() ? rows.filter(matches) : rows;
  const nextItem = ()=>items.find(matches);
  const drawFilters = ()=>filters.update([...items,...unfinished],lists);
  function applyFilters() {
    update(false);
    if (!inProgress.hidden) drawProgress();
    for (const scroll of menu.querySelectorAll('.queue-scroll')) scroll.scrollTop = 0;
  }
  const ready = chrome.storage.local.get([key,hiddenKey,'summariesQueueDelay','summariesQueuePosition']).then(async data=>{
    includeHidden.checked = data[hiddenKey] === true;
    addFirst = data.summariesQueuePosition === 'top';
    delay = seconds(data.summariesQueueDelay);
    if (Array.isArray(data[key])) entries = data[key];
    // Upgrade a queue from an existing tab once. An explicitly empty saved
    // queue also takes precedence over an old tab's session.
    try {
      const previous = JSON.parse(sessionStorage.getItem(key));
      if (data[key] === undefined && Array.isArray(previous)) {
        entries = previous;
        migrate = true;
      } else sessionStorage.removeItem(key);
    } catch { /* A missing or restricted legacy session needs no migration. */ }
    // A document changes on reload even if Chrome reuses its tab ID. Leave
    // other live tabs' players alone when opening a second Summaries page.
    const [tab,contexts] = await Promise.all([
      chrome.tabs.getCurrent(),chrome.runtime.getContexts({contextTypes:['TAB']})
    ]);
    documentId = contexts.find(ctx=>ctx.tabId===tab?.id && ctx.frameId===0)?.documentId ?? documentId;
    const live = new Set(contexts.map(ctx=>ctx.documentId));
    for (const entry of entries) {
      if (entry?.playingIn && !live.has(entry.playingIn)) {
        delete entry.playingIn;
        migrate = true;
      }
    }
  }).catch(()=>feedback.show('Couldn’t load the saved queue.',true));
  includeHidden.onclick = event=>{
    // Wait for the saved preference before showing hidden videos in any tab.
    event.preventDefault();
    chrome.storage.local.set({[hiddenKey]:includeHidden.checked}).catch(()=>{
      feedback.show('Couldn’t save the hidden lists setting.',true,hiddenKey);
    });
  };
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area !== 'local') return;
    if (changes[hiddenKey]) {
      feedback.clearError(hiddenKey);
      includeHidden.checked = changes[hiddenKey].newValue === true;
      if (byId) refreshProgress();
    }
    if (changes.summariesQueuePosition) {
      addFirst = changes.summariesQueuePosition.newValue === 'top';
      refreshButtons();
    }
    if (changes.summariesQueueDelay) delay = seconds(changes.summariesQueueDelay.newValue);
    if (!changes[key]) return;
    const saved = Array.isArray(changes[key].newValue) ? changes[key].newValue : [];
    // Ignore our own writes so a reorder keeps keyboard focus.
    if (saved.length === entries.length && saved.every((entry,i)=>
      entry?.id === entries[i]?.id && entry?.savedAt === entries[i]?.savedAt &&
      entry?.playingIn === entries[i]?.playingIn)) return;
    entries = saved;
    if (byId) reconcile(false);
  });

  function sync(rows,libraryLists) {
    lists = libraryLists;
    byId = new Map(rows.map(row=>[row.id,row]));
    refreshProgress();
    // Check ownership before pruning the deleted save. Advance only after the
    // queue is up to date, while the old player still holds the viewing mode.
    const node = current();
    const deleted = owns(node) && !byId.has(node.dataset.video);
    reconcile(true);
    if (deleted) start();
  }
  // Derive this view from the same saves as Status → In progress. It never
  // participates in queue persistence, remaining time or automatic advancement.
  function refreshProgress() {
    unfinished = [...byId.values()].filter(row=>!row.archived && MVSLunaInsights.playback(row) === 'watching');
    // Keep the preference reachable even when every unfinished save is hidden.
    hasUnfinished = unfinished.length > 0;
    if (!includeHidden.checked) {
      const hidden = new Set(lists.filter(list=>list.hidden).map(list=>list.id));
      unfinished = unfinished.filter(row=>!row.lists?.some(id=>hidden.has(id)));
    }
    // The library already supplies newest saves first for ties and old saves.
    unfinished.sort((a,b)=>(b.lastPlayedAt ?? 0)-(a.lastPlayedAt ?? 0));
    updateToggle();
    if (menu.matches(':popover-open')) {
      drawFilters();
      if (!inProgress.hidden) drawProgress();
    }
  }
  function reconcile(prune) {
    const valid = [];
    inFlight.clear();
    for (const entry of entries) {
      const row = byId.get(entry?.id);
      if (!row || row.savedAt !== entry.savedAt || inFlight.has(row.id) || valid.includes(row)) continue;
      if (entry.playingIn) inFlight.set(row.id,entry);
      else valid.push(row);
    }
    items = valid;
    // Only a fresh library listing can establish that a save was deleted.
    update(prune && (migrate || items.length + inFlight.size !== entries.length));
  }
  // Review can show a second control for a card, or a save outside the grid.
  function refreshButtons(id) {
    for (const button of document.querySelectorAll('.queue-video')) {
      const row = controlRows.get(button);
      if (!id || row.id === id) showButton(button,row);
    }
  }
  function showButton(button,{id,savedAt}) {
    const choices = button.nextElementSibling;
    // A Review snapshot may outlive the original save.
    button.disabled = byId.get(id)?.savedAt !== savedAt;
    const position = button.disabled ? 0 : items.findIndex(row=>row.id === id) + 1;
    const active = !button.disabled && inFlight.has(id);
    button.ariaPressed = String(active || !!position);
    button.ariaLabel = active || position ? 'Remove from queue' : 'Add to queue';
    const canChoose = !button.disabled && !active && !position && !cards.get(id)?.player?.started;
    if (!canChoose && choices.matches(':popover-open')) choices.hidePopover();
    button.ariaHasPopup = canChoose ? 'menu' : null;
    button.ariaKeyShortcuts = [button.dataset.shortcut,canChoose && 'ArrowDown'].filter(Boolean).join(' ') || null;
    button.ariaDescription = button.disabled ? 'This save is no longer available' :
      active ? 'Playing from queue' : position ? 'Queue position ' + position :
      canChoose ? 'Add to ' + (addFirst ? 'top' : 'bottom') + ' · Press ↓ for options' : 'Keep in queue if interrupted';
    // A native title would cover the choices after a longer hover.
    if (canChoose) button.removeAttribute('title');
    else button.title = button.ariaDescription+' · '+button.ariaLabel;
    for (const choice of choices.children) {
      const preferred = (choice.value === 'top') === addFirst;
      choice.toggleAttribute('data-default',preferred);
      choice.ariaDescription = preferred ? 'Default' : null;
    }
    button.querySelector('span').textContent = active ? '▶' : position || '';
  }
  async function save() {
    entries = [...inFlight.values(),...items.map(({id,savedAt})=>({id,savedAt}))];
    await chrome.storage.local.set({[key]:entries});
    if (migrate) {
      migrate = false;
      sessionStorage.removeItem(key);
    }
  }
  function persist() {
    save().catch(()=>feedback.show('Couldn’t save the queue. Changes are only in this tab.',true));
  }
  function updateToggle() {
    toggle.hidden = !items.length && !hasUnfinished;
    if (toggle.hidden) {
      menu.hidePopover();
      if (filtering()) filters.reset();
    }
    const queue = visible(items);
    toggle.querySelector('span').textContent = items.length && filtering() ? queue.length+'/'+items.length : items.length || '';
    toggle.title = queue.length ? 'Up next · ' + queue[0].title :
      items.length ? 'Queue · No matches' : 'Queue · In progress';
    tabs[0].querySelector('span').textContent = queue.length;
    tabs[1].querySelector('span').textContent = visible(unfinished).length;
  }
  function update(shouldSave = true) {
    if (!confirm.hidden) setConfirm(false);
    if (shouldSave) persist();
    if (!nextItem()) {
      cancelCountdown();
      if (!items.length && !upNext.hidden) menu.hidePopover();
    } else if (pending) showCountdown();
    updateToggle();
    refreshButtons();
    if (menu.matches(':popover-open')) {
      if (!upNext.hidden) draw();
      else drawFilters();
    }
  }
  function take(id) {
    const index = items.findIndex(row=>row.id === id);
    if (index >= 0) return items.splice(index,1)[0];
  }
  function attach(parent,row,{id,shortcut} = {}) {
    const fragment = control.content.cloneNode(true);
    const button = fragment.querySelector('.queue-video');
    if (id) button.id = id;
    if (shortcut) button.dataset.shortcut = shortcut;
    const choices = fragment.querySelector('.queue-positions');
    controlRows.set(button,row);
    parent.prepend(fragment);
    let timer;
    const cancel = ()=>clearTimeout(timer);
    function showChoices(keyboard) {
      cancel();
      if (!button.isConnected || button.ariaHasPopup !== 'menu' || cards.get(row.id)?.player?.started) return;
      // Nest the menu under an open Queue so choosing a position keeps it open.
      if (!choices.matches(':popover-open')) choices.showPopover({source:menu.matches(':popover-open') ? menu : button});
      if (keyboard) choices.querySelector('[data-default]').focus({preventScroll:true});
    }
    function leave() {
      cancel();
      if (choices.matches(':popover-open') && !choices.matches(':focus-within'))
        timer = setTimeout(()=>choices.hidePopover(),180);
    }
    button.onpointerenter = event=>{
      cancel();
      if (event.pointerType === 'mouse' && !event.buttons && button.ariaHasPopup === 'menu')
        timer = setTimeout(()=>showChoices(false),400);
    };
    button.onpointerleave = choices.onpointerleave = leave;
    choices.onpointerenter = button.onpointerdown = cancel;
    choices.onbeforetoggle = event=>{
      cancel();
      button.ariaExpanded = String(event.newState === 'open');
    };
    button.onkeydown = event=>{
      if (event.key !== 'ArrowDown' || button.ariaHasPopup !== 'menu') return;
      event.preventDefault();
      showChoices(true);
    };
    choices.onkeydown = event=>{
      if (event.key === 'Escape') {
        event.preventDefault();
        choices.hidePopover();
        button.focus({preventScroll:true});
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        (event.target.nextElementSibling || event.target.previousElementSibling).focus();
      }
    };
    choices.onfocusout = event=>{
      if (!choices.contains(event.relatedTarget) && choices.matches(':popover-open')) choices.hidePopover();
    };
    for (const choice of choices.children) choice.onclick = ()=>{
      choices.hidePopover();
      button.focus({preventScroll:true});
      if (button.ariaPressed !== 'true') enqueue(row,choice.value === 'top');
    };
    // Native popover invokers count as inside for light dismissal. Only
    // the queue toggle should actually open the panel.
    button.onclick = event=>{
      event.preventDefault();
      cancel();
      if (take(row.id) || inFlight.delete(row.id)) update();
      else enqueue(row);
    };
    showButton(button,row);
  }
  function current() {
    // Expanding a different, already open card during the countdown must
    // never make it the player that gets closed when the timer expires.
    if (pending) return pending.node;
    const focused = document.querySelector('.focus-video:has(iframe)');
    // A closed player or a paused video back in Up next no longer leads playback.
    if (!focused) return owner;
    const id = focused.dataset.video;
    if (cards.get(id)?.player?.paused && items.some(row=>row.id === id)) return owner;
    return focused;
  }
  function owns(node) {
    const entry = node && inFlight.get(node.dataset.video);
    return entry && entry.playingIn === documentId;
  }
  function putFirst(node) {
    const id = node.dataset.video;
    const row = byId.get(id);
    const entry = inFlight.get(id);
    if (!row || entry && (!owns(node) || row.savedAt !== entry.savedAt)) return false;
    inFlight.delete(id);
    items = [row,...items.filter(item=>item.id !== id)];
    return true;
  }
  function stopped(node) {
    queuedPlayers.delete(node);
    if (waitingOn(node) && byId.has(node.dataset.video)) cancelCountdown();
    if (owner === node) owner = null;
    if (owns(node) && putFirst(node)) update();
    else {
      refreshButtons(node.dataset.video);
      if (menu.matches(':popover-open')) draw();
    }
  }
  function playback(node,watching) {
    if (watching) {
      cancelCountdown();
      const queued = take(node.dataset.video);
      // Concurrent players are independent. A new play takes over the queue
      // only when its previous video was paused, or a queued item starts.
      const interrupted = owner !== node && owns(owner) &&
        cards.get(owner.dataset.video)?.player?.paused && putFirst(owner);
      if (!owner || queued || interrupted || (!items.length && !owns(owner))) owner = node;
      if (queued) track(node,queued);
      if (queued || interrupted) update();
      else {
        refreshButtons(node.dataset.video);
        if (menu.matches(':popover-open')) showCurrent();
      }
      return;
    }
    // Starting the next video can synchronously stop this player.
    queuedPlayers.delete(node);
    if (owns(node)) {
      inFlight.delete(node.dataset.video);
      persist();
    }
    refreshButtons(node.dataset.video);
    if (current() === node && nextItem() && !document.querySelector('dialog[open]')) schedule(node);
    if (owner === node) owner = null;
    if (menu.matches(':popover-open')) showCurrent();
  }
  function waitingOn(node) {
    return pending?.node === node;
  }
  function beginFinishedAction(row) {
    if (!pending || pending.node.dataset.video !== row.id || pending.savedAt !== row.savedAt) return;
    const current = pending;
    current.saving = true;
    actions.inert = true;
    return success=>{
      // Cancel, skipping ahead or starting another player can supersede this write.
      if (pending !== current) return;
      current.saving = false;
      actions.inert = false;
      if (success) start();
    };
  }
  function cancelCountdown() {
    if (!pending) return;
    clearInterval(pending.timer);
    clearThumbnail();
    clearSaves();
    pending = null;
    actions.inert = false;
    countdown.hidden = true;
    if (menu.matches(':popover-open')) showCurrent();
  }
  function clearThumbnail() {
    pending.thumbnail?.destroy();
    upcoming.querySelector('img')?.remove();
  }
  function clearSaves() {
    pending.saves?.destroy();
    pending.saves = null;
    saves.replaceChildren();
  }
  function showCountdown() {
    const row = byId.get(pending.node.dataset.video);
    finished.hidden = !row || row.savedAt !== pending.savedAt;
    if (finished.hidden) clearSaves();
    else {
      finished.querySelector('strong').textContent = row.title;
      pending.saves ||= destinations.attach(saves,row.videoUrl);
      pending.saves.update(row.title,true,row);
      const archive = finished.querySelector('.queue-archive');
      archive.querySelector('span').textContent = MVSSummaryClient.archiveControl(archive,row,change);
      finished.querySelector('.queue-delete').onclick = event=>requestDelete(event,row);
    }
    const upcomingRow = nextItem();
    const {title,videoUrl,duration} = upcomingRow;
    upcoming.querySelector('strong').textContent = title;
    upcoming.querySelector('.queue-next-meta').textContent = [
      MVSLunaInsights.creators(upcomingRow)[0]?.name,MVSReaderCore.formatVideoDuration(duration)
    ].filter(Boolean).join(' · ');
    if (pending.nextUrl !== videoUrl) {
      clearThumbnail();
      pending.nextUrl = videoUrl;
      const image = new Image();
      pending.thumbnail = MVSWatchThumbnail.attach(image,videoUrl,{
        loading:'eager',onReady:()=>upcoming.prepend(image)
      });
    }
    countdown.hidden = false;
  }
  function showTimeLeft() {
    next.querySelector('span').textContent = autoplay ? 'Play next · '+pending.remaining+'s' : 'Open next';
    next.querySelector('svg').toggleAttribute('hidden',!autoplay);
    next.querySelector('circle:last-of-type').style.strokeDasharray = pending.remaining / pending.total + ' 1';
  }
  // Moving directly into an embed can leave :hover stuck without a pointerleave.
  // Reuse the theatre panel's one-shot notification from the player.
  actions.onpointerenter = actions.onpointermove = event=>{
    if (!pending || pending.hovering || event.pointerType === 'touch') return;
    pending.hovering = true;
    if (globalThis.Watchlater?.playerOrigin) return;
    for (const frame of document.querySelectorAll('.videos .video-media iframe'))
      frame.contentWindow.postMessage({type:'summary-panel-enter'},'https://www.youtube.com');
  };
  actions.onpointerleave = ()=>{ if (pending) pending.hovering = false; };
  window.addEventListener('message',event=>{
    if (!pending?.hovering || event.origin !== (globalThis.Watchlater?.playerOrigin || 'https://www.youtube.com') ||
        event.data?.type !== 'summary-player-enter') return;
    if ([...document.querySelectorAll('.videos .video-media iframe')].some(frame=>frame.contentWindow === event.source))
      pending.hovering = false;
  });
  function schedule(node) {
    cancelCountdown();
    const id = node.dataset.video;
    // The finished player can reset its speed while the viewer chooses an action.
    pending = {node,savedAt:byId.get(id)?.savedAt,rate:cards.get(id)?.player?.rate};
    if (autoplay && !delay) return start();
    showCountdown();
    setCountdown();
  }
  function setCountdown() {
    clearInterval(pending.timer);
    pending.remaining = delay;
    pending.total = delay || 1;
    countdown.ariaLabel = autoplay ? 'Queue countdown' : 'Finished video and up next';
    showTimeLeft();
    if (!autoplay) return;
    function tick() {
      if (pending.saving || !finished.hidden &&
          (pending.hovering || actions.querySelector(':focus-visible,[aria-busy=true]'))) return;
      // Theatre also uses the overlay for tools opened from a summary card.
      if (document.querySelector('#video-panel.overlay:not([hidden],.from-summary)')) return;
      if (!confirm.hidden || document.querySelector('dialog[open],#membership:popover-open,.reordering')) return;
      if (--pending.remaining <= 0) start();
      else showTimeLeft();
    }
    pending.timer = setInterval(tick,1000);
    if (!delay) tick();
  }
  countdown.querySelector('.cancel').onclick = cancelCountdown;
  next.onclick = ()=>start();
  function nextRate(node = current()) {
    if (pending) return pending.rate;
    const player = cards.get(node?.dataset.video)?.player;
    // Keep the handoff while the next poster waits for Play, but never
    // inherit from a closed player or a dismissed end screen.
    if (player?.open) return player.rate;
  }
  function start(row = nextItem(),seconds) {
    if (!row) return;
    menu.hidePopover();
    const previous = current();
    const rate = nextRate(previous);
    cancelCountdown();
    const id = previous?.dataset.video;
    // A manual switch interrupts a video. Natural endings clear started
    // before calling us, so completed videos never loop back into the queue.
    const removed = queuedPlayers.has(previous) && !owns(previous);
    if (id && id !== row.id && !removed && cards.get(id)?.player?.started && putFirst(previous)) update();
    // Keep the item in Up next until YouTube reports actual playback.
    play(row,previous,seconds,rate);
  }
  function showTime(element,row,point) {
    const {resumeSeconds,resumeDuration} = point || row;
    const watched = !point && MVSLunaInsights.playback(row) === 'watched';
    const duration = resumeDuration || row.duration || row.durationFloor;
    const length = MVSReaderCore.formatVideoDuration(duration) +
      (duration && !resumeDuration && !row.duration ? '+' : '');
    const elapsed = watched ? 'Watched' : Number.isFinite(resumeSeconds) ? MVSLunaPoints.timestamp(resumeSeconds) : '';
    const text = [elapsed,length].filter(Boolean).join(watched ? ' · ' : ' / ');
    element.querySelector('.queue-time').textContent = text;
    const bar = element.querySelector('progress');
    bar.value = watched ? 1 : duration && resumeSeconds ? resumeSeconds/duration : 0;
    bar.ariaValueText = elapsed ? text : 'Unwatched';
  }
  function nowPlaying() {
    const id = current()?.dataset.video;
    if (cards.get(id)?.player?.started) return byId.get(id);
  }
  function showRemaining(playing) {
    const rate = nextRate() ?? 1;
    const queue = visible(items);
    const videos = playing ? [playing,...queue.filter(row=>row.id !== playing.id)] : queue;
    let total = 0, partial = false;
    for (const row of videos) {
      const point = cards.get(row.id)?.player?.position;
      const duration = point?.resumeDuration || row.resumeDuration || row.duration;
      if (!duration) partial = true;
      // Replaying a watched video starts at the beginning.
      const elapsed = point?.resumeSeconds ?? (row.watching && !row.watched ? row.resumeSeconds : 0);
      total += Math.max(0,(duration || row.durationFloor || 0) - (elapsed || 0));
    }
    const count = videos.length + (videos.length === 1 ? ' video' : ' videos');
    const time = partial && !total ? 'Duration unknown' :
      (partial ? 'At least ' : '') + MVSHistoryCore.duration(total/rate) + ' remaining at ' + rate + '×';
    remaining.textContent = count+' · '+time;
  }
  function progress(id,point) {
    if (!menu.matches(':popover-open')) return;
    const element = menu.querySelector('.queue-details[data-video="'+id+'"]');
    if (element) {
      showTime(element,byId.get(id),point || cards.get(id)?.player?.position);
      if (!upNext.hidden) showRemaining(nowPlaying());
    }
  }
  function previewRow(element,row) {
    // Keep the popover inside the details so a redraw or dismissal removes it too.
    const preview = document.createElement('span');
    preview.className = 'queue-preview';
    preview.popover = 'manual';
    const image = new Image();
    image.hidden = true;
    preview.append(image);
    element.append(preview);
    const thumbnail = MVSWatchThumbnail.attach(image,row.videoUrl,{
      loading:'eager',
      onReady:()=>{
        image.hidden = false;
        if (preview.isConnected && !preview.matches(':popover-open')) preview.showPopover();
      }
    });
    return ()=>{
      thumbnail.destroy();
      preview.remove();
    };
  }
  function describe(parent,row,select) {
    const element = details.content.firstElementChild.cloneNode(true);
    element.dataset.video = row.id;
    const title = element.querySelector('.queue-title');
    const text = title.firstElementChild;
    text.textContent = row.title;
    const target = parent.closest('.action-choice') || parent;
    if (!motion.matches) title.title = row.title;
    let animation, hidePreview;
    target.onpointerenter = event=>{
      if (event.pointerType === 'touch' || event.buttons) return;
      hidePreview = previewRow(element,row);
      const overflow = title.scrollWidth-title.clientWidth;
      if (!motion.matches || overflow <= 0) return;
      title.classList.add('scrolling');
      animation = text.animate([{transform:'translateX(0)'},{transform:'translateX(-'+overflow+'px)'}],
        {delay:400,duration:Math.max(900,overflow*25),fill:'forwards'});
    };
    target.onpointerdown = target.onpointerleave = ()=>{
      hidePreview?.();
      hidePreview = null;
      animation?.cancel();
      title.classList.remove('scrolling');
    };
    const meta = element.querySelector('.queue-meta');
    const names = lists.filter(list=>row.lists?.includes(list.id)).map(list=>list.name);
    meta.textContent = [MVSLunaInsights.creators(row)[0]?.name,label(row.topic),...names].filter(Boolean).join(' · ');
    meta.title = meta.textContent;
    showTime(element,row,cards.get(row.id)?.player?.position);
    parent.onclick = ()=>select();
    MVSSummaryTimeline.attach(element.querySelector('.timeline-track'),{
      id:row.id,play:select,feedback,
      duration:()=>cards.get(row.id)?.player?.duration || row.resumeDuration || row.duration
    });
    parent.append(element);
  }
  function showCurrent() {
    if (upNext.hidden) return;
    const playing = nowPlaying();
    now.querySelector('.queue-details')?.remove();
    now.hidden = !playing;
    if (playing) describe(now,playing,seconds=>{
      if (current()?.dataset.video === playing.id) resume(playing,seconds);
    });
    const hasNext = !!nextItem();
    remaining.hidden = !playing && !hasNext;
    if (!remaining.hidden) showRemaining(playing);
    primary.hidden = clear.hidden = !hasNext;
    clear.textContent = filtering() ? 'Clear matches' : 'Clear queue';
    confirm.querySelector('strong').textContent = filtering() ? 'Clear matching videos?' : 'Clear queue?';
    const first = now.hidden && !pending;
    primary.textContent = autoplay ? (first ? 'Play queue' : 'Play next') :
      (first ? 'Open first video' : 'Open next');
  }
  function resume(row,seconds) {
    menu.hidePopover();
    const card = cards.get(row.id);
    if (card?.player?.started) {
      focus(card.node);
      if (seconds !== undefined) void card.player.playAt(seconds);
      return;
    }
    const previous = current();
    cancelCountdown();
    // Browsing unfinished videos should never enqueue an unqueued player.
    play(row,previous,seconds);
  }
  function move(id,index,focusOptions) {
    const queue = items.filter(matches);
    const from = queue.findIndex(row=>row.id === id);
    if (from < 0 || index === from || index < 0 || index >= queue.length) return;
    queue.splice(index,0,...queue.splice(from,1));
    // Only permute matching slots. Hidden rows keep their exact positions.
    let i = 0;
    items = items.map(row=>matches(row) ? queue[i++] : row);
    update();
    list.children[index].querySelector('.move-action').focus(focusOptions);
  }
  function drawProgress() {
    const active = document.activeElement;
    const key = active.closest('.queue-resume')?.dataset.key;
    resumeList.replaceChildren();
    inProgress.querySelector('.queue-empty').textContent = filtering() ? 'No unfinished videos match these filters.' : hasUnfinished ?
      'Your unfinished videos are on hidden lists.' :
      'Videos appear here from 5% watched until you reach 95%.';
    for (const row of visible(unfinished)) {
      const entry = resumeTemplate.content.firstElementChild.cloneNode(true);
      entry.dataset.key = row.id;
      const run = entry.querySelector('.run-action');
      run.ariaLabel = (cards.get(row.id)?.player?.started ? 'Focus ' : autoplay ? 'Resume ' : 'Open ') + row.title;
      describe(run,row,seconds=>resume(row,seconds));
      attach(entry.lastElementChild,row);
      resumeList.append(entry);
      if (key === row.id) (active.matches('.run-action') ? run : entry.querySelector('.queue-video')).focus();
    }
    if (key && !resumeList.contains(document.activeElement)) tabs[1].focus();
  }
  function draw() {
    cancelDrag?.();
    drawFilters();
    if (!inProgress.hidden) return drawProgress();
    showCurrent();
    list.replaceChildren();
    upNext.querySelector('.queue-empty').textContent = filtering() ?
      'No queued videos match these filters.' : 'Add a video to choose what plays next.';
    const queue = visible(items);
    for (const [index,row] of queue.entries()) {
      const entry = template.content.firstElementChild.cloneNode(true);
      entry.dataset.key = row.id;
      const handle = entry.querySelector('.move-action');
      handle.title = 'Drag or use ↑ and ↓ to reorder · Home for top · End for bottom';
      handle.ariaLabel = 'Move ' + row.title;
      for (const [side,key,target] of [['top','Home',0],['bottom','End',queue.length-1]]) {
        const button = entry.querySelector('.queue-'+side);
        button.ariaLabel = button.title+' · '+row.title;
        button.disabled = index === target;
        // Keyboard activation has detail 0 and should keep the focused handle visible.
        button.onclick = event=>move(row.id,target,{preventScroll:event.detail > 0});
        handle.addEventListener('keydown',event=>{
          if (event.key !== key || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          event.preventDefault();
          if (!list.classList.contains('reordering')) move(row.id,target);
        });
      }
      const run = entry.querySelector('.run-action');
      run.ariaLabel = (autoplay ? 'Play ' : 'Open ') + row.title;
      describe(run,row,seconds=>start(row,seconds));
      const drop = entry.querySelector('.remove-queued');
      drop.title = 'Remove from queue';
      drop.ariaLabel = 'Remove ' + row.title + ' from queue';
      drop.onclick = ()=>{
        take(row.id);
        update();
        const neighbor = list.children[Math.min(index,list.children.length-1)];
        if (neighbor) neighbor.querySelector('.remove-queued').focus();
        else if (menu.matches(':popover-open')) filters.trigger.focus();
      };
      list.append(entry);
    }
    cancelDrag = MVSSummaryActions.reorder(list,move,{scroller:list.parentElement});
  }
  function resetPanel() {
    setConfirm(false);
    list.replaceChildren();
    resumeList.replaceChildren();
    now.querySelector('.queue-details')?.remove();
  }
  function selectTab(tab) {
    resetPanel();
    for (const button of tabs) {
      const selected = button === tab;
      button.ariaSelected = String(selected);
      button.tabIndex = selected ? 0 : -1;
      document.getElementById(button.getAttribute('aria-controls')).hidden = !selected;
    }
    draw();
  }
  for (const tab of tabs) {
    tab.onclick = ()=>selectTab(tab);
    tab.onkeydown = event=>{
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const target = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[1] : tabs.find(button=>button !== tab);
      selectTab(target);
      target.focus();
    };
  }
  // Clicking inside a YouTube iframe bypasses native popover light dismissal.
  window.addEventListener('blur',()=>menu.hidePopover());
  menu.addEventListener('beforetoggle',event=>{
    if (event.newState === 'open') selectTab(items.length ? tabs[0] : tabs[1]);
    else resetPanel();
  });
  function setConfirm(open) {
    remaining.parentElement.hidden = open;
    confirm.hidden = !open;
  }
  clear.onclick = ()=>{ setConfirm(true); cancel.focus(); };
  cancel.onclick = ()=>{ setConfirm(false); clear.focus(); };
  menu.addEventListener('keydown',event=>{
    if (event.key === 'Escape' && !confirm.hidden) {
      event.preventDefault();
      cancel.click();
    }
  });
  confirm.querySelector('.destructive').onclick = ()=>{
    if (!filtering()) inFlight.clear();
    items = items.filter(row=>!matches(row));
    update();
  };
  primary.onclick = ()=>start();
  function queued(id) { return inFlight.has(id) || items.some(item=>item.id===id); }
  function enqueue({id,savedAt},first=addFirst) {
    const row = byId.get(id);
    if (!row || row.savedAt !== savedAt || queued(id)) return;
    const card = cards.get(row.id);
    if (card?.player?.started) track(card.node,row);
    else if (first) items.unshift(row);
    else items.push(row);
    update();
  }
  return {ready,setAutoplay,sync,attach,playback,stopped,progress,refreshProgress,cancelCountdown,waitingOn,beginFinishedAction,queued,enqueue,
    get savingFinished() { return !!pending?.saving; }};
};
