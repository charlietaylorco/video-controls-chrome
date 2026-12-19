// Shared by the options page and every player frame. No DOM or storage access.
(() => {
  const numeric = {
    adjustmentStep: { initial: 0.1, min: 0.01, max: 16 },
    overlayIdleHideDelay: { initial: 2, max: 60 },
    hoverCenterWidthPercent: { initial: 20, max: 100 },
    hoverCenterSpeed: { initial: 1, max: 16 },
    hoverMiddleWidthPercent: { initial: 10, max: 100 },
    hoverMiddleSpeed: { initial: 1.5, max: 16 },
    hoverOuterWidthPercent: { initial: 10, max: 100 },
    hoverOuterSpeed: { initial: 2, max: 16 }
  };
  const toggles = {
    hoverPreviewEnabled: true, showHoverSlowZoneHint: false,
    showDownie: true, showReader: true, showRaindrop: true, showLuna: true
  };
  const keys = [...Object.keys(numeric), ...Object.keys(toggles), "hoverSpeed"];
  const round = value => Math.round(value * 100) / 100;
  const clampRate = value => Math.min(16, Math.max(0.01, round(value)));
  const normalize = (name, value) => {
    const { initial, min = 0, max } = numeric[name];
    if (typeof value === "string" && value.trim()) value = Number(value);
    return Number.isFinite(value) ? Math.min(max, Math.max(min, round(value))) : initial;
  };

  function settings(raw = {}) {
    const values = {};
    for (const name of Object.keys(numeric)) values[name] = normalize(name, raw[name]);
    for (const [name, initial] of Object.entries(toggles)) {
      values[name] = typeof raw[name] === "boolean" ? raw[name] : initial;
    }
    if (raw.hoverCenterSpeed === undefined && raw.hoverSpeed !== undefined) {
      values.hoverCenterSpeed = normalize("hoverCenterSpeed", raw.hoverSpeed);
      const legacyOnly = !Object.keys(numeric).some(name => name.startsWith("hover") && raw[name] !== undefined);
      if (legacyOnly && values.hoverCenterSpeed === 0) values.hoverMiddleSpeed = values.hoverOuterSpeed = 0;
    }
    return values;
  }

  // The centre spans both halves. Side widths consume the remaining space
  // from the inside out, even when a zero speed makes a band inactive.
  function bands(values) {
    const center = values.hoverCenterWidthPercent;
    const middle = Math.min(values.hoverMiddleWidthPercent, (100 - center) / 2);
    const outer = Math.min(values.hoverOuterWidthPercent, (100 - center) / 2 - middle);
    return {
      center: { width: center, speed: values.hoverCenterSpeed, edge: center / 2 },
      middle: { width: middle, speed: values.hoverMiddleSpeed, edge: center / 2 + middle },
      outer: { width: outer, speed: values.hoverOuterSpeed, edge: center / 2 + middle + outer }
    };
  }

  function rateAt(layout, xRatio) {
    const distance = Math.abs(100 * xRatio - 50);
    for (const band of [layout.center, layout.middle, layout.outer]) {
      if (band.width > 0 && distance <= band.edge) return band.speed || null;
    }
    return null;
  }

  function createController() {
    // A preview owns only the live rate it actually wrote. Read through to
    // native controls immediately, even before the async ratechange event.
    let preview = null;
    const current = video => {
      if (preview && preview.video.playbackRate !== preview.rate) preview = null;
      return preview?.video === video ? preview : null;
    };
    const base = video => current(video)?.original ?? video.playbackRate;
    function stop() {
      const previous = preview;
      preview = null;
      if (previous && previous.video.playbackRate === previous.rate) {
        previous.video.playbackRate = previous.original;
      }
    }
    function start(video, rate) {
      if (preview && video !== preview.video) stop();
      const original = base(video);
      if (original === rate) return stop();
      if (video.playbackRate === rate) return;
      try {
        video.playbackRate = rate;
        preview = { video, original, rate: video.playbackRate };
      } catch (error) {
        stop();
        if (error.name !== "NotSupportedError") throw error;
      }
    }
    function apply(video, value) {
      const rate = clampRate(value);
      try {
        video.playbackRate = rate;
        if (preview?.video === video) preview = null;
        video.defaultPlaybackRate = rate;
        return true;
      } catch (error) {
        if (error.name !== "NotSupportedError") throw error;
        return false;
      }
    }
    return { start, stop, base, apply, current };
  }

  const api = { keys, numeric, normalize, settings, bands, rateAt, createController };
  globalThis.MVSPlayback = api;
  if (typeof module !== "undefined") module.exports = api;
})();
