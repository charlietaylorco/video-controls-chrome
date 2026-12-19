(() => {
  const $ = selector => document.querySelector(selector);
  const {add,button,link} = MVSSummaryViews;
  const {timestamp} = MVSLunaPoints;
  const I = MVSLunaInsights;

  function origin(parent, {videoUrl,title,author,seconds}) {
    const timed = Number.isInteger(seconds);
    const label = [title,author,timed && timestamp(seconds)].filter(Boolean).join(' · ');
    link(parent,label,videoUrl + (timed ? '&t=' + seconds + 's' : '')).className = 'origin';
  }

  function create({send,feedback,errors}) {
    let all = [], filtered = [], ideas = [];
    const ask = MVSSummaryAsk.create({send,errors,origin,keep});

    const dialog = $('#keep'), input = $('#idea-text'), save = $('#keep .primary');
    const limit = 'Shorten this idea to ' + input.maxLength + ' characters.';
    input.oninput = () => { $('#idea-error').textContent = input.value.length > input.maxLength ? limit : ''; };
    $('#cancel-idea').onclick = () => dialog.close();
    function keep(row, initial = {point:-1,text:''}, saved) {
      const choices = $('#suggestions'), points = I.points(row.summary);
      choices.replaceChildren();
      let point;
      function select(index,text) {
        point = index;
        input.value = text.replace(/\*\*/g,'');
        input.oninput();
        $('#idea-origin').replaceChildren();
        origin($('#idea-origin'),{...row,seconds:row.insights?.times?.[point]});
        input.focus();
      }
      const offer = (parent,{point,text}) => {
        const b = button(parent,text.replace(/\*\*/g,''),() => select(point,text),'suggestion');
        b.type = 'button';
      };
      const actions = row.insights?.actions || [];
      for (const action of actions) offer(choices,action);
      if (points.length) {
        const details = add(choices,'details','');
        add(details,'summary','Choose a summary point');
        details.open = !actions.length;
        points.forEach((text,point) => offer(details,{text,point}));
      }
      if (points.length || actions.length) button(choices,'Write my own',() => select(-1,'')).type = 'button';
      select(initial.point,initial.text);
      dialog.showModal();
      $('#keep form').onsubmit = async event => {
        event.preventDefault();
        if (!input.value.trim()) { $('#idea-error').textContent = 'Write an idea or choose a point.'; return; }
        if (input.value.length > input.maxLength) { $('#idea-error').textContent = limit; return; }
        save.disabled = true;
        const result = await send('takeaway',{action:'save',videoId:row.id,job:row.job,point,text:input.value});
        save.disabled = false;
        if (!result.ok) { $('#idea-error').textContent = errors[result.error] || errors.storage; return; }
        dialog.close();
        if (saved) saved();
        else feedback.show(result.exists ? 'Already in Takeaways.' : 'Saved to Takeaways.');
      };
    }

    async function modify(id, fields) {
      const result = await send('takeaway',{id,...fields});
      if (!result.ok) {
        feedback.show('Couldn’t update that takeaway. Check the latest entry.',true);
        renderIdeas();
      }
    }
    function renderIdeas() {
      const parent = $('#ideas'), query = $('#find-idea').value.trim().toLowerCase();
      parent.replaceChildren();
      for (const idea of ideas) {
        if (![idea.text,idea.title,idea.author].join(' ').toLowerCase().includes(query)) continue;
        const item = add(parent,'div','','library-item');
        const check = add(item,'input','');
        check.type = 'checkbox';
        check.checked = idea.done;
        check.setAttribute('aria-label','Complete · ' + idea.text);
        check.onchange = () => modify(idea.id,{action:'done',done:check.checked});
        const body = add(item,'div','');
        add(body,'span',idea.text);
        origin(body,idea);
        button(item,'Delete',() => {
          if (confirm('Delete this takeaway?\n\n' + idea.text)) void modify(idea.id,{action:'delete'});
        });
      }
      if (!parent.children.length) add(parent,'p',query ? 'No matching takeaways.' : 'No takeaways saved yet.');
    }
    $('#find-idea').oninput = renderIdeas;

    const feedKeys = {ytLists:[],ytListsFeedCache:{},ytListsArchived:{},ytListsHideShorts:true,ytListsDurationCache:{}};
    let group = '', uploadRequest = 0;
    const pickChannels = MVSSummaryChannels.create({feedback,errors,added(id) { group = id; void uploads(); }});
    $('#choose-channels').onclick = () => pickChannels(filtered,group);
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area === 'local' && !$('#uploads').hidden && Object.keys(changes).some(key => Object.hasOwn(feedKeys,key))) {
        void uploads();
      }
    });
    async function uploads() {
      const request = ++uploadRequest;
      const parent = $('#upload-results');
      const cache = await chrome.storage.local.get(feedKeys).catch(() => null);
      if (request !== uploadRequest) return;
      const groups = $('#upload-groups');
      groups.replaceChildren();
      $('#upload-note').hidden = true;
      if (!Array.isArray(cache?.ytLists)) { parent.textContent = errors.storage; return; }
      const lists = cache.ytLists.filter(l => Array.isArray(l?.channels));
      if (lists.length < 2 || !lists.some(l => l.id === group)) group = '';
      if (lists.length > 1) {
        const select = add(add(groups,'div','','select-wrap'),'select','');
        select.setAttribute('aria-label','YT Lists group');
        select.add(new Option('All channels',''));
        for (const list of lists) select.add(new Option(list.name,list.id));
        select.value = group;
        select.onchange = () => { group = select.value; void uploads(); };
      }
      const seen = new Set(all.map(row => row.id)), videos = [], channels = new Set();
      let cached = false;
      for (const list of lists) {
        if (group && list.id !== group) continue;
        for (const channel of list.channels) {
          if (!channel?.id || channels.has(channel.id)) continue;
          channels.add(channel.id);
          const items = cache.ytListsFeedCache?.[channel.id]?.items;
          if (!Array.isArray(items) || !items.length) continue;
          cached = true;
          for (const video of items) {
            const id = video?.videoId, info = cache.ytListsDurationCache?.[id];
            if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id) || seen.has(id) || Object.hasOwn(cache.ytListsArchived || {},id) ||
                video.isLive || info?.isLive || video.isShort && cache.ytListsHideShorts) continue;
            seen.add(id);
            const durationSeconds = MVSReaderCore.durationSeconds(info?.isLive === false ? info.seconds :
              video.isLive === false ? video.durationSeconds : null);
            videos.push({pageUrl:'https://www.youtube.com/watch?v=' + id,title:video.title || id,
              author:video.channelTitle || channel.name,durationSeconds,
              published:Date.parse(video.published) || 0});
          }
        }
      }
      parent.replaceChildren();
      if (!videos.length) {
        const message = !channels.size ? 'No channels here yet. Add channels from your summaries or use Add to list on a YouTube channel page.' :
          !cached ? 'No cached uploads for these channels yet. Open YT Lists to refresh the feed.' :
          'No new uploads here. Open YT Lists to check for more.';
        add(parent,'p',message);
        return;
      }
      $('#upload-note').hidden = false;
      for (const {published,...video} of videos.sort((a,b) => b.published-a.published).slice(0,30)) {
        const item = add(parent,'div','','library-item'), body = add(item,'div','');
        link(body,video.title,video.pageUrl);
        const duration = MVSReaderCore.formatVideoDuration(video.durationSeconds);
        add(body,'small',[video.author,published && new Date(published).toLocaleDateString(),duration].filter(Boolean).join(' · '));
        const start = button(item,'Summarise',async () => {
          start.disabled = true;
          const result = await send('add',video);
          start.disabled = Boolean(result.ok);
          feedback.show(result.ok ? (result.exists ? 'Already saved.' : 'Queued for summarising.') : errors[result.error] || errors.storage,!result.ok);
        },'');
      }
    }
    return {
      keep,
      update(rows,items) { all = rows; ideas = items; },
      scope(rows) { filtered = rows; if (!$('#ask').hidden) ask(all,filtered); },
      open(name) {
        if (name === 'uploads') void uploads();
        if (name === 'takeaways') renderIdeas();
        if (name === 'ask') ask(all,filtered);
      }
    };
  }
  globalThis.MVSSummaryLibrary = {create};
})();
