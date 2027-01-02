import {credentials,normalizeName,registration,unlock,unwrap} from './crypto.mjs';

export const problem=code=>Object.assign(Error(code),{code});
export async function request(path,data,account,signal) {
  const binary=data instanceof Uint8Array;
  const headers={'X-Watchlater':'1','Content-Type':binary?'application/octet-stream':'application/json'};
  if (account) headers['X-Vault']=account.id;
  const response=await fetch('/api/'+path,{method:'POST',redirect:'error',cache:'no-store',credentials:'same-origin',
    signal:signal||AbortSignal.timeout(60000),headers,body:binary?data:JSON.stringify(data??{})});
  if (response.ok) return response;
  const error=(await response.json().catch(()=>null))?.error;
  throw problem(typeof error==='string' ? error : 'unavailable');
}
export const api=async (...args)=>(await request(...args)).json();
export async function signIn(handle,password,create) {
  const name=normalizeName(handle);
  const device=/iPhone|iPad|WatchlaterIOS/.test(navigator.userAgent)?'iPhone or iPad':
    /Macintosh/.test(navigator.userAgent)?'Mac':'Browser';
  let key, response;
  if (create) {
    const {proof,salt,wrapped,key:initial}=await registration(name,password);
    response=await api('create',{name,device,salt,proof,wrapped});
    key=initial;
  } else {
    const {salt}=await api('start',{name});
    const c=await credentials(name,password,salt);
    response=await api('login',{name,device,proof:c.proof});
    key=await unlock(c,response.wrapped);
  }
  const {id,wrapped}=response;
  return {id,name,key,wrapped};
}
export async function changePassword(account,current,next) {
  const {name,wrapped}=account;
  const {salt}=await api('start',{name});
  const c=await credentials(name,current,salt);
  const raw=await unwrap(c,wrapped).catch(()=>{throw problem('incorrect');});
  const replacement=await registration(name,next,raw);
  await api('password',{current:c.proof,proof:replacement.proof,salt:replacement.salt,wrapped:replacement.wrapped},account);
  account.wrapped=replacement.wrapped;
}
export async function deleteAccount(account,password) {
  const {name}=account;
  const {salt}=await api('start',{name});
  const c=await credentials(name,password,salt);
  return api('delete',{current:c.proof},account);
}
