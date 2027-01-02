import test from 'node:test';
import assert from 'node:assert/strict';
import '../../backup.js';
import {Cloud} from '../web/sync.mjs';
import {newToken,registration,credentials,unlock,unwrap,encodeFrame,decodeFrame,
  recoveryKit,recoveryCredentials,openRecovery} from '../web/crypto.mjs';

const host=process.env.WATCHLATER_TEST_ORIGIN||'http://127.0.0.1:8797';
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) throw Error('Only run synthetic tests on a local Worker.');
const call=async (name,data,session={},headers={})=>{
  const response=await fetch(host+'/api/'+name,{method:'POST',headers:{
    Origin:host,'X-Watchlater':'1','Content-Type':data instanceof Uint8Array?'application/octet-stream':'application/json',
    ...(session.cookie?{cookie:session.cookie,'X-Vault':session.id}:{}),...headers
  },body:data instanceof Uint8Array?data:JSON.stringify(data||{})});
  if (response.headers.get('Content-Type')==='application/octet-stream') return new Uint8Array(await response.arrayBuffer());
  const answer=await response.json();
  if (answer.id && response.headers.get('set-cookie')) {
    const cookie=response.headers.get('set-cookie');
    for (const expected of ['__Host-','HttpOnly','Secure','SameSite=Strict','Path=/']) assert.ok(cookie.includes(expected));
    session.cookie=cookie.split(';')[0]; session.id=answer.id;
  }
  return {...answer,status:response.status};
};
const password='offline fixture with spaces 🌳';
const handle=()=>'fixture-'+newToken().slice(0,14);
const path=(base,upload,part=0,parts=1,kind='patch')=>'write?'+new URLSearchParams({base,upload,part,parts,kind});
const create=async t=>{
  const name=handle(),{key,...data}=await registration(name,password),session={};
  const account=await call('create',data,session);
  assert.equal(account.status,200);
  t.after(()=>call('delete',{current:data.proof},session));
  return {session,data,key,account};
};

test('two independent logins unlock the same encrypted library and a different account cannot read it',async t=>{
  const a=await create(t), b=await create(t), device={};
  assert.equal((await call('create',a.data)).error,'taken');
  assert.equal((await call('login',{name:a.data.name,proof:newToken()})).error,'incorrect');
  const {salt}=await call('start',{name:a.data.name});
  const c=await credentials(a.data.name,password,salt);
  const login=await call('login',{name:a.data.name,proof:c.proof},device);
  const key=await unlock(c,login.wrapped);
  const rows=[['library','note',{a:undefined,b:'\0u',text:'A private thought 📽️'}]];
  const frame={id:a.account.id,rev:1,upload:newToken(),kind:'patch'};
  const body=await encodeFrame(a.key,frame,rows);
  assert.equal(Buffer.from(body).includes('private'),false);
  const post=path(0,frame.upload);
  assert.equal((await call(post,body,a.session)).head,1);
  assert.equal((await call(post,body,a.session)).head,1);
  assert.equal((await call(path(0,newToken()),body,device)).error,'changed');
  const raw=await call('read?rev=1&part=0',null,device);
  assert.deepEqual(await decodeFrame(key,frame,raw),rows);
  assert.equal((await call('status',null,b.session)).head,0);
  assert.equal((await call('read?rev=1&part=0',null,{...b.session,id:a.account.id})).status,403);
  assert.equal((await call('read?rev=1&part=0')).status,401);
  assert.equal((await call('status',null,a.session,{Origin:'https://example.org'})).status,403);
  assert.equal((await call('devices',null,a.session)).devices.length,2);
  await call('revoke',{device:login.device},a.session);
  assert.equal((await call('status',null,device)).status,401);
});

test('a staged upload cannot replace a working library until its final chunk commits',async t=>{
  const {session:s,account}=await create(t);
  const body=new Uint8Array([7,9,15]);
  await call(path(0,newToken()),body,s);
  const first=new Uint8Array(account.chunkBytes).fill(8), upload=newToken();
  const post=(part)=>path(1,upload,part,2,'replace');
  assert.equal((await call(post(0),first,s)).next,1);
  assert.equal((await call('status',null,s)).head,1);
  assert.deepEqual(await call('read?rev=1&part=0',null,s),body);
  assert.equal((await call(post(0),first,s)).next,1);
  assert.equal((await call(post(1),body,s)).head,2);
  assert.equal((await call('read?rev=1&part=0',null,s)).error,'changed');
  assert.deepEqual(await call('read?rev=2&part=0',null,s),first);
  assert.equal((await call('status',null,s)).bytes,body.length+first.length);
  const writes=await Promise.all([1,2].map(()=>call(path(2,newToken()),body,s)));
  assert.deepEqual(writes.map(r=>r.status).sort(),[200,409]);
});

test('a device can restart abandoned uploads without evicting a different device’s transfer',async t=>{
  const {session,account,data}=await create(t),other={};
  await call('login',data,other);
  const old=new Uint8Array([4,5,6]),first=new Uint8Array(account.chunkBytes).fill(3);
  await call(path(0,newToken()),old,session);
  const active=newToken();
  assert.equal((await call(path(1,active,0,2,'replace'),first,other)).next,1);
  for (let attempt=0;attempt<5;attempt++) {
    const next=await call(path(1,newToken(),0,2,'replace'),first,session);
    assert.equal(next.next,1,'interrupted upload '+attempt+': '+next.error);
    assert.deepEqual(await call('read?rev=1&part=0',null,session),old);
  }
  assert.equal((await call(path(1,active,1,2,'replace'),old,other)).head,2);
  assert.deepEqual(await call('read?rev=2&part=0',null,session),first);
});
test('a lost acknowledgement retries precisely the same encrypted chunk, including at commit',async t=>{
  const {session,account,key}=await create(t);
  const cloud=new Cloud({id:account.id,key}),raw=globalThis.fetch.bind(globalThis);
  const rows=Array.from({length:32},(_,i)=>['local','row-'+i,
    Buffer.from(crypto.getRandomValues(new Uint8Array(32768))).toString('base64')]);
  const attempts=new Map(),upload=newToken();
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if (!String(url).startsWith('/api/')) return raw(url,options);
    const response=await raw(host+url,{...options,headers:{...options.headers,Origin:host,cookie:session.cookie}});
    if (url.startsWith('/api/write?')) {
      assert.equal(response.status,200);
      const part=new URL(host+url).searchParams.get('part');
      const sent=attempts.get(part)||[];
      sent.push(options.body);
      attempts.set(part,sent);
      if (sent.length===1) {
        await response.arrayBuffer();
        throw new TypeError('Lost reply after upload');
      }
      assert.deepEqual(sent[1],sent[0]);
    }
    return response;
  });
  const state=await cloud.send(account,'checkpoint',rows,upload);
  assert.equal(state.head,1);
  assert.equal(state.first,1);
  assert.ok(state.bytes>account.chunkBytes);
  assert.equal(attempts.size,2);
  assert.deepEqual([...attempts.values()].map(a=>a.length),[2,2]);
  assert.deepEqual((await cloud.get(1)).rows,rows);
});
test('password rotation preserves the data key, revokes other devices and requires the current password to delete',async t=>{
  const {session,data}=await create(t), other={};
  const c=await credentials(data.name,password,data.salt);
  await call('login',data,other);
  const plain=await unwrap(c,data.wrapped);
  const recovery=await recoveryKit(data.name,plain);
  assert.equal((await call('recovery',{action:'create',current:c.proof,...recovery.record},session)).status,200);
  const {key,...next}=await registration(data.name,password+' different',plain);
  assert.equal((await call('password',{...next,current:newToken()},session)).status,403);
  assert.equal((await call('password',{...next,current:c.proof},session)).status,200);
  assert.equal((await call('recovery',{action:'status'},session)).created,null);
  assert.equal((await call('open-recovery',{name:data.name,current:recovery.record.proof})).status,401);
  assert.equal((await call('status',{},other)).status,401);
  assert.equal((await call('login',data)).status,401);
  const fresh={};
  const info=await call('login',next,fresh);
  assert.deepEqual(await unwrap(await credentials(next.name,password+' different',next.salt),info.wrapped),plain);
  assert.equal((await call('delete',{current:c.proof},fresh)).status,403);
  assert.equal((await call('delete',{current:next.proof},fresh)).status,200);
  assert.equal((await call('status',{},session)).status,401);
  assert.equal((await call('login',next)).status,401);
});
test('a saved code can reset the password only once and the replacement preserves the encrypted library',async t=>{
  const {session,data,key,account}=await create(t),second={};
  const {name}=data;
  const frame={id:account.id,kind:'checkpoint',rev:1,upload:newToken()};
  const rows=[['library','scratchpad:abcdefghijk',{text:'From the ice shelf'}]];
  const encrypted=await encodeFrame(key,frame,rows);
  await call(path(0,frame.upload,0,1,'checkpoint'),encrypted,session);
  await call('login',data,second);
  const raw=await unwrap(await credentials(name,password,data.salt),data.wrapped);
  const {record,code}=await recoveryKit(name,raw);
  const setup={action:'create',current:data.proof,...record};
  assert.equal((await call('recovery',setup)).status,401);
  assert.equal((await call('recovery',{...setup,current:newToken()},session)).status,403);
  assert.equal((await call('recovery',setup,session)).status,200);
  assert.equal((await call('recovery',{action:'remove',current:newToken()},session)).status,403);
  const status=await call('recovery',{action:'status'},session);
  assert.deepEqual(Object.keys(status).sort(),['created','status']);
  assert.ok(status.created>0);
  const {salt}=await call('start',{name,recovery:true});
  const c=await recoveryCredentials(name,code.toLowerCase().replaceAll('-',' '),salt);
  assert.equal((await call('open-recovery',{name,current:newToken()})).status,401);
  const reset=await call('open-recovery',{name,current:c.proof});
  assert.equal(reset.id,account.id);
  assert.deepEqual(await openRecovery(c,reset.wrapped),raw);
  assert.equal((await call('login',{name,proof:c.proof})).status,401);
  const grant={id:newToken().slice(0,32),label:'QA',scopes:['videos:read'],days:1,verifier:newToken()};
  assert.equal((await call('agents',{action:'create',grant,current:data.proof},session)).status,200);
  const renewal=await recoveryKit(name,raw);
  const {key:unused,...next}=await registration(name,password+' new',raw);
  const input={...next,current:c.proof,id:reset.id,renewal:renewal.record};
  assert.equal((await call('recover',{...input,id:newToken()})).status,400);
  assert.equal((await call('recover',{...input,current:newToken()})).status,401);
  const results=await Promise.all([call('recover',input),call('recover',input)]);
  assert.deepEqual(results.map(item=>item.status).sort(),[200,401]);
  assert.equal((await call('status',{},session)).status,401);
  assert.equal((await call('status',{},second)).status,401);
  assert.equal((await call('login',data)).status,401);
  assert.equal((await call('open-recovery',{name,current:c.proof})).status,401);
  const fresh={};
  const info=await call('login',next,fresh);
  assert.equal(info.agents,0);
  const restored=await unlock(await credentials(name,password+' new',next.salt),info.wrapped);
  assert.deepEqual(await decodeFrame(restored,frame,await call('read?rev=1&part=0',null,fresh)),rows);
  assert.equal((await call('open-recovery',{name,current:renewal.record.proof})).status,200);
  assert.equal((await call('recovery',{action:'remove',current:next.proof},fresh)).status,200);
  assert.equal((await call('open-recovery',{name,current:renewal.record.proof})).status,401);
  assert.equal((await call('delete',{current:next.proof},fresh)).status,200);
});

test('quick saves are deposit-only, tied to a live device and claimed by one synced library',async t=>{
  const {session,account,data}=await create(t),phone={};
  const {device}=await call('login',data,phone);
  const token=newToken(),wrapped='ab'.repeat(60);
  assert.ok((await call('shares',{action:'register',token,wrapped},phone)).ok);
  const entry={account:account.id,name:data.name,token,box:Buffer.alloc(53,3).toString('base64')};
  assert.equal((await call('quick-save',{...entry,account:'another'})).status,401);
  assert.equal((await call('quick-save',{...entry,box:'plaintext'})).status,400);
  assert.equal((await call('quick-save',{...entry,token:newToken()})).status,401);
  assert.equal((await call('quick-save',entry)).status,201);
  assert.equal((await call('quick-save',entry)).status,201);
  assert.equal((await call('status',null,{cookie:'__Host-watchlater='+data.name+'.'+token,id:account.id})).status,401);
  assert.ok((await call('status',null,session)).shares);
  const claim={action:'claim',head:0};
  assert.deepEqual((await call('shares',{...claim,head:1},session)).items,[]);
  const {items,lease}=await call('shares',claim,session);
  assert.deepEqual(items,[{wrapped,box:entry.box}]);
  assert.deepEqual((await call('shares',claim,phone)).items,[]);
  await call('shares',{action:'finish',lease,done:[]},session);
  const retry=await call('shares',claim,phone);
  assert.deepEqual(retry.items,items);
  await call('shares',{action:'finish',lease:retry.lease,done:[entry.box]},phone);
  assert.equal((await call('status',null,session)).shares,false);
  await call('revoke',{device},session);
  assert.equal((await call('quick-save',entry)).status,401);
});
