-- =============================================================================
-- 078 · Cierre de Subsecretaría con "foto": entra exactamente lo revisado
-- (selecciona todo y Run). Se puede volver a correr.
--
-- Hasta 077 el cierre se llevaba lo pendiente AL MOMENTO DE CONFIRMAR. Si
-- alguien capturaba o corregía mientras otro revisaba, el cierre ya no era lo
-- que se revisó.
--
-- Ahora, al elegir Pasajeros, Carga o Ambos se toma una FOTO:
--   · el instante (frontera: lo capturado después entra al siguiente cierre),
--   · la lista exacta de manifiestos con su huella (md5 de la fila),
--   · los ajustes autorizados que entran y la carga mixta que se toma.
-- La foto vive 50 minutos. Con ella se descarga el Excel del cierre y, al
-- confirmar (con contraseña), conciliacion_cerrar_subsecretaria_foto vuelve a
-- calcular la foto con el mismo instante y bajo el lock de la contabilidad
-- (nadie escribe mientras tanto). Si algo cambió —un manifiesto editado,
-- eliminado o reclasificado, un ajuste o la carga mixta— no cierra NADA y dice
-- qué cambió, para volver a tomar la foto. Si es idéntica, cierra con el
-- cierre de siempre (_conci_cerrar_tipo, 074) en ese instante: entra ni más
-- ni menos que lo de la foto.
--
-- La foto no cambia ningún dato: si se cancela, se cierra el navegador o
-- vence, no pasa nada. conciliacion_cerrar_subsecretaria (sin foto) sigue
-- existiendo para versiones anteriores de la página.
-- =============================================================================
BEGIN;

-- 1) Las fotos. Sólo las leen y escriben las funciones de abajo.
CREATE TABLE IF NOT EXISTS public.conciliacion_cierre_fotos (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tipo         text NOT NULL CHECK (tipo IN ('ambos', 'pasajeros', 'carga')),
    instante     timestamptz NOT NULL,
    expira_en    timestamptz NOT NULL,
    creado_por   uuid NOT NULL,
    contenido    jsonb NOT NULL,
    usada_en     timestamptz,
    resultado    jsonb
);
CREATE INDEX IF NOT EXISTS idx_conciliacion_cierre_fotos_instante
    ON public.conciliacion_cierre_fotos (instante);
ALTER TABLE public.conciliacion_cierre_fotos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conciliacion_cierre_fotos FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.conciliacion_cierre_fotos IS
    'Foto del lote de un Cierre de Subsecretaría (078): lo que entra, con la huella de cada manifiesto. '
    'Vence a los 50 minutos. Sólo la usan conciliacion_cierre_tomar_foto y conciliacion_cerrar_subsecretaria_foto.';

-- 2) Huella de un manifiesto: la fila completa, sin los metadatos que no
--    tocan ningún informe (los mismos que el trigger de 053 deja cambiar en
--    una fila cerrada).
CREATE OR REPLACE FUNCTION public._conci_huella_manifiesto(p_fila jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT md5((p_fila - ARRAY[
        '_portal_status','_portal_review_notes','_portal_reviewed_by','_portal_reviewed_at',
        '_portal_aprob_aifa','_portal_aifa_by','_portal_aifa_by_name','_portal_aifa_at','_portal_aifa_notes',
        '_portal_aprob_afac','_portal_afac_by','_portal_afac_by_name','_portal_afac_at','_portal_afac_notes',
        'movement_key','updated_at'
    ]::text[])::text)
$$;
REVOKE ALL ON FUNCTION public._conci_huella_manifiesto(jsonb) FROM PUBLIC, anon, authenticated;

-- 3) Lo que entraría al cierre de estos tipos en ese instante, con la misma
--    regla que _conci_cerrar_tipo (074): manifiestos (id → huella), ajustes
--    (ids) y carga mixta (por manifiesto, kilos nacional / internacional).
CREATE OR REPLACE FUNCTION public._conci_foto_contenido(p_tipos text[], p_instante timestamptz, p_baseline timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_man jsonb;
    v_aj jsonb;
    v_mixta jsonb := '[]'::jsonb;
BEGIN
    SELECT coalesce(jsonb_object_agg(mm.id::text, public._conci_huella_manifiesto(to_jsonb(mm))), '{}'::jsonb)
      INTO v_man
      FROM public."Conciliación Manifiestos" mm
     WHERE mm.cierre_id IS NULL
       AND mm.cierre_capturado_en IS NOT NULL
       AND mm.cierre_capturado_en >= p_baseline
       AND mm.cierre_capturado_en <= p_instante
       AND EXISTS (SELECT 1 FROM unnest(p_tipos) t
                    WHERE public._conci_manifiesto_es_de_tipo(to_jsonb(mm), t));

    SELECT coalesce(jsonb_agg(aa.id ORDER BY aa.id), '[]'::jsonb)
      INTO v_aj
      FROM public.conciliacion_ajustes aa
     WHERE aa.estado = 'pendiente'
       AND aa.cierre_aplicacion_id IS NULL
       AND aa.aprobado_en <= p_instante
       AND EXISTS (SELECT 1 FROM unnest(p_tipos) t
                    WHERE public._conci_ajuste_es_de_tipo(aa.datos_antes, aa.datos_despues, t));

    IF 'carga' = ANY (p_tipos) THEN
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                   'manifiesto_id', p.manifiesto_id,
                   'kg_nacional', p.kg_nacional,
                   'kg_internacional', p.kg_internacional) ORDER BY p.manifiesto_id), '[]'::jsonb)
          INTO v_mixta
          FROM public._conci_carga_mixta_pendiente(p_instante) p;
    END IF;

    RETURN jsonb_build_object('manifiestos', v_man, 'ajustes', v_aj, 'mixta', v_mixta);
END;
$$;
REVOKE ALL ON FUNCTION public._conci_foto_contenido(text[], timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;

-- 4) Tomar la foto. Devuelve también las filas, los ajustes y la carga mixta
--    para el Excel y los totales de la pantalla: son los de la foto.
CREATE OR REPLACE FUNCTION public.conciliacion_cierre_tomar_foto(p_tipo text DEFAULT 'ambos')
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_tipos text[];
    v_baseline timestamptz;
    v_instante timestamptz;
    v_contenido jsonb;
    v_id uuid;
    v_expira timestamptz;
    v_filas jsonb;
    v_ajustes jsonb;
    v_mixta jsonb := '[]'::jsonb;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '28000';
    END IF;
    IF NOT public.conciliacion_puede_cerrar_subsecretaria() THEN
        RAISE EXCEPTION 'No tienes privilegio para realizar el Cierre de Subsecretaría.' USING ERRCODE = '42501';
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

    -- Como el cierre: el instante se toma con el lock, para que ninguna
    -- captura a medio guardar quede con hora anterior a la foto sin estar en ella.
    PERFORM public._conci_lock_contabilidad();
    v_instante := clock_timestamp();
    v_expira := v_instante + interval '50 minutes';
    v_contenido := public._conci_foto_contenido(v_tipos, v_instante, v_baseline);

    -- Las fotos de más de un día ya no sirven para nada.
    DELETE FROM public.conciliacion_cierre_fotos WHERE instante < v_instante - interval '1 day';

    INSERT INTO public.conciliacion_cierre_fotos (tipo, instante, expira_en, creado_por, contenido)
    VALUES (p_tipo, v_instante, v_expira, auth.uid(), v_contenido)
    RETURNING id INTO v_id;

    -- Las filas como quedarán: con la clasificación que les escribirá el cierre.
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
        'tipo', p_tipo,
        'instante', v_instante,
        'expira_en', v_expira,
        'fecha_corte', (v_instante AT TIME ZONE 'America/Mexico_City')::date,
        'filas', v_filas,
        'ajustes', v_ajustes,
        'mixta', v_mixta
    );
END;
$$;
REVOKE ALL ON FUNCTION public.conciliacion_cierre_tomar_foto(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conciliacion_cierre_tomar_foto(text) TO authenticated;

-- 5) Cerrar con la foto: sólo si lo que entraría es idéntico a la foto.
CREATE OR REPLACE FUNCTION public.conciliacion_cerrar_subsecretaria_foto(p_foto uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    f record;
    v_tipos text[];
    v_tipo text;
    v_instante timestamptz;
    v_hoy date;
    v_baseline timestamptz;
    v_nombre text;
    v_ultima date;
    v_etiqueta text;
    v_ahora jsonb;
    v_antes jsonb;
    v_cambiados text[] := ARRAY[]::text[];
    v_salen text[] := ARRAY[]::text[];
    v_entran text[] := ARRAY[]::text[];
    v_partes text[] := ARRAY[]::text[];
    v_lista text;
    v_hora text;
    v_res jsonb;
    v_cierres jsonb := '[]'::jsonb;
    v_total_manifiestos integer := 0;
    v_total_ajustes integer := 0;
    v_total_mixta integer := 0;
    v_resultado jsonb;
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

    -- Nadie escribe manifiestos ni ajustes mientras se compara y se cierra.
    PERFORM public._conci_lock_contabilidad();

    SELECT * INTO f FROM public.conciliacion_cierre_fotos WHERE id = p_foto FOR UPDATE;
    IF NOT FOUND OR f.creado_por IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'No se encontró la lista del cierre congelada. No se cerró nada; actualiza la lista.'
            USING ERRCODE = 'P0002', HINT = 'conci_foto_vencida';
    END IF;
    IF f.usada_en IS NOT NULL THEN
        RAISE EXCEPTION 'Esta lista congelada ya se usó para un cierre. No se cerró nada de nuevo.'
            USING ERRCODE = '23505', HINT = 'conci_foto_usada';
    END IF;
    v_hora := to_char(f.instante AT TIME ZONE 'America/Mexico_City', 'HH24:MI');
    IF clock_timestamp() > f.expira_en THEN
        RAISE EXCEPTION 'La lista del cierre congelada a las % venció (dura 50 minutos). No se cerró nada; actualiza la lista y revisa el Excel actualizado.', v_hora
            USING ERRCODE = '22023', HINT = 'conci_foto_vencida';
    END IF;

    v_tipos := CASE f.tipo WHEN 'ambos' THEN ARRAY['pasajeros', 'carga'] ELSE ARRAY[f.tipo] END;
    v_instante := f.instante;
    v_hoy := (v_instante AT TIME ZONE 'America/Mexico_City')::date;

    -- Un cierre por fecha y tipo, en orden cronológico (como 074).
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

    -- ¿Sigue siendo la misma foto?
    v_antes := f.contenido;
    v_ahora := public._conci_foto_contenido(v_tipos, v_instante, v_baseline);
    IF v_ahora IS DISTINCT FROM v_antes THEN
        SELECT coalesce(array_agg(k ORDER BY k::bigint), ARRAY[]::text[]) INTO v_cambiados
          FROM jsonb_object_keys(v_antes -> 'manifiestos') k
         WHERE (v_ahora -> 'manifiestos') ? k
           AND (v_ahora -> 'manifiestos' ->> k) IS DISTINCT FROM (v_antes -> 'manifiestos' ->> k);
        SELECT coalesce(array_agg(k ORDER BY k::bigint), ARRAY[]::text[]) INTO v_salen
          FROM jsonb_object_keys(v_antes -> 'manifiestos') k
         WHERE NOT (v_ahora -> 'manifiestos') ? k;
        SELECT coalesce(array_agg(k ORDER BY k::bigint), ARRAY[]::text[]) INTO v_entran
          FROM jsonb_object_keys(v_ahora -> 'manifiestos') k
         WHERE NOT (v_antes -> 'manifiestos') ? k;

        -- Hasta 8 vuelos por grupo: aerolínea, número y fecha (o el id si ya no existe).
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
        IF (v_ahora -> 'ajustes') IS DISTINCT FROM (v_antes -> 'ajustes') THEN
            v_partes := v_partes || 'cambiaron los ajustes autorizados que entran'::text;
        END IF;
        IF (v_ahora -> 'mixta') IS DISTINCT FROM (v_antes -> 'mixta') THEN
            v_partes := v_partes || 'cambió la carga de los vuelos de pasajeros (carga mixta)'::text;
        END IF;
        IF cardinality(v_partes) = 0 THEN
            v_partes := ARRAY['cambió el contenido del lote'];
        END IF;

        RAISE EXCEPTION 'Desde que se congeló la lista del cierre a las % cambió lo que entra: %. No se cerró nada. Actualiza la lista y revisa el Excel actualizado.',
            v_hora, array_to_string(v_partes, '; ')
            USING ERRCODE = '40001', HINT = 'conci_foto_cambio';
    END IF;

    -- Idéntica: el cierre de siempre, en el instante de la foto.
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
            CASE f.tipo WHEN 'carga' THEN 'de carga' WHEN 'pasajeros' THEN 'de pasajeros' ELSE '' END
            USING ERRCODE = '22023';
    END IF;

    v_resultado := jsonb_build_object(
        'tipo', f.tipo,
        'foto_id', f.id,
        'fecha_corte', v_hoy,
        'instante_logico', v_instante,
        'cierres', v_cierres,
        'total_manifiestos', v_total_manifiestos,
        'total_ajustes_consumidos', v_total_ajustes,
        'total_carga_mixta', v_total_mixta,
        'cerrado_por_nombre', v_nombre,
        'cerrado_en', v_instante
    );
    UPDATE public.conciliacion_cierre_fotos
       SET usada_en = clock_timestamp(), resultado = v_resultado
     WHERE id = f.id;
    RETURN v_resultado;
END;
$$;
REVOKE ALL ON FUNCTION public.conciliacion_cerrar_subsecretaria_foto(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conciliacion_cerrar_subsecretaria_foto(uuid) TO authenticated;
COMMENT ON FUNCTION public.conciliacion_cerrar_subsecretaria_foto(uuid) IS
    'Cierre de Subsecretaría con la foto (078): cierra en el instante de la foto sólo si lo que entra es idéntico '
    '(manifiestos con su huella, ajustes y carga mixta). Si algo cambió, no cierra nada y dice qué. La foto dura 50 minutos.';

NOTIFY pgrst, 'reload schema';

COMMIT;
