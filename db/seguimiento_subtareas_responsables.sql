-- ============================================================================
-- SEGUIMIENTO · A quién le toca cada subtarea, con aviso automático
--
-- En una tarea con varios responsables, se arrastra a la persona a su subtarea
-- (o se elige en «Asignar»). Queda dentro de la propia subtarea:
--   checklist: [{ id, texto, hecho, …, resp: ['Nombre de la persona', …] }]
-- No hay columnas nuevas. La base le avisa sola, en la campanita y en el
-- teléfono, a quien se le acaba de poner una subtarea:
--   · sólo si es responsable de la tarea y la subtarea sigue pendiente;
--   · si en un mismo guardado le tocan varias, es un solo aviso;
--   · si en ese momento también se le asignó la tarea, va en ese mismo aviso.
--
-- Requiere db/seguimiento_incompleta.sql (reemplaza su función de avisos, con
-- todo lo que ya hacía). Es idempotente. Si se vuelve a correr aquél, hay que
-- correr otra vez éste.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. El tipo de aviso -------------------------------------------------------------
ALTER TABLE public.seguimiento_notificaciones DROP CONSTRAINT IF EXISTS seguimiento_notificaciones_tipo_chk;
ALTER TABLE public.seguimiento_notificaciones ADD CONSTRAINT seguimiento_notificaciones_tipo_chk
  CHECK (tipo IN ('asignada', 'entrega', 'validada', 'regresada', 'incompleta', 'subtarea'));
ALTER TABLE public.agenda_alertas_envios DROP CONSTRAINT IF EXISTS agenda_alertas_envios_tipo_chk;
ALTER TABLE public.agenda_alertas_envios ADD CONSTRAINT agenda_alertas_envios_tipo_chk
  CHECK (tipo IN ('dia_antes', 'mismo_dia', 'hora_antes', 'manual', 'prueba',
                  'seg_entrega', 'seg_asignada', 'seg_validada', 'seg_regresada', 'seg_incompleta', 'seg_subtarea'));

-- 2. Qué subtareas le acaban de tocar a cada persona ------------------------------
-- (nombre normalizado, «paso 1», «paso 2»…, cuántas). Compara con cómo estaba.
CREATE OR REPLACE FUNCTION public._seguimiento_subtareas_nuevas(p_nuevo jsonb, p_antes jsonb)
RETURNS TABLE (persona text, textos text, cuantas int)
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH ahora AS (
    SELECT i.item ->> 'id' AS id, i.item ->> 'texto' AS texto, i.orden, public._seguimiento_norm(r.nombre) AS persona
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_nuevo -> 'checklist') = 'array' THEN p_nuevo -> 'checklist' ELSE '[]'::jsonb END)
           WITH ORDINALITY AS i(item, orden),
           LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(i.item -> 'resp') = 'array' THEN i.item -> 'resp' ELSE '[]'::jsonb END) AS r(nombre)
     WHERE coalesce(i.item ->> 'hecho', 'false') <> 'true'
  ), antes AS (
    SELECT i.item ->> 'id' AS id, public._seguimiento_norm(r.nombre) AS persona
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_antes -> 'checklist') = 'array' THEN p_antes -> 'checklist' ELSE '[]'::jsonb END) AS i(item),
           LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(i.item -> 'resp') = 'array' THEN i.item -> 'resp' ELSE '[]'::jsonb END) AS r(nombre)
  ), nuevas AS (
    SELECT a.persona, a.texto, a.orden, row_number() OVER (PARTITION BY a.persona ORDER BY a.orden) AS k
      FROM (SELECT DISTINCT * FROM ahora) a
     WHERE a.persona = ANY (public._seguimiento_personas(p_nuevo))
       AND NOT EXISTS (SELECT 1 FROM antes x WHERE x.id = a.id AND x.persona = a.persona)
  )
  SELECT q.persona,
         string_agg('«' || left(q.texto, 90) || '»', ', ' ORDER BY q.orden) FILTER (WHERE q.k <= 4)
           || CASE WHEN count(*) > 4 THEN ' y ' || (count(*) - 4) || ' más' ELSE '' END,
         count(*)::int
    FROM nuevas q
   GROUP BY q.persona;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_subtareas_nuevas(jsonb, jsonb) FROM public, anon, authenticated;

-- 3. Los avisos (los de db/seguimiento_incompleta.sql, más «te toca») -------------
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
  v_destino record;
  v_tipo    text;
  v_titulo  text;
  v_cuerpo  text;
  v_entrego text;
  v_entrego_nombre text;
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
  IF TG_OP = 'UPDATE' AND OLD.estatus = 'por_validar' AND NEW.estatus NOT IN ('por_validar', 'incompleta') THEN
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

  IF v_push > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_notificar() FROM public;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Para revisar que quedó (debe salir un renglón):
-- SELECT proname FROM pg_proc WHERE proname = '_seguimiento_subtareas_nuevas';
