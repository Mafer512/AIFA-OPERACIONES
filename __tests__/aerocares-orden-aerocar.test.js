/**
 * Orden de servicio Aerocares: el aerocar se elige del catálogo con el combo
 * bonito (no con la lista nativa del navegador) y es obligatorio en cada
 * renglón que se llena. La posición también se elige del catálogo.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const raiz = path.resolve(__dirname, '..');
const leer = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');

function seccion() {
  const idx = leer('index.html');
  const a = idx.indexOf('<div class="tab-pane fade show active" id="pane-mech-aerocares"');
  const re = /<div\b|<\/div>/g;
  re.lastIndex = a;
  let prof = 0, m, fin = a;
  while ((m = re.exec(idx))) {
    prof += m[0] === '</div>' ? -1 : 1;
    if (prof === 0) { fin = re.lastIndex; break; }
  }
  return idx.slice(a, fin);
}

async function pagina() {
  const w = new JSDOM(`<!doctype html><body>${seccion()}</body>`, { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true }).window;
  const inserts = [];
  const datos = {
    Aerocares: [
      { id: 2, aerocar: 'AIFA-58', estado: 'Operativo' },
      { id: 1, aerocar: 'AIFA-57', estado: 'Operativo' },
      { id: 3, aerocar: 'AIFA-60', estado: 'En mantenimiento' },
    ],
    aerocares_posiciones: [{ posicion: '115B', tipo: null, datos: {}, activo: true }, { posicion: '115A', tipo: null, datos: {}, activo: true }],
  };
  const q = (t) => {
    const o = {
      select() { return o; }, order() { return o; }, eq() { return o; }, limit() { return o; }, gte() { return o; }, lte() { return o; },
      ilike() { return o; }, maybeSingle() { return o; }, single() { return o; },
      insert(f) { inserts.push([t, f]); return o; },
      then(ok) { return Promise.resolve({ data: datos[t] || [], error: null, count: (datos[t] || []).length }).then(ok); },
    };
    return o;
  };
  w.ensureSupabaseClient = async () => ({ from: q, auth: { getUser: async () => ({ data: { user: null } }) }, rpc: async () => ({ data: null, error: null }) });
  w.bootstrap = { Tab: { getOrCreateInstance: () => ({ show() {} }) }, Modal: function () { return { show() {}, hide() {} }; } };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.eval(leer('js/combo-bonito.js'));
  w.eval(leer('js/aerocares.js'));
  w.eval(leer('js/abordadores-registro.js'));
  for (let i = 0; i < 15; i++) await new Promise((r) => setTimeout(r, 0));
  return { w, d: w.document, inserts };
}

test('cada renglón elige su aerocar de un combo con el catálogo, agrupado por estado', async () => {
  const { d } = await pagina();
  const sels = d.querySelectorAll('#ao-operaciones-body select[name="ao-aerocar"]');
  expect(sels.length).toBe(3);
  expect(sels[0].required).toBe(true);
  expect(sels[0].dataset.cb).toBe('1');                       // combo bonito, no lista nativa
  expect(sels[0].closest('.cb-wrap').querySelector('.cb-btn')).not.toBeNull();
  const grupos = [...sels[0].querySelectorAll('optgroup')].map((g) => g.label);
  expect(grupos).toEqual(['Operativo', 'En mantenimiento']);
  expect([...sels[0].querySelectorAll('optgroup')[0].children].map((o) => o.value)).toEqual(['AIFA-57', 'AIFA-58']);
  expect(d.querySelector('#ao-operaciones-body input[list="ao-aerocar-list"]')).toBeNull();
});

test('no se guarda si un renglón llenado no tiene aerocar', async () => {
  const { w, d, inserts } = await pagina();
  d.getElementById('ao-no-vuelo').value = '7428';
  d.querySelector('[name="ao-operador"]').value = 'PEREZ';
  d.getElementById('form-orden-aerocar').dispatchEvent(new w.Event('submit', { cancelable: true }));
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  expect(d.getElementById('ao-form-feedback').textContent).toContain('Selecciona el aerocar');
  expect(d.querySelector('#ao-operaciones-body select[name="ao-aerocar"]').classList.contains('is-invalid')).toBe(true);
  expect(inserts.filter(([t]) => t === 'ordenes_servicio_aerocares')).toHaveLength(0);
});

test('tampoco se guarda sin ningún aerocar', async () => {
  const { w, d, inserts } = await pagina();
  d.getElementById('ao-no-vuelo').value = '7428';
  d.getElementById('form-orden-aerocar').dispatchEvent(new w.Event('submit', { cancelable: true }));
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  expect(d.getElementById('ao-form-feedback').textContent).toContain('al menos un aerocar');
  expect(inserts.filter(([t]) => t === 'ordenes_servicio_aerocares')).toHaveLength(0);
});

test('la posición también se elige del catálogo, con opción de escribir otra', async () => {
  const { d } = await pagina();
  const pos = d.getElementById('ao-posicion');
  expect(pos.tagName).toBe('SELECT');
  expect(pos.dataset.cb).toBe('1');
  const valores = [...pos.options].map((o) => o.value);
  expect(valores).toEqual(['', '115A', '115B', '__otra']);
});

test('los ejemplos de la boleta se ven en gris claro', () => {
  const css = leer('aerocares.css');
  expect(css).toMatch(/#form-orden-aerocar input::placeholder[\s\S]*?color: #b9c3d1/);
});
