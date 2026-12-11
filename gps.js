/* Recorrido GPS · solo en la app nativa de Android (Capacitor).
   Al tocar "Iniciar ruta" empieza a guardar la ubicación aunque la app quede en segundo plano
   (Android muestra la notificación "Ruta en curso"). Los puntos se guardan en el celular y se
   envían en lotes; sin señal se acumulan y salen cuando vuelve la conexión.
   Se detiene sola cuando el conductor ya no tiene servicios programados o en ruta, al cambiar
   de día, al cerrar sesión, o con el botón "Terminar jornada". */
(function(){
'use strict';
var K={st:'dp_gps_estado',q:'dp_gps_cola',last:'dp_gps_envio'};
var C=window.Capacitor,nativo=!!(C&&C.isNativePlatform&&C.isNativePlatform());
// Se llama al puente nativo de Capacitor directamente (la app no usa empaquetador de JavaScript).
var BG=nativo?{
  addWatcher:function(o,cb){return Promise.resolve(C.nativeCallback('BackgroundGeolocation','addWatcher',o,cb));},
  removeWatcher:function(o){return C.nativePromise('BackgroundGeolocation','removeWatcher',o);},
  openSettings:function(){return C.nativePromise('BackgroundGeolocation','openSettings',{});}
}:null;
function plugin(n){return nativo&&C.isPluginAvailable&&C.isPluginAvailable(n);}
var watcher=null,enviando=false,ultimo=null,info={tomados:0,ultPunto:0,ultEnvio:0,error:''};
function hm(ms){return ms?new Date(ms).toLocaleTimeString('es-CO',{hour:'2-digit',minute:'2-digit'}):'';}
function get(k,d){try{var v=localStorage.getItem(k);return v?JSON.parse(v):d;}catch(e){return d;}}
function set(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}
function hoy(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function ses(){return get('dp_session',null);}
function bar(){
  var b=document.getElementById('gpsBar');if(!b)return;var st=get(K.st,null),on=!!(watcher&&st&&st.activo);
  b.hidden=!on;if(!on)return;
  var n=get(K.q,[]).length,t;
  if(info.error)t='Ruta en curso, pero hay un problema con el GPS: '+info.error;
  else if(!info.ultPunto)t='Ruta en curso: esperando señal GPS…';
  else t='Ruta en curso. Último punto '+hm(info.ultPunto)+(info.ultEnvio?' · enviado '+hm(info.ultEnvio):'')+(n?' · '+n+' por enviar':'')+'.';
  b.querySelector('span').textContent=t;
}
function enviarNativo(body){
  if(!plugin('CapacitorHttp'))return Promise.reject(new Error('sin http nativo'));
  return C.nativePromise('CapacitorHttp','request',{url:CONFIG.API_URL,method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},data:JSON.stringify(body),dataType:'text',connectTimeout:30000,readTimeout:45000}).then(function(r){
    var d=r.data;if(typeof d==='string'){try{d=JSON.parse(d);}catch(e){throw new Error('respuesta inválida');}}
    if(!d||!d.ok)throw new Error(d&&d.error||'error del servidor');return d.data;});
}
function enviarFetch(body){
  return fetch(CONFIG.API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(body),redirect:'follow',credentials:'omit',cache:'no-store'})
    .then(function(r){return r.json();}).then(function(d){if(!d||!d.ok)throw new Error(d&&d.error||'error del servidor');return d.data;});
}
function flush(forzar){
  var s=ses(),q=get(K.q,[]);if(enviando||!q.length||!s||!s.token||!window.CONFIG)return Promise.resolve();
  var viejo=Date.now()/1000-q[0][0];if(!forzar&&info.ultEnvio&&q.length<10&&viejo<60)return Promise.resolve();
  enviando=true;var lote=q.slice(0,500),body={a:'rpc',token:s.token,fn:'despGps',args:[lote]};
  return enviarNativo(body).catch(function(e){if(/SESION|CAMBIO_CONTRASENA|no permitida|permiso/i.test(e.message))throw e;return enviarFetch(body);})
    .then(function(){var r=get(K.q,[]);set(K.q,r.slice(lote.length));info.ultEnvio=Date.now();set(K.last,info.ultEnvio);if(/servidor/.test(info.error))info.error='';})
    .catch(function(e){if(navigator.onLine)info.error='no se pudo enviar al servidor ('+(e&&e.message||e)+').';}).then(function(){enviando=false;bar();});
}
function punto(l){
  if(!l||!isFinite(l.latitude)||!isFinite(l.longitude))return;
  var t=Math.round((l.time||Date.now())/1000);if(ultimo&&t<=ultimo)return;ultimo=t;info.tomados++;info.ultPunto=Date.now();if(!/servidor/.test(info.error))info.error='';
  var q=get(K.q,[]);q.push([t,Math.round(l.latitude*1e6)/1e6,Math.round(l.longitude*1e6)/1e6,l.accuracy==null?'':Math.round(l.accuracy),l.speed==null?'':Math.round(l.speed*10)/10]);
  if(q.length>5000)q=q.slice(-5000);set(K.q,q);flush(false);bar();
}
function pedirNotificaciones(){
  if(!plugin('LocalNotifications'))return Promise.resolve();
  return C.nativePromise('LocalNotifications','checkPermissions',{}).then(function(p){if(!p||p.display!=='granted')return C.nativePromise('LocalNotifications','requestPermissions',{});}).catch(function(){});
}
function arrancar(){
  if(!BG||watcher)return Promise.resolve();
  watcher='pendiente';
  return pedirNotificaciones().then(function(){
    return BG.addWatcher({backgroundTitle:'Ruta en curso',backgroundMessage:'Delta Oil está registrando tu recorrido. Toca "Terminar jornada" en la app al acabar.',requestPermissions:true,stale:false,distanceFilter:15},
      function(loc,err){
        if(err){info.error=err.code==='NOT_AUTHORIZED'?'la app no tiene permiso de ubicación.':(err.message||String(err));bar();
          if(err.code==='NOT_AUTHORIZED'){if(window.confirm('Para registrar el recorrido la app necesita tu ubicación. ¿Abrir los permisos de la app?'))BG.openSettings();}return;}
        punto(loc);});
  }).then(function(id){watcher=id;bar();},function(e){watcher=null;info.error='no se pudo iniciar ('+(e&&e.message||e)+').';bar();});
}
function parar(guardar){
  var w=watcher;watcher=null;if(guardar!==false){var st=get(K.st,null);if(st){st.activo=false;set(K.st,st);}}
  if(BG&&w&&w!=='pendiente')BG.removeWatcher({id:w}).catch(function(){});
  flush(true);bar();
}
var GPS={
  nativo:nativo,
  // El conductor tocó "Iniciar ruta".
  iniciar:function(){if(!nativo)return;set(K.st,{dia:hoy(),activo:true,usuario:(ses()||{}).user});arrancar();},
  // Después de cada actualización de la lista: se detiene si ya no queda nada por hacer hoy.
  revisar:function(servicios){if(!nativo)return;var st=get(K.st,null);
    var enRuta=(servicios||[]).some(function(s){return s.estado==='EN RUTA';});
    if(enRuta&&(!st||st.dia!==hoy()||(!st.activo&&!st.manual))){set(K.st,{dia:hoy(),activo:true,usuario:(ses()||{}).user});arrancar();return;}
    if(!st||!st.activo)return;
    var u=(ses()||{}).user;if(st.dia!==hoy()||(st.usuario&&u&&st.usuario!==u)){parar();return;}
    var pend=(servicios||[]).some(function(s){return s.estado==='EN RUTA'||s.estado==='PROGRAMADO';});
    if(!pend)parar();else if(!watcher)arrancar();},
  terminar:function(){parar();},
  terminarJornada:function(){parar();var st=get(K.st,null);if(st){st.manual=true;set(K.st,st);}},
  enviar:function(){return flush(true);},
  pendientes:function(){return get(K.q,[]).length;}
};
window.GPS=GPS;
document.addEventListener('DOMContentLoaded',function(){
  var b=document.getElementById('gpsBar');if(b)b.querySelector('button').addEventListener('click',function(){if(window.confirm('¿Terminar la jornada y dejar de registrar el recorrido?'))GPS.terminarJornada();});
  if(!nativo)return;
  var st=get(K.st,null),sv=get('dp_servicios',[]),enRuta=(sv||[]).some(function(s){return s&&s.estado==='EN RUTA';});
  if(st&&st.activo&&st.dia===hoy())arrancar();else if(enRuta&&ses()&&ses().token&&!(st&&st.dia===hoy()&&st.manual))GPS.iniciar();else if(st&&st.activo)parar();
  setInterval(bar,30000);
  setInterval(function(){flush(false);},60000);
  document.addEventListener('visibilitychange',function(){if(!document.hidden)flush(true);});
  window.addEventListener('online',function(){flush(true);});
});
})();
