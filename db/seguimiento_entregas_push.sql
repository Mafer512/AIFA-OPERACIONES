-- ============================================================================
-- SEGUIMIENTO · Aviso al teléfono de quien valida cuando se entrega una tarea
--
-- Cuando alguien entrega una tarea de Agenda (queda «Por validar»), la base le avisa al
-- teléfono a quien la puede validar: el admin de Seguimiento (el Director) y
-- los editores con la casilla «Valida» cuya área incluye la tarea. A quien la
-- entregó no se le avisa. Las cuentas de baja tampoco reciben nada.
--
-- Usa lo mismo que los avisos de la Agenda de Comités (db/agenda_alertas_push.sql
-- y la función supabase/functions/agenda-alertas): la fila
-- agenda_alertas_envios, los teléfonos de push_subscriptions y el reloj de cada
-- 10 minutos. Además, al entregar se le pide a la función que mande en ese
-- momento (pg_net), así el aviso llega en segundos.
--
--   · seguimiento_tareas.entrega_nota → lo que escribió quien entregó.
--   · agenda_alertas_envios.tarea_id / datos → de qué tarea es el aviso.
--   · seguimiento_validadores_de(subdirección, gerencia) → a quién avisar.
--
-- Requiere: db/agenda_alertas_push.sql, db/seguimiento_validacion.sql,
-- db/seguimiento_validadores.sql y db/seguimiento_acceso_bajas.sql. Después de
-- correrlo, vuelve a publicar la función agenda-alertas (trae el aviso nuevo).
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. La nota de entrega --------------------------------------------------------
ALTER TABLE public.seguimiento_tareas ADD COLUMN IF NOT EXISTS entrega_nota text;
COMMENT ON COLUMN public.seguimiento_tareas.entrega_nota IS 'Lo que escribió quien entregó la tarea para validación: qué se hizo.';
ALTER TABLE public.seguimiento_tareas DROP CONSTRAINT IF EXISTS seguimiento_tareas_entrega_nota_chk;
ALTER TABLE public.seguimiento_tareas ADD CONSTRAINT seguimiento_tareas_entrega_nota_chk
  CHECK (length(coalesce(entrega_nota, '')) <= 1000);

-- 2. La fila de avisos también lleva avisos de Seguimiento ------------------------
ALTER TABLE public.agenda_alertas_envios ADD COLUMN IF NOT EXISTS tarea_id uuid
  REFERENCES public.seguimiento_tareas(id) ON DELETE SET NULL;
ALTER TABLE public.agenda_alertas_envios ADD COLUMN IF NOT EXISTS datos jsonb;

DO $do$
DECLARE c record;
BEGIN
  -- El CHECK de «tipo» se creó sin nombre: se quita el que haya y se pone uno con el tipo nuevo.
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.agenda_alertas_envios'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%tipo%'
  LOOP
    EXECUTE format('ALTER TABLE public.agenda_alertas_envios DROP CONSTRAINT %I', c.conname);
  END LOOP;
END;
$do$;
ALTER TABLE public.agenda_alertas_envios ADD CONSTRAINT agenda_alertas_envios_tipo_chk
  CHECK (tipo IN ('dia_antes', 'mismo_dia', 'hora_antes', 'manual', 'prueba', 'seg_entrega'));

-- 3. A quién avisar: quien valida esa área ---------------------------------------
CREATE OR REPLACE FUNCTION public.seguimiento_validadores_de(p_subdireccion text, p_gerencia text)
RETURNS TABLE (user_id uuid, email text, nombre text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT DISTINCT ON (u.id) u.id, a.email::text, a.nombre::text
  FROM public.seguimiento_acceso a
  JOIN auth.users u ON lower(u.email) = a.email
  WHERE (
          a.rol = 'admin'
          OR (a.rol = 'editor' AND a.puede_validar AND (
                a.subdireccion IS NULL
                OR (a.subdireccion = p_subdireccion AND (
                      a.gerencia IS NULL
                      OR nullif(btrim(coalesce(p_gerencia, '')), '') IS NULL
                      OR lower(btrim(p_gerencia)) = lower(btrim(a.gerencia))))))
        )
    AND public.seguimiento_estado_cuenta(a.email) <> 'baja'
  ORDER BY u.id;
$$;
REVOKE ALL ON FUNCTION public.seguimiento_validadores_de(text, text) FROM public, anon, authenticated;

-- 4. Al entregar: un aviso para cada quien valida ----------------------------------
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
    'nota', left(NEW.entrega_nota, 300),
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

  -- Que salga ya, sin esperar al reloj. Si pg_net no está, lo manda el reloj.
  IF v_n > 0 THEN
    BEGIN
      PERFORM net.http_post(
        url     := 'https://fgstncvuuhpgyzmjceyr.supabase.co/functions/v1/agenda-alertas',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZnc3RuY3Z1dWhwZ3l6bWpjZXlyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU4NzQ0NDQsImV4cCI6MjA4MTQ1MDQ0NH0.YEDIKuWt5iKUEI0BAvidINUz0aZBvQM0h6XRJ-uslB8'),
        body    := jsonb_build_object('modo', 'enviar'),
        timeout_milliseconds := 30000);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_avisar_entrega() FROM public;

DROP TRIGGER IF EXISTS trg_seguimiento_avisar_entrega ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_avisar_entrega
AFTER INSERT OR UPDATE OF estatus ON public.seguimiento_tareas
FOR EACH ROW EXECUTE FUNCTION public._seguimiento_avisar_entrega();

-- 5. La función toma también los avisos de Seguimiento ----------------------------
-- (Misma de db/agenda_alertas_push.sql, con tarea_id y datos al final.)
DROP FUNCTION IF EXISTS public.agenda_alertas_tomar(int);
CREATE FUNCTION public.agenda_alertas_tomar(p_limite int DEFAULT 200)
RETURNS TABLE (id bigint, user_id uuid, tipo text, mensaje text, reunion_id uuid,
               comite_siglas text, comite_nombre text, area text, numero_sesion text,
               fecha_sesion date, hora_inicio time, hora_fin time, lugar text, modalidad text, estatus text,
               enviado_por text, tarea_id uuid, datos jsonb)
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
         (SELECT public._agenda_alertas_nombre(x.raw_user_meta_data, x.email) FROM auth.users x WHERE x.id = u.creado_por),
         u.tarea_id, u.datos
    FROM u
    LEFT JOIN public.agenda_reuniones r ON r.id = u.reunion_id
    LEFT JOIN public.agenda_comites c ON c.id = r.comite_id;
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_tomar(int) FROM public, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_tomar(int) TO service_role;

-- 6. El historial de la Agenda sigue siendo sólo de la Agenda ----------------------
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
   WHERE e.tipo NOT IN ('prueba', 'seg_entrega')
   ORDER BY e.id DESC
   LIMIT least(greatest(coalesce(p_limite, 80), 1), 500);
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_alertas_historial(int) FROM public;
GRANT EXECUTE ON FUNCTION public.agenda_alertas_historial(int) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
--   SELECT * FROM public.seguimiento_validadores_de('SSO', NULL);
--   SELECT creado_en, tipo, estado, entregados, datos ->> 'folio' AS folio, error
--     FROM public.agenda_alertas_envios WHERE tipo = 'seg_entrega' ORDER BY id DESC LIMIT 20;
