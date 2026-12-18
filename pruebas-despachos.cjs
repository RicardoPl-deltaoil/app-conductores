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
console.log('19 comprobaciones OK');
