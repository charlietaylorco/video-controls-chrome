import {version} from './version.mjs';
import {playerOrigin} from './player-origin.mjs';
import {playbackControls} from './playback.mjs';
import {connections} from './providers.mjs';
import {readerDocument} from './reader.mjs';
import {installVideos} from './videos.mjs';
import {addChannel} from './channels.mjs';

function eventHub() {
  const subscribers=new Set();
  return {
    addListener:fn=>subscribers.add(fn),
    removeListener:fn=>subscribers.delete(fn),
    emit(...args){for (const fn of subscribers) fn(...args);}
  };
}
function openVideo(input) {
  if (!MVSReaderCore.canonical(input)) return;
  window.open(input,'_blank','noopener');
}
function detectLanguage(text) {
  if (!globalThis.LanguageDetector) return Promise.resolve({languages:[],isReliable:false});
  return LanguageDetector.availability().then(async status=>{
    if (status!=='available') return {languages:[],isReliable:false};
    const detector=await LanguageDetector.create();
    try {
      const rows=await detector.detect(text);
      return {isReliable:rows[0]?.confidence>=.9,
        languages:rows.map(r=>({language:r.detectedLanguage,percentage:r.confidence*100}))};
    } finally {detector.destroy();}
  });
}
export function runtime(app) {
  const {store,screen,channel}=app;
  const local=store.storage.local, onChanged=eventHub(), onMessage=eventHub();
  const getURL=file=>new URL('/'+file,location.origin).href;
  const device=crypto.randomUUID();
  const runtime=Object.assign(store.runtime,{id:'watchlater',getURL,getManifest:()=>({version}),onMessage,
    openOptionsPage:()=>location.assign('/options.html'),sendMessage});
  const sender={id:runtime.id,url:getURL('summaries.html'),frameId:0};
  const emit=message=>onMessage.emit(message,sender);
  function notice(message) {
    emit(message);
    channel?.postMessage({kind:'message',message});
  }
  const db=app.db=MVSLuna.storage(indexedDB,activity=>notice({type:'summary-activity',...activity}),store.luna);
  const provider=app.provider=connections(app,runtime);
  runtime.streamAnswer=provider.streamAnswer;
  const timer=MVSWatchTimerService.create({runtime,storage:local});
  // A web page has no active Chromium tab or extension side panel. These
  // lookups are optional in the shared queue and player controllers.
  const browser={storage:{...store.storage,onChanged},runtime,i18n:{detectLanguage},
    tabs:{getCurrent:async()=>undefined,create:async({url})=>openVideo(url)}};
  const lockPrefix='watchlater-page-'+app.account.id+'-';
  if (navigator.locks) void navigator.locks.request(lockPrefix+device,()=>new Promise(resolve=>{
    window.addEventListener('pagehide',()=>resolve(),{once:true});
  }));
  runtime.getContexts=async()=>{
    const held=(await navigator.locks?.query())?.held||[];
    return held.filter(lock=>lock.name.startsWith(lockPrefix)).map(lock=>({documentId:lock.name.slice(lockPrefix.length)}));
  };
  const luna=app.luna=MVSLuna.create(browser,db,provider.captions,provider.generate,provider.metadata,{
    autoResume:false,preserveOriginal:true,
    translateCaptions:async()=>(await store.personal.get('translateCaptions')).translateCaptions===true
  });
  const library=msg=>luna.handle(msg,sender);
  app.library=library;
  app.busy=()=>luna.busy||provider.busy;
  function sendMessage(msg,callback) {
    const task=dispatch(msg);
    if (!callback) return task;
    task.then(callback,error=>{
      runtime.lastError=error;
      try {callback();} finally {runtime.lastError=undefined;}
    });
  }
  async function dispatch(msg) {
    if (msg.type==='luna-changed'||msg.type.startsWith('summary-')) return notice(msg);
    if (msg.type==='open-summaries'||msg.type==='luna-open') {
      location.assign('/summaries.html');
      return {ok:true};
    }
    if (msg.type.startsWith('luna-')) {
      if (['luna-retry','luna-analyse'].includes(msg.type)) {
        const error=await app.videos.prepare(msg);
        if (error) return {error};
      }
      return library(msg);
    }
    if (msg.type==='viewing-timer') {
      if (navigator.locks) return navigator.locks.request('timer-'+app.account.id,()=>timer.handle(msg));
      return timer.handle(msg);
    }
    if (msg.type.startsWith('watch-list-')) {
      if (msg.type!=='watch-list-page' && msg.type!=='watch-list-undo-delete' &&
          !await app.readerReady?.()) return {ok:false,code:'missing_token'};
      return provider.watch.handle(msg,{scope:device});
    }
    return provider.destination(msg);
  }
  function changes(events={}) {
    for(const [area,event] of Object.entries(events)) onChanged.emit(event,area);
  }
  function refresh(tables,events) {
    app.iosChanged?.(tables);
    changes(events);
    if (tables.includes('library')) db.clearTranscriptCache();
    if (tables.includes('videos')||tables.includes('library')) emit({type:'luna-changed'});
    if (tables.includes('items')||tables.includes('summaries')) changes({local:{readerWatchChanged:{newValue:{at:Date.now()}}}});
  }
  app.changed=changes;
  app.refresh=refresh;
  app.emit=emit;
  const videos=app.videos=installVideos(app);
  globalThis.Watchlater={browser,openVideo,documentId:device,playerOrigin,saveOverlayVideo:videos.overlay,
    openReader:row=>readerDocument(app,row),
    playbackControls:(card,send,retry)=>playbackControls(card,send,retry,local),
    importFile:app.actions.importFile,exportContent:app.actions.exportContent,addVideo:videos.add,attachTranscript:videos.attach,
    providerFetch:provider.providerFetch,duration:provider.duration,channelId:provider.channelId,
    addChannel:(list,save)=>addChannel(app,list,save)};
  if (screen==='summaries') videos.setup();
}
