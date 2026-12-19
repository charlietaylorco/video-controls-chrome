// One shortcut and one menu order across all Summaries cards in this profile.
(() => {
  const defaults = ['reader','raindrop','downie','regenerate','delete'];
  const template = document.querySelector('#action-choice');
  function reorder(list,move) {
    let dragged;
    const index = key => [...list.children].findIndex(item=>item.dataset.key === key);
    for (const row of list.children) {
      const key = row.dataset.key, handle = row.querySelector('.move-action');
      handle.onkeydown = event => {
        if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        move(key,index(key)+(event.key === 'ArrowUp' ? -1 : 1));
      };
      handle.ondragstart = event => {
        dragged = key;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain',key);
        event.dataTransfer.setDragImage(row,row.clientWidth-15,15);
      };
      handle.ondragend = () => {
        dragged = null;
        for (const item of list.children) delete item.dataset.drop;
      };
      row.ondragover = event => {
        if (!dragged || key === dragged) return;
        event.preventDefault();
        row.dataset.drop = index(dragged) < index(key) ? 'after' : 'before';
      };
      row.ondragleave = event => {
        if (!row.contains(event.relatedTarget)) delete row.dataset.drop;
      };
      row.ondrop = event => {
        if (!dragged) return;
        event.preventDefault();
        move(dragged,index(key));
      };
    }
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
      const first = footer.querySelector(order.indexOf('delete') < order.indexOf('regenerate') ? '.trash' : '.retry');
      if (first !== footer.firstElementChild) footer.prepend(first);
    }
    function restore(value) {
      pinned = value?.pinned === null || defaults.includes(value?.pinned) ? value.pinned : 'reader';
      order = Array.isArray(value?.order) ? [...new Set([...value.order.filter(key=>defaults.includes(key)),...defaults])] : defaults;
      document.querySelectorAll('.videos .video').forEach(apply);
    }
    chrome.storage.local.get('summariesActions').then(data=>restore(data.summariesActions));
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area === 'local' && changes.summariesActions) restore(changes.summariesActions.newValue);
    });
    function save(value) {
      chrome.storage.local.set({summariesActions:value}).catch(()=>feedback.show('Couldn’t save the shortcut settings.',true));
    }
    function move(key,index) {
      if (index < 0 || index >= order.length || index === order.indexOf(key)) return;
      const next = order.filter(item=>item !== key);
      next.splice(index,0,key);
      save({pinned,order:next});
    }
    function attach(card,{regenerate,remove,busy,label}) {
      const toolbar = card.querySelector('.video-actions');
      const more = toolbar.querySelector('.more-tools'), menu = more.popoverTargetElement;
      const list = document.createElement('div');
      list.className = 'action-list';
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
        sync.push(()=>{
          label.textContent = key === 'delete' ? 'Delete' : button.title;
          run.disabled = button.disabled;
          run.title = button.title;
          run.dataset.saved = button.dataset.saved || 'false';
        });
        run.onclick = event => {
          menu.hidePopover();
          // Forward the original trusted click for Command-click deletion.
          if (key === 'delete') remove(event);
          else button.click();
        };
        const pin = row.querySelector('.pin-action');
        pin.onclick = () => save({order,pinned:key === pinned ? null : key});
        const handle = row.querySelector('.move-action');
        handle.title = handle.ariaLabel = 'Move ' + (key === 'delete' ? 'Delete' : button.title) + ' · Drag or use ↑ ↓';
      }
      reorder(list,move);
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
