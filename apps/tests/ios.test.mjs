import test from 'node:test';
import assert from 'node:assert/strict';
import '../../luna-service.js';
import {captionPage,librarySearch} from '../web/ios.mjs';

test('native library search limits excerpts, links only timed bullets and never returns source rows',async()=>{
  const id='abcdefghijk',prefix='🌲'+'a'.repeat(47);
  const db=async()=>[{id,savedAt:1,title:'Ice fields',summary:'- '+prefix+'Northern lights\n- Elsewhere\n'+
    'z'.repeat(900)+' private tail',insights:{times:[42,null]},job:'private job'}];
  const calls=[];
  db.search=async({source})=>{calls.push(source);return {matches:[]};};
  const {matches}=await librarySearch(db,'summaries','northern');
  assert.deepEqual(calls,[]);
  assert.equal(matches[0].source,'summaries');
  assert.equal(matches[0].seconds,42);
  assert.ok(matches[0].text.isWellFormed());
  assert.doesNotMatch(JSON.stringify(matches),/private/);
  assert.equal((await librarySearch(db,'all','ice elsewhere')).matches[0].seconds,undefined);
  assert.deepEqual(calls,['notes','transcripts']);
  assert.deepEqual((await librarySearch(db,'summaries','ice')).matches,[]);
  await assert.rejects(librarySearch(db,'all',''),/invalid/);
  await assert.rejects(librarySearch(db,'personal','private'),/invalid/);
});

test('iOS transcript search keeps literal matches, emoji, original line IDs and zero-second cues across pages',()=>{
  const source={content:'',cues:[]};
  for(let i=0;i<191;i++) {
    source.cues.push([source.content.length,i*2]);
    source.content+='⛰ '+(i%2?'sea':'[ICE].')+' '+i+' ';
  }
  const first=captionPage(source,'[ice].');
  assert.equal(first.lines.length,80);
  assert.equal(first.count,96);
  assert.equal(first.next,80);
  assert.deepEqual(first.lines[0],{id:0,time:0,text:'⛰ [ICE]. 0'});
  const last=captionPage(source,'[ice].',first.next);
  assert.equal(last.next,null);
  assert.equal(last.lines.length,16);
  assert.equal(last.lines[0].time,320);
  assert.equal(last.lines[0].id,160);
  assert.equal(captionPage(source,'.*').count,0);
  assert.throws(()=>captionPage(source,'',-1));
});
test('long untimed imports pass through the native transcript reader without splitting Unicode pairs',()=>{
  const content='İ'.repeat(139)+'🧊💦'.repeat(35000)+'🌄';
  const source={content,cues:[]};
  let index=0;
  const lines=[];
  do {
    const {lines:page,next}=captionPage(source,'',index);
    lines.push(...page);
    index=next;
  } while(index!==null);
  assert.ok(lines.length>80);
  assert.ok(lines.every(l=>l.time===null && l.text.isWellFormed() && l.text.length<=1000));
  assert.equal(lines.map(l=>l.text).join(''),content);
  const result=captionPage(source,'🌄').lines[0];
  assert.ok(result.text.endsWith('🌄') && result.text.isWellFormed());
});
