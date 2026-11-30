/**
 * Abordadores Mecánicos → Catálogo → Operadores y Posiciones de Aerocares: la lista vigente
 * sale de public.aerocares_operadores (db/aerocares_operadores.sql) con la
 * vigencia de la TIA; sin esa tabla se sigue mostrando la anterior.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const raiz = path.resolve(__dirname, '..');
const leer = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');

function pantalla({ nueva = null, anterior = [], posiciones = null, posicionesAnteriores = [] } = {}) {
  const w = new JSDOM('<!doctype html><body><div id="table-operadores-aerocares-container"></div><div id="table-posiciones-aerocares-container"></div><datalist id="ao-posicion-list"></datalist></body>', { runScripts: 'outside-only' }).window;
  const pedidas = [];
  w.ensureSupabaseClient = async () => ({
    from: (t) => {
      pedidas.push(t);
      const q = {
        select() { return q; }, eq() { return q; }, order() { return q; },
        then(ok) {
          if (t === 'aerocares_posiciones') {
            return Promise.resolve(posiciones ? { data: posiciones, error: null } : { data: null, error: { message: "Could not find the table 'public.aerocares_posiciones'" } }).then(ok);
          }
          if (t === 'Posiciones Aerocares') return Promise.resolve({ data: posicionesAnteriores, error: null }).then(ok);
          if (t === 'aerocares_operadores') {
            return Promise.resolve(nueva ? { data: nueva, error: null } : { data: null, error: { message: "Could not find the table 'public.aerocares_operadores'" } }).then(ok);
          }
          return Promise.resolve({ data: anterior, error: null }).then(ok);
        },
      };
      return q;
    },
  });
  w.eval(leer('js/aerocares.js'));
  return { w, pedidas, caja: () => w.document.getElementById('table-operadores-aerocares-container') };
}

const listo = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

test('muestra la lista vigente con número, nombre, puesto y vigencia de la TIA', async () => {
  const p = pantalla({ nueva: [
    { no_empleado: '1606', nombre: 'Gabriel Guadalupe Hernández Sánchez', puesto: 'Operador de Vehículo Especializado', vigencia_tia: '2027-11-26' },
    { no_empleado: '1467-2', nombre: 'José Luis Abundis Durán', puesto: 'Operador de Vehículo Especializado', vigencia_tia: '2020-01-01' },
    { no_empleado: '37', nombre: 'Milton Azael Gracia Diaz', puesto: 'Operador', activo: false },
  ] });
  await p.w.loadOperadoresAerocaresData();
  await listo();
  const t = p.caja().textContent;
  expect(t).toContain('Activos · 2');
  expect(t).toContain('Gabriel Guadalupe Hernández Sánchez');
  expect(t).toContain('1467-2');
  expect(t).toContain('26/11/2027 · Vigente');
  expect(t).toContain('Vencida');
  expect(t).not.toContain('Milton');
  expect(p.pedidas).toContain('aerocares_operadores');
  expect(p.pedidas).not.toContain('Operadores Aerocares');
});

test('sin la tabla nueva, se ve la anterior como antes', async () => {
  const p = pantalla({ anterior: [{ 'Operadores de Aeropasillos': 'Milton Azael Gracia Diaz', 'No. Empleado': 37 }] });
  await p.w.loadOperadoresAerocaresData();
  await listo();
  expect(p.caja().textContent).toContain('Milton Azael Gracia Diaz');
  expect(p.pedidas).toEqual(expect.arrayContaining(['aerocares_operadores', 'Operadores Aerocares']));
});

test('el SQL trae a los 10 operadores de la lista', () => {
  const sql = leer('db/aerocares_operadores.sql');
  ['1606', '1706', '1677', '1304', '1486', '1467-2', '1766', '1812', '1800', '1359']
    .forEach((n) => expect(sql).toContain(`'${n}'`));
  expect(sql).toContain("'2028-11-07'");
});

test('la lista anterior queda como inactiva y se ve al elegir "Inactivos"', async () => {
  const p = pantalla({ nueva: [
    { no_empleado: '1606', nombre: 'Gabriel Guadalupe Hernández Sánchez', puesto: 'Operador de Vehículo Especializado', vigencia_tia: '2027-11-26', activo: true },
    { no_empleado: '37', nombre: 'Milton Azael Gracia Diaz', puesto: 'Operador', activo: false },
  ] });
  await p.w.loadOperadoresAerocaresData();
  await listo();
  const caja = p.caja();
  expect(caja.querySelectorAll('.op-card.is-activo')).toHaveLength(1);
  expect(caja.textContent).toContain('Inactivos (1)');
  caja.querySelector('[data-op-filtro="inactivos"]').click();
  expect(caja.querySelectorAll('.op-card.is-inactivo')).toHaveLength(1);
  expect(caja.textContent).toContain('Milton Azael Gracia Diaz');
  expect(caja.textContent).not.toContain('Gabriel');
  caja.querySelector('[data-op-filtro="todos"]').click();
  const buscar = caja.querySelector('[data-op-buscar]');
  buscar.value = '1606';
  buscar.dispatchEvent(new p.w.Event('input'));
  expect(caja.querySelectorAll('.op-card')).toHaveLength(1);
});

test('el SQL pasa la lista anterior como inactiva', () => {
  const sql = leer('db/aerocares_operadores.sql');
  expect(sql).toMatch(/FROM public\."Operadores Aerocares"/);
  expect(sql).toMatch(/'Operador', false, 1000/);
});

describe('posiciones', () => {
  test('115A, 115B, 116A y 116B en orden, y sugeridas al capturar la orden', async () => {
    const p = pantalla({ posiciones: ['116B', '101', '115A', '116A', '115B', '102'].map((x) => ({ posicion: x, tipo: null, datos: {}, activo: true })) });
    await p.w.loadPosicionesAerocaresData();
    await listo();
    const caja = p.w.document.getElementById('table-posiciones-aerocares-container');
    const codigos = [...caja.querySelectorAll('.pos-tile__cod')].map((e) => e.textContent);
    expect(codigos).toEqual(['101', '102', '115A', '115B', '116A', '116B']);
    const opciones = [...p.w.document.querySelectorAll('#ao-posicion-list option')].map((o) => o.value);
    expect(opciones).toEqual(expect.arrayContaining(['115A', '115B', '116A', '116B']));
  });

  test('sin la tabla nueva, toma las posiciones de la tabla anterior', async () => {
    const p = pantalla({ posicionesAnteriores: [{ id: 1, 'Posición': 'R-01', Tipo: 'Remota', created_at: 'x' }] });
    await p.w.loadPosicionesAerocaresData();
    await listo();
    const caja = p.w.document.getElementById('table-posiciones-aerocares-container');
    expect(caja.querySelector('.pos-tile__cod').textContent).toBe('R-01');
    expect(caja.textContent).toContain('Remota');
  });

  test('el SQL agrega las cuatro posiciones y copia las anteriores', () => {
    const sql = leer('db/aerocares_posiciones.sql');
    expect(sql).toContain("('115A'), ('115B'), ('116A'), ('116B')");
    expect(sql).toMatch(/FROM public\."Posiciones Aerocares" t/);
  });
});
