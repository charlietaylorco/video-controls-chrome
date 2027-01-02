import {timedLines,allSections} from './records.mjs';

export const formats=Object.freeze({
  md:['Markdown','text/markdown'],zip:['Markdown folder (.zip)','application/zip'],
  txt:['Plain text','text/plain'],json:['JSON','application/json'],jsonl:['JSON Lines','application/x-ndjson'],
  csv:['CSV spreadsheet','text/csv'],vtt:['WebVTT captions','text/vtt'],srt:['SRT captions','application/x-subrip']
});
const two=n=>String(Math.floor(n)).padStart(2,'0');
const clock=t=>[...(t>=3600?[Math.floor(t/3600)]:[]),two(t%3600/60),two(t%60)].join(':');
const stamp=(url,time)=>'['+clock(time)+']('+url+'&t='+time+'s)';
const clean=value=>String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/\r\n?/g,'\n');
const escape=raw=>clean(raw).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/[\\*_\[\]\x60~#!|]/g,'\\$&').replace(/^([ \t]*)([-+]|[0-9]{1,9}[.)])(?=\s)/gm,'$1\\$2');
const oneLine=raw=>clean(raw).replace(/\s+/g,' ').trim();
function documentFor(row,markdown=true) {
  const title=oneLine(row.title||row.id),url=row.url;
  const e=markdown?escape:clean;
  const link=time=>markdown?stamp(url,time):clock(time)+' '+url+'&t='+time+'s';
  const out=[(markdown?'# ':'')+e(title),'',markdown?'[Watch on YouTube]('+url+')':url];
  const metadata=[
    row.author&&e(row.author),row.category&&e(row.category),row.savedAt&&'Saved '+row.savedAt.slice(0,10),
    row.duration&&clock(row.duration),row.rating&&e(row.rating),row.watched?'Watched':row.watching?'Watching':'',
    row.archived?'Archived':'',row.resumeSeconds?'Resume at '+link(row.resumeSeconds):'',
    row.lists?.memberships?.map(l=>e(l.name)).join(', '),row.lists?.queuePosition&&'Queue #'+row.lists.queuePosition
  ].filter(Boolean);
  if (metadata.length) out.push('',metadata.join(' · '));
  function section(name,lines) {
    if (!lines?.length) return;
    out.push('',(markdown?'## ':'')+name,'',...lines);
  }
  if (row.summaries?.text) {
    let point=-1;
    const analysis=row.summaries.analysis;
    section('Summary',row.summaries.text.split('\n').map(line=>{
      if (!/^\s*[-*•–—]\s+/.test(line)) return e(line);
      const at=analysis?.times?.[++point];
      return '- '+(Number.isInteger(at)&&at>=0?link(at)+' ':'')+e(line.replace(/^\s*[-*•–—]\s+/,''));
    }));
    if (analysis) section('Analysis',[analysis.watch,analysis.why,analysis.promotion?.reason,
      ...(analysis.actions||[])].filter(Boolean).map(item=>'- '+e(item)));
  }
  if (row.notes) section('Scratchpad',row.notes.split('\n').map(line=>{
    const match=line.match(/^\s*(?:(\d+):)?([0-5]?\d):([0-5]\d)(?=\s|$)/);
    return match ? link(Number(match[1]||0)*3600+Number(match[2])*60+Number(match[3]))+e(line.slice(match[0].length)):e(line);
  }));
  section('Takeaways',row.takeaways?.map(item=>'- ['+(item.done?'x':' ')+'] '+
    (Number.isInteger(item.seconds)?link(item.seconds)+' ':'')+e(item.text)));
  section('Chat',row.chats?.flatMap(turn=>{
    const answer=e(turn.answer||turn.plain).replace(/\\\[P(\d+)\\\]/g,(match,n)=>
      Number.isInteger(turn.citations?.[n])?link(turn.citations[n]):match);
    return [(markdown?'### ':'Question · ')+e(turn.question),'',...(turn.quote?[(markdown?'> ':'')+e(turn.quote),'']:[]),answer,''];
  }));
  if (row.reader) section('Reader',[row.reader.location,...row.reader.tags,row.reader.summary].filter(Boolean).map(e));
  section('Viewing history',row.history?.map(visit=>'- '+e(visit.start)+' · '+e(visit.source)+
    (visit.parts.length?' · '+visit.parts.map(p=>clock(p.from)+'–'+clock(p.to)+' at '+p.rate+'×').join(', '):'')));
  section('Transcript',timedLines(row.transcripts).map(({time,text})=>
    (time===null?'':link(time)+' ')+e(text)+(markdown?'  ':'')));
  return out.join('\n').trimEnd()+'\n';
}
function captions(row,vtt) {
  const out=vtt?['WEBVTT','']:[];
  const lines=timedLines(row.transcripts).filter(c=>c.time!==null);
  const fmt=n=>two(n/3600)+':'+two(n%3600/60)+':'+two(n%60)+(vtt?'.':',')+'000';
  if (!lines.length) throw Error('no_timing');
  const groups=[];
  for (const cue of lines) {
    if (groups.at(-1)?.time===cue.time) groups.at(-1).text+=' '+cue.text;
    else groups.push(cue);
  }
  groups.forEach(({time,text},i)=>{
    const end=groups[i+1]?.time||Math.min(time+6,row.duration||time+6,row.transcripts.end??Infinity);
    if (!vtt) out.push(String(i+1));
    out.push(fmt(time)+' --> '+fmt(Math.max(time+1,end)),oneLine(text).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),'');
  });
  return out.join('\n')+'\n';
}
// Quoting a cell alone does not stop spreadsheet apps evaluating formulas.
const csvCell=value=>{
  const raw=clean(value);
  return '"'+(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(raw)?"'":'')+raw.replace(/"/g,'""')+'"';
};
function csv(rows,selected) {
  const keys=['id','url','title','author','savedAt','publishedAt','category','duration','status',
    'watched','watching','archived','rating','resumeSeconds','lastPlayedAt','completedAt',
    ...allSections.filter(key=>selected?selected.includes(key):rows.some(row=>Object.hasOwn(row,key)))];
  const cell=(row,k)=>{
    const value=row[k];
    if (k==='summaries'||k==='transcripts') return csvCell(value?.text);
    return csvCell(typeof value==='object'&&value!==null?JSON.stringify(value):value);
  };
  return [keys.join(','),...rows.map(row=>keys.map(key=>cell(row,key)).join(','))].join('\r\n')+'\r\n';
}
export function formatted(records,kind='md',selected) {
  switch(kind) {
    case 'json': return JSON.stringify(records,null,2)+'\n';
    case 'jsonl': return records.map(r=>JSON.stringify(r)).join('\n')+'\n';
    case 'csv': return csv(records,selected);
    case 'md': case 'txt': return records.map(r=>documentFor(r,kind==='md')).join(kind==='md'?'\n---\n\n':'\n\n');
    case 'vtt': case 'srt':
      if (records.length!==1) throw Error('one_video');
      return captions(records[0],kind==='vtt');
    default: throw Error('format');
  }
}
// Store-only ZIPs avoid third-party code, network requests and decompression
// dependencies. Stable ID-only paths remain unique even when titles collide.
const enc=new TextEncoder();
const crcTable=Array.from({length:256},(_,i)=>{
  for(let bit=0;bit<8;bit++) i=i&1?(i>>>1)^0xedb88320:i>>>1;
  return i>>>0;
});
function crc32(data) {
  let n=-1;
  for (const byte of data) n=(n>>>8)^crcTable[(n^byte)&255];
  return (n^-1)>>>0;
}
function header(size,fields) {
  const view=new DataView(new ArrayBuffer(size));
  for (const [offset,value,width] of fields)
    width===4?view.setUint32(offset,value,true):view.setUint16(offset,value,true);
  return view.buffer;
}
export function zipFiles(entries) {
  const contents=[],directory=[];
  const names=new Set();
  let offset=0,dirSize=0,count=0;
  for (const [name,source] of entries) {
    if (count>=65534 || name.length>65535) throw Error('too_many');
    if (names.has(name) || !/^(?:[\w-]+\/)*[\w-]+\.[\w-]+$/.test(name)) throw Error('format');
    names.add(name);
    const path=enc.encode(name),bytes=source instanceof Uint8Array?source:enc.encode(source),crc=crc32(bytes);
    const size=30+path.length+bytes.length;
    if (offset+size+dirSize+46+path.length+22>=0xffffffff) throw Error('too_many');
    const fields=[[4,20],[6,2048],[12,33],[14,crc,4],[18,bytes.length,4],[22,bytes.length,4],[26,path.length]];
    contents.push(header(30,[[0,0x04034b50,4],...fields]),path,bytes);
    directory.push(header(46,[[0,0x02014b50,4],[4,20],...fields.map(([at,v,w])=>[at+2,v,w]),[42,offset,4]]),path);
    dirSize+=46+path.length;
    offset+=size;
    count++;
  }
  return new Blob([...contents,...directory,header(22,[[0,0x06054b50,4],[8,count],[10,count],[12,dirSize,4],[16,offset,4]])],
    {type:'application/zip'});
}
function* documents(records) {
  const index=['# Watchlater',''];
  for(const row of records) {
    if (!/^[\w-]{11}$/.test(row.id)) throw Error('format');
    const filename=row.id+'.md';
    index.push('- ['+escape(oneLine(row.title||row.id))+']('+filename+')');
    yield [filename,documentFor(row)];
  }
  yield ['index.md',index.join('\n')+'\n'];
}
export function zip(records) {
  if (records.length>65533) throw Error('too_many');
  return zipFiles(documents(records));
}
export function exportBlob(rows,kind='md') {
  if (kind==='zip') return zip(rows);
  return new Blob([formatted(rows,kind)],{type:formats[kind][1]+'; charset=utf-8'});
}
