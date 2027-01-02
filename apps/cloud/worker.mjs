import { chunkBytes, cookieName, fail, namePattern, readBytes, readJSON, result, session } from './http.mjs';
import { providerRequest } from './providers.mjs';
import { parseToken } from '../web/access.mjs';
import { shareTarget } from '../web/share-target.mjs';
import { consent,oauthRequest,protectedMCP } from './oauth.mjs';
export { Library } from './library.mjs';

const access = new Set(['start','create','login','open-recovery','recover']);
const providers = new Set(['generate','chat','metadata','reader','raindrop','channels','captions']);
const library = new Set(['status','devices','logout','revoke','password','recovery','delete','read','write','cancel','confirm','agents','shares']);

async function agentRequest(request,env,url,auth=request.headers.get('Authorization')) {
  const origin=request.headers.get('Origin');
  if (origin && origin!==url.origin) return fail('origin',403);
  if (!['GET','POST','PATCH'].includes(request.method)) return fail('method',405);
  const token=parseToken(auth);
  if (!token) return result({error:'invalid_token'},401,{'WWW-Authenticate':'Bearer realm="Watchlater"'});
  const ip=request.headers.get('CF-Connecting-IP')||'local';
  if (!(await env.AGENT_LIMIT.limit({key:ip+':'+token.name})).success) return fail('rate',429);
  const headers=new Headers({Authorization:auth});
  for(const key of ['Content-Type','MCP-Protocol-Version','Mcp-Method','Mcp-Name','Idempotency-Key','Accept']) {
    const value=request.headers.get(key);
    if (value) headers.set(key,value);
  }
  const body=request.method==='GET'?undefined:await readBytes(request,128000);
  if (request.method!=='GET' && !body) return fail('size',413);
  return env.LIBRARIES.getByName(token.name).fetch(url,{headers,body,method:request.method});
}

const remote=protectedMCP(agentRequest);
export default {
  async fetch(request,env,ctx) {
    const url = new URL(request.url);
    const path=url.pathname;
    if (path==='/share') return shareTarget(request);
    if (path.startsWith('/v1/') || path==='/mcp' || path.startsWith('/.well-known/') ||
        path==='/authorize'||path.startsWith('/oauth/')) {
      try {
        if (path.startsWith('/v1/') || path==='/mcp' && parseToken(request.headers.get('Authorization')))
          return await agentRequest(request,env,url);
        if (path==='/mcp'||path.startsWith('/.well-known/oauth-protected-resource')) {
          const origin=request.headers.get('Origin');
          if (path==='/mcp' && origin && origin!==url.origin) return fail('origin',403);
          return await remote.fetch(request,env,ctx);
        }
        return await oauthRequest(request,env,ctx,path);
      }
      catch {return fail('unavailable',503);}
    }
    if (!url.pathname.startsWith('/api/')) {
      if (url.pathname === '/') url.pathname = '/index.html';
      return env.ASSETS.fetch(new Request(url, request));
    }
    try {
      if (request.method !== 'POST') return fail('method',405);
      // Only our first-party clients can submit actions. No cross-origin API.
      if (request.headers.get('Origin') !== url.origin || request.headers.get('X-Watchlater') !== '1' ||
          !['same-origin','none',null].includes(request.headers.get('Sec-Fetch-Site'))) return fail('origin',403);
      const op = url.pathname.slice('/api/'.length);
      if (op==='quick-save') {
        // A device grant can only deposit one fixed-size encrypted link.
        const input=await readJSON(request,1024);
        if (typeof input?.name!=='string'||!namePattern.test(input.name)) return fail('invalid');
        const ip=request.headers.get('CF-Connecting-IP')||'local';
        if (!(await env.AGENT_LIMIT.limit({key:'share:'+ip})).success) return fail('rate',429);
        return env.LIBRARIES.getByName(input.name).fetch(url,{method:'POST',body:JSON.stringify(input)});
      }
      if (access.has(op)) {
        const ip = request.headers.get('CF-Connecting-IP') || 'local';
        if (!(await env.AUTH_LIMIT.limit({key:'ip:' + ip})).success) return fail('rate',429);
        const input = await readJSON(request);
        if (typeof input?.name !== 'string' || !namePattern.test(input.name)) return fail('name');
        if (!(await env.AUTH_LIMIT.limit({key:'name:' + input.name})).success) return fail('rate',429);
        return env.LIBRARIES.getByName(input.name).fetch(url, {
          method:'POST',body:JSON.stringify(input)
        });
      }
      if (!providers.has(op) && !library.has(op) && op!=='consent') return fail('missing',404);
      const account = session(request);
      if (!account) return fail('signed_out',401);
      const stub = env.LIBRARIES.getByName(account.name);
      const headers = {Cookie:cookieName+'='+account.name+'.'+account.token,'X-Vault':request.headers.get('X-Vault') || ''};
      // Don't forward a live request stream. A status/read response may
      // finish before the Durable Object has consumed the caller's body.
      if (!providers.has(op) && op!=='consent') {
        const body=await readBytes(request,op==='write'?chunkBytes:op==='agents'?7800000:8192);
        if (!body) return fail('size',413);
        return await stub.fetch(url,{method:'POST',headers,body});
      }
      const allowed = await stub.fetch(new URL('/api/confirm',url),{method:'POST',headers});
      if (!allowed.ok) return allowed;
      if (op==='consent') return await consent(request,env,account);
      if (['generate','chat','captions'].includes(op) &&
          !(await env.AI_LIMIT.limit({key:account.name})).success) return fail('rate',429);
      return await providerRequest(op,request);
    } catch {
      // Neither the request body nor credentials belong in logs or responses.
      return result({error:'unavailable'},503);
    }
  }
};
