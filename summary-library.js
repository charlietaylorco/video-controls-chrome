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
    let all = [], filtered = [], ideas = [], sources = [], busy = false;
    const question = $('#question'), whole = $('#whole-library'), submit = $('#ask-form button');
    const output = $('#answer');
    let selection = '';
    function preview() {
      const next = I.rank(whole.checked ? all : filtered,question.value);
      const key = JSON.stringify([question.value,whole.checked,next.map(row => [row.id,row.job])]);
      if (key !== selection) output.replaceChildren();
      selection = key;
      sources = next;
      submit.disabled = busy || !sources.length || !question.value.trim();
      $('#sources summary').textContent = sources.length
        ? sources.length + (sources.length === 1 ? ' summary selected' : ' summaries selected')
        : 'No summaries in this view';
      const list = $('#sources ol');
      list.replaceChildren();
      for (const row of sources) add(list,'li',row.title + (row.author ? ' · ' + row.author : ''));
    }
    question.oninput = whole.onchange = preview;
    $('#ask-form').onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const key = selection;
      busy = submit.disabled = true;
      output.textContent = 'Checking your summaries…';
      const result = await send('ask',{question:question.value.trim(),sources:sources.map(({id,job}) => ({id,job}))});
      busy = false;
      preview();
      if (selection !== key) return;
      output.replaceChildren();
      if (result.error) {
        output.textContent = result.error === 'api' ? 'Luna couldn’t answer. Try again later.' : errors[result.error] || errors.storage;
      } else if (!result.answers?.length) {
        output.textContent = 'No supporting evidence found in these summaries. Try broadening the filters or rephrasing your question.';
      } else {
        for (const answer of result.answers) {
          const item = add(output,'div','','library-item');
          const body = add(item,'div',answer.text);
          origin(body,answer);
        }
      }
    };

    const dialog = $('#keep'), input = $('#idea-text'), save = $('#keep .primary');
    $('#cancel-idea').onclick = () => dialog.close();
    function keep(row) {
      const choices = $('#suggestions'), points = I.points(row.summary);
      choices.replaceChildren();
      $('#idea-error').textContent = '';
      let point;
      function select(index,text) {
        point = index;
        input.value = text.replace(/\*\*/g,'').slice(0,input.maxLength);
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
      select(-1,'');
      dialog.showModal();
      $('#keep form').onsubmit = async event => {
        event.preventDefault();
        if (!input.value.trim()) { $('#idea-error').textContent = 'Write an idea or choose a point.'; return; }
        save.disabled = true;
        const result = await send('takeaway',{action:'save',videoId:row.id,job:row.job,point,text:input.value});
        save.disabled = false;
        if (!result.ok) { $('#idea-error').textContent = errors[result.error] || errors.storage; return; }
        dialog.close();
        feedback.show(result.exists ? 'Already in Takeaways.' : 'Saved to Takeaways.');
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

    let group = '', uploadRequest = 0;
    async function uploads() {
      const request = ++uploadRequest;
      const parent = $('#upload-results');
      const cache = await chrome.storage.local.get({ytLists:[],ytListsFeedCache:{},ytListsArchived:{},
        ytListsHideShorts:true,ytListsDurationCache:{}}).catch(() => null);
      if (request !== uploadRequest) return;
      if (!cache) { parent.textContent = errors.storage; return; }
      const lists = cache.ytLists.filter(l => Array.isArray(l.channels));
      if (!lists.some(l => l.id === group)) group = '';
      const groups = $('#upload-groups');
      groups.replaceChildren();
      if (lists.length > 1) {
        const select = add(add(groups,'div','','select-wrap'),'select','');
        select.setAttribute('aria-label','YT Lists group');
        select.add(new Option('All channels',''));
        for (const list of lists) select.add(new Option(list.name,list.id));
        select.value = group;
        select.onchange = () => { group = select.value; void uploads(); };
      }
      const seen = new Set(all.map(row => row.id)), videos = [];
      for (const list of lists) {
        if (group && list.id !== group) continue;
        for (const channel of list.channels) {
          for (const video of cache.ytListsFeedCache[channel.id]?.items || []) {
            const id = video.videoId, info = cache.ytListsDurationCache[id];
            if (!/^[\w-]{11}$/.test(id) || seen.has(id) || Object.hasOwn(cache.ytListsArchived,id) ||
                video.isLive || info?.isLive || video.isShort && cache.ytListsHideShorts) continue;
            seen.add(id);
            videos.push({pageUrl:'https://www.youtube.com/watch?v=' + id,title:video.title || id,
              author:video.channelTitle || channel.name,durationSeconds:info?.seconds || video.durationSeconds,
              published:Date.parse(video.published) || 0});
          }
        }
      }
      parent.replaceChildren();
      if (!videos.length) add(parent,'p','No new uploads here. Open YT Lists to check for more.');
      for (const {published,...video} of videos.sort((a,b) => b.published-a.published).slice(0,30)) {
        const item = add(parent,'div','','library-item'), body = add(item,'div','');
        link(body,video.title,video.pageUrl);
        add(body,'small',[video.author,published && new Date(published).toLocaleDateString()].filter(Boolean).join(' · '));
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
      scope(rows) { filtered = rows; if (!$('#ask').hidden) preview(); },
      open(name) {
        if (name === 'uploads') void uploads();
        if (name === 'takeaways') renderIdeas();
        if (name === 'ask') preview();
      }
    };
  }
  globalThis.MVSSummaryLibrary = {create};
})();
