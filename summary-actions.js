// One shortcut and one menu order across all Summaries cards in this profile.
(() => {
  const defaults = ['reader','raindrop','downie','regenerate','archive','delete'];
  const template = document.querySelector('#action-choice');
  function reorder(list,move,{horizontal=false}={}) {
    const menu = horizontal ? list : list.closest('[popover]');
    const coord = horizontal ? 'clientX' : 'clientY', scrollKey = horizontal ? 'scrollLeft' : 'scrollTop';
    const near = horizontal ? 'left' : 'top', far = horizontal ? 'right' : 'bottom';
    const translate = px => (horizontal ? 'translateX(' : 'translateY(')+px+'px)';
    const arrows = horizontal ? ['ArrowLeft','ArrowRight'] : ['ArrowUp','ArrowDown'];
    const index = row => [...list.children].indexOf(row);
    let cancelDrag, dragged;
    function startDrag(event) {
      const handle = event.currentTarget, row = horizontal ? handle : handle.parentElement;
      if (cancelDrag || event.button || !event.isPrimary) return;
      dragged = null;
      cancelDrag = () => finish(false);
      const id = event.pointerId, start = index(row), rows = [...list.children];
      for (const item of rows) for (const animation of item.getAnimations()) animation.cancel();
      const scroll = menu[scrollKey], boxes = rows.map(item=>item.getBoundingClientRect());
      // Pills vary in width. Align the leading edge when moving back and the
      // trailing edge when moving forward, including the space between pills.
      const slots = boxes.map((box,i)=>i < start ? box[near]-boxes[start][near] : box[far]-boxes[start][far]);
      const gap = horizontal ? parseFloat(getComputedStyle(list).columnGap) : 0;
      const span = boxes[start][far]-boxes[start][near]+gap;
      const listeners = new AbortController(), options = {signal:listeners.signal};
      let target = start, frame, active = false;
      handle.setPointerCapture(id);
      // Lift the actual row. Measure from the original grip, even when the menu scrolls.
      function preview(pointer) {
        if (pointer.pointerId !== id) return;
        cancelAnimationFrame(frame);
        const distance = pointer[coord]-event[coord] + menu[scrollKey]-scroll;
        if (!active && Math.abs(distance)<3) return;
        if (!active) {
          active = true;
          dragged = row;
          list.classList.add('reordering');
          row.classList.add('lifted');
        }
        const offset = Math.max(slots[0],Math.min(distance,slots.at(-1)));
        row.style.transform = translate(offset);
        let slot = 0;
        while (slot+1 < slots.length && offset >= (slots[slot]+slots[slot+1])/2) slot++;
        if (target !== slot) {
          target = slot;
          rows.forEach((item,i)=>{
            if (i === start) return;
            const shift = i < start && i >= target ? 1 : i > start && i <= target ? -1 : 0;
            item.style.transform = shift ? translate(shift*span) : '';
          });
        }
        const box = menu.getBoundingClientRect();
        const bounds = list.getBoundingClientRect();
        let step = 0;
        if (pointer[coord] < box[near]+24 && (horizontal || bounds.top < box.top)) step = -6;
        if (pointer[coord] > box[far]-24 && (horizontal || bounds.bottom > box.bottom)) step = 6;
        if (step) frame = requestAnimationFrame(()=>{
          const previous = menu[scrollKey];
          menu[scrollKey] += step;
          if (menu[scrollKey] !== previous) preview(pointer);
        });
      }
      function finish(commit) {
        listeners.abort();
        cancelAnimationFrame(frame);
        cancelDrag = null;
        if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
        if (!active) return;
        const from = row.getBoundingClientRect()[near];
        list.classList.remove('reordering');
        row.classList.remove('lifted');
        for (const item of rows) item.style.transform = '';
        if (!commit || target === start) return;
        // Keep the preview order in place while storage notifies all open views.
        const before = target > start ? rows[target].nextSibling : rows[target];
        if (list.moveBefore) list.moveBefore(row,before);
        else list.insertBefore(row,before);
        const delta = from-row.getBoundingClientRect()[near];
        if (delta && matchMedia('(prefers-reduced-motion: no-preference)').matches)
          row.animate([{transform:translate(delta)},{transform:'none'}], {duration:140,easing:'ease-out'});
        move(row.dataset.key,target);
      }
      handle.addEventListener('pointermove',preview,options);
      handle.addEventListener('pointerup',pointer=>{
        if (pointer.pointerId !== id) return;
        const box = list.getBoundingClientRect();
        finish(pointer.clientX>=box.left && pointer.clientX<=box.right &&
          pointer.clientY>=box.top && pointer.clientY<=box.bottom);
      },options);
      handle.addEventListener('lostpointercapture',()=>finish(false),options);
      handle.addEventListener('pointercancel',()=>finish(false),options);
      menu.addEventListener('beforetoggle',()=>finish(false),options);
      window.addEventListener('blur',()=>finish(false),options);
      document.addEventListener('keydown',keyEvent=>{
        if (keyEvent.key !== 'Escape') return;
        keyEvent.preventDefault();
        finish(false);
      },{...options,capture:true});
    }

    for (const row of list.children) {
      const key = row.dataset.key, handle = horizontal ? row : row.querySelector('.move-action');
      // The whole pill also opens the editor on a click without a drag.
      if (horizontal) handle.addEventListener('click',event=>{
        if (event.detail && dragged === row) event.stopImmediatePropagation();
      },true);
      handle.onkeydown = event => {
        if (!arrows.includes(event.key)) return;
        event.preventDefault();
        if (!cancelDrag) move(key,index(row)+(event.key === arrows[0] ? -1 : 1));
      };
      handle.onpointerdown = startDrag;
    }
    return () => cancelDrag?.();
  }
  function create(feedback) {
    let pinned = 'reader', order = defaults;
    function apply(card) {
      const toolbar = card.querySelector('.video-actions');
      for (const button of toolbar.querySelectorAll('.destination-action,.shortcut'))
        button.classList.toggle('pinned', (button.dataset.action || button.dataset.command) === pinned);
      const list = toolbar.querySelector('.action-list');
      for (const [index,key] of order.entries()) {
        const row = list.querySelector('[data-key="'+key+'"]');
        if (row !== list.children[index]) {
          if (list.moveBefore) list.moveBefore(row,list.children[index]);
          else list.insertBefore(row,list.children[index]);
        }
        const pin = row.querySelector('.pin-action');
        pin.setAttribute('aria-pressed',String(key === pinned));
        pin.title = (key === pinned ? 'Unpin ' : 'Pin ') + row.querySelector('.run-action').textContent;
        pin.ariaLabel = pin.title;
      }
      const footer = card.querySelector('.summary-actions');
      const commands = [...footer.children].sort((a,b)=>order.indexOf(a.dataset.command)-order.indexOf(b.dataset.command));
      commands.forEach((button,i)=>{
        if (footer.children[i] !== button) footer.insertBefore(button,footer.children[i]);
      });
    }
    function restore(value) {
      pinned = value?.pinned === null || defaults.includes(value?.pinned) ? value.pinned : 'reader';
      const saved = Array.isArray(value?.order) ? value.order.filter(key=>defaults.includes(key)) : [];
      if (saved.includes('delete') && !saved.includes('archive')) saved.splice(saved.indexOf('delete'),0,'archive');
      order = [...new Set([...saved,...defaults])];
      document.querySelectorAll('.videos .video').forEach(apply);
    }
    chrome.storage.local.get('summariesActions').then(data=>restore(data.summariesActions));
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area === 'local' && changes.summariesActions) restore(changes.summariesActions.newValue);
    });
    function save(value) {
      chrome.storage.local.set({summariesActions:value}).catch(()=>{
        document.querySelectorAll('.videos .video').forEach(apply);
        feedback.show('Couldn’t save the shortcut settings.',true);
      });
    }
    function attach(card,{regenerate,remove,busy,label}) {
      const toolbar = card.querySelector('.video-actions');
      const more = toolbar.querySelector('.more-tools'), menu = more.popoverTargetElement;
      const list = document.createElement('div');
      list.className = 'action-list';
      // A drop updates the visible order before the storage notification arrives.
      const visibleOrder = () => [...list.children].map(row=>row.dataset.key);
      menu.prepend(list);
      const retry = toolbar.querySelector('[data-command=regenerate]');
      retry.disabled = busy;
      retry.title = retry.ariaLabel = label;
      retry.onclick = regenerate;
      toolbar.querySelector('[data-command=delete]').onclick = remove;
      let timer, hovering;
      const sync = [];
      for (const key of defaults) {
        const button = toolbar.querySelector('[data-action="'+key+'"],[data-command="'+key+'"]');
        const row = template.content.firstElementChild.cloneNode(true);
        row.dataset.key = key;
        list.append(row);
        const run = row.querySelector('.run-action'), label = run.querySelector('span');
        run.prepend(button.querySelector('svg').cloneNode(true));
        run.classList.toggle('restore',button.classList.contains('restore'));
        sync.push(()=>{
          label.textContent = key === 'delete' ? 'Delete' : button.title;
          run.disabled = button.disabled;
          run.title = button.title;
          run.dataset.saved = button.dataset.saved || 'false';
        });
        run.onclick = event => {
          if (button.dataset.command) menu.hidePopover();
          // Forward the original trusted click for Command-click deletion.
          if (key === 'delete') remove(event);
          else button.click();
        };
        const pin = row.querySelector('.pin-action');
        pin.onclick = () => save({order:visibleOrder(),pinned:key === pinned ? null : key});
        const handle = row.querySelector('.move-action');
        handle.title = handle.ariaLabel = 'Move ' + (key === 'delete' ? 'Delete' : button.title) + ' · Drag or use ↑ ↓';
      }
      reorder(list,(key,index)=>{
        if (index < 0 || index >= list.children.length) return;
        const next = visibleOrder().filter(item=>item !== key);
        next.splice(index,0,key);
        save({pinned,order:next});
      });
      const refresh = () => sync.forEach(update=>update());
      refresh();
      apply(card);
      // Only watch the destination state while this menu is visible.
      const observer = new MutationObserver(refresh);
      menu.onbeforetoggle = event => {
        if (event.newState === 'open') {
          // A hover menu must never open under the pointer over its trigger.
          const {top,bottom} = more.getBoundingClientRect();
          menu.style.maxHeight = Math.floor(Math.max(top,innerHeight-bottom)-18) + 'px';
          refresh();
          observer.observe(toolbar.querySelector('.destination-actions'),{attributes:true,subtree:true});
        } else {
          observer.disconnect();
          clearTimeout(timer);
          hovering = false;
        }
      };
      // Hover opens a preview. Clicking the trigger keeps it open for interaction.
      more.onpointerenter = event => {
        clearTimeout(timer);
        if (event.pointerType !== 'mouse' || event.buttons || document.querySelector(':popover-open')) return;
        hovering = true;
        menu.showPopover({source:more});
      };
      more.onclick = event => {
        if (hovering) {
          event.preventDefault();
          hovering = false;
        }
      };
      menu.onpointerenter = () => clearTimeout(timer);
      menu.onpointerdown = menu.onfocusin = () => { hovering = false; };
      menu.onpointerleave = more.onpointerleave = () => {
        clearTimeout(timer);
        timer = setTimeout(()=>{
          if (hovering && menu.isConnected && menu.matches(':popover-open')) menu.hidePopover();
        },220);
      };
    }
    return {attach};
  }
  globalThis.MVSSummaryActions = {create,reorder};
})();
