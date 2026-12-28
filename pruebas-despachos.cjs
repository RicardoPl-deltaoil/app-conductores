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
// Iniciar ruta: solo vehículos con preoperacional APTA hoy o habilitados por el jefe.
const bloque=n=>{const b=code.split('function '+n+'(')[1];return 'function '+n+'('+b.slice(0,b.indexOf('\nfunction '));};
const flota={vehiculos:[{placa:'AAA111'},{placa:'BBB222',conductor:'ana'},{placa:'CCC333'}],preop:{obligatoria:true,items:['x'],fecha:'2026-12-24',estado:{AAA111:'APTO',CCC333:'HABILITADO',BBB222:'NO APTO'}}};
const v={LS:{cfg:'c'},get:()=>flota,today:()=>'2026-12-24',preopLocal:()=>null,ses:()=>({user:'ana'})};
for(const n of ['vehiculoOk','vehiculosDisponibles','vehiculoSugerido'])vm.runInNewContext(bloque(n).split('\n//')[0],v);
assert.equal(v.vehiculosDisponibles().map(x=>x.placa).join(),'AAA111,CCC333');
assert.equal(v.vehiculoSugerido({vehiculo:'CCC333'}),'CCC333');
assert.equal(v.vehiculoSugerido({vehiculo:'BBB222'}),'');
v.preopLocal=()=>({vehiculo:'AAA111',resultado:'APTO'});
assert.equal(v.vehiculoSugerido({}),'AAA111');
v.preopLocal=()=>null;flota.preop.estado={CCC333:'HABILITADO'};
assert.equal(v.vehiculoSugerido({}),'CCC333');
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
console.log('31 comprobaciones OK');
