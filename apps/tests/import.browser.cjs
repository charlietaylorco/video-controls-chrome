const {test}=require('node:test');
const assert=require('node:assert/strict');
const backup=require('../../backup.js');
const {open,device,login,remove,testAccount,button,menu,synced,screenshot,current}=require('./client.cjs');

test('an interrupted multi-part restore can be stopped and retried before an authenticated read-back',async t=>{
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser,{width:390,height:844,mobile:true});
  await login(page,account,true);
  const id='abcdefghijk',password='Large test file only',videoUrl='https://www.youtube.com/watch?v='+id;
  const random=()=>Buffer.from(crypto.getRandomValues(new Uint8Array(32768))).toString('base64');
  const local=Object.fromEntries(Array.from({length:30},(_,i)=>['test-'+i,random()]));
  const blob=await backup.encrypt({version:'1.34.0',createdAt:Date.now(),withTokens:false,local,sync:{},
    reader:{items:[],summaries:[],meta:[],cloudDirty:[]},
    luna:{videos:[[id,{id,videoUrl,job:'from-backup',status:'saved',title:'Field recordings',savedAt:10}]],
      library:[],history:[]}
  },password);
  const d=current(page);
  await menu(page,'Upload backup');
  await d.locator('input[type=file]').setInputFiles({name:'Large.mvsbackup',mimeType:'application/octet-stream',
    buffer:Buffer.from(await blob.arrayBuffer())});
  await d.locator('input[type=password]').fill(password);
  await button(d,'Preview backup').click();
  const writes=[],first=Promise.withResolvers(),commit=Promise.withResolvers(),verify=Promise.withResolvers();
  await page.route('**/api/write?*',async route=>{
    const params=new URL(route.request().url()).searchParams;
    if (params.get('kind')==='replace') {
      writes.push(params.get('part'));
      if (writes.length===1) await first.promise;
      if (params.get('part')==='1') await commit.promise;
    }
    await route.fallback();
  });
  await page.route('**/api/read?*',async route=>{await verify.promise;await route.fallback();});
  try {
    const sent=page.waitForRequest('**/api/write?*');
    await button(d,'Restore to account').click();
    await sent;
    await d.getByText('Uploading',{exact:false}).waitFor();
    await screenshot(page,'phone-transfer');
    await button(d,'Stop upload').click();
    const cancelled=page.waitForResponse('**/api/cancel');
    first.resolve();
    await d.getByText('Upload stopped.',{exact:false}).waitFor();
    assert.equal((await cancelled).status(),200);
    assert.deepEqual(writes,['0']);
    await synced(page);
    assert.equal(await page.locator('#videos article').count(),0);
    await button(d,'Restore to account').click();
    await d.getByText('Saving encrypted backup…').waitFor();
    assert.equal(await button(d,'Stop upload').isVisible(),false);
    commit.resolve();
    await d.getByText('Checking saved backup',{exact:false}).waitFor();
    assert.equal(await button(d,'Stop upload').isVisible(),false);
    verify.resolve();
    await page.locator('#videos article').first().waitFor();
    await synced(page);
    assert.deepEqual(writes,['0','0','1']);
    assert.match(await page.locator('#videos').innerText(),/Field recordings/);
    assert.equal(await page.evaluate(async()=> (await Watchlater.browser.storage.local.get('test-29'))['test-29']),local['test-29']);
  } finally {first.resolve();commit.resolve();verify.resolve();}
  await remove(page,account);
});

test('phone backup picker adds only selected videos and sections to an existing account',async t=>{
  const browser=await open(t),account=testAccount();
  const {page,calls}=await device(t,browser,{mobile:true,width:390,height:844});
  await login(page,account,true);
  const url=id=>'https://www.youtube.com/watch?v='+id;
  const id='abcdefghijk',other='abcdefghijl',old='abcdefghijm';
  const filePassword='Temporary import test';
  const saved=await page.evaluate(pageUrl=>Watchlater.browser.runtime.sendMessage({
    type:'luna-add',pageUrl,title:'Keep my title',saveOnly:true
  }),url(old));
  assert.ok(saved.ok);
  await synced(page);
  const blob=await backup.encrypt({version:'1.34.0',createdAt:Date.now(),withTokens:true,
    local:{readerToken:'skip-this-token',summariesQueue:[{id,savedAt:1}]},sync:{},
    reader:{items:[],summaries:[],meta:[],cloudDirty:[]},
    luna:{videos:[[id,'Glacier lake'],[other,'A desert'],[old,'Replace the old title']].map(([key,title])=>
      [key,{id:key,videoUrl:url(key),job:'item-'+key,status:'ready',title,summary:'Ice and rock',savedAt:10,lists:['shortlist']}]),
      library:[['chat:'+id,{turns:[{question:'Secret question',answer:'Secret answer'}]}],
        ['scratchpad:'+id,{text:'Geology fieldwork',revision:'1'}],
        ['transcript:'+id,{content:'Steep slopes',cues:[[0,2]]}]],history:[]}
  },filePassword);
  const d=current(page);
  await menu(page,'Upload backup');
  await d.locator('input[type=file]').setInputFiles({name:'Gather.mvsbackup',mimeType:'application/octet-stream',
    buffer:Buffer.from(await blob.arrayBuffer())});
  await d.locator('input[type=password]').fill(filePassword);
  await button(d,'Preview backup').click();
  await button(d,'Choose videos to add…').click();
  await d.getByText('2 of 2 selected').waitFor();
  assert.doesNotMatch(await d.innerText(),/skip-this-token|Replace the old title/);
  await button(d,'Clear selection').click();
  assert.equal(await button(d,'Add selected videos').isDisabled(),true);
  await d.getByLabel('Search backup').fill('lake');
  await button(d,'Select matches').click();
  await d.getByLabel('Chats').uncheck();
  await d.getByText('1 of 2 selected').waitFor();
  assert.ok(await d.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await screenshot(page,'choose-videos');
  await button(d,'Add selected videos').click();
  await page.getByText('Added 1 video',{exact:true}).waitFor();
  await synced(page);
  const b=(await device(t,browser)).page;
  await login(b,account);
  const result=await b.evaluate(async pageUrl=>{
    const {storage,runtime}=Watchlater.browser;
    const {items}=await runtime.sendMessage({type:'luna-list'});
    const row=items.find(r=>r.videoUrl===pageUrl);
    const note=await runtime.sendMessage({type:'luna-notes',pageUrl,savedAt:row.savedAt});
    return {titles:items.map(r=>r.title).sort(),text:note.text,chat:row.hasChat,lists:row.lists,
      prefs:await storage.local.get(['readerToken','summariesQueue'])};
  },url(id));
  assert.deepEqual(result.titles,['Glacier lake','Keep my title']);
  assert.equal(result.text,'Geology fieldwork');
  assert.equal(result.chat,false);
  assert.deepEqual(result.lists,[]);
  assert.equal(result.prefs.readerToken,undefined);
  assert.equal(result.prefs.summariesQueue?.length||0,0);
  assert.deepEqual(calls.filter(op=>['reader','raindrop','chat','generate','captions'].includes(op)),[]);
  await remove(b,account);
});
