-- ============================================================
-- Catálogo de Vehículos — "Cambio de neumáticos" y PDF corregible
-- Coordinación de Auditoría · Dirección de Operación · AIFA
--
-- 1. La tercera columna ahora es "Cambio de neumáticos" (fecha + PDF, con
--    historial) en lugar de "Mantenimientos programados". Los programados
--    que ya existan se quedan guardados; solo dejan de mostrarse.
-- 2. Si se subió un PDF equivocado, se puede quitar o reemplazar sin borrar
--    el registro: el PDF deja de ser obligatorio a nivel base (la página lo
--    sigue pidiendo al registrar una verificación o un cambio de neumáticos).
--
-- Requiere db/vehiculo_documentos.sql. Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================

BEGIN;

ALTER TABLE public.vehiculo_documentos DROP CONSTRAINT IF EXISTS veh_docs_tipo_chk;
ALTER TABLE public.vehiculo_documentos ADD CONSTRAINT veh_docs_tipo_chk
    CHECK (tipo IN ('mant_realizado', 'verificacion', 'mant_programado', 'neumaticos'));

ALTER TABLE public.vehiculo_documentos DROP CONSTRAINT IF EXISTS veh_docs_path_chk;
ALTER TABLE public.vehiculo_documentos ADD CONSTRAINT veh_docs_path_chk
    CHECK (pdf_path IS NULL OR pdf_path ~ '^documentos/[0-9a-f-]{36}/(mant_realizado|verificacion|mant_programado|neumaticos)/[A-Za-z0-9._-]{1,200}\.pdf$');

-- El PDF se puede quitar si se subió por error (el registro se queda).
ALTER TABLE public.vehiculo_documentos DROP CONSTRAINT IF EXISTS veh_docs_pdf_chk;

COMMENT ON TABLE public.vehiculo_documentos IS
    'Catálogo de vehículos: PDF y fecha de verificaciones vehiculares y cambios de neumáticos (y programados anteriores).';

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT tipo, count(*), count(pdf_path) AS con_pdf FROM public.vehiculo_documentos GROUP BY tipo;
