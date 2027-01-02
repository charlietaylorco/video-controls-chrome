const encoder=new TextEncoder();
const bytes=text=>encoder.encode(text);
const hex=data=>[...new Uint8Array(data)].map(n=>n.toString(16).padStart(2,'0')).join('');
function unhex(text,size) {
  if (typeof text!=='string' || text.length!==size*2 || !/^[a-f0-9]+$/.test(text)) throw Error('invalid');
  return Uint8Array.from(text.match(/../g),n=>parseInt(n,16));
}
const random=n=>crypto.getRandomValues(new Uint8Array(n));
export const newToken=()=>hex(random(32));
export const normalizeName=name=>name.trim().toLowerCase();
export function validName(name){return /^[a-z0-9][a-z0-9_-]{2,31}$/.test(name);}
const aes=key=>crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt','decrypt']);

export async function credentials(name,password,salt,domain='account') {
  if (!validName(name) || typeof password!=='string' || password.length>1024) throw Error('invalid');
  const secret=await crypto.subtle.importKey('raw',bytes(password),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unhex(salt,32),iterations:600000},secret,256);
  const master=await crypto.subtle.importKey('raw',bits,'HKDF',false,['deriveBits']);
  const derive=purpose=>crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt:bytes('watchlater/'+domain+'/v1/'+name),info:bytes(purpose)},master,256);
  const [proof,wrapping]=await Promise.all([derive('login'),derive('wrap')]);
  return {name,salt,proof:hex(proof),wrapping:await aes(wrapping)};
}
async function seal(key,data,label) {
  const iv=random(12);
  const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes(label)},key,data);
  const output=new Uint8Array(12+sealed.byteLength);
  output.set(iv); output.set(new Uint8Array(sealed),12);
  return output;
}
async function unseal(key,data,label) {
  return crypto.subtle.decrypt({name:'AES-GCM',iv:data.subarray(0,12),additionalData:bytes(label)},key,data.subarray(12));
}
export async function registration(name,password,key=random(32)) {
  if (password.trim().length<12) throw Error('short');
  const c=await credentials(name,password,newToken());
  return {name,proof:c.proof,salt:c.salt,wrapped:hex(await seal(c.wrapping,key,'watchlater/v1/'+name)),key:await aes(key)};
}
export const unwrap=(c,wrapped)=>unseal(c.wrapping,unhex(wrapped,60),'watchlater/v1/'+c.name);
export const unlock=async (c,wrapped)=>aes(await unwrap(c,wrapped));

// An optional, one-use copy of the same account key. Keep the code and
// wrapping key on the device. The service receives only a separate proof
// and an authenticated encrypted envelope, just as for password login.
export function recoveryCredentials(name,code,salt) {
  const value=code.replace(/[\s-]/g,'').toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(value)) throw Object.assign(Error('recovery_code'),{code:'recovery_code'});
  return credentials(name,value,salt,'recovery');
}
export async function recoveryKit(name,key) {
  const code=hex(random(16)).toUpperCase().match(/.{4}/g).join('-');
  const {proof,wrapping,salt}=await recoveryCredentials(name,code,newToken());
  const wrapped=hex(await seal(wrapping,key,'watchlater/recovery/v1/'+name));
  return {code,record:{proof,salt,wrapped}};
}
export const openRecovery=(c,wrapped)=>unseal(c.wrapping,unhex(wrapped,60),'watchlater/recovery/v1/'+c.name);

// A frame is an authenticated sequence of complete records. Compress before
// encryption and stream JSON lines so long transcripts need no giant string.
const context=({id,rev,kind,upload})=>['watchlater',1,id,rev,kind,upload].join('/');
export async function encodeFrame(key,frame,rows) {
  let i=0;
  const stream=new ReadableStream({pull(controller){
    if (i===rows.length) controller.close();
    else controller.enqueue(JSON.stringify(rows[i++],MVSBackup.encodeValue)+'\n');
  }});
  const compressed=await new Response(stream.pipeThrough(new TextEncoderStream())
    .pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  return seal(key,compressed,context(frame));
}
export async function decodeFrame(key,frame,body) {
  const raw=await unseal(key,new Uint8Array(body),context(frame));
  const stream=new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))
    .pipeThrough(new TextDecoderStream('utf-8',{fatal:true}));
  const rows=[];
  let partial='';
  const reader=stream.getReader();
  for (;;) {
    const {done,value}=await reader.read();
    if (done) break;
    const lines=value.split('\n');
    lines[0]=partial+lines[0];
    partial=lines.pop();
    for(const line of lines) rows.push(MVSBackup.decodeValue(JSON.parse(line)));
  }
  if (partial) throw Error('invalid');
  return rows;
}

// An extension only needs this random deposit key. Keep the non-extractable
// library key in WebKit. Bind both envelopes to their purpose and account.
export async function openShare({id,key},{wrapped,box}) {
  const label='watchlater/share/1/'+id;
  const raw=await unseal(key,unhex(wrapped,60),label+'/key');
  const data=Uint8Array.from(atob(box),c=>c.charCodeAt(0));
  const value=new TextDecoder().decode(await unseal(await aes(raw),data,label+'/video'));
  if (!/^[\w-]{11}:\d{13}$/.test(value)) throw Error('invalid');
  return {id:value.slice(0,11),sharedAt:Number(value.slice(12))};
}
