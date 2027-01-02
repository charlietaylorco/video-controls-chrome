const {test}=require('node:test');
const assert=require('node:assert/strict');
const {showAccount,open,device,login,remove,testAccount,button,synced,screenshot,current,origin,localTLS}=require('./client.cjs');
const net=require('node:net');
const {once}=require('node:events');

// WebKit's inspector offline switch blocks even service-worker responses.
// Drop only this client's TCP connections to the loopback Worker instead.
// TLS goes directly to Wrangler. No certificate or request inspection here.
async function offlineDevice(t,browser) {
  if (!localTLS || process.env.WATCHLATER_WEBKIT!=='1') {
    const client=await device(t,browser,{pwa:true});
    return {...client,base:origin,offline:value=>client.context.setOffline(value)};
  }
  let disconnected=false;
  const sockets=new Set();
  const server=net.createServer(client=>{
    if (disconnected) return client.destroy();
    const host=net.connect(Number(new URL(origin).port),'127.0.0.1');
    for (const [socket,peer] of [[client,host],[host,client]]) {
      sockets.add(socket);
      socket.on('error',()=>socket.destroy());
      socket.on('close',()=>{sockets.delete(socket);peer.destroy();});
      socket.pipe(peer);
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const disconnect=()=>{
    disconnected=true;
    for (const socket of sockets) socket.destroy();
  };
  t.after(()=>{disconnect();server.close();});
  const base='https://127.0.0.1:'+server.address().port;
  const client=await device(t,browser,{pwa:true,base});
  return {...client,base,async offline(value) {
    if (value) return disconnect();
    disconnected=false;
    await client.page.evaluate(()=>window.dispatchEvent(new Event('online')));
  }};
}

const id='abcdefghijk',pageUrl='https://www.youtube.com/watch?v='+id;
async function pad(page,text) {
  const result=await page.evaluate(async ({pageUrl,text})=>{
    const send=Watchlater.browser.runtime.sendMessage;
    const {items}=await send({type:'luna-list'});
    const {savedAt}=items[0];
    const note=await send({type:'luna-notes',pageUrl,savedAt});
    if (text===undefined) return note.text;
    return send({type:'luna-scratchpad',pageUrl,text,savedAt,editor:crypto.randomUUID(),sequence:1,revision:note.revision});
  },{pageUrl,text});
  if (text===undefined) return result;
  assert.equal(result.ok,true);
}

test('offline relaunch, conflict review, sync, and sign out preserve private data boundaries',async t=>{
  if (!origin.startsWith('https://') && !origin.startsWith('http://127.0.0.1:'))
    throw Error('Use HTTPS or a loopback test server for the offline test.');
  const browser=await open(t),account=testAccount();
  const a=await offlineDevice(t,browser);
  const b=await device(t,browser,{width:390,height:844,mobile:true});
  await login(a.page,account,true);
  await a.page.waitForFunction(()=>!!navigator.serviceWorker.controller,undefined,{timeout:60000});
  await a.offline(true);
  assert.equal(await a.page.evaluate(()=>fetch('/api/status',{cache:'no-store'}).then(()=>true,()=>false)),false);
  await a.page.reload();
  await a.page.waitForSelector('body[data-screen=summaries]:not([data-loading])');
  await a.page.locator('.wl-sync[data-phase=offline]').waitFor({state:'attached'});
  // The installed share target should work even without a network. Opening
  // a share must not itself write a record or select the paid action.
  await a.page.evaluate(()=>{
    const form=document.createElement('form'),text=document.createElement('input');
    form.method='post';form.action='/share';
    text.name='text';text.value='Title https://youtu.be/abcdefghijk?si=private';
    form.append(text);
    document.body.append(form);
    form.submit();
  });
  await a.page.locator('#new-video[open]').waitFor();
  assert.equal(await a.page.locator('#url').inputValue(),pageUrl);
  assert.equal(await a.page.getByLabel('Generate a summary').isChecked(),false);
  assert.equal(a.page.url(),a.base+'/summaries.html');
  assert.equal(await a.page.locator('#videos article').count(),0);
  await a.page.locator('#cancel').click();
  const saved=await a.page.evaluate(pageUrl=>Watchlater.browser.runtime.sendMessage({
    type:'luna-add',pageUrl,title:'Tundra field notes',author:'A fieldworker',saveOnly:true
  }),pageUrl);
  assert.ok(saved.ok);
  await a.page.locator('#videos article').waitFor();
  await pad(a.page,'First observation');
  await a.offline(false);
  await synced(a.page);
  const keys=await a.page.evaluate(async()=>Promise.all((await caches.keys()).map(async key=>
    (await (await caches.open(key)).keys()).map(r=>new URL(r.url).pathname))));
  assert.ok(keys.flat().includes('/summaries.html'));
  assert.equal(keys.flat().some(path=>/^\/(api|v1|mcp)(?:\/|$)/.test(path)),false);
  await login(b.page,account);
  assert.equal(await pad(b.page),'First observation');
  await a.offline(true);
  await a.page.reload();
  await a.page.locator('#videos article').waitFor();
  await pad(a.page,'Draft written offline');
  await a.page.reload();
  await a.page.locator('#videos article').waitFor();
  assert.equal(await pad(a.page),'Draft written offline');
  await pad(b.page,'A separate field note');
  await synced(b.page);
  await a.offline(false);
  await showAccount(a.page);
  await a.page.locator('.wl-sync[data-phase=conflict]').click();
  const d=current(a.page);
  await d.locator('details').first().locator('summary').click();
  assert.match(await d.innerText(),/Draft written offline/);
  assert.match(await d.innerText(),/A separate field note/);
  await screenshot(a.page,'conflict');
  await button(d,'Keep this device').click();
  await d.waitFor({state:'hidden'});
  await synced(a.page);
  await b.page.reload();
  await synced(b.page);
  assert.equal(await pad(b.page),'Draft written offline');
  const prefs=(device,values)=>device.page.evaluate(options=>options?
    Watchlater.browser.storage.sync.set(options):Watchlater.browser.storage.sync.get(['firstSpeed','secondSpeed']),values);
  await b.context.setOffline(true);
  await prefs(b,{firstSpeed:2,secondSpeed:3});
  await prefs(a,{firstSpeed:1.25,secondSpeed:1.75});
  await synced(a.page);
  await b.context.setOffline(false);
  await showAccount(b.page);
  await b.page.locator('.wl-sync[data-phase=conflict]').click();
  const multi=current(b.page);
  await button(multi,'All from cloud').click();
  await prefs(b,{firstSpeed:2.5});
  await button(multi,'Apply choices').click();
  await multi.getByText('Your library changed during review.',{exact:false}).waitFor();
  assert.deepEqual(await prefs(b),{firstSpeed:2.5,secondSpeed:3});
  await multi.getByText('First Speed').click();
  assert.match(await multi.innerText(),/2\.5/);
  await button(multi,'All from cloud').click();
  await multi.getByLabel('First Speed').selectOption('local');
  await screenshot(b.page,'conflict-mobile');
  await button(multi,'Apply choices').click();
  await multi.waitFor({state:'hidden'});
  await synced(b.page);
  await a.page.reload();
  await synced(a.page);
  assert.deepEqual(await prefs(a),{firstSpeed:2.5,secondSpeed:1.75});
  await showAccount(a.page);
  await a.page.locator('.wl-user').click();
  await a.page.locator('.wl-menu').getByText('Sign out').click();
  await button(current(a.page),'Sign out').click();
  await a.page.waitForSelector('#wl-login');
  assert.equal(await a.page.evaluate(async()=> (await indexedDB.databases()).some(d=>d.name.startsWith('watchlater-library-'))),false);
  await a.offline(true);
  await a.page.goto('/summaries.html');
  await a.page.locator('#wl-login').waitFor();
  assert.doesNotMatch(await a.page.locator('body').innerText(),/Tundra field notes|Draft written offline/);
  await remove(b.page,account);
});
