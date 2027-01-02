// Explicit signed Mac Catalyst test. Two disposable Chrome profiles and
// two non-persistent Apple sessions exchange only a generated test library.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const fs=require('node:fs');
const path=require('node:path');
const {exportChrome,restoreChrome}=require('./extension-backup.cjs');
const {origin}=require('./client.cjs');

async function extendTranscript({worker}) {
  await worker.evaluate(async()=>{
    // The real file must span multiple native import chunks after compression.
    const suffix=Array.from({length:16},()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32768))))).join('\n');
    const db=await MVSLuna.storage(indexedDB).open();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('library','readwrite');
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error);
      const store=tx.objectStore('library');
      const entry=store.get('transcript:abcdefghijk');
      entry.onsuccess=()=>store.put({...entry.result,content:entry.result.content+'\n'+suffix},'transcript:abcdefghijk');
    });
    db.close();
  });
}

async function throughApple(t,dir,results) {
  const project=path.resolve(__dirname,'../..');
  const child=spawn('./apps/ios/script/xcode.sh',[
    '-destination','platform=macOS,variant=Mac Catalyst','-configuration','Debug',
    '-only-testing:WatchlaterIntegrationTests/WatchlaterTests/testAccountLibraryAndEdits',
    '-resultBundlePath',results,'test'
  ],{cwd:project,env:{...process.env,TEST_RUNNER_WATCHLATER_CHROME_TRANSFER:dir},stdio:['ignore','pipe','pipe']});
  // Keep credentials and command output out of test reports.
  for (const input of [child.stdout,child.stderr]) {
    createInterface({input}).on('line',line=>{
      if (line.startsWith('Watchlater test ') || line.startsWith('** TEST ')) t.diagnostic(line);
    });
  }
  const [code]=await once(child,'close');
  assert.equal(code,0,'Check the Xcode test report at '+results);
  assert.ok(fs.existsSync(path.join(dir,'returned.mvsbackup')),'Missing the new Apple device’s export');
}

test('packaged Chrome → signed Apple app → Cloudflare → fresh Apple session → fresh Chrome',async t=>{
  if (process.platform!=='darwin'||origin!=='https://watchlater-library.charlie-36f.workers.dev')
    return t.skip('Set WATCHLATER_ORIGIN to the deployment on a Mac with the signed Catalyst build.');
  const storage=process.env.WATCHLATER_STORAGE||'/Volumes/Storage';
  fs.accessSync(storage,fs.constants.W_OK);
  const scratch=path.join(storage,'DevTmp/video-speed-chrome');
  const results=path.join(storage,'Xcode/Results/video-speed-chrome');
  fs.mkdirSync(scratch,{recursive:true});
  fs.mkdirSync(results,{recursive:true});
  const dir=fs.mkdtempSync(path.join(scratch,'watchlater-cross-platform-'));
  try {
    const password='Synthetic Chrome transfer 🧊';
    const {original,expected}=await exportChrome(t,dir,password,extendTranscript);
    assert.ok(fs.statSync(original).size>2*192*1024);
    await throughApple(t,dir,path.join(results,path.basename(dir)+'.xcresult'));
    const actual=await restoreChrome(t,dir,password);
    assert.deepEqual(actual,expected);
  } finally {
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  }
});
