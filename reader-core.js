/* Shared identity and draft rules. No Reader credentials or page HTML. */
(() => {
  if (globalThis.MVSReaderCore) return;
  const youtubeOrigin = (value) => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
        ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(u.hostname) ? u.origin : null;
    } catch { return null; }
  };
  // Only a single-video embed identifies which save a child frame may access.
  const youtubeEmbed = value => {
    const id = /^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})\/?(?:[?#]|$)/.exec(value)?.[1];
    return id && id !== 'videoseries' && id !== 'live_stream' ? 'https://www.youtube.com/watch?v=' + id : null;
  };
  const canonical = (value) => {
    try {
      const u = new URL(value);
      if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
      let id;
      if (['youtu.be', 'www.youtu.be'].includes(u.hostname)) id = u.pathname.match(/^\/([\w-]{1,100})\/?$/)?.[1];
      else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(u.hostname)) {
        if (u.pathname === '/watch') id = u.searchParams.get('v');
        else id = u.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)\/?$/)?.[1];
      }
      return id && /^[\w-]{1,100}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
    } catch { return null; }
  };
  const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
  // A confirmed deletion overrides stale save flags until a different document replaces it.
  const readerSaveState = (mapped, marker, flagged) => {
    const newer = validId(mapped?.id) && mapped.id !== marker?.id && mapped.at >= (marker?.at || 0);
    const deleted = validId(marker?.id) && !newer;
    return { saved: !deleted && (validId(mapped?.id) || flagged), deleted };
  };
  const pageKey = value => youtubeOrigin(value) ? new URL(value).href : null;
  const readerUrl = (id) => validId(id) ? `https://read.readwise.io/read/${id}` : null;
  const locations = Object.freeze({ later: 'Later', shortlist: 'Shortlist', archive: 'Archive' });
  const locationLabel = value => Object.hasOwn(locations, value) ? locations[value]
    : value === 'new' ? 'Inbox / New' : value === 'feed' ? 'Feed' : value === 'inbox' ? 'Inbox' : value ? `Other: ${value}` : 'Location unknown';
  const rateLimitMessage = (response, now = Date.now()) => {
    const source = response.rateLimitSource === 'local' ? 'Extension' : response.rateLimitSource === 'reader' ? 'Reader' : 'Request';
    return `${source} rate limit reached. Try again after ${new Date(response.retryAt || now + 60000).toLocaleTimeString()}.`;
  };
  const durationSeconds = value => typeof value === 'number' && Number.isFinite(value) && value > 0 && Number.isSafeInteger(Math.round(value))
    ? Math.max(1, Math.round(value)) : null;
  const formatVideoDuration = value => {
    const seconds = durationSeconds(value);
    if (!seconds) return '';
    const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
    return `${hours ? `${hours}:${String(minutes).padStart(2, '0')}` : Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  };
  const summaryMessage = state => state?.summaryState === 'pending' || state?.status === 'pending'
    ? 'Reader is preparing your summary. It will appear here automatically when ready.'
    : 'Summary is not ready yet. Automatic checks have finished. Refresh later to check Reader.';
  const cleanDocument = (doc, videoUrl) => {
    if (!doc || !validId(doc.id) || doc.is_deleted || doc.parent_id || canonical(doc.source_url) !== videoUrl) return null;
    const tags = Array.isArray(doc.tags) ? doc.tags : Object.entries(doc.tags || {}).map(([key, tag]) =>
      typeof tag?.name === 'string' ? tag.name : key);
    return { id: doc.id, videoUrl, url: readerUrl(doc.id), title: typeof doc.title === 'string' ? doc.title : '',
      author: typeof doc.author === 'string' ? doc.author : '',
      summary: typeof doc.summary === 'string' ? doc.summary : '',
      notes: typeof doc.notes === 'string' ? doc.notes : '',
      readingProgress: typeof doc.reading_progress === 'number' && Number.isFinite(doc.reading_progress) && doc.reading_progress >= 0 && doc.reading_progress <= 1 ? doc.reading_progress : null,
      location: typeof doc.location === 'string' ? doc.location : '',
      tags: doc.tags && typeof doc.tags === 'object' ? tags.filter(tag => typeof tag === 'string').slice(0, 100) : null,
      updatedAt: typeof doc.updated_at === 'string' ? doc.updated_at : '' };
  };
  const draft = () => ({ doc: null, value: '', base: '', dirty: false, conflict: null, busy: false, request: 0 });
  const edit = (state, value) => { state.value = value; state.dirty = value !== state.base; };
  const receive = (state, doc) => {
    // A replacement document must never silently inherit a draft for a deleted one.
    if (state.dirty && (state.doc?.id !== doc.id || state.base !== doc.notes)) state.conflict = doc;
    else if (!state.dirty) { state.value = doc.notes; state.base = doc.notes; state.conflict = null; }
    state.doc = doc;
  };
  const saved = (state, sent) => {
    state.base = sent;
    state.doc = { ...state.doc, notes: sent };
    state.dirty = state.value !== sent;
    state.conflict = null;
  };
  const removed = (state, id) => {
    if (state.doc?.id !== id) return false;
    state.doc = null; state.conflict = null;
    // Keep dirty text, including edits made while deletion was in flight. A later
    // replacement document must go through receive()'s explicit conflict review.
    if (!state.dirty) state.value = state.base = '';
    return true;
  };
  const fingerprint = async value => {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  };
  const deletionVersion = doc => fingerprint([doc.id, doc.videoUrl, doc.title, doc.notes, doc.updatedAt]);
  // Progress and generated summaries can change independently of the fields
  // the user is deleting. Keep Reader's timestamp separate from these fields.
  const deletionContent = doc => fingerprint([doc.id, doc.videoUrl, doc.title, doc.notes,
    doc.location, doc.tags?.slice().sort() ?? null]);
  const matchesDeletionVersion = async (doc, version) => {
    // Fresh lookups and jobs queued before the upgrade require an exact match.
    if (typeof version === 'string') return await deletionVersion(doc) === version;
    const { content, updatedAt, preparedAt, legacy } = version;
    if (legacy && await deletionVersion(doc) === legacy) return true;
    if (doc.updatedAt !== updatedAt) {
      // Use the original Trash click even when the queue runs much later.
      const updated = Date.parse(doc.updatedAt);
      if (!(updated < preparedAt)) return false;
      if (!legacy && !(updated > Date.parse(updatedAt))) return false;
    }
    return await deletionContent(doc) === content;
  };
  const api = { fingerprint, deletionVersion, deletionContent, matchesDeletionVersion, youtubeOrigin, youtubeEmbed, pageKey, canonical, validId, readerSaveState, readerUrl, locations, locationLabel, rateLimitMessage, summaryMessage, durationSeconds, formatVideoDuration, cleanDocument, draft, edit, receive, saved, removed };
  globalThis.MVSReaderCore = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
