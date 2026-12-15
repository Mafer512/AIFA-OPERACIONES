// Quita las copias repetidas de PDFs en el bucket muebles-bienes-documentos.
//
// Antes de este arreglo, al subir desde la ficha de un bien un PDF que ya
// existía (mismo contenido), la app guardaba otra copia completa. Un mismo
// resguardo quedó subido hasta 76 veces (una por bien).
//
// Qué hace, por cada grupo de registros con el mismo SHA-256:
//   1. Comprueba que las copias sean idénticas: mismo tamaño y mismo eTag en
//      Storage; si el eTag no coincide, descarga cada copia y compara su SHA-256.
//      Un grupo que no pase la comprobación NO se toca.
//   2. Elige como original el registro más antiguo cuyo archivo exista.
//   3. Con --apply: liga al original todos los bienes de las copias, borra los
//      registros de las copias y quita sus archivos de Storage (por la API, no
//      con SQL, para que el espacio se libere de verdad).
//
// Uso (la clave service_role NUNCA va en el repositorio):
//   $env:SUPABASE_SERVICE_KEY = "..."      # PowerShell
//   node scripts/dedupe_muebles_bienes_documentos.js            # solo revisa (dry-run)
//   node scripts/dedupe_muebles_bienes_documentos.js --full     # revisa descargando todo
//   node scripts/dedupe_muebles_bienes_documentos.js --apply    # aplica la limpieza
//
// Deja un reporte JSON en .tmp/ con cada grupo, sus bienes y lo que se hizo.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const BUCKET = 'muebles-bienes-documentos';
const apply = process.argv.includes('--apply');
const full = process.argv.includes('--full');
const url = process.env.SUPABASE_URL || 'https://fgstncvuuhpgyzmjceyr.supabase.co';
const key = String(process.env.SUPABASE_SERVICE_KEY || '').trim();
if (!key) throw new Error('Falta SUPABASE_SERVICE_KEY. Configúrala en tu terminal; no la escribas en el repositorio.');
if (/[^\x21-\x7E]/.test(key)) throw new Error('SUPABASE_SERVICE_KEY contiene espacios o caracteres invisibles.');
if (/"role"\s*:\s*"anon"/.test(Buffer.from((key.split('.')[1] || ''), 'base64url').toString('utf8'))) throw new Error('SUPABASE_SERVICE_KEY no puede ser una clave anon.');

const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const mb = bytes => `${(bytes / 1048576).toFixed(1)} MB`;

async function todos(tabla, columnas) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await sb.from(tabla).select(columnas).order('created_at', { ascending: true }).range(desde, desde + 999);
    if (error) throw error;
    filas.push(...data);
    if (data.length < 1000) return filas;
  }
}

async function todosLosLigados() {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await sb.from('muebles_bienes_documentos').select('bien_id,documento_id').range(desde, desde + 999);
    if (error) throw error;
    filas.push(...data);
    if (data.length < 1000) return filas;
  }
}

const carpetas = new Map();
async function metadatos(storagePath) {
  const corte = storagePath.lastIndexOf('/');
  const carpeta = corte >= 0 ? storagePath.slice(0, corte) : '';
  const nombre = storagePath.slice(corte + 1);
  if (!carpetas.has(carpeta)) {
    const lista = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await sb.storage.from(BUCKET).list(carpeta, { limit: 1000, offset });
      if (error) throw error;
      lista.push(...data);
      if (data.length < 1000) break;
    }
    carpetas.set(carpeta, new Map(lista.map(o => [o.name, o.metadata || {}])));
  }
  return carpetas.get(carpeta).get(nombre) || null;
}

async function sha256Remoto(storagePath) {
  const { data, error } = await sb.storage.from(BUCKET).download(storagePath);
  if (error) throw error;
  return crypto.createHash('sha256').update(Buffer.from(await data.arrayBuffer())).digest('hex');
}

async function verificarGrupo(filas) {
  const copias = [];
  for (const fila of filas) {
    const meta = fila.storage_path ? await metadatos(fila.storage_path) : null;
    copias.push({ ...fila, existe: Boolean(meta), eTag: meta?.eTag || null, tamano: meta?.size ?? null });
  }
  const conArchivo = copias.filter(c => c.existe);
  if (conArchivo.length < 2) return { ok: false, motivo: 'menos de dos copias con archivo en Storage', copias };
  if (new Set(conArchivo.map(c => c.tamano)).size !== 1) return { ok: false, motivo: 'los tamaños no coinciden', copias };
  const mismoETag = new Set(conArchivo.map(c => c.eTag)).size === 1;
  if (full || !mismoETag) {
    for (const c of conArchivo) c.sha256Real = await sha256Remoto(c.storage_path);
    if (conArchivo.some(c => c.sha256Real !== filas[0].sha256)) return { ok: false, motivo: 'el contenido descargado no coincide', copias };
  }
  return { ok: true, metodo: full || !mismoETag ? 'descarga y SHA-256' : 'tamaño y eTag', copias };
}

(async () => {
  const docs = await todos('muebles_bienes_documentos_archivos', 'id,sha256,storage_path,tamano_bytes,nombre_original,tipo_documento,version,created_at');
  const ligas = await todosLosLigados();
  const bienesDe = new Map();
  ligas.forEach(l => { if (!bienesDe.has(l.documento_id)) bienesDe.set(l.documento_id, []); bienesDe.get(l.documento_id).push(l.bien_id); });

  const grupos = new Map();
  docs.filter(d => d.sha256).forEach(d => { if (!grupos.has(d.sha256)) grupos.set(d.sha256, []); grupos.get(d.sha256).push(d); });
  const repetidos = [...grupos.values()].filter(g => g.length > 1);

  const reporte = { modo: apply ? 'APPLY' : 'DRY_RUN', fecha: new Date().toISOString(), grupos: [] };
  let liberable = 0, liberado = 0, saltados = 0, copiasQuitadas = 0;

  for (const filas of repetidos) {
    const v = await verificarGrupo(filas);
    const entrada = { sha256: filas[0].sha256, nombre: filas[0].nombre_original, copias: filas.length, verificado: v.ok, metodo: v.metodo || null, motivo: v.motivo || null };
    reporte.grupos.push(entrada);
    if (!v.ok) { saltados++; console.log(`SALTADO  ${filas[0].nombre_original}: ${v.motivo}`); continue; }

    const original = v.copias.find(c => c.existe);
    const duplicados = v.copias.filter(c => c.id !== original.id);
    const tamano = original.tamano || original.tamano_bytes || 0;
    const rutasOriginal = new Set([original.storage_path]);
    const archivosABorrar = [...new Set(duplicados.filter(d => d.existe && !rutasOriginal.has(d.storage_path)).map(d => d.storage_path))];
    liberable += archivosABorrar.length * tamano;
    entrada.original = { id: original.id, storage_path: original.storage_path };
    entrada.duplicados = duplicados.map(d => ({ id: d.id, storage_path: d.storage_path, bienes: bienesDe.get(d.id) || [] }));
    entrada.bienes = [...new Set(v.copias.flatMap(c => bienesDe.get(c.id) || []))];
    console.log(`${apply ? 'LIMPIANDO' : 'OK      '} ${filas[0].nombre_original}: ${filas.length} copias, ${entrada.bienes.length} bienes, libera ${mb(archivosABorrar.length * tamano)} (${v.metodo})`);
    if (!apply) continue;

    // 1) Todos los bienes quedan ligados al original.
    const nuevas = entrada.bienes.map(bien_id => ({ bien_id, documento_id: original.id }));
    if (nuevas.length) {
      const { error } = await sb.from('muebles_bienes_documentos').upsert(nuevas, { onConflict: 'bien_id,documento_id', ignoreDuplicates: true });
      if (error) throw new Error(`${filas[0].nombre_original}: no se pudieron ligar los bienes al original: ${error.message}`);
    }
    const { count, error: conteoError } = await sb.from('muebles_bienes_documentos').select('bien_id', { count: 'exact', head: true }).eq('documento_id', original.id);
    if (conteoError) throw conteoError;
    if ((count || 0) < entrada.bienes.length) throw new Error(`${filas[0].nombre_original}: el original quedó con ${count} bienes y se esperaban ${entrada.bienes.length}; se detiene sin borrar nada de este grupo.`);

    // 2) Se borran los registros de las copias (sus ligas se van en cascada).
    const ids = duplicados.map(d => d.id);
    const { error: borrarError } = await sb.from('muebles_bienes_documentos_archivos').delete().in('id', ids);
    if (borrarError) throw new Error(`${filas[0].nombre_original}: no se pudieron borrar los registros duplicados: ${borrarError.message}`);

    // 3) Se quitan los archivos repetidos de Storage, en tandas.
    for (let i = 0; i < archivosABorrar.length; i += 100) {
      const tanda = archivosABorrar.slice(i, i + 100);
      const { error } = await sb.storage.from(BUCKET).remove(tanda);
      if (error) throw new Error(`${filas[0].nombre_original}: no se pudieron quitar archivos de Storage: ${error.message}`);
    }
    liberado += archivosABorrar.length * tamano;
    copiasQuitadas += ids.length;
    entrada.aplicado = true;
  }

  reporte.resumen = { documentos: docs.length, gruposRepetidos: repetidos.length, gruposSaltados: saltados, espacioLiberable: mb(liberable), copiasQuitadas, espacioLiberado: mb(liberado) };
  fs.mkdirSync(path.join(__dirname, '..', '.tmp'), { recursive: true });
  const salida = path.join(__dirname, '..', '.tmp', `dedupe_muebles_bienes_${reporte.fecha.replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(salida, JSON.stringify(reporte, null, 2));
  console.log('\nResumen:', reporte.resumen);
  console.log(apply ? 'Limpieza aplicada.' : 'Solo revisión (dry-run): no se cambió nada. Para aplicar, agrega --apply.');
  console.log('Reporte:', salida);
})().catch(error => { console.error('ERROR:', error.message); process.exit(1); });
