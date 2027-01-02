import {api,problem} from './api.mjs';
import {credentials} from './crypto.mjs';
import {grantCipher,randomHex,accessToken,sha,permittedSections} from './access.mjs';
import {libraryView,selectSections,listCatalog} from './records.mjs';
import {version} from './version.mjs';

const configKey=id=>'agent:'+id;
const service=(account,data)=>api('agents',data,account,AbortSignal.timeout(90000));
export const listGrants=account=>service(account,{action:'list'});

async function issue(app,options,password) {
  const {account,store}=app;
  const {salt}=await api('start',{name:account.name});
  const {proof}=await credentials(account.name,password,salt);
  const id=randomHex(16),secret=randomHex(),token=accessToken(account.name,id,secret);
  const grant={...options,id,verifier:await sha(token)};
  // Keep the publishing secret in the encrypted account, excluded from
  // extension backups and from every shared view. Show the bearer token once.
  await store.personal.set({[configKey(id)]:secret});
  try {
    await service(account,{action:'create',grant,current:proof});
  } catch(error) {
    await store.personal.remove(configKey(id));
    throw error;
  }
  return {token,id};
}
async function revoke(app,id) {
  await service(app.account,{action:'revoke',id});
  await app.store.personal.remove(configKey(id));
}
async function publish(account,grant,secret,rows,head,lists) {
  const {id}=grant;
  const cipher=await grantCipher(id,secret);
  const send=data=>service(account,{...data,id,head});
  const sections=permittedSections(grant);
  const records=[];
  for(const row of rows) {
    if (grant.list && !row.lists?.memberships?.some(l=>l.id===grant.list)) continue;
    const visible=selectSections(row,sections);
    if (!visible) continue;
    if (grant.list && visible.lists) visible.lists={memberships:visible.lists.memberships.filter(l=>l.id===grant.list),queuePosition:null};
    const text=JSON.stringify(visible);
    if (text.length>8000000) throw problem('index_size');
    const [tag,key]=await Promise.all([cipher.tag('body/'+text),cipher.tag('video/'+row.id)]);
    records.push({tag,key,row:visible});
  }
  const tags=records.map(({tag})=>tag);
  if (tags.length>60000) throw problem('index_size');
  const {missing}=await send({action:'prepare',tags});
  const wanted=new Set(missing);
  let items=[],size=0;
  async function flush() {
    if (!items.length) return;
    await send({action:'stage',items});
    items=[];size=0;
  }
  for(const {tag,key,row} of records) {
    if (!wanted.has(tag)) continue;
    const body=await cipher.encrypt('item/'+tag,JSON.stringify(row));
    if (body.length>6800000) throw problem('index_size');
    if (size+body.length>7300000 || items.length===100) await flush();
    items.push({tag,key,body});
    size+=body.length;
  }
  await flush();
  const queue=records.map(({row},index)=>({index,position:row.lists?.queuePosition}))
    .filter(r=>r.position).sort((a,b)=>a.position-b.position).map(r=>r.index);
  let catalog;
  if (sections.includes('lists')) {
    const visible=grant.list?lists.filter(list=>list.id===grant.list):lists;
    catalog=await cipher.encrypt('catalog/'+head,JSON.stringify(visible));
    if (catalog.length>500000) throw problem('index_size');
  }
  return send({action:'commit',tags,queue,catalog});
}
export function publisher(app) {
  const {account,store}=app;
  let task,requested;
  async function refresh() {
    while(requested) {
      requested=false;
      const {head,grants}=await listGrants(account);
      const due=grants.filter(g=>g.revision!==head);
      if (!due.length) continue;
      const secrets=await store.personal.get(due.map(g=>configKey(g.id)));
      const before=await store.status();
      if (before.pending || before.rev!==head) return;
      const profile=await MVSBackup.capture({...store,version},false);
      const after=await store.status();
      if (after.pending || after.rev!==head) return;
      const rows=libraryView(profile),lists=listCatalog(profile);
      for(const grant of due) {
        const secret=secrets[configKey(grant.id)];
        if (secret) await publish(account,grant,secret,rows,head,lists);
      }
    }
  }
  function update() {
    requested=true;
    return task??=refresh().finally(()=>{task=null;});
  }
  async function prepare(id) {
    await app.sync.sync();
    await update();
    const {grants,head}=await listGrants(account);
    if (!grants.some(grant=>grant.id===id&&grant.revision===head)) throw problem('publication_pending');
  }
  async function inbox() {
    const {commands}=await service(account,{action:'inbox'});
    const available=[];
    for(const cmd of commands) {
      const secret=(await store.personal.get(configKey(cmd.grant)))[configKey(cmd.grant)];
      if (!secret) continue;
      const cipher=await grantCipher(cmd.grant,secret);
      const data=await cipher.decrypt('command/'+cmd.id,cmd.body);
      available.push({...cmd,data});
    }
    return available;
  }
  return {issue:(options,password)=>issue(app,options,password),revoke:id=>revoke(app,id),
    list:()=>listGrants(account),update,prepare,inbox,
    claim:id=>service(account,{action:'claim',id}),
    finish:(id,state)=>service(account,{action:'finish',id,state})};
}
