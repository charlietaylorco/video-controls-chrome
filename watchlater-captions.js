// The isolated companion handles incoming saves and outgoing caption requests.
(() => {
  if (window.top !== window || location.origin !== 'https://watchlater-library.charlie-36f.workers.dev' ||
      location.pathname !== '/summaries.html' || chrome.extension?.inIncognitoContext) return;
  document.documentElement.setAttribute('data-watchlater-captions','1');
  document.documentElement.dataset.watchlaterBatch='2';
  // Closing another browser window can skip onFocusChanged. Don't leave
  // the library marked away after the viewer has returned to it.
  let away = !document.hasFocus();
  function focusChanged(state) {
    away = state !== 'back';
    document.dispatchEvent(new CustomEvent('watchlater-focus',{detail:state}));
  }
  for (const type of ['focus','pointerdown','keydown']) {
    window.addEventListener(type,event=>{
      if (away && event.isTrusted && !document.hidden && document.hasFocus()) focusChanged('back');
    },true);
  }
  // Only the extension can initiate an overlay save. The page gets one
  // reply port, never access to extension storage or runtime messaging.
  const pending = new Map();
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab || location.pathname !== '/summaries.html') return;
    if (message.type === 'watchlater-focus') {
      focusChanged(message.state);
      return;
    }
    if (message.type === 'watchlater-pip-request') {
      if (navigator.userActivation.isActive)
        void chrome.runtime.sendMessage({type:'watchlater-pip-activate',player:message.player}).catch(()=>{});
      return;
    }
    const phase = document.querySelector('.wl-sync')?.dataset.phase;
    const signedOut = phase === 'signed_out' || phase === 'account_changed';
    const ready = !signedOut && !document.body.hasAttribute('data-loading');
    if (message.type === 'overlay-ready') {
      reply({ready, signedOut});
      return;
    }
    if (message.type !== 'overlay-save' || !ready) return;
    // Never forward captions after navigation, sign-out or a different save.
    const {video,continuation} = message;
    if (continuation) {
      if (pending.get(continuation.token) !== video.id) { reply({error:'changed'}); return; }
      pending.delete(continuation.token);
    }
    const {port1, port2} = new MessageChannel();
    // The signed-in tab is usually in the background. Give a large encrypted
    // library time to commit the save and issue its one-use transcript token.
    const timer = setTimeout(() => { port1.close(); reply({error:'unavailable'}); }, video.generate ? 30000 : 4000);
    port1.onmessage = ({data}) => {
      clearTimeout(timer);
      port1.close();
      if (data?.ok !== true) { reply({error:'unavailable'}); return; }
      const result = {ok:true, exists:data.exists === true};
      if (video.generate && ['ready','queued','setup','no_captions','reload'].includes(data.summary)) result.summary = data.summary;
      if (video.generate && !continuation && data.summary === 'captions' && /^[\da-f-]{36}$/.test(data.token)) {
        pending.set(data.token,video.id);
        setTimeout(()=>pending.delete(data.token),180000);
        result.summary = 'captions';
        result.token = data.token;
      }
      reply(result);
    };
    window.postMessage(message, location.origin, [port2]);
    return true;
  });
  // A card checks its stored transcript asynchronously. Remember only the
  // trusted Generate/Retry click for that video and consume it once.
  let retry;
  document.addEventListener('watchlater-retry-captions',async event=>{
    let data;
    try { data=JSON.parse(event.detail); } catch { return; }
    if (!retry || document.hidden || location.pathname !== '/summaries.html' ||
        retry.id !== data?.id || performance.now() > retry.until || !/^[\da-f-]{36}$/.test(data.request)) return;
    retry=null;
    event.preventDefault();
    const {id,request}=data;
    const respond=result=>document.dispatchEvent(new CustomEvent('watchlater-retry-result',{
      detail:JSON.stringify({request,result})
    }));
    if (!window.confirm('Read captions and generate a Watchlater summary?\n\nhttps://www.youtube.com/watch?v='+id+
      '\n\nA muted YouTube tab will open briefly. Watchlater will save the transcript and use your web OpenAI credits.'))
      return respond({error:'cancelled'});
    try { respond(await chrome.runtime.sendMessage({type:'luna-web-captions',id})); }
    catch { respond({error:'interrupted'}); }
  });
  // Don't accept an arbitrary URL from a page event. Check this particular
  // pending share in the site's own stores, without opening its session store.
  async function pendingShare({account,id,job}) {
    const db=await new Promise((resolve,reject)=>{
      const open=indexedDB.open('watchlater-library-'+account);
      open.onupgradeneeded=()=>open.transaction.abort();
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>resolve(open.result);
    });
    try {
      const tx=db.transaction(['videos','library']);
      const video=tx.objectStore('videos').get(id);
      const lists=tx.objectStore('library').get('lists');
      const transcript=tx.objectStore('library').get('transcript:'+id);
      await new Promise((resolve,reject)=>{
        tx.oncomplete=resolve;
        tx.onabort=()=>reject(tx.error);
      });
      const row=video.result;
      return row?.needsCaptions===true && row.job===job && !row.archived && !transcript.result?.content &&
        !lists.result?.some(list=>list.hidden && row.lists?.includes(list.id));
    } finally {db.close();}
  }
  let reading=false;
  const attempted=new Set();
  document.addEventListener('watchlater-shared-video',async event=>{
    const button=event.target;
    let input;
    try {input=JSON.parse(event.detail);} catch {return;}
    const {account,id,job,request}=input||{};
    if (!button.matches?.('button[data-caption-batch]') || reading ||
        !/^[a-f0-9]{32}$/.test(account) || !/^[\w-]{11}$/.test(id) ||
        typeof job!=='string' || !job || !/^[\da-f-]{36}$/.test(request)) return;
    const active=()=>button.isConnected && button.dataset.request===request &&
      location.pathname==='/summaries.html' && document.querySelector('.wl-sync')?.dataset.phase==='synced';
    if (!active() || document.hidden) return;
    event.preventDefault();
    const report=fields=>button.dispatchEvent(new CustomEvent('watchlater-batch',{
      detail:JSON.stringify({request,...fields})
    }));
    reading=true;
    try {
      if (attempted.has(job) || !await pendingShare(input) || !active() || document.hidden) return;
      attempted.add(job);
      const result=await chrome.runtime.sendMessage({type:'luna-web-captions',id});
      if (button.isConnected && button.dataset.request===request) report({id,result});
    } catch { /* An interrupted save remains available for a manual retry. */ }
    finally { reading=false; report({done:true}); }
  });
  // Freeze a small list at the trusted click. One prompt names every URL
  // and navigation, cancellation or a hidden library stops the batch.
  document.addEventListener('click',async event=>{
    const button=event.target.closest?.('button[data-caption-batch]');
    if (!button || !event.isTrusted || event.button!==0 || document.hidden || reading) return;
    const ids=button.dataset.captionBatch.split(',');
    const request=button.dataset.request;
    if (!/^[\da-f-]{36}$/.test(request||'') || ids.length>5 || !ids.every(id=>/^[\w-]{11}$/.test(id))) return;
    const active=()=>button.isConnected && button.dataset.request===request && location.pathname==='/summaries.html';
    const report=fields=>button.dispatchEvent(new CustomEvent('watchlater-batch',{
      detail:JSON.stringify({request,...fields})
    }));
    const urls=ids.map(id=>'https://www.youtube.com/watch?v='+id).join('\n');
    if (!window.confirm('Save available YouTube captions to Watchlater?\n\n'+urls+
        '\n\nA muted tab will open for each video. No summaries or API credits.')) return report({cancelled:true});
    reading=true;
    try {
      for (const id of ids) {
        if (!active() || document.hidden) break;
        report({start:id});
        const result=await chrome.runtime.sendMessage({type:'luna-web-captions',id});
        if (!active()) break;
        report({id,result});
        if (result?.error==='busy' || result?.error==='interrupted') break;
      }
    } catch { /* Reloading the extension can interrupt an active read. */ }
    finally {
      reading=false;
      if (active()) report({done:true});
    }
  });
  // Caption requests require a real click and confirmation in browser UI.
  document.addEventListener('click',async event=>{
    if (!event.isTrusted || event.button !== 0 || document.hidden) return;
    const retryId=event.target.closest?.('button[data-caption-retry]')?.dataset.captionRetry;
    retry=/^[\w-]{11}$/.test(retryId||'') ? {id:retryId,until:performance.now()+3000} : null;
    const button = event.target.closest?.('button[data-caption-request]');
    if (!button || !button.isConnected) return;
    const {captionRequest:request,videoId:id} = button.dataset;
    if (!/^[\w-]{11}$/.test(id||'') || !/^[\da-f-]{36}$/.test(request||'')) return;
    const respond = result=>{
      if (!button.isConnected || button.dataset.captionRequest !== request || button.dataset.videoId !== id) return;
      button.dispatchEvent(new CustomEvent('watchlater-captions',{detail:JSON.stringify({request,result})}));
    };
    if (!window.confirm('Read captions for this video with Minimal Video Speed?\n\nhttps://www.youtube.com/watch?v='+id+
      '\n\nA muted YouTube tab will open briefly. The text and timestamps will appear in Watchlater for you to review before saving.'))
      return respond({error:'cancelled'});
    try { respond(await chrome.runtime.sendMessage({type:'luna-web-captions',id})); }
    catch { respond({error:'interrupted'}); }
  });
})();
