// Exercise the real extension, download and file picker, with two independent
// browser profiles. The fixture never uses a personal profile or live accounts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { install, seed, snapshot } = require('./backup-fixture.cjs');

const password = 'offline fixture password 🌲';
async function captureDialog(page, name) {
  if (!process.env.MVS_TEST_OUTPUT) return;
  const output = path.join(process.env.MVS_TEST_OUTPUT,'backup');
  fs.mkdirSync(output,{recursive:true});
  await page.screenshot({path:path.join(output, name + '.png'), animations:'disabled'});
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

test('Queue exports intersect lists and categories without changing other export scopes', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mvs-queue-export-'));
  const source = await install(t, path.join(dir, 'profile'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  await seed(source);
  const {page,worker} = source;
  await worker.evaluate(async ()=>{
    const db = MVSLuna.storage(indexedDB);
    const [row] = await db();
    const other = {id:'lmnopqrstuv',savedAt:row.savedAt+1};
    await db(other.id,()=>({...other,title:'Sleep habits',status:'saved',videoUrl:'https://www.youtube.com/watch?v='+other.id}));
    await chrome.storage.local.set({summariesQueue:[other,{id:row.id,savedAt:row.savedAt}]});
  });
  await page.locator('#export-content').click();
  const dialog = page.locator('dialog.wl-dialog[open]');
  await dialog.locator('[name=scope]').selectOption('queued');
  await dialog.locator('.wl-picker > summary').click();
  await dialog.getByRole('button',{name:'Filter queue'}).click();
  const panel=dialog.getByRole('dialog',{name:'Queue filters'});
  await panel.getByLabel('Uncategorised').check();
  assert.equal(await dialog.locator('.wl-results').innerText(),'Sleep habits');
  await panel.getByLabel('Field notes').check();
  assert.ok(await dialog.getByText('No matching videos.').isVisible());
  await panel.getByLabel('Design').check();
  await panel.getByText('Done').click();
  assert.equal(await dialog.locator('.wl-results').innerText(),'A portable library');
  await dialog.locator('[name=scope]').selectOption('all');
  assert.ok(await dialog.locator('.queue-filter-toggle').isHidden());
  assert.equal(await dialog.locator('.wl-results input').count(),2);
});

test('extension Settings, current results and one card export content offline without credentials', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mvs-content-'));
  const {page,worker,context} = await install(t, path.join(dir, 'profile'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  await seed({page,worker});
  const dialog = page.locator('dialog.wl-dialog[open]');
  const download = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'),dialog.locator('[type=submit]').click()]);
    const text = fs.readFileSync(await file.path(),'utf8');
    assert.doesNotMatch(text,/offline-reader-token|offline-raindrop-token|readerToken|raindropToken|summaryPrompt|chatPrompt/);
    await dialog.waitFor({state:'hidden'});
    return text;
  };
  await page.locator('#export-content').click();
  await dialog.locator('[name=scope]').selectOption('list:ice');
  await dialog.locator('[name=format]').selectOption('md');
  await captureDialog(page,'selected-content');
  await dialog.locator('.wl-picker > summary').click();
  const filter = dialog.getByLabel('Search export');
  await filter.fill('Moraine');
  await filter.press('Enter');
  assert.equal(await dialog.isVisible(),true,'search must not start a plaintext download');
  await filter.clear();
  const md = await download();
  assert.match(md,/A portable library/);
  assert.match(md,/Moraine 🧊/);
  assert.match(md,/Revisit in spring/);
  assert.doesNotMatch(md,/Erosion|Reader summary|Ice and stone/);
  // A local read failure must still offer the separate encrypted backup.
  await page.evaluate(() => { MVSBackup.captureContent = async () => { throw Error('read failed'); }; });
  await page.locator('#export-content').click();
  await dialog.getByText(/Couldn’t read the local library/).waitFor();
  await dialog.getByRole('link',{name:'Export backup'}).click();
  await page.locator('#backup-dialog[open] #backup-cancel').click();
  await page.goto(new URL('summaries.html',worker.url()).href);
  await page.locator('#videos .more-tools').first().click();
  await page.locator('.wl-export-video:visible').click();
  const scope=dialog.locator('[name=scope]');
  assert.equal(await scope.inputValue(),'one');
  await dialog.getByLabel('Chats',{exact:true}).check();
  await dialog.locator('[name=format]').selectOption('json');
  const rows=JSON.parse(await download());
  assert.equal(rows.length,1);
  assert.equal(rows[0].chats[0].answer,'Erosion.');
  assert.equal(rows[0].history,undefined);
  assert.equal(rows[0].transcripts,undefined);
  assert.equal(rows[0].resumeSeconds,undefined);
  const hosted='https://watchlater-library.charlie-36f.workers.dev/summaries.html';
  let referrer;
  await context.route(hosted,route=>{
    referrer=route.request().headers().referer;
    return route.fulfill({contentType:'text/html',body:'<p>Watchlater</p>'});
  });
  await page.locator('#videos .more-tools').first().click();
  const [online]=await Promise.all([context.waitForEvent('page'),page.locator('.wl-add-online:visible').click()]);
  await online.waitForURL(hosted+'#add=abcdefghijk');
  assert.equal(referrer,undefined);
  assert.equal(await online.evaluate(()=>window.opener===null),true);
  await online.close();
  // After an unpacked update, the running worker may still be the previous
  // version, which only handles backup messages from Settings.
  await page.evaluate(() => {
    const post = ServiceWorker.prototype.postMessage;
    ServiceWorker.prototype.postMessage = function(message,...args) {
      if (message?.type === 'profile-backup' && message.action === 'content') return;
      return post.call(this,message,...args);
    };
  });
  await page.locator('[popovertarget=themes]').click();
  await page.locator('#export-content').click();
  assert.equal(await scope.inputValue(),'shown');
  await dialog.getByLabel('Scratchpads').uncheck();
  const selection=await download();
  assert.match(selection,/What a glacier leaves behind/);
  assert.doesNotMatch(selection,/Moraine/);
  await page.locator('[popovertarget=themes]').click();
  await page.locator('#export-content').click();
  const [settings]=await Promise.all([context.waitForEvent('page'),dialog.getByRole('link',{name:'Export backup'}).click()]);
  await settings.waitForURL(new URL('options.html#backup',worker.url()).href);
  await settings.locator('#backup-export').click();
  await settings.locator('#backup-password').fill(password);
  await settings.locator('#backup-repeat').fill(password);
  const [backup]=await Promise.all([settings.waitForEvent('download'),succeeds(settings,'Download backup')]);
  assert.match(backup.suggestedFilename(),/\.mvsbackup$/);
  await settings.close();
  // Content export must not grant Summaries access to the backup transport.
  const responded=await page.evaluate(async()=>{
    const message=new MessageChannel();
    const response=new Promise(resolve=>{message.port1.onmessage=()=>resolve(true);});
    (await navigator.serviceWorker.ready).active.postMessage({
      type:'profile-backup',action:'preview',file:'invalid',password:'unused'
    },[message.port2]);
    const value=await Promise.race([response,new Promise(resolve=>setTimeout(()=>resolve(false),300))]);
    message.port1.close();
    return value;
  });
  assert.equal(responded,false);
});
