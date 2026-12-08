/**
 * @jest-environment jsdom
 *
 * Conciliación › Manifiestos › Exportar Excel › Próximo cierre.
 *
 * Descarga sólo los manifiestos que entrarán al próximo Cierre de
 * Subsecretaría, como los contará el SWEAR: el mismo lote que toma el botón
 * del cierre (053), clasificado en carga o pasajeros con la regla del cierre
 * (069), con los ajustes pendientes, y las cifras del día calculadas con las
 * funciones del SWEAR.
 */

const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const leer = archivo => fs.readFileSync(path.join(raiz, 'js', archivo), 'utf8');

// Los reportes del SWEAR, cargados como en la página (sin sus arranques de DOM).
beforeAll(() => {
  const registrar = document.addEventListener.bind(document);
  const espia = jest.spyOn(document, 'addEventListener').mockImplementation((tipo, fn, opciones) => {
    if (tipo !== 'DOMContentLoaded') registrar(tipo, fn, opciones);
  });
  for (const archivo of ['conci-reportes-pasajeros.js', 'conci-carga-catalogo.js',
    'conci-presentacion-carga.js', 'conci-reportes-carga.js']) new Function(leer(archivo))();
  espia.mockRestore();
});

const L = require('../js/conci-export-lote-cierre.js');

const CATALOGO = [
  { id: 1, name: 'Volaris', iata: 'Y4', aliases: ['VOLARIS'], types: ['pasajeros'], active: true },
  { id: 2, name: 'Atlas Air', iata: '5Y', aliases: [], types: ['carga'], active: true },
  { id: 3, name: 'Aeroméxico', iata: 'AM', aliases: [], types: ['pasajeros', 'carga'], active: true },
  { id: 4, name: 'Carga Vieja', iata: 'ZZ', aliases: [], types: ['carga'], active: false }
];

function manifiesto(id, campos) {
  return {
    id, AEROLINEA: 'Y4', '# DE VUELO': '1291', FECHA: '24/11/2026', 'TIPO DE MANIFIESTO': 'LLEGADA',
    'TIPO DE OPERACIÓN': 'Nacional', 'DESTINO / ORIGEN': 'CUN-NLU', 'TOTAL PAX': null,
    'KGS. DE CARGA NACIONAL': null, 'KGS. DE CARGA INTERNACIONAL': null, 'KG DE CARGA TOTAL': null,
    'HR. DE RECEPCIÓN': '24/11/2026 10:00', 'CAPTURÓ': 'Capturista', INFORMATIVO: false,
    cierre_id: null, cierre_es_carga_reportado: null, cierre_aerolinea_reportada: null,
    'CIERRE SUBSECRETARIA': null, cierre_capturado_en: '2026-11-24T20:00:00+00:00',
    ...campos
  };
}

describe('clasificar: carga o pasajeros como lo escribe el cierre (069)', () => {
  test('una aerolínea de pasajeros con kilos y sin pasajeros es carga (Volaris mixta)', () => {
    expect(L.clasificar(manifiesto(1, { 'TOTAL PAX': 0, 'KGS. DE CARGA NACIONAL': 589 }), CATALOGO))
      .toEqual({ esCarga: true, aerolinea: 'Volaris' });
    expect(L.clasificar(manifiesto(1, { 'TOTAL PAX': 173, 'KG DE CARGA TOTAL': 589 }), CATALOGO))
      .toEqual({ esCarga: false, aerolinea: 'Volaris' });
  });

  test('una aerolínea sólo de carga es carga aunque traiga pasajeros', () => {
    expect(L.clasificar(manifiesto(1, { AEROLINEA: '5Y', 'TOTAL PAX': 3 }), CATALOGO).esCarga).toBe(true);
    // Con pasajeros y carga en el catálogo decide la regla de los kilos.
    expect(L.clasificar(manifiesto(1, { AEROLINEA: 'AM', 'TOTAL PAX': 120 }), CATALOGO).esCarga).toBe(false);
  });

  test('la marca de la recarga se respeta en una fila abierta', () => {
    const fila = manifiesto(1, { 'TOTAL PAX': 200, cierre_es_carga_reportado: true, cierre_aerolinea_reportada: ' VOLARIS ' });
    expect(L.clasificar(fila, CATALOGO)).toEqual({ esCarga: true, aerolinea: 'VOLARIS' });
  });

  test('busca por IATA, nombre o alias, sólo en el catálogo activo', () => {
    expect(L.clasificar(manifiesto(1, { AEROLINEA: ' volaris ', 'TOTAL PAX': 10 }), CATALOGO).aerolinea).toBe('Volaris');
    expect(L.clasificar(manifiesto(1, { AEROLINEA: 'ZZ', 'TOTAL PAX': 10 }), CATALOGO))
      .toEqual({ esCarga: false, aerolinea: 'ZZ' });
  });

  test('KG DE CARGA TOTAL en cero cae a nacional + internacional; los números se leen como la base', () => {
    const fila = manifiesto(1, { 'TOTAL PAX': '', 'KG DE CARGA TOTAL': '0', 'KGS. DE CARGA INTERNACIONAL': '1,250 kg' });
    expect(L.clasificar(fila, CATALOGO).esCarga).toBe(true);
    expect(L.numeroSeguro('1,250 kg')).toBe(1250);
    expect(L.numeroSeguro('-')).toBeNull();
    expect(L.numeroSeguro('1.2.3')).toBeNull();
    expect(L.numeroSeguro(null)).toBeNull();
  });
});

/** Cliente de Supabase de mentira: filtra, ordena por id y corta en maxRows. */
function clienteFalso({ tablas, resumenes, maxRows = 1000, mixta }) {
  let rpcs = 0;
  const consultas = [];
  return {
    consultas,
    rpc: jest.fn(async nombre => {
      // La carga mixta del servidor (077): sin la migración, la función no existe.
      if (nombre === 'conciliacion_carga_mixta_pendiente_lista') {
        return mixta ? { data: mixta, error: null } : { data: null, error: { code: 'PGRST202', message: 'no existe' } };
      }
      expect(nombre).toBe('conciliacion_resumen_lote_abierto');
      return { data: resumenes[Math.min(rpcs++, resumenes.length - 1)], error: null };
    }),
    from(tabla) {
      const filtros = [];
      let limite = Infinity;
      const q = {
        select: () => q,
        is: (c, v) => { filtros.push(['is', c, v]); return q; },
        not: (c, op, v) => { filtros.push(['not', c, op, v]); return q; },
        gte: (c, v) => { filtros.push(['gte', c, v]); return q; },
        eq: (c, v) => { filtros.push(['eq', c, v]); return q; },
        gt: (c, v) => { filtros.push(['gt', c, v]); return q; },
        order: () => q,
        limit: n => { limite = n; return q; },
        then(resolver, rechazar) {
          consultas.push({ tabla, filtros: filtros.map(f => f.join(' ')) });
          const filas = (tablas[tabla] || []).filter(f => filtros.every(([op, c, a]) => {
            if (op === 'is') return f[c] === null || f[c] === undefined;
            if (op === 'not') return f[c] !== null && f[c] !== undefined;
            if (op === 'gte') return String(f[c]) >= String(a);
            if (op === 'eq') return f[c] === a;
            return f[c] > a;
          })).sort((x, y) => x.id - y.id).slice(0, Math.min(limite, maxRows));
          return Promise.resolve({ data: filas, error: null }).then(resolver, rechazar);
        }
      };
      return q;
    }
  };
}

const BASELINE = '2026-10-22T00:00:00+00:00';
const resumen = (total, ajustes = 0) => ({
  baseline_en: BASELINE, total_manifiestos: total, ajustes_pendientes: ajustes, siguiente_fecha_corte: '2026-11-25'
});

describe('leerLote: el mismo lote que toma el botón del cierre', () => {
  const tablas = {
    'Conciliación Manifiestos': [
      manifiesto(1), manifiesto(2), manifiesto(3), manifiesto(4), manifiesto(5),
      manifiesto(6, { cierre_id: 9 }),                                     // ya cerrado
      manifiesto(7, { cierre_capturado_en: null }),                        // legacy
      manifiesto(8, { cierre_capturado_en: '2026-10-01T00:00:00+00:00' }) // antes del baseline
    ],
    conciliacion_ajustes: [
      { id: 1, estado: 'pendiente', cierre_aplicacion_id: null },
      { id: 2, estado: 'aplicado', cierre_aplicacion_id: 4 }
    ],
    conciliacion_catalogo_aerolineas: CATALOGO
  };

  test('trae sólo lo abierto desde el baseline, aunque la API corte en menos filas por página', async () => {
    const client = clienteFalso({ tablas, resumenes: [resumen(5, 1)], maxRows: 2 });
    const leido = await L.leerLote(client);
    expect(leido.filas.map(f => f.id)).toEqual([1, 2, 3, 4, 5]);
    expect(leido.ajustes.map(a => a.id)).toEqual([1]);
    expect(leido.catalogo.map(c => c.id)).toEqual([1, 2, 3]);
    expect(leido.fechaCorte).toBe('2026-11-25');
    const filtros = client.consultas.find(c => c.tabla === 'Conciliación Manifiestos').filtros;
    expect(filtros).toEqual(expect.arrayContaining(['is cierre_id ', 'not cierre_capturado_en is ', `gte cierre_capturado_en ${BASELINE}`]));
  });

  test('si no cuadra con el servidor, vuelve a leer y, si sigue sin cuadrar, no entrega nada', async () => {
    const client = clienteFalso({ tablas, resumenes: [resumen(6, 1)] });
    await expect(L.leerLote(client)).rejects.toThrow(/reporta 6 manifiestos en el lote y se leyeron 5/);
    expect(client.rpc).toHaveBeenCalledTimes(6);   // antes y después, tres veces
  });

  test('si el lote cambia a media lectura, la segunda vuelta ya cuadra', async () => {
    const client = clienteFalso({ tablas, resumenes: [resumen(4, 1), resumen(5, 1), resumen(5, 1)] });
    const leido = await L.leerLote(client);
    expect(leido.filas).toHaveLength(5);
  });
});

// El lote de un día, con lo que suele confundir.
const LOTE = [
  manifiesto(101, { 'TOTAL PAX': 173 }),                                                   // Volaris pasajeros
  manifiesto(102, { 'TOTAL PAX': 0, 'KGS. DE CARGA NACIONAL': 589 }),                       // Volaris carga: kilos sí, operación no
  manifiesto(103, { AEROLINEA: '5Y', '# DE VUELO': '8000', 'TIPO DE MANIFIESTO': 'SALIDA',
    'TIPO DE OPERACIÓN': 'Internacional', 'DESTINO / ORIGEN': 'NLU-CVG', 'KGS. DE CARGA INTERNACIONAL': 44220 }),
  manifiesto(104, { AEROLINEA: 'AM', '# DE VUELO': '400', 'TIPO DE MANIFIESTO': 'SALIDA',
    'TIPO DE OPERACIÓN': 'J', 'DESTINO / ORIGEN': 'NLU-LAX', 'TOTAL PAX': 120 }),           // el SWEAR lo cuenta nacional
  manifiesto(105, { '# DE VUELO': '3533', 'TIPO DE MANIFIESTO': 'SALIDA', 'TIPO DE OPERACIÓN': 'Internacional',
    'DESTINO / ORIGEN': 'NLU-ORD', 'TOTAL PAX': 154 }),
  manifiesto(106, { '# DE VUELO': '1', 'TOTAL PAX': 50, INFORMATIVO: true }),               // se cierra, no suma
  manifiesto(107, { '# DE VUELO': '2', 'TIPO DE MANIFIESTO': '', 'TOTAL PAX': 30 }),         // sin llegada ni salida
  manifiesto(108, { AEROLINEA: 'XN', '# DE VUELO': 'XN 1943', FECHA: '23/11/2026', 'DESTINO / ORIGEN': 'ACA-NLU',
    'TOTAL PAX': null, 'HR. DE RECEPCIÓN': null }),                                         // fila creada al tocar una celda
  manifiesto(109, { AEROLINEA: 'XN', '# DE VUELO': '1943', FECHA: '2026-11-23', 'DESTINO / ORIGEN': 'ACA-NLU-CPE',
    'TOTAL PAX': 40 }),
  manifiesto(110, { '# DE VUELO': '7113', 'TOTAL PAX': 0, 'KG DE CARGA TOTAL': 1000,
    cierre_es_carga_reportado: true, cierre_aerolinea_reportada: 'VOLARIS' })               // marca de la recarga
];
const AJUSTE = {
  id: 7, manifiesto_id: 55, campo: 'TOTAL PAX', valor_anterior: '100', valor_nuevo: '130', estado: 'pendiente',
  datos_antes: { ...manifiesto(55, { 'TOTAL PAX': 100, cierre_id: 3, cierre_es_carga_reportado: false }), 'CIERRE SUBSECRETARIA': '20/11/2026' },
  datos_despues: { ...manifiesto(55, { 'TOTAL PAX': 130, cierre_id: 3, cierre_es_carga_reportado: false }), 'CIERRE SUBSECRETARIA': '20/11/2026' }
};
const rutaOperacion = f => {
  const ruta = String(f['DESTINO / ORIGEN'] || '');
  return /LAX|ORD|CVG/.test(ruta) ? 'Internacional' : (ruta ? 'Nacional' : '');
};
const analizar = () => L.analizar({ filas: LOTE, ajustes: [AJUSTE], catalogo: CATALOGO, fechaCorte: '2026-11-25' },
  { P: window.conciReportesPasajeros, C: window.conciReportesCarga, rutaOperacion });

describe('analizar: lo que contará el SWEAR del día del cierre', () => {
  test('las cifras salen de las funciones del SWEAR, con el ajuste y sin lo que no suma', () => {
    const a = analizar();
    expect(a.cifras.pax).toEqual({ total: 517, nacional: 363, internacional: 154 });   // 173+120+0+40+30 | 154
    expect(a.cifras.opsPax).toEqual({ total: 5, nacional: 4, internacional: 1 });      // el ajuste: −1 +1
    expect(a.cifras.kilos).toEqual({ total: 45809, nacional: 1589, internacional: 44220 });
    expect(a.cifras.opsCarga).toEqual({ total: 1, nacional: 0, internacional: 1 });   // Volaris no es operación de carga
    expect(a.cifras.toneladas).toEqual({ total: 46, nacional: 2, internacional: 44 });
  });

  test('con la 077 la carga mixta es la del servidor: suma kilos nacionales e internacionales, nunca operación', () => {
    const mixtaServidor = [
      { manifiesto_id: 900, kg_nacional: 0, kg_internacional: 2000,
        datos: { id: 900, AEROLINEA: '5Y', '# DE VUELO': '9', 'TIPO DE MANIFIESTO': 'LLEGADA', 'TIPO DE OPERACIÓN': 'Internacional',
          FECHA: '29/11/2026', 'TOTAL PAX': 0, cierre_es_carga_reportado: true } },
      { manifiesto_id: 901, kg_nacional: 1206, kg_internacional: 0,
        datos: { id: 901, AEROLINEA: 'XN', '# DE VUELO': '1204', 'TIPO DE MANIFIESTO': 'SALIDA', 'TIPO DE OPERACIÓN': 'Nacional',
          FECHA: '29/11/2026', 'TOTAL PAX': 0, cierre_es_carga_reportado: true } }
    ];
    const a = L.analizar({ filas: LOTE, ajustes: [AJUSTE], catalogo: CATALOGO, fechaCorte: '2026-11-25', mixtaServidor },
      { P: window.conciReportesPasajeros, C: window.conciReportesCarga, rutaOperacion });
    expect(a.cargaMixta.map(f => [f._uid.slice(-3), f['CIERRE SUBSECRETARIA'], f._carga_mixta])).toEqual([
      ['900', '25/11/2026', true], ['901', '25/11/2026', true]
    ]);
    expect(a.cifras.kilos).toEqual({ total: 45809 + 3206, nacional: 1589 + 1206, internacional: 44220 + 2000 });
    expect(a.cifras.opsCarga).toEqual({ total: 1, nacional: 0, internacional: 1 });
    expect(a.cifras.pax).toEqual({ total: 517, nacional: 363, internacional: 154 });
  });

  test('leerLote trae la carga mixta del servidor si la 077 está; sin ella, null', async () => {
    const tablas = { 'Conciliación Manifiestos': LOTE.map(f => ({ ...f, cierre_id: null, cierre_capturado_en: BASELINE })),
      conciliacion_ajustes: [], conciliacion_catalogo_aerolineas: CATALOGO };
    const lista = [{ manifiesto_id: 1, kg_nacional: 5, kg_internacional: 0, datos: {} }];
    const con = await L.leerLote(clienteFalso({ tablas, resumenes: [resumen(LOTE.length)], mixta: lista }));
    expect(con.mixtaServidor).toEqual(lista);
    const sin = await L.leerLote(clienteFalso({ tablas, resumenes: [resumen(LOTE.length)] }));
    expect(sin.mixtaServidor).toBeNull();
  });

  test('cada manifiesto del lote va a una hoja o a la lista de los que no suman, ni más ni menos', () => {
    const a = analizar();
    expect(a.totalLote).toBe(LOTE.length);
    expect(a.cuentan.map(f => f.id)).toEqual([101, 102, 103, 104, 105, 108, 109, 110]);
    expect(a.noCuentan.map(n => [n.fila.id, n.motivo])).toEqual([
      [106, 'INFORMATIVO: se cierra, pero no suma'],
      [107, 'TIPO DE MANIFIESTO sin LLEGADA ni SALIDA: no suma']
    ]);
    expect(a.pasajeros + a.carga + a.noCuentan.length).toBe(a.totalLote);
    expect(a.cuentan.filter(f => f.cierre_es_carga_reportado).map(f => f.id)).toEqual([102, 103, 110]);
    expect(a.cuentan.every(f => f['CIERRE SUBSECRETARIA'] === '25/11/2026')).toBe(true);
    expect(a.mixtas).toBe(2);
  });

  test('avisa lo que conviene revisar antes de cerrar', () => {
    const avisos = analizar().revisar.map(r => `${r.fila.id} ${r.motivo}`);
    expect(avisos).toEqual([
      '104 TIPO DE OPERACIÓN «J»: el SWEAR lo cuenta nacional; la ruta indica internacional',
      '108 Sin HR. DE RECEPCIÓN, sin pasajeros ni kilos: ¿es una captura real?',
      '108 Mismo vuelo, fecha y sentido más de una vez en el lote (ids 108, 109)',
      '109 Mismo vuelo, fecha y sentido más de una vez en el lote (ids 108, 109)'
    ]);
  });
});

describe('la foto del cierre (078): el Excel es lo que trae la foto', () => {
  const FOTO = {
    foto_id: 'f-1', tipo: 'ambos', instante: '2026-12-07T17:05:00Z', expira_en: '2026-12-07T17:55:00Z', fecha_corte: '2026-12-07',
    filas: [
      manifiesto(1, { 'TOTAL PAX': 150, cierre_es_carga_reportado: false, cierre_aerolinea_reportada: 'Volaris' }),
      manifiesto(2, { AEROLINEA: '5Y', 'TIPO DE OPERACIÓN': 'Internacional', 'KG DE CARGA TOTAL': '9000',
        cierre_es_carga_reportado: true, cierre_aerolinea_reportada: 'Atlas Air' }),
      // El servidor dice pasajeros: manda aunque sin catálogo parecería carga.
      manifiesto(3, { 'TOTAL PAX': 0, 'KG DE CARGA TOTAL': '50', cierre_es_carga_reportado: false, cierre_aerolinea_reportada: 'Volaris' })
    ],
    ajustes: [],
    mixta: [{ manifiesto_id: 1, kg_nacional: 300, kg_internacional: 0,
      datos: manifiesto(1, { 'TOTAL PAX': 0, cierre_es_carga_reportado: true, cierre_aerolinea_reportada: 'Volaris' }) }]
  };

  test('las filas, la clasificación del servidor y la carga mixta de la foto, con la fecha del corte', () => {
    const a = L.analizarFoto(FOTO, { P: window.conciReportesPasajeros, C: window.conciReportesCarga });
    expect(a.fechaCorte).toBe('2026-12-07');
    expect(a.totalLote).toBe(3);
    expect(a.cuentan.filter(f => f.cierre_es_carga_reportado).map(f => f.id)).toEqual([2]);
    expect(a.cuentan.filter(f => !f.cierre_es_carga_reportado).map(f => f.id)).toEqual([1, 3]);
    expect(a.cargaMixta.map(f => [f._uid.slice(-1), f['CIERRE SUBSECRETARIA']])).toEqual([['1', '07/12/2026']]);
    expect(a.cifras.kilos).toEqual({ total: 9300, nacional: 300, internacional: 9000 });
    expect(a.cifras.opsCarga.total).toBe(1);
    expect(a.cifras.pax.total).toBe(150);
  });

  test('el Resumen dice que es la foto y no "lo que se capture después también entrará"', async () => {
    const exportarHoja = jest.fn(async (kind, wb, opts) => { wb.addWorksheet(opts.sheetName); return true; });
    const a = L.analizarFoto(FOTO, { P: window.conciReportesPasajeros, C: window.conciReportesCarga });
    const wb = await L.armarLibro({ Workbook: Libro }, a, {
      exportarHoja, generado: '07/12/2026 11:10', titulo: 'Cierre de Subsecretaría de pasajeros y carga: 07/12/2026', nota: 'Foto de las 11:05.'
    });
    const textos = wb.worksheets[0].textos();
    expect(textos).toEqual(expect.arrayContaining(['Cierre de Subsecretaría de pasajeros y carga: 07/12/2026', 'Foto de las 11:05.']));
    expect(textos.some(t => /también entrará/.test(String(t)))).toBe(false);
  });

  test('descargarFoto guarda el archivo con el tipo, la fecha y la hora de la foto', async () => {
    const guardados = [];
    window.ExcelJS = { Workbook: class extends Libro { constructor() { super(); this.xlsx = { writeBuffer: async () => new Uint8Array(1) }; } } };
    window.saveAs = (blob, nombre) => guardados.push(nombre);
    window.conciExportExcel = jest.fn(async (kind, wb, opts) => { wb.addWorksheet(opts.sheetName); return true; });
    try {
      expect(await L.descargarFoto(FOTO)).toBe(true);
      const hora = new Date(FOTO.instante);
      const hhmm = String(hora.getHours()).padStart(2, '0') + String(hora.getMinutes()).padStart(2, '0');
      expect(guardados).toEqual([`Cierre_Subsecretaria_Pasajeros_y_Carga_07-12-2026_lista_${hhmm}.xlsx`]);
    } finally {
      delete window.ExcelJS; delete window.saveAs; delete window.conciExportExcel;
    }
  });
});

/** ExcelJS de mentira: sólo lo que usa el módulo. */
class Hoja {
  constructor(name) { this.name = name; this.celdas = new Map(); }
  getCell(r, c) { const k = `${r},${c}`; if (!this.celdas.has(k)) this.celdas.set(k, {}); return this.celdas.get(k); }
  mergeCells() {}
  getColumn() { return {}; }
  renglon(etiqueta) {
    for (const [k, v] of this.celdas) {
      if (v.value !== etiqueta) continue;
      const [r] = k.split(',').map(Number);
      return [2, 3, 4].map(c => this.getCell(r, c).value);
    }
    return null;
  }
  textos() { return [...this.celdas.values()].map(c => c.value); }
}
class Libro {
  constructor() { this.worksheets = []; }
  addWorksheet(nombre) { const h = new Hoja(nombre); this.worksheets.push(h); return h; }
}

describe('armarLibro', () => {
  test('Resumen, Pasajeros y Carga con el formato de Exportar Excel, y Ajustes', async () => {
    const llamadas = [];
    const exportarHoja = jest.fn(async (kind, wb, opts) => { llamadas.push({ kind, opts }); wb.addWorksheet(opts.sheetName); return true; });
    const wb = await L.armarLibro({ Workbook: Libro }, analizar(), { exportarHoja, generado: '25/11/2026 18:00' });

    expect(wb.worksheets.map(h => h.name)).toEqual(['Resumen', 'Pasajeros', 'Carga', 'Ajustes']);
    expect(llamadas.map(l => [l.kind, l.opts.sheetName, l.opts.soloRecibidos, l.opts.sinHojaInformativos]))
      .toEqual([['pax', 'Pasajeros', false, true], ['carga', 'Carga', false, true]]);
    const filas = llamadas[0].opts.rows;
    expect(filas.map(f => f.id)).toEqual([101, 102, 103, 104, 105, 108, 109, 110]);
    expect(filas.find(f => f.id === 104)['TIPO DE OPERACIÓN']).toBe('Nacional');
    expect(filas.find(f => f.id === 102).cierre_es_carga_reportado).toBe(true);

    const resumen = wb.worksheets[0];
    expect(resumen.renglon('a. Pasajeros')).toEqual([517, 363, 154]);
    expect(resumen.renglon('d. Operaciones')).toEqual([1, 0, 1]);
    expect(resumen.textos()).toEqual(expect.arrayContaining([
      'Próximo Cierre de Subsecretaría: 25/11/2026', 'INFORMATIVO: se cierra, pero no suma', 107, 108]));
    const ajustes = wb.worksheets[3].textos();
    expect(ajustes).toEqual(expect.arrayContaining(['− como se reportó', '+ corregido', 100, 130, '100 → 130']));
  });
});

describe('las hojas salen de la misma ruta que Exportar Excel (script.js)', () => {
  const vm = require('vm');
  const js = fs.readFileSync(path.join(raiz, 'script.js'), 'utf8').replace(/\r\n/g, '\n');
  const extraer = (inicio, fin) => {
    const a = js.indexOf(inicio);
    const b = js.indexOf(fin, a + inicio.length);
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    return js.slice(a, b);
  };

  test('toma las filas que se le pasan, todas (no sólo las recibidas), sin hoja de informativos', () => {
    const exportar = extraer('async function _conciExportToExcel(kind, targetWb, opts = {})', 'window.conciExportExcel = _conciExportToExcel;');
    expect(exportar).toMatch(/\(targetWb && Array\.isArray\(opts\.rows\)\) \? opts\.rows : _conciGetExportRows\(\)/);
    expect(exportar).toMatch(/const soloRecibidos = opts\.soloRecibidos \?\? !!targetWb;/);
    expect(exportar).toMatch(/opts\.sinHojaInformativos/);
    expect(exportar).toMatch(/_conciRowIsCargo\(r, optypeCol, airlineCol\) === isCarga/);
    expect(exportar).toMatch(/wb\.addWorksheet\(\(targetWb && opts\.sheetName\) \|\| sheetLabel,/);
    expect(exportar).toMatch(/if \(targetWb\) return true;/);
  });

  test('separa carga y pasajeros con la marca que les pone el cierre, no con el catálogo', () => {
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(extraer('function _conciRowIsCargo(', '// Convierte un movimiento del itinerario'), ctx);
    const [volarisCarga, volarisPax] = analizar().cuentan.filter(f => [102, 101].includes(f.id)).sort((x, y) => y.id - x.id);
    expect(ctx._conciRowIsCargo(volarisCarga, 'TIPO DE OPERACIÓN', 'AEROLINEA')).toBe(true);
    expect(ctx._conciRowIsCargo(volarisPax, 'TIPO DE OPERACIÓN', 'AEROLINEA')).toBe(false);
  });
});

describe('Editar cerrado (079): ampliar el cierre de hoy', () => {
  const hora = h => `2026-12-07T${h}:00.000000+00:00`;
  const pax = (id, capturado, n, extra = {}) => manifiesto(id, {
    FECHA: '07/12/2026', 'TOTAL PAX': n, cierre_capturado_en: hora(capturado),
    cierre_es_carga_reportado: false, cierre_aerolinea_reportada: 'Volaris', ...extra
  });
  // Pendiente: ids fuera de orden a propósito; el orden es el de captura.
  const FOTO = {
    foto_id: 'e-1', modo: 'ampliacion', tipo: 'pasajeros', fecha_corte: '2026-12-07',
    instante: '2026-12-07T22:00:00Z', expira_en: new Date(Date.now() + 50 * 60000).toISOString(),
    filas: [pax(40, '19:00', 100), pax(10, '18:00', 100), pax(30, '18:30', 100), pax(20, '20:00', 100)],
    ajustes: [], mixta: [],
    cerrados: { pasajeros: { cierre: { id: 7, fecha_corte: '2026-12-07' },
      filas: [pax(1, '10:00', 60, { cierre_id: 7 }), pax(2, '11:00', 40, { cierre_id: 7 })], ajustes: [], mixta: [] } }
  };
  const opciones = () => ({ P: window.conciReportesPasajeros, C: window.conciReportesCarga });

  test('el orden de la lista es el de captura, como lo exige el servidor', () => {
    expect(L.ordenLista(FOTO, 'pasajeros').map(i => i.id)).toEqual([10, 30, 40, 20]);
  });

  test('hasta una cantidad: los primeros en orden hasta acercarse al total pedido (empate: los menos)', () => {
    expect(L.cuantosHasta([{ valor: 100 }, { valor: 100 }, { valor: 100 }], 250)).toBe(2);
    expect(L.cuantosHasta([{ valor: 100 }, { valor: 100 }, { valor: 100 }], 260)).toBe(3);
    expect(L.cuantosHasta([{ valor: 100 }], -5)).toBe(0);
    // Ya cerrado 100 + pedir 350 en total → faltan 250 → entran 2 (10 y 30).
    const s = L.seleccionAmpliacion(FOTO, { pasajeros: 350 }, { pasajeros: 100 });
    expect(s.seleccion).toEqual({ pasajeros: { manifiestos: [10, 30], objetivo: { pasajeros: 350 } } });
    expect(L.seleccionAmpliacion(FOTO, null, { pasajeros: 100 }).seleccion).toBeNull();
  });

  test('ya cerrado, nuevo y total con las cifras del SWEAR', () => {
    const todo = L.analizarAmpliacion(FOTO, null, opciones());
    expect([todo.cerrado.cifras.pax.total, todo.nuevo.cifras.pax.total, todo.total.cifras.pax.total]).toEqual([100, 400, 500]);
    expect([todo.cerrado.cifras.opsPax.total, todo.nuevo.cifras.opsPax.total, todo.total.cifras.opsPax.total]).toEqual([2, 4, 6]);
    const parte = L.analizarAmpliacion(FOTO, { pasajeros: 350 }, opciones());
    expect([parte.nuevo.cifras.pax.total, parte.total.cifras.pax.total]).toEqual([200, 300]);
    expect(parte.nuevo.cuentan.map(f => f.id)).toEqual([10, 30]);
  });

  test('sin nada nuevo: Nuevo en 0 aunque el día tenga oficio, y no hay cantidad que elegir', () => {
    // Con los saldos de la página: el 07/12 lleva el SWEAR enviado (26,072 pax).
    new Function(leer('conci-saldos-oficio.js'))();
    try {
      expect(window.ConciSaldosOficio.vigente('2026-12-07').fecha).toBe('2026-12-07');
      const vacia = { ...FOTO, filas: [], ajustes: [], mixta: [] };
      const r = L.analizarAmpliacion(vacia, null, opciones());
      expect(r.cerrado.cifras.pax.total).toBe(26072);
      expect(r.nuevo.cifras.pax.total).toBe(0);
      expect(r.nuevo.cifras.opsPax.total).toBe(0);
      expect(r.total.cifras.pax.total).toBe(26072);
      // Con algo nuevo, el total es lo enviado más lo nuevo.
      const con = L.analizarAmpliacion(FOTO, null, opciones());
      expect([con.nuevo.cifras.pax.total, con.total.cifras.pax.total]).toEqual([400, 26472]);
    } finally {
      delete window.ConciSaldosOficio;
    }
    const vacia = { ...FOTO, filas: [], ajustes: [], mixta: [] };
    expect(L.hayPendienteAmpliacion(vacia)).toBe(false);
    expect(L.hayPendienteAmpliacion(FOTO)).toBe(true);
  });

  test('el Excel trae ya cerrado | nuevo | total y las hojas de cada parte', async () => {
    const exportarHoja = jest.fn(async (kind, wb, opts) => { wb.addWorksheet(opts.sheetName); return true; });
    const r = L.analizarAmpliacion(FOTO, { pasajeros: 350 }, opciones());
    const wb = await L.armarLibroAmpliacion({ Workbook: Libro }, r, { exportarHoja, titulo: 'Editar', notas: ['nota'] });
    expect(wb.worksheets.map(h => h.name)).toEqual(['Resumen', 'Nuevo - Pasajeros', 'Ya cerrado - Pasajeros']);
    expect(wb.worksheets[0].renglon('Pasajeros')).toEqual([100, 200, 300]);
    expect(wb.worksheets[0].renglon('Operaciones de pasajeros')).toEqual([2, 2, 4]);
  });

  test('en el modal: Editar cierre de hoy, hasta una cantidad, motivo y la selección al servidor', async () => {
    const esperar = () => new Promise(r => setTimeout(r, 0));
    document.body.innerHTML = '';
    window._conciCurrentUserRole = () => 'admin';
    window._conciCanCurrentUserEdit = () => true;
    window.dataManager = { permissions: {} };
    window.sessionStorage.setItem('currentUser', 'usuario@aifa.test');
    window.bootstrap = undefined;
    window.loadConciliacionManifiestos = jest.fn();
    const llamadas = [];
    const respuestas = {
      conciliacion_resumen_lote_abierto: { data: { total_manifiestos: 4, por_tipo: {
        pasajeros: { total_manifiestos: 4, cierre_de_hoy_realizado: true, siguiente_fecha_corte: '2026-12-08',
          ultimo_cierre: { fecha_corte: '2026-12-07', cerrado_por_nombre: 'Jefa', cerrado_en: '2026-12-07T18:00:00Z' } },
        carga: { total_manifiestos: 0, cierre_de_hoy_realizado: false, siguiente_fecha_corte: '2026-12-07' } } }, error: null },
      conciliacion_ampliacion_tomar_lista: { data: FOTO, error: null },
      conciliacion_ampliar_cierre: { data: { fecha_corte: '2026-12-07', cierres: [{ tipo: 'pasajeros', vacio: false, total_manifiestos: 2 }] }, error: null }
    };
    window.supabaseClient = {
      auth: { signInWithPassword: jest.fn(async () => ({ error: null })) },
      rpc: jest.fn(async (nombre, params) => { llamadas.push({ nombre, params }); return respuestas[nombre] || { data: null, error: null }; })
    };
    new Function(fs.readFileSync(path.join(raiz, 'js', 'conci-cierre-subsecretaria.js'), 'utf8'))();
    window.conciCierreSubsecretaria.abrirModalCierre();
    await esperar(); await esperar();
    const modal = document.getElementById('modal-conci-cierre-subsecretaria');
    const editarBtn = modal.querySelector('#conci-cierre-editar-btn');
    expect(editarBtn.classList.contains('d-none')).toBe(false);
    editarBtn.click();
    expect(modal.querySelector('[data-editar-tipo="pasajeros"]').disabled).toBe(false);
    expect(modal.querySelector('[data-editar-tipo="carga"]').disabled).toBe(true);
    expect(modal.querySelector('[data-editar-tipo="ambos"]').disabled).toBe(true);
    modal.querySelector('[data-editar-tipo="pasajeros"]').click();
    await esperar(); await esperar(); await esperar();
    expect(llamadas.filter(l => l.nombre === 'conciliacion_ampliacion_tomar_lista').map(l => l.params)).toEqual([{ p_tipo: 'pasajeros' }]);

    const lista = modal.querySelector('#conci-cierre-editar-lista');
    const celdas = () => [...lista.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(td => td.textContent.trim()));
    expect(celdas()[0]).toEqual(['Pasajeros', '100', '400', '500']);
    const continuar = modal.querySelector('#conci-cierre-continuar');
    expect(continuar.disabled).toBe(true);   // falta el motivo

    lista.querySelector('#conci-editar-cantidad').checked = true;
    lista.querySelector('#conci-editar-cantidad').dispatchEvent(new window.Event('change', { bubbles: true }));
    lista.querySelector('#conci-editar-obj-pasajeros').value = '350';
    lista.querySelector('#conci-editar-obj-pasajeros').dispatchEvent(new window.Event('input', { bubbles: true }));
    expect(celdas()[0]).toEqual(['Pasajeros', '100', '200', '300']);
    expect(lista.querySelector('#conci-editar-ops-pasajeros').value).toBe('4');
    expect(lista.querySelector('#conci-editar-ayuda').textContent).toMatch(/entran 2 de 4 en orden de captura/);

    lista.querySelector('#conci-editar-motivo').value = 'Vuelos capturados tarde';
    lista.querySelector('#conci-editar-motivo').dispatchEvent(new window.Event('input', { bubbles: true }));
    expect(continuar.disabled).toBe(false);
    continuar.click();
    expect(modal.querySelector('#conci-cierre-aviso-confirmar').textContent).toMatch(/edición del Cierre de Subsecretaría de hoy/);
    modal.querySelector('#conci-cierre-password').value = 'x';
    modal.querySelector('#conci-cierre-confirmar').click();
    await esperar(); await esperar();
    const ampliar = llamadas.filter(l => l.nombre === 'conciliacion_ampliar_cierre');
    expect(ampliar.map(l => l.params)).toEqual([{
      p_foto: 'e-1', p_motivo: 'Vuelos capturados tarde',
      p_seleccion: { pasajeros: { manifiestos: [10, 30], objetivo: { pasajeros: 350 } } }
    }]);
    expect(llamadas.some(l => /cerrar_subsecretaria/.test(l.nombre))).toBe(false);
    expect(modal.querySelector('#conci-cierre-resultado').textContent).toMatch(/Cierre de hoy editado[\s\S]*Pasajeros:\s*2 manifiesto\(s\) agregado\(s\)[\s\S]*registro del cierre anterior y del editado/);
  });

  test('el botón "Editar cierre de hoy" va entre Cierre de Subsecretaría y Corregir cerrado, y abre directo en editar', async () => {
    const i = id => html.indexOf(`id="${id}"`);
    expect(i('btn-conci-editar-cierre')).toBeGreaterThan(i('btn-conci-cierre-subsecretaria'));
    expect(i('btn-conci-editar-cierre')).toBeLessThan(i('btn-conci-corregir-cerrado'));
    // Mismo módulo cargado en la prueba anterior: abre en la elección del cierre a editar.
    window.conciCierreSubsecretaria.abrirModalCierre({ editar: true });
    await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
    const modal = document.getElementById('modal-conci-cierre-subsecretaria');
    expect(modal.querySelector('#conci-cierre-paso-0').classList.contains('d-none')).toBe(true);
    expect(modal.querySelector('#conci-cierre-editar-0').classList.contains('d-none')).toBe(false);
    expect(modal.querySelector('[data-editar-tipo="pasajeros"]').disabled).toBe(false);
    expect(modal.querySelector('#conci-cierre-regresar').classList.contains('d-none')).toBe(false);
  });

  test('migración 079: sólo el cierre de hoy, orden de captura sin saltos, motivo y registro', () => {
    const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/079_editar_cierre_ampliar.sql'), 'utf8').replace(/\r\n/g, '\n');
    expect(sql).toMatch(/WHERE c\.fecha_corte = v_hoy AND c\.tipo = v_tipo/);
    expect(sql).toMatch(/row_number\(\) OVER \(PARTITION BY tipo ORDER BY capturado, clase, id\)/);
    expect(sql).toMatch(/IF v_n_sel > 0 AND v_max <> v_n_sel THEN/);
    expect(sql).toMatch(/IF length\(p_motivo\) < 5 THEN/);
    expect(sql).toMatch(/cierre_anterior, cierre_editado/);
    expect(sql.match(/PERFORM public\._conci_lock_contabilidad\(\);/g)).toHaveLength(2);
  });
});

describe('index.html', () => {
  test('el botón va en Exportar Excel, debajo de Carga, en su propio apartado', () => {
    const menu = html.slice(html.indexOf('aria-labelledby="dropdownExportConci"'));
    const fin = menu.indexOf('</ul>');
    const carga = menu.indexOf("conciExportExcel('carga')");
    const boton = menu.indexOf('id="btn-conci-export-lote-cierre"');
    expect(carga).toBeGreaterThan(0);
    expect(boton).toBeGreaterThan(carga);
    expect(boton).toBeLessThan(fin);
    expect(menu.slice(carga, boton)).toMatch(/Cierre de Subsecretaría/);
    expect(menu.slice(boton, fin)).toMatch(/conciExportLoteCierre\(\)/);
  });

  test('el módulo se carga después de los reportes del SWEAR', () => {
    const modulo = html.indexOf('src="js/conci-export-lote-cierre.js');
    expect(modulo).toBeGreaterThan(html.indexOf('src="js/conci-reportes-pasajeros.js'));
    expect(modulo).toBeGreaterThan(html.indexOf('src="js/conci-reportes-carga.js'));
  });
});
