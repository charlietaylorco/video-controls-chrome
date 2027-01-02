// The hosted player gets PiP controls only. Playback, position and history
// still belong to its YouTube API player on the isolated player origin.
(() => {
  if (window === window.top) return;
  const hosted = 'https://watchlater-player.charlie-36f.workers.dev';
  const ancestors = location.ancestorOrigins;
  const web = ancestors.length === 2 && ancestors[0] === hosted &&
    ancestors[1] === 'https://watchlater-library.charlie-36f.workers.dev';
  const origin = chrome.runtime.getURL('').slice(0,-1);
  if (!web && (window.parent !== window.top || ancestors[0] !== origin)) return;
  let away = false, automatic, pending;
  window.addEventListener('pointerdown',resumeInline,true);
  window.addEventListener('keydown',resumeInline,true);
  function picture(action) {
    if (action === 'leave') {
      away = true;
      void popOut(web);
    } else if (action === 'return') {
      away = false;
      if (automatic?.paused) restore();
    } else if (action === 'restore') restore();
  }
  if (web) {
    chrome.runtime.onMessage.addListener((message,sender)=>{
      if (sender.id === chrome.runtime.id && !sender.tab && message?.type === 'watchlater-pip-activate' && away)
        void popOut();
    });
    const reportPip = () => parent.postMessage({type:'watchlater-pip',pip:!!document.pictureInPictureElement},hosted);
    document.addEventListener('enterpictureinpicture',reportPip,true);
    document.addEventListener('leavepictureinpicture',()=>{ automatic = null; reportPip(); },true);
    window.addEventListener('message',event=>{
      if (event.source === parent && event.origin === hosted && event.data?.type === 'watchlater-pip')
        picture(event.data.action);
    });
    return;
  }
  // Review and the grid can have the same YouTube URL open simultaneously.
  const instance = crypto.randomUUID();
  const playerVideo = () => document.querySelector('#movie_player video.html5-main-video') || document.querySelector('video');
  function contentVideo() {
    const video = playerVideo();
    if (video && !video.closest('.ad-showing, .ad-interrupting')) return video;
  }
  window.MVSYouTubeSpeedKeys = window.MVSBindSpeedKeys(contentVideo);
  window.MVSSummaryHover = {
    preview:(event,track)=>MVSSummaryTimeline.player(event,track,contentVideo),
    enableClicks:selector=>MVSSummaryTimeline.playerClicks(selector,contentVideo)
  };
  window.MVSSummaryPosition(contentVideo,(point,flush)=>window.parent.postMessage({type:'summary-position',...point,flush},origin),true);
  window.MVSWatchSession(contentVideo,(part,flush)=>window.parent.postMessage({type:'summary-viewed',part,flush},origin));
  const jumps = {rewind:-5, forward:5, 'rewind-ten':-10, 'forward-ten':10};
  const baseRate = video=>window.MVSYouTubeSpeedKeys.baseRate?.(video) ?? video.playbackRate;
  // A poster may load or replace its media on Play. Keep the speed through
  // that first content start, without changing the media element's default.
  let queueRate;
  function applyQueueRate(video,started) {
    if (queueRate === undefined || !video?.readyState || video.error || video.ended) return;
    const rate = queueRate;
    if (started) queueRate = undefined;
    if (baseRate(video) === rate) return;
    try { video.playbackRate = rate; }
    catch (error) {
      if (error.name !== 'NotSupportedError') throw error;
      queueRate = undefined;
    }
  }
  function playing() {
    return [...document.querySelectorAll('video')].find(video =>
      !video.paused && !video.ended && !video.error && video.videoWidth && video.readyState >= 2);
  }
  function report(event) {
    if (event && !(event.target instanceof HTMLVideoElement)) return;
    const video = event?.target;
    const main = event?.isTrusted && video === playerVideo();
    const started = main && event.type === 'playing' && !video.paused;
    const watching = main && !video.closest('.ad-showing, .ad-interrupting') &&
      ['playing','ended'].includes(event.type) ? event.type === 'playing' : undefined;
    const paused = main && event.type === 'pause' && video.paused && !video.ended;
    const content = main && video === contentVideo();
    if (content && (event.type === 'loadedmetadata' || started)) applyQueueRate(video,started);
    const rate = content ? baseRate(video) : undefined;
    // Respect a new selection made before Play. A source reset has no metadata.
    if (queueRate !== undefined && content && event.type === 'ratechange' && video.readyState)
      queueRate = rate;
    const duration = content && !video.closest('.ytp-live') ? video.duration : undefined;
    window.parent.postMessage({type:'summary-playback',instance,playing:!!playing(),pip:!!document.pictureInPictureElement,watching,started,paused,rate,duration},origin);
  }
  function restore() {
    if (automatic && document.pictureInPictureElement === automatic)
      void document.exitPictureInPicture().catch(()=>{});
    automatic = null;
  }
  // Opening PiP consumes the browser's transient user activation. Keep the
  // existing window through repeat tab switches until the viewer interacts.
  function resumeInline(event) {
    if (automatic && event.isTrusted && !document.hidden) restore();
  }
  async function popOut(askLibrary = false) {
    const video = playing();
    if (pending || !video || document.pictureInPictureElement || document.fullscreenElement ||
        !document.pictureInPictureEnabled || video.disablePictureInPicture || !video.requestPictureInPicture ||
        document.querySelector('#movie_player.ad-showing')) return;
    pending = true;
    try {
      await video.requestPictureInPicture();
      automatic = video;
      if (!away) restore();
    } catch (error) {
      // postMessage can't carry a library click into the cross-origin
      // iframe. Ask once for an existing gesture in the top document.
      if (askLibrary && away && error.name === 'NotAllowedError')
        void chrome.runtime.sendMessage({type:'watchlater-pip-request'}).catch(()=>{});
    }
    finally { pending = false; }
  }
  // Listen before the embed finishes loading so an early Play click counts.
  for (const type of ['loadedmetadata','playing','pause','ended','emptied','error','ratechange','enterpictureinpicture'])
    document.addEventListener(type,report,true);
  document.addEventListener('leavepictureinpicture',()=>{ automatic = null; report(); },true);
  report();

  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('summaries.html')) return;
    if (message?.type === 'summary-auto-pip' && message.instance === instance) {
      control('leave');
      return reply(true);
    }
    // Confirm playback from the isolated script before retiring a watch tab.
    if (message?.type !== 'summary-playing' || message.url !== location.href) return;
    const video = playerVideo();
    if (!video || video.paused || video.ended || video.error || video.readyState < 2) return reply(null);
    reply(video.closest('.ad-showing, .ad-interrupting') ? 'ad' : 'content');
  });

  // Focus and pointer events inside the YouTube frame don't bubble to Summaries.
  function focusPlayer(event) {
    if (event.isTrusted) window.parent.postMessage({type:'summary-player-focus'},origin);
  }
  window.addEventListener('focus',focusPlayer);
  window.addEventListener('pointerdown',focusPlayer,true);
  function pointerBack() {
    window.parent.postMessage({type:'summary-player-enter'},origin);
  }
  let theatre = false, expanded = false;
  const held = new Set();
  function consume(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function posterPlay() {
    return [...document.querySelectorAll('.ytp-large-play-button,.ytp-cued-thumbnail-overlay button[aria-label="Play video"]')]
      .find(button=>!button.matches(':disabled,[aria-disabled=true]') &&
        button.checkVisibility({visibilityProperty:true,opacityProperty:true}));
  }
  window.addEventListener('keydown',event=>{
    const action = MVSSummaryShortcut(event);
    // Shift+comma/period already have an early capture listener for every embed.
    if (!event.isTrusted || !action || (event.shiftKey && action !== 'help') ||
        document.fullscreenElement || document.querySelector('dialog[open],:popover-open') ||
        event.composedPath().some(node=>node instanceof Element && (node.isContentEditable ||
          node.matches('input,textarea,select,[role=textbox],[role=searchbox],[role=combobox],[role=menu],[role=menuitem]')))) return;
    if (action === 'toggle-playback') {
      // The poster can disappear before keyup. Keep repeats from pausing
      // the video we just started, even before YouTube creates its player.
      if (event.repeat && held.has(event.code)) return consume(event);
      if (event.composedPath().some(node=>node instanceof Element &&
          node.matches('button,a,summary,[role=button],[role=slider],[role=checkbox]'))) return;
      if (!theatre && !posterPlay()) return;
    } else if (!theatre && !(expanded && action === 'escape') &&
        !['theatre','expand','percentage','help','timestamp'].includes(action)) return;
    held.add(event.code);
    consume(event);
    if (event.repeat && !MVSSummaryShortcut.repeats(action)) return;
    if (['theatre','expand','escape','help'].includes(action)) {
      window.parent.postMessage({type:'summary-theatre',key:action === 'escape' ? 'Escape' : event.key.toLowerCase()},origin);
    } else if (action === 'timestamp') {
      void chrome.runtime.sendMessage({type:'summary-timestamp',instance});
    } else if (action === 'open') {
      void chrome.runtime.sendMessage({type:'summary-open-youtube',instance});
    } else control(action,{digit:Number(event.key)});
  },true);
  for (const type of ['keypress','keyup']) window.addEventListener(type,event=>{
    if (!held.has(event.code)) return;
    if (type === 'keyup') held.delete(event.code);
    consume(event);
  },true);
  window.addEventListener('blur',()=>held.clear());

  let cancelSeek;
  function jump(video,seconds) {
    const request = new CustomEvent('mvs-summary-seek',{detail:seconds,cancelable:true});
    if (video.dispatchEvent(request)) video.currentTime = seconds;
  }

  function seek(video,seconds,port,play) {
    cancelSeek?.();
    const reply = result=>port?.postMessage(result);
    if (!Number.isSafeInteger(seconds) || seconds < 0 ||
        document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting') ||
        video?.closest('.ad-showing, .ad-interrupting')) return reply('unavailable');
    // An untouched poster needs a start URL. A player fetching its first
    // media segment already has a source, even before it knows its duration.
    if (!video || video.error || (!video.readyState && !video.currentSrc && !video.src && !video.srcObject))
      return reply('unloaded');

    const controller = new AbortController();
    const {signal} = controller;
    const timeout = setTimeout(()=>finish('stalled'),8000);
    function finish(result) {
      clearTimeout(timeout);
      controller.abort();
      cancelSeek = null;
      reply(result);
    }
    cancelSeek = ()=>finish('cancelled');
    window.addEventListener('pointerdown',cancelSeek,{capture:true,signal});
    window.addEventListener('keydown',cancelSeek,{capture:true,signal});
    video.addEventListener('error',()=>finish('stalled'),{signal});
    function start() {
      if (video !== playerVideo() || video.closest('.ad-showing, .ad-interrupting') ||
          seconds >= video.duration) return finish('unavailable');
      // currentTime can report the target while the decoder is still stuck.
      const paused = video.paused && !play;
      function check() {
        if (video !== playerVideo() || video.closest('.ad-showing, .ad-interrupting')) return finish('unavailable');
        if (video.seeking || video.readyState < 2) return;
        const delta = video.currentTime - seconds;
        if (paused ? Math.abs(delta) < .5 : !video.paused && delta > 0 && delta <= Math.max(1,video.playbackRate))
          finish('sought');
      }
      for (const type of ['seeked','playing','timeupdate','loadeddata']) video.addEventListener(type,check,{signal});
      try {
        jump(video,seconds);
        if (play && video.paused) video.play().catch(()=>{
          if (!signal.aborted) finish('blocked');
        });
      } catch { return finish('unavailable'); }
      if (paused) check();
    }
    if (video.readyState) start();
    else video.addEventListener('loadedmetadata',start,{once:true,signal});
  }

  // Native timeline clicks can stall just like a timestamp jump. Offer a
  // handoff without restarting the stream or interrupting a slow connection.
  let stallTimer;
  function buffering(event) {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement) || video !== playerVideo()) return;
    const notify = seconds=>parent.postMessage({type:'summary-buffering',seconds},origin);
    clearTimeout(stallTimer);
    notify(null);
    if (event.type !== 'seeking' || video.closest('.ad-showing, .ad-interrupting')) return;
    const seconds = Math.floor(video.currentTime);
    stallTimer = setTimeout(()=>{
      if (video === playerVideo() && video.seeking && !video.closest('.ad-showing, .ad-interrupting')) notify(seconds);
    },8000);
  }
  for (const type of ['seeking','seeked','playing']) document.addEventListener(type,buffering,true);

  window.addEventListener('message',event=>{
    if (!event.isTrusted || event.source !== window.parent || event.origin !== origin) return;
    if (event.data?.type === 'summary-queue-rate') {
      const {rate} = event.data;
      if (!Number.isFinite(rate) || rate < .01 || rate > 16) return;
      queueRate = rate;
      const video = contentVideo();
      if (video) applyQueueRate(video,!video.paused);
      return;
    }
    if (event.data?.type === 'summary-player-mode') {
      theatre = event.data.theatre === true;
      expanded = event.data.expanded === true;
      return;
    }
    if (event.data?.type === 'summary-panel-enter') {
      MVSSummaryTimeline.leavePlayer();
      MVSSummaryHover.leave?.();
      window.addEventListener('pointermove',pointerBack,{capture:true,once:true});
      return;
    }
    if (event.data?.type !== 'summary-pip') return;
    control(event.data.action,event.data,event.ports[0]);
  });

  function control(action,{digit,seconds,precise} = {},port) {
    const video = playerVideo();
    const ad = video?.closest('.ad-showing, .ad-interrupting');
    const ready = video?.readyState && !ad;
    if (action === 'position') {
      if (!ready || (precise && video.ended)) return port?.postMessage(null);
      port?.postMessage(precise ? {
        seconds:video.currentTime,rate:video.paused || video.seeking || video.readyState < 3 ? 0 : video.playbackRate
      } : Math.floor(video.currentTime));
    } else if (action === 'seek' || action === 'play-at') {
      seek(video,seconds,port,action === 'play-at');
    } else if (action === 'pause') {
      video?.pause();
    } else if (action === 'toggle-mute') {
      if (!video) return;
      const mute = video.closest('#movie_player')?.querySelector('.ytp-mute-button');
      if (mute) mute.click();
      else video.muted = !video.muted;
    } else if (Object.hasOwn(jumps,action) || action === 'percentage') {
      if (!ready || !Number.isFinite(video.duration)) return;
      if (action === 'percentage' && (!Number.isInteger(digit) || digit < 0 || digit > 9)) return;
      const time = action === 'percentage' ? video.duration * digit / 10 : video.currentTime + jumps[action];
      cancelSeek?.();
      jump(video,Math.max(0,Math.min(video.duration,time)));
    } else if (action === 'faster' || action === 'slower') {
      if (video && !ad) window.MVSYouTubeSpeedKeys.step(video,action === 'faster' ? .25 : -.25);
    } else if (action === 'toggle-playback') {
      if (video && !video.paused) return video.pause();
      const play = posterPlay();
      if (play) return play.click();
      if (video) void video.play().catch(()=>{});
    } else picture(action);
  }
})();
