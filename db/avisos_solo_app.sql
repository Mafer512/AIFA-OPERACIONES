-- ============================================================================
-- AVISOS DE SEGUIMIENTO · Sólo a la app instalada
--
-- En Android, cuando la app «AIFA Ops» está instalada y los avisos se
-- activan desde ella, el teléfono los muestra como de la app (con su nombre e
-- ícono), no como de Chrome. Para que siempre se vean así:
--
--   · push_subscriptions.en_app → el teléfono activó los avisos desde la app
--     instalada. Una vez que es «sí», se queda así aunque después se abra el
--     sitio en el navegador (es la misma suscripción).
--   · push_registrar(…, p_en_app) → la página dice si está corriendo como app.
--   · La función agenda-alertas manda los avisos de Seguimiento sólo a los
--     teléfonos con en_app. Los de la Agenda de Comités siguen igual.
--
-- Requiere db/agenda_alertas_push.sql. Es idempotente.
-- Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS en_app boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.push_subscriptions.en_app IS 'Los avisos se activaron desde la app instalada (se muestran como de la app, no del navegador).';

-- Cambia los parámetros: se quita la versión anterior para que no haya dos.
DROP FUNCTION IF EXISTS public.push_registrar(text, text, text, text);
CREATE OR REPLACE FUNCTION public.push_registrar(p_endpoint text, p_p256dh text, p_auth text,
                                                 p_dispositivo text DEFAULT NULL, p_en_app boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Inicia sesión para activar las notificaciones'; END IF;
  IF coalesce(p_endpoint, '') !~ '^https://' OR coalesce(p_p256dh, '') = '' OR coalesce(p_auth, '') = '' THEN
    RAISE EXCEPTION 'Suscripción no válida';
  END IF;
  INSERT INTO public.push_subscriptions (user_id, area, endpoint, p256dh, auth_key, user_agent, dispositivo, en_app)
  VALUES (auth.uid(), 'alertas', p_endpoint, p_p256dh, p_auth, left(p_dispositivo, 200), left(p_dispositivo, 80), coalesce(p_en_app, false))
  ON CONFLICT (endpoint) DO UPDATE
     SET user_id = auth.uid(), p256dh = excluded.p256dh, auth_key = excluded.auth_key,
         user_agent = excluded.user_agent, dispositivo = excluded.dispositivo, updated_at = now(),
         en_app = public.push_subscriptions.en_app OR excluded.en_app;
  SELECT count(*) INTO v_total FROM public.push_subscriptions WHERE user_id = auth.uid();
  RETURN jsonb_build_object('ok', true, 'dispositivos', v_total, 'en_app', coalesce(p_en_app, false));
END;
$$;
REVOKE ALL ON FUNCTION public.push_registrar(text, text, text, text, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.push_registrar(text, text, text, text, boolean) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verificación:
--   SELECT u.email, p.dispositivo, p.en_app, p.updated_at
--     FROM public.push_subscriptions p JOIN auth.users u ON u.id = p.user_id ORDER BY 1;
