const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const backup=require('../../backup.js');
const {install,seed,snapshot}=require('../../tests/backup-fixture.cjs');
const {open,device,login,remove,testAccount,button,menu,synced,screenshot,current}=require('./client.cjs');

test('extension → encrypted account → new device → fresh extension retains every raw record',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'watchlater-transfer-'));
  try {
    const password='A different password 🧊';
    const source=await install(t,path.join(dir,'source'));
    await seed(source);
    const expected=await snapshot(source.page);
    await button(source.page,'Export backup').click();
    await source.page.fill('#backup-password',password);
    await source.page.fill('#backup-repeat',password);
    const [file]=await Promise.all([source.page.waitForEvent('download'),button(source.page,'Download backup').click()]);
    const original=path.join(dir,'original.mvsbackup');
    await file.saveAs(original);
    await source.context.close();

    const browser=await open(t),account=testAccount();
    const a=await device(t,browser);
    await login(a.page,account,true);
    await a.page.click('#start');
    const preview=current(a.page);
    await preview.locator('input[type=file]').setInputFiles(original);
    await preview.locator('input[type=password]').fill('wrong-file-password');
    await button(preview,'Preview backup').click();
    await preview.locator('.wl-error:not(:empty)').waitFor();
    assert.match(await preview.locator('.wl-error').innerText(),/password/);
    assert.equal(a.calls.includes('write'),false);
    await preview.locator('input[type=password]').fill(password);
    await button(preview,'Preview backup').click();
    await button(preview,'Restore to account').waitFor();
    assert.deepEqual(await preview.locator('dd').allTextContents(),['1','1','1','1','1','1']);
    assert.equal(a.calls.includes('write'),false);
    await screenshot(a.page,'restore-preview');
    await button(preview,'Restore to account').click();
    await a.page.locator('#videos article').first().waitFor();
    await synced(a.page);
    await screenshot(a.page,'restored');
    assert.match(await a.page.locator('#videos').innerText(),/A portable library/);
    assert.deepEqual(a.calls.filter(op=>['reader','raindrop','chat','generate','captions','metadata'].includes(op)),[]);
    await a.context.close();

    const b=await device(t,browser,{mobile:true,width:390,height:844});
    await login(b.page,account);
    await b.page.waitForSelector('#videos article');
    await screenshot(b.page,'phone-restored');
    assert.equal(await b.page.evaluate(()=>document.documentElement.scrollWidth),390);
    await menu(b.page,'Export backup');
    const output=current(b.page);
    await output.locator('input[type=password]').first().fill(password);
    await output.locator('input[type=password]').last().fill(password);
    const [result]=await Promise.all([b.page.waitForEvent('download'),button(output,'Export backup').click()]);
    const returned=path.join(dir,'returned.mvsbackup');
    await result.saveAs(returned);
    assert.doesNotMatch(fs.readFileSync(returned,'utf8'),/Moraine|A portable library|offline-reader-token/);
    const target=await install(t,path.join(dir,'restored'));
    await button(target.page,'Restore backup').click();
    await target.page.locator('#backup-file').setInputFiles(returned);
    await target.page.fill('#backup-password',password);
    await button(target.page,'Check backup').click();
    await button(target.page,'Restore and replace').click();
    await target.page.getByText('Backup restored',{exact:true}).waitFor();
    const actual=await snapshot(target.page);
    await remove(b.page,account);
    assert.deepEqual(actual,expected);
  } finally {t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));}
});

test('web keys are optional in encrypted files and require a second choice before restoring',async t=>{
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser);
  const password='separate recovery passphrase',token='synthetic-provider-key';
  const d=current(page);
  await login(page,account,true);
  await menu(page,'Web connections');
  await d.getByLabel('OpenAI API key').fill(token);
  await d.getByLabel('Translate captions before summarising').check();
  await button(d,'Save connections').click();
  await page.getByRole('dialog',{name:'Web connections'}).waitFor({state:'hidden'});
  const accountMenu=page.locator('.wl-menu');
  async function file(include) {
    await accountMenu.getByText('Export backup').click();
    const web=d.getByLabel('Include web provider keys');
    assert.equal(await web.isChecked(),false);
    if (include) await web.check();
    await d.getByLabel('Backup password',{exact:true}).fill(password);
    await d.getByLabel('Repeat backup password').fill(password);
    const [download]=await Promise.all([page.waitForEvent('download'),button(d,'Export backup').click()]);
    const buffer=fs.readFileSync(await download.path());
    assert.ok(!buffer.includes(token));
    await button(d,'Done').click();
    return {buffer,web:(await backup.decrypt(new Blob([buffer]),password)).web};
  }
  assert.deepEqual((await file(false)).web,{translateCaptions:true});
  const saved=await file(true);
  assert.deepEqual(saved.web,{translateCaptions:true,keys:{openai:token}});
  await remove(page,account);

  const restored=testAccount();
  await login(page,restored,true);
  await page.locator('#start').click();
  await d.locator('input[type=file]').setInputFiles({
    name:'Recovery.mvsbackup',mimeType:'application/octet-stream',buffer:saved.buffer
  });
  await d.locator('input[type=password]').fill(password);
  await button(d,'Preview backup').click();
  const replace=d.getByLabel('Replace web provider keys from this file');
  assert.equal(await replace.isChecked(),false);
  assert.equal(await d.getByText(token).count(),0);
  await replace.check();
  await button(d,'Restore to account').click();
  await page.getByText(/Backup restored/).first().waitFor();
  await synced(page);
  await menu(page,'Web connections');
  await d.locator('input[placeholder^=Saved]').waitFor();
  assert.equal(await d.getByLabel('Translate captions before summarising').isChecked(),true);
  assert.equal(await d.getByLabel('OpenAI API key').inputValue(),'');
  await remove(page,restored);
});
