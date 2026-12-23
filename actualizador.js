// Actualizador único de Delta Oil Operativa (canal de Despachos). Lógica pura arriba (se prueba en node), control abajo.
(function(raiz){
'use strict';
var REPO='https://github.com/RicardoPl-deltaoil/app-conductores/releases/';
// URL exacta que publica version.json y que abren las versiones 1.x: no cambiarla.
var LATEST=REPO+'latest/download/despachos-delta-oil.apk';
function apkUrl(v){return REPO+'download/v'+v+'/despachos-delta-oil.apk';}
function vnum(v){return String(v||'0').split('.').map(Number).reduce(function(a,n){return a*1000+(n||0);},0);}
var SEMVER=/^\d{1,3}\.\d{1,3}\.\d{1,3}$/;

// Decide qué hacer con version.json. local = {version, nativo, plugin}
// accion: 'nada' | 'manual' (sin plugin: solo enlace) | 'auto' (bajar en segundo plano)
function evaluar(v,local){
  var no=function(m){return {accion:'nada',motivo:m};};
  if(!v||typeof v!=='object')return no('sin datos');
  if(!SEMVER.test(String(v.apk||'')))return no('versión inválida');
  if(v.url!==LATEST)return no('url no oficial');
  if(v.canal!=null&&v.canal!=='estable')return no('otro canal');
  if(!(vnum(v.apk)>vnum(local.version)))return no('al día');
  if(!local.nativo)return no('no es la app');
  var oficial=apkUrl(v.apk);
  if(v.apkUrl!=null&&v.apkUrl!==oficial)return no('apkUrl no oficial');
  var sha=(v.sha256==null?'':String(v.sha256).toLowerCase());
  if(sha&&!/^[0-9a-f]{64}$/.test(sha))return no('sha256 inválido');
  var r={version:v.apk,url:oficial,manual:LATEST,sha256:sha,
    obligatoria:true};
  r.accion=local.plugin?'auto':'manual';
  return r;
}
// Espera entre reintentos de descarga: 30 s, 1, 2, 4… hasta 30 min.
function espera(intentos){return Math.min(1800000,30000*Math.pow(2,Math.max(0,intentos)));}
// Momento seguro para instalar sin toque: Android 12+, permiso dado, nada abierto, nada por
// enviar, app en segundo plano, no pospuesta, sin otro intento en curso ni ya intentado.
function momentoSeguro(e){
  return !!(e&&e.listo&&e.permiso&&e.sdk>=31&&e.oculta&&!e.formulario&&!e.modal&&!e.rastreo&&e.pendientes===0&&
    !e.enviando&&!e.pospuesta&&!e.instalando&&!e.intentada);
}
// Texto del acceso "actualización automática" junto a la versión.
// info = {puedeInstalar} del plugin; null si no es la app nativa. Android decide en cada
// equipo si pide confirmación, así que no se promete instalación sin toque.
function textoAuto(info,pedido){
  if(!info)return null;
  if(!info.puedeInstalar)return {on:false,txt:pedido?'Falta confirmar en Ajustes · Reintentar':'Activar actualización automática'};
  return {on:true,txt:'Actualización habilitada · Android puede pedir confirmación'};
}
// Posponer ("Luego") vale 12 h para esa versión.
var POSPONER=12*3600000;
function pospuesta(p,version,ahora){return !!(p&&p.version===version&&ahora<p.hasta);}
var Logica={LATEST:LATEST,apkUrl:apkUrl,evaluar:evaluar,espera:espera,momentoSeguro:momentoSeguro,textoAuto:textoAuto,pospuesta:pospuesta,POSPONER:POSPONER,vnum:vnum};
if(typeof module==='object'&&module.exports){module.exports=Logica;return;}

// ---------- Control en el celular ----------
// opciones: version, versionJson (URL), estado() → {formulario,modal,pendientes,enviando},
//           enviar() → Promise (sincroniza pendientes), barra(html|null), toast(msg)
function crear(o){
  var C=raiz.Capacitor,P=C&&C.Plugins&&C.Plugins.Actualizador;
  var nativo=!!(C&&C.isNativePlatform&&C.isNativePlatform());
  var LS='op_upd_pospuesta';
  var s={info:null,plan:null,listo:null,bajando:false,intentos:0,reintento:0,ultima:0,pct:null,error:'',
    confirmar:false,instalando:false,intentadas:{},pedido:false};
  function leerPos(){try{return JSON.parse(localStorage.getItem(LS)||'null');}catch(_){return null;}}
  function esPospuesta(){var p=s.plan;return !!(p&&!p.obligatoria&&pospuesta(leerPos(),p.version,Date.now()));}
  function esc(t){return String(t).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function pintar(){
    marcar();
    var p=s.plan;
    if(!p||p.accion==='nada'||esPospuesta()){o.barra(null);return;}
    var v=esc(p.version),man='<a class="lnk" href="'+esc(p.manual)+'" target="_blank" rel="noopener">Descargar a mano</a>';
    var luego=p.obligatoria?'':'<button class="btn" data-upd="luego">Luego</button>';
    if(p.accion==='manual'){o.barra('<span>Hay versión '+v+'.</span> '+man+luego);return;}
    if(s.listo===p.version){
      if(s.instalando){o.barra('<span>Instalando versión '+v+'…</span>');return;}
      var txt=s.confirmar?'Android pide confirmar la versión '+v+'.':'Versión '+v+' lista.';
      o.barra('<span>'+txt+'</span><button class="btn pri" data-upd="instalar">Instalar</button>'+luego);return;
    }
    if(s.bajando){o.barra('<span>Bajando versión '+v+(s.pct!=null?' · '+s.pct+'%':'')+'…</span>');return;}
    if(s.error){o.barra('<span>No se pudo bajar la '+v+'. Reintento solo.</span> '+man+luego);return;}
    // Obligatoria: mientras no esté lista se mantiene el aviso (sin señal, por ejemplo).
    o.barra('<span>Hay versión '+v+'.</span> '+man);
  }
  // Acceso discreto junto a la versión: cualquier elemento con data-upd-auto.
  function marcar(){
    var t=nativo&&P?textoAuto(s.info,s.pedido):null;
    var l=document.querySelectorAll?document.querySelectorAll('[data-upd-auto]'):[];
    for(var i=0;i<l.length;i++){
      var el=l[i],h=t?(t.on?' · <span class="ok">'+esc(t.txt)+'</span>':' · <button type="button" class="lnk" data-upd="permiso">'+esc(t.txt)+'</button>'):'';
      if(el.getAttribute('data-h')!==h){el.innerHTML=h;el.setAttribute('data-h',h);}
    }
  }
  function bajar(){
    var p=s.plan;
    if(!p||p.accion!=='auto'||s.bajando||s.listo===p.version||!navigator.onLine)return;
    clearTimeout(s.reintento);s.bajando=true;s.pct=null;pintar();
    // Si el anuncio cambia mientras baja, al terminar sigue con la versión nueva.
    P.descargar({url:p.url,version:p.version,sha256:p.sha256}).then(function(){
      s.bajando=false;if(s.plan!==p){bajar();return;}
      s.listo=p.version;s.intentos=0;s.error='';pintar();auto();
    },function(e){
      s.bajando=false;if(s.plan!==p){bajar();return;}
      s.error=(e&&e.message)||'error';s.intentos++;pintar();
      s.reintento=setTimeout(bajar,espera(s.intentos-1));
    });
  }
  function revisar(forzar){
    if(!nativo||!o.versionJson||!navigator.onLine)return;
    if(!forzar&&Date.now()-s.ultima<60000)return;
    s.ultima=Date.now();
    fetch(o.versionJson+'?t='+Date.now(),{cache:'no-store'}).then(function(r){return r.json();}).then(function(v){
      var p=evaluar(v,{version:o.version,nativo:nativo,plugin:!!P});
      if(p.accion==='nada'){
        clearTimeout(s.reintento);s.plan=null;s.listo=null;pintar();
        if(P&&p.motivo==='al día')P.limpiar().catch(function(){});
        return;
      }
      if(s.plan&&s.plan.version===p.version&&s.plan.sha256===p.sha256){s.plan.obligatoria=p.obligatoria;pintar();bajar();return;}
      clearTimeout(s.reintento);
      s.plan=p;s.listo=null;s.intentos=0;s.error='';s.confirmar=false;s.instalando=false;pintar();bajar();
    }).catch(function(){});
  }
  function estadoSeguro(){
    var p=s.plan,e=o.estado(),i=s.info||{};
    return {listo:!!(p&&s.listo===p.version),permiso:!!i.puedeInstalar,sdk:i.sdk||0,oculta:!!document.hidden,
      formulario:e.formulario,modal:e.modal,rastreo:e.rastreo,pendientes:e.pendientes,enviando:e.enviando,
      pospuesta:esPospuesta(),instalando:s.instalando||s.confirmar,intentada:!!(p&&s.intentadas[p.version])};
  }
  // Marca de instalación en curso; si Android no responde en 2 min, se libera.
  function enCurso(){s.instalando=true;clearTimeout(s.tInst);s.tInst=setTimeout(function(){s.instalando=false;pintar();},120000);}
  function libre(){s.instalando=false;clearTimeout(s.tInst);}
  // Instalación sin toque: un solo intento por versión y por apertura de la app.
  function auto(){
    var p=s.plan;
    if(!P||!p||!momentoSeguro(estadoSeguro()))return;
    s.intentadas[p.version]=true;enCurso();
    P.instalar({version:p.version,sha256:p.sha256,modo:'auto'}).then(function(r){
      if(!r||!r.sesion)libre();
    },libre);
  }
  function instalar(){
    var p=s.plan;if(!P||!p||s.instalando)return;
    var e=o.estado();
    if(e.formulario&&!confirm('Tienes un formulario sin guardar. Si instalas ahora se pierde. ¿Instalar?'))return;
    var seguir=function(){
      if(s.instalando||s.plan!==p)return;
      enCurso();pintar();
      P.instalar({version:p.version,sha256:p.sha256,modo:'usuario'}).then(function(r){
        if(!r||!r.sesion){libre();pintar();}
        if(r&&r.permiso){s.pedido=true;o.toast('Permite "Instalar apps" para Delta Oil Operativa y vuelve.');}
      },function(err){
        libre();s.error=(err&&err.message)||'error';
        if(/firma|paquete|versión|sha256|archivo|APK/i.test(s.error))s.listo=null;
        o.toast('No se pudo instalar: '+s.error);pintar();bajar();
      });
    };
    if(e.pendientes>0){
      o.toast('Enviando pendientes antes de instalar…');
      Promise.race([o.enviar(),new Promise(function(r){setTimeout(r,8000);})]).then(function(){
        var e2=o.estado();
        if(e2.pendientes>0&&!confirm('Quedan '+e2.pendientes+' cambios por enviar. Se guardan en el celular y se envían después. ¿Instalar?'))return;
        seguir();
      });
    }else seguir();
  }
  function permiso(){
    if(!P)return;
    if(s.info&&s.info.puedeInstalar){marcar();return;}
    s.pedido=true;
    P.permiso().then(function(r){if(r&&r.puedeInstalar){s.info.puedeInstalar=true;}marcar();},
      function(){o.toast('No se pudo abrir el permiso.');});
  }
  function leerInfo(){if(!P)return Promise.resolve();return P.info().then(function(i){s.info=i;if(i.puedeInstalar)s.pedido=false;marcar();},function(){});}
  if(P){
    P.addListener('progreso',function(d){if(d&&d.total>0&&s.bajando){s.pct=Math.floor(100*d.bajado/d.total);pintar();}});
    P.addListener('instalacion',function(d){
      // Solo cuenta si es de la versión que estamos ofreciendo ahora.
      if(!d||!s.plan||d.version!==s.plan.version)return;
      libre();
      if(d.estado==='confirmar'){s.confirmar=true;}
      else if(d.estado!=='instalada'){s.confirmar=false;if(d.estado==='fallo')o.toast('La instalación no se completó. Puedes tocar Instalar.');}
      pintar();
    });
  }
  document.addEventListener('click',function(ev){
    var b=ev.target.closest&&ev.target.closest('[data-upd]');if(!b)return;
    ev.preventDefault();
    var a=b.getAttribute('data-upd');
    if(a==='luego'&&s.plan){try{localStorage.setItem(LS,JSON.stringify({version:s.plan.version,hasta:Date.now()+POSPONER}));}catch(_){}pintar();}
    else if(a==='instalar')instalar();
    else if(a==='permiso')permiso();
  },true);
  if(raiz.MutationObserver&&document.body)new MutationObserver(marcar).observe(document.body,{childList:true,subtree:true});
  window.addEventListener('online',function(){revisar(true);});
  document.addEventListener('visibilitychange',function(){
    if(document.hidden){auto();return;}
    leerInfo().then(function(){revisar(false);pintar();});
  });
  setInterval(function(){revisar(true);},1800000);
  leerInfo().then(function(){revisar(true);});
  return {revisar:revisar,marcar:marcar,estado:function(){return s;}};
}
raiz.Actualizador={crear:crear,Logica:Logica};
})(typeof window!=='undefined'?window:this);
