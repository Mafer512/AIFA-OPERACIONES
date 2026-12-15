-- ============================================================================
-- Gestión de contraseñas — AIFA OPERACIONES
-- ============================================================================
-- Provee:
--   1. admin_reset_user_password(p_user_id, p_new_password)
--      → admin/superadmin fija una contraseña TEMPORAL a otro usuario y marca
--        permissions.must_change_password = true (el usuario deberá cambiarla
--        al iniciar sesión). Devuelve si quedó comprobada y si algo le
--        impediría entrar (cuenta bloqueada o sin acceso a OPERACIONES).
--   2. clear_my_must_change_password()
--      → el propio usuario limpia su bandera must_change_password tras cambiar
--        su contraseña (no puede tocar user_roles de otros por RLS, por eso se
--        usa una RPC SECURITY DEFINER limitada a auth.uid()).
--
-- El cambio de contraseña PROPIO se hace en el cliente con
-- supabaseClient.auth.updateUser({ password }); no requiere RPC.
--
-- Requiere pgcrypto (crypt / gen_salt). En Supabase vive en el esquema
-- `extensions`; por eso el search_path lo incluye.
--
-- Ejecutar en el SQL Editor de Supabase DESPUÉS de db/rbac_roles_v2.sql.
-- Es idempotente: se puede volver a correr para actualizar a la versión 2.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ────────────────────────────────────────────────────────────────────────────
-- 1. admin_reset_user_password  (versión 2)
--    · Admin de cualquiera de las dos tablas de roles (user_roles o
--      usuarios_aplicaciones de OPERACIONES), igual que el inicio de sesión.
--    · Mínimo 8 caracteres y sin espacios al inicio o al final.
--    · bcrypt con costo 10, el mismo que usa Supabase Auth.
--    · Si la cuenta no estaba confirmada, la confirma (si no, no podría entrar).
--    · Comprueba que la contraseña guardada coincide y avisa al administrador
--      de lo que impediría entrar: cuenta bloqueada o sin acceso a OPERACIONES.
-- ────────────────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.admin_reset_user_password(UUID, TEXT);
CREATE OR REPLACE FUNCTION public.admin_reset_user_password(
    p_user_id      UUID,
    p_new_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    _es_admin   BOOLEAN;
    _u          RECORD;
    _verificada BOOLEAN;
    _acceso     BOOLEAN;
BEGIN
    _es_admin := auth.uid() IS NOT NULL AND (
           EXISTS (SELECT 1 FROM public.user_roles ur
                    WHERE ur.user_id = auth.uid() AND lower(ur.role) IN ('admin', 'superadmin', 'superuser'))
        OR EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua
                     JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                    WHERE ua.usuario_id = auth.uid() AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'
                      AND lower(ua.rol) IN ('admin', 'superadmin', 'superuser')));
    IF NOT _es_admin THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Acceso denegado: solo admin/superadmin puede restablecer contraseñas');
    END IF;

    IF p_new_password IS NULL OR length(p_new_password) < 8 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'La contraseña temporal debe tener al menos 8 caracteres');
    END IF;
    IF p_new_password <> btrim(p_new_password) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'La contraseña temporal no debe empezar ni terminar con espacio');
    END IF;

    SELECT id, email_confirmed_at, banned_until, deleted_at
      INTO _u
      FROM auth.users
     WHERE id = p_user_id
       FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Usuario no encontrado en auth.users');
    END IF;

    -- Fijar la nueva contraseña (bcrypt costo 10, igual que Supabase Auth) y
    -- confirmar la cuenta si no lo estaba.
    UPDATE auth.users
       SET encrypted_password = crypt(p_new_password, gen_salt('bf', 10)),
           email_confirmed_at = coalesce(email_confirmed_at, now()),
           updated_at         = now()
     WHERE id = p_user_id;

    -- Comprobar que lo guardado corresponde a la contraseña entregada.
    SELECT encrypted_password = crypt(p_new_password, encrypted_password)
      INTO _verificada
      FROM auth.users
     WHERE id = p_user_id;

    -- Marcar que debe cambiar la contraseña al iniciar sesión.
    UPDATE public.user_roles
       SET permissions = coalesce(permissions, '{}'::jsonb)
                         || jsonb_build_object('must_change_password', true)
     WHERE user_id = p_user_id;

    -- ¿Podrá entrar? El inicio de sesión exige OPERACIONES activo (o rol global).
    _acceso := EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua
                         JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                        WHERE ua.usuario_id = p_user_id AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO')
            OR EXISTS (SELECT 1 FROM public.user_roles ur
                        WHERE ur.user_id = p_user_id AND lower(ur.role) IN ('superuser', 'superadmin'));

    RETURN jsonb_build_object(
        'ok',                 true,
        'version',            2,
        'verificada',         coalesce(_verificada, false),
        'correo_confirmado',  _u.email_confirmed_at IS NULL,
        'bloqueada',          (_u.banned_until IS NOT NULL AND _u.banned_until > now()) OR _u.deleted_at IS NOT NULL,
        'acceso_operaciones', _acceso
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_reset_user_password(UUID, TEXT) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.admin_reset_user_password(UUID, TEXT) TO authenticated;

-- ────────────────────────────────────────────────────────────────────────────
-- 2. clear_my_must_change_password
-- ────────────────────────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.clear_my_must_change_password();
CREATE OR REPLACE FUNCTION public.clear_my_must_change_password()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.user_roles
       SET permissions = coalesce(permissions, '{}'::jsonb) - 'must_change_password'
     WHERE user_id = auth.uid();

    RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.clear_my_must_change_password() FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.clear_my_must_change_password() TO authenticated;
