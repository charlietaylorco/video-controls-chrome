// Main world, library page only. The signed-in app owns generation and sync.
(() => {
  if (window.top !== window || location.origin !== 'https://watchlater-library.charlie-36f.workers.dev') return;
  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== location.origin || location.pathname !== '/summaries.html' ||
        event.data?.type !== 'overlay-save' || !event.ports[0]) return;
    const port = event.ports[0];
    try {
      const {id,title,author,durationSeconds} = event.data.video;
      if (!/^[\w-]{11}$/.test(id || '')) return port.postMessage({ok:false});
      const app = globalThis.Watchlater;
      if (app.saveOverlayVideo) {
        return port.postMessage(await app.saveOverlayVideo(event.data.video,event.data.continuation));
      }
      // An older offline shell can still save the link. Don't claim a
      // summary was queued or create a new save on a stale continuation.
      if (event.data.continuation) return port.postMessage({ok:false});
      const result = await app.browser.runtime.sendMessage({
        type:'luna-add', pageUrl:'https://www.youtube.com/watch?v=' + id, saveOnly:true, title, author, durationSeconds
      });
      port.postMessage({ok:result?.ok, exists:result?.exists, summary:'reload'});
    } catch {
      port.postMessage({ok:false});
    } finally {
      port.close();
    }
  });
})();
