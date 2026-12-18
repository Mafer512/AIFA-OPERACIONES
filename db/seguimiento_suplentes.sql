-- ============================================================================
-- SEGUIMIENTO · Suplente fijo por área
--
-- En la validación por niveles, cada paso tiene dueño (el titular del área o la
-- cuenta del área). Antes podía validarlo «como suplente» cualquier cuenta con
-- «Valida» de la subdirección: en una tarea sin gerencia, una gerencia validaba
-- el paso de otra. Ahora el suplente se elige en Seguimiento → Acceso, uno por
-- cuenta («Suplente: …»), y sólo él suple:
--
--   · seguimiento_acceso.suplente_email   → quién la suple (vacío: nadie).
--   · _seguimiento_suplente_revisa        → que exista, no sea ella misma y no sea de consulta.
--   · seguimiento_validar_paso()          → suple sólo el suplente elegido (y los Admin, como siempre).
--   · _seguimiento_quien_valida()         → el aviso le llega al dueño del paso y a su suplente.
--   · _seguimiento_validacion()           → el suplente también puede regresarla o marcarla incompleta.
--   · seguimiento_mis_suplidos()          → a quién suplo (para «Por validar» en la página).
--
-- Las tareas sin cadena se validan como siempre. Las tres funciones son las de hoy
-- en la base, con esos cambios.
--
-- Requiere db/seguimiento_cadena.sql y db/seguimiento_admin_valida.sql.
-- Es idempotente y no borra nada. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. Quién la suple --------------------------------------------------------------
ALTER TABLE public.seguimiento_acceso ADD COLUMN IF NOT EXISTS suplente_email text;

COMMENT ON COLUMN public.seguimiento_acceso.suplente_email IS
  'Quien valida en su lugar los pasos de la cadena que le tocan (Seguimiento → Acceso). Vacío: nadie.';

CREATE OR REPLACE FUNCTION public._seguimiento_suplente_revisa()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.suplente_email := lower(nullif(btrim(coalesce(NEW.suplente_email, '')), ''));
  IF NEW.suplente_email IS NULL THEN RETURN NEW; END IF;
  IF NEW.suplente_email = NEW.email THEN
    RAISE EXCEPTION 'Una cuenta no puede ser su propio suplente.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.seguimiento_acceso s
                  WHERE s.email = NEW.suplente_email AND s.rol IN ('admin', 'editor')) THEN
    RAISE EXCEPTION 'El suplente debe tener acceso a Seguimiento como Admin o Editor.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._seguimiento_suplente_revisa() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS seguimiento_suplente_revisa ON public.seguimiento_acceso;
CREATE TRIGGER seguimiento_suplente_revisa
  BEFORE INSERT OR UPDATE OF suplente_email ON public.seguimiento_acceso
  FOR EACH ROW EXECUTE FUNCTION public._seguimiento_suplente_revisa();

-- 2. Validar un paso: suple sólo el suplente elegido ------------------------------
CREATE OR REPLACE FUNCTION public.seguimiento_validar_paso(p_id uuid, p_todo boolean DEFAULT false, p_nota text DEFAULT NULL::text)
 RETURNS SETOF seguimiento_tareas
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t         public.seguimiento_tareas;
  v_quien   text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_nombre  text;
  v_admin   boolean;
  v_suple   boolean;
  v_suplo   boolean := false;   -- soy el suplente fijo del dueño de este paso (db/seguimiento_suplentes.sql)
  v_no_valida boolean := false;
  v_paso    jsonb;
  v_cad     jsonb;
  v_sig     int;
  v_como    text;
BEGIN
  IF v_quien = '' THEN RAISE EXCEPTION 'Inicia sesión para validar.' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM public.seguimiento_tareas WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No existe la tarea.' USING ERRCODE = '22023'; END IF;
  IF t.estatus IS DISTINCT FROM 'por_validar' THEN RAISE EXCEPTION 'La tarea ya no está por validar.' USING ERRCODE = '22023'; END IF;

  SELECT nullif(btrim(a.nombre), ''), a.rol = 'admin', a.rol = 'admin' AND NOT coalesce(a.admin_valida, true),
         a.rol = 'editor' AND a.puede_validar AND (
           a.subdireccion IS NULL OR (a.subdireccion = t.subdireccion AND (
             a.gerencia IS NULL OR nullif(btrim(coalesce(t.gerencia, '')), '') IS NULL OR lower(btrim(t.gerencia)) = lower(btrim(a.gerencia)))))
    INTO v_nombre, v_admin, v_no_valida, v_suple
    FROM public.seguimiento_acceso a
   WHERE a.email = v_quien AND public.seguimiento_estado_cuenta(a.email) <> 'baja';
  v_admin := coalesce(v_admin, false);
  v_suple := coalesce(v_suple, false);
  -- Un Admin que ya no valida no se valida lo que él mismo entregó.
  IF coalesce(v_no_valida, false) AND lower(btrim(coalesce(t.entregada_por, ''))) IN (lower(coalesce(v_nombre, '')), v_quien) THEN
    RAISE EXCEPTION 'Tú la entregaste y ya no validas: la valida otro Admin o a quien le toca.' USING ERRCODE = '42501';
  END IF;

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
  -- Suplente: sólo el que eligió el área dueña del paso en Acceso (ya no cualquiera que valide el área).
  SELECT EXISTS (SELECT 1 FROM public.seguimiento_acceso o
                  WHERE o.email = lower(nullif(btrim(v_paso ->> 'email'), '')) AND o.suplente_email = v_quien)
     AND EXISTS (SELECT 1 FROM public.seguimiento_acceso yo
                  WHERE yo.email = v_quien AND yo.rol IN ('admin', 'editor') AND public.seguimiento_estado_cuenta(yo.email) <> 'baja')
    INTO v_suplo;
  v_como := CASE WHEN lower(coalesce(v_paso ->> 'email', '')) = v_quien THEN 'titular'
                 WHEN v_admin THEN 'director'
                 WHEN v_suplo AND NOT coalesce((v_paso ->> 'admin')::boolean, false) THEN 'suplente' END;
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
$function$;
REVOKE ALL ON FUNCTION public.seguimiento_validar_paso(uuid, boolean, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.seguimiento_validar_paso(uuid, boolean, text) TO authenticated;

-- 3. A quién se le avisa: el dueño del paso y su suplente --------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_quien_valida(t seguimiento_tareas)
 RETURNS TABLE(user_id uuid, email text, nombre text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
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
     WHERE a.rol = 'admin' AND a.admin_valida AND public.seguimiento_estado_cuenta(a.email) <> 'baja';
    RETURN;
  END IF;
  RETURN QUERY
    SELECT u.id, lower(u.email)::text, coalesce(nullif(btrim(a.nombre), ''), t.cadena -> t.cadena_paso ->> 'nombre')::text
      FROM auth.users u LEFT JOIN public.seguimiento_acceso a ON a.email = lower(u.email)
     WHERE v_email IS NOT NULL AND lower(u.email) = v_email
    UNION
    -- Y su suplente fijo (db/seguimiento_suplentes.sql), si tiene y está activo.
    SELECT u.id, lower(u.email)::text, s.nombre::text
      FROM public.seguimiento_acceso o
      JOIN public.seguimiento_acceso s ON s.email = o.suplente_email
      JOIN auth.users u ON lower(u.email) = s.email
     WHERE v_email IS NOT NULL AND o.email = v_email AND s.rol IN ('admin', 'editor')
       AND public.seguimiento_estado_cuenta(s.email) <> 'baja';
END;
$function$;
REVOKE ALL ON FUNCTION public._seguimiento_quien_valida(public.seguimiento_tareas) FROM public, anon, authenticated;

-- 4. La regla: el suplente también puede regresarla o marcarla incompleta ---------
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
  -- Un Admin que quitó su casilla «Valida» (db/seguimiento_admin_valida.sql): lo suyo se entrega
  -- para que otro lo valide; lo que otros entregan, si lo abre, lo puede validar.
  v_no_valida boolean := false;
  v_propia    boolean := false;
BEGIN
  SELECT nullif(btrim(a.nombre), ''), a.rol = 'admin', a.rol = 'admin' AND NOT coalesce(a.admin_valida, true)
    INTO v_nombre, v_admin, v_no_valida
    FROM public.seguimiento_acceso a WHERE a.email = v_quien LIMIT 1;
  v_admin := v_sistema OR coalesce(v_admin, false);
  v_no_valida := coalesce(v_no_valida, false) AND NOT v_sistema;
  v_propia := v_no_valida AND v_antes IS DISTINCT FROM 'por_validar';
  -- A quien le toca el paso de la cadena también puede regresarla o marcarla incompleta.
  IF TG_OP = 'UPDATE' AND OLD.cadena_paso IS NOT NULL AND v_quien <> '' THEN
    v_turno := lower(coalesce(OLD.cadena -> OLD.cadena_paso ->> 'email', '')) = v_quien
               OR EXISTS (SELECT 1 FROM public.seguimiento_acceso o
                           WHERE o.email = lower(nullif(btrim(OLD.cadena -> OLD.cadena_paso ->> 'email'), '')) AND o.suplente_email = v_quien);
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
    -- Lo que él mismo entregó no se lo valida él.
    IF v_no_valida AND v_antes = 'por_validar'
       AND lower(btrim(coalesce(OLD.entregada_por, ''))) IN (lower(coalesce(v_nombre, '')), v_quien) THEN
      RAISE EXCEPTION 'Tú la entregaste y ya no validas: la valida otro Admin o a quien le toca.'
        USING ERRCODE = '42501';
    END IF;
    IF v_admin AND NOT v_propia THEN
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
    ELSIF NOT v_valida OR v_propia OR public._seguimiento_cadena_primero(v_cad) IS NOT NULL THEN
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
    NEW.entregada_por := CASE WHEN v_valida AND NOT v_no_valida THEN coalesce(nullif(btrim(NEW.entregada_por), ''), v_nombre, nullif(v_quien, ''))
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

-- 5. A quién suplo (para contar «Por validar» en la página) ------------------------
CREATE OR REPLACE FUNCTION public.seguimiento_mis_suplidos()
 RETURNS SETOF text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT o.email::text FROM public.seguimiento_acceso o
   WHERE o.suplente_email = lower(coalesce(auth.jwt() ->> 'email', ''))
     AND coalesce(public.seguimiento_puede_ver(), false);
$function$;
REVOKE ALL ON FUNCTION public.seguimiento_mis_suplidos() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.seguimiento_mis_suplidos() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Para revisar (sin nombres):
-- SELECT count(*) FILTER (WHERE suplente_email IS NOT NULL) AS con_suplente FROM public.seguimiento_acceso;
