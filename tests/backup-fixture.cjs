// Synthetic, offline extension profile shared by both round trips.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const extension = process.env.MVS_EXTENSION_PATH ? path.resolve(process.env.MVS_EXTENSION_PATH) : path.resolve(__dirname, '..');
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

module.exports = { install, seed, snapshot };
