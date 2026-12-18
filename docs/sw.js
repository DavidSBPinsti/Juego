const prefix='spikebeat-'+self.registration.scope+'-';
const current=prefix+'b5c273e84331a367';
const files=['index.html','manifest.webmanifest','icon-192.png','icon-512.png','maskable-512.png'];
const address=file=>new URL(file,self.registration.scope).href;
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(current);
  await cache.addAll(files.map(file=>new Request(address(file),{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  const names=await caches.keys();
  await Promise.all(names.filter(n=>n.startsWith(prefix)&&n!==current).map(n=>caches.delete(n)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  url.search='';
  const path=url.href===self.registration.scope?'index.html':files.find(file=>address(file)===url.href);
  if(!path)return;
  event.respondWith((async()=>{
    const cache=await caches.open(current);
    const copy=await cache.match(address(path));
    if(copy)return copy;
    const fresh=await fetch(address(path));
    if(fresh.ok)await cache.put(address(path),fresh.clone());
    return fresh;
  })());
});
