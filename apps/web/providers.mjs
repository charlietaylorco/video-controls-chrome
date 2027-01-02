import {api,request,problem} from './api.mjs';
import {parseTranscript} from './transcripts.mjs';

export function connections(app,runtime) {
  const {store,account}=app;
  const supportsDownie=/Mac/.test(navigator.platform) && !navigator.maxTouchPoints && !/WatchlaterIOS/.test(navigator.userAgent);
  document.body.toggleAttribute('data-downie',supportsDownie);
  const local=store.storage.local;
  const key=async name=>(await store.personal.get(name))[name];
  async function providerFetch(input,init={}) {
    const url=new URL(input);
    const dest={'https://readwise.io':'reader','https://api.raindrop.io':'raindrop'}[url.origin];
    if (url.origin==='https://www.youtube.com' && url.pathname==='/feeds/videos.xml')
      return request('channels',{id:url.searchParams.get('channel_id')},account,init.signal);
    if (!dest) throw problem('forbidden');
    const token=new Headers(init.headers).get('Authorization')?.split(' ')[1];
    return fetch('/api/'+dest,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
      signal:init.signal||AbortSignal.timeout(20000),
      headers:{'Content-Type':'application/json','X-Watchlater':'1','X-Vault':account.id},
      body:JSON.stringify({path:url.pathname+url.search,method:init.method||'GET',body:init.body,key:token})});
  }
  async function metadata({id},explicit=false) {
    const token=await key('youtube');
    // Scrolling through restored saves must not disclose the whole library
    // or consume API quota. Only resolve a new link at the user's request.
    if (!explicit) return {};
    return api('metadata',{id,key:token},account,AbortSignal.timeout(10000));
  }
  const channelId=async url=>{
    const path=new URL(url).pathname;
    const id=path.match(/^\/channel\/(UC[\w-]{22})(?:\/|$)/)?.[1];
    if (id) return id;
    const handle=path.match(/^\/(@[^/]+)/)?.[1],token=await key('youtube');
    if (!handle || !token) return null;
    const data=await api('channels',{handle:decodeURIComponent(handle),key:token},account);
    return data.items?.[0]?.id || null;
  };
  const duration=async id=>{
    if (!await key('youtube')) return null;
    return (await metadata({id},true)).duration;
  };
  async function captions(_,row,signal) {
    const previous=await app.db.transcript(row.id,row.job);
    if (previous.content) return {...previous,title:row.title,author:row.author,duration:row.duration};
    const token=await key('creator');
    if (!token) return {error:'no_captions'};
    try {
      const response=await request('captions',{id:row.id,key:token},account,signal);
      const transcript=parseTranscript(await response.text());
      const details=await metadata(row,true).catch(()=>({}));
      return {...transcript,...details};
    } catch (error) {return {error:error.code==='rate'?'limit':'no_captions'};}
  }
  let outstanding=0;
  async function generate(data) {
    const token=await key('openai');
    if (!token) return {error:'missing_key'};
    outstanding++;
    try {return await api('generate',{key:token,data},account,AbortSignal.timeout(255000));}
    catch (error) {return {error:error.code==='rate'?'limit':'api'};}
    finally {outstanding--;}
  }
  async function streamAnswer(data,signal,append) {
    const token=await key('openai');
    if (!token) return {error:'missing_key'};
    outstanding++;
    const timeout=AbortSignal.timeout(255000);
    try {
      const response=await request('chat',{key:token,data},account,AbortSignal.any([signal,timeout]));
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
      let partial='';
      for (;;) {
        const {value,done}=await reader.read();
        if (done) break;
        const lines=(partial+value).split('\n');
        partial=lines.pop();
        for (const line of lines) {
          const chunk=JSON.parse(line);
          if(typeof chunk.delta==='string') append(chunk.delta);
          else if (chunk.done) return {ok:true};
          else return {error:chunk.error||'api'};
        }
      }
      return {error:'api'};
    } catch(error) {return {error:signal.aborted?'stopped':error.code==='rate'?'limit':'api'};}
    finally {outstanding--;}
  }
  const history=MVSReaderWatchStore.create({runtime,connection:store.reader,storage:local,
    notify:videoUrl=>local.set({readerWatchChanged:{videoUrl,at:Date.now(),revision:crypto.randomUUID()}})});
  const documents=MVSReaderService.create({runtime,storage:local,fetch:providerFetch,history});
  const reader=MVSReaderSummaryService.create({runtime,storage:local,
    cachedSummary:(...args)=>history.cachedSummary(...args),reader:documents});
  // A direct, user-initiated document check must work even during the
  // scheduled wait for Reader to finish its summary.
  async function readerDocument(message,context) {
    outstanding++;
    try {return await documents.handle(message,context);}
    finally {outstanding--;}
  }
  const watch=MVSReaderWatchService.create({runtime,store:history,reader,storage:local});
  async function flags(name,url) {
    const old=(await local.get(name))[name]||{};
    const entries=Object.entries(old).filter(([key,at])=>key!==url&&Number.isFinite(at))
      .sort(([,a],[,b])=>b-a).slice(0,1999);
    return {[url]:Date.now(),...Object.fromEntries(entries)};
  }
  async function saveToReader(url,message) {
    const {readerToken}=await local.get('readerToken');
    if (!readerToken) return {ok:false,code:'missing_token'};
    if (!await app.readerReady()) return {ok:false,code:'cancelled'};
    const {title,author}=message;
    await history.ready();
    const response=await providerFetch('https://readwise.io/api/v3/save/',{
      method:'POST',headers:{Authorization:'Token '+readerToken.trim()},
      body:JSON.stringify({url,saved_using:'Watchlater',title,author})
    });
    if (!response.ok) return {ok:false,code:'reader_error',status:response.status};
    const result=await response.json().catch(()=>null);
    const id=result?.id;
    let stateWarning=false;
    try {
      const meta={title,author};
      if (MVSReaderCore.canonical(message.durationVideoUrl)===url)
        Object.assign(meta,{durationVideoUrl:url,durationSeconds:MVSReaderCore.durationSeconds(message.durationSeconds),
          durationIsLive:message.durationIsLive===true});
      const existingSummary=!!await history.cachedSummary(url,id);
      await reader.recordSave(url,id,{alreadyExists:response.status===200,existingSummary});
      await reader.remember(url,id,()=>flags('readerSavedUrls',url));
      await history.recordSave(url,id,meta,{openExisting:message.openExisting===true});
    } catch {stateWarning=true;}
    return {ok:true,stateWarning,url:result?.url||url,alreadyExists:response.status===200,id};
  }
  async function saveToRaindrop(url) {
    const {raindropToken,raindropTags,raindropCollectionId:id}=await local.get(['raindropToken','raindropTags','raindropCollectionId']);
    if (!raindropToken) return {ok:false,code:'missing_token'};
    const tags=[...new Set((Array.isArray(raindropTags)?raindropTags:[]).filter(t=>typeof t==='string').map(t=>t.trim()).filter(Boolean))];
    const response=await providerFetch('https://api.raindrop.io/rest/v1/raindrop',{
      method:'POST',headers:{Authorization:'Bearer '+raindropToken.trim()},
      body:JSON.stringify({link:url,pleaseParse:{},collection:{$id:Number.isSafeInteger(id)&&id>0?id:-1},...(tags.length?{tags}:{})})
    });
    if (!response.ok || !(await response.json()).result)
      return {ok:false,code:[401,403].includes(response.status)?'unauthorized':'save_failed'};
    try {await local.set({raindropSavedUrls:await flags('raindropSavedUrls',url)});}
    catch {return {ok:true,stateWarning:true};}
    return {ok:true};
  }
  async function destination(message) {
    if (message.type==='open-reader-url' && /^https:\/\/read\.readwise\.io\//.test(message.url)) {
      window.open(message.url,'_blank','noopener');
      return {ok:true};
    }
    const url=MVSReaderCore.canonical(message.pageUrl);
    if (!url) return {ok:false,code:'invalid_url'};
    const kind=message.type==='watch-card-action'?message.action:
      ({'open-in-downie':'downie','save-to-reader':'reader','save-to-raindrop':'raindrop'})[message.type];
    outstanding++;
    try {
      if (kind==='reader') return await saveToReader(url,message);
      if (kind==='raindrop') return await saveToRaindrop(url);
      if (kind==='downie' && supportsDownie) {
        location.assign('downie://XUOpenLink?url='+encodeURIComponent(url));
        await local.set({downieSentUrls:await flags('downieSentUrls',url)});
        return {ok:true};
      }
      return {ok:false,code:'unsupported'};
    } catch {return {ok:false,code:'request_uncertain'};}
    finally {outstanding--;}
  }
  return {providerFetch,channelId,duration,metadata,captions,generate,streamAnswer,watch,reader,destination,document:readerDocument,
    get busy(){return !!outstanding || reader.busy || watch.busy;}};
}
