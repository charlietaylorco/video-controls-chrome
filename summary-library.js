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

    return {
      keep,
      update(rows,items) { all = rows; ideas = items; },
      scope(rows) { filtered = rows; if (!$('#ask').hidden) ask(all,filtered); },
      open(name) {
        if (name === 'takeaways') renderIdeas();
        if (name === 'ask') ask(all,filtered);
      }
    };
  }
  globalThis.MVSSummaryLibrary = {create};
})();
