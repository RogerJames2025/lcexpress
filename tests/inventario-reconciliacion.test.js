import test from 'node:test';
import assert from 'node:assert/strict';
import {Inventario37} from '../src/inventario37.js';
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:true}});
const row=(id,accion,datos,estado='CONFLICTO')=>({id,estado,solicitud:JSON.stringify({p_operacion:id,p_accion:accion,p_datos:datos,p_device:'dev'})});
function fixture(rows,toma='ANULADO',estado=async()=>({data:{estado:'AUSENTE'}})){
 const sent=[];const db={getAll:async(sql,args)=>sql.includes('WHERE id=?')?rows.filter(r=>r.id===args[0]):rows,writeTransaction:async fn=>fn(db),execute:async(sql,args)=>{const r=rows.find(r=>r.id===args.at(-1));r.estado=args[0];r.respuesta=args[1];}};
 const q=new Inventario37(db,'actor','dev',async req=>{sent.push(req);return {data:{ok:true}}},estado,async()=>({data:{estado:toma}}));return {q,sent};
}
test('toma anulada no bloquea ajuste y conserva evidencia',async()=>{const rows=[row('old','APORTAR',{inventario_id:'i'}),row('new','AJUSTAR',{items:[]},'PENDIENTE')];const {q,sent}=fixture(rows);await q.process();assert.equal(rows[0].estado,'DESCARTADO');assert.equal(JSON.parse(rows[0].respuesta).motivo,'TOMA_ANULADA_OPERACION_AUSENTE');assert.equal(rows[1].estado,'CONFIRMADO');assert.deepEqual(sent.map(x=>x.p_operacion),['new']);});
test('toma activa o aceptada no se clasifica como histórica',async()=>{for(const state of ['EN_CONTEO','ACEPTADO']){const {q}=fixture([row('old','APORTAR',{inventario_id:'i'})],state);assert.equal((await q.historicos()).size,0);}});
test('ajuste conflictivo nunca se aísla',async()=>{const {q,sent}=fixture([row('old','AJUSTAR',{}),row('new','AJUSTAR',{},'PENDIENTE')]);await q.process();assert.equal(sent.length,0);});
test('confirmación exacta recuperada sin reenviar',async()=>{const rows=[row('old','AJUSTAR',{items:[]})];const {q,sent}=fixture(rows,'ANULADO',async()=>({data:{estado:'CONFIRMADO',solicitud:{device:'dev',datos:{items:[]},accion:'AJUSTAR'},resultado:{ok:true}}}));await q.process();assert.equal(rows[0].estado,'CONFIRMADO');assert.equal(sent.length,0);});
test('confirmación distinta conserva conflicto',async()=>{const rows=[row('old','AJUSTAR',{items:[]})];const {q,sent}=fixture(rows,'ANULADO',async()=>({data:{estado:'CONFIRMADO',solicitud:{device:'otro',datos:{items:[]},accion:'AJUSTAR'},resultado:{ok:true}}}));await q.process();assert.equal(rows[0].estado,'CONFLICTO');assert.equal(sent.length,0);});

for(const data of [{},{ok:false},null])test('respuesta incompleta conserva aporte '+JSON.stringify(data),async()=>{const rows=[row('new','APORTAR',{inventario_id:'i'},'PENDIENTE')];const {q}=fixture(rows,'EN_CONTEO');q.rpc=async()=>({data});const original=rows[0].solicitud;await q.process();assert.equal(rows[0].estado,'PENDIENTE');assert.equal(rows[0].solicitud,original);});
test('confirmación oficial incompleta no confirma conflicto',async()=>{const rows=[row('old','AJUSTAR',{})];const {q}=fixture(rows,'ANULADO',async()=>({data:{estado:'CONFIRMADO',solicitud:{device:'dev',datos:{},accion:'AJUSTAR'},resultado:{}}}));await q.process();assert.equal(rows[0].estado,'CONFLICTO');});

for(const estado of ['PENDIENTE','ENVIANDO'])test('aporte '+estado+' de toma anulada no bloquea ajuste posterior',async()=>{const rows=[row('old','APORTAR',{inventario_id:'i'},estado),row('new','AJUSTAR',{},'PENDIENTE')];const original=rows[0].solicitud;const {q,sent}=fixture(rows);await q.process();assert.equal(rows[0].estado,'DESCARTADO');assert.equal(rows[0].solicitud,original);assert.deepEqual(sent.map(x=>x.p_operacion),['new']);});
test('pendiente sin consulta oficial exitosa no se aísla',async()=>{const {q}=fixture([row('old','APORTAR',{inventario_id:'i'},'PENDIENTE')],'ANULADO',async()=>({error:{message:'offline'}}));assert.equal((await q.historicos()).size,0);});

test('archivo local persistente no requiere consultar nuevamente',async()=>{const rows=[row('old','APORTAR',{inventario_id:'i'})];const {q,sent}=fixture(rows);await q.process();q.estadoRpc=async()=>{throw Error('offline')};await q.process();assert.equal(rows[0].estado,'DESCARTADO');assert.equal(sent.length,0);});
