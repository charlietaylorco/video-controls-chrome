// A poster or an explicit seek before Play must not replace the last position.
window.MVSSummaryPosition = (currentVideo, report, sample = false) => {
  let active, last;
  function position() {
    if (!active || active !== currentVideo() || active.error || active.ended || active.seeking ||
        !Number.isFinite(active.duration) || active.currentTime >= active.duration) return;
    return {resumeSeconds:Math.floor(active.currentTime),resumeDuration:Math.ceil(active.duration)};
  }
  function save(flush) {
    const point = position();
    if (!point) return;
    last = point.resumeSeconds;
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
  if (sample) document.addEventListener('timeupdate',event=>{
    if (event.isTrusted && event.target === active && !active.paused && Math.floor(active.currentTime) !== last)
      save(false);
  },true);
  document.addEventListener('visibilitychange',()=>{ if (document.hidden && active && !active.paused) save(true); });
  window.addEventListener('pagehide',()=>{ if (active && !active.paused) save(true); });
  if (!sample) document.addEventListener('yt-navigate-start',()=>{
    if (active && !active.paused) save(true);
    active = null;
  },true);
  return position;
};
