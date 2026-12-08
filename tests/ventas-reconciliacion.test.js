import test from 'node:test';
import assert from 'node:assert/strict';
import {Queue} from '../src/lab18.js';
Object.defineProperty(globalThis.navigator,'onLine',{value:true,configurable:true});
function setup(exact){
 const row={id:'op',actor:'actor',pedido_id:'pedido',estado:'CONFLICTO',solicitud:JSON.stringify({p_operacion:'op',p_pedido:{id:'pedido'}}),respuesta:null,error:null};
 const calls=[];
 const db={getAll:async()=>[{...row}],writeTransaction:async fn=>fn(db),execute:async(sql,args)=>{row.estado=args[0];row.respuesta=args[1];}};
 const q=new Queue(db,'actor',async(name,args)=>{calls.push(name);return {data:exact?{estado:'CONFIRMACION_EXACTA',respuesta:{ok:true,operacion_id:'op',pedido_id:'pedido'}}:{estado:'SIN_CONFIRMACION'}}});
 return {q,row,calls};
}
test('recupera confirmación exacta sin reenviar venta',async()=>{const {q,row,calls}=setup(true);await q.reconciliarConflictos();assert.equal(row.estado,'CONFIRMADO');assert.deepEqual(calls,['lc_confirmacion112']);});
test('conserva venta sin confirmación oficial',async()=>{const {q,row,calls}=setup(false);await q.reconciliarConflictos();assert.equal(row.estado,'CONFLICTO');assert.deepEqual(calls,['lc_confirmacion112']);});

function tardia(autorizada){
 const actor='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222';
 const row={id,actor,pedido_id:'pedido',estado:'CONFLICTO',solicitud:JSON.stringify({p_operacion:id,p_revision:0,p_accion:'GUARDAR',p_pedido:{id:'pedido',ruta_id:'ruta'},p_items:[{vendedor_id:actor}],p_device_id:'tablet'}),respuesta:JSON.stringify({codigo:'RUTA_NO_ACTIVA_O_AJENA'}),error:null};
 const calls=[],db={getAll:async()=>[{...row}],writeTransaction:async fn=>fn(db),execute:async(sql,args)=>{row.estado=args[0];}};
 const q=new Queue(db,actor,async(name,args)=>{calls.push(name);return {data:name==='lc_confirmacion112'?{estado:'SIN_CONFIRMACION'}:autorizada?{estado:'AUTORIZADA',operacion:id}:null};});
 return {q,row,calls};
}
for(const autorizada of [true,false])test('venta tardía '+(autorizada?'autorizada se reactiva':'sin autorización se conserva'),async()=>{const {q,row,calls}=tardia(autorizada);const original=row.solicitud;await q.reconciliarConflictos();assert.equal(row.estado,autorizada?'PENDIENTE':'CONFLICTO');assert.equal(row.solicitud,original);assert.deepEqual(calls,['lc_confirmacion112','lc_consultar_venta_tardia112']);});

for(const estado of ['PENDIENTE','ENVIANDO'])for(const exact of [true,false])test('recuperación tras interrupción '+estado+' '+exact,async()=>{const {q,row,calls}=setup(exact);row.estado=estado;row.error='Failed to fetch';const original=row.solicitud;await q.reconciliarConflictos();assert.equal(row.estado,exact?'CONFIRMADO':estado);assert.equal(row.solicitud,original);assert.deepEqual(calls,['lc_confirmacion112']);});
test('sin conexión no consulta ni cambia la venta',async()=>{const {q,row,calls}=setup(true);row.estado='PENDIENTE';row.error='Failed to fetch';Object.defineProperty(globalThis.navigator,'onLine',{value:false,configurable:true});try{await q.reconciliarConflictos();assert.equal(row.estado,'PENDIENTE');assert.deepEqual(calls,[]);}finally{Object.defineProperty(globalThis.navigator,'onLine',{value:true,configurable:true});}});

test('envío espera reconciliación activa y no duplica procesadores',async()=>{const {q}=setup(true);let liberar;const espera=new Promise(resolve=>{liberar=resolve;});q.reconciling=espera.finally(()=>{q.reconciling=null;});let envios=0;q.process=async()=>{envios++;await Promise.resolve();};const a=q.send(),b=q.send();await Promise.resolve();assert.equal(envios,0);liberar();await Promise.all([a,b]);assert.equal(envios,1);});

for(const solicitud of ['{','null','[]'])test('solicitud inválida aislada: '+solicitud,async()=>{
 const id='22222222-2222-4222-8222-222222222222';
 const rows=[{id:'mal',estado:'PENDIENTE',solicitud},{id,estado:'PENDIENTE',pedido_id:'pedido',solicitud:JSON.stringify({p_operacion:id,p_pedido:{id:'pedido'}})}];
 const q=new Queue({},'actor',async()=>({data:{ok:true,operacion_id:id,pedido_id:'pedido'}}));
 q.rows=async()=>rows;
 q.update=async(id,estado,respuesta)=>{const row=rows.find(r=>r.id===id);row.estado=estado;row.respuesta=respuesta;};
 await q.process();
 assert.equal(rows[0].estado,'CONFLICTO');assert.equal(rows[0].respuesta.codigo,'SOLICITUD_LOCAL_INVALIDA');assert.equal(rows[0].solicitud,solicitud);assert.equal(rows[1].estado,'CONFIRMADO');
});

test('cola offline conserva solicitud sin intentar escritura',async()=>{const {q,row,calls}=setup(true);row.estado='PENDIENTE';const original=row.solicitud;Object.defineProperty(globalThis.navigator,'onLine',{value:false,configurable:true});try{await q.process();assert.equal(row.estado,'PENDIENTE');assert.equal(row.solicitud,original);assert.deepEqual(calls,[]);}finally{Object.defineProperty(globalThis.navigator,'onLine',{value:true,configurable:true});}});

for(const data of [null,{},''])test('respuesta vacía conserva venta pendiente '+JSON.stringify(data),async()=>{const id='22222222-2222-4222-8222-222222222222';const row={id,estado:'PENDIENTE',pedido_id:'pedido',solicitud:JSON.stringify({p_operacion:id,p_pedido:{id:'pedido'}})};const q=new Queue({},'actor',async()=>({data}));q.rows=async()=>[row];q.update=async(id,estado,respuesta,error)=>{row.estado=estado;row.error=error;};const original=row.solicitud;await q.process();assert.equal(row.estado,'PENDIENTE');assert.equal(row.solicitud,original);assert.match(row.error,/Respuesta incompleta/);});

for(const valido of [true,false])test('confirmación equivalente '+valido,async()=>{const {q,row,calls}=setup(false);const original=row.solicitud;q.rpc=async(name)=>{calls.push(name);return {data:{estado:'CONFIRMACION_EQUIVALENTE',operacion_oficial:'oficial',respuesta:{ok:true,operacion_id:'oficial',pedido_id:valido?'pedido':'otro',stock_revisiones:{p0002:10}}}}};await q.reconciliarConflictos();assert.equal(row.estado,valido?'CONFIRMADO':'CONFLICTO');assert.equal(row.solicitud,original);assert.deepEqual(calls,['lc_confirmacion112']);if(valido){const r=JSON.parse(row.respuesta);assert.equal(r.operacion_local,'op');assert.equal(r.operacion_id,'oficial');assert.equal(r.stock_revisiones.p0002,10);}});
