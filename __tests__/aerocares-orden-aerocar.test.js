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

const esperar = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** Realtime falso: lo que una tableta manda por un canal lo reciben las demás del mismo canal. */
function crearHub() {
  const salas = new Map();
  const presencia = (n) => {
    const est = {};
    (salas.get(n) || new Set()).forEach((c) => { if (c._pres) est[c._key] = [c._pres]; });
    return est;
  };
  const avisarPresencia = (n) => (salas.get(n) || new Set()).forEach((c) => c._presCb.forEach((cb) => setTimeout(cb)));
  const hub = {
    enviados: [],
    canal(nombre, cfg) {
      return {
        _key: (cfg && cfg.config && cfg.config.presence && cfg.config.presence.key) || String(Math.random()),
        _bc: [], _presCb: [], _pres: null,
        on(tipo, filtro, cb) { if (tipo === 'broadcast') this._bc.push([filtro.event, cb]); else this._presCb.push(cb); return this; },
        subscribe(cb) {
          if (!salas.has(nombre)) salas.set(nombre, new Set());
          salas.get(nombre).add(this);
          this._nombre = nombre;
          setTimeout(() => { if (cb) cb('SUBSCRIBED'); this._presCb.forEach((f) => f()); });   // al entrar llega el estado de presence
          return this;
        },
        send(m) {
          const payload = JSON.parse(JSON.stringify(m.payload));
          hub.enviados.push(payload);
          (salas.get(nombre) || new Set()).forEach((o) => {
            if (o !== this) o._bc.forEach(([ev, cb]) => ev === m.event && setTimeout(() => cb({ payload })));
          });
          return Promise.resolve('ok');
        },
        track(st) { this._pres = st; avisarPresencia(nombre); return Promise.resolve('ok'); },
        untrack() { this._pres = null; avisarPresencia(nombre); return Promise.resolve('ok'); },
        presenceState() { return presencia(nombre); },
      };
    },
    quitar(c) { if (c && c._nombre) { salas.get(c._nombre).delete(c); avisarPresencia(c._nombre); } },
  };
  return hub;
}

async function pagina(opc = {}) {
  const w = new JSDOM(`<!doctype html><body>${seccion()}</body>`, { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true }).window;
  const inserts = [];
  const datos = {
    Aerocares: [
      { id: 2, aerocar: 'AIFA-58', estado: 'Operativo' },
      { id: 1, aerocar: 'AIFA-57', estado: 'Operativo' },
      { id: 3, aerocar: 'AIFA-60', estado: 'En mantenimiento' },
    ],
    aerocares_posiciones: [{ posicion: '115B', tipo: null, datos: {}, activo: true }, { posicion: '115A', tipo: null, datos: {}, activo: true }],
    aerocares_operadores: [
      { no_empleado: '1606', nombre: 'Gabriel Guadalupe Hernández Sánchez', activo: true, orden: 1 },
      { no_empleado: '1706', nombre: 'Evelin Tlateshi Peña Juarez', activo: true, orden: 2 },
    ],
    ordenes_servicio_aerocares: opc.historial || [],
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
  const cliente = { from: q, auth: { getUser: async () => ({ data: { user: { user_metadata: { username: 'cobus' } } } }) }, rpc: async (fn) => (fn === 'aerocares_folio_sugerido' && opc.folioServidor ? { data: opc.folioServidor, error: null } : { data: null, error: { message: 'no existe' } }) };
  if (opc.hub) {
    cliente.channel = (n, cfg) => opc.hub.canal(n, cfg);
    cliente.removeChannel = async (c) => opc.hub.quitar(c);
  }
  if (opc.coordinadorGuardado) w.localStorage.setItem('aifa.aerocares.coordinador', opc.coordinadorGuardado);
  w.ensureSupabaseClient = async () => cliente;
  w.bootstrap = { Tab: { getOrCreateInstance: () => ({ show() {} }) }, Modal: function () { return { show() {}, hide() {} }; } };
  w.HTMLCanvasElement.prototype.getContext = () => null;
  w.eval(leer('js/combo-bonito.js'));
  w.eval(leer('js/firma-grande.js'));
  w.eval(leer('js/aerocares.js'));
  w.eval(leer('js/abordadores-registro.js'));
  w.eval(leer('js/aerocares-colabora.js'));
  for (let i = 0; i < 15; i++) await esperar();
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
  d.querySelector('[name="ao-operador"]').value = 'Evelin Tlateshi Peña Juarez';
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

test('el operador se elige del catálogo de operadores vigentes, con opción de escribir otro', async () => {
  const { w, d } = await pagina();
  const sel = d.querySelector('#ao-operaciones-body select[name="ao-operador"]');
  expect(sel.dataset.cb).toBe('1');
  expect([...sel.options].map((o) => o.value)).toEqual(['', 'Gabriel Guadalupe Hernández Sánchez', 'Evelin Tlateshi Peña Juarez', '__otro']);
  w.prompt = () => 'ramírez soto';
  sel.value = '__otro';
  sel.dispatchEvent(new w.Event('change', { bubbles: true }));
  expect(sel.value).toBe('ramírez soto');
});

test('el nombre del coordinador se puede escribir y la tableta recuerda el último (no la cuenta "cobus")', async () => {
  const { d } = await pagina();
  const c = d.getElementById('ao-coordinador');
  expect(c.readOnly).toBe(false);
  expect(c.value).toBe('');
  const { d: d2 } = await pagina({ coordinadorGuardado: 'Ing. Pedro Ruiz' });
  expect(d2.getElementById('ao-coordinador').value).toBe('Ing. Pedro Ruiz');
});

test('tocar un recuadro de firma abre la firma grande; lo firmado y el nombre quedan en la boleta', async () => {
  const { w, d } = await pagina();
  const caja = d.getElementById('ao-sig-coordinador').parentElement;
  expect(caja.classList.contains('sig-caja')).toBe(true);
  expect(caja.dataset.vacia).toBe('1');
  caja.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await esperar();
  const panel = d.querySelector('.fg-fondo');
  expect(panel).not.toBeNull();
  expect(panel.textContent).toContain('Firma del coordinador');
  const nombre = panel.querySelector('#fg-nombre-in');
  nombre.value = 'Ing. Pedro Ruiz';
  panel.querySelector('[data-fg="aceptar"]').click();
  await esperar();
  expect(d.querySelector('.fg-fondo')).toBeNull();
  expect(d.getElementById('ao-coordinador').value).toBe('Ing. Pedro Ruiz');

  // Con una firma ya hecha (la firma grande la entrega recortada).
  w.FirmaGrande = { abrir: async () => ({ firma: 'data:image/png;base64,FIRMA', nombre: 'Ing. Pedro Ruiz' }), abierta: false };
  caja.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await esperar(); await esperar();
  expect(w.aoBoleta.estado().firmas['s:ao-sig-coordinador']).toBe('data:image/png;base64,FIRMA');
  expect(caja.dataset.vacia).toBe('0');
  d.querySelector('.sig-clear-btn[data-sig="ao-sig-coordinador"]').click();
  expect(w.aoBoleta.estado().firmas['s:ao-sig-coordinador']).toBe('');
});

test('la firma grande ignora la palma cuando se firma con lapicero', async () => {
  const { w, d } = await pagina();
  const vistos = [];
  w.SignaturePad = function (canvas) {
    canvas.addEventListener('pointerdown', (e) => vistos.push(e.pointerType));
    return { isEmpty: () => true, toData: () => [], fromData() {}, clear() {}, off() {}, addEventListener() {} };
  };
  const p = w.FirmaGrande.abrir({ titulo: 'Prueba' });
  const canvas = d.querySelector('.fg-lienzo canvas');
  const toque = (tipo, id) => {
    const e = new w.MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'pointerType', { value: tipo });
    Object.defineProperty(e, 'pointerId', { value: id });
    canvas.dispatchEvent(e);
    const up = new w.MouseEvent('pointerup', { bubbles: true });
    Object.defineProperty(up, 'pointerType', { value: tipo });
    Object.defineProperty(up, 'pointerId', { value: id });
    canvas.dispatchEvent(up);
  };
  toque('touch', 1);     // antes del lapicero, el dedo sí firma
  toque('pen', 2);
  toque('touch', 3);     // palma: ya no cuenta
  expect(vistos).toEqual(['touch', 'pen']);
  d.querySelector('[data-fg="cancelar"]').click();
  expect(await p).toBeNull();
});

test('accesos rápidos: lo más usado aparece a un toque y el vuelo trae su aerolínea y origen', async () => {
  const historial = [
    { base: 'MOD-H', posicion: '115A', no_vuelo: '7428', origen_destino: 'TIJ', aerolinea: 'VIV', tipo_vuelo: 'nacional' },
    { base: 'MOD-H', posicion: '115B', no_vuelo: '1180', origen_destino: 'CUN', aerolinea: 'AMX', tipo_vuelo: 'nacional' },
    { base: 'MOD-G', posicion: '115A', no_vuelo: '7428', origen_destino: 'TIJ', aerolinea: 'VIV', tipo_vuelo: 'nacional' },
  ];
  const { w, d } = await pagina({ historial });
  const chips = [...d.querySelectorAll('.ao-accesos[data-para="ao-base"] .ao-chip')].map((b) => b.dataset.v);
  expect(chips).toEqual(['MOD-H', 'MOD-G']);
  d.querySelector('.ao-accesos[data-para="ao-base"] .ao-chip').click();
  expect(d.getElementById('ao-base').value).toBe('MOD-H');
  d.querySelector('.ao-accesos[data-para="ao-posicion"] .ao-chip[data-v="115A"]').click();
  expect(d.getElementById('ao-posicion').value).toBe('115A');
  const v = d.getElementById('ao-no-vuelo');
  v.value = '7428';
  v.dispatchEvent(new w.Event('change', { bubbles: true }));
  expect(d.getElementById('ao-aerolinea').value).toBe('VIV');
  expect(d.getElementById('ao-origen-destino').value).toBe('TIJ');
  expect(d.getElementById('ao-vuelo-hint').textContent).toContain('7428');
});

test('dos tabletas llenan la misma boleta a la vez', async () => {
  const hub = crearHub();
  const A = await pagina({ hub });
  const B = await pagina({ hub });

  // A comparte; B la ve en la lista y se une.
  A.d.getElementById('ao-no-vuelo').value = '7428';
  A.d.getElementById('ao-no-vuelo').dispatchEvent(new A.w.Event('input', { bubbles: true }));
  const codigo = await A.w.aerocaresColabora.compartir();
  expect(codigo).toMatch(/^\d{4}$/);
  await esperar(50);
  B.d.getElementById('ao-colab-btn').click();
  await esperar(1000);
  const enLista = B.d.querySelector(`[data-colab-unir="${codigo}"]`);
  expect(enLista).not.toBeNull();
  expect(enLista.textContent).toContain('7428');
  enLista.click();
  await esperar(80);
  expect(B.d.getElementById('ao-no-vuelo').value).toBe('7428');
  expect(B.w.aerocaresColabora.sesion.esperando).toBe(false);
  expect(B.d.querySelectorAll('#ao-operaciones-body tr').length).toBe(A.d.querySelectorAll('#ao-operaciones-body tr').length);

  // B elige aerocar en el primer renglón; A lo ve.
  const selB = B.d.querySelector('#ao-operaciones-body select[name="ao-aerocar"]');
  selB.value = 'AIFA-58';
  selB.dispatchEvent(new B.w.Event('change', { bubbles: true }));
  // A escribe la matrícula y agrega un renglón.
  const mat = A.d.getElementById('ao-matricula');
  mat.value = 'XA-VXU';
  mat.dispatchEvent(new A.w.Event('input', { bubbles: true }));
  A.d.getElementById('ao-btn-add-row').click();
  await esperar(300);
  expect(A.d.querySelector('#ao-operaciones-body select[name="ao-aerocar"]').value).toBe('AIFA-58');
  expect(B.d.getElementById('ao-matricula').value).toBe('XA-VXU');
  expect(B.d.querySelectorAll('#ao-operaciones-body tr').length).toBe(4);

  // Firma desde B: llega a A.
  B.w.FirmaGrande = { abrir: async () => ({ firma: 'data:image/png;base64,OPER' }), abierta: false };
  B.d.querySelector('#ao-operaciones-body .sig-caja').dispatchEvent(new B.w.MouseEvent('click', { bubbles: true }));
  await esperar(300);
  const filaA = A.d.querySelector('#ao-operaciones-body tr');
  expect(A.w.aoBoleta.estado().firmas[`row:${filaA.dataset.key}:firma`]).toBe('data:image/png;base64,OPER');

  // A guarda: B queda en blanco con los mismos renglones.
  A.d.getElementById('form-orden-aerocar').dispatchEvent(new A.w.Event('submit', { cancelable: true }));
  await esperar(400);
  expect(A.inserts.filter(([t]) => t === 'ordenes_servicio_aerocares')).toHaveLength(1);
  expect(B.inserts.filter(([t]) => t === 'ordenes_servicio_aerocares')).toHaveLength(0);
  expect(B.d.getElementById('ao-no-vuelo').value).toBe('');
  expect(B.d.getElementById('ao-form-feedback').textContent).toContain('La otra tableta guardó');
  const claves = (doc) => [...doc.querySelectorAll('#ao-operaciones-body tr')].map((tr) => tr.dataset.key);
  expect(claves(B.d)).toEqual(claves(A.d));
}, 15000);

test('si las dos tabletas cambian el mismo campo a la vez, ambas terminan con el mismo valor', async () => {
  const hub = crearHub();
  const A = await pagina({ hub });
  const B = await pagina({ hub });
  const codigo = await A.w.aerocaresColabora.compartir();
  await esperar(30);
  await B.w.aerocaresColabora.unirme(codigo);
  await esperar(100);
  const poner = (T, v) => {
    const el = T.d.getElementById('ao-base');
    el.value = v;
    el.dispatchEvent(new T.w.Event('input', { bubbles: true }));
  };
  poner(A, 'MOD-A');
  poner(B, 'MOD-B');
  await esperar(400);
  const a = A.d.getElementById('ao-base').value;
  expect(B.d.getElementById('ao-base').value).toBe(a);
  expect(['MOD-A', 'MOD-B']).toContain(a);
  // Luego, un cambio normal se ve en la otra.
  poner(B, 'MOD-H');
  await esperar(300);
  expect(A.d.getElementById('ao-base').value).toBe('MOD-H');
  await B.w.aerocaresColabora.salir();
  await esperar(50);
  expect(B.w.aerocaresColabora.sesion).toBeNull();
}, 10000);

async function guardar(T) {
  const sel = T.d.querySelector('#ao-operaciones-body select[name="ao-aerocar"]');
  sel.value = 'AIFA-57';
  T.d.getElementById('ao-no-vuelo').value = '7428';
  T.d.getElementById('form-orden-aerocar').dispatchEvent(new T.w.Event('submit', { cancelable: true }));
  for (let i = 0; i < 10; i++) await esperar();
  return T.inserts.filter(([t]) => t === 'ordenes_servicio_aerocares').map(([, f]) => f[0]);
}

test('folio: sigue el consecutivo aunque haya folios vacíos o "AUTO" (antes siempre salía 000001)', async () => {
  const T = await pagina({ historial: [{ folio: 'AUTO' }, { folio: null }, { folio: '000012' }, { folio: '000005' }] });
  const f = T.d.getElementById('ao-folio');
  expect(f.readOnly).toBe(false);
  expect(f.value).toBe('000013');
  expect(T.d.getElementById('ao-folio-modo').textContent).toContain('automático');
});

test('folio: con la función de la base, el automático lo asigna la base al guardar', async () => {
  const T = await pagina({ folioServidor: '000001' });
  expect(T.d.getElementById('ao-folio').value).toBe('000001');
  const [p] = await guardar(T);
  expect(p.folio).toBeNull();
});

test('folio: se puede escribir a mano y volver al automático', async () => {
  const T = await pagina({ folioServidor: '000007' });
  const f = T.d.getElementById('ao-folio');
  f.value = '4521';
  f.dispatchEvent(new T.w.Event('input', { bubbles: true }));
  expect(f.dataset.auto).toBe('0');
  expect(T.d.getElementById('ao-folio-modo').textContent).toContain('a mano');
  expect(T.d.getElementById('ao-folio-auto').hidden).toBe(false);
  const [p] = await guardar(T);
  expect(p.folio).toBe('4521');

  const T2 = await pagina({ folioServidor: '000007' });
  const f2 = T2.d.getElementById('ao-folio');
  f2.value = '99';
  f2.dispatchEvent(new T2.w.Event('input', { bubbles: true }));
  T2.d.getElementById('ao-folio-auto').click();
  expect(f2.value).toBe('000007');
  expect(f2.dataset.auto).toBe('1');
});
