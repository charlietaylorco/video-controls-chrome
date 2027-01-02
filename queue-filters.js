// Shared by playback and Queue exports. Keep choices independent of the results
// so a second check can expand a group, even after the last match disappears.
globalThis.MVSQueueFilters = function createQueueFilters(onChange) {
  const categories = new Set(), lists = new Set();
  const active = ()=>categories.size > 0 || lists.size > 0;
  const matches = row=>(!categories.size || categories.has(row.topic || '')) &&
    (!lists.size || row.lists?.some(id=>lists.has(id)));
  const make = (tag,style,text)=>{
    const element = document.createElement(tag);
    element.className = style;
    if (tag === 'button') element.type = 'button';
    if (text) element.textContent = text;
    return element;
  };
  const trigger = make('button','queue-filter-toggle');
  trigger.ariaLabel = trigger.title = 'Filter queue';
  trigger.ariaHasPopup = 'dialog';
  trigger.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg>';
  const pills = make('div','queue-filter-pills');
  const panel = make('div','queue-filter-panel');
  panel.popover = 'auto';
  panel.role = 'dialog';
  panel.ariaLabel = 'Queue filters';
  trigger.popoverTargetElement = panel;
  const choices = make('div','queue-filter-choices');
  const footer = make('div','queue-filter-footer');
  const clear = make('button','','Clear all'), done = make('button','','Done');
  footer.append(clear,done);
  panel.append(choices,footer);
  panel.onbeforetoggle = event=>{
    const open = event.newState === 'open';
    trigger.ariaExpanded = String(open);
    if (!open) return;
    // Anchor once. Changing the results can move the queue behind the panel.
    const anchor = trigger.getBoundingClientRect();
    const edge = trigger.closest('#play-queue')?.getBoundingClientRect().left;
    panel.style.setProperty('--filter-left',(edge >= 280 ? edge-264 : anchor.right-256)+'px');
    panel.style.setProperty('--filter-top',(edge >= 280 ? anchor.top : anchor.bottom+6)+'px');
  };
  done.onclick = ()=>{ panel.hidePopover(); trigger.focus(); };
  function reset() {
    categories.clear();
    lists.clear();
    paint();
  }
  clear.onclick = ()=>{
    reset();
    onChange();
    done.focus();
  };

  function paint() {
    trigger.toggleAttribute('data-active',active());
    clear.disabled = !active();
    pills.replaceChildren();
    for (const input of choices.querySelectorAll('input')) {
      const {kind} = input.dataset;
      const selected = kind === 'category' ? categories : lists;
      input.checked = selected.has(input.value);
      if (!input.checked) continue;
      const name = input.parentElement.textContent;
      const pill = make('button','queue-filter-pill');
      pill.ariaLabel = pill.title = 'Remove '+kind+' filter · '+name;
      pill.append(make('span','',name),make('span','','×'));
      pill.onclick = ()=>{
        const index = [...pills.children].indexOf(pill);
        selected.delete(input.value);
        paint();
        onChange();
        (pills.children[index] || pills.lastElementChild || trigger).focus();
      };
      pills.append(pill);
    }
  }
  function group(title,kind,selected,options) {
    const field = make('fieldset','');
    field.append(make('legend','',title));
    for (const [value,name] of options) {
      const label = make('label',''), input = make('input','');
      input.type = 'checkbox';
      input.value = value;
      input.dataset.kind = kind;
      input.onchange = ()=>{
        if (input.checked) selected.add(value);
        else selected.delete(value);
        paint();
        onChange();
      };
      label.append(input,name);
      field.append(label);
    }
    if (options.length) choices.append(field);
  }
  let previous;
  function update(rows,catalog) {
    const topics = new Set(categories), ids = new Set(lists);
    for (const row of rows) {
      topics.add(row.topic || '');
      for (const id of row.lists || []) ids.add(id);
    }
    const names = [...topics].map(key=>[key,key ? key[0].toUpperCase()+key.slice(1) : 'Uncategorised'])
      .sort((a,b)=>a[1].localeCompare(b[1]));
    const available = catalog.filter(list=>ids.has(list.id)).map(list=>[list.id,list.name]);
    for (const id of lists) if (!catalog.some(list=>list.id===id)) available.push([id,'Removed list']);
    const signature = JSON.stringify([names,available]);
    if (signature === previous) return;
    previous = signature;
    trigger.hidden = !names.length && !available.length;
    const focused = choices.contains(document.activeElement) && document.activeElement;
    choices.replaceChildren();
    group('Categories','category',categories,names);
    group('Lists','list',lists,available);
    paint();
    if (focused) ([...choices.querySelectorAll('input')].find(input=>
      input.dataset.kind===focused.dataset.kind && input.value===focused.value) || done).focus();
  }
  return {trigger,pills,panel,active,matches,update,reset};
};
