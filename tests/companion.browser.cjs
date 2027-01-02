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
