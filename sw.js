'use strict';
const VERSION='savely-offline-v3';
const APP_CACHE=VERSION+'-app';
const RUNTIME_CACHE=VERSION+'-runtime';
const APP_SHELL=['./index.html','./manifest.json','./icon-192.png','./icon-512.png'];
// Optional third-party files. If one is unavailable the app still installs.
const OPTIONAL_ASSETS=[
 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'
];

self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(APP_CACHE);
  // One missing file must not stop the whole app from installing.
  await Promise.all(APP_SHELL.map(async url=>{
   try{const r=await fetch(new Request(url,{cache:'reload'}));if(r.ok)await cache.put(url,r);}catch(_){}
  }));
  const runtime=await caches.open(RUNTIME_CACHE);
  await Promise.all(OPTIONAL_ASSETS.map(async url=>{
   try{const r=await fetch(new Request(url,{mode:'cors',cache:'reload'}));if(r.ok)await runtime.put(url,r);}catch(_){}
  }));
  await self.skipWaiting();
 })());
});

self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(key=>key.startsWith('savely-offline-')&&!key.startsWith(VERSION)).map(key=>caches.delete(key)));
  await self.clients.claim();
 })());
});

self.addEventListener('fetch',event=>{
 const request=event.request;
 if(request.method!=='GET')return;
 const url=new URL(request.url);
 // Opening the app: newest version when online, saved copy when offline.
 if(request.mode==='navigate'){
  event.respondWith((async()=>{
   try{
    const response=await fetch(request);
    const page=url.pathname.endsWith('/')||url.pathname.endsWith('/index.html');
    if(response&&response.ok&&page){const copy=response.clone();event.waitUntil(caches.open(APP_CACHE).then(c=>c.put('./index.html',copy)));}
    return response;
   }catch(_){
    return (await caches.match('./index.html'))||new Response('Open Savely once while online, then try again.',{status:503,headers:{'Content-Type':'text/plain'}});
   }
  })());
  return;
 }
 // The app's own small files.
 if(url.origin===self.location.origin){
  event.respondWith((async()=>{
   const cached=await caches.match(request);
   if(cached)return cached;
   try{
    const response=await fetch(request);
    if(response&&response.ok){const cache=await caches.open(APP_CACHE);await cache.put(request,response.clone());}
    return response;
   }catch(_){return new Response('',{status:504,statusText:'Offline asset unavailable'});}
  })());
  return;
 }
 // Outside static files only. Account and money data is never cached here.
 const isStatic=/\.(?:js|css|woff2?|ttf|otf|svg|png|jpg|jpeg|webp)$/i.test(url.pathname)||url.hostname==='fonts.googleapis.com'||url.hostname==='fonts.gstatic.com';
 if(isStatic){
  event.respondWith((async()=>{
   const cache=await caches.open(RUNTIME_CACHE),cached=await cache.match(request);
   if(cached)return cached;
   try{const response=await fetch(request);if(response&&response.ok)await cache.put(request,response.clone());return response;}
   catch(_){return new Response('',{status:504,statusText:'Offline resource unavailable'});}
  })());
 }
});
