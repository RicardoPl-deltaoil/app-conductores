const assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const code=fs.readFileSync('app.js','utf8');
// Toma de app.js las funciones por nombre, sin arrancar la app.
const bloque=n=>{const i=code.indexOf('\nfunction '+n+'(');assert.ok(i>=0,n);const b=code.slice(i+1);const una=b.split('\n')[0];
  if(/\}\s*$/.test(una)&&(una.match(/\{/g)||[]).length===(una.match(/\}/g)||[]).length)return una;return b.slice(0,b.indexOf('\n}')+2);};
const ctx=(extra,...nombres)=>{const c=Object.assign({FIN:['ENTREGADO','RECOGIDO','CANCELADO'],VIAJES_DESDE:'2026-12-30',KM_MAX_VIAJE:6000},extra);for(const n of nombres)vm.runInNewContext(bloque(n),c);return c;};
const igual=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b));
const hoy='2027-01-05';
const s=(id,estado,extra)=>({id,estado,documento:'F-'+id,vehiculo:'AAA111',rutaId:'R1',fechaProgramada:hoy,...extra});

const c=ctx({},'today','fin','vencido','pendienteReal','etiqueta','conViaje','placaDe','paraSalir','bloqueoEntrega','viajeLocal','viajesVivos','viajeDeGasto');
assert.equal(c.today(Date.parse('2026-12-19T04:59:59Z')),'2026-12-18');
// Las rutas ya no vencen; lo programado antes de los viajes conserva la regla vieja.
assert.equal(c.vencido(s('a','PROGRAMADO',{fechaProgramada:'2027-01-04'}),hoy),false);
assert.equal(c.vencido(s('a','PROGRAMADO',{fechaProgramada:'2026-12-20'}),hoy),true);
assert.equal(c.vencido(s('a','PROGRAMADO',{fechaProgramada:'2026-12-20',viajeId:'V'}),hoy),false);
assert.equal(c.pendienteReal(s('a','EN RUTA'),[{servicioId:'a'}]),true);
// Nombres de estado.
const ab={id:'V1'};
assert.equal(c.etiqueta(s('a','PROGRAMADO'),null),'PROGRAMADO');
assert.equal(c.etiqueta(s('a','PROGRAMADO',{viajeId:'V1'}),ab),'EN RUTA');
assert.equal(c.etiqueta(s('a','EN RUTA',{viajeId:'V1'}),ab),'ENTREGANDO');
assert.equal(c.etiqueta(s('a','PROGRAMADO',{viajeId:'V1',pausada:'SI'}),ab),'PAUSADA');
assert.equal(c.etiqueta(s('a','ENTREGADO',{pausada:'SI'}),ab),'ENTREGADO');
// Salida: lo de hoy y lo atrasado, por vehículo; lo futuro y lo que ya salió no.
igual(c.paraSalir([s('a','PROGRAMADO'),s('b','PROGRAMADO',{fechaProgramada:'2027-01-04',rutaId:'R2'}),s('c','PROGRAMADO',{fechaProgramada:'2027-01-06'}),s('d','PROGRAMADO',{viajeId:'V0'}),s('e','ENTREGADO'),s('f','PROGRAMADO',{vehiculo:''})],hoy),
  [{vehiculo:'AAA111',ids:['a','b'],rutas:['R1','R2'],fecha:'2027-01-04'}]);
// Una entrega a la vez, en cualquier orden, y solo después de la salida.
const l=[s('a','PROGRAMADO',{viajeId:'V1',orden:1}),s('b','PROGRAMADO',{viajeId:'V1',orden:2})];
assert.equal(c.bloqueoEntrega(l[1],l,ab),null);
assert.equal(c.bloqueoEntrega(l[1],l,null).salida,true);
assert.equal(c.bloqueoEntrega(l[1],[{...l[0],estado:'EN RUTA'},l[1]],ab).otra.id,'a');
// El viaje sin señal: la salida y la llegada en cola ya cuentan.
const salida={fn:'despSalida',args:[{id:'V1',vehiculo:'AAA111',km:100,fechaHora:'2027-01-05T13:00:00Z'}],servicios:['a','b'],rutas:['R1']};
const llegada={fn:'despLlegada',args:[{id:'L1',vehiculo:'AAA111',km:180,fechaHora:'2027-01-05T20:00:00Z'}],servicios:['a','b']};
const ahora=Date.parse('2027-01-05T21:00:00Z');
assert.equal(c.viajeLocal(undefined,[salida],ahora).abierto.id,'V1');
let v=c.viajeLocal(undefined,[salida,llegada],ahora);assert.equal(v.abierto,null);assert.equal(v.reciente.kmLlegada,180);
assert.equal(c.viajeLocal(undefined,[salida,llegada],ahora+2*86400000).reciente,null);
let ll=c.conViaje([s('a','ENTREGADO'),s('b','PROGRAMADO')],[salida]);assert.equal(ll[1].viajeId,'V1');
ll=c.conViaje([s('a','ENTREGADO'),s('b','PROGRAMADO'),s('n','NOVEDAD')],[salida,llegada]);igual(ll.map(x=>x.estado),['ENTREGADO','NO ENTREGADO','NOVEDAD']);
// Gasto en la ruta del viaje abierto o del que acaba de llegar.
assert.equal(c.viajeDeGasto({abierto:{id:'V1',rutas:['R1']}},'R1').id,'V1');
assert.equal(c.viajeDeGasto({abierto:{id:'V2',rutas:['R9']},reciente:{id:'V1',rutas:['R1']}},'R1').id,'V1');
assert.equal(c.viajeDeGasto({abierto:{id:'V1',rutas:['R1']}},'R2'),null);
assert.equal(c.viajeDeGasto({abierto:{id:'V1',rutas:[]}},'').id,'V1');

// Kilometraje.
const cola=[],k=ctx({LS:{cfg:'c'},get:()=>({km:{ultimos:{AAA111:1000}}}),outbox:()=>cola},'ultimoKm','errorKm');
assert.equal(k.ultimoKm('aaa111'),1000);
cola.push({fn:'despSalida',args:[{vehiculo:'AAA111',km:1010}]});assert.equal(k.ultimoKm('AAA111'),1010);
assert.match(k.errorKm('1009',1010),/menor/);assert.equal(k.errorKm('4000',1010),'');assert.match(k.errorKm('10800',1010),/6000/);assert.match(k.errorKm('10,5',1010),/enteros/);assert.equal(k.errorKm('1.080',1010),'');
// La llegada debe ser mayor que la salida, no igual.
assert.match(k.errorKm('1010',1010,1010),/mayor que el de salida \(1010\)/);assert.match(k.errorKm('1009',1010,1010),/mayor que el de salida/);assert.equal(k.errorKm('1011',1010,1010),'');

// Preoperacional de cualquier vehículo: varias al día; la habilitación del jefe manda sobre un NO APTO.
const flota={preop:{obligatoria:true,items:['x'],fecha:hoy,estado:{AAA111:'APTO',CCC333:'HABILITADO',BBB222:'NO APTO'},mias:[{vehiculo:'CCC333',resultado:'NO APTO'}]}};
let guardado=null;
const p=ctx({LS:{cfg:'c'},today:()=>hoy,get:(key,d)=>key==='dp_preop_hoy'?guardado||d:flota,set:(key,x)=>{guardado=x;},outbox:()=>[]},'preopLocal','guardarPreop','limpiarPreop','vehiculoOk','estadoPreop','preopsDeHoy');
assert.ok(p.vehiculoOk('AAA111'));assert.ok(p.vehiculoOk('CCC333'));assert.ok(!p.vehiculoOk('BBB222'));assert.ok(!p.vehiculoOk('DDD444'));
p.guardarPreop('DDD444','APTO');p.guardarPreop('CCC333','NO APTO');assert.ok(p.vehiculoOk('DDD444'));assert.ok(p.vehiculoOk('CCC333'));
igual(p.preopsDeHoy().map(x=>x.vehiculo+' '+x.resultado),['CCC333 HABILITADO','DDD444 APTO']);
p.limpiarPreop(flota);igual(Object.keys(guardado.v),['DDD444']);

// Buscador de clientes por nombre o NIT, sin tildes.
const b=ctx({},'norm','buscarClientes');
const dir=[['Lubricantes Bogotá SAS','900123','1','Calle 1','Bogotá','300'],['Taller Norte','800999','0','Cra 2','Chía','']];
assert.equal(b.buscarClientes(dir,'bogota lub').length,1);assert.equal(b.buscarClientes(dir,'800999')[0][0],'Taller Norte');assert.equal(b.buscarClientes(dir,'a').length,0);

// Gastos: foto obligatoria salvo en peajes, nota en «Otro» y sin combustible.
const g=ctx({},'errorGasto'),base={tipo:'PEAJE',valor:18500,fecha:hoy,nota:'',fotos:0},err=x=>g.errorGasto({...base,...x},hoy);
assert.equal(err({}),'');assert.match(err({tipo:'ALIMENTACION'}),/foto/);assert.equal(err({tipo:'ALIMENTACION',fotos:1}),'');
assert.match(err({tipo:'OTRO',fotos:1}),/nota/);assert.match(err({valor:10.5}),/pesos/);assert.match(err({fecha:'2027-01-06'}),/fecha/);
assert.doesNotMatch(code.match(/var TIPOS_GASTO=.*/)[0],/COMBUSTIBLE/);
console.log('Pruebas de despachos OK');
// Una salida rechazada retiene lo que depende de ella; lo demás se sigue enviando.
const r=ctx({},'porMandar','retener','dependientes');
const op=(k,fn,extra,a)=>({k,fn,args:[a||{}],...extra});
const bandeja=[op('p','despPreoperacional'),op('s','despSalida',{servicios:['a','b'],retenido:'ya salió'},{id:'V1',vehiculo:'AAA111'}),op('e','despCambiarEstado',{servicioId:'a'},{viajeId:'V1'}),op('g','despGasto',{},{viajeId:'V1'}),op('m','despEnviarMensaje'),op('l','despLlegada',{},{vehiculo:'AAA111'}),op('g2','despGasto',{},{viajeId:'V1'}),op('o','despCambiarEstado',{servicioId:'z'},{viajeId:'V9'})];
igual(r.porMandar(bandeja).map(x=>x.k),['p','m','o']);
igual(r.dependientes(bandeja,bandeja[1]).map(x=>x.k),['e','g','l','g2']);
const x=op('s','despSalida');assert.ok(r.retener(x,'no'));assert.equal(x.retenido,'no');assert.ok(!r.retener(op('e','despCambiarEstado'),'no'));
console.log('Pruebas de registros retenidos OK');
