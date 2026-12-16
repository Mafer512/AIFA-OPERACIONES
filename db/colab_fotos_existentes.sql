-- ============================================================================
-- COLABORADORES · Qué fotos existen (para no pedir las que no están)
--
-- La plataforma pide la foto de cada persona por su número (employee-photos/
-- 1806.jpg). Cuando la persona no tiene foto, el almacén responde 400 «Object
-- not found» y Supabase lo anota como error: decenas al día, uno por cada
-- persona sin foto que aparece en pantalla.
--
-- Con esta función la página trae una sola vez la lista de fotos que SÍ existen
-- (js/employee-photo-upload.js la guarda 30 min) y ya no pide las demás.
--
--   · Sólo devuelve nombres de archivo (1806.jpg), nada más del almacén.
--   · Sólo a quien puede ver Colaboradores (colab_puede_ver); a los demás,
--     lista vacía. Sin sesión no se puede llamar.
--
-- Idempotente. Supabase → SQL Editor → pegar → Run.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.colab_fotos_existentes()
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, storage
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.colab_puede_ver(), false) THEN
    RETURN '{}'::text[];
  END IF;
  RETURN coalesce((
    SELECT array_agg(o.name ORDER BY o.name)
      FROM storage.objects o
     WHERE o.bucket_id = 'employee-photos'
       AND o.name !~ '/'
  ), '{}'::text[]);
END;
$$;

COMMENT ON FUNCTION public.colab_fotos_existentes() IS
  'Nombres de las fotos de colaboradores que existen (employee-photos), para no pedir las que faltan. Sólo con acceso a Colaboradores.';

REVOKE ALL ON FUNCTION public.colab_fotos_existentes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.colab_fotos_existentes() TO authenticated;
