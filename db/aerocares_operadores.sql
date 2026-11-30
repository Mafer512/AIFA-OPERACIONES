-- ============================================================
-- Abordadores Mecánicos → Catálogo → Operadores Aerocares
-- Lista vigente de operadores de aerocares con su TIA.
--
-- Tabla nueva y ordenada (no. de empleado, nombre, puesto y vigencia de la
-- TIA). La tabla anterior "Operadores Aerocares" no se toca: se queda como
-- respaldo, pero la pantalla ya muestra esta.
--
-- Es idempotente: correrla de nuevo actualiza los datos de estas personas.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.aerocares_operadores (
    no_empleado   text PRIMARY KEY,
    nombre        text NOT NULL,
    puesto        text NOT NULL DEFAULT 'Operador de Vehículo Especializado',
    vigencia_tia  date,
    activo        boolean NOT NULL DEFAULT true,
    orden         integer NOT NULL DEFAULT 0,
    actualizado_en timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT aerocares_op_num_chk    CHECK (no_empleado ~ '^[0-9A-Za-z-]{1,20}$'),
    CONSTRAINT aerocares_op_nombre_chk CHECK (length(btrim(nombre)) BETWEEN 3 AND 120),
    CONSTRAINT aerocares_op_puesto_chk CHECK (length(btrim(puesto)) BETWEEN 1 AND 120)
);

COMMENT ON TABLE public.aerocares_operadores IS
    'Operadores de aerocares (Abordadores Mecánicos) con la vigencia de su TIA.';

ALTER TABLE public.aerocares_operadores ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "aerocares_op_select" ON public.aerocares_operadores;
CREATE POLICY "aerocares_op_select" ON public.aerocares_operadores
    FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "aerocares_op_write" ON public.aerocares_operadores;
CREATE POLICY "aerocares_op_write" ON public.aerocares_operadores
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')))
    WITH CHECK (EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.aerocares_operadores TO authenticated;

-- Lista vigente (noviembre 2026).
INSERT INTO public.aerocares_operadores (orden, no_empleado, nombre, puesto, vigencia_tia) VALUES
    ( 1, '1606',   'Gabriel Guadalupe Hernández Sánchez', 'Operador de Vehículo Especializado', '2027-11-26'),
    ( 2, '1706',   'Evelin Tlateshi Peña Juarez',          'Operador de Vehículo Especializado', '2028-05-23'),
    ( 3, '1677',   'Francisco Xavier López Martínez',      'Operador de Vehículo Especializado', '2028-02-28'),
    ( 4, '1304',   'Noe Chávez Sánchez',                   'Operador de Vehículo Especializado', '2028-09-29'),
    ( 5, '1486',   'Jorge Alberto Roque Ramos',            'Operador de Vehículo Especializado', '2027-06-24'),
    ( 6, '1467-2', 'José Luis Abundis Durán',              'Operador de Vehículo Especializado', '2027-06-07'),
    ( 7, '1766',   'Diego Ivan Bautista Garcia',           'Operador de Vehículo Especializado', '2028-09-25'),
    ( 8, '1812',   'Christian Yamil Sánchez Estrada',      'Operador de Vehículo Especializado', '2028-11-07'),
    ( 9, '1800',   'Eduardo Pascual Villazana Vazquez',    'Operador de Vehículo Especializado', '2028-10-24'),
    (10, '1359',   'Jesus Alfredo Mata Montoya',           'Operador de Vehículo Especializado', '2028-10-23')
ON CONFLICT (no_empleado) DO UPDATE SET
    orden          = EXCLUDED.orden,
    nombre         = EXCLUDED.nombre,
    puesto         = EXCLUDED.puesto,
    vigencia_tia   = EXCLUDED.vigencia_tia,
    activo         = true,
    actualizado_en = now();

-- La lista anterior ("Operadores Aerocares") se pasa como INACTIVA, para que
-- quede el antecedente sin que aparezca como personal vigente. Se buscan sus
-- columnas por nombre (nombre/operador y no. de empleado) porque esa tabla se
-- creó a mano.
DO $$
DECLARE
    c_nombre text;
    c_num    text;
BEGIN
    IF to_regclass('public."Operadores Aerocares"') IS NULL THEN
        RETURN;
    END IF;
    SELECT column_name INTO c_nombre FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'Operadores Aerocares'
       AND (column_name ILIKE '%operador%' OR column_name ILIKE '%nombre%')
     ORDER BY ordinal_position LIMIT 1;
    SELECT column_name INTO c_num FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'Operadores Aerocares'
       AND column_name ILIKE '%emplead%'
     ORDER BY ordinal_position LIMIT 1;
    IF c_nombre IS NULL OR c_num IS NULL THEN
        RAISE NOTICE 'No se reconocieron las columnas de "Operadores Aerocares"; la lista anterior no se copió.';
        RETURN;
    END IF;
    EXECUTE format($q$
        INSERT INTO public.aerocares_operadores (no_empleado, nombre, puesto, activo, orden)
        SELECT btrim(%1$I::text), btrim(%2$I::text), 'Operador', false, 1000
          FROM public."Operadores Aerocares"
         WHERE %1$I IS NOT NULL
           AND btrim(%1$I::text) ~ '^[0-9A-Za-z-]{1,20}$'
           AND length(btrim(coalesce(%2$I::text, ''))) BETWEEN 3 AND 120
        ON CONFLICT (no_empleado) DO NOTHING
    $q$, c_num, c_nombre);
END;
$$;

-- Quien ya no esté en la lista deja de mostrarse como activo (no se borra).
UPDATE public.aerocares_operadores
   SET activo = false, actualizado_en = now()
 WHERE no_empleado NOT IN ('1606','1706','1677','1304','1486','1467-2','1766','1812','1800','1359')
   AND activo;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT orden, no_empleado, nombre, vigencia_tia FROM public.aerocares_operadores WHERE activo ORDER BY orden;
