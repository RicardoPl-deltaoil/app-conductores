/* Pruebas de integración de Delta Oil Operativa. No usan red ni datos reales.
   node pruebas-integracion.cjs */
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const leer=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
let total=0;
const t=(nombre,fn)=>{try{fn();total++;}catch(e){console.error('FALLA: '+nombre);throw e;}};
const config=f=>{const window={};vm.runInNewContext(leer(f),{window});return window.CONFIG;};

// ---------- versión, identidad y canal ----------
const cfg=config('config.js'),cfgP=config('produccion/config.js'),pkg=JSON.parse(leer('package.json')),ver=JSON.parse(leer('version.json'));
t('una sola versión, y version.json nunca se adelanta al código',()=>{
  for(const v of [cfg.VERSION,cfgP.VERSION,JSON.parse(leer('package-lock.json')).version])assert.equal(v,pkg.version);
  const n=v=>v.split('.').reduce((a,x)=>a*1000+Number(x),0);assert.ok(n(ver.apk)<=n(pkg.version));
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
  assert.doesNotMatch(leer('operativa.js'),/API_URL|fetch\(|setItem\([^)]*clave/);
  const roles=leer('produccion/logica.js').match(/var ROLES=\{([^}]*)\}/)[1].match(/\w+(?=:)/g);
  assert.deepEqual(leer('operativa.js').match(/ROLES_PRODUCCION=\{([^}]*)\}/)[1].match(/\w+(?=:)/g),roles);
});

t('la orden solo se cierra con la O2: jefe o supervisor',()=>{
  const module={exports:{}};vm.runInNewContext(leer('produccion/logica.js'),{module});const P=module.exports;
  const o={id:'1',estado:'Por O2',material:'Listo',asignados:[]},ver=x=>JSON.stringify(x);
  for(const r of ['jefe_produccion','supervisor'])assert.equal(ver(P.acciones(r,'u',o)),'["cerrar_o2"]');
  for(const r of ['calidad','envasado','almacenista'])assert.equal(P.acciones(r,'u',o).length,0);
  assert.equal(P.filtrar('supervisor','ordenes',[o]).length,1);
  assert.equal(P.filtrar('calidad','cerradas',[o]).length,1);
});

t('consultas cada 8 segundos; con fallos nunca antes',()=>{
  const module={exports:{}};vm.runInNewContext(leer('produccion/logica.js'),{module});const P=module.exports;
  for(const n of [0,5,50])assert.equal(P.intervalo(n,0,false),8000);
  assert.equal(P.intervalo(0,1,false),8000);assert.equal(P.intervalo(0,9,false),30000);assert.equal(P.intervalo(0,0,true),12000);
});

t('Bodega 21 incluye en cero los productos del catálogo que SIIGO no trae',()=>{
  const module={exports:{}};vm.runInNewContext(leer('produccion/logica.js'),{module});const P=module.exports;
  const filas=[['0030007000735','PRES 5/1','38.00','UN'],['0020001000021','PP','3.09','GL']];
  const todas=P.conCatalogo(filas,[['0030007000735','PRES 5/1','38.00'],['0030007000734','PRES 4/1','']]);
  assert.equal(JSON.stringify(todas.map(r=>r[0])),'["0020001000021","0030007000734","0030007000735"]');
  assert.equal(JSON.stringify(todas[1]),'["0030007000734","PRES 4/1",0,"UN"]');
  assert.equal(P.saldo(todas[2][2]),38);
  assert.equal(P.conCatalogo(filas,undefined).length,2);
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
  assert.equal(r.url,L.apkUrl(ver.apk));
});
t('rechaza orígenes ajenos y versiones que no suben',()=>{
  assert.equal(L.evaluar({...ver,url:'https://example.test/x.apk'},nativo).accion,'nada');
  assert.equal(L.evaluar({...ver,apkUrl:'https://example.test/x.apk'},nativo).accion,'nada');
  assert.equal(L.evaluar(ver,{...nativo,version:ver.apk}).accion,'nada');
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

// ---------- ingreso único (operativa.js con un documento y módulos simulados) ----------
// cuentas: {usuario:{d:rol|null, p:rol|null}} = lo que responde cada API.
async function arrancar(guardado,nativa,cuentas={},sinRed){
  const els={},scripts=[],iframes=[],llamadas=[],intentos=[];let atrasNativo;
  const el=id=>({id,hidden:false,textContent:'',value:'',_h:{},addEventListener(n,f){this._h[n]=f;},appendChild(x){iframes.push(x);queueMicrotask(x.onload);},click(){this._h.click();}});
  const datos=new Map(Object.entries(guardado).map(([k,v])=>[k,typeof v==='string'&&k==='op_area'?v:JSON.stringify(v)]));
  const localStorage={getItem:k=>datos.has(k)?datos.get(k):null,setItem:(k,v)=>datos.set(k,String(v)),get length(){return datos.size;},key:i=>[...datos.keys()][i]};
  const window={};
  const abrir=(api,u,rol)=>datos.set(api==='d'?'dp_session':'pr_ses',JSON.stringify({user:u,token:'t',role:rol}));
  const cerrar=(api,area)=>{llamadas.push('cerrar '+api);datos.delete(api==='d'?'dp_session':'pr_ses');window.Operativa.cerrarSesion(area);};
  let dual=false;
  const validar=(api,u,acepta)=>{
    intentos.push(api);
    if(sinRed===api)return Promise.reject(Object.assign(new Error('Sin conexión'),{net:true}));
    const rol=(cuentas[u]||{})[api];
    if(!rol)return Promise.reject(new Error('Usuario o contraseña incorrectos ('+api+')'));
    if(acepta&&!acepta({role:rol}))return Promise.reject(Object.assign(new Error('otra'),{otraArea:true}));
    abrir(api,u,rol);return Promise.resolve(rol);
  };
  const document={
    activeElement:null,documentElement:{setAttribute(n,v){this[n]=v;}},
    getElementById:id=>id==='bloqueo'?null:(els[id]||(els[id]=el(id))),
    createElement:tag=>({tag,remove(){},contentWindow:{Modulo:{ingresar:u=>validar('p',u),cerrar:()=>cerrar('p','produccion'),ponerArea:d=>{dual=d;},atras:()=>false,estado:()=>({}),enviar:async()=>{}}}}),
    body:{appendChild(s){
      scripts.push(s.src);
      if(s.src==='gps.js')window.GPS={activo:()=>false};
      if(s.src==='app.js'){window.atrasConductores=()=>llamadas.push('atrasConductores');window.Conductores={ingresar:(u,c,acepta)=>validar('d',u,acepta),cerrar:()=>cerrar('d','conductores'),estado:()=>({}),enviar:async()=>{}};}
      queueMicrotask(s.onload);
    }}
  };
  if(nativa)window.Capacitor={isNativePlatform:()=>true,isPluginAvailable:()=>true,nativeCallback:(p,m,o,cb)=>{atrasNativo=cb;},nativePromise:(p,m)=>{llamadas.push(p+'.'+m);return Promise.resolve();}};
  vm.runInNewContext(leer('operativa.js'),{window,document,localStorage,navigator:{},setTimeout,clearTimeout,Date,JSON,Promise,Array,Error,queueMicrotask});
  const esperar=()=>new Promise(r=>setTimeout(r,5));
  await esperar();
  const ingresar=async(u)=>{document.getElementById('opU').value=u;document.getElementById('opP').value='clave-de-prueba';document.getElementById('opF')._h.submit({preventDefault(){}});await esperar();};
  return {dual:()=>dual,cerrar,window,els,scripts,iframes,llamadas,intentos,datos,esperar,ingresar,atras:()=>atrasNativo()};
}
(async()=>{
  const caso=async(nombre,fn)=>{try{await fn();total++;}catch(e){console.error('FALLA: '+nombre);throw e;}};
  const cuentas={conduc:{d:'conductor'},planta:{p:'envasado'},ambas:{d:'supervisor',p:'supervisor'},jefa:{d:'admin',p:'admin'},solop:{p:'admin'}};
  await caso('la cuenta administradora abre las dos áreas y cambia sin cerrar sesión',async()=>{
    const a=await arrancar({},false,cuentas);await a.ingresar('jefa');
    assert.deepEqual(a.intentos,['d','p']);assert.ok(a.datos.has('dp_session')&&a.datos.has('pr_ses'));
    assert.equal(a.els.btnArea.hidden,false);assert.equal(a.dual(),true);
    a.els.btnArea.click();await a.esperar();assert.equal(a.window.Operativa.area(),'produccion');
    a.window.Operativa.mostrar('conductores');await a.esperar();
    assert.equal(a.window.Operativa.area(),'conductores');assert.deepEqual(a.intentos,['d','p']);assert.equal(a.iframes.length,1);
  });
  await caso('salir en cualquier área cierra las dos',async()=>{
    for(const [api,area] of [['d','conductores'],['p','produccion']]){
      const a=await arrancar({},false,cuentas);await a.ingresar('jefa');a.cerrar(api,area);await a.esperar();
      assert.ok(!a.datos.has('dp_session')&&!a.datos.has('pr_ses'),area);assert.equal(a.els.btnArea.hidden,true);
    }
  });
  await caso('sin permiso en la otra API no hay botón; los demás roles nunca lo ven',async()=>{
    const a=await arrancar({},false,cuentas);await a.ingresar('solop');
    assert.equal(a.window.Operativa.area(),'produccion');assert.equal(a.els.btnArea.hidden,true);
    for(const u of ['conduc','planta','ambas']){const b=await arrancar({},false,cuentas);await b.ingresar(u);assert.equal(b.els.btnArea.hidden,true,u);}
  });
  await caso('dos sesiones heredadas de 2.0.0 sin rol administrador no muestran el botón',async()=>{
    for(const [u,rol,ve] of [['otro','envasado',false],['ana','envasado',false],['ana','admin',true]]){
      const a=await arrancar({dp_session:{user:'ana',token:'x',role:'conductor'},pr_ses:{user:u,token:'y',role:rol}});
      assert.equal(a.els.btnArea.hidden,!ve,u+' '+rol);
    }
  });
  await caso('a la cuenta administradora no se le rastrea',async()=>{
    for(const admin of [true,false]){
      const vigias=[],guardado={dp_session:JSON.stringify({user:'u',token:'t',admin}),dp_gps_politica:JSON.stringify({forzadoHasta:Date.now()+3600000})};
      const window={Capacitor:{isNativePlatform:()=>true,isPluginAvailable:()=>false,nativeCallback:(p,m)=>{vigias.push(m);return 'w';},nativePromise:async()=>({})},addEventListener(){}};
      vm.runInNewContext(leer('gps.js'),{window,document:{readyState:'complete',addEventListener(){}},navigator:{},
        localStorage:{getItem:k=>guardado[k]||null,setItem(){}},setInterval:()=>0,setTimeout:()=>0,Date,JSON,Promise,Math,Number,String,Error,isFinite});
      await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));
      assert.equal(vigias.includes('addWatcher'),!admin);
    }
  });
  await caso('instalación nueva: un solo ingreso y nada cargado',async()=>{
    const a=await arrancar({});
    assert.equal(a.window.Operativa.area(),'ingreso');assert.deepEqual(a.scripts,[]);assert.equal(a.iframes.length,0);
    assert.doesNotMatch(leer('index.html')+leer('produccion/index.html'),/opConductores|class="logo"|class="marca"/);
    assert.equal(a.els.btnArea.hidden,true);
  });
  await caso('el conductor entra a Despachos sin consultar Producción',async()=>{
    const a=await arrancar({},false,cuentas);await a.ingresar('conduc');
    assert.equal(a.window.Operativa.area(),'conductores');assert.deepEqual(a.intentos,['d']);assert.equal(a.iframes.length,0);
    assert.equal(a.els.opP.value,'');assert.doesNotMatch([...a.datos.values()].join(),/clave-de-prueba/);
  });
  await caso('la cuenta de planta entra a Producción y la próxima vez va directo',async()=>{
    const a=await arrancar({},false,cuentas);await a.ingresar('planta');
    assert.equal(a.window.Operativa.area(),'produccion');assert.deepEqual(a.intentos,['d','p']);
    a.window.Operativa.sinSesion('produccion');assert.equal(a.window.Operativa.area(),'ingreso');
    a.intentos.length=0;await a.ingresar('planta');assert.deepEqual(a.intentos,['p']);assert.equal(a.iframes.length,1);
  });
  await caso('un rol de Producción aceptado por Despachos va a Producción',async()=>{
    const a=await arrancar({},false,cuentas);await a.ingresar('ambas');assert.equal(a.window.Operativa.area(),'produccion');
  });
  await caso('clave mala o sin señal se quedan en el ingreso',async()=>{
    const a=await arrancar({},false,cuentas);await a.ingresar('nadie');
    assert.equal(a.window.Operativa.area(),'ingreso');assert.match(a.els.opE.textContent,/incorrectos \(d\)/);
    const b=await arrancar({},false,cuentas,'d');await b.ingresar('planta');
    assert.deepEqual(b.intentos,['d']);assert.match(b.els.opE.textContent,/señal/);
  });
  await caso('conductor que actualiza entra directo, con GPS antes que la app',async()=>{
    const a=await arrancar({dp_session:{user:'prueba',token:'x'}});
    assert.equal(a.window.Operativa.area(),'conductores');assert.deepEqual(a.scripts,['gps.js','app.js']);assert.equal(a.iframes.length,0);
  });
  await caso('sesión de planta abierta no carga GPS',async()=>{
    const a=await arrancar({pr_ses:{user:'p',token:'y'}});
    assert.equal(a.window.Operativa.area(),'produccion');assert.deepEqual(a.scripts,[]);assert.equal(a.window.GPS,undefined);
  });
  await caso('sin sesión se ven los pendientes en el ingreso y no se tocan',async()=>{
    const ini={dp_session:{user:'ana',token:null},dp_outbox:[{k:'1'}],'pr_out:["p","envasado"]':[{k:'2'},{k:'3'}]};
    const a=await arrancar(ini);
    assert.equal(a.window.Operativa.area(),'ingreso');assert.equal(a.els.opU.value,'ana');
    assert.match(a.els.opPend.textContent,/1 registro\(s\) de Despachos sin enviar de ana.*2 cambio\(s\) de Producción/);
    assert.equal(a.window.Operativa.estado().pendientes,3);assert.deepEqual(a.scripts,['gps.js','app.js']);assert.deepEqual(JSON.parse(a.datos.get('dp_outbox')),ini.dp_outbox);
  });
  await caso('atrás de Android actúa sobre lo visible',async()=>{
    const a=await arrancar({pr_ses:{user:'p',token:'y'}},true);
    a.atras();a.atras();assert.ok(a.llamadas.includes('App.exitApp'));assert.equal(a.window.Operativa.area(),'produccion');
    a.window.Operativa.mostrar('conductores');await a.esperar();a.atras();assert.ok(a.llamadas.includes('atrasConductores'));
  });
  // app.js real con un documento simulado: solo importa su función de ingreso.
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
    let error='';window.Conductores.ingresar(usuario,'clave-de-prueba').catch(e=>{error=e.message;});
    for(let i=0;i<10;i++)await new Promise(r=>setImmediate(r));
    return {datos,llamadas,error,leer:k=>JSON.parse(datos.get(k))};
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
    const h={},borradas=[],abiertas=['despachos-v17','operativa-v17','operativa-v23','otra-app-v1','despachos-portal','workbox-precache'];
    vm.runInNewContext(leer('sw.js'),{self:{addEventListener:(n,f)=>h[n]=f,clients:{claim:async()=>{}}},URL,
      caches:{keys:async()=>abiertas,delete:async k=>borradas.push(k)}});
    let listo;h.activate({waitUntil:p=>listo=p});await listo;
    assert.deepEqual(borradas,['despachos-v17','operativa-v17']);
    assert.doesNotMatch(leer('sw.js'),/caches\.match\(/);
  });
  await caso('la pantalla de conductor queda oculta bajo el ingreso y Producción',async()=>{
    const css=leer('index.html');
    for(const a of ['ingreso','produccion'])assert.ok(css.includes('html[data-area='+a+'] body>:not(.op-full):not(#opAviso):not(#bloqueo):not(.toast)'));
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
      assert.deepEqual(llamadas,[['descargar',L.apkUrl(ver.apk)]]);
      assert.ok(barras.at(-1).includes('Versión '+ver.apk+' lista'));
      document.hidden=true;alOcultar();
      assert.equal(llamadas.some(x=>x[0]==='instalar'),!rastreo);
    }
  });
  console.log(total+' pruebas de integración OK');
})().catch(e=>{console.error(e);process.exit(1);});
