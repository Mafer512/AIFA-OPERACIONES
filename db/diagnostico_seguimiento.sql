-- ============================================================================
-- SEGUIMIENTO · ¿Todo bien en la base? (sólo lee, no cambia nada)
--
-- Revisa que exista todo lo que usa el módulo, que los relojes no estén fallando
-- y que los avisos salgan. Lo que esté mal sale hasta arriba con ❌.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================
WITH revision AS (
  -- Columnas de la tarea que usa la página
  SELECT 1 AS grupo, 'Columna ' || c AS que, EXISTS (
           SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'seguimiento_tareas' AND column_name = c) AS bien, 'Falta correr su script' AS detalle
    FROM unnest(ARRAY['entregada_en', 'validada_en', 'clase', 'responsable_nombre', 'responsable_nota', 'corresponsables', 'entrega_nota',
                      'folio_area', 'recurrencia_meses', 'incompleta_nota', 'incompleta_por', 'incompleta_en', 'responsable_email']) c
  UNION ALL
  SELECT 2, 'Tabla ' || t, to_regclass('public.' || t) IS NOT NULL, 'Falta correr su script'
    FROM unnest(ARRAY['seguimiento_tareas', 'seguimiento_comentarios', 'seguimiento_actividad', 'seguimiento_acceso', 'seguimiento_notificaciones',
                      'seguimiento_auditoria', 'agenda_alertas_envios', 'push_subscriptions', 'app_dispositivos', 'areas']) t
  UNION ALL
  SELECT 3, 'Función ' || f, EXISTS (SELECT 1 FROM pg_proc p WHERE p.proname = f AND p.pronamespace = 'public'::regnamespace),
         CASE WHEN f = '_seguimiento_subtareas_nuevas' THEN 'Falta correr db/seguimiento_subtareas_responsables.sql'
              WHEN f IN ('seguimiento_mi_reparto', '_seguimiento_entrega_subtareas') THEN 'Falta correr db/seguimiento_entrega_subtareas.sql'
              WHEN f IN ('_seguimiento_cuenta_de', '_seguimiento_autor', 'seguimiento_capacidades', 'seguimiento_n_comentarios', 'seguimiento_validadores_nombres') THEN 'Falta correr db/seguimiento_mejoras.sql'
              WHEN f IN ('agpriv_avisos_tomar', 'agpriv_mis_avisos') THEN 'Recordatorios del Calendario: falta correr db/calendario_avisos.sql'
              WHEN f = 'seguimiento_ruta_editable' THEN 'Falta correr db/seguimiento_cierre.sql' ELSE 'Falta correr su script' END
    FROM unnest(ARRAY['seguimiento_mi_rol', 'seguimiento_responsables', 'seguimiento_cuentas', 'seguimiento_acceso_estado', 'seguimiento_notif_leer',
                      'seguimiento_puede_validar', 'seguimiento_validadores_de', 'seguimiento_cuentas_por_nombre', 'seguimiento_estado_cuenta',
                      '_seguimiento_validacion', '_seguimiento_notificar', '_seguimiento_personas', '_seguimiento_despachar',
                      '_seguimiento_subtareas_nuevas', 'seguimiento_mi_reparto', '_seguimiento_entrega_subtareas', '_seguimiento_cuenta_de', '_seguimiento_autor', 'seguimiento_capacidades', 'seguimiento_n_comentarios', 'seguimiento_validadores_nombres', 'seguimiento_ruta_editable', 'agpriv_avisos_tomar', 'agpriv_mis_avisos', 'agenda_alertas_tomar', 'avisos_hay_pendientes', 'app_avisos']) f
  UNION ALL
  SELECT 4, 'Disparador ' || g, EXISTS (SELECT 1 FROM pg_trigger x WHERE x.tgname = g AND x.tgrelid = to_regclass('public.seguimiento_tareas') AND x.tgenabled <> 'D'),
         'No está o está apagado'
    FROM unnest(ARRAY['trg_touch_seguimiento', 'trg_seguimiento_cerrada', 'trg_seguimiento_entrega_subtareas', 'trg_seguimiento_validacion', 'trg_seguimiento_notificar', 'trg_seguimiento_avisar_entrega', 'trg_seguimiento_folio_area', 'trg_seguimiento_auditoria']) g
  UNION ALL
  SELECT 5, 'Sólo el admin ve la lista de acceso', EXISTS (SELECT 1 FROM pg_policy k WHERE k.polname = 'seguimiento_acceso_select' AND k.polrelid = 'public.seguimiento_acceso'::regclass
                                                           AND pg_get_expr(k.polqual, k.polrelid) LIKE '%seguimiento_es_admin%'),
         'Falta correr db/seguimiento_mejoras.sql'
  UNION ALL
  SELECT 5, 'Estatus «Incompleta» permitido', EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'seguimiento_tareas_estatus_chk' AND pg_get_constraintdef(k.oid) LIKE '%incompleta%'),
         'Falta correr db/seguimiento_incompleta.sql'
  UNION ALL
  -- Relojes de toda la base: cómo salió la última vez que corrió cada uno
  SELECT 6, 'Reloj ' || j.jobname || ' (' || j.schedule || ')', coalesce(u.status, 'sin correr') <> 'failed',
         CASE WHEN u.status IS NULL THEN 'Todavía no ha corrido'
              ELSE coalesce(to_char(u.start_time AT TIME ZONE 'America/Mexico_City', 'DD/MM HH24:MI'), 'sin hora') || ' · ' || u.status
                   || coalesce(': ' || left(u.return_message, 160), '') END
    FROM cron.job j
    LEFT JOIN LATERAL (SELECT d.status, d.return_message, d.start_time FROM cron.job_run_details d
                        WHERE d.jobid = j.jobid AND d.status IN ('succeeded', 'failed') ORDER BY d.runid DESC LIMIT 1) u ON true
   WHERE j.active
  UNION ALL
  -- Avisos de las últimas 24 horas
  SELECT 7, 'Avisos al teléfono sin fallar (24 h)', count(*) FILTER (WHERE e.estado = 'fallida') = 0,
         count(*) FILTER (WHERE e.estado = 'fallida') || ' fallidos de ' || count(*) || coalesce(' · ' || left(max(e.error) FILTER (WHERE e.estado = 'fallida'), 140), '')
    FROM public.agenda_alertas_envios e WHERE e.creado_en > now() - interval '24 hours'
  UNION ALL
  SELECT 7, 'Avisos atorados en la fila', count(*) = 0, count(*) || ' llevan más de 10 minutos esperando'
    FROM public.agenda_alertas_envios e WHERE e.estado IN ('pendiente', 'enviando') AND e.creado_en < now() - interval '10 minutes' AND e.creado_en > now() - interval '1 day'
)
SELECT CASE WHEN bien THEN '✅' ELSE '❌' END AS "¿Bien?", que AS "Qué se revisó",
       CASE WHEN bien AND grupo < 6 THEN '' ELSE detalle END AS "Detalle"
  FROM revision
 ORDER BY bien, grupo, que;
