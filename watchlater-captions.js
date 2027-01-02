// The isolated companion handles incoming saves and outgoing caption requests.
(() => {
  if (window.top !== window || location.origin !== 'https://watchlater-library.charlie-36f.workers.dev' ||
      location.pathname !== '/summaries.html' || chrome.extension?.inIncognitoContext) return;
  document.documentElement.setAttribute('data-watchlater-captions','1');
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
