// build and files are generated from the public asset list in apps/build.mjs.
import {shareTarget} from './share-target.mjs';
const prefix='watchlater-static-', cacheName=prefix+build;
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(files.map(file=>new Request(file,{cache:'reload'})))));
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for (const key of await caches.keys()) if (key.startsWith(prefix) && key!==cacheName) await caches.delete(key);
    await clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if (url.origin===location.origin && url.pathname==='/share' && event.request.method==='POST') {
    event.respondWith(shareTarget(event.request));
    return;
  }
  const path=url.pathname==='/'?'/index.html':url.pathname;
  if (url.origin!==location.origin || event.request.method!=='GET' || !files.includes(path)) return;
  event.respondWith(caches.open(cacheName).then(async cache=>(await cache.match(path))||fetch(event.request)));
});
