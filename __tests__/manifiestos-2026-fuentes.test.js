/**
 * @jest-environment jsdom
 *
 * Manifiestos BD, período 2026: de dónde salen los datos y cómo se piden.
 *
 * 2026 se arma con las mismas fuentes y la misma frontera que Estadística:
 *   · maestra_manifiestos (histórico), FECHA AAAA-MM-DD, hasta el corte;
 *   · "Conciliación Manifiestos" (captura), FECHA DD/MM/AAAA, después del corte.
 * Antes se leía maestra_operaciones (congelada desde el 12 sep 2026) con ~49
 * consultas simultáneas cada vez que alguien abría la app. Aquí se comprueba:
 *   · que abrir la app no pide nada,
 *   · que al entrar se respeta la frontera, renglón por renglón,
 *   · que se pagina por id, sin ráfagas (a lo más dos consultas a la vez),
 *   · y que FECHA y MES quedan en el formato que usan las gráficas.
 */

const path = require('path');

const raiz = path.resolve(__dirname, '..');
const CORTE = '2026-07-31';

const historico = (id, fecha) => ({
  id, 'MES': 'Marzo', 'FECHA': fecha, 'TIPO DE MANIFIESTO': 'Llegada', 'AEROLINEA': 'VOLARIS',
  'TIPO DE OPERACIÓN': 'Nacional', '# DE VUELO': 'Y4' + id, 'DESTINO / ORIGEN': 'CUN',
  'HR. DE OPERACIÓN': '08:30', 'TOTAL PAX': 100,
});
const captura = (id, fecha) => ({
  id, 'MES': 'Julio', 'FECHA': fecha, 'TIPO DE MANIFIESTO': 'Salida', 'AEROLINEA': 'VIVA AEROBUS',
  'TIPO DE OPERACIÓN': 'Nacional', '# DE VUELO': 'VB' + id, 'DESTINO / ORIGEN': 'GDL',
  'HR. DE OPERACIÓN': '10:15', 'TOTAL PAX': 150, 'MATRÍCULA': 'XA-VBA',
});

// 2,500 del histórico antes del corte y uno que ya cae del otro lado.
const HISTORICO = Array.from({ length: 2500 }, (_, i) => historico(i + 1, '2026-03-10'));
HISTORICO.push(historico(2501, '2026-08-05'));
// En Conciliación, uno de antes del corte (no cuenta) y dos de después.
const CAPTURA = [captura(1, '15/07/2026'), captura(2, '05/08/2026'), captura(3, '20/12/2026')];
// Septiembre: manifiestos sin "TIPO DE OPERACIÓN" capturado, para la deducción.
const sinTipo = (id, manifiesto, extremo) => ({
  ...captura(id, '10/09/2026'), 'TIPO DE MANIFIESTO': manifiesto,
  'TIPO DE OPERACIÓN': null, 'DESTINO / ORIGEN': extremo, '# DE VUELO': 'SIN' + id,
});
CAPTURA.push(
  sinTipo(10, 'Llegada', 'CUN'),        // México → Nacional
  sinTipo(11, 'Salida', 'SDQ'),         // otro país → Internacional
  sinTipo(12, 'Salida', 'MMMY'),        // OACI MMxx → Nacional sin catálogo
  sinTipo(13, 'Llegada', 'ZZZ'),        // no está en el catálogo → se queda vacío
  { ...sinTipo(14, 'Salida', 'SDQ'), 'TIPO DE OPERACIÓN': 'Nacional' }  // lo capturado manda
);
const AEROPUERTOS = [{ iata: 'CUN', pais: 'México' }, { iata: 'SDQ', pais: 'República Dominicana' }];

const pedidas = [];
let abiertas = 0;
let maxAbiertas = 0;

function supabaseQueAnota() {
  return {
    rpc(nombre) {
      pedidas.push({ rpc: nombre });
      return Promise.resolve({ data: CORTE, error: null });
    },
    from(tabla) {
      const p = { tabla, filtros: [] };
      pedidas.push(p);
      const q = {
        _despuesDe: 0, _limite: Infinity,
        select(c) { p.select = c; return q; },
        gte(c, v) { p.filtros.push(['gte', c, v]); return q; },
        lte(c, v) { p.filtros.push(['lte', c, v]); return q; },
        or(v) { p.filtros.push(['or', v]); return q; },
        not(c, op, v) { p.filtros.push(['not', c, op, v]); return q; },
        order() { return q; },
        gt(_c, v) { q._despuesDe = v; return q; },
        limit(n) { q._limite = n; return q; },
        range() { p.filtros.push(['range']); return q; },
        then(ok, no) {
          if (tabla === 'catalogo_aeropuertos') {
            return Promise.resolve({ data: AEROPUERTOS, error: null }).then(ok, no);
          }
          abiertas++;
          maxAbiertas = Math.max(maxAbiertas, abiertas);
          const filas = tabla === 'maestra_manifiestos' ? HISTORICO
            : tabla === 'Conciliación Manifiestos' ? CAPTURA : [];
          const data = filas.filter(r => r.id > q._despuesDe).slice(0, q._limite);
          return new Promise(r => setTimeout(r, 5))
            .then(() => { abiertas--; return { data, error: null }; })
            .then(ok, no);
        },
      };
      return q;
    },
  };
}

const FIXTURE = `
  <button id="aops-tab-manifiestos"></button>
  <div id="aops-pane-manifiestos"></div>
  <div id="mdb-overlay" class="d-none"><span id="mdb-overlay-text"></span></div>
  <button class="btn btn-outline-primary mdb-period-btn" data-table="Base de datos Manifiestos 2025" id="mdb-period-2025"></button>
  <button class="btn btn-primary mdb-period-btn" data-table="manifiestos_2026" id="mdb-period-2026"></button>
  <span id="mdb-period-label"></span>
  <select id="mdb-filter-year"><option value="" selected></option></select>
  <select id="mdb-filter-month"><option value="" selected></option><option value="03"></option><option value="08"></option><option value="09"></option></select>
  <select id="mdb-filter-direction"><option value="" selected></option></select>
  <select id="mdb-filter-optype"><option value="" selected></option></select>
  <input type="hidden" id="mdb-filter-airline" value="">
  <div class="d-none" id="mdb-filter-origen-wrap"><select id="mdb-filter-origen"><option value="" selected></option></select></div>
  <span id="mdb-record-count"></span>
  <ul id="mdb-sub-tabs">
    <li><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#mdb-sub-datos"></button></li>
  </ul>
  <table><thead id="mdb-main-thead"></thead><tbody id="mdb-main-tbody"></tbody></table>
  <span id="mdb-table-info"></span><div id="mdb-pagination"></div>
`;

const espera = (ms) => new Promise(r => setTimeout(r, ms));
const esperaA = (cond, ms = 5000) => new Promise((ok, no) => {
  const fin = Date.now() + ms;
  const tic = () => cond() ? ok() : (Date.now() > fin ? no(new Error('nunca terminó de cargar')) : setTimeout(tic, 20));
  tic();
});
const info = () => document.getElementById('mdb-table-info').textContent;
const de = (tabla) => pedidas.filter(p => p.tabla === tabla);

let pedidasAlAbrir;

beforeAll(async () => {
  document.body.innerHTML = FIXTURE;
  class ChartFalso { constructor() { this.data = {}; } destroy() {} static register() {} static unregister() {} }
  window.Chart = ChartFalso;
  global.Chart = ChartFalso;
  window.supabaseClient = supabaseQueAnota();

  require(path.join(raiz, 'js/manifiestos-maestra.js'));
  require(path.join(raiz, 'js/manifiestos-analisis.js'));
  document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await espera(300);
  pedidasAlAbrir = pedidas.length;

  document.getElementById('aops-tab-manifiestos').click();
  await esperaA(() => /registros/.test(info()));
});

describe('cuándo se piden los datos', () => {
  test('abrir la app no pide nada: sólo entrar a la pestaña', () => {
    expect(pedidasAlAbrir).toBe(0);
    expect(pedidas.length).toBeGreaterThan(0);
  });

  test('nunca se toca maestra_operaciones', () => {
    expect(pedidas.map(p => p.tabla)).not.toContain('maestra_operaciones');
  });
});

describe('la frontera es la de Estadística', () => {
  test('se lee el corte de fn_fecha_corte_maestra', () => {
    expect(pedidas).toContainEqual({ rpc: 'fn_fecha_corte_maestra' });
  });

  test('el histórico se pide de enero al corte', () => {
    const p = de('maestra_manifiestos')[0];
    expect(p.filtros).toContainEqual(['gte', 'FECHA', '2026-01-01']);
    expect(p.filtros).toContainEqual(['lte', 'FECHA', CORTE]);
  });

  test('la captura se pide de agosto a diciembre, sin los informativos', () => {
    const p = de('Conciliación Manifiestos')[0];
    const or = p.filtros.find(f => f[0] === 'or')[1];
    expect(or).toBe(['08', '09', '10', '11', '12'].map(m => 'FECHA.like.*/' + m + '/2026').join(','));
    expect(p.filtros).toContainEqual(['not', 'INFORMATIVO', 'is', true]);
  });

  test('renglón por renglón: ni el histórico después del corte ni la captura antes', () => {
    // 2,500 del histórico + 7 de Conciliación; quedan fuera el histórico del
    // 5 de agosto y la captura del 15 de julio.
    expect(info()).toMatch(/de 2[,.]?507 registros/);
  });

  test('sólo las columnas que usa la pantalla, nunca el jsonb del portal', () => {
    const select = de('Conciliación Manifiestos')[0].select;
    expect(select).toContain('"# DE VUELO"');
    expect(select).toContain('"TOTAL PAX"');
    expect(select).not.toContain('_portal_manifest_data');
    expect(select).not.toBe('*');
  });
});

describe('sin ráfagas', () => {
  test('se pagina por id, de mil en mil, una página tras otra', () => {
    // 2,501 renglones del histórico = 3 páginas; sin OFFSET.
    const paginas = de('maestra_manifiestos');
    expect(paginas).toHaveLength(3);
    paginas.forEach(p => expect(p.filtros).not.toContainEqual(['range']));
  });

  test('a lo más dos consultas abiertas al mismo tiempo (una por tabla)', () => {
    expect(maxAbiertas).toBeLessThanOrEqual(2);
  });
});

describe('formato que entienden las gráficas', () => {
  test('la FECHA de Conciliación pasa a AAAA-MM-DD y el MES sale de esa FECHA', async () => {
    const mes = document.getElementById('mdb-filter-month');
    mes.value = '08';
    mes.dispatchEvent(new window.Event('change', { bubbles: true }));
    await espera(150);
    // Agosto: sólo la captura del 5 de agosto (venía con MES "Julio").
    expect(info()).toMatch(/de 1 registros/);
    const tabla = document.getElementById('mdb-main-tbody').textContent;
    expect(tabla).toContain('2026-08-05');
    expect(tabla).toContain('Agosto');
    expect(tabla).toContain('XA-VBA');   // la matrícula con acento sí se muestra
  });
});

describe('Nacional o Internacional cuando no viene capturado', () => {
  const tipoDe = (vuelo) => {
    const tr = [...document.querySelectorAll('#mdb-main-tbody tr')].find(t => t.textContent.includes(vuelo));
    return tr ? tr.textContent : null;
  };

  beforeAll(async () => {
    const mes = document.getElementById('mdb-filter-month');
    mes.value = '09';
    mes.dispatchEvent(new window.Event('change', { bubbles: true }));
    await espera(150);
  });

  test('el catálogo de aeropuertos se pide una sola vez', () => {
    expect(de('catalogo_aeropuertos')).toHaveLength(1);
  });

  test('a un aeropuerto de México le toca Nacional', () => {
    expect(tipoDe('SIN10')).toContain('Nacional');
  });

  test('a uno de otro país, Internacional', () => {
    expect(tipoDe('SIN11')).toContain('Internacional');
  });

  test('un código OACI MMxx es Nacional', () => {
    expect(tipoDe('SIN12')).toContain('Nacional');
  });

  test('si el aeropuerto no se conoce, no se inventa', () => {
    const fila = tipoDe('SIN13');
    expect(fila).not.toBeNull();
    expect(fila).not.toContain('Nacional');
    expect(fila).not.toContain('Internacional');
  });

  test('lo capturado manda sobre la deducción', () => {
    expect(tipoDe('SIN14')).toContain('Nacional');
    expect(tipoDe('SIN14')).not.toContain('Internacional');
  });
});
