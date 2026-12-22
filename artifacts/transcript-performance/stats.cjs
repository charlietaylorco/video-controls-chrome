const fs=require('node:fs');
const results={before:[],after:[]};
for(const log of process.argv.slice(2)){
  let group;
  for(const line of fs.readFileSync(log,'utf8').split('\n')){
    if(line.startsWith('build ')) group=line.includes('before ')?'before':line.includes('after ')?'after':null;
    if(group&&line.startsWith('{'))results[group].push(JSON.parse(line));
  }
}
function stat(list){
  if(!list.length)return null;
  const s=list.slice().sort((a,b)=>a-b);
  return {min:s[0],median:(s[Math.floor((s.length-1)/2)]+s[Math.floor(s.length/2)])/2,max:s.at(-1),n:s.length};
}
for(const [group,samples] of Object.entries(results)){
  console.log(group)
  for(const size of [900,3600]){
    const rows=samples.filter(s=>s.n===size&&s.open);
    const cold=rows.map(s=>s.open[0]), warm=rows.flatMap(s=>s.open.slice(1));
    console.log(size,{first:stat(cold.map(x=>x.ms)),warm:stat(warm.map(x=>x.ms)),long:warm.filter(x=>x.long.length).length});
  }
  for(const mode of ['playing','closed','paused','simulated-hidden']){
    const rows=samples.filter(s=>s.mode===mode);
    console.log(mode,JSON.stringify({frames:rows.reduce((v,r)=>v+r.frames,0),slow:rows.map(r=>r.slow),maxFrame:rows.map(r=>r.maxFrame),long:rows.flatMap(r=>r.long),reads:rows.map(r=>r.reads),tasks:rows.map(r=>r.TaskDuration),js:rows.map(r=>r.ScriptDuration),layout:rows.map(r=>r.LayoutDuration)}));
  }
}
