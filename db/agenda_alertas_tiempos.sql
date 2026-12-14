-- ============================================================================
-- AGENDA DE COMITÉS · Cada quien elige con cuánto tiempo antes le avisan
--
--   · Antes sólo había «1 hora antes». Ahora cada persona que recibe los avisos
--     automáticos elige uno o varios tiempos: 15 minutos, 1 hora, 2 horas, 1 día…
--     o el que quiera (de 1 minuto a 7 días). Siguen los dos resúmenes de hora
--     fija: «un día antes, 9:00 a. m.» y «el mismo día, 7:30 a. m.».
--   · Lo elige la persona para sí misma (Agenda → Notificaciones) y el
--     administrador para cada quien (Agenda → Alertas). Quién recibe los avisos
--     automáticos lo sigue decidiendo el administrador.
--   · Salen a la hora: el reloj de cada minuto (avisos-pendientes-cada-minuto)
--     ahora también pregunta si ya toca algún aviso de comité, y sólo entonces
--     llama a la función. Si la sesión cambia de fecha u hora, se vuelve a avisar.
--
-- Requiere db/agenda_alertas_push.sql y db/avisos_reintentos.sql. Después de
-- correrlo hay que publicar la función agenda-alertas. Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. Los tiempos de cada persona -------------------------------------------------
ALTER TABLE public.agenda_alertas_destinatarios ADD COLUMN IF NOT EXISTS avisos_min int[];
-- Quien tenía «1 hora antes» lo conserva.
UPDATE public.agenda_alertas_destinatarios
   SET avisos_min = CASE WHEN hora_antes THEN ARRAY[60] ELSE ARRAY[]::int[] END
 WHERE avisos_min IS NULL;
ALTER TABLE public.agenda_alertas_destinatarios DROP CONSTRAINT IF EXISTS agenda_alertas_dest_avisos_chk;
ALTER TABLE public.agenda_alertas_destinatarios ADD CONSTRAINT agenda_alertas_dest_avisos_chk
  CHECK (avisos_min IS NULL OR (cardinality(avisos_min) <= 6 AND 1 <= ALL (avisos_min) AND 10080 >= ALL (avisos_min)));
COMMENT ON COLUMN public.agenda_alertas_destinatarios.avisos_min IS 'Minutos antes del inicio de cada sesión para avisarle (varios).';

-- Ordena, quita repetidos y valida.
CREATE OR REPLACE FUNCTION public._agenda_alertas_tiempos(p int[])
RETURNS int[] LANGUAGE sql IMMUTABLE
AS $$
  SELECT coalesce(array_agg(DISTINCT m ORDER BY m DESC), ARRAY[]::int[])
    FROM unnest(coalesce(p, ARRAY[]::int[])) m WHERE m BETWEEN 1 AND 10080;
$$;

-- 2. El tipo nuevo de aviso: «antes» (N minutos antes) --------------------------
ALTER TABLE public.agenda_alertas_envios DROP CONSTRAINT IF EXISTS agenda_alertas_envios_tipo_chk;
ALTER TABLE public.agenda_alertas_envios ADD CONSTRAINT agenda_alertas_envios_tipo_chk
  CHECK (tipo IN ('dia_antes', 'mismo_dia', 'hora_antes', 'antes', 'manual', 'prueba', 'seg_entrega', 'seg_asignada', 'seg_validada',
                  'seg_regresada', 'seg_incompleta', 'seg_subtarea', 'seg_subentrega', 'seg_subregreso'));

-- 3. Lo que ya toca avisar (y no se ha formado) -----------------------------------
--   Un día antes: desde las 9:00 a. m. del día anterior.
--   El mismo día: desde las 7:30 a. m., si no falta ya menos de una hora y media
--   y la persona no tiene un aviso a punto de salir.
--   N minutos antes: a partir de ese momento y hasta 20 minutos después (si la
--   base estuvo en pausa), nunca de una sesión ya empezada.
CREATE OR REPLACE FUNCTION public._agenda_alertas_por_avisar()
RETURNS TABLE (user_id uuid, reunion_id uuid, tipo text, clave text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH ahora AS (
    SELECT (now() AT TIME ZONE 'America/Mexico_City') AS t, (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy
  ), ses AS (
    SELECT r.id, r.comite_id, r.fecha_sesion, r.hora_inicio,
           CASE WHEN r.hora_inicio IS NULL THEN NULL ELSE r.fecha_sesion + r.hora_inicio END AS inicio
      FROM public.agenda_reuniones r
      JOIN public.agenda_comites c ON c.id = r.comite_id AND c.activo
     CROSS JOIN ahora
     WHERE r.estatus = 'Programada'
       AND r.fecha_sesion BETWEEN ahora.hoy AND ahora.hoy + 8
  ), dest AS (
    SELECT d.user_id, d.comites, d.dia_antes, d.mismo_dia,
           coalesce(d.avisos_min, CASE WHEN d.hora_antes THEN ARRAY[60] ELSE ARRAY[]::int[] END) AS avisos
      FROM public.agenda_alertas_destinatarios d
     WHERE d.activo AND EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = d.user_id)
  ), toca AS (
    SELECT d.user_id, s.id AS reunion_id, 'dia_antes'::text AS tipo, NULL::int AS m, s.fecha_sesion, s.hora_inicio
      FROM dest d JOIN ses s ON (d.comites IS NULL OR cardinality(d.comites) = 0 OR s.comite_id = ANY (d.comites)) CROSS JOIN ahora
     WHERE d.dia_antes AND s.fecha_sesion = ahora.hoy + 1 AND ahora.t::time >= time '09:00'
    UNION ALL
    SELECT d.user_id, s.id, 'mismo_dia', NULL, s.fecha_sesion, s.hora_inicio
      FROM dest d JOIN ses s ON (d.comites IS NULL OR cardinality(d.comites) = 0 OR s.comite_id = ANY (d.comites)) CROSS JOIN ahora
     WHERE d.mismo_dia AND s.fecha_sesion = ahora.hoy AND ahora.t::time >= time '07:30'
       AND (s.inicio IS NULL OR s.inicio - ahora.t > interval '90 minutes')
    UNION ALL
    SELECT d.user_id, s.id, 'antes', m, s.fecha_sesion, s.hora_inicio
      FROM dest d JOIN ses s ON (d.comites IS NULL OR cardinality(d.comites) = 0 OR s.comite_id = ANY (d.comites))
     CROSS JOIN ahora CROSS JOIN LATERAL unnest(d.avisos) AS m
     WHERE s.inicio IS NOT NULL AND s.inicio > ahora.t
       AND s.inicio - make_interval(mins => m) <= ahora.t
       AND s.inicio - make_interval(mins => m) > ahora.t - interval '20 minutes'
  )
  SELECT t.user_id, t.reunion_id, t.tipo,
         t.tipo || coalesce(t.m::text, '') || ':' || t.reunion_id || ':' || t.fecha_sesion || 'T' || coalesce(to_char(t.hora_inicio, 'HH24:MI'), '')
    FROM toca t
   WHERE NOT EXISTS (SELECT 1 FROM public.agenda_alertas_envios e
                      WHERE e.user_id = t.user_id
                        AND e.clave = t.tipo || coalesce(t.m::text, '') || ':' || t.reunion_id || ':' || t.fecha_sesion || 'T' || coalesce(to_char(t.hora_inicio, 'HH24:MI'), ''));
$$;
REVOKE ALL ON FUNCTION public._agenda_alertas_por_avisar() FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.agenda_alertas_preparar()
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_n int;
BEGIN
  WITH ins AS (
    INSERT INTO public.agenda_alertas_envios (user_id, reunion_id, tipo, clave, estado)
    SELECT p.user_id, p.reunion_id, p.tipo, p.clave, 'pendiente' FROM public._agenda_alertas_por_avisar() p
    ON CONFLICT (user_id, clave) DO NOTHING
    RETURNING 1)
  SELECT count(*)::int INTO v_n FROM ins;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_preparar() FROM public, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_preparar() TO service_role;

-- El reloj de cada minuto llama a la función si hay algo en la fila o si ya toca un aviso.
CREATE OR REPLACE FUNCTION public.avisos_hay_pendientes()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.agenda_alertas_envios e
     WHERE (e.estado = 'pendiente' OR (e.estado = 'enviando' AND e.tomado_en < now() - interval '3 minutes'))
       AND e.creado_en > now() - interval '1 day'
       AND e.intentos < 6)
      OR EXISTS (SELECT 1 FROM public._agenda_alertas_por_avisar());
$$;

-- 4. Lo que eligen: el administrador para cada quien, y cada quien para sí -------
DROP FUNCTION IF EXISTS public.agenda_alertas_personas();
CREATE OR REPLACE FUNCTION public.agenda_alertas_personas()
RETURNS TABLE (user_id uuid, nombre text, email text, dispositivos int, ultimo_registro timestamptz,
               automatico boolean, activo boolean, comites uuid[], dia_antes boolean, mismo_dia boolean, hora_antes boolean,
               avisos_min int[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.agenda_alertas_es_admin() THEN
    RAISE EXCEPTION 'Sólo un administrador puede ver a quién se le avisa';
  END IF;
  RETURN QUERY
  SELECT u.id,
         public._agenda_alertas_nombre(u.raw_user_meta_data, u.email),
         u.email::text,
         (SELECT count(*)::int FROM public.push_subscriptions p WHERE p.user_id = u.id),
         (SELECT max(p.updated_at) FROM public.push_subscriptions p WHERE p.user_id = u.id),
         d.user_id IS NOT NULL,
         coalesce(d.activo, false),
         d.comites, coalesce(d.dia_antes, true), coalesce(d.mismo_dia, true), coalesce(d.hora_antes, true),
         coalesce(d.avisos_min, CASE WHEN coalesce(d.hora_antes, true) THEN ARRAY[60] ELSE ARRAY[]::int[] END)
    FROM auth.users u
    LEFT JOIN public.agenda_alertas_destinatarios d ON d.user_id = u.id
   WHERE u.deleted_at IS NULL
     AND (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id)
       OR EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua
                    JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                   WHERE ua.usuario_id = u.id AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'))
   ORDER BY 2;
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_personas() FROM public;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_personas() TO authenticated;

DROP FUNCTION IF EXISTS public.agenda_alertas_guardar_destinatario(uuid, boolean, uuid[], boolean, boolean, boolean);
CREATE OR REPLACE FUNCTION public.agenda_alertas_guardar_destinatario(
    p_user uuid, p_activo boolean DEFAULT true, p_comites uuid[] DEFAULT NULL,
    p_dia_antes boolean DEFAULT true, p_mismo_dia boolean DEFAULT true, p_hora_antes boolean DEFAULT true,
    p_avisos int[] DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_avisos int[] := public._agenda_alertas_tiempos(
  coalesce(p_avisos, CASE WHEN coalesce(p_hora_antes, true) THEN ARRAY[60] ELSE ARRAY[]::int[] END));
BEGIN
  IF NOT public.agenda_alertas_es_admin() THEN
    RAISE EXCEPTION 'Sólo un administrador puede elegir a quién avisar';
  END IF;
  IF cardinality(v_avisos) > 6 THEN RAISE EXCEPTION 'Como máximo 6 tiempos de aviso.' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.agenda_alertas_destinatarios AS d
         (user_id, activo, comites, dia_antes, mismo_dia, hora_antes, avisos_min, agregado_por)
  VALUES (p_user, coalesce(p_activo, true), nullif(p_comites, '{}'), coalesce(p_dia_antes, true),
          coalesce(p_mismo_dia, true), 60 = ANY (v_avisos), v_avisos, auth.uid())
  ON CONFLICT (user_id) DO UPDATE
     SET activo = excluded.activo, comites = excluded.comites, dia_antes = excluded.dia_antes,
         mismo_dia = excluded.mismo_dia, hora_antes = excluded.hora_antes, avisos_min = excluded.avisos_min,
         actualizado_en = now();
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_guardar_destinatario(uuid, boolean, uuid[], boolean, boolean, boolean, int[]) FROM public;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_guardar_destinatario(uuid, boolean, uuid[], boolean, boolean, boolean, int[]) TO authenticated;

/** Cada quien elige sus tiempos (si ya recibe los avisos automáticos). */
CREATE OR REPLACE FUNCTION public.agenda_alertas_mis_tiempos(p_avisos int[], p_dia_antes boolean, p_mismo_dia boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_avisos int[] := public._agenda_alertas_tiempos(p_avisos);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión.' USING ERRCODE = '42501'; END IF;
  IF cardinality(v_avisos) > 6 THEN RAISE EXCEPTION 'Como máximo 6 tiempos de aviso.' USING ERRCODE = '22023'; END IF;
  IF cardinality(v_avisos) = 0 AND NOT coalesce(p_dia_antes, false) AND NOT coalesce(p_mismo_dia, false) THEN
    RAISE EXCEPTION 'Deja al menos un momento para avisarte.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.agenda_alertas_destinatarios
     SET avisos_min = v_avisos, hora_antes = 60 = ANY (v_avisos),
         dia_antes = coalesce(p_dia_antes, dia_antes), mismo_dia = coalesce(p_mismo_dia, mismo_dia), actualizado_en = now()
   WHERE user_id = auth.uid() AND activo;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Todavía no recibes los avisos automáticos: un administrador te agrega en Agenda → Alertas.' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_mis_tiempos(int[], boolean, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_mis_tiempos(int[], boolean, boolean) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
