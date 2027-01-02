const {auth}=require('@modelcontextprotocol/sdk/client/auth.js');
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const assert=require('node:assert/strict');

const redirectUrl='https://research.example/callback';
const clientName='Research notebook <test>';
function oauthClient(origin) {
  const serverUrl=new URL('/mcp',origin);
  const args={serverUrl,scope:'watchlater offline_access',
    resourceMetadataUrl:new URL('/.well-known/oauth-protected-resource/mcp',origin)};
  let client,tokens,verifier,redirect;
  const state=crypto.randomUUID();
  const provider={
    redirectUrl,clientMetadata:{redirect_uris:[redirectUrl],token_endpoint_auth_method:'none',
      grant_types:['authorization_code','refresh_token'],response_types:['code'],client_name:clientName},
    state:()=>state,
    clientInformation:()=>client,saveClientInformation:value=>{client=value;},
    tokens:()=>tokens,saveTokens:value=>{tokens=value;},
    redirectToAuthorization:url=>{redirect=url;},
    saveCodeVerifier:value=>{verifier=value;},codeVerifier:()=>verifier
  };
  return {
    args,provider,state,
    async start() {
      assert.equal(await auth(provider,args),'REDIRECT');
      assert.equal(redirect.origin,origin);
      assert.equal(redirect.pathname,'/authorize');
      assert.equal(redirect.searchParams.get('code_challenge_method'),'S256');
      return redirect;
    },
    async finish(callback) {
      const url=new URL(callback);
      assert.equal(url.origin+url.pathname,redirectUrl);
      assert.equal(url.searchParams.get('state'),state);
      assert.equal(url.searchParams.get('iss'),origin);
      const code=url.searchParams.get('code');
      assert.ok(code);
      assert.equal(await auth(provider,{...args,authorizationCode:code}),'AUTHORIZED');
      assert.ok(tokens.access_token);
      assert.ok(tokens.refresh_token);
    },
    async read() {
      const sdk=new Client({name:'watchlater-test',version:'1.0'},{capabilities:{}});
      const transport=new StreamableHTTPClientTransport(serverUrl,{authProvider:provider});
      try {
        await sdk.connect(transport);
        const {tools}=await sdk.listTools();
        const result=await sdk.callTool({name:'get_access',arguments:{}});
        assert.ok(!result.isError);
        return {tools,access:result.structuredContent};
      } finally { await sdk.close(); }
    },
    async renew() {
      const previous=tokens.refresh_token;
      assert.equal(await auth(provider,args),'AUTHORIZED');
      assert.ok(tokens.refresh_token && tokens.refresh_token!==previous);
    }
  };
}
module.exports={oauthClient,redirectUrl,clientName};
