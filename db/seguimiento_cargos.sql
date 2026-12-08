-- ============================================================================
-- SEGUIMIENTO · Tareas asignadas al cargo y con varios responsables
--
-- En Administración de usuarios cada persona tiene su cargo (permissions.cargo,
-- p. ej. «Gerente de Planeación y Control»). Al elegir responsable en una
-- tarea, la lista muestra el cargo y la tarea queda asignada a él:
--
--   · seguimiento_tareas.responsable         → el cargo (lo que se ve)
--   · seguimiento_tareas.responsable_nombre  → quien lo ocupa (WhatsApp, globo)
--
-- Si la persona no tiene cargo, todo sigue como antes (responsable = nombre).
--
-- Además, una tarea puede tener varios responsables: el principal sigue en
-- «responsable» (con él se agrupa y se cuenta) y los demás van en
-- «corresponsables», cada uno con la misma forma:
--   [{ "responsable": …, "responsable_nombre": …, "responsable_tel": …, "responsable_num": …, "responsable_nota": … }]
--
-- 1. Columna responsable_nombre.
-- 1b. Columna corresponsables (otros responsables, hasta 10, cada uno con su nota).
-- 1c. Columna responsable_nota (nota para el responsable principal).
-- 2. seguimiento_responsables() devuelve también el cargo de cada cuenta.
-- 3. (Opcional, al final) pasar al cargo las tareas que ya estaban asignadas.
--
-- Requiere db/create_seguimiento.sql y db/seguimiento_responsables.sql.
-- Es idempotente y no borra nada. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. Quién ocupa el cargo al que se asignó la tarea ---------------------------
ALTER TABLE public.seguimiento_tareas ADD COLUMN IF NOT EXISTS responsable_nombre text;

COMMENT ON COLUMN public.seguimiento_tareas.responsable_nombre IS
  'Con la tarea asignada a un cargo (responsable = cargo): la persona que lo ocupa.';

ALTER TABLE public.seguimiento_tareas DROP CONSTRAINT IF EXISTS seguimiento_tareas_resp_nombre_chk;
ALTER TABLE public.seguimiento_tareas ADD CONSTRAINT seguimiento_tareas_resp_nombre_chk
  CHECK (length(coalesce(responsable_nombre, '')) <= 200);

-- 1b. Otros responsables de la tarea -----------------------------------------
ALTER TABLE public.seguimiento_tareas ADD COLUMN IF NOT EXISTS corresponsables jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.seguimiento_tareas.corresponsables IS
  'Responsables además del principal: [{responsable, responsable_nombre, responsable_tel, responsable_num}].';

ALTER TABLE public.seguimiento_tareas DROP CONSTRAINT IF EXISTS seguimiento_tareas_corresp_chk;
ALTER TABLE public.seguimiento_tareas ADD CONSTRAINT seguimiento_tareas_corresp_chk
  CHECK (CASE WHEN jsonb_typeof(corresponsables) = 'array'
              THEN jsonb_array_length(corresponsables) <= 10 AND length(corresponsables::text) <= 8000
              ELSE false END);

-- 1c. Nota para el responsable principal (va en su recordatorio) -------------
ALTER TABLE public.seguimiento_tareas ADD COLUMN IF NOT EXISTS responsable_nota text;

COMMENT ON COLUMN public.seguimiento_tareas.responsable_nota IS
  'Nota para el responsable principal: lo que le toca. Se manda en su recordatorio por WhatsApp.';

ALTER TABLE public.seguimiento_tareas DROP CONSTRAINT IF EXISTS seguimiento_tareas_resp_nota_chk;
ALTER TABLE public.seguimiento_tareas ADD CONSTRAINT seguimiento_tareas_resp_nota_chk
  CHECK (length(coalesce(responsable_nota, '')) <= 400);

-- 2. Responsables sugeridos, ahora con su cargo -------------------------------
-- Cambia lo que devuelve: hay que quitar la versión anterior.
DROP FUNCTION IF EXISTS public.seguimiento_responsables();
CREATE FUNCTION public.seguimiento_responsables()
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
  ORDER BY 5 DESC, 2 NULLS LAST, 1;
$$;

REVOKE ALL ON FUNCTION public.seguimiento_responsables() FROM public;
GRANT EXECUTE ON FUNCTION public.seguimiento_responsables() TO authenticated;

COMMIT;

-- Que la API vea la columna y la función nuevas sin esperar.
NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT nombre, cargo FROM public.seguimiento_responsables() WHERE cargo IS NOT NULL;

-- ============================================================================
-- 3. OPCIONAL · Pasar al cargo las tareas que ya estaban asignadas
--
-- Córrelo DESPUÉS de capturar los cargos en Administración de usuarios. Las
-- tareas cuyo responsable es el nombre de alguien con cargo quedan asignadas
-- a su cargo (y su nombre se guarda en responsable_nombre). Las demás no se
-- tocan. Se puede volver a correr cuando captures más cargos.
--
-- Para correrlo, selecciona desde «BEGIN;» hasta «COMMIT;» y quita los «-- ».
-- ============================================================================
-- BEGIN;
-- WITH cargos AS (
--   SELECT DISTINCT ON (lower(n.nombre)) n.nombre, n.cargo
--     FROM (SELECT coalesce(nullif(btrim(p.full_name), ''),
--                           nullif(btrim(u.raw_user_meta_data ->> 'full_name'), '')) AS nombre,
--                  nullif(btrim(ur.permissions ->> 'cargo'), '') AS cargo
--             FROM auth.users u
--             JOIN public.user_roles ur ON ur.user_id = u.id
--             LEFT JOIN public.profiles p ON p.id = u.id) n
--    WHERE n.cargo IS NOT NULL AND n.nombre IS NOT NULL
--    ORDER BY lower(n.nombre)
-- )
-- UPDATE public.seguimiento_tareas t
--    SET responsable_nombre = t.responsable,
--        responsable        = c.cargo
--   FROM cargos c
--  WHERE t.responsable_nombre IS NULL
--    AND lower(btrim(t.responsable)) = lower(c.nombre);
-- COMMIT;
