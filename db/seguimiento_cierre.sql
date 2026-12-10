-- ============================================================================
-- SEGUIMIENTO · Lo validado queda cerrado
--
-- Hasta hoy, a una tarea ya validada sólo se le impedía cambiar de estatus: un
-- editor todavía podía cambiarle la descripción, las subtareas, los
-- responsables o la evidencia (incluso borrar los archivos), y seguía diciendo
-- «Hecha y validada». Ahora:
--   1. Una tarea validada sólo la cambia quien valida. Los demás pueden seguir
--      comentando; el recordatorio por WhatsApp sigue guardando su teléfono.
--   2. Los archivos de evidencia de una tarea validada sólo los borra (o agrega)
--      quien valida.
--   3. La bitácora de Actividad la escriben quienes editan. Quien sólo consulta
--      deja registrado sólo su recordatorio por WhatsApp.
--
-- Requiere db/seguimiento_mejoras.sql. Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- ── 1. Una tarea validada no se edita (salvo quien valida) ──────────────────────
CREATE OR REPLACE FUNCTION public._seguimiento_cerrada()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt jsonb := auth.jwt();
  -- Lo que sí puede cambiar: el sello de actualización, el teléfono del
  -- recordatorio, la siguiente que se programó y el estatus (eso lo decide
  -- _seguimiento_validacion, que avisa con su propio mensaje).
  v_libres text[] := ARRAY['actualizado_en', 'actualizado_por', 'ultimo_recordatorio', 'siguiente_id', 'estatus',
                           'responsable_tel', 'corresponsables'];
  v_antes jsonb;
  v_despues jsonb;
BEGIN
  IF v_jwt IS NULL OR coalesce(v_jwt ->> 'role', '') = 'service_role' THEN RETURN NEW; END IF;
  IF OLD.estatus <> 'completada' OR NEW.estatus <> 'completada' THEN RETURN NEW; END IF;
  IF coalesce(public.seguimiento_puede_validar(), false) THEN RETURN NEW; END IF;

  v_antes   := to_jsonb(OLD) - v_libres;
  v_despues := to_jsonb(NEW) - v_libres;
  -- De los demás responsables sólo puede cambiar su teléfono (no quiénes son ni su nota).
  IF v_antes IS DISTINCT FROM v_despues
     OR (SELECT coalesce(jsonb_agg(x - 'responsable_tel' ORDER BY o), '[]'::jsonb)
           FROM jsonb_array_elements(CASE WHEN jsonb_typeof(OLD.corresponsables) = 'array' THEN OLD.corresponsables ELSE '[]'::jsonb END) WITH ORDINALITY e(x, o))
        IS DISTINCT FROM
        (SELECT coalesce(jsonb_agg(x - 'responsable_tel' ORDER BY o), '[]'::jsonb)
           FROM jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.corresponsables) = 'array' THEN NEW.corresponsables ELSE '[]'::jsonb END) WITH ORDINALITY e(x, o)) THEN
    RAISE EXCEPTION 'Esta tarea ya fue validada: sólo el Director o quien valida puede cambiarla. Puedes dejar un comentario.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._seguimiento_cerrada() FROM public;

-- Corre antes que las demás (van en orden alfabético).
DROP TRIGGER IF EXISTS trg_seguimiento_cerrada ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_cerrada
BEFORE UPDATE ON public.seguimiento_tareas
FOR EACH ROW EXECUTE FUNCTION public._seguimiento_cerrada();

-- ── 2. Archivos de una tarea validada ──────────────────────────────────────────
-- ¿La tarea de esta ruta sigue abierta a cambios para quien está conectado?
CREATE OR REPLACE FUNCTION public.seguimiento_ruta_editable(p_ruta text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id text := split_part(coalesce(p_ruta, ''), '/', 1);
BEGIN
  IF v_id !~ '^[0-9a-f-]{36}$' THEN RETURN false; END IF;
  IF coalesce(public.seguimiento_puede_validar(), false) THEN RETURN true; END IF;
  RETURN NOT EXISTS (SELECT 1 FROM public.seguimiento_tareas t WHERE t.id = v_id::uuid AND t.estatus = 'completada');
END;
$$;
REVOKE ALL ON FUNCTION public.seguimiento_ruta_editable(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.seguimiento_ruta_editable(text) TO authenticated;

DROP POLICY IF EXISTS "seguimiento_evidencias_insert" ON storage.objects;
CREATE POLICY "seguimiento_evidencias_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'seguimiento-evidencias'
    AND public.seguimiento_puede_editar()
    AND name ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{6,64}\.(pdf|jpg|png|doc|docx|xls|xlsx)$'
    AND public.seguimiento_ruta_en_alcance(name)
    AND public.seguimiento_ruta_editable(name)
  );
DROP POLICY IF EXISTS "seguimiento_evidencias_delete" ON storage.objects;
CREATE POLICY "seguimiento_evidencias_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'seguimiento-evidencias' AND public.seguimiento_puede_editar()
         AND public.seguimiento_ruta_en_alcance(name)
         AND public.seguimiento_ruta_editable(name));

-- ── 3. Bitácora de Actividad: la escriben quienes editan ──────────────────────────
DROP POLICY IF EXISTS "seguimiento_actividad_insert" ON public.seguimiento_actividad;
CREATE POLICY "seguimiento_actividad_insert" ON public.seguimiento_actividad
  FOR INSERT TO authenticated
  WITH CHECK (public.seguimiento_puede_ver() AND public.seguimiento_tarea_en_alcance(tarea_id)
              AND (public.seguimiento_puede_editar() OR accion = 'whatsapp'));

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Para revisar que quedó (debe salir un renglón):
-- SELECT tgname FROM pg_trigger WHERE tgname = 'trg_seguimiento_cerrada';
