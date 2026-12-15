/**
 * @jest-environment jsdom
 *
 * Conciliación del mes: en los primeros 15 días, lo cerrado en el mes con
 * FECHA del mes anterior pasa al mes anterior. El cierre del último día del
 * mes anterior lo suma (mes, año e histórico) y el acumulado del mes en curso
 * lo resta desde el cierre del ajuste (en enero también el año).
 *
 * Caso real: el mensaje a la Superioridad del 14/12/2026 (noviembre, ya en
 * los oficios): diferencia de 15,194 pasajeros y 981 t.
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
  'TIPO DE OPERACIÓN': o.op || 'NACIONAL', 'AEROLINEA': 'VB', 'TOTAL PAX': o.pax,
  'KGS. DE CARGA NACIONAL': 0, 'KGS. DE CARGA INTERNACIONAL': 0, 'KG DE CARGA TOTAL': 0,
  cierre_es_carga_reportado: false, cierre_aerolinea_reportada: 'VIVA AEROBUS',
});
const carga = o => ({
  'CIERRE SUBSECRETARIA': o.cierre, 'FECHA': o.fecha || o.cierre, 'TIPO DE MANIFIESTO': o.tipo || 'LLEGADA',
  'TIPO DE OPERACIÓN': o.op || 'INTERNACIONAL', 'AEROLINEA': 'M7', 'TOTAL PAX': 0,
  'KGS. DE CARGA NACIONAL': o.nac || 0, 'KGS. DE CARGA INTERNACIONAL': o.int || 0,
  'KG DE CARGA TOTAL': (o.nac || 0) + (o.int || 0),
  cierre_es_carga_reportado: true, cierre_aerolinea_reportada: 'MAS DE CARGA',
});

let P, C, M, S, A;
beforeAll(() => {
  cargar(['conci-saldos-oficio.js', 'conci-reportes-pasajeros.js', 'conci-carga-catalogo.js',
    'conci-presentacion-carga.js', 'conci-reportes-carga.js', 'conci-mensaje-envio.js', 'conci-ajuste-mes.js']);
  P = window.conciReportesPasajeros;
  C = window.conciReportesCarga;
  M = window.conciMensajeEnvio;
  S = window.ConciSaldosOficio;
  A = window.conciAjusteMes;
});
afterEach(() => S.registrarAjustes([]));

const datosDe = filas => ({ filas, columnas: COLUMNAS });
const colCarga = filas => ({ ...C.columnas(filas[0]), cierre: 'CIERRE SUBSECRETARIA' });

describe('cuándo se puede', () => {
  test('del 1 al 15 de cada mes', () => {
    expect(A.habilitado('2026-12-01')).toBe(true);
    expect(A.habilitado('2026-12-15')).toBe(true);
    expect(A.habilitado('2026-12-16')).toBe(false);
    expect(A.mesAnterior('2026-12-14')).toBe('2026-11');
    expect(A.mesAnterior('2027-01-05')).toBe('2026-12');
  });
});

describe('noviembre 2026: el mensaje del 14/12 a la Superioridad', () => {
  test('ya está en los oficios: el ajuste de noviembre existe y no mueve nada más', () => {
    const nov = S.ajusteDeMes('2026-11');
    expect(nov.enOficios).toBe(true);
    expect(nov.fecha).toBe('2026-12-14');
    expect(S.deltaAjustes('2026-11-30')).toBeNull();
    expect(S.deltaAjustes('2026-12-14')).toBeNull();
  });

  test('el mensaje sale con las cifras enviadas', () => {
    const filas = [pax({ cierre: '2026-10-01', pax: 100 })];
    const nov = S.ajusteDeMes('2026-11');
    const texto = A.componer({ ajuste: nov, ...A.cifrasAjuste(datosDe(filas), colCarga(filas), nov) });
    expect(texto).toBe([
      'En cumplimiento a lo ordenado, se remite a esa Superioridad el consolidado de los datos referente a los pasajeros y carga (en toneladas) que transitaron por el AIFA, en el concepto de que se realizó el ajuste de pasajeros y carga de conformidad con los registros operacionales definitivos, como a continuación se indica:',
      '',
      'I.\tCierre al 30 Nov. 2026:',
      '',
      'A.\tAcumulado de noviembre 2026:',
      'a.\tPasajeros: 666,716',
      'b.\tCarga (toneladas): 42,760',
      '',
      'B.\tAcumulado 2026:',
      'a.\tPasajeros: 6,972,410',
      'b.\tCarga (toneladas): 397,158',
      '',
      'C.\tAcumulado desde el inicio de operaciones:',
      'a.\tPasajeros: 23,892,958',
      'b.\tCarga (toneladas): 1,436,561',
      '',
      'II.\tAjuste al 14 Dic. 2026:',
      '',
      'A.\t14 Dic. 2026:',
      'a.\tPasajeros: 22,707 (21,402 Nacionales, 1,305 Internacionales).',
      'b.\tOperaciones: 163 (154 Nacionales, 09 Internacionales).',
      '',
      'c.\tCarga: 1,347 (25 Nacionales, 1,322 Internacionales).',
      'd.\tOperaciones: 36 (02 Nacionales, 34 Internacionales).',
      '',
      'B.\tAcumulado de diciembre 2026:',
      'a.\tPasajeros: 275,287 (256,842 Nacionales, 18,445 Internacionales).',
      'b.\tOperaciones: 2,154 (2,021 Nacionales, 133 Internacionales).',
      '',
      'c.\tCarga: 18,106 (804 Nacionales, 17,302 Internacionales).',
      'd.\tOperaciones: 577 (81 Nacionales, 496 Internacionales).',
      '',
      'C.\tAcumulado en el año 2026:',
      'a.\tPasajeros: 7,247,697 (6,836,427 Nacionales, 411,270 Internacionales).',
      'b.\tOperaciones: 54,193 (51,098 Nacionales, 3,095 Internacionales).',
      '',
      'c.\tCarga: 415,268 (9,879 Nacionales, 405,389 Internacionales).',
      'd.\tOperaciones: 15,120 (3,242 Nacionales, 11,878 Internacionales).',
      '',
      'D.\tAcumulado desde el inicio de operaciones AIFA:',
      'a.\tPasajeros: 24,168,245 (22,747,456 Nacionales, 1,420,789 Internacionales).',
      'b.\tOperaciones: 190,742 (178,276 Nacionales, 12,466 Internacionales).',
      '',
      'c.\tCarga: 1,454,671 (48,228 Nacionales, 1,406,443 Internacionales).',
      'd.\tOperaciones: 47,331 (5,006 Nacionales, 42,325 Internacionales).',
      '',
      'III.\tPorcentaje de variación en acumulados anuales (2025 vs 2026)',
      '',
      'A.\tAcumulado de pasajeros del 1 de Ene. al 14 Dic. 2026: 7,247,697 (⬆️ 8.68 %).',
      'B.\tAcumulado de carga del 1 de Ene. al 14 Dic. 2026: 415,268 (⬆️ 6.95 %).',
      '',
      'En el concepto de que la diferencia es de 15,194 pasajeros y 981 toneladas de carga, datos que fueron registrados en el mes de diciembre y corresponden al mes de noviembre 2026 realizándose el ajuste correspondiente.'
    ].join('\n'));
  });
});

describe('un mes nuevo: febrero 2027 ajusta enero', () => {
  const filas = [
    pax({ fecha: '2027-01-30', cierre: '2027-01-30', pax: 100 }),
    // De enero, cerrado en febrero: es la diferencia.
    pax({ fecha: '2027-01-31', cierre: '2027-02-01', pax: 40 }),
    pax({ fecha: '2027-02-01', cierre: '2027-02-01', pax: 70 }),
    carga({ fecha: '2027-01-31', cierre: '2027-02-02', int: 5400 }),
    carga({ fecha: '2027-02-02', cierre: '2027-02-02', int: 2000 }),
  ];

  test('la diferencia es lo de enero cerrado en febrero hasta el cierre del ajuste', () => {
    const d = A.diferencia(datosDe(filas), colCarga(filas), '2027-02-02');
    expect(d.mes).toBe('2027-01');
    expect(d.pasajeros.pax).toEqual({ total: 40, nacional: 40, internacional: 0 });
    expect(d.pasajeros.ops).toEqual({ total: 1, nacional: 1, internacional: 0 });
    expect(d.carga.ton).toEqual({ total: 5, nacional: 0, internacional: 5 });
    expect(d.carga.ops).toEqual({ total: 1, nacional: 0, internacional: 1 });
  });

  test('enero lo suma al cierre del 31; febrero lo resta del mes; el histórico no cambia', () => {
    const datos = datosDe(filas);
    const col = colCarga(filas);
    const antes = { cierre: M.calcular(datos, col, '2027-01-31'), corte: M.calcular(datos, col, '2027-02-02') };
    const ajuste = A.diferencia(datos, col, '2027-02-02');
    const despues = A.cifrasAjuste(datos, col, ajuste);

    expect(despues.cierre.cifras.mes.pax.total).toBe(antes.cierre.cifras.mes.pax.total + 40);
    expect(despues.cierre.cifras.anio.pax.total).toBe(antes.cierre.cifras.anio.pax.total + 40);
    expect(despues.cierre.cifras.historico.pax.total).toBe(antes.cierre.cifras.historico.pax.total + 40);
    expect(despues.cierre.cifras.mes.carga.total).toBe(antes.cierre.cifras.mes.carga.total + 5);

    expect(despues.corte.cifras.mes.pax.total).toBe(antes.corte.cifras.mes.pax.total - 40);
    expect(despues.corte.cifras.mes.opsPax.total).toBe(antes.corte.cifras.mes.opsPax.total - 1);
    expect(despues.corte.cifras.mes.carga.total).toBe(antes.corte.cifras.mes.carga.total - 5);
    expect(despues.corte.cifras.anio).toEqual(antes.corte.cifras.anio);
    expect(despues.corte.cifras.historico).toEqual(antes.corte.cifras.historico);
    expect(despues.corte.cifras.dia).toEqual(antes.corte.cifras.dia);

    // Sólo de prueba: sin registrarlo, nada cambió.
    expect(M.calcular(datos, col, '2027-02-02')).toEqual(antes.corte);

    const texto = A.componer({ ajuste, ...despues });
    expect(texto).toContain('I.\tCierre al 31 Ene. 2027:');
    expect(texto).toContain('A.\tAcumulado de enero 2027:');
    expect(texto).toContain('II.\tAjuste al 02 Feb. 2027:');
    expect(texto).toContain('B.\tAcumulado de febrero 2027:');
    expect(texto).toContain('la diferencia es de 40 pasajeros y 5 toneladas de carga, datos que fueron registrados en el mes de febrero y corresponden al mes de enero 2027');
  });

  test('registrado, lo aplican los reportes y el SWEAR (los cortes antes del ajuste no cambian)', () => {
    const datos = datosDe(filas);
    const col = colCarga(filas);
    const antes01 = M.calcular(datos, col, '2027-02-01');
    const antes02 = M.calcular(datos, col, '2027-02-02');
    S.registrarAjustes([{
      id: 1, mes: '2027-01-01', fecha_corte: '2027-02-02',
      pasajeros: { pax: { total: 40, nacional: 40, internacional: 0 }, ops: { total: 1, nacional: 1, internacional: 0 } },
      carga: { ton: { total: 5, nacional: 0, internacional: 5 }, ops: { total: 1, nacional: 0, internacional: 1 } },
      mensaje: 'texto', realizado_por_nombre: 'Prueba'
    }]);
    expect(S.ajusteDeMes('2027-01').mensaje).toBe('texto');
    expect(M.calcular(datos, col, '2027-02-01')).toEqual(antes01);
    expect(M.calcular(datos, col, '2027-02-02').cifras.mes.pax.total).toBe(antes02.cifras.mes.pax.total - 40);
    expect(M.calcular(datos, col, '2027-02-03').cifras.mes.pax.total).toBe(antes02.cifras.mes.pax.total - 40);
  });
});

describe('enero ajusta diciembre: también el año', () => {
  test('el año en curso resta y el del cierre de diciembre suma', () => {
    const t = (total, nacional, internacional) => ({ total, nacional, internacional });
    S.probarAjuste({
      mes: '2026-12', fecha: '2027-01-08',
      pasajeros: { pax: t(10, 10, 0), ops: t(1, 1, 0) }, carga: { ton: t(2, 0, 2), ops: t(1, 0, 1) }
    }, () => {
      expect(S.deltaAjustes('2026-12-31').pasajeros.anio.pax.nacional).toBe(10);
      const enero = S.deltaAjustes('2027-01-09');
      expect(enero.pasajeros.mes.pax.nacional).toBe(-10);
      expect(enero.pasajeros.anio.pax.nacional).toBe(-10);
      expect(enero.pasajeros.historico).toBeUndefined();
      expect(S.deltaAjustes('2027-01-07')).toBeNull();
    });
  });
});
