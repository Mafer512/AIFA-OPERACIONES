-- ============================================================================
-- SEGUIMIENTO · Campanita de avisos y cambios en tiempo real
--
-- 1. seguimiento_notificaciones: los avisos de cada quien (la campanita de
--    arriba). La base los escribe sola cuando:
--      · te asignan una tarea (responsable u «otros responsables»)  → asignada
--      · alguien entrega una tarea que tú validas                     → entrega
--      · validan una tarea que entregaste o que tienes asignada       → validada
--      · la regresan para corrección                                  → regresada
--    Además del aviso en la campanita, los de asignada / validada / regresada
--    también llegan al teléfono (los de entrega ya llegaban:
--    db/seguimiento_entregas_push.sql). Nunca se le avisa a quien hizo el cambio.
-- 2. Tiempo real: seguimiento_tareas y seguimiento_notificaciones entran a la
--    publicación de Realtime; la página se entera al momento (cada quien sólo
--    recibe lo que la base le deja ver).
--
-- A quién le toca una tarea se sabe por el nombre: el de su cuenta (perfil o
-- Acceso de Seguimiento) igual al responsable o a quien ocupa el cargo.
--
-- Requiere: db/seguimiento_entregas_push.sql (y lo que ése requiere). Después
-- de correrlo, vuelve a publicar la función agenda-alertas.
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. Los avisos de cada quien ------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.seguimiento_notificaciones (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tipo        text NOT NULL,
  tarea_id    uuid REFERENCES public.seguimiento_tareas(id) ON DELETE CASCADE,
  folio       text,
  titulo      text NOT NULL,
  cuerpo      text,
  de_nombre   text,
  datos       jsonb NOT NULL DEFAULT '{}'::jsonb,
  creado_en   timestamptz NOT NULL DEFAULT now(),
  leida_en    timestamptz,
  CONSTRAINT seguimiento_notificaciones_tipo_chk CHECK (tipo IN ('asignada', 'entrega', 'validada', 'regresada'))
);
CREATE INDEX IF NOT EXISTS idx_seg_notif_usuario ON public.seguimiento_notificaciones (user_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS idx_seg_notif_sin_leer ON public.seguimiento_notificaciones (user_id) WHERE leida_en IS NULL;

ALTER TABLE public.seguimiento_notificaciones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "seg_notif: cada quien las suyas" ON public.seguimiento_notificaciones;
CREATE POLICY "seg_notif: cada quien las suyas" ON public.seguimiento_notificaciones
  FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON public.seguimiento_notificaciones FROM anon, authenticated;
GRANT SELECT ON public.seguimiento_notificaciones TO authenticated;

-- Marcar como leídas (las indicadas, o todas si no se indica ninguna).
CREATE OR REPLACE FUNCTION public.seguimiento_notif_leer(p_ids bigint[] DEFAULT NULL)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_n int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión'; END IF;
  UPDATE public.seguimiento_notificaciones
     SET leida_en = now()
   WHERE user_id = auth.uid() AND leida_en IS NULL
     AND (p_ids IS NULL OR id = ANY (p_ids));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.seguimiento_notif_leer(bigint[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.seguimiento_notif_leer(bigint[]) TO authenticated;

-- Los avisos al teléfono de estos tipos van por la misma fila que la Agenda.
DO $do$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.agenda_alertas_envios'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%tipo%'
  LOOP
    EXECUTE format('ALTER TABLE public.agenda_alertas_envios DROP CONSTRAINT %I', c.conname);
  END LOOP;
END;
$do$;
ALTER TABLE public.agenda_alertas_envios ADD CONSTRAINT agenda_alertas_envios_tipo_chk
  CHECK (tipo IN ('dia_antes', 'mismo_dia', 'hora_antes', 'manual', 'prueba',
                  'seg_entrega', 'seg_asignada', 'seg_validada', 'seg_regresada'));

-- 2. ¿De quién es este nombre? ----------------------------------------------------
-- Sin acentos, en minúsculas y con un solo espacio: «José  García» = «jose garcia».
CREATE OR REPLACE FUNCTION public._seguimiento_norm(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT nullif(regexp_replace(translate(lower(btrim(coalesce(p, ''))), 'áéíóúüñàèìòù', 'aeiouunaeiou'), '\s+', ' ', 'g'), '');
$$;

-- Las cuentas con acceso a Seguimiento cuyo nombre es ése (y que no están de baja).
CREATE OR REPLACE FUNCTION public.seguimiento_cuentas_por_nombre(p_nombre text)
RETURNS TABLE (user_id uuid, email text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT DISTINCT u.id, a.email::text
  FROM public.seguimiento_acceso a
  JOIN auth.users u ON lower(u.email) = a.email
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE public._seguimiento_norm(p_nombre) IS NOT NULL
    AND public._seguimiento_norm(p_nombre) IN (
          public._seguimiento_norm(a.nombre),
          public._seguimiento_norm(p.full_name),
          public._seguimiento_norm(u.raw_user_meta_data ->> 'full_name'),
          public._seguimiento_norm(u.raw_user_meta_data ->> 'name'))
    AND public.seguimiento_estado_cuenta(a.email) <> 'baja';
$$;
REVOKE ALL ON FUNCTION public.seguimiento_cuentas_por_nombre(text) FROM public, anon, authenticated;

-- Las personas de una tarea: el principal (o quien ocupa el cargo) y los demás.
CREATE OR REPLACE FUNCTION public._seguimiento_personas(p_tarea jsonb)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT coalesce(array_agg(DISTINCT x) FILTER (WHERE x IS NOT NULL), '{}')
  FROM (
    SELECT public._seguimiento_norm(coalesce(nullif(btrim(p_tarea ->> 'responsable_nombre'), ''), p_tarea ->> 'responsable')) AS x
    UNION ALL
    SELECT public._seguimiento_norm(coalesce(nullif(btrim(c ->> 'responsable_nombre'), ''), c ->> 'responsable'))
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_tarea -> 'corresponsables') = 'array' THEN p_tarea -> 'corresponsables' ELSE '[]'::jsonb END) c
  ) s;
$$;

-- Pide a la función que mande ya lo que haya en la fila (si no, lo manda el reloj).
CREATE OR REPLACE FUNCTION public._seguimiento_despachar()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;
REVOKE ALL ON FUNCTION public._seguimiento_despachar() FROM public, anon, authenticated;

-- 3. La base escribe los avisos ------------------------------------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_notificar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quien   text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_de      text;
  v_folio   text;
  v_nuevo   jsonb := to_jsonb(NEW);
  v_antes   jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  v_diaria  boolean := coalesce(to_jsonb(NEW) ->> 'clase', 'agenda') = 'diaria';
  v_lim     text;
  v_nuevos  text[];
  v_destino record;
  v_tipo    text;
  v_titulo  text;
  v_cuerpo  text;
  v_entrego text;
  v_push    int := 0;
BEGIN
  -- Quién hizo el cambio (para el texto y para no avisarle a él mismo).
  SELECT nullif(btrim(a.nombre), '') INTO v_de FROM public.seguimiento_acceso a WHERE a.email = v_quien LIMIT 1;
  v_de := coalesce(v_de, nullif(btrim(NEW.actualizado_por), ''), nullif(btrim(NEW.creado_por), ''), 'Alguien');
  v_folio := coalesce(
    CASE WHEN NEW.folio_area IS NOT NULL THEN NEW.subdireccion || '-' || CASE WHEN NEW.folio_area < 1000 THEN lpad(NEW.folio_area::text, 3, '0') ELSE NEW.folio_area::text END END,
    'SEG-' || lpad(NEW.folio::text, 4, '0'));
  v_lim := CASE WHEN NEW.fecha_limite IS NULL THEN NULL
                ELSE extract(day FROM NEW.fecha_limite)::int || ' de ' ||
                     (ARRAY['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[extract(month FROM NEW.fecha_limite)::int] END;

  -- a) Te asignaron una tarea (nueva, o te agregaron a una que ya existía).
  --    No en Diarias ni en la siguiente de una que se repite: serían avisos a diario.
  IF NOT v_diaria AND NEW.estatus NOT IN ('completada', 'cancelada')
     AND NOT (TG_OP = 'INSERT' AND NEW.tarea_origen IS NOT NULL) THEN
    v_nuevos := ARRAY(SELECT unnest(public._seguimiento_personas(v_nuevo))
                      EXCEPT SELECT unnest(CASE WHEN v_antes IS NULL THEN '{}'::text[] ELSE public._seguimiento_personas(v_antes) END));
    IF cardinality(v_nuevos) > 0 THEN
      v_titulo := '🗂️ ' || v_folio || ' · tienes una tarea nueva';
      v_cuerpo := v_de || ' te asignó «' || NEW.titulo || '».'
                  || CASE WHEN v_lim IS NOT NULL THEN E'\n📅 Vence el ' || v_lim || '.' ELSE '' END
                  || E'\nÁbrela para ver qué hay que hacer.';
      FOR v_destino IN
        SELECT DISTINCT c.user_id, c.email FROM unnest(v_nuevos) n, LATERAL public.seguimiento_cuentas_por_nombre(n) c
         WHERE c.email <> v_quien
      LOOP
        INSERT INTO public.seguimiento_notificaciones (user_id, tipo, tarea_id, folio, titulo, cuerpo, de_nombre, datos)
        VALUES (v_destino.user_id, 'asignada', NEW.id, v_folio, v_titulo, v_cuerpo, v_de,
                jsonb_build_object('subdireccion', NEW.subdireccion, 'fecha_limite', NEW.fecha_limite));
        INSERT INTO public.agenda_alertas_envios (user_id, tarea_id, tipo, clave, datos, estado, dispositivos)
        SELECT v_destino.user_id, NEW.id, 'seg_asignada', 'seg_asignada:' || NEW.id || ':' || to_char(now(), 'YYYYMMDDHH24MISSMS'),
               jsonb_build_object('folio', v_folio, 'titulo', NEW.titulo, 'subdireccion', NEW.subdireccion, 'de', v_de,
                                  'fecha_limite', NEW.fecha_limite, 'aviso_titulo', v_titulo, 'aviso_cuerpo', v_cuerpo),
               'pendiente', (SELECT count(*)::int FROM public.push_subscriptions p WHERE p.user_id = v_destino.user_id)
        WHERE EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = v_destino.user_id)
        ON CONFLICT (user_id, clave) DO NOTHING;
        v_push := v_push + 1;
      END LOOP;
    END IF;
  END IF;

  -- b) Entregada: a quien valida esa área (el teléfono ya lo avisa db/seguimiento_entregas_push.sql).
  IF NEW.estatus = 'por_validar' AND (TG_OP = 'INSERT' OR OLD.estatus IS DISTINCT FROM 'por_validar') AND NOT v_diaria THEN
    v_titulo := '📦 ' || v_folio || ' · lista para validar';
    v_cuerpo := 'De acuerdo con la tarea «' || NEW.titulo || '», ' || coalesce(nullif(btrim(NEW.entregada_por), ''), v_de)
                || ' informa que ya se le dio cumplimiento.'
                || CASE WHEN nullif(btrim(coalesce(to_jsonb(NEW) ->> 'entrega_nota', '')), '') IS NOT NULL
                        THEN E'\n📝 «' || left(to_jsonb(NEW) ->> 'entrega_nota', 300) || '»' ELSE '' END;
    INSERT INTO public.seguimiento_notificaciones (user_id, tipo, tarea_id, folio, titulo, cuerpo, de_nombre, datos)
    SELECT v.user_id, 'entrega', NEW.id, v_folio, v_titulo, v_cuerpo, coalesce(nullif(btrim(NEW.entregada_por), ''), v_de),
           jsonb_build_object('subdireccion', NEW.subdireccion, 'entrego_email', v_quien)
    FROM public.seguimiento_validadores_de(NEW.subdireccion, NEW.gerencia) v
    WHERE v.email <> v_quien;
  END IF;

  -- c) Validada o regresada: a quien la entregó y a quien la tiene asignada.
  IF TG_OP = 'UPDATE' AND OLD.estatus = 'por_validar' AND NEW.estatus <> 'por_validar' THEN
    SELECT n.datos ->> 'entrego_email' INTO v_entrego
      FROM public.seguimiento_notificaciones n
     WHERE n.tarea_id = NEW.id AND n.tipo = 'entrega'
     ORDER BY n.id DESC LIMIT 1;
    -- Retirar la entrega lo hace quien la entregó: eso no avisa.
    IF v_entrego IS NULL OR v_entrego <> v_quien THEN
      IF NEW.estatus = 'completada' THEN
        v_tipo := 'validada';
        v_titulo := '✅ ' || v_folio || ' · validada';
        v_cuerpo := v_de || ' validó «' || NEW.titulo || '»: queda como terminada. ¡Buen trabajo!';
      ELSE
        v_tipo := 'regresada';
        v_titulo := '↩️ ' || v_folio || ' · regresada para corrección';
        v_cuerpo := v_de || ' regresó «' || NEW.titulo || '». Revisa sus observaciones en los comentarios y vuelve a entregarla.';
      END IF;
      FOR v_destino IN
        SELECT DISTINCT d.user_id, d.email FROM (
          SELECT u.id AS user_id, lower(u.email)::text AS email FROM auth.users u WHERE v_entrego IS NOT NULL AND lower(u.email) = v_entrego
          UNION
          SELECT c.user_id, c.email FROM unnest(public._seguimiento_personas(v_nuevo)) n, LATERAL public.seguimiento_cuentas_por_nombre(n) c
        ) d
        WHERE d.email <> v_quien
      LOOP
        INSERT INTO public.seguimiento_notificaciones (user_id, tipo, tarea_id, folio, titulo, cuerpo, de_nombre, datos)
        VALUES (v_destino.user_id, v_tipo, NEW.id, v_folio, v_titulo, v_cuerpo, v_de, jsonb_build_object('subdireccion', NEW.subdireccion));
        INSERT INTO public.agenda_alertas_envios (user_id, tarea_id, tipo, clave, datos, estado, dispositivos)
        SELECT v_destino.user_id, NEW.id, 'seg_' || v_tipo, 'seg_' || v_tipo || ':' || NEW.id || ':' || to_char(now(), 'YYYYMMDDHH24MISSMS'),
               jsonb_build_object('folio', v_folio, 'titulo', NEW.titulo, 'subdireccion', NEW.subdireccion, 'de', v_de,
                                  'fecha_limite', NEW.fecha_limite, 'aviso_titulo', v_titulo, 'aviso_cuerpo', v_cuerpo),
               'pendiente', (SELECT count(*)::int FROM public.push_subscriptions p WHERE p.user_id = v_destino.user_id)
        WHERE EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = v_destino.user_id)
        ON CONFLICT (user_id, clave) DO NOTHING;
        v_push := v_push + 1;
      END LOOP;
    END IF;
  END IF;

  IF v_push > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_notificar() FROM public;

DROP TRIGGER IF EXISTS trg_seguimiento_notificar ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_notificar
AFTER INSERT OR UPDATE ON public.seguimiento_tareas
FOR EACH ROW EXECUTE FUNCTION public._seguimiento_notificar();

-- 4. Tiempo real -------------------------------------------------------------------
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'seguimiento_tareas') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.seguimiento_tareas;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'seguimiento_notificaciones') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.seguimiento_notificaciones;
    END IF;
  END IF;
END;
$do$;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
--   SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename LIKE 'seguimiento%';
--   SELECT creado_en, tipo, folio, titulo, leida_en FROM public.seguimiento_notificaciones ORDER BY id DESC LIMIT 20;
--   SELECT * FROM public.seguimiento_cuentas_por_nombre('Nombre Apellido');
