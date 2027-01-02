const {test}=require('node:test');
const assert=require('node:assert/strict');
const {open,device,login,remove,testAccount,button,current,origin,localTLS,menu,synced}=require('./client.cjs');

test('REST proposals require a decision, are idempotent and use the live library, queue and takeaways',async t=>{
  const browser=await open(t),account=testAccount();
  let generations=0;
  const {page}=await device(t,browser,{setup:ctx=>ctx.route('**/api/generate',route=>{
    generations++;
    return route.fulfill({json:{summary:'- Cold water sinks.',topic:'Science'}});
  })});
  await login(page,account,true);
  await menu(page,'Web connections');
  await current(page).getByLabel('OpenAI API key').fill('synthetic-no-network');
  await button(current(page),'Save connections').click();
  await page.getByRole('dialog',{name:'Web connections'}).waitFor({state:'hidden'});
  await button(current(page),'Close').click();

  const id='abcdefghijk',more='gfedcba4321';
  const item='/v1/videos/'+id;
  await page.click('#add');
  await page.fill('#url','https://youtu.be/'+id);
  await page.click('#url-form summary');
  await page.fill('#url-form textarea','0:10 A lake\n0:20 Cold water sinks.');
  await page.getByLabel('Generate a summary',{exact:true}).check();
  await page.click('#url-form [type=submit]');
  await page.locator('#videos .summary-text').filter({hasText:'Cold water sinks.'}).waitFor();
  await synced(page);

  await menu(page,'Agents & API');
  const dialog=current(page);
  await button(dialog,'New agent key').click();
  await dialog.getByLabel('Key name').fill('Library assistant');
  await dialog.locator('summary').click();
  assert.equal(await dialog.locator('input[value="lists:write"]').isDisabled(),true);
  for(const name of ['lists','takeaways','videos:write','queue:write','takeaways:write','lists:write'])
    await dialog.locator('input[value="'+name+'"]').check();
  await dialog.getByLabel('Confirm account password').fill(account.password);
  await button(dialog,'Create key').click();
  await dialog.getByText('Ready.',{exact:false}).waitFor();
  const token=await dialog.getByLabel('Agent key').inputValue();
  const api=await require(process.env.PLAYWRIGHT_MODULE||'playwright').request.newContext({
    baseURL:origin,ignoreHTTPSErrors:localTLS,extraHTTPHeaders:{Authorization:'Bearer '+token}
  });
  t.after(()=>api.dispose());
  await button(dialog,'Done').click();
  const get=async url=>(await api.get(url)).json();
  async function propose(path,data,requestKey) {
    const end=Date.now()+10000;
    while(!(await get('/v1/access')).current){
      if(Date.now()>end) assert.fail('Agent view did not catch up with the library');
      await page.waitForTimeout(200);
    }
    const res=await api.fetch(path,{method:path===item?'PATCH':'POST',headers:{'Idempotency-Key':requestKey},data});
    assert.equal(res.status(),202,await res.text());
    return res.json();
  }
  async function decide(receipt,accept,pattern) {
    assert.equal(receipt.state,'pending');
    await button(dialog,'Review requests').click();
    await button(dialog,'Review').click();
    await button(dialog,'Approve change').waitFor();
    assert.match(await dialog.innerText(),pattern);
    await button(dialog,accept?'Approve change':'Decline').click();
    await dialog.getByText('No requests to review.').waitFor();
    await button(dialog,'Close').click();
    await synced(page);
    assert.equal((await get('/v1/requests/'+receipt.id)).state,accept?'accepted':'declined');
  }
  const library=()=>page.evaluate(()=>Watchlater.browser.runtime.sendMessage({type:'luna-list'}));
  const update={watched:true,archived:true,rating:'useful'};
  const receipt=await propose(item,update,'bulk-edit-1');
  assert.equal((await propose(item,update,'bulk-edit-1')).id,receipt.id);
  assert.equal(!!(await library()).items[0].watched,false);
  await decide(receipt,true,/Mark watched.*Archive.*useful/);
  assert.equal((await propose(item,update,'bulk-edit-1')).state,'accepted');
  const video=(await get(item)).video;
  for(const [key,value] of Object.entries(update)) assert.equal(video[key],value);
  await decide(await propose(item,{watched:false},'undo-edit-1'),false,/Mark unwatched/);
  assert.equal((await library()).items[0].watched,true);

  const text='Check the lake temperature.';
  await decide(await propose('/v1/takeaways',{id,text},'idea-1'),true,/Check the lake/);
  assert.equal((await library()).takeaways[0].text,text);
  await decide(await propose('/v1/videos',{url:'https://youtu.be/'+more,title:'Lake study'},'add-1'),true,/Lake study/);
  const second=(await library()).items.find(row=>row.id===more);
  assert.equal(second.title,'Lake study');
  assert.equal(second.status,'saved');
  assert.equal(generations,1);

  const lists=await get('/v1/lists/catalog');
  assert.deepEqual(lists.items,[{id:'shortlist',name:'Shortlist',hidden:false}]);
  const path='/v1/videos/'+more+'/lists';
  await decide(await propose(path,{listId:'shortlist',add:true},'list-1'),true,/Add to list\s+Shortlist/);
  assert.deepEqual((await library()).items.find(row=>row.id===more).lists,['shortlist']);
  await decide(await propose(path,{listId:'shortlist',add:false},'list-2'),false,/Remove from list\s+Shortlist/);
  assert.deepEqual((await library()).items.find(row=>row.id===more).lists,['shortlist']);
  await decide(await propose(path,{listId:'shortlist',add:false},'list-3'),true,/Remove from list/);
  assert.deepEqual((await library()).items.find(row=>row.id===more).lists,[]);

  await decide(await propose('/v1/queue',{id:more,position:'first'},'queue-1'),true,/front of the queue/);
  const queued=()=>page.evaluate(async()=>(await Watchlater.browser.storage.local.get('summariesQueue')).summariesQueue);
  assert.equal((await queued())[0].id,more);
  await decide(await propose('/v1/queue',{id:more,position:'remove'},'queue-2'),true,/Remove from the queue/);
  assert.deepEqual(await queued(),[]);
  await remove(page,account);
});
