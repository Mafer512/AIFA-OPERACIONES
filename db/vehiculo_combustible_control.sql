-- ============================================================
-- Catálogo de Vehículos — Combustible: candados contra el mal uso
-- Se corre DESPUÉS de db/vehiculo_combustible.sql.
--
--  · Cada carga lleva kilometraje y foto del tablero (o el motivo por el
--    que no se pudo: el tablero no funciona).
--  · Nada se borra: un ticket se corrige o se anula con motivo, y la base
--    guarda quién, cuándo, por qué y qué decía antes.
--  · Quién capturó y cuándo lo pone la base, no la página.
--  · Las fotos y los PDF que ya se usaron no se pueden borrar ni reemplazar.
--  · Un vehículo con tickets no se puede eliminar del catálogo; se da de baja.
--
-- Los tickets que ya existan se conservan. Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================

BEGIN;

-- 1. Lo que se agrega a cada carga
ALTER TABLE public.vehiculo_cargas
    ADD COLUMN IF NOT EXISTS tablero_path    TEXT,
    ADD COLUMN IF NOT EXISTS sin_tablero     TEXT,          -- por qué no hay foto del tablero
    ADD COLUMN IF NOT EXISTS archivo_huella  TEXT,          -- SHA-256 del archivo original: delata una foto repetida
    ADD COLUMN IF NOT EXISTS tablero_huella  TEXT,
    ADD COLUMN IF NOT EXISTS estado_vehiculo TEXT,          -- cómo estaba el vehículo al capturar (lo pone la base)
    ADD COLUMN IF NOT EXISTS cambio_motivo   TEXT,          -- sólo de paso: se va al historial
    ADD COLUMN IF NOT EXISTS anulado_motivo  TEXT,
    ADD COLUMN IF NOT EXISTS anulado_en      TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS anulado_por     TEXT;

ALTER TABLE public.vehiculo_cargas DROP CONSTRAINT IF EXISTS veh_cargas_control_chk;
ALTER TABLE public.vehiculo_cargas ADD CONSTRAINT veh_cargas_control_chk CHECK (
    (tablero_path IS NULL OR (
        tablero_path ~ '^cargas/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,200}\.jpg$'
        AND starts_with(tablero_path, 'cargas/' || vehiculo_id::text || '/')))
    AND (sin_tablero IS NULL OR length(btrim(sin_tablero)) BETWEEN 5 AND 200)
    AND (archivo_huella IS NULL OR archivo_huella ~ '^[0-9a-f]{64}$')
    AND (tablero_huella IS NULL OR tablero_huella ~ '^[0-9a-f]{64}$')
    AND (anulado_motivo IS NULL OR length(btrim(anulado_motivo)) BETWEEN 5 AND 300));

-- 2. El historial: sólo lo escribe la base
CREATE TABLE IF NOT EXISTS public.vehiculo_cargas_historial (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    carga_id        UUID,                          -- vacío cuando cambió el tanque del vehículo
    vehiculo_id     UUID NOT NULL,
    accion          TEXT NOT NULL CHECK (accion IN ('alta', 'correccion', 'anulacion', 'tanque')),
    motivo          TEXT,
    antes           JSONB,
    despues         JSONB,
    usuario_id      UUID,
    usuario_nombre  TEXT NOT NULL,
    fecha           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_veh_cargas_hist_carga ON public.vehiculo_cargas_historial (carga_id);
CREATE INDEX IF NOT EXISTS idx_veh_cargas_hist_fecha ON public.vehiculo_cargas_historial (fecha DESC);
COMMENT ON TABLE public.vehiculo_cargas_historial IS
    'Quién registró, corrigió o anuló cada ticket de combustible y qué decía antes. No se edita.';

ALTER TABLE public.vehiculo_cargas_historial ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "veh_cargas_hist_select" ON public.vehiculo_cargas_historial;
CREATE POLICY "veh_cargas_hist_select"
    ON public.vehiculo_cargas_historial FOR SELECT TO authenticated
    USING ((SELECT public.user_can_access_section('coord-auditoria')));
REVOKE ALL ON public.vehiculo_cargas_historial FROM anon, authenticated;
GRANT SELECT ON public.vehiculo_cargas_historial TO authenticated;

-- 3. El candado
CREATE OR REPLACE FUNCTION public._vehiculo_cargas_control()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_quien  TEXT;
    v_motivo TEXT;
    v_accion TEXT;
    v_quita  TEXT[] := ARRAY['cambio_motivo'];
BEGIN
    SELECT coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email, '@', 1)) INTO v_quien
      FROM auth.users u WHERE u.id = auth.uid();
    v_quien := left(coalesce(v_quien, 'Administración de la base'), 120);

    IF TG_OP = 'UPDATE' THEN
        IF OLD.anulado_en IS NOT NULL THEN
            RAISE EXCEPTION 'Este ticket ya está anulado y no se puede cambiar.';
        END IF;
        IF NEW.anulado_motivo IS NOT NULL THEN
            v_motivo := btrim(NEW.anulado_motivo);
            NEW := OLD;                       -- al anular no se toca nada más
            NEW.anulado_motivo := v_motivo;
            NEW.anulado_en := now();
            NEW.anulado_por := v_quien;
            NEW.cambio_motivo := NULL;
            INSERT INTO public.vehiculo_cargas_historial (carga_id, vehiculo_id, accion, motivo, antes, usuario_id, usuario_nombre)
            VALUES (OLD.id, OLD.vehiculo_id, 'anulacion', v_motivo, to_jsonb(OLD) - v_quita, auth.uid(), v_quien);
            RETURN NEW;
        END IF;
        v_accion := 'correccion';
        v_motivo := btrim(coalesce(NEW.cambio_motivo, ''));
        IF length(v_motivo) < 5 OR length(v_motivo) > 300 THEN
            RAISE EXCEPTION 'Escribe el motivo de la corrección.';
        END IF;
        NEW.id := OLD.id;
        NEW.vehiculo_id := OLD.vehiculo_id;
        NEW.created_at := OLD.created_at;
        NEW.created_by := OLD.created_by;
        NEW.creado_por := OLD.creado_por;
        NEW.estado_vehiculo := OLD.estado_vehiculo;
    ELSE
        v_accion := 'alta';
        NEW.created_at := now();
        NEW.created_by := auth.uid();
        NEW.creado_por := v_quien;
        NEW.anulado_motivo := NULL;
        SELECT c.estado INTO NEW.estado_vehiculo FROM public.catalogo_vehiculos c WHERE c.id = NEW.vehiculo_id;
    END IF;

    NEW.anulado_en := NULL;
    NEW.anulado_por := NULL;
    NEW.cambio_motivo := NULL;

    IF NEW.sin_tablero IS NULL AND (NEW.tablero_path IS NULL OR NEW.kilometraje IS NULL) THEN
        RAISE EXCEPTION 'Faltan el kilometraje y la foto del tablero.';
    END IF;
    IF NEW.fecha > (now() AT TIME ZONE 'America/Mexico_City')::date THEN
        RAISE EXCEPTION 'La fecha del ticket no puede ser futura.';
    END IF;

    INSERT INTO public.vehiculo_cargas_historial (carga_id, vehiculo_id, accion, motivo, antes, despues, usuario_id, usuario_nombre)
    VALUES (NEW.id, NEW.vehiculo_id, v_accion, nullif(v_motivo, ''),
            CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) - v_quita END, to_jsonb(NEW) - v_quita, auth.uid(), v_quien);
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._vehiculo_cargas_control() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vehiculo_cargas_control ON public.vehiculo_cargas;
CREATE TRIGGER trg_vehiculo_cargas_control
    BEFORE INSERT OR UPDATE ON public.vehiculo_cargas
    FOR EACH ROW EXECUTE FUNCTION public._vehiculo_cargas_control();

-- La capacidad del tanque mueve las alertas: también queda quién la cambió.
CREATE OR REPLACE FUNCTION public._vehiculo_tanque_historial()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    v_quien TEXT;
BEGIN
    SELECT coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email, '@', 1)) INTO v_quien
      FROM auth.users u WHERE u.id = auth.uid();
    INSERT INTO public.vehiculo_cargas_historial (vehiculo_id, accion, antes, despues, usuario_id, usuario_nombre)
    VALUES (NEW.id, 'tanque', jsonb_build_object('tanque_litros', OLD.tanque_litros),
            jsonb_build_object('tanque_litros', NEW.tanque_litros), auth.uid(), left(coalesce(v_quien, 'Administración de la base'), 120));
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public._vehiculo_tanque_historial() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_vehiculo_tanque_historial ON public.catalogo_vehiculos;
CREATE TRIGGER trg_vehiculo_tanque_historial
    AFTER UPDATE OF tanque_litros ON public.catalogo_vehiculos
    FOR EACH ROW WHEN (OLD.tanque_litros IS DISTINCT FROM NEW.tanque_litros)
    EXECUTE FUNCTION public._vehiculo_tanque_historial();

-- 4. Nadie borra tickets desde la página
DROP POLICY IF EXISTS "veh_cargas_delete" ON public.vehiculo_cargas;
REVOKE ALL ON public.vehiculo_cargas FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.vehiculo_cargas TO authenticated;

-- Al eliminar un vehículo se iban sus tickets; ahora primero hay que darlo de baja.
ALTER TABLE public.vehiculo_cargas DROP CONSTRAINT IF EXISTS vehiculo_cargas_vehiculo_id_fkey;
ALTER TABLE public.vehiculo_cargas ADD CONSTRAINT vehiculo_cargas_vehiculo_id_fkey
    FOREIGN KEY (vehiculo_id) REFERENCES public.catalogo_vehiculos(id) ON DELETE RESTRICT;

-- 5. Un archivo sólo se puede borrar si ningún ticket lo ha usado
--    (es lo que pasa cuando se subió la foto y el guardado falló).
CREATE OR REPLACE FUNCTION public._vehiculo_combustible_archivo_usado(p_ruta TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT EXISTS (SELECT 1 FROM public.vehiculo_cargas c WHERE p_ruta IN (c.archivo_path, c.tablero_path))
        OR EXISTS (SELECT 1 FROM public.vehiculo_cargas_historial h
                    WHERE p_ruta IN (h.antes ->> 'archivo_path', h.antes ->> 'tablero_path'));
$$;
REVOKE ALL ON FUNCTION public._vehiculo_combustible_archivo_usado(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._vehiculo_combustible_archivo_usado(TEXT) TO authenticated;

DROP POLICY IF EXISTS "veh_combustible_delete" ON storage.objects;
CREATE POLICY "veh_combustible_delete"
    ON storage.objects FOR DELETE TO authenticated
    USING (
        bucket_id = 'vehiculos-combustible'
        AND EXISTS (SELECT 1 FROM public.user_roles
                    WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin'))
        AND NOT public._vehiculo_combustible_archivo_usado(name));

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Verificación (sólo cuenta):
-- SELECT accion, count(*) FROM public.vehiculo_cargas_historial GROUP BY accion;
