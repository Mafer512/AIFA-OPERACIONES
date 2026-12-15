-- ============================================================================
-- SEGUIMIENTO · Quién tiene el módulo marcado pero no está en Acceso
--
--   En Usuarios se marca el módulo «Seguimiento», pero lo que cada quien ve y
--   hace adentro lo decide Seguimiento → Acceso (rol, área y si valida). Si sólo
--   se hace lo primero, la persona entra y no ve nada. Esta función le dice al
--   administrador de Seguimiento quiénes están así, para darlos de alta con un clic.
--   Sólo la puede usar un administrador de Seguimiento; no da acceso a nadie.
--
-- Requiere db/create_seguimiento.sql. Es idempotente: se puede repetir.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.seguimiento_pendientes_acceso()
RETURNS TABLE (email text, nombre text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.seguimiento_es_admin() THEN
    RAISE EXCEPTION 'Sólo un administrador de Seguimiento lo ve.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT DISTINCT lower(u.email)::text,
         coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), split_part(u.email, '@', 1))
    FROM auth.users u
   WHERE (EXISTS (SELECT 1 FROM public.user_roles ur
                   WHERE ur.user_id = u.id
                     AND coalesce(ur.permissions->'allowed_sections', '[]'::jsonb) ? 'seguimiento'
                     AND coalesce(ur.permissions->>'estado', 'ACTIVO') <> 'INACTIVO')
       OR EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                   WHERE ua.usuario_id = u.id AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'
                     AND coalesce(ua.permisos->'allowed_sections', '[]'::jsonb) ? 'seguimiento'))
     AND NOT EXISTS (SELECT 1 FROM public.seguimiento_acceso s WHERE s.email = lower(u.email))
   ORDER BY 2;
END;
$$;
REVOKE ALL ON FUNCTION public.seguimiento_pendientes_acceso() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.seguimiento_pendientes_acceso() TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
