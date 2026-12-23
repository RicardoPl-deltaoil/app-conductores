// Guarda la app en el celular para que abra sin señal. Las llamadas al servidor nunca se guardan.
var CACHE='operativa-v19';
var FILES=['./','index.html','operativa.js','actualizador.js','app.js','gps.js','config.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','vendor/leaflet/leaflet.js','vendor/leaflet/leaflet.css','produccion/index.html','produccion/config.js','produccion/logica.js','produccion/app.js','produccion/planta.css'];
self.addEventListener('install',function(e){e.waitUntil(caches.open(CACHE).then(function(c){return c.addAll(FILES);}).then(function(){return self.skipWaiting();}));});
self.addEventListener('activate',function(e){e.waitUntil(caches.keys().then(function(ks){// Otras apps del mismo dominio guardan sus cachés aquí: solo se borran las nuestras.
    return Promise.all(ks.filter(function(k){return k!==CACHE&&/^(despachos|operativa)-v\d+$/.test(k);}).map(function(k){return caches.delete(k);}));}).then(function(){return self.clients.claim();}));});
self.addEventListener('fetch',function(e){
  var u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==self.location.origin)return;
  // Red primero (para recibir actualizaciones); si no hay señal, la copia guardada.
  e.respondWith(fetch(e.request).then(function(r){var c=r.clone();caches.open(CACHE).then(function(x){x.put(e.request,c);});return r;}).catch(function(){return caches.open(CACHE).then(function(c){return c.match(e.request,{ignoreSearch:true}).then(function(r){return r||c.match('index.html');});});}));
});
