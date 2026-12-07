-- ============================================================================
-- AGENDA DE COMITÉS · Actas de cada sesión (uno o varios PDF)
--
-- 1. Tabla agenda_actas: un renglón por PDF, ligado a su sesión (y comité).
-- 2. Bucket privado «agenda-actas» (sólo PDF, hasta 25 MB). La página genera
--    la ruta <id de la sesión>/<aleatorio>.pdf y abre los archivos con
--    enlaces firmados que duran 10 minutos.
-- 3. Permisos: cualquier usuario conectado ve y descarga; suben y eliminan
--    los administradores y el área dueña de la sesión (la misma regla con la
--    que ya editan sus sesiones).
--
-- Los acuerdos (agenda_acuerdos) y las observaciones (agenda_reuniones) ya
-- existen: no necesitan cambios.
--
-- Requiere db/agenda_reagendar.sql (función agenda_es_admin). Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- ── 0. ¿Es administrador? (por si no se ha corrido agenda_reagendar.sql) ─────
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

-- ── 1. ¿Puede quien está conectado editar el expediente de esta sesión? ─────
-- Administrador, o usuario del área de la sesión (get_user_agenda_area, la
-- regla de las políticas de agenda_reuniones; si no existe, agenda_puede_editar).
-- Recibe texto para poder usarse con la ruta del archivo sin riesgo de error.
CREATE OR REPLACE FUNCTION public.agenda_actas_puede_editar(p_reunion text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_area text;
  v_ok   boolean := false;
BEGIN
  IF auth.uid() IS NULL OR p_reunion IS NULL
     OR p_reunion !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  SELECT area INTO v_area FROM public.agenda_reuniones WHERE id = p_reunion::uuid;
  IF NOT FOUND THEN RETURN false; END IF;
  IF public.agenda_es_admin() THEN RETURN true; END IF;
  IF to_regprocedure('public.get_user_agenda_area()') IS NOT NULL THEN
    EXECUTE 'SELECT public.get_user_agenda_area() = $1' INTO v_ok USING v_area;
    IF coalesce(v_ok, false) THEN RETURN true; END IF;
  END IF;
  IF to_regprocedure('public.agenda_puede_editar(text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.agenda_puede_editar($1)' INTO v_ok USING v_area;
    IF coalesce(v_ok, false) THEN RETURN true; END IF;
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.agenda_actas_puede_editar(text) FROM public;
GRANT EXECUTE ON FUNCTION public.agenda_actas_puede_editar(text) TO authenticated;

-- ── 2. Tabla de actas ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agenda_actas (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  reunion_id     uuid        NOT NULL REFERENCES public.agenda_reuniones(id) ON DELETE CASCADE,
  comite_id      uuid        REFERENCES public.agenda_comites(id) ON DELETE SET NULL,
  nombre         text        NOT NULL CHECK (length(nombre) BETWEEN 1 AND 255),
  ruta           text        NOT NULL UNIQUE,
  tamano         bigint,
  subido_por     text,
  subido_por_id  uuid        DEFAULT auth.uid(),
  created_at     timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.agenda_actas IS 'Actas (PDF) de cada sesión de comité; el archivo está en el bucket agenda-actas.';
CREATE INDEX IF NOT EXISTS idx_agenda_actas_reunion ON public.agenda_actas(reunion_id);
CREATE INDEX IF NOT EXISTS idx_agenda_actas_comite  ON public.agenda_actas(comite_id);

-- El comité se toma siempre de la sesión, y la ruta debe ser de esa sesión.
CREATE OR REPLACE FUNCTION public.agenda_actas_antes_de_guardar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.comite_id := (SELECT r.comite_id FROM public.agenda_reuniones r WHERE r.id = NEW.reunion_id);
  IF split_part(NEW.ruta, '/', 1) <> NEW.reunion_id::text THEN
    RAISE EXCEPTION 'La ruta del acta no corresponde a la sesión.' USING ERRCODE = '22023';
  END IF;
  IF NEW.subido_por_id IS NULL THEN NEW.subido_por_id := auth.uid(); END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_agenda_actas_antes_de_guardar ON public.agenda_actas;
CREATE TRIGGER trg_agenda_actas_antes_de_guardar
  BEFORE INSERT OR UPDATE ON public.agenda_actas
  FOR EACH ROW EXECUTE FUNCTION public.agenda_actas_antes_de_guardar();

ALTER TABLE public.agenda_actas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "agenda_actas_select" ON public.agenda_actas;
DROP POLICY IF EXISTS "agenda_actas_insert" ON public.agenda_actas;
DROP POLICY IF EXISTS "agenda_actas_delete" ON public.agenda_actas;
CREATE POLICY "agenda_actas_select" ON public.agenda_actas
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "agenda_actas_insert" ON public.agenda_actas
  FOR INSERT TO authenticated WITH CHECK (public.agenda_actas_puede_editar(reunion_id::text));
CREATE POLICY "agenda_actas_delete" ON public.agenda_actas
  FOR DELETE TO authenticated USING (public.agenda_actas_puede_editar(reunion_id::text));

GRANT SELECT, INSERT, DELETE ON public.agenda_actas TO authenticated;

-- ── 3. Bucket privado para los PDF ──────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('agenda-actas', 'agenda-actas', false, 26214400, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET
  public             = EXCLUDED.public,
  file_size_limit    = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "agenda_actas_archivos_select" ON storage.objects;
DROP POLICY IF EXISTS "agenda_actas_archivos_insert" ON storage.objects;
DROP POLICY IF EXISTS "agenda_actas_archivos_delete" ON storage.objects;

CREATE POLICY "agenda_actas_archivos_select" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'agenda-actas');

CREATE POLICY "agenda_actas_archivos_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'agenda-actas'
    AND name ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{6,64}\.pdf$'
    AND public.agenda_actas_puede_editar(split_part(name, '/', 1))
  );

CREATE POLICY "agenda_actas_archivos_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'agenda-actas' AND public.agenda_actas_puede_editar(split_part(name, '/', 1)));

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT id, public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'agenda-actas';
-- SELECT count(*) FROM public.agenda_actas;
