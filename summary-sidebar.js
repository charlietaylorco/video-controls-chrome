(() => {
  const $ = selector => document.querySelector(selector);
  const {send, errors, progress} = MVSSummaryClient;
  const notes = $('#notes'), toggle = $('#toggle'), pad = $('#pad');
  const confirm = $('#confirm');
  let pageUrl, watchUrl, watchTab, row, actions, draft, request = 0, noticeTimer;
  const drafts = new Map();
  let openPadFor;

  function notice(text, error = false) {
    clearTimeout(noticeTimer);
    $('#notice').textContent = text;
    $('#notice').classList.toggle('failed', error);
    if (!error && text) noticeTimer = setTimeout(() => notice(''), 3200);
  }
  const destinations = MVSSummaryClient.destinations((text, error, key, title) => {
    notice(title === row?.title ? text : text + ' · ' + title, error);
  });

  // Keep ordinary links for other videos and modified clicks. Never navigate
  // the watch tab itself, so the page, playback state and drafts survive.
  document.addEventListener('click',async event=>{
    const link = event.target.closest('a.moment, .verdict a, a.chat-time');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || !watchUrl || MVSReaderCore.canonical(link.href) !== watchUrl) return;
    const match = link.href.match(/&t=(\d+)s$/);
    if (!match) return;
    event.preventDefault();
    const tabId = watchTab, url = watchUrl;
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!tab.active || tab.pendingUrl || tabId !== watchTab || url !== watchUrl ||
          url !== pageUrl || MVSReaderCore.canonical(tab.url) !== url) return;
      const result = await chrome.tabs.sendMessage(tabId,{
        type:'summary-seek',videoId:new URL(url).searchParams.get('v'),seconds:Number(match[1])
      },{frameId:0});
      if (result?.ok) return;
    } catch { /* An older tab may need a refresh after an extension update. */ }
    if (pageUrl === url && watchTab === tabId)
      notice('Couldn’t jump in this player. Try again or ⌘-click to open a new tab.',true);
  });

  const chat = MVSSummaryChat.create({toggle:$('#chat-toggle'),beforeOpen:()=>expand(false)});
  function expand(open) {
    if (open) chat.close();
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
    const {error, pending, text, temporary} = draft;
    const conflict = error === 'conflict' || error === 'changed';
    pad.dataset.temporary = String(!!temporary);
    pad.dataset.filled = String(Boolean(text));
    pad.dataset.error = String(Boolean(error));
    $('#pad-status').textContent = temporary ? 'Temporary' : error ? 'Unsaved' : pending ? 'Saving…' : text ? 'Saved' : '';
    $('#pad-hint').textContent = temporary && draft.hasNotes ? 'Saved notes exist. Copy your text before switching.'
      : temporary ? 'Not saved. Clears when you leave this video or close the sidebar.'
      : conflict ? 'Changed elsewhere. Copy your draft before reloading.'
      : error ? 'Couldn’t save in this browser.' : 'Only in this browser';
    $('#copy').textContent = 'Copy';
    $('#copy').disabled = !text;
    $('#reload').hidden = temporary ? !row || (!draft.hasNotes && !!text) : !conflict;
    $('#reload').textContent = temporary ? 'Use saved pad' : 'Reload notes';
    $('#save').hidden = temporary ? !row || draft.hasNotes || !text : !error || conflict;
    $('#save').textContent = temporary ? 'Save notes' : 'Retry save';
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
  notes.oninput = () => {
    if (!draft) return;
    if (!draft.temporary) return void save();
    draft.text = notes.value;
    padStatus();
  };
  $('#save').onclick = () => {
    if (!draft) return;
    if (draft.temporary) {
      if (!row || draft.hasNotes) return;
      bindPad(row,{text:draft.text,revision:''});
    }
    void save();
  };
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
    chat.bind(null);
    row = draft = null;
    actions?.destroy();
    $('#destinations').replaceChildren();
    $('#video').hidden = true;
    $('#empty').hidden = true;
    $('#unsaved').hidden = true;
    $('#welcome').hidden = false;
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
    chat.bind(item);
    chat.selection($('.summary-text'),item);
    // Consume the card request only once the matching pad has loaded. Focus
    // refreshes can supersede the original lookup while the panel is opening.
    if (openPadFor === item.videoUrl) {
      openPadFor = null;
      expand(true);
    }
    $('#empty').hidden = true;
    $('#unsaved').hidden = true;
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
    const status = $('#progress'), failed = item.status === 'failed', savedOnly = item.status === 'saved';
    status.hidden = !failed && !savedOnly && !progress[item.status];
    status.querySelector('span').textContent = savedOnly ? 'Saved without a summary' :
      progress[item.status] || (failed ? errors[item.error] || errors.api : '');
    status.classList.toggle('failed',failed);
    status.classList.toggle('saved-only',savedOnly);
    $('#retry').hidden = !failed && !savedOnly;
    $('#retry').textContent = savedOnly ? 'Generate summary' : 'Retry';
    $('#retry').title = 'Read captions and generate a summary · Uses API credits';
    $('#regenerate').hidden = item.status !== 'ready';
    $('#regenerate').disabled = $('#retry').disabled = false;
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
      if (draft?.temporary && !row && pageUrl === watchUrl) return;
      if (draft) drafts.delete(draft.key);
      clearVideo();
      $('#empty').hidden = false;
      if (pageUrl === watchUrl) {
        $('#welcome').hidden = true;
        $('#unsaved').hidden = false;
        $('#summarise').disabled = false;
        draft = {temporary:true, text:''};
        pad.hidden = false;
        padStatus();
      }
      return;
    }
    // Saving a video never opts existing temporary text into autosave.
    if (draft?.temporary && draft.text && !reloadPad && (!row || row.savedAt === item.savedAt)) {
      draft.hasNotes = Boolean(result.revision || drafts.has(item.id + ':' + item.savedAt));
      render(item);
      padStatus();
      return;
    }
    if (!row || draft?.temporary || row.savedAt !== item.savedAt) {
      clearVideo();
      bindPad(item,result);
    } else if (previous === draft && sequence === draft.sequence && !saving && !draft.pending &&
               (reloadPad || !draft.error && draft.revision !== result.revision)) {
      drafts.delete(draft.key);
      bindPad(item,result);
    }
    render(item);
  }
  function select(url, scratchpad = false) {
    openPadFor = scratchpad ? url : null;
    if (url !== pageUrl) clearVideo();
    pageUrl = url;
    void refresh();
  }
  $('#summarise').onclick = async () => {
    if (!draft?.temporary || row || !pageUrl || pageUrl !== watchUrl) return;
    const current = draft;
    $('#summarise').disabled = true;
    const result = await send('add',{pageUrl, watchTabId:watchTab});
    if (current !== draft) return;
    $('#summarise').disabled = false;
    if (result.error) notice(errors[result.error] || errors.storage,true);
    else void refresh();
  };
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
  $('#regenerate').onclick = $('#retry').onclick = async event => {
    const target = row, button = event.currentTarget;
    if (!target || target.videoUrl !== pageUrl || progress[target.status]) return;
    button.disabled = true;
    const result = await send('retry',{pageUrl:target.videoUrl, job:target.job});
    if (row === target && result.error) {
      notice(errors[result.error] || errors.storage,true);
      button.disabled = false;
    }
  };
  $('#library').onclick = async () => {
    const result = await send('open');
    if (result.error) notice(errors[result.error] || errors.storage,true);
  };
  async function start() {
    const current = await chrome.windows.getCurrent();
    if (current.incognito) { notice(errors.forbidden,true); return; }
    const key = 'lunaPanel:' + current.id, seenKey = key + ':seen';
    let navigation = 0;
    // A click can reach session storage before the panel loads. Honour it once,
    // but never replay it over a different watch page when the panel reopens.
    function choose(choice) {
      select(choice.videoUrl,choice.scratchpad);
      void chrome.storage.session.set({[seenKey]:choice.selection}).catch(() => {});
    }
    // Only this open panel follows navigation. Keep the URL of an unsaved video
    // in memory, and leave explicit card selections alone on timestamp changes.
    function follow(tab, initial, seen) {
      const url = tab?.url;
      const watch = MVSReaderCore.youtubeOrigin(url) && new URL(url).pathname === '/watch'
        ? MVSReaderCore.canonical(url) : null;
      const next = watch && new URL(watch).searchParams.get('v').length === 11 ? watch : null;
      const changed = next !== watchUrl || tab?.id !== watchTab;
      watchTab = tab?.id;
      watchUrl = next;
      if (initial?.videoUrl && initial.selection !== seen) choose(initial);
      else if (changed && next) select(next);
      else if (!next && (!row || draft?.temporary)) select(initial?.videoUrl || null);
    }
    chrome.tabs.onUpdated.addListener((id, changes, tab) => {
      if (!changes.url || !tab.active || tab.windowId !== current.id) return;
      navigation++;
      follow(tab);
    });
    chrome.tabs.onActivated.addListener(({tabId, windowId}) => {
      if (windowId !== current.id) return;
      const ticket = ++navigation;
      chrome.tabs.get(tabId).then(tab => {
        if (navigation === ticket && tab.active && tab.windowId === current.id) follow(tab);
      }).catch(() => {}); // The tab may already have closed.
    });
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area === 'session' && changes[key]?.newValue?.videoUrl) {
        navigation++;
        choose(changes[key].newValue);
      }
    });
    chrome.runtime.onMessage.addListener(message => {
      if (pageUrl && (message.type === 'luna-changed' || message.type === 'summary-notes-changed' && row?.id === message.id)) void refresh();
    });
    window.addEventListener('focus', () => { if (pageUrl) void refresh(); });
    const [selection, [active]] = await Promise.all([
      chrome.storage.session.get([key,seenKey]), chrome.tabs.query({active:true,windowId:current.id})
    ]);
    if (!navigation) follow(active,selection[key],selection[seenKey]);
  }
  start().catch(() => notice(errors.storage,true));
})();
