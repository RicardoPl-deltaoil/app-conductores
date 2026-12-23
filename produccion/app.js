/* Producción móvil. Los permisos y el estado definitivo se verifican en el portal. */
(function(){
'use strict';
const LS={ses:'pr_ses',datos:'pr_datos'};
const app=document.getElementById('app'),net=document.getElementById('net');
let st,session,cache,cola,tt;
function $(id){return document.getElementById(id);}
function get(k,d){try{var v=localStorage.getItem(k);return v?JSON.parse(v):d;}catch(e){return d;}}

function set(k,v){
  try{localStorage.setItem(k,JSON.stringify(v));return true;}
  catch(e){toast('Sin espacio en el celular. Libera espacio antes de continuar.');return false;}
}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function uid(p){var r=(window.crypto&&crypto.randomUUID)?crypto.randomUUID().replace(/-/g,''):(Date.now().toString(36)+Math.random().toString(36).slice(2));return p+r.slice(0,24);}

function ses(){return session;}
function datos(){return cache;}
function bandeja(){return cola;}
function iniciar(s){
  if(st)clearTimeout(st.loop);
  session=s;
  st={tab:'ordenes',q:'',filtro:'',ver:'',iguales:0,fallos:0,lastNet:'',clave:s&&s.mustChange};
  cache={ordenes:[]};cola=[];
  if(!s||!s.token)return;
  const prev=get(LS.datos,null);
  if(prev&&prev.usuario===s.user&&prev.rol===s.role)cache=prev;
  cola=get(L.claveBandeja(s),[]);
}
function guardarDatos(d){
  cache=d;
  set(LS.datos,d);
}
function salir(mensaje){
  const s=ses();
  document.querySelector('.toast').hidden=true;
  localStorage.removeItem(LS.ses);
  localStorage.removeItem(LS.datos);
  iniciar(null);
  cerrarModal();render();
  if(mensaje)toast(mensaje);
  return s;
}
function cls(x){return String(x||'').replace(/[^a-zA-Z _]/g,'').replace(/\s+/g,'_');}
function cuando(iso){var d=new Date(iso);return isNaN(d)?'':d.toLocaleString('es-CO',{timeZone:'America/Bogota',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});}
function num(n){return n==null||n===''?'—':Number(n).toLocaleString('es-CO',{maximumFractionDigits:2});}

function toast(m){
  const t=document.querySelector('.toast');
  t.textContent=m;t.hidden=false;clearTimeout(tt);
  tt=setTimeout(()=>{t.hidden=true;},3600);
}
function icon(name,size=21){
  const d={
    ordenes:'M8 5H5v16h14V5h-3 M9 3h6v4H9z M9 12h6 M9 16h4',
    nueva:'M12 5v14M5 12h14',
    bodega:'M3 21V8l9-5 9 5v13H3z M7 21V11h10v10M7 15h10',
    cerradas:'M3 12a9 9 0 1 0 9-9 9 9 0 0 0-9 9 M8 12l3 3 5-6',
    enviadas:'M3 4l18 8-18 8 3-8-3-8M6 12h15',
    sync:'M20 5v5h-5M4 19v-5h5 M20 10a8 8 0 0 0-14-3 M4 14a8 8 0 0 0 14 3',
    salir:'M10 4H4v16h6M9 12h12M16 7l5 5-5 5',
    lupa:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6',
    ojo:'M2 12q10-16 20 0-10 16-20 0 M15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
    hora:'M3 12a9 9 0 1 0 9-9 9 9 0 0 0-9 9M12 7v5l3 2'
  };
  return '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="'+d[name]+'"/></svg>';
}
const buscarCampo=(placeholder,q='')=>'<div class="search">'+icon('lupa')+'<input id="q" aria-label="'+placeholder+'" type="search" placeholder="'+placeholder+'" autocomplete="off" value="'+esc(q)+'"></div>';
const vacio=(titulo,detalle)=>'<div class="vacio">'+icon('ordenes',29)+'<b>'+esc(titulo)+'</b>'+esc(detalle)+'</div>';
// ---------- servidor ----------
function call(body){
  if(!CONFIG.API_URL)return Promise.reject(new Error('La app aún no está conectada al servidor.'));
  body.app='produccion';
  var ctl=window.AbortController?new AbortController():null,tm=setTimeout(function(){if(ctl)ctl.abort();},45000);
  return fetch(CONFIG.API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(body),signal:ctl?ctl.signal:undefined,redirect:'follow',credentials:'omit',cache:'no-store'})
    .then(function(r){return r.text();},function(){var e=new Error('Sin conexión');e.net=true;throw e;})
    .then(function(t){clearTimeout(tm);var j;try{j=JSON.parse(t);}catch(x){var e=new Error('El servidor no respondió bien.');e.net=true;throw e;}if(!j.ok)throw new Error(j.error||'Error del servidor');return j.data;},function(e){clearTimeout(tm);throw e;});
}

function auth(e,s){
  if(s===ses()){
    if(/SESION_EXPIRADA/.test(e.message))salir('Sesión vencida. Vuelve a ingresar para enviar lo pendiente.');
    else if(/CAMBIO_CONTRASENA/.test(e.message)){
      s.mustChange=true;set(LS.ses,s);st.clave=true;cerrarModal();render();
    }
  }
  throw e;
}
function rpc(fn,args){
  const s=ses();
  return call({a:'rpc',token:s.token,fn,args:args||[]})
    .then(data=>{if(s!==ses())throw new Error('Sesión cerrada');return data;})
    .catch(e=>auth(e,s));
}

// Una bandeja por usuario y rol. Una respuesta de otra sesión nunca cambia esta vista.
function encolar(fn,arg){
  arg.k=uid('K');
  const next=cola.concat({k:arg.k,fn,args:[arg],id:arg.id});
  if(!set(L.claveBandeja(ses()),next))return false;
  cola=next;st.error='';return true;
}
function programar(ms){
  clearTimeout(st.loop);
  if(!document.hidden&&ses()?.token&&!st.clave&&navigator.onLine)st.loop=setTimeout(()=>sync(),ms);
}
function aceptarLote(r,s){
  const res=new Map((r.resultados||[]).map(x=>[x.k,x]));
  const quedan=cola.filter(op=>{
    const x=res.get(op.k);
    if(!x)return true;
    if(x.ok){
      if(op.fn==='plantaCrearOrden')toast('Orden confirmada por el portal.');
      return false;
    }
    if(x.reintentar||/SESION_EXPIRADA|CAMBIO_CONTRASENA/.test(x.error))return true;
    st.error='No se registró el cambio. '+x.error;
    return false;
  });
  if(quedan.length!==cola.length){
    if(set(L.claveBandeja(s),quedan))cola=quedan;
    else st.error='Libera espacio para guardar el estado de los envíos.';
  }
  if(r.corte)auth(new Error(r.corte),s);
  if(r.sinCambios){st.iguales++;return;}
  if(!r.inicio||r.errorRefrescar){
    st.ver='';throw new Error('No se pudieron actualizar las órdenes.');
  }
  const d=r.inicio;
  if(d.usuario!==s.user||d.rol!==s.role){salir('La cuenta cambió. Ingresa de nuevo.');return;}
  st.iguales=0;st.ver=r.v||'';
  const ids=new Set(d.ordenes.map(o=>o.id));
  const pendientes=new Set(cola.filter(x=>x.fn==='plantaCrearOrden').map(x=>x.id));
  d.ordenes=cache.ordenes.filter(o=>pendientes.has(o.id)&&!ids.has(o.id)).concat(d.ordenes);
  guardarDatos(d);st.redibujar=true;
}
async function sync(forzar=false){
  const s=ses();
  if(!s?.token||st.clave)return;
  clearTimeout(st.loop);
  if(!navigator.onLine){estado();return;}
  if(st.sync){if(forzar||cola.length>st.nops)st.otra=true;return;}
  const ops=cola.slice(0,15);
  st.sync=true;st.nops=ops.length;st.vis=forzar||!!ops.length||!st.ver;
  if(st.vis)estado();
  try{
    const r=await call({a:'lote',token:s.token,ops,desde:forzar||ops.length?'':st.ver});
    if(s!==ses())return;
    aceptarLote(r,s);
    if(s!==ses())return;
    st.lastNet='';st.fallos=0;
    if(ops.length&&cola.some(x=>ops.some(o=>o.k===x.k)))st.fallos++;
    if(ops.length===15&&cola.length&&!st.fallos)st.otra=true;
  }catch(e){
    if(s!==ses())return;
    if(/SESION_EXPIRADA|CAMBIO_CONTRASENA/.test(e.message)){
      try{auth(e,s);}catch(_){return;}
    }
    st.lastNet='No se pudo sincronizar. Reintentando…';st.fallos++;
  }finally{
    if(s===ses()){
      st.sync=false;estado();
      if(st.redibujar||st.lastNet)refrescarLista();
      const otra=st.otra;st.otra=false;
      if(otra)sync(true);
      else programar(L.intervalo(st.iguales,st.fallos,st.tab==='nueva'||st.tab==='bodega'));
    }
  }
}
function refrescarLista(){
  if(!ses()?.token||st.clave||!$('modal').hidden)return;
  if(st.tab==='nueva'&&$('esperaEquipo')&&cache.hora){vNueva();return;}
  if(!$('pedidos'))return;
  if(st.tab==='nueva'||st.tab==='bodega')return;
  vLista(true);
}
function estado(){
  const s=ses(),activo=!!s?.token,n=cola.length;
  $('top').hidden=!activo;
  if(!activo)return;
  $('who').textContent=(L.ROLES[s.role]||s.role)+' · '+s.user;
  const b=$('btnSync');b.hidden=!!st.clave;b.disabled=!!(st.sync&&st.vis);
  b.classList.toggle('syncing',b.disabled);
  const msg=!navigator.onLine?'Sin conexión':st.lastNet||st.error||'';
  net.textContent=[msg,n?n+(n===1?' cambio por enviar':' cambios por enviar'):''].filter(Boolean).join(' · ');
  net.hidden=!net.textContent;net.className=st.error?'err':'';
  if($('senial'))$('senial').textContent=!navigator.onLine?'Sin conexión':st.lastNet?'Reconectando':n?'Por enviar':!st.ver?'Sincronizando…':'Al día';
}


function render(keep=false){
  const y=window.scrollY,s=ses();estado();
  if(!s?.token)return vLogin();
  if(st.clave)return vClave();
  const tabs=L.pestanas(s.role);
  if(!tabs.some(t=>t[0]===st.tab))st.tab='ordenes';
  app.innerHTML='<div id="vista"></div>'+(tabs.length>1?'<nav class="tabs" aria-label="Secciones">'+tabs.map(([id,label])=>
    '<button data-tab="'+id+'" '+(st.tab===id?'class="on" aria-current="page"':'')+'><span>'+icon(id)+'</span>'+esc(label)+'</button>').join('')+'</nav>':'');
  app.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>ir(b.dataset.tab));
  if(st.tab==='nueva')vNueva();else if(st.tab==='bodega')vBodega();else vLista();
  window.scrollTo(0,keep?y:0);
}
function ir(tab,codigo){
  if(tab===st.tab)return;
  if(st.tab==='nueva'&&st.sucia&&!confirm('¿Descartar la orden que estás preparando?'))return;
  st.tab=tab;st.codigo=codigo;st.q='';st.filtro='';st.sucia=false;render();
  if($('pedidos'))sync();
}
function vLogin(){
  app.innerHTML=`<div class="login">
    <div class="hero">
      <div class="brand"><div class="marca" aria-hidden="true">D</div> Delta Oil</div>
      <h1>Producción</h1><p>Planta de envasado</p>
      <svg viewBox="0 0 180 144" fill="none" aria-hidden="true">
        <defs>
          <g id="garrafa" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round">
            <path d="M10 11V4h14v7m-16 0h18c0 11 16 10 16 25v34H2V36c0-8 6-16 6-25Z"/>
            <path d="M12 19h10l12 11H10Z"/><path d="M8 40h28v23H8z" stroke="none" fill="currentColor" opacity=".2"/>
            <path d="M22 43s-6 7-6 11a6 6 0 0 0 12 0c0-4-6-11-6-11" fill="currentColor"/>
          </g>
        </defs>
        <g stroke="#fff" opacity=".48" stroke-width="2"><path d="M32 0v11h23v13h14V11h24V0M62 24v9m43-33v11h22v13h14V11h24V0m-31 24v9M0 120h180M0 139h180"/><path d="M6 129h172" stroke-width="7" stroke-dasharray="1 14" stroke-linecap="round"/></g>
        <use href="#garrafa" x="43" y="45" color="#ffed00"/><use href="#garrafa" x="115" y="45" color="#fff"/>
      </svg>
    </div>
    <form id="f"><h2>Iniciar sesión</h2><p class="hint">Usa tu cuenta de la Plataforma Operativa.</p>
      <label for="u">Usuario</label><input id="u" autocomplete="username" autocapitalize="none" spellcheck="false" required>
      <label for="p">Contraseña</label><div class="pw"><input type="password" id="p" autocomplete="current-password" required>
      <button id="ver" aria-label="Mostrar contraseña" type="button">${icon('ojo')}</button></div>
      <div class="err" id="e" role="alert"></div><button id="b" class="btn pri full">Ingresar</button>
    </form></div><div class="foot">Delta Oil · Versión ${esc(CONFIG.VERSION)}<br><button type="button" class="text" id="areaLogin">⇄ Cambiar de área</button></div>`;
  $('areaLogin').onclick=cambiarArea;
  $('ver').onclick=()=>{
    const p=$('p');p.type=p.type==='password'?'text':'password';
    $('ver').setAttribute('aria-label',p.type==='password'?'Mostrar contraseña':'Ocultar contraseña');
  };
  $('f').onsubmit=async ev=>{
    ev.preventDefault();
    const b=$('b');b.disabled=true;b.textContent='Ingresando…';$('e').textContent='';
    try{
      const r=await call({a:'login',usuario:$('u').value.trim(),contrasena:$('p').value});
      if(!r?.token||!L.pestanas(r.role).length)throw new Error('Tu cuenta no tiene acceso a Producción.');
      migrar(r);
      iniciar({user:r.user,token:r.token,role:r.role,mustChange:!!r.mustChange});
      set(LS.ses,ses());render();sync();
    }catch(e){
      b.disabled=false;b.textContent='Ingresar';
      $('e').textContent=e.net?'No se pudo conectar al portal. Intenta de nuevo.':e.message;
    }
  };
}
function vClave(){
  app.innerHTML='<div class="card"><h2>Crea tu contraseña</h2><p class="hint">Primer ingreso o clave restablecida. Mínimo 8 caracteres, con letras y números.</p><form id="f"><label for="a">Contraseña temporal</label><input id="a" type="password" required><label for="n">Nueva contraseña</label><input id="n" type="password" required autocomplete="new-password"><label for="n2">Repite la nueva</label><input id="n2" type="password" required autocomplete="new-password"><button class="btn pri full" id="b" style="margin-top:14px">Guardar</button><div class="err" id="e"></div></form></div>';
  $('f').onsubmit=function(ev){ev.preventDefault();if($('n').value!==$('n2').value){$('e').textContent='No coinciden.';return;}var b=$('b');b.disabled=true;
    var s=ses();call({a:'cambiarClave',token:ses().token,actual:$('a').value,nueva:$('n').value}).then(function(){if(s!==ses())return;st.clave=false;ses().mustChange=false;set(LS.ses,ses());toast('Contraseña guardada.');render();sync();}).catch(function(e){if(s!==ses())return;if(/SESION_EXPIRADA/.test(e.message))return salir('Vuelve a ingresar.');b.disabled=false;$('e').textContent=e.message;});};
}

function tag(txt){
  return '<span class="tag '+cls(txt)+'"><i class="dot"></i>'+esc(txt)+'</span>';
}
function vLista(actualizar=false){
  const s=ses(),d=datos(),lista=L.filtrar(s.role,st.tab,d.ordenes);
  const titulo=L.pestanas(s.role).find(t=>t[0]===st.tab)[1];
  const campo=s.role==='almacenista'?'material':'estado';
  const grupos=campo==='material'?['Pendiente','Por aprobar','Listo']:['Programada','En proceso','Pausada','En calidad','Cerrada','Anulada'];
  const opciones=[''].concat(grupos.filter(g=>lista.some(o=>o[campo]===g)));
  if(!opciones.includes(st.filtro))st.filtro='';
  const ops=new Map((d.operarios||[]).map(a=>[a[0],a[1]]));
  const nombre=c=>ops.has(c)?ops.get(c)+' ('+c+')':c;
  const buscar=L.indice(lista,o=>[o.numero,o.producto,o.codigo,o.lote,o.herramienta,...(o.operarios||[]).map(nombre)].join(' '));
  const porEnviar=new Map(cola.map(op=>[op.id,op.args[0].accion||'crear']));
  if(!actualizar){
    $('vista').innerHTML='<div class="row"><h1>'+esc(titulo)+'</h1><span class="status"><i class="dot"></i><span id="senial"></span></span></div><div class="strip" id="filtros"></div>'+
      buscarCampo('Buscar orden, código o producto',st.q)+'<div id="pedidos"></div><div class="foot" id="fechaLista"></div><div class="foot">Versión '+esc(CONFIG.VERSION)+'</div>';
  }
  const abiertos=new Set(Array.from($('pedidos').querySelectorAll('details[open]'),t=>t.dataset.id));
  function pintar(){
    const match=buscar(st.q);
    const scroll=$('filtros').scrollLeft;
    $('filtros').innerHTML=opciones.map(g=>{
      const n=g?match.filter(o=>o[campo]===g).length:match.length;
      return '<button class="metric '+cls(g)+'" data-estado="'+g+'" aria-pressed="'+(g===st.filtro)+'"><b>'+n+'</b><small>'+(g?'<i class="dot"></i>':'')+(g||'Todas')+'</small></button>';
    }).join('');
    $('filtros').scrollLeft=scroll;
    const visibles=st.filtro?match.filter(o=>o[campo]===st.filtro):match;
    const nada=st.q||st.filtro?vacio('Sin coincidencias','Prueba otro nombre o cambia el filtro.'):
      !d.hora?vacio(st.lastNet||!navigator.onLine?'Sin datos disponibles':'Consultando órdenes…','Usa el botón de actualizar para volver a consultar.'):
      vacio('Sin órdenes en esta vista',L.esJefe(s.role)&&st.tab==='ordenes'?'Pulsa Nueva para programar un envasado.':'Las órdenes aparecerán aquí cuando estén disponibles.');
    $('pedidos').innerHTML=visibles.length?visibles.map(o=>tarjeta(o,s,porEnviar.get(o.id),nombre,abiertos.has(o.id))).join(''):nada;
    $('fechaLista').textContent=d.hora?'Último cambio recibido · '+cuando(d.hora):'';
  }
  $('filtros').onclick=e=>{
    const b=e.target.closest('[data-estado]');if(!b)return;
    st.filtro=b.dataset.estado===st.filtro?'':b.dataset.estado;pintar();
  };
  $('q').oninput=e=>{st.q=e.target.value;pintar();};
  $('pedidos').onclick=e=>{const b=e.target.closest('[data-acc]');if(b)abrirAccion(b.dataset.id,b.dataset.acc);};
  st.redibujar=false;pintar();estado();
}
function tablaEmpaque(o,editable){
  const e=o.empaque||[];
  if(!e.length)return '<p class="hint">Sin fórmula de empaque para este producto.</p>';
  const ent=new Map(((o.alistado||{}).items||[]).map(x=>[x.codigo,x.entregado]));
  return e.map((m,i)=>{
    const falta=m.saldo!=null&&m.saldo<m.requerido;
    return '<div class="material"><b>'+esc(m.descripcion)+'</b><br><small>'+esc(m.codigo)+'</small><div class="row"><span>Requerido <b>'+num(m.requerido)+' '+esc(m.unidad)+'</b></span><span class="'+(falta?'falta':'hint')+'">Saldo B1 '+num(m.saldo)+'</span></div>'+
      (editable?'<div class="row"><label for="mat'+i+'">Entregado</label><input type="number" id="mat'+i+'" min="0" step="1" required inputmode="numeric" data-ent="'+i+'" value="'+Math.ceil(m.requerido)+'"></div>':o.alistado?'<small>Entregado '+num(ent.get(m.codigo))+'</small>':'')+'</div>';
  }).join('');
}
function tarjeta(o,s,pend,nombre,abierta){
  const acc=pend?[]:L.acciones(s.role,s.user,o),alm=s.role==='almacenista';
  const tarea=L.esJefe(s.role)&&acc[0]!=='aceptar_material'?null:acc.shift();
  const boton=(a,p)=>'<button class="btn'+(p?' pri':'')+'" data-id="'+esc(o.id)+'" data-acc="'+a+'">'+esc(L.NOMBRE_ACCION[a])+'</button>';
  const fecha=String(o.fechaProgramada||'').replace(/^(\d{2})(\d{2})-(\d{2})-(\d{2})$/,'$4/$3/$2');
  const tiempo=L.transcurrido(o,Date.now());
  let h='<article class="card op '+cls(o.estado)+'"><div class="row"><span class="ident">'+esc(o.numero||'Nueva')+'</span>'+tag(o.estado)+'</div>';
  h+='<h3>'+esc(o.producto)+'</h3><div class="row"><small>'+esc(o.codigo)+'</small>'+
    (tiempo&&['En proceso','Pausada'].includes(o.estado)?'<b class="reloj">'+icon('hora',15)+' '+(o.estado==='Pausada'?'Pausa':'Neto')+' <span data-reloj="'+esc(o.id)+'">'+tiempo+'</span></b>':'')+'</div>';
  h+='<div class="kv"><div><small>Meta</small>'+num(o.plan)+' und</div><div><small>Fecha</small>'+esc(fecha||'—')+'</div><div>'+
    (alm?'<small>Materiales</small>'+(o.empaque||[]).length:'<small>Máquina</small>'+esc(o.herramienta||'—'))+'</div></div>';
  if(!alm&&o.operarios?.length)h+='<div class="meta">'+esc(o.operarios.map(nombre).join(', '))+'</div>';
  if(o.hechas!=null)h+='<div><b>'+num(o.hechas)+'</b> envasadas'+(o.incompleta?' · Incompleta':'')+(o.aprobadas!=null?' · <b>'+num(o.aprobadas)+'</b> aprobadas · '+num(o.rechazadas)+' rechazadas':'')+'</div>';
  if(o.pausa)h+='<p class="alert">En pausa desde '+esc(cuando(o.pausa.inicio))+' · '+esc(o.pausa.motivo)+'</p>';
  (o.agenda||[]).filter(p=>Date.parse(p.inicio)>Date.now()-p.minutos*60000).forEach(p=>{h+='<p class="alert">Pausa programada · '+esc(cuando(p.inicio))+' · '+num(p.minutos)+' min · '+esc(p.motivo)+'</p>';});
  if(o.devolucion&&o.material==='Pendiente')h+='<p class="alert">Devuelta por '+esc(o.devolucion.por)+' · '+esc(o.devolucion.motivo)+'</p>';
  if(o.notaCierre)h+='<div class="meta">Cierre · '+esc(o.notaCierre)+'</div>';
  if(o.motivoRechazo)h+='<div class="meta">Rechazo · '+esc(o.motivoRechazo)+'</div>';
  if(alm)h+=tablaEmpaque(o,false);
  h+='<div class="bottom"><small>Empaque</small>'+tag(o.material)+'</div>';
  if(pend)h+='<p class="alert">'+esc(L.NOMBRE_ACCION[pend]||'Nueva orden')+' · Por enviar</p>';
  if(tarea)h+='<div class="acciones">'+boton(tarea,true)+(tarea==='pausar'||tarea==='reanudar'?boton(acc.shift(),false):'')+'</div>';
  if(!alm){
    const pz=o.pesos||{};
    h+='<details data-id="'+esc(o.id)+'" '+(abierta?'open':'')+'><summary>'+(acc.length?'Gestionar orden y ver detalles':'Ver detalles')+'</summary>';
    if(acc.length)h+='<div class="acciones">'+acc.map(a=>boton(a,false)).join('')+'</div>';
    h+='<div class="meta">Prioridad '+esc(o.prioridad||'—')+' · Lote '+esc(o.lote||'—')+'</div>';
    if(o.asignados?.length)h+='<div class="meta">Envasado · '+esc(o.asignados.join(', '))+'</div>';
    if(o.nota)h+='<div class="meta">'+esc(o.nota)+'</div>';
    if(pz.min!=null||pz.optimo!=null||pz.max!=null)h+='<div class="meta">Peso mín. '+num(pz.min)+' · óptimo '+num(pz.optimo)+' · máx. '+num(pz.max)+'</div>';
    h+='<h3>Material de empaque</h3>'+tablaEmpaque(o,false)+'</details>';
  }
  return h+'</article>';
}

function motivos(){return (datos().motivos&&datos().motivos.length)?datos().motivos:L.MOTIVOS_PAUSA;}

function checksOperarios(marcados){var ops=datos().operarios||[];if(!ops.length)return '<p class="hint">No llegó la lista OPERARIOS.</p>';
  return '<input type="search" class="filtroOps" placeholder="Buscar operario" style="margin-bottom:6px"><div class="lista" style="max-height:30vh">'+ops.map(function(r){return '<label class="check" style="padding:6px 10px" data-n="'+esc((r[1]+' '+r[0]).toLowerCase())+'"><input type="checkbox" name="op" value="'+esc(r[0])+'"'+((marcados||[]).indexOf(r[0])>=0?' checked':'')+'>'+esc(r[1])+' <small class="hint">'+esc(r[0])+'</small></label>';}).join('')+'</div>';}
function activarFiltroOps(raiz){[].forEach.call(raiz.querySelectorAll('.filtroOps'),function(inp){inp.oninput=function(){var q=inp.value.toLowerCase().trim();[].forEach.call(inp.nextElementSibling.querySelectorAll('[data-n]'),function(l){l.hidden=q&&l.getAttribute('data-n').indexOf(q)<0;});};});}
function marcados(raiz,nombre){return [].map.call(raiz.querySelectorAll('input[name="'+nombre+'"]:checked'),function(x){return x.value;});}
function cerrarModal(){$('modal').hidden=true;$('mbox').innerHTML='';if(st.redibujar)refrescarLista();}
function abrirAccion(id,acc){
  var o=(datos().ordenes||[]).filter(function(x){return x.id===id;})[0];if(!o)return;
  var c='',env=(datos().envasadores||[]);
  var selMot='<label for="mot">Motivo</label><select id="mot">'+motivos().map(function(m){return '<option>'+esc(m)+'</option>';}).join('')+'</select><label for="det">Detalle (opcional)</label><input id="det" maxlength="150">';
  if(acc==='iniciar')c=(o.material!=='Listo'?'<p class="hint">El empaque aún no está aprobado. Puedes iniciar igual.</p>':'')+'<label>Operarios que trabajan</label>'+checksOperarios(o.operarios);
  if(acc==='pausar')c=selMot;
  if(acc==='programar_pausa')c='<label for="ini">Inicio (hora de Bogotá)</label><input id="ini" type="datetime-local" required><label for="min">Minutos</label><input id="min" type="number" min="1" step="1" required>'+selMot;
  if(acc==='devolver_material'||acc==='anular')c='<label for="mot">Motivo</label><input id="mot" maxlength="150" required>';
  if(acc==='reasignar')c='<label>Operarios</label>'+checksOperarios(o.operarios)+'<label>Celular de envasado (opcional)</label>'+env.map(function(u){return '<label class="check"><input type="checkbox" name="env" value="'+esc(u)+'"'+((o.asignados||[]).indexOf(u)>=0?' checked':'')+'>'+esc(u)+'</label>';}).join('');
  if(acc==='cerrar')c='<label for="hechas">Cantidad real envasada (meta '+num(o.plan)+')</label><input id="hechas" type="number" min="0" step="1" inputmode="numeric" required><label for="lote">Lote / fecha FP</label><input id="lote" maxlength="80" value="'+esc(o.lote||'')+'"><label for="nota">Nota (obligatoria si queda incompleta)</label><textarea id="nota" maxlength="300"></textarea>';
  if(acc==='dictamen')c='<p>Envasadas: <b>'+num(o.hechas)+'</b> de '+num(o.plan)+(o.notaCierre?'<br><span class="hint">'+esc(o.notaCierre)+'</span>':'')+'</p><label for="apr">Unidades aprobadas</label><input id="apr" type="number" min="0" max="'+o.hechas+'" step="1" inputmode="numeric" required value="'+o.hechas+'"><p id="rech" class="hint">Rechazadas: 0</p><label for="mot">Motivo del rechazo</label><input id="mot" maxlength="300">';
  if(acc==='enviar_aprobacion')c='<p class="hint">Confirma lo que entregas para cada material.</p>'+tablaEmpaque(o,true)+'<label for="nota">Nota (opcional)</label><input id="nota" maxlength="300">';
  if(acc==='aceptar_material'&&o.alistado)c='<p class="hint">Alistado por '+esc(o.alistado.por)+' · '+esc(cuando(o.alistado.en))+(o.alistado.nota?'<br>'+esc(o.alistado.nota):'')+'</p>'+tablaEmpaque(o,false);
  $('mbox').innerHTML='<h2 id="mt">'+esc(L.NOMBRE_ACCION[acc])+'</h2><p class="hint">'+esc(o.numero)+' · '+esc(o.producto)+'</p><form id="fa">'+c+'<div class="err" id="ea"></div><div class="acciones"><button class="btn pri">Confirmar</button><button type="button" class="btn" id="cx">Cancelar</button></div></form>';
  $('modal').hidden=false;$('mbox').scrollTop=0;$('cx').onclick=cerrarModal;activarFiltroOps($('fa'));
  if($('apr'))$('apr').oninput=function(){$('rech').textContent='Rechazadas: '+Math.max(0,(o.hechas||0)-Number($('apr').value||0));};
  $('fa').onsubmit=function(ev){ev.preventDefault();var p={id:o.id,accion:acc},v=function(k){return $(k)?$(k).value.trim():'';};
    try{
      if(acc==='pausar')p.motivo=v('mot')+(v('det')?' · '+v('det'):'');
      if(acc==='programar_pausa'){p.inicio=Date.parse(v('ini')+'-05:00');p.minutos=Number(v('min'));p.motivo=v('mot')+(v('det')?' · '+v('det'):'');if(!(p.inicio>Date.now()))throw new Error('La pausa debe ser a futuro.');}
      if(acc==='iniciar'){p.operarios=marcados($('fa'),'op');if(!p.operarios.length)throw new Error('Marca al menos un operario.');}
      if(acc==='devolver_material'||acc==='anular')p.motivo=v('mot');
      if(acc==='reasignar'){p.operarios=marcados($('fa'),'op');p.asignados=marcados($('fa'),'env');if(!p.operarios.length&&!p.asignados.length)throw new Error('Elige operarios o un celular de envasado.');}
      if(acc==='cerrar'){p.hechas=Number(v('hechas'));p.nota=v('nota');p.lote=v('lote');if(p.hechas<o.plan&&!p.nota)throw new Error('Escribe por qué queda incompleta.');}
      if(acc==='dictamen'){p.aprobadas=Number(v('apr'));p.motivo=v('mot');if(p.aprobadas>o.hechas)throw new Error('No puede superar lo envasado.');if(p.aprobadas<o.hechas&&!p.motivo)throw new Error('Escribe el motivo del rechazo.');}
      if(acc==='enviar_aprobacion'){p.nota=v('nota');p.items=(o.empaque||[]).map(function(m,i){var x=$('fa').querySelector('[data-ent="'+i+'"]');return {codigo:m.codigo,entregado:Math.max(0,Math.floor(Number(x&&x.value)||0))};});}
    }catch(e){$('ea').textContent=e.message;return;}
    const actual=datos().ordenes.find(x=>x.id===o.id);
    if(!actual||actual.actualizadoEn!==o.actualizadoEn||!L.acciones(ses().role,ses().user,actual).includes(acc)){
      cerrarModal();render(true);toast('La orden cambió. Revisa los datos antes de confirmar.');return;
    }
    if(!encolar('plantaAccion',p))return;
    cerrarModal();render(true);sync(true);};
}


// Se reutilizan solo solicitudes de la misma sesión. El inventario conserva la fecha del corte.
function recurso(key,fn,ttl,forzar=false){
  const actual=st;
  if(actual[key+'EnCurso'])return actual[key+'EnCurso'];
  if(!forzar&&actual[key]&&Date.now()-actual[key+'T']<ttl)return Promise.resolve(actual[key]);
  const pending=rpc(fn,[]).then(data=>{
    if(actual!==st)throw new Error('Sesión cerrada');
    actual[key]=data;actual[key+'T']=Date.now();
    return data;
  }).finally(()=>{actual[key+'EnCurso']=null;});
  actual[key+'EnCurso']=pending;
  return pending;
}
function catalogo(){return recurso('cat','plantaCatalogo',300000);}
function vBodega(){
  $('vista').innerHTML='<div class="row"><h1>Bodega 21</h1><span class="tag" id="cantidad"></span></div>'+
    '<p id="corte" class="hint" role="status">Consultando existencias…</p>'+buscarCampo('Nombre o código del producto',st.q)+
    '<div class="row"><label class="filter"><input id="positivo" type="checkbox"> Con existencias</label><small id="coincidencias"></small></div>'+
    '<div id="res"></div><button class="text full" hidden id="mas">Ver más productos</button>';
  const raiz=$('res'),buscar=$('q'),mas=$('mas');
  let limite=25,indice;
  function pintar(){
    if(!raiz.isConnected||!st.inv)return;
    if(!indice)indice=L.indice(st.inv.filas);
    const filas=indice(st.q).filter(r=>!$('positivo').checked||L.saldo(r[2])>0);
    $('cantidad').textContent=st.inv.filas.length+(st.inv.filas.length===1?' referencia':' referencias');
    $('coincidencias').textContent=filas.length+(filas.length===1?' resultado':' resultados');
    raiz.className=filas.length?'list':'';
    raiz.innerHTML=filas.length?filas.slice(0,limite).map(r=>{
      const saldo=L.saldo(r[2]);
      return '<div class="item row"><div>'+esc(r[1])+'<small>'+esc(r[0])+'</small></div>'+
        '<div class="stock'+(saldo>0?'':' zero')+'">'+(saldo===null?esc(r[2]||'—'):num(saldo))+'<small>'+esc(r[3])+'</small></div>'+
        '<button class="text" aria-label="Crear orden de '+esc(r[1])+'" data-crear="'+esc(r[0])+'">'+icon('nueva')+'</button></div>';
    }).join(''):vacio('Sin resultados','Busca por código o cambia el filtro de existencias.');
    mas.hidden=filas.length<=limite;
  }
  function fecha(){return 'Corte SIIGO · '+(cuando(st.inv.fecha)||st.inv.fecha||'Fecha sin informar');}
  function cargar(forzar=false){
    if(st.inv){$('corte').textContent=fecha();pintar();}
    const pendiente=forzar||!st.inv||Date.now()-st.invT>=60000;
    if(pendiente&&st.inv)$('corte').textContent+=' · Actualizando…';
    recurso('inv','plantaInventario',60000,forzar).then(()=>{
      if(!raiz.isConnected)return;
      indice=null;$('corte').textContent=fecha();pintar();
    }).catch(e=>{
      if(!raiz.isConnected)return;
      $('corte').textContent=st.inv?fecha()+' · No se pudo actualizar.':e.net?'Sin conexión. Pulsa actualizar para reintentar.':e.message;
    });
  }
  st.recargar=cargar;
  buscar.oninput=()=>{st.q=buscar.value;limite=25;pintar();};
  $('positivo').onchange=()=>{limite=25;pintar();};
  mas.onclick=()=>{limite+=25;pintar();};
  raiz.onclick=async e=>{
    const b=e.target.closest('[data-crear]');if(!b||b.disabled)return;
    b.disabled=true;b.textContent='…';
    try{
      const c=await catalogo();
      if(!b.isConnected)return;
      if(!c.productos.some(p=>p[0]===b.dataset.crear))return toast('Esta referencia no tiene fórmula disponible para envasar.');
      ir('nueva',b.dataset.crear);
    }catch(err){if(b.isConnected)toast('No se pudo consultar el catálogo. Vuelve a intentarlo.');}
    finally{b.disabled=false;b.innerHTML=icon('nueva');}
  };
  cargar();
}
function vNueva(){
  if(!datos().hora){
    $('vista').innerHTML='<div id="esperaEquipo">'+vacio('Esperando datos del equipo','Se necesita la primera sincronización para asignar operarios. Usa Actualizar para reintentar.')+'</div>';
    if(!st.sync)sync(true);
    return;
  }
  const env=datos().envasadores||[],hoy=new Date(Date.now()-5*3600000).toISOString().slice(0,10);
  const paso=(n,t)=>'<h2 class="step"><span>'+n+'</span>'+t+'</h2>';
  $('vista').innerHTML=`<h1>Nueva orden</h1><p class="hint">Programa un envasado y asigna el equipo.</p>
    <form id="fn">
      <section class="card">${paso(1,'Producto y cantidad')}
        <div id="selector">${buscarCampo('Buscar en el catálogo')}<div id="lp"></div></div><div id="sel"></div>
        <div class="grid">
          <div><label for="plan">Unidades</label><input id="plan" type="number" min="1" step="1" inputmode="numeric" placeholder="Cantidad" required></div>
          <div><label for="fecha">Fecha programada</label><input id="fecha" type="date" required value="${hoy}"></div>
        </div>
        <div id="emp" aria-live="polite"></div>
      </section>
      <section class="card">${paso(2,'Programación')}
        <div class="grid">
          <div><label for="herr">Herramienta</label><select id="herr"><option value="">Sin definir</option>${(datos().herramientas||[]).map(x=>'<option>'+esc(x)+'</option>').join('')}</select></div>
          <div><label for="prio">Prioridad</label><input id="prio" type="number" min="1" step="1" inputmode="numeric" value="1"></div>
        </div>
        <label for="lote">Lote / fecha FP</label><input id="lote" maxlength="80" placeholder="Opcional">
        <details><summary>Pesos de referencia y observaciones</summary>
          <div class="trio">
            <input id="pmin" type="number" min="0" step="any" aria-label="Peso mínimo" placeholder="Mín.">
            <input id="popt" type="number" min="0" step="any" aria-label="Peso óptimo" placeholder="Óptimo">
            <input id="pmax" type="number" min="0" step="any" aria-label="Peso máximo" placeholder="Máx.">
          </div><label for="nota">Observaciones</label><textarea id="nota" maxlength="300"></textarea>
        </details>
      </section>
      <section class="card">${paso(3,'Equipo de envasado')}
        <label>Operarios</label>${checksOperarios([])}
        <label>Celular de envasado</label><p class="hint">Si no seleccionas un celular, todos los envasadores podrán ver la orden.</p>
        ${env.length?'<div class="lista">'+env.map(u=>'<label class="check"><input type="checkbox" name="env" value="'+esc(u)+'">'+esc(u)+'</label>').join('')+'</div>':'<p class="hint">No hay usuarios de envasado activos.</p>'}
      </section>
      <div class="err" id="en" role="alert"></div><button class="btn pri full" id="crear">Crear orden</button>
    </form>`;
  const form=$('fn'),input=$('q'),emp=$('emp');
  let elegido,indice,te,revision=0;
  function empaque(){
    const turno=++revision;
    clearTimeout(te);emp.textContent='';
    const plan=Number($('plan').value);
    if(!elegido||!Number.isInteger(plan)||plan<1)return;
    const codigo=elegido[0];
    emp.innerHTML='<small>Calculando empaque…</small>';
    te=setTimeout(async()=>{
      if(!form.isConnected||revision!==turno)return;
      try{
        const e=await rpc('plantaEmpaqueProducto',[{codigo,plan}]);
        if(form.isConnected&&turno===revision)emp.innerHTML='<details><summary>Empaque para almacén · '+e.length+' materiales</summary>'+tablaEmpaque({empaque:e},false)+'</details>';
      }catch(err){if(form.isConnected&&turno===revision)emp.textContent='Vista previa de empaque no disponible.';}
    },380);
  }
  function existencia(r){
    const fila=st.inv?.filas.find(x=>x[0]===r[0]);
    return fila?' · Saldo B21 '+esc(fila[2])+' '+esc(fila[3]):r[2]!==''&&r[2]!=null?' · Saldo de catálogo '+esc(r[2]):'';
  }
  function elegir(r){
    elegido=r;st.sucia=true;
    $('selector').hidden=true;
    $('sel').innerHTML='<div class="elegido"><b>'+esc(r[1])+'</b><small>'+esc(r[0])+existencia(r)+'</small><button type="button" class="text" id="camb">Cambiar producto</button></div>';
    $('camb').onclick=()=>{
      elegido=null;empaque();$('sel').textContent='';$('selector').hidden=false;input.value='';lista();input.focus();
    };
    empaque();
  }
  function lista(){
    if(!indice)return;
    const filas=indice(input.value,40);
    $('lp').innerHTML=input.value.trim()?'<div class="lista">'+(filas.length?filas.map((r,i)=>
      '<button type="button" data-i="'+i+'">'+esc(r[1])+'<small>'+esc(r[0])+existencia(r)+'</small></button>').join(''):'<div class="item">Sin coincidencias</div>')+'</div>':'';
    $('lp').onclick=e=>{const b=e.target.closest('[data-i]');if(b)elegir(filas[+b.dataset.i]);};
  }
  function cargar(){
    $('lp').innerHTML='<small>Consultando productos…</small>';
    catalogo().then(c=>{
      if(!form.isConnected)return;
      indice=L.indice(c.productos);lista();
      const r=c.productos.find(p=>p[0]===st.codigo);
      if(r)elegir(r);
    }).catch(()=>{
      if(!form.isConnected)return;
      $('lp').innerHTML='<button type="button" class="text" id="reintentar">Reintentar carga del catálogo</button>';
      $('reintentar').onclick=cargar;
    });
  }
  form.oninput=()=>{st.sucia=true;};
  input.oninput=lista;$('plan').oninput=empaque;activarFiltroOps(form);cargar();
  form.onsubmit=ev=>{
    ev.preventDefault();
    const asignados=marcados(form,'env'),operarios=marcados(form,'op');
    if(!elegido){$('en').textContent='Elige un producto del catálogo.';input.focus();return;}
    if(!asignados.length&&!operarios.length){$('en').textContent='Elige operarios o un celular de envasado.';return;}
    const pn=id=>$(id).value===''?null:Number($(id).value);
    const p={id:uid('O'),codigo:elegido[0],producto:elegido[1],plan:pn('plan'),
      fechaProgramada:$('fecha').value,asignados,operarios,herramienta:$('herr').value,
      prioridad:pn('prio'),lote:$('lote').value.trim(),pesos:{min:pn('pmin'),optimo:pn('popt'),max:pn('pmax')},nota:$('nota').value.trim()};
    if(!encolar('plantaCrearOrden',p))return;
    const nueva={...p,numero:'Nueva',estado:'Programada',material:'Pendiente',creadoEn:new Date().toISOString(),empaque:[]};
    guardarDatos({...datos(),usuario:ses().user,rol:ses().role,ordenes:[nueva,...datos().ordenes]});
    st.sucia=false;ir('ordenes');
  };
}


// Migración 0.5.0. La cola antigua solo se asocia con quien la dejó en el equipo.
function migrar(s){
  const viejo=get('pr_out',[]),prev=get(LS.ses,null),d=get(LS.datos,{});
  if(!viejo.length||!prev?.user)return;
  const rol=prev.role||(prev.user===d.usuario&&d.rol)||(s&&prev.user===s.user&&s.role);
  if(!rol)return;
  const clave=L.claveBandeja({user:prev.user,role:rol}),antes=get(clave,[]);
  const ids=new Set(antes.map(o=>o.k));
  if(set(clave,antes.concat(viejo.filter(o=>!ids.has(o.k)))))localStorage.removeItem('pr_out');
}
$('btnSync').innerHTML=icon('sync');
$('btnSalir').innerHTML=icon('salir');
$('btnSync').onclick=()=>{
  if(st.tab==='bodega')st.recargar(true);
  sync(true);
};
$('btnSalir').onclick=()=>{
  if(st.sucia&&!confirm('¿Salir y descartar el formulario sin guardar?'))return;
  if(cola.length&&!confirm('Quedan '+cola.length+' cambios por enviar. Se enviarán al volver con esta cuenta. ¿Salir?'))return;
  const s=salir();
  if(s?.token)call({a:'logout',token:s.token}).catch(()=>{});
};
$('modal').onclick=e=>{if(e.target===$('modal'))cerrarModal();};
window.addEventListener('online',()=>sync(true));
window.addEventListener('offline',()=>{clearTimeout(st.loop);estado();});
document.addEventListener('visibilitychange',()=>{
  clearTimeout(st.loop);
  if(!document.hidden){
    if(st.tab==='bodega')st.recargar();
    sync();relojes();
  }
});
function relojes(){
  if(document.hidden||!ses()?.token||!$('pedidos'))return;
  const ordenes=new Map(datos().ordenes.map(o=>[o.id,o]));
  document.querySelectorAll('[data-reloj]').forEach(t=>{
    const o=ordenes.get(t.dataset.reloj);
    if(o)t.textContent=L.transcurrido(o,Date.now());
  });
}
setInterval(relojes,15000);
// Puente con Delta Oil Operativa (operativa.js de la raíz): área, botón atrás y actualizador único.
function cambiarArea(){if(window.parent!==window&&window.parent.Operativa)window.parent.Operativa.mostrar('selector');}
function enviarPendientes(){
  return new Promise(res=>{
    sync(true);let n=0;
    const t=setInterval(()=>{if(!cola.length||!navigator.onLine||++n>16){clearInterval(t);res();}},500);
  });
}
window.Modulo={
  estado:()=>{
    const a=document.activeElement;
    return {formulario:!!(st.sucia||st.tab==='nueva'||(a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))),modal:!$('modal').hidden,enviando:!!st.sync};
  },
  enviar:enviarPendientes,
  // true si el botón atrás de Android se resolvió dentro de Producción.
  atras:()=>{
    if(!$('modal').hidden){cerrarModal();return true;}
    if(ses()?.token&&!st.clave&&st.tab!=='ordenes'){ir('ordenes');return true;}
    return false;
  }
};
$('btnArea').onclick=cambiarArea;

const previa=get(LS.ses,null);
migrar(previa);iniciar(previa?.token?previa:null);
render();sync();
})();
