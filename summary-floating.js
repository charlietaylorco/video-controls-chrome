// Share one position across playing cards. Fractions of the available travel
// keep a player placed against an edge there when the window changes size.
globalThis.MVSSummaryFloating = function floatingPlayer(feedback) {
  const grid = document.querySelector('.videos');
  const queue = document.querySelector('#queue-toggle');
  const key = 'summariesFloatingPlayer';
  const initial = {width:360,x:1,y:0};
  const clamp = (value,min,max)=>Math.max(min,Math.min(value,max));
  let preferred = initial, box, drag, suppress;

  function bounds(width) {
    const bottom = queue.hidden ? 12 : 58;
    const max = Math.min(innerWidth-32,Math.floor(innerHeight*.65*16/9));
    width = Math.min(max,Math.max(240,Math.round(width)));
    const height = Math.min(innerHeight-bottom-48,Math.max(200,Math.round(width*9/16)));
    return {width,height,dx:innerWidth-width-32,dy:innerHeight-height-bottom-48};
  }
  function paint(value = preferred) {
    const b = bounds(value.width);
    const left = 16 + Math.round(b.dx*value.x), top = 12 + Math.round(b.dy*value.y);
    box = {...b,left,top,value};
    const style = document.body.style;
    for (const [property,px] of Object.entries({left,top,width:b.width,height:b.height}))
      style.setProperty('--float-'+property,px+'px');
    // Use the larger gap above or below the player if the queue shares its column.
    const overlaps = left+b.width+12 > innerWidth-402;
    const end = top+b.height+36;
    const above = overlaps && top > innerHeight-58-end;
    style.setProperty('--float-queue-top',overlaps && !above ? end+'px' : '0px');
    style.setProperty('--float-queue-bottom',above ? innerHeight-top+12+'px' : '58px');
  }
  function save() {
    preferred = box.value;
    chrome.storage.local.set({[key]:preferred}).catch(()=>feedback.show('Couldn’t remember the player layout.',true));
  }
  function adjust(start,resize,dx,dy) {
    // Size from the lower left, keeping the opposite corner still where possible.
    const delta = Math.abs(dx)>=Math.abs(dy) ? -dx : dy*16/9;
    const next = resize ? bounds(start.width+delta) : start;
    const left = start.left + (resize ? start.width-next.width : dx);
    const top = start.top + (resize ? 0 : dy);
    paint({
      width:resize ? next.width : start.value.width,
      x:next.dx ? clamp((left-16)/next.dx,0,1) : start.value.x,
      y:next.dy ? clamp((top-12)/next.dy,0,1) : start.value.y
    });
  }
  function finish(commit) {
    if (!drag) return;
    const {button,id,moved} = drag;
    drag = null;
    document.removeEventListener('keydown',cancel,true);
    if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
    if (moved || !commit) suppress = button;
    if (commit && moved) save();
    else paint();
  }
  function cancel(event) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    finish(false);
  }
  const handle = '.floating-controls :is(.return-video,.resize-video)';
  grid.addEventListener('pointerdown',event=>{
    const button = event.target.closest(handle);
    if (!button || !event.isPrimary || event.button || drag) return;
    event.preventDefault();
    suppress = null;
    button.setPointerCapture(event.pointerId);
    drag = {button,id:event.pointerId,x:event.clientX,y:event.clientY,start:box,resize:button.matches('.resize-video')};
    document.addEventListener('keydown',cancel,true);
  });
  grid.addEventListener('pointermove',event=>{
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX-drag.x, dy = event.clientY-drag.y;
    if (!drag.moved && Math.hypot(dx,dy)<4) return;
    drag.moved = true;
    adjust(drag.start,drag.resize,dx,dy);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    document.addEventListener(type,event=>{
      if (drag?.id === event.pointerId) finish(type==='pointerup');
    });
  }
  grid.addEventListener('click',event=>{
    const button = event.target.closest(handle);
    if (!button) return;
    if (button === suppress && event.detail) {
      event.preventDefault();
      event.stopPropagation();
    } else if (button.matches('.resize-video')) {
      paint(initial);
      save();
    }
    suppress = null;
  },true);
  grid.addEventListener('keydown',event=>{
    if (drag || !event.target.matches(handle) || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.shiftKey ? 5 : 20;
    const delta = {ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]}[event.key];
    if (!delta) return;
    event.preventDefault();
    adjust(box,event.target.matches('.resize-video'),...delta);
    save();
  });
  paint();
  window.addEventListener('resize',()=>{ finish(false); paint(); });
  new MutationObserver(()=>paint()).observe(queue,{attributes:true,attributeFilter:['hidden']});
  chrome.storage.local.get(key).then(data=>{
    const value = data[key];
    if (drag || preferred!==initial || !value || ![value.width,value.x,value.y].every(Number.isFinite)) return;
    preferred = {width:value.width,x:clamp(value.x,0,1),y:clamp(value.y,0,1)};
    paint();
  }).catch(()=>{});
};
