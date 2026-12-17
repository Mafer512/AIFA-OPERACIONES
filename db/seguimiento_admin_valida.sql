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
--
-- No cambia ningún permiso: un Admin con la casilla desmarcada sigue pudiendo
-- validar una tarea si la abre. Sólo deja de tocarle. Si es titular de un área en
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

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Para revisar (sin nombres):
-- SELECT rol, admin_valida, count(*) FROM public.seguimiento_acceso GROUP BY 1, 2;
