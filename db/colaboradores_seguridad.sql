-- ============================================================================
-- COLABORADORES · Seguridad extra
--
-- 1. Sólo quien tiene Colaboradores puede LEER los datos del personal.
--    Hasta hoy la lectura de agenda_2026 estaba abierta a cualquier usuario
--    con sesión (la pantalla ocultaba el módulo, pero la base lo entregaba).
--    Ahora la base aplica la misma regla que el menú:
--      · administradores (admin / superadmin), en cualquiera de las dos
--        tablas de roles;
--      · quien tiene el módulo «colaboradores» en su lista de módulos;
--      · los roles de Colaboradores (consulta / editor) sin lista propia;
--      · los editores de Colaboradores (is_colab_editor), como antes.
--    Quien está dado de baja (permissions.estado = 'INACTIVO') no lee nada.
--    Mismo cierre para el expediente, los cursos, los documentos del
--    expediente y la vista colab_historial_plaza.
--
-- 2. Confirmar la contraseña al entrar al módulo.
--    · colab_verificar_contrasena: compara la contraseña con la de la cuenta
--      sin abrir otra sesión, registra el intento y bloquea 10 minutos tras
--      5 intentos fallidos.
--    · colab_sin_confirmar: las personas que el administrador eligió para
--      entrar sin confirmar.
--    · colab_accesos: historial de entradas (sólo lo leen administradores).
--
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ── ¿Es administrador? (ambas tablas de roles) ─────────────────────────────
CREATE OR REPLACE FUNCTION public.colab_es_admin()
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
REVOKE ALL ON FUNCTION public.colab_es_admin() FROM public;
GRANT EXECUTE ON FUNCTION public.colab_es_admin() TO authenticated;

-- ── ¿Puede ver Colaboradores? (la misma regla que el menú) ─────────────────
CREATE OR REPLACE FUNCTION public.colab_puede_ver()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rol  text;
  v_perm jsonb;
  v_secs jsonb;
  v_editor boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;

  -- Los editores de Colaboradores siempre leen lo que editan.
  IF to_regprocedure('public.is_colab_editor()') IS NOT NULL THEN
    EXECUTE 'SELECT public.is_colab_editor()' INTO v_editor;
    IF v_editor THEN RETURN true; END IF;
  END IF;

  -- Igual que el inicio de sesión: primero OPERACIONES, luego user_roles.
  SELECT lower(coalesce(ua.rol, '')), coalesce(ua.permisos, '{}'::jsonb)
    INTO v_rol, v_perm
    FROM public.usuarios_aplicaciones ua
    JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
   WHERE ua.usuario_id = auth.uid() AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'
   LIMIT 1;
  IF NOT FOUND THEN
    SELECT lower(coalesce(ur.role, '')), coalesce(ur.permissions, '{}'::jsonb)
      INTO v_rol, v_perm
      FROM public.user_roles ur
     WHERE ur.user_id = auth.uid()
     LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;

  IF v_perm ->> 'estado' = 'INACTIVO' THEN RETURN false; END IF;
  v_rol := regexp_replace(v_rol, '[^a-z0-9]', '', 'g');
  IF v_rol IN ('admin', 'superadmin', 'superuser') THEN RETURN true; END IF;

  v_secs := v_perm -> 'allowed_sections';
  IF jsonb_typeof(v_secs) = 'array' AND jsonb_array_length(v_secs) > 0 THEN
    RETURN v_secs ? 'colaboradores';
  END IF;
  -- Sin lista propia sólo entran los roles de Colaboradores (como el menú).
  RETURN v_rol IN ('colabviewer', 'colabeditor');
END;
$$;
REVOKE ALL ON FUNCTION public.colab_puede_ver() FROM public;
GRANT EXECUTE ON FUNCTION public.colab_puede_ver() TO authenticated;

-- ── 1. Lectura cerrada ──────────────────────────────────────────────────────
-- agenda_2026: se quitan TODAS las políticas de lectura (había una abierta a
-- cualquier usuario) y queda una sola. Las de escritura no se tocan.
DO $$
DECLARE p record;
BEGIN
  IF to_regclass('public.agenda_2026') IS NULL THEN RETURN; END IF;
  FOR p IN SELECT policyname FROM pg_policies
           WHERE schemaname = 'public' AND tablename = 'agenda_2026' AND cmd = 'SELECT' LOOP
    EXECUTE format('DROP POLICY %I ON public.agenda_2026', p.policyname);
  END LOOP;
  EXECUTE 'ALTER TABLE public.agenda_2026 ENABLE ROW LEVEL SECURITY';
  EXECUTE 'CREATE POLICY "agenda_2026: leen quienes tienen Colaboradores" ON public.agenda_2026
           FOR SELECT TO authenticated USING (public.colab_puede_ver())';
END $$;

-- Expediente: además, las incapacidades sólo las ven los editores (como antes).
DO $$
DECLARE p record;
BEGIN
  IF to_regclass('public.colab_expediente') IS NULL THEN RETURN; END IF;
  FOR p IN SELECT policyname FROM pg_policies
           WHERE schemaname = 'public' AND tablename = 'colab_expediente' AND cmd = 'SELECT' LOOP
    EXECUTE format('DROP POLICY %I ON public.colab_expediente', p.policyname);
  END LOOP;
  EXECUTE 'CREATE POLICY "colab_expediente_select" ON public.colab_expediente
           FOR SELECT TO authenticated
           USING (public.colab_puede_ver() AND (tipo <> ''incapacidad'' OR public.is_colab_editor()))';
END $$;

DO $$
DECLARE p record;
BEGIN
  IF to_regclass('public.colab_cursos') IS NULL THEN RETURN; END IF;
  FOR p IN SELECT policyname FROM pg_policies
           WHERE schemaname = 'public' AND tablename = 'colab_cursos' AND cmd = 'SELECT' LOOP
    EXECUTE format('DROP POLICY %I ON public.colab_cursos', p.policyname);
  END LOOP;
  EXECUTE 'CREATE POLICY "colab_cursos_select" ON public.colab_cursos
           FOR SELECT TO authenticated USING (public.colab_puede_ver())';
END $$;

-- Documentos del expediente (bucket privado).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                 AND policyname = 'colab_expediente_docs_select') THEN RETURN; END IF;
  DROP POLICY "colab_expediente_docs_select" ON storage.objects;
  CREATE POLICY "colab_expediente_docs_select"
    ON storage.objects FOR SELECT TO authenticated
    USING (
      bucket_id = 'colab-expediente-docs'
      AND public.colab_puede_ver()
      AND name ~ '^[A-Za-z0-9_-]{1,64}/(incapacidad|reconocimiento|retardo|designacion|comision)/[A-Za-z0-9_-]+\.(pdf|jpg|png)$'
      AND (name !~ '/incapacidad/' OR public.is_colab_editor())
    );
END $$;

-- La vista del historial de plaza leía agenda_2026 con permisos de su dueño:
-- ahora respeta los de quien consulta.
DO $$
BEGIN
  IF to_regclass('public.colab_historial_plaza') IS NOT NULL THEN
    EXECUTE 'ALTER VIEW public.colab_historial_plaza SET (security_invoker = true)';
  END IF;
END $$;

-- ── 2. Historial de entradas ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.colab_accesos (
  id          bigserial PRIMARY KEY,
  user_id     uuid,
  email       text,
  nombre      text,
  evento      text NOT NULL CHECK (evento IN ('entrada', 'sin_confirmar', 'fallo', 'bloqueado', 'inactividad')),
  dispositivo text,
  creado_en   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS colab_accesos_fecha_idx   ON public.colab_accesos (creado_en DESC);
CREATE INDEX IF NOT EXISTS colab_accesos_usuario_idx ON public.colab_accesos (user_id, creado_en DESC);
ALTER TABLE public.colab_accesos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "colab_accesos: leen administradores" ON public.colab_accesos;
CREATE POLICY "colab_accesos: leen administradores" ON public.colab_accesos
  FOR SELECT TO authenticated USING (public.colab_es_admin());
-- Nadie escribe directo: sólo las funciones de abajo.
REVOKE INSERT, UPDATE, DELETE ON public.colab_accesos FROM authenticated, anon;
GRANT SELECT ON public.colab_accesos TO authenticated;

-- Quién entra sin confirmar (lo elige un administrador).
CREATE TABLE IF NOT EXISTS public.colab_sin_confirmar (
  user_id      uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  otorgado_por text,
  creado_en    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.colab_sin_confirmar ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "colab_sin_confirmar: leen administradores" ON public.colab_sin_confirmar;
CREATE POLICY "colab_sin_confirmar: leen administradores" ON public.colab_sin_confirmar
  FOR SELECT TO authenticated USING (public.colab_es_admin());
REVOKE INSERT, UPDATE, DELETE ON public.colab_sin_confirmar FROM authenticated, anon;
GRANT SELECT ON public.colab_sin_confirmar TO authenticated;

-- Registra un evento con el nombre y correo de la cuenta (no los manda el navegador).
CREATE OR REPLACE FUNCTION public._colab_registrar(p_evento text, p_dispositivo text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.colab_accesos (user_id, email, nombre, evento, dispositivo)
  SELECT u.id, u.email,
         coalesce(nullif(u.raw_user_meta_data ->> 'full_name', ''), split_part(u.email, '@', 1)),
         p_evento, left(coalesce(p_dispositivo, ''), 200)
    FROM auth.users u
   WHERE u.id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public._colab_registrar(text, text) FROM public, authenticated, anon;

-- Al abrir el módulo: ¿puede verlo y debe confirmar? Si está exento, queda registrado.
CREATE OR REPLACE FUNCTION public.colab_acceso_inicio(p_dispositivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exento boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('puede_ver', false, 'exento', false);
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.colab_sin_confirmar WHERE user_id = auth.uid()) INTO v_exento;
  IF v_exento THEN PERFORM public._colab_registrar('sin_confirmar', p_dispositivo); END IF;
  RETURN jsonb_build_object('puede_ver', public.colab_puede_ver(), 'exento', v_exento);
END;
$$;
REVOKE ALL ON FUNCTION public.colab_acceso_inicio(text) FROM public;
GRANT EXECUTE ON FUNCTION public.colab_acceso_inicio(text) TO authenticated;

-- Confirmar la contraseña de la propia cuenta, sin abrir otra sesión.
CREATE OR REPLACE FUNCTION public.colab_verificar_contrasena(p_password text, p_dispositivo text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_hash   text;
  v_fallos int;
  v_ok     boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'sin_sesion');
  END IF;
  SELECT count(*) INTO v_fallos
    FROM public.colab_accesos
   WHERE user_id = auth.uid() AND evento = 'fallo' AND creado_en > now() - interval '10 minutes';
  IF v_fallos >= 5 THEN
    PERFORM public._colab_registrar('bloqueado', p_dispositivo);
    RETURN jsonb_build_object('ok', false, 'motivo', 'bloqueado', 'minutos', 10);
  END IF;

  SELECT encrypted_password INTO v_hash FROM auth.users WHERE id = auth.uid();
  v_ok := v_hash IS NOT NULL AND v_hash <> '' AND v_hash = crypt(coalesce(p_password, ''), v_hash);
  PERFORM public._colab_registrar(CASE WHEN v_ok THEN 'entrada' ELSE 'fallo' END, p_dispositivo);
  RETURN jsonb_build_object('ok', v_ok, 'motivo', CASE WHEN v_ok THEN null ELSE 'contrasena' END,
                            'restantes', CASE WHEN v_ok THEN null ELSE greatest(0, 4 - v_fallos) END);
END;
$$;
REVOKE ALL ON FUNCTION public.colab_verificar_contrasena(text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.colab_verificar_contrasena(text, text) TO authenticated;

-- Se bloqueó solo por 15 minutos sin uso (queda en el historial).
CREATE OR REPLACE FUNCTION public.colab_registrar_inactividad(p_dispositivo text DEFAULT NULL)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public._colab_registrar('inactividad', p_dispositivo);
$$;
REVOKE ALL ON FUNCTION public.colab_registrar_inactividad(text) FROM public;
GRANT EXECUTE ON FUNCTION public.colab_registrar_inactividad(text) TO authenticated;

-- El administrador marca o quita a alguien de «entra sin confirmar».
CREATE OR REPLACE FUNCTION public.colab_poner_sin_confirmar(p_user_id uuid, p_si boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.colab_es_admin() THEN
    RAISE EXCEPTION 'Sólo un administrador puede cambiar esto' USING ERRCODE = '42501';
  END IF;
  IF p_si THEN
    INSERT INTO public.colab_sin_confirmar (user_id, otorgado_por)
    SELECT p_user_id, coalesce(nullif(u.raw_user_meta_data ->> 'full_name', ''), u.email)
      FROM auth.users u WHERE u.id = auth.uid()
    ON CONFLICT (user_id) DO NOTHING;
  ELSE
    DELETE FROM public.colab_sin_confirmar WHERE user_id = p_user_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.colab_poner_sin_confirmar(uuid, boolean) FROM public;
GRANT EXECUTE ON FUNCTION public.colab_poner_sin_confirmar(uuid, boolean) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- ── Verificación ────────────────────────────────────────────────────────────
-- 1) Una sola política de lectura en agenda_2026 (la nueva):
--    SELECT policyname, cmd, qual FROM pg_policies WHERE tablename = 'agenda_2026';
-- 2) ¿Quedó alguna política que deje leer o escribir a cualquiera?
--    SELECT tablename, policyname, cmd FROM pg_policies
--     WHERE tablename IN ('agenda_2026','colab_expediente','colab_cursos') AND qual = 'true';
-- 3) Historial reciente:
--    SELECT creado_en, nombre, evento FROM public.colab_accesos ORDER BY creado_en DESC LIMIT 20;
