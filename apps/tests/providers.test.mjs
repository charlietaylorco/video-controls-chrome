import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';

// Mirror Wrangler's default text imports while exercising the real provider
// handlers and the same prompt modules the local extension uses.
const hooks=registerHooks({
  load(url,context,next) {
    if (/\/scripts\/youtube-(?:summary|chat)\.txt$/.test(url))
      return {format:'module',shortCircuit:true,source:'export default '+JSON.stringify(readFileSync(new URL(url),'utf8'))};
    return next(url,context);
  }
});
const {providerRequest}=await import('../cloud/providers.mjs');
hooks.deregister();
const key='test-credential';
function fixture(t,...responses) {
  const calls=[];
  t.mock.method(globalThis,'fetch',async (input,init)=>{
    const url=new URL(input);
    calls.push({url,method:init.method||'GET',headers:new Headers(init.headers),redirect:init.redirect,
      signal:init.signal,data:init.body&&JSON.parse(init.body)});
    if (!responses.length) throw Error('Unexpected provider request');
    const body=responses.shift();
    return body instanceof Response?body:Response.json(body);
  });
  return calls;
}
const call=(op,body)=>providerRequest(op,new Request('https://library.invalid/api/'+op,{
  method:'POST',body:JSON.stringify(body)
}));
const id='abcdefghijk',channel='UCabcdefghijklmnopqrstuv';
const aiResult=text=>({status:'completed',output:[{content:[{type:'output_text',text}]}]});
test('Reader and Raindrop use the chosen account key, provider and request method only',async t=>{
  const noContent=new Response(null,{status:204,headers:{'Set-Cookie':'thirdparty=none'}});
  const limit=new Response('{"error":"slow down"}',{status:429,headers:{'Retry-After':'120'}});
  const calls=fixture(t,{valid:true},{id:'article'},{success:true},noContent,{}, {},{result:true},limit);
  const paths=[['GET','/api/v2/auth/'],['POST','/api/v3/save/'],['PATCH','/api/v3/update/item_1/'],
    ['DELETE','/api/v3/delete/item_1/'],['GET','/api/v3/list/?pageCursor=next'],
    ['GET','/rest/v1/collections'],['POST','/rest/v1/raindrop'],['GET','/rest/v1/collections/childrens']];
  for(const [method,path] of paths) {
    const reader=path.startsWith('/api/'),saved=['POST','PATCH'].includes(method);
    const res=await call(reader?'reader':'raindrop',{path,method,key,body:saved?'{"note":"plain text"}':undefined});
    const req=calls.at(-1);
    assert.equal(req.method,method);
    assert.equal(req.url.href,(reader?'https://readwise.io':'https://api.raindrop.io')+path);
    assert.equal(req.headers.get('authorization'),(reader?'Token ':'Bearer ')+key);
    assert.equal(req.redirect,'manual');
    assert.equal(req.headers.has('Cookie'),false);
    if (saved) assert.deepEqual(req.data,{note:'plain text'});
    assert.equal(res.headers.get('Set-Cookie'),null);
    assert.equal(res.headers.get('Cache-Control'),'no-store');
    if (method==='DELETE') assert.equal(res.status,204);
    if (path.endsWith('childrens')) {
      assert.equal(res.status,429);
      assert.equal(res.headers.get('Retry-After'),'120');
    }
  }
  assert.equal(calls.length,paths.length);
});
test('a provider redirect is never followed with credentials or returned to the client',async t=>{
  const redirect=()=>Response.redirect('https://unrelated.invalid/',307);
  const calls=fixture(t,redirect(),redirect(),redirect());
  await assert.rejects(call('reader',{key,path:'/api/v2/auth/',method:'GET'}),/Provider redirected/);
  await assert.rejects(call('metadata',{id,key}),/Provider redirected/);
  const response=await call('generate',{key,data:{title:'Example',author:'Team',content:'Test.'}});
  assert.deepEqual(await response.json(),{error:'api'});
  assert.equal(calls.length,3);
  for (const req of calls) assert.equal(req.redirect,'manual');
});
test('invalid provider destinations, methods and credentials make no external requests',async t=>{
  const calls=fixture(t);
  for (const override of [{path:'https://example.org/'},{path:'//other.test/api/v2/auth/'},{path:'/unrelated'},
    {method:'DELETE'},{body:'{}'},{key:'bad\nvalue'},{key:''}]) {
    assert.equal((await call('reader',{path:'/api/v2/auth/',method:'GET',key,...override})).status,400);
  }
  assert.equal((await call('raindrop',{key,method:'POST',path:'/api/v3/save/'})).status,400);
  assert.equal((await call('channels',{id})).status,400);
  assert.equal((await call('captions',{id})).status,400);
  assert.equal((await call('metadata',{id:'not-an-id'})).status,400);
  assert.equal((await (await call('chat',{key:''})).json()).error,'missing_key');
  assert.equal((await (await call('generate',{key,data:{}})).json()).error,'invalid');
  assert.equal(calls.length,0);
});
test('metadata works with oEmbed, richer YouTube data and explicit creator access for captions',async t=>{
  const author='Field team',title='North',body={title,author_name:author,author_url:'https://www.youtube.com/@glacier'};
  const calls=fixture(t,body,{items:[{snippet:{title,channelId:channel,channelTitle:author},contentDetails:{duration:'PT1H4M1S'}}]},
    new Response(null,{status:403}),body,{items:[{id:channel}]},new Response('<feed/>'),
    {items:[{id:'other',snippet:{videoId:'fffffff_fff',language:'en'}},
      {id:'draft',snippet:{videoId:id,language:'en',isDraft:true}},
      {id:'english',snippet:{videoId:id,language:'en'}}]},new Response('WEBVTT\n\n'));
  const basic=await (await call('metadata',{id})).json();
  assert.equal(basic.title,title);
  assert.equal(basic.channels[0].handle,'@glacier');
  assert.equal(calls[0].url.pathname,'/oembed');
  const details=await (await call('metadata',{id,key})).json();
  assert.equal(details.duration,3841);
  assert.equal(details.channels[0].id,channel);
  assert.equal(calls[1].headers.get('x-goog-api-key'),key);
  assert.deepEqual(await (await call('metadata',{id,key})).json(),basic);
  assert.equal(calls[3].headers.has('x-goog-api-key'),false);
  await call('channels',{handle:'@glacier',key});
  assert.equal(calls[4].url.searchParams.get('forHandle'),'@glacier');
  assert.equal(await (await call('channels',{id:channel})).text(),'<feed/>');
  assert.equal(calls[5].url.searchParams.get('channel_id'),channel);
  const file=await call('captions',{id,key});
  assert.equal(file.headers.get('Content-Type'),'text/vtt');
  assert.match(await file.text(),/WEBVTT/);
  assert.equal(calls[7].url.pathname,'/youtube/v3/captions/english');
  for (const [i,req] of calls.entries()) {
    assert.equal(req.redirect,'manual');
    assert.equal(req.url.href.includes(key),false);
    assert.equal(req.headers.get('Authorization'),i>=6?'Bearer '+key:null);
  }
});
test('translation, summary and chat use the shared prompts, avoid retries on billing errors and stream complete messages',async t=>{
  const deltas=['The snow ','melts 🌨️'];
  const response=deltas.map(delta=>({type:'response.output_text.delta',delta})).concat({type:'response.completed'})
    .map(data=>'data: '+JSON.stringify(data)+'\r\n\r\n').join('');
  const stream=new Response(new ReadableStream({start(sink){
    for(const byte of new TextEncoder().encode(response)) sink.enqueue(Uint8Array.of(byte));
    sink.close();
  }}));
  const calls=fixture(t,aiResult(JSON.stringify({lines:[{index:0,text:'Snow'}]})),aiResult('- Melting'),
    new Response(null,{status:429}),stream,new Response(null,{status:401}));
  const translate=await call('generate',{key,data:{task:'translate',lines:['Nieve']}});
  assert.deepEqual(await translate.json(),{lines:['Snow']});
  const data={title:'North',author:'Glacier',content:'Water flows.'};
  const summary=await call('generate',{key,data});
  assert.match((await summary.json()).summary,/Melting/);
  assert.match(calls[1].data.instructions,/untrusted source material/);
  const question={...data,question:'What happens?',passages:['Water flows.'],mode:'transcript'};
  const chat=await call('chat',{key,data:question});
  assert.equal(chat.headers.get('Content-Type'),'application/x-ndjson');
  assert.deepEqual((await chat.text()).trim().split('\n').map(JSON.parse),deltas.map(delta=>({delta})).concat({done:true}));
  assert.equal(JSON.parse(calls[3].data.input).passages[0].id,'P0');
  const invalid=await call('generate',{key,data});
  assert.deepEqual(await invalid.json(),{error:'missing_key'});
  assert.equal(calls.length,5);
  for (const req of calls) {
    assert.equal(req.url.href,'https://api.openai.com/v1/responses');
    assert.equal(req.headers.get('Authorization'),'Bearer '+key);
    assert.equal(req.data.store,false);
    assert.equal(req.redirect,'manual');
  }
});
