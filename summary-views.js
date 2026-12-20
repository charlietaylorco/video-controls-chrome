(() => {
  const I = MVSLunaInsights, P = MVSLunaPoints;
  function add(parent, tag, text, cls) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    el.textContent = text;
    parent.append(el);
    return el;
  }
  function button(parent, text, click, cls = 'minor') {
    const el = add(parent,'button',text,cls);
    el.onclick = click;
    return el;
  }
  function duration(seconds) {
    const mins = Math.round(seconds / 60);
    return mins >= 60 ? Math.floor(mins/60) + 'h ' + mins%60 + 'm' : seconds && !mins ? '<1m' : mins + 'm';
  }
  function link(parent, text, href) {
    const a = add(parent,'a',text);
    a.target = '_blank'; a.rel = 'noreferrer'; a.href = href;
    return a;
  }
  function videoMedia(parent, row) {
    const media = document.getElementById('video-media').content.firstElementChild.cloneNode(true);
    const thumb = media.querySelector('.thumbnail-link'), badge = media.querySelector('.duration-badge');
    thumb.href = row.videoUrl;
    thumb.setAttribute('aria-label', row.title);
    parent.prepend(media);
    const thumbnail = MVSWatchThumbnail.attach(thumb.querySelector('img'), row.videoUrl, {
      onUnavailable: () => { thumb.dataset.thumbnailUnavailable = 'true'; }
    });
    function update(item) {
      badge.textContent = MVSReaderCore.formatVideoDuration(item.duration || item.durationFloor);
      badge.title = '';
      if (!item.duration && item.durationFloor) {
        badge.textContent += '+';
        badge.title = 'Last known caption time. Exact runtime unavailable.';
      }
      badge.hidden = thumb.hidden || !badge.textContent;
    }
    update(row);
    return {update, destroy:thumbnail.destroy};
  }
  const shortDate = date => date.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
  function decision(parent, row) {
    const info = row.insights, age = I.relevance(row);
    if (age.days) {
      const line = add(parent,'div','',age.dated ? 'dated' : 'timely');
      const label = age.dated ? 'May be dated' : age.soon ? 'Watch soon' : 'Time-sensitive';
      add(line,'strong',label);
      const until = age.dated ? ' · Review from ' : ' · Best before ';
      line.append(until + shortDate(age.end) + (age.source === 'saving' ? ' (from save date)' : ''));
      if (age.reason) add(line,'div',age.reason);
    }
    if (!info || !info.why) return;
    const line = add(parent,'div','','verdict');
    add(line,'strong',P.verdict[info.watch] || 'Worth watching?');
    if (info.watch === 'highlights' && Number.isInteger(info.highlight))
      link(line,' ' + P.timestamp(info.highlight),row.videoUrl + '&t=' + info.highlight + 's');
    line.append(' · ' + info.why);
  }
  const windows = ['Evergreen','1 week','2 weeks','3 weeks','30 days','90 days'];
  function extras(parent, row, matches, {change, chooseCollection, lists, pick, keep}) {
    const busy = !['ready','failed','saved'].includes(row.status);
    if (matches?.length) {
      const section = add(parent.querySelector('.video-copy'),'details','','compare');
      parent.querySelector('.summary-footer').before(section);
      add(section,'summary','What’s new?');
      for (const {other,text} of matches) {
        add(section,'p',text);
        link(section,'Compared with ' + other.title,other.videoUrl);
      }
    }
    const group = parent.querySelector('.organize-scroll');
    const names = lists.filter(list => row.lists?.includes(list.id)).map(list => list.name);
    const choose = button(group,names.length ? names.join(' · ') : 'Lists',event => {
      event.preventDefault();
      pick(row,choose);
    },'list-picker');
    choose.popoverTargetElement = document.getElementById('membership');
    choose.setAttribute('aria-haspopup','dialog');
    choose.setAttribute('aria-expanded','false');
    choose.title = names.length ? 'Edit lists · ' + names.join(', ') : 'Save to lists';
    choose.setAttribute('aria-label','Edit lists for ' + row.title);
    const name = row.summary && I.collection(row);
    if (name) button(group,name,() => chooseCollection(name),'collection').title = name;
    const actions = parent.querySelector('.video-actions');
    const more = add(actions,'button','•••','menu-trigger more-tools');
    more.title = 'More actions';
    more.setAttribute('aria-label','More actions for ' + row.title);
    const menu = add(actions,'div','','flyout card-tools');
    menu.popover = 'auto';
    more.popoverTargetElement = menu;
    const watched = button(menu,'',()=>{
      menu.hidePopover();
      void change('watched',row,{value:I.playback(row)!=='watched'});
    });
    const syncPlayback = ()=>{ watched.textContent = I.playback(row)==='watched' ? 'Mark as unwatched' : 'Mark as watched'; };
    syncPlayback();
    menu.addEventListener('beforetoggle',syncPlayback);
    if (I.kept(row)) button(menu,'Return to review',()=>{
      menu.hidePopover();
      void change('reviewed',row,{value:false});
    }).disabled = busy;
    if (!row.summary) return;
    button(menu,'Keep idea',() => {
      menu.hidePopover();
      keep(row);
    }).disabled = busy;
    const estimated = I.savings(row);
    const toggle = button(menu,'Read instead',() => change('read-instead',row,{value:!row.readInstead}));
    toggle.setAttribute('aria-pressed',String(Boolean(row.readInstead)));
    toggle.title = row.readInstead ? 'Undo read instead' : 'I read this summary instead of watching' + (estimated ? ' · Save about ' + duration(estimated) : '');
    toggle.disabled = busy;
    const rate = add(menu,'div','','rate');
    for (const value of ['useful','familiar']) {
      const b = button(rate,value === 'useful' ? 'Useful' : 'Already knew this',() =>
        change('rating',row,{rating:row.rating === value ? '' : value}));
      b.setAttribute('aria-pressed',String(row.rating === value));
      b.disabled = busy;
    }
    const windowLabel = add(menu,'label','Relevance','relevance');
    const wrap = add(windowLabel,'span','','select-wrap lifetime');
    const select = add(wrap,'select','');
    select.setAttribute('aria-label','Relevance window for ' + row.title);
    select.title = 'How long is this video relevant from publication?';
    select.add(new Option(row.insights?.days ? 'Auto · ' + windows[I.windows.indexOf(row.insights.days)] : 'Auto · No limit',''));
    I.windows.forEach((days,i) => select.add(new Option(windows[i],String(days))));
    select.value = row.windowDays ?? '';
    select.onchange = () => change('window',row,{days:select.value === '' ? null : Number(select.value)});
    select.disabled = busy;
    if (!row.insights && row.status === 'ready') {
      const analyse = button(menu,'Add insights',() => {
        analyse.disabled = true;
        void change('analyse',row);
      });
      analyse.title = 'Read the captions again and run one paid Luna analysis. Keep the original summary.';
    }
  }

  function showCollections(rows,chooseCollection) {
    const stats = I.stats(rows);
    const groups = document.querySelector('#collections .groups');
    groups.replaceChildren();
    if (!stats.collections.length) add(groups,'p','Collections appear as Luna finds subjects in your summaries.');
    for (const {name,count} of stats.collections) {
      const chip = button(groups,name,() => chooseCollection(name),'collection');
      add(chip,'span',String(count));
    }
  }

  function showInsights(rows,totals,channelLink) {
    const stats = I.stats(rows);
    const insights = document.querySelector('#insight-data');
    insights.replaceChildren();
    const metrics = add(insights,'div','','metrics');
    const metric = (value,label) => {
      const block = add(metrics,'div','');
      add(block,'strong',value);
      add(block,'span',label);
    };
    metric(duration(stats.saved + totals.saved),'Estimated time saved');
    metric(String(stats.read + totals.read),'Read instead');
    metric(duration(stats.total),'Video time in library');
    metric(duration(stats.potential),'Potential extra savings');
    add(insights,'p','Time saved excludes reading time at 220 words per minute.');
    add(insights,'h2','Channel insights');
    if (!stats.channels.length) { add(insights,'p','Summarise a video to see channel activity.'); return; }
    const wrap = add(insights,'div','','channel-table');
    const table = add(wrap,'table',''), head = add(table,'thead',''), labels = add(head,'tr','');
    for (const label of ['Channel','Saves','Runtime','Useful','Already knew']) add(labels,'th',label);
    const body = add(table,'tbody','');
    for (const entry of stats.channels) {
      const tr = add(body,'tr','');
      add(tr,'td','').append(channelLink(entry.channel));
      for (const value of [entry.count,duration(entry.seconds),entry.useful || '—',entry.familiar || '—']) add(tr,'td',value);
    }
    add(insights,'p','Collaborations count once per creator.');
  }
  globalThis.MVSSummaryViews = {decision,extras,showCollections,showInsights,add,button,link,videoMedia};
})();
