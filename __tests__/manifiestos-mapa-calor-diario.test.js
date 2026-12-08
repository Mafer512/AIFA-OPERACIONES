/**
 * @jest-environment jsdom
 *
 * El mapa de calor de la sub-pestaña Operaciones, ya dibujado.
 *
 * El período 2026 se arma con maestra_manifiestos (hasta el corte) y
 * "Conciliación Manifiestos" (después del corte), y el módulo pinta los dos
 * mapas (pasajeros y operaciones). Aquí se arma un Supabase de mentiras con
 * tres vuelos de mayo de 2026 y se comprueba lo que se ve en pantalla:
 *
 *   · que la tabla salga con las siete columnas de la semana,
 *   · que al cambiar a "Fecha por fecha" salga una columna por día con su
 *     fecha y su día de la semana —que es justo lo que antes no se podía ver—,
 *   · y que la hora de la franja sea la que se capturó, no la del huso local.
 */

const path = require('path');

const raiz = path.resolve(__dirname, '..');

/* Tres manifiestos de mayo de 2026 en maestra_manifiestos, como los entrega
   PostgREST: mayo cae antes del corte (31 jul), así que viven en el histórico. */
const MANIFIESTOS = [
    {
        id: 1, 'MES': 'Mayo', 'FECHA': '2026-05-14', 'TIPO DE MANIFIESTO': 'Llegada',
        'AEROLINEA': 'VIVA Aerobus', 'TIPO DE OPERACIÓN': 'Nacional', '# DE VUELO': '4021',
        'DESTINO / ORIGEN': 'CUN', 'HR. DE OPERACIÓN': '14:30', 'TOTAL PAX': 180,
    },
    {
        id: 2, 'MES': 'Mayo', 'FECHA': '2026-05-15', 'TIPO DE MANIFIESTO': 'Salida',
        'AEROLINEA': 'VIVA Aerobus', 'TIPO DE OPERACIÓN': 'Nacional', '# DE VUELO': '4022',
        'DESTINO / ORIGEN': 'GDL', 'HR. DE OPERACIÓN': '07:10', 'TOTAL PAX': 150,
    },
    {
        id: 3, 'MES': 'Mayo', 'FECHA': '2026-05-21', 'TIPO DE MANIFIESTO': 'Llegada',
        'AEROLINEA': 'Arajet', 'TIPO DE OPERACIÓN': 'Internacional', '# DE VUELO': '990',
        'DESTINO / ORIGEN': 'SDQ', 'HR. DE OPERACIÓN': '14:45', 'TOTAL PAX': 90,
    },
];

const pedidas = [];

/* Un cliente de Supabase apenas suficiente: encadena y al final se puede
   esperar, como el de verdad. Pagina por id como lo hace el módulo. */
function supabaseDeMentiras() {
    return {
        rpc(nombre) {
            pedidas.push('rpc:' + nombre);
            return Promise.resolve({ data: '2026-07-31', error: null });
        },
        from(tabla) {
            pedidas.push(tabla);
            const q = {
                _despuesDe: 0, _limite: Infinity,
                select() { return q; },
                gte() { return q; },
                lte() { return q; },
                or() { return q; },
                not() { return q; },
                order() { return q; },
                gt(_c, valor) { q._despuesDe = valor; return q; },
                limit(n) { q._limite = n; return q; },
                range() { return q; },
                then(resolver) { return Promise.resolve(q._resultado()).then(resolver); },
                _resultado() {
                    const filas = tabla === 'maestra_manifiestos' ? MANIFIESTOS : [];
                    return {
                        data: filas.filter(r => r.id > q._despuesDe).slice(0, q._limite),
                        error: null,
                    };
                },
            };
            return q;
        },
    };
}

const FIXTURE = `
  <button id="aops-tab-manifiestos"></button>
  <div id="mdb-overlay" class="d-none"><span id="mdb-overlay-text"></span></div>
  <div class="btn-group" aria-label="Seleccionar período">
    <button class="btn btn-outline-primary mdb-period-btn" data-table="Base de datos Manifiestos 2025"></button>
    <button class="btn btn-primary mdb-period-btn" data-table="manifiestos_2026" id="mdb-period-2026"></button>
  </div>
  <span id="mdb-period-label"></span>
  <select id="mdb-filter-year"><option value="" selected></option></select>
  <select id="mdb-filter-month"><option value="" selected></option></select>
  <select id="mdb-filter-direction"><option value="" selected></option></select>
  <select id="mdb-filter-optype"><option value="" selected></option></select>
  <select id="mdb-filter-airline"><option value="" selected></option></select>
  <div class="d-none" id="mdb-filter-origen-wrap">
    <select id="mdb-filter-origen">
      <option value="manifiesto" selected>Con manifiesto</option>
      <option value="itinerario">Sólo programados</option>
      <option value="">Todos los registros</option>
    </select>
  </div>
  <ul id="mdb-sub-tabs">
    <li><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#mdb-sub-operaciones"></button></li>
  </ul>
  <span id="ops-kpi-total"></span><span id="ops-kpi-nac"></span><span id="ops-kpi-int"></span>
  <span id="ops-kpi-avg"></span><span id="ops-total-badge"></span>
  <tbody id="ops-tbody-monthly"></tbody><tfoot id="ops-tfoot-monthly"></tfoot>
  <canvas id="ops-chart-monthly"></canvas><canvas id="ops-chart-donut"></canvas>
  <div id="mdb-ops-heatmap-pax"></div>
  <div id="mdb-ops-heatmap-ops"></div>
`;

function esperaA(condicion, ms = 3000) {
    const limite = Date.now() + ms;
    return new Promise((resolve, reject) => {
        const tic = () => {
            if (condicion()) return resolve();
            if (Date.now() > limite) return reject(new Error('el mapa de calor nunca se dibujó'));
            setTimeout(tic, 20);
        };
        tic();
    });
}

let mapaOps;
let mapaPax;

beforeAll(async () => {
    document.body.innerHTML = FIXTURE;

    // Chart.js y el catálogo de aerolíneas no son el tema de esta prueba.
    class ChartFalso {
        constructor() { this.data = {}; }
        destroy() {}
        static register() {}
        static unregister() {}
    }
    window.Chart = ChartFalso;
    global.Chart = ChartFalso;
    window.supabaseClient = supabaseDeMentiras();

    require(path.join(raiz, 'js/manifiestos-maestra.js'));
    require(path.join(raiz, 'js/manifiestos-analisis.js'));
    document.dispatchEvent(new window.Event('DOMContentLoaded'));

    // 2026 ya es el período por omisión; los datos se piden al entrar a la pestaña.
    document.getElementById("aops-tab-manifiestos").click();

    mapaOps = document.getElementById('mdb-ops-heatmap-ops');
    mapaPax = document.getElementById('mdb-ops-heatmap-pax');
    await esperaA(() => mapaOps.querySelector('table'));
});

describe('el mapa de calor por día de la semana', () => {
    test('abre en la vista semanal, con las siete columnas', () => {
        const encabezados = [...mapaOps.querySelectorAll('thead th')].map(th => th.textContent.trim());
        expect(encabezados[0]).toBe('Hora');
        expect(encabezados.slice(1, 8)).toEqual(['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']);
        expect(encabezados[8]).toBe('Total');
    });

    test('sólo dibuja las franjas con actividad', () => {
        const horas = [...mapaOps.querySelectorAll('tbody tr th')].map(th => th.textContent.trim());
        expect(horas).toEqual(['07:00', '14:00', 'Total']);
    });

    test('la hora capturada no se corre al huso del navegador', () => {
        // Los tres vuelos son de las 14:30, 07:10 y 14:45 en hora del aeropuerto.
        // Si se hubieran pasado por Date(), en México caerían a las 08:xx y 01:xx.
        expect(mapaOps.innerHTML).toContain('14:00');
        expect(mapaOps.innerHTML).not.toContain('08:00');
    });

    test('los dos jueves se suman en la misma columna', () => {
        const fila14 = [...mapaOps.querySelectorAll('tbody tr')]
            .find(tr => tr.querySelector('th').textContent.trim() === '14:00');
        const celdas = [...fila14.querySelectorAll('td')].map(td => td.textContent.trim());
        expect(celdas[3]).toBe('2');   // jueves: el vuelo del 14 y el del 21
        expect(celdas[7]).toBe('2');   // total del renglón (la hora es <th>)
    });

    test('el de pasajeros cuenta pasajeros, no vuelos', () => {
        const fila14 = [...mapaPax.querySelectorAll('tbody tr')]
            .find(tr => tr.querySelector('th').textContent.trim() === '14:00');
        expect([...fila14.querySelectorAll('td')][3].textContent.trim()).toBe('270');
    });
});

describe('el mapa de calor día por día', () => {
    beforeAll(async () => {
        mapaOps.querySelector('button[data-mdbhm-vista="fecha"]').click();
        await esperaA(() => mapaOps.querySelector('th[style*="min-width"]'));
    });

    test('cada día tiene su propia columna, con fecha y día de la semana', () => {
        const encabezados = [...mapaOps.querySelectorAll('thead th')].map(th => th.textContent.trim());
        expect(encabezados[0]).toBe('Hora');
        expect(encabezados.slice(1, 4)).toEqual(['14 MayJue', '15 MayVie', '21 MayJue']);
        expect(encabezados[4]).toBe('Total');
    });

    test('ahora sí se distinguen los dos jueves', () => {
        const fila14 = [...mapaOps.querySelectorAll('tbody tr')]
            .find(tr => tr.querySelector('th').textContent.trim() === '14:00');
        const celdas = [...fila14.querySelectorAll('td')].map(td => td.textContent.trim());
        expect(celdas[0]).toBe('1');   // jueves 14
        expect(celdas[1]).toBe('0');   // viernes 15
        expect(celdas[2]).toBe('1');   // jueves 21
    });

    test('se elige el mes que se dibuja', () => {
        const meses = [...mapaOps.querySelectorAll('button[data-mdbhm-mes]')].map(b => b.dataset.mdbhmMes);
        expect(meses).toEqual(['2026-05']);
        expect(mapaOps.innerHTML).toContain('Mayo 2026');
    });

    test('cada mapa recuerda su vista por separado', () => {
        // El de pasajeros se quedó en la semanal: cambiar uno no mueve al otro.
        expect(mapaPax.querySelector('button[data-mdbhm-semana]')).not.toBeNull();
        expect(mapaPax.querySelector('button[data-mdbhm-mes]')).toBeNull();
    });
});

describe('la fuente de los datos', () => {
    test('el filtro de "Registros" no aplica: todo lo de 2026 son manifiestos', () => {
        expect(document.getElementById('mdb-filter-origen-wrap').classList.contains('d-none')).toBe(true);
    });

    test('2026 sale de maestra_manifiestos y Conciliación, nunca de maestra_operaciones', () => {
        expect(pedidas).toContain('rpc:fn_fecha_corte_maestra');
        expect(pedidas).toContain('maestra_manifiestos');
        expect(pedidas).toContain('Conciliación Manifiestos');
        expect(pedidas).not.toContain('maestra_operaciones');
    });
});
