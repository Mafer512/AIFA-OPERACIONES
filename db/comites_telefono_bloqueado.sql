-- ============================================================================
-- AGENDA DE COMITÉS · Que los avisos suenen con el teléfono bloqueado
--
-- Igual que los recordatorios del Calendario: como la hora de cada aviso de
-- comité se sabe de antemano («1 día antes a las 9:00», «el mismo día 7:30»,
-- «15 minutos antes»…), la app de Android (AIFA Ops) recibe los de las próximas
-- 48 horas y pone una alarma en el reloj del teléfono para cada uno. A la hora,
-- el teléfono despierta y lo muestra aunque esté bloqueado, dormido o sin red.
--
--   1. _agenda_alertas_app_proximos(usuario): los avisos de comité de las
--      próximas 48 horas de esa persona, con su texto. Usa lo mismo que el reloj
--      de cada minuto: sesiones «Programada» de comités activos, sus comités
--      elegidos y sus tiempos (Agenda → Notificaciones / Alertas).
--   2. app_avisos los entrega en «proximos» junto con los del Calendario, con la
--      misma «clave» con que el aviso también llega por la fila: no sale dos veces.
--   3. Quien sólo tiene la app (sin avisos en el navegador) también entra a la
--      fila de avisos de comités; antes se le saltaba.
--   Si una sesión se cancela o se mueve, la siguiente revisión de la app quita o
--   cambia su alarma.
--
-- Requiere db/agenda_alertas_tiempos.sql, db/calendario_avisos.sql y
-- db/app_avisos_comites.sql (o db/vehiculos_avisos.sql). Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. Los de las próximas 48 horas de una persona ----------------------------------
CREATE OR REPLACE FUNCTION public._agenda_alertas_app_proximos(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH ahora AS (
    SELECT (now() AT TIME ZONE 'America/Mexico_City')::date AS hoy
  ), d AS (
    SELECT d.comites, d.dia_antes, d.mismo_dia,
           coalesce(d.avisos_min, CASE WHEN d.hora_antes THEN ARRAY[60] ELSE ARRAY[]::int[] END) AS avisos
      FROM public.agenda_alertas_destinatarios d
     WHERE d.user_id = p_user AND d.activo
  ), ses AS (
    SELECT r.id, r.fecha_sesion, r.hora_inicio, r.hora_fin, r.lugar, r.modalidad, r.numero_sesion, c.nombre,
           coalesce(nullif(btrim(c.acronimo), ''), array_to_string((regexp_split_to_array(btrim(coalesce(c.nombre, 'Comité')), '\s+'))[1:3], ' ')) AS siglas,
           CASE WHEN r.hora_inicio IS NULL THEN NULL
                ELSE (r.fecha_sesion + r.hora_inicio) AT TIME ZONE 'America/Mexico_City' END AS inicio
      FROM public.agenda_reuniones r
      JOIN public.agenda_comites c ON c.id = r.comite_id AND c.activo
      JOIN d ON (d.comites IS NULL OR cardinality(d.comites) = 0 OR r.comite_id = ANY (d.comites))
     CROSS JOIN ahora
     WHERE r.estatus = 'Programada'
       AND r.fecha_sesion BETWEEN ahora.hoy AND ahora.hoy + 10
  ), toca AS (
    SELECT s.*, 'dia_antes'::text AS tipo, NULL::int AS m,
           ((s.fecha_sesion - 1) + time '09:00') AT TIME ZONE 'America/Mexico_City' AS mo
      FROM ses s, d WHERE d.dia_antes
    UNION ALL
    SELECT s.*, 'mismo_dia', NULL, (s.fecha_sesion + time '07:30') AT TIME ZONE 'America/Mexico_City'
      FROM ses s, d
     WHERE d.mismo_dia
       AND (s.inicio IS NULL OR s.inicio - ((s.fecha_sesion + time '07:30') AT TIME ZONE 'America/Mexico_City') > interval '90 minutes')
    UNION ALL
    SELECT s.*, 'antes', m, s.inicio - make_interval(mins => m)
      FROM ses s, d CROSS JOIN LATERAL unnest(d.avisos) AS m
     WHERE s.inicio IS NOT NULL
  ), txt AS (
    SELECT t.*,
           CASE WHEN t.hora_inicio IS NULL THEN '' ELSE to_char(t.hora_inicio, 'HH24:MI') END AS hora,
           CASE WHEN t.m IS NULL THEN ''
                WHEN t.m < 60 THEN CASE WHEN t.m = 1 THEN '1 minuto' ELSE t.m || ' minutos' END
                WHEN t.m < 1440 THEN CASE WHEN t.m % 60 > 0 THEN (t.m / 60) || ' h ' || (t.m % 60) || ' min'
                                          WHEN t.m = 60 THEN '1 hora' ELSE (t.m / 60) || ' horas' END
                ELSE CASE WHEN round(t.m / 1440.0) = 1 THEN '1 día' ELSE round(t.m / 1440.0) || ' días' END END AS cuanto,
           (ARRAY['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'])[extract(dow FROM t.fecha_sesion)::int + 1]
             || ' ' || extract(day FROM t.fecha_sesion)::int || ' de '
             || (ARRAY['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[extract(month FROM t.fecha_sesion)::int] AS fecha_larga
      FROM toca t
     WHERE t.mo > now() - interval '1 minute' AND t.mo < now() + interval '48 hours'
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           -- La misma clave que usa la fila (agenda_alertas_envios.clave): no se repite.
           'clave', 'ag@' || x.tipo || coalesce(x.m::text, '') || ':' || x.id || ':' || x.fecha_sesion || 'T' || x.hora,
           'cuando', floor(extract(epoch FROM x.mo) * 1000)::bigint,
           'titulo', CASE x.tipo
               WHEN 'dia_antes' THEN '📅 ' || x.siglas || ' · mañana' || CASE WHEN x.hora <> '' THEN ' a las ' || x.hora || ' h' ELSE '' END
               WHEN 'mismo_dia' THEN '📌 ' || x.siglas || ' · hoy' || CASE WHEN x.hora <> '' THEN ' a las ' || x.hora || ' h' ELSE '' END
               ELSE '⏰ ' || x.siglas || ' · ' || CASE WHEN x.m < 1440 THEN 'empieza en ' || x.cuanto || ' (' || x.hora || ' h)'
                                                       ELSE 'en ' || x.cuanto || ', a las ' || x.hora || ' h' END END,
           'cuerpo', concat_ws(E'\n',
               '🗓 ' || x.fecha_larga || CASE WHEN x.hora <> '' THEN ' · ' || x.hora || coalesce('–' || to_char(x.hora_fin, 'HH24:MI'), '') || ' h' ELSE '' END,
               nullif('📍 ' || concat_ws(' · ', nullif(btrim(x.lugar), ''), CASE WHEN x.modalidad IS NOT NULL AND x.modalidad <> 'Presencial' THEN x.modalidad END), '📍 '),
               nullif(concat_ws(' · ', nullif(btrim(x.numero_sesion), ''), CASE WHEN x.nombre IS DISTINCT FROM x.siglas THEN x.nombre END), ''))
         ) ORDER BY x.mo), '[]'::jsonb)
    FROM txt x;
$$;
REVOKE ALL ON FUNCTION public._agenda_alertas_app_proximos(uuid) FROM public, anon, authenticated;

-- 3. Quien sólo tiene la app también entra a la fila ------------------------------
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
     WHERE d.activo
       AND (EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = d.user_id)
         OR EXISTS (SELECT 1 FROM public.app_dispositivos a WHERE a.user_id = d.user_id))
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

COMMIT;
