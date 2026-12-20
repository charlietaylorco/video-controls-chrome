// YouTube's player methods live in the page world. The isolated script
// validates the parent and observes completion on the actual media element.
(() => {
  if (parent !== top || !location.ancestorOrigins[0]?.startsWith('chrome-extension://')) return;
  document.addEventListener('mvs-summary-seek',event=>{
    const video = event.target;
    const player = video instanceof HTMLVideoElement && video.closest('#movie_player');
    if (typeof player?.seekTo !== 'function' || !Number.isFinite(event.detail) || event.detail < 0) return;
    try {
      player.seekTo(event.detail,true); // Allow fetching data outside the buffer.
      event.preventDefault();
    } catch { /* Leave the media element fallback available. */ }
  },true);
})();
