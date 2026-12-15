/**
 * @jest-environment jsdom
 *
 * Seguimiento · validación por niveles (js/seguimiento.js + db/seguimiento_cadena.sql):
 * al entregar, la tarea lleva su cadena según el organigrama (Coordinación →
 * Gerencia → Subdirección → Dirección) y cada quien la valida cuando le toca.
 *
 * Los nombres y correos de aquí son inventados.
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const enDias = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

const YO = 'ana.demo@ejemplo.mx';
const GERENTE = 'gerente.demo@ejemplo.mx';
const DIRECTOR = 'director.demo@ejemplo.mx';

function fakeSupabase(db) {
    const llamadas = [];
    let n = 0;
    function correr(q) {
        llamadas.push(q);
        const filas = db[q.tabla] || (db[q.tabla] = []);
        const coincide = r => q.filtros.every(([c, v]) => r[c] === v);
        if (q.op === 'insert') {
            const nuevas = [].concat(q.datos).map(p => Object.assign({ id: 'n' + (++n), folio: 900 + n, estatus: 'pendiente', checklist: [], evidencias: [], etiquetas: [] }, p));
            filas.push(...nuevas);
            return { data: q.uno ? Object.assign({}, nuevas[0]) : nuevas, error: null };
        }
        if (q.op === 'update') {
            const hits = filas.filter(coincide);
            hits.forEach(r => {
                Object.assign(r, q.datos);
                // Como la base: quien no valida, al «completar», entrega.
                if (r.estatus === 'completada') r.estatus = 'por_validar';
                if (q.datos.cadena && r.estatus === 'por_validar') r.cadena_paso = r.cadena.findIndex(p => p.email);
            });
            return { data: q.uno ? (hits[0] ? Object.assign({}, hits[0]) : null) : hits, error: null };
        }
        const data = filas.filter(coincide).map(r => Object.assign({}, r));
        return { data: q.uno ? data[0] || null : data, error: null };
    }
    const cliente = {
        llamadas,
        rpcs: [],
        rpc: jest.fn(async (nombre, args) => {
            cliente.rpcs.push([nombre, args]);
            if (nombre === 'seguimiento_responsables') return { data: db.responsables, error: null };
            if (nombre === 'seguimiento_validar_paso') {
                const t = db.seguimiento_tareas.find(x => x.id === args.p_id);
                t.cadena = t.cadena.map((p, i) => (i === t.cadena_paso ? Object.assign({}, p, { estado: 'validada', por_nombre: 'Ana Demo Prueba' }) : p));
                t.cadena_paso = t.cadena_paso + 1;
                return { data: [Object.assign({}, t)], error: null };
            }
            return { data: 'editor', error: null };
        }),
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [], datos: null, uno: false };
            const api = {
                select() { return api; }, order() { return api; }, limit() { return api; }, in() { return api; },
                eq(c, v) { q.filtros.push([c, v]); return api; },
                insert(d) { q.op = 'insert'; q.datos = d; return api; },
                update(d) { q.op = 'update'; q.datos = d; return api; },
                delete() { q.op = 'delete'; return api; },
                single() { q.uno = true; return api; },
                maybeSingle() { q.uno = true; return api; },
                then(ok, mal) { return Promise.resolve(correr(q)).then(ok, mal); },
            };
            return api;
        },
        channel() { const ch = { on() { return ch; }, subscribe(cb) { cb && cb('SUBSCRIBED'); return ch; } }; return ch; },
        removeChannel() {},
        auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: { user: { email: YO, user_metadata: {} } } } }) },
        storage: { from() { return { upload: async () => ({ error: null }), remove: async () => ({}), createSignedUrl: async () => ({ data: { signedUrl: 'x' } }) }; } },
    };
    return cliente;
}

const esperar = async (veces = 8) => { for (let i = 0; i < veces; i++) await new Promise(r => setTimeout(r, 20)); };

// El mapa del organigrama: Ana encabeza su coordinación; arriba, la gerencia, la
// subdirección (su titular no tiene usuario) y la Dirección.
const nodo = (clave, nivel, nombre, padre, nums, titular) => ({ clave, nivel, nombre, capturado: nombre, padre, nums, cargo: '', ruta: {}, titular });
const MAPA = [
    nodo('d', 'direccion', 'Dirección de Operación', null, ['1'], { num: '1', nombre: 'Director Demo' }),
    nodo('s', 'subdireccion', 'Subdirección de Servicios Conexos', 'd', ['36'], { num: '36', nombre: 'Encargada Demo', encargado: true }),
    nodo('g', 'gerencia', 'Gerencia de Carga', 's', ['40'], { num: '40', nombre: 'Gerente Demo Uno' }),
    nodo('c', 'coordinacion', 'Coordinación de Rampa', 'g', ['500', '501'], { num: '500', nombre: 'Ana Demo Prueba' }),
];

let db, sb;
const base = o => Object.assign({ tipo: 'orden', prioridad: 'normal', aviso_dias: 7, recurrencia: 'ninguna', checklist: [], evidencias: [], etiquetas: [],
    subdireccion: 'SSC', gerencia: 'Gerencia de Carga', fecha_limite: enDias(5) }, o);

beforeAll(async () => {
    document.body.innerHTML = `
        <nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;">Seguimiento</a></nav>
        <main><div id="coord-auditoria-section" class="content-section"></div></main>`;
    db = {
        seguimiento_tareas: [
            base({ id: 't1', folio: 1, titulo: 'Inventario de rampa', estatus: 'en_proceso', responsable: 'Ana Demo Prueba', responsable_num: '500', responsable_email: YO }),
            base({ id: 't2', folio: 2, titulo: 'Reporte de carga', estatus: 'por_validar', responsable: 'Operador Demo', entregada_por: 'Operador Demo',
                   cadena: [{ nivel: 'coordinacion', nombre: 'Ana Demo Prueba', email: YO, estado: 'pendiente' },
                            { nivel: 'direccion', nombre: 'Director Demo', email: DIRECTOR, estado: 'pendiente' }], cadena_paso: 0 }),
            base({ id: 't3', folio: 3, titulo: 'Plan de combustibles', estatus: 'por_validar', responsable: 'Otra Persona',
                   cadena: [{ nivel: 'gerencia', nombre: 'Gerente Demo Uno', email: GERENTE, estado: 'pendiente' },
                            { nivel: 'direccion', nombre: 'Director Demo', email: DIRECTOR, estado: 'pendiente' }], cadena_paso: 0 }),
        ],
        seguimiento_comentarios: [], seguimiento_actividad: [],
        responsables: [
            { email: YO, nombre: 'Ana Demo Prueba', subdireccion: 'SSC', en_seguimiento: true },
            { email: GERENTE, nombre: 'Gerente Demo Uno', subdireccion: 'SSC', en_seguimiento: true },
            { email: DIRECTOR, nombre: 'Director Demo', subdireccion: null, en_seguimiento: true },
        ],
        agenda_2026: [
            { 'No. Empleado': '500', 'Nombre': 'Ana Demo Prueba', 'Puesto': 'Coordinador', 'Estatus': 'Activo' },
            { 'No. Empleado': '40', 'Nombre': 'Gerente Demo Uno', 'Puesto': 'Gerente de Carga', 'Estatus': 'Activo' },
            { 'No. Empleado': '36', 'Nombre': 'Encargada Demo', 'Puesto': 'Gerente de Seguridad', 'Estatus': 'Activo' },
            { 'No. Empleado': '1', 'Nombre': 'Director Demo', 'Puesto': 'Director de Operación', 'Estatus': 'Activo' },
        ],
    };
    sb = fakeSupabase(db);
    window.supabaseClient = sb;
    sessionStorage.setItem('currentUser', YO);
    sessionStorage.setItem('user_fullname', 'Ana Demo Prueba');
    window.showSection = jest.fn(key => {
        document.querySelectorAll('.content-section').forEach(s => s.classList.toggle('active', s.id === key + '-section'));
    });
    window.getDefaultAllowedSection = () => 'coord-auditoria';
    window.colabTitularesDelMapa = jest.fn(async () => MAPA);
    require('../js/seguimiento-core');
    new Function(leer('js/seguimiento.js'))();
    await esperar();
    document.getElementById('seguimiento-section').classList.add('active');
    await esperar();
});

const dr = () => document.getElementById('seg-drawer');
const cerrar = async () => { dr().querySelector('[data-dr="cerrar"]').click(); await esperar(); };

test('al entregar, la cadena sale del organigrama: empieza arriba de quien encabeza y llega a la Dirección', async () => {
    window.seguimientoModule.abrir('t1');
    await esperar();
    dr().querySelector('.seg-barra-hecho[data-dr="completar"]').click();
    await esperar(12);
    const modal = document.getElementById('seg-modal');
    expect(modal.hidden).toBe(false);
    // En la ventana de entrega se ve el orden.
    const orden = [...modal.querySelectorAll('.seg-ent-cadena li')].map(li => li.textContent);
    expect(orden).toEqual(['GerenciaGerente Demo Uno', 'SubdirecciónEncargada Demose salta: sin usuario en Seguimiento', 'DirecciónDirector Demo']);
    modal.querySelector('[data-ent="entregar"]').click();
    await esperar(12);
    const upd = sb.llamadas.filter(q => q.op === 'update' && q.tabla === 'seguimiento_tareas' && q.datos.cadena).pop();
    expect(upd.datos.cadena).toEqual([
        { nivel: 'gerencia', area: 'Gerencia de Carga', num: '40', nombre: 'Gerente Demo Uno', email: GERENTE },
        { nivel: 'subdireccion', area: 'Subdirección de Servicios Conexos', num: '36', nombre: 'Encargada Demo', email: null },
        { nivel: 'direccion', area: 'Dirección de Operación', num: '1', nombre: 'Director Demo', email: DIRECTOR },
    ]);
    // Y la tarea muestra a quién le toca.
    expect(dr().querySelector('.seg-cadena').textContent).toContain('Le toca validar');
    expect(dr().textContent).toContain('la está validando Gerente Demo Uno');
    await cerrar();
});

test('a quien le toca su nivel ve «te toca validar» y valida sólo su paso', async () => {
    window.seguimientoModule.abrir('t2');
    await esperar();
    expect(dr().textContent).toContain('te toca validar (Coordinación)');
    dr().querySelector('[data-dr="validar"]').click();
    await esperar(12);
    expect(sb.rpcs).toContainEqual(['seguimiento_validar_paso', { p_id: 't2', p_todo: false }]);
    // Pasó al Director: ya no le toca, y lo dice.
    expect(dr().querySelector('[data-dr="validar"]')).toBeNull();
    expect(dr().textContent).toContain('la está validando Director Demo');
    await cerrar();
});

test('si no es su turno, sólo ve en qué nivel va; no puede validarla', async () => {
    window.seguimientoModule.abrir('t3');
    await esperar();
    expect(dr().querySelector('[data-dr="validar"]')).toBeNull();
    expect(dr().textContent).toContain('la está validando Gerente Demo Uno (Gerencia)');
    const pasos = [...dr().querySelectorAll('.seg-cad-paso')].map(li => li.className);
    expect(pasos[0]).toContain('is-actual');
    expect(pasos[1]).toContain('is-espera');
    await cerrar();
});

test('la base: la cadena la revisa y la avanza sólo seguimiento_validar_paso()', () => {
    const sql = leer('db/seguimiento_cadena.sql');
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS cadena jsonb/);
    expect(sql).toMatch(/AND \(x\.em IS NULL OR x\.em <> coalesce\(p_quien, ''\)\)/);           // nadie se valida a sí mismo
    // Sólo con acceso para validar y, si es editor, de esa misma subdirección.
    expect(sql).toMatch(/a\.rol = 'admin' OR \(a\.rol = 'editor' AND \(a\.subdireccion IS NULL OR a\.subdireccion = p_sd\)\)/);
    // Al final siempre valida la Dirección (un admin), aunque la cadena venga vacía.
    expect(sql).toMatch(/'nombre', 'Dirección \(cualquier admin\)'/);
    // Llamada por fuera de la regla no responde (no sirve para averiguar quién tiene acceso).
    expect(sql).toMatch(/IF coalesce\(current_setting\('seguimiento\.en_regla', true\), ''\) <> '1' THEN RETURN NULL; END IF;/);
    expect(sql).toMatch(/WHEN v_suple AND NOT coalesce\(\(v_paso ->> 'admin'\)::boolean, false\) THEN 'suplente'/);
    expect(sql).toMatch(/Esta tarea se valida por niveles: le toca a %/);
    expect(sql).toMatch(/Todavía no te toca: la está validando %/);
    expect(sql).toMatch(/'Validó directamente ' \|\| coalesce\(v_nombre, v_quien\)/);           // el Director, de una vez
    expect(sql).toMatch(/replace\(d, 'public\.seguimiento_validadores_de\(NEW\.subdireccion, NEW\.gerencia\)', 'public\._seguimiento_quien_valida\(NEW\)'\)/);
});
