const {test}=require('node:test');
const assert=require('node:assert/strict');
const {open,device,testAccount,login,remove,synced,origin}=require('./client.cjs');

// Run explicitly against HTTPS. This is the public example in YouTube's
// IFrame API reference. No credentials, paid API or playback are needed.
test('a newly saved YouTube link resolves public metadata on Cloudflare',async t=>{
  if(!origin.startsWith('https://watchlater-library.')) return t.skip('Deployment only');
  const account=testAccount(),browser=await open(t);
  const {page}=await device(t,browser,{setup:ctx=>ctx.route('**/api/metadata',route=>route.continue())});
  await login(page,account,true);
  await page.click('#add');
  const video='M7lc1UVf-VE';
  await page.fill('#url','https://www.youtube.com/watch?v='+video);
  const [response]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/metadata'),
    page.click('#url-form [type=submit]')]);
  const metadata=await response.json();
  assert.equal(response.status(),200,metadata.error);
  assert.equal(metadata.id,video);
  assert.ok(metadata.title&&metadata.author);
  await page.locator('#videos .player-heading').filter({hasText:metadata.title}).first().waitFor();
  await synced(page);
  await page.reload();
  await page.locator('#videos .player-heading').filter({hasText:metadata.title}).first().waitFor();
  await remove(page,account);
});
