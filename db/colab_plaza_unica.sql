-- ==========================================================================
-- Colaboradores · una plaza, una persona activa
--
-- Mientras alguien activo ocupa una plaza, la base no deja dársela a otra persona
-- (al dar de alta, al cambiar la plaza o al reactivar a alguien). Sí puede:
--   · la misma persona renovada (1551 → 1551-2: el mismo número base),
--   · una fila de VACANTE (al cubrirla, la pantalla la pasa a Baja),
--   · quien está de Baja, y las plazas sin dato («-», «N/A», «BAJA», …).
-- Lo que ya estaba repetido no se toca: el Resumen del Directorio lo enseña en
-- «Plazas por revisar» para corregirlo. Editar otros datos de esas personas
-- sigue funcionando; sólo se revisa cuando cambia la plaza o el estatus.
--
-- La pantalla (index.html, colabRevisarPlaza) avisa antes; esto es el candado.
-- Se puede correr más de una vez.
-- ==========================================================================

CREATE OR REPLACE FUNCTION public._colab_plaza_clave(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT upper(regexp_replace(coalesce(p, ''), '\s+', '', 'g'));
$$;

CREATE OR REPLACE FUNCTION public._colab_es_vacante(p_nombre text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p_nombre, '') ~* '^\s*(vacante|plaza vacante|plaza disponible|sin asignar|por contratar|pendiente de cubrir)(\s|$)';
$$;

CREATE OR REPLACE FUNCTION public._colab_num_base(p_num text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT upper(regexp_replace(regexp_replace(trim(coalesce(p_num, '')), '\s+', '', 'g'), '[-/][0-9]{1,2}$', ''));
$$;

CREATE OR REPLACE FUNCTION public._colab_plaza_unica()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_clave text := public._colab_plaza_clave(NEW."Plaza");
  v_quien record;
BEGIN
  -- Sin plaza, de baja o una fila de vacante: nada que revisar.
  IF v_clave ~ '^(|-+|N/?A|0|BAJA|SINPLAZA|S/P|PENDIENTE)$'
     OR coalesce(NEW."Estatus", 'Activo') ILIKE 'baja%'
     OR public._colab_es_vacante(NEW."Nombre") THEN
    RETURN NEW;
  END IF;
  -- Ni la plaza ni el estatus cambiaron (p. ej. se editó otro dato): como estaba.
  IF TG_OP = 'UPDATE'
     AND public._colab_plaza_clave(OLD."Plaza") = v_clave
     AND coalesce(OLD."Estatus", 'Activo') NOT ILIKE 'baja%' THEN
    RETURN NEW;
  END IF;

  SELECT a."Nombre" AS nombre, a."No. Empleado" AS num INTO v_quien
    FROM public.agenda_2026 a
   WHERE public._colab_plaza_clave(a."Plaza") = v_clave
     AND coalesce(a."Estatus", 'Activo') NOT ILIKE 'baja%'
     AND NOT public._colab_es_vacante(a."Nombre")
     AND public._colab_num_base(a."No. Empleado") IS DISTINCT FROM public._colab_num_base(NEW."No. Empleado")
     AND (TG_OP = 'INSERT' OR a."No. Empleado" IS DISTINCT FROM OLD."No. Empleado")
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'PLAZA_OCUPADA: la plaza % la tiene % (No. %), que sigue activo. Primero dale de baja o cámbiale la plaza.',
      trim(NEW."Plaza"), coalesce(nullif(trim(v_quien.nombre), ''), 'otra persona'), coalesce(nullif(trim(v_quien.num), ''), 's/n')
      USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_colab_plaza_unica ON public.agenda_2026;
CREATE TRIGGER trg_colab_plaza_unica
  BEFORE INSERT OR UPDATE OF "Plaza", "Estatus", "Nombre", "No. Empleado" ON public.agenda_2026
  FOR EACH ROW EXECUTE FUNCTION public._colab_plaza_unica();

-- Para revisar lo que ya estaba repetido:
--   SELECT trim("Plaza") plaza, count(*) FROM public.agenda_2026
--    WHERE coalesce("Estatus",'Activo') NOT ILIKE 'baja%' AND NOT public._colab_es_vacante("Nombre")
--      AND public._colab_plaza_clave("Plaza") !~ '^(|-+|N/?A|0|BAJA|SINPLAZA|S/P|PENDIENTE)$'
--    GROUP BY 1 HAVING count(DISTINCT public._colab_num_base("No. Empleado")) > 1;
