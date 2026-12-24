// Keep menu commands out of both the active filter and the saved video topic.
(() => {
  function create({send,load,feedback,label,change}) {
    const $ = selector=>document.querySelector(selector);
    const dialog = $('#category-editor'), name = $('#category-name');
    const manager = $('#category-manager'), confirm = $('#delete-category'), problem = $('#categories-error');
    const prompt = $('#category-prompt'), suggest = $('#suggest-category'), error = $('#category-error');
    const form = dialog.querySelector('form'), submit = dialog.querySelector('.primary');
    let custom = [], topics = [], disabled = [];

    function open(category,video) {
      let followName = true;
      name.value = category?.name || '';
      name.readOnly = !!category;
      $('#category-heading').textContent = category ? 'Edit category prompt' : 'New category';
      submit.textContent = category ? 'Save prompt' : video ? 'Create and assign' : 'Create category';
      function suggestion() {
        const title = name.value.trim().replace(/\s+/g,' ');
        return title ? 'Use this category when “' + title + '” is the main subject of a lesson, discussion or demonstration. Exclude passing mentions and examples used to explain another subject.' : '';
      }
      function refresh() {
        error.textContent = '';
        const suggested = suggestion();
        suggest.disabled = !suggested || prompt.value === suggested;
      }
      name.oninput = () => {
        if (followName) prompt.value = suggestion();
        refresh();
      };
      prompt.oninput = () => {
        followName = false;
        refresh();
      };
      suggest.onclick = () => {
        followName = true;
        prompt.value = suggestion();
        refresh();
        prompt.focus();
      };
      prompt.value = category?.prompt ?? '';
      refresh();
      dialog.showModal();
      (category ? prompt : name).focus();
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = form.inert = true;
        const result = await send('manage-category', {name:category?.name ?? name.value,
          prompt:prompt.value,previous:category?.prompt,video:video && {id:video.id,job:video.job}});
        submit.disabled = form.inert = false;
        if (result.error) {
          error.textContent = result.error === 'category_name' ? 'Choose a unique name with at least one letter or number.'
            : result.error === 'category_prompt' ? 'Enter a classification prompt.'
            : result.error === 'changed' ? 'The category or video changed. Reopen the editor and try again.'
            : 'Couldn’t save the category. Try again.';
          return;
        }
        dialog.close();
        feedback.show(category ? 'Prompt saved.' : 'Created ' + label(result.name) + '.');
        await load();
      };
    }
    dialog.oncancel = event => { if (submit.disabled) event.preventDefault(); };
    $('#cancel-category').onclick = () => dialog.close();
    $('#categories-done').onclick = () => manager.close();
    $('#add-category').onclick = () => open();

    async function manage(fields) {
      problem.textContent = '';
      const result = await send('manage-category',fields);
      if (!result.ok) problem.textContent = 'Couldn’t update this category. Check your changes and try again.';
      await load();
      return result.ok;
    }
    function remove(category) {
      $('#delete-category-heading').textContent = 'Delete “' + label(category.name) + '”?';
      confirm.returnValue = '';
      confirm.onclose = () => {
        if (confirm.returnValue === 'delete') void manage({name:category.name,previous:category.prompt,remove:true});
      };
      confirm.showModal();
    }
    function toggle(key) {
      const row = document.createElement('label'), box = document.createElement('input');
      box.type = 'checkbox';
      box.role = 'switch';
      box.value = key;
      box.onchange = async () => {
        const enabled = box.checked;
        box.disabled = true;
        if (!await manage({name:key,enabled})) box.checked = !enabled;
        box.disabled = false;
      };
      row.append(box,label(key));
      return row;
    }
    const presets = $('#preset-categories'), mine = $('#custom-categories');
    for (const key of Object.keys(LunaTopics).sort()) presets.append(toggle(key));
    function showCustom(category) {
      const row = document.createElement('div');
      row.append(toggle(category.name));
      for (const [text,action] of [['Edit prompt',open],['Delete',remove]]) {
        const button = document.createElement('button');
        button.className = text === 'Delete' ? 'minor remove-category' : 'minor';
        button.textContent = text;
        button.ariaLabel = text + ' · ' + label(category.name);
        button.onclick = () => action(category);
        row.append(button);
      }
      return row;
    }

    function action(menu,text,value) {
      const option = new Option(text,value);
      option.className = 'category-action';
      menu.add(option);
    }
    function update(menu,rows,categories,off) {
      disabled = off;
      const next = categories.toSorted((a,b)=>a.name.localeCompare(b.name));
      if (next.length !== custom.length || next.some((c,i)=>c.name !== custom[i].name || c.prompt !== custom[i].prompt)) {
        custom = next;
        mine.replaceChildren(...custom.map(showCustom));
      }
      for (const box of manager.querySelectorAll('input')) box.checked = !disabled.includes(box.value);
      const names = custom.map(c=>c.name);
      topics = [...Object.keys(LunaTopics),...names].filter(key=>!disabled.includes(key)).sort((a,b)=>a.localeCompare(b));
      const available = new Set([...names,...rows.map(row=>row.topic)]);
      const previous = menu.options.length ? menu.value : '*';
      menu.options.length = 0;
      menu.add(new Option('All categories','*'));
      action(menu,'New category…','+');
      action(menu,'Manage categories…','…');
      for (const key of [...topics,'']) if (available.has(key)) menu.add(new Option(label(key),key));
      menu.value = available.has(previous) && !disabled.includes(previous) ? previous : '*';
      return topics;
    }
    function bindFilter(menu,filter) {
      const previous = menu.value;
      menu.onchange = () => {
        const value = menu.value;
        if (value !== '+' && value !== '…') return filter();
        menu.value = previous;
        if (value === '+') return open();
        problem.textContent = '';
        manager.showModal();
      };
    }
    function attach(menu,row) {
      menu.add(new Option(label(''),''));
      action(menu,'New category…','+');
      if (disabled.includes(row.topic)) {
        const current = new Option(label(row.topic),row.topic);
        current.disabled = true;
        menu.add(current);
      }
      for (const key of topics) menu.add(new Option(label(key),key));
      menu.value = row.topic;
      menu.onchange = () => {
        if (menu.value !== '+') return change('topic',row,{topic:menu.value});
        menu.value = row.topic;
        open(null,row);
      };
    }
    return {attach,update,bindFilter};
  }
  globalThis.MVSSummaryCategories = {create};
})();
