-- ============================================================================
-- AIFA Ops · ¿Esta cuenta ya tiene la app de Android?
--
-- La página ofrece «Descargar la app» en Android a quien entra desde el
-- navegador o desde un acceso directo (js/app-descarga.js). A quien ya tiene
-- la app no se le ofrece. Se sabe que la tiene por cualquiera de dos huellas:
--   · app_dispositivos: la app con los avisos activados (db/app_android.sql);
--     se reporta sola cada hora mientras revisa avisos.
--   · app_instalada (nueva): cada vez que alguien abre la app con su sesión,
--     la página que corre dentro de la app lo anota (app_me_vi). Así cuenta
--     también quien la instaló pero no activó los avisos.
-- Si ninguna de las dos se ha visto en 60 días, la app probablemente se
-- desinstaló y se le vuelve a ofrecer.
--
-- Sólo guarda cuenta, fecha y versión de la app; nada del teléfono. Las dos
-- tablas siguen cerradas (sin políticas): sólo estas funciones las tocan, y
-- cada quien sólo sabe de su propia cuenta.
--
-- Requiere db/app_android.sql (la tabla app_dispositivos).
-- Es idempotente y no borra nada. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- 1. Quién abrió la app (una fila por cuenta) ------------------------------
CREATE TABLE IF NOT EXISTS public.app_instalada (
  user_id   uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  version   text,
  visto_en  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.app_instalada IS 'Cuentas que han abierto la app de Android (para no ofrecerles descargarla). Sin datos del teléfono.';
ALTER TABLE public.app_instalada ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_instalada FROM anon, authenticated;

-- 2. La app avisa «aquí estoy» (como mucho una escritura por hora) ----------
CREATE OR REPLACE FUNCTION public.app_me_vi(p_version text DEFAULT NULL)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO public.app_instalada AS a (user_id, version)
  SELECT auth.uid(), left(p_version, 20) WHERE auth.uid() IS NOT NULL
  ON CONFLICT (user_id) DO UPDATE
     SET version = excluded.version, visto_en = now()
   WHERE a.visto_en < now() - interval '1 hour' OR a.version IS DISTINCT FROM excluded.version;
$function$;
REVOKE ALL ON FUNCTION public.app_me_vi(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.app_me_vi(text) TO authenticated;

-- 3. ¿La tiene? Sólo sí o no, de la cuenta que pregunta --------------------
CREATE OR REPLACE FUNCTION public.app_tengo_la_app()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
           SELECT 1 FROM public.app_dispositivos d
            WHERE d.user_id = auth.uid()
              AND coalesce(d.visto_en, d.creado_en) > now() - interval '60 days')
      OR EXISTS (
           SELECT 1 FROM public.app_instalada a
            WHERE a.user_id = auth.uid()
              AND a.visto_en > now() - interval '60 days');
$function$;
REVOKE ALL ON FUNCTION public.app_tengo_la_app() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.app_tengo_la_app() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
