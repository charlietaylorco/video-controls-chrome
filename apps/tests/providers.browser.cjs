const {test}=require('node:test');
const assert=require('node:assert/strict');
const {open,device,login,remove,testAccount,button,menu,synced,screenshot,current,origin}=require('./client.cjs');

const key='test-key-not-valid';
const pageUrl='https://www.youtube.com/watch?v=abcdefghijk';
const channel='UCabcdefghijklmnopqrstuv';
const rss='<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">'+
  '<entry><yt:videoId>abcdefghijk</yt:videoId><title>Lichens on the tundra</title>'+
  '<link rel="alternate" href="'+pageUrl+'"/><author><name>Polar fieldwork</name></author>'+
  '<yt:duration seconds="578"/><published>2026-12-20T00:01:00Z</published></entry></feed>';

async function nativeTools(page) {
  await page.addInitScript(()=>{
    window.events=[];
    window.webkit={messageHandlers:{watchlater:{postMessage:payload=>window.events.push(JSON.parse(payload))}}};
  });
}

test('web library anchors settings and retires both standalone tools',async t=>{
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser);
  await login(page,account,true);
  for (const path of ['/watch.html?from=home','/feed.html#list']) {
    await page.goto(origin+path);
    await page.waitForURL(origin+'/summaries.html');
    await synced(page);
  }
  assert.equal(await page.locator('.wl-top,a[href*="watch.html"],a[href*="feed.html"]').count(),0);
  const shortcuts=await page.evaluate(async()=> (await (await fetch('/app.webmanifest')).json()).shortcuts);
  assert.deepEqual(shortcuts.map(s=>s.url),['/summaries.html?add']);
  for(const [width,height] of [[1440,760],[390,660]]) {
    await page.setViewportSize({width,height});
    const trigger=page.locator('#view-toggle'),menu=page.locator('#themes');
    await trigger.click();
    await menu.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
    const rect=await menu.boundingBox(),anchor=await trigger.boundingBox();
    assert.ok(Math.abs(rect.y-anchor.y-anchor.height-6)<2);
    assert.ok(Math.abs(rect.x+rect.width-anchor.x-anchor.width)<2);
    assert.ok(rect.y+rect.height<=height && rect.x>=0);
    await menu.locator('.wl-sync').waitFor();
    await menu.locator('.wl-user').getByText(account.name,{exact:true}).waitFor();
    await menu.evaluate(el=>el.scrollTop=el.scrollHeight);
    await screenshot(page,'settings-'+width);
    await page.keyboard.press('Escape');
  }
  await page.click('#view-toggle');
  await page.click('#themes #export-content');
  await current(page).locator('select').first().waitFor();
  assert.equal(await current(page).locator('[value=reader]').count(),0);
  await page.keyboard.press('Escape');
  await page.goto(origin+'/options.html');
  await synced(page);
  await page.locator('.sidebar a.library-link').waitFor();
  await remove(page,account);
});

test('Reader and Raindrop card saves work on web and Reader records remain available on iOS',async t=>{
  const browser=await open(t),account=testAccount(),requests=[];
  const readerId='01reader000fields',title='A northern crossing';
  let currentNote='My Reader note';
  const {page}=await device(t,browser,{setup:async ctx=>{
    await ctx.route('**/api/raindrop',route=>{
      const request=route.request().postDataJSON();
      requests.push(request);
      if (request.method==='POST') return route.fulfill({json:{result:true,item:{_id:35}}});
      return route.fulfill({json:{result:true,items:request.path.endsWith('/childrens')?
        [{_id:26,title:'Nature',parent:{$id:18}}]:[{_id:18,title:'Research'}]}});
    });
    await ctx.route('**/api/reader',route=>{
      const request=route.request().postDataJSON();
      requests.push(request);
      if (request.path==='/api/v3/save/') return route.fulfill({
        status:201,json:{id:readerId,url:'https://read.readwise.io/read/'+readerId}});
      if (request.method==='PATCH' && request.path==='/api/v3/update/'+readerId+'/') {
        currentNote=JSON.parse(request.body).notes;
        return route.fulfill({json:{id:readerId}});
      }
      if (request.path.startsWith('/api/v3/list/')) return route.fulfill({json:{results:[{
        id:readerId,category:'video',title,source_url:pageUrl,url:'https://read.readwise.io/read/'+readerId,
        reading_progress:0,location:'new',notes:currentNote,summary:'A summary from Reader.',tags:{ice:{name:'ice'}}
      }]}});
      return route.fulfill({status:400,json:{error:'unexpected'}});
    });
  }});
  await login(page,account,true);
  await page.goto(origin+'/options.html#connections');
  await synced(page);
  assert.match(await page.locator('#reader-token-hint').innerText(),/encrypted library/);
  await page.fill('#reader-token','reader-'+key);
  await page.click('#save-token');
  await page.fill('#raindrop-token','bookmark-'+key);
  await page.click('#save-raindrop-token');
  await page.locator('#raindrop-collection option[value="26"]').waitFor({state:'attached'});
  assert.equal(await page.locator('#raindrop-collection option[value="26"]').textContent(),'Research / Nature');
  await page.fill('#raindrop-tags',' Video, Field notes, Video ');
  await page.locator('#raindrop-tags').blur();
  await page.selectOption('#raindrop-collection','26');
  await page.waitForFunction(async()=>{
    const settings=await Watchlater.browser.storage.local.get(['raindropTags','raindropCollectionId']);
    return settings.raindropTags?.length===2 && settings.raindropCollectionId===26;
  });
  await synced(page);
  await page.reload();
  await page.waitForFunction(()=>document.getElementById('reader-token').value && document.getElementById('raindrop-token').value);
  assert.equal(requests.length,2,'Saved credentials must not trigger background provider access.');
  await page.goto(origin+'/summaries.html');
  await page.click('#add');
  await page.fill('#url',pageUrl);
  await page.click('#url-form [type=submit]');
  const card=page.locator('#videos');
  await card.locator('.card-destination-action[data-action=raindrop]').click();
  await card.locator('[data-action=raindrop][data-saved=true]').waitFor();
  await card.locator('.card-destination-action[data-action=reader]').click();
  await card.locator('[data-action=reader][data-saved=true]').waitFor();
  const raindrop=requests.find(r=>r.path==='/rest/v1/raindrop');
  assert.deepEqual(JSON.parse(raindrop.body),{link:pageUrl,pleaseParse:{},collection:{$id:26},tags:['Video','Field notes']});
  const save=requests.find(r=>r.path==='/api/v3/save/');
  assert.equal(JSON.parse(save.body).url,pageUrl);
  assert.equal(JSON.parse(save.body).title,title);
  assert.equal(save.key,'reader-'+key);
  assert.ok(requests.filter(r=>r.path.startsWith('/rest/')).every(r=>r.key==='bookmark-'+key));
  await card.locator('.more-tools').click();
  await button(page,'Reader document').click();
  const d=current(page),editor=d.getByLabel('Document Note',{exact:true});
  await editor.waitFor();
  assert.match(await d.innerText(),/Inbox.*#ice/);
  assert.match(await d.innerText(),/A summary from Reader/);
  assert.equal(await editor.inputValue(),currentNote);
  await editor.fill('Working draft');
  currentNote='An edit in Reader';
  await button(d,'Save to Reader').click();
  await d.getByText('Current note in Reader').waitFor();
  assert.equal(await editor.inputValue(),'Working draft');
  assert.equal(requests.filter(r=>r.method==='PATCH').length,0);
  await screenshot(page,'reader-conflict');
  await button(d,'Keep editing my draft').click();
  await editor.fill('An edit in Reader + my draft 🌱');
  await button(d,'Save to Reader').click();
  await d.waitFor({state:'hidden'});
  assert.deepEqual(requests.filter(r=>r.method==='PATCH').map(r=>JSON.parse(r.body)),[{notes:'An edit in Reader + my draft 🌱'}]);
  await synced(page);
  await nativeTools(page);
  await page.goto(origin+'/watch.html');
  await page.locator('#videos').getByText(title,{exact:true}).first().waitFor();
  await button(page,'Reader document').click();
  await editor.waitFor();
  assert.equal(await editor.inputValue(),'An edit in Reader + my draft 🌱');
  await button(d,'Cancel').click();
  await screenshot(page,'reader-card');
  await synced(page);
  await remove(page,account);
});

test('an iOS YT List can add a channel, show its feed, reload, and undo removal',async t=>{
  const browser=await open(t),account=testAccount(),requests=[];
  const {page}=await device(t,browser,{width:390,height:844,mobile:true,setup:ctx=>ctx.route('**/api/channels',route=>{
    requests.push(route.request().postDataJSON());
    return route.fulfill({contentType:'application/xml',body:rss});
  })});
  await login(page,account,true);
  await nativeTools(page);
  await page.goto(origin+'/feed.html');
  await page.click('#create-list');
  await page.locator('.input:visible').first().fill('Fieldwork');
  await button(page,'Create').click();
  await button(page,'Add channel').click();
  const d=current(page);
  const channelField=d.getByLabel('YouTube channel');
  await channelField.fill('https://youtube.com.evil.invalid/channel/'+channel);
  await button(d,'Add to list').click();
  await d.locator('.wl-error:not(:empty)').waitFor();
  assert.equal(requests.length,0);
  await channelField.fill('https://www.youtube.com/channel/'+channel);
  await d.getByLabel('Display name (optional)').fill('Polar fieldwork');
  await button(d,'Add to list').click();
  await page.locator('[data-drawer-channels]').getByText('Polar fieldwork').waitFor();
  await screenshot(page,'phone-channel-list');
  await page.click('#list-drawer-done');
  await page.getByText('Lichens on the tundra').first().waitFor();
  assert.deepEqual(requests[0],{id:channel});
  await synced(page);
  await page.reload();
  await page.getByText('Lichens on the tundra').first().waitFor();
  await page.click('#manage-list');
  await page.locator('.drawer-channel-action').click();
  await page.locator('.drawer-channel-action').filter({hasText:'Undo'}).click();
  await page.locator('.drawer-channel-action').filter({hasText:'Remove'}).waitFor();
  await page.click('#list-drawer-done');
  await synced(page);
  await remove(page,account);
});

test('adding a key after a save enables generation and streaming chat with the stored transcript',async t=>{
  const browser=await open(t),account=testAccount(),requests=[];
  const {page}=await device(t,browser,{setup:async ctx=>{
    await ctx.route('**/api/generate',route=>{
      requests.push(route.request().postDataJSON());
      return route.fulfill({json:{summary:'• Lichen can survive freezing weather.',topic:'Science'}});
    });
    await ctx.route('**/api/chat',route=>{
      requests.push(route.request().postDataJSON());
      return route.fulfill({contentType:'application/x-ndjson',
        body:'{"delta":"Yes, "}\n{"delta":"even below zero."}\n{"done":true}\n'});
    });
  }});
  await login(page,account,true);
  await page.click('#add');
  await page.fill('#url',pageUrl);
  await page.click('#url-form summary');
  await page.fill('#url-form textarea','0:00 Lichen and moss\n0:43 Lichen survives freezing weather');
  await page.click('#url-form [type=submit]');
  await page.waitForSelector('#videos article');
  assert.equal(requests.length,0);
  const retry=async()=>{
    if (!await page.locator('#videos .retry').isVisible()) await page.click('#videos .more-tools');
    await page.locator('#videos .retry').click();
  };
  await retry();
  await current(page).getByLabel('OpenAI API key').fill(key);
  await button(current(page),'Save connections').click();
  await page.getByRole('dialog',{name:'Web connections'}).waitFor({state:'hidden'});
  await retry();
  await page.locator('#videos .summary-text').filter({hasText:'Lichen can survive freezing weather.'}).first().waitFor()
    .catch(async error=>{
      await screenshot(page,'generate-failed');
      error.message+='\nGeneration requests '+requests.length+' · '+(await page.locator('#videos').innerText()).slice(0,380);
      throw error;
    });
  assert.equal(requests.length,1);
  assert.equal(requests[0].key,key);
  assert.match(requests[0].data.content,/Lichen and moss/);
  await page.click('#videos .open-chat');
  await page.fill('.chat-form textarea','Does it survive frost?');
  await page.click('.chat-submit');
  await page.locator('.chat-log').getByText('Yes, even below zero.',{exact:false}).first().waitFor();
  assert.equal(requests.length,2);
  assert.equal(requests[1].key,key);
  await synced(page);
  await screenshot(page,'summary-generated');
  await page.reload();
  await page.click('#videos .open-chat');
  await page.locator('.chat-log').getByText('Yes, even below zero.',{exact:false}).first().waitFor();
  assert.equal(requests.length,2);
  await remove(page,account);
});

test('caption translation is optional and never overwrites the file supplied by the user',async t=>{
  const browser=await open(t),account=testAccount(),requests=[];
  const {page}=await device(t,browser,{setup:async ctx=>{
    await ctx.addInitScript(()=>{Object.defineProperty(window,'LanguageDetector',{value:undefined});});
    await ctx.route('**/api/generate',route=>{
      const {data}=route.request().postDataJSON();
      requests.push(data);
      return route.fulfill({json:data.task==='translate'?{lines:['Snow','Ice']}:{summary:'A polar expedition.'}});
    });
  }});
  await login(page,account,true);
  await menu(page,'Web connections');
  await current(page).getByLabel('OpenAI API key').fill(key);
  const translate=current(page).getByLabel('Translate captions before summarising');
  assert.equal(await translate.isChecked(),false);
  await translate.check();
  await button(current(page),'Save connections').click();
  await page.getByRole('dialog',{name:'Web connections'}).waitFor({state:'hidden'});
  await button(current(page),'Close').click();
  await current(page).waitFor({state:'hidden'});
  await page.click('#add');
  await page.fill('#url',pageUrl);
  await page.click('#url-form summary');
  await page.fill('#url-form textarea','0:00 Nieve\n0:12 Hielo');
  await page.getByLabel('Generate a summary',{exact:true}).check();
  await page.click('#url-form [type=submit]');
  await page.locator('#videos .summary-text').filter({hasText:'A polar expedition.'}).waitFor();
  assert.deepEqual(requests[0],{task:'translate',lines:['Nieve','Hielo']});
  assert.equal(requests[1].content,'Snow Ice');
  const source=await page.evaluate(async pageUrl=>{
    const send=Watchlater.browser.runtime.sendMessage;
    const {items}=await send({type:'luna-list'});
    return send({type:'luna-transcript',pageUrl,job:items[0].job});
  },pageUrl);
  assert.deepEqual(source,{content:'Nieve Hielo',cues:[[0,0],[6,12]]});
  await remove(page,account);
});

test('overlay summaries use the web key, preserve existing work and reject stale captions',async t=>{
  const browser=await open(t),account=testAccount(),requests=[];
  const {page}=await device(t,browser,{setup:ctx=>ctx.route('**/api/generate',route=>{
    requests.push(route.request().postDataJSON());
    return route.fulfill({json:{summary:'- Glaciers flow downhill.'}});
  })});
  await login(page,account,true);
  const video={id:'abcdefghijk',title:'Glaciers',generate:true};
  const overlay=(item=video,continuation)=>page.evaluate(
    ([item,continuation])=>Watchlater.saveOverlayVideo(item,continuation),[item,continuation]);
  const transcript={content:'Snow and ice',cues:[[0,4],[5,8]]};
  const beforeKey={...video,id:'abcdefghijm'};
  const start=await overlay(beforeKey);
  assert.equal(start.summary,'captions');
  assert.equal((await overlay(beforeKey,{token:start.token,transcript})).summary,'setup');
  assert.equal(requests.length,0);
  await menu(page,'Web connections');
  await current(page).getByLabel('OpenAI API key').fill(key);
  await button(current(page),'Save connections').click();
  await page.getByRole('dialog',{name:'Web connections'}).waitFor({state:'hidden'});
  await button(current(page),'Close').click();
  assert.equal((await overlay({...video,generate:false})).summary,undefined);
  const first=await overlay();
  assert.equal(first.summary,'captions');
  assert.equal((await overlay(video,{token:first.token})).summary,'no_captions');
  const {token}=await overlay();
  const other={...video,id:'abcdefghijl'};
  assert.equal((await overlay(other,{token,transcript})).error,'changed');
  assert.equal((await overlay(video,{token,transcript})).summary,'queued');
  assert.equal((await overlay(video,{token,transcript})).error,'changed');
  await page.locator('#videos .summary-text').filter({hasText:'Glaciers flow downhill.'}).waitFor();
  assert.equal((await overlay()).summary,'ready');
  const stale=await overlay(other);
  await page.evaluate(async id=>{
    const send=Watchlater.browser.runtime.sendMessage;
    const item=(await send({type:'luna-list'})).items.find(v=>v.id===id);
    await send({type:'luna-delete',pageUrl:item.videoUrl,job:item.job,savedAt:item.savedAt});
  },other.id);
  assert.equal((await overlay(other,{token:stale.token,transcript})).error,'changed');
  assert.equal(requests.length,1);
  assert.equal(requests[0].key,key);
  assert.equal(requests[0].data.content,transcript.content);
  assert.deepEqual(requests[0].data.cues,transcript.cues);
  assert.equal((await overlay(beforeKey)).summary,'queued');
  await page.locator('#videos .summary-text').filter({hasText:'Glaciers flow downhill.'}).nth(1).waitFor();
  assert.equal(requests.length,2);
  assert.deepEqual(requests[1].data.cues,transcript.cues);
  await synced(page);
  await remove(page,account);
});
