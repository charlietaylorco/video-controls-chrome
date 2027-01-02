importScripts("x-video-download.js", "reader-core.js", "reader-watch-core.js", "reader-watch-store.js", "recent-saves-cloud.js", "sites-sync-bridge.js", "reader-service.js", "reader-watch-service.js", "reader-summary-service.js", "watch-timer-core.js", "watch-timer-service.js");

importScripts("luna-topics.js", "luna-metadata.js", "luna-insights.js", "luna-points.js", "luna-chat.js", "luna-history.js", "luna-service.js");
importScripts("backup.js");
importScripts("overlay-save.js");
const lunaStore = globalThis.MVSLuna?.storage(indexedDB, activity => {
  void chrome.runtime.sendMessage({type:'summary-activity', ...activity}).catch(() => {});
});
const luna = globalThis.MVSLuna?.create(chrome, lunaStore);

// A focused YouTube iframe can absorb the library window's blur event.
// Relay only the library's own focus state, never another tab's identity.
async function libraryFocus(query, state) {
  const url='https://watchlater-library.charlie-36f.workers.dev/summaries.html*';
  const tabs=await chrome.tabs.query({url,...query});
  for (const tab of tabs) {
    if (tab.incognito || tab.discarded) continue;
    void chrome.tabs.sendMessage(tab.id,{type:'watchlater-focus',state:state(tab)},{frameId:0}).catch(()=>{});
  }
}
chrome.tabs?.onActivated?.addListener(({windowId,tabId})=>{
  void libraryFocus({windowId,lastFocusedWindow:true},tab=>tab.id===tabId?'back':'tab').catch(()=>{});
});
chrome.windows?.onFocusChanged?.addListener(windowId=>{
  void libraryFocus({active:true},tab=>tab.windowId===windowId?'back':'window').catch(()=>{});
});

let restoring = false, activeRequests = 0;
let readerPanelService, readerWatchStore, readerWatchService, watchRevision = 0, watchAuthRevision = 0;
chrome.storage?.onChanged?.addListener((changes, area) => {
  // A restore replaces the account and its corresponding jobs together.
  if (!restoring && area === 'local' && changes.readerToken) {
    watchAuthRevision++;
    activeRequests++;
    void Promise.allSettled([readerPanelService?.invalidateAuth(), recentSavesCloud?.invalidateSource()])
      .finally(() => activeRequests--);
  }
});
const getReaderWatchStore = () => readerWatchStore ||= MVSReaderWatchStore.create({ storage: chrome.storage.local,
  notify: async videoUrl => {
    await new Promise(resolve => chrome.storage.local.set({ readerWatchChanged: { videoUrl, at: Date.now(), revision: ++watchRevision } }, resolve));
    await getRecentSavesCloud()?.dirty();
  } });
const getReaderPanelService = () => readerPanelService ||= MVSReaderSummaryService.create({ storage: chrome.storage.local, alarms: chrome.alarms,
  cachedSummary: (url, id) => getReaderWatchStore().cachedSummary(url, id),
  reader: MVSReaderService.create({ storage: chrome.storage.local, fetch, history: getReaderWatchStore() }) });
chrome.alarms?.onAlarm?.addListener(alarm => { if (!restoring && alarm.name === 'reader-summary') void getReaderPanelService().resume(); });
if (chrome.alarms) void getReaderPanelService().resume();
const getReaderWatchService = () => readerWatchService ||= MVSReaderWatchService.create({ store: getReaderWatchStore(), reader: getReaderPanelService() });

chrome.alarms?.onAlarm?.addListener(alarm => {
  if (!restoring && alarm.name === 'reader-delete-queue') void getReaderWatchService().resume();
});
if (chrome.alarms && globalThis.MVSReaderWatchService) void getReaderWatchService().resume();

const DOWNIE_PREFIX = "downie://XUOpenLink?url=";
const READER_SAVE_URL = "https://readwise.io/api/v3/save/";
const READER_SOURCE = "minimal-video-speed";
const RAINDROP_SAVED_URLS_KEY = "raindropSavedUrls";
const MAX_URL_FLAGS = 2000;
const READER_SAVED_URLS_KEY = "readerSavedUrls";
const DOWNIE_SENT_URLS_KEY = "downieSentUrls";
const FEED_URL = chrome.runtime.getURL("feed.html");
const WATCH_URL = chrome.runtime.getURL("watch.html");
const SUMMARIES_URL = chrome.runtime.getURL("summaries.html");
const SUMMARY_SIDEBAR_URL = chrome.runtime.getURL("summary-sidebar.html");
let viewingTimerService;
const getViewingTimerService = () => viewingTimerService ||= MVSWatchTimerService.create({ storage: chrome.storage.local, alarms: chrome.alarms });
chrome.alarms?.onAlarm?.addListener(alarm => { if (!restoring && alarm.name === 'watch-viewing-timer') void getViewingTimerService().handle({ action: 'get' }); });
if (chrome.alarms && globalThis.MVSWatchTimerService) void getViewingTimerService().handle({ action: 'get' });
let recentSavesCloud, sitesSyncBridge;
const getSitesSyncBridge = () => sitesSyncBridge ||= globalThis.MVSSitesSyncBridge?.create({ chrome });
const getRecentSavesCloud = () => recentSavesCloud ||= globalThis.MVSRecentSavesCloud?.create({ storage: chrome.storage.local,
  store: getReaderWatchStore(), fetch: globalThis.MVSSitesSyncBridge ? getSitesSyncBridge().request : async () => { throw Object.assign(new Error('sign_in_required'), { code: 'sign_in_required' }); }, permissions: chrome.permissions, alarms: chrome.alarms });
if (globalThis.MVSRecentSavesCloud && chrome.storage?.local) {
  void getRecentSavesCloud().resume();
  chrome.alarms?.onAlarm?.addListener(alarm => { if (!restoring && alarm.name === MVSRecentSavesCloud.ALARM) void getRecentSavesCloud().resume(); });
}
let openingSummaries;
const openSummaries = sourceTab => {
  if (sourceTab?.incognito) return Promise.resolve({ ok: false, code: "private_context" });
  if (openingSummaries) return openingSummaries;
  openingSummaries = new Promise(resolve => {
    const finish = ok => resolve(ok ? { ok: true } : { ok: false, code: "runtime_error" });
    const create = () => {
      const options = { url: SUMMARIES_URL };
      if (Number.isInteger(sourceTab?.windowId) && sourceTab.windowId >= 0) options.windowId = sourceTab.windowId;
      try { chrome.tabs.create(options, tab => finish(!chrome.runtime.lastError && Boolean(tab))); } catch { finish(false); }
    };
    const matches = tab => Number.isInteger(tab?.id) && tab.id >= 0 && tab.url === SUMMARIES_URL && !tab.pendingUrl && !tab.incognito;
    try {
      chrome.tabs.query({}, tabs => {
        if (chrome.runtime.lastError) { create(); return; }
        const candidates = (tabs || []).filter(matches);
        const match = candidates.find(tab => tab.windowId === sourceTab?.windowId) || candidates.find(tab => tab.active) || candidates[0];
        if (!match) { create(); return; }
        chrome.tabs.get(match.id, current => {
          if (chrome.runtime.lastError || !matches(current)) { create(); return; }
          chrome.tabs.update(current.id, { active: true }, activated => {
            if (chrome.runtime.lastError || !activated) { create(); return; }
            if (Number.isInteger(activated.windowId) && chrome.windows?.update) {
              chrome.windows.update(activated.windowId, { focused: true }, () => { void chrome.runtime.lastError; finish(true); });
            } else finish(true);
          });
        });
      });
    } catch { create(); }
  }).finally(() => { openingSummaries = null; });
  return openingSummaries;
};

const isHttpUrl = (value) => {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
};
const YOUTUBE_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"];
const isYouTubeHost = (url) =>
  url.protocol === "https:" && !url.port && YOUTUBE_HOSTS.includes(url.hostname);
const isYouTubeWatchUrl = (url) =>
  isYouTubeHost(url) &&
  url.pathname === "/watch" &&
  Boolean(url.searchParams.get("v"));
const isYouTubeEmbedUrl = (url) =>
  isYouTubeHost(url) && /^\/embed\/[^/]+/.test(url.pathname);
const isYouTubeChannelPageUrl = (value) => {
  if (!isHttpUrl(value)) {
    return false;
  }

  try {
    const url = new URL(value);

    if (!isYouTubeHost(url)) {
      return false;
    }

    return /^(\/@[^/]+|\/channel\/[^/]+|\/c\/[^/]+|\/user\/[^/]+)(\/.*)?$/.test(url.pathname);
  } catch {
    return false;
  }
};
const isYouTubeVideoPageUrl = (value) => {
  if (!isHttpUrl(value)) {
    return false;
  }

  try {
    const url = new URL(value);
    return (
      isYouTubeWatchUrl(url) ||
      isYouTubeEmbedUrl(url) ||
      (isYouTubeHost(url) && /^\/(shorts|live)\/[^/]+/.test(url.pathname))
    );
  } catch {
    return false;
  }
};
const isPreferredVideoPageUrl = (value) => {
  if (!isHttpUrl(value)) {
    return false;
  }

  try {
    const url = new URL(value);

    if (url.protocol === "https:" && !url.port &&
        ["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"].includes(url.hostname) &&
        /^\/i\/broadcasts\/[A-Za-z0-9]{1,32}\/?$/.test(url.pathname)) {
      return true;
    }

    if (isYouTubeWatchUrl(url)) {
      return true;
    }

    return (
      ["youtu.be", "www.youtu.be"].includes(url.hostname) ||
      isYouTubeEmbedUrl(url) ||
      (isYouTubeHost(url) && /^\/(shorts|live)\/[^/]+/.test(url.pathname))
    );
  } catch {
    return false;
  }
};

const encodeDownieActionUrl = (url) =>
  `${DOWNIE_PREFIX}${encodeURI(url).replaceAll("&", "%26").replaceAll("#", "%23")}`;

const decodeHtml = (value) =>
  String(value || "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

const decodeJsonText = (value) =>
  String(value || "")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\")
    .replace(/\\u0026/g, "&")
    .replace(/\\u003d/g, "=")
    .replace(/\\u002f/g, "/");

const sanitizeAuthor = (value) => {
  const author = String(value || "").trim().replace(/\s+-\s+YouTube$/i, "");

  if (!author) {
    return undefined;
  }

  if (/^(https?:\/\/)?(www\.)?youtube\.com\/?$/i.test(author) || /^youtube\.com$/i.test(author)) {
    return undefined;
  }

  return author;
};

const extractYouTubeMetadata = (html) => {
  if (!html) {
    return {};
  }

  const authorPatterns = [
    /"ownerChannelName":"([^"]+)"/,
    /"channelName":"([^"]+)"/,
    /<span[^>]+itemprop="author"[\s\S]*?<link[^>]+itemprop="name"[^>]+content="([^"]+)"/i,
    /<link[^>]+itemprop="name"[^>]+content="([^"]+)"/i
  ];
  const titlePatterns = [
    /<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i,
    /<title>([^<]+)<\/title>/i
  ];

  let author = null;
  for (const pattern of authorPatterns) {
    const match = html.match(pattern);

    if (match?.[1]) {
      author = sanitizeAuthor(decodeHtml(decodeJsonText(match[1])));
      if (author) {
        break;
      }
    }
  }

  let title = null;
  for (const pattern of titlePatterns) {
    const match = html.match(pattern);

    if (match?.[1]) {
      title = decodeHtml(decodeJsonText(match[1])).replace(/\s+-\s+YouTube$/i, "").trim();
      if (title) {
        break;
      }
    }
  }

  return { author, title };
};

const extractYouTubeChannelAuthor = (html) => {
  if (!html) {
    return undefined;
  }

  const patterns = [
    /"channelMetadataRenderer":\{"title":"([^"]+)"/,
    /<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i,
    /<title>([^<]+)<\/title>/i
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);

    if (match?.[1]) {
      const author = sanitizeAuthor(decodeHtml(decodeJsonText(match[1])));

      if (author) {
        return author;
      }
    }
  }

  return undefined;
};

const fetchHtml = async (url) => {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15000),
    redirect: "error",
    headers: {
      Accept: "text/html,application/xhtml+xml"
    }
  });

  if (!response.ok) {
    return null;
  }

  return response.text();
};

const enrichYouTubeMetadata = async (targetUrl, pageUrl, metadata) => {
  const normalizedMetadata = {
    title: metadata?.title || undefined,
    author: sanitizeAuthor(metadata?.author)
  };

  if (!isYouTubeVideoPageUrl(targetUrl) || (normalizedMetadata.author && normalizedMetadata.title)) {
    return normalizedMetadata;
  }

  try {
    let author = normalizedMetadata.author;

    if (!author && isYouTubeChannelPageUrl(pageUrl)) {
      const channelHtml = await fetchHtml(pageUrl);
      author = extractYouTubeChannelAuthor(await channelHtml);
    }

    const html = await fetchHtml(targetUrl);

    if (!html) {
      return {
        title: normalizedMetadata.title,
        author
      };
    }

    const extracted = extractYouTubeMetadata(await html);

    return {
      title: normalizedMetadata.title || extracted.title || undefined,
      author: author || sanitizeAuthor(extracted.author) || undefined
    };
  } catch {
    return normalizedMetadata;
  }
};

const normalizeTargetUrl = (value) => {
  if (!isHttpUrl(value)) {
    return value;
  }

  try {
    const url = new URL(value);

    if (["youtu.be", "www.youtu.be"].includes(url.hostname)) {
      const videoId = url.pathname.replace(/^\/+/, "").split("/")[0];

      if (videoId) {
        return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
      }
    }

    if (isYouTubeWatchUrl(url)) {
      const videoId = url.searchParams.get("v");

      if (videoId) {
        url.search = "";
        url.hash = "";
        url.searchParams.set("v", videoId);
      }

      return url.toString();
    }

    if (isYouTubeEmbedUrl(url)) {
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

const getSavedUrlKeys = (value) => {
  const normalized = normalizeTargetUrl(value);

  if (!isHttpUrl(normalized)) {
    return [];
  }

  const keys = new Set([normalized]);

  try {
    const url = new URL(normalized);
    url.hash = "";
    keys.add(url.toString());
  } catch {
    // Keep the normalized value above.
  }

  return Array.from(keys);
};

// Only the worker writes URL flags. Serialize each destination's local
// read/modify/write cycle without blocking parallel network requests.
const readFlags = key => new Promise((resolve, reject) => {
  chrome.storage.local.get({ [key]: {} }, data => {
    if (chrome.runtime.lastError) return reject(new Error("storage_error"));
    const flags = data[key];
    resolve(flags && typeof flags === "object" && !Array.isArray(flags) ? flags : {});
  });
});

const updatedFlags = async (key, ...urls) => {
  const now = Date.now();
  const added = Object.fromEntries(urls.flatMap(getSavedUrlKeys).map(url => [url, now]));
  const previous = await readFlags(key);
  const entries = Object.entries(previous)
    .filter(([url, at]) => !Object.hasOwn(added, url) && isHttpUrl(url) && Number.isFinite(Number(at)))
    .sort((a, b) => Number(b[1]) - Number(a[1]));
  return { ...added, ...Object.fromEntries(entries.slice(0, MAX_URL_FLAGS - Object.keys(added).length)) };
};

const destinationFlags = key => {
  let pending = Promise.resolve();
  const mark = url => {
    const write = pending.then(async () => {
      const flags = await updatedFlags(key, url);
      await new Promise((resolve, reject) => chrome.storage.local.set({ [key]: flags }, () => {
        if (chrome.runtime.lastError) reject(new Error("storage_error"));
        else resolve();
      }));
    });
    pending = write.catch(() => {});
    return write;
  };
  const has = async url => {
    await pending;
    const flags = await readFlags(key);
    return getSavedUrlKeys(url).some(entry => Boolean(flags[entry]));
  };
  return { mark, has };
};

const raindropFlags = destinationFlags(RAINDROP_SAVED_URLS_KEY);
const downieFlags = destinationFlags(DOWNIE_SENT_URLS_KEY);

// A failed local indicator must never invite a second remote save or handoff.
const confirmDestination = async (flags, url, sendResponse) => {
  try {
    await flags.mark(url);
    sendResponse({ ok: true, url });
  } catch {
    sendResponse({ ok: true, url, stateWarning: true });
  }
};

const pickTargetUrl = (message, sender) => {
  const pageUrl = message?.pageUrl;
  if (isPreferredVideoPageUrl(pageUrl)) {
    return normalizeTargetUrl(pageUrl);
  }

  const directVideoUrl = message?.videoUrl;
  if (isHttpUrl(directVideoUrl)) {
    return normalizeTargetUrl(directVideoUrl);
  }

  if (isHttpUrl(pageUrl)) {
    return normalizeTargetUrl(pageUrl);
  }

  if (isHttpUrl(sender?.url)) {
    return normalizeTargetUrl(sender.url);
  }

  if (isHttpUrl(sender?.tab?.url)) {
    return normalizeTargetUrl(sender.tab.url);
  }

  return null;
};

function handleRequest(message, sender, sendResponse) {
  // A recent interaction with the library can reach its nested YouTube
  // player via extension messaging. Route only within the requesting tab.
  if (message?.type === 'watchlater-pip-request' || message?.type === 'watchlater-pip-activate') {
    const library = /^https:\/\/watchlater-library\.charlie-36f\.workers\.dev\/summaries\.html(?:[?#]|$)/;
    if (sender.id !== chrome.runtime.id || !library.test(sender.tab?.url) || sender.tab.incognito ||
        sender.documentLifecycle && sender.documentLifecycle !== 'active') return;
    if (message.type === 'watchlater-pip-request' && sender.frameId > 0 && sender.documentId &&
        sender.url?.startsWith('https://www.youtube.com/embed/')) {
      void chrome.tabs.sendMessage(sender.tab.id,{type:message.type,player:sender.documentId},{frameId:0}).catch(()=>{});
    } else if (message.type === 'watchlater-pip-activate' && sender.frameId === 0 && library.test(sender.url) &&
        typeof message.player === 'string' && message.player) {
      void chrome.tabs.sendMessage(sender.tab.id,{type:message.type},{documentId:message.player}).catch(()=>{});
    }
    return;
  }
  if (message?.type?.startsWith('luna-') && message.type !== 'luna-changed') {
    luna.handle(message, sender, globalThis.MVSOverlaySave).then(sendResponse, () => sendResponse({ error: 'storage' }));
    return true;
  }
  if (message?.type === 'recent-saves-cloud') {
    const trusted = sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url === chrome.runtime.getURL('watch-settings.html') &&
      (sender.frameId === undefined || sender.frameId === 0) && (!sender.documentLifecycle || sender.documentLifecycle === 'active');
    if (!trusted || !getRecentSavesCloud()) { sendResponse({ ok: false, code: 'invalid_sender' }); return undefined; }
    getRecentSavesCloud().handle(message).then(sendResponse); return true;
  }
  if (message?.type === 'viewing-timer') {
    const active = sender.id === chrome.runtime.id && (sender.frameId === undefined || sender.frameId === 0) &&
      (!sender.documentLifecycle || sender.documentLifecycle === 'active');
    const controls = sender.url === WATCH_URL || sender.url === SUMMARIES_URL;
    const reminder = Boolean(MVSReaderCore.youtubeOrigin(sender.url)) && ['get', 'expire', 'dismiss'].includes(message.action);
    if (!active || (!controls && !reminder)) { sendResponse({ ok: false, code: 'invalid_sender' }); return undefined; }
    getViewingTimerService().handle(message).then(sendResponse); return true;
  }
  const cardAction = message?.type === "watch-card-action";
  if (cardAction) {
    const target = MVSReaderCore.canonical(message.pageUrl);
    const summaries = sender.url === SUMMARIES_URL || sender.url === SUMMARY_SIDEBAR_URL;
    const reader = summaries && message.action === "reader";
    if (sender.id !== chrome.runtime.id || (sender.url !== WATCH_URL && !summaries) ||
        (sender.frameId !== undefined && sender.frameId !== 0) ||
        (sender.documentLifecycle && sender.documentLifecycle !== "active") ||
        !target || (!reader && !["raindrop", "downie"].includes(message.action))) {
      sendResponse({ ok: false, code: "invalid_request" }); return undefined;
    }
    // Reuse the established transports; the extension page never reads tokens.
    message = reader ? {
      type: "save-to-reader", pageUrl: target, openExisting: message.openExisting === true,
      title: typeof message.title === "string" ? message.title.slice(0, 500) : undefined,
      author: typeof message.author === "string" ? message.author.slice(0, 200) : undefined
    } : { type: message.action === "raindrop" ? "save-to-raindrop" : "open-in-downie", pageUrl: target };
  }
  if (message?.type === "open-summaries") {
    if (sender.id !== chrome.runtime.id) { sendResponse({ ok: false, code: "invalid_sender" }); return undefined; }
    openSummaries(sender.tab).then(sendResponse); return true;
  }
  if (typeof message?.type === "string" && message.type.startsWith("watch-list-")) {
    const trusted = sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL("watch.html") &&
      (sender.frameId === undefined || sender.frameId === 0) && (!sender.documentLifecycle || sender.documentLifecycle === "active");
    if (!trusted) { sendResponse({ ok: false, code: "invalid_sender" }); return undefined; }
    const authRevision = watchAuthRevision;
    const scope = `${sender.documentId || String(sender.tab?.id ?? "watch-page")}:${authRevision}`;
    const isCurrent = () => authRevision !== watchAuthRevision ? Promise.resolve(false) : !Number.isInteger(sender.tab?.id) ? Promise.resolve(trusted) : new Promise(resolve => {
      try { chrome.tabs.get(sender.tab.id, tab => resolve(!chrome.runtime.lastError && tab?.url === chrome.runtime.getURL("watch.html") && !tab.pendingUrl)); }
      catch { resolve(false); }
    });
    getReaderWatchService().handle(message, { scope, isCurrent }).then(sendResponse);
    return true;
  }
  if (["reader-card-get", "reader-card-delete"].includes(message?.type)) {
    const origin = MVSReaderCore.youtubeOrigin(sender.url);
    const page = MVSReaderCore.pageKey(message.pageUrl), target = MVSReaderCore.canonical(message.targetUrl);
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || !origin ||
        !page || !target || typeof message.lease !== "string" || !/^[\w-]{1,100}$/.test(message.lease) ||
        (sender.documentLifecycle && sender.documentLifecycle !== "active")) {
      sendResponse({ ok: false, code: "invalid_sender" }); return undefined;
    }
    // Card targets deliberately differ from the active watch URL. A dedicated
    // isolated-world challenge binds the request to a still-live, unchanged card.
    const isCurrent = () => new Promise(resolve => {
      try {
        chrome.tabs.get(sender.tab.id, tab => {
          if (chrome.runtime.lastError || tab?.id !== sender.tab.id || MVSReaderCore.youtubeOrigin(tab.url) !== origin ||
              MVSReaderCore.pageKey(tab.url) !== page || (tab.pendingUrl && MVSReaderCore.pageKey(tab.pendingUrl) !== page)) {
            resolve(false); return;
          }
          const options = sender.documentId ? { documentId: sender.documentId } : { frameId: 0 };
          chrome.tabs.sendMessage(sender.tab.id, { type: "reader-card-validate", lease: message.lease, pageUrl: page, targetUrl: target }, options,
            reply => resolve(!chrome.runtime.lastError && reply?.ok === true && reply.lease === message.lease && reply.pageUrl === page && reply.targetUrl === target));
        });
      } catch { resolve(false); }
    });
    getReaderPanelService().handle(message, { isCurrent, scope: [sender.tab.id, sender.documentId || "", message.lease] }).then(sendResponse);
    return true;
  }
  if (["reader-panel-get", "reader-panel-save-note", "reader-panel-delete", "reader-panel-move"].includes(message?.type)) {
    const origin = MVSReaderCore.youtubeOrigin(sender.url);
    const target = MVSReaderCore.canonical(message.pageUrl);
    if (sender.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id) || sender.frameId !== 0 ||
        !origin || !target || (sender.documentLifecycle && sender.documentLifecycle !== "active")) {
      sendResponse({ ok: false, code: "invalid_sender" });
      return undefined;
    }
    // A content-script context can retain its original URL through YouTube SPA
    // navigation (including Home -> video). Use current browser-owned tab data,
    // not sender.url or the sender.tab snapshot, for video identity. Recheck at
    // each API request, including after queued work and before note/delete writes.
    const isCurrent = () => new Promise(resolve => {
      try {
        chrome.tabs.get(sender.tab.id, tab => resolve(!chrome.runtime.lastError && tab?.id === sender.tab.id &&
          MVSReaderCore.youtubeOrigin(tab.url) === origin && MVSReaderCore.canonical(tab.url) === target &&
          (!tab.pendingUrl || MVSReaderCore.canonical(tab.pendingUrl) === target)));
      } catch { resolve(false); }
    });
    getReaderPanelService().handle(message, { isCurrent, scope: [sender.tab.id, sender.documentId || ""] }).then(sendResponse);
    return true;
  }

  if (message?.type === "download-x-video") {
    if (sender.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id) ||
        !XVideoDownload.isXPage(sender.url)) {
      sendResponse({ ok: false, code: "invalid_sender" });
      return undefined;
    }
    XVideoDownload.start(message.variants, message.metadata).then(sendResponse, (error) => {
      const codes = ["no_mp4", "ambiguous_video", "invalid_mp4", "fragmented_mp4", "encrypted_mp4",
        "no_video", "no_audio", "access_denied", "range_failed", "changed_file", "metadata_too_large",
        "verification_timeout", "network_failed", "save_failed"];
      sendResponse({ ok: false, code: codes.includes(error?.message) ? error.message : "download_failed" });
    });
    return true;
  }

  if (message?.type === "open-reader-url") {
    const targetUrl = normalizeTargetUrl(message?.url);

    if (!isHttpUrl(targetUrl)) {
      sendResponse({ ok: false, code: "invalid_url" });
      return undefined;
    }

    chrome.tabs.create({ url: targetUrl }, () => {
      sendResponse({
        ok: !chrome.runtime.lastError,
        error: chrome.runtime.lastError?.message
      });
    });

    return true;
  }

  if (message?.type === "get-raindrop-save-state") {
    const targetUrl = normalizeTargetUrl(message?.pageUrl);
    raindropFlags.has(targetUrl).then(saved => sendResponse({ ok: true, saved, url: targetUrl }),
      () => sendResponse({ ok: false, code: "storage_error" }));
    return true;
  }

  if (message?.type === "save-to-raindrop") {
    const targetUrl = normalizeTargetUrl(message?.pageUrl);
    if (!isYouTubeVideoPageUrl(targetUrl)) {
      sendResponse({ ok: false, code: "invalid_url" });
      return undefined;
    }
    chrome.storage.local.get({ raindropToken: "", raindropTags: [], raindropCollectionId: -1 }, async (config) => {
      if (chrome.runtime.lastError) {
        sendResponse({ ok: false, code: "save_failed" });
        return;
      }
      const { raindropToken, raindropTags, raindropCollectionId } = config;
      if (typeof raindropToken !== "string" || !raindropToken.trim()) {
        sendResponse({ ok: false, code: "missing_token" });
        return;
      }
      const tags = [...new Set((Array.isArray(raindropTags) ? raindropTags : [])
        .filter(tag => typeof tag === "string").map(tag => tag.trim()).filter(Boolean))];
      const collectionId = Number.isSafeInteger(raindropCollectionId) && raindropCollectionId > 0 ? raindropCollectionId : -1;
      try {
        const response = await fetch("https://api.raindrop.io/rest/v1/raindrop", {
          method: "POST",
          signal: AbortSignal.timeout(15000),
          redirect: "error",
          headers: { Authorization: `Bearer ${raindropToken.trim()}`, "Content-Type": "application/json" },
          body: JSON.stringify({ link: targetUrl, collection: { $id: collectionId }, pleaseParse: {}, ...(tags.length ? { tags } : {}) })
        });
        if (!response.ok) {
          sendResponse({ ok: false, code: [401, 403].includes(response.status) ? "unauthorized" : "save_failed" });
          return;
        }
        const data = await response.json();
        if (data.result === true) await confirmDestination(raindropFlags, targetUrl, sendResponse);
        else sendResponse({ ok: false, url: targetUrl });
      } catch {
        sendResponse({ ok: false, code: "save_failed", uncertain: true });
      }
    });
    return true;
  }

  if (message?.type === "open-in-downie") {
    const tabId = sender?.tab?.id;
    const targetUrl = pickTargetUrl(message, sender);

    if (cardAction) {
      // A protocol handoff must not replace the video grid. A successful
      // tabs callback confirms handoff only, not app installation/download.
      const options = { url: encodeDownieActionUrl(targetUrl), active: false };
      if (Number.isInteger(tabId)) options.openerTabId = tabId;
      if (Number.isInteger(sender.tab?.windowId)) options.windowId = sender.tab.windowId;
      try {
        chrome.tabs.create(options, async tab => {
          if (chrome.runtime.lastError || !tab) { sendResponse({ ok: false, code: "launch_failed" }); return; }
          await confirmDestination(downieFlags, targetUrl, sendResponse);
        });
      } catch { sendResponse({ ok: false, code: "launch_failed" }); }
      return true;
    }

    if (!Number.isInteger(tabId) || !targetUrl) {
      sendResponse({ ok: false });
      return undefined;
    }

    chrome.tabs.update(tabId, { url: encodeDownieActionUrl(targetUrl) }, async () => {
      if (chrome.runtime.lastError) {
        sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }

      await confirmDestination(downieFlags, targetUrl, sendResponse);
    });

    return true;
  }

  if (message?.type !== "save-to-reader") {
    if (message?.type === "get-reader-save-state") {
      const targetUrl = normalizeTargetUrl(message?.pageUrl || sender?.tab?.url);

      getReaderPanelService().savedState(targetUrl).then(state => sendResponse({ ok: true, ...state }),
        () => sendResponse({ ok: false, code: "storage_error" }));

      return true;
    }

    if (message?.type === "get-downie-sent-state") {
      const targetUrl = pickTargetUrl(message, sender);

      downieFlags.has(targetUrl).then(sent => sendResponse({ ok: true, sent, url: targetUrl }),
        () => sendResponse({ ok: false, code: "storage_error" }));

      return true;
    }

    if (message?.type === "open-options") {
      chrome.runtime.openOptionsPage();
    }

    return undefined;
  }

  const targetUrl = normalizeTargetUrl(message?.pageUrl || sender?.tab?.url);

  chrome.storage.local.get({ readerToken: "" }, async (config) => {
    if (chrome.runtime.lastError) {
      sendResponse({ ok: false, code: "storage_error" });
      return;
    }
    const { readerToken } = config;
    if (!targetUrl || !isHttpUrl(targetUrl) || !isYouTubeVideoPageUrl(targetUrl)) {
      sendResponse({ ok: false, code: "invalid_url" });
      return;
    }

    if (!readerToken) {
      sendResponse({ ok: false, code: "missing_token" });
      return;
    }

    try {
      // Finish the one-time import of old Reader flags before publishing new ones.
      try { await getReaderWatchStore().ready(); } catch { /* Reader saves still work without local history. */ }
      const metadata = await enrichYouTubeMetadata(targetUrl, sender?.tab?.url, {
        title: message?.title || undefined,
        author: message?.author || undefined
      });
      // Only the standalone feed adds entries to the old Reader library.
      const fromFeed = sender.id === chrome.runtime.id && sender.url === FEED_URL && sender.frameId === 0;
      if (fromFeed && MVSReaderCore.canonical(message.durationVideoUrl) === MVSReaderCore.canonical(targetUrl)) {
        metadata.durationVideoUrl = MVSReaderCore.canonical(targetUrl);
        metadata.durationSeconds = MVSReaderCore.durationSeconds(message.durationSeconds);
        metadata.durationIsLive = message.durationIsLive === true;
      }

      const response = await fetch(READER_SAVE_URL, {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        redirect: "error",
        headers: {
          Authorization: `Token ${readerToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          url: targetUrl,
          saved_using: READER_SOURCE,
          title: metadata.title,
          author: metadata.author
        })
      });

      if (!response.ok) {
        sendResponse({ ok: false, code: "reader_error", status: response.status });
        return;
      }

      let result = null;

      try {
        const rawBody = await response.text();
        result = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        result = null;
      }

      // Publish the delay before saved flags can provoke an open surface's read.
      let existingSummary = false;
      if (fromFeed) {
        try { existingSummary = Boolean(await getReaderWatchStore().cachedSummary(MVSReaderCore.canonical(targetUrl), result?.id)); } catch { /* optional cache */ }
      }
      try { await getReaderPanelService().recordSave(targetUrl, result?.id, { alreadyExists: response.status === 200, existingSummary }); } catch { /* optional summary refresh */ }
      // Publish the saved flag, identity and cleared deletion marker together.
      // Never retry a failed local write outside Reader's deletion queue.
      let stateWarning = false;
      try {
        await getReaderPanelService().remember(targetUrl, result?.id,
          () => updatedFlags(READER_SAVED_URLS_KEY, targetUrl, result?.url));
      } catch { stateWarning = true; }
      let historyWarning = false;
      if (fromFeed) {
        try { await getReaderWatchStore().recordSave(MVSReaderCore.canonical(targetUrl), result?.id, metadata, { openExisting: message.openExisting === true }); }
        catch { historyWarning = true; }
      }

      sendResponse({
        ok: true,
        url: result?.url || targetUrl,
        alreadyExists: response.status === 200,
        historyWarning,
        stateWarning
      });
    } catch (error) {
      sendResponse({ ok: false, code: "network_error", error: String(error) });
    }
  });

  return true;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (restoring) {
    respond({ ok:false, error:'storage', code:'restoring' });
    return;
  }
  let waiting = true, keepChannelOpen;
  activeRequests++;
  const finish = () => {
    if (waiting) activeRequests--;
    waiting = false;
  };
  try {
    keepChannelOpen = handleRequest(message, sender, reply => { finish(); respond(reply); });
    return keepChannelOpen;
  } finally {
    if (!keepChannelOpen) finish();
  }
});

chrome.action?.onClicked?.addListener(tab => {
  void openSummaries(tab);
});
chrome.commands?.onCommand.addListener((command, tab) => {
  if (command === 'open-summaries') void openSummaries(tab);
});

// Transfer files directly between Settings and this worker. No backup payload,
// password or database handle travels on the content-script message channel.
let backupRunning = false;
globalThis.addEventListener?.('message', event => {
  const port = event.ports[0];
  if (!port || event.data?.type !== 'profile-backup' || event.source?.frameType !== 'top-level' ||
      event.source.url.split('#')[0] !== chrome.runtime.getURL('options.html')) return;
  if (backupRunning) { port.postMessage({code:'busy'}); port.close(); return; }
  backupRunning = true;
  event.waitUntil(runBackup(event.data).then(result => port.postMessage({ok:true, ...result}),
    error => port.postMessage({code:typeof error?.code === 'string' ? error.code : 'storage'}))
    .finally(() => { backupRunning = false; port.close(); }));
});

async function runBackup({action, file, password, withTokens, confirmed}) {
  const { capture, describe, restore, encrypt, decrypt } = MVSBackup;
  if (action === 'preview') return {info:describe(await decrypt(file, password))};
  if (action !== 'export' && action !== 'restore') throw Error('invalid action');
  const profile = async () => ({
    storage:chrome.storage, version:chrome.runtime.getManifest().version,
    luna:await lunaStore.open(), reader:await getReaderWatchStore().open()
  });
  if (action === 'export') {
    const data = await capture(await profile(), withTokens === true);
    return {file:await encrypt(data, password), info:describe(data)};
  }
  const data = await decrypt(file, password);
  const info = describe(data);
  if (JSON.stringify(info) !== JSON.stringify(confirmed)) throw {code:'invalid_backup'};
  // Other extension views can flush old notes, playback and queue state on
  // close. Let the user finish those edits before replacing the profile.
  if (!await luna.ready) throw {code:'storage'};
  const views = await chrome.runtime.getContexts({contextTypes:['TAB','SIDE_PANEL']});
  if (views.length > 1) throw {code:'open_views'};
  if (activeRequests || luna.busy || readerPanelService?.busy || readerWatchService?.busy ||
      recentSavesCloud?.busy) throw {code:'busy'};
  restoring = true;
  let restored = false, restart = false;
  try {
    readerPanelService?.pause();
    readerWatchService?.pause();
    await restore(await profile(), data);
    restored = true;
  } finally {
    try {
      watchAuthRevision++;
      lunaStore.clearTranscriptCache();
      readerWatchStore?.resetMigration();
      const {readerSummaryJobs, readerDeleteQueue} = await chrome.storage.local.get(['readerSummaryJobs','readerDeleteQueue']);
      readerPanelService?.reload(readerSummaryJobs || {});
      readerWatchService?.reload(readerDeleteQueue || {});
      await getViewingTimerService().handle({action:'get'});
      await recentSavesCloud?.dirty();
      if (restored) await luna.resumeJobs();
    } catch {
      // Failure to resume background work must not mask the restore result.
      restart = true;
    } finally {
      restoring = false;
    }
  }
  return {info, restart};
}
