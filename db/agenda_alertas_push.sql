-- ═══════════════════════════════════════════════════════════════════════════
-- AIFA OPERACIONES — Alertas de la Agenda de Comités al teléfono (Web Push)
--
-- Qué hace:
--   1. push_subscriptions: un renglón por TELÉFONO o computadora (antes uno
--      por persona) y nadie más que el dueño lee sus llaves.
--   2. agenda_alertas_destinatarios: a quién avisa el sistema solo, de qué
--      comités y cuándo (un día antes, el mismo día, una hora antes).
--   3. agenda_alertas_envios: la fila de envíos y su historial. El sistema
--      la llena con los avisos que tocan; el administrador con «Enviar alerta».
--   4. Un reloj (pg_cron) cada 10 minutos le pide a la función agenda-alertas
--      que mande lo pendiente.
--
-- Se corre completo en el SQL Editor de Supabase. Se puede volver a correr.
-- Antes: publicar la función supabase/functions/agenda-alertas y poner sus
-- claves (ver el final de este archivo).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 0. ¿Es administrador? (las dos tablas de roles, como el inicio de sesión)
CREATE OR REPLACE FUNCTION public.agenda_alertas_es_admin(p_uid uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_uid IS NOT NULL AND (
         EXISTS (SELECT 1 FROM public.user_roles ur
                  WHERE ur.user_id = p_uid AND lower(ur.role) IN ('admin', 'superadmin', 'superuser'))
      OR EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua
                   JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                  WHERE ua.usuario_id = p_uid AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'
                    AND lower(ua.rol) IN ('admin', 'superadmin', 'superuser')));
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_es_admin(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_es_admin(uuid) TO authenticated, service_role;

-- Nombre para mostrar: el de la cuenta, o el usuario del correo.
CREATE OR REPLACE FUNCTION public._agenda_alertas_nombre(p_meta jsonb, p_email text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT coalesce(nullif(trim(p_meta ->> 'full_name'), ''),
                  nullif(trim(p_meta ->> 'name'), ''),
                  initcap(replace(split_part(coalesce(p_email, ''), '@', 1), '.', ' ')));
$$;

-- ── 1. Teléfonos y computadoras con notificaciones ──────────────────────────
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    area        text NOT NULL DEFAULT 'alertas',
    role        text NOT NULL DEFAULT 'viewer',
    endpoint    text NOT NULL,
    p256dh      text NOT NULL,
    auth_key    text NOT NULL,
    user_agent  text,
    created_at  timestamptz DEFAULT now(),
    updated_at  timestamptz DEFAULT now()
);
ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS dispositivo  text;
ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS ultimo_envio timestamptz;
-- 'alertas' no coincide con ningún área: la función vieja send-agenda-notifications
-- (por área) no le manda nada a los teléfonos nuevos.
ALTER TABLE public.push_subscriptions ALTER COLUMN area SET DEFAULT 'alertas';

-- Antes: una sola suscripción por persona. Ahora: una por teléfono.
ALTER TABLE public.push_subscriptions DROP CONSTRAINT IF EXISTS push_subscriptions_user_id_key;
DELETE FROM public.push_subscriptions p
 USING public.push_subscriptions q
 WHERE p.endpoint = q.endpoint
   AND (coalesce(p.updated_at, p.created_at, 'epoch'), p.id::text)
     < (coalesce(q.updated_at, q.created_at, 'epoch'), q.id::text);
CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_uk ON public.push_subscriptions (endpoint);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON public.push_subscriptions (user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
-- Antes cualquiera con sesión podía leer TODAS las llaves (USING true).
DROP POLICY IF EXISTS "push_subs_service_read" ON public.push_subscriptions;
DROP POLICY IF EXISTS "push_subs_own_all" ON public.push_subscriptions;
DROP POLICY IF EXISTS "push_subs: cada quien lee los suyos" ON public.push_subscriptions;
CREATE POLICY "push_subs: cada quien lee los suyos" ON public.push_subscriptions
  FOR SELECT TO authenticated USING (user_id = auth.uid());
-- Se escribe sólo con push_registrar / push_quitar.
REVOKE INSERT, UPDATE, DELETE ON public.push_subscriptions FROM authenticated, anon;
GRANT SELECT ON public.push_subscriptions TO authenticated;

-- Registra (o pasa a la cuenta actual) el teléfono desde el que se activó.
CREATE OR REPLACE FUNCTION public.push_registrar(p_endpoint text, p_p256dh text, p_auth text, p_dispositivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión para activar las notificaciones'; END IF;
  IF coalesce(p_endpoint, '') !~ '^https://' OR coalesce(p_p256dh, '') = '' OR coalesce(p_auth, '') = '' THEN
    RAISE EXCEPTION 'Suscripción no válida';
  END IF;
  INSERT INTO public.push_subscriptions (user_id, area, endpoint, p256dh, auth_key, user_agent, dispositivo)
  VALUES (auth.uid(), 'alertas', p_endpoint, p_p256dh, p_auth, left(p_dispositivo, 200), left(p_dispositivo, 80))
  ON CONFLICT (endpoint) DO UPDATE
     SET user_id = auth.uid(), p256dh = excluded.p256dh, auth_key = excluded.auth_key,
         user_agent = excluded.user_agent, dispositivo = excluded.dispositivo, updated_at = now();
  SELECT count(*) INTO v_total FROM public.push_subscriptions WHERE user_id = auth.uid();
  RETURN jsonb_build_object('ok', true, 'dispositivos', v_total);
END;
$$;
REVOKE ALL ON FUNCTION public.push_registrar(text, text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.push_registrar(text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.push_quitar(p_endpoint text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM public.push_subscriptions WHERE endpoint = p_endpoint AND user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.push_quitar(text) FROM public;
GRANT EXECUTE ON FUNCTION public.push_quitar(text) TO authenticated;

-- ── 2. A quién avisa el sistema solo ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agenda_alertas_destinatarios (
    user_id        uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    activo         boolean NOT NULL DEFAULT true,
    comites        uuid[],                          -- NULL o vacío = todos los comités
    dia_antes      boolean NOT NULL DEFAULT true,   -- un día antes, 9:00 a. m.
    mismo_dia      boolean NOT NULL DEFAULT true,   -- el mismo día, 7:30 a. m.
    hora_antes     boolean NOT NULL DEFAULT true,   -- una hora antes de empezar
    agregado_por   uuid,
    creado_en      timestamptz NOT NULL DEFAULT now(),
    actualizado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.agenda_alertas_destinatarios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "agenda_alertas_dest: admin o el propio" ON public.agenda_alertas_destinatarios;
CREATE POLICY "agenda_alertas_dest: admin o el propio" ON public.agenda_alertas_destinatarios
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.agenda_alertas_es_admin());
REVOKE INSERT, UPDATE, DELETE ON public.agenda_alertas_destinatarios FROM authenticated, anon;
GRANT SELECT ON public.agenda_alertas_destinatarios TO authenticated;

-- ── 3. Envíos (fila de salida e historial) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agenda_alertas_envios (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    reunion_id    uuid REFERENCES public.agenda_reuniones(id) ON DELETE SET NULL,
    tipo          text NOT NULL CHECK (tipo IN ('dia_antes', 'mismo_dia', 'hora_antes', 'manual', 'prueba')),
    clave         text,                 -- evita mandar dos veces el mismo aviso automático
    mensaje       text,
    estado        text NOT NULL DEFAULT 'pendiente'
                  CHECK (estado IN ('pendiente', 'enviando', 'enviada', 'sin_dispositivo', 'fallida')),
    dispositivos  int,
    entregados    int,
    error         text,
    creado_por    uuid,
    creado_en     timestamptz NOT NULL DEFAULT now(),
    tomado_en     timestamptz,
    enviado_en    timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS agenda_alertas_envios_clave_uk ON public.agenda_alertas_envios (user_id, clave);
CREATE INDEX IF NOT EXISTS agenda_alertas_envios_estado_idx ON public.agenda_alertas_envios (estado, id);
CREATE INDEX IF NOT EXISTS agenda_alertas_envios_creado_idx ON public.agenda_alertas_envios (creado_en DESC);

ALTER TABLE public.agenda_alertas_envios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "agenda_alertas_envios: admin o el propio" ON public.agenda_alertas_envios;
CREATE POLICY "agenda_alertas_envios: admin o el propio" ON public.agenda_alertas_envios
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.agenda_alertas_es_admin());
REVOKE INSERT, UPDATE, DELETE ON public.agenda_alertas_envios FROM authenticated, anon;
GRANT SELECT ON public.agenda_alertas_envios TO authenticated;

-- ── 4. Para el panel del administrador ──────────────────────────────────────
-- Personas con acceso a OPERACIONES: cuántos teléfonos tienen y si reciben avisos solos.
CREATE OR REPLACE FUNCTION public.agenda_alertas_personas()
RETURNS TABLE (user_id uuid, nombre text, email text, dispositivos int, ultimo_registro timestamptz,
               automatico boolean, activo boolean, comites uuid[], dia_antes boolean, mismo_dia boolean, hora_antes boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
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
         d.comites, coalesce(d.dia_antes, true), coalesce(d.mismo_dia, true), coalesce(d.hora_antes, true)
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

CREATE OR REPLACE FUNCTION public.agenda_alertas_guardar_destinatario(
    p_user uuid, p_activo boolean DEFAULT true, p_comites uuid[] DEFAULT NULL,
    p_dia_antes boolean DEFAULT true, p_mismo_dia boolean DEFAULT true, p_hora_antes boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.agenda_alertas_es_admin() THEN
    RAISE EXCEPTION 'Sólo un administrador puede elegir a quién avisar';
  END IF;
  INSERT INTO public.agenda_alertas_destinatarios AS d
         (user_id, activo, comites, dia_antes, mismo_dia, hora_antes, agregado_por)
  VALUES (p_user, coalesce(p_activo, true), nullif(p_comites, '{}'), coalesce(p_dia_antes, true),
          coalesce(p_mismo_dia, true), coalesce(p_hora_antes, true), auth.uid())
  ON CONFLICT (user_id) DO UPDATE
     SET activo = excluded.activo, comites = excluded.comites, dia_antes = excluded.dia_antes,
         mismo_dia = excluded.mismo_dia, hora_antes = excluded.hora_antes, actualizado_en = now();
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_guardar_destinatario(uuid, boolean, uuid[], boolean, boolean, boolean) FROM public;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_guardar_destinatario(uuid, boolean, uuid[], boolean, boolean, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.agenda_alertas_quitar_destinatario(p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.agenda_alertas_es_admin() THEN
    RAISE EXCEPTION 'Sólo un administrador puede elegir a quién avisar';
  END IF;
  DELETE FROM public.agenda_alertas_destinatarios WHERE user_id = p_user;
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_quitar_destinatario(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_quitar_destinatario(uuid) TO authenticated;

-- «Enviar alerta»: deja en la fila un aviso de esa sesión para cada persona.
CREATE OR REPLACE FUNCTION public.agenda_alertas_enviar(p_reunion uuid, p_usuarios uuid[], p_mensaje text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ids bigint[];
  v_sin int;
BEGIN
  IF NOT public.agenda_alertas_es_admin() THEN
    RAISE EXCEPTION 'Sólo un administrador puede enviar alertas';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.agenda_reuniones WHERE id = p_reunion) THEN
    RAISE EXCEPTION 'La sesión no existe';
  END IF;
  IF coalesce(cardinality(p_usuarios), 0) = 0 THEN
    RAISE EXCEPTION 'Elige al menos a una persona';
  END IF;
  IF cardinality(p_usuarios) > 300 THEN
    RAISE EXCEPTION 'Son demasiadas personas en un solo envío (máximo 300)';
  END IF;

  WITH nuevos AS (
    INSERT INTO public.agenda_alertas_envios (user_id, reunion_id, tipo, mensaje, estado, creado_por, dispositivos)
    SELECT u.id, p_reunion, 'manual', nullif(left(trim(p_mensaje), 180), ''),
           CASE WHEN EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = u.id)
                THEN 'pendiente' ELSE 'sin_dispositivo' END,
           auth.uid(),
           (SELECT count(*)::int FROM public.push_subscriptions p WHERE p.user_id = u.id)
      FROM auth.users u
     WHERE u.id = ANY (p_usuarios)
    RETURNING id, estado)
  SELECT array_agg(id), count(*) FILTER (WHERE estado = 'sin_dispositivo')::int INTO v_ids, v_sin FROM nuevos;

  RETURN jsonb_build_object('ids', coalesce(to_jsonb(v_ids), '[]'::jsonb),
                            'total', coalesce(cardinality(v_ids), 0), 'sin_dispositivo', coalesce(v_sin, 0));
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_enviar(uuid, uuid[], text) FROM public;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_enviar(uuid, uuid[], text) TO authenticated;

-- «Enviarme una prueba»: cualquiera, a sus propios teléfonos (máximo 5 cada 10 minutos).
CREATE OR REPLACE FUNCTION public.push_probar()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id bigint;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.push_subscriptions WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Primero activa las notificaciones en este teléfono';
  END IF;
  IF (SELECT count(*) FROM public.agenda_alertas_envios
       WHERE user_id = auth.uid() AND tipo = 'prueba' AND creado_en > now() - interval '10 minutes') >= 5 THEN
    RAISE EXCEPTION 'Ya mandaste varias pruebas; espera unos minutos';
  END IF;
  INSERT INTO public.agenda_alertas_envios (user_id, tipo, estado, creado_por)
  VALUES (auth.uid(), 'prueba', 'pendiente', auth.uid())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.push_probar() FROM public;
GRANT EXECUTE ON FUNCTION public.push_probar() TO authenticated;

-- Historial con nombres y comité.
CREATE OR REPLACE FUNCTION public.agenda_alertas_historial(p_limite int DEFAULT 80)
RETURNS TABLE (id bigint, creado_en timestamptz, enviado_en timestamptz, nombre text, email text, tipo text, estado text,
               entregados int, dispositivos int, error text, mensaje text, comite text, fecha_sesion date, hora_inicio time,
               enviado_por text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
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
   WHERE e.tipo <> 'prueba'
   ORDER BY e.id DESC
   LIMIT least(greatest(coalesce(p_limite, 80), 1), 500);
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_historial(int) FROM public;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_historial(int) TO authenticated;

-- ── 5. Para la función agenda-alertas (sólo service_role) ───────────────────
-- Deja en la fila los avisos automáticos que ya tocan (hora de la Ciudad de México).
--   Un día antes: desde las 9:00 a. m. del día anterior.
--   El mismo día: desde las 7:30 a. m. (si falta más de una hora para empezar).
--   Una hora antes: cuando faltan 65 minutos o menos.
-- Sólo a quien tiene al menos un teléfono activo; cada aviso sale una sola vez
-- (si la sesión cambia de fecha u hora, vuelve a avisar).
CREATE OR REPLACE FUNCTION public.agenda_alertas_preparar()
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ahora timestamp := (now() AT TIME ZONE 'America/Mexico_City');
  v_hoy   date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_n     int;
BEGIN
  WITH ses AS (
    SELECT r.id, r.comite_id, r.fecha_sesion, r.hora_inicio,
           CASE WHEN r.hora_inicio IS NULL THEN NULL ELSE r.fecha_sesion + r.hora_inicio END AS inicio
      FROM public.agenda_reuniones r
      JOIN public.agenda_comites c ON c.id = r.comite_id AND c.activo
     WHERE r.estatus = 'Programada'
       AND r.fecha_sesion BETWEEN v_hoy AND v_hoy + 1
  ), toca AS (
    SELECT d.user_id, s.id AS reunion_id, t.tipo,
           t.tipo || ':' || s.id || ':' || s.fecha_sesion || 'T' || coalesce(to_char(s.hora_inicio, 'HH24:MI'), '') AS clave
      FROM public.agenda_alertas_destinatarios d
      JOIN ses s ON (d.comites IS NULL OR cardinality(d.comites) = 0 OR s.comite_id = ANY (d.comites))
      CROSS JOIN LATERAL (VALUES
        ('dia_antes',  d.dia_antes  AND s.fecha_sesion = v_hoy + 1 AND v_ahora::time >= time '09:00'),
        ('mismo_dia',  d.mismo_dia  AND s.fecha_sesion = v_hoy AND v_ahora::time >= time '07:30'
                                    AND (s.inicio IS NULL OR s.inicio > v_ahora)
                                    AND NOT (d.hora_antes AND s.inicio IS NOT NULL AND s.inicio - v_ahora <= interval '70 minutes')),
        ('hora_antes', d.hora_antes AND s.inicio IS NOT NULL AND s.inicio > v_ahora
                                    AND s.inicio - v_ahora <= interval '65 minutes')
      ) AS t(tipo, va)
     WHERE d.activo AND t.va
       AND EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = d.user_id)
  ), ins AS (
    INSERT INTO public.agenda_alertas_envios (user_id, reunion_id, tipo, clave, estado)
    SELECT user_id, reunion_id, tipo, clave, 'pendiente' FROM toca
    ON CONFLICT (user_id, clave) DO NOTHING
    RETURNING 1)
  SELECT count(*)::int INTO v_n FROM ins;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_preparar() FROM public, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_preparar() TO service_role;

-- Toma lo pendiente para mandarlo (y lo que se quedó «enviando» más de 5 minutos).
CREATE OR REPLACE FUNCTION public.agenda_alertas_tomar(p_limite int DEFAULT 200)
RETURNS TABLE (id bigint, user_id uuid, tipo text, mensaje text, reunion_id uuid,
               comite_siglas text, comite_nombre text, area text, numero_sesion text,
               fecha_sesion date, hora_inicio time, hora_fin time, lugar text, modalidad text, estatus text,
               enviado_por text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH t AS (
    SELECT e.id FROM public.agenda_alertas_envios e
     WHERE (e.estado = 'pendiente' OR (e.estado = 'enviando' AND e.tomado_en < now() - interval '5 minutes'))
       AND e.creado_en > now() - interval '1 day'
     ORDER BY e.id
     LIMIT least(greatest(coalesce(p_limite, 200), 1), 500)
     FOR UPDATE SKIP LOCKED
  ), u AS (
    UPDATE public.agenda_alertas_envios e SET estado = 'enviando', tomado_en = now()
      FROM t WHERE e.id = t.id
    RETURNING e.*)
  SELECT u.id, u.user_id, u.tipo, u.mensaje, u.reunion_id,
         coalesce(nullif(c.acronimo, ''), ''), c.nombre, coalesce(c.area, r.area), r.numero_sesion,
         r.fecha_sesion, r.hora_inicio, r.hora_fin, r.lugar, r.modalidad, r.estatus,
         (SELECT public._agenda_alertas_nombre(x.raw_user_meta_data, x.email) FROM auth.users x WHERE x.id = u.creado_por)
    FROM u
    LEFT JOIN public.agenda_reuniones r ON r.id = u.reunion_id
    LEFT JOIN public.agenda_comites c ON c.id = r.comite_id;
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_tomar(int) FROM public, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_tomar(int) TO service_role;

-- ── 6. Reloj: cada 10 minutos ───────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

DO $$
DECLARE j record;
BEGIN
  -- El recordatorio viejo por área (send-agenda-notifications) ya no se usa.
  FOR j IN SELECT jobname FROM cron.job
            WHERE command ILIKE '%send-agenda-notifications%' OR jobname = 'agenda-alertas-cada-10-min'
  LOOP
    PERFORM cron.unschedule(j.jobname);
  END LOOP;
END $$;

-- La llave anon es pública (es la misma de js/supabase-client.js): el reloj sólo
-- puede pedir «manda lo que toca»; quién recibe qué lo decide la base.
SELECT cron.schedule(
  'agenda-alertas-cada-10-min',
  '*/10 * * * *',
  $cron$
  SELECT net.http_post(
    url     := 'https://fgstncvuuhpgyzmjceyr.supabase.co/functions/v1/agenda-alertas',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZnc3RuY3Z1dWhwZ3l6bWpjZXlyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU4NzQ0NDQsImV4cCI6MjA4MTQ1MDQ0NH0.YEDIKuWt5iKUEI0BAvidINUz0aZBvQM0h6XRJ-uslB8'),
    body    := jsonb_build_object('modo', 'enviar'),
    timeout_milliseconds := 30000);
  $cron$
);

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════════════
-- Revisar que quedó:
--   SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'agenda-alertas-cada-10-min';
--   SELECT count(*) AS telefonos, count(DISTINCT user_id) AS personas FROM public.push_subscriptions;
--   SELECT creado_en, tipo, estado, entregados, error FROM public.agenda_alertas_envios ORDER BY id DESC LIMIT 20;
--   -- Respuestas del reloj (si algo falla, aquí se ve):
--   SELECT created, status_code, left(content::text, 200) FROM net._http_response ORDER BY created DESC LIMIT 5;
-- ═══════════════════════════════════════════════════════════════════════════
