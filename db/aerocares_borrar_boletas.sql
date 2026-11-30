-- ============================================================
-- UNA SOLA VEZ (30/11/2026): borrar todas las boletas de Aerocares para
-- empezar con la boleta nueva y el folio desde 000001.
--
-- Antes de borrar se copian a ordenes_servicio_aerocares_respaldo_20261130
-- (sin acceso desde la aplicación) por si se necesita consultar alguna.
-- Sólo toca Aerocares; Aeropasillos queda igual.
--
-- Después correr db/aerocares_folios.sql.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.ordenes_servicio_aerocares_respaldo_20261130
    (LIKE public.ordenes_servicio_aerocares INCLUDING DEFAULTS);

-- El respaldo no se ve desde la aplicación (RLS sin políticas).
ALTER TABLE public.ordenes_servicio_aerocares_respaldo_20261130 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ordenes_servicio_aerocares_respaldo_20261130 FROM anon, authenticated;

INSERT INTO public.ordenes_servicio_aerocares_respaldo_20261130
SELECT * FROM public.ordenes_servicio_aerocares;

DELETE FROM public.ordenes_servicio_aerocares;

COMMIT;

-- Verificación:
-- SELECT count(*) FROM public.ordenes_servicio_aerocares;                  -- 0
-- SELECT count(*) FROM public.ordenes_servicio_aerocares_respaldo_20261130; -- las que había
