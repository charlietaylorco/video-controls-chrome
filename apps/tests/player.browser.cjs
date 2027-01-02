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


async function readyPlayer(page) {
  const embed=page.frame({url:url=>url.origin===playerOrigin})||await page.waitForEvent('framenavigated',{predicate:f=>f.url().startsWith(playerOrigin)});
  await embed.waitForFunction(()=>globalThis.testPlayer);
  return embed;
}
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
  const embed=await readyPlayer(page);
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

test('closing the floating web player keeps the scroll position and restores the card',async t=>{
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser,{width:390,height:640,setup:async context=>{
    await context.route(playerOrigin+'/**',route=>route.continue());
    await context.route('https://www.youtube.com/iframe_api',route=>route.fulfill({contentType:'text/javascript',body:youtube}));
  }});
  await login(page,account,true);
  await page.evaluate(async()=>{
    for (const id of ['abcdefghijk','lmnopqrstuv','wxyz1234567']) {
      await Watchlater.browser.runtime.sendMessage({type:'luna-add',pageUrl:'https://www.youtube.com/watch?v='+id,saveOnly:true,title:'Lesson '+id});
    }
  });
  const cards=page.locator('#videos .video');
  await cards.nth(2).waitFor();
  const card=cards.first(),thumb=card.locator('.thumbnail-link');
  await thumb.click();
  const embed=await readyPlayer(page);
  await embed.evaluate(()=>{testPlayer.position=30;testPlayer.playVideo();});
  await until(page,r=>r.resumeSeconds===30);
  await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
  const bar=card.getByRole('group',{name:'Floating player'});
  await bar.waitFor();
  // The first card shrinks when its actions move back onto the thumbnail.
  // Check the visible card stays put even when the document gets shorter.
  const last=cards.last();
  const before=await last.boundingBox();
  assert.ok(before.y>=0 && before.y<640);
  assert.ok(await card.locator('.video-media').evaluate(el=>el.getBoundingClientRect().bottom<=0));
  const close=button(bar,'Close player');
  assert.equal(await close.count(),1);
  await embed.evaluate(()=>testPlayer.position=34);
  await page.waitForFunction(()=>document.querySelector('#videos .video-media progress').value===.34);
  await close.click();
  assert.equal(await card.locator('iframe').count(),0);
  assert.ok(await bar.isHidden());
  assert.ok(await thumb.isVisible());
  assert.equal((await last.boundingBox()).y,before.y);
  await until(page,r=>r.resumeSeconds===34);
  await thumb.click();
  const reopened=await readyPlayer(page);
  assert.equal(await reopened.evaluate(()=>testPlayer.position),34);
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
  const embed=await readyPlayer(page);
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
  await page.keyboard.press('Shift+Comma');
  await embed.waitForFunction(()=>testPlayer.speed===1);
  assert.equal(await page.getByRole('group',{name:'Playback speed'}).count(),0);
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
  const frame=await readyPlayer(page);
  await frame.evaluate(()=>testPlayer.playVideo());
  await frame.evaluate(()=>testPlayer.setPlaybackRate(2));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await screenshot(page,'phone-playback');
  await frame.evaluate(()=>{testPlayer.position=44;testPlayer.pauseVideo();testPlayer.options.events.onError({data:101});});
  const link=frame.getByRole('link',{name:'Open on YouTube'});
  await link.waitFor();
  assert.equal(await link.getAttribute('href'),'https://www.youtube.com/watch?v=abcdefghijk&t=44s');
  assert.match(await page.locator('.player-fallback').textContent(),/0:44/);
  await until(page,r=>r.resumeSeconds===44&&!r.watched);
  const retry=button(page,'Retry player');
  assert.equal(await retry.count(),1);
  await screenshot(page,'phone-playback-retry');
  await retry.click();
  const reloaded=await readyPlayer(page);
  assert.notEqual(reloaded,frame);
  await reloaded.waitForFunction(()=>testPlayer.position===44&&testPlayer.speed===2);
  assert.equal(await page.locator('.player-fallback').count(),0);
  assert.equal(await retry.count(),0);
  assert.equal(await page.locator('.video-media iframe').count(),1);
  assert.equal(await page.getByLabel('Current playback speed').count(),0);
  await page.locator('.player-close').click();
  assert.equal(await page.locator('.video-media iframe').count(),0);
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
  const frame=await readyPlayer(page);
  assert.equal(await frame.evaluate(()=>testPlayer.speed),1);
  assert.ok(await card.locator('iframe').isVisible());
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
  const frame=await readyPlayer(page);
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
