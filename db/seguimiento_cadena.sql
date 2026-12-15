-- ============================================================================
-- SEGUIMIENTO · Validación por niveles (cadena jerárquica)
--
-- Al entregar una tarea, la pantalla arma su cadena con el mapa del organigrama
-- (lo real: comisiones, titulares fijados y áreas acomodadas): quien encabeza
-- cada nivel arriba del responsable, de abajo hacia arriba, hasta el Director:
--   Coordinación → Gerencia → Subdirección → Dirección.
-- Cada quien valida sólo cuando le toca; al validar, pasa sola al siguiente y le
-- avisa. La valida definitivamente el último paso (el Director).
--
--   · seguimiento_tareas.cadena       los pasos, con quién validó y cuándo.
--   · seguimiento_tareas.cadena_paso  el paso que falta (NULL: ninguno).
--   · _seguimiento_cadena_limpia()    la base revisa la cadena que manda la
--       pantalla: quien entrega no se valida a sí mismo, y sólo queda «por
--       validar» quien tiene acceso de editor o admin en Seguimiento. Los
--       niveles sin titular, o cuyo titular no tiene usuario, se saltan solos
--       (quedan anotados). Cuando ya tengan titular y usuario, la siguiente
--       entrega los incluye.
--   · seguimiento_validar_paso()      valida el paso que toca. Puede hacerlo:
--       quien tiene el turno; el suplente (editor con «Valida» en esa área);
--       o el Director (admin), que además puede validar de una vez: los pasos
--       que faltaban quedan como saltados, con su nombre.
--   · La regla de la base (_seguimiento_validacion) no deja completar una tarea
--     con pasos pendientes sin pasar por aquí, ni cambiar la cadena a mano.
--   · Los avisos de «lista para validar» van sólo a quien tiene el turno.
--
-- Las tareas entregadas antes de esto (sin cadena) se validan como siempre.
-- Requiere db/seguimiento_validadores.sql, db/seguimiento_incompleta.sql y
-- db/seguimiento_notificaciones.sql. Si se vuelve a correr alguno de ellos,
-- correr este después. Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

ALTER TABLE public.seguimiento_tareas ADD COLUMN IF NOT EXISTS cadena jsonb;
ALTER TABLE public.seguimiento_tareas ADD COLUMN IF NOT EXISTS cadena_paso int;
COMMENT ON COLUMN public.seguimiento_tareas.cadena IS 'Validación por niveles: [{nivel, area, num, nombre, email, estado, por, por_nombre, en, como, motivo, nota}]';
COMMENT ON COLUMN public.seguimiento_tareas.cadena_paso IS 'Índice (desde 0) del paso de la cadena que falta validar; NULL si no hay.';

-- 1. Revisar la cadena que manda la pantalla -------------------------------------
--    · Sólo cuenta quien tiene acceso de editor o admin en Seguimiento y, si es
--      editor, de esa misma subdirección (o de toda la Dirección): nadie puede
--      poner de validador a alguien de otra área.
--    · Al final siempre valida la Dirección: si el último paso no es de un admin
--      (por ejemplo, el Director no tiene usuario), se agrega un paso que puede
--      validar cualquier admin. Nadie se salta al Director armando su cadena.
--    · Sólo la usa la regla de la base: llamada por fuera no dice nada (así no
--      sirve para averiguar quién tiene acceso).
DROP FUNCTION IF EXISTS public._seguimiento_cadena_limpia(jsonb, text);
CREATE OR REPLACE FUNCTION public._seguimiento_cadena_limpia(p jsonb, p_quien text, p_sd text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v jsonb; v_ult jsonb;
BEGIN
  IF coalesce(current_setting('seguimiento.en_regla', true), '') <> '1' THEN RETURN NULL; END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'array' THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(z.paso ORDER BY z.i), '[]'::jsonb) INTO v
    FROM (
      SELECT e.i, jsonb_strip_nulls(jsonb_build_object(
               'nivel', CASE WHEN e.s ->> 'nivel' IN ('coordinacion', 'gerencia', 'subdireccion', 'direccion') THEN e.s ->> 'nivel' ELSE 'otro' END,
               'area', left(nullif(btrim(e.s ->> 'area'), ''), 160),
               'num', left(nullif(btrim(e.s ->> 'num'), ''), 40),
               'nombre', left(nullif(btrim(e.s ->> 'nombre'), ''), 160),
               'email', CASE WHEN y.ok THEN x.em END,
               'admin', CASE WHEN y.ok AND y.admin THEN true END,
               'estado', CASE WHEN y.ok THEN 'pendiente' ELSE 'saltada' END,
               'motivo', CASE WHEN y.ok THEN NULL
                              WHEN nullif(btrim(e.s ->> 'num'), '') IS NULL AND nullif(btrim(e.s ->> 'nombre'), '') IS NULL THEN 'Sin titular en el organigrama'
                              WHEN x.em IS NULL THEN 'Su titular no tiene usuario en Seguimiento'
                              ELSE 'Su titular no tiene permiso para validar esta área' END)) AS paso
        FROM jsonb_array_elements(p) WITH ORDINALITY AS e(s, i)
       CROSS JOIN LATERAL (SELECT lower(nullif(btrim(e.s ->> 'email'), '')) AS em) x
       CROSS JOIN LATERAL (
         SELECT coalesce(bool_or(true), false) AS ok, coalesce(bool_or(a.rol = 'admin'), false) AS admin
           FROM public.seguimiento_acceso a
          WHERE x.em IS NOT NULL AND a.email = x.em
            AND public.seguimiento_estado_cuenta(a.email) <> 'baja'
            AND (a.rol = 'admin' OR (a.rol = 'editor' AND (a.subdireccion IS NULL OR a.subdireccion = p_sd)))) y
       WHERE e.i <= 8 AND jsonb_typeof(e.s) = 'object'
         AND (x.em IS NULL OR x.em <> coalesce(p_quien, ''))     -- quien entrega no se valida a sí mismo
    ) z;
  -- El último que valida es siempre de la Dirección (un admin).
  SELECT s INTO v_ult FROM jsonb_array_elements(v) WITH ORDINALITY AS e(s, i) WHERE s ->> 'estado' = 'pendiente' ORDER BY i DESC LIMIT 1;
  IF v_ult IS NULL OR coalesce((v_ult ->> 'admin')::boolean, false) IS NOT TRUE THEN
    v := v || jsonb_build_array(jsonb_build_object('nivel', 'direccion', 'area', 'Dirección de Operación', 'nombre', 'Dirección (cualquier admin)',
                                                   'estado', 'pendiente', 'admin', true, 'admins', true));
  END IF;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_cadena_limpia(jsonb, text, text) FROM public, anon;
-- La regla de la base corre con el usuario conectado: necesita poder llamarla.
GRANT EXECUTE ON FUNCTION public._seguimiento_cadena_limpia(jsonb, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public._seguimiento_cadena_primero(p jsonb, p_despues int DEFAULT -1)
RETURNS int LANGUAGE sql IMMUTABLE
AS $$
  SELECT min(e.i)::int - 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p) = 'array' THEN p ELSE '[]'::jsonb END) WITH ORDINALITY AS e(s, i)
   WHERE e.i - 1 > p_despues AND e.s ->> 'estado' = 'pendiente';
$$;

-- 2. A quién se le avisa que hay algo por validar --------------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_quien_valida(t public.seguimiento_tareas)
RETURNS TABLE (user_id uuid, email text, nombre text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE v_email text;
BEGIN
  IF t.cadena_paso IS NULL OR t.cadena IS NULL THEN
    RETURN QUERY SELECT v.user_id, v.email, v.nombre FROM public.seguimiento_validadores_de(t.subdireccion, t.gerencia) v;
    RETURN;
  END IF;
  v_email := lower(nullif(btrim(t.cadena -> t.cadena_paso ->> 'email'), ''));
  IF v_email IS NULL AND coalesce((t.cadena -> t.cadena_paso ->> 'admins')::boolean, false) THEN
    RETURN QUERY SELECT u.id, lower(u.email)::text, a.nombre::text
      FROM public.seguimiento_acceso a JOIN auth.users u ON lower(u.email) = a.email
     WHERE a.rol = 'admin' AND public.seguimiento_estado_cuenta(a.email) <> 'baja';
    RETURN;
  END IF;
  RETURN QUERY
    SELECT u.id, lower(u.email)::text, coalesce(nullif(btrim(a.nombre), ''), t.cadena -> t.cadena_paso ->> 'nombre')::text
      FROM auth.users u LEFT JOIN public.seguimiento_acceso a ON a.email = lower(u.email)
     WHERE v_email IS NOT NULL AND lower(u.email) = v_email;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_quien_valida(public.seguimiento_tareas) FROM public, anon, authenticated;

-- Los avisos de entrega (campanita y teléfono) usan lo de arriba en lugar de
-- «todos los que validan el área». Se cambia sólo esa llamada en las funciones
-- que ya están en la base; lo demás queda igual.
DO $$
DECLARE f text; d text;
BEGIN
  FOREACH f IN ARRAY ARRAY['_seguimiento_avisar_entrega', '_seguimiento_notificar'] LOOP
    SELECT pg_get_functiondef(('public.' || f || '()')::regprocedure) INTO d;
    IF position('public.seguimiento_validadores_de(NEW.subdireccion, NEW.gerencia)' IN d) > 0 THEN
      EXECUTE replace(d, 'public.seguimiento_validadores_de(NEW.subdireccion, NEW.gerencia)', 'public._seguimiento_quien_valida(NEW)');
    END IF;
  END LOOP;
END $$;

-- 3. La regla de la base ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_validacion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_jwt    jsonb := auth.jwt();
  v_valida boolean := v_jwt IS NULL
                      OR coalesce(v_jwt ->> 'role', '') = 'service_role'
                      OR coalesce(public.seguimiento_puede_validar(), false);
  v_quien  text := lower(coalesce(v_jwt ->> 'email', ''));
  v_antes  text := CASE WHEN TG_OP = 'UPDATE' THEN OLD.estatus END;
  v_sistema boolean := v_jwt IS NULL OR coalesce(v_jwt ->> 'role', '') = 'service_role';
  -- Lo que hace seguimiento_validar_paso() (validar un paso de la cadena).
  v_rpc    boolean := coalesce(current_setting('seguimiento.cadena', true), '') = 'ok';
  v_admin  boolean := false;
  v_turno  boolean := false;
  v_nombre text;
  v_cad    jsonb;
BEGIN
  SELECT nullif(btrim(a.nombre), ''), a.rol = 'admin' INTO v_nombre, v_admin
    FROM public.seguimiento_acceso a WHERE a.email = v_quien LIMIT 1;
  v_admin := v_sistema OR coalesce(v_admin, false);
  -- A quien le toca el paso de la cadena también puede regresarla o marcarla incompleta.
  IF TG_OP = 'UPDATE' AND OLD.cadena_paso IS NOT NULL AND v_quien <> '' THEN
    v_turno := lower(coalesce(OLD.cadena -> OLD.cadena_paso ->> 'email', '')) = v_quien;
  END IF;

  -- Quién la creó no se cambia después (con eso se decide quién mueve la fecha límite).
  IF NOT v_sistema THEN
    IF TG_OP = 'INSERT' THEN
      NEW.creado_por_email := v_quien;
    ELSE
      NEW.creado_por_email := OLD.creado_por_email;
      NEW.creado_por       := OLD.creado_por;
    END IF;
  END IF;

  -- La fecha límite la mueve quien valida o quien creó la tarea (y las Diarias, cualquiera).
  IF TG_OP = 'UPDATE' AND NOT v_valida AND NEW.fecha_limite IS DISTINCT FROM OLD.fecha_limite
     AND coalesce(to_jsonb(NEW) ->> 'clase', 'agenda') <> 'diaria'
     AND lower(coalesce(OLD.creado_por_email, '')) <> v_quien THEN
    RAISE EXCEPTION 'Sólo el Director, quien valida o quien creó la tarea puede cambiar la fecha límite.'
      USING ERRCODE = '42501';
  END IF;

  -- La cadena sólo la arma una entrega (revisada aquí) y sólo la avanza seguimiento_validar_paso().
  IF NOT v_rpc AND NOT v_sistema THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.estatus IS DISTINCT FROM 'por_validar' AND NEW.estatus IS DISTINCT FROM 'completada' THEN
        NEW.cadena := NULL; NEW.cadena_paso := NULL;
      END IF;
    ELSIF NOT (v_antes IS DISTINCT FROM 'por_validar' AND NEW.estatus IN ('por_validar', 'completada')) THEN
      NEW.cadena := OLD.cadena; NEW.cadena_paso := OLD.cadena_paso;
    END IF;
  END IF;
  -- Entrega con cadena: la base la revisa.
  IF NOT v_rpc AND (TG_OP = 'INSERT' OR v_antes IS DISTINCT FROM 'por_validar') AND NEW.estatus IN ('por_validar', 'completada') THEN
    PERFORM set_config('seguimiento.en_regla', '1', true);
    v_cad := public._seguimiento_cadena_limpia(NEW.cadena, v_quien, NEW.subdireccion);
    PERFORM set_config('seguimiento.en_regla', '', true);
  END IF;

  IF NEW.estatus = 'completada' AND v_antes IS DISTINCT FROM 'completada' AND NOT v_rpc THEN
    IF v_admin THEN
      -- El Director valida de una vez: lo que faltaba de la cadena queda como saltado, con su nombre.
      IF TG_OP = 'UPDATE' AND OLD.cadena_paso IS NOT NULL THEN
        SELECT jsonb_agg(CASE WHEN e.s ->> 'estado' = 'pendiente'
                              THEN e.s || jsonb_build_object('estado', 'saltada', 'motivo', 'Validó directamente ' || coalesce(v_nombre, v_quien))
                              ELSE e.s END ORDER BY e.i)
          INTO NEW.cadena FROM jsonb_array_elements(OLD.cadena) WITH ORDINALITY AS e(s, i);
      ELSIF v_cad IS NOT NULL THEN
        NEW.cadena := NULL;     -- lo cierra él mismo: no hay a quién pasarla
      END IF;
      NEW.cadena_paso := NULL;
    ELSIF TG_OP = 'UPDATE' AND v_antes = 'por_validar' AND OLD.cadena_paso IS NOT NULL THEN
      RAISE EXCEPTION 'Esta tarea se valida por niveles: le toca a %. Usa «Validar».',
        coalesce(OLD.cadena -> OLD.cadena_paso ->> 'nombre', OLD.cadena -> OLD.cadena_paso ->> 'area', 'otro nivel')
        USING ERRCODE = '42501';
    ELSIF NOT v_valida OR public._seguimiento_cadena_primero(v_cad) IS NOT NULL THEN
      -- Quien no valida (o quien valida, pero con niveles arriba que la revisan) la entrega.
      NEW.estatus := 'por_validar';
    END IF;
  END IF;

  -- Entrega: la cadena revisada y el primer paso que falta.
  IF NOT v_rpc AND NEW.estatus = 'por_validar' AND (TG_OP = 'INSERT' OR v_antes IS DISTINCT FROM 'por_validar') THEN
    NEW.cadena := v_cad;
    NEW.cadena_paso := public._seguimiento_cadena_primero(v_cad);
  END IF;

  -- Una tarea ya validada sólo la reabre quien valida.
  IF v_antes = 'completada' AND NEW.estatus <> 'completada' AND NOT v_valida THEN
    RAISE EXCEPTION 'Esta tarea ya fue validada: sólo el Director o quien valida puede reabrirla.'
      USING ERRCODE = '42501';
  END IF;

  -- «Incompleta» sólo la pone quien valida (o a quien le toca el paso), y el comentario es suyo.
  IF NEW.estatus = 'incompleta' THEN
    IF NOT (v_valida OR v_turno) THEN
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
    NEW.incompleta_nota := NULL;
    NEW.incompleta_por  := NULL;
    NEW.incompleta_en   := NULL;
  END IF;

  -- Entrega: cuándo y quién (si ya traía fecha de entrega, se conserva).
  IF NEW.estatus = 'por_validar' AND v_antes IS DISTINCT FROM 'por_validar' THEN
    NEW.entregada_en  := CASE WHEN v_sistema THEN coalesce(NEW.entregada_en, now()) ELSE now() END;
    NEW.entregada_por := CASE WHEN v_valida THEN coalesce(nullif(btrim(NEW.entregada_por), ''), v_nombre, nullif(v_quien, ''))
                              ELSE coalesce(v_nombre, nullif(btrim(NEW.entregada_por), ''), nullif(v_quien, '')) END;
    NEW.validada_en   := NULL;
    NEW.validada_por  := NULL;
  END IF;

  -- Validación: cuándo y quién.
  IF NEW.estatus = 'completada' AND v_antes IS DISTINCT FROM 'completada' THEN
    NEW.validada_en  := now();
    NEW.validada_por := coalesce(nullif(btrim(NEW.validada_por), ''), nullif(v_quien, ''));
  END IF;

  -- Sin cambiar de estatus, quien no valida no toca la entrega ni la validación.
  IF TG_OP = 'UPDATE' AND NOT v_valida AND NEW.estatus = v_antes THEN
    NEW.entregada_en  := OLD.entregada_en;
    NEW.entregada_por := OLD.entregada_por;
    NEW.validada_en   := OLD.validada_en;
    NEW.validada_por  := OLD.validada_por;
  END IF;

  -- De regreso a trabajo (o cancelada): ya no hay entrega ni validación.
  IF NEW.estatus NOT IN ('por_validar', 'completada') THEN
    NEW.entregada_en  := NULL;
    NEW.entregada_por := NULL;
    NEW.validada_en   := NULL;
    NEW.validada_por  := NULL;
  END IF;
  -- Fuera de «por validar» no hay paso pendiente (la cadena queda como historial).
  IF NEW.estatus IS DISTINCT FROM 'por_validar' THEN NEW.cadena_paso := NULL; END IF;

  RETURN NEW;
END;
$function$;

-- 4. Validar el paso que toca ----------------------------------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_avisar_turno(p_id uuid, p_de text, p_area text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE t public.seguimiento_tareas; v_folio text; v_titulo text; v_cuerpo text; v_d record; v_n int := 0;
BEGIN
  SELECT * INTO t FROM public.seguimiento_tareas WHERE id = p_id;
  IF NOT FOUND OR t.cadena_paso IS NULL THEN RETURN; END IF;
  v_folio := coalesce(
    CASE WHEN t.folio_area IS NOT NULL THEN t.subdireccion || '-' || CASE WHEN t.folio_area < 1000 THEN lpad(t.folio_area::text, 3, '0') ELSE t.folio_area::text END END,
    'SEG-' || lpad(t.folio::text, 4, '0'));
  v_titulo := '📦 ' || v_folio || ' · te toca validar';
  v_cuerpo := coalesce(p_de, 'Alguien') || CASE WHEN p_area IS NOT NULL THEN ' (' || p_area || ')' ELSE '' END
              || ' ya validó «' || t.titulo || '». Ahora espera tu visto bueno.'
              || CASE WHEN nullif(btrim(t.entregada_por), '') IS NOT NULL THEN E'\nLa entregó ' || t.entregada_por || '.' ELSE '' END;
  FOR v_d IN SELECT q.user_id, q.email FROM public._seguimiento_quien_valida(t) q LOOP
    INSERT INTO public.seguimiento_notificaciones (user_id, tipo, tarea_id, folio, titulo, cuerpo, de_nombre, datos)
    VALUES (v_d.user_id, 'entrega', t.id, v_folio, v_titulo, v_cuerpo, coalesce(p_de, 'Alguien'),
            jsonb_build_object('subdireccion', t.subdireccion, 'paso', t.cadena_paso));
    INSERT INTO public.agenda_alertas_envios (user_id, tarea_id, tipo, clave, datos, estado, dispositivos)
    SELECT v_d.user_id, t.id, 'seg_entrega', 'seg_entrega:' || t.id || ':paso' || t.cadena_paso || ':' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'),
           jsonb_build_object('folio', v_folio, 'titulo', t.titulo, 'subdireccion', t.subdireccion, 'gerencia', t.gerencia,
                              'entregada_por', t.entregada_por, 'responsable', t.responsable, 'fecha_limite', t.fecha_limite,
                              'evidencias', jsonb_array_length(coalesce(t.evidencias, '[]'::jsonb)),
                              'aviso_titulo', v_titulo, 'aviso_cuerpo', v_cuerpo),
           CASE WHEN EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = v_d.user_id) THEN 'pendiente' ELSE 'sin_dispositivo' END,
           (SELECT count(*)::int FROM public.push_subscriptions p WHERE p.user_id = v_d.user_id)
    ON CONFLICT (user_id, clave) DO NOTHING;
    v_n := v_n + 1;
  END LOOP;
  IF v_n > 0 THEN PERFORM public._seguimiento_despachar(); END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_avisar_turno(uuid, text, text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.seguimiento_validar_paso(p_id uuid, p_todo boolean DEFAULT false, p_nota text DEFAULT NULL)
RETURNS SETOF public.seguimiento_tareas
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  t         public.seguimiento_tareas;
  v_quien   text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_nombre  text;
  v_admin   boolean;
  v_suple   boolean;
  v_paso    jsonb;
  v_cad     jsonb;
  v_sig     int;
  v_como    text;
BEGIN
  IF v_quien = '' THEN RAISE EXCEPTION 'Inicia sesión para validar.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM public.seguimiento_tareas WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No existe la tarea.' USING ERRCODE = '22023'; END IF;
  IF t.estatus IS DISTINCT FROM 'por_validar' THEN RAISE EXCEPTION 'La tarea ya no está por validar.' USING ERRCODE = '22023'; END IF;

  SELECT nullif(btrim(a.nombre), ''), a.rol = 'admin',
         a.rol = 'editor' AND a.puede_validar AND (
           a.subdireccion IS NULL OR (a.subdireccion = t.subdireccion AND (
             a.gerencia IS NULL OR nullif(btrim(coalesce(t.gerencia, '')), '') IS NULL OR lower(btrim(t.gerencia)) = lower(btrim(a.gerencia)))))
    INTO v_nombre, v_admin, v_suple
    FROM public.seguimiento_acceso a
   WHERE a.email = v_quien AND public.seguimiento_estado_cuenta(a.email) <> 'baja';
  v_admin := coalesce(v_admin, false);
  v_suple := coalesce(v_suple, false);

  PERFORM set_config('seguimiento.cadena', 'ok', true);
  -- Sin cadena (entregada antes, o todos los niveles se saltaron): como siempre.
  IF t.cadena_paso IS NULL OR t.cadena IS NULL THEN
    IF NOT (v_admin OR v_suple) THEN RAISE EXCEPTION 'No tienes permiso para validar esta tarea.' USING ERRCODE = '42501'; END IF;
    UPDATE public.seguimiento_tareas SET estatus = 'completada', validada_por = coalesce(v_nombre, v_quien), actualizado_por = coalesce(v_nombre, v_quien)
     WHERE id = p_id RETURNING * INTO t;
    PERFORM set_config('seguimiento.cadena', '', true);
    RETURN NEXT t; RETURN;
  END IF;

  v_paso := t.cadena -> t.cadena_paso;
  v_como := CASE WHEN lower(coalesce(v_paso ->> 'email', '')) = v_quien THEN 'titular'
                 WHEN v_admin THEN 'director'
                 WHEN v_suple AND NOT coalesce((v_paso ->> 'admin')::boolean, false) THEN 'suplente' END;
  IF v_como IS NULL THEN
    RAISE EXCEPTION 'Todavía no te toca: la está validando %.', coalesce(v_paso ->> 'nombre', v_paso ->> 'area', 'otro nivel') USING ERRCODE = '42501';
  END IF;

  v_cad := jsonb_set(t.cadena, ARRAY[t.cadena_paso::text],
             (v_paso - 'motivo') || jsonb_build_object('estado', 'validada', 'por', v_quien, 'por_nombre', coalesce(v_nombre, v_quien),
                                                     'en', now(), 'como', v_como)
             || CASE WHEN nullif(btrim(coalesce(p_nota, '')), '') IS NOT NULL THEN jsonb_build_object('nota', left(btrim(p_nota), 500)) ELSE '{}'::jsonb END);
  -- Si la misma persona sale más arriba (encabeza dos niveles), no se le pide dos veces.
  SELECT jsonb_agg(CASE WHEN e.i - 1 > t.cadena_paso AND e.s ->> 'estado' = 'pendiente' AND lower(coalesce(e.s ->> 'email', '')) = v_quien
                        THEN e.s || jsonb_build_object('estado', 'validada', 'por', v_quien, 'por_nombre', coalesce(v_nombre, v_quien), 'en', now(), 'como', 'mismo')
                        ELSE e.s END ORDER BY e.i)
    INTO v_cad FROM jsonb_array_elements(v_cad) WITH ORDINALITY AS e(s, i);
  v_sig := public._seguimiento_cadena_primero(v_cad, t.cadena_paso);

  -- El Director, si quiere, la valida de una vez.
  IF v_admin AND coalesce(p_todo, false) AND v_sig IS NOT NULL THEN
    SELECT jsonb_agg(CASE WHEN e.s ->> 'estado' = 'pendiente'
                          THEN e.s || jsonb_build_object('estado', 'saltada', 'motivo', 'Validó directamente ' || coalesce(v_nombre, v_quien))
                          ELSE e.s END ORDER BY e.i)
      INTO v_cad FROM jsonb_array_elements(v_cad) WITH ORDINALITY AS e(s, i);
    v_sig := NULL;
  END IF;

  IF v_sig IS NULL THEN
    UPDATE public.seguimiento_tareas
       SET cadena = v_cad, cadena_paso = NULL, estatus = 'completada',
           validada_por = coalesce(v_nombre, v_quien), actualizado_por = coalesce(v_nombre, v_quien)
     WHERE id = p_id RETURNING * INTO t;
  ELSE
    UPDATE public.seguimiento_tareas
       SET cadena = v_cad, cadena_paso = v_sig, actualizado_por = coalesce(v_nombre, v_quien)
     WHERE id = p_id RETURNING * INTO t;
    PERFORM public._seguimiento_avisar_turno(p_id, coalesce(v_nombre, v_quien), v_paso ->> 'area');
  END IF;
  PERFORM set_config('seguimiento.cadena', '', true);
  RETURN NEXT t;
END;
$$;
REVOKE ALL ON FUNCTION public.seguimiento_validar_paso(uuid, boolean, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.seguimiento_validar_paso(uuid, boolean, text) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
