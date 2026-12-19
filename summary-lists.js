(() => {
  function create({send,load,chooseList,feedback}) {
    const $ = s => document.querySelector(s);
    const editor = $('#list-editor'), picker = $('#membership'), search = $('#find-channel');
    let lists = [], rows = [], video, editing, saving = false;
    function add(parent,tag,text,cls) {
      const el = document.createElement(tag);
      el.textContent = text;
      if (cls) el.className = cls;
      parent.append(el);
      return el;
    }
    function checkbox(parent, text, value, checked) {
      const label = add(parent,'label','');
      const box = add(label,'input','');
      box.type = 'checkbox'; box.value = value; box.checked = checked;
      label.append(text);
      return box;
    }
    function render() {
      const panel = $('#lists');
      panel.replaceChildren();
      const heading = add(panel,'header','');
      add(heading,'h2','Your lists');
      add(heading,'button','＋ New list','minor').onclick = () => edit();
      const groups = add(panel,'div','','groups');
      for (const list of lists) {
        const entry = add(groups,'div','','list-entry');
        const button = add(entry,'button',list.name,'collection');
        button.onclick = () => chooseList(list.id);
        add(button,'span',rows.filter(r => r.lists?.includes(list.id)).length);
        if (list.hidden) add(button,'small','Hidden from All');
        const settings = add(entry,'button','•••','minor');
        settings.title = 'Edit ' + list.name;
        settings.setAttribute('aria-label',settings.title);
        settings.onclick = () => edit(list);
      }
      add(panel,'p','Use ••• to set channel and category rules or hide a list from All videos.');
    }
    async function setMembership(listId, value) {
      const result = await send('membership',{job:video.job,pageUrl:video.videoUrl,listId,add:value});
      if (!result.ok) {
        picker.close();
        feedback.show('Couldn’t change this list. The video or list may have changed.',true);
      }
      await load();
    }
    function showChoices() {
      const row = rows.find(r => r.job === video.job);
      if (!row) { picker.close(); return; }
      const choices = $('#membership .choices');
      choices.replaceChildren();
      for (const list of lists) {
        const box = checkbox(choices,list.name,list.id,row.lists?.includes(list.id) || false);
        if (list.hidden) add(box.parentElement,'small','Hidden from All');
        box.onchange = () => {
          box.disabled = true;
          void setMembership(list.id,box.checked);
        };
      }
    }
    function pick(row) {
      video = row;
      $('#list-video').textContent = row.title;
      showChoices();
      picker.showModal();
    }
    function edit(list) {
      editing = list;
      const preset = !!list && ['archive','shortlist'].includes(list.id);
      $('#editor-heading').textContent = list ? 'Edit list' : 'New list';
      $('#list-name').value = list?.name || '';
      $('#list-name').readOnly = preset;
      $('#list-hidden').checked = !!list?.hidden;
      $('#remove-list').hidden = !list || preset;
      $('#remove-list').textContent = 'Delete list';
      $('#list-error').textContent = '';
      $('#existing').checked = false;
      $('#tag-rules').open = false;
      const tags = $('#tag-rules .choices');
      tags.replaceChildren();
      for (const tag of Object.keys(LunaTopics).sort()) checkbox(tags,tag[0].toUpperCase()+tag.slice(1),tag,list?.tags?.includes(tag) || false);
      function updateLabel() {
        const n = tags.querySelectorAll(':checked').length;
        $('#tag-rules summary').textContent = n ? 'Categories · ' + n + ' selected' : 'Categories';
      }
      tags.onchange = updateLabel;
      updateLabel();
      const choices = $('#channel-rules');
      search.value = '';
      choices.replaceChildren();
      const channels = new Map();
      for (const c of [...(list?.channels || []),...rows.flatMap(r => r.channels || [])]) if (c.id) channels.set(c.id,c);
      for (const channel of channels.values()) {
        const box = checkbox(choices,channel.name,channel.id,!!list?.channels.some(c => c.id === channel.id));
        if (channel.handle) add(box.parentElement,'small',channel.handle);
      }
      if (!channels.size) add(choices,'p','Channels appear here once YouTube provides their IDs.');
      editor.showModal();
    }
    search.oninput = () => {
      for (const label of document.querySelectorAll('#channel-rules label'))
        label.hidden = !label.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
    };
    async function save(remove) {
      if (saving) return;
      saving = true;
      const checked = selector => [...document.querySelectorAll(selector + ' input:checked')].map(box => box.value);
      const result = await send('manage-list',{id:editing?.id,revision:editing?.revision,remove,
        name:$('#list-name').value,hidden:$('#list-hidden').checked,includeExisting:$('#existing').checked,
        channels:checked('#channel-rules'),tags:checked('#tag-rules')});
      saving = false;
      if (!result.ok) {
        $('#list-error').textContent = result.error === 'list_name' ? 'Choose a unique list name.' : 'The list could not be updated. Reopen it and try again.';
        return;
      }
      editor.close();
      if (picker.open && !editing) await setMembership(result.id,true);
      else await load();
    }
    $('#remove-list').onclick = () => {
      if ($('#remove-list').textContent === 'Confirm deletion') void save(true);
      else {
        $('#list-error').textContent = 'Delete this list and its rules? All videos will be kept.';
        $('#remove-list').textContent = 'Confirm deletion';
      }
    };
    $('#list-editor form').onsubmit = e => { e.preventDefault(); void save(false); };
    $('#create-list').onclick = () => edit();
    $('#cancel-list').onclick = () => editor.close();
    $('#lists-done').onclick = () => picker.close();
    return {render,pick,update(items,configs) {
      rows = items; lists = configs;
      if (picker.open) showChoices();
    }};
  }
  globalThis.MVSSummaryLists = {create};
})();
