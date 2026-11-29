/**
 * Catálogo de vehículos (Coordinación de Auditoría): columnas de
 * Mantenimientos realizados, Verificación vehicular y Mantenimientos
 * programados. Cada rubro guarda un historial de PDF + fecha
 * (db/vehiculo_documentos.sql); la tabla muestra el más reciente (o el
 * próximo programado) y abre el historial para ver, agregar o quitar.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const raiz = path.resolve(__dirname, '..');
const leer = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const VEH = '11111111-1111-4111-8111-111111111111';

function iso(dias) {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function pagina({ rol = 'admin', docs = [], sinTabla = false } = {}) {
  const w = new JSDOM(`<!doctype html><html><head></head><body>
    <div id="veh-toast-container"></div><input id="veh-search"><div id="veh-loading"></div><div id="veh-empty"></div>
    <div id="veh-grid-wrapper"><div id="veh-grid"></div></div>
    <div id="veh-list-wrapper"><table><tbody id="veh-table-body"></tbody></table></div>
  </body></html>`, { url: 'http://localhost/', runScripts: 'outside-only' }).window;
  w.sessionStorage.setItem('user_role', rol);
  w.sessionStorage.setItem('user_fullname', 'Isaac López');
  if (!w.Blob.prototype.arrayBuffer) {
    w.Blob.prototype.arrayBuffer = function () {
      return new Promise((ok) => { const fr = new w.FileReader(); fr.onload = () => ok(fr.result); fr.readAsArrayBuffer(this); });
    };
  }
  const log = { subidas: [], inserts: [], borrados: [], deletes: [] };
  const tabla = docs.map((d, i) => ({ id: `d${i}`, vehiculo_id: VEH, pdf_path: null, pdf_nombre: null, notas: null, creado_por: null, created_at: `2026-01-0${i + 1}`, ...d }));
  const consulta = (nombre) => {
    const st = { op: 'select', fila: null, filtros: [] };
    const q = {
      select() { return q; }, order() { return q; }, eq(c, v) { st.filtros.push([c, v]); return q; }, single() { return q; },
      insert(f) { st.op = 'insert'; st.fila = f; return q; }, delete() { st.op = 'delete'; return q; },
      then(ok, ko) {
        return Promise.resolve().then(() => {
          if (nombre === 'catalogo_vehiculos') return { data: [{ id: VEH, codigo_aifa: 'AIFA-01', marca: 'Ford', submarca: 'Ranger', tipo_vehiculo: 'Camioneta', placas: 'NZV4425', estado: 'Activo' }], error: null };
          if (sinTabla) return { data: null, error: { message: "Could not find the table 'public.vehiculo_documentos' in the schema cache" } };
          if (st.op === 'insert') { log.inserts.push(st.fila); const r = { id: 'nuevo', created_at: '2026-11-26', ...st.fila }; return { data: r, error: null }; }
          if (st.op === 'delete') { log.deletes.push(st.filtros); return { data: null, error: null }; }
          return { data: tabla.map((r) => ({ ...r })), error: null };
        }).then(ok, ko);
      },
    };
    return q;
  };
  w.ensureSupabaseClient = async () => ({
    from: consulta,
    storage: {
      from: (b) => ({
        upload: async (ruta, file, op) => { log.subidas.push({ b, ruta, tipo: op.contentType }); return { error: null }; },
        remove: async (rutas) => { log.borrados.push(rutas); return { error: null }; },
        createSignedUrl: async () => ({ data: { signedUrl: 'https://x.supabase.co/firmada' }, error: null }),
      }),
    },
  });
  const modales = [];
  w.bootstrap = { Modal: { getOrCreateInstance: (el) => ({ show() { modales.push(el.id); el.classList.add('show'); }, hide() {} }) } };
  w.confirm = () => true;
  w.eval(leer('js/vehiculos.js'));
  const listo = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); };
  const celda = (tipo) => w.document.getElementById(`veh-cell-${tipo}-${VEH}`);
  return { w, log, modales, listo, celda, m: w.vehiculosModule };
}

async function abierta(opciones) {
  const p = pagina(opciones);
  p.m.init();
  await p.listo();
  p.m.setView('list');
  return p;
}

describe('las tres columnas', () => {
  test('el encabezado de la tabla las trae después de Póliza', () => {
    const html = leer('index.html');
    const cab = html.slice(html.indexOf('<th scope="col">Póliza</th>'), html.indexOf('<tbody id="veh-table-body">'));
    ['Mant. realizados', 'Verificación vehicular', 'Mant. programados'].forEach((t) => expect(cab).toContain(t));
  });

  test('muestran el más reciente con su PDF y cuántos hay; en programados, el próximo', async () => {
    const p = await abierta({ docs: [
      { tipo: 'mant_realizado', fecha: '2026-03-10', pdf_path: 'documentos/x/mant_realizado/1-a.pdf', pdf_nombre: 'servicio-marzo.pdf' },
      { tipo: 'mant_realizado', fecha: '2026-09-02', pdf_path: 'documentos/x/mant_realizado/2-b.pdf', pdf_nombre: 'servicio-sept.pdf' },
      { tipo: 'mant_programado', fecha: iso(-40) },
      { tipo: 'mant_programado', fecha: iso(120) },
      { tipo: 'mant_programado', fecha: iso(10) },
    ] });
    const r = p.celda('mant_realizado');
    expect(r.textContent).toContain('02 sep 2026');
    expect(r.innerHTML).toContain('servicio-sept.pdf');
    expect(r.textContent).toContain('2');
    expect(p.celda('mant_programado').textContent).toContain('en 10d');
    expect(p.celda('verificacion').textContent).toContain('—');
  });

  test('quien sólo consulta ve los datos pero no el botón para agregar', async () => {
    const p = await abierta({ rol: 'viewer' });
    expect(p.celda('verificacion').querySelector('.fa-plus-circle')).toBeNull();
    const a = await abierta({ rol: 'admin' });
    expect(a.celda('verificacion').querySelector('.fa-plus-circle')).not.toBeNull();
  });
});

describe('agregar en el historial', () => {
  test('sube el PDF a la carpeta del vehículo y guarda la fecha', async () => {
    const p = await abierta();
    p.m.openDocsModal(VEH, 'verificacion');
    expect(p.modales).toContain('veh-docs-modal');
    const d = p.w.document;
    d.getElementById('veh-doc-fecha').value = iso(-3);
    const pdf = new p.w.File(['%PDF-1.7 verificacion'], 'Verificación 2do semestre.pdf', { type: 'application/pdf' });
    Object.defineProperty(d.getElementById('veh-doc-pdf'), 'files', { value: [pdf] });
    d.getElementById('veh-doc-notas').value = 'Holograma 0';
    d.getElementById('veh-docs-form').dispatchEvent(new p.w.Event('submit', { cancelable: true }));
    await p.listo();
    expect(p.log.subidas).toHaveLength(1);
    expect(p.log.subidas[0].b).toBe('vehiculos-resguardos');
    expect(p.log.subidas[0].ruta).toMatch(new RegExp(`^documentos/${VEH}/verificacion/\\d+-Verificaci_n_2do_semestre\\.pdf$`));
    expect(p.log.inserts[0]).toMatchObject({ vehiculo_id: VEH, tipo: 'verificacion', fecha: iso(-3), pdf_nombre: 'Verificación 2do semestre.pdf', notas: 'Holograma 0', creado_por: 'Isaac López' });
    expect(p.celda('verificacion').innerHTML).toContain('Verificación 2do semestre.pdf');
  });

  test('pide fecha y PDF; lo realizado no puede ser futuro; un programado puede ir sin PDF', async () => {
    const p = await abierta();
    const d = p.w.document;
    const enviar = async () => { d.getElementById('veh-docs-form').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await p.listo(); };
    p.m.openDocsModal(VEH, 'mant_realizado');
    d.getElementById('veh-doc-fecha').value = '';
    await enviar();
    expect(d.getElementById('veh-doc-error').textContent).toContain('fecha');
    d.getElementById('veh-doc-fecha').value = iso(5);
    await enviar();
    expect(d.getElementById('veh-doc-error').textContent).toContain('futura');
    d.getElementById('veh-doc-fecha').value = iso(-1);
    await enviar();
    expect(d.getElementById('veh-doc-error').textContent).toContain('PDF');
    const falso = new p.w.File(['MZ no soy pdf'], 'virus.pdf', { type: 'application/pdf' });
    Object.defineProperty(d.getElementById('veh-doc-pdf'), 'files', { value: [falso], configurable: true });
    await enviar();
    expect(d.getElementById('veh-doc-error').textContent).toContain('no es un PDF');
    expect(p.log.inserts).toHaveLength(0);

    p.m.openDocsModal(VEH, 'mant_programado');
    d.getElementById('veh-doc-fecha').value = iso(30);
    await enviar();
    expect(p.log.subidas).toHaveLength(0);
    expect(p.log.inserts[0]).toMatchObject({ tipo: 'mant_programado', fecha: iso(30), pdf_path: null });
  });

  test('eliminar quita el registro y su PDF', async () => {
    const p = await abierta({ docs: [{ tipo: 'mant_realizado', fecha: '2026-09-02', pdf_path: 'documentos/x/mant_realizado/2-b.pdf', pdf_nombre: 'b.pdf' }] });
    await p.m.deleteDoc('d0');
    expect(p.log.deletes[0]).toEqual([['id', 'd0']]);
    expect(p.log.borrados[0]).toEqual(['documentos/x/mant_realizado/2-b.pdf']);
    expect(p.celda('mant_realizado').textContent).toContain('—');
  });

  test('sin la tabla en la base, el catálogo carga igual y el historial dice qué SQL falta', async () => {
    const p = await abierta({ sinTabla: true });
    expect(p.celda('mant_realizado')).not.toBeNull();
    p.m.openDocsModal(VEH, 'mant_realizado');
    expect(p.w.document.getElementById('veh-docs-list').textContent).toContain('db/vehiculo_documentos.sql');
    expect(p.w.document.getElementById('veh-docs-form')).toBeNull();
  });
});
