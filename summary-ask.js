(() => {
  const I = MVSLunaInsights;
  const {add,button} = MVSSummaryViews;
  const $ = selector => document.querySelector(selector);

  function create({send,errors,origin,keep}) {
    const question = $('#question'), whole = $('#whole-library'), submit = $('#ask-form button');
    const picker = $('#sources'), list = $('#sources ol'), search = $('#find-source');
    const output = $('#answer');
    let all = [], filtered = [], available = [], sources = [], manual = false, busy = false;
    let selection = '';

    function update() {
      const key = JSON.stringify([question.value,whole.checked,sources.map(row => [row.id,row.job])]);
      if (key !== selection) output.replaceChildren();
      selection = key;
      const n = sources.length, full = n >= I.askLimit;
      const recent = !manual && !I.subject(question.value).size;
      const count = n + (n === 1 ? ' summary' : ' summaries');
      let title = recent ? (n===1 ? '1 recent summary' : n+' recent summaries') : count + (manual ? ' selected' : ' suggested');
      if (!n) title = !available.length ? 'No summaries in this view' : manual ? 'No sources selected' : 'No keyword matches';
      $('#sources summary').textContent = title + (available.length ? ' · Choose sources' : '');
      const hint = full ? 'Limit reached. Deselect a video to include another.' :
        manual ? 'Your selection stays fixed as you edit the question.' :
        'Choose up to ' + I.askLimit + ' videos to use as sources.';
      $('#source-hint').textContent = (whole.checked ? 'Entire library. ' : 'Current filters. ') + hint;
      $('#auto-sources').disabled = busy || !manual;
      $('#clear-sources').disabled = busy || !n;
      for (const box of list.querySelectorAll('input')) box.disabled = busy || full && !box.checked;
      submit.disabled = busy || !n || !question.value.trim();
      question.readOnly = whole.disabled = busy;
    }

    function choices() {
      list.replaceChildren();
      if (!picker.open) return;
      const query = search.value.toLowerCase().trim();
      const selected = new Set(sources);
      const ordered = [...sources,...available.filter(row => !selected.has(row))];
      for (const row of ordered) {
        const channels = I.creators(row).flatMap(c => [c.name,c.handle]);
        if (query && ![row.title,...channels].join(' ').toLowerCase().includes(query)) continue;
        const label = add(add(list,'li',''),'label','');
        const box = add(label,'input','');
        box.type = 'checkbox';
        box.checked = selected.has(row);
        const copy = add(label,'span',row.title);
        if (row.author) add(copy,'small',' · ' + row.author);
        if (I.relevance(row).dated) add(copy,'small',' · May be dated','expired');
        box.onchange = () => {
          manual = true;
          if (box.checked && sources.length < I.askLimit) sources.push(row);
          else sources = sources.filter(r => r !== row);
          update();
        };
      }
      if (!list.children.length) add(list,'li',query ? 'No matching titles or channels.' : 'Try clearing your video filters.');
    }

    function preview() {
      available = (whole.checked ? all : filtered).filter(I.askable);
      if (manual) {
        // Never substitute a fresh generation or a different video for a checked source.
        const current = new Map(available.map(row => [row.job,row]));
        sources = sources.map(row => current.get(row.job)).filter(Boolean);
      } else sources = I.rank(available,question.value);
      choices();
      update();
    }
    question.oninput = whole.onchange = preview;
    search.oninput = () => { choices(); update(); };
    picker.ontoggle = () => {
      if (!picker.open) search.value = '';
      choices();
      update();
    };
    $('#auto-sources').onclick = () => { manual = false; search.value = ''; preview(); };
    $('#clear-sources').onclick = () => { manual = true; sources = []; preview(); };

    function finding(answer) {
      const row = sources.find(r => r.videoUrl === answer.videoUrl);
      if (!row) return;
      const item = add(output,'div','','library-item');
      const body = add(item,'div',answer.text);
      origin(body,answer);
      const age = I.relevance(row);
      if (age.dated) {
        const date = age.end.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});
        add(body,'small','May be dated since ' + date,'expired').title = age.reason;
      }
      // An already running extension worker can still send just a time. Only
      // show a supporting point if that time identifies one unambiguously.
      const times = row.insights?.times || [];
      const index = answer.point ?? (Number.isInteger(answer.seconds) &&
        times.indexOf(answer.seconds) === times.lastIndexOf(answer.seconds) ? times.indexOf(answer.seconds) : -1);
      const point = I.points(row.summary)[index];
      if (point) {
        const details = add(body,'details','');
        add(details,'summary','Show supporting point');
        add(details,'p',point.replace(/\*\*/g,''));
      }
      if (point || answer.seconds == null) button(item,'Keep idea',() => keep(row,{point:index,text:answer.text}));
    }

    $('#ask-form').onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const key = selection;
      busy = true;
      update();
      output.textContent = 'Checking your summaries…';
      const result = await send('ask',{question:question.value.trim(),sources:sources.map(({id,job}) => ({id,job}))});
      busy = false;
      update();
      output.replaceChildren();
      if (selection !== key) {
        output.textContent = 'Your selected sources changed while Luna was answering. Check your selection before asking again.';
      } else if (result.error) {
        output.textContent = result.error === 'api' ? 'Luna couldn’t answer. Try again later.' : errors[result.error] || errors.storage;
      } else {
        for (const answer of result.answers || []) finding(answer);
        if (!output.children.length) output.textContent = 'No supporting evidence found. Try choosing other summaries or rephrasing your question.';
      }
    };

    return (rows,scope) => { all = rows; filtered = scope; preview(); };
  }
  globalThis.MVSSummaryAsk = {create};
})();
