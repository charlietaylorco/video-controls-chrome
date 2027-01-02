// A portable view of library content, independent of the versioned, private
// recovery format. Fields are opted in. Never copy an arbitrary storage row,
// credential, prompt, provider response, job or account setting into a view.
export const sections=Object.freeze({
  summaries:'Summaries & analysis',notes:'Scratchpads',transcripts:'Transcripts',chats:'Chats',
  takeaways:'Takeaways',lists:'Lists & queue',history:'Viewing history',reader:'Recent saves'
});
export const allSections=Object.freeze(Object.keys(sections));
export const defaultSections=Object.freeze(['summaries','notes','takeaways','lists']);
const text=x=>typeof x==='string'?x:'';
const number=x=>typeof x==='number' && Number.isFinite(x)?x:null;
const array=x=>Array.isArray(x)?x:[];
const texts=x=>array(x).filter(s=>typeof s==='string');
const flags=x=>Object.fromEntries(Object.entries(x||{}).filter(([k,v])=>/^\d{1,6}$/.test(k)&&Number.isFinite(v)));
export const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{11}$/.test(id);
export const videoURL=id=>'https://www.youtube.com/watch?v='+id;
export const date=ms=>ms && typeof ms==='number' && Number.isFinite(new Date(ms).getTime())?new Date(ms).toISOString():null;
function externalId(url) {
  try {
    const u=new URL(url);
    if (!['https:','http:'].includes(u.protocol) || u.username || u.password || u.port) return null;
    const id=u.hostname==='youtu.be'?u.pathname.split('/')[1]:
      /^(?:www\.|m\.|music\.)?youtube\.com$/.test(u.hostname) ?
        (u.pathname==='/watch'?u.searchParams.get('v'):u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]+)/)?.[1]):null;
    return validId(id)?id:null;
  } catch {return null;}
}
export {externalId};
const plain=(obj,keys)=>Object.fromEntries(keys.filter(k=>typeof obj?.[k]==='string').map(k=>[k,obj[k]]));
function details(value) {
  if (!value || typeof value!=='object') return null;
  return {...plain(value,['watch','why','collection','relevance','verdict','pitch','sponsor','angle']),
    times:array(value.times).map(number),days:number(value.days),actions:texts(value.actions),
    collections:texts(value.collections),
    ...(value.promotion?{promotion:plain(value.promotion,['label','reason','kind','type'])}:{}),
    ...(value.comparisons?{comparisons:array(value.comparisons).map(item=>plain(item,['kind','novel']))}:{})};
}
const historyEntry=entry=>({
  session:text(entry.session),source:text(entry.source),start:date(entry.start),end:date(entry.end),
  parts:array(entry.parts).map(p=>({start:date(p?.start),end:date(p?.end),from:number(p?.from),
    to:number(p?.to),rate:number(p?.rate),finished:p?.finished===true}))
});
const idea=item=>({id:text(item?.id),text:text(item?.text),savedAt:date(item?.savedAt),done:item?.done===true,seconds:number(item?.seconds)});
const listEntry=item=>({id:text(item?.id),name:text(item?.name),hidden:item?.hidden===true});
// Multiple records can survive the removal of a video. Attribute metadata
// to the selected source before publishing, even if another appeared first.
const supplementalSources=new WeakMap();
const viewingFields=new Set(['resumeSeconds','resumeDuration','lastPlayedAt','completedAt']);
const metadata=new Set(['id','url','title','author','category','savedAt','publishedAt','duration','status','rating',
  'watched','archived','watching','reviewed','readInstead','supplemental']);
// Keep empty lists addressable without publishing channel or category rules.
export function listCatalog(profile) {
  const lists=array(new Map(profile.luna.library).get('lists'));
  return (lists.length?lists:[{id:'shortlist',name:'Shortlist'}]).map(listEntry)
    .filter(item=>/^[\w-]{1,80}$/.test(item.id)&&item.name);
}
export function libraryView(profile) {
  const library=new Map(profile.luna.library), rows=new Map();
  const recent=new Map(profile.reader.summaries);
  const queue=new Map(array(profile.local.summariesQueue).map((entry,i)=>[entry?.id,{savedAt:entry?.savedAt,position:i+1}]));
  const index=new Map(listCatalog(profile).map(list=>[list.id,list]));
  for(const [id,row] of profile.luna.videos) {
    if (!validId(id)) continue;
    const saved=queue.get(id);
    const item={id,url:videoURL(id),title:text(row.title),author:text(row.author),category:text(row.topic),
      savedAt:date(row.savedAt),publishedAt:text(row.publishedAt)||null,duration:number(row.duration),
      status:text(row.status),rating:text(row.rating),watched:!!row.watched,archived:!!row.archived,watching:!!row.watching,
      reviewed:!!row.reviewedVersion && row.reviewedVersion===(row.summaryVersion||row.job),
      readInstead:!!row.readInstead,resumeSeconds:number(row.resumeSeconds),resumeDuration:number(row.resumeDuration),
      lastPlayedAt:date(row.lastPlayedAt),completedAt:date(row.completedAt),
      summaries:{text:text(row.summary),analysis:details(row.insights)},notes:text(library.get('scratchpad:'+id)?.text),
      lists:{memberships:texts(row.lists).map(k=>index.get(k)).filter(Boolean),queuePosition:saved?.savedAt===row.savedAt?saved.position:null}};
    const source=library.get('transcript:'+id);
    if (source?.content) item.transcripts={text:text(source.content),cues:array(source.cues).filter(pair=>
      Array.isArray(pair)&&pair.length===2&&pair.every(v=>Number.isInteger(v)&&v>=0)&&pair[0]<source.content.length)};
    if (library.has('chat:'+id)) item.chats=array(library.get('chat:'+id)?.turns).map(turn=>({
      ...plain(turn,['id','question','answer','quote','plain','model','effort','mode']),citations:flags(turn?.citations)}));
    rows.set(id,item);
  }
  // History, takeaways and Reader saves may outlive library cards. Keep them
  // addressable without turning them back into visible videos.
  function supplemental(id,source,type) {
    if (!validId(id)) return;
    const metadata={title:text(source.title),author:text(source.author||source.channel),
      savedAt:date(source.savedAt||source.start),status:type};
    if (!rows.has(id)) {
      const item={id,url:videoURL(id),...metadata,supplemental:true};
      rows.set(id,item);
      supplementalSources.set(item,{});
    }
    const row=rows.get(id);
    if (row.supplemental) supplementalSources.get(row)[type==='takeaway'?'takeaways':type]??=metadata;
    return row;
  }
  for (const entry of array(library.get('takeaways'))) {
    if (!entry) continue;
    const row=supplemental(externalId(entry.videoUrl),entry,'takeaway');
    if (row) (row.takeaways??=[]).push(idea(entry));
  }
  for(const [,entry] of profile.luna.history) {
    if (entry.removed) continue;
    const row=supplemental(entry.id,entry,'history');
    if (row) (row.history??=[]).push(historyEntry(entry));
  }
  for(const [url,item] of profile.reader.items) {
    if (item.status==='deleted') continue;
    const row=supplemental(externalId(url),item,'reader');
    const summary=recent.get(url);
    if (row) row.reader={title:text(item.title),author:text(item.author),tags:texts(item.tags),
      location:text(item.location),status:text(item.status),savedAt:date(item.savedAt),
      summary:summary?.id===item.readerId&&item.status==='saved'?text(summary?.summary):'',
      readingProgress:number(item.readingProgress),duration:number(item.durationSeconds)};
  }
  return [...rows.values()].sort((a,b)=>(b.savedAt||'').localeCompare(a.savedAt||'')||a.id.localeCompare(b.id));
}

export function selectSections(item,selected,{includeSupplemental=false}={}) {
  if (item.supplemental && !includeSupplemental && !selected.some(key=>Object.hasOwn(item,key))) return null;
  const record={};
  for (const [key,value] of Object.entries(item)) {
    if (metadata.has(key)||viewingFields.has(key)&&selected.includes('history')||
        allSections.includes(key)&&selected.includes(key)) record[key]=value;
  }
  const sources=supplementalSources.get(item);
  if (sources) Object.assign(record,sources[selected.find(key=>Object.hasOwn(sources,key))]);
  return record;
}
// Match the original text so the resulting offsets still refer to the
// transcript's UTF-16 cues. Case conversion can change the string length.
export function literalSearch(query) {
  return new RegExp(query.trim().replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&'),'giu');
}
export function searchHit(row,query) {
  const pattern=literalSearch(query);
  const fields=[['title',row.title],['author',row.author],['category',row.category],['summaries',row.summaries?.text],
    ['notes',row.notes],['transcripts',row.transcripts?.text],['reader',row.reader?.title],
    ['reader',row.reader?.author],['reader',row.reader?.summary],...(row.reader?.tags||[]).map(t=>['reader',t]),
    ...(row.lists?.memberships||[]).map(l=>['lists',l.name]),
    ...(row.chats||[]).flatMap(c=>[['chats',c.question],['chats',c.answer],['chats',c.quote]]),
    ...(row.takeaways||[]).map(t=>['takeaways',t.text]),['id',row.id]];
  for (const [field,value] of fields) {
    if (typeof value!=='string') continue;
    const match=pattern.exec(value);
    if (match) return {field,match};
  }
}
export function matches(row,filters={}) {
  const {ids,query,list,author,category,after,before,status,has}=filters;
  if (ids && !ids.includes(row.id) || list && !row.lists?.memberships.some(l=>l.id===list) ||
      author && row.author!==author || category && row.category!==category) return false;
  if (after && (!row.savedAt || row.savedAt<after) || before && (!row.savedAt || row.savedAt>=before)) return false;
  if (has && !has.every(key=>key==='summaries'?row.summaries?.text:
    key==='lists'?row.lists?.memberships?.length||row.lists?.queuePosition:row[key])) return false;
  if (status==='queued'?!row.lists?.queuePosition:status==='watched'?!row.watched:
      status==='unwatched'?row.watched||row.archived||row.supplemental:status==='archived'?!row.archived:
      status==='active'?row.archived||row.supplemental:status==='watching'?!row.watching:
      status==='reader'?!row.reader:status && status!==row.status) return false;
  if (filters.categories?.length && !filters.categories.includes(row.category||'Uncategorised')) return false;
  if (filters.lists?.length && !row.lists?.memberships.some(l=>filters.lists.includes(l.id))) return false;
  return !query || !!searchHit(row,query);
}
export function select(records,selected,filters) {
  return records.map(row=>selectSections(row,selected)).filter(row=>row&&matches(row,filters));
}
export function timedLines(source) {
  const {text:content,cues=[]}=source||{};
  if (!content) return [];
  const out=[];
  if (!cues.length) return [{time:null,text:content}];
  if (cues[0][0]) out.push({time:null,text:content.slice(0,cues[0][0]).trim()});
  for (const [i,[offset,time]] of cues.entries()) {
    const line=content.slice(offset,cues[i+1]?.[0]).trim();
    if (line) out.push({time,text:line});
  }
  return out;
}

// Use the original playback clock. Rebuild the text and UTF-16 offsets so
// every format, including JSON, contains only cues in [start, end).
export function captionExcerpt(row,start=0,end=undefined) {
  if (!Number.isSafeInteger(start) || start<0 ||
      (end!==undefined && (!Number.isSafeInteger(end) || end<=start))) throw Error('invalid_range');
  const parts=[],cues=[];
  let length=0;
  for(const {time,text} of timedLines(row.transcripts)) {
    if (time===null || time<start || (end!==undefined && time>=end)) continue;
    if (parts.length) length++;
    cues.push([length,time]);
    length+=text.length;
    parts.push(text);
  }
  if (!cues.length) throw Error('empty_range');
  const {id,url,title,author,duration}=row;
  return {id,url,title,author,duration,transcripts:{text:parts.join(' '),cues,start,...(end===undefined?{}:{end})}};
}
