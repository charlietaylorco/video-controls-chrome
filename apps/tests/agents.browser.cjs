const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {open,device,login,remove,testAccount,button,menu,synced,screenshot,current,origin,localTLS}=require('./client.cjs');

const id='abcdefghijk',url='https://www.youtube.com/watch?v='+id;
async function add(page) {
  await page.click('#add');
  await page.fill('#url',url);
  await page.click('#url-form summary');
  await page.fill('#url-form textarea','0:01 Weather on the tundra\n1:04 Lichens in the snow 🌲');
  await page.click('#url-form [type=submit]');
  await page.waitForSelector('#videos article');
  await synced(page);
}
async function content(page) {
  const [download]=await Promise.all([page.waitForEvent('download'),button(current(page),'Export').click()]);
  return fs.readFileSync(await download.path(),'utf8');
}
test('a real grant publishes only selected fields and accepted MCP requests update the live account',async t=>{
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser);
  await login(page,account,true);
  await add(page);
  await menu(page,'Agents & API');
  await button(current(page),'New agent key').click();
  await current(page).getByLabel('Key name').fill('Trail assistant');
  await current(page).locator('summary').click();
  await current(page).getByLabel('Append to Scratchpad').check();
  await current(page).getByLabel('Confirm account password').fill(account.password);
  await screenshot(page,'create-grant');
  await button(current(page),'Create key').click();
  await current(page).getByText('Ready.',{exact:false}).waitFor();
  const token=await current(page).getByLabel('Agent key').inputValue();
  const agent=await require(process.env.PLAYWRIGHT_MODULE||'playwright').request.newContext({
    baseURL:origin,ignoreHTTPSErrors:localTLS,extraHTTPHeaders:{Authorization:'Bearer '+token}
  });
  t.after(()=>agent.dispose());
  const read=path=>agent.get(path);
  const video=await (await read('/v1/videos/'+id)).json();
  assert.equal(video.video.title,'A northern crossing');
  assert.equal(video.video.transcripts,undefined);
  assert.equal((await read('/v1/videos/'+id+'/transcript')).status(),403);
  assert.equal((await read('/v1/videos/'+id+'/notes')).status(),403);
  const note='📓 Check the winter field recordings.';
  const req=await agent.post('/mcp',{headers:{Accept:'application/json, text/event-stream'},
    data:{jsonrpc:'2.0',id:1,method:'tools/call',params:{
    name:'propose_note',arguments:{id,text:note,requestKey:'winter-field-1'}
  }}});
  const proposal=(await req.json()).result.structuredContent;
  assert.equal(proposal.state,'pending');
  await button(current(page),'Done').click();
  await button(current(page),'Review requests').click();
  await button(current(page),'Review').click();
  await button(current(page),'Approve change').waitFor();
  assert.match(await current(page).innerText(),/winter field/);
  await screenshot(page,'proposal');
  const getNote=()=>page.evaluate(async url=>{
    const runtime=Watchlater.browser.runtime;
    const {items}=await runtime.sendMessage({type:'luna-list'});
    const {text}=await runtime.sendMessage({type:'luna-notes',pageUrl:url,savedAt:items[0].savedAt});
    return text;
  },url);
  assert.equal(await getNote(),'');
  await button(current(page),'Approve change').click();
  await current(page).getByText('No requests to review.').waitFor();
  await synced(page);
  assert.equal(await getNote(),note);
  assert.equal((await (await read('/v1/requests/'+proposal.id)).json()).state,'accepted');
  await page.keyboard.press('Escape');
  await current(page).locator('details summary').filter({hasText:'Trail assistant'}).click();
  await button(current(page),'Revoke').click();
  await button(current(page),'Revoke key').click();
  await current(page).getByText('No active keys.').waitFor();
  assert.equal((await read('/v1/access')).status(),401);
  await remove(page,account);
});
test('single-card Markdown and timed caption downloads obey the chosen sections',async t=>{
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser,{width:390,height:844,mobile:true});
  await login(page,account,true);
  await add(page);
  await page.tap('#videos .more-tools');
  await page.tap('.wl-export-video');
  await current(page).locator('[name=format]').waitFor();
  assert.equal(await current(page).locator('[name=scope]').inputValue(),'one');
  const checkPhoneForm=async()=>{
    const layout=await current(page).evaluate(dialog=>{
      const scope=dialog.querySelector('[name=scope]'),canvas=document.createElement('canvas');
      const ctx=canvas.getContext('2d'),style=getComputedStyle(scope);
      ctx.font=[style.fontWeight,style.fontSize,style.fontFamily].join(' ');
      return {
        fits:dialog.scrollWidth<=dialog.clientWidth,
        readable:scope.clientWidth>=ctx.measureText(scope.selectedOptions[0].text).width+32,
        reachable:[...dialog.querySelectorAll('select')].filter(el=>el.getClientRects().length)
          .every(el=>el.getBoundingClientRect().height>=44)
      };
    });
    assert.deepEqual(layout,{fits:true,readable:true,reachable:true});
  };
  await checkPhoneForm();
  await screenshot(page,'phone-export');
  await current(page).locator('.wl-picker > summary').tap();
  await checkPhoneForm();
  const filter=current(page).getByLabel('Search export');
  await filter.fill('northern');
  await filter.press('Enter');
  assert.equal(await filter.isVisible(),true);
  await current(page).locator('.wl-picker > summary').tap();
  const md=await content(page);
  assert.match(md,/A northern crossing/);
  assert.doesNotMatch(md,/Lichens/);
  await menu(page,'Export content');
  await current(page).locator('[name=format]').selectOption('vtt');
  const vtt=await content(page);
  assert.match(vtt,/00:01:04\.000/);
  assert.match(vtt,/Lichens in the snow 🌲/);
  await menu(page,'Export content');
  const d=current(page);
  await d.getByLabel('Export only a caption excerpt').check();
  await checkPhoneForm();
  await d.getByLabel('Start time').fill('1:04');
  await d.getByLabel('End time').fill('64');
  assert.equal(await button(d,'Export').isDisabled(),true);
  await d.getByLabel('Start time').fill('0:15');
  assert.match(await d.locator('.wl-error').innerText(),/No caption lines/);
  await d.getByLabel('End time').fill('0:01:06');
  assert.equal(await d.locator('.wl-include').isVisible(),false);
  await screenshot(page,'phone-excerpt');
  const excerpt=await content(page);
  assert.match(excerpt,/t=64s\) Lichens in the snow 🌲/);
  assert.doesNotMatch(excerpt,/Weather|tundra|Scratchpad/);
  await remove(page,account);
});
