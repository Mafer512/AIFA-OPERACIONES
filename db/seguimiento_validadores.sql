-- ============================================================================
-- SEGUIMIENTO · Quién más valida las tareas (además del Director)
--
-- Hasta ahora sólo un admin de Seguimiento (el Director de Operación) daba por
-- terminada una tarea entregada. Con esto, en Seguimiento → Acceso se marca
-- «Valida» a quien también puede hacerlo: un editor con esa casilla valida
-- (o regresa) lo que se entrega en SU área, igual que el Director.
--
--   · seguimiento_acceso.puede_validar  → la casilla «Valida».
--   · seguimiento_puede_validar()       → admin, o editor con la casilla.
--   · _seguimiento_validacion()         → la regla de la base usa la función
--                                         de arriba en lugar de «sólo admin».
--
-- Lo que entrega quien no valida sigue quedando «Por validar»; un validador
-- sólo puede actuar sobre las tareas de su área (la base ya lo limita con
-- db/seguimiento_alcance_por_area.sql). Un lector nunca valida.
--
-- Requiere db/create_seguimiento.sql y db/seguimiento_validacion.sql.
-- Es idempotente y no borra nada. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. La casilla «Valida» --------------------------------------------------------
ALTER TABLE public.seguimiento_acceso ADD COLUMN IF NOT EXISTS puede_validar boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.seguimiento_acceso.puede_validar IS
  'Además del admin (Director), este editor valida o regresa las tareas entregadas de su área.';

-- 2. ¿Quien está conectado puede validar? ---------------------------------------
CREATE OR REPLACE FUNCTION public.seguimiento_puede_validar()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce((
    SELECT a.rol = 'admin' OR (a.rol = 'editor' AND a.puede_validar)
    FROM public.seguimiento_acceso a
    WHERE a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
    LIMIT 1
  ), false);
$$;

REVOKE ALL ON FUNCTION public.seguimiento_puede_validar() FROM public;
GRANT EXECUTE ON FUNCTION public.seguimiento_puede_validar() TO authenticated;

-- 3. La regla: valida el admin o quien tenga la casilla --------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_validacion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_jwt    jsonb := auth.jwt();
  -- Sin sesión (SQL Editor) o con la llave de servicio: se trata como quien valida.
  v_valida boolean := v_jwt IS NULL
                      OR coalesce(v_jwt ->> 'role', '') = 'service_role'
                      OR coalesce(public.seguimiento_puede_validar(), false);
  v_quien  text := lower(coalesce(v_jwt ->> 'email', ''));
  v_antes  text := CASE WHEN TG_OP = 'UPDATE' THEN OLD.estatus END;
BEGIN
  -- Sólo quien valida da por terminada una tarea: si alguien más la marca como
  -- completada, queda entregada y «por validar».
  IF NEW.estatus = 'completada' AND v_antes IS DISTINCT FROM 'completada' AND NOT v_valida THEN
    NEW.estatus := 'por_validar';
  END IF;

  -- Una tarea ya validada sólo la reabre quien valida.
  IF v_antes = 'completada' AND NEW.estatus <> 'completada' AND NOT v_valida THEN
    RAISE EXCEPTION 'Esta tarea ya fue validada: sólo el Director o quien valida puede reabrirla.'
      USING ERRCODE = '42501';
  END IF;

  -- Entrega: cuándo y quién (si ya traía fecha de entrega, se conserva).
  IF NEW.estatus = 'por_validar' AND v_antes IS DISTINCT FROM 'por_validar' THEN
    NEW.entregada_en  := coalesce(NEW.entregada_en, now());
    NEW.entregada_por := coalesce(nullif(btrim(NEW.entregada_por), ''), nullif(v_quien, ''));
    NEW.validada_en   := NULL;
    NEW.validada_por  := NULL;
  END IF;

  -- Validación: cuándo y quién.
  IF NEW.estatus = 'completada' AND v_antes IS DISTINCT FROM 'completada' THEN
    NEW.validada_en  := now();
    NEW.validada_por := coalesce(nullif(btrim(NEW.validada_por), ''), nullif(v_quien, ''));
  END IF;

  -- De regreso a trabajo (o cancelada): ya no hay entrega ni validación.
  IF NEW.estatus NOT IN ('por_validar', 'completada') THEN
    NEW.entregada_en  := NULL;
    NEW.entregada_por := NULL;
    NEW.validada_en   := NULL;
    NEW.validada_por  := NULL;
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;

-- Que la API vea la columna nueva sin esperar.
NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT email, nombre, rol, puede_validar FROM public.seguimiento_acceso ORDER BY rol, nombre;
-- Para marcar a alguien a mano (también se hace desde Seguimiento → Acceso):
--   UPDATE public.seguimiento_acceso SET puede_validar = true WHERE email = 'alguien@aifa.operaciones';
