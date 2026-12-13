/* App de conductores · Despachos Delta Oil
   Funciona sin señal: lo que el conductor registra se guarda en el celular (bandeja de salida)
   y se envía solo cuando vuelve la conexión. Cada registro lleva un id propio, así que un
   reintento nunca duplica nada en el servidor. */
(function(){
'use strict';
var LS={ses:'dp_session',cfg:'dp_cfg',svc:'dp_servicios',out:'dp_outbox',err:'dp_errores'};
var app=document.getElementById('app'),fab=document.getElementById('fab'),net=document.getElementById('net');
var state={view:'list',sel:null,syncing:false,tipo:'ENTREGA'};

// ---------- utilidades ----------
function get(k,d){try{var v=localStorage.getItem(k);return v?JSON.parse(v):d;}catch(e){return d;}}
function set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true;}catch(e){toast('El celular no tiene espacio para guardar esto. Sincroniza antes de seguir.');return false;}}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function uid(p){var r=(window.crypto&&crypto.randomUUID)?crypto.randomUUID().replace(/-/g,''):(Date.now().toString(36)+Math.random().toString(36).slice(2,12));return p+r.slice(0,24);}
function $(id){return document.getElementById(id);}
function today(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
// Google Maps con la ruta desde la ubicación actual hasta el cliente.
function mapa(s){var d=[s.direccion,s.ciudad].filter(Boolean).join(', ');if(!/colombia/i.test(d))d+=', Colombia';return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='+encodeURIComponent(d);}
function when(iso){var d=new Date(iso);return isNaN(d)?'':d.toLocaleString('es-CO',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});}
var FIN=['ENTREGADO','RECOGIDO','CANCELADO'];
function cls(e){return String(e||'').replace(/\s+/g,'_');}
var tt=null;function toast(m){var t=document.querySelector('.toast');if(!t){t=document.createElement('div');t.className='toast';document.body.appendChild(t);}t.textContent=m;t.hidden=false;clearTimeout(tt);tt=setTimeout(function(){t.hidden=true;},3800);}
function ses(){return get(LS.ses,null);}

// ---------- servidor ----------
function call(body){
  if(!window.CONFIG||!CONFIG.API_URL)return Promise.reject(new Error('La app aún no está conectada al servidor.'));
  var ctl=window.AbortController?new AbortController():null,timedOut=false,tm=setTimeout(function(){timedOut=true;if(ctl)ctl.abort();},45000);
  function net(detail){var x=new Error('Sin conexión');x.net=true;x.detail=detail;return x;}
  return fetch(CONFIG.API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(body),signal:ctl?ctl.signal:undefined,redirect:'follow',credentials:'omit',cache:'no-store'})
    .then(function(r){return r.text().then(function(t){
      var j;try{j=JSON.parse(t);}catch(x){throw net('el servidor respondió algo que no es la app (HTTP '+r.status+', '+String(t).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,80)+')');}
      return j;});},function(err){throw net(timedOut?'el servidor tardó más de 45 s':'no se pudo abrir la conexión ('+(err&&err.name||'')+': '+(err&&err.message||'')+')');})
    .then(function(j){clearTimeout(tm);if(!j||!j.ok)throw new Error(j&&j.error||'Error del servidor');return j.data;},function(e){clearTimeout(tm);throw e;});
}
function rpc(fn,args){var s=ses();return call({a:'rpc',token:s&&s.token,fn:fn,args:args||[]}).catch(handleAuth);}
function handleAuth(e){
  if(/SESION_EXPIRADA/.test(e.message)){var s=ses();if(s){s.token=null;set(LS.ses,s);}state.view='login';render();toast('Tu sesión venció. Ingresa de nuevo; lo pendiente no se pierde.');}
  else if(/CAMBIO_CONTRASENA/.test(e.message)){state.view='clave';render();}
  throw e;
}

// ---------- bandeja de salida ----------
function outbox(){return get(LS.out,[]);}
function enqueue(op){var o=outbox();o.push(op);return set(LS.out,o);}
function services(){return get(LS.svc,[]);}
function saveServices(l){set(LS.svc,l);}
function patchLocal(id,ch){var l=services();l.forEach(function(s){if(s.id===id)Object.keys(ch).forEach(function(k){s[k]=ch[k];});});saveServices(l);}
function showNet(){
  var n=outbox().length,errs=get(LS.err,[]);
  if(!navigator.onLine){net.className='show';net.textContent='Sin señal. '+(n?n+' registro(s) se enviarán cuando vuelva la conexión.':'Puedes seguir registrando.');}
  else if(n){net.className='show';net.textContent=state.syncing?'Enviando '+n+' registro(s)…':n+' registro(s) pendientes de enviar.'+(state.lastNet?' Último intento: '+state.lastNet:'')+' Toca Sincronizar para reintentar.';}
  else if(errs.length){net.className='show err';net.textContent=errs[errs.length-1];}
  else{net.className='';net.textContent='';}
  var bs=$('btnSync');bs.hidden=!ses()||!ses().token;
  // Mientras sincroniza: el botón dice "Sincronizando…", se ve oprimido y no acepta otro toque.
  bs.disabled=!!state.syncing;bs.classList.toggle('busy',!!state.syncing);bs.textContent=state.syncing?'Sincronizando…':'Sincronizar';bs.setAttribute('aria-busy',state.syncing?'true':'false');
}
function sync(){
  var s=ses();if(state.syncing||!s||!s.token)return Promise.resolve();
  if(!navigator.onLine){showNet();return Promise.resolve();}
  state.syncing=true;showNet();
  function next(){
    var o=outbox();if(!o.length)return Promise.resolve();
    var op=o[0];
    var p;
    if(op.foto&&!op.fotoId){p=rpc('despSubirFoto',[op.servicioId,op.foto]).then(function(r){var q=outbox();if(q[0]&&q[0].k===op.k){q[0].fotoId=r.fotoId;delete q[0].foto;set(LS.out,q);}return next();});return p;}
    var args=op.args.slice();if(op.fotoId&&args[0])args[0].fotoId=op.fotoId;
    return rpc(op.fn,args).then(function(){var q=outbox();if(q[0]&&q[0].k===op.k){q.shift();set(LS.out,q);}return next();},function(e){
      if(e.net||/SESION_EXPIRADA|CAMBIO_CONTRASENA/.test(e.message))throw e;
      // El servidor rechazó el registro: se saca de la bandeja para no bloquear lo demás.
      var q=outbox();if(q[0]&&q[0].k===op.k){q.shift();set(LS.out,q);}
      var errs=get(LS.err,[]);errs.push('No se pudo enviar ('+(op.doc||'')+'): '+e.message);set(LS.err,errs.slice(-5));toast('No se pudo enviar: '+e.message);return next();});
  }
  var p=state.sinLote?next().then(refresh):lote().catch(function(e){if(/Acci[oó]n no v[aá]lida/.test(e&&e.message||'')){state.sinLote=true;return next().then(refresh);}throw e;});
  return p.then(function(){state.lastNet='';}).catch(function(e){if(e&&e.net)state.lastNet=e.detail||'sin conexión';}).then(function(){state.syncing=false;showNet();if(['list','rutas','ruta'].indexOf(state.view)>=0)render();});
}
// Envía la bandeja en lotes (máx. 15 registros y 3 fotos por viaje); el servidor responde con la lista ya actualizada.
function lote(){
  var o=outbox();if(!o.length)return refresh();
  var sel=[],fotos=0;for(var i=0;i<o.length&&sel.length<15;i++){if(o[i].foto&&!o[i].fotoId){if(fotos>=3)break;fotos++;}sel.push(o[i]);}
  var mas=sel.length<o.length,s=ses();
  var ops=sel.map(function(op){var a=JSON.parse(JSON.stringify(op.args));if(op.fotoId&&a[0])a[0].fotoId=op.fotoId;var x={k:op.k,fn:op.fn,args:a};if(op.foto&&!op.fotoId)x.foto=op.foto;return x;});
  var pideCfg=Date.now()-(get('dp_cfg_t',0)||0)>600000;
  return call({a:'lote',token:s&&s.token,ops:ops,refrescar:!mas,config:pideCfg}).catch(handleAuth).then(function(r){
    var res={};(r&&r.resultados||[]).forEach(function(x){res[x.k]=x;});
    var q=outbox(),errs=get(LS.err,[]),quedan=[];
    q.forEach(function(op){var x=res[op.k];if(!x){quedan.push(op);return;}if(x.ok)return;
      if(x.fotoId){op.fotoId=x.fotoId;delete op.foto;}
      if(x.reintentar||/SESION_EXPIRADA|CAMBIO_CONTRASENA/.test(x.error)){quedan.push(op);return;}
      // El servidor rechazó el registro: se saca de la bandeja para no bloquear lo demás.
      errs.push('No se pudo enviar ('+(op.doc||'')+'): '+x.error);toast('No se pudo enviar: '+x.error);});
    var avanzo=quedan.length<q.length;set(LS.out,quedan);set(LS.err,errs.slice(-5));
    if(r&&r.corte)handleAuth(new Error(r.corte));
    if(r&&r.servicios){aplicar(r.servicios);if(r.config){set(LS.cfg,r.config);set('dp_cfg_t',Date.now());if(window.GPS&&r.config.gps)GPS.politica(r.config.gps);}}
    if(mas&&avanzo)return lote();
    if(!(r&&r.servicios))return refresh();
  });
}
// Lo que sigue en la bandeja de salida manda sobre lo que dice el servidor.
function aplicar(list){
    var nuevos={},cambia={};outbox().forEach(function(op){if(op.fn==='despRegistrarServicio')nuevos[op.args[0].id]=1;else if(op.servicioId)cambia[op.servicioId]=1;});
    var loc={};services().forEach(function(s){loc[s.id]=s;});
    var ids={};list.forEach(function(s){ids[s.id]=1;var l=loc[s.id];if(cambia[s.id]&&l){s.estado=l.estado;s.motivoNovedad=l.motivoNovedad;s.pendiente=true;}});
    Object.keys(nuevos).forEach(function(id){if(!ids[id]&&loc[id]){loc[id].pendiente=true;list.unshift(loc[id]);}});
    saveServices(list);if(window.GPS)GPS.revisar(list);
}
function refresh(){
  return rpc('despMisServicios',[]).then(function(list){
    aplicar(list);
    return rpc('despConfigApp',[]).then(function(c){set(LS.cfg,c);if(window.GPS&&c&&c.gps)GPS.politica(c.gps);}).catch(function(){});
  });
}

// ---------- ubicación y fotos ----------
function pos(){var u=window.GPS&&GPS.ultimo&&GPS.ultimo();if(u)return Promise.resolve(u);return new Promise(function(res){if(!navigator.geolocation)return res({});var done=false;setTimeout(function(){if(!done){done=true;res({});}},4000);navigator.geolocation.getCurrentPosition(function(p){if(!done){done=true;res({lat:+p.coords.latitude.toFixed(6),lng:+p.coords.longitude.toFixed(6)});}},function(){if(!done){done=true;res({});}},{enableHighAccuracy:true,timeout:3800,maximumAge:120000});});}
function shrink(file){return new Promise(function(res,rej){var img=new Image(),url=URL.createObjectURL(file);img.onload=function(){var m=1024,w=img.width,h=img.height,k=Math.min(1,m/Math.max(w,h));var c=document.createElement('canvas');c.width=Math.round(w*k);c.height=Math.round(h*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);res(c.toDataURL('image/jpeg',0.68));};img.onerror=function(){rej(new Error('No se pudo leer la foto.'));};img.src=url;});}
function photoField(){return '<label>Foto (opcional)</label><input type="file" id="foto" accept="image/*" capture="environment"><div class="photo" id="fotoPrev" hidden><img id="fotoImg" alt=""><button type="button" class="back" id="fotoDel">Quitar foto</button></div>';}
function bindPhoto(holder){
  $('foto').addEventListener('change',function(){var f=this.files&&this.files[0];if(!f)return;shrink(f).then(function(d){holder.foto=d;$('fotoImg').src=d;$('fotoPrev').hidden=false;}).catch(function(e){toast(e.message);});});
  $('fotoDel').addEventListener('click',function(){holder.foto=null;$('foto').value='';$('fotoPrev').hidden=true;});
}

// ---------- pantallas ----------
function render(){
  var s=ses();
  $('btnOut').hidden=!s||!s.token;fab.hidden=true;
  $('who').textContent=s&&s.user?s.user:'Delta Oil';
  if(!s||!s.token)state.view=state.view==='clave'?'clave':'login';
  ({login:vLogin,clave:vClave,list:vList,rutas:vRutas,ruta:vRuta,historial:vHistorial,nuevo:vNuevo,detalle:vDetalle,cambio:vCambio}[state.view]||vList)();
  showNet();window.scrollTo(0,0);
}
function vLogin(){
  var s=ses(),n=outbox().length;
  app.innerHTML='<div class="card"><h2>Ingresar</h2><form id="f"><label for="u">Usuario</label><input id="u" autocomplete="username" autocapitalize="none" required value="'+esc(s&&s.user||'')+'"><label for="p">Contraseña</label><input id="p" type="password" autocomplete="current-password" required><button class="btn pri" id="b">Ingresar</button><div class="err" id="e"></div></form>'+(n?'<p class="hint">Tienes '+n+' registro(s) guardados en el celular. Se enviarán al ingresar.</p>':'')+'</div><p class="hint" style="text-align:center">Usa el mismo usuario de la Plataforma Operativa.<br><small>Versión '+esc(window.CONFIG&&CONFIG.VERSION||'')+'</small></p>';
  $('f').addEventListener('submit',function(ev){ev.preventDefault();var b=$('b');b.disabled=true;$('e').textContent='';
    call({a:'login',usuario:$('u').value.trim(),contrasena:$('p').value}).then(function(r){
      var prev=ses();if(prev&&prev.user&&prev.user!==r.user&&outbox().length){set(LS.out,[]);set(LS.svc,[]);}
      set(LS.ses,{token:r.token,user:r.user,role:r.role});set(LS.err,[]);
      state.view=r.mustChange?'clave':'list';render();if(!r.mustChange)sync();
    }).catch(function(e){b.disabled=false;$('e').textContent=e.net?(navigator.onLine?'No se pudo conectar con el servidor: '+(e.detail||'sin detalle')+'.':'Sin señal. Para ingresar necesitas conexión.'):e.message;});});
}
function vClave(){
  app.innerHTML='<div class="card"><h2>Crea tu contraseña</h2><p class="hint">Es tu primer ingreso o te restablecieron la clave. Elige una nueva (mínimo 8 caracteres, con letras y números).</p><form id="f"><label>Contraseña actual (la temporal)</label><input id="a" type="password" required autocomplete="current-password"><label>Nueva contraseña</label><input id="n" type="password" required autocomplete="new-password"><label>Repite la nueva</label><input id="n2" type="password" required autocomplete="new-password"><button class="btn pri" id="b">Guardar</button><div class="err" id="e"></div></form></div>';
  $('f').addEventListener('submit',function(ev){ev.preventDefault();if($('n').value!==$('n2').value){$('e').textContent='Las contraseñas no coinciden.';return;}var b=$('b');b.disabled=true;
    call({a:'cambiarClave',token:ses().token,actual:$('a').value,nueva:$('n').value}).then(function(){toast('Contraseña guardada.');state.view='list';render();sync();}).catch(function(e){b.disabled=false;$('e').textContent=e.message;});});
}
function card(s){
  var tipo=s.tipo==='RECOGIDA'?'RECOGIDA':'ENTREGA';
  return '<button class="svc e-'+cls(s.estado)+'" data-id="'+esc(s.id)+'"><div class="top"><span class="kind">'+tipo+'</span><span class="tag t-'+cls(s.estado)+'">'+esc(s.estado)+'</span></div><b>'+esc(s.documento)+'</b><div class="sub">'+esc(s.cliente||'Sin cliente')+(s.direccion?' · '+esc(s.direccion):'')+'</div>'+(s.pendiente?'<div class="pend">Pendiente de enviar</div>':'')+'</button>';
}
// ---------- rutas ----------
// Rutas abiertas del conductor: las que traen sus servicios activos + las que manda la oficina en la configuración.
function rutasActivas(){
  var m={},orden=[],cfg=get(LS.cfg,{});
  function add(id,nombre,fecha){var k=id||'';if(!m[k]){m[k]={id:k,nombre:nombre||'Sin ruta',fecha:fecha||'',total:0,abiertos:0,hechos:0};orden.push(k);}return m[k];}
  (cfg.rutas||[]).forEach(function(r){add(r.id,r.nombre,r.fecha);});
  services().forEach(function(s){if(s.estado==='CANCELADO')return;var fin=FIN.indexOf(s.estado)>=0,r=m[s.rutaId||''];if(fin&&!r)return;r=add(s.rutaId,s.ruta,String(s.fechaProgramada||'').slice(0,10));r.total++;if(fin)r.hechos++;else r.abiertos++;});
  return orden.map(function(k){return m[k];}).filter(function(r){return r.id||r.abiertos;}).sort(function(a,b){if(!a.id!==!b.id)return a.id?-1:1;return (b.fecha||'').localeCompare(a.fecha||'')||a.nombre.localeCompare(b.nombre);});
}
function vList(){
  fab.hidden=false;state.ruta=null;
  var l=services(),open=l.filter(function(s){return FIN.indexOf(s.estado)<0;}),rs=rutasActivas(),n=outbox().length;
  app.innerHTML='<h2>Menú</h2>'+
    '<button class="tile" id="tAct"><span class="ti">🚚</span><span><b>Servicios activos</b><small>'+open.length+' servicio'+(open.length===1?'':'s')+' en '+rs.length+' ruta'+(rs.length===1?'':'s')+'</small></span><i>›</i></button>'+
    '<button class="tile" id="tHis"><span class="ti">🗂️</span><span><b>Históricos de servicios</b><small>Entregas, recogidas y cancelados de los últimos 30 días</small></span><i>›</i></button>'+
    (n?'<p class="hint" style="text-align:center">'+n+' registro(s) por enviar.</p>':'');
  $('tAct').addEventListener('click',function(){state.view='rutas';render();});
  $('tHis').addEventListener('click',function(){state.view='historial';render();});
}
function vRutas(){
  fab.hidden=false;state.ruta=null;
  var rs=rutasActivas();
  var h='<button class="back" id="bk">‹ Menú</button><h2>Servicios activos</h2>';
  h+=rs.length?rs.map(function(r){var pct=r.total?Math.round(100*r.hechos/r.total):0;return '<button class="tile ruta-t" data-r="'+esc(r.id)+'"><span class="ti">📍</span><span><b>'+esc(r.nombre)+'</b><small>'+(r.fecha?esc(r.fecha)+' · ':'')+r.abiertos+' por atender · '+r.hechos+' de '+r.total+' listos</small><span class="bar"><span style="width:'+pct+'%"></span></span></span><i>›</i></button>';}).join('')
    :'<div class="empty">No tienes rutas ni servicios activos.<br>Toca <b>+</b> para registrar una entrega o recogida.</div>';
  app.innerHTML=h;
  $('bk').addEventListener('click',function(){state.view='list';render();});
  [].forEach.call(app.querySelectorAll('[data-r]'),function(b){b.addEventListener('click',function(){state.ruta=b.getAttribute('data-r');state.view='ruta';render();});});
}
function vRuta(){
  fab.hidden=false;
  var k=state.ruta||'',r=rutasActivas().filter(function(x){return x.id===k;})[0]||{nombre:k?'Ruta':'Sin ruta'};
  var l=services().filter(function(s){return (s.rutaId||'')===k&&s.estado!=='CANCELADO';}),open=l.filter(function(s){return FIN.indexOf(s.estado)<0;}),done=l.filter(function(s){return FIN.indexOf(s.estado)>=0;});
  var h='<button class="back" id="bk">‹ Servicios activos</button><h2>'+esc(r.nombre)+'</h2>'+(r.fecha?'<p class="hint" style="margin-top:-8px">'+esc(r.fecha)+'</p>':'')+
    (open.length?open.map(card).join(''):'<div class="empty">No quedan servicios por atender en esta ruta.</div>')+
    (done.length?'<h2 style="margin-top:18px;font-size:15px">Listos</h2>'+done.map(card).join(''):'')+
    '<button class="btn sec" id="addR">+ Agregar factura a esta ruta</button>';
  app.innerHTML=h;
  $('bk').addEventListener('click',function(){state.view='rutas';render();});
  $('addR').addEventListener('click',function(){state.rutaNuevo=k;state.view='nuevo';render();});
  [].forEach.call(app.querySelectorAll('.svc'),function(b){b.addEventListener('click',function(){state.sel=b.getAttribute('data-id');state.desde='ruta';state.view='detalle';render();});});
}
// ---------- históricos ----------
function vHistorial(){
  var loc=services().filter(function(s){return FIN.indexOf(s.estado)>=0;}),cache=get('dp_hist',null);
  function pintar(list,nota){
    if(state.view!=='historial')return;
    var g={},orden=[];list.forEach(function(s){var d=String(s.actualizadoEn||s.fechaProgramada||'').slice(0,10);if(!g[d]){g[d]=[];orden.push(d);}g[d].push(s);});
    orden.sort().reverse();
    app.innerHTML='<button class="back" id="bk">‹ Menú</button><h2>Históricos de servicios</h2>'+(nota?'<p class="hint">'+esc(nota)+'</p>':'')+
      (orden.length?orden.map(function(d){return '<div class="ruta"><span>'+esc(d||'Sin fecha')+'</span><small>'+g[d].length+'</small></div>'+g[d].map(card).join('');}).join(''):'<div class="empty">No hay servicios terminados.</div>');
    $('bk').addEventListener('click',function(){state.view='list';render();});
    [].forEach.call(app.querySelectorAll('.svc'),function(b){b.addEventListener('click',function(){var id=b.getAttribute('data-id'),x=list.filter(function(s){return s.id===id;})[0];if(x&&!services().some(function(s){return s.id===id;})){state.hist=x;}state.sel=id;state.desde='historial';state.view='detalle';render();});});
  }
  pintar(cache&&cache.list||loc,navigator.onLine?'Actualizando…':'Sin señal: se muestra lo guardado en el celular.');
  if(!navigator.onLine)return;
  rpc('despMiHistorial',[30]).then(function(list){set('dp_hist',{list:list,at:Date.now()});pintar(list,'');}).catch(function(){pintar(cache&&cache.list||loc,'No se pudo actualizar; se muestra lo guardado en el celular.');});
}
// ---------- aviso en el centro de la pantalla ----------
function modal(html){var m=$('modal');if(!m){m=document.createElement('div');m.id='modal';m.className='modal';document.body.appendChild(m);}m.innerHTML='<div class="mbox">'+html+'</div>';m.hidden=false;return m;}
function cerrarModal(){var m=$('modal');if(m){m.hidden=true;m.innerHTML='';}}
function vNuevo(){
  var cfg=get(LS.cfg,{}),veh=(cfg.vehiculos||[]),t=state.tipo,me=(ses()||{}).user,rs=rutasActivas().filter(function(r){return r.id;}),rsel=state.rutaNuevo||'';
  var vopts='<option value="">Sin vehículo</option>'+veh.map(function(v){return '<option'+(v.conductor===me?' selected':'')+' value="'+esc(v.placa)+'">'+esc(v.placa+(v.tipo?' · '+v.tipo:''))+'</option>';}).join('');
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
    var rid=$('ruta')?$('ruta').value:'',ru=rs.filter(function(r){return r.id===rid;})[0];
    var s={id:uid('S'),tipo:t,documento:doc,cliente:$('cli').value.trim(),direccion:$('dir').value.trim(),observacion:$('obs').value.trim(),vehiculo:$('veh')?$('veh').value:'',fechaProgramada:ru&&/^\d{4}-\d{2}-\d{2}$/.test(ru.fecha)?ru.fecha:today(),rutaId:ru?ru.id:''};
    var local=Object.assign({},s,{ruta:ru?ru.nombre:'',estado:'PROGRAMADO',conductor:me,creadoEn:new Date().toISOString(),pendiente:true});
    if(hallado&&found){local.telefono=hallado.telefono||'';local.ciudad=hallado.ciudad||'';}
    if(!enqueue({k:uid('K'),fn:'despRegistrarServicio',args:[s],local:local,doc:doc}))return;
    var l=services();l.unshift(local);saveServices(l);toast('Guardado'+(ru?' en '+ru.nombre:'')+'.');state.rutaNuevo=null;
    if(ru){state.ruta=ru.id;state.view='ruta';}else{state.ruta='';state.view='ruta';}render();sync();});
}
function vDetalle(){
  var s=services().filter(function(x){return x.id===state.sel;})[0]||(state.hist&&state.hist.id===state.sel?state.hist:null);if(!s){state.view='list';return render();}
  var fin=FIN.indexOf(s.estado)>=0,cierre=s.tipo==='RECOGIDA'?'RECOGIDO':'ENTREGADO';
  var h='<button class="back" id="bk">‹ Volver</button><div class="card"><div class="top" style="display:flex;justify-content:space-between"><span class="kind">'+esc(s.tipo)+'</span><span class="tag t-'+cls(s.estado)+'">'+esc(s.estado)+'</span></div><h2 style="margin-top:6px">'+esc(s.documento)+'</h2><div class="kv">'+
    '<span>'+(s.tipo==='RECOGIDA'?'Proveedor':'Cliente')+'</span><div>'+esc(s.cliente||'—')+'</div><span>Dirección</span><div>'+esc(s.direccion||'—')+'</div>'+(s.ciudad?'<span>Ciudad</span><div>'+esc(s.ciudad)+'</div>':'')+(s.telefono?'<span>Teléfono</span><div><a href="tel:'+esc(String(s.telefono).replace(/[^0-9+]/g,''))+'">'+esc(s.telefono)+'</a></div>':'')+(s.fechaProgramada?'<span>Fecha</span><div>'+esc(String(s.fechaProgramada).slice(0,10))+'</div>':'')+(s.vehiculo?'<span>Vehículo</span><div>'+esc(s.vehiculo)+'</div>':'')+(s.observacion?'<span>Observación</span><div>'+esc(s.observacion)+'</div>':'')+(s.motivoNovedad?'<span>Novedad</span><div>'+esc(s.motivoNovedad)+'</div>':'')+
    '<span>Registrado</span><div>'+esc(when(s.creadoEn))+'</div></div>'+(s.direccion&&!fin?'<a class="btn map" target="_blank" rel="noopener" href="'+esc(mapa(s))+'">📍 Cómo llegar</a>':'')+(s.pendiente?'<p class="pend">Hay cambios pendientes de enviar.</p>':'')+(s.estado==='CANCELADO'?'<p class="hint">La oficina canceló este servicio.</p>':'')+'</div>';
  if(!fin){
    // Primero se inicia la ruta; después se puede entregar o reportar novedad.
    if(s.estado==='PROGRAMADO')h+='<button class="btn pri" data-go="EN RUTA">Iniciar ruta</button><p class="hint" style="text-align:center">Inicia la ruta para poder marcar '+(cierre==='ENTREGADO'?'entregado':'recogido')+' o reportar una novedad.</p>';
    else h+='<button class="btn ok" data-go="'+cierre+'">'+(cierre==='ENTREGADO'?'Marcar entregado':'Marcar recogido')+'</button><button class="btn warn" data-go="NOVEDAD">Reportar novedad</button>';
  }
  app.innerHTML=h;
  $('bk').addEventListener('click',function(){state.hist=null;if(state.desde==='historial')state.view='historial';else{state.ruta=s.rutaId||'';state.view='ruta';}render();});
  [].forEach.call(app.querySelectorAll('[data-go]'),function(b){b.addEventListener('click',function(){var e=b.getAttribute('data-go');if(e==='EN RUTA')return cambiar(s,e,{});state.cambio=e;state.view='cambio';render();});});
}
function vCambio(){
  var s=services().filter(function(x){return x.id===state.sel;})[0];if(!s){state.view='list';return render();}
  var nov=state.cambio==='NOVEDAD',cfg=get(LS.cfg,{}),mot=cfg.motivos||['Cliente ausente','Dirección errada','Rechazo total','Rechazo parcial','Producto dañado','Envase roto','Faltante','Materia prima no conforme','Vehículo varado','Otro'];
  var hold={foto:null};
  app.innerHTML='<button class="back" id="bk">‹ Volver</button><div class="card"><h2>'+(nov?'Reportar novedad':(state.cambio==='ENTREGADO'?'Confirmar entrega':'Confirmar recogida'))+'</h2><p class="hint">'+esc(s.documento)+' · '+esc(s.cliente||'')+'</p><form id="f">'+
    (nov?'<label for="mot">Motivo</label><select id="mot" required><option value="">Elige el motivo</option>'+mot.map(function(m){return '<option>'+esc(m)+'</option>';}).join('')+'</select>':'')+
    '<label for="det">'+(nov?'¿Qué pasó?':'Nota (opcional)')+'</label><textarea id="det"'+(nov?' required':'')+'></textarea>'+photoField()+
    '<button class="btn '+(nov?'pri':'ok')+'" id="b">'+(nov?'Enviar novedad':'Confirmar')+'</button><div class="err" id="e"></div></form><p class="hint">Se guarda la ubicación del celular si das permiso.</p></div>';
  bindPhoto(hold);
  $('bk').addEventListener('click',function(){state.view='detalle';render();});
  $('f').addEventListener('submit',function(ev){ev.preventDefault();if(nov&&!$('mot').value){$('e').textContent='Elige el motivo.';return;}
    $('b').disabled=true;cambiar(s,state.cambio,{motivo:nov?$('mot').value:'',detalle:$('det').value.trim(),foto:hold.foto});});
}
function cambiar(s,estado,o){
  var ev={id:uid('E'),servicioId:s.id,estado:estado,motivo:o.motivo||'',detalle:o.detalle||'',fechaHora:new Date().toISOString(),sinSenal:!navigator.onLine};
  var op={k:uid('K'),fn:'despCambiarEstado',args:[ev],servicioId:s.id,doc:s.documento};if(o.foto)op.foto=o.foto;
  if(!enqueue(op)){if(o.foto){delete op.foto;if(!enqueue(op))return;toast('Se guardó sin la foto por falta de espacio.');}else return;}
  patchLocal(s.id,{estado:estado,motivoNovedad:estado==='NOVEDAD'?ev.motivo:'',pendiente:true});
  if(estado==='EN RUTA'&&window.GPS)GPS.iniciar();
  toast(estado==='NOVEDAD'?'Novedad registrada.':'Estado actualizado.');if(estado!=='EN RUTA'){state.ruta=s.rutaId||'';state.view='ruta';}else state.view='detalle';render();
  pos().then(function(p){if(p.lat!=null){var q=outbox();q.forEach(function(x){if(x.k===op.k&&x.args[0]){x.args[0].lat=p.lat;x.args[0].lng=p.lng;}});set(LS.out,q);}sync();});
}

// ---------- arranque ----------
fab.addEventListener('click',function(){state.view='nuevo';render();});
$('btnSync').addEventListener('click',function(){if(state.syncing)return;set(LS.err,[]);sync().then(function(){if(!navigator.onLine)toast('Sin señal por ahora.');});});
$('btnOut').addEventListener('click',function(){var n=outbox().length;if(n&&!confirm('Tienes '+n+' registro(s) sin enviar. Si sales, se enviarán cuando vuelvas a ingresar con este usuario. ¿Salir?'))return;if(window.GPS)GPS.terminar();var s=ses();if(s&&s.token)call({a:'logout',token:s.token}).catch(function(){});set(LS.ses,{user:s&&s.user,token:null});state.view='login';render();});
window.addEventListener('online',function(){showNet();sync();});
window.addEventListener('offline',showNet);
document.addEventListener('visibilitychange',function(){if(!document.hidden)sync();});
setInterval(function(){if(!document.hidden)sync();},120000);
var NATIVO=!!(window.GPS&&GPS.nativo);
if(!NATIVO&&'serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(function(){});
// App de Android: avisa cuando hay un APK más nuevo publicado.
function vnum(v){return String(v||'0').split('.').map(function(x){return ('000'+(parseInt(x,10)||0)).slice(-3);}).join('.');}
// Botón atrás de Android: vuelve a la pantalla anterior de la app (igual que "‹ Volver");
// en el menú principal pide tocarlo dos veces para salir.
var ultAtras=0;
function atras(){
  var m=$('modal');if(m&&!m.hidden){cerrarModal();return;}
  var b=$('bloqueo'),bk=$('bk');
  if(!(b&&!b.hidden)&&bk){bk.click();return;}
  if(Date.now()-ultAtras<2000){window.Capacitor.nativePromise('App','exitApp',{}).catch(function(){});return;}
  ultAtras=Date.now();toast('Toca atrás otra vez para salir');
}
if(NATIVO&&window.Capacitor&&Capacitor.isPluginAvailable&&Capacitor.isPluginAvailable('App')){try{Capacitor.nativeCallback('App','addListener',{eventName:'backButton'},function(){atras();});}catch(e){}}
// Actualización obligatoria: si hay un APK más nuevo, la app queda bloqueada hasta instalarlo.
// Lo pendiente sigue guardado y se envía en segundo plano; no se pierde nada.
function revisarVersion(){if(!NATIVO||!CONFIG.UPDATE_URL||!navigator.onLine)return;
  fetch(CONFIG.UPDATE_URL+'?t='+Date.now(),{cache:'no-store'}).then(function(r){return r.json();}).then(function(v){
    if(!(v&&v.apk&&vnum(v.apk)>vnum(CONFIG.VERSION)))return;
    var b=$('bloqueo');if(!b){b=document.createElement('div');b.id='bloqueo';b.className='modal bloqueo';document.body.appendChild(b);}
    b.innerHTML='<div class="mbox"><div class="ti" style="font-size:42px">⬇️</div><h3>Actualiza la app para continuar</h3><p class="hint">Hay una versión nueva ('+esc(v.apk)+'). Tienes la '+esc(CONFIG.VERSION)+'. Lo que tengas pendiente se sigue enviando y no se pierde.</p><a class="btn pri" href="'+esc(v.url)+'" target="_blank" rel="noopener">Descargar e instalar</a><p class="hint">Cuando termine la descarga, abre el archivo y toca <b>Actualizar</b>.</p></div>';b.hidden=false;
  }).catch(function(){});}
revisarVersion();setInterval(revisarVersion,1800000);document.addEventListener('visibilitychange',function(){if(!document.hidden)revisarVersion();});
state.view=ses()&&ses().token?'list':'login';render();sync();
})();
