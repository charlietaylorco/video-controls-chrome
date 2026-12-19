// Explicit additions only. Never send summaries or list rules to the channel feed.
(() => {
  const $ = selector => document.querySelector(selector);
  const {add} = MVSSummaryViews;

  async function readLists() {
    // Older YouTube overlays used sync as a fallback before the first local save.
    const local = await chrome.storage.local.get('ytLists');
    const {ytLists} = Object.hasOwn(local,'ytLists') ? local : await chrome.storage.sync.get({ytLists:[]});
    if (!Array.isArray(ytLists) || ytLists.some(l => !l?.id || typeof l.name !== 'string' || !Array.isArray(l.channels)))
      throw Error('storage');
    return ytLists;
  }
  function candidates(rows) {
    const channels = new Map();
    for (const row of rows) {
      for (const c of row.channels || []) {
        if (/^UC[\w-]{22}$/.test(c.id) && !channels.has(c.id)) channels.set(c.id,c);
      }
    }
    return [...channels.values()].sort((a,b) => a.name.localeCompare(b.name));
  }
  function includes(list,channel) {
    return list?.channels.some(c => c.id === channel.id || c.url === 'https://www.youtube.com/channel/' + channel.id ||
      (channel.handle && c.url?.toLowerCase() === 'https://www.youtube.com/' + channel.handle.toLowerCase()));
  }

  function create({feedback,errors,added}) {
    const dialog = $('#feed-channels'), form = $('#feed-channels form'), destination = $('#feed-destination select');
    const name = $('#new-feed'), search = $('#find-feed-channel'), choices = $('#feed-choices');
    const submit = $('#feed-channels .primary'), error = $('#feed-error'), empty = $('#feed-empty');
    let lists, channels, saving = false;

    function selected() {
      const ids = new Set([...choices.querySelectorAll('input:checked')].map(box => box.value));
      return channels.filter(c => ids.has(c.id));
    }
    function update() {
      const count = selected().length;
      submit.textContent = count ? 'Add ' + count + (count === 1 ? ' channel' : ' channels') : 'Add channels';
      submit.disabled = saving || !count || (!destination.value && !name.value.trim());
    }
    function filter() {
      const query = search.value.trim().toLowerCase();
      for (const label of choices.children) label.hidden = !label.textContent.toLowerCase().includes(query);
      empty.hidden = Boolean(choices.querySelector('label:not([hidden])'));
      empty.textContent = channels.length ? 'No matching channels.' :
        'No channel IDs in these results. Try clearing the filters or use Add to list on a YouTube channel page.';
    }
    function render() {
      const list = lists.find(l => l.id === destination.value);
      name.hidden = Boolean(list);
      error.textContent = '';
      choices.replaceChildren();
      for (const channel of channels) {
        const label = add(choices,'label','');
        const box = add(label,'input','');
        box.type = 'checkbox';
        box.value = channel.id;
        box.disabled = Boolean(includes(list,channel));
        box.setAttribute('aria-label',[channel.name,channel.handle,box.disabled && 'Already added'].filter(Boolean).join(' '));
        box.onchange = update;
        label.append(channel.name + ' ');
        if (box.disabled || channel.handle) add(label,'small',box.disabled ? 'Already added' : channel.handle);
      }
      filter();
      update();
    }
    destination.onchange = render;
    name.oninput = () => { error.textContent = ''; update(); };
    search.oninput = filter;
    search.onkeydown = event => { if (event.key === 'Enter') event.preventDefault(); };
    $('#cancel-feed').onclick = () => dialog.close();
    dialog.oncancel = event => { if (saving) event.preventDefault(); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled || saving) return;
      const selectedChannels = selected(), id = destination.value, title = name.value.trim();
      saving = true;
      const enabled = [...form.elements].filter(control => !control.disabled);
      for (const control of enabled) control.disabled = true;
      try {
        // Re-read before appending to preserve changes from another open tab.
        const latest = await readLists();
        let list = latest.find(l => l.id === id);
        if (id && !list) { error.textContent = 'That list was removed. Reopen the picker to choose another.'; return; }
        if (!id) {
          if (!title || latest.some(l => l.name.toLowerCase() === title.toLowerCase())) {
            error.textContent = 'Choose a different list name.'; return;
          }
          list = {id:crypto.randomUUID(),name:title,channels:[]};
          latest.push(list);
        }
        const additions = selectedChannels.filter(c => !includes(list,c));
        if (additions.length) {
          for (const {id,name} of additions) {
            list.channels.push({id,name,url:'https://www.youtube.com/channel/' + id,avatarUrl:''});
          }
          await chrome.storage.local.set({ytLists:latest});
        }
        dialog.close();
        added(list.id);
        feedback.show(additions.length ? 'Added to ' + list.name + '. Open YT Lists to refresh uploads.' : 'Channels already in ' + list.name + '.');
      } catch {
        error.textContent = 'Couldn’t update YT Lists. Your selection is still here.';
      } finally {
        saving = false;
        for (const control of enabled) control.disabled = false;
        update();
      }
    };
    return async (rows,group) => {
      if (saving || dialog.open) return;
      try { lists = await readLists(); }
      catch { feedback.show(errors.storage,true); return; }
      if (dialog.open || $('#uploads').hidden) return;
      channels = candidates(rows);
      destination.replaceChildren(new Option('New YT list',''));
      for (const list of lists) destination.add(new Option(list.name,list.id));
      destination.value = group || (lists.length === 1 ? lists[0].id : '');
      $('#feed-destination').hidden = !lists.length;
      search.value = name.value = '';
      render();
      dialog.showModal();
    };
  }
  globalThis.MVSSummaryChannels = {create};
})();
