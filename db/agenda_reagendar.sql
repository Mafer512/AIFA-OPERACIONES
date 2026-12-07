-- ============================================================================
-- AGENDA DE COMITÉS · Reagendar sesiones (sólo administradores)
--
-- 1. Columnas para dejar constancia de cada reagenda: la fecha anterior, el
--    motivo, quién la movió y cuándo. La página las llena al reagendar.
-- 2. Regla en la base: cambiar la fecha o la hora de una sesión ya agendada
--    sólo lo puede hacer un administrador (admin/superadmin en
--    usuarios_aplicaciones de OPERACIONES o en user_roles). Un editor de área
--    sigue pudiendo crear sesiones, marcarlas como celebradas, cancelarlas y
--    editar sus notas, pero no moverlas de fecha, aunque lo intente por la API.
--
-- Lo que se corre desde el SQL Editor (sin usuario de la app) no se bloquea.
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- ── 1. Constancia de la reagenda ────────────────────────────────────────────
ALTER TABLE public.agenda_reuniones ADD COLUMN IF NOT EXISTS reprogramada_de       date;
ALTER TABLE public.agenda_reuniones ADD COLUMN IF NOT EXISTS motivo_reprogramacion text;
ALTER TABLE public.agenda_reuniones ADD COLUMN IF NOT EXISTS reprogramada_por      text;
ALTER TABLE public.agenda_reuniones ADD COLUMN IF NOT EXISTS reprogramada_en       timestamptz;

COMMENT ON COLUMN public.agenda_reuniones.reprogramada_de IS 'Fecha que tenía la sesión antes de la última reagenda.';
COMMENT ON COLUMN public.agenda_reuniones.motivo_reprogramacion IS 'Por qué se reagendó (lo escribe el administrador).';

-- ── 2. ¿Quien está conectado es administrador? ──────────────────────────────
-- Mira las dos tablas de roles: usuarios_aplicaciones (OPERACIONES), que es la
-- que usa el inicio de sesión, y user_roles.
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

-- ── 3. Sólo un administrador mueve una sesión de fecha u hora ───────────────
CREATE OR REPLACE FUNCTION public.agenda_reuniones_solo_admin_reagenda()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND (NEW.fecha_sesion IS DISTINCT FROM OLD.fecha_sesion OR NEW.hora_inicio IS DISTINCT FROM OLD.hora_inicio)
     AND NOT public.agenda_es_admin() THEN
    RAISE EXCEPTION 'Sólo un administrador puede reagendar una sesión.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_agenda_reuniones_solo_admin_reagenda ON public.agenda_reuniones;
CREATE TRIGGER trg_agenda_reuniones_solo_admin_reagenda
  BEFORE UPDATE ON public.agenda_reuniones
  FOR EACH ROW EXECUTE FUNCTION public.agenda_reuniones_solo_admin_reagenda();

COMMIT;

NOTIFY pgrst, 'reload schema';
