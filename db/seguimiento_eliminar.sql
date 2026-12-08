-- ============================================================================
-- SEGUIMIENTO · Quién puede eliminar tareas
--
-- Sólo eliminan tareas:
--   · el admin de Seguimiento (el Director), cualquier tarea;
--   · quien valida (editor con la casilla «Valida» en Acceso), sólo las de
--     su área.
-- Nadie más: un editor o un lector no puede eliminar, aunque lo intente por
-- fuera de la página. Si sólo ya no aplica, se marca como Cancelada.
--
-- La eliminación queda en el Historial (db/seguimiento_auditoria.sql), con
-- cómo estaba la tarea.
--
-- Requiere db/seguimiento_alcance_por_area.sql y db/seguimiento_validadores.sql.
-- Es idempotente y no borra nada. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

DO $do$
BEGIN
  IF to_regprocedure('public.seguimiento_puede_validar()') IS NULL THEN
    RAISE EXCEPTION 'Primero corre db/seguimiento_validadores.sql (falta seguimiento_puede_validar).';
  END IF;
  IF to_regprocedure('public.seguimiento_en_alcance(text, text)') IS NULL THEN
    RAISE EXCEPTION 'Primero corre db/seguimiento_alcance_por_area.sql (falta seguimiento_en_alcance).';
  END IF;
END;
$do$;

DROP POLICY IF EXISTS "seguimiento_tareas_delete" ON public.seguimiento_tareas;
CREATE POLICY "seguimiento_tareas_delete" ON public.seguimiento_tareas
  FOR DELETE TO authenticated
  USING (
    public.seguimiento_es_admin()
    OR (public.seguimiento_puede_validar() AND public.seguimiento_en_alcance(subdireccion, gerencia))
  );

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT polname, pg_get_expr(polqual, polrelid) FROM pg_policy
--  WHERE polrelid = 'public.seguimiento_tareas'::regclass AND polcmd = 'd';
