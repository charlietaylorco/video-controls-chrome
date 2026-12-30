export const chunkBytes = 768 * 1024;
export const maxBytes = 192 * 1024 * 1024;
export const age = 60 * 60 * 24 * 30;
export const encoder = new TextEncoder();
export const namePattern = /^[a-z0-9][a-z0-9_-]{2,31}$/;
export const isToken = text => typeof text === 'string' && /^[a-f0-9]{64}$/.test(text);
export function hex(bytes) {
  return [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2,'0')).join('');
}
export const random = (length = 32) => hex(crypto.getRandomValues(new Uint8Array(length)));
export const hash = async value => hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
export const secureEqual = (a,b) => isToken(a) && isToken(b) &&
  crypto.subtle.timingSafeEqual(encoder.encode(a),encoder.encode(b));
export const cookieName = '__Host-watchlater';
export function cookie(value) {
  return cookieName + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + (value ? age : 0);
}
export function session(request) {
  const item = (request.headers.get('Cookie') || '').split(/;\s*/).find(p=>p.startsWith(cookieName+'='));
  if (!item) return;
  const [name,token,...extra] = item.slice(cookieName.length+1).split('.');
  if (namePattern.test(name) && isToken(token) && !extra.length) return {name,token};
}
export function result(value, status = 200, headers = {}) {
  return Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
}
export const fail = (code, status = 400) => result({error:code},status);
export async function readBytes(request,max) {
  if (!request.body || Number(request.headers.get('content-length')) > max) return;
  let size = 0;
  const chunks = [];
  for await (const bytes of request.body) {
    size += bytes.byteLength;
    if (size > max) return;
    chunks.push(bytes);
  }
  const data = new Uint8Array(size);
  let start = 0;
  for (const chunk of chunks) { data.set(chunk,start); start += chunk.length; }
  return data.buffer;
}
export async function readJSON(request,max = 8192) {
  try {
    const value = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBytes(request,max)));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Invalid or oversized. */ }
}
