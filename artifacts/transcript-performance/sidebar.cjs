const fs=require('node:fs');
const file=fs.readFileSync(process.argv[2],'utf8')
.replace('await MVSLuna.storage(indexedDB).chat(id,id,{transcript:{content:\'Opening. Next.\',cues:[[0,0],[9,60]]}});',`
    const transcript={content:'',cues:[]};
    for(let i=0;i<3600;i++){
      transcript.cues.push([transcript.content.length,i*2]);
      transcript.content+='Passage '+i+'. A photographer waits by the river to catch the last of the light. ';
    }
    await MVSLuna.storage(indexedDB).chat(id,id,{transcript});`)
.replace("  await page.waitForFunction(()=>watchPanel().document.querySelector('#transcript [aria-current=time]')?.textContent==='Opening.');",`  await page.waitForFunction(()=>watchPanel().document.querySelector('#transcript [aria-current=time]'));
  for (const mode of ['open','closed','open','closed']) {
    if (await page.evaluate(mode=>watchPanel().document.querySelector('#transcript').hidden === (mode==='open'),mode))
      await page.evaluate(()=>watchPanel().document.querySelector('#transcript-toggle').click());
    await watch.evaluate(async()=>{ testPlayer.currentTime=0; testPlayer.playbackRate=2; await testPlayer.play() });
    await watch.waitForTimeout(500);
    const sample = await page.evaluate(async()=>{
      const w=watchPanel(), reads=[], long=[], frames=[];
      const orig=w.chrome.tabs.sendMessage;
      w.chrome.tabs.sendMessage=async function(...a){
        const start=performance.now(), result=await orig.apply(this,a);
        if(a[1].type==='summary-note-time') reads.push(+(performance.now()-start).toFixed(1));
        return result;
      };
      const observer=new w.PerformanceObserver(list=>long.push(...list.getEntries().map(e=>e.duration)));
      observer.observe({type:'longtask'});
      let last, handle;
      const frame=t=>{if(last)frames.push(t-last);last=t;handle=w.requestAnimationFrame(frame)};
      handle=w.requestAnimationFrame(frame);
      await new Promise(resolve=>setTimeout(resolve,4200));
      w.cancelAnimationFrame(handle);observer.disconnect();w.chrome.tabs.sendMessage=orig;
      return {reads,long,frames:frames.length,maxGap:Math.round(Math.max(...frames)),active:w.document.querySelector('#transcript [aria-current=time]')?.textContent};
    });
    console.log(JSON.stringify({mode,...sample}));
    await watch.evaluate(()=>testPlayer.pause());
  }
  return;`);
if (!file.includes('const w=watchPanel(), reads=') || !file.includes('i<3600')) throw new Error('Sidebar fixture changed');
process.stdout.write(file);
