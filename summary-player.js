(() => {
  // Only the active Summaries tab chooses a player. Other windows, paused
  // cards and manually opened PiP windows must not be disturbed.
  const hosted = globalThis.Watchlater?.playerOrigin;
  const youtube = hosted || 'https://www.youtube.com';
  const playing = new Set(), inPip = new Set();
  function tell(frame,action,digit) {
    const source = sources.get(frame);
    // A newly inserted frame starts on the library origin. Keep the last
    // play/pause choice until the isolated player announces it is ready.
    if (hosted && !source?.instance) {
      if (source && (action === 'play' || action === 'pause')) source.pending = action;
      return;
    }
    frame.contentWindow?.postMessage({type:'summary-pip',action,digit},youtube);
  }
  function pauseAll() {
    for (const frame of document.querySelectorAll('.video-media iframe')) tell(frame,'pause');
  }
  function sendQueueRate(frame,rate) {
    if (rate !== undefined) frame.contentWindow.postMessage({type:'summary-queue-rate',rate},youtube);
  }
  const sources = new WeakMap();
  // Watch the space reserved by the card, never the floating iframe itself.
  // Moving the frame to a different parent would restart YouTube.
  let tracked, pausedFloat, pinned;
  const visibility = new IntersectionObserver(entries=>{
    for (const {target,intersectionRatio} of entries) {
      if (target !== tracked || pinned) continue;
      const floating = intersectionRatio < .5;
      target.classList.toggle('floating-video',floating);
      if (!floating && pausedFloat) {
        pausedFloat = null;
        trackPlayback();
      }
    }
  },{threshold:.5});
  // Leaving expanded view is an explicit request to float, even if the
  // restored scroll position puts the card right back in view.
  function floatOnReturn(card) {
    const frame = card.querySelector('.video-media iframe');
    if (!playing.has(frame) || inPip.has(frame) || !frame.isConnected) return;
    // Give the video the viewer just collapsed priority over other grid players.
    pausedFloat = null;
    playing.delete(frame);
    playing.add(frame);
    trackPlayback();
    visibility.disconnect();
    pinned = frame;
    tracked.classList.add('floating-video');
    sources.get(frame).syncThumbnail();
  }
  function unpin() {
    if (!pinned) return;
    const player = sources.get(pinned);
    pinned = null;
    player.syncThumbnail();
    tracked.classList.remove('floating-video');
    visibility.observe(tracked);
  }
  function trackPlayback() {
    const frame = pausedFloat || [...playing].at(-1);
    const media = frame && !inPip.has(frame) ? frame.closest('.videos .video-media') : null;
    if (tracked === media) return;
    unpin();
    visibility.disconnect();
    tracked?.classList.remove('floating-video');
    tracked = media;
    if (tracked) visibility.observe(tracked);
  }
  // Playback can restart on its own. Opening, expanding or focusing a
  // player selects it for shortcuts. Keep the prior one for close.
  const recent = new Set();
  function remember(frame) {
    recent.delete(frame);
    recent.add(frame);
  }
  function forget(frame) {
    flushViewing(sources.get(frame));
    if (pausedFloat === frame) pausedFloat = null;
    recent.delete(frame);
    playing.delete(frame);
    inPip.delete(frame);
    trackPlayback();
  }
  function showProgress(bar,row,point=row) {
    const state = MVSLunaInsights.playback(row), watched = state === 'watched';
    const {resumeSeconds,resumeDuration} = point;
    bar.value = watched ? 1 : resumeDuration ? resumeSeconds / resumeDuration : 0;
    const time = MVSLunaPoints.timestamp;
    bar.ariaValueText = watched ? 'Watched' : resumeDuration ? time(resumeSeconds) + ' of ' + time(resumeDuration)
      : state === 'watching' ? 'In progress' : 'Unwatched';
  }
  // A watch tab or Review can update the same video in the grid.
  function syncProgress(row) {
    for (const bar of document.querySelectorAll('.video-media progress')) {
      if (bar.dataset.video === row.id) showProgress(bar,row);
    }
  }
  // Keep the latest second in memory for Close. Only write periodically or
  // when playback pauses, seeks or leaves the page.
  function flushPosition(player) {
    if (!player?.point) return;
    void MVSSummaryClient.send('playback',{...player.source,...player.point});
    player.point = undefined;
    player.lastWrite = performance.now();
  }
  function flushViewing(player) {
    if (!player?.viewing) return;
    const {session,start,end,from,to,rate,finished} = player.viewing;
    player.viewing = null;
    void MVSSummaryClient.send('viewed',{...player.source,source:player.attempt.origin,session,start,end,from,to,rate,finished});
  }
  window.addEventListener('pagehide',()=>{
    for (const frame of recent) flushViewing(sources.get(frame));
  });
  window.addEventListener('message', event=>{
    if (event.origin !== youtube || !['summary-viewed','summary-playback','summary-player-focus','summary-player-enter','summary-buffering','summary-position','summary-theatre'].includes(event.data?.type)) return;
    const frame = [...document.querySelectorAll('.video-media iframe')].find(f=>f.contentWindow === event.source);
    if (!frame) return;
    if (event.data.type === 'summary-player-enter') return MVSSummaryTimeline.close();
    if (event.data.type === 'summary-player-focus') return remember(frame);
    if (event.data.type === 'summary-theatre') {
      if (frame !== document.activeElement || document.querySelector('dialog[open]:not(#reviewer),:popover-open') || document.fullscreenElement) return;
      if (event.data.key === '?') return document.getElementById('keyboard-shortcuts').click();
      if (document.querySelector('#reviewer[open]')) return;
      const player = sources.get(frame);
      if (!player?.theatre) return;
      if (event.data.key === 't') player.theatre.click();
      if (event.data.key === 'e') player.expand.click();
      if (event.data.key === 'Escape' && frame.closest('.focus-video')) {
        const close = document.querySelector('#video-panel:not([hidden]) .chat-close');
        if (close) close.click();
        else if (player.theatre.ariaPressed === 'true') player.theatre.click();
        else player.expand.click();
      }
      return;
    }
    const player = sources.get(frame);
    if (!player) return;
    const {source,showFallback,attempt} = player;
    if (event.data.type === 'summary-viewed') {
      player.viewing = event.data.part;
      if (event.data.flush) flushViewing(player);
      return;
    }
    if (event.data.type === 'summary-position') {
      const {resumeSeconds,resumeDuration,flush} = event.data;
      if (!Number.isSafeInteger(resumeSeconds) || resumeSeconds < 0 ||
          !Number.isSafeInteger(resumeDuration) || resumeDuration <= resumeSeconds) return;
      player.point = attempt.position = {resumeSeconds,resumeDuration,inProgress:event.data.inProgress,nearEnd:event.data.nearEnd === true};
      player.draw(player.point);
      player.onPosition?.(player.point);
      if (flush || player.lastWrite === undefined || performance.now()-player.lastWrite >= 10000)
        flushPosition(player);
      return;
    }
    if (event.data.type === 'summary-buffering') return showFallback?.(event.data.seconds);
    attempt.retry?.update(event.data);
    const {playing:active,pip,watching,rate,duration} = event.data;
    if (Number.isFinite(duration) && duration > 0) attempt.duration = duration;
    if (Number.isFinite(rate) && rate > 0 && rate !== attempt.rate) {
      attempt.rate = rate;
      player.onPosition?.(attempt.position);
    }
    // The embed announces itself at document_start, before it has to create a video.
    if (!player.instance) sendQueueRate(frame,attempt.queueRate);
    player.instance = event.data.instance;
    if (player.instance && player.pending) {
      tell(frame,player.pending);
      delete player.pending;
    }
    if (event.data.paused) attempt.paused = true;
    if (event.data.started && attempt?.transfer) void transferPlayback(attempt);
    if (watching === false) player.point = undefined;
    if (typeof watching === 'boolean') {
      const starting = !attempt.started || attempt.paused;
      attempt.paused = false;
      attempt.started = watching;
      if (!watching) attempt.position = undefined;
      void MVSSummaryClient.send('playback',{...source,watching});
      // Seeking and rebuffering can emit playing again without a new selection.
      if (!watching || starting) player.onPlayback?.(watching);
    }
    // Keep a paused floating player available for Resume. It isn't playing
    // and must not be eligible for automatic picture-in-picture.
    if (active || frame === pausedFloat) pausedFloat = null;
    if (event.data.paused && !active && !pip && tracked?.contains(frame) &&
        tracked.matches('body:not(.focus-open) .floating-video')) pausedFloat = frame;
    if (active && frame.isConnected) playing.add(frame);
    else playing.delete(frame);
    if (pip && frame.isConnected) inPip.add(frame);
    else inPip.delete(frame);
    trackPlayback();
  });
  // A pre-roll can make sound, but only playback of the video itself
  // completes a sidebar handoff. Never close a reused, active or pinned tab.
  async function transferPlayback(attempt) {
    const {frame,transfer} = attempt;
    const {tabId,windowId,url,token} = transfer;
    const stillHere = ()=>attempt.transfer === transfer && !document.hidden && frame.isConnected && frame.closest('.focus-video');
    if (!stillHere()) return;
    try {
      const here = await chrome.tabs.getCurrent();
      if (!here?.active || here.windowId !== windowId || here.id === tabId) return;
      const state = await chrome.tabs.sendMessage(here.id,{type:'summary-playing',url:frame.src});
      if (!state || !stillHere()) return;
      const finish = state === 'content';
      const result = await chrome.tabs.sendMessage(tabId,{type:'summary-transfer',token,finish},{frameId:0});
      if (!result?.ok || !finish) return;
      const tab = await chrome.tabs.get(tabId);
      if (!stillHere()) return;
      attempt.transfer = null;
      if (!tab.active && !tab.pinned && !tab.pendingUrl && tab.windowId === windowId && tab.url === url)
        await chrome.tabs.remove(tabId);
    } catch { /* The original watch tab may have closed or navigated. */ }
  }
  async function requestPlayer(frame,action,seconds,precise = false) {
    if (hosted && frame.closest('.video-media')?.hasAttribute('aria-busy')) return action === 'position' ? null : 'unloaded';
    const {port1,port2} = new MessageChannel();
    try {
      return await new Promise(resolve=>{
        const timer = setTimeout(()=>resolve(null),action === 'position' ? 350 : 9000);
        port1.onmessage = event=>{ clearTimeout(timer); resolve(event.data); };
        frame.contentWindow.postMessage({type:'summary-pip',action,seconds,precise},youtube,[port2]);
      });
    } finally { port1.close(); }
  }
  async function openOnYouTube(link,frame,at) {
    const url = new URL(link.href);
    if (at !== undefined) {
      url.searchParams.set('t',at+'s');
    } else if (frame) {
      // Ask only for a position. A loading or unavailable player falls back to the card link.
      const seconds = await requestPlayer(frame,'position');
      if (!frame.isConnected) return;
      if (Number.isSafeInteger(seconds) && seconds >= 0) {
        if (seconds) url.searchParams.set('t',seconds+'s');
        else url.searchParams.delete('t');
      }
    }
    // Switching tabs here is a handoff, so don't pop the outgoing player into PiP.
    const wasPlaying = playing.delete(frame);
    if (pausedFloat === frame) pausedFloat = null;
    trackPlayback();
    try {
      await chrome.tabs.create({url:url.href,active:true});
      if (frame) tell(frame,'pause');
    } catch {
      if (wasPlaying && frame.isConnected) playing.add(frame);
      trackPlayback();
      document.querySelector('#notice').textContent = 'Couldn’t open the video.';
    }
  }
  function syncMode(card) {
    if (hosted) return;
    const frame = card.querySelector('iframe');
    if (frame) frame.contentWindow?.postMessage({
      type:'summary-player-mode',theatre:sources.get(frame)?.theatre?.ariaPressed === 'true',
      expanded:card.classList.contains('focus-video')
    },youtube);
  }
  // Only the isolated script in the focused embed may request an edit or a new tab.
  chrome.runtime.onMessage.addListener((message,sender)=>{
    const stamp = message?.type === 'summary-timestamp';
    if ((!stamp && message?.type !== 'summary-open-youtube') || sender.id !== chrome.runtime.id ||
        document.querySelector('dialog[open]:not(#reviewer),:popover-open') || document.fullscreenElement) return;
    const frame = document.activeElement, player = sources.get(frame);
    if (!message.instance || player?.instance !== message.instance) return;
    if (!stamp && (!frame.matches('body.theatre-open .focus-video iframe') || document.querySelector('#reviewer[open]'))) return;
    void chrome.tabs.getCurrent().then(tab=>{
      if (!tab || tab.id !== sender.tab?.id || frame !== document.activeElement) return;
      if (stamp) return player.onTimestamp();
      const link = frame.closest('.video').querySelector('.player-heading a');
      if (link && MVSReaderCore.canonical(link.href)) void openOnYouTube(link,frame);
    });
  });
  // Forms and menus keep their keys. Escape belongs to the active panel or view.
  document.addEventListener('keydown',event=>{
    const action = MVSSummaryShortcut(event);
    const stamp = action === 'timestamp';
    const layout = action === 'theatre' || action === 'expand';
    if (!action || action === 'escape' || action === 'help' || document.querySelector('dialog[open]:not(#reviewer),:popover-open')) return;
    for (const node of [...event.composedPath(),document.activeElement]) {
      if (!(node instanceof Element)) continue;
      if (node.isContentEditable || node.matches('input,textarea,select,[contenteditable],[role=textbox],[role=combobox],[role=searchbox]')) return;
      if (layout && node.matches('.theatre-video,.expand-video,.floating-view,.video-height')) continue;
      if (!stamp && node.matches('button,a,summary,[role=button],[role=separator],#video-tools')) return;
    }
    const review = document.querySelector('#reviewer[open]');
    const expanded = document.querySelector('.focus-video');
    const scope = review || (document.body.classList.contains('theatre-open') && expanded) || document;
    const frame = [...recent].reverse().find(candidate=>scope.contains(candidate));
    if (stamp) {
      if (!frame || document.fullscreenElement) return;
      event.preventDefault();
      if (!event.repeat) sources.get(frame).onTimestamp();
      return;
    }
    if (layout) {
      const button = sources.get(frame)?.[action];
      if (!button || document.fullscreenElement) return;
      event.preventDefault();
      if (!event.repeat) button.click();
      return;
    }
    if (action === 'open') {
      const card = frame?.closest('.video,#review-body') || review || expanded || document;
      const links = card.querySelectorAll('.player-heading a');
      if (links.length !== 1 || !MVSReaderCore.canonical(links[0].href)) return;
      event.preventDefault();
      if (!event.repeat) void openOnYouTube(links[0],frame);
      return;
    }
    if (!frame) return;
    event.preventDefault();
    if (!event.repeat || MVSSummaryShortcut.repeats(action))
      tell(frame,action,action === 'percentage' ? Number(event.key) : undefined);
  });
  let tabPip = true, windowPip;
  function resumeInline(event) {
    if (event.isTrusted && !document.hidden) {
      for (const frame of inPip) tell(frame,'restore');
    }
  }
  window.addEventListener('pointerdown',resumeInline,true);
  window.addEventListener('keydown',resumeInline,true);
  chrome.storage.local.get(['summariesAutoPip','summariesWindowPip']).then(data=>{
    tabPip = data.summariesAutoPip !== false;
    windowPip = data.summariesWindowPip;
  });
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area !== 'local') return;
    if (changes.summariesAutoPip) tabPip = changes.summariesAutoPip.newValue !== false;
    if (changes.summariesWindowPip) windowPip = changes.summariesWindowPip.newValue;
  });
  if (hosted) {
    // A tab can stay visible when another window takes focus. The
    // companion reports both kinds of switch even with focus in YouTube.
    let away=!document.hasFocus(), timer;
    function leave(enabled) {
      if (away) return;
      away=true;
      const frame=[...playing].at(-1);
      if (enabled && !inPip.size && !document.fullscreenElement && frame?.isConnected) tell(frame,'leave');
    }
    document.addEventListener('watchlater-focus',({detail})=>{
      clearTimeout(timer);
      if (detail==='window') timer=setTimeout(()=>leave(windowPip ?? tabPip),350);
      if (detail==='tab') leave(tabPip);
      if (detail!=='back' || !away) return;
      away=false;
      for (const frame of document.querySelectorAll('.video-media iframe')) {
        tell(frame,'return');
        if (!tabPip && !(windowPip ?? tabPip)) tell(frame,'restore');
      }
    });
  } else chrome.tabs.getCurrent().then(tab=>{
    if (!tab) return;
    let active = tab.active, currentWindow = tab.windowId;
    let focused, timer, away = false;
    function checkWindow() {
      chrome.windows.get(currentWindow).then(win=>{
        if (win.id === currentWindow && focused === undefined) focused = win.focused;
      }).catch(()=>{});
    }
    checkWindow();
    function leave(enabled) {
      if (away) return;
      away = true;
      if (!enabled || inPip.size || document.fullscreenElement) return;
      const frame = [...playing].at(-1);
      if (!frame?.isConnected) return;
      // Extension messaging can carry a recent interaction from Summaries
      // into the playing embed, even when focus is in the tools.
      const instance = sources.get(frame)?.instance;
      void chrome.tabs.sendMessage(tab.id,{type:'summary-auto-pip',instance}).catch(()=>false).then(sent=>{
        if (!frame.isConnected) return;
        if (!away && sent) tell(frame,'return');
        else if (away && !sent) tell(frame,'leave');
      });
    }
    function back() {
      if (!away) return;
      away = false;
      for (const frame of document.querySelectorAll('.video-media iframe')) {
        tell(frame,'return');
        if (!tabPip && !(windowPip ?? tabPip)) tell(frame,'restore');
      }
    }
    chrome.windows.onFocusChanged.addListener(windowId=>{
      const wasFocused = focused;
      focused = windowId === currentWindow;
      if (focused) {
        clearTimeout(timer);
        if (active) back();
      } else if (wasFocused && active) {
        // Ignore brief switches. WINDOW_ID_NONE also covers other apps.
        timer = setTimeout(()=>leave(windowPip ?? tabPip),350);
      }
    });
    chrome.tabs.onAttached.addListener((tabId,{newWindowId})=>{
      if (tabId !== tab.id) return;
      clearTimeout(timer);
      currentWindow = newWindowId;
      focused = undefined;
      checkWindow();
    });
    chrome.tabs.onActivated.addListener(({tabId,windowId})=>{
      for (const frame of document.querySelectorAll('.video-media iframe')) {
        const attempt = sources.get(frame)?.attempt;
        if (attempt?.transfer?.tabId === tabId) attempt.transfer = null;
      }
      if (windowId !== currentWindow || active === (tabId === tab.id)) return;
      active = tabId === tab.id;
      // Background tab changes shouldn't override the window preference.
      if (focused === false) return;
      if (active) back();
      else leave(tabPip);
    });
  });

  // A chrome-extension: page supplies no HTTP referrer. Identify this app to
  // YouTube for just the requested player navigation using its installed ID.
  function playerRule(api, tabId, src) {
    const name = api.runtime.getManifest().name.toLowerCase().replace(/\s+/g, '-');
    const client = 'https://' + name + '.' + api.runtime.id + '/';
    return {
      // Concurrent tabs and quickly replaced players must not remove each other's rules.
      id: 1000000 + crypto.getRandomValues(new Uint32Array(1))[0] % 1000000000,
      action: {type:'modifyHeaders', requestHeaders:[{header:'referer', operation:'set', value:client}]},
      condition: {
        initiatorDomains:[api.runtime.id], tabIds:[tabId], resourceTypes:['sub_frame'],
        urlFilter:'|' + src + '|', isUrlFilterCaseSensitive:true
      }
    };
  }

  function attach(parent, row, feedback, {beforeOpen,afterStop,onPlayback,onPosition,onTimestamp} = {}) {
    const url = MVSReaderCore.canonical(row.videoUrl);
    if (!url || url !== row.videoUrl) return;
    const id = new URL(url).searchParams.get('v');
    const media = parent.querySelector('.video-media'), thumb = media.querySelector('a');
    const badge = media.querySelector('.duration-badge');
    const bar = media.querySelector('progress');
    const track = bar.parentElement;
    bar.dataset.video = row.id;
    const draw = point=>showProgress(bar,row,point);
    const controls = document.getElementById('player-controls').content.cloneNode(true);
    const close = controls.querySelector('.player-close'), error = controls.querySelector('.player-error');
    const fallback = controls.querySelector('.player-fallback');
    const expand = parent.matches('.video') && controls.querySelector('.expand-video');
    const theatre = expand && controls.querySelector('.theatre-video');
    const back = expand && controls.querySelector('.return-video');
    if (back) {
      media.append(back.parentElement);
      // Keep the card controls in place and route both sets through the same handlers.
      for (const control of [expand,theatre,close]) {
        const button = control.cloneNode(true);
        button.className = control === close ? 'floating-close' : 'floating-view';
        button.removeAttribute('aria-pressed');
        button.onclick = ()=>{
          control.click();
          if (control !== close) media.focus({preventScroll:true});
        };
        back.parentElement.append(button);
      }
      back.onclick = ()=>{
        if (pinned === current?.frame) unpin();
        const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
        media.focus({preventScroll:true});
        media.scrollIntoView({block:'center',behavior});
        if (current?.frame) remember(current.frame);
      };
    }
    const actions = parent.querySelector('.thumbnail-actions');
    let current, startTimer;
    const duration = ()=>current?.duration || current?.position?.resumeDuration || row.resumeDuration || row.duration;
    MVSSummaryTimeline.attach(track,{id,duration,play:playAt,feedback});

    function showFallback(seconds) {
      clearTimeout(startTimer);
      if (!current || !Number.isSafeInteger(seconds) || seconds < 0) return fallback.remove();
      fallback.textContent = 'Open at ' + MVSLunaPoints.timestamp(seconds) + ' on YouTube ↗';
      fallback.onclick = ()=>openOnYouTube(thumb,current.frame,seconds);
      parent.querySelector('.player-heading').append(fallback);
    }
    function watchStart(seconds) {
      // The initial start can stall before YouTube emits a seek event.
      // The embed takes over reporting once it starts seeking or playing.
      startTimer = setTimeout(()=>showFallback(seconds),8000);
    }

    function syncHeading() {
      const heading = parent.querySelector('.player-heading');
      const title = heading.querySelector('a');
      title.href = current?.href || url;
      title.title = hosted ? (theatre ? 'Open in Theatre mode · ⌘-click or Ctrl-click for YouTube' : 'Open on YouTube') :
        theatre ? 'Open in Theatre mode · ⌘-click or Ctrl-click for YouTube with the sidebar' :
        'Open YouTube in a new tab with the sidebar · ⌘-click or Ctrl-click for just the video';
      if (current) heading.append(close);
      else close.remove();
      // Keep the controls available without covering YouTube's player.
      if (actions) {
        const host = current ? parent.querySelector('.video-actions') : media;
        if (actions.parentElement !== host) {
          if (current) host.prepend(actions);
          else host.append(actions);
        }
      }
      if (expand) heading.append(expand,theatre);
    }

    function stop() {
      if (!current) return;
      flushPosition(sources.get(current.frame));
      forget(current.frame);
      current.retry?.remove();
      current.frame?.remove();
      current.release?.();
      current = null;
      syncHeading();
      error.remove();
      showFallback(null);
      syncThumbnail();
      badge.hidden = !badge.textContent;
      media.removeAttribute('aria-busy');
      afterStop?.();
    }
    close.onclick = () => { stop(); thumb.focus({preventScroll:true}); };
    function playAt(seconds,options) {
      if (pinned && pinned === current?.frame) unpin();
      return openPlayer(null,seconds,{...options,play:true});
    }
    async function openPlayer(anchor, seconds, {transfer,queued=false,play=false,queueRate,reload=false} = {}) {
      if (anchor === thumb && row.watching && !row.watched && Number.isSafeInteger(row.resumeSeconds) && row.resumeSeconds > 0)
        seconds = row.resumeSeconds;
      // A sidebar position or a timeline click has no timestamp link.
      const href = anchor?.href ?? url + '&t=' + seconds + 's';
      if (!reload && anchor !== thumb && current?.frame?.isConnected) {
        const {frame} = current;
        showFallback(null);
        remember(frame);
        media.focus({preventScroll:true});
        // A message sent to the initial about:blank document would be lost.
        // Keep only the last choice, scoped to this player load.
        if (media.hasAttribute('aria-busy')) {
          if (play) watchStart(seconds);
          current.onReady = ()=>openPlayer(anchor,seconds,{transfer,queued,play,queueRate});
          return;
        }
        // An Up next timeline click can reuse a player that is already loaded.
        sendQueueRate(frame,queueRate);
        const request = current.seek = requestPlayer(frame,play ? 'play-at' : 'seek',seconds);
        const result = await request;
        // Closing, switching videos or selecting a later time supersedes this request.
        if (current?.seek !== request || !frame.isConnected || result === 'cancelled') return;
        if (result === 'sought') {
          if (transfer) {
            current.transfer = transfer;
            if (playing.has(frame)) void transferPlayback(current);
          }
          showFallback(null);
          current.href = href;
          syncHeading();
          if (!parent.classList.contains('focus-video')) media.scrollIntoView({block:'nearest'});
          return;
        }
        if (result === 'stalled' || result === 'blocked' || play && !result) return showFallback(seconds);
        // Only replace an unstarted or failed embed. Leave active playback intact.
        if (result !== 'unloaded') {
          feedback.show('Couldn’t jump to that time. Try again or ⌘-click to open on YouTube.');
          return;
        }
        // A timestamp chosen before Play can replace the untouched poster.
        transfer ??= current.transfer;
        if (current.started === undefined) queueRate ??= current.queueRate;
      }
      beforeOpen?.();
      stop();
      const attempt = {href,transfer,queueRate,origin:queued ? 'Queue' : expand ? 'Library' : 'Review'};
      current = attempt;
      syncHeading();
      media.setAttribute('aria-busy', 'true');
      // Capture one choice for both the navigation and the iframe permission.
      const autoplay = play || MVSSummaryPlayer.autoplay;
      const src = (hosted ? hosted + '/?video=' + id : youtube + '/embed/' + id + '?playsinline=1&rel=0') +
        (autoplay ? '&autoplay=1' : '') + (seconds ? '&start=' + seconds : '');
      try {
        if (!hosted) {
          const tab = await chrome.tabs.getCurrent();
          if (current !== attempt) return;
          const rule = playerRule(chrome, tab.id, src);
          const update = changes => chrome.declarativeNetRequest.updateSessionRules(changes);
          await update({addRules:[rule]});
          const release = () => {
            if (!attempt.release) return;
            attempt.release = null;
            void update({removeRuleIds:[rule.id]}).catch(() => {});
          };
          attempt.release = release;
          if (current !== attempt) { release(); return; }
        }
        const frame = document.createElement('iframe');
        sources.set(frame,{source:{pageUrl:url,savedAt:row.savedAt},showFallback,attempt,draw,theatre,expand,onPlayback,onPosition,onTimestamp,syncThumbnail});
        attempt.frame = frame;
        // Crossing directly between the iframe and the progress strip can
        // skip pointerleave in the document the pointer is leaving.
        frame.onpointerover = MVSSummaryTimeline.close;
        if (!hosted) frame.onpointerout = ()=>frame.contentWindow?.postMessage({type:'summary-panel-enter'},youtube);
        frame.title = 'YouTube player · ' + row.title;
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        frame.allow = (autoplay ? 'autoplay; ' : '') + 'encrypted-media; fullscreen; picture-in-picture';
        frame.onload = () => {
          attempt.release?.();
          if (current !== attempt) return;
          media.removeAttribute('aria-busy');
          if (parent.classList.contains('focus-video')) syncMode(parent);
          const onReady = attempt.onReady;
          attempt.onReady = null;
          void onReady?.();
        };
        frame.src = src;
        syncThumbnail();
        badge.hidden = true;
        media.append(frame);
        if (hosted) attempt.retry = Watchlater.playerRetry(parent,()=>{
          if (current !== attempt) return;
          // Recreate the frame here so the player still sees its trusted
          // parent as referrer. The failed frame may never answer a seek.
          const resume = attempt.position?.resumeSeconds ?? seconds ?? 0;
          const rate = attempt.position ? attempt.rate : queueRate;
          void openPlayer(null,resume,{reload:true,queued,play,queueRate:rate});
        });
        if (play) watchStart(seconds);
        remember(frame);
        if (anchor !== thumb && !parent.classList.contains('focus-video')) media.scrollIntoView({block:'nearest'});
        media.tabIndex = -1;
        media.focus({preventScroll:true});
      } catch {
        attempt.release?.();
        if (current !== attempt) return;
        media.removeAttribute('aria-busy');
        syncThumbnail();
        badge.hidden = true;
        media.append(error);
        close.focus({preventScroll:true});
      }
    }

    thumb.tabIndex = 0;
    const playLabel = document.createElement('span');
    thumb.append(playLabel);
    function syncThumbnail() {
      const floating = pinned && pinned === current?.frame;
      thumb.hidden = !!current && !floating;
      // Modified clicks on the bar still follow the thumbnail's link.
      const host = thumb.hidden ? media : thumb;
      if (track.parentElement !== host) host.append(track);
      playLabel.textContent = floating ? 'Return video here' : '▶  Watch here';
      thumb.ariaLabel = (floating ? 'Return video here' : 'Watch here')+' · '+row.title;
      thumb.title = (floating ? 'Return video here' : 'Load YouTube player')+' · ⌘-click to open on YouTube';
    }
    // The summary can arrive while the user watches. Wire the fresh links
    // without replacing the thumbnail, controls or running iframe.
    function update(item) {
      row = item;
      if (back) {
        back.querySelector('span').textContent = row.title;
        back.ariaLabel = 'Return to video · ' + row.title;
      }
      draw(sources.get(current?.frame)?.point);
      syncHeading();
      syncThumbnail();
      if (current?.frame) current.frame.title = 'YouTube player · ' + row.title;
      for (const anchor of [thumb, ...parent.querySelectorAll('.moment, .verdict a')]) {
        const seconds = Number(anchor.href.match(/&t=(\d+)s$/)?.[1] || 0);
        if (anchor !== thumb) anchor.title = 'Watch from ' + MVSLunaPoints.timestamp(seconds) + ' · ⌘-click to open on YouTube';
        anchor.onclick = event => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
              media.clientWidth < 200 || media.clientHeight < 200 && parent.clientHeight < 200) return;
          event.preventDefault();
          if (anchor === thumb && pinned && pinned === current?.frame) {
            unpin();
            remember(current.frame);
            return media.focus({preventScroll:true});
          }
          void openPlayer(anchor, seconds);
        };
      }
    }
    update(row);
    function watch(resume = false) {
      if (current && !error.isConnected) {
        if (hosted && resume === true && current.frame) tell(current.frame,'play');
        close.focus({preventScroll:true});
      }
      else void openPlayer(thumb,0);
    }
    function seek(link,seconds,transfer) {
      if (media.clientWidth < 200) return false;
      void openPlayer(link,seconds,{transfer});
      return true;
    }
    function cancelTransfer() {
      if (current) current.transfer = null;
    }
    return {stop,update,watch,seek,playAt,cancelTransfer,theatre,
      playQueued(seconds,queueRate) {
        const options = {queued:true,queueRate};
        return seconds === undefined ? openPlayer(thumb,0,options) : playAt(seconds,options);
      },
      get duration() { return duration(); },
      async readTime(precise = false) {
        const frame = current?.frame;
        if (!frame?.isConnected) return;
        const value = await requestPlayer(frame,'position',undefined,precise);
        if (frame !== current?.frame) return;
        // Older player frames can still report a whole-second position.
        return precise && Number.isFinite(value) ? {seconds:value} : value;
      },
      get open() { return !!current && current.started !== false && !error.isConnected; },
      get started() { return current?.started === true; },
      get paused() { return current?.paused === true; },
      get rate() { return current?.rate ?? current?.queueRate; },
      get position() { return current?.position; }
    };
  }
  function select(card) {
    const frame = card.querySelector('.video-media iframe');
    if (frame && frame === pinned) unpin();
    if (frame) remember(frame);
  }
  globalThis.MVSSummaryPlayer = {autoplay:false,attach,syncProgress,syncMode,select,floatOnReturn,pauseAll};
})();
