const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const LIMIT = 'ytListsFeedRevealDailyLimit';
const USAGE = 'ytListsFeedRevealUsage';
const ENABLED = 'ytListsHideFeedVideos';

test('options preview clips bands at the video edge and keeps disabled band space at saved speed', () => {
  const app = harness('options.js', {
    hoverCenterWidthPercent: 80, hoverCenterSpeed: 1,
    hoverMiddleWidthPercent: 40, hoverMiddleSpeed: 1.5,
    hoverOuterWidthPercent: 20, hoverOuterSpeed: 2,
  });
  let preview;
  app.context.MVSOptionsUI = { updateHoverPreview(value) { preview = value; } };
  app.input('hover-center-speed').value = '0';
  app.input('hover-center-speed').events.input();
  assert.equal(preview.center.width, 80, 'disabling centre speed must not pull adjacent zones inward');
  assert.equal(preview.center.speed, 0);
  assert.equal(preview.middle.width, 10, 'each side clips to the remaining video width');
  assert.equal(preview.outer.width, 0);
  assert.match(app.input('hover-band-summary').textContent, /middle 10% per side at 1.5×/);
  assert.doesNotMatch(app.input('hover-band-summary').textContent, /Centre|outer/);
  app.input('hover-center-width').value = '100';
  app.input('hover-center-width').events.input();
  assert.equal(preview.middle.width, 0);
  assert.equal(preview.outer.width, 0);
  assert.equal(app.input('hover-band-summary').textContent, 'Hover preview disabled. Everywhere uses the saved speed.');
});

test('options toast never reports a successful token save when storage rejects it', () => {
  const app = harness('options.js');
  app.context.chrome.runtime.lastError = { message: 'Storage unavailable' };
  app.input('save-token').events.click();
  assert.equal(app.input('status').textContent, 'Could not save changes. Please try again.');
  assert.equal(app.input('status').dataset.error, 'true');
});

function harness(file, saved = {}, legacy = {}) {
  const data = { ...saved };
  const nodes = new Map();
  const classes = new Set();
  const listeners = [];
  const timers = new Map();
  let timerId = 0;
  function element(id) {
    return {
      id, value: '', checked: false, dataset: {}, events: {}, children: [],
      get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); },
      addEventListener(name, callback) { this.events[name] = callback; },
      setAttribute(name, value) { this[name] = value; },
      appendChild(node) { this.children.push(node); if (node.id) nodes.set(node.id, node); },
      append(...children) { children.forEach((child) => this.appendChild(child)); },
      replaceChildren() { this.children = []; },
      remove() { nodes.delete(this.id); },
      querySelector(selector) { return this[selector] ||= element(); },
    };
  }
  const getInput = (id) => {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  };
  const steppers = [-1, 1].map((delta) => Object.assign(element(), { dataset: { feedRevealDelta: String(delta) } }));
  const documentElement = element();
  documentElement.classList = { toggle(name, enabled) { enabled ? classes.add(name) : classes.delete(name); } };
  const storageArea = (values, local) => ({
    get(keys, callback) {
      callback(Object.fromEntries(keys.filter((key) => Object.hasOwn(values, key)).map((key) => [key, values[key]])));
    },
    set(valuesToSet, callback) {
      const changes = Object.fromEntries(Object.entries(valuesToSet).map(([key, value]) => [key, { oldValue: values[key], newValue: value }]));
      Object.assign(values, valuesToSet);
      callback?.();
      if (local) listeners.forEach((listener) => listener(changes, 'local'));
    },
  });
  const context = {
    URL, Date, console, queueMicrotask, MVSPlayback: require('../playback-core.js'),
    location: { pathname: '/', href: 'https://www.youtube.com/', origin: 'https://www.youtube.com' },
    MutationObserver: class { observe() {} },
    document: {
      documentElement, head: element(), body: element(),
      getElementById: file === 'options.js' ? getInput : (id) => nodes.get(id) || null,
      createElement: () => element(),
      querySelectorAll: (selector) => selector === '[data-feed-reveal-delta]' ? steppers : [],
    },
    chrome: {
      runtime: { lastError: null },
      storage: {
        local: storageArea(data, true), sync: storageArea(legacy, false),
        onChanged: { addListener(listener) { listeners.push(listener); } },
      },
    },
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearInterval(id) { timers.delete(id); },
    addEventListener() {},
  };
  context.window = context;
  let source = fs.readFileSync(path.join(root, file), 'utf8');
  if (file === 'youtube-focus.js') {
    // Exercise Focus mode through the actual storage listener.
    source = source.replace('\nrunAsync(init);', '\n');
    source += `\nglobalThis.focus = {
      refresh: refreshFeedRevealQuotaState, consume: consumeFeedRevealQuota,
      remaining: getFeedRevealRemaining, dayKey: getFeedRevealDayKey,
      apply: applyFeedFocusMode, start: startFeedRevealCountdown,
      enable() { hideFeedVideos = true; applyFeedFocusMode(); },
      reveal() { temporaryFeedReveal = true; applyFeedFocusMode(); },
      pending() { return feedRevealDeadline > 0; }
    };`;
  }
  vm.runInNewContext(source, context);
  return { context, data, legacy, nodes, classes, timers, steppers, input: getInput, focus: context.focus,
    change(values) { context.chrome.storage.local.set(values); } };
}

test('focus defaults to three unblocks and enforces a saved allowance above three', async () => {
  const app = harness('youtube-focus.js');
  await app.focus.refresh();
  app.focus.enable();
  assert.equal(app.focus.remaining(), 3);
  app.change({ [LIMIT]: 5 });
  for (let count = 1; count <= 5; count++) {
    assert.equal(await app.focus.consume(), true);
    assert.equal(app.data[USAGE].count, count);
  }
  assert.equal(await app.focus.consume(), false);
  assert.equal(app.focus.remaining(), 0);
});

test('lowering and raising the allowance preserves actual usage', async () => {
  const app = harness('youtube-focus.js', { [LIMIT]: 8 });
  await app.focus.refresh();
  app.focus.enable();
  for (let count = 0; count < 6; count++) await app.focus.consume();
  app.change({ [LIMIT]: 2 });
  assert.equal(app.focus.remaining(), 0);
  assert.equal(await app.focus.consume(), false);
  app.change({ [LIMIT]: 8 });
  assert.equal(app.focus.remaining(), 2);
  assert.equal(app.data[USAGE].count, 6);
});

test('zero disables reveals and cancels a pending countdown immediately', async () => {
  const app = harness('youtube-focus.js');
  await app.focus.refresh();
  app.focus.enable();
  app.focus.start();
  assert.equal(app.focus.pending(), true);
  assert.ok([...app.timers.values()].some(({ delay }) => delay === 30000));
  app.change({ [LIMIT]: 0 });
  assert.equal(app.focus.pending(), false);
  assert.equal(await app.focus.consume(), false);
  assert.equal(app.nodes.get('mvs-feed-focus').querySelector('[data-action="reveal"]').disabled, true);
  assert.match(app.nodes.get('mvs-feed-focus').querySelector('.focus-status').textContent, /Unblocking is disabled/);
});

test('completing the delay reveals the feed once and rechecks the saved allowance', async () => {
  for (const allowed of [true, false]) {
    const app = harness('youtube-focus.js');
    await app.focus.refresh();
    app.focus.enable();
    app.focus.start();
    const revealTimer = [...app.timers.values()].find(({ delay }) => delay === 30000);
    // Simulate a setting change not yet delivered to this tab's storage listener.
    if (!allowed) app.data[LIMIT] = 0;
    revealTimer.callback();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(app.classes.has('ytl-hide-feed-videos'), !allowed);
    assert.equal(app.data[USAGE]?.count || 0, allowed ? 1 : 0);
    assert.equal(app.focus.pending(), false);
  }
});

test('turning focus off cancels pending reveals, removes blocking, and preserves usage', async () => {
  const app = harness('youtube-focus.js');
  await app.focus.refresh();
  app.focus.enable();
  await app.focus.consume();
  app.focus.start();
  app.change({ [ENABLED]: false });
  assert.equal(app.focus.pending(), false);
  assert.equal(app.classes.has('ytl-hide-feed-videos'), false);
  assert.equal(app.nodes.has('mvs-feed-focus'), false);
  assert.equal(await app.focus.consume(), false);
  app.change({ [ENABLED]: true });
  assert.equal(app.classes.has('ytl-hide-feed-videos'), true);
  assert.equal(app.focus.remaining(), 2);
  app.focus.reveal();
  app.change({ [ENABLED]: false });
  app.change({ [ENABLED]: true });
  assert.equal(app.classes.has('ytl-hide-feed-videos'), true);
});

test('the local reset boundary restores allowance and non-feed pages do not consume it', async () => {
  const app = harness('youtube-focus.js', { [USAGE]: { dayKey: '2000-01-01', count: 9 }, [LIMIT]: 7 });
  await app.focus.refresh();
  assert.equal(app.focus.remaining(), 7);
  assert.equal(app.focus.dayKey(new Date(2026, 9, 3, 1, 59).getTime(), 120), '2026-10-02');
  assert.equal(app.focus.dayKey(new Date(2026, 9, 3, 2, 0).getTime(), 120), '2026-10-03');
  app.focus.enable();
  app.context.location.pathname = '/watch';
  assert.equal(await app.focus.consume(), false);
});

test('invalid saved allowances fall back to three; numeric values are bounded integers', async () => {
  for (const [value, expected] of [[null, 3], ['5', 3], [NaN, 3], [Infinity, 3], [-1, 0], [101, 100], [4.9, 4]]) {
    const app = harness('youtube-focus.js', { [LIMIT]: value });
    await app.focus.refresh();
    assert.equal(app.focus.remaining(), expected);
  }
});

test('options persist and reflect the focus toggle and daily limit', () => {
  const app = harness('options.js', { [ENABLED]: true, [LIMIT]: 5 });
  const toggle = app.input('hide-feed-videos');
  const limit = app.input('feed-reveal-daily-limit');
  assert.equal(toggle.checked, true);
  assert.equal(limit.value, '5');
  toggle.checked = false;
  toggle.events.change();
  assert.equal(app.data[ENABLED], false);
  assert.equal(app.legacy[ENABLED], false);
  limit.value = '7';
  limit.events.change();
  assert.equal(app.data[LIMIT], 7);
  app.steppers[1].events.click();
  assert.equal(app.data[LIMIT], 8);
  app.change({ [ENABLED]: true, [LIMIT]: 0 });
  assert.equal(toggle.checked, true);
  assert.equal(limit.value, '0');
  app.steppers[0].events.click();
  assert.equal(app.data[LIMIT], 0);
  limit.value = '';
  limit.events.change();
  assert.equal(app.data[LIMIT], 3);
});

test('options retain legacy focus settings and defaults when nothing was saved locally', () => {
  const app = harness('options.js', {}, { [ENABLED]: true });
  assert.equal(app.input('hide-feed-videos').checked, true);
  assert.equal(app.input('feed-reveal-daily-limit').value, '3');
  const fresh = harness('options.js');
  assert.equal(fresh.input('hide-feed-videos').checked, false);
});

test('Add to queue defaults to bottom and remembers either insertion position', () => {
  const app = harness('options.js');
  const input = app.input('queue-position');
  assert.equal(input.value,'bottom');
  for (const position of ['top','bottom']) {
    input.value = position;
    input.events.change();
    assert.equal(harness('options.js',app.data).input('queue-position').value,position);
  }
});

test('Summaries queue delay defaults to five seconds and saves whole seconds including zero', () => {
  const app = harness('options.js');
  const input = app.input('queue-delay');
  assert.equal(input.value,'5');
  for (const value of ['0','60','8']) {
    input.value = value;
    input.events.change();
    assert.equal(harness('options.js',app.data).input('queue-delay').value,value);
  }
  for (const value of ['-1','61','1.5','']) {
    input.value = value;
    input.events.change();
    assert.equal(input.value,'8');
    assert.equal(app.data.summariesQueueDelay,8);
  }
});

test('Scratchpad lookback defaults to 25 seconds and remembers valid changes including off',()=>{
  const app = harness('options.js',{summariesNoteLookback:-4});
  const input = app.input('note-lookback');
  assert.equal(input.value,'25');
  for (const value of ['0','60','14']) {
    input.value = value;
    input.events.change();
    assert.equal(harness('options.js',app.data).input('note-lookback').value,value);
  }
  for (const value of ['-1','61','1.5','']) {
    input.value = value;
    input.events.change();
    assert.equal(input.value,'14');
    assert.equal(app.data.summariesNoteLookback,14);
  }
});

test('Summaries autoplay defaults on, honours saved queue choices and leaves the countdown alone',()=>{
  const app = harness('options.js',{summariesQueueDelay:0});
  const input = app.input('summaries-autoplay');
  assert.equal(input.checked,true);
  input.checked = false;
  input.events.change();
  assert.equal(app.data.summariesQueueAutoplay,false);
  assert.equal(harness('options.js',app.data).input('summaries-autoplay').checked,false);
  app.change({summariesQueueAutoplay:true});
  assert.equal(input.checked,true);
  app.change({summariesQueueAutoplay:false});
  assert.equal(input.checked,false);
  app.change({summariesQueueAutoplay:undefined});
  assert.equal(input.checked,true);
  assert.equal(app.data.summariesQueueDelay,0);
});

test('Summaries restores the autoplay switch when Settings cannot save a change',()=>{
  const app = harness('options.js',{summariesQueueAutoplay:false});
  const input = app.input('summaries-autoplay');
  app.context.chrome.storage.local.set = (_,callback)=>{
    app.context.chrome.runtime.lastError = {message:'Storage unavailable'};
    callback();
  };
  input.checked = true;
  input.events.change();
  assert.equal(input.checked,false);
  assert.equal(app.input('status').dataset.error,'true');
});

test('Summaries carries existing PiP opt-outs over to window switching and saves each switch separately',()=>{
  const optedOut = harness('options.js',{summariesAutoPip:false});
  assert.equal(optedOut.input('summaries-window-pip').checked,false);
  const app = harness('options.js');
  const tab = app.input('summaries-auto-pip'), window = app.input('summaries-window-pip');
  assert.equal(window.checked,true);
  tab.checked = false;
  tab.events.change();
  assert.equal(harness('options.js',app.data).input('summaries-window-pip').checked,true);
  window.checked = false;
  window.events.change();
  tab.checked = true;
  tab.events.change();
  assert.equal(harness('options.js',app.data).input('summaries-window-pip').checked,false);
  assert.equal(app.data.summariesAutoPip,true);
});

test('Summaries tries automatic PiP by default and remembers opting out', () => {
  const app = harness('options.js');
  const toggle = app.input('summaries-auto-pip');
  assert.equal(toggle.checked, true);
  toggle.checked = false;
  toggle.events.change();
  assert.equal(app.data.summariesAutoPip, false);
  assert.equal(harness('options.js', app.data).input('summaries-auto-pip').checked, false);
});

test('Summaries allows concurrent players by default and remembers the single-player option', () => {
  const app = harness('options.js');
  const toggle = app.input('close-other-players');
  assert.equal(toggle.checked, false);
  toggle.checked = true;
  toggle.events.change();
  assert.equal(app.data.summariesCloseOtherPlayers, true);
  assert.equal(harness('options.js', app.data).input('close-other-players').checked, true);
  toggle.checked = false;
  toggle.events.change();
  assert.equal(app.data.summariesCloseOtherPlayers, false);
});

test('Reader panel defaults to off and options persist explicit opt-in', () => {
  const app = harness('options.js');
  const toggle = app.input('show-reader-panel');
  assert.equal(toggle.checked, false);
  toggle.checked = true;
  toggle.events.change();
  assert.equal(app.data.showReaderPanel, true);
  const reloaded = harness('options.js', { showReaderPanel: true });
  assert.equal(reloaded.input('show-reader-panel').checked, true);
});


test('Reader popover theme defaults to system, validates modes and persists without touching credentials', () => {
  const app = harness('options.js', { readerToken: 'fixture-token' });
  assert.equal(app.input('reader-panel-theme').value, 'system');
  for (const mode of ['light', 'dark', 'system']) {
    app.input('reader-panel-theme').value = mode;
    app.input('reader-panel-theme').events.change();
    assert.equal(app.data.readerPanelTheme, mode);
    assert.equal(app.data.readerToken, 'fixture-token');
    assert.equal(harness('options.js', app.data).input('reader-panel-theme').value, mode);
  }
  assert.equal(harness('options.js', { readerPanelTheme: 'invalid' }).input('reader-panel-theme').value, 'system');
});

test('Summaries shortcut options default on/bottom-left, persist four corners and opt-out without changing the Reader panel/token', () => {
  const app = harness('options.js', { showReaderPanel:true, readerToken:'fixture-token' });
  assert.equal(app.input('show-summaries-launcher').checked,true); assert.equal(app.input('summaries-launcher-position').value,'bottom-left');
  for (const position of ['top-left','top-right','bottom-left','bottom-right']) {
    app.input('summaries-launcher-position').value=position; app.input('summaries-launcher-position').events.change();
    assert.equal(app.data.recentSavesLauncherPosition,position); assert.equal(harness('options.js',app.data).input('summaries-launcher-position').value,position);
  }
  app.input('show-summaries-launcher').checked=false; app.input('show-summaries-launcher').events.change();
  assert.equal(harness('options.js',app.data).input('show-summaries-launcher').checked,false);
  assert.equal(app.data.showReaderPanel,true); assert.equal(app.data.readerToken,'fixture-token');
  assert.equal(harness('options.js',{recentSavesLauncherPosition:'invalid'}).input('summaries-launcher-position').value,'bottom-left');
});

test('viewing timer default initializes to 15 and persists separately from session state', () => {
  const app=harness('options.js');assert.equal(app.input('watch-timer-default-minutes').value,'15');
  app.input('watch-timer-default-minutes').value='25';app.input('watch-timer-default-minutes').events.change();
  assert.equal(app.data.watchTimerDefaultMinutes,25);assert.equal(app.data.watchViewingTimer,undefined);
  const reopened=harness('options.js',app.data);assert.equal(reopened.input('watch-timer-default-minutes').value,'25');
  for(const value of ['0','181','1.5','']){reopened.input('watch-timer-default-minutes').value=value;reopened.input('watch-timer-default-minutes').events.change();assert.equal(reopened.data.watchTimerDefaultMinutes,25);assert.equal(reopened.input('watch-timer-default-minutes').value,'25');}
});

test('hover switch keeps the configured bands and empty or rejected edits restore the saved value', () => {
  const app = harness('options.js', { hoverCenterSpeed: 1.75 });
  const toggle = app.input('hover-preview-enabled');
  const speed = app.input('hover-center-speed');
  assert.equal(toggle.checked, true);
  toggle.checked = false;
  toggle.events.change();
  assert.equal(app.input('hover-settings').hidden, true);
  assert.equal(app.input('show-hover-slow-zone-hint').disabled, true);
  assert.equal(app.data.hoverCenterSpeed, 1.75);
  app.change({ hoverPreviewEnabled: true, hoverCenterSpeed: 2.25 });
  assert.equal(app.input('hover-settings').hidden, false);
  assert.equal(speed.value, '2.25');
  speed.value = '';
  speed.events.change();
  assert.equal(speed.value, '2.25');
  assert.equal(app.data.hoverCenterSpeed, 2.25);
  app.context.chrome.storage.local.set = (_values, callback) => {
    app.context.chrome.runtime.lastError = { message: 'quota' };
    callback();
    app.context.chrome.runtime.lastError = null;
  };
  speed.value = '3';
  speed.events.change();
  assert.equal(speed.value, '2.25');
  toggle.checked = false;
  toggle.events.change();
  assert.equal(toggle.checked, true);
  assert.equal(app.input('hover-settings').hidden, false);
  assert.equal(app.input('status').dataset.error, 'true');
});
