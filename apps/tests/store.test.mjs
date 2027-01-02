import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import '../../backup.js';
import '../../luna-insights.js';
import '../../luna-service.js';
import '../../reader-core.js';
import '../../reader-service.js';
import '../../reader-watch-core.js';
import '../../reader-watch-store.js';
import '../../luna-history.js';
import { Sync } from '../web/sync.mjs';
import { importPlan } from '../web/import-videos.mjs';
import { checkDeviceStorage,identity,openStore,forget } from '../web/store.mjs';

const {IDBFactory,IDBKeyRange}=createRequire(import.meta.url)('fake-indexeddb');
Object.assign(globalThis,{indexedDB:new IDBFactory(),IDBKeyRange});
const video='abcdefghijk', url='https://www.youtube.com/watch?v='+video;
test('the key storage preflight is independent of the signed-in account',async()=>{
  const account={id:crypto.randomUUID()};
  await identity(account);
  await checkDeviceStorage();
  assert.deepEqual(await identity(),account);
  await identity(null);
});
async function devices(t) {
  const frames=[];
  const cloud={
    status:async()=>({first:frames.findLast(f=>f.frame.kind!=='patch')?.frame.rev||0,head:frames.length,bytes:2,maxBytes:100}),
    get:async rev=>structuredClone(frames[rev-1]),
    async send(status,kind,rows,upload) {
      if (status.head!==frames.length) throw Object.assign(Error(),{code:'changed'});
      frames.push(structuredClone({frame:{kind,rev:frames.length+1,upload},rows}));
      if (this.failAfterCommit) {this.failAfterCommit=false;throw Error('interrupted');}
      return cloud.status();
    }
  };
  async function device() {
    const account={id:crypto.randomUUID()};
    const store=await openStore(account);
    t.after(async()=>{store.close();await forget(account);});
    const db=MVSLuna.storage(indexedDB,null,store.luna);
    const reader=MVSReaderWatchStore.create({connection:store.reader});
    const profile={...store,version:'1.34.0'};
    return {account,store,db,reader,profile,sync:new Sync(account,store,{cloud})};
  }
  return {a:await device(),b:await device(),cloud,frames};
}
async function snapshot(d){
  const {createdAt,...content}=await MVSBackup.capture(d.profile);
  return content;
}
test('Reader sees callback failures on its own account and never writes to the browser runtime',async t=>{
  const {a,b}=await devices(t);
  const {runtime,storage}=a.store;
  const reader=MVSReaderService.create({storage:storage.local,runtime});
  await reader.remember(url,'doc-one',()=>({[url]:1}));
  assert.equal((await reader.savedState(url)).saved,true);
  assert.deepEqual(await b.store.storage.local.get('readerSavedUrls'),{});
  a.store.close();
  await assert.rejects(reader.savedState(url),/storage_error/);
  await new Promise(resolve=>storage.local.set({readerSavedUrls:{}},()=>{
    assert.ok(runtime.lastError);
    assert.equal(b.store.runtime.lastError,undefined);
    resolve();
  }));
  assert.equal(runtime.lastError,undefined);
});
const seed=async d=>{
  await d.db(video,()=>({id:video,videoUrl:url,job:'one',savedAt:2,summary:'A snowfield',status:'ready',cleared:undefined}));
  await d.db.chat(video,'one',{transcript:{content:'Glacier 🧊\n'.repeat(5000),cues:[[0,0]]}});
  await d.store.storage.local.set({readerToken:'offline',summaryPrompt:'雪'});
  await d.store.storage.sync.set({ytListsHideShorts:true});
  await d.reader.recordSave(url,'test',{title:'Ice'});
  await d.reader.verify(url,{videoUrl:url,id:'test',summary:'In the mountains',location:'later',tags:[]});
};
test('actual Luna and Reader services sync incremental changes, cleared fields and deletions on two devices',async t=>{
  const {a,b,frames}=await devices(t);
  await seed(a);
  assert.ok((await a.store.status()).pending>0);
  await a.sync.sync();
  await b.sync.sync();
  assert.deepEqual(await snapshot(b),await snapshot(a));
  await a.db(video,row=>({...row,rating:'useful'}));
  await b.db(video,row=>({...row,watched:true}));
  await Promise.all([a.sync.sync(),b.sync.sync()]);
  await a.sync.sync(); await b.sync.sync();
  assert.equal((await a.db(video)).rating,'useful');
  assert.equal((await a.db(video)).watched,true);
  assert.equal(frames[1].rows.length,1);
  assert.deepEqual(await snapshot(b),await snapshot(a));
  await b.db(video,()=>null);
  await b.store.storage.local.remove('readerToken');
  await b.sync.sync(); await a.sync.sync();
  assert.equal(await a.db(video),undefined);
  assert.deepEqual(await snapshot(b),await snapshot(a));
});
test('background sync flushes edits, but leaving the page hands queued writes to the next session',async t=>{
  const {a,b,cloud,frames}=await devices(t);
  const win=globalThis.window=new EventTarget(),doc=globalThis.document=new EventTarget();
  t.after(()=>{a.sync.stop();delete globalThis.window;delete globalThis.document;});
  a.sync.watch();
  const visibility=hidden=>{
    doc.hidden=hidden;
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  await seed(a);
  a.sync.schedule(60000);
  visibility(true);
  await a.sync.active;
  assert.equal(frames.length,1);
  visibility(false);
  await a.sync.active;
  await a.store.storage.sync.set({firstSpeed:1.75});
  a.sync.schedule(60000);
  // WebKit can send pagehide before its final visibilitychange. Starting a
  // fetch at that point leaves a cancelled request in a dying document.
  win.dispatchEvent(new Event('pagehide'));
  visibility(true);
  await a.sync.active;
  assert.equal(frames.length,1);
  assert.ok((await a.store.status()).pending);
  await new Sync(a.account,a.store,{cloud}).sync();
  await b.sync.sync();
  assert.deepEqual(await b.store.storage.sync.get(['firstSpeed']),{firstSpeed:1.75});
});
async function review(attempt) {
  let error;
  await assert.rejects(attempt,e=>{error=e;return e.code==='conflict';});
  return {rev:error.rev,choices:error.conflicts.map(item=>({...item,choice:'remote'}))};
}
test('conflicting edits stay local until the owner chooses which copy to keep',async t=>{
  const {a,b}=await devices(t);
  await seed(a);
  await a.sync.sync(); await b.sync.sync();
  const write=(d,text)=>new Promise((resolve,reject)=>{
    const tx=d.store.luna.transaction('library','readwrite');
    tx.oncomplete=resolve; tx.onabort=()=>reject(tx.error);
    tx.objectStore('library').put({text,revision:text},'scratchpad:'+video);
  });
  await write(a,'Mac'); await write(b,'Phone'); await a.sync.sync();
  const first=await review(b.sync.sync());
  const note=async d=>(await snapshot(d)).luna.library.find(([key])=>key.startsWith('scratchpad:'))[1].text;
  assert.equal(await note(a),'Mac');assert.equal(await note(b),'Phone');
  first.choices[0].choice='local';
  await b.sync.sync(first);await a.sync.sync();
  assert.equal(await note(a),'Phone');
  await write(a,'A'); await write(b,'B'); await a.sync.sync();
  const second=await review(b.sync.sync());
  await b.sync.sync(second);
  assert.equal(await note(b),'A');
});
test('sync decisions cover only reviewed values and can differ per entry, including removals',async t=>{
  const {a,b}=await devices(t);
  const desktop=a.store.storage.local, phone=b.store.storage.local;
  await desktop.set({one:'old',two:'old',three:'old'});
  await a.sync.sync(); await b.sync.sync();
  await desktop.set({one:'cloud',three:'cloud'});
  await desktop.remove('two');
  await phone.set({one:'local',two:'local'});
  await a.sync.sync();
  const first=await review(b.sync.sync());
  assert.equal(first.choices.length,2);
  // A new tab edits a value after the owner opened the review sheet.
  await phone.set({one:'new draft'});
  const second=await review(b.sync.sync({...first,choice:'remote'}));
  assert.equal(second.choices.length,2);
  assert.deepEqual(await phone.get(null),{one:'new draft',two:'local',three:'old'});
  // Another conflict appearing in the same incoming frame needs review too.
  await phone.set({three:'another edit'});
  const third=await review(b.sync.sync(second));
  assert.equal(third.choices.length,3);
  third.choices.find(item=>item.key==='one').choice='local';
  await b.sync.sync(third); await a.sync.sync();
  assert.deepEqual(await phone.get(null),{one:'new draft',three:'cloud'});
  assert.deepEqual(await desktop.get(null),await phone.get(null));
});
test('lost acknowledgements and new edits survive a browser restart',async t=>{
  const {a,b,cloud}=await devices(t);
  await seed(a);
  cloud.failAfterCommit=true;
  await assert.rejects(a.sync.sync(),/interrupted/);
  await a.store.storage.local.set({summaryPrompt:'After the interrupted upload'});
  a.store.close();
  const store=await openStore(a.account);
  try {
    await new Sync(a.account,store,{cloud}).sync();
    await b.sync.sync();
    assert.equal((await b.store.storage.local.get('summaryPrompt')).summaryPrompt,'After the interrupted upload');
    assert.equal((await store.status()).pending,0);
  } finally {store.close();}
});
test('verified import replaces all extension data, retains app credentials and rejects stale previews',async t=>{
  const {a,b}=await devices(t);
  const empty=await MVSBackup.capture(a.profile);
  await seed(a);
  const original=await MVSBackup.capture(a.profile);
  await b.store.personal.set({provider:'configured'});
  await b.sync.sync();
  await assert.rejects(b.sync.replace(original,0),{code:'changed'});
  await b.sync.replace(original,1);
  assert.deepEqual(await snapshot(b),await snapshot(a));
  await b.sync.replace(empty,2);
  assert.equal((await b.store.personal.get(null)).provider,'configured');
  assert.equal((await snapshot(b)).luna.videos.length,0);
  await assert.rejects(a.sync.sync(),{code:'conflict'});
});
test('a downloaded empty library can reopen offline, while a failed first download cannot',async t=>{
  const {a,b,cloud}=await devices(t);
  await a.sync.sync();
  cloud.status=async()=>{throw Error('offline')};
  await assert.rejects(b.sync.sync(),/offline/);
  assert.equal((await b.store.status()).initialized,false);
  a.store.close();
  const local=await openStore(a.account);
  try {
    assert.deepEqual(await local.status(),{rev:0,pending:0,initialized:true});
    await local.apply({rev:1,kind:'checkpoint'},[['local','speed',1.5]]);
    await local.confirmEmpty();
    assert.equal((await local.status()).rev,1);
  } finally {local.close();}
});
test('a web restore replaces provider keys only on request and never restores agent access',async t=>{
  const {a,b}=await devices(t);
  const empty=await MVSBackup.capture(a.profile);
  await a.store.personal.set({openai:'original',creator:'temporary','agent:old':'private',translateCaptions:true});
  await a.sync.sync();
  await a.sync.replace(empty,1);
  await b.sync.sync();
  assert.deepEqual(await b.store.personal.get(null),{openai:'original',creator:'temporary',translateCaptions:true});
  await a.sync.replace({...empty,web:{translateCaptions:false}},2);
  await b.sync.sync();
  assert.deepEqual(await b.store.personal.get(null),{openai:'original',creator:'temporary',translateCaptions:false});
  await a.sync.replace({...empty,web:{translateCaptions:true,keys:{openai:'restored',youtube:'restored-video'}}},3);
  await b.sync.sync();
  assert.deepEqual(await b.store.personal.get(null),{openai:'restored',youtube:'restored-video',translateCaptions:true});
});
test('aborted local transactions never queue a partial edit',async t=>{
  const {a}=await devices(t);
  const tx=a.store.luna.transaction('library','readwrite');
  tx.objectStore('library').put({text:'partial'},'scratchpad:0');
  tx.abort();
  assert.deepEqual(await a.store.status(),{rev:0,pending:0,initialized:false});
});
test('selected imports transfer linked text through the outbox without settings, jobs, list grants or duplicate saves',async t=>{
  const {a,b}=await devices(t);
  await seed(a);
  await a.db(video,row=>({...row,title:'Snow',lists:['shortlist'],sortOnSave:true}));
  const queued='ABCDEFGHIJK',deleted='01234567890';
  for (const id of [queued,deleted]) await a.db(id,()=>({id,savedAt:3,title:id,job:id,
    status:'generating',videoUrl:'https://www.youtube.com/watch?v='+id}));
  const profile=await MVSBackup.capture(a.profile);
  profile.luna.videos.find(([id])=>id===video)[1].insights={comparisons:[{version:'other'}]};
  await b.db(deleted,()=>({id:deleted,savedAt:4,job:'old'}));
  await b.db(deleted,()=>null);
  await b.store.storage.local.set({readerToken:'current'});
  const plan=await importPlan(b.store.luna,profile);
  assert.deepEqual(plan.choices.map(c=>c.id),[queued,video]);
  assert.equal(plan.skipped,1);
  const selected=new Set([queued,video]),sections=new Set(['transcript']);
  // Another tab takes one of the IDs while the preview is open.
  await b.db(video,()=>({id:video,title:'Concurrent edit',savedAt:12,job:'edited'}));
  await assert.rejects(plan.add(selected,sections),{code:'changed'});
  assert.equal(await b.db(queued),undefined);
  assert.equal((await b.db(video)).title,'Concurrent edit');
  const next=await importPlan(b.store.luna,profile);
  await next.add(new Set([queued]),sections);
  assert.equal((await b.db(queued)).status,'saved');
  assert.equal((await b.store.storage.local.get('readerToken')).readerToken,'current');
  const {a:source,b:other}=await devices(t);
  const fresh=await importPlan(source.store.luna,profile);
  assert.equal(await fresh.add(new Set([video]),sections),1);
  await source.sync.sync(); await other.sync.sync();
  const row=await other.db(video);
  assert.equal(row.title,'Snow');
  assert.equal(row.summary,'A snowfield');
  assert.deepEqual(row.insights.comparisons,[]);
  assert.deepEqual(row.lists,[]);
  assert.equal(row.sortOnSave,false);
  assert.match((await other.db.transcript(video,row.job)).content,/Glacier/);
  assert.equal((await other.db.sidebar(video)).text,'');
  assert.equal(await other.db(queued),undefined);
  assert.deepEqual(await other.store.storage.local.get(null),{});
  assert.deepEqual((await snapshot(other)).reader.items,[]);
  assert.deepEqual(await snapshot(other),await snapshot(source));
});
