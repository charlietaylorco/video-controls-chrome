// Only the direct YouTube embed in our extension can control its own video.
(() => {
  if (window === window.top || window.parent !== window.top) return;
  const origin = chrome.runtime.getURL('').slice(0,-1);
  if (location.ancestorOrigins[0] !== origin) return;
  // The overlay supplies the same rate controller it uses on watch pages.
  let stepRate;
  window.MVSYouTubeSpeedKeys = {setStepHandler(handler) { stepRate = handler; }};
  const playerVideo = () => document.querySelector('#movie_player video.html5-main-video') || document.querySelector('video');
  let away = false, automatic, pending;
  function playing() {
    return [...document.querySelectorAll('video')].find(video =>
      !video.paused && !video.ended && !video.error && video.videoWidth && video.readyState >= 2);
  }
  function report(event) {
    if (event && !(event.target instanceof HTMLVideoElement)) return;
    window.parent.postMessage({type:'summary-playback',playing:!!playing(),pip:!!document.pictureInPictureElement},origin);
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

  window.addEventListener('message',event=>{
    if (!event.isTrusted || event.source !== window.parent || event.origin !== origin || event.data?.type !== 'summary-pip') return;
    const action = event.data.action;
    if (action === 'faster' || action === 'slower') {
      const video = playerVideo();
      if (video && !video.closest('.ad-showing, .ad-interrupting')) stepRate?.(video,action === 'faster' ? .25 : -.25);
    } else if (action === 'toggle-playback') {
      const video = playerVideo(), play = document.querySelector('.ytp-large-play-button');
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
