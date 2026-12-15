-- ==========================================================================
-- Vehículos · avisos de vencimientos (póliza, verificación, próximo mantenimiento)
--
-- Cada día a las 8:00 (hora del centro) se revisa lo capturado en el módulo de
-- vehículos (js/vehiculos.js) y, si algo vence en 30, 15, 7, 3 o 1 día, vence hoy
-- o ya venció (cada semana mientras siga vencido), cada persona del módulo recibe
-- UN aviso con todo lo que toca. Va por la misma fila que los de la Agenda y
-- Seguimiento (agenda_alertas_envios → función agenda-alertas) y, en la app de
-- Android, por app_avisos.
--
-- ¿Quién lo recibe?
--   · Quien tiene «Coord. Auditoría» (coord-auditoria) en sus vistas: sí, salvo que
--     diga «Ya no quiero avisos».
--   · Quien ve todo (admin, superadmin, sin lista de vistas): sólo si lo activa.
--
-- Se puede correr más de una vez.
-- ==========================================================================

-- 1. Lo que cada quien eligió ---------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vehiculo_avisos_personas (
  user_id        uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  activo         boolean NOT NULL,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vehiculo_avisos_personas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehiculo_avisos_personas FROM anon, authenticated;   -- sólo por las funciones de abajo

-- 2. ¿Tiene el módulo? 'explicito' (lo tiene en su lista), 'general' (ve todo) o NULL.
--    Lo mismo que decide la entrada (script.js, getOperacionesAccess): la fila de
--    OPERACIONES manda; sin ella, sólo un superadmin entra.
CREATE OR REPLACE FUNCTION public._vehiculos_acceso(p_uid uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH op AS (
    SELECT ua.permisos -> 'allowed_sections' AS s
      FROM public.usuarios_aplicaciones ua
      JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
     WHERE ua.usuario_id = p_uid AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'
     LIMIT 1
  ), x AS (
    SELECT s FROM op
    UNION ALL
    SELECT '[]'::jsonb FROM public.user_roles r
     WHERE r.user_id = p_uid AND lower(r.role) = 'superadmin' AND NOT EXISTS (SELECT 1 FROM op)
  )
  SELECT CASE
           WHEN jsonb_typeof(x.s) = 'array' AND x.s ? 'coord-auditoria' THEN 'explicito'
           WHEN x.s IS NULL OR jsonb_typeof(x.s) <> 'array' OR jsonb_array_length(x.s) = 0 THEN 'general'
           ELSE NULL
         END
    FROM x LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._vehiculos_acceso(uuid) FROM PUBLIC, anon, authenticated;

-- 3. A quién se le avisa ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vehiculos_avisos_destinatarios()
RETURNS TABLE(user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id
    FROM auth.users u
    LEFT JOIN public.vehiculo_avisos_personas p ON p.user_id = u.id
   CROSS JOIN LATERAL (SELECT public._vehiculos_acceso(u.id) AS acc) a
   WHERE u.deleted_at IS NULL
     AND a.acc IS NOT NULL
     AND (p.activo IS TRUE OR (p.activo IS NULL AND a.acc = 'explicito'));
$$;
REVOKE ALL ON FUNCTION public.vehiculos_avisos_destinatarios() FROM PUBLIC, anon, authenticated;

-- 4. Qué vence (lo mismo que calcula js/vehiculos.js, «Próximos vencimientos») ---------
--    Póliza: vigencia_seguro · Verificación: la última + 6 meses (semestral) ·
--    Mantenimiento: «próximo» del último registrado. Los dados de baja no cuentan.
CREATE OR REPLACE FUNCTION public._vehiculos_vencimientos(p_hoy date)
RETURNS TABLE(vehiculo_id uuid, codigo text, vehiculo text, rubro text, fecha date, dias int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH v AS (
    SELECT c.id, c.codigo_aifa, trim(concat_ws(' ', c.marca, c.submarca)) AS nombre, c.vigencia_seguro
      FROM public.catalogo_vehiculos c
     WHERE coalesce(c.estado, 'Activo') <> 'Baja'
  ), ver AS (
    SELECT DISTINCT ON (d.vehiculo_id) d.vehiculo_id, (d.fecha + interval '6 months')::date AS vence
      FROM public.vehiculo_documentos d
     WHERE d.tipo = 'verificacion'
     ORDER BY d.vehiculo_id, d.fecha DESC, d.created_at DESC
  ), man AS (
    SELECT DISTINCT ON (m.vehiculo_id) m.vehiculo_id, m.proximo_mantenimiento AS vence
      FROM public.vehiculo_mantenimientos m
     ORDER BY m.vehiculo_id, m.fecha DESC, m.created_at DESC
  )
  SELECT v.id, v.codigo_aifa, v.nombre, 'poliza', v.vigencia_seguro, v.vigencia_seguro - p_hoy
    FROM v WHERE v.vigencia_seguro IS NOT NULL
  UNION ALL
  SELECT v.id, v.codigo_aifa, v.nombre, 'verificacion', ver.vence, ver.vence - p_hoy
    FROM v JOIN ver ON ver.vehiculo_id = v.id
  UNION ALL
  SELECT v.id, v.codigo_aifa, v.nombre, 'mantenimiento', man.vence, man.vence - p_hoy
    FROM v JOIN man ON man.vehiculo_id = v.id WHERE man.vence IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public._vehiculos_vencimientos(date) FROM PUBLIC, anon, authenticated;

-- 5. El texto del aviso (el mismo en el teléfono, la computadora y la app) --------------
CREATE OR REPLACE FUNCTION public._vehiculos_plazo(p_dias int)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_dias < -1 THEN 'venció hace ' || (-p_dias) || ' días'
              WHEN p_dias = -1 THEN 'venció ayer'
              WHEN p_dias = 0 THEN 'vence hoy'
              WHEN p_dias = 1 THEN 'vence mañana'
              ELSE 'vence en ' || p_dias || ' días' END;
$$;

CREATE OR REPLACE FUNCTION public._vehiculos_aviso(p_items jsonb, p_prueba boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_n      int := jsonb_array_length(coalesce(p_items, '[]'::jsonb));
  v_venc   int;
  v_titulo text;
  v_cuerpo text;
  v_meses  text[] := ARRAY['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  i        jsonb;
BEGIN
  IF v_n = 0 THEN
    RETURN jsonb_build_object('aviso_titulo', '🚗 Avisos de vehículos activados',
                              'aviso_cuerpo', 'Así te llegará el aviso cuando se acerque el vencimiento de una póliza, una verificación o un mantenimiento.');
  END IF;
  SELECT count(*) INTO v_venc FROM jsonb_array_elements(p_items) e WHERE (e->>'dias')::int < 0;
  IF v_n = 1 THEN
    i := p_items->0;
    v_titulo := CASE WHEN (i->>'dias')::int < 0 THEN '⚠️ ' ELSE '🚗 ' END || (i->>'codigo') || ' · '
             || CASE i->>'rubro' WHEN 'poliza' THEN 'Póliza' WHEN 'verificacion' THEN 'Verificación' ELSE 'Mantenimiento' END
             || ' ' || public._vehiculos_plazo((i->>'dias')::int);
    v_cuerpo := coalesce(nullif(i->>'nombre', ''), 'Vehículo') || ' · '
             || CASE i->>'rubro' WHEN 'poliza' THEN 'póliza de seguro' WHEN 'verificacion' THEN 'verificación vehicular' ELSE 'próximo mantenimiento' END
             || ' al ' || extract(day FROM (i->>'fecha')::date) || ' ' || v_meses[extract(month FROM (i->>'fecha')::date)] || ' '
             || extract(year FROM (i->>'fecha')::date) || '.';
  ELSE
    v_titulo := CASE WHEN v_venc > 0 THEN '⚠️ ' ELSE '🚗 ' END || v_n || ' vencimientos de vehículos'
             || CASE WHEN v_venc > 0 THEN ' (' || v_venc || ' ya vencido' || CASE WHEN v_venc > 1 THEN 's' ELSE '' END || ')' ELSE '' END;
    SELECT string_agg('• ' || (e->>'codigo') || ' · '
             || CASE e->>'rubro' WHEN 'poliza' THEN 'Póliza' WHEN 'verificacion' THEN 'Verificación' ELSE 'Mantenimiento' END
             || ': ' || public._vehiculos_plazo((e->>'dias')::int)
             || ' (' || extract(day FROM (e->>'fecha')::date) || ' ' || v_meses[extract(month FROM (e->>'fecha')::date)] || ')', E'\n' ORDER BY n)
      INTO v_cuerpo
      FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(e, n) WHERE n <= 5;
    IF v_n > 5 THEN v_cuerpo := v_cuerpo || E'\n… y ' || (v_n - 5) || ' más'; END IF;
  END IF;
  IF p_prueba THEN v_titulo := v_titulo || ' · prueba'; END IF;
  RETURN jsonb_build_object('aviso_titulo', v_titulo, 'aviso_cuerpo', v_cuerpo);
END;
$$;

-- 6. Que la fila acepte el tipo nuevo ---------------------------------------------------
ALTER TABLE public.agenda_alertas_envios DROP CONSTRAINT IF EXISTS agenda_alertas_envios_tipo_check;
ALTER TABLE public.agenda_alertas_envios DROP CONSTRAINT IF EXISTS agenda_alertas_envios_tipo_chk;
ALTER TABLE public.agenda_alertas_envios ADD CONSTRAINT agenda_alertas_envios_tipo_chk
  CHECK (tipo IN ('dia_antes', 'mismo_dia', 'hora_antes', 'antes', 'manual', 'prueba', 'seg_entrega', 'seg_asignada', 'seg_validada',
                  'seg_regresada', 'seg_incompleta', 'seg_subtarea', 'seg_subentrega', 'seg_subregreso', 'veh_vence'));

-- 7. Preparar los del día (el reloj de las 8:00; el de cada minuto los manda) --------------
CREATE OR REPLACE FUNCTION public.vehiculos_avisos_preparar(p_hoy date DEFAULT NULL)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_hoy   date := coalesce(p_hoy, (now() AT TIME ZONE 'America/Mexico_City')::date);
  v_items jsonb;
  v_n     int := 0;
BEGIN
  SELECT jsonb_agg(jsonb_build_object('vehiculo', x.vehiculo_id, 'codigo', x.codigo, 'nombre', x.vehiculo,
                                      'rubro', x.rubro, 'fecha', x.fecha, 'dias', x.dias)
                   ORDER BY x.dias, x.codigo, x.rubro)
    INTO v_items
    FROM public._vehiculos_vencimientos(v_hoy) x
   WHERE x.dias IN (30, 15, 7, 3, 1, 0)
      OR (x.dias < 0 AND x.dias >= -365 AND (-x.dias) % 7 = 0);
  IF v_items IS NULL THEN RETURN 0; END IF;

  INSERT INTO public.agenda_alertas_envios (user_id, tipo, clave, estado, datos)
  SELECT d.user_id, 'veh_vence', 'veh:' || v_hoy, 'pendiente',
         jsonb_build_object('items', v_items, 'hoy', v_hoy) || public._vehiculos_aviso(v_items)
    FROM public.vehiculos_avisos_destinatarios() d
  ON CONFLICT (user_id, clave) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.vehiculos_avisos_preparar(date) FROM PUBLIC, anon, authenticated;

-- 8. Para la pantalla: lo mío, elegir y probar ---------------------------------------------
CREATE OR REPLACE FUNCTION public.vehiculos_avisos_mi_estado()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
           'acceso', a.acc,
           'activo', a.acc IS NOT NULL AND coalesce(p.activo, a.acc = 'explicito'),
           'elegido', p.activo IS NOT NULL)
    FROM (SELECT public._vehiculos_acceso(auth.uid()) AS acc) a
    LEFT JOIN public.vehiculo_avisos_personas p ON p.user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.vehiculos_avisos_mi_estado() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehiculos_avisos_mi_estado() TO authenticated;

CREATE OR REPLACE FUNCTION public.vehiculos_avisos_elegir(p_activo boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR public._vehiculos_acceso(auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'No tienes acceso al módulo de vehículos' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.vehiculo_avisos_personas (user_id, activo, actualizado_en)
  VALUES (auth.uid(), coalesce(p_activo, true), now())
  ON CONFLICT (user_id) DO UPDATE SET activo = excluded.activo, actualizado_en = now();
  RETURN public.vehiculos_avisos_mi_estado();
END;
$$;
REVOKE ALL ON FUNCTION public.vehiculos_avisos_elegir(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehiculos_avisos_elegir(boolean) TO authenticated;

-- «Mandarme una prueba»: lo que vence en los próximos 30 días (o un aviso de ejemplo).
CREATE OR REPLACE FUNCTION public.vehiculos_avisos_probar()
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_hoy   date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_items jsonb;
BEGIN
  IF auth.uid() IS NULL OR public._vehiculos_acceso(auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'No tienes acceso al módulo de vehículos' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('vehiculo', x.vehiculo_id, 'codigo', x.codigo, 'nombre', x.vehiculo,
                                      'rubro', x.rubro, 'fecha', x.fecha, 'dias', x.dias)
                   ORDER BY x.dias, x.codigo, x.rubro)
    INTO v_items
    FROM public._vehiculos_vencimientos(v_hoy) x WHERE x.dias <= 30;
  INSERT INTO public.agenda_alertas_envios (user_id, tipo, clave, estado, datos, creado_por)
  VALUES (auth.uid(), 'veh_vence', 'veh-prueba:' || floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint, 'pendiente',
          jsonb_build_object('items', coalesce(v_items, '[]'::jsonb), 'hoy', v_hoy, 'prueba', true)
            || public._vehiculos_aviso(coalesce(v_items, '[]'::jsonb), true),
          auth.uid());
  RETURN 1;
END;
$$;
REVOKE ALL ON FUNCTION public.vehiculos_avisos_probar() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vehiculos_avisos_probar() TO authenticated;

-- 9. El reloj: todos los días a las 8:00 del centro (14:00 UTC) ---------------------------
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'vehiculos-avisos-diario';
SELECT cron.schedule('vehiculos-avisos-diario', '0 14 * * *', $$SELECT public.vehiculos_avisos_preparar()$$);

-- 10. La app de Android (AIFA Ops) también los recibe: app_avisos (db/calendario_avisos.sql) con
--     los de vehículos. Es la misma función de antes más el bloque «Vencimientos de vehículos».
CREATE OR REPLACE FUNCTION public.app_avisos(p_llave text, p_desde bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_disp   public.app_dispositivos%ROWTYPE;
  v_ultimo bigint;
  v_avisos jsonb := '[]'::jsonb;
  v_cal    jsonb := '[]'::jsonb;
  v_prox   jsonb := '[]'::jsonb;
  v_veh    jsonb := '[]'::jsonb;
  v_agp    jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(p_llave, '') !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO v_disp FROM public.app_dispositivos WHERE huella = sha256(convert_to(p_llave, 'UTF8'));
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;

  IF v_disp.visto_en < now() - interval '1 hour' THEN
    UPDATE public.app_dispositivos SET visto_en = now() WHERE id = v_disp.id;
  END IF;

  SELECT max(n.id) INTO v_ultimo FROM public.seguimiento_notificaciones n WHERE n.user_id = v_disp.user_id;
  IF p_desde IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'tipo', x.tipo, 'tarea', x.tarea_id, 'titulo', x.titulo, 'cuerpo', x.cuerpo) ORDER BY x.id), '[]'::jsonb)
      INTO v_avisos
      FROM (SELECT n.id, n.tipo, n.tarea_id, n.titulo, n.cuerpo
              FROM public.seguimiento_notificaciones n
             WHERE n.user_id = v_disp.user_id
               AND n.leida_en IS NULL
               AND n.creado_en > now() - interval '2 days'
               AND (n.id > p_desde OR n.creado_en > now() - interval '5 minutes')
             ORDER BY n.id DESC LIMIT 20) x;
    -- Recordatorios del Calendario: los de los últimos 10 minutos (la app recuerda cuáles
    -- ya mostró). El número va aparte para no confundirse con los de Seguimiento.
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', 9000500000000 + a.id, 'tipo', 'calendario', 'tarea', NULL,
             'clave', a.tarea_id::text || '@' || floor(extract(epoch FROM a.momento))::bigint,
             'titulo', '⏰ ' || CASE WHEN m.avisos_titulo THEN k.titulo ELSE 'Tienes una actividad' END,
             'cuerpo', 'A las ' || to_char(k.hora, 'HH24:MI') || CASE WHEN m.avisos_titulo AND k.lugar IS NOT NULL THEN ' · ' || k.lugar ELSE '' END) ORDER BY a.id), '[]'::jsonb)
      INTO v_cal
      FROM public.agpriv_avisos a
      JOIN public.agpriv_tareas k ON k.id = a.tarea_id AND k.estado = 'pendiente'
      JOIN auth.users u ON u.id = a.user_id
      JOIN public.agpriv_miembros m ON m.agenda_id = k.agenda_id AND m.email = lower(u.email)
     WHERE a.user_id = v_disp.user_id AND a.creado_en > now() - interval '10 minutes';
    -- Vencimientos de vehículos y avisos de la Agenda de Comités (sesiones, recordatorios,
    -- avisos manuales): los de la última hora. El texto lo deja la función agenda-alertas
    -- (o esta base, en los de vehículos) en datos.aviso_titulo / aviso_cuerpo. La app
    -- recuerda por «clave» cuáles ya mostró. Los de Seguimiento llegan arriba.
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', 9000600000000 + e.id,
             'tipo', CASE WHEN e.tipo = 'veh_vence' THEN 'vehiculos' ELSE 'agenda' END, 'tarea', NULL,
             'clave', CASE WHEN e.tipo = 'veh_vence' THEN 'veh@' || e.id ELSE 'ag@' || coalesce(e.clave, e.id::text) END,
             'titulo', e.datos->>'aviso_titulo', 'cuerpo', e.datos->>'aviso_cuerpo') ORDER BY e.id), '[]'::jsonb)
      INTO v_veh
      FROM public.agenda_alertas_envios e
     WHERE e.user_id = v_disp.user_id AND e.tipo NOT LIKE 'seg\_%' AND e.datos ? 'aviso_titulo'
       AND e.creado_en > now() - interval '60 minutes';
  END IF;
  -- Los que vienen en las próximas 48 horas: el teléfono los agenda en su propio reloj y
  -- suenan a la hora aunque esté bloqueado y dormido (sin esperar a preguntar). La «clave»
  -- es la misma de arriba: si también llega por la fila, no se repite.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'clave', k.id::text || '@' || floor(extract(epoch FROM w.mo))::bigint,
           'cuando', floor(extract(epoch FROM w.mo) * 1000)::bigint,
           'titulo', '⏰ ' || CASE WHEN m.avisos_titulo THEN k.titulo ELSE 'Tienes una actividad' END,
           'cuerpo', 'A las ' || to_char(k.hora, 'HH24:MI') || CASE WHEN m.avisos_titulo AND k.lugar IS NOT NULL THEN ' · ' || k.lugar ELSE '' END)
         ORDER BY w.mo), '[]'::jsonb)
    INTO v_prox
    FROM public.agpriv_tareas k
    JOIN public.agpriv_miembros m ON m.agenda_id = k.agenda_id AND coalesce(m.avisos, m.rol IN ('dueno', 'captura'))
    JOIN auth.users u ON u.id = v_disp.user_id AND lower(u.email) = m.email
   CROSS JOIN LATERAL (SELECT public._agpriv_inicio(k.fecha, k.hora) - make_interval(mins => k.avisar_min) AS mo) w
   WHERE k.avisar_min IS NOT NULL AND k.hora IS NOT NULL AND k.estado = 'pendiente'
     AND k.fecha BETWEEN (now() AT TIME ZONE 'America/Mexico_City')::date - 1 AND (now() AT TIME ZONE 'America/Mexico_City')::date + 3
     AND w.mo > now() - interval '1 minute' AND w.mo < now() + interval '48 hours'
     AND public._agpriv_activa(m.email);
  -- Los de la Agenda de Comités de las próximas 48 horas, para que también suenen con el
  -- teléfono bloqueado (db/comites_telefono_bloqueado.sql). Su clave es la de la fila.
  IF to_regprocedure('public._agenda_alertas_app_proximos(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public._agenda_alertas_app_proximos($1)' INTO v_agp USING v_disp.user_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'ultimo', coalesce(v_ultimo, 0), 'avisos', v_avisos || v_cal || v_veh,
                            'proximos', v_prox || coalesce(v_agp, '[]'::jsonb));
END;
$function$;
