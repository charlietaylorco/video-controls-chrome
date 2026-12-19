(() => {
  const $ = selector => document.querySelector(selector);
  const {send, errors, progress} = MVSSummaryClient;
  const notes = $('#notes'), toggle = $('#toggle'), pad = $('#pad');
  const confirm = $('#confirm');
  let pageUrl, row, actions, draft, request = 0, noticeTimer;
  const drafts = new Map();

  function notice(text, error = false) {
    clearTimeout(noticeTimer);
    $('#notice').textContent = text;
    $('#notice').classList.toggle('failed', error);
    if (!error && text) noticeTimer = setTimeout(() => notice(''), 3200);
  }
  const destinations = MVSSummaryClient.destinations((text, error, key, title) => {
    notice(title === row?.title ? text : text + ' · ' + title, error);
  });

  function expand(open) {
    toggle.setAttribute('aria-expanded', String(open));
    $('#drawer').inert = !open;
    if (open) notes.focus({preventScroll:true});
  }
  toggle.onclick = () => expand(toggle.getAttribute('aria-expanded') !== 'true');
  pad.onkeydown = event => {
    if (event.key === 'Escape' && !$('#drawer').inert) {
      event.preventDefault();
      expand(false);
      toggle.focus();
    }
  };
  function padStatus() {
    const {error, pending, text} = draft;
    const conflict = error === 'conflict' || error === 'changed';
    pad.dataset.filled = String(Boolean(text));
    pad.dataset.error = String(Boolean(error));
    $('#pad-status').textContent = error ? 'Unsaved' : pending ? 'Saving…' : text ? 'Saved' : '';
    $('#pad-hint').textContent = conflict ? 'Changed elsewhere. Copy your draft before reloading.'
      : error ? 'Couldn’t save in this browser.' : 'Only in this browser';
    $('#copy').textContent = 'Copy';
    $('#copy').disabled = !text;
    $('#reload').hidden = !conflict;
    $('#save').hidden = !error || conflict;
  }
  function bindPad(item, result) {
    const key = item.id + ':' + item.savedAt;
    draft = drafts.get(key) || {key, pageUrl:item.videoUrl, savedAt:item.savedAt,
      editor:crypto.randomUUID(), sequence:0, text:result.text, revision:result.revision};
    notes.value = draft.text;
    pad.hidden = false;
    padStatus();
  }
  async function save() {
    const current = draft, sequence = ++current.sequence;
    const {key, pageUrl, savedAt, editor, revision} = current;
    current.text = notes.value;
    current.pending = true;
    current.error = '';
    drafts.set(key,current);
    padStatus();
    // Dispatch on input. A debounce here would lose the last keystrokes when
    // Chromium tears down a panel. Replies belong to this video and edit only.
    const result = await send('scratchpad',{pageUrl, savedAt, editor, sequence, revision, text:current.text});
    if (current.sequence !== sequence) return;
    current.pending = false;
    if (result.ok) {
      current.revision = result.revision;
      drafts.delete(key);
    } else current.error = result.error || 'storage';
    if (draft === current) padStatus();
  }
  notes.oninput = $('#save').onclick = save;
  $('#reload').onclick = () => refresh(true);
  $('#copy').onclick = async () => {
    const current = draft, text = notes.value;
    try {
      await navigator.clipboard.writeText(text);
      if (current === draft && text === notes.value) $('#copy').textContent = 'Copied';
    } catch {
      if (current !== draft) return;
      notes.select();
      $('#pad-hint').textContent = 'Press ⌘C or Ctrl+C to copy.';
    }
  };

  function clearVideo() {
    if (confirm.open) confirm.close('cancel');
    row = draft = null;
    actions?.destroy();
    $('#destinations').replaceChildren();
    $('#video').hidden = true;
    expand(false);
    pad.hidden = true;
    notes.value = '';
    $('#content').scrollTop = 0;
    notice('');
  }
  function render(item) {
    const same = row && row.title === item.title && row.author === item.author && row.duration === item.duration;
    if (confirm.open && row?.job !== item.job) confirm.close('cancel');
    row = item;
    $('#empty').hidden = true;
    $('#video').hidden = false;
    $('#title').textContent = item.title;
    $('#title').href = item.videoUrl;
    const date = new Date(item.savedAt);
    $('#saved').textContent = 'Saved ' + date.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
    $('#saved').title = date.toLocaleString();
    const channels = MVSLunaInsights.creators(item);
    const byline = $('#byline');
    byline.textContent = [channels.map(c => c.name).join(', '),
      MVSReaderCore.formatVideoDuration(item.duration)].filter(Boolean).join(' · ');
    byline.title = channels.map(c => c.handle || c.name).join(', ');
    if (item.topic) {
      const topic = document.createElement('span');
      topic.textContent = item.topic[0].toUpperCase() + item.topic.slice(1);
      byline.append(topic);
    }
    const status = $('#progress'), failed = item.status === 'failed';
    status.textContent = progress[item.status] || (failed ? errors[item.error] || errors.api : '');
    status.classList.toggle('failed',failed);
    $('#retry').hidden = !failed;
    $('#retry').disabled = false;
    const decision = $('.decision');
    decision.replaceChildren();
    MVSSummaryViews.decision(decision,item);
    MVSLunaPoints.render($('.summary-text'),item.videoUrl,item.summary,item.insights?.times);
    if (!same) {
      actions?.destroy();
      $('#destinations').replaceChildren();
      actions = destinations.attach($('#destinations'),item.videoUrl,item);
      actions.update(item.title,true);
    }
  }

  async function refresh(reloadPad = false) {
    const ticket = ++request, previous = draft, sequence = draft?.sequence, saving = draft?.pending;
    if (!pageUrl) { $('#empty').hidden = false; return; }
    const result = await send('sidebar',{pageUrl});
    if (ticket !== request) return;
    if (result.error) { notice(errors[result.error] || errors.storage,true); return; }
    const item = result.item;
    if (!item) {
      if (draft) drafts.delete(draft.key);
      clearVideo();
      $('#empty').hidden = false;
      return;
    }
    if (!row || row.savedAt !== item.savedAt) {
      clearVideo();
      bindPad(item,result);
    } else if (previous === draft && sequence === draft.sequence && !saving && !draft.pending &&
               (reloadPad || !draft.error && draft.revision !== result.revision)) {
      drafts.delete(draft.key);
      bindPad(item,result);
    }
    render(item);
  }
  function select(url) {
    if (url !== pageUrl) clearVideo();
    pageUrl = url;
    void refresh();
  }
  $('#remove').onclick = event => {
    const target = row;
    const remove = async () => {
      if (target.videoUrl !== pageUrl || target.job !== row?.job) return;
      const result = await send('delete',{pageUrl:target.videoUrl,job:target.job});
      if (result.error && pageUrl === target.videoUrl) notice(errors[result.error] || errors.storage,true);
    };
    if (MVSSummaryClient.quickDelete(event)) { void remove(); return; }
    $('#delete-name').textContent = target.title;
    confirm.onsubmit = event => { if (event.submitter?.value === 'delete') void remove(); };
    confirm.showModal();
  };
  $('#retry').onclick = async () => {
    const target = row;
    $('#retry').disabled = true;
    const result = await send('retry',{pageUrl:target.videoUrl, job:target.job});
    if (row === target && result.error) {
      notice(errors[result.error] || errors.storage,true);
      $('#retry').disabled = false;
    }
  };
  $('#library').onclick = async () => {
    const result = await send('open');
    if (result.error) notice(errors[result.error] || errors.storage,true);
  };
  async function start() {
    const current = await chrome.windows.getCurrent();
    if (current.incognito) { notice(errors.forbidden,true); return; }
    const key = 'lunaPanel:' + current.id;
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area === 'session' && changes[key]) select(changes[key].newValue);
    });
    chrome.runtime.onMessage.addListener(message => {
      if (pageUrl && message.type === 'luna-changed') void refresh();
    });
    window.addEventListener('focus', () => { if (pageUrl) void refresh(); });
    const selection = await chrome.storage.session.get(key);
    if (!request) select(selection[key]);
  }
  start().catch(() => notice(errors.storage,true));
})();
