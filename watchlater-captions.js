// This isolated content script accepts only a real click and confirms the
// exact YouTube target in browser UI before asking the service worker.
(() => {
  if (window.top !== window || location.origin !== 'https://watchlater-library.charlie-36f.workers.dev' ||
      location.pathname !== '/summaries.html' || chrome.extension?.inIncognitoContext) return;
  document.documentElement.setAttribute('data-watchlater-captions','1');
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
