/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.resolve(__dirname, '..', 'script.js'), 'utf8');

function sourceBetween(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start === -1 || end === -1) throw new Error('No se encontro el bloque solicitado.');
  return source.slice(start, end);
}

const calculationSource = sourceBetween(
  'function _conciResolveYear',
  'function _conciHrMaximaEntrega'
);
const calculationApi = new Function(
  'document',
  calculationSource + '; return { _conciHrsCumplidas, _conciPuntualidad, _conciDemoraMinutos, _conciDemoraHorasMinutos, _conciRenderDemoraMinutosCell, _conciRenderHrsCumplidasCell, _conciRenderPuntualidadCell };'
)(document);

const refreshSource = sourceBetween(
  'function _conciNormalizedColumnName',
  'function _conciIsManifestTypeColumn'
);
const isCalculatedColumn = new Function(
  refreshSource + '; return _conciIsCalculatedColumn;'
)();
const shouldPersistCalculatedColumn = new Function(
  refreshSource + '; return _conciShouldPersistCalculatedColumn;'
)();
const refreshRow = new Function(
  '_conciHrsCumplidas', '_conciPuntualidad',
  '_conciRenderHrsCumplidasCell', '_conciRenderPuntualidadCell', '_conciDemoraMinutos', '_conciRenderDemoraMinutosCell',
  '_conciEditFallbackYear',
  refreshSource + '; return _conciRefreshCalculatedCellsForRow;'
)(
  calculationApi._conciHrsCumplidas,
  calculationApi._conciPuntualidad,
  calculationApi._conciRenderHrsCumplidasCell,
  calculationApi._conciRenderPuntualidadCell,
  calculationApi._conciDemoraMinutos,
  calculationApi._conciRenderDemoraMinutosCell,
  2026
);

function addCell(row, column, value = '') {
  const td = document.createElement('td');
  td.dataset.col = column;
  td.dataset.raw = value;
  td.dataset.pendingRaw = value;
  td.textContent = value;
  row.appendChild(td);
  return td;
}

describe('calculos en tiempo real de Conciliacion > Manifiestos', () => {
  test.each([
    'HRS. CUMPLIDAS',
    'HRS CUMPLIDAS',
    'PUNTUALIDAD / CANCELACION',
    'PUNTUALIDAD/CANCELACION',
    'HR. MAXIMA DE ENTREGA',
    'TOTAL EXENTOS',
    'PAX QUE PAGAN TUA',
    'KG DE CARGA TOTAL',
    'DEMORA +- 15 MIN.',
  ])('reconoce %s como columna calculada', (column) => {
    expect(isCalculatedColumn(column)).toBe(true);
  });

  test.each([
    'TOTAL EXENTOS',
    'PAX QUE PAGAN TUA',
    'KG DE CARGA TOTAL',
    'DEMORA +- 15 MIN.',
  ])('persiste %s aunque sea una columna calculada', (column) => {
    expect(shouldPersistCalculatedColumn(column)).toBe(true);
  });

  test('actualiza HRS. CUMPLIDAS y PUNTUALIDAD con formato homologado', () => {
    const row = document.createElement('tr');
    document.body.appendChild(row);
    addCell(row, 'SLOT ASIGNADO', '29/07/2026 00:45');
    addCell(row, 'HR. DE OPERACION', '29/07/2026 00:43');
    addCell(row, 'HR. DE RECEPCION', '30/07/2026 06:43');
    const hoursCell = addCell(row, 'HRS. CUMPLIDAS', '-');
    const statusCell = addCell(row, 'PUNTUALIDAD / CANCELACION', 'ANTES');

    refreshRow(row);

    expect(hoursCell.textContent).toBe('30.00');
    expect(statusCell.textContent).toContain('ANTES');
    expect(statusCell.querySelector('span')).not.toBeNull();
    expect(statusCell.querySelector('span').style.color).toBe('rgb(46, 125, 50)');
  });

  test.each([
    ['12/08/2026 10:00', 'EN TIEMPO'],   // 0 min
    ['12/08/2026 10:01', 'DESPUÉS'],     // 1 min tarde
    ['12/08/2026 10:15', 'DESPUÉS'],     // 15 min tarde
    ['12/08/2026 10:16', 'DEMORA'],      // 16 min tarde
    ['12/08/2026 09:59', 'ANTES'],       // 1 min temprano
    ['12/08/2026 09:45', 'ANTES'],       // 15 min temprano
    ['12/08/2026 09:44', 'ANTICIPADO'],  // 16 min temprano
  ])('PUNTUALIDAD con slot asignado 10:00 y operación %s → %s', (operacion, esperado) => {
    expect(calculationApi._conciPuntualidad('12/08/2026 10:00', operacion, 2026)).toBe(esperado);
  });

  test('PUNTUALIDAD usa el SLOT COORDINADO si está capturado; si no, el ASIGNADO', () => {
    // Asignado 10:00, coordinado 11:00, operó 10:30: 30 min antes del coordinado.
    expect(calculationApi._conciPuntualidad('12/08/2026 10:00', '12/08/2026 10:30', 2026, '12/08/2026 11:00')).toBe('ANTICIPADO');
    expect(calculationApi._conciPuntualidad('12/08/2026 10:00', '12/08/2026 10:30', 2026, '')).toBe('DEMORA');
    expect(calculationApi._conciPuntualidad('12/08/2026 10:00', '12/08/2026 10:30', 2026)).toBe('DEMORA');
    expect(calculationApi._conciPuntualidad('12/08/2026 10:00', '12/08/2026 11:05', 2026, '12/08/2026 11:00')).toBe('DESPUÉS');
  });

  test('al capturar, PUNTUALIDAD se recalcula contra el SLOT COORDINADO', () => {
    const row = document.createElement('tr');
    document.body.appendChild(row);
    addCell(row, 'SLOT ASIGNADO', '29/07/2026 00:45');
    addCell(row, 'SLOT COORDINADO', '29/07/2026 02:00');
    addCell(row, 'HR. DE OPERACION', '29/07/2026 01:30');
    const statusCell = addCell(row, 'PUNTUALIDAD / CANCELACION', '-');

    refreshRow(row);

    expect(statusCell.textContent).toContain('ANTICIPADO');   // 30 min antes del coordinado
  });

  test('PUNTUALIDAD sin hora de operación o sin slot → "-"', () => {
    expect(calculationApi._conciPuntualidad('', '12/08/2026 10:00', 2026)).toBe('-');
    expect(calculationApi._conciPuntualidad('12/08/2026 10:00', '', 2026)).toBe('-');
  });

  test('calcula demora con prioridad de SLOT COORDINADO y colorea por tolerancia', () => {
    expect(calculationApi._conciDemoraMinutos(
      '12/08/2026 10:00', '12/08/2026 10:20', '12/08/2026 10:40', 2026
    )).toBe(20);
    expect(calculationApi._conciDemoraMinutos(
      '12/08/2026 10:00', '', '12/08/2026 09:50', 2026
    )).toBe(-10);

    const red = document.createElement('td');
    calculationApi._conciRenderDemoraMinutosCell(red, 20);
    expect(red.textContent).toBe('+20');
    expect(red.style.color).toBe('rgb(198, 40, 40)');
    expect(red.title).toContain('+20 min');

    const green = document.createElement('td');
    calculationApi._conciRenderDemoraMinutosCell(green, -15);
    expect(green.textContent).toBe('-15');
    expect(green.style.color).toBe('rgb(46, 125, 50)');
  });

  test('simplifica los minutos del mensaje emergente a horas y minutos', () => {
    expect(calculationApi._conciDemoraHorasMinutos(1445)).toBe('+24 hr 5 min');
    expect(calculationApi._conciDemoraHorasMinutos(-125)).toBe('-2 hr 5 min');
    expect(calculationApi._conciDemoraHorasMinutos(60)).toBe('+1 hr');
    expect(calculationApi._conciDemoraHorasMinutos(0)).toBe('0 min');

    const cell = document.createElement('td');
    calculationApi._conciRenderDemoraMinutosCell(cell, 1445);
    expect(cell.title).toContain('1445 minuto(s) = +24 hr 5 min');
  });

  test('recalcula inmediatamente usando el valor que aun se esta capturando', () => {
    const row = document.createElement('tr');
    document.body.appendChild(row);
    addCell(row, 'SLOT ASIGNADO', '29/07/2026 00:45');
    const operationCell = addCell(row, 'HR. DE OPERACION', '29/07/2026 00:43');
    addCell(row, 'HR. DE RECEPCION', '30/07/2026 06:43');
    const hoursCell = addCell(row, 'HRS. CUMPLIDAS', '-');
    const statusCell = addCell(row, 'PUNTUALIDAD / CANCELACION', '-');

    refreshRow(row, { [operationCell.dataset.col]: '29/07/2026 01:10' });

    expect(hoursCell.textContent).toBe('29.55');
    expect(hoursCell.style.color).toBe('rgb(46, 125, 50)');
    expect(statusCell.textContent).toContain('DEMORA');
    expect(statusCell.querySelector('span').style.color).toBe('rgb(198, 40, 40)');
  });

  test('calcula TOTAL EXENTOS y PAX QUE PAGAN TUA mientras se capturan datos', () => {
    const row = document.createElement('tr');
    document.body.appendChild(row);
    addCell(row, 'TOTAL PAX', '180');
    addCell(row, 'DIPLOMATICOS', '1');
    addCell(row, 'EN COMISION', '2');
    const infantsCell = addCell(row, 'INFANTES', '3');
    addCell(row, 'TRANSITOS', '4');
    addCell(row, 'CONEXIONES', '5');
    addCell(row, 'OTROS EXENTOS', '6');
    const exemptionsCell = addCell(row, 'TOTAL EXENTOS', '0');
    const payingPaxCell = addCell(row, 'PAX QUE PAGAN TUA', '0');

    refreshRow(row);

    expect(exemptionsCell.textContent).toBe('21');
    expect(payingPaxCell.textContent).toBe('159');

    refreshRow(row, { [infantsCell.dataset.col]: '10' });

    expect(exemptionsCell.textContent).toBe('28');
    expect(payingPaxCell.textContent).toBe('152');
  });

  test('borra KG DE CARGA TOTAL al vaciar el ultimo componente capturado', () => {
    const row = document.createElement('tr');
    document.body.appendChild(row);
    const nationalCell = addCell(row, 'KGS. DE CARGA NACIONAL', '4');
    addCell(row, 'KGS. DE CARGA INTERNACIONAL', '');
    const totalCell = addCell(row, 'KG DE CARGA TOTAL', '4');
    totalCell.dataset.origRaw = '4';

    refreshRow(row, { [nationalCell.dataset.col]: '' });

    expect(totalCell.textContent).toBe('');
    expect(totalCell.dataset.pendingRaw).toBe('');
    expect(totalCell.dataset.dirty).toBe('1');
  });

  test('conserva el total historico al renderizar una fila sin desglose', () => {
    const row = document.createElement('tr');
    document.body.appendChild(row);
    addCell(row, 'KGS. DE CARGA NACIONAL', '');
    addCell(row, 'KGS. DE CARGA INTERNACIONAL', '');
    const totalCell = addCell(row, 'KG DE CARGA TOTAL', '4');

    refreshRow(row);

    expect(totalCell.textContent).toBe('4');
  });
});

describe('MES va de la mano con FECHA', () => {
  const src = source.replace(/\r\n/g, '\n');
  const extraer = (inicio) => {
    const i = src.indexOf(inicio);
    const fin = src.indexOf('\n}\n', i);
    return src.slice(i, fin + 2);
  };
  const ayudas = [
    'const SPANISH_MONTH_NAMES = ', 'function capitalizeFirst(', 'function _conciNormalizeEditableCellText(',
    'function _conciResolveYear(', 'function _conciParseDateTimeParts(', 'function _conciIsValidCalendarDate('
  ].map(m => m.startsWith('const') ? src.slice(src.indexOf(m), src.indexOf('\n', src.indexOf(m)) + 1) : extraer(m)).join('\n');
  const refrescar = new Function(
    '_conciHrsCumplidas', '_conciPuntualidad',
    '_conciRenderHrsCumplidasCell', '_conciRenderPuntualidadCell', '_conciDemoraMinutos', '_conciRenderDemoraMinutosCell',
    '_conciEditFallbackYear', '_conciEditFechaCol', '_CONCI_MONTHS',
    ayudas + '\n' + refreshSource + '; return _conciRefreshCalculatedCellsForRow;'
  )(
    calculationApi._conciHrsCumplidas, calculationApi._conciPuntualidad,
    calculationApi._conciRenderHrsCumplidasCell, calculationApi._conciRenderPuntualidadCell,
    calculationApi._conciDemoraMinutos, calculationApi._conciRenderDemoraMinutosCell,
    2026, 'FECHA', {}
  );

  const fila = (fecha, mes) => {
    const row = document.createElement('tr');
    document.body.appendChild(row);
    const mesCell = addCell(row, 'MES', mes);
    const fechaCell = addCell(row, 'FECHA', fecha);
    return { row, mesCell, fechaCell };
  };

  test.each([
    ['01/12/2026', '12', 'Diciembre'],
    ['30/11/2026', '11', 'Noviembre'],
    ['2026-10-05', '10', 'Octubre']
  ])('al editar la FECHA a %s, MES queda en %s (%s)', (fecha, numero, nombre) => {
    const { row, mesCell, fechaCell } = fila('30/11/2026', '11');
    fechaCell.dataset.pendingRaw = fecha;
    fechaCell.dataset.dirty = '1';
    refrescar(row);
    expect(mesCell.dataset.pendingRaw).toBe(numero);
    expect(mesCell.dataset.raw).toBe(numero);
    expect(mesCell.textContent).toBe(nombre);
  });

  test('mientras se escribe la FECHA, MES la sigue', () => {
    const { row, mesCell } = fila('30/11/2026', '11');
    refrescar(row, { FECHA: '01/12/2026' });
    expect(mesCell.textContent).toBe('Diciembre');
  });

  test('sin editar la FECHA no se toca el MES (filas históricas)', () => {
    const { row, mesCell } = fila('01/12/2026', '11');
    refrescar(row);
    expect(mesCell.dataset.pendingRaw).toBe('11');
  });

  test('una FECHA a medias no cambia el MES', () => {
    const { row, mesCell, fechaCell } = fila('30/11/2026', '11');
    fechaCell.dataset.pendingRaw = '01/1';
    fechaCell.dataset.dirty = '1';
    refrescar(row, { FECHA: '31/02/2026' });
    expect(mesCell.dataset.pendingRaw).toBe('11');
  });
});
