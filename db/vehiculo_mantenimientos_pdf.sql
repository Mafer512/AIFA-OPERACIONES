-- ============================================================
-- Catálogo de Vehículos — PDF en "Mantenimientos realizados"
-- Coordinación de Auditoría · Dirección de Operación · AIFA
--
-- Un solo lugar para los mantenimientos realizados: la tabla de siempre
-- (public.vehiculo_mantenimientos: fecha, tipo, descripción, km, costo,
-- taller…) ahora también guarda su PDF. La columna "Mant. realizados" del
-- catálogo, la ficha del vehículo y el botón "Mantenimientos" leen de aquí.
--
-- Los PDF que ya se subieron como "mantenimiento realizado" en
-- vehiculo_documentos se pasan aquí (con su fecha, PDF y notas) para que no
-- haya dos historiales. Verificación vehicular y mantenimientos programados
-- siguen en vehiculo_documentos.
--
-- Requiere db/create_vehiculo_mantenimientos.sql y db/vehiculo_documentos.sql.
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================

BEGIN;

ALTER TABLE public.vehiculo_mantenimientos
    ADD COLUMN IF NOT EXISTS pdf_path   TEXT,
    ADD COLUMN IF NOT EXISTS pdf_nombre TEXT;

ALTER TABLE public.vehiculo_mantenimientos DROP CONSTRAINT IF EXISTS veh_mant_pdf_path_chk;
ALTER TABLE public.vehiculo_mantenimientos ADD CONSTRAINT veh_mant_pdf_path_chk
    CHECK (pdf_path IS NULL OR pdf_path ~ '^documentos/[0-9a-f-]{36}/mant_realizado/[A-Za-z0-9._-]{1,200}\.pdf$');
ALTER TABLE public.vehiculo_mantenimientos DROP CONSTRAINT IF EXISTS veh_mant_pdf_nombre_chk;
ALTER TABLE public.vehiculo_mantenimientos ADD CONSTRAINT veh_mant_pdf_nombre_chk
    CHECK (pdf_nombre IS NULL OR length(pdf_nombre) <= 200);

COMMENT ON COLUMN public.vehiculo_mantenimientos.pdf_path IS
    'PDF del mantenimiento en el bucket privado vehiculos-resguardos (documentos/<vehículo>/mant_realizado/…).';

-- Pasar los "mantenimientos realizados" que se subieron como documento.
INSERT INTO public.vehiculo_mantenimientos
    (vehiculo_id, fecha, tipo, descripcion, responsable, pdf_path, pdf_nombre, created_at, created_by)
SELECT d.vehiculo_id, d.fecha, 'Preventivo',
       coalesce(nullif(btrim(d.notas), ''), 'Mantenimiento (ver PDF adjunto)'),
       d.creado_por, d.pdf_path, d.pdf_nombre, d.created_at, d.created_by
FROM public.vehiculo_documentos d
WHERE d.tipo = 'mant_realizado'
  AND NOT EXISTS (SELECT 1 FROM public.vehiculo_mantenimientos m WHERE m.pdf_path = d.pdf_path);

DELETE FROM public.vehiculo_documentos d
WHERE d.tipo = 'mant_realizado'
  AND EXISTS (SELECT 1 FROM public.vehiculo_mantenimientos m WHERE m.pdf_path = d.pdf_path);

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT count(*) FILTER (WHERE pdf_path IS NOT NULL) AS con_pdf, count(*) FROM public.vehiculo_mantenimientos;
-- SELECT tipo, count(*) FROM public.vehiculo_documentos GROUP BY tipo;
