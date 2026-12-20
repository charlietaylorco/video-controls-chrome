// Only the direct YouTube embed in our extension can control its own video.
(() => {
  if (window === window.top || window.parent !== window.top) return;
  const origin = chrome.runtime.getURL('').slice(0,-1);
  if (location.ancestorOrigins[0] !== origin) return;
  const playerVideo = () => document.querySelector('#movie_player video.html5-main-video') || document.querySelector('video');
  function contentVideo() {
    const video = playerVideo();
    if (video && !video.closest('.ad-showing, .ad-interrupting')) return video;
  }
  window.MVSYouTubeSpeedKeys = window.MVSBindSpeedKeys(contentVideo);
  window.MVSSummaryPosition(contentVideo,(point,flush)=>window.parent.postMessage({type:'summary-position',...point,flush},origin),true);
  const jumps = {rewind:-5, forward:5, 'rewind-ten':-10, 'forward-ten':10};
  let away = false, automatic, pending;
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
    window.parent.postMessage({type:'summary-playback',playing:!!playing(),pip:!!document.pictureInPictureElement,watching,started},origin);
  }
  function restore() {
    if (automatic && document.pictureInPictureElement === automatic)
      void document.exitPictureInPicture().catch(()=>{});
    automatic = null;
  }
  async function popOut() {
    const video = playing();
    if (pending || !video || document.pictureInPictureElement || document.fullscreenElement ||
        !document.pictureInPictureEnabled || video.disablePictureInPicture || !video.requestPictureInPicture ||
        document.querySelector('#movie_player.ad-showing')) return;
    pending = true;
    try {
      await video.requestPictureInPicture();
      automatic = video;
      if (!away) restore();
    } catch { /* A recent user gesture may be required. Keep inline playback unchanged. */ }
    finally { pending = false; }
  }
  // Listen before the embed finishes loading so an early Play click counts.
  for (const type of ['playing','pause','ended','emptied','error','enterpictureinpicture'])
    document.addEventListener(type,report,true);
  document.addEventListener('leavepictureinpicture',()=>{ automatic = null; report(); },true);
  report();

  // Confirm playback from the isolated script before retiring a watch tab.
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if (message?.type !== 'summary-playing' || sender.id !== chrome.runtime.id ||
        sender.url !== chrome.runtime.getURL('summaries.html') || message.url !== location.href) return;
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
  window.addEventListener('keydown',event=>{
    const key = event.key === 'Escape' ? event.key : event.key.toLowerCase();
    if (!['t','Escape'].includes(key) || !event.isTrusted || event.defaultPrevented || event.repeat ||
        event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        document.fullscreenElement || document.querySelector('dialog[open],:popover-open') ||
        event.composedPath().some(node=>node instanceof Element && (node.isContentEditable ||
          node.matches('input,textarea,select,[role=textbox],[role=searchbox],[role=combobox],[role=menu]')))) return;
    window.parent.postMessage({type:'summary-theatre',key},origin);
  });

  let cancelSeek;
  function jump(video,seconds) {
    const request = new CustomEvent('mvs-summary-seek',{detail:seconds,cancelable:true});
    if (video.dispatchEvent(request)) video.currentTime = seconds;
  }

  function seek(video,seconds,port) {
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
      const paused = video.paused;
      function check() {
        if (video !== playerVideo() || video.closest('.ad-showing, .ad-interrupting')) return finish('unavailable');
        if (video.seeking || video.readyState < 2) return;
        const delta = video.currentTime - seconds;
        if (paused ? Math.abs(delta) < .5 : !video.paused && delta > 0 && delta <= Math.max(1,video.playbackRate))
          finish('sought');
      }
      for (const type of ['seeked','playing','timeupdate','loadeddata']) video.addEventListener(type,check,{signal});
      try { jump(video,seconds); }
      catch { return finish('unavailable'); }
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
    if (event.data?.type === 'summary-panel-enter') {
      window.addEventListener('pointermove',pointerBack,{capture:true,once:true});
      return;
    }
    if (event.data?.type !== 'summary-pip') return;
    const action = event.data.action;
    const video = playerVideo();
    const ad = video?.closest('.ad-showing, .ad-interrupting');
    const ready = video?.readyState && !ad;
    if (action === 'position') {
      event.ports[0]?.postMessage(ready ? Math.floor(video.currentTime) : null);
    } else if (action === 'seek') {
      seek(video,event.data.seconds,event.ports[0]);
    } else if (action === 'pause') {
      video?.pause();
    } else if (action === 'toggle-mute') {
      if (!video) return;
      const mute = video.closest('#movie_player')?.querySelector('.ytp-mute-button');
      if (mute) mute.click();
      else video.muted = !video.muted;
    } else if (Object.hasOwn(jumps,action) || action === 'percentage') {
      if (!ready || !Number.isFinite(video.duration)) return;
      const digit = event.data.digit;
      if (action === 'percentage' && (!Number.isInteger(digit) || digit < 0 || digit > 9)) return;
      const time = action === 'percentage' ? video.duration * digit / 10 : video.currentTime + jumps[action];
      cancelSeek?.();
      jump(video,Math.max(0,Math.min(video.duration,time)));
    } else if (action === 'faster' || action === 'slower') {
      if (video && !ad) window.MVSYouTubeSpeedKeys.step(video,action === 'faster' ? .25 : -.25);
    } else if (action === 'toggle-playback') {
      const play = document.querySelector('.ytp-large-play-button');
      if (video && !video.paused) return video.pause();
      if (play?.getClientRects().length) return play.click();
      if (video) void video.play().catch(()=>{});
    } else if (event.data.action === 'leave') {
      away = true;
      void popOut();
    } else if (event.data.action === 'return') {
      away = false;
      restore();
    }
  });
})();
