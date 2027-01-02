// Measure actual advances of the content playhead. A session can span many
// pauses, seeks, adverts and speed changes, but an ended video starts afresh.
window.MVSWatchSessionTracker = (currentVideo,report) => {
  let session, video, part, latest, lastWrite, lastActivity;
  function flush(finished = false) {
    if (latest) {
      report({...latest,finished},true);
      lastWrite = latest.end;
    }
    latest = null;
  }
  function stop() {
    flush();
    part = null;
  }
  function begin(target) {
    if (target !== currentVideo() || target.paused || target.seeking || target.ended) return;
    const now = Date.now();
    if (!session || target !== video || now-lastActivity > 30*60*1000) {
      session = crypto.randomUUID();
      lastWrite = 0;
    }
    video = target;
    lastActivity = now;
    part = {session,start:now,from:video.currentTime,rate:video.playbackRate};
  }
  function sample() {
    if (!part || video.seeking || video !== currentVideo()) return;
    const now = Date.now(), to = video.currentTime;
    const elapsed = Math.round(1000*(to-part.from)/part.rate);
    if (!(elapsed > 0)) return;
    // Discontinuities, clock changes and a stalled tab are not viewing time.
    if (Math.abs(now-part.start-elapsed)>1000 || elapsed>=86400000) {
      stop();
      begin(video);
      return;
    }
    const end = Math.min(now,part.start+elapsed);
    if (end <= part.start) return;
    lastActivity = now;
    latest = {...part,to,end};
  }
  function observe(event) {
    const target = event.target, type = event.type;
    if (type === 'playing' && target === currentVideo()) {
      if (part && target === video) return;
      stop();
      begin(target);
      return;
    }
    if (target !== video) return;
    if (type === 'emptied' || type === 'seeking' || target !== currentVideo()) return stop();
    if (type === 'seeked') {
      if (!part) begin(target);
      return;
    }
    if (type === 'timeupdate') {
      sample();
      if (latest && latest.end-lastWrite >= 10000) flush();
      else if (latest) report(latest,false);
      return;
    }
    if (!part) {
      if (type === 'ended') session = null;
      return;
    }
    sample();
    if (type === 'ended' || target.ended) {
      flush(true);
      part = session = null;
    } else {
      stop();
      if (type === 'ratechange') begin(target);
    }
  }
  function leave() {
    stop();
    session = video = null;
  }
  function saved() {
    const target = currentVideo();
    latest = part = session = null;
    if (target) begin(target);
  }
  return {observe,flush,leave,saved};
};
window.MVSWatchSession = (currentVideo,report) => {
  const tracker = window.MVSWatchSessionTracker(currentVideo,report);
  const observe = event=>{ if (event.isTrusted) tracker.observe(event); };
  for (const type of ['playing','pause','waiting','seeking','seeked','ratechange','timeupdate','ended','emptied','error'])
    document.addEventListener(type,observe,true);
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) tracker.flush(); });
  window.addEventListener('pagehide',tracker.leave);
  document.addEventListener('yt-navigate-start',tracker.leave,true);
  return tracker.saved;
};
