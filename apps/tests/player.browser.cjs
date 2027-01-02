const {test}=require('node:test');
const assert=require('node:assert/strict');
const {open,device,login,testAccount,synced,remove,button,screenshot,playerOrigin}=require('./client.cjs');

// Only the third-party API is substituted. Both Watchlater origins, the
// iframe, browser isolation, keyboard handling, history and sync are real.
const youtube=String.raw`
window.YT={Player:class {
  constructor(id,options){
    this.options=options;
    this.position=options.playerVars.start;
    this.speed=1;
    this.state=5;
    globalThis.testPlayer=this;
    queueMicrotask(()=>options.events.onReady());
  }
  getPlayerState(){return this.state}
  getCurrentTime(){return this.position}
  getDuration(){return 100}
  getPlaybackRate(){return this.speed}
  getAvailablePlaybackRates(){return [.5,.75,1,1.25,1.5,2]}
  setPlaybackRate(value){this.speed=value;this.options.events.onPlaybackRateChange({data:value})}
  seekTo(t){this.position=t}
  change(next){this.state=next;this.options.events.onStateChange({data:next})}
  pauseVideo(){this.change(2)}
  playVideo(){this.change(1)}
  isMuted(){return !!this.muted}
  mute(){this.muted=true}
  unMute(){this.muted=false}
}};
window.onYouTubeIframeAPIReady();
`;


async function row(page) {
  return page.evaluate(async()=>{
    const runtime=Watchlater.browser.runtime;
    const {items}=await runtime.sendMessage({type:'luna-list'});
    return items[0];
  });
}
async function until(page,predicate) {
  const deadline=Date.now()+5000;
  for (;;) {
    const current=await row(page);
    if (predicate(current)) return current;
    if (Date.now()>deadline) assert.fail('Unexpected playback state '+JSON.stringify(current));
    await page.waitForTimeout(50);
  }
}
test('web PiP settings distinguish tabs, windows and brief focus changes',async t=>{
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser,{setup:async context=>{
    await context.route(playerOrigin+'/**',route=>route.continue());
    await context.route('https://www.youtube.com/iframe_api',route=>route.fulfill({contentType:'text/javascript',body:youtube}));
  }});
  await login(page,account,true);
  await page.click('#add');
  await page.fill('#url','https://www.youtube.com/watch?v=abcdefghijk');
  await page.click('#url-form [type=submit]');
  await page.click('#videos .thumbnail-link');
  const embed=page.frame({url:url=>url.origin===playerOrigin})||await page.waitForEvent('framenavigated',{predicate:f=>f.url().startsWith(playerOrigin)});
  await embed.waitForFunction(()=>globalThis.testPlayer);
  await embed.evaluate(()=>{
    window.pipActions=[];
    window.addEventListener('message',({data})=>{
      if (data?.type==='summary-pip') pipActions.push(data.action);
    });
    testPlayer.playVideo();
  });
  await until(page,r=>r.watching);
  const focus=detail=>page.evaluate(detail=>document.dispatchEvent(new CustomEvent('watchlater-focus',{detail})),detail);
  const preferences=(tab,win)=>page.evaluate(([summariesAutoPip,summariesWindowPip])=>
    Watchlater.browser.storage.local.set({summariesAutoPip,summariesWindowPip}),[tab,win]);
  await preferences(false,true);
  await focus('back');
  await focus('tab');
  await focus('back');
  await focus('window');
  await focus('back');
  await page.waitForTimeout(450);
  const leaves=()=>embed.evaluate(()=>pipActions.filter(a=>a==='leave').length);
  assert.equal(await leaves(),0);
  await focus('window');
  await embed.waitForFunction(()=>pipActions.includes('leave'));
  await focus('back');
  await preferences(true,false);
  await focus('window');
  await page.waitForTimeout(450);
  assert.equal(await leaves(),1);
  await focus('back');
  await focus('tab');
  await embed.waitForFunction(()=>pipActions.filter(a=>a==='leave').length===2);
  await remove(page,account);
});

test('the cross-origin player reports progress, speeds, jumps, completion and real viewing history',async t=>{
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser,{setup:async context=>{
    await context.route(playerOrigin+'/**',route=>route.continue());
    await context.route('https://www.youtube.com/iframe_api',route=>route.fulfill({contentType:'text/javascript',body:youtube}));
  }});
  await login(page,account,true);
  await page.click('#add');
  await page.fill('#url','https://www.youtube.com/watch?v=abcdefghijk');
  await page.click('#url-form [type=submit]');
  await page.click('#videos .thumbnail-link');
  const embed=page.frame({url:url=>url.origin===playerOrigin})||await page.waitForEvent('framenavigated',{predicate:f=>f.url().startsWith(playerOrigin)});
  await embed.waitForFunction(()=>globalThis.testPlayer);
  assert.equal(await embed.evaluate(()=>{try{return !!parent.document;}catch{return false;}}),false);
  assert.equal(await page.evaluate(()=>typeof globalThis.YT),'undefined');
  await embed.evaluate(()=>testPlayer.playVideo());
  await until(page,r=>r.watching);
  await page.waitForTimeout(420);
  await embed.evaluate(()=>{testPlayer.position=.42;testPlayer.pauseVideo();});
  await page.keyboard.press('Space');
  await embed.waitForFunction(()=>testPlayer.state===1);
  await page.keyboard.press('Shift+Period');
  await embed.waitForFunction(()=>testPlayer.speed===1.25);
  await page.keyboard.press('4');
  await embed.waitForFunction(()=>testPlayer.position===40);
  const bar=page.locator('.wl-speeds');
  const menu=bar.getByLabel('Current playback speed');
  assert.equal(await menu.inputValue(),'1.25');
  assert.equal(await button(bar,'3×').count(),0);
  await button(bar,'Faster').click();
  await embed.waitForFunction(()=>testPlayer.speed===1.5);
  await button(bar,'Faster').click();
  await embed.waitForFunction(()=>testPlayer.speed===2);
  await page.waitForSelector('.wl-speeds [aria-label=Faster]:disabled');
  await button(bar,'Slower').click();
  await embed.waitForFunction(()=>testPlayer.speed===1.5);
  await button(bar,'1×').click();
  await embed.waitForFunction(()=>testPlayer.speed===1);
  await menu.selectOption('0.75');
  await embed.waitForFunction(()=>testPlayer.speed===.75);
  const box=await bar.boundingBox();
  const player=await page.locator('.video-media iframe').boundingBox();
  assert.ok(box.y>=player.y+player.height || box.x>=player.x+player.width);
  await screenshot(page,'playback-controls');
  const playing=await until(page,r=>r.resumeSeconds===40);
  assert.equal(playing.inProgress,true,JSON.stringify(playing));
  await embed.evaluate(()=>testPlayer.change(0));
  await until(page,r=>r.watched);
  const history=await page.evaluate(()=>Watchlater.browser.runtime.sendMessage({type:'luna-history',action:'list'}));
  assert.match(JSON.stringify(history),/abcdefghijk/);
  await synced(page);
  await remove(page,account);
});
test('a failed player preserves the last position and has an accessible fallback on a phone',async t=>{
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser,{width:390,height:844,mobile:true,setup:async context=>{
    await context.route(playerOrigin+'/**',route=>route.continue());
    await context.route('https://www.youtube.com/iframe_api',route=>route.fulfill({contentType:'text/javascript',body:youtube}));
  }});
  await login(page,account,true);
  await page.click('#add');
  await page.fill('#url','https://youtu.be/abcdefghijk');
  await page.click('#url-form [type=submit]');
  await page.click('#videos .thumbnail-link');
  await page.locator('.wl-speeds').waitFor();
  const frame=page.frame({url:url=>url.origin===playerOrigin});
  await frame.evaluate(()=>testPlayer.playVideo());
  await button(page.locator('.wl-speeds'),'2×').click();
  await frame.waitForFunction(()=>testPlayer.speed===2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await screenshot(page,'phone-playback');
  await frame.evaluate(()=>{testPlayer.position=44;testPlayer.pauseVideo();testPlayer.options.events.onError({data:101});});
  await page.locator('.wl-speeds').waitFor({state:'hidden'});
  const link=frame.getByRole('link',{name:'Open on YouTube'});
  await link.waitFor();
  assert.equal(await link.getAttribute('href'),'https://www.youtube.com/watch?v=abcdefghijk&t=44s');
  assert.match(await page.locator('.player-fallback').textContent(),/0:44/);
  await until(page,r=>r.resumeSeconds===44&&!r.watched);
  const retry=button(page,'Retry player');
  assert.equal(await retry.count(),1);
  await screenshot(page,'phone-playback-retry');
  await retry.click();
  await page.locator('.wl-speeds').waitFor();
  const reloaded=page.frame({url:url=>url.origin===playerOrigin});
  assert.notEqual(reloaded,frame);
  await reloaded.waitForFunction(()=>testPlayer.position===44&&testPlayer.speed===2);
  assert.equal(await page.locator('.player-fallback').count(),0);
  assert.equal(await retry.count(),0);
  assert.equal(await page.locator('.video-media iframe').count(),1);
  assert.equal(await page.locator('.wl-speeds').count(),1);
  await page.locator('.player-close').click();
  assert.equal(await page.locator('.wl-speeds').count(),0);
  await remove(page,account);
});

test('retry recovers from a blocked YouTube API without leaving the expanded video',async t=>{
  let loads=0;
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser,{setup:async context=>{
    await context.route(playerOrigin+'/**',route=>route.continue());
    await context.route('https://www.youtube.com/iframe_api',route=>++loads===1?route.abort():
      route.fulfill({contentType:'text/javascript',body:youtube}));
  }});
  await login(page,account,true);
  await page.click('#add');
  await page.fill('#url','https://youtu.be/abcdefghijk');
  await page.click('#url-form [type=submit]');
  await page.click('#videos .thumbnail-link');
  await page.locator('.player-fallback').waitFor();
  await page.locator('.player-heading .expand-video').click();
  const card=page.locator('.focus-video');
  await button(card,'Retry player').click();
  await card.locator('.wl-speeds').waitFor();
  assert.equal(await card.getByLabel('Current playback speed').inputValue(),'1');
  assert.equal(await page.locator('.player-fallback').count(),0);
  assert.equal(loads,2);
  await remove(page,account);
});

test('web captions follow words, pause for reading and seek by phrase without time labels',async t=>{
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser,{setup:async context=>{
    await context.route(playerOrigin+'/**',route=>route.continue());
    await context.route('https://www.youtube.com/iframe_api',route=>route.fulfill({contentType:'text/javascript',body:youtube}));
  }});
  await login(page,account,true);
  await page.evaluate(()=>Watchlater.browser.storage.local.set({summariesShowTranscript:true}));
  await page.click('#add');
  await page.fill('#url','https://youtu.be/abcdefghijk');
  await page.click('#url-form summary');
  await page.fill('#url-form textarea',[
    '0:00 We followed the path',
    '0:02 through the woods.',
    '0:20 The sun was setting',
    '0:22 beyond the horizon.',
    ...Array.from({length:30},(_,i)=>'1:'+String(i).padStart(2,'0')+' The evening light fell across the valley.')
  ].join('\n'));
  await page.click('#url-form [type=submit]');
  await page.click('#videos .thumbnail-link');
  await page.locator('.wl-speeds').waitFor();
  const frame=page.frame({url:url=>url.origin===playerOrigin});
  await frame.evaluate(()=>{testPlayer.playVideo();testPlayer.position=.75;testPlayer.pauseVideo();});
  await page.click('#videos .open-scratchpad');
  await page.click('#transcript-toggle');
  const transcript=page.locator('#transcript'),active=transcript.locator('[aria-current=time]');
  await active.waitFor();
  assert.equal(await transcript.locator('p').first().innerText(),'We followed the path through the woods.');
  assert.equal(await active.evaluate(el=>el.firstChild.data),'We followed ');
  assert.equal(await active.locator('span').innerText(),'the path');
  assert.doesNotMatch(await transcript.innerText(),/\d+:\d\d/);
  await screenshot(page,'caption-words');
  await frame.evaluate(()=>testPlayer.position=86.6);
  await page.waitForFunction(()=>document.querySelector('#transcript').scrollTop>0);
  await transcript.press('Home');
  await page.locator('#follow-playback').waitFor();
  await page.waitForFunction(()=>document.querySelector('#transcript').scrollTop===0);
  await transcript.getByText('through the woods.').click();
  await frame.waitForFunction(()=>testPlayer.position===2);
  await active.filter({hasText:'through the woods.'}).waitFor();
  assert.ok(await page.locator('#follow-playback').isHidden());
  assert.equal(await frame.evaluate(()=>testPlayer.state),2);
  await remove(page,account);
});
