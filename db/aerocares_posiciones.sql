-- ============================================================
-- Abordadores Mecánicos → Catálogo → Posiciones (aerocares)
--
-- Tabla ordenada de posiciones: código (115A…), tipo y, en "datos", el resto
-- de lo que traía la tabla anterior "Posiciones Aerocares", que no se toca
-- (queda como respaldo). Se agregan 115A, 115B, 116A y 116B.
--
-- También alimenta la lista de posiciones al capturar una orden de aerocares.
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.aerocares_posiciones (
    posicion       text PRIMARY KEY,
    tipo           text,
    datos          jsonb NOT NULL DEFAULT '{}'::jsonb,
    activo         boolean NOT NULL DEFAULT true,
    creado_en      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT aerocares_pos_codigo_chk CHECK (posicion ~ '^[0-9A-Za-z -]{1,20}$'),
    CONSTRAINT aerocares_pos_tipo_chk   CHECK (tipo IS NULL OR length(tipo) <= 60),
    CONSTRAINT aerocares_pos_datos_chk  CHECK (jsonb_typeof(datos) = 'object')
);

COMMENT ON TABLE public.aerocares_posiciones IS
    'Posiciones atendidas con aerocar (Abordadores Mecánicos).';

ALTER TABLE public.aerocares_posiciones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "aerocares_pos_select" ON public.aerocares_posiciones;
CREATE POLICY "aerocares_pos_select" ON public.aerocares_posiciones
    FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "aerocares_pos_write" ON public.aerocares_posiciones;
CREATE POLICY "aerocares_pos_write" ON public.aerocares_posiciones
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')))
    WITH CHECK (EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.aerocares_posiciones TO authenticated;

-- Copiar las posiciones de la tabla anterior. Se buscan sus columnas por
-- nombre porque esa tabla se creó a mano; lo demás de cada renglón se guarda
-- en "datos" para no perder nada.
DO $$
DECLARE
    c_pos  text;
    c_tipo text;
BEGIN
    IF to_regclass('public."Posiciones Aerocares"') IS NULL THEN
        RETURN;
    END IF;
    SELECT column_name INTO c_pos FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'Posiciones Aerocares'
       AND column_name ILIKE '%posic%'
     ORDER BY ordinal_position LIMIT 1;
    IF c_pos IS NULL THEN
        -- Sin columna "posición": la primera columna de texto que no sea técnica.
        SELECT column_name INTO c_pos FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'Posiciones Aerocares'
           AND data_type IN ('text', 'character varying', 'character')
           AND column_name NOT ILIKE ALL (ARRAY['id', 'uuid', '%created%', '%updated%'])
         ORDER BY ordinal_position LIMIT 1;
    END IF;
    SELECT column_name INTO c_tipo FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'Posiciones Aerocares'
       AND column_name ILIKE '%tipo%'
     ORDER BY ordinal_position LIMIT 1;
    IF c_pos IS NULL THEN
        RAISE NOTICE 'No se reconoció la columna de posición en "Posiciones Aerocares"; no se copió.';
        RETURN;
    END IF;
    EXECUTE format($q$
        INSERT INTO public.aerocares_posiciones (posicion, tipo, datos)
        SELECT upper(btrim(t.%1$I::text)),
               %2$s,
               to_jsonb(t) - %3$L - 'id' - 'created_at' - 'updated_at' %4$s
          FROM public."Posiciones Aerocares" t
         WHERE t.%1$I IS NOT NULL
           AND btrim(t.%1$I::text) ~ '^[0-9A-Za-z -]{1,20}$'
        ON CONFLICT (posicion) DO NOTHING
    $q$,
        c_pos,
        CASE WHEN c_tipo IS NULL THEN 'NULL' ELSE format('nullif(btrim(t.%I::text), %L)', c_tipo, '') END,
        c_pos,
        CASE WHEN c_tipo IS NULL THEN '' ELSE format('- %L', c_tipo) END);
END;
$$;

-- Nuevas posiciones.
INSERT INTO public.aerocares_posiciones (posicion) VALUES
    ('115A'), ('115B'), ('116A'), ('116B')
ON CONFLICT (posicion) DO UPDATE SET activo = true;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT posicion, tipo, datos FROM public.aerocares_posiciones WHERE activo ORDER BY posicion;
