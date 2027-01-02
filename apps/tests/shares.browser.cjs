const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {createCipheriv,randomBytes}=require('node:crypto');
const {open,device,login,remove,testAccount,synced,origin}=require('./client.cjs');

test('a laptop collects encrypted shares while the iOS session is closed, preserving share time',async t=>{
  const browser=await open(t),account=testAccount();
  const {page:phone}=await device(t,browser,{setup:context=>context.addInitScript(()=>{
    window.webkit={messageHandlers:{watchlater:{postMessage:raw=>{
      const event=JSON.parse(raw);
      if(event.event==='ready') window.vault=event.id;
    }}}};
  })});
  await login(phone,account,true);
  const script=readFileSync(join(__dirname,'../ios/App/NativeLibrary.js'),'utf8');
  const id=await phone.evaluate(()=>vault);
  const {token,key}=JSON.parse(await phone.evaluate(
    '(async payload=>{'+script+'})(JSON.stringify({op:"shareGrant",account:vault,v:1}))'));
  await phone.close();
  const sharedAt=Date.now()-3600000;
  async function share(video,time) {
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'base64'),iv);
    cipher.setAAD(Buffer.from('watchlater/share/1/'+id+'/video'));
    const box=Buffer.concat([iv,cipher.update(video+':'+time),cipher.final(),cipher.getAuthTag()]).toString('base64');
    const result=await fetch(origin+'/api/quick-save',{method:'POST',
      headers:{Origin:origin,'X-Watchlater':'1','Content-Type':'application/json'},
      body:JSON.stringify({token,name:account.name,account:id,box})});
    assert.equal(result.status,201);
  }
  await share('abcdefghijk',sharedAt);
  const {page,calls}=await device(t,browser);
  await login(page,account);
  await page.waitForSelector('#videos article');
  await synced(page);
  const items=()=>page.evaluate(async()=>(await Watchlater.browser.runtime.sendMessage({type:'luna-list'})).items);
  assert.equal((await items())[0].savedAt,sharedAt);
  await share('abcdefghijk',sharedAt+12345);
  await share('12345678901',sharedAt+67890);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(()=>document.querySelectorAll('#videos article').length===2);
  await synced(page);
  assert.deepEqual((await items()).map(row=>row.savedAt),[sharedAt+67890,sharedAt]);
  assert.ok(!calls.includes('generate'));
  await remove(page,account);
});
