-- ============================================================================
-- CALENDARIO · Recordatorios al teléfono (5 minutos antes, o el tiempo que elijas)
--
--   · Cada tarea con hora puede llevar un aviso: de 0 minutos a 7 días antes
--     (agpriv_tareas.avisar_min; vacío = sin aviso).
--   · Le llega al dueño y a quien captura. Quien sólo consulta no lo recibe, salvo
--     que lo active. Cada quien decide, para sí mismo, si quiere recibirlos y si el
--     aviso muestra el nombre de la tarea o sólo «Tienes una actividad».
--   · Privado, como el resto del Calendario: los recordatorios tienen su propia fila
--     (agpriv_avisos), que nadie puede leer desde la página, ni el administrador. No
--     pasan por el historial de alertas de la Agenda de Comités. El nombre de la
--     tarea no se guarda ahí: se lee al momento de mandar el aviso.
--   · Si la tarea cambia de hora, se vuelve a avisar a la hora nueva. Si ya está
--     hecha o cancelada, o la persona perdió el acceso, no se avisa.
--   · Un reloj revisa cada minuto y sólo trabaja si hay algo que avisar.
--
-- Requiere db/agenda_privada.sql y db/agenda_alertas_push.sql. Después de correrlo
-- hay que publicar la función agenda-alertas. Es idempotente: se puede repetir.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. Lo que se elige ---------------------------------------------------------------
ALTER TABLE public.agpriv_tareas ADD COLUMN IF NOT EXISTS avisar_min int;
ALTER TABLE public.agpriv_tareas DROP CONSTRAINT IF EXISTS agpriv_tareas_avisar_chk;
ALTER TABLE public.agpriv_tareas ADD CONSTRAINT agpriv_tareas_avisar_chk CHECK (avisar_min IS NULL OR avisar_min BETWEEN 0 AND 10080);
COMMENT ON COLUMN public.agpriv_tareas.avisar_min IS 'Minutos antes de la hora para avisar al teléfono. Vacío = sin aviso.';
CREATE INDEX IF NOT EXISTS idx_agpriv_tareas_avisar ON public.agpriv_tareas (fecha)
  WHERE avisar_min IS NOT NULL AND hora IS NOT NULL AND estado = 'pendiente';

-- Vacío = lo normal de su papel (dueño y captura sí; consulta no).
ALTER TABLE public.agpriv_miembros ADD COLUMN IF NOT EXISTS avisos boolean;
ALTER TABLE public.agpriv_miembros ADD COLUMN IF NOT EXISTS avisos_titulo boolean NOT NULL DEFAULT true;

-- Cada quien cambia lo suyo, y sólo lo suyo.
CREATE OR REPLACE FUNCTION public.agpriv_mis_avisos(p_agenda uuid, p_avisos boolean, p_titulo boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF public._agpriv_rol(p_agenda) IS NULL THEN RAISE EXCEPTION 'No tienes acceso a este calendario.' USING ERRCODE = '42501'; END IF;
  UPDATE public.agpriv_miembros
     SET avisos = coalesce(p_avisos, avisos), avisos_titulo = coalesce(p_titulo, avisos_titulo)
   WHERE agenda_id = p_agenda AND email = public._agpriv_yo();
END;
$$;

-- 2. La fila de recordatorios (privada) ----------------------------------------------
CREATE TABLE IF NOT EXISTS public.agpriv_avisos (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tarea_id    uuid NOT NULL REFERENCES public.agpriv_tareas(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  momento     timestamptz NOT NULL,          -- cuándo tocaba avisar
  estado      text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'enviando', 'enviada', 'sin_dispositivo', 'fallida')),
  intentos    int NOT NULL DEFAULT 0,
  entregados  int,
  creado_en   timestamptz NOT NULL DEFAULT now(),
  tomado_en   timestamptz,
  enviado_en  timestamptz,
  UNIQUE (tarea_id, user_id, momento)        -- nunca dos veces el mismo
);
CREATE INDEX IF NOT EXISTS idx_agpriv_avisos_estado ON public.agpriv_avisos (estado, creado_en);
CREATE INDEX IF NOT EXISTS idx_agpriv_avisos_usuario ON public.agpriv_avisos (user_id, creado_en DESC);
ALTER TABLE public.agpriv_avisos ENABLE ROW LEVEL SECURITY;      -- sin reglas: nadie la lee desde la página
REVOKE ALL ON public.agpriv_avisos FROM anon, authenticated, public;

-- Cuándo empieza y cuándo toca avisar (la hora de las tareas es la de la Ciudad de México).
CREATE OR REPLACE FUNCTION public._agpriv_inicio(p_fecha date, p_hora time)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public
AS $$ SELECT (p_fecha + p_hora) AT TIME ZONE 'America/Mexico_City'; $$;

-- Los recordatorios que tocan ahora y todavía no se forman. Tolera hasta 15 minutos de
-- retraso (p. ej. si la base estuvo en pausa), pero nunca avisa de algo ya empezado.
CREATE OR REPLACE FUNCTION public._agpriv_por_avisar()
RETURNS TABLE (tarea_id uuid, user_id uuid, momento timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
  SELECT x.id, u.id, x.momento
    FROM (SELECT t.id, t.agenda_id, i.inicio, i.inicio - make_interval(mins => t.avisar_min) AS momento
            FROM public.agpriv_tareas t
           CROSS JOIN LATERAL (SELECT public._agpriv_inicio(t.fecha, t.hora) AS inicio) i
           WHERE t.avisar_min IS NOT NULL AND t.hora IS NOT NULL AND t.estado = 'pendiente'
             AND t.fecha BETWEEN (now() AT TIME ZONE 'America/Mexico_City')::date - 1
                             AND (now() AT TIME ZONE 'America/Mexico_City')::date + 8) x
    JOIN public.agpriv_miembros m ON m.agenda_id = x.agenda_id AND coalesce(m.avisos, m.rol IN ('dueno', 'captura'))
    JOIN auth.users u ON lower(u.email) = m.email
   WHERE x.momento <= now() AND x.momento > now() - interval '15 minutes'
     AND x.inicio > now() - interval '2 minutes'
     AND public._agpriv_activa(m.email)
     AND NOT EXISTS (SELECT 1 FROM public.agpriv_avisos a WHERE a.tarea_id = x.id AND a.user_id = u.id AND a.momento = x.momento);
$$;

-- ¿Hay algo que avisar? Lo pregunta el reloj cada minuto.
CREATE OR REPLACE FUNCTION public.agpriv_avisos_hay()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public._agpriv_por_avisar())
      OR EXISTS (SELECT 1 FROM public.agpriv_avisos a
                  WHERE (a.estado = 'pendiente' OR (a.estado = 'enviando' AND a.tomado_en < now() - interval '2 minutes'))
                    AND a.intentos < 5 AND a.creado_en > now() - interval '30 minutes');
$$;

-- Forma los que tocan y los entrega a la función que los manda (sólo la llave de servicio).
CREATE OR REPLACE FUNCTION public.agpriv_avisos_tomar(p_limite int DEFAULT 100)
RETURNS TABLE (id bigint, user_id uuid, intentos int, agenda_id uuid, agenda text, fecha date, hora time, hora_fin time,
               titulo text, lugar text, tipo text, faltan int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  INSERT INTO public.agpriv_avisos (tarea_id, user_id, momento)
  SELECT p.tarea_id, p.user_id, p.momento FROM public._agpriv_por_avisar() p
  ON CONFLICT DO NOTHING;

  RETURN QUERY
  WITH t AS (
    SELECT a.id FROM public.agpriv_avisos a
     WHERE (a.estado = 'pendiente' OR (a.estado = 'enviando' AND a.tomado_en < now() - interval '2 minutes'))
       AND a.intentos < 5 AND a.creado_en > now() - interval '30 minutes'
     ORDER BY a.id LIMIT least(greatest(coalesce(p_limite, 100), 1), 300)
     FOR UPDATE SKIP LOCKED
  ), u AS (
    UPDATE public.agpriv_avisos a SET estado = 'enviando', tomado_en = now(), intentos = a.intentos + 1
      FROM t WHERE a.id = t.id RETURNING a.*)
  SELECT u.id, u.user_id, u.intentos, g.id, g.nombre, k.fecha, k.hora, k.hora_fin,
         CASE WHEN coalesce(m.avisos_titulo, false) THEN k.titulo END,
         CASE WHEN coalesce(m.avisos_titulo, false) THEN k.lugar END,
         CASE WHEN coalesce(m.avisos_titulo, false) THEN k.tipo END,
         ceil(extract(epoch FROM public._agpriv_inicio(k.fecha, k.hora) - now()) / 60)::int
    FROM u
    JOIN public.agpriv_tareas k ON k.id = u.tarea_id
    JOIN public.agpriv_agendas g ON g.id = k.agenda_id
    JOIN auth.users x ON x.id = u.user_id
    LEFT JOIN public.agpriv_miembros m ON m.agenda_id = g.id AND m.email = lower(x.email);
END;
$$;

-- Cómo le fue a cada uno. Lo que falló por algo pasajero vuelve a la fila.
CREATE OR REPLACE FUNCTION public.agpriv_avisos_cerrar(p_id bigint, p_estado text, p_entregados int DEFAULT 0)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  UPDATE public.agpriv_avisos SET estado = p_estado, entregados = p_entregados, enviado_en = now() WHERE id = p_id;
$$;

REVOKE ALL ON FUNCTION public._agpriv_inicio(date, time), public._agpriv_por_avisar(), public.agpriv_avisos_hay(),
                     public.agpriv_avisos_tomar(int), public.agpriv_avisos_cerrar(bigint, text, int) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agpriv_avisos_tomar(int), public.agpriv_avisos_cerrar(bigint, text, int) TO service_role;
REVOKE ALL ON FUNCTION public.agpriv_mis_avisos(uuid, boolean, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.agpriv_mis_avisos(uuid, boolean, boolean) TO authenticated;

-- 3. La app de Android (APK): pregunta con su llave y también recibe éstos ---------------
-- Desde la versión 1.6 también recibe los de las próximas 48 horas y los agenda en el
-- reloj del teléfono: así suenan a tiempo con el teléfono bloqueado.
-- (La misma de db/app_android.sql, más los recordatorios. Si vuelves a correr aquel
-- script, corre éste después.)
DO $do$
BEGIN
  IF to_regclass('public.app_dispositivos') IS NULL OR to_regclass('public.seguimiento_notificaciones') IS NULL THEN RETURN; END IF;
  EXECUTE $f$
-- Ojo: db/vehiculos_avisos.sql vuelve a definir app_avisos con los avisos de vehículos.
-- Si se corre este archivo después, hay que volver a correr aquél.
CREATE OR REPLACE FUNCTION public.app_avisos(p_llave text, p_desde bigint DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_disp   public.app_dispositivos%ROWTYPE;
  v_ultimo bigint;
  v_avisos jsonb := '[]'::jsonb;
  v_cal    jsonb := '[]'::jsonb;
  v_prox   jsonb := '[]'::jsonb;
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
  RETURN jsonb_build_object('ok', true, 'ultimo', coalesce(v_ultimo, 0), 'avisos', v_avisos || v_cal, 'proximos', v_prox);
END;
$$;
  $f$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.app_avisos(text, bigint) FROM public';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.app_avisos(text, bigint) TO anon, authenticated';
END;
$do$;

COMMIT;

-- 4. El reloj: cada minuto, y sólo llama a la función si hay algo que avisar --------------
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

DO $$
DECLARE j record;
BEGIN
  FOR j IN SELECT jobname FROM cron.job WHERE jobname IN ('calendario-avisos-cada-minuto', 'calendario-avisos-limpieza') LOOP
    PERFORM cron.unschedule(j.jobname);
  END LOOP;
END $$;

-- La llave es la pública (la misma de js/supabase-client.js): sólo puede pedir «manda lo que toca».
SELECT cron.schedule(
  'calendario-avisos-cada-minuto',
  '* * * * *',
  $cron$
  SELECT net.http_post(
    url     := 'https://fgstncvuuhpgyzmjceyr.supabase.co/functions/v1/agenda-alertas',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZnc3RuY3Z1dWhwZ3l6bWpjZXlyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU4NzQ0NDQsImV4cCI6MjA4MTQ1MDQ0NH0.YEDIKuWt5iKUEI0BAvidINUz0aZBvQM0h6XRJ-uslB8'),
    body    := jsonb_build_object('modo', 'calendario'),
    timeout_milliseconds := 30000)
  WHERE public.agpriv_avisos_hay();
  $cron$
);

-- Los recordatorios viejos no se guardan: una semana basta para revisar que salgan.
SELECT cron.schedule(
  'calendario-avisos-limpieza',
  '25 9 * * *',   -- 3:25 a. m. en la Ciudad de México
  $cron$ DELETE FROM public.agpriv_avisos WHERE creado_en < now() - interval '7 days' $cron$
);

NOTIFY pgrst, 'reload schema';

-- Para revisar que salgan (sin nombres de tareas):
--   SELECT creado_en AT TIME ZONE 'America/Mexico_City' AS cuando, estado, entregados, intentos FROM public.agpriv_avisos ORDER BY id DESC LIMIT 20;
