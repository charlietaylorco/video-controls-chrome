// Main world, library page only. This uses the same save-only transaction
// as the app, including duplicate detection and encrypted sync.
(() => {
  if (window.top !== window || location.origin !== 'https://watchlater-library.charlie-36f.workers.dev') return;
  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== location.origin || location.pathname !== '/summaries.html' ||
        event.data?.type !== 'overlay-save' || !event.ports[0]) return;
    const port = event.ports[0];
    try {
      const {id,title,author,durationSeconds} = event.data.video;
      if (!/^[\w-]{11}$/.test(id || '')) return port.postMessage({ok:false});
      const result = await globalThis.Watchlater.browser.runtime.sendMessage({
        type:'luna-add', pageUrl:'https://www.youtube.com/watch?v=' + id, saveOnly:true, title, author, durationSeconds
      });
      port.postMessage({ok:result?.ok, exists:result?.exists});
    } catch {
      port.postMessage({ok:false});
    } finally {
      port.close();
    }
  });
})();
