// Convierte www/ en la app "Operativa Pruebas". Nunca debe apuntar al servidor real.
const fs=require('fs'),path=require('path');
const url=v=>(v||'').trim();
module.exports=function(root,out){
  const editar=(f,fn)=>{const p=path.join(out,f);fs.writeFileSync(p,fn(fs.readFileSync(p,'utf8')));};
  const poner=(f,env)=>{
    const real=(fs.readFileSync(path.join(root,f),'utf8').match(/API_URL:\s*'([^']*)'/)||[])[1];
    if(real===undefined)throw new Error('No se encontró API_URL en '+f);
    const prueba=url(process.env[env]);
    if(prueba&&prueba===real)throw new Error(env+' es el servidor real: la app de pruebas no puede usarlo.');
    if(prueba&&!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(prueba))throw new Error(env+' no es una dirección /exec de Apps Script.');
    // Sin servidor de pruebas queda vacía: la app dice que no está conectada.
    editar(f,s=>s.replace(/API_URL:\s*'[^']*'/,()=>"API_URL:'"+prueba+"'").replace(/UPDATE_URL:\s*'[^']*'/,"UPDATE_URL:''"));
    editar(f,s=>s+'\nwindow.CONFIG.PRUEBAS=true;\n');
  };
  poner('config.js','PRUEBAS_API_URL');
  poner('produccion/config.js','PRUEBAS_API_URL_PRODUCCION');
  // Franja visible para no confundirla con la real.
  const franja='<style>body::after{content:"PRUEBAS";position:fixed;left:50%;bottom:0;transform:translateX(-50%);z-index:99999;background:#ffb300;color:#000;font:700 10px sans-serif;padding:2px 10px;border-radius:6px 6px 0 0;pointer-events:none}</style>';
  ['index.html','produccion/index.html'].forEach(f=>editar(f,s=>s.replace('</head>',franja+'</head>')));
};
