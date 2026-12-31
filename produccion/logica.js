/* Reglas de pantalla (sin red ni DOM). Las mismas reglas las vuelve a revisar el servidor. */
(function(root){
'use strict';
var ROLES={jefe_produccion:'Jefe de producción',supervisor:'Supervisor',almacenista:'Almacén',envasado:'Envasado',calidad:'Calidad',admin:'Administrador',control:'Control interno'};
var JEFES={jefe_produccion:1,supervisor:1,admin:1,control:1};
var ACTIVAS={'Programada':1,'En proceso':1,'Pausada':1};
var MOTIVOS_PAUSA=['Cambio de tarea programación','Descanso Programado','Capacitacion/bienestar','Ajuste de parametros envasadora','Falta de material','Falla de máquina','Otro'];
var NOMBRE_ACCION={enviar_aprobacion:'Enviar a aprobación',aceptar_material:'Aceptar empaque',devolver_material:'Devolver a almacén',programar_pausa:'Programar pausa',reasignar:'Reasignar',anular:'Anular',iniciar:'Iniciar',pausar:'Reportar pausa',reanudar:'Reanudar',cerrar:'Cerrar y enviar a calidad',dictamen:'Registrar dictamen',cerrar_o2:'Ingresar O2 y cerrar'};
function esJefe(rol){return !!JEFES[rol];}
// Botones que ve cada rol en una orden.
function acciones(rol,usuario,o){
  var activa=!!ACTIVAS[o.estado],out=[];
  if(esJefe(rol)){
    if(activa&&o.material==='Por aprobar')out.push('aceptar_material','devolver_material');
    if(activa)out.push('programar_pausa','reasignar');
    if(o.estado==='Programada')out.push('anular');
    if(o.estado==='Por O2')out.push('cerrar_o2');
  }else if(rol==='almacenista'){
    if(activa&&o.material==='Pendiente')out.push('enviar_aprobacion');
  }else if(rol==='envasado'){
    if((o.asignados||[]).length&&(o.asignados||[]).indexOf(usuario)<0)return [];
    out=({'Programada':['iniciar'],'En proceso':['pausar','cerrar'],'Pausada':['reanudar','cerrar']})[o.estado]||[];
  }else if(rol==='calidad'){
    if(o.estado==='En calidad')out.push('dictamen');
  }
  return out.slice();
}
function pestanas(rol){
  if(esJefe(rol))return [['ordenes','Órdenes'],['nueva','Nueva'],['bodega','Bodega 21'],['cerradas','Cerradas']];
  if(rol==='almacenista')return [['ordenes','Por alistar'],['enviadas','Enviadas']];
  if(rol==='envasado')return [['ordenes','Mis órdenes']];
  if(rol==='calidad')return [['ordenes','Por revisar'],['cerradas','Revisadas']];
  return [];
}
// Qué órdenes van en cada pestaña.
function filtrar(rol,pestana,ordenes){
  return ordenes.filter(function(o){
    if(pestana==='cerradas')return o.estado==='Cerrada'||o.estado==='Anulada'||(rol==='calidad'&&o.estado==='Por O2');
    if(rol==='almacenista')return pestana==='enviadas'?o.material!=='Pendiente':o.material==='Pendiente';
    if(rol==='calidad')return o.estado==='En calidad';
    return o.estado!=='Cerrada'&&o.estado!=='Anulada';
  });
}
// El índice vive lo mismo que el catálogo, sin normalizar cada fila al escribir.
function normalizar(s){
  return String(s==null?'':s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
}
function indice(filas,clave){
  const texto=filas.map(r=>normalizar(clave?clave(r):r[0]+' '+r[1]));
  return function(q,limite=Infinity){
    const partes=normalizar(q).split(/\s+/).filter(Boolean), out=[];
    for(let i=0;i<filas.length&&out.length<limite;i++){
      if(partes.every(p=>texto[i].includes(p)))out.push(filas[i]);
    }
    return out;
  };
}
// SIIGO solo exporta referencias con saldo: las demás del catálogo (PT, en unidades) van en cero.
function conCatalogo(filas,productos){
  const hay=new Set(filas.map(r=>r[0]));
  return filas.concat((productos||[]).filter(p=>!hay.has(p[0])).map(p=>[p[0],p[1],0,'UN']))
    .sort(function(a,b){return String(a[0]).localeCompare(String(b[0]));});
}
function buscar(filas,q,max){return indice(filas)(q,max||60);}
function transcurrido(o,ahora){
  const pausa=o.estado==='Pausada';
  const base=Date.parse(pausa?(o.pausa||{}).inicio:o.inicio);
  if(!Number.isFinite(base))return '';
  const descanso=pausa?0:(o.pausas||[]).reduce((t,p)=>{
    const duracion=Date.parse(p.fin)-Date.parse(p.inicio);
    return t+(duracion>0?duracion:0);
  },0);
  const m=Math.max(0,Math.floor((ahora-base-descanso)/60000));
  return Math.floor(m/60)+' h '+String(m%60).padStart(2,'0')+' min';
}
// Consulta rápida al cambiar. En reposo o con problemas de red, espacia los intentos.
// Ingreso: si el servidor está ocupado (mucha gente a la vez) se reintenta solo. Una clave mala no.
function pasajero(e){return !!(e&&(e.net||e.message==='Sin conexión'||/simult|too many|demasiad|tiempo de espera|lock timeout|Service |Servicio |try again|Inténtalo/i.test(e.message||'')));}
function reintentar(hacer,espera){
  const inicio=Date.now();
  const paso=n=>hacer().catch(e=>{
    if(n>=3||!pasajero(e)||Date.now()-inicio>30000||(typeof navigator!=='undefined'&&navigator.onLine===false))throw e;
    return new Promise(r=>setTimeout(r,espera===undefined?(1500+Math.random()*2500)*(n+1):espera)).then(()=>paso(n+1));
  });
  return paso(0);
}
function intervalo(sinCambios,fallos,consultando){
  if(fallos)return Math.min(30000,Math.max(8000,2000*Math.pow(2,fallos-1)));
  if(consultando)return 12000;
  return 8000; // no llenar los 30 cupos de Google; lo que hace el propio usuario se envía al momento
}
function claveBandeja(s){return 'pr_out:'+JSON.stringify([s.user,s.role]);}
function saldo(v){
  if(v==null||String(v).trim()==='')return null;
  const n=Number(String(v).replace(',','.'));
  return Number.isFinite(n)?n:null;
}
function vnum(v){return String(v||'0').split('.').map(Number).reduce(function(a,n){return a*1000+(n||0);},0);}
var L={conCatalogo,reintentar,indice,normalizar,transcurrido,intervalo,claveBandeja,saldo,ROLES:ROLES,MOTIVOS_PAUSA:MOTIVOS_PAUSA,NOMBRE_ACCION:NOMBRE_ACCION,esJefe:esJefe,acciones:acciones,pestanas:pestanas,filtrar:filtrar,buscar:buscar,vnum:vnum};
if(typeof module!=='undefined'&&module.exports)module.exports=L;else root.L=L;
})(this);
