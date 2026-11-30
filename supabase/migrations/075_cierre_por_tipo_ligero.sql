-- =============================================================================
-- 075 · Cierre por tipo (074) LIGERO: el resumen del lote y la carga mixta sin
--       recorrer la tabla completa
-- (selecciona todo y Run). Se puede volver a correr. Corre ESTO PRIMERO en
-- cuanto la base vuelva a responder.
--
-- Problema (30/11/2026): con 074 la base dejó de responder. La página pide
-- conciliacion_resumen_lote_abierto() cada vez que se refresca la tabla de
-- Manifiestos, en cada computadora, y esa versión:
--   · recorría el lote abierto tres veces;
--   · para la carga mixta clasificaba todo lo capturado desde el baseline y,
--     por cada vuelo de pasajeros con kilos, volvía a recorrer TODA la tabla
--     de manifiestos buscando su renglón de carga aparte.
--
-- Ahora:
--   · _conci_carga_mixta_pendiente primero se queda, con comparaciones
--     simples, con lo capturado desde el 30/11 que trae kilos (o que ya tiene
--     carga mixta tomada); sólo a eso lo clasifica, y el renglón de carga
--     aparte se busca dentro de ese mismo conjunto, no en la tabla.
--   · El resumen recorre el lote abierto UNA vez y clasifica cada fila una
--     sola vez.
-- Mismas reglas y mismos resultados que 074.
-- =============================================================================
BEGIN;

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
    WITH tomado AS (
        SELECT x.manifiesto_id AS mid, sum(x.kg_nacional) AS nac, sum(x.kg_internacional) AS inter
          FROM public.conciliacion_carga_mixta x
         GROUP BY x.manifiesto_id
    ),
    -- Sólo comparaciones simples: capturado desde el baseline, no
    -- informativo, y con kilos (o con carga mixta ya tomada). Sin llamar
    -- funciones por cada fila de la tabla.
    base AS MATERIALIZED (
        SELECT m.id,
               to_jsonb(m) AS fila,
               m.cierre_id,
               m.cierre_es_carga_reportado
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
    -- Ya con pocas filas: fecha, cifras y clasificación.
    datos_base AS MATERIALIZED (
        SELECT b.id, b.fila, b.cierre_id, b.cierre_es_carga_reportado,
               public._aifa_fecha_manifiesto(b.fila ->> 'FECHA', nullif(b.fila ->> '_portal_flight_date', '')::date) AS fecha,
               coalesce(public._aifa_safe_numeric(b.fila ->> 'TOTAL PAX'), 0) AS pax,
               coalesce(public._aifa_safe_numeric(b.fila ->> 'KGS. DE CARGA NACIONAL'), 0) AS nac,
               coalesce(public._aifa_safe_numeric(b.fila ->> 'KGS. DE CARGA INTERNACIONAL'), 0) AS inter,
               coalesce(public._aifa_safe_numeric(b.fila ->> 'KG DE CARGA TOTAL'), 0) AS total,
               upper(coalesce(b.fila ->> 'TIPO DE OPERACIÓN', '')) LIKE '%INTERNAC%' AS es_int,
               btrim(coalesce(b.fila ->> '# DE VUELO', '')) AS vuelo,
               upper(btrim(coalesce(b.fila ->> 'AEROLINEA', ''))) AS aerolinea,
               upper(left(btrim(coalesce(b.fila ->> 'TIPO DE MANIFIESTO', '')), 3)) AS sentido
          FROM base b
    ),
    fechados AS MATERIALIZED (
        SELECT d.* FROM datos_base d WHERE d.fecha >= v_desde
    ),
    candidatos AS (
        SELECT f.*
          FROM fechados f
         WHERE CASE WHEN f.cierre_id IS NOT NULL THEN f.cierre_es_carga_reportado IS FALSE
                    ELSE NOT coalesce((public._conci_clasificacion_reportable(f.fila) ->> 'es_carga')::boolean, false) END
    ),
    con_kilos AS (
        SELECT c.*,
               CASE WHEN c.nac = 0 AND c.inter = 0 AND NOT c.es_int THEN c.total ELSE c.nac END AS obj_nac,
               CASE WHEN c.nac = 0 AND c.inter = 0 AND c.es_int THEN c.total ELSE c.inter END AS obj_int,
               coalesce(t.nac, 0) AS ya_nac,
               coalesce(t.inter, 0) AS ya_int,
               -- Renglón de carga aparte del mismo vuelo, dentro de lo ya filtrado.
               EXISTS (SELECT 1 FROM fechados o
                        WHERE o.id <> c.id
                          AND o.vuelo = c.vuelo
                          AND o.aerolinea = c.aerolinea
                          AND o.sentido = c.sentido
                          AND o.fecha = c.fecha
                          AND o.pax = 0
                          AND o.nac + o.inter + o.total > 0) AS tiene_renglon_carga
          FROM candidatos c
          LEFT JOIN tomado t ON t.mid = c.id
    ),
    diferencia AS (
        SELECT k.id, k.fila,
               (CASE WHEN k.tiene_renglon_carga THEN 0 ELSE k.obj_nac END) - k.ya_nac AS d_nac,
               (CASE WHEN k.tiene_renglon_carga THEN 0 ELSE k.obj_int END) - k.ya_int AS d_int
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

-- Resumen del lote: una sola pasada por lo abierto.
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
    v_mixta_n integer := 0;
    v_mixta_kg numeric := 0;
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

    -- Lo abierto, una vez: se clasifica una sola vez por fila.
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

    SELECT count(*), coalesce(sum(p.kg_nacional + p.kg_internacional), 0)
      INTO v_mixta_n, v_mixta_kg
      FROM public._conci_carga_mixta_pendiente(clock_timestamp()) p;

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
REVOKE ALL ON FUNCTION public.conciliacion_resumen_lote_abierto() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.conciliacion_resumen_lote_abierto() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
