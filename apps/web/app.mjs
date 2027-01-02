import {login,loginPage,destination} from './auth.mjs';
import {identity,openStore} from './store.mjs';
import {collectShares,offerCaptions} from './shares.mjs';
import {Sync} from './sync.mjs';
import {accountActions} from './account.mjs';
import {runtime} from './runtime.mjs';
import {agents} from './agents.mjs';
import {validId,videoURL} from './records.mjs';
import {nativeClient,installIOS,loggedOut,failed} from './ios.mjs';
import {$,node,action,dialog,explain} from './ui.mjs';

const screen=document.body.dataset.screen;
const labels={synced:'Synced',syncing:'Syncing…',pending:'Saved locally',offline:'Offline',
  uploading:'Restoring…',conflict:'Review changes',signed_out:'Sign in',account_changed:'Reconnect',full:'Storage full'};
function access(account) {
  const dialogOpen=$('dialog.wl-dialog[open]');
  if (dialogOpen) dialogOpen.close();
  location.replace('/?'+new URLSearchParams({unlock:'1',next:location.pathname+location.search+location.hash}));
}
// Keep the menu beside its button even when the contents need to scroll.
function anchorSettings(menu,trigger) {
  function position() {
    const {right,bottom}=trigger.getBoundingClientRect();
    const width=Math.min(parseFloat(getComputedStyle(menu).getPropertyValue('--width')),innerWidth-24);
    const top=Math.max(12,Math.min(bottom+6,innerHeight-180));
    menu.style.left=Math.max(12,Math.min(right-width,innerWidth-width-12))+'px';
    menu.style.top=top+'px';
    menu.style.maxHeight=innerHeight-top-12+'px';
  }
  menu.addEventListener('beforetoggle',event=>{
    if (event.newState==='open') {
      position();
      window.addEventListener('resize',position);
      window.addEventListener('scroll',position);
    } else {
      window.removeEventListener('resize',position);
      window.removeEventListener('scroll',position);
    }
  });
}
function navigation(app) {
  const row=node('div',undefined,'wl-account-row');
  const sync=action('Syncing…',()=>{
    if (app.state.phase==='conflict') return app.actions.review(app.state.error);
    if (app.state.phase==='synced') return app.sync.sync().catch(()=>{});
    app.actions.open();
  },'wl-sync');
  const profile=action('',()=>app.actions.open(),'wl-user');
  profile.ariaLabel='Account for '+app.account.name;
  profile.setAttribute('aria-haspopup','dialog');
  profile.title=profile.ariaLabel;
  profile.append(node('span',app.account.name.at(0).toUpperCase()),node('bdi',app.account.name));
  row.append(sync,profile);
  if (nativeClient) {
    // Swift presents its own account and sync controls.
    row.hidden=true;
    document.body.append(row);
  } else if (screen==='summaries') {
    const menu=$('#themes');
    menu.append(row);
    anchorSettings(menu,$('#view-toggle'));
  } else {
    const link=$('.library-link');
    link.firstChild.textContent='Back to library ';
    $('.sidebar').append(link,row);
  }
  const toast=node('div',undefined,'wl-toast');
  toast.setAttribute('role','status');
  toast.hidden=true;
  document.body.append(toast);
  let hide;
  app.toast=text=>{
    const target=Array.from(document.querySelectorAll('dialog[open]')).at(-1)||document.body;
    target.append(toast);
    toast.hidden=false;
    toast.textContent=text;
    clearTimeout(hide);
    hide=setTimeout(()=>{toast.hidden=true;},4400);
  };
  return ({phase,error,status})=>{
    app.state={phase,error,status};
    sync.textContent=labels[phase]||'Sync paused';
    sync.dataset.phase=phase;
    sync.title=error?explain(error):phase==='synced'?'Sync now':sync.textContent;
    app.statusChanged?.();
    app.iosStatus?.();
    if (status) app.agents?.observe(status);
    if (phase==='synced') {
      void app.collectShares?.(status);
      app.sharesSynced?.();
    }
    if (['signed_out','account_changed'].includes(phase)) access(app.account);
  };
}
function loadScreen() {
  const script=node('script');
  script.src='/'+screen+'-screen.js';
  return new Promise((resolve,reject)=>{
    script.onload=resolve;
    script.onerror=reject;
    document.body.append(script);
  });
}
function sharedScreens(app) {
  const {actions}=app;
  if (screen==='summaries') {
    $('#export-content').onclick=event=>{
      event.currentTarget.closest(':popover-open')?.hidePopover();
      void actions.exportContent();
    };
    Object.assign(MVSSummaryClient.errors,{
      caption_cancelled:'Caption request cancelled. No summary was generated.',
      caption_busy:'The extension is reading another video. Try again shortly.',
      helper:'Couldn’t reach the summary service. Check your connection and retry.',
      missing_key:'Check your OpenAI key in Account → Web connections.',
      interrupted:'This summary was interrupted. Retry when you’re ready.',
      no_captions:'No captions available. Read them with the extension or add a transcript.'
    });
    const restored=sessionStorage.getItem('watchlater-restored');
    if (restored!==null) {
      sessionStorage.removeItem('watchlater-restored');
      app.toast('Backup restored · '+restored+' video'+(restored==='1'?'':'s'));
    }
    const shared=/^#add=([\w-]+)$/.exec(location.hash);
    if (shared || new URL(location.href).searchParams.has('add')) {
      history.replaceState(null,'','/summaries.html');
      $('#add').click();
      if (shared && validId(shared[1])) $('#url').value=videoURL(shared[1]);
      else if (shared) $('#invalid').textContent='Share a single YouTube video or paste its link.';
    }
  }
  if (screen==='options') {
    $('#backup-export').onclick=actions.exportFile;
    $('#backup-restore').onclick=()=>actions.importFile();
    $('#export-content').onclick=()=>actions.exportContent();
    const group=node('div',undefined,'wl-settings-actions');
    group.append(action('Web connections',actions.connections,'save-button'),action('Agents & API',app.agents.open,'save-button'),action('Manage account',actions.open,'save-button'));
    $('#connections .section-heading').after(group);
    if (!nativeClient) {
      const pip=$('#summaries-auto-pip').closest('label').querySelector('.setting-hint');
      pip.textContent='Both automatic modes need the Minimal Video Speed extension in Chrome or Helium. Click in the player before switching tabs or windows.';
    }
    const explanation=node('p','The − and + controls use your speed step and the speeds YouTube offers for each video. Website overlays, hover controls and focus rules travel with your backup for use in the extension.','wl-hint');
    $('#playback .section-heading').after(explanation);
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }
}
async function pausedWork(app) {
  const {provider,store}=app;
  let checking,readerAllowed=false;
  async function inspect() {
    const data=await store.storage.local.get(['readerDeleteQueue','readerSummaryJobs']);
    return Object.values(data.readerDeleteQueue||{}).filter(j=>j.state!=='failed').length+
      Object.values(data.readerSummaryJobs||{}).filter(j=>j.status==='pending').length;
  }
  app.readerReady=async()=>{
    if (readerAllowed) return true;
    if (checking) return checking;
    if (!await inspect()) return true;
    checking=new Promise(resolve=>{
      const d=dialog('Resume Reader actions?','Your saved queue may include moves and deletions. Review queued actions in the extension before continuing. Resuming will send them to Reader with your saved token.');
      d.setAction('Resume Reader actions',async()=>{
        readerAllowed=true;
        await Promise.all([provider.watch.resume(),provider.reader.resume()]);
        d.root.close();
        $('#wl-work')?.remove();
      });
      d.root.addEventListener('close',()=>{checking=null;resolve(readerAllowed);});
      d.show();
    });
    return checking;
  };
  if (!['summaries','watch'].includes(screen)) return;
  const rows=screen==='summaries'?(await app.db()).filter(r=>['queued','captions','generating','translating'].includes(r.status)):[];
  const count=screen==='watch'?await inspect():rows.length;
  if (!count) return;
  const notice=node('aside',undefined,'wl-work');
  notice.id='wl-work';
  const resume=()=>{
    if (!rows.length) return app.readerReady();
    const d=dialog('Resume summaries?','Only resume work if it’s no longer running on another device. Queued summaries use your OpenAI credits. You can retry interrupted summaries individually.');
    d.setAction('Resume queue',async()=>{
      if (!await store.personal.get('openai').then(v=>v.openai)) {app.actions.connections();return;}
      await app.luna.resumeJobs();
      notice.remove();
      d.root.close();
    });
    d.show();
  };
  notice.append(node('span',count+' pending '+(rows.length?'summary jobs':'Reader actions')),action('Review',resume));
  $('.page-header').after(notice);
}
async function boot() {
  // These tools still back native iOS workspaces. Retire old web bookmarks.
  if (!nativeClient && (screen==='watch' || screen==='feed')) return location.replace('/summaries.html');
  if (!globalThis.crypto?.subtle || !globalThis.indexedDB || !globalThis.CompressionStream)
    throw Error('unsupported');
  // Older WebKit versions lack RegExp.escape. Search terms are inserted only
  // as complete alternatives or after whitespace in the shared search code.
  if (!RegExp.escape) RegExp.escape=value=>String(value).replace(/[\\^$.*+?()[\]{}|/]/g,'\\$&');
  if (globalThis.isSecureContext && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/sw.js',{type:'module',updateViaCache:'none'}).catch(()=>{});
  }
  const account=await identity();
  if (screen==='account') {
    if (!account || new URL(location.href).searchParams.has('unlock')) loggedOut(!!account);
    return login(account);
  }
  if (!account) return loginPage();
  const connecting=screen==='summaries' && location.hash.startsWith('#connect=');
  const authorization=connecting?new URLSearchParams(location.hash.slice(1)).get('connect'):null;
  if (connecting) history.replaceState(null,'','/summaries.html');
  const channel=globalThis.BroadcastChannel && new BroadcastChannel('watchlater-'+account.id);
  const app={screen,account,channel};
  const report=navigation(app);
  const store=app.store=await openStore(account,(tables,events)=>{
    app.changed?.(events);
    app.iosChanged?.(tables);
    channel?.postMessage({kind:'local',tables,events});
    app.sync.schedule();
  });
  let initial=true;
  const sync=app.sync=new Sync(account,store,{report,refresh(tables,replace,events){
    if (app.restoring) return;
    channel?.postMessage({kind:replace?'replace':'cloud',tables,events});
    if (initial) return;
    if (replace) location.reload();
    else app.refresh?.(tables,events);
  }});
  app.actions=accountActions(app);
  app.agents=agents(app);
  if (channel) channel.onmessage=({data})=>{
    if (data.kind==='logout') {
      sync.stop();
      store.close();
      document.body.replaceChildren();
      location.replace('/');
    } else if (data.kind==='replace') location.reload();
    else if (data.kind==='credential') void identity().then(current=>{
      if (current?.id===account.id) account.wrapped=current.wrapped;
    });
    else if (data.kind==='message') app.emit?.(data.message);
    else if (data.kind==='cloud'||data.kind==='local') app.refresh?.(data.tables,data.events);
  };
  window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
  try {await sync.sync();}
  catch(error) {
    if (['signed_out','account_changed'].includes(error.code)) return;
    const {initialized,pending}=await store.status();
    // Don't present a never-downloaded account as an empty library.
    if (!initialized && !pending && error.code!=='conflict') throw error;
  }
  runtime(app);
  await pausedWork(app);
  await loadScreen();
  await globalThis.Watchlater?.libraryReady;
  sharedScreens(app);
  initial=false;
  document.body.removeAttribute('data-loading');
  sync.watch();
  installIOS(app);
  if (!nativeClient && screen==='summaries') offerCaptions(app);
  app.collectShares=collectShares(app);
  void app.collectShares(app.state.status);
  if (app.state.phase==='conflict') app.actions.review(app.state.error);
  else if (connecting) await app.agents.connect(authorization);
  window.dispatchEvent(new Event('watchlater-ready'));
}
boot().catch(error=>{
  failed(error);
  const main=node('main',undefined,'wl-auth');
  const message=error?.message==='unsupported'?'Use a current browser with secure storage and HTTPS.':explain(error);
  main.append(node('h1','Watchlater'),node('p',message),action('Try again',()=>location.reload(),'wl-primary'));
  document.body.dataset.screen='account';
  document.body.replaceChildren(main);
  document.body.removeAttribute('data-loading');
  console.error('Watchlater initialization failed',error?.name,error?.code||'',error?.stack?.split('\n')[1]||'');
});
