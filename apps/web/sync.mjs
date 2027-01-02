import {api,request,problem} from './api.mjs';
import {newToken,encodeFrame,decodeFrame} from './crypto.mjs';
import {backupRows} from './store.mjs';

// Only use this for an idempotent transfer. The server recognises repeated
// (upload, part) pairs, even when the lost response was the final commit.
async function transfer(send) {
  for(let attempt=0;;attempt++) {
    try { return await send(); }
    catch(error) {
      if (attempt>=2 || globalThis.navigator?.onLine===false ||
          !['TypeError','TimeoutError','SyntaxError'].includes(error.name)) throw error;
      await new Promise(resolve=>setTimeout(resolve,350*(attempt+1)));
    }
  }
}

// Only encrypted frames cross this boundary. Each revision is based on the
// last confirmed server revision. A stale writer must pull before retrying.
export class Cloud {
  constructor(account) { this.account=account; }
  status(){ return api('status',{},this.account); }
  async send(status,kind,rows,upload,{progress,signal}={}) {
    const {head,chunkBytes,maxBytes}=status;
    const frame={id:this.account.id,kind,upload,rev:head+1};
    const payload=await encodeFrame(this.account.key,frame,rows);
    if (payload.length+(kind==='patch'?status.bytes:0)>maxBytes) throw problem('full');
    const parts=Math.ceil(payload.length/chunkBytes);
    for(let part=0;part<parts;) {
      const last=part+1===parts;
      if (!signal?.aborted) progress?.({stage:last?'commit':'upload',done:part*chunkBytes,total:payload.length});
      const params=new URLSearchParams({base:head,part,parts,kind,upload});
      const chunk=payload.subarray(part*chunkBytes,(part+1)*chunkBytes);
      let committing=false;
      const result=await transfer(()=>{
        // A stop takes effect between chunks. Once the committing request
        // starts we must learn its outcome, including any retry.
        if (signal?.aborted && !committing) {
          if (part) void api('cancel',{upload},this.account).catch(()=>{});
          throw problem('upload_stopped');
        }
        committing=last;
        return api('write?'+params,chunk,this.account);
      });
      if (result.complete && result.head===frame.rev) return {...status,...result};
      if (!Number.isSafeInteger(result.next)||result.next<=part) throw problem('changed');
      part=result.next;
    }
    throw problem('interrupted');
  }
  async get(rev,progress) {
    const chunks=[];
    let parts=1,frame;
    for(let part=0;part<parts;part++) {
      const {headers,body}=await transfer(async()=>{
        const response=await request('read?rev='+rev+'&part='+part,null,this.account);
        return {headers:response.headers,body:await response.arrayBuffer()};
      });
      const upload=headers.get('X-Upload');
      if (frame && frame.upload!==upload) throw problem('changed');
      parts=Number(headers.get('X-Parts'));
      if (!Number.isInteger(parts)||parts<1||parts>256) throw problem('format');
      frame={id:this.account.id,kind:headers.get('X-Kind'),rev,upload};
      chunks.push(body);
      progress?.({stage:'verify',done:part+1,total:parts});
    }
    const payload=chunks.length===1?chunks[0]:await new Blob(chunks).arrayBuffer();
    return {frame,rows:await decodeFrame(this.account.key,frame,payload)};
  }
}

export class Sync {
  constructor(account,store,{report=()=>{},refresh=()=>{},cloud=new Cloud(account)}={}) {
    Object.assign(this,{account,store,cloud,report,refresh});
  }
  schedule(delay=700) {
    if (this.stopped || this.blocked) return;
    this.report({phase:navigator.onLine===false?'offline':'pending'});
    if (this.timer) return;
    this.timer=setTimeout(()=>{this.timer=null;this.sync().catch(()=>{});},delay);
  }
  watch() {
    const wake=()=>{ if (!document.hidden && !this.blocked) this.sync().catch(()=>{}); };
    const sleep=()=>{ if (document.hidden && this.timer && !this.blocked) this.sync().catch(()=>{}); };
    const controller=this.listeners=new AbortController();
    const options={signal:controller.signal};
    // A hidden tab can flush a scheduled edit. After pagehide, the document
    // can no longer start a reliable request. The next page reads the outbox
    // on startup, including a back/forward cache return (see app.mjs).
    window.addEventListener('pagehide',()=>this.stop(),options);
    window.addEventListener('online',wake,options);
    window.addEventListener('offline',()=>this.report({phase:'offline'}),options);
    window.addEventListener('focus',wake,options);
    document.addEventListener('visibilitychange',wake,options);
    document.addEventListener('visibilitychange',sleep,options);
    this.poll=setInterval(wake,45000);
  }
  stop() {
    this.stopped=true;
    this.listeners?.abort();
    clearInterval(this.poll);
    clearTimeout(this.timer);
  }
  locked(action) {
    if (navigator.locks) return navigator.locks.request('watchlater-'+this.account.id,action);
    return action();
  }
  async pull(status,preference) {
    let {rev}=await this.store.status();
    if (rev>status.head) throw problem('account_changed');
    while(rev<status.head) {
      const next=Math.max(status.first,rev+1);
      const {frame,rows}=await this.cloud.get(next);
      const previous=await this.store.outgoing();
      if (previous?.upload===frame.upload && previous.rev===rev && frame.kind!=='replace') {
        // The server committed but the reply was lost. A newer local edit
        // still has its own pending token and must survive acknowledgement.
        await this.store.acknowledge({...previous,rows},next);
      } else {
        const settings=async()=>{
          const areas=['local','sync'];
          return Object.fromEntries(await Promise.all(areas.map(async area=>{
            const keys=frame.kind==='patch'?rows.filter(row=>row[0]===area).map(row=>row[1]):null;
            return [area,keys?.length===0?{}:await this.store.storage[area].get(keys)];
          })));
        };
        const before=await settings();
        const touched=await this.store.apply(frame,rows,preference?.rev===next?preference.choices:undefined);
        if (touched.length) {
          const after=await settings(), events={};
          for(const area of Object.keys(after)) {
            for (const key of new Set([...Object.keys(before[area]),...Object.keys(after[area])])) {
              const oldValue=before[area][key],newValue=after[area][key];
              if (!MVSBackup.equal(oldValue,newValue)) (events[area]??=Object.create(null))[key]={oldValue,newValue};
            }
          }
          await this.refresh(touched,frame.kind==='replace',events);
        }
      }
      rev=next;
    }
  }
  async exchange(preference) {
    for (let round=0;round<4;round++) {
      if (this.stopped) throw problem('signed_out');
      try {
        const status=await this.cloud.status();
        await this.pull(status,preference);
        const info=await this.store.status();
        if (!status.head && !info.initialized) await this.store.confirmEmpty();
        if (!info.pending) return status;
        let whole=!status.head || status.head-status.first>=48 || status.bytes>status.maxBytes*.8;
        let plan=await this.store.changes(whole);
        if (plan.rev!==status.head) continue;
        const send=async ()=>{
          const {keys,tokens,rev,rows}=plan, upload=newToken();
          await this.store.outgoing({keys,tokens,rev,whole,upload});
          return this.cloud.send(status,whole?'checkpoint':'patch',rows,upload);
        };
        let result;
        try { result=await send(); }
        catch (error) {
          if (error.code!=='full' || whole) throw error;
          whole=true;
          plan=await this.store.changes(true);
          if (plan.rev!==status.head) continue;
          result=await send();
        }
        await this.store.acknowledge({...plan,whole},result.head);
        if (!(await this.store.status()).pending) return result;
      } catch (error) {
        if (error.code!=='changed') throw error;
      }
    }
    throw problem('busy');
  }
  sync(preference) {
    if (this.stopped) return Promise.reject(problem('signed_out'));
    if (this.active) return this.active;
    clearTimeout(this.timer); this.timer=null;
    this.report({phase:'syncing'});
    this.active=this.locked(()=>this.exchange(preference)).then(status=>{
      this.blocked=false;
      this.report({phase:'synced',status});
      return status;
    }).catch(error=>{
      this.blocked=['conflict','account_changed','signed_out','format'].includes(error.code);
      this.report({phase:error.code||'offline',error});
      throw error;
    }).finally(()=>{this.active=null;});
    return this.active;
  }
  async replace(profile,previewHead,{progress,signal}={}) {
    const rows=backupRows(profile);
    if (this.active) await this.active;
    if (this.blocked||this.stopped) throw problem('changed');
    this.report({phase:'uploading'});
    this.active=this.locked(async()=>{
      const status=await this.cloud.status();
      const {rev,pending}=await this.store.status();
      if (pending||status.head!==previewHead||rev!==status.head) throw problem('changed');
      if (signal?.aborted) throw problem('upload_stopped');
      const prior=await this.store.personal.get(null);
      if (profile.web) prior.translateCaptions=profile.web.translateCaptions;
      if (profile.web?.keys) {
        for (const key of MVSBackup.webKeys) delete prior[key];
        Object.assign(prior,profile.web.keys);
      }
      for (const [key,v] of Object.entries(prior)) if (!key.startsWith('agent:')) rows.push(['personal',key,v]);
      const upload=newToken();
      const next=await this.cloud.send(status,'replace',rows,upload,{progress,signal});
      // Read the authenticated frame back before replacing any device data.
      progress?.({stage:'verify',done:0,total:1});
      const stored=await this.cloud.get(next.head,progress);
      if (stored.frame.upload!==upload || !MVSBackup.equal(rows,stored.rows)) throw problem('verification');
      const touched=await this.store.apply(stored.frame,stored.rows);
      await this.refresh(touched,true);
      this.report({phase:'synced',status:next});
      return next;
    }).catch(error=>{
      if (error.code==='upload_stopped') {
        this.schedule(0);
        throw error;
      }
      this.blocked=error.code==='conflict';
      this.report({phase:error.code||'offline',error});
      throw error;
    }).finally(()=>{this.active=null;});
    return this.active;
  }
}
