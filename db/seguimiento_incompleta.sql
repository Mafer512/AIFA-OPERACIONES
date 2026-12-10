-- ============================================================================
-- SEGUIMIENTO · Estatus «Incompleta», con comentario y aviso automático
--
-- Quien valida (el Director o quien tenga la casilla «Puede validar») marca una
-- tarea como incompleta y, si quiere, escribe qué falta. La base:
--   · guarda el comentario, quién la marcó y cuándo;
--   · le avisa sola a quien la tiene asignada y a quien la había entregado: en
--     la campanita y en el teléfono, con el comentario incluido;
--   · si quien valida manda otro comentario, vuelve a avisar.
-- Quien no valida no puede poner ese estatus ni cambiar el comentario. Al
-- corregirla (En proceso) o volver a entregarla, el comentario deja de
-- mostrarse arriba y queda en los comentarios de la tarea.
--
-- Requiere db/seguimiento_validadores.sql, db/seguimiento_notificaciones.sql y
-- db/avisos_reintentos.sql. Es idempotente. Si algún día se vuelve a correr uno
-- de los dos primeros, hay que correr otra vez éste (reemplaza sus funciones).
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. El estatus y su comentario ---------------------------------------------------
ALTER TABLE public.seguimiento_tareas ADD COLUMN IF NOT EXISTS incompleta_nota text;
ALTER TABLE public.seguimiento_tareas ADD COLUMN IF NOT EXISTS incompleta_por  text;
ALTER TABLE public.seguimiento_tareas ADD COLUMN IF NOT EXISTS incompleta_en   timestamptz;
COMMENT ON COLUMN public.seguimiento_tareas.incompleta_nota IS 'Qué falta, según quien valida (estatus «incompleta»).';

ALTER TABLE public.seguimiento_tareas DROP CONSTRAINT IF EXISTS seguimiento_tareas_incompleta_nota_chk;
ALTER TABLE public.seguimiento_tareas ADD CONSTRAINT seguimiento_tareas_incompleta_nota_chk
  CHECK (incompleta_nota IS NULL OR length(incompleta_nota) <= 2000);
ALTER TABLE public.seguimiento_tareas DROP CONSTRAINT IF EXISTS seguimiento_tareas_estatus_chk;
ALTER TABLE public.seguimiento_tareas ADD CONSTRAINT seguimiento_tareas_estatus_chk
  CHECK (estatus IN ('pendiente', 'en_proceso', 'en_revision', 'detenida', 'por_validar', 'incompleta', 'completada', 'cancelada'));

-- 2. El tipo de aviso -------------------------------------------------------------
ALTER TABLE public.seguimiento_notificaciones DROP CONSTRAINT IF EXISTS seguimiento_notificaciones_tipo_chk;
ALTER TABLE public.seguimiento_notificaciones ADD CONSTRAINT seguimiento_notificaciones_tipo_chk
  CHECK (tipo IN ('asignada', 'entrega', 'validada', 'regresada', 'incompleta'));
ALTER TABLE public.agenda_alertas_envios DROP CONSTRAINT IF EXISTS agenda_alertas_envios_tipo_chk;
ALTER TABLE public.agenda_alertas_envios ADD CONSTRAINT agenda_alertas_envios_tipo_chk
  CHECK (tipo IN ('dia_antes', 'mismo_dia', 'hora_antes', 'manual', 'prueba',
                  'seg_entrega', 'seg_asignada', 'seg_validada', 'seg_regresada', 'seg_incompleta'));

-- 3. La regla (la de db/seguimiento_validadores.sql, más «incompleta») ------------
CREATE OR REPLACE FUNCTION public._seguimiento_validacion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_jwt    jsonb := auth.jwt();
  -- Sin sesión (SQL Editor) o con la llave de servicio: se trata como quien valida.
  v_valida boolean := v_jwt IS NULL
                      OR coalesce(v_jwt ->> 'role', '') = 'service_role'
                      OR coalesce(public.seguimiento_puede_validar(), false);
  v_quien  text := lower(coalesce(v_jwt ->> 'email', ''));
  v_antes  text := CASE WHEN TG_OP = 'UPDATE' THEN OLD.estatus END;
BEGIN
  -- Sólo quien valida da por terminada una tarea: si alguien más la marca como
  -- completada, queda entregada y «por validar».
  IF NEW.estatus = 'completada' AND v_antes IS DISTINCT FROM 'completada' AND NOT v_valida THEN
    NEW.estatus := 'por_validar';
  END IF;

  -- Una tarea ya validada sólo la reabre quien valida.
  IF v_antes = 'completada' AND NEW.estatus <> 'completada' AND NOT v_valida THEN
    RAISE EXCEPTION 'Esta tarea ya fue validada: sólo el Director o quien valida puede reabrirla.'
      USING ERRCODE = '42501';
  END IF;

  -- «Incompleta» sólo la pone quien valida, y el comentario es suyo.
  IF NEW.estatus = 'incompleta' THEN
    IF NOT v_valida THEN
      IF v_antes IS DISTINCT FROM 'incompleta' THEN
        RAISE EXCEPTION 'Sólo el Director o quien valida puede marcar una tarea como incompleta.'
          USING ERRCODE = '42501';
      END IF;
      NEW.incompleta_nota := OLD.incompleta_nota;
      NEW.incompleta_por  := OLD.incompleta_por;
      NEW.incompleta_en   := OLD.incompleta_en;
    ELSE
      NEW.incompleta_nota := nullif(btrim(NEW.incompleta_nota), '');
      IF v_antes IS DISTINCT FROM 'incompleta' OR NEW.incompleta_nota IS DISTINCT FROM OLD.incompleta_nota THEN
        NEW.incompleta_en  := clock_timestamp();
        NEW.incompleta_por := coalesce(nullif(btrim(NEW.incompleta_por), ''), nullif(v_quien, ''));
      ELSE
        NEW.incompleta_en  := OLD.incompleta_en;
        NEW.incompleta_por := OLD.incompleta_por;
      END IF;
    END IF;
  ELSE
    -- Al corregirla, entregarla o cerrarla ya no aplica (queda en los comentarios).
    NEW.incompleta_nota := NULL;
    NEW.incompleta_por  := NULL;
    NEW.incompleta_en   := NULL;
  END IF;

  -- Entrega: cuándo y quién (si ya traía fecha de entrega, se conserva).
  IF NEW.estatus = 'por_validar' AND v_antes IS DISTINCT FROM 'por_validar' THEN
    NEW.entregada_en  := coalesce(NEW.entregada_en, now());
    NEW.entregada_por := coalesce(nullif(btrim(NEW.entregada_por), ''), nullif(v_quien, ''));
    NEW.validada_en   := NULL;
    NEW.validada_por  := NULL;
  END IF;

  -- Validación: cuándo y quién.
  IF NEW.estatus = 'completada' AND v_antes IS DISTINCT FROM 'completada' THEN
    NEW.validada_en  := now();
    NEW.validada_por := coalesce(nullif(btrim(NEW.validada_por), ''), nullif(v_quien, ''));
  END IF;

  -- De regreso a trabajo (o cancelada): ya no hay entrega ni validación.
  IF NEW.estatus NOT IN ('por_validar', 'completada') THEN
    NEW.entregada_en  := NULL;
    NEW.entregada_por := NULL;
    NEW.validada_en   := NULL;
    NEW.validada_por  := NULL;
  END IF;

  RETURN NEW;
END;
$$;

-- 4. El aviso (el de db/seguimiento_notificaciones.sql, más «incompleta») ---------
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

  IF v_push > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_notificar() FROM public;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Para revisar que quedó (debe salir un renglón):
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'seguimiento_tareas' AND column_name = 'incompleta_nota';
