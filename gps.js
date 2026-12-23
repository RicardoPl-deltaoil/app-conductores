/* Rastreo GPS · solo en la app nativa de Android (Capacitor).
   El conductor no decide nada: el horario lo define la oficina en el portal (Configuración > Rastreo GPS)
   y el administrador o el jefe de despachos pueden reactivarlo por unas horas desde Recorrido.
   La política llega con la configuración de la app y con cada envío de puntos.
   Android exige una notificación permanente mientras se usa la ubicación en segundo plano; se deja
   en el canal de prioridad mínima (sin sonido, sin ícono en la barra), con un texto neutro.
   Los puntos se guardan en el celular y se envían en lotes; sin señal se acumulan. */
(function(){
'use strict';
var K={q:'dp_gps_cola',pol:'dp_gps_politica',last:'dp_gps_envio'};
var C=window.Capacitor,nativo=!!(C&&C.isNativePlatform&&C.isNativePlatform());
var BG=nativo?{
  addWatcher:function(o,cb){return Promise.resolve(C.nativeCallback('BackgroundGeolocation','addWatcher',o,cb));},
  removeWatcher:function(o){return C.nativePromise('BackgroundGeolocation','removeWatcher',o);},
  openSettings:function(){return C.nativePromise('BackgroundGeolocation','openSettings',{});}
}:null;
function plugin(n){return nativo&&C.isPluginAvailable&&C.isPluginAvailable(n);}
var watcher=null,enviando=false,ultimo=null,ultEnvio=0,avisoPermiso=false;
function get(k,d){try{var v=localStorage.getItem(k);return v?JSON.parse(v):d;}catch(e){return d;}}
function set(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}
function ses(){return get('dp_session',null);}
function hhmm(d){return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');}
// ¿Debe rastrear ahora? Horario de la oficina (días 1=lunes … 7=domingo) o reactivación manual vigente.
function debe(p,d){
  if(!p)return false;d=d||new Date();
  if(p.forzadoHasta&&Number(p.forzadoHasta)>d.getTime())return true;
  if(String(p.activo)==='NO'||p.activo===false)return false;
  var dia=d.getDay()||7,dias=String(p.dias||'1,2,3,4,5,6').split(',').map(function(x){return Number(x);});
  if(dias.indexOf(dia)<0)return false;
  var h=hhmm(d);return h>=(p.inicio||'06:30')&&h<(p.fin||'20:00');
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
  if(!forzar&&ultEnvio&&q.length<10&&Date.now()-ultEnvio<60000)return Promise.resolve();
  enviando=true;var lote=q.slice(0,500),body={a:'rpc',token:s.token,fn:'despGps',args:[lote]};
  return enviarNativo(body).catch(function(e){if(/SESION|CAMBIO_CONTRASENA|no permitida|permiso/i.test(e.message))throw e;return enviarFetch(body);})
    .then(function(r){set(K.q,get(K.q,[]).slice(lote.length));ultEnvio=Date.now();set(K.last,ultEnvio);
      if(r&&r.gps)GPS.politica(r.gps);})
    .catch(function(){}).then(function(){enviando=false;});
}
function punto(l){
  if(!l||!isFinite(l.latitude)||!isFinite(l.longitude))return;
  if(!debe(get(K.pol,null))){evaluar();return;}
  var t=Math.round((l.time||Date.now())/1000);if(ultimo&&t<=ultimo)return;ultimo=t;
  set('dp_gps_ult',[t,Math.round(l.latitude*1e6)/1e6,Math.round(l.longitude*1e6)/1e6]);
  var q=get(K.q,[]);q.push([t,Math.round(l.latitude*1e6)/1e6,Math.round(l.longitude*1e6)/1e6,l.accuracy==null?'':Math.round(l.accuracy),l.speed==null?'':Math.round(l.speed*10)/10]);
  if(q.length>5000)q=q.slice(-5000);set(K.q,q);flush(false);
  // La app aprovecha que sigue viva en segundo plano para buscar servicios y mensajes nuevos.
  if(window.GPSTick)try{window.GPSTick();}catch(e){}
}
function pedirNotificaciones(){
  if(!plugin('LocalNotifications'))return Promise.resolve();
  return C.nativePromise('LocalNotifications','checkPermissions',{}).then(function(p){if(!p||p.display!=='granted')return C.nativePromise('LocalNotifications','requestPermissions',{});}).catch(function(){});
}
function arrancar(){
  if(!BG||watcher)return Promise.resolve();
  watcher='pendiente';
  return pedirNotificaciones().then(function(){
    return BG.addWatcher({backgroundTitle:'Despachos Delta Oil',backgroundMessage:'Ubicación activa en horario laboral.',requestPermissions:true,stale:false,distanceFilter:15},
      function(loc,err){
        if(err){if(err.code==='NOT_AUTHORIZED'&&!avisoPermiso){avisoPermiso=true;
          if(window.confirm('La app necesita el permiso de ubicación ("Permitir todo el tiempo") para funcionar. ¿Abrir los permisos?'))BG.openSettings();}return;}
        punto(loc);});
  }).then(function(id){if(watcher==='pendiente')watcher=id;else if(BG&&id)BG.removeWatcher({id:id}).catch(function(){});},function(){watcher=null;});
}
function parar(){
  var w=watcher;watcher=null;
  if(BG&&w&&w!=='pendiente')BG.removeWatcher({id:w}).catch(function(){});
  flush(true);
}
// Si la app está abierta y no rastrea, consulta la política cada 5 min (para recibir una reactivación desde la oficina).
var ultPol=0;
function consultarPolitica(){
  var s=ses();if(watcher||!s||!s.token||!window.CONFIG||Date.now()-ultPol<300000)return;ultPol=Date.now();
  var body={a:'rpc',token:s.token,fn:'despConfigApp',args:[]};
  enviarNativo(body).catch(function(){return enviarFetch(body);}).then(function(c){if(c&&c.gps)GPS.politica(c.gps);}).catch(function(){});
}
function evaluar(){
  if(!nativo)return;var s=ses();
  if(!s||!s.token||s.admin||/^admin/i.test(s.role||'')){if(watcher)parar();return;}
  if(debe(get(K.pol,null))){if(!watcher)arrancar();}else if(watcher)parar();
}
// Solo responder durante el rastreo autorizado y con una lectura nueva.
var ultimaSolicitud=0;
function solicitar(id){
  var t=Number(id),s=ses();
  if(!t||t<=ultimaSolicitud||Date.now()-t>170000||!s||!s.token||!watcher||watcher==='pendiente'||!debe(get(K.pol,null))||!navigator.geolocation)return;
  ultimaSolicitud=t;
  navigator.geolocation.getCurrentPosition(function(p){
    var actual=ses();
    if(!actual||actual.token!==s.token||!watcher||!(p.timestamp>=t)||Date.now()-p.timestamp>60000||!debe(get(K.pol,null)))return;
    punto({time:p.timestamp,latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,speed:p.coords.speed});
    flush(true);
  },function(){},{maximumAge:0,enableHighAccuracy:true,timeout:15000});
}
var GPS={
  solicitar:solicitar,
  nativo:nativo,
  debe:debe,
  // Política que manda el servidor: {activo,inicio,fin,dias,forzadoHasta}.
  politica:function(p){if(!p)return;set(K.pol,p);evaluar();},
  iniciar:function(){evaluar();},
  revisar:function(){evaluar();},
  terminar:function(){parar();},
  enviar:function(){return flush(true);},
  pendientes:function(){return get(K.q,[]).length;},
  pedirNotificaciones:function(){return pedirNotificaciones();},
  // Última posición del rastreo si tiene menos de 2 minutos (evita esperar al GPS al registrar un estado).
  ultimo:function(){var u=get('dp_gps_ult',null);return u&&Date.now()/1000-u[0]<120?{lat:u[1],lng:u[2]}:null;},
  activo:function(){return !!watcher;}
};
window.GPS=GPS;
function alCargar(){
  if(!nativo)return;
  evaluar();
  setInterval(function(){evaluar();flush(false);consultarPolitica();},60000);
  document.addEventListener('visibilitychange',function(){if(!document.hidden){evaluar();flush(true);}});
  window.addEventListener('online',function(){flush(true);});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',alCargar);else alCargar();
})();
