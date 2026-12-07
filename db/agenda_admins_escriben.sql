-- ============================================================================
-- AGENDA DE COMITÉS · Los administradores pueden dar de alta y editar
-- comités, sesiones, acuerdos y orden del día, estén dados de alta como
-- admin en usuarios_aplicaciones (OPERACIONES, la que usa el inicio de
-- sesión) o en user_roles.
--
-- Las políticas actuales sólo reconocían al admin de user_roles: un admin
-- dado de alta únicamente en usuarios_aplicaciones veía los botones pero la
-- base le rechazaba el guardado. Estas políticas se SUMAN a las existentes
-- (no quitan ningún permiso): los editores de área siguen igual.
--
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- ¿Es administrador? (misma función que agenda_reagendar.sql / agenda_actas.sql)
CREATE OR REPLACE FUNCTION public.agenda_es_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
           SELECT 1 FROM public.user_roles ur
           WHERE ur.user_id = auth.uid() AND lower(ur.role) IN ('admin', 'superadmin', 'superuser'))
      OR EXISTS (
           SELECT 1 FROM public.usuarios_aplicaciones ua
           JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
           WHERE ua.usuario_id = auth.uid() AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'
             AND lower(ua.rol) IN ('admin', 'superadmin', 'superuser'));
$$;
REVOKE ALL ON FUNCTION public.agenda_es_admin() FROM public;
GRANT EXECUTE ON FUNCTION public.agenda_es_admin() TO authenticated;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agenda_comites', 'agenda_reuniones', 'agenda_acuerdos', 'agenda_temas'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || ': administradores (ambas tablas de roles)', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.agenda_es_admin()) WITH CHECK (public.agenda_es_admin())',
                     t || ': administradores (ambas tablas de roles)', t);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    END IF;
  END LOOP;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación: debe aparecer una política «… administradores (ambas tablas de roles)» por tabla.
-- SELECT tablename, policyname FROM pg_policies WHERE policyname LIKE '%ambas tablas de roles%';
