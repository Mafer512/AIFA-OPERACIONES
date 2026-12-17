-- ============================================================================
-- COLABORADORES · Radar de vencimientos: correcciones por QR y avisos
--
-- El radar (js/colab-vigencias.js) se dibuja en la página con lo que ya hay en
-- agenda_2026 y colab_cursos; no necesita esto. Este archivo agrega:
--
--   1. El QR de cada persona. Abre mis-vigencias.html, donde confirma o corrige
--      hasta cuándo valen su TIA, su INE y su licencia.
--        · Del enlace sólo se guarda su huella (sha256): ni leyendo la tabla se
--          puede usar. Vence solo (30 días por omisión).
--        · Además pide el número de empleado; a los 8 intentos fallidos el enlace
--          se bloquea. Un QR que alguien fotografíe no enseña nada por sí solo.
--        · La persona sólo ve su nombre y esas tres vigencias. Nada más sale.
--        · Puede mandar también la foto de cada documento. Entra sólo con su enlace y su
--          número, se guarda aparte y nunca se devuelve a esa página (sólo si ya hay o no).
--   2. La aprobación. Lo que manda NO cambia su ficha: queda «por aprobar» y un
--      editor de Colaboradores decide. Al aprobar se escribe la ficha y su historial;
--      la foto aprobada pasa al almacén privado de documentos y la copia pendiente se
--      borra, igual que cuando no se aprueba.
--   3. Los avisos, sólo para quien los active: los lunes a las 8:00, cuántas vencen
--      (cuentas, sin nombres: el aviso se ve con el teléfono bloqueado), y el día en
--      que llegue una corrección por aprobar.
--
-- ANTES de correrlo, publicar la función agenda-alertas con «colab_vence».
-- Es idempotente. Supabase → SQL Editor → pegar → Run.
-- Para apagar los avisos: SELECT cron.unschedule('colab-vigencias-semanal');
-- ============================================================================

BEGIN;

-- 1. Tablas --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.colab_vigencias_enlaces (
  huella       text PRIMARY KEY,
  num_empleado text NOT NULL,
  creado_por   uuid,
  creado_en    timestamptz NOT NULL DEFAULT now(),
  expira_en    timestamptz NOT NULL,
  intentos     int NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS colab_vigencias_enlaces_num ON public.colab_vigencias_enlaces (num_empleado);
ALTER TABLE public.colab_vigencias_enlaces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.colab_vigencias_enlaces FROM PUBLIC, anon, authenticated;   -- sólo por las funciones

CREATE TABLE IF NOT EXISTS public.colab_vigencias_solicitudes (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  num_empleado    text NOT NULL,
  campos          jsonb NOT NULL,            -- { tia: 'AAAA-MM-DD', ine: 'AAAA', licencia: 'AAAA-MM-DD' | 'permanente' | 'no_tengo' }
  estado          text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'revisada', 'regresada')),
  aplicados       text[] NOT NULL DEFAULT '{}',
  nota            text,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  revisado_por    uuid,
  revisado_nombre text,
  revisado_en     timestamptz
);
-- Una pendiente por persona: si vuelve a mandar antes de que la revisen, se actualiza.
CREATE UNIQUE INDEX IF NOT EXISTS colab_vigencias_una_pendiente ON public.colab_vigencias_solicitudes (num_empleado) WHERE estado = 'pendiente';
ALTER TABLE public.colab_vigencias_solicitudes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.colab_vigencias_solicitudes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.colab_vigencias_solicitudes TO authenticated;
DROP POLICY IF EXISTS "vigencias: leen los editores" ON public.colab_vigencias_solicitudes;
CREATE POLICY "vigencias: leen los editores" ON public.colab_vigencias_solicitudes
  FOR SELECT TO authenticated USING ((SELECT public.is_colab_editor()));

-- Las fotos por aprobar. Aparte para que listar las correcciones no las cargue; se borran
-- en cuanto alguien las revisa. Quedan fuera de la auditoría y del tiempo real.
CREATE TABLE IF NOT EXISTS public.colab_vigencias_fotos (
  solicitud_id bigint NOT NULL REFERENCES public.colab_vigencias_solicitudes(id) ON DELETE CASCADE,
  tipo         text NOT NULL CHECK (tipo IN ('foto_tia', 'foto_ine', 'foto_ine_rev', 'foto_licencia')),
  imagen       text NOT NULL,            -- data:image/jpeg;base64,…
  creado_en    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (solicitud_id, tipo)
);
ALTER TABLE public.colab_vigencias_fotos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.colab_vigencias_fotos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.colab_vigencias_fotos TO authenticated;
DROP POLICY IF EXISTS "vigencias: los editores ven las fotos" ON public.colab_vigencias_fotos;
CREATE POLICY "vigencias: los editores ven las fotos" ON public.colab_vigencias_fotos
  FOR SELECT TO authenticated USING ((SELECT public.is_colab_editor()));

CREATE TABLE IF NOT EXISTS public.colab_vigencias_avisos (
  user_id        uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  activo         boolean NOT NULL DEFAULT true,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.colab_vigencias_avisos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.colab_vigencias_avisos FROM PUBLIC, anon, authenticated;

-- 2. Los tipos de aviso nuevos (se conservan los que ya hay) ---------------------
DO $$
DECLARE v_def text; v_tipo text;
BEGIN
  FOREACH v_tipo IN ARRAY ARRAY['colab_vence', 'colab_correccion'] LOOP
    SELECT pg_get_constraintdef(c.oid) INTO v_def FROM pg_constraint c
     WHERE c.conrelid = 'public.agenda_alertas_envios'::regclass AND c.conname = 'agenda_alertas_envios_tipo_chk';
    IF v_def IS NULL OR v_def LIKE '%''' || v_tipo || '''::text%' THEN CONTINUE; END IF;
    IF position('ARRAY[' IN v_def) = 0 THEN RAISE EXCEPTION 'La regla de tipos no tiene la forma esperada: %', v_def; END IF;
    ALTER TABLE public.agenda_alertas_envios DROP CONSTRAINT agenda_alertas_envios_tipo_chk;
    EXECUTE 'ALTER TABLE public.agenda_alertas_envios ADD CONSTRAINT agenda_alertas_envios_tipo_chk '
         || replace(v_def, 'ARRAY[', 'ARRAY[' || quote_literal(v_tipo) || '::text, ');
  END LOOP;
END $$;

-- 3. El QR ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.colab_vigencias_enlaces_crear(p_nums text[], p_dias int DEFAULT 30)
RETURNS TABLE(num text, llave text, expira timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_exp timestamptz := now() + make_interval(days => least(greatest(coalesce(p_dias, 30), 1), 90));
  r     record;
BEGIN
  IF NOT public.is_colab_editor() THEN
    RAISE EXCEPTION 'Sólo un editor de Colaboradores puede generar los QR' USING ERRCODE = '42501';
  END IF;
  IF coalesce(array_length(p_nums, 1), 0) > 600 THEN RAISE EXCEPTION 'Son demasiadas personas para una sola vez'; END IF;
  DELETE FROM public.colab_vigencias_enlaces WHERE expira_en < now() - interval '1 day';
  FOR r IN SELECT DISTINCT btrim(a."No. Empleado") AS n FROM public.agenda_2026 a
            WHERE btrim(a."No. Empleado") = ANY (SELECT btrim(x) FROM unnest(p_nums) x)
              AND btrim(coalesce(a."No. Empleado", '')) <> '' AND lower(btrim(coalesce(a."Estatus", ''))) = 'activo'
  LOOP
    num := r.n;
    llave := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    expira := v_exp;
    INSERT INTO public.colab_vigencias_enlaces (huella, num_empleado, creado_por, expira_en)
    VALUES (encode(sha256(convert_to(llave, 'UTF8')), 'hex'), num, auth.uid(), v_exp);
    RETURN NEXT;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.colab_vigencias_enlaces_crear(text[], int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.colab_vigencias_enlaces_crear(text[], int) TO authenticated;

-- ¿El enlace sirve y el número es el suyo? No lanza errores: así el intento fallido sí se cuenta.
CREATE OR REPLACE FUNCTION public._colab_vigencias_validar(p_llave text, p_num text, OUT num text, OUT error text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v public.colab_vigencias_enlaces%ROWTYPE;
  limpio text := upper(regexp_replace(coalesce(p_num, ''), '\s', '', 'g'));
BEGIN
  IF coalesce(p_llave, '') !~ '^[0-9a-f]{64}$' THEN error := 'enlace'; RETURN; END IF;
  SELECT * INTO v FROM public.colab_vigencias_enlaces
   WHERE huella = encode(sha256(convert_to(p_llave, 'UTF8')), 'hex') FOR UPDATE;
  IF NOT FOUND OR v.expira_en < now() THEN error := 'enlace'; RETURN; END IF;
  IF v.intentos >= 8 THEN error := 'bloqueado'; RETURN; END IF;
  IF limpio = '' OR limpio <> upper(regexp_replace(v.num_empleado, '\s', '', 'g')) THEN
    UPDATE public.colab_vigencias_enlaces SET intentos = intentos + 1 WHERE huella = v.huella;
    error := 'numero'; RETURN;
  END IF;
  IF v.intentos > 0 THEN UPDATE public.colab_vigencias_enlaces SET intentos = 0 WHERE huella = v.huella; END IF;
  num := v.num_empleado;
END;
$$;
REVOKE ALL ON FUNCTION public._colab_vigencias_validar(text, text) FROM PUBLIC, anon, authenticated;

-- Lo capturado a veces es una marca («0», «P»); como foto sólo cuenta una imagen o su dirección.
CREATE OR REPLACE FUNCTION public._colab_vigencias_es_foto(p text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(btrim(p) ~* '^(data:image/|https?://|storage://)', false) $$;

-- Lo que ve la persona: su nombre, sus tres vigencias, de qué ya hay foto y en qué va lo que mandó.
CREATE OR REPLACE FUNCTION public.colab_vigencias_abrir(p_llave text, p_num text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v record; a record; s record;
BEGIN
  SELECT * INTO v FROM public._colab_vigencias_validar(p_llave, p_num);
  IF v.error IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', v.error); END IF;
  SELECT x."Nombre" AS nombre, x."Vigencia de la TIA" AS tia, x."Vigencia de INE" AS ine,
         x."Licencia de Manejo" AS tiene,
         coalesce(nullif(btrim(x."Licencia Vigencia"), ''), x.U&"Licencia\000AVigencia") AS licencia,
         jsonb_build_object('foto_tia', public._colab_vigencias_es_foto(x.foto_cred), 'foto_ine', public._colab_vigencias_es_foto(x."Fotografia de INE"),
                            'foto_ine_rev', public._colab_vigencias_es_foto(x.foto_ine_rev), 'foto_licencia', public._colab_vigencias_es_foto(x."Fotografia de licencia")) AS fotos
    INTO a FROM public.agenda_2026 x
   WHERE btrim(x."No. Empleado") = v.num AND lower(btrim(coalesce(x."Estatus", ''))) = 'activo' LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'enlace'); END IF;
  SELECT q.estado, q.campos, q.nota, q.creado_en,
         (SELECT coalesce(jsonb_agg(f.tipo ORDER BY f.tipo), '[]'::jsonb) FROM public.colab_vigencias_fotos f WHERE f.solicitud_id = q.id) AS fotos INTO s
    FROM public.colab_vigencias_solicitudes q WHERE q.num_empleado = v.num ORDER BY q.id DESC LIMIT 1;
  RETURN jsonb_build_object('ok', true, 'nombre', a.nombre, 'tia', a.tia, 'ine', a.ine, 'licencia', a.licencia, 'tiene_licencia', a.tiene, 'fotos', a.fotos,
    'ultima', CASE WHEN s.estado IS NULL THEN NULL ELSE jsonb_build_object('estado', s.estado, 'campos', s.campos, 'nota', s.nota, 'fecha', s.creado_en, 'fotos', s.fotos) END);
END;
$$;
REVOKE ALL ON FUNCTION public.colab_vigencias_abrir(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.colab_vigencias_abrir(text, text) TO anon, authenticated;

-- 'AAAA-MM-DD' de verdad (no 2027-02-31) y dentro de lo creíble.
CREATE OR REPLACE FUNCTION public._colab_vigencias_iso(p text)
RETURNS date LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE d date;
BEGIN
  IF p !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN NULL; END IF;
  d := make_date(left(p, 4)::int, substr(p, 6, 2)::int, right(p, 2)::int);
  RETURN CASE WHEN d BETWEEN DATE '2015-01-01' AND DATE '2060-12-31' THEN d END;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END;
$$;

-- p_fotos: { foto_tia | foto_ine | foto_ine_rev | foto_licencia: 'data:image/jpeg;base64,…' }, de hasta 3 MB.
DROP FUNCTION IF EXISTS public.colab_vigencias_enviar(text, text, jsonb);
CREATE OR REPLACE FUNCTION public.colab_vigencias_enviar(p_llave text, p_num text, p_campos jsonb, p_fotos jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v record;
  c jsonb := '{}'::jsonb;
  f jsonb := coalesce(nullif(p_fotos, 'null'::jsonb), '{}'::jsonb);
  x text;
  r record;
  v_id bigint;
BEGIN
  SELECT * INTO v FROM public._colab_vigencias_validar(p_llave, p_num);
  IF v.error IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', v.error); END IF;
  IF jsonb_typeof(p_campos) IS DISTINCT FROM 'object' OR jsonb_typeof(f) <> 'object' THEN RETURN jsonb_build_object('ok', false, 'error', 'datos'); END IF;

  x := p_campos ->> 'tia';
  IF x IS NOT NULL THEN
    IF public._colab_vigencias_iso(x) IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'datos', 'campo', 'tia'); END IF;
    c := c || jsonb_build_object('tia', x);
  END IF;
  x := p_campos ->> 'ine';
  IF x IS NOT NULL THEN
    IF x !~ '^20[1-5]\d$' THEN RETURN jsonb_build_object('ok', false, 'error', 'datos', 'campo', 'ine'); END IF;
    c := c || jsonb_build_object('ine', x);
  END IF;
  x := p_campos ->> 'licencia';
  IF x IS NOT NULL THEN
    IF x NOT IN ('permanente', 'no_tengo') AND public._colab_vigencias_iso(x) IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'datos', 'campo', 'licencia');
    END IF;
    c := c || jsonb_build_object('licencia', x);
  END IF;
  IF c ->> 'licencia' = 'no_tengo' THEN f := f - 'foto_licencia'; END IF;
  -- La página siempre manda JPEG. Se revisa que de verdad lo sea y que no pese de más.
  FOR r IN SELECT key, value FROM jsonb_each_text(f) LOOP
    IF r.key NOT IN ('foto_tia', 'foto_ine', 'foto_ine_rev', 'foto_licencia') THEN f := f - r.key; CONTINUE; END IF;
    IF length(r.value) > 4200000 THEN RETURN jsonb_build_object('ok', false, 'error', 'foto', 'campo', r.key); END IF;
    BEGIN
      IF r.value IS NULL OR NOT starts_with(r.value, 'data:image/jpeg;base64,')
         OR substring(decode(substr(r.value, 24), 'base64') FROM 1 FOR 3) <> '\xffd8ff'::bytea THEN
        RETURN jsonb_build_object('ok', false, 'error', 'foto', 'campo', r.key);
      END IF;
    EXCEPTION WHEN OTHERS THEN RETURN jsonb_build_object('ok', false, 'error', 'foto', 'campo', r.key);
    END;
  END LOOP;
  IF c = '{}'::jsonb AND f = '{}'::jsonb THEN RETURN jsonb_build_object('ok', false, 'error', 'vacio'); END IF;

  -- Si ya tenía una por aprobar, lo nuevo se le suma: lo repetido queda como lo último que mandó.
  INSERT INTO public.colab_vigencias_solicitudes AS q (num_empleado, campos) VALUES (v.num, c)
  ON CONFLICT (num_empleado) WHERE estado = 'pendiente' DO UPDATE SET campos = q.campos || excluded.campos, creado_en = now()
  RETURNING q.id INTO v_id;
  INSERT INTO public.colab_vigencias_fotos (solicitud_id, tipo, imagen) SELECT v_id, key, value FROM jsonb_each_text(f)
  ON CONFLICT (solicitud_id, tipo) DO UPDATE SET imagen = excluded.imagen, creado_en = now();
  IF c ->> 'licencia' = 'no_tengo' THEN DELETE FROM public.colab_vigencias_fotos WHERE solicitud_id = v_id AND tipo = 'foto_licencia'; END IF;

  -- A quien activó los avisos, una vez al día. Si algo falla aquí, la corrección ya quedó.
  BEGIN
    INSERT INTO public.agenda_alertas_envios (user_id, tipo, clave, estado, datos)
    SELECT d.user_id, 'colab_correccion', 'colabcorr:' || (now() AT TIME ZONE 'America/Mexico_City')::date, 'pendiente',
           jsonb_build_object('aviso_titulo', '🪪 Correcciones por aprobar',
                              'aviso_cuerpo', 'Alguien corrigió sus vigencias con su QR. Ábrelo para revisarlo.')
      FROM public._colab_vigencias_destinatarios() d
    ON CONFLICT (user_id, clave) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.colab_vigencias_enviar(text, text, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.colab_vigencias_enviar(text, text, jsonb, jsonb) TO anon, authenticated;

-- 4. Aprobar o regresar --------------------------------------------------------------
-- p_campos: cuáles se aprueban ('tia', 'ine', 'licencia', 'foto_tia'…). Ninguno = se regresa con la nota.
-- p_fotos: dónde quedó cada foto aprobada en el almacén privado de documentos (la sube quien aprueba,
--   con su propio permiso): { foto_tia: 'storage://employee-document-images/<num>/credential-….jpg' }.
-- p_visto: el creado_en que tenía en pantalla. Si la persona mandó algo después, no se aprueba a ciegas.
DROP FUNCTION IF EXISTS public.colab_vigencias_resolver(bigint, text[], text, text);
CREATE OR REPLACE FUNCTION public.colab_vigencias_resolver(p_id bigint, p_campos text[], p_nota text DEFAULT NULL, p_nombre text DEFAULT NULL, p_fotos jsonb DEFAULT NULL, p_visto timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s       public.colab_vigencias_solicitudes%ROWTYPE;
  a       record;
  v_ok    text[];
  v_tia   text; v_ine text; v_lic text; v_tiene text;
  v_quien text;
  x       text;
  v_fotos text[];
  v_sube  jsonb := '{}'::jsonb;
  v_antes jsonb;
BEGIN
  IF NOT public.is_colab_editor() THEN
    RAISE EXCEPTION 'Sólo un editor de Colaboradores puede aprobar correcciones' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.colab_vigencias_solicitudes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Esa corrección ya no existe'; END IF;
  IF s.estado <> 'pendiente' THEN RAISE EXCEPTION 'Otra persona ya la revisó'; END IF;
  IF p_visto IS NOT NULL AND p_visto <> s.creado_en THEN RAISE EXCEPTION 'La persona mandó algo nuevo. Revísalo otra vez'; END IF;

  SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO v_ok
    FROM unnest(coalesce(p_campos, '{}')) k WHERE k IN ('tia', 'ine', 'licencia') AND s.campos ? k;
  SELECT coalesce(array_agg(f.tipo ORDER BY f.tipo), '{}') INTO v_fotos
    FROM public.colab_vigencias_fotos f WHERE f.solicitud_id = p_id AND f.tipo = ANY (coalesce(p_campos, '{}'));
  FOREACH x IN ARRAY v_fotos LOOP
    -- Sólo una foto de esta persona y de ese documento, en el almacén privado.
    IF coalesce(p_fotos ->> x, '') !~ '^storage://employee-document-images/[A-Za-z0-9_-]+/[a-z_]+-[A-Za-z0-9_-]+\.jpg$'
       OR NOT starts_with(p_fotos ->> x, 'storage://employee-document-images/' || left(regexp_replace(s.num_empleado, '[^a-zA-Z0-9_-]', '_', 'g'), 64) || '/'
            || CASE x WHEN 'foto_tia' THEN 'credential' WHEN 'foto_ine' THEN 'ine_front' WHEN 'foto_ine_rev' THEN 'ine_back' ELSE 'license' END || '-') THEN
      RAISE EXCEPTION 'No se recibió bien una de las fotos. Recarga la página e inténtalo otra vez';
    END IF;
    v_sube := v_sube || jsonb_build_object(x, p_fotos ->> x);
  END LOOP;
  SELECT coalesce(nullif(btrim(p_nombre), ''), nullif(u.raw_user_meta_data ->> 'full_name', ''), u.email, 'Usuario') INTO v_quien
    FROM auth.users u WHERE u.id = auth.uid();

  IF array_length(v_ok || v_fotos, 1) > 0 THEN
    SELECT t."Vigencia de la TIA" AS tia, t."Vigencia de INE" AS ine, t."Licencia Vigencia" AS lic, t."Licencia de Manejo" AS tiene,
           t.foto_cred AS f_tia, t."Fotografia de INE" AS f_ine, t.foto_ine_rev AS f_rev, t."Fotografia de licencia" AS f_lic
      INTO a FROM public.agenda_2026 t WHERE btrim(t."No. Empleado") = s.num_empleado LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Esa persona ya no está en el directorio'; END IF;
    v_tia := a.tia; v_ine := a.ine; v_lic := a.lic; v_tiene := a.tiene;
    IF 'tia' = ANY (v_ok) THEN v_tia := to_char((s.campos ->> 'tia')::date, 'DD/MM/YYYY'); END IF;
    IF 'ine' = ANY (v_ok) THEN v_ine := s.campos ->> 'ine'; END IF;
    IF 'licencia' = ANY (v_ok) THEN
      x := s.campos ->> 'licencia';
      v_lic := CASE x WHEN 'permanente' THEN 'Permanente' WHEN 'no_tengo' THEN 'N/A' ELSE to_char(x::date, 'DD/MM/YYYY') END;
      v_tiene := CASE WHEN x = 'no_tengo' THEN 'No' WHEN lower(btrim(coalesce(a.tiene, ''))) IN ('si', 'sí') THEN a.tiene ELSE 'Sí' END;
    END IF;
    UPDATE public.agenda_2026 t
       SET "Vigencia de la TIA" = v_tia, "Vigencia de INE" = v_ine, "Licencia Vigencia" = v_lic, "Licencia de Manejo" = v_tiene,
           foto_cred = coalesce(v_sube ->> 'foto_tia', a.f_tia), "Fotografia de INE" = coalesce(v_sube ->> 'foto_ine', a.f_ine),
           foto_ine_rev = coalesce(v_sube ->> 'foto_ine_rev', a.f_rev), "Fotografia de licencia" = coalesce(v_sube ->> 'foto_licencia', a.f_lic)
     WHERE btrim(t."No. Empleado") = s.num_empleado;
    INSERT INTO public.colab_historial (num_empleado, campo, valor_anterior, valor_nuevo, usuario_id, usuario_nombre, fecha)
    SELECT s.num_empleado, h.campo, h.antes, h.despues, auth.uid(), v_quien || ' (aprobó corrección por QR)', now()
      FROM (VALUES ('vig_credencial', a.tia, v_tia), ('vig_ine', a.ine, v_ine), ('vig_licencia', a.lic, v_lic), ('licencia', a.tiene, v_tiene),
                   ('foto_cred', a.f_tia, coalesce(v_sube ->> 'foto_tia', a.f_tia)), ('foto_ine', a.f_ine, coalesce(v_sube ->> 'foto_ine', a.f_ine)),
                   ('foto_ine_rev', a.f_rev, coalesce(v_sube ->> 'foto_ine_rev', a.f_rev)), ('foto_licencia', a.f_lic, coalesce(v_sube ->> 'foto_licencia', a.f_lic))) h(campo, antes, despues)
     WHERE h.antes IS DISTINCT FROM h.despues;
    -- Lo que se reemplazó, para que quien aprueba limpie el archivo viejo.
    v_antes := jsonb_strip_nulls(jsonb_build_object('foto_tia', CASE WHEN v_sube ? 'foto_tia' THEN a.f_tia END, 'foto_ine', CASE WHEN v_sube ? 'foto_ine' THEN a.f_ine END,
      'foto_ine_rev', CASE WHEN v_sube ? 'foto_ine_rev' THEN a.f_rev END, 'foto_licencia', CASE WHEN v_sube ? 'foto_licencia' THEN a.f_lic END));
  END IF;
  DELETE FROM public.colab_vigencias_fotos WHERE solicitud_id = p_id;
  v_ok := v_ok || v_fotos;

  UPDATE public.colab_vigencias_solicitudes
     SET estado = CASE WHEN array_length(v_ok, 1) > 0 THEN 'revisada' ELSE 'regresada' END,
         aplicados = v_ok, nota = nullif(left(btrim(coalesce(p_nota, '')), 400), ''),
         revisado_por = auth.uid(), revisado_nombre = v_quien, revisado_en = now()
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true, 'num', s.num_empleado, 'aplicados', to_jsonb(v_ok),
                            'tia', v_tia, 'ine', v_ine, 'licencia', v_lic, 'tiene_licencia', v_tiene,
                            'fotos', v_sube, 'anteriores', coalesce(v_antes, '{}'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.colab_vigencias_resolver(bigint, text[], text, text, jsonb, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.colab_vigencias_resolver(bigint, text[], text, text, jsonb, timestamptz) TO authenticated;

-- 5. Avisos -----------------------------------------------------------------------------
-- La misma regla que is_colab_editor(), para una cuenta que no es la de la sesión.
CREATE OR REPLACE FUNCTION public._colab_vigencias_destinatarios()
RETURNS TABLE(user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH roles(r) AS (VALUES ('admin'), ('superadmin'), ('colabeditor'), ('colabed'), ('colaboradoreditor'), ('colaboradored'), ('colaboradoredit'))
  SELECT v.user_id FROM public.colab_vigencias_avisos v
   WHERE v.activo AND (
     EXISTS (SELECT 1 FROM public.user_roles u JOIN roles ON roles.r = regexp_replace(lower(coalesce(u.role, '')), '[^a-z0-9]', '', 'g') WHERE u.user_id = v.user_id)
     OR EXISTS (SELECT 1 FROM public.usuarios_aplicaciones ua JOIN public.aplicaciones ap ON ap.id = ua.aplicacion_id
                  JOIN roles ON roles.r = regexp_replace(lower(coalesce(ua.rol, '')), '[^a-z0-9]', '', 'g')
                 WHERE ua.usuario_id = v.user_id AND ua.estado = 'ACTIVO' AND ap.clave = 'OPERACIONES'));
$$;
REVOKE ALL ON FUNCTION public._colab_vigencias_destinatarios() FROM PUBLIC, anon, authenticated;

-- Fecha como está escrita (igual que leerFecha en js/colab-vigencias.js): con año de cuatro
-- cifras es día/mes/año; con dos, mes/día/año (viene de Excel). Lo que no se entiende, NULL.
CREATE OR REPLACE FUNCTION public._colab_vigencias_fecha(p text)
RETURNS date LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  s text := btrim(coalesce(p, '')); m text[]; a int; me int; d int; x int;
BEGIN
  m := regexp_match(s, '^(\d{4})-(\d{1,2})-(\d{1,2})$');
  IF m IS NOT NULL THEN a := m[1]::int; me := m[2]::int; d := m[3]::int;
  ELSE
    m := regexp_match(s, '^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$');
    IF m IS NULL THEN RETURN NULL; END IF;
    a := m[3]::int;
    IF length(m[3]) = 4 THEN d := m[1]::int; me := m[2]::int; ELSE a := a + 2000; me := m[1]::int; d := m[2]::int; END IF;
    IF me > 12 AND d <= 12 THEN x := me; me := d; d := x; END IF;
  END IF;
  RETURN make_date(a, me, d);
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public._colab_vigencias_vencen()
RETURNS TABLE(num text, rubro text, vence date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH p AS (
    SELECT btrim(a."No. Empleado") AS num, a."Vigencia de la TIA" AS tia, btrim(a."Vigencia de INE") AS ine,
           coalesce(nullif(btrim(a."Licencia Vigencia"), ''), a.U&"Licencia\000AVigencia") AS lic
      FROM public.agenda_2026 a
     WHERE lower(btrim(coalesce(a."Estatus", ''))) = 'activo' AND coalesce(a.pertenece_direccion_operacion, true)
  ), c AS (
    SELECT DISTINCT ON (k.num_empleado, lower(btrim(k.nombre))) btrim(k.num_empleado) AS num, k.fecha_realizacion + k.frecuencia_dias AS vence
      FROM public.colab_cursos k WHERE k.es_recurrente AND k.frecuencia_dias > 0 AND k.fecha_realizacion IS NOT NULL
     ORDER BY k.num_empleado, lower(btrim(k.nombre)), k.fecha_realizacion DESC
  )
  SELECT q.num, q.rubro, q.vence FROM (
    SELECT p.num, 'tia', public._colab_vigencias_fecha(p.tia) FROM p
    UNION ALL SELECT p.num, 'ine', CASE WHEN p.ine ~ '^20\d\d$' THEN make_date(p.ine::int, 12, 31) END FROM p
    UNION ALL SELECT p.num, 'licencia', public._colab_vigencias_fecha(p.lic) FROM p
    UNION ALL SELECT c.num, 'curso', c.vence FROM c JOIN p USING (num)
  ) q(num, rubro, vence) WHERE q.vence BETWEEN DATE '2015-01-01' AND (now() + interval '15 years')::date;
$$;
REVOKE ALL ON FUNCTION public._colab_vigencias_vencen() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._colab_vigencias_aviso(p_hoy date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sem int; v_mes int; v_venc int; v_corr int;
  v_tit text; l text[] := '{}';
BEGIN
  SELECT count(*) FILTER (WHERE vence - p_hoy BETWEEN 0 AND 7), count(*) FILTER (WHERE vence - p_hoy BETWEEN 8 AND 30), count(*) FILTER (WHERE vence < p_hoy)
    INTO v_sem, v_mes, v_venc FROM public._colab_vigencias_vencen();
  SELECT count(*) INTO v_corr FROM public.colab_vigencias_solicitudes WHERE estado = 'pendiente';
  IF v_sem + v_mes + v_venc + v_corr = 0 THEN RETURN NULL; END IF;
  v_tit := CASE WHEN v_sem > 0 THEN '🪪 ' || v_sem || CASE WHEN v_sem = 1 THEN ' documento vence' ELSE ' documentos vencen' END || ' esta semana'
                WHEN v_mes > 0 THEN '🪪 ' || v_mes || CASE WHEN v_mes = 1 THEN ' documento vence' ELSE ' documentos vencen' END || ' en 30 días'
                WHEN v_venc > 0 THEN '🪪 ' || v_venc || CASE WHEN v_venc = 1 THEN ' documento vencido' ELSE ' documentos vencidos' END
                ELSE '🪪 Correcciones por aprobar' END;
  IF v_sem > 0 AND v_mes > 0 THEN l := l || (v_mes || ' más en los próximos 30 días'); END IF;
  IF v_venc > 0 AND v_sem + v_mes > 0 THEN l := l || (v_venc || CASE WHEN v_venc = 1 THEN ' ya vencido' ELSE ' ya vencidos' END); END IF;
  IF v_corr > 0 THEN l := l || (v_corr || CASE WHEN v_corr = 1 THEN ' corrección por aprobar' ELSE ' correcciones por aprobar' END); END IF;
  RETURN jsonb_build_object('aviso_titulo', v_tit,
    'aviso_cuerpo', CASE WHEN array_length(l, 1) > 0 THEN array_to_string(l, ' · ') || '.' ELSE 'TIA, INE, licencias y cursos. Abre el radar para ver de quién.' END,
    'semana', v_sem, 'mes', v_mes, 'vencidas', v_venc, 'correcciones', v_corr, 'hoy', p_hoy);
END;
$$;
REVOKE ALL ON FUNCTION public._colab_vigencias_aviso(date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.colab_vigencias_preparar(p_hoy date DEFAULT NULL)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_hoy date := coalesce(p_hoy, (now() AT TIME ZONE 'America/Mexico_City')::date);
  v_dat jsonb := public._colab_vigencias_aviso(v_hoy);
  v_n   int := 0;
BEGIN
  IF v_dat IS NULL THEN RETURN 0; END IF;
  INSERT INTO public.agenda_alertas_envios (user_id, tipo, clave, estado, datos)
  SELECT d.user_id, 'colab_vence', 'colabvig:' || v_hoy, 'pendiente', v_dat FROM public._colab_vigencias_destinatarios() d
  ON CONFLICT (user_id, clave) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.colab_vigencias_preparar(date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.colab_vigencias_avisos_mios()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('acceso', public.is_colab_editor(),
    'activo', coalesce((SELECT v.activo FROM public.colab_vigencias_avisos v WHERE v.user_id = auth.uid()), false));
$$;
REVOKE ALL ON FUNCTION public.colab_vigencias_avisos_mios() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.colab_vigencias_avisos_mios() TO authenticated;

CREATE OR REPLACE FUNCTION public.colab_vigencias_avisos_elegir(p_activo boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_colab_editor() THEN
    RAISE EXCEPTION 'Sólo un editor de Colaboradores recibe estos avisos' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.colab_vigencias_avisos (user_id, activo, actualizado_en) VALUES (auth.uid(), coalesce(p_activo, true), now())
  ON CONFLICT (user_id) DO UPDATE SET activo = excluded.activo, actualizado_en = now();
  RETURN public.colab_vigencias_avisos_mios();
END;
$$;
REVOKE ALL ON FUNCTION public.colab_vigencias_avisos_elegir(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.colab_vigencias_avisos_elegir(boolean) TO authenticated;

-- 6. El reloj: los lunes a las 8:00 de la Ciudad de México (14:00 UTC) --------------------
DO $$
BEGIN
  IF to_regnamespace('cron') IS NULL THEN RAISE NOTICE 'Sin pg_cron: hay que programarlo aparte.'; RETURN; END IF;
  PERFORM cron.schedule('colab-vigencias-semanal', '0 14 * * 1', 'SELECT public.colab_vigencias_preparar();');
END $$;

COMMIT;

-- Revisión: cuántos documentos vencen, por tipo (sólo cuentas).
SELECT rubro, count(*) FILTER (WHERE vence < current_date) AS vencidos,
       count(*) FILTER (WHERE vence BETWEEN current_date AND current_date + 30) AS en_30_dias
  FROM public._colab_vigencias_vencen() GROUP BY rubro ORDER BY rubro;
