/* App de conductores · Despachos Delta Oil
   Funciona sin señal: lo que el conductor registra se guarda en el celular (bandeja de salida)
   y se envía solo cuando vuelve la conexión. Cada registro lleva un id propio, así que un
   reintento nunca duplica nada en el servidor. */
(function(){
'use strict';
var LS={ses:'dp_session',cfg:'dp_cfg',svc:'dp_servicios',out:'dp_outbox',err:'dp_errores',msgs:'dp_msgs',msgU:'dp_msg_u',vistos:'dp_vistos',rvistas:'dp_rvistas',pref:'dp_pref',prod:'dp_productos'};
var app=document.getElementById('app'),fab=document.getElementById('fab'),net=document.getElementById('net');
var state={view:'list',sel:null,syncing:false,tipo:'ENTREGA',q:'',filtro:'todos'};
var MAX_FOTOS=5;

// ---------- utilidades ----------
function get(k,d){try{var v=localStorage.getItem(k);return v?JSON.parse(v):d;}catch(e){return d;}}
function set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true;}catch(e){toast('El celular no tiene espacio para guardar esto. Sincroniza antes de seguir.');return false;}}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function uid(p){var r=(window.crypto&&crypto.randomUUID)?crypto.randomUUID().replace(/-/g,''):(Date.now().toString(36)+Math.random().toString(36).slice(2,12));return p+r.slice(0,24);}
function $(id){return document.getElementById(id);}
function each(sel,fn){[].forEach.call(app.querySelectorAll(sel),fn);}
function today(ms){return new Date((ms==null?Date.now():ms)-5*3600000).toISOString().slice(0,10);}
function vencido(s,dia){
  var fecha=String(s.fechaProgramada||'').replace(/^'/,'').slice(0,10);
  return /^\d{4}-\d{2}-\d{2}$/.test(fecha)&&fecha<dia&&!fin(s);
}
function pendienteReal(s,cola){
  return cola.some(function(x){return x.servicioId===s.id||(x.fn==='despRegistrarServicio'&&x.args[0].id===s.id);});
}
function anterior(s,lista){
  if(!s.rutaId||!+s.orden||fin(s))return null;
  return lista.find(function(x){return x.rutaId===s.rutaId&&x.fechaProgramada===s.fechaProgramada&&+x.orden>0&&+x.orden<+s.orden&&!fin(x)&&x.estado!=='NOVEDAD';});
}
function norm(s){return String(s==null?'':s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');}
// Google Maps con la ruta desde la ubicación actual hasta el cliente (coordenadas si ya se ubicó la dirección).
function destino(s){if(s.geoLat!==''&&s.geoLat!=null&&isFinite(+s.geoLat)&&isFinite(+s.geoLng))return (+s.geoLat)+','+(+s.geoLng);var d=[s.direccion,/^\d+$/.test(String(s.ciudad||''))?'':s.ciudad].filter(Boolean).join(', ');if(!/colombia/i.test(d))d+=', Colombia';return d;}
function mapa(s){return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='+encodeURIComponent(destino(s));}
function mapaRuta(list){var l=list.slice(0,10),last=l.pop();return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='+encodeURIComponent(destino(last))+(l.length?'&waypoints='+encodeURIComponent(l.map(destino).join('|')):'');}
function when(iso){var d=new Date(iso);return isNaN(d)?'':d.toLocaleString('es-CO',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});}
function hora(iso){var d=new Date(iso);return isNaN(d)?'':d.toLocaleTimeString('es-CO',{hour:'2-digit',minute:'2-digit'});}
var FIN=['ENTREGADO','RECOGIDO','CANCELADO'];
function fin(s){return s.estado==="NO ENTREGADO"||FIN.indexOf(s.estado)>=0;}
function cls(e){return String(e||'').replace(/\s+/g,'_');}
var tt=null;function toast(m){var t=document.querySelector('.toast');if(!t){t=document.createElement('div');t.className='toast';document.body.appendChild(t);}t.textContent=m;t.hidden=false;clearTimeout(tt);tt=setTimeout(function(){t.hidden=true;},3800);}
function ses(){return get(LS.ses,null);}
function me(){return String((ses()||{}).user||'').toLowerCase();}
function km(a,b){var R=6371,r=Math.PI/180,dl=(b[0]-a[0])*r,dn=(b[1]-a[1])*r,x=Math.sin(dl/2)*Math.sin(dl/2)+Math.cos(a[0]*r)*Math.cos(b[0]*r)*Math.sin(dn/2)*Math.sin(dn/2);return 2*R*Math.asin(Math.min(1,Math.sqrt(x)));}
function geo(s){return s&&s.geoLat!==''&&s.geoLat!=null&&isFinite(+s.geoLat)&&+s.geoLat!==0?[+s.geoLat,+s.geoLng]:null;}
var NATIVO=!!(window.GPS&&GPS.nativo),C=window.Capacitor;
function plug(n){return NATIVO&&C&&C.isPluginAvailable&&C.isPluginAvailable(n);}

// ---------- preferencias: letra y tema ----------
function pref(){return get(LS.pref,{});}
function aplicarPref(){var p=pref(),d=document.documentElement,t=p.tema||'auto';d.setAttribute('data-size',p.letra||'l');
  var osc=t==='dark'||(t==='auto'&&window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches);d.setAttribute('data-theme',osc?'dark':'light');
  var m=document.querySelector('meta[name=theme-color]');if(m)m.content=osc?'#7a0009':'#c4000f';}
if(window.matchMedia)try{matchMedia('(prefers-color-scheme: dark)').addEventListener('change',aplicarPref);}catch(e){}

// ---------- servidor ----------
function call(body){
  if(!window.CONFIG||!CONFIG.API_URL)return Promise.reject(new Error('La app aún no está conectada al servidor.'));
  var ctl=window.AbortController?new AbortController():null,timedOut=false,tm=setTimeout(function(){timedOut=true;if(ctl)ctl.abort();},45000);
  function netErr(detail){var x=new Error('Sin conexión');x.net=true;x.detail=detail;return x;}
  return fetch(CONFIG.API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(body),signal:ctl?ctl.signal:undefined,redirect:'follow',credentials:'omit',cache:'no-store'})
    .then(function(r){return r.text().then(function(t){
      var j;try{j=JSON.parse(t);}catch(x){throw netErr('el servidor respondió algo que no es la app (HTTP '+r.status+', '+String(t).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,80)+')');}
      return j;});},function(err){throw netErr(timedOut?'el servidor tardó más de 45 s':'no se pudo abrir la conexión ('+(err&&err.name||'')+': '+(err&&err.message||'')+')');})
    .then(function(j){clearTimeout(tm);if(!j||!j.ok)throw new Error(j&&j.error||'Error del servidor');return j.data;},function(e){clearTimeout(tm);throw e;});
}
function rpc(fn,args){var s=ses();return call({a:'rpc',token:s&&s.token,fn:fn,args:args||[]}).catch(handleAuth);}
function handleAuth(e){
  if(/SESION_EXPIRADA/.test(e.message)){var s=ses();if(s){s.token=null;set(LS.ses,s);}state.view='login';render();toast('Tu sesión venció. Ingresa de nuevo; lo pendiente no se pierde.');if(window.Operativa)Operativa.cerrarSesion('conductores');}
  else if(/CAMBIO_CONTRASENA/.test(e.message)){state.view='clave';render();}
  throw e;
}

// ---------- bandeja de salida ----------
function outbox(){return get(LS.out,[]);}
function enqueue(op){var o=outbox();o.push(op);return set(LS.out,o);}
// Registros y puntos de recorrido que todavía son del usuario de la última sesión (aunque haya vencido).
function porEnviar(){return outbox().length+get('dp_gps_cola',[]).length;}
function services(){
  var dia=today(),cola=outbox();
  return get(LS.svc,[]).filter(function(s){return !vencido(s,dia)&&s.estado!=='NO ENTREGADO';}).map(function(s){s.pendiente=pendienteReal(s,cola);return s;});
}
function saveServices(l){set(LS.svc,l);}
function patchLocal(id,ch){var l=services();l.forEach(function(s){if(s.id===id)Object.keys(ch).forEach(function(k){s[k]=ch[k];});});saveServices(l);}
function nFotos(op){return (op.fotos?op.fotos.length:0)+(op.foto&&!op.fotoId?1:0);}
function showNet(){
  var n=outbox().length,errs=get(LS.err,[]),s=ses(),on=navigator.onLine,dentro=!!(s&&s.token);
  // Indicador fijo: en línea / sin conexión y cuántos registros faltan por enviar.
  var e=$('estado');e.hidden=!dentro;e.classList.toggle('off',!on);$('estadoTxt').textContent=on?(state.syncing?'En línea · enviando…':'En línea'):'Sin conexión';
  var g=window.GPS&&GPS.pendientes?GPS.pendientes():0;$('estadoPend').textContent=n?n+' pendiente'+(n===1?'':'s')+' por enviar':(!on&&g>50?'GPS guardado en el celular':'');
  if(!on){net.className=n?'show':'';net.textContent=n?'Sin señal: '+n+' registro(s) se enviarán solos cuando vuelva la conexión.':'';}
  else if(n&&!state.syncing&&state.lastNet){net.className='show';net.textContent='No se pudo enviar: '+state.lastNet+'. Toca Sincronizar para reintentar.';}
  else if(errs.length){net.className='show err';net.textContent=errs[errs.length-1];}
  else{net.className='';net.textContent='';}
  var bs=$('btnSync');bs.hidden=!dentro;$('btnAjustes').hidden=!dentro;
  // Mientras sincroniza: el botón dice "Sincronizando…", se ve oprimido y no acepta otro toque.
  bs.disabled=!!state.syncing;bs.classList.toggle('busy',!!state.syncing);bs.textContent=state.syncing?'Sincronizando…':'Sincronizar';bs.setAttribute('aria-busy',state.syncing?'true':'false');
  badge();
}
function sync(){
  var s=ses();if(state.syncing||!s||!s.token)return Promise.resolve();
  if(!navigator.onLine){showNet();return Promise.resolve();}
  state.syncing=true;showNet();
  function next(){
    var o=outbox();if(!o.length)return Promise.resolve();
    var op=o[0];
    if(op.foto&&!op.fotoId){return rpc('despSubirFoto',[op.servicioId,op.foto]).then(function(r){var q=outbox();if(q[0]&&q[0].k===op.k){q[0].fotoId=r.fotoId;delete q[0].foto;set(LS.out,q);}return next();});}
    if(op.fotos&&op.fotos.length){return rpc('despSubirFoto',[op.servicioId,op.fotos[0]]).then(function(r){var q=outbox();if(q[0]&&q[0].k===op.k){q[0].fotoId=[q[0].fotoId,r.fotoId].filter(Boolean).join(',');q[0].fotos.shift();set(LS.out,q);}return next();});}
    var args=JSON.parse(JSON.stringify(op.args));if(op.fotoId&&args[0])args[0].fotoId=op.fotoId;
    return rpc(op.fn,args).then(function(){var q=outbox();if(q[0]&&q[0].k===op.k){q.shift();set(LS.out,q);}return next();},function(e){
      if(e.net||/SESION_EXPIRADA|CAMBIO_CONTRASENA/.test(e.message))throw e;
      // El servidor rechazó el registro: se saca de la bandeja para no bloquear lo demás.
      var q=outbox();if(q[0]&&q[0].k===op.k){q.shift();set(LS.out,q);}
      var errs=get(LS.err,[]);errs.push('No se pudo enviar ('+(op.doc||'')+'): '+e.message);set(LS.err,errs.slice(-5));toast('No se pudo enviar: '+e.message);return next();});
  }
  var p=state.sinLote?next().then(refresh):lote().catch(function(e){if(/Acci[oó]n no v[aá]lida/.test(e&&e.message||'')){state.sinLote=true;return next().then(refresh);}throw e;});
  return p.then(function(){state.lastNet='';}).catch(function(e){if(e&&e.net)state.lastNet=e.detail||'sin conexión';}).then(function(){state.syncing=false;state.ultSync=Date.now();showNet();if(state.view==='mensajes')pintarChat();else if(['list','rutas','ruta','detalle'].indexOf(state.view)>=0&&!escribiendo()&&!(($('modal')||{}).hidden===false))render(true);});
}
function escribiendo(){var a=document.activeElement;return !!(a&&/INPUT|TEXTAREA|SELECT/.test(a.tagName));}
// Envía la bandeja en lotes (máx. 15 registros y 3 fotos por viaje); el servidor responde con la lista ya actualizada y los mensajes nuevos.
function lote(){
  var o=outbox(),sel=[],fotos=0;
  for(var i=0;i<o.length&&sel.length<15;i++){var nf=nFotos(o[i]);if(nf&&sel.length&&fotos+nf>3)break;fotos+=nf;sel.push(o[i]);}
  var mas=sel.length<o.length,s=ses();
  var ops=sel.map(function(op){var a=JSON.parse(JSON.stringify(op.args));if(op.fotoId&&a[0])a[0].fotoId=op.fotoId;var x={k:op.k,fn:op.fn,args:a};if(op.foto&&!op.fotoId)x.foto=op.foto;if(op.fotos&&op.fotos.length)x.fotos=op.fotos;return x;});
  var pideCfg=Date.now()-(get('dp_cfg_t',0)||0)>600000||sel.some(function(op){return op.fn==='despPreoperacional'||op.fn==='despLlegada';});
  return call({a:'lote',token:s&&s.token,ops:ops,refrescar:!mas,config:pideCfg,msg:get(LS.msgU,'')}).catch(handleAuth).then(function(r){
    var res={};(r&&r.resultados||[]).forEach(function(x){res[x.k]=x;});
    var q=outbox(),errs=get(LS.err,[]),quedan=[];
    q.forEach(function(op){var x=res[op.k];if(!x){quedan.push(op);return;}if(x.ok){if(op.fn==='despEnviarMensaje')msgEnviado(op.args[0].id);return;}
      if(x.fotoId){op.fotoId=x.fotoId;delete op.foto;if(op.fotos&&x.fotosN)op.fotos=op.fotos.slice(x.fotosN);}
      if(x.reintentar||/SESION_EXPIRADA|CAMBIO_CONTRASENA/.test(x.error)){quedan.push(op);return;}
      // El servidor rechazó el registro: se saca de la bandeja para no bloquear lo demás.
      errs.push('No se pudo enviar ('+(op.doc||'mensaje')+'): '+x.error);toast('No se pudo enviar: '+x.error);});
    var avanzo=quedan.length<q.length;set(LS.out,quedan);set(LS.err,errs.slice(-5));
    if(r&&r.corte)handleAuth(new Error(r.corte));
    if(r&&r.config){var pl=preopLocal();if(pl&&r.config.preop&&r.config.preop.mia&&r.config.preop.mia.vehiculo===pl.vehiculo)localStorage.removeItem('dp_preop_hoy');set(LS.cfg,r.config);set('dp_cfg_t',Date.now());if(window.GPS&&r.config.gps)GPS.politica(r.config.gps);revisarRutas(r.config.rutas||[]);pushInit();}
    if(r&&r.servicios)aplicar(r.servicios);
    if(r&&r.solicitudGPS&&window.GPS&&GPS.solicitar)GPS.solicitar(r.solicitudGPS);
    if(r&&r.mensajes)mezclarMsgs(r.mensajes);
    if(mas&&avanzo)return lote();
    if(!(r&&r.servicios))return refresh();
  });
}
// Lo que sigue en la bandeja de salida manda sobre lo que dice el servidor.
function aplicar(list){
    var nuevos={},cambia={};outbox().forEach(function(op){if(op.fn==='despRegistrarServicio')nuevos[op.args[0].id]=1;else if(op.servicioId)cambia[op.servicioId]=1;});
    var loc={};services().forEach(function(s){loc[s.id]=s;});
    var ids={};list.forEach(function(s){ids[s.id]=1;var l=loc[s.id];if(cambia[s.id]&&l){s.estado=l.estado;s.motivoNovedad=l.motivoNovedad;s.parcial=l.parcial;s.pendiente=true;}});
    Object.keys(nuevos).forEach(function(id){if(!ids[id]&&loc[id]){loc[id].pendiente=true;list.unshift(loc[id]);}});
    revisarNuevos(list);saveServices(list);if(window.GPS)GPS.revisar(list);
}
function refresh(){
  return rpc('despMisServicios',[]).then(function(list){
    aplicar(list);
    return rpc('despConfigApp',[]).then(function(c){set(LS.cfg,c);if(window.GPS&&c&&c.gps)GPS.politica(c.gps);revisarRutas(c.rutas||[]);}).catch(function(){});
  });
}

// ---------- avisos en el celular: servicio o ruta nueva, mensaje de despachos ----------
function notificar(titulo,cuerpo,extra){
  if(!document.hidden||!plug('LocalNotifications')){toast(titulo+(cuerpo?': '+cuerpo:''));return;}
  if(pushOk())return; // con Firebase activo el aviso ya llegó por push: no repetirlo
  C.nativePromise('LocalNotifications','schedule',{notifications:[{id:Math.floor(Math.random()*2000000000),title:titulo,body:cuerpo||'',channelId:'avisos',extra:extra||{},autoCancel:true}]}).catch(function(){});
}
if(plug('LocalNotifications')){
  C.nativePromise('LocalNotifications','createChannel',{id:'avisos',name:'Avisos de despachos',description:'Servicios y rutas nuevas, mensajes de la oficina',importance:4,visibility:1,vibration:true}).catch(function(){});
  try{C.nativeCallback('LocalNotifications','addListener',{eventName:'localNotificationActionPerformed'},function(d){var x=d&&d.notification&&d.notification.extra||{};if(!ses()||!ses().token)return;if(window.Operativa)Operativa.mostrar('conductores');if(x.v==='mensajes')ir('mensajes');else if(x.r!=null){state.ruta=x.r;ir('ruta');}else ir('rutas');});}catch(e){}
}
// ---------- avisos push (Firebase): llegan aunque la app esté cerrada ----------
function pushOk(){return localStorage.getItem('dp_push_ok')===me()&&!!(get(LS.cfg,{}).push);}
function abrirAviso(x){x=x||{};if(!ses()||!ses().token)return;if(window.Operativa)Operativa.mostrar('conductores');if(x.v==='mensajes')ir('mensajes');else if(x.r){state.ruta=x.r;ir('ruta');}else ir('rutas');sync();}
function pushInit(){
  if(!plug('PushNotifications')||!ses()||!ses().token||!get(LS.cfg,{}).push||state.pushUser===me())return;
  if(!state.pushIni){state.pushIni=true;try{
    C.nativeCallback('PushNotifications','addListener',{eventName:'registration'},function(t){var tok=t&&t.value,u=me();if(!tok||!u)return;localStorage.setItem('dp_push_ok',u);
      var g=get('dp_push_tok',{});if(g.t===tok&&g.u===u&&Date.now()-(g.f||0)<7*864e5)return;
      if(enqueue({k:uid('K'),fn:'despRegistrarPush',args:[{token:tok,plataforma:'android',app:CONFIG.VERSION}],doc:'avisos'})){set('dp_push_tok',{t:tok,u:u,f:Date.now()});sync();}});
    C.nativeCallback('PushNotifications','addListener',{eventName:'registrationError'},function(){localStorage.removeItem('dp_push_ok');});
    C.nativeCallback('PushNotifications','addListener',{eventName:'pushNotificationReceived'},function(){sync();});
    C.nativeCallback('PushNotifications','addListener',{eventName:'pushNotificationActionPerformed'},function(a){abrirAviso(a&&a.notification&&a.notification.data);});
  }catch(e){}
    C.nativePromise('PushNotifications','createChannel',{id:'avisos',name:'Avisos de despachos',description:'Servicios y rutas nuevas, mensajes de la oficina',importance:4,visibility:1,vibration:true}).catch(function(){});}
  state.pushUser=me();
  C.nativePromise('PushNotifications','checkPermissions',{}).then(function(p){return p&&p.receive==='granted'?p:C.nativePromise('PushNotifications','requestPermissions',{});})
    .then(function(p){if(p&&p.receive==='granted')return C.nativePromise('PushNotifications','register',{});}).catch(function(){state.pushUser=null;});
}
// Solo avisa lo que programó la oficina (no lo que registró el mismo conductor). La primera vez solo memoriza.
function revisarNuevos(list){
  var v=get(LS.vistos,null),yo=me(),ids={},nuevos=[];list.forEach(function(s){ids[s.id]=1;});
  if(v){list.forEach(function(s){if(!v[s.id]&&!fin(s)&&String(s.creadoPor||'').toLowerCase()!==yo)nuevos.push(s);});}
  set(LS.vistos,ids);
  if(!nuevos.length)return;
  var porRuta={};nuevos.forEach(function(s){var k=s.rutaId||'';(porRuta[k]=porRuta[k]||[]).push(s);});
  var rv=get(LS.rvistas,{});
  Object.keys(porRuta).forEach(function(k){var l=porRuta[k];if(k&&state.rutaAvisada&&state.rutaAvisada[k])return;
    if(l.length===1)notificar('Nuevo servicio programado',l[0].documento+' · '+(l[0].cliente||'')+(l[0].ruta?' ('+l[0].ruta+')':''),{r:k});
    else notificar(k&&!rv['_n'+k]?'Nueva ruta programada':'Servicios nuevos programados',(l[0].ruta||'Sin ruta')+': '+l.length+' servicios',{r:k});
    if(k){rv['_n'+k]=1;}});
  set(LS.rvistas,rv);state.rutaAvisada=null;
}
function revisarRutas(rutas){
  var rv=get(LS.rvistas,null),nuevo={};state.rutaAvisada={};
  if(rv){rutas.forEach(function(r){if(!rv[r.id]){notificar('Nueva ruta programada',r.nombre+(r.fecha?' · '+r.fecha:''),{r:r.id});state.rutaAvisada[r.id]=1;nuevo['_n'+r.id]=1;}});}
  rv=rv||{};rutas.forEach(function(r){rv[r.id]=1;});Object.keys(nuevo).forEach(function(k){rv[k]=1;});set(LS.rvistas,rv);
}

// ---------- mensajes con la oficina ----------
function msgs(){return get(LS.msgs,[]);}
function mezclarMsgs(r){if(!r||!r.items)return;var l=msgs(),by={},yo=me(),nuevos=[];l.forEach(function(m){by[m.id]=m;});
  r.items.forEach(function(m){var ya=by[m.id];if(!ya){if(String(m.de).toLowerCase()!==yo&&!m.leidoConductor)nuevos.push(m);l.push(m);}else{Object.keys(m).forEach(function(k){ya[k]=m[k];});delete ya.pendiente;}});
  l.sort(function(a,b){return String(a.fecha).localeCompare(String(b.fecha));});set(LS.msgs,l.slice(-300));if(r.ultimo)set(LS.msgU,r.ultimo);
  if(nuevos.length&&state.view!=='mensajes')notificar('Mensaje de despachos',nuevos[nuevos.length-1].texto.slice(0,140),{v:'mensajes'});
  if(nuevos.length&&state.view==='mensajes'&&!document.hidden)leerMsgs();
  badge();}
function sinLeer(){var yo=me();return msgs().filter(function(m){return String(m.de).toLowerCase()!==yo&&!m.leidoConductor;}).length;}
function badge(){var n=sinLeer(),e=$('msgN');if(e){e.hidden=!n;e.textContent=n>9?'9+':String(n);}}
function msgEnviado(id){var l=msgs();l.forEach(function(m){if(m.id===id)delete m.pendiente;});set(LS.msgs,l);}
function leerMsgs(soloLocal){var l=msgs(),yo=me(),hay=false;l.forEach(function(m){if(String(m.de).toLowerCase()!==yo&&!m.leidoConductor){m.leidoConductor=true;hay=true;}});set(LS.msgs,l);badge();
  if(hay&&!soloLocal&&navigator.onLine)rpc('despMensajes',[{marcar:true}]).then(function(r){set(LS.msgs,[]);mezclarMsgs(r);if(state.view==='mensajes')pintarChat();}).catch(function(){});}

// ---------- ubicación y fotos ----------
function pos(){var u=window.GPS&&GPS.ultimo&&GPS.ultimo();if(u)return Promise.resolve(u);return new Promise(function(res){if(!navigator.geolocation)return res({});var done=false;setTimeout(function(){if(!done){done=true;res({});}},4000);navigator.geolocation.getCurrentPosition(function(p){if(!done){done=true;res({lat:+p.coords.latitude.toFixed(6),lng:+p.coords.longitude.toFixed(6)});}},function(){if(!done){done=true;res({});}},{enableHighAccuracy:true,timeout:3800,maximumAge:120000});});}
function shrink(file){return new Promise(function(res,rej){var img=new Image(),url=URL.createObjectURL(file);img.onload=function(){var m=1024,w=img.width,h=img.height,k=Math.min(1,m/Math.max(w,h));var c=document.createElement('canvas');c.width=Math.round(w*k);c.height=Math.round(h*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);res(c.toDataURL('image/jpeg',0.68));};img.onerror=function(){rej(new Error('No se pudo leer la foto.'));};img.src=url;});}
// Varias fotos (opcional, hasta 5).
function photoField(){return '<label>Fotos (opcional, hasta '+MAX_FOTOS+')</label><div class="photos" id="fotos"></div><input type="file" id="foto" accept="image/*" capture="environment" hidden><button type="button" class="addfoto" id="fotoAdd">📷 Agregar foto</button>';}
function bindPhoto(hold){
  function pintar(){$('fotos').innerHTML=hold.fotos.map(function(d,i){return '<div><img src="'+d+'" alt="Foto '+(i+1)+'"><button type="button" data-i="'+i+'" aria-label="Quitar foto">✕</button></div>';}).join('');
    [].forEach.call($('fotos').querySelectorAll('button'),function(b){b.addEventListener('click',function(){hold.fotos.splice(+b.getAttribute('data-i'),1);pintar();});});
    $('fotoAdd').hidden=hold.fotos.length>=MAX_FOTOS;$('fotoAdd').textContent=hold.fotos.length?'📷 Agregar otra foto ('+hold.fotos.length+'/'+MAX_FOTOS+')':'📷 Agregar foto';}
  $('fotoAdd').addEventListener('click',function(){$('foto').click();});
  $('foto').addEventListener('change',function(){var f=this.files&&this.files[0];this.value='';if(!f)return;shrink(f).then(function(d){if(hold.fotos.length<MAX_FOTOS)hold.fotos.push(d);pintar();}).catch(function(e){toast(e.message);});});
  pintar();
}

// ---------- navegación ----------
var NAV={preop:'list',list:'list',rutas:'rutas',ruta:'rutas',detalle:'rutas',cambio:'rutas',nuevo:'rutas',mapa:'mapa',mensajes:'mensajes',historial:'historial',ajustes:''};
function ir(v){state.view=v;state.q='';state.filtro='todos';render();}
function render(keep){
  var s=ses(),y=keep?window.scrollY:0;
  fab.hidden=true;var sb=document.querySelector('.sendbar');if(sb)sb.remove();
  $('who').textContent=s&&s.user?s.user:'Delta Oil';
  if(!s||!s.token)state.view=state.view==='clave'?'clave':'login';
  var dentro=state.view!=='login'&&state.view!=='clave';$('nav').hidden=!dentro;document.body.classList.toggle('sinnav',!dentro);
  var t=NAV[state.view];[].forEach.call(document.querySelectorAll('#nav button'),function(b){b.classList.toggle('on',b.getAttribute('data-v')===t);});
  if(state.view!=='mapa'&&state.mapa){try{state.mapa.remove();}catch(e){}state.mapa=null;}
  ({login:vLogin,clave:vClave,preop:vPreop,list:vInicio,rutas:vRutas,ruta:vRuta,historial:vHistorial,nuevo:vNuevo,detalle:vDetalle,cambio:vCambio,mapa:vMapa,mensajes:vMensajes,ajustes:vAjustes}[state.view]||vInicio)();
  showNet();window.scrollTo(0,keep?y:0);
}
[].forEach.call(document.querySelectorAll('#nav button'),function(b){b.addEventListener('click',function(){var v=b.getAttribute('data-v');state.ruta=null;state.mapaRuta=null;ir(v);});});

// ---------- buscador y filtros ----------
function buscador(ph){return '<div class="search"><input id="q" type="search" placeholder="'+esc(ph)+'" value="'+esc(state.q)+'" autocomplete="off"></div>';}
function chips(opts){return '<div class="chips">'+opts.map(function(o){return '<button data-f="'+o[0]+'" class="'+(state.filtro===o[0]?'on':'')+'">'+esc(o[1])+'</button>';}).join('')+'</div>';}
function bindBusca(pintar){var q=$('q');if(q)q.addEventListener('input',function(){state.q=q.value;pintar();});each('.chips button',function(b){b.addEventListener('click',function(){state.filtro=b.getAttribute('data-f');each('.chips button',function(x){x.classList.toggle('on',x===b);});pintar();});});}
function coincide(s){var q=norm(state.q).trim();if(!q)return true;return norm([s.documento,s.cliente,s.direccion,s.ciudad,s.ruta,s.observacion].join(' ')).indexOf(q)>=0;}
function pasaFiltro(s){var f=state.filtro;if(f==='pend')return !fin(s)&&s.estado!=='NOVEDAD';if(f==='nov')return s.estado==='NOVEDAD';if(f==='listos')return fin(s);if(f==='ENTREGA'||f==='RECOGIDA')return s.tipo===f;return true;}

// ---------- pantallas ----------
function vLogin(){app.innerHTML='';if(window.Operativa)Operativa.sinSesion('conductores');}
// Si el servidor está ocupado (mucha gente a la vez) se reintenta solo. Una clave mala no.
function reintentarIngreso(hacer){
  var inicio=Date.now();
  function paso(n){return hacer().catch(function(e){
    if(n>=3||!(e.net||/simult|too many|demasiad|tiempo de espera|lock timeout|Service |Servicio |try again|Inténtalo/i.test(e.message||''))||Date.now()-inicio>30000||navigator.onLine===false)throw e;
    return new Promise(function(r){setTimeout(r,(1500+Math.random()*2500)*(n+1));}).then(function(){return paso(n+1);});
  });}
  return paso(0);
}
// Lo llama el ingreso único. acepta(r) descarta cuentas que pertenecen a otra área.
function ingresar(usuario,contrasena,acepta,admin){
  return reintentarIngreso(function(){return call({a:'login',usuario:usuario,contrasena:contrasena});}).then(function(r){
    function rechazar(mensaje,marca){call({a:'logout',token:r.token}).catch(function(){});var x=new Error(mensaje);x[marca]=true;throw x;}
    if(acepta&&!acepta(r))rechazar('La cuenta es de otra área.','otraArea');
    var prev=ses(),otro=!!(prev&&prev.user&&String(prev.user).toLowerCase()!==String(r.user).toLowerCase());
    // La bandeja se envía con la sesión activa: otro usuario no puede entrar mientras haya pendientes.
    if(otro&&porEnviar())rechazar('Este celular tiene registros sin enviar de '+prev.user+'. Para no perderlos, ingresa con ese usuario y con señal, espera a que no quede nada por enviar, cierra sesión y entra con el tuyo. Si no tiene la clave, la oficina puede restablecerla.','bloqueo');
    if(otro){set(LS.out,[]);set(LS.svc,[]);set(LS.msgs,[]);set(LS.msgU,'');localStorage.removeItem(LS.vistos);localStorage.removeItem(LS.rvistas);}
    var esAdmin=!!admin||/^admin/i.test(r.role||'');
    set(LS.ses,{token:r.token,user:r.user,role:r.role,admin:esAdmin});set(LS.err,[]);
    if(window.GPS&&GPS.enviar)GPS.enviar();
    if(!esAdmin&&window.GPS&&GPS.pedirNotificaciones)GPS.pedirNotificaciones();
    state.view=r.mustChange?'clave':'list';render();if(!r.mustChange)sync();
    return r.role;
  });
}
function vClave(){
  app.innerHTML='<div class="card"><h2>Crea tu contraseña</h2><p class="hint">Es tu primer ingreso o te restablecieron la clave. Elige una nueva (mínimo 8 caracteres, con letras y números).</p><form id="f"><label>Contraseña actual (la temporal)</label><input id="a" type="password" required autocomplete="current-password"><label>Nueva contraseña</label><input id="n" type="password" required autocomplete="new-password"><label>Repite la nueva</label><input id="n2" type="password" required autocomplete="new-password"><button class="btn pri" id="b">Guardar</button><div class="err" id="e"></div></form></div>';
  $('f').addEventListener('submit',function(ev){ev.preventDefault();if($('n').value!==$('n2').value){$('e').textContent='Las contraseñas no coinciden.';return;}var b=$('b');b.disabled=true;
    call({a:'cambiarClave',token:ses().token,actual:$('a').value,nueva:$('n').value}).then(function(){toast('Contraseña guardada.');state.view='list';render();sync();}).catch(function(e){b.disabled=false;$('e').textContent=e.message;});});
}
function card(s,num){
  var n=num||(!fin(s)&&s.orden?s.orden:''),tipo=s.tipo==='RECOGIDA'?'RECOGIDA':'ENTREGA',par=s.parcial==='SI'&&(s.estado==='ENTREGADO'||s.estado==='RECOGIDO');
  return '<button class="svc e-'+cls(s.estado)+'" data-id="'+esc(s.id)+'"><div class="top"><span class="kind">'+(n?'<span class="parada">'+esc(n)+'</span>':'')+tipo+'</span><span>'+(par?'<span class="tag t-PARCIAL">PARCIAL</span> ':'')+'<span class="tag t-'+cls(s.estado)+'">'+esc(s.estado)+'</span></span></div><b>'+esc(s.documento)+'</b><div class="sub">'+esc(s.cliente||'Sin cliente')+(s.direccion?' · '+esc(s.direccion):'')+'</div>'+(s.pendiente?'<div class="pend">Pendiente de enviar</div>':'')+'</button>';
}
function bindCards(desde){each('.svc',function(b){b.addEventListener('click',function(){state.sel=b.getAttribute('data-id');state.desde=desde;state.view='detalle';render();});});}
// Rutas abiertas del conductor: las que traen sus servicios activos + las que manda la oficina en la configuración.
function rutasActivas(){
  var m={},orden=[],cfg=get(LS.cfg,{});
  function add(id,nombre,fecha){var k=id||'';if(!m[k]){m[k]={id:k,nombre:nombre||'Sin ruta',fecha:fecha||'',total:0,abiertos:0,hechos:0,nov:0};orden.push(k);}return m[k];}
  (cfg.rutas||[]).forEach(function(r){if(!r.fecha||r.fecha>=today())add(r.id,r.nombre,r.fecha);});
  services().forEach(function(s){if(s.estado==='CANCELADO')return;var f=fin(s),r=m[s.rutaId||''];if(f&&!r)return;r=add(s.rutaId,s.ruta,String(s.fechaProgramada||'').slice(0,10));r.total++;if(f)r.hechos++;else r.abiertos++;if(s.estado==='NOVEDAD')r.nov++;});
  return orden.map(function(k){return m[k];}).filter(function(r){return r.id||r.abiertos;}).sort(function(a,b){if(!a.id!==!b.id)return a.id?-1:1;return (b.fecha||'').localeCompare(a.fecha||'')||a.nombre.localeCompare(b.nombre);});
}
// Orden de atención: el orden por cercanía si se pidió; si no, el más cercano a la posición actual; si no, el de la lista.
function ordenar(l){var u=window.GPS&&GPS.ultimo&&GPS.ultimo(),p=u?[u.lat,u.lng]:null;
  return l.slice().sort(function(a,b){var oa=+a.orden||0,ob=+b.orden||0;if(oa&&ob)return oa-ob;if(oa!==ob)return oa?-1:1;
    if(a.estado==='EN RUTA'&&b.estado!=='EN RUTA')return -1;if(b.estado==='EN RUTA'&&a.estado!=='EN RUTA')return 1;
    var ga=geo(a),gb=geo(b);if(p&&ga&&gb)return km(p,ga)-km(p,gb);if(ga!==gb&&p)return ga?-1:1;return String(a.creadoEn).localeCompare(String(b.creadoEn));});}
function siguiente(){return ordenar(services().filter(function(s){return !fin(s)&&s.estado!=='NOVEDAD';}))[0]||null;}
function vInicio(){
  fab.hidden=false;state.ruta=null;
  var l=services(),hoy=today(),open=l.filter(function(s){return !fin(s);}),hechosHoy=l.filter(function(s){return fin(s)&&s.estado!=='CANCELADO'&&String(s.actualizadoEn||'').slice(0,10)===hoy;}).length,nov=l.filter(function(s){return s.estado==='NOVEDAD';}).length,rs=rutasActivas(),sig=siguiente(),nm=sinLeer();
  var hr=new Date().getHours(),saludo=hr<12?'Buenos días':hr<19?'Buenas tardes':'Buenas noches';
  var h='<h2>'+saludo+(ses()&&ses().user?', '+esc(ses().user):'')+'</h2>'+buscador('Buscar factura, cliente o dirección');
  h+='<div id="res"></div><div id="inicio">'+preopCard()+llegadaCard()+gastoCard();
  h+='<div class="kpis"><div><b>'+open.length+'</b><span>Por atender</span></div><div><b>'+hechosHoy+'</b><span>Listos hoy</span></div><div><b style="color:'+(nov?'#d92d20':'inherit')+'">'+nov+'</b><span>Novedades</span></div></div>';
  if(sig)h+='<div class="card next"><span class="kind">SIGUIENTE PEDIDO POR ENTREGAR'+(sig.ruta?' · '+esc(sig.ruta):'')+'</span><h3>'+esc(sig.cliente||sig.documento)+'</h3><div class="hint">'+esc(sig.documento)+(sig.direccion?' · '+esc(sig.direccion):'')+'</div><div class="row"><button class="btn sec" id="sigVer">Ver servicio</button>'+(sig.direccion||geo(sig)?'<a class="btn map" target="_blank" rel="noopener" href="'+esc(mapa(sig))+'">📍 Cómo llegar</a>':'')+'</div></div>';
  h+='<button class="tile" id="tAct"><span class="ti">🚚</span><span><b>Servicios activos</b><small>'+open.length+' servicio'+(open.length===1?'':'s')+' en '+rs.length+' ruta'+(rs.length===1?'':'s')+'</small></span><i>›</i></button>'+
    '<button class="tile" id="tMap"><span class="ti">🗺️</span><span><b>Mapa del día</b><small>Todas tus paradas y cómo llegar a la siguiente</small></span><i>›</i></button>'+
    '<button class="tile" id="tMsg"><span class="ti">💬</span><span><b>Mensajes</b><small>'+(nm?nm+' sin leer':'Escríbele a la oficina de despachos')+'</small></span><i>›</i></button>'+
    '<button class="tile" id="tHis"><span class="ti">🗂️</span><span><b>Históricos de servicios</b><small>Entregas, recogidas y cancelados de los últimos 30 días</small></span><i>›</i></button></div>';
  app.innerHTML=h;
  function pintar(){var q=state.q.trim();$('inicio').hidden=!!q;if(!q){$('res').innerHTML='';return;}var r=services().filter(coincide);$('res').innerHTML=r.length?r.map(function(s){return card(s);}).join(''):'<div class="empty">No hay servicios que coincidan.</div>';bindCards('list');}
  bindBusca(pintar);pintar();
  if(sig)$('sigVer').addEventListener('click',function(){state.sel=sig.id;state.desde='list';state.view='detalle';render();});
  if($('tPre'))$('tPre').addEventListener('click',function(){ir('preop');});
  if($('tKm'))$('tKm').addEventListener('click',registrarLlegada);
  if($('tGas'))$('tGas').addEventListener('click',registrarGasto);
  $('tAct').addEventListener('click',function(){ir('rutas');});
  $('tMap').addEventListener('click',function(){state.mapaRuta=null;ir('mapa');});
  $('tMsg').addEventListener('click',function(){ir('mensajes');});
  $('tHis').addEventListener('click',function(){ir('historial');});
}
function vRutas(){
  fab.hidden=false;state.ruta=null;
  var rs=rutasActivas();
  var h='<h2>Servicios activos</h2>'+buscador('Buscar ruta, factura o cliente')+'<div id="lst"></div>';
  app.innerHTML=h;
  function pintar(){var q=state.q.trim(),out='';
    if(q){var r=services().filter(function(s){return !fin(s)&&coincide(s);});out=r.length?r.map(function(s){return card(s);}).join(''):'<div class="empty">No hay servicios activos que coincidan.</div>';
      var rr=rs.filter(function(x){return norm(x.nombre).indexOf(norm(q))>=0;});if(rr.length)out=rr.map(tileRuta).join('')+out;}
    else out=rs.length?rs.map(tileRuta).join(''):'<div class="empty">No tienes rutas ni servicios activos.<br>Toca <b>+</b> para registrar una entrega o recogida.</div>';
    $('lst').innerHTML=out;bindCards('rutas');
    [].forEach.call($('lst').querySelectorAll('[data-r]'),function(b){b.addEventListener('click',function(){state.ruta=b.getAttribute('data-r');state.q='';state.filtro='todos';state.view='ruta';render();});});}
  bindBusca(pintar);pintar();
}
function tileRuta(r){var pct=r.total?Math.round(100*r.hechos/r.total):0;return '<button class="tile ruta-t" data-r="'+esc(r.id)+'"><span class="ti">📍</span><span><b>'+esc(r.nombre)+'</b><small>'+(r.fecha?esc(r.fecha)+' · ':'')+r.abiertos+' por atender · '+r.hechos+' de '+r.total+' listos'+(r.nov?' · '+r.nov+' con novedad':'')+'</small><span class="bar"><span style="width:'+pct+'%"></span></span></span><i>›</i></button>';}
function vRuta(){
  fab.hidden=false;
  var k=state.ruta||'',r=rutasActivas().filter(function(x){return x.id===k;})[0]||{nombre:k?'Ruta':'Sin ruta'};
  var all=services().filter(function(s){return (s.rutaId||'')===k&&s.estado!=='CANCELADO';}),hayOrden=all.some(function(s){return +s.orden&&!fin(s);});
  var h='<button class="back" id="bk">‹ Servicios activos</button><h2>'+esc(r.nombre)+'</h2>'+(r.fecha?'<p class="hint" style="margin-top:-8px">'+esc(r.fecha)+'</p>':'')+
    '<div class="acts"><button class="btn sec" id="verMapa">🗺️ Ver en mapa</button></div>'+
    buscador('Buscar en esta ruta')+chips([['todos','Todos'],['pend','Por atender'],['nov','Novedad'],['listos','Listos']])+'<div id="lst"></div>'+
    '<button class="btn sec" id="addR">+ Agregar factura a esta ruta</button>';
  app.innerHTML=h;
  function pintar(){var l=all.filter(function(s){return coincide(s)&&pasaFiltro(s);}),open=ordenar(l.filter(function(s){return !fin(s);})),done=l.filter(fin);
    var prox=ordenar(all.filter(function(x){return !fin(x)&&x.estado!=='NOVEDAD';}))[0];$('lst').innerHTML=(prox&&!state.q&&state.filtro==='todos'?'<div class="card next"><b>📍 Siguiente parada · '+esc(prox.documento)+'</b><h3>'+esc(prox.cliente)+'</h3></div>':'')+(open.length?open.map(function(s){return card(s);}).join(''):(state.q||state.filtro!=='todos'?'':'<div class="empty">No quedan servicios por atender en esta ruta.</div>'))+(done.length?'<h2 style="margin-top:18px;font-size:16px">Listos</h2>'+done.map(function(s){return card(s);}).join(''):'')+(!l.length&&(state.q||state.filtro!=='todos')?'<div class="empty">Nada coincide con la búsqueda.</div>':'');bindCards('ruta');}
  bindBusca(pintar);pintar();
  $('bk').addEventListener('click',function(){ir('rutas');});
  $('addR').addEventListener('click',function(){state.rutaNuevo=k;state.view='nuevo';render();});
  $('verMapa').addEventListener('click',function(){state.mapaRuta=k;state.view='mapa';render();});

}









function aplicarGeo(paradas,conOrden){var by={};paradas.forEach(function(p){by[p.id]=p;});var l=services();l.forEach(function(s){var p=by[s.id];if(!p)return;if(p.lat!=null){s.geoLat=p.lat;s.geoLng=p.lng;}if(conOrden)s.orden=p.orden||'';});saveServices(l);}
// ---------- mapa del día ----------
var leafletP=null;
function cargarLeaflet(){if(window.L)return Promise.resolve();if(leafletP)return leafletP;leafletP=new Promise(function(res,rej){var c=document.createElement('link');c.rel='stylesheet';c.href='vendor/leaflet/leaflet.css';document.head.appendChild(c);var s=document.createElement('script');s.src='vendor/leaflet/leaflet.js';s.onload=res;s.onerror=function(){leafletP=null;rej(new Error('No se pudo cargar el mapa.'));};document.head.appendChild(s);});return leafletP;}
function vMapa(){
  fab.hidden=true;
  var k=state.mapaRuta,rs=rutasActivas(),r=k?rs.filter(function(x){return x.id===k;})[0]:null;
  app.innerHTML=(k!=null?'<button class="back" id="bk">‹ Volver a la ruta</button>':'')+'<h2>'+(r?esc(r.nombre):'Mapa del día')+'</h2>'+
    (k==null&&rs.length>1?'<div class="chips">'+'<button data-m="" class="on">Todas</button>'+rs.filter(function(x){return x.id;}).map(function(x){return '<button data-m="'+esc(x.id)+'">'+esc(x.nombre)+'</button>';}).join('')+'</div>':'')+
    '<div id="mapa"></div><div id="mapInfo"></div>';
  if($('bk'))$('bk').addEventListener('click',function(){state.ruta=k;state.view='ruta';render();});
  state.mapaFiltro=null;
  each('[data-m]',function(b){b.addEventListener('click',function(){state.mapaFiltro=b.getAttribute('data-m');each('[data-m]',function(x){x.classList.toggle('on',x===b);});dibujar(state.mapaFiltro);});});
  function lista(f){return services().filter(function(s){return !fin(s)&&s.estado!=='CANCELADO'&&(f==null||f===''?(k==null||(s.rutaId||'')===k):(s.rutaId||'')===f);});}
  function dibujar(f){
    var l=ordenar(lista(k!=null?k:f)),info=$('mapInfo');if(!info)return;
    var sig=l.filter(function(s){return s.estado!=='NOVEDAD';})[0];
    info.innerHTML=(sig?'<div class="card next"><span class="kind">SIGUIENTE PARADA</span><h3>'+esc(sig.cliente||sig.documento)+'</h3><div class="hint">'+esc(sig.documento)+(sig.direccion?' · '+esc(sig.direccion):'')+'</div><a class="btn map" target="_blank" rel="noopener" href="'+esc(mapa(sig))+'">📍 Cómo llegar a la siguiente</a>'+(l.length>1?'<a class="btn sec" style="text-align:center;text-decoration:none" target="_blank" rel="noopener" href="'+esc(mapaRuta(l.filter(function(s){return s.estado!=='NOVEDAD';})))+'">Abrir toda la ruta en Google Maps</a>':'')+'</div>':'<div class="empty">No tienes paradas pendientes'+(k!=null?' en esta ruta':'')+'.</div>')+
      (l.length?'<h2 style="font-size:16px">Paradas ('+l.length+')</h2>'+l.map(function(s,i){return card(s,i+1);}).join(''):'');
    bindCards('mapa');
    pintarMapa(l);
  }
  dibujar(null);
  // Ubica en el servidor las direcciones que aún no tienen coordenadas.
  var faltan=lista(k).some(function(s){return !geo(s)&&s.direccion;});
  if(faltan&&navigator.onLine)rpc('despGeoRuta',[k!=null&&k!==''?{rutaId:k}:{todas:true}]).then(function(r){aplicarGeo(r.paradas||[],false);if(state.view==='mapa')dibujar(state.mapaFiltro||null);}).catch(function(){});
}
function pintarMapa(l){
  var el=$('mapa');if(!el)return;
  cargarLeaflet().then(function(){
    if(!$('mapa'))return;if(state.mapa){try{state.mapa.remove();}catch(e){}}
    var oscuro=document.documentElement.getAttribute('data-theme')==='dark';
    var m=state.mapa=L.map('mapa',{zoomControl:true,attributionControl:true}).setView([4.65,-74.1],11);
    // Mapa base de OpenStreetMap (gratis, sin llave). En modo oscuro se oscurece con un filtro CSS.
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap',className:oscuro?'osm-oscuro':''}).addTo(m);
    var pts=[];
    l.forEach(function(s,i){var g=geo(s);if(!g)return;pts.push(g);var col=s.estado==='NOVEDAD'?'#d92d20':s.estado==='EN RUTA'?'#1570ef':'#c4000f';
      L.marker(g,{icon:L.divIcon({className:'',html:'<div class="pin" style="background:'+col+'"><b>'+(i+1)+'</b></div>',iconSize:[30,30],iconAnchor:[15,30]})}).addTo(m)
        .bindPopup('<b>'+esc(s.cliente||s.documento)+'</b><br>'+esc(s.documento)+'<br><a target="_blank" rel="noopener" href="'+esc(mapa(s))+'">Cómo llegar</a>');});
    var u=window.GPS&&GPS.ultimo&&GPS.ultimo();
    function yo(p){L.marker([p.lat,p.lng],{icon:L.divIcon({className:'',html:'<div class="yome"></div>',iconSize:[18,18],iconAnchor:[9,9]}),zIndexOffset:1000}).addTo(m);pts.push([p.lat,p.lng]);}
    if(u)yo(u);
    if(pts.length)m.fitBounds(pts,{padding:[30,30],maxZoom:15});
    if(!u)pos().then(function(p){if(p.lat!=null&&state.mapa===m){yo(p);if(pts.length)m.fitBounds(pts,{padding:[30,30],maxZoom:15});}});
    var sin=l.filter(function(s){return !geo(s);}).length;if(sin&&$('mapInfo'))$('mapInfo').insertAdjacentHTML('afterbegin','<p class="hint">'+sin+' parada(s) sin ubicar en el mapa'+(navigator.onLine?' (se están ubicando)':'')+'.</p>');
    setTimeout(function(){try{m.invalidateSize();}catch(e){}},200);
  }).catch(function(e){if($('mapa'))$('mapa').innerHTML='<div class="empty">'+esc(navigator.onLine?e.message:'Sin señal: el mapa necesita conexión.')+'</div>';});
}
// ---------- mensajes ----------
function vMensajes(){
  app.innerHTML='<h2>Mensajes con despachos</h2><p class="hint" style="margin-top:-6px">La oficina ve lo que escribas aquí.</p><div class="chat" id="chat"></div>';
  var bar=document.createElement('div');bar.className='sendbar';bar.innerHTML='<textarea id="mt" rows="1" placeholder="Escribe un mensaje…"></textarea><button id="ms" aria-label="Enviar">➤</button>';document.body.appendChild(bar);
  pintarChat();leerMsgs(true);
  if(navigator.onLine)rpc('despMensajes',[{marcar:true}]).then(function(r){var pend=msgs().filter(function(m){return m.pendiente;});set(LS.msgs,pend);mezclarMsgs(r);if(state.view==='mensajes')pintarChat();}).catch(function(){});
  function enviar(){var t=$('mt').value.trim();if(!t)return;var id=uid('M'),m={id:id,fecha:new Date().toISOString(),conductor:me(),de:me(),texto:t,pendiente:true};
    var l=msgs();l.push(m);set(LS.msgs,l);if(!enqueue({k:uid('K'),fn:'despEnviarMensaje',args:[{id:id,texto:t}],doc:'mensaje'}))return;$('mt').value='';pintarChat();sync();}
  $('ms').addEventListener('click',enviar);
  $('mt').addEventListener('input',function(){this.style.height='auto';this.style.height=Math.min(120,this.scrollHeight)+'px';});
}
function pintarChat(){var c=$('chat');if(!c)return;var yo=me(),l=msgs();
  c.innerHTML=l.length?l.map(function(m){var mio=String(m.de).toLowerCase()===yo;return '<div class="bub'+(mio?' yo':'')+'">'+esc(m.texto)+'<small>'+(mio?'':esc(m.de)+' · ')+esc(when(m.fecha))+(mio?(m.pendiente?' · ⏳ por enviar':(m.leidoOficina?' · ✓✓ leído':' · ✓ enviado')):'')+'</small></div>';}).join(''):'<div class="empty">Aún no hay mensajes. Escríbele a la oficina si necesitas algo.</div>';
  setTimeout(function(){window.scrollTo(0,document.body.scrollHeight);},30);}
// ---------- ajustes ----------
function vAjustes(){
  var p=pref(),seg=function(id,opts,v){return '<div class="seg" id="'+id+'">'+opts.map(function(o){return '<button type="button" data-v="'+o[0]+'" class="'+(v===o[0]?'on':'')+'">'+o[1]+'</button>';}).join('')+'</div>';};
  app.innerHTML='<button class="back" id="bk">‹ Volver</button><h2>Ajustes</h2><div class="card">'+
    '<label>Tamaño de letra y botones</label>'+seg('sL',[['m','Normal'],['l','Grande'],['xl','Muy grande']],p.letra||'l')+
    '<label>Tema</label>'+seg('sT',[['auto','Automático'],['light','Claro'],['dark','Oscuro']],p.tema||'auto')+
    '<p class="hint">Automático sigue el modo oscuro del celular.</p></div>'+
    '<div class="card"><div class="kv"><span>Usuario</span><div>'+esc((ses()||{}).user||'')+'</div><span>Versión</span><div>'+esc(CONFIG.VERSION)+'<span data-upd-auto></span></div><span>Por enviar</span><div>'+outbox().length+' registro(s)</div></div><button class="btn warn" id="out">Cerrar sesión</button></div>';
  $('bk').addEventListener('click',function(){ir('list');});
  function bindSeg(id,k){[].forEach.call($(id).querySelectorAll('button'),function(b){b.addEventListener('click',function(){var q=pref();q[k]=b.getAttribute('data-v');set(LS.pref,q);aplicarPref();render();});});}
  bindSeg('sL','letra');bindSeg('sT','tema');
  $('out').addEventListener('click',function(){var n=outbox().length;if(n&&!confirm('Tienes '+n+' registro(s) sin enviar. Si sales, se enviarán cuando vuelvas a ingresar con este usuario. ¿Salir?'))return;cerrarSesion();if(window.Operativa)Operativa.cerrarSesion('conductores');});
}
function cerrarSesion(){if(window.GPS)GPS.terminar();var s=ses();if(s&&s.token)call({a:'logout',token:s.token}).catch(function(){});set(LS.ses,{user:s&&s.user,token:null});state.view='login';render();}
// ---------- históricos ----------
function vHistorial(){
  var loc=services().filter(fin),cache=get('dp_hist',null),datos=cache&&cache.list||loc,nota='';
  app.innerHTML='<h2>Históricos de servicios</h2>'+buscador('Buscar factura o cliente')+chips([['todos','Todos'],['ENTREGA','Entregas'],['RECOGIDA','Recogidas']])+'<p class="hint" id="nota"></p><div id="lst"></div>';
  function pintar(){
    if(state.view!=='historial'||!$('lst'))return;$('nota').textContent=nota;
    var list=datos.filter(function(s){return coincide(s)&&pasaFiltro(s);}),g={},orden=[];list.forEach(function(s){var d=String(s.actualizadoEn||s.fechaProgramada||'').slice(0,10);if(!g[d]){g[d]=[];orden.push(d);}g[d].push(s);});
    orden.sort().reverse();
    $('lst').innerHTML=orden.length?orden.map(function(d){return '<div class="ruta"><span>'+esc(d||'Sin fecha')+'</span><small>'+g[d].length+'</small></div>'+g[d].map(function(s){return card(s);}).join('');}).join(''):'<div class="empty">'+(state.q?'Nada coincide con la búsqueda.':'No hay servicios terminados.')+'</div>';
    [].forEach.call($('lst').querySelectorAll('.svc'),function(b){b.addEventListener('click',function(){var id=b.getAttribute('data-id'),x=datos.filter(function(s){return s.id===id;})[0];if(x&&!services().some(function(s){return s.id===id;})){state.hist=x;}state.sel=id;state.desde='historial';state.view='detalle';render();});});
  }
  bindBusca(pintar);nota=navigator.onLine?'Actualizando…':'Sin señal: se muestra lo guardado en el celular.';pintar();
  if(!navigator.onLine)return;
  rpc('despMiHistorial',[30]).then(function(list){set('dp_hist',{list:list,at:Date.now()});datos=list;nota='';pintar();}).catch(function(){nota='No se pudo actualizar; se muestra lo guardado en el celular.';pintar();});
}
// ---------- aviso en el centro de la pantalla ----------
function modal(html){var m=$('modal');if(!m){m=document.createElement('div');m.id='modal';m.className='modal';document.body.appendChild(m);}m.innerHTML='<div class="mbox">'+html+'</div>';m.hidden=false;return m;}
function cerrarModal(){var m=$('modal');if(m){m.hidden=true;m.innerHTML='';}}
function vNuevo(){
  var cfg=get(LS.cfg,{}),veh=(cfg.vehiculos||[]),t=state.tipo,yo=(ses()||{}).user,rs=rutasActivas().filter(function(r){return r.id;}),rsel=state.rutaNuevo||'';
  var vopts='<option value="">Sin vehículo</option>'+veh.map(function(v){return '<option'+(v.conductor===yo?' selected':'')+' value="'+esc(v.placa)+'">'+esc(v.placa+(v.tipo?' · '+v.tipo:'')+(vehiculoOk(v.placa)?'':' (sin preoperacional)'))+'</option>';}).join('');
  var ropts='<option value="">Sin ruta (servicio suelto de hoy)</option>'+rs.map(function(r){return '<option value="'+esc(r.id)+'"'+(r.id===rsel?' selected':'')+'>'+esc(r.nombre+(r.fecha?' · '+r.fecha:''))+'</option>';}).join('');
  app.innerHTML='<button class="back" id="bk">‹ Volver</button><div class="card"><h2>Registrar servicio</h2><div class="seg"><button type="button" data-t="ENTREGA" class="'+(t==='ENTREGA'?'on':'')+'">Entrega</button><button type="button" data-t="RECOGIDA" class="'+(t==='RECOGIDA'?'on':'')+'">Recogida</button></div>'+
    '<form id="f">'+(rs.length?'<label for="ruta">Ruta</label><select id="ruta">'+ropts+'</select>':'')+
    '<label for="doc">'+(t==='ENTREGA'?'Número de factura o documento':'Número de orden o documento')+'</label><div class="docrow"><input id="doc" required inputmode="text" autocapitalize="characters" placeholder="'+(t==='ENTREGA'?'Ej. F7-103769':'Ej. OC-1234')+'">'+(t==='ENTREGA'?'<button type="button" class="btn sec" id="buscar">Buscar</button>':'')+'</div><div id="found"></div>'+
    '<label for="cli">'+(t==='ENTREGA'?'Cliente':'Proveedor o lugar de recogida')+'</label><input id="cli">'+
    '<label for="dir">Dirección</label><input id="dir">'+
    (veh.length?'<label for="veh">Vehículo</label><select id="veh">'+vopts+'</select>':'')+
    '<label for="obs">Observación</label><textarea id="obs" placeholder="Opcional"></textarea>'+
    '<button class="btn pri" id="b">Guardar</button><div class="err" id="e"></div></form></div>';
  $('bk').addEventListener('click',function(){state.rutaNuevo=null;state.view=state.ruta!=null?'ruta':'list';render();});
  [].forEach.call(app.querySelectorAll('.seg button'),function(b){b.addEventListener('click',function(){state.tipo=b.getAttribute('data-t');if($('ruta'))state.rutaNuevo=$('ruta').value;vNuevo();});});
  // Si la factura está en cartera, el cliente se llena solo y queda bloqueado; si no, se piden los datos en el aviso.
  var found=false,last=null,hallado=null;
  function manual(v,motivo){
    modal('<h3>'+esc(motivo)+'</h3><p class="hint">Ingresa los datos para la factura <b>'+esc(v)+'</b>.</p><label for="mcli">Cliente</label><input id="mcli" value="'+esc($('cli').value)+'"><label for="mdir">Dirección</label><input id="mdir" value="'+esc($('dir').value)+'"><div class="err" id="me"></div><div class="row"><button class="btn sec" id="mno">Cambiar número</button><button class="btn pri" id="msi">Continuar</button></div>');
    $('mno').addEventListener('click',function(){cerrarModal();last=null;$('doc').focus();$('doc').select();});
    $('msi').addEventListener('click',function(){if(!$('mcli').value.trim()){$('me').textContent='Escribe el cliente.';return;}$('cli').value=$('mcli').value.trim();$('dir').value=$('mdir').value.trim();cerrarModal();});
    setTimeout(function(){if($('mcli'))$('mcli').focus();},50);
  }
  function buscar(){var v=$('doc').value.trim();if(v===last)return;last=v;$('found').innerHTML='';hallado=null;
    if(found){found=false;$('cli').value='';$('dir').value='';}$('cli').readOnly=false;$('dir').readOnly=false;
    if(v.length<3)return;
    if(!navigator.onLine)return manual(v,'Sin señal para buscar la factura');
    modal('<div class="spin"></div><h3>Buscando factura…</h3><p class="hint">'+esc(v)+'</p>');
    rpc('despBuscarDocumento',[v]).then(function(r){if(!$('doc')||$('doc').value.trim()!==v){cerrarModal();return;}
      if(!r)return manual(v,'No encontramos la factura en cartera');
      hallado=r;
      modal('<h3>Factura encontrada</h3><div class="kv"><span>Factura</span><div>'+esc(r.documento)+'</div><span>Cliente</span><div>'+esc(r.cliente)+'</div>'+(r.identificacion?'<span>NIT / C.C.</span><div>'+esc(r.identificacion)+'</div>':'')+'<span>Dirección</span><div>'+esc(r.direccion||'—')+'</div>'+(r.ciudad?'<span>Ciudad</span><div>'+esc(r.ciudad)+'</div>':'')+(r.telefono?'<span>Teléfono</span><div>'+esc(r.telefono)+'</div>':'')+(r.vendedor?'<span>Asesor</span><div>'+esc(r.vendedor)+'</div>':'')+'</div><div class="row"><button class="btn sec" id="mno">Cambiar número</button><button class="btn ok" id="msi">Usar estos datos</button></div>');
      $('mno').addEventListener('click',function(){cerrarModal();last=null;$('doc').focus();$('doc').select();});
      $('msi').addEventListener('click',function(){found=true;$('cli').value=r.cliente;$('cli').readOnly=true;if(r.direccionFija||(!$('dir').value&&r.direccion))$('dir').value=r.direccion||'';$('dir').readOnly=!!r.direccionFija;
        $('found').innerHTML='<div class="found">'+esc(r.cliente)+'<br><small>'+esc([r.identificacion,r.telefono?'Tel. '+r.telefono:'',r.ciudad,r.vendedor?'Asesor: '+r.vendedor:''].filter(String).join(' · '))+'</small></div>';cerrarModal();});
    }).catch(function(e){if(e&&/SESION_EXPIRADA|CAMBIO_CONTRASENA/.test(e.message)){cerrarModal();return;}manual(v,'No se pudo buscar la factura');});}
  if(t==='ENTREGA'){$('doc').addEventListener('change',buscar);$('buscar').addEventListener('click',function(){last=null;buscar();});}
  $('f').addEventListener('submit',function(ev){ev.preventDefault();var doc=$('doc').value.trim();if(!doc){$('e').textContent='Escribe el número del documento.';return;}
    if(t==='ENTREGA'&&!found&&!$('cli').value.trim()){last=null;buscar();return;}
    var vsel=$('veh')?$('veh').value:'';if(vsel&&!vehiculoOk(vsel)){modal('<h3>Vehículo sin preoperacional</h3><p class="hint">'+esc(vsel)+' no está disponible para montar rutas hoy. Haz la preoperacional o pídele al jefe de despachos que lo habilite.</p><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Hacer preoperacional</button></div>');$('mno').addEventListener('click',cerrarModal);$('msi').addEventListener('click',function(){cerrarModal();state.preVeh=vsel;ir('preop');});return;}
    var rid=$('ruta')?$('ruta').value:'',ru=rs.filter(function(r){return r.id===rid;})[0];
    var s={id:uid('S'),tipo:t,documento:doc,cliente:$('cli').value.trim(),direccion:$('dir').value.trim(),observacion:$('obs').value.trim(),vehiculo:$('veh')?$('veh').value:'',fechaProgramada:ru&&/^\d{4}-\d{2}-\d{2}$/.test(ru.fecha)?ru.fecha:today(),rutaId:ru?ru.id:''};
    var local=Object.assign({},s,{ruta:ru?ru.nombre:'',estado:'PROGRAMADO',conductor:yo,creadoPor:yo,creadoEn:new Date().toISOString(),pendiente:true});
    if(hallado&&found){local.telefono=hallado.telefono||'';local.ciudad=hallado.ciudad||'';}
    if(!enqueue({k:uid('K'),fn:'despRegistrarServicio',args:[s],local:local,doc:doc}))return;
    var l=services();l.unshift(local);saveServices(l);var v=get(LS.vistos,{});v[s.id]=1;set(LS.vistos,v);
    toast('Guardado'+(ru?' en '+ru.nombre:'')+'.');state.rutaNuevo=null;
    state.ruta=ru?ru.id:'';state.view='ruta';render();sync();});
}
function vDetalle(){
  var s=services().filter(function(x){return x.id===state.sel;})[0]||(state.hist&&state.hist.id===state.sel?state.hist:null);if(!s){state.view='list';return render();}
  var f=fin(s),cierre=s.tipo==='RECOGIDA'?'RECOGIDO':'ENTREGADO',tel=String(s.telefono||'').replace(/[^0-9+]/g,'');
  var h='<button class="back" id="bk">‹ Volver</button><div class="card"><div class="top" style="display:flex;justify-content:space-between"><span class="kind">'+esc(s.tipo)+(s.orden&&!f?' · PARADA '+esc(s.orden):'')+'</span><span>'+(s.parcial==='SI'&&f?'<span class="tag t-PARCIAL">PARCIAL</span> ':'')+'<span class="tag t-'+cls(s.estado)+'">'+esc(s.estado)+'</span></span></div><h2 style="margin-top:6px">'+esc(s.documento)+'</h2><div class="kv">'+
    '<span>'+(s.tipo==='RECOGIDA'?'Proveedor':'Cliente')+'</span><div>'+esc(s.cliente||'—')+'</div><span>Dirección</span><div>'+esc(s.direccion||'—')+'</div>'+(s.ciudad&&!/^\d+$/.test(String(s.ciudad))?'<span>Ciudad</span><div>'+esc(s.ciudad)+'</div>':'')+(s.telefono?'<span>Teléfono</span><div><a href="tel:'+esc(tel)+'">'+esc(s.telefono)+'</a></div>':'')+(s.ruta?'<span>Ruta</span><div>'+esc(s.ruta)+'</div>':'')+(s.fechaProgramada?'<span>Fecha</span><div>'+esc(String(s.fechaProgramada).slice(0,10))+'</div>':'')+(s.vehiculo?'<span>Vehículo</span><div>'+esc(s.vehiculo)+'</div>':'')+(s.observacion?'<span>Observación</span><div>'+esc(s.observacion)+'</div>':'')+(s.motivoNovedad?'<span>Novedad</span><div>'+esc(s.motivoNovedad)+'</div>':'')+
    '<span>Registrado</span><div>'+esc(when(s.creadoEn))+'</div></div>'+((s.direccion||geo(s))&&!f?'<a class="btn map" target="_blank" rel="noopener" href="'+esc(mapa(s))+'">📍 Cómo llegar</a>':'')+(s.pendiente?'<p class="pend">Hay cambios pendientes de enviar.</p>':'')+(s.estado==='CANCELADO'?'<p class="hint">La oficina canceló este servicio.</p>':'')+'</div>';
  var antes=anterior(s,services());
  if(antes)h+='<p class="hint">Primero atiende '+esc(antes.documento)+' o registra su novedad.</p>';
  if(!f&&!antes){
    // Primero se inicia la ruta; después se puede entregar o reportar novedad.
    if(s.estado==='PROGRAMADO')h+='<button class="btn pri" data-go="EN RUTA">Iniciar ruta</button><p class="hint" style="text-align:center">Inicia la ruta para poder marcar '+(cierre==='ENTREGADO'?'entregado':'recogido')+' o reportar una novedad.</p>';
    else h+='<button class="btn ok" data-go="'+cierre+'">'+(cierre==='ENTREGADO'?'Marcar entregado':'Marcar recogido')+'</button><button class="btn warn" data-go="NOVEDAD">Reportar novedad</button>';
  }
  app.innerHTML=h;
  if(!f&&s.tipo!=='RECOGIDA')productos(s).catch(function(){});
  $('bk').addEventListener('click',function(){state.hist=null;if(state.desde==='historial')state.view='historial';else if(state.desde==='list')state.view='list';else if(state.desde==='mapa')state.view='mapa';else if(state.desde==='rutas')state.view='rutas';else{state.ruta=s.rutaId||'';state.view='ruta';}render();});
  each('[data-go]',function(b){b.addEventListener('click',function(){var e=b.getAttribute('data-go');if(e==='EN RUTA')return iniciarRuta(s);state.cambio=e;state.view='cambio';render();});});
}
function vCambio(){
  var s=services().filter(function(x){return x.id===state.sel;})[0];if(!s){state.view='list';return render();}
  var nov=state.cambio==='NOVEDAD',cfg=get(LS.cfg,{}),mot=cfg.motivos||['Cliente ausente','Dirección errada','Rechazo total','Rechazo parcial','Producto dañado','Envase roto','Faltante','Materia prima no conforme','Vehículo varado','Otro'];
  var hold={fotos:[]},parcial=false,motOpts='<option value="">Elige el motivo</option>'+mot.map(function(m){return '<option>'+esc(m)+'</option>';}).join('');
  var ent=state.cambio==='ENTREGADO';
  app.innerHTML='<button class="back" id="bk">‹ Volver</button><div class="card"><h2>'+(nov?'Reportar novedad':(ent?'Confirmar entrega':'Confirmar recogida'))+'</h2><p class="hint">'+esc(s.documento)+' · '+esc(s.cliente||'')+'</p><form id="f">'+
    (nov?'<label for="mot">Motivo</label><select id="mot" required>'+motOpts+'</select>':
      '<label>¿Cómo fue '+(ent?'la entrega':'la recogida')+'?</label><div class="seg" id="tipoE"><button type="button" data-p="0" class="on">Completa</button><button type="button" data-p="1">Parcial</button></div>'+
      '<div id="parc" hidden>'+(ent?'<label>Productos que el cliente no recibió</label><p class="hint" style="margin-top:0">Busca el producto y escribe la cantidad que no recibió.</p><div class="search"><input id="pq" type="search" placeholder="Buscar producto o código" autocomplete="off"></div><div id="prods" class="prods"><p class="hint">Cargando productos de la factura…</p></div><div id="psel" class="hint"></div>':'')+
      '<label for="dev">'+(ent?'¿Algo más que no se entregó? (opcional si marcaste productos)':'¿Qué no se recogió?')+'</label><textarea id="dev" placeholder="'+(ent?'Ej. producto que no aparece en la lista':'Ej. 2 canecas de 55 gal.')+'"></textarea><label for="mot">Motivo</label><select id="mot">'+motOpts+'</select><p class="hint">Despachos decide si reprograma lo pendiente o lo cierra.</p></div>')+
    '<label for="det">'+(nov?'¿Qué pasó?':'Nota (opcional)')+'</label><textarea id="det"'+(nov?' required':'')+'></textarea>'+photoField()+
    '<button class="btn '+(nov?'pri':'ok')+'" id="b">'+(nov?'Enviar novedad':'Confirmar')+'</button><div class="err" id="e"></div></form><p class="hint">Se guarda la ubicación del celular si das permiso.</p></div>';
  bindPhoto(hold);
  var prods=null;
  if(!nov&&ent)productos(s).then(function(l){prods=l||[];pintarProds(prods);}).catch(function(e){prods=[];if($('prods'))$('prods').innerHTML='<p class="hint">'+esc(navigator.onLine?'No se pudieron cargar los productos: '+(e&&e.message||''):'Sin señal: escribe abajo qué no se entregó.')+'</p>';});
  if(!nov)[].forEach.call($('tipoE').querySelectorAll('button'),function(b){b.addEventListener('click',function(){parcial=b.getAttribute('data-p')==='1';[].forEach.call($('tipoE').querySelectorAll('button'),function(x){x.classList.toggle('on',x===b);});$('parc').hidden=!parcial;$('b').textContent=parcial?'Confirmar '+(ent?'entrega':'recogida')+' parcial':'Confirmar';});});
  $('bk').addEventListener('click',function(){state.view='detalle';render();});
  $('f').addEventListener('submit',function(ev){ev.preventDefault();
    if(nov&&!$('mot').value){$('e').textContent='Elige el motivo.';return;}
    var items=parcial&&ent?leerProds(prods):[];if(items===null){$('e').textContent='Hay una cantidad no recibida mayor que la facturada.';return;}
    if(parcial&&!items.length&&!$('dev').value.trim()){$('e').textContent=ent?'Marca los productos que no recibió o escribe qué no se entregó.':'Escribe qué no se recogió.';return;}
    if(parcial&&!$('mot').value){$('e').textContent='Elige el motivo de la '+(ent?'entrega':'recogida')+' parcial.';return;}
    $('b').disabled=true;cambiar(s,state.cambio,{motivo:nov||parcial?$('mot').value:'',detalle:$('det').value.trim(),fotos:hold.fotos,parcial:parcial,devuelto:parcial?$('dev').value.trim():'',items:items});});
}
// Productos de la factura (para la entrega parcial). Se guardan en el celular para usarlos sin señal.
function productos(s){var c=get(LS.prod,{}),k=String(s.documento||''),x=c[k];if(x&&Date.now()-x.t<12*3600e3&&x.p.length)return Promise.resolve(x.p);
  if(!navigator.onLine)return x?Promise.resolve(x.p):Promise.reject(new Error('Sin señal'));
  return rpc('despProductosFactura',[k]).then(function(r){var l=(r&&r.productos)||[];var c2=get(LS.prod,{});Object.keys(c2).forEach(function(d){if(Date.now()-c2[d].t>3*86400e3)delete c2[d];});c2[k]={t:Date.now(),p:l};set(LS.prod,c2);return l;});}
function fmtCant(n){return String(Math.round(Number(n||0)*1000)/1000).replace('.',',');}
function pintarProds(l){var box=$('prods');if(!box)return;
  if(!l.length){box.innerHTML='<p class="hint">Esta factura no tiene productos cargados. Escribe abajo qué no se entregó.</p>';var q=$('pq');if(q)q.parentNode.hidden=true;return;}
  box.innerHTML=l.map(function(p,i){return '<div class="prod" data-i="'+i+'" data-t="'+esc((p.producto+' '+p.descripcion).toLowerCase())+'"><div class="prod-d"><b>'+esc(p.descripcion||p.producto)+'</b><small>'+esc(p.producto)+' · Facturado: '+esc(fmtCant(p.cantidad))+'</small></div><input type="number" inputmode="decimal" min="0" step="any" max="'+esc(p.cantidad)+'" placeholder="0" aria-label="No recibido de '+esc(p.descripcion||p.producto)+'"></div>';}).join('')+'<p class="hint" id="pnone" hidden>Ningún producto coincide con la búsqueda.</p>';
  var q=$('pq');if(q)q.addEventListener('input',function(){var t=q.value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/\s+/).filter(String),n=0;
    [].forEach.call(box.querySelectorAll('.prod'),function(d){var tx=d.getAttribute('data-t').normalize('NFD').replace(/[\u0300-\u036f]/g,''),ok=t.every(function(w){return tx.indexOf(w)>=0;})||Number(d.querySelector('input').value)>0;d.hidden=!ok;if(ok)n++;});$('pnone').hidden=n>0;});
  box.addEventListener('input',function(e){if(e.target.tagName!=='INPUT')return;var d=e.target.closest('.prod'),v=Number(String(e.target.value).replace(',','.')),mx=Number(e.target.getAttribute('max'));d.classList.toggle('on',v>0);d.classList.toggle('bad',v>mx);
    var n=box.querySelectorAll('.prod.on').length;$('psel').textContent=n?n+' producto(s) marcados como no recibidos.':'';});}
function leerProds(l){if(!l||!l.length||!$('prods'))return [];var out=[],mal=false;
  [].forEach.call($('prods').querySelectorAll('.prod'),function(d){var p=l[+d.getAttribute('data-i')],v=Number(String(d.querySelector('input').value).replace(',','.'));if(!(v>0))return;if(p.cantidad>0&&v>p.cantidad)mal=true;out.push({producto:p.producto,descripcion:p.descripcion,cantidad:p.cantidad,noRecibido:v});});
  return mal?null:out;}
function cambiar(s,estado,o){
  if(vencido(s,today())||anterior(s,services())){toast('Servicio vencido o fuera de turno. Revisa la ruta.');return;}
  var ev={id:uid('E'),servicioId:s.id,estado:estado,motivo:o.motivo||'',detalle:o.detalle||'',fechaHora:new Date().toISOString(),sinSenal:!navigator.onLine};
  if(o.vehiculo)ev.vehiculo=o.vehiculo;
  if(o.parcial){ev.parcial=true;ev.devuelto=o.devuelto;if(o.items&&o.items.length)ev.items=o.items;}
  var op={k:uid('K'),fn:'despCambiarEstado',args:[ev],servicioId:s.id,doc:s.documento};if(o.fotos&&o.fotos.length)op.fotos=o.fotos.slice();
  if(!enqueue(op)){if(op.fotos){delete op.fotos;if(!enqueue(op))return;toast('Se guardó sin las fotos por falta de espacio.');}else return;}
  var cambio={estado:estado,motivoNovedad:estado==='NOVEDAD'?ev.motivo:'',parcial:o.parcial?'SI':'',pendiente:true};if(o.vehiculo)cambio.vehiculo=o.vehiculo;
  patchLocal(s.id,cambio);
  if(estado==='EN RUTA'&&window.GPS)GPS.iniciar();
  toast(estado==='NOVEDAD'?'Novedad registrada.':o.parcial?'Entrega parcial registrada.':'Estado actualizado.');if(estado!=='EN RUTA'){state.ruta=s.rutaId||'';state.view='ruta';}else state.view='detalle';render();
  pos().then(function(p){if(p.lat!=null){var q=outbox();q.forEach(function(x){if(x.k===op.k&&x.args[0]){x.args[0].lat=p.lat;x.args[0].lng=p.lng;}});set(LS.out,q);}sync();});
}

// ---------- preoperacional del vehículo ----------
// El vehículo queda disponible para montar rutas del día cuando su preoperacional es APTO o el jefe de despachos lo habilita.
function preopLocal(){var x=get('dp_preop_hoy',null);return x&&x.fecha===today()?x:null;}
function vehiculoOk(placa){var p=(get(LS.cfg,{}).preop)||{};if(!placa||p.obligatoria===false||!p.items)return true;placa=String(placa).toUpperCase();
  var l=preopLocal();if(l&&l.vehiculo===placa)return l.resultado==='APTO';var e=p.fecha===today()?(p.estado||{})[placa]:'';return e==='APTO'||e==='HABILITADO';}
function vehiculosDisponibles(){return (get(LS.cfg,{}).vehiculos||[]).filter(function(v){return vehiculoOk(v.placa);});}
// El que se preselecciona al iniciar ruta: el del servicio, el de la preoperacional de hoy, el asignado o el único disponible.
function vehiculoSugerido(s){var l=vehiculosDisponibles(),p=preopLocal(),yo=(ses()||{}).user,
  c=[s.vehiculo,p&&p.vehiculo,((get(LS.cfg,{}).preop||{}).mia||{}).vehiculo,(l.filter(function(v){return v.conductor===yo;})[0]||{}).placa,l.length===1?l[0].placa:''];
  for(var i=0;i<c.length;i++){var x=String(c[i]||'').toUpperCase();if(x&&l.some(function(v){return String(v.placa).toUpperCase()===x;}))return x;}return '';}
function iniciarRuta(s){
  var l=vehiculosDisponibles(),sug=vehiculoSugerido(s);
  if(!l.length){modal('<h3>No hay vehículos disponibles</h3><p class="hint">Para iniciar la ruta necesitas un vehículo con preoperacional de hoy o habilitado por el jefe de despachos.</p><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Hacer preoperacional</button></div>');
    $('mno').addEventListener('click',cerrarModal);$('msi').addEventListener('click',function(){cerrarModal();state.preVeh=s.vehiculo||null;ir('preop');});return;}
  modal('<h3>¿En qué vehículo sales?</h3><label for="mveh">Vehículo disponible</label><select id="mveh"><option value="">Elige el vehículo</option>'+l.map(function(v){return '<option value="'+esc(v.placa)+'"'+(String(v.placa).toUpperCase()===sug?' selected':'')+'>'+esc(v.placa+(v.tipo?' · '+v.tipo:''))+'</option>';}).join('')+'</select><div class="err" id="me"></div><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Iniciar ruta</button></div>');
  $('mno').addEventListener('click',cerrarModal);
  $('msi').addEventListener('click',function(){var p=$('mveh').value;if(!p){$('me').textContent='Elige el vehículo.';return;}cerrarModal();cambiar(s,'EN RUTA',{vehiculo:p});});
}
function preopCard(){var p=(get(LS.cfg,{}).preop)||{};if(!p.items)return '';var l=preopLocal(),m=p.fecha===today()?p.mia:null,hecha=l||m;
  if(hecha&&hecha.resultado!=='APTO'&&p.fecha===today()&&(p.estado||{})[hecha.vehiculo]==='HABILITADO')return '<button class="tile" id="tPre"><span class="ti">✅</span><span><b>Vehículo habilitado</b><small>'+esc(hecha.vehiculo)+' · el jefe de despachos lo habilitó para hoy</small></span><i>›</i></button>';
  if(hecha)return '<button class="tile" id="tPre"><span class="ti">'+(hecha.resultado==='APTO'?'✅':'⛔')+'</span><span><b>Preoperacional '+(hecha.resultado==='APTO'?'hecha':'NO APTA')+'</b><small>'+esc(hecha.vehiculo)+' · '+(hecha.resultado==='APTO'?'disponible para rutas hoy':'el jefe de despachos debe habilitarlo')+(l&&l.pendiente?' · por enviar':'')+'</small></span><i>›</i></button>';
  return '<button class="tile" id="tPre" style="border:2px solid var(--warn)"><span class="ti">📝</span><span><b>Haz la preoperacional</b><small>Sin ella tu vehículo no queda disponible para las rutas de hoy</small></span><i>›</i></button>';}
// ---------- kilometraje al volver a la empresa ----------
// El último registrado es el que está por enviar (preoperacional o llegada) o, si no hay, el del servidor.
function ultimoKm(placa){
  var p=String(placa||'').toUpperCase(),q=outbox().filter(function(op){var a=op.args&&op.args[0];return (op.fn==='despPreoperacional'||op.fn==='despLlegada')&&a&&String(a.vehiculo).toUpperCase()===p;});
  return q.length?Number(q[q.length-1].args[0].km):Number((((get(LS.cfg,{}).km)||{}).ultimos||{})[p])||0;
}
// Devuelve el problema con la lectura escrita, o '' si sirve. El servidor vuelve a revisar lo mismo.
function errorKm(texto,ultimo){
  var t=String(texto||'').trim().replace(/[.\s]/g,'');
  if(!/^\d{1,7}$/.test(t)||!Number(t))return 'Escribe el kilometraje en números enteros.';
  if(ultimo&&Number(t)<ultimo)return 'No puede ser menor que el último registrado ('+ultimo+'). Revisa el tablero.';
  if(ultimo&&Number(t)-ultimo>2000)return 'Son más de 2000 km desde el último registrado ('+ultimo+'). Revisa el número.';
  return '';
}
// Solo aparece cuando el servidor ya recibe lecturas de llegada (cfg.km).
function llegadaCard(){
  if(!get(LS.cfg,{}).km)return '';var u=get('dp_llegada',null);
  return '<button class="tile" id="tKm"><span class="ti">🏁</span><span><b>Llegué a la empresa</b><small>'+(u&&u.fecha===today()?'Registrado hoy: '+esc(u.vehiculo)+' · '+esc(u.km)+' km':'Marca el kilometraje del vehículo al volver')+'</small></span><i>›</i></button>';
}
function registrarLlegada(){
  var cfg=get(LS.cfg,{}),veh=cfg.vehiculos||[],p=preopLocal(),enRuta=services().filter(function(s){return s.vehiculo&&String(s.actualizadoEn||s.fechaProgramada||'').slice(0,10)===today();})[0],
    sel=String((p&&p.vehiculo)||(((cfg.preop||{}).mia)||{}).vehiculo||(enRuta&&enRuta.vehiculo)||'').toUpperCase();
  modal('<h3>Kilometraje de llegada</h3><label for="lv">Vehículo</label><select id="lv"><option value="">Elige el vehículo</option>'+veh.map(function(v){return '<option value="'+esc(v.placa)+'"'+(String(v.placa).toUpperCase()===sel?' selected':'')+'>'+esc(v.placa+(v.tipo?' · '+v.tipo:''))+'</option>';}).join('')+'</select>'+
    '<label for="lk">Kilometraje que marca el tablero</label><input id="lk" inputmode="numeric" placeholder="Ej. 120580"><p class="hint" id="lu"></p><div class="err" id="le"></div><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Guardar</button></div>');
  function ayuda(){var u=ultimoKm($('lv').value);$('lu').textContent=u?'Último registrado: '+u+' km':'';}
  $('lv').addEventListener('change',ayuda);ayuda();
  $('mno').addEventListener('click',cerrarModal);
  $('msi').addEventListener('click',function(){
    var placa=$('lv').value,u=ultimoKm(placa),e=placa?errorKm($('lk').value,u):'Elige el vehículo.';if(e){$('le').textContent=e;return;}
    var km=Number($('lk').value.replace(/[.\s]/g,''));
    if(!enqueue({k:uid('K'),fn:'despLlegada',args:[{id:uid('L'),vehiculo:placa,km:km,fechaHora:new Date().toISOString(),sinSenal:!navigator.onLine}],doc:'kilometraje '+placa}))return;
    set('dp_llegada',{fecha:today(),vehiculo:placa,km:km});cerrarModal();toast(u?'Guardado: '+(km-u)+' km desde el último registro.':'Kilometraje guardado.');render();sync();
  });
}
// Gastos de viajes largos: peajes, hospedaje y alimentación.
function gastoCard(){
  if(!get(LS.cfg,{}).km)return '';
  return '<button class="tile" id="tGas"><span class="ti">🧾</span><span><b>Gastos del viaje</b><small>Peajes, hospedaje y alimentación en viajes largos</small></span><i>›</i></button>';
}
function registrarGasto(){
  var cfg=get(LS.cfg,{}),veh=cfg.vehiculos||[],p=preopLocal(),sel=String((p&&p.vehiculo)||(((cfg.preop||{}).mia)||{}).vehiculo||'').toUpperCase();
  modal('<h3>Gasto del viaje</h3><label for="gv">Vehículo</label><select id="gv"><option value="">Elige el vehículo</option>'+veh.map(function(v){return '<option value="'+esc(v.placa)+'"'+(String(v.placa).toUpperCase()===sel?' selected':'')+'>'+esc(v.placa+(v.tipo?' · '+v.tipo:''))+'</option>';}).join('')+'</select>'+
    '<label for="gt">Tipo</label><select id="gt"><option value="">Elige el gasto</option><option value="PEAJE">Peaje</option><option value="HOSPEDAJE">Hospedaje</option><option value="ALIMENTACION">Alimentación</option></select>'+
    '<label for="gm">Valor en pesos</label><input id="gm" inputmode="numeric" placeholder="Ej. 18500"><label for="gf">Fecha</label><input id="gf" type="date" value="'+today()+'" max="'+today()+'"><label for="gn">Nota (opcional)</label><input id="gn" maxlength="200">'+
    '<div class="err" id="ge"></div><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Guardar</button></div>');
  $('mno').addEventListener('click',cerrarModal);
  $('msi').addEventListener('click',function(){
    var placa=$('gv').value,tipo=$('gt').value,valor=Number($('gm').value.replace(/[$.\s]/g,'')),fecha=$('gf').value;
    var e=!placa?'Elige el vehículo.':!tipo?'Elige el tipo de gasto.':!(valor>0&&valor<=20000000&&Math.floor(valor)===valor)?'Escribe el valor en pesos, sin decimales.':!fecha||fecha>today()?'Revisa la fecha.':'';
    if(e){$('ge').textContent=e;return;}
    if(!enqueue({k:uid('K'),fn:'despGasto',args:[{id:uid('G'),vehiculo:placa,tipo:tipo,valor:valor,fecha:fecha,nota:$('gn').value.trim(),sinSenal:!navigator.onLine}],doc:'gasto '+placa}))return;
    cerrarModal();toast('Gasto guardado.');render();sync();
  });
}
function preopPreguntas(p){// v1.11: preguntas con tipo (F-PR-23); si el servidor es anterior, la lista vieja de 22 ítems (Bien/Mal/N/A)
  if(Array.isArray(p.preguntas)&&p.preguntas.length)return p.preguntas.map(function(q){return {p:q.p,t:q.t==='SN'?'SN':'BM',ok:q.t==='SN'?(q.ok==='NO'?'NO':'SI'):'B',opc:!!q.opc,crit:!!q.crit};});
  var crit=p.criticos||[];return (p.items||[]).map(function(it){return {p:it,t:'BMN',ok:'B',opc:false,crit:crit.indexOf(it)>=0};});}
function preopMalo(q,v){return !!v&&(q.t==='SN'?v!==q.ok:v==='M');}
function vPreop(){
  var cfg=get(LS.cfg,{}),p=cfg.preop||{},qs=preopPreguntas(p),f23=!!(p.formato&&p.preguntas&&p.preguntas.length),todasCrit=f23&&qs.every(function(q){return q.opc||q.crit;}),veh=cfg.vehiculos||[],yo=(ses()||{}).user,sel=state.preVeh||((veh.filter(function(v){return v.conductor===yo;})[0]||{}).placa)||'';
  var hold={tablero:null,items:{},obs:{},fotos:{}},l=preopLocal();
  if(!qs.length){app.innerHTML='<button class="back" id="bk">‹ Volver</button><div class="empty">Sincroniza para cargar la lista de la preoperacional.</div>';$('bk').addEventListener('click',function(){ir('list');});return;}
  var BT={BM:[['B','Bien'],['M','Mal']],SN:[['SI','Sí'],['NO','No']],BMN:[['B','Bien'],['M','Mal'],['NA','N/A']]};
  app.innerHTML='<button class="back" id="bk">‹ Volver</button><form id="f"><div class="card"><h2>Preoperacional del vehículo</h2>'+(f23?'<p class="hint" style="margin-top:-6px">'+esc(p.formato)+(p.titulo?' · '+esc(p.titulo):'')+'</p>':'')+(l?'<p class="hint">Ya hiciste hoy la de '+esc(l.vehiculo)+' ('+esc(l.resultado)+'). Puedes hacer otra si cambias de vehículo.</p>':'')+
    '<label for="pv">Vehículo</label><select id="pv" required><option value="">Elige el vehículo</option>'+veh.map(function(v){return '<option value="'+esc(v.placa)+'"'+(String(v.placa)===sel?' selected':'')+'>'+esc(v.placa+(v.tipo?' · '+v.tipo:''))+'</option>';}).join('')+'</select>'+
    '<label for="km">Kilometraje</label><input id="km" inputmode="numeric" placeholder="Ej. 120500" required>'+
    '<label>Foto del tablero (obligatoria)</label><div class="photos" id="ftab"></div><input type="file" id="ftabIn" accept="image/*" capture="environment" hidden><button type="button" class="addfoto" id="ftabBt">📷 Tomar foto del tablero</button></div>'+
    '<div class="card"><h2 style="font-size:17px">Revisión <small class="pcnt" id="pcnt">0 de '+qs.filter(function(q){return !q.opc;}).length+'</small></h2><p class="hint" style="margin-top:-6px">Responde cada punto. Si algo está mal, escribe qué pasa'+(f23?' (y toma una foto si es una falla del vehículo)':' y toma una foto')+'. '+(todasCrit?'Todos los puntos obligatorios son críticos: si alguno está mal, el vehículo queda NO APTO. Los opcionales solo se reportan.':'⚠️ = crítico: si está mal, el vehículo queda NO APTO.')+'</p>'+
    qs.map(function(q,i){return '<div class="pit" data-i="'+i+'"><div class="pit-h"><b>'+(q.crit&&!todasCrit?'⚠️ ':'')+esc(q.p)+'</b>'+(q.opc?' <small class="hint">(opcional)</small>':'')+'</div><div class="seg">'+BT[q.t].map(function(o){return '<button type="button" data-v="'+o[0]+'" class="'+(o[0]==='NA'?'':(preopMalo(q,o[0])?'bad':'good'))+'">'+o[1]+'</button>';}).join('')+'</div>'+
      '<div class="pit-m" hidden><textarea placeholder="¿Qué pasa?"></textarea><div class="photos"></div><input type="file" accept="image/*" capture="environment" hidden><button type="button" class="addfoto">📷 Foto'+(q.t==='SN'?' (opcional)':' de la falla')+'</button></div></div>';}).join('')+
    '<label for="pobs">'+(f23?'Observaciones (obligatorio; si no hay, escribe "Ninguna")':'Observación general (opcional)')+'</label><textarea id="pobs"></textarea><button class="btn pri" id="b">Enviar preoperacional</button><div class="err" id="e"></div></div></form>';
  $('bk').addEventListener('click',function(){state.preVeh=null;ir('list');});
  function foto1(inp,bt,box,setter){bt.addEventListener('click',function(){inp.click();});inp.addEventListener('change',function(){var f=this.files&&this.files[0];this.value='';if(!f)return;shrink(f).then(function(d){setter(d);box.innerHTML='<div><img src="'+d+'" alt=""><button type="button" aria-label="Quitar">✕</button></div>';bt.hidden=true;box.querySelector('button').addEventListener('click',function(){setter(null);box.innerHTML='';bt.hidden=false;});}).catch(function(e){toast(e.message);});});}
  function cuenta(){$('pcnt').textContent=qs.filter(function(q){return !q.opc&&hold.items[q.p];}).length+' de '+qs.filter(function(q){return !q.opc;}).length;}
  foto1($('ftabIn'),$('ftabBt'),$('ftab'),function(d){hold.tablero=d;});
  each('.pit',function(d){var q=qs[+d.getAttribute('data-i')],it=q.p,m=d.querySelector('.pit-m');
    [].forEach.call(d.querySelectorAll('.seg button'),function(b){b.addEventListener('click',function(){hold.items[it]=b.getAttribute('data-v');[].forEach.call(d.querySelectorAll('.seg button'),function(x){x.classList.toggle('on',x===b);});m.hidden=!preopMalo(q,hold.items[it]);d.classList.remove('falta');cuenta();});});
    m.querySelector('textarea').addEventListener('input',function(){hold.obs[it]=this.value;});
    foto1(m.querySelector('input'),m.querySelector('.addfoto'),m.querySelector('.photos'),function(x){if(x)hold.fotos[it]=x;else delete hold.fotos[it];});});
  $('f').addEventListener('submit',function(ev){ev.preventDefault();var e=$('e');e.textContent='';
    var placa=$('pv').value,km=$('km').value.replace(/[^\d]/g,''),pobs=$('pobs').value.trim();
    if(!placa){e.textContent='Elige el vehículo.';return;}if(!km){e.textContent='Escribe el kilometraje.';return;}if(!hold.tablero){e.textContent='Toma la foto del tablero.';return;}
    var falta=qs.filter(function(q){return !q.opc&&!hold.items[q.p];});if(falta.length){each('.pit',function(d){var q=qs[+d.getAttribute('data-i')];if(!q.opc&&!hold.items[q.p])d.classList.add('falta');});var d0=document.querySelector('.pit.falta');if(d0&&d0.scrollIntoView)d0.scrollIntoView({block:'center',behavior:'smooth'});e.textContent='Falta revisar: '+falta.slice(0,3).map(function(q){return q.p;}).join(', ')+(falta.length>3?' y '+(falta.length-3)+' más':'')+'.';return;}
    var malos=qs.filter(function(q){return preopMalo(q,hold.items[q.p]);});
    for(var i=0;i<malos.length;i++){var it=malos[i].p;if(!String(hold.obs[it]||'').trim()){e.textContent='Escribe qué pasa con: '+it+'.';return;}if(malos[i].t!=='SN'&&!hold.fotos[it]){e.textContent='Toma la foto de la falla: '+it+'.';return;}}
    if(f23&&!pobs){e.textContent='Escribe las observaciones (si no hay, escribe "Ninguna").';$('pobs').focus();return;}
    var id=uid('Q'),refs=['tablero'],fotos=[hold.tablero];malos.forEach(function(q){if(hold.fotos[q.p]){refs.push('item:'+q.p);fotos.push(hold.fotos[q.p]);}});
    var obs={};malos.forEach(function(q){obs[q.p]=String(hold.obs[q.p]).trim();});
    var arg={id:id,vehiculo:placa,km:km,items:hold.items,obs:obs,observacion:pobs,fotosRef:refs,fechaHora:new Date().toISOString(),sinSenal:!navigator.onLine};if(f23)arg.formato=p.formato;
    var criticas=malos.filter(function(q){return q.crit;}).map(function(q){return q.p;}),res=criticas.length?'NO APTO':'APTO';
    $('b').disabled=true;
    if(!enqueue({k:uid('K'),fn:'despPreoperacional',args:[arg],fotos:fotos,servicioId:id,doc:'preoperacional '+placa})){$('b').disabled=false;return;}
    set('dp_preop_hoy',{fecha:today(),vehiculo:String(placa).toUpperCase(),resultado:res,pendiente:true});state.preVeh=null;
    modal('<div style="font-size:46px">'+(res==='APTO'?'✅':'⛔')+'</div><h3>'+(res==='APTO'?'Vehículo APTO':'Vehículo NO APTO')+'</h3><p class="hint">'+(res==='APTO'?esc(placa)+' queda disponible para las rutas de hoy.'+(malos.length?' La oficina verá las fallas que reportaste.':''):'Falla crítica en: '+esc(criticas.join(', '))+'. Avisamos al jefe de despachos; solo él puede habilitar el vehículo.')+'</p><button class="btn pri" id="mok">Entendido</button>');
    $('mok').addEventListener('click',function(){cerrarModal();ir('list');});sync();});
}

// ---------- deslizar hacia abajo para actualizar ----------
(function(){var y0=null,dy=0,ptr=$('ptr');
  document.addEventListener('touchstart',function(e){if(window.scrollY>0||!ses()||!ses().token||$('nav').hidden||state.view==='mapa'||(e.target.closest&&e.target.closest('#mapa,.modal,.sendbar,.op-full')))return;y0=e.touches[0].clientY;dy=0;},{passive:true});
  document.addEventListener('touchmove',function(e){if(y0==null)return;dy=e.touches[0].clientY-y0;if(dy>0&&window.scrollY<=0){var h=Math.min(70,dy/2.2);ptr.style.height=h+'px';ptr.firstChild.textContent=h>=55?'↻ Suelta para actualizar':'↓ Desliza para actualizar';}},{passive:true});
  document.addEventListener('touchend',function(){if(y0==null)return;var listo=dy/2.2>=55;y0=null;
    if(!listo){ptr.style.height='0';return;}
    ptr.firstChild.textContent=navigator.onLine?'Actualizando…':'Sin señal';ptr.style.height='40px';
    var t0=Date.now();set('dp_cfg_t',0);sync().then(function(){if(state.view==='historial')render(true);setTimeout(function(){ptr.style.height='0';},Math.max(0,500-(Date.now()-t0)));if(!navigator.onLine)toast('Sin señal por ahora.');});});
})();

// ---------- arranque ----------
fab.addEventListener('click',function(){state.view='nuevo';render();});
$('btnSync').addEventListener('click',function(){if(state.syncing)return;set(LS.err,[]);set('dp_cfg_t',0);sync().then(function(){if(!navigator.onLine)toast('Sin señal por ahora.');});});
$('btnAjustes').addEventListener('click',function(){state.view='ajustes';render();});
window.addEventListener('online',function(){showNet();sync();});
window.addEventListener('offline',showNet);
var diaActivo=today();
function revisarCierre(){
  if(diaActivo!==today()){
    diaActivo=today();
    if(['list','rutas','ruta','detalle','mapa','cambio'].indexOf(state.view)>=0){
      state.sel=null;state.hist=null;state.ruta=null;ir('list');
      toast('Nuevo día. Los servicios vencidos quedaron fuera de la programación.');
    }
  }
}
function programarCierre(){
  setTimeout(function(){revisarCierre();programarCierre();},86400000-(Date.now()-18000000)%86400000+50);
}
programarCierre();
document.addEventListener('visibilitychange',function(){if(!document.hidden){revisarCierre();sync();}});
setInterval(function(){if(!document.hidden)sync();else if(Date.now()-(state.ultSync||0)>240000)sync();},120000);
setInterval(function(){if(state.view==='mensajes'&&!document.hidden&&!state.syncing)sync();},20000);
// Con el rastreo GPS activo la app sigue viva en segundo plano: cada 4 min busca servicios, rutas y mensajes nuevos.
window.GPSTick=function(){if(document.hidden&&Date.now()-(state.ultSync||0)>240000)sync();};
// Botón atrás de Android: vuelve a la pantalla anterior de la app (igual que "‹ Volver");
// en las pestañas de abajo vuelve a Inicio y en Inicio pide tocarlo dos veces para salir.
var ultAtras=0;
function atras(){
  var m=$('modal');if(m&&!m.hidden){cerrarModal();return;}
  var b=$('bloqueo'),bk=$('bk');
  if(!(b&&!b.hidden)&&bk){bk.click();return;}
  if(!(b&&!b.hidden)&&ses()&&ses().token&&state.view!=='list'){state.ruta=null;state.mapaRuta=null;ir('list');return;}
  if(Date.now()-ultAtras<2000){window.Capacitor.nativePromise('App','exitApp',{}).catch(function(){});return;}
  ultAtras=Date.now();toast('Toca atrás otra vez para salir');
}
// Puente con el selector de área (operativa.js): botón atrás y actualizador único.
window.atrasConductores=atras;
window.Conductores={
  ingresar:ingresar,
  cerrar:cerrarSesion,
  estado:function(){var m=$('modal');return {formulario:['nuevo','cambio','preop','clave'].indexOf(state.view)>=0||escribiendo(),modal:!!(m&&!m.hidden),enviando:!!state.syncing};},
  enviar:function(){return sync();}
};
aplicarPref();
state.view=ses()&&ses().token?'list':'login';render();sync();pushInit();
})();
