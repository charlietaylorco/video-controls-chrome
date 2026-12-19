(() => {
  const $ = selector => document.querySelector(selector);
  const topics = Object.keys(LunaTopics).sort();
  const label = key => key ? key[0].toUpperCase() + key.slice(1) : 'Uncategorised';
  const errors = {
    invalid: 'Enter a YouTube video link.',
    no_captions: 'Couldn’t read captions. They may be unavailable or blocked.',
    too_long: 'This transcript is too long to summarise.',
    interrupted: 'Retrieval was interrupted. Leave the temporary tab in the background and retry.',
    helper: 'The local helper is unavailable. Run npm run setup:luna on this Mac.',
    missing_key: 'Check the OpenAI key in .env.local.',
    limit: 'OpenAI usage or rate limit reached. Check billing or retry later.',
    access: 'The selected API project cannot use Luna.',
    api: 'Luna didn’t return a summary. Check your connection and retry.',
    storage: 'Couldn’t access the local library. Reload and try again.',
    forbidden: 'Open Summaries in a regular browser window.',
    changed: 'The video has changed. Check the latest entry.'
  };
  const progress = { queued: 'Waiting for earlier videos…', captions: 'Reading YouTube captions…', generating: 'Summarising and categorising…' };
  let rows = [], view = 'all', page = 0, revision = 0, selected, creator;
  const size = 12;
  const categories = $('#category'), query = $('#query'), notice = $('#notice');
  const feedback = MVSWatchFeedback.create({ routine: $('#toast'), error: $('#error-toast'), live: $('#announcements') });
  const cards = [];
  const destinations = MVSWatchCardActions.create({
    summaries: true,
    async send(message) {
      const unavailable = { ok: false, code: 'runtime_error' };
      let timer;
      try {
        const timeout = new Promise(resolve => {
          timer = setTimeout(() => resolve({ ok: false, code: 'request_uncertain' }), 40000);
        });
        return await Promise.race([chrome.runtime.sendMessage(message), timeout]) || unavailable;
      } catch { return unavailable; }
      finally { clearTimeout(timer); }
    },
    announce(text, error, key) {
      if (!error) feedback.clearError(key);
      feedback.show(text, error, key);
    }
  });
  const send = async (type, fields) => {
    try { return await chrome.runtime.sendMessage({ type: 'luna-' + type, ...fields }) || { error:'storage' }; }
    catch { return { error:'storage' }; }
  };
  async function change(action, row, values = {}) {
    notice.textContent = '';
    const result = await send(action, { pageUrl: row.videoUrl, job: row.job, ...values });
    if (result.error) notice.textContent = errors[result.error] || errors.storage;
    await load();
  }
  const I = MVSLunaInsights, { creators } = I;
  const {decision,extras,panels} = MVSSummaryViews;
  let collection, comparisons = new Map(), totals = {read:0,saved:0};
  let lists = [], listId;
  const manager = MVSSummaryLists.create({send,load,chooseList,feedback});
  const library = MVSSummaryLibrary.create({send,feedback,errors});
  const review = MVSSummaryReview.create({send,load,showDate,decision,feedback,keep:library.keep});
  function chooseList(id) {
    panel(null);
    listId = id;
    view = 'all'; creator = collection = null; query.value = ''; categories.value = '*';
    filter();
  }
  const tabs = [...document.querySelectorAll('.page-actions [aria-controls]')];
  function panel(active) {
    for (const tab of tabs) {
      const section = document.getElementById(tab.getAttribute('aria-controls'));
      section.hidden = tab !== active;
      tab.setAttribute('aria-expanded',String(!section.hidden));
    }
    const name = active?.getAttribute('aria-controls');
    if (name === 'lists') manager.render();
    else if (name === 'collections' || name === 'insights') panels(rows,totals,{chooseCollection,channelLink});
    else if (name) library.open(name);
  }
  for (const tab of tabs) tab.onclick = () => panel(tab.getAttribute('aria-expanded') === 'true' ? null : tab);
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
  // Only request missing metadata for displayed cards, one at a time per page.
  const attempted = new Set();
  let visible = [], enriching = false;
  async function fillDetails() {
    if (enriching) return;
    enriching = true;
    try {
      while (true) {
        const row = visible.find(r => !progress[r.status] && (!r.publishedAt || !r.channels?.length) && !attempted.has(r.job));
        if (!row) return;
        attempted.add(row.job);
        await send('details', { pageUrl: row.videoUrl, job: row.job });
      }
    } finally { enriching = false; }
  }
  function card(row) {
    const node = $('#card').content.firstElementChild.cloneNode(true);
    const find = selector => node.querySelector(selector);
    const busy = Boolean(progress[row.status]);
    for (const a of node.querySelectorAll('a')) a.href = row.videoUrl;
    find('h2 a').textContent = row.title;
    find('.thumbnail-link').setAttribute('aria-label', row.title);
    MVSWatchThumbnail.attach(find('img'), row.videoUrl);
    const badge = find('.duration-badge');
    badge.textContent = MVSReaderCore.formatVideoDuration(row.duration || row.durationFloor);
    if (!row.duration && row.durationFloor) {
      badge.textContent += '+';
      badge.title = 'Last known caption time. Exact runtime unavailable.';
    }
    badge.hidden = !badge.textContent;
    byline(find('.channels'), creators(row));
    showDate(find('.published'), row.publishedAt, 'Published');
    const topic = find('select');
    for (const key of ['', ...topics]) topic.add(new Option(label(key), key));
    topic.value = row.topic;
    topic.disabled = busy;
    topic.onchange = () => change('topic', row, { topic: topic.value });
    const status = find('.progress');
    status.textContent = progress[row.status] || (row.status === 'failed' ? errors[row.error] || errors.api : '');
    if (row.status === 'failed') status.classList.add('failed');
    decision(find('.decision'),row);
    MVSLunaPoints.render(find('.summary-text'),row.videoUrl,row.summary,row.insights?.times);
    extras(find('.extras'),row,comparisons.get(row.id),{change,chooseCollection,lists,pick:manager.pick,keep:library.keep});
    showDate(find('.saved'), row.savedAt, 'Saved');
    const actions = destinations.attach(find('.destination-actions'), row.videoUrl, row);
    actions.update(row.title, true);
    cards.push(actions);
    const retry = find('.retry');
    retry.hidden = busy;
    retry.textContent = row.status === 'failed' ? 'Retry' : 'Regenerate';
    retry.onclick = () => { retry.disabled = true; void change('retry', row); };
    find('.trash').onclick = () => {
      selected = row;
      $('#name').textContent = row.title;
      $('#confirm').returnValue = '';
      $('#confirm').showModal();
    };
    return node;
  }
  function render() {
    const words = query.value.toLowerCase().trim().split(/\s+/);
    const ages = new Map(rows.map(r => [r.id, I.relevance(r)]));
    const selectedList = lists.find(list => list.id === listId);
    const hidden = new Set(lists.filter(list => list.hidden).map(list => list.id));
    $('#list-filter').hidden = !selectedList;
    if (selectedList) $('#list-filter').textContent = selectedList.name + '  ×';
    const inScope = row => selectedList ? row.lists?.includes(listId) : !row.lists?.some(id => hidden.has(id));
    const matching = rows.filter(row => {
      if (categories.value !== '*' && categories.value !== row.topic) return false;
      const channels = creators(row);
      if (creator && !channels.some(c => sameCreator(c, creator))) return false;
      const group = I.collection(row);
      if (collection && group.toLowerCase() !== collection.toLowerCase()) return false;
      const haystack = [row.title, ...channels.flatMap(c => [c.name, c.handle]), group, row.summary, label(row.topic)].join(' ').toLowerCase();
      return words.every(word => haystack.includes(word));
    });
    const scoped = matching.filter(inScope);
    const byAge = key => scoped.filter(row => ages.get(row.id)[key]);
    // Jobs in hidden lists still need a way to be found and retried.
    const jobs = selectedList ? scoped : matching;
    const results = {
      all:scoped, dated:byAge('dated'), soon:byAge('soon'),
      pending:jobs.filter(row => progress[row.status]), failed:jobs.filter(row => row.status === 'failed')
    };
    for (const [key,title] of [['dated','May be dated'],['soon','Watch soon']]) {
      const tab = $('[data-view="' + key + '"]');
      tab.textContent = title + ' ' + results[key].length;
      tab.title = key === 'dated' ? 'Past the estimated relevance window' : 'Worth watching and nearing the end of its window';
    }
    const found = results[view];
    if (view === 'dated' || view === 'soon') found.sort((a,b) => ages.get(a.id).end - ages.get(b.id).end);
    library.scope(found.filter(inScope));
    const reviewable = found.filter(row => !progress[row.status] && (view === 'dated' || row.summary));
    $('#review').hidden = !reviewable.length;
    $('#review').textContent = 'Review ' + reviewable.length + (reviewable.length === 1 ? ' video' : ' videos');
    $('#review').onclick = () => review(reviewable,view === 'dated');
    $('#collection-filter').hidden = !collection;
    if (collection) $('#collection-filter').textContent = collection + '  ×';
    $('#total').textContent = found.length === rows.length ? rows.length : found.length + ' of ' + rows.length;
    $('#creator-filter').hidden = !creator;
    if (creator) $('#creator-filter').textContent = creator.name + '  ×';
    for (const button of document.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed', button.dataset.view === view);
    const pages = Math.ceil(found.length / size);
    page = Math.max(0, Math.min(page, pages - 1));
    for (const actions of cards.splice(0)) actions.destroy();
    visible = found.slice(page * size, (page + 1) * size);
    $('.videos').replaceChildren(...visible.map(card));
    void fillDetails();
    $('#empty').hidden = found.length > 0;
    const empty = {dated:['Nothing to review','Videos appear here once their relevance window has passed.'],soon:['Nothing urgent','Videos worth watching appear here as they approach the end of their window.']}[view];
    const allHidden = view === 'all' && !selectedList && rows.length && !rows.some(inScope);
    $('#empty h2').textContent = allHidden ? 'All videos are in hidden lists' : rows.length ? empty?.[0] || 'No matching videos' : 'What would you like to summarise?';
    $('#empty p').textContent = allHidden ? 'Open a list to see its videos or change its visibility.' : rows.length ? empty?.[1] || 'Try a different category or search.' : 'Paste a YouTube link here or click the sparkle beside the Reader bookmark on a video. You can keep browsing while the summary arrives.';
    $('#start').textContent = allHidden ? 'View lists' : rows.length ? 'Clear filters' : 'Paste a link';
    $('#start').onclick = () => allHidden ? panel($('[aria-controls="lists"]')) : rows.length ? reset() : $('#add').click();
    $('.pagination').hidden = pages <= 1;
    $('#page-label').textContent = 'Page ' + (page + 1) + ' of ' + pages;
    $('#previous').disabled = !page;
    $('#next').disabled = page + 1 >= pages;
  }
  async function load() {
    const ticket = ++revision;
    const result = await send('list');
    if (ticket !== revision) return;
    if (!result.items) { notice.textContent = errors[result.error] || errors.storage; return; }
    rows = result.items;
    library.update(rows,result.takeaways || []);
    lists = result.lists || [];
    if (!lists.some(l => l.id === listId)) listId = null;
    manager.update(rows,lists);
    totals = result.totals || {read:0,saved:0};
    comparisons = I.compare(rows);
    const active = tabs.find(tab => tab.getAttribute('aria-expanded') === 'true');
    if (active && active.getAttribute('aria-controls') !== 'ask') panel(active);
    const current = categories.options.length ? categories.value : '*';
    const used = new Set(rows.map(row => row.topic));
    categories.replaceChildren(new Option('All categories', '*'));
    for (const key of [...topics, '']) if (used.has(key)) categories.add(new Option(label(key), key));
    categories.value = used.has(current) ? current : '*';
    render();
  }
  const filter = () => { page = 0; render(); };
  const reset = () => { query.value = ''; categories.value = '*'; creator = collection = listId = null; view = 'all'; filter(); };
  $('#list-filter').onclick = () => chooseList(null);
  $('#collection-filter').onclick = () => chooseCollection(null);
  $('#creator-filter').onclick = () => { creator = null; filter(); };
  for (const button of document.querySelectorAll('[data-view]')) button.onclick = () => { view = button.dataset.view; filter(); };
  categories.onchange = query.oninput = filter;
  $('#clear').onclick = reset;
  $('#add').onclick = () => { $('#invalid').textContent = ''; $('#new-video').showModal(); };
  $('#cancel').onclick = () => $('#new-video').close();
  $('#url-form').onsubmit = async event => {
    event.preventDefault();
    const pageUrl = MVSReaderCore.canonical($('#url').value.trim());
    const result = await send('add', { pageUrl });
    if (!result.ok) { $('#invalid').textContent = errors[result.error] || errors.storage; return; }
    $('#new-video').close();
    $('#url').value = '';
    notice.textContent = result.exists ? 'Already in Summaries.' : '';
    reset();
    await load();
    const index = rows.findIndex(row => row.videoUrl === pageUrl);
    if (index >= 0) { page = Math.floor(index / size); render(); }
  };
  $('#confirm').onclose = () => { if ($('#confirm').returnValue === 'delete') void change('delete', selected); };
  for (const [id, step] of [['previous', -1], ['next', 1]]) $('#' + id).onclick = () => { page += step; render(); scrollTo(0, 0); };
  chrome.runtime.onMessage.addListener(msg => { if (msg.type === 'luna-changed') void load(); });
  const theme = matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = () => chrome.storage.local.get({ readerPanelTheme: 'system' }, ({ readerPanelTheme }) => {
    document.documentElement.dataset.theme = readerPanelTheme === 'system' ? (theme.matches ? 'dark' : 'light') : readerPanelTheme;
  });
  theme.onchange = applyTheme;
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
  applyTheme();
  void load();
})();
