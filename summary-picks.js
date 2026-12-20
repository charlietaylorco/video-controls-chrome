(() => {
  const I = MVSLunaInsights, timer = MVSWatchTimerCore;
  const {add,button,link} = MVSSummaryViews;
  const clock = seconds => MVSReaderCore.formatVideoDuration(Math.ceil(seconds));
  const $ = id => document.getElementById('pick-' + id);

  function create({send,errors,watch,closeVideoTools}) {
    const form = $('form'), submit = form.querySelector('button'), intent = $('intent');
    const minutes = $('minutes'), speed = $('speed'), extra = $('extra');
    const output = $('results'), hint = $('hint'), navigation = document.createElement('nav');
    navigation.className = 'pick-navigation';
    navigation.setAttribute('aria-label','Suggested videos');
    let rows = [], listId, submitted, busy = false, edited = false;
    for (const rate of I.pickSpeeds) speed.add(new Option(rate + '×',rate));
    speed.value = '2';
    const settings = () => ({minutes:minutes.valueAsNumber,speed:Number(speed.value),extra:Number(extra.value)});

    async function open() {
      preview();
      if (edited) return;
      const prefs = await chrome.storage.local.get([timer.KEY,timer.DEFAULT_KEY,'pickSpeed','pickExtra']).catch(()=>({}));
      if (edited) return;
      const remaining = timer.remaining(timer.normalize(prefs[timer.KEY]),Date.now());
      minutes.value = remaining ? Math.ceil(remaining/60000) : timer.defaultMinutes(prefs[timer.DEFAULT_KEY]);
      if (I.pickSpeeds.includes(prefs.pickSpeed)) speed.value = prefs.pickSpeed;
      if ([0,5,10].includes(prefs.pickExtra)) extra.value = prefs.pickExtra;
      preview();
    }
    function preview() {
      const options = settings(), budget = I.pickBudget(options);
      const known = rows.filter(I.pickable);
      const count = budget && known.filter(row=>row.duration <= budget.maximum).length;
      submit.disabled = busy || !count || !intent.value.trim();
      submit.textContent = busy ? 'Choosing…' : 'Suggest videos';
      if (!budget) hint.textContent = 'Choose between 1 and 360 minutes.';
      else if (!rows.length) hint.textContent = 'No videos in this view. Try clearing your filters or adding a video.';
      else if (rows.every(row=>row.archived)) hint.textContent = 'Archived videos are excluded from suggestions. Restore a video to include it.';
      else if (!known.length) hint.textContent = 'Suggestions need a summary and an exact runtime. Videos marked “Read instead” are skipped.';
      else if (!count) {
        const shortest = known.reduce((min,row)=>Math.min(min,row.duration),Infinity);
        hint.textContent = 'Nothing fits yet. The shortest video needs ' + clock(shortest/Number(speed.value)) + ' at ' + speed.value + '×.';
      } else {
        const limit = options.minutes + options.extra;
        hint.textContent = count + (count === 1 ? ' video fits' : ' videos each fit') +
          ' within ' + limit + ' min at ' + options.speed + '×' +
          (options.extra ? ' including extra time' : '') + '.' +
          (count > I.pickLimit ? ' Suggestions consider up to ' + I.pickLimit + ' of them.' : '');
      }
    }
    function clear() {
      submitted = null;
      navigation.remove();
      output.replaceChildren();
    }
    form.oninput = event => {
      if (event.target !== intent) edited = true;
      clear();
      preview();
    };
    for (const control of [speed,extra]) control.onchange = () => {
      void chrome.storage.local.set({pickSpeed:Number(speed.value),pickExtra:Number(extra.value)}).catch(()=>{});
    };

    function show(pick,selection) {
      const videos = pick.ids.map(id=>selection.sources.find(row=>row.id===id));
      const total = videos.reduce((sum,row)=>sum+row.duration,0) / selection.speed;
      const option = add(output,'section','','pick-option');
      const header = add(option,'h3',clock(total) + ' at ' + selection.speed + '×');
      const over = total - selection.minutes*60;
      add(header,'small',videos.length + (videos.length === 1 ? ' video' : ' videos'));
      if (over > 0) add(header,'small',clock(over) + ' over','overrun');
      add(option,'p',pick.reason);
      const list = add(option,'ol','');
      const links = [];
      function play(index) {
        navigation.remove();
        const details = watch(videos[index]);
        if (!details) return;
        navigation.replaceChildren();
        button(navigation,'↑ Back to suggestions',() => {
          if (document.body.classList.contains('focus-open')) closeVideoTools();
          links[index].focus({preventScroll:true});
          option.scrollIntoView({block:'center'});
        });
        if (index+1 < videos.length) button(navigation,'Next video →',()=>play(index+1)).title = videos[index+1].title;
        details.append(navigation);
      }
      videos.forEach((row,index) => {
        const item = add(list,'li','');
        const info = add(item,'div','');
        link(info,row.title,row.videoUrl);
        const byline = [I.promotionLabel(row.insights?.promotion),row.author,
          clock(row.duration) + ' at 1×',I.relevance(row).dated && 'May be dated'].filter(Boolean);
        add(info,'small',byline.join(' · '));
        const playHere = button(item,'Watch here',()=>play(index));
        playHere.setAttribute('aria-label','Watch here · ' + row.title);
        links.push(playHere);
      });
    }
    form.onsubmit = async event => {
      event.preventDefault();
      const options = settings(), budget = I.pickBudget(options), request = intent.value.trim();
      if (busy || !request || !budget) return;
      const sources = I.pickSources(rows,request,budget);
      if (!sources.length) return;
      edited = true;
      clear();
      const selection = submitted = {sources,...options};
      busy = true;
      preview();
      output.setAttribute('aria-busy','true');
      const result = await send('picks',{intent:request,...options,listId,sources:sources.map(({id,job})=>({id,job}))});
      busy = false;
      output.removeAttribute('aria-busy');
      preview();
      if (selection !== submitted) return;
      if (result.error) {
        const messages = {api:'Sol couldn’t suggest videos. Try again.',access:'Your API project can’t use GPT-6.2 Sol.',
          changed:'These videos have changed. Try again.',invalid:'Check your request and time settings.'};
        add(output,'p',messages[result.error] || errors[result.error] || errors.storage,'failed');
      } else if (!result.picks?.length) {
        add(output,'p','No close matches. Try a different mood, more time or fewer filters.');
      } else for (const pick of result.picks) show(pick,selection);
    };
    return {open,leave:()=>navigation.remove(),scope(items,id) {
      rows = items;
      if (submitted) {
        const current = new Map(items.map(row=>[row.id,row]));
        if (id !== listId || submitted.sources.some(row=>{
          const now = current.get(row.id);
          return !I.pickable(now) || now.job !== row.job || now.duration !== row.duration ||
            now.topic !== row.topic || now.summary !== row.summary;
        })) clear();
      }
      listId = id;
      if (!document.getElementById('picks').hidden) preview();
    }};
  }
  globalThis.MVSSummaryPicks = {create};
})();
