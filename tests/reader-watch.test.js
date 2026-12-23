const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { IDBFactory, IDBKeyRange, IDBObjectStore } = require('fake-indexeddb');
const A = 'https://www.youtube.com/watch?v=alpha', B = 'https://www.youtube.com/watch?v=beta';
const raw = (id = 'doc-a', source_url = A, location = 'later') => ({ id, source_url, location, title: 'Saved video', author: 'A channel', summary: 'Reader summary', tags: { category: { name: 'Learning' } }, notes: 'Private saved note', updated_at: 'v1' });
const scope = { scope: 'watch-document', isCurrent: () => true };
function app({ stored = {}, responder } = {}) {
  const data = { readerToken: 'fixture-token', ...structuredClone(stored) }, requests = [], reads = [], notifications = [], storageListeners = [];
  const documents = new Map([['doc-a', raw()], ['doc-b', raw('doc-b', B)]]);
  let clock = 100000, uuid = 0, listener;
  const chrome = { runtime: { id: 'extension', lastError: null, getURL: file => `chrome-extension://extension/${file}`,
    onMessage: { addListener(fn) { listener = fn; } } }, storage: { local: {
      get(defaults, cb) { reads.push(Object.keys(defaults)); cb(Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [key, data[key] ?? fallback]))); },
      set(patch, cb) { Object.assign(data, structuredClone(patch)); cb?.(); },
    }, onChanged: { addListener(fn) { storageListeners.push(fn); } } }, tabs: { get(id, cb) { cb({ id, url: 'chrome-extension://extension/watch.html' }); }, create() {} }, action: { onClicked: { addListener() {} } } };
  const fetch = async (url, init) => {
    requests.push({ url, ...init });
    let value = responder ? await responder(url, init, documents) : null;
    if (!value) {
      const id = url.includes('list/?id=') ? new URL(url).searchParams.get('id') : url.split('/').at(-2);
      if (init.method === 'PATCH') { Object.assign(documents.get(id), JSON.parse(init.body)); value = { id }; }
      else if (init.method === 'DELETE') { documents.delete(id); value = { status: 204 }; }
      else value = { results: documents.has(id) ? [structuredClone(documents.get(id))] : [] };
    }
    if (value instanceof Error) throw value;
    const status = value.status || 200;
    return { status, ok: status >= 200 && status < 300, headers: { get: () => value.retryAfter || null }, json: async () => value, text: async () => JSON.stringify(value) };
  };
  const context = vm.createContext({ URL, AbortSignal, Date, console, chrome, fetch, indexedDB: new IDBFactory(), IDBKeyRange, TextEncoder, crypto: { subtle: crypto.subtle, randomUUID: () => `ticket-${++uuid}` } });
  const load = file => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
  for (const file of ['reader-core.js', 'reader-watch-core.js', 'reader-watch-store.js', 'reader-service.js', 'reader-watch-service.js']) load(file);
  const store = context.MVSReaderWatchStore.create({ storage: chrome.storage.local, now: () => clock, notify: url => notifications.push(url) });
  const reader = context.MVSReaderService.create({ storage: chrome.storage.local, fetch, now: () => clock, history: store });
  const bridge = context.MVSReaderWatchService.create({ store, reader, now: () => clock, uuid: () => `ticket-${++uuid}` });
  return { data, requests, reads, notifications, documents, store, reader, bridge, context, advance: ms => { clock += ms; },
    changeToken(value) { const oldValue = data.readerToken; data.readerToken = value; storageListeners.forEach(fn => fn({ readerToken: { oldValue, newValue: value } }, 'local')); },
    record: (url = A, id = 'doc-a', metadata = { title: 'Local title', author: 'Local channel' }, options) => store.recordSave(url, id, metadata, options),
    call: (type, values = {}, owner = scope) => bridge.handle({ type, ...values }, owner),
    loadBackground() { context.importScripts = (...files) => files.filter(file => file.startsWith('reader-')).forEach(load); load('background.js'); },
    message: (message, sender) => new Promise(resolve => listener(message, sender, resolve)),
  };
}

test('retained migration deduplicates canonical aliases without reading tokens, scanning Reader or deleting source caches', async () => {
  const stored = { readerSavedUrls: { [A]: 12, 'https://youtu.be/alpha?t=2': 20, [B]: 0, 'https://read.readwise.io/read/unmatched': 30 },
    readerDocuments: { [A]: { id: 'doc-a', at: 21 }, [B]: { id: 'external-reader-id', at: 30 } } };
  const a = app({ stored }); const page = await a.store.page({ filter: 'all' });
  assert.equal(page.items.length, 1); assert.equal(page.items[0].videoUrl, A); assert.equal(page.items[0].savedAt, 20); assert.equal(page.items[0].readerId, 'doc-a');
  assert.equal(a.requests.length, 0); assert.ok(!a.reads.flat().includes('readerToken'));
  assert.deepEqual(a.data.readerSavedUrls, stored.readerSavedUrls);
  await a.store.ready(); assert.equal((await a.store.page({ filter: 'all' })).items.length, 1);
});

test('save metadata persists once per video; repeat save updates recency while opening an existing save does not', async () => {
  const a = app(); await a.record(); a.advance(1000); await a.record(A, 'doc-a', { title: 'New title' }, { openExisting: true });
  let row = await a.store.get(A); assert.equal(row.savedAt, 100000); assert.equal(row.firstSavedAt, 100000); assert.equal(row.title, 'New title'); assert.equal(row.author, 'Local channel');
  await a.record(A); row = await a.store.get(A); assert.equal(row.savedAt, 101000); assert.equal(row.firstSavedAt, 100000);
  assert.equal((await a.store.page({ filter: 'all' })).items.length, 1);
});

test('indexed pages contain at most twelve items, stable next cursors and no duplicates for tied timestamps', async () => {
  const a = app(); for (let i = 0; i < 29; i++) await a.record(`https://www.youtube.com/watch?v=video_${i}`, `id-${i}`);
  const seen = new Set(); let cursor = null, pages = 0;
  do {
    const page = await a.store.page({ filter: 'all', cursor }); assert.ok(page.items.length <= 12); pages++;
    for (const row of page.items) { assert.ok(!seen.has(row.videoUrl)); seen.add(row.videoUrl); }
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(seen.size, 29); assert.equal(pages, 3); assert.equal(a.requests.length, 0);
  await assert.rejects(a.store.page({ filter: '__proto__' }));
  await assert.rejects(a.store.page({ cursor: [1, 'https://evil.test/'] }));
});

test('history survives beyond old two-thousand-entry caches and summary eviction does not remove saves', async () => {
  const a = app();
  for (let i = 0; i < 2001; i++) await a.record(`https://www.youtube.com/watch?v=history_${i}`, `id-${i}`);
  assert.equal((await a.store.get('https://www.youtube.com/watch?v=history_0')).readerId, 'id-0');
  for (let i = 0; i < 201; i++) {
    a.advance(1); const videoUrl = `https://www.youtube.com/watch?v=history_${i}`;
    await a.store.verify(videoUrl, { id: `id-${i}`, videoUrl, title: 'Cached', summary: 'Summary', location: 'later' });
  }
  const row = await a.store.get('https://www.youtube.com/watch?v=history_0'); assert.equal(row.title, 'Cached');
  const page = await a.store.page({ filter: 'all' }); assert.equal(page.items.length, 12);
  const oldest = await a.store.page({ filter: 'all', cursor: [100000, 'https://www.youtube.com/watch?v=history_1'] });
  assert.equal(oldest.items.find(row => row.videoUrl.endsWith('history_0'))?.summary, null);
  await a.record('https://www.youtube.com/watch?v=history_0', 'id-0', { title: 'Oldest retained needle' }, { openExisting: true });
  const found = await a.store.page({ query: 'oldest needle' }); assert.equal(found.items[0].videoUrl, 'https://www.youtube.com/watch?v=history_0');
  assert.equal(a.requests.length, 0);
});

test('To watch includes unknown/new/later/shortlist but excludes verified archive/feed/missing/deleted', async () => {
  const a = app(); const locations = ['', 'new', 'later', 'shortlist', 'archive', 'feed'];
  for (const [i, location] of locations.entries()) {
    const videoUrl = `https://www.youtube.com/watch?v=filter_${i}`; await a.record(videoUrl, `id-${i}`);
    if (location) await a.store.verify(videoUrl, { id: `id-${i}`, videoUrl, location, summary: '' });
  }
  assert.equal((await a.store.page()).items.length, 4);
  assert.equal((await a.store.page({ filter: 'archive' })).items.length, 1);
  await a.store.mark('https://www.youtube.com/watch?v=filter_1', 'id-1', 'missing');
  await a.store.mark('https://www.youtube.com/watch?v=filter_2', 'id-2', 'deleted');
  assert.equal((await a.store.page()).items.length, 2); assert.equal((await a.store.page({ filter: 'all' })).items.length, 5);
  await a.store.mark('https://www.youtube.com/watch?v=filter_2', 'id-2', 'missing');
  assert.equal((await a.store.get('https://www.youtube.com/watch?v=filter_2')).status, 'deleted');
});

test('refresh uses exact known id, deduplicates in-flight reads and returns no credentials or note text', async () => {
  const a = app(); await a.record();
  const replies = await Promise.all(Array.from({ length: 5 }, () => a.call('watch-list-refresh', { videoUrl: A, id: 'doc-a' })));
  assert.ok(replies.every(r => r.ok)); assert.equal(a.requests.length, 1); assert.ok(a.requests[0].url.endsWith('list/?id=doc-a'));
  const page = await a.call('watch-list-page', { filter: 'watch' }); assert.equal(page.items[0].summary, 'Reader summary');
  assert.ok(!JSON.stringify(page).includes('Private saved note')); assert.ok(!JSON.stringify(page).includes('fixture-token'));
  assert.equal(a.requests.length, 1);
});

test('legacy missing IDs never trigger Reader library discovery; stale refresh cannot overwrite a replacement save', async () => {
  const unlinked = app({ stored: { readerSavedUrls: { [A]: 12 } } });
  assert.equal((await unlinked.call('watch-list-refresh', { videoUrl: A })).code, 'unlinked'); assert.equal(unlinked.requests.length, 0);
  let release; const a = app({ responder: () => new Promise(resolve => { release = () => resolve({ results: [raw()] }); }) });
  await a.record(); const pending = a.call('watch-list-refresh', { videoUrl: A });
  while (!release) await new Promise(setImmediate);
  await a.record(A, 'new-id', { title: 'Replacement' }); release();
  assert.equal((await pending).code, 'document_changed'); assert.equal((await a.store.get(A)).readerId, 'new-id'); assert.equal((await a.store.get(A)).title, 'Replacement');
});

test('local Reader budgets and 429 cooldowns queue Watch list refreshes without immediate retries', async () => {
  const a = app(); await a.record();
  for (let i = 0; i < 18; i++) assert.equal((await a.call('watch-list-refresh', { videoUrl: A })).ok, true);
  assert.equal((await a.call('watch-list-refresh', { videoUrl: A })).queued, true); assert.equal(a.requests.length, 18);
  const limited = app({ responder: () => ({ status: 429, retryAfter: '120' }) }); await limited.record();
  assert.equal((await limited.call('watch-list-refresh', { videoUrl: A })).queued, true);
  await limited.call('watch-list-refresh', { videoUrl: A }); assert.equal(limited.requests.length, 1); assert.ok(limited.data.readerPanelBudget.blockedUntil >= 220000);
});

test('move reuses verified location-only transport and leaves saved notes untouched', async () => {
  const a = app(); await a.record(); await a.call('watch-list-refresh', { videoUrl: A });
  const reply = await a.call('watch-list-move', { videoUrl: A, id: 'doc-a', location: 'shortlist', baseLocation: 'later' });
  assert.equal(reply.ok, true); assert.equal((await a.store.get(A)).location, 'shortlist');
  assert.deepEqual(JSON.parse(a.requests.find(r => r.method === 'PATCH').body), { location: 'shortlist' });
  assert.equal(a.documents.get('doc-a').notes, 'Private saved note');
  const conflict = await a.call('watch-list-move', { videoUrl: A, location: 'archive', baseLocation: 'later' });
  assert.equal(conflict.code, 'location_conflict'); assert.equal(a.requests.filter(r => r.method === 'PATCH').length, 1);
});

test('delete needs one-use document-scoped confirmation; verified transport updates durable history and old markers', async () => {
  const a = app({ stored: { readerDocuments: { [A]: { id: 'doc-a', at: 1 } }, readerSavedUrls: { [A]: 1 } } });
  const prepared = await a.call('watch-list-prepare-delete', { videoUrl: A });
  assert.equal(prepared.ok, true); assert.ok(!JSON.stringify(prepared).includes('Private saved note')); assert.equal(a.requests.filter(r => r.method === 'DELETE').length, 0);
  assert.equal((await a.call('watch-list-delete', { token: prepared.token, confirmed: true }, { ...scope, scope: 'other-document' })).code, 'invalid_confirmation');
  const fresh = await a.call('watch-list-prepare-delete', { videoUrl: A });
  assert.equal((await a.call('watch-list-delete', { token: fresh.token, confirmed: true })).ok, true);
  assert.equal((await a.store.get(A)).status, 'deleted'); assert.equal(a.data.readerDeletedVideos[A].id, 'doc-a');
  assert.equal((await a.store.page({ filter: 'all' })).items.length, 0);
  assert.equal((await a.call('watch-list-delete', { token: fresh.token, confirmed: true })).code, 'invalid_confirmation');
  assert.equal(a.requests.filter(r => r.method === 'DELETE').length, 1);
});

test('expired or unverified deletion never creates success or local deletion history', async () => {
  const a = app(); await a.record(); const prepared = await a.call('watch-list-prepare-delete', { videoUrl: A }); a.advance(120001);
  assert.equal((await a.call('watch-list-delete', { token: prepared.token, confirmed: true })).code, 'invalid_confirmation');
  assert.equal(a.requests.filter(r => r.method === 'DELETE').length, 0);
  const fakeReader = { handle: async m => m.type === 'reader-watch-prepare-delete' ? { ok: true, document: { ...raw(), videoUrl: A, updatedAt: 'v1' } }
    : { ok: true, id: 'doc-a', targetUrl: A, deleted: true, deleteStatus: 204, verifiedAbsent: false } };
  const bridge = a.context.MVSReaderWatchService.create({ store: a.store, reader: fakeReader, uuid: () => 'unverified' });
  const ticket = await bridge.handle({ type: 'watch-list-prepare-delete', videoUrl: A }, scope);
  assert.equal((await bridge.handle({ type: 'watch-list-delete', token: ticket.token, confirmed: true }, scope)).code, 'delete_unverified');
  assert.equal((await a.store.get(A)).status, 'saved');
});

test('background only grants Watch list operations to its exact bundled page', async () => {
  const a = app(); a.loadBackground();
  const message = { type: 'watch-list-page', filter: 'watch' };
  for (const sender of [{ id: 'extension', frameId: 0, url: A }, { id: 'other', url: 'chrome-extension://extension/watch.html' },
    { id: 'extension', frameId: 1, url: 'chrome-extension://extension/watch.html' }]) {
    assert.equal((await a.message(message, sender)).code, 'invalid_sender');
  }
  assert.equal((await a.message(message, { id: 'extension', frameId: 0, url: 'chrome-extension://extension/watch.html', documentId: 'owned' })).ok, true);
  assert.equal(a.requests.length, 0);
});

test('failed history writes abort atomically, report storage errors and preserve previous rows and migration input', async () => {
  const a = app(); await a.record(); const original = IDBObjectStore.prototype.put;
  try {
    IDBObjectStore.prototype.put = function(value, ...args) {
      if (this.name === 'items') throw new DOMException('fixture quota', 'QuotaExceededError');
      return original.call(this, value, ...args);
    };
    await assert.rejects(a.record(A, 'replacement', { title: 'Must not replace' }), { code: 'watch_storage_error' });
    assert.equal((await a.store.get(A)).readerId, 'doc-a');
    const retained = app({ stored: { readerSavedUrls: { [B]: 20 } } });
    await assert.rejects(retained.store.ready(), { code: 'watch_storage_error' });
    assert.equal(retained.data.readerSavedUrls[B], 20);
    IDBObjectStore.prototype.put = original;
    await retained.store.ready(); assert.equal((await retained.store.page()).items.length, 1);
  } finally { IDBObjectStore.prototype.put = original; }
});

test('overlay, sidebar and Summaries Reader saves update Reader flags without adding to Recent saves', async () => {
  for (const source of [A, 'chrome-extension://extension/summaries.html', 'chrome-extension://extension/summary-sidebar.html']) {
    const a = app({ responder: () => ({ status: 201, id: 'doc-a' }) });
    await a.record(B,'doc-b');
    a.loadBackground();
    const type = source === A ? 'save-to-reader' : 'watch-card-action';
    const result = await a.message({type,action:'reader',pageUrl:A,title:'Title',author:'Author'},
      {id:'extension',frameId:0,url:source,tab:{id:1,url:source}});
    assert.equal(result.ok,true);
    assert.ok(a.data.readerSavedUrls[A]);
    assert.equal(await a.store.get(A),null);
    assert.equal((await a.store.get(B)).readerId,'doc-b');
    assert.equal(a.requests.filter(r=>r.method==='POST').length,1);
  }
});

test('standalone feed captures Reader metadata and surfaces partial local failure', async () => {
  const a = app({ responder: (url, init) => url.endsWith('/save/') ? { status: 201, id: 'doc-a', url: 'https://read.readwise.io/read/doc-a' } : null });
  a.loadBackground();
  const save = { type: 'save-to-reader', pageUrl: A, title: 'Captured title', author: 'Captured channel' };
  const reply = await a.message(save, { id: 'extension', frameId: 0, url: 'chrome-extension://extension/feed.html', tab: { id: 1, url: A } });
  assert.equal(reply.ok, true); assert.equal(reply.historyWarning, false);
  const page = await a.message({ type: 'watch-list-page', filter: 'all' }, { id: 'extension', url: 'chrome-extension://extension/watch.html', documentId: 'owned' });
  assert.equal(page.items.length, 1); assert.equal(page.items[0].title, 'Captured title'); assert.equal(page.items[0].author, 'Captured channel'); assert.equal(page.items[0].readerId, 'doc-a');
  assert.equal(a.requests.filter(r => r.method === 'POST').length, 1);
  const broken = app({ responder: () => ({ status: 201, id: 'doc-a', url: 'https://read.readwise.io/read/doc-a' }) });
  broken.context.MVSReaderWatchStore.create = () => ({ ready: async () => { throw Error('quota'); }, recordSave: async () => { throw Error('quota'); } });
  broken.loadBackground(); // Restore the injected failing factory after importScripts reloads its definition.
  broken.context.MVSReaderWatchStore.create = () => ({ ready: async () => { throw Error('quota'); }, recordSave: async () => { throw Error('quota'); } });
  const partial = await broken.message(save, { id: 'extension', frameId: 0, url: 'chrome-extension://extension/feed.html', tab: { id: 1, url: A } });
  assert.equal(partial.ok, true); assert.equal(partial.historyWarning, true); assert.equal(broken.requests.filter(r => r.method === 'POST').length, 1);
  assert.ok(broken.data.readerSavedUrls[A]);
});

test('deleted history rejects late presence; explicit re-save clears the tombstone without reusing an invalid old ID', async () => {
  const a = app(); await a.record(); await a.store.verify(A, { id: 'doc-a', videoUrl: A, summary: 'Old cache', location: 'later' });
  await a.store.mark(A, 'doc-a', 'deleted');
  assert.equal(await a.store.verify(A, { id: 'doc-a', videoUrl: A, summary: 'Late response', location: 'later' }), null);
  assert.equal((await a.store.get(A)).status, 'deleted');
  await a.record(A, null); const row = await a.store.get(A);
  assert.equal(row.status, 'saved'); assert.equal(row.readerId, null); assert.equal(row.checkedAt, 0);
  assert.equal((await a.store.page()).items[0].summary, null);
});

test('verified missing or wrong-source IDs leave To watch while retained rows remain in All saves', async () => {
  const a = app(); await a.record(); a.documents.delete('doc-a');
  assert.equal((await a.call('watch-list-refresh', { videoUrl: A })).code, 'not_found');
  assert.equal((await a.store.page()).items.length, 0); assert.equal((await a.store.page({ filter: 'all' })).items[0].status, 'missing');
  await a.record(); a.documents.set('doc-a', raw('doc-a', B));
  assert.equal((await a.call('watch-list-refresh', { videoUrl: A })).code, 'not_found');
  assert.equal((await a.store.get(A)).status, 'missing'); assert.equal(a.requests.filter(r => r.method === 'POST').length, 0);
});

test('summary size stays bounded separately from history and reports a cached excerpt', async () => {
  const a = app(); await a.record(); await a.store.verify(A, { id: 'doc-a', videoUrl: A, summary: 'x'.repeat(64001), location: 'later' });
  const row = (await a.store.page()).items[0];
  assert.equal(row.summary.length, 64000); assert.equal(row.summaryTruncated, true); assert.equal(row.readerId, 'doc-a');
});

test('changing Reader credentials invalidates a previously prepared Watch list deletion ticket', async () => {
  const a = app({ stored: { readerSavedUrls: { [A]: 1 }, readerDocuments: { [A]: { id: 'doc-a', at: 1 } } } }); a.loadBackground();
  const sender = { id: 'extension', frameId: 0, url: 'chrome-extension://extension/watch.html', documentId: 'owned' };
  const ticket = await a.message({ type: 'watch-list-prepare-delete', videoUrl: A }, sender); assert.equal(ticket.ok, true);
  a.changeToken('replacement-fixture-token');
  const reply = await a.message({ type: 'watch-list-delete', token: ticket.token, confirmed: true }, sender);
  assert.equal(reply.code, 'invalid_confirmation'); assert.equal(a.requests.filter(r => r.method === 'DELETE').length, 0);
});

test('absence discovered after confirmation marks a missing match without claiming a delete or sending DELETE', async () => {
  const a = app(); await a.record(); const ticket = await a.call('watch-list-prepare-delete', { videoUrl: A });
  a.documents.delete('doc-a');
  const reply = await a.call('watch-list-delete', { token: ticket.token, confirmed: true });
  assert.equal(reply.code, 'delete_target_missing'); assert.equal(a.requests.filter(r => r.method === 'DELETE').length, 0);
  assert.equal((await a.store.get(A)).status, 'missing'); assert.equal((await a.store.page()).items.length, 0); assert.ok(!a.data.readerDeletedVideos[A]);
});

test('tags are retained only from verified Reader metadata, bounded, and reset for a replacement document', async () => {
  const a = app(); await a.record(); assert.equal((await a.store.page()).items[0].tags, null);
  await a.call('watch-list-refresh', { videoUrl: A });
  assert.deepEqual(Array.from((await a.store.page()).items[0].tags), ['Learning']);
  assert.equal(a.requests.length, 1); // Same exact-ID document read supplies summary, tags and location.
  await a.record(A, 'doc-a', {}, { openExisting: true }); assert.deepEqual(Array.from((await a.store.get(A)).tags), ['Learning']);
  const tags = ['<img src=x onerror=alert(1)>', '', null, 'x'.repeat(300), ...Array.from({ length: 110 }, (_, i) => `Tag ${i}`)];
  await a.store.verify(A, { id: 'doc-a', videoUrl: A, summary: 'Summary', location: 'later', tags });
  let row = (await a.store.page()).items[0]; assert.equal(row.tags.length, 100); assert.equal(row.tags[0], tags[0]); assert.equal(row.tags[1].length, 200);
  await a.record(A, 'replacement'); row = (await a.store.page()).items[0]; assert.equal(row.tags, null); assert.equal(row.summary, null);
  assert.equal(a.requests.length, 1);
});

test('search finds retained title/channel/cached-summary terms beyond the visible page, case-insensitively and without Reader calls', async () => {
  const a = app();
  for (let i = 0; i < 35; i++) {
    a.advance(1); const url = `https://www.youtube.com/watch?v=search_${i}`, id = `search-${i}`;
    await a.record(url, id, { title: i === 0 ? 'Design practice' : 'Ordinary video', author: i === 1 ? 'Hidden Channel' : 'Maker' });
    if (i === 0) await a.store.verify(url, { id, videoUrl: url, title: 'Design practice', author: 'Maker', location: 'later', summary: 'A philosophy of attention', tags: [] });
  }
  assert.equal((await a.call('watch-list-page')).items.length, 12);
  for (const query of ['DESIGN', ' hidden   CHANNEL ', 'ATTENTION', 'ＤＥＳＩＧＮ philosophy']) {
    const reply = await a.call('watch-list-page', { query });
    assert.equal(reply.ok, true); assert.equal(reply.items.length, 1);
  }
  assert.equal((await a.call('watch-list-page', { query: 'not fetched' })).items.length, 0);
  assert.equal((await a.call('watch-list-page', { query: '<img' })).items.length, 0);
  assert.equal(a.requests.length, 0);
});

test('exact channel filtering intersects query/location and paginates every retained match without duplicates', async () => {
  const a = app();
  for (let i = 0; i < 33; i++) {
    const url = `https://www.youtube.com/watch?v=channels_${i}`, id = `channel-${i}`; a.advance(1);
    await a.record(url, id, { title: i % 2 ? 'Quiet craft' : 'Learning', author: i < 26 ? 'Maker' : 'Maker Extra' });
    await a.store.verify(url, { id, videoUrl: url, title: i % 2 ? 'Quiet craft' : 'Learning', author: i < 26 ? 'Maker' : 'Maker Extra', location: i === 0 ? 'archive' : 'later', summary: '' });
  }
  const seen = new Set(); let cursor = null;
  do {
    const page = await a.call('watch-list-page', { channel: '  MAKER  ', cursor });
    for (const item of page.items) { assert.equal(item.author, 'Maker'); assert.ok(!seen.has(item.videoUrl)); seen.add(item.videoUrl); }
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(seen.size, 25); // exact Maker, excluding the archived item in To watch
  assert.equal((await a.call('watch-list-page', { channel: 'Maker', filter: 'all' })).hasNext, true);
  const archived = await a.call('watch-list-page', { channel: 'Maker', filter: 'archive', query: 'learning' });
  assert.equal(archived.items.length, 1);
  assert.equal((await a.call('watch-list-page', { channel: 'Maker Extra', query: 'quiet craft' })).items.length, 3);
  assert.equal((await a.call('watch-list-page', { channel: 'Make' })).items.length, 0);
  assert.equal(a.requests.length, 0);
});

test('search ignores uncached, empty, stale-ID and missing summaries; clearing criteria restores indexed pages', async () => {
  const a = app(); await a.record(); await a.record(B, 'doc-b');
  await a.store.verify(A, { id: 'doc-a', videoUrl: A, title: 'One', author: 'A channel', summary: 'unique cached phrase', location: 'later' });
  assert.equal((await a.call('watch-list-page', { query: 'unique' })).items.length, 1);
  await a.record(A, 'replacement', { title: 'Replacement', author: 'A channel' });
  assert.equal((await a.call('watch-list-page', { query: 'unique' })).items.length, 0);
  assert.equal((await a.call('watch-list-page', { query: 'summary not fetched' })).items.length, 0);
  assert.equal((await a.call('watch-list-page', { query: '   ' })).items.length, 2);
  await a.store.verify(A, { id: 'replacement', videoUrl: A, title: 'Replacement', author: 'A channel', summary: '', location: 'later' });
  assert.equal((await a.call('watch-list-page', { query: 'not available' })).items.length, 0);
  await a.store.verify(A, { id: 'replacement', videoUrl: A, title: 'Replacement', author: 'A channel', summary: 'unique cached phrase', location: 'later' });
  await a.store.mark(A, 'replacement', 'missing');
  assert.equal((await a.call('watch-list-page', { filter: 'all', query: 'unique' })).items.length, 0);
  assert.equal((await a.call('watch-list-page', { filter: 'all', query: 'replacement' })).items.length, 1);
  assert.equal(a.requests.length, 0);
});

test('search validates input bounds and treats query text as literal inert data', async () => {
  const a = app(); await a.record(A, 'doc-a', { title: '<img src=x onerror=alert(1)> .*', author: 'A [channel]' });
  assert.equal((await a.call('watch-list-page', { query: '.*', channel: 'A [channel]' })).items.length, 1);
  for (const values of [{ query: {} }, { query: 'x'.repeat(301) }, { channel: ['Maker'] }, { channel: 'x'.repeat(301) }]) {
    assert.equal((await a.call('watch-list-page', values)).code, 'invalid_request');
  }
  assert.equal(a.requests.length, 0);
});

test('superseded local scans stop per page scope without cancelling another tab or calling Reader', async () => {
  const a = app(); await a.record(); await a.record(B, 'doc-b');
  const old = a.call('watch-list-page', { query: 'absent' });
  const latest = a.call('watch-list-page', { query: 'local' });
  const other = a.call('watch-list-page', { query: 'local' }, { ...scope, scope: 'another-page' });
  assert.equal((await old).code, 'stale_search'); assert.equal((await latest).items.length, 2); assert.equal((await other).items.length, 2);
  const stopped = await a.store.page({ query: 'anything', isCurrent: () => false }); assert.equal(stopped.stale, true);
  assert.equal(a.requests.length, 0);
});

async function seedDeletionTrace(a, count = 8) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    const videoUrl = `https://www.youtube.com/watch?v=trace_${i}`, id = `trace-${i}`;
    a.documents.set(id, raw(id, videoUrl)); await a.record(videoUrl, id); rows.push({ videoUrl, id });
  }
  return rows;
}
const methods = a => a.requests.map(request => request.method || 'GET');
async function deleteRow(a, row) {
  const prepared = await a.call('watch-list-prepare-delete', row);
  if (!prepared.ok) return prepared;
  return a.call('watch-list-delete', { token: prepared.token, confirmed: true });
}

test('Recent saves keeps a video when Reader returns 204 but still lists the document', async () => {
  for (const queued of [false, true]) {
    const a = app({ stored: { readerDocuments: { [A]: { id: 'doc-a', at: 1 } }, readerSavedUrls: { [A]: 1 } },
      responder: (url, init) => init.method === 'DELETE' ? { status: 204 } : null });
    await a.call('watch-list-refresh', { videoUrl: A });
    if (queued) a.data.readerPanelBudget.blockedUntil = 160000;
    const result = await deleteRow(a, { videoUrl: A });
    if (queued) {
      assert.equal(result.queued, true);
      a.advance(60000); await a.bridge.resume();
    }
    const page = await a.call('watch-list-page');
    assert.equal(page.items[0]?.status, 'saved');
    assert.equal(queued ? page.items[0].queuedAction.code : result.code, 'delete_still_present');
    assert.equal(a.data.readerSavedUrls[A], 1);
    assert.equal(a.data.readerDeletedVideos?.[A], undefined);
    assert.deepEqual(methods(a), ['GET', 'GET', 'DELETE', 'GET']);
    assert.equal(a.requests.at(-1).url, a.requests[1].url);
    assert.equal(a.requests.at(-1).cache, 'no-store');
  }
});

test('a rate limit checking DELETE 204 queues only verification and keeps the card until confirmed', async () => {
  let reads = 0;
  const a = app({ responder: (url, init) => !init.method && ++reads === 3 ? { status: 429, retryAfter: '120' } : null });
  await a.record();
  const result = await deleteRow(a, { videoUrl: A });
  assert.equal(result.checkOnly, true);
  assert.equal(result.retryAt, 220000);
  assert.equal((await a.store.get(A)).status, 'saved');
  assert.equal(a.data.readerDeletedVideos?.[A], undefined);
  a.advance(119999); await a.bridge.resume();
  assert.deepEqual(methods(a), ['GET', 'GET', 'DELETE', 'GET']);
  a.advance(1); await a.bridge.resume();
  assert.deepEqual(methods(a), ['GET', 'GET', 'DELETE', 'GET', 'GET']);
  assert.equal((await a.store.get(A)).status, 'deleted');
  assert.equal(a.data.readerDeletedVideos[A].id, 'doc-a');
});

test('a resumed verification never deletes a still-present document or trusts another ID', async () => {
  for (const wrongId of [false, true]) {
    let reads = 0;
    const a = app({ responder: (url, init) => {
      if (init.method === 'DELETE') return { status: 204 };
      if (++reads === 3) return new Error('disconnected');
    } });
    await a.record();
    assert.equal((await deleteRow(a, { videoUrl: A })).checkOnly, true);
    const b = app({ stored: a.data, responder: () => wrongId ? { results: [raw('doc-b', B)] } : null });
    await b.record(); b.advance(1000); await b.bridge.resume();
    assert.deepEqual(methods(b), ['GET']);
    assert.equal(b.data.readerDeleteQueue[A].code, wrongId ? 'reader_error' : 'delete_still_present');
    assert.equal((await b.store.get(A)).status, 'saved');
    assert.equal(b.data.readerDeletedVideos?.[A], undefined);
  }
});

test('twelve refreshed cards leave room for three verified deletes, then queue without extra reads', async () => {
  const a = app(), rows = await seedDeletionTrace(a, 12);
  for (const row of rows) assert.equal((await a.call('watch-list-refresh', row)).ok, true);
  for (const row of rows.slice(0, 3)) {
    await a.call('watch-list-page', { filter: 'all' });
    const start = a.requests.length;
    assert.equal((await deleteRow(a, row)).ok, true);
    assert.deepEqual(methods(a).slice(start), ['GET', 'DELETE', 'GET']);
    assert.ok(a.requests.slice(start).every(r => r.url.includes(row.id)));
  }
  const queued = await deleteRow(a, rows[3]);
  assert.equal(queued.queued, true); assert.equal(queued.retryAt, 160000);
  assert.equal(a.requests.length, 21); assert.equal(a.data.readerPanelBudget.blockedUntil, undefined);
  assert.equal((await a.store.get(rows[3].videoUrl)).status, 'saved');
  await a.bridge.resume(); assert.equal(a.requests.length, 21);
  a.advance(60000); await a.bridge.resume();
  assert.deepEqual(methods(a).slice(21), ['GET', 'DELETE', 'GET']);
  assert.equal((await a.store.get(rows[3].videoUrl)).status, 'deleted');
});

test('delete budget waits for staggered expiry without wasting preflight and can be undone', async () => {
  const a = app(); await a.record(); await a.call('watch-list-refresh', { videoUrl: A });
  a.data.readerPanelBudget = { list: Array(18).fill(50000), delete: Array(18).fill(70000) };
  const queued = await deleteRow(a, { videoUrl: A });
  assert.equal(queued.retryAt, 130000); assert.equal(a.requests.length, 1);
  const page = await a.call('watch-list-page');
  assert.equal(page.items[0].queuedAction.state, 'waiting');
  assert.ok(!JSON.stringify(page).includes('deleteVersion'));
  assert.ok(!JSON.stringify(a.data.readerDeleteQueue).includes('Private saved note'));
  assert.ok(!JSON.stringify(a.data.readerDeleteQueue).includes('fixture-token'));
  assert.equal((await a.call('watch-list-undo-delete', { videoUrl: A, id: 'doc-a' })).ok, true);
  a.advance(60000); await a.bridge.resume();
  assert.deepEqual(methods(a), ['GET']); assert.equal((await a.store.get(A)).status, 'saved');
});

test('429 from DELETE survives restart, honours Retry-After, and rechecks before retrying', async () => {
  const a = app({ responder: (url, init) => init.method === 'DELETE' ? { status: 429, retryAfter: '120' } : null });
  await a.record(); const result = await deleteRow(a, { videoUrl: A });
  assert.equal(result.queued, true); assert.equal(result.retryAt, 220000);
  assert.deepEqual(methods(a), ['GET', 'GET', 'DELETE']);
  const b = app({ stored: a.data }); await b.record(); await b.bridge.resume();
  b.advance(119999); await b.bridge.resume(); assert.equal(b.requests.length, 0);
  b.advance(1); await Promise.all([b.bridge.resume(), b.bridge.resume()]);
  assert.deepEqual(methods(b), ['GET', 'DELETE', 'GET']);
  assert.equal((await b.store.get(A)).status, 'deleted');
});

test('queued deletes stop on changed notes, replacement saves or account changes', async () => {
  for (const change of ['notes', 'save', 'account']) {
    const a = app(); await a.record();
    const ticket = await a.call('watch-list-prepare-delete', { videoUrl: A });
    a.data.readerPanelBudget = { list: Array(18).fill(100000) };
    const queued = await a.call('watch-list-delete', { token: ticket.token, confirmed: true });
    assert.equal(queued.queued, true);
    assert.equal((await a.call('watch-list-delete', { token: ticket.token, confirmed: true })).code, 'invalid_confirmation');
    a.advance(60000);
    if (change === 'notes') a.documents.get('doc-a').notes += ' edit';
    if (change === 'save') await a.record();
    if (change === 'account') a.changeToken('other');
    await a.bridge.resume();
    assert.equal(a.requests.some(r => r.method === 'DELETE'), false);
    assert.equal((await a.call('watch-list-page')).items[0].queuedAction.state, 'failed');
  }
});

test('uncertain DELETE reconciles absence or reports failure without repeating a mutation', async () => {
  for (const removed of [true, false]) {
    const a = app({ responder: (url, init, documents) => {
      if (init.method === 'DELETE') {
        if (removed) documents.delete('doc-a');
        return new Error('disconnected');
      }
    } });
    await a.record();
    assert.equal((await deleteRow(a, { videoUrl: A })).checkOnly, true);
    a.advance(1000); await a.bridge.resume(); await a.bridge.resume();
    assert.deepEqual(methods(a), ['GET', 'GET', 'DELETE', 'GET']);
    assert.equal((await a.store.get(A)).status, removed ? 'deleted' : 'saved');
    if (!removed) assert.equal(a.data.readerDeleteQueue[A].code, 'delete_uncertain');
  }
});

test('a pending new summary gets the last read ahead of a queued deletion and hover', async () => {
  const a = app(); await a.record(); await a.record(B, 'doc-b'); await a.reader.remember(B, 'doc-b');
  const ticket = await a.call('watch-list-prepare-delete', { videoUrl: A });
  a.data.readerPanelBudget = { list: [50000, ...Array(17).fill(100000)] };
  await a.call('watch-list-delete', { token: ticket.token, confirmed: true });
  a.data.readerSummaryJobs = { [B]: { id: 'doc-b', status: 'pending', attempts: 0, savedAt: 100000 } };
  a.advance(10000); await a.bridge.resume();
  assert.equal(a.data.readerDeleteQueue[A].state, 'waiting');
  assert.equal((await a.reader.handle({ type: 'reader-card-get', pageUrl: B, targetUrl: B })).rateLimitSource, 'local');
  assert.equal(a.requests.length, 1);
  assert.equal((await a.reader.handle({ type: 'reader-summary-get', first: true, pageUrl: B })).document.summary, 'Reader summary');
  assert.equal(a.requests.length, 2);
});

test('a queued hover waits behind preflight, DELETE and verification', async () => {
  let release, reads = 0;
  const a = app({ stored: { readerPanelBudget: { list: Array(15).fill(100000) } }, responder: async (url, init) => {
    if (!init.method && ++reads === 2) await new Promise(resolve => { release = resolve; });
  } });
  await a.record(); await a.record(B, 'doc-b'); await a.reader.remember(B, 'doc-b');
  const prepared = await a.call('watch-list-prepare-delete', { videoUrl: A });
  const deletion = a.call('watch-list-delete', { token: prepared.token, confirmed: true });
  while (!release) await new Promise(setImmediate);
  const hover = a.reader.handle({ type: 'reader-card-get', pageUrl: B, targetUrl: B }); release();
  assert.equal((await deletion).ok, true); assert.equal((await hover).rateLimitSource, 'local');
  assert.deepEqual(methods(a), ['GET', 'GET', 'DELETE', 'GET']);
});

test('exact tag filtering streams retained history, intersects query/channel/location and paginates without Reader calls', async () => {
  const a = app();
  for (let i=0;i<29;i++) {
    const videoUrl = `https://www.youtube.com/watch?v=tags_${i}`, id = `tags-${i}`; a.advance(1);
    await a.record(videoUrl,id,{title:'Quiet craft',author:'Maker'});
    await a.store.verify(videoUrl,{id,videoUrl,title:'Quiet craft',author:'Maker',location:i===0?'archive':'later',tags:i<27?['Deep work','Café research']:['Deep workplace'],summary:''});
  }
  let cursor = null, found = [];
  do { const page = await a.call('watch-list-page',{tag:'  DEEP   WORK ',query:'craft',channel:'Maker',cursor}); assert.equal(page.ok,true); found.push(...page.items.map(row=>row.videoUrl)); cursor = page.nextCursor; } while(cursor);
  assert.equal(found.length,26); assert.equal(new Set(found).size,26);
  assert.equal((await a.call('watch-list-page',{tag:'Deep work',filter:'archive'})).items.length,1);
  assert.equal((await a.call('watch-list-page',{tag:'work'})).items.length,0);
  assert.equal((await a.call('watch-list-page',{tag:'Cafe\u0301 research',query:'deep work'})).items.length,12);
  assert.equal((await a.call('watch-list-page',{tag:'Deep work',channel:'Other'})).items.length,0);
  assert.equal((await a.call('watch-list-page',{query:'deep workplace'})).items.length,2);
  for (const tag of [{},['Deep work'],'x'.repeat(201)]) assert.equal((await a.call('watch-list-page',{tag})).code,'invalid_request');
  assert.equal(a.requests.length,0);
});

test('unavailable/failing tag reads preserve same-document tags, explicit empty clears, and missing/replacement never match stale tags', async () => {
  let fail = false; const a = app({responder:()=>fail?new Error('offline'):null}); await a.record();
  assert.equal((await a.call('watch-list-page',{tag:'Learning'})).items.length,0);
  await a.call('watch-list-refresh',{videoUrl:A}); delete a.documents.get('doc-a').tags;
  await a.call('watch-list-refresh',{videoUrl:A}); assert.deepEqual(Array.from((await a.store.get(A)).tags),['Learning']);
  fail = true; assert.equal((await a.call('watch-list-refresh',{videoUrl:A})).ok,false);
  assert.equal((await a.call('watch-list-page',{tag:'Learning'})).items.length,1);
  await a.store.mark(A,'doc-a','missing'); assert.equal((await a.call('watch-list-page',{tag:'Learning',filter:'all'})).items.length,0);
  fail = false; await a.call('watch-list-refresh',{videoUrl:A}); assert.equal((await a.store.get(A)).tags,null);
  a.documents.get('doc-a').tags = {learning:{name:'Learning'}}; await a.call('watch-list-refresh',{videoUrl:A});
  a.documents.get('doc-a').tags = {}; await a.call('watch-list-refresh',{videoUrl:A}); assert.deepEqual(Array.from((await a.store.get(A)).tags),[]);
  await a.store.verify(A,{id:'doc-a',videoUrl:A,tags:['Learning'],location:'later'});
  await a.record(A,'replacement'); assert.equal((await a.call('watch-list-page',{tag:'Learning',filter:'all'})).items.length,0);
});

test('saved durations persist with source association and survive Reader verification without changing freshness semantics', async () => {
  const a = app(); await a.record(A, 'doc-a', { durationVideoUrl: A, durationSeconds: 3661 });
  assert.equal((await a.store.get(A)).durationSeconds, 3661); assert.equal((await a.store.get(A)).checkedAt, 0);
  await a.store.verify(A, a.context.MVSReaderCore.cleanDocument(raw(), A));
  assert.equal((await a.store.get(A)).durationSeconds, 3661); assert.equal((await a.store.get(A)).checkedAt, 100000);
  await a.record(A, 'doc-a', { durationVideoUrl: B, durationSeconds: 99 }); assert.equal((await a.store.get(A)).durationSeconds, 3661);
  await a.record(A, 'doc-a', { durationVideoUrl: A, durationSeconds: Infinity }); assert.equal((await a.store.get(A)).durationSeconds, 3661);
  await a.record(A, 'doc-a', { durationVideoUrl: A, durationIsLive: true, durationSeconds: 600 });
  assert.equal((await a.store.get(A)).durationSeconds, null); assert.equal((await a.store.page({filter:'all'})).items[0].durationSeconds, null);
});
test('old records use existing YT Lists caches only for matching IDs without network or history migration/rewrite', async () => {
  const a = app({stored:{ readerSavedUrls: {[A]:1,[B]:2}, ytListsDurationCache: {alpha:{seconds:65,isLive:false}, beta:Infinity}, ytListsFeedCache:{channel:{items:[
    {videoId:'alpha',link:B,durationSeconds:999,isLive:false}, {videoId:'beta',link:B,durationSeconds:3661,isLive:false}
  ]}} }});
  const page = await a.store.page({filter:'all'});
  assert.equal(page.items.find(item=>item.videoUrl===A).durationSeconds,65); assert.equal(page.items.find(item=>item.videoUrl===B).durationSeconds,3661);
  assert.equal((await a.store.get(A)).durationSeconds,undefined); assert.equal(a.requests.length,0);
  a.data.ytListsDurationCache.alpha = -1; a.data.ytListsFeedCache.channel.items = [{videoId:'alpha',link:B,durationSeconds:999,isLive:false}];
  assert.equal((await a.store.page({filter:'all'})).items.find(item=>item.videoUrl===A).durationSeconds,null);
  await a.record(B); assert.equal((await a.store.get(B)).durationSeconds,null);
});
test('cache reuse on a new save remains local, and a captured live state suppresses cached DVR lengths', async () => {
  const a = app({stored:{ytListsDurationCache:{alpha:{seconds:65,isLive:false}}}}); await a.record(); assert.equal((await a.store.get(A)).durationSeconds,65);
  await a.record(A,'doc-a',{durationVideoUrl:A,durationIsLive:true}); assert.equal((await a.store.get(A)).durationSeconds,null);
  await a.record(A,'doc-a',{}); assert.equal((await a.store.get(A)).durationIsLive,true);
  await a.record(A,'doc-a',{durationVideoUrl:A,durationSeconds:90}); assert.equal((await a.store.get(A)).durationSeconds,90); assert.equal((await a.store.get(A)).durationIsLive,false);
  assert.equal(a.requests.length,0);
});

test('legacy and live YT Lists caches cannot become fixed runtime badges on old or newly saved records', async () => {
  const a = app({ stored: { readerSavedUrls: { [A]: 1 }, ytListsDurationCache: { alpha: 7200 },
    ytListsFeedCache: { channel: { items: [{ videoId: 'alpha', link: A, durationSeconds: 7200 }] } } } });
  assert.equal((await a.store.page({ filter: 'all' })).items[0].durationSeconds, null);
  await a.record(); assert.equal((await a.store.get(A)).durationSeconds, null);
  a.data.ytListsDurationCache.alpha = { seconds: 7200, isLive: true };
  a.data.ytListsFeedCache.channel.items[0].isLive = false;
  assert.equal((await a.store.page({ filter: 'all' })).items[0].durationSeconds, null);
  a.data.ytListsDurationCache.alpha = { seconds: 65, isLive: false };
  a.data.ytListsFeedCache.channel.items[0].isLive = true;
  assert.equal((await a.store.page({ filter: 'all' })).items[0].durationSeconds, null);
  a.data.ytListsFeedCache.channel.items = [];
  assert.equal((await a.store.page({ filter: 'all' })).items[0].durationSeconds, 65); assert.equal(a.requests.length, 0);
});
test('background save retains only duration metadata explicitly tied to its captured target URL', async () => {
  for (const durationVideoUrl of [A, B]) {
    const a = app({responder: url => url.endsWith('/save/') ? {status:201,id:'doc-a'} : null}); a.loadBackground();
    const result = await a.message({type:'save-to-reader',pageUrl:A,title:'Synthetic video',author:'Synthetic channel',durationVideoUrl,durationSeconds:65},
      {id:'extension',frameId:0,url:'chrome-extension://extension/feed.html',tab:{id:1,url:A}});
    assert.equal(result.ok,true); assert.equal((await a.store.get(A)).durationSeconds,durationVideoUrl===A?65:null);
    const sent = JSON.parse(a.requests.find(request=>request.url.endsWith('/save/')).body);
    assert.equal(sent.durationSeconds,undefined); assert.equal(sent.durationVideoUrl,undefined);
  }
});

test('durable summary schedule fills actual IndexedDB/Watch bridge cache without a manual refresh; missing early identity retains save', async () => {
  let absent = true;
  const a = app({ responder: (url, init, docs) => absent ? { results: [] } : { results: [docs.get('doc-a')] } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../reader-summary-service.js'), 'utf8'), a.context);
  const summary = a.context.MVSReaderSummaryService.create({ storage: a.context.chrome.storage.local, reader: a.reader, now: () => testClock });
  let testClock = 100000;
  await a.reader.remember(A, 'doc-a'); await a.record(); await summary.recordSave(A, 'doc-a');
  const bridge = a.context.MVSReaderWatchService.create({ store: a.store, reader: summary });
  let page = await bridge.handle({ type: 'watch-list-page', filter: 'all' }, scope);
  assert.equal(page.items[0].summaryJob.status, 'pending'); assert.equal(a.requests.length, 0);
  const pending = await bridge.handle({ type: 'watch-list-refresh', videoUrl: A, id: 'doc-a' }, scope);
  assert.equal(pending.summaryState, 'pending'); assert.equal(a.requests.length, 0);
  await new Promise(setImmediate); testClock += 15000; a.advance(15000); await summary.resume();
  assert.equal(a.data.readerDocuments[A].id, 'doc-a'); assert.equal((await a.store.get(A)).status, 'saved'); assert.equal(a.requests.length, 1);
  absent = false; testClock += 15000; a.advance(15000); await summary.resume();
  page = await bridge.handle({ type: 'watch-list-page', filter: 'all' }, scope);
  assert.equal(page.items[0].summary, 'Reader summary'); assert.equal(page.items[0].summaryJob.status, 'ready'); assert.equal(a.requests.length, 2);
  assert.ok(a.notifications.length >= 2); assert.ok(!JSON.stringify(page).includes('Private saved note'));
});

test('Archive and watched verifies and persists both fields, including when Reader only applies the move', async () => {
  for (const ignoreProgress of [false, true]) {
    const a = app({ responder: (url, init, documents) => {
      if (ignoreProgress && init.method === 'PATCH') {
        documents.get('doc-a').location = 'archive';
        return { id: 'doc-a' };
      }
    } });
    await a.record();
    const move = baseLocation => a.call('watch-list-move', { videoUrl: A, id: 'doc-a', location: 'archive', baseLocation, markWatched: true });
    assert.equal((await move('shortlist')).code, 'location_conflict');
    assert.equal(a.requests.filter(request => request.method === 'PATCH').length, 0);
    const result = await move('later');
    assert.equal(result.ok, !ignoreProgress);
    assert.equal(result.code, ignoreProgress ? 'progress_not_applied' : undefined);
    const [patch] = a.requests.filter(request => request.method === 'PATCH');
    assert.equal(patch.url, 'https://readwise.io/api/v3/update/doc-a/');
    assert.deepEqual(JSON.parse(patch.body), { location: 'archive', reading_progress: 1 });
    const [archived] = (await a.store.page({ filter: 'archive' })).items;
    assert.equal(archived.readingProgress, ignoreProgress ? null : 1);
    assert.equal(a.documents.get('doc-a').notes, 'Private saved note');
    assert.equal(a.requests.filter(request => request.method === 'PATCH').length, 1);
    if (!ignoreProgress) {
      assert.equal((await move('archive')).ok, true);
      assert.equal(a.requests.filter(request => request.method === 'PATCH').length, 1);
    }
  }
});

test('Mark as watched PATCHes only reading_progress=1, verifies 100%, persists it and leaves notes/location intact', async () => {
  const a = app(); await a.record();
  const result = await a.call('watch-list-mark-watched', { videoUrl: A, id: 'doc-a' });
  assert.equal(result.ok, true); assert.equal(a.requests.length, 3);
  const patch = a.requests[1]; assert.equal(patch.method, 'PATCH');
  assert.equal(patch.url, 'https://readwise.io/api/v3/update/doc-a/');
  assert.deepEqual(JSON.parse(patch.body), { reading_progress: 1 });
  assert.equal(a.documents.get('doc-a').notes, 'Private saved note'); assert.equal(a.documents.get('doc-a').location, 'later');
  assert.equal((await a.store.get(A)).readingProgress, 1);
  assert.equal((await a.store.page({ filter: 'all' })).items[0].readingProgress, 1);
  assert(!JSON.stringify(result).includes('Private saved note'));
  assert.equal((await a.call('watch-list-mark-watched', { videoUrl: A, id: 'doc-a' })).ok, true);
  assert.equal(a.requests.filter(r => r.method === 'PATCH').length, 1, 'already complete is a read-only success');
  a.documents.get('doc-a').reading_progress = 0.25;
  await a.call('watch-list-refresh', { videoUrl: A, id: 'doc-a' });
  assert.equal((await a.store.get(A)).readingProgress, 0.25);
  await a.record(A, 'replacement'); assert.equal((await a.store.get(A)).readingProgress, null);
});

test('watched source/ID, replacement, sender and credential guards prevent stale writes', async () => {
  for (const kind of ['source', 'missing', 'replacement', 'sender', 'auth', 'unlinked']) {
    let a, current = true;
    a = app({ responder: (url, init, docs) => {
      if (kind === 'replacement') a.data.readerDocuments = { [A]: { id: 'replacement', at: 1 } };
      if (kind === 'sender') current = false;
      if (kind === 'auth') a.data.readerToken = 'changed';
    } });
    await a.record(A, kind === 'unlinked' ? null : 'doc-a');
    if (kind === 'source') a.documents.get('doc-a').source_url = B;
    if (kind === 'missing') a.documents.delete('doc-a');
    const reply = await a.call('watch-list-mark-watched', { videoUrl: A, id: 'doc-a' }, { ...scope, isCurrent: () => current });
    assert.equal(reply.ok, false, kind); assert(!a.requests.some(r => r.method === 'PATCH'), kind);
  }
});

test('watched failures and ignored updates never report success or retry', async () => {
  for (const kind of ['ignored', 'offline', 'readback', 'auth', 'rate']) {
    let reads = 0;
    const a = app({ responder: (url, init) => {
      if (init.method === 'PATCH') {
        if (kind === 'offline') return Error('offline');
        if (kind === 'auth') return { status: 401 };
        if (kind === 'rate') return { status: 429 };
        return { id: 'doc-a' }; // Reader ignored the update
      }
      if (++reads === 2 && kind === 'readback') return Error('offline');
    } });
    await a.record();
    const reply = await a.call('watch-list-mark-watched', { videoUrl: A, id: 'doc-a' });
    assert.equal(reply.ok, false, kind); assert.notEqual((await a.store.get(A)).readingProgress, 1, kind);
    assert.equal(a.requests.filter(r => r.method === 'PATCH').length, 1, kind);
    assert.equal(reply.code, { ignored: 'progress_not_applied', offline: 'progress_uncertain', readback: 'progress_uncertain', auth: 'unauthorized', rate: 'rate_limited' }[kind]);
  }
  const limited = app({ stored: { readerPanelBudget: { list: Array(17).fill(100000) } } }); await limited.record();
  assert.equal((await limited.call('watch-list-mark-watched', { videoUrl: A, id: 'doc-a' })).code, 'rate_limited');
  assert.equal(limited.requests.length, 0, 'capacity is checked before beginning a write flow');
});

test('standalone feed Reader responses without an ID retain a usable unlinked history entry', async () => {
  const a = app({ responder: () => ({ status: 201 }) });
  a.loadBackground();
  const reply = await a.message({ type: 'save-to-reader', pageUrl: A, title: 'Saved title', author: 'Saved author' },
    { id: 'extension', frameId: 0, url: 'chrome-extension://extension/feed.html', tab: { id: 1, url: A } });
  assert.equal(reply.ok, true);
  assert.equal(reply.historyWarning, false);
  assert.ok(a.data.readerSavedUrls[A]);
  const entry = await a.store.get(A);
  assert.equal(entry.readerId, null);
  assert.equal(entry.title, 'Saved title');
  assert.equal(await a.store.cachedSummary(A, undefined), null);
  assert.equal(a.requests.length, 1);
});

test('worker alarm drains a backlog one card at a time after the page closes', async () => {
  const a = app(), rows = await seedDeletionTrace(a, 3);
  const alarms = new Map();
  const worker = a.context.MVSReaderWatchService.create({
    store: a.store, reader: a.reader, now: () => 160000,
    alarms: { create: (name, { when }) => alarms.set(name, when), clear: name => alarms.delete(name) }
  });
  for (const row of rows) await a.call('watch-list-refresh', row);
  a.data.readerPanelBudget = { list: Array(18).fill(100000) };
  for (const row of rows) assert.equal((await deleteRow(a, row)).queued, true);
  a.advance(60000);
  await worker.resume();
  assert.equal(alarms.get('reader-delete-queue'), 160250);
  assert.equal(Object.keys(a.data.readerDeleteQueue).length, 2);
  assert.equal((await worker.handle({ type: 'watch-list-undo-delete', ...rows[1] }, scope)).ok, true);
  await worker.resume();
  assert.equal(alarms.size, 0);
  assert.deepEqual(methods(a).slice(3), ['GET', 'DELETE', 'GET', 'GET', 'DELETE', 'GET']);
  assert.equal((await a.store.get(rows[1].videoUrl)).status, 'saved');
});

test('interrupted running deletion resumes with only a read even if the original document still exists', async () => {
  const a = app(); await a.record();
  const ticket = await a.call('watch-list-prepare-delete', { videoUrl: A });
  a.data.readerPanelBudget = { list: Array(18).fill(100000) };
  await a.call('watch-list-delete', { token: ticket.token, confirmed: true });
  a.data.readerDeleteQueue[A].state = 'running';
  a.data.readerPanelBudget = {};
  const b = app({ stored: a.data }); await b.record(); await b.bridge.resume();
  assert.deepEqual(methods(b), ['GET']);
  assert.equal(b.data.readerDeleteQueue[A].code, 'delete_uncertain');
});

test('a Reader timestamp change before Trash succeeds on the first click with one exact DELETE', async () => {
  const a = app(); await a.record();
  const doc = a.documents.get('doc-a');
  doc.updated_at = new Date(90000).toISOString();
  await a.call('watch-list-refresh', { videoUrl: A });
  a.advance(10000);
  Object.assign(doc, { updated_at: new Date(105000).toISOString(), reading_progress: 0.5, summary: 'Ready' });
  const result = await deleteRow(a, { videoUrl: A, id: 'doc-a' });
  assert.equal(result.ok, true, result.code);
  assert.equal(a.documents.has('doc-a'), false);
  assert.equal(a.documents.has('doc-b'), true);
  assert.equal((await a.store.get(A)).status, 'deleted');
  assert.equal(a.requests.filter(r => r.method === 'DELETE').length, 1);
  assert.equal(a.requests.find(r => r.method === 'DELETE').url, 'https://readwise.io/api/v3/delete/doc-a/');
});

test('pre-existing edits to the title, notes, location or tags still stop Trash', async () => {
  for (const edit of [{ title: 'Renamed' }, { notes: 'New note' }, { location: 'archive' }, { tags: ['Keep'] }]) {
    const a = app(); await a.record();
    const doc = a.documents.get('doc-a');
    doc.updated_at = new Date(90000).toISOString();
    await a.call('watch-list-refresh', { videoUrl: A });
    Object.assign(doc, edit, { updated_at: new Date(99000).toISOString() });
    const result = await deleteRow(a, { videoUrl: A });
    assert.equal(result.code, 'delete_conflict');
    assert.deepEqual(methods(a), ['GET', 'GET']);
    assert.equal((await a.store.get(A)).status, 'saved');
  }
});

test('an update after preparation blocks both immediate and rate-limited deletion', async () => {
  for (const queued of [false, true]) {
    const a = app(); await a.record();
    const doc = a.documents.get('doc-a');
    doc.updated_at = new Date(90000).toISOString();
    await a.call('watch-list-refresh', { videoUrl: A });
    const ticket = await a.call('watch-list-prepare-delete', { videoUrl: A });
    if (queued) a.data.readerPanelBudget = { blockedUntil: 160000 };
    a.advance(1000);
    doc.updated_at = new Date(101000).toISOString();
    const result = await a.call('watch-list-delete', { token: ticket.token, confirmed: true });
    if (queued) {
      assert.equal(result.queued, true);
      a.advance(60000); await a.bridge.resume();
      assert.equal(a.data.readerDeleteQueue[A].code, 'delete_conflict');
    } else assert.equal(result.code, 'delete_conflict');
    assert.deepEqual(methods(a), ['GET', 'GET']);
  }
});

test('older cached hashes allow unchanged documents or earlier timestamp drift without unseen notes', async () => {
  for (const mode of ['exact', 'progress', 'new note', 'new title']) {
    const a = app(); await a.record();
    const doc = a.documents.get('doc-a');
    doc.updated_at = new Date(90000).toISOString();
    if (mode !== 'exact') doc.notes = '';
    await a.call('watch-list-refresh', { videoUrl: A });
    const core = a.context.MVSReaderCore, get = a.store.get;
    const legacy = await core.deletionVersion(core.cleanDocument(doc, A));
    a.store.get = async url => ({ ...await get(url), deleteVersion: legacy });
    if (mode !== 'exact') doc.updated_at = new Date(99000).toISOString();
    if (mode === 'new note') doc.notes = 'Private new note';
    if (mode === 'new title') doc.title = 'Changed';
    const result = await deleteRow(a, { videoUrl: A });
    if (mode === 'exact' || mode === 'progress') assert.equal(result.ok, true, mode);
    else assert.equal(result.code, 'delete_conflict', mode);
    assert.equal(a.documents.has('doc-a'), !result.ok);
  }
});

test('a cached confirmation still detects title or timestamp edits and requires fresh review', async () => {
  for (const field of ['title', 'updated_at']) {
    const a = app(); await a.record(); await a.call('watch-list-refresh', { videoUrl: A });
    a.documents.get('doc-a')[field] = 'changed';
    const ticket = await a.call('watch-list-prepare-delete', { videoUrl: A });
    assert.equal(ticket.title, 'Saved video'); assert.equal(a.requests.length, 1);
    assert.equal((await a.call('watch-list-delete', { token: ticket.token, confirmed: true })).code, 'delete_conflict');
    assert.deepEqual(methods(a), ['GET', 'GET']);
    assert.equal((await a.store.get(A)).status, 'saved');
  }
});

test('a second card without a fingerprint queues during Reader cooldown and drains after the first', async () => {
  let limited = true;
  const a = app({ responder: () => limited ? { status: 429, retryAfter: '120' } : null });
  for (const [url, id] of [[A, 'doc-a'], [B, 'doc-b']]) await a.record(url, id, { title: 'Saved video' });
  await a.store.verify(A, a.context.MVSReaderCore.cleanDocument(raw(), A));
  Object.assign(a.documents.get('doc-b'), { notes: '', updated_at: new Date(99000).toISOString() });
  assert.equal((await deleteRow(a, { videoUrl: A })).queued, true);
  assert.equal((await deleteRow(a, { videoUrl: B })).queued, true);
  assert.deepEqual(methods(a), ['GET']);
  const page = await a.call('watch-list-page', { query: 'unmatched' });
  assert.equal(page.items.length, 0); assert.equal(page.actionQueue.length, 2);
  assert.ok(!JSON.stringify(page.actionQueue).includes('account'));
  limited = false; a.advance(120000);
  await a.bridge.resume(); await a.bridge.resume();
  assert.equal(a.documents.size, 0);
  assert.equal((await a.call('watch-list-page')).actionQueue.length, 0);
});

test('Shortlist joins a deletion during the same cooldown and verifies the location after retry', async () => {
  const a = app();
  await a.record(); await a.record(B, 'doc-b');
  await a.call('watch-list-refresh', { videoUrl: A });
  await a.call('watch-list-refresh', { videoUrl: B });
  a.data.readerPanelBudget.blockedUntil = 160000;
  await deleteRow(a, { videoUrl: A });
  const move = await a.call('watch-list-move', { videoUrl: B, id: 'doc-b', location: 'shortlist', baseLocation: 'later' });
  assert.equal(move.queued, true);
  assert.deepEqual(methods(a), ['GET', 'GET']);
  const page = await a.call('watch-list-page');
  assert.equal(page.actionQueue.length, 2);
  assert.equal(page.actionQueue[1].location, 'shortlist');
  a.advance(60000); await a.bridge.resume(); await a.bridge.resume();
  assert.deepEqual(methods(a).slice(2), ['GET','DELETE','GET','GET','PATCH','GET']);
  assert.equal((await a.store.get(B)).location, 'shortlist');
  assert.equal((await a.call('watch-list-page')).actionQueue.length, 0);
});

test('a 429 verifying a Shortlist move queues only a read, never repeats PATCH', async () => {
  let reads = 0;
  const a = app({ responder: (url, init) => !init.method && ++reads === 2 ? { status: 429, retryAfter: '120' } : null });
  await a.record();
  const result = await a.call('watch-list-move', { videoUrl: A, id: 'doc-a', location: 'shortlist', baseLocation: 'later' });
  assert.equal(result.checkOnly, true);
  assert.equal(result.retryAt, 220000);
  a.advance(120000); await a.bridge.resume();
  assert.deepEqual(methods(a), ['GET', 'PATCH', 'GET', 'GET']);
  assert.equal((await a.store.get(A)).location, 'shortlist');
});

test('a deferred first lookup rejects unseen notes, changed titles and unverified or newer edits', async () => {
  for (const change of [{ notes: 'unseen' }, { title: 'other' }, { updated_at: '' }, { updated_at: new Date(101000).toISOString() }]) {
    const a = app({ stored: { readerPanelBudget: { blockedUntil: 160000 } } });
    await a.record(A, 'doc-a', { title: 'Saved video' });
    Object.assign(a.documents.get('doc-a'), { notes: '', updated_at: new Date(99000).toISOString() }, change);
    assert.equal((await deleteRow(a, { videoUrl: A })).queued, true);
    a.advance(60000); await a.bridge.resume();
    assert.deepEqual(methods(a), ['GET']);
    assert.equal(a.data.readerDeleteQueue[A].code, 'delete_conflict');
  }
});

test('a waiting Shortlist move can be undone and refuses to overwrite another location', async () => {
  for (const undo of [true, false]) {
    const a = app({ stored: { readerPanelBudget: { blockedUntil: 160000 } } });
    await a.record();
    const row = { videoUrl: A, id: 'doc-a' };
    assert.equal((await a.call('watch-list-move', { ...row, location: 'shortlist', baseLocation: 'later' })).queued, true);
    if (undo) assert.equal((await a.call('watch-list-undo-delete', row)).ok, true);
    a.documents.get('doc-a').location = 'archive';
    a.advance(60000); await a.bridge.resume();
    assert.deepEqual(methods(a), undo ? [] : ['GET']);
    if (!undo) assert.equal(a.data.readerDeleteQueue[A].code, 'location_conflict');
  }
});

test('queued summary refresh survives restart and updates only the exact card after cooldown', async () => {
  const a = app({ responder: () => ({ status: 429, retryAfter: '120' }) });
  await a.record();
  const row = { videoUrl: A, id: 'doc-a' };
  for (let i = 0; i < 2; i++) assert.equal((await a.call('watch-list-refresh', row)).queued, true);
  assert.equal(a.requests.length, 1);
  const page = await a.call('watch-list-page');
  assert.equal(page.actionQueue.length, 1);
  assert.equal(page.actionQueue[0].kind, 'refresh');
  assert.equal(page.items[0].queuedAction.kind, 'refresh');
  const b = app({ stored: a.data }); await b.record();
  b.advance(119999); await b.bridge.resume(); assert.equal(b.requests.length, 0);
  b.advance(1); await b.bridge.resume();
  assert.deepEqual(methods(b), ['GET']);
  assert.equal((await b.call('watch-list-page')).items[0].summary, 'Reader summary');
  assert.equal((await b.call('watch-list-page')).actionQueue.length, 0);
});

test('queued refresh skips an automatic result, respects Undo and leaves the last slot for a new summary', async () => {
  const a = app({ stored: { readerPanelBudget: { list: [50000, ...Array(17).fill(100000)] } } });
  await a.record(); await a.record(B, 'doc-b');
  for (const videoUrl of [A, B]) assert.equal((await a.call('watch-list-refresh', { videoUrl })).queued, true);
  a.data.readerSummaryJobs = { [A]: { id: 'doc-a', savedAt: 100000, status: 'pending', attempts: 0, nextAt: 115000 } };
  a.advance(10000); await a.bridge.resume();
  assert.equal(a.requests.length, 0);
  assert.equal((await a.call('watch-list-undo-delete', { videoUrl: B, id: 'doc-b' })).ok, true);
  a.advance(5000); await a.reader.remember(A, 'doc-a');
  assert.equal((await a.reader.handle({ type: 'reader-summary-get', first: true, pageUrl: A })).ok, true);
  await a.bridge.resume(); a.advance(60000); await a.bridge.resume();
  assert.deepEqual(methods(a), ['GET']);
  const page = await a.call('watch-list-page');
  assert.equal(page.actionQueue.length, 0);
  assert.equal(page.items.find(item => item.videoUrl === A).summary, 'Reader summary');
});
