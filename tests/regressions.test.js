const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

test('Reader deleted state uses accessible slashed SVG styling and re-save restores the saved state', () => {
  const source = fs.readFileSync(path.join(root, 'content.js'), 'utf8');
  const helper = source.match(/  const setReaderSavedState = \([\s\S]*?\n  \};/)[0];
  const readerButton = { dataset: {}, setAttribute(name, value) { this[name] = value; } };
  const context = { readerButton, readerCardPreview: null };
  vm.runInNewContext(helper + '\nglobalThis.setState = setReaderSavedState;', context);
  context.setState(true, true);
  assert.equal(readerButton.dataset.readerSaved, 'false'); assert.equal(readerButton.dataset.readerDeleted, 'true');
  assert.match(readerButton['aria-label'], /Deleted from Reader by this extension.*save again/);
  context.setState(true, false);
  assert.equal(readerButton.dataset.readerDeleted, 'false'); assert.equal(readerButton['aria-label'], 'Saved in Reader');
  assert.match(source, /class="reader-slash"/); assert.match(source, /data-reader-deleted="true"[^}]*color:#ff8585/);
});

test('Reader saved-state responses cannot paint a recycled card and canonical aliases reuse deleted state', async () => {
  const source = fs.readFileSync(path.join(root, 'content.js'), 'utf8');
  const helper = source.match(/  const refreshReaderSavedState = \([\s\S]*?\n  \};/)[0];
  const C = require('../reader-core.js'), A = 'https://www.youtube.com/watch?v=alpha', B = 'https://www.youtube.com/watch?v=beta';
  const pending = [], states = [];
  let current = { url: A };
  const context = { settings: { showReader: true }, panel: { dataset: { visible: 'true' } }, readerSavedStateToken: 0,
    readerSavedUrlCache: new Map(), readerDeletedUrlCache: new Map(), readerStateKey: C.canonical,
    getCurrentContextSource: () => current, getAssociatedPageUrl: node => node.url, isYouTubeReaderSaveUrl: value => Boolean(C.canonical(value)),
    setReaderSavedState: (saved, deleted) => states.push({ saved: Boolean(saved), deleted: Boolean(deleted) }),
    sendRuntimeMessage: () => new Promise(resolve => pending.push(resolve)) };
  vm.runInNewContext(helper + '\nglobalThis.refresh = refreshReaderSavedState;', context);
  context.refresh(); current.url = B;
  pending.shift()({ response: { ok: true, saved: false, deleted: true, url: A } }); await new Promise(setImmediate);
  assert.equal(states.some(s => s.deleted), false); assert.equal(context.readerSavedUrlCache.size, 0);
  current = { url: A }; context.refresh(); pending.shift()({ response: { ok: true, saved: false, deleted: true, url: A } }); await new Promise(setImmediate);
  assert.equal(states.at(-1).deleted, true);
  current = { url: 'https://youtu.be/alpha?t=30' }; context.refresh();
  assert.equal(pending.length, 0); assert.equal(states.at(-1).deleted, true);
});

function loadBackgroundHelpers(overrides = {}) {
  const listeners = [];
  const context = {
    URL,
    AbortSignal,
    importScripts() {},
    ...overrides,
    chrome: {
      action: { onClicked: { addListener() {} } },
      runtime: {
        getURL: (value) => `chrome-extension://test/${value}`,
        onMessage: { addListener: (listener) => listeners.push(listener) },
      },
      storage: { local: { get(defaults, callback) { callback({ ...defaults, readerToken: "test-token" }); } } },
      tabs: {},
    },
  };
  const source = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
  vm.runInNewContext(
    `${source}\nglobalThis.__helpers = { isYouTubeVideoPageUrl, normalizeTargetUrl, isPreferredVideoPageUrl, pickTargetUrl, fetchHtml };`,
    context
  );
  return { ...context.__helpers, onMessage: listeners[0] };
}

test('Downie prefers an X Broadcast page over its temporary direct stream URL', () => {
  const { isPreferredVideoPageUrl, pickTargetUrl } = loadBackgroundHelpers();
  const pageUrl = 'https://x.com/i/broadcasts/1nGeLMdpnooKX';
  assert.equal(isPreferredVideoPageUrl(pageUrl), true);
  assert.equal(isPreferredVideoPageUrl('https://twitter.com/i/broadcasts/1nGeLMdpnooKX/'), true);
  assert.equal(pickTargetUrl({ pageUrl, videoUrl: 'https://video.pscp.tv/temporary.m3u8' }, {}), pageUrl);
  for (const url of [pageUrl.replace('https:', 'http:'), pageUrl.replace('x.com', 'x.com.evil.example'),
    pageUrl.replace('x.com', 'user@x.com'), pageUrl.replace('x.com', 'x.com:444'),
    'https://x.com/i/broadcasts/', pageUrl + '/chat']) {
    assert.equal(isPreferredVideoPageUrl(url), false);
  }
});

test('Broadcast controls use the page URL for Downie and retain the direct download action', () => {
  const source = fs.readFileSync(path.join(root, 'content.js'), 'utf8');
  const helper = (name) => {
    const start = source.indexOf(`  const ${name} =`);
    const end = source.indexOf('\n  const ', start + 1);
    assert.ok(start >= 0 && end > start);
    return source.slice(start, end);
  };
  class Element {}
  const window = { location: new URL('https://x.com/i/broadcasts/1nGeLMdpnooKX') };
  window.top = window;
  const xDownloadButton = {};
  const context = { window, Element, activeVideo: new Element(), activeMode: 'player', xDownloadButton,
    downieButton: {}, readerButton: {}, raindropButton: {}, lunaButton: {}, youtubePage: false, refreshLunaItem() {},
    settings: { showDownie: true, showLuna: true }, isYouTubeReaderSaveUrl: () => false,
    getCurrentContextSource: () => new Element() };
  vm.runInNewContext([
    helper('isXDownloadPage'), helper('isXBroadcastPage'), helper('getDirectVideoUrl'), helper('summaryEmbed'),
    helper('getAssociatedPageUrl'), helper('updateIntegrationVisibility'),
    'globalThis.api = { isXBroadcastPage, getDirectVideoUrl, getAssociatedPageUrl, updateIntegrationVisibility };'
  ].join('\n'), context);
  assert.equal(context.api.isXBroadcastPage(), true);
  assert.equal(context.api.getAssociatedPageUrl(new Element()), window.location.href);
  assert.equal(context.api.getDirectVideoUrl({ currentSrc: 'https://video.pscp.tv/temporary.m3u8' }), null);
  context.api.updateIntegrationVisibility();
  assert.equal(xDownloadButton.hidden, false);
  assert.equal(context.lunaButton.hidden, true);
  assert.equal(context.downieButton.hidden, false);
  window.location = new URL('https://x.com/example/status/123');
  assert.equal(context.api.isXBroadcastPage(), false, 'SPA navigation is evaluated at hover/click time');
  assert.equal(context.api.getDirectVideoUrl({ currentSrc: 'https://video.twimg.com/example.mp4' }), 'https://video.twimg.com/example.mp4');
});

function loadDownieButtonState() {
  const source = fs.readFileSync(path.join(root, 'feed.js'), 'utf8');
  const match = source.match(
    /function setDownieButtonState[\s\S]*?\n}\n\nasync function parseReadwiseError/
  );
  assert.ok(match, 'setDownieButtonState should remain available');

  const context = {};
  const functionSource = match[0].replace(/\n\nasync function parseReadwiseError$/, '');
  vm.runInNewContext(`${functionSource}\nglobalThis.__setState = setDownieButtonState;`, context);
  return context.__setState;
}

function loadMergeVisibleListOrder() {
  const source = fs.readFileSync(path.join(root, 'feed.js'), 'utf8');
  const match = source.match(
    /function mergeVisibleListOrder[\s\S]*?\n}\n\nfunction renderLists/
  );
  assert.ok(match, 'mergeVisibleListOrder should remain available');

  const context = {};
  const functionSource = match[0].replace(/\n\nfunction renderLists$/, '');
  vm.runInNewContext(`${functionSource}\nglobalThis.__mergeOrder = mergeVisibleListOrder;`, context);
  return context.__mergeOrder;
}

function fakeButton() {
  return {
    dataset: {},
    disabled: false,
    setAttribute(name, value) {
      this[name] = value;
    },
  };
}

test('YouTube video validation rejects watch and route shells without an id', () => {
  const { isYouTubeVideoPageUrl } = loadBackgroundHelpers();

  assert.equal(isYouTubeVideoPageUrl('https://www.youtube.com/watch'), false);
  assert.equal(isYouTubeVideoPageUrl('https://www.youtube.com/watch?list=WL'), false);
  assert.equal(isYouTubeVideoPageUrl('https://www.youtube.com/shorts/'), false);
  assert.equal(isYouTubeVideoPageUrl('https://www.youtube.com/watch?v=abc123'), true);
  assert.equal(isYouTubeVideoPageUrl('https://www.youtube.com/shorts/abc123'), true);
});

test('YouTube watch URLs still canonicalize to their stable video URL', () => {
  const { normalizeTargetUrl } = loadBackgroundHelpers();

  assert.equal(
    normalizeTargetUrl('https://m.youtube.com/watch?v=abc123&list=WL#details'),
    'https://m.youtube.com/watch?v=abc123'
  );
});

test('Downie button is re-enabled and keeps accurate labels after sending', () => {
  const setState = loadDownieButtonState();
  const button = fakeButton();

  setState(button, 'sending');
  assert.equal(button.disabled, true);
  assert.equal(button['aria-label'], 'Sending to Downie');

  setState(button, 'saved');
  assert.equal(button.disabled, false);
  assert.equal(button.dataset.state, 'saved');
  assert.equal(button['aria-label'], 'Sent to Downie');

  setState(button, 'error');
  assert.equal(button.disabled, false);
  assert.equal(button['aria-label'], 'Try sending to Downie again');
});

test('reordering filtered lists preserves every list hidden by the search', () => {
  const mergeOrder = loadMergeVisibleListOrder();
  const previous = ['all', 'list-a', 'reader-saved', 'list-b', 'list-c', 'downie-sent'];

  assert.deepEqual(
    Array.from(mergeOrder(previous, ['list-c', 'list-a'])),
    ['all', 'list-c', 'reader-saved', 'list-b', 'list-a', 'downie-sent']
  );
});

function loadFeedHelpers(names, globals = {}) {
  const source = fs.readFileSync(path.join(root, 'feed.js'), 'utf8');
  const functions = names.map((name) => {
    const match = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
    assert.ok(match, `${name} should remain available`);
    return match[0];
  }).join('\n');
  const context = { URL, AbortSignal, ...globals };
  vm.runInNewContext(`${functions}\nglobalThis.helpers = { ${names.join(', ')} };`, context);
  return context.helpers;
}

test('YouTube routes reject foreign hosts, credentials, plaintext and custom ports', () => {
  const { isYouTubeVideoPageUrl } = loadBackgroundHelpers();
  for (const value of [
    'https://attacker.example/shorts/abc', 'https://localhost/live/abc',
    'https://www.youtube.com.attacker.example/live/abc',
    'https://www.youtube.com@attacker.example/shorts/abc',
    'https://user:secret@www.youtube.com/watch?v=abc',
    'http://www.youtube.com/watch?v=abc', 'https://www.youtube.com:8443/watch?v=abc',
    'javascript:alert(1)', 'https://', null, {},
  ]) assert.equal(isYouTubeVideoPageUrl(value), false, String(value));
  for (const host of ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']) {
    for (const route of ['/watch?v=abc', '/shorts/abc', '/live/abc', '/embed/abc']) {
      assert.equal(isYouTubeVideoPageUrl(`https://${host}${route}`), true);
    }
  }
});

test('imported channel URLs cannot navigate or fetch outside YouTube', () => {
  const { toAbsoluteUrl, buildChannelUrl, sanitizeImportedLists } = loadFeedHelpers([
    'toAbsoluteUrl', 'buildChannelUrl', 'sanitizeImportedLists',
  ]);
  for (const value of ['javascript:alert(1)', 'data:text/html,test', '//evil.example/x',
    'https://user@www.youtube.com/x', 'https://www.youtube.com:444/x', 'http://www.youtube.com/x']) {
    assert.equal(toAbsoluteUrl(value), '');
  }
  assert.equal(toAbsoluteUrl('/@example'), 'https://www.youtube.com/@example');
  assert.equal(buildChannelUrl({ id: '@example' }), 'https://www.youtube.com/@example');
  assert.equal(buildChannelUrl({ id: 'UCtest?x=1#frag', url: 'javascript:alert(1)' }),
    'https://www.youtube.com/channel/UCtest%3Fx%3D1%23frag');
  const lists = sanitizeImportedLists([{ id: 'one', name: 'One', channels: [null, {}, 42,
    { id: '@example', url: 'https://evil.example', name: {}, avatarUrl: 'javascript:alert(1)' }] }]);
  assert.equal(lists[0].channels.length, 1);
  assert.equal(lists[0].channels[0].url, '');
  assert.equal(lists[0].channels[0].name, '@example');
  assert.equal(lists[0].channels[0].avatarUrl, '');
});

test('channel worker pool caps active requests and preserves result order', async () => {
  const { mapConcurrent } = loadFeedHelpers(['mapConcurrent']);
  let active = 0;
  let peak = 0;
  const values = Array.from({ length: 25 }, (_, index) => index);
  const result = await mapConcurrent(values, 4, async (value) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
    return value * 2;
  });
  assert.equal(peak, 4);
  assert.deepEqual(Array.from(result), values.map((value) => value * 2));
  assert.equal((await mapConcurrent([], 4, () => assert.fail())).length, 0);
});

test('duration lookups share in-flight work and encode untrusted IDs', async () => {
  const requests = [];
  const release = [];
  const pending = new Map();
  const { ensureDuration } = loadFeedHelpers([
    'parseWatchDuration', 'fetchDurationFromWatch', 'processDurationQueue', 'ensureDuration',
  ], {
    durationPending: pending, durationCache: new Map(), durationLiveCache: new Map(), durationQueue: [],
    durationActive: 0, DURATION_CONCURRENCY: 4, scheduleDurationCachePersist() {},
    fetch: async (url, options) => {
      requests.push({ url, options });
      await new Promise((resolve) => release.push(resolve));
      return { ok: true, text: async () => 'var ytInitialPlayerResponse = ' + JSON.stringify({ videoDetails: { videoId: 'abc&other=1', isLiveContent: false, lengthSeconds: '120' } }) + ';' };
    },
  });
  const first = ensureDuration('abc&other=1');
  const second = ensureDuration('abc&other=1');
  assert.equal(first, second);
  assert.equal(requests.length, 1);
  assert.equal(new URL(requests[0].url).searchParams.get('v'), 'abc&other=1');
  assert.equal(requests[0].options.redirect, 'error');
  assert.ok(requests[0].options.signal instanceof AbortSignal);
  release[0]();
  assert.equal(await first, 120);
  assert.equal(await ensureDuration('abc&other=1'), 120);
  assert.equal(requests.length, 1);
  assert.equal(pending.size, 0);
});

test('failed duration lookups release worker slots', async () => {
  let requests = 0;
  const { ensureDuration } = loadFeedHelpers([
    'parseWatchDuration', 'fetchDurationFromWatch', 'processDurationQueue', 'ensureDuration',
  ], {
    durationPending: new Map(), durationCache: new Map(), durationLiveCache: new Map(), durationQueue: [],
    durationActive: 0, DURATION_CONCURRENCY: 4, scheduleDurationCachePersist() {},
    fetch: async () => { requests++; throw new Error('timed out'); },
  });
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => ensureDuration(`id${i}`)));
  assert.equal(requests, 10);
  assert.ok(results.every((value) => value === null));
});

test('YT Lists duration parsing requires matching, explicitly non-live player metadata', () => {
  const { parseWatchDuration } = loadFeedHelpers(['parseWatchDuration']);
  const html = details => 'var ytInitialPlayerResponse = ' + JSON.stringify({ videoDetails: details }) + ';';
  const ordinary = { videoId: 'alpha', isLiveContent: false, lengthSeconds: '120', title: 'A } and an escaped " quote' };
  assert.equal(parseWatchDuration(html(ordinary), 'alpha').seconds, 120);
  for (const flags of [{ isLiveContent: true }, { isLive: true }, { isUpcoming: true }]) {
    const info = parseWatchDuration(html({ ...ordinary, ...flags, lengthSeconds: '7200' }), 'alpha');
    assert.equal(info.isLive, true); assert.equal(info.seconds, null);
  }
  for (const details of [{ ...ordinary, isLiveContent: undefined }, { ...ordinary, videoId: 'other' },
    { ...ordinary, lengthSeconds: true }, { ...ordinary, lengthSeconds: 'invalid' }, { ...ordinary, lengthSeconds: 0 }]) {
    assert.equal(parseWatchDuration(html(details), 'alpha'), null);
  }
  assert.equal(parseWatchDuration('"lengthSeconds":"7200","approxDurationMs":"7200000"', 'alpha'), null);
});

test('YT Lists live lookups retain live status and never forward DVR or unknown runtimes to Reader', async () => {
  for (const live of [true, false, undefined]) {
    const sent = [], durationCache = new Map(), durationLiveCache = new Map();
    const helpers = loadFeedHelpers(['parseWatchDuration', 'fetchDurationFromWatch', 'processDurationQueue', 'ensureDuration', 'applyCachedDuration', 'saveToReadwise'], {
      durationCache, durationLiveCache, durationPending: new Map(), durationQueue: [], durationActive: 0, DURATION_CONCURRENCY: 4,
      scheduleDurationCachePersist() {}, normalizeVideoUrl: value => value,
      sendRuntimeMessage: async message => { sent.push(message); return { response: { ok: false, code: 'missing_token' } }; },
      fetch: async () => ({ ok: true, text: async () => 'var ytInitialPlayerResponse = ' + JSON.stringify({ videoDetails: {
        videoId: 'alpha', isLiveContent: live, lengthSeconds: '7200'
      } }) + ';' }),
    });
    const seconds = await helpers.ensureDuration('alpha');
    const item = { videoId: 'alpha', link: 'https://www.youtube.com/watch?v=alpha', durationSeconds: seconds };
    helpers.applyCachedDuration(item); await helpers.saveToReadwise(item);
    assert.equal(item.isLive, live); assert.equal(sent[0].durationIsLive, live === true);
    assert.equal(sent[0].durationSeconds, live === false ? 7200 : undefined);
    await helpers.saveToReadwise({ ...item, isLive: undefined, durationSeconds: 7200 });
    assert.equal(sent[1].durationSeconds, undefined);
  }
});

test('YT Lists duration cache persists live evidence and treats legacy numeric entries as unverified', async () => {
  let persist, payload;
  const durationCache = new Map([['normal', 65], ['live', null], ['legacy', 7200]]), durationLiveCache = new Map([['normal', false], ['live', true]]);
  const { scheduleDurationCachePersist } = loadFeedHelpers(['scheduleDurationCachePersist'], {
    durationCache, durationLiveCache, durationPersistTimer: null, CACHE_PERSIST_DELAY: 1, DURATION_CACHE_KEY: 'duration',
    window: { setTimeout: fn => { persist = fn; return 1; } }, setStorage: (_key, value) => { payload = value; }
  });
  scheduleDurationCachePersist(); persist();
  assert.equal(payload.normal.isLive, false); assert.equal(payload.live.isLive, true); assert.equal(payload.legacy, 7200);
  const helpers = loadFeedHelpers(['loadDurationCacheFromStorage', 'applyCachedDuration'], {
    durationCache: new Map(), durationLiveCache: new Map(), DURATION_CACHE_KEY: 'duration', getStorage: async () => payload
  });
  await helpers.loadDurationCacheFromStorage();
  const ordinary = helpers.applyCachedDuration({ videoId: 'normal', durationSeconds: 7200 }), live = helpers.applyCachedDuration({ videoId: 'live', durationSeconds: 7200 });
  assert.equal(ordinary.durationSeconds, 65); assert.equal(ordinary.isLive, false);
  assert.equal(live.durationSeconds, null); assert.equal(live.isLive, true);
  assert.equal(helpers.applyCachedDuration({ videoId: 'legacy' }).isLive, undefined);
});

test('closing a channel panel detaches its outside click listener', () => {
  const source = fs.readFileSync(path.join(root, 'yt-lists-content.js'), 'utf8');
  const match = source.match(/function removePanel\([^]*?^}/m);
  const handler = () => {};
  let removed = 0;
  const context = {
    panelOutsideHandler: handler, PANEL_ID: 'panel',
    document: {
      removeEventListener(type, listener, capture) {
        assert.equal(type, 'click');
        assert.equal(listener, handler);
        assert.equal(capture, true);
        removed++;
      },
      getElementById() { return { remove() {} }; },
    },
  };
  vm.runInNewContext(`${match[0]}\nremovePanel(); removePanel();`, context);
  assert.equal(removed, 1);
  assert.equal(context.panelOutsideHandler, null);
});


test('Reader message rejects unrelated shorts without making network requests', async () => {
  const { onMessage, isPreferredVideoPageUrl } = loadBackgroundHelpers({
    fetch: () => assert.fail('Invalid video must not reach the network'),
  });
  assert.equal(isPreferredVideoPageUrl('https://evil.example/shorts/abc'), false);
  const response = await new Promise((resolve) => {
    onMessage({ type: 'save-to-reader', pageUrl: 'https://evil.example/shorts/abc' }, {}, resolve);
  });
  assert.equal(response.ok, false);
  assert.equal(response.code, 'invalid_url');
});

test('metadata requests enforce a deadline and disallow redirects', async () => {
  const { fetchHtml } = loadBackgroundHelpers({
    fetch: async (url, options) => {
      assert.ok(options.signal instanceof AbortSignal);
      assert.equal(options.redirect, 'error');
      return { ok: true, text: async () => '<html></html>' };
    },
  });
  assert.equal(await fetchHtml('https://www.youtube.com/watch?v=abc'), '<html></html>');
});
