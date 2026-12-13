// Copia los archivos de la app web a www/ para empaquetarlos en el APK.
const fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..'),out=path.join(root,'www');
fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(path.join(out,'icons'),{recursive:true});fs.mkdirSync(path.join(out,'vendor','leaflet'),{recursive:true});
['index.html','app.js','gps.js','config.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','vendor/leaflet/leaflet.js','vendor/leaflet/leaflet.css'].forEach(f=>fs.copyFileSync(path.join(root,f),path.join(out,f)));
console.log('www listo');
