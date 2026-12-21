// Local calendar days can be 23 or 25 hours. All interval bounds are exclusive at the end.
(() => {
  const midnight = (timestamp,offset=0)=>{
    const d = new Date(timestamp);
    return new Date(d.getFullYear(),d.getMonth(),d.getDate()+offset).getTime();
  };
  function dateKey(time) {
    const d = new Date(time), pad = n=>String(n).padStart(2,'0');
    return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');
  }
  function range(visits,period,now=Date.now()) {
    const end = midnight(now,1);
    const start = period ? midnight(end,-period) : midnight(visits.at(-1)?.start ?? now);
    return {start,end};
  }
  function duration(seconds) {
    const n = Math.round(seconds), hours = Math.floor(n/3600), minutes = Math.floor(n/60)%60;
    if (hours) return hours+'h '+minutes+'m';
    return minutes ? minutes+'m '+n%60+'s' : n ? n+'s' : seconds ? '<1s' : '0m';
  }
  function calculate(visits,{start,end}) {
    const days = new Map(), hours = Array(24).fill(0), spans = [], sessions = [];
    const channels = new Map(), categories = new Map(), sources = new Map(), videos = new Map(), rates = new Map();
    function add(map,key,seconds) { map.set(key,(map.get(key)||0)+seconds); }
    let media = 0, played = 0, finished = 0, watch = 0;
    for (const visit of visits) {
      if (visit.end <= start || visit.start >= end) continue;
      let seconds = 0, content = 0;
      for (const p of visit.parts) {
        const a = Math.max(start,p.start), b = Math.min(end,p.end);
        if (b<=a) continue;
        const elapsed = (b-a)/1000;
        spans.push([a,b]);
        seconds += elapsed;
        content += (p.to-p.from)*(b-a)/(p.end-p.start);
        add(rates,p.rate,elapsed);
      }
      if (!seconds) continue;
      sessions.push({visit,seconds,content});
      if (visit.finished && visit.end<=end) finished++;
      played += seconds;
      media += content;
      add(channels,visit.channel || 'Unknown channel',seconds);
      add(categories,visit.category || 'Uncategorised',seconds);
      add(sources,visit.source,seconds);
      add(videos,visit.id,seconds);
    }
    // Union concurrent players for wall time. Media and per-player breakdowns
    // still describe everything that played, including simultaneous streams.
    let through = start;
    for (const [a,b] of spans.sort((x,y)=>x[0]-y[0])) {
      let t = Math.max(through,a);
      while (t<b) {
        const date = new Date(t), hour = date.getHours();
        const stop = Math.min(b,t+3600000-date.getMinutes()*60000-date.getSeconds()*1000-date.getMilliseconds());
        const amount = (stop-t)/1000;
        add(days,midnight(t),amount);
        hours[hour] += amount;
        watch += amount;
        t = stop;
      }
      through = Math.max(through,b);
    }
    const calendar = [];
    for (let t=start; t<end; t=midnight(t,1)) calendar.push({time:t,value:days.get(t)||0});
    return {watch,media,played,finished,days,hours,channels,categories,sources,videos,rates,sessions,calendar};
  }
  globalThis.MVSHistoryCore = {dateKey,midnight,range,duration,calculate};
})();
