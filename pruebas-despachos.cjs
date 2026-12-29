const assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const code=fs.readFileSync('app.js','utf8');
const ctx={FIN:['ENTREGADO','RECOGIDO','CANCELADO']};
for(const name of ['today','fin','anterior','vencido','pendienteReal']){
 const block=code.split('function '+name+'(')[1];
 vm.runInNewContext('function '+name+'('+block.slice(0,block.indexOf(block.startsWith('){return')||name==='fin'?'\n':'\n}')+(name==='fin'||name==='today'?0:2)).split(name==='today'?'\n':'///')[0],ctx);
}
let s={id:'a',rutaId:'b',orden:2,fechaProgramada:'2026-12-18',estado:'EN RUTA'};
assert.equal(ctx.today(Date.parse('2026-12-19T04:59:59Z')),'2026-12-18');
assert.equal(ctx.today(Date.parse('2026-12-19T05:00:00Z')),'2026-12-19');
for(const estado of ['PROGRAMADO','EN RUTA','NOVEDAD','ENTREGADO','RECOGIDO','CANCELADO']){
 assert.equal(ctx.vencido({...s,estado},'2026-12-19'),!ctx.FIN.includes(estado));
 assert.equal(ctx.vencido({...s,estado},'2026-12-18'),false);
}
assert.equal(ctx.pendienteReal({...s,pendiente:true},[]),false);
assert.equal(ctx.pendienteReal(s,[{servicioId:'a'}]),true);
assert.equal(ctx.pendienteReal(s,[{fn:'despRegistrarServicio',args:[s]}]),true);
assert.ok(ctx.anterior(s,[{...s,id:'z',orden:1}]));
assert.ok(!ctx.anterior(s,[{...s,id:'z',orden:1,estado:'NOVEDAD'}]));
// El vehículo lo pone la ruta: solo sale si tiene preoperacional APTA hoy o lo habilitó el jefe.
const bloque=n=>{const b=code.split('function '+n+'(')[1];return 'function '+n+'('+b.slice(0,b.indexOf('\nfunction ')).split('\n//')[0];};
const flota={preop:{obligatoria:true,items:['x'],fecha:'2026-12-24',estado:{AAA111:'APTO',CCC333:'HABILITADO',BBB222:'NO APTO'}}};
let salidas=[],avisos=[];
const v={LS:{cfg:'c'},get:()=>flota,today:ms=>ms==null?'2026-12-24':ctx.today(ms),fin:s=>ctx.FIN.includes(s.estado)||s.estado==='NO ENTREGADO',preopLocal:()=>null,
 modal:h=>{avisos.push(h);},$:()=>({addEventListener(){}}),esc:x=>x,cerrarModal(){},cambiar:(s,e)=>salidas.push(e+' '+s.vehiculo),ir(){},state:{}};
for(const n of ['vehiculoOk','placaDe','viajeActual','iniciarRuta','puedeGasto','puedeLlegada'])vm.runInNewContext(bloque(n),v);
for(const vehiculo of ['AAA111','CCC333','BBB222','DDD444',''])v.iniciarRuta({vehiculo});
assert.equal(salidas.join(),'EN RUTA AAA111,EN RUTA CCC333');
assert.equal(avisos.length,3);assert.match(avisos[2],/sin vehículo/);
// Viaje en curso, gastos y llegada.
const hoy='2026-12-24',p=(id,estado,extra)=>({id,estado,vehiculo:'AAA111',rutaId:'R1',ruta:'Norte',fechaProgramada:hoy,...extra});
const viaje=(l,m={})=>v.viajeActual(l,m,hoy);
assert.equal(viaje([p('a','PROGRAMADO',{vehiculo:''}),p('b','CANCELADO')]),null);
let t=viaje([p('a','PROGRAMADO')]);assert.equal(t.vehiculo,'AAA111');assert.ok(!v.puedeLlegada(t));assert.ok(v.puedeGasto(t));
assert.ok(!v.puedeGasto(viaje([p('a','PROGRAMADO',{vehiculo:'DDD444'})])));
assert.ok(!v.puedeLlegada(viaje([p('a','ENTREGADO'),p('b','PROGRAMADO')])));
assert.ok(!v.puedeLlegada(viaje([p('a','ENTREGADO'),p('b','EN RUTA')])));
t=viaje([p('a','ENTREGADO'),p('b','NOVEDAD'),p('c','CANCELADO')]);assert.ok(v.puedeLlegada(t));assert.equal(t.ids.join(),'a,b');
assert.equal(viaje([p('a','ENTREGADO')],{a:hoy}),null);
assert.equal(viaje([p('a','ENTREGADO'),p('z','PROGRAMADO',{vehiculo:'CCC333',rutaId:'R2'})],{a:hoy}).vehiculo,'CCC333');
assert.equal(viaje([p('z','PROGRAMADO',{vehiculo:'CCC333',rutaId:'R2'}),p('a','ENTREGADO')]).vehiculo,'AAA111');
// Viaje de ayer sin llegada marcada: sigue pendiente; lo de hace días ya no.
assert.ok(v.puedeLlegada(viaje([p('a','ENTREGADO',{fechaProgramada:'2026-12-23',actualizadoEn:'2026-12-23T20:00:00Z'})])));
assert.equal(viaje([p('a','ENTREGADO',{fechaProgramada:'2026-12-20',actualizadoEn:'2026-12-20T20:00:00Z'})]),null);
// Kilometraje de llegada: nunca menor que el último registrado.
const cola=[],k={LS:{cfg:'c'},get:()=>({km:{ultimos:{AAA111:1000}}}),outbox:()=>cola};
for(const n of ['ultimoKm','errorKm'])vm.runInNewContext(bloque(n).split('\n//')[0],k);
assert.equal(k.ultimoKm('aaa111'),1000);
cola.push({fn:'despPreoperacional',args:[{vehiculo:'AAA111',km:'1010'}]});
assert.equal(k.ultimoKm('AAA111'),1010);
assert.match(k.errorKm('1009',1010),/menor/);
assert.match(k.errorKm('10800',1010),/2000/);
assert.match(k.errorKm('10,5',1010),/enteros/);
assert.equal(k.errorKm('1.080',1010),'');
assert.equal(k.errorKm('1010',1010),'');
// Estado del carro asignado: manda la habilitación del jefe sobre un NO APTO local.
for(const n of ['estadoPreop','errorGasto','tiposGasto'])vm.runInNewContext(bloque(n),Object.assign(v,{TIPOS_GASTO:[['PEAJE'],['PARQUEADERO'],['COMBUSTIBLE'],['ALIMENTACION'],['HOSPEDAJE'],['OTRO']]}));
assert.equal(v.estadoPreop('BBB222'),'NO APTO');assert.equal(v.estadoPreop('DDD444'),'');
v.preopLocal=()=>({vehiculo:'DDD444',resultado:'APTO'});assert.equal(v.estadoPreop('DDD444'),'APTO');
v.preopLocal=()=>({vehiculo:'CCC333',resultado:'NO APTO'});assert.equal(v.estadoPreop('CCC333'),'HABILITADO');
// Gastos: foto obligatoria salvo en peajes y nota obligatoria en «Otro».
const g={tipo:'PEAJE',valor:18500,fecha:hoy,nota:'',fotos:0},err=x=>v.errorGasto({...g,...x},true,hoy);
assert.equal(err({}),'');assert.match(err({tipo:'ALIMENTACION'}),/foto/);assert.equal(err({tipo:'ALIMENTACION',fotos:1}),'');
assert.match(err({tipo:'OTRO',fotos:1}),/nota/);assert.match(err({valor:10.5}),/pesos/);assert.match(err({fecha:'2026-12-25'}),/fecha/);
assert.equal(v.errorGasto({...g,tipo:'HOSPEDAJE'},false,hoy),'');
assert.equal(v.tiposGasto(false).length,3);assert.equal(v.tiposGasto(true).length,6);
console.log('Pruebas de despachos OK');
