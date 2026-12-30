// Insights and the queue share the same local, reverse-chronological history.
globalThis.MVSSummaryHistory = function createHistory({send,playQueue,find,play}) {
  const {calculate,dateKey,midnight,range,duration} = MVSHistoryCore;
  const dialog = document.querySelector('#insights'), $ = selector=>dialog.querySelector(selector);
  const report = $('#watch-summary'), list = $('#history-list'), filters = $('.history-filters');
  const [search,source,category,from,to] = filters.querySelectorAll('input,select');
  const message = $('#history-message'), retention = $('#history-days'), pause = $('#history-pause');
  const shortDate = time=>new Date(time).toLocaleDateString(undefined,{month:'short',day:'numeric'});
  const fullDate = time=>new Date(time).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',year:'numeric'});
  const clock = time=>new Date(time).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
  const percent = value=>Math.round(100*value)+'%';
  const label = value=>value ? value[0].toUpperCase()+value.slice(1) : 'Uncategorised';
  function add(parent,tag,text,style) {
    const el = document.createElement(tag);
    if (style) el.className = style;
    if (text !== undefined) el.textContent = text;
    parent.append(el);
    return el;
  }
  function button(parent,text,handler,style) {
    const b = add(parent,'button',text,style);
    b.onclick = handler;
    return b;
  }
  let view, data, ticket = 0, period = 7, more = 50, mode = 'Channels', heat = false, drill;
  const visits = ()=>data.visits;
  function reset() {
    search.value = source.value = category.value = from.value = to.value = '';
    drill = null;
    more = 50;
  }
  function options(select,values,all) {
    const value = select.value;
    select.replaceChildren(new Option(all,''));
    for (const key of [...new Set(values)].sort()) select.add(new Option(key,key));
    select.value = value;
    if (select.selectedIndex < 0) select.selectedIndex = 0;
  }
  async function refresh(action='list',params={}) {
    const request = ++ticket;
    message.textContent = '';
    $('#history-settings').inert = true;
    const result = await send('history',{action,...params});
    if (request !== ticket) return;
    $('#history-settings').inert = false;
    if (!result.ok) {
      message.textContent = 'Couldn’t access watch history. Please try again.';
      if (data) retention.value = data.days;
      return;
    }
    data = result;
    options(source,visits().map(v=>v.source),'All sources');
    options(category,visits().map(v=>label(v.category)),'All categories');
    retention.value = data.days;
    pause.textContent = data.paused ? 'Resume recording' : 'Pause recording';
    $('#history-clear').disabled = !visits().length;
    draw();
  }
  function switchView(next) {
    view = next;
    dialog.scrollTop = 0;
    draw();
  }
  function draw() {
    const history = view === 'history' || view === 'recent';
    $('#insights-heading').textContent = history ? 'Watch history' : 'Insights';
    for (const tab of dialog.querySelectorAll('nav button'))
      tab.ariaPressed = String(tab.value === (history ? 'history' : view));
    $('#insight-data').hidden = view !== 'library';
    $('#watch-report').hidden = view === 'library';
    report.hidden = history;
    $('#history-view').hidden = !history;
    filters.hidden = view === 'recent';
    if (!data || view === 'library') return;
    if (history) historyList();
    else overview();
  }
  function explore(start,end,match) {
    reset();
    from.value = dateKey(start);
    to.value = dateKey(midnight(end,-1));
    drill = match;
    switchView('history');
  }
  function metric(parent,name,value,detail) {
    const item = add(parent,'div');
    add(item,'span',name);
    add(item,'strong',value);
    add(item,'small',detail);
  }
  function overview() {
    report.replaceChildren();
    const bounds = range(visits(),period), {start,end} = bounds;
    const stats = calculate(visits(),bounds), n = stats.sessions.length;
    const bar = add(report,'div',undefined,'history-line');
    add(bar,'strong',shortDate(start)+' – '+shortDate(midnight(end,-1)));
    const picker = add(bar,'div',undefined,'history-options');
    for (const [days,text] of [[7,'7 days'],[30,'30 days'],[90,'90 days'],[365,'Year'],[0,'All time']])
      button(picker,text,()=>{period = days;overview();}).ariaPressed = String(period===days);
    if (data.paused) add(report,'p','Recording is paused. Resume in History settings.');
    if (!n) {
      add(report,'h3',visits().length ? 'No playback in this period' : 'Your watch time starts here');
      add(report,'p','Play a saved video to see your time here. Earlier plays can’t be reconstructed.');
      return;
    }
    const total = stats.watch, average = total/stats.calendar.length;
    const headline = add(report,'div',undefined,'history-headline');
    const summary = add(headline,'div');
    add(summary,'span','Time watching');
    add(summary,'strong',duration(total));
    const comparison = add(headline,'div');
    const shifts = total/28800;
    add(comparison,'strong',shifts>=1 ? shifts.toFixed(1)+' eight-hour workdays' :
      total>=300 ? percent(shifts)+' of an eight-hour workday' : 'Under 1% of an eight-hour workday');
    const earliest = midnight(visits().at(-1).start);
    if (stats.calendar.length>=7 && earliest<=start)
      add(comparison,'div','At this pace, '+(average*365/86400).toFixed(1)+' full days a year.');
    const prior = period && earliest<=midnight(start,-period) && calculate(visits(),{start:midnight(start,-period),end:start}).watch;
    add(comparison,'span',prior ? duration(Math.abs(total-prior))+(total>=prior ? ' more' : ' less')+' than the previous '+period+' days' :
      stats.days.size+' active '+(stats.days.size===1 ? 'day' : 'days')+' · '+n+' '+(n===1 ? 'session' : 'sessions'));
    const peak = stats.calendar.reduce((a,b)=>a.value>=b.value ? a : b);
    const metrics = add(report,'div',undefined,'history-metrics');
    metric(metrics,'Daily average',duration(average),'Across '+stats.calendar.length+' calendar days');
    metric(metrics,'Busiest day',duration(peak.value),fullDate(peak.time));
    metric(metrics,'Videos',stats.videos.size,n+' '+(n===1?'session':'sessions'));
    metric(metrics,'Reached the end',percent(stats.finished/n),stats.finished+' of '+n+' sessions');
    chart(stats);
    const bottom = add(report,'div',undefined,'history-line');
    add(bottom,'h3','Where the time went');
    button(bottom,'View '+n+' sessions',()=>explore(start,end),'minor');
    breakdown(stats,bounds);
    const detail = add(report,'details',undefined,'history-depth');
    add(detail,'summary','Playback speed and time of day');
    const speed = add(detail,'div',undefined,'history-metrics');
    metric(speed,'Content played',duration(stats.media),'Including repeated sections');
    metric(speed,'Average speed',(stats.media/stats.played).toFixed(2)+'×','Weighted by play time');
    metric(speed,stats.media>=stats.played ? 'Time saved' : 'Extra time',duration(Math.abs(stats.media-stats.played)),'Compared with 1×');
    metric(speed,'Overlapping time',duration(stats.played-stats.watch),'Excluded from your total');
    const busiest = stats.hours.indexOf(Math.max(...stats.hours));
    add(detail,'h3','Viewing by hour');
    add(detail,'p','Busiest hour · '+busiest+':00 to '+(busiest+1)+':00 · '+duration(stats.hours[busiest]));
    const hours = add(detail,'div',undefined,'history-hours');
    stats.hours.forEach((value,i)=>{
      const cell = add(hours,'span');
      cell.style.height = 3+value/stats.hours[busiest]*76+'px';
      cell.title = cell.ariaLabel = i+':00 · '+duration(value);
    });
    const ticks = add(detail,'div',undefined,'history-line');
    for (const hour of ['00','06','12','18','24']) add(ticks,'small',hour);
    const note = add(report,'details',undefined,'history-depth');
    add(note,'summary','How your time is counted');
    add(note,'p','Playback of saved videos '+(globalThis.Watchlater?'in your library':'in this browser')+', including background playback. Pauses, buffering, ads and skipped sections are excluded. Simultaneous players count once in the total and individually in breakdowns. Times are estimates, updated at checkpoints and on pause.');
    add(note,'p','A replay starts another session. A pause of up to 30 minutes in the same player stays in one session. Reaching the end means the player finished, even if you skipped ahead. The date range includes today and days with no recorded plays.');
    add(note,'p','The annual equivalent multiplies the daily average by 365. It appears after at least a week of history covering the selected range. Earliest retained session · '+fullDate(visits().at(-1).start));
  }
  function chart(stats) {
    const top = add(report,'div',undefined,'history-line');
    add(top,'h3','Daily activity');
    const long = stats.calendar.length>90;
    if (!long && stats.calendar.length>7) button(top,heat ? 'Bar chart' : 'Calendar',()=>{heat=!heat;overview();},'minor');
    const calendar = heat && stats.calendar.length>7 || long;
    const max = Math.max(...stats.days.values());
    const viewport = add(report,'div',undefined,'history-viewport');
    const cells = add(viewport,'div',undefined,calendar ? 'history-calendar' : 'history-bars');
    if (calendar) {
      const offset = (new Date(stats.calendar[0].time).getDay()+6)%7;
      cells.style.setProperty('--weeks',Math.ceil((stats.calendar.length+offset)/7));
      for (let i=0;i<offset;i++) add(cells,'span');
    }
    const readout = add(report,'div',undefined,'history-line history-axis');
    add(readout,'span',shortDate(stats.calendar[0].time));
    const tip = add(readout,'span','Select a day to see sessions');
    add(readout,'span',shortDate(stats.calendar.at(-1).time));
    for (const {time,value} of stats.calendar) {
      const cell = button(cells,'',()=>explore(time,midnight(time,1)));
      const title = fullDate(time)+' · '+duration(value);
      cell.title = cell.ariaLabel = title;
      cell.onfocus = cell.onpointerenter = ()=>{tip.textContent=title;};
      cell.disabled = !value;
      const intensity = value/max;
      if (calendar) cell.style.setProperty('--level',Math.ceil(intensity*4)*25+'%');
      else {
        const bar = add(cell,'span');
        bar.style.height = Math.max(3,intensity*100)+'%';
        if (stats.calendar.length<=7) {
          cell.classList.add('weekday');
          if (value===max) cell.classList.add('peak');
          add(cell,'small',duration(value));
          add(cell,'b',new Date(time).toLocaleDateString(undefined,{weekday:'short'}));
        }
      }
    }
    viewport.scrollLeft = viewport.scrollWidth;
  }
  function breakdown(stats,{start,end}) {
    const byVideo = new Map(), counts = new Map();
    for (const {visit} of stats.sessions) {
      byVideo.set(visit.id,visit.title);
      counts.set(visit.id,(counts.get(visit.id)||0)+1);
    }
    const groups = {
      Channels:[stats.channels,v=>v.channel || 'Unknown channel'],
      Categories:[stats.categories,v=>v.category || 'Uncategorised'],
      Sources:[stats.sources,v=>v.source],
      Videos:[stats.videos,v=>v.id],
      Replays:[new Map([...counts].filter(([,n])=>n>1).map(([id,n])=>[id,n-1])),v=>v.id],
      Speed:[stats.rates,(v,key)=>v.parts.some(p=>p.rate===key && p.end>start && p.start<end)]
    };
    const buttons = add(report,'div',undefined,'history-options');
    const rows = add(report,'div',undefined,'history-ranks');
    function show(limit=5) {
      buttons.replaceChildren();
      rows.replaceChildren();
      for (const key of Object.keys(groups))
        button(buttons,key,()=>{mode=key;show();}).ariaPressed = String(key===mode);
      const [map,read] = groups[mode], ranked = [...map].sort((a,b)=>b[1]-a[1]);
      if (!ranked.length) add(rows,'p','No repeat sessions in this period.');
      for (const [key,value] of ranked.slice(0,limit)) {
        const speed = mode==='Speed';
        const name = speed ? key+'×' : byVideo.get(key) || label(key);
        const row = button(rows,'',()=>explore(start,end,{name,test:v=>speed ? read(v,key) : read(v)===key}));
        add(row,'span',name);
        const track = add(row,'i');
        add(track,'b').style.width = 100*value/ranked[0][1]+'%';
        add(row,'strong',mode==='Replays' ? value+' repeat'+(value===1?'':'s') : duration(value));
      }
      if (ranked.length>limit) button(rows,'Show more',()=>show(limit+20),'minor');
    }
    show();
  }
  function historyList() {
    list.replaceChildren();
    if (data.paused) add(list,'p','Recording is paused.');
    const recent = view === 'recent';
    const words = search.value.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const start = from.value ? new Date(from.value+'T00:00').getTime() : 0;
    const end = to.value ? midnight(new Date(to.value+'T00:00'),1) : Infinity;
    const filtered = recent ? visits().slice(0,20) : visits().filter(v=>
      (!source.value || source.value===v.source) && (!category.value || category.value===label(v.category)) &&
      (!drill || drill.test(v)) && v.parts.some(p=>p.start<end && p.end>start) &&
      words.every(word=>(v.title+' '+v.channel).toLocaleLowerCase().includes(word)));
    const top = add(list,'div',undefined,'history-line');
    if (drill) button(top,drill.name+' ×',()=>{drill=null;historyList();});
    add(top,'span',recent ? 'Recently played' : filtered.length+' '+(filtered.length===1 ? 'session' : 'sessions'));
    if (recent) button(top,'View all history',()=>switchView('history'),'minor');
    else if (filtered.length) {
      const bounds = range(filtered,0);
      const stats = calculate(filtered,{start:Math.max(start,bounds.start),end:Math.min(end,bounds.end)});
      add(top,'strong',duration(stats.watch)+' watched · '+duration(stats.media)+' of content');
    }
    if (!filtered.length) add(list,'p',visits().length ? 'No sessions match these filters.' : 'Play a saved video to start your history.');
    let previous;
    for (const visit of filtered.slice(0,more)) {
      const day = midnight(visit.start);
      if (day!==previous) {
        const today = midnight(Date.now());
        add(list,'h3',day===today ? 'Today' : day===midnight(today,-1) ? 'Yesterday' : fullDate(day));
        previous = day;
      }
      const row = find(visit.id);
      const saved = row && row.savedAt===visit.savedAt;
      const entry = add(list,'details',undefined,'history-entry');
      const header = add(entry,'summary');
      add(header,'time',clock(visit.start));
      const name = add(header,'span');
      add(name,'strong',visit.title);
      add(name,'small',[visit.channel,visit.source,visit.finished ? 'Finished' : '',saved ? row.archived ? 'Archived' : '' : 'Deleted'].filter(Boolean).join(' · '));
      const seconds = visit.parts.reduce((n,p)=>n+(p.end-p.start)/1000,0);
      add(header,'b',duration(seconds));
      entry.ontoggle = ()=>{
        if (!entry.open || entry.childElementCount>1) return;
        const detail = add(entry,'div',undefined,'history-entry-body');
        const actions = add(detail,'div',undefined,'history-controls');
        if (saved) {
          button(actions,row.resumeSeconds ? 'Resume' : 'Open video',()=>{
            const current = find(visit.id);
            if (current?.savedAt!==visit.savedAt) return refresh();
            dialog.close();
            play(current);
          },'primary');
          const queued = playQueue.queued(row.id);
          button(actions,queued ? 'Queued' : 'Add to queue',event=>{
            const current = find(visit.id);
            if (current?.savedAt!==visit.savedAt) return refresh();
            playQueue.enqueue(current);
            event.currentTarget.disabled = true;
            event.currentTarget.textContent = 'Queued';
          }).disabled = queued;
        }
        button(actions,'Remove from history',()=>{
          if (confirm('Remove this session from history and viewing totals?')) void refresh('remove',{session:visit.session});
        },'minor');
        const content = visit.parts.reduce((n,p)=>n+p.to-p.from,0);
        add(detail,'p',[label(visit.category),duration(content)+' of content',(content/seconds).toFixed(2)+'× average speed',
          visit.duration ? duration(visit.duration)+' video' : ''].filter(Boolean).join(' · '));
        const columnNames = add(detail,'div',undefined,'history-part');
        for (const title of ['Start','Playhead','Speed','Watched']) add(columnNames,'small',title);
        for (const part of visit.parts) {
          const line = add(detail,'div',undefined,'history-part');
          add(line,'span',clock(part.start));
          add(line,'span',MVSLunaPoints.timestamp(Math.floor(part.from))+' → '+MVSLunaPoints.timestamp(Math.floor(part.to)));
          add(line,'span',part.rate+'×');
          add(line,'span',duration((part.end-part.start)/1000));
        }
      };
    }
    if (filtered.length>more) button(list,'Show more sessions',()=>{more+=50;historyList();},'minor');
  }
  for (const tab of dialog.querySelectorAll('nav button')) tab.onclick = ()=>{
    if (tab.value==='history') reset();
    switchView(tab.value);
  };
  filters.oninput = ()=>{more=50;if (data) historyList();};
  $('#history-reset').onclick = ()=>{reset();if (data) historyList();};
  pause.onclick = ()=>{if (data) void refresh('pause',{paused:!data.paused});};
  retention.onchange = ()=>{
    const days = Number(retention.value);
    if (days && (!data.days || days<data.days) && !confirm('Delete history older than '+days+' days and stop keeping older sessions?')) {
      retention.value = data.days;
      return;
    }
    void refresh('retention',{days});
  };
  $('#history-clear').onclick = ()=>{
    if (confirm('Clear all watch history and viewing totals? Saved videos and resume positions will stay.')) {
      reset();
      void refresh('clear');
    }
  };
  return {open(next) {
    reset();
    data = null;
    $('#history-settings').open = false;
    report.replaceChildren();
    list.replaceChildren();
    switchView(next);
    void refresh();
  }};
};
