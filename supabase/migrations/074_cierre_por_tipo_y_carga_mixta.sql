-- =============================================================================
-- 074 · Cierre de Subsecretaría por tipo (pasajeros / carga / ambos) y carga
--       mixta de los manifiestos de pasajeros
-- (selecciona todo y Run). Se puede volver a correr.
--
-- Hasta 073 había UN cierre por fecha que se llevaba todo el lote. Ahora:
--
-- 1. Cada cierre tiene TIPO: 'pasajeros', 'carga' o 'ambos' (los históricos,
--    que se quedan así). La regla es un cierre por fecha Y tipo; un 'ambos'
--    histórico ocupa los dos.
--      · Pasajeros cierra los manifiestos abiertos que se clasifican como
--        pasajeros (la misma regla que congela cierre_es_carga_reportado, 069).
--      · Carga cierra los que se clasifican como carga.
--      · El botón Ambos hace los dos en la misma transacción: crea un cierre
--        de pasajeros y uno de carga con la misma fecha.
--    Los ajustes autorizados pendientes entran al siguiente cierre de su
--    tipo (el del manifiesto antes o después de la corrección).
--
-- 2. Carga mixta. Un vuelo de pasajeros (Volaris, Mexicana…) trae en su
--    propio manifiesto los kilos de carga nacional o internacional. El cierre
--    de CARGA toma esos kilos —estén o no cerrados ya por pasajeros— y los
--    registra en conciliacion_carga_mixta con su fecha de corte. Cuentan
--    como kilos de carga, nunca como operación de carga: el vuelo ya es una
--    operación de pasajeros.
--      · Se registra la DIFERENCIA contra lo ya tomado: si después se corrige
--        o se completa el manifiesto de pasajeros, el siguiente cierre de
--        carga toma sólo lo que cambió.
--      · Sólo vuelos con FECHA desde conciliacion_cierre_config.
--        carga_mixta_desde (30/11/2026). Lo anterior ya llegó como renglones
--        aparte del libro BASE DE CARGA; tomarlo otra vez lo contaría doble.
--      · Si el vuelo ya tiene su renglón de carga aparte (misma aerolínea,
--        número, fecha y sentido, sin pasajeros y con kilos), no se toma: la
--        carga ya está capturada ahí.
--    La vista reportable sirve cada registro como un renglón de carga con
--    _carga_mixta = true, fechado en CIERRE SUBSECRETARIA con el corte de
--    carga que lo tomó.
-- =============================================================================
BEGIN;

-- 1) Tipo de cierre y totales de la carga mixta.
ALTER TABLE public.conciliacion_cierres_subsecretaria
    ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'ambos',
    ADD COLUMN IF NOT EXISTS total_carga_mixta integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS totales_carga_mixta jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_conciliacion_cierres_tipo') THEN
        ALTER TABLE public.conciliacion_cierres_subsecretaria
            ADD CONSTRAINT ck_conciliacion_cierres_tipo CHECK (tipo IN ('ambos', 'pasajeros', 'carga'));
    END IF;
END $$;

-- Un cierre de carga puede traer sólo carga mixta.
ALTER TABLE public.conciliacion_cierres_subsecretaria DROP CONSTRAINT IF EXISTS ck_conciliacion_cierres_no_vacio;
ALTER TABLE public.conciliacion_cierres_subsecretaria
    ADD CONSTRAINT ck_conciliacion_cierres_no_vacio
    CHECK (total_manifiestos >= 0 AND total_ajustes >= 0 AND total_carga_mixta >= 0
           AND (total_manifiestos > 0 OR total_ajustes > 0 OR total_carga_mixta > 0));

-- Un cierre por fecha Y tipo (antes: uno por fecha).
ALTER TABLE public.conciliacion_cierres_subsecretaria DROP CONSTRAINT IF EXISTS ux_conciliacion_cierres_fecha;
CREATE UNIQUE INDEX IF NOT EXISTS ux_conciliacion_cierres_fecha_tipo
    ON public.conciliacion_cierres_subsecretaria (fecha_corte, tipo);

COMMENT ON COLUMN public.conciliacion_cierres_subsecretaria.tipo IS
    'pasajeros, carga o ambos (cierres anteriores a 074). Un cierre por fecha y tipo; ambos ocupa los dos.';

-- 2) Desde qué FECHA de vuelo se toma la carga mixta.
ALTER TABLE public.conciliacion_cierre_config
    ADD COLUMN IF NOT EXISTS carga_mixta_desde date;
UPDATE public.conciliacion_cierre_config
   SET carga_mixta_desde = DATE '2026-11-30'
 WHERE id AND carga_mixta_desde IS NULL;

-- 3) Registro (append-only) de la carga mixta que tomó cada cierre de carga.
CREATE TABLE IF NOT EXISTS public.conciliacion_carga_mixta (
    id                bigserial PRIMARY KEY,
    cierre_id         bigint NOT NULL REFERENCES public.conciliacion_cierres_subsecretaria(id),
    manifiesto_id     bigint NOT NULL,
    kg_nacional       numeric NOT NULL DEFAULT 0,
    kg_internacional  numeric NOT NULL DEFAULT 0,
    -- La fila del manifiesto de pasajeros al tomarla, con los kilos ya
    -- reemplazados por la diferencia tomada y TOTAL PAX en 0.
    datos             jsonb NOT NULL,
    creado_en         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_conciliacion_carga_mixta_manifiesto
    ON public.conciliacion_carga_mixta (manifiesto_id);
CREATE INDEX IF NOT EXISTS idx_conciliacion_carga_mixta_cierre
    ON public.conciliacion_carga_mixta (cierre_id);
COMMENT ON TABLE public.conciliacion_carga_mixta IS
    'Kilos de carga de manifiestos de pasajeros (carga mixta) tomados por un cierre de carga (074). '
    'Cada renglón es la diferencia contra lo ya tomado. Sólo lo escribe conciliacion_cerrar_subsecretaria.';

ALTER TABLE public.conciliacion_carga_mixta ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS conciliacion_carga_mixta_select ON public.conciliacion_carga_mixta;
CREATE POLICY conciliacion_carga_mixta_select
    ON public.conciliacion_carga_mixta FOR SELECT TO authenticated
    USING (auth.role() = 'authenticated');
REVOKE ALL ON public.conciliacion_carga_mixta FROM PUBLIC, anon;
GRANT SELECT ON public.conciliacion_carga_mixta TO authenticated;

-- 4) Auxiliares.

-- ¿El ajuste toca pasajeros / carga? Por la clasificación del manifiesto
-- antes o después de la corrección.
CREATE OR REPLACE FUNCTION public._conci_ajuste_es_de_tipo(p_antes jsonb, p_despues jsonb, p_tipo text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE p_tipo
        WHEN 'ambos' THEN true
        WHEN 'carga' THEN coalesce((p_antes ->> 'cierre_es_carga_reportado')::boolean, false)
                       OR coalesce((p_despues ->> 'cierre_es_carga_reportado')::boolean, false)
        ELSE NOT coalesce((p_antes ->> 'cierre_es_carga_reportado')::boolean, false)
          OR NOT coalesce((p_despues ->> 'cierre_es_carga_reportado')::boolean, false)
    END
$$;
REVOKE ALL ON FUNCTION public._conci_ajuste_es_de_tipo(jsonb, jsonb, text) FROM PUBLIC, anon, authenticated;

-- ¿Un manifiesto abierto entra al cierre de este tipo?
CREATE OR REPLACE FUNCTION public._conci_manifiesto_es_de_tipo(p_datos jsonb, p_tipo text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT CASE p_tipo
        WHEN 'ambos' THEN true
        WHEN 'carga' THEN coalesce((public._conci_clasificacion_reportable(p_datos) ->> 'es_carga')::boolean, false)
        ELSE NOT coalesce((public._conci_clasificacion_reportable(p_datos) ->> 'es_carga')::boolean, false)
    END
$$;
REVOKE ALL ON FUNCTION public._conci_manifiesto_es_de_tipo(jsonb, text) FROM PUBLIC, anon, authenticated;

-- Carga mixta pendiente de tomar al instante dado: por manifiesto de
-- pasajeros, los kilos nacional / internacional que faltan (o sobran) contra
-- lo ya tomado. La usan el cierre de carga y el resumen del lote.
CREATE OR REPLACE FUNCTION public._conci_carga_mixta_pendiente(p_instante timestamptz)
RETURNS TABLE (manifiesto_id bigint, kg_nacional numeric, kg_internacional numeric, datos jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    v_baseline timestamptz;
    v_desde date;
BEGIN
    SELECT c.baseline_en, c.carga_mixta_desde INTO v_baseline, v_desde
      FROM public.conciliacion_cierre_config c WHERE c.id;
    IF v_baseline IS NULL OR v_desde IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    WITH candidatos AS (
        SELECT m.id,
               to_jsonb(m) AS fila,
               public._aifa_fecha_manifiesto(m."FECHA"::text, m."_portal_flight_date"::date) AS fecha,
               coalesce(public._aifa_safe_numeric(m."KGS. DE CARGA NACIONAL"::text), 0) AS nac,
               coalesce(public._aifa_safe_numeric(m."KGS. DE CARGA INTERNACIONAL"::text), 0) AS inter,
               coalesce(public._aifa_safe_numeric(m."KG DE CARGA TOTAL"::text), 0) AS total,
               upper(coalesce(m."TIPO DE OPERACIÓN"::text, '')) LIKE '%INTERNAC%' AS es_int
          FROM public."Conciliación Manifiestos" m
         WHERE m.cierre_capturado_en IS NOT NULL
           AND m.cierre_capturado_en >= v_baseline
           AND m.cierre_capturado_en <= p_instante
           AND NOT coalesce(m."INFORMATIVO", false)
           AND public._aifa_fecha_manifiesto(m."FECHA"::text, m."_portal_flight_date"::date) >= v_desde
           AND CASE WHEN m.cierre_id IS NOT NULL THEN m.cierre_es_carga_reportado IS FALSE
                    ELSE NOT coalesce((public._conci_clasificacion_reportable(to_jsonb(m)) ->> 'es_carga')::boolean, false) END
    ),
    tomado AS (
        SELECT x.manifiesto_id, sum(x.kg_nacional) AS nac, sum(x.kg_internacional) AS inter
          FROM public.conciliacion_carga_mixta x
         GROUP BY x.manifiesto_id
    ),
    objetivo AS (
        -- Sin desglose (captura vieja: sólo el total), por TIPO DE OPERACIÓN,
        -- como los reportes.
        SELECT c.*,
               CASE WHEN c.nac = 0 AND c.inter = 0 AND NOT c.es_int THEN c.total ELSE c.nac END AS obj_nac,
               CASE WHEN c.nac = 0 AND c.inter = 0 AND c.es_int THEN c.total ELSE c.inter END AS obj_int
          FROM candidatos c
    ),
    con_kilos AS (
        SELECT o.*, coalesce(t.nac, 0) AS ya_nac, coalesce(t.inter, 0) AS ya_int
          FROM objetivo o
          LEFT JOIN tomado t ON t.manifiesto_id = o.id
         WHERE o.obj_nac <> 0 OR o.obj_int <> 0 OR t.manifiesto_id IS NOT NULL
    ),
    sin_duplicar AS (
        -- Si el vuelo ya tiene su renglón de carga aparte, sus kilos no se toman.
        SELECT k.*,
               EXISTS (
                   SELECT 1 FROM public."Conciliación Manifiestos" o
                    WHERE o.id <> k.id
                      AND btrim(coalesce(o."# DE VUELO"::text, '')) = btrim(coalesce(k.fila ->> '# DE VUELO', ''))
                      AND upper(btrim(coalesce(o."AEROLINEA"::text, ''))) = upper(btrim(coalesce(k.fila ->> 'AEROLINEA', '')))
                      AND upper(left(btrim(coalesce(o."TIPO DE MANIFIESTO"::text, '')), 3))
                        = upper(left(btrim(coalesce(k.fila ->> 'TIPO DE MANIFIESTO', '')), 3))
                      AND NOT coalesce(o."INFORMATIVO", false)
                      AND coalesce(public._aifa_safe_numeric(o."TOTAL PAX"::text), 0) = 0
                      AND coalesce(public._aifa_safe_numeric(o."KGS. DE CARGA NACIONAL"::text), 0)
                        + coalesce(public._aifa_safe_numeric(o."KGS. DE CARGA INTERNACIONAL"::text), 0)
                        + coalesce(public._aifa_safe_numeric(o."KG DE CARGA TOTAL"::text), 0) > 0
                      AND public._aifa_fecha_manifiesto(o."FECHA"::text, o."_portal_flight_date"::date) = k.fecha
               ) AS tiene_renglon_carga
          FROM con_kilos k
    ),
    diferencia AS (
        SELECT s.id, s.fila,
               (CASE WHEN s.tiene_renglon_carga THEN 0 ELSE s.obj_nac END) - s.ya_nac AS d_nac,
               (CASE WHEN s.tiene_renglon_carga THEN 0 ELSE s.obj_int END) - s.ya_int AS d_int
          FROM sin_duplicar s
    )
    SELECT d.id, d.d_nac, d.d_int,
           d.fila || jsonb_build_object(
               'TOTAL PAX', 0,
               'KGS. DE CARGA NACIONAL', d.d_nac,
               'KGS. DE CARGA INTERNACIONAL', d.d_int,
               'KG DE CARGA TOTAL', (d.d_nac + d.d_int)::text,
               'cierre_es_carga_reportado', true,
               'cierre_aerolinea_reportada', coalesce(
                   nullif(btrim(d.fila ->> 'cierre_aerolinea_reportada'), ''),
                   public._conci_clasificacion_reportable(d.fila) ->> 'aerolinea')
           )
      FROM diferencia d
     WHERE d.d_nac <> 0 OR d.d_int <> 0
     ORDER BY d.id;
END;
$$;
REVOKE ALL ON FUNCTION public._conci_carga_mixta_pendiente(timestamptz) FROM PUBLIC, anon, authenticated;

-- 5) Un cierre de un tipo, dentro de la transacción y con el lock ya tomado.
CREATE OR REPLACE FUNCTION public._conci_cerrar_tipo(
    p_tipo        text,
    p_instante    timestamptz,
    p_fecha_corte date,
    p_baseline    timestamptz,
    p_nombre      text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_cierre_id bigint;
    v_ids bigint[] := ARRAY[]::bigint[];
    v_ajuste_ids bigint[] := ARRAY[]::bigint[];
    v_total_manifiestos integer := 0;
    v_total_ajustes integer := 0;
    v_total_mixta integer := 0;
    v_totales_fijo jsonb := '{}'::jsonb;
    v_totales_ajustes jsonb := '{}'::jsonb;
    v_totales_mixta jsonb := '{}'::jsonb;
    v_totales_reportados jsonb;
    m record;
    a record;
    x record;
BEGIN
    IF p_tipo NOT IN ('pasajeros', 'carga') THEN
        RAISE EXCEPTION 'Tipo de cierre inválido: %.', p_tipo USING ERRCODE = '22023';
    END IF;

    -- El lote del tipo: lo abierto que se clasifica así.
    FOR m IN
        SELECT *
          FROM public."Conciliación Manifiestos" mm
         WHERE mm.cierre_id IS NULL
           AND mm.cierre_capturado_en IS NOT NULL
           AND mm.cierre_capturado_en >= p_baseline
           AND mm.cierre_capturado_en <= p_instante
           AND public._conci_manifiesto_es_de_tipo(to_jsonb(mm), p_tipo)
         ORDER BY mm.id
           FOR UPDATE
    LOOP
        v_ids := array_append(v_ids, m.id);
        v_total_manifiestos := v_total_manifiestos + 1;
        v_totales_fijo := public._conci_jsonb_sum_numerico(
            v_totales_fijo, public._conci_totales_numericos(to_jsonb(m)));
    END LOOP;

    FOR a IN
        SELECT *
          FROM public.conciliacion_ajustes aa
         WHERE aa.estado = 'pendiente'
           AND aa.cierre_aplicacion_id IS NULL
           AND aa.aprobado_en <= p_instante
           AND public._conci_ajuste_es_de_tipo(aa.datos_antes, aa.datos_despues, p_tipo)
         ORDER BY aa.id
           FOR UPDATE
    LOOP
        v_ajuste_ids := array_append(v_ajuste_ids, a.id);
        v_total_ajustes := v_total_ajustes + 1;
        v_totales_ajustes := public._conci_jsonb_sum_numerico(v_totales_ajustes, a.delta_numerico);
    END LOOP;

    -- La carga mixta: sólo el cierre de carga. Se calcula antes de insertar
    -- la cabecera para no crear un cierre vacío.
    CREATE TEMP TABLE IF NOT EXISTS _conci_mixta_tomar (
        manifiesto_id bigint, kg_nacional numeric, kg_internacional numeric, datos jsonb
    ) ON COMMIT DROP;
    TRUNCATE _conci_mixta_tomar;
    IF p_tipo = 'carga' THEN
        INSERT INTO _conci_mixta_tomar SELECT * FROM public._conci_carga_mixta_pendiente(p_instante);
        FOR x IN SELECT * FROM _conci_mixta_tomar LOOP
            v_total_mixta := v_total_mixta + 1;
            v_totales_mixta := public._conci_jsonb_sum_numerico(v_totales_mixta, jsonb_build_object(
                'KGS. DE CARGA NACIONAL', x.kg_nacional,
                'KGS. DE CARGA INTERNACIONAL', x.kg_internacional,
                'KG DE CARGA TOTAL', x.kg_nacional + x.kg_internacional));
        END LOOP;
    END IF;

    IF v_total_manifiestos = 0 AND v_total_ajustes = 0 AND v_total_mixta = 0 THEN
        RETURN jsonb_build_object('tipo', p_tipo, 'vacio', true, 'fecha_corte', p_fecha_corte,
                                  'total_manifiestos', 0, 'total_ajustes_consumidos', 0, 'total_carga_mixta', 0);
    END IF;

    v_totales_reportados := public._conci_jsonb_sum_numerico(
        public._conci_jsonb_sum_numerico(v_totales_fijo, v_totales_ajustes), v_totales_mixta);

    INSERT INTO public.conciliacion_cierres_subsecretaria (
        fecha_corte, tipo, cerrado_por, cerrado_por_nombre, cerrado_en,
        total_manifiestos, total_ajustes, total_carga_mixta,
        totales_fijo, totales_ajustes, totales_carga_mixta, totales_reportados
    ) VALUES (
        p_fecha_corte, p_tipo, auth.uid(), p_nombre, p_instante,
        v_total_manifiestos, v_total_ajustes, v_total_mixta,
        v_totales_fijo, v_totales_ajustes, v_totales_mixta, v_totales_reportados
    )
    RETURNING id INTO v_cierre_id;

    IF cardinality(v_ajuste_ids) > 0 THEN
        UPDATE public.conciliacion_ajustes
           SET estado = 'aplicado', cierre_aplicacion_id = v_cierre_id, aplicado_en = p_instante
         WHERE id = ANY (v_ajuste_ids);
    END IF;

    IF v_total_mixta > 0 THEN
        INSERT INTO public.conciliacion_carga_mixta (cierre_id, manifiesto_id, kg_nacional, kg_internacional, datos)
        SELECT v_cierre_id, t.manifiesto_id, t.kg_nacional, t.kg_internacional, t.datos
          FROM _conci_mixta_tomar t;
    END IF;

    IF cardinality(v_ids) > 0 THEN
        PERFORM public._conci_permitir_escritura_cerrada();

        UPDATE public."Conciliación Manifiestos"
           SET cierre_id = v_cierre_id,
               "CIERRE SUBSECRETARIA" = to_char(p_fecha_corte, 'DD/MM/YYYY'),
               cierre_es_carga_reportado = ((public._conci_clasificacion_reportable(to_jsonb("Conciliación Manifiestos")) ->> 'es_carga')::boolean),
               cierre_aerolinea_reportada = public._conci_clasificacion_reportable(to_jsonb("Conciliación Manifiestos")) ->> 'aerolinea'
         WHERE id = ANY (v_ids);

        INSERT INTO public.conciliacion_cierres_snapshot (cierre_id, manifiesto_id, datos_snapshot)
        SELECT v_cierre_id, mm.id, to_jsonb(mm)
          FROM public."Conciliación Manifiestos" mm
         WHERE mm.id = ANY (v_ids);

        PERFORM public._conci_fin_escritura_cerrada();
    END IF;

    RETURN jsonb_build_object(
        'tipo', p_tipo,
        'vacio', false,
        'cierre_id', v_cierre_id,
        'fecha_corte', p_fecha_corte,
        'total_manifiestos', v_total_manifiestos,
        'total_ajustes_consumidos', v_total_ajustes,
        'total_carga_mixta', v_total_mixta,
        'totales_fijo', v_totales_fijo,
        'totales_ajustes', v_totales_ajustes,
        'totales_carga_mixta', v_totales_mixta,
        'totales_reportados', v_totales_reportados
    );
END;
$$;
REVOKE ALL ON FUNCTION public._conci_cerrar_tipo(text, timestamptz, date, timestamptz, text) FROM PUBLIC, anon, authenticated;

-- 6) El RPC del botón: pasajeros, carga o ambos.
DROP FUNCTION IF EXISTS public.conciliacion_cerrar_subsecretaria();
DROP FUNCTION IF EXISTS public.conciliacion_cerrar_subsecretaria(text);

CREATE FUNCTION public.conciliacion_cerrar_subsecretaria(p_tipo text DEFAULT 'ambos')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_instante timestamptz;
    v_hoy date;
    v_baseline timestamptz;
    v_nombre text;
    v_tipos text[];
    v_tipo text;
    v_ultima date;
    v_res jsonb;
    v_cierres jsonb := '[]'::jsonb;
    v_total_manifiestos integer := 0;
    v_total_ajustes integer := 0;
    v_total_mixta integer := 0;
    v_etiqueta text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '28000';
    END IF;
    IF NOT public.conciliacion_puede_cerrar_subsecretaria() THEN
        RAISE EXCEPTION 'No tienes privilegio para realizar el Cierre de Subsecretaría.' USING ERRCODE = '42501';
    END IF;
    IF NOT public._conci_reautenticacion_reciente(300) THEN
        RAISE EXCEPTION 'Se requiere confirmar tu contraseña recientemente para esta acción. Vuelve a intentarlo desde Manifiestos.'
            USING ERRCODE = '28000';
    END IF;

    p_tipo := lower(btrim(coalesce(p_tipo, 'ambos')));
    IF p_tipo NOT IN ('ambos', 'pasajeros', 'carga') THEN
        RAISE EXCEPTION 'Tipo de cierre inválido: % (pasajeros, carga o ambos).', p_tipo USING ERRCODE = '22023';
    END IF;
    v_tipos := CASE p_tipo WHEN 'ambos' THEN ARRAY['pasajeros', 'carga'] ELSE ARRAY[p_tipo] END;

    PERFORM public._conci_lock_contabilidad();
    v_instante := clock_timestamp();
    v_hoy := (v_instante AT TIME ZONE 'America/Mexico_City')::date;

    -- Un cierre por fecha y tipo, en orden cronológico. Un 'ambos' histórico
    -- cuenta para los dos.
    FOREACH v_tipo IN ARRAY v_tipos LOOP
        v_etiqueta := CASE v_tipo WHEN 'carga' THEN 'de carga' ELSE 'de pasajeros' END;
        SELECT max(c.fecha_corte) INTO v_ultima
          FROM public.conciliacion_cierres_subsecretaria c
         WHERE c.tipo IN (v_tipo, 'ambos');
        IF v_ultima IS NOT NULL AND v_hoy <= v_ultima THEN
            IF v_hoy = v_ultima THEN
                RAISE EXCEPTION 'Ya se realizó el Cierre de Subsecretaría % del %. Lo capturado después y las correcciones autorizadas después entrarán al siguiente, el del %.',
                    v_etiqueta, to_char(v_ultima, 'DD/MM/YYYY'), to_char(v_ultima + 1, 'DD/MM/YYYY')
                    USING ERRCODE = '23505';
            END IF;
            RAISE EXCEPTION 'El último Cierre de Subsecretaría % es del % y se intentó fechar uno el %. Los cortes van en orden cronológico.',
                v_etiqueta, to_char(v_ultima, 'DD/MM/YYYY'), to_char(v_hoy, 'DD/MM/YYYY')
                USING ERRCODE = '22023';
        END IF;
    END LOOP;

    SELECT c.baseline_en INTO v_baseline FROM public.conciliacion_cierre_config c WHERE c.id;
    IF v_baseline IS NULL THEN
        RAISE EXCEPTION 'Falta la configuración de activación del Cierre de Subsecretaría (conciliacion_cierre_config).'
            USING ERRCODE = 'P0002';
    END IF;
    v_nombre := public._conci_usuario_nombre();

    FOREACH v_tipo IN ARRAY v_tipos LOOP
        v_res := public._conci_cerrar_tipo(v_tipo, v_instante, v_hoy, v_baseline, v_nombre);
        v_cierres := v_cierres || jsonb_build_array(v_res);
        v_total_manifiestos := v_total_manifiestos + coalesce((v_res ->> 'total_manifiestos')::integer, 0);
        v_total_ajustes := v_total_ajustes + coalesce((v_res ->> 'total_ajustes_consumidos')::integer, 0);
        v_total_mixta := v_total_mixta + coalesce((v_res ->> 'total_carga_mixta')::integer, 0);
    END LOOP;

    IF v_total_manifiestos = 0 AND v_total_ajustes = 0 AND v_total_mixta = 0 THEN
        RAISE EXCEPTION 'No hay manifiestos % por cerrar ni ajustes pendientes; no se puede realizar un cierre vacío.',
            CASE p_tipo WHEN 'carga' THEN 'de carga' WHEN 'pasajeros' THEN 'de pasajeros' ELSE '' END
            USING ERRCODE = '22023';
    END IF;

    RETURN jsonb_build_object(
        'tipo', p_tipo,
        'fecha_corte', v_hoy,
        'instante_logico', v_instante,
        'cierres', v_cierres,
        'total_manifiestos', v_total_manifiestos,
        'total_ajustes_consumidos', v_total_ajustes,
        'total_carga_mixta', v_total_mixta,
        'cerrado_por_nombre', v_nombre,
        'cerrado_en', v_instante
    );
END;
$$;
REVOKE ALL ON FUNCTION public.conciliacion_cerrar_subsecretaria(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conciliacion_cerrar_subsecretaria(text) TO authenticated;
COMMENT ON FUNCTION public.conciliacion_cerrar_subsecretaria(text) IS
    'Corte de Subsecretaría por tipo (074): pasajeros, carga o ambos (los dos en la misma transacción). '
    'La fecha es el día en curso en México. Un cierre por fecha y tipo. El de carga toma además la carga '
    'mixta de los manifiestos de pasajeros (conciliacion_carga_mixta).';

-- 7) Resumen del lote, también por tipo.
CREATE OR REPLACE FUNCTION public.conciliacion_resumen_lote_abierto()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_baseline timestamptz;
    v_hoy date := (now() AT TIME ZONE 'America/Mexico_City')::date;
    v_total integer := 0;
    v_totales_fijo jsonb := '{}'::jsonb;
    v_totales_ajustes jsonb := '{}'::jsonb;
    v_ajustes_pendientes integer := 0;
    v_ultimo jsonb;
    v_ultima_fecha date;
    v_por_tipo jsonb := '{}'::jsonb;
    v_tipo text;
    v_n integer;
    v_fijo jsonb;
    v_aj integer;
    v_aj_tot jsonb;
    v_ult_tipo jsonb;
    v_ultima_tipo date;
    v_mixta_n integer := 0;
    v_mixta_kg numeric := 0;
    m record;
    a record;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '28000';
    END IF;
    IF public.conciliacion_manifiestos_access_level(auth.uid()) = 'none' THEN
        RAISE EXCEPTION 'No tienes acceso a Conciliación > Manifiestos.' USING ERRCODE = '42501';
    END IF;

    SELECT c.baseline_en INTO v_baseline FROM public.conciliacion_cierre_config c WHERE c.id;

    FOREACH v_tipo IN ARRAY ARRAY['pasajeros', 'carga'] LOOP
        v_n := 0; v_fijo := '{}'::jsonb; v_aj := 0; v_aj_tot := '{}'::jsonb;
        FOR m IN
            SELECT * FROM public."Conciliación Manifiestos" mm
             WHERE mm.cierre_id IS NULL
               AND mm.cierre_capturado_en IS NOT NULL
               AND mm.cierre_capturado_en >= v_baseline
               AND public._conci_manifiesto_es_de_tipo(to_jsonb(mm), v_tipo)
        LOOP
            v_n := v_n + 1;
            v_fijo := public._conci_jsonb_sum_numerico(v_fijo, public._conci_totales_numericos(to_jsonb(m)));
        END LOOP;
        FOR a IN
            SELECT aa.delta_numerico FROM public.conciliacion_ajustes aa
             WHERE aa.estado = 'pendiente'
               AND public._conci_ajuste_es_de_tipo(aa.datos_antes, aa.datos_despues, v_tipo)
        LOOP
            v_aj := v_aj + 1;
            v_aj_tot := public._conci_jsonb_sum_numerico(v_aj_tot, a.delta_numerico);
        END LOOP;

        SELECT jsonb_build_object('cierre_id', c.id, 'fecha_corte', c.fecha_corte, 'tipo', c.tipo,
                                  'cerrado_en', c.cerrado_en, 'cerrado_por_nombre', c.cerrado_por_nombre,
                                  'total_manifiestos', c.total_manifiestos, 'total_ajustes', c.total_ajustes,
                                  'total_carga_mixta', c.total_carga_mixta, 'totales_reportados', c.totales_reportados),
               c.fecha_corte
          INTO v_ult_tipo, v_ultima_tipo
          FROM public.conciliacion_cierres_subsecretaria c
         WHERE c.tipo IN (v_tipo, 'ambos')
         ORDER BY c.fecha_corte DESC, c.id DESC
         LIMIT 1;

        IF v_tipo = 'carga' THEN
            SELECT count(*), coalesce(sum(p.kg_nacional + p.kg_internacional), 0)
              INTO v_mixta_n, v_mixta_kg
              FROM public._conci_carga_mixta_pendiente(clock_timestamp()) p;
        END IF;

        v_por_tipo := v_por_tipo || jsonb_build_object(v_tipo, jsonb_build_object(
            'total_manifiestos', v_n,
            'ajustes_pendientes', v_aj,
            'totales_fijo', v_fijo,
            'totales_ajustes', v_aj_tot,
            'totales_reportados', public._conci_jsonb_sum_numerico(v_fijo, v_aj_tot),
            'carga_mixta_manifiestos', CASE WHEN v_tipo = 'carga' THEN v_mixta_n ELSE 0 END,
            'carga_mixta_kg', CASE WHEN v_tipo = 'carga' THEN v_mixta_kg ELSE 0 END,
            'ultimo_cierre', v_ult_tipo,
            'cierre_de_hoy_realizado', (v_ultima_tipo IS NOT NULL AND v_ultima_tipo >= v_hoy),
            'siguiente_fecha_corte', greatest(v_hoy, coalesce(v_ultima_tipo + 1, v_hoy))
        ));
        v_ult_tipo := NULL; v_ultima_tipo := NULL;
    END LOOP;

    -- Totales de siempre (los dos tipos juntos), para las tarjetas.
    FOR m IN
        SELECT * FROM public."Conciliación Manifiestos"
         WHERE cierre_id IS NULL AND cierre_capturado_en IS NOT NULL AND cierre_capturado_en >= v_baseline
    LOOP
        v_total := v_total + 1;
        v_totales_fijo := public._conci_jsonb_sum_numerico(v_totales_fijo, public._conci_totales_numericos(to_jsonb(m)));
    END LOOP;
    FOR a IN SELECT delta_numerico FROM public.conciliacion_ajustes WHERE estado = 'pendiente' LOOP
        v_ajustes_pendientes := v_ajustes_pendientes + 1;
        v_totales_ajustes := public._conci_jsonb_sum_numerico(v_totales_ajustes, a.delta_numerico);
    END LOOP;

    SELECT jsonb_build_object('cierre_id', c.id, 'fecha_corte', c.fecha_corte, 'tipo', c.tipo,
                              'cerrado_en', c.cerrado_en, 'cerrado_por_nombre', c.cerrado_por_nombre,
                              'total_manifiestos', c.total_manifiestos, 'total_ajustes', c.total_ajustes,
                              'totales_reportados', c.totales_reportados)
      INTO v_ultimo
      FROM public.conciliacion_cierres_subsecretaria c
     ORDER BY c.fecha_corte DESC, c.id DESC
     LIMIT 1;

    -- "Hoy ya se cerró" sólo si ya están los dos.
    v_ultima_fecha := least(
        ((v_por_tipo -> 'pasajeros' -> 'ultimo_cierre' ->> 'fecha_corte'))::date,
        ((v_por_tipo -> 'carga' -> 'ultimo_cierre' ->> 'fecha_corte'))::date);

    RETURN jsonb_build_object(
        'baseline_en', v_baseline,
        'total_manifiestos', v_total,
        'ajustes_pendientes', v_ajustes_pendientes,
        'totales_fijo', v_totales_fijo,
        'totales_ajustes', v_totales_ajustes,
        'totales_reportados', public._conci_jsonb_sum_numerico(v_totales_fijo, v_totales_ajustes),
        'ultimo_cierre', v_ultimo,
        'cierre_de_hoy_realizado', (v_ultima_fecha IS NOT NULL AND v_ultima_fecha >= v_hoy),
        'siguiente_fecha_corte', greatest(v_hoy, coalesce(v_ultima_fecha + 1, v_hoy)),
        'por_tipo', v_por_tipo
    );
END;
$$;
REVOKE ALL ON FUNCTION public.conciliacion_resumen_lote_abierto() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.conciliacion_resumen_lote_abierto() TO authenticated;

-- 8) Vista reportable (070) + la carga mixta como renglones de carga.
DROP VIEW IF EXISTS public.v_conciliacion_manifiestos_reportable;

CREATE VIEW public.v_conciliacion_manifiestos_reportable
WITH (security_invoker = true) AS
    -- A) y C): legacy y abiertos → fila viva.
    SELECT m.*,
           false AS _es_ajuste,
           1::smallint AS _signo,
           NULL::bigint AS _ajuste_id,
           NULL::bigint AS _cierre_aplicacion_id,
           'M' || lpad(m.id::text, 18, '0') AS _uid,
           false AS _carga_mixta
      FROM public."Conciliación Manifiestos" m
     WHERE m.cierre_id IS NULL
       AND NOT coalesce(m."INFORMATIVO", false)

    UNION ALL

    -- B) cerrados → snapshot.
    SELECT r.*, false, 1::smallint, NULL::bigint, NULL::bigint,
           'M' || lpad(s.manifiesto_id::text, 18, '0'), false
      FROM public.conciliacion_cierres_snapshot s
      CROSS JOIN LATERAL jsonb_populate_record(
            NULL::public."Conciliación Manifiestos", s.datos_snapshot) AS r
     WHERE NOT coalesce(r."INFORMATIVO", false)

    UNION ALL

    -- D-) ajuste: la fila tal como se reportó antes.
    SELECT r.*, true, (-1)::smallint, a.id, a.cierre_aplicacion_id,
           'X' || lpad(a.id::text, 18, '0') || 'A', false
      FROM public.conciliacion_ajustes a
      JOIN public.conciliacion_cierres_subsecretaria c ON c.id = a.cierre_aplicacion_id
      CROSS JOIN LATERAL jsonb_populate_record(
            NULL::public."Conciliación Manifiestos",
            a.datos_antes || jsonb_build_object('CIERRE SUBSECRETARIA', to_char(c.fecha_corte, 'DD/MM/YYYY'))) AS r
     WHERE a.estado = 'aplicado'
       AND NOT coalesce(r."INFORMATIVO", false)

    UNION ALL

    -- D+) ajuste: la fila corregida.
    SELECT r.*, true, 1::smallint, a.id, a.cierre_aplicacion_id,
           'X' || lpad(a.id::text, 18, '0') || 'D', false
      FROM public.conciliacion_ajustes a
      JOIN public.conciliacion_cierres_subsecretaria c ON c.id = a.cierre_aplicacion_id
      CROSS JOIN LATERAL jsonb_populate_record(
            NULL::public."Conciliación Manifiestos",
            a.datos_despues || jsonb_build_object('CIERRE SUBSECRETARIA', to_char(c.fecha_corte, 'DD/MM/YYYY'))) AS r
     WHERE a.estado = 'aplicado'
       AND NOT coalesce(r."INFORMATIVO", false)

    UNION ALL

    -- E) carga mixta (074): kilos de un manifiesto de pasajeros tomados por un
    -- cierre de carga. Renglón de carga, sin pasajeros y sin operación.
    SELECT r.*, false, 1::smallint, NULL::bigint, x.cierre_id,
           'K' || lpad(x.id::text, 18, '0'), true
      FROM public.conciliacion_carga_mixta x
      JOIN public.conciliacion_cierres_subsecretaria c ON c.id = x.cierre_id
      CROSS JOIN LATERAL jsonb_populate_record(
            NULL::public."Conciliación Manifiestos",
            x.datos || jsonb_build_object('CIERRE SUBSECRETARIA', to_char(c.fecha_corte, 'DD/MM/YYYY'))) AS r;

COMMENT ON VIEW public.v_conciliacion_manifiestos_reportable IS
    'Única fuente server-side de los informes oficiales. Filas legacy y abiertas en vivo; toda fila cerrada '
    'desde su snapshot; dos contribuciones (_signo −1/+1) por ajuste aplicado; y (074) la carga mixta '
    'tomada por los cierres de carga (_carga_mixta = true: kilos de carga, sin operación). Sin INFORMATIVOS.';
REVOKE ALL ON public.v_conciliacion_manifiestos_reportable FROM PUBLIC, anon;
GRANT SELECT ON public.v_conciliacion_manifiestos_reportable TO authenticated;

-- 9) Lectura paginada de los reportes (057) con la columna _carga_mixta.
DROP FUNCTION IF EXISTS public.conciliacion_reporte_reportable_pagina(date, text, integer);
CREATE FUNCTION public.conciliacion_reporte_reportable_pagina(
    p_hasta   date,
    p_despues text    DEFAULT '',
    p_limite  integer DEFAULT 5000
)
RETURNS TABLE (
    "id"                          bigint,
    "_uid"                        text,
    "_signo"                      smallint,
    "_es_ajuste"                  boolean,
    "CIERRE SUBSECRETARIA"        text,
    "FECHA"                       text,
    "_portal_flight_date"         date,
    "TIPO DE MANIFIESTO"          text,
    "TIPO DE OPERACIÓN"           text,
    "AEROLINEA"                   text,
    "# DE VUELO"                  text,
    "TOTAL PAX"                   bigint,
    "KGS. DE CARGA NACIONAL"      numeric,
    "KGS. DE CARGA INTERNACIONAL" numeric,
    "KG DE CARGA TOTAL"           text,
    "HR. DE RECEPCIÓN"            text,
    "cierre_es_carga_reportado"   boolean,
    "cierre_aerolinea_reportada"  text,
    "_carga_mixta"                boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
    SELECT v.id, v._uid, v._signo, v._es_ajuste,
           v."CIERRE SUBSECRETARIA", v."FECHA", v._portal_flight_date,
           v."TIPO DE MANIFIESTO", v."TIPO DE OPERACIÓN", v."AEROLINEA", v."# DE VUELO",
           v."TOTAL PAX", v."KGS. DE CARGA NACIONAL", v."KGS. DE CARGA INTERNACIONAL",
           v."KG DE CARGA TOTAL", v."HR. DE RECEPCIÓN",
           v.cierre_es_carga_reportado, v.cierre_aerolinea_reportada, v._carga_mixta
      FROM public.v_conciliacion_manifiestos_reportable v
     WHERE v._uid > coalesce(p_despues, '')
       AND (
            public._aifa_parse_manifest_date(v."CIERRE SUBSECRETARIA") <= p_hasta
            OR (
                nullif(btrim(v."CIERRE SUBSECRETARIA"), '') IS NULL
                AND coalesce(v._portal_flight_date, public._aifa_parse_manifest_date(v."FECHA")) <= p_hasta
            )
       )
     ORDER BY v._uid
     LIMIT least(greatest(coalesce(p_limite, 5000), 1), 10000);
$$;
REVOKE ALL ON FUNCTION public.conciliacion_reporte_reportable_pagina(date, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conciliacion_reporte_reportable_pagina(date, text, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Para revisar después de correrlo:
--   SELECT tipo, count(*) FROM public.conciliacion_cierres_subsecretaria GROUP BY 1;
--   SELECT * FROM public._conci_carga_mixta_pendiente(clock_timestamp());  -- como superusuario
