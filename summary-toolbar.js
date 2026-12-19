// Move the original controls so filtering, dialogs and keyboard behaviour stay shared.
(() => {
  function create(feedback,refreshOverflow) {
    const $ = selector=>document.querySelector(selector);
    const menu = $('#library-menu'), strip = $('#toolbar-items'), prefs = $('#toolbar-prefs');
    const order = $('#toolbar-order'), other = $('#toolbar-other'), showAdd = $('#show-add');
    const required = ['status','category'], defaults = [...required,'lists','collections'];
    const controls = new Map(required.map(id=>[id,$('#'+id).parentElement]));
    for (const tool of [...menu.children]) controls.set(tool.getAttribute('aria-controls') || 'recent',tool);
    const rows = new Map();
    let pinned;
    const resize = new ResizeObserver(refreshOverflow);
    const save = keys => {
      const value = {pinned:keys,add:showAdd.checked};
      chrome.storage.local.set({summariesToolbar:value}).catch(()=>{
        showAdd.checked = !$('#add').hidden;
        feedback.show('Couldn’t save the toolbar. Try again.',true);
      });
    };
    for (const [key,control] of controls) {
      resize.observe(control);
      const name = {status:'All videos',category:'All categories'}[key] || control.textContent;
      const row = $('#action-choice').content.firstElementChild.cloneNode(true);
      rows.set(key,row);
      row.dataset.key = key;
      const handle = row.querySelector('.move-action');
      handle.title = handle.ariaLabel = 'Move ' + name + ' · Drag or use ↑ ↓';
      const label = row.querySelector('.run-action'), pin = row.querySelector('.pin-action');
      label.textContent = name;
      if (required.includes(key)) {
        pin.remove();
        label.replaceWith(Object.assign(document.createElement('span'),{className:'run-action',textContent:name}));
      } else {
        label.onclick = pin.onclick = () => save(pinned.includes(key) ? pinned.filter(id=>id !== key) : [...pinned,key]);
      }
      order.append(row);
    }
    MVSSummaryActions.reorder(order,(key,index)=>{
      if (index < 0 || index >= pinned.length) return;
      const next = pinned.filter(id=>id !== key);
      next.splice(index,0,key);
      save(next);
    });
    function render(value) {
      const keys = Array.isArray(value?.pinned) ? value.pinned.filter(key=>controls.has(key)) : defaults;
      pinned = [...new Set([...keys,...required])];
      showAdd.checked = value?.add !== false;
      $('#add').hidden = !showAdd.checked;
      const focused = document.activeElement, oldScroll = strip.scrollLeft;
      for (const key of new Set([...pinned,...controls.keys()])) {
        const active = pinned.includes(key), row = rows.get(key);
        (active ? strip : menu).append(controls.get(key));
        (active ? order : other).append(row);
        const pin = row.querySelector('.pin-action');
        if (pin) {
          pin.ariaPressed = String(active);
          pin.title = pin.ariaLabel = (active ? 'Unpin ' : 'Pin ') + row.querySelector('.run-action').textContent;
          row.querySelector('.run-action').ariaPressed = String(active);
        }
        row.querySelector('.move-action').hidden = !active;
      }
      strip.scrollTo({left:oldScroll,behavior:"instant"});
      refreshOverflow();
      $('#library-toggle').hidden = other.previousElementSibling.hidden = !other.childElementCount;
      if (prefs.contains(focused)) focused.focus();
    }
    showAdd.onchange = () => save(pinned);
    $('#toolbar-defaults').onclick = () => { showAdd.checked = true; save(defaults); };
    function customise(edit,focus=true) {
      $('#view-options').hidden = edit;
      prefs.hidden = !edit;
      $('#themes').scrollTop = 0;
      if (focus) $(edit ? '#toolbar-back' : '#customise-toolbar').focus({preventScroll:true});
    }
    $('#customise-toolbar').onclick = ()=>customise(true);
    $('#toolbar-back').onclick = ()=>customise(false);
    $('#themes').addEventListener('beforetoggle',event=>{
      if (event.newState === 'open') customise(false,false);
    });
    render();
    chrome.storage.local.get('summariesToolbar').then(data=>render(data.summariesToolbar));
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area === 'local' && changes.summariesToolbar) render(changes.summariesToolbar.newValue);
    });
  }
  globalThis.MVSSummaryToolbar = {create};
})();
