import {libraryView,sections,defaultSections,matches,selectSections,captionExcerpt} from './records.mjs';
import {formats,exportBlob} from './formats.mjs';
import {action,node,dialog,showBytes,explain} from './ui.mjs';
import {download} from './downloads.mjs';

function labeled(text,input) {
  const label=node('label',text);
  label.append(input);
  return label;
}
function select(name,items) {
  const el=node('select');
  el.name=name;
  for (const [id,title] of items) el.add(new Option(title,id));
  return el;
}
function seconds(field,fallback) {
  const value=field.value.trim();
  if (!value) return fallback;
  if (!/^\d{1,7}(?::[0-5]\d){0,2}$/.test(value)) return NaN;
  return value.split(':').reduce((total,part)=>total*60+Number(part),0);
}
export function sectionChoices(active=defaultSections,includeReader=false) {
  const root=node('div',undefined,'wl-sections'),checks=[];
  for(const [name,label] of Object.entries(sections)) {
    if (name==='reader' && !includeReader) continue;
    const input=node('input');
    input.type='checkbox';
    input.value=name;
    input.checked=active.includes(name);
    const item=node('label',label,'wl-check');
    item.prepend(input);
    root.append(item);
    checks.push(input);
  }
  return {root,checks,values:()=>checks.filter(c=>c.checked).map(c=>c.value)};
}
export async function exportContent(app,singleId) {
  const d=dialog('Export content');
  d.root.classList.add('wl-export');
  const loading=node('p','Reading this device’s library…','wl-muted');
  if (app.backupLink) {
    const help=node('p',undefined,'wl-callout');
    help.append('Uploading to Watchlater? Choose ',app.backupLink,' in Settings to create a .mvsbackup file.');
    d.body.append(help);
  }
  d.body.append(loading);
  d.show();
  let rows;
  const includeReader=Boolean(app.backupLink || document.body.dataset.ios);
  try {
    const profile=await app.actions.capture(false);
    rows=libraryView(includeReader?profile:{...profile,reader:{items:[],summaries:[]}});
  }
  catch(error){
    loading.remove();
    d.message.textContent=app.backupLink?'Couldn’t read the local library. Reload the extension and reopen this tab.':explain(error);
    return;
  }
  if (!d.root.open) return;
  const fromGrid=(globalThis.Watchlater||globalThis.MVSProfile)?.currentResults?.();
  const records=new Map(rows.map(r=>[r.id,r]));
  const lists=new Map(rows.flatMap(row=>row.lists?.memberships?.map(l=>[l.id,l.name])||[]));
  const scopes=[
    ...(singleId?[['one','This video']]:[]),
    ...(fromGrid?.length?[['shown','Current results ('+fromGrid.length+')']]:[]),
    ['all','All content'],['active','Library without Archive'],['queued','Queue'],['unwatched','To watch'],
    ['watched','Watched'],['archived','Archive'],...(includeReader?[['reader','Recent saves']]:[]),
    ...[...lists].map(([id,name])=>['list:'+id,'List · '+name])
  ];
  const scope=select('scope',scopes);
  const type=select('format',Object.entries(formats).map(([id,[title]])=>[id,title]));
  const choices=sectionChoices(defaultSections,includeReader);
  const search=node('input');
  search.type='search';
  search.maxLength=300;
  search.placeholder='Search videos, notes, captions…';
  search.ariaLabel='Search export';
  const days=node('input'); days.type='date';
  const end=node('input'); end.type='date';
  const categories=[...new Set(rows.map(r=>r.category).filter(Boolean))].sort();
  const category=select('category',[['','All categories'],...categories.map(s=>[s,s])]);
  const authors=[...new Set(rows.map(r=>r.author).filter(Boolean))].sort();
  const author=select('author',[['','All channels'],...authors.map(s=>[s,s])]);
  const fields=node('div',undefined,'wl-sections');
  fields.append(labeled('Videos',scope),labeled('Format',type));
  const pick=node('details',undefined,'wl-picker');
  const pickTitle=node('summary');
  const filters=node('div',undefined,'wl-sections');
  const queue = MVSQueueFilters(render);
  const queueBar = node('div',undefined,'wl-queue-filters');
  queueBar.append(queue.trigger,queue.pills,queue.panel);
  const queueRows = new Map(rows.filter(row=>row.lists?.queuePosition).map(row=>[row.id,
    {topic:row.category,lists:row.lists.memberships.map(list=>list.id)}]));
  queue.update(queueRows.values(),Array.from(lists,([id,name])=>({id,name})));
  const categoryField=labeled('Category',category);
  filters.append(labeled('Channel',author),categoryField,labeled('Saved from',days),labeled('Through',end));
  const results=node('div',undefined,'wl-results');
  const selectAll=action('Select all',()=>{excluded.clear();render();},'wl-link');
  const selectNone=action('Clear selection',()=>{excluded=new Set(available.map(r=>r.id));render();},'wl-link');
  const commands=node('div',undefined,'wl-inline');
  commands.append(selectAll,selectNone);
  pick.append(pickTitle,search,queueBar,filters,commands,results);
  const include=node('fieldset',undefined,'wl-include');
  include.append(node('legend','Include with title and video details'),choices.root);
  const excerpt=node('input');
  excerpt.type='checkbox';
  const range=node('label','Export only a caption excerpt','wl-check');
  range.prepend(excerpt);
  const timeFields=node('div',undefined,'wl-sections');
  const start=node('input'),endTime=node('input');
  start.placeholder='0:00';
  endTime.placeholder='End of video';
  for (const input of [start,endTime]) {
    input.maxLength=13;
    input.autocomplete='off';
    input.oninput=update;
    input.onkeydown=event=>{if(event.key==='Enter') event.preventDefault();};
  }
  timeFields.append(labeled('Start time',start),labeled('End time',endTime));
  const hint=node('p','Use seconds, m:ss or h:mm:ss. Includes lines that start in this range, up to but excluding the end time. Keeps the original timestamps.','wl-hint');
  excerpt.onchange=update;
  const count=node('p',undefined,'wl-hint');
  count.setAttribute('role','status');
  const warning=app.backupLink ? node('p','Anyone with the exported file can read it without a password.','wl-hint') :
    node('p','These files are readable without a password. To restore your library later, choose Export backup.','wl-callout');
  loading.replaceWith(fields,pick,range,timeFields,hint,include,count,warning);
  let available=[],excluded=new Set(),selected=[];
  const timed=()=>['vtt','srt'].includes(type.value);
  const included=()=>timed()||excerpt.checked?['transcripts']:choices.values();
  function update() {
    const keep=included();
    selected=available.filter(row=>!excluded.has(row.id)).map(row=>selectSections(row,keep)).filter(Boolean);
    const captions=keep.includes('transcripts')?' · '+selected.filter(row=>row.transcripts).length+' with captions':'';
    count.textContent=selected.length+' of '+rows.length+' selected'+captions;
    pickTitle.textContent=scope.value==='one'?(records.get(singleId)?.title||'Selected video'):'Filter and choose videos ('+selected.length+')';
    const canClip=selected.length===1 && !!records.get(selected[0].id)?.transcripts?.cues?.length;
    range.hidden=!canClip && !excerpt.checked;
    include.hidden=timed()||excerpt.checked;
    timeFields.hidden=hint.hidden=!excerpt.checked;
    d.submit.disabled=!selected.length;
    d.message.textContent='';
    if ((timed() || excerpt.checked) && !canClip) {
      d.message.textContent='Choose one video with timestamped captions.';
      d.submit.disabled=true;
    } else if (excerpt.checked) {
      try {
        const row=captionExcerpt(selected[0],seconds(start,0),seconds(endTime));
        selected=[row];
        const n=row.transcripts.cues.length;
        count.textContent=n+' caption line'+(n===1?'':'s')+' · '+(row.title||row.id);
      } catch(error) {
        d.submit.disabled=true;
        d.message.textContent=error.message==='empty_range'?'No caption lines start in this range.':
          'Check both times. The end must be after the start.';
      }
    }
  }
  function render() {
    const source=scope.value==='one'?[records.get(singleId)].filter(Boolean):
      scope.value==='shown'?fromGrid.map(id=>records.get(id)).filter(Boolean):rows;
    const status=['one','shown','all'].includes(scope.value)||scope.value.startsWith('list:')?'':scope.value;
    const queued=status==='queued';
    queueBar.hidden=!queued;
    categoryField.hidden=queued;
    const list=scope.value.startsWith('list:')?scope.value.slice(5):'';
    const after=days.value?new Date(days.value+'T00:00:00').toISOString():'';
    const tomorrow=end.value?new Date(end.value+'T00:00:00'):null;
    if (tomorrow) tomorrow.setDate(tomorrow.getDate()+1);
    const before=tomorrow?.toISOString();
    const query={status,list,query:search.value,category:queued?'':category.value,author:author.value,after,before};
    available=source.filter(row=>matches(row,query) && (!queued || queue.matches(queueRows.get(row.id))));
    if (queued) available.sort((a,b)=>a.lists.queuePosition-b.lists.queuePosition);
    results.replaceChildren();
    function more(start=0) {
      for (const row of available.slice(start,start+80)) {
        const input=node('input');
        input.type='checkbox';
        input.checked=!excluded.has(row.id);
        const label=node('label',undefined,'wl-check');
        label.append(input,node('span',row.title||row.id));
        input.onchange=()=>{if(input.checked)excluded.delete(row.id);else excluded.add(row.id);update();};
        results.append(label);
      }
      if (available.length>start+80) {
        const next=action('Show 80 more',()=>{next.remove();more(start+80);},'wl-link');
        results.append(next);
      }
    }
    more();
    if (!available.length) results.append(node('p','No matching videos.','wl-muted'));
    update();
  }
  for(const field of [scope,search,category,author,days,end]) field.oninput=render;
  scope.addEventListener('change',()=>{
    if (scope.value==='reader') {
      choices.checks.find(input=>input.value==='reader').checked=true;
      update();
    }
  });
  for(const field of [type,...choices.checks]) field.onchange=update;
  d.setAction('Export',()=>{
    const records=selected.slice(),format=type.value;
    if (!records.length) return;
    const blob=exportBlob(records,format);
    const part=excerpt.checked?'-'+records[0].transcripts.start+'s-'+(records[0].transcripts.end===undefined?'end':records[0].transcripts.end+'s'):'';
    const name=(records.length===1?records[0].id+part:'Watchlater-'+new Date().toISOString().slice(0,10))+'.'+format;
    download(blob,name);
    d.root.close();
    app.toast('Exported '+records.length+' video'+(records.length===1?'':'s')+' · '+showBytes(blob.size));
  });
  render();
}
