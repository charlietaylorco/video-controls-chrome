// Independent of Reader's history, tokens, queues and cloud sync.
(() => {
  const HOST = 'local.mvs.youtube_summary';
  const I = globalThis.MVSLunaInsights;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const clean = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
  const pending = row => ['queued', 'captions', 'translating', 'generating'].includes(row?.status);
  // Clean older summaries for display without rewriting saved responses.
  const displayRow = row => row?.summary?.includes(':') ? {...row,summary:I.withoutChapters(row.summary)} : row;
  function playbackPosition({resumeSeconds,resumeDuration,inProgress}) {
    if (Number.isSafeInteger(resumeSeconds) && resumeSeconds >= 0 &&
        Number.isSafeInteger(resumeDuration) && resumeDuration > resumeSeconds)
      return {resumeSeconds,resumeDuration,inProgress:typeof inProgress === 'boolean' ? inProgress : undefined};
  }
  function completedPlayback() {
    return {watching:false,watched:true,completedAt:Date.now(),resumeSeconds:undefined,resumeDuration:undefined,inProgress:undefined};
  }
  function markWatched(watched) {
    return {watched,watching:false,completedAt:watched ? Date.now() : undefined,
      lastPlayedAt:undefined,resumeSeconds:undefined,resumeDuration:undefined,inProgress:undefined};
  }
  const defaults = () => [
    {id:'shortlist', name:'Shortlist', hidden:false, channels:[]}
  ];
  const matches = (row, list) => list.channels.some(c => row.channels?.some(ch => ch.id === c.id));
  const tagMatch = (row, list) => row.topic && list.tags?.includes(row.topic);
  const categorySettings = value => Array.isArray(value) ? {categories:value,disabledTopics:[]} :
    value || {categories:[],disabledTopics:[]};
  const knownTopic = (topic,settings) => typeof topic === 'string' &&
    (Object.hasOwn(LunaTopics,topic) || settings.categories.some(c=>c.name === topic));
  const enabledTopic = (topic,settings) => knownTopic(topic,settings) && !settings.disabledTopics.includes(topic);
  const validPoint = (row,point) => point === -1 || Number.isInteger(point) && Boolean(I.points(row.summary)[point]);
  function citation(row,point) {
    const seconds = row.insights?.times?.[point];
    return {title:row.title,author:row.author,videoUrl:row.videoUrl,
      seconds:point >= 0 && Number.isInteger(seconds) && seconds >= 0 ? seconds : null};
  }
  function excerptMatcher(words) {
    const terms = words.map(word=>({word,pattern:new RegExp(RegExp.escape(word),'iu')}));
    // Prefer the whole phrase, even across caption lines. For terms split
    // across fields, anchor the excerpt at the longest matching word.
    const phrase = words.length > 1 && new RegExp(words.map(RegExp.escape).join('\\s+'),'iu');
    return (text,cues,notes) => {
      let offset, longest = 0;
      const found = [];
      for (const {word,pattern} of terms) {
        const index = text.search(pattern);
        if (index < 0) continue;
        found.push(word);
        if (word.length > longest) {
          offset = index;
          longest = word.length;
        }
      }
      if (!found.length) return;
      if (phrase && found.length === words.length) offset = phrase.exec(text)?.index ?? offset;
      let start = Math.max(0,offset-48), end = offset+108;
      if (start && /[\uDC00-\uDFFF]/.test(text[start])) start--;
      if (end<text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end++;
      const hit = {words:found,text:(start ? '…' : '') + text.slice(start,end).trim() + (end < text.length ? '…' : '')};
      if (notes) {
        const line = text.lastIndexOf('\n',offset) + 1;
        const next = text.indexOf('\n',offset);
        for (const time of MVSLunaPoints.noteTimes(text.slice(line,next < 0 ? undefined : next))) {
          if (line + time.index > offset) break;
          hit.seconds = time.seconds;
        }
        return hit;
      }
      for (const [at,seconds] of cues || []) {
        if (at > offset) break;
        if (seconds===null) delete hit.seconds;
        if (Number.isSafeInteger(at) && at >= 0 && Number.isSafeInteger(seconds) && seconds >= 0)
          hit.seconds = seconds;
      }
      return hit;
    };
  }
  // Only the short window around the playhead can trigger a suggestion.
  // Keep offsets in the original text until we've identified the boundaries.
  function noteWindow({content,cues} = {},seconds,lookback) {
    if (!Number.isInteger(lookback) || lookback < 0 || lookback > 60) lookback = 25;
    if (!lookback || typeof content !== 'string' || !Array.isArray(cues) || !cues.length ||
        !Number.isSafeInteger(seconds) || seconds < 0) return;
    function lowerBound(time) {
      let lo = 0, hi = cues.length;
      while (lo < hi) {
        const mid = (lo+hi) >>> 1;
        if (cues[mid]?.[1] < time) lo = mid+1;
        else hi = mid;
      }
      return lo;
    }
    const first = lowerBound(seconds-lookback), end = lowerBound(seconds+4);
    if (first >= end || end-first > 100 || cues[first]?.[1] > seconds) return;
    const start = cues[first]?.[0], stop = end === cues.length ? content.length : cues[end]?.[0];
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(stop) || start < 0 ||
        stop > content.length || stop <= start || stop-start > I.noteLimits.focus) return;
    for (let i=first; i<end; i++) {
      if (!Array.isArray(cues[i])) return;
      const [at,time] = cues[i];
      if (!Number.isSafeInteger(at) || !Number.isSafeInteger(time) || time < 0 || at >= stop ||
          (i > first && (at <= cues[i-1][0] || time < cues[i-1][1]))) return;
    }
    return {first,end,start,stop};
  }
  function noteContext(source,seconds,lookback) {
    const range = noteWindow(source,seconds,lookback);
    if (!range) return;
    const {content,cues} = source;
    const {first,end,start,stop} = range;
    let next = first;
    while (next < end && cues[next][1] <= seconds) next++;
    const split = next < end ? cues[next][0] : stop;

    // Several caption fragments can start in the same second.
    let current = next-1;
    while (current > first && cues[current-1][1] === cues[current][1]) current--;
    const at = cues[current][0];
    const before = content.slice(start,at).trim(), atTimestamp = content.slice(at,split).trim();
    if (!atTimestamp || !/\p{L}/u.test((before+' '+atTimestamp).replace(/\[[^\]]*\]/g,''))) return;

    // Walk outwards from the focus. Keep the nearest complete cues on each
    // side, stopping at a bad boundary instead of losing the timestamp.
    function valid(i,min,max) {
      if (!Array.isArray(cues[i])) return false;
      const [offset,time] = cues[i];
      return Number.isSafeInteger(offset) && offset >= 0 && offset < content.length &&
        Number.isSafeInteger(time) && time >= 0 && time >= min && time <= max;
    }
    let left = start, right = stop;
    for (let i=first-1; i>=0 && valid(i,seconds-8*60,cues[i+1][1]); i--) {
      const offset = cues[i][0];
      if (offset >= left || start-offset > I.noteLimits.earlier) break;
      left = offset;
    }
    for (let i=end; i<cues.length && valid(i,cues[i-1][1],seconds+2*60); i++) {
      const until = i+1 === cues.length ? content.length : cues[i+1]?.[0];
      if (!Number.isSafeInteger(until) || until > content.length || until <= right || until-stop > I.noteLimits.later) break;
      right = until;
    }
    return {
      seconds, earlier:content.slice(left,start).trim(), before, atTimestamp,
      after:content.slice(split,stop).trim(), later:content.slice(stop,right).trim()
    };
  }
  function suggestNote(source,seconds,lookback) {
    const range = noteWindow(source,seconds,lookback);
    if (!range) return '';
    const {first,end,start,stop} = range;
    const {content,cues} = source;
    const text = content.slice(start,stop).trimEnd();
    const boundary = /[.!?。！？]+["'”’)]*(?:\s+|$)/gu;
    let best = '', score = Infinity, cue = first, offset = 0;
    function consider(until) {
      const line = text.slice(offset,until).trim();
      while (cue+1 < end && cues[cue+1][0] <= start+offset) cue++;
      if (cues[cue][1] > seconds) return;
      while (cue+1 < end && cues[cue+1][0] < start+offset+line.length) cue++;
      const phrase = line.replace(/^(?:(?:um+|uh+|erm+|you know)[,\s]+)+/i,'')
        .replace(/\s+/g,' ').trim();
      const words = phrase.split(' ');
      if (words.length < 3 || words.length > 15 || phrase.length > 110 ||
          !/\p{L}/u.test(phrase) || /[[\]♪♫]|https?:\/\/|\.{3}|…/u.test(phrase)) return;
      // Prefer the most recently finished thought over one still in progress.
      const age = seconds - cues[cue][1];
      const distance = age < 0 ? 2-age : age;
      if (distance <= score) { best = phrase; score = distance; }
    }
    for (const match of text.matchAll(boundary)) {
      // The first cue can start partway through a sentence.
      if (offset || !start || /[.!?。！？]["'”’)]*\s*$/u.test(content.slice(Math.max(0,start-8),start)))
        consider(match.index+match[0].length);
      offset = match.index+match[0].length;
    }
    if (!offset) {
      // Auto-captions often lack punctuation. Use a recent intact caption.
      for (let i=first;i<end && cues[i][1]<=seconds;i++) {
        offset = cues[i][0]-start;
        const until = (cues[i+1]?.[0] ?? stop)-start;
        if (!/\b(?:and|but|or|the|of|to|a|an|is|with|for)\s*$/i.test(text.slice(offset,until))) consider(until);
      }
    }
    return best;
  }
  // All connections to this worker's database must invalidate the same entry.
  const lastTranscripts = new WeakMap();
  function storage(indexedDB, onActivity, connection) {
    function forgetTranscript(id) {
      if (lastTranscripts.get(indexedDB)?.id === id) lastTranscripts.delete(indexedDB);
    }
    // Store only presence on each video. A note edit that leaves the icon
    // unchanged should neither rewrite the summary nor notify the library.
    function mark(tx, row, field, present) {
      if (Boolean(row[field]) === present) return;
      row[field] = present;
      tx.objectStore('videos').put(row);
      tx.addEventListener('complete', () => onActivity?.({
        id:row.id, savedAt:row.savedAt, hasNotes:!!row.hasNotes, hasChat:!!row.hasChat
      }));
    }
    let opening;
    function open() {
      if (connection) return Promise.resolve(connection);
      return opening ||= new Promise((resolve, reject) => {
        const req = indexedDB.open('mvs-luna-v1', 5);
        req.onupgradeneeded = event => {
          req.result.createObjectStore('history',{keyPath:'session'}).createIndex('end','end');
          if (event.oldVersion >= 4) return;
          if (!event.oldVersion) req.result.createObjectStore('videos', { keyPath: 'id' });
          if (event.oldVersion < 2) {
            req.result.createObjectStore('library');
            return;
          }
          // Migrate memberships even when the default lists were never persisted.
          // The list and every video change together in the upgrade transaction.
          const library = req.transaction.objectStore('library');
          const lists = library.get('lists');
          lists.onsuccess = () => {
            if (lists.result) library.put(lists.result.filter(list => list.id !== 'archive'),'lists');
          };
          const cursor = req.transaction.objectStore('videos').openCursor();
          cursor.onsuccess = () => {
            const entry = cursor.result;
            if (!entry) return;
            const row = entry.value;
            const archived = row.lists?.includes('archive');
            if (archived) {
              row.archived = true;
              row.lists = row.lists.filter(id => id !== 'archive');
            }
            // Only pre-v3 databases need the notes and conversation backfill.
            if (event.oldVersion >= 3) {
              if (archived) entry.update(row);
              entry.continue();
              return;
            }
            const pad = library.get('scratchpad:' + row.id), chat = library.get('chat:' + row.id);
            chat.onsuccess = () => {
              if (pad.result?.text.trim()) row.hasNotes = true;
              if (chat.result?.turns.length) row.hasChat = true;
              if (archived || row.hasNotes || row.hasChat) entry.update(row);
              entry.continue();
            };
          };
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { opening = null; reject(req.error); };
      });
    }
    // Compare and write in one transaction. A deleted/replaced generation cannot reappear.
    async function transact(id, change, withTopics = false) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(change ? ['videos','library'] : 'videos', change ? 'readwrite' : 'readonly');
        const store = tx.objectStore('videos');
        const settings = change && tx.objectStore('library').get('lists');
        const topics = withTopics && tx.objectStore('library').get('categories');
        const request = id ? store.get(id) : store.getAll();
        let result;
        request.onsuccess = () => {
          if (!change) { result = request.result; return; }
          const lists = settings.result || defaults();
          result = change(request.result,lists,topics && categorySettings(topics.result));
          if (result === null) {
            const old = request.result;
            forgetTranscript(id);
            store.delete(id);
            for (const key of ['scratchpad:', 'transcript:', 'chat:']) tx.objectStore('library').delete(key + id);
            if (!old) return;
            // One marker per ID. No summary, title, notes or history scan.
            tx.objectStore('library').put(true,'deleted:' + id);
            // Retain only anonymous totals for explicitly skipped videos.
            if (old.readInstead) {
              const stats = tx.objectStore('library'), total = stats.get('removed');
              total.onsuccess = () => stats.put({
                read:(total.result?.read || 0) + 1,
                saved:(total.result?.saved || 0) + I.savings(old)
              }, 'removed');
            }
            // A comparison can describe a deleted video even without its title.
            const cursor = store.openCursor();
            cursor.onsuccess = () => {
              const entry = cursor.result;
              if (!entry) return;
              const item = entry.value, matches = item.insights?.comparisons;
              if (matches?.some(m => m.version === I.version(old))) {
                item.insights.comparisons = matches.filter(m => m.version !== I.version(old));
                entry.update(item);
              }
              entry.continue();
            };
          }
          else if (result) {
            if (!request.result) tx.objectStore('library').delete('deleted:' + id);
            const firstChannels = result.sortOnSave && result.channels?.some(c => c.id);
            const changedTag = result.topic && result.topic !== request.result?.topic;
            if (firstChannels || changedTag) {
              const ids = lists.filter(list => (firstChannels && matches(result,list)) || (changedTag && tagMatch(result,list))).map(list => list.id);
              result.lists = [...new Set([...(result.lists || []),...ids])];
              if (firstChannels) delete result.sortOnSave;
            }
            // A referenced save might have been deleted while Luna was working.
            if (result.insights?.comparisons?.length && result.insights !== request.result?.insights) {
              const sources = store.getAll();
              sources.onsuccess = () => {
                const versions = new Set(sources.result.filter(r => r.summary).map(I.version));
                result.insights.comparisons = result.insights.comparisons.filter(m => versions.has(m.version));
                store.put(result);
              };
            } else store.put(result);
          }
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
      });
    }
    transact.peek = async (id, withLists) => {
      const db = await open();
      return new Promise((resolve,reject) => {
        const tx = db.transaction(['videos','library']);
        const video = tx.objectStore('videos').get(id);
        const deleted = tx.objectStore('library').get('deleted:' + id);
        const lists = withLists && tx.objectStore('library').get('lists');
        tx.oncomplete = () => resolve({item:video.result,deleted:deleted.result === true,
          lists:lists && (lists.result || defaults())});
        tx.onabort = () => reject(tx.error);
      });
    };
    // Notes never enter video rows, previews, prompts or Reader payloads. Read the
    // video and pad together so a late edit cannot undo a deletion or replacement.
    transact.sidebar = async (id, edit) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(['videos','library'], edit ? 'readwrite' : 'readonly');
        const notes = tx.objectStore('library'), key = 'scratchpad:' + id;
        const video = tx.objectStore('videos').get(id), request = notes.get(key);
        let result = {error:'changed'};
        request.onsuccess = () => {
          const item = video.result, pad = request.result;
          if (!edit) {
            result = {item:displayRow(item) || null, text:pad?.text || '', revision:pad?.revision || ''};
            return;
          }
          if (!item || item.savedAt !== edit.savedAt) return;
          const {text, editor, sequence} = edit;
          // Rapid typing can have several writes in flight. Only this editor
          // may supersede its own unacknowledged writes.
          if (pad?.editor === editor ? sequence <= pad.sequence : (pad?.revision || '') !== edit.revision) {
            result = {error:'conflict'};
            return;
          }
          const revision = crypto.randomUUID();
          notes.put({text, editor, sequence, revision}, key);
          mark(tx,item,'hasNotes',Boolean(text.trim()));
          result = {ok:true, revision};
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
      });
    };
    // Search only the requested key ranges. Keep full documents out of the
    // library response and use original text offsets for caption timestamps.
    transact.search = async ({words,source}) => {
      if (source !== 'notes' && source !== 'transcripts') return {error:'invalid'};
      const prefix = source === 'notes' ? 'scratchpad:' : 'transcript:';
      const field = source === 'notes' ? 'text' : 'content';
      if (!Array.isArray(words) || !words.length || words.some(word=>typeof word !== 'string' || !word))
        return {error:'invalid'};
      const match = excerptMatcher(words);
      const db = await open();
      return new Promise((resolve,reject)=>{
        const tx = db.transaction('library');
        const store = tx.objectStore('library'), matches = [];
        const request = store.openCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'));
        request.onsuccess = ()=>{
          const cursor = request.result;
          if (!cursor) return;
          const hit = match(cursor.value[field] || '',cursor.value.cues,source === 'notes');
          if (hit) matches.push({id:cursor.key.slice(prefix.length),source,...hit});
          cursor.continue();
        };
        tx.oncomplete = ()=>resolve({matches});
        tx.onabort = ()=>reject(tx.error);
      });
    };
    // Avoid loading chat for timestamps. Reuse the last caption record while
    // it's still in memory, without keeping a large transcript alive.
    transact.transcript = async (id,job) => {
      const db = await open();
      return new Promise((resolve,reject)=>{
        const tx = db.transaction(['videos','library']);
        const video = tx.objectStore('videos').get(id);
        let result = {error:'changed'};
        video.onsuccess = ()=>{
          if (!video.result || video.result.job !== job) return;
          const last = lastTranscripts.get(indexedDB);
          const cached = last?.id === id && last.job === job && last.source.deref();
          if (cached) { result = cached; return; }
          const captions = tx.objectStore('library').get('transcript:' + id);
          captions.onsuccess = ()=>{
            result = captions.result || {content:'',cues:[]};
            if (captions.result) lastTranscripts.set(indexedDB,{id,job,source:new WeakRef(result)});
          };
        };
        tx.oncomplete = ()=>resolve(result);
        tx.onabort = ()=>reject(tx.error);
      });
    };
    // Heavy captions and private turns stay out of grid, preview and library reads.
    // Bind each operation to the current generation, including delayed model replies.
    transact.chat = async (id, job, {transcript, loadSource, edit, onlyIfMissing} = {}) => {
      const db = await open();
      return new Promise((resolve,reject) => {
        const tx = db.transaction(['videos','library'], transcript || edit ? 'readwrite' : 'readonly');
        const store = tx.objectStore('library'), key = 'chat:' + id;
        const video = tx.objectStore('videos').get(id);
        const source = (loadSource || onlyIfMissing) && store.get('transcript:' + id);
        const request = store.get(key);
        let result = {error:'changed'};
        request.onsuccess = () => {
          const row = video.result;
          if (!row || row.job !== job) return;
          let thread = request.result || {turns:[],revision:''};
          if (transcript && !(onlyIfMissing && source.result?.content)) {
            forgetTranscript(id);
            const {content,cues} = transcript;
            store.put({content,cues},'transcript:' + id);
            if (row.needsCaptions && content) {
              delete row.needsCaptions;
              tx.objectStore('videos').put(row);
            }
          }
          if (edit) {
            if (thread.revision !== edit.revision) return;
            thread = {revision:crypto.randomUUID(),turns:edit.turn ? [...thread.turns,edit.turn] : []};
            store.put(thread,key);
            mark(tx,row,'hasChat',Boolean(thread.turns.length));
          }
          result = {row,thread,source:source?.result};
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
      });
    };
    transact.categories = async message => {
      const db = await open();
      return new Promise((resolve,reject) => {
        const removing = message?.remove === true;
        const tx = db.transaction(message?.video || removing ? ['library','videos'] : 'library',message ? 'readwrite' : 'readonly');
        const library = tx.objectStore('library');
        const target = message?.video && tx.objectStore('videos').get(message.video.id);
        const configs = removing && library.get('lists');
        const request = library.get('categories');
        let result = {error:'changed'};
        request.onsuccess = () => {
          const settings = categorySettings(request.result);
          if (!message) { result = settings; return; }
          const {categories,disabledTopics} = settings;
          const name = typeof message.name === 'string' ? message.name.trim().normalize().replace(/\s+/g,' ') : '';
          if (message.enabled !== undefined || removing) {
            if (target || !knownTopic(name,settings)) return;
            if (removing) {
              const index = categories.findIndex(c=>c.name === name);
              if (index < 0 || categories[index].prompt !== message.previous) return;
              categories.splice(index,1);
              // Remove the rule, never its existing memberships. Stale list editors
              // must not be able to reinstate a rule for a reused category name.
              const lists = configs.result || [];
              for (const list of lists) if (list.tags?.includes(name)) {
                list.tags = list.tags.filter(tag=>tag !== name);
                list.revision = crypto.randomUUID();
              }
              if (lists.length) library.put(lists,'lists');
              const cursor = tx.objectStore('videos').openCursor();
              cursor.onsuccess = () => {
                const entry = cursor.result;
                if (!entry) return;
                if (entry.value.topic === name) entry.update({...entry.value,topic:'',manual:false});
                entry.continue();
              };
            } else if (typeof message.enabled !== 'boolean') return;
            settings.disabledTopics = disabledTopics.filter(tag=>tag !== name);
            if (!removing && !message.enabled) settings.disabledTopics.push(name);
            library.put(settings,'categories');
            result = {ok:true,name};
            return;
          }
          const prompt = clean(message.prompt,601);
          const key = name.toLowerCase();
          if (!/[\p{L}\p{N}]/u.test(name) || name.length > 60 || Object.hasOwn(LunaTopics,key) ||
              ['all categories','uncategorised','new category…','manage categories…'].includes(key)) {
            result = {error:'category_name'}; return;
          }
          if (!prompt || prompt.length > 600) { result = {error:'category_prompt'}; return; }
          const current = categories.find(c=>c.name.toLowerCase() === key);
          if (message.previous !== undefined) {
            if (target || current?.name !== name || current.prompt !== message.previous) return;
            current.prompt = prompt;
          } else {
            if (current) { result = {error:'category_name'}; return; }
            // A newly created category cannot have any list rules yet.
            if (target) {
              const row = target.result;
              if (!row || row.job !== message.video.job || pending(row)) return;
              tx.objectStore('videos').put({...row,topic:name,manual:true});
            }
            categories.push({name,prompt});
          }
          library.put(settings,'categories');
          result = {ok:true,name};
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
      });
    };
    transact.library = async message => {
      const db = await open();
      return new Promise((resolve,reject) => {
        const tx = db.transaction(['library','videos'], message ? 'readwrite' : 'readonly');
        const library = tx.objectStore('library'), videos = tx.objectStore('videos');
        const configs = library.get('lists');
        let result = {error:'changed'};
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
        if (message?.moveTo !== undefined) {
          // Move only the list. Keep any concurrent edits to rules and visibility,
          // and reject a drop if the order changed since the drag began.
          configs.onsuccess = () => {
            const lists = configs.result || defaults(), {id,moveTo,order} = message;
            const from = lists.findIndex(list => list.id === id);
            if (from < 0 || !Number.isInteger(moveTo) || moveTo < 0 || moveTo >= lists.length ||
                !Array.isArray(order) || order.length !== lists.length || lists.some((list,i)=>list.id !== order[i])) return;
            lists.splice(moveTo,0,...lists.splice(from,1));
            library.put(lists,'lists');
            result = {ok:true,id};
          };
          return;
        }
        const totals = library.get('removed');
        const custom = library.get('categories');
        const ideas = !message && library.get('takeaways'), all = videos.getAll();
        all.onsuccess = () => {
          const lists = configs.result || defaults(), items = all.result, settings = categorySettings(custom.result);
          if (!message) {
            result = {lists, ...settings, items:items.sort((a,b) => b.savedAt-a.savedAt).map(displayRow), takeaways:ideas.result || [], totals:totals.result || {read:0,saved:0}};
            return;
          }
          const existing = lists.find(l => l.id === message.id);
          if (message.id && (!existing || existing.revision !== message.revision)) return;
          // The card popover creates a list and files this save in one write.
          // Regeneration or deletion in another window cancels both changes.
          const target = message.video && items.find(row => row.id === message.video.id && row.job === message.video.job);
          if (message.video && (!target || existing)) return;
          const id = existing?.id || crypto.randomUUID();
          if (message.remove) {
            if (!existing || id === 'shortlist') return;
            lists.splice(lists.indexOf(existing),1);
            for (const row of items) if (row.lists?.includes(id)) videos.put({...row,lists:row.lists.filter(key => key !== id)});
          } else {
            const name = clean(message.name,60);
            if (!name || name.toLowerCase() === 'archive' || lists.some(l => l.id !== id && l.name.toLowerCase() === name.toLowerCase())) {
              result = {error:'list_name'}; return;
            }
            const known = new Map([...(existing?.channels || []),...items.flatMap(row => row.channels || [])]
              .filter(c => c.id).map(c => [c.id,c]));
            const channels = [...new Set(message.channels || [])].map(key => known.get(key)).filter(Boolean);
            const paused = existing?.tags?.filter(t=>settings.disabledTopics.includes(t)) || [];
            const tags = [...new Set(message.tags || [])].filter(t => enabledTopic(t,settings)).concat(paused);
            const list = {id,name,channels,tags,hidden:message.hidden === true,revision:crypto.randomUUID()};
            if (existing) lists[lists.indexOf(existing)] = list;
            else lists.push(list);
            if (target || message.includeExisting) for (const row of items) {
              const include = target === row || message.includeExisting && (matches(row,list) ||
                tagMatch(row,list) && !settings.disabledTopics.includes(row.topic));
              if (include && !row.lists?.includes(id)) videos.put({...row,lists:[...(row.lists || []),id]});
            }
          }
          library.put(lists,'lists');
          result = {ok:true,id};
        };
      });
    };
    transact.takeaway = async (message,chatTime) => {
      const db = await open();
      return new Promise((resolve,reject) => {
        const tx = db.transaction(['library','videos'],'readwrite');
        const library = tx.objectStore('library');
        const source = message.action === 'save' && tx.objectStore('videos').get(message.videoId);
        const request = library.get('takeaways');
        let result = {error:'changed'};
        request.onsuccess = () => {
          const ideas = request.result || [];
          if (source) {
            const row = source.result, text = clean(message.text,600);
            if (!text || !row?.summary || pending(row) || row.job !== message.job || !validPoint(row,message.point)) return;
            if (ideas.some(i => i.videoUrl === row.videoUrl && i.text === text)) {
              result = {ok:true,exists:true}; return;
            }
            const origin = citation(row,message.point);
            if (Number.isInteger(chatTime)) origin.seconds = chatTime;
            ideas.unshift({id:crypto.randomUUID(),text,done:false,savedAt:Date.now(),...origin});
          } else {
            const index = ideas.findIndex(i => i.id === message.id);
            if (index < 0) return;
            if (message.action === 'delete') ideas.splice(index,1);
            else if (message.action === 'done' && typeof message.done === 'boolean') ideas[index].done = message.done;
            else return;
          }
          library.put(ideas,'takeaways');
          result = {ok:true};
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
      });
    };
    // Backup uses the same schema and upgrade path, without rendering or
    // filtering records through the library UI.
    transact.open = open;
    transact.clearTranscriptCache = () => lastTranscripts.delete(indexedDB);
    transact.history = (command,id)=>MVSLunaHistory.run(open,command,id);
    return transact;
  }

  // Only one extraction at a time. Block media before navigation, scoped to this tab.
  const RULE = 47011, OWNER = 'lunaTemporaryTab';
  const ownedVariants = url => [url, url.replace('#', '&themeRefresh=1#')];
  // YouTube can reload the first watch page to apply the browser's theme.
  // Keep the exact video, tab and random fragment checks across that reload.
  async function ownedUrl(api, tab, record) {
    if (!tab || tab.id !== record.tabId || tab.active) return null;
    const url = tab.pendingUrl || tab.url;
    const allowed = ownedVariants(record.url);
    if (allowed.includes(url)) return url;
    if (tab.pendingUrl || !allowed.some(value => value.split('#')[0] === url)) return null;
    const proof = await api.tabs.sendMessage(tab.id, { type: 'luna-owner' }, { frameId: 0 }).catch(() => null);
    return allowed.includes(proof?.here) ? proof.here : null;
  }
  async function release(api, record) {
    const tab = await api.tabs.get(record.tabId).catch(() => null);
    const waiting = record.blank && tab && !tab.active && (tab.pendingUrl || tab.url) === record.blank;
    if (!record.adopted && (waiting || await ownedUrl(api, tab, record)))
      await api.tabs.remove(record.tabId).catch(() => {});
    await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE] });
    await api.storage.session.remove(OWNER);
  }
  async function extract(api, row, signal) {
    const marker = '#mvs-luna-' + crypto.randomUUID();
    const blank = 'about:blank' + marker, url = row.videoUrl + marker;
    const { id: tabId } = await api.tabs.create({ active: false, url: blank });
    const record = { url, tabId, blank };
    let abort;
    const activated = new Promise(resolve => { abort = resolve; });
    const onStop = () => abort({error:'stopped'});
    signal?.addEventListener('abort',onStop);
    const onActivate = info => {
      if (info.tabId !== tabId) return;
      record.adopted = true;
      void api.tabs.sendMessage(tabId, { type:'luna-stop' }, {frameId:0}).catch(() => {});
      abort({error:'interrupted'});
    };
    api.tabs.onActivated?.addListener(onActivate);
    try {
      await api.storage.session.set({ [OWNER]: record });
      await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE], addRules: [{
        id: RULE, action: { type: 'block' }, condition: { tabIds: [tabId], requestDomains: ['googlevideo.com'] }
      }] });
      // A cold Helium window can still be committing about:blank. Navigating
      // before it finishes can cancel the watch request and lose the nonce.
      const blankDeadline = Date.now() + 5000;
      for (;;) {
        const tab = await api.tabs.get(tabId);
        if (signal?.aborted) return {error:'stopped'};
        if (record.adopted || tab.active || (tab.pendingUrl || tab.url) !== blank || Date.now() >= blankDeadline)
          return {error:'interrupted'};
        if (!tab.pendingUrl && tab.status !== 'loading') break;
        await pause(50);
      }
      await api.tabs.update(tabId, { muted: true, url });
      const deadline = Date.now() + 45000;
      let canRetry = true;
      while (Date.now() < deadline) {
        await pause(400);
        if (signal?.aborted) return {error:'stopped'};
        const current = await api.tabs.get(tabId);
        // Startup can cancel the first navigation. Retry once only if we are
        // still on our own untouched blank page, before any caption request.
        if (canRetry && !record.adopted && !current.active && !current.pendingUrl && current.url === blank) {
          if (current.status === 'loading') continue;
          canRetry = false;
          await api.tabs.update(tabId, { muted: true, url });
          continue;
        }
        const initial = await ownedUrl(api, current, record);
        if (!initial || record.adopted) return { error: 'interrupted' };
        if (current.pendingUrl) continue;
        canRetry = false;
        let timer;
        const timeout = new Promise(resolve => {
          timer = setTimeout(() => resolve({ error: 'no_captions' }), Math.min(28000, deadline - Date.now()));
        });
        const reading = api.tabs.sendMessage(tabId, { type: 'luna-read', url: initial }, { frameId: 0 });
        const result = await Promise.race([reading, timeout, activated]).catch(() => null).finally(() => clearTimeout(timer));
        if (result?.error) return { error: result.error };
        if (result?.id === row.id && result.content?.trim()) {
          const final = await ownedUrl(api, await api.tabs.get(tabId), record);
          return !record.adopted && final === initial ? result : { error:'interrupted' };
        }
      }
      return { error: 'no_captions' };
    } finally {
      signal?.removeEventListener('abort',onStop);
      api.tabs.onActivated?.removeListener(onActivate);
      await release(api, record);
    }
  }

  async function publicDetails(row) {
    const response = await fetch(row.videoUrl + '&hl=en', {
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) return {};
    return MVSLunaMetadata.extract(await response.text(), row.id);
  }

  function metadata(row, details) {
    const channels = details.channels?.length ? details.channels : row.channels;
    const publishedAt = row.publishedAt?.includes('T') && !details.publishedAt?.includes('T')
      ? row.publishedAt : details.publishedAt || row.publishedAt;
    return { channels, publishedAt, author: channels?.[0]?.name || clean(details.author, 200) || row.author };
  }

  // Detect the language of the actual captions, independent of the title or browser locale.
  async function language(api,text) {
    try {
      const {languages,isReliable} = await api.i18n.detectLanguage(text);
      const best = languages[0];
      if (isReliable && best?.percentage >= 90 && best.language !== 'und') return best.language;
    } catch { /* Let the translator handle uncertain text. */ }
  }

  async function englishCaptions(api,transcript,translate) {
    const {content,cues = []} = transcript;
    // Keep times out of model output. Split oversized untimed spans as well as
    // normal caption lines, then recompute offsets in the translated text.
    const spans = [{offset:0}];
    for (const [offset,time] of cues) {
      if (!Number.isInteger(offset) || offset < spans.at(-1).offset || offset >= content.length) continue;
      if (offset > spans.at(-1).offset) spans.push({offset});
      spans.at(-1).time = time;
    }
    const lines = [], times = [];
    for (const [i,span] of spans.entries()) {
      let text = content.slice(span.offset,spans[i+1]?.offset).trim();
      if (span.time != null) times.push([lines.length,span.time]);
      while (text.length > 3000) {
        let cut = text.lastIndexOf(' ',3000);
        if (cut < 1500) cut = 3000 - Number(/[\uD800-\uDBFF]/.test(text[2999]));
        lines.push(text.slice(0,cut));
        text = text.slice(cut).trimStart();
      }
      if (text) lines.push(text);
    }
    let changed = false;
    for (let start=0; start<lines.length;) {
      let end = start, length = 0;
      while (end < lines.length && end-start < 100 && length + lines[end].length <= 4000)
        length += lines[end++].length;
      const batch = lines.slice(start,end);
      const detected = await language(api,batch.join(' '));
      if (detected !== 'en') {
        const result = await translate(batch);
        if (result.error) return result;
        lines.splice(start,batch.length,...result.lines);
        changed = true;
      }
      start = end;
    }
    if (!changed) return transcript;
    const translated = lines.join(' ');
    if (translated.length > 1000000) return {error:'too_long'};
    let offset = 0;
    const offsets = lines.map(text => {
      const start = offset;
      offset += text.length + 1;
      return start;
    });
    return {...transcript,content:translated,cues:times.map(([line,time])=>[offsets[line],time])};
  }

  function create(api, db, read = extract, generate = data => api.runtime.sendNativeMessage(HOST, data), lookup = publicDetails,
      {autoResume=true, translateCaptions=()=>true, preserveOriginal=false} = {}) {
    const notify = () => {
      void api.runtime.sendMessage({ type: 'luna-changed' }).catch(() => {});
      // Content scripts cannot receive runtime broadcasts. Signal a reread without
      // copying the library, video identifiers or summary text into chrome.storage.
      void api.storage.local?.set({ lunaRevision: crypto.randomUUID() }).catch(() => {});
    };
    const library = api.runtime.getURL('summaries.html');
    const sidebar = api.runtime.getURL('summary-sidebar.html');
    const panelKey = windowId => 'lunaPanel:' + windowId;
    api.windows?.onRemoved?.addListener(id => {
      void api.storage.session.remove([panelKey(id), panelKey(id) + ':seen']).catch(() => {});
    });
    async function openPage(url, windowId) {
      const scope = Number.isInteger(windowId) ? {windowId} : {};
      const tab = (await api.tabs.query(scope.windowId === undefined ? {currentWindow:true} : scope))
        .find(t => t.url === url && !t.pendingUrl);
      return tab ? api.tabs.update(tab.id, {active:true}) : api.tabs.create({url,...scope});
    }
    async function openSidebar(windowId) {
      try {
        await api.sidePanel.open({windowId});
        return true;
      } catch { return false; }
    }
    const update = async (row, fields) => {
      const assigning = Object.hasOwn(fields,'topic');
      const next = await db(row.id, (old,lists,settings) => {
        if (old?.job !== row.job) return;
        const next = {...old,...fields};
        // Apply the current rules even if a category changed during analysis.
        if (assigning) {
          if (old.manual || old.analyseOnly && old.topic) next.topic = old.topic;
          else if (!enabledTopic(next.topic,settings)) next.topic = '';
        }
        return next;
      },assigning);
      if (next) notify();
      return next;
    };
    async function translate(lines) {
      const result = await generate({task:'translate',lines}).catch(()=>({error:'helper'}));
      if (result?.error) return result;
      const translated = result?.lines;
      if (!Array.isArray(translated) || translated.length !== lines.length ||
          translated.some(text => typeof text !== 'string' || !text.trim())) return {error:'translation'};
      const output = await language(api,translated.join(' '));
      return output && output !== 'en' ? {error:'translation'} : result;
    }
    // Both summary generation and first chats on older saves use the same
    // temporary-tab owner and blocking rule. Never overlap caption reads.
    let reading = Promise.resolve();
    // A Both click shares only its fresh YouTube read. Local translation,
    // stored transcripts and generation never cross library boundaries.
    function captureOnce(capture,load) {
      if (!capture) return load();
      return capture.raw ||= load();
    }
    function captions(row,signal,capture) {
      const result = reading.then(async () => {
        if (signal?.aborted || (await db(row.id))?.job !== row.job) return {error:'changed'};
        const raw = await captureOnce(capture,()=>read(api,row,signal));
        if (signal?.aborted) return {error:'stopped'};
        if (raw.error) return raw;
        let translating = false;
        const transcript = await translateCaptions() ? await englishCaptions(api,raw,async lines=>{
          if (signal?.aborted) return {error:'stopped'};
          if (!signal && !translating) {
            if (!await update(row,{status:'translating'})) return {error:'changed'};
            translating = true;
          } else if ((await db(row.id))?.job !== row.job) return {error:'changed'};
          if (signal?.aborted) return {error:'stopped'};
          return translate(lines);
        }) : raw;
        if (signal?.aborted) return {error:'stopped'};
        if (transcript.error) return transcript;
        const saved = await db.chat(row.id,row.job,{transcript:preserveOriginal ? raw : transcript});
        return saved.error ? saved : transcript;
      });
      reading = result.then(() => {},() => {});
      return result;
    }
    const chat = MVSLunaChat.create(api,HOST,db,captions,notify);
    const queue = [];
    let running = false;
    async function run(row,capture) {
      if (!await update(row, { status: 'captions' })) return;
      const transcript = await captions(row,undefined,capture);
      if (transcript.error) return update(row, { status: 'failed', error: transcript.error });
      const title = clean(transcript.title, 500) || row.title;
      const fields = metadata(row, transcript);
      const lastCue = transcript.cues?.at(-1)?.[1];
      const runtime = row.duration || transcript.duration || null;
      if (!await update(row, { title, ...fields, duration:runtime,
        durationFloor: !runtime && lastCue > 0 ? lastCue : null, status: 'generating' })) return;
      const [rows,settings] = await Promise.all([db(),db.categories()]);
      const related = I.related(rows, { ...row, title, ...fields }, transcript.content);
      const collections = I.stats(rows).collections.slice(0, 30).map(c => c.name);
      const data = { title, author: fields.author, content: transcript.content };
      const categories = settings.categories.filter(c=>!settings.disabledTopics.includes(c.name));
      if (categories.length) data.categories = categories;
      if (settings.disabledTopics.length)
        data.disabledPresets = settings.disabledTopics.filter(key=>Object.hasOwn(LunaTopics,key));
      // Creator copy is context for analysis only. Keep it out of the
      // caption cache, chat, library rows and timestamp offsets.
      const description = clean(transcript.description,5000)
        .replace(/(?:https?:\/\/|www\.)\S+/gi,'[link]').replace(/\S+@\S+\.\S+/g,'[email]');
      if (description) data.description = description;
      if (transcript.cues?.length) data.cues = transcript.cues;
      if (fields.publishedAt) data.publishedAt = fields.publishedAt;
      if (row.duration || transcript.duration) data.duration = row.duration || transcript.duration;
      if (row.analyseOnly) data.existing = row.summary;
      else {
        const custom = I.customPrompt((await api.storage.local?.get('summaryPrompt'))?.summaryPrompt);
        if (custom) data.summaryPrompt = custom;
      }
      if (related.length) data.related = related.map(({title,summary}) => ({title,summary:summary.slice(0,1600)}));
      if (collections.length) data.collections = collections;
      const result = await generate(data).catch(() => ({ error: 'helper' }));
      if (!result?.summary) return update(row, { status: 'failed', error: result?.error || 'api' });
      let summary = result.summary;
      const output = !row.analyseOnly && await language(api,summary);
      if (output && output !== 'en') {
        if ((await db(row.id))?.job !== row.job) return;
        // Preserve blank lines and the point order already used for timestamp anchors.
        const lines = summary.split('\n');
        const translated = await translate(lines.filter(line=>line.trim()));
        if (translated.error) return update(row,{status:'failed',error:translated.error});
        let index = 0;
        summary = lines.map(line=>line.trim() ? translated.lines[index++] : line).join('\n');
      }
      const insights = result.insights;
      if (insights) insights.comparisons = insights.comparisons.flatMap(({prior,kind,novel}) =>
        related[prior] ? [{ version:I.version(related[prior]), kind, novel }] : []);
      await update(row, { status: 'ready', summary, insights, analyseOnly:false,
        summaryVersion: row.analyseOnly ? I.version(row) : row.job,
        topic: result.topic || '' });
    }
    async function drain() {
      if (running) return;
      running = true;
      try {
        while (queue.length) {
          const {row,capture} = queue.shift();
          try { await run(row,capture); }
          catch { await update(row, { status: 'failed', error: 'interrupted' }).catch(() => {}); }
        }
      } finally { running = false; }
    }
    // After a restore the worker is still running, but its saved jobs have
    // changed. Only jobs that hadn't started are safe to run automatically.
    async function resumeJobs() {
      for (const row of (await db()).sort((a,b) => a.savedAt - b.savedAt)) {
        if (row.status === 'queued') queue.push({row});
        else if (pending(row)) await update(row, { status: 'failed', error: 'interrupted' });
      }
      void drain();
    }
    async function resume() {
      const record = (await api.storage.session.get(OWNER))[OWNER];
      if (record) await release(api, record);
      await resumeJobs();
    }
    // A hosted device must never start imported or another device's paid jobs.
    const ready = autoResume ? resume().then(() => true, () => false) : Promise.resolve(true);
    // The signed-in web app can request a fresh transcript from one public
    // watch page. Share the existing tab owner with the normal caption queue.
    // Never inspect local saves, send stored captions, or start generation.
    let previewing = false;
    async function previewCaptions(id,sender) {
      const host = 'https://watchlater-library.charlie-36f.workers.dev';
      const permitted = value => typeof value === 'string' &&
        value.split(/[?#]/,1)[0] === host + '/summaries.html';
      if (!autoResume || !permitted(sender.url) || !permitted(sender.tab?.url) ||
          sender.origin !== host || !sender.tab.active || !Number.isInteger(sender.tab.id) ||
          typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) return {error:'forbidden'};
      if (!await ready || previewing) return {error:'busy'};
      previewing = true;
      try {
        return await freshCaptions(id,async()=>{
          const tab = await api.tabs.get(sender.tab.id);
          return tab.active && !tab.pendingUrl && permitted(tab.url);
        });
      } finally { previewing = false; }
    }
    async function freshCaptions(id,permitted,capture) {
      const result = capture?.raw || reading.then(async()=>{
        if (!await permitted()) return {error:'interrupted'};
        return captureOnce(capture,()=>read(api,{id,videoUrl:'https://www.youtube.com/watch?v='+id}));
      });
      if (!capture?.raw) reading = result.then(()=>{},()=>{});
      const data = await result;
      // Preserve the web fallback if the first tab had no transcript. Never
      // retry an interrupted read or send a second generation request.
      if (capture && data?.error === 'no_captions') return freshCaptions(id,permitted);
      if (data?.id !== id || typeof data.content !== 'string' || !data.content.trim() || data.content.length > 1000000)
        return {error:['too_long','interrupted'].includes(data?.error)?data.error:'no_captions'};
      const cues = [];
      for (const pair of Array.isArray(data.cues)?data.cues:[]) {
        if (!Array.isArray(pair)) continue;
        const [index,seconds] = pair;
        if (Number.isSafeInteger(index) && index > (cues.at(-1)?.[0] ?? -1) && index < data.content.length &&
            Number.isSafeInteger(seconds) && seconds >= (cues.at(-1)?.[1] ?? 0) && seconds <= 864000)
          cues.push([index,seconds]);
      }
      return {id,content:data.content,cues};
    }
    // Older summaries can acquire bylines without opening tabs or regenerating.
    const lookups = new Map();
    async function enrich(id, job, videoUrl) {
      const row = await db(id);
      if (!row || row.videoUrl !== videoUrl || row.job !== job || pending(row) || row.status === 'saved') return { error: 'changed' };
      if (row.channels?.length && row.publishedAt) return { ok: true };
      const details = await lookup(row).catch(() => ({}));
      if (row.channels?.length) details.channels = row.channels;
      if (!(details.channels?.length && !row.channels?.length) && !(details.publishedAt && !row.publishedAt)) return { ok: false };
      const next = await update(row, metadata(row, details));
      return { ok: Boolean(next) };
    }
    async function ask(msg) {
      const question = clean(msg.question,601), refs = msg.sources;
      if (!question || question.length > 600 || !Array.isArray(refs) || !refs.length || refs.length > I.askLimit ||
          refs.some(r => !r?.id || typeof r.id !== 'string') || new Set(refs.map(r => r.id)).size !== refs.length)
        return {error:'invalid'};
      const readSources = () => Promise.all(refs.map(ref => db(ref.id)));
      const rows = await readSources();
      if (rows.some((row,i) => !row?.summary || pending(row) || row.job !== refs[i].job)) return {error:'changed'};
      const sources = rows.map(({title,author,publishedAt,summary}) => ({title,author,publishedAt,summary}));
      const result = await generate({task:'ask',question,sources}).catch(() => ({error:'helper'}));
      if (!Array.isArray(result?.answers)) return {error:result?.error || 'api'};
      const current = await readSources();
      if (current.some((row,i) => row?.job !== refs[i].job || row?.summary !== rows[i].summary)) return {error:'changed'};
      const answers = [];
      for (const answer of result.answers) {
        const row = Number.isInteger(answer?.source) && rows[answer.source];
        const text = clean(answer?.text,900);
        if (row && text && validPoint(row,answer.point)) answers.push({text,point:answer.point,...citation(row,answer.point)});
        if (answers.length === 5) break;
      }
      return {answers};
    }
    async function picks(msg) {
      const {minutes,speed,extra,listId,sources:refs} = msg;
      const budget = I.pickBudget(msg), intent = clean(msg.intent,401);
      if (!budget || !intent || intent.length > 400 || !Array.isArray(refs) || !refs.length || refs.length > I.pickLimit ||
          refs.some(r => typeof r?.id !== 'string' || !r.id || typeof r.job !== 'string' || !r.job) ||
          new Set(refs.map(ref => ref.id)).size !== refs.length) return {error:'invalid'};
      // Check membership against the current lists, including when a second
      // window has hidden a list since the picker was opened.
      async function readSources() {
        const {items,lists} = await db.library();
        if (listId && !lists.some(l => l.id === listId)) return null;
        const hidden = new Set(lists.filter(l => l.hidden).map(l => l.id));
        const byId = new Map(items.map(row => [row.id,row]));
        const sources = [];
        for (const ref of refs) {
          const row = byId.get(ref.id);
          if (!I.pickable(row) || row.job !== ref.job || row.duration > budget.maximum ||
              (listId ? !row.lists?.includes(listId) : row.lists?.some(id => hidden.has(id)))) return null;
          sources.push({
            title:clean(row.title,200), author:clean(I.creators(row).map(c => c.name).join(', '),150),
            ...(row.insights?.promotion ? {promotion:row.insights.promotion.kind} : {}),
            topic:clean(row.topic,60), collection:clean(I.collection(row),60), summary:clean(row.summary,480),
            duration:row.duration, dated:I.relevance(row).dated
          });
        }
        return sources;
      }
      const sources = await readSources();
      if (!sources) return {error:'changed'};
      const result = await generate({task:'picks',intent,minutes,speed,extra,sources}).catch(() => ({error:'helper'}));
      if (!Array.isArray(result?.picks)) return {error:result?.error || 'api'};
      if (JSON.stringify(await readSources()) !== JSON.stringify(sources)) return {error:'changed'};
      const picks = I.validPicks(result.picks,sources,budget);
      return {picks:picks.map(({sources,reason}) => ({ids:sources.map(i=>refs[i].id),reason}))};
    }
    async function noteMainPoint(id,msg,source) {
      // Only the worker chooses the saved focus window and surrounding captions.
      const prefs = await api.storage.local.get(['summariesNoteMode','summariesNoteLookback']);
      if (prefs.summariesNoteMode !== 'ai') return {suggestion:''};
      const context = noteContext(source,msg.seconds,prefs.summariesNoteLookback);
      if (!context) return {suggestion:''};
      const row = await db(id);
      if (!row || row.job !== msg.job) return {error:'changed'};
      const result = await generate({task:'note',title:clean(row.title,500),...context}).catch(()=>({error:'helper'}));
      if (result?.error) return {error:result.error};
      if (typeof result?.suggestion !== 'string' || result.suggestion.length > 180) return {error:'api'};
      if ((await db(id))?.job !== msg.job) return {error:'changed'};
      return {suggestion:result.suggestion};
    }
    async function handle(msg, sender, saveWeb, capture) {
      const panel = sender.url === sidebar;
      if (sender.id !== api.runtime.id || sender.tab?.incognito ||
          sender.documentLifecycle && sender.documentLifecycle !== 'active') return { error: 'forbidden' };
      const videoUrl = MVSReaderCore.canonical(msg.pageUrl);
      const embed = sender.frameId > 0 && Number.isInteger(sender.tab?.id) &&
        /^https?:\/\//.test(sender.tab.url) && MVSReaderCore.youtubeEmbed(sender.url);
      if (embed) {
        if (msg.type !== 'luna-open' && videoUrl !== embed) return {error:'forbidden'};
      } else if (sender.frameId !== 0 && !(panel && sender.frameId === undefined)) return {error:'forbidden'};
      if (msg.type === 'luna-web-captions') return previewCaptions(msg.id,sender);
      const local = sender.url === library;
      const youtube = sender.frameId === 0 && MVSReaderCore.youtubeOrigin(sender.url) && Number.isInteger(sender.tab?.id);
      if (msg.type === 'luna-overlay-both') {
        if (!saveWeb || !(youtube || embed)) return {error:'forbidden'};
        // Start both immediately so opening the sidebar keeps the click's
        // activation. A failure at one destination mustn't cancel the other.
        const shared = {};
        const save = type=>handle({...msg,type},sender,saveWeb,shared).catch(()=>({error:'storage'}));
        const [local,web] = await Promise.all([save('luna-add'),save('luna-overlay-web')]);
        return {local,web};
      }
      if (msg.type === 'luna-overlay-web') {
        const id = videoUrl && new URL(videoUrl).searchParams.get('v');
        if (!saveWeb || !(youtube || embed) || !/^[\w-]{11}$/.test(id || '')) return {error:'forbidden'};
        const optedIn = async () => ['web','both'].includes((await api.storage.local.get('overlaySaveDestination')).overlaySaveDestination);
        if (!await optedIn()) return {error:'forbidden'};
        const video = {id, title:clean(msg.title,500), author:clean(msg.author,200),
          durationSeconds:MVSReaderCore.durationSeconds(msg.durationSeconds)};
        if (msg.saveOnly === false) video.generate = true;
        return saveWeb(api.tabs,video,async () => {
          if (!video.generate || !await ready || !await optedIn()) return {error:'interrupted'};
          const transcript = await freshCaptions(id,optedIn,capture);
          return await optedIn() ? transcript : {error:'interrupted'};
        });
      }
      // Some Chromium builds expose visible documents in inactive tabs.
      // Require the session's nonce, exact URL and a fresh browser-level check.
      if (youtube && msg.type === 'luna-background') {
        const record = (await api.storage.session.get(OWNER))[OWNER];
        if (!record || record.tabId !== sender.tab.id || sender.tab.active ||
            !ownedVariants(record.url).includes(msg.here)) return {ok:false};
        const tab = await api.tabs.get(record.tabId);
        const valid = ownedVariants(record.url).some(url => url === tab.url || url.split('#')[0] === tab.url);
        return {ok:valid && !tab.active && !tab.pendingUrl};
      }
      const saveCurrent = panel && msg.type === 'luna-add' && Number.isInteger(msg.watchTabId);
      const allowed = saveCurrent || panel && ['luna-chat','luna-sidebar','luna-scratchpad','luna-transcript','luna-note-suggestion','luna-retry','luna-open','luna-archive','luna-delete'].includes(msg.type)
        || local && msg.type !== 'luna-sidebar'
        || youtube && ['luna-playback','luna-viewed'].includes(msg.type)
        || (youtube || embed) && (['luna-add','luna-open','luna-peek'].includes(msg.type) ||
          msg.type === 'luna-membership' && typeof msg.add === 'boolean' && typeof msg.job === 'string');
      if (!allowed) return {error:'forbidden'};
      const id = videoUrl && new URL(videoUrl).searchParams.get('v');
      const windowId = sender.tab?.windowId;
      // YouTube reuses a document across routes. sender.url can still be the
      // original feed, and the clicked card points to /watch even on a feed.
      // The tab carries the current route without awaiting a browser call.
      const tabUrl = sender.tab?.url ?? sender.url;
      const watchingPage = youtube && videoUrl && MVSReaderCore.canonical(tabUrl) === videoUrl &&
        new URL(tabUrl).pathname === '/watch' && !new URL(tabUrl).hash.startsWith('#mvs-luna-');
      const saveOnly = msg.type === 'luna-add' && msg.saveOnly === true;
      const show = local && msg.type === 'luna-show' ||
        msg.type === 'luna-add' && !saveOnly && msg.sidebar === true &&
          (embed || youtube && MVSReaderCore.youtubeOrigin(tabUrl) && new URL(tabUrl).pathname === '/watch');
      // Chromium requires the click's user activation. Open synchronously,
      // before waiting for startup or the IndexedDB commit.
      const opening = show && id?.length === 11 && Number.isInteger(windowId) && openSidebar(windowId);
      async function selectVideo(receipt) {
        if (!opening) return receipt;
        try {
          // Repeating a manual selection must notify a panel that has since
          // followed another watch page, even if the last click was identical.
          const scratchpad = local && msg.type === 'luna-show' && msg.scratchpad === true;
          await api.storage.session.set({[panelKey(windowId)]:{videoUrl, selection:crypto.randomUUID(), scratchpad}});
          if (!await opening) await openPage(sidebar, windowId);
          return receipt;
        } catch {
          // The save has already committed. Never report a failed generation
          // or schedule another one because the panel could not be displayed.
          return {...receipt,sidebarError:true};
        }
      }
      if (!await ready) return { error: 'storage' };
      if (msg.type === 'luna-open') {
        const tab = await openPage(library,panel ? msg.windowId : windowId);
        // A new library may not be listening yet. Address only the chosen tab
        // and keep the library URL unchanged for subsequent opens.
        if (panel && id?.length === 11 && Number.isInteger(tab?.id)) {
          const seconds = Number.isSafeInteger(msg.seconds) && msg.seconds >= 0 ? msg.seconds : null;
          await api.storage.session.set({['lunaExpand:'+tab.id]:{id,seconds,transfer:msg.transfer}});
        }
        return { ok: true };
      }
      if (msg.type === 'luna-list') return db.library();
      if (msg.type === 'luna-history') return db.history(msg);
      if (msg.type === 'luna-search') return db.search(msg);
      if (msg.type === 'luna-ask') return ask(msg);
      if (msg.type === 'luna-picks') return picks(msg);
      if (msg.type === 'luna-takeaway') {
        const result = await db.takeaway(msg);
        if (result.ok && !result.exists) notify();
        return result;
      }
      if (msg.type === 'luna-manage-list' || msg.type === 'luna-manage-category') {
        const result = msg.type === 'luna-manage-list' ? await db.library(msg) : await db.categories(msg);
        if (result.ok) notify();
        return result;
      }
      if (!id || id.length !== 11) return { error: 'invalid' };
      if (msg.type === 'luna-viewed') {
        if (local ? !Number.isFinite(msg.savedAt) : !watchingPage) return {error:'invalid'};
        return db.history(local ? msg : {...msg,source:'YouTube'},id);
      }
      if (msg.type === 'luna-playback') {
        const point = msg.watching === undefined && playbackPosition(msg);
        if ((!point && typeof msg.watching !== 'boolean') || (local ? !Number.isFinite(msg.savedAt) : !watchingPage))
          return {error:'invalid'};
        const item = await db(id,old=>{
          if (!old || (local && old.savedAt !== msg.savedAt)) return;
          // A replay only changes the completion date when it reaches the end.
          if (msg.watching === false) return {...old,...completedPlayback()};
          if (I.playback(old) === 'watched') return;
          if (point) {
            if (!old.watching) return;
            if (msg.nearEnd === true) return {...old,...completedPlayback()};
            if (old.resumeSeconds === point.resumeSeconds && old.resumeDuration === point.resumeDuration &&
                old.inProgress === point.inProgress) return;
            return {...old,...point};
          }
          // Only a real play or resume counts. A late position flush on close
          // must not promote an older player over a more recently started one.
          return {...old,watching:true,watched:false,lastPlayedAt:Date.now()};
        });
        if (item) void api.runtime.sendMessage({type:'summary-playback-changed',id,savedAt:item.savedAt,
          watching:item.watching,watched:item.watched,lastPlayedAt:item.lastPlayedAt,completedAt:item.completedAt,
          ...playbackPosition(item)}).catch(()=>{});
        return {ok:true};
      }
      if (msg.type === 'luna-transcript') return db.transcript(id,msg.job);
      if (msg.type === 'luna-note-suggestion') {
        if (!Number.isSafeInteger(msg.seconds) || msg.seconds < 0) return {error:'invalid'};
        const source = await db.transcript(id,msg.job);
        if (source.error) return source;
        if (msg.mode === 'ai') return noteMainPoint(id,msg,source);
        return {suggestion:suggestNote(source,msg.seconds,msg.lookback)};
      }
      if (msg.type === 'luna-chat') return chat.handle(id,msg);
      if (saveCurrent) {
        // A click can arrive after an activation or navigation but before the
        // sidebar hears about it. Only save the displayed, active watch page.
        const tab = await api.tabs.get(msg.watchTabId).catch(() => null);
        if (!tab?.active || tab.incognito || tab.pendingUrl || !MVSReaderCore.youtubeOrigin(tab.url) ||
            new URL(tab.url).pathname !== '/watch' || MVSReaderCore.canonical(tab.url) !== videoUrl)
          return {error:'changed'};
      }
      if (msg.type === 'luna-show') {
        if (!opening || !(await db(id))) return {error:'changed'};
        return selectVideo({ok:true});
      }
      if (msg.type === 'luna-sidebar') return db.sidebar(id);
      if (msg.type === 'luna-notes') {
        const {item,text,revision} = await db.sidebar(id);
        if (!item || item.savedAt !== msg.savedAt) return {error:'changed'};
        return {text,revision};
      }
      if (msg.type === 'luna-scratchpad') {
        if (typeof msg.text !== 'string' || msg.text.length > 50000 || typeof msg.editor !== 'string' ||
            !/^[\w-]{1,64}$/.test(msg.editor) || !Number.isSafeInteger(msg.sequence) || msg.sequence < 1 ||
            !Number.isFinite(msg.savedAt) || typeof msg.revision !== 'string') return {error:'invalid'};
        const result = await db.sidebar(id,msg);
        if (result.ok) void api.runtime.sendMessage({type:'summary-notes-changed',id,editor:msg.editor}).catch(()=>{});
        return result;
      }
      if (msg.type === 'luna-details') {
        if (!lookups.has(msg.job)) lookups.set(msg.job, enrich(id, msg.job, videoUrl).finally(() => lookups.delete(msg.job)));
        return lookups.get(msg.job);
      }
      if (msg.type === 'luna-peek') {
        const {item:row,deleted,lists} = await db.peek(id, msg.withLists === true);
        if (deleted) return {item:null,deleted:true};
        if (!row || row.videoUrl !== videoUrl) return { item: null };
        const { title, summary, status, topic, insights } = displayRow(row);
        return { item: { videoUrl, title, summary, status, topic,
          ...(lists ? {job:row.job,lists:lists.map(({id,name,hidden}) =>
            ({id,name,hidden,selected:!!row.lists?.includes(id)}))} : {}),
          ...(insights ? {
          ...(insights.promotion ? {promotion:{label:I.promotionLabel(insights.promotion),reason:insights.promotion.reason}} : {}),
          times:insights.times, watch:insights.watch, why:insights.why, dated:I.relevance(row).dated
        } : {}) } };
      }
      const next = await db(id, (old,lists,settings) => {
        if (msg.type === 'luna-add') {
          if (old) return;
          let playback;
          if (watchingPage && msg.watching === true) {
            const point = playbackPosition(msg);
            playback = point && msg.nearEnd === true ? completedPlayback() : {watching:true,lastPlayedAt:Date.now(),...point};
          }
          const shared = local && saveOnly && Number.isSafeInteger(msg.sharedAt) && msg.sharedAt > 0;
          return { id, videoUrl, job: crypto.randomUUID(), status: saveOnly ? 'saved' : 'queued', sortOnSave:true,
            savedAt: shared ? Math.min(msg.sharedAt, Date.now()) : Date.now(), ...(shared ? {needsCaptions:true} : {}),
            ...playback,
            title: clean(msg.title, 500) || 'YouTube · ' + id, author: clean(msg.author, 200),
            duration: MVSReaderCore.durationSeconds(msg.durationSeconds), summary: '', topic: '' };
        }
        if (!old || old.job !== msg.job) return;
        if (msg.type === 'luna-watched' && typeof msg.value === 'boolean')
          return {...old,...markWatched(msg.value)};
        if (msg.type === 'luna-archive' && typeof msg.value === 'boolean')
          return {...old,archived:msg.value};
        // Apply one approved edit in one transaction. A blocked rating or a
        // changed save must leave the watch and archive states untouched.
        if (local && msg.type === 'luna-update' && old.savedAt === msg.savedAt) {
          const {watched,archived,rating} = msg;
          if (watched !== undefined && typeof watched !== 'boolean' ||
              archived !== undefined && typeof archived !== 'boolean' ||
              rating !== undefined && (pending(old) || !['','useful','familiar'].includes(rating)) ||
              [watched,archived,rating].every(value => value === undefined)) return;
          const next = {...old};
          if (watched !== undefined && !!old.watched !== watched) Object.assign(next,markWatched(watched));
          if (archived !== undefined) next.archived = archived;
          if (rating !== undefined) next.rating = rating;
          return next;
        }
        if (msg.type === 'luna-delete') return null;
        if (msg.type === 'luna-membership' && lists.some(l => l.id === msg.listId)) {
          const ids = new Set(old.lists || []);
          if (msg.add) ids.add(msg.listId); else ids.delete(msg.listId);
          return { ...old,lists:[...ids] };
        }
        if (pending(old)) return;
        if (msg.type === 'luna-reviewed' && typeof msg.value === 'boolean')
          return {...old, reviewedVersion:msg.value ? I.version(old) : null};
        if (msg.type === 'luna-delete-dated' && I.relevance(old).dated) return null;
        if (msg.type === 'luna-topic' && (msg.topic === '' || enabledTopic(msg.topic,settings)))
          return { ...old, topic: msg.topic, manual: true };
        if (msg.type === 'luna-window' && (msg.days === null || I.windows.includes(msg.days))) return {...old, windowDays:msg.days};
        if (msg.type === 'luna-rating' && ['', 'useful', 'familiar'].includes(msg.rating)) return {...old, rating:msg.rating};
        if (msg.type === 'luna-read-instead' && old.summary && typeof msg.value === 'boolean') return {...old, readInstead:msg.value};
        if (msg.type === 'luna-retry' || msg.type === 'luna-analyse' && old.summary)
          return { ...old, summaryVersion:I.version(old), analyseOnly:msg.type === 'luna-analyse',
            job: crypto.randomUUID(), status: 'queued', error: '' };
      },msg.type === 'luna-topic');
      if (next === undefined) {
        if (msg.type !== 'luna-add') return {error:'changed'};
        return selectVideo({ok:true, exists:true});
      }
      if (msg.type === 'luna-reviewed') {
        // Only the library needs the decision. Leave the sidebar and previews alone.
        void api.runtime.sendMessage({type:'summary-review-changed',id,job:next.job,reviewedVersion:next.reviewedVersion}).catch(()=>{});
        return {ok:true};
      }
      // A watch tab stops sending history checkpoints after the first miss.
      // Start measuring at the save, without polling during unsaved playback.
      if (msg.type === 'luna-add' && (watchingPage || saveCurrent)) {
        void api.tabs?.sendMessage?.(saveCurrent ? msg.watchTabId : sender.tab.id,
          {type:'summary-saved',videoId:id},{frameId:0}).catch(()=>{});
      }
      notify();
      if (msg.type !== 'luna-add' && next?.job !== msg.job) chat.cancel(id,msg.job);
      if (next?.status === 'queued' && ['luna-add','luna-retry','luna-analyse'].includes(msg.type)) {
        queue.push({row:next,capture});
        void drain();
      }
      if (msg.type === 'luna-retry') return {ok:true,job:next.job};
      return selectVideo({ok:true});
    }
    return { handle, ready, resumeJobs, get busy() { return running || previewing || lookups.size > 0; } };
  }
  globalThis.MVSLuna = { create, storage, extract, release, suggestNote, excerptMatcher };
})();
