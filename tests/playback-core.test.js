const test = require('node:test');
const assert = require('node:assert/strict');
const { settings, bands, rateAt, createController } = require('../playback-core.js');

test('legacy disable, explicit band settings, invalid and cleared preferences', () => {
  const disabled = settings({ hoverSpeed: 0 });
  assert.deepEqual([disabled.hoverCenterSpeed, disabled.hoverMiddleSpeed, disabled.hoverOuterSpeed], [0, 0, 0]);
  assert.equal(settings({ hoverSpeed: 0, hoverMiddleSpeed: 1.75 }).hoverMiddleSpeed, 1.75);
  assert.equal(settings({ hoverSpeed: 2, hoverCenterSpeed: 1 }).hoverCenterSpeed, 1);
  assert.equal(settings({ hoverPreviewEnabled: false }).hoverPreviewEnabled, false);
  assert.equal(settings({ hoverPreviewEnabled: undefined }).hoverPreviewEnabled, true);
  assert.equal(settings({ adjustmentStep: '' }).adjustmentStep, .1);
  assert.equal(settings({ overlayIdleHideDelay: 500 }).overlayIdleHideDelay, 60);
  assert.equal(settings({ hoverCenterSpeed: null }).hoverCenterSpeed, 1);
});

test('symmetrical clipped zones preserve inactive widths, including a zero-width centre', () => {
  const layout = bands(settings({hoverCenterWidthPercent: 80, hoverMiddleWidthPercent: 25, hoverCenterSpeed: 0}));
  assert.equal(layout.middle.width, 10);
  assert.equal(layout.outer.width, 0);
  for (const x of [0, .05, .95, 1]) assert.equal(rateAt(layout, x), 1.5);
  for (const x of [.1, .5, .9]) assert.equal(rateAt(layout, x), null);
  assert.equal(rateAt(bands(settings({hoverCenterWidthPercent:0})), .5), 1.5);
  const normal = bands(settings());
  for (const [x, rate] of [[.1, null], [.2, 2], [.3, 1.5], [.4, 1], [.5, 1]]) {
    assert.equal(rateAt(normal, x), rate);
    assert.equal(rateAt(normal, 1 - x), rate);
  }
});

test('preview transfer and native changes restore only rates that are still ours', () => {
  const c = createController();
  const a = { playbackRate: 2.125, defaultPlaybackRate: 1 };
  const b = { playbackRate: 3 };
  c.start(a, 1);
  c.start(a, 1.5);
  assert.equal(c.base(a), 2.125);
  c.start(b, 2);
  assert.deepEqual(a, { playbackRate: 2.125, defaultPlaybackRate: 1 });
  b.playbackRate = 1.25;
  c.stop();
  assert.equal(b.playbackRate, 1.25);
});

test('a rejected band or adjustment cannot poison the saved rate or the next step', () => {
  let live = .125;
  const video = {
    get playbackRate() { return live; },
    set playbackRate(value) {
      if (value < .0625) throw new DOMException('Unsupported', 'NotSupportedError');
      live = value;
    }
  };
  const c = createController();
  c.start(video, 2);
  c.start(video, .01);
  assert.equal(live, .125);
  assert.equal(c.apply(video, .02), false);
  assert.equal(c.base(video), .125);
  c.apply(video, c.base(video) + .25);
  assert.equal(live, .38);
  assert.equal(video.defaultPlaybackRate, .38);
});
