-- ============================================================================
-- COLABORADORES · Archivos cerrados y bitácora de consultas
--
-- 1. Archivos cerrados. Los CV, amonestaciones, comentarios (employee-cvs) y
--    los PDF de cursos (colab-cursos-pdfs) dejan de ser públicos: sólo se abren
--    con un enlace firmado de pocos minutos que pide la plataforma con sesión.
--    · Leer: sólo quien puede ver Colaboradores (como la tabla agenda_2026).
--    · Subir, reemplazar o borrar: sólo los editores de Colaboradores (y, en
--      cursos, los mismos roles que pueden capturar cursos).
--    · Un reloj cada 5 minutos los vuelve a cerrar si alguien los marca
--      públicos desde el panel de Supabase: no quedan públicos nunca.
--    · El historial de Colaboradores (antes y después de cada cambio) sólo lo
--      lee quien puede ver Colaboradores; antes, cualquier usuario.
--
-- 2. Bitácora de consultas (colab_bitacora). Quién entró a Colaboradores, qué
--    buscó, qué ficha abrió, qué documento vio y qué descargó o imprimió.
--    · Se escribe sólo con colab_bitacora_registrar(): la base pone quién,
--      cuándo, desde qué IP y con qué navegador; la pantalla no los puede
--      inventar.
--    · Nadie la puede editar ni borrar (ni con la llave de servicio): un
--      disparador lo impide.
--    · Sólo la consulta un superadministrador, con colab_bitacora_consultar().
--
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. Archivos cerrados ------------------------------------------------------------
UPDATE storage.buckets SET public = false WHERE id IN ('employee-cvs', 'colab-cursos-pdfs');

-- Las reglas viejas: lectura pública (cursos) y cualquier usuario con sesión (CV).
DROP POLICY IF EXISTS "colab_cursos_pdfs_public_read" ON storage.objects;
DROP POLICY IF EXISTS "colab_cursos_pdfs_auth_insert" ON storage.objects;
DROP POLICY IF EXISTS "colab_cursos_pdfs_auth_update" ON storage.objects;
DROP POLICY IF EXISTS "colab_cursos_pdfs_auth_delete" ON storage.objects;
DROP POLICY IF EXISTS "política auth 16feqwx_0" ON storage.objects;
DROP POLICY IF EXISTS "política auth 16feqwx_1" ON storage.objects;
DROP POLICY IF EXISTS "política auth 16feqwx_2" ON storage.objects;
DROP POLICY IF EXISTS "política auth 16feqwx_3" ON storage.objects;

-- Quién puede capturar cursos (lo mismo que la tabla colab_cursos).
CREATE OR REPLACE FUNCTION public.colab_puede_subir_cursos()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.is_colab_editor()
      OR EXISTS (SELECT 1 FROM public.user_roles ur
                  WHERE ur.user_id = auth.uid() AND ur.role = ANY (ARRAY['admin', 'superadmin', 'editor', 'colab_editor']));
$$;
REVOKE ALL ON FUNCTION public.colab_puede_subir_cursos() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.colab_puede_subir_cursos() TO authenticated;

DROP POLICY IF EXISTS "colab_archivos: leen quienes ven Colaboradores" ON storage.objects;
CREATE POLICY "colab_archivos: leen quienes ven Colaboradores" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id IN ('employee-cvs', 'colab-cursos-pdfs') AND (SELECT public.colab_puede_ver()));

DROP POLICY IF EXISTS "colab_cvs: suben editores" ON storage.objects;
CREATE POLICY "colab_cvs: suben editores" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'employee-cvs' AND (SELECT public.is_colab_editor()));
DROP POLICY IF EXISTS "colab_cvs: reemplazan editores" ON storage.objects;
CREATE POLICY "colab_cvs: reemplazan editores" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'employee-cvs' AND (SELECT public.is_colab_editor()))
  WITH CHECK (bucket_id = 'employee-cvs' AND (SELECT public.is_colab_editor()));
DROP POLICY IF EXISTS "colab_cvs: borran editores" ON storage.objects;
CREATE POLICY "colab_cvs: borran editores" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'employee-cvs' AND (SELECT public.is_colab_editor()));

DROP POLICY IF EXISTS "colab_cursos_pdfs: suben quienes capturan cursos" ON storage.objects;
CREATE POLICY "colab_cursos_pdfs: suben quienes capturan cursos" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'colab-cursos-pdfs' AND (SELECT public.colab_puede_subir_cursos()));
DROP POLICY IF EXISTS "colab_cursos_pdfs: reemplazan quienes capturan cursos" ON storage.objects;
CREATE POLICY "colab_cursos_pdfs: reemplazan quienes capturan cursos" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'colab-cursos-pdfs' AND (SELECT public.colab_puede_subir_cursos()))
  WITH CHECK (bucket_id = 'colab-cursos-pdfs' AND (SELECT public.colab_puede_subir_cursos()));
DROP POLICY IF EXISTS "colab_cursos_pdfs: borran quienes capturan cursos" ON storage.objects;
CREATE POLICY "colab_cursos_pdfs: borran quienes capturan cursos" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'colab-cursos-pdfs' AND (SELECT public.colab_puede_subir_cursos()));

-- Que no vuelvan a quedar públicos: cada 5 minutos se cierran si alguien los abrió.
DO $$
DECLARE j record;
BEGIN
  FOR j IN SELECT jobid FROM cron.job WHERE jobname = 'colab-archivos-cerrados' LOOP
    PERFORM cron.unschedule(j.jobid);
  END LOOP;
END $$;
SELECT cron.schedule('colab-archivos-cerrados', '*/5 * * * *',
  $$UPDATE storage.buckets SET public = false WHERE id IN ('employee-cvs', 'colab-cursos-pdfs', 'employee-document-images', 'colab-expediente-docs') AND public$$);

-- El historial de Colaboradores sólo lo lee quien puede ver Colaboradores.
DROP POLICY IF EXISTS "auth_can_read_historial" ON public.colab_historial;
DROP POLICY IF EXISTS "colab_historial: leen quienes ven Colaboradores" ON public.colab_historial;
CREATE POLICY "colab_historial: leen quienes ven Colaboradores" ON public.colab_historial
  FOR SELECT TO authenticated USING ((SELECT public.colab_puede_ver()));

-- 2. Bitácora de consultas --------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.colab_bitacora (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  creado_en     timestamptz NOT NULL DEFAULT now(),
  user_id       uuid,
  email         text,
  nombre        text,
  accion        text NOT NULL,
  num_empleado  text,
  detalle       jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip            text,
  navegador     text,
  CONSTRAINT colab_bitacora_accion_chk CHECK (accion IN
    ('entrar', 'buscar', 'ficha', 'documento', 'descargar', 'imprimir', 'tabla', 'organigrama'))
);
COMMENT ON TABLE public.colab_bitacora IS 'Quién consultó qué en Colaboradores. Sólo se escribe con colab_bitacora_registrar() y nadie la edita ni la borra.';
CREATE INDEX IF NOT EXISTS colab_bitacora_fecha_idx ON public.colab_bitacora (creado_en DESC);
CREATE INDEX IF NOT EXISTS colab_bitacora_usuario_idx ON public.colab_bitacora (user_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS colab_bitacora_num_idx ON public.colab_bitacora (num_empleado, creado_en DESC);

-- Sin reglas: nadie la lee ni la escribe directo, sólo por las funciones de abajo.
ALTER TABLE public.colab_bitacora ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.colab_bitacora FROM anon, authenticated;

-- Nadie la edita ni la borra, ni con la llave de servicio.
CREATE OR REPLACE FUNCTION public._colab_bitacora_intocable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'La bitácora de Colaboradores no se puede modificar ni borrar.' USING ERRCODE = '42501';
END;
$$;
DROP TRIGGER IF EXISTS colab_bitacora_intocable ON public.colab_bitacora;
CREATE TRIGGER colab_bitacora_intocable BEFORE UPDATE OR DELETE ON public.colab_bitacora
  FOR EACH ROW EXECUTE FUNCTION public._colab_bitacora_intocable();
DROP TRIGGER IF EXISTS colab_bitacora_sin_vaciar ON public.colab_bitacora;
CREATE TRIGGER colab_bitacora_sin_vaciar BEFORE TRUNCATE ON public.colab_bitacora
  FOR EACH STATEMENT EXECUTE FUNCTION public._colab_bitacora_intocable();

-- Anotar: la base pone quién, cuándo, la IP y el navegador.
CREATE OR REPLACE FUNCTION public.colab_bitacora_registrar(p_accion text, p_num text DEFAULT NULL, p_detalle jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_h   jsonb;
  v_u   record;
BEGIN
  IF v_uid IS NULL THEN RETURN; END IF;
  IF p_accion IS NULL OR p_accion NOT IN ('entrar', 'buscar', 'ficha', 'documento', 'descargar', 'imprimir', 'tabla', 'organigrama') THEN
    RAISE EXCEPTION 'Acción de bitácora no válida' USING ERRCODE = '22023';
  END IF;
  BEGIN v_h := nullif(current_setting('request.headers', true), '')::jsonb; EXCEPTION WHEN others THEN v_h := NULL; END;
  SELECT u.email, coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), nullif(btrim(u.raw_user_meta_data->>'name'), '')) AS nombre
    INTO v_u FROM auth.users u WHERE u.id = v_uid;
  INSERT INTO public.colab_bitacora (user_id, email, nombre, accion, num_empleado, detalle, ip, navegador)
  VALUES (v_uid, v_u.email, v_u.nombre, p_accion,
          left(nullif(btrim(p_num), ''), 40),
          CASE WHEN p_detalle IS NULL OR jsonb_typeof(p_detalle) <> 'object' OR length(p_detalle::text) > 4000 THEN '{}'::jsonb ELSE p_detalle END,
          left(coalesce(v_h->>'cf-connecting-ip', split_part(v_h->>'x-forwarded-for', ',', 1), v_h->>'x-real-ip'), 64),
          left(v_h->>'user-agent', 300));
END;
$$;
REVOKE ALL ON FUNCTION public.colab_bitacora_registrar(text, text, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.colab_bitacora_registrar(text, text, jsonb) TO authenticated;

-- Superadministrador (como en el inicio de sesión: OPERACIONES y user_roles).
CREATE OR REPLACE FUNCTION public.colab_bitacora_es_superadmin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
         EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid() AND lower(ur.role) = 'superadmin')
      OR EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                  WHERE ua.usuario_id = auth.uid() AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO' AND lower(ua.rol) = 'superadmin'));
$$;
REVOKE ALL ON FUNCTION public.colab_bitacora_es_superadmin() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.colab_bitacora_es_superadmin() TO authenticated;

-- Consultar: sólo superadministradores. Filtros opcionales; lo más reciente primero.
CREATE OR REPLACE FUNCTION public.colab_bitacora_consultar(
    p_desde timestamptz DEFAULT NULL, p_hasta timestamptz DEFAULT NULL,
    p_usuario text DEFAULT NULL, p_num text DEFAULT NULL, p_accion text DEFAULT NULL, p_limite int DEFAULT 1000)
RETURNS TABLE (id bigint, creado_en timestamptz, email text, nombre text, accion text, num_empleado text,
               colaborador text, detalle jsonb, ip text, navegador text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.colab_bitacora_es_superadmin() THEN
    RAISE EXCEPTION 'Sólo un superadministrador puede ver la bitácora de Colaboradores.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT b.id, b.creado_en, b.email, b.nombre, b.accion, b.num_empleado,
         (SELECT nullif(btrim(a."Nombre"), '') FROM public.agenda_2026 a WHERE btrim(a."No. Empleado") = b.num_empleado LIMIT 1),
         b.detalle, b.ip, b.navegador
    FROM public.colab_bitacora b
   WHERE (p_desde IS NULL OR b.creado_en >= p_desde)
     AND (p_hasta IS NULL OR b.creado_en < p_hasta)
     AND (nullif(btrim(p_usuario), '') IS NULL OR b.email ILIKE '%' || btrim(p_usuario) || '%' OR b.nombre ILIKE '%' || btrim(p_usuario) || '%')
     AND (nullif(btrim(p_num), '') IS NULL OR b.num_empleado = btrim(p_num))
     AND (nullif(btrim(p_accion), '') IS NULL OR b.accion = btrim(p_accion))
   ORDER BY b.creado_en DESC, b.id DESC
   LIMIT least(greatest(coalesce(p_limite, 1000), 1), 5000);
END;
$$;
REVOKE ALL ON FUNCTION public.colab_bitacora_consultar(timestamptz, timestamptz, text, text, text, int) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.colab_bitacora_consultar(timestamptz, timestamptz, text, text, text, int) TO authenticated;

COMMIT;
