'use strict';
const VERSION='savely-offline-v6';
const APP_CACHE=VERSION+'-app';
const RUNTIME_CACHE=VERSION+'-runtime';
const APP_SHELL=['./index.html','./manifest.json','./icon-192.png','./icon-512.png','./savely-icon-192.png','./savely-icon-512.png','./badge-96.png'];
// Optional third-party files. If one is unavailable the app still installs.
const OPTIONAL_ASSETS=[
 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'
];

/* The app page, and the small start of it. The installed app opens with the small one, so Chrome's loading line is gone at once
   and the loading is shown in the logo. */
async function keep(response){
 const cache=await caches.open(APP_CACHE),text=await response.clone().text(),end=text.indexOf('<!--savely-small-page-ends-->');
 await cache.put('./index.html',response);
 if(end<0){await cache.delete('./small.html');return}
 const small=text.slice(0,end).replace('<head>','<head><script>window.SAVELY_SMALL=true</'+'script>')+'<script>window.SAVELY_SHELL?document.write(window.SAVELY_SHELL):location.replace(location.pathname+"?full"+location.hash)</'+'script></body></html>';
 await cache.put('./small.html',new Response(small,{headers:{'Content-Type':'text/html; charset=utf-8'}}));
}

self.addEventListener('install',event=>{
 event.waitUntil((async()=>{
  const cache=await caches.open(APP_CACHE);
  // One missing file must not stop the whole app from installing.
  await Promise.all(APP_SHELL.map(async url=>{
   try{const r=await fetch(new Request(url,{cache:'reload'}));if(r.ok)await (url==='./index.html'?keep(r):cache.put(url,r));}catch(_){}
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
 // Opening the app: newest version when online. On a slow or missing connection the saved copy opens instead of waiting,
 // and the newest version is kept for the next opening.
 if(request.mode==='navigate'){
  const page=url.pathname.endsWith('/')||url.pathname.endsWith('/index.html');
  event.respondWith((async()=>{
   if(page&&request.destination!=='iframe'&&!url.searchParams.has('full')){
    const small=await caches.match('./small.html');
    if(small&&(await recall().catch(()=>({}))).app)return small;
   }
   const saved=page?await caches.match('./index.html'):null;
   const network=fetch(request).then(response=>{
    if(response&&response.ok&&page){const copy=response.clone();event.waitUntil(keep(copy).catch(()=>{}));}
    return response;
   }).catch(()=>null);
   event.waitUntil(network);
   const first=await Promise.race([network,...(saved?[new Promise(done=>setTimeout(done,1800,null))]:[])]);
   if(first&&(first.ok||!saved))return first;
   return saved||new Response('Open Savely once while online, then try again.',{status:503,headers:{'Content-Type':'text/plain'}});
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

/* ---- Notifications ---- */
const DAY_TAG='savely-daily-interest',UPDATE_TAG='savely-app-update';
let notes=Promise.resolve();
const queue=work=>(notes=notes.then(work,work).catch(()=>{}));
function memory(mode,work){
 return new Promise((ok,no)=>{const open=indexedDB.open('savely-notify',1);open.onupgradeneeded=()=>open.result.createObjectStore('kv');open.onerror=()=>no(open.error);
  open.onsuccess=()=>{const db=open.result,tx=db.transaction('kv',mode),req=work(tx.objectStore('kv'));tx.oncomplete=()=>{db.close();ok(req&&req.result)};tx.onabort=tx.onerror=()=>{db.close();no(tx.error)}}});
}
const recall=async()=>(await memory('readonly',s=>s.get('state')))||{};
const remember=async change=>{const state=Object.assign(await recall(),change);await memory('readwrite',s=>s.put(state,'state'));return state};
const money=n=>'₱'+Number(n).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2});
const localDay=(zone,at=Date.now())=>new Intl.DateTimeFormat('en-CA',{timeZone:zone||'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(at);
const localHour=zone=>Number(new Intl.DateTimeFormat('en-GB',{timeZone:zone||'Asia/Manila',hour:'2-digit',hourCycle:'h23'}).format(Date.now()));
const shift=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
const pretty=day=>new Date(day+'T00:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
async function show(title,body,tag,data,zone){
 if(self.Notification&&Notification.permission!=='granted')return;
 const hour=localHour(zone);
 await self.registration.showNotification(title,{body,tag,data,icon:'./savely-icon-192.png',badge:'./badge-96.png',silent:hour>=22||hour<7,renotify:true});
}
function interestNote(banks,first,last,sure){
 const list=Object.entries(banks).sort((a,b)=>b[1]-a[1]),total=list.reduce((t,x)=>t+x[1],0);if(total<.005)return null;
 const shown=list.filter(x=>x[1]>=.005),names=shown.slice(0,4).map(x=>x[0]+' '+money(x[1])).join(' · ')+(shown.length>4?' · and '+(shown.length-4)+' more':'');
 const when=first===last?pretty(last):pretty(first)+' to '+pretty(last);
 return {title:money(total)+(sure?' interest added':' interest earned'),body:names+'\n'+(sure?'For '+when:'For '+when+'. Open Savely to add it to your records.')};
}
/* Days the app has already recorded. */
async function recorded(days,zone){
 const state=await recall();if(!state.daily)return;
 const fresh=Object.keys(days).filter(d=>!state.last||d>state.last).sort();if(!fresh.length)return;
 const banks={};fresh.forEach(d=>Object.entries(days[d]).forEach(([name,v])=>banks[name]=(banks[name]||0)+v));
 await remember({last:fresh[fresh.length-1]});
 const n=interestNote(banks,fresh[0],fresh[fresh.length-1],true);if(n)await show(n.title,n.body,DAY_TAG,{to:'interest'},zone);
}
/* Checked while the app is closed: same rates and balances as the last time it was open. */
async function unrecorded(){
 const state=await recall();if(!state.daily||!state.last||!(state.plan||[]).length)return;
 const yesterday=shift(localDay(state.zone),-1),days=Math.min(60,Math.round((Date.parse(yesterday)-Date.parse(state.last))/864e5));if(!(days>0))return;
 const banks={};state.plan.forEach(([name,v])=>banks[name]=(banks[name]||0)+v*days);
 await remember({last:yesterday});
 const n=interestNote(banks,shift(state.last,1),yesterday,false);if(n)await show(n.title,n.body,DAY_TAG,{to:'interest'},state.zone);
}
async function whatsNew(){
 try{const stop=new AbortController(),t=setTimeout(()=>stop.abort(),5000);const r=await fetch('https://api.github.com/repos/savelymanage/Savely/commits?per_page=1',{signal:stop.signal});clearTimeout(t);
  return String((await r.json())[0].commit.message).split('\n')[0].trim().slice(0,140)}catch(_){return ''}
}
/* Each version is announced once, whether it was found by a check or by opening the app. */
async function announce(build,opened){
 if(!build)return;const state=await recall(),known=state.builds||[];if(known.includes(build))return;
 await remember({builds:known.concat(build).slice(-20)});
 if(!known.length||!state.updates)return;
 const news=await whatsNew();
 await show(opened?'Savely was updated':'A new version of Savely is ready',news||(opened?'Tap to see what changed.':'Tap to update and see what changed.'),UPDATE_TAG,{to:'updates',build},state.zone);
}
async function checkForUpdate(){
 const state=await recall();if(!state.updates)return;
 const cache=await caches.open(APP_CACHE),saved=await cache.match('./index.html'),tag=r=>((r&&r.headers.get('etag'))||'').replace(/^W\//,'');
 const head=await fetch('./index.html',{method:'HEAD',cache:'no-store'});if(!head.ok||(tag(saved)&&tag(saved)===tag(head)))return;
 const fresh=await fetch('./index.html',{cache:'no-store'});if(!fresh.ok)return;
 const text=await fresh.clone().text(),found=text.match(/<meta name="savely-build" content="([^"]+)"/);
 await keep(fresh);
 if(found)await announce(found[1],false);
}
self.addEventListener('message',event=>{
 const m=event.data||{};if(!/^savely-/.test(m.type||''))return;
 event.waitUntil(queue(async()=>{
  if(m.type==='savely-setup'){
   const state=await remember(Object.assign({daily:!!m.daily,updates:!!m.updates,zone:m.zone},m.app?{app:true}:{}));
   if(m.hello==='daily'){
    /* Just turned on: say so, and start counting from today. */
    const days=Object.keys(m.now.days).sort(),latest=days[days.length-1],yesterday=shift(localDay(m.zone),-1);
    await remember({last:latest&&latest>yesterday?latest:yesterday,plan:m.now.plan});
    const a=latest&&interestNote(m.now.days[latest],latest,latest,true);
    await show('Daily interest is on',a?'You will see it like this: '+a.title+' for '+pretty(latest)+'.':'You will hear from Savely when interest is added.',DAY_TAG,{to:'interest'},m.zone);
   }
   if(m.hello==='updates'){await remember({builds:[...new Set((state.builds||[]).concat(m.build||[]))]});await show('App updates are on','You will hear from Savely when there is a new version.',UPDATE_TAG,{to:'updates',build:m.build},m.zone)}
   if(m.opened)await announce(m.build,true);
  }
  if(m.type==='savely-interest'){await remember({daily:true,plan:m.plan,zone:m.zone});await recorded(m.days||{},m.zone)}
  if(m.type==='savely-check')await checkForUpdate();
 }));
});
self.addEventListener('periodicsync',event=>{if(event.tag==='savely-daily')event.waitUntil(queue(unrecorded).then(()=>queue(checkForUpdate)))});
self.addEventListener('notificationclick',event=>{
 event.notification.close();const d=event.notification.data||{};
 event.waitUntil((async()=>{
  const open=await self.clients.matchAll({type:'window',includeUncontrolled:true}),mine=open.filter(c=>c.url.startsWith(self.registration.scope));
  if(mine.length){mine.forEach(c=>c.postMessage({type:'savely-go',to:d.to,build:d.build}));const top=mine.find(c=>c.frameType==='top-level')||mine[0];try{await top.focus();return}catch(_){}}
  await self.clients.openWindow('./index.html?go='+encodeURIComponent(d.to||''));
 })());
});
/* Sent by GitHub the moment a new version is online, also while Savely is closed. */
async function pushed(m){
 const state=await remember({pushed:Date.now()});(await self.clients.matchAll({type:'window',includeUncontrolled:true})).forEach(c=>c.postMessage({type:'savely-pushed'}));if(!state.updates)return;
 if(m.type==='test'){await show('Update notifications are working','You will hear about the next update as soon as it is uploaded.',UPDATE_TAG,{to:'updates'},state.zone);return}
 const known=state.builds||[];if(m.build&&known.includes(m.build))return;
 if(m.build)await remember({builds:known.concat(m.build).slice(-20)});
 await show('A new version of Savely is ready',String(m.news||'').slice(0,140)||'Tap to update and see what changed.',UPDATE_TAG,{to:'updates',build:m.build},state.zone);
 /* Have it ready before it is opened. The website can need a few seconds to hand out the new page. */
 for(let go=0;go<4;go++){
  try{const fresh=await fetch('./index.html',{cache:'no-store'});if(fresh.ok&&(!m.build||(await fresh.clone().text()).includes('<meta name="savely-build" content="'+m.build+'"'))){await keep(fresh);return}}catch(_){}
  await new Promise(ok=>setTimeout(ok,4000));
 }
}
self.addEventListener('push',event=>{let m={};try{m=event.data.json()||{}}catch(_){}event.waitUntil(queue(()=>pushed(m)))});
