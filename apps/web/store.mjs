// The hosted library uses the extension's actual stores and services. Keep
// their transactions in a single account database so incoming changes, edits
// and their sync metadata can be committed or rolled back together.
const {schema,equal}=globalThis.MVSBackup;
const paths={...schema.luna.stores,...schema.reader.stores,local:null,sync:null,personal:null};
export const tables=Object.keys(paths);
const all=[...tables,'dirty','base','state'];
const dbName=id=>'watchlater-library-'+id;
const id=key=>JSON.stringify(key);
const missing=Symbol('deleted');
const own=(o,k)=>Object.hasOwn(o,k)?o[k]:missing;
const value=row=>row?.length===3 ? row[2] : missing;
const asRow=(name,key,v)=>v===missing ? [name,key] : [name,key,v];
const issue=code=>Object.assign(Error(code),{code});
const read=request=>new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
});
function open(name,upgrade) {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(name,1);
    request.onupgradeneeded=()=>upgrade(request.result);
    request.onsuccess=()=>{
      const db=request.result;
      db.onversionchange=()=>db.close();
      resolve(db);
    };
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(issue('other_tabs'));
  });
}
async function atomic(db,names,mode,work) {
  const tx=db.transaction(names,mode);
  const done=new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error||issue('storage'));
  });
  try {
    const result=await work(name=>tx.objectStore(name));
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch {}
    await done.catch(()=>{});
    throw error;
  }
}
const deviceDB=()=>open('watchlater-device',db=>db.createObjectStore('session'));
// Some embedded browsers implement WebCrypto but cannot persist a CryptoKey.
// Test with a throwaway key before registering, without touching the session.
export async function checkDeviceStorage() {
  const slot='probe-'+crypto.randomUUID();
  let db;
  try {
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const params={name:'AES-GCM',iv:crypto.getRandomValues(new Uint8Array(12))};
    const data=await crypto.subtle.encrypt(params,key,new Uint8Array([1]));
    db=await deviceDB();
    await atomic(db,'session','readwrite',store=>store('session').put(key,slot));
    db.close();
    db=await deviceDB();
    const restored=await atomic(db,'session','readwrite',store=>{
      const value=read(store('session').get(slot));
      store('session').delete(slot);
      return value;
    });
    await crypto.subtle.decrypt(params,restored,data);
  } catch {throw issue('device_storage');}
  finally {db?.close();}
}
export async function identity(account) {
  const db=await deviceDB();
  try {
    return await atomic(db,'session',account===undefined?'readonly':'readwrite',store=>{
      if (account===undefined) return read(store('session').get('current'));
      if (!account) store('session').delete('current');
      else store('session').put(account,'current');
    });
  } finally { db.close(); }
}
export async function forget(account) {
  if ((await identity())?.id===account.id) await identity(null);
  const req=indexedDB.deleteDatabase(dbName(account.id));
  return new Promise((resolve,reject)=>{
    req.onblocked=()=>reject(issue('other_tabs'));
    req.onerror=()=>reject(req.error);
    req.onsuccess=resolve;
  });
}
function upgrade(db) {
  for (const name of all) {
    const table=db.createObjectStore(name,paths[name]?{keyPath:paths[name]}:undefined);
    if (name==='history') table.createIndex('end','end');
    if (name==='summaries') table.createIndex('checkedAt','checkedAt');
    if (name==='items') {
      table.createIndex('recent',['savedAt','videoUrl']);
      table.createIndex('queueRecent',['queue','savedAt','videoUrl']);
      table.createIndex('activeRecent',['active','savedAt','videoUrl']);
      table.createIndex('locationRecent',['filterLocation','savedAt','videoUrl']);
    }
  }
}
function checkRows(rows,whole) {
  if (!Array.isArray(rows)) throw issue('format');
  const seen=new Set();
  for (const row of rows) {
    if (!Array.isArray(row) || ![2,3].includes(row.length)) throw issue('format');
    const [table,key,v]=row, uid=id([table,key]);
    if (!tables.includes(table) || typeof key!=='string' || seen.has(uid) || (whole&&row.length===2) ||
        (row.length===3 && paths[table] && v?.[paths[table]]!==key)) throw issue('format');
    seen.add(uid);
  }
}
function set(store,row) {
  const [table,key,v]=row, obj=store(table);
  if (row.length===2) obj.delete(key);
  else if (paths[table]) obj.put(v);
  else obj.put(v,key);
}
async function rowsOf(store,table) {
  const obj=store(table);
  const [keys,values]=await Promise.all([read(obj.getAllKeys()),read(obj.getAll())]);
  return keys.map((key,i)=>[table,key,values[i]]);
}
async function current(store,[name,key]) {
  const obj=store(name);
  const [k,v]=await Promise.all([read(obj.getKey(key)),read(obj.get(key))]);
  return k===undefined?[name,key]:[name,key,v];
}
function adapter(db,description,changed) {
  const names=Object.keys(description.stores);
  return {version:description.version,objectStoreNames:names,transaction:(list,mode)=>{
    const scope=Array.isArray(list)?list:[list];
    if (scope.some(t=>!names.includes(t))) throw issue('schema');
    return mode==='readwrite'?track(db,scope,changed):db.transaction(scope,mode);
  }};
}

// Add each edited key to the outbox in the SAME IDB transaction. Even a
// terminated tab leaves a durable record of every committed but unsent edit.
function track(db,names,changed) {
  const tx=db.transaction([...names,'dirty'],'readwrite');
  const dirty=tx.objectStore('dirty'), token=crypto.randomUUID();
  const visited=new Set();
  tx.addEventListener('complete',()=>{ if (visited.size) changed([...visited]); });
  function mark(table,key) {
    dirty.put(token,[table,key]);
    visited.add(table);
  }
  const wrappers=new Map();
  function wrap(store,name) {
    return new Proxy(store,{get(target,prop) {
      if (prop==='put'||prop==='add') return (v,key)=>{
        const request=key===undefined ? target[prop](v) : target[prop](v,key);
        mark(name,paths[name]?v[paths[name]]:key);
        return request;
      };
      if (prop==='delete') return key=>{
        const request=target.delete(key);
        mark(name,key);
        return request;
      };
      if (prop==='clear') return ()=>{
        const keys=target.getAllKeys();
        keys.onsuccess=()=>keys.result.forEach(k=>mark(name,k));
        return target.clear();
      };
      if (prop==='index') return index=>wrap(target.index(index),name);
      if (prop==='openCursor') return (...args)=>{
        const req=target.openCursor(...args);
        req.addEventListener('success',()=>{
          const cursor=req.result;
          if (!cursor || Object.hasOwn(cursor,'update')) return;
          for (const method of ['update','delete']) {
            const original=cursor[method].bind(cursor);
            cursor[method]=(...params)=>{
              const request=original(...params);
              mark(name,cursor.primaryKey);
              return request;
            };
          }
        });
        return req;
      };
      const val=target[prop];
      return typeof val==='function'?val.bind(target):val;
    }});
  }
  return new Proxy(tx,{get(target,prop){
    if (prop==='objectStore') return name=>{
      if (!names.includes(name)) throw issue('schema');
      if (!wrappers.has(name)) wrappers.set(name,wrap(target.objectStore(name),name));
      return wrappers.get(name);
    };
    const val=target[prop];
    return typeof val==='function'?val.bind(target):val;
  },set(target,prop,val){target[prop]=val;return true;}});
}
function invoke(promise,callback,runtime) {
  if (!callback) return promise;
  promise.then(callback,error=>{
    runtime.lastError=error;
    try { callback({}); } finally { delete runtime.lastError; }
  });
}
function preferences(db,name,change,runtime) {
  function get(key) {
    return atomic(db,name,'readonly',async store=>{
      const obj=store(name);
      if (key===null || key===undefined)
        return Object.fromEntries((await rowsOf(store,name)).map(([,key,v])=>[key,v]));
      const defaults=typeof key==='object' && !Array.isArray(key) ? key : {};
      const keys=typeof key==='string'?[key]:Array.isArray(key)?key:Object.keys(defaults);
      const values=await Promise.all(keys.map(k=>read(obj.get(k))));
      return Object.fromEntries(keys.flatMap((k,i)=>values[i]===undefined?
        Object.hasOwn(defaults,k)?[[k,defaults[k]]]:[]:[[k,values[i]]]));
    });
  }
  function edit(items) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction([name,'dirty'],'readwrite'), obj=tx.objectStore(name);
      const events=Object.create(null);
      tx.oncomplete=()=>{if(Object.keys(events).length) change([name],{[name]:events}); resolve();};
      tx.onabort=()=>reject(tx.error||issue('storage'));
      for (const [key,v] of items) {
        const request=obj.get(key);
        request.onsuccess=()=>{
          const old=request.result;
          if (v===missing ? old===undefined : equal(old,v)) return;
          if (v===missing) obj.delete(key); else obj.put(v,key);
          tx.objectStore('dirty').put(crypto.randomUUID(),[name,key]);
          events[key]={oldValue:old,newValue:v===missing?undefined:v};
        };
      }
    });
  }
  return {
    get:(key,cb)=>invoke(get(key),cb,runtime),
    set:(values,cb)=>invoke(edit(Object.entries(values)),cb,runtime),
    remove:(keys,cb)=>invoke(edit([].concat(keys).map(key=>[key,missing])),cb,runtime)
  };
}
const record=v=>v && typeof v==='object' && !Array.isArray(v);
const conflict=Symbol('conflict');
function merge(table,key,base,local,remote) {
  if (equal(local,remote) || equal(local,base)) return remote;
  if (equal(remote,base)) return local;
  if (table==='local' && key==='lunaRevision') return remote;
  // Never combine different saves of the same URL or partial edits of a
  // note. Disjoint video fields (e.g. list membership and rating) can merge.
  if (table!=='videos' || ![base,local,remote].every(record) ||
      local.savedAt!==remote.savedAt || local.savedAt!==base.savedAt) return conflict;
  const out={};
  const keys=new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)]);
  for (const field of keys) {
    const b=own(base,field),l=own(local,field),r=own(remote,field);
    const next=equal(l,r)||equal(l,b)?r:equal(r,b)?l:conflict;
    if (next===conflict) return conflict;
    if (next!==missing) Object.defineProperty(out,field,{value:next,enumerable:true,writable:true,configurable:true});
  }
  return out;
}
export function backupRows(profile) {
  MVSBackup.validate(profile);
  const rows=[];
  for(const name of ['local','sync']) for(const [k,v] of Object.entries(profile[name])) rows.push([name,k,v]);
  for(const name of Object.keys(schema)) for(const [table,entries] of Object.entries(profile[name]))
    for(const [key,v] of entries) rows.push([table,key,v]);
  return rows;
}
export async function openStore(account,onChange=()=>{}) {
  const db=await open(dbName(account.id),upgrade);
  const raw=(mode,fn)=>atomic(db,all,mode,fn);
  // Keep Chrome-compatible callback errors local to this account. The
  // browser may expose its own read-only chrome object or none at all.
  const runtime={};
  const area=name=>preferences(db,name,onChange,runtime);
  const storage={local:area('local'),sync:area('sync')};
  const luna=adapter(db,schema.luna,onChange),reader=adapter(db,schema.reader,onChange);
  const status=()=>atomic(db,['state','dirty'],'readonly',async store=>{
    const [rev,pending]=await Promise.all([read(store('state').get('rev')),read(store('dirty').count())]);
    return {rev:rev||0,pending,initialized:rev!==undefined};
  });
  // A confirmed empty account is usable offline. A new device still waiting
  // for its first download must not show an existing account as empty.
  const confirmEmpty=()=>atomic(db,'state','readwrite',async store=>{
    const state=store('state');
    if (await read(state.get('rev'))===undefined) state.put(0,'rev');
  });
  async function changes(whole=false) {
    return raw('readonly',async store=>{
      const [rev,keys,tokens]=await Promise.all([read(store('state').get('rev')),read(store('dirty').getAllKeys()),read(store('dirty').getAll())]);
      const rows=whole?(await Promise.all(tables.map(n=>rowsOf(store,n)))).flat():
        await Promise.all(keys.map(k=>current(store,k)));
      return {rows,rev:rev||0,keys,tokens};
    });
  }
  async function acknowledge(plan,rev) {
    return raw('readwrite',async store=>{
      const dirty=store('dirty');
      const [currentRev,tokens]=await Promise.all([read(store('state').get('rev')),Promise.all(plan.keys.map(k=>read(dirty.get(k))))]);
      if ((currentRev||0)!==plan.rev) throw issue('changed');
      if (plan.whole) store('base').clear();
      for(const row of plan.rows) {
        if (row.length===2) store('base').delete(row.slice(0,2));
        else store('base').put(row,row.slice(0,2));
      }
      plan.keys.forEach((key,i)=>{ if (tokens[i]===plan.tokens[i]) dirty.delete(key); });
      store('state').put(rev,'rev');
      store('state').delete('outgoing');
    });
  }
  async function apply(frame,rows,choices=[]) {
    const whole=frame.kind!=='patch';
    checkRows(rows,whole);
    return raw('readwrite',async store=>{
      const [rev,dirty]=await Promise.all([read(store('state').get('rev')),read(store('dirty').getAllKeys())]);
      if ((rev||0)>=frame.rev) return [];
      if (!whole && (rev||0)+1!==frame.rev) throw issue('changed');
      const pending=new Map(dirty.map(key=>[id(key),key]));
      const remote=new Map(rows.map(row=>[id(row.slice(0,2)),row]));
      const overlap=dirty.filter(k=>whole||remote.has(id(k)));
      const states=await Promise.all(overlap.map(k=>Promise.all([current(store,k),read(store('base').get(k))])));
      // A dialog can be open across edits in another tab. Recheck both
      // copies inside the write transaction before honoring each decision.
      const reviewed=new Map(choices.map(item=>[id([item.name,item.key]),item]));
      const resolved=[], conflicts=[];
      let needsReview=false;
      overlap.forEach((k,i)=>{
        const [local,base]=states[i],incoming=remote.get(id(k));
        const [name,key]=k;
        let v=merge(name,key,value(base),value(local),value(incoming));
        if (frame.kind==='replace' && !equal(value(local),value(incoming))) v=conflict;
        if (v===conflict) {
          const item={name,key,local:value(local),remote:value(incoming)};
          conflicts.push(item);
          const decision=reviewed.get(id(k));
          if (!decision || !['local','remote'].includes(decision.choice) ||
              !equal(item.local,decision.local) || !equal(item.remote,decision.remote)) {
            needsReview=true;
            return;
          }
          v=item[decision.choice];
        }
        resolved.push({row:asRow(name,key,v),same:equal(v,value(incoming))});
      });
      if (needsReview) throw Object.assign(issue('conflict'),{conflicts,rev:frame.rev});
      if (whole) {
        for (const name of tables) store(name).clear();
        store('base').clear();
      }
      for (const [k,row] of remote) {
        if (!pending.has(k)) set(store,row);
        if (row.length===2) store('base').delete(row.slice(0,2));
        else store('base').put(row,row.slice(0,2));
      }
      for (const {row,same} of resolved) {
        set(store,row);
        if (same) store('dirty').delete(row.slice(0,2));
      }
      store('state').put(frame.rev,'rev');
      store('state').delete('outgoing');
      return whole?tables:[...new Set(rows.map(r=>r[0]))];
    });
  }
  const outgoing=plan=>atomic(db,'state',plan?'readwrite':'readonly',store=>{
    if (plan) store('state').put(plan,'outgoing');
    else return read(store('state').get('outgoing'));
  });
  return {runtime,storage,luna,reader,personal:area('personal'),status,confirmEmpty,changes,acknowledge,apply,outgoing,close:()=>db.close()};
}
