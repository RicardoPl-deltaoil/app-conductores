/* App de conductores · Despachos Delta Oil
   Funciona sin señal: lo que el conductor registra se guarda en el celular (bandeja de salida)
   y se envía solo cuando vuelve la conexión. Cada registro lleva un id propio, así que un
   reintento nunca duplica nada en el servidor. */
(function(){
'use strict';
var LS={ses:'dp_session',cfg:'dp_cfg',svc:'dp_servicios',out:'dp_outbox',err:'dp_errores',msgs:'dp_msgs',msgU:'dp_msg_u',vistos:'dp_vistos',rvistas:'dp_rvistas',pref:'dp_pref',prod:'dp_productos',dir:'dp_directorio'};
// Antes de esta fecha las rutas vencían a medianoche; desde los viajes siguen hasta marcar la llegada.
var VIAJES_DESDE='2026-12-30',KM_MAX_VIAJE=6000;
var app=document.getElementById('app'),net=document.getElementById('net');
var state={view:'list',sel:null,syncing:false,q:'',filtro:'todos'};
var MAX_FOTOS=5;

// ---------- utilidades ----------
function get(k,d){try{var v=localStorage.getItem(k);return v?JSON.parse(v):d;}catch(e){return d;}}
function set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true;}catch(e){toast('El celular no tiene espacio para guardar esto. Sincroniza antes de seguir.');return false;}}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function uid(p){var r=(window.crypto&&crypto.randomUUID)?crypto.randomUUID().replace(/-/g,''):(Date.now().toString(36)+Math.random().toString(36).slice(2,12));return p+r.slice(0,24);}
function $(id){return document.getElementById(id);}
function each(sel,fn){[].forEach.call(app.querySelectorAll(sel),fn);}
function today(ms){return new Date((ms==null?Date.now():ms)-5*3600000).toISOString().slice(0,10);}
function vencido(s,dia,corte){
  var fecha=String(s.fechaProgramada||'').replace(/^'/,'').slice(0,10);
  return /^\d{4}-\d{2}-\d{2}$/.test(fecha)&&fecha<dia&&fecha<(corte||VIAJES_DESDE)&&!s.viajeId&&!fin(s);
}
function pendienteReal(s,cola){
  return cola.some(function(x){return x.servicioId===s.id||(x.fn==='despRegistrarServicio'&&x.args[0].id===s.id);});
}
function norm(s){return String(s==null?'':s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');}
// Google Maps con la ruta desde la ubicación actual hasta el cliente (coordenadas si ya se ubicó la dirección).
function destino(s){if(s.geoLat!==''&&s.geoLat!=null&&isFinite(+s.geoLat)&&isFinite(+s.geoLng))return (+s.geoLat)+','+(+s.geoLng);var d=[s.direccion,/^\d+$/.test(String(s.ciudad||''))?'':s.ciudad].filter(Boolean).join(', ');if(!/colombia/i.test(d))d+=', Colombia';return d;}
function mapa(s){return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='+encodeURIComponent(destino(s));}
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
// Si no cabe, se borra la copia de clientes (se vuelve a bajar) antes de perder un registro.
function enqueue(op){var o=outbox();o.push(op);try{localStorage.setItem(LS.out,JSON.stringify(o));return true;}catch(e){localStorage.removeItem(LS.dir);return set(LS.out,o);}}
// Registros y puntos de recorrido que todavía son del usuario de la última sesión (aunque haya vencido).
// Si el servidor rechaza una salida, queda retenida con lo que depende de ella (entregas, gastos, llegada):
// nada se borra hasta que el conductor la corrija o la descarte. Lo demás se sigue enviando.
function porMandar(cola){
  var malas=[],llego={};
  return cola.filter(function(op){
    var a=op.args&&op.args[0]||{};
    if(op.retenido){if(op.fn==='despSalida')malas.push(op);return false;}
    return !malas.some(function(m){
      if(llego[m.k]&&op.fn!=='despGasto')return false;
      if(op.fn==='despLlegada'&&a.vehiculo===m.args[0].vehiculo){llego[m.k]=1;return true;}
      if(op.fn==='despCambiarEstado')return (m.servicios||[]).indexOf(op.servicioId)>=0||a.viajeId===m.args[0].id;
      return op.fn==='despGasto'&&a.viajeId===m.args[0].id;
    });
  });
}
// Lo que se hace con un registro rechazado. Devuelve true si hay que conservarlo.
function retener(op,error){if(op.fn!=='despSalida')return false;op.retenido=error;return true;}
function dependientes(cola,salida){var libres=porMandar(cola.map(function(o){return o===salida?o:Object.assign({},o,{retenido:''});}));return cola.filter(function(o){return o!==salida&&!libres.some(function(x){return x.k===o.k;});});}
function porEnviar(){return outbox().length+get('dp_gps_cola',[]).length;}
// Lo que dejó la salida o la llegada que aún está por enviar.
function conViaje(lista,cola){
  var by={};lista.forEach(function(s){by[s.id]=s;});
  cola.forEach(function(op){
    if(op.fn!=='despSalida'&&op.fn!=='despLlegada')return;
    (op.servicios||[]).forEach(function(id){var s=by[id];if(!s)return;
      if(op.fn==='despSalida')s.viajeId=op.args[0].id;
      else if(!fin(s)&&s.estado!=='NOVEDAD'){s.estado='NO ENTREGADO';s.pausada='';}});
  });
  return lista;
}
function services(){
  var dia=today(),cola=outbox(),corte=get(LS.cfg,{}).viajesDesde;
  return conViaje(get(LS.svc,[]),cola).filter(function(s){return !vencido(s,dia,corte)&&s.estado!=='NO ENTREGADO';}).map(function(s){s.pendiente=pendienteReal(s,cola);return s;});
}
function saveServices(l){set(LS.svc,l);}
function patchLocal(id,ch){var l=get(LS.svc,[]);l.forEach(function(s){if(s.id===id)Object.keys(ch).forEach(function(k){s[k]=ch[k];});});saveServices(l);}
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
    var o=porMandar(outbox());if(!o.length)return Promise.resolve();
    var op=o[0];if(op.k===state.espera)return Promise.resolve();
    function cambiarOp(fn){var q=outbox(),i=q.map(function(x){return x.k;}).indexOf(op.k);if(i>=0){fn(q,i);set(LS.out,q);}}
    if(op.foto&&!op.fotoId){return rpc('despSubirFoto',[op.servicioId,op.foto]).then(function(r){cambiarOp(function(q,i){q[i].fotoId=r.fotoId;delete q[i].foto;});return next();});}
    if(op.fotos&&op.fotos.length){return rpc('despSubirFoto',[op.servicioId,op.fotos[0]]).then(function(r){cambiarOp(function(q,i){q[i].fotoId=[q[i].fotoId,r.fotoId].filter(Boolean).join(',');q[i].fotos.shift();});return next();});}
    var args=JSON.parse(JSON.stringify(op.args));if(op.fotoId&&args[0])args[0].fotoId=op.fotoId;
    return rpc(op.fn,args).then(function(){cambiarOp(function(q,i){q.splice(i,1);});confirmados([op]);return next();},function(e){
      if(e.net||/SESION_EXPIRADA|CAMBIO_CONTRASENA/.test(e.message))throw e;
      // El servidor rechazó el registro: se saca de la bandeja para no bloquear lo demás.
      cambiarOp(function(q,i){if(!retener(q[i],e.message))q.splice(i,1);});
      var errs=get(LS.err,[]);errs.push('No se pudo enviar ('+(op.doc||'')+'): '+e.message);set(LS.err,errs.slice(-5));toast('No se pudo enviar: '+e.message);return next();});
  }
  var p=state.sinLote?next().then(refresh):lote().catch(function(e){if(/Acci[oó]n no v[aá]lida/.test(e&&e.message||'')){state.sinLote=true;return next().then(refresh);}throw e;});
  return p.then(function(){state.lastNet='';directorio();}).catch(function(e){if(e&&e.net)state.lastNet=e.detail||'sin conexión';}).then(function(){state.syncing=false;state.ultSync=Date.now();showNet();if(state.view==='mensajes')pintarChat();else if(['list','rutas','ruta','detalle'].indexOf(state.view)>=0&&!state.q&&!escribiendo()&&!(($('modal')||{}).hidden===false))render(true);});
}
function escribiendo(){var a=document.activeElement;return !!(a&&/INPUT|TEXTAREA|SELECT/.test(a.tagName));}
// Envía la bandeja en lotes (máx. 15 registros y 3 fotos por viaje); el servidor responde con la lista ya actualizada y los mensajes nuevos.
function lote(){
  var o=porMandar(outbox()),sel=[],fotos=0;
  for(var i=0;i<o.length&&sel.length<15&&o[i].k!==state.espera;i++){var nf=nFotos(o[i]);if(nf&&sel.length&&fotos+nf>3)break;fotos+=nf;sel.push(o[i]);}
  var mas=sel.length<o.length,s=ses();
  var ops=sel.map(function(op){var a=JSON.parse(JSON.stringify(op.args));if(op.fotoId&&a[0])a[0].fotoId=op.fotoId;var x={k:op.k,fn:op.fn,args:a};if(op.foto&&!op.fotoId)x.foto=op.foto;if(op.fotos&&op.fotos.length)x.fotos=op.fotos;return x;});
  var pideCfg=Date.now()-(get('dp_cfg_t',0)||0)>600000||sel.some(function(op){return op.fn==='despPreoperacional'||op.fn==='despSalida'||op.fn==='despLlegada'||op.fn==='despGasto';});
  return call({a:'lote',token:s&&s.token,ops:ops,refrescar:!mas,config:pideCfg,msg:get(LS.msgU,'')}).catch(handleAuth).then(function(r){
    var res={};(r&&r.resultados||[]).forEach(function(x){res[x.k]=x;});
    var q=outbox(),errs=get(LS.err,[]),quedan=[],hechos=[],n=0;
    q.forEach(function(op){var x=res[op.k];if(!x){quedan.push(op);return;}if(x.ok){n++;hechos.push(op);if(op.fn==='despEnviarMensaje')msgEnviado(op.args[0].id);return;}
      if(x.fotoId){op.fotoId=x.fotoId;delete op.foto;if(op.fotos&&x.fotosN)op.fotos=op.fotos.slice(x.fotosN);}
      if(x.reintentar||/SESION_EXPIRADA|CAMBIO_CONTRASENA/.test(x.error)){quedan.push(op);return;}
      n++;if(retener(op,x.error))quedan.push(op);
      // El servidor rechazó el registro: si no es una salida, se saca de la bandeja para no bloquear lo demás.
      errs.push('No se pudo enviar ('+(op.doc||'mensaje')+'): '+x.error);toast('No se pudo enviar: '+x.error);});
    var avanzo=n>0;set(LS.out,quedan);set(LS.err,errs.slice(-5));
    if(r&&r.corte)handleAuth(new Error(r.corte));
    if(r&&r.config){limpiarPreop(r.config);set(LS.cfg,r.config);set('dp_cfg_t',Date.now());if(window.GPS&&r.config.gps)GPS.politica(r.config.gps);revisarRutas(r.config.rutas||[]);pushInit();}
    if(r&&r.servicios)aplicar(r.servicios);
    if(!(r&&r.config))confirmados(hechos);
    if(r&&r.solicitudGPS&&window.GPS&&GPS.solicitar)GPS.solicitar(r.solicitudGPS);
    if(r&&r.mensajes)mezclarMsgs(r.mensajes);
    if(mas&&avanzo)return lote();
    if(!(r&&r.servicios))return refresh();
  });
}
function confirmados(ops){
  var t=ops.filter(function(o){return o.fn==='despSalida'||o.fn==='despLlegada';});
  if(t.length){var c=get(LS.cfg,{}),v=viajeLocal(c.viaje,t,Date.now());c.viaje={abierto:v.abierto,reciente:v.reciente,cerrados:v.cerrados};set(LS.cfg,c);set(LS.svc,conViaje(get(LS.svc,[]),t));}
  if(t.length||ops.some(function(o){return o.fn==='despGasto';}))set('dp_cfg_t',0);
}
// Lo que sigue en la bandeja de salida manda sobre lo que dice el servidor.
function aplicar(list){
    var nuevos={},cambia={};outbox().forEach(function(op){if(op.fn==='despRegistrarServicio')nuevos[op.args[0].id]=1;else if(op.servicioId)cambia[op.servicioId]=1;});
    var loc={};get(LS.svc,[]).forEach(function(s){loc[s.id]=s;});
    var ids={};list.forEach(function(s){ids[s.id]=1;var l=loc[s.id];if(cambia[s.id]&&l){s.estado=l.estado;s.motivoNovedad=l.motivoNovedad;s.parcial=l.parcial;s.pausada=l.pausada;s.pendiente=true;}});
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
var NAV={preop:'list',list:'list',rutas:'rutas',ruta:'rutas',detalle:'rutas',cambio:'rutas',mensajes:'mensajes',historial:'historial',ajustes:''};
function ir(v){state.view=v;state.q='';state.filtro='todos';render();}
function render(keep){
  var s=ses(),y=keep?window.scrollY:0;
var sb=document.querySelector('.sendbar');if(sb)sb.remove();
  $('who').textContent=s&&s.user?s.user:'Delta Oil';
  if(!s||!s.token)state.view=state.view==='clave'?'clave':'login';
  var dentro=state.view!=='login'&&state.view!=='clave';$('nav').hidden=!dentro;document.body.classList.toggle('sinnav',!dentro);
  var t=NAV[state.view];[].forEach.call(document.querySelectorAll('#nav button'),function(b){b.classList.toggle('on',b.getAttribute('data-v')===t);});
  ({login:vLogin,clave:vClave,preop:vPreop,list:vInicio,rutas:vRutas,ruta:vRuta,historial:vHistorial,detalle:vDetalle,cambio:vCambio,mensajes:vMensajes,ajustes:vAjustes}[state.view]||vInicio)();
  showNet();window.scrollTo(0,keep?y:0);
}
[].forEach.call(document.querySelectorAll('#nav button'),function(b){b.addEventListener('click',function(){var v=b.getAttribute('data-v');state.ruta=null;ir(v);});});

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
// Cómo se llama el estado para el conductor.
function etiqueta(s,abierto){
  if(fin(s)||s.estado==='NOVEDAD')return s.estado;
  if(s.estado==='EN RUTA')return 'ENTREGANDO';
  if(s.pausada==='SI')return 'PAUSADA';
  return abierto&&s.viajeId===abierto.id?'EN RUTA':'PROGRAMADO';
}
function card(s){
  var n=!fin(s)&&s.orden?s.orden:'',tipo=s.tipo==='RECOGIDA'?'RECOGIDA':'ENTREGA',par=s.parcial==='SI'&&(s.estado==='ENTREGADO'||s.estado==='RECOGIDO'),e=etiqueta(s,viajeApp().abierto);
  return '<button class="svc e-'+cls(e)+'" data-id="'+esc(s.id)+'"><div class="top"><span class="kind">'+(n?'<span class="parada">'+esc(n)+'</span>':'')+tipo+'</span><span>'+(par?'<span class="tag t-PARCIAL">PARCIAL</span> ':'')+'<span class="tag t-'+cls(e)+'">'+esc(e)+'</span></span></div><b>'+esc(s.documento)+'</b><div class="sub">'+esc(s.cliente||'Sin cliente')+(s.direccion?' · '+esc(s.direccion):'')+'</div>'+(s.pendiente?'<div class="pend">Pendiente de enviar</div>':'')+'</button>';
}
// Botones de cada factura dentro de la ruta.
function acciones(s){
  if(fin(s))return '';
  var tel=String(s.telefono||'').replace(/[^0-9+]/g,''),cierre=s.tipo==='RECOGIDA'?'RECOGIDO':'ENTREGADO',h='<div class="svc-acc">';
  if(s.estado==='EN RUTA')h+='<button class="ok" data-a="'+cierre+'" data-s="'+esc(s.id)+'">'+(cierre==='ENTREGADO'?'Entregado':'Recogido')+'</button><button data-a="NOVEDAD" data-s="'+esc(s.id)+'">Novedad</button><button data-a="PAUSADO" data-s="'+esc(s.id)+'">⏸ Pausar</button>';
  else if(s.estado==='PROGRAMADO')h+='<button class="pri" data-a="EN RUTA" data-s="'+esc(s.id)+'">▶ '+(s.pausada==='SI'?'Reanudar':'Iniciar')+' entrega</button>';
  if(s.direccion||geo(s))h+='<a target="_blank" rel="noopener" href="'+esc(mapa(s))+'">📍 Cómo llegar</a>';
  if(tel)h+='<a href="tel:'+esc(tel)+'">📞 Llamar</a>';
  return h+'</div>';
}
function bindAcciones(){each('[data-a]',function(b){b.addEventListener('click',function(){var s=services().filter(function(x){return x.id===b.getAttribute('data-s');})[0];if(s){state.sel=s.id;state.desde='ruta';accion(s,b.getAttribute('data-a'));}});});}
function accion(s,a){
  if(a==='EN RUTA')return iniciarEntrega(s);
  if(a==='PAUSADO')return pausar(s);
  state.cambio=a;state.view='cambio';render();
}
function bindCards(desde){each('.svc',function(b){b.addEventListener('click',function(){state.sel=b.getAttribute('data-id');state.desde=desde;state.view='detalle';render();});});}
// Rutas del conductor: las que tienen algo por atender, las del viaje actual (o de las últimas 24 h) y las que manda la oficina.
function rutasActivas(){
  var m={},orden=[],cfg=get(LS.cfg,{}),vj=viajeApp(),mios={};
  viajesVivos(vj).forEach(function(v){mios[v.id]=1;});
  function add(id,nombre,fecha){var k=id||'';if(!m[k]){m[k]={id:k,nombre:nombre||'Sin ruta',fecha:fecha||'',vehiculo:'',total:0,abiertos:0,hechos:0,nov:0,enViaje:false};orden.push(k);}return m[k];}
  (cfg.rutas||[]).forEach(function(r){if(!r.fecha||r.fecha>=today())add(r.id,r.nombre,r.fecha);});
  viajesVivos(vj).forEach(function(v){Object.keys(v.nombres||{}).forEach(function(k){add(k,v.nombres[k],String(v.salidaEn||'').slice(0,10)).deViaje=true;});});
  var l=services().filter(function(s){return s.estado!=='CANCELADO';});
  l.forEach(function(s){if(!fin(s)||mios[s.viajeId])add(s.rutaId,s.ruta,String(s.fechaProgramada||'').slice(0,10));});
  l.forEach(function(s){var r=m[s.rutaId||''];if(!r)return;r.total++;if(fin(s))r.hechos++;else r.abiertos++;if(s.estado==='NOVEDAD')r.nov++;r.vehiculo=r.vehiculo||placaDe(s);if(vj.abierto&&s.viajeId===vj.abierto.id)r.enViaje=true;});
  return orden.map(function(k){return m[k];}).filter(function(r){return r.id&&(r.total||r.deViaje||!r.fecha||r.fecha>=today())||r.total;}).sort(function(a,b){if(a.enViaje!==b.enViaje)return a.enViaje?-1:1;return (a.fecha||'').localeCompare(b.fecha||'')||a.nombre.localeCompare(b.nombre);});
}
function ordenar(l){return l.slice().sort(function(a,b){return (+a.orden||1e9)-(+b.orden||1e9)||String(a.creadoEn).localeCompare(String(b.creadoEn));});}
// ---------- buscador de clientes ----------
function directorio(){
  var d=get(LS.dir,null);
  if(state.pidiendoDir||!navigator.onLine||!(ses()||{}).token||(d&&Date.now()-d.t<86400000))return;
  state.pidiendoDir=true;
  rpc('despDirectorio',[]).then(function(r){if(r&&r.clientes){try{localStorage.setItem(LS.dir,JSON.stringify({t:Date.now(),l:r.clientes}));}catch(e){}}}).catch(function(){}).then(function(){state.pidiendoDir=false;});
}
// Filas [nombre, identificación, sucursal, dirección, ciudad, teléfono].
function buscarClientes(lista,q){
  var t=norm(q).split(/\s+/).filter(String);if(!t.join('').length||t.join('').length<2)return [];
  var out=[];for(var i=0;i<lista.length&&out.length<30;i++){var x=norm(lista[i][0]+' '+lista[i][1]);if(t.every(function(w){return x.indexOf(w)>=0;}))out.push(lista[i]);}
  return out;
}
function fichaCliente(c){
  var dir=c[3],ciudad=/^\d+$/.test(String(c[4]||''))?'':c[4],tel=String(c[5]||'').replace(/[^0-9+]/g,'');
  return '<div class="card cli"><b>'+esc(c[0])+'</b><small>'+esc(c[1])+(c[2]&&c[2]!=='0'?' · sucursal '+esc(c[2]):'')+'</small><div>'+esc([dir,ciudad].filter(Boolean).join(', ')||'Sin dirección registrada')+'</div>'+(c[5]?'<div>Tel. '+esc(c[5])+'</div>':'')+
    '<div class="row">'+(tel?'<a class="btn sec" href="tel:'+esc(tel)+'">📞 Llamar</a>':'')+(dir?'<a class="btn map" target="_blank" rel="noopener" href="'+esc(mapa({direccion:dir,ciudad:ciudad}))+'">📍 Cómo llegar</a>':'')+'</div></div>';
}
function paso(id,icono,titulo,detalle,activo,marca){return '<button class="tile paso'+(marca?' '+marca:'')+'" id="'+id+'"'+(activo?'':' disabled')+'><span class="ti">'+icono+'</span><span><b>'+titulo+'</b><small>'+detalle+'</small></span>'+(activo?'<i>›</i>':'')+'</button>';}
function preopsDeHoy(){
  var p=get(LS.cfg,{}).preop||{},m={},l=preopLocal();
  if(p.fecha===today())(p.mias||[]).forEach(function(x){m[x.vehiculo]=x.resultado;});
  Object.keys(l).forEach(function(k){m[k]=l[k];});
  return Object.keys(m).sort().map(function(k){return {vehiculo:k,resultado:estadoPreop(k)==='HABILITADO'?'HABILITADO':m[k]};});
}
// Inicio: buscador de clientes, salida y llegada, y preoperacional.
function vInicio(){
  state.ruta=null;
  var l=services(),vj=viajeApp(),a=vj.abierto,salir=paraSalir(l,today()),pre=preopsDeHoy();
  var h='<div class="search"><input id="q" type="search" placeholder="Buscar cliente por nombre o NIT" value="'+esc(state.q)+'" autocomplete="off"></div><div id="res"></div><div id="inicio">';
  var mala=outbox().filter(function(o){return o.fn==='despSalida'&&o.retenido;})[0];
  if(mala)h+='<div class="card" style="border:2px solid var(--warn)"><h3 style="margin-top:0">La salida no se pudo enviar</h3><p>'+esc(mala.retenido)+'</p><p class="hint">Tus entregas y gastos de ese viaje están guardados y se envían cuando la salida pase.</p><label for="rk">Kilometraje de salida</label><input id="rk" inputmode="numeric" value="'+esc(mala.args[0].km)+'"><button class="btn pri" id="rOk">Reintentar</button><button class="btn warn" id="rNo">Descartar este viaje</button></div>';
  if(a){
    var del=l.filter(function(s){return s.viajeId===a.id&&s.estado!=='CANCELADO';}),hechas=del.filter(function(s){return fin(s)||s.estado==='NOVEDAD';}).length;
    h+=paso('tLle','🏁','Llegada a la empresa',esc(a.vehiculo)+' · saliste '+esc(when(a.salidaEn))+' con '+esc(a.kmSalida)+' km',true,'')+paso('tVer','📋','Mi viaje',hechas+' de '+del.length+' atendidas',true,'');
  }else h+=paso('tSal','🚚','Salida de la empresa',salir.length?esc(salir.map(function(g){return g.vehiculo;}).join(' o '))+' · '+salir.reduce(function(n,g){return n+g.ids.length;},0)+' servicio(s) por llevar':'El jefe de despachos aún no te ha asignado ruta',!!salir.length,'')+
    (vj.reciente?'<p class="hint">Última llegada: '+esc(when(vj.reciente.llegadaEn))+' · '+esc(vj.reciente.kmLlegada-vj.reciente.kmSalida)+' km recorridos.</p>':'');
  h+=paso('tPre','✅','Preoperacional','De cualquier vehículo',true,'');
  if(pre.length)h+='<div class="card"><h3 style="margin-top:0">Preoperacionales de hoy</h3>'+pre.map(function(x){return '<div class="gasto"><span>'+esc(x.vehiculo)+'</span><span class="tag '+(x.resultado==='NO APTO'?'g-RECHAZADO':'g-APROBADO')+'">'+esc(x.resultado)+'</span></div>';}).join('')+'</div>';
  app.innerHTML=h+'</div>';
  function pintar(){var q=state.q.trim();$('inicio').hidden=!!q;if(!q){$('res').innerHTML='';return;}
    var d=get(LS.dir,null);if(!d){$('res').innerHTML='<div class="empty">'+(navigator.onLine?'Descargando los clientes…':'Sin señal y aún no se han descargado los clientes.')+'</div>';directorio();return;}
    var r=buscarClientes(d.l,q);$('res').innerHTML=r.length?r.map(fichaCliente).join(''):'<div class="empty">'+(q.length<2?'Escribe al menos dos letras.':'Ningún cliente coincide.')+'</div>';}
  bindBusca(pintar);pintar();directorio();
  if($('rOk'))$('rOk').addEventListener('click',function(){var k=Number($('rk').value.replace(/[.\s]/g,''));if(!(k>0)){toast('Escribe el kilometraje en números enteros.');return;}var q=outbox();q.forEach(function(o){if(o.k===mala.k){o.args[0].km=k;delete o.retenido;}});set(LS.out,q);set(LS.err,[]);render();sync();});
  if($('rNo'))$('rNo').addEventListener('click',function(){var q=outbox(),m=q.filter(function(o){return o.k===mala.k;})[0],fuera=dependientes(q,m).concat([m]);
    modal('<h3>Descartar este viaje</h3><p class="hint">Se borran del celular la salida y '+(fuera.length-1)+' registro(s) que dependen de ella. No se pueden recuperar.</p><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn warn" id="msi">Borrar</button></div>');
    $('mno').addEventListener('click',cerrarModal);$('msi').addEventListener('click',function(){set(LS.out,outbox().filter(function(o){return !fuera.some(function(x){return x.k===o.k;});}));set(LS.err,[]);set('dp_cfg_t',0);cerrarModal();render();sync();});});
  if($('tSal'))$('tSal').addEventListener('click',registrarSalida);
  if($('tLle'))$('tLle').addEventListener('click',registrarLlegada);
  if($('tVer'))$('tVer').addEventListener('click',function(){ir('rutas');});
  $('tPre').addEventListener('click',function(){state.preVeh=(a||salir[0]||{}).vehiculo||'';ir('preop');});
}
function vRutas(){
state.ruta=null;
  var rs=rutasActivas();
  var h='<h2>Mis rutas</h2>'+buscador('Buscar ruta, factura o cliente')+'<div id="lst"></div>';
  app.innerHTML=h;
  function pintar(){var q=state.q.trim(),out='';
    if(q){var r=services().filter(function(s){return !fin(s)&&coincide(s);});out=r.length?r.map(function(s){return card(s);}).join(''):'<div class="empty">No hay servicios activos que coincidan.</div>';
      var rr=rs.filter(function(x){return norm(x.nombre).indexOf(norm(q))>=0;});if(rr.length)out=rr.map(tileRuta).join('')+out;}
    else out=rs.length?rs.map(tileRuta).join(''):'<div class="empty">No tienes rutas asignadas.<br>El jefe de despachos las programa desde la plataforma.</div>';
    $('lst').innerHTML=out;bindCards('rutas');
    [].forEach.call($('lst').querySelectorAll('[data-r]'),function(b){b.addEventListener('click',function(){state.ruta=b.getAttribute('data-r');state.q='';state.filtro='todos';state.view='ruta';render();});});}
  bindBusca(pintar);pintar();
}
function tileRuta(r){var pct=r.total?Math.round(100*r.hechos/r.total):0;return '<button class="tile ruta-t" data-r="'+esc(r.id)+'"><span class="ti">'+(r.enViaje?'🚚':'📍')+'</span><span><b>'+esc(r.nombre)+'</b><small>'+(r.vehiculo?esc(r.vehiculo)+' · ':'')+(r.enViaje?'En viaje · ':r.fecha&&r.fecha<today()&&r.abiertos?'Atrasada · ':'')+(r.fecha?esc(r.fecha)+' · ':'')+r.abiertos+' por atender · '+r.hechos+' de '+r.total+' listos'+(r.nov?' · '+r.nov+' con novedad':'')+'</small><span class="bar"><span style="width:'+pct+'%"></span></span></span><i>›</i></button>';}
function vRuta(){
  var k=state.ruta||'',r=rutasActivas().filter(function(x){return x.id===k;})[0]||{nombre:k?'Ruta':'Sin ruta'};
  var all=services().filter(function(s){return (s.rutaId||'')===k&&s.estado!=='CANCELADO';}),vj=viajeApp(),vg=viajeDeGasto(vj,k);
  var h='<button class="back" id="bk">‹ Mis rutas</button><h2>'+esc(r.nombre)+'</h2><p class="hint" style="margin-top:-8px">'+esc([r.vehiculo,r.fecha].filter(Boolean).join(' · '))+'</p>';
  if(!r.enViaje&&all.some(function(s){return !fin(s);})&&!vj.abierto)h+='<div class="card"><p class="hint" style="margin:0">Para iniciar entregas primero marca la <b>salida de la empresa</b> en Inicio.</p></div>';
  if(vg)h+='<button class="btn sec" id="tGas">+ Informar gasto</button>';
  h+=misGastos(k,vj)+buscador('Buscar en esta ruta')+chips([['todos','Todos'],['pend','Por atender'],['nov','Novedad'],['listos','Listos']])+'<div id="lst"></div>';
  app.innerHTML=h;
  function uno(s){return card(s)+acciones(s);}
  function pintar(){var l=all.filter(function(s){return coincide(s)&&pasaFiltro(s);}),open=ordenar(l.filter(function(s){return !fin(s);})),done=ordenar(l.filter(fin));
    $('lst').innerHTML=(open.length?open.map(uno).join(''):(state.q||state.filtro!=='todos'?'':'<div class="empty">No quedan servicios por atender en esta ruta.</div>'))+(done.length?'<h2 style="margin-top:18px;font-size:16px">Listos</h2>'+done.map(uno).join(''):'')+(!l.length&&(state.q||state.filtro!=='todos')?'<div class="empty">Nada coincide con la búsqueda.</div>':'');bindCards('ruta');bindAcciones();}
  bindBusca(pintar);pintar();
  $('bk').addEventListener('click',function(){ir('rutas');});
  if($('tGas'))$('tGas').addEventListener('click',function(){registrarGasto(k,r.nombre);});
}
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
function vDetalle(){
  var s=services().filter(function(x){return x.id===state.sel;})[0]||(state.hist&&state.hist.id===state.sel?state.hist:null);if(!s){state.view='list';return render();}
  var f=fin(s),cierre=s.tipo==='RECOGIDA'?'RECOGIDO':'ENTREGADO',tel=String(s.telefono||'').replace(/[^0-9+]/g,'');
  var h='<button class="back" id="bk">‹ Volver</button><div class="card"><div class="top" style="display:flex;justify-content:space-between"><span class="kind">'+esc(s.tipo)+(s.orden&&!f?' · PARADA '+esc(s.orden):'')+'</span><span>'+(s.parcial==='SI'&&f?'<span class="tag t-PARCIAL">PARCIAL</span> ':'')+'<span class="tag t-'+cls(etiqueta(s,viajeApp().abierto))+'">'+esc(etiqueta(s,viajeApp().abierto))+'</span></span></div><h2 style="margin-top:6px">'+esc(s.documento)+'</h2><div class="kv">'+
    '<span>'+(s.tipo==='RECOGIDA'?'Proveedor':'Cliente')+'</span><div>'+esc(s.cliente||'—')+'</div><span>Dirección</span><div>'+esc(s.direccion||'—')+'</div>'+(s.ciudad&&!/^\d+$/.test(String(s.ciudad))?'<span>Ciudad</span><div>'+esc(s.ciudad)+'</div>':'')+(s.telefono?'<span>Teléfono</span><div><a href="tel:'+esc(tel)+'">'+esc(s.telefono)+'</a></div>':'')+(s.ruta?'<span>Ruta</span><div>'+esc(s.ruta)+'</div>':'')+(s.fechaProgramada?'<span>Fecha</span><div>'+esc(String(s.fechaProgramada).slice(0,10))+'</div>':'')+(s.vehiculo?'<span>Vehículo</span><div>'+esc(s.vehiculo)+'</div>':'')+(s.observacion?'<span>Observación</span><div>'+esc(s.observacion)+'</div>':'')+(s.motivoNovedad?'<span>Novedad</span><div>'+esc(s.motivoNovedad)+'</div>':'')+
    '<span>Registrado</span><div>'+esc(when(s.creadoEn))+'</div></div>'+((s.direccion||geo(s))&&!f?'<a class="btn map" target="_blank" rel="noopener" href="'+esc(mapa(s))+'">📍 Cómo llegar</a>':'')+(s.pendiente?'<p class="pend">Hay cambios pendientes de enviar.</p>':'')+(s.estado==='CANCELADO'?'<p class="hint">La oficina canceló este servicio.</p>':'')+'</div>';
  if(!f){
    // Primero se inicia la entrega; después se puede entregar, pausar o reportar novedad.
    if(s.estado==='PROGRAMADO')h+='<button class="btn pri" data-go="EN RUTA">'+(s.pausada==='SI'?'Reanudar':'Iniciar')+' entrega</button>'+(s.viajeId&&s.viajeId===(viajeApp().abierto||{}).id?'<button class="btn warn" data-go="NOVEDAD">Reportar novedad</button>':'');
    else h+='<button class="btn ok" data-go="'+cierre+'">'+(cierre==='ENTREGADO'?'Marcar entregado':'Marcar recogido')+'</button><button class="btn warn" data-go="NOVEDAD">Reportar novedad</button>'+(s.estado==='EN RUTA'?'<button class="btn sec" data-go="PAUSADO">⏸ Pausar entrega</button>':'');
  }
  app.innerHTML=h;
  if(!f&&s.tipo!=='RECOGIDA')productos(s).catch(function(){});
  $('bk').addEventListener('click',function(){state.hist=null;if(state.desde==='historial')state.view='historial';else if(state.desde==='list')state.view='list';else if(state.desde==='rutas')state.view='rutas';else{state.ruta=s.rutaId||'';state.view='ruta';}render();});
  each('[data-go]',function(b){b.addEventListener('click',function(){accion(s,b.getAttribute('data-go'));});});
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
  $('bk').addEventListener('click',function(){state.view=state.desde==='ruta'?'ruta':'detalle';render();});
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
  if(vencido(s,today(),get(LS.cfg,{}).viajesDesde)){toast('Este servicio ya venció. Despachos debe programarlo de nuevo.');return;}
  var ev={id:uid('E'),servicioId:s.id,viajeId:(viajeApp().abierto||{}).id||s.viajeId||'',estado:estado,motivo:o.motivo||'',detalle:o.detalle||'',fechaHora:new Date().toISOString(),sinSenal:!navigator.onLine};
  if(o.parcial){ev.parcial=true;ev.devuelto=o.devuelto;if(o.items&&o.items.length)ev.items=o.items;}
  var u=window.GPS&&GPS.ultimo&&GPS.ultimo();if(u){ev.lat=u.lat;ev.lng=u.lng;}
  var op={k:uid('K'),fn:'despCambiarEstado',args:[ev],servicioId:s.id,doc:s.documento};if(o.fotos&&o.fotos.length)op.fotos=o.fotos.slice();
  // Sin posición reciente, el registro espera unos segundos a la ubicación antes de enviarse (ya queda guardado).
  if(!u)state.espera=op.k;
  if(!enqueue(op)){if(op.fotos){delete op.fotos;if(!enqueue(op))return;toast('Se guardó sin las fotos por falta de espacio.');}else return;}
  patchLocal(s.id,{estado:estado==='PAUSADO'?'PROGRAMADO':estado,pausada:estado==='PAUSADO'?'SI':'',motivoNovedad:estado==='NOVEDAD'?ev.motivo:'',parcial:o.parcial?'SI':'',pendiente:true});
  if(estado==='EN RUTA'&&window.GPS)GPS.iniciar();
  toast(estado==='NOVEDAD'?'Novedad registrada.':estado==='PAUSADO'?'Entrega pausada. Avisamos a despachos.':o.parcial?'Entrega parcial registrada.':'Estado actualizado.');state.ruta=s.rutaId||'';state.view='ruta';render();
  if(u)return sync();
  pos().then(function(p){if(p.lat!=null){var q=outbox();q.forEach(function(x){if(x.k===op.k&&x.args[0]){x.args[0].lat=p.lat;x.args[0].lng=p.lng;}});set(LS.out,q);}if(state.espera===op.k)state.espera='';sync();});
}
// ---------- preoperacional del vehículo ----------
// El vehículo queda disponible para salir a ruta en el día cuando su preoperacional es APTO o el jefe de despachos lo habilita.
// Lo que el conductor hizo hoy en este celular: {PLACA: resultado}.
function preopLocal(){var x=get('dp_preop_hoy',null);return x&&x.fecha===today()&&x.v?x.v:{};}
function guardarPreop(placa,resultado){var v=preopLocal();v[placa]=resultado;set('dp_preop_hoy',{fecha:today(),v:v});}
// Cuando el servidor ya tiene la preoperacional, manda el servidor (el jefe puede habilitar un NO APTO).
function limpiarPreop(cfg){
  var p=cfg&&cfg.preop;if(!p||!p.mias)return;var v=preopLocal(),cola={};
  outbox().forEach(function(op){if(op.fn==='despPreoperacional')cola[String(op.args[0].vehiculo).toUpperCase()]=1;});
  p.mias.forEach(function(x){if(!cola[x.vehiculo])delete v[x.vehiculo];});set('dp_preop_hoy',{fecha:today(),v:v});
}
function vehiculoOk(placa){var p=(get(LS.cfg,{}).preop)||{};if(!placa||p.obligatoria===false||!p.items)return true;placa=String(placa).toUpperCase();
  var e=p.fecha===today()?(p.estado||{})[placa]:'';if(e==='HABILITADO')return true;var l=preopLocal()[placa];return l?l==='APTO':e==='APTO';}
function estadoPreop(placa){var p=(get(LS.cfg,{}).preop)||{},e=p.fecha===today()?(p.estado||{})[placa]||'':'',l=preopLocal()[placa];return e==='HABILITADO'?e:l||e;}
// El vehículo lo asigna el jefe de despachos en la plataforma: el conductor no lo elige.
function placaDe(s){return String(s&&s.vehiculo||'').trim().toUpperCase();}
// ---------- viaje: de la salida a la llegada ----------
// El viaje que dice el servidor más la salida o llegada que aún está por enviar.
function viajeLocal(base,cola,ahora){
  var a=base&&base.abierto||null,l=(base&&(base.cerrados||(base.reciente?[base.reciente]:[]))||[]).slice();
  cola.forEach(function(op){var x=op.args&&op.args[0];
    if(op.fn==='despSalida')a={id:x.id,vehiculo:x.vehiculo,kmSalida:Number(x.km),salidaEn:x.fechaHora,rutas:op.rutas||[]};
    else if(op.fn==='despLlegada'&&a){l.unshift({id:a.id,vehiculo:a.vehiculo,kmSalida:a.kmSalida,salidaEn:a.salidaEn,rutas:a.rutas,nombres:a.nombres,llegadaEn:x.fechaHora,kmLlegada:Number(x.km)});a=null;}});
  var vistos={};l=l.filter(function(v){if(vistos[v.id]||(a&&a.id===v.id)||ahora-Date.parse(v.llegadaEn)>86400000)return false;vistos[v.id]=1;return true;});
  return {abierto:a,reciente:l[0]||null,cerrados:l};
}
function viajeApp(){return viajeLocal(get(LS.cfg,{}).viaje,outbox(),Date.now());}
// Lo que se puede llevar ahora, por vehículo: lo de hoy y lo atrasado que aún no ha salido.
function paraSalir(lista,hoy){
  var g={},orden=[];
  lista.forEach(function(s){
    var fecha=String(s.fechaProgramada||'').replace(/^'/,'').slice(0,10),p=placaDe(s);
    if(!p||s.viajeId||fin(s)||s.estado==='CANCELADO'||s.estado==='NOVEDAD'||fecha>hoy)return;
    if(!g[p]){g[p]={vehiculo:p,ids:[],rutas:[],fecha:fecha};orden.push(g[p]);}
    g[p].ids.push(s.id);if(s.rutaId&&g[p].rutas.indexOf(s.rutaId)<0)g[p].rutas.push(s.rutaId);if(fecha<g[p].fecha)g[p].fecha=fecha;
  });
  return orden.sort(function(a,b){return a.fecha.localeCompare(b.fecha);});
}
// null si se puede iniciar; si no, qué falta: la salida o terminar la otra entrega.
function bloqueoEntrega(s,lista,abierto){
  if(!abierto||s.viajeId!==abierto.id)return {salida:true};
  var otra=lista.filter(function(x){return x.id!==s.id&&x.estado==='EN RUTA'&&x.viajeId===abierto.id;})[0];
  return otra?{otra:otra}:null;
}
function iniciarEntrega(s){
  var b=bloqueoEntrega(s,services(),viajeApp().abierto);
  if(!b)return cambiar(s,'EN RUTA',{});
  modal(b.salida?'<h3>Falta la salida</h3><p class="hint">Marca la salida de la empresa para iniciar entregas.</p><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Ir a Inicio</button></div>':
    '<h3>Ya estás entregando</h3><p class="hint">'+esc(b.otra.documento)+' · '+esc(b.otra.cliente||'')+'. Termínala o páusala para iniciar otra.</p><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Ver esa entrega</button></div>');
  $('mno').addEventListener('click',cerrarModal);
  $('msi').addEventListener('click',function(){cerrarModal();if(b.salida)return ir('list');state.sel=b.otra.id;state.view='detalle';render();});
}
function pausar(s){
  modal('<h3>Pausar entrega</h3><p class="hint">'+esc(s.documento)+'. Solo se entera despachos; al cliente no se le avisa.</p><label for="pm">Motivo (opcional)</label><input id="pm" maxlength="200"><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Pausar</button></div>');
  $('mno').addEventListener('click',cerrarModal);
  $('msi').addEventListener('click',function(){var d=$('pm').value.trim();cerrarModal();cambiar(s,'PAUSADO',{detalle:d});});
}
// ---------- salida y llegada a la empresa ----------
// El último kilometraje es el que está por enviar (preoperacional, salida o llegada) o, si no hay, el del servidor.
function ultimoKm(placa){
  var p=String(placa||'').toUpperCase(),q=outbox().filter(function(op){var a=op.args&&op.args[0];return (op.fn==='despPreoperacional'||op.fn==='despSalida'||op.fn==='despLlegada')&&a&&String(a.vehiculo).toUpperCase()===p;});
  return q.length?Number(q[q.length-1].args[0].km):Number((((get(LS.cfg,{}).km)||{}).ultimos||{})[p])||0;
}
// Devuelve el problema con la lectura escrita, o '' si sirve. El servidor vuelve a revisar lo mismo.
function errorKm(texto,ultimo,salida){
  var t=String(texto||'').trim().replace(/[.\s]/g,'');
  if(!/^\d{1,7}$/.test(t)||!Number(t))return 'Escribe el kilometraje en números enteros.';
  if(salida&&Number(t)<=salida)return 'El kilometraje de llegada debe ser mayor que el de salida ('+salida+'). Revisa el tablero.';
  if(ultimo&&Number(t)<ultimo)return 'No puede ser menor que el último registrado ('+ultimo+'). Revisa el tablero.';
  if(ultimo&&Number(t)-ultimo>KM_MAX_VIAJE)return 'Son más de '+KM_MAX_VIAJE+' km desde el último registrado ('+ultimo+'). Revisa el número.';
  return '';
}
function campoKm(u){return '<label for="lk">Kilometraje que marca el tablero</label><input id="lk" inputmode="numeric" placeholder="Ej. 120580">'+(u?'<p class="hint">Último registrado: '+u+' km</p>':'');}
function leerKm(){return Number($('lk').value.replace(/[.\s]/g,''));}
function registrarSalida(){
  var salir=paraSalir(services(),today());if(viajeApp().abierto||!salir.length)return render();
  var g=salir[0];
  modal('<h3>Salida de la empresa</h3>'+(salir.length>1?'<label for="sv">Vehículo</label><select id="sv">'+salir.map(function(x){return '<option>'+esc(x.vehiculo)+'</option>';}).join('')+'</select>':'<p class="hint">Vehículo <b>'+esc(g.vehiculo)+'</b></p>')+
    '<div id="skm">'+campoKm(ultimoKm(g.vehiculo))+'</div><div class="err" id="le"></div><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Marcar salida</button></div>');
  if($('sv'))$('sv').addEventListener('change',function(){g=salir.filter(function(x){return x.vehiculo===$('sv').value;})[0];$('skm').innerHTML=campoKm(ultimoKm(g.vehiculo));});
  $('mno').addEventListener('click',cerrarModal);
  $('msi').addEventListener('click',function(){
    if(!vehiculoOk(g.vehiculo)){var placa=g.vehiculo;modal('<h3>'+esc(placa)+' no está disponible</h3><p class="hint">Haz su preoperacional. Si salió NO APTA, el jefe de despachos debe habilitarlo o cambiar el vehículo de la ruta.</p><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Hacer preoperacional</button></div>');
      $('mno').addEventListener('click',cerrarModal);$('msi').addEventListener('click',function(){cerrarModal();state.preVeh=placa;ir('preop');});return;}
    var u=ultimoKm(g.vehiculo),e=errorKm($('lk').value,u);if(e){$('le').textContent=e;return;}
    var op={k:uid('K'),fn:'despSalida',args:[{id:uid('V'),vehiculo:g.vehiculo,km:leerKm(),fechaHora:new Date().toISOString(),sinSenal:!navigator.onLine}],servicios:g.ids,rutas:g.rutas,doc:'salida '+g.vehiculo};
    if(!enqueue(op))return;
    if(window.GPS)GPS.iniciar();
    cerrarModal();toast('Salida registrada. Buen viaje.');ir('rutas');sync();
  });
}
function registrarLlegada(){
  var v=viajeApp().abierto;if(!v)return render();
  var mios=services().filter(function(s){return s.viajeId===v.id&&s.estado!=='CANCELADO';}),faltan=mios.filter(function(s){return !fin(s)&&s.estado!=='NOVEDAD';}),hold={fotos:[]};
  var u=Math.max(ultimoKm(v.vehiculo),Number(v.kmSalida)||0);
  modal('<h3>Llegada a la empresa</h3><p class="hint">Vehículo <b>'+esc(v.vehiculo)+'</b></p>'+
    (faltan.length?'<p class="hint" style="color:var(--warn)"><b>'+faltan.length+' sin entregar:</b> '+esc(faltan.map(function(s){return s.documento;}).join(', '))+'. Quedarán como «No entregado».</p>':'')+
    campoKm(u)+photoField().replace('Fotos (opcional, hasta '+MAX_FOTOS+')','Foto del tablero (opcional)')+'<div class="err" id="le"></div><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">'+(faltan.length?'Confirmar llegada':'Guardar')+'</button></div>');
  bindPhoto(hold);
  $('mno').addEventListener('click',cerrarModal);
  $('msi').addEventListener('click',function(){
    var e=errorKm($('lk').value,u,Number(v.kmSalida));if(e){$('le').textContent=e;return;}
    var km=leerKm();
    var op={k:uid('K'),fn:'despLlegada',args:[{id:uid('L'),vehiculo:v.vehiculo,km:km,fechaHora:new Date().toISOString(),sinSenal:!navigator.onLine}],servicios:mios.map(function(s){return s.id;}),doc:'llegada '+v.vehiculo};
    if(hold.fotos.length)op.fotos=hold.fotos.slice(0,1);
    if(!enqueue(op))return;
    cerrarModal();toast('Llegada registrada: '+(km-v.kmSalida)+' km recorridos.');ir('list');sync();
  });
}
// ---------- gastos de la ruta ----------
// La gasolina no se informa aquí: sale de los tickets que se digitan en la plataforma.
var TIPOS_GASTO=[['PEAJE','Peaje'],['PARQUEADERO','Parqueadero'],['ALIMENTACION','Alimentación'],['HOSPEDAJE','Hospedaje'],['OTRO','Otro']];
// El viaje al que se le puede cargar un gasto de esta ruta: el abierto o el que llegó hace menos de 24 horas.
function viajesVivos(vj){return [vj.abierto].concat(vj.cerrados||[vj.reciente]).filter(Boolean);}
function viajeDeGasto(vj,rutaId){
  return viajesVivos(vj).filter(function(v){return (v.rutas&&v.rutas.length?v.rutas.indexOf(rutaId)>=0:!rutaId);})[0]||null;
}
function errorGasto(g,hoy){
  if(!g.tipo)return 'Elige el tipo de gasto.';
  if(!(g.valor>0&&g.valor<=20000000&&Math.floor(g.valor)===g.valor))return 'Escribe el valor en pesos, sin decimales.';
  if(!g.fecha||g.fecha>hoy)return 'Revisa la fecha.';
  if(g.tipo==='OTRO'&&!g.nota)return 'Escribe en la nota qué fue el gasto.';
  if(g.tipo!=='PEAJE'&&!g.fotos)return 'Toma la foto del recibo.';
  return '';
}
function misGastos(rutaId,vj){
  var km=get(LS.cfg,{}).km||{},nom={COMBUSTIBLE:'Combustible'};TIPOS_GASTO.forEach(function(t){nom[t[0]]=t[1];});
  var cola=outbox().filter(function(o){return o.fn==='despGasto';}).map(function(o){var a=o.args[0];return {id:a.id,viajeId:a.viajeId,rutaId:a.rutaId,fecha:a.fecha,tipo:a.tipo,valor:a.valor,estado:'POR ENVIAR'};}),ya={};cola.forEach(function(g){ya[g.id]=1;});
  var ids={};viajesVivos(vj).forEach(function(v){ids[v.id]=1;});
  var l=cola.concat((km.mios||[]).filter(function(g){return !ya[g.id];})).filter(function(g){return ids[g.viajeId]&&(g.rutaId||'')===rutaId;});if(!l.length)return '';
  return '<div class="card"><h3 style="margin-top:0">Gastos de esta ruta</h3>'+l.map(function(g){var e=g.estado||'';return '<div class="gasto"><span>'+esc(nom[g.tipo]||g.tipo)+' · $'+esc(Number(g.valor).toLocaleString('es-CO'))+'<small>'+esc(g.fecha)+(g.valorInformado&&g.valorInformado!==g.valor?' · informaste $'+esc(Number(g.valorInformado).toLocaleString('es-CO')):'')+(g.motivo?' · '+esc(g.motivo):'')+'</small></span>'+(e?'<span class="tag g-'+cls(e)+'">'+esc(e==='ENVIADO'?'Enviado':e==='APROBADO'?'Aprobado':e==='RECHAZADO'?'Rechazado':'Por enviar')+'</span>':'')+'</div>';}).join('')+'</div>';
}
function registrarGasto(rutaId,nombre){
  var v=viajeDeGasto(viajeApp(),rutaId);if(!v)return render();
  var hold={fotos:[]};
  modal('<h3>Informar gasto</h3><p class="hint"><b>'+esc(v.vehiculo+' · '+nombre)+'</b></p>'+
    '<label for="gt">Tipo</label><select id="gt"><option value="">Elige el gasto</option>'+TIPOS_GASTO.map(function(t){return '<option value="'+t[0]+'">'+t[1]+'</option>';}).join('')+'</select>'+
    '<label for="gm">Valor en pesos</label><input id="gm" inputmode="numeric" placeholder="Ej. 18500"><label for="gf">Fecha</label><input id="gf" type="date" value="'+today()+'" max="'+today()+'"><label for="gn">Nota</label><input id="gn" maxlength="200" placeholder="Obligatoria si es «Otro»">'+
    photoField().replace('Fotos (opcional, hasta '+MAX_FOTOS+')','Foto del recibo (obligatoria, excepto en peajes)').replace('📷 Agregar foto','📷 Tomar foto del recibo')+
    '<div class="err" id="ge"></div><div class="row"><button class="btn sec" id="mno">Cancelar</button><button class="btn pri" id="msi">Guardar</button></div>');
  bindPhoto(hold);
  $('mno').addEventListener('click',cerrarModal);
  $('msi').addEventListener('click',function(){
    var g={tipo:$('gt').value,valor:Number($('gm').value.replace(/[$.\s]/g,'')),fecha:$('gf').value,nota:$('gn').value.trim(),fotos:hold.fotos.length};
    var e=errorGasto(g,today());if(e){$('ge').textContent=e;return;}
    var id=uid('G'),op={k:uid('K'),fn:'despGasto',args:[{id:id,viajeId:v.id,rutaId:rutaId,tipo:g.tipo,valor:g.valor,fecha:g.fecha,nota:g.nota,fechaHora:new Date().toISOString(),sinSenal:!navigator.onLine}],doc:'gasto '+v.vehiculo};
    if(hold.fotos.length)op.fotos=hold.fotos.slice(0,1);
    if(!enqueue(op))return;
    cerrarModal();toast('Gasto guardado.');render();sync();
  });
}
function preopPreguntas(p){// v1.11: preguntas con tipo (F-PR-23); si el servidor es anterior, la lista vieja de 22 ítems (Bien/Mal/N/A)
  if(Array.isArray(p.preguntas)&&p.preguntas.length)return p.preguntas.map(function(q){return {p:q.p,t:q.t==='SN'?'SN':'BM',ok:q.t==='SN'?(q.ok==='NO'?'NO':'SI'):'B',opc:!!q.opc,crit:!!q.crit};});
  var crit=p.criticos||[];return (p.items||[]).map(function(it){return {p:it,t:'BMN',ok:'B',opc:false,crit:crit.indexOf(it)>=0};});}
function preopMalo(q,v){return !!v&&(q.t==='SN'?v!==q.ok:v==='M');}
function vPreop(){
  var cfg=get(LS.cfg,{}),p=cfg.preop||{},qs=preopPreguntas(p),f23=!!(p.formato&&p.preguntas&&p.preguntas.length),todasCrit=f23&&qs.every(function(q){return q.opc||q.crit;}),sel=state.preVeh||(viajeApp().abierto||{}).vehiculo||'',placas=(cfg.vehiculos||[]).map(function(v){return String(v.placa).toUpperCase();}),hechas=preopsDeHoy();
  var hold={tablero:null,items:{},obs:{},fotos:{}};
  if(!qs.length){app.innerHTML='<button class="back" id="bk">‹ Volver</button><div class="empty">Sincroniza para cargar la lista de la preoperacional.</div>';$('bk').addEventListener('click',function(){ir('list');});return;}
  if(!placas.length){app.innerHTML='<button class="back" id="bk">‹ Volver</button><div class="empty">Sincroniza para cargar los vehículos.</div>';$('bk').addEventListener('click',function(){ir('list');});return;}
  var BT={BM:[['B','Bien'],['M','Mal']],SN:[['SI','Sí'],['NO','No']],BMN:[['B','Bien'],['M','Mal'],['NA','N/A']]};
  app.innerHTML='<button class="back" id="bk">‹ Volver</button><form id="f"><div class="card"><h2>Preoperacional del vehículo</h2>'+(f23?'<p class="hint" style="margin-top:-6px">'+esc(p.formato)+(p.titulo?' · '+esc(p.titulo):'')+'</p>':'')+(hechas.length?'<p class="hint">Hoy ya hiciste: '+esc(hechas.map(function(x){return x.vehiculo+' ('+x.resultado+')';}).join(', '))+'.</p>':'')+
    '<label for="pv">Vehículo</label><select id="pv"><option value="">Elige el vehículo</option>'+placas.map(function(p){return '<option'+(p===sel?' selected':'')+'>'+esc(p)+'</option>';}).join('')+'</select>'+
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
    if(!placa){e.textContent='Elige el vehículo.';return;}if(!km){e.textContent='Escribe el kilometraje.';return;}var ek=errorKm(km,ultimoKm(placa));if(ek&&km!==state.kmConfirmado){state.kmConfirmado=km;e.textContent=ek+' Si el número está bien, toca Enviar otra vez.';return;}if(!hold.tablero){e.textContent='Toma la foto del tablero.';return;}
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
    guardarPreop(String(placa).toUpperCase(),res);state.preVeh=null;
    modal('<div style="font-size:46px">'+(res==='APTO'?'✅':'⛔')+'</div><h3>'+(res==='APTO'?'Vehículo APTO':'Vehículo NO APTO')+'</h3><p class="hint">'+(res==='APTO'?esc(placa)+' queda disponible para salir hoy.'+(malos.length?' La oficina verá las fallas que reportaste.':''):'Falla crítica en: '+esc(criticas.join(', '))+'. Avisamos al jefe de despachos; solo él puede habilitar el vehículo.')+'</p><button class="btn pri" id="mok">Entendido</button>');
    $('mok').addEventListener('click',function(){cerrarModal();ir('list');});sync();});
}

// ---------- deslizar hacia abajo para actualizar ----------
(function(){var y0=null,dy=0,ptr=$('ptr');
  document.addEventListener('touchstart',function(e){if(window.scrollY>0||!ses()||!ses().token||$('nav').hidden||(e.target.closest&&e.target.closest('.modal,.sendbar,.op-full')))return;y0=e.touches[0].clientY;dy=0;},{passive:true});
  document.addEventListener('touchmove',function(e){if(y0==null)return;dy=e.touches[0].clientY-y0;if(dy>0&&window.scrollY<=0){var h=Math.min(70,dy/2.2);ptr.style.height=h+'px';ptr.firstChild.textContent=h>=55?'↻ Suelta para actualizar':'↓ Desliza para actualizar';}},{passive:true});
  document.addEventListener('touchend',function(){if(y0==null)return;var listo=dy/2.2>=55;y0=null;
    if(!listo){ptr.style.height='0';return;}
    ptr.firstChild.textContent=navigator.onLine?'Actualizando…':'Sin señal';ptr.style.height='40px';
    var t0=Date.now();set('dp_cfg_t',0);sync().then(function(){if(state.view==='historial')render(true);setTimeout(function(){ptr.style.height='0';},Math.max(0,500-(Date.now()-t0)));if(!navigator.onLine)toast('Sin señal por ahora.');});});
})();

// ---------- arranque ----------
$('btnSync').addEventListener('click',function(){if(state.syncing)return;set(LS.err,[]);set('dp_cfg_t',0);sync().then(function(){if(!navigator.onLine)toast('Sin señal por ahora.');});});
$('btnAjustes').addEventListener('click',function(){state.view='ajustes';render();});
window.addEventListener('online',function(){showNet();sync();});
window.addEventListener('offline',showNet);
var diaActivo=today();
function revisarCierre(){
  if(diaActivo!==today()){
    diaActivo=today();
    if(['list','rutas','ruta','detalle','cambio'].indexOf(state.view)>=0){
      state.sel=null;state.hist=null;state.ruta=null;ir('list');
      toast('Nuevo día.');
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
  if(!(b&&!b.hidden)&&ses()&&ses().token&&state.view!=='list'){state.ruta=null;ir('list');return;}
  if(Date.now()-ultAtras<2000){window.Capacitor.nativePromise('App','exitApp',{}).catch(function(){});return;}
  ultAtras=Date.now();toast('Toca atrás otra vez para salir');
}
// Puente con el selector de área (operativa.js): botón atrás y actualizador único.
window.atrasConductores=atras;
window.Conductores={
  ingresar:ingresar,
  cerrar:cerrarSesion,
  estado:function(){var m=$('modal');return {formulario:['cambio','preop','clave'].indexOf(state.view)>=0||escribiendo(),modal:!!(m&&!m.hidden),enviando:!!state.syncing};},
  enviar:function(){return sync();}
};
aplicarPref();
state.view=ses()&&ses().token?'list':'login';render();sync();pushInit();
})();
