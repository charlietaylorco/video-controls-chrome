/* Actual unpacked extension in a fresh headless Chromium profile. Every request
 * is served by an offline fixture or aborted. No media or real account data. */
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const extension = path.resolve(__dirname, '..');
let context, profile;
const errors = [];
before(async () => {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mvs-youtube-speed-'));
  context = await chromium.launchPersistentContext(profile, {
    headless: true,
    // The unpacked extension needs full Chromium, including its service worker.
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : { channel: 'chromium' }),
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--autoplay-policy=user-gesture-required'],
  });
  await context.route('**/*', route => route.request().url().startsWith('chrome-extension://') ? route.continue() : route.abort());
});
afterEach(async () => {
  for (const page of context?.pages() || []) {
    if (page.url() !== 'about:blank') await page.close();
  }
});
after(async () => { await context?.close(); if (profile) fs.rmSync(profile, { recursive: true, force: true }); });
const html = `<!doctype html><meta charset="utf-8"><style>
video{width:640px;height:360px;background:#222}#movie_player{width:640px}#hidden{display:none}</style>
<script>
window.nativeEvents = []; window.nativeChanges = 0; window.nativeMutate = true;
// Registered by page code while parsing: before content.js at document_idle.
for (const type of ['keydown','keypress','keyup']) {
  for (const target of [window, document]) for (const capture of [true, false]) {
    target.addEventListener(type, e => {
      nativeEvents.push(type + ':' + e.key + ':' + (target === window ? 'window' : 'document') + ':' + capture);
      if (type !== 'keydown' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey ||
          !nativeMutate || !['>', '<', '.', ','].includes(e.key) || e.composedPath().some(node =>
            node instanceof Element && node.closest('input,textarea,select,[contenteditable],[role="textbox"]'))) return;
      const v = document.querySelector('#movie_player video');
      if (v) { nativeChanges++; v.playbackRate = Math.max(.25, Math.min(2, v.playbackRate + (['>','.'].includes(e.key) ? .25 : -.25))); }
    }, capture);
  }
}
</script>
<button id="outside">Outside</button><video id="preview" muted></video>
<ytd-watch-flexy video-id="alpha"><div id="movie_player"><video class="html5-main-video" id="main" muted></video></div></ytd-watch-flexy>
<input id="search"><textarea id="comment"></textarea><div id="editable" contenteditable="true">Comment</div>
<select id="select"><option>one</option></select><div role="textbox" id="textbox" tabindex="0"></div>
<div id="shadow"></div><div id="other-fullscreen">Other fullscreen content</div>
<script>shadow.attachShadow({mode:'open'}).innerHTML='<input id="inner">';</script>`;
async function fixture(url = 'https://www.youtube.com/watch?v=alpha') {
  const page = await context.newPage(); page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto(url); await page.waitForSelector('#minimal-video-speed-root', { state: 'attached' });
  return page;
}
const rate = page => page.$eval('#main', v => v.playbackRate);
const setRate = (page, value) => page.$eval('#main', (v, value) => { v.playbackRate = value; }, value);
const key = (page, key = 'Shift+>') => page.keyboard.press(key);

test('actual isolated-world capture beats earlier page listeners, repeats across 2x, respects bounds and off-grid rates', async () => {
  const page = await fixture();
  await setRate(page, 1.75);
  for (const expected of [2, 2.25, 2.5, 2.75, 3]) { await key(page); assert.equal(await rate(page), expected); }
  await page.keyboard.down('Shift');
  await page.keyboard.down('<'); await page.keyboard.down('<');
  assert.equal(await rate(page), 2.5);
  await page.keyboard.up('<'); await page.keyboard.up('Shift');
  for (const expected of [2.25, 2, 1.75]) { await key(page, 'Shift+<'); assert.equal(await rate(page), expected); }
  await setRate(page, 15.9); await key(page); await key(page); assert.equal(await rate(page), 16);
  await setRate(page, .0625); await key(page, 'Shift+<'); await key(page, 'Shift+<');
  assert.equal(await rate(page), .0625, 'browser-rejected lower rates retain current speed without native fallback');
  await setRate(page, 3.1); await key(page, 'Shift+<'); assert.equal(await rate(page), 2.85);
  assert.equal(await page.evaluate(() => nativeChanges), 0);
  // Shift events themselves pass; none of the owned punctuation sequence does.
  assert.equal(await page.evaluate(() => nativeEvents.filter(x => x.startsWith('keypress')).length), 0);
  assert.equal(await page.$eval('#preview', v => v.playbackRate), 1);
  assert.equal(await page.$eval('#main', v => v.paused), true);
  await page.close();
});

test('search/comments/contenteditable/shadow fields and unrelated modifiers keep their events and text', async () => {
  const page = await fixture();
  await page.evaluate(() => { nativeMutate = false; });
  for (const selector of ['#search','#comment','#editable','#select','#textbox','#shadow #inner']) {
    await page.locator(selector).focus(); const before = await rate(page);
    const seen = await page.evaluate(() => nativeEvents.filter(e => e.startsWith('keydown:>')).length);
    await key(page); await key(page, 'Shift+<'); assert.equal(await rate(page), before, selector);
    assert.ok(await page.evaluate(() => nativeEvents.filter(e => e.startsWith('keydown:>')).length) > seen);
  }
  await page.locator('#search').focus(); await key(page);
  assert.match(await page.locator('#search').inputValue(), />/);
  await page.locator('#outside').focus();
  for (const combo of ['Control+Shift+>', 'Meta+Shift+>', 'Alt+Shift+>', '.', ',', 'k', '/', 'Shift+?']) {
    const before = await rate(page); await key(page, combo); assert.equal(await rate(page), before, combo);
  }
  assert.equal(await page.evaluate(() => nativeChanges), 0);
  await page.close();
});

test('live SPA route/player identity, navigation gap, missing/hidden video and fullscreen choose only current watch player', async () => {
  const page = await fixture();
  await page.evaluate(() => { nativeMutate = false; });
  await page.evaluate(() => document.dispatchEvent(new Event('yt-navigate-start')));
  await key(page); assert.equal(await rate(page), 1);
  // Native is independent of the extension: disable only the fixture rate mutations for ignored events.
  await page.evaluate(() => { document.querySelector('#main').playbackRate = 1; history.pushState({}, '', '/feed/subscriptions'); });
  const nativeBefore = await page.evaluate(() => nativeEvents.length);
  await key(page); assert.ok(await page.evaluate(() => nativeEvents.length) > nativeBefore);
  await page.evaluate(() => {
    history.pushState({}, '', '/watch?v=beta'); document.dispatchEvent(new Event('yt-navigate-finish'));
    document.querySelector('#main').playbackRate = 1;
  });
  // Mismatched old watch DOM passes the key through instead of changing the stale video.
  await key(page); assert.equal(await rate(page), 1);
  await page.evaluate(() => { window.nativeChanges = 0; document.querySelector('ytd-watch-flexy').setAttribute('video-id','beta');
    const old = document.querySelector('#main'); old.id = 'old';
    const next = document.createElement('video'); next.className = 'html5-main-video'; next.id = 'main'; next.muted = true;
    old.replaceWith(next);
  });
  await key(page); assert.equal(await rate(page), 1.25); assert.equal(await page.evaluate(() => nativeChanges), 0);
  await page.locator('#movie_player').evaluate(node => node.requestFullscreen());
  await key(page); assert.equal(await rate(page), 1.5);
  await page.evaluate(() => document.exitFullscreen());
  await page.locator('#other-fullscreen').evaluate(node => node.requestFullscreen());
  const seen = await page.evaluate(() => nativeEvents.length); await key(page);
  assert.ok(await page.evaluate(() => nativeEvents.length) > seen);
  await page.evaluate(() => document.exitFullscreen());
  await page.locator('#main').evaluate(node => { node.hidden = true; });
  await key(page); assert.equal(await rate(page), 1.5);
  await page.locator('#main').evaluate(node => { node.hidden = false; });
  await page.evaluate(() => document.querySelector('#main').remove());
  await key(page); assert.equal(await page.$eval('#preview', v => v.playbackRate), 1);
  await page.close();
});

test('other sites keep native handlers and their existing controller', async () => {
  const page = await fixture('https://example.com/watch?v=alpha');
  await page.evaluate(() => { nativeMutate = false; });
  await key(page); assert.equal(await rate(page), 1);
  assert.ok(await page.evaluate(() => nativeEvents.some(e => e.startsWith('keydown:>'))));
  await page.close();
});

test('hover preview and configured overlay step share their saved rate with keyboard control', async () => {
  const page = await fixture();
  // Configure through the isolated world's real storage API, never the user's profile.
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({adjustmentStep:.5}));
  await setRate(page, 3);
  await page.locator('#main').hover({position:{x:320,y:180}});
  assert.equal(await rate(page), 1, 'center band previews 1x');
  await key(page); assert.equal(await rate(page), 3.25, 'changes saved 3x rather than temporary 1x');
  await page.mouse.move(900, 500); assert.equal(await rate(page), 3.25);
  await page.locator('#main').hover({position:{x:600,y:300}});
  await page.locator('#minimal-video-speed-root').evaluate(host => {
    host.shadowRoot.querySelector('[data-action="increase"]').click();
  });
  assert.equal(await rate(page), 3.75, 'overlay still honors its configured .5x step');
  await page.mouse.move(900, 500);
  await page.locator('#preview').hover({position:{x:320,y:180}});
  const otherReadout = await page.locator('#minimal-video-speed-root').evaluate(host =>
    host.shadowRoot.querySelector('.preset[data-active="true"]').textContent);
  await key(page);
  assert.equal(await rate(page), 4, 'watch player is selected even with another video hovered');
  assert.equal(await page.$eval('#preview', v => v.playbackRate), 1);
  assert.equal(await page.locator('#minimal-video-speed-root').evaluate(host =>
    host.shadowRoot.querySelector('.preset[data-active="true"]').textContent), otherReadout);
  await page.close();
  assert.deepEqual(errors, []);
});

test('preview leaves the player default alone and respects a site speed change before pointer exit', async () => {
  const page = await fixture('https://example.org/video');
  await setRate(page, 2.75);
  await page.locator('#main').hover({position:{x:320,y:180}});
  assert.equal(await rate(page), 1);
  await page.locator('#main').hover({position:{x:420,y:180}});
  assert.equal(await rate(page), 1.5);
  assert.equal(await page.locator('.preview-speed').textContent(), 'Preview 1.5×');
  assert.equal(await page.$eval('#main', v => v.defaultPlaybackRate), 1);
  await setRate(page, 2.125);
  await page.mouse.move(900, 500);
  assert.equal(await rate(page), 2.125);
  assert.equal(await page.locator('.preview-speed').textContent(), '');
});

test('preview is released on blur, scrolling away and player removal, even at exact native rates', async () => {
  const page = await fixture('https://example.org/video');
  await page.evaluate(() => { document.body.style.height = '3000px'; });
  await setRate(page, 2.125);
  const centre = () => page.locator('#main').hover({position:{x:320,y:180}});
  await centre();
  assert.equal(await rate(page), 1);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal(await rate(page), 2.125);
  await centre();
  assert.equal(await rate(page), 1);
  await page.evaluate(() => scrollTo(0, 1400));
  await page.waitForFunction(() => main.playbackRate === 2.125);
  await centre();
  assert.equal(await rate(page), 1);
  await page.evaluate(() => { window.removed = main; main.remove(); });
  await page.waitForFunction(() => removed.playbackRate === 2.125);
});

test('steady pointer motion leaves controls untouched and idle pages produce no overlay mutations', async () => {
  const page = await fixture('https://example.org/video');
  await page.locator('#main').hover({position:{x:580,y:180}});
  const countMoves = () => page.evaluate(() => {
    const root = document.querySelector('#minimal-video-speed-root').shadowRoot;
    const observer = new MutationObserver(() => {});
    observer.observe(root, {subtree:true, childList:true, attributes:true});
    const target = document.querySelector('#main') || document.body;
    for (let i = 0; i < 40; i++) {
      target.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, clientX:600+i, clientY:500}));
    }
    const count = observer.takeRecords().length;
    observer.disconnect();
    return count;
  });
  assert.equal(await countMoves(), 0);
  await page.mouse.move(900, 500);
  await page.locator('.panel').waitFor({state:'hidden'});
  await page.evaluate(() => document.querySelectorAll('video').forEach(v => v.remove()));
  assert.equal(await countMoves(), 0);
});

test('options try-out and real overlays share bands, including live disable, restore and reset', async () => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const options = await context.newPage();
  options.setDefaultTimeout(6000);
  options.on('pageerror', error => errors.push(error.message));
  await options.goto(new URL('options.html#hover-preview', worker.url()).href);
  const input = options.locator('#hover-center-speed');
  const toggle = options.locator('#hover-preview-enabled');
  const track = options.locator('.hover-layout');
  await options.waitForFunction(() => document.querySelector('#hover-center-speed').value !== '');
  await input.fill('1.75');
  await input.press('Tab');
  await track.focus();
  assert.equal(await track.getAttribute('aria-valuetext'), '50%, 1.75×');
  await track.press('Home');
  assert.equal(await track.getAttribute('aria-valuetext'), '0%, Saved speed');
  await track.hover();
  assert.equal(await track.getAttribute('aria-valuetext'), '50%, 1.75×');
  for (const width of [1100, 360]) {
    await options.setViewportSize({width, height:900});
    await options.emulateMedia({colorScheme:width === 360 ? 'dark' : 'light'});
    assert.equal(await options.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    if (process.env.MVS_TEST_OUTPUT) {
      await options.locator('#hover-preview').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT, 'options-hover-' + width + '.png')});
    }
  }
  const page = await fixture('https://example.org/video');
  await setRate(page, 3);
  const centre = () => page.locator('#main').hover({position:{x:320,y:180}});
  await centre();
  assert.equal(await rate(page), 1.75);
  await toggle.uncheck();
  await page.waitForFunction(() => main.playbackRate === 3);
  await centre();
  assert.equal(await rate(page), 3);
  assert.equal(await track.isVisible(), false);
  await toggle.check();
  assert.equal(await input.inputValue(), '1.75');
  await centre();
  assert.equal(await rate(page), 1.75);
  await worker.evaluate(() => chrome.storage.local.remove('hoverCenterSpeed'));
  await page.waitForFunction(() => main.playbackRate === 1);
  await page.mouse.move(900,500);
  assert.equal(await rate(page), 3);
  assert.deepEqual(errors, []);
});

test('dynamic shadow players, pointer-transparent players and narrow controls remain usable', async () => {
  const page = await fixture('https://example.org/video');
  await page.setViewportSize({width:300, height:600});
  await page.evaluate(() => {
    document.body.innerHTML = '<div id="player"></div><video id="transparent" style="width:280px;height:180px;pointer-events:none"></video>';
    document.querySelector('#player').attachShadow({mode:'open'}).innerHTML =
      '<video style="display:block;width:280px;height:170px;background:#222"></video>';
  });
  const shadow = page.locator('#player video');
  await shadow.evaluate(v => { v.playbackRate = 3; });
  await shadow.hover();
  assert.equal(await shadow.evaluate(v => v.playbackRate), 1);
  const panel = page.locator('#minimal-video-speed-root .panel');
  const bounds = await panel.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 300);
  await panel.locator('[data-rate="2"]').click();
  assert.equal(await shadow.evaluate(v => v.playbackRate), 2);
  await page.mouse.move(140, 295);
  await panel.locator('[data-rate="3"]').click();
  assert.equal(await page.$eval('#transparent', v => v.playbackRate), 3);
  assert.equal(await shadow.evaluate(v => v.playbackRate), 2);
});

test('Summaries shares the timer, pads both selectors and routes actions for the displayed video', async () => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = 'summary0001', videoUrl = 'https://www.youtube.com/watch?v=' + id;
  const library = await worker.evaluate(async ({ id, videoUrl }) => {
    await MVSLuna.storage(indexedDB)(id, () => ({ id, videoUrl, title: 'How documenting my life made me free',
      author: 'Example channel', duration: 756, status: 'ready', summary: 'Capture the everyday moments that you want to remember.',
      channels: [{name:'Example channel', handle:'@example', url:'https://www.youtube.com/@example'}], publishedAt:'2026-12-12',
      topic: 'marketing', savedAt: Date.now(), job: id }));
    return chrome.runtime.getURL('summaries.html');
  }, { id, videoUrl });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(library);
  await page.locator('[data-action=reader]').waitFor();
  assert.equal(await page.locator('#total').textContent(), '1');
  assert.equal(await page.evaluate(() => {
    const heading = getComputedStyle(document.querySelector('h1')), count = getComputedStyle(document.querySelector('#total'));
    return heading.fontSize === count.fontSize && heading.color !== count.color;
  }), true);
  assert.deepEqual(await page.locator('.select-wrap:visible').evaluateAll(wrappers => wrappers.map(wrap =>
    parseFloat(getComputedStyle(wrap, '::after').right) >= 10 && parseFloat(getComputedStyle(wrap.querySelector('select')).paddingRight) >= 28)), [true, true, true]);
  for (const width of [1160, 760, 360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('.card-footer button, select')].every(el => el.getBoundingClientRect().right <= innerWidth)), true);
    if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT, 'summaries-' + width + '.png'), fullPage:true});
  }
  await page.setViewportSize({ width: 1160, height: 800 });
  await page.click('#viewing-timer');
  await page.click('#timer-primary');
  await page.waitForSelector('#viewing-timer[data-phase=running]');
  await page.click('#timer-primary');
  await page.waitForSelector('#viewing-timer[data-phase=paused]');
  await page.click('#timer-reset');
  await page.waitForSelector('#viewing-timer[data-phase=idle]');
  await page.click('#timer-close');
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.actions = [];
    chrome.runtime.sendMessage = (message, ...args) => {
      if (!['watch-card-action', 'open-reader-url'].includes(message.type)) return send(message, ...args);
      window.actions.push(message);
      if (message.action === 'raindrop') return Promise.resolve({ ok: false, code: 'missing_token' });
      return Promise.resolve({ ok: true, url: 'https://read.readwise.io/read/fixture' });
    };
  });
  const reader = page.locator('[data-action=reader]');
  assert.deepEqual(await page.locator('.destination-action').evaluateAll(list => list.map(b => b.title)), ['Save to Reader', 'Save to Raindrop', 'Open in Downie']);
  await reader.click();
  await page.waitForSelector('[title="Open in Reader"]');
  await page.fill('#query', 'Example');
  await reader.click();
  await page.click('[data-action=raindrop]');
  assert.match(await page.locator('#error-toast p').innerText(), /Raindrop token/);
  await page.click('[data-action=downie]');
  const actions = await page.evaluate(() => window.actions);
  assert.deepEqual(actions.map(m => m.action || m.type), ['reader', 'reader', 'open-reader-url', 'raindrop', 'downie']);
  assert.equal(actions[0].durationSeconds, 756);
  assert.equal(actions[1].openExisting, true);
  assert.ok(actions.filter(m => m.action).every(m => m.pageUrl === videoUrl && !('summary' in m) && !('topic' in m)));
  assert.deepEqual(failures, []);
  await worker.evaluate(id => MVSLuna.storage(indexedDB)(id, () => null), id);
});

test('Summaries lists collaborators, filters by identity, searches handles and distinguishes saved and published dates', async () => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const ids = ['summary0002', 'summary0003'];
  const library = await worker.evaluate(async ids => {
    const db = MVSLuna.storage(indexedDB);
    const channels = ['Leonardo Parma', 'Daniel Dalen', 'Studio', 'Fourth creator', 'Studio'].map((name,i) => ({
      id:'UC' + String(i).repeat(22), name, handle:'@creator' + i, url:'https://www.youtube.com/@creator' + i
    }));
    for (const [i,id] of ids.entries()) await db(id, () => ({
      id, videoUrl:'https://www.youtube.com/watch?v=' + id, title: i ? 'Solo' : 'Collaboration', status:'ready', job:id,
      savedAt: Date.parse('2026-12-19T13:52:00Z') - i, summary:'Saved text', topic:'marketing',
      channels: i ? channels.slice(-1) : channels.slice(0,4), publishedAt: i ? '2026-12-12' : '2026-12-05T17:04:00-08:00'
    }));
    return chrome.runtime.getURL('summaries.html');
  }, ids);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const failures = [];
  page.on('pageerror', e => failures.push(e.message));
  await page.goto(library);
  const first = page.locator('.video').first();
  const more = first.locator('.more-channels');
  await more.waitFor();
  assert.equal(await first.locator('.channels > a').first().getAttribute('title'), '@creator0');
  assert.equal(await first.locator('.published').getAttribute('datetime'), '2026-12-06T01:04:00.000Z');
  assert.match(await first.locator('.published').getAttribute('title'), /^Published .*:04/);
  assert.match(await first.locator('.saved').getAttribute('title'), /^Saved .*:52/);
  assert.match(await first.locator('.saved').innerText(), /^Saved /);
  assert.doesNotMatch(await page.locator('.published').last().getAttribute('title'), /:/);
  assert.equal(await more.innerText(), '+2');
  for (const width of [1160, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await more.hover();
    await first.locator('.collaborators').waitFor();
    if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT, 'creators-' + width + '.png')});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.keyboard.press('Escape');
    await first.locator('.collaborators').waitFor({state:'hidden'});
  }
  await more.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.locator('#creator-filter').waitFor();
  assert.equal(await page.locator('.video').count(), 1);
  assert.equal(await first.locator('h2').innerText(), 'Collaboration');
  await page.click('#creator-filter');
  assert.equal(await page.locator('.video').count(), 2);
  await page.fill('#query','@CREATOR3');
  assert.equal(await page.locator('.video').count(), 1);
  assert.equal(await first.locator('h2').innerText(), 'Collaboration');
  const modifier = await first.locator('a.channel').first().evaluate(link => {
    let result;
    link.addEventListener('click', event => { result = [event.defaultPrevented, link.href]; event.preventDefault(); }, {once:true});
    link.dispatchEvent(new MouseEvent('click', {metaKey:true, cancelable:true}));
    return result;
  });
  assert.deepEqual(modifier, [false, 'https://www.youtube.com/@creator0']);
  assert.deepEqual(failures, []);
  for (const id of ids) await worker.evaluate(id => MVSLuna.storage(indexedDB)(id, () => null), id);
});

test('sparkle preview follows the saved card and watch player, not a recycled thumbnail', async () => {
  const page = await fixture('https://www.youtube.com/watch?v=abcdefghijk');
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const seed = (id, summary) => worker.evaluate(async ({id,summary}) => {
    const db = MVSLuna.storage(indexedDB);
    await db(id, () => summary ? { id, videoUrl:'https://www.youtube.com/watch?v='+id, title:'Example',
      status:'ready', summary, topic:'design', savedAt:1, job:id } : null);
    await chrome.storage.local.set({lunaRevision:crypto.randomUUID()});
  }, {id,summary});
  await seed('abcdefghijk','Player summary');
  await seed('firstCard01','Card summary');
  await page.evaluate(() => document.body.insertAdjacentHTML('afterbegin',
    '<ytd-video-renderer style="display:block;width:340px;height:240px"><a id="thumbnail" href="/watch?v=firstCard01" style="display:block;width:340px;height:200px;background:#444"></a></ytd-video-renderer>'));
  const card = page.locator('#thumbnail');
  const saved = page.locator('#minimal-video-speed-root [data-luna-saved=true]');
  const preview = page.locator('#mvs-luna-preview');
  await card.hover();
  await saved.hover();
  await preview.waitFor();
  assert.equal(await saved.getAttribute('aria-expanded'), 'true');
  const bounds = await preview.boundingBox();
  await page.mouse.move(bounds.x + 20, bounds.y + 55, { steps: 5 });
  await page.waitForTimeout(240);
  assert.ok(await preview.isVisible());
  await card.evaluate(a => { a.href = '/watch?v=otherCard02'; });
  await preview.waitFor({state:'hidden'});
  await card.hover();
  await page.locator('[data-luna-saved=false]').hover();
  await page.waitForTimeout(350);
  assert.ok(!await preview.isVisible());
  await page.locator('#main').hover();
  await saved.hover();
  await preview.waitFor();
  await seed('abcdefghijk', null);
  await preview.waitFor({state:'hidden'});
  await seed('firstCard01', null);
  assert.deepEqual(errors, []);
});

test('a recycled thumbnail updates its saved indicator and never borrows the watch player', async () => {
  const page = await fixture();
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({raindropSavedUrls:{'https://www.youtube.com/watch?v=first':123}}));
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('afterbegin',
      '<ytd-video-renderer style="display:block;width:340px;height:240px"><a id="thumbnail" href="/watch?v=first" style="display:block;width:340px;height:200px;background:#444"></a>Preview</ytd-video-renderer>');
  });
  const card = page.locator('#thumbnail');
  await card.hover();
  const panel = page.locator('#minimal-video-speed-root .panel[data-mode=card]');
  await panel.locator('[data-raindrop-saved=true]').waitFor();
  await card.evaluate(a => { a.href = '/watch?v=second'; });
  await card.hover({position:{x:165,y:155}});
  await panel.locator('[data-raindrop-saved=false]').waitFor();
  assert.equal(await panel.locator('[data-rate="2"]').isVisible(), false);
  assert.equal(await rate(page), 1);
});

test('Summaries asks within filters, keeps an idea after deletion and offers cached uploads on demand',async()=>{
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const url = await worker.evaluate(async () => {
    const db = MVSLuna.storage(indexedDB);
    for (const id of ['tutorial001','tutorial002']) {
      await db(id,()=>({id,job:id,title:id === 'tutorial001' ? 'Building a prototype' : 'Prototype feedback',
        videoUrl:'https://www.youtube.com/watch?v='+id,author:'Design lessons',channels:[{name:'Design lessons',handle:'@design'}],
        status:'ready',savedAt:Date.now(),publishedAt:'2026-01-01',lists:id === 'tutorial002' ? ['archive'] : [],
        topic:'design',summary:'Start with a small test.\n- Try a paper prototype',insights:{times:[65],
          actions:[{point:0,text:'Sketch a prototype before building it.'}]}}));
    }
    const items = ['tutorial001','tutorial003','tutorial003','tutorial004','tutorial005','tutorial006','bogus'].map(videoId =>
      ({videoId,title:'Drawing basics',link:'https://invalid.example/',published:'2026-01-02',
        isShort:videoId === 'tutorial005',isLive:videoId === 'tutorial006'}));
    await chrome.storage.local.set({ytLists:[{id:'design',name:'Design',channels:[{id:'channel',name:'Design lessons'}]},
      {id:'empty',name:'Other',channels:[]},{id:'fresh',name:'New',channels:[{id:'new',name:'New artist'}]}],
      ytListsFeedCache:{channel:{items}},ytListsArchived:{tutorial004:1}});
    return chrome.runtime.getURL('summaries.html');
  });
  const page = await context.newPage();
  const failures = [];
  page.on('pageerror',e=>failures.push(e.message));
  page.setDefaultTimeout(6000);
  await page.emulateMedia({colorScheme:'dark'});
  await page.setViewportSize({width:1160,height:850});
  await page.goto(url);
  await page.locator('.video').first().waitFor();
  await page.evaluate(()=>{
    window.requests = [];
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (msg,...args) => {
      if (!['luna-ask','luna-add'].includes(msg.type)) return send(msg,...args);
      window.requests.push(msg);
      return Promise.resolve(msg.type === 'luna-ask' ? {answers:[{text:'Start on paper.',title:'Building a prototype',
        videoUrl:'https://www.youtube.com/watch?v=tutorial001',seconds:65,point:0}]} : {ok:true});
    };
  });
  const open = name => page.click('[aria-controls="'+name+'"]');
  await open('ask');
  await page.fill('#question','How do I tune a violin?');
  assert.match(await page.locator('#sources summary').innerText(),/No .*match/);
  assert.equal(await page.locator('#ask-form button').isDisabled(),true);
  await page.press('#question','Enter');
  assert.equal(await page.evaluate(()=>requests.length),0);
  await page.click('#sources summary');
  await page.waitForSelector('#sources li');
  assert.equal(await page.locator('#sources li :checked').count(),0);
  await page.fill('#question','How should I prototype?');
  assert.equal(await page.locator('#sources li').count(),1);
  await page.check('#whole-library');
  assert.equal(await page.locator('#sources li').count(),2);
  await page.fill('#find-source','feedback');
  assert.equal(await page.locator('#sources li').count(),1);
  await page.uncheck('#sources li input');
  await page.fill('#find-source','');
  await page.fill('#question','What material should I start with?');
  assert.equal(await page.locator('#sources li :checked').count(),1);
  assert.match(await page.locator('#sources li:has(:checked)').innerText(),/Building a prototype/);
  await page.click('#clear-sources');
  assert.ok(await page.locator('#ask-form button').isDisabled());
  await page.fill('#question','How should I prototype?');
  await page.click('#auto-sources');
  assert.equal(await page.locator('#sources li :checked').count(),2);
  await page.uncheck('#whole-library');
  await page.click('#ask-form button');
  assert.match(await page.locator('#answer a').getAttribute('href'),/tutorial001&t=65s$/);
  await page.click('#answer summary');
  assert.equal(await page.locator('#answer details p').innerText(),'Try a paper prototype');
  await page.click('#answer button');
  assert.equal(await page.inputValue('#idea-text'),'Start on paper.');
  assert.match(await page.locator('#idea-origin a').getAttribute('href'),/tutorial001&t=65s$/);
  await page.click('#cancel-idea');
  assert.deepEqual(await page.evaluate(()=>requests[0].sources),[{id:'tutorial001',job:'tutorial001'}]);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'library-ask.png')});
  await page.fill('#query','Missing');
  assert.equal(await page.locator('#answer').textContent(),'');
  assert.equal(await page.locator('#ask-form button').isDisabled(),true);
  await page.click('#clear');
  await open('uploads');
  await page.waitForSelector('#upload-results button');
  assert.equal(await page.locator('#upload-results button').count(),1);
  assert.equal(await page.locator('#uploads a[href="feed.html"]').getAttribute('target'),'_blank');
  assert.equal(await page.evaluate(()=>requests.length),1);
  await page.selectOption('#upload-groups select','empty');
  await page.getByText(/No channels/).waitFor();
  await page.selectOption('#upload-groups select','fresh');
  await page.getByText(/No cached uploads/).waitFor();
  await page.selectOption('#upload-groups select','design');
  await page.waitForSelector('#upload-results button');
  await worker.evaluate(()=>chrome.storage.local.set({ytListsArchived:{tutorial003:1,tutorial004:1}}));
  await page.getByText(/No new uploads/).waitFor();
  await worker.evaluate(()=>chrome.storage.local.set({
    ytListsArchived:{tutorial004:1},ytListsDurationCache:{tutorial003:{seconds:192,isLive:false}}
  }));
  await page.locator('#upload-results small').filter({hasText:'3:12'}).waitFor();
  assert.equal(await page.locator('#upload-groups select').inputValue(),'design');
  assert.equal(await page.evaluate(()=>requests.length),1);
  await page.click('#upload-results button');
  assert.equal(await page.evaluate(()=>requests[1].pageUrl),'https://www.youtube.com/watch?v=tutorial003');
  assert.equal(await page.evaluate(()=>requests[1].durationSeconds),192);
  await page.locator('.video').getByText('Keep idea',{exact:true}).click();
  await page.locator('.suggestion').first().click();
  assert.match(await page.inputValue('#idea-text'),/Sketch/);
  await page.fill('#idea-text','Sketch the onboarding flow first.');
  await page.click('#keep .primary');
  await page.waitForSelector('#keep',{state:'hidden'});
  await page.click('.trash');
  await page.click('#confirm .destructive');
  await page.waitForSelector('.video',{state:'detached'});
  await page.reload();
  await open('takeaways');
  assert.match(await page.locator('#ideas a').getAttribute('href'),/tutorial001&t=65s$/);
  assert.match(await page.locator('#ideas span').textContent(),/onboarding/);
  await page.locator('#ideas input').check();
  await page.waitForSelector('#ideas input:checked');
  for (const width of [360,320]) {
    await page.setViewportSize({width,height:740});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  }
  page.once('dialog',dialog=>dialog.accept());
  await page.click('#ideas button');
  await page.getByText('No takeaways saved yet.').waitFor();
  assert.deepEqual(failures,[]);
  await worker.evaluate(async()=>{
    await MVSLuna.storage(indexedDB)('tutorial002',()=>null);
    await chrome.storage.local.remove(['ytLists','ytListsFeedCache','ytListsArchived','ytListsDurationCache']);
  });
});

test('Summaries adds only explicitly chosen channels to a local YT list and preserves concurrent changes',async()=>{
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const ids = ['creators001','creators002','creators003'];
  const url = await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    const channels = ['Artist','Collaborator','Hidden'].map((name,i)=>({
      id:'UC'+String(i).repeat(22),name,handle:'@'+name.toLowerCase(),url:'https://invalid.example/'
    }));
    for (const [i,id] of ids.entries()) await db(id,()=>({
      id,job:id,title:'Lesson '+i,author:'Artist',status:'ready',summary:'Private summary',
      savedAt:Date.now()-i*10000,videoUrl:'https://www.youtube.com/watch?v='+id,topic:'design',
      publishedAt:'2026-01-10',channels:i === 0 ? channels.slice(0,2) : [channels[i]],lists:i === 2 ? ['archive'] : []
    }));
    await chrome.storage.local.remove('ytLists');
    return chrome.runtime.getURL('summaries.html');
  },ids);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const read = () => worker.evaluate(async()=>(await chrome.storage.local.get('ytLists')).ytLists);
  const picker = page.locator('#feed-channels');
  try {
    await page.goto(url);
    await page.locator('.video').first().waitFor();
    await page.click('[aria-controls=uploads]');
    await page.getByText(/No channels here/).waitFor();
    await page.click('#choose-channels');
    await picker.waitFor();
    assert.equal(await page.locator('#feed-choices input').count(),2);
    assert.equal(await page.locator('#feed-choices input:checked').count(),0);
    await page.fill('#new-feed','Art');
    await page.fill('#find-feed-channel','@collab');
    await page.check('#feed-choices label:visible input');
    await page.press('#find-feed-channel','Enter');
    assert.ok(await picker.isVisible());
    await page.click('#cancel-feed');
    assert.equal(await read(),undefined);
    await page.click('#choose-channels');
    await page.fill('#new-feed','Art');
    await page.getByLabel(/Collaborator @?collaborator/i).first().check();
    if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'library-channels.png')});
    await picker.locator('.primary').click();
    await picker.waitFor({state:'hidden'});
    const [list] = await read();
    assert.equal(list.name,'Art');
    const id = 'UC'+'1'.repeat(22);
    assert.deepEqual(list.channels,[{id,name:'Collaborator',avatarUrl:'',url:'https://www.youtube.com/channel/'+id}]);
    await page.getByText(/No cached uploads/).waitFor();
    await page.click('#choose-channels');
    await picker.waitFor();
    assert.equal(await page.locator('#feed-choices input:disabled').count(),1);
    await page.check('#feed-choices input:enabled');
    const extra = {id:'external',name:'In another tab',channels:[]};
    await worker.evaluate(ytLists=>chrome.storage.local.set({ytLists}),[list,extra]);
    await picker.locator('.primary').click();
    await picker.waitFor({state:'hidden'});
    const updated = await read();
    assert.equal(updated[0].channels.length,2);
    assert.deepEqual(updated[1],extra);
    assert.ok(!JSON.stringify(updated).includes('Private summary'));
    assert.equal((await worker.evaluate(async()=>await MVSLuna.storage(indexedDB)())).length,3);
    assert.equal(await worker.evaluate(async()=>(await chrome.storage.sync.get('ytLists')).ytLists),undefined);
    const feedUrl = 'https://www.youtube.com/feeds/videos.xml?channel_id='+id;
    const fixture = route => route.fulfill({contentType:'text/xml',body:
      '<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><yt:videoId>drawing0001</yt:videoId>'+
      '<title>A lesson in charcoal</title><published>2026-05-03T12:00:00Z</published></entry></feed>'});
    await context.route(feedUrl,fixture);
    try {
      const opened = context.waitForEvent('page',{timeout:5000});
      await page.click('#uploads a[href="feed.html"]');
      const feed = await opened;
      feed.setDefaultTimeout(6000);
      await feed.locator('#feed-grid .title').filter({hasText:'A lesson in charcoal'}).waitFor();
      await page.locator('#upload-results a').filter({hasText:'A lesson in charcoal'}).waitFor();
      assert.match(await page.locator('#upload-results a').getAttribute('href'),/watch\?v=drawing0001$/);
      assert.equal((await worker.evaluate(async()=>await MVSLuna.storage(indexedDB)())).length,3);
      await feed.close();
    } finally {
      await context.unroute(feedUrl,fixture);
    }
    // Removing a destination in a different tab must not recreate it on submit.
    await page.click('#choose-channels');
    await page.selectOption('#feed-destination select',extra.id);
    await page.locator('#feed-choices input').first().check();
    await worker.evaluate(ytLists=>chrome.storage.local.set({ytLists}),[updated[0]]);
    await picker.locator('.primary').click();
    await page.getByText(/That list was removed/).waitFor();
    assert.deepEqual(await read(),[updated[0]]);
    await page.click('#cancel-feed');
  } finally {
    await page.close();
    await worker.evaluate(async ids=>{
      await chrome.storage.local.remove(['ytLists','ytListsFeedCache','ytListsDurationCache','ytListsOrder']);
      const db = MVSLuna.storage(indexedDB);
      for (const id of ids) await db(id,()=>null);
    },ids);
  }
});

test('Summaries caps manual Ask selections, honours suggestions and drops out-of-scope sources across pages',async()=>{
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const ids = Array.from({length:13},(_,i)=>'source'+String(i).padStart(5,'0'));
  const url = await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const [i,id] of ids.entries()) await db(id,()=>({
      id,job:id,title:'Tutorial part '+(i+1),author:'Artist',status:'ready',summary:'- Learn composition',
      savedAt:Date.now()-i*10000,videoUrl:'https://www.youtube.com/watch?v='+id,topic:'design',
      publishedAt:'2020-01-10',channels:[{name:'Artist',handle:'@artist'}],insights:{times:[0],days:7}
    }));
    return chrome.runtime.getURL('summaries.html');
  },ids);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.goto(url);
    await page.locator('.video').first().waitFor();
    assert.equal(await page.locator('#review').innerText(),'Review 13 videos');
    await page.click('#review');
    assert.match(await page.locator('#review-heading').innerText(),/1 of 13/);
    await page.click('#review-idea');
    await page.fill('#idea-text','Use thumbnails as composition studies.');
    await page.press('#idea-text','ArrowLeft');
    await page.click('#keep .primary');
    await page.getByText('✓ Idea kept',{exact:true}).waitFor();
    assert.match(await page.locator('#review-heading').innerText(),/1 of 13/);
    await page.keyboard.press('Delete');
    await page.click('#review-trash');
    await page.click('#review-check');
    assert.equal(await page.locator('#review-body input:checked').count(),2);
    await page.locator('#review-body input').first().uncheck();
    assert.equal(await page.locator('#review-finish').innerText(),'Delete 1 summary');
    await page.click('#review-back');
    assert.match(await page.locator('#review-heading').innerText(),/3 of 13/);
    await page.click('#review-check');
    assert.equal(await page.locator('#review-body input:checked').count(),1);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#reviewer',{state:'hidden'});
    assert.equal(await page.locator('#total').innerText(),'13');
    await page.click('[aria-controls=takeaways]');
    assert.equal(await page.locator('#ideas span').innerText(),'Use thumbnails as composition studies.');
    page.once('dialog',dialog=>dialog.accept());
    await page.click('#ideas button');
    await page.getByText('No takeaways saved yet.').waitFor();
    await page.evaluate(()=>{
      window.calls = [];
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = (msg,...args)=>{
        if (msg.type !== 'luna-ask') return send(msg,...args);
        window.calls.push(msg);
        return Promise.resolve({answers:[{text:'Compose the image.',title:'Tutorial part 13',
          videoUrl:'https://www.youtube.com/watch?v=source00012',point:0,seconds:0}]});
      };
    });
    await page.click('[aria-controls=ask]');
    await page.fill('#question','What do these videos agree on?');
    await page.click('#sources summary');
    await page.waitForSelector('#sources li');
    const boxes = page.locator('#sources li input');
    assert.equal(await boxes.count(),13);
    assert.equal(await page.locator('#sources li :checked').count(),8);
    assert.equal(await boxes.last().isDisabled(),true);
    await boxes.first().uncheck();
    assert.equal(await boxes.last().isDisabled(),false);
    await boxes.last().check();
    assert.equal(await boxes.first().isDisabled(),true);
    await page.click('#clear-sources');
    await boxes.last().check();
    await page.fill('#question','How do I compose a scene?');
    await page.click('#ask-form button');
    assert.deepEqual(await page.evaluate(()=>calls[0].sources),[{id:ids.at(-1),job:ids.at(-1)}]);
    assert.match(await page.locator('#answer .expired').innerText(),/May be dated/);
    assert.match(await page.locator('#answer a').getAttribute('href'),/&t=0s$/);
    await page.fill('#query','part 12');
    assert.equal(await page.locator('#answer').innerText(),'');
    await page.click('#clear');
    assert.equal(await page.locator('#sources li :checked').count(),0);
    assert.ok(await page.locator('#ask-form button').isDisabled());
    assert.equal(await page.evaluate(()=>calls.length),1);
    await page.click('[aria-controls=ask]');
    await page.click('#review');
    await page.click('#review-trash');
    await page.click('#review-trash');
    await page.click('#review-check');
    await page.locator('#review-body input').first().uncheck();
    await page.click('#review-finish');
    await page.waitForFunction(()=>document.querySelector('#total').textContent === '12');
    assert.deepEqual(await worker.evaluate(async()=> (await MVSLuna.storage(indexedDB)()).map(r=>r.id).sort()),ids.filter((_,i)=>i!==1));
  } finally {
    await page.close();
    await worker.evaluate(async ids=>{
      const db = MVSLuna.storage(indexedDB);
      for (const id of ids) await db(id,()=>null);
    },ids);
  }
});

async function reviewFixture(t) {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const days = [0, 0, 1, 2, 3, 9, 10, 31];
  const ids = days.map((_, i) => 'review' + String(i).padStart(5,'0'));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const failures = [];
  page.on('pageerror', e => failures.push(e.message));
  t.after(async () => {
    await page.close();
    await worker.evaluate(async ids => {
      const db = MVSLuna.storage(indexedDB);
      for (const id of ids) await db(id, () => null);
    }, ids);
    assert.deepEqual(failures, []);
  });
  const library = await worker.evaluate(async ({days, ids}) => {
    const db = MVSLuna.storage(indexedDB);
    const now = new Date();
    for (const [i,id] of ids.entries()) await db(id, () => ({
      id, job:id, status:'ready', videoUrl:'https://www.youtube.com/watch?v=' + id,
      title:i === 1 ? 'A longer look at composition, framing and how to photograph a city at dusk' : 'Photography lesson ' + (i + 1),
      author:'Studio', duration:i ? 756 : null, durationFloor:593, topic:'culture',
      savedAt:new Date(now.getFullYear(), now.getMonth(), now.getDate() - days[i], 11, 45 - i).getTime(), publishedAt:'2024-11-30T14:04:00Z',
      channels:['Studio','Field Notes','City Light'].map((name,n) => ({
        name, handle:'@artist'+n, url:'https://www.youtube.com/@artist'+n
      })),
      summary:i === 1 ? 'Plan your route around the last light of the day.\n\n' +
        '- Look for **reflections** in windows after sunset.\n- Try a lower angle to draw attention to the foreground.\n'.repeat(15) :
        'Use the changing light to lead the eye.',
      insights:{watch:'highlights', highlight:62, why:'See the change in exposure in real time.', times:[62]}
    }));
    return chrome.runtime.getURL('summaries.html');
  }, {days,ids});
  await page.setViewportSize({width:1200, height:820});
  await page.route('https://i.ytimg.com/**', route => route.fulfill({contentType:'image/svg+xml',
    body:'<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#49595d"/><path d="M0 600 500 200 1280 680V720H0Z" fill="#283339"/><circle cx="870" cy="230" r="95" fill="#ffd49a"/></svg>'}));
  await page.goto(library);
  await page.click('#review');
  return {page,worker,ids};
}

test('Summaries Review keeps controls still between short and long summaries', async t => {
  const {page} = await reviewFixture(t);
  const snap = async name => {
    if (process.env.MVS_TEST_OUTPUT)
      await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'review-' + name + '.png')});
  };
  const layout = () => page.locator('#reviewer .review-actions button:visible').evaluateAll(buttons =>
    buttons.map(button => {
      const {x,y,width,height} = button.getBoundingClientRect();
      return [button.id || button.dataset.action, x,y,width,height];
    }));
  const first = await layout();
  assert.equal(await page.locator('#reviewer .duration-badge').innerText(),'9:53+');
  assert.match(await page.locator('#reviewer .published').getAttribute('title'),/^Published .*:04/);
  assert.match(await page.locator('#reviewer .saved').innerText(),/^Saved /);
  assert.equal(await page.locator('.review-channels a').count(),3);
  assert.match(await page.locator('.review-channels').innerText(),/@artist2/);
  await snap('short');
  await page.keyboard.press('ArrowRight');
  assert.match(await page.locator('.review-title').innerText(), /longer look/);
  assert.deepEqual(await layout(), first, 'Changing summary length moved the review buttons');
  assert.equal(await page.locator('#reviewer .duration-badge').innerText(),'12:36');
  const columns = await page.locator('.review-grid > div, .review-grid > section').evaluateAll(nodes =>
    nodes.map(n => n.getBoundingClientRect().x));
  assert.ok(columns[1] > columns[0] + 300);
  await page.keyboard.press('PageDown');
  assert.ok(await page.locator('.review-summary').evaluate(pane => pane.scrollTop > 0));
  assert.deepEqual(await layout(), first);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Delete');
  assert.deepEqual((await layout()).filter(([id]) => id !== 'review-check'), first);
  await snap('marked');
  const fits = () => page.locator('#reviewer').evaluate(dialog => {
    const controls = dialog.querySelectorAll('header button,header select,.review-actions button');
    return dialog.scrollWidth <= dialog.clientWidth && dialog.scrollHeight <= dialog.clientHeight &&
      [...controls].every(el => {
        const rect = el.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
      });
  });
  for (const width of [990,761,680,591,540,426,390,320]) {
    await page.setViewportSize({width,height:width > 600 ? 740 : 568});
    await page.keyboard.press('ArrowLeft');
    const compact = await layout();
    await page.keyboard.press('ArrowRight');
    assert.deepEqual(await layout(), compact, 'Controls moved at ' + width);
    if ([761,591,390,320].includes(width)) await snap(width);
    assert.ok(await fits(),'Review overflows at ' + width);
  }
  await page.keyboard.press('PageDown');
  assert.ok(await page.locator('#review-body').evaluate(body => body.scrollTop > 0));
  await page.click('#review-check');
  assert.ok(await fits());
  await snap('check-320');
});

test('Summaries Review preserves decisions across save periods and revisits only skipped videos', async t => {
  const {page,worker,ids} = await reviewFixture(t);
  const range = page.locator('#review-range');
  const heading = () => page.locator('#review-heading').innerText();
  const key = name => page.keyboard.press(name);
  const current = () => page.locator('.review-title').getAttribute('href');
  const state = () => page.locator('.review-state').textContent();
  const stored = () => worker.evaluate(async () => (await MVSLuna.storage(indexedDB)()).map(r=>r.id).sort());
  assert.equal(await range.locator('option:checked').innerText(),'All time (8)');
  assert.equal(await range.locator('[value=today]').textContent(),'Today (2)');
  assert.equal(await range.locator('[value=yesterday]').textContent(),'Yesterday (1)');
  assert.equal(await range.locator('[value=older]').textContent(),'Older than 30 days (1)');
  assert.match(await range.locator('[value=last-week]').textContent(), /^Last week/);
  await range.selectOption('today');
  assert.match(await heading(),/1 of 2/);
  await key('Control+k');
  await key('Shift+ArrowRight');
  assert.match(await heading(),/1 of 2/);
  await key('i');
  await page.fill('#idea-text','Keep this');
  await key('ArrowLeft');
  await key('Backspace');
  await key('s');
  await key('Escape');
  assert.match(await heading(),/1 of 2/);
  await key('Delete');
  assert.match(await current(),/review00001$/);
  await key('ArrowLeft');
  assert.equal(await state(),'Marked for deletion');
  await key('ArrowRight');
  await key('ArrowLeft');
  assert.equal(await state(),'Marked for deletion');
  await key('k');
  assert.equal(await page.locator('#review-check').isVisible(),false);
  await key('ArrowLeft');
  assert.equal(await state(),'Kept');
  await key('ArrowRight');
  await key('s');
  assert.equal(await heading(),'Review complete');
  assert.equal(await page.locator('#review-skipped').innerText(),'Review skipped (1)');
  await page.click('#review-skipped');
  assert.match(await heading(),/1 of 1/);
  assert.match(await current(),/review00001$/);
  assert.equal(await state(),'Skipped');
  await key('Backspace');
  await key('Delete');
  await key('Enter');
  assert.deepEqual(await stored(),ids,'Repeated navigation must not confirm deletion');
  await key('ArrowLeft');
  await range.selectOption('yesterday');
  assert.match(await current(),/review00002$/);
  await key('k');
  assert.equal(await page.locator('.review-list label').count(),1);
  assert.match(await page.locator('.review-list .dated').innerText(),/outside/);
  assert.match(await page.locator('.review-list label').innerText(),/longer look/);
  await key('Escape');
  await page.click('#review');
  assert.equal(await range.inputValue(),'all');
  assert.ok(await page.locator('#review-check').isHidden());
  await range.selectOption('older');
  assert.match(await current(),/review00007$/);
  await key('k');
  assert.ok(await page.locator('#review-skipped').isHidden());
  await page.click('#review-finish');
  assert.deepEqual(await stored(),ids);
  // The native close event is queued. Reopening before it fires must start clean.
  await page.evaluate(async () => {
    const review = document.querySelector('#review'), dialog = document.querySelector('#reviewer');
    review.click();
    document.querySelector('#review-trash').click();
    const closed = new Promise(resolve => dialog.addEventListener('close',resolve,{once:true}));
    dialog.close();
    review.click();
    await closed;
  });
  assert.equal(await page.locator('.review-title').count(),1);
  assert.ok(await page.locator('#review-check').isHidden());
  assert.equal(await state(),'');
  assert.deepEqual(await stored(),ids);
});

test('Summaries Review sends each destination the displayed video and labels delayed replies', async t => {
  const {page} = await reviewFixture(t);
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.actions = [];
    chrome.runtime.sendMessage = (message, ...args) => {
      if (message.type !== 'watch-card-action') return send(message,...args);
      window.actions.push(message);
      if (message.action === 'reader') return new Promise(resolve => { window.saved = () => resolve({ok:true}); });
      return Promise.resolve(message.action === 'raindrop' ? {ok:false,code:'missing_token'} : {ok:true});
    };
  });
  const reader = page.locator('#reviewer [data-action=reader]');
  await reader.click();
  assert.ok(await reader.isDisabled());
  await page.keyboard.press('ArrowRight');
  assert.match(await page.locator('.review-title').innerText(),/longer look/);
  assert.ok(await reader.isEnabled());
  await page.evaluate(() => window.saved());
  assert.match(await page.locator('#reviewer #toast').innerText(), /Saved to Reader.*Photography lesson 1/);
  assert.equal(await reader.getAttribute('data-saved'),'false');
  await page.click('#reviewer [data-action=raindrop]');
  assert.match(await page.locator('#reviewer #error-toast').innerText(),/Raindrop token.*longer look/);
  await page.click('#reviewer [data-action=downie]');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await reader.getAttribute('title'),'Open in Reader');
  const actions = await page.evaluate(() => window.actions);
  assert.deepEqual(actions.map(m=>[m.action,m.pageUrl.split('=').pop()]),[
    ['reader','review00000'],['raindrop','review00001'],['downie','review00001']
  ]);
  assert.equal(actions[0].title,'Photography lesson 1');
  assert.equal(actions[0].author,'Studio');
  assert.ok(actions.every(m => !('summary' in m) && !('topic' in m)));
  await page.keyboard.press('Escape');
  await page.waitForSelector('body > .feedback #error-toast');
  assert.equal(await page.locator('.video [data-action=reader]').first().getAttribute('title'),'Open in Reader');
});

test('Summaries Review loads one native YouTube player on demand and limits identity to its navigation', async t => {
  const {page} = await reviewFixture(t);
  const frame = page.locator('#reviewer iframe');
  const requests = [];
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route('https://www.youtube.com/embed/**',async route=>{
    requests.push(route.request().url());
    if (requests.length === 1) await hold;
    await route.fulfill({contentType:'text/html',body:'<button>Play video</button>'});
  });
  const rules = () => page.evaluate(() => chrome.declarativeNetRequest.getSessionRules());
  const noRules = () => page.waitForFunction(async () => !(await chrome.declarativeNetRequest.getSessionRules()).length);
  const ready = () => page.frameLocator('#reviewer iframe').getByRole('button',{name:'Play video'}).waitFor();
  assert.equal(await frame.count(),0);
  assert.deepEqual(await rules(),[]);
  await page.keyboard.press('ArrowRight');
  assert.equal(await frame.count(),0);
  assert.equal(await page.locator('#reviewer .moment strong').innerText(),'reflections');
  await page.click('#reviewer .moment');
  const target = 'https://www.youtube.com/embed/review00001?playsinline=1&rel=0&start=62';
  try {
    await frame.waitFor();
    assert.equal(await frame.getAttribute('src'),target);
    const {id,tabId} = await page.evaluate(async()=>({id:chrome.runtime.id,tabId:(await chrome.tabs.getCurrent()).id}));
    const [rule] = await rules();
    assert.deepEqual(rule.condition.initiatorDomains,[id]);
    assert.deepEqual(rule.condition.tabIds,[tabId]);
    assert.deepEqual(rule.condition.resourceTypes,['sub_frame']);
    assert.equal(rule.condition.urlFilter,'|'+target+'|');
    assert.equal(rule.condition.isUrlFilterCaseSensitive,true);
    assert.deepEqual(rule.action.requestHeaders,[{header:'referer',operation:'set',value:'https://minimal-video-speed.'+id+'/'}]);
    assert.match(await page.locator('.review-player-actions a').getAttribute('href'),/review00001&t=62s$/);
    assert.ok(await page.locator('#reviewer .duration-badge').isHidden());
  } finally { release(); }
  await ready();
  await noRules();
  await page.click('.review-player-actions button');
  assert.equal(await frame.count(),0);
  assert.ok(await page.locator('#reviewer .duration-badge').isVisible());
  await page.click('#reviewer .thumbnail-link');
  await ready();
  assert.deepEqual(requests,[target,target.split('&start')[0]]);
  assert.equal(await frame.count(),1);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await frame.count(),0);
  await page.click('#reviewer .verdict a');
  await ready();
  assert.equal(requests.at(-1),target.replace('00001','00000'));
  await page.keyboard.press('Escape');
  await frame.waitFor({state:'detached'});
  await noRules();
});

test('Summaries Review cancels late player setup and retains a direct link on failure', async t => {
  const {page} = await reviewFixture(t);
  await page.evaluate(()=>{
    const api = chrome.declarativeNetRequest;
    const update = api.updateSessionRules.bind(api);
    api.updateSessionRules = async change => {
      if (!change.addRules) return update(change);
      if (window.releaseSetup) throw new Error('No session rule available');
      await update(change);
      await new Promise(resolve => { window.releaseSetup = resolve; });
    };
  });
  await page.click('#reviewer .thumbnail-link');
  await page.waitForFunction(()=>Boolean(window.releaseSetup));
  await page.keyboard.press('ArrowRight');
  await page.evaluate(()=>window.releaseSetup());
  await page.waitForFunction(async () => !(await chrome.declarativeNetRequest.getSessionRules()).length);
  assert.equal(await page.locator('iframe').count(),0);
  assert.match(await page.locator('.review-title').innerText(),/longer look/);
  await page.click('#reviewer .moment');
  await page.locator('.review-player-error').waitFor();
  assert.equal(await page.locator('iframe').count(),0);
  assert.match(await page.locator('.review-player-actions a').getAttribute('href'),/review00001&t=62s$/);
  await page.click('.review-player-actions button');
  assert.ok(await page.locator('.review-player-error').isHidden());
  assert.ok(await page.locator('.thumbnail-link:focus').isVisible());
});

test('Summaries organises videos by list rules, shows insights and stages dated deletions for confirmation',async()=>{
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const library = await worker.evaluate(async () => {
    const db = MVSLuna.storage(indexedDB);
    // Insert the referenced saves first, as they would exist at analysis time.
    for (const i of [2,1,0]) {
      const id = 'insights00'+i;
      await db(id,()=>({id, job:id, title:['What the latest polls tell us','The election debate in context','Building a better habit'][i],
        videoUrl:'https://www.youtube.com/watch?v='+id, savedAt:Date.now()-i*1000, status:'ready', topic:i===2?'mindset':'politics',
        author:'Example', duration:612, channels:[{id:'UC'+'a'.repeat(22),name:'Example',handle:'@example',url:'https://www.youtube.com/@example'}],
        publishedAt:new Date(Date.now()-[21,20,6][i]*86400000).toISOString(),
        summary:'Look beyond the headline.\n\n- Consider how the **sample** was drawn\n- Compare results over several weeks\n\nGive more weight to the trend.',
        insights:{days:7,reason:'Later polling may change the picture.',watch:'highlights',why:'The worked example adds context to the headline figures.',
          highlight:93,times:[26,93],collection:i===2?'Building habits':'Election coverage',
          comparisons:i===0?[{version:'insights001',novel:'Adds a way to check whether the sample is representative.'}]:[]}
      }));
    }
    return chrome.runtime.getURL('summaries.html');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:1160,height:1050});
  await page.emulateMedia({colorScheme:'dark'});
  await page.goto(library);
  const shot = async name => {
    if(process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'luna-'+name+'.png')});
  };
  const card = page.locator('.video').first();
  const pressed = name => page.locator('[aria-controls="'+name+'"]');
  await card.waitFor();
  const countTabs = () => page.locator('[data-view=soon],[data-view=dated]').allTextContents();
  assert.deepEqual(await countTabs(),['Watch soon 1','May be dated 2']);
  await page.fill('#query','debate');
  assert.deepEqual(await countTabs(),['Watch soon 0','May be dated 1']);
  await page.click('[data-view=dated]');
  assert.equal(await page.locator('#review').innerText(),'Review 1 video');
  await page.click('#clear');
  await page.selectOption('#category','mindset');
  assert.deepEqual(await countTabs(),['Watch soon 1','May be dated 0']);
  await page.click('#review');
  assert.equal(await page.locator('.review-title').textContent(),'Building a better habit');
  await page.keyboard.press('Delete');
  await page.uncheck('#review-body input');
  assert.equal(await page.locator('#review-finish').innerText(),'Done');
  await page.click('#review-finish');
  assert.equal(await page.locator('.video').count(),1);
  await page.click('#clear');
  assert.match(await card.locator('.moment').last().getAttribute('href'),/insights000&t=93s$/);
  assert.equal(await card.locator('.moment strong').innerText(),'sample');
  await card.locator('.compare summary').click();
  assert.match(await card.locator('.compare p').textContent(),/representative/);
  await shot('cards');
  await card.getByText('Useful',{exact:true}).click();
  await page.waitForSelector('.rate [aria-pressed=true]');
  await card.getByText('Read instead',{exact:true}).click();
  await page.waitForSelector('.rate button:last-child[aria-pressed=true]');
  await pressed('insights').click();
  assert.equal(await page.locator('.metrics strong').nth(1).textContent(),'1');
  assert.equal(await page.locator('.channel-table td').nth(3).textContent(),'1');
  await shot('insights');
  await pressed('collections').click();
  await page.locator('#collections button').first().click();
  assert.equal(await page.locator('.video').count(),2);
  assert.deepEqual(await countTabs(),['Watch soon 0','May be dated 2']);
  await page.click('#collection-filter');
  await pressed('lists').click();
  await page.locator('#lists header button').click();
  await page.fill('#list-name','News');
  await page.check('#list-hidden');
  await page.click('#tag-rules summary');
  await page.check('#tag-rules input[value=politics]');
  await page.check('#existing');
  await shot('rules');
  await page.click('#list-editor .primary');
  await page.waitForSelector('#list-editor',{state:'hidden'});
  await page.waitForFunction(()=>document.querySelectorAll('.video').length===1);
  assert.equal(await card.locator('h2').textContent(),'Building a better habit');
  assert.equal(await page.locator('[data-view=soon]').textContent(),'Watch soon 1');
  await page.locator('#lists .collection').filter({hasText:'News'}).click();
  assert.equal(await page.locator('.video').count(),2);
  await card.locator('.list-picker').click();
  await page.check('#membership input[value=shortlist]');
  await page.waitForSelector('#membership input[value=shortlist]:enabled:checked');
  await page.click('#lists-done');
  await page.click('[data-view=dated]');
  await page.click('#review');
  await page.click('#review-trash');
  await page.click('#review-back');
  await page.click('#review-skip');
  await page.keyboard.press('Delete');
  await shot('confirm');
  assert.equal(await page.locator('#review-finish').textContent(),'Delete 1 summary');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.video').count(),2);
  await page.click('#review');
  await shot('review');
  await page.click('#review-trash');
  await page.click('#review-skip');
  await page.click('#review-finish');
  await page.waitForFunction(()=>document.querySelectorAll('.video').length===1);
  assert.equal(await page.locator('[data-view=dated]').getAttribute('aria-pressed'),'true');
  assert.equal(await card.locator('h2').textContent(),'The election debate in context');
  await card.locator('.lifetime select').selectOption('0');
  await page.waitForSelector('#empty');
  await page.click('#clear');
  await pressed('insights').click();
  assert.equal(await page.locator('.metrics strong').nth(1).textContent(),'1');
  assert.deepEqual(errors,[]);
});
