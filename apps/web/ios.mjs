import {externalId,videoURL,validId,timedLines} from './records.mjs';
import {parseTranscript} from './transcripts.mjs';
import {problem} from './api.mjs';
import {explain} from './ui.mjs';
import {queueVideo} from './library-edits.mjs';
import {sha} from './access.mjs';

// Swift checks the HTTPS origin, main frame and protocol on every event. The
// bridge never serialises raw database rows, login credentials or agent keys.
const bridge=globalThis.top===globalThis && globalThis.webkit?.messageHandlers?.watchlater;
export const nativeClient=Boolean(bridge);
const tell=(event,data)=>bridge?.postMessage(JSON.stringify({v:1,event,...data}));
export const loggedOut=locked=>tell('login',{message:locked?'locked':'signedOut'});
export const failed=error=>tell('failure',{message:explain(error)});
// Keep captions out of the native library snapshot. A long transcript
// crosses the bridge only on demand, in bounded, searchable pages.
export function captionPage({content,cues},query='',start=0) {
  if (typeof query!=='string'||query.length>500 || !Number.isSafeInteger(start)||start<0) throw problem('invalid');
  const term=query.trim(),lines=[];
  const pattern=term && new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'iu');
  const high=char=>/[\uD800-\uDBFF]/.test(char);
  let id=0,count=0;
  for (const {text,time} of timedLines({text:content,cues})) {
    // A plain text import can be one very long cue. Show surrounding
    // context for a match, and retain all the text when browsing.
    if (term) {
      const at=text.search(pattern);
      if (at<0) {id++;continue;}
      let lo=Math.max(0,at-160),hi=at+term.length+260;
      if (lo && high(text[lo-1])) lo--;
      if (hi<text.length && high(text[hi-1])) hi++;
      if (count>=start && lines.length<80)
        lines.push({id,text:(lo?'…':'')+text.slice(lo,hi)+(hi<text.length?'…':''),time});
      count++;id++;
      continue;
    }
    for(let pos=0;pos<text.length;) {
      let end=Math.min(pos+1000,text.length);
      if (end<text.length) {
        const space=text.slice(pos+720,end).lastIndexOf(' ');
        if (space>=0) end=pos+721+space;
        if (high(text[end-1])) end--;
      }
      if (count>=start && lines.length<80) lines.push({id,text:text.slice(pos,end),time});
      count++;id++;pos=end;
    }
  }
  return {lines,count,next:start+lines.length<count?start+lines.length:null};
}
// Reuse the extension's indexed searches. Only matching excerpts cross
// the bridge, so the native list never needs whole transcripts or drafts.
export async function librarySearch(db,source,query) {
  if (!['all','summaries','notes','transcripts'].includes(source) || typeof query!=='string' || query.length>300)
    throw problem('invalid');
  const words=[...new Set(query.trim().toLowerCase().match(/\S+/g)||[])];
  if (!words.length || words.length>24) throw problem('invalid');
  const include=part=>source==='all'||source===part;
  const scan=async part=>{
    if (!include(part)) return new Map();
    const result=await db.search({source:part,words});
    if (result.error) throw problem(result.error);
    return new Map(result.matches.map(hit=>[hit.id,hit]));
  };
  const [rows,notes,transcripts]=await Promise.all([db(),scan('notes'),scan('transcripts')]);
  const match=MVSLuna.excerptMatcher(words),matches=[];
  let remaining=120000;
  for (const row of rows) {
    const {id,savedAt,summary}=row;
    if (!validId(id)||!Number.isSafeInteger(savedAt)) continue;
    const details=source==='all'?[id,row.title,row.author,row.topic].join(' ').toLowerCase():'';
    const missing=words.filter(word=>!details.includes(word));
    if (!missing.length) continue; // Swift matches metadata locally.
    const hits=[notes.get(id),transcripts.get(id)];
    if (include('summaries') && summary) {
      const cues=[];
      let index=0;
      for (const bullet of summary.matchAll(/^[ \t]*[-*•–—]\s+/gm)) {
        const at=row.insights?.times?.[index++];
        cues.push([bullet.index,Number.isSafeInteger(at)&&at>=0?at:null]);
      }
      const hit=match(summary,cues);
      if (hit) hits.unshift({...hit,source:'summaries'});
    }
    if (!missing.every(word=>hits.some(hit=>hit?.words.includes(word)))) continue;
    const hit=hits.find(hit=>hit?.words.some(word=>missing.includes(word)));
    const text=remaining>=hit.text.length?hit.text:'';
    remaining-=text.length;
    matches.push({id,savedAt,source:hit.source,text,seconds:hit.seconds});
  }
  return {matches};
}

export function installIOS(app) {
  if (!bridge) return;
  const {account,actions,db,screen}=app;
  const context={id:account.id,name:account.name,screen};
  document.body.dataset.ios='true';
  const status=()=>({phase:app.state.phase,inbox:app.state.status?.inbox||0});
  let tick;
  app.iosStatus=()=>tell('status',{...context,...status()});
  app.iosChanged=(tables=[])=>{
    if (!tables.some(k=>['local','videos','library'].includes(k))) return;
    clearTimeout(tick);
    tick=setTimeout(()=>tell('changed',context),200);
  };
  async function library() {
    const [{lists,items},{summariesQueue=[],...playback}]=await Promise.all([
      db.library(),app.store.storage.local.get(['summariesQueue','adjustmentStep','overlayIdleHideDelay',
        'hoverPreviewEnabled','hoverCenterWidthPercent','hoverMiddleWidthPercent','hoverOuterWidthPercent',
        'hoverCenterSpeed','hoverMiddleSpeed','hoverOuterSpeed','ytListsHideFeedVideos',
        'ytListsFeedRevealDailyLimit','ytListsFeedRevealDayEndMinutes','watchTimerDefaultMinutes'])]);
    for (const [key,value] of Object.entries(playback)) {
      const flag=key==='ytListsHideFeedVideos'||key==='hoverPreviewEnabled';
      if (flag ? typeof value!=='boolean' : !Number.isFinite(value)) delete playback[key];
      else if (!flag && (key.startsWith('ytLists') || key==='watchTimerDefaultMinutes'))
        playback[key]=Math.round(Math.max(0,Math.min(1440,value)));
    }
    const queue=new Map(summariesQueue.map(({id,savedAt,playingIn},i)=>[id,{savedAt,position:i+1,playing:!!playingIn}]));
    return {...status(),playback,lists:lists.map(({id,name,hidden})=>({id,name,hidden:!!hidden})),
      items:items.filter(row=>validId(row.id)).map(row=>{
        const {id,savedAt,title,author,topic,duration,watched,watching,archived,rating,hasNotes,hasChat,lists,status}=row;
        const queued=queue.get(id);
        return {id,savedAt,title:title||id,author:author||'',category:topic||'',duration:duration||0,
          resume:row.resumeSeconds||0,played:row.lastPlayedAt||0,watched:!!watched,watching:!!watching,
          archived:!!archived,rating:rating||'',notes:!!hasNotes,chat:!!hasChat,lists:lists||[],
          reviewed:!!row.reviewedVersion && row.reviewedVersion===MVSLunaInsights.version(row),
          status:status||'saved',summary:!!row.summary,queue:queued?.savedAt===savedAt?queued.position:0,
          playing:queued?.savedAt===savedAt && queued.playing};
      })};
  }
  let upload;
  function importBackup({action,data,size,part,name}) {
    if (action==='start') {
      if (!Number.isSafeInteger(size)||size<1||size>192*1048576) throw problem('full');
      upload={size,read:0,parts:[],name:String(name).split(/[/\\]/).pop().slice(0,256)};
    } else if (action==='cancel') upload=undefined;
    else if (!upload) throw problem('interrupted');
    else if (action==='append') {
      if (typeof data!=='string'||data.length>350000||part!==upload.parts.length) throw problem('invalid_backup');
      const bytes=Uint8Array.from(atob(data),x=>x.charCodeAt(0));
      if (!bytes.length||upload.read+bytes.length>upload.size) throw problem('invalid_backup');
      upload.parts.push(bytes);
      upload.read+=bytes.length;
    } else if (action==='finish') {
      if (upload.read!==upload.size) throw problem('interrupted');
      const file=new File(upload.parts,upload.name,{type:'application/octet-stream'});
      upload=undefined;
      actions.importFile(file);
    } else throw problem('invalid');
  }
  function open({action,id,seconds},row) {
    if (document.querySelector('dialog[open]')) throw problem('open_dialog');
    if (action==='account') return actions.open();
    if (action==='agents') return app.agents.open();
    if (action==='inbox') return app.agents.inbox();
    if (action==='connections') return actions.connections();
    if (action==='backup') return actions.exportFile();
    if (action==='restore') return actions.importFile();
    if (action==='export') return actions.exportContent(validId(id)?id:undefined);
    if (action==='reader' && row) return Watchlater.openReader(row);
    if (action==='captions' && row) return Watchlater.attachTranscript(row);
    if (action==='resolve' && app.state.phase==='conflict') return app.actions.review(app.state.error);
    if (screen!=='summaries') throw problem('invalid');
    if (['play','expand'].includes(action) && validId(id)) {
      return Watchlater.showVideo({id,watch:action==='play',seconds:Number.isSafeInteger(seconds)?seconds:undefined});
    }
    if (action==='queue') {
      const play=document.querySelector('#play-queue .primary');
      if (play && !play.hidden && !play.disabled) return play.click();
    }
    const selector=({review:'#review',takeaways:'[aria-controls="takeaways"]',ask:'[aria-controls="ask"]',
      insights:'[aria-controls="insights"]',lists:'[aria-controls="lists"]',queue:'#queue-toggle',add:'#add'})[action];
    const control=selector && document.querySelector(selector);
    if (!control || control.hidden || control.disabled) throw problem('empty_section');
    if (control.getAttribute('aria-expanded')!=='true') control.click();
  }
  async function command(input) {
    if (input?.v!==1||input.account!==account.id) throw problem('account_changed');
    const {op,id,savedAt,action,text,value}=input;
    if (op==='library') return library();
    if (op==='search') return librarySearch(db,input.source,input.query);
    if (op==='sync') {await app.sync.sync();return library();}
    if (op==='open') {
      let row;
      if (id!==undefined) {
        row=validId(id)&&await db(id);
        if (!row||savedAt!==undefined&&row.savedAt!==savedAt) throw problem('video_changed');
      }
      await open(input,row);
      return;
    }
    if (op==='import') return importBackup(input);
    if (op==='hide') {
      globalThis.MVSSummaryPlayer?.pauseAll();
      return;
    }
    if (op==='save') {
      const key=externalId(input.url);
      if (!key) throw problem('video_url');
      const saved=await app.videos.save(videoURL(key),{name:String(input.title||'').slice(0,500),sharedAt:input.sharedAt,
        transcript:text?.trim()?parseTranscript(text):undefined,generate:input.generate===true});
      if (!saved.ok) return {ok:false,message:saved.message||explain(problem(saved.error))};
      return {id:key,exists:!!saved.exists};
    }
    if (!validId(id)) throw problem('invalid');
    const row=await db(id);
    if (!row||row.savedAt!==savedAt) throw problem('video_changed');
    if (op==='details') {
      const {item,text,revision}=await db.sidebar(id);
      if (!item||item.savedAt!==savedAt) throw problem('video_changed');
      const summary=item.summary||'';
      let point=0;
      const summaryTimes=summary.split('\n').map(line=>{
        const at=/^\s*[-*•–—]\s+/.test(line)?item.insights?.times?.[point++]:null;
        return Number.isSafeInteger(at)&&at>=0?at:null;
      });
      const noteTimes=[...new Set(Array.from(MVSLunaPoints.noteTimes(text),cue=>cue.seconds))];
      return {text,revision,summary,summaryTimes,noteTimes};
    }
    if (op==='transcript') {
      const source=await db.transcript(id,row.job);
      if (source.error) throw problem('video_changed');
      const revision=await sha(JSON.stringify([source.content,source.cues]));
      return {...captionPage(source,input.query,input.start),revision};
    }
    const edit=async(type,data)=>{
      const result=await app.library({type:'luna-'+type,pageUrl:videoURL(id),job:row.job,savedAt,...data});
      if (!result.ok) throw problem(result.error==='conflict'?'note_changed':result.error||'video_changed');
      return {revision:result.revision};
    };
    if (op==='notes') return edit('scratchpad',{text,revision:input.revision,editor:crypto.randomUUID(),sequence:1});
    if (op==='queue') return queueVideo(app,row,action);
    if (op==='list' && typeof value==='boolean') return edit('membership',{listId:input.list,add:value});
    if (op==='rating') return edit('rating',{rating:action});
    if (op==='mark' && ['archive','watched','reviewed'].includes(action) && typeof value==='boolean')
      return edit(action,{value});
    throw problem('invalid');
  }
  const dispatch=async input=>{
    try {return {ok:true,...await command(input)};}
    catch (error) {return {ok:false,message:explain(error)};}
  };
  Object.defineProperty(window,'watchlaterIOS',{value:Object.freeze({dispatch})});
  tell('ready',{...context,...status()});
}
