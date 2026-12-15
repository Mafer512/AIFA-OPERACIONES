-- ============================================================================
-- SEGUIMIENTO · Cada quien entrega su subtarea
--
-- Con las subtareas repartidas (db/seguimiento_subtareas_responsables.sql):
--   · cada persona entrega sólo lo suyo; quien valida puede con cualquiera. La
--     base apunta quién la entregó y cuándo, y no deja palomear la de otro;
--   · a quien valida le llega un aviso por cada subtarea entregada;
--   · con la última, la tarea pasa sola a «Por validar» y llega un solo aviso;
--   · quien valida puede regresar una subtarea, con comentario: le avisa sólo a
--     quien le toca, y si la tarea ya estaba por validar vuelve a «En proceso».
-- Las subtareas sin asignar siguen igual: las palomea cualquiera que pueda editar.
-- Si a quien le toca no tiene cuenta en Seguimiento, la puede palomear cualquiera.
--
-- Dentro de cada subtarea: entregado_por, entregado_en y, si la regresaron,
-- regreso: { nota, por, en }. Los pone la base; lo que mande la página no cuenta.
--
-- Requiere db/seguimiento_subtareas_responsables.sql (reemplaza su función de
-- avisos, con todo lo que ya hacía). Es idempotente. Si se vuelve a correr aquél,
-- hay que correr otra vez éste.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. Los tipos de aviso -----------------------------------------------------------
ALTER TABLE public.seguimiento_notificaciones DROP CONSTRAINT IF EXISTS seguimiento_notificaciones_tipo_chk;
ALTER TABLE public.seguimiento_notificaciones ADD CONSTRAINT seguimiento_notificaciones_tipo_chk
  CHECK (tipo IN ('asignada', 'entrega', 'validada', 'regresada', 'incompleta', 'subtarea', 'subentrega', 'subregreso'));
ALTER TABLE public.agenda_alertas_envios DROP CONSTRAINT IF EXISTS agenda_alertas_envios_tipo_chk;
ALTER TABLE public.agenda_alertas_envios ADD CONSTRAINT agenda_alertas_envios_tipo_chk
  CHECK (tipo IN ('dia_antes', 'mismo_dia', 'hora_antes', 'manual', 'prueba', 'seg_entrega', 'seg_asignada', 'seg_validada',
                  'seg_regresada', 'seg_incompleta', 'seg_subtarea', 'seg_subentrega', 'seg_subregreso'));

-- 2. Las subtareas de una tarea, listas para comparar ------------------------------
-- «quienes»: a quién le toca (nombres normalizados), sólo si sigue siendo responsable.
CREATE OR REPLACE FUNCTION public._seguimiento_subtareas(p_tarea jsonb)
RETURNS TABLE (id text, orden bigint, texto text, hecho boolean, quienes text[], archivos int, obs text, regreso jsonb)
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT i.item ->> 'id', i.orden, coalesce(i.item ->> 'texto', ''), coalesce(i.item ->> 'hecho', 'false') = 'true',
         coalesce((SELECT array_agg(DISTINCT public._seguimiento_norm(r.nombre))
                     FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(i.item -> 'resp') = 'array' THEN i.item -> 'resp' ELSE '[]'::jsonb END) AS r(nombre)
                    WHERE public._seguimiento_norm(r.nombre) = ANY (public._seguimiento_personas(p_tarea))), '{}'::text[]),
         CASE WHEN jsonb_typeof(i.item -> 'archivos') = 'array' THEN jsonb_array_length(i.item -> 'archivos') ELSE 0 END,
         nullif(btrim(i.item ->> 'obs'), ''),
         CASE WHEN jsonb_typeof(i.item -> 'regreso') = 'object' THEN i.item -> 'regreso' END
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_tarea -> 'checklist') = 'array' THEN p_tarea -> 'checklist' ELSE '[]'::jsonb END)
         WITH ORDINALITY AS i(item, orden)
   WHERE jsonb_typeof(i.item) = 'object';
$$;

-- ¿Alguno de esos nombres es esta cuenta?
CREATE OR REPLACE FUNCTION public._seguimiento_es_suya(p_quienes text[], p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM unnest(p_quienes) AS q(nombre), LATERAL public.seguimiento_cuentas_por_nombre(q.nombre) c WHERE c.email = p_email);
$$;
REVOKE ALL ON FUNCTION public._seguimiento_subtareas(jsonb) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public._seguimiento_es_suya(text[], text) FROM public, anon, authenticated;

-- 3. Para la página: cómo me llamo y quién tiene cuenta (nombres normalizados) -----
CREATE OR REPLACE FUNCTION public.seguimiento_mi_reparto()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  WITH n AS (
    SELECT a.email, public._seguimiento_norm(x.nombre) AS nombre
      FROM public.seguimiento_acceso a
      JOIN auth.users u ON lower(u.email) = a.email
      LEFT JOIN public.profiles p ON p.id = u.id
     CROSS JOIN LATERAL (VALUES (a.nombre), (p.full_name), (u.raw_user_meta_data ->> 'full_name'), (u.raw_user_meta_data ->> 'name')) AS x(nombre)
     WHERE public.seguimiento_puede_ver() AND public.seguimiento_estado_cuenta(a.email) <> 'baja'
  )
  SELECT jsonb_build_object(
    'mios', coalesce(jsonb_agg(DISTINCT n.nombre) FILTER (WHERE n.nombre IS NOT NULL AND n.email = lower(coalesce(auth.jwt() ->> 'email', ''))), '[]'::jsonb),
    'con_cuenta', coalesce(jsonb_agg(DISTINCT n.nombre) FILTER (WHERE n.nombre IS NOT NULL), '[]'::jsonb))
  FROM n;
$$;
REVOKE ALL ON FUNCTION public.seguimiento_mi_reparto() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.seguimiento_mi_reparto() TO authenticated;

-- 4. La regla: cada quien lo suyo, y con la última se entrega la tarea --------------
CREATE OR REPLACE FUNCTION public._seguimiento_entrega_subtareas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt      jsonb := auth.jwt();
  v_quien    text  := lower(coalesce(v_jwt ->> 'email', ''));
  v_valida   boolean;
  v_de       text;
  v_items    jsonb := '[]'::jsonb;
  v_i        jsonb;
  r          record;
  v_hecho    boolean;
  v_antes    boolean;
  v_total    int := 0;
  v_hechas   int := 0;
  v_entrega  int := 0;
  v_reabre   int := 0;
  v_reparto  boolean := false;
BEGIN
  -- Desde el SQL Editor o con la llave de servicio no hay persona: se guarda tal cual.
  IF v_jwt IS NULL OR coalesce(v_jwt ->> 'role', '') = 'service_role' THEN RETURN NEW; END IF;
  IF NEW.checklist IS NOT DISTINCT FROM OLD.checklist OR jsonb_typeof(NEW.checklist) <> 'array' THEN RETURN NEW; END IF;

  v_valida := coalesce(public.seguimiento_puede_validar(), false);
  SELECT nullif(btrim(a.nombre), '') INTO v_de FROM public.seguimiento_acceso a WHERE a.email = v_quien LIMIT 1;
  v_de := coalesce(v_de, nullif(btrim(NEW.actualizado_por), ''), v_quien);

  FOR r IN
    SELECT e.item, n.quienes, o.id AS antes_id, o.hecho AS antes_hecho, o.quienes AS antes_quienes,
           (SELECT x FROM jsonb_array_elements(OLD.checklist) x WHERE jsonb_typeof(x) = 'object' AND x ->> 'id' = e.item ->> 'id' LIMIT 1) AS viejo
      FROM jsonb_array_elements(NEW.checklist) WITH ORDINALITY AS e(item, orden)
      LEFT JOIN public._seguimiento_subtareas(to_jsonb(NEW)) n ON n.orden = e.orden
      LEFT JOIN LATERAL (SELECT y.* FROM public._seguimiento_subtareas(to_jsonb(OLD)) y WHERE y.id = e.item ->> 'id' LIMIT 1) o ON true
     ORDER BY e.orden
  LOOP
    v_i := r.item;
    IF jsonb_typeof(v_i) <> 'object' THEN v_items := v_items || jsonb_build_array(v_i); CONTINUE; END IF;
    v_hecho := coalesce(v_i ->> 'hecho', 'false') = 'true';
    v_antes := coalesce(r.antes_hecho, false);

    -- La de otra persona no se palomea ni se destapa (a menos que no tenga cuenta).
    -- Se conserva como estaba: así, si dos guardan a la vez, ninguno borra lo del otro.
    IF r.antes_id IS NOT NULL AND v_hecho <> v_antes AND NOT v_valida
       AND cardinality(r.quienes) > 0 AND cardinality(r.antes_quienes) > 0
       AND NOT public._seguimiento_es_suya(r.quienes || r.antes_quienes, v_quien)
       AND EXISTS (SELECT 1 FROM unnest(r.quienes) AS q(nombre), LATERAL public.seguimiento_cuentas_por_nombre(q.nombre) c) THEN
      v_hecho := v_antes;
      v_i := v_i || jsonb_build_object('hecho', v_antes);
    END IF;

    IF v_hecho AND NOT v_antes THEN
      v_entrega := v_entrega + 1;
      v_i := (v_i - 'regreso') || jsonb_build_object('entregado_por', v_de, 'entregado_en', now());
    ELSIF v_antes AND NOT v_hecho THEN
      v_reabre := v_reabre + 1;
      -- Si la destapa quien valida (y no es suya), es que la regresó.
      IF cardinality(r.quienes) > 0 AND NOT public._seguimiento_es_suya(r.quienes, v_quien) THEN
        v_i := (v_i - 'entregado_por' - 'entregado_en') || jsonb_build_object('regreso', jsonb_strip_nulls(jsonb_build_object(
                 'nota', nullif(left(btrim(coalesce(r.item -> 'regreso' ->> 'nota', '')), 1000), ''), 'por', v_de, 'en', now())));
      ELSE
        v_i := v_i - 'entregado_por' - 'entregado_en' - 'regreso';
      END IF;
    ELSE
      -- Sin cambio: lo que ya estaba apuntado se queda.
      v_i := (v_i - 'entregado_por' - 'entregado_en' - 'regreso') || jsonb_strip_nulls(jsonb_build_object(
               'entregado_por', r.viejo -> 'entregado_por', 'entregado_en', r.viejo -> 'entregado_en', 'regreso', r.viejo -> 'regreso'));
    END IF;

    v_total := v_total + 1;
    IF v_hecho THEN v_hechas := v_hechas + 1; END IF;
    IF cardinality(r.quienes) > 0 THEN v_reparto := true; END IF;
    v_items := v_items || jsonb_build_array(v_i);
  END LOOP;
  NEW.checklist := v_items;

  IF NEW.estatus = OLD.estatus THEN
    IF v_entrega > 0 AND v_reparto AND v_hechas = v_total
       AND NEW.estatus IN ('pendiente', 'en_proceso', 'en_revision', 'detenida', 'incompleta') THEN
      NEW.estatus       := 'por_validar';
      NEW.entregada_por := v_de;
      NEW.entregada_en  := now();
      NEW.entrega_nota  := (SELECT left(CASE WHEN count(*) = 1 THEN 'Se entregó su subtarea: ' ELSE 'Se entregaron las ' || count(*) || ' subtareas: ' END
                                        || string_agg('«' || left(x ->> 'texto', 60) || '»' || coalesce(' ' || (x ->> 'entregado_por'), ''), ', '), 900)
                              FROM jsonb_array_elements(v_items) x WHERE jsonb_typeof(x) = 'object');
    ELSIF v_reabre > 0 AND NEW.estatus = 'por_validar' THEN
      NEW.estatus      := 'en_proceso';
      NEW.entrega_nota := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_entrega_subtareas() FROM public;

-- Corre antes que trg_seguimiento_validacion (van en orden alfabético), que es la
-- que apunta la entrega y la validación de la tarea.
DROP TRIGGER IF EXISTS trg_seguimiento_entrega_subtareas ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_entrega_subtareas
BEFORE UPDATE ON public.seguimiento_tareas
FOR EACH ROW EXECUTE FUNCTION public._seguimiento_entrega_subtareas();

-- La de «lista para validar» sólo corría si la página mandaba el estatus. Ahora
-- también lo puede cambiar la base (al entregarse la última subtarea).
DROP TRIGGER IF EXISTS trg_seguimiento_avisar_entrega ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_avisar_entrega
AFTER INSERT OR UPDATE ON public.seguimiento_tareas
FOR EACH ROW
WHEN (nullif(current_setting('request.jwt.claims', true), '') IS NOT NULL)
EXECUTE FUNCTION public._seguimiento_avisar_entrega();

-- 5. Los avisos (los que ya había, más los de las subtareas) -----------------------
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
  v_nuevos  text[] := '{}';
  v_toca    record;
  v_sub     record;
  v_previa  record;
  v_reabrio boolean := false;
  v_nombres text;
  v_cuantas int;
  v_destino record;
  v_tipo    text;
  v_titulo  text;
  v_cuerpo  text;
  v_entrego text;
  v_entrego_nombre text;
  v_push    int := 0;
BEGIN
  -- ¿Se destapó alguna subtarea entregada? (la regresaron o la retiraron)
  IF TG_OP = 'UPDATE' AND NEW.checklist IS DISTINCT FROM OLD.checklist THEN
    v_reabrio := EXISTS (
      SELECT 1 FROM public._seguimiento_subtareas(v_antes) o JOIN public._seguimiento_subtareas(v_nuevo) n ON n.id = o.id
       WHERE o.hecho AND NOT n.hecho);
  END IF;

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
      FOR v_destino IN
        SELECT DISTINCT ON (c.user_id) c.user_id, c.email, s.textos
          FROM unnest(v_nuevos) AS p(nombre) CROSS JOIN LATERAL public.seguimiento_cuentas_por_nombre(p.nombre) c
          LEFT JOIN public._seguimiento_subtareas_nuevas(v_nuevo, v_antes) s ON s.persona = p.nombre
         WHERE c.email <> v_quien
         ORDER BY c.user_id, s.textos NULLS LAST
      LOOP
        -- Si además ya trae subtareas a su nombre, van en el mismo aviso.
        v_cuerpo := v_de || ' te asignó «' || NEW.titulo || '».'
                    || CASE WHEN v_destino.textos IS NOT NULL THEN E'\n👉 Te toca: ' || v_destino.textos || '.' ELSE '' END
                    || CASE WHEN v_lim IS NOT NULL THEN E'\n📅 Vence el ' || v_lim || '.' ELSE '' END
                    || E'\nÁbrela para ver qué hay que hacer.';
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
  IF TG_OP = 'UPDATE' AND OLD.estatus = 'por_validar' AND NEW.estatus NOT IN ('por_validar', 'incompleta') AND NOT v_reabrio THEN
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

  -- d) Incompleta: a quien la tiene asignada y a quien la había entregado, con el
  --    comentario de quien valida. Otro comentario sobre la misma vuelve a avisar.
  IF NEW.estatus = 'incompleta'
     AND (TG_OP = 'INSERT' OR OLD.estatus IS DISTINCT FROM 'incompleta' OR OLD.incompleta_en IS DISTINCT FROM NEW.incompleta_en) THEN
    v_entrego := NULL;
    v_entrego_nombre := NULL;
    IF TG_OP = 'UPDATE' AND OLD.estatus IN ('por_validar', 'completada', 'incompleta') THEN
      SELECT n.datos ->> 'entrego_email' INTO v_entrego
        FROM public.seguimiento_notificaciones n
       WHERE n.tarea_id = NEW.id AND n.tipo = 'entrega'
       ORDER BY n.id DESC LIMIT 1;
      v_entrego_nombre := nullif(btrim(OLD.entregada_por), '');
    END IF;
    v_titulo := '⚠️ ' || v_folio || ' · incompleta';
    v_cuerpo := v_de || ' marcó como incompleta «' || NEW.titulo || '».'
                || CASE WHEN NEW.incompleta_nota IS NOT NULL THEN E'\n💬 «' || left(NEW.incompleta_nota, 500) || '»' ELSE '' END
                || E'\nComplétala y vuelve a entregarla.';
    FOR v_destino IN
      SELECT DISTINCT d.user_id, d.email FROM (
        SELECT u.id AS user_id, lower(u.email)::text AS email FROM auth.users u
         WHERE lower(u.email) IN (v_entrego, lower(v_entrego_nombre))
        UNION
        SELECT c.user_id, c.email FROM public.seguimiento_cuentas_por_nombre(v_entrego_nombre) c
        UNION
        SELECT c.user_id, c.email FROM unnest(public._seguimiento_personas(v_nuevo)) n, LATERAL public.seguimiento_cuentas_por_nombre(n) c
      ) d
      WHERE d.email <> v_quien
    LOOP
      INSERT INTO public.seguimiento_notificaciones (user_id, tipo, tarea_id, folio, titulo, cuerpo, de_nombre, datos)
      VALUES (v_destino.user_id, 'incompleta', NEW.id, v_folio, v_titulo, v_cuerpo, v_de,
              jsonb_build_object('subdireccion', NEW.subdireccion, 'nota', NEW.incompleta_nota));
      INSERT INTO public.agenda_alertas_envios (user_id, tarea_id, tipo, clave, datos, estado, dispositivos)
      SELECT v_destino.user_id, NEW.id, 'seg_incompleta', 'seg_incompleta:' || NEW.id || ':' || to_char(now(), 'YYYYMMDDHH24MISSMS'),
             jsonb_build_object('folio', v_folio, 'titulo', NEW.titulo, 'subdireccion', NEW.subdireccion, 'de', v_de,
                                'fecha_limite', NEW.fecha_limite, 'aviso_titulo', v_titulo, 'aviso_cuerpo', v_cuerpo),
             'pendiente', (SELECT count(*)::int FROM public.push_subscriptions p WHERE p.user_id = v_destino.user_id)
      WHERE EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = v_destino.user_id)
      ON CONFLICT (user_id, clave) DO NOTHING;
      v_push := v_push + 1;
    END LOOP;
  END IF;

  -- e) Te toca una subtarea: a quien se le acaba de poner a su nombre. Al que se le
  --    asignó la tarea en este mismo cambio ya se le dijo arriba.
  IF NEW.estatus NOT IN ('completada', 'cancelada')
     AND ((TG_OP = 'UPDATE' AND NEW.checklist IS DISTINCT FROM OLD.checklist)
          OR (TG_OP = 'INSERT' AND NEW.tarea_origen IS NULL AND NOT v_diaria)) THEN
    FOR v_toca IN
      SELECT DISTINCT ON (c.user_id) c.user_id, c.email, s.textos, s.cuantas
        FROM public._seguimiento_subtareas_nuevas(v_nuevo, v_antes) s
       CROSS JOIN LATERAL public.seguimiento_cuentas_por_nombre(s.persona) c
       WHERE c.email <> v_quien AND NOT (s.persona = ANY (v_nuevos))
       ORDER BY c.user_id
    LOOP
      v_titulo := '👉 ' || v_folio || CASE WHEN v_toca.cuantas = 1 THEN ' · te toca una subtarea' ELSE ' · te tocan ' || v_toca.cuantas || ' subtareas' END;
      v_cuerpo := v_de || ' te asignó ' || v_toca.textos || ' de la tarea «' || NEW.titulo || '».'
                  || CASE WHEN v_lim IS NOT NULL THEN E'\n📅 La tarea vence el ' || v_lim || '.' ELSE '' END;
      INSERT INTO public.seguimiento_notificaciones (user_id, tipo, tarea_id, folio, titulo, cuerpo, de_nombre, datos)
      VALUES (v_toca.user_id, 'subtarea', NEW.id, v_folio, v_titulo, v_cuerpo, v_de,
              jsonb_build_object('subdireccion', NEW.subdireccion, 'fecha_limite', NEW.fecha_limite));
      INSERT INTO public.agenda_alertas_envios (user_id, tarea_id, tipo, clave, datos, estado, dispositivos)
      SELECT v_toca.user_id, NEW.id, 'seg_subtarea', 'seg_subtarea:' || NEW.id || ':' || to_char(now(), 'YYYYMMDDHH24MISSMS'),
             jsonb_build_object('folio', v_folio, 'titulo', NEW.titulo, 'subdireccion', NEW.subdireccion, 'de', v_de,
                                'fecha_limite', NEW.fecha_limite, 'aviso_titulo', v_titulo, 'aviso_cuerpo', v_cuerpo),
             'pendiente', (SELECT count(*)::int FROM public.push_subscriptions p WHERE p.user_id = v_toca.user_id)
      WHERE EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = v_toca.user_id)
      ON CONFLICT (user_id, clave) DO NOTHING;
      v_push := v_push + 1;
    END LOOP;
  END IF;

  -- f) Alguien entregó su subtarea: a quien valida. Si con ella quedó completa la
  --    tarea, ya se avisó arriba («lista para validar»). Varias seguidas de la misma
  --    persona (10 minutos) se juntan en un solo aviso.
  IF TG_OP = 'UPDATE' AND NOT v_diaria AND NEW.checklist IS DISTINCT FROM OLD.checklist
     AND NEW.estatus NOT IN ('por_validar', 'completada', 'cancelada') THEN
    SELECT string_agg('«' || left(n.texto, 90) || '»', ', ' ORDER BY n.orden) AS textos, count(*)::int AS cuantas,
           sum(n.archivos)::int AS archivos, max(n.obs) AS obs
      INTO v_sub
      FROM public._seguimiento_subtareas(v_nuevo) n
      LEFT JOIN public._seguimiento_subtareas(v_antes) o ON o.id = n.id
     WHERE n.hecho AND NOT coalesce(o.hecho, false) AND cardinality(n.quienes) > 0
       AND public._seguimiento_es_suya(n.quienes, v_quien);
    IF v_sub.cuantas > 0 THEN
      SELECT count(*) FILTER (WHERE x.hecho) || ' de ' || count(*) INTO v_tipo FROM public._seguimiento_subtareas(v_nuevo) x;
      FOR v_destino IN
        SELECT v.user_id, v.email FROM public.seguimiento_validadores_de(NEW.subdireccion, NEW.gerencia) v WHERE v.email <> v_quien
      LOOP
        v_nombres := v_sub.textos;
        v_cuantas := v_sub.cuantas;
        SELECT x.id, x.datos INTO v_previa FROM public.seguimiento_notificaciones x
         WHERE x.user_id = v_destino.user_id AND x.tarea_id = NEW.id AND x.tipo = 'subentrega' AND x.de_nombre = v_de
           AND x.leida_en IS NULL AND x.creado_en > now() - interval '10 minutes'
         ORDER BY x.id DESC LIMIT 1;
        IF v_previa.id IS NOT NULL THEN
          IF position(v_nombres IN coalesce(v_previa.datos ->> 'textos', '')) = 0 THEN
            v_nombres := (v_previa.datos ->> 'textos') || ', ' || v_nombres;
            v_cuantas := coalesce((v_previa.datos ->> 'cuantas')::int, 0) + v_cuantas;
          ELSE
            v_nombres := v_previa.datos ->> 'textos';
            v_cuantas := coalesce((v_previa.datos ->> 'cuantas')::int, v_cuantas);
          END IF;
          DELETE FROM public.seguimiento_notificaciones x WHERE x.id = v_previa.id;
          DELETE FROM public.agenda_alertas_envios e WHERE e.user_id = v_destino.user_id AND e.tarea_id = NEW.id AND e.tipo = 'seg_subentrega' AND e.estado = 'pendiente';
        END IF;
        v_titulo := '📦 ' || v_folio || ' · ' || v_de || ' entregó ' || CASE WHEN v_cuantas = 1 THEN left(v_nombres, 70) ELSE v_cuantas || ' subtareas' END || ' (' || v_tipo || ')';
        v_cuerpo := CASE WHEN v_cuantas = 1 THEN 'Es una subtarea' ELSE v_nombres END || ' de la tarea «' || NEW.titulo || '».'
                    || CASE WHEN v_sub.cuantas = 1 AND v_sub.obs IS NOT NULL THEN E'\n📝 «' || left(v_sub.obs, 300) || '»' ELSE '' END
                    || CASE WHEN v_sub.archivos > 0 THEN E'\n📎 ' || v_sub.archivos || CASE WHEN v_sub.archivos = 1 THEN ' archivo' ELSE ' archivos' END || ' de evidencia' ELSE '' END;
        INSERT INTO public.seguimiento_notificaciones (user_id, tipo, tarea_id, folio, titulo, cuerpo, de_nombre, datos)
        VALUES (v_destino.user_id, 'subentrega', NEW.id, v_folio, v_titulo, v_cuerpo, v_de,
                jsonb_build_object('subdireccion', NEW.subdireccion, 'textos', v_nombres, 'cuantas', v_cuantas));
        INSERT INTO public.agenda_alertas_envios (user_id, tarea_id, tipo, clave, datos, estado, dispositivos)
        SELECT v_destino.user_id, NEW.id, 'seg_subentrega', 'seg_subentrega:' || NEW.id || ':' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'),
               jsonb_build_object('folio', v_folio, 'titulo', NEW.titulo, 'subdireccion', NEW.subdireccion, 'de', v_de,
                                  'fecha_limite', NEW.fecha_limite, 'aviso_titulo', v_titulo, 'aviso_cuerpo', v_cuerpo),
               'pendiente', (SELECT count(*)::int FROM public.push_subscriptions p WHERE p.user_id = v_destino.user_id)
        WHERE EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = v_destino.user_id)
        ON CONFLICT (user_id, clave) DO NOTHING;
        v_push := v_push + 1;
      END LOOP;
    END IF;
  END IF;

  -- g) Quien valida regresó una subtarea: sólo a quien le toca, con su comentario.
  IF v_reabrio THEN
    FOR v_sub IN
      SELECT c.user_id, c.email, string_agg('«' || left(n.texto, 90) || '»', ', ' ORDER BY n.orden) AS textos, count(*)::int AS cuantas,
             string_agg(n.regreso ->> 'nota', E'\n' ORDER BY n.orden) AS nota
        FROM public._seguimiento_subtareas(v_nuevo) n
        JOIN public._seguimiento_subtareas(v_antes) o ON o.id = n.id
       CROSS JOIN LATERAL (SELECT DISTINCT z.user_id, z.email FROM unnest(n.quienes) AS q(nombre), LATERAL public.seguimiento_cuentas_por_nombre(q.nombre) z) c
       WHERE o.hecho AND NOT n.hecho AND n.regreso IS NOT NULL AND c.email <> v_quien
       GROUP BY c.user_id, c.email
    LOOP
      v_titulo := '↩️ ' || v_folio || CASE WHEN v_sub.cuantas = 1 THEN ' · te regresaron una subtarea' ELSE ' · te regresaron ' || v_sub.cuantas || ' subtareas' END;
      v_cuerpo := v_de || ' te regresó ' || v_sub.textos || ' de la tarea «' || NEW.titulo || '».'
                  || CASE WHEN v_sub.nota IS NOT NULL THEN E'\n💬 «' || left(v_sub.nota, 500) || '»' ELSE '' END
                  || E'\nCorrígela y vuelve a entregarla.';
      INSERT INTO public.seguimiento_notificaciones (user_id, tipo, tarea_id, folio, titulo, cuerpo, de_nombre, datos)
      VALUES (v_sub.user_id, 'subregreso', NEW.id, v_folio, v_titulo, v_cuerpo, v_de, jsonb_build_object('subdireccion', NEW.subdireccion));
      INSERT INTO public.agenda_alertas_envios (user_id, tarea_id, tipo, clave, datos, estado, dispositivos)
      SELECT v_sub.user_id, NEW.id, 'seg_subregreso', 'seg_subregreso:' || NEW.id || ':' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'),
             jsonb_build_object('folio', v_folio, 'titulo', NEW.titulo, 'subdireccion', NEW.subdireccion, 'de', v_de,
                                'fecha_limite', NEW.fecha_limite, 'aviso_titulo', v_titulo, 'aviso_cuerpo', v_cuerpo),
             'pendiente', (SELECT count(*)::int FROM public.push_subscriptions p WHERE p.user_id = v_sub.user_id)
      WHERE EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = v_sub.user_id)
      ON CONFLICT (user_id, clave) DO NOTHING;
      v_push := v_push + 1;
    END LOOP;
  END IF;

  IF v_push > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_notificar() FROM public;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Para revisar que quedó (debe salir un renglón):
-- SELECT tgname FROM pg_trigger WHERE tgname = 'trg_seguimiento_entrega_subtareas';
