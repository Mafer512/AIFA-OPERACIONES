-- ============================================================================
-- SEGUIMIENTO · Avisos que faltaban, prórrogas, tareas detenidas, traspaso y plantillas
--
--  1. «Avisar antes» ahora sí avisa: los días elegidos antes de la fecha límite y
--     otra vez un día antes (los viernes, lo que vence hasta el lunes).
--  2. Un comentario le llega a los responsables, a quien creó la tarea, a quien ya
--     comentó y a quien se menciona con @ (columna «menciones»: sus cuentas).
--  3. Prórroga: quien no puede mover la fecha la pide con motivo; la decide quien
--     valida o quien creó la tarea. Queda cuál era la fecha original y cuántas
--     veces se ha recorrido. Si alguien cambia la fecha, los responsables se enteran.
--  4. «Detenida» guarda qué la frena y le avisa a quien puede destrabarla.
--  5. Traspaso: pasar varias tareas a otra persona de una vez, con un solo aviso.
--  6. Plantillas de tareas.
--
-- No cambia ninguna función que ya existía: todo es nuevo y aparte.
-- Los avisos llegan a la campanita y al teléfono por el mismo camino de siempre;
-- para que el teléfono los rotule bien hay que publicar la función agenda-alertas.
--
-- Requiere db/seguimiento_resumen_diario.sql. Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- ── 1. Columnas y tipos de aviso ────────────────────────────────────────────────
ALTER TABLE public.seguimiento_tareas
  ADD COLUMN IF NOT EXISTS detenida_motivo text,
  ADD COLUMN IF NOT EXISTS detenida_por    text,
  ADD COLUMN IF NOT EXISTS detenida_en     timestamptz,
  ADD COLUMN IF NOT EXISTS limite_original date,
  ADD COLUMN IF NOT EXISTS limite_movida   integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS prorroga        jsonb;
ALTER TABLE public.seguimiento_comentarios ADD COLUMN IF NOT EXISTS menciones text[];

ALTER TABLE public.seguimiento_tareas DROP CONSTRAINT IF EXISTS seguimiento_tareas_plazo_chk;
ALTER TABLE public.seguimiento_tareas ADD CONSTRAINT seguimiento_tareas_plazo_chk
  CHECK (length(coalesce(detenida_motivo, '')) <= 500 AND (prorroga IS NULL OR (jsonb_typeof(prorroga) = 'object' AND length(prorroga::text) <= 4000)));
ALTER TABLE public.seguimiento_comentarios DROP CONSTRAINT IF EXISTS seguimiento_comentarios_menciones_chk;
ALTER TABLE public.seguimiento_comentarios ADD CONSTRAINT seguimiento_comentarios_menciones_chk
  CHECK (menciones IS NULL OR cardinality(menciones) <= 10);

DO $$
DECLARE v record; v_def text;
BEGIN
  FOR v IN SELECT x.tabla, x.regla, x.tipo FROM (
      SELECT 'public.seguimiento_notificaciones' AS tabla, 'seguimiento_notificaciones_tipo_chk' AS regla, t AS tipo
        FROM unnest(ARRAY['comentario', 'mencion', 'fecha', 'detenida', 'prorroga', 'prorroga_r', 'por_vencer', 'traspaso']) t
      UNION ALL
      SELECT 'public.agenda_alertas_envios', 'agenda_alertas_envios_tipo_chk', 'seg_' || t
        FROM unnest(ARRAY['comentario', 'mencion', 'fecha', 'detenida', 'prorroga', 'prorroga_r', 'por_vencer', 'traspaso']) t) x
  LOOP
    SELECT pg_get_constraintdef(c.oid) INTO v_def FROM pg_constraint c WHERE c.conname = v.regla AND c.conrelid = v.tabla::regclass;
    CONTINUE WHEN v_def IS NULL OR position(quote_literal(v.tipo) || '::' IN v_def) > 0;
    IF position('ARRAY[' IN v_def) = 0 THEN RAISE EXCEPTION 'La regla % no tiene la forma esperada: %', v.regla, v_def; END IF;
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', v.tabla, v.regla);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', v.tabla, v.regla, replace(v_def, 'ARRAY[', 'ARRAY[' || quote_literal(v.tipo) || '::text, '));
  END LOOP;
END $$;

-- ── 2. Piezas comunes ───────────────────────────────────────────────────────────
-- «lunes 5 de enero»
CREATE OR REPLACE FUNCTION public._seguimiento_dia(p date, p_semana boolean DEFAULT false)
RETURNS text LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE WHEN p_semana THEN (ARRAY['domingo','lunes','martes','miércoles','jueves','viernes','sábado'])[extract(dow FROM p)::int + 1] || ' ' ELSE '' END
         || extract(day FROM p)::int || ' de '
         || (ARRAY['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'])[extract(month FROM p)::int];
$$;

-- ¿Esa cuenta está activa en Seguimiento y alcanza a ver esa área?
CREATE OR REPLACE FUNCTION public._seguimiento_alcanza(p_email text, p_subdireccion text, p_gerencia text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.seguimiento_acceso a
     WHERE a.email = lower(btrim(coalesce(p_email, ''))) AND public.seguimiento_estado_cuenta(a.email) <> 'baja'
       AND (a.rol = 'admin' OR a.subdireccion IS NULL
            OR (a.subdireccion = p_subdireccion AND (a.gerencia IS NULL OR nullif(btrim(coalesce(p_gerencia, '')), '') IS NULL
                                                     OR lower(btrim(a.gerencia)) = lower(btrim(p_gerencia))))));
$$;

-- Los responsables (con cuenta) de una tarea, y quien la creó.
CREATE OR REPLACE FUNCTION public._seguimiento_involucrados(t public.seguimiento_tareas, p_creador boolean DEFAULT true)
RETURNS TABLE (user_id uuid, email text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
  SELECT DISTINCT x.user_id, x.email FROM (
    SELECT c.user_id, c.email FROM unnest(public._seguimiento_personas(to_jsonb(t))) n, LATERAL public._seguimiento_cuenta_de(to_jsonb(t), n) c
    UNION
    SELECT u.id, lower(u.email)::text FROM auth.users u WHERE p_creador AND lower(u.email) = lower(t.creado_por_email)
  ) x
  WHERE public._seguimiento_alcanza(x.email, t.subdireccion, t.gerencia);
$$;

-- Quién decide la fecha: quien valida esa área y quien creó la tarea (si todavía edita).
CREATE OR REPLACE FUNCTION public._seguimiento_deciden_fecha(t public.seguimiento_tareas)
RETURNS TABLE (user_id uuid, email text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
  SELECT v.user_id, v.email FROM public.seguimiento_validadores_de(t.subdireccion, t.gerencia) v
  UNION
  SELECT u.id, a.email FROM auth.users u JOIN public.seguimiento_acceso a ON a.email = lower(u.email)
   WHERE a.email = lower(t.creado_por_email) AND a.rol IN ('admin', 'editor') AND public._seguimiento_alcanza(a.email, t.subdireccion, t.gerencia);
$$;

-- El nombre de una cuenta, para los avisos.
CREATE OR REPLACE FUNCTION public._seguimiento_nombre_de(p_email text, p_si_no text DEFAULT NULL)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce((SELECT nullif(btrim(a.nombre), '') FROM public.seguimiento_acceso a WHERE a.email = lower(btrim(coalesce(p_email, ''))) LIMIT 1),
                  nullif(btrim(p_si_no), ''), 'Alguien');
$$;

CREATE OR REPLACE FUNCTION public._seguimiento_folio_de(t public.seguimiento_tareas)
RETURNS text LANGUAGE sql IMMUTABLE
AS $$
  SELECT coalesce(public.seguimiento_folio_texto(t.subdireccion, t.folio_area), 'SEG-' || lpad(t.folio::text, 4, '0'));
$$;

-- Un aviso: en la campanita y, si tiene teléfono, en la fila de envíos.
CREATE OR REPLACE FUNCTION public._seguimiento_poner_aviso(t public.seguimiento_tareas, p_user uuid, p_tipo text, p_titulo text, p_cuerpo text, p_de text,
                                                          p_datos jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_aparatos int;
BEGIN
  INSERT INTO public.seguimiento_notificaciones (user_id, tipo, tarea_id, folio, titulo, cuerpo, de_nombre, datos)
  VALUES (p_user, p_tipo, t.id, public._seguimiento_folio_de(t), p_titulo, p_cuerpo, p_de,
          jsonb_build_object('subdireccion', t.subdireccion, 'fecha_limite', t.fecha_limite) || coalesce(p_datos, '{}'::jsonb));
  SELECT count(*)::int INTO v_aparatos FROM public.push_subscriptions s WHERE s.user_id = p_user;
  IF v_aparatos > 0 THEN
    INSERT INTO public.agenda_alertas_envios (user_id, tarea_id, tipo, clave, datos, estado, dispositivos)
    VALUES (p_user, t.id, 'seg_' || p_tipo, 'seg_' || p_tipo || ':' || t.id || ':' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS'),
            jsonb_build_object('folio', public._seguimiento_folio_de(t), 'titulo', t.titulo, 'subdireccion', t.subdireccion, 'de', p_de,
                               'fecha_limite', t.fecha_limite, 'aviso_titulo', p_titulo, 'aviso_cuerpo', p_cuerpo),
            'pendiente', v_aparatos)
    ON CONFLICT (user_id, clave) DO NOTHING;
  END IF;
END;
$$;

-- ── 3. Lo que cuida la base en cada cambio ──────────────────────────────────────
--  · La prórroga sólo se escribe con las funciones de abajo.
--  · La fecha original y las veces que se recorrió las lleva la base (no cuentan los
--    ajustes de la primera hora, al capturarla).
--  · El motivo de «Detenida» vive sólo mientras está detenida.
CREATE OR REPLACE FUNCTION public._seguimiento_plazo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_jwt     jsonb   := auth.jwt();
  v_quien   text    := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_sistema boolean := v_jwt IS NULL OR coalesce(v_jwt ->> 'role', '') = 'service_role';
  v_rpc     boolean := coalesce(current_setting('seguimiento.prorroga', true), '') = 'ok';
  v_nombre  text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_sistema THEN NEW.prorroga := NULL; NEW.limite_original := NULL; NEW.limite_movida := 0; END IF;
  ELSE
    IF NOT v_rpc AND NOT v_sistema THEN NEW.prorroga := OLD.prorroga; END IF;
    NEW.limite_original := OLD.limite_original;
    NEW.limite_movida   := OLD.limite_movida;
    IF NEW.fecha_limite IS DISTINCT FROM OLD.fecha_limite THEN
      IF NEW.fecha_limite > OLD.fecha_limite AND coalesce(to_jsonb(NEW) ->> 'clase', 'agenda') <> 'diaria'
         AND (OLD.limite_original IS NOT NULL OR OLD.creado_en < now() - interval '1 hour') THEN
        NEW.limite_original := coalesce(OLD.limite_original, OLD.fecha_limite);
        NEW.limite_movida   := OLD.limite_movida + 1;
      ELSIF NEW.fecha_limite <= OLD.limite_original THEN   -- volvió a la original (o antes)
        NEW.limite_original := NULL;
        NEW.limite_movida   := 0;
      END IF;
      -- La cambiaron directo con una prórroga pendiente: queda resuelta.
      IF NOT v_rpc AND OLD.prorroga ->> 'estado' = 'pendiente' THEN
        NEW.prorroga := OLD.prorroga || jsonb_build_object('estado', 'resuelta', 'respondio_en', now(),
                                                            'respondio', public._seguimiento_nombre_de(v_quien, NEW.actualizado_por));
      END IF;
    END IF;
    IF NEW.prorroga ->> 'estado' = 'pendiente' AND NEW.estatus IN ('por_validar', 'completada', 'cancelada') THEN
      NEW.prorroga := NEW.prorroga || jsonb_build_object('estado', 'retirada', 'respondio_en', now());
    END IF;
  END IF;

  IF NEW.estatus = 'detenida' THEN
    NEW.detenida_motivo := left(nullif(btrim(NEW.detenida_motivo), ''), 500);
    IF TG_OP = 'INSERT' OR OLD.estatus IS DISTINCT FROM 'detenida' OR NEW.detenida_motivo IS DISTINCT FROM OLD.detenida_motivo THEN
      v_nombre := public._seguimiento_nombre_de(v_quien, coalesce(NEW.actualizado_por, NEW.creado_por));
      NEW.detenida_por := v_nombre;
      NEW.detenida_en  := clock_timestamp();
    ELSE
      NEW.detenida_por := OLD.detenida_por;
      NEW.detenida_en  := OLD.detenida_en;
    END IF;
  ELSE
    NEW.detenida_motivo := NULL; NEW.detenida_por := NULL; NEW.detenida_en := NULL;
  END IF;
  RETURN NEW;
END;
$$;
-- (La «x» la deja después de trg_seguimiento_validacion, que es quien decide el estatus.)
DROP TRIGGER IF EXISTS trg_seguimiento_xplazo ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_xplazo BEFORE INSERT OR UPDATE ON public.seguimiento_tareas
  FOR EACH ROW EXECUTE FUNCTION public._seguimiento_plazo();

-- ── 4. Avisos al cambiar la fecha o detener la tarea ─────────────────────────────
CREATE OR REPLACE FUNCTION public._seguimiento_avisar_plazo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_quien text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_rpc   boolean := coalesce(current_setting('seguimiento.prorroga', true), '') = 'ok';
  v_folio text := public._seguimiento_folio_de(NEW);
  v_de    text;
  v_d     record;
  v_n     int := 0;
BEGIN
  IF coalesce(to_jsonb(NEW) ->> 'clase', 'agenda') = 'diaria' OR NEW.estatus IN ('por_validar', 'completada', 'cancelada') THEN RETURN NULL; END IF;

  -- La fecha límite cambió: a los responsables que ya lo eran (y a quien había pedido más tiempo).
  IF NEW.fecha_limite IS DISTINCT FROM OLD.fecha_limite AND NOT v_rpc THEN
    v_de := public._seguimiento_nombre_de(v_quien, NEW.actualizado_por);
    FOR v_d IN
      SELECT i.user_id, i.email FROM public._seguimiento_involucrados(OLD, false) i
        JOIN public._seguimiento_involucrados(NEW, false) j ON j.user_id = i.user_id WHERE i.email <> v_quien
      UNION
      SELECT u.id, lower(u.email)::text FROM auth.users u
       WHERE OLD.prorroga ->> 'estado' = 'pendiente' AND lower(u.email) = OLD.prorroga ->> 'de_email' AND lower(u.email) <> v_quien
    LOOP
      -- Varios ajustes seguidos (10 minutos) quedan en un solo aviso.
      DELETE FROM public.seguimiento_notificaciones x
       WHERE x.user_id = v_d.user_id AND x.tarea_id = NEW.id AND x.tipo = 'fecha' AND x.leida_en IS NULL AND x.creado_en > now() - interval '10 minutes';
      DELETE FROM public.agenda_alertas_envios e
       WHERE e.user_id = v_d.user_id AND e.tarea_id = NEW.id AND e.tipo = 'seg_fecha' AND e.estado = 'pendiente';
      PERFORM public._seguimiento_poner_aviso(NEW, v_d.user_id, 'fecha', '📅 ' || v_folio || ' · cambió la fecha límite',
        v_de || CASE WHEN NEW.fecha_limite IS NULL THEN ' le quitó la fecha límite a «' ELSE ' cambió la fecha límite de «' END || NEW.titulo || '».'
          || CASE WHEN OLD.fecha_limite IS NOT NULL THEN E'\nAntes: ' || public._seguimiento_dia(OLD.fecha_limite) || '.' ELSE '' END
          || CASE WHEN NEW.fecha_limite IS NOT NULL THEN E'\nAhora: ' || public._seguimiento_dia(NEW.fecha_limite, true) || '.' ELSE '' END, v_de);
      v_n := v_n + 1;
    END LOOP;
  END IF;

  -- Detenida: a quien valida (la puede destrabar), a quien la creó y a los responsables.
  IF NEW.estatus = 'detenida' AND (OLD.estatus IS DISTINCT FROM 'detenida' OR (OLD.detenida_motivo IS NULL AND NEW.detenida_motivo IS NOT NULL)) THEN
    v_de := public._seguimiento_nombre_de(v_quien, NEW.detenida_por);
    FOR v_d IN
      SELECT x.user_id FROM (SELECT d.user_id, d.email FROM public._seguimiento_deciden_fecha(NEW) d
                             UNION SELECT i.user_id, i.email FROM public._seguimiento_involucrados(NEW) i) x WHERE x.email <> v_quien
    LOOP
      PERFORM public._seguimiento_poner_aviso(NEW, v_d.user_id, 'detenida', '⏸️ ' || v_folio || ' · detenida',
        v_de || ' puso como detenida «' || NEW.titulo || '».'
          || CASE WHEN NEW.detenida_motivo IS NOT NULL THEN E'\n🚧 «' || NEW.detenida_motivo || '»' ELSE '' END
          || CASE WHEN NEW.fecha_limite IS NOT NULL THEN E'\n📅 Vence el ' || public._seguimiento_dia(NEW.fecha_limite) || '.' ELSE '' END, v_de);
      v_n := v_n + 1;
    END LOOP;
  END IF;

  IF v_n > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_seguimiento_avisar_plazo ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_avisar_plazo AFTER UPDATE ON public.seguimiento_tareas
  FOR EACH ROW WHEN (NULLIF(current_setting('request.jwt.claims', true), '') IS NOT NULL
                     AND (OLD.fecha_limite IS DISTINCT FROM NEW.fecha_limite OR OLD.estatus IS DISTINCT FROM NEW.estatus
                          OR OLD.detenida_motivo IS DISTINCT FROM NEW.detenida_motivo))
  EXECUTE FUNCTION public._seguimiento_avisar_plazo();

-- ── 5. Avisos de comentarios y menciones ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION public._seguimiento_avisar_comentario()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  t        public.seguimiento_tareas%ROWTYPE;
  v_quien  text := lower(coalesce(NEW.autor_email, ''));
  v_folio  text;
  v_auto   boolean := NEW.texto ~ '^(↩ Regresada para corrección: |⚠️ Incompleta: |📦 Entrega: )';   -- esos ya traen su propio aviso
  v_cuantos int;
  v_d      record;
  v_n      int := 0;
BEGIN
  SELECT * INTO t FROM public.seguimiento_tareas x WHERE x.id = NEW.tarea_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_folio := public._seguimiento_folio_de(t);
  FOR v_d IN
    SELECT x.user_id, x.email, bool_or(x.mencion) AS mencion FROM (
      SELECT u.id AS user_id, lower(u.email)::text AS email, true AS mencion
        FROM auth.users u WHERE lower(u.email) IN (SELECT lower(btrim(m)) FROM unnest(coalesce(NEW.menciones, '{}')) m)
      UNION ALL
      SELECT i.user_id, i.email, false FROM public._seguimiento_involucrados(t) i
      UNION ALL
      SELECT DISTINCT u.id, lower(u.email)::text, false FROM public.seguimiento_comentarios c JOIN auth.users u ON lower(u.email) = c.autor_email WHERE c.tarea_id = t.id
    ) x
    WHERE x.email <> v_quien AND public._seguimiento_alcanza(x.email, t.subdireccion, t.gerencia)
    GROUP BY x.user_id, x.email
  LOOP
    CONTINUE WHEN v_auto AND NOT v_d.mencion;
    v_cuantos := 1;
    IF NOT v_d.mencion THEN
      -- Varios seguidos de la misma persona (10 minutos), en un solo aviso.
      SELECT coalesce(max((x.datos ->> 'cuantos')::int), 0) + 1 INTO v_cuantos FROM public.seguimiento_notificaciones x
       WHERE x.user_id = v_d.user_id AND x.tarea_id = t.id AND x.tipo = 'comentario' AND x.de_nombre = NEW.autor
         AND x.leida_en IS NULL AND x.creado_en > now() - interval '10 minutes';
      IF v_cuantos > 1 THEN
        DELETE FROM public.seguimiento_notificaciones x
         WHERE x.user_id = v_d.user_id AND x.tarea_id = t.id AND x.tipo = 'comentario' AND x.de_nombre = NEW.autor
           AND x.leida_en IS NULL AND x.creado_en > now() - interval '10 minutes';
        DELETE FROM public.agenda_alertas_envios e
         WHERE e.user_id = v_d.user_id AND e.tarea_id = t.id AND e.tipo = 'seg_comentario' AND e.estado = 'pendiente';
      END IF;
    END IF;
    PERFORM public._seguimiento_poner_aviso(t, v_d.user_id, CASE WHEN v_d.mencion THEN 'mencion' ELSE 'comentario' END,
      CASE WHEN v_d.mencion THEN '👋 ' || v_folio || ' · ' || NEW.autor || ' te mencionó'
           WHEN v_cuantos > 1 THEN '💬 ' || v_folio || ' · ' || v_cuantos || ' comentarios de ' || NEW.autor
           ELSE '💬 ' || v_folio || ' · ' || NEW.autor || ' comentó' END,
      'En «' || t.titulo || E'»:\n' || CASE WHEN length(NEW.texto) > 300 THEN left(NEW.texto, 299) || '…' ELSE NEW.texto END, NEW.autor,
      jsonb_build_object('cuantos', v_cuantos, 'comentario', NEW.id));
    v_n := v_n + 1;
  END LOOP;
  IF v_n > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_seguimiento_avisar_comentario ON public.seguimiento_comentarios;
CREATE TRIGGER trg_seguimiento_avisar_comentario AFTER INSERT ON public.seguimiento_comentarios
  FOR EACH ROW WHEN (NULLIF(current_setting('request.jwt.claims', true), '') IS NOT NULL) EXECUTE FUNCTION public._seguimiento_avisar_comentario();

-- ── 6. Prórroga: pedirla, retirarla y decidirla ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.seguimiento_prorroga_pedir(p_id uuid, p_fecha date, p_motivo text)
RETURNS public.seguimiento_tareas LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  t        public.seguimiento_tareas%ROWTYPE;
  v_quien  text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_de     text;
  v_motivo text := left(btrim(coalesce(p_motivo, '')), 500);
  v_hoy    date := (now() AT TIME ZONE 'America/Mexico_City')::date;
  v_d      record;
  v_n      int := 0;
BEGIN
  SELECT * INTO t FROM public.seguimiento_tareas x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.seguimiento_puede_editar() OR NOT public.seguimiento_en_alcance(t.subdireccion, t.gerencia) THEN
    RAISE EXCEPTION 'Esa tarea no está o no es de tu área.' USING ERRCODE = '42501';
  END IF;
  IF t.estatus IN ('por_validar', 'completada', 'cancelada') THEN RAISE EXCEPTION 'La tarea ya no está en trabajo: no necesita más tiempo.' USING ERRCODE = '22023'; END IF;
  IF t.fecha_limite IS NULL THEN RAISE EXCEPTION 'La tarea no tiene fecha límite.' USING ERRCODE = '22023'; END IF;
  IF p_fecha IS NULL OR p_fecha <= t.fecha_limite OR p_fecha < v_hoy OR p_fecha > v_hoy + 1825 THEN
    RAISE EXCEPTION 'La nueva fecha debe ser después de la actual.' USING ERRCODE = '22023';
  END IF;
  IF length(v_motivo) < 5 THEN RAISE EXCEPTION 'Escribe el motivo de la prórroga.' USING ERRCODE = '22023'; END IF;
  IF t.prorroga ->> 'estado' = 'pendiente' AND t.prorroga ->> 'de_email' <> v_quien THEN
    RAISE EXCEPTION 'Ya hay una solicitud pendiente de %.', coalesce(t.prorroga ->> 'de', 'otra persona') USING ERRCODE = '22023';
  END IF;
  v_de := public._seguimiento_nombre_de(v_quien, split_part(v_quien, '@', 1));
  PERFORM set_config('seguimiento.prorroga', 'ok', true);
  UPDATE public.seguimiento_tareas x
     SET prorroga = jsonb_build_object('estado', 'pendiente', 'antes', t.fecha_limite, 'fecha', p_fecha, 'motivo', v_motivo, 'de', v_de, 'de_email', v_quien, 'en', now()),
         actualizado_por = v_de
   WHERE x.id = p_id RETURNING * INTO t;
  PERFORM set_config('seguimiento.prorroga', '', true);
  UPDATE public.seguimiento_notificaciones n SET leida_en = now() WHERE n.tarea_id = p_id AND n.tipo = 'prorroga' AND n.leida_en IS NULL;
  INSERT INTO public.seguimiento_actividad (tarea_id, autor, accion, detalle) VALUES (p_id, v_de, 'prorroga_pidio', jsonb_build_object('fecha', p_fecha, 'motivo', v_motivo));
  FOR v_d IN SELECT d.user_id FROM public._seguimiento_deciden_fecha(t) d WHERE d.email <> v_quien LOOP
    PERFORM public._seguimiento_poner_aviso(t, v_d.user_id, 'prorroga', '⏳ ' || public._seguimiento_folio_de(t) || ' · ' || v_de || ' pide más tiempo',
      '«' || t.titulo || '» vence el ' || public._seguimiento_dia(t.fecha_limite) || E'.\nPide hasta el ' || public._seguimiento_dia(p_fecha, true) || E'.\n💬 «' || v_motivo || '»', v_de);
    v_n := v_n + 1;
  END LOOP;
  IF v_n > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN t;
END;
$$;

CREATE OR REPLACE FUNCTION public.seguimiento_prorroga_retirar(p_id uuid)
RETURNS public.seguimiento_tareas LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE t public.seguimiento_tareas%ROWTYPE; v_quien text := lower(coalesce(auth.jwt() ->> 'email', '')); v_de text;
BEGIN
  SELECT * INTO t FROM public.seguimiento_tareas x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.seguimiento_puede_ver() OR t.prorroga ->> 'estado' IS DISTINCT FROM 'pendiente' OR t.prorroga ->> 'de_email' IS DISTINCT FROM v_quien THEN
    RAISE EXCEPTION 'No hay una solicitud tuya pendiente.' USING ERRCODE = '42501';
  END IF;
  v_de := public._seguimiento_nombre_de(v_quien, t.prorroga ->> 'de');
  PERFORM set_config('seguimiento.prorroga', 'ok', true);
  UPDATE public.seguimiento_tareas x SET prorroga = x.prorroga || jsonb_build_object('estado', 'retirada', 'respondio_en', now()), actualizado_por = v_de
   WHERE x.id = p_id RETURNING * INTO t;
  PERFORM set_config('seguimiento.prorroga', '', true);
  UPDATE public.seguimiento_notificaciones n SET leida_en = now() WHERE n.tarea_id = p_id AND n.tipo = 'prorroga' AND n.leida_en IS NULL;
  DELETE FROM public.agenda_alertas_envios e WHERE e.tarea_id = p_id AND e.tipo = 'seg_prorroga' AND e.estado = 'pendiente';
  INSERT INTO public.seguimiento_actividad (tarea_id, autor, accion, detalle) VALUES (p_id, v_de, 'prorroga_retiro', '{}'::jsonb);
  RETURN t;
END;
$$;

-- p_fecha: otra fecha distinta de la que pidió (opcional).
CREATE OR REPLACE FUNCTION public.seguimiento_prorroga_responder(p_id uuid, p_aprobar boolean, p_nota text DEFAULT NULL, p_fecha date DEFAULT NULL)
RETURNS public.seguimiento_tareas LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  t        public.seguimiento_tareas%ROWTYPE;
  v_quien  text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_de     text;
  v_nota   text := left(nullif(btrim(coalesce(p_nota, '')), ''), 500);
  v_pidio  text;
  v_antes  date;
  v_fecha  date;
  v_d      record;
  v_n      int := 0;
BEGIN
  SELECT * INTO t FROM public.seguimiento_tareas x WHERE x.id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public._seguimiento_deciden_fecha(t) d WHERE d.email = v_quien) THEN
    RAISE EXCEPTION 'La prórroga la decide quien valida o quien creó la tarea.' USING ERRCODE = '42501';
  END IF;
  IF t.prorroga ->> 'estado' IS DISTINCT FROM 'pendiente' THEN RAISE EXCEPTION 'Esa solicitud ya no está pendiente.' USING ERRCODE = '22023'; END IF;
  v_pidio := t.prorroga ->> 'de_email';
  v_antes := t.fecha_limite;
  v_fecha := coalesce(p_fecha, (t.prorroga ->> 'fecha')::date);
  IF p_aprobar AND v_fecha <= t.fecha_limite THEN RAISE EXCEPTION 'La nueva fecha debe ser después de la actual.' USING ERRCODE = '22023'; END IF;
  v_de := public._seguimiento_nombre_de(v_quien, split_part(v_quien, '@', 1));
  PERFORM set_config('seguimiento.prorroga', 'ok', true);
  UPDATE public.seguimiento_tareas x
     SET prorroga = x.prorroga || jsonb_strip_nulls(jsonb_build_object('estado', CASE WHEN p_aprobar THEN 'aprobada' ELSE 'rechazada' END,
                      'respondio', v_de, 'respondio_en', now(), 'nota', v_nota, 'quedo', CASE WHEN p_aprobar THEN v_fecha END)),
         fecha_limite = CASE WHEN p_aprobar THEN v_fecha ELSE x.fecha_limite END,
         actualizado_por = v_de
   WHERE x.id = p_id RETURNING * INTO t;
  PERFORM set_config('seguimiento.prorroga', '', true);
  UPDATE public.seguimiento_notificaciones n SET leida_en = now() WHERE n.tarea_id = p_id AND n.tipo = 'prorroga' AND n.leida_en IS NULL;
  DELETE FROM public.agenda_alertas_envios e WHERE e.tarea_id = p_id AND e.tipo = 'seg_prorroga' AND e.estado = 'pendiente';
  INSERT INTO public.seguimiento_actividad (tarea_id, autor, accion, detalle)
  VALUES (p_id, v_de, CASE WHEN p_aprobar THEN 'prorroga_aprobo' ELSE 'prorroga_nego' END,
          jsonb_strip_nulls(jsonb_build_object('de', v_antes, 'fecha', CASE WHEN p_aprobar THEN v_fecha END, 'nota', v_nota, 'pidio', t.prorroga ->> 'de')));
  -- Aprobada: a quien la pidió y a los responsables. No aprobada: sólo a quien la pidió.
  FOR v_d IN
    SELECT u.id AS user_id, lower(u.email) = v_pidio AS suya FROM auth.users u
     WHERE lower(u.email) <> v_quien
       AND (lower(u.email) = v_pidio OR (p_aprobar AND u.id IN (SELECT i.user_id FROM public._seguimiento_involucrados(t, false) i)))
  LOOP
    PERFORM public._seguimiento_poner_aviso(t, v_d.user_id, CASE WHEN v_d.suya THEN 'prorroga_r' ELSE 'fecha' END,
      CASE WHEN p_aprobar THEN '✅ ' || public._seguimiento_folio_de(t) || ' · hay más tiempo' ELSE '📅 ' || public._seguimiento_folio_de(t) || ' · sigue la misma fecha' END,
      v_de || CASE WHEN p_aprobar THEN ' aprobó más tiempo para «' || t.titulo || E'».\nAhora vence el ' || public._seguimiento_dia(t.fecha_limite, true) || '.'
                   ELSE ' no aprobó más tiempo para «' || t.titulo || E'».\nSigue venciendo el ' || public._seguimiento_dia(t.fecha_limite, true) || '.' END
        || CASE WHEN v_nota IS NOT NULL THEN E'\n💬 «' || v_nota || '»' ELSE '' END, v_de);
    v_n := v_n + 1;
  END LOOP;
  IF v_n > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN t;
END;
$$;

-- ── 7. «Avisar antes»: los días elegidos antes y otra vez la víspera ─────────────
-- Corre de lunes a viernes a las 8:05. El viernes adelanta lo que vence hasta el
-- lunes; lo que tocaba en fin de semana sale el lunes. Lo de hoy y lo vencido ya va
-- en el resumen de las 8:00. Cada aviso sale una sola vez por fecha.
CREATE OR REPLACE FUNCTION public.seguimiento_por_vencer_preparar(p_hoy date DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_hoy    date := coalesce(p_hoy, (now() AT TIME ZONE 'America/Mexico_City')::date);
  v_hasta  date;
  v_t      public.seguimiento_tareas%ROWTYPE;
  v_d      record;
  v_clave  text;
  v_dias   int;
  v_cuando text;
  v_ck     text;
  v_n      int := 0;
BEGIN
  v_hasta := v_hoy + CASE extract(dow FROM v_hoy)::int WHEN 5 THEN 3 WHEN 6 THEN 2 ELSE 1 END;
  FOR v_t IN
    SELECT * FROM public.seguimiento_tareas t
     WHERE coalesce(t.clase, 'agenda') <> 'diaria' AND t.estatus IN ('pendiente', 'en_proceso', 'en_revision', 'detenida', 'incompleta')
       AND t.recurrencia NOT IN ('diaria', 'laborable') AND t.fecha_limite > v_hoy AND t.aviso_dias > 0
       AND (t.fecha_limite <= v_hasta
            OR (t.fecha_limite - t.aviso_dias BETWEEN v_hoy - 2 AND v_hoy
                AND (t.creado_en AT TIME ZONE 'America/Mexico_City')::date < t.fecha_limite - t.aviso_dias))
     ORDER BY t.fecha_limite
  LOOP
    v_dias  := v_t.fecha_limite - v_hoy;
    v_clave := v_t.id || ':' || v_t.fecha_limite || CASE WHEN v_t.fecha_limite <= v_hasta THEN ':vispera' ELSE ':antes' END;
    v_cuando := CASE WHEN v_dias = 1 THEN 'mañana' WHEN v_dias <= 3 THEN 'el ' || split_part(public._seguimiento_dia(v_t.fecha_limite, true), ' ', 1) ELSE 'en ' || v_dias || ' días' END;
    SELECT count(*) FILTER (WHERE x.hecho) || ' de ' || count(*) INTO v_ck FROM public._seguimiento_subtareas(to_jsonb(v_t)) x HAVING count(*) > 0;
    FOR v_d IN
      WITH r AS (SELECT i.user_id FROM public._seguimiento_involucrados(v_t, false) i)
      SELECT r.user_id FROM r
      UNION SELECT v.user_id FROM public.seguimiento_validadores_de(v_t.subdireccion, v_t.gerencia) v WHERE NOT EXISTS (SELECT 1 FROM r)
    LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.seguimiento_notificaciones n
                             WHERE n.user_id = v_d.user_id AND n.tarea_id = v_t.id AND n.tipo = 'por_vencer' AND n.datos ->> 'clave' = v_clave);
      PERFORM public._seguimiento_poner_aviso(v_t, v_d.user_id, 'por_vencer', '⏰ ' || public._seguimiento_folio_de(v_t) || ' · vence ' || v_cuando,
        '«' || v_t.titulo || E'»\n📅 Vence el ' || public._seguimiento_dia(v_t.fecha_limite, true) || '.'
          || CASE WHEN v_ck IS NOT NULL THEN E'\n☑️ Subtareas listas: ' || v_ck || '.' ELSE '' END
          || CASE WHEN v_t.estatus = 'detenida' THEN E'\n⏸️ Está detenida' || coalesce(': «' || v_t.detenida_motivo || '»', '') || '.' ELSE '' END,
        NULL, jsonb_build_object('clave', v_clave));
      v_n := v_n + 1;
    END LOOP;
  END LOOP;
  IF v_n > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
  RETURN v_n;
END;
$$;

-- ── 8. Traspaso: las tareas de una persona pasan a otra, con un solo aviso ────────
-- p_cambios: [{ id, responsable…, corresponsables, checklist }]. Corre con los permisos
-- de quien lo pide: sólo alcanza las tareas que ya podía cambiar.
CREATE OR REPLACE FUNCTION public._seguimiento_traspaso_avisar(p_ids uuid[], p_para text, p_de text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_user uuid; v_quien text; v_n int; v_lista text; t public.seguimiento_tareas%ROWTYPE;
BEGIN
  -- Los avisos de «te asignaron» de esta misma operación se juntan en uno (creado_en
  -- es la hora en que empezó la operación: nadie más puede tener la misma).
  SELECT u.id INTO v_user FROM auth.users u WHERE lower(u.email) = lower(btrim(coalesce(p_para, ''))) LIMIT 1;
  IF v_user IS NULL THEN RETURN; END IF;
  SELECT count(DISTINCT n.tarea_id) INTO v_n FROM public.seguimiento_notificaciones n
   WHERE n.user_id = v_user AND n.tarea_id = ANY (p_ids) AND n.tipo IN ('asignada', 'subtarea') AND n.creado_en = now();
  IF v_n < 2 THEN RETURN; END IF;
  SELECT string_agg('• ' || left(x.titulo, 60), E'\n' ORDER BY x.fecha_limite NULLS LAST) INTO v_lista
    FROM (SELECT y.titulo, y.fecha_limite FROM public.seguimiento_tareas y
           WHERE y.id IN (SELECT n.tarea_id FROM public.seguimiento_notificaciones n WHERE n.user_id = v_user AND n.tarea_id = ANY (p_ids) AND n.creado_en = now())
           ORDER BY y.fecha_limite NULLS LAST LIMIT 4) x;
  DELETE FROM public.seguimiento_notificaciones n WHERE n.user_id = v_user AND n.tarea_id = ANY (p_ids) AND n.tipo IN ('asignada', 'subtarea') AND n.creado_en = now();
  DELETE FROM public.agenda_alertas_envios e
   WHERE e.user_id = v_user AND e.tarea_id = ANY (p_ids) AND e.tipo IN ('seg_asignada', 'seg_subtarea') AND e.estado = 'pendiente' AND e.creado_en = now();
  SELECT * INTO t FROM public.seguimiento_tareas y WHERE y.id = ANY (p_ids) ORDER BY y.fecha_limite NULLS LAST LIMIT 1;
  v_quien := public._seguimiento_nombre_de(auth.jwt() ->> 'email', 'Alguien');
  PERFORM public._seguimiento_poner_aviso(t, v_user, 'traspaso', '🤝 Te pasaron ' || v_n || ' tareas',
    v_quien || ' te pasó las de ' || coalesce(nullif(btrim(p_de), ''), 'otra persona') || E':\n' || v_lista
      || CASE WHEN v_n > 4 THEN E'\n… y ' || (v_n - 4) || ' más' ELSE '' END, v_quien, jsonb_build_object('cuantas', v_n));
END;
$$;

CREATE OR REPLACE FUNCTION public.seguimiento_traspasar(p_cambios jsonb, p_para text, p_de text)
RETURNS SETOF public.seguimiento_tareas LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  v_c   jsonb;
  v_fila public.seguimiento_tareas;
  v_ids uuid[] := '{}';
  v_yo  text := (SELECT nullif(btrim(a.nombre), '') FROM public.seguimiento_acceso a WHERE a.email = lower(coalesce(auth.jwt() ->> 'email', '')) LIMIT 1);
BEGIN
  IF NOT public.seguimiento_puede_editar() THEN RAISE EXCEPTION 'Tu acceso a Seguimiento es de solo consulta.' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_cambios) <> 'array' OR jsonb_array_length(p_cambios) NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'Elige entre 1 y 300 tareas.' USING ERRCODE = '22023'; END IF;
  FOR v_c IN SELECT x FROM jsonb_array_elements(p_cambios) x LOOP
    -- Sólo lo que dice quién la tiene; lo demás de la tarea no se toca.
    UPDATE public.seguimiento_tareas t
       SET responsable = nullif(btrim(v_c ->> 'responsable'), ''),
           corresponsables = CASE WHEN jsonb_typeof(v_c -> 'corresponsables') = 'array' THEN v_c -> 'corresponsables' ELSE t.corresponsables END,
           checklist = CASE WHEN jsonb_typeof(v_c -> 'checklist') = 'array' THEN v_c -> 'checklist' ELSE t.checklist END,
           responsable_nombre = nullif(v_c ->> 'responsable_nombre', ''), responsable_num = nullif(v_c ->> 'responsable_num', ''),
           responsable_tel = nullif(v_c ->> 'responsable_tel', ''), responsable_nota = nullif(v_c ->> 'responsable_nota', ''),
           responsable_email = lower(nullif(v_c ->> 'responsable_email', '')), actualizado_por = coalesce(v_yo, t.actualizado_por)
     WHERE t.id = (v_c ->> 'id')::uuid AND t.estatus NOT IN ('completada', 'cancelada') RETURNING * INTO v_fila;
    IF v_fila.id IS NOT NULL THEN v_ids := v_ids || v_fila.id; RETURN NEXT v_fila; END IF;
  END LOOP;
  IF cardinality(v_ids) > 1 THEN PERFORM public._seguimiento_traspaso_avisar(v_ids, p_para, p_de); END IF;
END;
$$;

-- ── 9. Plantillas ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.seguimiento_plantillas (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre       text NOT NULL,
  subdireccion text,                                   -- NULL = para toda la Dirección
  datos        jsonb NOT NULL,
  autor        text,
  autor_email  text,
  creado_en    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT seguimiento_plantillas_chk CHECK (length(btrim(nombre)) BETWEEN 1 AND 120 AND jsonb_typeof(datos) = 'object' AND length(datos::text) <= 60000
    AND (subdireccion IS NULL OR subdireccion IN ('DO', 'SSO', 'SSA', 'SSC', 'SI', 'SGE')))
);
ALTER TABLE public.seguimiento_plantillas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.seguimiento_plantillas FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.seguimiento_plantillas TO authenticated;
DROP POLICY IF EXISTS seguimiento_plantillas_select ON public.seguimiento_plantillas;
CREATE POLICY seguimiento_plantillas_select ON public.seguimiento_plantillas FOR SELECT TO authenticated
  USING (public.seguimiento_puede_ver() AND (subdireccion IS NULL OR public.seguimiento_en_alcance(subdireccion, NULL)));
DROP POLICY IF EXISTS seguimiento_plantillas_insert ON public.seguimiento_plantillas;
CREATE POLICY seguimiento_plantillas_insert ON public.seguimiento_plantillas FOR INSERT TO authenticated
  WITH CHECK (public.seguimiento_puede_editar() AND (CASE WHEN subdireccion IS NULL THEN public.seguimiento_es_admin() ELSE public.seguimiento_en_alcance(subdireccion, NULL) END));
DROP POLICY IF EXISTS seguimiento_plantillas_delete ON public.seguimiento_plantillas;
CREATE POLICY seguimiento_plantillas_delete ON public.seguimiento_plantillas FOR DELETE TO authenticated
  USING (public.seguimiento_es_admin() OR (public.seguimiento_puede_editar() AND autor_email = lower(coalesce(auth.jwt() ->> 'email', ''))));
DROP TRIGGER IF EXISTS trg_seguimiento_plantilla_autor ON public.seguimiento_plantillas;
CREATE TRIGGER trg_seguimiento_plantilla_autor BEFORE INSERT ON public.seguimiento_plantillas FOR EACH ROW EXECUTE FUNCTION public._seguimiento_autor();

-- ── 10. Permisos y reloj ────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public._seguimiento_dia(date, boolean), public._seguimiento_alcanza(text, text, text),
  public._seguimiento_involucrados(public.seguimiento_tareas, boolean), public._seguimiento_deciden_fecha(public.seguimiento_tareas),
  public._seguimiento_folio_de(public.seguimiento_tareas), public._seguimiento_nombre_de(text, text),
  public._seguimiento_poner_aviso(public.seguimiento_tareas, uuid, text, text, text, text, jsonb),
  public._seguimiento_plazo(), public._seguimiento_avisar_plazo(), public._seguimiento_avisar_comentario(),
  public.seguimiento_por_vencer_preparar(date) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public._seguimiento_traspaso_avisar(uuid[], text, text),
  public.seguimiento_traspasar(jsonb, text, text), public.seguimiento_prorroga_pedir(uuid, date, text),
  public.seguimiento_prorroga_retirar(uuid), public.seguimiento_prorroga_responder(uuid, boolean, text, date) FROM public, anon;
GRANT EXECUTE ON FUNCTION public._seguimiento_traspaso_avisar(uuid[], text, text),
  public.seguimiento_traspasar(jsonb, text, text), public.seguimiento_prorroga_pedir(uuid, date, text),
  public.seguimiento_prorroga_retirar(uuid), public.seguimiento_prorroga_responder(uuid, boolean, text, date) TO authenticated;

DO $$
BEGIN
  IF to_regnamespace('cron') IS NULL THEN RAISE NOTICE 'Sin pg_cron: hay que programarlo aparte.'; RETURN; END IF;
  PERFORM cron.schedule('seguimiento-por-vencer', '5 14 * * 1-5', 'SELECT public.seguimiento_por_vencer_preparar();');
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Revisión: las columnas nuevas (deben salir 6) y el reloj.
SELECT count(*) AS columnas FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'seguimiento_tareas'
   AND column_name IN ('detenida_motivo', 'detenida_por', 'detenida_en', 'limite_original', 'limite_movida', 'prorroga');
