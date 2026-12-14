-- ============================================================================
-- COLABORADORES · Organigrama: titulares fijados y áreas acomodadas a mano
--
--   · El organigrama ubica a cada persona en el área donde trabaja de verdad
--     (las columnas «… Comisionado» de agenda_2026; si no tiene comisión, su
--     plaza). Al arrastrar a alguien se actualizan esas mismas columnas: esta
--     tabla no guarda dónde está nadie.
--   · Lo único que guarda es el titular que se fija a mano en un área («Enc.»),
--     cuando el puesto no lo dice solo (p. ej. un Profesional encargado de una
--     gerencia). Sin esta tabla el organigrama funciona igual y deduce al titular
--     por el puesto; sólo no se puede fijar a mano.
--   · Las áreas que pasan a depender de otra, se agregan o se borran se guardan en
--     colab_organigrama_areas. Son reglas de cómo se dibuja: la ficha
--     de las personas no cambia, y borrar la regla deja todo como estaba.
--   · Las leen quienes pueden ver Colaboradores y las cambian sus editores.
--
-- Requiere db/colaboradores_seguridad.sql (colab_puede_ver) y
-- db/fix_rls_colaboradores_edicion.sql (is_colab_editor).
-- Es idempotente: se puede repetir. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.colab_organigrama_titulares (
  area            text PRIMARY KEY CHECK (length(area) BETWEEN 3 AND 800),   -- ruta del área: dirección|subdirección|gerencia|coordinación
  num_empleado    text NOT NULL CHECK (length(num_empleado) BETWEEN 1 AND 40),
  actualizado_por uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  actualizado_en  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.colab_organigrama_titulares IS 'Titular fijado a mano en cada área del organigrama de Colaboradores.';

CREATE OR REPLACE FUNCTION public._colab_org_sello()
RETURNS trigger LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  NEW.actualizado_por := auth.uid();
  NEW.actualizado_en := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS colab_org_sello ON public.colab_organigrama_titulares;
CREATE TRIGGER colab_org_sello BEFORE INSERT OR UPDATE ON public.colab_organigrama_titulares
  FOR EACH ROW EXECUTE FUNCTION public._colab_org_sello();

ALTER TABLE public.colab_organigrama_titulares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.colab_organigrama_titulares FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.colab_organigrama_titulares TO authenticated;

DROP POLICY IF EXISTS "colab_org: leen quienes ven Colaboradores" ON public.colab_organigrama_titulares;
DROP POLICY IF EXISTS "colab_org: agregan editores" ON public.colab_organigrama_titulares;
DROP POLICY IF EXISTS "colab_org: cambian editores" ON public.colab_organigrama_titulares;
DROP POLICY IF EXISTS "colab_org: quitan editores" ON public.colab_organigrama_titulares;

CREATE POLICY "colab_org: leen quienes ven Colaboradores" ON public.colab_organigrama_titulares
  FOR SELECT TO authenticated USING ((SELECT public.colab_puede_ver()));
CREATE POLICY "colab_org: agregan editores" ON public.colab_organigrama_titulares
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_colab_editor()));
CREATE POLICY "colab_org: cambian editores" ON public.colab_organigrama_titulares
  FOR UPDATE TO authenticated USING ((SELECT public.is_colab_editor())) WITH CHECK ((SELECT public.is_colab_editor()));
CREATE POLICY "colab_org: quitan editores" ON public.colab_organigrama_titulares
  FOR DELETE TO authenticated USING ((SELECT public.is_colab_editor()));

-- ── Áreas acomodadas a mano ───────────────────────────────────────────────
--   mover    «clave» depende de otra área (ruta.padre); con unir = true, la tarjeta
--            se borró y su gente se dibuja en «ruta»
--   agregar  un área que no estaba
--   ocultar  una tarjeta quitada (mientras esté vacía)
--   distinta dos áreas de nombre parecido que no son la misma
--   ajuste   cómo se ve su tarjeta: otro nombre del área, el texto del cargo
--            («Encargado de la Gerencia…») y si se oculta su línea (ruta jsonb)
CREATE TABLE IF NOT EXISTS public.colab_organigrama_areas (
  clave           text NOT NULL CHECK (length(clave) BETWEEN 3 AND 1700),
  accion          text NOT NULL CHECK (accion IN ('mover', 'agregar', 'ocultar', 'distinta', 'ajuste')),
  ruta            jsonb,                          -- {direccion, subdireccion, gerencia, coordinacion}
  origen          jsonb,                          -- de dónde venía (para mostrarlo)
  unir            boolean NOT NULL DEFAULT false,
  actualizado_por uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (clave, accion),
  CHECK (accion NOT IN ('mover', 'agregar') OR (ruta IS NOT NULL AND jsonb_typeof(ruta) = 'object'))
);
-- Quien ya tenía la tabla: el tipo nuevo «ajuste».
ALTER TABLE public.colab_organigrama_areas DROP CONSTRAINT IF EXISTS colab_organigrama_areas_accion_check;
ALTER TABLE public.colab_organigrama_areas ADD CONSTRAINT colab_organigrama_areas_accion_check
  CHECK (accion IN ('mover', 'agregar', 'ocultar', 'distinta', 'ajuste'));
COMMENT ON TABLE public.colab_organigrama_areas IS 'Áreas del organigrama de Colaboradores acomodadas a mano: de quién depende cada una, agregadas y borradas.';

DROP TRIGGER IF EXISTS colab_org_sello ON public.colab_organigrama_areas;
CREATE TRIGGER colab_org_sello BEFORE INSERT OR UPDATE ON public.colab_organigrama_areas
  FOR EACH ROW EXECUTE FUNCTION public._colab_org_sello();

ALTER TABLE public.colab_organigrama_areas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.colab_organigrama_areas FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.colab_organigrama_areas TO authenticated;

DROP POLICY IF EXISTS "colab_org_areas: leen quienes ven Colaboradores" ON public.colab_organigrama_areas;
DROP POLICY IF EXISTS "colab_org_areas: agregan editores" ON public.colab_organigrama_areas;
DROP POLICY IF EXISTS "colab_org_areas: cambian editores" ON public.colab_organigrama_areas;
DROP POLICY IF EXISTS "colab_org_areas: quitan editores" ON public.colab_organigrama_areas;

CREATE POLICY "colab_org_areas: leen quienes ven Colaboradores" ON public.colab_organigrama_areas
  FOR SELECT TO authenticated USING ((SELECT public.colab_puede_ver()));
CREATE POLICY "colab_org_areas: agregan editores" ON public.colab_organigrama_areas
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_colab_editor()));
CREATE POLICY "colab_org_areas: cambian editores" ON public.colab_organigrama_areas
  FOR UPDATE TO authenticated USING ((SELECT public.is_colab_editor())) WITH CHECK ((SELECT public.is_colab_editor()));
CREATE POLICY "colab_org_areas: quitan editores" ON public.colab_organigrama_areas
  FOR DELETE TO authenticated USING ((SELECT public.is_colab_editor()));

-- ── Tiempo real: quien tiene abierto el organigrama ve al momento lo que cambian los
--    demás (áreas, titulares y la ficha de las personas). Realtime respeta las mismas
--    reglas de lectura: a nadie le llega lo que no podría leer.
DO $$
DECLARE t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['colab_organigrama_areas', 'colab_organigrama_titulares', 'agenda_2026'] LOOP
    -- Una tabla sin llave primaria (agenda_2026) que publica cambios necesita «REPLICA IDENTITY
    -- FULL»; sin eso Postgres rechaza todo UPDATE/DELETE («does not have a replica identity»).
    IF to_regclass('public.' || t) IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_index i WHERE i.indrelid = to_regclass('public.' || t) AND i.indisprimary) THEN
      EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', t);
    END IF;
    IF to_regclass('public.' || t) IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Para revisar:
--   SELECT area, num_empleado, actualizado_en FROM public.colab_organigrama_titulares ORDER BY actualizado_en DESC;
--   SELECT accion, clave, ruta, unir, actualizado_en FROM public.colab_organigrama_areas ORDER BY actualizado_en DESC;
