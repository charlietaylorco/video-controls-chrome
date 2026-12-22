test('measure caption following',async t=>{
  const {page,worker,ids,card,video} = await queueFixture(t);
  const cdp=await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  console.log("build",process.env.LABEL,await page.evaluate(()=>navigator.userAgent));
  await worker.evaluate(()=>chrome.storage.local.set({summariesShowTranscript:true}));
  await card(0).locator('.thumbnail-link').click();
  await video(0).evaluate(v=>v.currentTime=0);
  await card(0).locator('.open-scratchpad').click();
  await page.waitForSelector('#transcript-toggle');
  await page.evaluate(()=>{
    window.obs={changes:0,reads:0,long:[],frames:[],last:0};
    new PerformanceObserver(l=>obs.long.push(...l.getEntries().map(e=>Math.round(e.duration)))).observe({type:'longtask'});
    window.MessageChannel=class extends MessageChannel { constructor(){ super(); obs.reads++; } };
    const frames=t=>{ if(obs.last) obs.frames.push(t-obs.last); obs.last=t; requestAnimationFrame(frames) };
    requestAnimationFrame(frames);
    new MutationObserver(l=>obs.changes+=l.filter(e=>e.target.hasAttribute('aria-current')).length)
      .observe(document.querySelector('#transcript'),{attributes:true,attributeFilter:['aria-current'],subtree:true});
    window.resetBench=()=>{Object.assign(obs,{changes:0,reads:0,frames:[],last:0,long:[]})};
    window.finishBench=()=>({changes:obs.changes,reads:obs.reads,long:obs.long,frames:obs.frames.length,slow:obs.frames.filter(x=>x>34).length,maxFrame:Math.round(Math.max(0,...obs.frames))});
  });
  for(const n of (process.env.SIZES||'900,3600').split(',').map(Number)){
    await worker.evaluate(async ([id,n])=>{
      const transcript={content:'',cues:[]};
      for(let i=0;i<n;i++){
        transcript.cues.push([transcript.content.length,i*2]);
        transcript.content+='Passage '+i+'. A photographer waits by the river to catch the last of the light. ';
      }
      await MVSLuna.storage(indexedDB).chat(id,id,{transcript});
    },[ids[0],n]);
    const times=[];
    for(let i=0;i<5;i++){
      if(i) await page.evaluate(()=>document.querySelector('#transcript-toggle').click());
      await page.waitForTimeout(280);
      times.push(await page.evaluate(async()=>{
        const box=document.querySelector('#transcript');
        resetBench();
        const start=performance.now();
        const loaded=new Promise(res=>{
          const o=new MutationObserver(()=>{if(box.querySelector('p')){o.disconnect();res()}});
          o.observe(box,{childList:true});
        });
        document.querySelector('#transcript-toggle').click();
        await loaded;
        const dom=performance.now();
        const height=box.scrollHeight;
        const layout=performance.now();
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const ms=Math.round(performance.now()-start);
        return {dom:Math.round(dom-start),layout:Math.round(layout-dom),ms,nodes:box.querySelectorAll('*').length,height,long:obs.long};
      }));
    }
    console.log(JSON.stringify({n,open:times}));
    if(n!==900 && !process.env.OPEN_ONLY){
      const testMode=async(mode,ms)=>{
        await page.waitForTimeout(300);
        await page.evaluate(()=>resetBench());
        const a=await metrics();
        await page.waitForTimeout(ms);
        const b=await metrics();
        const result=await page.evaluate(()=>finishBench());
        for(const k of ['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration'])result[k]=Number(((b[k]-a[k])*1000).toFixed(2));
        console.log(JSON.stringify({n,mode,ms,...result}));
      };
      await video(0).evaluate(async v=>{v.currentTime=0;v.playbackRate=2;await v.play()});
      await testMode('playing',5400);
      await video(0).evaluate(v=>v.pause());
      await testMode('paused',1800);
      const bg=await context.newPage();
      await bg.bringToFront();
      if(await page.evaluate(()=>document.hidden))await testMode('background',1600);
      else {
        await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))});
        await testMode('simulated-hidden',1600);
        await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))});
      }
      await bg.close();
      await page.bringToFront();
      await page.evaluate(()=>document.querySelector('#transcript-toggle').click());
      await video(0).evaluate(async v=>{v.currentTime=0;await v.play()});
      await testMode('closed',5400);
      await video(0).evaluate(v=>v.pause());
    } else await page.evaluate(()=>document.querySelector('#transcript-toggle').click());
  }
});
