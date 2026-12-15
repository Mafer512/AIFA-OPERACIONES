-- ============================================================================
-- APP DE ANDROID (APK) · Avisos sin servicios de Google
--
-- En los teléfonos sin servicios de Google (Huawei, por ejemplo) los avisos del
-- navegador no llegan: viajan por Google. La app de Android (android/) pregunta
-- directamente aquí si hay avisos nuevos de la campanita y los muestra ella.
--
--   · app_dispositivos          → los teléfonos con la app. Guarda sólo la huella
--                                 (sha256) de la llave de cada uno, nunca la llave.
--   · app_registrar(…)          → con la sesión iniciada, le da su llave al teléfono.
--   · app_avisos(llave, desde)  → los avisos nuevos de ese teléfono. Es lo único que
--                                 se puede llamar sin sesión, y sólo con su llave:
--                                 no deja ver tareas ni nada de otra cuenta.
--   · app_quitar(llave)         → deja de avisarle a ese teléfono.
--
-- Carga: una consulta por teléfono cada 1 o 2 minutos, por llave y por índice; no
-- escribe nada salvo la hora de «visto», como mucho una vez por hora.
--
-- Requiere: db/seguimiento_notificaciones.sql. Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_dispositivos (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  huella      bytea NOT NULL UNIQUE,
  nombre      text,
  version     text,
  creado_en   timestamptz NOT NULL DEFAULT now(),
  visto_en    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_app_dispositivos_usuario ON public.app_dispositivos (user_id);
COMMENT ON TABLE public.app_dispositivos IS 'Teléfonos con la app de Android: a quién se le avisa. Sólo la huella de la llave.';

-- Nadie la lee ni la escribe directo: sólo las funciones de abajo.
ALTER TABLE public.app_dispositivos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_dispositivos FROM anon, authenticated;

-- 1. Registrar este teléfono en la cuenta que tiene la sesión iniciada --------------
CREATE OR REPLACE FUNCTION public.app_registrar(p_llave text DEFAULT NULL, p_nombre text DEFAULT NULL, p_version text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_llave text := p_llave;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión para activar los avisos'; END IF;
  -- Ya tenía llave: se queda con la misma y pasa a la cuenta actual.
  IF coalesce(v_llave, '') ~ '^[0-9a-f]{64}$' THEN
    UPDATE public.app_dispositivos
       SET user_id = auth.uid(), nombre = left(p_nombre, 80), version = left(p_version, 20), visto_en = now()
     WHERE huella = sha256(convert_to(v_llave, 'UTF8'));
    IF FOUND THEN RETURN jsonb_build_object('ok', true, 'llave', v_llave); END IF;
  END IF;
  v_llave := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  INSERT INTO public.app_dispositivos (user_id, huella, nombre, version)
  VALUES (auth.uid(), sha256(convert_to(v_llave, 'UTF8')), left(p_nombre, 80), left(p_version, 20));
  -- Como mucho 10 por cuenta: se van los que llevan más tiempo sin usarse.
  DELETE FROM public.app_dispositivos
   WHERE user_id = auth.uid()
     AND id NOT IN (SELECT id FROM public.app_dispositivos WHERE user_id = auth.uid() ORDER BY visto_en DESC, id DESC LIMIT 10);
  RETURN jsonb_build_object('ok', true, 'llave', v_llave);
END;
$$;
REVOKE ALL ON FUNCTION public.app_registrar(text, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.app_registrar(text, text, text) TO authenticated;

-- 2. Los avisos nuevos de este teléfono ---------------------------------------------
-- Sin «desde» (recién activado) sólo dice cuál es el último: no repite los viejos.
-- Lo de los últimos 5 minutos se repite a propósito (dos avisos pueden guardarse en
-- desorden); la app recuerda cuáles ya mostró.
CREATE OR REPLACE FUNCTION public.app_avisos(p_llave text, p_desde bigint DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_disp   public.app_dispositivos%ROWTYPE;
  v_ultimo bigint;
  v_avisos jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(p_llave, '') !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('ok', false); END IF;
  SELECT * INTO v_disp FROM public.app_dispositivos WHERE huella = sha256(convert_to(p_llave, 'UTF8'));
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false); END IF;

  IF v_disp.visto_en < now() - interval '1 hour' THEN
    UPDATE public.app_dispositivos SET visto_en = now() WHERE id = v_disp.id;
  END IF;

  SELECT max(n.id) INTO v_ultimo FROM public.seguimiento_notificaciones n WHERE n.user_id = v_disp.user_id;
  IF p_desde IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'tipo', x.tipo, 'tarea', x.tarea_id, 'titulo', x.titulo, 'cuerpo', x.cuerpo) ORDER BY x.id), '[]'::jsonb)
      INTO v_avisos
      FROM (SELECT n.id, n.tipo, n.tarea_id, n.titulo, n.cuerpo
              FROM public.seguimiento_notificaciones n
             WHERE n.user_id = v_disp.user_id
               AND n.leida_en IS NULL
               AND n.creado_en > now() - interval '2 days'
               AND (n.id > p_desde OR n.creado_en > now() - interval '5 minutes')
             ORDER BY n.id DESC LIMIT 20) x;
  END IF;
  RETURN jsonb_build_object('ok', true, 'ultimo', coalesce(v_ultimo, 0), 'avisos', v_avisos);
END;
$$;
REVOKE ALL ON FUNCTION public.app_avisos(text, bigint) FROM public;
GRANT EXECUTE ON FUNCTION public.app_avisos(text, bigint) TO anon, authenticated;

-- 3. Dejar de avisarle a este teléfono ----------------------------------------------
CREATE OR REPLACE FUNCTION public.app_quitar(p_llave text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(p_llave, '') !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
  DELETE FROM public.app_dispositivos WHERE huella = sha256(convert_to(p_llave, 'UTF8'));
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.app_quitar(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.app_quitar(text) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación: debe decir {"ok": false} (una llave inventada no ve nada).
SELECT public.app_avisos(repeat('0', 64), 0) AS llave_inventada,
       (SELECT count(*) FROM public.app_dispositivos) AS telefonos_con_la_app;
