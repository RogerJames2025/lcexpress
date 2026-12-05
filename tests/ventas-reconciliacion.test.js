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
