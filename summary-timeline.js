// A storyboard is a set of image sheets. A hover never needs a second player
// or a seek, and only the sheet containing the requested time needs to load.
(() => {
  function parse(id,spec) {
    if (!id || typeof spec !== 'string' || spec.length > 16384) return [];
    const [base,...levels] = spec.split('|');
    if (base.match(/^https:\/\/i\d?\.ytimg\.com\/sb\/([\w-]+)\/storyboard\d+_L\$L\/\$N\.jpg(?:\?[^#\s]*)?$/)?.[1] !== id)
      return [];
    const result = [];
    for (const [index,level] of levels.entries()) {
      const fields = level.split('#');
      if (fields.length !== 8 || !fields.slice(0,6).every(n=>/^\d{1,8}$/.test(n))) continue;
      const [width,height,count,columns,rows,interval] = fields.map(Number);
      const [name,signature] = fields.slice(6);
      if (!width || !height || !count || !columns || !rows || width > 1024 || height > 1024 ||
          !/^[\w-]+(?:\$M)?$/.test(name) || !/^[\w.$%=-]+$/.test(signature)) continue;
      const url = base.replace('$L',index).replace('$N',name) + (base.includes('?') ? '&' : '?') + 'sigh=' + signature;
      result.push({width,height,count,columns,rows,interval,url});
    }
    return result;
  }
  function tile({count,interval,columns,rows,url,width,height},seconds,duration) {
    // The single overview sheet specifies zero instead of a sample interval.
    const index = Math.min(count-1,Math.floor(interval ? seconds*1000/interval : seconds*count/duration));
    const sheet = Math.floor(index/(columns*rows));
    return {url:url.replace('$M',sheet),x:(index%columns)*width,y:(Math.floor(index/columns)%rows)*height};
  }

  // Keep signed URLs in memory only. Share pending lookups and recent sheets
  // across the grid, queue and Review, including a quick return to the bar.
  const videos = new Map(), sheets = new Map();
  function remember(cache,key,value,limit) {
    if (cache.size >= limit) cache.delete(cache.keys().next().value);
    cache.set(key,value);
    return value;
  }
  async function lookup(id) {
    if (globalThis.Watchlater) return {duration:await Watchlater.duration(id),levels:[]};
    const response = await fetch('https://www.youtube.com/watch?v='+id+'&hl=en',{
      credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)
    });
    if (!response.ok) return;
    const player = MVSLunaMetadata.playerResponse(await response.text(),id);
    const info = player?.videoDetails;
    if (!info || info.isLive || info.isUpcoming || player.microformat?.playerMicroformatRenderer?.liveBroadcastDetails?.isLiveNow) return;
    return {duration:Number(info.lengthSeconds),levels:parse(id,player.storyboards?.playerStoryboardSpecRenderer?.spec)};
  }
  function details(id,video) {
    const cached = videos.get(id);
    if (cached && cached.until > Date.now()) return cached.request;
    // Ask the live player first. It may already have everything we need.
    let levels;
    if (video) {
      const receive = event=>{ levels = parse(id,event.detail); };
      video.addEventListener('mvs-summary-frames',receive);
      video.dispatchEvent(new Event('mvs-summary-storyboard'));
      video.removeEventListener('mvs-summary-frames',receive);
    }
    const request = levels?.length ? Promise.resolve({levels}) : lookup(id).catch(()=>null);
    const entry = remember(videos,id,{request,until:Date.now()+600000},24);
    request.then(data=>{ if (!data?.levels.length) entry.until = Date.now()+30000; });
    return request;
  }
  function sheet(url) {
    if (sheets.has(url)) return sheets.get(url);
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.src = url;
    const request = image.decode().then(()=>image,()=>{
      if (sheets.get(url) === request) sheets.delete(url);
      return null;
    });
    return remember(sheets,url,request,4);
  }

  let active;
  function close() {
    if (!active) return;
    clearTimeout(active.timer);
    clearInterval(active.checkPlayer);
    active.events.abort();
    if (!active.video) {
      active.track.classList.remove('previewing');
      active.track.style.removeProperty('--preview-x');
    }
    if (active.queue && active.owner.querySelector('img')?.hidden && active.owner.matches(':popover-open'))
      active.owner.hidePopover();
    active.box.remove();
    active = null;
  }
  function nativePreview() {
    return [...document.querySelectorAll('.ytPlayerStoryboardStoryboardImage,.ytp-storyboard-framepreview-img,.ytp-tooltip-bg')]
      .some(el=>el.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
        (el.matches('img,canvas') || getComputedStyle(el).backgroundImage !== 'none'));
  }
  function current(s) {
    if (s !== active) return false;
    if (s.track.isConnected && s.owner.isConnected && (!s.video ||
        s.video === s.contentVideo() && s.track.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
        !nativePreview())) return true;
    close();
    return false;
  }
  function fraction(clientX,rect) {
    return Math.max(0,Math.min(1,(clientX-rect.left)/rect.width));
  }
  function secondAt(position,duration) {
    return Math.min(Math.ceil(duration)-1,Math.floor(position*duration));
  }
  function draw(s) {
    if (!current(s) || !Number.isFinite(s.duration) || s.duration <= 0) return;
    const label = MVSLunaPoints.timestamp(secondAt(s.fraction,s.duration));
    if (s.time.textContent !== label) s.time.textContent = label;
    if (!s.box.isConnected) {
      s.owner.append(s.box);
      if (s.queue && !s.owner.matches(':popover-open')) s.owner.showPopover();
    }
    const level = s.levels?.[s.level];
    if (!level) return;
    const {width,height} = level;
    const {url,x,y} = tile(level,s.fraction*s.duration,s.duration);
    if (s.url !== url) {
      s.canvas.hidden = true;
      // Coalesce fast movement while decoding. Always draw the latest time.
      if (!s.pending) {
        s.pending = sheet(url).then(image=>{
          s.pending = null;
          s.url = url;
          s.image = image;
          draw(s);
        });
      }
      return;
    }
    if (!s.image || x+width > s.image.naturalWidth || y+height > s.image.naturalHeight) {
      s.level++;
      s.url = null;
      s.canvas.hidden = true;
      return draw(s);
    }
    if (!s.canvas.hidden && x === s.x && y === s.y) return;
    s.x = x; s.y = y;
    if (s.canvas.width !== width) s.canvas.width = width;
    if (s.canvas.height !== height) s.canvas.height = height;
    s.canvas.getContext('2d').drawImage(s.image,x,y,width,height,0,0,width,height);
    s.canvas.hidden = false;
  }
  async function load(s) {
    if (!current(s)) return;
    if (s.video) {
      // A late native preview, an ad or disappearing controls can supersede
      // our fallback even while the pointer is stationary.
      s.checkPlayer = setInterval(()=>current(s),250);
      draw(s);
    }
    const data = await details(s.id,s.video);
    if (!current(s) || !data) return;
    // Use the larger sheets for the wider queue popover. Don't reorder the
    // shared cache when the same video is also visible on a card.
    const width = s.queue ? 256 : 160;
    s.duration ||= data.duration;
    s.levels = data.levels.toSorted((a,b)=>Math.abs(a.width-width)-Math.abs(b.width-width));
    draw(s);
  }
  function hover(event,track,{owner,id,duration,video,contentVideo}) {
    if (!owner || !event.isTrusted || event.buttons || event.pointerType === 'touch' || !/^[\w-]{11}$/.test(id))
      return close();
    const rect = track.getBoundingClientRect();
    if (!rect.width) return close();
    if (active?.track !== track || active.video !== video) {
      close();
      const box = document.createElement('div');
      box.className = 'mvs-timeline-preview';
      box.ariaHidden = 'true';
      const canvas = document.createElement('canvas'), time = document.createElement('time');
      canvas.hidden = true;
      box.append(canvas,time);
      const events = new AbortController(), {signal} = events;
      const s = active = {track,owner,box,canvas,time,events,duration,video,contentVideo,id,
        level:0,queue:owner.classList.contains('queue-preview')};
      track.addEventListener('pointerleave',close,{signal});
      for (const type of ['pointerdown','pointercancel','keydown','scroll','resize','blur','pagehide'])
        window.addEventListener(type,close,{capture:true,signal});
      document.addEventListener('visibilitychange',close,{signal});
      if (video) {
        box.classList.add('in-player');
        box.style.setProperty('--bar-top',rect.top+'px');
        video.addEventListener('emptied',close,{signal});
      } else {
        track.classList.add('previewing');
        // The player may receive the next move without a pointerleave here.
        if (!globalThis.Watchlater?.playerOrigin) for (const frame of document.querySelectorAll('.video-media iframe'))
          frame.contentWindow?.postMessage({type:'summary-panel-enter'},'https://www.youtube.com');
      }
      // Ignore flyovers. Native previews also get the first chance to appear.
      s.timer = setTimeout(()=>load(s),120);
    }
    const s = active;
    if (duration) s.duration = duration;
    s.fraction = fraction(event.clientX,rect);
    const x = s.fraction*100+'%';
    if (!video) track.style.setProperty('--preview-x',x);
    s.box.style.setProperty('--preview-x',video ? event.clientX+'px' : x);
    if (!video || s.box.isConnected) draw(s);
  }
  function plainClick(event) {
    return event.isTrusted && !event.button && event.detail && !event.metaKey &&
      !event.ctrlKey && !event.altKey && !event.shiftKey;
  }
  const moved = (event,down)=>Math.abs(down.x-event.clientX)>5 || Math.abs(down.y-event.clientY)>5;
  function attach(track,{id,duration,play,feedback}) {
    track.addEventListener('pointermove',event=>{
      const owner = track.closest('.video-media') || track.closest('.queue-details')?.querySelector('.queue-preview');
      hover(event,track,{owner,id,duration:duration()});
    });
    // Capture the same subpixel position as the preview. A click event alone
    // can round the coordinate down by a whole pixel on a long video.
    let press;
    track.addEventListener('pointerdown',event=>{ press = {x:event.clientX,y:event.clientY}; });
    track.addEventListener('click',async event=>{
      if (!plainClick(event) || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      const down = press;
      press = null;
      if (!down || moved(event,down)) return;
      const rect = track.getBoundingClientRect();
      if (!rect.width) return;
      const position = fraction(down.x,rect);
      let length = duration();
      if (!length) {
        // A quick click can precede the hover lookup. Ignore late answers
        // after a new choice, dismissal or a card being replaced.
        const controller = new AbortController(), {signal} = controller;
        for (const type of ['pointerdown','keydown','pagehide'])
          window.addEventListener(type,()=>controller.abort(),{capture:true,signal});
        const data = await details(id);
        if (signal.aborted) return;
        controller.abort();
        if (!track.isConnected || !track.checkVisibility()) return;
        length = duration() || data?.duration;
      }
      if (!Number.isFinite(length) || length <= 0)
        return feedback.show('Couldn’t find the duration. Open the video and try again.',true);
      play(secondAt(position,length));
    });
  }
  function seekable(video,track) {
    return video && !video.error && Number.isFinite(video.duration) && video.duration > 0 &&
      !video.closest('.ytp-live') && !track.closest('[aria-disabled=true]');
  }
  function playerClicks(selector,contentVideo) {
    // YouTube owns its timeline, including chapter spacing and drag gestures.
    // Only resume a paused video after the native click has been handled.
    let press;
    window.addEventListener('pointerdown',event=>{
      press = null;
      const bar = event.target.closest?.(selector);
      const video = bar && contentVideo();
      if (video?.paused && seekable(video,bar))
        press = {bar,video,x:event.clientX,y:event.clientY};
    },true);
    window.addEventListener('click',event=>{
      const down = press;
      press = null;
      if (!down || !plainClick(event) || !down.bar.contains(event.target) || moved(event,down)) return;
      setTimeout(()=>{
        const {video} = down;
        if (video === contentVideo() && video.paused && !video.ended) void video.play().catch(()=>{});
      },0);
    },true);
  }
  function player(event,track,contentVideo) {
    const video = contentVideo();
    if (!seekable(video,track)) return close();
    hover(event,track,{owner:document.fullscreenElement || document.body,id:location.pathname.split('/')[2],
      duration:video.duration,video,contentVideo});
  }
  function leavePlayer() {
    // The native storyboard can also stay visible when the iframe misses
    // pointerleave. Hide it only until the next move inside this player.
    if (!active && !nativePreview()) return;
    close();
    const root = document.documentElement;
    root.classList.add('mvs-pointer-away');
    window.addEventListener('pointermove',()=>root.classList.remove('mvs-pointer-away'),{capture:true,once:true});
  }
  globalThis.MVSSummaryTimeline = {attach,player,playerClicks,leavePlayer,close,parse,tile};
})();
