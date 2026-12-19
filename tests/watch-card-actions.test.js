// Exercise the real background dispatcher with disposable HTTP/tab/storage mocks.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.resolve(__dirname, '..'), own = 'chrome-extension://extension/watch.html', video = 'https://www.youtube.com/watch?v=alpha';
function fixture({ token = 'fake-token', status = 200, offline = false, tabError = false, noTab = false } = {}) {
  let listener;
  const data = { raindropToken: token }, requests = [], created = [], updated = [];
  const chrome = { runtime: { id: 'extension', lastError: null, getURL: f => 'chrome-extension://extension/' + f, onMessage: { addListener(fn) { listener = fn; } } },
    action: { onClicked: { addListener() {} } }, storage: { local: {
      get(defaults, cb) { cb({ ...defaults, ...data }); }, set(values, cb) { Object.assign(data, values); cb?.(); }
    } }, tabs: {
      create(options, cb) { created.push(options); chrome.runtime.lastError = tabError ? { message: 'Cannot launch' } : null; cb(noTab ? undefined : { id: 8 }); chrome.runtime.lastError = null; },
      update(id, options, cb) { updated.push({ id, ...options }); cb({ id }); }
    } };
  const context = vm.createContext({ chrome, URL, AbortSignal, console, importScripts() {}, fetch: async (url, init) => {
    requests.push({ url, ...init }); if (offline) throw Error('offline');
    return { ok: status === 200, status, json: async () => ({ result: true }) };
  } });
  vm.runInContext(fs.readFileSync(path.join(root, 'reader-core.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'background.js'), 'utf8'), context);
  const send = (message, sender = { id: 'extension', url: own, frameId: 0, tab: { id: 2, windowId: 3 } }) => new Promise(resolve => listener(message, sender, resolve));
  return { chrome, data, requests, created, updated, send, action: (action, pageUrl = video, sender) => send({ type: 'watch-card-action', action, pageUrl }, sender) };
}
test('Summaries cards send only the chosen video to the three existing destinations', async () => {
  const f = fixture();
  const sender = { id: 'extension', url: 'chrome-extension://extension/summaries.html', frameId: 0 };
  assert.equal((await f.action('reader', video, { ...sender, frameId: 1 })).code, 'invalid_request');
  assert.equal((await f.action('reader', video, { ...sender, url: sender.url + '?other' })).code, 'invalid_request');
  assert.equal((await f.action('reader', video, sender)).code, 'missing_token');
  assert.equal(f.requests.length, 0);
  f.data.readerToken = 'fixture';
  const result = await f.send({ type: 'watch-card-action', action: 'reader', pageUrl: 'https://youtu.be/alpha?t=4',
    title: 'Video', author: 'Channel', summary: 'private', topic: 'design', durationSeconds: 122 }, sender);
  assert.equal(result.ok, true);
  assert.equal(f.requests.length, 1);
  const request = f.requests[0];
  assert.equal(request.url, 'https://readwise.io/api/v3/save/');
  assert.deepEqual(JSON.parse(request.body), { url: video, saved_using: 'minimal-video-speed', title: 'Video', author: 'Channel' });
  assert.equal((await f.action('raindrop', video, sender)).ok, true);
  assert.equal(JSON.parse(f.requests[1].body).link, video);
  assert.equal((await f.action('downie', video, sender)).ok, true);
  assert.equal(f.created[0].url, 'downie://XUOpenLink?url=' + video);
  assert.equal(f.updated.length, 0);
});
test('The sidebar can save a video to Reader without transferring local notes or a summary', async () => {
  const f = fixture(), sender = {id:'extension',url:'chrome-extension://extension/summary-sidebar.html'};
  f.data.readerToken = 'fixture';
  for (const other of [{...sender,frameId:1},{...sender,url:sender.url+'#untrusted'},{...sender,id:'other'}])
    assert.equal((await f.action('reader',video,other)).code,'invalid_request');
  const result = await f.send({type:'watch-card-action',action:'reader',pageUrl:video,title:'Chosen video',author:'Channel',
    summary:'local only',scratchpad:'secret',text:'secret',notes:'secret'},sender);
  assert.equal(result.ok,true);
  assert.equal(f.requests.length,1);
  assert.deepEqual(JSON.parse(f.requests[0].body),{url:video,saved_using:'minimal-video-speed',title:'Chosen video',author:'Channel'});
});
test('Recent saves Raindrop action reuses canonical URL, Unsorted request and saved flags without Reader calls', async () => {
  const f = fixture(); assert.equal((await f.action('raindrop', 'https://youtu.be/alpha?t=4')).ok, true);
  assert.equal(f.requests.length, 1); const request = f.requests[0];
  assert.equal(request.url, 'https://api.raindrop.io/rest/v1/raindrop'); assert.equal(request.headers.Authorization, 'Bearer fake-token');
  assert.deepEqual(JSON.parse(request.body), { link: video, collection: { $id: -1 }, pleaseParse: {} });
  assert.ok(f.data.raindropSavedUrls[video]); assert.equal(f.created.length, 0); assert.equal(f.updated.length, 0);
});
test('Recent saves Downie handoff opens a separate tab with the existing protocol and records only sent status', async () => {
  const f = fixture(); assert.equal((await f.action('downie')).ok, true);
  assert.equal(f.created.length, 1); assert.equal(f.created[0].url, 'downie://XUOpenLink?url=https://www.youtube.com/watch?v=alpha');
  assert.equal(f.created[0].active, false); assert.equal(f.created[0].openerTabId, 2); assert.equal(f.created[0].windowId, 3);
  assert.equal(f.updated.length, 0); assert.equal(f.requests.length, 0); assert.ok(f.data.downieSentUrls[video]);
  const page = fixture(); assert.equal((await page.action('downie', video, { id: 'extension', url: own })).ok, true);
  assert.equal(page.created[0].openerTabId, undefined);
});
test('card dispatcher rejects foreign frames/pages, non-active senders, unknown actions and unsafe targets before effects', async () => {
  const f = fixture();
  for (const sender of [{ id: 'other', url: own }, { id: 'extension', url: own + '?fake' }, { id: 'extension', url: own, frameId: 1 },
    { id: 'extension', url: own, documentLifecycle: 'prerender' }, { id: 'extension', url: 'https://www.youtube.com/' }]) {
    assert.equal((await f.action('downie', video, sender)).ok, false);
  }
  for (const url of ['javascript:alert(1)', 'https://youtube.com.evil.test/watch?v=alpha', 'https://example.com/video.mp4', 'https://u:p@www.youtube.com/watch?v=alpha']) assert.equal((await f.action('raindrop', url)).ok, false);
  assert.equal((await f.action('reader')).ok, false);
  assert.equal(f.requests.length + f.created.length + f.updated.length, 0);
});
test('missing/rejected Raindrop credentials, network failures and unavailable Downie never mark successful actions', async () => {
  for (const [options, action, code] of [[{ token: '' }, 'raindrop', 'missing_token'], [{ status: 401 }, 'raindrop', 'unauthorized'],
    [{ offline: true }, 'raindrop', 'save_failed'], [{ tabError: true }, 'downie', 'launch_failed'], [{ noTab: true }, 'downie', 'launch_failed']]) {
    const f = fixture(options); const reply = await f.action(action); assert.equal(reply.ok, false); assert.equal(reply.code, code);
    assert.equal(f.data.raindropSavedUrls, undefined); assert.equal(f.data.downieSentUrls, undefined);
  }
});
test('existing content-script Downie dispatch still updates its sender tab using the existing URL encoding', async () => {
  const f = fixture(); const reply = await f.send({ type: 'open-in-downie', pageUrl: video }, { url: video, tab: { id: 5 } });
  assert.equal(reply.ok, true); assert.equal(f.created.length, 0); assert.equal(f.updated[0].id, 5);
  assert.equal(f.updated[0].url, 'downie://XUOpenLink?url=https://www.youtube.com/watch?v=alpha');
});

test('parallel Downie handoffs retain all flags without sharing local snapshots', async () => {
  const f = fixture();
  const urls = [video, video + '2', video + '3'];
  await Promise.all(urls.map(url => f.action('downie', url)));
  assert.deepEqual(Object.keys(f.data.downieSentUrls).sort(), urls);
  assert.equal(f.created.length, 3);
});

test('local flag failures warn after success, never repeat the action and do not poison the queue', async () => {
  for (const action of ['raindrop', 'downie']) {
    const f = fixture();
    const storage = f.chrome.storage.local;
    const original = storage.set;
    storage.set = (_values, callback) => {
      f.chrome.runtime.lastError = { message: 'quota' };
      callback();
      f.chrome.runtime.lastError = null;
    };
    const reply = await f.action(action);
    assert.equal(reply.ok, true);
    assert.equal(reply.stateWarning, true);
    assert.equal(f.requests.length + f.created.length, 1);
    storage.set = original;
    assert.equal((await f.action(action, video + '2')).ok, true);
    const flags = action === 'raindrop' ? f.data.raindropSavedUrls : f.data.downieSentUrls;
    assert.deepEqual(Object.keys(flags), [video + '2']);
  }
});

test('a failed local read neither overwrites older flags nor reports a negative lookup', async () => {
  const f = fixture();
  await f.action('raindrop');
  const original = f.chrome.storage.local.get;
  f.chrome.storage.local.get = (keys, callback) => {
    if (!keys.raindropSavedUrls) return original(keys, callback);
    f.chrome.runtime.lastError = { message: 'storage unavailable' };
    callback();
    f.chrome.runtime.lastError = null;
  };
  assert.equal((await f.action('raindrop', video + '2')).stateWarning, true);
  assert.deepEqual(Object.keys(f.data.raindropSavedUrls), [video]);
  assert.equal((await f.send({ type: 'get-raindrop-save-state', pageUrl: video })).code, 'storage_error');
});
