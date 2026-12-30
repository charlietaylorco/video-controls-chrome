const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {install,seed,snapshot}=require('../../tests/backup-fixture.cjs');
const {button}=require('./client.cjs');

async function exportChrome(t,folder,password,customize) {
  const source=await install(t,path.join(folder,'source'));
  await seed(source);
  if (customize) await customize(source);
  const expected=await snapshot(source.page);
  await button(source.page,'Export backup').click();
  await source.page.fill('#backup-password',password);
  await source.page.fill('#backup-repeat',password);
  const [file]=await Promise.all([source.page.waitForEvent('download'),button(source.page,'Download backup').click()]);
  const original=path.join(folder,'original.mvsbackup');
  await file.saveAs(original);
  await source.context.close();
  return {original,expected};
}

async function restoreChrome(t,folder,password) {
  const file=path.join(folder,'returned.mvsbackup');
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/Moraine|A portable library|offline-reader-token/);
  const target=await install(t,path.join(folder,'restored'));
  await button(target.page,'Restore backup').click();
  await target.page.locator('#backup-file').setInputFiles(file);
  await target.page.fill('#backup-password',password);
  await button(target.page,'Check backup').click();
  await button(target.page,'Restore and replace').click();
  await target.page.getByText('Backup restored',{exact:true}).waitFor();
  return snapshot(target.page);
}

module.exports={exportChrome,restoreChrome};
