// Start immediately before deploying a new static release. This test never
// deploys or changes a Worker. It uses the standard disposable-account fixture.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {open,device,login,remove,testAccount,synced,origin}=require('./client.cjs');

const shell=bytes=>bytes.toString().match(/^const build = "([a-f0-9]{16})"/)?.[1];
const cache=version=>'watchlater-static-'+version;
const pageUrl='https://www.youtube.com/watch?v=abcdefghijk';
const text='Note written before the update';
async function note(page,value) {
  return page.evaluate(async ({value,pageUrl})=>{
    const send=Watchlater.browser.runtime.sendMessage;
    const {items}=await send({type:'luna-list'});
    const {savedAt}=items.find(item=>item.videoUrl===pageUrl);
    const note=await send({type:'luna-notes',pageUrl,savedAt});
    if (!value) return note.text;
    const result=await send({type:'luna-scratchpad',pageUrl,text:value,savedAt,
      editor:crypto.randomUUID(),sequence:1,revision:note.revision});
    return result.ok;
  },{value,pageUrl});
}
async function liveVersion() {
  const res=await fetch(origin+'/sw.js',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  assert.equal(res.status,200);
  return shell(await res.text());
}
async function reopen(context) {
  const page=await context.newPage();
  const response=await page.goto('/summaries.html');
  assert.equal(response.fromServiceWorker(),true);
  await page.locator('#videos article').waitFor();
  assert.equal(await note(page),text);
  return page;
}
test('an offline edit survives a release, reaches another device and reopens under the new cached shell',async t=>{
  if (process.env.WATCHLATER_UPGRADE!=='1') return t.skip('Run during a planned static release.');
  assert.notEqual(process.env.WATCHLATER_WEBKIT,'1','Use the Chromium offline mode.');
  const file=path.resolve(process.env.WATCHLATER_BUILD_DIR,'watchlater/apps/cloud/public/sw.js');
  const target=shell(await fs.readFile(file)),before=await liveVersion();
  assert.ok(target && before && target!==before,'Start with a staged release that differs from the active one.');
  const browser=await open(t),account=testAccount();
  const {context,page}=await device(t,browser,{pwa:true});
  await login(page,account,true);
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller,undefined,{timeout:60000});
  assert.deepEqual(await page.evaluate(()=>caches.keys()),[cache(before)]);
  await context.setOffline(true);
  const added=await page.evaluate(pageUrl=>Watchlater.browser.runtime.sendMessage({
    type:'luna-add',pageUrl,title:'An offline crossing',author:'Field notes',saveOnly:true
  }),pageUrl);
  assert.equal(added.ok,true);
  assert.equal(await note(page,text),true);
  await page.close();
  const original=await reopen(context);
  console.log('Offline note verified on '+before+'. Waiting up to five minutes for '+target+'.');
  const end=Date.now()+300000;
  while (await liveVersion()!==target) {
    assert.ok(Date.now()<end,'The staged build did not go live.');
    await new Promise(resolve=>setTimeout(resolve,3000));
  }
  await context.setOffline(false);
  await synced(original);
  await original.evaluate(async()=>{await (await navigator.serviceWorker.ready).update();});
  await original.waitForFunction(async()=>!!(await navigator.serviceWorker.ready).waiting,undefined,{timeout:60000});
  const both=await original.evaluate(()=>caches.keys());
  assert.deepEqual(both.sort(),[cache(target),cache(before)].sort());
  await original.close();
  const other=await device(t,browser);
  await login(other.page,account);
  assert.equal(await note(other.page),text);
  await context.setOffline(true);
  const upgraded=await reopen(context);
  assert.deepEqual(await upgraded.evaluate(()=>caches.keys()),[cache(target)]);
  await upgraded.close();
  await remove(other.page,account);
});
