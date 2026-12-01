/**
 * Exportar Excel › Mes con cierre (js/conci-export-mes-cierre.js): el mes del
 * filtro en hojas Pasajeros y Carga, sólo lo que ya tiene Cierre de
 * Subsecretaría, la carga mixta de los cierres de carga, y las correcciones a
 * cierres anteriores marcadas y avisadas.
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const js = fs.readFileSync(path.join(raiz, 'script.js'), 'utf8').replace(/\r\n/g, '\n');
const M = require('../js/conci-export-mes-cierre.js');

const fila = extra => ({
  id: 1, FECHA: '28/11/2026', 'CIERRE SUBSECRETARIA': '28/11/2026', 'TIPO DE MANIFIESTO': 'LLEGADA',
  AEROLINEA: 'Y4', '# DE VUELO': 'Y4 100', 'TOTAL PAX': 150, cierre_es_carga_reportado: false, ...extra
});

const leido = () => ({
  filas: [
    fila({ id: 1 }),
    fila({ id: 2, 'CIERRE SUBSECRETARIA': '' }),                                  // sin cierre: fuera
    fila({ id: 3, FECHA: '31/10/2026', 'CIERRE SUBSECRETARIA': '01/11/2026' }),   // otro mes: fuera
    fila({ id: 4, INFORMATIVO: true }),                                           // informativo: fuera
    fila({ id: 5, FECHA: '2026-11-29', 'CIERRE SUBSECRETARIA': '30/11/2026', AEROLINEA: 'ESTAFETA',
      '# DE VUELO': '200', 'TOTAL PAX': 0, cierre_es_carga_reportado: true, 'KGS. DE CARGA NACIONAL': 900 })
  ],
  mixta: [
    { id: 9, cierre_id: 30, manifiesto_id: -3, kg_nacional: 745, kg_internacional: 0,
      datos: { FECHA: '26/11/2026', AEROLINEA: 'XN', '# DE VUELO': 'XN 1233', 'TIPO DE MANIFIESTO': 'LLEGADA',
        cierre_es_carga_reportado: true, 'KGS. DE CARGA NACIONAL': 745, _origen: 'CARGA MIXTA.xlsx fila 2' } },
    { id: 10, cierre_id: 30, manifiesto_id: 1, kg_nacional: 1, kg_internacional: 0,
      datos: { FECHA: '15/10/2026', cierre_es_carga_reportado: true } }              // otro mes: fuera
  ],
  ajustes: [
    { id: 7, manifiesto_id: 1, cierre_origen_id: 28, campo: 'TOTAL PAX', valor_anterior: '150', valor_nuevo: '152',
      estado: 'aplicado', cierre_aplicacion_id: 30 },
    { id: 8, manifiesto_id: 5, cierre_origen_id: 30, campo: 'KGS. DE CARGA NACIONAL', valor_anterior: '900', valor_nuevo: '950',
      estado: 'pendiente', cierre_aplicacion_id: null },
    { id: 6, manifiesto_id: 3, cierre_origen_id: 1, campo: 'TOTAL PAX', valor_anterior: '1', valor_nuevo: '2',
      estado: 'aplicado', cierre_aplicacion_id: 28 }                                  // de un manifiesto de otro mes
  ],
  cierres: [{ id: 1, fecha_corte: '2026-11-01' }, { id: 28, fecha_corte: '2026-11-28' }, { id: 30, fecha_corte: '2026-11-30' }]
});

describe('qué entra', () => {
  test('sólo el mes elegido, con cierre y sin informativos; la carga mixta del mes con la fecha de su cierre', () => {
    const a = M.analizar(leido(), { prefijo: '2026-11' });
    expect(a.filas.map(f => f.id)).toEqual([1, 5]);
    expect(a.mixta).toHaveLength(1);
    expect(a.mixta[0]).toMatchObject({ _mixta: true, 'CIERRE SUBSECRETARIA': '30/11/2026', 'KGS. DE CARGA NACIONAL': 745 });
  });

  test('las correcciones de los manifiestos del mes, con el cierre corregido y dónde se aplicó', () => {
    const a = M.analizar(leido(), { prefijo: '2026-11' });
    expect(a.correcciones.map(c => [c.id, c.cierreOrigen, c.aplicadoEn, c.pendiente])).toEqual([
      [7, '28/11/2026', '30/11/2026', false],
      [8, '30/11/2026', '', true]
    ]);
  });

  test('el mes sale del filtro de la tabla', () => {
    const doc = { getElementById: id => ({ 'filter-conci-manifiestos-year': { value: '2026' },
      'filter-conci-manifiestos-month': { value: '11' } })[id] || null };
    expect(M.mesElegido(doc)).toEqual({ anio: 2026, mes: 11, prefijo: '2026-11' });
  });
});

describe('cómo se señala', () => {
  const a = M.analizar(leido(), { prefijo: '2026-11' });
  const marca = M.estiloFila(a);

  test('el renglón corregido va en ámbar, la celda corregida resaltada y con nota', () => {
    const m = marca(a.filas[0]);
    expect(m.relleno).toBe('FFFFF2CC');
    expect([...m.celdas]).toEqual(['TOTAL PAX']);
    expect(m.nota).toMatch(/Cierre del 28\/11\/2026: TOTAL PAX 150 → 152 · aplicada en el cierre del 30\/11\/2026/);
  });

  test('una corrección de kilos resalta las columnas de kilos de la hoja Carga', () => {
    expect([...marca(a.filas[1]).celdas]).toEqual(['IMPORTACIÓN', 'KGS CARGA LLEGADA NLU', 'EXPORTACIÓN', 'KG. DE CARGA SALIDA NLU']);
  });

  test('la carga mixta va en verde y dice que no cuenta operación', () => {
    const m = marca(a.mixta[0]);
    expect(m.relleno).toBe('FFE2EFDA');
    expect(m.nota).toMatch(/no operación/);
  });

  test('un renglón sin corrección no lleva marca', () => {
    expect(marca({ id: 99 })).toBeNull();
  });

  test('el aviso dice qué cierre se corrigió, el vuelo, el campo y dónde se aplicó', () => {
    const aviso = M.avisoCorrecciones(a);
    expect(aviso).toMatch(/Hubo correcciones a cierres anteriores/);
    expect(aviso).toMatch(/• Cierre del 28\/11\/2026: 1 corrección\(es\)\n {3}Y4 Y4 100 \(llegada 28\/11\/2026\): TOTAL PAX 150 → 152, aplicada en el cierre del 30\/11\/2026/);
    expect(aviso).toMatch(/• Cierre del 30\/11\/2026: 1 corrección\(es\)\n {3}ESTAFETA 200 .*, pendiente/);
    expect(M.avisoCorrecciones({ correcciones: [] })).toBe('');
  });
});

describe('el libro', () => {
  class Hoja {
    constructor(name) { this.name = name; this.celdas = new Map(); }
    getCell(r, c) { const k = `${r},${c}`; if (!this.celdas.has(k)) this.celdas.set(k, {}); return this.celdas.get(k); }
    mergeCells() {}
    getColumn() { return {}; }
    getRow() { return {}; }
    textos() { return [...this.celdas.values()].map(c => c.value); }
  }
  class Libro {
    constructor() { this.worksheets = []; }
    addWorksheet(nombre) { const h = new Hoja(nombre); this.worksheets.push(h); return h; }
  }

  test('Pasajeros y Carga con el formato de Exportar Excel (todo lo que se le pasa) y Correcciones si hay', async () => {
    const llamadas = [];
    const exportarHoja = jest.fn(async (kind, wb, opts) => { llamadas.push({ kind, opts }); wb.addWorksheet(opts.sheetName); return true; });
    const a = M.analizar(leido(), { prefijo: '2026-11' });
    const wb = await M.armarLibro({ Workbook: Libro }, a, { exportarHoja, mes: 'noviembre 2026' });
    expect(wb.worksheets.map(h => h.name)).toEqual(['Pasajeros', 'Carga', 'Correcciones']);
    expect(llamadas.map(l => [l.kind, l.opts.soloRecibidos, l.opts.sinHojaInformativos, l.opts.sinReleer, typeof l.opts.estiloFila]))
      .toEqual([['pax', false, true, true, 'function'], ['carga', false, true, true, 'function']]);
    expect(llamadas[0].opts.rows.map(f => f.id ?? 'mixta')).toEqual([1, 5, 'mixta']);
    expect(wb.worksheets[2].textos()).toEqual(expect.arrayContaining(['28/11/2026', '30/11/2026', 'Pendiente (próximo cierre)', 'TOTAL PAX', '150', '152']));
  });

  test('sin correcciones, sólo las dos hojas', async () => {
    const exportarHoja = async (kind, wb, opts) => { wb.addWorksheet(opts.sheetName); return true; };
    const sin = { ...leido(), ajustes: [] };
    const wb = await M.armarLibro({ Workbook: Libro }, M.analizar(sin, { prefijo: '2026-11' }), { exportarHoja, mes: 'noviembre 2026' });
    expect(wb.worksheets.map(h => h.name)).toEqual(['Pasajeros', 'Carga']);
  });
});

describe('script.js y index.html', () => {
  test('Exportar Excel aplica la marca de cada renglón (relleno, celda resaltada y nota)', () => {
    expect(js).toMatch(/const marca = typeof opts\.estiloFila === 'function' \? opts\.estiloFila\(row\) : null;/);
    expect(js).toMatch(/const resaltar = marca\.celdas && marca\.celdas\.has\(headers\[colNumber - 1\]\);/);
    // La celda de la aerolínea (con color propio) no se pinta de verde ni de ámbar.
    expect(js).toMatch(/const color = resaltar \? \(marca\.colorCelda \|\| 'FFFFC000'\) : \(meta\.fill \? null : marca\.relleno\);/);
    expect(js).toMatch(/if \(colNumber === 1 && marca\.nota\) cell\.note = marca\.nota;/);
  });

  test('el botón "Mes con cierre" va en Exportar Excel y su módulo se carga', () => {
    const menu = html.slice(html.indexOf('aria-labelledby="dropdownExportConci"'));
    const fin = menu.indexOf('</ul>');
    const boton = menu.indexOf('id="btn-conci-export-mes-cierre"');
    expect(boton).toBeGreaterThan(menu.indexOf('id="btn-conci-export-lote-cierre"'));
    expect(boton).toBeLessThan(fin);
    expect(menu.slice(boton, fin)).toMatch(/conciExportMesCierre\(\)/);
    expect(html).toMatch(/<script src="js\/conci-export-mes-cierre\.js\?v=[^"]+" defer><\/script>/);
  });
});
