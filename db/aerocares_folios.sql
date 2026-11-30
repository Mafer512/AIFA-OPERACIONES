-- ============================================================
-- Abordadores Mecánicos → Orden de Servicio Aerocares: folio consecutivo
--
-- Antes el folio siempre salía 000001: la tableta buscaba "el folio más
-- alto" ordenando texto, y un folio vacío o "AUTO" quedaba primero.
-- Ahora el folio lo lleva la base de datos:
--   · aerocares_folio_sugerido(): el siguiente número (lo que se muestra
--     en la boleta mientras se llena).
--   · Al guardar sin folio, la base le pone el siguiente (aunque dos
--     tabletas guarden al mismo tiempo no se repite).
--   · Si se escribe un folio a mano, se respeta; no puede repetirse.
--
-- Correr DESPUÉS de db/aerocares_borrar_boletas.sql (si se van a borrar).
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================

BEGIN;

-- Siguiente folio: el número más alto + 1, con 6 dígitos (000001…).
-- Volátil a propósito: así, dentro del trigger, ve lo recién guardado.
CREATE OR REPLACE FUNCTION public.aerocares_folio_sugerido()
RETURNS text
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT lpad((COALESCE(MAX(btrim(folio)::bigint), 0) + 1)::text, 6, '0')
      FROM public.ordenes_servicio_aerocares
     WHERE folio ~ '^\s*[0-9]{1,12}\s*$';
$$;

REVOKE ALL ON FUNCTION public.aerocares_folio_sugerido() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aerocares_folio_sugerido() TO authenticated;

-- Al guardar: sin folio → el siguiente; con folio numérico → a 6 dígitos.
CREATE OR REPLACE FUNCTION public.aerocares_asignar_folio()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    NEW.folio := nullif(upper(btrim(coalesce(NEW.folio, ''))), '');
    IF NEW.folio = 'AUTO' THEN
        NEW.folio := NULL;
    END IF;
    IF NEW.folio IS NULL THEN
        -- Una tableta a la vez toma número; la otra espera y toma el siguiente.
        PERFORM pg_advisory_xact_lock(hashtext('ordenes_servicio_aerocares.folio'));
        NEW.folio := public.aerocares_folio_sugerido();
    ELSIF NEW.folio ~ '^[0-9]{1,6}$' THEN
        NEW.folio := lpad(NEW.folio, 6, '0');
    ELSIF NEW.folio !~ '^[0-9A-Z-]{1,12}$' THEN
        RAISE EXCEPTION 'Folio no válido: %', NEW.folio USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_aerocares_folio ON public.ordenes_servicio_aerocares;
CREATE TRIGGER trg_aerocares_folio
    BEFORE INSERT OR UPDATE OF folio ON public.ordenes_servicio_aerocares
    FOR EACH ROW EXECUTE FUNCTION public.aerocares_asignar_folio();

-- Un folio no se repite. Si todavía hay boletas con folio repetido (no se
-- borraron), se avisa y no se crea; se puede volver a correr después.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.ordenes_servicio_aerocares
         WHERE folio IS NOT NULL
         GROUP BY folio HAVING count(*) > 1
    ) THEN
        RAISE NOTICE 'Hay folios repetidos en ordenes_servicio_aerocares; no se creó el índice único. Corre primero db/aerocares_borrar_boletas.sql.';
    ELSE
        CREATE UNIQUE INDEX IF NOT EXISTS ordenes_servicio_aerocares_folio_uq
            ON public.ordenes_servicio_aerocares (folio)
         WHERE folio IS NOT NULL;
    END IF;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT public.aerocares_folio_sugerido();   -- 000001 con la tabla vacía
