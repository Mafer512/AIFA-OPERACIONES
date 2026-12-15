-- ============================================================================
-- SEGUIMIENTO · Las cuentas dadas de baja ya no aparecen
--
-- Cuando en Administración de usuarios se da de baja a alguien (estado
-- INACTIVO), su renglón seguía en Seguimiento → Acceso y en la lista de
-- responsables. Con esto:
--
--   · seguimiento_estado_cuenta(email)  → 'activa', 'baja' o 'sin_cuenta'.
--     Baja: dado de baja en el panel (estado INACTIVO en user_roles o en su
--     acceso a OPERACIONES), sin acceso activo a OPERACIONES, bloqueado o
--     eliminado. Uso interno: no se le da permiso a nadie para llamarla.
--   · seguimiento_acceso_estado()      → para el admin de Seguimiento: el
--     estado de cada cuenta con acceso (la página oculta las de baja y ofrece
--     quitarles el acceso).
--   · seguimiento_responsables()       → ya no sugiere a quien está de baja.
--
-- Requiere db/create_seguimiento.sql, db/seguimiento_responsables.sql y
-- db/seguimiento_cargos.sql. Es idempotente y no borra nada.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. ¿La cuenta está activa? ----------------------------------------------------
CREATE OR REPLACE FUNCTION public.seguimiento_estado_cuenta(p_email text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  WITH u AS (
    SELECT u.id, u.banned_until, u.deleted_at
    FROM auth.users u
    WHERE lower(u.email) = lower(btrim(coalesce(p_email, '')))
    LIMIT 1
  ),
  ops AS (
    SELECT ua.estado, ua.permisos
    FROM public.usuarios_aplicaciones ua
    JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
    JOIN u ON u.id = ua.usuario_id
    WHERE a.clave = 'OPERACIONES'
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM u) THEN 'sin_cuenta'
    WHEN EXISTS (SELECT 1 FROM u WHERE u.deleted_at IS NOT NULL OR (u.banned_until IS NOT NULL AND u.banned_until > now())) THEN 'baja'
    -- Dado de baja en el panel de usuarios.
    WHEN EXISTS (SELECT 1 FROM public.user_roles ur JOIN u ON u.id = ur.user_id
                 WHERE upper(coalesce(ur.permissions ->> 'estado', '')) = 'INACTIVO') THEN 'baja'
    WHEN EXISTS (SELECT 1 FROM ops WHERE upper(coalesce(ops.permisos ->> 'estado', '')) = 'INACTIVO') THEN 'baja'
    -- Tenía acceso a OPERACIONES y ya no está activo.
    WHEN EXISTS (SELECT 1 FROM ops) AND NOT EXISTS (SELECT 1 FROM ops WHERE upper(coalesce(ops.estado, '')) = 'ACTIVO') THEN 'baja'
    ELSE 'activa'
  END;
$$;

REVOKE ALL ON FUNCTION public.seguimiento_estado_cuenta(text) FROM public;
-- Supabase da EXECUTE a anon y authenticated por omisión: se quita, para que nadie
-- pueda preguntar por un correo si tiene cuenta o si está de baja.
REVOKE ALL ON FUNCTION public.seguimiento_estado_cuenta(text) FROM anon, authenticated;

-- 2. Para Seguimiento → Acceso (sólo un admin de Seguimiento) --------------------
CREATE OR REPLACE FUNCTION public.seguimiento_acceso_estado()
RETURNS TABLE (email text, estado text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.email::text, public.seguimiento_estado_cuenta(s.email)
  FROM public.seguimiento_acceso s
  WHERE public.seguimiento_es_admin();
$$;

REVOKE ALL ON FUNCTION public.seguimiento_acceso_estado() FROM public;
GRANT EXECUTE ON FUNCTION public.seguimiento_acceso_estado() TO authenticated;

-- 3. Responsables sugeridos: sin las cuentas de baja ------------------------------
-- (Misma función de db/seguimiento_cargos.sql, con el filtro al final.)
CREATE OR REPLACE FUNCTION public.seguimiento_responsables()
RETURNS TABLE (email text, nombre text, subdireccion text, gerencia text, en_seguimiento boolean, cargo text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  WITH cuentas AS (
    SELECT lower(u.email)::text AS email,
           coalesce(nullif(btrim(p.full_name), ''),
                    nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                    nullif(btrim(u.raw_user_meta_data ->> 'name'), ''))::text AS nombre,
           coalesce(nullif(btrim(ur.permissions ->> 'cargo'), ''),
                    (SELECT nullif(btrim(ua.permisos ->> 'cargo'), '')
                       FROM public.usuarios_aplicaciones ua
                       JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                      WHERE ua.usuario_id = u.id AND a.clave = 'OPERACIONES'
                      LIMIT 1))::text AS cargo
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.id = u.id
    LEFT JOIN public.user_roles ur ON ur.user_id = u.id
    WHERE u.email IS NOT NULL
      AND upper(coalesce(ur.permissions ->> 'estado', '')) <> 'INACTIVO'
      AND (
        EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua
                JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                WHERE ua.usuario_id = u.id AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO')
        OR lower(coalesce(ur.role, '')) IN ('superuser', 'superadmin')
      )
  )
  SELECT coalesce(c.email, s.email)::text,
         coalesce(nullif(btrim(s.nombre), ''), c.nombre)::text,
         s.subdireccion::text,
         s.gerencia::text,
         (s.email IS NOT NULL),
         c.cargo
  FROM cuentas c
  FULL JOIN public.seguimiento_acceso s ON s.email = c.email
  WHERE public.seguimiento_puede_ver()
    -- Quien sólo está en Acceso (no entre las cuentas activas) y está de baja, no se sugiere.
    AND (c.email IS NOT NULL OR public.seguimiento_estado_cuenta(s.email) <> 'baja')
  ORDER BY 5 DESC, 2 NULLS LAST, 1;
$$;

REVOKE ALL ON FUNCTION public.seguimiento_responsables() FROM public;
GRANT EXECUTE ON FUNCTION public.seguimiento_responsables() TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación (como admin de Seguimiento no aplica en el SQL Editor; esto sí):
-- SELECT s.email, s.nombre, s.rol, public.seguimiento_estado_cuenta(s.email) AS estado
--   FROM public.seguimiento_acceso s ORDER BY 4, 1;
-- Para quitar de Acceso a todas las cuentas de baja de una vez:
--   DELETE FROM public.seguimiento_acceso s WHERE public.seguimiento_estado_cuenta(s.email) = 'baja';
