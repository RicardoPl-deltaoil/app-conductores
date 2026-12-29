// Copia los archivos de la app web a www/ para empaquetarlos en el APK.
const fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..'),out=path.join(root,'www');
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(path.join(out,'icons'),{recursive:true});fs.mkdirSync(path.join(out,'vendor','leaflet'),{recursive:true});fs.mkdirSync(path.join(out,'produccion'),{recursive:true});
['index.html','operativa.js','actualizador.js','app.js','gps.js','config.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','vendor/leaflet/leaflet.js','vendor/leaflet/leaflet.css','produccion/index.html','produccion/config.js','produccion/logica.js','produccion/app.js','produccion/planta.css'].forEach(f=>fs.copyFileSync(path.join(root,f),path.join(out,f)));
if(process.env.APP_PRUEBAS==='1')require('./pruebas.js')(root,out);
console.log('www listo');
