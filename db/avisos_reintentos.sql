-- ============================================================================
-- AVISOS AL TELÉFONO · Que no se pierda ninguno, sin sobrecargar la base
--
-- Que no se pierdan:
--   1. agenda_alertas_envios.intentos: un aviso que falla por algo pasajero
--      (red, el servidor de Google o Apple ocupado) vuelve a la fila y se
--      reintenta, hasta 5 veces.
--   2. Un reloj cada minuto que sólo llama a la función si hay algo pendiente.
--
-- Que nunca se encicle ni sature la base:
--   3. Tope a todo reintento: un aviso que se quedó «enviando» (la función se
--      cayó a medias) también cuenta como intento; después de 6, la base ya no
--      lo vuelve a tomar. Nada se reintenta más de 1 día.
--   4. El reloj de cada minuto pregunta lo mismo que la base va a tomar: si no
--      hay nada que mandar, no llama a la función (cero trabajo).
--   5. Una sola llamada a la función por operación: si en un mismo cambio se
--      generan varios avisos (o se cambian varias tareas a la vez), se pide
--      mandar una vez, no una por renglón.
--   6. Los cambios hechos desde el SQL Editor o con la llave de servicio (sin
--      usuario conectado, p. ej. correcciones masivas) no generan avisos: así
--      un UPDATE a cientos de tareas no manda cientos de avisos.
--   7. Limpieza diaria (3:15 a. m.): avisos de la campanita de más de 120 días
--      y renglones de envío de más de 90 días. La base no crece sin fin.
--   8. Historial compacto: los cambios seguidos de la misma persona a la misma
--      tarea (la página guarda sola mientras se escribe) se juntan en uno.
--
-- Ninguno de los disparadores escribe en seguimiento_tareas (la tabla que los
-- dispara): no hay forma de que uno vuelva a dispararse a sí mismo.
--
-- Requiere db/agenda_alertas_push.sql, db/seguimiento_entregas_push.sql y
-- db/seguimiento_notificaciones.sql. Es idempotente: se puede correr de nuevo.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

ALTER TABLE public.agenda_alertas_envios ADD COLUMN IF NOT EXISTS intentos int NOT NULL DEFAULT 0;

-- ── 1 y 3. Lo que la función toma, con tope de intentos ────────────────────────
-- (Misma de db/seguimiento_entregas_push.sql, con «intentos» al final.)
DROP FUNCTION IF EXISTS public.agenda_alertas_tomar(int);
CREATE FUNCTION public.agenda_alertas_tomar(p_limite int DEFAULT 200)
RETURNS TABLE (id bigint, user_id uuid, tipo text, mensaje text, reunion_id uuid,
               comite_siglas text, comite_nombre text, area text, numero_sesion text,
               fecha_sesion date, hora_inicio time, hora_fin time, lugar text, modalidad text, estatus text,
               enviado_por text, tarea_id uuid, datos jsonb, intentos int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Lo que ya no se va a reintentar queda como fallida (para verlo en el historial).
  UPDATE public.agenda_alertas_envios e
     SET estado = 'fallida', error = coalesce(e.error, 'Sin respuesta después de varios intentos')
   WHERE e.estado IN ('pendiente', 'enviando') AND e.intentos >= 6;

  RETURN QUERY
  WITH t AS (
    SELECT e.id FROM public.agenda_alertas_envios e
     WHERE (e.estado = 'pendiente' OR (e.estado = 'enviando' AND e.tomado_en < now() - interval '3 minutes'))
       AND e.creado_en > now() - interval '1 day'
       AND e.intentos < 6
     ORDER BY e.id
     LIMIT least(greatest(coalesce(p_limite, 200), 1), 500)
     FOR UPDATE SKIP LOCKED
  ), u AS (
    -- Si se quedó «enviando» (la función se cayó a medias), eso también cuenta como intento.
    UPDATE public.agenda_alertas_envios e
       SET estado = 'enviando', tomado_en = now(),
           intentos = e.intentos + CASE WHEN e.estado = 'enviando' THEN 1 ELSE 0 END
      FROM t WHERE e.id = t.id
    RETURNING e.*)
  SELECT u.id, u.user_id, u.tipo, u.mensaje, u.reunion_id,
         coalesce(nullif(c.acronimo, ''), ''), c.nombre, coalesce(c.area, r.area), r.numero_sesion,
         r.fecha_sesion, r.hora_inicio, r.hora_fin, r.lugar, r.modalidad, r.estatus,
         (SELECT public._agenda_alertas_nombre(x.raw_user_meta_data, x.email) FROM auth.users x WHERE x.id = u.creado_por),
         u.tarea_id, u.datos, u.intentos
    FROM u
    LEFT JOIN public.agenda_reuniones r ON r.id = u.reunion_id
    LEFT JOIN public.agenda_comites c ON c.id = r.comite_id;
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_tomar(int) FROM public, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_tomar(int) TO service_role;

-- ¿Hay algo que mandar? (lo mismo que toma la función).
CREATE OR REPLACE FUNCTION public.avisos_hay_pendientes()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.agenda_alertas_envios e
     WHERE (e.estado = 'pendiente' OR (e.estado = 'enviando' AND e.tomado_en < now() - interval '3 minutes'))
       AND e.creado_en > now() - interval '1 day'
       AND e.intentos < 6);
$$;
REVOKE ALL ON FUNCTION public.avisos_hay_pendientes() FROM public, anon, authenticated;

-- ── 5. Una sola llamada a la función por operación ───────────────────────────
CREATE OR REPLACE FUNCTION public._seguimiento_despachar()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Ya se pidió en esta misma operación: no se repite.
  IF current_setting('aifa.despacho_pedido', true) = '1' THEN RETURN; END IF;
  PERFORM set_config('aifa.despacho_pedido', '1', true);   -- sólo dura lo que dura la operación
  PERFORM net.http_post(
    url     := 'https://fgstncvuuhpgyzmjceyr.supabase.co/functions/v1/agenda-alertas',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZnc3RuY3Z1dWhwZ3l6bWpjZXlyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU4NzQ0NDQsImV4cCI6MjA4MTQ1MDQ0NH0.YEDIKuWt5iKUEI0BAvidINUz0aZBvQM0h6XRJ-uslB8'),
    body    := jsonb_build_object('modo', 'enviar'),
    timeout_milliseconds := 30000);
EXCEPTION WHEN OTHERS THEN
  NULL;   -- sin pg_net o sin red: lo manda el reloj de cada minuto
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_despachar() FROM public, anon, authenticated;

-- La de «tarea entregada» (db/seguimiento_entregas_push.sql), ahora con la llamada única.
CREATE OR REPLACE FUNCTION public._seguimiento_avisar_entrega()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quien text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_folio text;
  v_datos jsonb;
  v_n     int := 0;
BEGIN
  IF NEW.estatus IS DISTINCT FROM 'por_validar' THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND OLD.estatus = 'por_validar' THEN RETURN NULL; END IF;
  -- Las Diarias (rutinas del día a día) no avisan: serían avisos todos los días.
  IF coalesce(to_jsonb(NEW) ->> 'clase', 'agenda') = 'diaria' THEN RETURN NULL; END IF;

  v_folio := coalesce(
    CASE WHEN NEW.folio_area IS NOT NULL THEN NEW.subdireccion || '-' || CASE WHEN NEW.folio_area < 1000 THEN lpad(NEW.folio_area::text, 3, '0') ELSE NEW.folio_area::text END END,
    'SEG-' || lpad(NEW.folio::text, 4, '0'));
  v_datos := jsonb_build_object(
    'folio', v_folio,
    'titulo', NEW.titulo,
    'subdireccion', NEW.subdireccion,
    'gerencia', NEW.gerencia,
    'entregada_por', coalesce(nullif(btrim(NEW.entregada_por), ''), nullif(v_quien, '')),
    'responsable', NEW.responsable,
    'nota', left(to_jsonb(NEW) ->> 'entrega_nota', 300),
    'evidencias', jsonb_array_length(coalesce(NEW.evidencias, '[]'::jsonb)),
    'fecha_limite', NEW.fecha_limite);

  INSERT INTO public.agenda_alertas_envios (user_id, tarea_id, tipo, clave, datos, estado, dispositivos)
  SELECT v.user_id, NEW.id, 'seg_entrega',
         'seg_entrega:' || NEW.id || ':' || to_char(coalesce(NEW.entregada_en, now()), 'YYYYMMDDHH24MISS'),
         v_datos,
         CASE WHEN EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = v.user_id)
              THEN 'pendiente' ELSE 'sin_dispositivo' END,
         (SELECT count(*)::int FROM public.push_subscriptions p WHERE p.user_id = v.user_id)
  FROM public.seguimiento_validadores_de(NEW.subdireccion, NEW.gerencia) v
  WHERE v.email <> v_quien
  ON CONFLICT (user_id, clave) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  IF v_n > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_avisar_entrega() FROM public;

-- ── 6. Sólo los cambios de una persona conectada generan avisos ──────────────
-- (Desde el SQL Editor o con la llave de servicio no hay usuario: no se avisa.)
DROP TRIGGER IF EXISTS trg_seguimiento_avisar_entrega ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_avisar_entrega
AFTER INSERT OR UPDATE OF estatus ON public.seguimiento_tareas
FOR EACH ROW
WHEN (nullif(current_setting('request.jwt.claims', true), '') IS NOT NULL)
EXECUTE FUNCTION public._seguimiento_avisar_entrega();

DROP TRIGGER IF EXISTS trg_seguimiento_notificar ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_notificar
AFTER INSERT OR UPDATE ON public.seguimiento_tareas
FOR EACH ROW
WHEN (nullif(current_setting('request.jwt.claims', true), '') IS NOT NULL)
EXECUTE FUNCTION public._seguimiento_notificar();

-- ── 8. Historial compacto (db/seguimiento_auditoria.sql) ─────────────────────
-- La página guarda sola mientras se escribe (cada pausa de menos de 1 s). Para
-- que el Historial no crezca con un renglón por pausa, los cambios de la misma
-- persona a la misma tarea en 2 minutos se juntan en uno: queda cómo estaba
-- antes del primero y cómo quedó después del último.
DO $do$
BEGIN
  IF to_regclass('public.seguimiento_auditoria') IS NULL THEN RETURN; END IF;
  EXECUTE $f$
CREATE OR REPLACE FUNCTION public._seguimiento_auditoria()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt     jsonb := auth.jwt();
  v_email   text  := nullif(lower(coalesce(v_jwt ->> 'email', '')), '');
  v_nombre  text;
  v_antes   jsonb;
  v_despues jsonb;
  v_cambios jsonb := '{}'::jsonb;
  v_k       text;
  v_fila    public.seguimiento_tareas%ROWTYPE;
  v_ult_id  bigint;
  v_ult     jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN v_fila := OLD; ELSE v_fila := NEW; END IF;

  v_nombre := CASE TG_OP
    WHEN 'INSERT' THEN nullif(btrim(NEW.creado_por), '')
    WHEN 'UPDATE' THEN nullif(btrim(NEW.actualizado_por), '')
    ELSE NULL END;
  IF v_nombre IS NULL AND v_email IS NOT NULL THEN
    SELECT nullif(btrim(a.nombre), '') INTO v_nombre FROM public.seguimiento_acceso a WHERE a.email = v_email LIMIT 1;
  END IF;
  IF v_email IS NULL AND v_jwt IS NULL THEN v_nombre := coalesce(v_nombre, 'Base de datos (SQL)'); END IF;

  IF TG_OP = 'UPDATE' THEN
    v_antes   := to_jsonb(OLD);
    v_despues := to_jsonb(NEW);
    FOR v_k IN SELECT jsonb_object_keys(v_despues) LOOP
      CONTINUE WHEN v_k IN ('actualizado_en', 'actualizado_por');
      IF (v_antes -> v_k) IS DISTINCT FROM (v_despues -> v_k) THEN
        v_cambios := v_cambios || jsonb_build_object(v_k, jsonb_build_object('de', v_antes -> v_k, 'a', v_despues -> v_k));
      END IF;
    END LOOP;
    IF v_cambios = '{}'::jsonb THEN RETURN NULL; END IF;

    -- ¿La misma persona cambió esta tarea hace menos de 2 minutos? Se junta con ese renglón.
    SELECT x.id, x.cambios INTO v_ult_id, v_ult
      FROM public.seguimiento_auditoria x
     WHERE x.tarea_id = NEW.id AND x.accion = 'cambio'
       AND x.usuario_email IS NOT DISTINCT FROM v_email
       AND x.creado_en > now() - interval '2 minutes'
     ORDER BY x.id DESC LIMIT 1;
    IF v_ult_id IS NOT NULL THEN
      FOR v_k IN SELECT jsonb_object_keys(v_cambios) LOOP
        v_ult := v_ult || jsonb_build_object(v_k, jsonb_build_object(
                   'de', CASE WHEN v_ult ? v_k THEN v_ult -> v_k -> 'de' ELSE v_cambios -> v_k -> 'de' END,
                   'a',  v_cambios -> v_k -> 'a'));
      END LOOP;
      -- Lo que volvió a quedar como estaba ya no es un cambio.
      SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) INTO v_ult
        FROM jsonb_each(v_ult) AS e(k, v)
       WHERE (v -> 'de') IS DISTINCT FROM (v -> 'a');
      IF v_ult = '{}'::jsonb THEN
        DELETE FROM public.seguimiento_auditoria WHERE id = v_ult_id;
      ELSE
        UPDATE public.seguimiento_auditoria
           SET cambios = v_ult, creado_en = now(), titulo = NEW.titulo, subdireccion = NEW.subdireccion, gerencia = NEW.gerencia,
               usuario_nombre = coalesce(v_nombre, usuario_nombre)
         WHERE id = v_ult_id;
      END IF;
      RETURN NULL;
    END IF;
  END IF;

  INSERT INTO public.seguimiento_auditoria
    (accion, tarea_id, folio, titulo, subdireccion, gerencia, usuario_email, usuario_nombre, cambios, foto)
  VALUES (
    CASE TG_OP WHEN 'INSERT' THEN 'alta' WHEN 'UPDATE' THEN 'cambio' ELSE 'eliminacion' END,
    v_fila.id, v_fila.folio, v_fila.titulo, v_fila.subdireccion, v_fila.gerencia,
    v_email, v_nombre, v_cambios,
    CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) END
  );
  RETURN NULL;
END;
$$;
  $f$;
END;
$do$;

COMMIT;

-- ── 2 y 4. Reloj de cada minuto: sólo llama si hay algo que mandar ────────────
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

DO $$
DECLARE j record;
BEGIN
  FOR j IN SELECT jobname FROM cron.job WHERE jobname IN ('avisos-pendientes-cada-minuto', 'avisos-limpieza-diaria') LOOP
    PERFORM cron.unschedule(j.jobname);
  END LOOP;
END $$;

SELECT cron.schedule(
  'avisos-pendientes-cada-minuto',
  '* * * * *',
  $cron$
  SELECT net.http_post(
    url     := 'https://fgstncvuuhpgyzmjceyr.supabase.co/functions/v1/agenda-alertas',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZnc3RuY3Z1dWhwZ3l6bWpjZXlyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU4NzQ0NDQsImV4cCI6MjA4MTQ1MDQ0NH0.YEDIKuWt5iKUEI0BAvidINUz0aZBvQM0h6XRJ-uslB8'),
    body    := jsonb_build_object('modo', 'enviar'),
    timeout_milliseconds := 30000)
  WHERE public.avisos_hay_pendientes();
  $cron$
);

-- ── 7. Limpieza diaria ────────────────────────────────────────────────────────
SELECT cron.schedule(
  'avisos-limpieza-diaria',
  '15 9 * * *',   -- 9:15 UTC = 3:15 a. m. en la Ciudad de México
  $cron$
  DELETE FROM public.seguimiento_notificaciones WHERE creado_en < now() - interval '120 days';
  DELETE FROM public.agenda_alertas_envios WHERE creado_en < now() - interval '90 days';
  $cron$
);

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- Revisar que quedó:
--   SELECT jobname, schedule, active FROM cron.job WHERE jobname LIKE 'avisos-%' OR jobname LIKE 'agenda-%';
--   SELECT tgname, pg_get_triggerdef(oid) FROM pg_trigger
--    WHERE tgrelid = 'public.seguimiento_tareas'::regclass AND NOT tgisinternal ORDER BY tgname;
--
-- Para revisar qué pasó con los avisos (últimos 3 días):
--   SELECT tipo, estado, count(*) AS avisos, sum(entregados) AS a_telefonos, max(creado_en) AS ultimo
--     FROM public.agenda_alertas_envios WHERE creado_en > now() - interval '3 days'
--    GROUP BY 1, 2 ORDER BY 1, 2;
--   SELECT e.creado_en, e.tipo, e.estado, e.intentos, e.dispositivos, e.entregados, e.error, u.email
--     FROM public.agenda_alertas_envios e JOIN auth.users u ON u.id = e.user_id
--    WHERE e.creado_en > now() - interval '3 days' ORDER BY e.id DESC LIMIT 50;
--   SELECT u.email, count(*) AS telefonos, max(p.updated_at) AS ultimo_registro, max(p.ultimo_envio) AS ultimo_envio
--     FROM public.push_subscriptions p JOIN auth.users u ON u.id = p.user_id GROUP BY 1 ORDER BY 1;
--   SELECT created, status_code, left(content::text, 160) FROM net._http_response ORDER BY created DESC LIMIT 10;
-- ============================================================================
