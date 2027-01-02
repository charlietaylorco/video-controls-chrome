import {api} from './api.mjs';
import {openShare} from './crypto.mjs';
import {$,node,action} from './ui.mjs';
import {videoURL} from './records.mjs';

// A signed-in client turns the encrypted deposits into ordinary saves.
// Metadata lookup and caption consent stay out of the share sheet.
export function collectShares(app) {
  const {account,sync,store,videos}=app;
  let busy=false;
  async function collect({head,shares}={}) {
    if (!shares || busy || sync.stopped || app.restoring || document.hidden) return;
    busy=true;
    try {
      while (!sync.stopped && !app.restoring && !document.hidden) {
        const {items,lease}=await api('shares',{action:'claim',head},account);
        if (!items.length) break;
        const done=[];
        for (const item of items) {
          if (sync.stopped || app.restoring) return;
          let link;
          try { link=await openShare(account,item); }
          catch {
            // An invalid envelope cannot be imported or block later shares.
            app.toast('Couldn’t verify a shared link. Share the video again.');
            done.push(item.box);
            continue;
          }
          const result=await videos.save(videoURL(link.id),{sharedAt:link.sharedAt});
          if (result.ok) done.push(item.box);
        }
        // A concurrent exchange may have started before the save.
        if (sync.active) await sync.active;
        const status=await sync.sync();
        if ((await store.status()).pending || sync.stopped) return;
        await api('shares',{action:'finish',lease,done},account);
        if (done.length!==items.length || items.length<5) break;
        head=status.head;
      }
    } catch {
      if (!sync.stopped) app.toast('Shared links will retry on the next sync.');
    } finally { busy=false; }
  }
  return collect;
}

// The companion handles the trusted click, URL confirmation and tab lifetime.
// Keep each result bound to the save that was visible when the user clicked.
export function offerCaptions(app) {
  if (!document.documentElement.dataset.watchlaterBatch) {
    // A cached document can finish loading its modules before document_end.
    if (document.readyState!=='complete') window.addEventListener('load',()=>offerCaptions(app),{once:true});
    return;
  }
  const notice=node('aside',undefined,'wl-work wl-shared');
  const label=node('span');
  label.setAttribute('role','status');
  let busy=false,rows=[],timer,updates=Promise.resolve(),saved;
  const read=action('Read captions',event=>{
    if (!event.isTrusted || busy) return;
    busy=true;
    read.disabled=true;
    saved=0;
    read.dataset.request=crypto.randomUUID();
    label.textContent='Waiting for YouTube…';
    timer=setTimeout(finish,330000);
  },'wl-link');
  function finish(cancelled=false) {
    delete read.dataset.request;
    clearTimeout(timer);
    if (!cancelled) app.toast('Captions saved for '+saved+' of '+rows.length+' videos.');
    busy=false;
    read.disabled=false;
    void refresh();
  }
  read.addEventListener('watchlater-batch',event=>{
    let reply;
    try {reply=JSON.parse(event.detail);} catch {return;}
    if (!busy || reply?.request!==read.dataset.request) return;
    updates=updates.then(async()=>{
      if (reply.request!==read.dataset.request) return;
      if (reply.cancelled || reply.done) return finish(reply.cancelled);
      if (reply.start) {
        const index=rows.findIndex(row=>row.id===reply.start);
        if (index>=0) label.textContent='Reading captions · '+(index+1)+' of '+rows.length;
        return;
      }
      const row=rows.find(row=>row.id===reply.id);
      if (row && await app.videos.saveCaptions(row,reply.result)) saved++;
    }).catch(()=>finish());
  });
  const dismiss=action('Dismiss',()=>{
    if (busy) finish(true);
    notice.remove();
  },'wl-link');
  notice.append(label,read,dismiss);
  notice.hidden=true;
  $('.page-header').after(notice);
  async function refresh() {
    if (busy || !notice.isConnected) return;
    const {items,lists}=await app.db.library();
    if (busy) return;
    const hidden=new Set(lists.filter(l=>l.hidden).map(l=>l.id));
    rows=items.filter(row=>row.needsCaptions && !row.archived && !row.lists?.some(id=>hidden.has(id))).slice(0,5);
    notice.hidden=!rows.length;
    read.dataset.captionBatch=rows.map(row=>row.id).join(',');
    label.textContent=rows.length===1?'1 shared video without captions':rows.length+' shared videos without captions';
  }
  Watchlater.browser.runtime.onMessage.addListener(message=>{
    if (message.type==='luna-changed') void refresh();
  });
  void refresh();
}
