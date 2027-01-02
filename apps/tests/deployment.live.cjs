// Run only after deploying the staged release. No login, API writes or
// third-party requests. A browser must be able to cache one coherent release.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const origin='https://watchlater-library.charlie-36f.workers.dev';
const player=origin.replace('watchlater-library.','watchlater-player.');

test('the deployed app and isolated player match the staged files and offline release',async t=>{
  if (process.env.WATCHLATER_ORIGIN!==origin) return t.skip('Set WATCHLATER_ORIGIN to the deployment.');
  assert.ok(process.env.WATCHLATER_BUILD_DIR,'Point WATCHLATER_BUILD_DIR at the staged production build.');
  const apps=path.join(process.env.WATCHLATER_BUILD_DIR,'watchlater','apps');
  const read=(name,file)=>fs.readFile(path.join(apps,name,'public',file));
  assert.ok((await read('cloud','player-origin.mjs')).toString().includes(player),'Build with the production player origin.');
  const sw=await read('cloud','sw.js');
  const [,revision,paths]=sw.toString().match(/^const build = "([\da-f]{16})", files = (\[.*?\]);/);
  const files=JSON.parse(paths);
  assert.equal(new Set(files).size,files.length);
  assert.ok(files.includes('/index.html')&&files.includes('/summaries-screen.js')&&files.includes('/app.mjs'));
  async function verify(host,url,file=url) {
    const response=await fetch(host+url,{redirect:'error',signal:AbortSignal.timeout(20000)});
    const actual=Buffer.from(await response.arrayBuffer());
    assert.equal(response.status,200,url);
    assert.ok((await read(host===origin?'cloud':'player',file)).equals(actual),'Unexpected release at '+host+url);
    assert.equal(response.headers.get('x-content-type-options'),'nosniff',url);
    const policy=response.headers.get('content-security-policy')||'';
    assert.match(policy,/script-src 'self'/,url);
    if (host===origin) assert.equal(response.headers.get('x-frame-options'),'DENY',url);
    else assert.ok(policy.includes('frame-ancestors '+origin),url);
    if (/\.m?js$/.test(url)) assert.match(response.headers.get('content-type'),/javascript/,url);
    return actual;
  }
  const hash=createHash('sha256');
  for (const file of files) {
    assert.match(file,/^\/[\w./-]+$/);
    assert.ok(!file.includes('..')&&!/^\/(api|oauth|v1|mcp)(\/|$)/.test(file));
    hash.update(file).update(await verify(origin,file));
  }
  assert.equal(hash.digest('hex').slice(0,16),revision);
  await verify(origin,'/sw.js');
  await verify(origin,'/','/index.html');
  await verify(player,'/','/index.html');
  await verify(player,'/player.js');
  await verify(player,'/watch-session.js');
  t.diagnostic('Checked '+files.length+' offline assets, both entry points, service worker and player scripts.');
});
