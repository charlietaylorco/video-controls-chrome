/* Register before YouTube's page listeners. All state stays in the extension's
 * isolated world; content.js supplies the existing rate/hover-preview rules. */
(() => {
  if (window.MVSYouTubeSpeedKeys || window.top !== window) return;

  let stepRate = null;
  let navigating = false;
  const held = new Set();
  window.MVSYouTubeSpeedKeys = { setStepHandler(handler) { stepRate = handler; } };

  const directionFor = (event) => {
    if (event.key === '>' || event.key === '.') return 1;
    if (event.key === '<' || event.key === ',') return -1;
    // Legacy/automation events may omit key. Never reinterpret another layout's
    // explicitly reported character as US punctuation based only on its code.
    if (event.key && event.key !== 'Unidentified') return 0;
    if (event.code === 'Period' || event.keyCode === 190) return 1;
    if (event.code === 'Comma' || event.keyCode === 188) return -1;
    return 0;
  };

  const isEditing = (event) => {
    if (document.designMode === 'on') return true;
    return [...event.composedPath(), document.activeElement].some(node =>
      node instanceof Element && (node.isContentEditable || node.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
        '[role="textbox"], [role="searchbox"], [role="combobox"]'
      ))
    );
  };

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

  function watchVideo() {
    const video = currentVideo();
    if (video && !location.hash.startsWith('#mvs-luna-') && !video.closest('.ad-showing, .ad-interrupting')) return video;
  }
  // Send checkpoints only on interaction or leaving the page, so an unsaved
  // YouTube video doesn't wake the extension worker throughout playback.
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
    if (message?.type === 'summary-transfer' && sender.id === chrome.runtime.id &&
        sender.url === chrome.runtime.getURL('summaries.html')) {
      const video = currentVideo();
      if (!transfer || transfer.token !== message.token || transfer.video !== video ||
          transfer.url !== window.location.href) return reply({ok:false});
      video.pause();
      if (message.finish) transfer = null;
      return reply({ok:true});
    }
    if (!['summary-seek','summary-position'].includes(message?.type) || sender.id !== chrome.runtime.id ||
        sender.url !== chrome.runtime.getURL('summary-sidebar.html')) return;
    const video = currentVideo(), {seconds,videoId} = message;
    if (!video || document.hidden || new URL(window.location.href).searchParams.get('v') !== videoId ||
        video.closest('.ad-showing, .ad-interrupting') || !video.readyState) return reply({ok:false});
    if (message.type === 'summary-position') {
      const at = Math.floor(video.currentTime);
      if (!video.ended && Number.isFinite(video.duration) && at >= 0 && at < video.duration) {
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

  const consume = event => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('keydown', event => {
    const direction = directionFor(event);
    if (!stepRate || !direction || !event.shiftKey || event.ctrlKey || event.metaKey || event.altKey ||
        event.getModifierState?.('AltGraph') || event.isComposing || event.keyCode === 229 ||
        event.defaultPrevented || isEditing(event)) return;
    const video = currentVideo();
    if (!video) return;
    held.add(direction);
    consume(event);
    stepRate(video, direction * 0.25);
  }, true);

  // Some player versions also listen to keypress/keyup. Only suppress the rest
  // of a sequence whose keydown we handled, including releasing Shift first.
  for (const type of ['keypress', 'keyup']) {
    window.addEventListener(type, event => {
      const direction = directionFor(event);
      if (!held.has(direction)) return;
      if (type === 'keyup') held.delete(direction);
      consume(event);
    }, true);
  }
  window.addEventListener('blur', () => held.clear());
  document.addEventListener('yt-navigate-start', () => { navigating = true; transfer = null; held.clear(); }, true);
  document.addEventListener('yt-navigate-finish', () => { navigating = false; }, true);
})();
