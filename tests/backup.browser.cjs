// Exercise the real extension, download and file picker, with two independent
// browser profiles. The fixture never uses a personal profile or live accounts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const extension = path.resolve(__dirname, '..');
const password = 'offline fixture password 🌲';
async function captureDialog(page, name) {
  if (!process.env.MVS_TEST_OUTPUT) return;
  const output = path.join(process.env.MVS_TEST_OUTPUT,'backup');
  fs.mkdirSync(output,{recursive:true});
  await page.screenshot({path:path.join(output, name + '.png'), animations:'disabled'});
}
async function install(t, profile) {
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : { channel: 'chromium' }),
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
  });
  t.after(() => context.close());
  context.setDefaultTimeout(12000);
  await context.route('**/*', route => route.request().url().startsWith('chrome-extension://') ? route.continue() : route.abort());
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:30000});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(new URL('options.html#backup', worker.url()).href);
  await worker.evaluate(async () => { await MVSLuna.storage(indexedDB)(); });
  return { context, worker, page };
}

async function seed({worker, page}) {
  await page.evaluate(async () => {
    await chrome.storage.local.set({readerToken:'offline-reader-token', raindropToken:'offline-raindrop-token'});
    await chrome.storage.sync.set({ytListsTheme:'system', ytListsHideShorts:true});
  });
  await worker.evaluate(async () => {
    const id = 'abcdefghijk', videoUrl = 'https://www.youtube.com/watch?v=' + id;
    const savedAt = Date.now() - 100000;
    const db = MVSLuna.storage(indexedDB);
    await db(id, () => ({
      id, videoUrl, title:'A portable library', author:'North', job:'fixture', status:'ready',
      savedAt, summary:'What a glacier leaves behind.', duration:240, lists:['ice'], rating:'useful',
      reviewedVersion:'fixture', watched:false, inProgress:true, resumeSeconds:45, resumeDuration:240,
      topic:'design', hasChat:true, hasNotes:true, completedAt:undefined
    }));
    const library = await db.open();
    await new Promise((resolve,reject) => {
      const tx = library.transaction(['library','history'],'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore('library');
      store.put([{id:'ice',name:'Field notes',channels:[],tags:[],hidden:false}], 'lists');
      store.put([{id:'idea',title:'A portable library',videoUrl,text:'Revisit in spring'}], 'takeaways');
      store.put({text:'0:45 – Moraine 🧊',revision:'note'}, 'scratchpad:' + id);
      store.put({content:'Ice and stone 🌲\n'.repeat(8000), cues:[[0,0],[5,1]]}, 'transcript:' + id);
      store.put({revision:'one',turns:[{id:'turn',question:'How?',answer:'Erosion.'}]}, 'chat:' + id);
      store.put(true, 'deleted:expired1234');
      store.put({paused:false,days:0,since:0}, 'historySettings');
      tx.objectStore('history').add({session:'visit',id,title:'A portable library',source:'Library',
        start:savedAt+1000,end:savedAt+46000,savedAt,parts:[],duration:240});
    });
    const history = MVSReaderWatchStore.create({storage:chrome.storage.local});
    await history.recordSave(videoUrl, 'reader-1', {title:'Saved to Reader',author:'North'});
    await history.verify(videoUrl,{videoUrl,id:'reader-1',summary:'Reader summary',location:'later',tags:['ice']});
    await chrome.storage.local.set({
      recentSavesCloud:{origin:'https://watchlater.chimping.chatgpt.site',token:'x'.repeat(43),
        generation:'generation',phase:'ready',scope:'offline',importComplete:true,syncedAt:savedAt,imported:1},
      readerPanelTheme:'dark', summariesQueue:[{id,savedAt}], summariesQueueDelay:8,
      summariesShowTranscript:true, summaryPrompt:'Use short paragraphs.', chatPrompt:'Use simple language.',
      watchTimerDefaultMinutes:31, ytLists:[{id:'list',name:'Geology',channels:[]}], ytListsTheme:'light',
      ytListsArchived:{[id]:savedAt}, raindropTags:['Ice'], readerDocuments:{[videoUrl]:{id:'reader-1',at:savedAt}},
      readerSavedUrls:{[videoUrl]:savedAt}, readerSummaryJobs:{[videoUrl]:{status:'ready',id:'reader-1',savedAt}}
    });
  });
}

// Independent of the backup implementation. Compare every stored key and raw
// value, including retained deletions and properties explicitly set to undefined.
async function snapshot(page) {
  return page.evaluate(async () => {
    const data = {local:await chrome.storage.local.get(null),sync:await chrome.storage.sync.get(null)};
    for (const {name, version} of await indexedDB.databases()) {
      const db = await new Promise((resolve,reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const stores = data[name] = {version};
      for (const store of db.objectStoreNames) {
        stores[store] = await new Promise((resolve,reject) => {
          const table = db.transaction(store).objectStore(store);
          const keys = table.getAllKeys(), values = table.getAll();
          values.onsuccess = () => resolve({keys:keys.result,values:values.result,indexes:[...table.indexNames]});
          values.onerror = () => reject(values.error);
        });
      }
      db.close();
    }
    return data;
  });
}

async function submit(page, label) {
  await page.getByRole('button',{name:label,exact:true}).click();
  await page.waitForFunction(() => !document.querySelector('#backup-submit').disabled);
}
async function succeeds(page, label) {
  await submit(page, label);
  const error = page.locator('#backup-message[data-error]');
  assert.equal(await error.count() ? await error.textContent() : '', '');
}

test('an encrypted Settings export restores exactly in a fresh install', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mvs-backup-'));
  try { await roundTrip(t, dir); }
  finally { t.after(() => fs.rmSync(dir, {recursive:true, force:true})); }
});

async function roundTrip(t, dir) {
  const source = await install(t, path.join(dir, 'source'));
  await seed(source);
  const expected = await snapshot(source.page);
  assert.ok(expected['mvs-luna-v1'].library.keys.includes('scratchpad:abcdefghijk'));
  assert.equal(expected['mvs-reader-watch-v1'].summaries.values[0].summary,'Reader summary');
  await source.page.locator('.section-nav a[href="#backup"]').click();
  await source.page.locator('.section-nav a[href="#backup"][aria-current]').waitFor();
  await captureDialog(source.page,'settings');
  await source.page.getByRole('button', {name:'Export backup', exact:true}).click();
  await captureDialog(source.page,'export');
  await source.page.locator('#backup-password').fill(password);
  await source.page.locator('#backup-repeat').fill('this does not match');
  await submit(source.page,'Download backup');
  assert.match(await source.page.locator('#backup-message').innerText(),/match/);
  await source.page.locator('#backup-repeat').fill(password);
  const [download] = await Promise.all([source.page.waitForEvent('download'), succeeds(source.page, 'Download backup')]);
  assert.match(download.suggestedFilename(), /\.mvsbackup$/);
  const filename = path.join(dir,download.suggestedFilename());
  await download.saveAs(filename);
  assert.doesNotMatch(fs.readFileSync(filename,'utf8'), /offline-reader-token|Moraine|A portable library/);
  await source.page.getByRole('button', {name:'Export backup', exact:true}).click();
  await source.page.locator('#backup-password').fill(password);
  await source.page.locator('#backup-repeat').fill(password);
  await source.page.locator('#backup-tokens').uncheck();
  const [omitted] = await Promise.all([source.page.waitForEvent('download'), succeeds(source.page,'Download backup')]);
  const noTokens = path.join(dir,'no-tokens.mvsbackup');
  await omitted.saveAs(noTokens);
  assert.deepEqual(await snapshot(source.page),expected);
  await source.context.close();

  const target = path.join(dir, 'fresh');
  const {page,context} = await install(t,target);
  const before = await snapshot(page);
  assert.equal(before.local.readerToken, undefined);
  await page.getByRole('button',{name:'Restore backup'}).click();
  await page.locator('#backup-file').setInputFiles(filename);
  await page.locator('#backup-password').fill('incorrect-password');
  await submit(page,'Check backup');
  assert.match(await page.locator('#backup-message').textContent(), /unlock/i);
  assert.deepEqual(await snapshot(page),before);
  await page.locator('#backup-password').fill(password);
  await succeeds(page,'Check backup');
  await captureDialog(page,'review');
  assert.deepEqual(await page.locator('#backup-counts dd').allTextContents(),['1','1','1','1','1','1','Included']);
  assert.deepEqual(await snapshot(page),before);
  await succeeds(page,'Restore and replace');
  assert.ok(await page.locator('#backup-pairing').isVisible());
  assert.equal(await page.locator('#backup-title').textContent(), 'Backup restored');
  assert.deepEqual(await snapshot(page),expected);
  await Promise.all([page.waitForEvent('load'), page.getByRole('button',{name:'Done'}).click()]);
  await page.waitForFunction(() => document.querySelector('#watch-timer-default-minutes').value === '31');
  assert.equal(await page.locator('#reader-token').inputValue(), 'offline-reader-token');
  assert.equal(await page.locator('#raindrop-token').inputValue(), 'offline-raindrop-token');
  await context.close();

  const reopened = await install(t,target);
  assert.deepEqual(await snapshot(reopened.page),expected);
  await reopened.page.goto(new URL('summaries.html',reopened.worker.url()).href);
  await reopened.page.locator('h2 a',{hasText:'A portable library'}).waitFor();
  await reopened.page.locator('#queue-toggle').click();
  assert.match(await reopened.page.locator('#play-queue').innerText(),/A portable library/);
  const library = await reopened.page.evaluate(() => MVSSummaryClient.send('list'));
  assert.equal(library.items[0].resumeSeconds,45);
  assert.equal(library.lists[0].name,'Field notes');
  assert.equal(library.takeaways[0].text,'Revisit in spring');
  const content = await reopened.page.evaluate(async row => {
    const {send} = MVSSummaryClient;
    const ref = {pageUrl:row.videoUrl, savedAt:row.savedAt, job:row.job};
    const {text} = await send('notes',ref);
    const {content,cues} = await send('transcript',ref);
    const {turns} = await send('chat',{...ref,action:'read'});
    return {text,first:content.split('\n')[0],cues,turns};
  },library.items[0]);
  assert.equal(content.text,'0:45 – Moraine 🧊');
  assert.equal(content.first,'Ice and stone 🌲');
  assert.deepEqual(content.cues,[[0,0],[5,1]]);
  assert.equal(content.turns[0].answer,'Erosion.');

  // A second restore in a populated profile must replace, not merge, and
  // must not use a cached transcript from the old copy of the same job.
  const options = await reopened.context.newPage();
  await options.goto(new URL('options.html#backup',reopened.worker.url()).href);
  await options.setViewportSize({width:360,height:600});
  await options.evaluate(async () => {
    await chrome.storage.local.set({orphan:true,summaryPrompt:'unsaved difference'});
    await chrome.storage.sync.set({retiredSetting:'old'});
  });
  await reopened.worker.evaluate(async () => {
    const db = MVSLuna.storage(indexedDB);
    await db('unused', () => ({id:'unused',status:'saved',title:'Remove on restore'}));
    await db.chat('abcdefghijk','fixture',{transcript:{content:'old copy',cues:[]}});
    await db.transcript('abcdefghijk','fixture');
  });
  await options.getByRole('button',{name:'Restore backup'}).click();
  await options.locator('#backup-file').setInputFiles(filename);
  await options.locator('#backup-password').fill(password);
  await succeeds(options,'Check backup');
  await captureDialog(options,'small-review');
  await submit(options,'Restore and replace');
  assert.match(await options.locator('#backup-message').textContent(),/Close other extension tabs/);
  assert.equal((await snapshot(options)).local.orphan,true);
  await options.getByRole('button',{name:'Cancel'}).click();
  assert.equal(await options.locator('#backup-password').inputValue(),'');
  await reopened.page.close();
  await options.getByRole('button',{name:'Restore backup'}).click();
  await options.locator('#backup-file').setInputFiles(filename);
  await options.locator('#backup-password').fill(password);
  await succeeds(options,'Check backup');
  await succeeds(options,'Restore and replace');
  assert.deepEqual(await snapshot(options),expected);
  assert.ok(await reopened.worker.evaluate(async () => {
    const db = MVSLuna.storage(indexedDB);
    return (await db.transcript('abcdefghijk','fixture')).content.startsWith('Ice and stone');
  }));
  await Promise.all([options.waitForEvent('load'),options.getByRole('button',{name:'Done'}).click()]);
  await options.getByRole('button',{name:'Restore backup'}).click();
  await options.locator('#backup-file').setInputFiles(noTokens);
  await options.locator('#backup-password').fill(password);
  await succeeds(options,'Check backup');
  assert.match(await options.locator('#backup-notice').innerText(),/removes current connection tokens/);
  await succeeds(options,'Restore and replace');
  assert.equal(await options.locator('#backup-pairing').isVisible(),false);
  for (const key of ['readerToken','raindropToken','recentSavesCloud']) delete expected.local[key];
  assert.deepEqual(await snapshot(options), expected);
}

test('restoring resumes queued summaries in the current worker without repeating interrupted work', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mvs-backup-'));
  try {
    const source = await install(t, path.join(dir,'source'));
    await source.worker.evaluate(async () => {
      await luna.ready;
      const db = MVSLuna.storage(indexedDB);
      for (const [id,status] of [['abcdefghijk','queued'],['lmnopqrstuv','generating']]) {
        await db(id, () => ({id, status, job:id, savedAt:1, videoUrl:'https://www.youtube.com/watch?v=' + id}));
      }
    });
    await source.page.getByRole('button',{name:'Export backup',exact:true}).click();
    await source.page.locator('#backup-password').fill(password);
    await source.page.locator('#backup-repeat').fill(password);
    const [download] = await Promise.all([source.page.waitForEvent('download'), succeeds(source.page,'Download backup')]);
    const filename = path.join(dir,download.suggestedFilename());
    await download.saveAs(filename);
    await source.context.close();

    const {worker,page} = await install(t, path.join(dir,'fresh'));
    await worker.evaluate(() => {
      // Stop at the first step of caption extraction, before any network or helper call.
      globalThis.captionAttempts = [];
      chrome.tabs.create = async () => {
        const rows = await MVSLuna.storage(indexedDB)();
        captionAttempts.push(rows.find(row => row.status === 'captions')?.id);
        throw Error('offline');
      };
    });
    await page.getByRole('button',{name:'Restore backup'}).click();
    await page.locator('#backup-file').setInputFiles(filename);
    await page.locator('#backup-password').fill(password);
    await succeeds(page,'Check backup');
    assert.match(await page.locator('#backup-notice').innerText(),/Queued summaries.*\(1\)/);
    assert.deepEqual(await worker.evaluate(() => captionAttempts),[]);
    await succeeds(page,'Restore and replace');
    const result = await worker.evaluate(async () => {
      const db = MVSLuna.storage(indexedDB);
      for (let i = 0; i < 100 && (await db()).some(row => row.status !== 'failed'); i++) {
        await new Promise(resolve => setTimeout(resolve,20));
      }
      return {attempts:captionAttempts, rows:(await db()).map(row => [row.status,row.error])};
    });
    assert.deepEqual(result,{attempts:['abcdefghijk'], rows:[['failed','interrupted'],['failed','interrupted']]});
  } finally {
    t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  }
});
