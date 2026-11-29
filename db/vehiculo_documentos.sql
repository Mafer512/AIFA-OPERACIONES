-- ============================================================
-- Catálogo de Vehículos — Mantenimientos realizados, verificación
-- vehicular y mantenimientos programados (PDF + fecha, con historial)
-- Coordinación de Auditoría · Dirección de Operación · AIFA
--
-- Cada vehículo puede tener varios registros por rubro; la tabla del
-- catálogo muestra el más reciente (o el próximo programado) y abre el
-- historial completo. Mismos permisos que el resto del catálogo:
-- lectura con acceso a 'coord-auditoria', escritura admin/superadmin.
--
-- Los PDF van al bucket privado 'vehiculos-resguardos' (ya existe,
-- db/add_resguardo_pdf.sql: solo PDF, 10 MB, sube un admin), en
-- documentos/<vehículo>/<rubro>/… y se abren con URL firmada.
--
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.vehiculo_documentos (
    id           UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    vehiculo_id  UUID NOT NULL REFERENCES public.catalogo_vehiculos(id) ON DELETE CASCADE,
    tipo         TEXT NOT NULL,
    fecha        DATE NOT NULL,
    pdf_path     TEXT,
    pdf_nombre   TEXT,
    notas        TEXT,
    creado_por   TEXT,
    created_at   TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    created_by   UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,

    CONSTRAINT veh_docs_tipo_chk   CHECK (tipo IN ('mant_realizado', 'verificacion', 'mant_programado')),
    -- Realizados y verificaciones llevan su PDF; un programado puede registrarse sin él.
    CONSTRAINT veh_docs_pdf_chk    CHECK (tipo = 'mant_programado' OR pdf_path IS NOT NULL),
    CONSTRAINT veh_docs_path_chk   CHECK (pdf_path IS NULL OR pdf_path ~ '^documentos/[0-9a-f-]{36}/(mant_realizado|verificacion|mant_programado)/[A-Za-z0-9._-]{1,200}\.pdf$'),
    CONSTRAINT veh_docs_nombre_chk CHECK (pdf_nombre IS NULL OR length(pdf_nombre) <= 200),
    CONSTRAINT veh_docs_notas_chk  CHECK (notas IS NULL OR length(notas) <= 300),
    CONSTRAINT veh_docs_fecha_chk  CHECK (fecha BETWEEN DATE '2000-01-01' AND DATE '2100-12-31')
);

CREATE INDEX IF NOT EXISTS idx_veh_docs_vehiculo
    ON public.vehiculo_documentos (vehiculo_id, tipo, fecha DESC);

COMMENT ON TABLE public.vehiculo_documentos IS
    'Catálogo de vehículos: PDF y fecha de mantenimientos realizados, verificaciones y mantenimientos programados.';

-- ── Row Level Security ───────────────────────────────────────
ALTER TABLE public.vehiculo_documentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "veh_docs_select" ON public.vehiculo_documentos;
CREATE POLICY "veh_docs_select"
    ON public.vehiculo_documentos FOR SELECT TO authenticated
    USING (public.user_can_access_section('coord-auditoria'));

DROP POLICY IF EXISTS "veh_docs_insert" ON public.vehiculo_documentos;
CREATE POLICY "veh_docs_insert"
    ON public.vehiculo_documentos FOR INSERT TO authenticated
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM public.user_roles
            WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')
        )
    );

DROP POLICY IF EXISTS "veh_docs_update" ON public.vehiculo_documentos;
CREATE POLICY "veh_docs_update"
    ON public.vehiculo_documentos FOR UPDATE TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.user_roles
            WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')
        )
    );

DROP POLICY IF EXISTS "veh_docs_delete" ON public.vehiculo_documentos;
CREATE POLICY "veh_docs_delete"
    ON public.vehiculo_documentos FOR DELETE TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.user_roles
            WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')
        )
    );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.vehiculo_documentos TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT tipo, count(*) FROM public.vehiculo_documentos GROUP BY tipo;
