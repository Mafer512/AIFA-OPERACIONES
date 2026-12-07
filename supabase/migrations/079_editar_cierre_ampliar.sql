-- =============================================================================
-- 079 · Editar cerrado: ampliar el Cierre de Subsecretaría DEL DÍA
-- (selecciona todo y Run). Se puede volver a correr. Requiere la 078.
--
-- Ejemplo: a las 12:00 se cerró pasajeros con 10 pasajeros; a las 16:00 hay
-- 25 más pendientes y se quiere que entren al cierre de hoy (35).
--
--   · conciliacion_ampliacion_tomar_lista(tipo): congela la lista de lo
--     pendiente (como la 078) y devuelve también lo que YA tiene el cierre de
--     hoy de ese tipo, para ver "ya cerrado | nuevo | total" y el Excel.
--   · conciliacion_ampliar_cierre(lista, motivo, seleccion): agrega al MISMO
--     cierre de hoy (misma fecha de corte):
--       - todo lo de la lista (seleccion NULL), o
--       - "hasta una cantidad": por tipo, los primeros manifiestos de la lista
--         en ORDEN DE CAPTURA, sin saltarse ninguno (el servidor lo verifica).
--         Los ajustes pendientes de ese tipo quedan para el siguiente cierre.
--     Igual que la 078: si algo de lo que entra cambió desde que se congeló la
--     lista, no amplía nada y dice qué. Motivo obligatorio.
--   · Sólo el cierre del día en curso, por los mismos que pueden cerrar.
--   · Registro: conciliacion_cierres_ampliaciones guarda el cierre ANTERIOR
--     y el EDITADO (cabecera completa), quién, cuándo, motivo, modo, la
--     cantidad pedida y qué manifiestos, carga mixta y ajustes se agregaron.
-- =============================================================================
BEGIN;

-- 1) Cabecera: cuántas veces se amplió y cuándo fue la última.
ALTER TABLE public.conciliacion_cierres_subsecretaria
    ADD COLUMN IF NOT EXISTS ampliaciones integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS ampliado_en timestamptz;

-- 2) La lista congelada sabe si es para cerrar o para ampliar.
ALTER TABLE public.conciliacion_cierre_fotos
    ADD COLUMN IF NOT EXISTS modo text NOT NULL DEFAULT 'cierre',
    ADD COLUMN IF NOT EXISTS cierres jsonb;

-- 3) Registro de ampliaciones: el cierre anterior y el editado.
CREATE TABLE IF NOT EXISTS public.conciliacion_cierres_ampliaciones (
    id                   bigserial PRIMARY KEY,
    cierre_id            bigint NOT NULL REFERENCES public.conciliacion_cierres_subsecretaria(id),
    tipo                 text NOT NULL,
    modo                 text NOT NULL CHECK (modo IN ('todo', 'cantidad')),
    objetivo             jsonb,
    motivo               text NOT NULL,
    ampliado_por         uuid NOT NULL,
    ampliado_por_nombre  text NOT NULL,
    ampliado_en          timestamptz NOT NULL DEFAULT clock_timestamp(),
    lista_congelada_en   timestamptz NOT NULL,
    cierre_anterior      jsonb NOT NULL,
    cierre_editado       jsonb NOT NULL,
    manifiestos          bigint[] NOT NULL DEFAULT '{}',
    carga_mixta          bigint[] NOT NULL DEFAULT '{}',
    ajustes              bigint[] NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_conciliacion_cierres_ampliaciones_cierre
    ON public.conciliacion_cierres_ampliaciones (cierre_id);
ALTER TABLE public.conciliacion_cierres_ampliaciones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS conciliacion_cierres_ampliaciones_select ON public.conciliacion_cierres_ampliaciones;
CREATE POLICY conciliacion_cierres_ampliaciones_select
    ON public.conciliacion_cierres_ampliaciones FOR SELECT TO authenticated
    USING (auth.role() = 'authenticated');
REVOKE ALL ON public.conciliacion_cierres_ampliaciones FROM PUBLIC, anon;
GRANT SELECT ON public.conciliacion_cierres_ampliaciones TO authenticated;
COMMENT ON TABLE public.conciliacion_cierres_ampliaciones IS
    'Cada ampliación de un Cierre de Subsecretaría del día (079): cabecera anterior y editada, quién, cuándo, '
    'motivo, modo (todo / cantidad), cantidad pedida y lo agregado. Sólo la escribe conciliacion_ampliar_cierre.';

-- 4) Qué cambió entre dos contenidos de lista congelada (para el mensaje).
CREATE OR REPLACE FUNCTION public._conci_foto_diferencias(p_antes jsonb, p_ahora jsonb)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_cambiados text[];
    v_salen text[];
    v_entran text[];
    v_partes text[] := ARRAY[]::text[];
    v_lista text;
BEGIN
    SELECT coalesce(array_agg(k ORDER BY k::bigint), ARRAY[]::text[]) INTO v_cambiados
      FROM jsonb_object_keys(p_antes -> 'manifiestos') k
     WHERE (p_ahora -> 'manifiestos') ? k
       AND (p_ahora -> 'manifiestos' ->> k) IS DISTINCT FROM (p_antes -> 'manifiestos' ->> k);
    SELECT coalesce(array_agg(k ORDER BY k::bigint), ARRAY[]::text[]) INTO v_salen
      FROM jsonb_object_keys(p_antes -> 'manifiestos') k
     WHERE NOT (p_ahora -> 'manifiestos') ? k;
    SELECT coalesce(array_agg(k ORDER BY k::bigint), ARRAY[]::text[]) INTO v_entran
      FROM jsonb_object_keys(p_ahora -> 'manifiestos') k
     WHERE NOT (p_antes -> 'manifiestos') ? k;

    IF cardinality(v_cambiados) > 0 THEN
        SELECT string_agg(coalesce(nullif(btrim(concat_ws(' ', m."AEROLINEA", m."# DE VUELO",
                    CASE WHEN nullif(btrim(m."FECHA"::text), '') IS NOT NULL THEN 'del ' || m."FECHA"::text END)), ''), 'id ' || m.id), ', ' ORDER BY m.id)
          INTO v_lista
          FROM public."Conciliación Manifiestos" m
         WHERE m.id::text = ANY (v_cambiados[1:8]);
        v_partes := v_partes || format('%s manifiesto(s) se editaron (%s%s)', cardinality(v_cambiados), v_lista,
            CASE WHEN cardinality(v_cambiados) > 8 THEN ', …' ELSE '' END);
    END IF;
    IF cardinality(v_salen) > 0 THEN
        SELECT string_agg(coalesce(
                   (SELECT nullif(btrim(concat_ws(' ', m."AEROLINEA", m."# DE VUELO",
                        CASE WHEN nullif(btrim(m."FECHA"::text), '') IS NOT NULL THEN 'del ' || m."FECHA"::text END)), '')
                      FROM public."Conciliación Manifiestos" m WHERE m.id::text = k),
                   'id ' || k || ', eliminado'), ', ')
          INTO v_lista
          FROM unnest(v_salen[1:8]) k;
        v_partes := v_partes || format('%s manifiesto(s) ya no entran: se eliminaron, se cerraron o cambiaron de pasajeros a carga o al revés (%s%s)',
            cardinality(v_salen), v_lista, CASE WHEN cardinality(v_salen) > 8 THEN ', …' ELSE '' END);
    END IF;
    IF cardinality(v_entran) > 0 THEN
        SELECT string_agg(coalesce(nullif(btrim(concat_ws(' ', m."AEROLINEA", m."# DE VUELO",
                    CASE WHEN nullif(btrim(m."FECHA"::text), '') IS NOT NULL THEN 'del ' || m."FECHA"::text END)), ''), 'id ' || m.id), ', ' ORDER BY m.id)
          INTO v_lista
          FROM public."Conciliación Manifiestos" m
         WHERE m.id::text = ANY (v_entran[1:8]);
        v_partes := v_partes || format('%s manifiesto(s) ahora entrarían y no venían en la lista congelada (%s%s)', cardinality(v_entran), v_lista,
            CASE WHEN cardinality(v_entran) > 8 THEN ', …' ELSE '' END);
    END IF;
    IF (p_ahora -> 'ajustes') IS DISTINCT FROM (p_antes -> 'ajustes') THEN
        v_partes := v_partes || 'cambiaron los ajustes autorizados que entran'::text;
    END IF;
    IF (p_ahora -> 'mixta') IS DISTINCT FROM (p_antes -> 'mixta') THEN
        v_partes := v_partes || 'cambió la carga de los vuelos de pasajeros (carga mixta)'::text;
    END IF;
    IF cardinality(v_partes) = 0 AND p_ahora IS DISTINCT FROM p_antes THEN
        v_partes := ARRAY['cambió el contenido del lote'];
    END IF;
    RETURN v_partes;
END;
$$;
REVOKE ALL ON FUNCTION public._conci_foto_diferencias(jsonb, jsonb) FROM PUBLIC, anon, authenticated;

-- 5) Agregar a un cierre existente, dentro de la transacción y con el lock.
--    p_ids: los manifiestos; p_mixta_ids: la carga mixta (NULL = toda la
--    pendiente); p_con_ajustes: si entran los ajustes pendientes del tipo.
CREATE OR REPLACE FUNCTION public._conci_ampliar_tipo(
    p_cierre_id   bigint,
    p_tipo        text,
    p_instante    timestamptz,
    p_fecha_corte date,
    p_ids         bigint[],
    p_mixta_ids   bigint[],
    p_con_ajustes boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_antes jsonb;
    v_despues jsonb;
    v_ids bigint[] := ARRAY[]::bigint[];
    v_ajuste_ids bigint[] := ARRAY[]::bigint[];
    v_mixta_ids bigint[] := ARRAY[]::bigint[];
    v_fijo jsonb := '{}'::jsonb;
    v_ajt jsonb := '{}'::jsonb;
    v_mix jsonb := '{}'::jsonb;
    m record;
    a record;
    x record;
BEGIN
    SELECT to_jsonb(c) INTO v_antes
      FROM public.conciliacion_cierres_subsecretaria c
     WHERE c.id = p_cierre_id
       FOR UPDATE;
    IF v_antes IS NULL THEN
        RAISE EXCEPTION 'No se encontró el cierre %.', p_cierre_id USING ERRCODE = 'P0002';
    END IF;

    FOR m IN
        SELECT *
          FROM public."Conciliación Manifiestos" mm
         WHERE mm.id = ANY (coalesce(p_ids, ARRAY[]::bigint[]))
           AND mm.cierre_id IS NULL
         ORDER BY mm.id
           FOR UPDATE
    LOOP
        v_ids := array_append(v_ids, m.id);
        v_fijo := public._conci_jsonb_sum_numerico(v_fijo, public._conci_totales_numericos(to_jsonb(m)));
    END LOOP;
    IF cardinality(v_ids) <> cardinality(coalesce(p_ids, ARRAY[]::bigint[])) THEN
        RAISE EXCEPTION 'Algún manifiesto de la lista ya no está pendiente. No se amplió nada; actualiza la lista.'
            USING ERRCODE = '40001', HINT = 'conci_foto_cambio';
    END IF;

    IF p_con_ajustes THEN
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
            v_ajt := public._conci_jsonb_sum_numerico(v_ajt, a.delta_numerico);
        END LOOP;
    END IF;

    CREATE TEMP TABLE IF NOT EXISTS _conci_mixta_ampliar (
        manifiesto_id bigint, kg_nacional numeric, kg_internacional numeric, datos jsonb
    ) ON COMMIT DROP;
    TRUNCATE _conci_mixta_ampliar;
    IF p_tipo = 'carga' THEN
        INSERT INTO _conci_mixta_ampliar
        SELECT * FROM public._conci_carga_mixta_pendiente(p_instante) p
         WHERE p_mixta_ids IS NULL OR p.manifiesto_id = ANY (p_mixta_ids);
        FOR x IN SELECT * FROM _conci_mixta_ampliar ORDER BY manifiesto_id LOOP
            v_mixta_ids := array_append(v_mixta_ids, x.manifiesto_id);
            v_mix := public._conci_jsonb_sum_numerico(v_mix, jsonb_build_object(
                'KGS. DE CARGA NACIONAL', x.kg_nacional,
                'KGS. DE CARGA INTERNACIONAL', x.kg_internacional,
                'KG DE CARGA TOTAL', x.kg_nacional + x.kg_internacional));
        END LOOP;
    END IF;

    IF cardinality(v_ids) = 0 AND cardinality(v_ajuste_ids) = 0 AND cardinality(v_mixta_ids) = 0 THEN
        RETURN jsonb_build_object('tipo', p_tipo, 'vacio', true, 'cierre_id', p_cierre_id,
                                  'total_manifiestos', 0, 'total_ajustes_consumidos', 0, 'total_carga_mixta', 0);
    END IF;

    UPDATE public.conciliacion_cierres_subsecretaria cc
       SET total_manifiestos   = cc.total_manifiestos + cardinality(v_ids),
           total_ajustes       = cc.total_ajustes + cardinality(v_ajuste_ids),
           total_carga_mixta   = cc.total_carga_mixta + cardinality(v_mixta_ids),
           totales_fijo        = public._conci_jsonb_sum_numerico(cc.totales_fijo, v_fijo),
           totales_ajustes     = public._conci_jsonb_sum_numerico(cc.totales_ajustes, v_ajt),
           totales_carga_mixta = public._conci_jsonb_sum_numerico(cc.totales_carga_mixta, v_mix),
           totales_reportados  = public._conci_jsonb_sum_numerico(cc.totales_reportados,
                                    public._conci_jsonb_sum_numerico(public._conci_jsonb_sum_numerico(v_fijo, v_ajt), v_mix)),
           ampliaciones        = cc.ampliaciones + 1,
           ampliado_en         = clock_timestamp()
     WHERE cc.id = p_cierre_id
    RETURNING to_jsonb(cc) INTO v_despues;

    IF cardinality(v_ajuste_ids) > 0 THEN
        UPDATE public.conciliacion_ajustes
           SET estado = 'aplicado', cierre_aplicacion_id = p_cierre_id, aplicado_en = p_instante
         WHERE id = ANY (v_ajuste_ids);
    END IF;

    IF cardinality(v_mixta_ids) > 0 THEN
        INSERT INTO public.conciliacion_carga_mixta (cierre_id, manifiesto_id, kg_nacional, kg_internacional, datos)
        SELECT p_cierre_id, t.manifiesto_id, t.kg_nacional, t.kg_internacional, t.datos
          FROM _conci_mixta_ampliar t;
    END IF;

    IF cardinality(v_ids) > 0 THEN
        PERFORM public._conci_permitir_escritura_cerrada();

        UPDATE public."Conciliación Manifiestos"
           SET cierre_id = p_cierre_id,
               "CIERRE SUBSECRETARIA" = to_char(p_fecha_corte, 'DD/MM/YYYY'),
               cierre_es_carga_reportado = ((public._conci_clasificacion_reportable(to_jsonb("Conciliación Manifiestos")) ->> 'es_carga')::boolean),
               cierre_aerolinea_reportada = public._conci_clasificacion_reportable(to_jsonb("Conciliación Manifiestos")) ->> 'aerolinea'
         WHERE id = ANY (v_ids);

        INSERT INTO public.conciliacion_cierres_snapshot (cierre_id, manifiesto_id, datos_snapshot)
        SELECT p_cierre_id, mm.id, to_jsonb(mm)
          FROM public."Conciliación Manifiestos" mm
         WHERE mm.id = ANY (v_ids);

        PERFORM public._conci_fin_escritura_cerrada();
    END IF;

    RETURN jsonb_build_object(
        'tipo', p_tipo,
        'vacio', false,
        'cierre_id', p_cierre_id,
        'fecha_corte', p_fecha_corte,
        'total_manifiestos', cardinality(v_ids),
        'total_ajustes_consumidos', cardinality(v_ajuste_ids),
        'total_carga_mixta', cardinality(v_mixta_ids),
        'manifiestos', to_jsonb(v_ids),
        'ajustes', to_jsonb(v_ajuste_ids),
        'carga_mixta', to_jsonb(v_mixta_ids),
        'cierre_anterior', v_antes,
        'cierre_editado', v_despues
    );
END;
$$;
REVOKE ALL ON FUNCTION public._conci_ampliar_tipo(bigint, text, timestamptz, date, bigint[], bigint[], boolean) FROM PUBLIC, anon, authenticated;

-- 6) Congelar la lista para ampliar el cierre de hoy.
CREATE OR REPLACE FUNCTION public.conciliacion_ampliacion_tomar_lista(p_tipo text DEFAULT 'ambos')
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_tipos text[];
    v_tipo text;
    v_baseline timestamptz;
    v_instante timestamptz;
    v_hoy date;
    v_cierre record;
    v_cierres jsonb := '{}'::jsonb;
    v_cerrados jsonb := '{}'::jsonb;
    v_contenido jsonb;
    v_id uuid;
    v_expira timestamptz;
    v_filas jsonb;
    v_ajustes jsonb;
    v_mixta jsonb := '[]'::jsonb;
    v_etiqueta text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '28000';
    END IF;
    IF NOT public.conciliacion_puede_cerrar_subsecretaria() THEN
        RAISE EXCEPTION 'No tienes privilegio para editar el Cierre de Subsecretaría.' USING ERRCODE = '42501';
    END IF;

    p_tipo := lower(btrim(coalesce(p_tipo, 'ambos')));
    IF p_tipo NOT IN ('ambos', 'pasajeros', 'carga') THEN
        RAISE EXCEPTION 'Tipo de cierre inválido: % (pasajeros, carga o ambos).', p_tipo USING ERRCODE = '22023';
    END IF;
    v_tipos := CASE p_tipo WHEN 'ambos' THEN ARRAY['pasajeros', 'carga'] ELSE ARRAY[p_tipo] END;

    SELECT c.baseline_en INTO v_baseline FROM public.conciliacion_cierre_config c WHERE c.id;
    IF v_baseline IS NULL THEN
        RAISE EXCEPTION 'Falta la configuración de activación del Cierre de Subsecretaría (conciliacion_cierre_config).'
            USING ERRCODE = 'P0002';
    END IF;

    PERFORM public._conci_lock_contabilidad();
    v_instante := clock_timestamp();
    v_hoy := (v_instante AT TIME ZONE 'America/Mexico_City')::date;
    v_expira := v_instante + interval '50 minutes';

    -- Sólo el cierre de HOY de cada tipo.
    FOREACH v_tipo IN ARRAY v_tipos LOOP
        v_etiqueta := CASE v_tipo WHEN 'carga' THEN 'de carga' ELSE 'de pasajeros' END;
        SELECT * INTO v_cierre
          FROM public.conciliacion_cierres_subsecretaria c
         WHERE c.fecha_corte = v_hoy AND c.tipo = v_tipo;
        IF NOT FOUND THEN
            IF EXISTS (SELECT 1 FROM public.conciliacion_cierres_subsecretaria c WHERE c.fecha_corte = v_hoy AND c.tipo = 'ambos') THEN
                RAISE EXCEPTION 'El cierre de hoy es del formato anterior (pasajeros y carga juntos) y no se puede ampliar.'
                    USING ERRCODE = '22023';
            END IF;
            RAISE EXCEPTION 'Todavía no se realiza el Cierre de Subsecretaría % de hoy (%). Sólo se puede editar el cierre del día.',
                v_etiqueta, to_char(v_hoy, 'DD/MM/YYYY')
                USING ERRCODE = '22023';
        END IF;
        v_cierres := v_cierres || jsonb_build_object(v_tipo, v_cierre.id);
        v_cerrados := v_cerrados || jsonb_build_object(v_tipo, jsonb_build_object(
            'cierre', to_jsonb(v_cierre),
            'filas', (SELECT coalesce(jsonb_agg(to_jsonb(mm) ORDER BY mm.id), '[]'::jsonb)
                        FROM public."Conciliación Manifiestos" mm WHERE mm.cierre_id = v_cierre.id),
            'ajustes', (SELECT coalesce(jsonb_agg(to_jsonb(aa) ORDER BY aa.id), '[]'::jsonb)
                          FROM public.conciliacion_ajustes aa WHERE aa.cierre_aplicacion_id = v_cierre.id),
            'mixta', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                                 'manifiesto_id', x.manifiesto_id, 'kg_nacional', x.kg_nacional,
                                 'kg_internacional', x.kg_internacional, 'datos', x.datos) ORDER BY x.id), '[]'::jsonb)
                        FROM public.conciliacion_carga_mixta x WHERE x.cierre_id = v_cierre.id)
        ));
    END LOOP;

    v_contenido := public._conci_foto_contenido(v_tipos, v_instante, v_baseline);

    DELETE FROM public.conciliacion_cierre_fotos WHERE instante < v_instante - interval '1 day';
    INSERT INTO public.conciliacion_cierre_fotos (tipo, instante, expira_en, creado_por, contenido, modo, cierres)
    VALUES (p_tipo, v_instante, v_expira, auth.uid(), v_contenido, 'ampliacion', v_cierres)
    RETURNING id INTO v_id;

    SELECT coalesce(jsonb_agg(to_jsonb(mm) || jsonb_build_object(
               'cierre_es_carga_reportado', coalesce((public._conci_clasificacion_reportable(to_jsonb(mm)) ->> 'es_carga')::boolean, false),
               'cierre_aerolinea_reportada', public._conci_clasificacion_reportable(to_jsonb(mm)) ->> 'aerolinea')
             ORDER BY mm.id), '[]'::jsonb)
      INTO v_filas
      FROM public."Conciliación Manifiestos" mm
     WHERE mm.id::text IN (SELECT jsonb_object_keys(v_contenido -> 'manifiestos'));

    SELECT coalesce(jsonb_agg(to_jsonb(aa) ORDER BY aa.id), '[]'::jsonb)
      INTO v_ajustes
      FROM public.conciliacion_ajustes aa
     WHERE aa.id IN (SELECT (jsonb_array_elements_text(v_contenido -> 'ajustes'))::bigint);

    IF 'carga' = ANY (v_tipos) THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                   'manifiesto_id', p.manifiesto_id,
                   'kg_nacional', p.kg_nacional,
                   'kg_internacional', p.kg_internacional,
                   'datos', p.datos) ORDER BY p.manifiesto_id), '[]'::jsonb)
          INTO v_mixta
          FROM public._conci_carga_mixta_pendiente(v_instante) p;
    END IF;

    RETURN jsonb_build_object(
        'foto_id', v_id,
        'modo', 'ampliacion',
        'tipo', p_tipo,
        'instante', v_instante,
        'expira_en', v_expira,
        'fecha_corte', v_hoy,
        'filas', v_filas,
        'ajustes', v_ajustes,
        'mixta', v_mixta,
        'cerrados', v_cerrados
    );
END;
$$;
REVOKE ALL ON FUNCTION public.conciliacion_ampliacion_tomar_lista(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conciliacion_ampliacion_tomar_lista(text) TO authenticated;

-- 7) Ampliar el cierre de hoy con la lista congelada.
--    p_seleccion: NULL = todo. Si no, por tipo:
--      {"pasajeros": {"manifiestos": [ids], "objetivo": {...}},
--       "carga": {"manifiestos": [ids], "mixta": [ids de manifiesto], "objetivo": {...}}}
--    Un tipo que no venga en p_seleccion toma todo lo suyo.
CREATE OR REPLACE FUNCTION public.conciliacion_ampliar_cierre(p_foto uuid, p_motivo text, p_seleccion jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    f record;
    v_tipos text[];
    v_tipo text;
    v_hoy date;
    v_baseline timestamptz;
    v_nombre text;
    v_hora text;
    v_ahora jsonb;
    v_antes jsonb;
    v_parcial boolean;
    v_alguno_todo boolean := false;
    v_sel jsonb;
    v_ids bigint[];
    v_mixta_ids bigint[];
    v_sel_ids bigint[] := ARRAY[]::bigint[];
    v_sel_mixta bigint[] := ARRAY[]::bigint[];
    v_n_pool integer;
    v_max integer;
    v_n_sel integer;
    v_partes text[];
    v_cierre_id bigint;
    v_res jsonb;
    v_resultados jsonb := '[]'::jsonb;
    v_total_manifiestos integer := 0;
    v_total_ajustes integer := 0;
    v_total_mixta integer := 0;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '28000';
    END IF;
    IF NOT public.conciliacion_puede_cerrar_subsecretaria() THEN
        RAISE EXCEPTION 'No tienes privilegio para editar el Cierre de Subsecretaría.' USING ERRCODE = '42501';
    END IF;
    IF NOT public._conci_reautenticacion_reciente(300) THEN
        RAISE EXCEPTION 'Se requiere confirmar tu contraseña recientemente para esta acción. Vuelve a intentarlo desde Manifiestos.'
            USING ERRCODE = '28000';
    END IF;
    p_motivo := btrim(coalesce(p_motivo, ''));
    IF length(p_motivo) < 5 THEN
        RAISE EXCEPTION 'Escribe el motivo de la edición del cierre.' USING ERRCODE = '22023';
    END IF;

    PERFORM public._conci_lock_contabilidad();

    SELECT * INTO f FROM public.conciliacion_cierre_fotos WHERE id = p_foto FOR UPDATE;
    IF NOT FOUND OR f.creado_por IS DISTINCT FROM auth.uid() OR f.modo IS DISTINCT FROM 'ampliacion' THEN
        RAISE EXCEPTION 'No se encontró la lista del cierre congelada. No se amplió nada; actualiza la lista.'
            USING ERRCODE = 'P0002', HINT = 'conci_foto_vencida';
    END IF;
    IF f.usada_en IS NOT NULL THEN
        RAISE EXCEPTION 'Esta lista congelada ya se usó. No se amplió nada de nuevo.'
            USING ERRCODE = '23505', HINT = 'conci_foto_usada';
    END IF;
    v_hora := to_char(f.instante AT TIME ZONE 'America/Mexico_City', 'HH24:MI');
    IF clock_timestamp() > f.expira_en THEN
        RAISE EXCEPTION 'La lista del cierre congelada a las % venció (dura 50 minutos). No se amplió nada; actualiza la lista y revisa el Excel actualizado.', v_hora
            USING ERRCODE = '22023', HINT = 'conci_foto_vencida';
    END IF;
    v_hoy := (f.instante AT TIME ZONE 'America/Mexico_City')::date;
    IF (clock_timestamp() AT TIME ZONE 'America/Mexico_City')::date <> v_hoy THEN
        RAISE EXCEPTION 'La lista se congeló el % y sólo se puede editar el cierre del día en curso. No se amplió nada.',
            to_char(v_hoy, 'DD/MM/YYYY') USING ERRCODE = '22023', HINT = 'conci_foto_vencida';
    END IF;

    v_tipos := CASE f.tipo WHEN 'ambos' THEN ARRAY['pasajeros', 'carga'] ELSE ARRAY[f.tipo] END;
    SELECT c.baseline_en INTO v_baseline FROM public.conciliacion_cierre_config c WHERE c.id;

    -- Los cierres de hoy siguen ahí.
    FOREACH v_tipo IN ARRAY v_tipos LOOP
        v_cierre_id := (f.cierres ->> v_tipo)::bigint;
        IF v_cierre_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.conciliacion_cierres_subsecretaria c
             WHERE c.id = v_cierre_id AND c.fecha_corte = v_hoy AND c.tipo = v_tipo) THEN
            RAISE EXCEPTION 'No se encontró el Cierre de Subsecretaría % de hoy. No se amplió nada.',
                CASE v_tipo WHEN 'carga' THEN 'de carga' ELSE 'de pasajeros' END USING ERRCODE = 'P0002';
        END IF;
    END LOOP;

    -- El orden de la lista (de captura) por tipo: manifiestos y, en carga, la
    -- carga mixta, con la hora de captura de su manifiesto.
    CREATE TEMP TABLE IF NOT EXISTS _conci_lista_orden (
        tipo text, clase text, id bigint, capturado timestamptz, rn integer
    ) ON COMMIT DROP;
    TRUNCATE _conci_lista_orden;
    INSERT INTO _conci_lista_orden (tipo, clase, id, capturado)
    SELECT CASE WHEN public._conci_manifiesto_es_de_tipo(to_jsonb(mm), 'carga') THEN 'carga' ELSE 'pasajeros' END,
           'M', mm.id, mm.cierre_capturado_en
      FROM public."Conciliación Manifiestos" mm
     WHERE mm.id::text IN (SELECT jsonb_object_keys(f.contenido -> 'manifiestos'));
    INSERT INTO _conci_lista_orden (tipo, clase, id, capturado)
    SELECT 'carga', 'K', (e ->> 'manifiesto_id')::bigint, mm.cierre_capturado_en
      FROM jsonb_array_elements(f.contenido -> 'mixta') e
      LEFT JOIN public."Conciliación Manifiestos" mm ON mm.id = (e ->> 'manifiesto_id')::bigint;
    UPDATE _conci_lista_orden o
       SET rn = r.rn
      FROM (SELECT tipo, clase, id, row_number() OVER (PARTITION BY tipo ORDER BY capturado, clase, id) AS rn
              FROM _conci_lista_orden) r
     WHERE r.tipo = o.tipo AND r.clase = o.clase AND r.id = o.id;

    -- Qué entra de cada tipo; "hasta una cantidad" sólo en orden, sin saltos.
    CREATE TEMP TABLE IF NOT EXISTS _conci_lista_sel (tipo text, clase text, id bigint) ON COMMIT DROP;
    TRUNCATE _conci_lista_sel;
    FOREACH v_tipo IN ARRAY v_tipos LOOP
        v_sel := CASE WHEN p_seleccion IS NULL THEN NULL ELSE p_seleccion -> v_tipo END;
        IF v_sel IS NULL OR jsonb_typeof(v_sel) <> 'object' THEN
            v_alguno_todo := true;
            INSERT INTO _conci_lista_sel SELECT o.tipo, o.clase, o.id FROM _conci_lista_orden o WHERE o.tipo = v_tipo;
        ELSE
            INSERT INTO _conci_lista_sel
            SELECT v_tipo, 'M', (jsonb_array_elements_text(coalesce(v_sel -> 'manifiestos', '[]'::jsonb)))::bigint;
            IF v_tipo = 'carga' THEN
                INSERT INTO _conci_lista_sel
                SELECT v_tipo, 'K', (jsonb_array_elements_text(coalesce(v_sel -> 'mixta', '[]'::jsonb)))::bigint;
            END IF;
            SELECT count(*), max(o.rn), count(o.rn) INTO v_n_sel, v_max, v_n_pool
              FROM _conci_lista_sel s
              LEFT JOIN _conci_lista_orden o ON o.tipo = s.tipo AND o.clase = s.clase AND o.id = s.id
             WHERE s.tipo = v_tipo;
            IF v_n_pool <> v_n_sel THEN
                RAISE EXCEPTION 'La selección trae manifiestos que no están en la lista congelada. No se amplió nada.'
                    USING ERRCODE = '22023';
            END IF;
            IF v_n_sel > 0 AND v_max <> v_n_sel THEN
                RAISE EXCEPTION 'La selección debe ser en orden de captura, sin saltarse manifiestos. No se amplió nada.'
                    USING ERRCODE = '22023';
            END IF;
        END IF;
    END LOOP;
    v_parcial := p_seleccion IS NOT NULL AND EXISTS (
        SELECT 1 FROM unnest(v_tipos) t WHERE jsonb_typeof(p_seleccion -> t) = 'object');

    -- ¿Lo que entra sigue igual que en la lista congelada?
    v_ahora := public._conci_foto_contenido(v_tipos, f.instante, v_baseline);
    v_antes := f.contenido;
    IF v_parcial THEN
        -- Sólo lo seleccionado (y los ajustes si algún tipo va completo).
        SELECT array_agg(s.id) INTO v_sel_ids FROM _conci_lista_sel s WHERE s.clase = 'M';
        SELECT array_agg(s.id) INTO v_sel_mixta FROM _conci_lista_sel s WHERE s.clase = 'K';
        v_antes := jsonb_build_object(
            'manifiestos', (SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM jsonb_each(f.contenido -> 'manifiestos') e(k, v)
                             WHERE k::bigint = ANY (coalesce(v_sel_ids, ARRAY[]::bigint[]))),
            'ajustes', CASE WHEN v_alguno_todo THEN f.contenido -> 'ajustes' ELSE '[]'::jsonb END,
            'mixta', (SELECT coalesce(jsonb_agg(x ORDER BY (x ->> 'manifiesto_id')::bigint), '[]'::jsonb) FROM jsonb_array_elements(f.contenido -> 'mixta') x
                       WHERE (x ->> 'manifiesto_id')::bigint = ANY (coalesce(v_sel_mixta, ARRAY[]::bigint[]))));
        v_ahora := jsonb_build_object(
            'manifiestos', (SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) FROM jsonb_each(v_ahora -> 'manifiestos') e(k, v)
                             WHERE k::bigint = ANY (coalesce(v_sel_ids, ARRAY[]::bigint[]))),
            'ajustes', CASE WHEN v_alguno_todo THEN v_ahora -> 'ajustes' ELSE '[]'::jsonb END,
            'mixta', (SELECT coalesce(jsonb_agg(x ORDER BY (x ->> 'manifiesto_id')::bigint), '[]'::jsonb) FROM jsonb_array_elements(v_ahora -> 'mixta') x
                       WHERE (x ->> 'manifiesto_id')::bigint = ANY (coalesce(v_sel_mixta, ARRAY[]::bigint[]))));
    END IF;
    IF v_ahora IS DISTINCT FROM v_antes THEN
        v_partes := public._conci_foto_diferencias(v_antes, v_ahora);
        RAISE EXCEPTION 'Desde que se congeló la lista del cierre a las % cambió lo que entra: %. No se amplió nada. Actualiza la lista y revisa el Excel actualizado.',
            v_hora, array_to_string(v_partes, '; ')
            USING ERRCODE = '40001', HINT = 'conci_foto_cambio';
    END IF;

    -- Ampliar cada cierre y dejar el registro.
    v_nombre := public._conci_usuario_nombre();
    FOREACH v_tipo IN ARRAY v_tipos LOOP
        v_cierre_id := (f.cierres ->> v_tipo)::bigint;
        v_sel := CASE WHEN p_seleccion IS NULL THEN NULL ELSE p_seleccion -> v_tipo END;
        SELECT coalesce(array_agg(s.id ORDER BY s.id), ARRAY[]::bigint[]) INTO v_ids
          FROM _conci_lista_sel s WHERE s.tipo = v_tipo AND s.clase = 'M';
        SELECT coalesce(array_agg(s.id ORDER BY s.id), ARRAY[]::bigint[]) INTO v_mixta_ids
          FROM _conci_lista_sel s WHERE s.tipo = v_tipo AND s.clase = 'K';
        v_res := public._conci_ampliar_tipo(
            v_cierre_id, v_tipo, f.instante, v_hoy, v_ids,
            CASE WHEN v_tipo = 'carga' THEN v_mixta_ids ELSE NULL END,
            v_sel IS NULL OR jsonb_typeof(v_sel) <> 'object');
        IF NOT coalesce((v_res ->> 'vacio')::boolean, false) THEN
            INSERT INTO public.conciliacion_cierres_ampliaciones (
                cierre_id, tipo, modo, objetivo, motivo, ampliado_por, ampliado_por_nombre,
                lista_congelada_en, cierre_anterior, cierre_editado, manifiestos, carga_mixta, ajustes)
            VALUES (
                v_cierre_id, v_tipo,
                CASE WHEN v_sel IS NULL OR jsonb_typeof(v_sel) <> 'object' THEN 'todo' ELSE 'cantidad' END,
                CASE WHEN jsonb_typeof(v_sel) = 'object' THEN v_sel -> 'objetivo' END,
                p_motivo, auth.uid(), v_nombre, f.instante,
                v_res -> 'cierre_anterior', v_res -> 'cierre_editado',
                ARRAY(SELECT jsonb_array_elements_text(v_res -> 'manifiestos')::bigint),
                ARRAY(SELECT jsonb_array_elements_text(v_res -> 'carga_mixta')::bigint),
                ARRAY(SELECT jsonb_array_elements_text(v_res -> 'ajustes')::bigint));
        END IF;
        v_resultados := v_resultados || jsonb_build_array(v_res - 'cierre_anterior' - 'cierre_editado');
        v_total_manifiestos := v_total_manifiestos + coalesce((v_res ->> 'total_manifiestos')::integer, 0);
        v_total_ajustes := v_total_ajustes + coalesce((v_res ->> 'total_ajustes_consumidos')::integer, 0);
        v_total_mixta := v_total_mixta + coalesce((v_res ->> 'total_carga_mixta')::integer, 0);
    END LOOP;

    IF v_total_manifiestos = 0 AND v_total_ajustes = 0 AND v_total_mixta = 0 THEN
        RAISE EXCEPTION 'No hay nada nuevo que agregar al cierre de hoy.' USING ERRCODE = '22023';
    END IF;

    UPDATE public.conciliacion_cierre_fotos
       SET usada_en = clock_timestamp(),
           resultado = jsonb_build_object('cierres', v_resultados, 'motivo', p_motivo)
     WHERE id = f.id;

    RETURN jsonb_build_object(
        'tipo', f.tipo,
        'foto_id', f.id,
        'fecha_corte', v_hoy,
        'instante_logico', f.instante,
        'cierres', v_resultados,
        'total_manifiestos', v_total_manifiestos,
        'total_ajustes_consumidos', v_total_ajustes,
        'total_carga_mixta', v_total_mixta,
        'ampliado_por_nombre', v_nombre
    );
END;
$$;
REVOKE ALL ON FUNCTION public.conciliacion_ampliar_cierre(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conciliacion_ampliar_cierre(uuid, text, jsonb) TO authenticated;
COMMENT ON FUNCTION public.conciliacion_ampliar_cierre(uuid, text, jsonb) IS
    'Editar cerrado (079): agrega al Cierre de Subsecretaría de hoy lo de la lista congelada, todo o hasta una '
    'cantidad en orden de captura. Si algo de lo que entra cambió, no amplía nada. Registra el cierre anterior y el '
    'editado en conciliacion_cierres_ampliaciones.';

NOTIFY pgrst, 'reload schema';

COMMIT;
