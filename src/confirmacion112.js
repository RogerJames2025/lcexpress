// Recuperación de respuestas oficiales: no reenvía solicitudes de escritura.
export async function recuperarConfirmacion112(q,tipo,id){
 const tabla=tipo==='RUTA'?'lc_ruta_cola112':tipo==='PEDIDO'?'lc_cola_local':null;
 if(!tabla)throw Error('Tipo inválido');
 // La consulta oficial es de solo lectura; la escritura usa comparación transaccional.
 const leer=async tx=>(await tx.getAll(`SELECT * FROM ${tabla} WHERE id=? AND actor=?`,[id,q.actor]))[0];
 const r=await leer(q.db);
 if(!r||!['PENDIENTE','CONFLICTO','ENVIANDO'].includes(r.estado))throw Error('Operación no recuperable');
 const {local_base,...solicitud}=JSON.parse(r.solicitud);
 const {data,error}=await q.rpc('lc_confirmacion112',{p_tipo:tipo,p_solicitud:solicitud});
 if(error)throw Error(error.message);
 const alias=tipo==='PEDIDO'&&data?.estado==='CONFIRMACION_ALIAS';
 const equivalente=tipo==='PEDIDO'&&(data?.estado==='CONFIRMACION_EQUIVALENTE'||alias);
 if(data?.estado!=='CONFIRMACION_EXACTA'&&!equivalente)return {estado:data?.estado||'RESPUESTA_INVALIDA'};
 const v=data.respuesta;
 if(v?.ok!==true||(tipo==='RUTA'?(v.op!==id||v.ruta!==r.ruta):(v.operacion_id!==(equivalente?data.operacion_oficial:id)||(alias?(data.operacion_local!==id||data.pedido_local!==r.pedido_id||data.pedido_oficial!==v.pedido_id||v.pedido_id===r.pedido_id):v.pedido_id!==r.pedido_id)|| (equivalente&&(!data.operacion_oficial||data.operacion_oficial===id)))))throw Error('Confirmación oficial inválida');
 await q.db.writeTransaction(async tx=>{
  const actual=await leer(tx);
  if(!actual||actual.solicitud!==r.solicitud||actual.estado!==r.estado||actual.respuesta!==r.respuesta||actual.error!==r.error)throw Error('La operación cambió; consulte nuevamente');
  await tx.execute(`UPDATE ${tabla} SET estado=?,respuesta=?,error=? WHERE id=? AND actor=?`,['CONFIRMADO',JSON.stringify(equivalente?{...v,operacion_local:id,confirmacion_equivalente:true,...(alias?{pedido_local:r.pedido_id,confirmacion_alias:true}:{})}:v),null,id,q.actor]);
 });
 return {estado:'CONFIRMACION_EXACTA'};
}
