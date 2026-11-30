/**
 * Exportar Excel (Total, Pasajeros, Carga) vuelve a leer el día de la base
 * antes de armar el libro: la tabla en memoria sólo se renovaba al recargarse,
 * y esa recarga se aplaza con una celda abierta, así que un cambio tardaba
 * minutos en salir en el Excel.
 */
const fs = require('fs');
const path = require('path');

const fuente = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8').replace(/\r\n/g, '\n');
const inicio = fuente.indexOf('async function _conciExportToExcel(');
const cuerpo = fuente.slice(inicio, fuente.indexOf("if (kind === 'total')", inicio));

describe('Exportar Excel relee la base', () => {
  test('antes de tomar las filas recarga el día (silenciosa y forzada)', () => {
    const recarga = cuerpo.indexOf('await loadConciliacionManifiestos({ forceRefresh: true, fromRemoteSync: true, allowLocalEditsReplace: true })');
    expect(recarga).toBeGreaterThan(-1);
    expect(recarga).toBeLessThan(cuerpo.indexOf('_conciGetExportRows()'));
  });

  test('sólo desde el menú, con conexión y sin capturas pendientes de guardar', () => {
    expect(cuerpo).toMatch(/if \(!targetWb && !opts\.sinReleer && window\.supabaseClient[\s\S]*_conciHasUnsavedCaptures\(\)\)\)/);
  });

  test('si la lectura falla, se exporta lo que hay en pantalla', () => {
    expect(cuerpo).toMatch(/catch \(e\) \{\s*console\.warn\('\[Exportar Excel\] No se pudo releer el día/);
  });
});
