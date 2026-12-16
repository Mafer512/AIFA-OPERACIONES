/**
 * Catálogo de vehículos (Coordinación de Auditoría): Mantenimientos
 * realizados, Verificación vehicular y Cambio de neumáticos, cada uno con
 * PDF + fecha e historial. Un PDF equivocado se puede quitar o reemplazar.
 *
 *  · Mantenimientos realizados es UN solo historial: vehiculo_mantenimientos
 *    (el de la ficha y el botón "Mantenimientos"), ahora con PDF
 *    (db/vehiculo_mantenimientos_pdf.sql).
 *  · Verificación y neumáticos viven en vehiculo_documentos
 *    (db/vehiculo_documentos.sql, db/vehiculo_documentos_neumaticos.sql).
 *    La verificación es semestral.
 *  · Se ven en la tabla, en la ficha del vehículo y en las tarjetas.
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
const corta = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(2, 4)}`;

function pagina({ rol = 'admin', docs = [], mants = [], sinTabla = false } = {}) {
  const w = new JSDOM(`<!doctype html><html><head></head><body>
    <div id="veh-toast-container"></div><input id="veh-search"><div id="veh-loading"></div><div id="veh-empty"></div>
    <div id="veh-grid-wrapper"><div id="veh-grid"></div></div>
    <div id="veh-list-wrapper"><table><tbody id="veh-table-body"></tbody></table></div>
    <div class="modal" id="veh-detail-modal"><h5 id="veh-detail-title"></h5><button id="veh-detail-edit-btn"></button><div id="veh-detail-body"></div></div>
    <div class="modal" id="veh-mant-modal"><div id="veh-mant-msg"></div>
      <input id="vm-fecha" type="date"><select id="vm-tipo"><option>Preventivo</option><option>Correctivo</option></select>
      <input id="vm-kilometraje"><textarea id="vm-descripcion"></textarea><input id="vm-costo"><input id="vm-taller">
      <input id="vm-responsable"><input id="vm-proximo" type="date"><input id="vm-pdf" type="file"><button id="vm-save-btn"></button></div>
  </body></html>`, { url: 'http://localhost/', runScripts: 'outside-only' }).window;
  w.sessionStorage.setItem('user_role', rol);
  w.sessionStorage.setItem('user_fullname', 'Isaac López');
  if (!w.Blob.prototype.arrayBuffer) {
    w.Blob.prototype.arrayBuffer = function () {
      return new Promise((ok) => { const fr = new w.FileReader(); fr.onload = () => ok(fr.result); fr.readAsArrayBuffer(this); });
    };
  }
  const log = { subidas: [], inserts: [], borrados: [], deletes: [], updates: [] };
  const tablas = {
    vehiculo_documentos: docs.map((d, i) => ({ id: `d${i}`, vehiculo_id: VEH, pdf_path: null, pdf_nombre: null, notas: null, creado_por: null, created_at: `2026-01-0${i + 1}`, ...d })),
    vehiculo_mantenimientos: mants.map((m, i) => ({ id: `m${i}`, vehiculo_id: VEH, tipo: 'Preventivo', descripcion: 'Servicio', pdf_path: null, pdf_nombre: null, proximo_mantenimiento: null, created_at: `2026-01-0${i + 1}`, ...m })),
  };
  const consulta = (nombre) => {
    const st = { op: 'select', fila: null, filtros: [] };
    const q = {
      select() { return q; }, order() { return q; }, eq(c, v) { st.filtros.push([c, v]); return q; }, single() { st.uno = true; return q; },
      insert(f) { st.op = 'insert'; st.fila = f; return q; }, delete() { st.op = 'delete'; return q; },
      update(c) { st.op = 'update'; st.cambios = c; return q; },
      then(ok, ko) {
        return Promise.resolve().then(() => {
          if (nombre === 'catalogo_vehiculos') return { data: [{ id: VEH, codigo_aifa: 'AIFA-01', marca: 'Ford', submarca: 'Ranger', tipo_vehiculo: 'Camioneta', placas: 'NZV4425', estado: 'Activo' }], error: null };
          if (sinTabla && nombre === 'vehiculo_documentos') return { data: null, error: { message: "Could not find the table 'public.vehiculo_documentos' in the schema cache" } };
          const filas = tablas[nombre];
          if (st.op === 'insert') { log.inserts.push([nombre, st.fila]); const r = { id: `nuevo${log.inserts.length}`, created_at: '2026-11-29', ...st.fila }; filas.push(r); return { data: r, error: null }; }
          if (st.op === 'delete') { log.deletes.push([nombre, st.filtros]); return { data: null, error: null }; }
          if (st.op === 'update') { log.updates.push([nombre, st.cambios, st.filtros]); return { data: null, error: null }; }
          const res = filas.filter((r) => st.filtros.every(([c, v]) => r[c] === v));
          return { data: res.map((r) => ({ ...r })), error: null };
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
  const instancia = (el) => ({ show() { modales.push(el.id); el.classList.add('show'); el.dispatchEvent(new w.Event('shown.bs.modal')); }, hide() { el.classList.remove('show'); } });
  w.bootstrap = { Modal: { getOrCreateInstance: instancia, getInstance: instancia } };
  w.confirm = () => true;
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.eval(leer('js/vehiculos.js'));
  const listo = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
  const celda = (tipo) => w.document.getElementById(`veh-cell-${tipo}-${VEH}`);
  const pdf = (nombre, contenido = '%PDF-1.7 hola') => new w.File([contenido], nombre, { type: 'application/pdf' });
  const ponerArchivo = (id, f) => Object.defineProperty(w.document.getElementById(id), 'files', { value: f ? [f] : [], configurable: true });
  return { w, log, modales, listo, celda, pdf, ponerArchivo, m: w.vehiculosModule };
}

async function abierta(opciones) {
  const p = pagina(opciones);
  p.m.init();
  await p.listo();
  p.m.setView('list');
  return p;
}

describe('en la tabla', () => {
  test('las tres columnas van después de Póliza', () => {
    const html = leer('index.html');
    const cab = html.slice(html.indexOf('<th scope="col">Póliza</th>'), html.indexOf('<tbody id="veh-table-body">'));
    ['Mantenimiento', 'Verificación', 'Neumáticos'].forEach((t) => expect(cab).toContain(t));
    expect(cab).not.toContain('programados');
  });

  test('mantenimientos realizados salen del historial de siempre, con su PDF', async () => {
    const p = await abierta({ mants: [
      { fecha: '2026-03-10', pdf_path: `documentos/${VEH}/mant_realizado/1-a.pdf`, pdf_nombre: 'servicio-marzo.pdf' },
      { fecha: '2026-09-02', pdf_path: `documentos/${VEH}/mant_realizado/2-b.pdf`, pdf_nombre: 'servicio-sept.pdf' },
    ] });
    const r = p.celda('mant_realizado');
    expect(r.textContent).toContain('02/09/26');
    expect(r.innerHTML).toContain('servicio-sept.pdf');
    expect(r.textContent).toContain('2');
  });

  test('la verificación dice si sigue vigente (semestral)', async () => {
    const vigente = await abierta({ docs: [{ tipo: 'verificacion', fecha: iso(-40), pdf_path: 'p.pdf', pdf_nombre: 'verif.pdf' }] });
    expect(vigente.celda('verificacion').textContent).toContain(`${corta(iso(-40))} · Vigente`);
    expect(vigente.celda('verificacion').innerHTML).toContain('verif.pdf');
    const vencida = await abierta({ docs: [{ tipo: 'verificacion', fecha: iso(-200), pdf_path: 'p.pdf' }] });
    expect(vencida.celda('verificacion').textContent).toContain('Vencida');
  });

  test('cambio de neumáticos: el más reciente con su PDF', async () => {
    const p = await abierta({ docs: [
      { tipo: 'neumaticos', fecha: '2025-08-01', pdf_path: 'n1.pdf', pdf_nombre: 'llantas-2025.pdf' },
      { tipo: 'neumaticos', fecha: '2026-10-15', pdf_path: 'n2.pdf', pdf_nombre: 'llantas-2026.pdf' },
      { tipo: 'mant_programado', fecha: iso(10) },          // los programados anteriores ya no se muestran
    ] });
    expect(p.celda('neumaticos').textContent).toContain('15/10/26');
    expect(p.celda('neumaticos').innerHTML).toContain('llantas-2026.pdf');
    expect(p.celda('neumaticos').textContent).toContain('2');
    expect(p.celda('mant_programado')).toBeNull();
  });

  test('quien sólo consulta ve los datos pero no puede agregar', async () => {
    const p = await abierta({ rol: 'viewer' });
    expect(p.celda('verificacion').querySelector('.veh-mas')).toBeNull();
    const a = await abierta({ rol: 'admin' });
    expect(a.celda('verificacion').querySelector('.veh-mas')).not.toBeNull();
  });
});

describe('verificación vehicular con PDF', () => {
  test('se registra con fecha y el PDF del certificado', async () => {
    const p = await abierta();
    p.m.openDocsModal(VEH, 'verificacion');
    const d = p.w.document;
    expect(d.getElementById('veh-docs-form').textContent).toContain('PDF del certificado de verificación');
    d.getElementById('veh-doc-fecha').value = iso(-3);
    p.ponerArchivo('veh-doc-pdf', p.pdf('Verificación 2do semestre.pdf'));
    d.getElementById('veh-doc-notas').value = 'Holograma 0';
    d.getElementById('veh-docs-form').dispatchEvent(new p.w.Event('submit', { cancelable: true }));
    await p.listo();
    expect(p.log.subidas[0].b).toBe('vehiculos-resguardos');
    expect(p.log.subidas[0].ruta).toMatch(new RegExp(`^documentos/${VEH}/verificacion/\\d+-Verificaci_n_2do_semestre\\.pdf$`));
    expect(p.log.inserts[0]).toEqual(['vehiculo_documentos', expect.objectContaining({ tipo: 'verificacion', fecha: iso(-3), pdf_nombre: 'Verificación 2do semestre.pdf', notas: 'Holograma 0', creado_por: 'Isaac López' })]);
    expect(p.celda('verificacion').textContent).toContain('Vigente');
  });

  test('pide fecha y PDF real, sin fechas futuras', async () => {
    const p = await abierta();
    const d = p.w.document;
    const enviar = async () => { d.getElementById('veh-docs-form').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await p.listo(); };
    p.m.openDocsModal(VEH, 'verificacion');
    d.getElementById('veh-doc-fecha').value = '';
    await enviar();
    expect(d.getElementById('veh-doc-error').textContent).toContain('fecha');
    d.getElementById('veh-doc-fecha').value = iso(5);
    await enviar();
    expect(d.getElementById('veh-doc-error').textContent).toContain('futura');
    d.getElementById('veh-doc-fecha').value = iso(-1);
    await enviar();
    expect(d.getElementById('veh-doc-error').textContent).toContain('PDF');
    p.ponerArchivo('veh-doc-pdf', p.pdf('virus.pdf', 'MZ no soy pdf'));
    await enviar();
    expect(d.getElementById('veh-doc-error').textContent).toContain('no es un PDF');
    expect(p.log.inserts).toHaveLength(0);
  });

  test('el cambio de neumáticos se registra con fecha y PDF', async () => {
    const p = await abierta();
    p.m.openDocsModal(VEH, 'neumaticos');
    const d = p.w.document;
    d.getElementById('veh-doc-fecha').value = iso(-1);
    p.ponerArchivo('veh-doc-pdf', p.pdf('factura llantas.pdf'));
    d.getElementById('veh-doc-notas').value = '4 llantas 265/70R16';
    d.getElementById('veh-docs-form').dispatchEvent(new p.w.Event('submit', { cancelable: true }));
    await p.listo();
    expect(p.log.subidas[0].ruta).toMatch(new RegExp(`^documentos/${VEH}/neumaticos/\\d+-factura_llantas\\.pdf$`));
    expect(p.log.inserts[0]).toEqual(['vehiculo_documentos', expect.objectContaining({ tipo: 'neumaticos', fecha: iso(-1), notas: '4 llantas 265/70R16' })]);
    expect(p.celda('neumaticos').innerHTML).toContain('factura llantas.pdf');
  });

  test('eliminar quita el registro y su PDF', async () => {
    const p = await abierta({ docs: [{ tipo: 'verificacion', fecha: '2026-09-02', pdf_path: 'documentos/x/verificacion/2-b.pdf', pdf_nombre: 'b.pdf' }] });
    await p.m.deleteDoc('d0');
    expect(p.log.deletes[0]).toEqual(['vehiculo_documentos', [['id', 'd0']]]);
    expect(p.log.borrados[0]).toEqual(['documentos/x/verificacion/2-b.pdf']);
    expect(p.celda('verificacion').textContent).toContain('Sin registro');
  });
});

describe('mantenimiento realizado con PDF', () => {
  test('el ➕ de la columna abre el registro de mantenimiento, que ahora adjunta el PDF', async () => {
    const p = await abierta();
    const mas = p.celda('mant_realizado').querySelector('.veh-mas').closest('button');
    expect(mas.getAttribute('onclick')).toContain(`openMantModal('${VEH}')`);
    p.m.openMantModal(VEH);
    expect(p.modales).toContain('veh-mant-modal');
    const d = p.w.document;
    d.getElementById('vm-fecha').value = iso(-2);
    d.getElementById('vm-descripcion').value = 'Cambio de aceite y filtros';
    d.getElementById('vm-proximo').value = iso(90);
    p.ponerArchivo('vm-pdf', p.pdf('orden de servicio.pdf'));
    await p.m.saveMantenimiento();
    await p.listo();
    expect(p.log.subidas[0].ruta).toMatch(new RegExp(`^documentos/${VEH}/mant_realizado/\\d+-orden_de_servicio\\.pdf$`));
    expect(p.log.inserts[0]).toEqual(['vehiculo_mantenimientos', expect.objectContaining({ descripcion: 'Cambio de aceite y filtros', pdf_nombre: 'orden de servicio.pdf', proximo_mantenimiento: iso(90) })]);
    expect(p.celda('mant_realizado').innerHTML).toContain('orden de servicio.pdf');
  });

  test('un PDF falso no se sube', async () => {
    const p = await abierta();
    p.m.openMantModal(VEH);
    const d = p.w.document;
    d.getElementById('vm-descripcion').value = 'Servicio';
    p.ponerArchivo('vm-pdf', p.pdf('x.pdf', 'MZ nada'));
    await p.m.saveMantenimiento();
    expect(d.getElementById('veh-mant-msg').textContent).toContain('no es un PDF');
    expect(p.log.inserts).toHaveLength(0);
  });
});

describe('en la ficha y las tarjetas', () => {
  test('la ficha trae verificación y programados, además del historial de mantenimientos con su PDF', async () => {
    const p = await abierta({
      docs: [{ tipo: 'verificacion', fecha: iso(-20), pdf_path: 'v.pdf', pdf_nombre: 'verif.pdf' }],
      mants: [{ fecha: '2026-09-02', descripcion: 'Afinación', pdf_path: `documentos/${VEH}/mant_realizado/1-a.pdf`, pdf_nombre: 'afinacion.pdf' }],
    });
    p.m.openDetail(VEH);
    await p.listo();
    const body = p.w.document.getElementById('veh-detail-body');
    expect(body.textContent).toContain('Verificación vehicular');
    expect(body.textContent).toContain('Vigente');
    expect(body.textContent).toContain('Registrar verificación');
    expect(body.textContent).toContain('Cambio de neumáticos');
    expect(p.w.document.getElementById('veh-mant-list').innerHTML).toContain('afinacion.pdf');
  });

  test('arriba de la ficha se ve lo que vence, y lo capturado se muestra como texto (no como código)', async () => {
    const p = await abierta({ docs: [{ tipo: 'verificacion', fecha: iso(-200), pdf_path: 'v.pdf' }],
      mants: [{ fecha: iso(-5), descripcion: '<img src=x onerror=alert(1)>', proximo_mantenimiento: iso(-2) }] });
    p.m.openDetail(VEH);
    await p.listo();
    const d = p.w.document;
    const sem = [...d.querySelectorAll('#veh-ficha-semaforo .vf-sem')].map(x => x.className.replace('vf-sem is-', '') + ' ' + x.querySelector('b').textContent);
    expect(sem).toHaveLength(4);
    expect(sem[1]).toMatch(/^mal Vencida hace \d+ d$/);
    expect(sem[2]).toBe('mal Atrasado 2 d');
    expect(d.querySelector('#veh-mant-list img')).toBeNull();
    expect(d.getElementById('veh-mant-list').textContent).toContain('<img src=x');
  });

  test('las tarjetas muestran el estado de la verificación', async () => {
    const p = pagina({ docs: [{ tipo: 'verificacion', fecha: iso(-200), pdf_path: 'v.pdf' }] });
    p.m.init();
    await p.listo();
    expect(p.w.document.getElementById('veh-grid').textContent).toContain(`Verif. ${corta(iso(-200))}`);
  });

  test('sin la tabla de documentos, el catálogo carga igual y el historial dice qué SQL falta', async () => {
    const p = await abierta({ sinTabla: true });
    expect(p.celda('verificacion')).not.toBeNull();
    p.m.openDocsModal(VEH, 'verificacion');
    expect(p.w.document.getElementById('veh-docs-list').textContent).toContain('db/vehiculo_documentos.sql');
    expect(p.w.document.getElementById('veh-docs-form')).toBeNull();
  });
});

test('el SQL pasa los PDF de mantenimiento a un solo historial', () => {
  const sql = leer('db/vehiculo_mantenimientos_pdf.sql');
  expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS pdf_path/);
  expect(sql).toMatch(/INSERT INTO public\.vehiculo_mantenimientos[\s\S]*WHERE d\.tipo = 'mant_realizado'/);
  expect(sql).toMatch(/DELETE FROM public\.vehiculo_documentos d\s+WHERE d\.tipo = 'mant_realizado'/);
});

describe('un PDF equivocado se corrige sin borrar el registro', () => {
  const entrada = (p, f) => ({ files: [f], value: 'x' });

  test('quitar el PDF de una verificación deja la fecha y borra el archivo', async () => {
    const p = await abierta({ docs: [{ tipo: 'verificacion', fecha: iso(-10), pdf_path: `documentos/${VEH}/verificacion/1-mal.pdf`, pdf_nombre: 'el-que-no-era.pdf' }] });
    p.m.openDocsModal(VEH, 'verificacion');
    expect(p.w.document.getElementById('veh-docs-list').innerHTML).toContain(`removePdf('doc','d0')`);
    await p.m.removePdf('doc', 'd0');
    expect(p.log.updates[0]).toEqual(['vehiculo_documentos', { pdf_path: null, pdf_nombre: null }, [['id', 'd0']]]);
    expect(p.log.borrados[0]).toEqual([`documentos/${VEH}/verificacion/1-mal.pdf`]);
    expect(p.log.deletes).toHaveLength(0);                       // el registro se queda
    expect(p.celda('verificacion').innerHTML).not.toContain('el-que-no-era.pdf');
    expect(p.w.document.getElementById('veh-docs-list').innerHTML).toContain(`attachPdf('doc','d0'`);  // y se puede adjuntar el bueno
  });

  test('reemplazar sube el nuevo y borra el anterior', async () => {
    const p = await abierta({ docs: [{ tipo: 'neumaticos', fecha: iso(-10), pdf_path: `documentos/${VEH}/neumaticos/1-mal.pdf`, pdf_nombre: 'mal.pdf' }] });
    await p.m.attachPdf('doc', 'd0', entrada(p, p.pdf('bueno.pdf')));
    await p.listo();
    expect(p.log.subidas[0].ruta).toMatch(new RegExp(`^documentos/${VEH}/neumaticos/\\d+-bueno\\.pdf$`));
    expect(p.log.updates[0][1]).toMatchObject({ pdf_nombre: 'bueno.pdf' });
    expect(p.log.borrados[0]).toEqual([`documentos/${VEH}/neumaticos/1-mal.pdf`]);
    expect(p.celda('neumaticos').innerHTML).toContain('bueno.pdf');
  });

  test('a un mantenimiento sin PDF se le adjunta después, y también se le puede quitar', async () => {
    const p = await abierta({ mants: [{ fecha: '2026-09-02', descripcion: 'Afinación' }] });
    await p.m.attachPdf('mant', 'm0', entrada(p, p.pdf('afinacion.pdf')));
    await p.listo();
    expect(p.log.updates[0][0]).toBe('vehiculo_mantenimientos');
    expect(p.log.subidas[0].ruta).toMatch(new RegExp(`^documentos/${VEH}/mant_realizado/`));
    expect(p.celda('mant_realizado').innerHTML).toContain('afinacion.pdf');
    await p.m.removePdf('mant', 'm0');
    expect(p.log.updates[1]).toEqual(['vehiculo_mantenimientos', { pdf_path: null, pdf_nombre: null }, [['id', 'm0']]]);
    expect(p.celda('mant_realizado').innerHTML).not.toContain('afinacion.pdf');
  });

  test('un archivo que no es PDF no reemplaza al bueno', async () => {
    const p = await abierta({ docs: [{ tipo: 'verificacion', fecha: iso(-10), pdf_path: 'documentos/x/verificacion/1-b.pdf', pdf_nombre: 'b.pdf' }] });
    await p.m.attachPdf('doc', 'd0', entrada(p, p.pdf('x.pdf', 'MZ nada')));
    expect(p.log.subidas).toHaveLength(0);
    expect(p.log.updates).toHaveLength(0);
  });

  test('quien sólo consulta no ve los botones para cambiar PDF', async () => {
    const p = await abierta({ rol: 'viewer', docs: [{ tipo: 'verificacion', fecha: iso(-10), pdf_path: 'p.pdf', pdf_nombre: 'b.pdf' }] });
    p.m.openDocsModal(VEH, 'verificacion');
    const html = p.w.document.getElementById('veh-docs-list').innerHTML;
    expect(html).not.toContain('removePdf');
    expect(html).not.toContain('attachPdf');
  });
});

test('el SQL agrega neumáticos y deja quitar el PDF', () => {
  const sql = leer('db/vehiculo_documentos_neumaticos.sql');
  expect(sql).toMatch(/'neumaticos'\)\);/);
  expect(sql).toMatch(/DROP CONSTRAINT IF EXISTS veh_docs_pdf_chk;/);
});
