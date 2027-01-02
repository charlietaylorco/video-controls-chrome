const {test}=require('node:test');
const assert=require('node:assert/strict');
const {open,device,login,remove,testAccount,button,synced,current,origin,menu}=require('./client.cjs');

test('a browser unable to store CryptoKeys does not create an unusable account',async t=>{
  const browser=await open(t),account=testAccount();
  const {page,calls}=await device(t,browser,{setup:ctx=>ctx.addInitScript(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...args) {
      if (value instanceof CryptoKey) throw new DOMException('Key storage is unavailable','DataCloneError');
      return put.call(this,value,...args);
    };
  })});
  await page.goto(origin);
  await page.click('#wl-signup');
  await page.fill('[name=username]',account.name);
  await page.fill('[name=password]',account.password);
  await page.fill('[name=repeat]',account.password);
  await button(page.locator('#wl-login'),'Create account').last().click();
  await page.getByText('This device can’t store the library key.',{exact:false}).waitFor();
  assert.equal(calls.includes('create'),false);
  assert.equal(calls.includes('login'),false);
});

test('password change keeps saved content and another device must reauthenticate',async t=>{
  if (!origin.startsWith('http://127.0.0.1') && !origin.startsWith('https://127.0.0.1')) return t.skip('Local credentials test');
  const browser=await open(t),account=testAccount();
  const a=await device(t,browser);
  const b=await device(t,browser);
  await login(a.page,account,true);
  await a.page.click('#add');
  await a.page.fill('#url','https://youtu.be/abcdefghijk');
  await a.page.click('#url-form [type=submit]');
  await a.page.locator('#videos article').waitFor();
  await synced(a.page);
  await login(b.page,account);
  await menu(a.page,'Change password');
  const d=current(a.page);
  await d.locator('input[type=password]').first().fill(account.password);
  const next=account.password+' revision';
  await d.locator('input[type=password]').nth(1).fill(next);
  await d.locator('input[type=password]').nth(2).fill(next);
  await button(d,'Save password').click();
  await a.page.getByText(/Password changed/).first().waitFor();
  await b.page.reload();
  await b.page.locator('#wl-login').waitFor();
  await b.page.fill('[name=password]',account.password);
  await b.page.click('#wl-login [type=submit]');
  await b.page.getByText('Check your username and password',{exact:false}).waitFor();
  await b.page.fill('[name=password]',next);
  await b.page.click('#wl-login [type=submit]');
  await synced(b.page);
  assert.equal(await b.page.locator('#videos article').count(),1);
  await remove(b.page,{...account,password:next});
});
