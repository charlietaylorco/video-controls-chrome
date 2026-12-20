// Each view has its own saved split. A narrow window can temporarily limit
// the split without changing the width chosen on a larger screen.
(() => {
  function create(grid,key,feedback,{panel=false,onResize}={}) {
    const initial = panel ? 70 : 46;
    const selector = panel ? '.panel-splitter' : '.video-splitter';
    const property = panel ? '--focus-width' : '--video-width';
    let preferred = initial, value, minimum, width, drag;
    const top = handle => handle.parentElement.getBoundingClientRect().top;

    function paint(percent,handle,anchor) {
      value = Math.min(100-minimum,Math.max(minimum,Math.round(percent * 10) / 10));
      grid.style.setProperty(property,value + (panel ? 'vw' : '%'));
      onResize?.();
      for (const divider of grid.querySelectorAll(selector)) {
        divider.ariaValueMin = minimum;
        divider.ariaValueMax = 100-minimum;
        divider.ariaValueNow = value;
        divider.ariaValueText = value + '% video';
      }
      // Wrapping text and scaling thumbnails can change every row above this one.
      if (!panel && handle?.isConnected) {
        const delta = top(handle)-anchor;
        if (Math.abs(delta) >= 0.5) window.scrollBy({top:delta,behavior:'instant'});
      }
    }
    function save() {
      preferred = value;
      chrome.storage.local.set({[key]:preferred})
        .catch(() => feedback.show('Couldn’t remember the column widths.',true));
    }
    function finish(commit) {
      if (!drag) return;
      const {handle,id,anchor,start} = drag;
      drag = null;
      document.removeEventListener('keydown',duringDrag,true);
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
      if (!commit) paint(preferred,handle,anchor);
      else if (value !== start) save();
      grid.classList.remove('resizing');
    }
    function refresh() {
      const handle = grid.querySelector(selector);
      if (!handle?.offsetWidth) {
        finish(false);
        return;
      }
      const next = handle.parentElement.clientWidth;
      if (drag && (!drag.handle.isConnected || width !== next)) finish(false);
      width = next;
      minimum = Math.max(panel ? 20 : 28,Math.ceil((panel ? 320 : 280) / width * 100));
      paint(drag ? value : preferred);
    }
    // Each view refreshes when it opens or changes layout. Fit viewport
    // changes before observers run: painting the split also changes grid height.
    window.addEventListener('resize',refresh);

    function duringDrag(event) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
    grid.addEventListener('pointerdown',event => {
      const handle = event.target;
      if (!handle.matches(selector) || !event.isPrimary || event.button || drag) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      drag = {handle,id:event.pointerId,x:event.clientX,start:value,anchor:top(handle)};
      grid.classList.add('resizing');
      document.addEventListener('keydown',duringDrag,true);
    });
    grid.addEventListener('pointermove',event => {
      if (drag?.id !== event.pointerId) return;
      paint(drag.start + 100 * (event.clientX-drag.x) / width,drag.handle,drag.anchor);
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) {
      grid.addEventListener(type,event => {
        if (drag?.id === event.pointerId) finish(type === 'pointerup');
      });
    }
    grid.addEventListener('keydown',event => {
      if (drag || !event.target.matches(selector) || event.altKey || event.ctrlKey || event.metaKey) return;
      const step = event.shiftKey ? 5 : 1;
      const next = {ArrowLeft:value-step, ArrowRight:value+step, Home:minimum, End:100-minimum, Enter:initial}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      paint(next,event.target,top(event.target));
      save();
    });
    grid.addEventListener('dblclick',event => {
      if (!event.target.matches(selector)) return;
      paint(initial,event.target,top(event.target));
      save();
    });
    function restore(percent) {
      const limit = panel ? 20 : 28;
      preferred = Number.isFinite(percent) && percent >= limit && percent <= 100-limit ? percent : initial;
      if (!drag) refresh();
    }
    chrome.storage.local.get(key).then(prefs => restore(prefs[key])).catch(() => {});
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area === 'local' && changes[key]) restore(changes[key].newValue);
    });
    return {refresh};
  }
  globalThis.MVSSummarySplit = {create};
})();
