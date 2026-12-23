/* Pruebas de integración de Delta Oil Operativa. No usan red ni datos reales.
   node pruebas-integracion.cjs */
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const leer=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
let total=0;
const t=(nombre,fn)=>{try{fn();total++;}catch(e){console.error('FALLA: '+nombre);throw e;}};
const config=f=>{const window={};vm.runInNewContext(leer(f),{window});return window.CONFIG;};

// ---------- versión, identidad y canal ----------
const cfg=config('config.js'),cfgP=config('produccion/config.js'),pkg=JSON.parse(leer('package.json')),ver=JSON.parse(leer('version.json'));
t('una sola versión 2.0.0',()=>{
  for(const v of [cfg.VERSION,cfgP.VERSION,pkg.version,ver.apk,JSON.parse(leer('package-lock.json')).version])assert.equal(v,'2.0.0');
});
t('identidad Android de Despachos',()=>{
  assert.equal(JSON.parse(leer('capacitor.config.json')).appId,'co.deltaoil.despachos');
  assert.match(leer('android/app/build.gradle'),/applicationId "co\.deltaoil\.despachos"/);
  assert.match(leer('.github/workflows/android.yml'),/ANDROID_KEY_ALIAS=despachos/);
  assert.match(leer('.github/workflows/android.yml'),/APP_VERSION_CODE=\$\(\(20000 \+ /);
});
t('cada módulo conserva su API',()=>{
  assert.notEqual(cfg.API_URL,cfgP.API_URL);
  assert.equal(cfgP.UPDATE_URL,undefined);
  assert.match(leer('produccion/app.js'),/body\.app='produccion'/);
  assert.doesNotMatch(leer('operativa.js'),/contrasena|API_URL|fetch\(/);
});

// ---------- empaquetado y caché ----------
const lista=(texto,re)=>texto.match(re)[1].split(',').map(x=>x.trim().slice(1,-1));
const www=lista(leer('scripts/www.js'),/\[('index\.html'[^\]]*)\]/),sw=lista(leer('sw.js'),/var FILES=\[([^\]]*)\]/);
t('APK y caché PWA llevan los mismos archivos y todos existen',()=>{
  assert.deepEqual(sw.filter(f=>f!=='./'),www);
  for(const f of www)assert.ok(fs.existsSync(path.join(__dirname,f)),f);
});
t('todo script y estilo referido está empaquetado',()=>{
  for(const [html,dir] of [['index.html',''],['produccion/index.html','produccion/']])
    for(const m of leer(html).matchAll(/<(?:script src|link rel="stylesheet" href)="([^"]+)"/g))assert.ok(www.includes(dir+m[1]),dir+m[1]);
  for(const f of ['gps.js','app.js','produccion/index.html'])assert.ok(www.includes(f));
});
t('URLs de la PWA sin cambios',()=>{
  const m=JSON.parse(leer('manifest.webmanifest'));assert.equal(m.start_url,'./');assert.equal(m.scope,'./');
});

// ---------- aislamiento ----------
t('GPS y claves de cada módulo separadas',()=>{
  const prod=['produccion/app.js','produccion/index.html','produccion/logica.js'].map(leer).join('\n');
  assert.doesNotMatch(prod,/gps\.js|GPS\.|BackgroundGeolocation|['"]dp_/);
  assert.doesNotMatch(leer('app.js'),/['"]pr_/);
});

// ---------- actualizador único ----------
const L=(()=>{const module={exports:{}};vm.runInNewContext(leer('actualizador.js'),{module});return module.exports;})();
const nativo={version:'1.12.0',nativo:true,plugin:true};
t('el version.json publicado sirve para las apps 1.x y 2.x',()=>{
  assert.equal(ver.url,L.LATEST);assert.match(L.LATEST,/app-conductores\/releases\/latest\/download\/despachos-delta-oil\.apk$/);
  assert.equal(cfg.UPDATE_URL,'https://ricardopl-deltaoil.github.io/app-conductores/version.json');
  const r=L.evaluar(ver,nativo);assert.equal(r.accion,'auto');assert.equal(r.obligatoria,true);
  assert.equal(r.url,L.apkUrl('2.0.0'));
});
t('rechaza orígenes ajenos y versiones que no suben',()=>{
  assert.equal(L.evaluar({...ver,url:'https://example.test/x.apk'},nativo).accion,'nada');
  assert.equal(L.evaluar({...ver,apkUrl:'https://example.test/x.apk'},nativo).accion,'nada');
  assert.equal(L.evaluar(ver,{...nativo,version:'2.0.0'}).accion,'nada');
  assert.equal(L.evaluar(ver,{...nativo,nativo:false}).accion,'nada');
});
t('no instala sola con recorrido, formulario o pendientes',()=>{
  const e={listo:true,permiso:true,sdk:34,oculta:true,formulario:false,modal:false,pendientes:0,enviando:false,pospuesta:false,instalando:false,intentada:false,rastreo:false};
  assert.equal(L.momentoSeguro(e),true);
  for(const c of [{rastreo:true},{formulario:true},{pendientes:1},{oculta:false}])assert.equal(L.momentoSeguro({...e,...c}),false);
});
t('el plugin Android usa el mismo canal y está registrado',()=>{
  const dir='android/app/src/main/java/co/deltaoil/despachos/',j=leer(dir+'ActualizadorPlugin.java');
  assert.match(j,/^package co\.deltaoil\.despachos;/);
  assert.ok(j.includes('"'+L.LATEST.replace(/latest\/.*/,'download/')+'"'));
  assert.ok(j.includes('"despachos-delta-oil.apk"'));assert.doesNotMatch(j,/produccion/);
  assert.match(leer(dir+'MainActivity.java'),/registerPlugin\(ActualizadorPlugin\.class\);\s+super\.onCreate/);
  assert.match(leer('android/app/src/main/AndroidManifest.xml'),/REQUEST_INSTALL_PACKAGES/);
});

// ---------- selector de área (operativa.js con un documento simulado) ----------
async function arrancar(guardado,nativa){
  const els={},scripts=[],iframes=[],llamadas=[];let atrasNativo;
  const el=id=>({id,hidden:false,textContent:'',_h:{},addEventListener(n,f){this._h[n]=f;},appendChild(x){iframes.push(x);},click(){this._h.click();}});
  const datos=new Map(Object.entries(guardado).map(([k,v])=>[k,typeof v==='string'&&k==='op_area'?v:JSON.stringify(v)]));
  const localStorage={getItem:k=>datos.has(k)?datos.get(k):null,setItem:(k,v)=>datos.set(k,String(v)),get length(){return datos.size;},key:i=>[...datos.keys()][i]};
  const window={};
  const document={
    activeElement:null,documentElement:{setAttribute(n,v){this[n]=v;}},
    getElementById:id=>id==='bloqueo'?null:(els[id]||(els[id]=el(id))),
    createElement:tag=>({tag,remove(){}}),
    body:{appendChild(s){
      scripts.push(s.src);
      if(s.src==='gps.js')window.GPS={activo:()=>false};
      if(s.src==='app.js'){window.atrasConductores=()=>llamadas.push('atrasConductores');window.Conductores={estado:()=>({}),enviar:async()=>{}};}
      queueMicrotask(s.onload);
    }}
  };
  if(nativa)window.Capacitor={isNativePlatform:()=>true,isPluginAvailable:()=>true,nativeCallback:(p,m,o,cb)=>{atrasNativo=cb;},nativePromise:(p,m)=>{llamadas.push(p+'.'+m);return Promise.resolve();}};
  vm.runInNewContext(leer('operativa.js'),{window,document,localStorage,navigator:{},setTimeout,clearTimeout,Date,JSON,Promise,Array,Error});
  const esperar=()=>new Promise(r=>setTimeout(r,5));
  await esperar();
  return {window,els,scripts,iframes,llamadas,datos,esperar,atras:()=>atrasNativo()};
}
(async()=>{
  const caso=async(nombre,fn)=>{try{await fn();total++;}catch(e){console.error('FALLA: '+nombre);throw e;}};
  await caso('instalación nueva: selector y nada cargado',async()=>{
    const a=await arrancar({});
    assert.equal(a.window.Operativa.area(),'selector');assert.deepEqual(a.scripts,[]);assert.equal(a.iframes.length,0);
    a.els.opProduccion.click();await a.esperar();
    assert.deepEqual(a.scripts,[]);assert.equal(a.iframes[0].src,'produccion/index.html');assert.equal(a.datos.get('op_area'),'produccion');
  });
  await caso('conductor que actualiza entra directo, con GPS antes que la app',async()=>{
    const a=await arrancar({dp_session:{user:'prueba',token:'x'}});
    assert.equal(a.window.Operativa.area(),'conductores');assert.deepEqual(a.scripts,['gps.js','app.js']);assert.equal(a.iframes.length,0);
  });
  await caso('cambiar de área no recarga módulos ni toca colas o sesiones',async()=>{
    const ini={dp_session:{user:'prueba',token:'x'},dp_outbox:[{k:'1'}],pr_ses:{user:'p',token:'y'},'pr_out:["p","envasado"]':[{k:'2'},{k:'3'}]};
    const a=await arrancar(ini),antes=[...a.datos].filter(([k])=>k!=='op_area');
    for(let i=0;i<3;i++){a.window.Operativa.mostrar('produccion');a.window.Operativa.mostrar('selector');a.window.Operativa.mostrar('conductores');}
    await a.esperar();
    assert.deepEqual(a.scripts,['gps.js','app.js']);assert.equal(a.iframes.length,1);
    assert.deepEqual([...a.datos].filter(([k])=>k!=='op_area'),antes);
    assert.equal(a.window.Operativa.estado().pendientes,3);
    a.window.Operativa.mostrar('selector');
    assert.equal(a.els.opPendC.textContent,'1 por enviar');assert.equal(a.els.opPendP.textContent,'2 por enviar');
  });
  await caso('con pendientes de conductor su envío sigue activo desde Producción',async()=>{
    const a=await arrancar({op_area:'produccion',dp_outbox:[{k:'1'}]});
    assert.equal(a.window.Operativa.area(),'produccion');assert.deepEqual(a.scripts,['gps.js','app.js']);assert.equal(a.iframes.length,1);
  });
  await caso('usuario solo de Producción no carga GPS',async()=>{
    const a=await arrancar({op_area:'produccion',pr_ses:{user:'p',token:'y'}});
    assert.deepEqual(a.scripts,[]);assert.equal(a.window.GPS,undefined);
  });
  await caso('atrás de Android va al área visible',async()=>{
    const a=await arrancar({op_area:'produccion'},true);
    let dentro=true;a.iframes[0].contentWindow={Modulo:{atras:()=>dentro,estado:()=>({}),enviar:async()=>{}}};
    a.atras();assert.equal(a.window.Operativa.area(),'produccion');
    dentro=false;a.atras();assert.equal(a.window.Operativa.area(),'selector');
    a.atras();a.atras();assert.ok(a.llamadas.includes('App.exitApp'));
    a.window.Operativa.mostrar('conductores');await a.esperar();a.atras();assert.ok(a.llamadas.includes('atrasConductores'));
  });
  await caso('actualizador: avisa, descarga el APK oficial y no corta un recorrido',async()=>{
    for(const rastreo of [true,false]){
      const llamadas=[],barras=[];let alOcultar;
      const P={info:async()=>({puedeInstalar:true,sdk:34}),descargar:async a=>llamadas.push(['descargar',a.url]),
        instalar:async a=>{llamadas.push(['instalar',a.modo]);return {sesion:true};},limpiar:async()=>{},addListener(){}};
      const window={Capacitor:{isNativePlatform:()=>true,Plugins:{Actualizador:P}},addEventListener(){}};
      const document={hidden:false,querySelectorAll:()=>[],addEventListener:(n,f)=>{if(n==='visibilitychange')alOcultar=f;}};
      vm.runInNewContext(leer('actualizador.js'),{window,document,navigator:{onLine:true},localStorage:{getItem:()=>null,setItem(){}},
        fetch:async()=>({json:async()=>ver}),setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,Date,JSON,Promise,Math,String,Number});
      window.Actualizador.crear({version:'1.12.0',versionJson:cfg.UPDATE_URL,barra:h=>barras.push(h),toast(){},enviar:async()=>{},
        estado:()=>({formulario:false,modal:false,pendientes:0,enviando:false,rastreo})});
      await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));
      assert.deepEqual(llamadas,[['descargar',L.apkUrl('2.0.0')]]);
      assert.match(barras.at(-1),/Versión 2\.0\.0 lista/);
      document.hidden=true;alOcultar();
      assert.equal(llamadas.some(x=>x[0]==='instalar'),!rastreo);
    }
  });
  // app.js real con un documento simulado: solo importa el formulario de ingreso.
  async function ingresar(guardado,usuario){
    const els={},llamadas=[];
    const el=()=>({hidden:false,value:'',textContent:'',style:{},classList:{toggle(){},add(){}},_h:{},
      addEventListener(n,f){this._h[n]=f;},setAttribute(){},querySelectorAll:()=>[],appendChild(){},remove(){}});
    const $=id=>els[id]||(els[id]=el());
    const datos=new Map(Object.entries(guardado).map(([k,v])=>[k,JSON.stringify(v)]));
    const localStorage={getItem:k=>datos.has(k)?datos.get(k):null,setItem:(k,v)=>datos.set(k,String(v)),removeItem:k=>datos.delete(k)};
    const document={hidden:false,activeElement:null,documentElement:el(),body:el(),getElementById:$,
      querySelector:()=>null,querySelectorAll:()=>[],createElement:el,addEventListener(){}};
    const window={CONFIG:cfg,scrollTo(){},addEventListener(){}};
    const fetch=async(u,o)=>{const b=JSON.parse(o.body);llamadas.push(b);
      const data=b.a==='login'?{token:'nuevo',user:b.usuario,role:'conductor'}:null;
      return {status:200,text:async()=>JSON.stringify(data?{ok:true,data}:{ok:false,error:'sin servidor'})};};
    vm.runInNewContext(leer('app.js'),{window,CONFIG:cfg,document,localStorage,navigator:{onLine:true},fetch,
      setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,Date,JSON,Promise,Math,String,Number,Object,Array,Error,RegExp,isFinite,parseInt,encodeURIComponent});
    $('u').value=usuario;$('p').value='clave-de-prueba';$('f')._h.submit({preventDefault(){}});
    for(let i=0;i<10;i++)await new Promise(r=>setImmediate(r));
    return {datos,llamadas,error:$('e').textContent,leer:k=>JSON.parse(datos.get(k))};
  }
  const vencida={dp_session:{user:'ana',token:null},dp_outbox:[{k:'1',fn:'despEnviarMensaje',args:[{id:'m'}]}],dp_servicios:[{id:'s'}]};
  await caso('otro conductor no borra ni reenvía pendientes, con la sesión vencida',async()=>{
    const a=await ingresar(vencida,'beto');
    assert.deepEqual(a.leer('dp_outbox'),vencida.dp_outbox);assert.deepEqual(a.leer('dp_servicios'),vencida.dp_servicios);
    assert.deepEqual(a.leer('dp_session'),vencida.dp_session);
    assert.match(a.error,/sin enviar de ana/);
    assert.deepEqual(a.llamadas.map(x=>x.a),['login','logout']);
  });
  await caso('puntos de recorrido pendientes también bloquean el cambio',async()=>{
    const a=await ingresar({dp_session:{user:'ana',token:null},dp_gps_cola:[[1,4,-74]]},'beto');
    assert.equal(a.leer('dp_session').user,'ana');assert.equal(a.leer('dp_gps_cola').length,1);
  });
  await caso('el mismo usuario recupera su bandeja y sin pendientes otro puede entrar',async()=>{
    const a=await ingresar(vencida,'Ana');
    assert.equal(a.leer('dp_session').token,'nuevo');assert.equal(a.error,'');
    assert.ok(a.llamadas.some(x=>JSON.stringify(x).includes('despEnviarMensaje')));
    const b=await ingresar({dp_session:{user:'ana',token:null},dp_servicios:[{id:'s'}]},'beto');
    assert.equal(b.leer('dp_session').user,'beto');assert.deepEqual(b.leer('dp_servicios'),[]);
  });
  await caso('la caché PWA solo borra las propias',async()=>{
    const h={},borradas=[],abiertas=['despachos-v17','operativa-v17','operativa-v18','otra-app-v1','despachos-portal','workbox-precache'];
    vm.runInNewContext(leer('sw.js'),{self:{addEventListener:(n,f)=>h[n]=f,clients:{claim:async()=>{}}},URL,
      caches:{keys:async()=>abiertas,delete:async k=>borradas.push(k)}});
    let listo;h.activate({waitUntil:p=>listo=p});await listo;
    assert.deepEqual(borradas,['despachos-v17','operativa-v17']);
    assert.doesNotMatch(leer('sw.js'),/caches\.match\(/);
  });
  await caso('la pantalla de conductor queda oculta bajo selector y Producción',async()=>{
    const css=leer('index.html');
    for(const a of ['selector','produccion'])assert.ok(css.includes('html[data-area='+a+'] body>:not(.op-full):not(#opAviso):not(#bloqueo):not(.toast)'));
  });
  console.log(total+' pruebas de integración OK');
})().catch(e=>{console.error(e);process.exit(1);});
