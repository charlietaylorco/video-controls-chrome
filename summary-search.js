// Search sources are independent of which videos the current filters include.
globalThis.MVSSummarySearch = function createSearch({query,filter,render,feedback}) {
  const menu = document.querySelector('#search-fields'), trigger = document.querySelector('#search-in');
  const options = [...menu.querySelectorAll('input')];
  const defaults = options.filter(input=>input.defaultChecked).map(input=>input.value);
  const shortcut = document.querySelector('#search-transcripts');
  let fields, words = [];
  const notes = new Map(), transcripts = new Map();
  const requests = new Map();
  function hits(id) { return [notes.get(id),transcripts.get(id)].filter(Boolean); }

  function select(values) {
    const selected = options.filter(input=>Array.isArray(values) && values.includes(input.value));
    fields = new Set(selected.length ? selected.map(input=>input.value) : defaults);
    for (const input of options) {
      input.checked = fields.has(input.value);
      input.disabled = input.checked && fields.size === 1;
    }
    const custom = options.some(input=>input.checked !== input.defaultChecked);
    trigger.toggleAttribute('data-custom',custom);
    trigger.title = 'Search in · ' + options.filter(input=>input.checked).map(input=>input.parentElement.textContent).join(', ');
    trigger.ariaDescription = trigger.title;
    menu.querySelector('button').disabled = !custom;
  }
  function change(values) {
    select(values);
    filter();
    chrome.storage.local.set({summariesSearchFields:[...fields]}).catch(()=>
      feedback.show('Couldn’t remember where to search.',true));
  }
  select(defaults);
  menu.onchange = ()=>change(options.filter(input=>input.checked).map(input=>input.value));
  menu.querySelector('button').onclick = ()=>change(defaults);
  shortcut.onclick = ()=>{
    change([...fields,'transcripts']);
    query.focus();
  };

  // Keep the two sources independent. Autosaving a note shouldn't trigger
  // another library-wide caption scan or cancel one already in progress.
  function scan(source,results,enabled,refresh) {
    const previous = requests.get(source);
    const key = enabled && words.length ? words.join(' ') : '';
    if (previous?.key === key && !refresh) return;
    clearTimeout(previous?.timer);
    if (previous?.key !== key) results.clear();
    const current = {key,pending:!!key};
    requests.set(source,current);
    if (!key) return;
    current.timer = setTimeout(async ()=>{
      const result = await MVSSummaryClient.send('search',{words,source});
      if (requests.get(source) !== current) return;
      current.pending = false;
      results.clear();
      if (result.error) feedback.show(source === 'notes' ? 'Couldn’t search Scratchpad.' : 'Couldn’t search transcripts.',true);
      for (const hit of result.matches || []) results.set(hit.id,hit);
      if (!pending()) render();
    },160);
  }
  function pending() { return [...requests.values()].some(request=>request.pending); }
  function prepare(rows,refresh) {
    words = [...new Set(query.value.toLowerCase().match(/\S+/g) || [])];
    scan('notes',notes,fields.has('notes') && rows.some(row=>row.hasNotes),refresh);
    scan('transcripts',transcripts,fields.has('transcripts'),refresh === 'library');
    shortcut.hidden = !rows.length || !words.length || fields.has('transcripts');
  }
  function matches(row,details) {
    if (!words.length) return true;
    const text = [fields.has('details') ? details : '',fields.has('summaries') ? row.summary : ''].join(' ').toLowerCase();
    const excerpts = hits(row.id);
    return words.every(word=>text.includes(word) || excerpts.some(hit=>hit.words.includes(word)));
  }
  function excerpts(row,before,openNotes) {
    for (const {text,source,seconds,words:found} of hits(row.id)) {
      const notes = source === 'notes';
      const block = document.createElement(seconds !== undefined ? 'a' : notes ? 'button' : 'div');
      block.className = 'search-excerpt';
      const heading = document.createElement('strong');
      heading.textContent = notes ? 'Scratchpad' : 'Transcript';
      if (seconds === undefined && notes) block.onclick = openNotes;
      if (seconds !== undefined) {
        block.classList.add('moment');
        block.href = row.videoUrl+'&t='+seconds+'s';
        block.target = '_blank';
        block.rel = 'noreferrer';
        heading.append(' · '+MVSLunaPoints.timestamp(seconds));
      }
      block.append(heading);
      const pattern = new RegExp(found.sort((a,b)=>b.length-a.length).map(RegExp.escape).join('|'),'giu');
      let start = 0;
      for (const match of text.matchAll(pattern)) {
        const mark = document.createElement('mark');
        mark.textContent = match[0];
        block.append(text.slice(start,match.index),mark);
        start = match.index + match[0].length;
      }
      block.append(text.slice(start));
      before.before(block);
    }
  }
  return {select,prepare,matches,excerpts,get pending() { return pending(); }};
};
