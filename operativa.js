/* Delta Oil Operativa · ingreso único.
   La cuenta decide el área. Conductores vive en este documento (necesita el puente nativo para GPS y
   avisos) y Producción en un iframe propio (produccion/index.html): cada módulo tiene sus globales,
   estilos y claves de localStorage (dp_* y pr_*) y valida contra su propia API.
   La contraseña solo pasa del formulario al módulo que la valida: nunca se guarda. */
(function(){
'use strict';
var C=window.Capacitor,nativo=!!(C&&C.isNativePlatform&&C.isNativePlatform());
var area='ingreso',conductores=null,marco=null,produccion=null,ultAtras=0,tt=null,entrando=false,cerrando=false,cierre=Promise.resolve();
// Roles con pantallas en Producción (produccion/logica.js). Cualquier otro va a Despachos.
var ROLES_PRODUCCION={jefe_produccion:1,supervisor:1,almacenista:1,envasado:1,calidad:1,admin:1,control:1};
function $(id){return document.getElementById(id);}
function get(k){try{return JSON.parse(localStorage.getItem(k)||'null');}catch(e){return null;}}
function largo(k){var v=get(k);return Array.isArray(v)?v.length:0;}
function pendientesConductores(){return largo('dp_outbox');}
function pendientesProduccion(){
  var n=largo('pr_out');
  for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf('pr_out:')===0)n+=largo(k);}
  return n;
}
// Con sesión o pendientes de conductor, su módulo sigue activo aunque se esté viendo otra área
// (envío de la bandeja, avisos push y horario de GPS igual que antes).
function conductorActivo(){var s=get('dp_session');return !!(s&&s.token)||pendientesConductores()>0;}
// Con sesión abierta se entra directo a su área; sin sesión, al ingreso.
function areaInicial(){
  var c=!!(get('dp_session')||{}).token,p=!!(get('pr_ses')||{}).token,a=null;
  try{a=localStorage.getItem('op_area');}catch(e){}
  if(c&&p)return a==='produccion'?'produccion':'conductores';
  return c?'conductores':p?'produccion':'ingreso';
}
function script(src){
  return new Promise(function(res,rej){
    var s=document.createElement('script');s.src=src;s.async=false;
    s.onload=function(){res();};s.onerror=function(){s.remove();rej(new Error('No se pudo cargar '+src));};
    document.body.appendChild(s);
  });
}
function cargarConductores(){
  if(!conductores)conductores=(window.GPS?Promise.resolve():script('gps.js')).then(function(){return script('app.js');})
    .catch(function(e){conductores=null;aviso(e.message);});
  return conductores;
}
function cargarProduccion(){
  if(!produccion)produccion=new Promise(function(res,rej){
    marco=document.createElement('iframe');marco.title='Producción';
    marco.onload=function(){if(modulo())return res();marco.remove();marco=null;produccion=null;rej(new Error('No se pudo cargar Producción.'));};
    marco.src='produccion/index.html';$('areaProduccion').appendChild(marco);
  });
  return produccion;
}
function aviso(m){
  var t=$('opAviso');if(!t)return;t.textContent=m;t.hidden=false;clearTimeout(tt);tt=setTimeout(function(){t.hidden=true;},3200);
}
function pintarIngreso(){
  var c=pendientesConductores()+largo('dp_gps_cola'),p=pendientesProduccion(),u=(get('dp_session')||{}).user,t=[];
  if(c)t.push('Hay '+c+' registro(s) de Despachos sin enviar'+(u?' de '+u:'')+'. Se envían cuando ingrese ese usuario.');
  if(p)t.push('Hay '+p+' cambio(s) de Producción por enviar. Se envían cuando ingrese quien los hizo.');
  $('opPend').hidden=!t.length;$('opPend').textContent=t.join(' ');
  if(u&&!$('opU').value)$('opU').value=u;
}
function esAdmin(rol){return /^admin/i.test(rol||'');}
function abierta(a){return !!(get(a==='produccion'?'pr_ses':'dp_session')||{}).token;}
// Solo una cuenta administradora llega a tener abiertas las dos áreas.
function doble(){
  var c=get('dp_session')||{},p=get('pr_ses')||{};
  return !!(c.token&&p.token&&String(c.user).toLowerCase()===String(p.user).toLowerCase()&&(esAdmin(c.role)||esAdmin(p.role)));
}
function pintarCambio(){
  var d=doble(),m=modulo();$('btnArea').hidden=!d;if(m&&m.ponerArea)m.ponerArea(d);
}
// Salida o vencimiento en un área: se cierra también la otra.
function cerrarSesion(origen){
  var otra=origen==='conductores'?'produccion':'conductores';
  if(cerrando||!abierta(otra))return;
  cerrando=true;
  function fin(){cerrando=false;pintarCambio();}
  cierre=(otra==='produccion'?cargarProduccion().then(function(){modulo().cerrar();}):cargarConductores().then(function(){window.Conductores.cerrar();})).then(fin,fin);
}
function mostrar(a){
  if(a!=='conductores'&&a!=='produccion')a='ingreso';
  if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
  area=a;
  document.documentElement.setAttribute('data-area',a);
  $('ingreso').hidden=a!=='ingreso';
  $('areaProduccion').hidden=a!=='produccion';
  if(a!=='ingreso')try{localStorage.setItem('op_area',a);}catch(e){}
  if(a==='produccion')cargarProduccion().then(pintarCambio).catch(function(e){aviso(e.message);});
  if(a==='conductores')cargarConductores();
  if(a==='ingreso')pintarIngreso();
  pintarCambio();
}
// Un módulo avisa que se quedó sin sesión (salida o vencimiento).
function sinSesion(a){if(area===a)mostrar('ingreso');}
function validar(a,usuario,clave,admin){
  if(a==='produccion')return cargarProduccion().then(function(){return modulo().ingresar(usuario,clave);});
  return cargarConductores().then(function(){
    if(!window.Conductores)throw new Error('No se pudo cargar Despachos.');
    return window.Conductores.ingresar(usuario,clave,function(r){return admin||esAdmin(r.role)||!ROLES_PRODUCCION[r.role];},admin);
  });
}
// Primero la API donde esa cuenta ya entró en este celular (si no, Despachos). La otra se consulta
// si la primera respondió que la cuenta no es suya, o si es administradora y le corresponden las dos.
// Sin conexión no se prueba nada más.
function entrar(usuario,clave){
  var k=usuario.toLowerCase(),cuentas=get('op_cuentas')||{};
  var orden=cuentas[k]==='produccion'?['produccion','conductores']:['conductores','produccion'];
  function listo(a){cuentas[k]=a;try{localStorage.setItem('op_cuentas',JSON.stringify(cuentas));}catch(e){}return a;}
  function abrir(a,rol){
    listo(a);
    if(!esAdmin(rol))return a;
    var otra=a==='conductores'?'produccion':'conductores',ultima=null;
    try{ultima=localStorage.getItem('op_area');}catch(e){}
    return validar(otra,usuario,clave,true).then(function(){return ultima===otra?otra:a;},function(e){
      aviso('No se pudo abrir '+(otra==='produccion'?'Producción':'Despachos')+': '+e.message);return a;
    });
  }
  return cierre.then(function(){return validar(orden[0],usuario,clave);}).then(function(rol){return abrir(orden[0],rol);},function(primero){
    if(primero.net||primero.bloqueo)throw primero;
    return validar(orden[1],usuario,clave).then(function(rol){return abrir(orden[1],rol);},function(segundo){
      throw segundo.net||segundo.bloqueo||primero.otraArea?segundo:primero;
    });
  });
}
function alIngresar(ev){
  ev.preventDefault();if(entrando)return;
  var usuario=$('opU').value.trim(),clave=$('opP').value;if(!usuario||!clave)return;
  entrando=true;$('opB').disabled=true;$('opB').textContent='Ingresando…';$('opE').textContent='';
  function fin(){entrando=false;$('opB').disabled=false;$('opB').textContent='Ingresar';}
  entrar(usuario,clave).then(function(a){fin();$('opP').value='';$('opU').value='';mostrar(a);},function(e){
    fin();$('opE').textContent=e.net?'No se pudo conectar. Revisa la señal e intenta de nuevo.':e.message;
  });
}
function modulo(){try{return marco&&marco.contentWindow&&marco.contentWindow.Modulo||null;}catch(e){return null;}}
function salir(){
  if(Date.now()-ultAtras<2000){C.nativePromise('App','exitApp',{}).catch(function(){});return;}
  ultAtras=Date.now();aviso('Toca atrás otra vez para salir');
}
// Botón atrás de Android: lo resuelve el área visible.
function atras(){
  var b=$('bloqueo');if(b&&!b.hidden)return salir();
  if(area==='conductores'&&window.atrasConductores)return window.atrasConductores();
  if(area==='produccion'){var m=modulo();if(m&&m.atras())return;}
  salir();
}
// ---------- actualizador único (canal de Despachos) ----------
function estado(){
  var c=window.Conductores,p=modulo(),ec=c?c.estado():{},ep=p?p.estado():{};
  return {formulario:!!(ec.formulario||ep.formulario),modal:!!(ec.modal||ep.modal),
    enviando:!!(entrando||ec.enviando||ep.enviando),pendientes:pendientesConductores()+pendientesProduccion(),
    // Instalar sola en segundo plano cortaría un recorrido en curso.
    rastreo:!!(window.GPS&&window.GPS.activo&&window.GPS.activo())};
}
function enviar(){
  var c=window.Conductores,p=modulo();
  return Promise.all([c?c.enviar():null,p?p.enviar():null]);
}
function barra(html){
  var b=$('bloqueo');
  if(!html){if(b)b.hidden=true;return;}
  if(!b){b=document.createElement('div');b.id='bloqueo';b.className='modal bloqueo';document.body.appendChild(b);}
  b.innerHTML='<div class="mbox upd"><h3>Actualiza la app para continuar</h3>'+html+'<p class="hint">Lo que tengas pendiente queda guardado en el celular y no se pierde.</p></div>';
  b.hidden=false;
}
window.Operativa={mostrar:mostrar,cerrarSesion:cerrarSesion,sinSesion:sinSesion,aviso:aviso,atras:atras,area:function(){return area;},estado:estado};
if(window.Actualizador&&window.CONFIG)window.Actualizador.crear({
  version:window.CONFIG.VERSION,versionJson:window.CONFIG.UPDATE_URL,
  estado:estado,enviar:enviar,barra:barra,toast:aviso
});
$('opF').addEventListener('submit',alIngresar);
$('btnArea').addEventListener('click',function(){mostrar('produccion');});
$('opVer').addEventListener('click',function(){var p=$('opP'),ver=p.type==='password';p.type=ver?'text':'password';$('opVer').textContent=ver?'Ocultar':'Ver';});
$('opVersion').textContent=window.CONFIG&&window.CONFIG.VERSION||'';
if(nativo&&C.isPluginAvailable&&C.isPluginAvailable('App')){try{C.nativeCallback('App','addListener',{eventName:'backButton'},atras);}catch(e){}}
if(!nativo&&'serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(function(){});
var inicial=areaInicial();
if(conductorActivo())cargarConductores();
mostrar(inicial);
})();
