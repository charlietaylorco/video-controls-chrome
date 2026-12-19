// Only the direct YouTube embed in our extension can control its own video.
(() => {
  if (window === window.top || window.parent !== window.top) return;
  const origin = chrome.runtime.getURL('').slice(0,-1);
  if (location.ancestorOrigins[0] !== origin) return;
  // The overlay supplies the same rate controller it uses on watch pages.
  let stepRate;
  window.MVSYouTubeSpeedKeys = {setStepHandler(handler) { stepRate = handler; }};
  const playerVideo = () => document.querySelector('#movie_player video.html5-main-video') || document.querySelector('video');
  const jumps = {rewind:-5, forward:5, 'rewind-ten':-10, 'forward-ten':10};
  let away = false, automatic, pending;
  function playing() {
    return [...document.querySelectorAll('video')].find(video =>
      !video.paused && !video.ended && !video.error && video.videoWidth && video.readyState >= 2);
  }
  function report(event) {
    if (event && !(event.target instanceof HTMLVideoElement)) return;
    const video = event?.target;
    const watching = video && video === playerVideo() && !video.closest('.ad-showing, .ad-interrupting') &&
      ['playing','ended'].includes(event.type) ? event.type === 'playing' : undefined;
    window.parent.postMessage({type:'summary-playback',playing:!!playing(),pip:!!document.pictureInPictureElement,watching},origin);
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

  // Focus and pointer events inside the YouTube frame don't bubble to Summaries.
  function focusPlayer(event) {
    if (event.isTrusted) window.parent.postMessage({type:'summary-player-focus'},origin);
  }
  window.addEventListener('focus',focusPlayer);
  window.addEventListener('pointerdown',focusPlayer,true);

  window.addEventListener('message',event=>{
    if (!event.isTrusted || event.source !== window.parent || event.origin !== origin || event.data?.type !== 'summary-pip') return;
    const action = event.data.action;
    const video = playerVideo();
    const ad = video?.closest('.ad-showing, .ad-interrupting');
    const ready = video?.readyState && !ad;
    if (action === 'position') {
      event.ports[0]?.postMessage(ready ? Math.floor(video.currentTime) : null);
    } else if (action === 'seek') {
      const {seconds} = event.data;
      const reply = result=>event.ports[0]?.postMessage(result);
      if (ad || !Number.isSafeInteger(seconds) || seconds < 0) return reply('unavailable');
      if (!ready) return reply('unloaded');
      if (video.error || seconds >= video.duration) return reply('unavailable');
      try {
        video.currentTime = seconds;
        reply('sought');
      } catch { reply('unavailable'); }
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
      video.currentTime = Math.max(0,Math.min(video.duration,time));
    } else if (action === 'faster' || action === 'slower') {
      if (video && !video.closest('.ad-showing, .ad-interrupting')) stepRate?.(video,action === 'faster' ? .25 : -.25);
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
