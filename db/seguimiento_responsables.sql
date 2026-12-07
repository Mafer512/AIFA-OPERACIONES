-- ============================================================================
-- SEGUIMIENTO · Responsables sugeridos: los usuarios dados de alta
--
-- Al elegir «¿Quién lo atiende?» en una tarea, el panel sugiere a las personas
-- que ya tienen cuenta en la plataforma, no sólo a quienes ya tienen tareas:
--
--   · las cuentas con acceso a AIFA Operaciones (usuarios_aplicaciones ACTIVO,
--     o superuser/superadmin en user_roles), con su nombre de profiles o de la
--     cuenta;
--   · las cuentas de public.seguimiento_acceso, con su área (subdirección y
--     gerencia) para ponerlas primero cuando la tarea es de su área.
--
-- La puede llamar cualquiera que entre a Seguimiento (seguimiento_puede_ver);
-- sólo entrega correo, nombre y área, nada de roles ni permisos. Quien no
-- tiene acceso a Seguimiento recibe una lista vacía.
--
-- Requiere db/create_seguimiento.sql y db/seguimiento_alcance_por_area.sql.
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.seguimiento_responsables()
RETURNS TABLE (email text, nombre text, subdireccion text, gerencia text, en_seguimiento boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  WITH cuentas AS (
    SELECT lower(u.email)::text AS email,
           coalesce(nullif(btrim(p.full_name), ''),
                    nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                    nullif(btrim(u.raw_user_meta_data ->> 'name'), ''))::text AS nombre
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.id = u.id
    WHERE u.email IS NOT NULL
      AND (
        EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua
                JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                WHERE ua.usuario_id = u.id AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO')
        OR EXISTS (SELECT 1 FROM public.user_roles ur
                   WHERE ur.user_id = u.id AND lower(ur.role) IN ('superuser', 'superadmin'))
      )
  )
  SELECT coalesce(c.email, s.email)::text,
         coalesce(nullif(btrim(s.nombre), ''), c.nombre)::text,
         s.subdireccion::text,
         s.gerencia::text,
         (s.email IS NOT NULL)
  FROM cuentas c
  FULL JOIN public.seguimiento_acceso s ON s.email = c.email
  WHERE public.seguimiento_puede_ver()
  ORDER BY 5 DESC, 2 NULLS LAST, 1;
$$;

REVOKE ALL ON FUNCTION public.seguimiento_responsables() FROM public;
GRANT EXECUTE ON FUNCTION public.seguimiento_responsables() TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
