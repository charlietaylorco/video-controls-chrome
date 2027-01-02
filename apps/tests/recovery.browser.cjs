const {test}=require('node:test');
const assert=require('node:assert/strict');
const {open,device,login,remove,testAccount,button,synced,current,origin,menu}=require('./client.cjs');

test('recovery on a fresh device retains private data, rotates the code and requires a new login',async t=>{
  const browser=await open(t),account=testAccount();
  const a=await device(t,browser),b=await device(t,browser,{mobile:true,width:375,height:812});
  const payloads=[];
  for (const {page} of [a,b]) page.on('request',r=>{
    if(r.url().startsWith(origin+'/api/') && r.headers()['content-type']==='application/json')
      payloads.push(r.postData()||'');
  });
  await login(a.page,account,true);
  const first=account.password,next='A new password '+crypto.randomUUID();
  const saved=await a.page.evaluate(()=>Watchlater.browser.runtime.sendMessage({
    type:'luna-add',pageUrl:'https://www.youtube.com/watch?v=abcdefghijk',title:'Glacier field notes',saveOnly:true
  }));
  assert.ok(saved.ok);
  await synced(a.page);
  const previous=current(a.page);
  await menu(a.page,'Account recovery');
  await previous.getByLabel('Current password').fill(first);
  await button(previous,'Create code').click();
  const generated=previous.getByLabel('New recovery code');
  const code=await generated.inputValue();
  assert.equal(/^(?:[0-9A-F]{4}-){7}[0-9A-F]{4}$/.test(code),true);
  await button(previous,'Done').click();
  await a.page.locator('textarea.wl-code').waitFor({state:'detached'});

  await b.page.goto(origin);
  await b.page.fill('[name=username]',account.name);
  const d=current(b.page);
  await button(b.page,'Use a recovery code').click();
  assert.equal(await d.getByLabel('Username').inputValue(),account.name);
  const fits=()=>d.evaluate(el=>{
    const {left,right,top,bottom}=el.getBoundingClientRect();
    return left>=0 && top>=0 && right<=innerWidth && bottom<=innerHeight && el.scrollWidth<=el.clientWidth+1;
  });
  for (const [width,height] of [[320,568],[390,844],[480,320],[375,812]]) {
    await b.page.setViewportSize({width,height});
    assert.ok(await fits(),'Recovery dialog must fit '+width+' × '+height);
  }
  await d.getByLabel('Recovery code').fill('0'.repeat(32));
  await d.getByLabel('New password',{exact:true}).fill(next);
  await d.getByLabel('Repeat new password').fill(next);
  await button(d,'Reset password').click();
  await d.locator('.wl-error:not(:empty)').waitFor();
  assert.match(await d.locator('.wl-error').innerText(),/recovery code/);
  await d.getByLabel('Recovery code').fill(code.toLowerCase());
  await button(d,'Reset password').click();
  await d.getByText('Password reset',{exact:true}).waitFor();
  account.password=next;
  const renewal=await d.getByLabel('New recovery code').inputValue();
  assert.ok(renewal&&renewal!==code);
  assert.ok(await fits());
  await button(d,'Done').click();
  assert.equal(await b.page.locator('[name=password]').inputValue(),'');
  await a.page.reload();
  await a.page.locator('#wl-login').waitFor();
  await b.page.fill('[name=password]',next);
  await b.page.click('#wl-login [type=submit]');
  await synced(b.page);
  await b.page.locator('#videos article').first().waitFor();
  assert.match(await b.page.locator('#videos').innerText(),/Glacier field notes/);
  await menu(b.page,'Account recovery');
  await d.getByLabel('Current password').fill(next);
  b.page.once('dialog',dialog=>dialog.accept());
  await button(d,'Disable recovery code').click();
  await b.page.getByText('Recovery code disabled.').first().waitFor();
  assert.ok(payloads.length>5);
  for (const secret of [first,next,code,renewal,code.replaceAll('-',''),renewal.replaceAll('-','')])
    assert.ok(payloads.every(text=>!text.toLowerCase().includes(secret.toLowerCase())),'Credentials must stay on device');
  await remove(b.page,account);
});
