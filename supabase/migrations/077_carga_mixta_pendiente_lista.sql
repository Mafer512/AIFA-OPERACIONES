-- =============================================================================
-- 077 · La carga mixta pendiente, vuelo por vuelo, para la pantalla
-- (selecciona todo y Run). Se puede volver a correr. Sólo lectura: no cambia
-- datos ni el cierre.
--
-- El modal del Cierre de Subsecretaría muestra cuánto entrará: pasajeros y
-- carga, nacionales e internacionales, con sus operaciones. La carga incluye
-- la carga mixta (los kilos de los manifiestos de pasajeros), que calcula el
-- servidor con la regla de la 076 (cualquier día capturado, sin contarla
-- doble). Esta función la entrega con su desglose nacional / internacional,
-- y también la usa Exportar Excel › Próximo cierre para que el archivo diga
-- lo mismo que el cierre.
-- =============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.conciliacion_carga_mixta_pendiente_lista()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Debes iniciar sesión.' USING ERRCODE = '28000';
    END IF;
    IF public.conciliacion_manifiestos_access_level(auth.uid()) = 'none' THEN
        RAISE EXCEPTION 'No tienes acceso a Conciliación > Manifiestos.' USING ERRCODE = '42501';
    END IF;

    RETURN coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                   'manifiesto_id', p.manifiesto_id,
                   'kg_nacional', p.kg_nacional,
                   'kg_internacional', p.kg_internacional,
                   'datos', p.datos) ORDER BY p.manifiesto_id)
          FROM public._conci_carga_mixta_pendiente(clock_timestamp()) p
    ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.conciliacion_carga_mixta_pendiente_lista() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conciliacion_carga_mixta_pendiente_lista() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
