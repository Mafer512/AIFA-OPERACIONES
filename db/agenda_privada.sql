-- ============================================================================
-- DIRECCIÓN · Calendario privado («agenda» en las tablas; lo que un jefe tiene programado día con día)
--
-- Quién ve qué — lo decide la base, no la página:
--   · Cada agenda tiene un dueño (el jefe) y las personas que él autoriza:
--       dueño   → ve, captura y decide quién más tiene acceso
--       captura → ve y captura (p. ej. su asistente)
--       consulta→ sólo ve
--   · Sólo un superadministrador crea una agenda y le asigna su dueño. A partir de
--     ahí, sólo el dueño deja entrar a alguien: el superadministrador no ve lo que
--     hay dentro ni puede darse acceso. Únicamente si la agenda se queda sin un
--     dueño activo (baja) puede nombrar a otro, y queda en la bitácora.
--   · Sin sesión, sin ser miembro o con la cuenta dada de baja en la plataforma,
--     no se ve nada (ni siquiera que la agenda existe).
--   · Sin avisos al teléfono ni tiempo real: el contenido no sale de la base
--     más que a la pantalla de quien tiene acceso.
--   · Quién capturó o cambió cada cosa lo pone la base (no se puede falsear) y
--     cada acceso dado o quitado, y cada tarea borrada, queda en una bitácora
--     que ve el dueño.
--
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

BEGIN;

-- ── 1. Tablas ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agpriv_agendas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre      text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  creado_por  text,
  creado_en   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.agpriv_miembros (
  agenda_id    uuid NOT NULL REFERENCES public.agpriv_agendas(id) ON DELETE CASCADE,
  email        text NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%@%'),
  nombre       text,
  rol          text NOT NULL CHECK (rol IN ('dueno', 'captura', 'consulta')),
  agregado_por text,
  creado_en    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agenda_id, email)
);

CREATE TABLE IF NOT EXISTS public.agpriv_tareas (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agenda_id        uuid NOT NULL REFERENCES public.agpriv_agendas(id) ON DELETE CASCADE,
  fecha            date NOT NULL,
  hora             time,
  hora_fin         time,
  titulo           text NOT NULL CHECK (length(btrim(titulo)) BETWEEN 1 AND 200),
  lugar            text CHECK (lugar IS NULL OR length(lugar) <= 200),
  notas            text CHECK (notas IS NULL OR length(notas) <= 2000),
  prioridad        text NOT NULL DEFAULT 'normal' CHECK (prioridad IN ('normal', 'alta')),
  estado           text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'hecha', 'cancelada')),
  hecha_en         timestamptz,
  creado_por       text,
  creado_por_email text,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  actualizado_por  text,
  actualizado_en   timestamptz NOT NULL DEFAULT now(),
  CHECK (hora_fin IS NULL OR hora IS NULL OR hora_fin >= hora)
);
-- Tipo de actividad (da el color). Vacío = la página lo deduce de lo escrito.
ALTER TABLE public.agpriv_tareas ADD COLUMN IF NOT EXISTS tipo text;
ALTER TABLE public.agpriv_tareas DROP CONSTRAINT IF EXISTS agpriv_tareas_tipo;
ALTER TABLE public.agpriv_tareas ADD CONSTRAINT agpriv_tareas_tipo
  CHECK (tipo IS NULL OR tipo IN ('junta', 'llamada', 'evento', 'visita', 'documento', 'clase', 'personal', 'otro'));
CREATE INDEX IF NOT EXISTS idx_agpriv_tareas_fecha ON public.agpriv_tareas (agenda_id, fecha);

CREATE TABLE IF NOT EXISTS public.agpriv_bitacora (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agenda_id  uuid NOT NULL REFERENCES public.agpriv_agendas(id) ON DELETE CASCADE,
  quien      text,
  accion     text NOT NULL,
  detalle    text,
  creado_en  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agpriv_bitacora ON public.agpriv_bitacora (agenda_id, creado_en DESC);

-- ── 2. ¿Quién es quién? ─────────────────────────────────────────────────────────
-- Mi correo (el de la sesión).
CREATE OR REPLACE FUNCTION public._agpriv_yo()
RETURNS text LANGUAGE sql STABLE SET search_path = public
AS $$ SELECT nullif(lower(coalesce(auth.jwt() ->> 'email', '')), ''); $$;

-- ¿La cuenta sigue activa en la plataforma? (dada de baja → pierde el acceso al instante)
CREATE OR REPLACE FUNCTION public._agpriv_activa(p_email text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users u
     WHERE lower(u.email) = lower(p_email)
       AND (u.banned_until IS NULL OR u.banned_until < now())
       AND (EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                     WHERE ua.usuario_id = u.id AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO')
            OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id AND lower(ur.role) IN ('superadmin', 'superuser'))));
$$;

-- ¿Soy superadministrador? (crea agendas y asigna dueños; no ve su contenido)
CREATE OR REPLACE FUNCTION public.agpriv_soy_superadmin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
  SELECT coalesce((
    SELECT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id AND lower(ur.role) IN ('superadmin', 'superuser'))
        OR EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua JOIN public.aplicaciones a ON a.id = ua.aplicacion_id
                    WHERE ua.usuario_id = u.id AND a.clave = 'OPERACIONES' AND ua.estado = 'ACTIVO' AND lower(ua.rol) IN ('superadmin', 'superuser'))
      FROM auth.users u WHERE lower(u.email) = public._agpriv_yo() LIMIT 1), false);
$$;

-- Mi papel en una agenda (NULL = ninguno).
CREATE OR REPLACE FUNCTION public._agpriv_rol(p_agenda uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT m.rol FROM public.agpriv_miembros m
   WHERE m.agenda_id = p_agenda AND m.email = public._agpriv_yo() AND public._agpriv_activa(m.email)
   LIMIT 1;
$$;

-- Mi nombre para lo que capturo.
CREATE OR REPLACE FUNCTION public._agpriv_nombre()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
  SELECT coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                  nullif(btrim(u.raw_user_meta_data ->> 'name'), ''), split_part(u.email, '@', 1))
    FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
   WHERE lower(u.email) = public._agpriv_yo() LIMIT 1;
$$;

-- ¿La agenda se quedó sin un dueño activo? (para poder nombrar a otro)
CREATE OR REPLACE FUNCTION public._agpriv_sin_dueno(p_agenda uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.agpriv_miembros m
                      WHERE m.agenda_id = p_agenda AND m.rol = 'dueno' AND public._agpriv_activa(m.email));
$$;

-- ── 3. Reglas de acceso (RLS) ─────────────────────────────────────────────────────
ALTER TABLE public.agpriv_agendas  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agpriv_miembros ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agpriv_tareas   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agpriv_bitacora ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.agpriv_agendas, public.agpriv_miembros, public.agpriv_tareas, public.agpriv_bitacora FROM anon, authenticated, public;
-- Agendas, miembros y bitácora sólo se leen; se cambian con las funciones de abajo.
GRANT SELECT ON public.agpriv_agendas, public.agpriv_miembros, public.agpriv_bitacora TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agpriv_tareas TO authenticated;

DROP POLICY IF EXISTS "agpriv_agendas_ver" ON public.agpriv_agendas;
CREATE POLICY "agpriv_agendas_ver" ON public.agpriv_agendas FOR SELECT TO authenticated
  USING (public._agpriv_rol(id) IS NOT NULL OR public.agpriv_soy_superadmin());

DROP POLICY IF EXISTS "agpriv_miembros_ver" ON public.agpriv_miembros;
CREATE POLICY "agpriv_miembros_ver" ON public.agpriv_miembros FOR SELECT TO authenticated
  USING (public._agpriv_rol(agenda_id) IS NOT NULL OR public.agpriv_soy_superadmin());

DROP POLICY IF EXISTS "agpriv_bitacora_ver" ON public.agpriv_bitacora;
CREATE POLICY "agpriv_bitacora_ver" ON public.agpriv_bitacora FOR SELECT TO authenticated
  -- El superadministrador ve los movimientos de acceso, no los títulos de lo borrado.
  USING (public._agpriv_rol(agenda_id) = 'dueno' OR (accion <> 'borro' AND public.agpriv_soy_superadmin()));

-- Las tareas: sólo los miembros (el superadministrador NO, si no es miembro).
DROP POLICY IF EXISTS "agpriv_tareas_ver" ON public.agpriv_tareas;
CREATE POLICY "agpriv_tareas_ver" ON public.agpriv_tareas FOR SELECT TO authenticated
  USING (public._agpriv_rol(agenda_id) IS NOT NULL);
DROP POLICY IF EXISTS "agpriv_tareas_crear" ON public.agpriv_tareas;
CREATE POLICY "agpriv_tareas_crear" ON public.agpriv_tareas FOR INSERT TO authenticated
  WITH CHECK (public._agpriv_rol(agenda_id) IN ('dueno', 'captura'));
DROP POLICY IF EXISTS "agpriv_tareas_cambiar" ON public.agpriv_tareas;
CREATE POLICY "agpriv_tareas_cambiar" ON public.agpriv_tareas FOR UPDATE TO authenticated
  USING (public._agpriv_rol(agenda_id) IN ('dueno', 'captura'))
  WITH CHECK (public._agpriv_rol(agenda_id) IN ('dueno', 'captura'));
DROP POLICY IF EXISTS "agpriv_tareas_borrar" ON public.agpriv_tareas;
CREATE POLICY "agpriv_tareas_borrar" ON public.agpriv_tareas FOR DELETE TO authenticated
  USING (public._agpriv_rol(agenda_id) IN ('dueno', 'captura'));

-- ── 4. Quién capturó y cuándo: lo pone la base ──────────────────────────────────
CREATE OR REPLACE FUNCTION public._agpriv_sello()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.creado_por_email := public._agpriv_yo();
    NEW.creado_por       := public._agpriv_nombre();
    NEW.creado_en        := now();
  ELSE
    -- Ni de agenda se cambia, ni quién la capturó.
    NEW.agenda_id        := OLD.agenda_id;
    NEW.creado_por_email := OLD.creado_por_email;
    NEW.creado_por       := OLD.creado_por;
    NEW.creado_en        := OLD.creado_en;
  END IF;
  NEW.actualizado_por := public._agpriv_nombre();
  NEW.actualizado_en  := now();
  NEW.titulo := btrim(NEW.titulo);
  NEW.lugar  := nullif(btrim(NEW.lugar), '');
  NEW.notas  := nullif(btrim(NEW.notas), '');
  IF NEW.estado = 'hecha' AND (TG_OP = 'INSERT' OR OLD.estado IS DISTINCT FROM 'hecha') THEN NEW.hecha_en := now();
  ELSIF NEW.estado <> 'hecha' THEN NEW.hecha_en := NULL;
  ELSE NEW.hecha_en := OLD.hecha_en; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_agpriv_sello ON public.agpriv_tareas;
CREATE TRIGGER trg_agpriv_sello BEFORE INSERT OR UPDATE ON public.agpriv_tareas
FOR EACH ROW EXECUTE FUNCTION public._agpriv_sello();

-- Una tarea borrada queda en la bitácora (sólo su título y fecha).
CREATE OR REPLACE FUNCTION public._agpriv_borrada()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.agpriv_bitacora (agenda_id, quien, accion, detalle)
  VALUES (OLD.agenda_id, coalesce(public._agpriv_nombre(), 'Base de datos'), 'borro',
          '«' || left(OLD.titulo, 120) || '» del ' || to_char(OLD.fecha, 'DD/MM/YYYY'));
  RETURN NULL;
EXCEPTION WHEN foreign_key_violation THEN RETURN NULL;   -- se borró la agenda completa
END;
$$;
DROP TRIGGER IF EXISTS trg_agpriv_borrada ON public.agpriv_tareas;
CREATE TRIGGER trg_agpriv_borrada AFTER DELETE ON public.agpriv_tareas
FOR EACH ROW EXECUTE FUNCTION public._agpriv_borrada();

-- ── 5. Lo que usa la página ───────────────────────────────────────────────────────
-- Mis agendas y mi papel en cada una. Al superadministrador también le salen las
-- demás (sin papel), sólo para administrar quién entra.
CREATE OR REPLACE FUNCTION public.agpriv_mis_agendas()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'superadmin', public.agpriv_soy_superadmin(),
    'agendas', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', a.id, 'nombre', a.nombre, 'rol', public._agpriv_rol(a.id), 'sin_dueno', public._agpriv_sin_dueno(a.id),
                                          'dueno', (SELECT m.nombre FROM public.agpriv_miembros m WHERE m.agenda_id = a.id AND m.rol = 'dueno' ORDER BY m.creado_en LIMIT 1))
                       ORDER BY public._agpriv_rol(a.id) IS NULL, a.nombre)
        FROM public.agpriv_agendas a
       WHERE public._agpriv_rol(a.id) IS NOT NULL OR public.agpriv_soy_superadmin()), '[]'::jsonb))
  WHERE public._agpriv_yo() IS NOT NULL;
$$;

-- Crear una agenda y su dueño (sólo superadministrador).
CREATE OR REPLACE FUNCTION public.agpriv_crear(p_nombre text, p_dueno_email text, p_dueno_nombre text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_id uuid; v_email text := lower(btrim(p_dueno_email));
BEGIN
  IF NOT coalesce(public.agpriv_soy_superadmin(), false) THEN RAISE EXCEPTION 'Sólo un superadministrador crea calendarios.' USING ERRCODE = '42501'; END IF;
  IF NOT coalesce(public._agpriv_activa(v_email), false) THEN RAISE EXCEPTION 'Esa cuenta no está activa en la plataforma.'; END IF;
  INSERT INTO public.agpriv_agendas (nombre, creado_por) VALUES (btrim(p_nombre), public._agpriv_nombre()) RETURNING id INTO v_id;
  INSERT INTO public.agpriv_miembros (agenda_id, email, nombre, rol, agregado_por)
  VALUES (v_id, v_email, nullif(btrim(p_dueno_nombre), ''), 'dueno', public._agpriv_nombre());
  INSERT INTO public.agpriv_bitacora (agenda_id, quien, accion, detalle)
  VALUES (v_id, public._agpriv_nombre(), 'creo', 'Calendario creado; dueño: ' || coalesce(nullif(btrim(p_dueno_nombre), ''), v_email));
  RETURN v_id;
END;
$$;

-- Dar acceso o cambiar el papel de alguien (sólo el dueño de esa agenda).
CREATE OR REPLACE FUNCTION public.agpriv_dar_acceso(p_agenda uuid, p_email text, p_nombre text, p_rol text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_email text := lower(btrim(p_email)); v_antes text;
BEGIN
  -- El dueño; o el superadministrador, sólo para nombrar dueño si ya no hay uno activo.
  -- coalesce: sin papel en la agenda la comparación da NULL, y un IF con NULL no detiene nada.
  IF NOT coalesce(public._agpriv_rol(p_agenda) = 'dueno', false)
     AND NOT coalesce(public.agpriv_soy_superadmin() AND p_rol = 'dueno' AND public._agpriv_sin_dueno(p_agenda), false) THEN
    RAISE EXCEPTION 'Sólo el dueño del calendario da acceso.' USING ERRCODE = '42501';
  END IF;
  IF p_rol NOT IN ('dueno', 'captura', 'consulta') THEN RAISE EXCEPTION 'Papel no válido.'; END IF;
  IF NOT coalesce(public._agpriv_activa(v_email), false) THEN RAISE EXCEPTION 'Esa cuenta no está activa en la plataforma.'; END IF;
  SELECT rol INTO v_antes FROM public.agpriv_miembros WHERE agenda_id = p_agenda AND email = v_email;
  IF v_antes = 'dueno' AND p_rol <> 'dueno'
     AND (SELECT count(*) FROM public.agpriv_miembros WHERE agenda_id = p_agenda AND rol = 'dueno') = 1 THEN
    RAISE EXCEPTION 'El calendario se quedaría sin dueño: primero nombra a otro.';
  END IF;
  INSERT INTO public.agpriv_miembros (agenda_id, email, nombre, rol, agregado_por)
  VALUES (p_agenda, v_email, nullif(btrim(p_nombre), ''), p_rol, public._agpriv_nombre())
  ON CONFLICT (agenda_id, email) DO UPDATE SET rol = EXCLUDED.rol, nombre = coalesce(EXCLUDED.nombre, public.agpriv_miembros.nombre);
  INSERT INTO public.agpriv_bitacora (agenda_id, quien, accion, detalle)
  VALUES (p_agenda, public._agpriv_nombre(), CASE WHEN v_antes IS NULL THEN 'dio_acceso' ELSE 'cambio_papel' END,
          coalesce(nullif(btrim(p_nombre), ''), v_email) || ' → ' || CASE p_rol WHEN 'dueno' THEN 'dueño' WHEN 'captura' THEN 'captura' ELSE 'sólo consulta' END);
END;
$$;

-- Quitar el acceso (el dueño o el superadministrador; uno mismo también puede salirse).
CREATE OR REPLACE FUNCTION public.agpriv_quitar_acceso(p_agenda uuid, p_email text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_email text := lower(btrim(p_email)); v_rol text; v_nombre text;
BEGIN
  IF NOT coalesce(public._agpriv_rol(p_agenda) = 'dueno' OR public.agpriv_soy_superadmin() OR v_email = public._agpriv_yo(), false) THEN
    RAISE EXCEPTION 'Sólo el dueño del calendario quita accesos.' USING ERRCODE = '42501';
  END IF;
  SELECT rol, nombre INTO v_rol, v_nombre FROM public.agpriv_miembros WHERE agenda_id = p_agenda AND email = v_email;
  IF v_rol IS NULL THEN RETURN; END IF;
  IF v_rol = 'dueno' AND (SELECT count(*) FROM public.agpriv_miembros WHERE agenda_id = p_agenda AND rol = 'dueno') = 1 THEN
    RAISE EXCEPTION 'El calendario se quedaría sin dueño: primero nombra a otro.';
  END IF;
  DELETE FROM public.agpriv_miembros WHERE agenda_id = p_agenda AND email = v_email;
  INSERT INTO public.agpriv_bitacora (agenda_id, quien, accion, detalle)
  VALUES (p_agenda, public._agpriv_nombre(), 'quito_acceso', coalesce(v_nombre, v_email));
END;
$$;

-- Buscar a quién darle acceso: cuentas activas de la plataforma (sólo para quien
-- puede dar acceso: dueños de alguna agenda o superadministrador).
CREATE OR REPLACE FUNCTION public.agpriv_buscar_cuentas(p_texto text)
RETURNS TABLE (email text, nombre text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth
AS $$
  SELECT lower(u.email)::text,
         coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email, '@', 1))::text
    FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
   WHERE (public.agpriv_soy_superadmin()
          OR EXISTS (SELECT 1 FROM public.agpriv_miembros m WHERE m.email = public._agpriv_yo() AND m.rol = 'dueno'))
     AND length(btrim(coalesce(p_texto, ''))) >= 2
     AND (u.email ILIKE '%' || btrim(p_texto) || '%' OR p.full_name ILIKE '%' || btrim(p_texto) || '%'
          OR (u.raw_user_meta_data ->> 'full_name') ILIKE '%' || btrim(p_texto) || '%')
     AND public._agpriv_activa(u.email)
   ORDER BY 2
   LIMIT 15;
$$;

-- Cambiar el nombre de una agenda (dueño o superadministrador).
CREATE OR REPLACE FUNCTION public.agpriv_renombrar(p_agenda uuid, p_nombre text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- coalesce: sin papel en la agenda la comparación da NULL, y un IF con NULL no detiene nada.
  IF NOT coalesce(public._agpriv_rol(p_agenda) = 'dueno' OR public.agpriv_soy_superadmin(), false) THEN
    RAISE EXCEPTION 'Sólo el dueño cambia el nombre.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.agpriv_agendas SET nombre = btrim(p_nombre) WHERE id = p_agenda;
END;
$$;

-- Eliminar una agenda completa: su dueño; o el superadministrador si está vacía
-- (p. ej. la creó con el dueño equivocado).
CREATE OR REPLACE FUNCTION public.agpriv_eliminar(p_agenda uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT coalesce(public._agpriv_rol(p_agenda) = 'dueno', false) THEN
    IF NOT coalesce(public.agpriv_soy_superadmin(), false) THEN
      RAISE EXCEPTION 'Sólo el dueño elimina el calendario.' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.agpriv_tareas t WHERE t.agenda_id = p_agenda) THEN
      RAISE EXCEPTION 'Este calendario ya está en uso: sólo su dueño puede eliminarlo.' USING ERRCODE = '42501';
    END IF;
  END IF;
  DELETE FROM public.agpriv_agendas WHERE id = p_agenda;
END;
$$;

-- Nadie las llama sin sesión; sólo las públicas para quien inició sesión.
REVOKE ALL ON FUNCTION public._agpriv_yo(), public._agpriv_activa(text), public._agpriv_rol(uuid), public._agpriv_nombre(),
                     public._agpriv_sello(), public._agpriv_borrada(), public._agpriv_sin_dueno(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._agpriv_yo(), public._agpriv_rol(uuid) TO authenticated;   -- las usan las reglas (RLS)
REVOKE ALL ON FUNCTION public.agpriv_soy_superadmin(), public.agpriv_mis_agendas(), public.agpriv_crear(text, text, text),
                     public.agpriv_dar_acceso(uuid, text, text, text), public.agpriv_quitar_acceso(uuid, text),
                     public.agpriv_buscar_cuentas(text), public.agpriv_renombrar(uuid, text), public.agpriv_eliminar(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.agpriv_soy_superadmin(), public.agpriv_mis_agendas(), public.agpriv_crear(text, text, text),
                     public.agpriv_dar_acceso(uuid, text, text, text), public.agpriv_quitar_acceso(uuid, text),
                     public.agpriv_buscar_cuentas(text), public.agpriv_renombrar(uuid, text), public.agpriv_eliminar(uuid) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Para crear la primera (como superadministrador, desde la página: Dirección →
-- Calendario → «Nuevo calendario»). Para revisar quién tiene acceso a qué:
-- SELECT a.nombre, m.email, m.rol FROM public.agpriv_miembros m JOIN public.agpriv_agendas a ON a.id = m.agenda_id ORDER BY 1, 3;
