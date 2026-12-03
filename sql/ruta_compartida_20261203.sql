CREATE OR REPLACE FUNCTION public.lc_pedido_versionado_prueba(p_operacion uuid, p_revision bigint, p_accion text, p_pedido jsonb, p_items jsonb, p_device_id text, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE a uuid:=auth.uid(); pid text:=p_pedido->>'id'; req jsonb; anterior record; rev bigint; respuesta jsonb; existe boolean; nombre text; afectados text[]; tardia boolean:=false;
BEGIN
 IF a IS NULL OR NOT EXISTS(SELECT 1 FROM public.perfiles WHERE id=a AND activo IS TRUE) THEN RAISE EXCEPTION 'USUARIO_NO_AUTORIZADO'; END IF;
 IF p_operacion IS NULL OR p_revision IS NULL OR p_revision<0 OR coalesce(pid,'')='' OR p_accion IS NULL OR p_accion NOT IN ('GUARDAR','ANULAR') THEN RAISE EXCEPTION 'SOLICITUD_INVALIDA'; END IF;
 IF p_accion='ANULAR' AND NOT EXISTS(SELECT 1 FROM public.perfiles WHERE id=a AND activo IS TRUE AND upper(btrim(rol))='ADMIN') THEN RAISE EXCEPTION 'ADMIN_REQUERIDO'; END IF;
 req:=jsonb_build_object('revision',p_revision,'accion',p_accion,'pedido',p_pedido,'items',p_items,'device',p_device_id,'motivo',p_motivo);
 PERFORM pg_advisory_xact_lock(hashtextextended('LCEXPRESS_OPERACION:'||p_operacion::text,0));
 SELECT * INTO anterior FROM public.lc_operacion_pedido_prueba WHERE operacion_id=p_operacion;
 IF FOUND THEN
  IF anterior.actor IS DISTINCT FROM a OR anterior.solicitud IS DISTINCT FROM req THEN RAISE EXCEPTION 'OPERACION_ID_REUTILIZADO'; END IF;
  RETURN anterior.respuesta;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('LCEXPRESS_PEDIDO:'||pid,0));
 PERFORM 1 FROM public.pedidos WHERE id=pid FOR UPDATE; existe:=FOUND;
 SELECT revision INTO rev FROM public.lc_revision_pedido_prueba WHERE pedido_id=pid; rev:=coalesce(rev,0);
 IF rev<>p_revision THEN RETURN jsonb_build_object('ok',false,'codigo','REVISION_DESACTUALIZADA','revision',rev); END IF;
 SELECT coalesce(array_agg(DISTINCT producto_id),ARRAY[]::text[]) INTO afectados FROM public.pedido_detalle WHERE pedido_id=pid;
 IF p_accion='GUARDAR' THEN
  -- Vendedor asignado puede diferir del usuario autenticado.
  -- El usuario autenticado sigue siendo responsable de la operacion.
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok',false,'codigo','VENDEDOR_PEDIDO_INVALIDO','revision',rev);
  END IF;
  IF jsonb_array_length(p_items)=0 OR EXISTS(
    SELECT 1 FROM jsonb_array_elements(p_items) AS i
    WHERE NOT EXISTS(
      SELECT 1 FROM public.perfiles v
      WHERE v.id::text=i->>'vendedor_id' AND v.activo IS TRUE
    )
  ) THEN
    RETURN jsonb_build_object('ok',false,'codigo','VENDEDOR_PEDIDO_INVALIDO','revision',rev);
  END IF;

  -- Validar después del replay exacto y bajo el bloqueo del pedido.
  IF existe THEN
   IF EXISTS(SELECT 1 FROM public.pedidos p WHERE p.id=pid AND (p.ruta_id IS DISTINCT FROM nullif(p_pedido->>'ruta_id','') OR coalesce(p.ruta_nombre,'') IS DISTINCT FROM coalesce(p_pedido->>'ruta_nombre',''))) THEN
    RETURN jsonb_build_object('ok',false,'codigo','RUTA_HISTORICA_INMUTABLE','revision',rev);
   END IF;
   IF EXISTS(SELECT 1 FROM public.pedidos p JOIN public.lc_ruta_control112 c ON c.ruta=p.ruta_id WHERE p.id=pid AND p.fecha IS DISTINCT FROM (p_pedido->>'fecha')::timestamptz) THEN
    RETURN jsonb_build_object('ok',false,'codigo','DATOS_RUTA_INVALIDOS','revision',rev);
   END IF;
   IF EXISTS(SELECT 1 FROM public.pedidos p JOIN public.lc_ruta_control112 c ON c.ruta=p.ruta_id WHERE p.id=pid AND c.actor<>a) AND NOT EXISTS(SELECT 1 FROM public.perfiles WHERE id=a AND activo IS TRUE AND upper(btrim(rol))='ADMIN') THEN
    RETURN jsonb_build_object('ok',false,'codigo','RUTA_AJENA','revision',rev);
   END IF;
  ELSE
   -- Mismo bloqueo de fila que usa CERRAR: serializa venta y cierre.
   PERFORM 1 FROM public.lc_ruta_control112 c JOIN public.rutas r ON r.id=c.ruta
    WHERE c.ruta=nullif(p_pedido->>'ruta_id','') AND (c.actor=a OR EXISTS(SELECT 1 FROM public.perfiles v WHERE v.id=a AND v.activo IS TRUE AND upper(btrim(v.rol)) IN ('ADMIN','VENDEDOR'))) AND c.abierta
      AND r.actor112=c.actor AND r.estado='ABIERTA' AND r.eliminado_en IS NULL
    FOR UPDATE OF c;
   IF NOT FOUND THEN
    -- Sólo la solicitud exacta autorizada puede pasar por la ruta cerrada.
    PERFORM 1 FROM public.lc_ruta_control112 c JOIN public.rutas r ON r.id=c.ruta
     JOIN public.lc_venta_tardia112 t ON t.ruta=c.ruta
     WHERE c.ruta=nullif(p_pedido->>'ruta_id','') AND c.actor=a AND NOT c.abierta
       AND r.actor112=a AND r.estado='CERRADA' AND r.eliminado_en IS NULL
       AND t.operacion=p_operacion AND t.actor=a AND t.pedido=pid AND t.solicitud=req AND t.aplicado IS NULL AND t.revocado_en IS NULL
       AND (p_pedido->>'fecha')::timestamptz BETWEEN r.inicio AND r.fin
     FOR UPDATE OF c,t;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'codigo','RUTA_NO_ACTIVA_O_AJENA','revision',rev); END IF;
    tardia:=true;
   END IF;
   IF nullif(p_pedido->>'fecha','') IS NULL OR NOT isfinite((p_pedido->>'fecha')::timestamptz) OR (p_pedido->>'fecha')::timestamptz>statement_timestamp()+interval '5 minutes' OR EXISTS(SELECT 1 FROM public.rutas r WHERE r.id=p_pedido->>'ruta_id' AND (coalesce(p_pedido->>'ruta_nombre','') IS DISTINCT FROM r.nombre OR (p_pedido->>'fecha')::timestamptz<r.inicio)) THEN
    RETURN jsonb_build_object('ok',false,'codigo','DATOS_RUTA_INVALIDOS','revision',rev);
   END IF;

  END IF;

  
 IF existe THEN
  SELECT numero INTO nombre FROM public.pedidos WHERE id=pid;
 ELSE
  LOOP
   nombre:='PED'||public.lc_formato_correlativo_prueba(nextval('public.lc_correlativo_pedido_prueba'));
   EXIT WHEN NOT EXISTS(SELECT 1 FROM public.pedidos WHERE numero=nombre);
  END LOOP;
 END IF;
 p_pedido:=jsonb_set(p_pedido,'{numero}',to_jsonb(nombre),true);
 BEGIN
  PERFORM set_config('lcexpress.operacion33',p_operacion::text,true); PERFORM set_config('lcexpress.revision33',p_revision::text,true); respuesta:=public.lc_guardar_pedido_atomico(p_pedido,p_items,a,p_device_id);
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM='SALDO_PUNTOS_INSUFICIENTE' THEN RETURN jsonb_build_object('ok',false,'codigo','SALDO_PUNTOS_INSUFICIENTE','revision',rev,'mensaje','Saldo insuficiente; revise el cobro'); END IF;
  IF SQLERRM LIKE 'PROMOCION_%' THEN RETURN jsonb_build_object('ok',false,'codigo','PROMOCION_REVISAR','revision',rev,'mensaje',SQLERRM); END IF;
 IF SQLERRM='AUTORIZACION_COSTO_REQUERIDA' THEN RETURN jsonb_build_object('ok',false,'codigo','AUTORIZACION_COSTO_REQUERIDA','revision',rev); END IF; IF SQLERRM LIKE 'STOCK_INSUFICIENTE:%' THEN
   RETURN jsonb_build_object('ok',false,'codigo','STOCK_INSUFICIENTE','mensaje',SQLERRM,'revision',rev,'productos',coalesce((SELECT jsonb_agg(jsonb_build_object('producto_id',x.id,'solicitado',x.qty,'stock',p.cantidad,'disponible',greatest(0,coalesce(p.cantidad,0)+coalesce((SELECT sum(d.cantidad) FROM public.pedido_detalle d WHERE d.pedido_id=pid AND d.producto_id=x.id AND d.eliminado_en IS NULL),0)))) FROM (SELECT i->>'producto_id' id,sum((i->>'cantidad')::numeric) qty FROM jsonb_array_elements(p_items) i GROUP BY 1) x LEFT JOIN public.productos p ON p.id=x.id),'[]'::jsonb));
  END IF;
  RAISE;
 END;
 respuesta:=respuesta||jsonb_build_object('numero',nombre);
 
 ELSE
  IF NOT existe THEN RAISE EXCEPTION 'PEDIDO_NO_EXISTE'; END IF;
  IF coalesce(btrim(p_motivo),'')='' THEN RAISE EXCEPTION 'MOTIVO_REQUERIDO'; END IF;
  -- Identidad de autorización obtenida de sesión, no del teléfono.
  nombre:=a::text;
  respuesta:=public.lc_anular_pedido_atomico(pid,p_motivo,a,nombre,a,nombre,p_device_id);
 END IF;
 IF respuesta->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'OPERACION_NO_CONFIRMADA'; END IF;
 IF NOT coalesce((respuesta->>'ya_anulado')::boolean,false) THEN
  rev:=rev+1;
  INSERT INTO public.lc_revision_pedido_prueba VALUES(pid,rev) ON CONFLICT(pedido_id) DO UPDATE SET revision=excluded.revision;
 END IF;
 respuesta:=respuesta||jsonb_build_object('revision',rev,'operacion_id',p_operacion,'pedido_id',pid);
 respuesta:=respuesta||jsonb_build_object('stock_revisiones',coalesce((SELECT jsonb_object_agg(p.id,p.lc_stock_revision) FROM public.productos p WHERE p.id=ANY(afectados) OR p.id IN (SELECT d.producto_id FROM public.pedido_detalle d WHERE d.pedido_id=pid)), '{}'::jsonb));
 
 INSERT INTO public.lc_operacion_pedido_prueba VALUES(p_operacion,a,req,respuesta);
 IF tardia THEN UPDATE public.lc_venta_tardia112 SET aplicado=clock_timestamp() WHERE operacion=p_operacion; END IF;
 RETURN respuesta;
END; $function$
