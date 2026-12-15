-- =============================================================================
-- 080 · Conciliación del mes (selecciona todo y Run). Se puede volver a correr.
--
-- En los primeros 15 días de cada mes, lo que se cerró en el mes en curso con
-- FECHA del mes anterior pasa al mes anterior (ejemplo, 14/12/2026: 15,194
-- pasajeros y 981 t de noviembre registrados en diciembre):
--   · el cierre del último día del mes anterior suma la diferencia al mes, al
--     año y al histórico;
--   · desde el cierre del ajuste, el acumulado del mes en curso la resta (en
--     enero también el año); el histórico no cambia.
-- Los manifiestos no se tocan (ya traen su FECHA): sólo cambian los
-- acumulados del oficio y del SWEAR (js/conci-saldos-oficio.js, deltaAjustes).
--
--   · conciliacion_ajustes_mes: un renglón por mes ajustado, con la
--     diferencia, el cierre con que se hizo, el mensaje enviado, quién y cuándo.
--   · conciliacion_registrar_ajuste_mes(...): lo registra el botón
--     "Conciliación del mes" tras el previo y la contraseña. Sólo del 1 al 15,
--     el mes anterior, con un cierre de este mes, por quien puede cerrar, con
--     reautenticación reciente y una sola vez por mes.
-- =============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS public.conciliacion_ajustes_mes (
    id                    bigserial PRIMARY KEY,
    mes                   date NOT NULL UNIQUE CHECK (extract(day FROM mes) = 1),
    fecha_corte           date NOT NULL,
    pasajeros             jsonb NOT NULL,
    carga                 jsonb NOT NULL,
    mensaje               text NOT NULL DEFAULT '',
    realizado_por         uuid NOT NULL,
    realizado_por_nombre  text NOT NULL,
    realizado_en          timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (fecha_corte > mes AND date_trunc('month', fecha_corte)::date = (mes + interval '1 month')::date)
);
ALTER TABLE public.conciliacion_ajustes_mes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS conciliacion_ajustes_mes_select ON public.conciliacion_ajustes_mes;
CREATE POLICY conciliacion_ajustes_mes_select
    ON public.conciliacion_ajustes_mes FOR SELECT TO authenticated
    USING (auth.role() = 'authenticated');
REVOKE ALL ON public.conciliacion_ajustes_mes FROM PUBLIC, anon;
GRANT SELECT ON public.conciliacion_ajustes_mes TO authenticated;
COMMENT ON TABLE public.conciliacion_ajustes_mes IS
    'Conciliación del mes (080): lo cerrado en un mes con FECHA del mes anterior, que pasa al mes anterior. '
    'pasajeros = {pax, ops}, carga = {ton, ops}, cada uno {total, nacional, internacional}. '
    'Sólo lo escribe conciliacion_registrar_ajuste_mes.';

-- Una tercia {total, nacional, internacional} de enteros >= 0 que cuadra.
CREATE OR REPLACE FUNCTION public._conci_tercia_valida(p jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
    SELECT CASE
        WHEN jsonb_typeof(p) IS DISTINCT FROM 'object'
          OR jsonb_typeof(p -> 'total') IS DISTINCT FROM 'number'
          OR jsonb_typeof(p -> 'nacional') IS DISTINCT FROM 'number'
          OR jsonb_typeof(p -> 'internacional') IS DISTINCT FROM 'number' THEN false
        ELSE (p ->> 'nacional')::numeric >= 0 AND (p ->> 'internacional')::numeric >= 0
         AND (p ->> 'nacional')::numeric = trunc((p ->> 'nacional')::numeric)
         AND (p ->> 'internacional')::numeric = trunc((p ->> 'internacional')::numeric)
         AND (p ->> 'total')::numeric = (p ->> 'nacional')::numeric + (p ->> 'internacional')::numeric
    END;
$$;

CREATE OR REPLACE FUNCTION public.conciliacion_registrar_ajuste_mes(
    p_mes date, p_fecha_corte date, p_pasajeros jsonb, p_carga jsonb, p_mensaje text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_hoy date := (clock_timestamp() AT TIME ZONE 'America/Mexico_City')::date;
    v_mes date := (date_trunc('month', v_hoy) - interval '1 month')::date;
    v_nombre text;
    v_fila public.conciliacion_ajustes_mes;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '28000';
    END IF;
    IF NOT public.conciliacion_puede_cerrar_subsecretaria() THEN
        RAISE EXCEPTION 'No tienes privilegio para la Conciliación del mes.' USING ERRCODE = '42501';
    END IF;
    IF NOT public._conci_reautenticacion_reciente(300) THEN
        RAISE EXCEPTION 'Se requiere confirmar tu contraseña recientemente para esta acción. Vuelve a intentarlo.'
            USING ERRCODE = '28000';
    END IF;
    IF extract(day FROM v_hoy) > 15 THEN
        RAISE EXCEPTION 'La Conciliación del mes se hace del 1 al 15 de cada mes.' USING ERRCODE = '22023';
    END IF;
    IF p_mes IS DISTINCT FROM v_mes THEN
        RAISE EXCEPTION 'Sólo se puede ajustar el mes anterior (%).', to_char(v_mes, 'MM/YYYY') USING ERRCODE = '22023';
    END IF;
    IF p_fecha_corte IS NULL OR p_fecha_corte < date_trunc('month', v_hoy)::date OR p_fecha_corte > v_hoy THEN
        RAISE EXCEPTION 'El ajuste va con un Cierre de Subsecretaría de este mes, hasta hoy.' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.conciliacion_cierres_subsecretaria c WHERE c.fecha_corte = p_fecha_corte) THEN
        RAISE EXCEPTION 'No hay Cierre de Subsecretaría del %.', to_char(p_fecha_corte, 'DD/MM/YYYY') USING ERRCODE = 'P0002';
    END IF;
    IF NOT (public._conci_tercia_valida(p_pasajeros -> 'pax') AND public._conci_tercia_valida(p_pasajeros -> 'ops')
            AND public._conci_tercia_valida(p_carga -> 'ton') AND public._conci_tercia_valida(p_carga -> 'ops')) THEN
        RAISE EXCEPTION 'Las cantidades del ajuste no son válidas.' USING ERRCODE = '22023';
    END IF;

    PERFORM public._conci_lock_contabilidad();
    IF EXISTS (SELECT 1 FROM public.conciliacion_ajustes_mes a WHERE a.mes = p_mes) THEN
        RAISE EXCEPTION 'El ajuste de % ya se realizó.', to_char(p_mes, 'MM/YYYY') USING ERRCODE = '23505';
    END IF;

    v_nombre := public._conci_usuario_nombre();
    INSERT INTO public.conciliacion_ajustes_mes
        (mes, fecha_corte, pasajeros, carga, mensaje, realizado_por, realizado_por_nombre)
    VALUES
        (p_mes, p_fecha_corte,
         jsonb_build_object('pax', p_pasajeros -> 'pax', 'ops', p_pasajeros -> 'ops'),
         jsonb_build_object('ton', p_carga -> 'ton', 'ops', p_carga -> 'ops'),
         coalesce(p_mensaje, ''), auth.uid(), v_nombre)
    RETURNING * INTO v_fila;

    RETURN to_jsonb(v_fila);
END;
$$;
REVOKE ALL ON FUNCTION public.conciliacion_registrar_ajuste_mes(date, date, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conciliacion_registrar_ajuste_mes(date, date, jsonb, jsonb, text) TO authenticated;
COMMENT ON FUNCTION public.conciliacion_registrar_ajuste_mes(date, date, jsonb, jsonb, text) IS
    'Conciliación del mes (080): registra lo cerrado este mes con FECHA del mes anterior. Del 1 al 15, una vez por '
    'mes, por quien puede cerrar, con reautenticación reciente.';

NOTIFY pgrst, 'reload schema';

COMMIT;
