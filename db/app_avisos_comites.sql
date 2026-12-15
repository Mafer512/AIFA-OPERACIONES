-- ============================================================================
-- AVISOS DE LA AGENDA DE COMITÉS EN LA APP DE ANDROID (AIFA Ops)
--
-- La app pregunta a la base cada minuto o dos (app_avisos). Ya traía los de
-- Seguimiento, los recordatorios del Calendario y los vencimientos de vehículos,
-- pero no los de la Agenda de Comités (sesión mañana, hoy, «empieza en…»,
-- avisos manuales): esos sólo llegaban por el navegador. Ahora también llegan.
--
-- El texto de cada aviso lo guarda la función agenda-alertas en
-- agenda_alertas_envios.datos (aviso_titulo / aviso_cuerpo) al mandarlo: hay que
-- publicar la función junto con este archivo.
--
-- Es la misma app_avisos de db/vehiculos_avisos.sql, ya con este cambio: si se
-- vuelve a correr ese archivo, no se pierde. Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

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

COMMIT;
