/* Actual unpacked extension in a fresh headless Chromium profile. Every request
 * is served by an offline fixture or aborted. No media or real account data. */
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const extension = process.env.MVS_EXTENSION_PATH ? path.resolve(process.env.MVS_EXTENSION_PATH) : path.resolve(__dirname, '..');
let context, profile;
const errors = [];
before(async () => {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mvs-youtube-speed-'));
  context = await chromium.launchPersistentContext(profile, {
    headless: true,
    // Headless Chromium otherwise hides the scrollbar that can resize a panel.
    ignoreDefaultArgs: ['--hide-scrollbars'],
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
async function fixture(url = 'https://www.youtube.com/watch?v=alpha', body = html, frameBody = body) {
  const page = await context.newPage(); page.setDefaultTimeout(6000);
  page.setDefaultNavigationTimeout(30000);
  page.on('pageerror', error => errors.push(error.message));
  let served = false;
  await page.route('**/*', route => {
    if (!route.request().isNavigationRequest()) return route.abort();
    served = true;
    return route.fulfill({ contentType: 'text/html', body:route.request().url() === url ? body : frameBody });
  });
  const firstCommit = page.waitForEvent('framenavigated', frame => frame === page.mainFrame())
    .then(frame => frame.url(), () => null);
  try { await page.goto(url); }
  catch (error) {
    // Helium can abort the navigation before its startup blank page commits.
    // Only retry after that exact commit, and only for an unserved fixture.
    if (!/net::ERR_ABORTED|interrupted by another navigation to "about:blank"/.test(error.message) ||
        await firstCommit !== 'about:blank' || served || page.url() !== 'about:blank') throw error;
    await page.goto(url);
  }
  await page.waitForSelector('#minimal-video-speed-root', { state: 'attached' });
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

test('the overlay skips SVG and XML frames without errors and still mounts in HTML frames', async () => {
  const page = await context.newPage();
  const exceptions = [];
  page.on('pageerror', error => exceptions.push(error.message));
  const documents = {
    '/': ['text/html', '<iframe src="/svg"></iframe><iframe src="/xml"></iframe><iframe src="/player"></iframe>'],
    '/svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    '/xml': ['application/xml', '<root/>'],
    '/player': ['text/html', '<video></video>']
  };
  await page.route('https://example.test/**', route => {
    const response = documents[new URL(route.request().url()).pathname];
    if (!response) return route.abort();
    const [contentType, body] = response;
    return route.fulfill({ contentType, body });
  });
  await page.goto('https://example.test/');
  const root = '#minimal-video-speed-root';
  await page.locator(root).waitFor({ state: 'attached' });
  await page.frameLocator('iframe[src="/player"]').locator(root).waitFor({ state: 'attached' });
  for (const path of ['/svg', '/xml']) {
    const frame = page.frame({ url: 'https://example.test' + path });
    assert.equal(await frame.evaluate(() => document.contentType), documents[path][0]);
    assert.equal(await frame.locator(root).count(), 0);
  }
  assert.deepEqual(exceptions, []);
});

test('other sites keep native handlers and their existing controller', async () => {
  const page = await fixture('https://example.com/watch?v=alpha');
  await page.evaluate(() => { nativeMutate = false; });
  await key(page); assert.equal(await rate(page), 1);
  assert.ok(await page.evaluate(() => nativeEvents.some(e => e.startsWith('keydown:>'))));
  await page.close();
});

test('YouTube embeds outside Summaries keep their own speed shortcuts', async () => {
  const page = await fixture('https://example.com/',
    '<iframe src="https://www.youtube.com/embed/alpha"></iframe>',html);
  const frame = page.frameLocator('iframe');
  await frame.locator('#minimal-video-speed-root').waitFor({state:'attached'});
  await frame.locator('#outside').focus();
  await key(page);
  // The fixture listens on both window and document in capture and bubble.
  assert.equal(await frame.locator('#main').evaluate(()=>window.nativeChanges),4);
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

test('Icon order dims switched-off actions and keeps their place when re-enabled', async t => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const switches = {downie:'showDownie',luna:'showLuna',reader:'showReader',raindrop:'showRaindrop'};
  t.after(()=>worker.evaluate(keys=>chrome.storage.local.remove(keys),[...Object.values(switches),'iconOrder']));
  await worker.evaluate(()=>chrome.storage.local.set({showReader:false}));
  const video = await fixture();
  const liveReader = video.locator('#minimal-video-speed-root .controls [data-action=reader]');
  await video.hover('#main');
  assert.ok(await liveReader.evaluate(button=>button.hidden));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto(new URL('options.html#overlay',worker.url()).href);
  const bar = page.locator('#icon-order');
  const icon = action=>bar.locator('[data-action="'+action+'"]');
  const reader = icon('reader');
  const opacity = action=>icon(action).locator('svg').evaluate(svg=>Number(getComputedStyle(svg).opacity));
  assert.ok(await opacity('reader') < await opacity('pip'));
  for (const action of ['downie','raindrop']) await page.uncheck('#show-'+action);
  await worker.evaluate(()=>chrome.storage.local.set({showLuna:false}));
  await page.locator('#show-luna:not(:checked)').waitFor();
  for (const action of Object.keys(switches)) {
    assert.ok(await opacity(action) < await opacity('download-x'));
    assert.ok(await icon(action).isEnabled());
    assert.match(await icon(action).getAttribute('aria-description'),/off/i);
  }
  await reader.hover();
  assert.match(await page.locator('#order-tip').innerText(),/Reader.*off/i);
  await worker.evaluate(()=>chrome.storage.local.remove('showReader'));
  await page.locator('#show-reader:checked').waitFor();
  assert.equal(await page.locator('#order-tip').innerText(),'Save to Readwise Reader');
  await page.uncheck('#show-reader');
  await reader.dragTo(icon('pip'));
  assert.equal(await bar.locator('button').first().getAttribute('data-action'),'reader');
  await reader.press('ArrowRight');
  assert.equal(await bar.locator('button').nth(1).getAttribute('data-action'),'reader');
  await page.reload();
  await reader.waitFor();
  assert.ok(await opacity('reader') < await opacity('pip'));
  assert.equal(await page.isChecked('#show-reader'),false);
  await page.check('#show-reader');
  assert.equal(await opacity('reader'),await opacity('pip'));
  assert.doesNotMatch(await reader.getAttribute('aria-description'),/off/i);
  assert.equal(await bar.locator('button').nth(1).getAttribute('data-action'),'reader');
  await video.bringToFront();
  await video.hover('#outside');
  await video.hover('#main');
  await liveReader.waitFor();
  assert.equal(await liveReader.evaluate(button=>button.previousElementSibling.dataset.action),'pip');
  await page.bringToFront();
  if (process.env.MVS_TEST_OUTPUT) {
    await icon('luna').hover();
    await page.locator('.subsection-heading').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'off-icons.png')});
  }
});

test('Icon order previews the real buttons, cancels drag, and saves drops and arrow moves to open videos', async t => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('iconOrder')));
  const video = await fixture();
  const options = await context.newPage();
  options.setDefaultTimeout(5000);
  await options.emulateMedia({reducedMotion:'reduce'});
  await options.goto(new URL('options.html#overlay',worker.url()).href);
  const bar = options.locator('#icon-order');
  const icons = bar.locator('button');
  const overlay = video.locator('#minimal-video-speed-root .controls .icon-button');
  const order = buttons=>buttons.evaluateAll(items=>items.map(item=>item.dataset.action));
  const artwork = buttons=>buttons.evaluateAll(items=>items.map(item=>item.querySelector('svg').innerHTML));
  await icons.last().waitFor();
  await bar.scrollIntoViewIfNeeded();
  assert.equal(await icons.count(),6);
  assert.deepEqual(await artwork(icons),await artwork(overlay));
  const tip = options.locator('#order-tip');
  for (const icon of await icons.all()) {
    await icon.hover();
    assert.ok(await tip.isVisible());
    assert.match(await tip.innerText(),/^(Play|Download|Open|Summarise|Save) /);
    assert.ok((await icon.getAttribute('aria-description')).startsWith(await tip.innerText()));
  }
  await options.locator('#order-heading').hover();
  assert.ok(await tip.isHidden());
  await icons.first().focus();
  await options.keyboard.press('Tab');
  assert.equal(await tip.innerText(),'Download a video from X');
  await options.keyboard.press('Escape');
  assert.ok(await tip.isHidden());
  const sparkle = bar.getByRole('button',{name:'Summaries'});
  const drag = async()=>{
    const start = await sparkle.boundingBox(), end = await icons.first().boundingBox();
    await options.mouse.move(start.x+15,start.y+15);
    await options.mouse.down();
    await options.mouse.move(end.x+15,end.y+15,{steps:10});
    assert.ok(await tip.isHidden());
    assert.ok(Math.abs((await sparkle.boundingBox()).x-end.x)<1);
  };
  await drag();
  await options.keyboard.press('Escape');
  await options.mouse.up();
  assert.deepEqual(await order(icons),await order(overlay));
  assert.equal(await worker.evaluate(async()=>Object.hasOwn(await chrome.storage.local.get('iconOrder'),'iconOrder')),false);
  await drag();
  await options.mouse.up();
  await video.waitForFunction(()=>document.querySelector('#minimal-video-speed-root').shadowRoot
    .querySelector('.controls .icon-button').dataset.action==='luna');
  assert.equal((await order(icons))[0],'luna');
  assert.deepEqual(await order(icons),await order(overlay));
  await sparkle.press('ArrowRight');
  assert.ok(await sparkle.evaluate(button=>button===document.activeElement));
  const saved = ['pip','luna','download-x','downie','reader','raindrop'];
  assert.deepEqual(await worker.evaluate(async()=>(await chrome.storage.local.get('iconOrder')).iconOrder),saved);
  await options.reload();
  await icons.last().waitFor();
  assert.deepEqual(await order(icons),saved);
  assert.deepEqual(await order(overlay),saved);
  for (const width of [1120,320]) {
    await options.setViewportSize({width,height:840});
    await options.locator('.subsection-heading').scrollIntoViewIfNeeded();
    assert.ok(await options.locator('#overlay .settings-card').evaluate(card=>card.scrollWidth<=card.clientWidth));
    for (const icon of [icons.first(),icons.last(),sparkle]) {
      await icon.hover();
      const box = await tip.boundingBox(), bounds = await options.locator('.overlay-preview').boundingBox();
      assert.ok(box.x>=bounds.x && box.x+box.width<=bounds.x+bounds.width+1 && box.y+box.height<bounds.y);
    }
    assert.equal(await tip.innerText(),'Save to Watchlater');
    if (process.env.MVS_TEST_OUTPUT) await options.locator('.subsection-heading').screenshot({
      path:path.join(process.env.MVS_TEST_OUTPUT,'icons-'+width+'.png')});
  }
});

test('options try-out and real overlays share bands, including live disable, restore and reset', async () => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const options = await context.newPage();
  options.setDefaultTimeout(6000);
  options.on('pageerror', error => errors.push(error.message));
  await options.goto(new URL('options.html#hover-preview', worker.url()).href);
  assert.equal(await options.textContent('#extension-version'), await worker.evaluate(() => chrome.runtime.getManifest().version));
  assert.ok(await options.locator('.brand img').evaluate(img => img.complete && img.naturalWidth > 0));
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

test('Summaries shares the timer, pads the selectors and routes actions for the displayed video', async t => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = 'summary0001', videoUrl = 'https://www.youtube.com/watch?v=' + id;
  const library = await worker.evaluate(async ({ id, videoUrl }) => {
    await MVSLuna.storage(indexedDB)(id, () => ({ id, videoUrl, title: 'How documenting my life made me free',
      author: 'Example channel', duration: 756, status: 'ready', summary: 'Capture the everyday moments that you want to remember.',
      channels: [{name:'Example channel', handle:'@example', url:'https://www.youtube.com/@example'}], publishedAt:'2026-12-12',
      topic: 'marketing', savedAt: Date.now(), job: id }));
    return chrome.runtime.getURL('summaries.html');
  }, { id, videoUrl });
  t.after(()=>worker.evaluate(id=>MVSLuna.storage(indexedDB)(id,()=>null),id));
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
    parseFloat(getComputedStyle(wrap, '::after').right) >= 10 && parseFloat(getComputedStyle(wrap.querySelector('select')).paddingRight) >= 28)), [true, true]);
  assert.equal(await page.getAttribute('#status','popovertarget'),'status-menu');
  for (const width of [1160, 760, 360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('.video-actions button, select')].every(el => el.getBoundingClientRect().right <= innerWidth)), true);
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
  await page.click('.video-media [data-action=raindrop]');
  assert.match(await page.locator('#error-toast p').innerText(), /Raindrop token/);
  await page.click('.video-media [data-action=downie]');
  const actions = await page.evaluate(() => window.actions);
  assert.deepEqual(actions.map(m => m.action || m.type), ['reader', 'reader', 'open-reader-url', 'raindrop', 'downie']);
  assert.equal(actions[0].durationSeconds, undefined);
  assert.equal(actions[1].openExisting, true);
  assert.ok(actions.filter(m => m.action).every(m => m.pageUrl === videoUrl && !('summary' in m) && !('topic' in m)));
  assert.deepEqual(failures, []);
});

test('Summaries lists collaborators, filters by identity, searches handles and distinguishes saved and published dates', async t => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const ids = ['summary0002', 'summary0003'];
  t.after(async()=>{
    for (const id of ids) await worker.evaluate(id=>MVSLuna.storage(indexedDB)(id,()=>null),id);
  });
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
});

test('Prompt editors keep independent drafts, persist custom instructions and restore defaults', async t=>{
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  page.setDefaultTimeout(5500);
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['summaryPrompt','chatPrompt'])));
  await page.goto(new URL('options.html#prompts',worker.url()).href);
  const prefs = () => worker.evaluate(()=>chrome.storage.local.get(['summaryPrompt','chatPrompt']));
  for (const kind of ['summary','chat']) {
    const panel = page.locator('.prompt[data-kind='+kind+']');
    await panel.locator('summary').click();
    const field = panel.locator('textarea');
    await panel.locator('textarea:enabled').waitFor();
    assert.match(await field.inputValue(),kind==='chat' ? /general knowledge/ : /800 characters/);
    await field.fill('   ');
    assert.ok(await panel.locator('.save-button').isDisabled());
    await field.fill('Custom '+kind);
    await panel.locator('.save-button').click();
    await panel.getByText('Saved',{exact:true}).waitFor();
  }
  await page.reload();
  const summary = page.locator('[data-kind=summary]');
  await summary.locator('summary').click();
  await summary.locator('textarea:enabled').waitFor();
  assert.equal(await summary.locator('textarea').inputValue(),'Custom summary');
  await summary.locator('.restore').click();
  await summary.locator('.discard').click();
  assert.equal(await summary.locator('textarea').inputValue(),'Custom summary');
  await summary.locator('.restore').click();
  await summary.locator('.save-button').click();
  await summary.getByText('Saved',{exact:true}).waitFor();
  assert.deepEqual(await prefs(),{chatPrompt:'Custom chat'});
  await page.setViewportSize({width:360,height:800});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
});

test('Readwise video hover shows a working sparkle for each YouTube embed only', async t=>{
  const ids = ['readwise001','readwise002'];
  const urls = ['https://www.youtube.com/embed/'+ids[0]+'?start=10',
    'https://www.youtube-nocookie.com/embed/'+ids[1], 'https://other.example/embed/'+ids[0]];
  const page = await fixture('https://read.readwise.io/read/item',
    urls.map(url=>'<iframe width="700" height="410" src="'+url+'"></iframe>').join(''),
    '<div id="movie_player"><video width="680" height="380"></video><a class="ytp-title-link">Embedded video</a></div>');
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const windowId = await worker.evaluate(async()=>(await chrome.windows.getCurrent()).id);
  t.after(()=>worker.evaluate(async({ids,windowId})=>{
    await chrome.sidePanel.close?.({windowId}).catch(()=>{});
    await chrome.storage.session.remove(['lunaPanel:'+windowId,'lunaPanel:'+windowId+':seen']);
    const db = MVSLuna.storage(indexedDB);
    for (const id of ids) await db(id,()=>null);
  },{ids,windowId}));
  for (const i of urls.keys()) {
    const frame = page.frameLocator('iframe').nth(i);
    await frame.locator('video').hover();
    await frame.locator('#minimal-video-speed-root .panel[data-visible=true]').waitFor();
    const sparkle = frame.locator('#minimal-video-speed-root [data-action=luna]');
    if (!ids[i]) { assert.ok(await sparkle.isHidden()); continue; }
    await sparkle.click({modifiers:['Meta']});
    await frame.locator('[data-luna-saved=true]').waitFor();
    const row = await worker.evaluate(id=>MVSLuna.storage(indexedDB)(id),ids[i]);
    assert.equal(row.videoUrl,'https://www.youtube.com/watch?v='+ids[i]);
    assert.equal(row.title,'Embedded video');
    assert.equal(row.status,'saved');
    await sparkle.press('ArrowDown');
    await frame.locator('#mvs-luna-preview').waitFor();
    await page.keyboard.press('Escape');
  }
  const first = page.frameLocator('iframe').first();
  await first.locator('video').hover();
  await first.locator('#minimal-video-speed-root [data-action=luna]').click();
  await first.locator('.feedback-text').filter({hasText:'Already in Summaries'}).waitFor();
  const selected = await worker.evaluate(async key=>(await chrome.storage.session.get(key))[key],'lunaPanel:'+windowId);
  assert.equal(selected.videoUrl,'https://www.youtube.com/watch?v='+ids[0]);
});

test('Command-click saves without a job and the sparkle preview changes lists in place', async t=>{
  const id = 'saveOnly001', url = 'https://www.youtube.com/watch?v='+id;
  const page = await fixture(url);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const observer = await context.newPage();
  observer.setDefaultTimeout(5000);
  await observer.goto(new URL('summaries.html',worker.url()).href);
  t.after(()=>worker.evaluate(id=>MVSLuna.storage(indexedDB)(id,()=>null),id));
  await page.bringToFront();
  await page.locator('#main').evaluate(async (video,id)=>{
    document.querySelector('ytd-watch-flexy').setAttribute('video-id',id);
    const canvas = document.createElement('canvas');
    video.srcObject = canvas.captureStream();
    canvas.getContext('2d').fillRect(0,0,32,32);
    await video.play();
  },id);
  await page.waitForFunction(()=>document.querySelector('#main').played.length>0);
  await page.locator('#main').hover();
  const sparkle = page.locator('#minimal-video-speed-root [data-action=luna]');
  await sparkle.click({modifiers:['Meta']});
  await page.locator('[data-luna-saved=true]').waitFor();
  await chooseStatus(observer,'saved');
  const card = observer.locator('.video').filter({has:observer.locator('h2 a[href*="'+id+'"]')});
  await card.locator('.retry',{hasText:'Generate summary'}).waitFor();
  assert.equal(await observer.evaluate(async()=> (await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']})).length),0);
  assert.equal(await worker.evaluate(async id=>(await MVSLuna.storage(indexedDB)(id)).status,id),'saved');
  // A live stream has no measurable fraction watched.
  await chooseStatus(observer,'unwatched');
  await card.waitFor();
  await page.bringToFront();
  await page.locator('#main').hover();
  await sparkle.hover();
  const preview = page.locator('#mvs-luna-preview');
  await preview.waitFor();
  // The summary popover uses a closed shadow root. Operate its header and
  // first checkbox like a user and observe the result on the library card.
  const box = await preview.boundingBox();
  await page.mouse.click(box.x+box.width-84,box.y+18);
  await page.mouse.click(box.x+24,box.y+62);
  await card.locator('.list-picker',{hasText:'Shortlist'}).waitFor();
  await page.mouse.click(box.x+24,box.y+62);
  await card.locator('.list-picker',{hasText:'Lists'}).waitFor();
  assert.ok(await preview.isVisible());
  assert.deepEqual(errors,[]);
});

test('sparkle preview follows the saved card and watch player, not a recycled thumbnail', async () => {
  const page = await fixture('https://www.youtube.com/watch?v=abcdefghijk');
  await page.setViewportSize({width:1280,height:1200});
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
  assert.match(await preview.evaluate(el => getComputedStyle(el).fontFamily), /^"Cornelius Sans",/);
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
  const deleted = page.locator('#minimal-video-speed-root [data-luna-deleted=true]');
  await deleted.waitFor();
  assert.match(await deleted.getAttribute('aria-label'),/Deleted from Summaries.*again/);
  assert.equal(await deleted.getAttribute('aria-haspopup'),'false');
  await card.hover();
  await page.locator('.panel[data-mode=card] [data-luna-deleted=false][data-luna-saved=false]').waitFor();
  await page.locator('#main').hover();
  await deleted.waitFor();
  await seed('abcdefghijk','Re-saved');
  await saved.waitFor();
  assert.equal(await saved.getAttribute('data-luna-deleted'),'false');
  assert.ok(await saved.locator('.luna-slash').isHidden());
  await seed('abcdefghijk',null);
  await seed('firstCard01', null);
  assert.deepEqual(errors, []);
});

test('Summaries sidebar opens on the first sparkle from a feed to /watch and follows live generation and saved cards', async t => {
  const id = 'panelNote01', other = 'panelNote02', url = 'https://www.youtube.com/watch?v=' + id;
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const captions = route => route.fulfill({contentType:'text/html',body:
    '<script>var ytInitialPlayerResponse = '+JSON.stringify({videoDetails:{videoId:id,shortDescription:'Join the photography course https://example.com/course'}})+';</script>'+
    '<ytd-watch-flexy video-id="'+id+'"><ytd-watch-metadata><h1>A new video</h1></ytd-watch-metadata>'+
    '<div hidden><ytd-transcript-segment-renderer><span class="segment-text">These are the captions for a video about how to take better photographs when there is very little light outside.</span></ytd-transcript-segment-renderer></div></ytd-watch-flexy>'});
  // A direct load does not reproduce the stale sender URL on YouTube.
  const page = await fixture('https://www.youtube.com/feed/subscriptions');
  const navigate = path => page.evaluate(path=>{
    document.dispatchEvent(new Event('yt-navigate-start'));
    history.pushState({},'',path);
    document.dispatchEvent(new Event('yt-navigate-finish'));
  },path);
  await navigate(url);
  // Keep the player and card in view. Scrolling intentionally cancels hover intent.
  await page.setViewportSize({width:1280,height:1200});
  const captionPage = target => target.href.startsWith(url);
  await context.route(captionPage,captions);
  const {library,windowId} = await worker.evaluate(async other=>{
    const db = MVSLuna.storage(indexedDB);
    await db(other,()=>({id:other,job:other,title:'Another video',videoUrl:'https://www.youtube.com/watch?v='+other,
      status:'ready',savedAt:1,author:'Second channel',channels:[{name:'Second channel'}],publishedAt:'2025-04-15',
      summary:'Already saved.',topic:'design'}));
    self.originalNative = chrome.runtime.sendNativeMessage;
    self.payloads = [];
    chrome.runtime.sendNativeMessage = async (host,payload) => {
      payloads.push(payload);
      return new Promise(resolve=>{ self.finishSummary = resolve; });
    };
    if (chrome.runtime.sendNativeMessage === originalNative) throw new Error('Offline helper fixture unavailable');
    return {library:chrome.runtime.getURL('summaries.html'),windowId:(await chrome.windows.getCurrent()).id};
  },other);
  t.after(async()=>{
    await context.unroute(captionPage,captions);
    await worker.evaluate(async({windowId,id,other})=>{
      self.finishSummary?.({error:'interrupted'});
      chrome.runtime.sendNativeMessage = originalNative;
      await chrome.sidePanel.close?.({windowId}).catch(()=>{});
      await chrome.storage.session.remove(['lunaPanel:'+windowId,'lunaPanel:'+windowId+':seen']);
      await chrome.storage.local.remove(['summariesPalette','summariesAppearance']);
      const db = MVSLuna.storage(indexedDB);
      for (const key of [id,other]) await db(key,()=>null);
    },{windowId,id,other});
  });
  const observer = await context.newPage();
  observer.setDefaultTimeout(8400);
  await observer.goto(library);
  // Playwright does not expose native side panels in context.pages().
  await observer.evaluate(()=>{
    window.panel = () => chrome.extension.getViews().find(win=>win.location.pathname==='/summary-sidebar.html');
    window.inPanel = selector => panel()?.document.querySelector(selector);
    window.edit = value => {
      const notes = inPanel('#notes');
      notes.value = value;
      notes.dispatchEvent(new (panel().Event)('input',{bubbles:true}));
    };
  });
  const wait = (fn,arg) => observer.waitForFunction(fn,arg,{polling:50});
  await page.bringToFront();
  const sparkle = page.locator('#minimal-video-speed-root [data-action=luna]');
  await page.locator('#main').hover();
  await sparkle.waitFor();
  await sparkle.evaluate(button=>button.click());
  assert.equal(await observer.evaluate(()=>!!panel()),false);
  await page.locator('#main').hover();
  await sparkle.click();
  await wait(()=>inPanel('#progress')?.textContent.includes('captions'));
  assert.equal(await observer.evaluate(async()=> (await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']})).length),1);
  assert.equal(await observer.evaluate(()=>inPanel('#toggle').getAttribute('aria-expanded')),'false');
  await observer.evaluate(()=>{
    inPanel('#toggle').click();
    for (const text of ['here','here is','here is a private idea\n\n✓']) edit(text);
  });
  await wait(()=>inPanel('#pad-status').textContent==='Saved');
  await wait(()=>!inPanel('#progress').textContent.includes('captions'));
  assert.match(await observer.evaluate(()=>inPanel('#progress').textContent),/Summarising/);
  const preview = page.locator('#mvs-luna-preview');
  assert.ok(await preview.isHidden(),'save updates while the sparkle is focused must not reopen the preview');
  assert.equal(await worker.evaluate(async()=> (await chrome.tabs.query({})).some(tab=>tab.url.includes('#mvs-luna-'))),false);
  assert.equal(await worker.evaluate(()=>payloads[0].description),'Join the photography course [link]');
  assert.equal(await worker.evaluate(()=>payloads[0].content),'These are the captions for a video about how to take better photographs when there is very little light outside.');
  await worker.evaluate(()=>finishSummary({summary:'A short summary.\n\n- A **key point**',topic:'science',
    insights:{times:[12],comparisons:[],watch:'highlights',why:'View the example.',
      promotion:{kind:'sales_pitch',reason:'Most steps lead to the photography course.',times:[0,65]}}}));
  await wait(()=>inPanel('.summary-text strong')?.textContent==='key point');
  assert.equal(await observer.evaluate(()=>inPanel('.decision > :first-child strong').textContent),'Likely sales pitch');
  assert.equal(await observer.evaluate(()=>inPanel('.promotion a:last-child').href),url+'&t=65s');
  assert.match(await observer.evaluate(()=>panel().getComputedStyle(inPanel('#notes')).fontFamily), /^"Cornelius Sans",/);
  assert.deepEqual(await observer.evaluate(()=>[
    inPanel('#title').textContent,inPanel('.moment').href,inPanel('#progress').offsetHeight,
    inPanel('#toggle').getAttribute('aria-expanded'),inPanel('#notes').value
  ]),['A new video',url+'&t=12s',0,'true','here is a private idea\n\n✓']);
  await page.evaluate(id=>document.body.insertAdjacentHTML('afterbegin',
    '<ytd-video-renderer style="display:block;width:330px;height:215px"><a id="thumbnail" href="/watch?v='+id+
    '" style="display:block;width:330px;height:200px;background:#444"></a></ytd-video-renderer>'),other);
  // A watch-to-watch navigation must work without a click or another request to Luna.
  const unsaved = 'panelFree01', otherUrl = '/watch?v=' + other;
  await navigate(otherUrl);
  await wait(()=>inPanel('#title').textContent==='Another video' && !inPanel('#video').hidden);
  assert.equal(await observer.evaluate(()=>inPanel('#notes').value),'');
  await navigate('/watch?v='+unsaved);
  await wait(()=>!inPanel('#unsaved').hidden && !inPanel('#pad').hidden);
  // Reopening a panel must not replay a selection from before the navigation.
  await observer.evaluate(()=>{
    window.oldPanel = panel().document;
    panel().location.reload();
  });
  await wait(()=>panel()?.document !== oldPanel && inPanel('#video') &&
    (!inPanel('#video').hidden || !inPanel('#empty').hidden));
  assert.equal(await observer.evaluate(()=>inPanel('#unsaved').hidden),false);
  await observer.evaluate(()=>{
    const send = panel().chrome.runtime.sendMessage.bind(panel().chrome.runtime);
    window.padWrites = [];
    panel().chrome.runtime.sendMessage = (msg,...args) => {
      if (msg.type==='luna-scratchpad') padWrites.push(msg.pageUrl);
      return send(msg,...args);
    };
    inPanel('#toggle').click();
    edit('Temporary notes only');
    panel().dispatchEvent(new (panel().Event)('focus'));
  });
  await navigate('/watch?v='+unsaved+'&t=20&list=sample');
  await worker.evaluate(()=>chrome.runtime.sendMessage({type:'luna-changed'}).catch(()=>{}));
  await wait(()=>inPanel('#pad-status').textContent==='Temporary');
  assert.deepEqual(await observer.evaluate(()=>[
    inPanel('#video').hidden,inPanel('#notes').value,inPanel('#save').hidden,padWrites
  ]),[true,'Temporary notes only',true,[]]);
  assert.deepEqual(await worker.evaluate(async id=>{
    const {item,text} = await MVSLuna.storage(indexedDB).sidebar(id);
    return [item,text,payloads.length,JSON.stringify([await chrome.storage.session.get(null),
      await chrome.storage.local.get(null)]).includes('Temporary notes only')];
  },unsaved),[null,'',1,false]);
  await page.goBack();
  await page.goBack();
  await wait(()=>!inPanel('#video').hidden && inPanel('#title').textContent==='Another video');
  await page.goForward();
  await wait(()=>!inPanel('#unsaved').hidden && inPanel('#notes').value==='');
  await navigate(url);
  await wait(()=>inPanel('#notes').value==='here is a private idea\n\n✓');
  await navigate('/feed/subscriptions');
  await page.locator('#thumbnail').hover();
  await page.locator('.panel[data-mode=card] [data-luna-saved=true]').waitFor();
  assert.equal(await sparkle.getAttribute('aria-label'),'Saved in Summaries');
  await sparkle.click();
  await page.locator('#minimal-video-speed-root .feedback-text').filter({hasText:'Already in Summaries'}).waitFor();
  assert.equal(await worker.evaluate(async key=>(await chrome.storage.session.get(key))[key].videoUrl,'lunaPanel:'+windowId),url);
  assert.equal(await observer.evaluate(()=>inPanel('#notes').value),'here is a private idea\n\n✓');
  await page.mouse.move(0,0);
  await navigate(url);
  await page.locator('#thumbnail').hover();
  await page.locator('.panel[data-mode=card] [aria-label="Open summary in sidebar"]').hover();
  await preview.waitFor();
  assert.equal(await observer.evaluate(()=>inPanel('#title').textContent),'A new video');
  await sparkle.click();
  await wait(()=>inPanel('#title').textContent==='Another video');
  await worker.evaluate(()=>chrome.storage.local.set({lunaRevision:crypto.randomUUID()}));
  await page.waitForTimeout(375);
  assert.ok(await preview.isHidden(),'a saved sparkle stays dismissed through a library change');
  await page.locator('#thumbnail').hover();
  await sparkle.hover();
  await preview.waitFor();
  assert.deepEqual(await observer.evaluate(()=>[inPanel('#toggle').getAttribute('aria-expanded'),inPanel('#notes').value]),['false','']);
  await observer.evaluate(()=>{ inPanel('#toggle').click(); edit('second video only'); });
  await observer.bringToFront();
  const selectInPanel = video => observer.evaluate(pageUrl=>chrome.runtime.sendMessage({type:'luna-show',pageUrl,scratchpad:true}),video);
  const openNotes = () => observer.locator('.video').filter({hasText:'A new video'}).getByRole('button',{name:'Open Scratchpad'}).click();
  await openNotes();
  await wait(()=>document.activeElement.id==='notes' && document.activeElement.value==='here is a private idea\n\n✓');
  assert.equal(await observer.evaluate(()=>inPanel('#title').textContent),'Another video');
  await observer.click('.chat-close');
  await observer.keyboard.press('Escape');
  await selectInPanel(url);
  await wait(()=>inPanel('#title').textContent==='A new video' && !inPanel('#drawer').inert &&
    panel().document.activeElement===inPanel('#notes'));
  await observer.click('#view-toggle');
  await observer.locator('#themes label').filter({hasText:'Ocean'}).click();
  await observer.locator('#themes label').filter({hasText:'Dark'}).click();
  await wait(()=>inPanel('html').dataset.palette==='ocean' && inPanel('html').dataset.theme==='dark');
  await observer.keyboard.press('Escape');
  assert.equal(await observer.evaluate(()=>inPanel('#notes').value),'here is a private idea\n\n✓');
  const stored = await worker.evaluate(async other=>({
    note:(await MVSLuna.storage(indexedDB).sidebar(other)).text,calls:payloads.length,
    leaked:JSON.stringify([payloads,await chrome.storage.session.get(null),await chrome.storage.local.get(null)]).includes('private idea')
  }),other);
  assert.deepEqual(stored,{note:'second video only',calls:1,leaked:false});
  await observer.evaluate(async()=>{
    edit('Final edit before closing');
    if (chrome.sidePanel.close) await chrome.sidePanel.close({windowId:(await chrome.windows.getCurrent()).id});
    else panel().location.reload();
  });
  await wait(()=>!chrome.sidePanel.close || !panel());
  await selectInPanel(url);
  await wait(()=>inPanel('#notes')?.value==='Final edit before closing' && !inPanel('#drawer').inert &&
    panel().document.activeElement===inPanel('#notes'));
  // Helium can restore focus before the reopened native panel finishes expanding.
  await wait(()=>panel().innerWidth>0 && panel().document.documentElement.scrollWidth<=panel().innerWidth);
  await observer.evaluate(()=>{
    Object.defineProperty(panel().navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
    inPanel('#copy').click();
  });
  assert.equal(await observer.evaluate(()=>window.copied),'Final edit before closing');
  await worker.evaluate(async({id,windowId,other})=>{
    await chrome.storage.session.set({['lunaPanel:'+(windowId+1)]:'https://www.youtube.com/watch?v='+other});
    const db = MVSLuna.storage(indexedDB), {item,revision} = await db.sidebar(id);
    await db.sidebar(id,{savedAt:item.savedAt,revision,text:'Another window',editor:'another-window',sequence:1});
  },{id,windowId,other});
  await observer.evaluate(()=>edit('My conflicting draft'));
  await wait(()=>inPanel('#pad-status').textContent==='Unsaved');
  assert.equal(await observer.evaluate(()=>inPanel('#notes').value),'My conflicting draft');
  await observer.evaluate(()=>inPanel('#reload').click());
  await wait(()=>inPanel('#notes').value==='Another window');
  await observer.evaluate(()=>{
    window.removals = [];
    const send = panel().chrome.runtime.sendMessage.bind(panel().chrome.runtime);
    panel().chrome.runtime.sendMessage = (message,...args) => {
      if (message.type==='luna-delete') removals.push(message.pageUrl);
      return send(message,...args);
    };
    inPanel('#remove').click();
    inPanel('#confirm [value=cancel]').click();
    inPanel('#remove').click();
  });
  await selectInPanel('https://www.youtube.com/watch?v='+other);
  await wait(()=>inPanel('#title').textContent==='Another video' && !inPanel('#confirm').open &&
    !inPanel('#drawer').inert && panel().document.activeElement===inPanel('#notes'));
  assert.equal(await worker.evaluate(async id=>(await MVSLuna.storage(indexedDB).sidebar(id)).text,id),'Another window');
  await observer.evaluate(()=>{
    inPanel('#remove').click();
    inPanel('#confirm [value=delete]').click();
  });
  await wait(()=>!inPanel('#empty').hidden && inPanel('#pad').hidden);
  assert.deepEqual(await observer.evaluate(()=>removals),['https://www.youtube.com/watch?v='+other]);
  assert.equal(await worker.evaluate(async id=>(await MVSLuna.storage(indexedDB).sidebar(id)).text,other),'');
  await page.bringToFront();
  await page.locator('#thumbnail').hover();
  await page.locator('[data-luna-deleted=true] .luna-slash').waitFor();
  assert.equal(await sparkle.getAttribute('data-luna-saved'),'false');
  assert.ok(await page.locator('#minimal-video-speed-root .feedback').isHidden());
  assert.ok(await preview.isHidden());
  const color = await sparkle.evaluate(async el=>{
    // The slash appears immediately, but the button colour transitions for 120 ms.
    await Promise.all(el.getAnimations().filter(a=>a.transitionProperty==='color').map(a=>a.finished));
    return getComputedStyle(el).color;
  });
  assert.equal(color,'rgb(255, 133, 133)');
  if (process.env.MVS_TEST_OUTPUT)
    await page.locator('#minimal-video-speed-root .panel').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'deleted-sparkle.png')});
  await worker.evaluate(id=>chrome.storage.session.remove('lunaPanel:'+(id+1)),windowId);
  assert.deepEqual(errors,[]);
});

test('Summaries follows the active watch tab and keeps temporary notes private until Save notes', async t => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = 'tempNotes01', other = 'tempNotes02';
  const base = 'https://www.youtube.com/watch?v=';
  const saved = await fixture(base+other);
  const current = await fixture(base+id);
  const source = target => target.href.startsWith(base+id);
  const captions = route => route.fulfill({contentType:'text/html',body:
    '<ytd-watch-flexy video-id="'+id+'"><ytd-watch-metadata><h1>New save</h1></ytd-watch-metadata>'+
    '<ytd-transcript-segment-renderer><span class="segment-text">En este vídeo vamos a explicar cómo podemos utilizar la luz natural para hacer mejores fotografías al atardecer.</span></ytd-transcript-segment-renderer></ytd-watch-flexy>'});
  await context.route(source,captions);
  await worker.evaluate(async ({base,other})=>{
    await MVSLuna.storage(indexedDB)(other,()=>({id:other,job:other,videoUrl:base+other,
      title:'Saved tab',summary:'From the library.',status:'ready',savedAt:1}));
    self.savedNative = chrome.runtime.sendNativeMessage;
    self.requests = [];
    chrome.runtime.sendNativeMessage = async (host,payload) => {
      requests.push(payload);
      if (payload.task==='translate') return {lines:['In this video we will explain how to use natural light to take better photographs at sunset.']};
      return {summary:'The new summary.',topic:'science'};
    };
  },{base,other});
  t.after(async()=>{
    await context.unroute(source,captions);
    await worker.evaluate(async ids=>{
      chrome.runtime.sendNativeMessage = savedNative;
      const db = MVSLuna.storage(indexedDB);
      for (const key of ids) await db(key,()=>null);
    },[id,other]);
  });
  const panel = await context.newPage();
  panel.setDefaultTimeout(8500);
  panel.on('pageerror',error=>errors.push(error.message));
  await panel.setViewportSize({width:340,height:640});
  await panel.goto(new URL('summary-sidebar.html',worker.url()).href);
  await panel.locator('#empty').waitFor();
  await saved.bringToFront();
  await panel.locator('#title:visible').filter({hasText:'Saved tab'}).waitFor();
  await current.bringToFront();
  await panel.locator('#summarise').waitFor();
  await panel.evaluate(()=>{
    document.querySelector('#toggle').click();
    const notes=document.querySelector('#notes');
    notes.value='Only for this video';
    notes.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await panel.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished)));
  assert.ok(await panel.evaluate(()=>document.querySelector('#summarise').getBoundingClientRect().bottom <
    document.querySelector('#pad').getBoundingClientRect().top && document.documentElement.scrollWidth<=innerWidth));
  if(process.env.MVS_TEST_OUTPUT) await panel.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'temporary-notes.png')});
  await saved.evaluate(()=>history.pushState({},'','/watch?v=unrelated01'));
  await panel.evaluate(()=>document.querySelector('#summarise').click());
  await panel.locator('.summary-text:visible, .failed:visible').first().waitFor({timeout:32000});
  assert.equal(await panel.textContent('.summary-text'),'The new summary.',await panel.innerText('body'));
  const buttons = panel.locator('#video footer button');
  assert.deepEqual(await buttons.evaluateAll(els=>els.map(el=>el.id)),['regenerate','archive','remove']);
  assert.ok(await buttons.evaluateAll(els=>els.every((el,i)=>!i ||
    els[i-1].getBoundingClientRect().right<=el.getBoundingClientRect().left)));
  const read = () => worker.evaluate(async id=>(await MVSLuna.storage(indexedDB).sidebar(id)).text,id);
  assert.equal(await read(),'');
  assert.equal(await panel.inputValue('#notes'),'Only for this video');
  assert.equal(await panel.textContent('#pad-status'),'Temporary');
  assert.ok(await panel.locator('#save').isVisible());
  assert.ok(await panel.evaluate(()=>Math.abs(document.querySelector('#save').getBoundingClientRect().top -
    document.querySelector('#copy').getBoundingClientRect().top)<1), 'Save notes and Copy share a row');
  assert.ok(await panel.locator('#reload').isHidden());
  if(process.env.MVS_TEST_OUTPUT) await panel.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'save-notes.png')});
  assert.deepEqual(await worker.evaluate(()=>[requests.length,JSON.stringify(requests).includes('Only for this video')]),[2,false]);
  assert.equal(await worker.evaluate(()=>requests[0].task),'translate');
  assert.match(await worker.evaluate(()=>requests[1].content),/^In this video/);
  await panel.evaluate(()=>document.querySelector('#save').click());
  await panel.waitForFunction(()=>document.querySelector('#pad-status').textContent==='Saved');
  assert.equal(await read(),'Only for this video');
  await saved.evaluate(url=>history.pushState({},'',url),base+other);
  await saved.bringToFront();
  await panel.locator('#title:visible').filter({hasText:'Saved tab'}).waitFor();
  assert.equal(await panel.inputValue('#notes'),'');
  await current.bringToFront();
  await panel.locator('#title:visible').filter({hasText:'New save'}).waitFor();
  assert.equal(await panel.inputValue('#notes'),'Only for this video');
  const oldJob = await worker.evaluate(async id=>(await MVSLuna.storage(indexedDB)(id)).job,id);
  await panel.evaluate(()=>document.querySelector('#regenerate').click());
  await panel.locator('#progress:visible').waitFor();
  assert.ok(await panel.locator('#regenerate').isHidden());
  await panel.locator('#regenerate:visible').waitFor({timeout:32000});
  assert.notEqual(await worker.evaluate(async id=>(await MVSLuna.storage(indexedDB)(id)).job,id),oldJob);
  assert.equal(await worker.evaluate(()=>requests.length),4);
  assert.equal(await read(),'Only for this video');
  assert.deepEqual(errors,[]);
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

async function libraryPanel(page,name) {
  const button = page.locator('#toolbar-items [aria-controls="'+name+'"]');
  if (await button.isVisible()) return button.click();
  await page.click('#view-toggle');
  await page.click('#toolbar-order [data-key="'+name+'"] .run-action');
}

async function chooseLayout(page,columns) {
  await page.click('#view-toggle');
  await page.click('.layouts [data-columns="'+columns+'"]');
}

test('Summaries asks within filters, keeps an idea after deletion',async()=>{
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const url = await worker.evaluate(async () => {
    const db = MVSLuna.storage(indexedDB);
    for (const id of ['tutorial001','tutorial002']) {
      await db(id,()=>({id,job:id,title:id === 'tutorial001' ? 'Building a prototype' : 'Prototype feedback',
        videoUrl:'https://www.youtube.com/watch?v='+id,author:'Design lessons',channels:[{name:'Design lessons',handle:'@design'}],
        status:'ready',savedAt:Date.now(),publishedAt:'2026-01-01',archived:id === 'tutorial002',
        topic:'design',summary:'Start with a small test.\n- Try a paper prototype',insights:{times:[65],
          actions:[{point:0,text:'Sketch a prototype before building it.'}]}}));
    }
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
  await libraryPanel(page,'ask');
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
  await page.click('.video .more-tools');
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
  await libraryPanel(page,'takeaways');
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
  });
});

test('Summaries opens its settings in a separate tab and ignores retired toolbar pins', async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  const keys = ['summariesToolbar','ytLists','ytListsFeedCache'];
  t.after(()=>worker.evaluate(keys=>chrome.storage.local.remove(keys),keys));
  const legacy = {ytLists:[{id:'old',name:'Design',channels:[]}],ytListsFeedCache:{example:{items:[]}}};
  await worker.evaluate(legacy=>chrome.storage.local.set({...legacy,
    summariesToolbar:{order:['uploads','lists','status'],pinned:['uploads','lists','status']}}),legacy);
  await page.reload();
  await page.locator('.video').first().waitFor();
  await page.click('#view-toggle');
  assert.equal(await page.locator('#uploads,#feed-channels,[data-key=uploads],[aria-controls=uploads],a[href="feed.html"],a[href="watch.html"]').count(),0);
  assert.deepEqual(await page.locator('#toolbar-items > :visible').allTextContents(),['Lists','Status']);
  await page.locator('#themes .appearance input:checked').press('Tab');
  assert.ok(await page.locator('#keyboard-shortcuts:focus').count());
  await page.keyboard.press('Tab');
  assert.ok(await page.locator('#themes .settings-link:focus').count());
  await page.keyboard.press('Tab');
  assert.ok(await page.locator('#export-content:focus').count());
  if (process.env.MVS_TEST_OUTPUT) await page.locator('#themes').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'view-menu.png')});
  const [settings] = await Promise.all([context.waitForEvent('page',{timeout:5000}),
    page.getByRole('link',{name:'Summaries settings'}).click()]);
  settings.setDefaultTimeout(5000);
  await settings.waitForURL(new URL('options.html#summaries',worker.url()).href);
  await settings.locator('#summaries #summaries-autoplay').waitFor();
  assert.equal(await settings.locator('.section-nav [aria-current]').innerText(),'Summaries');
  assert.ok(await settings.locator('#connections #show-reader-panel').count());
  assert.doesNotMatch(await settings.locator('body').innerText(),/YT Lists|Recent saves/);
  assert.equal(await settings.locator('.library-link').getAttribute('href'),'summaries.html');
  for (const width of [1120,320]) {
    await settings.setViewportSize({width,height:780});
    await settings.emulateMedia({colorScheme:width===320?'dark':'light',reducedMotion:'reduce'});
    assert.ok(await settings.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      [...document.querySelectorAll('.settings-card')].every(e=>e.scrollWidth<=e.clientWidth+1)));
    assert.ok(await settings.locator('select').evaluateAll(fields=>fields.every(field=>{
      const arrow = getComputedStyle(field.parentElement,'::after');
      return getComputedStyle(field).appearance==='none' && parseFloat(arrow.right)>=20 && arrow.pointerEvents==='none';
    })));
    if (process.env.MVS_TEST_OUTPUT) {
      await settings.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'settings-'+width+'.png')});
      await settings.locator('#queue-position').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue-'+width+'.png')});
    }
  }
  assert.deepEqual(await worker.evaluate(keys=>chrome.storage.local.get(keys),keys.slice(1)),legacy);
  await settings.click('.library-link');
  await page.waitForFunction(()=>!document.hidden,null,{timeout:5000});
  assert.equal(context.pages().filter(tab=>tab.url()===page.url()).length,1);
  assert.ok(await page.locator('#themes').isHidden());
  assert.ok(await page.locator('.video').first().isVisible());
});

test('Recent saves keeps sync and export available from its own page',async()=>{
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(new URL('watch.html',worker.url()).href);
  await page.getByRole('link',{name:'Sync and export'}).click();
  await page.getByText('Not connected. You can still export your local history.').waitFor();
  assert.ok(await page.locator('#cloud-export').isEnabled());
  assert.ok(await page.locator('#cloud-import').isDisabled());
});

test('YouTube Focus mode opens Summaries without mounting YT Lists or Recent saves',async t=>{
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('ytListsHideFeedVideos')));
  await worker.evaluate(()=>chrome.storage.local.set({ytListsHideFeedVideos:true}));
  const page = await fixture('https://www.youtube.com/','<ytd-browse page-subtype="home"><div id="primary">Home</div></ytd-browse>');
  const open = page.getByRole('button',{name:'Open Summaries'});
  await open.waitFor();
  await page.locator('#mvs-summaries-launcher').waitFor({state:'attached'});
  assert.ok(await page.locator('#primary').isHidden());
  assert.equal(await page.locator('#mvs-recent-saves-launcher,#yt-lists-button').count(),0);
  const [library] = await Promise.all([context.waitForEvent('page',{timeout:5000}),open.click()]);
  await library.waitForURL(new URL('summaries.html',worker.url()).href);
  await page.evaluate(()=>{history.pushState({},'', '/@example'); window.dispatchEvent(new Event('yt-navigate-finish'));});
  assert.ok(await open.isHidden());
  assert.ok(await page.locator('#primary').isVisible());
});

test('Summaries caps manual Ask selections, honours suggestions and drops out-of-scope sources across batches',async()=>{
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
    await libraryPanel(page,'takeaways');
    assert.equal(await page.locator('#ideas span').innerText(),'Use thumbnails as composition studies.');
    page.once('dialog',dialog=>dialog.accept());
    await page.click('#ideas button');
    await page.getByText('No takeaways saved yet.').waitFor();
    await page.keyboard.press('Escape');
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
    await libraryPanel(page,'ask');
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
    await page.click('#close-panel');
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

async function chooseStatus(page,...values) {
  await page.click('#status');
  for (const value of values) await page.click('#status-menu [value='+value+']');
  await page.keyboard.press('Escape');
  await page.locator('#status-menu').waitFor({state:'hidden'});
}

async function reviewFixture(t, {review = true,extra = 0} = {}) {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const days = [0, 0, 1, 2, 3, 9, 10, 31];
  for (let i=0; i<extra; i++) days.push(32+i);
  const ids = days.map((_, i) => 'review' + String(i).padStart(5,'0'));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const failures = [];
  page.on('pageerror', e => failures.push(e.message));
  t.after(async () => {
    await page.close();
    await worker.evaluate(async ids => {
      const db = MVSLuna.storage(indexedDB);
      // Deleting a read-instead save normally increments persistent Insights totals.
      for (const row of await db()) if (ids.includes(row.id) && row.readInstead)
        await db(row.id,old=>({...old,readInstead:false}));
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
  if (review) await page.click('#review');
  return {page,worker,ids};
}

test('Summaries theatre shrinks and pins the same player through the whole feed',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false,extra:5});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['summariesColumns','summariesTheatreHeight'])));
  // Helium can reload the first extension page while a new profile starts.
  await page.waitForLoadState('networkidle');
  let loads = 0;
  await page.route('https://www.youtube.com/embed/**',route=>{
    loads++;
    return route.fulfill({contentType:'text/html',body:'<button>Play video</button>'});
  });
  const card = page.locator('.videos .video').nth(4), frame = card.locator('iframe');
  const play = page.frameLocator('.focus-video iframe').getByText('Play video');
  const grid = page.locator('.videos'), panel = page.locator('#video-panel');
  const grip = page.locator('.video-height');
  await chooseLayout(page,1);
  await card.locator('.video-media').evaluate(el=>el.scrollIntoView({block:'center'}));
  await card.locator('.expand-video').click();
  await play.waitFor();
  const initial = await frame.boundingBox(), bar = await grip.boundingBox();
  await page.mouse.move(bar.x+bar.width/2,bar.y+bar.height/2);
  await page.mouse.down();
  await page.mouse.move(bar.x+bar.width/2,bar.y+bar.height/2+110,{steps:4});
  await page.mouse.up();
  const wide = await frame.boundingBox();
  assert.equal(wide.height,initial.height+110);
  await page.keyboard.down('t');
  await page.keyboard.down('t');
  await page.keyboard.up('t');
  assert.deepEqual(await frame.boundingBox(),{x:0,y:0,width:1200,height:820});
  assert.equal(await page.evaluate(()=>!!document.fullscreenElement),false);
  assert.equal(await grid.evaluate(el=>getComputedStyle(el).colorScheme),'dark');
  assert.ok(await grip.isHidden());
  await page.mouse.move(600,420);
  await page.mouse.wheel(0,200);
  await page.waitForFunction(()=>document.querySelector('.videos').scrollTop>=200);
  const shrinking = await frame.boundingBox();
  assert.equal(shrinking.y,0);
  assert.ok(Math.abs(shrinking.height-620)<=1);
  await page.mouse.wheel(0,470);
  await page.waitForFunction(()=>document.querySelector('.videos').scrollTop>600);
  const pinned = await frame.boundingBox();
  assert.equal(pinned.y,0);
  assert.equal(pinned.height,Math.round(820*.38));
  assert.ok(await grid.locator('.summary-text').evaluateAll(nodes=>nodes.every(el=>getComputedStyle(el).fontSize==='14px')));
  await grid.evaluate(el=>el.scrollTop=el.scrollHeight);
  const last = grid.locator('.video').filter({hasText:'Photography lesson 13'});
  await last.waitFor();
  await grid.evaluate(el=>el.scrollTop=el.scrollHeight);
  assert.ok((await card.locator('.summary-text').boundingBox()).y<0);
  assert.ok((await last.locator('h2').boundingBox()).y>=pinned.height);
  assert.deepEqual(await frame.boundingBox(),pinned);
  assert.ok(await frame.evaluate(el=>document.elementFromPoint(600,100)===el));
  const handle = await grip.boundingBox();
  await page.mouse.move(600,handle.y+handle.height/2);
  await page.mouse.down();
  await page.mouse.move(600,handle.y+handle.height/2-70,{steps:4});
  await page.mouse.up();
  const resized = {...pinned,height:pinned.height-70};
  assert.deepEqual(await frame.boundingBox(),resized);
  await grid.evaluate(el=>el.scrollTop=0);
  await page.waitForFunction(()=>document.querySelector('.focus-video iframe').offsetHeight===innerHeight);
  assert.deepEqual(await frame.boundingBox(),{x:0,y:0,width:1200,height:820});
  await page.keyboard.press('Escape');
  assert.deepEqual(await frame.boundingBox(),wide);
  assert.equal(await grid.evaluate(el=>el.scrollTop),0);
  assert.equal(await worker.evaluate(async()=> (await chrome.storage.local.get('summariesTheatreHeight')).summariesTheatreHeight),resized.height);
  await page.keyboard.press('t');
  await grid.evaluate(el=>el.scrollTop=650);
  await grip.waitFor();
  assert.deepEqual(await frame.boundingBox(),resized);
  await grip.dblclick();
  assert.deepEqual(await frame.boundingBox(),pinned);
  await page.keyboard.press('Escape');
  assert.deepEqual(await frame.boundingBox(),wide);
  await grip.dblclick();
  assert.deepEqual(await frame.boundingBox(),initial);
  await grip.press('End');
  assert.equal((await frame.boundingBox()).height,740);
  await grip.press('Enter');
  assert.deepEqual(await frame.boundingBox(),initial);

  await card.locator('.open-chat').click();
  await page.fill('.chat-entry textarea','draft');
  const split = await frame.boundingBox();
  await grid.evaluate(el=>el.scrollTop=120);
  await play.click();
  await page.keyboard.press('t');
  await panel.waitFor({state:'hidden'});
  assert.deepEqual(await frame.boundingBox(),{x:0,y:0,width:1200,height:820});
  await page.keyboard.press('Escape');
  await panel.waitFor();
  assert.deepEqual(await frame.boundingBox(),split);
  assert.equal(await grid.evaluate(el=>el.scrollTop),120);
  assert.equal(await page.inputValue('.chat-entry textarea'),'draft');
  await page.click('.chat-close');
  await page.keyboard.press('Escape');
  const small = await frame.boundingBox();
  await card.getByRole('button',{name:'Theatre mode'}).click();
  await page.setViewportSize({width:860,height:560});
  assert.deepEqual(await frame.boundingBox(),{x:0,y:0,width:860,height:560});
  await page.setViewportSize({width:1200,height:820});
  await page.keyboard.press('t');
  assert.deepEqual(await frame.boundingBox(),small);
  await page.keyboard.press('t');
  assert.deepEqual(await frame.boundingBox(),{x:0,y:0,width:1200,height:820});
  await card.locator('.player-close').click();
  assert.equal(await page.locator('body.focus-open,body.theatre-open').count(),0);
  assert.equal(loads,1);
});

test('Summaries theatre can pin and seek even with just one short summary',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekableMedia(90)}));
  await page.fill('#query','Photography lesson 3');
  const card = page.locator('.videos .video:only-child');
  await card.locator('.expand-video').click();
  await card.frameLocator('iframe').locator('video[data-ready]').waitFor();
  await card.locator('.theatre-video').click();
  await page.locator('.videos').evaluate(el=>el.scrollTop=el.scrollHeight);
  await page.locator('.video-height').waitFor();
  await checkExistingSeek(card.locator('iframe'),card.locator('.verdict a'),62);
  assert.equal((await card.locator('iframe').boundingBox()).height,Math.round(820*.38));
});

test('Summaries theatre keeps the tools below the pinned player for card clicks and full height for edge peeks',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesTheatreHeight')));
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:'<button>Play</button>'}));
  const grid = page.locator('.videos'), panel = page.locator('#video-panel');
  const playing = grid.locator('.video').first(), other = grid.locator('.video').nth(2);
  await playing.locator('.expand-video').click();
  const frame = playing.locator('iframe');
  await frame.waitFor();
  await page.keyboard.press('t');
  await page.mouse.move(1199,400);
  await panel.waitFor();
  assert.equal((await panel.boundingBox()).height,820);
  await page.mouse.move(600,400);
  await panel.waitFor({state:'hidden'});
  await other.locator('.open-chat').click();
  const check = async ()=>{
    const tools = await panel.boundingBox(), video = await frame.boundingBox();
    assert.equal(tools.y,video.y+video.height);
    assert.equal(tools.y+tools.height,820);
    assert.equal(video.width,1200);
    assert.ok(await frame.evaluate(el=>document.elementFromPoint(1120,100)===el));
  };
  await check();
  await panel.locator('.chat-entry textarea').fill('Keep this draft');
  // Keep the pointer over the panel when the keyboard moves to the grip.
  // Otherwise leaving the editor starts the intentional auto-hide timer.
  await panel.locator('.chat-entry textarea').hover();
  await page.locator('.video-height').press('ArrowDown');
  await check();
  await panel.locator('.chat-close').click();
  await page.mouse.move(1199,100);
  await panel.waitFor();
  assert.equal((await panel.boundingBox()).height,820);
  assert.equal(await panel.locator('.jump-summary strong').textContent(),await playing.locator('h2 a').textContent());
  await page.mouse.move(600,700);
  await panel.waitFor({state:'hidden'});
  await other.locator('.open-scratchpad').click();
  await check();
  await panel.locator('#chat-toggle').click();
  await check();
  assert.equal(await panel.locator('.chat-entry textarea').inputValue(),'Keep this draft');
  await grid.evaluate(el=>el.scrollTop=0);
  await page.waitForFunction(()=>document.querySelector('#video-panel').clientHeight===innerHeight);
});

test('Summaries expanded view peeks without moving the player or replacing persistent tools',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:'<button>Play</button>'}));
  const grid = page.locator('.videos'), panel = page.locator('#video-panel');
  const card = grid.locator('.video').first(), other = grid.locator('.video').nth(2);
  await card.locator('.expand-video').click();
  const frame = card.locator('iframe'), play = card.frameLocator('iframe').getByText('Play');
  await play.click();
  await play.evaluate(el=>el.textContent='Playing');
  const video = await frame.boundingBox();
  const scroll = await grid.evaluate(el=>el.scrollTop=320);
  const peek = async ()=>{
    await page.mouse.move(1199,200);
    await panel.waitFor();
    assert.deepEqual(await frame.boundingBox(),video);
    assert.equal((await panel.boundingBox()).height,820);
    assert.equal(await grid.evaluate(el=>el.scrollTop),scroll);
    assert.equal(await panel.locator('strong').first().textContent(),await card.locator('h2 a').textContent());
  };
  await peek();
  assert.ok(await frame.evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await page.mouse.move(500,200);
  await peek();
  const chat = panel.locator('.chat-entry textarea');
  await chat.click();
  await page.keyboard.type('Keep this draft');
  await page.mouse.move(500,200);
  await page.waitForTimeout(350);
  assert.ok(await chat.evaluate(el=>el.matches(':focus')));
  await page.mouse.click(500,200);
  await panel.waitFor({state:'hidden'});
  await peek();
  assert.equal(await chat.inputValue(),'Keep this draft');
  await panel.locator('#notes:not([readonly])').click();
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await other.locator('.open-chat').click();
  const split = await frame.boundingBox();
  assert.ok(split.width < video.width);
  assert.ok(await page.getByRole('button',{name:'Show video tools'}).isHidden());
  await page.mouse.move(split.width-1,200);
  await page.waitForTimeout(400);
  assert.equal(await panel.locator('strong').first().textContent(),await other.locator('h2 a').textContent());
  assert.deepEqual(await frame.boundingBox(),split);
  await panel.locator('.chat-close').click();
  await card.locator('.open-chat').click();
  assert.equal(await chat.inputValue(),'Keep this draft');
  assert.equal(await card.frameLocator('iframe').getByRole('button').textContent(),'Playing');
});

test('Summaries keeps a narrow peek temporary across theatre and opens a persistent panel on card click',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesShowTranscript')));
  await worker.evaluate(()=>chrome.storage.local.set({summariesShowTranscript:true}));
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:420,height:820});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:'<button>Play</button>'}));
  const card = page.locator('.video').first(), panel = page.locator('#video-panel');
  await card.locator('.expand-video').click();
  const frame = card.locator('iframe');
  await frame.waitFor();
  const video = await frame.boundingBox();
  await page.mouse.move(419,100);
  await panel.waitFor();
  assert.ok((await panel.boundingBox()).width<=420);
  assert.deepEqual(await frame.boundingBox(),video);
  await panel.locator('#transcript-toggle').click();
  assert.ok(await panel.locator('#transcript').isVisible());
  await card.locator('.video-media').press('t');
  await page.locator('body.theatre-open').waitFor();
  await page.keyboard.press('t');
  await page.locator('body.focus-open:not(.theatre-open)').waitFor();
  assert.ok(await panel.isHidden());
  assert.deepEqual(await frame.boundingBox(),video);
  await page.mouse.move(419,100);
  await panel.waitFor();
  await card.locator('.open-chat').press('Enter');
  assert.ok((await panel.boundingBox()).y >= video.height);
  await page.mouse.move(30,100);
  await page.waitForTimeout(400);
  assert.ok(await panel.locator('.chat-entry textarea').isVisible());
});

test('Summaries theatre peeks at the right edge and keeps typing inside the tools',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.waitForLoadState('networkidle');
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:`
    <button>Play video</button><video></video>
    <script>
      window.commands = [];
      window.addEventListener('message',event=>{
        if (event.data?.type === 'summary-pip') commands.push(event.data.action);
      });
    </script>`}));
  const card = page.locator('.video').first();
  const frame = card.frameLocator('iframe'), play = frame.getByText('Play video');
  const panel = page.locator('#video-panel'), chat = panel.locator('.chat-entry textarea'), pad = panel.locator('#notes');
  await card.locator('.expand-video').click();
  await play.click();
  await page.keyboard.press('t');
  await page.locator('body.theatre-open').waitFor();
  const full = {x:0,y:0,width:1200,height:820};
  const peek = async ()=>{
    await page.mouse.move(1199,400);
    await panel.waitFor();
    assert.deepEqual(await card.locator('iframe').boundingBox(),full);
    assert.ok(await panel.evaluate(el=>getComputedStyle(el).backdropFilter !== 'none'));
  };
  await peek();
  await page.mouse.move(600,400);
  await panel.waitFor({state:'hidden'});
  await peek();
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  assert.deepEqual(await card.locator('iframe').boundingBox(),full);
  await page.mouse.move(600,400);
  await peek();
  await chat.click();
  await page.keyboard.type('t omjl 12');
  await page.keyboard.press('Shift+>');
  assert.equal(await chat.inputValue(),'t omjl 12>');
  await page.mouse.move(500,400);
  await page.waitForTimeout(350);
  assert.ok(await chat.evaluate(el=>el.matches(':focus')));
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await peek();
  assert.equal(await chat.inputValue(),'t omjl 12>');
  // Clicking the reply area moves focus to the scrollable conversation.
  const replies = panel.getByRole('log',{name:'Conversation'});
  await replies.click({position:{x:32,y:12}});
  assert.ok(await replies.evaluate(el=>el === document.activeElement));
  await page.mouse.move(500,400);
  await panel.waitFor({state:'hidden'});
  await peek();
  assert.equal(await chat.inputValue(),'t omjl 12>');
  await panel.locator('#notes:not([readonly])').waitFor();
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'theatre-tools.png'),animations:'disabled'});
  await pad.click();
  await page.keyboard.type('m 0 t');
  await page.keyboard.press('Shift+<');
  await panel.getByText('Saved',{exact:true}).waitFor();
  assert.equal(await pad.inputValue(),'m 0 t<');
  assert.deepEqual(await play.evaluate(()=>window.commands),[]);
  await page.mouse.move(500,400);
  await page.waitForTimeout(350);
  assert.ok(await pad.evaluate(el=>el.matches(':focus')));
  await play.click();
  await panel.waitFor({state:'hidden'});
  assert.deepEqual(await card.locator('iframe').boundingBox(),full);
  await peek();
  assert.equal(await chat.inputValue(),'t omjl 12>');
  assert.equal(await pad.inputValue(),'m 0 t<');
  await chat.click();
  await play.click();
  await panel.waitFor({state:'hidden'});
  await peek();
  await panel.locator('.jump-summary').click();
  await panel.waitFor({state:'hidden'});
  await page.waitForFunction(()=>{
    const frame = document.querySelector('.focus-video iframe').getBoundingClientRect();
    const details = document.querySelector('.focus-video .card-details').getBoundingClientRect();
    return frame.height <= innerHeight/2 && Math.abs(frame.bottom-details.top)<1;
  });
  await page.keyboard.press('t');
  await page.locator('body.focus-open:not(.theatre-open)').waitFor();
  assert.ok(await panel.isHidden());
  await card.locator('.open-chat').click();
  assert.equal(await chat.inputValue(),'t omjl 12>');
});

test('Summaries theatre closes its peek on return to the player even if the frame misses the handoff',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:'<button>Play</button>'}));
  await page.locator('.video .expand-video').first().click();
  await page.locator('.focus-video iframe').waitFor();
  await page.keyboard.press('t');
  const panel = page.locator('#video-panel');
  await page.mouse.move(1199,310);
  await panel.waitFor();
  await panel.hover();
  // On a fast crossing the parent may see the pointer over the frame
  // without receiving a leave or a message from the loading player.
  await panel.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
  await page.evaluate(()=>{
    const panel = document.querySelector('#video-panel');
    panel.dispatchEvent(new PointerEvent('pointerenter',{pointerType:'mouse'}));
    document.querySelector('.focus-video iframe').dispatchEvent(new PointerEvent('pointerover',{
      clientX:300,clientY:300,pointerType:'mouse',bubbles:true
    }));
  });
  await panel.waitFor({state:'hidden'});
});

test('Summaries theatre slides the tools both ways and remembers their independent width',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesTheatreWidth')));
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:'<button>Play video</button>'}));
  await page.locator('.video .expand-video').first().click();
  const frame = page.locator('.focus-video iframe');
  await frame.waitFor();
  await page.keyboard.press('t');
  const panel = page.locator('#video-panel');
  const resize = panel.getByRole('separator',{name:'Resize theatre panel'});
  await panel.evaluate(el=>{
    window.slides = [];
    el.addEventListener('transitionrun',event=>{
      if (event.target!==el || event.propertyName!=='transform') return;
      const slide = {closing:el.hidden,offsets:[]};
      window.slides.push(slide);
      function sample() {
        const style = getComputedStyle(el);
        if (style.transform==='none' || style.display==='none') return;
        slide.offsets.push(new DOMMatrix(style.transform).m41);
        requestAnimationFrame(sample);
      }
      sample();
    });
  });
  await page.mouse.move(1199,310);
  await panel.waitFor();
  await panel.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
  const original = await panel.boundingBox(), grip = await resize.boundingBox();
  const x = grip.x+grip.width/2;
  await page.mouse.move(x,310);
  await page.mouse.down();
  await page.mouse.move(x-120,310,{steps:8});
  await page.mouse.up();
  const wider = await panel.boundingBox();
  assert.equal(wider.width,original.width+120);
  assert.equal(wider.x,original.x-120);
  assert.deepEqual(await frame.boundingBox(),{x:0,y:0,width:1200,height:820});
  await page.mouse.move(300,300);
  await panel.waitFor({state:'hidden'});
  const slides = await page.evaluate(()=>window.slides);
  assert.deepEqual(slides.map(s=>s.closing),[false,true]);
  assert.ok(slides[0].offsets[0]>slides[0].offsets.at(-1));
  assert.ok(slides[1].offsets[0]<slides[1].offsets.at(-1));
  assert.equal(await worker.evaluate(async()=> (await chrome.storage.local.get('summariesTheatreWidth')).summariesTheatreWidth),wider.width);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:420,height:820});
  await page.mouse.move(419,310);
  await panel.waitFor();
  assert.ok((await panel.boundingBox()).width<=420);
  await page.mouse.move(15,310);
  await panel.waitFor({state:'hidden'});
  await page.setViewportSize({width:1200,height:820});
  await page.mouse.move(1199,310);
  await panel.waitFor();
  assert.deepEqual(await panel.boundingBox(),wider);
  await resize.press('ArrowRight');
  assert.equal((await panel.boundingBox()).width,wider.width-20);
  await resize.press('Enter');
  assert.deepEqual(await panel.boundingBox(),original);
  await resize.press('ArrowLeft');
  assert.equal((await panel.boundingBox()).width,original.width+20);
  await resize.dblclick();
  assert.deepEqual(await panel.boundingBox(),original);
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.slides.length),2);
});

test('Summaries focuses one video with or without tools and keeps the same player and library position',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  await page.evaluate(()=>{
    window.resizeErrors = [];
    window.addEventListener('error',event=>{
      if (event.message.startsWith('ResizeObserver')) window.resizeErrors.push(event.message);
    });
  });
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['summariesToolsSplit','summariesColumns'])));
  let loads = 0;
  await page.route('https://www.youtube.com/embed/**',route=>{
    loads++;
    return route.fulfill({contentType:'text/html',body:'<button>Play video</button>'});
  });
  await chooseLayout(page,1);
  const card = page.locator('.videos .video').nth(4);
  const expand = card.locator('.expand-video'), panel = page.locator('#video-panel');
  const divider = page.getByRole('separator',{name:'Resize video and tools'});
  const media = card.locator('.video-media');
  await media.evaluate(el=>el.scrollIntoView({block:'center'}));
  const start = await page.evaluate(()=>scrollY);
  assert.ok(start>0);
  await expand.click();
  assert.equal(await page.locator('.videos .focus-video:visible').count(),1);
  assert.ok(await panel.isHidden());
  await page.frameLocator('.focus-video iframe').getByText('Play video').waitFor();
  assert.equal(loads,1);
  const initial = await media.boundingBox();
  assert.deepEqual([initial.x,initial.y,initial.width],[0,0,1200]);
  assert.ok(initial.height <= 820-200);
  const heightBar = page.getByRole('separator',{name:'Resize video height'});
  await heightBar.press('ArrowUp');
  assert.equal((await media.boundingBox()).height,initial.height-20);
  await heightBar.press('Enter');
  assert.equal((await media.boundingBox()).height,initial.height);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'video-expanded.png')});
  await card.locator('.open-chat').click();
  await page.fill('.chat-entry textarea','What should I look for?');
  const frame = card.locator('iframe');
  const check = async width=>{
    const video = await frame.boundingBox(), tools = await panel.boundingBox();
    assert.deepEqual([video.x,video.y,video.width,tools.x,tools.width],[0,0,width,width,1200-width]);
  };
  await check(840);
  const grip = await divider.boundingBox();
  await page.mouse.move(grip.x+grip.width/2,310);
  await page.mouse.down();
  await page.mouse.move(720,310,{steps:6});
  await page.mouse.up();
  await check(720);
  await divider.press('ArrowLeft');
  await check(708);
  assert.equal((await frame.boundingBox()).height,Math.round(708*9/16));
  await expand.click();
  assert.ok(await panel.isHidden());
  await card.locator('.open-chat').click();
  assert.equal(await page.inputValue('.chat-entry textarea'),'What should I look for?');
  await page.click('.chat-close');
  assert.ok(await panel.isHidden());
  assert.equal((await frame.boundingBox()).width,1200);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>scrollY),start);
  assert.equal(await page.locator('.videos .video:visible').count(),8);
  await card.locator('.open-scratchpad').click();
  await check(708);
  for (const tool of ['.open-scratchpad','.open-chat']) {
    if (tool === '.open-chat') await card.locator(tool).click();
    await card.locator(tool).click();
    assert.ok(await panel.isHidden());
    assert.equal((await frame.boundingBox()).width,1200);
    await card.locator(tool).click();
    await check(708);
  }
  await divider.dblclick();
  await check(840);
  await page.setViewportSize({width:390,height:750});
  assert.ok(await divider.isHidden());
  assert.equal((await frame.boundingBox()).width,390);
  assert.ok((await panel.boundingBox()).y >= (await frame.boundingBox()).height+120);
  await page.locator('.videos').evaluate(grid=>grid.scrollTop=grid.clientHeight);
  assert.equal((await frame.boundingBox()).y,0);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'browse-narrow.png'),animations:'disabled'});
  await page.click('.chat-close');
  assert.ok(await panel.isHidden());
  assert.ok(await page.locator('#query').isHidden());
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#query').isVisible());
  assert.deepEqual(await page.evaluate(()=>window.resizeErrors),[]);
  assert.equal(loads,1);
});

test('Summaries opens another card’s tools without replacing the pinned player or losing the reading position',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:'<button id="play">Play</button>'}));
  const grid = page.locator('.videos'), panel = page.locator('#video-panel');
  const playing = grid.locator('.video').first(), other = grid.locator('.video').nth(5);
  await playing.locator('.expand-video').click();
  const play = playing.frameLocator('iframe').locator('#play');
  await play.evaluate(el=>el.textContent='Still playing');
  const chat = other.locator('.open-chat'), notes = other.locator('.open-scratchpad');
  await chat.evaluate(el=>el.scrollIntoView({block:'center'}));
  await chat.click();
  const check = async ()=>{
    assert.ok(await playing.evaluate(el=>el.classList.contains('focus-video')));
    assert.equal((await playing.locator('iframe').boundingBox()).y,0);
    assert.equal(await play.innerText(),'Still playing');
    assert.equal(await panel.locator('strong').first().textContent(),await other.locator('h2 a').textContent());
    const button = await chat.boundingBox(), feed = await grid.boundingBox();
    assert.ok(button.y>=feed.y && button.y+button.height<=feed.y+feed.height);
  };
  await check();
  await panel.locator('.chat-entry textarea').fill('Question about lesson six');
  await notes.click();
  await panel.locator('#notes:not([readonly])').fill('Notes on lesson six');
  await panel.getByText('Saved',{exact:true}).waitFor();
  await check();
  await notes.click();
  assert.ok(await panel.isHidden());
  await notes.click();
  await check();
  await grid.evaluate(el=>el.scrollTop=0);
  await playing.locator('.open-scratchpad').click();
  assert.equal(await panel.locator('#notes:not([readonly])').inputValue(),'');
  await chat.click();
  await check();
  assert.equal(await panel.locator('.chat-entry textarea').inputValue(),'Question about lesson six');
  await notes.click();
  assert.equal(await panel.locator('#notes:not([readonly])').inputValue(),'Notes on lesson six');
  await grid.evaluate(el=>el.scrollTop=0);
  await panel.locator('.jump-summary').click();
  await page.waitForFunction(()=>Math.abs(document.querySelector('.video:nth-child(6)').getBoundingClientRect().top -
    document.querySelector('.videos').getBoundingClientRect().top)<1);
  await other.locator('.archive').click();
  await panel.waitFor({state:'hidden'});
  assert.equal(await play.innerText(),'Still playing');
  assert.equal((await playing.locator('iframe').boundingBox()).y,0);
});

test('Summaries keeps the player and notes pinned while browsing and deleting across batches',async t=>{
  const {page} = await reviewFixture(t,{review:false,extra:5});
  await page.emulateMedia({colorScheme:'dark'});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:'<button>Play</button>'}));
  const first = page.locator('.videos .video').first();
  await first.locator('.open-scratchpad').click();
  await page.locator('#notes:not([readonly])').waitFor();
  await page.fill('#notes','Stay here');
  await page.locator('#pad-status').getByText('Saved',{exact:true}).waitFor();
  const grid = page.locator('.videos');
  await grid.evaluate(el=>el.scrollTop=el.querySelector('.focus-video').offsetHeight+18);
  const second = grid.locator('.video').nth(1);
  async function checkLayout(card,wide) {
    const box = selector=>card.locator(selector).boundingBox();
    const thumb = await box('.video-media'), title = await box('h2');
    const decision = await box('.decision'), body = await box('.summary-text');
    assert.ok(title.y >= thumb.y+thumb.height && title.x < thumb.x+thumb.width);
    assert.ok(body.y >= decision.y+decision.height && Math.abs(body.x-decision.x)<1);
    if (wide) {
      assert.ok(decision.x >= thumb.x+thumb.width && decision.y < thumb.y+35);
      assert.ok((await box('.context-row')).x < decision.x);
    } else assert.ok(decision.y > title.y+title.height);
    assert.ok(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  }
  await checkLayout(second,true);
  if (process.env.MVS_TEST_OUTPUT) {
    await page.mouse.move(0,0);
    await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'browse-videos.png'),animations:'disabled'});
  }
  assert.ok((await second.locator('h2').boundingBox()).y >= (await first.locator('.video-media').boundingBox()).height);
  const divider = page.getByRole('separator',{name:'Resize video and tools'});
  const grip = await divider.boundingBox();
  await page.mouse.move(grip.x+grip.width/2,200);
  await page.mouse.down();
  await page.mouse.move(560,200,{steps:4});
  await checkLayout(second,false);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await checkLayout(second,true);
  await first.locator('.thumbnail-link').click();
  const frame = first.locator('iframe');
  await page.frameLocator('iframe').getByText('Play').waitFor();
  const position = await frame.boundingBox();
  await page.frameLocator('iframe').getByText('Play').evaluate(el=>el.textContent='Still playing');
  const heightBar = page.getByRole('separator',{name:'Resize video height'});
  const handle = await heightBar.boundingBox();
  const before = await grid.boundingBox();
  const x = handle.x+handle.width/2;
  await page.mouse.move(x,position.height);
  await page.mouse.down();
  await page.mouse.move(x,position.height-100,{steps:6});
  await page.mouse.up();
  assert.equal((await frame.boundingBox()).height,position.height-100);
  assert.equal((await grid.boundingBox()).height,before.height+100);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'browse-resized.png'),animations:'disabled'});
  await heightBar.dblclick();
  assert.deepEqual(await frame.boundingBox(),position);
  await grid.evaluate(el=>el.scrollTop=el.scrollHeight);
  const last = grid.locator('.video').filter({hasText:'Photography lesson 13'});
  await last.waitFor();
  await checkLayout(last,true);
  await last.locator('.trash').click();
  await page.click('#confirm [value=delete]');
  await last.waitFor({state:'detached'});
  assert.deepEqual(await frame.boundingBox(),position);
  assert.equal(position.y,0);
  await page.frameLocator('iframe').getByText('Still playing').waitFor();
  assert.equal(await page.inputValue('#notes'),'Stay here');
  assert.ok(await grid.evaluate(el=>el.scrollTop>0));
  await page.click('.jump-summary');
  await page.waitForFunction(()=>document.querySelector('.videos').scrollTop===0);
  assert.equal(await page.inputValue('#notes'),'Stay here');
  await page.click('.chat-close');
  assert.ok(await first.evaluate(el=>el.classList.contains('focus-video')));
  await first.locator('.expand-video').click();
  assert.equal(await grid.locator('.video').count(),12);
  assert.equal(await grid.locator('.video-copy .decision').count(),0);
  await page.frameLocator('iframe').getByText('Still playing').waitFor();
});

test('Summaries follows individual transcript cues until a manual scroll and resumes on request',async t=>{
  const {page,worker,ids,card,video} = await queueFixture(t,{autoplay:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesShowTranscript')));
  await worker.evaluate(async id=>{
    const transcript = {content:'',cues:[]};
    for (let i=0;i<20;i++) {
      transcript.cues.push([transcript.content.length,i]);
      transcript.content += 'Passage '+i+'. A photographer waits by the river to catch the last of the light. ';
    }
    await MVSLuna.storage(indexedDB).chat(id,id,{transcript});
    await chrome.storage.local.set({summariesShowTranscript:true});
  },ids[0]);
  await card(0).locator('.thumbnail-link').click();
  await video(0).evaluate(v=>v.currentTime=2);
  await card(0).locator('.open-scratchpad').click();
  await page.click('#transcript-toggle');
  const transcript = page.locator('#transcript'), follow = page.locator('#follow-playback');
  const active = n=>transcript.locator('[aria-current=time]').filter({hasText:'Passage '+n+'.'});
  await active(2).waitFor();
  assert.equal(await active(2).evaluate(el=>el.firstChild.data),'Passage ');
  assert.ok(!/\d+:\d\d/.test(await transcript.innerText()));
  await video(0).evaluate(v=>v.currentTime=2.5);
  await page.waitForFunction(()=>document.querySelector('#transcript [aria-current=time]')?.firstChild.data.includes('photographer'));
  assert.deepEqual(await active(2).evaluate(el=>{
    const color=node=>getComputedStyle(node).color;
    const links=el.closest('section').querySelectorAll('a');
    return [color(links[0])===color(el),color(el)!==color(el.lastChild),color(el.lastChild)===color(links[17])];
  }),[true,true,true]);
  // The real media clock should also advance the reader between manual seeks.
  await video(0).evaluate(v=>{ v.playbackRate=1.5; return v.play(); });
  await active(4).waitFor();
  await video(0).evaluate(v=>{ v.pause(); v.currentTime=17; });
  await active(17).waitFor();
  const top = ()=>transcript.evaluate(el=>el.scrollTop);
  assert.ok(await top()>0);
  assert.ok(await follow.isHidden());
  assert.equal(await transcript.locator('[aria-current]').count(),1);
  await transcript.press('Home');
  await follow.waitFor();
  // Follow appears on the first scroll event. Finish the Home scroll before
  // checking that a new cue leaves the reader at the top.
  await page.waitForFunction(()=>document.querySelector('#transcript').scrollTop===0);
  await video(0).evaluate(v=>v.currentTime=19);
  await active(19).waitFor();
  assert.equal(await top(),0);
  if (process.env.MVS_TEST_OUTPUT) await page.locator('#video-panel').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'follow.png')});
  await follow.click();
  assert.ok(await top()>0);
  assert.ok(await follow.isHidden());
  await video(0).evaluate(v=>v.currentTime=0);
  await active(0).waitFor();
  assert.equal(await top(),0);
  assert.ok(await video(0).evaluate(v=>v.paused));
  // Reading ahead during an ad must not snap the transcript back when playback returns.
  await video(0).evaluate(v=>v.parentElement.classList.add('ad-showing'));
  await active(0).waitFor({state:'detached'});
  await transcript.press('End');
  await page.waitForFunction(()=>document.querySelector('#transcript').scrollTop>0);
  assert.ok(await follow.isHidden());
  await video(0).evaluate(v=>v.parentElement.classList.remove('ad-showing'));
  await active(0).waitFor();
  await follow.waitFor();
  assert.ok(await top()>0);
  await page.click('#transcript-toggle');
  assert.equal(await transcript.locator('[aria-current]').count(),0);
  assert.ok(await follow.isHidden());
});

test('Summaries follows seeks across offscreen transcript groups without mistaking layout shifts for manual scrolling',async t=>{
  const {page,worker,ids,card,video} = await queueFixture(t);
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesShowTranscript')));
  await worker.evaluate(async id=>{
    const transcript = {content:'',cues:[]};
    // Compress a long transcript into the fixture's 20 seconds, including tied timestamps.
    for (let i=0;i<2000;i++) {
      transcript.cues.push([transcript.content.length,Math.floor(i/100)]);
      transcript.content += 'Line '+i+'. A short caption with a few words. ';
    }
    await MVSLuna.storage(indexedDB).chat(id,id,{transcript});
    await chrome.storage.local.set({summariesShowTranscript:true});
  },ids[0]);
  await card(0).locator('.thumbnail-link').click();
  await video(0).waitFor();
  await card(0).locator('.open-scratchpad').click();
  await page.click('#transcript-toggle');
  for (const seconds of [0,17,5,19,0]) {
    await video(0).evaluate((v,t)=>v.currentTime=t,seconds);
    await page.waitForFunction(line=>{
      const box = document.querySelector('#transcript');
      const cue = box.querySelector('[aria-current=time]');
      if (!cue?.textContent.startsWith('Line '+line+'.')) return false;
      const rect = cue.getBoundingClientRect(), bounds = box.getBoundingClientRect();
      return rect.top >= bounds.top && rect.bottom <= bounds.bottom;
    },seconds*100+99);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.ok(await page.locator('#follow-playback').isHidden());
  }
  await page.click('#transcript-toggle');
  assert.equal(await page.locator('#transcript').innerText(),'');
});

test('Summaries shows saved transcripts on demand in the library, sidebar and Review',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  const key = await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const [i,transcript] of [
      {content:'Opening. The first example. A new perspective.',cues:[[0,0],[9,5],[28,25]]},
      {content:'A transcript without timestamps.'}
    ].entries()) await db.chat(ids[i],ids[i],{transcript});
    const key = 'lunaPanel:'+(await chrome.windows.getCurrent()).id;
    await chrome.storage.session.set({[key]:{videoUrl:'https://www.youtube.com/watch?v='+ids[0],selection:'transcript'}});
    return key;
  },ids);
  t.after(()=>worker.evaluate(async key=>{
    await chrome.storage.local.remove('summariesShowTranscript');
    await chrome.storage.session.remove([key,key+':seen']);
  },key));
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekableMedia(90)}));
  const sidebar = await context.newPage();
  await sidebar.goto(new URL('summary-sidebar.html',worker.url()).href);
  await sidebar.locator('#toggle').waitFor();
  await page.bringToFront();
  await page.locator('.video').first().locator('.open-scratchpad').click();
  assert.ok(await page.locator('#transcript-toggle').isHidden());
  assert.ok(await sidebar.locator('#transcript-toggle').isHidden());
  const settings = await context.newPage();
  await settings.goto(new URL('options.html#show-transcript',worker.url()).href);
  const toggle = settings.locator('#show-transcript');
  assert.equal(await toggle.isChecked(),false);
  await toggle.check();
  await sidebar.click('#transcript-toggle');
  await sidebar.locator('#transcript a').last().waitFor();
  assert.deepEqual(await sidebar.locator('#transcript a').allTextContents(),['Opening.','The first example.','A new perspective.']);
  await page.bringToFront();
  await page.click('#chat-toggle');
  await page.click('#transcript-toggle');
  await page.locator('#transcript a').last().waitFor();
  assert.deepEqual(await page.locator('#transcript p').allInnerTexts(),['Opening.','The first example.','A new perspective.']);
  assert.ok(await page.locator('#video-chat').isVisible() && await page.locator('#notes').isVisible());
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'transcript.png'),animations:'disabled'});
  await page.locator('#transcript a').last().click();
  await page.locator('.focus-video iframe[src*="start=25"]').waitFor();
  await checkExistingSeek(page.locator('.focus-video iframe'),page.locator('#transcript a').first(),0);
  await page.click('.chat-close');
  await page.keyboard.press('Escape');
  await page.click('#review');
  await page.click('#review-body #transcript-toggle');
  await page.locator('#transcript a').last().click();
  await page.locator('#review-body iframe[src*="start=25"]').waitFor();
  await checkExistingSeek(page.locator('#review-body iframe'),page.locator('#transcript a').first(),0);
  await page.locator('#review-body #transcript [aria-current=time]').filter({hasText:'Opening.'}).waitFor();
  await page.click('#review-next');
  await page.click('#transcript-toggle');
  await page.locator('#transcript').getByText('A transcript without timestamps.').waitFor();
  assert.equal(await page.locator('#transcript a').count(),0);
  await page.click('#review-next');
  await page.click('#transcript-toggle');
  await page.locator('#transcript').getByText('No transcript saved for this video.').waitFor();
  await settings.uncheck('#show-transcript');
  for (const view of [page,sidebar]) {
    await view.locator('#transcript-toggle').waitFor({state:'hidden'});
    assert.equal(await view.locator('#transcript').textContent(),'');
  }
});

test('Summaries shares resizable chat and Scratchpad across the library, sidebar and Review',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  const panel = await context.newPage();
  const session = await worker.evaluate(async id=>{
    const key = 'lunaPanel:'+(await chrome.windows.getCurrent()).id;
    await chrome.storage.session.set({[key]:{videoUrl:'https://www.youtube.com/watch?v='+id,selection:'tool-test'}});
    return key;
  },ids[1]);
  t.after(()=>worker.evaluate(key=>chrome.storage.session.remove([key,key+':seen']),session));
  await panel.setViewportSize({width:360,height:780});
  await panel.goto(new URL('summary-sidebar.html',worker.url()).href);
  await panel.click('#chat-toggle');
  await panel.click('#toggle');
  const shot = async (view,name)=>{
    if (process.env.MVS_TEST_OUTPUT) await view.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,name+'.png'),animations:'disabled'});
  };
  async function checkSplit(view) {
    await view.locator('.chat-starters').waitFor();
    await view.evaluate(()=>Promise.allSettled(document.getAnimations().map(a=>a.finished)));
    const bar = view.getByRole('separator',{name:'Resize Scratchpad'});
    const chat = view.locator('#video-chat'), notes = view.locator('#notes');
    const grip = await bar.boundingBox(), height = async el=>(await el.boundingBox()).height;
    const before = await height(notes), conversation = await height(chat);
    assert.ok(grip.y>(await chat.boundingBox()).y && grip.y<(await notes.boundingBox()).y);
    await view.mouse.move(grip.x+grip.width/2,grip.y+6);
    await view.mouse.down();
    await view.mouse.move(grip.x+grip.width/2,grip.y-24,{steps:5});
    await view.mouse.up();
    assert.equal(await height(notes),before+30);
    assert.equal(await height(chat),conversation-30);
    await bar.press('ArrowDown');
    assert.equal(await height(notes),before+10);
    await bar.press('Enter');
    assert.equal(await height(notes),before);
  }
  await checkSplit(panel);
  await page.bringToFront();
  await page.emulateMedia({colorScheme:'dark'});
  const card = page.locator('.video').nth(1);
  await card.locator('.open-scratchpad').click();
  await page.locator('#video-panel #notes:focus:not([readonly])').waitFor();
  assert.ok(await page.locator('#video-chat').isHidden());
  await page.fill('#notes','A note from the library');
  await panel.waitForFunction(()=>document.querySelector('#notes').value==='A note from the library');
  await page.click('#chat-toggle');
  await page.fill('.chat-entry textarea','How would I practise this?');
  await checkSplit(page);
  await shot(page,'tools-library');
  await page.click('#chat-toggle');
  assert.equal(await page.inputValue('#notes'),'A note from the library');
  await page.click('#chat-toggle');
  assert.equal(await page.inputValue('.chat-entry textarea'),'How would I practise this?');
  await panel.fill('#notes','A note from the sidebar');
  await page.waitForFunction(()=>document.querySelector('#notes').value==='A note from the sidebar');
  await shot(panel,'tools-sidebar');
  await page.click('.chat-close');
  await page.keyboard.press('Escape');
  await page.click('#review');
  await page.click('#review-next');
  await page.click('#reviewer #chat-toggle');
  await page.click('#reviewer #toggle');
  await page.locator('#reviewer #notes:not([readonly])').waitFor();
  assert.equal(await page.inputValue('#notes'),'A note from the sidebar');
  await checkSplit(page);
  const summary = page.locator('.review-summary');
  const h = (await summary.boundingBox()).height;
  await page.getByRole('separator',{name:'Resize chat'}).press('ArrowDown');
  assert.equal((await summary.boundingBox()).height,h+20);
  await summary.press('PageDown');
  assert.ok(await summary.evaluate(el=>el.scrollTop>0));
  await page.fill('#notes','A note from Review');
  await page.locator('#pad-status').getByText('Saved',{exact:true}).waitFor();
  await shot(page,'tools-review');
  await page.setViewportSize({width:320,height:568});
  await page.waitForFunction(()=>document.querySelector('#video-tools').classList.contains('compact-tools'));
  await shot(page,'tools-narrow');
  assert.ok(await page.locator('#reviewer').evaluate(dialog=>['#notes','#chat-toggle','.chat-form','#review-keep'].every(selector=>{
    const rect = dialog.querySelector(selector).getBoundingClientRect();
    return rect.top>=0 && rect.bottom<=innerHeight && rect.left>=0 && rect.right<=innerWidth;
  })));
  await page.click('#review-back');
  await page.click('#toggle');
  await page.locator('#notes:not([readonly])').waitFor();
  assert.equal(await page.inputValue('#notes'),'');
  await page.click('#review-close');
  await card.locator('.open-scratchpad').click();
  await page.waitForFunction(()=>document.querySelector('#notes').value==='A note from Review');
  await page.click('#toggle');
  await page.locator('#video-panel').waitFor({state:'hidden'});
});

test('Summaries sorts across batches, puts missing dates and runtimes last, and passes the order to Review',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false,extra:6});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesSort')));
  await worker.evaluate(async ids=>{
    const db=MVSLuna.storage(indexedDB);
    for (const [i,fields] of [[0,{publishedAt:''}],[2,{publishedAt:'2026-12-01',duration:1900,windowDays:30}],
      [4,{watching:true}],[6,{watching:true,lastPlayedAt:100}],[8,{watching:true,lastPlayedAt:100}],
      [12,{publishedAt:'2017-02-11',duration:100,windowDays:7,watching:true}],[13,{watching:true,lastPlayedAt:200}]])
      await db(ids[i],old=>({...old,...fields,...(fields.watching ? {resumeSeconds:10,resumeDuration:100} : {})}));
  },ids);
  await page.reload();
  const top = () => page.locator('.video h2 a').first().getAttribute('href');
  assert.ok(await page.locator('#sort').isVisible());
  const sort = value=>page.selectOption('#sort',value);
  const hasDot = () => page.locator('.sort-control').evaluate(el=>getComputedStyle(el,'::after').content!=='none');
  const id = i=>'https://www.youtube.com/watch?v='+ids[i];
  assert.equal(await top(),id(0));
  assert.equal(await hasDot(),false);
  for (const [order,i] of [['saved-old',13],['published-new',2],['published-old',12],['expiry',12],
    ['longest',2],['shortest',12]]) {
    await sort(order);
    assert.equal(await top(),id(i),order);
    assert.equal(await hasDot(),true,order);
    if (order.startsWith('published') || order==='longest' || order==='shortest') {
      await scrollForMore(page,14);
      assert.equal(await page.locator('.video h2 a').last().getAttribute('href'),id(0));
    }
  }
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#sort').value==='shortest');
  assert.equal(await top(),id(12));
  assert.equal(await hasDot(),true);
  await page.click('#review');
  assert.equal(await page.locator('.review-title').getAttribute('href'),id(12));
  await page.keyboard.press('Escape');
  const links = ()=>page.locator('.video h2 a').evaluateAll(els=>els.map(el=>el.href));
  await sort('in-progress');
  assert.deepEqual(await links(),[13,6,8,4,12,0,1,2,3,5,7,9].map(id));
  await scrollForMore(page,14);
  assert.deepEqual((await links()).slice(12),[id(10),id(11)]);
  await page.click('#review');
  assert.equal(await page.locator('.review-title').getAttribute('href'),id(13));
  await page.keyboard.press('Escape');
  await sort('random');
  const first = await links();
  await scrollForMore(page,14);
  const shuffled = await links();
  assert.deepEqual(shuffled.slice(0,12),first);
  assert.deepEqual([...shuffled].sort(),ids.map((_,i)=>id(i)).sort());
  assert.notDeepEqual(shuffled,ids.map((_,i)=>id(i)));
  await page.fill('#query','Photography');
  assert.deepEqual(await links(),shuffled.filter(link=>link!==id(1)).slice(0,12));
  await page.fill('#query','');
  assert.deepEqual(await links(),first);
  await page.click('#review');
  assert.equal(await page.locator('.review-title').getAttribute('href'),first[0]);
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#sort').value==='random');
  await sort('saved-new');
  assert.equal(await hasDot(),false);
});

test('Summaries picks timed groups from all filtered results on demand and opens the matching players',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false,extra:7});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['pickSpeed','pickExtra','watchTimerDefaultMinutes'])));
  await worker.evaluate(async ids=>{
    const db=MVSLuna.storage(indexedDB);
    for (const [i,fields] of [[2,{archived:true}],[3,{readInstead:true}],[4,{topic:'science'}],[5,{duration:2401}]])
      await db(ids[i],old=>({...old,...fields}));
    await db(ids[6],old=>({...old,insights:{...old.insights,promotion:{kind:'sponsor_led',reason:'A camera sponsor shapes the whole lesson.',times:[0,400]}}}));
    await chrome.storage.local.set({watchTimerDefaultMinutes:20});
  },ids);
  await page.reload();
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:'<button>Play video</button>'}));
  await page.evaluate(()=>{
    window.requests = [];
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (msg,...args)=>{
      if (msg.type!=='luna-picks') return original(msg,...args);
      requests.push(msg);
      return new Promise(resolve=>{window.respond = resolve;});
    };
  });
  await page.waitForSelector('#category option[value=culture]',{state:'attached'});
  await page.selectOption('#category','culture');
  await libraryPanel(page,'picks');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'pick-intent');
  await page.waitForFunction(()=>document.querySelector('#pick-minutes').value==='20');
  assert.equal(await page.inputValue('#pick-speed'),'2');
  assert.equal(await page.inputValue('#pick-extra'),'10');
  const submit = page.locator('#pick-form button');
  await page.fill('#pick-intent','A calm walk with a camera');
  await page.fill('#pick-minutes','1');
  await page.selectOption('#pick-extra','0');
  assert.ok(await submit.isDisabled());
  assert.match(await page.innerText('#pick-hint'),/6:18/);
  await page.fill('#pick-minutes','10');
  await page.selectOption('#pick-speed','1');
  assert.ok(await submit.isDisabled());
  await page.selectOption('#pick-speed','2');
  assert.match(await page.innerText('#pick-hint'),/10 videos each fit within 10 min at 2×/);
  await page.selectOption('#pick-extra','5');
  assert.equal(await page.innerText('#pick-hint'),'10 videos each fit within 15 min at 2× including extra time.');
  assert.equal(await page.evaluate(()=>requests.length),0);
  await submit.click();
  assert.ok(await submit.isDisabled());
  const [request] = await page.evaluate(()=>requests);
  assert.deepEqual(request.sources.map(s=>s.id),ids.filter((id,i)=>i===1 || i>=6));
  assert.deepEqual([request.minutes,request.speed,request.extra],[10,2,5]);
  await page.evaluate(ids=>respond({picks:[
    {ids:[ids[6]],reason:'Follow the soft light around the city.'},
    {ids:[ids[14],ids[1]],reason:'Start with light, then see how reflections can change your composition.'}
  ]}),ids);
  const options = page.locator('.pick-option');
  await options.nth(1).waitFor();
  assert.match(await options.first().innerText(),/6:18 at 2×/);
  assert.match(await options.nth(1).innerText(),/12:36 at 2×/);
  assert.equal(await page.innerText('.overrun'),'2:36 over');
  assert.match(await options.nth(1).innerText(),/2 videos/);
  assert.match(await options.first().locator('li small').innerText(),/Likely sponsor-led.*12:36 at 1×/);
  for (const width of [1200,760,390,320]) {
    await page.setViewportSize({width,height:820});
    assert.ok(await page.locator('#picks').evaluate(p=>p.scrollWidth<=p.clientWidth && document.documentElement.scrollWidth<=innerWidth));
    if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'picks-'+width+'.png')});
  }
  await page.setViewportSize({width:1200,height:820});
  const expand = page.locator('.video:has(.pick-navigation) .expand-video');
  const back = page.getByRole('button',{name:'↑ Back to suggestions'});
  const checkNavigation = async () => {
    const row = await page.locator('.focus-video .pick-navigation').boundingBox();
    const copy = await page.locator('.focus-video .video-copy').boundingBox();
    assert.deepEqual([row.x,row.width],[copy.x,copy.width]);
    assert.equal((await back.boundingBox()).x,(await page.locator('.focus-video .summary-text').boundingBox()).x);
  };
  await options.nth(1).locator('button').first().click();
  await page.locator('iframe[src*="'+ids[14]+'"]').waitFor();
  assert.equal(await page.locator('.video').count(),13);
  await expand.click();
  await checkNavigation();
  await expand.click();
  await back.click();
  assert.ok(await options.nth(1).locator('li').first().locator('button:focus').count());
  await page.getByRole('button',{name:'Next video →'}).click();
  await page.locator('iframe[src*="'+ids[1]+'"]').waitFor();
  await expand.click();
  await checkNavigation();
  await page.setViewportSize({width:390,height:820});
  await checkNavigation();
  await back.click();
  assert.ok(await options.nth(1).locator('li').last().locator('button:focus').count());
  await page.setViewportSize({width:1200,height:820});
  await page.fill('#pick-intent','Something light');
  assert.equal(await options.count(),0);
  await submit.click();
  await page.fill('#query','lesson 7');
  await page.evaluate(ids=>respond({picks:[{ids:[ids[1]],reason:'Stale result'}]}),ids);
  await page.locator('#pick-form button:enabled').waitFor();
  assert.equal(await options.count(),0,'a late response cannot cross filters');
  await submit.click();
  await page.evaluate(()=>respond({error:'access'}));
  await page.locator('#pick-results .failed').waitFor();
  assert.match(await page.innerText('#pick-results'),/Sol/);
  await submit.click();
  await page.evaluate(()=>respond({picks:[]}));
  await page.getByText(/No close matches/).waitFor();
  assert.equal(await page.evaluate(()=>requests.length),4);
  assert.equal(await page.innerText('#viewing-timer'),'20:00');
  await page.selectOption('#pick-speed','1.5');
  await page.reload();
  await libraryPanel(page,'picks');
  await page.waitForFunction(()=>document.querySelector('#pick-speed').value==='1.5');
  assert.equal(await page.inputValue('#pick-extra'),'5');
  assert.equal(await page.inputValue('#pick-minutes'),'20');
  assert.equal(await page.inputValue('#pick-intent'),'');
  assert.equal(await options.count(),0);
  assert.ok(await submit.isDisabled());
});

test('What to watch counts all matching runtimes before shortlisting and follows filters live',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false,extra:20});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['pickSpeed','pickExtra'])));
  await page.locator('.video').first().waitFor();
  await libraryPanel(page,'picks');
  await page.fill('#pick-minutes','15');
  await page.selectOption('#pick-extra','0');
  await page.selectOption('#pick-speed','1');
  assert.match(await page.innerText('#pick-hint'),/^27 videos each fit within 15 min at 1×\. Suggestions consider up to 24/);
  await page.fill('#query','Photography lesson 19');
  assert.equal(await page.innerText('#pick-hint'),'1 video fits within 15 min at 1×.');
  await page.fill('#pick-minutes','9');
  assert.match(await page.innerText('#pick-hint'),/12:36/);
  await page.selectOption('#pick-extra','5');
  assert.match(await page.innerText('#pick-hint'),/1 video fits within 14 min/);
});

test('Summaries drag stays under the handle, opens a gap and cancels without saving',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesToolbar')));
  await page.emulateMedia({colorScheme:'dark'});
  await page.click('#view-toggle');
  const list = page.locator('#toolbar-order');
  const row = list.locator('[data-key=status]'), handle = row.locator('.move-action');
  const next = list.locator('[data-key=category]');
  const start = await handle.boundingBox(), before = await row.boundingBox();
  const x = start.x+9, y = start.y+10;
  async function drag() {
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+7,y+before.height*2,{steps:6});
    const lifted = await row.boundingBox();
    assert.ok(Math.abs(lifted.x-before.x)<1 && Math.abs(lifted.y-before.y-2*before.height)<1,
      'the grabbed row should track the pointer vertically without drifting sideways');
    await page.waitForFunction(top=>Math.abs(document.querySelector('#toolbar-order [data-key=category]').getBoundingClientRect().top-top)<1,before.y);
  }
  await drag();
  if (process.env.MVS_TEST_OUTPUT) await page.locator('#themes').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'drag.png')});
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.ok(await list.isVisible());
  assert.deepEqual(await row.boundingBox(),before);
  assert.ok((await next.boundingBox()).y>before.y);
  await drag();
  await page.mouse.move(before.x-24,y+before.height*2);
  await page.mouse.up();
  assert.deepEqual(await row.boundingBox(),before);
  assert.equal(await worker.evaluate(async()=> (await chrome.storage.local.get('summariesToolbar')).summariesToolbar),undefined);
  await page.emulateMedia({reducedMotion:'reduce'});
  await drag();
  assert.ok(await list.evaluate(el=>!el.getAnimations({subtree:true}).length));
  await page.mouse.up();
  await list.locator('[data-key=status]:nth-child(3)').waitFor();
  await page.waitForFunction(async()=> (await chrome.storage.local.get('summariesToolbar')).summariesToolbar?.order[2]==='status');
  await page.reload();
  await page.setViewportSize({width:390,height:460});
  await page.click('#view-toggle');
  await list.locator('[data-key=status]:nth-child(3)').waitFor();
  const menu = await page.locator('#themes').boundingBox(), grip = await handle.boundingBox();
  await page.mouse.move(grip.x+12,grip.y+16);
  await page.mouse.down();
  await page.mouse.move(grip.x+12,menu.y+menu.height-14,{steps:4});
  await page.waitForFunction(()=>document.querySelector('#toolbar-order').getBoundingClientRect().bottom <=
    document.querySelector('#themes').getBoundingClientRect().bottom);
  await page.mouse.up();
  await list.locator('[data-key=status]:last-child').waitFor();
});

test('Promotional context precedes the watch verdict on cards and in Review and links to real captions',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await worker.evaluate(async id=>{
    const db = MVSLuna.storage(indexedDB);
    await db(id,old=>({...old,insights:{...old.insights,promotion:{
      kind:'sales_pitch',reason:'The tutorial leads to a paid <course> and omits the last step.',times:[0,315]}}}));
  },ids[0]);
  await page.reload();
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:'<button>Play video</button>'}));
  const first = page.locator('.video').first();
  await first.locator('.promotion').waitFor();
  assert.equal(await page.locator('.video .promotion').count(),1);
  assert.deepEqual(await first.locator('.decision strong').allTextContents(),['Likely sales pitch','Watch highlights']);
  assert.match(await first.locator('.promotion').innerText(),/paid <course>/);
  assert.deepEqual(await first.locator('.promotion a').allTextContents(),[' 0:00',' 5:15']);
  await first.locator('.promotion a').last().click();
  await first.locator('iframe[src*="start=315"]').waitFor();
  await page.click('.player-close');
  await page.click('#review');
  await page.setViewportSize({width:320,height:690});
  const warning = page.locator('#reviewer .promotion');
  assert.equal(await warning.locator('strong').innerText(),'Likely sales pitch');
  assert.ok(await warning.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.click('#review-next');
  assert.equal(await warning.count(),0);
});

test('Review ignores grid filters, includes hidden and watched summaries and leaves out Archive',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  const music = await hiddenList(t,worker,'Music');
  await worker.evaluate(async ({ids,music})=>{
    const db = MVSLuna.storage(indexedDB);
    await db(ids[0],row=>({...row,watched:true,lists:[music]}));
    await db(ids[1],row=>({...row,archived:true}));
    await db(ids[2],row=>({...row,status:'saved',summary:''}));
    await db(ids[3],row=>({...row,status:'generating'}));
  },{ids,music});
  await page.reload();
  await page.locator('.video').first().waitFor();
  await chooseStatus(page,'archive');
  await page.fill('#query','no matches');
  assert.equal(await page.innerText('#total'),'0 of 8');
  assert.equal(await page.textContent('#review'),'Review 5 videos');
  await page.click('#review');
  assert.equal(await page.innerText('#review-heading'),'Review · 1 of 4');
  assert.equal(await page.innerText('#review-range option[value=today]'),'Today (1)');
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#query'),'no matches');
  assert.ok(await page.locator('#archive-filter').isVisible());
  await page.click('#review');
  await page.selectOption('#review-range','today');
  await page.getByRole('button',{name:'Review watched'}).click();
  assert.equal(await page.innerText('.review-title'),'Photography lesson 1');
  await page.click('#review-keep');
  await page.click('#review-view-kept');
  assert.deepEqual(await page.locator('.video h2 a').allTextContents(),['Photography lesson 1']);
});

test('Archive is reversible from the category row, footer and Review without changing playback or lists',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await worker.evaluate(async id=>{
    const db = MVSLuna.storage(indexedDB);
    await db(id,row=>({...row,watched:true,lists:['shortlist']}));
  },ids[0]);
  await page.reload();
  await chooseStatus(page,'watched');
  const card = page.locator('.video').filter({hasText:'Photography lesson 1'});
  await card.locator('.filing-actions [data-command=archive]').click();
  await page.locator('#empty').waitFor();
  await page.reload();
  await page.locator('.video').first().waitFor();
  assert.equal(await page.innerText('#status-menu [value=archive] span'),'1');
  await chooseStatus(page,'archive');
  assert.equal(await page.locator('.video').count(),1);
  assert.equal(await card.locator('.list-picker').innerText(),'Shortlist');
  assert.ok(await page.locator('#playback-filter').isHidden());
  await card.locator('.archive').click();
  await page.getByText('Archive is empty').waitFor();
  await chooseStatus(page,'all','watched');
  await card.waitFor();
  await page.click('#review');
  await page.selectOption('#review-range','today');
  await page.click('#review-skip');
  await page.getByRole('button',{name:'Review watched'}).click();
  const archive = page.locator('#review-archive');
  assert.equal(await archive.getAttribute('aria-keyshortcuts'),'A');
  await archive.evaluate(button=>{
    window.filingClicks = 0;
    button.addEventListener('click',()=>window.filingClicks++);
  });
  await page.keyboard.press('r');
  await page.keyboard.press('Shift+a');
  assert.equal(await page.evaluate(()=>window.filingClicks),0);
  await page.keyboard.press('a');
  await page.locator('#review-archive.restore').waitFor();
  assert.equal(await archive.locator('kbd').textContent(),'R');
  assert.equal(await archive.getAttribute('aria-keyshortcuts'),'R');
  assert.equal(await page.locator('.video').count(),0);
  await page.keyboard.press('a');
  assert.equal(await page.evaluate(()=>window.filingClicks),1);
  await page.keyboard.press('r');
  await card.waitFor({state:'attached'});
  assert.equal(await archive.locator('kbd').textContent(),'A');
  assert.equal(await page.innerText('.review-title'),'Photography lesson 1');
  await page.keyboard.press('Delete');
  await page.keyboard.press('ArrowLeft');
  assert.ok(await archive.isDisabled());
  await page.keyboard.press('a');
  assert.equal(await page.evaluate(()=>window.filingClicks),2);
  await page.click('#review-close');
  const row = await worker.evaluate(id=>MVSLuna.storage(indexedDB)(id),ids[0]);
  assert.equal(row.archived,false);
  assert.equal(row.watched,true);
  assert.deepEqual(row.lists,['shortlist']);
});

test('Archiving in the sidebar updates the library and Search all can restore the save',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  const key = await worker.evaluate(async id=>{
    const key = 'lunaPanel:'+(await chrome.windows.getCurrent()).id;
    const row = await MVSLuna.storage(indexedDB)(id);
    await chrome.storage.session.set({[key]:{videoUrl:row.videoUrl,selection:'archive'}});
    return key;
  },ids[0]);
  const panel = await context.newPage();
  panel.setDefaultTimeout(5000);
  t.after(async()=>{
    await panel.close();
    await worker.evaluate(key=>chrome.storage.session.remove([key,key+':seen']),key);
  });
  await panel.setViewportSize({width:320,height:690});
  await panel.goto(new URL('summary-sidebar.html',worker.url()).href);
  const card = page.locator('.video').filter({hasText:'Photography lesson 1'});
  await card.waitFor();
  const icon = button=>button.evaluate(el=>{
    const box = el.querySelector('.archive-box'), arrow = el.querySelector('.archive-arrow');
    const fill = getComputedStyle(box).fill;
    return [fill!=='none',getComputedStyle(arrow).stroke!==fill,arrow.getCTM().d<0];
  });
  await panel.getByRole('button',{name:'Archive',exact:true}).waitFor();
  assert.deepEqual(await icon(panel.locator('#archive')),[false,true,false]);
  await panel.getByRole('button',{name:'Archive',exact:true}).click();
  await panel.getByRole('button',{name:'Restore from Archive'}).waitFor();
  for (const colorScheme of ['light','dark']) {
    await panel.emulateMedia({colorScheme});
    assert.deepEqual(await icon(panel.locator('#archive')),[true,true,true]);
  }
  await card.waitFor({state:'detached'});
  await page.click('#search-all');
  const restore = card.locator('.filing-actions [data-command=archive]');
  assert.deepEqual(await icon(restore),[true,true,true]);
  assert.ok(await restore.evaluate(button=>getComputedStyle(button).backgroundColor !==
    getComputedStyle(button.nextElementSibling).backgroundColor));
  if (process.env.MVS_TEST_OUTPUT) await card.locator('.context-row').screenshot({
    path:path.join(process.env.MVS_TEST_OUTPUT,'card-archived.png')});
  await card.locator('.archive',{hasText:'Restore'}).click();
  await panel.getByRole('button',{name:'Archive',exact:true}).waitFor();
  assert.deepEqual(await icon(panel.locator('#archive')),[false,true,false]);
  await page.click('#search-all');
  await card.waitFor();
});

test('Has notes combines with playback filters and keeps Scratchpad open through edits',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const id of ids.slice(0,2)) {
      const {savedAt} = await db(id);
      await db.sidebar(id,{savedAt,editor:'a',sequence:1,revision:'',text:'An idea'});
    }
    await db(ids[1],row=>({...row,watched:true}));
  },ids);
  await page.reload();
  await chooseStatus(page,'notes');
  const count = page.locator('#status-menu [value=notes] span');
  assert.equal(await count.textContent(),'1');
  assert.equal(await page.locator('.video').count(),1);
  await page.locator('.open-scratchpad').click();
  const notes = page.locator('#notes:not([readonly])');
  await notes.fill('   ');
  await page.waitForFunction(()=>document.querySelector('#total').textContent==='0 of 8');
  assert.ok(await notes.evaluate(el=>el.matches(':focus')));
  await notes.fill('New idea');
  await page.waitForFunction(()=>document.querySelector('#total').textContent==='1 of 8');
  await page.click('.chat-close');
  await page.keyboard.press('Escape');
  await chooseStatus(page,'to-watch');
  assert.equal(await count.textContent(),'2');
  await page.click('#notes-filter');
  assert.equal(await page.locator('.video').count(),8);
});

test('Summaries search combines Scratchpad with other fields and keeps edits open when the match disappears',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesSearchFields')));
  await worker.evaluate(async id=>{
    const db = MVSLuna.storage(indexedDB);
    const {savedAt} = await db(id);
    await db.sidebar(id,{savedAt,editor:'a',sequence:1,revision:'',text:'Try the <b>Tripod</b> (f/8).'});
  },ids[0]);
  await page.reload();
  await page.locator('.video').first().waitFor();
  await page.fill('#query','studio changing tripod (f/8)');
  const excerpt = page.locator('button.search-excerpt');
  await excerpt.waitFor();
  assert.equal(await page.locator('.video').count(),1);
  assert.deepEqual(await excerpt.locator('mark').allTextContents(),['Tripod','(f/8)']);
  assert.equal(await excerpt.locator('b').count(),0);
  await page.setViewportSize({width:320,height:720});
  await page.click('#search-in');
  const menu = page.locator('#search-fields');
  assert.ok(await menu.evaluate(el=>{
    const rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
  }));
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'search-fields.png'),animations:'disabled'});
  await menu.locator('[value=details]').uncheck();
  await menu.locator('[value=summaries]').uncheck();
  assert.ok(await menu.locator('[value=notes]').isDisabled());
  await page.locator('#search-transcripts').waitFor();
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1200,height:820});
  await page.reload();
  await page.locator('#search-in[data-custom]').waitFor();
  await page.fill('#query','Studio');
  await page.locator('#search-transcripts').waitFor();
  await page.fill('#query','tripod');
  await excerpt.click();
  await page.locator('#notes:not([readonly])').waitFor();
  assert.match(await page.inputValue('#notes'),/Tripod/);
  await page.fill('#notes','');
  await excerpt.waitFor({state:'detached'});
  assert.ok(await page.locator('#notes').isVisible());
  await page.fill('#notes','Bring a lens');
  await page.locator('.focus-video .open-scratchpad[data-filled=true]').waitFor();
  await page.click('.chat-close');
  await page.keyboard.press('Escape');
  await page.locator('#search-transcripts').waitFor();
  await page.fill('#query','lens');
  await excerpt.waitFor();
  await page.click('#search-in');
  await page.click('#search-defaults');
  assert.equal(await page.getAttribute('#search-in','data-custom'),null);
});

test('Summaries search opts into cached transcripts, seeks to the cue and respects Search all',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesSearchFields')));
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    await db.chat(ids[0],ids[0],{transcript:{content:'Start. Try a polariser today.',cues:[[0,0],[7,31],[23,45]]}});
    await db.chat(ids[1],ids[1],{transcript:{content:'Polariser without timing.'}});
    await db(ids[1],row=>({...row,archived:true}));
  },ids);
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekableMedia(90)}));
  await page.reload();
  await page.locator('.video').first().waitFor();
  await page.fill('#query','polariser');
  await page.click('#search-transcripts');
  const timed = page.locator('a.search-excerpt');
  await timed.waitFor();
  assert.equal(await timed.locator('strong').textContent(),'Transcript · 0:31');
  assert.equal(await timed.locator('mark').textContent(),'polariser');
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'search-transcript.png'),animations:'disabled'});
  assert.equal(await page.locator('.video').count(),1);
  await page.click('#search-all');
  await page.locator('div.search-excerpt').waitFor();
  assert.equal(await page.locator('.video').count(),2);
  await page.click('#search-all');
  await timed.click();
  const frame = page.locator('.video iframe[src*="start=31"]');
  await frame.waitFor();
  await checkExistingSeek(frame,timed,31);
  await page.fill('#query','today');
  await page.fill('#query','');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.search-excerpt').count(),0);
});

test('Summaries Search all includes archived and watched videos and restores the previous filters',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  const music = await hiddenList(t,worker,'Music');
  await worker.evaluate(async ({ids,music})=>{
    const db = MVSLuna.storage(indexedDB);
    await db(ids[0],row=>({...row,archived:true,watched:true,lists:[music]}));
    await db(ids[2],row=>({...row,lists:['shortlist']}));
  },{ids,music});
  await page.reload();
  await page.locator('.video').first().waitFor();
  await libraryPanel(page,'lists');
  await page.click('#lists .collection[data-key="'+music+'"]');
  await chooseStatus(page,'all');
  assert.equal(await page.locator('.video').count(),0);
  await chooseStatus(page,'archive');
  assert.equal(await page.locator('.video').count(),1);
  await page.click('#clear');
  await libraryPanel(page,'lists');
  await page.click('#lists .collection[data-key=shortlist]');
  await page.fill('#query','Studio');
  const results = page.locator('.video h2 a');
  assert.equal(await results.count(),1);
  assert.ok((await results.getAttribute('href')).endsWith(ids[2]));
  await page.click('#search-all');
  assert.equal(await results.count(),8);
  assert.equal(await page.textContent('#search-all'),'Back to filters');
  await chooseStatus(page,'watched');
  assert.equal(await results.count(),1);
  assert.ok((await results.getAttribute('href')).endsWith(ids[0]));
  await page.fill('#query','lesson');
  await page.setViewportSize({width:320,height:720});
  assert.ok(await page.locator('#query').evaluate(input=>input.clientWidth>=70 &&
    input.parentElement.scrollWidth<=input.parentElement.clientWidth));
  await page.click('#search-all');
  assert.equal(await page.inputValue('#query'),'lesson');
  assert.equal(await page.getAttribute('#status-menu [value=to-watch]','aria-pressed'),'true');
  assert.ok(await page.locator('#list-filter').isVisible());
  assert.equal(await results.count(),1);
  assert.ok((await results.getAttribute('href')).endsWith(ids[2]));
  await page.click('#search-all');
  await page.click('#clear');
  assert.equal(await page.inputValue('#query'),'');
  assert.equal(await results.count(),8);
  await page.click('#search-all');
  assert.equal(await results.count(),1);

  // The heading always returns home, even when Clear filters would stay library-wide.
  await page.click('#search-all');
  await page.fill('#query','no matches');
  const home = page.getByRole('button',{name:'Summaries',exact:true});
  await home.click();
  assert.equal(await page.inputValue('#query'),'');
  assert.equal(await page.textContent('#search-all'),'Search all');
  assert.equal(await page.innerText('#playback-filter'),'To watch');
  assert.ok(await page.locator('#list-filter').isHidden());
  assert.equal(await results.count(),7);
  await chooseStatus(page,'all');
  await home.press('Enter');
  assert.equal(await page.innerText('#playback-filter'),'To watch');
  assert.equal(await results.count(),7);
});

test('Summaries toolbar keeps filters in line, returns to lists and persists visibility and order', async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await hiddenList(t,worker,'Long photography lessons');
  const keys = ['summariesToolbar','summariesPalette','summariesAppearance','summariesColumns','summariesSort'];
  t.after(()=>worker.evaluate(keys=>chrome.storage.local.remove(keys),keys));
  await worker.evaluate(async ids=>{
    await chrome.storage.local.set({summariesColumns:3,summariesPalette:'ocean',summariesAppearance:'dark'});
    const db = MVSLuna.storage(indexedDB);
    await db(ids[0],row=>({...row,lists:['shortlist'],insights:{...row.insights,collection:'A long photography collection for checking arrow alignment'}}));
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },ids);
  await page.setViewportSize({width:1680,height:1050});
  await page.locator('html[data-theme=dark][data-palette=ocean] .videos[data-columns="3"] .video').first().waitFor();
  const header = () => page.locator('.page-actions > button:visible').evaluateAll(buttons=>buttons.map(b=>[b.offsetWidth,b.offsetHeight]));
  const sizes = await header();
  assert.equal(sizes.length,2);
  assert.ok(sizes.every(([w,h])=>w===sizes[0][0] && h===sizes[0][1]));
  assert.equal(await page.locator('#library-toggle').count(),0);
  const settled = () => page.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    await Promise.allSettled(document.querySelector('#library-space').getAnimations({subtree:true}).map(a=>a.finished));
  });
  const checkLine = async wide=>{
    const actual = await page.evaluate(wide=>{
      const items = [...document.querySelectorAll('#toolbar-items > :not([hidden]),#view-toggle')];
      const search = document.querySelector('.search-field'), sort = document.querySelector('#sort');
      const field = search.getBoundingClientRect(), menu = sort.getBoundingClientRect();
      if (wide) items.push(search,sort);
      const centers = items.map(item=>{ const r=item.getBoundingClientRect(); return r.top+r.height/2; });
      return {range:Math.max(...centers)-Math.min(...centers),overflow:document.documentElement.scrollWidth-innerWidth,
        alongside:menu.left>=field.right && menu.width===menu.height && Math.abs(menu.top-field.top)<=1,
        icon:document.querySelector('.sort-control svg').getBoundingClientRect().width,
        visible:document.querySelector('#view-toggle svg').getBoundingClientRect().width};
    },wide);
    assert.ok(actual.range<=1 && actual.overflow<=0 && actual.visible>0 && actual.alongside && actual.icon>0,JSON.stringify(actual));
  };
  const shot = async name=>{
    if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,name+'.png'),
      clip:{x:0,y:0,width:page.viewportSize().width,height:250}});
  };
  await checkLine(true);
  assert.deepEqual(await page.locator('#toolbar-items :is(#status,select > button)').allTextContents(),['Status','Category']);
  assert.equal(await page.locator('#toolbar-items a[href="watch.html"],#toolbar-order [data-key=recent]').count(),0);
  assert.equal(await page.locator('#themes > :first-child legend').innerText(),'Layout');
  {
    const select = page.locator('#category');
    await select.click();
    await page.locator('#category:open').waitFor();
    assert.ok(await select.evaluate(el=>{
      const style = getComputedStyle(el,'::picker(select)');
      const library = getComputedStyle(document.querySelector('#themes'));
      return style.appearance==='base-select' && style.backgroundColor===library.backgroundColor &&
        style.borderRadius===library.borderRadius;
    }));
    await shot('toolbar-category');
    await page.keyboard.press('c');
    await page.keyboard.press('Enter');
    assert.equal(await select.inputValue(),'culture');
    await page.click('#clear');
  }
  for (const name of ['insights','takeaways']) {
    await libraryPanel(page,name);
    const dialog = page.locator('#'+name+':modal');
    await dialog.waitFor();
    if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,name+'.png'),animations:'disabled'});
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>document.activeElement.id),'view-toggle');
  }
  for (const name of ['ask','picks']) {
    await libraryPanel(page,name);
    const section = page.locator('#'+name);
    await settled();
    assert.ok(await section.evaluate(el=>{
      const box = el.getBoundingClientRect(), style = getComputedStyle(el);
      return box.top>=document.querySelector('.toolbar').getBoundingClientRect().bottom &&
        box.bottom<=document.querySelector('.videos').getBoundingClientRect().top &&
        style.borderWidth==='0px' && style.backgroundColor==='rgba(0, 0, 0, 0)';
    }),name);
    await shot('toolbar-'+name);
    await page.setViewportSize({width:320,height:700});
    assert.ok(await section.evaluate(el=>el.scrollWidth<=el.clientWidth &&
      document.documentElement.scrollWidth<=innerWidth),name+' overflow');
    await shot('toolbar-narrow-'+name);
    await page.setViewportSize({width:1680,height:1050});
    await page.click('#close-panel');
  }
  await libraryPanel(page,'lists');
  const hiddenScrollbar = el=>getComputedStyle(el).scrollbarWidth==='none';
  assert.ok(await page.locator('#lists .groups').evaluate(hiddenScrollbar));
  await settled();
  await shot('toolbar-lists');
  const top = async()=> (await page.locator('.videos').boundingBox()).y;
  const baseline = await top();
  await page.locator('#lists .collection').first().click();
  assert.equal(await page.locator('.video').count(),1);
  assert.equal(await top(),baseline);
  await page.click('#sort');
  await page.locator('#sort:open').waitFor();
  assert.ok(await page.locator('#themes').isHidden());
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'toolbar-list-sort.png'),
    clip:{x:0,y:0,width:page.viewportSize().width,height:440},animations:'disabled'});
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await page.inputValue('#sort'),'saved-old');
  assert.equal(await page.locator('#sort').getAttribute('title'),'Sort videos');
  assert.ok(await page.locator('#list-filter').isVisible());
  assert.equal(await page.locator('.video').count(),1);
  await page.mouse.move(0,0);
  await shot('toolbar-sort-dot');
  await page.selectOption('#sort','saved-new');
  await page.click('#list-filter');
  await page.locator('#lists .collection').first().waitFor();
  assert.equal(await top(),baseline);
  await page.getByRole('button',{name:'Edit lists',exact:true}).click();
  await page.locator('#lists .collection').first().click();
  await page.locator('#list-editor[open]').waitFor();
  await page.click('#cancel-list');
  await page.setViewportSize({width:320,height:720});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.click('#edit-lists');
  const tools = page.locator('#lists .list-management');
  const bounds = await tools.boundingBox();
  assert.ok(await tools.getByText('New list',{exact:true}).isVisible());
  assert.ok(bounds.x+bounds.width<=320);
  await page.click('#lists .scroll-forward');
  await page.locator('#lists .scroll-back').waitFor();
  assert.deepEqual(await tools.boundingBox(),bounds);
  await page.click('#lists .scroll-back');
  await page.click('#edit-lists');
  await libraryPanel(page,'lists');
  assert.ok(await page.locator('#library-space').evaluate(el=>!el.getAnimations({subtree:true}).length));
  await page.setViewportSize({width:1680,height:1050});
  const customise = () => page.click('#view-toggle');
  await customise();
  if (process.env.MVS_TEST_OUTPUT) await page.locator('#toolbar-order').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'toolbar-chevrons.png')});
  const chevrons = await page.locator('#toolbar-order :is(.menu-trigger,.select-wrap)').evaluateAll(items=>items.map(item=>{
    const style = getComputedStyle(item,'::after');
    return [item.offsetLeft+item.offsetWidth,style.position,style.right,style.marginRight,style.transform];
  }));
  assert.equal(chevrons.length,2);
  assert.deepEqual(chevrons[0],chevrons[1]);
  await page.uncheck('#show-add');
  await page.locator('#add').waitFor({state:'hidden'});
  await page.click('#toolbar-order [data-key=category] .visibility-action');
  await page.locator('#category').waitFor({state:'hidden'});
  await page.selectOption('#toolbar-order [data-key=category] select','culture');
  assert.equal(await page.inputValue('#category'),'culture');
  await page.click('#category-filter');
  assert.equal(await page.inputValue('#category'),'*');
  await customise();
  await page.click('#toolbar-order [data-key=ask] .visibility-action');
  await page.locator('#toolbar-items [aria-controls=ask]').waitFor();
  const handle = page.locator('#toolbar-order [data-key=ask] .move-action');
  await handle.press('ArrowUp');
  await page.locator('#toolbar-order [data-key=ask]:nth-child(5)').waitFor();
  await handle.dragTo(page.locator('#toolbar-order [data-key=status]'));
  await page.locator('#toolbar-items [aria-controls=ask]:first-child').waitFor();
  await page.reload();
  await page.locator('#toolbar-items [aria-controls=ask]:first-child').waitFor();
  assert.ok(await page.locator('#add').isHidden());
  assert.ok(await page.locator('#category').isHidden());
  await checkLine(true);
  await libraryPanel(page,'ask');
  await page.click('#close-panel');
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-controls')),'ask');
  await customise();
  await page.click('#toolbar-defaults');
  await page.locator('#add').waitFor();
  await page.keyboard.press('Escape');
  for (const width of [1024,840,768,460,360,320]) {
    await page.setViewportSize({width,height:800});
    await checkLine(width>820);
    if (width===360) await shot('toolbar-compact');
  }
  await page.click('#sort');
  const published = page.locator('#sort [value=published-new]');
  await published.waitFor();
  assert.ok(await published.evaluate(option=>{
    const rect = option.getBoundingClientRect();
    return rect.left>=0 && rect.right<=innerWidth && parseFloat(getComputedStyle(option).fontSize)>=12;
  }));
  await page.keyboard.press('Escape');
  await page.click('.filter-tools .scroll-forward');
  await page.locator('.filter-tools .scroll-forward').waitFor({state:'hidden'});
  await page.click('#toolbar-items [aria-controls=collections]');
  await page.locator('#collections .scroll-forward').waitFor();
  assert.ok(await page.locator('#collections .groups').evaluate(hiddenScrollbar));
  await page.locator('#collections .collection').first().click();
  await page.click('#collection-filter');
  await page.locator('#collections .collection').first().waitFor();
});

test('Summaries keeps secondary tools tucked away and opens each menu beside its trigger', async t => {
  const {page} = await reviewFixture(t,{review:false});
  await page.locator('.video').first().waitFor();
  assert.deepEqual(await page.locator('.page-header button:visible').evaluateAll(els=>els.map(el=>el.id)),
    ['summaries-home','viewing-timer','review','add']);
  assert.equal(await page.locator('.organize-scroll .list-picker').first().innerText(),'Lists');
  assert.equal(await page.locator('.more-tools').first().innerText(),'More');
  assert.ok(await page.locator('#clear').isHidden());
  const shot = async name=>{
    if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,name+'.png')});
  };
  const check = async (trigger,name) => {
    await trigger.click();
    const menu = page.locator('.flyout:popover-open');
    await menu.waitFor();
    await menu.evaluate(el=>Promise.allSettled(el.getAnimations().map(a=>a.finished)));
    const pos = await trigger.boundingBox(), box = await menu.boundingBox();
    const {width,height} = page.viewportSize();
    await shot(name+'-'+width);
    assert.ok(box.x>=0 && box.y>=0 && box.x+box.width<=width && box.y+box.height<=height,
      name+' clipped at '+width);
    if (height>=800) {
      assert.ok(Math.abs((pos.x+pos.width)-(box.x+box.width))<=1,name+' aligned '+JSON.stringify({pos,box}));
      assert.ok(Math.min(Math.abs(pos.y-box.y-box.height),Math.abs(pos.y+pos.height-box.y))<=10,name+' anchored');
    }
    await page.keyboard.press('Escape');
    await menu.waitFor({state:'hidden'});
  };
  await shot('summaries-overview');
  for (const [width,height] of [[1200,820],[320,380]]) {
    await page.setViewportSize({width,height});
    await check(page.locator('#view-toggle'),'view-menu');
    await check(page.locator('#status'),'status-menu');
    await check(page.locator('.more-tools').first(),'card-menu');
  }
  await page.setViewportSize({width:1200,height:820});
  await check(page.locator('.more-tools').last(),'last-menu');
  await libraryPanel(page,'ask');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'question');
  await page.click('#close-panel');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'view-toggle');
  await chooseStatus(page,'pending');
  await page.locator('#empty').waitFor();
  await page.click('#clear');
  assert.equal(await page.getAttribute('#status-menu [value=to-watch]','aria-pressed'),'true');
  assert.ok(await page.locator('#clear').isHidden());
  assert.equal(await page.locator('.video').count(),8);
});

async function hiddenList(t,worker,name) {
  const id = await worker.evaluate(async name=>(await MVSLuna.storage(indexedDB).library({name,hidden:true})).id,name);
  t.after(()=>worker.evaluate(async id=>{
    const db = MVSLuna.storage(indexedDB);
    const list = (await db.library()).lists.find(list=>list.id===id);
    await db.library({id,revision:list.revision,remove:true});
  },id));
  return id;
}

test('Summaries reorders list pills in Edit lists, cancels a drag and keeps the order in the picker',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  const music = await hiddenList(t,worker,'Music');
  const id = await hiddenList(t,worker,'Longer photography lessons');
  await page.reload();
  await page.locator('.video').first().waitFor();
  await libraryPanel(page,'lists');
  const strip = page.locator('#lists .groups');
  assert.equal(await strip.locator('[data-key=archive]').count(),0);
  const hidden = strip.locator('[data-key="'+music+'"]');
  assert.doesNotMatch(await hidden.innerText(),/Hidden/);
  assert.match(await hidden.getAttribute('aria-label'),/Hidden from All videos/);
  assert.ok(await hidden.locator('svg:first-child .slash').count());
  await page.click('#edit-lists');
  if (process.env.MVS_TEST_OUTPUT) await page.locator('#lists').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'edit-lists.png')});
  const pill = strip.locator('[data-key="'+id+'"]');
  const drag = async cancel=>{
    const from = await pill.boundingBox(), to = await strip.boundingBox();
    await page.mouse.move(from.x+10,from.y+12);
    await page.mouse.down();
    await page.mouse.move(to.x+8,from.y+12,{steps:6});
    await strip.locator('.lifted').waitFor();
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  await drag(true);
  assert.ok(await strip.locator('[data-key=shortlist]:first-child').isVisible());
  await drag(false);
  await page.waitForFunction(async id=>(await chrome.runtime.sendMessage({type:'luna-list'})).lists[0].id===id,id);
  assert.ok(await page.locator('#list-editor').isHidden());
  assert.equal(await page.innerText('#edit-lists'),'Done');
  await pill.press('ArrowRight');
  await strip.locator('[data-key="'+id+'"]:nth-child(2):focus').waitFor();
  await page.reload();
  await page.locator('.list-picker').first().click();
  assert.deepEqual(await page.locator('#membership .choices input').evaluateAll(els=>els.map(el=>el.value)),['shortlist',id,music]);
  const edges = await page.locator('#membership .choices small').evaluateAll(labels=>labels.map(el=>el.getBoundingClientRect().right));
  assert.ok(Math.abs(edges[0]-edges[1])<1,'Hidden from All aligns for wrapped and short list names');
});

test('Summaries list popover stays anchored while ticking and creating lists and dismisses when the card leaves', async t => {
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(async()=>{
    const db = MVSLuna.storage(indexedDB);
    const custom = (await db.library()).lists.find(l=>l.name === 'Photography');
    if (custom) await db.library({id:custom.id,revision:custom.revision,remove:true});
    await chrome.storage.local.remove('summariesColumns');
  }));
  await chooseLayout(page,1);
  const music = await hiddenList(t,worker,'Music');
  await page.reload();
  const trigger = page.locator('.list-picker').first(), picker = page.locator('#membership');
  const checkPosition = async () => {
    const btn = await trigger.boundingBox(), menu = await picker.boundingBox();
    assert.ok(Math.abs(menu.x-btn.x)<2,'opens beside Lists');
    assert.ok(Math.min(Math.abs(btn.y-menu.y-menu.height),Math.abs(menu.y-btn.y-btn.height))<10);
  };
  await trigger.click();
  await page.locator('#membership:popover-open').waitFor();
  assert.equal(await page.locator(':modal').count(),0);
  assert.equal(await page.locator('.list-picker[aria-expanded=false]').count(),7);
  await checkPosition();
  await page.keyboard.type('mus');
  assert.equal(await page.evaluate(()=>document.activeElement.value),music);
  await page.keyboard.type('sh');
  assert.equal(await page.evaluate(()=>document.activeElement.value),'shortlist');
  await page.keyboard.press('Space');
  await trigger.filter({hasText:'Shortlist'}).waitFor();
  await checkPosition();
  assert.ok(await page.locator('#membership input[value=shortlist]:checked:focus').count());
  await page.click('#create-list');
  await page.fill('#quick-name','Archive');
  await page.keyboard.press('Enter');
  await picker.getByText('Choose a unique list name.').waitFor();
  await page.fill('#quick-name','Photography');
  await page.keyboard.press('Enter');
  await trigger.filter({hasText:'Photography'}).waitFor();
  await picker.locator('input:checked').nth(1).waitFor();
  assert.ok(await picker.getByRole('checkbox',{name:'Photography'}).evaluate(el=>document.activeElement===el));
  assert.equal(await page.locator(':modal').count(),0);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'list-popover.png')});
  await page.keyboard.press('Escape');
  await picker.waitFor({state:'hidden'});
  assert.ok(await trigger.evaluate(el=>el===document.activeElement));
  await trigger.click();
  await trigger.click();
  await picker.waitFor({state:'hidden'});
  await page.setViewportSize({width:320,height:450});
  await trigger.click();
  const rect = await picker.boundingBox();
  assert.ok(rect.x>=0 && rect.x+rect.width<=320 && rect.y>=0 && rect.y+rect.height<=450);
  await page.click('#query');
  await picker.waitFor({state:'hidden'});
  assert.ok(await page.locator('#query:focus').count());
  await trigger.click();
  await page.check('#membership input[value="'+music+'"]');
  await picker.waitFor({state:'hidden'});
  assert.equal(await page.locator('.video').count(),7);
});

test('Summaries keyboard shortcut is registered with Chromium', async () => {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const commands = await worker.evaluate(()=>chrome.commands.getAll());
  const command = commands.find(c=>c.name === 'open-summaries');
  assert.match(command.shortcut,/Y$/i);
});

test('Summaries fits wrapped video titles without a resize loop when the scrollbar disappears',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesToolsSplit')));
  await page.setViewportSize({width:1000,height:720});
  await page.addStyleTag({content:'#video-panel::-webkit-scrollbar, #video-tools::-webkit-scrollbar { width:16px }'});
  await page.locator('.open-chat').nth(1).click();
  const errors = await page.evaluate(async()=>{
    const warnings = [];
    window.addEventListener('error',event=>{
      if (event.message.startsWith('ResizeObserver')) warnings.push(event.message);
    });
    const bar = document.querySelector('.panel-splitter');
    const settle = ()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    for (const key of ['Home','End','Home','End']) {
      bar.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key}));
      await settle();
    }
    const title = document.querySelector('#video-panel strong');
    for (const text of ['Short',title.textContent]) {
      title.textContent = text;
      await settle();
    }
    return warnings;
  });
  assert.deepEqual(errors,[]);
});

test('Summaries fits a saved split before resize observers measure the grid',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['summariesColumns','summariesSplit'])));
  await chooseLayout(page,1);
  const handle = page.locator('.videos .video-splitter').first();
  await handle.press('End');
  const preferred = await handle.getAttribute('aria-valuenow');
  await page.evaluate(()=>{
    window.resizeErrors = [];
    window.addEventListener('error',event=>{
      if (event.message.startsWith('ResizeObserver')) window.resizeErrors.push(event.message);
    });
    window.addEventListener('resize',()=>{
      const divider = document.querySelector('.videos .video-splitter');
      const width = divider.parentElement.clientWidth;
      if (width * (100 - Number(divider.ariaValueNow)) / 100 < 280)
        window.resizeErrors.push('The split still exceeds the available width at ' + innerWidth);
    });
  });
  for (const width of [750,1200]) {
    await page.setViewportSize({width,height:800});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  }
  assert.equal(await handle.getAttribute('aria-valuenow'),preferred);
  assert.deepEqual(await page.evaluate(()=>window.resizeErrors),[]);
});

test('Summaries split follows every card, stays anchored during a drag and remembers the chosen width', async t => {
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(() => worker.evaluate(() => chrome.storage.local.remove(['summariesColumns','summariesSplit'])));
  const cards = page.locator('.videos .video');
  const handles = cards.getByRole('separator',{name:/Resize/});
  const card = cards.nth(4), handle = handles.nth(4);
  const widths = () => cards.evaluateAll(nodes=>nodes.map(node=>
    Math.round(100 * node.querySelector('.video-media').getBoundingClientRect().width / node.clientWidth)));
  const allAt = async value => {
    assert.deepEqual(await widths(),Array(8).fill(value));
    assert.deepEqual(await handles.evaluateAll(nodes=>nodes.map(n=>Number(n.ariaValueNow))),Array(8).fill(value));
  };
  await cards.first().waitFor();
  assert.equal(await handles.count(),0);
  await chooseLayout(page,1);
  assert.equal(await handles.count(),8);
  await allAt(46);
  const requests = [];
  await page.route('https://www.youtube.com/embed/**',async route=>{
    requests.push(route.request().url());
    await route.fulfill({contentType:'text/html',body:'<button>Play video</button>'});
  });
  await card.getByRole('link',{name:/Watch here/}).click();
  await page.frameLocator('iframe').getByText('Play video').waitFor();
  await card.evaluate(el=>el.scrollIntoView({block:'center'}));
  const start = await card.boundingBox();
  const drag = async delta => {
    const box = await handle.boundingBox();
    const x = box.x + box.width/2, y = box.y + 70;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x + delta*(start.width-2)/100,y,{steps:6});
  };
  await drag(14);
  await allAt(60);
  assert.ok(Math.abs((await card.boundingBox()).y-start.y)<2,'the card under the pointer stays in place');
  await page.mouse.up();
  await drag(-18);
  await allAt(42);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await allAt(60);
  await handle.press('ArrowRight');
  await allAt(61);
  assert.equal(await card.locator('iframe').count(),1);
  assert.equal(requests.length,1,'resizing keeps the player connected');
  await chooseLayout(page,2);
  assert.equal(await handles.count(),0);
  await page.reload();
  await cards.first().waitFor();
  await chooseLayout(page,1);
  await allAt(61);
  await page.setViewportSize({width:740,height:800});
  assert.equal(await handles.count(),0);
  await page.setViewportSize({width:741,height:800});
  await handle.waitFor();
  for (const key of ['Home','End']) {
    await handle.press(key);
    assert.ok(await cards.evaluateAll(nodes=>nodes.every(card=>
      ['.video-details','.video-copy'].every(selector=>card.querySelector(selector).offsetWidth>=280) &&
      card.scrollWidth<=card.clientWidth+1)));
  }
  await handle.dblclick();
  await allAt(46);
  await page.reload();
  await handle.waitFor();
  await allAt(46);
});

test('Summaries grid remembers one, two and three columns, including a split reading view', async t => {
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(() => worker.evaluate(() => chrome.storage.local.remove('summariesColumns')));
  await page.emulateMedia({colorScheme:'dark'});
  await page.locator('.video h2').first().waitFor();
  const layout = () => page.evaluate(()=>{
    const grid = document.querySelector('.videos'), item = grid.querySelector('.video');
    const details = item.querySelector('.video-details').getBoundingClientRect();
    const text = item.querySelector('.video-copy').getBoundingClientRect();
    const media = item.querySelector('.video-media').getBoundingClientRect();
    return {
      choice:Number(document.querySelector('.layouts [aria-pressed=true]').dataset.columns),
      columns:getComputedStyle(grid).gridTemplateColumns.split(' ').length,
      split:Math.round(details.right) <= Math.round(text.left),
      mediaInsets:[media.top-details.top, media.left-details.left, details.right-media.right].map(Math.round),
      fits:document.documentElement.scrollWidth <= innerWidth && [...grid.children].every(card =>
        card.querySelector('.video-actions').getBoundingClientRect().bottom <= card.querySelector('.decision').getBoundingClientRect().top &&
        card.querySelector('.summary-footer').getBoundingClientRect().top >= card.querySelector('.summary-text').getBoundingClientRect().bottom &&
        card.querySelector('.video-actions').offsetHeight === 28 &&
        card.scrollWidth <= card.clientWidth + 1 && [...card.querySelectorAll('button,select')].every(el =>
          el.getBoundingClientRect().right <= card.getBoundingClientRect().right + 1))
    };
  });
  assert.deepEqual(await layout(),{choice:2,columns:2,split:false,mediaInsets:[0,0,0],fits:true});
  for (const n of [1,2,3]) {
    await page.setViewportSize({width:1360,height:890});
    await chooseLayout(page,n);
    assert.deepEqual(await layout(),{choice:n,columns:n,split:n===1,mediaInsets:[0,0,0],fits:true});
    assert.equal(await page.locator('.videos .summary-text').first().evaluate(el=>getComputedStyle(el).fontSize),'14px');
    assert.equal(await page.locator('.card-details .context-row').count(),8);
    if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'grid-'+n+'.png')});
    for (const width of [1160,1020,976,760,740,430,360,320]) {
      await page.setViewportSize({width,height:780});
      assert.deepEqual(await layout(),{choice:n,columns:Math.min(n,width>=1020?3:width>740?2:1),
        split:n===1 && width>740,mediaInsets:[0,0,0],fits:true},'width '+width+', layout '+n);
    }
    await page.locator('.card-details .list-picker').first().waitFor();
  }
  await page.reload();
  await page.locator('.layouts [data-columns="3"][aria-pressed=true]').waitFor({state:'attached'});
  await page.setViewportSize({width:1200,height:820});
  await page.locator('.video h2').first().waitFor();
  assert.equal((await layout()).columns,3);
});

test('Summaries remembers the palette and appearance for the library and Review', async t => {
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(() => worker.evaluate(() => chrome.storage.local.remove(['summariesPalette','summariesAppearance'])));
  await page.locator('html[data-palette=graphite][data-theme]').waitFor();
  const initial = await page.evaluate(async()=> (await chrome.storage.local.get('readerPanelTheme')).readerPanelTheme);
  await page.click('#view-toggle');
  const choose = label => page.locator('#themes label').filter({hasText:label}).click();
  const colors = new Set();
  for (const mode of ['Light','Dark']) {
    await choose(mode);
    for (const palette of ['Graphite','Ocean','Olive','Ember','Iris']) {
      await choose(palette);
      await page.locator('html[data-theme='+mode.toLowerCase()+'][data-palette='+palette.toLowerCase()+']').waitFor();
      colors.add(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor));
    }
  }
  assert.equal(colors.size,10);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'theme.png')});
  await page.reload();
  await page.locator('html[data-palette=iris][data-theme=dark]').waitFor();
  await page.setViewportSize({width:320,height:450});
  await page.click('#view-toggle');
  const menu = await page.locator('#themes').boundingBox();
  assert.ok(menu.x>=0 && menu.y>=0 && menu.x+menu.width<=320 && menu.y+menu.height<=450);
  assert.deepEqual(await page.locator('#themes input[type=radio]:checked').evaluateAll(els => els.map(el => el.value)),['iris','dark']);
  await page.keyboard.press('Escape');
  await page.click('#review');
  for (const selector of ['h1', '#pick-intent', '.review-summary .summary-text', '#review-choices kbd']) {
    assert.match(await page.$eval(selector, el => getComputedStyle(el).fontFamily), /^"Cornelius Sans",/, selector);
  }
  assert.equal(await page.locator('.review-details').evaluate(el=>getComputedStyle(el).backgroundColor),
    await page.evaluate(()=>getComputedStyle(document.body).backgroundColor));
  assert.equal(await page.evaluate(async()=> (await chrome.storage.local.get('readerPanelTheme')).readerPanelTheme),initial);
});

test('Summaries keeps Category and Lists in reach and only scrolls the labels when space runs out', async t => {
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  t.after(() => worker.evaluate(() => chrome.storage.local.remove('summariesColumns')));
  await worker.evaluate(async id => {
    await MVSLuna.storage(indexedDB)(id,row=>({...row,topic:'entrepreneurship',lists:['shortlist'],
      insights:{...row.insights,collection:'Photographing city streets in the changing evening light'}}));
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },ids[0]);
  const first = page.locator('.video').first();
  await first.locator('.collection').waitFor({state:'attached'});
  await page.emulateMedia({reducedMotion:'reduce'});
  for (const columns of [2,3]) {
    await chooseLayout(page,columns);
    await page.setViewportSize({width:columns===3 ? 1020 : 1200,height:800});
    await first.locator('.scroll-forward').waitFor();
    const layout = await first.evaluate(card=>{
      const rect = selector=>card.querySelector(selector).getBoundingClientRect();
      return {visible:rect('.list-picker').right <= rect('.scroll-forward').left &&
        rect('.select-wrap').left >= rect('.organize').left,
        wrapped:rect('.video-actions').top >= rect('.organize').bottom};
    });
    assert.deepEqual(layout,{visible:true,wrapped:false});
    assert.ok(await page.locator('.video').nth(1).locator('.scroll-forward').isHidden());
    const actions = await first.locator('.video-actions').boundingBox();
    if (process.env.MVS_TEST_OUTPUT) await first.locator('.card-details').screenshot({
      path:path.join(process.env.MVS_TEST_OUTPUT,'long-collection-'+columns+'.png')});
    const reachEdge = async direction => {
      const arrow = first.locator('.scroll-'+direction);
      await arrow.waitFor();
      for (let step=0; step<3 && await arrow.isVisible(); step++) {
        await arrow.click();
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      }
      assert.ok(await arrow.isHidden());
    };
    await reachEdge('forward');
    assert.deepEqual(await first.locator('.video-actions').boundingBox(),actions);
    await reachEdge('back');
    await first.locator('.list-picker').click();
    await page.locator('#membership:popover-open').waitFor();
    await page.keyboard.press('Escape');
  }
});

test('Summaries thumbnails mirror Reader documents, deletion and destination flags',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  const keys = ['readerDocuments','readerDeletedVideos','readerSavedUrls','raindropSavedUrls','downieSentUrls','summariesActions'];
  const original = await worker.evaluate(keys=>chrome.storage.local.get(keys),keys);
  t.after(()=>worker.evaluate(async ({keys,original})=>{
    await chrome.storage.local.remove(keys);
    await chrome.storage.local.set(original);
  },{keys,original}));
  const url = 'https://www.youtube.com/watch?v='+ids[0];
  const card = page.locator('.video').first();
  await card.locator('.list-picker').waitFor();
  assert.ok(await card.evaluate(el=>{
    const category = el.querySelector('select'), lists = el.querySelector('.list-picker');
    return category.offsetHeight===lists.offsetHeight &&
      ['color','backgroundColor','borderRadius'].every(k=>getComputedStyle(category)[k]===getComputedStyle(lists)[k]);
  }));
  const set = fields=>worker.evaluate(fields=>chrome.storage.local.set(fields),fields);
  const color = button=>button.evaluate(el=>getComputedStyle(el).backgroundColor);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.mouse.move(0,0);
  assert.deepEqual(await card.locator('.thumbnail-actions > div, .context-row .filing-actions').evaluateAll(groups=>
    groups.map(group=>getComputedStyle(group).opacity)),['1','1'],'both groups are visible without hover or focus');
  for (const [action,flag] of [['reader','readerSavedUrls'],['raindrop','raindropSavedUrls'],['downie','downieSentUrls']]) {
    await set({summariesActions:{pinned:action},[flag]:{}});
    const current = card.locator('.video-media [data-action='+action+']');
    await current.waitFor();
    const initial = await color(current);
    assert.equal(await current.locator('svg').evaluate(svg=>svg.getBoundingClientRect().width),16);
    if (action==='reader') {
      assert.deepEqual(await current.locator('path').evaluate(path=>[path.getBBox().width,path.getBBox().height]),[14,18]);
      await set({readerDocuments:{[url]:{id:'first',at:10}}});
      await card.locator('[data-action=reader][data-saved=true]').waitFor();
      await set({readerDeletedVideos:{[url]:{id:'first',at:20}},readerSavedUrls:{[url]:10}});
      await card.locator('[data-action=reader][data-saved=false]').waitFor();
      assert.equal(await color(current),initial);
      await set({readerDocuments:{[url]:{id:'replacement',at:30}}});
    } else await set({[flag]:{[url]:1}});
    await card.locator('[data-action='+action+'][data-saved=true]').waitFor();
    assert.notEqual(await color(current),initial);
    assert.equal(await card.locator('.video-actions .destination-action').count(),0);
  }
  if (process.env.MVS_TEST_OUTPUT) await card.locator('.video-media').screenshot({
    path:path.join(process.env.MVS_TEST_OUTPUT,'thumbnail-saved.png')});
  // Compare against the actual video controls, including the translucent saved state.
  const video = await fixture(url);
  await video.locator('#main').hover();
  const panel = video.locator('#minimal-video-speed-root .panel[data-mode=player]');
  await panel.locator('[data-raindrop-saved=true]').waitFor({state:'attached'});
  await panel.locator('[data-downie-sent=true]').waitFor({state:'attached'});
  const styles = (locator,keys)=>locator.evaluate((el,keys)=>{
    for (const animation of el.getAnimations()) animation.finish();
    const style = getComputedStyle(el);
    return Object.fromEntries(keys.map(key=>[key,style[key]]));
  },keys);
  const frame = ['padding','border','borderRadius','backgroundColor','boxShadow','backdropFilter','color'];
  const button = ['width','height','borderRadius','backgroundColor','color'];
  const icon = ['width','height','strokeWidth','fill','stroke'];
  assert.deepEqual(await styles(card.locator('.destination-actions'),frame),await styles(panel,frame));
  assert.deepEqual(await styles(card.locator('.card-destination-actions'),['gap']),await styles(panel.locator('.controls'),['gap']));
  for (const action of ['raindrop','downie']) {
    const selector = '[data-action='+action+']';
    assert.deepEqual(await styles(card.locator(selector),button),await styles(panel.locator(selector),button));
    assert.deepEqual(await styles(card.locator(selector+' svg'),icon),await styles(panel.locator(selector+' svg'),icon));
  }
});

test('Summaries thumbnail actions stay independent of playback and one another',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await page.evaluate(()=>{
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.actions = [];
    chrome.runtime.sendMessage = (message,...args)=>{
      if (message.type !== 'watch-card-action') return send(message,...args);
      window.actions.push([message.action,message.pageUrl]);
      if (message.action === 'reader') {
        window.readerRequest = message;
        return new Promise(resolve=>{window.finishReader = ()=>resolve({ok:true});});
      }
      return Promise.resolve({ok:true});
    };
  });
  const card = page.locator('.video').first(), menu = card.locator('.card-tools');
  const media = card.locator('.video-media');
  assert.deepEqual(await media.locator('.destination-action').evaluateAll(buttons=>buttons.map(b=>b.dataset.action)),
    ['reader','raindrop','downie']);
  const action = key=>media.locator('[data-action='+key+']');
  await action('reader').focus();
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,row=>({...row,author:'Studio North',duration:621}));
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },ids[0]);
  await media.getByText('10:21').waitFor();
  assert.ok(await action('reader').evaluate(button=>button===document.activeElement));
  await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(()=>[readerRequest.author,readerRequest.durationSeconds]),['Studio North',undefined]);
  assert.ok(await action('reader').isDisabled());
  for (const key of ['raindrop','downie']) {
    await action(key).click();
    await media.locator('[data-action='+key+'][data-saved=true]').waitFor();
  }
  await page.evaluate(()=>window.finishReader());
  await media.locator('[data-action=reader][data-saved=true]').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.actions),
    ['reader','raindrop','downie'].map(key=>[key,'https://www.youtube.com/watch?v='+ids[0]]));
  assert.equal(await media.locator('iframe').count(),0);
  await card.locator('.more-tools').hover();
  await menu.waitFor();
  assert.deepEqual(await menu.locator('.run-action').allInnerTexts(),['Regenerate','Mark as watched','Keep idea','Read instead']);
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
});

test('Summaries keeps the Regenerate pin and previous footer order without duplicating thumbnail actions',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesActions')));
  await worker.evaluate(()=>chrome.storage.local.set({summariesActions:{
    pinned:'delete',order:['delete','reader','downie','regenerate','archive','raindrop']
  }}));
  const card = page.locator('.video').first(), more = card.locator('.more-tools');
  const menu = card.locator('.card-tools');
  await more.hover();
  await menu.waitFor();
  await page.mouse.move(1,1);
  await menu.waitFor({state:'hidden'});
  assert.equal(await card.locator('.video-actions .shortcut:visible').count(),0);
  await more.hover();
  await menu.getByRole('button',{name:'Pin Regenerate'}).click();
  await card.locator('.shortcut[data-command=regenerate]').waitFor();
  assert.equal(await page.locator('.video-actions .shortcut:visible').count(),8);
  await page.reload();
  await card.locator('.shortcut[data-command=regenerate]').waitFor();
  assert.deepEqual(await card.locator('.summary-actions > button').allInnerTexts(),['More','Delete','Regenerate','Archive']);
  await more.click();
  await menu.getByRole('button',{name:'Unpin Regenerate'}).click();
  await card.locator('.shortcut[data-command=regenerate]').waitFor({state:'hidden'});
});

test('Summaries supports two pins across cards and keeps Delete accessible on narrow cards',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesActions')));
  await worker.evaluate(()=>chrome.storage.local.set({summariesActions:{pinned:'regenerate'}}));
  await page.click('#search-all');
  const card = page.locator('.video').first();
  const shortcut = key=>card.locator('.shortcut[data-command='+key+']');
  const pin = key=>card.locator('.card-tools [data-key='+key+'] .pin-action');
  await shortcut('regenerate').waitFor();
  await card.locator('.more-tools').click();
  await pin('watched').click();
  await shortcut('watched').waitFor();
  assert.ok(await pin('idea').isDisabled());
  await pin('regenerate').click();
  await pin('read').click();
  await shortcut('read').waitFor();
  assert.equal(await page.locator('.video-actions .shortcut:visible').count(),16);
  await page.keyboard.press('Escape');
  await shortcut('watched').click();
  await card.locator('.shortcut[aria-label="Mark as unwatched"]').waitFor();
  await shortcut('read').click();
  await card.locator('.shortcut[data-command=read][aria-pressed=true]').waitFor();
  await page.setViewportSize({width:320,height:800});
  await page.reload();
  await shortcut('read').waitFor();
  await shortcut('watched').waitFor();
  assert.ok(await card.locator('.filing-actions [data-command=delete]').isHidden());
  assert.ok(await card.locator('.summary-actions .trash').isVisible());
  if (process.env.MVS_TEST_OUTPUT) await card.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'pins.png')});
  await card.locator('.more-tools').click();
  await card.locator('.menu-delete').click();
  await page.locator('#confirm[open]').waitFor();
});

test('Summaries gives missing captions an inline Retry on the card and in the sidebar',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  const id = ids[0];
  const key = await worker.evaluate(async id=>{
    const key = 'lunaPanel:'+(await chrome.windows.getCurrent()).id;
    const row = await MVSLuna.storage(indexedDB)(id,old=>({...old,status:'failed',error:'no_captions',summary:''}));
    await chrome.storage.session.set({[key]:{videoUrl:row.videoUrl,selection:'missing'}});
    await chrome.runtime.sendMessage({type:'luna-changed'});
    return key;
  },id);
  const panel = await context.newPage();
  t.after(async()=>{await panel.close(); await worker.evaluate(key=>chrome.storage.session.remove([key,key+':seen']),key);});
  await panel.goto(new URL('summary-sidebar.html',worker.url()).href);
  for (const [view,selector] of [[page,'.progress.failed'],[panel,'#progress.failed']]) {
    await view.setViewportSize({width:320,height:690});
    const status = view.locator(selector);
    await status.waitFor({timeout:5000});
    assert.ok(await status.evaluate(el=>el.textContent.includes('Captions unavailable.') &&
      el.offsetHeight-parseFloat(getComputedStyle(el).paddingTop)<30));
    await view.evaluate(()=>{
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = (msg,...args)=>{
        if (msg.type!=='luna-retry') return send(msg,...args);
        window.retried = msg;
        return Promise.resolve({ok:true});
      };
    });
    assert.ok(await status.locator('.inline-retry').evaluate(el=>getComputedStyle(el).color===getComputedStyle(el.parentElement).color &&
      getComputedStyle(el).textDecorationLine==='underline'));
    await status.getByRole('button',{name:'Retry'}).click();
    assert.equal(await view.evaluate(()=>retried.job),id);
  }
  await page.bringToFront();
  await page.evaluate(()=>{
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.attempts = [];
    chrome.runtime.sendMessage = (msg,...args)=>{
      if (msg.type!=='luna-chat' || msg.action!=='send') return send(msg,...args);
      attempts.push(msg.question);
      if (attempts.length > 2) return new Promise(resolve=>{
        window.failCaptions = () => resolve({error:'no_captions',fallback:true});
      });
      return Promise.resolve({error:'no_captions',fallback:true});
    };
  });
  await page.locator('.video .open-chat:visible').first().click();
  const input = page.locator('.chat-entry textarea');
  await input.fill('Which lenses did they use?');
  await page.locator('.chat-submit:enabled').click();
  await page.locator('.chat-status .inline-retry').click();
  assert.deepEqual(await page.evaluate(()=>attempts),['Which lenses did they use?','Which lenses did they use?']);
  await page.locator('.chat-fallback').waitFor();
  for (const draft of ['Another question','']) {
    await input.fill('Try again');
    await input.press('Enter');
    await page.locator('.chat-stop').waitFor();
    await input.fill('Another question');
    if (!draft) await input.fill('');
    await page.evaluate(()=>failCaptions());
    await page.locator('.chat-submit').waitFor();
    assert.equal(await input.inputValue(),draft);
    assert.ok(await page.locator('.chat-status .inline-retry').isHidden());
    assert.ok(await page.locator('.chat-fallback').isHidden());
  }
});

test('Summaries preserves menu focus and only bypasses card deletion confirmation on Cmd-click', async t => {
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  t.after(() => worker.evaluate(() => chrome.storage.local.remove('summariesColumns')));
  await chooseLayout(page,1);
  const first = page.locator('.video').first();
  await first.locator('.video-media [data-action=reader]').waitFor();
  assert.equal(await first.locator('.open-sidebar').count(),0);
  assert.deepEqual(await first.locator('.identity-row .note-actions button, .destination-action:visible, .more-tools').evaluateAll(items=>items.map(el=>
    el.dataset.action || el.getAttribute('aria-label'))),
    ['reader','raindrop','downie','Open Scratchpad','Chat with video','More actions for Photography lesson 1']);
  const more = first.locator('.summary-footer .more-tools');
  await more.press('Enter');
  await page.keyboard.press('Tab');
  assert.ok(await first.locator('[data-key=regenerate] .run-action:focus').count());
  // Finishing another summary refreshes the grid while a menu can be in use.
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,old=>({...old,summary:'Finished in the background.'}));
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },ids[1]);
  await page.getByText('Finished in the background.').waitFor();
  assert.ok(await first.locator('[data-key=regenerate] .run-action:focus').count());
  await first.locator('.card-tools .rate').getByRole('button',{name:'Useful'}).click();
  await first.locator('.card-tools .rate [aria-pressed=true]').waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await more.evaluate(el=>el===document.activeElement));
  assert.deepEqual(await first.locator('.summary-actions > button').allInnerTexts(),['More','Regenerate','Archive','Delete']);
  const bin = first.locator('.filing-actions').getByRole('button',{name:'Delete summary'});
  for (const modifiers of [[],['Shift']]) {
    await bin.click({modifiers});
    await page.locator('#confirm[open] [value=cancel]').click();
    assert.equal(await page.locator('.video').count(),8);
  }
  await bin.click({modifiers:['Meta']});
  await page.waitForFunction(()=>document.querySelector('#total').textContent==='7');
  assert.ok(await page.locator('#confirm').isHidden());
  assert.deepEqual(await worker.evaluate(async()=> (await MVSLuna.storage(indexedDB)()).map(r=>r.id).sort()),ids.slice(1));
});

test('Summaries player keeps the thumbnail and title geometry in each layout and Review', async t => {
  const {page, worker} = await reviewFixture(t,{review:false});
  await page.waitForLoadState('networkidle');
  const warnings = [];
  page.on('console',message=>{
    if (/allowfullscreen/i.test(message.text())) warnings.push(message.text());
  });
  t.after(() => worker.evaluate(() => chrome.storage.local.remove('summariesColumns')));
  await page.route('https://www.youtube.com/embed/**',route => route.fulfill({contentType:'text/html',
    body:'<body style="background:#1e242a;color:white"><button>Play</button></body>'}));
  const geometry = root => root.evaluate(node => {
    const rect = selector => node.querySelector(selector).getBoundingClientRect();
    const media = rect('.video-media'), title = rect('h2, .review-title');
    const controls = [...node.querySelectorAll('.player-heading .expand-video,.player-heading .theatre-video')];
    return [media.width,media.height,title.top-media.top,title.width,title.height,
      ...controls.map(button=>button.getBoundingClientRect().left-media.left)];
  });
  async function check(root) {
    await root.locator('.thumbnail-link').waitFor();
    const library = await root.evaluate(el=>el.matches('.video'));
    const media = root.locator('.video-media');
    if (library) {
      await media.scrollIntoViewIfNeeded();
      await page.mouse.move(0,0);
      assert.ok(await media.evaluate(el=>{
        const rect = selector=>el.querySelector(selector).getBoundingClientRect();
        const saves = rect('.destination-actions'), badge = rect('.duration-badge');
        const bounds = el.getBoundingClientRect();
        return saves.left > bounds.left && saves.top > bounds.top && saves.bottom < badge.top &&
          badge.bottom < bounds.bottom && rect('.thumbnail-link span').right < badge.left &&
          !el.querySelector('.queue-video,.filing-actions,.expand-video,.theatre-video') &&
          [...el.querySelectorAll('.thumbnail-actions button')].every(button=>{
            const {x,y,width,height} = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(x+width/2,y+height/2));
          });
      }));
      if (process.env.MVS_TEST_OUTPUT) await media.screenshot({
        path:path.join(process.env.MVS_TEST_OUTPUT,'thumbnail-'+page.viewportSize().width+'.png')});
    } else assert.equal(await media.locator('.thumbnail-actions').count(),0);
    const before = await geometry(root);
    await root.locator('.thumbnail-link').click();
    await root.locator('iframe').waitFor();
    assert.equal(await media.locator('.thumbnail-actions').count(),0);
    if (library) {
      assert.equal(await root.locator('.video-actions .thumbnail-actions button:visible').count(),3);
      assert.equal(await root.locator('.player-heading .player-close + .expand-video + .theatre-video').count(),1);
      assert.ok(await root.locator('.context-row .queue-video').isVisible());
      assert.ok(await root.evaluate(card=>card.scrollWidth<=card.clientWidth+1));
    }
    assert.ok(await root.frameLocator('iframe').getByText('Play',{exact:true}).evaluate(el=>el.ownerDocument.fullscreenEnabled));
    assert.deepEqual(warnings,[]);
    assert.deepEqual(await geometry(root),before);
    assert.equal(await root.getByText('Open on YouTube',{exact:false}).count(),0);
    assert.ok((await root.locator('iframe').boundingBox()).height>=200);
    await root.getByRole('button',{name:'Close player'}).click();
    assert.deepEqual(await geometry(root),before);
    if (library) {
      await page.mouse.move(0,0);
      await page.keyboard.press('Tab');
      assert.ok(await media.locator('[data-action=reader]:focus').evaluate(button=>
        getComputedStyle(button.closest('.destination-actions')).opacity==='1'));
    }
  }
  for (const [width,columns] of [[1200,2],[1020,3],[1200,1],[320,2]]) {
    await page.setViewportSize({width,height:800});
    await chooseLayout(page,columns);
    await check(page.locator('.video').nth(1));
  }
  await page.setViewportSize({width:1200,height:800});
  const first = page.locator('.video').first();
  await first.locator('.video-media').evaluate(el => scrollBy(0,el.getBoundingClientRect().top+60));
  const before = await page.evaluate(()=>scrollY);
  const label = await first.locator('.thumbnail-link span').boundingBox();
  await page.mouse.click(label.x+label.width/2,label.y+label.height/2);
  await first.locator('iframe').waitFor();
  assert.equal(await page.evaluate(()=>scrollY),before,'the Watch here button should preserve scroll position');
  await first.locator('.player-close').click();
  await page.click('#review');
  await check(page.locator('.review-details'));
});

async function checkTimestampLink(link) {
  await link.hover();
  assert.deepEqual(await link.evaluate(el => {
    const style = getComputedStyle(el);
    return [style.textDecorationLine,style.cursor];
  }),['none','pointer']);
}

// A short, seekable audio track in a real video element, without loading external media.
const seekableMedia = seconds=>`<div id="movie_player"><video class="html5-main-video" muted></video></div><script>
  const samples = 8000*${seconds};
  const bytes = new Uint8Array(44+samples).fill(128,44);
  const header = new DataView(bytes.buffer);
  const tag = (at,text)=>bytes.set(new TextEncoder().encode(text),at);
  tag(0,'RIFF'); tag(8,'WAVEfmt '); tag(36,'data');
  for (const [at,value] of [[4,36+samples],[16,16],[24,8000],[28,8000],[40,samples]]) header.setUint32(at,value,true);
  for (const [at,value] of [[20,1],[22,1],[32,1],[34,8]]) header.setUint16(at,value,true);
  const video = document.querySelector('video');
  video.src = URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
  video.onloadedmetadata = ()=>video.dataset.ready='yes';
</script>`;
const seekable = seekableMedia(20);

async function queueFixture(t,{delay=0,autoplay=true}={}) {
  const {page,ids,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['summariesQueue','summariesQueueDelay','summariesQueueAutoplay'])));
  if (!autoplay) await worker.evaluate(()=>chrome.storage.local.set({summariesQueueAutoplay:false}));
  if (delay !== null) await worker.evaluate(value=>chrome.storage.local.set({summariesQueueDelay:value}),delay);
  await page.waitForLoadState('networkidle');
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',
    body:seekable+`<button onclick="video.play()">Play video</button><script>
      if (new URL(location).searchParams.get('autoplay')==='1') video.play();
    </script>`}));
  const card = i=>page.locator('.video').filter({has:page.locator('h2 a[href*="?v='+ids[i]+'"]')});
  const add = i=>card(i).getByRole('button',{name:'Add to queue'}).click();
  const video = i=>card(i).frameLocator('iframe').locator('video[data-ready]');
  const menu = page.locator('#play-queue');
  const order = ()=>menu.locator('.action-choice').evaluateAll(rows=>rows.map(row=>row.dataset.key));
  return {page,worker,ids,card,add,video,menu,order};
}

async function scrollForMore(page,count) {
  await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
  await page.waitForFunction(n=>document.querySelectorAll('.videos .video').length===n,count);
}

test('Summaries appends batches without replacing existing players and resets the feed on search',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false,extra:19});
  await page.waitForLoadState('networkidle');
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable}));
  const links = ()=>page.locator('.video h2 a').evaluateAll(nodes=>nodes.map(a=>new URL(a.href).searchParams.get('v')));
  assert.deepEqual(await links(),ids.slice(0,12));
  await page.locator('.thumbnail-link').first().click();
  const video = await page.frameLocator('iframe').locator('video[data-ready]').elementHandle();
  await video.evaluate(v=>v.play());
  await scrollForMore(page,24);
  assert.deepEqual(await links(),ids.slice(0,24));
  await scrollForMore(page,27);
  assert.deepEqual(await links(),ids);
  assert.ok(await video.evaluate(v=>v.isConnected && !v.paused));
  await page.fill('#query','dusk');
  assert.equal(await page.innerText('#total'),'1 of 27');
  await page.fill('#query','');
  assert.deepEqual(await links(),ids.slice(0,12));
  assert.ok(await video.evaluate(v=>v.isConnected && !v.paused));
  assert.equal(await page.locator('.pagination').count(),0);
});

test('Summaries filtering keeps the playing frame and advances its queue outside the results',async t=>{
  const {page,card,video,add} = await queueFixture(t);
  await card(0).locator('.thumbnail-link').click();
  const current = await video(0).elementHandle();
  await current.evaluate(v=>v.play());
  await add(2);
  await page.fill('#query','dusk');
  assert.equal(await card(0).locator('iframe').count(),1);
  assert.ok(await current.evaluate(v=>v.isConnected && !v.paused));
  assert.equal(await page.innerText('#total'),'1 of 8');
  assert.ok(await card(0).getByText('Outside current filters').isVisible());
  await chooseStatus(page,'watched');
  assert.equal(await page.innerText('#total'),'0 of 8');
  assert.equal(await page.innerText('#review'),'Review 8 videos');
  assert.ok(await current.evaluate(v=>v.isConnected && !v.paused));
  await current.evaluate(v=>{v.currentTime=v.duration;});
  await video(2).waitFor();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle').hidden);
  await card(2).locator('.expand-video').click();
  assert.ok(await video(2).evaluate(v=>!v.paused));
  await card(2).locator('.player-close').click();
  await page.locator('#empty').waitFor();
  assert.equal(await page.locator('.video').count(),0);
});

test('Summaries queue filters both tabs by multiple categories and lists without disturbing other positions',async t=>{
  const {page,worker,ids,menu,order,add,video,card} = await queueFixture(t);
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    const second = (await db.library({name:'Later'})).id;
    for (const [i,id] of ids.entries()) await db(id,row=>({...row,
      topic:['travel','design','design','science',''][i],
      lists:i===2 ? [] : [i===3 ? second : 'shortlist'],watching:true,resumeSeconds:10,resumeDuration:100,lastPlayedAt:i}));
  },ids.slice(0,5));
  t.after(()=>worker.evaluate(async ()=>{
    const db = MVSLuna.storage(indexedDB);
    const {id,revision} = (await db.library()).lists.find(list=>list.name==='Later');
    await db.library({id,revision,remove:true});
  }));
  await page.reload();
  for (const i of [0,1,2,3]) await add(i);
  await page.fill('#query','dusk');
  await page.setViewportSize({width:320,height:480});
  await page.click('#queue-toggle');
  const filter = menu.getByRole('button',{name:'Filter queue'});
  const panel = menu.getByRole('dialog',{name:'Queue filters'});
  const check = name=>panel.getByRole('checkbox',{name,exact:true}).check();
  const remove = name=>menu.getByRole('button',{name:'Remove '+name}).click();
  assert.equal(await menu.locator('.queue-filter-pill').count(),0);
  await filter.click();
  await check('Design');
  assert.deepEqual(await order(),[ids[1],ids[2]]);
  await check('Science');
  assert.deepEqual(await order(),ids.slice(1,4));
  await check('Shortlist');
  assert.deepEqual(await order(),[ids[1]]);
  await check('Later');
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue-choices.png')});
  await panel.getByText('Done').click();
  assert.equal(await menu.locator('.queue-filter-pill').count(),4);
  assert.deepEqual(await order(),[ids[1],ids[3]]);
  assert.equal(await menu.locator('#in-progress-tab span').innerText(),'2');
  assert.match(await menu.locator('.queue-remaining').innerText(),/^2 videos · /);
  assert.ok(await menu.evaluate(el=>el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight));
  if (process.env.MVS_TEST_OUTPUT) await menu.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue-filtered.png')});
  await menu.locator('#in-progress-tab').click();
  assert.deepEqual(await menu.locator('.queue-resume').evaluateAll(rows=>rows.map(r=>r.dataset.key)),[ids[3],ids[1]]);
  await menu.locator('#up-next-tab').click();
  await menu.locator('.move-action').first().press('End');
  assert.deepEqual(await order(),[ids[3],ids[1]]);
  await remove('list filter · Later');
  assert.deepEqual(await order(),[ids[1]]);
  await filter.click();
  await panel.getByText('Clear all').click();
  assert.deepEqual(await order(),[ids[0],ids[3],ids[2],ids[1]]);
  for (const name of ['Science','Design','Later','Shortlist']) await check(name);
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await menu.locator('.primary').click();
  await video(3).evaluate(v=>{v.currentTime=v.duration;});
  await video(1).waitFor();
  await page.waitForFunction(()=>document.querySelector('#up-next-tab span').textContent==='0');
  await video(1).evaluate(v=>{v.currentTime=v.duration;});
  await card(1).locator('progress[aria-valuetext=Watched]').waitFor({state:'attached'});
  assert.equal(await page.textContent('#queue-toggle span'),'0/2');
  assert.equal(await card(0).locator('iframe').count(),0);
  await page.click('#queue-toggle');
  assert.ok(await menu.locator('#up-next .queue-empty').isVisible());
  assert.ok(await menu.locator('.primary').isHidden());
  await remove('list filter · Later');
  await remove('list filter · Shortlist');
  assert.deepEqual(await order(),[ids[2]]);
  await menu.locator('.clear-queue').click();
  await menu.locator('.destructive').click();
  await remove('category filter · Science');
  await remove('category filter · Design');
  assert.deepEqual(await order(),[ids[0]]);
  assert.equal(await page.inputValue('#query'),'dusk');
});

test('Summaries queue keeps In progress sorted by actual play, separately from Up next and the grid',async t=>{
  const {page,worker,ids,menu,card,order,video} = await queueFixture(t,{autoplay:false});
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const [i,id] of ids.entries()) await db(id,row=>({...row,watching:true,
      resumeSeconds:i===4 ? 4 : 8+i,resumeDuration:100,lastPlayedAt:i<2 ? undefined : i,
      watched:i===5,archived:i===6}));
  },ids.slice(0,7));
  await page.reload();
  await page.fill('#query','dusk');
  await page.click('#queue-toggle');
  const progress = menu.locator('#in-progress');
  const rows = progress.locator('li');
  const recent = ()=>rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.key));
  const initial = [ids[3],ids[2],ids[0],ids[1]];
  assert.deepEqual(await recent(),initial);
  assert.equal(await rows.first().locator('.queue-time').innerText(),'0:11 / 1:40');
  assert.equal(await menu.locator('.move-action').count(),0);
  assert.ok(await menu.locator('.clear-queue').isHidden());
  if (process.env.MVS_TEST_OUTPUT) await menu.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue-progress.png')});
  await rows.first().getByRole('button',{name:'Add to queue'}).click();
  assert.equal(await page.innerText('#queue-toggle span'),'1');
  assert.deepEqual(await recent(),initial);
  await menu.locator('#in-progress-tab').press('ArrowLeft');
  assert.deepEqual(await order(),[ids[3]]);
  assert.match(await menu.locator('.queue-remaining').innerText(),/^1 video · /);
  await menu.locator('#up-next-tab').press('ArrowRight');
  assert.equal(await rows.first().locator('.queue-video').innerText(),'1');
  const playback = fields=>page.evaluate(async ({id,fields})=>{
    const row = (await MVSSummaryClient.send('list')).items.find(row=>row.id===id);
    return MVSSummaryClient.send('playback',{pageUrl:row.videoUrl,savedAt:row.savedAt,...fields});
  },{id:ids[0],fields});
  await playback({watching:true});
  await progress.locator('li:first-child[data-key="'+ids[0]+'"]').waitFor();
  await playback({resumeSeconds:95,resumeDuration:100,nearEnd:true});
  await progress.locator('[data-key="'+ids[0]+'"]').waitFor({state:'detached'});
  assert.deepEqual(await recent(),[ids[3],ids[2],ids[1]]);
  await rows.nth(1).locator('.run-action').click();
  await video(2).waitFor();
  assert.equal(new URL(await card(2).locator('iframe').getAttribute('src')).searchParams.get('start'),'10');
  assert.ok(await video(2).evaluate(v=>v.paused));
  assert.equal(await page.inputValue('#query'),'dusk');
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[3]]);
  await menu.locator('.clear-queue').click();
  await menu.locator('.destructive').click();
  await page.click('#queue-toggle');
  assert.deepEqual(await recent(),[ids[3],ids[2],ids[1]]);
});

test('Summaries queue can include hidden lists even with no visible unfinished videos',async t=>{
  const {page,worker,ids,menu} = await queueFixture(t);
  const hidden = await hiddenList(t,worker,'Later');
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesQueueIncludeHidden')));
  await worker.evaluate(async ({hidden,id})=>{
    await MVSLuna.storage(indexedDB)(id,row=>({...row,watching:true,resumeSeconds:5,resumeDuration:100,
      lists:['shortlist',hidden]}));
  },{hidden,id:ids[1]});
  await page.reload();
  await page.setViewportSize({width:320,height:420});
  await page.click('#queue-toggle');
  const control = menu.getByRole('checkbox',{name:'Include hidden lists'});
  const row = menu.locator('.queue-resume');
  assert.ok(!await control.isChecked());
  assert.equal(await row.count(),0);
  await page.evaluate(()=>{
    const storage = chrome.storage.local, set = storage.set.bind(storage);
    storage.set = data=>{
      if (!('summariesQueueIncludeHidden' in data)) return set(data);
      storage.set = set;
      return Promise.reject(new Error('Storage unavailable'));
    };
  });
  await control.click();
  await page.locator('#error-toast').getByText('Couldn’t save the hidden lists setting.').waitFor();
  assert.ok(!await control.isChecked());
  assert.equal(await row.count(),0);
  await control.click();
  await row.waitFor();
  assert.ok(await page.locator('#error-toast').isHidden());
  assert.equal(await row.getAttribute('data-key'),ids[1]);
  assert.ok(await menu.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
  if (process.env.MVS_TEST_OUTPUT) await menu.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue-progress-narrow.png')});
  await page.reload();
  await page.click('#queue-toggle');
  assert.ok(await control.isChecked());
  assert.equal(await row.count(),1);
  await menu.getByRole('button',{name:'Filter queue'}).click();
  await menu.getByRole('checkbox',{name:'Later'}).check();
  await menu.getByText('Done',{exact:true}).click();
  assert.equal(await page.textContent('#queue-toggle span'),'');
  await worker.evaluate(()=>chrome.storage.local.set({summariesQueueIncludeHidden:false}));
  await row.waitFor({state:'detached'});
  await menu.getByRole('button',{name:'Remove list filter · Later'}).click();
  assert.equal(await row.count(),0);
  assert.ok(!await control.isChecked());
  assert.equal(await page.innerText('#total'),'7 of 8');
});

test('Summaries queue lets you switch unfinished videos without building an autoplay queue',async t=>{
  const {page,ids,video,card,menu,worker} = await queueFixture(t);
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,row=>({...row,watching:true,resumeSeconds:7,resumeDuration:20}));
  },ids[1]);
  await page.reload();
  await card(0).locator('.thumbnail-link').click();
  await video(0).evaluate(async v=>{await v.play();v.pause();v.currentTime=6;});
  await page.waitForFunction(()=>document.querySelector('#in-progress-tab span').textContent==='2');
  await page.click('#queue-toggle');
  await menu.locator('.queue-resume .run-action').last().click();
  await video(1).waitFor();
  assert.equal(new URL(await card(1).locator('iframe').getAttribute('src')).searchParams.get('start'),'7');
  assert.equal(await card(0).locator('iframe').count(),0);
  await video(1).evaluate(async v=>{await v.play();v.currentTime=v.duration;});
  await card(1).locator('progress[aria-valuetext=Watched]').waitFor();
  await page.click('#queue-toggle');
  assert.equal(await menu.locator('.queue-resume').getAttribute('data-key'),ids[0]);
  assert.equal(await page.textContent('#queue-toggle span'),'');
  assert.equal(await card(0).locator('iframe').count(),0);
});

test('Summaries restores the queue after closing the tab and shares changes across open tabs',async t=>{
  const {page,ids,add,menu} = await queueFixture(t);
  const url = page.url();
  for (const i of [0,1,2]) await add(i);
  await page.click('#queue-toggle');
  await menu.locator('.move-action').last().press('ArrowUp');
  await page.close();
  async function reopen() {
    const tab = await context.newPage();
    tab.setDefaultTimeout(5000);
    await tab.goto(url);
    await tab.locator('.videos .video').first().waitFor();
    return tab;
  }
  const next = await reopen();
  assert.ok(await next.isVisible('#queue-toggle'));
  await next.click('#queue-toggle');
  assert.deepEqual(await next.locator('#play-queue .action-choice').evaluateAll(rows=>rows.map(row=>row.dataset.key)),
    [ids[0],ids[2],ids[1]]);
  assert.equal(await next.locator('iframe').count(),0);
  const other = await reopen();
  await other.click('#queue-toggle');
  await other.locator('#play-queue .remove-queued').first().click();
  await next.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='2');
  await other.getByRole('button',{name:'Clear queue'}).click();
  await other.getByRole('button',{name:'Clear',exact:true}).click();
  await next.locator('#queue-toggle').waitFor({state:'hidden'});
  await other.close();
  await next.close();
  const empty = await reopen();
  assert.ok(await empty.isHidden('#queue-toggle'));
  await empty.close();
});

test('Summaries upgrades an old tab queue once and never revives a cleared or replaced save',async t=>{
  const {page,worker,ids,order} = await queueFixture(t);
  const entries = await worker.evaluate(async ids=>{
    const rows = await MVSLuna.storage(indexedDB)();
    return ids.map(id=>({id,savedAt:rows.find(row=>row.id===id).savedAt}));
  },ids.slice(0,2));
  const priorQueue = [entries[1],entries[1],{...entries[0],savedAt:entries[0].savedAt-1}];
  const reloadLegacyTab = async ()=>{
    await page.evaluate(data=>sessionStorage.setItem('summariesQueue',JSON.stringify(data)),priorQueue);
    await page.reload();
    await page.locator('.videos .video').first().waitFor();
  };
  await reloadLegacyTab();
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[1]]);
  const saved = ()=>worker.evaluate(async()=> (await chrome.storage.local.get('summariesQueue')).summariesQueue);
  assert.deepEqual(await saved(),[entries[1]]);
  await page.locator('#play-queue .remove-queued').click();
  await reloadLegacyTab();
  assert.ok(await page.isHidden('#queue-toggle'));
  assert.deepEqual(await saved(),[]);
});

test('Summaries shares autoplay across new library, theatre and Review players without restarting an open video',async t=>{
  const {page,worker,card,video,add,menu} = await queueFixture(t);
  const options = await context.newPage();
  options.setDefaultTimeout(5000);
  await options.goto(new URL('options.html#summaries',worker.url()).href);
  const setting = options.getByRole('checkbox',{name:'Autoplay videos in Summaries'});
  assert.ok(await setting.isChecked());
  assert.match(await options.innerText('#summaries-autoplay-hint'),/watch history.*Play button/);
  const player = card(0).locator('iframe');
  await page.bringToFront();
  await card(0).locator('.thumbnail-link').click();
  const running = await video(0).elementHandle();
  assert.ok(await running.evaluate(v=>!v.paused));
  assert.ok((await player.getAttribute('allow')).includes('autoplay'));
  await add(2);
  await setting.uncheck();
  await page.locator('.queue-autoplay[aria-checked=false]').waitFor({state:'attached'});
  assert.ok(await running.evaluate(v=>v.isConnected && !v.paused));
  await card(0).locator('.player-close').click();
  await card(1).locator('.verdict a').click();
  const embed = new URL(await card(1).locator('iframe').getAttribute('src'));
  assert.equal(embed.searchParams.get('start'),'62');
  assert.equal(embed.searchParams.has('autoplay'),false);
  assert.ok(await video(1).evaluate(v=>v.paused));
  await page.reload();
  await card(1).locator('.expand-video').click();
  assert.ok(await video(1).evaluate(v=>v.paused));
  await page.keyboard.press('Escape');
  await card(1).locator('.player-close').click();
  await page.click('#review');
  await page.click('#reviewer .thumbnail-link');
  const review = page.frameLocator('#reviewer iframe').locator('video[data-ready]');
  assert.ok(await review.evaluate(v=>v.paused));
  await page.click('#reviewer .player-close');
  await page.keyboard.press('Escape');
  await page.click('#queue-toggle');
  await menu.getByRole('switch',{name:'Autoplay videos in Summaries'}).click();
  await page.keyboard.press('Escape');
  await options.locator('#summaries-autoplay:checked').waitFor({state:'attached'});
  await card(1).locator('h2 a').click();
  assert.ok(await video(1).evaluate(v=>!v.paused));
  await page.keyboard.press('Escape');
  await card(1).locator('.player-close').click();
  await page.click('#review');
  await page.click('#reviewer .thumbnail-link');
  assert.ok(await review.evaluate(v=>!v.paused));
});

test('Summaries queue waits for YouTube Play and keeps finished actions until a choice with autoplay off',async t=>{
  const {page,worker,ids,card,add,menu,order,video} = await queueFixture(t,{delay:1,autoplay:false});
  for (const i of [0,1,2,3]) await add(i);
  const check = async i=>{
    await video(i).waitFor();
    const frame = card(i).locator('iframe');
    assert.equal(new URL(await frame.getAttribute('src')).searchParams.has('autoplay'),false);
    assert.ok(!(await frame.getAttribute('allow')).includes('autoplay'));
    assert.ok(await video(i).evaluate(v=>v.paused));
    await page.click('#queue-toggle');
    assert.deepEqual(await order(),ids.slice(i,4));
    await page.keyboard.press('Escape');
    await card(i).frameLocator('iframe').getByText('Play video').click();
    await page.waitForFunction(count=>document.querySelector('#queue-toggle span').textContent===String(count),3-i);
  };
  await page.click('#queue-toggle');
  await menu.locator('.run-action').first().click();
  await check(0);
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const next = page.locator('#queue-countdown .primary');
  await next.waitFor();
  await page.waitForTimeout(1300);
  assert.equal(await card(1).locator('iframe').count(),0);
  assert.equal(await next.innerText(),'Open next');
  await next.click();
  await check(1);
  await worker.evaluate(()=>chrome.storage.local.set({summariesQueueDelay:0}));
  await video(1).evaluate(v=>{v.currentTime=v.duration;});
  await page.locator('#queue-countdown .queue-archive').click();
  await check(2);
  await video(2).evaluate(v=>{v.currentTime=v.duration;});
  await page.locator('#queue-countdown .primary').click();
  await video(3).waitFor();
  assert.ok(await video(3).evaluate(v=>v.paused));
  await worker.evaluate(()=>chrome.storage.local.set({summariesQueueAutoplay:true}));
  await page.click('#queue-toggle');
  await menu.getByText('Play queue',{exact:true}).click();
  await page.locator('#queue-toggle').waitFor({state:'hidden'});
  assert.ok(await video(3).evaluate(v=>!v.paused));
});

test('Summaries queue carries the last speed through Archive and Delete while still waiting for Play',async t=>{
  const {page,card,add,menu,video} = await queueFixture(t,{autoplay:false});
  for (const i of [0,1,2,3]) await add(i);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  const play = async i=>{
    await card(i).frameLocator('iframe').getByText('Play video').click();
    await card(i).locator('.queue-video[aria-description="Playing from queue"]').waitFor();
  };
  const end = i=>video(i).evaluate(v=>{v.currentTime=v.duration;});
  const panel = page.locator('#queue-countdown');
  await play(0);
  await video(0).evaluate(v=>{v.playbackRate=2;});
  await end(0);
  await panel.waitFor();
  // The finished embed can reset while the viewer decides what to do.
  await video(0).evaluate(v=>{v.playbackRate=1;});
  await panel.locator('.queue-archive').click();
  assert.deepEqual(await video(1).evaluate(v=>[v.paused,v.playbackRate]),[true,2]);
  await page.click('#queue-toggle');
  assert.match(await menu.locator('.queue-remaining').innerText(),/remaining at 2×$/);
  await page.keyboard.press('Escape');
  // Loading the real stream can reset a preloaded poster's live rate.
  await video(1).evaluate(v=>v.load());
  await play(1);
  assert.equal(await video(1).evaluate(v=>v.playbackRate),2);
  await page.keyboard.press('Shift+<');
  assert.equal(await video(1).evaluate(v=>v.playbackRate),1.75);
  await end(1);
  await panel.locator('.queue-delete').click();
  await page.click('#confirm [value=delete]');
  assert.deepEqual(await video(2).evaluate(v=>[v.paused,v.playbackRate]),[true,1.75]);
  // A new choice before pressing Play wins, including a return to normal speed.
  await video(2).evaluate(v=>{v.playbackRate=1;});
  await play(2);
  assert.equal(await video(2).evaluate(v=>v.playbackRate),1);
  await end(2);
  await panel.locator('.primary').click();
  assert.deepEqual(await video(3).evaluate(v=>[v.paused,v.playbackRate]),[true,1]);
});

test('Summaries queue autoplay carries the selected speed past a hover preview, only until the player closes',async t=>{
  const {page,card,add,video,menu} = await queueFixture(t);
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(v=>{v.playbackRate=2.25;});
  await video(0).hover();
  assert.equal(await video(0).evaluate(v=>v.playbackRate),1);
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  await card(1).locator('.queue-video[aria-description="Playing from queue"]').waitFor();
  assert.equal(await video(1).evaluate(v=>v.playbackRate),2.25);
  await card(1).locator('.player-close').click();
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  assert.equal(await video(1).evaluate(v=>v.playbackRate),1);
});

test('Summaries queue keeps the speed when an Up next timeline reuses a loaded poster',async t=>{
  const {page,card,add,video,menu} = await queueFixture(t,{autoplay:false});
  await card(1).locator('.thumbnail-link').click();
  const waiting = await video(1).elementHandle();
  await card(0).locator('.thumbnail-link').click();
  await video(0).evaluate(async v=>{await v.play(); v.playbackRate=1.75;});
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.action-choice .timeline-track').click();
  await card(1).locator('.queue-video[aria-description="Playing from queue"]').waitFor();
  assert.deepEqual(await waiting.evaluate(v=>[v.isConnected,v.paused,v.playbackRate]),[true,false,1.75]);
});

test('Summaries queue waits through a late player and pre-roll, then leaves later rate changes alone',async t=>{
  const {page,card,add,menu,video} = await queueFixture(t,{autoplay:false});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(async v=>{await v.play(); v.playbackRate=1.5;});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',
    body:`<button class="ytp-large-play-button">Play</button>
      <template>${seekable.replace('id="movie_player"','id="movie_player" class="ad-showing"')}</template>
      <script>
        document.querySelector('button').onclick = ()=>{
          document.body.append(document.querySelector('template').content.cloneNode(true));
          document.querySelector('video').play();
        };
      </script>`}));
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  await page.locator('#queue-countdown .primary').click();
  const embed = card(1).frameLocator('iframe');
  await embed.getByText('Play').click();
  assert.equal(await video(1).evaluate(v=>v.playbackRate),1);
  await video(1).evaluate(async v=>{
    v.pause();
    v.closest('#movie_player').classList.remove('ad-showing');
    await v.play();
  });
  await card(1).locator('.queue-video[aria-description="Playing from queue"]').waitFor();
  assert.deepEqual(await video(1).evaluate(v=>[v.playbackRate,v.defaultPlaybackRate]),[1.5,1]);
  await video(1).evaluate(async v=>{v.pause(); v.playbackRate=1.25; await v.play();});
  assert.equal(await video(1).evaluate(v=>v.playbackRate),1.25);
});

test('Summaries queue autoplay switch syncs both ways with Settings without changing the queue',async t=>{
  const {page,worker,add,menu,order,ids} = await queueFixture(t,{autoplay:false});
  const options = await context.newPage();
  t.after(()=>options.close());
  options.setDefaultTimeout(5000);
  await options.goto(new URL('options.html#summaries',worker.url()).href);
  await page.bringToFront();
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  const control = menu.getByRole('switch',{name:'Autoplay videos in Summaries'});
  const check = async enabled=>{
    const state = enabled ? 'on' : 'off';
    await menu.locator('[role=switch][aria-checked='+enabled+']').waitFor();
    assert.equal(await control.getAttribute('title'),'Autoplay '+state+' for all Summaries videos');
    assert.equal(await menu.locator('.primary').innerText(),enabled ? 'Play queue' : 'Open first video');
    assert.equal(await menu.locator('.run-action').first().getAttribute('aria-label'),
      (enabled ? 'Play ' : 'Open ')+'Photography lesson 1');
    assert.deepEqual(await order(),ids.slice(0,2));
    assert.equal(await page.locator('iframe').count(),0);
  };
  await check(false);
  if (process.env.MVS_TEST_OUTPUT) await menu.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'autoplay-off.png')});
  await control.click();
  await check(true);
  if (process.env.MVS_TEST_OUTPUT) await menu.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'autoplay-on.png')});
  await options.locator('#summaries-autoplay:checked').waitFor({state:'attached'});
  await options.bringToFront();
  await options.uncheck('#summaries-autoplay');
  await page.bringToFront();
  if (!await menu.isVisible()) await page.click('#queue-toggle');
  await check(false);
  await page.setViewportSize({width:320,height:600});
  const rect = await control.boundingBox();
  const clear = await menu.getByRole('button',{name:'Clear queue'}).boundingBox();
  assert.ok(rect.x+rect.width<=320 && rect.y+rect.height<=clear.y && clear.x+clear.width<=320);
  await control.press('Space');
  await check(true);
  await page.reload();
  await page.click('#queue-toggle');
  await check(true);
});

test('Summaries queue keeps its playback mode when saving autoplay fails and allows retry',async t=>{
  const {page,add,menu} = await queueFixture(t,{autoplay:false});
  await add(0);
  await page.click('#queue-toggle');
  const control = menu.getByRole('switch',{name:'Autoplay videos in Summaries'});
  await page.evaluate(()=>{
    const storage = chrome.storage.local, set = storage.set.bind(storage);
    storage.set = data=>{
      if (!('summariesQueueAutoplay' in data)) return set(data);
      storage.set = set;
      return Promise.reject(new Error('Storage unavailable'));
    };
  });
  await control.click();
  const error = page.locator('#error-toast').getByText('Couldn’t save the autoplay setting.');
  await error.waitFor();
  assert.equal(await control.getAttribute('aria-checked'),'false');
  assert.equal(await menu.locator('.primary').innerText(),'Open first video');
  await control.click();
  await menu.getByText('Play queue',{exact:true}).waitFor();
  assert.ok(await error.isHidden());
});

test('Summaries queue stops the countdown when autoplay is switched off and can restart it',async t=>{
  const {page,card,add,menu,video} = await queueFixture(t,{delay:2});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const next = page.locator('#queue-countdown .primary');
  await page.click('#queue-toggle');
  const control = menu.getByRole('switch',{name:'Autoplay videos in Summaries'});
  await next.getByText('Play next · 1s').waitFor();
  await control.click();
  await next.getByText('Open next',{exact:true}).waitFor();
  await page.waitForTimeout(1200);
  assert.equal(await card(1).locator('iframe').count(),0);
  assert.ok(await page.locator('#queue-countdown .queue-delete').isVisible());
  await control.click();
  await next.getByText('Play next · 2s').waitFor();
  await video(1).waitFor();
});

test('Summaries queue keeps its order across reload and search, and only consumes videos that start',async t=>{
  const {page,ids,card,add,menu,order,video} = await queueFixture(t);
  for (const i of [0,1,2]) await add(i);
  await card(1).getByRole('button',{name:'Remove from queue'}).click();
  assert.equal(await page.locator('iframe').count(),0);
  await page.click('#queue-toggle');
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue.png')});
  await menu.locator('.move-action').last().press('ArrowUp');
  assert.deepEqual(await order(),[ids[2],ids[0]]);
  await page.reload();
  await page.fill('#query','dusk');
  await card(2).waitFor({state:'detached'});
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[2],ids[0]]);
  await menu.getByRole('button',{name:'Play queue',exact:true}).click();
  await video(2).waitFor();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle').textContent.includes('1'));
  assert.equal(await video(2).evaluate(v=>v.paused),false);
  assert.ok(await card(2).locator('iframe').evaluate(f=>f.allow.includes('autoplay')));
  assert.equal(await page.inputValue('#query'),'dusk');
  await page.click('#queue-toggle');
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue-expanded.png')});
  const clear = menu.getByRole('button',{name:'Clear queue'});
  await clear.click();
  assert.ok(await menu.locator('.cancel:focus').count());
  await menu.getByRole('button',{name:'Cancel'}).click();
  assert.deepEqual(await order(),[ids[0]]);
  await clear.click();
  await page.keyboard.press('Escape');
  assert.ok(await clear.isVisible());
  await clear.click();
  await page.mouse.click(10,10);
  await menu.waitFor({state:'hidden'});
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[0]]);
  await clear.click();
  await menu.getByRole('button',{name:'Clear',exact:true}).click();
  assert.ok(await menu.isHidden());
  assert.equal(await video(2).evaluate(v=>v.paused),false);
  await page.reload();
  await page.locator('.video').first().waitFor();
  // The playing clip can cross 5% during the confirmation steps. That
  // keeps In progress available even though the saved queue is empty.
  assert.deepEqual(await page.evaluate(async ()=>(await chrome.storage.local.get('summariesQueue')).summariesQueue),[]);
  assert.equal(await page.textContent('#up-next-tab span'),'0');
  assert.equal(await page.isHidden('#queue-toggle'),await page.textContent('#in-progress-tab span')==='0');
});

test('Summaries queue ignores an unrelated ending, keeps blocked playback and drops deleted saves',async t=>{
  const {page,worker,ids,card,add,video,order,menu} = await queueFixture(t);
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable}));
  for (const i of [0,1]) {
    await card(i).locator('.thumbnail-link').click();
    await video(i).evaluate(v=>v.play());
  }
  for (const i of [2,3,4]) await add(i);
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  await page.waitForFunction(()=>document.querySelector('.video progress').value===1);
  assert.equal(await page.locator('iframe').count(),2);
  assert.ok(await card(2).locator('.queue-video').isVisible());
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,()=>null);
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },ids[2]);
  await card(2).waitFor({state:'detached'});
  await video(1).evaluate(v=>{v.currentTime=v.duration;});
  await video(3).waitFor();
  assert.equal(await card(1).locator('iframe').count(),0);
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[3],ids[4]]);
  await menu.locator('.remove-queued').last().click();
  assert.deepEqual(await order(),[ids[3]]);
  await page.keyboard.press('Escape');
  await video(3).evaluate(v=>v.play());
  await page.waitForFunction(()=>document.querySelector('#queue-toggle').hidden);
});

test('Summaries keeps the open queue visible while adding or removing videos from cards',async t=>{
  const {page,ids,card,add,menu,order} = await queueFixture(t);
  await add(1);
  assert.ok(await menu.isHidden());
  await page.click('#queue-toggle');
  await menu.evaluate(el=>el.addEventListener('beforetoggle',()=>el.dataset.toggled='yes'));
  await add(0);
  assert.ok(await menu.isVisible());
  assert.deepEqual(await order(),[ids[1],ids[0]]);
  await card(0).locator('.queue-video').click();
  assert.deepEqual(await order(),[ids[1]]);
  assert.equal(await menu.getAttribute('data-toggled'),null);
  await page.mouse.click(5,5);
  await menu.waitFor({state:'hidden'});
});

test('Summaries queue focuses Now playing without restarting playback or advancing the queue',async t=>{
  const {page,ids,card,add,menu,video,order} = await queueFixture(t);
  await add(1);
  await add(2);
  await card(0).locator('.thumbnail-link').click();
  const original = await video(0).elementHandle();
  await original.evaluate(v=>{v.currentTime=6; return v.play();});
  await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
  await page.waitForFunction(()=>scrollY>0);
  const now = menu.locator('.queue-current'), grid = page.locator('.videos');
  const open = async ()=>{
    await page.click('#queue-toggle');
    await now.waitFor();
    assert.deepEqual(await order(),[ids[1],ids[2]]);
  };
  await open();
  await now.locator('.queue-title').click();
  await menu.waitFor({state:'hidden'});
  await card(0).locator('.video-media:focus').waitFor();
  assert.equal((await card(0).locator('iframe').boundingBox()).width,1200);
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused && v.currentTime>=6));
  await original.evaluate(v=>{v.pause(); v.currentTime=8;});
  await grid.evaluate(el=>el.scrollTop=400);
  await open();
  await menu.getByRole('button',{name:/Now playing/}).press('Enter');
  await menu.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.querySelector('.videos').scrollTop===0);
  assert.ok(await card(0).evaluate(el=>el.matches('.focus-video')));
  await page.keyboard.press('t');
  await page.locator('body.theatre-open').waitFor();
  await grid.evaluate(el=>el.scrollTop=el.scrollHeight);
  await open();
  await now.locator('.queue-time').click();
  await menu.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.querySelector('.focus-video iframe').offsetHeight===innerHeight);
  assert.ok(await original.evaluate(v=>v.isConnected && v.paused && v.currentTime===8));
  await page.keyboard.press('t');
  await open();
});

test('Summaries queue previews the whole hovered row without moving the queue or blocking playback',async t=>{
  const {page,ids,add,menu,video} = await queueFixture(t);
  for (const i of [0,2,3,4,1]) await add(i);
  await page.click('#queue-toggle');
  const titles = menu.locator('.queue-title');
  const preview = page.locator('.queue-preview:popover-open');
  const panel = await menu.boundingBox();
  await menu.locator('.move-action').first().hover();
  await preview.waitFor();
  assert.ok((await preview.locator('img').getAttribute('src')).includes('/'+ids[0]+'/'));
  const box = await preview.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width < panel.x);
  const first = await menu.locator('.action-choice').first().boundingBox();
  assert.ok(Math.abs(box.y+box.height/2-first.y-first.height/2) < 2);
  assert.deepEqual(await menu.boundingBox(),panel);
  const image = await preview.elementHandle();
  for (const selector of ['.queue-meta','.queue-progress','.remove-queued']) {
    await menu.locator(selector).first().hover();
    assert.ok(await image.evaluate(el=>el.matches(':popover-open')));
  }
  await menu.locator('.move-action').first().hover();
  await page.mouse.down();
  await preview.waitFor({state:'hidden'});
  await page.mouse.up();
  await menu.locator('header').hover();
  await preview.waitFor({state:'hidden'});

  await page.setViewportSize({width:320,height:420});
  await page.emulateMedia({reducedMotion:'reduce'});
  await titles.last().hover();
  await preview.waitFor();
  assert.ok(await menu.locator('#up-next .queue-scroll').evaluate(el=>el.scrollTop > 0));
  assert.ok((await preview.locator('img').getAttribute('src')).includes('/'+ids[1]+'/'));
  const narrow = await preview.boundingBox(), title = await titles.last().boundingBox();
  assert.ok(narrow.x >= 0 && narrow.x+narrow.width <= 320 && narrow.y >= 0 && narrow.y+narrow.height <= 420);
  assert.ok(narrow.y+narrow.height <= title.y || narrow.y >= title.y+title.height);
  await titles.last().click();
  await video(1).waitFor();
  await preview.waitFor({state:'hidden'});
  await page.click('#queue-toggle');
  await menu.locator('.queue-current strong').hover();
  await preview.waitFor();
  assert.ok((await preview.locator('img').getAttribute('src')).includes('/'+ids[1]+'/'));
  const current = await menu.locator('.queue-current').boundingBox();
  const below = await preview.boundingBox();
  assert.ok(below.y >= current.y+current.height && below.y+below.height <= 420);
  await page.keyboard.press('Escape');
  await menu.waitFor({state:'hidden'});
  await preview.waitFor({state:'hidden'});
});

test('Summaries queue moves a video to either end by button or keyboard and preserves focus',async t=>{
  const {page,ids,card,add,menu,order} = await queueFixture(t);
  for (const i of [0,1,2]) await add(i);
  await page.click('#queue-toggle');
  const rows = menu.locator('.action-choice'), middle = rows.nth(1);
  await middle.hover();
  assert.ok(await rows.first().locator('.queue-top').isDisabled());
  assert.ok(await rows.last().locator('.queue-bottom').isDisabled());
  assert.equal((await middle.boundingBox()).height,72);
  if (process.env.MVS_TEST_OUTPUT) await menu.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue-moves.png')});
  await middle.locator('.queue-top').click();
  assert.deepEqual(await order(),[ids[1],ids[0],ids[2]]);
  await rows.first().locator('.queue-bottom').click();
  assert.deepEqual(await order(),[ids[0],ids[2],ids[1]]);
  assert.ok(await rows.last().locator('.move-action:focus').isVisible());
  await page.keyboard.press('Home');
  assert.equal(await card(1).locator('.queue-video').innerText(),'1');
  await page.keyboard.press('End');
  assert.equal(await card(1).locator('.queue-video').innerText(),'3');
  assert.equal(await page.locator('iframe').count(),0);
  await page.reload();
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[0],ids[2],ids[1]]);
});

test('Summaries queue keeps its scroll position on move clicks and follows keyboard focus',async t=>{
  const {page,ids,add,menu,order} = await queueFixture(t);
  for (const i of [0,1,2,3,4,5,6]) await add(i);
  await page.click('#queue-toggle');
  const scroll = menu.locator('#up-next .queue-scroll'), middle = menu.locator('.action-choice').nth(3);
  const offset = ()=>scroll.evaluate(el=>el.scrollTop);
  // Leave partial rows at both edges, with both destination handles out of view.
  await scroll.evaluate(el=>{el.scrollTop=90;});
  await middle.locator('.queue-top').click();
  assert.equal((await order())[0],ids[3]);
  assert.equal(await offset(),90);
  await middle.locator('.queue-bottom').click();
  assert.equal((await order()).at(-1),ids[2]);
  assert.equal(await offset(),90);

  await page.keyboard.press('Home');
  assert.equal((await order())[0],ids[2]);
  assert.equal(await offset(),0);
  await page.keyboard.press('End');
  assert.equal((await order()).at(-1),ids[2]);
  assert.equal(await offset(),await scroll.evaluate(el=>el.scrollHeight-el.clientHeight));
  await middle.locator('.queue-top').press('Enter');
  assert.equal(await offset(),0);
});

test('Summaries queue offers a delayed one-off placement menu and remembers the click default',async t=>{
  const {page,worker,card,add,ids,menu,order} = await queueFixture(t);
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesQueuePosition')));
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  const button = i=>card(i).locator('.queue-video');
  const choices = i=>card(i).locator('.queue-positions');
  await button(0).hover();
  await page.waitForTimeout(150);
  assert.ok(await choices(0).isHidden());
  await page.mouse.move(0,0);
  await page.waitForTimeout(450);
  assert.ok(await choices(0).isHidden());
  await add(0);
  await add(1);
  await button(2).hover();
  await choices(2).waitFor();
  assert.equal(await choices(2).locator('[data-default]').getAttribute('value'),'bottom');
  assert.equal(await button(2).getAttribute('aria-pressed'),'false');
  assert.ok(await choices(2).evaluate(el=>{
    const menu = el.getBoundingClientRect(), trigger = el.previousElementSibling.getBoundingClientRect();
    return menu.left === trigger.left && (menu.top > trigger.bottom || menu.bottom < trigger.top) &&
      menu.top >= 0 && menu.bottom <= innerHeight;
  }));
  if (process.env.MVS_TEST_OUTPUT) {
    const box = await card(2).locator('.card-details').boundingBox(), popup = await choices(2).boundingBox();
    const y = Math.min(box.y,popup.y-8);
    await page.screenshot({clip:{x:box.x,y,width:box.width,height:Math.max(box.y+box.height,popup.y+popup.height+12)-y},
      path:path.join(process.env.MVS_TEST_OUTPUT,'add-to-queue.png')});
  }
  await choices(2).locator('[value=top]').click();
  assert.equal(await button(2).innerText(),'1');
  await add(3);
  assert.equal(await button(3).innerText(),'4');
  const options = await context.newPage();
  t.after(()=>options.close());
  options.setDefaultTimeout(5000);
  await options.goto(new URL('options.html#summaries',worker.url()).href);
  assert.equal(await options.inputValue('#queue-position'),'bottom');
  if (process.env.MVS_TEST_OUTPUT) await options.locator('.setting-row:has(#queue-position)').screenshot({
    path:path.join(process.env.MVS_TEST_OUTPUT,'queue-preference.png')});
  await options.selectOption('#queue-position','top');
  await page.bringToFront();
  await card(4).locator('.queue-video[aria-description^="Add to top"]').waitFor();
  await add(4);
  assert.equal(await button(4).innerText(),'1');
  await page.reload();
  await button(5).press('ArrowDown');
  await choices(5).locator('[value=top]:focus').waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await choices(5).isHidden());
  await button(5).press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await button(5).innerText(),'6');
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[4,2,0,1,3,5].map(i=>ids[i]));
  await button(6).hover();
  await choices(6).waitFor();
  assert.ok(await menu.isVisible(),'hover keeps the open queue visible');
  await choices(6).locator('[value=bottom]').click();
  assert.ok(await menu.isVisible(),'choosing a position keeps the open queue visible');
  assert.equal((await order()).at(-1),ids[6]);
});

test('Summaries aligns card icons and shares the active style across viewing modes and tools',async t=>{
  const {page,card,video,worker,ids} = await queueFixture(t);
  const item = card(0);
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  const check = async ()=>{
    const icons = await item.locator('.card-details').evaluate(el=>{
      const find = selector=>el.querySelector(selector);
      const right = find('.theatre-video').getBoundingClientRect().right;
      return [...el.querySelectorAll('.player-heading button,.note-actions button,.video-actions button,.queue-video')]
        .filter(b=>b.offsetWidth).map(b=>{
          const box = b.getBoundingClientRect(), svg = b.querySelector('svg'), style = getComputedStyle(svg);
          const offset = b.matches('.queue-video') ? box.left-find('.player-heading').getBoundingClientRect().left : right-box.right;
          return [box.width,box.height,offset%33,style.width,style.height,style.strokeWidth];
        });
    });
    for (const icon of icons) assert.deepEqual(icon,[28,28,0,'18px','18px','1.8px']);
  };
  const style = selector=>item.locator(selector).evaluate(button=>{
    const s = getComputedStyle(button);
    return [s.color,s.backgroundColor,s.borderRadius];
  });
  const shot = async name=>{
    if (!process.env.MVS_TEST_OUTPUT) return;
    const details = item.locator('.card-details');
    await details.hover();
    await details.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,name+'.png')});
  };
  await check();
  await shot('grid');
  await item.locator('.expand-video').click();
  await video(0).waitFor();
  await check();
  await shot('expanded');
  const active = await style('.expand-video'), idle = await style('.theatre-video');
  assert.notEqual(active[1],idle[1]);
  await item.locator('.theatre-video').click();
  await check();
  await shot('theatre');
  // Theatre uses its own dark palette. Compare controls within that palette.
  await item.locator('.queue-video').click();
  await page.mouse.move(0,0);
  assert.deepEqual(await style('.theatre-video'),await style('.queue-video'));
  assert.deepEqual(await style('.expand-video'),await style('.player-close'));
  await page.keyboard.press('Escape');
  await item.locator('.open-scratchpad').click();
  await item.locator('.open-scratchpad[aria-expanded=true]').waitFor();
  assert.deepEqual(await style('.open-scratchpad'),active);
  await page.keyboard.press('Escape');
  await item.locator('.open-scratchpad[aria-expanded=false]').waitFor();
  await item.locator('.open-chat').click();
  await item.locator('.open-chat[aria-expanded=true]').waitFor();
  assert.deepEqual(await style('.open-chat'),active);
  await page.locator('.chat-close').click();
  assert.deepEqual(await style('.open-chat'),idle);
  const url = 'https://www.youtube.com/watch?v='+ids[0];
  const keys = ['readerSavedUrls','summariesActions'];
  const original = await worker.evaluate(keys=>chrome.storage.local.get(keys),keys);
  t.after(()=>worker.evaluate(async ({keys,original})=>{
    await chrome.storage.local.remove(keys);
    await chrome.storage.local.set(original);
  },{keys,original}));
  await worker.evaluate(url=>chrome.storage.local.set({readerSavedUrls:{[url]:1},summariesActions:{pinned:['idea','read']}}),url);
  await item.locator('[data-action=reader][data-saved=true]').waitFor();
  await item.locator('.shortcut[data-command=read]').waitFor();
  await check();
  await shot('pinned');
  assert.deepEqual(await style('[data-action=reader]'),active);
  await page.setViewportSize({width:320,height:820});
  await check();
});

test('Summaries queue button tracks playback and can remove or restore the active item without restarting',async t=>{
  const {page,card,add,menu,video} = await queueFixture(t,{autoplay:false});
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  const current = await video(0).elementHandle();
  const button = card(0).locator('.queue-video');
  assert.equal(await button.innerText(),'1');
  await current.evaluate(v=>v.play());
  const active = card(0).locator('.queue-video[aria-description="Playing from queue"]');
  await active.waitFor();
  for (const mode of ['expanded','theatre']) {
    if (mode==='theatre') await card(0).locator('.theatre-video').click();
    const heading = card(0).locator('.player-heading');
    assert.equal(await heading.locator('.collapse-icon').isVisible(),mode==='expanded');
    assert.equal(await heading.locator('.expand-video path:first-child').isVisible(),mode==='theatre');
    assert.deepEqual(await card(0).locator('.video-actions [data-action]').evaluateAll(buttons=>
      buttons.map(button=>button.dataset.action)),['reader','raindrop','downie']);
    if (process.env.MVS_TEST_OUTPUT) {
      await card(0).locator('.card-details').hover();
      await card(0).locator('.card-details').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,mode+'-actions.png')});
    }
  }
  await page.keyboard.press('Escape');
  await button.click();
  assert.equal(await button.getAttribute('aria-pressed'),'false');
  await button.click();
  await active.waitFor();
  assert.ok(await current.evaluate(v=>v.isConnected && !v.paused));
  await card(0).locator('.player-close').click();
  assert.equal(await button.innerText(),'1');
  assert.equal(await card(1).locator('.queue-video').innerText(),'2');
});

test('Summaries respects removal of the active queue item when skipping to another video',async t=>{
  const {page,card,add,menu,video,ids,order} = await queueFixture(t);
  for (const i of [0,1,2]) await add(i);
  const next = async ()=>{
    await page.click('#queue-toggle');
    await menu.locator('.primary').click();
  };
  await next();
  await card(0).locator('.queue-video[aria-description="Playing from queue"]').click();
  await next();
  await video(1).waitFor();
  await card(1).locator('.queue-video[aria-description="Playing from queue"]').waitFor();
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[2]]);
});

test('Summaries queue supports dragging and playing a later selection on narrow screens',async t=>{
  const {page,ids,card,add,video,menu,order} = await queueFixture(t);
  await page.setViewportSize({width:320,height:640});
  for (const i of [0,1,2]) await add(i);
  await page.click('#queue-toggle');
  assert.ok(await menu.evaluate(el=>{
    const rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth;
  }));
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue-narrow.png')});
  const grips = menu.locator('.move-action');
  await grips.last().dragTo(grips.first());
  assert.deepEqual(await order(),[ids[2],ids[0],ids[1]]);
  assert.equal(await card(2).locator('.queue-video').innerText(),'1');
  await menu.locator('.run-action').nth(1).click();
  await video(0).waitFor();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle').textContent.includes('2'));
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[2],ids[1]]);
});

test('Summaries queue waits five seconds by default without a finished video action',async t=>{
  const {page,ids,add,menu,video,card,order} = await queueFixture(t,{delay:null});
  for (const i of [0,1,2]) await add(i);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).waitFor();
  await card(0).locator('.theatre-video').click();
  const countdown = page.locator('#queue-countdown');
  const before = Date.now();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  await countdown.getByText('Play next · 5s').waitFor();
  assert.equal(await countdown.locator('.queue-finished strong').innerText(),'Photography lesson 1');
  await video(1).waitFor({timeout:9000});
  assert.ok(Date.now()-before >= 4900);
  assert.ok(await card(1).evaluate(el=>el.matches('body.theatre-open .focus-video')));
  await video(1).evaluate(v=>{v.currentTime=v.duration;});
  await countdown.getByText('Cancel').click();
  await countdown.waitFor({state:'hidden'});
  await page.keyboard.press('Escape');
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[2]]);
});

test('Summaries queue continues in theatre after deleting the playing video',async t=>{
  const {page,ids,card,add,menu,video,order} = await queueFixture(t,{delay:60});
  for (const i of [0,1,2]) await add(i);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await card(0).locator('.queue-video[aria-description="Playing from queue"]').waitFor();
  await card(0).locator('.theatre-video').click();
  const remove = card(0).locator('.filing-actions [data-command=delete]');
  await remove.click();
  await page.click('#confirm [value=cancel]');
  assert.ok(await video(0).evaluate(v=>!v.paused));
  assert.equal(await card(1).locator('iframe').count(),0);
  await remove.click();
  await page.click('#confirm [value=delete]');
  await card(0).waitFor({state:'detached'});
  assert.ok(await card(1).evaluate(el=>el.matches('body.theatre-open .focus-video')));
  await card(1).locator('.queue-video[aria-description="Playing from queue"]').waitFor();
  assert.ok(await video(1).evaluate(v=>!v.paused));
  assert.ok(await page.locator('#queue-countdown').isHidden());
  await page.locator('.videos').evaluate(grid=>{grid.scrollTop=600;});
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[2]]);
});

test('Summaries queue opens the next video paused after quick deletion with autoplay off',async t=>{
  const {page,ids,card,add,menu,video,order} = await queueFixture(t,{autoplay:false});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(async v=>{await v.play(); v.playbackRate=1.25;});
  await card(0).locator('.queue-video[aria-description="Playing from queue"]').waitFor();
  await card(0).locator('.trash').click({modifiers:['Meta']});
  await card(0).waitFor({state:'detached'});
  assert.ok(await card(1).evaluate(el=>el.matches('body.focus-open:not(.theatre-open) .focus-video')));
  assert.deepEqual(await video(1).evaluate(v=>[v.paused,v.playbackRate]),[true,1.25]);
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[1]]);
  await page.keyboard.press('Escape');
  await video(1).evaluate(v=>v.play());
  await page.locator('#queue-toggle').waitFor({state:'hidden'});
  await card(1).locator('.trash').click({modifiers:['Meta']});
  await card(1).waitFor({state:'detached'});
  assert.equal(await page.locator('.focus-video, .video iframe').count(),0);
});

test('Summaries queue keeps playing when deletion fails or a different video is deleted',async t=>{
  const {page,card,add,menu,video} = await queueFixture(t);
  for (const i of [0,1,2]) await add(i);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await card(0).locator('.queue-video[aria-description="Playing from queue"]').waitFor();
  const playing = await video(0).elementHandle();
  await card(1).locator('.trash').click({modifiers:['Meta']});
  await card(1).waitFor({state:'detached'});
  await page.evaluate(()=>{
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (msg,...args)=>{
      if (msg.type !== 'luna-delete') return send(msg,...args);
      chrome.runtime.sendMessage = send;
      return Promise.resolve({error:'storage'});
    };
  });
  await card(0).locator('.trash').click({modifiers:['Meta']});
  await page.locator('#error-toast').waitFor();
  assert.ok(await playing.evaluate(v=>v.isConnected && !v.paused));
  assert.equal(await card(2).locator('iframe').count(),0);
  await page.click('#error-toast button');
  // Removing the current video from the queue first opts out of advancing.
  await card(0).locator('.queue-video').click();
  await card(0).locator('.trash').click({modifiers:['Meta']});
  await card(0).waitFor({state:'detached'});
  assert.equal(await card(2).locator('iframe').count(),0);
  assert.equal(await card(2).locator('.queue-video').innerText(),'1');
});

test('Summaries queue advances immediately on Archive, Restore and quick delete without leaving theatre',async t=>{
  const {page,worker,ids,add,menu,video,card} = await queueFixture(t,{delay:60});
  for (const i of [0,1,2,3]) await add(i);
  await card(1).locator('.archive').click();
  await card(1).waitFor({state:'detached'});
  await page.locator('#toast button').click();
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).waitFor();
  await card(0).locator('.theatre-video').click();
  const countdown = page.locator('#queue-countdown');
  for (const [i,action] of ['Archive','Restore','Delete'].entries()) {
    await video(i).evaluate(v=>{v.currentTime=v.duration;});
    await countdown.getByText('Play next · 60s').waitFor();
    await countdown.getByText(action,{exact:true}).click({modifiers:action==='Delete' ? ['Meta'] : []});
    await countdown.waitFor({state:'hidden'});
    await video(i+1).waitFor();
    assert.ok(await card(i+1).evaluate(el=>el.matches('body.theatre-open .focus-video')));
    assert.ok(await page.locator('#toast').isHidden());
    const saved = await worker.evaluate(async id=>(await MVSLuna.storage(indexedDB)()).find(row=>row.id===id),ids[i]);
    if (action==='Delete') assert.equal(saved,undefined);
    else assert.equal(saved.archived,action==='Archive');
  }
});

test('Summaries queue waits for a successful action and ignores a late reply after Cancel',async t=>{
  const {page,add,menu,video,card} = await queueFixture(t,{delay:60});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const countdown = page.locator('#queue-countdown');
  const archive = countdown.locator('.queue-archive');
  await page.evaluate(()=>{
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (msg,...args)=>{
      if (msg.type !== 'luna-archive') return send(msg,...args);
      return new Promise(resolve=>{window.reply = resolve;});
    };
  });
  await archive.click();
  await page.mouse.move(5,5);
  const time = await countdown.locator('.primary').innerText();
  await page.waitForTimeout(1100);
  assert.equal(await countdown.locator('.primary').innerText(),time);
  await page.evaluate(()=>window.reply({error:'storage'}));
  await page.locator('#error-toast').waitFor();
  assert.ok(await countdown.isVisible());
  assert.equal(await card(1).locator('iframe').count(),0);
  await archive.click();
  await countdown.locator('.cancel').click();
  await page.evaluate(()=>window.reply({ok:true}));
  await page.click('#queue-toggle');
  assert.equal(await menu.locator('.action-choice').count(),1);
  assert.equal(await card(1).locator('iframe').count(),0);
});

test('Summaries queue saves the finished video and waits for the save before resuming',async t=>{
  const {page,ids,add,menu,video,card} = await queueFixture(t,{delay:5});
  for (const i of [0,1,2]) await add(i);
  await page.evaluate(()=>{
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.saves = [];
    chrome.runtime.sendMessage = (message,...args)=>{
      if (message.type !== 'watch-card-action') return send(message,...args);
      window.saves.push(message);
      if (message.action === 'reader') return new Promise(resolve=>{window.finishReader = resolve;});
      return Promise.resolve({ok:message.action==='raindrop'});
    };
  });
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const panel = page.locator('#queue-countdown'), next = panel.locator('.primary');
  const action = key=>panel.locator('[data-action='+key+']');
  await action('reader').focus();
  await page.keyboard.press('Tab');
  assert.ok(await action('raindrop').evaluate(el=>el.matches(':focus-visible')));
  const time = await next.innerText();
  await page.waitForTimeout(1100);
  assert.equal(await next.innerText(),time);
  await action('reader').hover();
  await action('raindrop').blur();
  await page.waitForTimeout(1100);
  assert.equal(await next.innerText(),time);
  await action('reader').click();
  await page.mouse.move(5,5);
  await page.waitForTimeout(1100);
  assert.equal(await next.innerText(),time);
  assert.ok(await action('reader').isDisabled());
  await page.evaluate(()=>window.finishReader({ok:true}));
  await card(0).locator('[data-action=reader][data-saved=true]').first().waitFor({state:'attached'});
  await page.waitForFunction(text=>document.querySelector('#queue-countdown .primary').innerText!==text,time);
  await action('raindrop').click();
  await panel.locator('[data-action=raindrop][data-saved=true]').waitFor();
  await action('downie').click();
  await panel.locator('[data-action=downie][data-status=error]').waitFor();
  const saves = await page.evaluate(()=>window.saves);
  assert.deepEqual(saves.map(m=>[m.action,m.pageUrl]),['reader','raindrop','downie'].map(key=>
    [key,'https://www.youtube.com/watch?v='+ids[0]]));
  assert.equal(saves[0].title,'Photography lesson 1');
  assert.equal(saves[0].author,'Studio');
  await next.click();
  assert.equal(await panel.locator('.destination-action').count(),0);
  await video(1).evaluate(v=>{v.currentTime=v.duration;});
  await action('raindrop').click();
  assert.equal(await page.evaluate(()=>window.saves.at(-1).pageUrl),'https://www.youtube.com/watch?v='+ids[1]);
  const saved = card(1).locator('[data-action=raindrop][data-saved=true]').first();
  assert.equal(await saved.getAttribute('data-status'),'success');
  await panel.locator('.cancel').click();
  assert.equal(await panel.locator('.destination-action').count(),0);
  // Closing the panel must not freeze the card's temporary success highlight.
  await card(1).locator('[data-action=raindrop][data-saved=true][data-status=""]').first().waitFor({state:'attached'});
});

test('Summaries queue interstitial fits theatre and narrow players',async t=>{
  const {page,add,menu,video,card} = await queueFixture(t,{delay:5});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).waitFor();
  await card(0).locator('.theatre-video').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const panel = page.locator('#queue-countdown');
  await panel.locator('.queue-next-video img').waitFor();
  await panel.locator('.queue-archive').hover();
  if (process.env.MVS_TEST_OUTPUT) {
    const source = await panel.locator('img').getAttribute('src');
    await video(0).evaluate((v,url)=>{
      document.body.style.background = 'center / cover no-repeat url("'+url+'") fixed';
      document.body.style.visibility = 'hidden';
    },source);
  }
  assert.equal(await panel.locator('.queue-next-meta').innerText(),'Studio · 12:36');
  for (const [width,height] of [[1200,740],[560,740],[390,740],[320,740],[640,320]]) {
    await page.setViewportSize({width,height});
    await page.waitForFunction(()=>{
      const stage = getComputedStyle(document.body);
      return parseFloat(stage.getPropertyValue('--stage-height'))===innerHeight;
    });
    assert.ok(await panel.evaluate(el=>{
      const rect = el.getBoundingClientRect();
      return rect.left>=0 && rect.right<=innerWidth && rect.top>=0 && rect.bottom<=innerHeight &&
        el.scrollWidth===el.clientWidth && el.scrollHeight===el.clientHeight;
    }));
    if (process.env.MVS_TEST_OUTPUT)
      await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'interstitial-'+width+'.png')});
  }
});

test('Summaries queue countdown thumbnail follows the next video when the order changes',async t=>{
  const {page,ids,add,menu,video} = await queueFixture(t,{delay:60});
  for (const i of [0,1,2]) await add(i);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const upcoming = page.locator('#queue-countdown .queue-upcoming');
  const image = i=>upcoming.locator('img[src*="/'+ids[i]+'/"]');
  await image(1).waitFor();
  const box = await image(1).boundingBox();
  assert.ok(box.width >= 80 && Math.abs(box.width/box.height-16/9)<.01);
  await page.click('#queue-toggle');
  await menu.locator('.move-action').last().press('ArrowUp');
  await image(2).waitFor();
  assert.equal(await upcoming.locator('img').count(),1);
  assert.equal(await upcoming.locator('strong').innerText(),'Photography lesson 3');
  await page.keyboard.press('Escape');
  await upcoming.locator('.primary').click();
  await video(2).waitFor();
  assert.equal(await upcoming.locator('img').count(),0);
});

test('Summaries queue countdown keeps the next title and controls when no thumbnail is available',async t=>{
  const {page,ids,add,menu,video} = await queueFixture(t,{delay:60});
  const path = 'https://i.ytimg.com/vi/'+ids[2]+'/';
  await page.route(path+'**',route=>route.abort());
  await page.reload();
  await add(0);
  await add(2);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).waitFor();
  const unavailable = page.waitForEvent('requestfailed',request=>request.url()===path+'mqdefault.jpg');
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  await unavailable;
  const upcoming = page.locator('#queue-countdown .queue-upcoming');
  await upcoming.getByText('Photography lesson 3').waitFor();
  assert.equal(await upcoming.locator('img').count(),0);
  await upcoming.locator('.primary').click();
  await video(2).waitFor();
});

test('Summaries timestamps Scratchpad from the focused embed, editor and clock, then seeks from edited notes and search',async t=>{
  const {page,card,video} = await queueFixture(t,{autoplay:false});
  await card(0).locator('.expand-video').click();
  const panel = page.locator('#video-panel'), notes = panel.locator('#notes');
  const media = video(0);
  await media.evaluate(v=>{v.currentTime=8.9; v.tabIndex=0; v.focus();});
  await page.keyboard.press('ControlOrMeta+Enter');
  await panel.locator('.note-times a').waitFor();
  assert.equal(await notes.inputValue(),'0:08 ');
  assert.ok(await notes.evaluate(el=>el.matches(':focus')));
  await page.keyboard.type('First idea');
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await card(0).locator('.theatre-video').click();
  await media.evaluate(v=>v.currentTime=12);
  await page.keyboard.press('ControlOrMeta+Enter');
  await panel.getByRole('link',{name:'0:12'}).waitFor();
  assert.equal(await notes.inputValue(),'0:08 First idea\n0:12 ');
  await page.keyboard.type('Closing words');
  await panel.getByRole('link',{name:'0:08'}).click();
  await page.keyboard.press('Backspace');
  await page.keyboard.type('3');
  const edited = panel.getByRole('link',{name:'0:03'});
  await checkExistingSeek(card(0).locator('iframe'),edited,3);
  assert.ok(await media.evaluate(v=>v.paused));
  await notes.press('ControlOrMeta+Enter');
  await page.waitForFunction(()=>document.querySelectorAll('.note-times a').length===3);
  assert.equal(await notes.inputValue(),'0:03 0:03 First idea\n0:12 Closing words');
  await notes.press('ControlOrMeta+z');
  assert.equal(await notes.inputValue(),'0:03 First idea\n0:12 Closing words');
  await notes.evaluate(el=>el.setSelectionRange(el.value.length,el.value.length));
  await panel.locator('#insert-time').click();
  await page.waitForFunction(()=>document.querySelector('#notes').value.endsWith('words 0:03 '));
  await panel.getByText('Saved',{exact:true}).waitFor();
  if (process.env.MVS_TEST_OUTPUT) await panel.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'note-times.png')});
  await page.reload();
  await page.fill('#query','closing words');
  await page.locator('a.search-excerpt').getByText('Scratchpad · 0:12').click();
  await card(0).locator('iframe[src*="start=12"]').waitFor();
});

test('Scratchpad previews a local suggestion until Tab, typing or Escape, even on a long note',async t=>{
  const {page,worker,ids,card,video} = await queueFixture(t,{autoplay:false});
  const phrase = 'Try a slower shutter speed to capture movement in the background.';
  await worker.evaluate(([id,content])=>MVSLuna.storage(indexedDB).chat(id,id,{transcript:{content,cues:[[0,5]]}}),[ids[0],phrase]);
  const saved = ()=>worker.evaluate(async id=>(await MVSLuna.storage(indexedDB).sidebar(id)).text,ids[0]);
  await card(0).locator('.expand-video').click();
  const panel = page.locator('#video-panel'), notes = panel.locator('#notes'), ghost = panel.locator('.note-suggestion');
  await video(0).evaluate(v=>{v.currentTime=8.9; v.tabIndex=0; v.focus();});
  await page.keyboard.press('ControlOrMeta+Enter');
  await ghost.waitFor({timeout:3000});
  assert.equal(await ghost.textContent(),phrase+' Tab');
  assert.equal(await notes.inputValue(),'0:08 ');
  await panel.getByText('Saved',{exact:true}).waitFor();
  assert.equal(await saved(),'0:08 ');
  if (process.env.MVS_TEST_OUTPUT) await panel.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'suggestion.png')});
  await page.keyboard.press('Tab');
  assert.equal(await notes.inputValue(),'0:08 '+phrase);
  assert.equal(await ghost.count(),0);
  await page.keyboard.press('Backspace');
  await panel.getByText('Saved',{exact:true}).waitFor();
  assert.equal(await saved(),'0:08 '+phrase.slice(0,-1));
  await panel.locator('#insert-time').click();
  await ghost.waitFor({timeout:3000});
  await page.keyboard.press('Escape');
  assert.equal(await ghost.count(),0);
  assert.ok(await notes.evaluate(el=>el.matches(':focus')));
  const long = 'A long note with several lines. '.repeat(100);
  await notes.fill(long);
  await notes.press('ControlOrMeta+Enter');
  await ghost.waitFor({timeout:3000});
  const box = await notes.boundingBox(), hint = await ghost.locator('kbd').boundingBox();
  assert.ok(hint.y>=box.y && hint.y+hint.height<=box.y+box.height);
  await page.keyboard.type('Own idea');
  assert.equal(await ghost.count(),0);
  assert.equal(await notes.inputValue(),long+'0:08 Own idea');
  await notes.press('ControlOrMeta+Enter');
  await ghost.waitFor({timeout:3000});
  await notes.press('ArrowLeft');
  await ghost.waitFor({state:'detached'});
  await notes.press('ControlOrMeta+Enter');
  await panel.getByText('Saved',{exact:true}).waitFor();
  assert.equal(await ghost.count(),0);
});

test('Scratchpad explains automatic AI context and applies the saved timestamp focus without reloading',async t=>{
  const {page,worker,ids,card,video} = await queueFixture(t,{autoplay:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesNoteLookback')));
  await worker.evaluate(id=>MVSLuna.storage(indexedDB).chat(id,id,{transcript:{content:'Look for the light.',cues:[[0,1]]}}),ids[0]);
  await page.evaluate(()=>{
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.offers = [];
    chrome.runtime.sendMessage = async (msg,...args)=>{
      const result = await send(msg,...args);
      if (msg.type==='luna-note-suggestion') window.offers.push(result.suggestion);
      return result;
    };
  });
  await card(0).locator('.expand-video').click();
  await video(0).evaluate(v=>v.currentTime=18);
  await page.keyboard.press('ControlOrMeta+Enter');
  const ghost = page.locator('.note-suggestion');
  await ghost.waitFor();
  const settings = await context.newPage();
  await settings.goto(new URL('options.html#note-lookback',worker.url()).href);
  const field = settings.getByRole('spinbutton',{name:'Timestamp focus',exact:true});
  assert.equal(await field.inputValue(),'25');
  const description = await field.evaluate(el=>el.ariaDescribedByElements.map(hint=>hint.innerText).join(' '));
  assert.match(description,/25 seconds before your timestamp/);
  assert.match(description,/AI context is automatic.*8 minutes before and 2 minutes after/);
  if (process.env.MVS_TEST_OUTPUT) await field.locator('../..').screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'note-lookback.png')});
  async function change(seconds) {
    await settings.bringToFront();
    await field.fill(String(seconds));
    await field.press('Tab');
    await settings.waitForFunction(async value=>(await chrome.storage.local.get('summariesNoteLookback')).summariesNoteLookback===value,seconds);
    await page.bringToFront();
    await page.locator('#insert-time').click();
  }
  await change(10);
  await page.waitForFunction(()=>window.offers.length===2);
  assert.deepEqual(await page.evaluate(()=>window.offers),['Look for the light.','']);
  assert.equal(await ghost.count(),0);
  await change(17);
  await ghost.waitFor();
  await change(0);
  await page.waitForFunction(()=>document.querySelectorAll('.note-times a').length===4);
  assert.equal(await ghost.count(),0);
  assert.equal(await page.evaluate(()=>window.offers.length),3);
  await settings.reload();
  await settings.waitForFunction(()=>document.querySelector('#note-lookback').value==='0');
});

test('Scratchpad switches between local and AI suggestions and ignores a late paid reply',async t=>{
  const {page,worker,ids,card,video} = await queueFixture(t,{autoplay:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekableMedia(360)}));
  const local = 'The river looks frozen.';
  const ai = 'A slower shutter captures the river’s movement.';
  await worker.evaluate(async ([id,local,ai])=>{
    self.noteNative = chrome.runtime.sendNativeMessage;
    self.noteCalls = [];
    const delayed = new Promise(resolve=>self.releaseNote=resolve);
    chrome.runtime.sendNativeMessage = async (host,data)=>{
      noteCalls.push(data);
      if (noteCalls.length===1) return {suggestion:ai};
      if (noteCalls.length===2) return delayed;
      return {error:'limit'};
    };
    if (chrome.runtime.sendNativeMessage===noteNative) throw Error('No offline note fixture');
    const lines = ['We want to show movement.',local,'Slow the shutter','to capture it.','Now for portraits.'];
    const cues = [8,305,308,311,330].map((time,i)=>[lines.slice(0,i).join(' ').length+(i?1:0),time]);
    await MVSLuna.storage(indexedDB).chat(id,id,{transcript:{content:lines.join(' '),cues}});
  },[ids[0],local,ai]);
  t.after(()=>worker.evaluate(async()=>{
    self.releaseNote?.({error:'interrupted'});
    chrome.runtime.sendNativeMessage = noteNative;
    delete self.noteNative;
    delete self.noteCalls;
    delete self.releaseNote;
    await chrome.storage.local.remove('summariesNoteMode');
  }));
  await page.evaluate(()=>{
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.aiReplies = 0;
    chrome.runtime.sendMessage = async (msg,...args)=>{
      const result = await send(msg,...args);
      if (msg.type==='luna-note-suggestion' && msg.mode==='ai') window.aiReplies++;
      return result;
    };
  });
  await card(0).locator('.expand-video').click();
  await video(0).evaluate(v=>v.currentTime=308);
  await page.keyboard.press('ControlOrMeta+Enter');
  const ghost = page.locator('.note-suggestion'), notes = page.locator('#notes');
  await ghost.waitFor();
  assert.equal(await ghost.textContent(),local+' Tab');
  assert.equal(await worker.evaluate(()=>noteCalls.length),0);
  const settings = await context.newPage();
  await settings.goto(new URL('options.html#note-mode',worker.url()).href);
  const mode = settings.getByRole('combobox',{name:'Scratchpad suggestions'});
  assert.equal(await mode.inputValue(),'local');
  async function choose(value) {
    await settings.bringToFront();
    await mode.selectOption(value);
    await settings.waitForFunction(async v=>(await chrome.storage.local.get('summariesNoteMode')).summariesNoteMode===v,value);
    await page.bringToFront();
  }
  await choose('ai');
  await ghost.waitFor({state:'detached'});
  await page.locator('#insert-time').click();
  await ghost.waitFor();
  assert.deepEqual(await worker.evaluate(()=>noteCalls[0]),{
    task:'note',title:'Photography lesson 1',seconds:308,earlier:'We want to show movement.',
    before:local,atTimestamp:'Slow the shutter',after:'to capture it.',later:'Now for portraits.'
  });
  assert.equal(await ghost.textContent(),ai+' Tab');
  assert.equal(await notes.inputValue(),'5:08 5:08 ');
  await page.keyboard.press('Tab');
  assert.equal(await notes.inputValue(),'5:08 5:08 '+ai);
  await notes.press('ControlOrMeta+Enter');
  await page.getByText('Finding the main point…',{exact:true}).waitFor();
  await page.keyboard.type('My own idea');
  await worker.evaluate(()=>releaseNote({suggestion:'This response arrived late.'}));
  await page.waitForFunction(()=>window.aiReplies===2);
  assert.equal(await ghost.count(),0);
  assert.ok((await notes.inputValue()).endsWith('My own idea'));
  await notes.press('ControlOrMeta+Enter');
  await page.getByText('OpenAI usage limit reached.',{exact:true}).waitFor();
  assert.equal(await ghost.count(),0);
  await settings.reload();
  await settings.waitForFunction(()=>document.querySelector('#note-mode').value==='ai');
  if (process.env.MVS_TEST_OUTPUT) {
    await settings.bringToFront();
    await mode.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    const top = await mode.locator('../..').boundingBox();
    const bottom = await settings.locator('#note-lookback').locator('../..').boundingBox();
    await settings.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'note-mode.png'),
      clip:{...top,height:bottom.y+bottom.height-top.y}});
  }
  await choose('local');
  await page.locator('#insert-time').click();
  await ghost.waitFor();
  assert.equal(await ghost.textContent(),local+' Tab');
  assert.deepEqual(await worker.evaluate(()=>noteCalls.map(c=>c.task)),['note','note','note']);
});

test('Typing before a suggestion arrives discards it and preserves normal Tab navigation',async t=>{
  const {page,worker,ids,card,video} = await queueFixture(t,{autoplay:false});
  await worker.evaluate(id=>MVSLuna.storage(indexedDB).chat(id,id,{transcript:{content:'Hold the camera steady.',cues:[[0,5]]}}),ids[0]);
  await page.evaluate(()=>{
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (msg,...args)=>{
      const result = await send(msg,...args);
      if (msg.type==='luna-note-suggestion' && result.suggestion) await new Promise(resolve=>window.releaseSuggestion=resolve);
      return result;
    };
  });
  await card(0).locator('.theatre-video').click();
  await video(0).evaluate(v=>v.currentTime=7);
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.waitForFunction(()=>window.releaseSuggestion!==undefined,null,{timeout:3000});
  await page.keyboard.type('x');
  await page.evaluate(()=>window.releaseSuggestion());
  assert.equal(await page.locator('.note-suggestion').count(),0);
  await page.keyboard.press('Tab');
  assert.equal(await page.inputValue('#notes'),'0:07 x');
  assert.equal(await page.locator('#notes:focus').count(),0);
});

test('A timestamp waits for saved notes and is cancelled when the peek closes',async t=>{
  const {page,worker,card,ids,video} = await queueFixture(t,{autoplay:false});
  await worker.evaluate(async id=>{
    const db = MVSLuna.storage(indexedDB);
    const {savedAt} = await db(id);
    await db.sidebar(id,{savedAt,editor:'a',sequence:1,revision:'',text:'Keep this note'});
  },ids[0]);
  await page.evaluate(()=>{
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (msg,...args)=>{
      const result = await send(msg,...args);
      if (msg.type==='luna-notes') await new Promise(resolve=>window.finishNotes=resolve);
      return result;
    };
  });
  await card(0).locator('.expand-video').click();
  await video(0).evaluate(v=>v.currentTime=6);
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.waitForFunction(()=>window.finishNotes && document.querySelector('#notes:focus[readonly]'));
  await page.keyboard.press('Escape');
  await page.locator('#video-panel').waitFor({state:'hidden'});
  await page.evaluate(()=>window.finishNotes());
  await page.waitForFunction(()=>!document.querySelector('#notes').readOnly);
  assert.equal(await page.inputValue('#notes'),'Keep this note');
  await video(0).evaluate(v=>v.currentTime=9);
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.getByRole('link',{name:'0:09'}).waitFor();
  assert.equal(await page.inputValue('#notes'),'Keep this note\n0:09 ');
});

test('Review inserts timestamps only for its own content and keeps long Scratchpad notes editable',async t=>{
  const {page,card,video,worker,ids} = await queueFixture(t,{autoplay:false});
  await worker.evaluate(id=>MVSLuna.storage(indexedDB).chat(id,id,{transcript:{content:'Frame the shot first.',cues:[[0,0]]}}),ids[0]);
  await card(0).locator('.thumbnail-link').click();
  await video(0).evaluate(v=>v.currentTime=17);
  await page.click('#review');
  const review = page.locator('#review-body'), notes = review.locator('#notes');
  await review.locator('.thumbnail-link').click();
  const media = review.frameLocator('iframe').locator('video[data-ready]');
  await media.evaluate(v=>{v.currentTime=0; v.tabIndex=0; v.focus();});
  await page.keyboard.press('ControlOrMeta+Enter');
  await review.getByRole('link',{name:'0:00'}).waitFor();
  await review.locator('.note-suggestion').waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await notes.isVisible());
  assert.equal(await review.locator('.note-suggestion').count(),0);
  await media.evaluate(v=>v.closest('#movie_player').classList.add('ad-showing'));
  await review.locator('#insert-time').click();
  await review.getByText('Start this video to insert a timestamp.').waitFor();
  assert.equal(await notes.inputValue(),'0:00 ');
  await media.evaluate(v=>v.closest('#movie_player').classList.remove('ad-showing'));
  const text = 'Long line with words that wrap. '.repeat(80)+'\n0:13 Final thought';
  await notes.fill(text);
  await notes.evaluate(el=>el.scrollTop=el.scrollHeight);
  await page.waitForFunction(()=>document.querySelector('.note-times').scrollTop===document.querySelector('#notes').scrollTop);
  const link = review.getByRole('link',{name:'0:13'});
  const box = await notes.boundingBox(), time = await link.boundingBox();
  assert.ok(time.y>=box.y && time.y+time.height<=box.y+box.height);
  await checkExistingSeek(review.locator('iframe'),link,13);
  assert.equal(await video(0).evaluate(v=>v.currentTime),17);
  assert.equal(await notes.inputValue(),text);
  await notes.fill('x'.repeat(49999));
  await notes.press('ControlOrMeta+Enter');
  await review.getByText('Not enough space for a timestamp.').waitFor();
  assert.equal((await notes.inputValue()).length,49999);
});

test('Summaries opens Scratchpad on expanded and theatre peeks without captions, preserving the Chat layout',async t=>{
  const {page,worker,ids,card,video} = await queueFixture(t);
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['summariesPeekScratchpad','summariesShowTranscript'])));
  await worker.evaluate(async ([missing,retried])=>{
    const db = MVSLuna.storage(indexedDB);
    await db(missing,row=>({...row,status:'failed',error:'no_captions',summary:''}));
    // Regeneration can fail after an earlier run saved a summary and captions.
    await db.chat(retried,retried,{transcript:{content:'Saved captions.'}});
    await db(retried,row=>({...row,status:'failed',error:'no_captions'}));
    await chrome.storage.local.set({summariesPeekScratchpad:false,summariesShowTranscript:true});
  },ids);
  await page.reload();
  const panel = page.locator('#video-panel'), notes = panel.locator('#notes');
  const peek = async ()=>{
    await page.mouse.move(1199,200);
    await panel.waitFor();
  };
  await card(0).locator('.expand-video').click();
  await video(0).evaluate(v=>v.play());
  await peek();
  assert.ok(await panel.locator('#chat-toggle').isHidden());
  assert.ok(await notes.isVisible());
  assert.ok(!await notes.evaluate(el=>el.matches(':focus')));
  assert.ok(await panel.locator('#transcript-toggle').isHidden());
  assert.ok(await panel.locator('#toggle svg').isHidden());
  assert.ok(await panel.locator('#toggle').isDisabled());
  assert.ok((await notes.boundingBox()).height>600);
  await page.mouse.move(500,200);
  await panel.waitFor({state:'hidden'});
  await card(0).locator('.theatre-video').click();
  await peek();
  assert.ok(await notes.isVisible());
  assert.ok(await video(0).evaluate(v=>!v.paused));
  assert.ok(await panel.locator('#transcript-toggle').isHidden());
  await page.mouse.move(500,200);
  await panel.waitFor({state:'hidden'});
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await card(1).locator('.expand-video').click();
  await peek();
  assert.ok(await panel.locator('#transcript-toggle').isVisible());
  assert.ok(await panel.locator('#toggle').isEnabled());
  assert.ok(await panel.locator('#video-chat').isVisible());
  assert.ok(await notes.isHidden());
});

test('Summaries queue remembers Scratchpad in expanded and theatre peeks across videos and reloads',async t=>{
  const {page,worker,card,add,menu,video} = await queueFixture(t);
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesPeekScratchpad')));
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  const panel = page.locator('#video-panel'), toggle = panel.locator('#toggle');
  const peek = async open=>{
    await page.mouse.move(1199,200);
    await panel.locator('#video-chat').waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'),String(open));
    assert.equal(await panel.locator('#notes').isVisible(),open);
  };
  const leave = async ()=>{
    await page.mouse.move(500,200);
    await panel.waitFor({state:'hidden'});
  };
  await video(0).waitFor();
  await peek(true);
  await toggle.click();
  await leave();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  await video(1).waitFor();
  await card(1).locator('.theatre-video').click();
  await peek(false);
  await leave();
  await page.reload();
  await card(2).locator('.open-scratchpad').click();
  await panel.locator('#notes:focus').waitFor();
  await panel.locator('.chat-close').click();
  await peek(false);
  await toggle.click();
  await panel.locator('#notes').waitFor();
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await page.reload();
  await card(2).locator('.expand-video').click();
  await peek(true);
});

test('Summaries queue pauses during a Chat peek and resumes with the remaining time',async t=>{
  const {page,add,menu,video,card} = await queueFixture(t,{delay:3});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const countdown = page.locator('#queue-countdown .primary');
  await countdown.getByText('Play next · 2s').waitFor();
  await page.mouse.move(1199,200);
  const panel = page.locator('#video-panel');
  await panel.locator('.chat-entry textarea').click();
  await page.waitForTimeout(2200);
  assert.equal(await countdown.innerText(),'Play next · 2s');
  assert.equal(await card(1).locator('iframe').count(),0);
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await countdown.getByText('Play next · 1s').waitFor();
  await video(1).waitFor();
});

test('Summaries queue waits for an existing theatre Scratchpad peek before opening the next video',async t=>{
  const {page,add,menu,video,card} = await queueFixture(t,{delay:2});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:420,height:820});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).waitFor();
  await card(0).locator('.theatre-video').click();
  await page.mouse.move(419,100);
  const panel = page.locator('#video-panel');
  await panel.locator('#notes:not([readonly])').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const countdown = page.locator('#queue-countdown');
  await countdown.waitFor();
  assert.ok(await panel.evaluate(el=>el.contains(document.elementFromPoint(innerWidth/2,innerHeight/2))));
  await page.waitForTimeout(1100);
  assert.equal(await countdown.locator('.primary').innerText(),'Play next · 2s');
  await page.mouse.move(10,100);
  await page.waitForTimeout(350);
  assert.ok(await panel.isVisible());
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await video(1).waitFor();
  assert.ok(await video(1).evaluate(v=>!v.paused));
});

test('Summaries queue continues when Chat was opened from a card in theatre',async t=>{
  const {page,add,menu,video,card} = await queueFixture(t,{delay:1});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).waitFor();
  await card(0).locator('.theatre-video').click();
  await card(0).locator('.open-chat').click();
  await page.locator('#video-panel .chat-entry textarea').hover();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  await page.locator('#queue-countdown').waitFor();
  await video(1).waitFor();
});

test('Summaries queue pauses over finished video actions and resumes with the remaining time',async t=>{
  const {page,add,menu,video,card} = await queueFixture(t,{delay:3});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const countdown = page.locator('#queue-countdown');
  const next = countdown.locator('.primary');
  await countdown.getByText('Play next · 2s').waitFor();
  for (const action of ['Archive','Delete']) {
    const button = countdown.getByText(action,{exact:true});
    await button.hover();
    // Hold across a full tick.
    await page.waitForTimeout(1100);
    assert.equal(await next.innerText(),'Play next · 2s');
  }
  assert.equal(await card(1).locator('iframe').count(),0);
  // Move straight into the player, where the page may never see pointerleave.
  await page.mouse.move(5,5);
  await countdown.getByText('Play next · 1s').waitFor();
  await video(1).waitFor();
  assert.ok(await countdown.isHidden());
});

test('Summaries queue keeps the expanded player until Delete is confirmed and then skips the countdown',async t=>{
  const {page,add,menu,video,card} = await queueFixture(t,{delay:60});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const countdown = page.locator('#queue-countdown');
  await countdown.getByText('Play next · 60s').waitFor();
  await countdown.getByText('Delete',{exact:true}).click();
  assert.equal(await page.innerText('#confirm #name'),'Photography lesson 1');
  await page.waitForTimeout(1100);
  assert.equal(await countdown.locator('.primary').innerText(),'Play next · 60s');
  await page.click('#confirm [value=cancel]');
  assert.ok(await countdown.isVisible());
  assert.equal(await card(1).locator('iframe').count(),0);
  await countdown.getByText('Delete',{exact:true}).click();
  await page.evaluate(()=>{
    window.leftExpanded = false;
    new MutationObserver(()=>{
      if (!document.body.classList.contains('focus-open')) window.leftExpanded = true;
    }).observe(document.body,{attributes:true,attributeFilter:['class']});
  });
  await page.click('#confirm [value=delete]');
  await card(0).waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.leftExpanded),false);
  await video(1).waitFor();
  assert.ok(await countdown.isHidden());
  await page.locator('#queue-toggle').waitFor({state:'hidden'});
});

test('Summaries queue skips the countdown on demand and cancels it when opening another player',async t=>{
  const {page,ids,add,menu,video,card,order} = await queueFixture(t,{delay:60});
  for (const i of [0,1,2]) await add(i);
  await page.setViewportSize({width:320,height:480});
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  const countdown = page.locator('#queue-countdown');
  await countdown.locator('.queue-upcoming img').waitFor();
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'interstitial-compact.png')});
  assert.ok(await countdown.evaluate(el=>{
    const rect = el.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight && el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight;
  }));
  await countdown.locator('.primary').click();
  await video(1).evaluate(v=>{v.currentTime=v.duration;});
  await countdown.waitFor();
  await card(1).locator('.expand-video').click();
  await card(3).locator('.thumbnail-link').click();
  await countdown.waitFor({state:'hidden'});
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[2]]);
});

test('Summaries queue caps Up next at five rows and keeps Now playing and the play button in place',async t=>{
  const {page,ids,add,menu,order} = await queueFixture(t);
  for (const i of [0,1,2,3,4,5,6]) await add(i);
  await page.click('#queue-toggle');
  const scroll = menu.locator('#up-next .queue-scroll'), rows = menu.locator('.action-choice');
  const now = menu.locator('.queue-current'), play = menu.locator('.primary');
  const height = (await rows.first().boundingBox()).height;
  assert.equal((await scroll.boundingBox()).height,5*height);
  await play.click();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='6');
  await page.click('#queue-toggle');
  await now.waitFor();
  assert.equal((await scroll.boundingBox()).height,5*height);
  const current = await now.boundingBox(), bottom = await play.boundingBox();
  await rows.last().locator('.move-action').focus();
  assert.ok(await scroll.evaluate(el=>el.scrollTop>0));
  assert.deepEqual(await now.boundingBox(),current);
  assert.deepEqual(await play.boundingBox(),bottom);
  assert.deepEqual(await order(),ids.slice(1,7));
  await rows.last().locator('.remove-queued').click();
  assert.equal((await scroll.boundingBox()).height,5*height);
  await rows.last().locator('.remove-queued').click();
  assert.equal((await scroll.boundingBox()).height,4*height);
  assert.deepEqual(await order(),ids.slice(1,5));
});

test('Summaries queue keeps Play queue and Play next visible while a long list scrolls',async t=>{
  const {page,ids,add,menu,video,order} = await queueFixture(t);
  for (const i of [0,1,2,3,4,5,6]) await add(i);
  await page.setViewportSize({width:480,height:420});
  await page.click('#queue-toggle');
  const play = menu.locator('.primary');
  const panel = await menu.boundingBox();
  const bottom = await play.boundingBox();
  const gap = panel.y+panel.height-bottom.y-bottom.height;
  assert.ok(gap >= 0 && gap < 16);
  await play.click();
  await video(0).waitFor();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='6');
  await page.click('#queue-toggle');
  assert.equal(await play.innerText(),'Play next');
  assert.deepEqual(await play.boundingBox(),bottom);
  const grips = menu.locator('.move-action');
  const grip = await grips.first().boundingBox();
  await page.mouse.move(grip.x+8,grip.y+12);
  await page.mouse.down();
  await page.mouse.move(grip.x+8,bottom.y-16,{steps:5});
  await page.waitForFunction(()=>document.querySelector('.queue-scroll').scrollTop > 40);
  assert.deepEqual(await play.boundingBox(),bottom);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await order(),ids.slice(1,7));
  await grips.last().scrollIntoViewIfNeeded();
  assert.deepEqual(await play.boundingBox(),bottom);
  const last = await grips.last().boundingBox();
  assert.ok(last.y+last.height <= bottom.y);
  await play.click();
  await video(1).waitFor();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='6');
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[0,2,3,4,5,6].map(i=>ids[i]));
});

test('Summaries queue restores closed autoplay ahead of the remaining videos when playing outside the queue',async t=>{
  const {page,ids,card,video,add,menu,order} = await queueFixture(t);
  for (const i of [0,1,2]) await add(i);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).evaluate(v=>{v.currentTime=v.duration;});
  await video(1).waitFor();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='1');
  await video(1).evaluate(v=>{v.pause(); v.currentTime=8;});
  await card(1).locator('progress[aria-valuetext="0:08 of 0:20"]').waitFor();
  await card(1).locator('.player-close').click();
  await page.keyboard.press('Escape');
  await card(3).locator('.thumbnail-link').click();
  await video(3).evaluate(v=>v.play());
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[1],ids[2]]);
  await page.keyboard.press('Escape');
  await video(3).evaluate(v=>{v.currentTime=v.duration;});
  await video(1).waitFor();
  assert.equal(new URL(await card(1).locator('iframe').getAttribute('src')).searchParams.get('start'),'8');
  // The offline player doesn't interpret YouTube's start parameter.
  await video(1).evaluate(v=>{v.pause();v.currentTime=8;});
  await card(1).locator('progress[aria-valuetext="0:08 of 0:20"]').waitFor();
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[2]]);
  await menu.getByRole('button',{name:'Clear queue'}).click();
  await menu.getByRole('button',{name:'Clear',exact:true}).click();
  await card(1).locator('.player-close').click();
  assert.equal(await page.textContent('#queue-toggle span'),'');
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[]);
  assert.equal(await menu.locator('#in-progress .queue-details').getAttribute('data-video'),ids[1]);
});

test('Summaries queue restores a paused last item only when another video starts',async t=>{
  const {page,ids,card,video,add,menu,order} = await queueFixture(t);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await page.locator('#queue-toggle').waitFor({state:'hidden'});
  await video(1).evaluate(v=>v.pause());
  await card(1).locator('.expand-video').click();
  await page.evaluate(()=>chrome.storage.local.set({summariesQueueAutoplay:false}));
  await page.locator('.queue-autoplay[aria-checked=false]').waitFor({state:'attached'});
  await card(3).locator('.thumbnail-link').click();
  await video(3).waitFor();
  assert.ok(await page.isHidden('#queue-toggle'));
  await video(3).evaluate(v=>v.play());
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[1]]);
  assert.equal(await menu.locator('.queue-current .queue-details').getAttribute('data-video'),ids[3]);
  await page.reload();
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[1]]);
});

test('Summaries queue recovers an interrupted player without pagehide, only after its tab stops owning it',async t=>{
  const {page,ids,add,menu,order,video} = await queueFixture(t);
  // An extension reload can invalidate the page before its cleanup writes run.
  await page.addInitScript(()=>window.addEventListener('pagehide',event=>event.stopImmediatePropagation(),true));
  await page.reload();
  await add(1);
  await add(2);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(1).waitFor();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='1');
  const other = await context.newPage();
  other.setDefaultTimeout(5000);
  await other.goto(page.url());
  await other.click('#queue-toggle');
  assert.deepEqual(await other.locator('#play-queue li').evaluateAll(rows=>rows.map(row=>row.dataset.key)),[ids[2]]);
  await other.locator('.video[data-video="'+ids[3]+'"] .queue-video').click();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='2');
  await other.locator('#play-queue .remove-queued').last().click();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='1');
  await other.close();
  await page.reload();
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[1],ids[2]]);
  assert.equal(await page.locator('iframe').count(),0);
  await menu.locator('.primary').click();
  await video(1).evaluate(v=>{v.currentTime=v.duration;});
  await video(2).waitFor();
  await page.locator('#queue-toggle').waitFor({state:'hidden'});
  await page.reload();
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[2]]);
  await menu.locator('.primary').click();
  await page.locator('#queue-toggle').waitFor({state:'hidden'});
  await video(2).evaluate(v=>{v.currentTime=v.duration;});
  await page.waitForFunction(()=>document.querySelector('.focus-video progress').value===1);
  await page.reload();
  await page.locator('.video').first().waitFor();
  assert.ok(await page.isHidden('#queue-toggle'));
});

test('Summaries queue restores the active item on reload but never substitutes a newer save',async t=>{
  const {page,worker,ids,card,video,add,menu,order} = await queueFixture(t);
  await add(1);
  await add(2);
  const start = async()=>{
    await menu.locator('.primary').click();
    await video(1).waitFor();
    await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='1');
  };
  await page.click('#queue-toggle');
  await start();
  await video(1).evaluate(v=>{v.playbackRate=2;});
  await page.reload();
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[1],ids[2]]);
  await start();
  assert.equal(await video(1).evaluate(v=>v.playbackRate),1);
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,old=>({...old,savedAt:old.savedAt+1000,title:'Replacement'}));
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },ids[1]);
  await card(1).locator('h2 a',{hasText:'Replacement'}).waitFor({state:'attached'});
  await card(1).locator('.player-close').click();
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[2]]);
});

test('Summaries queue estimates remaining time from resume points, runtime bounds and live speed',async t=>{
  const {page,worker,ids,add,video,menu} = await queueFixture(t);
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    await db(ids[1],row=>({...row,watching:true,resumeSeconds:156,resumeDuration:756}));
    await db(ids[2],row=>({...row,duration:null,durationFloor:null}));
  },ids);
  await page.reload();
  await add(2);
  await page.click('#queue-toggle');
  const total = menu.locator('.queue-remaining');
  assert.equal(await total.innerText(),'1 video · Duration unknown');
  await menu.locator('.remove-queued').click();
  for (const i of [0,1,2]) await add(i);
  await page.click('#queue-toggle');
  assert.equal(await total.innerText(),'3 videos · At least 19m 53s remaining at 1×');
  await menu.locator('.primary').click();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='2');
  await video(0).evaluate(v=>{ v.pause(); v.currentTime=8; v.playbackRate=2; });
  await page.click('#queue-toggle');
  await menu.locator('.queue-current progress[aria-valuetext="0:08 / 0:20"]').waitFor();
  assert.equal(await total.innerText(),'3 videos · At least 5m 6s remaining at 2×');
  await menu.locator('.remove-queued').last().click();
  assert.equal(await total.innerText(),'2 videos · 5m 6s remaining at 2×');
  await video(0).evaluate(v=>{ v.playbackRate=1; v.currentTime=14; });
  await menu.getByText('2 videos · 10m 6s remaining at 1×').waitFor();
  if (process.env.MVS_TEST_OUTPUT) await menu.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue-time.png')});
});

test('Summaries queue puts interrupted playback next with live progress, channel, category and lists',async t=>{
  const {page,worker,ids,card,video,add,menu,order} = await queueFixture(t);
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,old=>({...old,lists:['shortlist']}));
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },ids[1]);
  await card(1).getByText('Shortlist',{exact:true}).waitFor();
  for (const i of [1,2,3]) await add(i);
  const toggle = page.locator('#queue-toggle');
  const bounds = await toggle.boundingBox();
  assert.ok(bounds.x+bounds.width>1170 && bounds.y+bounds.height>790);
  await toggle.click();
  const first = menu.locator('.run-action').first();
  assert.equal(await first.locator('.queue-meta').innerText(),'Studio · Culture · Shortlist');
  assert.equal(await first.locator('.queue-time').innerText(),'12:36');
  assert.equal(await first.locator('svg').count(),0);
  const title = first.locator('.queue-title');
  const time = await first.locator('.queue-time').boundingBox();
  assert.ok(time.y > (await title.boundingBox()).y + 20);
  await title.hover();
  await page.waitForFunction(()=>document.querySelector('.queue-title span').getBoundingClientRect().left <
    document.querySelector('.queue-title').getBoundingClientRect().left-3);
  assert.deepEqual(await first.locator('.queue-time').boundingBox(),time);
  await page.mouse.move(5,5);
  assert.equal(await title.evaluate(el=>el.firstElementChild.getAnimations().length),0);
  await menu.locator('.primary').click();
  await video(1).waitFor();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='2');
  await toggle.click();
  await video(1).evaluate(v=>{v.pause(); v.currentTime=8;});
  await menu.locator('.queue-current progress[aria-valuetext="0:08 / 0:20"]').waitFor();
  assert.equal(await menu.locator('.queue-current .queue-time').innerText(),'0:08 / 0:20');
  assert.equal(await menu.locator('.queue-current progress').evaluate(el=>el.value),.4);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'queue-switch.png')});
  await menu.locator('.run-action').last().click();
  await video(3).waitFor();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='2');
  await toggle.click();
  assert.deepEqual(await order(),[ids[1],ids[2]]);
  assert.equal(await first.locator('progress').evaluate(el=>el.value),.4);
  await video(3).evaluate(v=>{v.currentTime=v.duration;});
  await video(1).waitFor();
  assert.equal(new URL(await card(1).locator('iframe').getAttribute('src')).searchParams.get('start'),'8');
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='1');
  await toggle.click();
  assert.deepEqual(await order(),[ids[2]]);
});

const floatingMedia = `<style>body{margin:0;background:#29383b}video{width:100%;height:100vh}</style>
      <video muted playsinline data-ready></video><script>
      const canvas=document.createElement('canvas'), paint=canvas.getContext('2d');
      canvas.width=640; canvas.height=360;
      setInterval(()=>{paint.fillStyle='#304953';paint.fillRect(0,0,640,360);
        paint.fillStyle='#ffe4ad';paint.beginPath();paint.arc(460,110,60,0,7);paint.fill();},100);
      const video=document.querySelector('video');
      video.srcObject=canvas.captureStream(10);
      video.onpause=()=>video.dataset.paused='yes';
      video.onplaying=()=>video.dataset.paused='no';
      video.onclick=()=>video.paused ? video.play() : video.pause();
      </script>`;

test('Summaries floats the same playing video on collapse even when its card is visible',async t=>{
  const {page,card,add,menu,video,order,ids} = await queueFixture(t,{autoplay:false});
  // The floating player requires a video track, unlike the seekable audio fixture.
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:floatingMedia}));
  await page.emulateMedia({reducedMotion:'reduce'});
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  const first = card(0), expand = first.locator('.expand-video');
  const title = first.locator('.return-video');
  const original = await video(0).elementHandle();
  await expand.click();
  assert.ok(await title.isHidden());
  await expand.click();
  await original.evaluate(v=>v.play());
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='1');
  const floating = async ()=>{
    await title.waitFor();
    assert.ok(await first.locator('.video-media').evaluate(el=>{
      const box = el.getBoundingClientRect();
      return box.top>=0 && box.bottom<=innerHeight && getComputedStyle(el.querySelector('iframe')).position==='fixed';
    }));
    assert.ok(await original.evaluate(v=>v.isConnected && !v.paused && v.currentTime>0));
  };
  await expand.click();
  await floating();
  await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
  await page.waitForFunction(()=>scrollY>0);
  await page.evaluate(()=>scrollTo(0,0));
  await floating();
  await title.click();
  await title.waitFor({state:'hidden'});
  await expand.click();
  await page.keyboard.press('Escape');
  await floating();
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[1]]);
  await menu.locator('.queue-current').click();
  await page.locator('body.focus-open').waitFor();
  await original.evaluate(v=>{v.tabIndex=0;v.focus();});
  await page.keyboard.press('Escape');
  await floating();
  await first.getByText('Return video here',{exact:true}).click();
  await title.waitFor({state:'hidden'});
  await expand.click();
  await page.keyboard.press('e');
  await floating();
  await original.evaluate(v=>v.pause());
  await title.waitFor();
  await expand.click();
  await expand.click();
  assert.ok(await title.isHidden());
  assert.ok(await original.evaluate(v=>v.isConnected && v.paused));
  await original.evaluate(v=>v.play());
  await expand.click();
  await expand.click();
  await floating();
  await original.evaluate(v=>v.pause());
  await first.locator('.floating-controls').getByRole('button',{name:'Close player'}).press('Enter');
  assert.equal(await first.locator('iframe').count(),0);
  assert.ok(await first.locator('.thumbnail-link:focus').isVisible());
  assert.ok(await title.isHidden());
});

test('Summaries floats only on return to the grid and releases the player on takeover or close',async t=>{
  const {page,card,video} = await queueFixture(t);
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:floatingMedia}));
  const first = card(0), title = first.locator('.return-video');
  await first.locator('.expand-video').click();
  await video(0).evaluate(v=>v.play());
  await first.locator('.theatre-video').click();
  await page.keyboard.press('Escape');
  await page.locator('body.focus-open:not(.theatre-open)').waitFor();
  assert.ok(await title.isHidden());
  await first.locator('.open-chat').click();
  await video(0).evaluate(v=>{v.tabIndex=0;v.focus();});
  await page.keyboard.press('Escape');
  await page.locator('#video-panel').waitFor({state:'hidden'});
  assert.ok(await first.evaluate(el=>el.classList.contains('focus-video')));
  await page.keyboard.press('Escape');
  await title.waitFor();
  await card(1).locator('.thumbnail-link').click();
  await video(1).evaluate(v=>v.play());
  await title.waitFor({state:'hidden'});
  assert.ok(await first.locator('.thumbnail-link').isHidden());
  assert.ok(await video(0).evaluate(v=>!v.paused));
  await first.locator('.theatre-video').click();
  await page.keyboard.press('Escape');
  await title.waitFor();
  assert.equal(await page.locator('.return-video:visible').count(),1);
  await first.locator('.player-close').click();
  assert.ok(await title.isHidden());
  assert.ok(await first.getByText('Watch here').isVisible());
  assert.equal(await first.locator('iframe').count(),0);
});

test('Summaries floating controls open expanded and theatre views without reloading or moving the player',async t=>{
  const {page,card,video,add,order,ids} = await queueFixture(t,{autoplay:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:floatingMedia}));
  const item = card(1), bar = item.locator('.floating-controls');
  const expand = bar.getByRole('button',{name:'Expand video',exact:true});
  const theatre = bar.getByRole('button',{name:'Theatre mode',exact:true});
  await add(2);
  await item.locator('.thumbnail-link').click();
  const original = await video(1).elementHandle();
  await original.evaluate(v=>v.play());
  await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
  await bar.waitFor();
  const scroll = await page.evaluate(()=>scrollY);
  const initial = await bar.boundingBox();
  await expand.click();
  await item.locator('.video-media:focus').waitFor();
  assert.ok(await item.evaluate(el=>el.matches('body.focus-open:not(.theatre-open) .focus-video')));
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused));
  await page.keyboard.press('Escape');
  await bar.waitFor();
  assert.equal(await page.evaluate(()=>scrollY),scroll);
  assert.deepEqual(await bar.boundingBox(),initial);
  await theatre.click();
  assert.ok(await item.evaluate(el=>el.matches('body.theatre-open .focus-video')));
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused));
  await page.keyboard.press('Escape');
  await bar.waitFor();
  assert.deepEqual(await bar.boundingBox(),initial);
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[2]]);
  await page.keyboard.press('Escape');
  await original.evaluate(v=>v.pause());
  await page.setViewportSize({width:272,height:560});
  // The floating player fits itself to the viewport on the next resize event.
  await page.waitForFunction(()=>document.querySelector('.floating-video .floating-controls')
    ?.getBoundingClientRect().right <= innerWidth);
  assert.ok(await bar.evaluate(el=>el.scrollWidth<=el.clientWidth &&
    [...el.children].every(button=>button.offsetWidth>=30)));
  const narrow = await bar.boundingBox();
  await expand.press('ArrowDown');
  assert.deepEqual(await bar.boundingBox(),narrow);
  await theatre.press('Enter');
  await page.locator('body.theatre-open').waitFor();
  assert.ok(await original.evaluate(v=>v.isConnected && v.paused));
});

test('Summaries floats a playing video when scrolling up to a newer save and restores it inline',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await page.setViewportSize({width:480,height:640});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:floatingMedia}));
  const card = page.locator('.video[data-video="'+ids[0]+'"]');
  const media = card.locator('.video-media'), title = card.locator('.return-video');
  await card.locator('.thumbnail-link').click();
  const original = await card.frameLocator('iframe').locator('video').elementHandle();
  await original.evaluate(v=>v.play());

  const newer = 'newer000001';
  ids.push(newer);
  await worker.evaluate(async ({first,id})=>{
    const db = MVSLuna.storage(indexedDB);
    const {savedAt} = await db(first);
    await db(id,()=>({
      id,job:id,status:'ready',videoUrl:'https://www.youtube.com/watch?v='+id,
      title:'Newer lesson',summary:'A new save.',savedAt:savedAt+1000
    }));
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },{first:ids[0],id:newer});
  await page.locator('.video:first-child[data-video="'+newer+'"]').waitFor();
  const center = ()=>media.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await center();
  await title.waitFor({state:'hidden'});
  await page.evaluate(()=>scrollTo(0,0));
  assert.ok(await media.evaluate(el=>el.getBoundingClientRect().top>=innerHeight));
  await title.waitFor();
  assert.ok(await card.locator('iframe').evaluate(el=>{
    const box = el.getBoundingClientRect();
    return box.top>=0 && box.bottom<=innerHeight && getComputedStyle(el).position==='fixed';
  }));
  await center();
  await title.waitFor({state:'hidden'});
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused && v.currentTime>0));
});

test('Summaries pins the most recently playing grid video through scrolling, pause and close',async t=>{
  const {page,ids,worker} = await reviewFixture(t,{review:false,extra:18});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesColumns')));
  await page.waitForLoadState('networkidle');
  let loads = 0;
  await page.route('https://www.youtube.com/embed/**',route=>{
    loads++;
    return route.fulfill({contentType:'text/html',body:floatingMedia});
  });
  const card = i=>page.locator('.video[data-video="'+ids[i]+'"]');
  const frame = i=>card(i).locator('iframe');
  const video = i=>card(i).frameLocator('iframe').locator('video');
  for (const i of [0,1]) {
    await card(i).locator('.thumbnail-link').click();
    await video(i).evaluate(v=>v.play());
  }
  const pinned = async i=>{
    await card(i).locator('.return-video').waitFor();
    assert.equal(await page.locator('.return-video:visible').count(),1);
    assert.ok(await frame(i).evaluate(el=>{
      const b=el.getBoundingClientRect();
      return b.top>=0 && b.bottom<innerHeight && b.right<=innerWidth &&
        document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===el;
    }));
  };
  await scrollForMore(page,24);
  await pinned(1);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'sticky-player.png')});
  await video(1).click();
  assert.ok(await video(1).evaluate(v=>v.paused));
  await pinned(1);
  await video(1).click();
  assert.ok(await video(1).evaluate(v=>!v.paused));
  await pinned(1);
  await page.emulateMedia({reducedMotion:'no-preference'});
  const start = await page.evaluate(()=>{
    window.returnScroll = [];
    addEventListener('scroll',()=>returnScroll.push(scrollY));
    addEventListener('scrollend',()=>window.returnFinished=true,{once:true});
    return scrollY;
  });
  await card(1).locator('.return-video').click();
  await page.waitForFunction(()=>window.returnFinished && !document.querySelector('.floating-video') &&
    document.activeElement.matches('.video-media') && document.activeElement.getBoundingClientRect().top>=0);
  assert.ok(await page.evaluate(y=>returnScroll.some(top=>top>scrollY+50 && top<y-50),start));
  assert.ok((await frame(1).boundingBox()).y>=0);
  await card(1).locator('.player-close').click();
  await chooseLayout(page,1);
  await scrollForMore(page,26);
  await pinned(0);
  await page.setViewportSize({width:360,height:630});
  await pinned(0);
  await page.mouse.click(6,6);
  await page.keyboard.press('Space');
  await card(0).frameLocator('iframe').locator('video[data-paused=yes]').waitFor();
  await pinned(0);
  await page.keyboard.press('Space');
  await card(0).frameLocator('iframe').locator('video[data-paused=no]').waitFor();
  await pinned(0);
  await video(0).click();
  await card(0).locator('.return-video').click();
  await page.locator('.return-video:visible').waitFor({state:'hidden'});
  assert.equal(loads,2);
});

test('Summaries moves, resizes and restores the floating player without losing playback or covering the queue',async t=>{
  const {page,worker,card,add,video,menu} = await queueFixture(t);
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesFloatingPlayer')));
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:floatingMedia}));
  const frame = card(0).locator('iframe');
  const title = card(0).locator('.return-video');
  const grip = card(0).locator('.resize-video');
  const pin = async ()=>{
    await card(0).locator('.thumbnail-link').click();
    await video(0).evaluate(v=>v.play());
    await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
    await title.waitFor();
  };
  const drag = async (control,dx,dy,cancel=false)=>{
    const {x,y,width,height} = await control.boundingBox();
    await page.mouse.move(x+width/2,y+height/2);
    await page.mouse.down();
    await page.mouse.move(x+width/2+dx,y+height/2+dy,{steps:6});
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  for (const i of [1,2,3,4]) await add(i);
  await pin();
  const initial = await frame.boundingBox();
  assert.equal(initial.x+initial.width,1184);
  assert.equal(initial.y,12);
  const scroll = await page.evaluate(()=>scrollY);
  await drag(grip,-120,68);
  const large = await frame.boundingBox();
  assert.equal(large.width,initial.width+120);
  assert.equal(large.x+large.width,1184);
  await drag(title,-90,410);
  const moved = await frame.boundingBox();
  assert.deepEqual(moved,{...large,x:large.x-90,y:large.y+410});
  assert.equal(await page.evaluate(()=>scrollY),scroll);
  assert.equal(await video(0).evaluate(v=>v.paused),false);
  await drag(title,-100,-100,true);
  assert.deepEqual(await frame.boundingBox(),moved);
  await page.click('#queue-toggle');
  const panel = await menu.boundingBox();
  assert.ok(panel.y+panel.height<=moved.y);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'floating.png')});
  await page.reload();
  await pin();
  assert.deepEqual(await frame.boundingBox(),moved);
  await page.setViewportSize({width:360,height:570});
  await page.waitForFunction(()=>document.querySelector('iframe').offsetWidth<=328);
  const narrow = await title.boundingBox();
  assert.ok(narrow.x>=0 && narrow.x+narrow.width<=360 && narrow.y+narrow.height<520);
  await page.setViewportSize({width:1200,height:820});
  await page.waitForFunction(w=>document.querySelector('iframe').offsetWidth===w,moved.width);
  assert.deepEqual(await frame.boundingBox(),moved);
  await title.press('ArrowUp');
  assert.equal((await frame.boundingBox()).y,moved.y-20);
  await grip.press('ArrowRight');
  assert.equal((await frame.boundingBox()).width,moved.width-20);
  await grip.click();
  assert.deepEqual(await frame.boundingBox(),initial);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.ok(await title.evaluate(el=>{
    const before = scrollY;
    el.click();
    return scrollY<before && document.activeElement.matches('.video-media');
  }));
});

test('Summaries queue expands on hover and stays below the theatre picture',async t=>{
  const {page,card,add,menu,video} = await queueFixture(t);
  await add(1);
  await page.mouse.move(0,0);
  const button = page.locator('#queue-toggle');
  const small = await button.boundingBox();
  assert.ok(small.width<90 && small.y+small.height>=808);
  await button.hover();
  await page.waitForFunction(w=>document.querySelector('#queue-toggle').offsetWidth>w+32,small.width);
  await page.mouse.move(0,0);
  await page.waitForFunction(w=>document.querySelector('#queue-toggle').offsetWidth<=Math.ceil(w),small.width);
  await card(0).locator('.thumbnail-link').click();
  await video(0).waitFor();
  await card(0).locator('.theatre-video').click();
  await button.waitFor({state:'hidden'});
  const grid = page.locator('.videos');
  await grid.evaluate(el=>el.scrollTop=el.scrollHeight);
  await button.click();
  const picture = await card(0).locator('iframe').boundingBox();
  for (const part of [button,menu]) assert.ok((await part.boundingBox()).y>=picture.y+picture.height);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'theatre-queue.png')});
  await grid.evaluate(el=>el.scrollTop=0);
  await menu.waitFor({state:'hidden'});
  await button.waitFor({state:'hidden'});
  await page.keyboard.press('Escape');
  await button.waitFor();
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.mouse.move(0,0);
  await button.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  assert.ok(await button.evaluate(el=>el.matches(':focus-visible') && el.offsetWidth>96 &&
    !el.getAnimations({subtree:true}).length));
});

test('Summaries queue advances the theatre player on content end only, then stops after the last video',async t=>{
  const {page,card,add,video} = await queueFixture(t);
  await card(0).locator('.thumbnail-link').click();
  await video(0).evaluate(v=>v.play());
  await card(0).locator('.theatre-video').click();
  await add(1);
  await add(2);
  const end = i=>video(i).evaluate(v=>{v.currentTime=v.duration;});
  await video(0).evaluate(v=>{v.closest('#movie_player').classList.add('ad-showing');});
  await end(0);
  await video(0).evaluate(async v=>{
    if (!v.ended) await new Promise(resolve=>v.onended=resolve);
    v.closest('#movie_player').classList.remove('ad-showing');
    await v.play();
    v.pause();
  });
  assert.equal(await page.locator('iframe').count(),1);
  await video(0).evaluate(v=>{ v.currentTime=19; });
  await page.waitForFunction(()=>document.querySelector('.focus-video progress').value===1);
  assert.ok(await card(0).locator('iframe').isVisible(),'95% watched is not the end of the queue item');
  await video(0).evaluate(v=>v.play());
  await end(0);
  await video(1).waitFor();
  assert.ok(await card(1).evaluate(el=>el.matches('body.theatre-open .focus-video')));
  await end(1);
  await video(2).waitFor();
  await page.waitForFunction(()=>document.querySelector('#queue-toggle').hidden);
  await end(2);
  await page.waitForFunction(()=>document.querySelector('.focus-video progress').value===1);
  assert.equal(await page.locator('iframe').count(),1);
  assert.ok(await video(2).evaluate(v=>v.ended));
});

test('Watched starts at 95% in embeds and YouTube tabs without ending playback',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable}));
  const card = page.locator('.video').filter({hasText:'Photography lesson 1'});
  const count = n=>page.waitForFunction(n=>document.querySelector('#status-menu [value=watched] span').textContent===String(n),n);
  await card.locator('.thumbnail-link').click();
  const current = card.frameLocator('iframe').locator('video[data-ready]');
  await current.evaluate(async v=>{await v.play(); v.pause(); v.currentTime=18.9;});
  await page.waitForFunction(()=>document.querySelector('.video-media progress').value===18/20);
  await count(0);
  await current.evaluate(v=>{v.currentTime=19;});
  await count(1);
  assert.ok(await current.evaluate(v=>!v.ended));
  assert.equal(await card.locator('progress').evaluate(el=>el.value),1);
  const watch = await context.newPage();
  const url = 'https://www.youtube.com/watch?v='+ids[1];
  await watch.route(url,route=>route.fulfill({contentType:'text/html',body:seekableMedia(90)}));
  await watch.goto(url);
  const other = watch.locator('video[data-ready]');
  await other.evaluate(async v=>{await v.play(); v.currentTime=85;});
  await count(2);
  assert.ok(await other.evaluate(v=>!v.paused && !v.ended));
  await watch.close();
  await page.reload();
  await chooseStatus(page,'watched');
  assert.equal(await page.locator('.video').count(),2);
});

async function checkExistingSeek(iframe,link,seconds) {
  const frame = await (await iframe.elementHandle()).contentFrame();
  await frame.locator('video[data-ready]').evaluate(v=>v.currentTime=5);
  await link.click();
  await frame.waitForFunction(t=>document.querySelector('video').currentTime===t,seconds);
}

test('Summaries timestamps seek in the matching player without replacing it or changing playback',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false});
  let loads = 0;
  await page.route('https://www.youtube.com/embed/**',route=>{
    loads++;
    return route.fulfill({contentType:'text/html',body:seekableMedia(90)});
  });
  const cards = page.locator('.videos .video');
  const card = cards.nth(1);
  await card.locator('.thumbnail-link').click();
  const video = card.frameLocator('iframe').locator('video[data-ready]');
  await video.waitFor();
  const child = page.frames().find(frame=>frame.url().includes('/embed/'+ids[1]));
  await cards.first().locator('.thumbnail-link').click();
  const other = cards.first().frameLocator('iframe').locator('video[data-ready]');
  await other.waitFor();
  await video.evaluate(async v=>{
    v.playbackRate = 1.75;
    await v.play();
  });
  await card.locator('.moment strong').first().click();
  await child.waitForFunction(()=>document.querySelector('video').currentTime>62.2);
  const state = await video.evaluate(v=>[v.paused,v.playbackRate,v.muted]);
  assert.deepEqual(state,[false,1.75,true]);
  assert.equal(await other.evaluate(v=>v.currentTime),0);
  assert.equal(loads,2);
  assert.match(await card.locator('h2 a').getAttribute('href'),/review00001&t=62s$/);
  await video.evaluate(v=>{ v.pause(); v.currentTime = 2; });
  await page.keyboard.press('ArrowRight');
  await child.waitForFunction(()=>document.querySelector('video').currentTime===7);
  await card.locator('.expand-video').click();
  await card.locator('.verdict a').click();
  await child.waitForFunction(()=>document.querySelector('video').currentTime===62);
  assert.ok(await video.evaluate(v=>v.paused));
  assert.equal(loads,2);
});

test('Summaries keeps a timestamp chosen before the iframe responds',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  const card = page.locator('.video').first();
  const {promise,resolve} = Promise.withResolvers();
  let loads = 0;
  await page.route('https://www.youtube.com/embed/**',async route=>{
    loads++;
    await promise;
    await route.fulfill({contentType:'text/html',body:seekableMedia(90)});
  });
  try {
    await card.locator('.thumbnail-link').click();
    await card.locator('iframe').waitFor();
    await card.locator('.verdict a').click();
  } finally { resolve(); }
  await card.locator('h2 a[href$="&t=62s"]').waitFor({timeout:3000});
  assert.equal(await card.frameLocator('iframe').locator('video').evaluate(v=>v.currentTime),62);
  assert.equal(loads,1);
});

test('Summaries waits for cold media and confirms the YouTube seek before updating the link',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  let loads = 0;
  await page.route('https://www.youtube.com/embed/**',route=>{
    loads++;
    return route.fulfill({contentType:'text/html',body:seekableMedia(90).replace('video.src =',`
      video.parentElement.seekTo = (time,ahead)=>{
        video.dataset.jump = time+':'+ahead;
      };
      video.src = URL.createObjectURL(new MediaSource());
      window.finishLoading = ()=>video.src =`)});
  });
  const card = page.locator('.video').first();
  await card.locator('.thumbnail-link').click();
  const video = card.frameLocator('iframe').locator('video');
  await video.waitFor();
  assert.equal(await video.evaluate(v=>v.readyState),0);
  const title = card.locator('h2 a');
  const original = await title.getAttribute('href');
  await card.locator('.verdict a').click();
  await video.evaluate(()=>window.finishLoading());
  await card.frameLocator('iframe').locator('video[data-jump]').waitFor({timeout:2500});
  assert.equal(loads,1);
  assert.equal(await video.getAttribute('data-jump'),'62:true');
  assert.equal(await title.getAttribute('href'),original);
  await video.evaluate(v=>v.currentTime=62);
  await card.locator('h2 a[href$="&t=62s"]').waitFor();
  assert.ok(await video.evaluate(v=>v.paused));
});

// Helium can start navigation before Playwright attaches routing to a fresh
// tab. Verify the requested URL, then load it through the offline fixture.
async function openWatchTab(page,url,activate) {
  await page.evaluate(()=>{
    const create = chrome.tabs.create;
    chrome.tabs.create = (options,...args)=>{
      chrome.tabs.create = create;
      window.requestedUrl = options.url;
      return chrome.tabs.create({...options,url:'about:blank'},...args);
    };
  });
  const [watch] = await Promise.all([context.waitForEvent('page',{timeout:5000}),activate()]);
  assert.equal(await page.evaluate(()=>window.requestedUrl),url);
  await watch.goto(url,{timeout:6000});
  return watch;
}

test('Summaries offers the requested timestamp when YouTube stalls and clears it on recovery',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false});
  let loads = 0;
  await page.route('https://www.youtube.com/embed/**',route=>{
    loads++;
    return route.fulfill({contentType:'text/html',body:seekableMedia(90)});
  });
  const card = page.locator('.video').first();
  await card.locator('.thumbnail-link').click();
  const video = card.frameLocator('iframe').locator('video[data-ready]');
  await video.evaluate(v=>{ v.parentElement.seekTo = ()=>{}; });
  await card.locator('.verdict a').click();
  const fallback = card.getByRole('button',{name:'Open at 1:02 on YouTube ↗'});
  await fallback.waitFor({timeout:11000});
  const url = 'https://www.youtube.com/watch?v='+ids[0]+'&t=62s';
  const serve = route=>route.fulfill({contentType:'text/html',body:'Watch'});
  await context.route(url,serve);
  t.after(()=>context.unroute(url,serve));
  const opened = await openWatchTab(page,url,()=>fallback.click());
  await opened.close();
  await page.bringToFront();
  await video.evaluate(v=>v.currentTime=62);
  await fallback.waitFor({state:'detached'});
  assert.equal(loads,1);
});

function storyboard(id) {
  return {videoDetails:{videoId:id,lengthSeconds:'20'},storyboards:{playerStoryboardSpecRenderer:{
    spec:'https://i.ytimg.com/sb/'+id+'/storyboard3_L$L/$N.jpg?sqp=example|160#90#4#2#1#5000#M$M#rs$example'
  }}};
}
async function serveTimeline(page) {
  const requests = [];
  await page.route('https://www.youtube.com/watch?**',route=>{
    const id = new URL(route.request().url()).searchParams.get('v');
    requests.push(id);
    return route.fulfill({contentType:'text/html',body:'<script>var ytInitialPlayerResponse = '+JSON.stringify(storyboard(id))+';</script>'});
  });
  await page.route('https://i.ytimg.com/sb/**',route=>{
    const url = new URL(route.request().url());
    const second = url.pathname.endsWith('/M1.jpg');
    requests.push(url.pathname);
    return route.fulfill({contentType:'image/svg+xml',headers:{'access-control-allow-origin':'*'},
      body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="90">'+
        '<rect width="160" height="90" fill="'+(second?'blue':'red')+'"/>'+
        '<rect x="160" width="160" height="90" fill="'+(second?'yellow':'lime')+'"/></svg>'});
  });
  return requests;
}
async function hoverFraction(page,bar,fraction) {
  await bar.scrollIntoViewIfNeeded();
  const {x,y,width,height} = await bar.boundingBox();
  // Move along the bar too. Chromium can deliver the first move across a
  // frame boundary to the iframe element in the parent document.
  await page.mouse.move(x+width*fraction-2,y+height/2);
  await page.mouse.move(x+width*fraction,y+height/2,{steps:2});
}
async function expectPreview(preview,time,color) {
  await preview.locator('time').filter({hasText:time}).waitFor();
  const canvas = preview.locator('canvas');
  // Sample the rendered pixels. A canvas containing a cross-origin image
  // can't be read back from JavaScript in the page.
  const png = await canvas.screenshot();
  const pixel = await preview.page().evaluate(async data=>{
    const img = new Image();
    img.src = 'data:image/png;base64,'+data;
    await img.decode();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(img,0,0);
    return [...ctx.getImageData(14,14,1,1).data];
  },png.toString('base64'));
  // Chromium can round by one when compositing a color-managed screenshot.
  assert.ok(pixel[3]===255 && color.every((value,i)=>Math.abs(value-pixel[i])<=2),
    'Expected '+color+' in the thumbnail, got '+pixel);
}

test('Summaries timeline previews track the pointer across library, player and queue bars without seeking',async t=>{
  const {page,worker,ids,card,add,menu,video} = await queueFixture(t,{autoplay:false});
  // Include the end of the bar beside the resizable summary column.
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesColumns')));
  await chooseLayout(page,1);
  const requests = await serveTimeline(page);
  const media = card(0).locator('.video-media'), bar = media.locator('progress');
  const preview = page.locator('.mvs-timeline-preview');
  await media.hover();
  await page.waitForTimeout(200);
  assert.deepEqual(requests,[]);
  const bounds = await media.boundingBox();
  await hoverFraction(page,bar,.02);
  await expectPreview(preview,'0:00',[255,0,0]);
  assert.ok((await preview.boundingBox()).x >= bounds.x);
  await hoverFraction(page,bar,.37);
  await expectPreview(preview,'0:07',[0,255,0]);
  await hoverFraction(page,bar,.99);
  await expectPreview(preview,'0:19',[255,255,0]);
  const end = await preview.boundingBox();
  assert.ok(end.x+end.width <= bounds.x+bounds.width);
  assert.equal(await page.locator('iframe').count(),0);
  assert.equal(await bar.evaluate(el=>el.value),0);
  await media.hover();
  await preview.waitFor({state:'hidden'});
  await add(0);
  await page.click('#queue-toggle');
  const item = menu.locator('.action-choice').first();
  const queueBar = item.locator('progress');
  await item.locator('.queue-title').hover();
  await item.locator('.queue-preview:popover-open').waitFor();
  await hoverFraction(page,queueBar,.62);
  await expectPreview(preview,'0:12',[0,0,255]);
  await item.locator('.queue-meta').hover();
  await preview.waitFor({state:'hidden'});
  assert.ok(await item.locator('.queue-preview:popover-open').isVisible());
  assert.equal(await page.locator('iframe').count(),0);
  await page.keyboard.press('Escape');
  await card(0).locator('.thumbnail-link').click();
  await video(0).evaluate(v=>{v.currentTime=3;v.playbackRate=1.75;});
  await hoverFraction(page,bar,.38);
  await expectPreview(preview,'0:07',[0,255,0]);
  await card(0).locator('.expand-video').click();
  await hoverFraction(page,bar,.51);
  await expectPreview(preview,'0:10',[0,0,255]);
  assert.deepEqual(await video(0).evaluate(v=>[v.currentTime,v.playbackRate,v.paused]),[3,1.75,true]);
  assert.deepEqual(requests,[ids[0],'/sb/'+ids[0]+'/storyboard3_L0/M0.jpg','/sb/'+ids[0]+'/storyboard3_L0/M1.jpg']);
});

test('Summaries timeline fills missing player previews, yields to native thumbnails and ignores drags and ads',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false});
  await page.waitForLoadState('networkidle');
  const requests = await serveTimeline(page);
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable+`
    <style>body{margin:0}video{width:100%;height:100%}.ytPlayerProgressBarHost{position:absolute;inset:78% 5% 12%}</style>
    <div class="ytPlayerProgressBarHost"><div role="slider" style="height:100%"></div></div>
    <script>document.getElementById('movie_player').getPlayerResponse=()=>(${JSON.stringify(storyboard(ids[0]))})</script>`}));
  const card = page.locator('.video').first();
  await card.locator('.thumbnail-link').click();
  const frame = card.frameLocator('iframe'), video = frame.locator('video[data-ready]');
  const bar = frame.getByRole('slider'), preview = frame.locator('.mvs-timeline-preview');
  await frame.locator('#minimal-video-speed-root').waitFor({state:'attached'});
  await video.evaluate(v=>{v.currentTime=3; v.playbackRate=1.75;});
  await video.hover();
  await hoverFraction(page,bar,.37);
  await expectPreview(preview,'0:07',[0,255,0]);
  assert.deepEqual(requests,['/sb/'+ids[0]+'/storyboard3_L0/M0.jpg']);
  assert.deepEqual(await video.evaluate(v=>[v.currentTime,v.playbackRate,v.paused]),[3,1.75,true]);
  assert.ok(await frame.locator('#minimal-video-speed-root .panel').isHidden());
  // Moving directly between an out-of-process frame and the bottom strip
  // can skip pointerleave inside the frame (and on the strip on return).
  const strip = card.locator('.video-media progress'), bottom = card.locator('.mvs-timeline-preview');
  await hoverFraction(page,strip,.87);
  await expectPreview(bottom,'0:17',[255,255,0]);
  await preview.waitFor({state:'hidden'});
  await hoverFraction(page,bar,.38);
  await expectPreview(preview,'0:07',[0,255,0]);
  await bottom.waitFor({state:'hidden'});
  await video.evaluate(async v=>{
    await v.play();
    for (const type of ['pause','seeking','ratechange']) v.addEventListener(type,()=>v.dataset.interrupted=type);
  });
  await hoverFraction(page,bar,.09);
  await expectPreview(preview,'0:01',[255,0,0]);
  assert.deepEqual(await video.evaluate(v=>[v.currentTime>3,v.playbackRate,v.paused,v.dataset.interrupted]),
    [true,1.75,false,undefined]);
  await video.evaluate(v=>v.pause());
  await page.mouse.down();
  try {
    await hoverFraction(page,bar,.60);
    await preview.waitFor({state:'hidden'});
  } finally { await page.mouse.up(); }
  await video.evaluate(v=>v.parentElement.classList.add('ad-showing'));
  await hoverFraction(page,bar,.67);
  await page.waitForTimeout(240);
  assert.ok(await preview.isHidden());
  await video.evaluate(v=>v.parentElement.classList.remove('ad-showing'));
  await hoverFraction(page,bar,.25);
  await preview.locator('canvas').waitFor();
  await video.evaluate(()=>{
    document.body.insertAdjacentHTML('beforeend','<div class="ytPlayerStoryboardHost" style="position:absolute;top:15%"><canvas class="ytPlayerStoryboardStoryboardImage"></canvas></div>');
  });
  await preview.waitFor({state:'hidden'});
  await hoverFraction(page,bar,.74);
  await page.waitForTimeout(240);
  assert.ok(await preview.isHidden());
  const native = frame.locator('.ytPlayerStoryboardHost');
  assert.ok(await native.isVisible());
  await hoverFraction(page,strip,.87);
  await native.waitFor({state:'hidden'});
  await hoverFraction(page,bar,.37);
  await native.waitFor();
  await bottom.waitFor({state:'hidden'});
  assert.equal(requests.length,3);
});

test('Summaries timeline ignores late images, uses the latest pointer and never guesses a duration from captions',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false});
  const requests = await serveTimeline(page);
  const first = page.locator('.video-media progress').first();
  const second = page.locator('.video-media progress').nth(1);
  const preview = page.locator('.mvs-timeline-preview');
  const pending = Promise.withResolvers();
  await page.route('https://i.ytimg.com/sb/**/M0.jpg*',route=>pending.resolve(route),{times:1});
  const started = page.waitForRequest('https://i.ytimg.com/sb/**/M0.jpg*');
  await hoverFraction(page,first,.12);
  await started;
  await hoverFraction(page,first,.87);
  assert.equal(await preview.locator('time').innerText(),'0:17');
  await (await pending.promise).fallback();
  await expectPreview(preview,'0:17',[255,255,0]);
  const late = Promise.withResolvers();
  await page.route('https://www.youtube.com/watch?**',route=>late.resolve(route),{times:1});
  const loading = page.waitForRequest('https://www.youtube.com/watch?**');
  await hoverFraction(page,second,.25);
  await loading;
  await page.mouse.move(0,0);
  await (await late.promise).fallback();
  await page.waitForLoadState('networkidle');
  assert.ok(await preview.isHidden());
  assert.ok(!requests.some(url=>url.startsWith('/sb/'+ids[1]+'/')));

  // Review reuses the first video's sheets. Without an exact duration the
  // original card only has a lower bound from the last caption (9:53+).
  await page.click('#review');
  const review = page.locator('#review-body .video-media');
  await hoverFraction(page,review.locator('progress'),.12);
  await expectPreview(preview,'0:02',[255,0,0]);
  const reviewBar = await review.locator('progress').boundingBox();
  await page.mouse.move(reviewBar.x+reviewBar.width*.99,reviewBar.y+8);
  assert.ok(await preview.isVisible());
  await expectPreview(preview,'0:19',[255,255,0]);
  assert.equal(requests.filter(value=>value===ids[0]).length,1);
  assert.equal(await review.locator('iframe').count(),0);
});

test('Summaries timeline shows time without images, retries on return and plays the chosen time in a narrow queue',async t=>{
  const {page,ids,worker,menu,video} = await queueFixture(t,{autoplay:false});
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,row=>({...row,watching:true,resumeSeconds:5,resumeDuration:20}));
  },ids[0]);
  await page.route('https://i.ytimg.com/vi/**',route=>route.abort());
  await page.reload();
  await page.setViewportSize({width:320,height:450});
  const requests = await serveTimeline(page);
  await page.route('https://i.ytimg.com/sb/**',route=>route.abort(),{times:1});
  await page.click('#queue-toggle');
  const row = menu.locator('.queue-resume');
  const bar = row.locator('progress');
  const preview = row.locator('.mvs-timeline-preview');
  const failed = page.waitForEvent('requestfailed',request=>request.url().includes('/sb/'));
  await hoverFraction(page,bar,.74);
  await failed;
  await preview.locator('time').waitFor();
  assert.equal(await preview.locator('time').textContent(),'0:14');
  assert.ok(await preview.locator('canvas').isHidden());
  assert.equal(await bar.evaluate(el=>el.value),.25);
  const bounds = await preview.boundingBox();
  assert.ok(bounds.x>=0 && bounds.y>=0 && bounds.x+bounds.width<=320 && bounds.y+bounds.height<=450);
  await row.locator('.queue-meta').hover();
  await preview.waitFor({state:'hidden'});
  await hoverFraction(page,bar,.79);
  await expectPreview(preview,'0:15',[255,255,0]);
  assert.deepEqual(requests,[ids[0],'/sb/'+ids[0]+'/storyboard3_L0/M1.jpg']);
  // The explicit choice takes precedence over resume at 0:05 and autoplay off.
  await page.mouse.down();
  await page.mouse.up();
  await video(0).waitFor();
  const src = new URL(await page.locator('.video-media iframe').getAttribute('src'));
  assert.equal(src.searchParams.get('start'),'15');
  assert.equal(src.searchParams.get('autoplay'),'1');
  assert.ok(await video(0).evaluate(v=>!v.paused));
  assert.ok(await preview.isHidden());
});

test('Summaries timeline allows vertical drift and plays the previewed time, including on an open player',async t=>{
  const {page,card,video} = await queueFixture(t,{autoplay:false});
  const requests = await serveTimeline(page);
  const media = card(0).locator('.video-media'), bar = media.locator('progress');
  const preview = media.locator('.mvs-timeline-preview');
  const {x,y,width,height} = await bar.boundingBox();
  const move = (fraction,offset)=>page.mouse.move(x+width*fraction,y+height/2+offset);
  await move(.25,-17);
  await page.waitForTimeout(180);
  assert.ok(await preview.isHidden());
  assert.deepEqual(requests,[]);
  await move(.25,0);
  await expectPreview(preview,'0:05',[0,255,0]);
  await move(.64,-17);
  await expectPreview(preview,'0:12',[0,0,255]);
  await move(.76,8);
  await expectPreview(preview,'0:15',[255,255,0]);
  assert.equal(await media.locator('iframe').count(),0);
  await page.mouse.down();
  await page.mouse.up();
  const original = await video(0).elementHandle();
  const frame = media.locator('iframe');
  const src = new URL(await frame.getAttribute('src'));
  assert.equal(src.searchParams.get('start'),'15');
  assert.equal(src.searchParams.get('autoplay'),'1');
  assert.ok((await frame.getAttribute('allow')).includes('autoplay'));
  await original.evaluate(v=>{v.pause();v.currentTime=2;v.playbackRate=1.75;});
  await hoverFraction(page,bar,.37);
  await expectPreview(preview,'0:07',[0,255,0]);
  assert.deepEqual(await original.evaluate(v=>[v.currentTime,v.paused]),[2,true]);
  await page.mouse.down();
  await page.mouse.up();
  await card(0).locator('h2 a[href$="&t=7s"]').waitFor();
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused && v.currentTime>=7 && v.currentTime<11 && v.playbackRate===1.75));
  await card(0).locator('.player-close').click();
  await card(1).locator('.thumbnail-link').click();
  assert.equal(new URL(await card(1).locator('iframe').getAttribute('src')).searchParams.get('autoplay'),null);
  assert.ok(await video(1).evaluate(v=>v.paused));
});

test('Summaries timeline picks a time from Up next and Now playing without starting the row twice',async t=>{
  const {page,ids,card,add,menu,order,video} = await queueFixture(t,{autoplay:false});
  await serveTimeline(page);
  await add(1);
  await add(0);
  await page.click('#queue-toggle');
  const item = menu.locator('.action-choice').last(), bar = item.locator('progress');
  await hoverFraction(page,bar,.16);
  const preview = menu.locator('.mvs-timeline-preview');
  await expectPreview(preview,'0:03',[255,0,0]);
  const {x,y,width} = await bar.boundingBox();
  await page.mouse.move(x+width*.37,y-9);
  await expectPreview(preview,'0:07',[0,255,0]);
  await page.mouse.down();
  await page.mouse.up();
  const original = await video(0).elementHandle();
  assert.equal(new URL(await card(0).locator('iframe').getAttribute('src')).searchParams.get('start'),'7');
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='1');
  await original.evaluate(v=>{v.pause();v.currentTime=2;});
  await page.click('#queue-toggle');
  const now = menu.locator('.queue-current progress');
  await hoverFraction(page,now,.62);
  await expectPreview(preview,'0:12',[0,0,255]);
  await page.mouse.down();
  await page.mouse.up();
  await card(0).locator('h2 a[href$="&t=12s"]').waitFor();
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused && v.currentTime>=12 && v.currentTime<16));
  assert.ok(await menu.isHidden());
  await page.click('#queue-toggle');
  assert.deepEqual(await order(),[ids[1]]);
  assert.equal(await page.locator('.video-media iframe').count(),1);
});

test('Summaries timeline accepts an immediate Review click while the duration lookup is pending',async t=>{
  const {page,ids} = await queueFixture(t,{autoplay:false});
  const requests = await serveTimeline(page);
  await page.click('#review');
  const media = page.locator('#review-body .video-media');
  const bar = media.locator('progress');
  await bar.click();
  const video = media.frameLocator('iframe').locator('video[data-ready]');
  await video.waitFor();
  const src = new URL(await media.locator('iframe').getAttribute('src'));
  assert.equal(src.searchParams.get('start'),'10');
  assert.ok(await video.evaluate(v=>!v.paused));
  assert.deepEqual(requests,[ids[0]]);
});

test('Summaries timeline offers the chosen time if the initial play stalls before a seek',async t=>{
  const {page,card,video} = await queueFixture(t,{autoplay:false});
  await serveTimeline(page);
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable}));
  await card(0).locator('.video-media progress').click();
  await video(0).waitFor();
  const fallback = card(0).getByRole('button',{name:'Open at 0:10 on YouTube ↗'});
  assert.ok(await fallback.isHidden());
  await fallback.waitFor({timeout:11000});
  await video(0).evaluate(v=>v.play());
  await fallback.waitFor({state:'hidden'});
  assert.ok(await video(0).evaluate(v=>!v.paused));
});

test('Summaries timeline drops a delayed click after another selection and reports a missing duration',async t=>{
  const {page,card,video,worker,ids} = await queueFixture(t,{autoplay:false});
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,row=>({...row,duration:null}));
  },ids[2]);
  await page.reload();
  await serveTimeline(page);
  const pending = Promise.withResolvers();
  await page.route('https://www.youtube.com/watch?**',route=>pending.resolve(route),{times:1});
  const finished = page.waitForEvent('requestfinished',request=>request.url().includes('/watch?'));
  await card(0).locator('.video-media progress').click();
  const late = await pending.promise;
  await card(1).locator('.thumbnail-link').click();
  await video(1).waitFor();
  await late.fallback();
  await finished;
  await page.route('https://www.youtube.com/watch?**',route=>route.abort(),{times:1});
  await card(2).locator('.video-media progress').click();
  await page.locator('#error-toast').getByText(/Couldn’t find the duration/).waitFor();
  assert.equal(await page.locator('.video-media iframe').count(),1);
  assert.ok(await video(1).evaluate(v=>v.paused));
});

test('Summaries timeline ignores a drag and can play from zero instead of a saved position',async t=>{
  const {page,worker,ids,card,video} = await queueFixture(t,{autoplay:false});
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,row=>({...row,watching:true,resumeSeconds:7,resumeDuration:20}));
  },ids[0]);
  await page.reload();
  const media = card(0).locator('.video-media'), bar = media.locator('progress');
  await hoverFraction(page,bar,.10);
  await page.mouse.down();
  await hoverFraction(page,bar,.60);
  await page.mouse.up();
  assert.equal(await media.locator('iframe').count(),0);
  await hoverFraction(page,bar,.01);
  assert.equal(await media.locator('.mvs-timeline-preview time').innerText(),'0:00');
  await page.mouse.down();
  await page.mouse.up();
  await video(0).waitFor();
  assert.ok(await video(0).evaluate(v=>!v.paused));
  assert.equal(new URL(await media.locator('iframe').getAttribute('src')).searchParams.get('start'),null);
});

test('Summaries timeline plays after YouTube handles a click but leaves native drags and ads alone',async t=>{
  const {page,card,video} = await queueFixture(t,{autoplay:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable+`
    <style>body{margin:0}.ytPlayerProgressBarHost{position:absolute;inset:68% 5% 17%}</style>
    <div class="ytPlayerProgressBarHost"><div role="slider" style="height:100%"></div></div>
    <script>
      document.querySelector('[role=slider]').onclick = ()=>{
        if (video.closest('.ad-showing')) return;
        video.dataset.native = 'yes';
        video.currentTime = 9.5;
      };
    </script>`}));
  await card(0).locator('.thumbnail-link').click();
  const frame = card(0).frameLocator('iframe'), native = frame.getByRole('slider');
  await frame.locator('#minimal-video-speed-root').waitFor({state:'attached'});
  await video(0).evaluate(async v=>{
    await v.play();
    v.pause();
    v.playbackRate=1.5;
    v.parentElement.classList.add('ad-showing');
  });
  await native.click();
  await page.waitForTimeout(100);
  assert.ok(await video(0).evaluate(v=>v.paused && v.currentTime<.5));
  await video(0).evaluate(v=>v.parentElement.classList.remove('ad-showing'));
  await hoverFraction(page,native,.20);
  await page.mouse.down();
  await hoverFraction(page,native,.80);
  await page.mouse.up();
  await page.waitForTimeout(100);
  assert.ok(await video(0).evaluate(v=>v.paused));
  await video(0).evaluate(v=>{v.currentTime=2;v.onplaying=()=>v.dataset.start=v.currentTime;});
  await native.click();
  const playing = frame.locator('video[data-start]');
  await playing.waitFor();
  assert.ok(await playing.evaluate(v=>v.dataset.native==='yes' && Number(v.dataset.start)>=9.5 &&
    Number(v.dataset.start)<10 && !v.paused && v.playbackRate===1.5));
});

test('Summaries leaves the playback speed alone on the YouTube timeline and during a drag',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable+`
    <style>body{margin:0}video{width:100%;height:100%}.ytp-progress-bar{position:absolute;inset:70% 0 20%}</style>
    <div class="ytp-progress-bar" role="slider"></div>`}));
  const card = page.locator('.video').first();
  await card.locator('.thumbnail-link').click();
  const frame = card.frameLocator('iframe');
  const video = frame.locator('video[data-ready]');
  await frame.locator('#minimal-video-speed-root').waitFor({state:'attached'});
  await video.evaluate(v=>v.playbackRate=1.75);
  const child = await (await card.locator('iframe').elementHandle()).contentFrame();
  const atSpeed = rate=>child.waitForFunction(r=>document.querySelector('video').playbackRate===r,rate);
  await video.hover();
  await atSpeed(1);
  await frame.getByRole('slider').hover();
  await atSpeed(1.75);
  const {x,y,width,height} = await video.boundingBox();
  await page.mouse.down();
  try {
    await page.mouse.move(x+width*.65,y+height*.5);
    assert.equal(await video.evaluate(v=>v.playbackRate),1.75);
  } finally { await page.mouse.up(); }
});

test('Summaries loads a timestamp from an unstarted embed and leaves an ad alone',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  const requests = [];
  await page.route('https://www.youtube.com/embed/**',route=>{
    requests.push(route.request().url());
    return route.fulfill({contentType:'text/html',body:requests.length === 1 ?
      '<button>Play video</button>' : seekableMedia(90)});
  });
  const card = page.locator('.video').first();
  await card.locator('.thumbnail-link').click();
  const frame = card.frameLocator('iframe');
  await frame.getByText('Play video').waitFor();
  await card.locator('.verdict a').click();
  const video = frame.locator('video[data-ready]');
  await video.evaluate(v=>v.parentElement.classList.add('ad-showing'));
  assert.match(requests[1],/&start=62$/);
  await card.locator('.verdict a').click();
  await page.locator('#toast').getByText(/Couldn’t jump/).waitFor();
  assert.equal(await video.evaluate(v=>v.currentTime),0);
  assert.equal(requests.length,2);
});

test('Summaries seeks by seconds or tenths and opens YouTube at the playhead',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable}));
  const card = page.locator('.video').first();
  await card.locator('.thumbnail-link').click();
  const media = card.frameLocator('iframe').locator('video[data-ready]');
  await media.waitFor();
  const child = page.frames().find(frame=>frame.url().includes('/embed/'));
  const at = expected=>child.waitForFunction(time=>Math.abs(document.querySelector('video').currentTime-time)<.05,expected);
  await card.locator('.summary-text').click();
  for (const [key,time] of [['ArrowRight',5],['j',0],['l',10],['1',2],['ArrowLeft',0],['5',10],['9',18],['0',0],['8',16],['ArrowLeft',11]]) {
    await page.keyboard.press(key);
    await at(time);
  }
  assert.ok(await media.evaluate(v=>v.paused));
  await page.keyboard.press('Shift+ArrowRight');
  const url = 'https://www.youtube.com/watch?v='+ids[0]+'&t=11s';
  const serve = route=>route.fulfill({contentType:'text/html',body:'Watch'});
  await context.route(url,serve);
  t.after(()=>context.unroute(url,serve));
  const opened = await openWatchTab(page,url,()=>page.keyboard.press('o'));
  await opened.close();
  await page.click('#review');
  await page.click('#reviewer .thumbnail-link');
  await page.frameLocator('#reviewer iframe').locator('video[data-ready]').waitFor();
  const review = page.frames().find(frame=>frame!==child && frame.url().includes('/embed/'));
  await page.keyboard.press('ArrowRight');
  await review.waitForFunction(()=>document.querySelector('video').currentTime===5);
  await page.keyboard.press('l');
  await review.waitForFunction(()=>document.querySelector('video').currentTime===15);
  await page.keyboard.press('j');
  await review.waitForFunction(()=>document.querySelector('video').currentTime===5);
  await review.evaluate(()=>{
    const button = document.createElement('button');
    button.className = 'ytp-mute-button';
    button.onclick = ()=>{ document.querySelector('video').muted = false; button.dataset.clicked = 'yes'; };
    document.querySelector('#movie_player').append(button);
  });
  await page.keyboard.press('m');
  await review.waitForFunction(()=>document.querySelector('.ytp-mute-button').dataset.clicked==='yes');
  assert.equal(await media.evaluate(v=>v.muted),true);
  await at(11);
  assert.equal(await page.locator('#reviewer .review-title').getAttribute('href'),'https://www.youtube.com/watch?v='+ids[0]);
});

test('Summaries shortcuts follow the most recently focused grid player until it closes',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable}));
  const cards = page.locator('.video');
  const player = i=>cards.nth(i).frameLocator('iframe').locator('video[data-ready]');
  for (const i of [0,1]) {
    await cards.nth(i).locator('.thumbnail-link').click();
    await player(i).waitFor();
  }
  const at = (i,time)=>page.frames().find(frame=>frame.url().includes('/embed/review0000'+i))
    .waitForFunction(expected=>document.querySelector('video').currentTime===expected,time,{timeout:2500});
  await cards.first().locator('.summary-text').click();
  await player(0).hover();
  await page.keyboard.down('m');
  await page.keyboard.down('m');
  await page.keyboard.up('m');
  await page.keyboard.press('l');
  await at(1,10);
  assert.equal(await player(1).evaluate(v=>v.muted),false);
  assert.deepEqual(await player(0).evaluate(v=>[v.currentTime,v.muted]),[0,true]);
  await player(0).click();
  await cards.first().locator('.summary-text').click();
  await page.keyboard.press('3');
  await at(0,6);
  await at(1,10);
  await cards.first().locator('.player-close').click();
  await cards.nth(1).locator('.summary-text').click();
  await page.keyboard.press('m');
  await page.keyboard.press('j');
  await at(1,0);
  assert.equal(await player(1).evaluate(v=>v.muted),true);
});

test('Summaries number keys follow the last player after the first video ends',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekableMedia(100)}));
  const card = i=>page.locator('.video').filter({has:page.locator('h2 a[href*="?v='+ids[i]+'"]')});
  const video = i=>card(i).frameLocator('iframe').locator('video[data-ready]');
  await card(0).locator('.thumbnail-link').click();
  await video(0).evaluate(async v=>{await v.play(); v.currentTime=v.duration;});
  await page.waitForFunction(()=>document.querySelector('.video-media progress').value===1);
  await card(1).locator('.thumbnail-link').click();
  await video(1).evaluate(v=>{v.tabIndex=0;});
  await video(1).click();
  const child = page.frames().find(frame=>frame.url().includes('/embed/'+ids[1]));
  const seek = async digits=>{
    for (const digit of digits) {
      await page.keyboard.press(digit);
      await child.waitForFunction(time=>Math.abs(document.querySelector('video').currentTime-time)<.1,
        Number(digit)*10,{timeout:2000});
    }
    assert.ok(await video(0).evaluate(v=>v.ended));
  };
  await seek('1234567890');
  await card(0).locator('.summary-text').click();
  await seek('9876543210');
  await card(0).locator('.expand-video').click();
  await card(0).locator('.summary-text').click();
  await page.keyboard.press('m');
  await page.frames().find(frame=>frame.url().includes('/embed/'+ids[0]))
    .waitForFunction(()=>!document.querySelector('video').muted);
  await video(1).click();
  await video(1).evaluate(v=>v.play());
  await card(1).locator('.summary-text').click();
  await page.keyboard.press('5');
  await child.waitForFunction(()=>{
    const video = document.querySelector('video');
    return !video.paused && video.currentTime>=50 && video.currentTime<52;
  });
  assert.ok(await video(0).evaluate(v=>v.ended));
});

test('Summaries updates In progress first on return without moving the active player',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false,extra:6});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesSort')));
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable}));
  await page.selectOption('#sort','in-progress');
  await scrollForMore(page,14);
  await page.locator('.thumbnail-link').last().click();
  const video = page.frameLocator('iframe').locator('video[data-ready]');
  await video.evaluate(v=>v.play());
  await page.waitForFunction(()=>document.querySelector('#status-menu [value=watching] span').textContent==='1');
  assert.ok(await video.evaluate(v=>!v.paused));
  assert.equal(await page.locator('.video').count(),14);
  assert.equal(await page.locator('.video').last().locator('iframe').count(),1);
  await page.click('.player-close');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#sort').value==='in-progress');
  assert.ok((await page.locator('.video h2 a').first().getAttribute('href')).endsWith(ids.at(-1)));
  await page.locator('.thumbnail-link').first().click();
  await video.evaluate(async v=>{await v.play(); v.currentTime=v.duration;});
  await page.waitForFunction(()=>document.querySelector('#status-menu [value=watched] span').textContent==='1');
  await page.click('.player-close');
  await page.locator('.video h2 a[href$="'+ids.at(-1)+'"]').waitFor({state:'detached'});
  await chooseStatus(page,'all');
  await scrollForMore(page,14);
  assert.ok((await page.locator('.video h2 a').last().getAttribute('href')).endsWith(ids.at(-1)));
});

test('In progress first orders watched videos by completion in All videos and Watched',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesSort')));
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const [i,completedAt] of [[0,undefined],[1,200],[3,200],[4,300],[5,undefined]])
      await db(ids[i],row=>({...row,watching:false,completedAt}));
  },ids);
  await page.reload();
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable}));
  await page.selectOption('#sort','in-progress');
  const order = ()=>page.locator('.video h2 a').evaluateAll(links=>links.map(link=>new URL(link.href).searchParams.get('v')));
  const completed = [ids[4],ids[1],ids[3],ids[0],ids[5]];
  await chooseStatus(page,'all');
  assert.deepEqual(await order(),[ids[2],ids[6],ids[7],...completed]);
  await chooseStatus(page,'watched');
  assert.deepEqual(await order(),completed);
  await chooseStatus(page,'to-watch');
  await page.locator('.thumbnail-link').last().click();
  await page.frameLocator('iframe').locator('video[data-ready]').evaluate(async v=>{await v.play(); v.currentTime=v.duration;});
  await page.waitForFunction(()=>document.querySelector('#status-menu [value=watched] span').textContent==='6');
  await page.click('.player-close');
  await chooseStatus(page,'watched');
  assert.deepEqual(await order(),[ids[7],...completed]);
  await page.reload();
  await chooseStatus(page,'watched');
  assert.deepEqual(await order(),[ids[7],...completed]);
});

test('Summaries resumes unfinished playback after reload while explicit timestamps take precedence',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false});
  const serve = route=>route.fulfill({contentType:'text/html',body:seekableMedia(90)});
  await page.route('https://www.youtube.com/embed/**',serve);
  const card = page.locator('.video').first();
  const video = page.frameLocator('iframe').locator('video[data-ready]');
  const start = async()=>new URL(await page.locator('iframe').getAttribute('src')).searchParams.get('start');
  const observe = ()=>page.evaluate(id=>chrome.runtime.onMessage.addListener(message=>{
    if (message.type==='summary-playback-changed' && message.id===id)
      window.lastPosition = message.resumeSeconds;
  }),ids[0]);
  const saved = seconds=>page.waitForFunction(seconds=>window.lastPosition===seconds,seconds);
  await observe();
  const bar = card.locator('.video-media progress');
  const height = (await bar.boundingBox()).height;
  assert.equal(height,3);
  assert.equal(await bar.evaluate(el=>el.value),0);
  await card.locator('.thumbnail-link').click();
  await video.evaluate(async v=>{await v.play(); v.currentTime=9; v.pause();});
  await saved(9);
  assert.equal(await bar.evaluate(el=>el.value),0.1);
  assert.equal((await bar.boundingBox()).height,height);
  await page.reload();
  await observe();
  assert.equal(await bar.evaluate(el=>el.value),0.1);
  await card.locator('.thumbnail-link').click();
  assert.equal(await start(),'9');
  assert.ok(await video.evaluate(v=>v.paused));
  await page.click('.player-close');
  await card.locator('.expand-video').click();
  assert.equal(await start(),'9');
  assert.ok(await video.evaluate(v=>v.paused));
  await page.click('.player-close');
  await card.getByRole('button',{name:'Back to summaries'}).click();
  assert.equal(await card.locator('iframe').count(),0);
  assert.ok(await card.locator('.thumbnail-link').isVisible());
  await card.locator('.decision a').first().click();
  assert.equal(await start(),'62');
  await page.click('.player-close');
  const watch = await context.newPage();
  try {
    const url = 'https://www.youtube.com/watch?v='+ids[0];
    await watch.route(url,serve);
    await watch.goto(url);
    await watch.locator('video[data-ready]').evaluate(async v=>{await v.play(); v.currentTime=24; v.pause();});
    await saved(24);
  } finally { await watch.close(); }
  await page.click('#review');
  const reviewBar = page.locator('#reviewer .video-media progress');
  assert.equal(await reviewBar.evaluate(el=>el.value),24/90);
  await page.click('#reviewer .thumbnail-link');
  assert.equal(await start(),'24');
  await video.evaluate(async v=>{await v.play(); v.currentTime=v.duration;});
  await page.waitForFunction(()=>document.querySelector('#reviewer .video-media progress').value===1);
  await video.evaluate(async v=>{await v.play(); v.currentTime=2; v.pause();});
  await video.evaluate(v=>v.seeking ? new Promise(resolve=>v.onseeked=()=>resolve()) : null);
  assert.equal(await reviewBar.evaluate(el=>el.value),1);
});

test('Summaries In progress shows recent plays on return without moving cards during playback',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['summariesSort','summariesProgressSort'])));
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const [i,id] of ids.entries()) await db(id,old=>({...old,watching:true,resumeSeconds:6,resumeDuration:90,
      lastPlayedAt:i>=2 ? i : undefined}));
  },ids.slice(0,4));
  await page.reload();
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekableMedia(90)}));
  const order = ()=>page.locator('.video h2 a').evaluateAll(links=>links.map(link=>new URL(link.href).searchParams.get('v')));
  const initial = [ids[3],ids[2],ids[0],ids[1]];
  await page.selectOption('#sort','in-progress');
  assert.deepEqual(await order(),[...initial,...ids.slice(4)]);
  await chooseStatus(page,'watching');
  assert.deepEqual(await order(),initial);
  assert.equal(await page.locator('#sort option:checked').textContent(),'Recently played');
  await page.locator('.thumbnail-link').last().click();
  const video = page.frameLocator('iframe').locator('video[data-ready]');
  await video.waitFor();
  await chooseStatus(page,'to-watch');
  await chooseStatus(page,'watching');
  assert.deepEqual(await order(),initial,'opening the embed alone is not a play');
  await video.evaluate(async v=>{await v.play(); v.currentTime=12; v.pause();});
  await page.waitForFunction(()=>document.querySelectorAll('.video-media progress')[3].value>=12/90);
  await page.click('.player-close');
  await page.fill('#query','Studio');
  assert.deepEqual(await order(),initial);
  await chooseStatus(page,'to-watch');
  assert.equal(await page.inputValue('#sort'),'in-progress');
  assert.deepEqual(await order(),[ids[1],ids[3],ids[2],ids[0],...ids.slice(4)]);
  await chooseStatus(page,'watching');
  assert.deepEqual(await order(),[ids[1],ids[3],ids[2],ids[0]]);
  await page.selectOption('#sort','saved-new');
  assert.deepEqual(await order(),ids.slice(0,4));
  await page.reload();
  await chooseStatus(page,'watching');
  assert.deepEqual(await order(),ids.slice(0,4));
});

test('Archive keeps the finished player and chat draft open until the user closes it',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable}));
  const card = page.locator('.video').filter({hasText:'Photography lesson 1'});
  await card.locator('.thumbnail-link').click();
  await card.locator('.open-chat').click();
  await page.fill('.chat-entry textarea','What did I miss?');
  await page.frameLocator('iframe').locator('video[data-ready]').evaluate(async v=>{await v.play(); v.currentTime=v.duration;});
  await page.waitForFunction(()=>document.querySelector('#status-menu [value=watched] span').textContent==='1');
  await card.locator('.video-actions [data-command=archive]').click();
  await card.locator('.archive',{hasText:'Restore'}).waitFor();
  assert.ok(await card.locator('iframe').isVisible());
  assert.equal(await page.inputValue('.chat-entry textarea'),'What did I miss?');
  await page.click('.chat-close');
  await card.locator('.expand-video').click();
  await card.waitFor({state:'detached'});
  await chooseStatus(page,'archive');
  await card.waitFor();
});

test('Summaries In progress starts at 5% in the library and YouTube, independently of generation',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false});
  const serve = route=>route.fulfill({contentType:'text/html',body:seekableMedia(90)});
  await page.route('https://www.youtube.com/embed/**',serve);
  const count = n=>page.waitForFunction(n=>document.querySelector('#status-menu [value=watching] span').textContent===String(n),n);
  await page.locator('.thumbnail-link').first().click();
  const video = page.frameLocator('iframe').locator('video[data-ready]');
  await video.waitFor();
  await count(0);
  const checkpoint = (video,seconds)=>video.evaluate(async (v,seconds)=>{
    await v.play();
    v.pause();
    v.currentTime = seconds;
    await new Promise(resolve=>v.onseeked=resolve);
  },seconds);
  await checkpoint(video,4);
  await page.waitForFunction(()=>document.querySelector('.video-media progress').value===4/90);
  await page.reload();
  await count(0);
  await page.locator('.thumbnail-link').first().click();
  assert.equal(new URL(await page.locator('iframe').getAttribute('src')).searchParams.get('start'),'4');
  await checkpoint(video,4.5);
  await count(1);
  await page.reload();
  await count(1);
  await chooseStatus(page,'watching');
  assert.equal(await page.locator('.video').count(),1);
  const watch = await context.newPage();
  const url = 'https://www.youtube.com/watch?v='+ids[1];
  await watch.route(url,serve);
  await watch.goto(url);
  const other = watch.locator('video[data-ready]');
  await checkpoint(other,4);
  await count(1);
  await checkpoint(other,4.5);
  await count(2);
  assert.equal(await page.locator('.video').count(),2);
  await other.evaluate(async v=>{await v.play(); v.currentTime=v.duration;});
  await count(1);
  await watch.close();
  assert.equal(await page.locator('.video').count(),1,'a finished video in another tab leaves the results');
  await page.locator('.thumbnail-link').click();
  await page.click('.open-chat');
  await page.fill('.chat-entry textarea','What did I miss?');
  await video.evaluate(async v=>{ await v.play(); v.currentTime=v.duration; });
  await count(0);
  assert.equal(await page.locator('.focus-video iframe').count(),1,'keep the open player after completion');
  assert.equal(await page.locator('.video-media progress').evaluate(bar=>bar.value),1);
  assert.equal(await page.inputValue('.chat-entry textarea'),'What did I miss?');
  await page.click('.list-picker');
  await page.check('#membership input[value=shortlist]');
  await page.waitForSelector('#membership input[value=shortlist]:enabled:checked');
  await page.keyboard.press('Escape');
  await page.locator('#membership').waitFor({state:'hidden'});
  assert.ok(await page.locator('.chat-entry textarea').isVisible());
  assert.equal(await page.inputValue('.chat-entry textarea'),'What did I miss?');
  await page.click('.trash');
  await page.click('#confirm [value=cancel]');
  await page.click('.player-close');
  await page.locator('#empty').waitFor();
  assert.equal(await page.locator('.video').count(),0);
});

test('Question mark opens the shortcut guide on the page and in a focused player, except while typing',async t=>{
  const {page,worker,card,video} = await queueFixture(t);
  const guide = page.locator('#shortcut-guide[open]');
  const help = async ()=>{
    await page.keyboard.press('Shift+?');
    await guide.waitFor();
    assert.equal(await guide.getByRole('searchbox').inputValue(),'');
    assert.equal(await guide.locator('kbd').getByText('?',{exact:true}).count(),1);
    await page.keyboard.press('Escape');
    await guide.waitFor({state:'hidden'});
  };
  await help();
  await card(0).locator('h2 a').click();
  await video(0).evaluate(v=>{v.tabIndex=0;v.focus();});
  await help();
  assert.ok(await page.locator('body.theatre-open').count());
  await page.keyboard.press('Escape');
  await page.locator('body:not(.focus-open)').waitFor();
  await page.locator('#query').press('Shift+?');
  assert.equal(await page.inputValue('#query'),'?');
  assert.ok(await guide.isHidden());
  await page.fill('#query','');
  await page.click('#review');
  await help();
  assert.ok(await page.isVisible('#reviewer'));
  await page.goto(new URL('options.html',worker.url()).href);
  await help();
});

test('Keyboard shortcuts are searchable from Settings and Summaries and leave player keys alone',async t=>{
  const {page,worker,card,video} = await queueFixture(t);
  await card(0).locator('.thumbnail-link').click();
  await video(0).waitFor();
  const guide = page.getByRole('dialog',{name:'Keyboard shortcuts'});
  const open = page.getByRole('button',{name:'Keyboard shortcuts',exact:true});
  const search = guide.getByRole('searchbox');
  await page.click('#view-toggle');
  await open.click();
  await guide.waitFor();
  assert.ok(await search.evaluate(el=>el===document.activeElement));
  assert.equal(await guide.locator('kbd').getByText('E',{exact:true}).count(),1);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'shortcuts.png')});
  await page.keyboard.type('e');
  assert.equal(await guide.locator('dl div:visible').count(),1);
  await page.keyboard.type('xpand');
  assert.equal(await page.locator('.focus-video').count(),0);
  assert.equal(await guide.locator('dl div:visible').count(),1);
  await search.fill('backspace');
  assert.match(await guide.innerText(),/Mark for deletion/);
  await search.fill('q');
  assert.match(await guide.innerText(),/Add to or remove from the queue/);
  await search.fill('');
  await page.keyboard.press('Escape');
  await guide.waitFor({state:'hidden'});
  assert.ok(await page.locator('#view-toggle').evaluate(el=>document.activeElement===el));
  await page.goto(new URL('options.html',worker.url()).href);
  await page.setViewportSize({width:320,height:620});
  await page.emulateMedia({colorScheme:'dark'});
  await open.click();
  await guide.waitFor();
  assert.ok(await guide.evaluate(el=>[el,...el.querySelectorAll('section,dd')].every(node=>node.scrollWidth<=node.clientWidth+1)));
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'shortcuts-narrow.png')});
  await search.fill('theatre');
  assert.match(await guide.innerText(),/Theatre mode/);
  await guide.getByRole('button',{name:'Close keyboard shortcuts'}).click();
  assert.ok(await open.evaluate(el=>document.activeElement===el));
});

test('Summaries E switches between grid, expanded and theatre without reloading or taking editor keys',async t=>{
  const {page,card,video} = await queueFixture(t);
  await card(0).locator('h2 a').click();
  const player = await video(0).elementHandle();
  await player.evaluate(v=>{v.tabIndex=0;v.focus();return v.play();});
  const expanded = page.locator('body.focus-open:not(.theatre-open)');
  await page.keyboard.down('e');
  await page.keyboard.down('e');
  await page.keyboard.up('e');
  await expanded.waitFor();
  await card(0).locator('.video-media').focus();
  await page.keyboard.press('e');
  await page.locator('body:not(.focus-open)').waitFor();
  await video(0).focus();
  await page.keyboard.press('e');
  await expanded.waitFor();
  await card(0).locator('.open-chat').click();
  await page.locator('.chat-entry textarea').pressSequentially('test');
  assert.equal(await page.inputValue('.chat-entry textarea'),'test');
  assert.ok(await player.evaluate(v=>v.isConnected && !v.paused));
});

test('Summaries theatre handles every shortcut inside the focused embed exactly once',async t=>{
  const {page,ids} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekableMedia(100)+`
    <input id="search">
    <script>
      window.keys = [];
      for (const type of ['keydown','keypress','keyup']) window.addEventListener(type,event=>{
        if (event.target === video && event.key !== 'Shift') keys.push(type+':'+event.key);
      },true);
      video.tabIndex = 0;
    </script>`}));
  const card = page.locator('.video').first();
  await card.locator('.expand-video').click();
  const embed = card.frameLocator('iframe'), video = embed.locator('video[data-ready]');
  const theatre = page.locator('body.theatre-open');
  await video.click();
  await page.keyboard.press('t');
  await theatre.waitFor();
  const child = page.frames().find(frame=>frame.url().includes('/embed/'));
  const seek = async (key,time)=>{
    await page.keyboard.press(key);
    await child.waitForFunction(t=>Math.abs(document.querySelector('video').currentTime-t)<.1,time,{timeout:2000});
  };
  for (const digit of '1234567890') await seek(digit,Number(digit)*10);
  await page.locator('.videos').evaluate(el=>el.scrollTop=650);
  await page.locator('.video-height').waitFor();
  await seek('4',40);
  await seek('ArrowRight',45);
  await seek('l',55);
  await seek('j',45);
  await seek('ArrowLeft',40);
  await page.keyboard.down('m');
  await page.keyboard.down('m');
  await page.keyboard.up('m');
  assert.equal(await video.evaluate(v=>v.muted),false);
  await page.keyboard.press('m');
  assert.equal(await video.evaluate(v=>v.muted),true);
  await page.keyboard.press('Shift+>');
  assert.equal(await video.evaluate(v=>v.playbackRate),1.25);
  await page.keyboard.press('Shift+<');
  assert.equal(await video.evaluate(v=>v.playbackRate),1);
  await page.keyboard.press('Space');
  await child.waitForFunction(()=>!document.querySelector('video').paused);
  await page.keyboard.press('Space');
  await child.waitForFunction(()=>document.querySelector('video').paused);
  assert.ok(await video.evaluate(v=>document.activeElement===v));
  assert.deepEqual(await video.evaluate(()=>window.keys),[]);
  const input = embed.locator('#search');
  await input.pressSequentially('1234567890 jlmtoe');
  assert.equal(await input.inputValue(),'1234567890 jlmtoe');
  await card.locator('.video-media').focus();
  await seek('3',30);
  await video.focus();
  await seek('6',60);
  await page.keyboard.press('Shift+ArrowRight');
  assert.equal(await video.evaluate(v=>v.currentTime),60);
  await page.keyboard.press('Escape');
  await theatre.waitFor({state:'hidden'});
  await video.focus();
  await seek('2',20);
  await seek('6',60);
  await page.keyboard.press('t');
  await theatre.waitFor();
  const url = 'https://www.youtube.com/watch?v='+ids[0]+'&t=60s';
  const serve = route=>route.fulfill({contentType:'text/html',body:'Watch'});
  await context.route(url,serve);
  t.after(()=>context.unroute(url,serve));
  const opened = await openWatchTab(page,url,()=>page.keyboard.press('o'));
  await opened.close();
});

test('Summaries speed keys step once inside the focused player in wide and theatre views',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.waitForLoadState('networkidle');
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:html}));
  await page.locator('.video .expand-video').first().click();
  const frame = page.frameLocator('.focus-video iframe');
  const video = frame.locator('#main');
  await video.evaluate(v=>{ v.tabIndex = 0; v.playbackRate = 2; });
  await video.click();
  await page.mouse.move(1100,10);
  await key(page,'Shift+>');
  assert.equal(await video.evaluate(v=>v.playbackRate),2.25);
  await key(page,'t');
  await page.locator('body.theatre-open').waitFor();
  await key(page,'Shift+<');
  assert.equal(await video.evaluate(v=>v.playbackRate),2);
  assert.equal(await video.evaluate(()=>window.nativeChanges),0);
  assert.equal(await frame.locator('#preview').evaluate(v=>v.playbackRate),1);
  const search = frame.locator('#search');
  await search.press('Shift+<');
  await search.press('Shift+>');
  assert.equal(await search.inputValue(),'<>');
  assert.equal(await video.evaluate(v=>v.playbackRate),2);
});

test('Summaries Space starts the visible YouTube Play button after opening a queued video',async t=>{
  const {page,card,add,menu,video} = await queueFixture(t,{autoplay:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',
    body:seekable.replace(' muted','')+`<button class="ytp-large-play-button">Play</button>
    <script>
      const play = document.querySelector('button');
      play.onclick = async ()=>{
        play.dataset.clicks = Number(play.dataset.clicks || 0)+1;
        try { await video.play(); play.hidden = true; }
        catch (error) { play.dataset.error = error.name; }
      };
    </script>`}));
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  const embed = card(0).frameLocator('iframe');
  const button = embed.locator('.ytp-large-play-button');
  await button.waitFor();
  assert.equal(await button.getAttribute('data-clicks'),null);
  await page.keyboard.down('Space');
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  await embed.locator('.ytp-large-play-button:is([hidden],[data-error])').waitFor({state:'attached'});
  assert.equal(await button.getAttribute('data-error'),null);
  assert.equal(await button.getAttribute('data-clicks'),'1');
  await page.waitForFunction(()=>document.querySelector('#queue-toggle span').textContent==='1');
  assert.ok(await video(0).evaluate(v=>!v.paused));
});

test('Summaries Space activates a focused embed poster before YouTube has created a video',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:`
    <div id="movie_player" tabindex="0"><button class="ytp-large-play-button" onclick="this.hidden=true">Play</button>
      <div class="ytp-cued-thumbnail-overlay" hidden><button aria-label="Play video" onclick="this.textContent='Started'">Start</button></div>
    </div>
    <input><button onclick="this.textContent='Done'">Settings</button>
    <script>addEventListener('keydown',event=>{
      if (event.code==='Space' && event.target.id==='movie_player') document.body.dataset.native='yes';
    });</script>`}));
  const card = page.locator('.video').first();
  await card.locator('.thumbnail-link').click();
  const embed = card.frameLocator('iframe');
  await embed.locator('input').press('Space');
  assert.equal(await embed.locator('input').inputValue(),' ');
  await embed.getByText('Settings').press('Space');
  assert.ok(await embed.getByText('Done').isVisible());
  const play = embed.locator('.ytp-large-play-button');
  assert.ok(await play.isVisible());
  const player = embed.locator('#movie_player');
  await player.focus();
  await page.keyboard.press('Shift+Space');
  assert.ok(await play.isVisible());
  await player.evaluate(el=>delete el.ownerDocument.body.dataset.native);
  await page.keyboard.down('Space');
  await play.waitFor({state:'hidden'});
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  assert.equal(await embed.locator('body').getAttribute('data-native'),null);
  await card.locator('.expand-video').click();
  await embed.locator('.ytp-cued-thumbnail-overlay').evaluate(el=>el.hidden=false);
  await player.focus();
  await page.keyboard.press('Space');
  await embed.getByText('Started').waitFor();
});

test('Summaries Space controls the expanded embed without scrolling or stealing keys from editors',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:`
    <video muted playsinline></video>
    <script>
      const video = document.querySelector('video'), canvas = document.createElement('canvas');
      const paint = canvas.getContext('2d');
      setInterval(()=>paint.fillRect(0,0,300,150),100);
      video.srcObject = canvas.captureStream(10);
      video.onplaying = ()=>video.dataset.state='playing';
      video.onpause = ()=>video.dataset.state='paused';
      video.onratechange = ()=>video.dataset.rate=video.playbackRate;
    </script>`}));
  const card = page.locator('.video').first();
  await card.locator('.open-scratchpad').click();
  await card.locator('.thumbnail-link').click();
  const frame = card.frameLocator('iframe');
  await frame.locator('video').waitFor();
  await card.locator('.summary-text').click();
  const offset = await page.locator('.videos').evaluate(el=>el.scrollTop);
  await page.keyboard.down('Space');
  await frame.locator('video[data-state=playing]').waitFor();
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  assert.equal(await page.locator('.videos').evaluate(el=>el.scrollTop),offset);
  const faster = 'Shift+>', slower = 'Shift+<';
  await frame.locator('video').evaluate(v=>{
    window.addEventListener('message',e=>{
      if (e.data?.type==='summary-pip' && !['leave','return','toggle-playback'].includes(e.data.action)) v.dataset.stepped='yes';
    });
  });
  const type = async field=>{
    await field.press('Space');
    await field.press(faster);
    await field.press(slower);
    for (const key of ['o','1','0','j','l','m','t','ArrowLeft','ArrowRight']) await field.press(key);
    assert.equal(await field.inputValue(),' ><o10jlmt');
  };
  await type(page.locator('#notes'));
  await page.locator('#chat-toggle').press('Space');
  await type(page.locator('.chat-entry textarea'));
  assert.equal(await frame.locator('video').evaluate(el=>el.paused),false);
  await card.locator('.summary-text').click();
  await page.keyboard.press('Space');
  await frame.locator('video[data-state=paused]').waitFor();
  assert.equal(await frame.locator('video').getAttribute('data-stepped'),null);
  // A live MediaStream is locked to real time. Test playbackRate on a normal video.
  await frame.locator('video').evaluate(v=>v.srcObject=null);
  await page.keyboard.press(faster);
  await frame.locator('video[data-rate="1.25"]').waitFor();
  await page.keyboard.press(slower);
  await frame.locator('video[data-rate="1"]').waitFor();
  assert.equal(await frame.locator('video').evaluate(v=>v.playbackRate),1);
  await page.click('.chat-close');
  await page.keyboard.press('Escape');
  await page.locator('#query').focus();
  await page.keyboard.press('Space');
  assert.equal(await page.inputValue('#query'),' ');
  assert.equal(await frame.locator('video').evaluate(v=>v.paused),true);
});

test('Summaries automatic PiP follows the active window across a switch to another browser window',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:floatingMedia}));
  const card = page.locator('.video').first();
  await card.locator('.thumbnail-link').click();
  const video = card.frameLocator('iframe').locator('video');
  await video.evaluate(v=>{
    v.onenterpictureinpicture = ()=>console.log('Window PiP entered');
    return v.play();
  });
  const entered = page.waitForEvent('console',{predicate:msg=>msg.text()==='Window PiP entered'});
  const id = await worker.evaluate(async()=> (await chrome.windows.create({url:'about:blank',focused:true})).id);
  t.after(()=>worker.evaluate(id=>chrome.windows.remove(id),id));
  await entered;
  assert.ok(await video.evaluate(v=>document.pictureInPictureElement===v && !v.paused));
  await video.evaluate(()=>document.exitPictureInPicture());
});

test('Summaries automatic PiP ignores quick app switches and respects independent window settings',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['summariesAutoPip','summariesWindowPip'])));
  await worker.evaluate(()=>chrome.storage.local.set({summariesAutoPip:false}));
  // Deliver the browser's other-app signal without taking desktop focus.
  await page.addInitScript(()=>{
    if (!globalThis.chrome?.windows) return;
    const event = chrome.windows.onFocusChanged;
    const listen = event.addListener.bind(event);
    event.addListener = fn=>{ window.switchWindow = fn; listen(fn); };
    const send = chrome.tabs.sendMessage.bind(chrome.tabs);
    window.pipRequests = 0;
    chrome.tabs.sendMessage = (id,message,...args)=>{
      if (message.type === 'summary-auto-pip') {
        window.pipRequests++;
        return Promise.resolve(true);
      }
      return send(id,message,...args);
    };
  });
  await page.reload();
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:floatingMedia}));
  const card = page.locator('.video').first();
  await card.locator('.thumbnail-link').click();
  const player = card.frameLocator('iframe');
  await player.locator('video').evaluate(v=>v.play());
  const switchApp = quick=>page.evaluate(async quick=>{
    const {windowId} = await chrome.tabs.getCurrent();
    window.switchWindow(windowId);
    window.switchWindow(chrome.windows.WINDOW_ID_NONE);
    if (quick) window.switchWindow(windowId);
    await new Promise(resolve=>setTimeout(resolve,500));
    return window.pipRequests;
  },quick);
  assert.equal(await switchApp(false),0); // Carry forward the existing PiP opt-out.
  await worker.evaluate(()=>chrome.storage.local.set({summariesAutoPip:true,summariesWindowPip:false}));
  assert.equal(await switchApp(false),0);
  await worker.evaluate(()=>chrome.storage.local.set({summariesWindowPip:true}));
  assert.equal(await switchApp(true),0);
  assert.equal(await switchApp(false),1);
});

test('Summaries automatic PiP follows tab switches and respects manual PiP and opting out', async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesAutoPip')));
  // Exercise the browser's actual PiP window and user activation checks with local frames.
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:`
    <button>Play video</button><button>Manual PiP</button>
    <video width="180" height="100" muted playsinline></video>
    <script>
    const video = document.querySelector('video'), canvas = document.createElement('canvas');
    const paint = canvas.getContext('2d');
    setInterval(()=>paint.fillRect(0,0,300,150),100);
    document.querySelector('button').onclick = () => {
      video.srcObject = canvas.captureStream(10);
      video.play();
    };
    document.querySelectorAll('button')[1].onclick = () => video.requestPictureInPicture();
    video.onplaying = ()=>video.dataset.playing='yes';
    let opened = 0;
    video.onenterpictureinpicture = ()=>{
      console.log('PiP entered');
      video.dataset.pip='yes';
      video.dataset.opened=++opened;
    };
    video.onleavepictureinpicture = ()=>video.dataset.pip='no';
    let returns = 0;
    window.addEventListener('message',({data})=>{
      if (data.type==='summary-pip' && data.action==='return') {
        video.dataset.returns=++returns;
        console.log('PiP return '+returns);
      }
    });
    </script>`}));
  const card = page.locator('.video').first();
  await card.locator('.thumbnail-link').click();
  const player = card.frameLocator('iframe');
  await player.getByText('Play video').click();
  await player.locator('video[data-playing=yes]').waitFor();
  // A pointer parked over the player must not close PiP on tab activation.
  await player.locator('video').hover();
  const point = await player.locator('video').boundingBox();
  // Observe these switches without evaluating anything inside the player.
  // Playwright evaluations can grant a new user activation.
  const signal = text=>page.waitForEvent('console',{predicate:msg=>msg.text()===text});
  const firstEnter = signal('PiP entered');
  const other = await context.newPage();
  t.after(()=>other.close());
  await firstEnter;
  await Promise.all([signal('PiP return 1'),page.bringToFront()]);
  // Moving over the player grants no new activation for the next switch.
  await page.mouse.move(10,10);
  await page.mouse.move(point.x+point.width/2,point.y+point.height/2,{steps:4});
  await other.bringToFront();
  await Promise.all([signal('PiP return 2'),page.bringToFront()]);
  const state = () => player.locator('video').evaluate(v=>[!v.paused,document.pictureInPictureElement===v]);
  assert.deepEqual(await state(),[true,true]);
  assert.equal(await player.locator('video').getAttribute('data-opened'),'1');
  await page.keyboard.press('x');
  await player.locator('video[data-pip=no]').waitFor();
  assert.deepEqual(await state(),[true,false]);

  // The first PiP request used the click inside YouTube. Interact only with
  // the extension this time, keeping keyboard focus in the chat editor.
  await card.locator('.open-chat').click();
  const input = page.locator('.chat-entry textarea');
  // Poll inside the embed. Repeated Playwright calls would renew its activation.
  await player.locator('video').evaluate(()=>new Promise(resolve=>{
    const timer = setInterval(()=>{
      if (navigator.userActivation.isActive) return;
      clearInterval(timer);
      resolve();
    },100);
  }),undefined,{timeout:9000});
  await input.pressSequentially('draft');
  assert.ok(await input.evaluate(el=>el === document.activeElement));
  await other.bringToFront();
  await player.locator('video[data-pip=yes]').waitFor();
  await Promise.all([signal('PiP return 3'),page.bringToFront()]);
  await page.keyboard.press('!');
  await player.locator('video[data-pip=no]').waitFor();
  assert.equal(await input.inputValue(),'draft!');
  await page.click('.chat-close');
  await page.keyboard.press('Escape');

  await worker.evaluate(()=>chrome.storage.local.set({summariesAutoPip:false}));
  // Keep the activation click clear of the speed controls on this small fixture.
  await player.locator('video').click({position:{x:165,y:90}});
  await other.bringToFront();
  await page.bringToFront();
  await player.locator('video[data-returns="4"]').waitFor();
  assert.equal(await player.locator('video').getAttribute('data-opened'),'2');
  assert.deepEqual(await state(),[true,false]);

  await worker.evaluate(()=>chrome.storage.local.set({summariesAutoPip:true}));
  await player.getByText('Manual PiP').click();
  await player.locator('video[data-pip=yes]').waitFor();
  await other.bringToFront();
  await page.bringToFront();
  await player.locator('video[data-returns="5"]').waitFor();
  await player.locator('video').hover();
  await card.locator('.summary-text').click();
  assert.deepEqual(await state(),[true,true]);

  await player.locator('video').evaluate(async v=>{
    await document.exitPictureInPicture();
    v.pause();
  });
  await other.bringToFront();
  await page.bringToFront();
  await player.locator('video[data-returns="6"]').waitFor();
  assert.equal(await player.locator('video').getAttribute('data-opened'),'3');
  assert.deepEqual(await state(),[false,false]);

  await card.locator('.player-close').click();
  await page.click('#review');
  const review = page.locator('.review-details');
  await review.locator('.thumbnail-link').click();
  const embed = review.frameLocator('iframe');
  await embed.getByText('Play video').click();
  await embed.locator('video[data-playing=yes]').waitFor();
  await other.bringToFront();
  await embed.locator('video[data-pip=yes]').waitFor();
  await page.bringToFront();
  await page.locator('#reviewer .summary-text').hover();
  await embed.locator('video').hover();
  assert.equal(await embed.locator('video').evaluate(v=>document.pictureInPictureElement===v),true);
  await page.locator('#reviewer .summary-text').click();
  await embed.locator('video[data-pip=no]').waitFor();
  assert.equal(await embed.locator('video').evaluate(v=>v.paused),false);
});

test('Summaries grid keeps concurrent native players across updates, with optional single-player mode', async t => {
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  t.after(() => worker.evaluate(() => chrome.storage.local.remove(['summariesColumns','summariesCloseOtherPlayers','summariesSort'])));
  const requests = [];
  await page.route('https://www.youtube.com/embed/**',async route=>{
    requests.push(route.request().url());
    await route.fulfill({contentType:'text/html',body:'<button onclick="this.innerText=\'Playing\'">Play video</button>'});
  });
  const card = i => page.locator('.video').filter({has:page.locator('h2 a[href*="?v='+ids[i]+'"]')});
  const playing = i => card(i).frameLocator('iframe').getByText('Playing').waitFor();
  const play = async i => {
    await card(i).locator('.video-media:not([aria-busy]) iframe').waitFor();
    await card(i).frameLocator('iframe').getByText('Play video').click();
    await playing(i);
  };
  await card(0).locator('.thumbnail-link').waitFor();
  assert.equal(await page.locator('iframe').count(),0);
  await card(0).getByRole('link',{name:/Watch here/}).click();
  await play(0);
  await checkTimestampLink(card(1).locator('.moment').first());
  await card(1).locator('.moment').first().click();
  await play(1);
  await playing(0);
  assert.equal(await page.locator('iframe').count(),2);
  assert.deepEqual(requests,[
    'https://www.youtube.com/embed/review00000?playsinline=1&rel=0&autoplay=1',
    'https://www.youtube.com/embed/review00001?playsinline=1&rel=0&autoplay=1&start=62'
  ]);
  assert.match(await card(1).locator('h2 a').getAttribute('href'),/review00001&t=62s$/);
  await page.selectOption('#sort','saved-old');
  assert.match(await page.locator('.video:last-child h2 a').getAttribute('href'),/review00000$/);
  await playing(0);
  await playing(1);
  await page.selectOption('#sort','saved-new');
  for (const n of [3,1,2]) await chooseLayout(page,n);
  const topic = card(0).locator('.organize-scroll select');
  await topic.click();
  await card(0).locator('.organize-scroll select:open').waitFor();
  assert.equal(await topic.evaluate(el=>getComputedStyle(el,'::picker(select)').appearance),'base-select');
  await page.keyboard.type('sci');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.videos select').value==='science');
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,old=>({...old,savedAt:old.savedAt+86400000,summary:'Now ready.'}));
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },ids[1]);
  await page.locator('.video:first-child .summary-text').getByText('Now ready.').waitFor();
  await playing(0);
  await playing(1);
  assert.match(await card(1).locator('h2 a').getAttribute('href'),/review00001&t=62s$/);
  assert.ok(await card(1).getByRole('button',{name:'Close player'}).isVisible());
  assert.equal(requests.length,2,'no iframe navigations when moving cards');
  const options = await context.newPage();
  options.setDefaultTimeout(5000);
  await options.goto(page.url().replace('summaries.html','options.html#close-other-players'));
  const toggle = options.locator('#close-other-players');
  assert.equal(await toggle.isChecked(),false);
  await toggle.check();
  await options.waitForFunction(async()=> (await chrome.storage.local.get('summariesCloseOtherPlayers')).summariesCloseOtherPlayers);
  await options.close();
  assert.equal(await page.locator('iframe').count(),2,'preference applies on the next manual open');
  await card(2).locator('.verdict a').click();
  await play(2);
  assert.equal(await page.locator('iframe').count(),1);
  await card(2).getByRole('button',{name:'Close player'}).click();
  assert.match(await card(2).locator('h2 a').getAttribute('href'),/review00002$/);
  assert.equal(await page.locator('iframe').count(),0);
  await card(3).locator('.thumbnail-link').click();
  await play(3);
  await page.fill('#query','no matching rows');
  await playing(3);
  await card(3).locator('.player-close').click();
  await page.locator('#empty').waitFor();
  assert.equal(await page.locator('iframe').count(),0);
  await page.waitForFunction(async()=>!(await chrome.declarativeNetRequest.getSessionRules()).length);
});

test('Summaries Review fills the media pane and keeps an independent split through navigation', async t => {
  const {page,worker} = await reviewFixture(t);
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['summariesReviewSplit','summariesColumns'])));
  const separator = page.locator('#review-body .video-splitter');
  const size = () => page.locator('#review-body').evaluate(body=>{
    const pane = body.querySelector('.review-details');
    const rect = pane.getBoundingClientRect(), media = pane.querySelector('.video-media').getBoundingClientRect();
    return {
      width:Math.round(100*rect.width/body.clientWidth),
      insets:[media.top-rect.top,media.left-rect.left,pane.clientWidth-media.width].map(n=>Math.round(Math.abs(n))),
      footer:document.querySelector('.review-actions').getBoundingClientRect().top
    };
  });
  const original = await size();
  assert.deepEqual(original.insets,[0,0,0]);
  assert.equal(original.width,46);
  const drag = async () => {
    const rect = await separator.boundingBox();
    await page.mouse.move(rect.x+rect.width/2,rect.y+70);
    await page.mouse.down();
    await page.mouse.move(rect.x+rect.width/2+115,rect.y+70,{steps:4});
  };
  await drag();
  assert.deepEqual(await size(),{...original,width:56});
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await size(),original);
  await drag();
  await page.mouse.up();
  await page.keyboard.press('ArrowRight');
  assert.match(await page.locator('.review-title').innerText(), /longer look/);
  await separator.press('Shift+ArrowLeft');
  await separator.press('ArrowRight');
  assert.equal(await page.locator('#review-heading').innerText(),'Review · 2 of 8');
  assert.deepEqual(await size(),{...original,width:52});
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'review-split.png')});
  await page.click('#review-close');
  await page.reload();
  await chooseLayout(page,1);
  await page.locator('.videos .video-splitter').first().waitFor();
  assert.equal(await page.locator('.videos .video-splitter').first().getAttribute('aria-valuenow'),'46');
  await page.click('#review');
  assert.deepEqual(await size(),{...original,width:52});
  await separator.dblclick();
  assert.deepEqual(await size(),original);
  await page.setViewportSize({width:390,height:700});
  assert.ok(await separator.isHidden());
  assert.deepEqual((await size()).insets,[0,0,0]);
});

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
  const fontSize = ()=>page.locator('#reviewer .summary-text').evaluate(el=>getComputedStyle(el).fontSize);
  assert.equal(await fontSize(),'14px');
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
    assert.equal(await fontSize(),'14px');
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

test('Review queues videos outside the grid from the leading category button and its placement menu',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove(['summariesQueue','summariesQueuePosition'])));
  await page.fill('#query','composition');
  await page.locator('.video[data-video="'+ids[0]+'"]').waitFor({state:'detached'});
  await page.click('#review');
  const button = page.locator('.review-topics > .queue-video:first-child');
  const menu = page.locator('.review-topics .queue-positions');
  assert.ok(await button.isVisible());
  await button.click();
  assert.equal(await button.innerText(),'1');
  assert.equal(await page.textContent('.review-state'),'');
  await page.click('#review-next');
  await button.hover();
  await page.waitForTimeout(150);
  assert.ok(await menu.isHidden());
  await menu.waitFor();
  assert.equal(await menu.locator('[data-default]').getAttribute('value'),'bottom');
  assert.equal((await menu.boundingBox()).x,(await button.boundingBox()).x);
  await menu.locator('[value=top]').click();
  assert.equal(await button.innerText(),'1');
  await page.click('#review-back');
  assert.equal(await button.innerText(),'2');
  await button.click();
  await worker.evaluate(()=>chrome.storage.local.set({summariesQueuePosition:'top'}));
  await page.locator('.review-topics .queue-video[aria-description^="Add to top"]').waitFor();
  await button.press('ArrowDown');
  await menu.locator('[value=top]:focus').waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await button.evaluate(el=>el===document.activeElement));
  await button.click();
  assert.equal(await button.innerText(),'1');
  await page.click('#review-close');
  assert.equal(await page.locator('.video .queue-video').innerText(),'2');
  await page.fill('#query','');
  assert.equal(await page.locator('.video[data-video="'+ids[0]+'"] .queue-video').innerText(),'1');
});

test('Review Q toggles the current video once per press and leaves typing and decisions alone',async t=>{
  const {page,worker} = await reviewFixture(t);
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesQueue')));
  const button = page.locator('.review-topics .queue-video');
  const title = await page.textContent('.review-title');
  await page.keyboard.down('q');
  assert.equal(await button.innerText(),'1');
  await page.keyboard.down('q');
  await page.keyboard.up('q');
  await page.keyboard.press('Shift+q');
  assert.equal(await button.getAttribute('aria-pressed'),'true');
  assert.equal(await button.getAttribute('aria-keyshortcuts'),'Q');
  await page.keyboard.press('q');
  assert.equal(await button.getAttribute('aria-pressed'),'false');
  assert.equal(await button.getAttribute('aria-keyshortcuts'),'Q ArrowDown');
  assert.equal(await page.textContent('.review-title'),title);
  assert.equal(await page.textContent('.review-state'),'');
  await button.press('ArrowDown');
  await page.keyboard.press('q');
  assert.ok(await page.locator('.review-topics .queue-positions').isVisible());
  await page.keyboard.press('Escape');
  const notes = page.locator('#reviewer #notes:not([readonly])');
  if (await page.locator('#reviewer #notes').isHidden()) await page.click('#reviewer #toggle');
  await notes.press('q');
  assert.equal(await notes.inputValue(),'q');
  assert.equal(await button.getAttribute('aria-pressed'),'false');
});

test('Review closes the placement menu when the save is replaced in another tab',async t=>{
  const {page,worker,ids} = await reviewFixture(t);
  const button = page.locator('.review-topics .queue-video');
  await button.press('ArrowDown');
  await page.locator('.review-topics .queue-positions:popover-open').waitFor();
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB)(id,old=>({...old,savedAt:old.savedAt+1000,title:'Replacement'}));
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },ids[0]);
  await page.locator('.review-topics .queue-video:disabled').waitFor();
  assert.ok(await page.locator('.review-topics .queue-positions').isHidden());
  await page.click('#review-close');
  assert.ok(await page.locator('.video[data-video="'+ids[0]+'"] .queue-video').isEnabled());
});

test('Review can file new and previously reviewed videos even when a hidden list removes the card',async t=>{
  const {page,worker,ids} = await reviewFixture(t);
  t.after(()=>worker.evaluate(async()=>{
    const db = MVSLuna.storage(indexedDB);
    const list = (await db.library()).lists.find(l=>l.name==='Studio picks');
    if (list) await db.library({id:list.id,revision:list.revision,remove:true});
  }));
  const music = await hiddenList(t,worker,'Music');
  const button = page.locator('#review-body .list-picker'), picker = page.locator('#membership');
  await button.click();
  await page.keyboard.type('sh');
  await page.keyboard.press('Space');
  await button.filter({hasText:'Shortlist'}).waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await button.evaluate(el=>el===document.activeElement));
  await page.click('#review-keep');
  await page.click('#review-close');
  await chooseStatus(page,'kept');
  await page.click('#review');
  await page.selectOption('#review-range','today');
  await page.click('#review-skip');
  await page.locator('.review-break').getByText('Review again').click();
  await page.locator('.review-state').filter({hasText:'Previously reviewed'}).waitFor();
  await button.click();
  assert.ok(await picker.locator('[value=shortlist]').isChecked());
  await picker.locator('[value="'+music+'"]').check();
  await button.filter({hasText:'Music'}).waitFor();
  assert.equal(await page.locator('.videos .video').count(),0);
  await page.click('#create-list');
  await page.fill('#quick-name','Studio picks');
  await page.keyboard.press('Enter');
  await button.filter({hasText:'Studio picks'}).waitFor();
  await picker.locator('[value="'+music+'"]').uncheck();
  await button.filter({hasNotText:'Music'}).waitFor();
  await page.keyboard.press('Escape');
  assert.ok((await page.getAttribute('.review-title','href')).endsWith(ids[0]));
  await page.click('#review-close');
  await page.locator('.video .list-picker').filter({hasText:'Studio picks'}).click();
  assert.equal(await picker.locator('input:checked').count(),2);
  await picker.locator('[value=shortlist]').uncheck();
  await page.locator('.video .list-picker').filter({hasNotText:'Shortlist'}).waitFor();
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
  assert.equal(await range.evaluate(el=>getComputedStyle(el,'::picker(select)').appearance),'base-select');
  await range.click();
  await page.locator('#review-range:open').waitFor();
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'review-period.png'),animations:'disabled'});
  await key('ArrowDown');
  await key('Enter');
  assert.equal(await range.inputValue(),'today');
  assert.match(await heading(),/1 of 2/);
  await page.locator('#review-heading:focus').waitFor();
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
  await range.click();
  await range.locator('option[value=yesterday]').click();
  await page.locator('#review-heading:focus').waitFor();
  assert.match(await current(),/review00002$/);
  await key('k');
  assert.equal(await page.locator('.review-list label').count(),1);
  assert.match(await page.locator('.review-list .dated').innerText(),/outside/);
  assert.match(await page.locator('.review-list label').innerText(),/longer look/);
  await key('Escape');
  await page.click('#review');
  assert.equal(await range.inputValue(),'all');
  assert.ok(await page.locator('#review-check').isHidden());
  await page.setViewportSize({width:320,height:568});
  await range.click();
  const older = range.locator('[value=older]');
  await older.waitFor();
  assert.ok(await older.evaluate(el=>{
    const rect = el.getBoundingClientRect();
    return rect.left>=0 && rect.right<=innerWidth && rect.bottom<=innerHeight;
  }));
  await older.click();
  await page.locator('#review-heading:focus').waitFor();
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

test('Summaries defaults to unfinished videos and keeps watched saves available in All videos',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const [i,id] of ids.entries()) await db(id,row=>({...row,watching:i===1,watched:i>1}));
  },ids);
  await page.reload();
  await page.locator('.video').first().waitFor();
  assert.equal(await page.innerText('#playback-filter'),'To watch');
  const count = ()=>page.locator('.video').count();
  assert.equal(await count(),2);
  assert.equal(await page.innerText('#review'),'Review 8 videos');
  await chooseStatus(page,'all');
  assert.equal(await count(),8);
  await chooseStatus(page,'watched');
  assert.equal(await count(),6);
  await chooseStatus(page,'to-watch');
  assert.equal(await count(),2);
  await chooseStatus(page,'watched');
  await page.click('#clear');
  assert.equal(await count(),2);
  await page.fill('#query','no matches');
  await page.click('#empty #start');
  assert.equal(await page.inputValue('#query'),'');
  assert.equal(await count(),2);
  // Submit an existing save to exercise the form without starting a generation.
  await chooseStatus(page,'all');
  await page.click('#add');
  await page.fill('#url','https://www.youtube.com/watch?v='+ids[0]);
  await page.click('#url-form [type=submit]');
  await page.locator('#new-video').waitFor({state:'hidden'});
  assert.equal(await page.innerText('#playback-filter'),'To watch');
  assert.equal(await count(),2);
  await page.click('#playback-filter');
  assert.equal(await count(),8);
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const id of ids.slice(0,2)) await db(id,row=>({...row,watching:false,watched:true}));
  },ids);
  await page.reload();
  await page.getByRole('button',{name:'Show all videos'}).click();
  assert.equal(await count(),8);
});

test('Summaries combines review and playback, restores kept decisions and counts only undecided videos',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    await db(ids[2],row=>({...row,reviewedVersion:row.job,watching:false}));
    await db(ids[3],row=>({...row,reviewedVersion:row.job,watching:true,resumeSeconds:5,resumeDuration:100}));
    await db(ids[4],row=>({...row,reviewedVersion:'previous'}));
  },ids);
  await page.reload();
  await page.fill('#query','Studio');
  const review = page.locator('#review');
  assert.equal(await review.innerText(),'Review 6 videos');
  await review.click();
  await page.selectOption('#review-range','today');
  await page.click('#review-keep');
  await page.click('#review-skip');
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'review-kept.png')});
  await page.click('#review-view-kept');
  const titles = ()=>page.locator('.video h2 a').allTextContents();
  assert.deepEqual(await titles(),['Photography lesson 1']);
  assert.equal(await review.innerText(),'Review 5 videos');
  await review.click();
  assert.match(await page.innerText('.review-title'),/longer look/);
  await page.click('#review-close');
  await page.click('#decision-filter');
  assert.equal((await titles()).length,2);
  assert.equal(await review.innerText(),'Review 5 videos');
  await chooseStatus(page,'kept');
  await page.click('#session-filter');
  assert.equal((await titles()).length,3);
  await page.click('#status');
  await page.click('#status-menu [value=unwatched]');
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'review-status.png'),animations:'disabled'});
  await page.keyboard.press('Escape');
  assert.deepEqual(await titles(),['Photography lesson 1']);
  assert.deepEqual(await page.locator('#filter-choices > button:visible').allTextContents(),['Kept','Unwatched']);
  assert.deepEqual(await page.locator('#status-menu [data-group=playback] span').allTextContents(),['2','1','1','1']);
  assert.deepEqual(await page.locator('#status-menu [data-group=decision] span').allTextContents(),['5','1']);
  await page.click('.more-tools');
  await page.getByRole('button',{name:'Mark as watched',exact:true}).click();
  await page.locator('#empty').waitFor();
  await chooseStatus(page,'watched');
  assert.equal((await titles()).length,2);
  const first = page.locator('.video').first();
  await first.locator('.more-tools').click();
  await first.getByText('Return to review').click();
  await page.waitForFunction(()=>document.querySelectorAll('.video').length===1);
  await page.click('#decision-filter');
  assert.equal(await page.innerText('#playback-filter'),'Watched');
  assert.equal(await review.innerText(),'Review 6 videos');
  await chooseStatus(page,'undecided');
  assert.deepEqual(await titles(),['Photography lesson 1']);
  await page.click('.more-tools');
  await page.getByText('Mark as unwatched').click();
  await page.locator('#empty').waitFor();
  await page.reload();
  await page.fill('#query','Studio');
  await chooseStatus(page,'undecided','unwatched');
  assert.equal(await review.innerText(),'Review 6 videos');
  assert.equal((await titles()).length,6);
  await page.click('#clear');
  assert.deepEqual(await page.locator('#filter-choices > button:visible').allInnerTexts(),['To watch']);
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesToolbar')));
  await page.click('#view-toggle');
  await page.click('#toolbar-order [data-key=status] .visibility-action');
  await page.locator('#status').waitFor({state:'hidden'});
  await page.click('#toolbar-order [data-key=status] .run-action');
  await page.click('#status-menu [value=kept]');
  await page.click('#status-menu [value=watching]');
  assert.deepEqual(await titles(),['Photography lesson 4']);
});

test('Summaries offers kept videos after confirmed deletions and keeps the deleted items out',async t=>{
  const {page} = await reviewFixture(t);
  await page.selectOption('#review-range','today');
  await page.click('#review-keep');
  await page.click('#review-trash');
  assert.ok(await page.locator('#review-view-kept').isHidden());
  await page.click('#review-finish');
  await page.locator('#toast .view-kept').click();
  assert.deepEqual(await page.locator('.video h2 a').allTextContents(),['Photography lesson 1']);
});

test('Summaries keeps an unwatched player attached until closed and counts its progress',async t=>{
  const {page} = await reviewFixture(t,{review:false});
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekable}));
  await page.fill('#query','longer look at composition');
  await chooseStatus(page,'unwatched');
  await page.click('.thumbnail-link');
  const video = page.frameLocator('iframe').locator('video[data-ready]');
  await video.evaluate(v=>v.play());
  await page.waitForFunction(()=>document.querySelector('#status-menu [value=watching] span').textContent==='1');
  assert.ok(await video.evaluate(v=>!v.paused));
  await page.click('.player-close');
  await page.locator('#empty').waitFor();
  await chooseStatus(page,'watching');
  assert.equal(await page.locator('.video').count(),1);
});

test('Review matches action sizes and keeps secondary buttons outlined between groups',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const [i,id] of ids.entries()) await db(id,row=>i<2 ?
      {...row,status:'failed',error:'no_captions',summary:''} : {...row,reviewedVersion:row.job});
  },ids);
  await page.reload();
  await page.click('#review');
  const actions = page.locator('.review-break-actions');
  await actions.getByText('Skip to reviewed').waitFor();
  for (const width of [1200,320]) {
    await page.setViewportSize({width,height:740});
    const buttons = await actions.locator('button').evaluateAll(nodes=>nodes.map(node=>{
      const {width,height,left,right} = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return {width,height,background:style.backgroundColor,border:style.borderColor,
        fits:left>=0 && right<=innerWidth && node.scrollWidth<=node.clientWidth};
    }));
    const [review,skip,done] = buttons;
    assert.deepEqual(review,skip);
    assert.equal(review.width,done.width);
    assert.equal(review.height,done.height);
    assert.notEqual(review.background,done.background);
    assert.notEqual(review.border,done.border);
    assert.ok(buttons.every(button=>button.fits));
    if (process.env.MVS_TEST_OUTPUT) await page.locator('.review-break').screenshot({
      path:path.join(process.env.MVS_TEST_OUTPUT,'review-actions-'+width+'.png')});
  }
});

test('Review again can revisit only failures in the selected period',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const [i,id] of ids.entries()) await db(id,row=>({...row,reviewedVersion:row.job,
      ...([0,3,4].includes(i) ? {status:'failed',error:'interrupted',summary:'',archived:i===4} : {})}));
  },ids);
  await page.reload();
  await page.click('#review');
  const gate = page.locator('.review-break');
  assert.match(await gate.innerText(),/7 videos already reviewed/);
  assert.equal(await gate.getByText('Review failures (2)').count(),1);
  await page.selectOption('#review-range','yesterday');
  assert.equal(await gate.getByText(/Review failures/).count(),0);
  await page.selectOption('#review-range','today');
  await gate.getByText('Review failures (1)').click();
  assert.equal(await page.innerText('#review-heading'),'Failed · 1 of 1');
  assert.ok((await page.getAttribute('.review-title','href')).endsWith(ids[0]));
  await page.click('#review-next');
  assert.equal(await page.innerText('#review-heading'),'Review complete');
  await page.click('#review-back');
  await page.selectOption('#review-range','all');
  await gate.getByText('Review again').click();
  assert.equal(await page.innerText('#review-heading'),'Review again · 1 of 7');
});

test('Review retries interrupted summaries inline and updates the same video through failure and success',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  const update = fields=>worker.evaluate(async ({id,fields})=>{
    await MVSLuna.storage(indexedDB)(id,row=>({...row,...fields}));
    await chrome.runtime.sendMessage({type:'luna-changed'});
  },{id:ids[0],fields});
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    for (const id of ids.slice(1)) await db(id,row=>({...row,reviewedVersion:row.job}));
  },ids);
  await update({status:'failed',error:'interrupted',summary:''});
  await page.evaluate(()=>{
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.retries = [];
    chrome.runtime.sendMessage = (msg,...args)=>{
      if (msg.type!=='luna-retry') return send(msg,...args);
      const n = retries.push(msg.job);
      if (n===1) return Promise.resolve({error:'storage'});
      // The worker commits the new job before it acknowledges the retry.
      return new Promise(resolve=>{ window.accept = ()=>resolve({ok:true,job:'retry'+n}); });
    };
  });
  const card = page.locator('.progress.failed');
  await card.waitFor();
  assert.equal(await card.locator('.inline-retry').count(),1);
  await page.click('#review');
  const failure = page.locator('.review-failures li');
  assert.match(await failure.innerText(),/Retrieval was interrupted/);
  await failure.getByText('Retry',{exact:true}).click();
  await page.locator('#error-toast').getByText(/access the local library/).waitFor();
  await failure.getByText('Retry',{exact:true}).click();
  await failure.getByText('Retrying…').waitFor();
  await update({job:'retry2',status:'captions',error:''});
  await page.evaluate(()=>accept());
  await failure.getByText(/Reading YouTube captions/).waitFor();
  assert.equal(await failure.locator('button').count(),0);
  await page.getByText('Review failures',{exact:true}).click();
  assert.ok(await page.isDisabled('#review-keep'));
  await update({status:'failed',error:'limit'});
  const section = page.locator('.review-summary');
  await section.getByText(/rate limit reached/).waitFor();
  await page.locator('#review-body .thumbnail-link').click();
  const frame = await page.waitForSelector('#review-body iframe');
  await section.getByText('Retry',{exact:true}).click();
  await update({job:'retry3',status:'ready',error:'',summary:'A recovered summary.',summaryVersion:'retry3'});
  await page.evaluate(()=>accept());
  await section.getByText('A recovered summary.').waitFor();
  assert.equal(await section.locator('.inline-retry').count(),0);
  assert.equal(await page.innerText('#review-heading'),'Failed · 1 of 1');
  assert.ok(await frame.evaluate(el=>el.isConnected));
  assert.deepEqual(await page.evaluate(()=>retries),[ids[0],ids[0],'retry2']);
  await page.click('#review-keep');
  await page.click('#review-close');
  await page.waitForFunction(()=>document.querySelector('#review').innerText==='Review again');
  assert.equal(await worker.evaluate(async id=>(await MVSLuna.storage(indexedDB)()).find(row=>row.id===id).reviewedVersion,ids[0]),'retry3');
});

test('Review separates unfinished, watched, failed and previously kept videos without duplicating them',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  await worker.evaluate(async ids=>{
    const db = MVSLuna.storage(indexedDB);
    await db(ids[0],row=>({...row,watched:true}));
    await db(ids[1],row=>({...row,status:'failed',error:'no_captions',summary:'',watched:true}));
    await db(ids[2],row=>({...row,watching:true}));
    await db(ids[3],row=>({...row,status:'failed',error:'api'}));
    await db(ids[4],row=>({...row,watching:false}));
    await db(ids[5],row=>({...row,watched:true,reviewedVersion:row.job}));
    await db(ids[6],row=>({...row,status:'failed',archived:true,summary:''}));
  },ids);
  await page.reload();
  await page.locator('.video').first().waitFor();
  assert.equal(await page.innerText('#review'),'Review 6 videos');
  await page.click('#review');
  const gate = page.locator('.review-break');
  const current = async i=>assert.ok((await page.getAttribute('.review-title','href')).endsWith(ids[i]));
  const key = name=>page.keyboard.press(name);
  await current(2);
  await key('Delete');
  await current(7);
  await key('k');
  assert.match(await gate.innerText(),/2 watched videos/);
  await key('Delete');
  await key('ArrowRight');
  await gate.getByText('Review marked (1)').click();
  assert.equal(await page.locator('.review-list input:checked').count(),1);
  await key('ArrowLeft');
  await gate.getByText('Review watched').click();
  await current(0);
  assert.equal(await page.innerText('#review-heading'),'Watched · 1 of 2');
  await key('s');
  await current(4);
  await key('k');
  assert.match(await gate.innerText(),/2 summaries failed/);
  assert.deepEqual(await gate.locator('li strong').allTextContents(),[
    'A longer look at composition, framing and how to photograph a city at dusk','Photography lesson 4']);
  assert.match(await gate.innerText(),/Captions unavailable/);
  await gate.getByText('Review failures').click();
  await current(1);
  assert.match(await page.innerText('.review-summary'),/Captions unavailable/);
  assert.ok(await page.locator('#review-idea').isHidden());
  await key('s');
  await current(3);
  assert.match(await page.innerText('.review-summary'),/didn’t return a summary/);
  assert.match(await page.innerText('.review-summary'),/Use the changing light/);
  await key('Delete');
  assert.match(await gate.innerText(),/1 video already reviewed/);
  await gate.getByText('Review again').click();
  await current(5);
  await key('k');
  assert.equal(await page.locator('.review-list input:checked').count(),2);
  assert.equal(await page.innerText('#review-skipped'),'Review skipped (2)');
  await key('Escape');
  await page.click('#review');
  await page.selectOption('#review-range','today');
  await gate.getByText('Skip to failures').click();
  assert.match(await gate.innerText(),/1 summary failed/);
  await gate.getByText('Done').click();
  const rows = await worker.evaluate(async()=>MVSLuna.storage(indexedDB)());
  assert.equal(rows.length,8);
  assert.ok(rows.filter(row=>[ids[0],ids[1]].includes(row.id)).every(row=>!row.reviewedVersion));
});

test('Summaries Review pauses before previously kept videos and preserves skips, ranges and deletion confirmation', async t => {
  const {page,worker,ids} = await reviewFixture(t);
  const range = page.locator('#review-range'), gate = page.locator('.review-break');
  const current = () => page.locator('.review-title').getAttribute('href');
  const key = name => page.keyboard.press(name);
  const saved = i => worker.evaluate(id=>MVSLuna.storage(indexedDB)(id),ids[i]);
  await range.selectOption('today');
  await key('k');
  await key('s');
  await page.click('#review-finish');
  assert.equal((await saved(0)).reviewedVersion,ids[0]);
  assert.ok(!(await saved(1)).reviewedVersion);
  await page.reload();
  await page.click('#review');
  await range.selectOption('today');
  assert.match(await current(),/review00001$/);
  await key('Delete');
  await gate.waitFor();
  assert.match(await gate.innerText(),/1 video already reviewed/);
  for (const shortcut of ['k','Delete','ArrowRight','s','Enter']) await key(shortcut);
  assert.ok(await gate.isVisible());
  assert.ok(await saved(1));
  await gate.getByText('Review marked (1)').click();
  assert.equal(await page.locator('.review-list input:checked').count(),1);
  await key('ArrowLeft');
  assert.ok(await gate.isVisible());
  await key('ArrowLeft');
  assert.match(await current(),/review00001$/);
  assert.equal(await page.locator('.review-state').textContent(),'Marked for deletion');
  await key('s');
  await page.click('#review-skipped');
  assert.match(await current(),/review00001$/);
  await key('k');
  await gate.getByText('Done').click();
  await page.reload();
  await page.click('#review');
  await range.selectOption('today');
  await gate.waitFor();
  assert.match(await gate.innerText(),/2 videos already reviewed/);
  assert.ok(await page.locator('#review-back').isDisabled());
  await range.selectOption('yesterday');
  assert.match(await current(),/review00002$/);
  await range.selectOption('today');
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'review-break.png')});
  await gate.getByText('Review again').click();
  assert.match(await current(),/review00000$/);
  assert.equal(await page.locator('.review-state').innerText(),'Previously reviewed');
  await key('s');
  await key('Escape');
  assert.ok(!(await saved(0)).reviewedVersion);
  assert.equal((await saved(1)).reviewedVersion,ids[1]);
  await page.fill('#query','longer look at composition');
  await page.click('#review');
  assert.match(await current(),/review00000$/);
  await range.selectOption('today');
  await key('s');
  assert.match(await gate.innerText(),/1 video already reviewed/);
  await gate.getByText('Review again').click();
  assert.match(await current(),/review00001$/);
});

test('Summaries Review sends each destination the displayed video and labels delayed replies', async t => {
  const {page} = await reviewFixture(t);
  assert.equal(await page.locator('#review-destinations .destination-action:visible').count(),3);
  assert.equal(await page.locator('#reviewer .video-media button').count(),0);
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
  assert.ok(await page.locator('#reviewer').evaluate(dialog=>dialog.contains(document.activeElement)),
    'disabling a pending destination must keep keyboard focus in Review');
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
  const target = 'https://www.youtube.com/embed/review00001?playsinline=1&rel=0&autoplay=1&start=62';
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
    assert.match(await page.locator('#reviewer .review-title').getAttribute('href'),/review00001&t=62s$/);
    assert.ok(await page.locator('#reviewer .duration-badge').isHidden());
  } finally { release(); }
  await ready();
  await noRules();
  await page.click('#reviewer .player-close');
  assert.equal(await frame.count(),0);
  assert.ok(await page.locator('#reviewer .duration-badge').isVisible());
  await page.click('#reviewer .thumbnail-link');
  await ready();
  assert.deepEqual(requests,[target,target.split('&start')[0]]);
  assert.equal(await frame.count(),1);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await frame.count(),1);
  await page.click('#reviewer .player-close');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await frame.count(),0);
  await checkTimestampLink(page.locator('#reviewer .verdict a'));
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
  await page.locator('#reviewer .player-error').waitFor();
  assert.equal(await page.locator('iframe').count(),0);
  assert.match(await page.locator('#reviewer .review-title').getAttribute('href'),/review00001&t=62s$/);
  await page.click('#reviewer .player-close');
  assert.ok(await page.locator('#reviewer .player-error').isHidden());
  assert.ok(await page.locator('.thumbnail-link:focus').isVisible());
});

test('Summaries creates custom categories from cards and filters and keeps prompt edits across reloads',async t=>{
  const {page,worker} = await reviewFixture(t,{review:false});
  t.after(()=>worker.evaluate(async ()=>{
    const db = await new Promise(resolve=>{
      const req = indexedDB.open('mvs-luna-v1');
      req.onsuccess = ()=>resolve(req.result);
    });
    const tx = db.transaction('library','readwrite');
    tx.objectStore('library').delete('categories');
    await new Promise(resolve=>tx.oncomplete = resolve);
    db.close();
  }));
  const dialog = page.locator('#category-editor'), card = page.locator('.organize-scroll select').first();
  const name = page.locator('#category-name'), prompt = page.locator('#category-prompt');
  const save = dialog.locator('.primary'), menu = page.locator('#category');
  await menu.selectOption('culture');
  await menu.click();
  await page.keyboard.press('n');
  await page.keyboard.press('Enter');
  await dialog.waitFor();
  assert.equal(await menu.inputValue(),'culture');
  await name.fill('Photography');
  assert.match(await prompt.inputValue(),/Photography/);
  await prompt.fill('Choose this for camera technique.');
  await name.fill('Street photography');
  assert.equal(await prompt.inputValue(),'Choose this for camera technique.');
  await page.click('#suggest-category');
  assert.match(await prompt.inputValue(),/Street photography/);
  await page.setViewportSize({width:340,height:540});
  assert.ok(await dialog.evaluate(el=>el.scrollWidth===el.clientWidth));
  await page.setViewportSize({width:1200,height:820});
  if (process.env.MVS_TEST_OUTPUT) await dialog.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'category-editor.png')});
  await save.click();
  await dialog.waitFor({state:'hidden'});
  await page.waitForSelector('#category option[value="Street photography"]',{state:'attached'});
  assert.equal(await card.inputValue(),'culture');
  await card.click();
  await card.locator('option[value="+"]').click();
  await name.fill('Culture');
  await save.click();
  await page.locator('#category-error').getByText(/unique/).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await card.inputValue(),'culture');
  await card.selectOption({label:'New category…'});
  await name.fill('Film & TV');
  await prompt.fill('Choose for cinematography.');
  await save.click();
  await page.waitForFunction(()=>document.querySelectorAll('.video').length===7);
  await menu.selectOption('Film & TV');
  assert.equal(await page.locator('.video').count(),1);
  assert.equal(await card.inputValue(),'Film & TV');
  const manage = ()=>menu.selectOption({label:'Manage categories…'});
  const edit = page.getByRole('button',{name:'Edit prompt · Film & TV'});
  await manage();
  await edit.click();
  assert.equal(await prompt.inputValue(),'Choose for cinematography.');
  await prompt.fill('Include TV production.');
  await save.click();
  await dialog.waitFor({state:'hidden'});
  await page.reload();
  await manage();
  await edit.click();
  assert.equal(await prompt.inputValue(),'Include TV production.');
  await page.click('#cancel-category');
  await page.click('#categories-done');
  await libraryPanel(page,'lists');
  await page.click('#new-list-action');
  await page.click('#tag-rules summary');
  await page.check('#tag-rules input[value="Film & TV"]');
  await page.click('#cancel-list');
  await manage();
  const manager = page.locator('#category-manager');
  const culture = manager.getByRole('switch',{name:'Culture',exact:true});
  assert.equal(await manager.getByRole('button',{name:/Delete/}).count(),2);
  if (process.env.MVS_TEST_OUTPUT) await manager.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'category-manager.png')});
  await culture.uncheck();
  await page.waitForSelector('#category option[value=culture]',{state:'detached'});
  await page.reload();
  await manage();
  assert.equal(await culture.isChecked(),false);
  assert.equal(await card.locator('option[value=culture]').count(),0);
  assert.equal(await page.locator('.organize-scroll select').nth(1).inputValue(),'culture');
  await culture.check();
  await page.waitForSelector('#category option[value=culture]',{state:'attached'});
  const remove = manager.getByRole('button',{name:'Delete · Film & TV'});
  await remove.click();
  await page.keyboard.press('Escape');
  await remove.click();
  await page.click('#delete-category .destructive');
  await remove.waitFor({state:'detached'});
  await page.click('#categories-done');
  assert.equal(await card.inputValue(),'');
  assert.equal(await card.locator('option[value="Film & TV"]').count(),0);
  await page.waitForSelector('#category option[value=""]',{state:'attached'});
  await page.reload();
  await page.waitForSelector('#category option[value=""]',{state:'attached'});
  assert.equal(await menu.inputValue(),'*');
  assert.equal(await page.locator('.video').count(),8);
});

test('Summaries organises videos by list rules, shows insights and stages dated deletions for confirmation',async t=>{
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  t.after(()=>worker.evaluate(async()=>{
    const db = MVSLuna.storage(indexedDB);
    for (const id of ['insights000','insights001','insights002']) await db(id,()=>null);
    const list = (await db.library()).lists.find(list=>list.name==='News');
    if (list) await db.library({id:list.id,revision:list.revision,remove:true});
  }));
  const library = await worker.evaluate(async () => {
    const db = MVSLuna.storage(indexedDB);
    // Insert the referenced saves first, as they would exist at analysis time.
    for (const i of [2,1,0]) {
      const id = 'insights00'+i;
      await db(id,()=>({id, job:id, title:['What the latest polls tell us','The election debate in context','Building a better habit'][i],
        videoUrl:'https://www.youtube.com/watch?v='+id, savedAt:Date.now()-i*1000, status:'ready', topic:i===2?'mindset':'politics',
        author:'Example', duration:612, channels:[{id:'UC'+'a'.repeat(22),name:'Example',handle:'@example',url:'https://www.youtube.com/@example'}],
        publishedAt:new Date(Date.now()-[20,21,6][i]*86400000).toISOString(),
        summary:'Look beyond the headline.\n\n- 0:00–1:20 — Consider how the **sample** was drawn\n- 1:20–3:12 — Compare results over several weeks\n\nGive more weight to the trend.',
        insights:{days:7,reason:'Later polling may change the picture.',watch:'highlights',why:'The worked example adds context to the headline figures.',
          highlight:93,times:[26,93],collection:i===2?'Building habits':'Election coverage',
          comparisons:i===0?[
            {version:'insights001',kind:'new',novel:'Adds a way to check whether the sample is representative.'},
            {version:'insights002',kind:'repeated',novel:'This later upload must stay hidden.'}
          ]:[]}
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
  await card.waitFor();
  const statusCounts = () => page.locator('#status-menu button:is([value=soon],[value=dated])').evaluateAll(options=>options.map(o=>o.firstChild.textContent+' · '+o.lastChild.textContent));
  assert.deepEqual(await statusCounts(),['Watch soon · 1','May be dated · 2']);
  await chooseStatus(page,'soon');
  await page.selectOption('#category','mindset');
  assert.equal(await page.innerText('#relevance-filter'),'Watch soon');
  assert.equal(await page.innerText('#category-filter'),'Mindset');
  assert.deepEqual(await page.locator('#toolbar-items :is(#status,select > button)').allTextContents(),['Status','Category']);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'filter-pills.png'),
    animations:'disabled',clip:{x:0,y:0,width:page.viewportSize().width,height:240}});
  await page.click('#relevance-filter');
  assert.equal(await page.getAttribute('#status-menu [value=to-watch]','aria-pressed'),'true');
  assert.equal(await page.inputValue('#category'),'mindset');
  await page.fill('#query','habit');
  await page.click('#category-filter');
  assert.equal(await page.inputValue('#category'),'*');
  assert.equal(await page.inputValue('#query'),'habit');
  await page.fill('#query','debate');
  assert.deepEqual(await statusCounts(),['Watch soon · 0','May be dated · 1']);
  await chooseStatus(page,'dated');
  assert.equal(await page.locator('#review').innerText(),'Review 3 videos');
  await page.click('#clear');
  await page.selectOption('#category','mindset');
  assert.deepEqual(await statusCounts(),['Watch soon · 1','May be dated · 0']);
  await page.click('#review');
  await page.click('#review-next');
  await page.click('#review-next');
  assert.equal(await page.locator('.review-title').textContent(),'Building a better habit');
  await page.keyboard.press('Delete');
  await page.uncheck('#review-body input');
  assert.equal(await page.locator('#review-finish').innerText(),'Done');
  await page.click('#review-finish');
  assert.equal(await page.locator('.video').count(),1);
  await page.click('#clear');
  assert.match(await card.locator('.moment').last().getAttribute('href'),/insights000&t=93s$/);
  assert.deepEqual(await card.locator('.moment').allTextContents(),
    ['- Consider how the sample was drawn 0:26','- Compare results over several weeks 1:33']);
  assert.deepEqual(await card.locator('.moment span').allTextContents(),['0:26','1:33']);
  assert.equal(await card.locator('.moment strong').innerText(),'sample');
  await card.locator('.compare summary').click();
  assert.deepEqual(await card.locator('.compare p').allTextContents(),['New · Adds a way to check whether the sample is representative.']);
  assert.equal(await card.locator('.compare a').getAttribute('href'),'https://www.youtube.com/watch?v=insights001');
  await shot('cards');
  await card.locator('.more-tools').click();
  await card.getByText('Useful',{exact:true}).click();
  await card.locator('.rate [aria-pressed=true]').waitFor();
  await card.getByText('Read instead',{exact:true}).click();
  await card.locator('.card-tools [data-pin=read][aria-pressed=true]').waitFor();
  await page.keyboard.press('Escape');
  await libraryPanel(page,'insights');
  assert.equal(await page.locator('.metrics strong').nth(1).textContent(),'1');
  assert.equal(await page.locator('.channel-table td').nth(3).textContent(),'1');
  await shot('insights');
  await page.keyboard.press('Escape');
  await libraryPanel(page,'collections');
  await page.locator('#collections .collection').first().click();
  assert.equal(await page.locator('.video').count(),2);
  assert.deepEqual(await statusCounts(),['Watch soon · 0','May be dated · 2']);
  await page.click('#collection-filter');
  await libraryPanel(page,'lists');
  await page.locator('#lists .list-management button:first-child').click();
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
  assert.equal((await statusCounts())[0],'Watch soon · 1');
  await page.locator('#lists .collection').filter({hasText:'News'}).click();
  assert.equal(await page.locator('.video').count(),2);
  await card.locator('.list-picker').click();
  await page.check('#membership input[value=shortlist]');
  await page.waitForSelector('#membership input[value=shortlist]:enabled:checked');
  await page.keyboard.press('Escape');
  await page.locator('#membership').waitFor({state:'hidden'});
  await chooseStatus(page,'dated');
  await page.click('#review');
  await page.click('#review-trash');
  await page.click('#review-back');
  await page.click('#review-skip');
  await page.keyboard.press('Delete');
  await page.locator('.review-break').getByText('Review marked (1)').click();
  await shot('confirm');
  assert.equal(await page.locator('#review-finish').textContent(),'Delete 1 summary');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.video').count(),2);
  await page.click('#review');
  await shot('review');
  await page.click('#review-trash');
  await page.click('#review-skip');
  await page.locator('.review-break').getByText('Review marked (1)').click();
  await page.click('#review-finish');
  await page.waitForFunction(()=>document.querySelectorAll('.video').length===1);
  assert.equal(await page.getAttribute('#status-menu [value=dated]','aria-pressed'),'true');
  assert.equal(await card.locator('h2').textContent(),'The election debate in context');
  await card.locator('.more-tools').click();
  await card.locator('.lifetime select').selectOption('0');
  await page.waitForSelector('#empty');
  await page.click('#clear');
  await libraryPanel(page,'insights');
  assert.equal(await page.locator('.metrics strong').nth(1).textContent(),'1');
  assert.deepEqual(errors,[]);
});

test('Summaries video chat attaches selections, streams and shares saved answers with the sidebar',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  const id = ids[0];
  const panel = await context.newPage();
  panel.setDefaultTimeout(5000);
  await panel.setViewportSize({width:345,height:700});
  t.after(async()=>{
    await panel.close();
    await worker.evaluate(async()=>{
      chrome.runtime.connectNative = self.originalChatPort;
      await chrome.storage.local.remove(['videoChatModel','videoChatEffort']);
      const db = MVSLuna.storage(indexedDB);
      for (const idea of (await db.library()).takeaways)
        if (idea.text === 'Keep the light') await db.takeaway({action:'delete',id:idea.id});
      const key = 'lunaPanel:'+(await chrome.windows.getCurrent()).id;
      await chrome.storage.session.remove([key,key+':seen']);
    });
  });
  await worker.evaluate(async id=>{
    const db = MVSLuna.storage(indexedDB);
    await db.chat(id,id,{transcript:{content:'The light is changing.',cues:[[0,62]]}});
    self.originalChatPort = chrome.runtime.connectNative;
    self.questions = [];
    chrome.runtime.connectNative = () => ({
      onMessage:{addListener(fn){ self.respondChat = fn; }},
      onDisconnect:{addListener(){}},
      postMessage(data) {
        questions.push(data);
        if (questions.length > 1) respondChat({delta:'The light shifts [P0].'});
      },
      disconnect(){ self.respondChat = null; }
    });
    if (chrome.runtime.connectNative === originalChatPort) throw Error('No offline chat fixture');
    const key = 'lunaPanel:'+(await chrome.windows.getCurrent()).id;
    await chrome.storage.session.set({[key]:{selection:'chat',videoUrl:(await db(id)).videoUrl}});
  },id);
  await panel.goto(new URL('summary-sidebar.html',worker.url()).href);
  await panel.click('#chat-toggle');
  await panel.locator('.chat-starters').waitFor();
  await page.bringToFront();
  await page.route('https://www.youtube.com/embed/**',route=>route.fulfill({contentType:'text/html',body:seekableMedia(90)}));
  const first = page.locator('.video').filter({hasText:'Photography lesson 1'}).first();
  await first.locator('.thumbnail-link').click();
  await first.locator('iframe').waitFor();
  await first.locator('iframe').evaluate(el=>el.dataset.playing='yes');
  assert.equal(await first.locator('.note-actions [data-filled=false]').count(),2);
  await first.locator('.open-chat').click();
  const picker = page.locator('.chat-picker');
  const choose = (view,name)=>view.locator('#chat-options').getByText(name,{exact:true}).click();
  const fits = async view=>assert.ok(await view.locator('#chat-options').evaluate(async el=>{
    await Promise.allSettled(el.getAnimations({subtree:true}).map(animation=>animation.finished));
    const box = el.getBoundingClientRect();
    return box.top >= 0 && box.left >= 0 && box.right<=innerWidth &&
      box.bottom<=document.querySelector('.chat-form').getBoundingClientRect().top && el.scrollWidth<=el.clientWidth;
  }));
  assert.match(await picker.getAttribute('aria-label'),/GPT-6 Luna · Low/);
  await picker.click();
  assert.deepEqual(await page.locator('.chat-models input').evaluateAll(list=>list.map(el=>el.ariaLabel)),
    ['GPT-6 Luna','GPT-6.1 Terra','GPT-6.2 Sol','GPT-6.3 Astra']);
  await choose(page,'Sol');
  await choose(page,'High');
  await fits(page);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'picker-library.png')});
  await page.click('.picker-done');
  await panel.waitForSelector('.chat-picker[aria-label*="GPT-6.2 Sol · High"]');
  await panel.bringToFront();
  await panel.click('.chat-picker');
  await panel.locator('.chat-models input:checked:focus').waitFor({state:'attached'});
  await panel.keyboard.press('Tab');
  await panel.keyboard.press('ArrowRight');
  await panel.locator('.chat-picker[aria-label*="X-high"]').waitFor();
  await panel.keyboard.press('ArrowLeft');
  await fits(panel);
  if (process.env.MVS_TEST_OUTPUT) await panel.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'picker-sidebar.png')});
  await panel.keyboard.press('Escape');
  assert.ok(await panel.locator('#chat-options').isHidden());
  assert.ok(await panel.locator('#video-chat').isVisible());
  await page.bringToFront();
  assert.equal(await page.locator('.chat-foot').count(),0);
  assert.ok(await picker.evaluate(el=>el.nextElementSibling.matches('.chat-submit') &&
    el.getBoundingClientRect().right<=el.nextElementSibling.getBoundingClientRect().left));
  await page.locator('.chat-starters button').first().click();
  const input = page.locator('.chat-entry textarea');
  assert.ok(await input.inputValue());
  await input.fill('');
  await input.press('Escape');
  const select = async element => {
    await element.scrollIntoViewIfNeeded();
    await element.evaluate(el=>getSelection().selectAllChildren(el));
    await page.click('.ask-selection');
    assert.equal(await page.locator('.chat-quote span').textContent(),'Use the changing light to lead the eye.');
  };
  await select(first.locator('.summary-text'));
  assert.equal(await worker.evaluate(()=>questions.length),0);
  await input.fill('Why?');
  await page.click('.chat-submit');
  await page.getByText(/Thinking…/).waitFor();
  assert.ok(await input.isEditable());
  await page.keyboard.type('Explain');
  await input.press('Shift+Enter');
  await worker.evaluate(()=>respondChat({delta:'The light shifts'}));
  await page.getByText('The light shifts',{exact:true}).waitFor();
  await page.keyboard.type('that.');
  await input.press('Enter');
  assert.ok(await page.locator('.chat-submit').isDisabled());
  await input.press('Shift+ArrowLeft');
  await worker.evaluate(()=>respondChat({delta:' [P0].'}));
  await panel.locator('.chat-time').waitFor();
  await panel.fill('.chat-entry textarea','Sidebar draft');
  await page.locator('.chat-time').waitFor();
  assert.ok(await page.locator('.chat-stop').isVisible());
  assert.match(await page.locator('.chat-time').getAttribute('href'),/review00000&t=62s$/);
  assert.equal(await first.locator('iframe').getAttribute('data-playing'),'yes');
  assert.ok(await picker.isDisabled());
  assert.equal(await worker.evaluate(()=>questions[0].model),'gpt-6.2-sol');
  assert.equal(await worker.evaluate(()=>questions[0].effort),'high');
  assert.equal(await worker.evaluate(()=>questions[0].quote),'Use the changing light to lead the eye.');
  await worker.evaluate(()=>respondChat({done:true}));
  await page.locator('.chat-submit:enabled').waitFor();
  assert.equal(await input.inputValue(),'Explain\nthat.');
  assert.ok(await input.evaluate(el=>el===document.activeElement && el.value.slice(el.selectionStart,el.selectionEnd)==='.'));
  assert.equal(await worker.evaluate(()=>questions.length),1);
  await page.evaluate(()=>{ navigator.clipboard.writeText = async text => { window.copiedAnswer = text; }; });
  await page.getByRole('button',{name:'Copy answer'}).click();
  assert.equal(await page.evaluate(()=>window.copiedAnswer),'The light shifts.');
  const checkReplyActions = async view => {
    const buttons = view.locator('.chat-actions button');
    await buttons.first().waitFor();
    assert.deepEqual(await buttons.allInnerTexts(),['Copy','Scratchpad','Takeaway']);
    assert.ok(await buttons.evaluateAll(items=>items.every(button=>
      button.offsetTop===items[0].offsetTop && button.scrollWidth<=button.clientWidth)));
  };
  await checkReplyActions(page);
  await checkReplyActions(panel);
  assert.equal(await panel.inputValue('.chat-entry textarea'),'Sidebar draft');
  await first.locator('.open-chat[data-filled=true]').waitFor();
  await page.getByRole('button',{name:'Add to Scratchpad'}).click();
  await page.getByRole('button',{name:'Added to Scratchpad',disabled:true}).waitFor();
  await first.locator('.open-scratchpad[data-filled=true]').waitFor();
  await panel.waitForFunction(()=>document.querySelector('#notes').value==='The light shifts.');
  await panel.getByRole('button',{name:'Keep as takeaway'}).click();
  await panel.fill('.chat-editor textarea','Keep the light');
  await panel.click('.chat-editor [value=save]');
  await panel.getByText('Takeaway saved.').waitFor();
  assert.ok(await panel.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if (process.env.MVS_TEST_OUTPUT) {
    await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'chat-library.png')});
    await panel.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'chat-sidebar.png')});
  }
  await picker.click();
  await choose(page,'Terra');
  await choose(page,'Low');
  await page.click('.picker-done');
  await input.press('Enter');
  await page.locator('.chat-turn').nth(1).locator('.chat-time').waitFor();
  await input.fill('A different question');
  await page.click('.chat-stop');
  await page.getByText('Stopped.',{exact:true}).waitFor();
  assert.equal(await input.inputValue(),'A different question');
  assert.equal(await worker.evaluate(()=>questions[1].question),'Explain\nthat.');
  assert.equal(await worker.evaluate(()=>questions[1].quote),'');
  assert.equal(await worker.evaluate(()=>questions[1].history.length),1);
  assert.equal(await worker.evaluate(()=>questions[1].model),'gpt-6.1-terra');
  await page.reload();
  await first.locator('.open-chat').click();
  await page.locator('.chat-time').waitFor();
  assert.equal(await page.locator('.chat-turn').count(),1);
  assert.match(await picker.getAttribute('aria-label'),/GPT-6.1 Terra · Low/);
  assert.match(await page.locator('.chat-source').textContent(),/GPT-6.2 Sol · High/);
  await checkTimestampLink(page.locator('.chat-time'));
  await page.click('.chat-time');
  await first.locator('iframe[src*="start=62"]').waitFor();
  await checkExistingSeek(first.locator('iframe'),page.locator('.chat-time'),62);
  await page.click('.chat-clear');
  await page.click('.chat-editor [value=save]');
  await panel.locator('.chat-starters').waitFor();
  await first.locator('.open-chat[data-filled=false]').waitFor();
  await panel.bringToFront();
  await panel.click('#chat-toggle');
  await panel.locator('.summary-text').evaluate(el=>getSelection().selectAllChildren(el));
  await panel.click('.ask-selection');
  assert.equal(await panel.locator('.chat-quote span').textContent(),'Use the changing light to lead the eye.');
  await panel.close();
  await page.bringToFront();
  await page.setViewportSize({width:1200,height:820});
  if (await page.locator('.chat-close').isVisible()) await page.click('.chat-close');
  if (await page.locator('.focus-video').count()) await page.keyboard.press('Escape');
  await page.fill('#query','Photography lesson 1');
  await page.click('#review');
  await page.locator('#review-body .review-title').filter({hasText:'Photography lesson 1'}).waitFor();
  const heading = await page.locator('#review-heading').innerText();
  const tools = page.locator('#review-body #video-tools');
  await tools.locator('#pad[data-filled=true]').waitFor();
  await tools.locator('#chat-toggle[data-filled=false]').click();
  await input.fill('Should I watch this?');
  await picker.click();
  await choose(page,'Astra');
  await choose(page,'Max');
  await fits(page);
  await page.keyboard.press('Escape');
  assert.equal(await input.inputValue(),'Should I watch this?');
  await input.press('Enter');
  await tools.locator('.chat-time').waitFor();
  await worker.evaluate(()=>respondChat({done:true}));
  await checkReplyActions(page);
  await page.keyboard.press('Escape');
  assert.ok(await tools.locator('#chat-toggle').evaluate(el=>el===document.activeElement));
  assert.equal(await page.locator('#review-heading').innerText(),heading);
  await select(page.locator('#review-body .summary-text'));
  await tools.locator('#toggle').click();
  await page.waitForFunction(()=>document.activeElement.id==='notes' && document.activeElement.value==='The light shifts.');
  assert.ok(await input.isVisible());
  assert.equal(await page.evaluate(()=>chrome.extension.getViews().some(win=>win.location.pathname==='/summary-sidebar.html')),false);
  if (process.env.MVS_TEST_OUTPUT) await page.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'review-tools.png'),animations:'disabled'});
  assert.equal(await page.locator('#review-heading').innerText(),heading);
  assert.ok(await page.locator('#reviewer').isVisible());
  await page.click('#reviewer .thumbnail-link');
  await checkExistingSeek(page.locator('#review-body iframe'),tools.locator('.chat-time'),62);
  await page.evaluate(async()=>chrome.sidePanel.close?.({windowId:(await chrome.windows.getCurrent()).id}));
});

test('Summaries sidebar expands its saved video in a new or filtered library without autoplay',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false,extra:8});
  const library = page.url();
  const windowId = await page.evaluate(async()=>(await chrome.windows.getCurrent()).id);
  const key = 'lunaPanel:'+windowId;
  t.after(()=>worker.evaluate(key=>chrome.storage.session.remove([key,key+':seen']),key));
  await page.locator('.video').first().waitFor();
  await page.fill('#query','longer look at composition');
  assert.equal(await page.locator('.video').count(),1);
  const select = async id=>{
    const videoUrl = 'https://www.youtube.com/watch?v='+id;
    await worker.evaluate(({key,videoUrl})=>chrome.storage.session.set({
      [key]:{selection:crypto.randomUUID(),videoUrl}
    }),{key,videoUrl});
    await panel.locator('#title[href="'+videoUrl+'"]').waitFor();
    return videoUrl;
  };
  const panel = await context.newPage();
  panel.setDefaultTimeout(5000);
  await panel.goto(new URL('summary-sidebar.html',worker.url()).href);
  const open = ()=>panel.locator('#library').click();
  const focused = (tab,url)=>tab.locator('.focus-video h2 a[href="'+url+'"]');
  await panel.locator('#empty').waitFor();
  await open();
  await page.waitForFunction(()=>!document.hidden);
  assert.equal(await page.locator('.focus-video').count(),0);
  await panel.bringToFront();
  const video = await select(ids[15]);
  const count = context.pages().length;
  await open();
  await focused(page,video).waitFor();
  assert.equal(context.pages().length,count);
  assert.ok(await page.locator('#video-panel').isHidden());
  assert.equal(await page.locator('iframe').count(),0);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#query').inputValue(),'longer look at composition');
  assert.equal(await page.locator('.video').count(),1);
  await page.close();

  await panel.bringToFront();
  const [fresh] = await Promise.all([context.waitForEvent('page',{timeout:5000}),open()]);
  fresh.setDefaultTimeout(5000);
  await fresh.waitForURL(library);
  await focused(fresh,video).waitFor();
  assert.equal(await fresh.locator('iframe').count(),0);
  const grid = fresh.locator('.videos');
  await grid.evaluate(el=>el.scrollTop=el.scrollHeight);
  const links = grid.locator('.video h2 a');
  await links.nth(ids.length-1).waitFor();
  const results = await links.evaluateAll(nodes=>nodes.map(a=>new URL(a.href).searchParams.get('v')));
  assert.equal(new Set(results).size,results.length,'each video appears once');
  assert.deepEqual(results.filter(id=>ids.includes(id)).sort(),ids);
  await focused(fresh,video).waitFor();
  await fresh.keyboard.press('Escape');
  assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(a=>new URL(a.href).searchParams.get('v'))),results);
  await panel.bringToFront();
  const next = await select(ids[0]);
  await open();
  await focused(fresh,next).waitFor();
  await panel.bringToFront();
  await open();
  await fresh.waitForFunction(()=>!document.hidden);
  await focused(fresh,next).waitFor();
  await fresh.reload();
  await fresh.locator('.video').first().waitFor();
  assert.equal(await fresh.locator('.focus-video').count(),0);
});

test('Summaries titles open Theatre, while Expand keeps the feed visible',async t=>{
  const {page,card,video} = await queueFixture(t);
  const title = card(1).locator('h2 a');
  const theatre = card(1).locator('.theatre-video');
  await page.mouse.move(0,0);
  assert.equal(await card(1).locator('.player-heading .expand-video + .theatre-video').count(),1);
  assert.equal(await theatre.evaluate(el=>getComputedStyle(el).opacity),'1');
  await title.click();
  await video(1).waitFor();
  assert.deepEqual(await card(1).locator('iframe').boundingBox(),{x:0,y:0,width:1200,height:820});
  const player = await video(1).elementHandle();
  await player.evaluate(v=>v.play());
  await page.keyboard.press('Escape');
  await page.locator('body:not(.focus-open)').waitFor();
  assert.ok(await theatre.isVisible());
  await title.click();
  await page.locator('body.theatre-open').waitFor();
  assert.ok(await player.evaluate(v=>v.isConnected && !v.paused));
  await page.keyboard.press('Escape');
  await card(0).locator('.expand-video').click();
  await video(0).waitFor();
  assert.equal(await page.locator('body.focus-open:not(.theatre-open)').count(),1);
  await page.keyboard.press('Escape');
  await card(2).locator('.player-heading .theatre-video').click();
  await video(2).waitFor();
  assert.equal(await page.locator('body.theatre-open .focus-video iframe').count(),1);
});

test('Summaries modified title click opens a tab with the matching sidebar and seeks without navigation',async t=>{
  const {page,worker,ids} = await reviewFixture(t,{review:false});
  const id = ids[1], url = 'https://www.youtube.com/watch?v='+id;
  t.after(()=>worker.evaluate(()=>chrome.storage.local.remove('summariesShowTranscript')));
  await worker.evaluate(async id=>{
    await MVSLuna.storage(indexedDB).chat(id,id,{transcript:{content:'Watch the light. Next.',cues:[[0,0],[17,60]]}});
    await chrome.storage.local.set({summariesShowTranscript:true});
  },id);
  const route = handler=>handler.fulfill({contentType:'text/html',body:html.replace('video-id="alpha"','video-id="'+id+'"')});
  const match = target=>target.href.startsWith(url);
  await context.route(match,route);
  t.after(async()=>context.unroute(match,route));
  const library = await page.evaluate(()=>chrome.tabs.getCurrent());
  const title = page.locator('.video h2 a[href="'+url+'"]');
  await page.evaluate(()=>{
    window.watchPanel = () => chrome.extension.getViews().find(win=>win.location.pathname==='/summary-sidebar.html' &&
      win.document.querySelector('#title')?.href.includes('review00001'));
  });
  const watch = await openWatchTab(page,url,()=>title.click({modifiers:['ControlOrMeta']}));
  watch.setDefaultTimeout(6000);
  await watch.waitForSelector('#main',{state:'attached'});
  const [active] = await page.evaluate(()=>chrome.tabs.query({active:true,currentWindow:true}));
  assert.equal(active.windowId,library.windowId);
  assert.notEqual(active.id,library.id);
  assert.equal(active.url,url);
  t.after(()=>worker.evaluate(windowId=>chrome.sidePanel.close?.({windowId}),library.windowId));
  await page.waitForFunction(()=>watchPanel()?.document.querySelector('.moment'));
  assert.equal(await page.evaluate(async()=>(await watchPanel().chrome.windows.getCurrent()).id),library.windowId);
  // Use silent local PCM in the actual HTML video element so seeking is observable.
  await watch.evaluate(async()=>{
    const bytes = new Uint8Array(44+8000*90).fill(128), view = new DataView(bytes.buffer);
    for (const [offset,value] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) bytes.set(new TextEncoder().encode(value),offset);
    for (const [offset,value] of [[4,bytes.length-8],[16,16],[24,8000],[28,8000],[40,bytes.length-44]]) view.setUint32(offset,value,true);
    for (const [offset,value] of [[20,1],[22,1],[32,1],[34,8]]) view.setUint16(offset,value,true);
    const video = window.testPlayer = document.querySelector('#main');
    video.src = URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
    await video.play();
    video.pause();
  });
  const count = context.pages().length;
  await watch.evaluate(()=>testPlayer.currentTime=9.5);
  await page.evaluate(()=>{
    const doc = watchPanel().document;
    doc.querySelector('#toggle').click();
    doc.querySelector('#insert-time').click();
  });
  await page.waitForFunction(()=>watchPanel().document.querySelector('#notes').value==='0:09 ');
  await page.waitForFunction(()=>watchPanel().document.querySelector('.note-suggestion')?.textContent==='Watch the light. Tab');
  await page.evaluate(()=>watchPanel().document.querySelector('#transcript-toggle').click());
  await page.waitForFunction(()=>watchPanel().document.querySelector('#transcript [aria-current=time]')?.textContent==='Watch the light.');
  await page.evaluate(()=>watchPanel().document.querySelector('#transcript a[href$="&t=60s"]').click());
  await watch.waitForFunction(()=>testPlayer.currentTime===60 && !testPlayer.seeking);
  await watch.evaluate(()=>testPlayer.currentTime=.7);
  await page.waitForFunction(()=>watchPanel().document.querySelector('#transcript [aria-current=time]')?.firstChild.data==='Watch the ');
  await page.evaluate(()=>watchPanel().document.querySelector('.note-times a').click());
  await watch.waitForFunction(()=>testPlayer.currentTime===9 && !testPlayer.seeking);
  await page.evaluate(()=>watchPanel().document.querySelector('.moment strong').click());
  await watch.waitForFunction(()=>window.testPlayer?.currentTime===62 && !testPlayer.seeking);
  await page.waitForFunction(()=>watchPanel().document.querySelector('#transcript [aria-current=time]')?.textContent==='Next.');
  assert.ok(await watch.evaluate(()=>testPlayer.paused));
  await watch.evaluate(async()=>{ testPlayer.currentTime = 0; await testPlayer.play(); });
  await page.evaluate(()=>watchPanel().document.querySelector('.verdict a').click());
  await watch.waitForFunction(()=>testPlayer.currentTime>=62 && !testPlayer.paused);
  assert.equal(watch.url(),url);
  assert.equal(context.pages().length,count);
  assert.ok(await watch.evaluate(()=>testPlayer===document.querySelector('#main')));
  let loads = 0;
  await page.route('https://www.youtube.com/embed/**',route=>{
    loads++;
    return route.fulfill({contentType:'text/html',body:seekableMedia(90)});
  });
  const expand = ()=>page.evaluate(()=>watchPanel().document.querySelector('#library').click());
  const before = await watch.evaluate(()=>Math.floor(testPlayer.currentTime));
  await expand();
  const frame = page.locator('.focus-video iframe');
  await frame.waitFor();
  const embed = new URL(await frame.getAttribute('src'));
  assert.equal(embed.pathname,'/embed/'+id);
  const start = Number(embed.searchParams.get('start'));
  assert.ok(start >= before && start <= await watch.evaluate(()=>Math.floor(testPlayer.currentTime)));
  assert.equal(embed.searchParams.get('autoplay'),'1');
  assert.ok(await watch.evaluate(()=>testPlayer===document.querySelector('#main') && !testPlayer.paused));
  assert.equal(context.pages().length,count);

  const media = page.frameLocator('.focus-video iframe').locator('video[data-ready]');
  await media.waitFor();
  assert.ok(await media.evaluate(v=>v.paused));
  // An ad can pause the original audio but must never close the watch tab.
  await media.evaluate(async v=>{
    v.parentElement.classList.add('ad-showing');
    await v.play();
  });
  await watch.waitForFunction(()=>testPlayer.paused,undefined,{polling:100});
  await media.evaluate(v=>{ v.pause(); v.parentElement.classList.remove('ad-showing'); });
  // Pinned tabs stay open, even after the actual video starts.
  const pin = pinned=>page.evaluate(({id,pinned})=>chrome.tabs.update(id,{pinned}),{id:active.id,pinned});
  await pin(true);
  await watch.evaluate(()=>testPlayer.play());
  await media.evaluate(v=>v.play());
  await watch.waitForFunction(()=>testPlayer.paused,undefined,{polling:100});
  await media.evaluate(v=>v.pause());
  assert.ok((await page.evaluate(id=>chrome.tabs.get(id),active.id)).pinned);
  await pin(false);

  // Another click from a paused watch page should seek the existing embed in place.
  await watch.bringToFront();
  await watch.evaluate(()=>{ testPlayer.pause(); testPlayer.currentTime = 17.75; });
  await watch.waitForFunction(()=>!testPlayer.seeking);
  await page.waitForFunction(()=>watchPanel()?.document.querySelector('.moment'));
  await expand();
  await page.locator('.focus-video h2 a[href="'+url+'&t=17s"]').waitFor();
  assert.deepEqual(await media.evaluate(v=>[v.currentTime,v.paused]),[17,true]);
  assert.deepEqual(await watch.evaluate(()=>[testPlayer.currentTime,testPlayer.paused]),[17.75,true]);
  assert.equal(loads,1);
  const closed = watch.waitForEvent('close',{timeout:5000});
  await media.evaluate(v=>v.play());
  await closed;
  assert.ok(await media.evaluate(v=>!v.paused));
  assert.equal(context.pages().length,count-1);
});

test('Summaries watch history records queued playback, speed, pauses, skips and replays',async t=>{
  const {page,worker,add,menu,video,card,ids} = await queueFixture(t);
  const history = action=>worker.evaluate(action=>MVSLuna.storage(indexedDB).history({action}),action);
  await history('clear');
  t.after(()=>history('clear'));
  await add(0);
  await add(1);
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  const player = video(0);
  await player.evaluate(v=>new Promise(resolve=>{
    v.addEventListener('timeupdate',()=>{ v.pause(); resolve(); },{once:true});
  }));
  await player.evaluate(async v=>{v.currentTime=10;v.playbackRate=2;await v.play();});
  await page.waitForTimeout(800);
  await player.evaluate(v=>v.pause());
  async function waitForVisits(ready) {
    for (let i=0;i<50;i++) {
      const {visits} = await history('list');
      if (ready(visits)) return visits;
      await page.waitForTimeout(80);
    }
    assert.fail('Missing playback checkpoint');
  }
  const [visit] = await waitForVisits(visits=>visits[0]?.parts.some(p=>p.rate===2));
  assert.equal(visit.id,ids[0]);
  assert.equal(visit.source,'Queue');
  assert.ok(visit.parts.reduce((n,p)=>n+p.to-p.from,0)<6);
  await page.click('#queue-toggle');
  await menu.locator('.queue-history').click();
  await page.locator('#history-list .history-entry').waitFor();
  assert.equal(await page.locator('#history-list .history-entry').count(),1);
  await page.getByText('View all history',{exact:true}).click();
  await page.keyboard.press('Escape');
  await card(0).locator('.player-close').click();
  await page.click('#queue-toggle');
  await menu.locator('.primary').click();
  await video(0).waitFor();
  const records = await waitForVisits(visits=>visits.length===2);
  assert.deepEqual(records.map(r=>r.id),[ids[0],ids[0]]);
  assert.notEqual(records[0].session,records[1].session);
  await card(0).locator('.player-close').click();
});

test('Summaries watch history drills into days, filters replays and controls recording',async t=>{
  const {page,worker,ids} = await queueFixture(t);
  const cleanup = ()=>worker.evaluate(async()=>{
    const db = MVSLuna.storage(indexedDB);
    await db.history({action:'pause',paused:false});
    await db.history({action:'clear'});
  });
  await cleanup();
  t.after(cleanup);
  await worker.evaluate(async ids=>{
    const rows = await MVSLuna.storage(indexedDB)();
    const db = await new Promise(resolve=>{const req=indexedDB.open('mvs-luna-v1');req.onsuccess=()=>resolve(req.result);});
    const tx = db.transaction('history','readwrite');
    const now = new Date();
    for (let d=1;d<=14;d++) for (let j=0;j<5;j++) {
      const row = rows.find(r=>r.id===ids[(d+j)%6]);
      const start = new Date(now.getFullYear(),now.getMonth(),now.getDate()-d,9+j*2,15).getTime();
      const seconds = 800+((d*437+j*233)%3250), end = start+seconds*1000;
      const rate = [1,1.25,1.5,2][(d+j)%4];
      tx.objectStore('history').put({session:crypto.randomUUID(),id:row.id,savedAt:row.savedAt,
        source:['Queue','Library','Review','YouTube'][j%4],title:row.title,channel:['Studio','City Light','Field Notes'][j%3],
        category:j%2 ? 'culture' : 'technology',start,end,finished:j!==1,parts:[{start,end,rate,from:0,to:rate*seconds}]});
    }
    await new Promise(resolve=>tx.oncomplete=resolve);
    db.close();
  },ids);
  await libraryPanel(page,'insights');
  const dialog = page.locator('#insights');
  await dialog.locator('.history-headline').waitFor();
  const shot = async name=>{
    if (process.env.MVS_TEST_OUTPUT) await dialog.screenshot({path:path.join(process.env.MVS_TEST_OUTPUT,'history-'+name+'.png')});
  };
  await shot('overview');
  await page.emulateMedia({colorScheme:'dark'});
  await shot('dark');
  await dialog.getByText('Playback speed and time of day',{exact:true}).click();
  assert.equal(await dialog.locator('.history-hours span').count(),24);
  await dialog.locator('.history-hours').scrollIntoViewIfNeeded();
  await shot('detail');
  await dialog.evaluate(el=>el.scrollTop=0);
  await dialog.getByRole('button',{name:'30 days',exact:true}).click();
  await dialog.getByText('Calendar',{exact:true}).click();
  await dialog.locator('.history-calendar button:enabled').first().click();
  const entries = dialog.locator('.history-entry');
  assert.equal(await entries.count(),5);
  await dialog.locator('#history-reset').click();
  await dialog.getByLabel('Playback source').selectOption('Queue');
  assert.equal(await entries.count(),28);
  await dialog.getByLabel('Search watch history').fill('Studio');
  assert.equal(await entries.count(),14);
  assert.match(await dialog.locator('#history-list .history-line strong').innerText(),/watched .* of content/);
  await entries.first().locator('summary').click();
  await dialog.getByRole('button',{name:'Add to queue'}).click();
  assert.ok(await page.locator('#queue-toggle').isVisible());
  await shot('sessions');
  await dialog.getByRole('button',{name:'Watching',exact:true}).click();
  await dialog.getByRole('button',{name:'30 days',exact:true}).click();
  await dialog.getByText('Channels',{exact:true}).click();
  await dialog.locator('.history-ranks button').first().click();
  assert.equal(await entries.count(),28);
  await dialog.getByRole('button',{name:'Watching',exact:true}).click();
  await page.setViewportSize({width:360,height:720});
  await shot('narrow');
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await dialog.locator('#history-settings summary').click();
  await dialog.getByText('Pause recording',{exact:true}).click();
  await dialog.getByText('Resume recording',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await page.click('#view-toggle');
  await page.click('#toolbar-order [data-key=history] .run-action');
  await entries.first().waitFor();
  assert.equal(await entries.count(),50);
  await dialog.getByText('Show more sessions',{exact:true}).click();
  assert.equal(await entries.count(),70);
  await dialog.locator('#history-settings summary').click();
  page.once('dialog',event=>event.accept());
  await dialog.getByText('Clear history',{exact:true}).click();
  await entries.first().waitFor({state:'detached'});
});

test('Summaries watch history counts real YouTube and Review plays, not posters or ads',async t=>{
  const {page,worker,ids} = await reviewFixture(t);
  const history = action=>worker.evaluate(action=>MVSLuna.storage(indexedDB).history({action}),action);
  await history('clear');
  t.after(()=>history('clear'));
  const serve = route=>route.fulfill({contentType:'text/html',body:seekableMedia(2)});
  await page.route('https://www.youtube.com/embed/**',serve);
  await page.locator('#reviewer .thumbnail-link').click();
  const video = page.frameLocator('#reviewer iframe').locator('video[data-ready]');
  await video.waitFor();
  assert.equal((await history('list')).visits.length,0);
  await video.evaluate(async v=>{v.playbackRate=2;await v.play();});
  await video.evaluate(v=>v.ended || new Promise(resolve=>v.onended=()=>resolve(true)));
  await page.waitForTimeout(200);
  const review = (await history('list')).visits[0];
  assert.equal(review.source,'Review');
  assert.ok(review.finished);
  const watch = await context.newPage(), url = 'https://www.youtube.com/watch?v='+ids[2];
  await watch.route(url,serve);
  await watch.goto(url);
  const other = watch.locator('video[data-ready]');
  await other.evaluate(async v=>{v.parentElement.className='ad-showing';await v.play();});
  await watch.waitForTimeout(400);
  await other.evaluate(v=>v.pause());
  assert.equal((await history('list')).visits.length,1);
  await other.evaluate(async v=>{v.parentElement.className='';await v.play();});
  await watch.waitForTimeout(600);
  await other.evaluate(v=>v.pause());
  await watch.waitForTimeout(200);
  const records = (await history('list')).visits;
  assert.equal(records.length,2);
  assert.equal(records[0].source,'YouTube');
  assert.equal(records[0].id,ids[2]);
  assert.ok(records[0].parts[0].from>0);
});
