-- ============================================================================
-- SEGUIMIENTO · La cadena de validación usa las cuentas de área
--
-- La validación por niveles sigue el organigrama: desde donde está quien es
-- responsable, su gerencia, luego su subdirección y al final la Dirección. Cada
-- paso le tocaba al usuario propio del titular; pero el titular es el cargo, y
-- en la práctica cada área valida con su cuenta («Gerencia de Operaciones Parte
-- Aeronáutica», «Subdirección de Seguridad Operacional»…). Sin usuario propio, el
-- paso se saltaba y el aviso caía en «todos los que validan la subdirección».
--
-- Con esto, si el titular no tiene usuario que pueda validar ese paso, lo toma la
-- cuenta de esa área que tiene «Valida» en Acceso:
--   · gerencia      → la cuenta con esa gerencia;
--   · subdirección  → la cuenta de la subdirección (sin gerencia);
--   · otro nivel    → la cuenta que se llama como el área.
-- Si el titular sí tiene usuario, todo sigue igual. La Dirección, como siempre.
--
--   · _seguimiento_cuenta_de_area()   → la cuenta que valida un área (nueva).
--   · _seguimiento_cadena_limpia()    → la de hoy en la base, con ese respaldo.
--   · seguimiento_cadena_previa()     → lo que verá quien entrega, antes de entregar
--                                       (sin correos: sólo nombres y estado).
--
-- Requiere db/seguimiento_cadena.sql y db/seguimiento_validadores.sql.
-- Es idempotente y no borra nada. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. La cuenta que valida un área --------------------------------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_cuenta_de_area(p_nivel text, p_area text, p_sd text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT a.email
    FROM public.seguimiento_acceso a
   WHERE a.rol = 'editor' AND a.puede_validar
     AND public.seguimiento_estado_cuenta(a.email) <> 'baja'
     AND public._seguimiento_norm(p_area) IS NOT NULL
     AND (a.subdireccion IS NULL OR a.subdireccion = p_sd)
     AND CASE
           WHEN p_nivel = 'direccion' THEN false
           WHEN p_nivel = 'gerencia' THEN public._seguimiento_norm(a.gerencia) = public._seguimiento_norm(p_area)
           WHEN p_nivel = 'subdireccion' THEN a.gerencia IS NULL AND a.subdireccion IS NOT NULL AND (
                  public._seguimiento_norm(a.nombre) = public._seguimiento_norm(p_area)
                  OR public._seguimiento_norm(p_area) = public._seguimiento_norm(CASE a.subdireccion
                       WHEN 'SSO' THEN 'Subdirección de Seguridad Operacional'
                       WHEN 'SSA' THEN 'Subdirección de Seguridad de la Aviación'
                       WHEN 'SSC' THEN 'Subdirección de Servicios Conexos'
                       WHEN 'SI'  THEN 'Subdirección de Ingeniería'
                       WHEN 'SGE' THEN 'Subdirección de Gestión Energética' END))
           ELSE public._seguimiento_norm(a.nombre) = public._seguimiento_norm(p_area)
         END
   -- Primero la cuenta que se llama como el área.
   ORDER BY coalesce(public._seguimiento_norm(a.nombre) = public._seguimiento_norm(p_area), false) DESC, a.email
   LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public._seguimiento_cuenta_de_area(text, text, text) FROM public, anon, authenticated;

-- 2. La cadena que se guarda al entregar ------------------------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_cadena_limpia(p jsonb, p_quien text, p_sd text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
               -- La cuenta del área que toma el paso (cuando no es el usuario propio del titular).
               'cuenta', CASE WHEN y.ok AND x.em IS DISTINCT FROM x0.em0 THEN y.cuenta END,
               'email', CASE WHEN y.ok THEN x.em END,
               'admin', CASE WHEN y.ok AND y.admin THEN true END,
               'estado', CASE WHEN y.ok THEN 'pendiente' ELSE 'saltada' END,
               'motivo', CASE WHEN y.ok THEN NULL
                              WHEN nullif(btrim(e.s ->> 'num'), '') IS NULL AND nullif(btrim(e.s ->> 'nombre'), '') IS NULL THEN 'Sin titular en el organigrama'
                              WHEN x.em IS NULL THEN 'Ni su titular ni su área tienen usuario que valide en Seguimiento'
                              ELSE 'Su titular no tiene permiso para validar esta área' END)) AS paso
        FROM jsonb_array_elements(p) WITH ORDINALITY AS e(s, i)
       CROSS JOIN LATERAL (SELECT lower(nullif(btrim(e.s ->> 'email'), '')) AS em0) x0
       -- El titular es el cargo: si no tiene su propio usuario que pueda validar ese paso, lo toma
       -- la cuenta del área (la de esa gerencia o subdirección con «Valida»), db/seguimiento_cadena_cuentas_area.sql.
       CROSS JOIN LATERAL (
         SELECT coalesce(
           (SELECT a.email FROM public.seguimiento_acceso a
             WHERE x0.em0 IS NOT NULL AND a.email = x0.em0
               AND public.seguimiento_estado_cuenta(a.email) <> 'baja'
               AND (a.rol = 'admin' OR (a.rol = 'editor' AND (a.subdireccion IS NULL OR a.subdireccion = p_sd)))),
           public._seguimiento_cuenta_de_area(e.s ->> 'nivel', e.s ->> 'area', p_sd),
           x0.em0) AS em) x
       CROSS JOIN LATERAL (
         SELECT coalesce(bool_or(true), false) AS ok, coalesce(bool_or(a.rol = 'admin'), false) AS admin,
                max(nullif(btrim(a.nombre), '')) AS cuenta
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
$function$;
REVOKE ALL ON FUNCTION public._seguimiento_cadena_limpia(jsonb, text, text) FROM public, anon;
-- La regla de la base corre con el usuario conectado: necesita poder llamarla.
GRANT EXECUTE ON FUNCTION public._seguimiento_cadena_limpia(jsonb, text, text) TO authenticated;

-- 3. Lo que verá quien entrega, antes de entregar -----------------------------------
CREATE OR REPLACE FUNCTION public.seguimiento_cadena_previa(p_cadena jsonb, p_subdireccion text)
 RETURNS jsonb
 LANGUAGE plpgsql
 VOLATILE
 SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  IF NOT coalesce(public.seguimiento_puede_ver(), false) THEN RETURN NULL; END IF;
  PERFORM set_config('seguimiento.en_regla', '1', true);
  v := public._seguimiento_cadena_limpia(p_cadena, lower(coalesce(auth.jwt() ->> 'email', '')), p_subdireccion);
  PERFORM set_config('seguimiento.en_regla', '', true);
  IF v IS NULL THEN RETURN NULL; END IF;
  -- Sin correos: sólo quién, en qué nivel y si le toca o se salta.
  RETURN (SELECT jsonb_agg((e.s - 'email') || jsonb_build_object('con_cuenta', e.s ? 'email') ORDER BY e.i)
            FROM jsonb_array_elements(v) WITH ORDINALITY AS e(s, i));
END;
$function$;
REVOKE ALL ON FUNCTION public.seguimiento_cadena_previa(jsonb, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.seguimiento_cadena_previa(jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
