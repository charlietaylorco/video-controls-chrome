const {test}=require('node:test');
const assert=require('node:assert/strict');
const {open,device,login,remove,testAccount,button,current,origin,screenshot,localTLS,menu}=require('./client.cjs');
const {oauthClient,redirectUrl,clientName}=require('./oauth-client.cjs');

// The canonical OAuth issuer of a local build is the HTTP development Worker.
// The WebKit-only TLS mirror is for app rendering, not OAuth discovery.
test('an OAuth client can connect through login, consent, and a restricted list, then be revoked',
  {skip:localTLS},async t=>{
    const account=testAccount(),browser=await open(t);
    const owner=await device(t,browser);
    await login(owner.page,account,true);
    const oauth=oauthClient(origin);
    const {page,calls}=await device(t,browser,{width:390,height:844,mobile:true});
    // Never navigate to a real third party with an authorization code.
    await page.route(redirectUrl+'**',route=>route.fulfill({contentType:'text/plain',body:'Return to the test client'}));
    const callback=async decision=>{
      // The client can start a second authorization after denial. Wait for
      // the intercepted callback to commit before navigating away from it.
      await Promise.all([
        page.waitForURL(url=>url.href.startsWith(redirectUrl+'?'),{waitUntil:'load'}),
        button(current(page),decision).click()
      ]);
      return new URL(page.url());
    };
    await page.goto((await oauth.start()).href);
    await page.fill('[name=username]',account.name);
    await page.fill('[name=password]',account.password);
    await page.click('#wl-login [type=submit]');
    const dialog=current(page);
    await button(dialog,'Deny').waitFor().catch(async error=>{
      const message=await page.locator('.wl-error:not(:empty),dialog[open] .wl-muted').allTextContents();
      error.message+='\n'+JSON.stringify({calls,message});
      await screenshot(page,'oauth-login-failure');
      throw error;
    });
    assert.equal(await dialog.locator('bdi').textContent(),clientName);
    assert.equal(await dialog.locator('test').count(),0);
    assert.match(await dialog.innerText(),/research\.example/);
    assert.equal(await dialog.locator('input:checked').count(),0);
    await screenshot(page,'phone-oauth');
    const denied=await callback('Deny');
    assert.equal(denied.searchParams.get('error'),'access_denied');
    assert.equal(denied.searchParams.get('state'),oauth.state);
    await page.goto((await oauth.start()).href);
    await button(dialog,'Allow access').waitFor();
    await dialog.getByLabel('Library access').selectOption({label:'Shortlist'});
    assert.equal(await dialog.getByText('Allow proposals for your review').isVisible(),false);
    await dialog.getByLabel('Scratchpads').check();
    await dialog.getByLabel('Confirm account password').fill(account.password);
    await oauth.finish(await callback('Allow access'));
    const {tools,access}=await oauth.read();
    assert.equal(access.listRestricted,true);
    assert.deepEqual(access.scopes,['videos:read','notes:read']);
    assert.ok(tools.some(t=>t.name==='get_notes'));
    assert.ok(!tools.some(t=>t.name==='get_summary'||t.name.startsWith('propose_')));
    await menu(owner.page,'Agents & API');
    await current(owner.page).locator('details summary').filter({hasText:clientName}).click();
    assert.match(await current(owner.page).innerText(),/OAuth connection.*Shortlist/);
    await button(current(owner.page),'Revoke').click();
    await button(current(owner.page),'Revoke key').click();
    await current(owner.page).getByText('No active keys.').waitFor();
    const revoked=await fetch(origin+'/mcp',{method:'POST',headers:{
      Authorization:'Bearer '+oauth.provider.tokens().access_token,'Content-Type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',method:'tools/list',id:1})});
    assert.equal(revoked.status,401);
    await remove(owner.page,account);
  });
