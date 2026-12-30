import {login,loginPage,destination} from './auth.mjs';
import {identity,openStore} from './store.mjs';
import {Sync} from './sync.mjs';
import {accountActions} from './account.mjs';
import {runtime} from './runtime.mjs';
import {agents} from './agents.mjs';
import {validId,videoURL} from './records.mjs';
import {installIOS,loggedOut,failed} from './ios.mjs';
import {$,node,action,dialog,explain} from './ui.mjs';

const screen=document.body.dataset.screen;
const labels={synced:'Synced',syncing:'Syncing…',pending:'Saved locally',offline:'Offline',
  uploading:'Restoring…',conflict:'Review changes',signed_out:'Sign in',account_changed:'Reconnect',full:'Storage full'};
function access(account) {
  const dialogOpen=$('dialog.wl-dialog[open]');
  if (dialogOpen) dialogOpen.close();
  location.replace('/?'+new URLSearchParams({unlock:'1',next:location.pathname+location.search+location.hash}));
}
function navigation(app) {
  const header=node('header',undefined,'wl-top');
  const bar=node('div',undefined,'wl-bar');
  const brand=node('a','Watchlater','wl-brand');
  brand.href='/summaries.html';
  const icon=node('img');
  icon.src='/icons/watchlater-64.png';
  icon.alt='';
  brand.prepend(icon);
  const nav=node('nav');
  nav.ariaLabel='Watchlater';
  for(const [path,label] of [['summaries','Library'],['watch','Recent saves'],['feed','YT Lists'],['options','Settings']]) {
    const link=node('a',label);
    link.href='/'+path+'.html';
    if (path===screen) link.setAttribute('aria-current','page');
    nav.append(link);
  }
  const sync=action('Syncing…',()=>{
    if (app.state.phase==='conflict') return app.actions.review(app.state.error);
    if (app.state.phase==='synced') return app.sync.sync().catch(()=>{});
    app.actions.open();
  },'wl-sync');
  const profile=action(app.account.name,()=>app.actions.open(),'wl-user');
  profile.ariaLabel='Account for '+app.account.name;
  profile.setAttribute('aria-haspopup','dialog');
  profile.title=profile.ariaLabel;
  profile.prepend(node('span',app.account.name.at(0).toUpperCase()));
  bar.append(brand,nav,sync,profile);
  header.append(bar);
  document.body.prepend(header);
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
      setup:'Finish setting up captions and your OpenAI key, then try again.',
      helper:'Couldn’t reach the summary service. Check your connection and retry.',
      missing_key:'Check your OpenAI key in Account → Web connections.',
      interrupted:'This summary was interrupted. Retry when you’re ready.',
      no_captions:'Use Edit transcript in the video menu to add captions, then retry.'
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
      const d=dialog('Resume Reader actions?','Your saved queue may include moves and deletions. Review the actions in Recent saves first. Resuming will send them to Reader with your saved token.');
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
