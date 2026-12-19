// Local library rules shared by the extension and the native helper.
(() => {
  const bullet = /^\s*[-*•–—]\s+(.+)$/;
  const points = text => (text || '').split('\n').flatMap(line => line.match(bullet)?.slice(1) || []);
  const stop = new Set(('a an the and for you your yours this that with from have more into about there their some they them should could would what when where which these those than just will can also how has was were been being are why who all one our out but his her its not new use using get make most like video videos after over before even only first need does way own people every much best other many without doing really time').split(' '));
  function terms(text) {
    return new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
      .filter(w => (w.length >= 3 || /\d/.test(w) || ['ai','ui','ux','vr'].includes(w)) && !stop.has(w))
      .map(w => w.length > 5 ? w.replace(/(?:ing|ed|s)$/, '') : w));
  }
  function overlap(a, b) {
    let n = 0;
    for (const word of a) if (b.has(word)) n++;
    return n;
  }
  // Select a small set before sending any previous summary. No URLs, flags,
  // viewing history or unrelated library records are sent to the helper.
  function related(rows, row, content) {
    const title = terms(row.title), body = terms(row.title + ' ' + (row.summary || content.slice(0, 3500)));
    return rows.filter(r => r.id !== row.id && r.summary).map(r => {
      const t = terms(r.title), all = terms(r.title + ' ' + r.summary);
      const common = overlap(body, all), sharedTitle = overlap(title, t);
      const score = 2 * sharedTitle + overlap(title, all) + 5 * common / Math.sqrt(body.size * all.size || 1);
      return { r, score: sharedTitle >= 2 || (common >= 3 && score >= 1.5) ? score : 0 };
    }).filter(x => x.score).sort((a,b) => b.score - a.score).slice(0, 4).map(x => x.r);
  }
  // Cues are character offsets into this one request's transcript. Only a
  // real caption start may become a YouTube link, never a generated time.
  function passages(content, cues, summary, duration) {
    if (!Array.isArray(cues)) return [];
    const chunks = [];
    let last = -1;
    for (const pair of cues) {
      if (!Array.isArray(pair)) continue;
      const [offset, start] = pair;
      if (!Number.isInteger(offset) || offset <= last || offset >= content.length ||
          !Number.isInteger(start) || start < 0 || (duration && start >= duration)) continue;
      const prev = chunks.at(-1);
      if (prev && start < prev.start) continue;
      last = offset;
      if (!prev || start - prev.start >= 16 || offset - prev.offset >= 340) chunks.push({ offset, start });
    }
    const windows = chunks.map(({offset,start},i) => {
      const text = content.slice(offset, Math.min(offset + 420, chunks[i+1]?.offset ?? content.length)).trim();
      return { start, text, words:terms(text) };
    });
    const chosen = new Set();
    for (const point of points(summary).slice(0,10)) {
      const query = terms(point);
      const ranked = windows.map(w => ({w, score:overlap(query,w.words) / Math.sqrt(8 + w.words.size)}))
        .filter(x => x.score > 0).sort((a,b) => b.score - a.score);
      for (const {w} of ranked.slice(0,2)) chosen.add(w);
    }
    for (let i = 0; i < windows.length && chosen.size < 22; i += windows.length <= 22 ? 1 : Math.floor(windows.length / 6)) chosen.add(windows[i]);
    return [...chosen].sort((a,b) => a.start - b.start).map(({start,text}) => ({start,text}));
  }

  const suggestions = [
    [/audience|creator|youtube channel|content creation/i,'Building an audience'],
    [/copywriting|landing page|conversion rate/i,'Converting customers'],
    [/codex|claude code|coding agent|vibe coding/i,'Coding with AI'],
    [/chatgpt|prompting|language model|artificial intelligence/i,'Working with AI'],
    [/sleep|circadian/i,'Sleep & recovery'],
    [/strength training|muscle|hypertrophy|lifting/i,'Strength training'],
    [/design system|interface|typography/i,'Interface design'],
    [/startups?|bootstrap|solopreneur/i,'Starting a business'],
    [/habits?|self.discipline|routines?/i,'Building habits']
  ];
  const collection = row => row.insights?.collection || suggestions.find(([pattern]) => pattern.test(row.title + ' ' + row.summary))?.[1] || '';
  const version = row => row.summaryVersion || row.job;
  function rank(rows,question) {
    const words = terms(question);
    const ranked = rows.filter(r => r.summary && ['ready','failed'].includes(r.status)).map(row => {
      const labels = [row.title,row.author,row.topic,collection(row),
        ...creators(row).flatMap(c => [c.name,c.handle])].join(' ');
      return {row,score:2 * overlap(words,terms(labels)) + overlap(words,terms(row.summary))};
    }).sort((a,b) => b.score - a.score || b.row.savedAt - a.row.savedAt);
    // Broad questions can still use the newest saves. Preview the selection before sending.
    return ranked.filter(r => r.score || !ranked[0].score).slice(0,8).map(r => r.row);
  }
  function compare(rows) {
    const byVersion = new Map(rows.filter(r => r.summary).map(r => [version(r), r]));
    const news = new Map();
    for (const row of rows) {
      for (const match of row.insights?.comparisons || []) {
        const other = byVersion.get(match.version);
        if (!other || other === row || !match.novel) continue;
        if (!news.has(row.id)) news.set(row.id, []);
        news.get(row.id).push({ other, text:match.novel });
      }
    }
    return news;
  }
  const windows = [0, 7, 14, 21, 30, 90];
  function relevance(row, now = Date.now()) {
    const manual = windows.includes(row.windowDays);
    const days = manual ? row.windowDays : row.insights?.days || 0;
    const source = row.publishedAt ? 'publication' : 'saving';
    // A calendar date has no timezone. Use the local calendar for day-only values.
    const start = row.publishedAt?.length === 10 ? new Date(row.publishedAt + 'T00:00:00') : new Date(row.publishedAt || row.savedAt);
    const end = new Date(start);
    end.setDate(end.getDate() + days);
    const soon = days > 0 && end > now && end - now <= Math.min(7, Math.ceil(days / 3)) * 86400000 &&
      !row.readInstead && ['full','highlights'].includes(row.insights?.watch);
    return { manual, days, end, source, soon, dated: days > 0 && now >= end.getTime(),
      reason: manual ? '' : row.insights?.reason || '' };
  }
  const reading = row => Math.ceil((row.summary?.trim().split(/\s+/).length || 0) * 60 / 220);
  const savings = row => row.summary && row.duration ? Math.max(0, row.duration - reading(row)) : 0;
  const creators = row => row.channels?.length ? row.channels : row.author ? [{name:row.author}] : [];
  function stats(rows) {
    const channels = new Map(), groups = new Map();
    let read = 0, saved = 0, potential = 0, total = 0;
    for (const row of rows) {
      if (!row.summary) continue;
      const seconds = savings(row), group = collection(row);
      if (row.readInstead) { read++; saved += seconds; }
      else potential += seconds;
      total += row.duration || 0;
      if (group) {
        const key = group.toLowerCase(), entry = groups.get(key) || {name:group, count:0};
        entry.count++; groups.set(key, entry);
      }
      for (const channel of creators(row)) {
        const key = channel.id || channel.handle || channel.name;
        const entry = channels.get(key) || {channel,count:0,useful:0,familiar:0,seconds:0};
        entry.count++; entry.seconds += row.duration || 0;
        if (['useful','familiar'].includes(row.rating)) entry[row.rating]++;
        channels.set(key,entry);
      }
    }
    const sorted = map => [...map.values()].sort((a,b) => b.count - a.count);
    return {read, saved, potential, total, channels:sorted(channels), collections:sorted(groups)};
  }
  const api = { bullet, points, related, rank, passages, collection, version, compare, windows, relevance, reading, savings, creators, stats };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.MVSLunaInsights = api;
})();
