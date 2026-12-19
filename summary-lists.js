(() => {
  function create({send,load,chooseList,feedback}) {
    const $ = s => document.querySelector(s);
    const editor = $('#list-editor'), picker = $('#membership'), search = $('#find-channel');
    const choices = $('#membership .choices'), quick = $('#new-list'), create = $('#create-list');
    let lists = [], rows = [], video, trigger, editing, saving = false;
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
      const groups = add(panel,'div','','groups');
      const tools = add(panel,'div','','list-management');
      const createList = add(tools,'button','＋ New list','minor');
      createList.onclick = () => edit();
      const change = add(tools,'button','Edit lists','minor');
      change.setAttribute('aria-pressed','false');
      change.onclick = () => {
        const managing = change.getAttribute('aria-pressed') !== 'true';
        change.setAttribute('aria-pressed',String(managing));
        change.textContent = managing ? 'Done' : 'Edit lists';
        groups.classList.toggle('editing',managing);
        for (const button of groups.children) {
          button.ariaLabel = (managing ? 'Edit ' : 'Filter by ') + button.title;
        }
      };
      for (const list of lists) {
        const button = add(groups,'button',list.name,'collection');
        button.title = list.name;
        button.onclick = () => groups.classList.contains('editing') ? edit(list) : chooseList(list.id);
        add(button,'span',rows.filter(r => r.lists?.includes(list.id)).length);
        if (list.hidden) add(button,'small','Hidden');
      }
    }
    async function setMembership(target, listId, value) {
      const result = await send('membership',{job:target.job,pageUrl:target.videoUrl,listId,add:value});
      if (!result.ok) {
        if (video === target) picker.hidePopover();
        feedback.show('Couldn’t change this list. The video or list may have changed.',true);
      }
      await load();
    }
    function showChoices(row) {
      const focused = choices.contains(document.activeElement) && document.activeElement.value;
      const scroll = choices.scrollTop;
      choices.replaceChildren();
      for (const list of lists) {
        const box = checkbox(choices,list.name,list.id,row.lists?.includes(list.id) || false);
        if (list.hidden) add(box.parentElement,'small','Hidden from All');
        box.onchange = () => {
          void setMembership(video,list.id,box.checked);
        };
        if (focused === list.id) box.focus({preventScroll:true});
      }
      choices.scrollTop = scroll;
    }
    function anchor(button) {
      trigger = button;
      trigger.setAttribute('aria-expanded','true');
    }
    function pick(row,button) {
      if (trigger === button) return picker.hidePopover();
      if (trigger) picker.hidePopover();
      video = row;
      anchor(button);
      $('#list-video').textContent = row.title;
      quick.hidden = true;
      quick.reset();
      create.hidden = false;
      $('#quick-error').textContent = '';
      showChoices(row);
      picker.showPopover({source:button});
      choices.scrollTop = 0;
      choices.querySelector('input')?.focus({preventScroll:true});
    }
    picker.onbeforetoggle = event => {
      if (event.newState === 'closed') {
        trigger?.setAttribute('aria-expanded','false');
        trigger = video = null;
      }
    };
    picker.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      const button = trigger;
      picker.hidePopover();
      button?.focus({preventScroll:true});
    };
    // The grid replaces the card's controls on a library update. Re-anchor to
    // that same save, or dismiss if hiding/removing the video took it away.
    function refreshPicker(cards) {
      if (!video) return;
      const row = rows.find(r => r.id === video.id && r.job === video.job);
      const card = row && cards.get(row.id);
      if (!card) return picker.hidePopover();
      anchor(card.node.querySelector('.list-picker'));
      showChoices(row);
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
      await load();
    }
    $('#remove-list').onclick = () => {
      if ($('#remove-list').textContent === 'Confirm deletion') void save(true);
      else {
        $('#list-error').textContent = 'Delete this list and its rules? All videos will be kept.';
        $('#remove-list').textContent = 'Confirm deletion';
      }
    };
    $('#list-editor form').onsubmit = e => { e.preventDefault(); void save(false); };
    create.onclick = () => {
      create.hidden = true;
      quick.hidden = false;
      $('#quick-name').focus();
    };
    quick.onsubmit = async event => {
      event.preventDefault();
      const target = video, submit = quick.querySelector('button');
      if (!target || submit.disabled) return;
      submit.disabled = true;
      const result = await send('manage-list',{name:$('#quick-name').value,video:{id:target.id,job:target.job}});
      if (result.ok || result.error === 'changed') await load();
      submit.disabled = false;
      if (target !== video) return;
      $('#quick-error').textContent = result.ok ? '' : result.error === 'list_name' ?
        'Choose a unique list name.' : 'Couldn’t create this list. Try again.';
      if (result.ok) {
        quick.hidden = true;
        create.hidden = false;
        quick.reset();
        choices.querySelector('input[value="' + CSS.escape(result.id) + '"]')?.focus();
      }
    };
    $('#cancel-list').onclick = () => editor.close();
    return {render,pick,refreshPicker,update(items,configs) {
      rows = items; lists = configs;
    }};
  }
  globalThis.MVSSummaryLists = {create};
})();
