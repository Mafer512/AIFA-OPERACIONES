-- ============================================================================
-- SEGUIMIENTO · Un Admin puede dejar de validar sin dejar de ser Admin
--
-- Hasta ahora todo Admin validaba siempre: le llegaba cada «lista para validar»,
-- el último paso «Dirección (cualquier admin)» y se le contaban como pendientes.
-- Para dejar de validar había que bajarlo a Editor (y nadie puede cambiar su
-- propio rol). Con esto, en Seguimiento → Acceso la casilla «Valida» también se
-- desmarca en un Admin, incluida la cuenta propia:
--
--   · seguimiento_acceso.admin_valida   → la casilla «Valida» de un Admin (sí, de entrada).
--   · seguimiento_validadores_de()      → a quién se le avisa sin cadena: sin ese Admin.
--   · _seguimiento_quien_valida()       → el paso «Dirección (cualquier admin)»: sin ese Admin.
--   · _seguimiento_admin_valida_guarda  → siempre queda al menos un Admin que valida.
--   · _seguimiento_validacion()         → lo que él mismo entrega queda «Por validar».
--
-- Sigue siendo Admin: si abre una tarea que otro entregó, la puede validar. Lo que él
-- mismo marca como hecho ya no se cierra solo: se entrega para que lo valide otro. Si es titular de un área en
-- el organigrama, ese paso de la cadena le sigue tocando (lo decide el organigrama).
-- Las dos funciones son las que están hoy en la base, con esa sola condición de más.
--
-- Requiere db/seguimiento_validadores.sql y db/seguimiento_cadena.sql.
-- Es idempotente y no borra nada. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. La casilla «Valida» de un Admin ----------------------------------------------
ALTER TABLE public.seguimiento_acceso ADD COLUMN IF NOT EXISTS admin_valida boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.seguimiento_acceso.admin_valida IS
  'Sólo cuenta si es Admin: false = ya no le llegan las tareas por validar (sigue siendo Admin).';

-- 2. A quién se le avisa cuando la tarea no lleva cadena ---------------------------
CREATE OR REPLACE FUNCTION public.seguimiento_validadores_de(p_subdireccion text, p_gerencia text)
 RETURNS TABLE(user_id uuid, email text, nombre text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
  SELECT DISTINCT ON (u.id) u.id, a.email::text, a.nombre::text
  FROM public.seguimiento_acceso a
  JOIN auth.users u ON lower(u.email) = a.email
  WHERE (
          (a.rol = 'admin' AND a.admin_valida)
          OR (a.rol = 'editor' AND a.puede_validar AND (
                a.subdireccion IS NULL
                OR (a.subdireccion = p_subdireccion AND (
                      a.gerencia IS NULL
                      OR nullif(btrim(coalesce(p_gerencia, '')), '') IS NULL
                      OR lower(btrim(p_gerencia)) = lower(btrim(a.gerencia))))))
        )
    AND public.seguimiento_estado_cuenta(a.email) <> 'baja'
  ORDER BY u.id;
$function$;

-- 3. El paso «Dirección (cualquier admin)» de la cadena ----------------------------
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
     WHERE v_email IS NOT NULL AND lower(u.email) = v_email;
END;
$function$;
REVOKE ALL ON FUNCTION public._seguimiento_quien_valida(public.seguimiento_tareas) FROM public, anon, authenticated;

-- 4. Siempre queda al menos un Admin que valida ------------------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_admin_valida_guarda()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.rol = 'admin' AND OLD.admin_valida
     AND NOT (NEW.rol = 'admin' AND NEW.admin_valida)
     AND NOT EXISTS (
       SELECT 1 FROM public.seguimiento_acceso a
        WHERE a.email <> OLD.email AND a.rol = 'admin' AND a.admin_valida
          AND public.seguimiento_estado_cuenta(a.email) <> 'baja') THEN
    RAISE EXCEPTION 'Debe quedar al menos un Admin que valide: marca «Valida» en otro Admin antes de quitárselo a éste.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._seguimiento_admin_valida_guarda() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS seguimiento_admin_valida_guarda ON public.seguimiento_acceso;
CREATE TRIGGER seguimiento_admin_valida_guarda
  BEFORE UPDATE OF admin_valida, rol ON public.seguimiento_acceso
  FOR EACH ROW EXECUTE FUNCTION public._seguimiento_admin_valida_guarda();

-- 5. Lo que él mismo entrega pasa a validación --------------------------------------
-- La regla de siempre (la que está hoy en la base) con tres cambios: si un Admin que no valida
-- marca como hecha una tarea, queda «Por validar» (con su cadena) en lugar de cerrarse; no se
-- valida lo que él mismo entregó; y su entrega lleva su nombre, como la de cualquiera.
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

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Para revisar (sin nombres):
-- SELECT rol, admin_valida, count(*) FROM public.seguimiento_acceso GROUP BY 1, 2;
