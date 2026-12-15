-- Comprueba (solo lectura) que los PDFs repetidos de Muebles y Bienes son
-- copias idénticas. Se corre en el SQL Editor de Supabase; no modifica nada.
--
-- Cada fila es un documento subido más de una vez. Son iguales si:
--   etags_distintos = 1  y  tamanos_distintos = 1  y  con_archivo = copias
-- (el SHA-256 lo calcula la app antes de subir y lo vuelve a comprobar
-- descargando el archivo después de subirlo).

with copias as (
    select a.id, a.sha256, a.nombre_original, o.id as objeto,
           o.metadata->>'eTag' as etag, (o.metadata->>'size')::bigint as tamano
    from public.muebles_bienes_documentos_archivos a
    left join storage.objects o
           on o.bucket_id = 'muebles-bienes-documentos' and o.name = a.storage_path
), bienes as (
    select a.sha256, count(distinct l.bien_id) as bienes
    from public.muebles_bienes_documentos_archivos a
    join public.muebles_bienes_documentos l on l.documento_id = a.id
    group by a.sha256
)
select
    c.sha256,
    min(c.nombre_original)                     as documento,
    count(*)                                   as copias,
    count(c.objeto)                            as con_archivo,
    count(distinct c.etag)                     as etags_distintos,
    count(distinct c.tamano)                   as tamanos_distintos,
    coalesce(max(b.bienes), 0)                 as bienes,
    pg_size_pretty(max(c.tamano))              as tamano,
    pg_size_pretty(sum(c.tamano) - max(c.tamano)) as espacio_repetido
from copias c
left join bienes b on b.sha256 = c.sha256
group by c.sha256
having count(*) > 1
order by sum(c.tamano) - max(c.tamano) desc nulls last;

-- Archivos del bucket que ningún registro usa (quedaron huérfanos).
select o.name, pg_size_pretty((o.metadata->>'size')::bigint) as tamano, o.created_at
from storage.objects o
where o.bucket_id = 'muebles-bienes-documentos'
  and not exists (select 1 from public.muebles_bienes_documentos_archivos a where a.storage_path = o.name)
order by (o.metadata->>'size')::bigint desc;
