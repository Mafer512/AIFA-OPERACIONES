-- ============================================================================
-- SEGUIMIENTO · Huella de altas, cambios y eliminaciones de tareas
--
-- La bitácora de cada tarea (seguimiento_actividad) la escribe la página y se
-- borra junto con la tarea. Esta huella es distinta:
--
--   · La escribe la BASE (un disparador), no la página: queda aunque alguien
--     cambie una tarea por fuera de la plataforma.
--   · No depende de la tarea: si la tarea se elimina, su huella se queda, con
--     una foto completa de cómo estaba.
--   · Nadie la puede modificar ni borrar desde la plataforma (ni los admin):
--     sólo se agregan renglones.
--   · Sólo un admin de Seguimiento la consulta (Seguimiento → Historial).
--
-- Cada renglón dice qué pasó (alta, cambio, eliminación), a qué tarea (folio y
-- nombre), quién (correo y nombre), cuándo y, en un cambio, cada dato que
-- cambió con su valor de antes y el de después.
--
-- Requiere db/create_seguimiento.sql. Es idempotente y no borra nada.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. La huella ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.seguimiento_auditoria (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  accion          text NOT NULL,
  tarea_id        uuid NOT NULL,            -- sin llave foránea: sobrevive a la eliminación
  folio           bigint,
  titulo          text,
  subdireccion    text,
  gerencia        text,
  usuario_email   text,
  usuario_nombre  text,
  cambios         jsonb NOT NULL DEFAULT '{}'::jsonb,   -- { campo: { "de": …, "a": … } }
  foto            jsonb,                                 -- la tarea completa, al eliminarla
  CONSTRAINT seguimiento_auditoria_accion_chk CHECK (accion IN ('alta', 'cambio', 'eliminacion'))
);

COMMENT ON TABLE public.seguimiento_auditoria IS
  'Huella de Seguimiento: altas, cambios y eliminaciones de tareas. La escribe un disparador; no se edita ni se borra desde la plataforma.';

CREATE INDEX IF NOT EXISTS idx_seguimiento_auditoria_fecha ON public.seguimiento_auditoria (creado_en DESC);
CREATE INDEX IF NOT EXISTS idx_seguimiento_auditoria_tarea ON public.seguimiento_auditoria (tarea_id, creado_en DESC);

-- 2. El disparador ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._seguimiento_auditoria()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt     jsonb := auth.jwt();
  v_email   text  := nullif(lower(coalesce(v_jwt ->> 'email', '')), '');
  v_nombre  text;
  v_antes   jsonb;
  v_despues jsonb;
  v_cambios jsonb := '{}'::jsonb;
  v_k       text;
  v_fila    public.seguimiento_tareas%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN v_fila := OLD; ELSE v_fila := NEW; END IF;

  -- Quién: el nombre que trae la tarea o, si no, el que tiene en Acceso.
  v_nombre := CASE TG_OP
    WHEN 'INSERT' THEN nullif(btrim(NEW.creado_por), '')
    WHEN 'UPDATE' THEN nullif(btrim(NEW.actualizado_por), '')
    ELSE NULL END;
  IF v_nombre IS NULL AND v_email IS NOT NULL THEN
    SELECT nullif(btrim(a.nombre), '') INTO v_nombre FROM public.seguimiento_acceso a WHERE a.email = v_email LIMIT 1;
  END IF;
  IF v_email IS NULL AND v_jwt IS NULL THEN v_nombre := coalesce(v_nombre, 'Base de datos (SQL)'); END IF;

  IF TG_OP = 'UPDATE' THEN
    v_antes   := to_jsonb(OLD);
    v_despues := to_jsonb(NEW);
    -- Cada dato que cambió (sin los sellos de tiempo que pone la base).
    FOR v_k IN SELECT jsonb_object_keys(v_despues) LOOP
      CONTINUE WHEN v_k IN ('actualizado_en', 'actualizado_por');
      IF (v_antes -> v_k) IS DISTINCT FROM (v_despues -> v_k) THEN
        v_cambios := v_cambios || jsonb_build_object(v_k, jsonb_build_object('de', v_antes -> v_k, 'a', v_despues -> v_k));
      END IF;
    END LOOP;
    IF v_cambios = '{}'::jsonb THEN RETURN NULL; END IF;
  END IF;

  INSERT INTO public.seguimiento_auditoria
    (accion, tarea_id, folio, titulo, subdireccion, gerencia, usuario_email, usuario_nombre, cambios, foto)
  VALUES (
    CASE TG_OP WHEN 'INSERT' THEN 'alta' WHEN 'UPDATE' THEN 'cambio' ELSE 'eliminacion' END,
    v_fila.id, v_fila.folio, v_fila.titulo, v_fila.subdireccion, v_fila.gerencia,
    v_email, v_nombre, v_cambios,
    CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) END
  );
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._seguimiento_auditoria() FROM public;

DROP TRIGGER IF EXISTS trg_seguimiento_auditoria ON public.seguimiento_tareas;
CREATE TRIGGER trg_seguimiento_auditoria
AFTER INSERT OR UPDATE OR DELETE ON public.seguimiento_tareas
FOR EACH ROW EXECUTE FUNCTION public._seguimiento_auditoria();

-- 3. Quién la ve y que nadie la altere ---------------------------------------------
ALTER TABLE public.seguimiento_auditoria ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "seguimiento_auditoria_select" ON public.seguimiento_auditoria;
CREATE POLICY "seguimiento_auditoria_select" ON public.seguimiento_auditoria
  FOR SELECT TO authenticated USING (public.seguimiento_es_admin());
-- Sin políticas de alta, cambio ni borrado: desde la plataforma sólo se lee.
REVOKE ALL ON public.seguimiento_auditoria FROM anon, authenticated;
GRANT SELECT ON public.seguimiento_auditoria TO authenticated;

-- 4. Las tareas que ya existían quedan con su alta (una sola vez) --------------------
INSERT INTO public.seguimiento_auditoria
  (creado_en, accion, tarea_id, folio, titulo, subdireccion, gerencia, usuario_email, usuario_nombre, cambios)
SELECT t.creado_en, 'alta', t.id, t.folio, t.titulo, t.subdireccion, t.gerencia,
       nullif(lower(btrim(t.creado_por_email)), ''), nullif(btrim(t.creado_por), ''),
       jsonb_build_object('_nota', 'Registrada antes de que existiera esta huella.')
FROM public.seguimiento_tareas t
WHERE NOT EXISTS (SELECT 1 FROM public.seguimiento_auditoria x WHERE x.tarea_id = t.id AND x.accion = 'alta');

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
-- SELECT creado_en, accion, folio, titulo, usuario_nombre, usuario_email, cambios
--   FROM public.seguimiento_auditoria ORDER BY creado_en DESC LIMIT 30;
