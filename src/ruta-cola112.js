// Cola local de operaciones de ruta. No cambia la ruta oficial hasta confirmación RPC.
export class RutaCola112 {
 constructor(db,actor,rpc,uuid=()=>crypto.randomUUID()){if(!actor)throw Error('Sesión requerida');Object.assign(this,{db,actor,rpc,uuid});}
 rows(){return this.db.getAll('SELECT * FROM lc_ruta_cola112 WHERE actor=? ORDER BY orden',[this.actor]);}
 async aperturasAislables(rows=undefined,{permitirRutaActiva=false}={}){
  if(!globalThis.navigator?.onLine)return new Set();
  const {data,error}=await this.rpc('lc_ruta112_consultar',{});
  if(error||!data||!Object.hasOwn(data,'ruta')||(!permitirRutaActiva&&data.ruta!==null))return new Set();
  rows=rows||await this.rows();const ids=new Set();
  for(const row of rows){if(data.ruta?.id===row.ruta||row.estado!=='CONFLICTO'||row.error!=='RUTA_YA_ABIERTA'||JSON.parse(row.solicitud).p_accion!=='ABRIR'||rows.filter(x=>x.ruta===row.ruta).length!==1)continue;
   const confirmation=await this.rpc('lc_confirmacion112',{p_tipo:'RUTA',p_solicitud:JSON.parse(row.solicitud)});
   const correction=await this.rpc('lc_consultar_correccion112',{p_ruta:row.ruta});
   if(!confirmation.error&&confirmation.data?.estado==='SIN_CONFIRMACION'&&!correction.error&&correction.data===null)ids.add(row.id);
  }return ids;
 }
 async conflictosHistoricos(){
  const rows=await this.rows();
  const ids=await this.aperturasAislables(rows,{permitirRutaActiva:true});
  const orders=await this.db.getAll('SELECT * FROM lc_cola_local');
  return new Set(rows.filter(x=>ids.has(x.id)&&!orders.some(o=>JSON.parse(o.solicitud).p_pedido?.ruta_id===x.ruta)).map(x=>x.id));
 }
 async enqueue(action,payload){if(!['ABRIR','GASTO','CERRAR'].includes(action))throw Error('Acción inválida');const id=this.uuid();const datos=structuredClone(payload);datos.ocurrido_en=datos.ocurrido_en||new Date().toISOString();const ruta=action==='ABRIR'?'r112-'+id:datos.ruta;if(!ruta)throw Error('Ruta requerida');const aislables=action==='ABRIR'?await this.aperturasAislables():new Set();await this.db.writeTransaction(async tx=>{const rows=await tx.getAll('SELECT * FROM lc_ruta_cola112 WHERE actor=? ORDER BY orden',[this.actor]);const last=rows.filter(x=>x.ruta===ruta);if(last.some(x=>JSON.parse(x.solicitud).p_accion==='CERRAR'))throw Error('Ruta con cierre registrado');if(action==='ABRIR'){const orders=await tx.getAll('SELECT * FROM lc_cola_local WHERE actor=?',[this.actor]);if(rows.some(x=>JSON.parse(x.solicitud).p_accion==='ABRIR'&&x.estado!=='CONFIRMADO'&&!(aislables.has(x.id)&&x.estado==='CONFLICTO'&&x.error==='RUTA_YA_ABIERTA'&&rows.filter(y=>y.ruta===x.ruta).length===1&&!orders.some(o=>JSON.parse(o.solicitud).p_pedido?.ruta_id===x.ruta))))throw Error('Apertura pendiente');}const args={p_op:id,p_accion:action,p_datos:datos};await tx.execute('INSERT INTO lc_ruta_cola112(id,actor,ruta,orden,creado,solicitud,estado) VALUES(?,?,?,?,?,?,?)',[id,this.actor,ruta,(rows.at(-1)?.orden||0)+1,new Date().toISOString(),JSON.stringify(args),'PENDIENTE']);});return {id,ruta};}
 async update(id,estado,respuesta,error){await this.db.execute('UPDATE lc_ruta_cola112 SET estado=?,respuesta=?,error=? WHERE id=? AND actor=?',[estado,respuesta?JSON.stringify(respuesta):null,error||null,id,this.actor]);}
 async reactivarCorreccion(id){
 if(this.running)throw Error('Sincronización en curso');
 const row=(await this.rows()).find(x=>x.id===id);if(!row||row.estado!=='CONFLICTO'||JSON.parse(row.solicitud).p_accion!=='ABRIR')throw Error('Apertura en conflicto requerida');
 const {data,error}=await this.rpc('lc_consultar_correccion112',{p_ruta:row.ruta});if(error)throw Error(error.message);if(!data||data.ruta!==row.ruta||data.apertura!==id||data.estado!=='AUTORIZADA')throw Error('No existe autorización aplicable');
 if(this.running)throw Error('Sincronización en curso');
 await this.db.writeTransaction(async tx=>{const current=(await tx.getAll('SELECT * FROM lc_ruta_cola112 WHERE actor=? AND id=?',[this.actor,id]))[0];if(!current||current.estado!=='CONFLICTO'||current.solicitud!==row.solicitud)throw Error('La operación cambió; vuelva a consultar');await tx.execute('UPDATE lc_ruta_cola112 SET estado=? WHERE actor=? AND id=?',['PENDIENTE',this.actor,id]);});return data;
 }
 send(){if(!this.running)this.running=this.process().finally(()=>{this.running=null});return this.running;}
 async process(){const blocked=new Set();for(const row of await this.rows()){if(row.estado==='CONFIRMADO')continue;if(blocked.has(row.ruta))continue;if(row.estado==='CONFLICTO'){blocked.add(row.ruta);continue;}const args=JSON.parse(row.solicitud);if(args.p_accion==='CERRAR'){const orders=await this.db.getAll('SELECT * FROM lc_cola_local WHERE actor=?',[this.actor]);const bloqueantes=orders.filter(o=>!['CONFIRMADO','SUSTITUIDO','CANCELADO_LOCAL'].includes(o.estado)&&JSON.parse(o.solicitud).p_pedido?.ruta_id===row.ruta);if(bloqueantes.length){const resumen=bloqueantes.slice(0,3).map(o=>(o.pedido_id||o.id)+' ('+o.estado+')').join(', ');await this.update(row.id,'PENDIENTE',null,'CIERRE_ESPERA_VENTAS: '+resumen+'. Revise Gestión → Cola de ventas; no vuelva a cobrar.');blocked.add(row.ruta);continue;}}await this.update(row.id,'ENVIANDO');try{const {data,error}=await this.rpc('lc_ruta112',args);if(error){const msg=error.message||String(error);const conflict=/^(VEHICULO_NO_DISPONIBLE|ODOMETRO_INVALIDO|RUTA_YA_ABIERTA|RUTA_NO_ACTIVA_O_AJENA|INVENTARIO_ABIERTO|RUTA_ANTERIOR_SIN_RESPONSABLE|OPERACION_CONFLICTIVA|RUTA_INCONSISTENTE|RECORRIDO_YA_CERRADO|FECHA_OPERACION_INVALIDA|CORRECCION_REVOCADA|CORRECCION_SOLICITUD_NO_COINCIDE|CORRECCION_ESTADO_INVALIDO|CORRECCION_APERTURA_PENDIENTE)$/.test(msg);await this.update(row.id,conflict?'CONFLICTO':'PENDIENTE',null,msg);if(conflict){blocked.add(row.ruta);continue;}break;}if(data?.ok!==true||data.op!==row.id||data.ruta!==row.ruta)throw Error('Confirmación inválida');await this.update(row.id,'CONFIRMADO',data);}catch(e){await this.update(row.id,'PENDIENTE',null,e.message);break;}}}
}
const queues=new Map();
export function colaRuta(actor){if(!window.LCCloud?.db)throw Error('SQLite no disponible');if(!queues.has(actor))queues.set(actor,new RutaCola112(window.LCCloud.db,actor,async(name,args)=>{const sb=window.LC_SUPABASE;const {data}=await sb.auth.getSession();if(data?.session?.user?.id!==actor)throw Error('Sesión diferente');return sb.rpc(name,args);}));return queues.get(actor);}
