const {test}=require('node:test');
const assert=require('node:assert/strict');
const {open,device,login,remove,testAccount,button,synced}=require('./client.cjs');

test('web queue filters intersect lists and categories without changing the saved order',async t=>{
  const account=testAccount(),browser=await open(t);
  const {page}=await device(t,browser);
  await login(page,account,true);
  const ids=['abcdefghijk','lmnopqrstuv','wxyz1234567'];
  await page.evaluate(async ids=>{
    const {runtime,storage}=Watchlater.browser;
    const queue=[];
    for (const [i,id] of ids.entries()) {
      const pageUrl='https://www.youtube.com/watch?v='+id;
      await runtime.sendMessage({type:'luna-add',pageUrl,saveOnly:true,title:'Queue example '+i});
      const {items}=await runtime.sendMessage({type:'luna-list'});
      const {job,savedAt}=items.find(item=>item.id===id);
      await runtime.sendMessage({type:'luna-topic',pageUrl,job,topic:i===2?'science':'design'});
      if (i!==1) await runtime.sendMessage({type:'luna-membership',pageUrl,job,listId:'shortlist',add:true});
      queue.push({id,savedAt});
    }
    await storage.local.set({summariesQueue:queue});
  },ids);
  await synced(page);
  await page.click('#queue-toggle');
  const queue=page.locator('#play-queue');
  const order=()=>queue.locator('#up-next li[data-key]').evaluateAll(rows=>rows.map(row=>row.dataset.key));
  await queue.locator('#up-next li[data-key]').nth(2).waitFor();
  assert.deepEqual(await order(),ids);
  await button(queue,'Filter queue').click();
  const panel=queue.getByRole('dialog',{name:'Queue filters'});
  await panel.getByLabel('Design',{exact:true}).check();
  assert.deepEqual(await order(),ids.slice(0,2));
  await panel.getByLabel('Shortlist',{exact:true}).check();
  assert.deepEqual(await order(),[ids[0]]);
  await panel.getByLabel('Science',{exact:true}).check();
  await button(panel,'Done').click();
  assert.deepEqual(await order(),[ids[0],ids[2]]);
  await button(queue,'Remove list filter · Shortlist').click();
  assert.deepEqual(await order(),ids);
  await button(queue,'Filter queue').click();
  await button(panel,'Clear all').click();
  await button(panel,'Done').click();
  assert.equal(await queue.locator('.queue-filter-pill').count(),0);
  assert.deepEqual(await order(),ids);
  await remove(page,account);
});
