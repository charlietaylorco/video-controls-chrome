// Local to this browser. Keep playback records independent of saved video lifetimes.
(() => {
  const day = 86400000;
  const sources = ['Library','Review','Queue','YouTube'];
  function valid(part,now) {
    const {session,start,end,from,to,rate} = part;
    return typeof session === 'string' && /^[a-f0-9-]{36}$/.test(session) &&
      Number.isSafeInteger(start) && Number.isSafeInteger(end) && start > 0 && start < end &&
      end <= now+1000 && end >= now-120000 && end-start <= day &&
      [from,to,rate].every(Number.isFinite) && from >= 0 && to > from && rate > 0 && rate <= 16 &&
      Math.abs((to-from)*1000/rate-(end-start)) < 1500;
  }
  async function run(open,command,videoId) {
    const db = await open(), now = Date.now();
    const {action,session} = command;
    if (videoId && !valid(command,now)) return {error:'invalid'};
    return new Promise((resolve,reject)=>{
      const tx = db.transaction(videoId ? ['history','library','videos'] : ['history','library'],'readwrite');
      const store = tx.objectStore('history'), library = tx.objectStore('library');
      const settings = library.get('historySettings');
      let result = {error:'invalid'};
      tx.oncomplete = ()=>resolve(result);
      tx.onabort = ()=>reject(tx.error);
      settings.onsuccess = ()=>{
        const pref = settings.result || {paused:false,days:0,since:0};
        if (!videoId) {
          if (action === 'clear') {
            store.clear();
            pref.since = now;
          } else if (action === 'pause' && typeof command.paused === 'boolean') {
            if (pref.paused !== command.paused) pref.since = now;
            pref.paused = command.paused;
          } else if (action === 'retention' && [0,30,90,365].includes(command.days)) {
            pref.days = command.days;
          } else if (action === 'remove' && typeof session === 'string') {
            // A late sample from the same player must not restore a removed visit.
            store.put({session,removed:true,end:now});
          } else if (action !== 'list') return;
        }
        if (pref.days && (!videoId || now-(pref.pruned || 0) >= day)) {
          const expired = store.index('end').openKeyCursor(IDBKeyRange.upperBound(now-pref.days*day));
          expired.onsuccess = ()=>{
            const cursor = expired.result;
            if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); }
          };
          pref.pruned = now;
        }
        if ((!videoId && action !== 'list') || pref.pruned === now) library.put(pref,'historySettings');
        if (!videoId) {
          const rows = store.index('end').getAll(pref.days ? IDBKeyRange.lowerBound(now-pref.days*day,true) : undefined);
          rows.onsuccess = ()=>{result = {ok:true,paused:pref.paused,days:pref.days,
            visits:rows.result.filter(r=>!r.removed).sort((a,b)=>b.start-a.start)};};
          return;
        }
        result = {ok:true};
        if (pref.paused || command.end <= pref.since) return;
        const video = tx.objectStore('videos').get(videoId), existing = store.get(session);
        existing.onsuccess = ()=>{
          const row = video.result, prior = existing.result;
          if (!row || (command.savedAt !== undefined && command.savedAt !== row.savedAt)) {
            result = {ok:true,unsaved:true};
            return;
          }
          if (prior && (prior.id !== videoId || prior.savedAt !== row.savedAt || prior.end > command.end)) return;
          const {end,to,rate} = command;
          // A sample can straddle Clear or Resume. Never count the earlier portion.
          const start = Math.max(command.start,pref.since,command.source === 'YouTube' ? row.savedAt : 0);
          if (start>=end) return;
          const from = command.from+(start-command.start)*rate/1000;
          if (from >= to) return;
          const visit = prior || {session,id:videoId,savedAt:row.savedAt,start,parts:[],
            source:sources.includes(command.source) ? command.source : 'Library'};
          visit.title = row.title;
          visit.channel = MVSLunaInsights.creators(row)[0]?.name || row.author || '';
          visit.category = row.topic || '';
          visit.duration = row.duration;
          visit.end = end;
          visit.finished = visit.finished || command.finished === true;
          // Each checkpoint extends the same uninterrupted stretch of playback.
          const last = visit.parts.at(-1);
          if (last?.start === start) visit.parts.pop();
          else if (last && start < last.end) return;
          visit.parts.push({start,end,from,to,rate});
          store.put(visit);
        };
      };
    });
  }
  globalThis.MVSLunaHistory = {run};
})();
