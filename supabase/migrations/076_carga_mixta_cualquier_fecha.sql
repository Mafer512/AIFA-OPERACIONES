-- =============================================================================
-- 076 · Carga mixta de manifiestos de pasajeros de CUALQUIER día capturado en
--       el sistema, sin contarla doble
-- (selecciona todo y Run). Se puede volver a correr. Córrelo ANTES del cierre
-- de carga.
--
-- Con 074/075 el cierre de carga sólo tomaba la carga de manifiestos de
-- pasajeros con FECHA desde el 30/11/2026. Un manifiesto de un día anterior
-- capturado después (p. ej. los del 29/11 de Mexicana 1204, Viva 7305,
-- Aeroméxico 878 y Volaris 3297) no entraba por ningún lado.
--
-- Ahora el cierre de carga toma la carga de TODO manifiesto de pasajeros que
-- entró por el sistema (cierre_capturado_en: capturado, no cerrado por las
-- recargas del libro), de noviembre en adelante, salvo que esa carga ya esté
-- registrada:
--   · el vuelo tiene su manifiesto de carga aparte (sin pasajeros y con
--     kilos) en CUALQUIER parte de la tabla —también los renglones que trajo
--     el libro BASE DE CARGA—, o
--   · ya se registró por un archivo de carga mixta (conciliacion_carga_mixta
--     con _origen, como "CARGA MIXTA.xlsx").
-- El resumen del lote sólo calcula la carga mixta cuando la pide el modal del
-- cierre (p_con_mixta), no en cada refresco de la tabla.
-- =============================================================================
BEGIN;

-- Desde qué FECHA de vuelo (piso, no frontera): noviembre de 2026.
UPDATE public.conciliacion_cierre_config
   SET carga_mixta_desde = DATE '2026-11-01'
 WHERE id;

-- La aerolínea sin importar cómo venga escrita (código, nombre, nombre largo).
CREATE OR REPLACE FUNCTION public._conci_grupo_aerolinea(p_aerolinea text, p_reportada text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $f$
    SELECT CASE
        WHEN t ~ '(^| )Y4( |$)' OR t LIKE '%VOLARIS%' THEN 'VOLARIS'
        WHEN t ~ '(^| )XN( |$)' OR t LIKE '%MEXICANA%' THEN 'MEXICANA'
        WHEN t ~ '(^| )AM( |$)' OR t LIKE '%AEROMEXICO%' OR t LIKE '%AEROMÉXICO%' THEN 'AEROMEXICO'
        WHEN t ~ '(^| )VB( |$)' OR t LIKE '%VIVA%' THEN 'VIVA AEROBUS'
        WHEN t ~ '(^| )V0( |$)' OR t LIKE '%CONVIASA%' THEN 'CONVIASA'
        ELSE nullif(btrim(upper(coalesce(p_reportada, ''))), '') END
      FROM (SELECT upper(btrim(coalesce(p_aerolinea, '')) || ' ' || btrim(coalesce(p_reportada, ''))) AS t) x
$f$;
REVOKE ALL ON FUNCTION public._conci_grupo_aerolinea(text, text) FROM PUBLIC, anon, authenticated;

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
    SELECT c.baseline_en, coalesce(c.carga_mixta_desde, DATE '2026-11-01') INTO v_baseline, v_desde
      FROM public.conciliacion_cierre_config c WHERE c.id;
    IF v_baseline IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    WITH tomado AS (
        -- Lo que tomó el propio cierre (sin _origen): se descuenta.
        SELECT x.manifiesto_id AS mid, sum(x.kg_nacional) AS nac, sum(x.kg_internacional) AS inter
          FROM public.conciliacion_carga_mixta x
         WHERE NOT (x.datos ? '_origen')
         GROUP BY x.manifiesto_id
    ),
    externo AS (
        -- Registrado por un archivo de carga mixta: ese vuelo ya tiene su carga.
        -- Por manifiesto y por vuelo (número, sentido, fecha, aerolínea).
        SELECT x.manifiesto_id AS mid,
               ltrim(regexp_replace(coalesce(x.datos ->> '# DE VUELO', ''), '\D', '', 'g'), '0') AS vuelo,
               upper(left(btrim(coalesce(x.datos ->> 'TIPO DE MANIFIESTO', '')), 3)) AS sentido,
               public._aifa_fecha_manifiesto(x.datos ->> 'FECHA', NULL::date) AS fecha,
               coalesce(public._conci_grupo_aerolinea(x.datos ->> 'AEROLINEA', x.datos ->> 'cierre_aerolinea_reportada'), '?') AS grupo
          FROM public.conciliacion_carga_mixta x
         WHERE x.datos ? '_origen'
    ),
    base AS MATERIALIZED (
        SELECT m.id, to_jsonb(m) AS fila, m.cierre_id, m.cierre_es_carga_reportado
          FROM public."Conciliación Manifiestos" m
         WHERE m.cierre_capturado_en IS NOT NULL
           AND m.cierre_capturado_en >= v_baseline
           AND m.cierre_capturado_en <= p_instante
           AND NOT coalesce(m."INFORMATIVO", false)
           AND (coalesce(m."KGS. DE CARGA NACIONAL", 0) <> 0
                OR coalesce(m."KGS. DE CARGA INTERNACIONAL", 0) <> 0
                OR nullif(btrim(coalesce(m."KG DE CARGA TOTAL"::text, '')), '') IS NOT NULL
                OR m.id IN (SELECT t.mid FROM tomado t))
    ),
    datos_base AS MATERIALIZED (
        SELECT b.id, b.fila, b.cierre_id, b.cierre_es_carga_reportado,
               public._aifa_fecha_manifiesto(b.fila ->> 'FECHA', nullif(b.fila ->> '_portal_flight_date', '')::date) AS fecha,
               coalesce(public._aifa_safe_numeric(b.fila ->> 'TOTAL PAX'), 0) AS pax,
               coalesce(public._aifa_safe_numeric(b.fila ->> 'KGS. DE CARGA NACIONAL'), 0) AS nac,
               coalesce(public._aifa_safe_numeric(b.fila ->> 'KGS. DE CARGA INTERNACIONAL'), 0) AS inter,
               coalesce(public._aifa_safe_numeric(b.fila ->> 'KG DE CARGA TOTAL'), 0) AS total,
               upper(coalesce(b.fila ->> 'TIPO DE OPERACIÓN', '')) LIKE '%INTERNAC%' AS es_int,
               ltrim(regexp_replace(coalesce(b.fila ->> '# DE VUELO', ''), '\D', '', 'g'), '0') AS vuelo,
               coalesce(public._conci_grupo_aerolinea(b.fila ->> 'AEROLINEA', coalesce(nullif(b.fila ->> 'cierre_aerolinea_reportada', ''), public._conci_clasificacion_reportable(b.fila) ->> 'aerolinea')), '!') AS grupo,
               upper(left(btrim(coalesce(b.fila ->> 'TIPO DE MANIFIESTO', '')), 3)) AS sentido
          FROM base b
    ),
    candidatos AS MATERIALIZED (
        SELECT d.*
          FROM datos_base d
         WHERE d.fecha >= v_desde
           AND CASE WHEN d.cierre_id IS NOT NULL THEN d.cierre_es_carga_reportado IS FALSE
                    ELSE NOT coalesce((public._conci_clasificacion_reportable(d.fila) ->> 'es_carga')::boolean, false) END
    ),
    -- Manifiestos de carga aparte en TODA la tabla (también los del libro),
    -- sólo de los números de vuelo de los candidatos.
    aparte AS MATERIALIZED (
        SELECT o.id,
               ltrim(regexp_replace(coalesce(o."# DE VUELO"::text, ''), '\D', '', 'g'), '0') AS vuelo,
               coalesce(public._conci_grupo_aerolinea(o."AEROLINEA"::text, o.cierre_aerolinea_reportada::text), '?') AS grupo,
               upper(left(btrim(coalesce(o."TIPO DE MANIFIESTO"::text, '')), 3)) AS sentido,
               public._aifa_fecha_manifiesto(o."FECHA"::text, o."_portal_flight_date"::date) AS fecha
          FROM public."Conciliación Manifiestos" o
         WHERE ltrim(regexp_replace(coalesce(o."# DE VUELO"::text, ''), '\D', '', 'g'), '0')
               IN (SELECT c.vuelo FROM candidatos c WHERE c.vuelo <> '')
           AND NOT coalesce(o."INFORMATIVO", false)
           AND coalesce(public._aifa_safe_numeric(o."TOTAL PAX"::text), 0) = 0
           AND coalesce(public._aifa_safe_numeric(o."KGS. DE CARGA NACIONAL"::text), 0)
             + coalesce(public._aifa_safe_numeric(o."KGS. DE CARGA INTERNACIONAL"::text), 0)
             + coalesce(public._aifa_safe_numeric(o."KG DE CARGA TOTAL"::text), 0) > 0
    ),
    con_kilos AS (
        SELECT c.*,
               CASE WHEN c.nac = 0 AND c.inter = 0 AND NOT c.es_int THEN c.total ELSE c.nac END AS obj_nac,
               CASE WHEN c.nac = 0 AND c.inter = 0 AND c.es_int THEN c.total ELSE c.inter END AS obj_int,
               coalesce(t.nac, 0) AS ya_nac,
               coalesce(t.inter, 0) AS ya_int,
               (EXISTS (SELECT 1 FROM externo e
                         WHERE e.mid = c.id
                            OR (e.vuelo = c.vuelo AND e.sentido = c.sentido AND e.fecha = c.fecha AND e.grupo = c.grupo))
                OR EXISTS (SELECT 1 FROM aparte o
                            WHERE o.id <> c.id
                              AND o.vuelo = c.vuelo
                              AND o.sentido = c.sentido
                              AND o.fecha = c.fecha
                              AND o.grupo = c.grupo)) AS ya_registrada
          FROM candidatos c
          LEFT JOIN tomado t ON t.mid = c.id
    ),
    diferencia AS (
        SELECT k.id, k.fila,
               (CASE WHEN k.ya_registrada THEN 0 ELSE k.obj_nac END) - k.ya_nac AS d_nac,
               (CASE WHEN k.ya_registrada THEN 0 ELSE k.obj_int END) - k.ya_int AS d_int
          FROM con_kilos k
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

-- Resumen del lote (075) con la carga mixta sólo a pedido.
DROP FUNCTION IF EXISTS public.conciliacion_resumen_lote_abierto();
DROP FUNCTION IF EXISTS public.conciliacion_resumen_lote_abierto(boolean);
CREATE FUNCTION public.conciliacion_resumen_lote_abierto(p_con_mixta boolean DEFAULT false)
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
    v_n_pax integer := 0;
    v_n_carga integer := 0;
    v_fijo_pax jsonb := '{}'::jsonb;
    v_fijo_carga jsonb := '{}'::jsonb;
    v_aj_pax integer := 0;
    v_aj_carga integer := 0;
    v_ajt_pax jsonb := '{}'::jsonb;
    v_ajt_carga jsonb := '{}'::jsonb;
    v_ult_tipo jsonb;
    v_ultima_tipo date;
    v_mixta_n integer;
    v_mixta_kg numeric;
    v_tot jsonb;
    v_es_carga boolean;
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

    FOR m IN
        SELECT to_jsonb(mm) AS fila
          FROM public."Conciliación Manifiestos" mm
         WHERE mm.cierre_id IS NULL
           AND mm.cierre_capturado_en IS NOT NULL
           AND mm.cierre_capturado_en >= v_baseline
    LOOP
        v_tot := public._conci_totales_numericos(m.fila);
        v_total := v_total + 1;
        v_totales_fijo := public._conci_jsonb_sum_numerico(v_totales_fijo, v_tot);
        v_es_carga := coalesce((public._conci_clasificacion_reportable(m.fila) ->> 'es_carga')::boolean, false);
        IF v_es_carga THEN
            v_n_carga := v_n_carga + 1;
            v_fijo_carga := public._conci_jsonb_sum_numerico(v_fijo_carga, v_tot);
        ELSE
            v_n_pax := v_n_pax + 1;
            v_fijo_pax := public._conci_jsonb_sum_numerico(v_fijo_pax, v_tot);
        END IF;
    END LOOP;

    FOR a IN
        SELECT aa.delta_numerico, aa.datos_antes, aa.datos_despues
          FROM public.conciliacion_ajustes aa
         WHERE aa.estado = 'pendiente'
    LOOP
        v_ajustes_pendientes := v_ajustes_pendientes + 1;
        v_totales_ajustes := public._conci_jsonb_sum_numerico(v_totales_ajustes, a.delta_numerico);
        IF public._conci_ajuste_es_de_tipo(a.datos_antes, a.datos_despues, 'pasajeros') THEN
            v_aj_pax := v_aj_pax + 1;
            v_ajt_pax := public._conci_jsonb_sum_numerico(v_ajt_pax, a.delta_numerico);
        END IF;
        IF public._conci_ajuste_es_de_tipo(a.datos_antes, a.datos_despues, 'carga') THEN
            v_aj_carga := v_aj_carga + 1;
            v_ajt_carga := public._conci_jsonb_sum_numerico(v_ajt_carga, a.delta_numerico);
        END IF;
    END LOOP;

    IF coalesce(p_con_mixta, false) THEN
        SELECT count(*), coalesce(sum(p.kg_nacional + p.kg_internacional), 0)
          INTO v_mixta_n, v_mixta_kg
          FROM public._conci_carga_mixta_pendiente(clock_timestamp()) p;
    END IF;

    FOREACH v_tipo IN ARRAY ARRAY['pasajeros', 'carga'] LOOP
        v_ult_tipo := NULL; v_ultima_tipo := NULL;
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

        v_por_tipo := v_por_tipo || jsonb_build_object(v_tipo, jsonb_build_object(
            'total_manifiestos', CASE WHEN v_tipo = 'carga' THEN v_n_carga ELSE v_n_pax END,
            'ajustes_pendientes', CASE WHEN v_tipo = 'carga' THEN v_aj_carga ELSE v_aj_pax END,
            'totales_fijo', CASE WHEN v_tipo = 'carga' THEN v_fijo_carga ELSE v_fijo_pax END,
            'totales_ajustes', CASE WHEN v_tipo = 'carga' THEN v_ajt_carga ELSE v_ajt_pax END,
            'totales_reportados', CASE WHEN v_tipo = 'carga'
                THEN public._conci_jsonb_sum_numerico(v_fijo_carga, v_ajt_carga)
                ELSE public._conci_jsonb_sum_numerico(v_fijo_pax, v_ajt_pax) END,
            -- null = no se calculó (sin p_con_mixta).
            'carga_mixta_manifiestos', CASE WHEN v_tipo = 'carga' THEN v_mixta_n ELSE 0 END,
            'carga_mixta_kg', CASE WHEN v_tipo = 'carga' THEN v_mixta_kg ELSE 0 END,
            'ultimo_cierre', v_ult_tipo,
            'cierre_de_hoy_realizado', (v_ultima_tipo IS NOT NULL AND v_ultima_tipo >= v_hoy),
            'siguiente_fecha_corte', greatest(v_hoy, coalesce(v_ultima_tipo + 1, v_hoy))
        ));
    END LOOP;

    SELECT jsonb_build_object('cierre_id', c.id, 'fecha_corte', c.fecha_corte, 'tipo', c.tipo,
                              'cerrado_en', c.cerrado_en, 'cerrado_por_nombre', c.cerrado_por_nombre,
                              'total_manifiestos', c.total_manifiestos, 'total_ajustes', c.total_ajustes,
                              'totales_reportados', c.totales_reportados)
      INTO v_ultimo
      FROM public.conciliacion_cierres_subsecretaria c
     ORDER BY c.fecha_corte DESC, c.id DESC
     LIMIT 1;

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
REVOKE ALL ON FUNCTION public.conciliacion_resumen_lote_abierto(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.conciliacion_resumen_lote_abierto(boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Para ver qué tomaría hoy el cierre de carga (como superusuario):
--   SELECT manifiesto_id, datos ->> 'AEROLINEA' AS aerolinea, datos ->> '# DE VUELO' AS vuelo,
--          datos ->> 'FECHA' AS fecha, kg_nacional, kg_internacional
--     FROM public._conci_carga_mixta_pendiente(clock_timestamp());
