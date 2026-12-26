import {recuperarConfirmacion112} from './confirmacion112.js';
import { evidenciaRuta112, descargarEvidenciaRuta112 } from './ruta-revision112.js';
import {rutaLocalActiva} from './ruta-dependencias112.js';
import { colaRuta } from "./ruta-cola112.js";
import { sincronizarRutaPedidos } from './lab18.js';
import { consultarCatalogoRuta } from "./ruta-catalogo112.js";
// Interfaz de ruta: operaciones oficiales, reintento con UUID persistente.
const node=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n};
function field(form,label,type='text',value=''){const l=node('label',label),i=node('input');i.type=type;i.value=value;i.required=true;l.className='field';l.append(i);form.append(l);return i}
function select(form,label,options){const l=node('label',label),s=node('select');l.className='field';for(const [v,t] of options){const o=node('option',t);o.value=v;s.append(o)}l.append(s);form.append(l);return s}
function btn(form,label,cls='green'){const b=node('button',label);b.type='submit';b.className='btn '+cls;form.append(b);return b}
async function rpc(name,args={}){if(!navigator.onLine)throw Error('Conexión requerida para confirmar esta operación.');const {data,error}=await window.LC_SUPABASE.rpc(name,args);if(error)throw Error(error.message);return data}
// Un solo procesador por actor, compartido por botones, ventas y sincronización automática.
window.LCSyncRutaPedidos112=sincronizarRutaPedidos;
async function abrir(host,ctx){if(!ctx.actor)throw Error('Sesión requerida');const key='lcexpress_ruta112_op_'+ctx.actor;let busy=false;const status=node('p');status.className='hint';
const q=colaRuta(ctx.actor);
async function render(){host.replaceChildren(status);const data=await consultarCatalogoRuta(ctx.actor,window.LCCloud?.db,()=>rpc('lc_ruta112_consultar'));const rows=await q.rows();let historicos=new Set();try{historicos=await q.conflictosHistoricos();}catch(e){console.warn('No se pudo verificar conflicto histórico',e);}const pending=rows.filter(x=>!['CONFIRMADO','ARCHIVADO'].includes(x.estado)&&!historicos.has(x.id));let r=data.ruta;
// Reconstruct the local view from durable requests, never from an in-memory draft.
for(const row of pending){const op=JSON.parse(row.solicitud),d=op.p_datos;if(op.p_accion==='ABRIR'&&row.estado!=='CONFLICTO'&&!r)r={id:row.ruta,nombre:d.nombre,codigo:'PROVISIONAL',estado:'ABIERTA',vehiculo:d.vehiculo,km_inicio:d.km,gastos:0,provisional:true};else if(r?.id===row.ruta&&op.p_accion==='GASTO')r={...r,gastos:Number(r.gastos||0)+Number(d.monto)};else if(r?.id===row.ruta&&op.p_accion==='CERRAR')r={...r,estado:'CIERRE_PENDIENTE'};}
ctx.cambio(r?.estado==='ABIERTA'&&!pending.some(x=>x.estado==='CONFLICTO'&&x.ruta===r.id)?r:null);
status.textContent=(data.provisional?'Catálogo provisional · última consulta: '+new Date(data.fecha).toLocaleString('es-SV')+'. ':'')+(pending.length?'Operaciones locales pendientes: '+pending.length+'. ':'');
const legacy=JSON.parse(localStorage.getItem(key)||'null');
if(legacy){status.textContent='Existe una operación anterior pendiente. Debe confirmarla con internet antes de registrar nuevas operaciones.';const f=node('form');btn(f,'Reintentar operación anterior');f.onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;try{const result=await rpc('lc_ruta112',legacy);if(!result?.ok||result.op!==legacy.p_op)throw Error('Confirmación inválida');localStorage.removeItem(key);await render();}catch(e){status.textContent=e.message;}finally{busy=false;}};host.append(f);return;}
async function send(action,payload){if(busy)return;busy=true;for(const b of host.querySelectorAll('button'))b.disabled=true;try{await q.enqueue(action,payload);if(navigator.onLine)await window.LCSyncRutaPedidos112(ctx.actor);await render();}catch(e){status.textContent=e.message+' · Revise las operaciones locales antes de repetir.';}finally{busy=false;for(const b of host.querySelectorAll('button'))b.disabled=false;}}
if(pending.length){const f=node('form');btn(f,'Sincronizar operaciones pendientes');f.onsubmit=async e=>{e.preventDefault();if(busy)return;if(!navigator.onLine){status.textContent='Sin conexión. La operación se conserva y se sincronizará automáticamente al regresar Internet.';return;}busy=true;try{status.textContent='Consultando confirmación de la operación pendiente…';const antes=await q.rows();await window.LCSyncRutaPedidos112(ctx.actor);const despues=await q.rows();await render();const restantes=despues.filter(x=>x.estado!=='CONFIRMADO');if(restantes.length){const detalle=restantes[0].error||'La confirmación oficial todavía no está disponible';status.textContent='Operaciones pendientes: '+restantes.length+'. '+detalle+'. No se eliminó ninguna operación.';}else if(antes.some(x=>x.estado!=='CONFIRMADO')){status.textContent='Todas las operaciones de ruta quedaron confirmadas.';}}catch(e){status.textContent='No se pudo sincronizar: '+(e?.message||String(e));}finally{busy=false;}};host.append(f);const conflict=pending.find(x=>x.estado==='CONFLICTO');if(conflict){host.append(node('p','Conflicto conservado: '+conflict.error+'. Requiere revisión; no se eliminarán los datos.'));const evidence=await evidenciaRuta112(window.LCCloud.db,ctx.actor,conflict.ruta);host.append(node('p','Ruta: '+evidence.ruta),node('p','Operaciones conservadas: '+evidence.operaciones.length+' · Pedidos locales: '+evidence.pedidos.length));for(const row of evidence.operaciones){const a=JSON.parse(row.solicitud);host.append(node('p',a.p_accion+' · '+row.estado+' · '+(a.p_datos.ocurrido_en||row.creado)+(row.error?' · '+row.error:'')));}const exportBtn=node('button','Exportar evidencia para revisión administrativa');exportBtn.type='button';exportBtn.className='btn';exportBtn.onclick=async()=>{try{if(!await window.LCDialog.confirm('El archivo contiene datos de ventas y clientes. Compártalo únicamente con el administrador autorizado. ¿Exportar?'))return;await descargarEvidenciaRuta112(window.LCCloud.db,ctx.actor,conflict.ruta);}catch(e){status.textContent=e.message;}};host.append(exportBtn);const recover=node('button','Recuperar confirmación oficial');recover.type='button';recover.className='btn';recover.onclick=async()=>{if(busy)return;busy=true;recover.disabled=true;try{const result=await recuperarConfirmacion112(q,'RUTA',conflict.id);if(result.estado==='CONFIRMACION_EXACTA'){await render();}else status.textContent=result.estado+' · Sin cambios locales.';}catch(e){status.textContent=e.message;}finally{busy=false;recover.disabled=false;}};host.append(recover);if(JSON.parse(conflict.solicitud).p_accion==='ABRIR'){const correction=node('button','Consultar y aplicar corrección autorizada');correction.type='button';correction.className='btn';correction.onclick=async()=>{if(busy)return;busy=true;correction.disabled=true;try{if(!await window.LCDialog.confirm('¿Reactivar la apertura original con la corrección autorizada por el administrador?'))return;await q.reactivarCorreccion(conflict.id);await window.LCSyncRutaPedidos112(ctx.actor);await render();}catch(e){status.textContent=e.message;}finally{busy=false;correction.disabled=false;}};host.append(correction);}if(r){if(pending.some(x=>x.ruta===r.id))return;}else{const aislables=await q.aperturasAislables(rows);const orders=await q.db.getAll('SELECT * FROM lc_cola_local WHERE actor=?',[ctx.actor]);if(data.provisional||!pending.every(x=>aislables.has(x.id)&&!orders.some(o=>JSON.parse(o.solicitud).p_pedido?.ruta_id===x.ruta)))return;host.append(node('p','La apertura rechazada se conserva para auditoría. Puede iniciar una nueva ruta con conexión al servidor.'));}}}
if(r?.estado==='CIERRE_PENDIENTE'){host.append(node('p','Cierre guardado localmente. Sincronice antes de iniciar otra ruta.'));return;}
if(!r){const f=node('form');f.className='lc111-form';const name=field(f,'Nombre de la ruta');const type=select(f,'¿La ruta se realizará en vehículo?',[['NO','No'],['SI','Sí']]);const group=node('div');f.append(group);const vehicle=select(group,'Vehículo',[['','Seleccione'],...data.vehiculos.map(v=>[v.id,v.placa+' · '+v.descripcion])]);const km=field(group,'Kilometraje real inicial','number');km.min='0';km.step='0.1';const info=node('p');group.append(info);const reason=select(group,'Motivo de kilómetros entre rutas',[['NO_CLASIFICADO','No clasificado'],['PERSONAL','Uso personal'],['ADMINISTRATIVO','Uso administrativo'],['MANTENIMIENTO','Mantenimiento'],['OTRO','Otro']]);const notes=field(group,'Observaciones del kilometraje');notes.required=false;notes.maxLength=500;function update(reset=false){const v=data.vehiculos.find(x=>x.id===vehicle.value);group.hidden=type.value!=='SI';vehicle.required=km.required=!group.hidden;vehicle.disabled=km.disabled=reason.disabled=notes.disabled=group.hidden;if(v&&reset){km.value=v.km;km.min=v.km;}const diff=v?Number(km.value)-Number(v.km):0;info.textContent=v?'Último odómetro: '+v.km+' km · Diferencia: '+diff+' km':'Seleccione un vehículo disponible';reason.parentElement.hidden=notes.parentElement.hidden=!(diff>0);notes.required=!group.hidden&&diff>0&&reason.value==='OTRO';}type.onchange=()=>update(true);vehicle.onchange=()=>update(true);km.oninput=reason.onchange=()=>update();update();btn(f,'Confirmar inicio de ruta');f.onsubmit=e=>{e.preventDefault();if(ctx.inventario()){status.textContent='Finalice la toma física primero.';return;}void send('ABRIR',{nombre:name.value.trim().toUpperCase(),vehiculo:type.value==='SI'?vehicle.value:null,km:type.value==='SI'?km.value:null,motivo_km:reason.value,notas_km:notes.value});};host.append(f);return;}
host.append(node('h3',r.nombre+' · '+r.codigo),node('p','Gastos registrados: $'+Number(r.gastos||0).toFixed(2)));const g=node('form');g.className='lc111-form';const cat=select(g,'Categoría',[['COMBUSTIBLE','Combustible'],['VIATICOS','Viáticos / alimentación'],['PEAJES','Peajes'],['OTROS','Otros']]);const amount=field(g,'Importe ($)','number');amount.min='0.01';amount.step='0.01';const concept=field(g,'Concepto');concept.maxLength=500;btn(g,'Registrar gasto en esta ruta');g.onsubmit=e=>{e.preventDefault();void send('GASTO',{ruta:r.id,categoria:cat.value,monto:amount.value,notas:concept.value});};host.append(g);const f=node('form');f.className='lc111-form';let km;if(r.vehiculo){km=field(f,'Kilometraje final real','number');km.min=r.km_inicio;km.step='0.1';const dist=node('p','Inicio: '+r.km_inicio+' km');f.append(dist);km.oninput=()=>dist.textContent='Distancia: '+(Number(km.value)-Number(r.km_inicio))+' km';}btn(f,'Confirmar cierre de ruta','red');f.onsubmit=e=>{e.preventDefault();void send('CERRAR',{ruta:r.id,km:km?.value??null});};host.append(f);}
await render();
// Consultar cambios oficiales mientras el formulario esté visible, sin cerrar el diálogo
// ni reemplazar campos que el usuario esté editando.
let ultimaFirmaRuta112=null,consultaRutaBusy112=false;
const actualizarRutaVisible112=async()=>{
 if(consultaRutaBusy112||busy||!navigator.onLine||!host.isConnected||document.hidden)return;
 if(host.contains(document.activeElement)&&/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName))return;
 consultaRutaBusy112=true;
 try{
  const remoto=await rpc('lc_ruta112_consultar');
  const firma=JSON.stringify([remoto?.ruta?.id||null,remoto?.ruta?.estado||null,remoto?.ruta?.fin||null,remoto?.ruta?.actualizado||null]);
  if(ultimaFirmaRuta112===null){ultimaFirmaRuta112=firma;return;}
  if(firma!==ultimaFirmaRuta112){ultimaFirmaRuta112=firma;await render();window.dispatchEvent(new CustomEvent('lcexpress-ruta-sincronizada',{detail:{actor:ctx.actor,origen:'servidor'}}));}
 }catch(e){console.warn('Consulta de ruta oficial',e)}
 finally{consultaRutaBusy112=false;}
};
const intervaloRuta112=setInterval(()=>{
 if(!host.isConnected){clearInterval(intervaloRuta112);return;}
 void actualizarRutaVisible112();
},12000);
}
// Sincronización automática de operaciones de ruta: sin intervención manual.
// Conserva los conflictos para revisión y nunca elimina operaciones de la cola.
let rutaAutoSyncBusy112=false;
async function sincronizarRutaPendiente112(){
 if(rutaAutoSyncBusy112||!navigator.onLine||!window.LCCloud?.db||!window.LC_SUPABASE||typeof window.LCSyncRutaPedidos112!=='function')return;
 rutaAutoSyncBusy112=true;
 try{
  const {data:{session},error}=await window.LC_SUPABASE.auth.getSession();
  if(error||!session?.user?.id)return;
  const actor=session.user.id,q=colaRuta(actor),rows=await q.rows();
  const pendientes=rows.filter(r=>!['CONFIRMADO','ARCHIVADO'].includes(r.estado));
  // Consultar confirmaciones exactas sin reenviar operaciones rechazadas.
  for(const row of pendientes.filter(r=>r.estado==='CONFLICTO')){
   try{await recuperarConfirmacion112(q,'RUTA',row.id);}catch(e){console.warn('Confirmación de ruta pendiente de revisión',e);}
  }
  await q.archivarHistoricos();
  const actuales=(await q.rows()).filter(r=>!['CONFIRMADO','ARCHIVADO'].includes(r.estado));
  if(actuales.some(r=>r.estado!=='CONFLICTO'))await window.LCSyncRutaPedidos112(actor);
  const restantes=(await q.rows()).filter(r=>!['CONFIRMADO','ARCHIVADO'].includes(r.estado));
  if(restantes.length!==pendientes.length){
   window.dispatchEvent(new CustomEvent('lcexpress-ruta-sincronizada',{detail:{actor,pendientes:restantes.length}}));
  }
 }catch(e){console.warn('Sincronización automática de ruta pendiente',e)}
 finally{rutaAutoSyncBusy112=false;}
}
setInterval(()=>{void sincronizarRutaPendiente112()},15000);
window.addEventListener('online',()=>{void sincronizarRutaPendiente112()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void sincronizarRutaPendiente112()});
window.addEventListener('lcexpress-cloud-ready',()=>{void sincronizarRutaPendiente112()});
window.LCRuta112={abrir,async conflictosHistoricos(actor){return colaRuta(actor).conflictosHistoricos();},async activa(actor,oficial){return rutaLocalActiva(window.LCCloud.db,actor,oficial);},async bloqueada(actor,id){const rows=await colaRuta(actor).rows();return rows.some(x=>x.ruta===id&&JSON.parse(x.solicitud).p_accion==='CERRAR');}};
