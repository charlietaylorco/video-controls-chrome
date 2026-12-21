// A poster or an explicit seek before Play must not replace the last position.
window.MVSSummaryPosition = (currentVideo, report, sample = false) => {
  let active, last;
  // Check the actual playhead before rounding resume points to whole seconds.
  const nearEnd = video => video.duration > 0 && Number.isFinite(video.duration) &&
    video.currentTime >= video.duration * 0.95;
  function position() {
    if (!active || active !== currentVideo() || active.error || active.ended || active.seeking ||
        !Number.isFinite(active.duration) || active.currentTime >= active.duration) return;
    return {resumeSeconds:Math.floor(active.currentTime),resumeDuration:Math.ceil(active.duration),nearEnd:nearEnd(active)};
  }
  function save(flush) {
    const point = position();
    if (!point) return;
    last = point;
    report(point,flush);
  }
  document.addEventListener('playing',event=>{
    if (!event.isTrusted || event.target !== currentVideo()) return;
    active = event.target;
    last = undefined;
  },true);
  for (const type of ['ended','emptied','loadstart']) document.addEventListener(type,event=>{
    if (event.isTrusted && event.target === active) active = null;
  },true);
  for (const type of ['pause','seeked']) document.addEventListener(type,event=>{
    if (event.isTrusted && event.target === active) save(true);
  },true);
  document.addEventListener('timeupdate',event=>{
    if (!event.isTrusted || event.target !== active || active.paused) return;
    // Flush once at the threshold, even in a watch tab without periodic samples.
    if (!last?.nearEnd && nearEnd(active)) save(true);
    else if (sample && Math.floor(active.currentTime) !== last?.resumeSeconds) save(false);
  },true);
  document.addEventListener('visibilitychange',()=>{ if (document.hidden && active && !active.paused) save(true); });
  window.addEventListener('pagehide',()=>{ if (active && !active.paused) save(true); });
  if (!sample) document.addEventListener('yt-navigate-start',()=>{
    if (active && !active.paused) save(true);
    active = null;
  },true);
  return position;
};
