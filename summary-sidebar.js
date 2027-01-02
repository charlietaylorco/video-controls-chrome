(() => {
  const $ = selector => document.querySelector(selector);
  const {send, errors, progress} = MVSSummaryClient;
  const confirm = $('#confirm');
  let pageUrl, watchUrl, watchTab, row, actions, request = 0, noticeTimer;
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

  async function watchPlayer(url,type,seconds) {
    if (!url || url !== watchUrl) return;
    const tabId = watchTab;
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!tab.active || tab.pendingUrl || tabId !== watchTab || url !== watchUrl ||
          url !== pageUrl || MVSReaderCore.canonical(tab.url) !== url) return;
      const result = await chrome.tabs.sendMessage(tabId,{
        type,videoId:new URL(url).searchParams.get('v'),seconds
      },{frameId:0});
      if (result?.token) result.transfer = {tabId,windowId:tab.windowId,url:tab.url,token:result.token};
      return result;
    } catch { /* An older tab may need a refresh after an extension update. */ }
  }

  // Keep ordinary links for other videos and modified clicks. Never navigate
  // the watch tab itself, so the page, playback state and drafts survive.
  document.addEventListener('click',async event=>{
    const link = event.target.closest('a.moment, .verdict a, a.chat-time, .note-times a, #transcript a');
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || !watchUrl || MVSReaderCore.canonical(link.href) !== watchUrl) return;
    const match = link.href.match(/&t=(\d+)s$/);
    if (!match) return;
    event.preventDefault();
    const tabId = watchTab, url = watchUrl;
    const result = await watchPlayer(url,'summary-seek',Number(match[1]));
    if (result?.ok) return;
    if (pageUrl === url && watchTab === tabId)
      notice('Couldn’t jump in this player. Try again or ⌘-click to open a new tab.',true);
  });

  const tools = MVSSummaryTools.create({refresh,
    readTime:async precise=>{
      const result = await watchPlayer(pageUrl,'summary-note-time');
      return precise ? result?.clock ?? result : result?.seconds;
    }});
  const {chat,expand} = tools;

  function clearVideo() {
    if (confirm.open) confirm.close('cancel');
    tools.reset();
    row = null;
    $('#library').title = 'Open the Summaries library';
    actions?.destroy();
    $('#destinations').replaceChildren();
    $('#video').hidden = true;
    $('#empty').hidden = true;
    $('#unsaved').hidden = true;
    $('#welcome').hidden = false;
    $('#content').scrollTop = 0;
    notice('');
  }
  function render(item) {
    const same = row && row.title === item.title && row.author === item.author && row.duration === item.duration;
    if (confirm.open && row?.job !== item.job) confirm.close('cancel');
    row = item;
    $('#library').title = 'Expand this video in Summaries';
    tools.bind(item);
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
    MVSSummaryClient.archiveControl($('#archive'),item,async (action,target,fields)=>{
      if (target.videoUrl !== pageUrl || target.job !== row?.job) return;
      const result = await send(action,{pageUrl:target.videoUrl,job:target.job,...fields});
      if (result.error && pageUrl === target.videoUrl) notice(errors[result.error] || errors.storage,true);
    });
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
    const ticket = ++request, previous = tools.snapshot();
    if (!pageUrl) { $('#empty').hidden = false; return; }
    const result = await send('sidebar',{pageUrl});
    if (ticket !== request) return;
    if (result.error) { notice(errors[result.error] || errors.storage,true); return; }
    const item = result.item, draft = tools.draft;
    if (!item) {
      if (draft?.temporary && !row && pageUrl === watchUrl) return;
      tools.forget();
      clearVideo();
      $('#empty').hidden = false;
      if (pageUrl === watchUrl) {
        $('#welcome').hidden = true;
        $('#unsaved').hidden = false;
        $('#summarise').disabled = false;
        tools.temporary(pageUrl);
      }
      return;
    }
    const keepTemporary = draft?.temporary && draft.text && !reloadPad && (!row || row.savedAt === item.savedAt);
    if (!keepTemporary && (!row || draft?.temporary || row.savedAt !== item.savedAt)) clearVideo();
    tools.update(item,result,previous,reloadPad,keepTemporary);
    render(item);
  }
  function select(url, scratchpad = false) {
    openPadFor = scratchpad ? url : null;
    if (url !== pageUrl) clearVideo();
    pageUrl = url;
    void refresh();
  }
  $('#summarise').onclick = async () => {
    if (!tools.draft?.temporary || row || !pageUrl || pageUrl !== watchUrl) return;
    const current = tools.draft;
    $('#summarise').disabled = true;
    const result = await send('add',{pageUrl, watchTabId:watchTab});
    if (current !== tools.draft) return;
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
  async function start() {
    const current = await chrome.windows.getCurrent();
    if (current.incognito) { notice(errors.forbidden,true); return; }
    $('#library').onclick = async () => {
      // Read before activating Summaries, while the watch tab is still visible.
      const url = row?.videoUrl;
      const position = await watchPlayer(url,'summary-position');
      const result = await send('open',{pageUrl:url,windowId:current.id,
        seconds:position?.seconds,transfer:position?.transfer});
      if (result.error) notice(errors[result.error] || errors.storage,true);
    };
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
      else if (!next && (!row || tools.draft?.temporary)) select(initial?.videoUrl || null);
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
      if (pageUrl && (message.type === 'luna-changed' || message.type === 'summary-notes-changed' && row?.id === message.id && message.editor !== tools.draft?.editor)) void refresh();
    });
    window.addEventListener('focus', () => { if (pageUrl) void refresh(); });
    const [selection, [active]] = await Promise.all([
      chrome.storage.session.get([key,seenKey]), chrome.tabs.query({active:true,windowId:current.id})
    ]);
    if (!navigation) follow(active,selection[key],selection[seenKey]);
  }
  start().catch(() => notice(errors.storage,true));
})();
