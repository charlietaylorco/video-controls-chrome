import {operations,validate,sectionFor,fault} from '../web/operations.mjs';
import {captionExcerpt,matches,selectSections,timedLines} from '../web/records.mjs';
import {formatted,formats} from '../web/formats.mjs';
import {permittedSections} from '../web/access.mjs';
import {fail,result,readJSON} from './http.mjs';

function offset(cursor,rev) {
  if (!cursor) return 0;
  const match=/^(\d{1,10})-(\d{1,10})$/.exec(cursor);
  if (!match || Number(match[1])!==rev) throw fault('invalid_or_stale_cursor',409);
  return Number(match[2]);
}
const cursor=(rev,n)=>n===null?null:rev+'-'+n;
function snippet(row,query) {
  const fields=[['title',row.title],['author',row.author],['category',row.category],['summaries',row.summaries?.text],
    ['notes',row.notes],['transcripts',row.transcripts?.text],['reader',row.reader?.summary],
    ...(row.chats||[]).flatMap(c=>[['chats',c.question],['chats',c.answer]]),...(row.takeaways||[]).map(t=>['takeaways',t.text])];
  for(const [field,value] of fields) {
    const i=value?.toLowerCase().indexOf(query.trim().toLowerCase())??-1;
    if (i<0) continue;
    const hit={field,text:value.slice(Math.max(0,i-60),i+180)};
    if (field==='transcripts') {
      const cue=row.transcripts.cues.findLast(([start])=>start<=i);
      if (cue) {hit.seconds=cue[1];hit.url=row.url+'&t='+cue[1]+'s';}
    }
    return hit;
  }
}
function quotes(row,query) {
  const {text,cues=[]}=row.transcripts;
  const needle=query.trim().replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&');
  const excerpts=[];
  let more=false;
  // Match on the original text. Lower-casing the entire transcript can shift
  // UTF-16 offsets and attach a quote to the wrong cue in some languages.
  for (const match of text.matchAll(new RegExp(needle,'giu'))) {
    if (excerpts.length===5) {more=true;break;}
    const i=match.index,seconds=cues.findLast(([start])=>start<=i)?.[1]??null;
    let first=Math.max(0,i-64),last=Math.min(text.length,i+match[0].length+120);
    if (first && /[\uDC00-\uDFFF]/.test(text[first])) first--;
    if (last<text.length && /[\uD800-\uDBFF]/.test(text[last-1])) last++;
    excerpts.push({text:text.slice(first,last),match:match[0],seconds,
      url:seconds===null?row.url:row.url+'&t='+seconds+'s'});
  }
  return {videoId:row.id,title:row.title,url:row.url,excerpts,more};
}
function groups(rows,name) {
  const grouped=new Map();
  for (const row of rows) {
    const values=name==='list_lists'?row.lists.memberships:
      [{name:name==='list_channels'?row.author:row.category}];
    for(const value of values) {
      if (!value.name) continue;
      const id=value.id||value.name;
      if (!grouped.has(id)) grouped.set(id,{...value,videoIds:[]});
      grouped.get(id).videoIds.push(row.id);
    }
  }
  return [...grouped.values()];
}
function asEntries(rows,section) {
  return rows.flatMap(r=>[].concat(r[section]||[]).map(entry=>({videoId:r.id,url:r.url,title:r.title,...entry})));
}
function transcriptPage(source,params,offset,limit,rev) {
  const lines=[];
  let index=0,size=0;
  for (const {time,text} of timedLines(source)) {
    if (params.start!==undefined && (time===null || time<params.start)) continue;
    if (params.end!==undefined && (time===null || time>=params.end)) continue;
    // Large untimed text is common in pasted transcripts. Keep every returned
    // fragment addressable, including a long individual timed cue.
    for (let begin=0;begin<text.length;) {
      let end=Math.min(begin+8000,text.length);
      if (end<text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end--;
      const line={time,text:text.slice(begin,end),...(begin?{continued:true}:{})};
      begin=end;
      if (index<offset) {index++;continue;}
      size+=JSON.stringify(line).length+1;
      if (lines.length>=limit || size>210000) return {lines,next:cursor(rev,index)};
      lines.push(line);
      index++;
    }
  }
  return {lines,next:null};
}
export async function execute(view,op,params) {
  if (!op) throw fault('not_found',404);
  const {name}=op,{grant}=view,rev=grant.revision;
  if (!grant.scopes.includes(op.scope)) throw fault('insufficient_scope',403);
  validate(op,params);
  const permitted=permittedSections(grant);
  const allowed=[...(params.include||[]),...(params.has||[])];
  if (params.list || params.status==='queued') allowed.push('lists');
  if (params.status==='reader') allowed.push('reader');
  const excerpt=name==='export_content' && (params.start!==undefined || params.end!==undefined);
  const captions=excerpt || ['vtt','srt'].includes(params.format);
  if (captions) allowed.push('transcripts');
  if (allowed.some(s=>!permitted.includes(s))) throw fault('insufficient_scope',403);
  if (name==='get_access') return {label:grant.label,scopes:grant.scopes,expires:new Date(grant.expires).toISOString(),
    count:grant.count,revision:rev,current:rev===view.head,listRestricted:!!grant.list,changes:'owner_review'};
  if (name==='get_request') {
    const receipt=view.receipt(params.requestId);
    if (!receipt) throw fault('not_found',404);
    return receipt;
  }
  view.checked();
  if (name==='get_list_catalog') return {revision:rev,items:await view.catalog()};
  const {id,limit=25}=params;
  const start=offset(params.cursor,rev);
  const row=id?await view.get(id):null;
  if (id && !row) throw fault('not_found',404);
  if (op.write) {
    if (row?.supplemental) throw fault('not_in_library',409);
    // An agent receives only a receipt. The signed-in user sees and approves
    // the exact normalized operation before the live library is touched.
    const change={name,params,savedAt:row?.savedAt??null};
    if (name==='propose_membership') {
      const destination=(await view.catalog()).find(list=>list.id===params.listId);
      if (!destination) throw fault('unknown_list',404);
      change.listName=destination.name;
    }
    const receipt=await view.propose(change,params.requestKey);
    return {...receipt,reviewRequired:true};
  }
  if (name==='get_video') return {revision:rev,video:selectSections(row,params.include||permitted,{includeSupplemental:true})};
  const section=sectionFor(name);
  if (section==='transcripts') {
    return {revision:rev,id,url:row.url,...transcriptPage(row.transcripts,params,start,limit,rev)};
  }
  if (section) return {revision:rev,id,url:row.url,[section]:row[section]??null};
  const filter={...params};
  if (name==='search_transcripts') {
    delete filter.query;
    const found=new Map();
    const {rows,next}=await view.page(start,limit,row=>{
      if (!row.transcripts?.text || !matches(row,filter)) return false;
      const result=quotes(row,params.query);
      if (!result.excerpts.length) return false;
      found.set(row,result);
      return true;
    });
    return {revision:rev,next:cursor(rev,next),items:rows.map(row=>found.get(row))};
  }
  const has={list_history:'history',list_takeaways:'takeaways',list_recent_saves:'reader',list_lists:'lists'}[name];
  if (has) filter.has=[...(filter.has||[]),has];
  if (name==='list_queue') filter.status='queued';
  let rows,next;
  if (captions) {
    if (params.ids?.length!==1 || params.cursor) throw fault('one_video');
    if (excerpt && params.include && (params.include.length!==1 || params.include[0]!=='transcripts'))
      throw fault('transcripts_only');
    const source=await view.get(params.ids[0]);
    if (!source || !matches(source,filter)) throw fault('not_found',404);
    rows=[source];
    next=null;
  } else {
    ({rows,next}=await view.page(start,limit,row=>matches(row,filter),name==='list_queue'));
  }
  const page={revision:rev,next:cursor(rev,next)};
  if (name==='export_content') {
    const include=captions?['transcripts']:params.include||permitted;
    const format=params.format||'md';
    let content,selected;
    try {
      selected=excerpt?[captionExcerpt(rows[0],params.start,params.end)]:rows.map(r=>selectSections(r,include)).filter(Boolean);
      content=formatted(selected,format,include);
    } catch(error) {throw fault(['no_timing','one_video','empty_range','invalid_range'].includes(error.message)?error.message:'format');}
    return {...page,count:selected.length,format,content};
  }
  if (['list_channels','list_categories','list_lists'].includes(name)) return {...page,items:groups(rows,name)};
  if (has) return {...page,items:asEntries(rows,has)};
  if (name==='list_queue') return {...page,items:rows.map(row=>({...selectSections(row,[]),position:row.lists.queuePosition}))
    .sort((a,b)=>a.position-b.position)};
  const items=rows.map(row=>{
    const item=selectSections(row,params.include||[],{includeSupplemental:true});
    if (!item) return null;
    if (name==='search_library') item.match=snippet(row,params.query);
    return item;
  }).filter(Boolean);
  return {...page,items};
}
function matchPath(url,method) {
  const path=url.pathname.split('/');
  for (const op of operations) {
    if (op.method!==method) continue;
    const pattern=op.path.split('/');
    if (pattern.length!==path.length) continue;
    const args={};
    if (pattern.every((token,i)=>{
      if (!token.startsWith('{')) return token===path[i];
      args[token.slice(1,-1)]=path[i];return true;
    })) return {op,args};
  }
  throw fault('not_found',404);
}
export async function serve(request,view) {
  try {
    const url=new URL(request.url);
    const {op,args}=matchPath(url,request.method);
    if (request.method==='GET') {
      for (const [key,value] of url.searchParams) {
        if (!Object.hasOwn(op.schema.properties,key)||Object.hasOwn(args,key)) throw fault('invalid_arguments');
        const {type}=op.schema.properties[key];
        args[key]=type==='integer'?Number(value):type==='array'?value.split(',').filter(Boolean):value;
      }
    } else {
      const body=await readJSON(request,128000);
      if (!body||Object.keys(body).some(key=>Object.hasOwn(args,key))) throw fault('invalid_arguments');
      for(const key of Object.keys(body)) if (!Object.hasOwn(op.schema.properties,key)) throw fault('invalid_arguments');
      Object.assign(args,body);
      if (op.write && !args.requestKey) args.requestKey=request.headers.get('Idempotency-Key');
    }
    const output=await execute(view,op,args);
    if (op.name==='export_content') {
      const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Content-Type':formats[output.format][1]+'; charset=utf-8',
        'Content-Disposition':'attachment; filename="Watchlater.'+output.format+'"',
        'X-Revision':String(output.revision),'X-Record-Count':String(output.count)};
      if (output.next) headers['X-Next-Cursor']=output.next;
      return new Response(output.content,{headers});
    }
    return result(output,op.write?202:200);
  } catch(error) {
    return error.status?fail(error.message,error.status):fail('unavailable',503);
  }
}
