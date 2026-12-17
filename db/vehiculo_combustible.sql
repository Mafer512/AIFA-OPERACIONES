-- ============================================================
-- Catálogo de Vehículos — Combustible: tickets de carga por vehículo
-- Coordinación de Auditoría · Dirección de Operación · AIFA
--
-- Cada carga guarda fecha, litros, importe, kilometraje y cómo quedó el
-- tanque, con su ticket (foto o PDF). Con eso el módulo calcula el
-- historial, el rendimiento y cuánto combustible tendría el vehículo
-- (es una estimación: no lee el tablero).
--
-- Mismos permisos que el resto del catálogo: lectura con acceso a
-- 'coord-auditoria'; escritura admin/superadmin. Los tickets van a un
-- bucket PRIVADO nuevo y se abren con URL firmada.
--
-- Sólo agrega; no cambia nada de lo que ya existe. Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================

BEGIN;

-- 1. Litros que le caben al tanque (se captura una vez por vehículo)
ALTER TABLE public.catalogo_vehiculos ADD COLUMN IF NOT EXISTS tanque_litros NUMERIC(6,1);
ALTER TABLE public.catalogo_vehiculos DROP CONSTRAINT IF EXISTS veh_tanque_chk;
ALTER TABLE public.catalogo_vehiculos ADD CONSTRAINT veh_tanque_chk
    CHECK (tanque_litros IS NULL OR tanque_litros BETWEEN 3 AND 2000);
COMMENT ON COLUMN public.catalogo_vehiculos.tanque_litros IS
    'Capacidad del tanque en litros; con ella se estima el nivel de combustible.';

-- 2. Las cargas
CREATE TABLE IF NOT EXISTS public.vehiculo_cargas (
    id              UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    vehiculo_id     UUID NOT NULL REFERENCES public.catalogo_vehiculos(id) ON DELETE CASCADE,
    fecha           DATE NOT NULL,
    litros          NUMERIC(7,2) NOT NULL,
    importe         NUMERIC(10,2) NOT NULL,
    kilometraje     INTEGER,
    nivel           SMALLINT,          -- cómo quedó el tanque: 25, 50, 75 o 100 %; NULL = no se sabe
    producto        TEXT,
    estacion        TEXT,
    folio           TEXT,
    notas           TEXT,
    archivo_path    TEXT NOT NULL,
    archivo_nombre  TEXT,
    creado_por      TEXT,
    created_at      TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    created_by      UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,

    CONSTRAINT veh_cargas_fecha_chk    CHECK (fecha BETWEEN DATE '2000-01-01' AND DATE '2100-12-31'),
    CONSTRAINT veh_cargas_litros_chk   CHECK (litros > 0 AND litros <= 2000),
    CONSTRAINT veh_cargas_importe_chk  CHECK (importe > 0 AND importe <= 200000),
    CONSTRAINT veh_cargas_km_chk       CHECK (kilometraje IS NULL OR kilometraje BETWEEN 0 AND 5000000),
    CONSTRAINT veh_cargas_nivel_chk    CHECK (nivel IS NULL OR nivel IN (25, 50, 75, 100)),
    CONSTRAINT veh_cargas_producto_chk CHECK (producto IS NULL OR producto IN ('Diesel', 'Magna', 'Premium')),
    CONSTRAINT veh_cargas_textos_chk   CHECK (
        coalesce(length(estacion), 0) <= 120 AND coalesce(length(folio), 0) <= 60
        AND coalesce(length(notas), 0) <= 300 AND coalesce(length(archivo_nombre), 0) <= 200
        AND coalesce(length(creado_por), 0) <= 120),
    -- El ticket tiene que estar en la carpeta de ese mismo vehículo.
    CONSTRAINT veh_cargas_archivo_chk  CHECK (
        archivo_path ~ '^cargas/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,200}\.(pdf|jpg)$'
        AND starts_with(archivo_path, 'cargas/' || vehiculo_id::text || '/'))
);

CREATE INDEX IF NOT EXISTS idx_veh_cargas_vehiculo ON public.vehiculo_cargas (vehiculo_id, fecha DESC);
CREATE INDEX IF NOT EXISTS idx_veh_cargas_created_by ON public.vehiculo_cargas (created_by);

COMMENT ON TABLE public.vehiculo_cargas IS
    'Catálogo de vehículos: cargas de combustible con su ticket (foto o PDF).';

-- 3. Quién ve y quién captura
ALTER TABLE public.vehiculo_cargas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "veh_cargas_select" ON public.vehiculo_cargas;
CREATE POLICY "veh_cargas_select"
    ON public.vehiculo_cargas FOR SELECT TO authenticated
    USING ((SELECT public.user_can_access_section('coord-auditoria')));

DROP POLICY IF EXISTS "veh_cargas_insert" ON public.vehiculo_cargas;
CREATE POLICY "veh_cargas_insert"
    ON public.vehiculo_cargas FOR INSERT TO authenticated
    WITH CHECK (EXISTS (SELECT 1 FROM public.user_roles
                        WHERE user_id = (SELECT auth.uid()) AND role IN ('admin', 'superadmin')));

DROP POLICY IF EXISTS "veh_cargas_update" ON public.vehiculo_cargas;
CREATE POLICY "veh_cargas_update"
    ON public.vehiculo_cargas FOR UPDATE TO authenticated
    USING (EXISTS (SELECT 1 FROM public.user_roles
                   WHERE user_id = (SELECT auth.uid()) AND role IN ('admin', 'superadmin')))
    WITH CHECK (EXISTS (SELECT 1 FROM public.user_roles
                        WHERE user_id = (SELECT auth.uid()) AND role IN ('admin', 'superadmin')));

DROP POLICY IF EXISTS "veh_cargas_delete" ON public.vehiculo_cargas;
CREATE POLICY "veh_cargas_delete"
    ON public.vehiculo_cargas FOR DELETE TO authenticated
    USING (EXISTS (SELECT 1 FROM public.user_roles
                   WHERE user_id = (SELECT auth.uid()) AND role IN ('admin', 'superadmin')));

REVOKE ALL ON public.vehiculo_cargas FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehiculo_cargas TO authenticated;

-- 4. Bucket privado para los tickets (PDF, o foto que la página convierte a JPG)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('vehiculos-combustible', 'vehiculos-combustible', false, 10485760,
        ARRAY['application/pdf', 'image/jpeg'])
ON CONFLICT (id) DO UPDATE
    SET public = false,
        file_size_limit = EXCLUDED.file_size_limit,
        allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "veh_combustible_select" ON storage.objects;
CREATE POLICY "veh_combustible_select"
    ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'vehiculos-combustible' AND public.user_can_access_section('coord-auditoria'));

DROP POLICY IF EXISTS "veh_combustible_insert" ON storage.objects;
CREATE POLICY "veh_combustible_insert"
    ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'vehiculos-combustible'
        AND name ~ '^cargas/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,200}\.(pdf|jpg)$'
        AND EXISTS (SELECT 1 FROM public.user_roles
                    WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')));

DROP POLICY IF EXISTS "veh_combustible_delete" ON storage.objects;
CREATE POLICY "veh_combustible_delete"
    ON storage.objects FOR DELETE TO authenticated
    USING (
        bucket_id = 'vehiculos-combustible'
        AND EXISTS (SELECT 1 FROM public.user_roles
                    WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')));

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Verificación (sólo cuenta):
-- SELECT count(*) FROM public.vehiculo_cargas;
-- SELECT id, public FROM storage.buckets WHERE id = 'vehiculos-combustible';
