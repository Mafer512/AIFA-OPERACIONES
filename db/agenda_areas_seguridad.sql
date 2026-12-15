-- ============================================================================
-- AGENDA DE COMITÉS · Cada área agenda lo suyo, sin choques de horario
--
--   · Responsables por área: un administrador elige quién agenda por cada área
--     (varias personas por área; una persona puede llevar varias áreas), al dar de
--     alta al usuario o en Agenda → Responsables. También vale el rol con la clave
--     del área (p. ej. rol «DA»). El área de organización del usuario (Usuarios →
--     Área) NO da permiso de agendar: sólo dice dónde trabaja.
--   · Todos los usuarios de la plataforma VEN la agenda completa (para coordinarse);
--     cada quien CREA y CAMBIA sólo los comités y sesiones de sus áreas. Los demás
--     roles (editor, lector, los de otros módulos) sólo ven. Borrar: sólo
--     administradores (el área cancela; así no se pierde el historial).
--   · Las áreas reagendan solas sus sesiones, escribiendo el motivo y sin chocar
--     con otra sesión. Se avisa a quienes reciben las alertas de la agenda y a las
--     áreas que comparten integrantes con ese comité.
--   · Choques: cada comité tiene una duración típica (2 h si no se dice). Ninguna
--     sesión puede encimarse con otra el mismo día; sólo un administrador puede
--     autorizarlo, escribiendo por qué. La base lo revisa aunque se use la API.
--   · Actas: sólo administradores y el área del comité (también los archivos).
--   · Bitácora en la base: quién creó, cambió o borró cada comité y sesión.
--
-- Requiere: db/create_agenda_comites.sql, db/agenda_reagendar.sql,
-- db/agenda_actas.sql y db/agenda_alertas_push.sql. Es idempotente: se puede
-- repetir. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- ── 1. Las áreas válidas (las mismas de js/agenda.js AG_AREA) ─────────────────
CREATE TABLE IF NOT EXISTS public.agenda_areas (
  clave  text PRIMARY KEY CHECK (clave ~ '^[A-Z][A-Z0-9-]{1,15}$'),
  nombre text NOT NULL
);
INSERT INTO public.agenda_areas (clave, nombre) VALUES
  ('DG', 'Dirección General'), ('DO', 'Dirección de Operación'), ('DPE', 'Planeación Estratégica'),
  ('DCS', 'Comercial y Servicios'), ('DA', 'Administración'), ('DJ', 'Dirección Jurídica'),
  ('GPE', 'Gerencia de Procesos y Estadística'), ('SMS', 'SMS'),
  ('SD-SO', 'Subdirección Seg. Operacional'), ('SD-SA', 'Subdirección Seg. Aviación'),
  ('SD-ING', 'Subdirección de Ingeniería'), ('SD-SC', 'Subdirección Servicios Conexos'),
  ('SD-CE', 'Subdirección Coordinación Estratégica'), ('SD-PROY', 'Subdirección de Proyectos'),
  ('SD-SCPE', 'Subdirección Seguimiento y Control'), ('SD-CYS', 'Subdirección Comercial y Servicios'),
  ('SD-SAYC', 'Subdirección Servicios Aeroportuarios'), ('SD-MYC', 'Subdirección Movilidad y Calidad'),
  ('SD-RH', 'Subdirección Recursos Humanos'), ('SD-RM', 'Subdirección Recursos Materiales'),
  ('SD-RF', 'Subdirección Recursos Financieros'), ('SD-SIS', 'Subdirección de Sistemas'),
  ('SD-CONS', 'Subdirección Consultiva'), ('SD-CONT', 'Subdirección Contenciosa'),
  ('SD-ACORP', 'Subdirección Asuntos Corporativos'), ('GSO', 'Gerencia Seg. Operacional'),
  ('GC', 'Gerencia de Calidad'), ('UT', 'Unidad de Transparencia'), ('AFAC', 'AFAC / General')
ON CONFLICT (clave) DO UPDATE SET nombre = excluded.nombre;
-- Las que ya traen los comités capturados, aunque no estén en la lista.
INSERT INTO public.agenda_areas (clave, nombre)
SELECT DISTINCT c.area, c.area FROM public.agenda_comites c
 WHERE c.area ~ '^[A-Z][A-Z0-9-]{1,15}$'
ON CONFLICT (clave) DO NOTHING;
ALTER TABLE public.agenda_areas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agenda_areas FROM anon, public;
GRANT SELECT ON public.agenda_areas TO authenticated;
DROP POLICY IF EXISTS "agenda_areas: leer" ON public.agenda_areas;
CREATE POLICY "agenda_areas: leer" ON public.agenda_areas FOR SELECT TO authenticated USING (true);

-- ── 2. Responsables: quién agenda por cada área ──────────────────────────────
CREATE TABLE IF NOT EXISTS public.agenda_responsables (
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  area         text NOT NULL REFERENCES public.agenda_areas(clave) ON UPDATE CASCADE,
  asignado_por uuid DEFAULT auth.uid(),
  asignado_en  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, area)
);
COMMENT ON TABLE public.agenda_responsables IS 'Quién agenda por cada área en la Agenda de Comités (lo asigna un administrador).';
ALTER TABLE public.agenda_responsables ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agenda_responsables FROM anon, public;
GRANT SELECT, INSERT, DELETE ON public.agenda_responsables TO authenticated;

-- ¿Quién está conectado es administrador? (las dos tablas de roles)
CREATE OR REPLACE FUNCTION public.agenda_es_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles ur
                  WHERE ur.user_id = auth.uid() AND lower(ur.role) IN ('admin', 'superadmin', 'superuser'))
      OR EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                  WHERE ua.usuario_id = auth.uid() AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'
                    AND lower(ua.rol) IN ('admin', 'superadmin', 'superuser'));
$$;

/** Las áreas que agenda quien está conectado: las asignadas y la de su rol, sólo si es un área válida.
    El área de organización (permissions.area) no cuenta: muchas personas la tienen y no agendan. */
CREATE OR REPLACE FUNCTION public.agenda_mis_areas()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(array_agg(DISTINCT a.clave ORDER BY a.clave), '{}')
    FROM public.agenda_areas a
   WHERE auth.uid() IS NOT NULL AND a.clave IN (
         SELECT r.area FROM public.agenda_responsables r WHERE r.user_id = auth.uid()
         UNION SELECT ur.role FROM public.user_roles ur WHERE ur.user_id = auth.uid()
         UNION SELECT ua.rol FROM public.usuarios_aplicaciones ua JOIN public.aplicaciones ap ON ap.id = ua.aplicacion_id
                WHERE ua.usuario_id = auth.uid() AND ap.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'
         UNION SELECT CASE ur.role WHEN 'operacion' THEN 'DO' WHEN 'administracion' THEN 'DA' WHEN 'planeacion' THEN 'DPE'
                     WHEN 'comercial' THEN 'DCS' WHEN 'seguridad_op' THEN 'GSO' WHEN 'transparencia' THEN 'UT'
                     WHEN 'calidad' THEN 'GC' END
                 FROM public.user_roles ur WHERE ur.user_id = auth.uid());
$$;

/** ¿Puede crear o cambiar lo de esa área? Administradores: todo. El rol «editor» ya no edita todas. */
CREATE OR REPLACE FUNCTION public.agenda_puede_editar(p_area text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (public.agenda_es_admin() OR p_area = ANY (public.agenda_mis_areas()));
$$;

/** Compatibilidad: la primera de sus áreas. */
CREATE OR REPLACE FUNCTION public.get_user_agenda_area()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT (public.agenda_mis_areas())[1]; $$;

/** ¿Es usuario de la plataforma? (ve la agenda completa) */
CREATE OR REPLACE FUNCTION public.agenda_puede_ver()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
         EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                  WHERE ua.usuario_id = auth.uid() AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'));
$$;

DROP POLICY IF EXISTS "agenda_responsables: ver" ON public.agenda_responsables;
DROP POLICY IF EXISTS "agenda_responsables: asigna admin" ON public.agenda_responsables;
DROP POLICY IF EXISTS "agenda_responsables: quita admin" ON public.agenda_responsables;
CREATE POLICY "agenda_responsables: ver" ON public.agenda_responsables FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR (SELECT public.agenda_es_admin()));
CREATE POLICY "agenda_responsables: asigna admin" ON public.agenda_responsables FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.agenda_es_admin()));
CREATE POLICY "agenda_responsables: quita admin" ON public.agenda_responsables FOR DELETE TO authenticated
  USING ((SELECT public.agenda_es_admin()));

/** Para el panel del administrador: los responsables con su nombre. */
CREATE OR REPLACE FUNCTION public.agenda_responsables_lista()
RETURNS TABLE (user_id uuid, nombre text, email text, area text, asignado_en timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.agenda_es_admin() THEN RAISE EXCEPTION 'Sólo un administrador ve a los responsables.' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT r.user_id, public._agenda_alertas_nombre(u.raw_user_meta_data, u.email), u.email::text, r.area, r.asignado_en
    FROM public.agenda_responsables r JOIN auth.users u ON u.id = r.user_id
   ORDER BY r.area, 2;
END;
$$;

/** Para el aviso del administrador: quién tiene el módulo de la Agenda marcado pero ningún área asignada. */
CREATE OR REPLACE FUNCTION public.agenda_sin_area()
RETURNS TABLE (user_id uuid, nombre text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.agenda_es_admin() THEN RAISE EXCEPTION 'Sólo un administrador lo ve.' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT DISTINCT u.id, public._agenda_alertas_nombre(u.raw_user_meta_data, u.email), u.email::text
    FROM auth.users u
   WHERE (EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id
                   AND coalesce(ur.permissions->'allowed_sections', '[]'::jsonb) ? 'agenda')
       OR EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                   WHERE ua.usuario_id = u.id AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO'
                     AND coalesce(ua.permisos->'allowed_sections', '[]'::jsonb) ? 'agenda'))
     AND NOT EXISTS (SELECT 1 FROM public.agenda_responsables r WHERE r.user_id = u.id)
     AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id AND lower(ur.role) IN ('admin', 'superadmin', 'superuser'))
   ORDER BY 2;
END;
$$;

-- ── 3. Reglas de las tablas: todos ven, cada área cambia lo suyo, borrar es de admin ──
ALTER TABLE public.agenda_comites ADD COLUMN IF NOT EXISTS duracion_min int NOT NULL DEFAULT 120;
ALTER TABLE public.agenda_comites DROP CONSTRAINT IF EXISTS agenda_comites_duracion_chk;
ALTER TABLE public.agenda_comites ADD CONSTRAINT agenda_comites_duracion_chk CHECK (duracion_min BETWEEN 15 AND 720);
COMMENT ON COLUMN public.agenda_comites.duracion_min IS 'Cuánto dura una sesión normalmente (minutos): sirve para revisar choques.';
ALTER TABLE public.agenda_reuniones ADD COLUMN IF NOT EXISTS choque_autorizado text;
COMMENT ON COLUMN public.agenda_reuniones.choque_autorizado IS 'Si un administrador autorizó que se encime con otra sesión: por qué.';

DO $$
DECLARE t text; p record;
BEGIN
  FOREACH t IN ARRAY ARRAY['agenda_comites', 'agenda_reuniones', 'agenda_temas', 'agenda_acuerdos'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('CREATE POLICY "%s: ven los usuarios" ON public.%I FOR SELECT TO authenticated USING ((SELECT public.agenda_puede_ver()))', t, t);
    EXECUTE format('CREATE POLICY "%s: agrega su área" ON public.%I FOR INSERT TO authenticated WITH CHECK (public.agenda_puede_editar(area))', t, t);
    EXECUTE format('CREATE POLICY "%s: cambia su área" ON public.%I FOR UPDATE TO authenticated USING (public.agenda_puede_editar(area)) WITH CHECK (public.agenda_puede_editar(area))', t, t);
    IF t IN ('agenda_comites', 'agenda_reuniones') THEN
      -- Un comité o una sesión no se borran: se cancelan. Borrar es de administradores.
      EXECUTE format('CREATE POLICY "%s: borra admin" ON public.%I FOR DELETE TO authenticated USING ((SELECT public.agenda_es_admin()))', t, t);
    ELSE
      EXECUTE format('CREATE POLICY "%s: borra su área" ON public.%I FOR DELETE TO authenticated USING (public.agenda_puede_editar(area))', t, t);
    END IF;
  END LOOP;
END $$;

-- El área de una sesión es la de su comité (nadie la etiqueta con otra para colarse),
-- y la de un acuerdo o un tema, la de su sesión.
CREATE OR REPLACE FUNCTION public._agenda_area_de_comite()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v text;
BEGIN
  IF NEW.comite_id IS NOT NULL THEN
    SELECT area INTO v FROM public.agenda_comites WHERE id = NEW.comite_id;
    IF FOUND THEN NEW.area := v; END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_agenda_reuniones_area ON public.agenda_reuniones;
CREATE TRIGGER trg_agenda_reuniones_area BEFORE INSERT OR UPDATE OF comite_id, area ON public.agenda_reuniones
  FOR EACH ROW EXECUTE FUNCTION public._agenda_area_de_comite();

CREATE OR REPLACE FUNCTION public._agenda_area_de_sesion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v text;
BEGIN
  IF NEW.reunion_id IS NOT NULL THEN
    SELECT area INTO v FROM public.agenda_reuniones WHERE id = NEW.reunion_id;
    IF FOUND THEN NEW.area := v; END IF;
  END IF;
  RETURN NEW;
END;
$$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agenda_temas', 'agenda_acuerdos'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_area ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_area BEFORE INSERT OR UPDATE OF reunion_id, area ON public.%I FOR EACH ROW EXECUTE FUNCTION public._agenda_area_de_sesion()', t, t);
  END LOOP;
END $$;

-- Si un administrador cambia el área de un comité, sus sesiones (y lo de ellas) la siguen.
CREATE OR REPLACE FUNCTION public._agenda_comite_cambia_area()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.area IS DISTINCT FROM OLD.area THEN
    UPDATE public.agenda_reuniones SET area = NEW.area WHERE comite_id = NEW.id;
    UPDATE public.agenda_temas t SET area = NEW.area FROM public.agenda_reuniones r WHERE r.id = t.reunion_id AND r.comite_id = NEW.id;
    UPDATE public.agenda_acuerdos a SET area = NEW.area FROM public.agenda_reuniones r WHERE r.id = a.reunion_id AND r.comite_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_agenda_comites_area ON public.agenda_comites;
CREATE TRIGGER trg_agenda_comites_area AFTER UPDATE OF area ON public.agenda_comites
  FOR EACH ROW EXECUTE FUNCTION public._agenda_comite_cambia_area();

-- ── 4. Choques de horario ────────────────────────────────────────────────────
/** Los integrantes de un comité, normalizados («Lic. Juan Pérez — Presidente» → «juan perez»). */
CREATE OR REPLACE FUNCTION public._agenda_personas(p text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT coalesce(array_agg(DISTINCT n), '{}') FROM (
    SELECT btrim(regexp_replace(regexp_replace(
             lower(translate(split_part(split_part(x, '—', 1), ' - ', 1), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun')),
             '^(lic|ing|mtro|mtra|dr|dra|arq|cp|c\.p|gral|cap|tte|cor)\.?\s+', ''), '\s+', ' ', 'g')) AS n
      FROM unnest(regexp_split_to_array(coalesce(p, ''), '\s*[|\n]\s*')) AS x) s
   WHERE length(n) >= 5;
$$;

/** Minutos desde la medianoche. */
CREATE OR REPLACE FUNCTION public._agenda_min(t time)
RETURNS int LANGUAGE sql IMMUTABLE AS $$ SELECT (extract(epoch FROM t) / 60)::int; $$;

/**
 * Las sesiones de ese día que se enciman con [inicio, fin) (sin fin: la duración del
 * comité, o 2 h). Dice cuántos integrantes comparten. Las canceladas no cuentan.
 */
CREATE OR REPLACE FUNCTION public.agenda_choques(p_fecha date, p_inicio time, p_fin time, p_comite uuid, p_excluir uuid DEFAULT NULL)
RETURNS TABLE (id uuid, comite_id uuid, comite text, area text, hora_inicio time, hora_fin time, comunes int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH yo AS (
    SELECT public._agenda_min(p_inicio) AS i,
           CASE WHEN p_fin > p_inicio THEN public._agenda_min(p_fin)
                ELSE public._agenda_min(p_inicio) + coalesce((SELECT c.duracion_min FROM public.agenda_comites c WHERE c.id = p_comite), 120) END AS f,
           (SELECT public._agenda_personas(c.integrantes) FROM public.agenda_comites c WHERE c.id = p_comite) AS gente)
  SELECT r.id, r.comite_id, coalesce(nullif(c.acronimo, ''), c.nombre), r.area, r.hora_inicio,
         (time '00:00' + make_interval(mins => least(x.f, 1439)))::time,
         coalesce(cardinality(ARRAY(SELECT unnest(yo.gente) INTERSECT SELECT unnest(public._agenda_personas(c.integrantes)))), 0)
    FROM public.agenda_reuniones r
    JOIN public.agenda_comites c ON c.id = r.comite_id
   CROSS JOIN yo
   CROSS JOIN LATERAL (SELECT public._agenda_min(r.hora_inicio) AS i,
                              CASE WHEN r.hora_fin > r.hora_inicio THEN public._agenda_min(r.hora_fin)
                                   ELSE public._agenda_min(r.hora_inicio) + coalesce(c.duracion_min, 120) END AS f) x
   WHERE p_inicio IS NOT NULL AND p_fecha IS NOT NULL
     AND r.fecha_sesion = p_fecha AND r.hora_inicio IS NOT NULL
     AND r.estatus IS DISTINCT FROM 'Cancelada'
     AND (p_excluir IS NULL OR r.id <> p_excluir)
     AND x.i < yo.f AND x.f > yo.i
   ORDER BY r.hora_inicio;
$$;
REVOKE ALL ON FUNCTION public.agenda_choques(date, time, time, uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.agenda_choques(date, time, time, uuid, uuid) TO authenticated;

-- ── 5. Lo que se revisa al guardar una sesión ────────────────────────────────
-- Una sola función, para que el orden sea siempre el mismo: reagenda y luego choques.
CREATE OR REPLACE FUNCTION public.agenda_reuniones_reglas()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  v_admin boolean;
  v_mueve boolean := false;
  v_lista text;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;          -- SQL Editor / procesos del sistema
  v_admin := public.agenda_es_admin();
  IF TG_OP = 'UPDATE' THEN
    v_mueve := NEW.fecha_sesion IS DISTINCT FROM OLD.fecha_sesion OR NEW.hora_inicio IS DISTINCT FROM OLD.hora_inicio;
  END IF;

  -- Reagendar: el área lo hace sola, con motivo. Lo celebrado ya no se mueve.
  IF v_mueve THEN
    IF OLD.estatus = 'Celebrada' AND NOT v_admin THEN
      RAISE EXCEPTION 'Una sesión ya celebrada no se reagenda.' USING ERRCODE = '42501';
    END IF;
    IF coalesce(btrim(NEW.motivo_reprogramacion), '') = '' AND NOT v_admin THEN
      RAISE EXCEPTION 'Para reagendar escribe el motivo.' USING ERRCODE = '22023';
    END IF;
    NEW.reprogramada_de := OLD.fecha_sesion;
    NEW.reprogramada_en := now();
    SELECT coalesce(nullif(public._agenda_alertas_nombre(u.raw_user_meta_data, u.email), ''), u.email)
      INTO NEW.reprogramada_por FROM auth.users u WHERE u.id = auth.uid();
  END IF;

  -- Sin hora no se puede revisar que no choque.
  IF TG_OP = 'INSERT' AND NEW.hora_inicio IS NULL AND NEW.estatus IS DISTINCT FROM 'Cancelada' AND NOT v_admin THEN
    RAISE EXCEPTION 'Pon la hora de la sesión: sin hora no se puede revisar que no choque con otra.' USING ERRCODE = '22023';
  END IF;

  -- Choques: al crear, al mover, al cambiar la hora de fin o al reabrir una cancelada.
  IF NEW.hora_inicio IS NOT NULL AND NEW.estatus IS DISTINCT FROM 'Cancelada'
     AND (TG_OP = 'INSERT' OR v_mueve OR NEW.hora_fin IS DISTINCT FROM OLD.hora_fin OR OLD.estatus = 'Cancelada') THEN
    SELECT string_agg(ch.comite || ' (' || to_char(ch.hora_inicio, 'HH24:MI') || '–' || to_char(ch.hora_fin, 'HH24:MI')
             || CASE WHEN ch.comunes > 0 THEN ', ' || ch.comunes || CASE WHEN ch.comunes = 1 THEN ' integrante en común' ELSE ' integrantes en común' END ELSE '' END || ')', '; ')
      INTO v_lista
      FROM public.agenda_choques(NEW.fecha_sesion, NEW.hora_inicio, NEW.hora_fin, NEW.comite_id, NEW.id) ch;
    IF v_lista IS NOT NULL THEN
      IF NOT (v_admin AND coalesce(btrim(NEW.choque_autorizado), '') <> '') THEN
        RAISE EXCEPTION 'CHOQUE: Se encima con %', v_lista USING ERRCODE = '23P01',
          HINT = 'Elige otra hora o fecha. Sólo un administrador puede autorizar un choque, escribiendo por qué.';
      END IF;
    ELSE
      NEW.choque_autorizado := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_agenda_reuniones_solo_admin_reagenda ON public.agenda_reuniones;
DROP TRIGGER IF EXISTS trg_agenda_reuniones_reglas ON public.agenda_reuniones;
CREATE TRIGGER trg_agenda_reuniones_reglas BEFORE INSERT OR UPDATE ON public.agenda_reuniones
  FOR EACH ROW EXECUTE FUNCTION public.agenda_reuniones_reglas();

-- ── 6. Aviso al reagendar: a quienes reciben las alertas de la agenda, al área del comité
--       y a las áreas cuyos comités comparten integrantes con él ──
CREATE OR REPLACE FUNCTION public._agenda_usuarios_de_area(p_area text)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT r.user_id FROM public.agenda_responsables r WHERE r.area = p_area
  UNION SELECT ur.user_id FROM public.user_roles ur WHERE ur.role = p_area;
$$;

CREATE OR REPLACE FUNCTION public._agenda_avisar_reagenda()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_msg text;
  v_gente text[];
BEGIN
  IF auth.uid() IS NULL OR NOT (NEW.fecha_sesion IS DISTINCT FROM OLD.fecha_sesion OR NEW.hora_inicio IS DISTINCT FROM OLD.hora_inicio) THEN
    RETURN NULL;
  END IF;
  BEGIN   -- un aviso que no se pudo formar nunca detiene la reagenda
    v_msg := 'Reagendada del ' || to_char(OLD.fecha_sesion, 'DD/MM/YYYY') || coalesce(' ' || to_char(OLD.hora_inicio, 'HH24:MI'), '')
          || ' al ' || to_char(NEW.fecha_sesion, 'DD/MM/YYYY') || coalesce(' ' || to_char(NEW.hora_inicio, 'HH24:MI'), '')
          || coalesce(' por ' || NEW.reprogramada_por, '') || coalesce('. Motivo: ' || nullif(btrim(NEW.motivo_reprogramacion), ''), '') || '.';
    SELECT public._agenda_personas(c.integrantes) INTO v_gente FROM public.agenda_comites c WHERE c.id = NEW.comite_id;
    INSERT INTO public.agenda_alertas_envios (user_id, reunion_id, tipo, clave, mensaje, creado_por)
    SELECT DISTINCT d.uid, NEW.id, 'manual', 'reagenda-' || NEW.id || '-' || floor(extract(epoch FROM now())), v_msg, auth.uid()
      FROM (
        -- quienes reciben las alertas de la agenda (las que configura el administrador) para ese comité
        SELECT d.user_id AS uid FROM public.agenda_alertas_destinatarios d
         WHERE d.activo AND (d.comites IS NULL OR cardinality(d.comites) = 0 OR NEW.comite_id = ANY (d.comites))
        UNION SELECT public._agenda_usuarios_de_area(NEW.area)
        UNION SELECT public._agenda_usuarios_de_area(c.area) FROM public.agenda_comites c
               WHERE c.id <> NEW.comite_id AND coalesce(cardinality(v_gente), 0) > 0
                 AND public._agenda_personas(c.integrantes) && v_gente) d
      JOIN auth.users u ON u.id = d.uid
     WHERE d.uid IS NOT NULL AND d.uid <> auth.uid()
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'agenda: no se formó el aviso de reagenda: %', SQLERRM;
  END;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_agenda_reuniones_aviso_reagenda ON public.agenda_reuniones;
CREATE TRIGGER trg_agenda_reuniones_aviso_reagenda AFTER UPDATE ON public.agenda_reuniones
  FOR EACH ROW EXECUTE FUNCTION public._agenda_avisar_reagenda();

-- ── 7. Actas: sólo administradores y el área del comité ──────────────────────
CREATE OR REPLACE FUNCTION public.agenda_actas_puede_editar(p_reunion text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_area text;
BEGIN
  IF auth.uid() IS NULL OR p_reunion IS NULL
     OR p_reunion !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  SELECT area INTO v_area FROM public.agenda_reuniones WHERE id = p_reunion::uuid;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN public.agenda_puede_editar(v_area);
END;
$$;
DO $$
BEGIN
  IF to_regclass('public.agenda_actas') IS NOT NULL THEN
    DROP POLICY IF EXISTS "agenda_actas_select" ON public.agenda_actas;
    CREATE POLICY "agenda_actas_select" ON public.agenda_actas FOR SELECT TO authenticated
      USING (public.agenda_actas_puede_editar(reunion_id::text));
  END IF;
END $$;
DROP POLICY IF EXISTS "agenda_actas_archivos_select" ON storage.objects;
CREATE POLICY "agenda_actas_archivos_select" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'agenda-actas' AND public.agenda_actas_puede_editar(split_part(name, '/', 1)));

-- ── 8. Bitácora en la base ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agenda_bitacora (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  en           timestamptz NOT NULL DEFAULT now(),
  tabla        text NOT NULL,
  registro     uuid,
  accion       text NOT NULL,
  area         text,
  quien        uuid,
  quien_nombre text,
  cambios      jsonb
);
CREATE INDEX IF NOT EXISTS idx_agenda_bitacora_registro ON public.agenda_bitacora (registro, en DESC);
ALTER TABLE public.agenda_bitacora ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agenda_bitacora FROM anon, public, authenticated;
GRANT SELECT ON public.agenda_bitacora TO authenticated;
DROP POLICY IF EXISTS "agenda_bitacora: admin y su área" ON public.agenda_bitacora;
CREATE POLICY "agenda_bitacora: admin y su área" ON public.agenda_bitacora FOR SELECT TO authenticated
  USING ((SELECT public.agenda_es_admin()) OR public.agenda_puede_editar(area));

CREATE OR REPLACE FUNCTION public._agenda_anotar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  v_antes jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  v_despues jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  v_cambios jsonb;
  v_nombre text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(k, jsonb_build_array(v_antes->k, v_despues->k)) INTO v_cambios
      FROM jsonb_object_keys(v_despues) k
     WHERE k NOT IN ('updated_at') AND (v_antes->k) IS DISTINCT FROM (v_despues->k);
    IF v_cambios IS NULL THEN RETURN NULL; END IF;
  ELSE
    v_cambios := coalesce(v_despues, v_antes) - 'created_at' - 'updated_at';
  END IF;
  IF auth.uid() IS NOT NULL THEN
    SELECT coalesce(nullif(public._agenda_alertas_nombre(u.raw_user_meta_data, u.email), ''), u.email)
      INTO v_nombre FROM auth.users u WHERE u.id = auth.uid();
  END IF;
  INSERT INTO public.agenda_bitacora (tabla, registro, accion, area, quien, quien_nombre, cambios)
  VALUES (TG_TABLE_NAME, (coalesce(v_despues, v_antes)->>'id')::uuid, TG_OP, coalesce(v_despues, v_antes)->>'area',
          auth.uid(), coalesce(v_nombre, 'Sistema'), v_cambios);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_agenda_comites_bitacora ON public.agenda_comites;
CREATE TRIGGER trg_agenda_comites_bitacora AFTER INSERT OR UPDATE OR DELETE ON public.agenda_comites
  FOR EACH ROW EXECUTE FUNCTION public._agenda_anotar();
DROP TRIGGER IF EXISTS trg_agenda_reuniones_bitacora ON public.agenda_reuniones;
CREATE TRIGGER trg_agenda_reuniones_bitacora AFTER INSERT OR UPDATE OR DELETE ON public.agenda_reuniones
  FOR EACH ROW EXECUTE FUNCTION public._agenda_anotar();

REVOKE ALL ON FUNCTION public.agenda_mis_areas(), public.agenda_puede_ver(), public.agenda_responsables_lista(), public.agenda_sin_area() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.agenda_mis_areas(), public.agenda_puede_ver(), public.agenda_responsables_lista(), public.agenda_sin_area() TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
