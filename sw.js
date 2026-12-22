const V="e6a706b7",PV="photos-187a0ec1",SHELL=["./","index.html","style.css","app.js","data/recipes.json","data/eatout.json","data/foods.json","data/ingredients.json","manifest.webmanifest","icon-192.png"];
self.addEventListener("install",e=>e.waitUntil(caches.open("app-"+V).then(c=>c.addAll(SHELL.map(u=>new Request(u,{cache:"reload"})))).then(()=>skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n!=="app-"+V&&n!==PV).map(n=>caches.delete(n)))).then(()=>clients.claim())));
self.addEventListener("fetch",e=>{if(e.request.method!=="GET")return;const p=e.request.url.includes("/photos/")||/fonts\.g/.test(e.request.url);
e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(h=>h||fetch(e.request).then(r=>{if(r.ok||r.type==="opaque"){const c=r.clone();caches.open(p?PV:"app-"+V).then(s=>s.put(e.request,c))}return r})))});
