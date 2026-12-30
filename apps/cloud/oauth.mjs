import {OAuthAuthorizationServer,OAuthResourceServer,OAuthError,insufficientScope} from '@cloudflare/workers-oauth-provider';
import {parseToken} from '../web/access.mjs';
import {fail,result,readJSON} from './http.mjs';
import {issuer} from './deployment.mjs';

const resource=issuer+'/mcp';
const scopes=['watchlater'];
const day=86400;

// The provider encrypts this connection's independent projection key in its
// token props. It never receives the login proof or the account encryption key.
async function liveAccess(env,key) {
  const auth='Bearer '+key;
  const parsed=parseToken(auth);
  if (!parsed) return;
  const response=await env.LIBRARIES.getByName(parsed.name).fetch(issuer+'/v1/access',
    {headers:{Authorization:auth}});
  if (!response.ok) return;
  return response.json();
}
const server=new OAuthAuthorizationServer({
  issuer,resources:[resource],scopesSupported:[...scopes,'offline_access'],
  clientRegistrationEndpoint:issuer+'/oauth/register',
  clientIdMetadataDocumentEnabled:true,
  accessTokenTTL:3600,refreshTokenTTL:30*day,clientRegistrationTTL:30*day,
  onError:()=>undefined,
  async tokenExchangeCallback({env,props}) {
    const access=await liveAccess(env,props.key);
    const lifetime=access?Math.floor((Date.parse(access.expires)-Date.now())/1000):0;
    if (!(lifetime>0)) throw new OAuthError('invalid_grant',{description:'This connection was revoked or expired.'});
    return {accessTokenTTL:Math.min(3600,lifetime),refreshTokenTTL:Math.min(30*day,lifetime)};
  }
});

export function protectedMCP(agentRequest) {
  return new OAuthResourceServer({
    resourceMetadata:{resource,authorization_servers:[issuer],resource_name:'Watchlater',bearer_methods_supported:['header']},
    requiredScopes:scopes,
    validateToken:env=>(audience,token)=>server.validateToken(audience,token,env),
    handler:{
      async fetch(request,env,ctx) {
        if (!ctx.auth.scope.includes('watchlater')) return insufficientScope(ctx.auth,scopes);
        // Every operation still passes through the live grant, including its
        // exact section scopes, list restriction, publication and revocation.
        return agentRequest(request,env,new URL(request.url),'Bearer '+ctx.props.key);
      }
    }
  });
}

export async function oauthRequest(request,env,ctx,path) {
  const url=new URL(request.url);
  if (url.origin!==issuer) return fail('origin',403);
  if (path==='/authorize') {
    if (request.method!=='GET'||url.search.length>8192) return fail('invalid');
    // Carry the authorization request through login in a fragment. Only the
    // validated server-side request may ever supply a callback URL.
    return new Response(null,{status:302,headers:{
      Location:issuer+'/summaries.html#connect='+encodeURIComponent(url.search.slice(1)),
      'Cache-Control':'no-store','Referrer-Policy':'no-referrer'
    }});
  }
  if (path.startsWith('/oauth/') && request.method==='POST') {
    const ip=request.headers.get('CF-Connecting-IP')||'local';
    if (!(await env.OAUTH_LIMIT.limit({key:ip+':'+path})).success) return fail('rate',429);
    if (!['/oauth/register','/oauth/token'].includes(path)) return fail('not_found',404);
    const size=Number(request.headers.get('content-length'));
    if (size>65536) return fail('size',413);
  }
  return server.fetch(request,env,ctx);
}

export async function consent(request,env,account) {
  const data=await readJSON(request,16000);
  const provider=server.getOAuthApi(env);
  const ip=request.headers.get('CF-Connecting-IP')||'local';
  if (!(await env.OAUTH_LIMIT.limit({key:ip+':consent'})).success) return fail('rate',429);
  try {
    if (data?.action==='begin') {
      if (typeof data.query!=='string'||data.query.length>8192) return fail('oauth_request');
      const parsed=await provider.parseAuthRequest(new Request(issuer+'/authorize?'+data.query));
      if (parsed.responseType!=='code' || parsed.codeChallengeMethod!=='S256' ||
          !/^[A-Za-z0-9_-]{43}$/.test(parsed.codeChallenge||'') ||
          parsed.scope.some(s=>s!=='watchlater'&&s!=='offline_access')) return fail('oauth_request');
      const {clientName,clientDomain,redirectHost,redirectIsLoopback,scope}=await provider.describeConsent(parsed);
      const {handle,headers}=await provider.beginConsent(parsed);
      return result({handle,clientName,clientDomain,redirectHost,redirectIsLoopback,scope},
        200,{'Set-Cookie':headers.get('Set-Cookie')});
    }
    if (typeof data?.handle!=='string'||data.handle.length>512) return fail('oauth_request');
    const respond=({redirectTo,headers})=>result({redirectTo},200,{'Set-Cookie':headers.get('Set-Cookie')});
    if (data.action==='deny') return respond(await provider.denyConsent(request,data.handle));
    if (data.action!=='approve') return fail('oauth_request');
    const grant=parseToken('Bearer '+data.key);
    if (!grant||grant.name!==account.name) return fail('oauth_request');
    const access=await liveAccess(env,data.key);
    if (!access?.current) return fail('publication_pending',409);
    const approved=await provider.approveConsent(request,data.handle);
    const {redirectTo}=await provider.completeAuthorization({
      request:approved.request,userId:request.headers.get('X-Vault')+grant.id,
      metadata:{},props:{key:data.key},scope:[...new Set([...scopes,...approved.request.scope])]
    });
    return respond({redirectTo,headers:approved.headers});
  } catch {
    return fail(data?.action==='begin'?'oauth_request':'oauth_expired');
  }
}

// The Durable Object first deletes the live grant, making every token unusable
// immediately. Also retire the provider's encrypted records on a best-effort basis.
export async function retireConnection(env,userId) {
  const api=server.getOAuthApi(env);
  const {items}=await api.listUserGrants(userId);
  await Promise.all(items.map(g=>api.revokeGrant(g.id,userId)));
}
