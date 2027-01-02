/* Register before YouTube's page listeners. All state stays in the extension's
 * isolated world; content.js supplies the existing rate/hover-preview rules. */
(() => {
  if (window.MVSYouTubeSpeedKeys || window.top !== window) return;

  let navigating = false;

  const currentVideo = () => {
    const url = new URL(window.location.href);
    if (navigating || url.protocol !== 'https:' ||
        !['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) ||
        url.pathname !== '/watch' || !url.searchParams.get('v')) return null;
    const player = document.getElementById('movie_player');
    if (!player || player.closest('[hidden], [aria-hidden="true"]')) return null;
    const watch = player.closest('ytd-watch-flexy');
    const videoId = watch?.getAttribute('video-id');
    if (videoId && videoId !== url.searchParams.get('v')) return null;
    const fullscreen = document.fullscreenElement;
    if (fullscreen && !fullscreen.contains(player) && !player.contains(fullscreen)) return null;
    const video = player.querySelector('video.html5-main-video');
    return video instanceof HTMLVideoElement && video.isConnected &&
      !video.closest('[hidden], [aria-hidden="true"]') && video.getClientRects().length
      ? video : null;
  };

  window.MVSYouTubeSpeedKeys = window.MVSBindSpeedKeys(currentVideo);
  let unsaved;
  const startHistory = window.MVSWatchSession?.(watchVideo,(part,flush)=>{
    if (!flush || !chrome.runtime?.id || unsaved === part.session) return;
    void chrome.runtime.sendMessage({type:'luna-viewed',pageUrl:location.href,...part}).then(reply=>{
      if (reply?.unsaved) unsaved = part.session;
    }).catch(()=>{});
  });
  function watchVideo() {
    const video = currentVideo();
    if (video && !location.hash.startsWith('#mvs-luna-') && !video.closest('.ad-showing, .ad-interrupting')) return video;
  }
  // Report interactions, the watched threshold and leaving the page without
  // waking the extension worker every second for unsaved YouTube videos.
  window.MVSYouTubeSpeedKeys.position = window.MVSSummaryPosition(watchVideo,point=>{
    if (chrome.runtime?.id)
      void chrome.runtime.sendMessage({type:'luna-playback',pageUrl:location.href,...point}).catch(()=>{});
  });
  // A sparkle save can come after the first playing event.
  window.MVSYouTubeSpeedKeys.started = () => {
    const video = watchVideo();
    return !!video && !video.ended && video.played.length > 0;
  };
  for (const type of ['playing','ended']) document.addEventListener(type,event=>{
    if (!event.isTrusted || event.target !== watchVideo() || !chrome.runtime?.id) return;
    void chrome.runtime.sendMessage({type:'luna-playback',pageUrl:location.href,watching:type === 'playing'}).catch(()=>{});
  },true);

  // Only the watch document that supplied the position can finish the move.
  // Returning to this tab or navigating within YouTube cancels it.
  let transfer;
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) transfer = null; });
  window.addEventListener('pagehide',()=>{ transfer = null; });
  chrome.runtime.onMessage.addListener((message,sender,reply) => {
    if (message?.type === 'summary-saved' && sender.id === chrome.runtime.id &&
        message.videoId === new URL(location.href).searchParams.get('v')) {
      startHistory?.();
      return;
    }
    if (message?.type === 'summary-transfer' && sender.id === chrome.runtime.id &&
        sender.url === chrome.runtime.getURL('summaries.html')) {
      const video = currentVideo();
      if (!transfer || transfer.token !== message.token || transfer.video !== video ||
          transfer.url !== window.location.href) return reply({ok:false});
      video.pause();
      if (message.finish) transfer = null;
      return reply({ok:true});
    }
    if (!['summary-seek','summary-position','summary-note-time'].includes(message?.type) || sender.id !== chrome.runtime.id ||
        sender.url !== chrome.runtime.getURL('summary-sidebar.html')) return;
    const video = currentVideo(), {seconds,videoId} = message;
    if (!video || document.hidden || new URL(window.location.href).searchParams.get('v') !== videoId ||
        video.closest('.ad-showing, .ad-interrupting') || !video.readyState) return reply({ok:false});
    if (message.type === 'summary-position' || message.type === 'summary-note-time') {
      const at = Math.floor(video.currentTime);
      if (!video.ended && Number.isFinite(video.duration) && at >= 0 && at < video.duration) {
        if (message.type === 'summary-note-time') return reply({ok:true,seconds:at,
          clock:{seconds:video.currentTime,rate:video.paused || video.seeking || video.readyState < 3 ? 0 : video.playbackRate}});
        transfer = {video,url:window.location.href,token:crypto.randomUUID()};
        return reply({ok:true,seconds:at,token:transfer.token});
      }
      return reply({ok:false});
    }
    if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds >= video.duration) return reply({ok:false});
    try {
      video.currentTime = seconds;
      reply({ok:true});
    } catch { reply({ok:false}); }
  });

  document.addEventListener('yt-navigate-start', () => { navigating = true; transfer = null; window.MVSYouTubeSpeedKeys.clear(); }, true);
  document.addEventListener('yt-navigate-finish', () => { navigating = false; }, true);
})();
