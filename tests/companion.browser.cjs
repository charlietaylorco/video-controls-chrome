const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {install}=require('./backup-fixture.cjs');
const host='https://watchlater-library.charlie-36f.workers.dev';
const id='abcdefghijk',url='https://www.youtube.com/watch?v='+id;

test('watching on the web keeps extension speed controls without opening a second library on hover',async t=>{
  const {context,page}=await install(t,'');
  const player=host.replace('watchlater-library.','watchlater-player.');
  const embed='https://www.youtube.com/embed/'+id;
  const frame=src=>'<iframe width="790" height="460" src="'+src+'"></iframe>';
  const html=body=>({contentType:'text/html',body:'<!doctype html><html><body style="margin:0">'+body+'</body></html>'});
  await context.route(host+'/summaries.html',r=>r.fulfill(html(frame(player+'/'))));
  await context.route(player+'/',r=>r.fulfill(html(frame(embed))));
  await context.route(embed,r=>r.fulfill(html('<div id="movie_player"><video width="720" height="410"></video></div>')));
  await page.goto(host+'/summaries.html');
  const movie=page.frameLocator('iframe').frameLocator('iframe');
  await movie.locator('video').hover();
  const overlay=movie.locator('#minimal-video-speed-root .panel[data-visible=true]');
  await overlay.waitFor();
  assert.ok(await overlay.locator('[data-rate="2"]').isVisible());
  for (const name of ['luna','reader','raindrop']) {
    const button=overlay.locator('[data-action='+name+']');
    assert.equal(await button.count(),1);
    assert.ok(await button.isHidden(),name+' must use the signed-in library');
  }
});

test('web automatic PiP follows a tab switch through the isolated player into YouTube',async t=>{
  const {context,page,worker}=await install(t,'');
  const player=host.replace('watchlater-library.','watchlater-player.');
  const html=body=>({contentType:'text/html',body});
  await context.route(host+'/summaries.html',r=>r.fulfill(html(`
    <iframe width="800" height="450" allow="picture-in-picture" src="${player}/?video=${id}"></iframe>
    <script>
      document.addEventListener('watchlater-focus',({detail})=>{
        frames[0].postMessage({type:'summary-pip',action:detail==='back'?'return':'leave'},'${player}');
      });
    </script>`)));
  await context.route(player+'/**',route=>{
    const name=new URL(route.request().url()).pathname.slice(1)||'index.html';
    if (!['index.html','watch-session.js','player.js'].includes(name)) return route.abort();
    return route.fulfill({path:path.join(__dirname,'..',name==='watch-session.js'?'':'apps/player',name)});
  });
  await context.route('https://www.youtube.com/iframe_api',r=>r.fulfill({contentType:'text/javascript',body:`
    window.YT={Player:class {
      constructor(id){
        this.frame=document.createElement('iframe');
        this.frame.allow='picture-in-picture';
        this.frame.src='https://www.youtube.com/embed/${id}';
        document.getElementById(id).replaceWith(this.frame);
      }
      getIframe(){return this.frame}
    }};
    window.onYouTubeIframeAPIReady();`}));
  await context.route('https://www.youtube.com/embed/**',r=>r.fulfill(html(`
    <video width="760" height="410" muted playsinline></video>
    <script>
      const video=document.querySelector('video'),canvas=document.createElement('canvas');
      setInterval(()=>canvas.getContext('2d').fillRect(0,0,100,100),100);
      video.srcObject=canvas.captureStream(10);
      video.onclick=()=>video.play();
      video.onplaying=()=>video.dataset.playing='true';
      video.onenterpictureinpicture=()=>video.dataset.pip='true';
    </script>`)));
  await page.goto(host+'/summaries.html');
  await page.bringToFront();
  const embed=page.frameLocator('iframe').frameLocator('iframe');
  await embed.locator('video').click();
  await embed.locator('video[data-playing]').waitFor();
  await worker.evaluate(()=>chrome.tabs.create({url:'about:blank',active:true}));
  const video=embed.locator('video[data-pip]');
  await video.waitFor({state:'attached'});
  assert.ok(await video.evaluate(v=>document.pictureInPictureElement===v && !v.paused));
  await page.bringToFront();
  await video.evaluate(async v=>{
    await document.exitPictureInPicture();
    delete v.dataset.pip;
    await v.play();
  });
  // The original play gesture has expired. Only the library has a new
  // gesture, and postMessage alone cannot transfer it into YouTube.
  await page.waitForTimeout(5500);
  await page.mouse.click(900,500);
  await worker.evaluate(()=>chrome.tabs.create({url:'about:blank',active:true}));
  await video.waitFor({state:'attached',timeout:4000});
  assert.ok(await video.evaluate(v=>document.pictureInPictureElement===v && !v.paused));
});

// Only fixture HTML is loaded. The content script, extension service worker,
// temporary tab and hosted editor are the actual production implementations.
const form='<!doctype html><html><meta charset="utf-8"><body><dialog open id="new-video"><form id="url-form">'+
  '<h2 id="add-title"></h2><input id="url" value="'+url+'"><p></p><p id="invalid"></p>'+
  '<button type="submit">Save</button></form></dialog><script src="/luna-points.js"></script>'+
  '<script type="module">import {installVideos} from "/videos.mjs";'+
  'installVideos({actions:{connections(){}}}).setup();</script></body></html>';
const youtube='<!doctype html><html><meta charset="utf-8"><body><ytd-watch-flexy video-id="'+id+'">'+
  '<ytd-watch-metadata><h1>Private page title</h1></ytd-watch-metadata>'+
  '<ytd-transcript-segment-renderer><span class="segment-timestamp">0:04</span><span class="segment-text">Winter 🎿</span></ytd-transcript-segment-renderer>'+
  '<ytd-transcript-segment-renderer><span class="segment-timestamp">1:08</span><span class="segment-text">Fresh snow</span></ytd-transcript-segment-renderer>'+
  '</ytd-watch-flexy></body></html>';
test('an explicit click can preview captions from Chrome in the hosted editor without saving, credentials or generation',async t=>{
  const {context,page,worker}=await install(t,'');
  let opened=0;
  await context.route(host+'/**',route=>{
    const file=new URL(route.request().url()).pathname.slice(1);
    if (file==='summaries.html') return route.fulfill({contentType:'text/html',body:form});
    if (!['luna-points.js','api.mjs','crypto.mjs','records.mjs','videos.mjs','transcripts.mjs','ui.mjs'].includes(file))
      return route.abort();
    return route.fulfill({contentType:'text/javascript',path:path.join(__dirname,'..',file.endsWith('.mjs')?'apps/web':'',file)});
  });
  await context.route('https://www.youtube.com/watch**',route=>{
    opened++;
    return route.fulfill({contentType:'text/html',body:youtube});
  });
  await page.goto(host+'/summaries.html');
  await page.bringToFront();
  await page.waitForSelector('html[data-watchlater-captions="1"]');
  await page.locator('#url-form summary').click();
  const button=page.getByRole('button',{name:'Read captions with extension'}),editor=page.locator('#url-form textarea');
  const dialogs=[];
  let accept=false;
  page.on('dialog',async dialog=>{
    dialogs.push(dialog.message());
    await (accept?dialog.accept():dialog.dismiss());
  });
  await button.evaluate(el=>{
    el.dataset.videoId='abcdefghijk';
    el.dataset.captionRequest=crypto.randomUUID();
    el.click();
  });
  assert.deepEqual(dialogs,[]);
  await button.click();
  await page.getByText('Cancelled. No changes made.').waitFor();
  assert.equal(opened,0);
  assert.equal(dialogs.length,1);
  assert.ok(dialogs[0].includes(url));
  accept=true;
  await button.click();
  await page.fill('#url','https://youtu.be/12345678901');
  await page.getByText('The link or transcript changed.',{exact:false}).waitFor();
  assert.equal(await editor.inputValue(),'');
  await page.fill('#url',url);
  await button.click();
  await page.getByText('Captions ready to review.',{exact:false}).waitFor();
  assert.equal(await editor.inputValue(),'0:04 Winter 🎿\n1:08 Fresh snow');
  assert.equal(opened,2);
  assert.equal(dialogs.length,3);
  assert.deepEqual(await worker.evaluate(async()=>({
    videos:(await MVSLuna.storage(indexedDB)()).length,
    tabs:(await chrome.tabs.query({url:'https://www.youtube.com/watch*'})).length
  })),{videos:0,tabs:0});
});

test('caption retry needs one trusted click for the matching video and confirmation',async t=>{
  const {context,page}=await install(t,'');
  await context.route(host+'/summaries.html',route=>route.fulfill({contentType:'text/html',
    body:'<button data-caption-retry="'+id+'">Generate summary</button>'}));
  await context.route('https://www.youtube.com/watch**',route=>route.fulfill({contentType:'text/html',body:youtube}));
  await page.goto(host+'/summaries.html');
  await page.bringToFront();
  const request=video=>page.evaluate(id=>new Promise(resolve=>{
    const detail=JSON.stringify({id,request:crypto.randomUUID()});
    const receive=e=>resolve(JSON.parse(e.detail).result);
    document.addEventListener('watchlater-retry-result',receive,{once:true});
    if(document.dispatchEvent(new CustomEvent('watchlater-retry-captions',{detail,cancelable:true}))) {
      document.removeEventListener('watchlater-retry-result',receive);
      resolve(null);
    }
  }),video);
  await page.locator('button[data-caption-retry]').evaluate(b=>b.click());
  assert.equal(await request(id),null);
  await page.click('button[data-caption-retry]');
  assert.equal(await request('12345678901'),null);
  page.once('dialog',d=>d.dismiss());
  assert.equal((await request(id)).error,'cancelled');
  assert.equal(await request(id),null);
  await page.click('button[data-caption-retry]');
  page.once('dialog',d=>d.accept());
  const result=await request(id);
  assert.equal(result.id,id);
  assert.deepEqual(result.cues.map(pair=>pair[1]),[4,68]);
  assert.equal(await request(id),null);
});

test('overlay destination defaults to local, switches live, and reports partial saves',async t=>{
  const {context,page,worker}=await install(t,'');
  await page.goto(new URL('options.html#overlay',worker.url()).href);
  const destination=page.getByLabel('Save videos to',{exact:true});
  await destination.waitFor();
  assert.equal(await destination.inputValue(),'local');
  let opened=0,loggedIn=true;
  await context.route(host+'/**',route=>{
    if (route.request().url()!==host+'/summaries.html') return route.abort();
    opened++;
    if (!loggedIn) return route.fulfill({contentType:'text/html',body:
      '<script>location.replace("/?next=%2Fsummaries.html")</script>'});
    return route.fulfill({contentType:'text/html',body:`<!doctype html><body data-loading>
      <script>
        window.receipts=[];
        window.Watchlater={browser:{runtime:{sendMessage(msg){
          receipts.push(msg);
          return {ok:true,exists:receipts.length>1};
        }}}};
        setTimeout(()=>document.body.removeAttribute('data-loading'),150);
      </script>`});
  });
  await context.route(host+'/?next=*',route=>route.fulfill({contentType:'text/html',body:'Sign in'}));
  await context.route('https://www.youtube.com/watch**',route=>{
    const key=new URL(route.request().url()).searchParams.get('v');
    return route.fulfill({contentType:'text/html',body:`<!doctype html><meta property="og:title" content="Glaciers">
      <div id="channel-name"><a>Mountains</a></div>
      <ytd-watch-flexy video-id="${key}">
      <ytd-transcript-segment-renderer><span class="segment-timestamp">0:04</span><span class="segment-text">Fresh snow</span></ytd-transcript-segment-renderer>
      <div id="movie_player">
      <video class="html5-main-video" width="640" height="360" muted></video></div></ytd-watch-flexy>`});
  });
  const watch=await context.newPage();
  const button=watch.locator('#minimal-video-speed-root [data-action=luna]');
  const row=key=>worker.evaluate(key=>MVSLuna.storage(indexedDB)(key),key);
  async function click(key,expected,modifiers=['Meta']) {
    if (!watch.url().endsWith(key)) await watch.goto('https://www.youtube.com/watch?v='+key);
    await watch.bringToFront();
    await watch.locator('video').hover();
    await button.click({modifiers});
    const result=watch.locator('.feedback[data-visible=true]:not([data-kind=pending]) .feedback-text');
    await result.waitFor({timeout:20000});
    assert.equal(await result.textContent(),expected);
  }
  await click('localOnly01','Saved without summary');
  assert.equal((await row('localOnly01')).status,'saved');
  assert.equal(opened,0);
  await destination.selectOption('web');
  await watch.getByLabel('Summarise in Watchlater web app').waitFor({state:'attached'});
  assert.equal(await button.getAttribute('data-luna-saved'),'false');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#overlay-destination')?.value==='web');
  // Attach the offline router before Chromium navigates a worker-created tab.
  await worker.evaluate(()=>{
    const create=chrome.tabs.create.bind(chrome.tabs);
    chrome.tabs.create=async options=>{
      if (options.url.startsWith('about:blank')) return create(options);
      const tab=await create({...options,url:'about:blank'});
      await new Promise(resolve=>setTimeout(resolve,300));
      return chrome.tabs.update(tab.id,{url:options.url});
    };
  });
  await click(id,'Saved on web. Reload Watchlater and retry.',[]);
  assert.ok(!await row(id));
  const library=context.pages().find(p=>p.url()===host+'/summaries.html');
  const [sent]=await library.evaluate(()=>receipts);
  assert.equal(sent.type,'luna-add');
  assert.equal(sent.saveOnly,true);
  assert.equal(sent.pageUrl,url);
  assert.equal(sent.title,'Glaciers');
  assert.equal(sent.author,'Mountains');
  assert.ok(Object.keys(sent).every(k=>['type','saveOnly','pageUrl','title','author','durationSeconds'].includes(k)));
  await click(id,'Already in web app');
  await destination.selectOption('both');
  await click(id,'Saved locally and on web');
  assert.equal((await row(id)).status,'saved');
  assert.equal(await library.evaluate(()=>receipts.length),3);
  assert.equal(opened,1);
  await destination.selectOption('web');
  await library.evaluate(()=>{
    window.Watchlater.saveOverlayVideo=async(video,continuation)=>{
      receipts.push({video,continuation});
      // A busy signed-in tab can commit after the old four-second deadline.
      if (video.id==='bothRead001' && !continuation) await new Promise(resolve=>setTimeout(resolve,4300));
      return continuation ? {ok:true,summary:'queued'} : {ok:true,summary:'captions',token:crypto.randomUUID()};
    };
  });
  await click('caption0012','Web summary queued',[]);
  const [start,finish]=await library.evaluate(()=>receipts.slice(3));
  assert.equal(start.video.generate,true);
  assert.equal(finish.video.id,'caption0012');
  assert.deepEqual(finish.continuation.transcript,{id:'caption0012',content:'Fresh snow',cues:[[0,4]]});
  assert.ok(!await row('caption0012'));
  await destination.selectOption('both');
  await worker.evaluate(()=>{
    chrome.runtime.sendNativeMessage=async (_,data)=>data.task==='translate' ?
      {lines:data.lines} : {summary:'Independent local summary',topic:'science'};
  });
  let reads=0;
  const prompts=[];
  for (const p of [watch,library]) p.on('dialog',async d=>{prompts.push(d.message());await d.dismiss();});
  await context.route('https://www.youtube.com/watch?v=bothRead001*',route=>{
    if (route.request().frame().page()===watch) return route.fallback();
    // A second read can fail even though YouTube supplied a full transcript
    // on the first request. Only the single fresh read belongs to this click.
    if (++reads===1) return route.fallback();
    return route.abort();
  });
  await click('bothRead001','Saved locally. Web summary queued',[]);
  const pair=await library.evaluate(()=>receipts.slice(-2));
  assert.equal(pair[0].video.id,'bothRead001');
  assert.deepEqual(pair[1].continuation.transcript,{id:'bothRead001',content:'Fresh snow',cues:[[0,4]]});
  assert.equal(reads,1);
  assert.deepEqual(prompts,[]);
  await worker.evaluate(async()=>{
    const db=MVSLuna.storage(indexedDB);
    for (let n=0;n<100;n++) {
      if ((await db('bothRead001'))?.status==='ready') return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
  });
  assert.equal((await row('bothRead001')).summary,'Independent local summary');
  await library.close();
  loggedIn=false;
  await click('bothFail001','Saved locally. Sign in, then retry.');
  assert.equal((await row('bothFail001')).status,'saved');
  await destination.selectOption('web');
  await click('webFail0001','Sign in, then retry.');
  assert.ok(!await row('webFail0001'));
  assert.equal(opened,2);
});

test('one confirmed batch reads only the selected shared videos without generating a summary',async t=>{
  const {page,context}=await install(t,'');
  const other='12345678901', opened=[];
  await context.route(host+'/**',route=>{
    const file=new URL(route.request().url()).pathname.slice(1);
    if (file==='summaries.html') return route.fulfill({contentType:'text/html',body:`
      <header class="page-header"></header>
      <script type="module">
        import {offerCaptions} from '/shares.mjs';
        import {installVideos} from '/videos.mjs';
        window.Watchlater={browser:{runtime:{onMessage:{addListener(){}}}}};
        window.saved=[];
        const db={
          library:async()=>({lists:[{id:'private',hidden:true}],items:[
            {id:'abcdefghijk',job:'first',needsCaptions:true},
            {id:'12345678901',job:'second',needsCaptions:true},
            {id:'xxxxxxxxxxx',needsCaptions:true,lists:['private']}
          ]}),
          chat:async(id,job,{transcript,onlyIfMissing})=>{saved.push({id,job,transcript,onlyIfMissing});return {};}
        };
        const app={db,emit(){},toast(){}};
        offerCaptions({...app,videos:installVideos(app)});
      </script>`});
    if (!['shares.mjs','api.mjs','crypto.mjs','records.mjs','videos.mjs','transcripts.mjs','ui.mjs'].includes(file))
      return route.abort();
    return route.fulfill({contentType:'text/javascript',path:path.join(__dirname,'../apps/web',file)});
  });
  await context.route('https://www.youtube.com/watch**',r=>{
    const video=new URL(r.request().url()).searchParams.get('v');
    opened.push(video);
    return r.fulfill({contentType:'text/html',body:youtube.replaceAll(id,video)});
  });
  await page.goto(host+'/summaries.html');
  await page.bringToFront();
  const button=page.getByText('Read captions',{exact:true});
  let prompts=0;
  page.on('dialog',async dialog=>{
    assert.ok(dialog.message().includes(id) && dialog.message().includes(other));
    assert.ok(!dialog.message().includes('xxxxxxxxxxx'));
    if (++prompts===1) await dialog.dismiss(); else await dialog.accept();
  });
  await button.evaluate(node=>node.click());
  assert.equal(prompts,0);
  await button.click();
  assert.deepEqual(opened,[]);
  await button.click();
  await page.waitForFunction(()=>saved.length===2);
  assert.deepEqual(opened,[id,other]);
  assert.equal(prompts,2);
  const saved=await page.evaluate(()=>window.saved);
  assert.deepEqual(saved.map(r=>[r.id,r.job,r.onlyIfMissing]),[[id,'first',true],[other,'second',true]]);
  assert.match(saved[0].transcript.content,/Winter/);
});

test('phone shares read captions automatically on open and after sync, once per save',async t=>{
  const {page,context}=await install(t,'');
  const opened=[],prompts=[];
  page.on('dialog',async d=>{prompts.push(d.message());await d.dismiss();});
  await context.route(host+'/**',route=>{
    const file=new URL(route.request().url()).pathname.slice(1);
    if (file==='summaries.html') return route.fulfill({contentType:'text/html',body:`
      <header class="page-header"></header><div class="wl-sync" data-phase="synced"></div>
      <script type="module">
        import {offerCaptions} from '/shares.mjs';
        import {installVideos} from '/videos.mjs';
        const account={id:'a'.repeat(32)},listeners=[];
        window.Watchlater={browser:{runtime:{onMessage:{addListener(f){listeners.push(f)}}}}};
        window.saved=[];
        window.change=()=>listeners.forEach(f=>f({type:'luna-changed'}));
        const lists=[{id:'private',hidden:true}];
        const items=[
          {id:'abcdefghijk',job:'first',needsCaptions:true},
          {id:'xxxxxxxxxxx',job:'hidden',needsCaptions:true,lists:['private']},
          {id:'yyyyyyyyyyy',job:'archived',needsCaptions:true,archived:true},
          {id:'zzzzzzzzzzz',job:'ordinary'},
          {id:'11111111111',job:'existing',needsCaptions:true}
        ];
        const data=await new Promise(resolve=>{
          const req=indexedDB.open('watchlater-library-'+account.id);
          req.onupgradeneeded=()=>{
            req.result.createObjectStore('videos',{keyPath:'id'});
            req.result.createObjectStore('library');
          };
          req.onsuccess=()=>resolve(req.result);
        });
        const tx=data.transaction(['videos','library'],'readwrite');
        for(const row of items) tx.objectStore('videos').put(row);
        tx.objectStore('library').put(lists,'lists');
        tx.objectStore('library').put({content:'Manual'},'transcript:11111111111');
        window.addShare=()=>{
          const next={id:'12345678901',job:'second',needsCaptions:true};
          items.push(next);
          data.transaction('videos','readwrite').objectStore('videos').put(next);
          change();
        };
        const db={library:async()=>({lists,items}),
          chat:async(id,job,{transcript,onlyIfMissing})=>{
            saved.push({id,job,transcript,onlyIfMissing});
            items.find(r=>r.id===id).needsCaptions=false;
            return {};
          }};
        const app={db,account,sync:{},state:{phase:'synced'},emit(){},toast(){}};
        offerCaptions({...app,videos:installVideos(app)});
      </script>`});
    if (!['shares.mjs','api.mjs','crypto.mjs','records.mjs','videos.mjs','transcripts.mjs','ui.mjs'].includes(file))
      return route.abort();
    return route.fulfill({contentType:'text/javascript',path:path.join(__dirname,'../apps/web',file)});
  });
  await context.route('https://www.youtube.com/watch**',r=>{
    const video=new URL(r.request().url()).searchParams.get('v');
    opened.push(video);
    return r.fulfill({contentType:'text/html',body:youtube.replaceAll(id,video)});
  });
  await page.bringToFront();
  await page.goto(host+'/summaries.html');
  await page.waitForFunction(()=>window.saved?.length===1);
  await page.evaluate(()=>{addShare();change();change();});
  await page.waitForFunction(()=>saved.length===2);
  const saved=await page.evaluate(()=>window.saved);
  assert.deepEqual(prompts,[]);
  assert.deepEqual(opened,[id,'12345678901']);
  assert.deepEqual(saved.map(r=>[r.id,r.job,r.onlyIfMissing]),[[id,'first',true],['12345678901','second',true]]);
  assert.match(saved[0].transcript.content,/Winter/);
});
