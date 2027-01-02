(() => {
  const $ = selector => document.querySelector(selector);
  const label = key => key ? key[0].toUpperCase() + key.slice(1) : 'Uncategorised';
  const {errors, progress, send} = MVSSummaryClient;
  let rows = [], revision = 0, selected, creator;
  const size = 12;
  const statusMenu = $('#status-menu'), categories = $('#category'), query = $('#query'), notice = $('#notice');
  const sort = $('#sort');
  const sortDefaults = {summariesSort:'saved-new',summariesProgressSort:'recent'};
  const sorts = {...sortDefaults};
  const sortKey = () => statuses.playback === 'watching' ? 'summariesProgressSort' : 'summariesSort';
  const playTimes = new Map();
  let playTimeScope;
  const searchAll = $('#search-all');
  let previousFilters;
  // Search all stays library-wide until Back to filters restores the prior view.
  const defaultStatuses = () => previousFilters ? {} : {playback:'to-watch'};
  let statuses = defaultStatuses(), session;
  const randomRanks = new Map();
  const feedback = MVSWatchFeedback.create({ routine: $('#toast'), error: $('#error-toast'), live: $('#announcements') });
  const search = MVSSummarySearch({query,feedback,filter:()=>filter(),render});
  const cards = new Map();
  const shortcuts = MVSSummaryActions.create(feedback);
  const grid = $('.videos'), layouts = document.querySelectorAll('.layouts button');
  const split = MVSSummarySplit.create(grid,'summariesSplit',feedback);
  function showScrollArrows(strip) {
    strip.previousElementSibling.hidden = strip.scrollLeft <= 1;
    strip.nextElementSibling.hidden = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
  }
  const strips = new ResizeObserver(entries => {
    for (const {target} of entries) showScrollArrows(target);
  });
  function organize(strip, offset) {
    const scroll = direction => strip.scrollBy({left:direction * Math.max(48,strip.clientWidth - 48)});
    strip.previousElementSibling.onclick = () => scroll(-1);
    strip.nextElementSibling.onclick = () => scroll(1);
    strip.onscroll = () => showScrollArrows(strip);
    if (offset) strip.scrollTo({left:offset,behavior:'instant'});
    strips.observe(strip);
  }
  function layout(columns) {
    grid.dataset.columns = String([1, 3].includes(columns) ? columns : 2);
    split.refresh();
    for (const button of layouts)
      button.setAttribute('aria-pressed', String(button.dataset.columns === grid.dataset.columns));
  }
  for (const button of layouts) button.onclick = () => {
    const summariesColumns = Number(button.dataset.columns);
    layout(summariesColumns);
    $('#themes').hidePopover();
    chrome.storage.local.set({summariesColumns}).catch(() => feedback.show('Couldn’t remember this layout.', true));
  };
  sort.onchange = () => {
    const key = sortKey();
    sorts[key] = sort.value;
    randomRanks.clear();
    filter();
    chrome.storage.local.set({[key]:sort.value}).catch(() => feedback.show('Couldn’t remember the sort order.',true));
  };
  $('#themes').onchange = event => {
    const {name,value} = event.target;
    if (!name) return;
    chrome.storage.local.set({[name]:value}).catch(() => {
      MVSSummaryClient.applyTheme();
      feedback.show('Couldn’t save the theme.',true);
    });
  };
  window.addEventListener('pagehide', () => {
    for (const {player} of cards.values()) player?.stop();
  });
  let closeOtherPlayers = false;
  function syncSort() {
    const key = sortKey();
    const watching = statuses.playback === 'watching';
    sort.querySelector('[value=recent]').hidden = !watching;
    sort.querySelector('[value=in-progress]').hidden = watching;
    sort.value = sorts[key];
    if (!sort.value || sort.selectedOptions[0].hidden) sort.value = sortDefaults[key];
    sort.toggleAttribute('data-custom',sort.value !== sortDefaults[key]);
    const scope = sort.value + '/' + (statuses.playback || 'all');
    if (playTimeScope !== scope) playTimes.clear();
    playTimeScope = scope;
  }
  // Keep the original queue key so explicit choices carry over to all players.
  function setAutoplay(value) {
    MVSSummaryPlayer.autoplay = value !== false;
    playQueue.setAutoplay(MVSSummaryPlayer.autoplay);
  }
  const settingsReady = chrome.storage.local.get({
    summariesQueueAutoplay:true, summariesColumns:2, ...sortDefaults,
    summariesCloseOtherPlayers:false, summariesSearchFields:null
  }).then(settings => {
    setAutoplay(settings.summariesQueueAutoplay);
    search.select(settings.summariesSearchFields);
    layout(settings.summariesColumns);
    for (const key of Object.keys(sorts)) sorts[key] = settings[key];
    syncSort();
    closeOtherPlayers = settings.summariesCloseOtherPlayers === true;
  }).catch(()=>{});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.summariesQueueAutoplay) setAutoplay(changes.summariesQueueAutoplay.newValue);
    if (changes.summariesColumns) layout(changes.summariesColumns.newValue);
    for (const key of Object.keys(sorts)) {
      if (!changes[key]) continue;
      sorts[key] = changes[key].newValue ?? sortDefaults[key];
      if (key === sortKey() && sorts[key] !== sort.value) {
        randomRanks.clear();
        filter();
      }
    }
    if (changes.summariesCloseOtherPlayers)
      closeOtherPlayers = changes.summariesCloseOtherPlayers.newValue === true;
  });
  const destinations = MVSSummaryClient.destinations((text, error, key, title) => {
    if (!error) feedback.clearError(key);
    feedback.show($('#reviewer').open ? text + ' · ' + title : text, error, key);
  });
  // Open the panel directly in the tab callback while the click is still active.
  document.addEventListener('click',event=>{
    const title = event.target.closest('.player-heading a');
    if (!title || event.defaultPrevented || event.button || event.shiftKey || event.altKey ||
        !MVSReaderCore.canonical(title.href)) return;
    const player = cards.get(title.closest('.video')?.dataset.video)?.player;
    if (event.metaKey || event.ctrlKey) {
      if (!player) return; // Keep Review's normal modified links.
    } else if (player) {
      event.preventDefault();
      if (player.theatre.ariaPressed === 'true') {
        const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
        grid.scrollTo({top:0,behavior});
      } else player.theatre.click();
      return;
    }
    event.preventDefault();
    if (globalThis.Watchlater) return Watchlater.openVideo(title.href);
    chrome.tabs.create({url:title.href,active:true},tab=>{
      if (chrome.runtime.lastError || !tab) {
        feedback.show('Couldn’t open the video.',true);
        return;
      }
      chrome.sidePanel.open({tabId:tab.id}).catch(()=>{
        feedback.show('Video opened. Click its sparkle to open the sidebar.',true);
      });
    });
  });
  async function change(action, row, values = {}) {
    notice.textContent = '';
    const finish = action === 'archive' || action === 'delete' ? playQueue.beginFinishedAction(row) : null;
    const result = await send(action, { pageUrl: row.videoUrl, job: row.job, ...values });
    finish?.(result.ok === true);
    if (result.error) {
      const text = errors[result.error] || errors.storage;
      if (document.body.classList.contains('focus-open')) feedback.show(text,true);
      else notice.textContent = text;
    } else if (action === 'archive' && !finish) {
      feedback.show(values.value ? 'Archived. Find it in Status → Archive.' : 'Restored from Archive.');
    }
    await load();
  }
  const I = MVSLunaInsights, { creators } = I;
  const {decision,extras,showCollections,showInsights,videoMedia} = MVSSummaryViews;
  let collection, comparisons = new Map(), totals = {read:0,saved:0};
  let lists = [], listId;
  const manager = MVSSummaryLists.create({send,load,chooseList,feedback,showScrollArrows});
  const categoryMenu = MVSSummaryCategories.create({send,load,feedback,label,change});
  const library = MVSSummaryLibrary.create({send,feedback,errors});
  const videoTools = MVSSummaryTools.library(id=>cards.get(id)?.player,
    feedback,updateFeed,id=>rows.find(item=>item.id===id));
  const playQueue = MVSSummaryQueue({cards,play:playQueued,focus:focusPlaying,feedback,label,change,requestDelete,destinations});
  MVSSummaryFloating(feedback);
  const picks = MVSSummaryPicks.create({send,errors,watch:watchPick,closeVideoTools:videoTools.close});
  const {chat} = videoTools;
  const review = MVSSummaryReview.create({videoTools,playQueue,send,load,showDate,label,destinations,feedback,keepIdea:library.keep,reviewPicker:manager.reviewPicker,
    viewKept(items) {
      query.value = '';
      clearScope();
      statuses = {decision:'kept'};
      session = new Map(items.map(row=>[row.id,row.savedAt]));
      filter();
      $('#session-filter').focus();
    }});
  function chooseList(id) {
    panel(null);
    listId = id;
    filter();
  }
  const tabs = [...document.querySelectorAll('#toolbar-items [aria-expanded]')];
  const toolbarStrip = $('#toolbar-items');
  organize(toolbarStrip);
  for (const groups of document.querySelectorAll('.browse-strip .groups')) {
    groups.before(toolbarStrip.previousElementSibling.cloneNode(true));
    groups.after(toolbarStrip.nextElementSibling.cloneNode(true));
    organize(groups);
  }
  const syncToolbar = MVSSummaryToolbar.create(feedback,()=>showScrollArrows(toolbarStrip));
  function panel(active) {
    const name = active?.getAttribute('aria-controls');
    const browsing = name === 'lists' || name === 'collections';
    $('#library-panels').hidden = !active || browsing;
    for (const tab of tabs) {
      const section = document.getElementById(tab.getAttribute('aria-controls'));
      section.hidden = tab !== active;
      tab.setAttribute('aria-expanded',String(!section.hidden));
    }
    if (name !== 'picks') picks.leave();
    if (name !== 'lists') manager.leave();
    if (name === 'lists') manager.render();
    else if (name === 'picks') picks.open();
    else if (name === 'collections') showCollections(rows,chooseCollection);
    else if (name) library.open(name);
    if (browsing) showScrollArrows(document.querySelector('#'+name+' .groups'));
  }
  function closePanel() {
    const active = tabs.find(tab=>tab.getAttribute('aria-expanded') === 'true');
    panel(null);
    (active && !active.hidden ? active : $('#view-toggle')).focus();
  }
  $('#close-panel').onclick = closePanel;
  const historyView = MVSSummaryHistory({send,playQueue,find:id=>rows.find(row=>row.id===id),
    play(row) {
      requestedVideo = {id:row.id,seconds:row.resumeSeconds || 0};
      expandRequestedVideo();
    }
  });
  function openInsights(view) {
    showInsights(rows,totals,channelLink);
    historyView.open(view);
    $('#insights').showModal();
  }
  $('.queue-history').onclick = ()=>{
    $('#play-queue').hidePopover();
    openInsights('recent');
  };
  for (const trigger of toolbarStrip.querySelectorAll('[aria-haspopup=dialog]')) {
    const dialog = document.getElementById(trigger.getAttribute('aria-controls')).closest('dialog');
    trigger.onclick = () => {
      (trigger.hidden ? $('#view-toggle') : trigger).focus({preventScroll:true});
      if (dialog.id === 'insights') return openInsights(trigger.id === 'history' ? 'history' : 'watching');
      library.open(dialog.id);
      dialog.showModal();
    };
    dialog.querySelector('header button').onclick = () => dialog.close();
  }
  for (const tab of tabs) tab.onclick = () => {
    if (tab.getAttribute('aria-expanded') === 'true') return closePanel();
    panel(tab);
    const target = document.getElementById(tab.getAttribute('aria-controls'));
    if (target.classList.contains('browse-strip')) {
      target.querySelector('.collection, #new-list-action')?.focus({preventScroll:true});
      return;
    }
    ($('#library-panels .library-panel:not([hidden]) :is(#pick-intent,#question,#find-idea)') || $('#close-panel')).focus();
  };
  function chooseCollection(name) {
    collection = name;
    panel(null);
    filter();
    scrollTo(0,0);
  }
  const sameCreator = (a, b) => a.id && b.id ? a.id === b.id :
    a.handle && b.handle ? a.handle.toLowerCase() === b.handle.toLowerCase() : a.name === b.name;
  function channelLink(channel, detailed = false) {
    const link = document.createElement(channel.url ? 'a' : 'button');
    link.className = 'channel';
    link.textContent = channel.name;
    link.title = channel.handle || channel.name;
    if (channel.url) {
      link.href = channel.url;
      link.target = '_blank';
      link.rel = 'noreferrer';
    }
    if (detailed && channel.handle) {
      const tag = document.createElement('small');
      tag.textContent = channel.handle;
      link.append(tag);
    }
    link.onclick = event => {
      if (channel.url && (event.metaKey || event.ctrlKey || event.shiftKey)) return;
      event.preventDefault();
      creator = channel;
      link.closest('dialog')?.close();
      panel(null);
      filter();
      $('#creator-filter').focus({ preventScroll: true });
      scrollTo(0, 0);
    };
    return link;
  }
  function byline(parent, channels) {
    for (const channel of channels.slice(0, 2)) parent.append(channelLink(channel));
    if (channels.length <= 2) return;
    const more = document.createElement('button'), list = document.createElement('div');
    more.className = 'more-channels';
    more.textContent = '+' + (channels.length - 2);
    more.setAttribute('aria-label', 'Show ' + (channels.length - 2) + ' more channels');
    more.setAttribute('aria-expanded', 'false');
    list.className = 'collaborators';
    list.popover = 'auto';
    for (const channel of channels.slice(2)) list.append(channelLink(channel, true));
    parent.append(more, list);
    let timer;
    function open() {
      clearTimeout(timer);
      if (!list.matches(':popover-open')) list.showPopover({ source: more });
      const rect = more.getBoundingClientRect();
      list.style.left = Math.max(12, Math.min(rect.left, innerWidth - list.offsetWidth - 12)) + 'px';
      list.style.top = (rect.bottom + list.offsetHeight + 16 < innerHeight ? rect.bottom + 5 :
        Math.max(12, rect.top - list.offsetHeight - 5)) + 'px';
      more.setAttribute('aria-expanded', 'true');
    }
    function leave() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!list.matches(':hover, :focus-within') && !more.matches(':hover, :focus-visible')) list.hidePopover();
      }, 180);
    }
    more.onpointerenter = open;
    more.onclick = () => { open(); list.firstElementChild.focus(); };
    more.onpointerleave = list.onpointerleave = more.onblur = list.onfocusout = leave;
    list.onpointerenter = () => clearTimeout(timer);
    list.ontoggle = () => more.setAttribute('aria-expanded', String(list.matches(':popover-open')));
  }
  function showDate(element, value, label) {
    if (!value) return;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return;
    const dayOnly = typeof value === 'string' && value.length === 10;
    const format = { day: 'numeric', month: 'short', year: 'numeric', ...(dayOnly ? { timeZone: 'UTC' } : {}) };
    const day = date.toLocaleDateString(undefined, format);
    element.dateTime = dayOnly ? value : date.toISOString();
    element.textContent = label === 'Saved' ? 'Saved ' + day : day;
    element.title = label + ' ' + (dayOnly ? day : date.toLocaleString(undefined, {
      ...format, hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
    }));
    element.setAttribute('aria-label', element.title);
    element.hidden = false;
  }
  // Only request missing metadata for displayed cards, one at a time.
  const attempted = new Set();
  const retained = new Set();
  let found = [], visible = [], enriching = false, feedLimit = size;
  const exporter = globalThis.Watchlater || globalThis.MVSProfile;
  if (exporter) exporter.currentResults = () => found.map(row=>row.id);
  let extraId, requestedVideo;
  // The window scrolls in the library. Expanded and theatre views scroll the
  // grid itself. Keep a single loaded range when switching between them.
  function showThrough(index) {
    if (index < visible.length) return;
    feedLimit = Math.ceil((index + 1) / size) * size;
    renderFeed(true);
  }
  function moreVideos() {
    if (visible.length >= found.length) return;
    const remaining = document.body.classList.contains('focus-open')
      ? grid.scrollHeight-grid.scrollTop-grid.clientHeight
      : grid.getBoundingClientRect().bottom-innerHeight;
    if (remaining <= 500) showThrough(visible.length);
  }
  window.addEventListener('scroll',moreVideos);
  window.addEventListener('resize',moreVideos);
  grid.addEventListener('scroll',moreVideos);
  new ResizeObserver(()=>requestAnimationFrame(moreVideos)).observe(grid);
  function placeDecision(node,browsing) {
    const line = node.querySelector('.decision');
    if (browsing) node.querySelector('.video-copy').prepend(line);
    else node.querySelector('.card-details').append(line);
  }
  function updateFeed(card,open) {
    for (const {node} of cards.values()) placeDecision(node,open);
    if (extraId && (!open || cards.get(extraId)?.node !== card)) {
      cards.get(extraId)?.player?.cancelTransfer();
      const extra = !visible.some(item=>item.id === extraId);
      extraId = null;
      if (extra) render();
    }
    if (!open) split.refresh();
  }
  async function fillDetails() {
    if (enriching) return;
    enriching = true;
    try {
      while (true) {
        const row = visible.find(r => r.status !== 'saved' && !progress[r.status] && (!r.publishedAt || !r.channels?.length) && !attempted.has(r.job));
        if (!row) return;
        attempted.add(row.job);
        await send('details', { pageUrl: row.videoUrl, job: row.job });
      }
    } finally { enriching = false; }
  }
  function showActivity(group, row) {
    const mark = (button, filled, description) => {
      button.dataset.filled = Boolean(filled);
      button.title = button.ariaLabel + (filled ? ' · ' + description : '');
      button.ariaDescription = filled ? description : '';
    };
    mark(group.querySelector('.open-scratchpad'),row.hasNotes,'Saved notes');
    mark(group.querySelector('.open-chat'),row.hasChat,'Saved conversation');
  }
  function noteActions(row) {
    const group = $('#note-actions').content.firstElementChild.cloneNode(true);
    group.dataset.video = row.id;
    videoTools.syncButtons(group);
    showActivity(group,row);
    const button = group.querySelector('.open-chat');
    button.hidden = !I.askable(row);
    button.onclick = () => videoTools.toggle(row,button);
    const notes = group.querySelector('.open-scratchpad');
    notes.onclick = () => videoTools.toggle(row,notes);
    return group;
  }
  function requestDelete(event,row) {
    if (MVSSummaryClient.quickDelete(event)) { void change('delete',row); return; }
    selected = row;
    $('#name').textContent = row.title;
    $('#confirm').showModal();
  }
  function card(row) {
    const fresh = $('#card').content.firstElementChild.cloneNode(true);
    const existing = cards.get(row.id);
    const node = existing?.node || fresh;
    const oldStrip = existing?.node.querySelector('.organize-scroll');
    const offset = oldStrip?.scrollLeft;
    if (oldStrip) strips.unobserve(oldStrip);
    const openMenu = existing?.node.querySelector('.card-tools:popover-open');
    const focusedTool = openMenu && [...openMenu.querySelectorAll('button,select')].indexOf(document.activeElement);
    const focusedTrigger = openMenu && node.querySelector('.more-tools:focus');
    if (existing) {
      existing.thumbnail.update(row);
      node.querySelector('.card-details').replaceWith(fresh.querySelector('.card-details'));
      node.querySelector('.video-copy').replaceWith(fresh.querySelector('.video-copy'));
    }
    const find = selector => node.querySelector(selector);
    const busy = Boolean(progress[row.status]);
    const thumbnail = existing?.thumbnail || videoMedia(find('.video-details'),row);
    find('h2 a').href = row.videoUrl;
    find('h2 a').textContent = row.title;
    byline(find('.channels'), creators(row));
    showDate(find('.published'), row.publishedAt, 'Published');
    const topic = find('select');
    categoryMenu.attach(topic,row);
    topic.disabled = busy;
    const status = find('.progress');
    status.textContent = progress[row.status] || (row.status === 'failed' ? errors[row.error] || errors.api : '');
    if (row.status === 'failed') status.classList.add('failed');
    decision(find('.decision'),row);
    if (document.body.classList.contains('focus-open')) placeDecision(node,true);
    MVSLunaPoints.render(find('.summary-text'),row.videoUrl,row.summary,row.insights?.times);
    search.excerpts(row,find('.summary-heading'),event=>videoTools.openNotes(row,event.currentTarget));
    extras(node,row,comparisons.get(row.id),{change,chooseCollection,addPicker:manager.addPicker,keep:library.keep});
    organize(find('.organize-scroll'),offset);
    find('.identity-row').append(noteActions(row));
    showDate(find('.saved'), row.savedAt, 'Saved');
    if (row.archived) {
      const saved = find('.saved');
      saved.append(' · Archived');
      saved.ariaLabel = saved.title + ' · Archived';
    }
    const actions = existing?.actions || destinations.attach(find('.destination-actions'), row.videoUrl);
    actions.update(row.title, true, row);
    if (existing) {
      existing.player?.update(row);
    } else {
      node.dataset.video = row.id;
      const player = MVSSummaryPlayer.attach(node,row,feedback,{
        onTimestamp:()=>videoTools.timestamp(node),
        beforeOpen() {
          playQueue.cancelCountdown();
          if (closeOtherPlayers) for (const other of cards.values()) {
            if (other.node !== node) other.player?.stop();
          }
        },
        afterStop() {
          playQueue.stopped(node);
          videoTools.exitTheatre(node);
          if (retained.delete(row.id)) queueMicrotask(render);
        },
        onPlayback:watching=>playQueue.playback(node,watching),
        onPosition:point=>playQueue.progress(row.id,point)
      });
      if (player) player.theatre.onclick = () => {
        if (!player.open && player.theatre.ariaPressed !== 'true') player.watch();
        videoTools.theatre(player.theatre);
      };
      const expand = find('.expand-video');
      if (expand) expand.onclick = () => {
        videoTools.expand(expand);
        if (node.classList.contains('focus-video') && !player.open && !node.querySelector('iframe')) player.watch();
      };
      cards.set(row.id,{node,thumbnail,player,actions});
    }
    playQueue.attach(find('.context-row'),row);
    chat.selection(find('.summary-text'),row);
    const retry = find('.retry');
    retry.hidden = busy || row.status === 'failed';
    if (row.status === 'saved') {
      status.textContent = 'Saved without a summary';
      retry.title = 'Read captions and generate a summary · Uses API credits';
    }
    retry.textContent = row.status === 'saved' ? 'Generate summary' : row.status === 'failed' ? 'Retry' : 'Regenerate';
    const regenerate = event => {
      if (busy || retry.disabled) return;
      if (event?.isTrusted && globalThis.Watchlater) event.currentTarget.dataset.captionRetry = row.id;
      retry.disabled = true;
      if (inline) inline.disabled = true;
      void change('retry',row);
    };
    retry.onclick = regenerate;
    const inline = row.status === 'failed' && MVSSummaryViews.button(status,'Retry',regenerate,'minor inline-retry');
    if (inline) inline.title = 'Retry summary · Uses API credits';
    const archive = find('.filing-actions [data-command=archive]');
    const archiveLabel = MVSSummaryClient.archiveControl(archive,row,change);
    const footerArchive = find('.archive');
    footerArchive.textContent = archiveLabel;
    footerArchive.title = archive.title;
    footerArchive.onclick = archive.onclick;
    const remove = event=>requestDelete(event,row);
    find('.filing-actions [data-command=delete]').onclick = find('.trash').onclick = remove;
    shortcuts.attach(node, {regenerate,busy,label:retry.textContent,remove,watched:I.playback(row)==='watched'});
    if (globalThis.Watchlater) {
      const menu = find('.more-tools').popoverTargetElement;
      const transcript = document.createElement('button');
      transcript.className = 'minor wl-transcript';
      transcript.textContent = 'Edit transcript';
      transcript.disabled = busy;
      transcript.onclick = () => { menu.hidePopover(); void Watchlater.attachTranscript(row); };
      const reader = document.createElement('button');
      reader.className = 'minor wl-reader-document';
      reader.textContent = 'Reader document';
      reader.onclick = () => { menu.hidePopover(); Watchlater.openReader(row); };
      menu.append(transcript,reader);
    } else if (globalThis.MVSProfile && /^[\w-]{11}$/.test(row.id)) {
      const menu = find('.more-tools').popoverTargetElement;
      const web = document.createElement('button');
      web.className = 'minor wl-add-online';
      web.textContent = 'Add link to web library…';
      web.title = 'Open Watchlater with this video ID. Your local notes and history stay here.';
      web.onclick = () => {
        menu.hidePopover();
        window.open('https://watchlater-library.charlie-36f.workers.dev/summaries.html#add='+row.id,
          '_blank','noopener,noreferrer');
      };
      menu.append(web);
    }
    if (exporter) {
      const menu = find('.more-tools').popoverTargetElement;
      const download = document.createElement('button');
      download.className = 'minor wl-export-video';
      download.textContent = 'Export video…';
      download.onclick = () => { menu.hidePopover(); void exporter.exportContent(row.id); };
      menu.append(download);
    }
    // A rating or a different video's progress refreshes all visible cards.
    // Keep the menu and keyboard position on this video as its controls update.
    if (openMenu && find('.card-tools') && !busy) {
      const more = find('.more-tools'), menu = more.popoverTargetElement;
      if (focusedTrigger || focusedTool >= 0) more.focus({preventScroll:true});
      menu.showPopover({source:more});
      menu.querySelectorAll('button,select')[focusedTool]?.focus({preventScroll:true});
    }
    return node;
  }
  function focusPlaying(node) {
    if (!node.classList.contains('focus-video')) videoTools.expand(node.querySelector('.expand-video'));
    else {
      MVSSummaryPlayer.select(node);
      grid.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    }
    node.querySelector('.video-media').focus({preventScroll:true});
  }
  function playQueued(row,previous,seconds,rate) {
    const focused = grid.querySelector('.focus-video');
    const theatre = document.body.classList.contains('theatre-open');
    // Like a sidebar handoff, a queued video may be outside the current
    // loaded results. Keep the library selection intact underneath it.
    const oldExtra = extraId;
    extraId = row.id;
    if (!cards.has(row.id)) grid.append(card(row));
    const {node,player} = cards.get(row.id);
    if (focused !== node) videoTools.expand(node.querySelector('.expand-video'));
    if (previous && previous !== node) cards.get(previous.dataset.video)?.player?.stop();
    if (oldExtra && oldExtra !== row.id) render();
    grid.scrollTop = 0;
    void player.playQueued(seconds,rate);
    if (theatre && player.theatre.ariaPressed !== 'true') player.theatre.click();
  }
  function watchPick(row) {
    const index = found.findIndex(item => item.id === row.id && item.job === row.job);
    if (index < 0) return;
    showThrough(index);
    const {node,player} = cards.get(row.id);
    node.scrollIntoView({block:'start'});
    player?.watch();
    return node.querySelector('.video-details');
  }
  function order(items,ages) {
    // The store already returns newest saves first. A stable sort preserves
    // that order for ties, and missing metadata always comes after known values.
    const mode = sort.value;
    if (mode === 'saved-new') return items;
    if (mode === 'recent' || mode === 'in-progress') {
      const started = [], unwatched = [], watched = [];
      for (const row of items) {
        const state = I.playback(row);
        if (state === 'watched') {
          watched.push(row);
          continue;
        }
        // Keep cards still while playing. Older in-progress saves without a
        // recorded play time sort after known plays but before unwatched saves.
        if (state === 'unwatched') playTimes.set(row.id,null);
        else if (!playTimes.has(row.id)) playTimes.set(row.id,row.lastPlayedAt ?? 0);
        if (playTimes.get(row.id) === null) unwatched.push(row);
        else started.push(row);
      }
      started.sort((a,b)=>playTimes.get(b.id)-playTimes.get(a.id));
      watched.sort((a,b)=>(b.completedAt ?? 0)-(a.completedAt ?? 0));
      return started.concat(unwatched,watched);
    }
    const direction = ['published-new','longest'].includes(mode) ? -1 : 1;
    function value(row) {
      // Keep the same shuffle across batches, filters, Review and library updates.
      if (mode === 'random') {
        if (!randomRanks.has(row.id)) randomRanks.set(row.id,Math.random());
        return randomRanks.get(row.id);
      }
      if (mode === 'saved-old') return row.savedAt;
      if (mode.startsWith('published')) {
        const date = row.publishedAt;
        return date ? Date.parse(date.length === 10 ? date + 'T00:00:00' : date) : null;
      }
      if (mode === 'expiry') {
        const age = ages.get(row.id);
        return age.days ? age.end.getTime() : null;
      }
      return row.duration;
    }
    return items.map(row => ({row,key:value(row)})).sort((a,b) => {
      const left = Number.isFinite(a.key), right = Number.isFinite(b.key);
      return left && right ? direction*(a.key-b.key) : right-left;
    }).map(item => item.row);
  }
  function showFilter(id,name) {
    const pill = $('#'+id+'-filter');
    pill.hidden = !name;
    if (!name) return;
    pill.textContent = name;
    pill.ariaLabel = 'Remove filter · ' + name;
  }
  const statusOptions = [...statusMenu.querySelectorAll('fieldset button')].map(button=>{
    const group = button.parentElement.dataset.group;
    const label = button.textContent;
    // Reserve the default pill's space before data arrives so the grid doesn't
    // slide down under a user who has already started scrolling.
    if (statuses[group] === button.value) showFilter(group,label);
    const count = MVSSummaryViews.add(button,'span','');
    button.onclick = () => {
      if (statuses[group] === button.value) delete statuses[group];
      else statuses[group] = button.value;
      filter();
    };
    return {button,group,label,count};
  });
  const allVideos = statusMenu.querySelector('[value=all]');
  function showAllVideos() { statuses = {}; session = null; filter(); }
  allVideos.onclick = showAllVideos;
  const archive = statusMenu.querySelector('[value=archive]');
  function showArchive() {
    // Entering Archive must include completed videos even from To watch.
    statuses = {location:'archive'};
    session = null;
    filter();
  }
  archive.onclick = () => statuses.location ? showAllVideos() : showArchive();
  $('#archive-filter').onclick = () => { delete statuses.location; filter(); };
  statusMenu.onkeydown = event => {
    const buttons = [...statusMenu.querySelectorAll('button')];
    const step = {ArrowDown:1,ArrowUp:-1}[event.key];
    if (!step) return;
    event.preventDefault();
    buttons[(buttons.indexOf(event.target)+step+buttons.length)%buttons.length].focus();
  };
  for (const section of statusMenu.querySelectorAll('fieldset')) {
    const group = section.dataset.group;
    $('#'+group+'-filter').onclick = ()=>{
      delete statuses[group];
      filter();
      ($('#status').hidden ? $('#view-toggle') : $('#status')).focus({preventScroll:true});
    };
  }
  $('#session-filter').onclick = ()=>{ session = null; filter(); };
  const reviewable = row => !progress[row.status] && (row.status === 'failed' || !!row.summary);
  function results(ages,inScope) {
    search.prepare(rows);
    const matching = rows.filter(row => {
      if (categories.value !== '*' && categories.value !== row.topic) return false;
      const channels = creators(row);
      if (creator && !channels.some(c => sameCreator(c, creator))) return false;
      const group = I.collection(row);
      if (collection && group.toLowerCase() !== collection.toLowerCase()) return false;
      return search.matches(row,[row.title,...channels.flatMap(c=>[c.name,c.handle]),group,label(row.topic)].join(' '));
    });
    const matches = {
      archive:row=>row.archived && (!listId || row.lists?.includes(listId)),
      undecided:row=>reviewable(row) && !I.kept(row), kept:I.kept,
      'to-watch':row=>I.playback(row)!=='watched',
      watching:row=>I.playback(row)==='watching', watched:row=>I.playback(row)==='watched',
      unwatched:row=>I.playback(row)==='unwatched',
      notes:row=>row.hasNotes,
      dated:row=>ages.get(row.id).dated, soon:row=>ages.get(row.id).soon,
      saved:row=>row.status==='saved', pending:row=>progress[row.status], failed:row=>row.status==='failed'
    };
    // Each count predicts replacing just that group, retaining the other filters.
    function subset(selection) {
      const tests = Object.values(selection).map(key=>matches[key]);
      if (session) tests.push(row=>session.get(row.id)===row.savedAt);
      if (!selection.location) {
        // A review can include hidden lists, as can jobs that need a retry.
        if (listId || (!previousFilters && !session && !['pending','failed'].includes(selection.generation))) tests.push(inScope);
        else if (!previousFilters) tests.push(row=>!row.archived);
      }
      return matching.filter(row=>tests.every(test=>test(row)));
    }
    for (const {button,group,label,count} of statusOptions) {
      const active = statuses[group] === button.value;
      button.ariaPressed = String(active);
      count.textContent = subset({...statuses,[group]:button.value}).length;
      if (active || !statuses[group]) showFilter(group,active && label);
    }
    archive.ariaPressed = String(!!statuses.location);
    archive.querySelector('span').textContent = matching.filter(matches.archive).length;
    showFilter('archive',statuses.location && 'Archive');
    const active = !!session || Object.keys(statuses).length > 0;
    allVideos.ariaPressed = String(!active);
    $('#status').classList.toggle('active',active);
    showFilter('session',session && 'This review');
    return subset(statuses);
  }
  function render(countsOnly = false) {
    const view = statuses.relevance || statuses.generation;
    const ages = new Map(rows.map(r => [r.id, I.relevance(r)]));
    const selectedList = lists.find(list => list.id === listId);
    const hidden = new Set(lists.filter(list => list.hidden).map(list => list.id));
    const inScope = row => !row.archived && (selectedList ? row.lists?.includes(listId) : !row.lists?.some(id => hidden.has(id)));
    const filtered = results(ages,inScope);
    if (countsOnly) return;
    categoryMenu.bindFilter(categories,filter);
    syncToolbar();
    found = order(filtered,ages);
    // Broadening a local search doesn't opt hidden videos into AI tools.
    const available = statuses.location ? found : found.filter(inScope);
    library.scope(available);
    picks.scope(available,listId);
    const queue = rows.filter(row=>!row.archived && reviewable(row));
    const undecided = queue.filter(row=>!I.kept(row)).length;
    $('#review').hidden = !queue.length;
    $('#review span').textContent = undecided ? ' ' + undecided + (undecided === 1 ? ' video' : ' videos') : ' again';
    $('#review').onclick = () => review.open(order(queue,ages));
    showFilter('category',categories.selectedIndex>0 && categories.selectedOptions[0].text);
    showFilter('creator',creator?.name);
    showFilter('collection',collection);
    showFilter('list',selectedList?.name);
    $('#total').textContent = found.length === rows.length ? rows.length : found.length + ' of ' + rows.length;
    const otherFilters = query.value || session || Object.values(statuses).some(key=>key !== 'to-watch') ||
      categories.value !== '*' || creator || collection || selectedList;
    $('#clear').hidden = !otherFilters;
    renderFeed(false);
    grid.ariaBusy = String(search.pending);
    $('#empty').hidden = grid.childElementCount > 0 || search.pending;
    if (!$('#empty').hidden) showEmpty(view,otherFilters,selectedList,inScope);
  }
  function renderFeed(appending) {
    visible = found.slice(0,feedLimit);
    // Sidebar selections and newly archived videos can fall outside the results.
    const target = extraId && rows.find(row=>row.id === extraId);
    const displayed = [...visible];
    if (target && !visible.includes(target)) displayed.push(target);
    // A search, sort or library update can move an open player outside the
    // loaded range. Keep its frame connected without changing result counts.
    const ids = new Set(displayed.map(item=>item.id));
    for (const [id,entry] of cards) {
      if (!ids.has(id) && (entry.player?.open || playQueue.waitingOn(entry.node))) retained.add(id);
    }
    for (const id of retained) {
      const row = rows.find(item=>item.id===id);
      if (row && !ids.has(id)) {
        displayed.splice([...grid.children].indexOf(cards.get(id)?.node),0,row);
        ids.add(id);
      } else retained.delete(id);
    }
    // Keep each visible player connected across queue, metadata and filter
    // updates. Replacing its parent would restart a playing YouTube video.
    for (const [id, entry] of cards) {
      if (ids.has(id)) continue;
      if (entry.node.classList.contains('focus-video')) {
        videoTools.close();
        return render();
      }
      videoTools.removeCard(entry.node);
      entry.player?.stop();
      entry.thumbnail.destroy();
      entry.actions.destroy();
      strips.unobserve(entry.node.querySelector('.organize-scroll'));
      entry.node.remove();
      cards.delete(id);
    }
    displayed.forEach((item,index) => {
      const node = appending && cards.get(item.id)?.node || card(item);
      node.querySelector('.outside-filters').hidden = !retained.has(item.id) || found.includes(item);
      const before = grid.children[index] || null;
      if (node === before) return;
      if (node.isConnected && grid.moveBefore) grid.moveBefore(node,before);
      else grid.insertBefore(node,before);
    });
    split.refresh();
    manager.refreshPicker(cards);
    void fillDetails();
  }
  function showEmpty(view,otherFilters,selectedList,inScope) {
    const empty = {
      saved:['No videos saved without a summary','Command-click the sparkle on a YouTube video to save it here.'],
      dated:['Nothing to review','Videos appear here once their relevance window has passed.'],
      soon:['Nothing urgent','Videos worth watching appear here as they approach the end of their window.']
    }[view];
    function prompt(title,description,label='Clear filters',action=reset) {
      $('#empty h2').textContent = title;
      $('#empty p').textContent = description;
      $('#start').textContent = label;
      $('#start').onclick = action;
    }
    if (!rows.length && globalThis.Watchlater) prompt('Start your video library',
      'Save a YouTube link or bring your summaries, transcripts and notes over from the extension.',
      'Upload backup',()=>Watchlater.importFile());
    else if (!rows.length) prompt('What would you like to summarise?',
      'Paste a YouTube link here or click the sparkle beside the Reader bookmark on a video. You can keep browsing while the summary arrives.',
      'Paste a link',()=>$('#add').click());
    else if (statuses.location && !rows.some(row=>row.archived)) prompt('Archive is empty',
      'Use Archive beside Delete to put a video here.','Back to library',reset);
    else if (!previousFilters && !statuses.location && !view && !selectedList && rows.every(row=>row.archived)) prompt('All videos are archived',
      'View your archived videos or restore them to the library.','View Archive',showArchive);
    else if (!previousFilters && !statuses.location && !view && !selectedList && !rows.some(inScope)) prompt('No visible videos',
      'Open a hidden list or choose Archive in Status.','View lists',()=>panel($('[aria-controls="lists"]')));
    else if (!otherFilters && statuses.playback === 'to-watch') prompt('You’re all caught up',
      'Your watched videos are still in All videos.','Show all videos',showAllVideos);
    else if (empty) prompt(...empty);
    else prompt('No matching videos','Try a different category or search.');
  }
  async function load() {
    const ticket = ++revision;
    const result = await send('list');
    await Promise.all([settingsReady,playQueue.ready]);
    // The library can broadcast a deletion before replying to the action.
    // Let change() advance and reload before removing the finished player.
    if (ticket !== revision || playQueue.savingFinished) return;
    if (!result.items) { notice.textContent = errors[result.error] || errors.storage; return; }
    // Filing an expanded video must leave its player and unsent chat draft
    // in place until the user closes it, including changes from the sidebar.
    const focused = document.body.classList.contains('focus-open') && rows.find(row=>cards.get(row.id)?.node.classList.contains('focus-video'));
    if (focused && result.items.some(row=>row.id===focused.id && !!row.archived !== !!focused.archived))
      extraId = focused.id;
    rows = result.items;
    search.prepare(rows,'library');
    review.sync(rows);
    library.update(rows,result.takeaways || []);
    lists = result.lists || [];
    playQueue.sync(rows,lists);
    videoTools.sync(rows);
    if (!lists.some(l => l.id === listId)) listId = null;
    const topics = categoryMenu.update(categories,rows,result.categories || [],result.disabledTopics || []);
    manager.update(rows,lists,topics);
    totals = result.totals || {read:0,saved:0};
    comparisons = I.compare(rows);
    const active = tabs.find(tab => tab.getAttribute('aria-expanded') === 'true');
    if (active && active.getAttribute('aria-controls') !== 'ask') panel(active);
    if ($('#takeaways').open) library.open('takeaways');
    if ($('#insights').open) showInsights(rows,totals,channelLink);
    render();
    expandRequestedVideo();
  }
  function expandRequestedVideo() {
    if (!requestedVideo) return;
    // Leave any open review or unsaved editor intact until the user exits it.
    const dialog = document.querySelector('dialog[open]');
    if (dialog) {
      dialog.addEventListener('close',expandRequestedVideo,{once:true});
      return;
    }
    const {id,seconds,transfer,watch} = requestedVideo;
    requestedVideo = null;
    const item = rows.find(row=>row.id === id);
    if (!item) return;
    const previous = grid.querySelector('.focus-video');
    if (previous && previous !== cards.get(id)?.node) videoTools.close();
    extraId = id;
    if (!cards.has(id)) grid.append(card(item));
    const {node,player} = cards.get(id);
    const button = node.querySelector('.expand-video');
    if (previous !== node || !$('#video-panel').hidden) videoTools.expand(button,{toggle:false});
    grid.scrollTop = 0;
    if (Number.isSafeInteger(seconds) && seconds >= 0 && player?.seek(null,seconds,transfer)) return;
    if (watch && player) return player.watch(true);
    button.focus({preventScroll:true});
  }
  const filter = () => {
    syncSort();
    retained.clear();
    if (document.body.classList.contains('focus-open')) videoTools.close();
    feedLimit = size;
    render();
  };
  function clearScope() {
    categories.value = '*';
    creator = collection = listId = session = null;
    statuses = defaultStatuses();
  }
  const reset = () => { query.value = ''; clearScope(); filter(); };
  const searchHint = searchAll.title;
  function syncSearchScope() {
    searchAll.classList.toggle('active',!!previousFilters);
    searchAll.textContent = previousFilters ? 'Back to filters' : 'Search all';
    searchAll.title = previousFilters ? 'Restore the previous filters and keep this search' : searchHint;
  }
  $('#summaries-home').onclick = () => {
    previousFilters = null;
    syncSearchScope();
    panel(null);
    reset();
  };
  searchAll.onclick = () => {
    if (previousFilters) {
      ({creator,collection,listId,session,statuses} = previousFilters);
      if (!lists.some(list=>list.id === listId)) listId = null;
      categories.value = previousFilters.category;
      if (categories.selectedIndex < 0) categories.value = '*';
      previousFilters = null;
    } else {
      previousFilters = {creator,collection,listId,session,statuses,category:categories.value};
      clearScope();
    }
    syncSearchScope();
    filter();
    query.focus();
  };
  for (const [name,clear] of [['lists',()=>{listId=null;}],['collections',()=>{collection=null;}]]) {
    const strip = $('#'+name);
    const tab = tabs.find(tab=>tab.getAttribute('aria-controls') === name);
    $('#'+name.slice(0,-1)+'-filter').onclick = ()=>{
      clear();
      filter();
      panel(tab);
      strip.querySelector('.collection, #new-list-action')?.focus({preventScroll:true});
    };
    strip.onkeydown = event=>{ if (event.key === 'Escape' && !event.defaultPrevented) closePanel(); };
  }
  $('#creator-filter').onclick = () => { creator = null; filter(); };
  $('#category-filter').onclick = () => {
    categories.selectedIndex = 0;
    filter();
    (categories.parentElement.hidden ? $('#view-toggle') : categories).focus({preventScroll:true});
  };
  query.oninput = filter;
  $('#clear').onclick = () => { reset(); query.focus(); };
  $('#add').onclick = () => { $('#invalid').textContent = ''; $('#new-video').showModal(); };
  $('#cancel').onclick = () => $('#new-video').close();
  $('#url-form').onsubmit = async event => {
    event.preventDefault();
    const pageUrl = MVSReaderCore.canonical($('#url').value.trim());
    const result = globalThis.Watchlater ? await Watchlater.addVideo(pageUrl) : await send('add', { pageUrl });
    if (result.message) { $('#invalid').textContent = result.message; return; }
    if (!result.ok) { $('#invalid').textContent = errors[result.error] || errors.storage; return; }
    $('#new-video').close();
    $('#url').value = '';
    notice.textContent = result.exists ? 'Already in Summaries.' : '';
    reset();
    await load();
    const index = found.findIndex(row => row.videoUrl === pageUrl);
    if (index >= 0) {
      showThrough(index);
      cards.get(found[index].id).node.scrollIntoView({block:'nearest'});
    }
  };
  $('#confirm').onsubmit = event => { if (event.submitter?.value === 'delete') void change('delete', selected); };
  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === 'luna-changed') void load();
    if (msg.type === 'summary-notes-changed' && query.value.trim()) {
      // Editing away the last match must not close the Scratchpad mid-sentence.
      const focused = grid.querySelector('.focus-video');
      if (focused) extraId = focused.dataset.video;
      search.prepare(rows,'notes');
      if (!search.pending) render();
    }
    if (msg.type === 'summary-playback-changed') {
      const item = rows.find(row => row.id === msg.id && row.savedAt === msg.savedAt);
      if (!item) return;
      const previous = I.playback(item);
      const lastPlayed = item.lastPlayedAt;
      item.resumeSeconds = msg.resumeSeconds;
      item.resumeDuration = msg.resumeDuration;
      item.inProgress = msg.inProgress;
      item.lastPlayedAt = msg.lastPlayedAt;
      item.completedAt = msg.completedAt;
      item.watching = msg.watching;
      item.watched = msg.watched;
      MVSSummaryPlayer.syncProgress(item);
      playQueue.progress(item.id);
      const playback = I.playback(item);
      if (previous !== playback || lastPlayed !== item.lastPlayedAt) playQueue.refreshProgress();
      if (previous === playback) return;
      const card = cards.get(item.id);
      if (card) shortcuts.syncWatched(card.node,playback==='watched');
      const reorders = sort.value === 'in-progress' && (!statuses.playback || statuses.playback === 'to-watch');
      const refilters = statuses.playback && !(statuses.playback === 'to-watch' && item.watching);
      const refreshCards = reorders || refilters;
      if (refreshCards && cards.get(item.id)?.node.querySelector('iframe')) retained.add(item.id);
      render(!refreshCards);
    }
    if (msg.type === 'summary-activity') {
      const item = rows.find(r => r.id === msg.id && r.savedAt === msg.savedAt);
      if (!item) return;
      const notesChanged = !!item.hasNotes !== msg.hasNotes;
      item.hasNotes = msg.hasNotes;
      item.hasChat = msg.hasChat;
      videoTools.sync(rows);
      for (const group of document.querySelectorAll('.note-actions')) {
        if (group.dataset.video === item.id) showActivity(group,item);
      }
      if (notesChanged) {
        // Removing the final note can also cancel a pending search for its excerpt.
        const refresh = statuses.notes || query.value.trim();
        const node = cards.get(item.id)?.node;
        if (refresh && node?.matches('.focus-video, :has(.open-scratchpad[aria-expanded=true])')) extraId = item.id;
        render(!refresh);
      }
    }
    if (msg.type === 'summary-review-changed') {
      const item = rows.find(r => r.id === msg.id && r.job === msg.job);
      if (item) {
        item.reviewedVersion = msg.reviewedVersion;
        if (!$('#reviewer').open) render();
      }
    }
  });
  let lastCheck = Date.now();
  function refreshWindows() {
    if (document.hidden) return;
    const now = Date.now();
    if (rows.some(row => {
      const a = I.relevance(row,lastCheck), b = I.relevance(row,now);
      return a.soon !== b.soon || a.dated !== b.dated;
    })) render();
    lastCheck = now;
  }
  setInterval(refreshWindows,60000);
  document.addEventListener('visibilitychange',refreshWindows);
  async function listenForSidebar() {
    const tab = await chrome.tabs.getCurrent();
    if (!tab) return;
    const key = 'lunaExpand:'+tab.id;
    function consume(video) {
      requestedVideo = video;
      void chrome.storage.session.remove(key);
    }
    chrome.storage.onChanged.addListener((changes,area)=>{
      if (area !== 'session' || !changes[key]?.newValue) return;
      consume(changes[key].newValue);
      void load();
    });
    const initial = await chrome.storage.session.get(key);
    if (initial[key] && !requestedVideo) consume(initial[key]);
  }
  const ready = listenForSidebar().catch(()=>{}).then(load);
  if (globalThis.Watchlater) {
    Watchlater.libraryReady = ready;
    Watchlater.showVideo = async video => {
      requestedVideo = video;
      await load();
    };
  }
})();
