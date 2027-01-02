const extension=globalThis.browser||chrome;
extension.runtime.onMessage.addListener((message,sender)=>{
  if (message?.type!=='open-summaries'||sender.id!==extension.runtime.id||!sender.tab) return;
  const url=new URL(sender.url||'about:blank');
  if (['https://youtube.com','https://www.youtube.com','https://m.youtube.com'].includes(url.origin))
    void extension.tabs.create({url:'https://watchlater-library.charlie-36f.workers.dev/summaries.html'});
});
