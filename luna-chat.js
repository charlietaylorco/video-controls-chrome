// Only the service worker reads captions and builds the native request.
(() => {
  const I = MVSLunaInsights;
  function passages({content,cues},duration,query) {
    // Group nearby cues, preserving the entire text even with sparse/no timestamps.
    const blocks = [];
    let offset = 0, start = null;
    function push(end) {
      while (offset < end) {
        const next = Math.min(end,offset+900);
        blocks.push({text:content.slice(offset,next),start});
        offset = next;
        start = null;
      }
    }
    for (const [pos,time] of cues || []) {
      if (!Number.isInteger(pos) || pos < offset || pos >= content.length ||
          !Number.isInteger(time) || time < 0 || duration && time >= duration) continue;
      if (start !== null && time < start) continue;
      if (start === null || time-start >= 20 || pos-offset >= 420) {
        push(pos);
        start = time;
      }
    }
    push(content.length);
    const limit = 60000;
    if (content.length <= limit) return {blocks,partial:false};

    // Keep context around matches and sample the whole video for broad questions.
    const words = I.subject(query), chosen = new Set();
    let remaining = limit;
    function include(i) {
      const block = blocks[i];
      if (block && !chosen.has(block) && block.text.length <= remaining) {
        chosen.add(block);
        remaining -= block.text.length;
      }
    }
    const ranks = blocks.map(({text},i) => {
      const terms = I.subject(text);
      let score = 0;
      for (const word of terms) if (words.has(word)) score++;
      return {score,i};
    }).filter(r => r.score).sort((a,b) => b.score-a.score);
    for (let i=0;i<24;i++) include(Math.round(i*(blocks.length-1)/23));
    for (const {i} of ranks) {
      include(i); include(i-1); include(i+1);
      if (remaining < 100) break;
    }
    return {blocks:blocks.filter(b => chosen.has(b)),partial:true};
  }

  function stream(runtime,host,payload,signal,append) {
    if (runtime.streamAnswer) return runtime.streamAnswer(payload,signal,append);
    return new Promise(resolve => {
      const port = runtime.connectNative(host);
      let finished = false;
      function finish(result) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal.removeEventListener('abort',stop);
        port.disconnect();
        resolve(result);
      }
      const stop = () => finish({error:'stopped'});
      const timer = setTimeout(() => finish({error:'api'}),105000);
      signal.addEventListener('abort',stop);
      port.onDisconnect.addListener(() => {
        void runtime.lastError;
        finish({error:'helper'});
      });
      port.onMessage.addListener(message => {
        if (finished) return;
        if (typeof message?.delta === 'string') append(message.delta);
        else finish(message?.done ? {ok:true} : {error:message?.error || 'api'});
      });
      try { port.postMessage(payload); } catch { finish({error:'helper'}); }
    });
  }

  function create(api,host,db,captions,notify) {
    const active = new Map();
    const signal = (id,job,progress) => {
      void api.runtime.sendMessage({type:'summary-chat-update',id,job,progress}).catch(()=>{});
    };
    function cancel(id,job) {
      const run = active.get(id);
      if (run && run.job === job) run.controller.abort();
    }
    async function saveAnswer(row,turn,msg) {
      if (!turn) return {error:'changed'};
      if (msg.action === 'keep') {
        if (typeof msg.text !== 'string' || !msg.text.trim() || msg.text.length > 600) return {error:'invalid'};
        const time = Object.values(turn.citations)[0];
        const result = await db.takeaway({action:'save',videoId:row.id,job:row.job,point:-1,text:msg.text},time);
        if (result.ok && !result.exists) notify();
        return result;
      }
      const pad = await db.sidebar(row.id);
      if (pad.item?.job !== row.job) return {error:'changed'};
      const text = [pad.text,turn.plain].filter(Boolean).join('\n\n');
      if (text.length > 50000) return {error:'full'};
      const result = await db.sidebar(row.id,{savedAt:row.savedAt,text,editor:crypto.randomUUID(),sequence:1,revision:pad.revision});
      if (result.ok) void api.runtime.sendMessage({type:'summary-notes-changed',id:row.id}).catch(()=>{});
      return result;
    }
    async function handle(id,msg) {
      const {job,action,revision} = msg;
      if (typeof job !== 'string' || !job) return {error:'invalid'};
      const current = active.get(id);
      if (action === 'stop') {
        if (!current || current.job !== job || current.progress.token !== msg.token) return {error:'changed'};
        cancel(id,job);
        return {ok:true};
      }
      const state = await db.chat(id,job,{loadSource:action === 'send' && !msg.summaryOnly});
      const {row,thread} = state;
      if (!row || !I.askable(row)) return {error:'changed'};
      const run = active.get(id);
      if (action === 'read') return {...thread,progress:run?.job === job ? run.progress : null};
      if (revision !== thread.revision) return {error:'changed'};
      if (action === 'keep' || action === 'append')
        return saveAnswer(row,thread.turns.find(t => t.id === msg.turnId),msg);
      if (run) return {error:'busy'};
      if (action === 'clear') {
        const result = await db.chat(id,job,{edit:{revision}});
        if (result.error) return result;
        signal(id,job);
        return {ok:true};
      }
      const {model = I.defaultChatModel,effort = I.defaultChatEffort} = msg;
      if (!I.validChatModel(model)) return {error:'model'};
      if (!I.validChatEffort(effort)) return {error:'effort'};
      const question = typeof msg.question === 'string' && msg.question.trim();
      const quote = msg.quote || '';
      if (action !== 'send' || !question || question.length > 2000 || typeof quote !== 'string' ||
          quote.length > 4000 || typeof msg.summaryOnly !== 'boolean') return {error:'invalid'};
      const controller = new AbortController();
      const progress = {token:crypto.randomUUID(),model,effort,question,quote,answer:'',citations:{},mode:'captions'};
      active.set(id,{job,controller,progress});
      let timer;
      try {
        let source = state.source;
        if (!source && !msg.summaryOnly) {
          signal(id,job,progress);
          const stopped = new Promise(resolve => controller.signal.addEventListener('abort',()=>resolve(null),{once:true}));
          source = await Promise.race([captions(row,controller.signal),stopped]).catch(()=>({error:'interrupted'}));
          if (controller.signal.aborted) return {error:'stopped'};
          if (source.error) return {error:source.error,fallback:source.error !== 'changed'};
        }
        const history = thread.turns.slice(-8).map(({question,quote,plain,mode}) =>
          ({question,quote,answer:plain.slice(0,3000),mode}));
        const query = [question,quote,history.at(-1)?.question,history.at(-1)?.answer].join(' ');
        const {blocks,partial} = source ? passages(source,row.duration,query) : {blocks:[]};
        progress.mode = source ? partial ? 'excerpts' : 'transcript' : 'summary';
        signal(id,job,progress);
        const payload = {task:'chat',model,effort,title:row.title,author:row.author,publishedAt:row.publishedAt,
          mode:progress.mode,summary:row.summary,passages:blocks.map(b => b.text),history,quote,question};
        const custom = I.customPrompt((await api.storage.local?.get('chatPrompt'))?.chatPrompt);
        if (custom) payload.chatPrompt = custom;
        if (controller.signal.aborted) return {error:'stopped'};
        const result = await stream(api.runtime,host,payload,controller.signal,delta => {
          progress.answer += delta;
          for (const [,index] of progress.answer.matchAll(/\[P(\d+)\]/g)) {
            const seconds = blocks[index]?.start;
            if (Number.isInteger(seconds)) progress.citations[index] = seconds;
          }
          timer ||= setTimeout(() => { timer = null; signal(id,job,progress); },50);
        }).catch(()=>({error:'helper'}));
        if (controller.signal.aborted) return {error:'stopped'};
        if (result.error) return result;
        const plain = progress.answer.replace(/\[P\d+\]/g,'').replace(/ +([.,!?])/g,'$1').trim();
        if (!plain) return {error:'api'};
        const {token,...answer} = progress;
        const saved = await db.chat(id,job,{edit:{revision,turn:{...answer,id:token,plain}}});
        return saved.error ? saved : {ok:true};
      } finally {
        clearTimeout(timer);
        active.delete(id);
        signal(id,job);
      }
    }
    return {handle,cancel};
  }
  globalThis.MVSLunaChat = {create,passages};
})();
