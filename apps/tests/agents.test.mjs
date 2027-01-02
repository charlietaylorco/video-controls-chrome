import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {mkdtemp,readFile,writeFile,stat,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {registration} from '../web/crypto.mjs';
import {accessToken,grantCipher,sha,randomHex,scopes} from '../web/access.mjs';
import {libraryView} from '../web/records.mjs';
import {operations} from '../web/operations.mjs';
const require=createRequire(import.meta.url);

const origin=process.env.WATCHLATER_TEST_ORIGIN||'http://127.0.0.1:8797';
if (!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin)) throw Error('Use a local test Worker.');
const id='abcdefghijk';
const item={id,url:'https://www.youtube.com/watch?v='+id,title:'Outer space',author:'Mira',savedAt:'2025-02-01T00:00:00.000Z',
  summaries:{text:'A galaxy far away.'},lists:{queuePosition:1,memberships:[{id:'ice',name:'Field notes'}]},
  transcripts:{text:'Dark matter 🌙 '.repeat(4000),cues:[[0,0],[5,4]]}};
async function fixture(t,scopes=['videos:read','summaries:read','lists:read','transcripts:read']) {
  const name='grant_'+randomHex(8);
  const {key,...registrationData}=await registration(name,'Test passphrase for agents');
  const headers={Origin:origin,'X-Watchlater':'1','Content-Type':'application/json'};
  async function admin(data,op='agents') {
    const res=await fetch(origin+'/api/'+op,{method:'POST',headers,body:JSON.stringify(data)});
    const output=await res.json();
    if (res.headers.has('Set-Cookie')&&output.id) {
      headers.Cookie=res.headers.get('Set-Cookie').split(';')[0];
      headers['X-Vault']=output.id;
    }
    return {status:res.status,...output};
  }
  const account=await admin(registrationData,'create');
  assert.equal(account.status,200,JSON.stringify(account));
  const current=registrationData.proof;
  t.after(()=>admin({current},'delete'));
  const gid=randomHex(16),secret=randomHex(),token=accessToken(name,gid,secret);
  const cipher=await grantCipher(gid,secret);
  const grant={id:gid,verifier:await sha(token),scopes,days:1,label:'Test reader'};
  assert.equal((await admin({action:'create',grant,current:randomHex()})).status,403);
  assert.equal((await admin({action:'create',grant,current})).status,200);
  const access=async(path,body,extra={},method=body?'POST':'GET')=>{
    const res=await fetch(origin+path,{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...extra},
      method,body:body?JSON.stringify(body):undefined});
    const output=res.status===202&&path==='/mcp'?null:res.headers.has('Content-Disposition')?await res.text():await res.json();
    return {status:res.status,data:output};
  };
  async function publish(record=item,rev=0) {
    const opts={id:gid,head:rev};
    const text=JSON.stringify(record);
    const tag=await cipher.tag('body/'+text);
    const video=await cipher.tag('video/'+id);
    const body=await cipher.encrypt('item/'+tag,text);
    const prepare=await admin({...opts,action:'prepare',tags:[tag]});
    assert.equal(prepare.status,200);
    if (prepare.missing.length) {
      assert.equal((await admin({...opts,action:'commit',tags:[tag]})).status,409);
      assert.equal((await admin({...opts,action:'stage',items:[{tag,key:video,body}]})).status,200);
    }
    const catalog=scopes.includes('lists:read')?await cipher.encrypt('catalog/'+rev,JSON.stringify([
      {id:'shortlist',name:'Shortlist',hidden:false,channels:['not shared']},
      {id:'ice',name:'Field notes',hidden:false}])):undefined;
    const committed=await admin({...opts,action:'commit',tags:[tag],queue:record.lists?.queuePosition?[0]:[],catalog});
    assert.equal(committed.status,200,JSON.stringify(committed));
  }
  const rpc=(method,params={},headers={},reqId=1)=>access('/mcp',{jsonrpc:'2.0',id:reqId,method,params},headers);
  return {account,token,cipher,access,rpc,admin,publish,gid,current,headers};
}
test('agent API excludes unpublished records and enforces scopes, account, origin, cursor, freshness and revocation',async t=>{
  const a=await fixture(t);
  const {access,admin,gid}=a;
  assert.equal((await access('/v1/videos')).status,409);
  await a.publish();
  assert.equal((await access('/v1/videos',null,{Origin:'https://invalid.example'})).status,403);
  assert.equal((await access('/v1/videos',null,{Authorization:'Bearer '+a.token.replace(a.token.split('.')[1],'unknown')})).status,401);
  assert.equal((await access('/v1/videos',null,{Authorization:'',Cookie:a.headers.Cookie})).status,401);
  const result=await access('/v1/videos');
  assert.equal(result.status,200,JSON.stringify(result));
  assert.equal(result.data.items[0].title,item.title);
  assert.equal(result.data.items[0].summaries,undefined);
  assert.equal((await access('/v1/videos/'+id+'/notes')).status,403);
  assert.equal((await access('/v1/videos?include=notes')).status,403);
  assert.equal((await access('/v1/videos?cursor=1-1')).status,409);
  assert.equal((await access('/v1/videos?limit=0')).status,400);
  assert.equal((await access('/v1/queue')).data.items[0].position,1);
  assert.equal((await access('/v1/videos/'+id+'/transcript?start=4')).data.lines[0].time,4);
  assert.equal((await access('/v1/search?query=matter')).data.items[0].match.seconds,4);
  assert.match((await access('/v1/export',{format:'md',include:['summaries']})).data,/galaxy/);
  assert.match((await access('/v1/export',{format:'vtt',ids:[id],include:[]})).data,/^WEBVTT/);
  assert.equal((await access('/v1/export',{format:'srt',limit:1})).status,400);
  assert.equal((await access('/v1/videos',{requestKey:'denied',url:item.url})).status,403);
  assert.equal((await access('/v1/videos/'+id+'?include=local')).status,400);
  assert.equal((await access('/v1/videos/'+id+'?id=abcdefghijl')).status,400);
  const stored=await admin({action:'list'});
  assert.equal(stored.grants[0].verifier,undefined);
  assert.equal(stored.grants[0].count,1);
  const opts={base:0,part:0,parts:1,kind:'checkpoint',upload:randomHex()};
  const change=await fetch(origin+'/api/write?'+new URLSearchParams(opts),{method:'POST',headers:a.headers,body:'opaque'});
  assert.equal(change.status,200);
  assert.equal((await access('/v1/videos')).status,409);
  await a.publish({...item,title:'Updated'},1);
  assert.equal((await access('/v1/videos')).data.items[0].title,'Updated');
  assert.equal((await admin({action:'revoke',id:gid})).status,200);
  assert.equal((await access('/v1/videos')).status,401);
});
test('REST and MCP share review-only write permissions and a private idempotent proposal inbox',async t=>{
  const a=await fixture(t,['videos:read','notes:append','queue:write','videos:write']);
  const {admin,access,rpc,cipher}=a;
  const {transcripts,summaries,lists,...publicData}=item;
  await a.publish(publicData);
  const params={requestKey:'note1',text:'Remind me to read about the Moon.'};
  const proposal=await access('/v1/videos/'+id+'/notes',params);
  assert.equal(proposal.status,202);
  const reply=await rpc('tools/call',{name:'propose_note',arguments:{...params,id}});
  assert.equal(reply.data.result.structuredContent.id,proposal.data.id);
  const reused=await access('/v1/videos/'+id+'/notes',{...params,text:'A different edit'});
  assert.equal(reused.status,409);
  assert.equal(reused.data.error,'request_key_reused');
  assert.equal((await access('/v1/videos',{requestKey:'invalid',url:'https://youtube.com.example/watch?v='+id})).status,400);
  assert.equal((await access('/v1/videos/'+id,{requestKey:'x',override:true},{},'PATCH')).status,400);
  const {commands}=await admin({action:'inbox'});
  assert.equal(commands.length,1);
  assert.ok(!JSON.stringify(commands).includes('Moon'));
  const data=await cipher.decrypt('command/'+commands[0].id,commands[0].body);
  assert.equal(data.params.text,params.text);
  assert.equal((await access('/v1/requests/'+commands[0].id)).data.state,'pending');
  await admin({action:'finish',state:'declined',id:commands[0].id});
  assert.equal((await access('/v1/requests/'+commands[0].id)).data.state,'declined');
});
test('MCP accepts legacy initialization and modern discovery and filters tools by scope',async t=>{
  const {publish,rpc,access}=await fixture(t);
  await publish();
  const handshake=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}});
  assert.equal(handshake.data.result.serverInfo.name,'watchlater');
  assert.equal((await access('/mcp',{jsonrpc:'2.0',method:'notifications/initialized'})).status,202);
  const version='2026-07-28',meta={'io.modelcontextprotocol/protocolVersion':version,
    'io.modelcontextprotocol/clientInfo':{name:'test',version:'1'},'io.modelcontextprotocol/clientCapabilities':{}};
  const headers={'MCP-Protocol-Version':version,'Mcp-Method':'server/discover'};
  const discovery=await rpc('server/discover',{_meta:meta},headers);
  assert.deepEqual(discovery.data.result.supportedVersions,[version]);
  assert.equal((await rpc('tools/list',{_meta:meta},headers)).status,400);
  const list=await rpc('tools/list',{_meta:meta},{...headers,'Mcp-Method':'tools/list'});
  const names=list.data.result.tools.map(tool=>tool.name);
  assert.ok(names.includes('get_video')&&!names.includes('get_notes')&&!names.includes('propose_note'));
  const summary=await rpc('tools/call',{name:'get_summary',arguments:{id},_meta:meta},
    {...headers,'Mcp-Method':'tools/call','Mcp-Name':'get_summary'});
  assert.equal(summary.data.result.structuredContent.summaries.text,item.summaries.text);
  assert.equal((await rpc('tools/call',{name:'get_notes',arguments:{id}})).data.error.code,-32602);
  assert.equal((await rpc('tools/call',{name:'propose_membership',arguments:{id,listId:'ice',add:true,requestKey:'one'}})).data.error.code,-32602);
  const video=await rpc('resources/read',{uri:'watchlater://library/videos/'+id});
  assert.match(video.data.result.contents[0].text,/Outer space/);
  const templates=(await rpc('resources/templates/list')).data.result.resourceTemplates;
  assert.ok(templates.some(t=>t.uriTemplate.endsWith('/markdown')));
  assert.ok(!templates.some(t=>t.uriTemplate.endsWith('/notes')));
  assert.equal((await rpc('resources/read',{uri:'watchlater://library/videos/'+id+'/notes'})).data.error.code,-32002);
  const [markdown]=(await rpc('resources/read',{uri:'watchlater://library/videos/'+id+'/markdown'})).data.result.contents;
  assert.match(markdown.text,/^# Outer space/);
  assert.equal(markdown.mimeType,'text/markdown');
  assert.equal((await rpc('prompts/list')).data.result.prompts.length,3);
  const prompt=await rpc('prompts/get',{name:'prepare_markdown',arguments:{topic:'ice'}});
  assert.match(prompt.data.result.messages[0].content.text,/export_content.+ice/);
  const api=await (await fetch(origin+'/openapi.json')).json();
  for (const op of operations) assert.equal(api.paths[op.path][op.method.toLowerCase()].operationId,op.name);
});
test('caption search keeps multilingual offsets, limits excerpts and does not invent timing',async t=>{
  const {access,publish,rpc}=await fixture(t);
  const prefix='İçecek 🇹🇷🌌\n';
  const match='Ice [10.2] + (water)?';
  const text=prefix+(match+' … ').repeat(7);
  await publish({...item,transcripts:{text,cues:[[0,7],[prefix.length,62],[prefix.length+1,91]]}});
  const url='/v1/transcripts/search?query='+encodeURIComponent(match.toLowerCase());
  const {data}=await access(url);
  assert.equal(data.items[0].excerpts.length,5);
  assert.equal(data.items[0].more,true);
  assert.equal(data.items[0].excerpts[0].seconds,62);
  assert.equal(data.items[0].excerpts[0].url,item.url+'&t=62s');
  assert.equal(data.items[0].excerpts[0].match,match);
  assert.equal(data.items[0].excerpts[1].seconds,91);
  const library=(await access('/v1/search?query='+encodeURIComponent(match))).data.items[0];
  assert.equal(library.match.seconds,62);
  assert.equal(library.match.url,item.url+'&t=62s');
  const list=(await rpc('tools/call',{name:'search_library',arguments:{query:'Field notes'}})).data.result;
  assert.deepEqual(list.structuredContent.items[0].match,{field:'lists',text:'Field notes'});
  assert.deepEqual((await access('/v1/transcripts/search?query=galaxy')).data.items,[]);
  await publish({...item,transcripts:{text:match,cues:[]}});
  const hit=(await rpc('tools/call',{name:'search_transcripts',arguments:{query:match}})).data.result.structuredContent.items[0];
  assert.deepEqual(hit.excerpts,[{text:match,match,seconds:null,url:item.url}]);
  assert.equal(hit.more,false);
});
test('library snippets keep long literal matches and Unicode boundaries in every granted section',async t=>{
  const {access,publish}=await fixture(t,['videos:read','reader:read','transcripts:read']);
  const match='☀{[.*?]}'.repeat(26);
  const text='🧊'+'A'.repeat(59)+match+'B'.repeat(119)+'🌄';
  await publish({...item,transcripts:{text,cues:[]},reader:{title:'Reader title',tags:['astronomy']}});
  const search=async query=>(await access('/v1/search?query='+encodeURIComponent(query))).data.items[0].match;
  assert.deepEqual(await search(match),{field:'transcripts',text});
  assert.deepEqual(await search('astronomy'),{field:'reader',text:'astronomy'});
  assert.deepEqual(await search(id),{field:'id',text:id});
});
test('REST and MCP export only the requested caption window with absolute times',async t=>{
  const {access,publish,rpc}=await fixture(t);
  await publish({...item,transcripts:{text:'before sunset after',cues:[[0,2],[7,60],[14,70]]}});
  const args={ids:[id],start:60,end:62};
  const md=await access('/v1/export',args);
  assert.equal(md.status,200);
  assert.match(md.data,/t=60s\) sunset/);
  assert.doesNotMatch(md.data,/galaxy|before|after|Field notes/);
  const call=await rpc('tools/call',{name:'export_content',arguments:{...args,format:'srt'}});
  assert.equal(call.data.result.structuredContent.content,'1\n00:01:00,000 --> 00:01:02,000\nsunset\n\n');
  const json=await access('/v1/export',{ids:[id],end:60,format:'json'});
  assert.equal(JSON.parse(json.data)[0].transcripts.text,'before');
  for(const invalid of [{start:1},{...args,end:60},{...args,start:61},{...args,include:['summaries']}])
    assert.equal((await access('/v1/export',invalid)).status,400);
  const restricted=await fixture(t,['videos:read']);
  await restricted.publish({id,url:item.url,title:item.title});
  assert.equal((await restricted.access('/v1/export',args)).status,403);
});
test('membership proposals are scoped, bound to an existing list and reveal no automatic rules',async t=>{
  const {access,publish,admin,cipher}=await fixture(t,['videos:read','lists:read','lists:write']);
  await publish();
  const catalog=(await access('/v1/lists/catalog')).data.items;
  assert.deepEqual(catalog[0],{id:'shortlist',name:'Shortlist',hidden:false});
  assert.equal(catalog[1].id,'ice');
  const path='/v1/videos/'+id+'/lists';
  const params={add:true,listId:'shortlist',requestKey:'first-add'};
  assert.equal((await access(path,{...params,listId:'unknown'})).status,404);
  assert.equal((await access(path,params)).status,202);
  const [command]=(await admin({action:'inbox'})).commands;
  const data=await cipher.decrypt('command/'+command.id,command.body);
  assert.equal(data.name,'propose_membership');
  assert.equal(data.listName,'Shortlist');
  assert.equal(data.params.listId,'shortlist');
  assert.deepEqual((await access(path)).data.lists.memberships,item.lists.memberships);
});
test('an actual stdio client can initialize, list tools and fetch a summary',async t=>{
  const {publish,token}=await fixture(t);
  await publish();
  const child=spawn(process.execPath,['apps/agent/watchlater-mcp.mjs'],{
    env:{WATCHLATER_TOKEN:token,WATCHLATER_MCP_URL:origin+'/mcp'},stdio:['pipe','pipe','pipe']});
  t.after(()=>child.kill());
  const lines=createInterface({input:child.stdout});
  async function call(id,method,params={}) {
    const ready=once(lines,'line',{signal:AbortSignal.timeout(10000)});
    child.stdin.write(JSON.stringify({id,jsonrpc:'2.0',method,params})+'\n');
    const [text]=await ready;
    assert.ok(!text.includes(token));
    const message=JSON.parse(text);
    assert.equal(message.id,id);
    return message.result;
  }
  assert.equal((await call(1,'initialize',{protocolVersion:'2025-11-25'})).serverInfo.name,'watchlater');
  assert.ok((await call(2,'tools/list')).tools.length>8);
  assert.equal((await call(3,'tools/call',{name:'get_summary',arguments:{id}})).structuredContent.summaries.text,item.summaries.text);
  child.stdin.end();
});
test('downloaded CLI follows all cursors, writes complete private files and preserves existing work',async t=>{
  const {cipher,gid,admin,token}=await fixture(t);
  const tags=[],items=[];
  for (const [i,id] of ['abcdefghijk','lmnopqrstuv','01234567890'].entries()) {
    const text=JSON.stringify({id,url:'https://www.youtube.com/watch?v='+id,title:'Test '+i,
      author:i===1?'Lee':'Mira',category:'Research',
      lists:{memberships:[{id:i===1?'notes-b':'notes-a',name:'Field notes'}]},
      ...(i===1?{summaries:{text:'Only middle item'}}:{}),notes:'Never published',
      transcripts:{text:'Soon Later',cues:[[0,5],[5,10]]}});
    const tag=await cipher.tag('body/'+text);
    tags.push(tag);
    items.push({tag,key:await cipher.tag('video/'+id),body:await cipher.encrypt('item/'+tag,text)});
  }
  assert.equal((await admin({action:'stage',id:gid,head:0,items})).status,200);
  assert.equal((await admin({action:'commit',id:gid,head:0,tags})).status,200);
  const temp=await mkdtemp(join(tmpdir(),'watchlater-cli-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const cli=join(temp,'watchlater.mjs');
  const asset=await fetch(origin+'/watchlater.mjs');
  assert.equal(asset.status,200);
  await writeFile(cli,await asset.text());
  const guide=await (await fetch(origin+'/llms.txt')).text();
  for (const {name} of operations) assert.ok(guide.includes(name));
  async function call(args,code=0,stdin='',env={}) {
    const child=spawn(process.execPath,[cli,...args],{cwd:temp,env:{WATCHLATER_TOKEN:token,...env}});
    let out='',err='';
    child.stdout.setEncoding('utf8').on('data',line=>{out+=line;});
    child.stderr.setEncoding('utf8').on('data',line=>{err+=line;});
    child.stdin.end(stdin);
    const [status]=await once(child,'close');
    assert.ok(!out.includes(token)&&!err.includes(token));
    assert.doesNotMatch(out+err,/Never published/);
    assert.equal(status,code,err);
    return code?err:out;
  }
  assert.equal(JSON.parse(await call(['operations'],0,'',{WATCHLATER_TOKEN:''})).length,operations.length);
  assert.deepEqual(JSON.parse(await call(['describe','search_library'])).schema.required,['query']);
  const results=JSON.parse(await call(['list_videos','--all','--limit','1']));
  assert.equal(results.items.length,3);
  assert.equal(results.next,null);
  const groups=async name=>JSON.parse(await call([name,'--all','--limit','1'])).items;
  const ids=results.items.map(video=>video.id);
  assert.deepEqual(await groups('list_channels'),[
    {name:'Mira',videoIds:[ids[0],ids[2]]},{name:'Lee',videoIds:[ids[1]]}
  ]);
  assert.deepEqual(await groups('list_categories'),[{name:'Research',videoIds:ids}]);
  assert.deepEqual(await groups('list_lists'),[
    {id:'notes-a',name:'Field notes',videoIds:[ids[0],ids[2]]},
    {id:'notes-b',name:'Field notes',videoIds:[ids[1]]}
  ]);
  assert.equal(JSON.parse(await call(['search_library','--stdin'],0,'{"query":"middle"}')).items[0].id,'lmnopqrstuv');
  assert.match(await call(['get_video','--id',id,'--include','notes'],1),/403/);
  assert.match(await call(['get_access'],1,'',{WATCHLATER_BASE_URL:'https://outside.example'}),/server origin/);
  const multi=['export_content','--include','summaries','--limit','1','--all'];
  const excerpt=await call(['export_content','--ids',id,'--start','5','--end','10','--format','md']);
  assert.match(excerpt,/t=5s\) Soon/);
  assert.doesNotMatch(excerpt,/Later/);
  assert.equal(JSON.parse(await call([...multi,'--format','json'])).length,3);
  assert.equal((await call([...multi,'--format','jsonl'])).trim().split('\n').map(line=>JSON.parse(line)).length,3);
  const csv=(await call([...multi,'--format','csv'])).trim().split('\r\n');
  assert.equal(csv.length,4);
  assert.match(csv[0],/summaries/);
  assert.match(csv[2],/Only middle item/);
  assert.equal(await call([...multi,'--output','test.md']),'');
  const file=join(temp,'test.md'),first=await readFile(file,'utf8');
  assert.match(first,/Test 0[\s\S]+Only middle item[\s\S]+Test 2/);
  assert.equal((await stat(file)).mode&0o077,0);
  assert.match(await call([...multi,'--output','test.md','--query','middle'],1),/already exists/);
  assert.match(await call([...multi,'--output','stale.md','--cursor','30-1'],1),/409/);
  assert.deepEqual((await readdir(temp)).sort(),['test.md','watchlater.mjs']);
  assert.equal(await readFile(file,'utf8'),first);
});
test('queue pages follow the user’s order across save dates',async t=>{
  const {cipher,gid,admin,access,rpc}=await fixture(t);
  const tags=[],items=[];
  for (const [i,id] of ['abcdefghijk','lmnopqrstuv','01234567890'].entries()) {
    const text=JSON.stringify({id,url:'https://www.youtube.com/watch?v='+id,
      category:['design','design','travel'][i],
      lists:{memberships:i===1?[]:[{id:i===0?'ice':'field',name:'Field notes'}],queuePosition:[2,3,1][i]}});
    const tag=await cipher.tag('body/'+text);
    tags.push(tag);
    items.push({tag,key:await cipher.tag('video/'+id),body:await cipher.encrypt('item/'+tag,text)});
  }
  assert.equal((await admin({action:'stage',id:gid,head:0,items})).status,200);
  assert.equal((await admin({action:'commit',id:gid,head:0,tags,queue:[2,2]})).status,400);
  assert.equal((await admin({action:'commit',id:gid,head:0,tags,queue:[2,0,1]})).status,200);
  const first=(await access('/v1/queue?limit=1')).data;
  assert.deepEqual(first.items.map(r=>r.position),[1]);
  const second=(await access('/v1/queue?limit=2&cursor='+first.next)).data;
  assert.deepEqual(second.items.map(r=>r.position),[2,3]);
  assert.equal(second.next,null);
  const subset=await access('/v1/queue?categories=design,travel&lists=ice,field');
  assert.deepEqual(subset.data.items.map(r=>r.position),[1,2]);
  const queued=await access('/v1/videos?status=queued&category=design&list=ice');
  assert.deepEqual(queued.data.items.map(r=>r.id),['abcdefghijk']);
  const call=await rpc('tools/call',{name:'list_queue',arguments:{categories:['design','travel'],lists:['field']}});
  assert.deepEqual(call.data.result.structuredContent.items.map(r=>r.position),[1]);
});
test('queue category filters work without summary access',async t=>{
  const {publish,access}=await fixture(t,['videos:read','lists:read']);
  await publish({...item,category:'design'});
  assert.equal((await access('/v1/queue?categories=design&lists=ice')).data.items.length,1);
  assert.equal((await access('/v1/queue?categories=travel')).data.items.length,0);
});
test('long untimed text pages through MCP without truncating emoji or source text',async t=>{
  const {publish,rpc}=await fixture(t);
  const text='x'.repeat(7999)+'🌌'+'cloud 🌧 '.repeat(50000);
  await publish({...item,transcripts:{text,cues:[]}});
  let cursor,output='',pages=0;
  do {
    const result=(await rpc('tools/call',{name:'get_transcript',arguments:{id,limit:100,...(cursor?{cursor}:{})}})).data.result;
    assert.ok(!result.isError);
    assert.ok(result.content[0].text.length<250000);
    output+=result.structuredContent.lines.map(line=>line.text).join('');
    cursor=result.structuredContent.next;
    assert.ok(++pages<10);
  } while (cursor);
  assert.ok(pages>1);
  assert.equal(output.length,text.length);
  assert.equal(output===text,true);
});

test('search and filters do not use data outside the grant, even with a stale publishing client',async t=>{
  const {access,publish}=await fixture(t,['videos:read']);
  await publish({...item,notes:'Private text',unexpectedField:'sensitive',lastPlayedAt:'private'});
  assert.deepEqual((await access('/v1/search?query=Private')).data.items,[]);
  assert.deepEqual((await access('/v1/search?query=galaxy')).data.items,[]);
  assert.equal((await access('/v1/videos?status=queued')).status,403);
  assert.equal((await access('/v1/videos?lists=ice')).status,403);
  assert.equal((await access('/v1/videos?has=transcripts')).status,403);
  assert.equal((await access('/v1/export',{format:'srt',ids:[id]})).status,403);
  assert.equal((await access('/v1/transcripts/search?query=matter')).status,403);
  assert.equal((await access('/v1/lists/catalog')).status,403);
  assert.doesNotMatch(JSON.stringify((await access('/v1/videos/'+id)).data),/sensitive|private|galaxy/);
  assert.equal((await access('/v1/videos?after=2025-02-31')).status,400);
  assert.equal((await access('/v1/videos?after=2025-03-21&before=2025-02-01')).status,400);
  assert.equal((await access('/v1/videos?after=2025-02-01&before=2025-02-02')).data.items.length,1);
});

test('all REST operations and MCP results satisfy the published JSON Schemas',async t=>{
  const api=await (await fetch(origin+'/openapi.json')).json();
  const parser=require('@apidevtools/swagger-parser');
  await parser.validate(structuredClone(api));
  const ajv=new (require('ajv/dist/2020'))({strict:true,strictRequired:true});
  require('ajv-formats')(ajv);
  const {access,publish,rpc}=await fixture(t,scopes);
  const url=item.url;
  const row=libraryView({
    local:{summariesQueue:[{id,savedAt:24}]},
    luna:{videos:[[id,{id,author:'Mira',topic:'Space',title:'Outer space',savedAt:24,status:'ready',
      summary:'Space',insights:{times:[1],days:7,promotion:{kind:'no'}},lists:['shortlist']}]],
      library:[['scratchpad:'+id,{text:'Moon'}],['transcript:'+id,{content:'The moon',cues:[[0,2]]}],
        ['chat:'+id,{turns:[{question:'Moon?',answer:'Yes'}]}],
        ['takeaways',[{id:'t1',text:'Moon',videoUrl:url}]]],
      history:[['s1',{id,start:1,end:2,parts:[{from:0,to:1,rate:1}]}]]},
    reader:{items:[[url,{title:'The sky',status:'saved',readerId:'r1'}]],summaries:[[url,{id:'r1',summary:'sky'}]]}
  })[0];
  await publish(row);
  const tools=(await rpc('tools/list')).data.result.tools;
  assert.equal(tools.length,operations.length);
  const receipt=(await access('/v1/queue',{id,position:'last',requestKey:'receipt'})).data;
  for (const op of operations) {
    const tool=tools.find(tool=>tool.name===op.name);
    const defaults={id,query:op.name==='search_transcripts'?'moon':'Mira',requestKey:'request-'+op.name,requestId:receipt.id,url,
      text:'A new idea',position:'first',listId:'shortlist',add:true};
    const params=Object.fromEntries(op.schema.required.map(k=>[k,defaults[k]]));
    if (op.name==='propose_update') params.watched=true;
    if (op.name==='list_videos'||op.name==='search_library') params.include=['chats','history','reader'];
    if (op.name==='list_queue') params.limit=1;
    const input=ajv.compile(tool.inputSchema);
    assert.ok(input(params),op.name+': '+ajv.errorsText(input.errors));
    const result=await rpc('tools/call',{name:op.name,arguments:params});
    assert.equal(result.data.result?.isError,undefined,op.name+' '+result.data.result?.content?.[0]?.text?.slice(0,85));
    const data=result.data.result.structuredContent;
    const output=ajv.compile(tool.outputSchema);
    assert.ok(output(data),op.name+': '+ajv.errorsText(output.errors));
    const spec=api.paths[op.path][op.method.toLowerCase()];
    const body={...params};
    const path=op.path.replace(/\{(\w+)\}/g,(_,k)=>{delete body[k];return params[k];});
    const rest=op.method==='GET'?await access(path+'?'+new URLSearchParams(body)):
      await access(path,body,{},op.method);
    assert.equal(rest.status,op.write?202:200,op.name);
    if (op.name==='export_content') {
      assert.equal(rest.data,data.content);
      assert.ok(spec.responses[200].content['text/markdown']);
      continue;
    }
    assert.deepEqual(rest.data,data,op.name);
    const schema=spec.responses[rest.status].content['application/json'].schema;
    const valid=ajv.compile({...schema,$defs:api.components.schemas,
      ...JSON.parse(JSON.stringify(schema).replaceAll('#/components/schemas/','#/$defs/'))});
    assert.ok(valid(rest.data),op.name+': '+ajv.errorsText(valid.errors));
  }
});
