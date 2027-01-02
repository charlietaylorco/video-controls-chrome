const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {open,screenshot}=require('./client.cjs');

const bundle=process.env.WATCHLATER_SAFARI_BUNDLE;
const source=path.resolve(__dirname,'../ios/Safari/Resources');
const shared=['playback-core.js','reader-core.js','youtube-focus.js'];
const asset=file=>path.join(bundle||(shared.includes(file)||file.endsWith('.png')?
  path.resolve(__dirname,'../..',file.endsWith('.png')?'icons':''):source),file);
const read=file=>fs.readFileSync(asset(file),'utf8');
const manifest=JSON.parse(read('manifest.json'));

async function surface(t,html,href='https://demo.example/') {
  const browser=await open(t);
  const context=await browser.newContext({viewport:{width:390,height:730},hasTouch:true,isMobile:true});
  context.setDefaultTimeout(8000);
  const page=await context.newPage(),errors=[],requests=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    const data={overlayIdleHideDelay:0};
    const listeners=[];
    const local={
      get:async(keys,callback)=>{
        const obj=keys?Object.fromEntries(keys.filter(key=>Object.hasOwn(data,key)).map(key=>[key,data[key]])):{...data};
        callback?.(obj);
        return obj;
      },
      set:async(values,callback)=>{
        const changes={};
        for(const [key,newValue] of Object.entries(values)) {
          changes[key]={newValue,oldValue:data[key]};
          data[key]=newValue;
        }
        listeners.forEach(fn=>fn(changes,'local'));
        callback?.();
      }
    };
    window.tab={id:2,url:'https://m.youtube.com/watch?v=M7lc1UVf-VE&si=private',title:'Exploring ice & water'};
    window.calls=[];
    window.browser={
      runtime:{id:'watchlater-test',sendNativeMessage:async(host,values)=>{
        if (host!=='co.charlietaylor.watchlater') throw Error('Wrong native host');
        window.calls.push(values);
        if (values.action==='destination') return {id:'test-account',name:'library'};
        if (values.action==='save') return {saved:values.video};
        if (values.action==='preferences') return {preferences:JSON.stringify({adjustmentStep:.5,hoverPreviewEnabled:false,
          ytListsHideFeedVideos:true,ytListsFeedRevealDailyLimit:5,ytListsFeedRevealDayEndMinutes:180,readerToken:'excluded'})};
      },onMessage:{addListener:fn=>{window.handler=fn;}},sendMessage:async message=>calls.push(message)},
      tabs:{query:async()=>[tab],sendMessage:async(id,{rate,step})=>({speed:rate||(1+(step||0)*.1)})},
      storage:{local,sync:local,onChanged:{addListener:fn=>listeners.push(fn)}}
    };
    // The Focus script uses Safari's Chrome compatibility namespace.
    const chrome=window.chrome||{};
    chrome.storage=browser.storage;
    chrome.runtime=browser.runtime;
    if (!window.chrome) window.chrome=chrome;
  });
  await page.route('**/*',route=>{
    const u=new URL(route.request().url());
    if (u.href===href) return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
    const name=u.pathname.slice(1);
    if (u.origin===new URL(href).origin && ['popup.js','popup.css','watchlater-48.png',...shared].includes(name))
      return route.fulfill({path:asset(name)});
    requests.push(u.hostname);
    return route.abort();
  });
  t.after(()=>{assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);});
  await page.goto(href);
  return page;
}
test('Safari popup saves a canonical link only after a tap, rejects a changed tab and copies only relevant app settings',async t=>{
  const page=await surface(t,read(manifest.action.default_popup));
  await page.getByText('Save to @library',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>calls),[{action:'destination'}]);
  await page.locator('[data-rate="2"]').tap();
  await page.getByText('Current speed 2×').waitFor();
  await page.locator('#copy').tap();
  await page.getByText(/Copied playback/).waitFor();
  const data=await page.evaluate(()=>browser.storage.local.get(null));
  assert.equal(data.readerToken,undefined);
  assert.equal(data.adjustmentStep,.5);
  assert.equal(data.ytListsHideFeedVideos,true);
  assert.equal(data.hoverPreviewEnabled,false);
  assert.equal(await page.locator('#reset').inputValue(),'03:00');
  await screenshot(page,'safari-popup');
  await page.evaluate(()=>{tab.url='https://youtube.com.invalid/watch?v=M7lc1UVf-VE';});
  await page.locator('#save').tap();
  await page.getByText(/video changed/i).waitFor();
  assert.equal(await page.evaluate(()=>calls.length),2);
  await page.evaluate(()=>{tab.url='https://youtu.be/M7lc1UVf-VE?feature=share&si=private';});
  await page.locator('#save').tap();
  await page.getByText('Queued for @library').waitFor();
  assert.deepEqual(await page.evaluate(()=>calls.at(-1)),{action:'save',account:'test-account',video:'M7lc1UVf-VE'});
  assert.equal(await page.locator('#save').isDisabled(),true);
});
const viewport='<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">';
test('Safari previews only loaded transcript lines on the selected YouTube video',async t=>{
  const line=(time,text,attrs='')=>'<ytm-transcript-segment-renderer '+attrs+'>'+
    '<span class="segment-timestamp">'+time+'</span><span class="segment-text">'+text+'</span>'+
    '</ytm-transcript-segment-renderer>';
  const page=await surface(t,viewport+line('0:04','Fresh snow 🧊')+line('0:07','Hidden','hidden')+
    line('0:08','Old video','video-id="abcdefghijk"')+line('1:09','Water &amp; ice'),
    'https://m.youtube.com/watch?v=M7lc1UVf-VE&si=private');
  const scripts=manifest.content_scripts.find(s=>s.js.includes('transcript.js')).js;
  for (const file of scripts) if (file!=='youtube-focus.js') await page.addScriptTag({content:read(file)});
  const video='M7lc1UVf-VE';
  const readPage=(video,sender='watchlater-test')=>page.evaluate(([video,id])=>{
    let reply;
    handler({type:'watchlater-transcript',video},{id},value=>{reply=value;});
    return reply;
  },[video,sender]);
  assert.equal(await readPage(video,'foreign'),undefined);
  assert.deepEqual(await readPage('abcdefghijk'),{error:'changed'});
  const result=await readPage(video);
  assert.deepEqual(result,{id:video,count:2,text:'0:04 Fresh snow 🧊\n1:09 Water & ice'});
  const {parseTranscript}=await import('../web/transcripts.mjs');
  assert.deepEqual(parseTranscript(result.text).cues,[[0,4],['Fresh snow 🧊 '.length,69]]);
  await page.evaluate(()=>history.replaceState({},'', '/watch?v=abcdefghijk'));
  assert.deepEqual(await readPage(video),{error:'changed'});
  assert.deepEqual(await page.evaluate(()=>calls),[]);
});
test('Safari preview and copy require separate taps and leave the native inbox untouched',async t=>{
  const page=await surface(t,read(manifest.action.default_popup));
  await page.getByText('Save to @library',{exact:true}).waitFor();
  await page.evaluate(()=>{
    window.messages=[];
    browser.tabs.sendMessage=async(id,request,options)=>{
      messages.push({id,request,options});
      return {id:request.video,text:'0:04 Snow\n1:09 Water',count:2};
    };
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
  });
  assert.deepEqual(await page.evaluate(()=>messages),[]);
  await page.locator('#transcript summary').tap();
  await page.locator('#preview').waitFor();
  assert.deepEqual(await page.evaluate(()=>messages),[{id:2,request:{type:'watchlater-transcript',video:'M7lc1UVf-VE'},options:{frameId:0}}]);
  assert.equal(await page.evaluate(()=>window.copied),undefined);
  await screenshot(page,'safari-transcript');
  await page.locator('#copy-text').tap();
  await page.getByText(/Copied. Paste/).waitFor();
  assert.equal(await page.evaluate(()=>window.copied),'0:04 Snow\n1:09 Water');
  await page.locator('#transcript summary').tap();
  await page.waitForFunction(()=>!document.querySelector('#preview').value);
  await page.evaluate(()=>{tab.url='https://m.youtube.com/watch?v=abcdefghijk';});
  await page.locator('#transcript summary').tap();
  await page.getByText(/video changed/i).waitFor();
  assert.equal(await page.evaluate(()=>messages.length),1);
  assert.deepEqual(await page.evaluate(()=>calls),[{action:'destination'}]);
});
test('Safari controls adjust the selected video, respect step settings and leave text editing alone',async t=>{
  const page=await surface(t,viewport+'<style>video {width:350px;height:200px;background:#20344b;margin:20px 10px}</style>'+
    '<video></video><video></video><input>');
  for(const file of manifest.content_scripts.find(s=>s.all_frames).js) await page.addScriptTag({content:read(file)});
  const host=page.locator('html > div');
  await host.waitFor();
  const bounds=await host.boundingBox();
  assert.ok(bounds.x>=16 && bounds.y>=20 && bounds.y<100,JSON.stringify(bounds));
  await host.tap();
  const open=await host.boundingBox();
  assert.ok(open.width>200 && open.x+open.width<=390,JSON.stringify(open));
  await screenshot(page,'safari-controls');
  const rates=()=>page.evaluate(()=>[...document.querySelectorAll('video')].map(v=>v.playbackRate));
  await page.touchscreen.tap(open.x+168,open.y+26);
  assert.deepEqual(await rates(),[2,1]);
  await page.locator('video').last().tap();
  await page.evaluate(()=>browser.storage.local.set({adjustmentStep:.5}));
  const reply=await page.evaluate(()=>new Promise(resolve=>handler({type:'watchlater-speed',step:1},{id:browser.runtime.id},resolve)));
  assert.equal(reply.speed,1.5);
  assert.deepEqual(await rates(),[2,1.5]);
  await page.keyboard.press('Shift+Period');
  assert.deepEqual(await rates(),[2,1.75]);
  await page.locator('input').focus();
  await page.keyboard.press('Shift+Period');
  assert.deepEqual(await rates(),[2,1.75]);
  await page.evaluate(()=>browser.storage.local.set({showSafariControls:false}));
  await host.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>calls),[]);
});
test('the Safari version of YouTube Focus hides the mobile feed and responds to settings changes',async t=>{
  const page=await surface(t,viewport+'<ytm-browse><ytm-section-list-renderer>Suggestions</ytm-section-list-renderer></ytm-browse>',
    'https://m.youtube.com/');
  await page.addScriptTag({content:read('youtube-focus.js')});
  await page.evaluate(()=>browser.storage.local.set({ytListsHideFeedVideos:true}));
  await page.locator('#mvs-feed-focus').waitFor();
  assert.equal(await page.getByText('Suggestions').isVisible(),false);
  await page.evaluate(()=>browser.storage.local.set({ytListsHideFeedVideos:false}));
  await page.getByText('Suggestions').waitFor();
  assert.equal(await page.locator('#mvs-feed-focus').isVisible(),false);
});
