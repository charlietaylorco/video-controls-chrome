// Keep existing Focus mode preferences and the daily reveal count.
const HIDE_FEED_VIDEOS_KEY = 'ytListsHideFeedVideos';
const STYLE_ID = 'mvs-focus-style';
const FEED_FOCUS_OVERLAY_ID = 'mvs-feed-focus';
const FEED_FOCUS_CLASS = 'ytl-hide-feed-videos';
const FEED_REVEAL_DELAY_MS = 30000;
const FEED_REVEAL_DELAY_SECONDS = FEED_REVEAL_DELAY_MS / 1000;
const DEFAULT_FEED_REVEAL_DAILY_LIMIT = 3;
const FEED_REVEAL_DAILY_LIMIT_KEY = 'ytListsFeedRevealDailyLimit';
const FEED_REVEAL_DAY_END_MINUTES_KEY = 'ytListsFeedRevealDayEndMinutes';
const FEED_REVEAL_USAGE_KEY = 'ytListsFeedRevealUsage';
const DEFAULT_FEED_REVEAL_DAY_END_MINUTES = 2 * 60;
let lastUrl = location.href;
let hideFeedVideos = false;
let temporaryFeedReveal = false;
let feedRevealTimer = null;
let feedRevealCountdownTimer = null;
let feedRevealResetRefreshTimer = null;
let feedRevealDeadline = 0;
let feedRevealDayEndMinutes = DEFAULT_FEED_REVEAL_DAY_END_MINUTES;
let feedRevealDailyLimit = DEFAULT_FEED_REVEAL_DAILY_LIMIT;
let feedRevealUsage = { dayKey: '', count: 0 };

function isExtensionContextInvalidated(error) {
  const message = typeof error === 'string'
    ? error
    : error?.message || '';
  return /Extension context invalidated/i.test(message);
}

function getRuntimeLastError() {
  try {
    return chrome?.runtime?.lastError || null;
  } catch (error) {
    return error;
  }
}

function getStorageArea(area) {
  try {
    return chrome?.storage?.[area] || null;
  } catch (error) {
    return null;
  }
}

function swallowInvalidatedContextError(error) {
  return isExtensionContextInvalidated(error);
}

function runAsync(task) {
  Promise.resolve()
    .then(task)
    .catch((error) => {
      if (!swallowInvalidatedContextError(error)) {
        console.error(error);
      }
    });
}

function getStorage(key, fallback) {
  return new Promise((resolve) => {
    const localArea = getStorageArea('local');
    if (!localArea) {
      resolve(fallback);
      return;
    }

    try {
      localArea.get([key], (localResult = {}) => {
        const localError = getRuntimeLastError();
        if (localError) {
          resolve(fallback);
          return;
        }

        if (Object.prototype.hasOwnProperty.call(localResult, key)) {
          resolve(localResult[key]);
          return;
        }

        if (key !== HIDE_FEED_VIDEOS_KEY) {
          resolve(fallback);
          return;
        }

        const syncArea = getStorageArea('sync');
        if (!syncArea) {
          resolve(fallback);
          return;
        }

        try {
          syncArea.get([key], (syncResult = {}) => {
            const syncError = getRuntimeLastError();
            if (syncError) {
              resolve(fallback);
              return;
            }

            if (Object.prototype.hasOwnProperty.call(syncResult, key)) {
              const value = syncResult[key];
              setStorage(key, value).then(() => resolve(value));
              return;
            }

            resolve(fallback);
          });
        } catch (error) {
          resolve(fallback);
        }
      });
    } catch (error) {
      resolve(fallback);
    }
  });
}

function setStorage(key, value) {
  return new Promise((resolve) => {
    const localArea = getStorageArea('local');
    if (!localArea) {
      resolve();
      return;
    }

    try {
      localArea.set({ [key]: value }, () => {
        const localError = getRuntimeLastError();
        if (localError) {
          resolve();
          return;
        }

        if (key !== HIDE_FEED_VIDEOS_KEY) {
          resolve();
          return;
        }

        const syncArea = getStorageArea('sync');
        if (!syncArea) {
          resolve();
          return;
        }

        try {
          syncArea.set({ [key]: value }, () => {
            const syncError = getRuntimeLastError();
            if (syncError && !isExtensionContextInvalidated(syncError)) {
              console.warn('Sync save failed:', syncError.message);
            }
            resolve();
          });
        } catch (error) {
          resolve();
        }
      });
    } catch (error) {
      if (!isExtensionContextInvalidated(error)) {
        console.warn('Local save failed:', error.message);
      }
      resolve();
    }
  });
}

function injectStyles() {
  if (document.getElementById(STYLE_ID)) return;
  if (!document.documentElement) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    html.${FEED_FOCUS_CLASS} ytd-browse[page-subtype="home"] #primary,
    html.${FEED_FOCUS_CLASS} ytm-browse ytm-rich-grid-renderer,
    html.${FEED_FOCUS_CLASS} ytm-browse ytm-section-list-renderer,
    html.${FEED_FOCUS_CLASS} ytm-browse-tab-renderer,
    html.${FEED_FOCUS_CLASS} ytd-browse[page-subtype="subscriptions"] #primary {
      display: none !important;
    }

    #${FEED_FOCUS_OVERLAY_ID} {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -44%);
      z-index: 2000;
      width: min(520px, calc(100vw - 32px));
      box-sizing: border-box;
      border-radius: 20px;
      border: 1px solid rgba(0, 0, 0, 0.12);
      background: rgba(255, 255, 255, 0.98);
      color: #0f0f0f;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.2);
      padding: 26px;
      font-family: Roboto, Arial, sans-serif;
      backdrop-filter: blur(12px);
    }

    #${FEED_FOCUS_OVERLAY_ID}[hidden] {
      display: none !important;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-icon {
      display: grid;
      place-items: center;
      width: 40px;
      height: 40px;
      margin-bottom: 18px;
      border-radius: 12px;
      background: rgba(255, 0, 51, 0.1);
      color: #d9002b;
      font-size: 18px;
      font-weight: 800;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-kicker {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #606060;
      margin-bottom: 6px;
      font-weight: 700;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-title {
      font-size: 24px;
      font-weight: 700;
      line-height: 1.2;
      margin: 0 0 8px;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-copy {
      font-size: 14px;
      line-height: 1.5;
      color: #303030;
      margin-bottom: 16px;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-status {
      font-size: 12px;
      line-height: 1.5;
      color: #606060;
      margin-bottom: 16px;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-action {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 36px;
      padding: 0 14px;
      border-radius: 999px;
      border: 1px solid #d3d3d3;
      background: #ffffff;
      color: #0f0f0f;
      text-decoration: none;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-action.primary {
      background: #ff0033;
      color: #ffffff;
      border-color: #ff0033;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-action:hover:not([disabled]) {
      border-color: #b8b8b8;
      background: #f2f2f2;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-action.primary:hover:not([disabled]) {
      border-color: #d9002b;
      background: #d9002b;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-action:focus-visible {
      outline: 2px solid #065fd4;
      outline-offset: 3px;
    }

    #${FEED_FOCUS_OVERLAY_ID} .focus-action[disabled] {
      opacity: 0.52;
      cursor: not-allowed;
    }

    html[dark] #${FEED_FOCUS_OVERLAY_ID},
    [dark] #${FEED_FOCUS_OVERLAY_ID} {
      border-color: rgba(255, 255, 255, 0.14);
      background: rgba(33, 33, 33, 0.98);
      color: #f1f1f1;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.48);
    }

    html[dark] #${FEED_FOCUS_OVERLAY_ID} .focus-kicker,
    html[dark] #${FEED_FOCUS_OVERLAY_ID} .focus-status,
    [dark] #${FEED_FOCUS_OVERLAY_ID} .focus-kicker,
    [dark] #${FEED_FOCUS_OVERLAY_ID} .focus-status {
      color: #aaaaaa;
    }

    html[dark] #${FEED_FOCUS_OVERLAY_ID} .focus-copy,
    [dark] #${FEED_FOCUS_OVERLAY_ID} .focus-copy {
      color: #d6d6d6;
    }

    html[dark] #${FEED_FOCUS_OVERLAY_ID} .focus-action:not(.primary),
    [dark] #${FEED_FOCUS_OVERLAY_ID} .focus-action:not(.primary) {
      border-color: rgba(255, 255, 255, 0.18);
      background: #2a2a2a;
      color: #f1f1f1;
    }

    @media (max-width: 560px) {
      #${FEED_FOCUS_OVERLAY_ID} {
        top: 88px;
        transform: translateX(-50%);
        padding: 22px;
      }

      #${FEED_FOCUS_OVERLAY_ID} .focus-actions {
        flex-direction: column;
      }

      #${FEED_FOCUS_OVERLAY_ID} .focus-action {
        width: 100%;
      }
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

function normalizePath(pathname = location.pathname || '') {
  if (!pathname || pathname === '/') return '/';
  return pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

function isFeedFocusPage() {
  const path = normalizePath();
  return path === '/' || path === '/feed/subscriptions';
}

function getFeedFocusLabel() {
  return normalizePath() === '/feed/subscriptions' ? 'Subscriptions hidden' : 'Home hidden';
}

function getFeedFocusMessage() {
  return 'Choose a saved video in Summaries or reveal the YouTube feed for this visit.';
}

function normalizeFeedRevealDayEndMinutes(value) {
  const minutes = Math.round(Number(value));
  if (!Number.isFinite(minutes)) {
    return DEFAULT_FEED_REVEAL_DAY_END_MINUTES;
  }
  return Math.min(23 * 60 + 59, Math.max(0, minutes));
}

function normalizeFeedRevealDailyLimit(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_FEED_REVEAL_DAILY_LIMIT;
  return Math.min(100, Math.max(0, Math.floor(value)));
}

function normalizeFeedRevealUsage(value) {
  if (!value || typeof value !== 'object') {
    return { dayKey: '', count: 0 };
  }

  const dayKey = typeof value.dayKey === 'string' ? value.dayKey : '';
  // Preserve actual usage when the allowance is lowered and raised again.
  const rawCount = Number(value.count);
  const count = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0;

  return { dayKey, count };
}

function padDatePart(value) {
  return String(value).padStart(2, '0');
}

function getLocalDateKey(date) {
  return [
    date.getFullYear(),
    padDatePart(date.getMonth() + 1),
    padDatePart(date.getDate())
  ].join('-');
}

function getFeedRevealDayKey(timestamp = Date.now(), dayEndMinutes = feedRevealDayEndMinutes) {
  const date = new Date(timestamp);
  const minutesNow = date.getHours() * 60 + date.getMinutes();

  if (minutesNow < normalizeFeedRevealDayEndMinutes(dayEndMinutes)) {
    date.setDate(date.getDate() - 1);
  }

  return getLocalDateKey(date);
}

function getFeedRevealUsageForCurrentDay() {
  const dayKey = getFeedRevealDayKey();
  const usage = normalizeFeedRevealUsage(feedRevealUsage);
  return {
    dayKey,
    count: usage.dayKey === dayKey ? usage.count : 0
  };
}

function getFeedRevealRemaining() {
  const usage = getFeedRevealUsageForCurrentDay();
  return Math.max(0, feedRevealDailyLimit - usage.count);
}

function getNextFeedRevealResetTime(timestamp = Date.now()) {
  const dayEndMinutes = normalizeFeedRevealDayEndMinutes(feedRevealDayEndMinutes);
  const reset = new Date(timestamp);
  reset.setHours(Math.floor(dayEndMinutes / 60), dayEndMinutes % 60, 0, 0);

  if (timestamp >= reset.getTime()) {
    reset.setDate(reset.getDate() + 1);
  }

  return reset;
}

function formatFeedRevealResetTime() {
  return getNextFeedRevealResetTime().toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit'
  });
}

function clearFeedRevealResetRefreshTimer() {
  if (feedRevealResetRefreshTimer) {
    window.clearTimeout(feedRevealResetRefreshTimer);
    feedRevealResetRefreshTimer = null;
  }
}

function scheduleFeedRevealResetRefresh() {
  clearFeedRevealResetRefreshTimer();
  const delayMs = Math.max(1000, getNextFeedRevealResetTime().getTime() - Date.now() + 1000);

  feedRevealResetRefreshTimer = window.setTimeout(() => {
    feedRevealResetRefreshTimer = null;
    if (document.getElementById(FEED_FOCUS_OVERLAY_ID)) {
      updateFeedFocusOverlayContent();
    }
  }, Math.min(delayMs, 2147483647));
}

async function refreshFeedRevealQuotaState() {
  const [dayEndMinutes, dailyLimit, usage] = await Promise.all([
    getStorage(FEED_REVEAL_DAY_END_MINUTES_KEY, DEFAULT_FEED_REVEAL_DAY_END_MINUTES),
    getStorage(FEED_REVEAL_DAILY_LIMIT_KEY, DEFAULT_FEED_REVEAL_DAILY_LIMIT),
    getStorage(FEED_REVEAL_USAGE_KEY, { dayKey: '', count: 0 })
  ]);

  feedRevealDayEndMinutes = normalizeFeedRevealDayEndMinutes(dayEndMinutes);
  feedRevealDailyLimit = normalizeFeedRevealDailyLimit(dailyLimit);
  feedRevealUsage = normalizeFeedRevealUsage(usage);
}

async function consumeFeedRevealQuota() {
  await refreshFeedRevealQuotaState();

  const usage = getFeedRevealUsageForCurrentDay();
  if (!hideFeedVideos || !isFeedFocusPage() || usage.count >= feedRevealDailyLimit) {
    feedRevealUsage = usage;
    return false;
  }

  const nextUsage = {
    dayKey: usage.dayKey,
    count: usage.count + 1
  };

  feedRevealUsage = nextUsage;
  await setStorage(FEED_REVEAL_USAGE_KEY, nextUsage);
  return true;
}

function getFeedFocusOverlay() {
  let overlay = document.getElementById(FEED_FOCUS_OVERLAY_ID);
  if (overlay) return overlay;

  overlay = document.createElement('div');
  overlay.id = FEED_FOCUS_OVERLAY_ID;
  overlay.hidden = true;
  overlay.setAttribute('role', 'region');
  overlay.setAttribute('aria-labelledby', `${FEED_FOCUS_OVERLAY_ID}-title`);
  overlay.setAttribute('aria-describedby', `${FEED_FOCUS_OVERLAY_ID}-copy ${FEED_FOCUS_OVERLAY_ID}-status`);
  overlay.innerHTML = `
    <div class="focus-icon" aria-hidden="true">✓</div>
    <div class="focus-kicker"></div>
    <h2 class="focus-title" id="${FEED_FOCUS_OVERLAY_ID}-title">Your feed is paused.</h2>
    <div class="focus-copy" id="${FEED_FOCUS_OVERLAY_ID}-copy"></div>
    <div class="focus-status" id="${FEED_FOCUS_OVERLAY_ID}-status"></div>
    <div class="focus-actions">
      <button type="button" class="focus-action primary" data-action="open-summaries">Open Summaries</button>
      <button type="button" class="focus-action" data-action="reveal">Reveal YouTube feed</button>
    </div>
  `;

  overlay.querySelector('[data-action="reveal"]')?.addEventListener('click', () => {
    if (feedRevealDeadline) {
      clearFeedRevealCountdown();
      applyFeedFocusMode();
      return;
    }

    runAsync(async () => {
      await refreshFeedRevealQuotaState();
      if (getFeedRevealRemaining() <= 0) {
        updateFeedFocusOverlayContent();
        return;
      }
      if (hideFeedVideos && isFeedFocusPage()) startFeedRevealCountdown();
    });
  });
  overlay.querySelector('[data-action="open-summaries"]')?.addEventListener('click', () => {
    runAsync(() => chrome.runtime.sendMessage({ type: 'open-summaries' }));
  });

  (document.body || document.documentElement).appendChild(overlay);
  return overlay;
}

function removeFeedFocusOverlay() {
  const overlay = document.getElementById(FEED_FOCUS_OVERLAY_ID);
  if (overlay) overlay.remove();
  clearFeedRevealResetRefreshTimer();
}

function clearFeedRevealCountdown() {
  if (feedRevealTimer) {
    clearTimeout(feedRevealTimer);
    feedRevealTimer = null;
  }
  if (feedRevealCountdownTimer) {
    clearInterval(feedRevealCountdownTimer);
    feedRevealCountdownTimer = null;
  }
  feedRevealDeadline = 0;
}

function getFeedRevealSecondsRemaining() {
  if (!feedRevealDeadline) return 0;
  return Math.max(0, Math.ceil((feedRevealDeadline - Date.now()) / 1000));
}

function updateFeedFocusOverlayContent() {
  const overlay = getFeedFocusOverlay();
  const kicker = overlay.querySelector('.focus-kicker');
  const copy = overlay.querySelector('.focus-copy');
  const status = overlay.querySelector('.focus-status');
  const revealButton = overlay.querySelector('[data-action="reveal"]');
  const secondsRemaining = getFeedRevealSecondsRemaining();
  const isPendingReveal = feedRevealDeadline > 0;
  const remainingReveals = getFeedRevealRemaining();
  const isQuotaExhausted = remainingReveals <= 0;
  const revealLabel = `${remainingReveals} reveal${remainingReveals === 1 ? '' : 's'} left`;

  if (kicker) kicker.textContent = getFeedFocusLabel();
  if (copy) copy.textContent = getFeedFocusMessage();
  if (status) {
    if (isPendingReveal) {
      status.textContent = `Revealing in ${secondsRemaining} second${secondsRemaining === 1 ? '' : 's'}. This uses one of today's ${feedRevealDailyLimit} reveals.`;
    } else if (feedRevealDailyLimit === 0) {
      status.textContent = 'Unblocking is disabled. Change daily unblocks in Extension options.';
    } else if (isQuotaExhausted) {
      status.textContent = `No reveals left until ${formatFeedRevealResetTime()}.`;
    } else {
      status.textContent = `${revealLabel} · resets at ${formatFeedRevealResetTime()}. Revealing takes ${FEED_REVEAL_DELAY_SECONDS} seconds.`;
    }
  }
  if (revealButton) {
    revealButton.textContent = isPendingReveal
      ? `Cancel reveal (${secondsRemaining}s)`
      : isQuotaExhausted
        ? (feedRevealDailyLimit === 0 ? 'Unblocking disabled' : 'No reveals left today')
        : `Reveal YouTube feed (${remainingReveals} left)`;
    revealButton.setAttribute('aria-pressed', isPendingReveal ? 'true' : 'false');
    revealButton.disabled = isQuotaExhausted && !isPendingReveal;
  }

  scheduleFeedRevealResetRefresh();
}

function startFeedRevealCountdown() {
  clearFeedRevealCountdown();
  feedRevealDeadline = Date.now() + FEED_REVEAL_DELAY_MS;
  updateFeedFocusOverlayContent();
  feedRevealCountdownTimer = window.setInterval(() => {
    if (!feedRevealDeadline) return;
    if (Date.now() >= feedRevealDeadline) return;
    updateFeedFocusOverlayContent();
  }, 250);
  feedRevealTimer = window.setTimeout(() => {
    runAsync(async () => {
      clearFeedRevealCountdown();
      const canReveal = await consumeFeedRevealQuota();
      if (!canReveal) {
        temporaryFeedReveal = false;
        applyFeedFocusMode();
        return;
      }

      temporaryFeedReveal = true;
      applyFeedFocusMode();
    });
  }, FEED_REVEAL_DELAY_MS);
}

function applyFeedFocusMode() {
  const shouldHide = hideFeedVideos && isFeedFocusPage() && !temporaryFeedReveal;
  document.documentElement.classList.toggle(FEED_FOCUS_CLASS, shouldHide);

  if (!shouldHide) {
    clearFeedRevealCountdown();
    removeFeedFocusOverlay();
    return;
  }

  const overlay = getFeedFocusOverlay();
  updateFeedFocusOverlayContent();
  overlay.hidden = false;
}

async function init() {
  injectStyles();
  const [enabled] = await Promise.all([
    getStorage(HIDE_FEED_VIDEOS_KEY, false),
    refreshFeedRevealQuotaState()
  ]);
  hideFeedVideos = enabled ?? false;
  applyFeedFocusMode();
}

function handleNavigation() {
  if (location.href !== lastUrl) {
    lastUrl = location.href;
    clearFeedRevealCountdown();
    temporaryFeedReveal = false;
  }
  applyFeedFocusMode();
}

window.addEventListener('yt-navigate-finish', handleNavigation);
window.addEventListener('popstate', handleNavigation);
window.addEventListener('load', handleNavigation);


chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' && area !== 'sync') return;

  if (changes[HIDE_FEED_VIDEOS_KEY]) {
    hideFeedVideos = changes[HIDE_FEED_VIDEOS_KEY].newValue ?? false;
    if (area === 'sync') chrome.storage.local.set({ [HIDE_FEED_VIDEOS_KEY]: hideFeedVideos }, () => { void chrome.runtime.lastError; });
    if (!hideFeedVideos) {
      clearFeedRevealCountdown();
    }
    if (hideFeedVideos) {
      temporaryFeedReveal = false;
    }
    applyFeedFocusMode();
  }

  if (changes[FEED_REVEAL_DAY_END_MINUTES_KEY]) {
    feedRevealDayEndMinutes = normalizeFeedRevealDayEndMinutes(
      changes[FEED_REVEAL_DAY_END_MINUTES_KEY].newValue
    );
    if (document.getElementById(FEED_FOCUS_OVERLAY_ID)) {
      updateFeedFocusOverlayContent();
    }
  }

  if (changes[FEED_REVEAL_DAILY_LIMIT_KEY]) {
    feedRevealDailyLimit = normalizeFeedRevealDailyLimit(changes[FEED_REVEAL_DAILY_LIMIT_KEY].newValue);
    if (getFeedRevealRemaining() <= 0) clearFeedRevealCountdown();
    if (document.getElementById(FEED_FOCUS_OVERLAY_ID)) {
      updateFeedFocusOverlayContent();
    }
  }

  if (changes[FEED_REVEAL_USAGE_KEY]) {
    feedRevealUsage = normalizeFeedRevealUsage(changes[FEED_REVEAL_USAGE_KEY].newValue);
    if (document.getElementById(FEED_FOCUS_OVERLAY_ID)) {
      updateFeedFocusOverlayContent();
    }
  }
});

runAsync(init);
