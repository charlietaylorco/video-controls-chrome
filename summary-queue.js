// Share the order across Summaries tabs in this profile. Store only save
// identities so deleting and re-saving a video cannot put it back in line.
globalThis.MVSSummaryQueue = function createQueue({cards,play,feedback,label}) {
  const toggle = document.querySelector('#queue-toggle');
  const menu = document.querySelector('#play-queue');
  const list = menu.querySelector('ol');
  const template = document.querySelector('#queue-item');
  const now = menu.querySelector('.queue-current');
  const header = menu.querySelector('header');
  const confirm = menu.querySelector('.queue-confirm');
  const clear = header.querySelector('button');
  const cancel = confirm.querySelector('.cancel');
  const details = document.querySelector('#queue-details');
  const key = 'summariesQueue';
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  let entries = [], items = [], migrate = false, cancelDrag, owner, byId, lists;
  const ready = chrome.storage.local.get(key).then(data=>{
    if (Array.isArray(data[key])) entries = data[key];
    // Upgrade a queue from an existing tab once. An explicitly empty saved
    // queue also takes precedence over an old tab's session.
    try {
      const previous = JSON.parse(sessionStorage.getItem(key));
      if (data[key] === undefined && Array.isArray(previous)) {
        entries = previous;
        migrate = true;
      } else sessionStorage.removeItem(key);
    } catch { /* A missing or restricted legacy session needs no migration. */ }
  }).catch(()=>feedback.show('Couldn’t load the saved queue.',true));
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area !== 'local' || !changes[key]) return;
    const saved = Array.isArray(changes[key].newValue) ? changes[key].newValue : [];
    // Ignore our own writes so a reorder keeps keyboard focus.
    if (saved.length === entries.length && saved.every((entry,i)=>
      entry?.id === entries[i]?.id && entry?.savedAt === entries[i]?.savedAt)) return;
    entries = saved;
    if (byId) reconcile(false);
  });

  function sync(rows,libraryLists) {
    lists = libraryLists;
    byId = new Map(rows.map(row=>[row.id,row]));
    reconcile(true);
  }
  function reconcile(prune) {
    const valid = [];
    for (const entry of entries) {
      const row = byId.get(entry?.id);
      if (row && row.savedAt === entry.savedAt && !valid.includes(row)) valid.push(row);
    }
    items = valid;
    // Only a fresh library listing can establish that a save was deleted.
    update(prune && (migrate || items.length !== entries.length));
  }
  function showCard(node,id) {
    const button = node.querySelector('.queue-video');
    if (!button) return;
    const position = items.findIndex(row=>row.id === id) + 1;
    button.ariaPressed = String(!!position);
    button.ariaLabel = button.title = position ? 'Remove from queue' : 'Add to queue';
    button.querySelector('span').textContent = position || '';
  }
  async function save() {
    entries = items.map(({id,savedAt})=>({id,savedAt}));
    await chrome.storage.local.set({[key]:entries});
    if (migrate) {
      migrate = false;
      sessionStorage.removeItem(key);
    }
  }
  function update(persist = true) {
    if (!confirm.hidden) setConfirm(false);
    if (persist) save().catch(()=>feedback.show('Couldn’t save the queue. Changes are only in this tab.',true));
    if (!items.length) menu.hidePopover();
    toggle.hidden = !items.length;
    toggle.querySelector('span').textContent = items.length;
    toggle.title = items.length ? 'Up next · ' + items[0].title : '';
    for (const [id,{node}] of cards) showCard(node,id);
    if (menu.matches(':popover-open')) draw();
  }
  function remove(id) {
    const index = items.findIndex(row=>row.id === id);
    if (index < 0) return false;
    items.splice(index,1);
    update();
    return true;
  }
  function attach(node,row) {
    const button = node.querySelector('.queue-video');
    if (!button) return;
    // Native popover invokers count as inside for light dismissal. Only
    // the queue toggle should actually open the panel.
    button.onclick = event=>{
      event.preventDefault();
      if (remove(row.id)) return;
      items.push(row);
      update();
    };
    showCard(node,row.id);
  }
  function current() {
    return document.querySelector('.focus-video') || owner;
  }
  function stopped(node) {
    if (owner === node) owner = null;
    if (menu.matches(':popover-open')) draw();
  }
  function playback(node,watching) {
    if (watching) {
      // Rebuffering or seeking another grid player can emit playing again.
      // Keep an existing queue with its player unless a queued item starts.
      if (!owner || !items.length || items.some(row=>row.id === node.dataset.video)) owner = node;
      if (!remove(node.dataset.video) && menu.matches(':popover-open')) showCurrent();
      return;
    }
    if (current() === node && !document.querySelector('dialog[open]')) start();
    stopped(node);
  }
  function start(row = items[0]) {
    if (!row) return;
    menu.hidePopover();
    const previous = current();
    const id = previous?.dataset.video;
    // A manual switch interrupts a video. Natural endings clear started
    // before calling us, so completed videos never loop back into the queue.
    if (id && id !== row.id && cards.get(id)?.player?.started && byId.has(id)) {
      items = [byId.get(id), ...items.filter(item=>item.id !== id)];
      update();
    }
    // Wait for real playback before removing it. An unavailable embed or
    // a blocked autoplay request must leave the video available to retry.
    play(row,previous);
  }
  function showTime(element,row,point) {
    const {resumeSeconds,resumeDuration} = point || row;
    const watched = !point && MVSLunaInsights.playback(row) === 'watched';
    const duration = resumeDuration || row.duration || row.durationFloor;
    const length = MVSReaderCore.formatVideoDuration(duration) +
      (duration && !resumeDuration && !row.duration ? '+' : '');
    const elapsed = watched ? 'Watched' : Number.isFinite(resumeSeconds) ? MVSLunaPoints.timestamp(resumeSeconds) : '';
    const text = [elapsed,length].filter(Boolean).join(watched ? ' · ' : ' / ');
    element.querySelector('.queue-time').textContent = text;
    const bar = element.querySelector('progress');
    bar.value = watched ? 1 : duration && resumeSeconds ? resumeSeconds/duration : 0;
    bar.title = bar.ariaValueText = elapsed ? text : 'Unwatched';
  }
  function progress(id,point) {
    if (!menu.matches(':popover-open')) return;
    const element = menu.querySelector('.queue-details[data-video="'+id+'"]');
    if (element) showTime(element,byId.get(id),point || cards.get(id)?.player?.position);
  }
  function previewTitle(title,row) {
    // Keep the popover inside its title so a redraw or dismissal removes it too.
    const image = new Image();
    image.className = 'queue-preview';
    image.popover = 'manual';
    title.append(image);
    const thumbnail = MVSWatchThumbnail.attach(image,row.videoUrl,{
      loading:'eager',
      onReady:()=>{ if (image.isConnected) image.showPopover(); }
    });
    title.addEventListener('pointerleave',()=>{
      thumbnail.destroy();
      image.remove();
    },{once:true});
  }
  function describe(parent,row) {
    const element = details.content.firstElementChild.cloneNode(true);
    element.dataset.video = row.id;
    const title = element.querySelector('.queue-title');
    const text = title.firstElementChild;
    text.textContent = row.title;
    title.onpointerenter = event=>{
      if (event.pointerType !== 'touch' && !event.buttons) previewTitle(title,row);
    };
    if (!motion.matches) title.title = row.title;
    let animation;
    element.onpointerenter = ()=>{
      const overflow = title.scrollWidth-title.clientWidth;
      if (!motion.matches || overflow <= 0) return;
      title.classList.add('scrolling');
      animation = text.animate([{transform:'translateX(0)'},{transform:'translateX(-'+overflow+'px)'}],
        {delay:400,duration:Math.max(900,overflow*25),fill:'forwards'});
    };
    element.onpointerleave = ()=>{
      animation?.cancel();
      title.classList.remove('scrolling');
    };
    const meta = element.querySelector('.queue-meta');
    const names = lists.filter(list=>row.lists?.includes(list.id)).map(list=>list.name);
    meta.textContent = [MVSLunaInsights.creators(row)[0]?.name,label(row.topic),...names].filter(Boolean).join(' · ');
    meta.title = meta.textContent;
    showTime(element,row,cards.get(row.id)?.player?.position);
    parent.append(element);
  }
  function showCurrent() {
    const id = current()?.dataset.video;
    now.querySelector('.queue-details')?.remove();
    now.hidden = !byId.has(id) || !cards.get(id)?.player?.started;
    if (!now.hidden) describe(now,byId.get(id));
    menu.querySelector('.primary').textContent = now.hidden ? 'Play queue' : 'Play next';
  }
  function draw() {
    cancelDrag?.();
    showCurrent();
    list.replaceChildren();
    for (const [index,row] of items.entries()) {
      const entry = template.content.firstElementChild.cloneNode(true);
      entry.dataset.key = row.id;
      const handle = entry.querySelector('.move-action');
      handle.title = 'Drag or use ↑ and ↓ to reorder';
      handle.ariaLabel = 'Move ' + row.title;
      const run = entry.querySelector('.run-action');
      run.ariaLabel = 'Play ' + row.title;
      describe(run,row);
      run.onclick = ()=>start(row);
      const drop = entry.querySelector('.remove-queued');
      drop.title = 'Remove from queue';
      drop.ariaLabel = 'Remove ' + row.title + ' from queue';
      drop.onclick = ()=>{
        remove(row.id);
        list.children[Math.min(index,items.length-1)]?.querySelector('.remove-queued').focus();
      };
      list.append(entry);
    }
    cancelDrag = MVSSummaryActions.reorder(list,(id,index)=>{
      if (index < 0 || index >= items.length) return;
      const from = items.findIndex(row=>row.id === id);
      items.splice(index,0,...items.splice(from,1));
      update();
      list.children[index].querySelector('.move-action').focus();
    });
  }
  // Clicking inside a YouTube iframe bypasses native popover light dismissal.
  window.addEventListener('blur',()=>menu.hidePopover());
  menu.addEventListener('beforetoggle',event=>{
    if (event.newState === 'open') draw();
    else {
      setConfirm(false);
      list.replaceChildren();
      now.querySelector('.queue-details')?.remove();
    }
  });
  function setConfirm(open) {
    header.hidden = open;
    confirm.hidden = !open;
  }
  clear.onclick = ()=>{ setConfirm(true); cancel.focus(); };
  cancel.onclick = ()=>{ setConfirm(false); clear.focus(); };
  menu.addEventListener('keydown',event=>{
    if (event.key === 'Escape' && !confirm.hidden) {
      event.preventDefault();
      cancel.click();
    }
  });
  confirm.querySelector('.destructive').onclick = ()=>{ items = []; update(); };
  menu.querySelector('.primary').onclick = ()=>start();
  return {ready,sync,attach,playback,stopped,progress};
};
