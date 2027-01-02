// The isolated companion handles incoming saves and outgoing caption requests.
(() => {
  if (window.top !== window || location.origin !== 'https://watchlater-library.charlie-36f.workers.dev' ||
      location.pathname !== '/summaries.html' || chrome.extension?.inIncognitoContext) return;
  document.documentElement.setAttribute('data-watchlater-captions','1');
  // Only the extension can initiate an overlay save. The page gets one
  // reply port, never access to extension storage or runtime messaging.
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab || location.pathname !== '/summaries.html') return;
    const phase = document.querySelector('.wl-sync')?.dataset.phase;
    const signedOut = phase === 'signed_out' || phase === 'account_changed';
    const ready = !signedOut && !document.body.hasAttribute('data-loading');
    if (message.type === 'overlay-ready') {
      reply({ready, signedOut});
      return;
    }
    if (message.type !== 'overlay-save' || !ready) return;
    const {port1, port2} = new MessageChannel();
    const timer = setTimeout(() => { port1.close(); reply({error:'unavailable'}); }, 4000);
    port1.onmessage = ({data}) => {
      clearTimeout(timer);
      port1.close();
      reply(data?.ok === true ? {ok:true, exists:data.exists === true} : {error:'unavailable'});
    };
    window.postMessage(message, location.origin, [port2]);
    return true;
  });
  // Caption requests require a real click and confirmation in browser UI.
  document.addEventListener('click',async event=>{
    if (!event.isTrusted || event.button !== 0 || document.hidden) return;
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
