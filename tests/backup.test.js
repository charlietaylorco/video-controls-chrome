const { test } = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const backup = require('../backup');
require('../luna-service');
require('../reader-watch-store');

const password = 'portable notes and queues 🐝';
const url = 'https://www.youtube.com/watch?v=abcdefghijk';
function area(initial) {
  const values = structuredClone(initial);
  return {
    async get(key) { assert.equal(key, null); return structuredClone(values); },
    async set(patch) { Object.assign(values, structuredClone(patch)); },
    async remove(keys) { keys.forEach(key => delete values[key]); }
  };
}
async function profile(old = false) {
  const idb = new IDBFactory();
  const luna = await MVSLuna.storage(idb).open();
  const reader = await MVSReaderWatchStore.create({ indexedDB:idb }).open();
  const local = area(old ? {old:1, readerToken:'different', obsolete:true} : {});
  const sync = area(old ? {ytListsTheme:'light', unused:true} : {});
  if (old) {
    await write(luna, {videos:[[{id:'old'}]], library:[['prior', 'saved']]});
    await write(reader, {items:[[{videoUrl:'old'}]], meta:[[true,'migrated']]});
  }
  return {luna, reader, storage:{local, sync}, version:'1.33.0'};
}
function write(db, rows) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(Object.keys(rows), 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
    for (const [name, entries] of Object.entries(rows)) {
      for (const args of entries) tx.objectStore(name).add(...args);
    }
  });
}
async function fixture() {
  const source = await profile();
  await source.storage.local.set({
    readerToken:'READER_PRIVATE', raindropToken:'RAINDROP_PRIVATE',
    recentSavesCloud:{token:'DEVICE_PRIVATE', scope:'owner', phase:'paired'},
    readerSummaryJobs:{[url]:{status:'ready'}}, readerDeletedVideos:{}, raindropTags:['🎵', 'Inbox'],
    ytLists:[{name:'旧', id:'a'}], ytListsTheme:'dark', customNewSetting:[true,null,0,''],
    summariesQueue:[{id:'abcdefghijk',savedAt:19}], summaryPrompt:'\0u\n😀', chatPrompt:'hello',
    watchTimerDefaultMinutes:32
  });
  await source.storage.sync.set({ytListsTheme:'system', ytListsHideFeedVideos:true});
  await write(source.luna, {
    videos:[[{id:'abcdefghijk',job:'job',title:'測試',status:'ready',videoUrl:url,
      savedAt:19,summary:'Private summary', resumeSeconds:undefined, rating:'useful',
      extra:{test:[null, false, 0, -0, NaN, Infinity, -Infinity, undefined, '\0u', '\0', '\0\0']}}]],
    library:[
      [[{id:'a',name:'Ideas',channels:[]}],'lists'], [{text:'\0u\nPrivate notes'},'scratchpad:abcdefghijk'],
      [{turns:[{reply:'a quote " and a line\nbreak'}]},'chat:abcdefghijk'],
      [{content:'captions 🌲'.repeat(30000),cues:[[0,10]]},'transcript:abcdefghijk'],
      [[{title:'A video that was deleted'}],'takeaways'], [true,'deleted:removed'], [{days:0},'historySettings']
    ],
    history:[[{session:'visit',parts:[[1,2,3]],end:100}],[{session:'removed',removed:true,end:101}]]
  });
  await write(source.reader, {
    items:[[{videoUrl:url,savedAt:1,status:'saved',deleteVersion:{content:'retained'}}],
      [{videoUrl:url+'2',savedAt:2,status:'deleted'}]],
    summaries:[[{videoUrl:url,id:'doc',summary:'Cached',checkedAt:12}]],
    meta:[[true,'migrated']], cloudDirty:[[{videoUrl:url,updatedAt:21}]]
  });
  return source;
}
async function contents(target) {
  const {createdAt, ...saved} = await backup.capture(target);
  return saved;
}

test('content capture reads only the queue from settings and excludes Reader sync state', async () => {
  const source = await fixture();
  const {local, luna, reader} = await backup.capture(source);
  const storage = {local:{async get(key) {
    assert.equal(key, 'summariesQueue');
    return {summariesQueue:local.summariesQueue};
  }}};
  assert.deepEqual(await backup.captureContent({...source, storage}), {
    local:{summariesQueue:local.summariesQueue}, luna,
    reader:{items:reader.items, summaries:reader.summaries}
  });
});

test('all stores, inline and external keys, sync and local settings round-trip into fresh and populated profiles', async () => {
  const source = await fixture(), data = await backup.capture(source);
  const file = await backup.encrypt(data, password);
  const second = await backup.encrypt(data, password);
  assert.notDeepEqual(await file.arrayBuffer(), await second.arrayBuffer(), 'new salt and nonce on each export');
  const raw = await file.text();
  for (const text of [password,'READER_PRIVATE','RAINDROP_PRIVATE','DEVICE_PRIVATE','Private summary','Private notes']) {
    assert.equal(raw.includes(text), false);
  }
  const restored = await backup.decrypt(file, password);
  assert.deepEqual(restored, data);
  for (const old of [false, true]) {
    const target = await profile(old);
    await backup.restore(target, restored);
    assert.deepEqual(await contents(target), await contents(source));
  }
  const info = backup.describe(data);
  assert.deepEqual([info.videos, info.chats, info.notes, info.visits, info.saves, info.withTokens], [1,1,1,2,2,true]);
});

test('web recovery keys stay in the encrypted envelope and never enter Chrome storage', async () => {
  const source = await fixture(), data = await backup.capture(source);
  data.web = {translateCaptions:true, keys:{openai:'WEB_AI_PRIVATE', youtube:'WEB_VIDEO_PRIVATE', creator:'WEB_CAPTION_PRIVATE'}};
  const file = await backup.encrypt(data, password);
  assert.doesNotMatch(await file.text(), /WEB_\w+_PRIVATE/);
  const decoded = await backup.decrypt(file, password);
  assert.deepEqual(decoded, data);
  assert.equal(backup.describe(decoded).webConnections, true);
  const target = await profile();
  await backup.restore(target, decoded);
  assert.deepEqual(await contents(target), await contents(source));
  for (const keys of [{'agent:key':'bad'}, {openai:{}}, {session:'untrusted'}]) {
    assert.throws(() => backup.validate({...data,web:{translateCaptions:true,keys}}), {code:'invalid_backup'});
  }
});

test('a backup without credentials excludes all three connection tokens without modifying the source', async () => {
  const source = await fixture(), all = await contents(source);
  const file = await backup.encrypt(await backup.capture(source, false), password);
  const data = await backup.decrypt(file, password);
  assert.doesNotMatch(JSON.stringify(data), /_PRIVATE/);
  for (const key of ['readerToken','raindropToken','recentSavesCloud']) delete all.local[key];
  const target = await profile(true);
  await backup.restore(target, data);
  assert.deepEqual(await contents(target), all);
  assert.equal((await contents(source)).local.readerToken, 'READER_PRIVATE');
});

test('rejects the wrong password, damaged backups, unknown formats and legacy exports', async () => {
  const data = await backup.capture(await profile());
  await assert.rejects(backup.encrypt(data, ' '), {code:'password'});
  const file = await backup.encrypt(data, password);
  await assert.rejects(backup.decrypt(file, 'different password'), {code:'unlock'});
  const bytes = new Uint8Array(await file.arrayBuffer());
  bytes[bytes.length - 1] ^= 1;
  await assert.rejects(backup.decrypt(new Blob([bytes]),password), {code:'unlock'});
  await assert.rejects(backup.decrypt(file.slice(0,-1),password), {code:'unlock'});
  bytes[10] = 2;
  await assert.rejects(backup.decrypt(new Blob([bytes]),password), {code:'version'});
  await assert.rejects(backup.decrypt(new Blob(['{"version":1,"records":[]}']),password), {code:'invalid_backup'});
});

test('structural validation rejects missing stores, duplicate or inconsistent identities and misplaced secrets before replacing anything', async () => {
  const source = await backup.capture(await fixture());
  const target = await profile(true), before = await contents(target);
  for (const corrupt of [
    data => delete data.luna.history,
    data => data.reader.unknown = [],
    data => data.luna.library.push(data.luna.library.at(-1)),
    data => data.luna.videos[0][1].id = 'wrong',
    data => data.reader.items[0][0] = 12,
    data => data.sync.readerToken = 'private',
    data => data.withTokens = false
  ]) {
    const copy = structuredClone(source);
    corrupt(copy);
    await assert.rejects(backup.restore(target,copy), {code:'invalid_backup'});
    assert.deepEqual(await contents(target), before);
  }
});

test('a failed settings write or silent data loss after both databases commit rolls back all areas', async () => {
  const source = await backup.capture(await fixture());
  for (const silent of [false,true]) {
    const target = await profile(true), before = await contents(target);
    const area = target.storage.local, set = area.set;
    area.set = async patch => {
      area.set = set;
      if (!silent) throw Error('quota exceeded');
      await set({...patch, summariesQueue:[]});
    };
    await assert.rejects(backup.restore(target,source), {code:'reverted'});
    assert.deepEqual(await contents(target), before);
  }
});

test('destination quotas are checked before writes, including multibyte settings and per-item sync limits', async () => {
  const data = await backup.capture(await fixture());
  for (const [name, limits] of [
    ['local',{QUOTA_BYTES:32}], ['sync',{MAX_ITEMS:1}], ['sync',{QUOTA_BYTES_PER_ITEM:25}]
  ]) {
    const target = await profile(true);
    const before = await contents(target);
    Object.assign(target.storage[name],limits);
    data.sync.a = '🧊'.repeat(8);
    const transaction = target.reader.transaction.bind(target.reader);
    let writes = 0;
    target.reader.transaction = (names,mode) => {
      if (mode === 'readwrite') writes++;
      return transaction(names,mode);
    };
    await assert.rejects(backup.restore(target,data),{code:'quota'});
    assert.equal(writes,0);
    assert.deepEqual(await contents(target),before);
  }
});

test('aborting the second database transaction keeps its original rows and restores the first database', async () => {
  const data = await backup.capture(await fixture());
  const target = await profile(true), before = await contents(target);
  const transaction = target.luna.transaction.bind(target.luna);
  target.luna.transaction = (names,mode) => {
    const tx = transaction(names,mode);
    if (mode === 'readwrite') queueMicrotask(() => tx.abort());
    return tx;
  };
  await assert.rejects(backup.restore(target,data),{code:'reverted'});
  assert.deepEqual(await contents(target),before);
});

test('an unverified rollback has a distinct error and still recovers the other areas', async () => {
  const data = await backup.capture(await fixture());
  const target = await profile(true), before = await contents(target);
  target.storage.local.set = async () => { throw Error('full'); };
  await assert.rejects(backup.restore(target,data),{code:'rollback'});
  const after = await contents(target);
  assert.deepEqual(after.sync,before.sync);
  assert.deepEqual(after.reader,before.reader);
  assert.deepEqual(after.luna,before.luna);
  assert.notDeepEqual(after.local,before.local);
});

test('a mirrored sync update cannot overwrite a matching local preference during replacement', async () => {
  const source = await profile(), target = await profile();
  await source.storage.sync.set({ytListsHideFeedVideos:true});
  await source.storage.local.set({ytListsHideFeedVideos:false});
  await target.storage.local.set({ytListsHideFeedVideos:false});
  const set = target.storage.sync.set;
  target.storage.sync.set = async patch => {
    await set(patch);
    // An open YouTube tab mirrors Chrome sync changes to local preferences.
    await target.storage.local.set(patch);
  };
  await backup.restore(target,await backup.capture(source));
  assert.deepEqual(await contents(target),await contents(source));
});
