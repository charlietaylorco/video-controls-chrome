// Only run inside a direct YouTube embed in our extension. The parent
// coordinates tab changes, but only the embed can access its own video.
(() => {
  if (window === window.top || window.parent !== window.top) return;
  const origin = chrome.runtime.getURL('').slice(0,-1);
  if (location.ancestorOrigins[0] !== origin) return;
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
    if (event.data.action === 'leave') {
      away = true;
      void popOut();
    } else if (event.data.action === 'return') {
      away = false;
      restore();
    }
  });
})();
