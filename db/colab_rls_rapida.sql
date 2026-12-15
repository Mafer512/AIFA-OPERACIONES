-- ════════════════════════════════════════════════════════════════════════════
--  Colaboradores más rápido: las reglas de acceso se evalúan UNA vez por consulta
-- ════════════════════════════════════════════════════════════════════════════
--
--  Por qué tarda: la lectura de agenda_2026 está protegida con
--      USING (public.colab_puede_ver())
--  y así escrita, PostgreSQL vuelve a llamar la función en CADA FILA. La función
--  consulta usuarios_aplicaciones, user_roles y además is_colab_editor() (que
--  hace otras dos búsquedas): con mil colaboradores son miles de consultas
--  internas para responder una sola lectura del directorio.
--
--  El arreglo es el que recomienda Supabase: envolver la llamada en un SELECT,
--      USING ((SELECT public.colab_puede_ver()))
--  y PostgreSQL la calcula una sola vez y reutiliza el resultado. La regla es
--  exactamente la misma (quién entra y quién no, no cambia): sólo deja de
--  repetirse fila por fila, porque no depende de la fila.
--
--  Qué hace este script: busca en las políticas del esquema public las que
--  llaman colab_puede_ver(), is_colab_editor() o colab_es_admin() sin envolver,
--  y las reescribe con ALTER POLICY (mismo nombre, mismo comando, mismos roles).
--  Las que ya están envueltas no se tocan, así que se puede correr más de una vez.
--
--  OJO: si más adelante se vuelve a correr un script viejo que recrea políticas
--  (colaboradores_seguridad.sql, fix_rls_colaboradores_edicion.sql, ...),
--  vuelve a correr éste después.
--
--  Cómo correrlo: Supabase → SQL Editor → pegar todo → Run.
-- ════════════════════════════════════════════════════════════════════════════

BEGIN;

DO $$
DECLARE
  p        record;
  patron   constant text := '(?<!SELECT )(?<!SELECT public\.)\m(public\.)?(colab_puede_ver|is_colab_editor|colab_es_admin)\(\)';
  reemplazo constant text := '(SELECT public.\2())';
  n_using  text;
  n_check  text;
  sentencia text;
  cambiadas int := 0;
BEGIN
  FOR p IN
    SELECT schemaname, tablename, policyname, cmd, qual, with_check
      FROM pg_policies
     WHERE schemaname = 'public'
       AND (coalesce(qual, '') ~ patron OR coalesce(with_check, '') ~ patron)
  LOOP
    n_using := CASE WHEN p.qual       IS NOT NULL THEN regexp_replace(p.qual,       patron, reemplazo, 'g') END;
    n_check := CASE WHEN p.with_check IS NOT NULL THEN regexp_replace(p.with_check, patron, reemplazo, 'g') END;

    sentencia := format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
    IF n_using IS NOT NULL THEN sentencia := sentencia || ' USING (' || n_using || ')'; END IF;
    IF n_check IS NOT NULL THEN sentencia := sentencia || ' WITH CHECK (' || n_check || ')'; END IF;

    EXECUTE sentencia;
    cambiadas := cambiadas + 1;
    RAISE NOTICE 'Acelerada: %.% (%)', p.tablename, p.policyname, p.cmd;
  END LOOP;

  RAISE NOTICE 'Políticas aceleradas: %', cambiadas;
END $$;

COMMIT;

-- Comprobación: todas deben aparecer con "( SELECT ...". Si alguna sale sin
-- SELECT, avísame cuál es.
SELECT tablename AS tabla, policyname AS politica, cmd AS accion,
       coalesce(qual, '') || CASE WHEN with_check IS NOT NULL THEN '  |  CHECK: ' || with_check ELSE '' END AS regla
  FROM pg_policies
 WHERE schemaname = 'public'
   AND (coalesce(qual, '') ~ '(colab_puede_ver|is_colab_editor|colab_es_admin)\(\)'
     OR coalesce(with_check, '') ~ '(colab_puede_ver|is_colab_editor|colab_es_admin)\(\)')
 ORDER BY tablename, policyname;
