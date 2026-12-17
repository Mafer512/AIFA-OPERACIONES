/**
 * Combustible en el catálogo de vehículos (js/vehiculos-combustible.js,
 * db/vehiculo_combustible.sql): tickets con foto o PDF por vehículo, historial
 * y el tanque estimado. Datos inventados.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const M = require('../js/vehiculos-combustible.js');

const raiz = path.resolve(__dirname, '..');
const leer = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const V1 = '11111111-1111-4111-8111-111111111111';
const V2 = '22222222-2222-4222-8222-222222222222';

let n = 0;
const carga = (o) => ({ id: `c${++n}`, vehiculo_id: V1, fecha: '2026-12-01', litros: 40, importe: 1000, kilometraje: null, nivel: 100, producto: 'Diesel', estacion: null, folio: null, notas: null, archivo_path: `cargas/${V1}/${n}.jpg`, archivo_nombre: 't.jpg', creado_por: null, created_at: `2026-01-01T00:00:${String(n % 60).padStart(2, '0')}`, ...o });
const DIESEL80 = { tanque_litros: 80, combustible: 'Diesel' };

describe('las cuentas', () => {
  const tres = () => [
    carga({ fecha: '2026-12-01', kilometraje: 10000 }),
    carga({ fecha: '2026-12-06', kilometraje: 10400, litros: 40 }),
    carga({ fecha: '2026-12-11', kilometraje: 10800, litros: 40 }),
  ];

  test('de tanque lleno a tanque lleno: rendimiento, costo por km y ritmo', () => {
    const a = M.analizar(DIESEL80, tres(), { hoy: '2026-12-11' });
    expect(a.rend).toBeCloseTo(10);
    expect(a.rendAprox).toBe(false);
    expect(a.costoKm).toBeCloseTo(2.5);
    expect(a.litrosDia).toBeCloseTo(8);
    expect(a.pct).toBe(100);
  });

  test('el tanque baja con los días, dice hasta cuándo alcanza y avisa cuando está bajo', () => {
    const a = M.analizar(DIESEL80, tres(), { hoy: '2026-12-16' });
    expect(a.nivel).toBeCloseTo(40);
    expect(a.autonomia).toBeCloseTo(400);
    expect(a.hasta).toBe('2026-12-21');
    expect(M.bajo(a)).toBe(false);
    expect(M.bajo(M.analizar(DIESEL80, tres(), { hoy: '2026-12-19' }))).toBe(true);
    const vacio = M.analizar(DIESEL80, tres(), { hoy: '2026-12-31' });
    expect(vacio.nivel).toBe(0);
    expect(vacio.agotado).toBe(true);
  });

  test('si un mantenimiento trae un kilometraje más nuevo, se usa', () => {
    const a = M.analizar(DIESEL80, tres(), { hoy: '2026-12-12', kms: [{ fecha: '2026-12-12', km: 11200 }] });
    expect(a.nivel).toBeCloseTo(40);
  });

  test('cargas que no llenan: cuenta la diferencia de nivel', () => {
    const a = M.analizar(DIESEL80, [
      carga({ fecha: '2026-12-01', kilometraje: 1000, nivel: 100 }),
      carga({ fecha: '2026-12-05', kilometraje: 1500, nivel: 50, litros: 10 }),
    ], { hoy: '2026-12-05' });
    expect(a.rend).toBeCloseTo(10);          // gastó 10 + 40 L en 500 km
    expect(a.cargas[1].antes).toBeCloseTo(30);
  });

  test('con lo que falta no inventa: sin tickets, sin tanque, sin nivel o con uno solo', () => {
    expect(M.analizar(DIESEL80, [], { hoy: '2026-12-05' }).motivo).toBe('sin-cargas');
    expect(M.analizar({ combustible: 'Diesel' }, [carga({})], { hoy: '2026-12-05' })).toMatchObject({ motivo: 'sin-tanque', pct: null });
    expect(M.analizar(DIESEL80, [carga({ nivel: null })], { hoy: '2026-12-05' })).toMatchObject({ motivo: 'sin-nivel', pct: null });
    const uno = M.analizar(DIESEL80, [carga({ nivel: 25 })], { hoy: '2026-12-20' });
    expect(uno).toMatchObject({ alCargar: true, pct: 25 });
    expect(M.bajo(uno)).toBe(false);
  });

  test('lo que no cuadra se marca', () => {
    const que = (v, cs, i) => M.analizar(v, cs, { hoy: '2026-12-20', repetida: M.repetidos(cs) }).cargas[i].avisos.map((x) => x.que);
    expect(que(DIESEL80, [carga({ litros: 95, importe: 2375 })], 0)).toEqual(['litros']);
    expect(que(DIESEL80, [carga({ importe: 6400 })], 0)).toEqual(['precio']);
    expect(que(DIESEL80, [carga({ producto: 'Magna' })], 0)).toEqual(['producto']);
    expect(que(DIESEL80, [carga({ kilometraje: 500 }), carga({ fecha: '2026-12-09', kilometraje: 50 })], 1)).toEqual(['km']);
    const folio = [carga({ folio: 'A-1', estacion: 'Demo' }), carga({ fecha: '2026-12-09', folio: 'a-1', estacion: 'demo ' })];
    expect(que(DIESEL80, folio, 1)).toEqual(['repetido']);
    expect(que(DIESEL80, tres(), 2)).toEqual([]);
  });

  /* Candados contra el mal uso */
  const serie = (n, o = {}) => Array.from({ length: n }, (_, i) => carga({ fecha: M.masDias('2026-09-01', i * 10), kilometraje: 10000 + i * 500, litros: 50, importe: 1250, ...o }));
  const avisos = (v, cs, i, op = {}) => M.analizar(v, cs, { hoy: '2026-12-20', repetida: M.repetidos(cs), ...op }).cargas[i].avisos;

  test('si por lo recorrido no le cabían esos litros, se marca', () => {
    const cs = serie(5);
    cs.push(carga({ fecha: '2026-10-20', kilometraje: 12100, litros: 50, importe: 1250 }));      // sólo 100 km después
    const a = avisos(DIESEL80, cs, 5);
    expect(a.map((x) => x.que)).toEqual(['cabian']);
    expect(a[0].txt).toContain('sólo le cabían unos 10');
  });

  test('15% abajo de lo normal ya se marca; y rendir de más también, porque suele ser un kilometraje inflado', () => {
    const con = (km) => { const cs = serie(5); cs.push(carga({ fecha: '2026-10-21', kilometraje: 12000 + km, litros: 50, importe: 1250 })); return avisos(DIESEL80, cs, 5).map((x) => x.que); };
    expect(con(500)).toEqual([]);
    expect(con(450)).toEqual([]);
    expect(con(415)).toEqual(['rend']);
    expect(con(700)).toEqual(['rend']);
  });

  test('cargar muy seguido, en mantenimiento, sin tablero o con un salto de kilómetros', () => {
    const cs = serie(5);
    cs.push(carga({ fecha: '2026-10-13', kilometraje: 12150, litros: 15, importe: 375 }));
    expect(avisos(DIESEL80, cs, 5).map((x) => x.que)).toEqual(['seguida']);
    expect(avisos(DIESEL80, [carga({ estado_vehiculo: 'Mantenimiento' })], 0)[0].que).toBe('estado');
    expect(avisos(DIESEL80, [carga({ sin_tablero: 'No enciende' })], 0)[0].txt).toContain('No enciende');
    expect(avisos({ combustible: 'Diesel' }, [carga({ kilometraje: 1000 }), carga({ fecha: '2026-12-02', kilometraje: 10200 })], 1)[0].que).toBe('salto');
    expect(avisos(DIESEL80, [carga({ kilometraje: 9000 })], 0, { kms: [{ fecha: '2026-12-10', km: 8000 }] })[0].que).toBe('mant');
  });

  test('la misma foto del tablero en otro vehículo se nota; un ticket anulado ya no cuenta', () => {
    const a = carga({ tablero_huella: 'f'.repeat(64), litros: 41 });
    const b = carga({ vehiculo_id: V2, tablero_huella: 'f'.repeat(64), litros: 42 });
    expect(M.repetidos([a, b])(a)).toMatchObject({ otra: { id: b.id }, txt: expect.stringContaining('tablero') });
    const nulo = { ...b, anulado_en: '2026-12-02' };
    expect(M.repetidos([a, nulo])(a)).toBeNull();
    expect(M.analizar(DIESEL80, [a, { ...nulo, vehiculo_id: V1 }], { hoy: '2026-12-20' }).cargas).toHaveLength(1);
  });

  test('un vehículo que gasta más que sus iguales, o cuyo rendimiento viene bajando, se señala', () => {
    const v = (id) => ({ id, tipo_vehiculo: 'Camioneta', marca: 'Demo', submarca: 'Uno', ...DIESEL80 });
    const por = { a: serie(5), b: serie(5), c: serie(5, { litros: 65, importe: 1625 }) };
    const iguales = M.comparar([v('a'), v('b'), v('c')], (id) => por[id]);
    expect(iguales(v('c'))).toBeCloseTo(10);
    expect(iguales({ ...v('z'), submarca: 'Otra' })).toBeNull();
    expect(M.analizar(v('c'), por.c, { hoy: '2026-12-20', iguales: 10 }).alertas.map((x) => x.que)).toEqual(['iguales']);
    const cae = serie(8).map((c, i) => (i >= 5 ? { ...c, litros: 58, importe: 1450 } : c));
    expect(M.analizar(DIESEL80, cae, { hoy: '2026-12-20' }).alertas.map((x) => x.que)).toEqual(['baja']);
    expect(M.analizar(DIESEL80, serie(8), { hoy: '2026-12-20' }).alertas).toEqual([]);
  });

  test('entiende los números como se escriben', () => {
    expect([M.leerNumero('1,250.50'), M.leerNumero('$ 1250'), M.leerNumero('45,5'), M.leerNumero('45.5'), M.leerNumero('abc'), M.leerNumero('')]).toEqual([1250.5, 1250, 45.5, 45.5, null, null]);
  });
});

/* ── En el módulo ── */

const hoyMas = (d) => { const x = new Date(); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

async function pagina({ rol = 'admin', cargas = [], historial = [], sinTabla = false, sinControl = false, sinModulo = false, tanque = 80, falla = '' } = {}) {
  const w = new JSDOM(`<!doctype html><html><head></head><body>
    <div id="veh-toast-container"></div><div id="veh-kpi-row"><button data-veh-kpi="tanque" hidden><b id="veh-kpi-tanque">—</b></button></div>
    <button id="veh-gas-btn" class="d-none"></button><input id="veh-search"><div id="veh-loading"></div><div id="veh-empty"></div>
    <div id="veh-grid-wrapper"><div id="veh-grid"></div></div><div id="veh-list-wrapper"><table><tbody id="veh-table-body"></tbody></table></div>
    <div class="modal" id="veh-detail-modal"><div class="modal-header"><h5 id="veh-detail-title"></h5></div><button id="veh-detail-edit-btn"></button><div id="veh-detail-body"></div></div>
  </body></html>`, { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true }).window;
  w.sessionStorage.setItem('user_role', rol);
  w.Blob.prototype.arrayBuffer = function () { return new Promise((ok) => { const fr = new w.FileReader(); fr.onload = () => ok(fr.result); fr.readAsArrayBuffer(this); }); };
  const log = { subidas: [], borrados: [], inserts: [], updates: [], firmadas: [] };
  const T = {
    catalogo_vehiculos: [
      { id: V1, codigo_aifa: 'DEMO-01', marca: 'Marca', submarca: 'Uno', tipo_vehiculo: 'Camioneta', combustible: 'Diesel', estado: 'Activo', tanque_litros: tanque },
      { id: V2, codigo_aifa: 'DEMO-02', marca: 'Marca', submarca: 'Dos', tipo_vehiculo: 'Automóvil', combustible: 'Eléctrico', estado: 'Activo' }],
    vehiculo_documentos: [], vehiculo_mantenimientos: [], vehiculo_cargas: cargas, vehiculo_cargas_historial: historial,
  };
  const de = (tabla) => {
    const st = { op: 'select', eq: [] };
    const q = {
      select() { return q; }, order() { return q; }, range(a, b) { st.r = [a, b]; return q; }, eq(c, v) { st.eq.push([c, v]); return q; }, neq() { return q; }, single() { st.uno = true; return q; },
      insert(f) { st.op = 'insert'; st.f = f; return q; }, update(f) { st.op = 'update'; st.f = f; return q; }, delete() { st.op = 'delete'; return q; },
      then(ok, ko) {
        return Promise.resolve().then(() => {
          if (tabla === 'vehiculo_cargas' && sinTabla) return { data: null, error: { message: "Could not find the table 'public.vehiculo_cargas' in the schema cache" } };
          if (tabla === 'vehiculo_cargas_historial' && sinControl) return { data: null, error: { message: 'Could not find the table in the schema cache' } };
          if (falla && st.op === falla) return { data: null, error: { message: 'no se pudo' } };
          const cumple = (r) => st.eq.every(([c, v]) => r[c] === v);
          if (st.op === 'insert') { log.inserts.push(st.f); const r = { id: 'nueva', created_at: '2027-01-01', ...st.f }; T[tabla].push(r); return { data: r, error: null }; }
          if (st.op === 'update') { log.updates.push([tabla, st.f]); const r = T[tabla].find(cumple); Object.assign(r, st.f); if (st.f.anulado_motivo) r.anulado_en = new Date().toISOString(); return { data: { ...r }, error: null }; }
          if (st.op === 'delete') { const r = T[tabla].filter(cumple); T[tabla] = T[tabla].filter((x) => !cumple(x)); return { data: r, error: null }; }
          const rs = T[tabla].filter(cumple);
          return { data: (st.r ? rs.slice(st.r[0], st.r[1] + 1) : rs).map((r) => ({ ...r })), error: null };
        }).then(ok, ko);
      },
    };
    return q;
  };
  w.ensureSupabaseClient = async () => ({ from: de, storage: { from: (b) => ({
    upload: async (ruta, blob, op) => { log.subidas.push({ b, ruta, tipo: op.contentType, t: blob.size }); return { error: null }; },
    remove: async (r) => { log.borrados.push([b, ...r]); return { error: null }; },
    createSignedUrl: async (r) => { log.firmadas.push([b, r]); return { data: { signedUrl: 'https://x.test/firmada' }, error: null }; } }) } });
  const inst = (el) => ({ show() { el.classList.add('show'); el.dispatchEvent(new w.Event('shown.bs.modal')); }, hide() { el.classList.remove('show'); el.dispatchEvent(new w.Event('hidden.bs.modal')); } });
  w.bootstrap = { Modal: { getOrCreateInstance: inst, getInstance: inst } };
  w.confirm = () => true;
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.DocumentoFoto = { procesar: async () => ({ dataUrl: 'data:image/jpeg;base64,/9j/4AAQ', calidad: { avisos: ['se ve borrosa'] } }) };
  if (!sinModulo) w.eval(leer('js/vehiculos-combustible.js'));
  w.eval(leer('js/vehiculos.js'));
  const listo = async (ms) => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); if (ms) await new Promise((r) => setTimeout(r, ms)); };
  w.vehiculosModule.init();
  await listo();
  const $ = (s) => w.document.querySelector(s);
  const poner = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event('input', { bubbles: true })); };
  const adjuntar = async (nombre, contenido, tipo, cual = 'ticket') => {
    const i = w.document.querySelectorAll(`[data-vg-archivo="${cual}"]`)[1];
    Object.defineProperty(i, 'files', { configurable: true, value: [new w.File([contenido], nombre, { type: tipo })] });
    Object.defineProperty(i, 'value', { configurable: true, writable: true, value: '' });
    i.dispatchEvent(new w.Event('change', { bubbles: true }));
    await listo(20);
  };
  const abrir = async (id = V1) => { w.vehiculosModule.openDetail(id, 'combustible'); await listo(60); };
  return { w, $, log, T, listo, poner, adjuntar, abrir };
}

describe('en la ficha', () => {
  test('el dibujo se llena hasta donde va el tanque y al tocar un ticket muestra cómo quedó', async () => {
    const { $, abrir, listo } = await pagina({ cargas: [
      carga({ id: 'a', fecha: hoyMas(-15), kilometraje: 1000, nivel: 50 }), carga({ id: 'b', fecha: hoyMas(-10), kilometraje: 1400 }), carga({ id: 'c', fecha: hoyMas(-5), kilometraje: 1800 })] });
    await abrir();
    expect($('#veh-ficha-gas .vg-tq-tx').textContent).toBe('75%');           // gastó 40 L en 10 días
    expect($('.vg-cuanto').textContent).toContain('60 de 80 L');
    expect($('.vg-nota').textContent).toContain('no es la lectura del tablero');
    $('.vg-tubo[data-id="a"]').click();
    await listo();
    expect($('.vg-tq-tx').textContent).toBe('50%');
    expect($('.vg-cuanto').textContent).toContain('Así quedó');
    $('[data-vg="hoy"]').click();
    expect($('.vg-tq-tx').textContent).toBe('75%');
  });

  test('las tarjetas con cifras filtran justo lo que cuentan', async () => {
    const { w, $, abrir } = await pagina({ cargas: [carga({ fecha: hoyMas(-5) }), carga({ fecha: hoyMas(-3), importe: 9000 })] });
    await abrir();
    const tile = $('.vg-tile[data-f="ojo"]');
    expect(tile.querySelector('b').textContent).toBe('1');
    tile.click();
    expect(w.document.querySelectorAll('#veh-ficha-gas .vg-it')).toHaveLength(1);
    $('.vg-quitar').click();
    expect(w.document.querySelectorAll('#veh-ficha-gas .vg-it')).toHaveLength(2);
  });

  test('lo capturado se ve como texto, no como código', async () => {
    const { $, abrir } = await pagina({ cargas: [carga({ fecha: hoyMas(-1), estacion: '<img src=x onerror=1>', notas: '<b>x</b>' })] });
    await abrir();
    expect($('#veh-ficha-gas .vg-it img')).toBeNull();
    expect($('#veh-ficha-gas .vg-it').textContent).toContain('<b>x</b>');
  });

  test('un eléctrico no tiene sección; quien sólo consulta la ve sin botones para capturar', async () => {
    const uno = await pagina();
    await uno.abrir(V2);
    expect(uno.$('#veh-ficha-gas')).toBeNull();
    const dos = await pagina({ rol: 'viewer', tanque: null, cargas: [carga({ fecha: hoyMas(-1) })] });
    await dos.abrir();
    ['nuevo', 'editar', 'anular', 'tanque'].forEach((k) => expect(dos.$(`[data-vg="${k}"]`)).toBeNull());
    expect(dos.$('.vg-tanque')).toBeNull();
    expect(dos.$('[data-vg="ver"]')).not.toBeNull();
  });

  test('la capacidad del tanque se captura ahí mismo', async () => {
    const { w, $, log, abrir, listo } = await pagina({ tanque: null, cargas: [carga({ fecha: hoyMas(0), litros: 62 })] });
    await abrir();
    expect($('.vg-tanque').textContent).toContain('al menos');
    $('#vg-tanque-l').value = '80';
    $('.vg-tanque').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await listo(60);
    expect(log.updates).toEqual([['catalogo_vehiculos', { tanque_litros: 80 }]]);
    expect($('.vg-tq-tx').textContent).toBe('100%');
  });
});

describe('agregar un ticket', () => {
  test('con foto: pide lo necesario, la sube al almacén privado y queda en ese vehículo', async () => {
    const { $, log, abrir, listo, poner, adjuntar } = await pagina();
    await abrir();
    $('[data-vg="nuevo"]').click();
    $('#vg-guardar').click();
    expect($('#vg-error').textContent).toContain('Adjunta');
    await adjuntar('ticket ñ.png', 'x', 'image/png');
    expect($('#vg-suelta-ticket .vg-est').textContent).toContain('borrosa');
    $('#vg-guardar').click();
    expect($('#vg-error').textContent).toContain('foto del tablero');
    await adjuntar('t.pdf', '%PDF-1.7', 'application/pdf', 'tablero');
    expect($('#vg-suelta-tablero .vg-est').textContent).toContain('no un PDF');
    await adjuntar('tablero.jpg', 'y', 'image/jpeg', 'tablero');
    $('#vg-guardar').click();
    expect($('#vg-error').textContent).toContain('kilometraje');
    poner('#vg-km', '48,200');
    $('#vg-guardar').click();
    expect($('#vg-error').textContent).toContain('litros');
    poner('#vg-litros', '50'); poner('#vg-importe', '1,250.00');
    expect($('#vg-precio').textContent).toContain('$25.00 por litro');
    $('#vg-guardar').click();
    await listo(40);
    expect(log.subidas[0]).toMatchObject({ b: 'vehiculos-combustible', tipo: 'image/jpeg' });
    expect(log.subidas[0].ruta).toMatch(new RegExp(`^cargas/${V1}/[A-Za-z0-9._-]+\\.jpg$`));
    expect(log.inserts[0]).toMatchObject({ vehiculo_id: V1, litros: 50, importe: 1250, kilometraje: 48200, nivel: 100, producto: 'Diesel', sin_tablero: null });
    expect(log.inserts[0].tablero_path).toMatch(new RegExp(`^cargas/${V1}/.*tablero.*\\.jpg$`));
    expect(log.inserts[0].tablero_path).not.toBe(log.inserts[0].archivo_path);
    expect($('#vg-modal').classList.contains('show')).toBe(false);
    expect($('#veh-ficha-gas .vg-it')).not.toBeNull();
    expect($('#veh-grid .vg-mini').textContent).toContain('100%');
  });

  test('un PDF falso no pasa; uno bueno sí', async () => {
    const { $, log, abrir, listo, poner, adjuntar } = await pagina();
    await abrir();
    $('[data-vg="nuevo"]').click();
    await adjuntar('t.pdf', 'hola', 'application/pdf');
    expect($('#vg-suelta-ticket .vg-est').textContent).toContain('no es un PDF válido');
    await adjuntar('t.pdf', '%PDF-1.7 x', 'application/pdf');
    $('#vg-nosirve').click();
    expect($('#vg-suelta-tablero').hidden).toBe(true);
    $('#vg-guardar').click();
    expect($('#vg-error').textContent).toContain('qué le pasa');
    poner('#vg-sin', 'No enciende');
    poner('#vg-litros', '50'); poner('#vg-importe', '1250');
    $('#vg-guardar').click();
    await listo(40);
    expect(log.subidas).toHaveLength(1);
    expect(log.subidas[0].ruta).toMatch(/\.pdf$/);
    expect(log.inserts[0]).toMatchObject({ sin_tablero: 'No enciende', kilometraje: null });
  });

  test('avisa antes de guardar si algo no cuadra, sin impedirlo', async () => {
    const { $, abrir, poner } = await pagina({ cargas: [carga({ fecha: hoyMas(-2), kilometraje: 900 })] });
    await abrir();
    $('[data-vg="nuevo"]').click();
    expect($('#vg-km-ant').textContent).toContain('900');
    poner('#vg-litros', '95'); poner('#vg-importe', '2400'); poner('#vg-km', '800');
    expect($('#vg-revisa').textContent).toContain('más litros');
    expect($('#vg-revisa').textContent).toContain('kilometraje es menor');
  });

  test('si la base falla, no deja el archivo suelto ni pierde lo escrito', async () => {
    const { $, log, abrir, listo, poner, adjuntar } = await pagina({ falla: 'insert' });
    await abrir();
    $('[data-vg="nuevo"]').click();
    await adjuntar('t.pdf', '%PDF-1.7 x', 'application/pdf');
    await adjuntar('tab.jpg', 'x', 'image/jpeg', 'tablero');
    poner('#vg-litros', '50'); poner('#vg-importe', '1250'); poner('#vg-km', '900');
    $('#vg-guardar').click();
    await listo(40);
    expect($('#vg-error').textContent).toContain('No se pudo guardar');
    expect(log.borrados).toEqual([['vehiculos-combustible', log.subidas[0].ruta, log.subidas[1].ruta]]);
    expect($('#vg-litros').value).toBe('50');
    expect($('#vg-guardar').disabled).toBe(false);
  });

  test('corregir y anular piden motivo; nada se borra y el anulado se sigue viendo', async () => {
    const c = carga({ id: 'a', fecha: hoyMas(-2), kilometraje: 900, tablero_path: `cargas/${V1}/tab.jpg` });
    const { $, log, T, abrir, listo, poner } = await pagina({ cargas: [c] });
    await abrir();
    $('[data-vg="editar"]').click();
    poner('#vg-litros', '41');
    $('#vg-guardar').click();
    expect($('#vg-error').textContent).toContain('por qué lo corriges');
    poner('#vg-motivo', 'Error de dedo');
    $('#vg-guardar').click();
    await listo(40);
    expect(log.updates[0][1]).toMatchObject({ litros: 41, cambio_motivo: 'Error de dedo' });
    expect(log.updates[0][1]).not.toHaveProperty('archivo_path');
    expect(log.borrados).toEqual([]);
    $('[data-vg="anular"]').click();
    $('[data-vg="anular-ya"]').click();
    expect($('#vg-error').textContent).toContain('motivo');
    $('[data-vg="motivo"]').click();
    $('[data-vg="anular-ya"]').click();
    await listo(40);
    expect(log.updates[1]).toEqual(['vehiculo_cargas', { anulado_motivo: 'Se capturó dos veces' }]);
    expect(T.vehiculo_cargas).toHaveLength(1);
    expect(log.borrados).toEqual([]);
    expect($('#veh-ficha-gas .vg-it')).toBeNull();
    $('[data-vg="filtro"][data-f="nulos"]').click();
    expect($('#veh-ficha-gas .vg-it.is-nulo').textContent).toContain('Anulado');
    expect($('.vg-it.is-nulo [data-vg="editar"]')).toBeNull();
  });

  test('se ve quién corrigió, por qué, qué decía antes y el archivo anterior', async () => {
    const c = carga({ id: 'a', fecha: hoyMas(-2) });
    const { w, $, log, abrir, listo } = await pagina({ cargas: [c], historial: [
      { id: 1, carga_id: 'a', vehiculo_id: V1, accion: 'correccion', motivo: 'Error <b>de dedo</b>', usuario_nombre: 'Persona Demo', fecha: new Date().toISOString(),
        antes: { litros: 60, importe: 1000, archivo_path: `cargas/${V1}/vieja.jpg` }, despues: { litros: 40, importe: 1000.0, archivo_path: c.archivo_path } }] });
    await abrir();
    const t = $('.vg-cambios');
    expect(t.textContent).toContain('Corregido 1 vez');
    expect(t.textContent).toContain('Persona Demo');
    expect(t.textContent).toContain('Litros: 60 → 40');
    expect(t.textContent).not.toContain('Importe:');
    expect(t.textContent).toContain('Error <b>de dedo</b>');
    t.querySelector('[data-vg="anterior"]').click();
    await listo(20);
    expect(log.firmadas).toEqual([['vehiculos-combustible', `cargas/${V1}/vieja.jpg`]]);
    $('.vg-visor-x').click();
    w.vehiculosModule.abrirCombustible();
    expect($('#vg-flota .vg-tile[data-f="cambios"] b').textContent).toBe('1');
    $('#vg-flota .vg-tile[data-f="cambios"]').click();
    expect($('#vg-flota .vg-it').textContent).toContain('Persona Demo');
  });

  test('si falta el SQL de control, se dice y lo demás sigue', async () => {
    const { $, abrir } = await pagina({ sinControl: true, cargas: [carga({ fecha: hoyMas(-2) })] });
    await abrir();
    expect($('#veh-ficha-gas .vg-alerta').textContent).toContain('vehiculo_combustible_control.sql');
    expect($('#veh-ficha-gas .vg-it')).not.toBeNull();
  });

  test('la foto se abre con una dirección firmada del almacén privado', async () => {
    const c = carga({ fecha: hoyMas(-2) });
    const { $, log, abrir, listo } = await pagina({ cargas: [c] });
    await abrir();
    $('[data-vg="ver"]').click();
    await listo(20);
    expect(log.firmadas).toEqual([['vehiculos-combustible', c.archivo_path]]);
    expect($('#vg-visor img').src).toBe('https://x.test/firmada');
    $('.vg-visor-x').click();
    expect($('#vg-visor')).toBeNull();
  });
});

describe('en el catálogo', () => {
  const bajas = () => [carga({ fecha: hoyMas(-19), litros: 40 }), carga({ fecha: hoyMas(-14), litros: 40 }), carga({ fecha: hoyMas(-9), litros: 40 })];

  test('el indicador «Tanques bajos» cuenta y filtra lo mismo', async () => {
    const { w, $, listo } = await pagina({ cargas: bajas() });
    const b = $('[data-veh-kpi="tanque"]');
    expect(b.hasAttribute('hidden')).toBe(false);
    expect($('#veh-kpi-tanque').textContent).toBe('1');
    b.click();
    await listo();
    expect(w.document.querySelectorAll('#veh-grid [data-veh-id]')).toHaveLength(1);
    expect($('#veh-foco').textContent).toContain('Tanques bajos · 1 vehículo');
  });

  test('la ventana de la flota: gasto del mes, sin ticket, y lleva a la ficha', async () => {
    const { w, $ } = await pagina({ cargas: [carga({ fecha: hoyMas(0), importe: 1111 })] });
    w.vehiculosModule.abrirCombustible();
    expect($('#vg-flota .vg-tile[data-f="gasto"] b').textContent).toBe('$1,111.00');
    $('#vg-flota .vg-tile[data-f="sin"]').click();
    expect($('#vg-flota').textContent).toContain('Todos los activos tienen ticket');
    $('#vg-flota .vg-tile[data-f="gasto"]').click();
    $('#vg-flota .vg-rank').click();
    expect($('#vg-flota').classList.contains('show')).toBe(false);
    expect($('#veh-detail-title').textContent).toContain('DEMO-01');
  });

  test('sin la tabla, el catálogo carga igual y dice qué falta; sin el archivo, también', async () => {
    const uno = await pagina({ sinTabla: true });
    await uno.abrir();
    expect(uno.w.document.querySelectorAll('#veh-grid [data-veh-id]')).toHaveLength(2);
    expect(uno.$('#veh-ficha-gas').textContent).toContain('db/vehiculo_combustible.sql');
    const dos = await pagina({ sinModulo: true });
    await dos.abrir();
    expect(dos.w.document.querySelectorAll('#veh-grid [data-veh-id]')).toHaveLength(2);
    expect(dos.$('#veh-ficha-gas')).toBeNull();
    expect(dos.$('[data-veh-kpi="tanque"]').hasAttribute('hidden')).toBe(true);
  });

  test('trae más de mil tickets, por páginas', async () => {
    const { w } = await pagina({ cargas: Array.from({ length: 1003 }, (_, i) => carga({ id: `x${i}`, fecha: hoyMas(0), importe: 1000 + i / 100 })) });
    w.vehiculosModule.abrirCombustible();
    expect(w.document.querySelector('#vg-flota .vg-tile[data-f="tickets"] b').textContent).toBe('1,003');
  });
});

test('index.html carga los archivos en orden y el SQL deja los tickets en privado', () => {
  const html = leer('index.html');
  const pos = ['js/documento-foto.js', 'js/vehiculos-combustible.js', 'js/vehiculos.js'].map((f) => html.indexOf(`src="${f}`));
  expect(Math.min(...pos)).toBeGreaterThan(0);
  expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  const sql = leer('db/vehiculo_combustible.sql');
  expect(sql).toMatch(/'vehiculos-combustible', 'vehiculos-combustible', false/);
  expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
  expect(sql).toMatch(/REVOKE ALL ON public\.vehiculo_cargas FROM anon/);
  const control = leer('db/vehiculo_combustible_control.sql');
  expect(control).toMatch(/GRANT SELECT, INSERT, UPDATE ON public\.vehiculo_cargas TO authenticated/);
  expect(control).toMatch(/GRANT SELECT ON public\.vehiculo_cargas_historial TO authenticated/);
  expect(control).toMatch(/ON DELETE RESTRICT/);
});
