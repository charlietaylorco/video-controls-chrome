// Opt in only for the deployed release. Execute locally built launchers after
// checking their public downloads. Never execute code supplied by the network.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const execute=promisify(execFile);
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport}=require('@modelcontextprotocol/sdk/client/stdio.js');
const {open,device,login,remove,testAccount,button,current,menu,synced,origin}=require('./client.cjs');

test('both public launchers use the live account and honour the same grant and revocation',async t=>{
  if (origin!=='https://watchlater-library.charlie-36f.workers.dev') return t.skip('Deployment only.');
  assert.ok(process.env.WATCHLATER_BUILD_DIR,'Set WATCHLATER_BUILD_DIR to the deployed build.');
  async function verify(name) {
    const file=path.resolve(process.env.WATCHLATER_BUILD_DIR,'watchlater/apps/cloud/public',name);
    const res=await fetch(origin+'/'+name,{redirect:'error'});
    assert.equal(res.status,200);
    assert.ok((await fs.readFile(file)).equals(Buffer.from(await res.arrayBuffer())),name+' does not match the staged release.');
    return file;
  }
  const cli=await verify('watchlater.mjs'),mcp=await verify('watchlater-mcp.mjs');
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'watchlater-clients-'));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  const browser=await open(t),account=testAccount();
  const {page}=await device(t,browser);
  await login(page,account,true);
  const ids=['abcdefghijk','lmnopqrstuv'];
  for (const [index,id] of ids.entries()) {
    await page.click('#add');
    await page.fill('#url','https://youtu.be/'+id);
    await page.click('#url-form summary');
    await page.fill('#url-form textarea','0:01 The approach\n1:04 Ice on the ridge 🧊\n1:30 Home');
    await page.click('#url-form [type=submit]');
    await page.locator('#videos article').nth(index).waitFor();
    await synced(page);
  }
  await menu(page,'Agents & API');
  const dialog=current(page);
  await button(dialog,'New agent key').click();
  await dialog.getByLabel('Key name').fill('Launch test');
  await dialog.getByLabel('Transcripts',{exact:true}).check();
  await dialog.getByLabel('Confirm account password').fill(account.password);
  await button(dialog,'Create key').click();
  await dialog.getByText('Ready.',{exact:false}).waitFor();
  const env={WATCHLATER_TOKEN:await dialog.getByLabel('Agent key').inputValue()};
  await button(dialog,'Done').click();
  const run=(...args)=>execute(process.execPath,[cli,...args],{cwd,env,timeout:60000});
  const channels=JSON.parse((await run('list_channels','--limit','1','--all')).stdout).items;
  assert.equal(channels.length,1);
  assert.deepEqual(channels[0].videoIds.sort(),ids);
  await run('export_content','--format','md','--ids',ids[0],'--start','60','--end','90','--output','clip.md');
  const file=path.join(cwd,'clip.md');
  const text=await fs.readFile(file,'utf8');
  assert.match(text,/t=64s\) Ice on the ridge 🧊/);
  assert.doesNotMatch(text,/approach|Home/);
  assert.equal((await fs.stat(file)).mode & 0o077,0);
  const sdk=new Client({name:'watchlater-launch-test',version:'1.0'},{capabilities:{}});
  try {
    await sdk.connect(new StdioClientTransport({command:process.execPath,args:[mcp],env,cwd}));
    const {tools}=await sdk.listTools();
    assert.ok(tools.some(tool=>tool.name==='get_transcript'));
    assert.ok(!tools.some(tool=>tool.name==='get_notes'||tool.name.startsWith('propose_')));
    const query=()=>sdk.callTool({name:'search_transcripts',arguments:{query:'ridge'}});
    const result=await query();
    assert.deepEqual(result.structuredContent.items.map(item=>item.excerpts[0].seconds),[64,64]);
    const resource=await sdk.readResource({uri:'watchlater://library/videos/'+ids[0]+'/markdown'});
    assert.match(resource.contents[0].text,/Ice on the ridge 🧊/);
    await dialog.locator('details summary').filter({hasText:'Launch test'}).click();
    await button(dialog,'Revoke').click();
    await button(dialog,'Revoke key').click();
    await dialog.getByText('No active keys.').waitFor();
    await assert.rejects(run('get_access'),error=>error.code===1&&/401/.test(error.stderr));
    await assert.rejects(query(),error=>error.code===-32603);
  } finally {
    await sdk.close();
  }
  await remove(page,account);
});
