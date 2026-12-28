// YouTube's player methods live in the page world. The isolated script
// validates the parent and observes completion on the actual media element.
(() => {
  if (parent !== top || !location.ancestorOrigins[0]?.startsWith('chrome-extension://')) return;
  document.addEventListener('mvs-summary-storyboard',event=>{
    const video = event.target;
    const player = video instanceof HTMLVideoElement && video.closest('#movie_player');
    try {
      const response = player?.getPlayerResponse?.();
      if (response?.videoDetails?.videoId !== location.pathname.split('/')[2]) return;
      const spec = response.storyboards?.playerStoryboardSpecRenderer?.spec;
      if (typeof spec === 'string') video.dispatchEvent(new CustomEvent('mvs-summary-frames',{detail:spec}));
    } catch { /* Player metadata isn't always available. */ }
  },true);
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
