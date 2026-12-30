// A grant has its own random secret. Possession gives access to that grant's
// published records only. Neither the vault key nor a login proof is an API key.
import {allSections} from './records.mjs';
const encoder=new TextEncoder();
const bytes=value=>encoder.encode(value);
const hex=data=>Array.from(new Uint8Array(data),n=>n.toString(16).padStart(2,'0')).join('');
const decode=value=>Uint8Array.from(value.match(/../g),pair=>parseInt(pair,16));
export const sha=async value=>hex(await crypto.subtle.digest('SHA-256',bytes(value)));
export const randomHex=(size=32)=>hex(crypto.getRandomValues(new Uint8Array(size)));
export const grantId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
export const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export const accessToken=(name,id,secret)=>'wl1.'+name+'.'+id+'.'+secret;
export const writes=Object.freeze(['videos:write','notes:append','queue:write','takeaways:write','lists:write']);
export const scopes=Object.freeze(['videos:read',...allSections.map(k=>k+':read'),...writes]);
export function parseToken(value) {
  const parts=/^Bearer wl1\.([a-z0-9][a-z0-9_-]{2,31})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(value||'');
  if (parts) return {name:parts[1],id:parts[2],secret:parts[3]};
}
function base64(data) {
  let out='';
  for(let start=0;start<data.byteLength;start+=16384) out+=String.fromCharCode(...data.subarray(start,start+16384));
  return btoa(out);
}
function binary(value) {
  const text=atob(value);
  const bytes=new Uint8Array(text.length);
  for(let i=0;i<text.length;i++) bytes[i]=text.charCodeAt(i);
  return bytes;
}
export async function grantCipher(id,secret) {
  if (!grantId(id)||!digest(secret)) throw Error('invalid');
  const source=await crypto.subtle.importKey('raw',decode(secret),'HKDF',false,['deriveKey']);
  const derive=(purpose,algorithm,usage)=>crypto.subtle.deriveKey(
    {name:'HKDF',hash:'SHA-256',salt:decode(id),info:bytes('watchlater/grant/v1/'+purpose)},source,algorithm,false,usage);
  const [key,tags]=await Promise.all([derive('encrypt',{name:'AES-GCM',length:256},['encrypt','decrypt']),
    derive('fingerprint',{name:'HMAC',hash:'SHA-256'},['sign'])]);
  const aad=label=>bytes('watchlater/grant/v1/'+id+'/'+label);
  const tag=async text=>hex(await crypto.subtle.sign('HMAC',tags,bytes(text)));
  async function encrypt(label,text) {
    const iv=crypto.getRandomValues(new Uint8Array(12));
    let data=bytes(text);
    const large=data.length>=32000;
    if (large) {
      const stream=new Response(data).body.pipeThrough(new CompressionStream('gzip'));
      data=new Uint8Array(await new Response(stream).arrayBuffer());
    }
    const mode=large?1:0;
    const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(mode+'/'+label)},key,data);
    const out=new Uint8Array(13+sealed.byteLength);
    out[0]=mode;out.set(iv,1);out.set(new Uint8Array(sealed),13);
    return base64(out);
  }
  async function decrypt(label,value) {
    const data=binary(value),mode=data[0];
    if (mode>1) throw Error('invalid');
    const opened=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(1,13),
      additionalData:aad(mode+'/'+label)},key,data.subarray(13));
    let stream=new Response(opened).body;
    if (mode) stream=stream.pipeThrough(new DecompressionStream('gzip'));
    const reader=stream.pipeThrough(new TextDecoderStream()).getReader();
    let text='';
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      text+=value;
      if (text.length>8000000) throw Error('too_large');
    }
    return JSON.parse(text);
  }
  return {tag,encrypt,decrypt};
}
export function permittedSections(grant) {
  return allSections.filter(key=>grant.scopes.includes(key+':read'));
}
