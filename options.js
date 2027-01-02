const adjustmentStepInput = document.getElementById("adjustment-step");
const overlayIdleHideDelayInput = document.getElementById("overlay-idle-hide-delay");
const hoverCenterWidthInput = document.getElementById("hover-center-width");
const hoverCenterSpeedInput = document.getElementById("hover-center-speed");
const hoverMiddleWidthInput = document.getElementById("hover-middle-width");
const hoverMiddleSpeedInput = document.getElementById("hover-middle-speed");
const hoverOuterWidthInput = document.getElementById("hover-outer-width");
const hoverOuterSpeedInput = document.getElementById("hover-outer-speed");
const hoverBandSummary = document.getElementById("hover-band-summary");
const showHoverSlowZoneHintInput = document.getElementById("show-hover-slow-zone-hint");
const feedRevealDayEndInput = document.getElementById("feed-reveal-day-end");
const hideFeedVideosInput = document.getElementById("hide-feed-videos");
const feedRevealDailyLimitInput = document.getElementById("feed-reveal-daily-limit");
const readerTokenInput = document.getElementById("reader-token");
const saveTokenButton = document.getElementById("save-token");
const status = document.getElementById("status");

const hoverEnabledInput = document.getElementById("hover-preview-enabled");
const hoverSettings = document.getElementById("hover-settings");
const DEFAULT_FEED_REVEAL_DAY_END_MINUTES = 2 * 60;
const FEED_REVEAL_DAY_END_MINUTES_KEY = "ytListsFeedRevealDayEndMinutes";
const HIDE_FEED_VIDEOS_KEY = "ytListsHideFeedVideos";
const FEED_REVEAL_DAILY_LIMIT_KEY = "ytListsFeedRevealDailyLimit";
const DEFAULT_FEED_REVEAL_DAILY_LIMIT = 3;

const normalizeFeedRevealDailyLimit = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_FEED_REVEAL_DAILY_LIMIT;
  return Math.min(100, Math.max(0, Math.floor(value)));
};

const readFeedRevealDailyLimitInput = () => normalizeFeedRevealDailyLimit(feedRevealDailyLimitInput.valueAsNumber);
const formatValue = value => value.toFixed(2);

const showStatus = (message) => {
  const storageError = chrome.runtime.lastError;
  status.textContent = storageError ? "Could not save changes. Please try again." : message;
  status.dataset.error = String(Boolean(storageError) || /^(Could not|Choose)\b/.test(message));
  window.clearTimeout(showStatus.timeoutId);
  showStatus.timeoutId = window.setTimeout(() => {
    status.textContent = "";
  }, 2600);
};

const syncInput = (input, value) => {
  input.value = formatValue(value);
};

const formatDisplayValue = value => String(Math.round(value * 100) / 100);

const normalizeMinuteOfDay = (value, fallback = DEFAULT_FEED_REVEAL_DAY_END_MINUTES) => {
  const minutes = Math.round(Number(value));
  if (!Number.isFinite(minutes)) {
    return fallback;
  }
  return Math.min(23 * 60 + 59, Math.max(0, minutes));
};

const formatTimeInputValue = (minutes) => {
  const normalized = normalizeMinuteOfDay(minutes);
  const hours = Math.floor(normalized / 60);
  const mins = normalized % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
};

const parseTimeInputValue = (value) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value || "");
  if (!match) {
    return NaN;
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours > 23 || minutes > 59) {
    return NaN;
  }

  return hours * 60 + minutes;
};

const numericSettings = {
  adjustmentStep: adjustmentStepInput,
  overlayIdleHideDelay: overlayIdleHideDelayInput,
  hoverCenterWidthPercent: hoverCenterWidthInput,
  hoverCenterSpeed: hoverCenterSpeedInput,
  hoverMiddleWidthPercent: hoverMiddleWidthInput,
  hoverMiddleSpeed: hoverMiddleSpeedInput,
  hoverOuterWidthPercent: hoverOuterWidthInput,
  hoverOuterSpeed: hoverOuterSpeedInput
};
const savedNumbers = MVSPlayback.settings();
const updateHoverBandSummary = () => {
  const values = {};
  for (const [name, input] of Object.entries(numericSettings)) {
    values[name] = MVSPlayback.normalize(name, input.value === "" ? savedNumbers[name] : input.value);
  }
  const layout = MVSPlayback.bands(values);
  const { center: { width: centerWidth, speed: centerSpeed },
    middle: { width: middleWidth, speed: middleSpeed },
    outer: { width: outerWidth, speed: outerSpeed } } = layout;
  const segments = [];
  window.MVSOptionsUI?.updateHoverPreview(layout);

  if (centerWidth > 0 && centerSpeed > 0) {
    segments.push(`Centre ${formatDisplayValue(centerWidth)}% at ${formatDisplayValue(centerSpeed)}×`);
  }

  if (middleWidth > 0 && middleSpeed > 0) {
    segments.push(`middle ${formatDisplayValue(middleWidth)}% per side at ${formatDisplayValue(middleSpeed)}×`);
  }

  if (outerWidth > 0 && outerSpeed > 0) {
    segments.push(`outer ${formatDisplayValue(outerWidth)}% per side at ${formatDisplayValue(outerSpeed)}×`);
  }

  hoverBandSummary.textContent = segments.length > 0
    ? `${segments.join(" · ")}. Elsewhere, your saved speed applies.`
    : "Hover preview disabled. Everywhere uses the saved speed.";
};

const saveNumericSetting = (name, value) => {
  const input = numericSettings[name];
  const next = MVSPlayback.normalize(name, value);
  syncInput(input, next);
  updateHoverBandSummary();
  chrome.storage.local.set({ [name]: next }, () => {
    if (!chrome.runtime.lastError) savedNumbers[name] = next;
    else if (input.valueAsNumber === next) {
      syncInput(input, savedNumbers[name]);
      updateHoverBandSummary();
    }
    showStatus(name === "overlayIdleHideDelay" && !next ? "Overlay idle hide off" : "Saved");
  });
};

const setHoverEnabled = enabled => {
  hoverEnabledInput.checked = enabled;
  hoverSettings.hidden = !enabled;
  showHoverSlowZoneHintInput.disabled = !enabled;
};
hoverEnabledInput.addEventListener("change", () => {
  const enabled = hoverEnabledInput.checked;
  setHoverEnabled(enabled);
  chrome.storage.local.set({ hoverPreviewEnabled: enabled }, () => {
    if (chrome.runtime.lastError) setHoverEnabled(!enabled);
    showStatus(enabled ? "Hover preview on" : "Hover preview off");
  });
});

chrome.storage.local.get(
  [
    ...MVSPlayback.keys,
    FEED_REVEAL_DAY_END_MINUTES_KEY,
    HIDE_FEED_VIDEOS_KEY,
    FEED_REVEAL_DAILY_LIMIT_KEY,
    "readerToken"
  ],
  (result) => {
    if (chrome.runtime.lastError || !result) {
      showStatus("Could not load settings. Reload this page to try again.");
      return;
    }
    const playback = MVSPlayback.settings(result);
    for (const [name, input] of Object.entries(numericSettings)) {
      savedNumbers[name] = playback[name];
      syncInput(input, playback[name]);
    }
    setHoverEnabled(playback.hoverPreviewEnabled);
    showHoverSlowZoneHintInput.checked = playback.showHoverSlowZoneHint;
    feedRevealDayEndInput.value = formatTimeInputValue(
      normalizeMinuteOfDay(
        result[FEED_REVEAL_DAY_END_MINUTES_KEY],
        DEFAULT_FEED_REVEAL_DAY_END_MINUTES
      )
    );
    readerTokenInput.value = typeof result.readerToken === "string" ? result.readerToken : "";
    feedRevealDailyLimitInput.value = String(normalizeFeedRevealDailyLimit(result[FEED_REVEAL_DAILY_LIMIT_KEY]));
    if (typeof result[HIDE_FEED_VIDEOS_KEY] === "boolean") {
      hideFeedVideosInput.checked = result[HIDE_FEED_VIDEOS_KEY];
    } else {
      // Read the original Focus mode preference on older installations.
      chrome.storage.sync.get([HIDE_FEED_VIDEOS_KEY], (legacy) => {
        hideFeedVideosInput.checked = legacy[HIDE_FEED_VIDEOS_KEY] === true;
      });
    }
    updateHoverBandSummary();
  }
);

for (const [name, input] of Object.entries(numericSettings)) {
  input.addEventListener("change", () => {
    if (Number.isFinite(input.valueAsNumber)) saveNumericSetting(name, input.valueAsNumber);
    else syncInput(input, savedNumbers[name]);
  });
  input.addEventListener("blur", () => {
    if (!Number.isFinite(input.valueAsNumber)) syncInput(input, savedNumbers[name]);
    updateHoverBandSummary();
  });
  input.addEventListener("input", updateHoverBandSummary);
}

document.querySelectorAll(".stepper[data-setting]").forEach(button => {
  button.addEventListener("click", () => {
    const name = button.dataset.setting;
    const delta = Number(button.dataset.delta);
    if (numericSettings[name] && Number.isFinite(delta)) {
      saveNumericSetting(name, numericSettings[name].valueAsNumber + delta);
    }
  });
});

const saveToggle = (key, value, message) => {
  chrome.storage.local.set({ [key]: value }, () => {
    showStatus(message);
  });
};

showHoverSlowZoneHintInput.addEventListener("change", () => {
  saveToggle(
    "showHoverSlowZoneHint",
    showHoverSlowZoneHintInput.checked,
    showHoverSlowZoneHintInput.checked ? "Slow-hover hint shown" : "Slow-hover hint hidden"
  );
});

const saveFeedRevealDayEnd = () => {
  const minutes = normalizeMinuteOfDay(parseTimeInputValue(feedRevealDayEndInput.value));

  chrome.storage.local.set({ [FEED_REVEAL_DAY_END_MINUTES_KEY]: minutes }, () => {
    feedRevealDayEndInput.value = formatTimeInputValue(minutes);
    showStatus("Focus day end saved");
  });
};

hideFeedVideosInput.addEventListener("change", () => {
  const enabled = hideFeedVideosInput.checked;
  chrome.storage.local.set({ [HIDE_FEED_VIDEOS_KEY]: enabled }, () => {
    if (chrome.runtime.lastError) {
      showStatus("Could not save focus mode");
      return;
    }
    chrome.storage.sync.set({ [HIDE_FEED_VIDEOS_KEY]: enabled });
    showStatus(enabled ? "Focus mode on" : "Focus mode off");
  });
});

const saveFeedRevealDailyLimit = (value) => {
  const limit = normalizeFeedRevealDailyLimit(value);
  chrome.storage.local.set({ [FEED_REVEAL_DAILY_LIMIT_KEY]: limit }, () => {
    if (chrome.runtime.lastError) {
      showStatus("Could not save daily unblocks");
      return;
    }
    feedRevealDailyLimitInput.value = String(limit);
    showStatus("Daily unblocks saved");
  });
};

feedRevealDailyLimitInput.addEventListener("change", () => saveFeedRevealDailyLimit(readFeedRevealDailyLimitInput()));
feedRevealDailyLimitInput.addEventListener("blur", () => {
  feedRevealDailyLimitInput.value = String(readFeedRevealDailyLimitInput());
});
document.querySelectorAll("[data-feed-reveal-delta]").forEach((button) => {
  button.addEventListener("click", () => {
    saveFeedRevealDailyLimit(readFeedRevealDailyLimitInput() + Number(button.dataset.feedRevealDelta));
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.summariesQueueAutoplay) autoplayInput.checked = changes.summariesQueueAutoplay.newValue !== false;
  if (changes.hoverPreviewEnabled) setHoverEnabled(changes.hoverPreviewEnabled.newValue !== false);
  let refreshBands = false;
  for (const [name, input] of Object.entries(numericSettings)) {
    if (!changes[name]) continue;
    savedNumbers[name] = MVSPlayback.normalize(name, changes[name].newValue);
    if (input !== document.activeElement) syncInput(input, savedNumbers[name]);
    refreshBands = true;
  }
  if (refreshBands) updateHoverBandSummary();
  if (changes[HIDE_FEED_VIDEOS_KEY]) {
    hideFeedVideosInput.checked = changes[HIDE_FEED_VIDEOS_KEY].newValue === true;
  }
  if (changes[FEED_REVEAL_DAILY_LIMIT_KEY]) {
    feedRevealDailyLimitInput.value = String(normalizeFeedRevealDailyLimit(changes[FEED_REVEAL_DAILY_LIMIT_KEY].newValue));
  }
});

feedRevealDayEndInput.addEventListener("change", saveFeedRevealDayEnd);
feedRevealDayEndInput.addEventListener("blur", () => {
  feedRevealDayEndInput.value = formatTimeInputValue(
    normalizeMinuteOfDay(
      parseTimeInputValue(feedRevealDayEndInput.value),
      DEFAULT_FEED_REVEAL_DAY_END_MINUTES
    )
  );
});

saveTokenButton.addEventListener("click", () => {
  chrome.storage.local.set({ readerToken: readerTokenInput.value.trim() }, () => {
    showStatus("Reader token saved");
  });
});

readerTokenInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") {
    return;
  }

  event.preventDefault();
  saveTokenButton.click();
});

const destination = document.getElementById('overlay-destination');
if (!globalThis.Watchlater && destination) {
  const hints = {
    local: 'The sparkle summarises in this browser and opens the sidebar on watch pages.',
    web: 'Sign in to Watchlater in this browser. The sparkle sends captions when needed and uses your web API key. ⌘-click or Ctrl-click to save only.',
    both: 'Summarise twice using your local and web keys. This can charge both accounts. Watchlater receives captions when needed. ⌘-click or Ctrl-click to save only.'
  };
  let saved = 'local';
  function renderDestination(value) {
    saved = value === 'web' || value === 'both' ? value : 'local';
    destination.value = saved;
    document.getElementById('overlay-destination-hint').textContent = hints[saved];
  }
  document.getElementById('overlay-destination-row').hidden = false;
  chrome.storage.local.get(['overlaySaveDestination'], prefs => {
    if (chrome.runtime.lastError) return showStatus('Could not load the save destination');
    renderDestination(prefs.overlaySaveDestination);
    destination.disabled = false;
  });
  destination.addEventListener('change', () => {
    destination.disabled = true;
    const value = destination.value;
    chrome.storage.local.set({overlaySaveDestination:value}, () => {
      const error = chrome.runtime.lastError;
      renderDestination(error ? saved : value);
      destination.disabled = false;
      showStatus(error ? 'Could not save the destination' : 'Save destination updated');
    });
  });
}

const queuePosition = document.getElementById('queue-position');
chrome.storage.local.get(['summariesQueuePosition'], ({summariesQueuePosition}) => {
  queuePosition.value = summariesQueuePosition === 'top' ? 'top' : 'bottom';
});
queuePosition.addEventListener('change', () => {
  const position = queuePosition.value;
  chrome.storage.local.set({summariesQueuePosition:position}, () => {
    if (chrome.runtime.lastError) queuePosition.value = position === 'top' ? 'bottom' : 'top';
    showStatus('Queue position saved');
  });
});
function bindSeconds(id,key,initial,message) {
  const input = document.getElementById(id);
  const valid = value => Number.isInteger(value) && value >= 0 && value <= 60;
  let saved = initial;
  chrome.storage.local.get([key], prefs => {
    if (valid(prefs[key])) saved = prefs[key];
    input.value = String(saved);
  });
  input.addEventListener('change', () => {
    const value = input.valueAsNumber;
    if (!valid(value)) {
      input.value = String(saved);
      return showStatus('Choose 0–60 whole seconds');
    }
    chrome.storage.local.set({[key]:value}, () => {
      if (!chrome.runtime.lastError) saved = value;
      else input.value = String(saved);
      showStatus(message);
    });
  });
}
bindSeconds('queue-delay','summariesQueueDelay',5,'Queue countdown saved');
bindSeconds('note-lookback','summariesNoteLookback',25,'Scratchpad suggestion preference saved');
const noteMode = document.getElementById('note-mode');
chrome.storage.local.get(['summariesNoteMode'], ({summariesNoteMode}) => {
  noteMode.value = summariesNoteMode === 'ai' ? 'ai' : 'local';
});
noteMode.addEventListener('change', () => {
  const mode = noteMode.value;
  chrome.storage.local.set({summariesNoteMode:mode}, () => {
    if (chrome.runtime.lastError) noteMode.value = mode === 'ai' ? 'local' : 'ai';
    showStatus('Scratchpad suggestion mode saved');
  });
});
const autoplayInput = document.getElementById("summaries-autoplay");
const autoPipInput = document.getElementById("summaries-auto-pip");
const windowPipInput = document.getElementById("summaries-window-pip");
chrome.storage.local.get(["summariesQueueAutoplay", "summariesAutoPip", "summariesWindowPip"], data => {
  const { summariesQueueAutoplay, summariesAutoPip, summariesWindowPip } = data;
  autoplayInput.checked = summariesQueueAutoplay !== false;
  autoPipInput.checked = summariesAutoPip !== false;
  windowPipInput.checked = summariesWindowPip ?? autoPipInput.checked;
});
autoplayInput.addEventListener("change", () => {
  const enabled = autoplayInput.checked;
  chrome.storage.local.set({ summariesQueueAutoplay: enabled }, () => {
    if (chrome.runtime.lastError) autoplayInput.checked = !enabled;
    showStatus("Autoplay preference saved");
  });
});
// Carry forward an existing PiP opt-out until the user chooses each setting.
autoPipInput.addEventListener("change", () =>
  chrome.storage.local.set({
    summariesAutoPip: autoPipInput.checked,
    summariesWindowPip: windowPipInput.checked
  }, () => showStatus("Summaries playback preference saved")));
windowPipInput.addEventListener("change", () =>
  saveToggle("summariesWindowPip", windowPipInput.checked, "Summaries playback preference saved"));
const closeOtherPlayersInput = document.getElementById("close-other-players");
chrome.storage.local.get(["summariesCloseOtherPlayers"], ({ summariesCloseOtherPlayers }) => {
  closeOtherPlayersInput.checked = summariesCloseOtherPlayers === true;
});
closeOtherPlayersInput.addEventListener("change", () =>
  saveToggle("summariesCloseOtherPlayers", closeOtherPlayersInput.checked, "Summaries playback preference saved"));
const transcriptInput = document.getElementById("show-transcript");
chrome.storage.local.get(["summariesShowTranscript"], ({ summariesShowTranscript }) => {
  transcriptInput.checked = summariesShowTranscript === true;
});
transcriptInput.addEventListener("change", () =>
  saveToggle("summariesShowTranscript", transcriptInput.checked, "Transcript preference saved"));

const showReaderPanelInput = document.getElementById("show-reader-panel");
chrome.storage.local.get(["showReaderPanel"], ({ showReaderPanel }) => {
  showReaderPanelInput.checked = showReaderPanel === true;
});
showReaderPanelInput.addEventListener("change", () => {
  saveToggle("showReaderPanel", showReaderPanelInput.checked, "Reader panel visibility saved");
});

const readerPanelThemeInput = document.getElementById("reader-panel-theme");
const normalizeReaderPanelTheme = value => ["light", "dark"].includes(value) ? value : "system";
chrome.storage.local.get(["readerPanelTheme"], ({ readerPanelTheme }) => {
  readerPanelThemeInput.value = normalizeReaderPanelTheme(readerPanelTheme);
});
readerPanelThemeInput.addEventListener("change", () => {
  chrome.storage.local.set({ readerPanelTheme: normalizeReaderPanelTheme(readerPanelThemeInput.value) }, () => {
    showStatus(chrome.runtime.lastError ? "Could not save appearance" : "Appearance saved");
  });
});

const launcherInput = document.getElementById("show-summaries-launcher");
const positionInput = document.getElementById("summaries-launcher-position");
const normalizeLauncherPosition = value => ["top-left", "top-right", "bottom-left", "bottom-right"].includes(value) ? value : "bottom-left";
chrome.storage.local.get(["showRecentSavesLauncher", "recentSavesLauncherPosition"], values => {
  launcherInput.checked = values.showRecentSavesLauncher !== false;
  positionInput.value = normalizeLauncherPosition(values.recentSavesLauncherPosition);
});
launcherInput.addEventListener("change", () => {
  saveToggle("showRecentSavesLauncher", launcherInput.checked, "Summaries shortcut visibility saved");
});
positionInput.addEventListener("change", () => {
  chrome.storage.local.set({ recentSavesLauncherPosition: normalizeLauncherPosition(positionInput.value) }, () => {
    showStatus(chrome.runtime.lastError ? "Could not save shortcut position" : "Summaries shortcut position saved");
  });
});

// The configured default is separate from each timer session's chosen duration.
const watchTimerDefaultInput = document.getElementById('watch-timer-default-minutes');
let watchTimerDefaultMinutes = 15;
chrome.storage.local.get(['watchTimerDefaultMinutes'], values => {
  const value = values.watchTimerDefaultMinutes;
  watchTimerDefaultMinutes = Number.isInteger(value) && value >= 1 && value <= 180 ? value : 15;
  watchTimerDefaultInput.value = String(watchTimerDefaultMinutes);
});
watchTimerDefaultInput.addEventListener('change', () => {
  const value = watchTimerDefaultInput.valueAsNumber;
  if (!Number.isInteger(value) || value < 1 || value > 180) {
    watchTimerDefaultInput.value = String(watchTimerDefaultMinutes); showStatus('Choose 1–180 whole minutes'); return;
  }
  chrome.storage.local.set({ watchTimerDefaultMinutes: value }, () => {
    if (!chrome.runtime.lastError) watchTimerDefaultMinutes = value;
    else watchTimerDefaultInput.value = String(watchTimerDefaultMinutes);
    showStatus(chrome.runtime.lastError ? 'Could not save timer default' : 'Viewing timer default saved');
  });
});
