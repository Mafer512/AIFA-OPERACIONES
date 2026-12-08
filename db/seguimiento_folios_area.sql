-- ============================================================================
-- SEGUIMIENTO · Folios por subdirección (SSO-001, SI-014, DO-003…)
--
-- Antes cada tarea tenía un folio general (SEG-0001, SEG-0002…). Ahora cada
-- subdirección lleva su propia numeración, consecutiva, con sus iniciales:
--
--   DO  Dirección (staff)          SSO Seguridad Operacional
--   SSA Seguridad de la Aviación   SSC Servicios Conexos
--   SI  Ingeniería                 SGE Gestión Energética
--
--   · seguimiento_tareas.folio_area  → el número dentro de su subdirección.
--   · seguimiento_folios             → el último número usado de cada una.
--   · Lo asigna la base al crear la tarea (dos personas creando a la vez no
--     reciben el mismo número). No se edita a mano.
--   · Si una tarea se pasa a otra subdirección, toma el siguiente folio de la
--     nueva (el anterior queda en el Historial).
--   · Las tareas que ya existen se numeran en el orden en que se crearon.
--   · El folio general (SEG-0001) se conserva por dentro y sigue sirviendo
--     para buscar.
--
-- Requiere db/create_seguimiento.sql. Si ya se corrió
-- db/seguimiento_auditoria.sql, el Historial también guarda el folio nuevo
-- (si se corre después, vuelve a correr este archivo para que lo guarde).
-- Es idempotente y no borra nada. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. El número dentro de la subdirección -------------------------------------
ALTER TABLE public.seguimiento_tareas ADD COLUMN IF NOT EXISTS folio_area integer;

COMMENT ON COLUMN public.seguimiento_tareas.folio_area IS
  'Folio consecutivo dentro de su subdirección: SSO-001 es subdireccion = SSO y folio_area = 1.';

CREATE TABLE IF NOT EXISTS public.seguimiento_folios (
  subdireccion text PRIMARY KEY,
  ultimo       integer NOT NULL DEFAULT 0
);
COMMENT ON TABLE public.seguimiento_folios IS 'Último folio usado en cada subdirección (lo lleva la base).';
ALTER TABLE public.seguimiento_folios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.seguimiento_folios FROM anon, authenticated;

-- El texto del folio: SSO-001 … SSO-999, SSO-1000…
CREATE OR REPLACE FUNCTION public.seguimiento_folio_texto(p_subdireccion text, p_n integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN p_subdireccion IS NULL OR p_n IS NULL THEN NULL
              ELSE p_subdireccion || '-' || CASE WHEN p_n < 1000 THEN lpad(p_n::text, 3, '0') ELSE p_n::text END END;
$$;

-- 2. Numerar las que ya existen (en el orden en que se crearon) ----------------
-- Sin disparadores mientras tanto: no cambia «actualizado_en» ni llena el
-- Historial con un renglón por tarea.
ALTER TABLE public.seguimiento_tareas DISABLE TRIGGER USER;

WITH n AS (
  SELECT t.id,
         coalesce((SELECT max(x.folio_area) FROM public.seguimiento_tareas x WHERE x.subdireccion = t.subdireccion), 0)
         + row_number() OVER (PARTITION BY t.subdireccion ORDER BY t.creado_en, t.folio) AS k
  FROM public.seguimiento_tareas t
  WHERE t.folio_area IS NULL
)
UPDATE public.seguimiento_tareas t SET folio_area = n.k FROM n WHERE n.id = t.id;

ALTER TABLE public.seguimiento_tareas ENABLE TRIGGER USER;

CREATE UNIQUE INDEX IF NOT EXISTS ux_seguimiento_tareas_folio_area
  ON public.seguimiento_tareas (subdireccion, folio_area);

INSERT INTO public.seguimiento_folios (subdireccion, ultimo)
SELECT subdireccion, max(folio_area) FROM public.seguimiento_tareas GROUP BY subdireccion
ON CONFLICT (subdireccion) DO UPDATE SET ultimo = GREATEST(public.seguimiento_folios.ultimo, EXCLUDED.ultimo);

-- 3. La base asigna el folio -----------------------------------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_folio_area()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT'
     OR NEW.subdireccion IS DISTINCT FROM OLD.subdireccion
     OR NEW.folio_area IS NULL THEN
    -- El siguiente de su subdirección; el renglón queda bloqueado hasta terminar,
    -- así que dos altas al mismo tiempo no comparten número.
    INSERT INTO public.seguimiento_folios AS f (subdireccion, ultimo)
    VALUES (NEW.subdireccion, 1)
    ON CONFLICT (subdireccion) DO UPDATE SET ultimo = f.ultimo + 1
    RETURNING ultimo INTO NEW.folio_area;
  ELSIF NEW.folio_area IS DISTINCT FROM OLD.folio_area THEN
    -- El folio no se cambia a mano.
    NEW.folio_area := OLD.folio_area;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._seguimiento_folio_area() FROM public;

DROP TRIGGER IF EXISTS trg_seguimiento_folio_area ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_folio_area
BEFORE INSERT OR UPDATE ON public.seguimiento_tareas
FOR EACH ROW EXECUTE FUNCTION public._seguimiento_folio_area();

-- 4. Historial (si ya existe): que guarde el folio nuevo ------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_auditoria_folio()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.folio_clave IS NULL THEN
    SELECT public.seguimiento_folio_texto(t.subdireccion, t.folio_area) INTO NEW.folio_clave
    FROM public.seguimiento_tareas t WHERE t.id = NEW.tarea_id;
    -- Eliminada: el folio viene en la foto de cómo estaba.
    IF NEW.folio_clave IS NULL AND NEW.foto IS NOT NULL THEN
      NEW.folio_clave := public.seguimiento_folio_texto(NEW.foto ->> 'subdireccion', (NEW.foto ->> 'folio_area')::integer);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._seguimiento_auditoria_folio() FROM public;

DO $do$
BEGIN
  IF to_regclass('public.seguimiento_auditoria') IS NOT NULL THEN
    ALTER TABLE public.seguimiento_auditoria ADD COLUMN IF NOT EXISTS folio_clave text;
    EXECUTE 'DROP TRIGGER IF EXISTS trg_seguimiento_auditoria_folio ON public.seguimiento_auditoria';
    EXECUTE 'CREATE TRIGGER trg_seguimiento_auditoria_folio BEFORE INSERT ON public.seguimiento_auditoria '
         || 'FOR EACH ROW EXECUTE FUNCTION public._seguimiento_auditoria_folio()';
    -- Lo que ya estaba en el Historial, con el folio actual de su tarea.
    UPDATE public.seguimiento_auditoria x
       SET folio_clave = public.seguimiento_folio_texto(t.subdireccion, t.folio_area)
      FROM public.seguimiento_tareas t
     WHERE x.folio_clave IS NULL AND t.id = x.tarea_id;
  END IF;
END;
$do$;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT public.seguimiento_folio_texto(subdireccion, folio_area) AS folio, titulo, creado_en
--   FROM public.seguimiento_tareas ORDER BY subdireccion, folio_area;
-- SELECT * FROM public.seguimiento_folios ORDER BY subdireccion;
