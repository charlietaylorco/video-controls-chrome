const {test} = require('node:test');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
require('../reader-core.js');
require('../luna-metadata.js');
globalThis.MVSLunaInsights = require('../luna-insights.js');
globalThis.LunaTopics = require('../luna-topics.js');
require('../luna-service.js');

const video = 'https://www.youtube.com/watch?v=abcdefghijk';
const sender = { id: 'self', url: 'chrome-extension://self/summaries.html', frameId: 0 };
const source = { ...sender, url:'https://www.youtube.com/', tab:{ id: 5 } };
const api = {
  storage: { session: {get: async () => ({})} },
  runtime: { id: 'self', getURL: page => 'chrome-extension://self/' + page, sendMessage: async () => {} }
};
const sample = { title:'Example', author:'Channel', content:'Transcript' };
function fixture({ read = async () => sample, generate = async () => ({ summary:'First', topic:'finance' }), lookup,
    db = MVSLuna.storage(new IDBFactory()) } = {}) {
  const service = MVSLuna.create(api, db, read, generate, lookup);
  const call = (action, fields={}, from=sender) => service.handle({ type:'luna-'+action, pageUrl:video, ...fields }, from);
  return { db, call, async wait(status) {
    for (let i=0; i<200; i++) {
      const [row] = await db();
      if (row?.status === status) return row;
      await new Promise(r => setTimeout(r, 2));
    }
    assert.fail('Expected status ' + status);
  }};
}

test('Luna uses a single local record across concurrent aliases, saves no transcript, and restricts senders', async () => {
  let calls = 0;
  const f = fixture({ generate: async () => { calls++; return {summary:'Done', topic:'finance'}; } });
  for (const from of [{...source,url:'https://www.youtube.com.example/'},{...source,frameId:2},{...source,tab:{id:3,incognito:true}}])
    assert.equal((await f.call('add',{},from)).error,'forbidden');
  assert.equal((await f.call('add',{pageUrl:'https://youtu.be/short'})).error,'invalid');
  const added = await Promise.all([f.call('add',{},source), f.call('add',{pageUrl:'https://youtu.be/abcdefghijk'})]);
  assert.equal(added.filter(x => x.exists).length, 1);
  const row = await f.wait('ready');
  assert.equal(row.summary,'Done');
  assert.equal(row.topic,'finance');
  assert.equal(calls,1);
  assert.equal(JSON.stringify(await f.db()).includes('Transcript'),false);
  for (const action of ['list','retry','delete','topic']) assert.equal((await f.call(action,row,source)).error,'forbidden');
  assert.equal((await f.call('list')).items.length,1);
});

test('YouTube preview reads only one local summary and never schedules new work', async () => {
  let calls = 0;
  const f = fixture({ read: async () => { calls++; return sample; } });
  assert.deepEqual(await f.call('peek', {}, source), {item: null});
  assert.equal(calls, 0);
  await f.call('add');
  await f.wait('ready');
  const peek = () => f.call('peek', { pageUrl:'https://youtu.be/abcdefghijk' }, source);
  assert.deepEqual(await peek(), {item:{videoUrl:video,title:'Example',summary:'First',topic:'finance',status:'ready'}});
  assert.equal((await f.call('peek', {}, {...source,frameId:1})).error, 'forbidden');
  assert.equal((await f.call('peek', {}, {...source,url:'https://youtube.com.example/'})).error, 'forbidden');
  await f.call('delete', await f.wait('ready'));
  assert.deepEqual(await peek(), {item:null});
  assert.equal(calls, 1);
});

test('Luna rejects stale edits, retains manual changes and the old summary on a failed refresh', async () => {
  let calls = 0;
  const f = fixture({ generate: async () => ++calls === 2 ? {error:'limit'} : {summary:'S'+calls,topic:'history'} });
  await f.call('add');
  const initial = await f.wait('ready');
  assert.equal((await f.call('topic',{job:initial.job,topic:'other'})).error,'changed');
  await f.call('topic',{job:initial.job,topic:'design'});
  await f.call('retry',initial);
  const failed = await f.wait('failed');
  assert.equal(failed.summary,'S1');
  assert.equal(failed.error,'limit');
  assert.equal((await f.call('delete',initial)).error,'changed');
  await f.call('retry',failed);
  const ready = await f.wait('ready');
  assert.equal(ready.topic,'design');
  assert.equal(ready.summary,'S3');
});

test('Deleting and re-adding during generation cannot resurrect or overwrite an entry', async () => {
  let release;
  const deferred = new Promise(r => { release = r; });
  let calls = 0;
  const f = fixture({ generate: async () => ++calls === 1 ? deferred : { summary:'New' } });
  await f.call('add');
  await f.call('delete', await f.wait('generating'));
  assert.deepEqual(await f.db(), []);
  await f.call('add');
  release({ summary:'Old' });
  assert.equal((await f.wait('ready')).summary,'New');
});

test('Interrupted jobs require a deliberate retry and missing captions never call Luna', async () => {
  const db = MVSLuna.storage(new IDBFactory());
  await db('abcdefghijk', () => ({id:'abcdefghijk',job:'old',status:'generating',videoUrl:video}));
  let calls = 0;
  const f = fixture({db, read:async()=>({error:'no_captions'}), generate:async()=>{calls++;}});
  const row = await f.wait('failed');
  assert.equal(row.error,'interrupted');
  await f.call('retry', row);
  assert.equal((await f.wait('failed')).error,'no_captions');
  assert.equal(calls,0);
});

test('Tab cleanup needs proof of the original hidden tab after YouTube cleans its URL', async () => {
  const record = {tabId:4,url:video+'#mvs-luna-uuid'};
  const closed = [];
  let tab = {id:4,url:video,active:false}, proof;
  const browser = {
    tabs: {get:async()=>tab,remove:async id=>closed.push(id),sendMessage:async()=>({here:proof})},
    storage:{session:{remove:async()=>{}}}, declarativeNetRequest:{updateSessionRules:async()=>{}}
  };
  const release = () => MVSLuna.release(browser,record);
  await release();
  proof = record.url.replace('#','&themeRefresh=1#');
  tab.active = true;
  await release();
  tab.active = false;
  tab.pendingUrl = 'https://example.org/';
  await release();
  assert.deepEqual(closed,[]);
  delete tab.pendingUrl;
  await release();
  assert.deepEqual(closed,[4]);
});

test('Unchanged summary prompt and a separate constrained classification, no transcript in tagging request', async () => {
  const {generate, prompt} = await import('../scripts/luna-host.mjs');
  const data = {...sample, content:'Transcript {{ document.title }}'};
  const input = prompt(data);
  assert.ok(input.includes('Domain: youtube.com'));
  assert.equal(input.match(/800 characters/g).length,2);
  assert.ok(input.includes('why use lot word when few word do trick.'));
  assert.ok(input.includes(data.content));
  assert.ok(!input.includes('forensic analyst'));
  const sent = [];
  const reply = value => Response.json({status:'completed',output:[{content:[{type:'output_text',text:value}]}]});
  const result = await generate(data,'mock',async (url,init) => {
    assert.equal(url,'https://api.openai.com/v1/responses');
    const body = JSON.parse(init.body);
    assert.equal(body.store,false); assert.equal(body.model,'gpt-6-luna');
    sent.push(body.input);
    return reply(sent.length === 1 ? 'My summary' : 'Marketing');
  });
  assert.deepEqual(result,{summary:'My summary',topic:'marketing'});
  assert.equal(sent[0],input);
  assert.ok(sent[1].includes('My summary') && !sent[1].includes('Transcript'));
  assert.deepEqual(await generate(data,'mock',async()=>reply('Not a category')),{summary:'Not a category',topic:''});
  assert.deepEqual(await generate(data,'mock',async()=>new Response('',{status:429})),{error:'limit'});
});

const videoId = 'abcdefghijk', ownerId = 'UC' + 'x'.repeat(22), guestId = 'UC' + 'y'.repeat(22);
function watchSource(owner, player, id = videoId) {
  const data = {
    currentVideoEndpoint: { watchEndpoint: { videoId: id } },
    contents: { twoColumnWatchNextResults: { results: { results: { contents: [
      { videoPrimaryInfoRenderer: { dateText: { simpleText: 'Dec 18, 2026' } } },
      { videoSecondaryInfoRenderer: { owner: { videoOwnerRenderer: owner } } },
    ] } } } },
    unrelated: { videoOwnerRenderer: { navigationEndpoint: { browseEndpoint: { browseId: guestId } } } }
  };
  return 'var ytInitialPlayerResponse = ' + JSON.stringify(player || {}) + '; var ytInitialData = ' + JSON.stringify(data) + ';';
}
test('current owner links and date-only publication survive a missing player without borrowing recommended channels', () => {
  const source = watchSource({ title: { runs: [{ text: 'A "} channel' }] },
    navigationEndpoint: { browseEndpoint: { browseId: ownerId, canonicalBaseUrl: '/@caf%C3%A9' } } });
  assert.deepEqual(MVSLunaMetadata.extract(source, videoId), { publishedAt: '2026-12-18',
    channels: [{id:ownerId, handle:'@café', name:'A "} channel', url:'https://www.youtube.com/channel/' + ownerId}] });
  assert.deepEqual(MVSLunaMetadata.extract(source, 'otherVideo1'), { publishedAt:'', channels:[] });
  assert.deepEqual(MVSLunaMetadata.extract('', videoId, { link:'https://example.com/@wrong', publishedAt:'2026-02-30' }),
    { publishedAt:'', channels:[] });
});

test('collaborator dialog preserves individual names, deduplicates and puts the publishing ID first', () => {
  const item = (name, browseId, canonicalBaseUrl) => ({ listItemViewModel: {
    title: { content: name }, subtitle: { content: '‎⁨@guest⁩ • 100 subscribers' },
    leadingAccessory: { avatarViewModel: { endpoint: { innertubeCommand: { browseEndpoint: { browseId, canonicalBaseUrl } } } } }
  } });
  const listItems = [item('Guest', guestId, '/channel/' + guestId), item('Owner', ownerId, '/@owner'), item('Guest', guestId, '/@guest')];
  const showDialogCommand = { panelLoadingStrategy: { inlineContent: { dialogViewModel: { customContent: { listViewModel: { listItems } } } } } };
  const publishDate = '2026-12-12T09:15:00-08:00';
  const source = watchSource({navigationEndpoint:{showDialogCommand}}, {
    videoDetails:{videoId, channelId:ownerId, author:'Owner'}, microformat:{playerMicroformatRenderer:{publishDate, uploadDate:'2026-12-02'}}
  });
  const result = MVSLunaMetadata.extract(source, videoId, { publishedAt:'2026-12-12' });
  assert.equal(result.publishedAt, publishDate);
  assert.deepEqual(result.channels.map(c => [c.id,c.name,c.handle]), [[ownerId,'Owner','@owner'], [guestId,'Guest','@guest']]);
});

test('Summaries stores creators and publication locally and keeps generation input unchanged', async () => {
  const details = MVSLunaMetadata.extract('', videoId, {channelId:ownerId, link:'/@example', author:'Channel', publishedAt:'2026-01-01'});
  let sent;
  const f = fixture({read:async () => ({...sample,...details}), generate:async data => { sent = data; return {summary:'Done'}; }});
  await f.call('add');
  const row = await f.wait('ready');
  assert.equal(row.publishedAt, details.publishedAt);
  assert.deepEqual(row.channels, details.channels);
  assert.deepEqual(sent, {...sample,publishedAt:details.publishedAt});
});

test('metadata lookup on old cards is scoped, deduplicated and cannot restore a deleted video', async () => {
  let count = 0, release;
  const details = {publishedAt:'2026-01-02',channels:[{id:ownerId,name:'Publisher',handle:'@owner'}]};
  const f = fixture({lookup: async () => { count++; return new Promise(resolve => {release = () => resolve(details);}); }});
  await f.call('add');
  const row = await f.wait('ready');
  assert.equal((await f.call('details',row,source)).error, 'forbidden');
  const lookups = [f.call('details',row), f.call('details',row)];
  while (!release) await new Promise(resolve => setImmediate(resolve));
  await f.call('topic',{job:row.job,topic:'design'});
  release();
  await Promise.all(lookups);
  assert.equal(count,1);
  const updated = await f.wait('ready');
  assert.equal(updated.author,'Publisher');
  assert.equal(updated.savedAt,row.savedAt);
  assert.equal(updated.summary,row.summary);
  assert.equal(updated.topic,'design');
  await f.call('delete',updated);
  await f.call('add');
  const next = await f.wait('ready');
  release = null;
  const outstanding = f.call('details', next);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  await f.call('delete',next);
  release();
  await outstanding;
  assert.deepEqual(await f.db(),[]);
});

const I = globalThis.MVSLunaInsights;
test('time windows use publication before save time, allow evergreen and keep urgency separate from usefulness', () => {
  const now = Date.parse('2026-11-17T12:00:00Z'), day = 86400000;
  const row = {savedAt:now, publishedAt:'2026-11-11T12:00:00Z', insights:{days:7,watch:'full',reason:'Polls change.'}};
  assert.equal(I.relevance(row,now).soon,true);
  assert.equal(I.relevance({...row,readInstead:true},now).soon,false);
  assert.equal(I.relevance({...row,insights:{days:7,watch:'summary'}},now).soon,false);
  assert.equal(I.relevance(row,now+day).dated,true);
  assert.equal(I.relevance({...row,windowDays:0},now+day).dated,false);
  assert.equal(I.relevance({...row,windowDays:14},now+day).dated,false);
  assert.equal(I.relevance({...row,publishedAt:null},now+day).source,'saving');
  assert.equal(I.relevance({...row,publishedAt:null},now+day).dated,false);
  assert.equal(I.relevance({savedAt:1,topic:'politics'},now).dated,false);
});

test('structured analysis reuses the second call, binds only real cues and never transmits private list data',async()=>{
  const {generate,prompt} = await import('../scripts/luna-host.mjs');
  const summary = 'Start with a prototype.\n- Test the prototype\n- Ask for feedback\n- Repeat';
  const data = {...sample, content:'Test the prototype. Ask for feedback.', cues:[[0,0],[20,40],[22,99]],duration:60,
    related:[{title:'Prototype tips',summary:'Compare designs',rating:'PRIVATE'}]};
  const answer = {topic:'design', collection:'Prototyping', watch:'highlights', why:'See the prototype.',
    days:0,reason:'',anchors:[0,1,999],highlight:1,comparisons:[{prior:0,novel:'Adds testing.'},{prior:42,novel:'Bad reference'}],
    actions:[{point:1,text:'  Get feedback. '},{point:3,text:'Unrelated'},{point:0,text:' '}]};
  const calls = [];
  const request = async (_,init) => {
    const body = JSON.parse(init.body); calls.push(body);
    return Response.json({status:'completed',output:[{content:[{type:'output_text',text:body.text ? JSON.stringify(answer) : summary}]}]});
  };
  const result = await generate(data,'mock',request);
  assert.equal(calls.length,2);
  assert.equal(calls[0].input,prompt(data));
  assert.equal(calls[1].text.format.strict,true);
  assert.ok(!calls[1].input.includes('PRIVATE'));
  assert.equal(result.summary,summary);
  assert.deepEqual(result.insights.times,[0,40,null]);
  assert.equal(result.insights.highlight,40);
  assert.deepEqual(result.insights.actions,[{point:1,text:'Get feedback.'}]);
  assert.equal(result.insights.comparisons.length,1);
  calls.length = 0;
  const updated = await generate({...data,existing:summary},'mock',request);
  assert.equal(calls.length,1); assert.equal(updated.summary,summary);
  const fallback = await generate(data,'mock',async (_,init) => JSON.parse(init.body).text ? new Response('',{status:429}) : request(_,init));
  assert.equal(fallback.summary,summary);
  assert.equal(fallback.insights,undefined);
});
test('matching uses related topics, ignores an unrelated save and drops stale comparisons',()=>{
  const row = {id:'a',title:'Building a design prototype',job:'a',summary:'Test the prototype and compare designs.'};
  const b = {id:'b',title:'Testing a design prototype',job:'b',summary:'Test the prototype and compare designs.'};
  const c = {id:'c',title:'Sleep and recovery',job:'c',summary:'Rest before running.'};
  assert.deepEqual(I.related([c,b,row],row,''),[b]);
  row.insights = {comparisons:[{version:'b',novel:'New test'}]};
  assert.equal(I.compare([row,b]).get('a')[0].other,b);
  assert.equal(I.compare([row,{...b,job:'replaced'}]).size,0);
});
test('list rules match by collaborator OR category, apply once, and leave retained saves alone unless requested',async()=>{
  const channels = [{id:ownerId,name:'Publisher'},{id:guestId,name:'Guest'}];
  const f = fixture({read:async()=>({...sample,channels})});
  const manage = fields => f.call('manage-list',fields);
  const video2 = 'https://www.youtube.com/watch?v=second00001';
  await f.call('add');
  const row = await f.wait('ready');
  assert.equal((await f.call('manage-list',{name:'No'},source)).error,'forbidden');
  assert.equal((await manage({name:'archive'})).error,'list_name');
  const custom = await manage({name:'Guest videos',channels:[guestId],hidden:true});
  const byTag = await manage({name:'Markets',tags:['finance']});
  const mixed = await manage({name:'Combined',channels:[guestId],tags:['finance']});
  assert.equal((await f.db(row.id)).lists.length,0);
  await f.call('add',{pageUrl:video2});
  for(let i=0;i<100 && (await f.db('second00001'))?.status!=='ready';i++) await new Promise(r=>setTimeout(r,3));
  const next = await f.db('second00001');
  assert.deepEqual(next.lists,[custom.id,mixed.id,byTag.id]);
  await f.call('membership',{pageUrl:video2,job:next.job,listId:custom.id,add:false});
  await f.call('rating',{pageUrl:video2,job:next.job,rating:'useful'});
  assert.ok(!(await f.db(next.id)).lists.includes(custom.id));
  await f.call('topic',{job:row.job,topic:'design'});
  await f.call('topic',{job:row.job,topic:'finance'});
  assert.deepEqual((await f.db(row.id)).lists,[byTag.id,mixed.id]);
  await f.call('topic',{job:row.job,topic:'design'});
  assert.ok((await f.db(row.id)).lists.includes(byTag.id));
  const existing = (await f.call('list')).lists.find(l=>l.id===custom.id);
  const edit = {...existing,channels:[guestId],includeExisting:true};
  assert.equal((await manage(edit)).ok,true);
  assert.ok((await f.db(row.id)).lists.includes(custom.id));
  assert.equal((await manage(edit)).error,'changed');
  const config = (await f.call('list')).lists.find(l=>l.id===custom.id);
  assert.equal((await manage({...config,remove:true})).ok,true);
  assert.equal((await f.db()).length,2);
  assert.ok((await f.db()).every(r=>!r.lists.includes(custom.id)));
});
test('read-instead counts once across deletion, rating and lists survive regeneration, stale review is refused',async()=>{
  const f = fixture();
  await f.call('add',{durationSeconds:600});
  const row = await f.wait('ready');
  await f.call('read-instead',{job:row.job,value:true});
  await f.call('rating',{job:row.job,rating:'useful'});
  await f.call('membership',{job:row.job,listId:'archive',add:true});
  await f.call('retry',row);
  const updated = await f.wait('ready');
  assert.deepEqual(updated.lists,['archive']);
  assert.equal(I.stats([updated]).channels[0].useful,1);
  assert.equal(I.stats([updated]).saved,599);
  assert.equal((await f.call('delete-dated',updated)).error,'changed');
  await f.call('delete',updated);
  assert.equal((await f.call('delete',updated)).error,'changed');
  assert.deepEqual((await f.call('list')).totals,{read:1,saved:599});
});

test('hidden watch extractor binds real cue offsets, owner and dates without changing the transcript',async()=>{
  const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
  const href = video + '#mvs-luna-' + crypto.randomUUID();
  let listener;
  const segments = [['0:00','Start here'],['0:10','More context'],['1:23:04','Last line']].map(([stamp,line])=>({
    querySelector:selector => selector.includes('timestamp') ? {textContent:stamp} : {textContent:line}
  }));
  const page = {querySelector:()=>null, querySelectorAll:()=>segments};
  const document = {hidden:true, querySelector:s=>s.startsWith('ytd-watch-flexy') ? page : null, scripts:[{
    textContent:watchSource({title:{runs:[{text:'Author'}]},navigationEndpoint:{browseEndpoint:{browseId:ownerId,canonicalBaseUrl:'/@creator'}}})
  }]};
  const context = vm.createContext({location:new URL(href),URL,document,setTimeout:fn=>setImmediate(fn),
    chrome:{runtime:{...api.runtime,onMessage:{addListener(fn){listener=fn;}}}}});
  for(const file of ['luna-metadata.js','luna-transcript.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),context);
  const from = {id:'self',url:api.runtime.getURL('background.js')};
  const request = {type:'luna-read',url:href};
  const result = await new Promise(resolve=>listener(request,from,resolve));
  assert.equal(result.content,'Start here More context Last line');
  assert.deepEqual(structuredClone(result.cues),[[0,0],[11,10],[24,4984]]);
  assert.equal(result.channels[0].handle,'@creator');
  assert.equal(result.publishedAt,'2026-12-18');
  document.hidden=false;
  assert.equal((await new Promise(resolve=>listener(request,from,resolve))).error,'interrupted');
});

test('an existing summary can get insights without regeneration, previous comparison text goes away on deletion',async()=>{
  const sourceRow = {job:'source',id:'earlier0001',videoUrl:'https://www.youtube.com/watch?v=earlier0001',title:'Testing design prototypes',summary:'Test an interface.',status:'ready',savedAt:1};
  let calls=0;
  const f=fixture({read:async()=>({...sample,title:'Testing design prototypes'}), generate:async data=>{
    if (++calls===1) return {summary:'Original text',topic:'design'};
    assert.equal(data.existing,'Original text');
    assert.equal(data.related.length,1);
    return {summary:data.existing,topic:'companies',insights:{comparisons:[{prior:0,novel:'Compare both versions.'}]}};
  }});
  await f.call('add');
  const row=await f.wait('ready');
  await f.db(sourceRow.id,()=>sourceRow);
  await f.call('analyse',row);
  let updated;
  for (let i=0;i<100;i++) {
    updated=await f.db(row.id);
    if (updated.status==='ready') break;
    await new Promise(r=>setTimeout(r,3));
  }
  assert.equal(updated.summary,'Original text');
  assert.equal(updated.topic,'design');
  assert.equal(updated.insights.comparisons[0].version,'source');
  await f.call('delete',{pageUrl:sourceRow.videoUrl,job:sourceRow.job});
  assert.deepEqual((await f.db(row.id)).insights.comparisons,[]);
});

test('v1 library upgrade keeps existing summaries, tags and save times untouched', async()=>{
  const idb=new IDBFactory();
  const old={id:videoId,videoUrl:video,job:'v1',summary:'Original',savedAt:42,status:'ready',topic:'fitness',manual:true};
  const legacy=await new Promise(resolve=>{
    const req=idb.open('mvs-luna-v1',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('videos',{keyPath:'id'}).put(old);
    req.onsuccess=()=>resolve(req.result);
  });
  legacy.close();
  const f=fixture({db:MVSLuna.storage(idb)});
  const data=await f.call('list');
  assert.deepEqual(data.items,[old]);
  assert.deepEqual(data.lists.map(list=>[list.name,list.hidden]),[['Shortlist',false],['Archive',true]]);
  assert.deepEqual(data.totals,{read:0,saved:0});
});

test('visible-document fallback requires the exact inactive temporary tab and original nonce',async()=>{
  const here=video+'#mvs-luna-'+crypto.randomUUID();
  const tab={id:5,active:false,url:video};
  const session={get:async()=>({})};
  const service=MVSLuna.create({...api,tabs:{get:async()=>tab},storage:{session}},MVSLuna.storage(new IDBFactory()));
  await service.handle({type:'luna-list'},sender);
  session.get=async()=>({lunaTemporaryTab:{tabId:5,url:here}});
  const check=(url=here,from=source)=>service.handle({type:'luna-background',here:url},from);
  assert.equal((await check()).ok,true);
  assert.equal((await check(here+'x')).ok,false);
  assert.equal((await check(here,{...source,tab:{id:6}})).ok,false);
  tab.active=true; assert.equal((await check()).ok,false);
  tab.active=false; tab.pendingUrl='https://example.com/'; assert.equal((await check()).ok,false);
  delete tab.pendingUrl; tab.url='https://www.youtube.com/watch?v=other';assert.equal((await check()).ok,false);
});

test('switching to the temporary tab stops the reader and never closes an adopted tab',async()=>{
  let onActivate, stopped=false, closed=false;
  const tab={id:23,url:'about:blank',active:false};
  const browser={storage:{session:{set:async()=>{},remove:async()=>{}}},declarativeNetRequest:{updateSessionRules:async()=>{}},
    tabs:{create:async()=>tab,get:async()=>tab,update:async(_,data)=>Object.assign(tab,data),remove:async()=>{closed=true;},
      onActivated:{addListener:fn=>{onActivate=fn;},removeListener:()=>{onActivate=null;}},
      sendMessage:async(_,message)=>{
        if(message.type==='luna-stop'){stopped=true;return;}
        onActivate({tabId:23});
        return {id:videoId,content:'must not be used'};
      }}};
  assert.equal((await MVSLuna.extract(browser,{id:videoId,videoUrl:video})).error,'interrupted');
  assert.ok(stopped && !closed && !onActivate);
});

test('a rejected format can fall back once without repeating the summary or retrying a paid response', async()=>{
  const {generate} = await import('../scripts/luna-host.mjs');
  const answer = {topic:'technology',collection:'Design tools',watch:'summary',why:'Text covers it.',days:0,reason:'',anchors:[],highlight:-1,comparisons:[]};
  const calls=[];
  const result=await generate({...sample,existing:'No changes'},'mock',async(_,init)=>{
    const body=JSON.parse(init.body); calls.push(body);
    if (body.text) return Response.json({error:{param:'text.format',code:'unsupported_value'}},{status:400});
    return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
  });
  assert.equal(calls.length,2);
  assert.equal(result.summary,'No changes'); assert.equal(result.insights.days,0);
  assert.equal(calls[1].text,undefined);
});
test('a comparison cannot reintroduce material removed while analysis was pending', async()=>{
  const db=MVSLuna.storage(new IDBFactory());
  const source = {id:'prior000001',job:'prior',summary:'Removed source'};
  await db(source.id,()=>source);
  await db(source.id,()=>null);
  await db(videoId,()=>({id:videoId,job:'current',summary:'Kept',insights:{comparisons:[{version:'prior',novel:'Old comparison'}]}}));
  assert.deepEqual((await db(videoId)).insights.comparisons,[]);
});

test('library search ranks topics, titles and collaborators locally and bounds broad queries',()=>{
  const rows = Array.from({length:10},(_,savedAt)=>({savedAt,status:'ready',summary:'Start here',title:'Intro'}));
  rows[0].channels = [{name:'Guest',handle:'@designlab'}];
  rows[1].insights = {collection:'Prototype testing'};
  rows[2].summary = 'Use a prototype.';
  rows[3].title = 'Designlab prototype testing';
  rows[4].title = 'Designlab'; rows[4].status = 'generating';
  const rank = q => MVSLunaInsights.rank(rows,q).map(r=>r.savedAt);
  assert.deepEqual(rank('What does Designlab say?'),[3,0]);
  assert.deepEqual(rank('What does @DesignLab say?'),[0]);
  assert.deepEqual(rank('What does @other think of prototypes?'),[]);
  assert.deepEqual(rank('Prototype testing'),[3,1]);
  assert.deepEqual(rank('Prototype'),[3,1]);
  assert.deepEqual(rank('What should I do?'),[9,8,7,6,5,3,2,1]);
  assert.deepEqual(rank('How do I tune a violin?'),[]);
  assert.deepEqual(rank('What do these videos agree on?'),rank('What should I do?'));
});

test('Ask distinguishes a specific subject from incidental word matches and keeps short keywords',()=>{
  const rows = [
    ['UK free speech debate','Views on speech restrictions'],
    ['Legal commentary','UK rules on free expression and speech'],
    ['Become debt free','Invest steadily'],
    ['UK walking tour','A day in London'],
    ['Learn to focus','Plan the day'],
    ['Company news','The firm lost its focus and plans to improve logistics'],
    ['Policy news','Officials claim the UK could act'],
  ].map(([title,summary],id)=>({id,title,summary,savedAt:id,status:'ready'}));
  const rank = q => MVSLunaInsights.rank(rows,q).map(r=>r.id);
  assert.deepEqual(rank('What do the UK free speech videos have in common?'),[0,1]);
  assert.deepEqual(rank('What do the free speech videos have in common?'),[0,1]);
  assert.deepEqual(rank('What do both UK free speech videos claim, and where do they differ?'),[0,1]);
  assert.deepEqual(rank('What can I do to improve my focus?'),[4]);
  assert.deepEqual(rank('Which videos cover the UK?'),[3,0]);
  assert.deepEqual(rank('What are they saying about expression?'),[1]);
  assert.deepEqual(rank('What about logistics?'),[5]);
  assert.deepEqual(rank('How can I learn SQL?'),[]);
});

test('Ask takes only current local sources, filters bad references and resolves timestamp zero locally',async()=>{
  let sent;
  const f = fixture({generate:async data => {
    sent = data;
    return {answers:[{text:'Build it',source:0,point:0,seconds:999,videoUrl:'bad'},
      {text:'Overview',source:0,point:-1},{text:'Invalid',source:4,point:0},{text:'Bad cue',source:0,point:1}]};
  }});
  const row = {id:'abcdefghijk',job:'v1',title:'Example',author:'Author',summary:'- Prototype',publishedAt:'2026-01-01',
    status:'ready',videoUrl:video,insights:{times:[0]},lists:['secret'],rating:'useful'};
  await f.db(row.id,()=>row);
  const query = {question:'How?',sources:[{id:row.id,job:row.job,summary:'injected'}]};
  assert.equal((await f.call('ask',query,source)).error,'forbidden');
  assert.equal((await f.call('ask',{...query,question:' '})).error,'invalid');
  assert.equal((await f.call('ask',{...query,sources:Array(9).fill(row)})).error,'invalid');
  assert.equal((await f.call('ask',{...query,sources:[{id:row.id,job:'other'}]})).error,'changed');
  assert.equal(sent,undefined);
  const result = await f.call('ask',query);
  assert.deepEqual(sent,{task:'ask',question:'How?',sources:[{title:'Example',author:'Author',publishedAt:'2026-01-01',summary:'- Prototype'}]});
  assert.deepEqual(result.answers.map(a=>[a.videoUrl,a.seconds]),[[video,0],[video,null]]);
  assert.deepEqual(result.answers.map(a=>a.point),[0,-1]);
  assert.ok(!JSON.stringify(await f.call('list')).includes('How?'));
});

test('Ask discards an answer when its source disappears during generation',async()=>{
  const f = fixture({generate:async () => {
    await f.db('abcdefghijk',()=>null);
    return {answers:[{text:'Old answer',source:0,point:-1}]};
  }});
  const row = {id:'abcdefghijk',job:'v1',summary:'Old summary',status:'ready'};
  await f.db(row.id,()=>row);
  assert.deepEqual(await f.call('ask',{question:'What?',sources:[row]}),{error:'changed'});
});

test('native Ask runs once, rejects invalid citations and supports no evidence',async()=>{
  const {generate} = await import('../scripts/luna-host.mjs');
  let body, count = 0;
  const data = {task:'ask',question:'How?',sources:[{title:'Demo',summary:'- Test it',lists:['secret']}]};
  const request = async (_,init) => {
    body = JSON.parse(init.body); count++;
    const answers = [{text:'Try it.',source:0,point:0},{text:'Invalid',source:0,point:2},{text:'Missing',source:1,point:-1}];
    return Response.json({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({answers})}]}]});
  };
  assert.deepEqual(await generate(data,'fake',request),{answers:[{text:'Try it.',source:0,point:0}]});
  assert.equal(count,1);
  assert.equal(body.store,false);
  assert.equal(body.text.format.name,'watchlater_answer');
  assert.equal(body.input.split('Test it').length,2);
  assert.ok(!body.input.includes('secret'));
  assert.deepEqual(await generate(data,'fake',async()=>Response.json({status:'completed',
    output:[{content:[{type:'output_text',text:'{"answers":[]}'}]}]})),{answers:[]});
  assert.deepEqual(await generate(data,'fake',async()=>new Response('',{status:429})),{error:'limit'});
});

test('takeaways are independent local copies, deduplicated and bound to real source points',async()=>{
  const f = fixture();
  const row = {id:'abcdefghijk',job:'v1',title:'Study',author:'Tutor',status:'ready',videoUrl:video,
    summary:'- Test it\n- Something else',insights:{times:[0,null]}};
  await f.db(row.id,()=>row);
  const action = {action:'save',job:row.job,videoId:row.id,text:'  Run a test  ',point:0,seconds:123};
  assert.equal((await f.call('takeaway',action,source)).error,'forbidden');
  assert.equal((await f.call('takeaway',{...action,point:2})).error,'changed');
  assert.equal((await f.call('takeaway',{...action,job:'old'})).error,'changed');
  await Promise.all([f.call('takeaway',action),f.call('takeaway',action)]);
  await f.call('delete',row);
  const {takeaways,items} = await f.call('list');
  assert.deepEqual(items,[]);
  assert.equal(takeaways.length,1);
  const [idea] = takeaways;
  assert.equal(idea.text,'Run a test');
  assert.equal(idea.videoUrl,video);
  assert.equal(idea.seconds,0);
  assert.ok(!JSON.stringify(idea).includes('Something else'));
  assert.equal((await f.call('takeaway',action)).error,'changed');
  await f.call('takeaway',{action:'done',id:idea.id,done:true});
  assert.equal((await f.call('list')).takeaways[0].done,true);
  await f.call('takeaway',{action:'delete',id:idea.id});
  assert.deepEqual((await f.call('list')).takeaways,[]);
});
