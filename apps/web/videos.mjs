import {problem} from './api.mjs';
import {parseTranscript} from './transcripts.mjs';
import {externalId} from './records.mjs';
import {$,node,dialog,action,explain} from './ui.mjs';

function transcriptText({content,cues=[]}) {
  if (!cues.length) return content;
  const lines=cues.map(([offset,time],i)=>MVSLunaPoints.timestamp(time)+' '+content.slice(offset,cues[i+1]?.[0]).trim());
  if (cues[0][0]>0) lines.unshift(content.slice(0,cues[0][0]).trim());
  return lines.join('\n');
}
function validCaptions(result,id) {
  const {content,cues}=result||{};
  return result?.id===id && typeof content==='string' && content.trim() && content.length<=1000000 &&
    Array.isArray(cues) && cues.length<=content.length && cues.every((pair,i)=>Array.isArray(pair)&&pair.length===2 &&
      Number.isSafeInteger(pair[0]) && pair[0]>(cues[i-1]?.[0]??-1) && pair[0]<content.length &&
      Number.isSafeInteger(pair[1]) && pair[1]>=(cues[i-1]?.[1]??0) && pair[1]<=864000);
}
// Only a companion that saw the matching trusted click can accept the request.
function retryCaptions(id) {
  return new Promise(resolve=>{
    const request=crypto.randomUUID();
    const finish=value=>{
      clearTimeout(timer);
      document.removeEventListener('watchlater-retry-result',receive);
      resolve(value);
    };
    const receive=event=>{
      let data;
      try {data=JSON.parse(event.detail);} catch {return;}
      if (data?.request===request) finish(data.result);
    };
    const timer=setTimeout(()=>finish({error:'interrupted'}),65000);
    document.addEventListener('watchlater-retry-result',receive);
    const event=new CustomEvent('watchlater-retry-captions',{cancelable:true,detail:JSON.stringify({id,request})});
    if (document.dispatchEvent(event)) finish(null);
  });
}
function transcriptField(video) {
  const label=node('label','Transcript'), editor=node('textarea');
  editor.rows=5;
  editor.maxLength=2000000;
  editor.placeholder='Paste captions or a transcript…';
  editor.spellcheck=false;
  label.append(editor);
  const source=node('input');
  source.type='file';
  source.accept='.srt,.vtt,.txt,text/plain,text/vtt';
  source.ariaLabel='Choose transcript';
  const instructions='Text, WebVTT or SRT. Include timestamps to jump to a moment.';
  const hint=node('p',instructions,'wl-hint');
  hint.setAttribute('role','status');
  const wrapper=node('div',undefined,'wl-stack');
  let pending,received;
  const read=action('Read captions with extension',event=>{
    const id=video();
    if (!id) {hint.textContent='Enter a YouTube link first.';return;}
    if (!event.isTrusted || pending) return;
    if (editor.value.trim() && !confirm('Replace the text in this editor with new captions?')) return;
    const request=crypto.randomUUID();
    pending={request,id,before:editor.value,timer:setTimeout(()=>finish('The extension didn’t respond. Reload Watchlater or paste the captions.'),65000)};
    read.dataset.videoId=id;
    read.dataset.captionRequest=request;
    read.disabled=true;
    hint.textContent='Waiting for YouTube captions…';
  },'wl-link wl-read-captions');
  function finish(message) {
    clearTimeout(pending?.timer);
    pending=null;
    delete read.dataset.captionRequest;
    delete read.dataset.videoId;
    read.disabled=false;
    hint.textContent=message;
  }
  read.addEventListener('watchlater-captions',event=>{
    if (!pending) return;
    let payload;
    try {payload=JSON.parse(event.detail);} catch {return;}
    if (payload?.request!==pending.request) return;
    if (pending.id!==video() || editor.value!==pending.before)
      return finish('The link or transcript changed. Read captions again to replace it.');
    const result=payload.result;
    if (result?.error==='cancelled') return finish('Cancelled. No changes made.');
    if (result?.error==='busy') return finish('The extension is reading another video. Try again soon.');
    const {content,cues}=result||{};
    if (!validCaptions(result,pending.id))
      return finish('Couldn’t read captions. Check the video on YouTube or paste the text.');
    source.value='';
    editor.value=transcriptText({content,cues});
    received={id:pending.id,transcript:{content,cues},text:editor.value};
    finish('Captions ready to review. Save to add them to your library.');
  });
  wrapper.append(label,source,read,hint);
  editor.addEventListener('input',()=>{if (!editor.value.trim()) received=null;});
  source.onchange=async()=>{
    const file=source.files[0];
    if (!file) return;
    received=null;
    if (pending) finish(instructions);
    try {
      if (file.size>8000000) throw problem('too_long');
      const text=await file.text();
      if (source.files[0]!==file) return;
      const {cues}=parseTranscript(text);
      editor.value=text;
      hint.textContent=cues.length?cues.length.toLocaleString()+' timestamps found.':'Text ready to save.';
    } catch(error) {
      hint.textContent=explain(error);
      source.value='';
      editor.value='';
    }
  };
  return {wrapper,editor,read:()=>{
    if (pending) throw problem('captions_pending');
    if (received && received.id!==video()) throw problem('captions_changed');
    return received?.text===editor.value?received.transcript:parseTranscript(editor.value);
  },get pending(){return !!pending;},clear:()=>{
    finish(instructions);
    editor.value=source.value='';
    received=null;
  }};
}
export function installVideos(app) {
  let title,field,summarise;
  const {store,provider,db}=app;
  function setup() {
    const form=$('#url-form');
    $('#add-title').textContent='Add video';
    $('p',form).remove();
    const group=node('div',undefined,'wl-stack');
    const label=node('label','Video title (optional)');
    title=node('input');
    title.maxLength=500;
    title.type='text';
    title.placeholder='Use the YouTube title';
    label.append(title);
    const details=node('details');
    field=transcriptField(()=>externalId($('#url').value.trim()));
    details.append(node('summary','Add a transcript'),field.wrapper);
    const choice=node('label','Generate a summary','wl-check');
    summarise=node('input');
    summarise.type='checkbox';
    choice.prepend(summarise);
    const hint=node('p','Uses your OpenAI credits and requires captions. You can also summarise later.','wl-hint');
    const credentials=action('Web connections',app.actions.connections,'wl-link');
    group.append(label,details,choice,hint,credentials);
    $('#invalid').before(group);
    const save=$('[type=submit]',form);
    save.textContent='Save video';
    summarise.onchange=()=>save.textContent=summarise.checked?'Save & summarise':'Save video';
    $('#new-video').addEventListener('close',()=>{
      title.value='';
      field.clear();
      details.open=false;
      summarise.checked=false;
      summarise.onchange();
    });
  }
  async function save(pageUrl,{name='',transcript,generate=false,sharedAt}={}) {
    const id=pageUrl && new URL(pageUrl).searchParams.get('v');
    if (!id||id.length!==11) return {error:'invalid'};
    const old=await db(id);
    if (old && !transcript && !generate) return {ok:true,exists:true,id};
    if (old && transcript && (await db.transcript(id,old.job)).content)
      return {message:'This video already has a transcript. Use Edit transcript on its card to replace it.'};
    if (generate) {
      const {openai,creator}=await store.personal.get(['openai','creator']);
      if (!openai) return {message:'Add an OpenAI key under Web connections or save without a summary.'};
      if (!transcript && !creator && !(old && (await db.transcript(id,old.job)).content))
        return {message:'Attach a transcript or save the video without a summary.'};
    }
    const details=old || !navigator.onLine ? {} : await provider.metadata({id},true).catch(()=>({}));
    const reply=await app.library({type:'luna-add',pageUrl,title:name.trim()||details.title,author:details.author,
      durationSeconds:details.duration,saveOnly:true,sharedAt});
    if (!reply.ok) return reply;
    const row=await db(id);
    if (!row) return {error:'changed'};
    if (!reply.exists && (details.channels?.length||details.publishedAt)) {
      await db(id,current=>current?.job===row.job?
        {...current,channels:details.channels,publishedAt:details.publishedAt}:undefined);
      app.emit({type:'luna-changed'});
    }
    if (transcript) {
      const saved=await db.chat(id,row.job,{transcript});
      if (saved.error) return saved;
    }
    if (generate) return app.library({type:'luna-retry',pageUrl,job:row.job});
    return {...reply,id};
  }
  // Keep captions even when the key will be configured later. A continuation
  // belongs to this document and job. Save-only clicks never reach this step.
  const requests=new Map();
  async function overlay({id,title,author,durationSeconds,generate},continuation) {
    if (!/^[\w-]{11}$/.test(id||'')) return {error:'invalid'};
    const pageUrl='https://www.youtube.com/watch?v='+id;
    let reply,transcript,job;
    if (continuation) {
      const request=requests.get(continuation.token);
      if (!request || request.id!==id) return {error:'changed'};
      requests.delete(continuation.token);
      ({reply,job}=request);
      transcript=continuation.transcript;
    } else {
      reply=await app.library({type:'luna-add',pageUrl,title,author,durationSeconds,saveOnly:true});
      if (!reply.ok || generate!==true) return reply;
    }
    const row=await db(id);
    if (!row || (continuation && row.job!==job)) return {error:'changed'};
    if (row.summary) return {...reply,summary:'ready'};
    if (!['saved','failed'].includes(row.status)) return {...reply,summary:'queued'};
    const {openai,creator}=await store.personal.get(['openai','creator']);
    const previous=await db.transcript(id,row.job);
    if (previous.error) return previous;
    if (!previous.content) {
      if (!continuation) {
        const token=crypto.randomUUID();
        requests.set(token,{id,reply,job:row.job});
        setTimeout(()=>requests.delete(token),180000);
        return {...reply,summary:'captions',token};
      }
      if (typeof transcript?.content==='string' && transcript.content.trim() && transcript.content.length<=1000000) {
        const saved=await db.chat(id,row.job,{transcript,onlyIfMissing:true});
        if (saved.error) return saved;
        app.emit({type:'luna-changed'});
      } else if (!creator) return {...reply,summary:'no_captions'};
    }
    if (!openai) return {...reply,summary:'setup'};
    // The normal queue changes the job atomically, so racing clicks cannot
    // start two paid jobs for the same save.
    const result=await app.library({type:'luna-retry',pageUrl,job:row.job});
    return result.ok ? {...reply,summary:'queued'} : result;
  }
  async function add(pageUrl) {
    const submit=$('#url-form [type=submit]');
    if (submit.disabled) return {message:'Saving…'};
    if (field.pending) return {message:explain(problem('captions_pending'))};
    submit.disabled=true;
    const label=submit.textContent;
    submit.textContent='Saving…';
    try {
      return await save(pageUrl,{name:title.value,transcript:field.editor.value.trim()?field.read():null,
        generate:summarise.checked});
    } catch (error) {return {message:explain(error)};}
    finally {submit.disabled=false;submit.textContent=label;}
  }
  async function attach(row,generate=false) {
    const previous=await db.transcript(row.id,row.job);
    if (previous.error) return;
    const d=dialog(previous.content?'Edit transcript':'Add transcript',row.title);
    const input=transcriptField(()=>row.id);
    d.root.addEventListener('close',input.clear,{once:true});
    if (previous.content) {
      // Preserve the original exactly when the displayed text is not edited.
      input.editor.value=transcriptText(previous);
      d.body.append(node('p','Replacing captions can change the timing of future citations. Saved summaries and chats stay unchanged.','wl-callout'));
    }
    const initial=input.editor.value;
    d.body.append(input.wrapper);
    d.setAction(generate?'Save and generate summary':'Save transcript',async()=>{
      if (initial && initial===input.editor.value) return d.root.close();
      const transcript=input.read();
      const before=await db.transcript(row.id,row.job);
      if (!MVSBackup.equal(previous,before)) throw problem('changed');
      const saved=await db.chat(row.id,row.job,{transcript});
      if (saved.error) throw problem(saved.error);
      if (generate) {
        const result=await app.library({type:'luna-retry',pageUrl:row.videoUrl,job:row.job});
        if (!result.ok) throw problem(result.error);
      }
      d.root.close();
      app.emit({type:'luna-changed'});
      app.toast('Transcript saved.');
    });
    d.show();
  }
  async function prepare(msg) {
    const id=new URL(msg.pageUrl).searchParams.get('v');
    const {openai,creator}=await store.personal.get(['openai','creator']);
    if (!openai) {app.actions.connections();return 'missing_key';}
    const previous=await db.transcript(id,msg.job);
    if (previous.error) return previous.error;
    if (previous.content || creator) return;
    const result=await retryCaptions(id);
    if (validCaptions(result,id)) {
      const saved=await db.chat(id,msg.job,{transcript:result,onlyIfMissing:true});
      return saved.error;
    }
    if (result?.error==='cancelled') return 'caption_cancelled';
    if (result?.error==='busy') return 'caption_busy';
    const row=await db(id);
    if (row?.job!==msg.job) return 'changed';
    await attach(row,msg.type==='luna-retry');
    return 'no_captions';
  }
  async function saveCaptions({id,job},result) {
    if (!validCaptions(result,id)) return false;
    const {content,cues}=result;
    const saved=await db.chat(id,job,{transcript:{content,cues},onlyIfMissing:true});
    if (saved.error) return false;
    app.emit({type:'luna-changed'});
    return true;
  }
  return {setup,add,save,overlay,attach,prepare,saveCaptions};
}
