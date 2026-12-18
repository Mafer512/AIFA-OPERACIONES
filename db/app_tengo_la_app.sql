-- ============================================================================
-- AIFA Ops · ¿Esta cuenta ya tiene la app de Android?
--
-- La página ofrece «Descargar la app» en Android a quien entra desde el
-- navegador o desde un acceso directo (js/app-descarga.js). Si su cuenta ya
-- tiene la app en algún teléfono (la app se registra en app_dispositivos y se
-- reporta al consultar sus avisos), ya no se le ofrece.
--
-- Sólo responde sí o no, y sólo de la cuenta que pregunta: app_dispositivos
-- sigue cerrada (sin políticas), como hasta ahora.
--
-- Requiere db/app_android.sql (la tabla app_dispositivos).
-- Es idempotente y no borra nada. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.app_tengo_la_app()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Una app que no se ha reportado en 30 días probablemente se desinstaló: se vuelve a ofrecer.
  SELECT EXISTS (
    SELECT 1 FROM public.app_dispositivos d
     WHERE d.user_id = auth.uid()
       AND coalesce(d.visto_en, d.creado_en) > now() - interval '30 days');
$function$;

REVOKE ALL ON FUNCTION public.app_tengo_la_app() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.app_tengo_la_app() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
