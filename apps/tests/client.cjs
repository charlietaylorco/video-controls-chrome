const {chromium,webkit}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const origin=process.env.WATCHLATER_ORIGIN||'http://127.0.0.1:8797';
const deployed=origin==='https://watchlater-library.charlie-36f.workers.dev';
if (!deployed && !/^https?:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) throw Error('Use the local Worker or the Watchlater deployment.');
const fixtures=new WeakSet(),tests=new WeakMap();
// Wrangler uses a development certificate for TLS on this loopback port.
const localTLS=origin==='https://127.0.0.1:8799';
const playerOrigin=deployed?origin.replace('watchlater-library.','watchlater-player.') :
  localTLS?'https://127.0.0.1:8800':'http://127.0.0.1:8798';
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const current=page=>page.locator('dialog.wl-dialog[open]').last();
const showAccount=async page=>{
  if (await page.locator('#themes .wl-user').count() && !await page.locator('#themes').isVisible())
    await page.locator('#view-toggle').click();
};
const menu=async(page,label)=>{
  if (!await page.locator('.wl-menu').count()) {
    if (await page.locator('body[data-ios]').count()) {
      await page.evaluate(()=>window.watchlaterIOS.dispatch({
        op:'open',action:'account',v:1,account:window.events.find(e=>e.event==='ready').id
      }));
    } else {
      await showAccount(page);
      await page.locator('.wl-user').click();
    }
  }
  await page.locator('.wl-menu button').filter({hasText:label}).click();
};
const synced=page=>page.locator('body:not([data-loading]) .wl-sync[data-phase=synced]').waitFor({state:'attached'});
async function screenshot(page,name) {
  if (!process.env.MVS_TEST_OUTPUT) return;
  const dir=process.env.MVS_TEST_OUTPUT;
  fs.mkdirSync(dir,{recursive:true});
  await page.screenshot({animations:'disabled',path:path.join(dir,name+'.png')});
}
function testAccount() {
  const account={name:'test_'+crypto.randomUUID().slice(0,18),password:'Synthetic library '+crypto.randomUUID()};
  fixtures.add(account);
  return account;
}
async function cleanup(account) {
  if (!fixtures.has(account)) throw Error('Expected a synthetic test account.');
  const {credentials}=await import('../web/crypto.mjs');
  const {name,password}=account;
  const request=(path,body,headers={})=>fetch(origin+'/api/'+path,{method:'POST',redirect:'error',
    headers:{Origin:origin,'X-Watchlater':'1','Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const {salt}=await (await request('start',{name})).json();
  const {proof}=await credentials(name,password,salt);
  const response=await request('login',{name,proof});
  if (response.status===401) return;
  assert.equal(response.status,200,'Could not confirm test account deletion.');
  const {id}=await response.json();
  const result=await request('delete',{current:proof},{
    Cookie:response.headers.get('Set-Cookie').split(';')[0],'X-Vault':id
  });
  assert.equal(result.status,200,'The test account could not be removed.');
}
async function open(t) {
  const browser=process.env.WATCHLATER_WEBKIT==='1'?
    await webkit.launch({headless:true,executablePath:process.env.PLAYWRIGHT_WEBKIT_EXECUTABLE}):
    await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?
    {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{channel:'chromium'})});
  t.after(()=>browser.close());
  return browser;
}
async function device(t,browser,{width=1220,height=850,providers=false,mobile=false,setup,pwa=false,base=origin}={}) {
  if (base!==origin && !(localTLS && /^https:\/\/127\.0\.0\.1:\d+$/.test(base))) throw Error('Expected loopback TLS.');
  const context=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,serviceWorkers:pwa?'allow':'block',
    baseURL:base,ignoreHTTPSErrors:localTLS});
  const errors=[],calls=[];
  // A clean sign-up can include several WebCrypto derivations on a loaded
  // machine. Use the same Playwright timeout for local and hosted sessions.
  context.setDefaultTimeout(30000);
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if (url.origin!==base) return route.fulfill({status:204});
    const op=url.pathname.replace('/api/','');
    if (url.pathname.startsWith('/api/')) calls.push(op.split('?')[0]);
    if (op==='metadata') return route.fulfill({json:{title:'A northern crossing',author:'Glacial times',duration:578}});
    if (['chat','generate','reader','raindrop','channels','captions'].includes(op)) {
      if (!providers) errors.push('Unexpected provider request to '+op);
      return route.fulfill({status:503,json:{error:'unavailable'}});
    }
    return route.continue();
  });
  if (setup) await setup(context);
  context.on('page',p=>{
    p.on('pageerror',error=>errors.push(error.stack||error.message));
    p.on('console',message=>{
      if (message.type()==='error' && !message.text().includes('Failed to load resource')) errors.push(message.text());
    });
  });
  const page=await context.newPage();
  tests.set(page,t);
  t.after(async()=>{
    if (t.passed===false && !page.isClosed()) await screenshot(page,'failure-'+t.name.replace(/\W/g,'-').slice(0,45)).catch(()=>{});
    await context.close();
    assert.deepEqual(errors,[]);
  });
  return {context,page,calls,errors};
}
async function login(page,account,create=false) {
  if (deployed && create) {
    if (!fixtures.has(account)) throw Error('Only synthetic test accounts may be created.');
    tests.get(page).after(()=>cleanup(account));
  }
  await page.goto('/');
  if (create) await page.click('#wl-signup');
  await page.fill('[name=username]',account.name);
  await page.fill('[name=password]',account.password);
  if(create) await page.fill('[name=repeat]',account.password);
  await page.click('#wl-login [type=submit]');
  await page.waitForSelector('body[data-screen=summaries]:not([data-loading])');
  await synced(page);
}
async function remove(page,account) {
  await page.goto(origin+'/summaries.html');
  await synced(page);
  await menu(page,'Delete account');
  await current(page).locator('[type=text]').fill(account.name);
  await current(page).locator('[type=password]').fill(account.password);
  await button(current(page),'Delete account').click();
  const outcome=await page.waitForSelector('body:not([data-loading]) #wl-login,dialog[open] .wl-error:not(:empty)').catch(async error=>{
    await screenshot(page,'delete-account-failure');
    throw error;
  });
  if (await outcome.getAttribute('id')!=='wl-login') throw Error('Delete account failed. '+await outcome.innerText());
}
module.exports={showAccount,open,device,login,remove,testAccount,button,synced,screenshot,menu,current,origin,localTLS,playerOrigin};
