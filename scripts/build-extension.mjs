// Package only resources used at runtime. Never archive the working tree,
// which can include signed apps, .env.local, test profiles or backup files.
import {mkdir,readFile,writeFile,lstat} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {zipFiles} from '../apps/web/formats.mjs';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const dir=resolve(process.env.MVS_PACKAGE_DIR || join(root,'apps/dist'));
const read=name=>readFile(join(root,name),'utf8');
export const extensionModules=['exports','ui','formats','records','downloads'].map(name=>'apps/web/'+name+'.mjs');
export async function extensionPackage() {
  const manifest=JSON.parse(await read('manifest.json'));
  const worker=manifest.background.service_worker;
  const pages=[manifest.options_ui.page,manifest.side_panel.default_path,
    'summaries.html','watch.html','feed.html','watch-settings.html'];
  const paths=new Set([
    'manifest.json',worker,...pages,...Object.values(manifest.icons),...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap(group=>[...group.js,...(group.css||[])]),
    'scripts/youtube-summary.txt','scripts/youtube-chat.txt',
    ...extensionModules
  ]);
  for (const match of (await read(worker)).matchAll(/importScripts\(([^)]*)\)/g))
    for (const [,file] of match[1].matchAll(/["']([^"']+)["']/g)) paths.add(file);
  for (const page of pages)
    for (const [,file] of (await read(page)).matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["']/gi))
      paths.add(file);
  const entries=await Promise.all([...paths].sort().map(async name=>{
    if (!/^(?:manifest\.json|[\w-]+\.(?:js|css|html)|icons\/watchlater-\d+\.png|scripts\/youtube-(?:summary|chat)\.txt|apps\/web\/[\w-]+\.mjs)$/.test(name))
      throw Error('Unexpected resource '+name);
    const file=join(root,name);
    if (!(await lstat(file)).isFile()) throw Error('Expected a regular file at '+name);
    return [name,await readFile(file)];
  }));
  const bytes=Buffer.from(await zipFiles(entries).arrayBuffer());
  return {version:manifest.version,entries,bytes,sha256:createHash('sha256').update(bytes).digest('hex')};
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const {bytes,version,sha256}=await extensionPackage();
  const file=join(dir,'watchlater-chrome-'+version+'.zip');
  await mkdir(dir,{recursive:true});
  await writeFile(file,bytes,{flag:'wx'}).catch(async error=>{
    if (error.code!=='EEXIST' || !bytes.equals(await readFile(file))) throw error;
  });
  console.log(file+'\nSHA-256 '+sha256);
}
