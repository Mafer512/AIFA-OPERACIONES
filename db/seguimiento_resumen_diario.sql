-- ============================================================================
-- SEGUIMIENTO · El resumen de las 8:00
--
-- Cada mañana a las 8:00 (Ciudad de México), UN aviso por persona con lo que le
-- toca hoy, en el teléfono y en la campanita:
--   «Te tocan 3 tareas y 1 está vencida.»
--   «5 pendientes en tu área: 2 vencidas y 3 vencen hoy. 1 espera tu validación.»
--   · Lo suyo: las tareas abiertas donde es responsable que vencen hoy o ya
--     vencieron. Si las subtareas están repartidas, cuenta sólo lo suyo sin
--     entregar, con la fecha de su subtarea.
--   · Por validar: las que esperan su visto bueno (su paso de la cadena).
--   · Quien encabeza (admin, o editor con «Valida») ve también lo de su área.
--   · Si no tiene nada, no le llega nada.
-- Al tocarlo se abre Seguimiento con esa misma lista (?seg_hoy=1, js/seguimiento-junta.js).
--
--   · seguimiento_resumen_personas(fecha)  lo que le toca a cada quien (interna).
--   · seguimiento_resumen_preparar(fecha)  deja los avisos del día en la fila.
--       Se puede llamar dos veces: no se repite (uno por persona y día).
--   · El reloj (pg_cron) «seguimiento-resumen-diario», 14:00 UTC = 8:00.
--
-- ANTES de correrlo, publicar la función agenda-alertas con «seg_resumen».
-- Requiere db/seguimiento_cadena.sql, db/seguimiento_mejoras.sql y
-- db/avisos_*.sql. Es idempotente. Supabase → SQL Editor → pegar → Run.
-- Para apagarlo: SELECT cron.unschedule('seguimiento-resumen-diario');
-- ============================================================================

BEGIN;

-- 1. Los tipos nuevos (se conservan los que ya hay) ------------------------------
DO $$
DECLARE v record; v_def text;
BEGIN
  FOR v IN SELECT * FROM (VALUES
      ('public.agenda_alertas_envios', 'agenda_alertas_envios_tipo_chk', 'seg_resumen'),
      ('public.seguimiento_notificaciones', 'seguimiento_notificaciones_tipo_chk', 'resumen')) x(tabla, regla, tipo)
  LOOP
    SELECT pg_get_constraintdef(c.oid) INTO v_def FROM pg_constraint c
     WHERE c.conrelid = v.tabla::regclass AND c.conname = v.regla;
    IF v_def IS NULL OR v_def LIKE '%''' || v.tipo || '''::text%' THEN CONTINUE; END IF;
    IF position('ARRAY[' IN v_def) = 0 THEN RAISE EXCEPTION 'La regla % no tiene la forma esperada: %', v.regla, v_def; END IF;
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', v.tabla, v.regla);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', v.tabla, v.regla,
                   replace(v_def, 'ARRAY[', 'ARRAY[' || quote_literal(v.tipo) || '::text, '));
  END LOOP;
END $$;

-- 2. Lo que le toca a cada quien ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.seguimiento_resumen_personas(p_hoy date)
RETURNS TABLE(user_id uuid, encabeza boolean, subdireccion text, gerencia text,
              mias int, mias_vencidas int, del_area int, del_area_vencidas int, validar int, lista jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
  WITH cuentas AS (
    SELECT u.id, a.email, a.subdireccion, a.gerencia,
           (a.rol = 'admin' OR (a.rol = 'editor' AND coalesce(a.puede_validar, false))) AS encabeza,
           (a.rol = 'admin') AS es_admin
      FROM public.seguimiento_acceso a JOIN auth.users u ON lower(u.email) = a.email
     WHERE public.seguimiento_estado_cuenta(a.email) <> 'baja'
  ),
  abiertas AS (
    SELECT t.id, t.titulo, t.subdireccion, t.gerencia, t.fecha_limite, to_jsonb(t) AS j
      FROM public.seguimiento_tareas t
     WHERE t.estatus IN ('pendiente', 'en_proceso', 'en_revision', 'detenida', 'incompleta')
  ),
  -- Quién es responsable de qué, con el nombre que tiene en esa tarea.
  asignadas AS (
    SELECT DISTINCT t.id AS tarea, c.user_id, p.nombre
      FROM abiertas t
     CROSS JOIN LATERAL unnest(public._seguimiento_personas(t.j)) AS p(nombre)
     CROSS JOIN LATERAL public._seguimiento_cuenta_de(t.j, p.nombre) AS c
  ),
  subtareas AS (
    SELECT t.id AS tarea, public._seguimiento_norm(r.nombre) AS nombre,
           coalesce(i.item ->> 'hecho', 'false') = 'true' AS hecho,
           CASE WHEN i.item ->> 'fecha' ~ '^\d{4}-\d{2}-\d{2}$' THEN (i.item ->> 'fecha')::date END AS fecha
      FROM abiertas t
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.j -> 'checklist') = 'array' THEN t.j -> 'checklist' ELSE '[]'::jsonb END) AS i(item)
     CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(i.item -> 'resp') = 'array' THEN i.item -> 'resp' ELSE '[]'::jsonb END) AS r(nombre)
     WHERE jsonb_typeof(i.item) = 'object'
  ),
  suyas AS (
    SELECT a.user_id, t.id, t.titulo,
           CASE WHEN s.n IS NULL THEN t.fecha_limite ELSE s.fecha END AS fecha
      FROM (SELECT DISTINCT user_id, tarea FROM asignadas) a
      JOIN abiertas t ON t.id = a.tarea
      LEFT JOIN LATERAL (
        SELECT nullif(count(*), 0) AS n, count(*) FILTER (WHERE NOT st.hecho) AS faltan,
               min(coalesce(st.fecha, t.fecha_limite)) FILTER (WHERE NOT st.hecho) AS fecha
          FROM subtareas st JOIN asignadas x ON x.tarea = st.tarea AND x.nombre = st.nombre AND x.user_id = a.user_id
         WHERE st.tarea = a.tarea) s ON true
     WHERE s.n IS NULL OR s.faltan > 0
  ),
  mias AS (SELECT * FROM suyas WHERE fecha <= p_hoy),
  area AS (
    SELECT c.id AS user_id, t.id, t.titulo, t.fecha_limite AS fecha
      FROM cuentas c JOIN abiertas t ON t.fecha_limite <= p_hoy
       AND (c.es_admin OR c.subdireccion IS NULL OR (c.subdireccion = t.subdireccion AND (
              c.gerencia IS NULL OR nullif(btrim(coalesce(t.gerencia, '')), '') IS NULL
              OR public._seguimiento_norm(c.gerencia) = public._seguimiento_norm(t.gerencia))))
     WHERE c.encabeza AND NOT EXISTS (SELECT 1 FROM mias m WHERE m.user_id = c.id AND m.id = t.id)
  ),
  por_validar AS (
    SELECT v.user_id, count(DISTINCT t.id)::int AS n
      FROM public.seguimiento_tareas t CROSS JOIN LATERAL public._seguimiento_quien_valida(t) v
     WHERE t.estatus = 'por_validar' GROUP BY 1
  ),
  todo AS (
    SELECT m.user_id, m.titulo, m.fecha, true AS mia FROM mias m
    UNION ALL SELECT a.user_id, a.titulo, a.fecha, false FROM area a
  ),
  cuenta AS (
    SELECT x.user_id, count(*) FILTER (WHERE x.mia)::int AS mias, count(*) FILTER (WHERE x.mia AND x.fecha < p_hoy)::int AS mias_v,
           count(*) FILTER (WHERE NOT x.mia)::int AS area, count(*) FILTER (WHERE NOT x.mia AND x.fecha < p_hoy)::int AS area_v,
           (SELECT jsonb_agg(jsonb_build_object('titulo', y.titulo, 'dias', y.fecha - p_hoy) ORDER BY y.orden)
              FROM (SELECT z.titulo, z.fecha, row_number() OVER (ORDER BY z.mia DESC, z.fecha, z.titulo) AS orden
                      FROM todo z WHERE z.user_id = x.user_id ORDER BY 3 LIMIT 3) y) AS lista
      FROM todo x GROUP BY x.user_id
  )
  SELECT c.id, c.encabeza, c.subdireccion, c.gerencia, coalesce(k.mias, 0), coalesce(k.mias_v, 0), coalesce(k.area, 0), coalesce(k.area_v, 0),
         coalesce(v.n, 0), coalesce(k.lista, '[]'::jsonb)
    FROM cuentas c LEFT JOIN cuenta k ON k.user_id = c.id LEFT JOIN por_validar v ON v.user_id = c.id
   WHERE coalesce(k.mias, 0) + coalesce(k.area, 0) + coalesce(v.n, 0) > 0;
$$;
REVOKE ALL ON FUNCTION public.seguimiento_resumen_personas(date) FROM PUBLIC, anon, authenticated;

-- 3. Lo que dice el aviso -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_resumen_texto(p_encabeza boolean, p_area text, p_mias int, p_mias_v int, p_del_area int, p_del_area_v int, p_validar int, p_lista jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public
AS $$
DECLARE v_txt text := ''; v_n int; v_venc int; v_hoy int; v_mas int; v_lineas text;
BEGIN
  IF p_encabeza AND p_del_area > 0 THEN
    v_n := p_mias + p_del_area; v_venc := p_mias_v + p_del_area_v; v_hoy := v_n - v_venc;
    v_txt := v_n || CASE WHEN v_n = 1 THEN ' pendiente en ' ELSE ' pendientes en ' END || coalesce(p_area, 'tu área') || ': '
      || concat_ws(' y ', CASE WHEN v_venc > 0 THEN v_venc || CASE WHEN v_venc = 1 THEN ' vencida' ELSE ' vencidas' END END,
                          CASE WHEN v_hoy > 0 THEN v_hoy || CASE WHEN v_hoy = 1 THEN ' vence hoy' ELSE ' vencen hoy' END END) || '.'
      || CASE WHEN p_mias = 1 THEN ' 1 te toca a ti.' WHEN p_mias > 1 THEN ' ' || p_mias || ' te tocan a ti.' ELSE '' END;
  ELSIF p_mias = 1 THEN
    v_txt := CASE WHEN p_mias_v = 1 THEN 'Te toca 1 tarea y está vencida.' ELSE 'Te toca 1 tarea para hoy.' END;
  ELSIF p_mias > 1 THEN
    v_txt := 'Te tocan ' || p_mias || ' tareas' || CASE WHEN p_mias_v = 0 THEN ' para hoy.' WHEN p_mias_v = p_mias THEN ' y todas están vencidas.'
      WHEN p_mias_v = 1 THEN ' y 1 está vencida.' ELSE ' y ' || p_mias_v || ' están vencidas.' END;
  END IF;
  IF p_validar > 0 THEN
    v_txt := btrim(v_txt || ' ' || p_validar || CASE WHEN p_validar = 1 THEN ' espera tu validación.' ELSE ' esperan tu validación.' END);
  END IF;
  SELECT string_agg('• ' || CASE WHEN length(x.e ->> 'titulo') > 60 THEN left(x.e ->> 'titulo', 59) || '…' ELSE x.e ->> 'titulo' END
           || CASE WHEN (x.e ->> 'dias')::int = 0 THEN ' · hoy' WHEN (x.e ->> 'dias')::int = -1 THEN ' · 1 día de atraso' ELSE ' · ' || -(x.e ->> 'dias')::int || ' días de atraso' END,
           E'\n' ORDER BY x.o) INTO v_lineas
    FROM jsonb_array_elements(coalesce(p_lista, '[]'::jsonb)) WITH ORDINALITY x(e, o);
  v_mas := p_mias + CASE WHEN p_encabeza THEN p_del_area ELSE 0 END - jsonb_array_length(coalesce(p_lista, '[]'::jsonb));
  RETURN v_txt || coalesce(E'\n' || v_lineas, '') || CASE WHEN v_mas > 0 THEN E'\n… y ' || v_mas || ' más' ELSE '' END;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_resumen_texto(boolean, text, int, int, int, int, int, jsonb) FROM PUBLIC, anon, authenticated;

-- 4. Los avisos del día --------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seguimiento_resumen_preparar(p_hoy date DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_hoy date := coalesce(p_hoy, (now() AT TIME ZONE 'America/Mexico_City')::date); v_n int := 0;
BEGIN
  -- El de ayer ya no sirve: en la campanita sólo queda el de hoy.
  DELETE FROM public.seguimiento_notificaciones n
   WHERE n.tipo = 'resumen' AND (n.creado_en AT TIME ZONE 'America/Mexico_City')::date < v_hoy;

  WITH textos AS (
    SELECT p.*, '📋 Tus pendientes de hoy'::text AS titulo,
           public._seguimiento_resumen_texto(p.encabeza, CASE WHEN p.subdireccion IS NULL OR p.subdireccion = 'DO' THEN 'la Dirección' ELSE 'tu área' END,
                                             p.mias, p.mias_vencidas, p.del_area, p.del_area_vencidas, p.validar, p.lista) AS cuerpo,
           (SELECT count(*)::int FROM public.push_subscriptions s WHERE s.user_id = p.user_id) AS aparatos
      FROM public.seguimiento_resumen_personas(v_hoy) p
  ), puestos AS (
    INSERT INTO public.agenda_alertas_envios (user_id, tipo, clave, estado, dispositivos, datos)
    SELECT t.user_id, 'seg_resumen', 'seg_resumen:' || v_hoy, CASE WHEN t.aparatos > 0 THEN 'pendiente' ELSE 'sin_dispositivo' END, t.aparatos,
           jsonb_build_object('total', t.mias + t.del_area, 'vencidas', t.mias_vencidas + t.del_area_vencidas,
                              'hoy', t.mias + t.del_area - t.mias_vencidas - t.del_area_vencidas, 'validar', t.validar, 'area', t.subdireccion,
                              'aviso_titulo', t.titulo, 'aviso_cuerpo', t.cuerpo)
      FROM textos t
    ON CONFLICT (user_id, clave) DO NOTHING
    RETURNING user_id, datos
  )
  INSERT INTO public.seguimiento_notificaciones (user_id, tipo, titulo, cuerpo, de_nombre, datos)
  SELECT q.user_id, 'resumen', q.datos ->> 'aviso_titulo', q.datos ->> 'aviso_cuerpo', NULL, q.datos - 'aviso_titulo' - 'aviso_cuerpo' FROM puestos q;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.seguimiento_resumen_preparar(date) FROM PUBLIC, anon, authenticated;

-- 5. El historial de la Agenda de Comités muestra sólo lo suyo (ya se colaban los de
--    Seguimiento y vehículos; con uno diario por persona, lo llenarían) ----------------
CREATE OR REPLACE FUNCTION public.agenda_alertas_historial(p_limite integer DEFAULT 80)
RETURNS TABLE(id bigint, creado_en timestamp with time zone, enviado_en timestamp with time zone, nombre text, email text, tipo text, estado text, entregados integer, dispositivos integer, error text, mensaje text, comite text, fecha_sesion date, hora_inicio time without time zone, enviado_por text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.agenda_alertas_es_admin() THEN
    RAISE EXCEPTION 'Sólo un administrador puede ver el historial de alertas';
  END IF;
  RETURN QUERY
  SELECT e.id, e.creado_en, e.enviado_en,
         public._agenda_alertas_nombre(u.raw_user_meta_data, u.email), u.email::text,
         e.tipo, e.estado, e.entregados, e.dispositivos, e.error, e.mensaje,
         coalesce(nullif(c.acronimo, ''), c.nombre), r.fecha_sesion, r.hora_inicio,
         CASE WHEN e.creado_por IS NULL THEN 'Automático'
              ELSE (SELECT public._agenda_alertas_nombre(x.raw_user_meta_data, x.email) FROM auth.users x WHERE x.id = e.creado_por) END
    FROM public.agenda_alertas_envios e
    JOIN auth.users u ON u.id = e.user_id
    LEFT JOIN public.agenda_reuniones r ON r.id = e.reunion_id
    LEFT JOIN public.agenda_comites c ON c.id = r.comite_id
   WHERE e.tipo NOT IN ('prueba', 'veh_vence') AND e.tipo NOT LIKE 'seg\_%' AND e.tipo NOT LIKE 'colab\_%'
   ORDER BY e.id DESC
   LIMIT least(greatest(coalesce(p_limite, 80), 1), 500);
END;
$$;

-- 6. El reloj: todos los días a las 8:00 de la Ciudad de México (14:00 UTC) -------------
DO $$
BEGIN
  IF to_regnamespace('cron') IS NULL THEN RAISE NOTICE 'Sin pg_cron: hay que programarlo aparte.'; RETURN; END IF;
  PERFORM cron.schedule('seguimiento-resumen-diario', '0 14 * * *', 'SELECT public.seguimiento_resumen_preparar();');
END $$;

COMMIT;

-- Revisión: a cuántas personas les llegaría hoy (sin mandar nada).
SELECT count(*) AS personas, coalesce(sum(validar), 0) AS por_validar
  FROM public.seguimiento_resumen_personas((now() AT TIME ZONE 'America/Mexico_City')::date);
