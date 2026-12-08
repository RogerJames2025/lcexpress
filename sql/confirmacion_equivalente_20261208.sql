CREATE OR REPLACE FUNCTION public.lc_confirmacion112(p_tipo text, p_solicitud jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE a uuid:=auth.uid(); oid uuid; g public.lc_gestion_ops111%ROWTYPE; p public.lc_operacion_pedido_prueba%ROWTYPE; req jsonb; rid text; coincidencias bigint;
BEGIN
 IF a IS NULL OR NOT EXISTS(SELECT 1 FROM public.perfiles WHERE id=a AND activo=true) THEN RAISE EXCEPTION 'SESION_INVALIDA'; END IF;
 IF jsonb_typeof(p_solicitud) IS DISTINCT FROM 'object' OR octet_length(p_solicitud::text)>5000000 THEN RAISE EXCEPTION 'SOLICITUD_INVALIDA'; END IF;
 IF p_tipo='RUTA' THEN
  oid:=(p_solicitud->>'p_op')::uuid;
  IF oid IS NULL OR coalesce(p_solicitud->>'p_accion','') NOT IN ('ABRIR','GASTO','CERRAR') THEN RAISE EXCEPTION 'SOLICITUD_INVALIDA'; END IF;
  rid:=CASE WHEN p_solicitud->>'p_accion'='ABRIR' THEN 'r112-'||oid::text ELSE p_solicitud->'p_datos'->>'ruta' END;
  SELECT * INTO g FROM public.lc_gestion_ops111 WHERE id=oid AND actor=a;
  IF NOT FOUND THEN RETURN jsonb_build_object('estado','SIN_CONFIRMACION'); END IF;
  IF g.accion IS DISTINCT FROM 'RUTA112_'||(p_solicitud->>'p_accion') OR g.datos IS DISTINCT FROM p_solicitud->'p_datos' OR g.resultado->>'ruta' IS DISTINCT FROM rid THEN RETURN jsonb_build_object('estado','IDENTIFICADOR_CONFLICTIVO'); END IF;
  RETURN jsonb_build_object('estado','CONFIRMACION_EXACTA','respuesta',g.resultado);
 ELSIF p_tipo='PEDIDO' THEN
  oid:=(p_solicitud->>'p_operacion')::uuid;
  IF oid IS NULL THEN RAISE EXCEPTION 'SOLICITUD_INVALIDA'; END IF;
  req:=jsonb_build_object('revision',p_solicitud->'p_revision','accion',p_solicitud->'p_accion','pedido',p_solicitud->'p_pedido','items',p_solicitud->'p_items','device',p_solicitud->'p_device_id','motivo',p_solicitud->'p_motivo');
  SELECT * INTO p FROM public.lc_operacion_pedido_prueba WHERE operacion_id=oid AND actor=a;
  IF NOT FOUND THEN
   IF EXISTS(SELECT 1 FROM public.lc_operacion_pedido_prueba WHERE operacion_id=oid) THEN RETURN jsonb_build_object('estado','IDENTIFICADOR_CONFLICTIVO'); END IF;
   SELECT count(*) INTO coincidencias FROM public.lc_operacion_pedido_prueba x WHERE x.actor=a AND x.solicitud=req;
   IF coincidencias=1 THEN
    SELECT * INTO p FROM public.lc_operacion_pedido_prueba x WHERE x.actor=a AND x.solicitud=req;
    IF p.respuesta->>'ok'='true' AND p.respuesta->>'pedido_id'=req->'pedido'->>'id' AND p.respuesta->>'operacion_id'=p.operacion_id::text THEN
     RETURN jsonb_build_object('estado','CONFIRMACION_EQUIVALENTE','respuesta',p.respuesta,'operacion_oficial',p.operacion_id);
    END IF;
   END IF;
   RETURN jsonb_build_object('estado','SIN_CONFIRMACION');
  END IF;
  IF p.solicitud IS DISTINCT FROM req THEN RETURN jsonb_build_object('estado','IDENTIFICADOR_CONFLICTIVO'); END IF;
  RETURN jsonb_build_object('estado','CONFIRMACION_EXACTA','respuesta',p.respuesta);
 END IF;
 RAISE EXCEPTION 'TIPO_INVALIDO';
END; $function$
