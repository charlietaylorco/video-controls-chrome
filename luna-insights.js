// Local library rules shared by the extension and the native helper.
(() => {
  const bullet = /^\s*[-*•–—]\s+(.+)$/;
  // Strip chapter labels, not clock times in prose. Keep one line per point so
  // verified caption links and saved point references retain their indexes.
  const stamp = String.raw`\d{1,3}:[0-5]\d(?::[0-5]\d)?`;
  const chapter = String.raw`${stamp}(?:\s*[-–—]\s*${stamp})?`;
  const reference = String.raw`(?:\[${chapter}\]|\(${chapter}\))`;
  const chapterStart = new RegExp(String.raw`^(\*\*)?(?:${reference}|${chapter})(\*\*)?` +
    String.raw`(?!\s*[ap]\.?m\b)(?=\s|[-–—:|])\s*(?:[-–—:|]\s*)?`, 'i');
  const chapterReference = new RegExp(String.raw`\s*${reference}`, 'g');
  function withoutChapters(text, {description = false} = {}) {
    if (!text?.includes(':')) return text;
    return text.replace(/[^\r\n]+/g, line => {
      const point = line.match(bullet)?.[1];
      if (!point && !description) return line;
      const body = point || line.trimStart();
      const clean = body.replace(chapterStart, (_,open,close) => open && !close ? open : '')
        .replace(chapterReference,'');
      return clean && clean !== body ? line.slice(0,-body.length) + clean : line;
    });
  }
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
  const comparisonLabels = {new:'New',changed:'Changed',repeated:'Repeated'};
  function publisherId(row) {
    const first = row.channels?.[0];
    return first?.publisher === false ? '' : first?.id;
  }
  function earlierPublication(row, other) {
    const publisher = publisherId(row);
    if (!publisher || publisher !== publisherId(other) || row.id === other.id) return false;
    const current = row.publishedAt, prior = other.publishedAt;
    if (!current || !prior) return false;
    // A day without a time cannot establish order within that day.
    if (current.length === 10 || prior.length === 10)
      return Date.parse(prior.slice(0,10)) < Date.parse(current.slice(0,10));
    return Date.parse(prior) < Date.parse(current);
  }
  // Select a small set before sending any previous summary. No URLs, flags,
  // viewing history or unrelated library records are sent to the helper.
  function related(rows, row, content) {
    const title = terms(row.title), body = terms(row.title + ' ' + (row.summary || content.slice(0, 3500)));
    return rows.filter(r => r.summary && earlierPublication(row,r)).map(r => {
      const t = terms(r.title), all = terms(r.title + ' ' + r.summary);
      const common = overlap(body, all), sharedTitle = overlap(title, t);
      const score = 2 * sharedTitle + overlap(title, all) + 5 * common / Math.sqrt(body.size * all.size || 1);
      return { r, score: sharedTitle >= 2 || (common >= 3 && score >= 1.5) ? score : 0 };
    }).filter(x => x.score).sort((a,b) => b.score - a.score ||
      Date.parse(b.r.publishedAt) - Date.parse(a.r.publishedAt)).slice(0, 4).map(x => x.r);
  }
  // Cues are character offsets into this one request's transcript. Only a
  // real caption start may become a YouTube link, never a generated time.
  function passages(content, cues, summary, duration) {
    const chunks = [];
    let last = -1;
    for (const pair of Array.isArray(cues) ? cues : []) {
      if (!Array.isArray(pair)) continue;
      const [offset, start] = pair;
      if (!Number.isInteger(offset) || offset <= last || offset >= content.length ||
          !Number.isInteger(start) || start < 0 || (duration && start >= duration)) continue;
      const prev = chunks.at(-1);
      if (prev && start < prev.start) continue;
      last = offset;
      if (!prev || start - prev.start >= 16 || offset - prev.offset >= 340) chunks.push({ offset, start });
    }
    // Untimed transcripts can still provide evidence, never seek targets.
    if (!chunks.length && content.length > 420) {
      for (let offset = 0; offset < content.length; offset += 420) chunks.push({offset,start:null});
    }
    const windows = chunks.map(({offset,start},i) => {
      const text = content.slice(offset, Math.min(offset + 420, chunks[i+1]?.offset ?? content.length)).trim();
      return { offset, start, text, words:terms(text) };
    });
    const chosen = new Set();
    for (const point of points(summary).slice(0,10)) {
      const query = terms(point);
      const ranked = windows.map(w => ({w, score:overlap(query,w.words) / Math.sqrt(8 + w.words.size)}))
        .filter(x => x.score > 0).sort((a,b) => b.score - a.score);
      for (const {w} of ranked.slice(0,2)) chosen.add(w);
    }
    // Bullet matches can cluster in one lesson. Include the opening, middle
    // and close even if the summary omits the creator's offer.
    const samples = windows.length <= 22 ? windows.length : 7;
    for (let i = 0; i < samples; i++) chosen.add(windows[Math.round(i * (windows.length-1) / Math.max(1,samples-1))]);
    return [...chosen].sort((a,b) => a.offset - b.offset).map(({offset,start,text}) =>
      ({start,text,percent:Math.floor(100 * offset / content.length)}));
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
  const kept = row => !!row.reviewedVersion && row.reviewedVersion === version(row);
  function playback(row) {
    // Earlier saves only wrote an explicit false on the ended event.
    if (row.watched ?? row.watching === false) return 'watched';
    // Older positions only have whole seconds. A play event alone gives no percentage.
    const inProgress = row.inProgress ?? (row.resumeDuration > 0 && row.resumeSeconds / row.resumeDuration >= 0.05);
    return row.watching && inProgress ? 'watching' : 'unwatched';
  }
  // Shared by the picker, worker and native host. Older clients omit the model.
  const chatModels = {
    'gpt-6-luna':'Luna', 'gpt-6.1-terra':'Terra', 'gpt-6.2-sol':'Sol', 'gpt-6.3-astra':'Astra'
  };
  const defaultChatModel = 'gpt-6-luna';
  // Shared levels keep the effort unchanged when switching models.
  const chatEfforts = {low:'Low',medium:'Medium',high:'High',xhigh:'X-high',max:'Max'};
  const defaultChatEffort = 'low';
  const validChatEffort = value => typeof value === 'string' && Object.hasOwn(chatEfforts,value);
  const validChatModel = id => typeof id === 'string' && Object.hasOwn(chatModels,id);
  // Reserve room for the timestamp even when the surrounding captions are dense.
  const noteLimits = {earlier:8000,focus:4000,later:2000};
  const askLimit = 8;
  const askable = row => row.summary && ['ready','failed'].includes(row.status);
  const questionWords = terms('agree disagree across common between both compare comparison differences similar ' +
    'saved summaries saves summary library takeaways points ideas key main recommend recommendations say says said ' +
    'explain advice tell learn suggest cover discuss improve claim claims differ think saying');
  function askTerms(text) {
    const words = terms(text);
    // Short keywords and creator handles can be the entire subject of a question.
    for (const word of text.match(/\b(?:uk|eu|tv|pc|ar|ml|go|dj|js)\b|@[\p{L}\p{N}._-]+/giu) || []) {
      words.add(word.toLowerCase().replace(/[.]+$/,''));
    }
    if (/\bUS\b/.test(text)) words.add('us');
    return words;
  }
  function subject(question) {
    const words = askTerms(question);
    for (const word of questionWords) words.delete(word);
    return words;
  }
  function rank(rows,question) {
    const words = subject(question);
    const handles = [...words].filter(word => word.startsWith('@'));
    const eligible = rows.filter(askable);
    if (!words.size) return eligible.sort((a,b) => b.savedAt - a.savedAt).slice(0,askLimit);
    const ranked = eligible.map(row => {
      const labels = askTerms([row.title,row.author,row.topic,collection(row),
        ...creators(row).flatMap(c => [c.name,c.handle])].join(' '));
      if (handles.length && !creators(row).some(c => handles.includes(c.handle?.toLowerCase()))) {
        return {row,matches:0,weight:0};
      }
      const body = askTerms(row.summary);
      let matches = 0;
      for (const word of words) if (labels.has(word) || body.has(word)) matches++;
      return {row,matches,weight:overlap(words,labels)};
    }).sort((a,b) => b.matches - a.matches || b.weight - a.weight || b.row.savedAt - a.row.savedAt);
    // Require two shared words when possible. For a single word, prefer a
    // subject or channel match and fall back to mentions inside summaries.
    const best = ranked[0];
    const suggestions = ranked.filter(r => r.matches >= 2 ||
      (best.matches === 1 && r.matches && (r.weight || !best.weight)));
    return suggestions.slice(0,askLimit).map(r => r.row);
  }
  function compare(rows) {
    const byVersion = new Map(rows.filter(r => r.summary).map(r => [version(r), r]));
    const news = new Map();
    for (const row of rows) {
      for (const match of row.insights?.comparisons || []) {
        const other = byVersion.get(match.version);
        if (!other || !earlierPublication(row,other) || !match.novel || !Object.hasOwn(comparisonLabels,match.kind)) continue;
        if (!news.has(row.id)) news.set(row.id, []);
        news.get(row.id).push({ other, label:comparisonLabels[match.kind], text:match.novel });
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
  // The time budget is in viewing minutes. Compare sums of original seconds
  // before rounding so that short videos don't each cost an extra second.
  const pickLimit = 24, pickSpeeds = [0.75,1,1.25,1.5,1.75,2,2.25,2.5,3];
  function pickBudget({minutes,speed,extra}) {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 360 ||
        !pickSpeeds.includes(speed) || ![0,5,10].includes(extra)) return null;
    return {target:minutes*60*speed, maximum:(minutes+extra)*60*speed};
  }
  const pickable = row => typeof row?.summary === 'string' && row.summary.trim().length > 0 && askable(row) && !row.readInstead && !row.archived &&
    Number.isSafeInteger(row.duration) && row.duration > 0;
  function pickSources(rows,intent,budget) {
    const candidates = rows.filter(r => pickable(r) && r.duration <= budget.maximum);
    if (candidates.length <= pickLimit) return candidates;
    // Leave room for different subjects when a mood has few literal matches.
    const words = subject(intent);
    const score = row => {
      const labels = askTerms([row.title,row.topic,collection(row),
        ...creators(row).flatMap(c => [c.name,c.handle])].join(' '));
      return 6 * overlap(words,labels) + 3 * overlap(words,askTerms(row.summary)) +
        (row.duration <= budget.target ? 2 : 0) + (row.insights?.watch === 'full' ? 1 : 0) -
        (relevance(row).dated ? 3 : 0);
    };
    const ranked = candidates.map(row => ({row,score:score(row)}))
      .sort((a,b) => b.score-a.score).map(item => item.row);
    const chosen = new Set(ranked.slice(0,pickLimit / 2));
    // Keep enough options for groups even when sorted longest first.
    for (const parts of [1,2,3,4]) {
      const min = parts === 4 ? 0 : budget.target / (parts + 1);
      const fits = ranked.filter(row => row.duration > min && row.duration <= budget.target / parts);
      for (const row of fits.slice(0,parts)) chosen.add(row);
    }
    const seen = new Set([...chosen].map(r => r.topic));
    for (const row of ranked) {
      if (!seen.has(row.topic)) { chosen.add(row); seen.add(row.topic); }
      if (chosen.size === pickLimit) break;
    }
    return [...new Set([...chosen,...ranked])].slice(0,pickLimit);
  }
  // Model output can only choose indexes in the submitted shortlist. Keep a
  // group intact or discard it, since its explanation depends on every member.
  function validPicks(picks,sources,budget) {
    const seen = new Set(), valid = [];
    for (const pick of picks) {
      const indexes = pick?.sources;
      if (!Array.isArray(indexes) || !indexes.length || indexes.length > 4 ||
          new Set(indexes).size !== indexes.length || typeof pick.reason !== 'string' || !pick.reason.trim() ||
          indexes.some(i => !Number.isInteger(i) || !sources[i])) continue;
      const duration = indexes.reduce((total,i) => total + sources[i].duration,0);
      const key = [...indexes].sort((a,b)=>a-b).join(',');
      if (duration > budget.maximum || seen.has(key)) continue;
      seen.add(key);
      valid.push({sources:indexes,reason:pick.reason.trim().slice(0,280),duration});
    }
    return valid.sort((a,b) => (a.duration > budget.target) - (b.duration > budget.target)).slice(0,3);
  }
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
  const promotionLabel = note => note?.kind === 'sales_pitch' ? 'Likely sales pitch' :
    note?.kind === 'sponsor_led' ? 'Likely sponsor-led' : '';
  const customPrompt = value => typeof value === 'string' && value.length <= 6000 ? value.trim() : '';
  const api = { promotionLabel, customPrompt, chatModels, defaultChatModel, validChatModel, chatEfforts, defaultChatEffort, validChatEffort, bullet, withoutChapters, points, related, rank, askLimit, askable, subject, passages, collection, version, compare,
    noteLimits, comparisonLabels, kept, playback, windows, relevance, reading, savings, creators, stats, pickLimit, pickSpeeds, pickBudget, pickable, pickSources, validPicks };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.MVSLunaInsights = api;
})();
