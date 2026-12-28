// Read only the current video's player and owner. Recommendations and mentions
// elsewhere in the watch page are never evidence of a collaboration.
(() => {
  function json(source, marker) {
    const match = source.match(marker);
    if (!match) return;
    const start = match.index + match[0].length - 1;
    let depth = 0, quoted = false;
    for (let i = start; i < source.length; i++) {
      const c = source[i];
      if (quoted && c === '\\') i++;
      else if (c === '"') quoted = !quoted;
      else if (!quoted && c === '{') depth++;
      else if (!quoted && c === '}' && --depth === 0) {
        try { return JSON.parse(source.slice(start, i + 1)); } catch { return; }
      }
    }
  }

  const channelId = value => /^UC[\w-]{22}$/.test(value) ? value : '';
  function handle(value) {
    if (typeof value !== 'string') return '';
    try {
      const name = decodeURIComponent(value.replace(/^(?:https:\/\/(?:www\.)?youtube\.com)?\//, '').split('/')[0]);
      return /^@[\p{L}\p{M}\p{N}_.·-]{1,100}$/u.test(name) ? name : '';
    } catch { return ''; }
  }
  function publication(value) {
    if (typeof value !== 'string') return '';
    // Preserve date-only precision. Midnight UTC would shift the day in some zones.
    const day = value.match(/^\d{4}-\d\d-\d\d(?=$|T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$)/)?.[0];
    if (day && Number.isFinite(Date.parse(value)) && new Date(day).toISOString().startsWith(day)) return value;
    const english = value.match(/^(?:(?:Premiered|Streamed live) (?:on )?)?([A-Z][a-z]{2} \d{1,2}, \d{4})$/);
    if (english && Number.isFinite(Date.parse(english[1] + ' UTC'))) return new Date(english[1] + ' UTC').toISOString().slice(0, 10);
    return '';
  }
  function playerResponse(source, videoId) {
    const player = json(source, /(?:\bytInitialPlayerResponse|window\["ytInitialPlayerResponse"\])\s*=\s*\{/);
    if (player?.videoDetails?.videoId === videoId) return player;
  }
  function extract(source, videoId, dom = {}) {
    const player = playerResponse(source,videoId);
    const initial = json(source, /(?:\bytInitialData|window\["ytInitialData"\])\s*=\s*\{/);
    const details = player?.videoDetails;
    const micro = details && player.microformat?.playerMicroformatRenderer;
    const current = initial?.currentVideoEndpoint?.watchEndpoint?.videoId;
    const rows = current === videoId ? initial.contents?.twoColumnWatchNextResults?.results?.results?.contents : null;
    const secondary = rows?.find(row => row.videoSecondaryInfoRenderer)?.videoSecondaryInfoRenderer;
    const owner = secondary?.owner?.videoOwnerRenderer;
    // Each source is scoped to this video, including the watch page passed by collect().
    const description = [details?.shortDescription, secondary?.attributedDescription?.content,
      dom.description, micro?.description?.simpleText].find(text=>typeof text === 'string' && text.trim());
    const primary = rows?.find(row => row.videoPrimaryInfoRenderer)?.videoPrimaryInfoRenderer;
    const publishedAt = publication(micro?.publishDate) || publication(dom.publishedAt) || publication(primary?.dateText?.simpleText);
    const channels = [];
    const add = (name, id, tag) => {
      if (!id && !tag) return;
      if (channels.some(c => (id && c.id === id) || (tag && c.handle.toLowerCase() === tag.toLowerCase()))) return;
      channels.push({ id, handle: tag, name: name?.trim().slice(0, 200) || tag || id,
        url: 'https://www.youtube.com/' + (id ? 'channel/' + id : tag) });
    };
    const dialog = owner?.navigationEndpoint?.showDialogCommand ||
      owner?.attributedTitle?.commandRuns?.[0]?.onTap?.innertubeCommand?.showDialogCommand;
    const items = dialog?.panelLoadingStrategy?.inlineContent?.dialogViewModel?.customContent?.listViewModel?.listItems;
    for (const { listItemViewModel: item } of items || []) {
      const avatar = item?.leadingAccessory?.avatarViewModel?.endpoint?.innertubeCommand?.browseEndpoint;
      const title = item?.title?.commandRuns?.[0]?.onTap?.innertubeCommand?.browseEndpoint;
      const tag = handle(avatar?.canonicalBaseUrl) || handle(title?.canonicalBaseUrl) ||
        handle(item?.subtitle?.content?.match(/@[\p{L}\p{M}\p{N}_.·-]+/u)?.[0]);
      add(item?.title?.content, channelId(avatar?.browseId) || channelId(title?.browseId), tag);
    }
    const run = owner?.title?.runs?.[0];
    const endpoint = owner?.navigationEndpoint?.browseEndpoint || run?.navigationEndpoint?.browseEndpoint;
    const id = channelId(details?.channelId) || channelId(micro?.externalChannelId) || channelId(endpoint?.browseId) || channelId(dom.channelId);
    const tag = handle(micro?.ownerProfileUrl) || handle(endpoint?.canonicalBaseUrl) || (!dialog && handle(dom.link)) || '';
    const index = channels.findIndex(c => id && c.id ? c.id === id : tag && c.handle.toLowerCase() === tag.toLowerCase());
    // A collaboration dialog alone does not identify which channel published it.
    if (channels.length && index < 0 && !id) channels[0].publisher = false;
    if (index >= 0) {
      const [publisher] = channels.splice(index, 1);
      publisher.handle ||= tag;
      if (!publisher.id && id) {
        publisher.id = id;
        publisher.url = 'https://www.youtube.com/channel/' + id;
      }
      channels.unshift(publisher);
    } else if (!channels.length || id) {
      const before = channels.length;
      add(details?.author || micro?.ownerChannelName || run?.text || dom.author, id, tag);
      if (before && channels.length > before) channels.unshift(channels.pop());
    }
    const seconds = Number(details?.lengthSeconds || micro?.lengthSeconds);
    const duration = !details?.isLive && !details?.isUpcoming && !micro?.liveBroadcastDetails?.isLiveNow &&
      Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
    return { channels, publishedAt, ...(duration ? {duration} : {}),
      ...(description ? {description:description.trim().slice(0,5000)} : {}) };
  }
  globalThis.MVSLunaMetadata = { extract, playerResponse };
})();
