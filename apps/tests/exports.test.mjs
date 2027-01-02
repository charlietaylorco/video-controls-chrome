import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {libraryView,select,allSections,videoURL,timedLines,captionExcerpt} from '../web/records.mjs';
import {formatted,zip,zipFiles} from '../web/formats.mjs';
import {extensionPackage} from '../../scripts/build-extension.mjs';
import {parseTranscript} from '../web/transcripts.mjs';

const id='abcdefghijk',url=videoURL(id),other='_-234567890';
const secret='CREDENTIAL_NEVER_EXPORT';
const fixture=()=>({
  local:{readerToken:secret,raindropToken:secret,chatPrompt:secret,recentSavesCloud:{token:secret},summariesQueue:[{id,savedAt:82}]},
  sync:{token:secret},
  luna:{
    videos:[[id,{id,title:'=SUM(A1,B4)',author:'Mira',summary:'The field\n- Light at dawn',videoUrl:url,
      insights:{times:[18],why:'A quiet dawn',token:secret},status:'ready',lists:['a'],savedAt:82,job:secret}],
      [other,{id:other,title:'<iframe> [click](javascript:secret)',author:'Other',archived:true,savedAt:10}]],
    library:[['lists',[{id:'a',name:'Outside',token:secret}]],['scratchpad:'+id,{text:'0:21 – save this',token:secret}],
       ['transcript:'+id,{content:'Early sun 🌞',cues:[[0,2],[6,9]],token:secret}],
       ['chat:'+id,{turns:[{question:'When?',answer:'Now [P0]',citations:{0:2,token:secret},raw:secret}]}],
       ['takeaways',[{text:'Look again',videoUrl:url,token:secret}]],['unexpected',secret]],
    history:[['visit',{id,session:'visit',start:1,end:46,parts:[{from:1,to:11,rate:2}],token:secret}]]},
  reader:{items:[[url,{title:'Reader',author:'Mira',status:'saved',readerId:'id',token:secret}]],
    summaries:[[url,{id:'id',summary:'From Reader',token:secret}]],meta:[['token',secret]]}
});
test('a caption excerpt keeps absolute time but omits untimed text, other sections and cues outside the interval',()=>{
  const source=libraryView(fixture())[0];
  source.transcripts={text:'private alpha 🌙 Moon Last secret',cues:[[8,2],[14,3],[17,4],[22,4],[27,9]]};
  const copy=structuredClone(source),excerpt=captionExcerpt(source,3,9);
  assert.deepEqual(source,copy);
  assert.deepEqual(excerpt.transcripts,{text:'🌙 Moon Last',cues:[[0,3],[3,4],[8,4]],start:3,end:9});
  for (const format of ['md','txt','json','jsonl','csv','srt','vtt']) {
    const file=formatted([excerpt],format);
    assert.match(file,/🌙/);
    assert.match(file,/Moon/);
    assert.doesNotMatch(file,/private|alpha|secret|The field|Revisit|Look again|From Reader|When/);
  }
  assert.match(formatted([excerpt],'vtt'),/00:00:04\.000 --> 00:00:09\.000\nMoon Last/);
  assert.match(formatted([excerpt],'md'),/\[00:03\].*t=3s/);
  assert.throws(()=>captionExcerpt(source,9,9),/invalid_range/);
  assert.throws(()=>captionExcerpt(source,0,2),/empty_range/);
  assert.throws(()=>captionExcerpt({transcripts:{text:'private'}},0),/empty_range/);
});
test('content is opt-in by section and the portable view omits every provider and storage credential',()=>{
  const rows=libraryView(fixture());
  assert.ok(!JSON.stringify(rows).includes(secret));
  assert.equal(rows[0].reader.summary,'From Reader');
  assert.equal(rows[0].lists.queuePosition,1);
  assert.deepEqual(select(rows,['notes'],{query:'save this'}).map(r=>r.id),[id]);
  assert.deepEqual(select(rows,['summaries'],{query:'save this'}),[]);
  assert.equal(select(rows,allSections,{status:'active',author:'Mira',list:'a'})[0].id,id);
  assert.equal(select(rows,allSections,{status:'archived'})[0].id,other);
  assert.deepEqual(select(rows,['summaries'],{query:'early sun'}),[]);
  for (const kind of ['md','txt','csv','json','jsonl']) {
    const output=formatted(select(rows,['summaries'],{}),kind);
    assert.ok(!output.includes(secret)&&!output.includes('save this')&&!output.includes('When?')&&!output.includes('From Reader'));
  }
});
test('a selected source cannot expose a separate viewing session or orphaned takeaway',()=>{
  const data=fixture();
  const orphan=videoURL(other);
  data.luna.videos.pop();
  Object.assign(data.luna.videos[0][1],{lastPlayedAt:200,completedAt:300,resumeSeconds:21,resumeDuration:1300});
  data.luna.library.find(([key])=>key==='takeaways')[1].push({videoUrl:orphan,title:'Private title',savedAt:100});
  data.luna.history.push(['orphan',{id:other,session:'Private session',title:'Private history',start:400}]);
  data.reader.items.push([orphan,{title:'Only from Reader',status:'saved',savedAt:500}]);
  const rows=libraryView(data);
  const limited=select(rows,['reader'],{});
  const item=limited.find(row=>row.id===other);
  assert.equal(item.title,'Only from Reader');
  assert.equal(item.status,'reader');
  assert.equal(item.savedAt,new Date(500).toISOString());
  assert.doesNotMatch(JSON.stringify(limited),/Private|lastPlayedAt|resumeSeconds|resumeDuration|completedAt/);
  assert.equal(select(rows,['history'],{ids:[id]})[0].resumeSeconds,21);
  assert.equal(select(rows,['history'],{ids:[other]})[0].title,'Private history');
  assert.equal(select(rows,['notes'],{ids:[other]}).length,0);
});
test('Markdown preserves time links, notes, citations and resists embedded HTML and injected links',()=>{
  const data=formatted(libraryView(fixture()),'md');
  assert.ok(data.includes('[00:18]('+url+'&t=18s)'));
  assert.ok(data.includes('[00:21]('+url+'&t=21s)'));
  assert.ok(data.includes('Now [00:02]('+url+'&t=2s)'));
  assert.ok(data.includes('[00:09]('+url+'&t=9s) sun 🌞'));
  assert.ok(!data.includes('<iframe>')&&!data.includes('[click](javascript:'));
  const csv=formatted(libraryView(fixture()),'csv');
  assert.ok(csv.includes("\"'=SUM(A1,B4)\""));
  assert.deepEqual(formatted(libraryView(fixture()),'jsonl').trim().split('\n').map(s=>JSON.parse(s)),
    JSON.parse(formatted(libraryView(fixture()),'json')));
});
test('the Chrome release archive contains only extension resources with byte-identical icons and scripts',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'extension-package-'));
  try {
    const {bytes,entries,sha256}=await extensionPackage();
    assert.equal((await extensionPackage()).sha256,sha256);
    const path=join(dir,'extension.zip');
    writeFileSync(path,bytes);
    const files=execFileSync('unzip',['-Z1',path],{encoding:'utf8'}).trim().split('\n');
    assert.deepEqual(files,entries.map(([name])=>name));
    for (const name of ['manifest.json','icons/watchlater-128.png','apps/web/exports.mjs','scripts/youtube-chat.txt','watchlater-captions.js'])
      assert.deepEqual(execFileSync('unzip',['-p',path,name]),new Map(entries).get(name));
    assert.equal(files.some(name=>/^(?:\.|apps\/(?!web\/)|tests\/)|(?:backup|token|cred)\.(?:json|env)$/.test(name)),false);
    for (const name of ['..','../notes.md','/private.txt','folder/../../old.md','unsafe\\file.js'])
      assert.throws(()=>zipFiles([[name,'']]));
    assert.throws(()=>zipFiles([['index.md',''],['index.md','']]));
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('an independent unzip reads a valid archive with stable Markdown file names and a linked index',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'watchlater-export-'));
  try {
    const path=join(dir,'notes.zip');
    writeFileSync(path,new Uint8Array(await zip(libraryView(fixture())).arrayBuffer()));
    const unzip=(...args)=>execFileSync('unzip',args,{encoding:'utf8'});
    assert.match(unzip('-t',path),/No errors/);
    assert.match(unzip('-p',path,'index.md'),/abcdefghijk\.md/);
    assert.match(unzip('-p',path,id+'.md'),/Look again/);
    assert.throws(()=>zip([{id:'../outside'}]));
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('WebVTT and SRT retain whole-second cue offsets and Unicode across reimport',()=>{
  const row=libraryView(fixture())[0];
  for (const kind of ['vtt','srt']) {
    const body=formatted([row],kind);
    assert.deepEqual(parseTranscript(body),{content:row.transcripts.text,cues:row.transcripts.cues});
    assert.throws(()=>formatted([row,row],kind),/one_video/);
  }
  const pasted=parseTranscript('1:03\nAn early morning\n[1:04] 🌲\n2:05:01 Another day');
  assert.deepEqual(timedLines({text:pasted.content,cues:pasted.cues}).map(l=>l.time),[63,64,7501]);
  assert.throws(()=>parseTranscript('02:05 later\n01:00 earlier'),/timestamps/);
  assert.throws(()=>parseTranscript('WEBVTT\n\nNOTE missing'),/empty_transcript/);
});
