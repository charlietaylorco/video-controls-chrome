// The signed-in web app owns its encryption keys, database and sync. Reuse
// its tab and leave it open for sync. Never put the video in a navigation URL.
globalThis.MVSOverlaySave = (() => {
  const origin = 'https://watchlater-library.charlie-36f.workers.dev';
  const library = origin + '/summaries.html';
  const isLibrary = url => url && new URL(url).origin === origin && new URL(url).pathname === '/summaries.html';
  const isLogin = url => url?.startsWith(origin + '/?next=%2Fsummaries.html');
  let opening;
  async function findLibrary(tabs) {
    const candidates = (await tabs.query({url:origin + '/*'})).filter(tab => !tab.incognito && !tab.discarded);
    return candidates.find(tab => isLibrary(tab.pendingUrl || tab.url)) ||
      candidates.find(tab => isLogin(tab.pendingUrl || tab.url)) ||
      tabs.create({url:library, active:false});
  }
  const generating = new Map();
  async function save(tabs, video, readCaptions) {
    try {
      opening ||= findLibrary(tabs).finally(() => { opening = null; });
      let tab = await opening;
      const deadline = Date.now() + (video.generate ? 30000 : 12000);
      while (Date.now() < deadline) {
        if (tab.incognito) break;
        if (isLogin(tab.pendingUrl || tab.url)) return {error:'sign_in'};
        if (!tab.pendingUrl && tab.status === 'complete') {
          if (!isLibrary(tab.url)) break;
          // An already open page can predate installation of this bridge.
          const state = await tabs.sendMessage(tab.id, {type:'overlay-ready'}, {frameId:0}).catch(() => null);
          if (!state) return {error:'reload'};
          if (state.signedOut) return {error:'sign_in'};
          if (state.ready) {
            const send = continuation => tabs.sendMessage(tab.id, {type:'overlay-save', video, continuation}, {frameId:0});
            const saved = await send();
            if (!video.generate || !saved?.ok || saved.summary !== 'captions') return saved;
            try {
              const transcript = await readCaptions();
              if (transcript.error === 'interrupted') return {ok:true,summary:'interrupted'};
              const result = await send({token:saved.token, transcript});
              return result?.ok ? result : {error:'changed'};
            } catch {
              return {ok:true,summary:'interrupted'};
            }
          }
        }
        await new Promise(resolve => setTimeout(resolve, 200));
        tab = await tabs.get(tab.id);
      }
    } catch {
      // A closed tab or an interrupted response cannot confirm a save.
    }
    return {error:'unavailable'};
  }
  return (tabs, video, readCaptions) => {
    if (!video.generate) return save(tabs,video);
    if (!generating.has(video.id)) {
      generating.set(video.id,save(tabs,video,readCaptions).finally(()=>generating.delete(video.id)));
    }
    return generating.get(video.id);
  };
})();
