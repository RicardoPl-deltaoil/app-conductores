/* Delta Oil Operativa · selector de área.
   Conductores vive en este documento (necesita el puente nativo para GPS y avisos) y Producción
   en un iframe propio (produccion/index.html): cada módulo tiene sus globales, estilos y claves
   de localStorage (dp_* y pr_*). Ambos se cargan solo cuando hacen falta. Cambiar de área solo
   oculta el módulo, así que no se pierden formularios ni pendientes.
   Este archivo nunca ve usuarios ni contraseñas: cada módulo ingresa contra su propia API. */
(function(){
'use strict';
var C=window.Capacitor,nativo=!!(C&&C.isNativePlatform&&C.isNativePlatform());
var area='selector',conductores=null,marco=null,ultAtras=0,tt=null;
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
// Primera apertura: quien ya usaba Despachos entra directo a su área.
function areaInicial(){
  var a=null;try{a=localStorage.getItem('op_area');}catch(e){}
  if(a==='conductores'||a==='produccion')return a;
  if(get('dp_session')||pendientesConductores())return 'conductores';
  if(get('pr_ses')||pendientesProduccion())return 'produccion';
  return 'selector';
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
  if(marco)return;
  marco=document.createElement('iframe');marco.title='Producción';marco.src='produccion/index.html';
  $('areaProduccion').appendChild(marco);
}
function aviso(m){
  var t=$('opAviso');if(!t)return;t.textContent=m;t.hidden=false;clearTimeout(tt);tt=setTimeout(function(){t.hidden=true;},3200);
}
function pintarSelector(){
  [['opPendC',pendientesConductores()],['opPendP',pendientesProduccion()]].forEach(function(x){
    var e=$(x[0]);e.hidden=!x[1];e.textContent=x[1]+' por enviar';
  });
}
function mostrar(a){
  if(a!=='conductores'&&a!=='produccion')a='selector';
  if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
  area=a;
  document.documentElement.setAttribute('data-area',a);
  $('selector').hidden=a!=='selector';
  $('areaProduccion').hidden=a!=='produccion';
  if(a!=='selector')try{localStorage.setItem('op_area',a);}catch(e){}
  if(a==='produccion')cargarProduccion();
  if(a==='conductores')cargarConductores();
  if(a==='selector')pintarSelector();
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
  if(area==='produccion'){var m=modulo();if(m&&m.atras())return;return mostrar('selector');}
  salir();
}
// ---------- actualizador único (canal de Despachos) ----------
function estado(){
  var c=window.Conductores,p=modulo(),ec=c?c.estado():{},ep=p?p.estado():{};
  return {formulario:!!(ec.formulario||ep.formulario),modal:!!(ec.modal||ep.modal),
    enviando:!!(ec.enviando||ep.enviando),pendientes:pendientesConductores()+pendientesProduccion(),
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
window.Operativa={mostrar:mostrar,atras:atras,area:function(){return area;},estado:estado};
if(window.Actualizador&&window.CONFIG)window.Actualizador.crear({
  version:window.CONFIG.VERSION,versionJson:window.CONFIG.UPDATE_URL,
  estado:estado,enviar:enviar,barra:barra,toast:aviso
});
$('opConductores').addEventListener('click',function(){mostrar('conductores');});
$('opProduccion').addEventListener('click',function(){mostrar('produccion');});
$('btnArea').addEventListener('click',function(){mostrar('selector');});
$('opVersion').textContent=window.CONFIG&&window.CONFIG.VERSION||'';
if(nativo&&C.isPluginAvailable&&C.isPluginAvailable('App')){try{C.nativeCallback('App','addListener',{eventName:'backButton'},atras);}catch(e){}}
if(!nativo&&'serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(function(){});
var inicial=areaInicial();
if(conductorActivo())cargarConductores();
mostrar(inicial);
})();
