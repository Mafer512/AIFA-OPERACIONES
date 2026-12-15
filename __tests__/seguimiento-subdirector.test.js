/**
 * @jest-environment jsdom
 *
 * Seguimiento en la página (js/seguimiento.js) con un Supabase de mentiras:
 * quién lo ve, que pinte las tareas por subdirección, que la captura rápida
 * guarde en su subdirección, que completar una renovación programe la
 * siguiente y que el recordatorio abra WhatsApp con el mensaje.
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

function hoyISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function enDias(n) {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/* ---------- Supabase falso: lo justo para el módulo ---------- */
function fakeSupabase(db, opciones) {
    const llamadas = [];
    let folio = 100;
    let n = 0;
    const uuid = () => '00000000-0000-4000-8000-' + String(++n).padStart(12, '0');
    function correr(q) {
        llamadas.push(q);
        const filas = db[q.tabla] || (db[q.tabla] = []);
        const coincide = r => q.filtros.every(([c, v]) => r[c] === v);
        if (q.op === 'insert') {
            const nuevas = [].concat(q.datos).map(p => Object.assign({
                id: uuid(), folio: ++folio, creado_en: new Date().toISOString(), estatus: 'pendiente', prioridad: 'normal', tipo: 'orden',
                recurrencia: 'ninguna', aviso_dias: 7, checklist: [], evidencias: [], etiquetas: [],
            }, p));
            filas.push(...nuevas);
            return { data: q.uno ? Object.assign({}, nuevas[0]) : nuevas.map(x => Object.assign({}, x)), error: null };
        }
        if (q.op === 'update') {
            const hits = filas.filter(coincide);
            hits.forEach(r => {
                Object.assign(r, q.datos);
                if (q.datos.estatus === 'completada') r.completada_en = new Date().toISOString();
            });
            return { data: q.uno ? (hits[0] ? Object.assign({}, hits[0]) : null) : hits, error: null };
        }
        if (q.op === 'delete') {
            db[q.tabla] = filas.filter(r => !coincide(r));
            return { data: null, error: null };
        }
        const data = filas.filter(coincide).map(r => Object.assign({}, r));
        return { data: q.uno ? data[0] || null : data, error: null };
    }
    const cliente = {
        llamadas,
        rpc: jest.fn(async nombre => (nombre === 'seguimiento_responsables' ? { data: db.responsables || [], error: null } : { data: opciones.rol(), error: null })),
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [], datos: null, uno: false };
            const api = {
                select() { return api; }, order() { return api; }, limit() { return api; },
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
        channel() {
            const ch = { on() { return ch; }, subscribe(cb) { cb && cb('SUBSCRIBED'); return ch; } };
            return ch;
        },
        removeChannel() {},
        auth: {
            onAuthStateChange() {},
            getSession: async () => ({ data: { session: opciones.sesion() } }),
        },
        subidos: [],
        storage: { from() { return {
            upload: async (ruta, archivo) => { cliente.subidos.push({ ruta, nombre: archivo.name }); return { error: null }; },
            remove: async () => ({}), createSignedUrl: async () => ({ data: { signedUrl: 'x' } }),
        }; } },
    };
    return cliente;
}

const esperar = async (veces = 8) => { for (let i = 0; i < veces; i++) await new Promise(r => setTimeout(r, 20)); };
// Las subtareas de una tarea ya creada salen en un renglón: se abren para editarlas.
const abrirSubs = () => { let b; while ((b = document.querySelector('#seg-ck [data-ck-accion="expandir"]'))) b.click(); };
const verDatos = () => { const b = document.querySelector('#seg-drawer [data-dr="datos"]:not(.is-open)'); if (b) b.click(); };

let rol = 'admin';
let sesion = { user: { email: 'isaac.lopez@aifa.operaciones', user_metadata: {} } };
let db;
let sb;

beforeAll(async () => {
    document.body.innerHTML = `
        <nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;" aria-hidden="true">Seguimiento</a></nav>
        <main><div id="coord-auditoria-section" class="content-section"></div></main>`;
    db = {
        seguimiento_tareas: [
            { id: 'a1', folio: 1, titulo: 'ANTENA SENEAM', tipo: 'orden', subdireccion: 'SSO', estatus: 'pendiente', prioridad: 'alta',
              responsable: 'Luis García', responsable_tel: '55 1234 5678', fecha_limite: enDias(-3), aviso_dias: 7, recurrencia: 'ninguna',
              checklist: [], evidencias: [], etiquetas: [] },
            { id: 'a2', folio: 2, titulo: 'Certificado de aeródromo', tipo: 'certificado', subdireccion: 'SI', estatus: 'en_proceso', prioridad: 'urgente',
              fecha_inicio: enDias(-20), fecha_limite: enDias(10), aviso_dias: 30, recurrencia: 'anual',
              checklist: [{ id: 'c1', texto: 'Pago de derechos', hecho: false }], evidencias: [], etiquetas: [] },
            // Asignada por nombre antes de capturar los cargos.
            { id: 'a3', folio: 3, titulo: 'Bacheo de rodaje', tipo: 'orden', subdireccion: 'SI', estatus: 'pendiente', prioridad: 'normal',
              responsable: 'Marta Díaz', responsable_nombre: null, fecha_limite: enDias(40), aviso_dias: 7, recurrencia: 'ninguna',
              checklist: [], evidencias: [], etiquetas: [] },
        ],
        seguimiento_comentarios: [{ id: 'k1', tarea_id: 'a1', texto: 'Ya se pidió cotización', autor: 'Isaac' }],
        seguimiento_actividad: [],
        // Usuarios dados de alta (seguimiento_responsables): uno sin nombre, que se completa con Colaboradores.
        responsables: [
            { email: 'ana.ruiz@aifa.operaciones', nombre: 'Ana Ruiz Pérez', subdireccion: 'SSO', gerencia: null, en_seguimiento: true },
            { email: 'gonzalo.sandoval@aifa.operaciones', nombre: null, subdireccion: null, gerencia: null, en_seguimiento: false },
            // Con cargo (Administración de usuarios → Área y cargo).
            { email: 'marta.diaz@aifa.operaciones', nombre: 'Marta Díaz', subdireccion: 'SI', gerencia: null, en_seguimiento: true, cargo: 'Gerente de Ingeniería Civil' },
            { email: 'pablo.demo@aifa.operaciones', nombre: 'Pablo Demo Ejemplo', subdireccion: null, gerencia: null, en_seguimiento: true, cargo: 'Subdirector(a) de Ingeniería' },
        ],
        agenda_2026: [{ 'No. Empleado': '1020', 'Nombre': 'Gonzalo Sandoval González', 'Puesto': 'Director de Operación', 'No. telefónico': '3338448450', 'Estatus': 'Activo' },
            { 'No. Empleado': '2040', 'Nombre': 'Irene Prueba Muestra', 'Puesto': 'Subdirector de Seguridad de la Aviación', 'No. telefónico': '5511112222', 'Estatus': 'Activo' },
            { 'No. Empleado': '2041', 'Nombre': 'Hugo Ejemplo Demo', 'Puesto': 'Subdirector de Seguridad de la Aviación', 'No. telefónico': '5533334444', 'Estatus': 'Baja' }],
    };
    sb = fakeSupabase(db, { rol: () => rol, sesion: () => sesion });
    window.supabaseClient = sb;
    // Como la guarda la aplicación al iniciar sesión (script.js), no en 'user'.
    sessionStorage.setItem('currentUser', 'isaac.lopez@aifa.operaciones');
    sessionStorage.setItem('user_fullname', 'Isaac Azhael López Cancino');
    window.showSection = jest.fn(key => {
        document.querySelectorAll('.content-section').forEach(s => s.classList.toggle('active', s.id === key + '-section'));
    });
    window.getDefaultAllowedSection = () => 'coord-auditoria';
    window.open = jest.fn(() => null);
    // jsdom no trae XLSX ni print; no se usan aquí.
    require('../js/seguimiento-core');
    new Function(leer('js/seguimiento.js'))();
    await esperar();
});

const seccion = () => document.getElementById('seguimiento-section');
async function entrar() {
    seccion().classList.add('active');
    await esperar();
}
const fila = id => document.querySelector('#seg-body .seg-row[data-id="' + id + '"]');


const dr = () => document.getElementById('seg-drawer');
const quien = () => dr().querySelector('[data-campo-de="responsable"], [data-dr="responsable"]') ? dr().textContent : dr().textContent;
async function nueva() { await entrar(); document.getElementById('seg-btn-nueva').click(); await esperar(); }
async function elegirSd(v) { dr().querySelector('[data-dr="q-sd"][data-v="' + v + '"]').click(); await esperar(); }
const borrador = () => window.__segEstado ? window.__segEstado().dr.t : null;

test('al elegir la subdirección, su subdirector queda como primer responsable', async () => {
    await nueva();
    await elegirSd('SI');
    const ti = document.getElementById('seg-dr-titulo');
    ti.value = 'Tarea para Ingeniería';
    ti.dispatchEvent(new Event('input', { bubbles: true }));
    dr().querySelector('[data-dr="crear"]').click();
    await esperar(12);
    const t = db.seguimiento_tareas.find(x => x.titulo === 'Tarea para Ingeniería');
    // Por su cargo de usuario: la tarea queda al cargo, con quién lo ocupa y su cuenta.
    expect(t).toMatchObject({ subdireccion: 'SI', responsable: 'Subdirector(a) de Ingeniería', responsable_nombre: 'Pablo Demo Ejemplo', responsable_email: 'pablo.demo@aifa.operaciones' });
    dr().querySelector('[data-dr="cerrar"]').click();
    await esperar();
});

test('sin cuenta, se reconoce por su puesto en Colaboradores (el activo, no el de baja); cambiar de área lo cambia', async () => {
    await nueva();
    await elegirSd('SSA');
    expect(dr().textContent).toContain('Irene Prueba Muestra');
    expect(dr().textContent).not.toContain('Hugo Ejemplo Demo');
    // Cambia de subdirección: el que puso esto mismo se reemplaza.
    await elegirSd('SI');
    expect(dr().textContent).toContain('Pablo Demo Ejemplo');
    expect(dr().textContent).not.toContain('Irene Prueba Muestra');
    // En la Dirección se elige a mano: el que se puso solo se quita.
    await elegirSd('DO');
    expect(dr().textContent).not.toContain('Pablo Demo Ejemplo');
    dr().querySelector('[data-dr="cerrar"]').click();
    await esperar();
});

test('lo que alguien eligió a mano no se toca al cambiar de subdirección', async () => {
    await nueva();
    await elegirSd('SSO');
    // Elegir a mano a otra persona.
    dr().querySelector('[data-dr="responsable"]').click();
    await esperar();
    [...document.querySelectorAll('#seg-menu .seg-menu-item')].find(b => b.textContent.includes('Ana Ruiz')).click();
    await esperar();
    await elegirSd('SI');
    expect(dr().textContent).toContain('Ana Ruiz');
    expect(dr().textContent).not.toContain('Pablo Demo Ejemplo');
    dr().querySelector('[data-dr="cerrar"]').click();
    await esperar();
});
