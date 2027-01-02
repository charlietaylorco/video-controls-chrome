(() => {
  if (window.__minimalVideoSpeedInitialized) {
    return;
  }

  // In SVG and XML frames, createElement("div") can return a plain Element without HTML styles.
  const host = document.createElement("div");
  if (!(host instanceof HTMLElement)) {
    return;
  }

  window.__minimalVideoSpeedInitialized = true;

  const playback = MVSPlayback.createController();
  const rawSettings = {};
  let settings = MVSPlayback.settings();
  let bands = MVSPlayback.bands(settings);
  let activePageUrl = null;
  let activeMediaUrl = null;
  let activeLocation = null;
  let activeVideo = null;
  let activeTarget = null;
  let activeAnchor = null;
  let activeMetadataTarget = null;
  let activeMode = "player";
  let hoveredVideo = null;
  let hoveredTarget = null;
  let hoverPointerClientX = null;
  let hoverPointerClientY = null;
  let activePanel = false;
  let hideTimer = 0;
  let idleHideTimer = 0;
  let hintedVideo = null;
  const extensionApi =
    typeof chrome !== "undefined"
      ? chrome
      : typeof browser !== "undefined"
        ? browser
        : null;
  const runtimeApi = extensionApi?.runtime ?? null;
  const storageApi = extensionApi?.storage ?? null;
  const RATE_PRECISION = 2;
  const HOST_Z_INDEX = "1000";
  const isXDownloadPage = window.top === window && window.location.protocol === "https:" &&
    ["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"].includes(window.location.hostname);
  const isXBroadcastPage = () => isXDownloadPage && /^\/i\/broadcasts\/[A-Za-z0-9]{1,32}\/?$/.test(window.location.pathname);
  const pendingXDownloads = new WeakSet();

  const requestXVideoDetails = (video) => new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener("mvs-x-video-response", onResponse);
      video.removeAttribute("data-mvs-x-request");
    };
    const onResponse = (event) => {
      if (event.target !== video || typeof event.detail !== "string" || event.detail.length > 150000) return;
      try {
        const payload = JSON.parse(event.detail);
        if (payload.requestId !== requestId || !Array.isArray(payload.variants)) return;
        cleanup();
        resolve({ variants: payload.variants, metadata: payload.metadata });
      } catch {
        // Ignore malformed page messages; the bounded timeout still applies.
      }
    };
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("Reload this X tab, then try again"));
    }, 2000);
    video.addEventListener("mvs-x-video-response", onResponse);
    video.setAttribute("data-mvs-x-request", requestId);
    video.dispatchEvent(new CustomEvent("mvs-x-video-request", { bubbles: true }));
  });

  const xDownloadError = (code) => ({
    no_mp4: "No complete MP4 available. Play the video, then try again.",
    ambiguous_video: "Could not identify this video. Reload the X tab.",
    no_audio: "This rendition has no audio track; nothing downloaded.",
    no_video: "No video track found; nothing downloaded.",
    fragmented_mp4: "Only a streaming fragment was found; nothing downloaded.",
    encrypted_mp4: "This video is encrypted; nothing downloaded.",
    access_denied: "X denied access. Reload the post and check that the video still plays.",
    range_failed: "Could not verify the file. Reload the post and try again.",
    invalid_mp4: "X returned an incomplete or unsupported MP4; nothing downloaded.",
    changed_file: "The video file changed during the check. Try again.",
    metadata_too_large: "This video's MP4 metadata is too large to verify; nothing downloaded.",
    verification_timeout: "X took too long to respond while checking the video. Try again.",
    network_failed: "Could not read the video from X. Check your connection and try again.",
    save_failed: "The video passed the audio check, but the browser could not start saving it. Check Downloads.",
    invalid_sender: "Reload this X tab, then try again."
  }[code] || "Download failed. Reload the post and try again.");

  const roundRate = (value) => {
    const factor = 10 ** RATE_PRECISION;
    return Math.round(value * factor) / factor;
  };

  const formatRate = (value) => {
    const rounded = roundRate(value);
    return rounded.toFixed(RATE_PRECISION).replace(/\.?0+$/, "");
  };

  const isInvalidatedContextError = (error) =>
    String(error?.message || error).includes("Extension context invalidated");

  const isHandledBrowserDomException = (error) =>
    error instanceof DOMException ||
    String(error).includes("[object DOMException]");

  const shouldLogEventHandlerError = (error) =>
    !isInvalidatedContextError(error) && !isHandledBrowserDomException(error);

  const safeEventHandler = (handler) => (event) => {
    try {
      const result = handler(event);

      if (result && typeof result.catch === "function") {
        result.catch((error) => {
          if (shouldLogEventHandlerError(error)) {
            console.error(error);
          }
        });
      }
    } catch (error) {
      if (shouldLogEventHandlerError(error)) {
        console.error(error);
      }
    }
  };

  host.id = "minimal-video-speed-root";
  Object.assign(host.style, {
    position: "fixed",
    inset: "0",
    zIndex: HOST_Z_INDEX,
    pointerEvents: "none"
  });

  const getFullscreenElement = () =>
    document.fullscreenElement instanceof Element ? document.fullscreenElement : null;

  // Fullscreen only renders the fullscreen subtree, so the overlay has to live there.
  const ensureHostMountTarget = () => {
    const mountTarget = getFullscreenElement() || document.documentElement;

    if (!(mountTarget instanceof Element) || host.parentElement === mountTarget) {
      return;
    }

    mountTarget.appendChild(host);
  };

  ensureHostMountTarget();

  const shadowRoot = host.attachShadow({ mode: "open" });
  shadowRoot.innerHTML = `
    <style>
      :host {
        all: initial;
      }

      .panel {
        position: fixed;
        top: 0;
        left: 0;
        display: inline-flex;
        max-width: calc(100vw - 30px);
        flex-direction: column;
        align-items: flex-start;
        gap: 6px;
        padding: 6px;
        border: 1px solid rgba(255, 255, 255, 0.18);
        border-radius: 12px;
        background: rgba(12, 12, 12, 0.82);
        box-shadow:
          0 10px 26px rgba(0, 0, 0, 0.3),
          inset 0 1px 0 rgba(255, 255, 255, 0.08);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        color: #f5f1e8;
        font-family: ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
        letter-spacing: 0.02em;
        pointer-events: none;
        visibility: hidden;
        opacity: 0;
        transform: translate3d(0, -6px, 0);
        transition:
          opacity 180ms ease,
          transform 180ms ease,
          visibility 0s linear 180ms;
      }

      .panel[data-visible="true"] {
        pointer-events: auto;
        visibility: visible;
        opacity: 1;
        transform: translate3d(0, 0, 0);
        transition:
          opacity 180ms ease,
          transform 180ms ease,
          visibility 0s linear 0s;
      }

      .hover-zone-hint {
        position: fixed;
        left: 0;
        top: 0;
        box-sizing: border-box;
        pointer-events: none;
        border-radius: 14px;
        overflow: hidden;
        visibility: hidden;
        opacity: 0;
        transition:
          opacity 220ms ease,
          visibility 0s linear 220ms;
      }

      .hover-zone-hint[data-visible="true"] {
        visibility: visible;
        opacity: 1;
        transition:
          opacity 220ms ease,
          visibility 0s linear 0s;
      }

      .panel[data-mode="card"] {
        padding: 5px;
        border-radius: 11px;
      }

      .controls {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        max-width: 100%;
        flex-wrap: wrap;
      }

      .drag-handle {
        width: 24px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.05);
        color: rgba(245, 241, 232, 0.64);
        font-size: 10px;
        letter-spacing: -0.08em;
        cursor: grab;
        user-select: none;
        touch-action: none;
      }

      .drag-handle:hover {
        background: rgba(255, 255, 255, 0.12);
        color: rgba(245, 241, 232, 0.86);
        transform: none;
      }

      .drag-handle:active,
      .drag-handle[data-dragging="true"] {
        cursor: grabbing;
        background: rgba(255, 255, 255, 0.16);
        color: rgba(245, 241, 232, 0.94);
        transform: none;
      }

      .preview-speed {
        position: absolute;
        top: calc(100% + 4px);
        left: 0;
        padding: 4px 8px;
        border-radius: 6px;
        color: #d5ffe4;
        background: rgba(12, 12, 12, 0.88);
        font-size: 11px;
        white-space: nowrap;
        pointer-events: none;
      }

      .preview-speed:empty, .panel[data-mode="card"] .preview-speed { display: none; }

      .panel .controls button:focus-visible {
        outline: 2px solid #b9e9c7;
        outline-offset: 1px;
      }

      @media (prefers-reduced-motion: reduce) {
        .panel, .panel[data-visible], .hover-zone-hint[data-visible], .controls button {
          transition: none;
        }
        .controls .icon-button[data-status="loading"] { animation: none; }
      }

      .panel[data-mode="card"] .controls {
        gap: 5px;
      }

      .feedback {
        display: none;
        min-height: 18px;
        padding: 0 2px;
        font-size: 10px;
        line-height: 1.2;
        color: rgba(245, 241, 232, 0.72);
      }

      .feedback[data-visible="true"] {
        display: flex;
        align-items: center;
        gap: 8px;
      }

      .feedback[data-kind="success"] {
        color: #d5ffe4;
      }

      .feedback[data-kind="error"] {
        color: #ffd6d6;
      }

      .feedback[data-kind="pending"] {
        color: rgba(245, 241, 232, 0.82);
      }

      .feedback-link {
        color: inherit;
        text-decoration: underline;
        text-underline-offset: 2px;
      }

      .feedback-link:hover {
        opacity: 0.9;
      }

      .icon-button svg {
        width: 16px;
        height: 16px;
        fill: none;
        stroke: currentColor;
        stroke-linecap: round;
        stroke-linejoin: round;
        stroke-width: 1.8;
      }

      .icon-button[data-status="success"] {
        background: rgba(199, 255, 219, 0.2);
        color: #d5ffe4;
      }

      .icon-button[data-luna-saved="true"],
      .icon-button[data-raindrop-saved="true"],
      .icon-button[data-reader-saved="true"] {
        background: rgba(199, 255, 219, 0.18);
        color: #d5ffe4;
      }

      .icon-button[data-luna-saved="true"] svg,
      .icon-button[data-raindrop-saved="true"] svg,
      .icon-button[data-reader-saved="true"] svg {
        fill: rgba(213, 255, 228, 0.18);
      }
      .reader-slash-gap,.reader-slash,.luna-slash-gap,.luna-slash{display:none}
      .icon-button:is([data-reader-deleted="true"],[data-luna-deleted="true"]){color:#ff8585;background:rgba(255,80,80,.14)}
      [data-reader-deleted="true"] .reader-bookmark,[data-luna-deleted="true"] .luna-sparkle{fill:currentColor;stroke:currentColor}
      [data-reader-deleted="true"] .reader-slash-gap,[data-luna-deleted="true"] .luna-slash-gap{display:block;stroke:#181818;stroke-width:5;fill:none}
      [data-reader-deleted="true"] .reader-slash,[data-luna-deleted="true"] .luna-slash{display:block;stroke:currentColor;stroke-width:2;fill:none}

      .icon-button[data-downie-sent="true"] {
        background: rgba(199, 255, 219, 0.18);
        color: #d5ffe4;
      }

      .icon-button[data-status="error"] {
        background: rgba(255, 148, 148, 0.18);
        color: #ffd6d6;
      }

      .icon-button[data-status="loading"] {
        background: rgba(245, 241, 232, 0.14);
        color: #f5f1e8;
        animation: reader-pulse 850ms ease-in-out infinite;
      }

      .icon-button[data-active="true"] {
        background: #f5f1e8;
        color: #0f0f0f;
      }

      @keyframes reader-pulse {
        0%,
        100% {
          opacity: 0.72;
        }

        50% {
          opacity: 1;
        }
      }

      button {
        appearance: none;
        border: 0;
        margin: 0;
        padding: 0;
        width: 30px;
        height: 30px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.08);
        color: inherit;
        cursor: pointer;
        font: inherit;
        font-size: 12px;
        line-height: 1;
        transition:
          background-color 120ms ease,
          color 120ms ease,
          transform 120ms ease;
      }

      button:hover {
        background: rgba(255, 255, 255, 0.16);
        transform: translateY(-1px);
      }

      button:active {
        transform: translateY(0);
      }

      button:disabled,
      button:disabled:hover,
      button:disabled:active {
        opacity: 0.42;
        cursor: default;
        transform: none;
        background: rgba(255, 255, 255, 0.05);
      }

      .preset[data-active="true"] {
        background: #f5f1e8;
        color: #0f0f0f;
      }

      .preset {
        width: 40px;
        font-size: 12px;
        letter-spacing: 0;
        font-variant-numeric: tabular-nums;
      }

      .panel[data-mode="card"] .speed-control,
      .panel[data-mode="card"] [data-action="pip"],
      .panel[data-mode="card"] [data-action="download-x"] {
        display: none;
      }

      .panel[data-mode="card"] button {
        width: 28px;
        height: 28px;
      }

      .panel[data-mode="card"] .drag-handle {
        width: 24px;
      }

    </style>
    <div class="hover-zone-hint" data-visible="false" aria-hidden="true"></div>
    <div class="panel" data-visible="false" data-mode="player" aria-hidden="true">
      <div class="controls">
        <button class="drag-handle" type="button" aria-label="Drag controls" title="Drag controls">::</button>
        <button class="preset speed-control" data-rate="1" type="button">1x</button>
        <button class="preset speed-control" data-rate="2" type="button">2x</button>
        <button class="preset speed-control" data-rate="3" type="button">3x</button>
        <button class="adjust speed-control" data-action="decrease" type="button" aria-label="Decrease speed">-</button>
        <button class="adjust speed-control" data-action="increase" type="button" aria-label="Increase speed">+</button>
        <button class="icon-button" data-action="pip" type="button" aria-label="Enter picture-in-picture" title="Enter picture-in-picture">
          ${MVSOverlayIcons.svg("pip")}
        </button>
        <button class="icon-button" data-action="download-x" type="button" aria-label="Download highest-quality X video with audio" title="Download highest-quality X video with audio" hidden>
          ${MVSOverlayIcons.svg("download-x")}
        </button>
        <button class="icon-button" data-action="downie" type="button" aria-label="Open in Downie" title="Open in Downie">
          ${MVSOverlayIcons.svg("downie")}
        </button>
        <button class="icon-button" data-action="luna" type="button" aria-label="Summarise in Watchlater" title="Summarise in Watchlater" hidden>
          ${MVSOverlayIcons.svg("luna")}
        </button>
        <button class="icon-button" data-action="reader" type="button" aria-label="Save page to Reader" title="Save page to Reader">
          ${MVSOverlayIcons.svg("reader")}
        </button>
        <button class="icon-button" data-action="raindrop" type="button" aria-label="Save video to Raindrop" title="Save video to Raindrop" hidden>
          ${MVSOverlayIcons.svg("raindrop")}
        </button>
      </div>
      <span class="preview-speed"></span>
      <div class="feedback" aria-live="polite" data-visible="false">
        <span class="feedback-text"></span>
        <a class="feedback-link" href="" target="_blank" rel="noreferrer" hidden>Open</a>
      </div>
    </div>
  `;

  const panel = shadowRoot.querySelector(".panel");
  const hoverZoneHint = shadowRoot.querySelector(".hover-zone-hint");
  const presetButtons = Array.from(shadowRoot.querySelectorAll(".preset"));
  const previewSpeed = shadowRoot.querySelector(".preview-speed");
  const feedback = shadowRoot.querySelector(".feedback");
  const feedbackText = shadowRoot.querySelector(".feedback-text");
  const feedbackLink = shadowRoot.querySelector(".feedback-link");
  feedbackLink.addEventListener("click", event => {
    if (feedbackLink.getAttribute("href") !== "#luna") return;
    event.preventDefault();
    if (event.isTrusted) void sendRuntimeMessage({ type: "luna-open" });
  });
  const dragHandle = shadowRoot.querySelector(".drag-handle");
  const pipButton = shadowRoot.querySelector('[data-action="pip"]');
  const xDownloadButton = shadowRoot.querySelector('[data-action="download-x"]');
  const downieButton = shadowRoot.querySelector('[data-action="downie"]');
  const readerButton = shadowRoot.querySelector('[data-action="reader"]');
  const lunaButton = shadowRoot.querySelector('[data-action="luna"]');
  const raindropButton = shadowRoot.querySelector('[data-action="raindrop"]');
  const applyIconOrder = (value) => {
    const order = MVSOverlayIcons.order(value);
    const controls = shadowRoot.querySelector(".controls");
    order.forEach((action) => controls.appendChild(shadowRoot.querySelector(`[data-action="${action}"]`)));
  };
  let buttonStatusTimer = 0;
  let buttonStatusTarget = null;
  let feedbackTimer = 0;
  let feedbackTarget = null;
  let downieSentStateToken = 0;
  let readerSavedStateToken = 0;
  let raindropSavedStateToken = 0;
  const downieSentUrlCache = new Map();
  const readerSavedUrlCache = new Map();
  const readerDeletedUrlCache = new Map();
  let readerCardPreview = null;
  let lunaPreview = null, lunaItem = null, lunaDeletedUrl = null, lunaRequest = 0;
  let overlayDestination = "local";
  const webLibrary = "https://watchlater-library.charlie-36f.workers.dev/summaries.html";
  const previewActive = () => readerCardPreview?.isActive() || lunaPreview?.isActive();
  const raindropSavedUrlCache = new Map();
  let dragState = null;
  let overlayPositionX = null;
  let overlayPositionY = null;
  let activeCardBounds = null;
  const targetOverlayPositions = new WeakMap();
  const PANEL_MARGIN = 10;
  const VIEWPORT_MARGIN = 8;
  const MIN_MEDIA_WIDTH = 80;
  const MIN_MEDIA_HEIGHT = 45;

  const clearHideTimer = () => {
    if (hideTimer) {
      window.clearTimeout(hideTimer);
      hideTimer = 0;
    }
  };

  const clearIdleHideTimer = () => {
    if (idleHideTimer) {
      window.clearTimeout(idleHideTimer);
      idleHideTimer = 0;
    }
  };

  const getBaseRate = playback.base;
  // The queue estimate should ignore temporary hover speeds.
  if (window.MVSYouTubeSpeedKeys) window.MVSYouTubeSpeedKeys.baseRate = getBaseRate;
  const displayPreview = () => {
    const preview = activeVideo && playback.current(activeVideo);
    const label = preview ? `Preview ${formatRate(preview.rate)}×` : "";
    if (previewSpeed.textContent !== label) previewSpeed.textContent = label;
  };
  const stopPreview = () => {
    playback.stop();
    if (previewSpeed.firstChild) previewSpeed.textContent = "";
  };
  const startPreview = (video, rate) => {
    playback.start(video, rate);
    displayPreview();
  };

  const clearTransientButtonStatuses = () => {
    window.clearTimeout(buttonStatusTimer);
    buttonStatusTarget = null;

    for (const button of [pipButton, downieButton, readerButton, lunaButton, xDownloadButton, raindropButton]) {
      delete button.dataset.status;
    }
  };

  const hidePanel = () => {
    anchorObserver.disconnect();
    readerCardPreview?.close();
    lunaPreview?.close();
    setLunaItem(null);
    clearHideTimer();
    clearIdleHideTimer();
    hideHoverZoneHint();
    stopPreview();
    clearFeedback();
    clearTransientButtonStatuses();
    dragState = null;
    overlayPositionX = null;
    overlayPositionY = null;
    delete dragHandle.dataset.dragging;
    setDownieSentState(false);
    setReaderSavedState(false);
    panel.dataset.visible = "false";
    panel.setAttribute("aria-hidden", "true");
    activeVideo = null;
    activeLocation = activePageUrl = activeMediaUrl = null;
    activeTarget = null;
    activeAnchor = null;
    activeMetadataTarget = null;
    activeMode = "player";
    activeCardBounds = null;
  };

  const loadOverlayPositionForTarget = (target) => {
    if (!(target instanceof Element)) {
      overlayPositionX = null;
      overlayPositionY = null;
      return;
    }

    const savedPosition = targetOverlayPositions.get(target);
    overlayPositionX = Number.isFinite(savedPosition?.x) ? savedPosition.x : null;
    overlayPositionY = Number.isFinite(savedPosition?.y) ? savedPosition.y : null;
  };

  const getPanelBounds = () => {
    const panelRect = panel.getBoundingClientRect();
    return {
      width: panelRect.width || panel.offsetWidth || 0,
      height: panelRect.height || panel.offsetHeight || 0
    };
  };

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  const hideHoverZoneHint = () => {
    if (!hintedVideo) return;
    hintedVideo = null;
    hoverZoneHint.dataset.visible = "false";
    hoverZoneHint.setAttribute("aria-hidden", "true");
  };

  const updateHoverZoneHintPosition = () => {
    if (!hintedVideo) return;
    if (!hintedVideo.isConnected) {
      hideHoverZoneHint();
      return;
    }

    const rect = hintedVideo.getBoundingClientRect();

    if (
      !isRectVisible(rect) ||
      rect.width < MIN_MEDIA_WIDTH ||
      rect.height < MIN_MEDIA_HEIGHT
    ) {
      hideHoverZoneHint();
      return;
    }

    hoverZoneHint.style.left = `${rect.left}px`;
    hoverZoneHint.style.top = `${rect.top}px`;
    hoverZoneHint.style.width = `${Math.max(0, rect.right - rect.left)}px`;
    hoverZoneHint.style.height = `${Math.max(0, rect.bottom - rect.top)}px`;
    hoverZoneHint.style.background = buildHoverZoneHintGradient();
  };

  const showHoverZoneHint = (video) => {
    if (!(video instanceof HTMLVideoElement)) {
      hideHoverZoneHint();
      return;
    }

    hintedVideo = video;
    updateHoverZoneHintPosition();

    if (hintedVideo === video) {
      hoverZoneHint.dataset.visible = "true";
      hoverZoneHint.setAttribute("aria-hidden", "false");
    }
  };

  const refreshHoverZoneHint = () => {
    if (
      !settings.showHoverSlowZoneHint ||
      !hasActiveHoverPreviewBand() ||
      dragState ||
      panel.dataset.visible !== "true" ||
      !(hoveredVideo instanceof HTMLVideoElement)
    ) {
      hideHoverZoneHint();
      return;
    }

    showHoverZoneHint(hoveredVideo);
  };

  const getRelativePanelOffset = (anchorRect, panelWidth, panelHeight) => {
    const maxLeft = Math.max(0, anchorRect.width - panelWidth);
    const maxTop = Math.max(0, anchorRect.height - panelHeight);

    if (Number.isFinite(overlayPositionX) && Number.isFinite(overlayPositionY)) {
      return {
        left: clamp(overlayPositionX, 0, 1) * maxLeft,
        top: clamp(overlayPositionY, 0, 1) * maxTop
      };
    }

    return {
      left: Math.min(PANEL_MARGIN, maxLeft),
      top: Math.min(PANEL_MARGIN, maxTop)
    };
  };

  const positionPanelWithinAnchor = (anchorRect) => {
    const { width: panelWidth, height: panelHeight } = getPanelBounds();
    const { left: relativeLeft, top: relativeTop } = getRelativePanelOffset(anchorRect, panelWidth, panelHeight);
    const minLeft = Math.max(VIEWPORT_MARGIN, Math.min(anchorRect.left, window.innerWidth - panelWidth - VIEWPORT_MARGIN));
    const minTop = Math.max(VIEWPORT_MARGIN, Math.min(anchorRect.top, window.innerHeight - panelHeight - VIEWPORT_MARGIN));
    const maxLeft = Math.max(minLeft, Math.min(anchorRect.right - panelWidth, window.innerWidth - panelWidth - VIEWPORT_MARGIN));
    const maxTop = Math.max(minTop, Math.min(anchorRect.bottom - panelHeight, window.innerHeight - panelHeight - VIEWPORT_MARGIN));

    panel.style.left = `${clamp(anchorRect.left + relativeLeft, minLeft, maxLeft)}px`;
    panel.style.top = `${clamp(anchorRect.top + relativeTop, minTop, maxTop)}px`;
  };

  const syncPanelPosition = () => {
    if (!activeTarget) return;
    ensureHostMountTarget();
    updateHoverZoneHintPosition();

    const anchor = activeAnchor || activeTarget || activeVideo;

    if (!anchor || !anchor.isConnected) {
      hidePanel();
      return;
    }

    const rect = anchor.getBoundingClientRect();

    if (rect.width < 40 || rect.height < 40 || !isRectVisible(rect)) {
      hidePanel();
      return;
    }

    positionPanelWithinAnchor(rect);
    if (activeVideo && !activePanel && Number.isFinite(hoverPointerClientX)) {
      if (!isPointInsideRect(activeVideo.getBoundingClientRect(), hoverPointerClientX, hoverPointerClientY)) {
        stopPreview();
        scheduleHide();
      }
    }
  };

  const anchorObserver = new ResizeObserver(syncPanelPosition);

  const updateUi = (video) => {
    if (!video) {
      return;
    }

    displayPreview();
    const currentRate = getBaseRate(video);
    const activePresetRate = currentRate >= 3 ? 3 : currentRate >= 2 ? 2 : 1;

    presetButtons.forEach((button) => {
      const presetRate = Number(button.dataset.rate);
      const isActive = presetRate === activePresetRate;
      const formattedCurrentRate = formatRate(currentRate);
      const label = isActive
        ? (formattedCurrentRate.includes(".") ? formattedCurrentRate : `${formattedCurrentRate}x`)
        : `${formatRate(presetRate)}x`;
      button.dataset.active = String(isActive);
      button.textContent = label;
      button.setAttribute(
        "aria-label",
        isActive
          ? `Current speed ${formatRate(currentRate)}x`
          : `Set speed to ${formatRate(presetRate)}x`
      );
    });

    const isActivePictureInPicture = document.pictureInPictureElement === video;
    pipButton.dataset.active = String(isActivePictureInPicture);
    const pipLabel = isActivePictureInPicture
      ? "Exit picture-in-picture"
      : "Enter picture-in-picture";
    pipButton.title = pipLabel;
    pipButton.setAttribute("aria-label", pipLabel);
  };

  const updateControlsAvailability = (video) => {
    const isInteractive = Boolean(video);

    for (const button of [...presetButtons, ...shadowRoot.querySelectorAll(".adjust")]) {
      button.disabled = !isInteractive;
    }

    pipButton.disabled = !canTogglePictureInPicture(video);
    xDownloadButton.disabled = !video || pendingXDownloads.has(video);
  };

  const updatePictureInPictureVisibility = () => {
    const isAvailable =
      typeof document.pictureInPictureEnabled === "boolean" &&
      typeof document.exitPictureInPicture === "function" &&
      (document.pictureInPictureEnabled || document.pictureInPictureElement instanceof HTMLVideoElement);

    pipButton.hidden = !isAvailable;
  };

  const updateIntegrationVisibility = (pageUrl = getAssociatedPageUrl(getCurrentContextSource())) => {
    xDownloadButton.hidden = !isXDownloadPage || !activeVideo || activeMode === "card";
    downieButton.hidden = !settings.showDownie;
    raindropButton.hidden = !settings.showRaindrop || !isYouTubeReaderSaveUrl(pageUrl);
    readerButton.hidden = !settings.showReader || !isYouTubeReaderSaveUrl(pageUrl);
    const summaryTarget = summaryEmbed || (window === window.top && youtubePage && isYouTubeReaderSaveUrl(pageUrl));
    lunaButton.hidden = !settings.showLuna || !summaryTarget;
    refreshLunaItem(pageUrl);
  };

  const setDownieSentState = (sent) => {
    downieButton.dataset.downieSent = String(Boolean(sent));
    const label = sent ? "Sent to Downie" : "Open in Downie";
    downieButton.title = label;
    downieButton.setAttribute("aria-label", label);
  };

  const refreshDownieSentState = (pageUrl) => {
    if (!settings.showDownie || panel.dataset.visible !== "true") {
      return;
    }

    const source = getCurrentContextSource();
    if (pageUrl === undefined) pageUrl = getAssociatedPageUrl(source);
    const directVideoUrl = getDirectVideoUrl(activeVideo);
    const cacheKey = normalizeYouTubeStateUrl(pageUrl || directVideoUrl);
    const token = ++downieSentStateToken;

    if (!cacheKey) {
      setDownieSentState(false);
      return;
    }

    if (downieSentUrlCache.has(cacheKey)) {
      setDownieSentState(downieSentUrlCache.get(cacheKey));
      return;
    }

    setDownieSentState(false);

    sendRuntimeMessage({
      type: "get-downie-sent-state",
      videoUrl: directVideoUrl,
      pageUrl
    }).then(({ response, error }) => {
      if (
        token !== downieSentStateToken || error || !response?.ok ||
        getCurrentContextSource() !== source || getAssociatedPageUrl(source) !== pageUrl ||
        getDirectVideoUrl(activeVideo) !== directVideoUrl
      ) {
        return;
      }

      const sent = Boolean(response?.sent);
      downieSentUrlCache.set(cacheKey, sent);

      if (response?.url && response.url !== cacheKey) {
        downieSentUrlCache.set(normalizeYouTubeStateUrl(response.url), sent);
      }

      setDownieSentState(sent);
    });
  };

  const readerStateKey = value => globalThis.MVSReaderCore?.canonical(value) || normalizeYouTubeStateUrl(value);
  const setReaderSavedState = (saved, deleted = false) => {
    readerButton.dataset.readerSaved = String(Boolean(saved) && !deleted);
    readerButton.dataset.readerDeleted = String(Boolean(deleted));
    const label = deleted ? "Deleted from Reader by this extension. Click to save again" : saved ? "Saved in Reader" : "Save page to Reader";
    readerButton.title = label;
    readerButton.setAttribute("aria-label", label);
    readerCardPreview?.update();
  };

  const refreshReaderSavedState = (pageUrl) => {
    if (!settings.showReader || panel.dataset.visible !== "true") {
      return;
    }

    const source = getCurrentContextSource();
    if (pageUrl === undefined) pageUrl = getAssociatedPageUrl(source);
    const cacheKey = readerStateKey(pageUrl);
    const token = ++readerSavedStateToken;

    if (!isYouTubeReaderSaveUrl(pageUrl)) {
      setReaderSavedState(false);
      return;
    }

    if (readerSavedUrlCache.has(cacheKey)) {
      setReaderSavedState(readerSavedUrlCache.get(cacheKey), readerDeletedUrlCache.get(cacheKey));
      return;
    }

    setReaderSavedState(false);

    sendRuntimeMessage({
      type: "get-reader-save-state",
      pageUrl
    }).then(({ response, error }) => {
      if (
        token !== readerSavedStateToken ||
        error ||
        !response?.ok ||
        getCurrentContextSource() !== source || readerStateKey(getAssociatedPageUrl(source)) !== cacheKey
      ) {
        return;
      }

      const saved = Boolean(response?.saved);
      const deleted = Boolean(response?.deleted);
      readerSavedUrlCache.set(cacheKey, saved);
      readerDeletedUrlCache.set(cacheKey, deleted);

      if (response?.url && response.url !== pageUrl) {
        readerSavedUrlCache.set(readerStateKey(response.url), saved);
        readerDeletedUrlCache.set(readerStateKey(response.url), deleted);
      }

      setReaderSavedState(saved, deleted);
    });
  };

  const setRaindropSavedState = (saved) => {
    raindropButton.dataset.raindropSaved = String(Boolean(saved));
    const label = saved ? "Saved in Raindrop" : "Save video to Raindrop";
    raindropButton.title = label;
    raindropButton.setAttribute("aria-label", label);
  };

  const refreshRaindropSavedState = (pageUrl) => {
    if (!settings.showRaindrop || panel.dataset.visible !== "true") {
      return;
    }

    const source = getCurrentContextSource();
    if (pageUrl === undefined) pageUrl = getAssociatedPageUrl(source);
    const cacheKey = normalizeYouTubeStateUrl(pageUrl);
    const token = ++raindropSavedStateToken;

    if (!isYouTubeReaderSaveUrl(pageUrl)) {
      setRaindropSavedState(false);
      return;
    }

    if (raindropSavedUrlCache.has(cacheKey)) {
      setRaindropSavedState(raindropSavedUrlCache.get(cacheKey));
      return;
    }

    setRaindropSavedState(false);

    sendRuntimeMessage({
      type: "get-raindrop-save-state",
      pageUrl
    }).then(({ response, error }) => {
      if (
        token !== raindropSavedStateToken || error || !response?.ok ||
        getCurrentContextSource() !== source || normalizeYouTubeStateUrl(getAssociatedPageUrl(source)) !== cacheKey
      ) {
        return;
      }

      const saved = Boolean(response?.saved);
      raindropSavedUrlCache.set(cacheKey, saved);

      if (response?.url && response.url !== pageUrl) {
        raindropSavedUrlCache.set(normalizeYouTubeStateUrl(response.url), saved);
      }

      setRaindropSavedState(saved);
    });
  };

  const refreshVisiblePanelMode = () => {
    if (panel.dataset.visible !== "true") {
      return;
    }

    panel.dataset.mode = resolvePanelMode(activeMode);
    syncPanelPosition();
  };

  const resolvePanelMode = (mode) => {
    if (mode !== "card") {
      return "player";
    }

    return (youtubePage && settings.showLuna) || settings.showDownie || settings.showReader || settings.showRaindrop ? "card" : "player";
  };

  const getCurrentContextSource = () => activeMetadataTarget || activeTarget || activeVideo;

  const getActiveCardBounds = () => {
    if (activeMode !== "card") {
      return null;
    }

    for (const element of [activeTarget, activeAnchor]) {
      if (!(element instanceof Element) || !element.isConnected) {
        continue;
      }

      const rect = element.getBoundingClientRect();

      if (isRectVisible(rect)) {
        return rect;
      }
    }

    return activeCardBounds;
  };

  const isPointerInsideActiveCard = (clientX, clientY) => {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return false;
    }

    const bounds = getActiveCardBounds();
    return Boolean(bounds && isPointInsideRect(bounds, clientX, clientY));
  };

  const showPanelForContext = ({ video, target, anchor, metadataTarget, mode }) => {
    if (!target) {
      return;
    }

    clearHideTimer();
    const mediaUrl = getDirectVideoUrl(video);
    const sameTarget = activeTarget === target && activeAnchor === anchor && activeVideo === video &&
      activeMetadataTarget === metadataTarget && activeMode === mode && activeMediaUrl === mediaUrl &&
      activeLocation === location.href && panel.dataset.visible === "true";
    // Cards can be recycled in place. For a steady player, avoid walking its
    // ancestors for metadata on every pixel. Actions always resolve afresh.
    const pageUrl = sameTarget && mode === "player" ? activePageUrl : getAssociatedPageUrl(metadataTarget || target);
    if (sameTarget && activePageUrl === pageUrl) {
      const pipDisabled = !canTogglePictureInPicture(video);
      if (pipButton.disabled !== pipDisabled) pipButton.disabled = pipDisabled;
      if (!hintedVideo && settings.showHoverSlowZoneHint) refreshHoverZoneHint();
      return;
    }

    if (activePageUrl !== pageUrl || activeMediaUrl !== mediaUrl) {
      clearFeedback();
      clearTransientButtonStatuses();
    }
    activeLocation = location.href;
    activePageUrl = pageUrl;
    activeMediaUrl = mediaUrl;
    hideHoverZoneHint();
    loadOverlayPositionForTarget(target);
    activeVideo = video;
    activeTarget = target;
    activeAnchor = anchor || target || video;
    anchorObserver.disconnect();
    anchorObserver.observe(activeAnchor);
    anchorObserver.observe(panel);
    activeMetadataTarget = metadataTarget || target || video;
    activeMode = mode === "card" ? "card" : "player";
    activeCardBounds = activeMode === "card" ? target.getBoundingClientRect() : null;
    panel.dataset.mode = resolvePanelMode(activeMode);
    updateControlsAvailability(video);
    updateIntegrationVisibility(pageUrl);
    updatePendingSaves(pageUrl);

    if (video) {
      updateUi(video);
    } else {
      presetButtons.forEach((button) => {
        const presetRate = Number(button.dataset.rate);
        button.dataset.active = "false";
        button.textContent = `${formatRate(presetRate)}x`;
        button.setAttribute("aria-label", `Set speed to ${formatRate(presetRate)}x`);
      });
      pipButton.dataset.active = "false";
      pipButton.title = "Enter picture-in-picture";
      pipButton.setAttribute("aria-label", "Enter picture-in-picture");
    }

    syncPanelPosition();
    if (!activeTarget) return;
    panel.dataset.visible = "true";
    panel.setAttribute("aria-hidden", "false");
    refreshDownieSentState(pageUrl);
    refreshReaderSavedState(pageUrl);
    refreshRaindropSavedState(pageUrl);
    refreshHoverZoneHint();
  };

  const updateDragPosition = (clientX, clientY) => {
    if (!dragState) {
      return;
    }

    const anchor = activeAnchor || activeTarget || activeVideo;

    if (!anchor || !anchor.isConnected) {
      hidePanel();
      return;
    }

    const anchorRect = anchor.getBoundingClientRect();
    const { width: panelWidth, height: panelHeight } = getPanelBounds();
    const maxLeft = Math.max(0, anchorRect.width - panelWidth);
    const maxTop = Math.max(0, anchorRect.height - panelHeight);
    const relativeLeft = clamp(clientX - dragState.pointerOffsetX - anchorRect.left, 0, maxLeft);
    const relativeTop = clamp(clientY - dragState.pointerOffsetY - anchorRect.top, 0, maxTop);

    overlayPositionX = maxLeft > 0 ? relativeLeft / maxLeft : 0;
    overlayPositionY = maxTop > 0 ? relativeTop / maxTop : 0;
    if (activeTarget instanceof Element) {
      targetOverlayPositions.set(activeTarget, {
        x: overlayPositionX,
        y: overlayPositionY
      });
    }
    positionPanelWithinAnchor(anchorRect);
  };

  const stopDragging = () => {
    if (!dragState) {
      return;
    }

    dragState = null;
    delete dragHandle.dataset.dragging;
    activePanel = panel.matches(":hover");

    if (!activePanel) {
      scheduleHide();
      scheduleIdleHide();
    }
  };

  const scheduleHide = () => {
    if (!activeTarget || hideTimer) return;
    clearIdleHideTimer();
    hideTimer = window.setTimeout(() => {
      hideTimer = 0;
      if (activePanel || shadowRoot.activeElement || previewActive()) {
        return;
      }

      if (
        activeTarget?.matches?.(":hover") ||
        activeAnchor?.matches?.(":hover") ||
        activeVideo?.matches?.(":hover") ||
        isPointerInsideActiveCard(hoverPointerClientX, hoverPointerClientY)
      ) {
        return;
      }

      hidePanel();
    }, 80);
  };

  const hidePanelForIdle = () => {
    clearIdleHideTimer();
    if (shadowRoot.activeElement || previewActive()) return;

    if (panel.dataset.visible !== "true") {
      return;
    }

    clearFeedback();
    panel.dataset.visible = "false";
    panel.setAttribute("aria-hidden", "true");
    hideHoverZoneHint();
  };

  const scheduleIdleHide = () => {
    clearIdleHideTimer();

    const delayMs = settings.overlayIdleHideDelay * 1000;

    if (
      delayMs <= 0 ||
      activePanel ||
      shadowRoot.activeElement ||
      previewActive() ||
      dragState ||
      panel.dataset.visible !== "true" ||
      !(hoveredTarget || hoveredVideo)
    ) {
      return;
    }

    idleHideTimer = window.setTimeout(() => {
      if (activePanel || shadowRoot.activeElement || dragState || previewActive()) {
        return;
      }

      hidePanelForIdle();
    }, delayMs);
  };

  const applyRate = (video, nextRate) => {
    if (!video) {
      return;
    }

    const applied = playback.apply(video, nextRate);
    if (video === activeVideo) {
      updateUi(video);
      if (!applied && panel.dataset.visible === "true") showFeedback("error", "Speed unavailable in this player");
    }
  };

  window.MVSYouTubeSpeedKeys?.setStepHandler((video, step) => {
    applyRate(video, getBaseRate(video) + step);
  });

  const isPointInsideRect = (rect, clientX, clientY) =>
    clientX >= rect.left &&
    clientX <= rect.right &&
    clientY >= rect.top &&
    clientY <= rect.bottom;

  const hasActiveHoverPreviewBand = () => settings.hoverPreviewEnabled &&
    Object.values(bands).some(band => band.width > 0 && band.speed > 0);

  const formatGradientStop = (value) => `${Math.min(100, Math.max(0, value)).toFixed(4)}%`;

  const buildHoverZoneHintGradient = () => {
    const centerLeft = 50 - bands.center.edge;
    const centerRight = 50 + bands.center.edge;
    const middleLeft = 50 - bands.middle.edge;
    const middleRight = 50 + bands.middle.edge;
    const outerLeft = 50 - bands.outer.edge;
    const outerRight = 50 + bands.outer.edge;
    const transparent = "rgba(255, 255, 255, 0)";
    const outerColor =
      settings.hoverOuterSpeed > 0 && bands.outer.width > 0
        ? "rgba(255, 255, 255, 0.035)"
        : transparent;
    const middleColor =
      settings.hoverMiddleSpeed > 0 && bands.middle.width > 0
        ? "rgba(255, 255, 255, 0.055)"
        : transparent;
    const centerColor =
      settings.hoverCenterSpeed > 0 && bands.center.width > 0
        ? "rgba(255, 255, 255, 0.075)"
        : transparent;

    return `linear-gradient(
      90deg,
      ${transparent} 0%,
      ${transparent} ${formatGradientStop(outerLeft)},
      ${outerColor} ${formatGradientStop(outerLeft)},
      ${outerColor} ${formatGradientStop(middleLeft)},
      ${middleColor} ${formatGradientStop(middleLeft)},
      ${middleColor} ${formatGradientStop(centerLeft)},
      ${centerColor} ${formatGradientStop(centerLeft)},
      ${centerColor} ${formatGradientStop(centerRight)},
      ${middleColor} ${formatGradientStop(centerRight)},
      ${middleColor} ${formatGradientStop(middleRight)},
      ${outerColor} ${formatGradientStop(middleRight)},
      ${outerColor} ${formatGradientStop(outerRight)},
      ${transparent} ${formatGradientStop(outerRight)},
      ${transparent} 100%
    )`;
  };

  const getHoverPreviewRateAtPoint = (video, clientX, clientY) => {
    if (!settings.hoverPreviewEnabled || !(video instanceof HTMLVideoElement)) {
      return null;
    }

    const rect = video.getBoundingClientRect();

    if (
      !isRectVisible(rect) ||
      rect.width < MIN_MEDIA_WIDTH ||
      rect.height < MIN_MEDIA_HEIGHT
    ) {
      return null;
    }

    if (!isPointInsideRect(rect, clientX, clientY)) {
      return null;
    }

    return MVSPlayback.rateAt(bands, (clientX - rect.left) / rect.width);
  };

  const CARD_CONTAINER_SELECTORS = [
    "ytd-rich-grid-media",
    "ytd-rich-item-renderer",
    "ytd-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-playlist-video-renderer",
    "ytd-reel-item-renderer",
    "yt-lockup-view-model",
    "yt-lockup-view-model-wiz",
    ".yt-lockup-view-model",
    ".yt-lockup-view-model-wiz",
    "ytm-video-with-context-renderer",
    "ytm-rich-item-renderer"
  ].join(",");
  const THUMBNAIL_TARGET_SELECTORS = [
    "a#thumbnail",
    "ytd-thumbnail",
    "yt-thumbnail-view-model",
    ".ytLockupViewModelContentImage",
    ".ytThumbnailViewModelHost",
    ".ytThumbnailViewModelImage",
    ".yt-thumbnail-view-model__image",
    ".yt-lockup-view-model__content-image",
    ".yt-lockup-view-model-wiz__content-image",
    "yt-image",
    "a[href*='/watch?']",
    "a[href*='/shorts/']",
    "a[href*='/live/']",
    "a[href*='youtu.be/']"
  ].join(",");
  const MEDIA_ANCHOR_SELECTORS = [
    "video",
    "img",
    "picture img",
    "canvas",
    "a#thumbnail",
    "ytd-thumbnail",
    "yt-thumbnail-view-model",
    ".ytLockupViewModelContentImage",
    ".ytThumbnailViewModelHost",
    ".ytThumbnailViewModelImage",
    ".yt-thumbnail-view-model__image",
    ".yt-lockup-view-model__content-image",
    ".yt-lockup-view-model-wiz__content-image",
    '[class*="thumbnail"]',
    '[class*="Thumbnail"]',
    '[data-testid*="thumbnail"]'
  ].join(",");
  const VIDEO_URL_PATTERN = /(youtu\.be\/|\/watch(?:\?|$)|\/video\/|\/videos\/|\/shorts\/|\/live\/)/i;
  const CHANNEL_URL_PATTERN = /\/(@|channel\/|c\/|user\/)/i;
  const METADATA_CONTAINER_SELECTORS = [
    CARD_CONTAINER_SELECTORS,
    "article",
    "li",
    '[role="article"]',
    '[class*="card"]',
    '[class*="Card"]',
    '[class*="item"]',
    '[class*="Item"]',
    '[class*="video"]',
    '[class*="Video"]'
  ].join(",");

  const getAncestorElements = (node) => {
    const ancestors = [];
    let current = node instanceof Element ? node : null;

    while (current) {
      ancestors.push(current);

      if (current.parentElement) {
        current = current.parentElement;
        continue;
      }

      const root = current.getRootNode?.();
      current = root instanceof ShadowRoot ? root.host : null;
    }

    return ancestors;
  };

  const youtubePage = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(location.hostname);
  const youtubeTimeline = ".ytp-progress-bar-container,.ytp-progress-bar,.ytPlayerProgressBarHost";
  // The hosted library plays YouTube through a separate player origin. It
  // owns the account's save actions. Keep the extension's playback tools,
  // without previewing or saving to the unrelated local profile on hover.
  const frameOrigins = location.ancestorOrigins;
  const hostedPlayer = frameOrigins?.length === 2 &&
    frameOrigins[0] === "https://watchlater-player.charlie-36f.workers.dev" &&
    frameOrigins[1] === "https://watchlater-library.charlie-36f.workers.dev";
  const summaryEmbed = !hostedPlayer && window !== window.top && /^https?:\/\//.test(frameOrigins?.[frameOrigins.length - 1]) &&
    MVSReaderCore.youtubeEmbed(location.href);
  const opensSummarySidebar = () => Boolean(summaryEmbed) || location.pathname === "/watch";
  const getSummaryUrl = source => summaryEmbed || MVSReaderCore.canonical(getAssociatedPageUrl(source));
  const cardsEnabled = youtubePage || ["dailymotion.com", "www.dailymotion.com"].includes(location.hostname);

  const isRectVisible = (rect) =>
    rect.width > 0 &&
    rect.height > 0 &&
    rect.right > 0 &&
    rect.bottom > 0 &&
    rect.left < window.innerWidth &&
    rect.top < window.innerHeight;

  const getRectArea = (rect) => rect.width * rect.height;
  const getDistanceToRect = (rect, clientX, clientY) => {
    const dx = clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
    const dy = clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
    return Math.hypot(dx, dy);
  };

  const pickClosestVideo = (videos, clientX, clientY) => {
    let best = null, smallest = Infinity;
    for (const video of videos) {
      if (!video.isConnected) continue;
      const rect = video.getBoundingClientRect();
      const area = getRectArea(rect);
      if (area > 0 && area < smallest && isPointInsideRect(rect, clientX, clientY)) {
        best = video;
        smallest = area;
      }
    }
    return best;
  };

  const collectMediaAnchors = (source) => {
    if (!(source instanceof Element)) {
      return [];
    }

    const candidates = [];

    if (source instanceof HTMLVideoElement || source.matches?.(MEDIA_ANCHOR_SELECTORS)) {
      candidates.push(source);
    }

    for (const node of source.querySelectorAll(MEDIA_ANCHOR_SELECTORS)) {
      candidates.push(node);
    }

    for (const node of source.shadowRoot?.querySelectorAll?.(MEDIA_ANCHOR_SELECTORS) || []) {
      candidates.push(node);
    }

    return Array.from(new Set(candidates));
  };

  const getMediaAnchorPriority = (candidate) => {
    if (!(candidate instanceof Element)) {
      return 0;
    }

    if (candidate instanceof HTMLVideoElement) {
      return 60;
    }

    if (candidate instanceof HTMLAnchorElement && VIDEO_URL_PATTERN.test(candidate.href || "")) {
      return 50;
    }

    if (
      candidate.matches?.(
        [
          "a#thumbnail",
          "ytd-thumbnail",
          "yt-thumbnail-view-model",
          ".ytLockupViewModelContentImage",
          ".ytThumbnailViewModelHost",
          ".ytThumbnailViewModelImage",
          ".yt-thumbnail-view-model__image",
          ".yt-lockup-view-model__content-image",
          ".yt-lockup-view-model-wiz__content-image"
        ].join(",")
      )
    ) {
      return 40;
    }

    if (candidate.matches?.("yt-touch-feedback-shape,[class*='TouchFeedback']")) {
      return -20;
    }

    return 0;
  };

  const getAssociatedAnchor = (source) => {
    if (!(source instanceof Element)) {
      return null;
    }

    const anchors = [];

    if (source instanceof HTMLAnchorElement && source.href) {
      anchors.push(source);
    }

    for (const anchor of source.querySelectorAll("a[href]")) {
      anchors.push(anchor);
    }

    let bestAnchor = null;
    let bestScore = -Infinity;

    for (const anchor of anchors) {
      const absoluteUrl = resolveUrl(anchor.href);

      if (
        !absoluteUrl ||
        absoluteUrl.startsWith("javascript:") ||
        absoluteUrl.startsWith("mailto:") ||
        absoluteUrl.startsWith("tel:")
      ) {
        continue;
      }

      let score = 0;

      if (VIDEO_URL_PATTERN.test(absoluteUrl)) {
        score += 120;
      }

      if (CHANNEL_URL_PATTERN.test(absoluteUrl)) {
        score -= 60;
      }

      if (anchor.querySelector(MEDIA_ANCHOR_SELECTORS)) {
        score += 24;
      }

      const signalText = cleanText(
        anchor.getAttribute("title") ||
        anchor.getAttribute("aria-label") ||
        anchor.textContent
      );

      if (signalText) {
        score += 10;
      }

      const selectorSignal = `${anchor.id} ${anchor.className}`.toLowerCase();

      if (/(thumbnail|video-title|title)/.test(selectorSignal)) {
        score += 16;
      }

      if (score > bestScore) {
        bestScore = score;
        bestAnchor = anchor;
      }
    }

    return bestAnchor;
  };

  const getBestMediaAnchorForSource = (source, directVideo) => {
    if (!(source instanceof Element)) {
      return null;
    }

    const candidates = collectMediaAnchors(source)
      .filter((candidate) => candidate instanceof Element && source.contains(candidate))
      .map((candidate) => ({ candidate, rect: candidate.getBoundingClientRect() }))
      .filter(({ rect }) => isRectVisible(rect) && rect.width >= MIN_MEDIA_WIDTH && rect.height >= MIN_MEDIA_HEIGHT)
      .sort((a, b) => {
        const aIsVideo = a.candidate instanceof HTMLVideoElement;
        const bIsVideo = b.candidate instanceof HTMLVideoElement;

        if (aIsVideo !== bIsVideo) {
          return aIsVideo ? -1 : 1;
        }

        const priorityDiff = getMediaAnchorPriority(b.candidate) - getMediaAnchorPriority(a.candidate);

        if (priorityDiff !== 0) {
          return priorityDiff;
        }

        const areaDiff = getRectArea(b.rect) - getRectArea(a.rect);

        if (Math.abs(areaDiff) > 1) {
          return areaDiff;
        }

        return a.rect.top - b.rect.top;
      });

    if (
      directVideo instanceof HTMLVideoElement &&
      source.contains(directVideo) &&
      directVideo.isConnected
    ) {
      return directVideo;
    }

    return candidates[0]?.candidate || null;
  };

  const getVisibleMediaEntries = (source) =>
    collectMediaAnchors(source)
      .filter((candidate) => candidate instanceof Element && source.contains(candidate))
      .map((candidate) => ({ candidate, rect: candidate.getBoundingClientRect() }))
      .filter(({ rect }) => isRectVisible(rect) && rect.width >= MIN_MEDIA_WIDTH && rect.height >= MIN_MEDIA_HEIGHT);

  const getVideoLinkCount = (source) => {
    if (!(source instanceof Element)) {
      return 0;
    }

    let count = 0;

    for (const anchor of source.querySelectorAll("a[href]")) {
      const absoluteUrl = resolveUrl(anchor.href);

      if (absoluteUrl && VIDEO_URL_PATTERN.test(absoluteUrl)) {
        count += 1;
      }
    }

    return count;
  };

  const getMetadataContainerForSource = (source) => {
    if (!(source instanceof Element)) {
      return null;
    }

    const directCardContainer = getVideoCardContainer(source);

    if (directCardContainer) {
      return directCardContainer;
    }

    const sourceArea = getRectArea(source.getBoundingClientRect());
    const viewportArea = window.innerWidth * window.innerHeight;

    for (const ancestor of getAncestorElements(source).slice(1, 10)) {
      if (
        ancestor === document.body ||
        ancestor === document.documentElement ||
        ancestor === host
      ) {
        continue;
      }

      if (!ancestor.matches?.(METADATA_CONTAINER_SELECTORS)) {
        continue;
      }

      const rect = ancestor.getBoundingClientRect();
      const area = getRectArea(rect);

      if (
        !isRectVisible(rect) ||
        area < sourceArea * 1.05 ||
        area > viewportArea * 0.45
      ) {
        continue;
      }

      return ancestor;
    }

    return null;
  };

  const getCardContextFromSource = (source, directVideo, clientX, clientY, options = {}) => {
    if (!(source instanceof Element)) {
      return null;
    }

    const sourceRect = source.getBoundingClientRect();
    const viewportArea = window.innerWidth * window.innerHeight;

    if (
      !isPointInsideRect(sourceRect, clientX, clientY) ||
      !isRectVisible(sourceRect) ||
      sourceRect.width < MIN_MEDIA_WIDTH ||
      sourceRect.height < MIN_MEDIA_HEIGHT ||
      getRectArea(sourceRect) > viewportArea * 0.6
    ) {
      return null;
    }

    const anchor = getBestMediaAnchorForSource(source, directVideo);

    if (!(anchor instanceof Element)) {
      return null;
    }

    const anchorRect = anchor.getBoundingClientRect();

    if (
      !isRectVisible(anchorRect) ||
      anchorRect.width < MIN_MEDIA_WIDTH ||
      anchorRect.height < MIN_MEDIA_HEIGHT
    ) {
      return null;
    }

    const sourceArea = getRectArea(sourceRect);
    const anchorArea = getRectArea(anchorRect);
    const areaRatio = sourceArea / anchorArea;
    const metadataTarget = options.metadataTarget || getMetadataContainerForSource(source) || source;
    const metadataRect = metadataTarget.getBoundingClientRect();
    const metadataAreaRatio = getRectArea(metadataRect) / anchorArea;
    const isMediaOnlySource = source === anchor || areaRatio <= 1.05;
    const strictAreaRatio = options.strictAreaRatio ?? true;
    const priorityScore = options.priorityScore ?? 0;

    if (
      metadataAreaRatio <= 1.05 ||
      metadataAreaRatio > 8.5 ||
      (strictAreaRatio && areaRatio > 4.2 && metadataTarget === source)
    ) {
      return null;
    }

    const associatedAnchor = getAssociatedAnchor(metadataTarget) || getAssociatedAnchor(source);
    const associatedUrl = resolveUrl(associatedAnchor?.href);
    const hasVideoLikeLink = Boolean(associatedUrl && VIDEO_URL_PATTERN.test(associatedUrl));
    const previewVideo = directVideo instanceof HTMLVideoElement && source.contains(directVideo) ? directVideo : null;
    const maxLargeMediaCount = options.maxLargeMediaCount ?? (previewVideo ? 4 : 2);
    const maxVideoLinkCount = options.maxVideoLinkCount ?? (previewVideo ? 6 : 4);
    const mediaEntries = getVisibleMediaEntries(metadataTarget);
    const largeMediaCount = mediaEntries.filter(({ rect }) => getRectArea(rect) >= anchorArea * 0.33).length;
    const videoLinkCount = getVideoLinkCount(metadataTarget);
    const distanceToAnchor = getDistanceToRect(anchorRect, clientX, clientY);

    if (!previewVideo && !hasVideoLikeLink) {
      return null;
    }

    if (largeMediaCount > maxLargeMediaCount || videoLinkCount > maxVideoLinkCount) {
      return null;
    }

    if (isMediaOnlySource && metadataTarget === source && !previewVideo) {
      return null;
    }

    return {
      video: previewVideo,
      target: metadataTarget,
      anchor,
      metadataTarget,
      mode: "card",
      score:
        priorityScore +
        (previewVideo ? 160 : 0) +
        (hasVideoLikeLink ? 120 : 0) -
        metadataAreaRatio * 24 -
        largeMediaCount * 24 -
        videoLinkCount * 18 -
        (metadataTarget !== source ? 18 : 0) -
        distanceToAnchor * 0.12
    };
  };

  const getDirectYouTubeCardContext = (clientX, clientY, candidates) => {
    return Array.from(candidates)
      .map((target) => {
        const targetRect = target.getBoundingClientRect();

        if (
          !isPointInsideRect(targetRect, clientX, clientY) ||
          !isRectVisible(targetRect) ||
          targetRect.width < MIN_MEDIA_WIDTH ||
          targetRect.height < MIN_MEDIA_HEIGHT
        ) {
          return null;
        }

        const videoAnchor = getAssociatedAnchor(target);
        const videoUrl = resolveUrl(videoAnchor?.href);

        if (!videoUrl || !VIDEO_URL_PATTERN.test(videoUrl)) {
          return null;
        }

        const anchor =
          [
            ".ytLockupViewModelContentImage",
            ".yt-lockup-view-model__content-image",
            ".yt-lockup-view-model-wiz__content-image",
            "a#thumbnail",
            "yt-thumbnail-view-model",
            ".ytThumbnailViewModelHost",
            ".ytThumbnailViewModelImage"
          ]
            .map((selector) => target.querySelector(selector))
            .find((candidate) => {
              if (!(candidate instanceof Element)) {
                return false;
              }

              const rect = candidate.getBoundingClientRect();
              return (
                isRectVisible(rect) &&
                rect.width >= MIN_MEDIA_WIDTH &&
                rect.height >= MIN_MEDIA_HEIGHT
              );
            }) ||
          getBestMediaAnchorForSource(target, null) ||
          videoAnchor ||
          target;

        return {
          video: null,
          target,
          anchor,
          metadataTarget: target,
          mode: "card",
          score: 10000 - getDistanceToRect(targetRect, clientX, clientY) * 0.12 - getRectArea(targetRect) * 0.0001
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)[0] || null;
  };

  // A live collection handles dynamic players without observing every page
  // mutation. Hit-test the pointer stack first, including open shadow trees.
  const pageVideos = document.getElementsByTagName("video");
  const getHoverContext = (event, path) => {
    const { clientX, clientY } = event;
    if (!cardsEnabled && !pageVideos.length && !path.some(node => node.shadowRoot || node instanceof HTMLVideoElement)) return null;

    const nodes = new Set([...path, ...document.elementsFromPoint(clientX, clientY)]);
    const hits = new Set();
    for (const node of nodes) {
      if (node instanceof HTMLVideoElement) hits.add(node);
      if (node.shadowRoot && node !== host) {
        for (const video of node.shadowRoot.querySelectorAll("video")) hits.add(video);
      }
    }
    // Players under custom controls can have pointer-events:none.
    const video = pickClosestVideo(hits, clientX, clientY) || pickClosestVideo(pageVideos, clientX, clientY);
    const player = video && { video, target: video, anchor: video, metadataTarget: video, mode: "player" };
    if (!cardsEnabled || video?.closest("#movie_player")) return player;

    const cardSourceCandidates = new Set();
    const youtubeCardCandidates = new Map();
    const containers = [];
    const videoLinks = VIDEO_PAGE_SELECTORS.join(",");
    for (const node of nodes) {
      if (!(node instanceof Element) || node === document.body || node === document.documentElement || node === host) continue;
      cardSourceCandidates.add(node);
      if (!youtubePage) continue;
      if (node.matches(CARD_CONTAINER_SELECTORS)) {
        containers.push(node);
        youtubeCardCandidates.set(node, 3);
      } else if (node.matches(THUMBNAIL_TARGET_SELECTORS)) youtubeCardCandidates.set(node, 2);
      else if (node.matches(videoLinks)) youtubeCardCandidates.set(node, 1);
    }
    if (containers.length) {
      const direct = getDirectYouTubeCardContext(clientX, clientY, containers);
      if (direct) return direct;
    }

    const youtubeCardContext = Array.from(youtubeCardCandidates.entries())
      .map(([source, priority]) =>
        getCardContextFromSource(source, video, event.clientX, event.clientY, {
          metadataTarget: getVideoCardContainer(source) || getMetadataContainerForSource(source) || source,
          strictAreaRatio: false,
          maxLargeMediaCount: 6,
          maxVideoLinkCount: 8,
          priorityScore: priority * 100
        })
      )
      .filter(Boolean)
      .sort((a, b) => {
        if (b.score !== a.score) {
          return b.score - a.score;
        }

        const aRect = a.target.getBoundingClientRect();
        const bRect = b.target.getBoundingClientRect();
        return getRectArea(aRect) - getRectArea(bRect);
      })[0];

    if (youtubeCardContext) {
      return youtubeCardContext;
    }

    const genericCardContext = Array.from(cardSourceCandidates)
      .map((source) => getCardContextFromSource(source, video, event.clientX, event.clientY))
      .filter(Boolean)
      .sort((a, b) => {
        if (b.score !== a.score) {
          return b.score - a.score;
        }

        const aRect = a.target.getBoundingClientRect();
        const bRect = b.target.getBoundingClientRect();
        return getRectArea(aRect) - getRectArea(bRect);
      })[0];

    return genericCardContext || player;
  };

  const isCurrentPageVideoUrl = () => youtubePage &&
    (location.pathname === "/watch" || /^\/(shorts|live|embed)\//.test(location.pathname));

  const isYouTubeChannelPage = () => youtubePage &&
    /^(\/@[^/]+|\/channel\/[^/]+|\/c\/[^/]+|\/user\/[^/]+)(\/.*)?$/.test(location.pathname);

  const isYouTubeVideoUrl = (value) => {
    if (!value) {
      return false;
    }

    try {
      const url = new URL(value, window.location.href);
      const isYoutubeHost = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname);
      return isYoutubeHost && (
        (url.pathname === "/watch" && Boolean(url.searchParams.get("v"))) ||
        /^\/(shorts|live|embed)\/[^/]+/.test(url.pathname)
      );
    } catch {
      return false;
    }
  };

  const isYouTubeReaderSaveUrl = (value) => {
    if (hostedPlayer || !value) {
      return false;
    }

    try {
      const url = new URL(value, window.location.href);
      const isYoutubeHost = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname);
      return isYoutubeHost && (
        (url.pathname === "/watch" && Boolean(url.searchParams.get("v"))) ||
        /^\/(shorts|live|embed)\/[^/]+/.test(url.pathname)
      );
    } catch {
      return false;
    }
  };

  const normalizeYouTubeStateUrl = (value) => {
    if (!value) {
      return null;
    }

    try {
      const url = new URL(value, window.location.href);
      const isYoutubeHost = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname);

      if (!isYoutubeHost) {
        return url.toString();
      }

      if (["/watch"].includes(url.pathname)) {
        const videoId = url.searchParams.get("v");

        if (videoId) {
          return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
        }
      }

      if (/^\/embed\/[^/]+/.test(url.pathname)) {
        const videoId = url.pathname.split("/")[2];

        if (videoId) {
          return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
        }
      }

      return url.toString();
    } catch {
      return value;
    }
  };

  const getMessageTimeout = (message) => {
    if (message?.type === "luna-overlay-web" || message?.type === "luna-overlay-both") return message.saveOnly ? 18000 : 150000;
    if (message?.type === "download-x-video") {
      return 30000;
    }
    if (message?.type === "save-to-reader") {
      // Up to two metadata requests and a save, each with a 15s deadline.
      return 50000;
    }
    if (message?.type === "save-to-raindrop") {
      return 20000;
    }

    if (message?.type === "open-in-downie") {
      return 5000;
    }

    return 2000;
  };

  const sendRuntimeMessage = (message) =>
    new Promise((resolve) => {
      if (!runtimeApi?.sendMessage) {
        resolve({
          response: null,
          error: "runtime_unavailable"
        });
        return;
      }

      let settled = false;
      const finish = (payload) => {
        if (settled) {
          return;
        }

        settled = true;
        resolve(payload);
      };

      const timeoutId = window.setTimeout(() => {
        finish({
          response: null,
          error: "timeout"
        });
      }, getMessageTimeout(message));

      try {
        runtimeApi.sendMessage(message, response => {
          window.clearTimeout(timeoutId);
          finish({ response, error: runtimeApi.lastError?.message || null });
        });
      } catch {
        window.clearTimeout(timeoutId);
        finish({ response: null, error: "runtime_unavailable" });
      }
    });

  const setButtonStatus = (button, status) => {
    window.clearTimeout(buttonStatusTimer);
    buttonStatusTarget = getCurrentContextSource();
    button.dataset.status = status;
    buttonStatusTimer = window.setTimeout(() => {
      delete button.dataset.status;
      buttonStatusTarget = null;
    }, 1400);
  };

  const setButtonLoading = (button) => {
    window.clearTimeout(buttonStatusTimer);
    buttonStatusTarget = getCurrentContextSource();
    button.dataset.status = "loading";
  };

  const clearButtonStatus = (button) => {
    window.clearTimeout(buttonStatusTimer);
    buttonStatusTarget = null;
    delete button.dataset.status;
  };

  const showFeedback = (kind, message, linkUrl = null, linkLabel = "Open") => {
    window.clearTimeout(feedbackTimer);
    feedbackTarget = getCurrentContextSource();
    feedbackText.textContent = message;
    feedback.dataset.kind = kind;
    feedback.dataset.visible = "true";

    if (linkUrl) {
      feedbackLink.href = linkUrl;
      feedbackLink.textContent = linkLabel;
      feedbackLink.hidden = false;
    } else {
      feedbackLink.hidden = true;
      feedbackLink.removeAttribute("href");
    }

    feedbackTimer = window.setTimeout(() => {
      clearFeedback();
    }, linkUrl ? 4000 : 1800);
  };

  const clearFeedback = () => {
    window.clearTimeout(feedbackTimer);
    feedbackTarget = null;
    feedback.dataset.visible = "false";
    feedbackText.textContent = "";
    feedbackLink.hidden = true;
    feedbackLink.removeAttribute("href");
    delete feedback.dataset.kind;
  };

  const showPendingFeedback = (message) => {
    window.clearTimeout(feedbackTimer);
    feedbackTarget = getCurrentContextSource();
    feedbackText.textContent = message;
    feedback.dataset.kind = "pending";
    feedback.dataset.visible = "true";
    feedbackLink.hidden = true;
    feedbackLink.removeAttribute("href");
  };

  const getDownieFeedback = (response, error) => {
    if (response?.ok && !error) {
      if (response.stateWarning) return { kind: "error", message: "Sent to Downie. Local status unavailable." };
      return { kind: "success", message: "Sent to Downie" };
    }

    if (error === "runtime_unavailable") {
      return { kind: "error", message: "Extension API unavailable" };
    }

    return { kind: "error", message: "Downie failed" };
  };

  const getReaderFeedback = (response, error) => {
    if (response?.ok && !error) {
      if (response.stateWarning) return {
        kind: "error", message: "Saved to Reader. Local status unavailable.",
        linkUrl: response.url
      };
      if (response.alreadyExists) {
        return {
          kind: "success",
          message: "Already in Reader",
          linkUrl: response.url
        };
      }

      return {
        kind: "success",
        message: "Saved to Reader",
        linkUrl: response.url
      };
    }

    if (error === "timeout" || response?.code === "network_error") {
      return { kind: "error", message: "Save unconfirmed. Check Reader before retrying." };
    }
    if (response?.code === "missing_token") {
      return { kind: "error", message: "Add Reader token in settings" };
    }

    if (error === "runtime_unavailable") {
      return { kind: "error", message: "Extension API unavailable" };
    }

    if (response?.code === "invalid_url") {
      return { kind: "error", message: "Page URL unavailable" };
    }

    if (response?.status === 401) {
      return { kind: "error", message: "Reader token rejected" };
    }

    return { kind: "error", message: "Reader save failed" };
  };

  const getDirectVideoUrl = (video) => {
    // Downie resolves Broadcasts from their page URL, including the stream and
    // its title. Blob/playlist URLs alone lose that page context.
    if (!video || isXBroadcastPage()) {
      return null;
    }

    const candidate = video.currentSrc || video.src || "";
    return /^https?:\/\//i.test(candidate) ? candidate : null;
  };

  const canTogglePictureInPicture = (video) =>
    video instanceof HTMLVideoElement &&
    typeof document.pictureInPictureEnabled === "boolean" &&
    typeof document.exitPictureInPicture === "function" &&
    typeof video.requestPictureInPicture === "function" &&
    (document.pictureInPictureEnabled || document.pictureInPictureElement === video) &&
    !video.disablePictureInPicture;

  const getPictureInPictureFailureMessage = (error) => {
    switch (error?.name) {
      case "NotAllowedError":
        return "Picture-in-picture was blocked";
      case "NotSupportedError":
        return "Picture-in-picture isn't available here";
      case "InvalidStateError":
        return "Video isn't ready for picture-in-picture";
      default:
        return "Picture-in-picture failed";
    }
  };

  const togglePictureInPicture = async (video) => {
    if (!canTogglePictureInPicture(video)) {
      return {
        ok: false,
        kind: "error",
        message: "Picture-in-picture isn't available here"
      };
    }

    try {
      if (document.pictureInPictureElement === video) {
        await document.exitPictureInPicture();
        return {
          ok: true,
          kind: "success",
          message: "Picture-in-picture off"
        };
      }

      await video.requestPictureInPicture();
      return {
        ok: true,
        kind: "success",
        message: "Picture-in-picture on"
      };
    } catch (error) {
      return {
        ok: false,
        kind: "error",
        message: getPictureInPictureFailureMessage(error)
      };
    }
  };

  const VIDEO_PAGE_SELECTORS = [
    'a#thumbnail[href*="/watch?"]',
    'a#video-title-link[href*="/watch?"]',
    'a#video-title[href*="/watch?"]',
    'a.ytLockupMetadataViewModelTitle[href*="/watch?"]',
    'a.ytLockupViewModelContentImage[href*="/watch?"]',
    'a.yt-lockup-metadata-view-model__title[href*="/watch?"]',
    'a.yt-lockup-metadata-view-model-wiz__title[href*="/watch?"]',
    'a.yt-lockup-view-model__content-image[href*="/watch?"]',
    'a.yt-lockup-view-model-wiz__content-image[href*="/watch?"]',
    'a.ytThumbnailViewModelHost[href*="/watch?"]',
    'a[href*="/watch?"]',
    'a[href*="/shorts/"]',
    'a[href*="/live/"]',
    'a[href*="youtu.be/"]'
  ];

  const resolveUrl = (value) => {
    if (!value) {
      return null;
    }

    try {
      return new URL(value, window.location.href).toString();
    } catch {
      return null;
    }
  };

  const getVideoCardContainer = (source) => {
    if (!(source instanceof Element)) {
      return null;
    }

    for (const ancestor of getAncestorElements(source)) {
      if (ancestor.matches?.(CARD_CONTAINER_SELECTORS)) {
        return ancestor;
      }
    }

    return null;
  };

  const getAssociatedPageUrl = (source) => {
    if (!(source instanceof Element)) {
      return null;
    }

    if (isXBroadcastPage()) {
      return window.location.href;
    }

    const container = getVideoCardContainer(source);

    if (container) {
      for (const selector of VIDEO_PAGE_SELECTORS) {
        const anchor = container.querySelector(selector);

        if (anchor instanceof HTMLAnchorElement && anchor.href) {
          const absoluteUrl = resolveUrl(anchor.href);

          if (absoluteUrl) {
            return absoluteUrl;
          }
        }
      }

      const containerAnchor = getAssociatedAnchor(container);

      if (containerAnchor instanceof HTMLAnchorElement) {
        const absoluteUrl = resolveUrl(containerAnchor.href);

        if (absoluteUrl) {
          return absoluteUrl;
        }
      }
    }

    if (isCurrentPageVideoUrl()) {
      return window.location.href;
    }

    for (let node = source; node && node !== document.body; node = node.parentElement) {
      if (node instanceof HTMLAnchorElement && node.href) {
        const absoluteUrl = resolveUrl(node.href);

        if (absoluteUrl) {
          return absoluteUrl;
        }
      }

      for (const selector of VIDEO_PAGE_SELECTORS) {
        const anchor = node.querySelector?.(`:scope ${selector}`);

        if (anchor instanceof HTMLAnchorElement && anchor.href) {
          const absoluteUrl = resolveUrl(anchor.href);

          if (absoluteUrl) {
            return absoluteUrl;
          }
        }
      }

      const associatedAnchor = getAssociatedAnchor(node);

      if (associatedAnchor instanceof HTMLAnchorElement) {
        const absoluteUrl = resolveUrl(associatedAnchor.href);

        if (absoluteUrl) {
          return absoluteUrl;
        }
      }
    }

    const fallbackAnchor = source.closest("a[href]");
    return fallbackAnchor instanceof HTMLAnchorElement ? resolveUrl(fallbackAnchor.href) : null;
  };

  const cleanText = (value) => {
    if (!value) {
      return null;
    }

    const normalized = value.replace(/\s+/g, " ").trim();
    return normalized || null;
  };

  const YOUTUBE_UI_TEXT = new Set([
    "share link",
    "share",
    "save",
    "clip",
    "download",
    "open app",
    "watch later",
    "more actions",
    "show more",
    "show less",
    "play all",
    "queue",
    "menu"
  ]);

  const cleanTitle = (value) => {
    const normalized = cleanText(value);

    if (!normalized) {
      return null;
    }

    const lower = normalized.toLowerCase();

    if (YOUTUBE_UI_TEXT.has(lower)) {
      return null;
    }

    return normalized;
  };

  const extractTitleFromLabel = (value) => {
    const normalized = cleanTitle(value);

    if (!normalized) {
      return null;
    }

    const byMatch = normalized.match(/^(.+?)\s+by\s+.+$/i);

    if (byMatch?.[1]) {
      return cleanTitle(byMatch[1]);
    }

    return normalized;
  };

  const cleanAuthor = (value) => {
    const normalized = cleanText(value);

    if (!normalized) {
      return null;
    }

    const withoutSuffix = normalized.replace(/\s+-\s+YouTube$/i, "").trim();
    return withoutSuffix.startsWith("@") ? withoutSuffix.slice(1).trim() || null : withoutSuffix;
  };

  const extractAuthorFromLabel = (value) => {
    const normalized = cleanText(value);

    if (!normalized) {
      return null;
    }

    const byMatch = normalized.match(/\bby\s+(.+?)(?:\s+\d[\d.,]*\s+(?:views?|watching)|\s+\d+\s+\w+\s+ago|$)/i);

    if (byMatch?.[1]) {
      return cleanAuthor(byMatch[1]);
    }

    return null;
  };

  const pickTextFromSelectors = (root, selectors, cleaner = cleanText) => {
    if (!root) {
      return null;
    }

    for (const selector of selectors) {
      for (const node of root.querySelectorAll(selector)) {
        const value =
          cleaner(node?.getAttribute?.("title")) ||
          cleaner(node?.getAttribute?.("content")) ||
          cleaner(node?.textContent) ||
          cleaner(node?.getAttribute?.("aria-label"));

        if (value) {
          return value;
        }
      }
    }

    return null;
  };

  const getAssociatedTitle = (source) => {
    if (!(source instanceof Element)) {
      return null;
    }

    if (summaryEmbed) return pickTextFromSelectors(document, [".ytp-title-link", "meta[property='og:title']"], cleanTitle);
    const container = getVideoCardContainer(source);

    if (container) {
      const primaryTitle = pickTextFromSelectors(container, [
        "#video-title",
        "#video-title-link",
        ".ytLockupMetadataViewModelTitle",
        ".yt-lockup-metadata-view-model__title",
        ".yt-lockup-metadata-view-model-wiz__title",
        "a[href*='/watch?'][title]",
        "a#thumbnail[title]",
        "h3 a[href*='/watch?']",
        "h3",
        "h2"
      ], cleanTitle);

      if (primaryTitle) {
        return primaryTitle;
      }

      const labelTitle = pickTextFromSelectors(container, [
        "a[href*='/watch?'][aria-label]",
        "a#thumbnail[aria-label]",
        "a[aria-label*=' by ']"
      ], extractTitleFromLabel);

      if (labelTitle) {
        return labelTitle;
      }

      const containerTitle = pickTextFromSelectors(container, [
        "meta[property='og:title']",
        "a[title]",
        "img[alt]",
      ], cleanTitle);

      if (containerTitle) {
        return containerTitle;
      }
    }

    if (isCurrentPageVideoUrl()) {
      return pickTextFromSelectors(document, [
        "ytd-watch-metadata h1 yt-formatted-string",
        "h1.ytd-watch-metadata yt-formatted-string",
        "h1.title yt-formatted-string",
        "meta[property='og:title']"
      ], cleanTitle);
    }

    return pickTextFromSelectors(source, [
      "#video-title",
      "#video-title-link",
      ".ytLockupMetadataViewModelTitle",
      ".yt-lockup-metadata-view-model__title",
      ".yt-lockup-metadata-view-model-wiz__title",
      "a[href*='/watch?'][title]",
      "a[href*='/watch?'][aria-label]",
      "a[title]",
      "img[alt]",
      "h3",
      "h2"
    ], (value) => extractTitleFromLabel(value) || cleanTitle(value));
  };

  const getAssociatedAuthor = (source) => {
    if (!(source instanceof Element)) {
      return null;
    }

    if (summaryEmbed) return pickTextFromSelectors(document, [".ytp-title-channel-name", ".ytp-title-channel-logo"], cleanAuthor);
    if (isYouTubeChannelPage()) {
      const pageAuthor = pickTextFromSelectors(
        document,
        [
          "#channel-name yt-formatted-string",
          "ytd-channel-name#channel-name yt-formatted-string",
          "#page-header #channel-name yt-formatted-string",
          "yt-page-header-view-model #channel-name",
          "meta[property='og:title']"
        ],
        cleanAuthor
      );

      if (pageAuthor) {
        return pageAuthor;
      }
    }

    const container = getVideoCardContainer(source);

    if (container) {
      const directAuthor = pickTextFromSelectors(
        container,
        [
          "ytd-video-meta-block ytd-channel-name a",
          "ytd-video-meta-block #channel-name a",
          "ytd-video-meta-block #byline-container a",
          "ytd-video-meta-block #byline a",
          "ytd-video-meta-block #avatar-link",
          "ytd-channel-name a",
          "#channel-name a",
          "#byline-container a",
          "#byline a",
          "#avatar-link",
          "#avatar-container a",
          "ytd-avatar a",
          "#channel-name #text",
          "#byline-container #text",
          "#byline #text",
          "yt-formatted-string#byline",
          "yt-formatted-string.ytd-channel-name",
          "#text.ytd-channel-name",
          "a[href^='/@']",
          "a[href^='/channel/']",
          "a[href^='/c/']",
          "a[href^='/user/']"
        ],
        cleanAuthor
      );

      if (directAuthor) {
        return directAuthor;
      }

      return pickTextFromSelectors(
        container,
        [
          "#video-title",
          "#video-title-link",
          "a[href*='/watch?'][aria-label]",
          "a#thumbnail[aria-label]"
        ],
        extractAuthorFromLabel
      );
    }

    if (isCurrentPageVideoUrl()) {
      return pickTextFromSelectors(
        document,
        [
          "#channel-name a",
          "ytd-watch-metadata ytd-channel-name a",
          "ytd-watch-metadata #owner a",
          "link[itemprop='name']"
        ],
        cleanAuthor
      );
    }

    return pickTextFromSelectors(
      source,
      [
        "[class*='channel']",
        "[class*='Channel']",
        "[class*='author']",
        "[class*='Author']",
        "[class*='byline']",
        "[class*='Byline']",
        "[data-testid*='channel']",
        "[data-testid*='author']",
        "a[rel='author']"
      ],
      cleanAuthor
    );
  };

  const pendingReader = new Set();
  const pendingRaindrop = new Set();
  const updatePendingSaves = pageUrl => {
    readerButton.disabled = pendingReader.has(readerStateKey(pageUrl));
    raindropButton.disabled = pendingRaindrop.has(normalizeYouTubeStateUrl(pageUrl));
  };
  const saveOnce = async (pending, key, message) => {
    pending.add(key);
    updatePendingSaves(message.pageUrl);
    try {
      return await sendRuntimeMessage(message);
    } finally {
      pending.delete(key);
      updatePendingSaves(activePageUrl);
    }
  };

  shadowRoot.addEventListener("click", safeEventHandler(async (event) => {
    const button = event.target.closest("button");

    if (!button) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (!activeTarget) {
      return;
    }

    const { action, rate } = button.dataset;

    if (action === "decrease") {
      if (!activeVideo) {
        return;
      }

      applyRate(activeVideo, getBaseRate(activeVideo) - settings.adjustmentStep);
      return;
    }

    if (action === "increase") {
      if (!activeVideo) {
        return;
      }

      applyRate(activeVideo, getBaseRate(activeVideo) + settings.adjustmentStep);
      return;
    }

    if (action === "download-x") {
      // The page can send bridge responses but cannot initiate a download by
      // dispatching a synthetic click into our open shadow root.
      if (!event.isTrusted || !isXDownloadPage || !activeVideo || pendingXDownloads.has(activeVideo)) return;
      const video = activeVideo;
      const videoSrc = video.currentSrc;
      const poster = video.poster;
      const isSameVideo = () => video.isConnected && video.currentSrc === videoSrc && video.poster === poster;
      pendingXDownloads.add(video);
      setButtonLoading(button);
      showPendingFeedback("Checking highest quality and audio...");
      try {
        const { variants, metadata } = await requestXVideoDetails(video);
        if (!isSameVideo()) throw new Error("Video changed. Try again on the current video.");
        const { response, error } = await sendRuntimeMessage({ type: "download-x-video", variants, metadata });
        if (error || !response?.ok) throw new Error(xDownloadError(response?.code));
        if (activeVideo === video && isSameVideo()) {
          setButtonStatus(button, "success");
          showFeedback("success", `Download started: ${response.width}×${response.height} with audio`);
        }
      } catch (error) {
        if (activeVideo === video) {
          setButtonStatus(button, "error");
          showFeedback("error", isInvalidatedContextError(error) ? "Reload this X tab, then try again." : error.message);
          window.clearTimeout(feedbackTimer);
          feedbackTimer = window.setTimeout(clearFeedback, 6000);
        }
      } finally {
        pendingXDownloads.delete(video);
        updateControlsAvailability(activeVideo);
      }
      return;
    }

    if (action === "downie") {
      const source = getCurrentContextSource();
      const pageUrl = getAssociatedPageUrl(source);
      const directVideoUrl = getDirectVideoUrl(activeVideo);
      const { response, error } = await sendRuntimeMessage({
        type: "open-in-downie",
        videoUrl: directVideoUrl,
        pageUrl
      });

      if (getCurrentContextSource() === source && getAssociatedPageUrl(source) === pageUrl &&
          getDirectVideoUrl(activeVideo) === directVideoUrl) {
        setButtonStatus(button, response?.ok && !error ? "success" : "error");
        if (response?.ok && !error) {
          if (pageUrl) {
            downieSentUrlCache.set(normalizeYouTubeStateUrl(pageUrl), true);
          }

          if (directVideoUrl) {
            downieSentUrlCache.set(normalizeYouTubeStateUrl(directVideoUrl), true);
          }

          if (response.url) {
            downieSentUrlCache.set(normalizeYouTubeStateUrl(response.url), true);
          }

          setDownieSentState(true);
        }
        const feedbackState = getDownieFeedback(response, error);
        showFeedback(feedbackState.kind, feedbackState.message);
      }

      return;
    }

    if (action === "pip") {
      if (!activeVideo) {
        return;
      }

      const source = getCurrentContextSource();
      const result = await togglePictureInPicture(activeVideo);

      if (getCurrentContextSource() === source) {
        if (!result.ok) {
          setButtonStatus(button, "error");
        } else {
          clearButtonStatus(button);
        }

        updateUi(activeVideo);
        updateControlsAvailability(activeVideo);
        showFeedback(result.kind, result.message);
      }

      return;
    }

    if (action === "luna") {
      if (!event.isTrusted || button !== lunaButton || button.hidden) return;
      const source = getCurrentContextSource();
      const pageUrl = getSummaryUrl(source);
      const card = getVideoCardContainer(source);
      const saveOnly = event.metaKey || event.ctrlKey;
      const destination = overlayDestination;
      const video = {
        pageUrl, title: getAssociatedTitle(source), author: getAssociatedAuthor(source),
        ...globalThis.MVSReaderDuration?.capture({ source: card || source, videoUrl: pageUrl, card: Boolean(card) })
      };
      // Start the local request inside the click so Chrome can open the sidebar.
      const local = destination !== "web", web = destination !== "local";
      const request = sendRuntimeMessage({
        type: local && web ? "luna-overlay-both" : web ? "luna-overlay-web" : "luna-add",
        ...video, saveOnly, sidebar: local && !saveOnly && opensSummarySidebar(),
        watching: !card && window.MVSYouTubeSpeedKeys?.started?.(),
        ...(!card && window.MVSYouTubeSpeedKeys?.position?.())
      });
      if (web) {
        setButtonLoading(button);
        showPendingFeedback(saveOnly ? "Saving to Watchlater…" : "Preparing web summary…");
      }
      const {response: result} = await request;
      const response = local && web ? result?.local : result;
      const remote = local && web ? result?.web : result;
      if (getCurrentContextSource() !== source || getSummaryUrl(source) !== pageUrl || destination !== overlayDestination) return;
      if (web) {
        const ok = remote?.ok && (!local || response?.ok);
        setButtonStatus(button, ok ? "success" : "error");
        if (!remote?.ok) {
          const prefix = local ? response?.ok ? "Saved locally. " : "Local save failed. " : "";
          const signIn = remote?.error === "sign_in";
          const reason = signIn ? "Sign in, then retry." : remote?.error === "reload" ?
            "Reload Watchlater and retry." : "Web save unconfirmed.";
          showFeedback("error", prefix + reason, webLibrary, signIn ? "Sign in" : "Check");
        } else if (!saveOnly && !["queued","ready"].includes(remote.summary)) {
          const issue = remote.summary === "setup" ? "Add a web API key." :
            remote.summary === "no_captions" ? "Add a transcript on web." :
            remote.summary === "reload" ? "Reload Watchlater and retry." : "Web summary interrupted.";
          showFeedback("error", (ok ? local ? "Saved to both. " : "Saved on web. " : "Web only. ") + issue, webLibrary, "View");
        } else if (!ok) showFeedback("error", "Saved on web. Local save failed.", webLibrary, "View");
        else if (response?.sidebarError) showFeedback("error", "Saved to both. Sidebar unavailable.", "#luna", "View");
        else showFeedback("success", remote.summary === "queued" ? (local ? "Saved locally. Web summary queued" : "Web summary queued") :
          local ? "Saved locally and on web" :
          remote.exists ? "Already in web app" : "Saved to web app", webLibrary, "View");
        return;
      }
      setButtonStatus(button, response?.ok ? "success" : "error");
      if (response?.sidebarError) showFeedback("error", "Saved in Summaries. Couldn’t open the sidebar.", "#luna", "View");
      else if (response?.ok) showFeedback("success", response.exists ? "Already in Summaries" : saveOnly ? "Saved without summary" : "Added to Summaries", "#luna", "View");
      else showFeedback("error", "Couldn’t add this video to Summaries");
      return;
    }

    if (action === "raindrop") {
      if (button.disabled) return;
      const source = getCurrentContextSource();
      const pageUrl = getAssociatedPageUrl(source);
      setButtonLoading(button);
      showPendingFeedback("Saving to Raindrop...");
      const { response, error } = await saveOnce(pendingRaindrop, normalizeYouTubeStateUrl(pageUrl), {
        type: "save-to-raindrop", pageUrl
      });
      const current = getCurrentContextSource() === source &&
        normalizeYouTubeStateUrl(getAssociatedPageUrl(source)) === normalizeYouTubeStateUrl(pageUrl);
      if (response?.ok && !error) {
        ++raindropSavedStateToken;
        raindropSavedUrlCache.set(normalizeYouTubeStateUrl(pageUrl), true);
        if (response.url) raindropSavedUrlCache.set(normalizeYouTubeStateUrl(response.url), true);
        if (current) setRaindropSavedState(true);
        else refreshRaindropSavedState();
      }
      if (response?.code === "missing_token") void sendRuntimeMessage({ type: "open-options" });
      if (current) {
        const ok = response?.ok && !error;
        setButtonStatus(button, ok ? "success" : "error");
        showFeedback(ok && !response.stateWarning ? "success" : "error",
          response?.stateWarning ? "Saved to Raindrop. Local status unavailable." :
          ok ? "Saved to Raindrop" :
          error === "timeout" || response?.uncertain ? "Save unconfirmed. Check Raindrop before retrying." :
          response?.code === "missing_token" ? "Add your Raindrop token in settings" :
          response?.code === "unauthorized" ? "Check your Raindrop token in settings" : "Raindrop save failed. Try again.");
      }
      return;
    }

    if (action === "reader") {
      if (button.disabled) return;
      const source = getCurrentContextSource();
      const pageUrl = getAssociatedPageUrl(source);
      const savedVideoKey = readerStateKey(pageUrl);
      const title = getAssociatedTitle(source);
      const author = getAssociatedAuthor(source);
      const shouldOpenExisting = button.dataset.readerSaved === "true";
      if (!isYouTubeReaderSaveUrl(pageUrl)) {
        setButtonStatus(button, "error");
        showFeedback("error", "Reader is YouTube-only");
        return;
      }
      setButtonLoading(button);
      showPendingFeedback(shouldOpenExisting ? "Opening Reader..." : "Saving to Reader...");
      const { response, error } = await saveOnce(pendingReader, savedVideoKey, {
        type: "save-to-reader",
        pageUrl,
        title,
        author,
        openExisting: shouldOpenExisting
      });

      if (response?.code === "missing_token") {
        void sendRuntimeMessage({ type: "open-options" });
      }

      if (response?.ok && !error) {
        ++readerSavedStateToken;
        readerSavedUrlCache.set(savedVideoKey, true); readerDeletedUrlCache.set(savedVideoKey, false);
      }

      if (getCurrentContextSource() === source && readerStateKey(getAssociatedPageUrl(source)) === savedVideoKey) {
        setButtonStatus(button, response?.ok && !error ? "success" : "error");
        if (response?.ok && !error) {
          if (pageUrl) {
            readerSavedUrlCache.set(readerStateKey(pageUrl), true); readerDeletedUrlCache.set(readerStateKey(pageUrl), false);
          }

          if (response.url) {
            readerSavedUrlCache.set(readerStateKey(response.url), true); readerDeletedUrlCache.set(readerStateKey(response.url), false);
          }

          setReaderSavedState(true);
        }
        if (shouldOpenExisting && response?.ok && !error && response.url) {
          const { response: openResponse, error: openError } = await sendRuntimeMessage({
            type: "open-reader-url",
            url: response.url
          });

          if (getCurrentContextSource() !== source || readerStateKey(getAssociatedPageUrl(source)) !== savedVideoKey) {
            clearButtonStatus(button);
            return;
          }

          if (openResponse?.ok && !openError) {
            showFeedback("success", "Opened in Reader", response.url);
            return;
          }

          setButtonStatus(button, "error");
          showFeedback("error", "Reader open failed", response.url);
          return;
        }

        const feedbackState = getReaderFeedback(response, error);
        showFeedback(
          feedbackState.kind,
          feedbackState.message,
          feedbackState.linkUrl
        );
      } else {
        refreshReaderSavedState();
      }

      return;
    }

    if (rate) {
      if (!activeVideo) {
        return;
      }

      applyRate(activeVideo, Number(rate));
    }
  }));

  // Only a unique video link inside the actual card can be a preview target.
  // Never fall back to the active watch URL for a missing/recycled card link.
  const getCardTarget = () => {
    if (activeMode !== "card" || panel.dataset.visible !== "true") return null;
    const source = getVideoCardContainer(getCurrentContextSource());
    if (!source?.isConnected) return null;
    const urls = new Set(Array.from(source.querySelectorAll("a[href]"))
      .map(anchor => globalThis.MVSReaderCore?.canonical(anchor.href)).filter(Boolean));
    if (urls.size !== 1) return null;
    const videoUrl = urls.values().next().value;
    return { source, videoUrl, title: getAssociatedTitle(source) };
  };
  const getReaderCardTarget = () => {
    const target = settings.showReader && getCardTarget();
    if (!target) return null;
    return { ...target,
      saved: readerButton.dataset.readerSaved === "true" && readerSavedUrlCache.get(readerStateKey(getAssociatedPageUrl(target.source))) === true };
  };
  const getLunaTarget = () => {
    if (!lunaItem || lunaButton.hidden || panel.dataset.visible !== "true") return null;
    const source = getCurrentContextSource();
    const target = activeMode === "card" ? getCardTarget() : { source, videoUrl: getSummaryUrl(source) };
    if (!target?.source?.isConnected || target.videoUrl !== lunaItem.videoUrl) return null;
    return { ...target, saved: true, item: lunaItem };
  };
  const setLunaItem = (item, deletedUrl = null) => {
    lunaItem = item;
    lunaDeletedUrl = deletedUrl;
    lunaButton.dataset.lunaSaved = String(Boolean(item));
    lunaButton.dataset.lunaDeleted = String(Boolean(deletedUrl));
    if (deletedUrl && feedbackLink.getAttribute("href") === "#luna") clearFeedback();
    const savedLabel = opensSummarySidebar() ? "Open summary in sidebar" : "Saved in Summaries";
    const label = deletedUrl ? "Deleted from Summaries. Click to summarise again" :
      item ? savedLabel : "Summarise in Watchlater";
    const action = overlayDestination === "web" ? "Summarise in Watchlater web app" :
      overlayDestination === "both" ? (item ? "Saved locally · Summarise on web" : "Summarise locally and on web") : label;
    lunaButton.title = item && overlayDestination === "local" ? action : action + " · ⌘-click to save without a summary";
    lunaButton.setAttribute("aria-label", action);
    lunaPreview?.update();
  };
  const refreshLunaItem = async pageUrl => {
    const request = ++lunaRequest;
    if (!lunaPreview || lunaButton.hidden || overlayDestination === "web") { if (lunaItem || lunaDeletedUrl) setLunaItem(null); return; }
    const videoUrl = summaryEmbed || MVSReaderCore.canonical(pageUrl);
    const previous = lunaItem?.videoUrl || lunaDeletedUrl;
    if (previous && previous !== videoUrl) setLunaItem(null);
    if (!videoUrl) return;
    const source = getCurrentContextSource();
    const { response } = await sendRuntimeMessage({ type: "luna-peek", pageUrl: videoUrl, withLists: true });
    if (request !== lunaRequest || panel.dataset.visible !== "true" ||
        source !== getCurrentContextSource() || getSummaryUrl(source) !== videoUrl) return;
    if (response?.deleted) setLunaItem(null,videoUrl);
    else setLunaItem(response?.item?.videoUrl === videoUrl ? response.item : null);
  };
  if ((summaryEmbed || window.top === window && globalThis.MVSReaderCore?.youtubeOrigin(location.href)) && globalThis.MVSReaderCardPreview) {
    const hold = () => { activePanel = true; clearHideTimer(); clearIdleHideTimer(); stopPreview(); };
    const release = () => { activePanel = panel.matches(":hover"); scheduleHide(); scheduleIdleHide(); };
    if (!summaryEmbed) readerCardPreview = MVSReaderCardPreview.create({ button: readerButton, getTarget: getReaderCardTarget,
      onHold() { lunaPreview?.close(); hold(); },
      onClose: release,
      onDeleted() { ++readerSavedStateToken; readerSavedUrlCache.clear(); readerDeletedUrlCache.clear(); refreshReaderSavedState(); }
    });
    lunaPreview = MVSReaderCardPreview.create({ local: true, button: lunaButton, getTarget: getLunaTarget,
      onHold() { readerCardPreview?.close(); hold(); }, onClose: release });
  }

  panel.addEventListener("pointerenter", () => {
    activePanel = true;
    clearHideTimer();
    clearIdleHideTimer();
    hideHoverZoneHint();
    stopPreview();
  });

  panel.addEventListener("focusin", () => {
    activePanel = true; clearHideTimer(); clearIdleHideTimer(); stopPreview();
  });
  panel.addEventListener("focusout", () => {
    window.setTimeout(() => {
      if (!shadowRoot.activeElement && !previewActive()) {
        activePanel = false; scheduleHide(); scheduleIdleHide();
      }
    }, 0);
  });

  panel.addEventListener("pointerleave", () => {
    activePanel = false;
    scheduleHide();
    scheduleIdleHide();
  });

  dragHandle.addEventListener("pointerdown", safeEventHandler((event) => {
    if (!(activeAnchor || activeTarget)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const panelRect = panel.getBoundingClientRect();
    dragState = {
      pointerId: event.pointerId,
      pointerOffsetX: event.clientX - panelRect.left,
      pointerOffsetY: event.clientY - panelRect.top
    };
    dragHandle.dataset.dragging = "true";
    activePanel = true;
    clearHideTimer();
    clearIdleHideTimer();
  }));

  window.addEventListener("pointermove", safeEventHandler((event) => {
    if (!dragState || event.pointerId !== dragState.pointerId) {
      return;
    }

    event.preventDefault();
    clearIdleHideTimer();
    hideHoverZoneHint();
    updateDragPosition(event.clientX, event.clientY);
  }), true);

  const handleDragStop = (event) => {
    if (!dragState || event.pointerId !== dragState.pointerId) {
      return;
    }

    stopDragging();
  };

  window.addEventListener("pointerup", handleDragStop, true);
  window.addEventListener("pointercancel", () => {
    stopDragging();
  }, true);

  document.addEventListener(
    "pointermove",
    safeEventHandler((event) => {
      if (dragState) {
        activePanel = true;
        clearHideTimer();
        clearIdleHideTimer();
        hideHoverZoneHint();
        return;
      }

      const path = event.composedPath();
      const inPanel = path.includes(panel) || readerCardPreview?.owns(event) || lunaPreview?.owns(event);

      if (inPanel) {
        activePanel = true;
        clearHideTimer();
        clearIdleHideTimer();
        hideHoverZoneHint();
        return;
      }

      activePanel = false;

      hoverPointerClientX = event.clientX;
      hoverPointerClientY = event.clientY;

      // A small Summaries player needs the room above its timeline for the
      // thumbnail. Let YouTube continue receiving the original pointer events.
      const slider = youtubePage && path.find(node => node instanceof Element &&
        node.matches(youtubeTimeline + ',[role="slider"]'));
      const timeline = slider && window.MVSSummaryHover && slider.closest(youtubeTimeline);
      if (timeline) {
        hoveredVideo = hoveredTarget = null;
        stopPreview();
        hidePanelForIdle();
        window.MVSSummaryHover.preview(event,timeline);
        return;
      }
      const nextContext = getHoverContext(event, path);
      const nextVideo = nextContext?.video || null;
      const nextTarget = nextContext?.target || null;
      const nextSource = nextContext?.metadataTarget || nextTarget || nextVideo || null;
      // YouTube draws its scrubber over the video. Crossing speed bands
      // while choosing a time must not change the player's playback rate.
      const scrubbing = youtubePage && (event.buttons || slider);
      const nextPreviewRate = scrubbing ? null : getHoverPreviewRateAtPoint(nextVideo, event.clientX, event.clientY);

      if (buttonStatusTarget && buttonStatusTarget !== nextSource) {
        clearTransientButtonStatuses();
      }

      if (feedbackTarget && feedbackTarget !== nextSource) {
        clearFeedback();
      }

      hoveredVideo = scrubbing ? null : nextVideo;
      hoveredTarget = nextSource;

      if (!nextTarget) {
        if (isPointerInsideActiveCard(event.clientX, event.clientY)) {
          scheduleIdleHide();
          stopPreview();
          return;
        }

        hideHoverZoneHint();
        stopPreview();
        scheduleHide();
        return;
      }

      if (activeMode === "card" && nextContext?.mode !== "card") {
        if (isPointerInsideActiveCard(event.clientX, event.clientY)) {
          scheduleIdleHide();
          stopPreview();
          return;
        }

        hidePanel();
      }

      showPanelForContext(nextContext);
      scheduleIdleHide();

      if (!activePanel && activeTarget) {
        if (nextVideo && Number.isFinite(nextPreviewRate)) {
          startPreview(nextVideo, nextPreviewRate);
        } else {
          stopPreview();
        }
      }
    }),
    true
  );

  const leavePlayer = () => {
    stopDragging();
    hoveredVideo = hoveredTarget = null;
    hoverPointerClientX = hoverPointerClientY = null;
    activePanel = false;
    clearIdleHideTimer();
    hideHoverZoneHint();
    stopPreview();
    scheduleHide();
  };

  if (window.MVSSummaryHover) {
    window.MVSSummaryHover.leave = leavePlayer;
    window.MVSSummaryHover.enableClicks(youtubeTimeline);
  }
  // Capturing pointerleave also fires for every descendant crossed inside
  // the same video. Only leaving the document ends the pointer session.
  document.addEventListener("pointerleave", leavePlayer);
  document.addEventListener("pointercancel", leavePlayer);
  window.addEventListener("blur", leavePlayer);
  window.addEventListener("pagehide", leavePlayer);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) leavePlayer();
  });
  document.addEventListener("ratechange", event => {
    const video = event.target;
    if (video === activeVideo && !playback.current(video)) updateUi(video);
  }, true);

  document.addEventListener(
    "enterpictureinpicture",
    (event) => {
      if (event.target === activeVideo) {
        updateUi(activeVideo);
        updateControlsAvailability(activeVideo);
      }
    },
    true
  );

  document.addEventListener(
    "leavepictureinpicture",
    (event) => {
      if (event.target === activeVideo) {
        updateUi(activeVideo);
        updateControlsAvailability(activeVideo);
      }
    },
    true
  );

  const applySettings = () => {
    settings = MVSPlayback.settings(rawSettings);
    bands = MVSPlayback.bands(settings);
    if (!activeTarget) return;
    updateIntegrationVisibility();
    refreshVisiblePanelMode();
    const hoveredPreviewRate = getHoverPreviewRateAtPoint(hoveredVideo, hoverPointerClientX, hoverPointerClientY);
    if (activeVideo && hoveredVideo === activeVideo && Number.isFinite(hoveredPreviewRate) && !activePanel) {
      startPreview(hoveredVideo, hoveredPreviewRate);
    } else {
      stopPreview();
    }
    scheduleIdleHide();
    refreshHoverZoneHint();
  };

  function applyDestination(value) {
    const next = value === "web" || value === "both" ? value : "local";
    if (next === overlayDestination) return;
    overlayDestination = next;
    lunaPreview?.close();
    clearButtonStatus(lunaButton);
    clearFeedback();
    setLunaItem(null);
    void refreshLunaItem(activePageUrl);
  }

  if (storageApi?.local) {
    storageApi.local.get([...MVSPlayback.keys, "iconOrder", "overlaySaveDestination"], (result) => {
      if (runtimeApi?.lastError || !result) return;
      Object.assign(rawSettings, result);
      applyDestination(result.overlaySaveDestination);
      applyIconOrder(result.iconOrder);
      applySettings();
      refreshDownieSentState();
      refreshReaderSavedState();
      refreshRaindropSavedState();
    });

    storageApi.onChanged?.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes.overlaySaveDestination) applyDestination(changes.overlaySaveDestination.newValue);
      if (changes.lunaRevision && panel.dataset.visible === "true") void refreshLunaItem(activePageUrl);
      if (changes.iconOrder) applyIconOrder(changes.iconOrder.newValue);
      let changed = false;
      for (const key of MVSPlayback.keys) {
        if (!changes[key]) continue;
        rawSettings[key] = changes[key].newValue;
        changed = true;
      }
      if (changed) applySettings();
      if (changes.downieSentUrls) downieSentUrlCache.clear();
      if (changes.raindropSavedUrls) raindropSavedUrlCache.clear();
      const readerChanged = changes.readerSavedUrls || changes.readerDeletedVideos || changes.readerDocuments;
      if (readerChanged) {
        ++readerSavedStateToken;
        readerSavedUrlCache.clear();
        readerDeletedUrlCache.clear();
      }
      if (changes.downieSentUrls || changes.showDownie) refreshDownieSentState();
      if (readerChanged || changes.showReader) refreshReaderSavedState();
      if (changes.raindropSavedUrls || changes.showRaindrop) refreshRaindropSavedState();
    });
  }

  updatePictureInPictureVisibility();
  window.addEventListener("scroll", syncPanelPosition, true);
  window.addEventListener("resize", syncPanelPosition);
  document.addEventListener("fullscreenchange", syncPanelPosition);
})();
