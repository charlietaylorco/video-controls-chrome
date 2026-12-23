// The sliders menu always offers every tool, including hidden shortcuts.
(() => {
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  const timing = {duration:360,easing:'cubic-bezier(.2,.75,.25,1)'};

  function animatePanels() {
    const space = document.querySelector('#library-space');
    let previous, transition;
    new ResizeObserver(([{contentRect:{width,height}}])=>{
      const from = transition?.playState === 'running' ? space.getBoundingClientRect().height : previous?.height;
      transition?.cancel();
      if (motion.matches && previous?.width === width && from !== height) {
        transition = space.animate([{height:from+'px'},{height:height+'px'}],timing);
      }
      previous = {width,height};
    }).observe(space.firstElementChild);
  }

  function create(feedback,refreshOverflow) {
    const $ = selector=>document.querySelector(selector);
    const menu = $('#themes'), strip = $('#toolbar-items'), order = $('#toolbar-order'), showAdd = $('#show-add');
    $('#themes .settings-link').addEventListener('click', () => menu.hidePopover());
    const controls = new Map(), rows = new Map();
    const names = {status:'Status',category:'Category'};
    const defaults = ['status','category','lists','collections'];
    let keys, pinned;
    const resize = new ResizeObserver(refreshOverflow);
    const save = (nextOrder,nextVisible) => {
      const value = {order:nextOrder,pinned:nextVisible,add:showAdd.checked};
      chrome.storage.local.set({summariesToolbar:value}).catch(()=>{
        render({order:keys,pinned,add:!$('#add').hidden});
        feedback.show('Couldn’t save the toolbar. Try again.',true);
      });
    };
    for (const control of strip.children) {
      const filter = control.querySelector('select');
      const key = filter?.id || control.id || control.getAttribute('aria-controls');
      const name = names[key] || control.textContent;
      controls.set(key,control);
      resize.observe(control);
      const row = $('#toolbar-choice').content.firstElementChild.cloneNode(true);
      rows.set(key,row);
      row.dataset.key = key;
      const handle = row.querySelector('.move-action'), eye = row.querySelector('.visibility-action');
      handle.title = handle.ariaLabel = 'Move ' + name + ' · Drag or use ↑ ↓';
      eye.onclick = () => save(keys,pinned.includes(key) ? pinned.filter(id=>id!==key) : [...pinned,key]);
      const item = control.cloneNode(true);
      item.removeAttribute('id');
      item.hidden = false;
      item.classList.add('run-action');
      if (filter) {
        // The toolbar names the filter. The removable pill shows its value.
        if (CSS.supports('appearance','base-select')) {
          const caption = document.createElement('button');
          caption.type = 'button';
          caption.textContent = name;
          filter.prepend(caption);
        }
        const select = item.querySelector('select');
        select.removeAttribute('id');
        select.onchange = () => {
          filter.value = select.value;
          menu.hidePopover();
          filter.dispatchEvent(new Event('change'));
        };
      } else if (!control.popoverTargetElement) {
        item.onclick = () => {
          menu.hidePopover();
          control.click();
        };
      }
      eye.before(item);
      order.append(row);
    }
    // Copy live option counts and selection only when the menu is in use.
    function sync() {
      for (const [key,control] of controls) {
        const item = rows.get(key).querySelector('.run-action');
        if (item.matches('button')) item.ariaExpanded = control.ariaExpanded;
        const select = item.querySelector('select');
        if (!select) continue;
        const original = control.querySelector('select');
        select.replaceChildren(...Array.from(original.options,option=>option.cloneNode(true)));
        select.value = original.value;
      }
    }
    menu.addEventListener('beforetoggle',event=>{
      if (event.newState==='open') sync();
      else menu.scrollTop = 0;
    });
    MVSSummaryActions.reorder(order,(key,index)=>{
      if (index < 0 || index >= keys.length) return;
      const next = keys.filter(id=>id !== key);
      next.splice(index,0,key);
      save(next,pinned);
    });
    function render(value) {
      // Earlier settings stored just the visible controls in their chosen order.
      const valid = list => Array.isArray(list) ? list.filter(key=>controls.has(key)) : defaults;
      pinned = valid(value?.pinned);
      keys = [...new Set([...valid(value?.order ?? pinned),...controls.keys()])];
      const focused = document.activeElement, oldScroll = strip.scrollLeft;
      const positions = new Map();
      if (motion.matches && menu.matches(':popover-open')) {
        for (const element of [...rows.values(),...controls.values()]) {
          if (!element.hidden) positions.set(element,element.getBoundingClientRect());
        }
      }
      showAdd.checked = value?.add !== false;
      $('#add').hidden = !showAdd.checked;
      for (const [index,key] of keys.entries()) {
        const active = pinned.includes(key), row = rows.get(key), control = controls.get(key);
        control.hidden = !active;
        if (strip.children[index] !== control) strip.insertBefore(control,strip.children[index]);
        if (order.children[index] !== row) order.insertBefore(row,order.children[index]);
        const eye = row.querySelector('.visibility-action');
        const name = names[key] || control.textContent;
        eye.ariaPressed = String(active);
        eye.title = eye.ariaLabel = (active ? 'Hide ' : 'Show ') + name + ' on toolbar';
      }
      strip.scrollTo({left:oldScroll,behavior:'instant'});
      refreshOverflow();
      if (order.contains(focused)) focused.focus({preventScroll:true});
      for (const [element,before] of positions) {
        if (element.hidden) continue;
        const after = element.getBoundingClientRect();
        const x = before.x-after.x, y = before.y-after.y;
        if (x || y) element.animate([{translate:x+'px '+y+'px'},{translate:'none'}],timing);
      }
    }
    showAdd.onchange = () => save(keys,pinned);
    $('#toolbar-defaults').onclick = () => { showAdd.checked = true; save(defaults,defaults); };
    animatePanels();
    render();
    chrome.storage.local.get('summariesToolbar').then(data=>render(data.summariesToolbar));
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area === 'local' && changes.summariesToolbar) render(changes.summariesToolbar.newValue);
    });
    return () => { if (menu.matches(':popover-open')) sync(); };
  }
  globalThis.MVSSummaryToolbar = {create};
})();
