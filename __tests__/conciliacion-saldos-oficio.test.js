/**
 * @jest-environment jsdom
 *
 * Oficios a la Subsecretaría y mensaje del SWEAR: los acumulados como los del
 * oficio oficial, y que todo cuadre desde el 01/10/2026.
 *
 * Caso real (06/10/2026): el mensaje de la app decía año 1,424,218 pasajeros
 * (la base no tiene enero a julio de 2026 ni los años anteriores), carga del
 * mes 7,541 t / 331 ops y del día 39 ops; el oficial, 5,759,386 pasajeros,
 * 7,536 t / 251 ops y 38 ops. El oficial:
 *   · lleva cada acumulado como suma corrida (el de ayer más el dato del día),
 *     con las toneladas del día ya en enteros;
 *   · desde el cierre del 14/09/2026 no cuenta las operaciones de las mixtas;
 *   · arrastra lo ya enviado, aunque el libro se haya corregido después (el
 *     01/10 se envió 1,443 t y el libro hoy da 1,448).
 * La app parte del saldo oficial del 30/09/2026 y lleva el dato enviado de los
 * días de octubre que cambiaron (js/conci-saldos-oficio.js).
 */

const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = archivo => fs.readFileSync(path.join(raiz, 'js', archivo), 'utf8');

function cargar(archivos) {
  const arranques = [];
  const registrar = document.addEventListener.bind(document);
  const espia = jest.spyOn(document, 'addEventListener').mockImplementation((tipo, fn, o) => {
    if (tipo === 'DOMContentLoaded') { arranques.push(fn); return; }
    registrar(tipo, fn, o);
  });
  for (const a of archivos) new Function(leer(a))();
  espia.mockRestore();
  arranques.forEach(fn => fn());
}

const COLUMNAS = {
  cierre: 'CIERRE SUBSECRETARIA', fecha: 'FECHA', tipo: 'TIPO DE MANIFIESTO', operacion: 'TIPO DE OPERACIÓN',
  aerolinea: 'AEROLINEA', pax: 'TOTAL PAX', esCargaReportado: 'cierre_es_carga_reportado',
  aerolineaReportada: 'cierre_aerolinea_reportada',
};
const pax = o => ({
  'CIERRE SUBSECRETARIA': o.cierre, 'FECHA': o.fecha || o.cierre, 'TIPO DE MANIFIESTO': o.tipo || 'LLEGADA',
  'TIPO DE OPERACIÓN': o.op || 'NACIONAL', 'AEROLINEA': o.aerolinea || 'VB', 'TOTAL PAX': o.pax,
  'KGS. DE CARGA NACIONAL': 0, 'KGS. DE CARGA INTERNACIONAL': 0, 'KG DE CARGA TOTAL': 0,
  cierre_es_carga_reportado: false, cierre_aerolinea_reportada: o.reportada || 'VIVA AEROBUS',
});
const carga = o => ({
  'CIERRE SUBSECRETARIA': o.cierre, 'FECHA': o.fecha || o.cierre, 'TIPO DE MANIFIESTO': o.tipo || 'LLEGADA',
  'TIPO DE OPERACIÓN': o.op || 'INTERNACIONAL', 'AEROLINEA': o.aerolinea || 'M7', 'TOTAL PAX': 0,
  'KGS. DE CARGA NACIONAL': o.nac || 0, 'KGS. DE CARGA INTERNACIONAL': o.int || 0,
  'KG DE CARGA TOTAL': (o.nac || 0) + (o.int || 0),
  cierre_es_carga_reportado: true, cierre_aerolinea_reportada: o.reportada || 'MAS DE CARGA',
});

// Un día del oficio con sus cifras: tantos manifiestos como operaciones; el
// primero de cada lado lleva los pasajeros (o kilos) del lado.
function diaPax(cierre, [paxNac, paxInt], [opsNac, opsInt]) {
  const filas = [];
  for (let i = 0; i < opsNac; i++) filas.push(pax({ cierre, pax: i ? 0 : paxNac }));
  for (let i = 0; i < opsInt; i++) filas.push(pax({ cierre, op: 'INTERNACIONAL', pax: i ? 0 : paxInt }));
  return filas;
}
function diaCarga(cierre, [kgNac, kgInt], [opsNac, opsInt]) {
  const filas = [];
  for (let i = 0; i < opsNac; i++) filas.push(carga({ cierre, op: 'NACIONAL', nac: i ? 0 : kgNac }));
  for (let i = 0; i < opsInt; i++) filas.push(carga({ cierre, int: i ? 0 : kgInt }));
  return filas;
}

describe('carga: el oficio como el oficial', () => {
  let C;
  beforeAll(() => {
    delete window.ConciSaldosOficio;
    cargar(['conci-carga-catalogo.js', 'conci-presentacion-carga.js', 'conci-reportes-carga.js']);
    C = window.conciReportesCarga;
  });
  const agregar = (filas, fecha) => C.agregar({ filas, columnas: C.columnas(filas[0]) }, fecha);

  test('las mixtas dejan de contar como operación desde el cierre del 14/09/2026; sus kilos siempre', () => {
    const filas = [
      carga({ cierre: '13/09/2026', reportada: 'VOLARIS', aerolinea: 'Y4', op: 'NACIONAL', nac: 1000 }),
      carga({ cierre: '14/09/2026', reportada: 'VOLARIS', aerolinea: 'Y4', op: 'NACIONAL', nac: 1000 }),
      carga({ cierre: '14/09/2026', reportada: 'MAS DE CARGA', int: 5000 }),
    ];
    const r = agregar(filas, '2026-09-14');
    expect(C.totales(r.sub.actual.dia).total.ops).toBe(1);        // sólo Mas de Carga
    expect(C.totales(r.sub.anterior.dia).total.ops).toBe(1);      // el 13/09 Volaris sí contaba
    expect(C.totales(r.sub.actual.mes).total.ops).toBe(2);
    expect(C.toneladas(r.sub.actual.dia).enteras.total).toBe(6);  // los kilos de Volaris sí
  });

  test('las toneladas acumuladas son la suma de las de cada día ya en enteros, como el oficio', () => {
    const filas = [carga({ cierre: '01/10/2026', int: 600 }), carga({ cierre: '02/10/2026', int: 600 })];
    const r = agregar(filas, '2026-10-02');
    expect(C.toneladas(r.sub.actual.dia).enteras.total).toBe(1);
    expect(C.toneladas(r.sub.actual.mes).enteras.total).toBe(2);  // 1 + 1, no round(1.2)
  });

  test('el Reporte de Carga y la Hoja 1 siguen con lo cerrado hasta la fecha pedida', () => {
    const filas = [
      carga({ cierre: '30/09/2026', fecha: '30/09/2026', int: 1000 }),
      carga({ cierre: '01/10/2026', fecha: '30/09/2026', int: 9000 }),
    ];
    const r = agregar(filas, '2026-09-30');
    expect(r.porMes[8].impKg).toBe(1000);
    expect(r.anioActual.kg).toBe(1000);
  });
});

describe('saldo oficial del 30/09/2026 y datos enviados: todo cuadra desde el 01/10/2026', () => {
  let P, C, M, S;
  beforeAll(() => {
    cargar(['conci-saldos-oficio.js', 'conci-reportes-pasajeros.js', 'conci-carga-catalogo.js',
      'conci-presentacion-carga.js', 'conci-reportes-carga.js', 'conci-mensaje-envio.js']);
    P = window.conciReportesPasajeros;
    C = window.conciReportesCarga;
    M = window.conciMensajeEnvio;
    S = window.ConciSaldosOficio;
  });
  afterAll(() => { delete window.ConciSaldosOficio; });

  // Octubre tal como lo tiene hoy la base: pasajeros iguales a lo enviado;
  // carga del 01/10 y 02/10 corregida en el libro después de enviarse.
  const OCTUBRE = [
    ...diaPax('01/10/2026', [10034, 1271], [80, 9]),
    ...diaPax('02/10/2026', [20771, 1223], [163, 13]),
    ...diaPax('03/10/2026', [24184, 1749], [168, 12]),
    ...diaPax('04/10/2026', [16441, 1420], [109, 10]),
    ...diaPax('05/10/2026', [22822, 1603], [165, 12]),
    ...diaPax('06/10/2026', [17251, 861], [138, 6]),
    ...diaCarga('01/10/2026', [48000, 1400000], [9, 41]),    // el libro hoy (se envió 47 / 1,396)
    ...diaCarga('02/10/2026', [25000, 1250000], [4, 36]),    // el libro hoy (se envió 28 / 1,247; 5 / 35)
    ...diaCarga('03/10/2026', [18000, 1433000], [3, 38]),
    ...diaCarga('04/10/2026', [34000, 1064000], [2, 28]),
    ...diaCarga('05/10/2026', [106000, 1437000], [13, 39]),
    ...diaCarga('06/10/2026', [45000, 681000], [11, 27]),
  ];
  const mensaje = fecha => M.componer(M.calcular({ filas: OCTUBRE, columnas: COLUMNAS }, C.columnas(OCTUBRE[0]), fecha));

  test('el saldo es el del oficio del 30/09/2026 y lleva lo enviado el 01 y 02/10', () => {
    expect(S.fecha).toBe('2026-09-30');
    expect(S.pasajeros.anio.pax.total).toBe(5639756);
    expect(S.carga.anio.ton.total).toBe(312620);
    expect(S.enviados.carga['2026-10-01'].ton.total).toBe(1443);
  });

  test('el mensaje del 06/10/2026 sale idéntico al oficial (salvo el porcentaje contra 2025)', () => {
    const texto = mensaje('2026-10-06');
    [
      'a.\tPasajeros: 18,112 (17,251 Nacionales, 861 Internacionales).',
      'b.\tOperaciones: 144 (138 Nacionales, 6 Internacionales).',
      'c. Carga: 726 (45 Nacionales, 681 Internacionales).',
      'd. Operaciones: 38 (11 Nacionales, 27 Internacionales).',
      'a. Pasajeros: 119,630 (111,503 Nacionales, 8,127 Internacionales).',
      'b. Operaciones: 885 (823 Nacionales, 62 Internacionales).',
      'c. Carga: 7,536 (278 Nacionales, 7,258 Internacionales).',
      'd. Operaciones: 251 (43 Nacionales, 208 Internacionales).',
      'a. Pasajeros: 5,759,386 (5,452,773 Nacionales, 306,613 Internacionales).',
      'b. Operaciones: 43,102 (40,765 Nacionales, 2,337 Internacionales).',
      'c. Carga: 320,156 (6,320 Nacionales, 313,836 Internacionales).',
      'd. Operaciones: 12,119 (2,805 Nacionales, 9,314 Internacionales).',
      'a. Pasajeros: 22,679,934 (21,363,802 Nacionales, 1,316,132 Internacionales).',
      'b. Operaciones: 179,651 (167,943 Nacionales, 11,708 Internacionales).',
      'c. Carga: 1,359,559 (44,669 Nacionales, 1,314,890 Internacionales).',
      'd. Operaciones: 44,330 (4,569 Nacionales, 39,761 Internacionales).',
    ].forEach(renglon => expect(texto).toContain(renglon));
  });

  test('el del 01/10/2026 lleva lo enviado ese día (1,443 t), no lo que hoy dice el libro', () => {
    const texto = mensaje('2026-10-01');
    expect(texto).toContain('c. Carga: 1,443 (47 Nacionales, 1,396 Internacionales).');
    expect(texto).toContain('d. Operaciones: 50 (9 Nacionales, 41 Internacionales).');
    // Año: 312,620 + 1,443; operaciones 11,868 + 50.
    expect(texto).toContain('c. Carga: 314,063 (6,089 Nacionales, 307,974 Internacionales).');
    expect(texto).toContain('d. Operaciones: 11,918 (2,771 Nacionales, 9,147 Internacionales).');
    expect(texto).toContain('a. Pasajeros: 5,651,061 (5,351,304 Nacionales, 299,757 Internacionales).');
  });

  test('el del 02/10/2026: el reparto enviado y el mes 2,718 t / 90 ops', () => {
    const texto = mensaje('2026-10-02');
    expect(texto).toContain('c. Carga: 1,275 (28 Nacionales, 1,247 Internacionales).');
    expect(texto).toContain('d. Operaciones: 40 (5 Nacionales, 35 Internacionales).');
    expect(texto).toContain('c. Carga: 2,718 (75 Nacionales, 2,643 Internacionales).');
    expect(texto).toContain('d. Operaciones: 90 (14 Nacionales, 76 Internacionales).');
  });

  test('un día nuevo, después del último oficio registrado (04/11), se suma a ése', () => {
    const filas = [...OCTUBRE, ...diaCarga('05/11/2026', [10000, 990000], [1, 30]), ...diaPax('05/11/2026', [20000, 1000], [150, 10])];
    const texto = M.componer(M.calcular({ filas, columnas: COLUMNAS }, C.columnas(filas[0]), '2026-11-05'));
    expect(texto).toContain('a.\tPasajeros: 21,000 (20,000 Nacionales, 1,000 Internacionales).');
    expect(texto).toContain('a. Pasajeros: 97,625 (91,132 Nacionales, 6,493 Internacionales).');         // mes: 76,625 + 21,000
    expect(texto).toContain('a. Pasajeros: 6,399,351 (6,047,315 Nacionales, 352,036 Internacionales).');
    expect(texto).toContain('c. Carga: 7,266 (180 Nacionales, 7,086 Internacionales).');                 // mes: 6,266 + 1,000
    expect(texto).toContain('c. Carga: 360,347 (7,519 Nacionales, 352,828 Internacionales).');           // año: 359,347 + 1,000
    expect(texto).toContain('d. Operaciones: 13,387 (2,977 Nacionales, 10,410 Internacionales).');
  });

  test('la variación contra 2025 sale del libro "VARIACION 2025-2026", ya no "sin dato"', () => {
    const S = window.ConciSaldosOficio;
    // Los acumulados 2025 de la tabla del libro.
    expect(S.acumuladoAnioAnterior('2025-10-01')).toMatchObject({ pax: 5171399, ton: 293940 });
    expect(S.acumuladoAnioAnterior('2025-10-04')).toMatchObject({ pax: 5223905, ton: 297292 });
    expect(S.acumuladoAnioAnterior('2025-10-31')).toMatchObject({ pax: 5739945, ton: 329972 });
    expect(S.acumuladoAnioAnterior('2025-01-07')).toMatchObject({ pax: 145168, ton: 5105 });
    expect(S.acumuladoAnioAnterior('2025-03-01')).toMatchObject({ pax: 1071347, ton: 55328 });
    // Sin los días de ese mes no se inventa.
    expect(S.acumuladoAnioAnterior('2025-02-14')).toBeNull();
    // Diciembre día por día (libros de 2025): noviembre completo más sus días.
    expect(S.acumuladoAnioAnterior('2025-12-01')).toMatchObject({ pax: 5739945 + 632853 + 22791 });
    expect(S.acumuladoAnioAnterior('2025-12-31')).toMatchObject({ pax: 5739945 + 632853 + 685421 });
    expect(mensaje('2026-12-01')).not.toContain('sin dato');
    // Todo diciembre tiene su comparación contra 2025.
    for (let d = 1; d <= 31; d++) {
      expect(S.acumuladoAnioAnterior(`2025-12-${String(d).padStart(2, '0')}`)).not.toBeNull();
    }
    // Noviembre día por día (libros de 2025): octubre completo más sus días.
    expect(S.acumuladoAnioAnterior('2025-11-02')).toMatchObject({ pax: 5739945 + 18495 + 21369 });
    expect(S.acumuladoAnioAnterior('2025-11-30')).toMatchObject({ pax: 5739945 + 632853 });
    const noviembre = mensaje('2026-11-02');
    expect(noviembre).not.toContain('sin dato');
    expect(noviembre).toContain('6,336,013 (⬆️ ');
    // 06/10/2026: 5,759,386 vs 5,262,647 y 320,156 t vs 299,576 t.
    const texto = mensaje('2026-10-06');
    expect(texto).toContain('5,759,386 (⬆️ 9.44%)');
    expect(texto).toContain('320,156 (⬆️ 6.87%)');
    expect(texto).not.toContain('sin dato');
  });

  // Octubre: el libro corrigió el mes a mano (quitó los vuelos de septiembre
  // cerrados en octubre: la carga el 05/10, los pasajeros el 12/10) y varios
  // días cambiaron después de enviarse. Cada oficio de octubre está registrado
  // tal como se envió, también el dato del día.
  const mensajeCon = (filas, fecha) => M.componer(M.calcular({ filas, columnas: COLUMNAS }, C.columnas(filas[0]), fecha));
  // Lo que hoy da la base esos días (distinto de lo enviado).
  const BASE_HOY = [
    ...diaPax('15/10/2026', [19652, 1191], [157, 8]),           // se enviaron 19,647 nacionales
    ...diaCarga('15/10/2026', [43270, 1836340], [7, 57]),
    ...diaPax('18/10/2026', [13960, 1167], [97, 11]),
    ...diaCarga('18/10/2026', [0, 1533220], [1, 35]),            // se enviaron 1,558 t
    ...diaPax('19/10/2026', [19667, 1124], [146, 8]),            // se enviaron 1,123 internacionales
    ...diaCarga('19/10/2026', [14860, 1811070], [7, 47]),        // se enviaron 1,801 t
  ];

  test('cada oficio de octubre está registrado; una fecha usa el más reciente', () => {
    expect(S.cortes[0].fecha).toBe('2026-09-30');
    expect(S.cortes.map(c => c.fecha).slice(1)).toEqual([
      ...Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, '0')}`), '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04',
      '2026-11-07', '2026-11-08', '2026-11-10', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-19',
      '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30',
      '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10',
      '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']);
    expect(S.vigente('2026-10-17').fecha).toBe('2026-10-17');
    expect(S.vigente('2026-11-02').fecha).toBe('2026-11-02');
    expect(S.vigente('2026-11-03').fecha).toBe('2026-11-03');
    expect(S.vigente('2026-11-05').fecha).toBe('2026-11-04');
    expect(S.vigente('2026-11-20').fecha).toBe('2026-11-19');
    expect(S.vigente('2026-11-23').fecha).toBe('2026-11-23');
    expect(S.vigente('2026-11-24').fecha).toBe('2026-11-24');
    expect(S.vigente('2026-11-25').fecha).toBe('2026-11-25');
    expect(S.vigente('2026-11-26').fecha).toBe('2026-11-26');
    expect(S.vigente('2026-11-27').fecha).toBe('2026-11-27');
    expect(S.vigente('2026-11-29').fecha).toBe('2026-11-29');
    expect(S.vigente('2026-11-30').fecha).toBe('2026-11-30');
    expect(S.vigente('2026-12-06').fecha).toBe('2026-12-06');
    expect(S.vigente('2026-12-07').fecha).toBe('2026-12-07');
    expect(S.vigente('2026-12-08').fecha).toBe('2026-12-08');
    expect(S.vigente('2026-12-15').fecha).toBe('2026-12-14');
    expect(S.vigente('2026-08-15').fecha).toBe('2026-09-30');
  });

  // Los mensajes enviados (copiados del SWEAR), renglón por renglón.
  const ENVIADOS = {
    // El libro editó después este bloque de carga (305 t / 12 ops); se envió esto.
    '2026-10-05': [
      'c. Carga: 1,543 (106 Nacionales, 1,437 Internacionales).',
      'd. Operaciones: 52 (13 Nacionales, 39 Internacionales).',
      'c. Carga: 6,810 (233 Nacionales, 6,577 Internacionales).',
      'd. Operaciones: 213 (32 Nacionales, 181 Internacionales).',
      'c. Carga: 319,430 (6,275 Nacionales, 313,155 Internacionales).',
      '5,741,274 (⬆️ 9.50%)', '319,430 (⬆️ 7.13%)',
    ],
    // El ajuste del 12/10: el mes ya sin los vuelos de septiembre.
    '2026-10-12': [
      'a.\tPasajeros: 24,511 (22,823 Nacionales, 1,688 Internacionales).',
      'a. Pasajeros: 231,613 (215,202 Nacionales, 16,411 Internacionales).',
      'c. Carga: 13,189 (469 Nacionales, 12,720 Internacionales).',
      'a. Pasajeros: 5,881,728 (5,565,431 Nacionales, 316,297 Internacionales).',
      'c. Carga: 327,048 (6,563 Nacionales, 320,485 Internacionales).',
      '5,881,728 (⬆️ 9.54%)', '327,048 (⬆️ 6.85%)',
    ],
    // El porcentaje de carga sale de las toneladas 2025 sin redondear (6.87, no 6.88).
    '2026-10-16': [
      'c. Carga: 18,362 (583 Nacionales, 17,779 Internacionales).',
      'd. Operaciones: 595 (80 Nacionales, 515 Internacionales).',
      '5,959,349 (⬆️ 9.47%)', '332,221 (⬆️ 6.87%)',
    ],
    '2026-10-15': [
      'a.	Pasajeros: 20,838 (19,647 Nacionales, 1,191 Internacionales).',
      'c. Carga: 1,880 (39 Nacionales, 1,841 Internacionales).',
      'a. Pasajeros: 286,720 (266,268 Nacionales, 20,452 Internacionales).',
      'b. Operaciones: 2,128 (1,984 Nacionales, 144 Internacionales).',
      'c. Carga: 16,994 (575 Nacionales, 16,419 Internacionales).',
      'd. Operaciones: 557 (80 Nacionales, 477 Internacionales).',
      'a. Pasajeros: 5,936,835 (5,616,497 Nacionales, 320,338 Internacionales).',
      'c. Carga: 330,853 (6,669 Nacionales, 324,184 Internacionales).',
      'a. Pasajeros: 22,857,383 (21,527,526 Nacionales, 1,329,857 Internacionales).',
      'c. Carga: 1,370,256 (45,018 Nacionales, 1,325,238 Internacionales).',
      '5,936,835 (⬆️ 9.45%)', '330,853 (⬆️ 6.92%)',
    ],
    '2026-10-18': [
      'a.	Pasajeros: 15,127 (13,960 Nacionales, 1,167 Internacionales).',
      'b.	Operaciones: 108 (97 Nacionales, 11 Internacionales).',
      'c. Carga: 1,558 (0 Nacionales, 1,558 Internacionales).',
      'd. Operaciones: 36 (1 Nacionales, 35 Internacionales).',
      'a. Pasajeros: 353,184 (328,611 Nacionales, 24,573 Internacionales).',
      'b. Operaciones: 2,607 (2,431 Nacionales, 176 Internacionales).',
      'c. Carga: 21,449 (699 Nacionales, 20,750 Internacionales).',
      'd. Operaciones: 681 (93 Nacionales, 588 Internacionales).',
      'a. Pasajeros: 6,003,299 (5,678,840 Nacionales, 324,459 Internacionales).',
      'b. Operaciones: 44,911 (42,446 Nacionales, 2,465 Internacionales).',
      'c. Carga: 335,308 (6,793 Nacionales, 328,515 Internacionales).',
      'd. Operaciones: 12,589 (2,864 Nacionales, 9,725 Internacionales).',
      'a. Pasajeros: 22,923,847 (21,589,869 Nacionales, 1,333,978 Internacionales).',
      'b. Operaciones: 181,460 (169,624 Nacionales, 11,836 Internacionales).',
      'c. Carga: 1,374,711 (45,142 Nacionales, 1,329,569 Internacionales).',
      'd. Operaciones: 44,800 (4,628 Nacionales, 40,172 Internacionales).',
      '6,003,299 (⬆️ 9.53%)', '335,308 (⬆️ 7.15%)',
    ],
    '2026-10-19': [
      'a.	Pasajeros: 20,790 (19,667 Nacionales, 1,123 Internacionales).',
      'c. Carga: 1,801 (15 Nacionales, 1,786 Internacionales).',
      'a. Pasajeros: 373,974 (348,278 Nacionales, 25,696 Internacionales).',
      'b. Operaciones: 2,761 (2,577 Nacionales, 184 Internacionales).',
      'c. Carga: 23,250 (714 Nacionales, 22,536 Internacionales).',
      'd. Operaciones: 735 (100 Nacionales, 635 Internacionales).',
      'a. Pasajeros: 6,024,089 (5,698,507 Nacionales, 325,582 Internacionales).',
      'c. Carga: 337,109 (6,808 Nacionales, 330,301 Internacionales).',
      'a. Pasajeros: 22,944,637 (21,609,536 Nacionales, 1,335,101 Internacionales).',
      'c. Carga: 1,376,512 (45,157 Nacionales, 1,331,355 Internacionales).',
      '6,024,089 (⬆️ 9.49%)', '337,109 (⬆️ 7.37%)',
    ],
  };
  // 20/10: el día lleva ajustes que DATA no trae (+1 pax internacional; −6 t y
  // un vuelo nacional en carga).
  ENVIADOS['2026-10-20'] = [
    'a.	Pasajeros: 24,114 (22,494 Nacionales, 1,620 Internacionales).',
    'c. Carga: 948 (15 Nacionales, 933 Internacionales).',
    'd. Operaciones: 34 (3 Nacionales, 31 Internacionales).',
    'a. Pasajeros: 398,088 (370,772 Nacionales, 27,316 Internacionales).',
    'c. Carga: 24,198 (729 Nacionales, 23,469 Internacionales).',
    'a. Pasajeros: 6,048,203 (5,721,001 Nacionales, 327,202 Internacionales).',
    'c. Carga: 338,057 (6,823 Nacionales, 331,234 Internacionales).',
    'd. Operaciones: 44,888 (4,638 Nacionales, 40,250 Internacionales).',
    '6,048,203 (⬆️ 9.52%)', '338,057 (⬆️ 7.15%)',
  ];
  // 21/10: pasajeros +1 nacional sobre el libro (21,125 / 19,755).
  ENVIADOS['2026-10-21'] = [
    'a.\tPasajeros: 21,126 (19,756 Nacionales, 1,370 Internacionales).',
    'b.\tOperaciones: 160 (151 Nacionales, 9 Internacionales).',
    'c. Carga: 639 (72 Nacionales, 567 Internacionales).',
    'd. Operaciones: 28 (9 Nacionales, 19 Internacionales).',
    'a. Pasajeros: 419,214 (390,528 Nacionales, 28,686 Internacionales).',
    'c. Carga: 24,837 (801 Nacionales, 24,036 Internacionales).',
    'd. Operaciones: 797 (112 Nacionales, 685 Internacionales).',
    'a. Pasajeros: 6,069,329 (5,740,757 Nacionales, 328,572 Internacionales).',
    'c. Carga: 338,696 (6,895 Nacionales, 331,801 Internacionales).',
    'a. Pasajeros: 22,989,877 (21,651,786 Nacionales, 1,338,091 Internacionales).',
    'c. Carga: 1,378,099 (45,244 Nacionales, 1,332,855 Internacionales).',
    '6,069,329 (⬆️ 9.55%)', '338,696 (⬆️ 6.89%)',
  ];
  // 22/10: el oficio del libro (231026): pasajeros −3 nacionales sobre sus datos.
  ENVIADOS['2026-10-22'] = [
    'a.\tPasajeros: 18,569 (16,613 Nacionales, 1,956 Internacionales).',
    'b.\tOperaciones: 136 (119 Nacionales, 17 Internacionales).',
    'c. Carga: 2,511 (85 Nacionales, 2,426 Internacionales).',
    'd. Operaciones: 80 (13 Nacionales, 67 Internacionales).',
    'a. Pasajeros: 437,783 (407,141 Nacionales, 30,642 Internacionales).',
    'c. Carga: 27,348 (886 Nacionales, 26,462 Internacionales).',
    'a. Pasajeros: 6,087,898 (5,757,370 Nacionales, 330,528 Internacionales).',
    'c. Carga: 341,207 (6,980 Nacionales, 334,227 Internacionales).',
    'd. Operaciones: 12,785 (2,896 Nacionales, 9,889 Internacionales).',
  ];
  // 25/10: el oficio del libro (26102026).
  ENVIADOS['2026-10-25'] = [
    'a.\tPasajeros: 20,328 (19,321 Nacionales, 1,007 Internacionales).',
    'c. Carga: 1,482 (92 Nacionales, 1,390 Internacionales).',
    'a. Pasajeros: 505,396 (470,448 Nacionales, 34,948 Internacionales).',
    'c. Carga: 31,298 (1,012 Nacionales, 30,286 Internacionales).',
    'a. Pasajeros: 6,155,511 (5,820,677 Nacionales, 334,834 Internacionales).',
    'c. Carga: 345,157 (7,106 Nacionales, 338,051 Internacionales).',
    'd. Operaciones: 12,905 (2,912 Nacionales, 9,993 Internacionales).',
  ];
  // 27/10 y 02/11: los mensajes enviados, completos (libros "(02112026)").
  const MENSAJE_2710 = `a.\tPasajeros: 24,458 (23,291 Nacionales, 1,167 Internacionales).
b.\tOperaciones: 175 (166 Nacionales, 9 Internacionales).
c. Carga: 1,090 (0 Nacionales, 1,090 Internacionales).
d. Operaciones: 32 (1 Nacionales, 31 Internacionales).
a. Pasajeros: 552,837 (515,725 Nacionales, 37,112 Internacionales).
b. Operaciones: 4,044 (3,773 Nacionales, 271 Internacionales).
c. Carga: 33,426 (1,012 Nacionales, 32,414 Internacionales).
d. Operaciones: 1,054 (143 Nacionales, 911 Internacionales).
a. Pasajeros: 6,202,952 (5,865,954 Nacionales, 336,998 Internacionales).
b. Operaciones: 46,348 (43,788 Nacionales, 2,560 Internacionales).
c. Carga: 347,285 (7,106 Nacionales, 340,179 Internacionales).
d. Operaciones: 12,962 (2,914 Nacionales, 10,048 Internacionales).
a. Pasajeros: 23,123,500 (21,776,983 Nacionales, 1,346,517 Internacionales).
b. Operaciones: 182,897 (170,966 Nacionales, 11,931 Internacionales).
c. Carga: 1,386,688 (45,455 Nacionales, 1,341,233 Internacionales).
d. Operaciones: 45,173 (4,678 Nacionales, 40,495 Internacionales).
6,202,952 (⬆️ 9.61%)
347,285 (⬆️ 7.08%)`;
  ENVIADOS['2026-10-27'] = MENSAJE_2710.split('\n');
  const MENSAJE_0211 = `a.\tPasajeros: 20,210 (18,767 Nacionales, 1,443 Internacionales).
b.\tOperaciones: 161 (149 Nacionales, 12 Internacionales).
c. Carga: 1,827 (17 Nacionales, 1,810 Internacionales).
d. Operaciones: 48 (2 Nacionales, 46 Internacionales).
A. Acumulado del mes de Nov. 2026
a. Pasajeros: 34,287 (31,633 Nacionales, 2,654 Internacionales).
b. Operaciones: 269 (248 Nacionales, 21 Internacionales).
c. Carga: 2,791 (91 Nacionales, 2,700 Internacionales).
d. Operaciones: 83 (12 Nacionales, 71 Internacionales).
a. Pasajeros: 6,336,013 (5,987,816 Nacionales, 348,197 Internacionales).
b. Operaciones: 47,309 (44,672 Nacionales, 2,637 Internacionales).
c. Carga: 355,872 (7,430 Nacionales, 348,442 Internacionales).
d. Operaciones: 13,237 (2,957 Nacionales, 10,280 Internacionales).
a. Pasajeros: 23,256,561 (21,898,845 Nacionales, 1,357,716 Internacionales).
b. Operaciones: 183,858 (171,850 Nacionales, 12,008 Internacionales).
c. Carga: 1,395,275 (45,779 Nacionales, 1,349,496 Internacionales).
d. Operaciones: 45,448 (4,721 Nacionales, 40,727 Internacionales).`;
  ENVIADOS['2026-11-02'] = MENSAJE_0211.split('\n');
  // 03/11: la carga nacional del día (16 t) absorbe la corrección del libro al
  // 01 y 02/11; la base, con lo cerrado ese día, daba 1,921 t (46 / 1,875).
  const MENSAJE_0311 = `a.\tPasajeros: 21,070 (19,521 Nacionales, 1,549 Internacionales).
b.\tOperaciones: 139 (129 Nacionales, 10 Internacionales).
c. Carga: 1,926 (16 Nacionales, 1,910 Internacionales).
d. Operaciones: 58 (9 Nacionales, 49 Internacionales).
A. Acumulado del mes de Nov. 2026
a. Pasajeros: 55,357 (51,154 Nacionales, 4,203 Internacionales).
b. Operaciones: 408 (377 Nacionales, 31 Internacionales).
c. Carga: 4,717 (107 Nacionales, 4,610 Internacionales).
d. Operaciones: 141 (21 Nacionales, 120 Internacionales).
a. Pasajeros: 6,357,083 (6,007,337 Nacionales, 349,746 Internacionales).
b. Operaciones: 47,448 (44,801 Nacionales, 2,647 Internacionales).
c. Carga: 357,798 (7,446 Nacionales, 350,352 Internacionales).
d. Operaciones: 13,295 (2,966 Nacionales, 10,329 Internacionales).
a. Pasajeros: 23,277,631 (21,918,366 Nacionales, 1,359,265 Internacionales).
b. Operaciones: 183,997 (171,979 Nacionales, 12,018 Internacionales).
c. Carga: 1,397,201 (45,795 Nacionales, 1,351,406 Internacionales).
d. Operaciones: 45,506 (4,730 Nacionales, 40,776 Internacionales).`;
  ENVIADOS['2026-11-03'] = MENSAJE_0311.split('\n');
  const MENSAJE_0411 = `a.\tPasajeros: 21,268 (19,978 Nacionales, 1,290 Internacionales).
b.\tOperaciones: 167 (159 Nacionales, 8 Internacionales).
c. Carga: 1,549 (63 Nacionales, 1,486 Internacionales).
d. Operaciones: 61 (10 Nacionales, 51 Internacionales).
A. Acumulado del mes de Nov. 2026
a. Pasajeros: 76,625 (71,132 Nacionales, 5,493 Internacionales).
b. Operaciones: 575 (536 Nacionales, 39 Internacionales).
c. Carga: 6,266 (170 Nacionales, 6,096 Internacionales).
d. Operaciones: 202 (31 Nacionales, 171 Internacionales).
a. Pasajeros: 6,378,351 (6,027,315 Nacionales, 351,036 Internacionales).
b. Operaciones: 47,615 (44,960 Nacionales, 2,655 Internacionales).
c. Carga: 359,347 (7,509 Nacionales, 351,838 Internacionales).
d. Operaciones: 13,356 (2,976 Nacionales, 10,380 Internacionales).
a. Pasajeros: 23,298,899 (21,938,344 Nacionales, 1,360,555 Internacionales).
b. Operaciones: 184,164 (172,138 Nacionales, 12,026 Internacionales).
c. Carga: 1,398,750 (45,858 Nacionales, 1,352,892 Internacionales).
d. Operaciones: 45,567 (4,740 Nacionales, 40,827 Internacionales).
6,378,351 (⬆️ 9.58%)
359,347 (⬆️ 7.48%)`;
  ENVIADOS['2026-11-04'] = MENSAJE_0411.split('\n');
  const MENSAJE_2111 = `a.\tPasajeros: 21,212 (20,178 Nacionales, 1,034 Internacionales).
b.\tOperaciones: 167 (160 Nacionales, 7 Internacionales).
c. Carga: 749 (61 Nacionales, 688 Internacionales).
d. Operaciones: 36 (8 Nacionales, 28 Internacionales).
a. Pasajeros: 444,935 (415,137 Nacionales, 29,798 Internacionales).
b. Operaciones: 3,285 (3,080 Nacionales, 205 Internacionales).
c. Carga: 28,601 (1,115 Nacionales, 27,486 Internacionales).
d. Operaciones: 909 (137 Nacionales, 772 Internacionales).
a. Pasajeros: 6,750,629 (6,374,536 Nacionales, 376,093 Internacionales).
b. Operaciones: 50,359 (47,528 Nacionales, 2,831 Internacionales).
c. Carga: 382,999 (8,534 Nacionales, 374,465 Internacionales).
d. Operaciones: 14,107 (3,094 Nacionales, 11,013 Internacionales).
a. Pasajeros: 23,671,177 (22,285,565 Nacionales, 1,385,612 Internacionales).
b. Operaciones: 186,908 (174,706 Nacionales, 12,202 Internacionales).
c. Carga: 1,422,402 (46,883 Nacionales, 1,375,519 Internacionales).
d. Operaciones: 46,318 (4,858 Nacionales, 41,460 Internacionales).
6,750,629 (⬆️ 9.17%)
382,999 (⬆️ 7.46%)`;
  ENVIADOS['2026-11-21'] = MENSAJE_2111.split('\n');
  const MENSAJE_2211 = `a.\tPasajeros: 18,001 (16,611 Nacionales, 1,390 Internacionales).
b.\tOperaciones: 127 (117 Nacionales, 10 Internacionales).
c. Carga: 1,468 (41 Nacionales, 1,427 Internacionales).
d. Operaciones: 43 (4 Nacionales, 39 Internacionales).
a. Pasajeros: 462,936 (431,748 Nacionales, 31,188 Internacionales).
b. Operaciones: 3,412 (3,197 Nacionales, 215 Internacionales).
c. Carga: 30,069 (1,156 Nacionales, 28,913 Internacionales).
d. Operaciones: 952 (141 Nacionales, 811 Internacionales).
a. Pasajeros: 6,768,630 (6,391,147 Nacionales, 377,483 Internacionales).
b. Operaciones: 50,486 (47,645 Nacionales, 2,841 Internacionales).
c. Carga: 384,467 (8,575 Nacionales, 375,892 Internacionales).
d. Operaciones: 14,150 (3,098 Nacionales, 11,052 Internacionales).
a. Pasajeros: 23,689,178 (22,302,176 Nacionales, 1,387,002 Internacionales).
b. Operaciones: 187,035 (174,823 Nacionales, 12,212 Internacionales).
c. Carga: 1,423,870 (46,924 Nacionales, 1,376,946 Internacionales).
d. Operaciones: 46,361 (4,862 Nacionales, 41,499 Internacionales).
6,768,630 (⬆️ 9.11%)
384,467 (⬆️ 7.55%)`;
  ENVIADOS['2026-11-22'] = MENSAJE_2211.split('\n');
  const MENSAJE_2311 = `a.\tPasajeros: 24,853 (23,429 Nacionales, 1,424 Internacionales).
b.\tOperaciones: 176 (167 Nacionales, 9 Internacionales).
c. Carga: 1,246 (44 Nacionales, 1,202 Internacionales).
d. Operaciones: 41 (7 Nacionales, 34 Internacionales).
a. Pasajeros: 487,789 (455,177 Nacionales, 32,612 Internacionales).
b. Operaciones: 3,588 (3,364 Nacionales, 224 Internacionales).
c. Carga: 31,315 (1,200 Nacionales, 30,115 Internacionales).
d. Operaciones: 993 (148 Nacionales, 845 Internacionales).
a. Pasajeros: 6,793,483 (6,414,576 Nacionales, 378,907 Internacionales).
b. Operaciones: 50,662 (47,812 Nacionales, 2,850 Internacionales).
c. Carga: 385,713 (8,619 Nacionales, 377,094 Internacionales).
d. Operaciones: 14,191 (3,105 Nacionales, 11,086 Internacionales).
a. Pasajeros: 23,714,031 (22,325,605 Nacionales, 1,388,426 Internacionales).
b. Operaciones: 187,211 (174,990 Nacionales, 12,221 Internacionales).
c. Carga: 1,425,116 (46,968 Nacionales, 1,378,148 Internacionales).
d. Operaciones: 46,402 (4,869 Nacionales, 41,533 Internacionales).
A.\tAcumulado Pasajeros del 1 de enero al 23 noviembre 2026: 6,793,483 (⬆️ 9.11%)
B.\tAcumulado Carga del 1 de enero al 23 noviembre 2026: 385,713 (⬆️ 7.48%)`;
  ENVIADOS['2026-11-23'] = MENSAJE_2311.split('\n');
  const MENSAJE_2411 = `a.\tPasajeros: 26,146 (24,603 Nacionales, 1,543 Internacionales).
b.\tOperaciones: 199 (189 Nacionales, 10 Internacionales).
c. Carga: 1,881 (75 Nacionales, 1,806 Internacionales).
d. Operaciones: 56 (10 Nacionales, 46 Internacionales).
a. Pasajeros: 513,935 (479,780 Nacionales, 34,155 Internacionales).
b. Operaciones: 3,787 (3,553 Nacionales, 234 Internacionales).
c. Carga: 33,196 (1,275 Nacionales, 31,921 Internacionales).
d. Operaciones: 1,049 (158 Nacionales, 891 Internacionales).
a. Pasajeros: 6,819,629 (6,439,179 Nacionales, 380,450 Internacionales).
b. Operaciones: 50,861 (48,001 Nacionales, 2,860 Internacionales).
c. Carga: 387,594 (8,694 Nacionales, 378,900 Internacionales).
d. Operaciones: 14,247 (3,115 Nacionales, 11,132 Internacionales).
a. Pasajeros: 23,740,177 (22,350,208 Nacionales, 1,389,969 Internacionales).
b. Operaciones: 187,410 (175,179 Nacionales, 12,231 Internacionales).
c. Carga: 1,426,997 (47,043 Nacionales, 1,379,954 Internacionales).
d. Operaciones: 46,458 (4,879 Nacionales, 41,579 Internacionales).
A.\tAcumulado Pasajeros del 1 de enero al 24 noviembre 2026: 6,819,629 (⬆️ 9.18%)
B.\tAcumulado Carga del 1 de enero al 24 noviembre 2026: 387,594 (⬆️ 7.60%)`;
  ENVIADOS['2026-11-24'] = MENSAJE_2411.split('\n');
  const MENSAJE_2511 = `a.\tPasajeros: 18,193 (16,872 Nacionales, 1,321 Internacionales).
b.\tOperaciones: 144 (134 Nacionales, 10 Internacionales).
c. Carga: 1,466 (10 Nacionales, 1,456 Internacionales).
d. Operaciones: 35 (1 Nacionales, 34 Internacionales).
a. Pasajeros: 532,128 (496,652 Nacionales, 35,476 Internacionales).
b. Operaciones: 3,931 (3,687 Nacionales, 244 Internacionales).
c. Carga: 34,662 (1,285 Nacionales, 33,377 Internacionales).
d. Operaciones: 1,084 (159 Nacionales, 925 Internacionales).
a. Pasajeros: 6,837,822 (6,456,051 Nacionales, 381,771 Internacionales).
b. Operaciones: 51,005 (48,135 Nacionales, 2,870 Internacionales).
c. Carga: 389,060 (8,704 Nacionales, 380,356 Internacionales).
d. Operaciones: 14,282 (3,116 Nacionales, 11,166 Internacionales).
a. Pasajeros: 23,758,370 (22,367,080 Nacionales, 1,391,290 Internacionales).
b. Operaciones: 187,554 (175,313 Nacionales, 12,241 Internacionales).
c. Carga: 1,428,463 (47,053 Nacionales, 1,381,410 Internacionales).
d. Operaciones: 46,493 (4,880 Nacionales, 41,613 Internacionales).
A.\tAcumulado Pasajeros del 1 de enero al 25 noviembre 2026: 6,837,822 (⬆️ 9.11%)
B.\tAcumulado Carga del 1 de enero al 25 noviembre 2026: 389,060 (⬆️ 7.67%)`;
  ENVIADOS['2026-11-25'] = MENSAJE_2511.split('\n');
  const MENSAJE_2611 = `a.\tPasajeros: 27,285 (25,485 Nacionales, 1,800 Internacionales).
b.\tOperaciones: 207 (194 Nacionales, 13 Internacionales).
c. Carga: 1,939 (122 Nacionales, 1,817 Internacionales).
d. Operaciones: 73 (16 Nacionales, 57 Internacionales).
a. Pasajeros: 559,413 (522,137 Nacionales, 37,276 Internacionales).
b. Operaciones: 4,138 (3,881 Nacionales, 257 Internacionales).
c. Carga: 36,601 (1,407 Nacionales, 35,194 Internacionales).
d. Operaciones: 1,157 (175 Nacionales, 982 Internacionales).
a. Pasajeros: 6,865,107 (6,481,536 Nacionales, 383,571 Internacionales).
b. Operaciones: 51,212 (48,329 Nacionales, 2,883 Internacionales).
c. Carga: 390,999 (8,826 Nacionales, 382,173 Internacionales).
d. Operaciones: 14,355 (3,132 Nacionales, 11,223 Internacionales).
a. Pasajeros: 23,785,655 (22,392,565 Nacionales, 1,393,090 Internacionales).
b. Operaciones: 187,761 (175,507 Nacionales, 12,254 Internacionales).
c. Carga: 1,430,402 (47,175 Nacionales, 1,383,227 Internacionales).
d. Operaciones: 46,566 (4,896 Nacionales, 41,670 Internacionales).
A.\tAcumulado Pasajeros del 1 de enero al 26 noviembre 2026: 6,865,107 (⬆️ 9.20%)
B.\tAcumulado Carga del 1 de enero al 26 noviembre 2026: 390,999 (⬆️ 7.73%)`;
  ENVIADOS['2026-11-26'] = MENSAJE_2611.split('\n');
  // 29/11 como en los libros del 30/11 (hojas de Subsecretaría).
  const MENSAJE_2911 = `a.\tPasajeros: 19,299 (17,931 Nacionales, 1,368 Internacionales).
b.\tOperaciones: 148 (139 Nacionales, 9 Internacionales).
c. Carga: 1,450 (60 Nacionales, 1,390 Internacionales).
d. Operaciones: 49 (7 Nacionales, 42 Internacionales).
a. Pasajeros: 627,951 (586,432 Nacionales, 41,519 Internacionales).
b. Operaciones: 4,655 (4,369 Nacionales, 286 Internacionales).
c. Carga: 40,356 (1,550 Nacionales, 38,806 Internacionales).
d. Operaciones: 1,276 (194 Nacionales, 1,082 Internacionales).
a. Pasajeros: 6,933,645 (6,545,831 Nacionales, 387,814 Internacionales).
b. Operaciones: 51,729 (48,817 Nacionales, 2,912 Internacionales).
c. Carga: 394,754 (8,969 Nacionales, 385,785 Internacionales).
d. Operaciones: 14,474 (3,151 Nacionales, 11,323 Internacionales).
a. Pasajeros: 23,854,193 (22,456,860 Nacionales, 1,397,333 Internacionales).
b. Operaciones: 188,278 (175,995 Nacionales, 12,283 Internacionales).
c. Carga: 1,434,157 (47,318 Nacionales, 1,386,839 Internacionales).
d. Operaciones: 46,685 (4,915 Nacionales, 41,770 Internacionales).
A.\tAcumulado Pasajeros del 1 de enero al 29 noviembre 2026: 6,933,645
B.\tAcumulado Carga del 1 de enero al 29 noviembre 2026: 394,754`;
  ENVIADOS['2026-11-29'] = MENSAJE_2911.split('\n');
  // 07/12: el SWEAR enviado (libro "SWER 07-12-2026", con su ajuste de −1 op. y −87 pax).
  const MENSAJE_0712 = `a.\tPasajeros: 26,072 (24,821 Nacionales, 1,251 Internacionales).
b.\tOperaciones: 196 (187 Nacionales, 9 Internacionales).
c. Carga: 1,633 (87 Nacionales, 1,546 Internacionales).
d. Operaciones: 44 (5 Nacionales, 39 Internacionales).
a. Pasajeros: 144,312 (131,931 Nacionales, 12,381 Internacionales).
b. Operaciones: 1,140 (1,037 Nacionales, 103 Internacionales).
c. Carga: 10,044 (494 Nacionales, 9,550 Internacionales).
d. Operaciones: 318 (50 Nacionales, 268 Internacionales).
a. Pasajeros: 7,101,528 (6,700,415 Nacionales, 401,113 Internacionales).
b. Operaciones: 53,048 (50,027 Nacionales, 3,021 Internacionales).
c. Carga: 406,225 (9,491 Nacionales, 396,734 Internacionales).
d. Operaciones: 14,825 (3,201 Nacionales, 11,624 Internacionales).
a. Pasajeros: 24,022,076 (22,611,444 Nacionales, 1,410,632 Internacionales).
b. Operaciones: 189,597 (177,205 Nacionales, 12,392 Internacionales).
c. Carga: 1,445,628 (47,840 Nacionales, 1,397,788 Internacionales).
d. Operaciones: 47,036 (4,965 Nacionales, 42,071 Internacionales).
A.\tAcumulado Pasajeros del 1 de enero al 07 diciembre 2026: 7,101,528 (⬆️ 8.93%)
B.\tAcumulado Carga del 1 de enero al 07 diciembre 2026: 406,225 (⬆️ 7.36%)`;
  ENVIADOS['2026-12-07'] = MENSAJE_0712.split('\n');
  // 30/11 como el "Cierre al 30 Nov." del ajuste a la Superioridad.
  ENVIADOS['2026-11-30'] = [
    'a. Pasajeros: 666,716 (620,186 Nacionales, 46,530 Internacionales).',
    'c. Carga: 42,760 (1,643 Nacionales, 41,117 Internacionales).',
    'a. Pasajeros: 6,972,410 (6,579,585 Nacionales, 392,825 Internacionales).',
    'c. Carga: 397,158 (9,062 Nacionales, 388,096 Internacionales).',
    'a. Pasajeros: 23,892,958 (22,490,614 Nacionales, 1,402,344 Internacionales).',
    'c. Carga: 1,436,561 (47,411 Nacionales, 1,389,150 Internacionales).'
  ];
  // 14/12 con el ajuste a la Superioridad: noviembre registrado en diciembre pasa a noviembre.
  ENVIADOS['2026-12-14'] = [
    'a.\tPasajeros: 22,707 (21,402 Nacionales, 1,305 Internacionales).',
    'b.\tOperaciones: 163 (154 Nacionales, 9 Internacionales).',
    'c. Carga: 1,347 (25 Nacionales, 1,322 Internacionales).',
    'd. Operaciones: 36 (2 Nacionales, 34 Internacionales).',
    'a. Pasajeros: 275,287 (256,842 Nacionales, 18,445 Internacionales).',
    'b. Operaciones: 2,154 (2,021 Nacionales, 133 Internacionales).',
    'c. Carga: 18,106 (804 Nacionales, 17,302 Internacionales).',
    'd. Operaciones: 577 (81 Nacionales, 496 Internacionales).',
    'a. Pasajeros: 7,247,697 (6,836,427 Nacionales, 411,270 Internacionales).',
    'b. Operaciones: 54,193 (51,098 Nacionales, 3,095 Internacionales).',
    'c. Carga: 415,268 (9,879 Nacionales, 405,389 Internacionales).',
    'd. Operaciones: 15,120 (3,242 Nacionales, 11,878 Internacionales).',
    'a. Pasajeros: 24,168,245 (22,747,456 Nacionales, 1,420,789 Internacionales).',
    'b. Operaciones: 190,742 (178,276 Nacionales, 12,466 Internacionales).',
    'c. Carga: 1,454,671 (48,228 Nacionales, 1,406,443 Internacionales).',
    'd. Operaciones: 47,331 (5,006 Nacionales, 42,325 Internacionales).',
    'A.\tAcumulado Pasajeros del 1 de enero al 14 diciembre 2026: 7,247,697 (⬆️ 8.68%)',
    'B.\tAcumulado Carga del 1 de enero al 14 diciembre 2026: 415,268 (⬆️ 6.95%)'
  ];
  // 04/12 como en los libros del 07/12 (hojas de Subsecretaría).
  ENVIADOS['2026-12-04'] = [
    'a.\tPasajeros: 19,971 (17,730 Nacionales, 2,241 Internacionales).',
    'b.\tOperaciones: 169 (149 Nacionales, 20 Internacionales).',
    'c. Carga: 1,832 (8 Nacionales, 1,824 Internacionales).',
    'd. Operaciones: 48 (1 Nacionales, 47 Internacionales).',
    'a. Pasajeros: 77,344 (70,498 Nacionales, 6,846 Internacionales).',
    'c. Carga: 6,090 (271 Nacionales, 5,819 Internacionales).',
    'a. Pasajeros: 7,034,560 (6,638,982 Nacionales, 395,578 Internacionales).',
    'c. Carga: 402,271 (9,268 Nacionales, 393,003 Internacionales).'
  ];
  test.each(Object.keys(ENVIADOS))('el mensaje del %s sale igual al enviado', fecha => {
    const texto = mensajeCon([...OCTUBRE, ...BASE_HOY], fecha);
    ENVIADOS[fecha].forEach(renglon => expect(texto).toContain(renglon));
  });

  test('el oficio de pasajeros (Reportes) da lo mismo que el mensaje', () => {
    const r = P.agregar({ filas: OCTUBRE, columnas: COLUMNAS }, '2026-10-06').sub.actual.anio;
    const suma = lado => r.LLEGADA[lado].pax + r.SALIDA[lado].pax;
    expect(suma('NACIONAL') + suma('INTERNACIONAL')).toBe(5759386);
  });

  test('el promedio anual de la Plantilla 2 sale como la hoja ACUMULADO del libro (30/11: 20,893 pax y 156 op)', () => {
    // Noviembre al 30/11 en la base: 651,522 pax en 4,834 operaciones.
    const nov = [];
    for (let i = 0; i < 4834; i++) nov.push(pax({ cierre: '2026-11-30', pax: i ? 0 : 651522 }));
    // Un vuelo de octubre en la base no cambia nada: octubre va con su Numeralia oficial.
    nov.push(pax({ cierre: '2026-10-15', pax: 999 }));
    const r = P.agregar({ filas: nov, columnas: COLUMNAS }, '2026-11-30');
    expect(r.anioPlantillas).toMatchObject({ pax: 6305694 + 651522, ops: 47066 + 4834 });
    const dias = Math.round((new Date(2026, 10, 30) - new Date(2026, 0, 1)) / 86400000);
    expect(dias).toBe(333);
    expect(Math.round(r.anioPlantillas.pax / dias)).toBe(20893);
    expect(Math.round(r.anioPlantillas.ops / dias)).toBe(156);
  });
});
