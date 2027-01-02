import {validId,externalId,videoURL} from './records.mjs';
import {problem} from './api.mjs';
import {action,dialog,explain,node} from './ui.mjs';

const sections=['scratchpad','transcript','chat'];
const labels=['Scratchpads','Transcripts','Chats'];

// A partial import must never replace a previous save or resurrect a deletion.
// Read the primary keys, including orphaned content, in the write transaction
// too. A new tab can change the selection between preview and confirmation.
function available(db,items,write) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['videos','library'],write?'readwrite':'readonly');
    const videos=tx.objectStore('videos'), library=tx.objectStore('library');
    const existing=videos.getAllKeys(), keys=library.getAllKeys();
    let result,failure;
    keys.onsuccess=()=>{
      try {
        const taken=new Set(existing.result);
        for (const key of keys.result) {
          const match=/^(?:scratchpad|transcript|chat|deleted):([\w-]{11})$/.exec(key);
          if (match) taken.add(match[1]);
        }
        result=items.filter(row=>!taken.has(row.id));
        if (!write) return;
        if (result.length!==items.length) throw problem('changed');
        for (const {id,video,content} of result) {
          videos.add(video);
          for (const [part,value] of content) library.add(value,part+':'+id);
        }
      } catch(error) {failure=error;tx.abort();}
    };
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(failure||tx.error||problem('storage'));
  });
}

export async function importPlan(db,backup) {
  const {videos,library}=MVSBackup.validate(backup).luna;
  const linked=new Map(library);
  const valid=videos.flatMap(([id,row])=>validId(id) && externalId(row.videoUrl)===id &&
    Number.isSafeInteger(row.savedAt) && row.savedAt>0 && typeof row.title==='string' &&
    typeof row.job==='string' && row.job ? [row] : []);
  const choices=await available(db,valid);
  choices.sort((a,b)=>b.savedAt-a.savedAt);
  return {
    choices,
    skipped:videos.length-choices.length,
    async add(ids,include) {
      const selected=choices.filter(row=>ids.has(row.id));
      if (!selected.length || ids.size!==selected.length) throw problem('changed');
      const versions=new Set(selected.filter(r=>r.summary).map(r=>r.summaryVersion||r.job));
      const items=selected.map(row=>{
        const id=row.id;
        const content=new Map();
        for (const part of sections) {
          const value=linked.get(part+':'+id);
          if (include.has(part) && value) content.set(part,value);
        }
        const video={...row,videoUrl:videoURL(id),lists:[],sortOnSave:false,
          hasNotes:!!content.get('scratchpad')?.text?.trim(),hasChat:!!content.get('chat')?.turns?.length};
        // Never copy pending provider work or file a video into a list
        // shared by the destination account, even when list IDs coincide.
        if (['queued','captions','translating','generating'].includes(video.status)) {
          video.status=video.summary?'ready':'saved';
          delete video.analyseOnly;
        }
        if (video.insights?.comparisons) video.insights={...video.insights,
          comparisons:video.insights.comparisons.filter(item=>versions.has(item.version))};
        return {id,video,content};
      });
      await available(db,items,true);
      return items.length;
    }
  };
}

export async function chooseVideos(app,backup,rev,preview) {
  const plan=await importPlan(app.store.luna,backup);
  const d=dialog('Add missing videos','Only new videos and their saved summaries will be added to @'+app.account.name+
    '. Existing videos, lists, queue, settings, history and account access stay unchanged.');
  d.root.classList.add('wl-export');
  const selected=new Set(plan.choices.map(row=>row.id));
  if (plan.skipped) d.body.append(node('p',plan.skipped.toLocaleString()+
    ' skipped. Existing, previously deleted or unsupported videos can only be replaced by a full restore.','wl-muted'));
  if (!selected.size) {
    d.body.append(node('p','No new videos to add.','wl-callout'));
    d.footer.append(action('Back to preview',()=>d.root.close()));
    return d.show();
  }
  const extras=node('div',undefined,'wl-sections');
  const fields=sections.map((part,i)=>{
    const label=node('label',labels[i],'wl-check'), input=node('input');
    input.type='checkbox';
    input.checked=true;
    label.prepend(input);
    extras.append(label);
    return input;
  });
  const search=node('input');
  search.type='search';
  search.ariaLabel='Search backup';
  search.placeholder='Search by title or channel';
  const results=node('div',undefined,'wl-results'), actions=node('div',undefined,'wl-inline');
  const count=node('p',undefined,'wl-hint');
  count.setAttribute('role','status');
  let matches=[];
  const update=()=>{
    count.textContent=selected.size.toLocaleString()+' of '+plan.choices.length.toLocaleString()+' selected';
    d.submit.disabled=!selected.size;
  };
  const render=()=>{
    const query=search.value.trim().toLowerCase();
    matches=plan.choices.filter(row=>!query||[row.title,row.author,row.id].join(' ').toLowerCase().includes(query));
    results.replaceChildren();
    function more(offset) {
      for(const {title,id} of matches.slice(offset,offset+80)) {
        const input=node('input'),label=node('label',undefined,'wl-check');
        input.type='checkbox';
        input.checked=selected.has(id);
        input.onchange=()=>{if (input.checked) selected.add(id);else selected.delete(id);update();};
        label.append(input,node('span',title||id));
        results.append(label);
      }
      if (matches.length>offset+80) {
        const next=action('Show 80 more',()=>{next.remove();more(offset+80);},'wl-link');
        results.append(next);
      }
    }
    more(0);
    if (!matches.length) results.append(node('p','No matching videos.','wl-muted'));
    update();
  };
  search.oninput=render;
  actions.append(action('Select matches',()=>{for(const row of matches) selected.add(row.id);render();},'wl-link'),
    action('Clear selection',()=>{selected.clear();render();},'wl-link'));
  d.body.append(search,actions,results,count,node('strong','Also include'),extras,
    node('p','No provider jobs will run. Existing agents with access to the full library can see new videos and any sections you’ve shared.','wl-callout'));
  d.setAction('Add selected videos',async()=>{
    if (app.busy?.()) throw problem('interrupted_jobs');
    if ((await app.sync.sync()).head!==rev) throw problem('changed');
    const added=await plan.add(selected,new Set(sections.filter((key,i)=>fields[i].checked)));
    app.refresh(['videos','library']);
    // Once the local transaction succeeds, retry sync through the outbox.
    // Retrying an import here would encourage duplicate or conflicting saves.
    const message='Added '+added+' video'+(added===1?'':'s');
    let syncError;
    try { await app.sync.sync(); } catch(error) { syncError=explain(error); }
    d.root.close();
    preview.root.close();
    app.toast(message+(syncError?' on this device. '+syncError:''));
  });
  render();
  d.show();
}
