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
        ],
        agenda_2026: [{ 'No. Empleado': '1020', 'Nombre': 'Gonzalo Sandoval González', 'Puesto': 'Director de Operación', 'No. telefónico': '3338448450', 'Estatus': 'Activo' }],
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

test('crea su propia sección junto a las demás', () => {
    expect(seccion()).not.toBeNull();
    expect(seccion().parentElement.querySelector('#coord-auditoria-section')).not.toBeNull();
});

test('con acceso, aparece en el menú de Operación', () => {
    expect(sb.rpc).toHaveBeenCalledWith('seguimiento_mi_rol');
    expect(document.getElementById('menu-seguimiento').style.display).toBe('');
});

test('pinta las tareas agrupadas por subdirección', async () => {
    await entrar();
    const grupos = [...document.querySelectorAll('#seg-body .seg-group-pill')].map(g => g.textContent.trim());
    expect(grupos).toEqual([
        'Subdirección de Seguridad Operacional', 'Subdirección de Seguridad de la Aviación', 'Subdirección de Servicios Conexos',
        'Subdirección de Ingeniería', 'Subdirección de Gestión Energética', 'Dirección de Operación',
    ]);
    expect(fila('a1').textContent).toContain('ANTENA SENEAM');
    expect(fila('a1').classList.contains('is-vencida')).toBe(true);
    // Columnas de la vista de lista.
    const cab = [...document.querySelector('#seg-body .seg-th').children].map(c => c.textContent.trim());
    expect(cab).toEqual(['Hecha', 'Nombre', 'Comentarios', 'Recordatorio', 'Responsable', 'Fecha límite', 'Prioridad', 'Estatus']);
    // La casilla para palomear va en su propia columna, al principio.
    const casilla = fila('a1').firstElementChild.querySelector('button.seg-hecho');
    expect(casilla.dataset.accion).toBe('completar');
    expect(casilla.getAttribute('aria-pressed')).toBe('false');
    // El conteo de comentarios viene de la base.
    expect(fila('a1').querySelector('[data-accion="comentarios"]').textContent.trim()).toBe('1');
});

test('un grupo sin tareas es una sola línea: sin encabezados de columna, con su renglón para agregar', () => {
    const vacio = [...document.querySelectorAll('#seg-body .seg-group.is-vacio')]
        .find(g => g.textContent.includes('Servicios Conexos'));
    expect(vacio).toBeTruthy();
    expect(vacio.querySelector('.seg-th')).toBeNull();
    expect(vacio.querySelector('input[data-add="SSC"]')).not.toBeNull();
    expect(vacio.textContent).toContain('Sin tareas abiertas');
});

test('avisa lo vencido arriba y en los indicadores', () => {
    expect(document.getElementById('seg-alerta').textContent).toContain('1 tarea vencida');
    const kpi = document.querySelector('[data-kpi="vencidas"] .seg-kpi-val');
    expect(kpi.textContent).toBe('1');
});

test('«Quitar filtros» aparece en la barra con un filtro puesto y lo quita de un clic', async () => {
    const btn = document.getElementById('seg-btn-limpiar');
    const q = document.getElementById('seg-q');
    expect(btn.hidden).toBe(true);
    // Con una búsqueda.
    q.value = 'ANTENA';
    q.dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 250));
    await esperar();
    expect(btn.hidden).toBe(false);
    expect(fila('a2')).toBeNull();
    btn.click();
    await esperar();
    expect(btn.hidden).toBe(true);
    expect(q.value).toBe('');
    expect(fila('a2')).not.toBeNull();
    // Con un filtro del menú (situación desde el indicador de vencidas).
    document.querySelector('[data-kpi="vencidas"]').click();
    await esperar();
    expect(btn.hidden).toBe(false);
    btn.click();
    await esperar();
    expect(btn.hidden).toBe(true);
    expect(fila('a2')).not.toBeNull();
    // Con una tarjeta de subdirección: también es un filtro y se quita igual.
    document.querySelector('#seg-chips [data-sd="SSO"]').click();
    await esperar();
    expect(btn.hidden).toBe(false);
    expect(fila('a2')).toBeNull();
    btn.click();
    await esperar();
    expect(btn.hidden).toBe(true);
    expect(fila('a2')).not.toBeNull();
    expect(document.querySelector('#seg-chips [data-sd=""]').classList.contains('is-on')).toBe(true);
});

test('la captura rápida guarda la tarea en la subdirección del grupo', async () => {
    const input = document.querySelector('#seg-body input[data-add="SSA"]');
    input.value = 'Revisar programa de seguridad';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await esperar();
    const insert = sb.llamadas.find(q => q.op === 'insert' && q.tabla === 'seguimiento_tareas');
    expect(insert.datos).toMatchObject({ titulo: 'Revisar programa de seguridad', subdireccion: 'SSA', creado_por: 'Isaac Azhael López Cancino' });
    const nueva = db.seguimiento_tareas.find(t => t.titulo === 'Revisar programa de seguridad');
    expect(fila(nueva.id)).not.toBeNull();
    // Y deja constancia en la bitácora.
    expect(db.seguimiento_actividad.some(a => a.tarea_id === nueva.id && a.accion === 'creo')).toBe(true);
});

test('no deja crear una tarea igual a otra abierta de la misma subdirección', async () => {
    const antes = db.seguimiento_tareas.length;
    const input = document.querySelector('#seg-body input[data-add="SSA"]');
    input.value = 'REVISAR  programa de seguridad.';   // mismo nombre, otra forma de escribirlo
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await esperar();
    const modal = document.getElementById('seg-modal');
    expect(modal.hidden).toBe(false);
    expect(modal.textContent).toContain('Esta tarea ya existe');
    expect(modal.querySelector('.seg-dup-item').textContent).toContain('Revisar programa de seguridad');
    // Igual en la misma subdirección: no hay opción de crearla de todos modos.
    expect(modal.querySelector('[data-dup="crear"]')).toBeNull();
    modal.querySelector('[data-dup="cancelar"]').click();
    await esperar();
    expect(modal.hidden).toBe(true);
    expect(db.seguimiento_tareas.length).toBe(antes);
    input.value = '';
});

test('una parecida se avisa mientras se escribe y se puede crear si es otra', async () => {
    document.getElementById('seg-btn-nueva').click();
    await esperar();
    const ti = document.getElementById('seg-dr-titulo');
    ti.value = 'Revisar el programa de seguridad aeroportuaria';
    ti.dispatchEvent(new Event('input', { bubbles: true }));
    const enVivo = document.getElementById('seg-dr-dup');
    expect(enVivo.hidden).toBe(false);
    expect(enVivo.textContent).toContain('Revisar programa de seguridad');
    // Alta rápida: el área se elige con un clic.
    document.querySelector('#seg-drawer [data-dr="q-sd"][data-v="SSA"]').click();
    const antes = db.seguimiento_tareas.length;
    document.querySelector('#seg-drawer [data-dr="crear"]').click();
    await esperar();
    const modal = document.getElementById('seg-modal');
    expect(modal.textContent).toContain('Puede que esta tarea ya exista');
    expect(db.seguimiento_tareas.length).toBe(antes);
    modal.querySelector('[data-dup="crear"]').click();
    await esperar();
    expect(db.seguimiento_tareas.find(t => t.titulo === 'Revisar el programa de seguridad aeroportuaria')).toMatchObject({ subdireccion: 'SSA' });
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
});

test('completar una renovación anual programa la siguiente', async () => {
    fila('a2').querySelector('[data-accion="completar"]').click();
    await esperar(12);
    const original = db.seguimiento_tareas.find(t => t.id === 'a2');
    expect(original.estatus).toBe('completada');
    const siguiente = db.seguimiento_tareas.find(t => t.tarea_origen === 'a2');
    expect(siguiente).toBeDefined();
    const esperado = new Date(); esperado.setDate(esperado.getDate() + 10);
    expect(siguiente.fecha_limite.slice(5)).toBe(enDias(10).slice(5));
    expect(+siguiente.fecha_limite.slice(0, 4)).toBe(+enDias(10).slice(0, 4) + 1);
    expect(siguiente.estatus).toBe('pendiente');
    expect(siguiente.checklist).toEqual([{ id: 'c1', texto: 'Pago de derechos', hecho: false }]);
    expect(original.siguiente_id).toBe(siguiente.id);
});

test('el recordatorio abre WhatsApp con el número y el mensaje', async () => {
    window.open.mockClear();
    fila('a1').querySelector('[data-accion="whatsapp"]').click();
    expect(window.open).toHaveBeenCalledTimes(1);
    const url = window.open.mock.calls[0][0];
    expect(url.startsWith('https://wa.me/525512345678?text=')).toBe(true);
    expect(decodeURIComponent(url.split('?text=')[1])).toContain('ANTENA SENEAM');
    await esperar();
    expect(db.seguimiento_tareas.find(t => t.id === 'a1').ultimo_recordatorio).toBeTruthy();
    expect(db.seguimiento_actividad.some(a => a.tarea_id === 'a1' && a.accion === 'whatsapp')).toBe(true);
});

test('cambiar el estatus desde la lista', async () => {
    fila('a1').querySelector('[data-accion="estatus"]').click();
    const opcion = [...document.querySelectorAll('#seg-menu .seg-menu-item')].find(b => b.textContent.includes('En revisión'));
    opcion.click();
    await esperar();
    expect(db.seguimiento_tareas.find(t => t.id === 'a1').estatus).toBe('en_revision');
    const act = db.seguimiento_actividad.find(a => a.tarea_id === 'a1' && a.accion === 'cambio');
    expect(act.detalle.cambios).toEqual([{ campo: 'estatus', de: 'pendiente', a: 'en_revision' }]);
});

test('el panel de detalle abre con sus comentarios', async () => {
    fila('a1').click();
    await esperar();
    const panel = document.getElementById('seg-drawer');
    expect(panel.classList.contains('is-open')).toBe(true);
    expect(document.getElementById('seg-dr-titulo').value).toBe('ANTENA SENEAM');
    expect(panel.textContent).toContain('Ya se pidió cotización');
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
    expect(panel.classList.contains('is-open')).toBe(false);
});

test('las subtareas llevan su inicio y su fin y en el cronograma se ven dentro del total', async () => {
    fila('a1').click();
    await esperar();
    // Sin subtareas, agregarlas es un renglón plegado.
    document.querySelector('#seg-drawer [data-dr="subs"]').click();
    // Sin ninguna subtarea con fecha todavía, el plan no ocupa lugar.
    expect(document.querySelector('#seg-ck .seg-ck-plan')).toBeNull();
    const agregar = (texto, ini, fin, conBoton) => {
        document.getElementById('seg-ck-nueva-ini').value = ini;
        document.getElementById('seg-ck-nueva-fin').value = fin;
        const input = document.getElementById('seg-ck-nuevo');
        input.value = texto;
        if (conBoton) document.querySelector('#seg-ck [data-ck-accion="agregar"]').click();
        else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    };
    // Las fechas de la nueva se piden con «Ponerle fechas» y se quedan para las siguientes.
    expect(document.getElementById('seg-ck-nueva-ini')).toBeNull();
    document.querySelector('#seg-ck [data-ck-accion="con-fechas"]').click();
    agregar('Levantamiento en sitio', enDias(-6), enDias(-5));
    agregar('Instalar soporte', enDias(-4), enDias(-4), true);
    await esperar();
    const guardada = db.seguimiento_tareas.find(t => t.id === 'a1').checklist;
    expect(guardada.map(i => [i.texto, i.fecha_inicio || null, i.fecha])).toEqual([
        ['Levantamiento en sitio', enDias(-6), enDias(-5)], ['Instalar soporte', null, enDias(-4)],
    ]);
    // La siguiente propone el día después de la última.
    expect(document.getElementById('seg-ck-nueva-ini').value).toBe(enDias(-3));
    expect(document.getElementById('seg-ck-nueva-fin').value).toBe(enDias(-3));
    // Cada subtarea muestra claramente su Inicio y su Fin, y cuánto dura.
    abrirSubs();
    const primera = document.querySelector('#seg-ck [data-ck]');
    expect(primera.querySelector('input[data-ck-accion="inicio"]').value).toBe(enDias(-6));
    expect(primera.querySelector('input[data-ck-accion="fin"]').value).toBe(enDias(-5));
    expect(primera.textContent).toContain('Inicio');
    expect(primera.textContent).toContain('Fin');
    expect(primera.querySelector('.seg-ck-dur').textContent).toBe('2 días');
    // La línea de tiempo del periodo muestra un tramo por subtarea.
    expect(document.querySelectorAll('#seg-ck .seg-ck-pl-bar')).toHaveLength(2);

    // Mover el fin antes del inicio arrastra el inicio: nunca quedan al revés.
    const fin = primera.querySelector('input[data-ck-accion="fin"]');
    fin.value = enDias(-7);
    fin.dispatchEvent(new Event('change', { bubbles: true }));
    await esperar();
    expect(db.seguimiento_tareas.find(t => t.id === 'a1').checklist[0]).toMatchObject({ fecha: enDias(-7) });
    expect(db.seguimiento_tareas.find(t => t.id === 'a1').checklist[0]).not.toHaveProperty('fecha_inicio');
    const ini = document.querySelector('#seg-ck [data-ck] input[data-ck-accion="inicio"]');
    ini.value = enDias(-6);
    ini.dispatchEvent(new Event('change', { bubbles: true }));
    await esperar();
    expect(db.seguimiento_tareas.find(t => t.id === 'a1').checklist[0]).toMatchObject({ fecha: enDias(-6) });
    const fin2 = document.querySelector('#seg-ck [data-ck] input[data-ck-accion="fin"]');
    fin2.value = enDias(-5);
    fin2.dispatchEvent(new Event('change', { bubbles: true }));
    await esperar();
    expect(db.seguimiento_tareas.find(t => t.id === 'a1').checklist[0]).toMatchObject({ fecha_inicio: enDias(-6), fecha: enDias(-5) });
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();

    document.querySelector('[data-vista="cronograma"]').click();
    await esperar();
    const barra = document.querySelector('#seg-body .seg-gantt-bar[data-id="a1"]');
    expect(barra.classList.contains('is-total')).toBe(true);
    const subs = [...document.querySelectorAll('#seg-body .seg-gantt-row.is-sub')];
    expect(subs.map(r => r.querySelector('.seg-titulo').textContent)).toEqual(['Levantamiento en sitio', 'Instalar soporte']);
    expect(subs[0].querySelector('.seg-gantt-sub').classList.contains('is-atrasada')).toBe(true);
    // El tramo de dos días ocupa el doble que el de uno.
    const ancho = r => parseFloat(r.querySelector('.seg-gantt-sub').style.width);
    expect(ancho(subs[0]) / ancho(subs[1])).toBeCloseTo(2, 5);
    expect(subs[0].querySelector('.seg-meta').textContent).toContain('→');
    // Se pueden ocultar para ver sólo el total.
    document.querySelector('#seg-body [data-accion="gantt-subs"]').click();
    await esperar();
    expect(document.querySelectorAll('#seg-body .seg-gantt-row.is-sub')).toHaveLength(0);
    document.querySelector('#seg-body [data-accion="gantt-subs"]').click();
    await esperar();

    // «Ver todo»: el rango se ajusta de la primera fecha a la última, sin flechas de semana.
    document.querySelector('#seg-body [data-accion="gantt-escala"][data-escala="todo"]').click();
    await esperar();
    expect(document.querySelector('#seg-body [data-accion="gantt-mover"]')).toBeNull();
    // Lo que en «6 semanas» queda fuera (a3 vence en 40 días), en «Ver todo» se ve.
    expect(document.querySelector('#seg-body .seg-gantt-bar[data-id="a3"]')).not.toBeNull();
    // Todas las barras caben: ninguna empieza antes del 0 % ni termina después del 100 %.
    [...document.querySelectorAll('#seg-body .seg-gantt-bar:not(.is-hito), #seg-body .seg-gantt-sub')].forEach(b => {
        const l = parseFloat(b.style.left), w = parseFloat(b.style.width);
        expect(l).toBeGreaterThanOrEqual(0);
        expect(l + w).toBeLessThanOrEqual(100.001);
    });
    // Cada subtarea dice lo que es en el cronograma: dentro de su tramo o a su lado.
    const textoSub = r => (r.querySelector('.seg-gantt-sub-txt, .seg-gantt-fuera') || {}).textContent;
    expect([...document.querySelectorAll('#seg-body .seg-gantt-row.is-sub')].map(textoSub)).toEqual(['Levantamiento en sitio', 'Instalar soporte']);
    // Acercar: el cronograma se hace más ancho (se recorre de lado); a 100 % no se puede alejar más.
    const zoomVal = () => document.querySelector('#seg-body .seg-gantt-zoom-val').textContent;
    expect(zoomVal()).toBe('100%');
    expect(document.querySelector('#seg-body [data-accion="gantt-zoom"][data-n="-1"]').disabled).toBe(true);
    document.querySelector('#seg-body [data-accion="gantt-zoom"][data-n="1"]').click();
    await esperar();
    document.querySelector('#seg-body [data-accion="gantt-zoom"][data-n="1"]').click();
    await esperar();
    expect(zoomVal()).toBe('200%');
    expect(document.querySelector('#seg-body .seg-gantt-inner').getAttribute('style')).toContain('* 2)');
    expect(JSON.parse(localStorage.getItem('aifa_seguimiento_prefs_v1')).zoom).toBe(2);
    // El nombre de la tarea se lee junto a su barra (dentro si cabe, a un lado si no), con su avance.
    const pistaA1 = document.querySelector('#seg-body .seg-gantt-bar[data-id="a1"]').parentElement;
    expect((pistaA1.querySelector('.seg-gantt-bar-txt, .seg-gantt-fuera') || {}).textContent).toContain(db.seguimiento_tareas.find(t => t.id === 'a1').titulo);
    document.querySelector('#seg-body [data-accion="gantt-zoom"][data-n="-1"]').click();
    await esperar();
    document.querySelector('#seg-body [data-accion="gantt-zoom"][data-n="-1"]').click();
    await esperar();
    expect(document.querySelector('#seg-body .seg-gantt-inner').getAttribute('style')).toBeNull();
    // Una sola tarea: «Ver su cronograma completo» deja sólo ésa, con sus subtareas.
    document.querySelector('#seg-body .seg-gantt-label[data-id="a1"] [data-accion="gantt-enfocar"]').click();
    await esperar();
    expect([...new Set([...document.querySelectorAll('#seg-body .seg-gantt-bar')].map(b => b.dataset.id))]).toEqual(['a1']);
    expect(document.querySelectorAll('#seg-body .seg-gantt-row.is-sub')).toHaveLength(2);
    expect(document.querySelector('#seg-body .seg-gantt-foco').textContent).toContain('SEG-0001');
    document.querySelector('#seg-body [data-accion="gantt-foco-quitar"]').click();
    await esperar();
    expect(document.querySelector('#seg-body .seg-gantt-foco')).toBeNull();
    document.querySelector('#seg-body [data-accion="gantt-escala"][data-escala="semanas"]').click();
    await esperar();
    document.querySelector('[data-vista="lista"]').click();
    await esperar();
});

test('al cambiar la fecha de una subtarea de abajo, el cursor se queda en ese campo (no salta arriba)', async () => {
    window.seguimientoModule.abrir('a1');
    await esperar();
    abrirSubs();
    const campo = () => document.querySelectorAll('#seg-ck .seg-ck-lista [data-ck]')[1].querySelector('input[data-ck-accion="fin"]');
    const antes = campo();
    antes.focus();
    antes.value = enDias(-3);
    antes.dispatchEvent(new Event('change', { bubbles: true }));
    await esperar(3);
    expect(db.seguimiento_tareas.find(x => x.id === 'a1').checklist[1].fecha).toBe(enDias(-3));
    // Se repintó (es otro elemento), pero el foco sigue en el «Fin» de esa misma subtarea.
    expect(campo()).not.toBe(antes);
    expect(document.activeElement).toBe(campo());
    // Se deja como estaba para las pruebas que siguen.
    campo().value = enDias(-4);
    campo().dispatchEvent(new Event('change', { bubbles: true }));
    await esperar(3);
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
    await esperar();
});

test('cronograma: el nombre de la subtarea va dentro del bloque sólo si cabe completo; si no, a su lado', async () => {
    document.querySelector('[data-vista="cronograma"]').click();
    await esperar();
    document.querySelector('#seg-body [data-accion="gantt-escala"][data-escala="semanas"]').click();
    await esperar();
    const subs = () => [...document.querySelectorAll('#seg-body .seg-gantt-row.is-sub')];
    const dentro = r => Boolean(r.querySelector('.seg-gantt-sub-txt'));
    // A 100 %, tramos de uno o dos días: el nombre completo va al lado.
    expect(subs().map(dentro)).toEqual([false, false]);
    expect(subs()[0].querySelector('.seg-gantt-fuera').textContent).toBe('Levantamiento en sitio');
    // Acercando al máximo, ya caben: todos dentro, igual que los demás.
    let mas;
    while ((mas = document.querySelector('#seg-body [data-accion="gantt-zoom"][data-n="1"]')) && !mas.disabled) { mas.click(); await esperar(); }
    expect(subs().map(dentro)).toEqual([true, true]);
    while ((mas = document.querySelector('#seg-body [data-accion="gantt-zoom"][data-n="-1"]')) && !mas.disabled) { mas.click(); await esperar(); }
    document.querySelector('[data-vista="lista"]').click();
    await esperar();
});

test('cronograma: los nombres de las barras se ocultan con un botón o con la tecla T', async () => {
    document.querySelector('[data-vista="cronograma"]').click();
    await esperar();
    const raiz = () => document.querySelector('#seg-body .seg-gantt');
    expect(raiz().classList.contains('is-sin-textos')).toBe(false);
    document.querySelector('#seg-body [data-accion="gantt-textos"]').click();
    await esperar();
    expect(raiz().classList.contains('is-sin-textos')).toBe(true);
    expect(document.querySelector('#seg-body [data-accion="gantt-textos"]').getAttribute('aria-pressed')).toBe('false');
    // Se recuerda para la próxima vez.
    expect(JSON.parse(Object.values(localStorage).find(v => v.includes('textosGantt')) || '{}').textosGantt).toBe(false);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }));
    await esperar();
    expect(raiz().classList.contains('is-sin-textos')).toBe(false);
    document.querySelector('[data-vista="lista"]').click();
    await esperar();
});

test('en el teléfono: la barra de abajo cambia de vista, «Nueva» abre una tarea y «Más» trae lo demás', async () => {
    const nav = document.getElementById('seg-nav-movil');
    expect(nav).not.toBeNull();
    expect([...nav.querySelectorAll('[data-mov]')].map(b => b.dataset.mov)).toEqual(['lista', 'tablero', 'nueva', 'cronograma', 'mas']);
    nav.querySelector('[data-mov="tablero"]').click();
    await esperar();
    expect(document.querySelector('#seg-views .seg-view.is-active').dataset.vista).toBe('tablero');
    expect(nav.querySelector('[data-mov="tablero"]').classList.contains('is-on')).toBe(true);
    nav.querySelector('[data-mov="mas"]').click();
    await esperar();
    const ops = [...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')].map(b => b.textContent.trim());
    expect(ops).toEqual(expect.arrayContaining(['Calendario', 'Resumen', 'Guía', 'Descargar resumen', 'Historial']));
    [...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')].find(b => b.textContent.includes('Resumen') && !b.textContent.includes('Descargar')).click();
    await esperar();
    expect(document.querySelector('#seg-views .seg-view.is-active').dataset.vista).toBe('resumen');
    expect(nav.querySelector('[data-mov="mas"]').classList.contains('is-on')).toBe(true);
    nav.querySelector('[data-mov="nueva"]').click();
    await esperar(2);
    expect(document.getElementById('seg-drawer').classList.contains('is-open')).toBe(true);
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
    await esperar();
    nav.querySelector('[data-mov="lista"]').click();
    await esperar();
});

test('con subtareas, arriba va el resumen, el cronograma y cada subtarea en un renglón; los datos quedan plegados', async () => {
    window.seguimientoModule.abrir('a1');
    await esperar();
    const cuerpo = document.querySelector('#seg-drawer .seg-dr-body');
    const orden = [...cuerpo.children].map(x => x.className.split(' ')[0]);
    expect(orden.indexOf('seg-resumen')).toBeLessThan(orden.indexOf('seg-sec'));
    if (process.env.SEG_DUMP) require('fs').writeFileSync(process.env.SEG_DUMP, document.getElementById('seg-drawer').outerHTML);
    // Resumen: responsable, fecha límite, estatus, prioridad y avance.
    const res = cuerpo.querySelector('.seg-resumen');
    expect(res.textContent).toContain('Fecha límite');
    expect(res.textContent).toContain('0 de 2');
    // Los datos de la tarea, plegados: no se ven los pasos hasta abrirlos.
    expect(cuerpo.querySelector('.seg-paso')).toBeNull();
    const datos = cuerpo.querySelector('[data-dr="datos"]');
    expect(datos.getAttribute('aria-expanded')).toBe('false');
    // Cada subtarea, un renglón con su nombre, su tramo y sus días.
    const filas = [...cuerpo.querySelectorAll('#seg-ck .seg-ck-item')];
    expect(filas.every(f => f.classList.contains('is-compacta'))).toBe(true);
    expect(filas[0].querySelector('.seg-ck-r-txt').textContent).toBe('Levantamiento en sitio');
    expect(filas[0].querySelector('.seg-ck-dur').textContent).toContain('2 días');
    expect(filas[0].querySelector('input[data-ck-accion="inicio"]')).toBeNull();
    // Clic: se abre para editarla; la flecha la vuelve a cerrar.
    filas[0].querySelector('[data-ck-accion="expandir"]').click();
    await esperar(2);
    const abierta = () => document.querySelector('#seg-ck .seg-ck-item:not(.is-compacta)');
    expect(abierta().querySelector('input[data-ck-accion="inicio"]')).not.toBeNull();
    abierta().querySelector('[data-ck-accion="contraer"]').click();
    await esperar(2);
    expect(abierta()).toBeNull();
    // Palomear desde el renglón cuenta en el avance del resumen.
    const caja = document.querySelector('#seg-ck .seg-ck-item input[data-ck-accion="marcar"]');
    caja.checked = true;
    caja.dispatchEvent(new Event('change', { bubbles: true }));
    await esperar(3);
    expect(document.querySelector('#seg-drawer .seg-resumen').textContent).toContain('1 de 2');
    caja.checked = false;
    document.querySelector('#seg-ck .seg-ck-item input[data-ck-accion="marcar"]').checked = false;
    document.querySelector('#seg-ck .seg-ck-item input[data-ck-accion="marcar"]').dispatchEvent(new Event('change', { bubbles: true }));
    await esperar(3);
    // «Fecha límite» del resumen abre los datos y lleva a ese campo.
    document.querySelector('#seg-drawer .seg-resumen [data-ir="fecha_limite"]').click();
    await esperar(2);
    expect(document.querySelectorAll('#seg-drawer .seg-paso')).toHaveLength(4);
    expect(document.querySelector('#seg-drawer [data-dr="datos"]').getAttribute('aria-expanded')).toBe('true');
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
    await esperar();
});

test('el plan de subtareas muestra cada una con su nombre y tramo, los días sin subtarea, y lleva a la tarea en el Cronograma', async () => {
    window.seguimientoModule.abrir('a1');
    await esperar();
    const plan = document.querySelector('#seg-ck .seg-ck-plan');
    const filas = [...plan.querySelectorAll('.seg-ck-pl-fila[data-ck-ir]')];
    expect(filas.map(f => f.querySelector('.seg-ck-pl-txt b').textContent)).toEqual(['Levantamiento en sitio', 'Instalar soporte']);
    expect(filas[0].querySelector('.seg-ck-pl-txt small').textContent).toContain('2 días');
    // Cobertura: hay días del periodo sin subtarea (franja ámbar).
    expect(plan.querySelectorAll('.seg-ck-pl-cob.is-no').length).toBeGreaterThan(0);
    expect(plan.querySelectorAll('.seg-ck-pl-cob.is-si').length).toBeGreaterThan(0);
    // Clic en un renglón del plan: va a esa subtarea.
    filas[1].click();
    await esperar();
    const destino = document.querySelector('#seg-ck .seg-ck-lista [data-ck] + [data-ck]');
    expect(destino.classList.contains('is-nueva')).toBe(true);
    // «Cronograma» abre la vista con sólo esta tarea, de principio a fin.
    // El renglón elegido se abrió para editarlo (el panel de subtareas se repintó).
    expect(destino.querySelector('input[data-ck-accion="texto"]').value).toBe('Instalar soporte');
    document.querySelector('#seg-ck .seg-ck-plan [data-ck-accion="ver-cronograma"]').click();
    await esperar();
    expect(document.getElementById('seg-drawer').classList.contains('is-open')).toBe(false);
    expect(document.querySelector('#seg-body .seg-gantt-foco').textContent).toContain('SEG-0001');
    document.querySelector('#seg-body [data-accion="gantt-foco-quitar"]').click();
    document.querySelector('#seg-body [data-accion="gantt-escala"][data-escala="semanas"]').click();
    await esperar();
    document.querySelector('[data-vista="lista"]').click();
    await esperar();
});

test('la guía completa explica cómo organizar la tarea y lleva a crear una', async () => {
    document.getElementById('seg-btn-guia').click();
    const modal = document.getElementById('seg-modal');
    expect(modal.hidden).toBe(false);
    const texto = modal.textContent;
    ['Antes de capturar', 'Escribe un nombre', 'Divide el trabajo en subtareas', 'Captúrala en menos de un minuto', 'Durante el seguimiento', 'Al terminar']
        .forEach(t => expect(texto).toContain(t));
    expect(modal.querySelectorAll('.seg-gc-ejemplo .seg-ck-tramo')).toHaveLength(4);
    modal.querySelector('[data-m="nueva"]').click();
    await esperar();
    expect(modal.hidden).toBe(true);
    expect(document.getElementById('seg-drawer').classList.contains('is-open')).toBe(true);
    // Desde la guía rápida del panel también se llega.
    const enlace = document.querySelector('#seg-drawer [data-dr="guia-completa"]');
    if (enlace) {
        enlace.click();
        expect(modal.hidden).toBe(false);
        modal.querySelector('[data-m="cerrar"]').click();
    }
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
});

test('crear desde el panel exige subdirección', async () => {
    document.getElementById('seg-btn-nueva').click();
    const ti = document.getElementById('seg-dr-titulo');
    ti.value = 'Orden sin área';
    ti.dispatchEvent(new Event('input', { bubbles: true }));
    const antes = db.seguimiento_tareas.length;
    document.querySelector('#seg-drawer [data-dr="crear"]').click();
    await esperar();
    expect(db.seguimiento_tareas.length).toBe(antes);
    expect(document.getElementById('seg-toasts').textContent).toContain('el área');
    // El área queda marcada como faltante; con un clic en ella ya se crea.
    expect(document.querySelector('#seg-drawer [data-campo-de="subdireccion"]').classList.contains('is-falta')).toBe(true);
    document.querySelector('#seg-drawer [data-dr="q-sd"][data-v="SI"]').click();
    document.querySelector('#seg-drawer [data-dr="crear"]').click();
    await esperar();
    const creada = db.seguimiento_tareas.find(t => t.titulo === 'Orden sin área');
    expect(creada).toMatchObject({ subdireccion: 'SI', estatus: 'pendiente' });
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
});

test('repetir con un tiempo personalizado: cada 18 meses', async () => {
    window.seguimientoModule.abrir('a1');
    await esperar();
    verDatos();
    document.querySelector('#seg-drawer [data-dr="recurrencia"]').click();
    [...document.querySelectorAll('#seg-menu .seg-menu-item')].find(b => b.textContent.includes('Personalizado')).click();
    expect(document.getElementById('seg-drawer').classList.contains('is-open')).toBe(true);
    const n = document.querySelector('#seg-menu .seg-rep-n');
    const u = document.querySelector('#seg-menu .seg-rep-u');
    n.value = '18'; u.value = 'meses';
    n.dispatchEvent(new Event('input'));
    expect(document.querySelector('#seg-menu .seg-rep-prev').textContent).toContain('Cada 18 meses');
    document.querySelector('#seg-menu [data-rep="ok"]').click();
    await esperar();
    expect(db.seguimiento_tareas.find(t => t.id === 'a1')).toMatchObject({ recurrencia: 'personalizada', recurrencia_meses: 18 });
    expect(document.querySelector('#seg-drawer [data-dr="recurrencia"]').textContent).toContain('Cada 18 meses');
    // 3 años se guarda como personalizada de 36; 2 años usa la opción fija.
    document.querySelector('#seg-drawer [data-dr="recurrencia"]').click();
    [...document.querySelectorAll('#seg-menu .seg-menu-item')].find(b => b.textContent.includes('personalizado')).click();
    document.querySelector('#seg-menu .seg-rep-n').value = '2';
    document.querySelector('#seg-menu .seg-rep-u').value = 'anios';
    document.querySelector('#seg-menu [data-rep="ok"]').click();
    await esperar();
    expect(db.seguimiento_tareas.find(t => t.id === 'a1')).toMatchObject({ recurrencia: 'bienal', recurrencia_meses: null });
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
});

test('alta rápida: área y fecha a un clic, lo demás plegado y «Crear y otra» deja lista la siguiente', async () => {
    document.getElementById('seg-btn-nueva').click();
    await esperar();
    const dr = () => document.getElementById('seg-drawer');
    // Lo opcional no estorba: va plegado en «Más detalles».
    expect(dr().querySelector('[data-campo="descripcion"]')).toBeNull();
    expect(dr().querySelector('#seg-ck')).toBeNull();
    const ti = document.getElementById('seg-dr-titulo');
    ti.value = 'Entregar informe de fauna';
    ti.dispatchEvent(new Event('input', { bubbles: true }));
    dr().querySelector('[data-dr="q-sd"][data-v="SSO"]').click();
    const manana = dr().querySelectorAll('[data-dr="q-fecha"]')[1];
    const fecha = manana.dataset.v;
    manana.click();
    expect(dr().querySelector('[data-dr="q-fecha"].is-on').dataset.v).toBe(fecha);
    dr().querySelector('[data-dr="q-prio"][data-v="alta"]').click();
    dr().querySelector('[data-dr="detalles"]').click();
    expect(dr().querySelector('[data-campo="descripcion"]')).not.toBeNull();
    dr().querySelector('[data-dr="crear-otra"]').click();
    await esperar(4);
    expect(db.seguimiento_tareas.find(t => t.titulo === 'Entregar informe de fauna')).toMatchObject({ subdireccion: 'SSO', fecha_limite: fecha, prioridad: 'alta' });
    // El panel queda vacío para la siguiente, con la misma área y fecha.
    expect(document.getElementById('seg-dr-titulo').value).toBe('');
    expect(dr().querySelector('[data-dr="q-sd"].is-on').dataset.v).toBe('SSO');
    expect(dr().querySelector('[data-dr="q-fecha"].is-on').dataset.v).toBe(fecha);
    dr().querySelector('[data-dr="cerrar"]').click();
});

test('el responsable se sugiere de los usuarios dados de alta, primero los del área de la tarea', async () => {
    document.getElementById('seg-btn-nueva').click();
    await esperar();
    const dr = () => document.getElementById('seg-drawer');
    dr().querySelector('[data-dr="q-sd"][data-v="SSO"]').click();
    dr().querySelector('[data-dr="responsable"]').click();
    await esperar();
    const menu = document.getElementById('seg-menu');
    const grupos = [...menu.querySelectorAll('.seg-menu-grupo')].map(g => g.textContent);
    expect(grupos[0]).toBe('Usuarios de Seguridad Operacional');
    expect(grupos).toContain('Otros usuarios del sistema');
    const nombres = [...menu.querySelectorAll('.seg-menu-item[data-i]')].map(b => b.textContent);
    expect(nombres[1]).toContain('Ana Ruiz Pérez');
    expect(nombres.some(n => n.includes('Marta Díaz'))).toBe(true);
    // La cuenta sin nombre se reconoce en Colaboradores: nombre, puesto y teléfono.
    const gonzalo = [...menu.querySelectorAll('.seg-menu-item[data-i]')].find(b => b.textContent.includes('Gonzalo Sandoval González'));
    expect(gonzalo.textContent).toContain('Director de Operación');
    expect(nombres.filter(n => n.includes('Gonzalo')).length).toBe(1);
    gonzalo.click();
    expect(dr().querySelector('[data-campo="responsable_tel"]').value).toBe('3338448450');
    dr().querySelector('[data-dr="cerrar"]').click();
    await esperar();
    document.querySelector('#seg-confirm [data-cf="si"]')?.click();
    await esperar();
});

test('con cargo, la lista muestra el cargo (y quién lo ocupa) y la tarea queda asignada al cargo', async () => {
    document.getElementById('seg-btn-nueva').click();
    await esperar();
    const dr = () => document.getElementById('seg-drawer');
    const ti = document.getElementById('seg-dr-titulo');
    ti.value = 'Revisar losas de plataforma';
    ti.dispatchEvent(new Event('input', { bubbles: true }));
    dr().querySelector('[data-dr="q-sd"][data-v="SI"]').click();
    dr().querySelector('[data-dr="responsable"]').click();
    await esperar();
    const menu = document.getElementById('seg-menu');
    const items = [...menu.querySelectorAll('.seg-menu-item[data-i]')];
    const marta = items.find(b => b.textContent.includes('Gerente de Ingeniería Civil'));
    // El cargo en grande, quien lo ocupa debajo; y quien tiene cargo va primero de su grupo.
    expect(marta.querySelector('span > span').textContent).toBe('Gerente de Ingeniería Civil');
    expect(marta.querySelector('small').textContent).toContain('Marta Díaz');
    expect(items[1]).toBe(marta);
    // Se encuentra también escribiendo el nombre.
    expect(marta.dataset.q).toContain('marta diaz');
    marta.click();
    expect(dr().querySelector('[data-dr="responsable"]').textContent).toContain('Gerente de Ingeniería Civil');
    expect(dr().querySelector('[data-dr="responsable"] .seg-resp-quien').textContent).toBe('Marta Díaz');
    dr().querySelector('[data-dr="crear-otra"]').click();
    await esperar(4);
    const t = db.seguimiento_tareas.find(x => x.titulo === 'Revisar losas de plataforma');
    expect(t).toMatchObject({ responsable: 'Gerente de Ingeniería Civil', responsable_nombre: 'Marta Díaz' });
    dr().querySelector('[data-dr="cerrar"]').click();
    await esperar();
    document.querySelector('#seg-confirm [data-cf="si"]')?.click();
    await esperar();
    // En la lista se ve el cargo; el círculo lleva las iniciales de la persona.
    const r = fila(t.id);
    expect(r.querySelector('.seg-resp-nombre').textContent).toBe('Gerente de Ingeniería Civil');
    expect(r.querySelector('.seg-resp .seg-avatar').textContent).toBe('MD');
    // El WhatsApp saluda a la persona, no al cargo.
    expect(window.SeguimientoCore.mensajeWhatsApp(t, hoyISO(), 'Isaac')).toContain('Hola Marta,');
});

test('lo asignado por nombre a quien ya tiene cargo se ve con su cargo (aun después de editarlo)', async () => {
    const r = () => fila('a3');
    expect(r().querySelector('.seg-resp-nombre').textContent).toBe('Gerente de Ingeniería Civil');
    expect(r().querySelector('.seg-resp .seg-avatar').textContent).toBe('MD');
    // En la base sigue el nombre: sólo cambia al reasignarla.
    expect(db.seguimiento_tareas.find(x => x.id === 'a3')).toMatchObject({ responsable: 'Marta Díaz', responsable_nombre: null });
    expect(window.SeguimientoCore.mensajeWhatsApp(Object.assign({}, db.seguimiento_tareas.find(x => x.id === 'a3'), { responsable: 'Gerente de Ingeniería Civil', responsable_nombre: 'Marta Díaz' }), hoyISO(), 'Isaac')).toContain('Hola Marta,');
    // Al editar otro campo la base devuelve el nombre, y se sigue viendo el cargo.
    r().querySelector('[data-accion="prioridad"]').click();
    await esperar();
    [...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')].find(b => /alta/i.test(b.textContent)).click();
    await esperar(3);
    expect(db.seguimiento_tareas.find(x => x.id === 'a3')).toMatchObject({ prioridad: 'alta', responsable: 'Marta Díaz' });
    expect(r().querySelector('.seg-resp-nombre').textContent).toBe('Gerente de Ingeniería Civil');
});

test('sin subtareas también abre con su resumen: área, descripción a la vista y lo demás plegado', async () => {
    window.seguimientoModule.abrir('a3');
    await esperar();
    const cuerpo = () => document.querySelector('#seg-drawer .seg-dr-body');
    expect(cuerpo().querySelector('.seg-resumen').textContent).toContain('Área');
    expect(cuerpo().querySelector('.seg-resumen .is-avance')).toBeNull();
    expect(cuerpo().querySelector('.seg-paso')).toBeNull();
    expect(document.getElementById('seg-ck')).toBeNull();
    expect(cuerpo().querySelector('.seg-res-desc')).toBeNull();   // no tiene descripción
    // «Área» abre los datos en ese campo.
    cuerpo().querySelector('.seg-resumen [data-ir="subdireccion"]').click();
    expect(cuerpo().querySelectorAll('.seg-paso')).toHaveLength(4);
    expect(document.activeElement.dataset.dr).toBe('subdireccion');
    const desc = cuerpo().querySelector('[data-campo="descripcion"]');
    desc.value = 'Tapar los baches <b>antes</b> de lluvias';
    desc.dispatchEvent(new Event('input', { bubbles: true }));
    cuerpo().querySelector('[data-dr="datos"]').click();
    await esperar(3);
    // Con los datos plegados, la instrucción queda a la vista (y sin interpretar HTML).
    expect(cuerpo().querySelector('.seg-res-desc-txt').textContent).toBe('Tapar los baches <b>antes</b> de lluvias');
    // «Agregar subtareas» abre el renglón para escribir.
    cuerpo().querySelector('[data-dr="subs"]').click();
    expect(document.activeElement.id).toBe('seg-ck-nuevo');
    if (process.env.SEG_DUMP2) { window.seguimientoModule.abrir('a3'); require('fs').writeFileSync(process.env.SEG_DUMP2, document.getElementById('seg-drawer').outerHTML); }
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
    await esperar();
});

test('varios responsables: se agregan desde el panel, se ven como «+N» y el WhatsApp pregunta a quién', async () => {
    window.seguimientoModule.abrir('a3');
    await esperar();
    const dr = () => document.getElementById('seg-drawer');
    verDatos();
    dr().querySelector('[data-dr="otro-agregar"]').click();
    await esperar();
    const menu = document.getElementById('seg-menu');
    expect(menu.textContent).toContain('Agregar responsable');
    // Quien ya está en la tarea no se ofrece otra vez, ni «Sin responsable».
    const items = [...menu.querySelectorAll('.seg-menu-item[data-i]')];
    expect(items.some(b => b.textContent.includes('Gerente de Ingeniería Civil'))).toBe(false);
    expect(items.some(b => b.textContent.includes('Sin responsable'))).toBe(false);
    items.find(b => b.textContent.includes('Ana Ruiz Pérez')).click();
    await esperar(3);
    expect(db.seguimiento_tareas.find(x => x.id === 'a3').corresponsables).toEqual([
        // Con su cuenta: los avisos le llegan a ella aunque haya otra persona con el mismo nombre.
        { responsable: 'Ana Ruiz Pérez', responsable_nombre: null, responsable_tel: null, responsable_num: null, responsable_nota: null, responsable_email: 'ana.ruiz@aifa.operaciones' },
    ]);
    expect(dr().querySelector('.seg-otros').textContent).toContain('Ana Ruiz Pérez');
    // Recién agregada, se ofrece escribirle su nota.
    const ta = document.querySelector('#seg-menu .seg-menu-nota');
    expect(document.getElementById('seg-menu').textContent).toContain('Nota para Ana Ruiz Pérez');
    ta.value = 'Tú consigues la cotización del asfalto.';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    await esperar(3);
    expect(db.seguimiento_tareas.find(x => x.id === 'a3').corresponsables[0].responsable_nota).toBe('Tú consigues la cotización del asfalto.');
    expect(dr().querySelector('.seg-otro-nota').textContent).toContain('cotización del asfalto');
    // La nota del principal se escribe en su propio campo.
    const notaPrincipal = dr().querySelector('[data-campo="responsable_nota"]');
    expect(notaPrincipal.closest('.seg-campo').textContent).toContain('Nota para Marta');
    notaPrincipal.value = 'Tú firmas el oficio.';
    notaPrincipal.dispatchEvent(new Event('input', { bubbles: true }));
    notaPrincipal.dispatchEvent(new Event('change', { bubbles: true }));
    notaPrincipal.dispatchEvent(new Event('blur'));
    await esperar(50);
    expect(db.seguimiento_tareas.find(x => x.id === 'a3').responsable_nota).toBe('Tú firmas el oficio.');
    // Repetido: se avisa y no se agrega.
    dr().querySelector('[data-dr="otro-agregar"]').click();
    await esperar();
    expect([...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')].some(b => b.textContent.includes('Ana Ruiz Pérez'))).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    dr().querySelector('[data-dr="cerrar"]').click();
    await esperar();
    // En la lista: el principal con «+1» y, al buscar o filtrar, también cuenta el otro.
    expect(fila('a3').querySelector('.seg-avatar.is-mas').textContent).toBe('+1');
    expect(window.SeguimientoCore.filtrar(db.seguimiento_tareas, { responsable: 'Ana Ruiz Pérez' }, hoyISO()).map(x => x.id)).toContain('a3');
    expect(window.SeguimientoCore.filtrar(db.seguimiento_tareas, { texto: 'ana ruiz' }, hoyISO()).map(x => x.id)).toContain('a3');
    // WhatsApp: primero a quién; a Ana (sin número) se le pide el número y se guarda en ella.
    window.open.mockClear();
    fila('a3').querySelector('[data-accion="whatsapp"]').click();
    await esperar();
    const quienes = [...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')];
    expect(document.getElementById('seg-menu').textContent).toContain('¿A quién le recuerdas?');
    expect(quienes.map(b => b.textContent)).toEqual([expect.stringContaining('Gerente de Ingeniería Civil'), expect.stringContaining('Ana Ruiz Pérez')]);
    quienes[1].click();
    await esperar();
    const tel = document.querySelector('#seg-menu .seg-menu-tel');
    expect(document.getElementById('seg-menu').textContent).toContain('WhatsApp de Ana Ruiz Pérez');
    tel.value = '55 8765 4321';
    tel.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#seg-menu .seg-menu-item[data-i="0"]').click();
    await esperar(3);
    const url = window.open.mock.calls[0][0];
    expect(url.startsWith('https://wa.me/525587654321?text=')).toBe(true);
    const msj = decodeURIComponent(url.split('?text=')[1]);
    expect(msj).toContain('Hola Ana,');
    // Cada quien recibe su propia nota, no la del otro.
    expect(msj).toContain('Nota para ti:* Tú consigues la cotización del asfalto.');
    expect(msj).not.toContain('firmas el oficio');
    const a3 = db.seguimiento_tareas.find(x => x.id === 'a3');
    expect(a3.corresponsables[0].responsable_tel).toBe('55 8765 4321');
    expect(a3.responsable_tel || null).toBeNull();
});

test('quitar al principal deja como principal al siguiente; quitar a otro lo saca de la lista', async () => {
    window.seguimientoModule.abrir('a3');
    await esperar();
    const dr = () => document.getElementById('seg-drawer');
    verDatos();
    dr().querySelector('[data-dr="responsable"]').click();
    await esperar();
    [...document.querySelectorAll('#seg-menu .seg-menu-item')].find(b => b.textContent.includes('Sin responsable')).click();
    await esperar(3);
    let a3 = db.seguimiento_tareas.find(x => x.id === 'a3');
    // Pasa a principal con su teléfono y su nota.
    expect(a3).toMatchObject({ responsable: 'Ana Ruiz Pérez', responsable_tel: '55 8765 4321', responsable_nota: 'Tú consigues la cotización del asfalto.', corresponsables: [] });
    // Se vuelve a agregar a Marta y luego se quita con su «×».
    dr().querySelector('[data-dr="otro-agregar"]').click();
    await esperar();
    [...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')].find(b => b.textContent.includes('Gerente de Ingeniería Civil')).click();
    await esperar(3);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));   // sin nota
    a3 = db.seguimiento_tareas.find(x => x.id === 'a3');
    expect(a3.corresponsables).toEqual([expect.objectContaining({ responsable: 'Gerente de Ingeniería Civil', responsable_nombre: 'Marta Díaz' })]);
    dr().querySelector('[data-dr="otro-quitar"][data-i="0"]').click();
    await esperar(3);
    expect(db.seguimiento_tareas.find(x => x.id === 'a3').corresponsables).toEqual([]);
    // La bitácora guarda sólo los nombres.
    const cambio = db.seguimiento_actividad.filter(x => x.tarea_id === 'a3' && x.accion === 'cambio').pop();
    expect(JSON.stringify(cambio)).toContain('Gerente de Ingeniería Civil');
    dr().querySelector('[data-dr="cerrar"]').click();
    await esperar();
});

test('subtareas ágiles: Enter guarda, pegar una lista agrega una por renglón y nada escrito se pierde', async () => {
    window.seguimientoModule.abrir('a2');
    await esperar();
    const ck = () => db.seguimiento_tareas.find(x => x.id === 'a2').checklist;
    const antes = ck().length;
    // Sin fechas: sólo el texto y Enter (o «Guardar»).
    document.querySelector('#seg-ck [data-ck-accion="sin-fechas"]')?.click();
    const input = () => document.getElementById('seg-ck-nuevo');
    input().value = 'Pedir oficio';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await esperar(3);
    expect(ck()[antes]).toMatchObject({ texto: 'Pedir oficio', hecho: false });
    expect(ck()[antes]).not.toHaveProperty('fecha');
    expect(document.querySelector('#seg-drawer .seg-ck-estado').textContent).toContain('Guardado');
    // Pegar una lista con viñetas: una subtarea por renglón.
    const pegar = new Event('paste', { bubbles: true, cancelable: true });
    pegar.clipboardData = { getData: () => '- Cotizar\n2. Comprar material\n\n• Instalar' };
    input().dispatchEvent(pegar);
    await esperar(3);
    expect(pegar.defaultPrevented).toBe(true);
    expect(ck().slice(antes + 1).map(i => i.texto)).toEqual(['Cotizar', 'Comprar material', 'Instalar']);
    // Lo escrito sin guardar sobrevive a un repintado (p. ej., palomear otra)…
    input().value = 'Pruebas y acta';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    const caja = document.querySelector('#seg-ck [data-ck] input[data-ck-accion="marcar"]');
    caja.checked = true;
    caja.dispatchEvent(new Event('change', { bubbles: true }));
    await esperar(3);
    expect(input().value).toBe('Pruebas y acta');
    expect(document.querySelector('#seg-ck .seg-ck-borrador').textContent).toContain('Falta guardarla');
    // …y si se cierra el panel, se guarda en lugar de perderse.
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
    await esperar(3);
    expect(ck().map(i => i.texto)).toContain('Pruebas y acta');
    // Cambiar el nombre de una subtarea se guarda al escribir, sin esperar a salir del campo.
    window.seguimientoModule.abrir('a2');
    await esperar();
    abrirSubs();
    await esperar();   // que el foco de «abrir» no se cruce con el de la prueba
    const txt = document.querySelector('#seg-ck [data-ck] input[data-ck-accion="texto"]');
    txt.focus();
    txt.value = 'Pago de derechos (ya con referencia)';
    txt.dispatchEvent(new Event('input', { bubbles: true }));
    await esperar(50);
    expect(ck()[0].texto).toBe('Pago de derechos (ya con referencia)');
    expect(document.activeElement).toBe(txt);   // sin repintar: el cursor sigue ahí
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
    await esperar();
});

test('al crear, las subtareas escritas van con la tarea y cerrar avisa que se perderían', async () => {
    document.getElementById('seg-btn-nueva').click();
    await esperar();
    const dr = () => document.getElementById('seg-drawer');
    dr().querySelector('[data-dr="detalles"]').click();
    await esperar();
    const input = document.getElementById('seg-ck-nuevo');
    input.value = 'Primer paso';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    // Sin nombre de la tarea, pero con una subtarea escrita: cerrar pregunta.
    dr().querySelector('[data-dr="cerrar"]').click();
    await esperar();
    const aviso = document.getElementById('seg-confirm');
    expect(aviso.hidden).toBe(false);
    expect(aviso.textContent).toContain('1 subtarea');
    aviso.querySelector('[data-cf="no"]').click();
    await esperar();
    const ti = document.getElementById('seg-dr-titulo');
    ti.value = 'Tarea con pasos';
    ti.dispatchEvent(new Event('input', { bubbles: true }));
    dr().querySelector('[data-dr="q-sd"][data-v="SI"]').click();
    dr().querySelector('[data-dr="crear"]').click();
    await esperar(6);
    const creada = db.seguimiento_tareas.find(x => x.titulo === 'Tarea con pasos');
    expect(creada.checklist.map(i => i.texto)).toEqual(['Primer paso']);
    dr().querySelector('[data-dr="cerrar"]').click();
    await esperar();
});

test('al crear se pueden adjuntar PDF o fotos y se suben con la tarea', async () => {
    document.getElementById('seg-btn-nueva').click();
    const ti = document.getElementById('seg-dr-titulo');
    ti.value = 'Renovar póliza de seguro';
    ti.dispatchEvent(new Event('input', { bubbles: true }));
    const entrada = document.getElementById('seg-file');
    const pdf = new File(['%PDF-1.4'], 'poliza.pdf', { type: 'application/pdf' });
    const exe = new File(['MZ'], 'virus.exe', { type: 'application/octet-stream' });
    Object.defineProperty(entrada, 'files', { value: [pdf, exe], configurable: true });
    entrada.dispatchEvent(new Event('change'));
    await esperar(3);   // antes de aceptarlos se revisa el inicio de cada archivo
    expect(document.querySelector('#seg-evid').textContent).toContain('poliza.pdf');
    expect(document.querySelector('#seg-evid').textContent).not.toContain('virus.exe');
    // Lo que no se acepta se explica en un aviso y no se sube.
    const aviso = document.getElementById('seg-confirm');
    expect(aviso.hidden).toBe(false);
    expect(aviso.textContent).toContain('No se adjuntó «virus.exe»');
    expect(aviso.textContent).toContain('Tipo no permitido');
    aviso.querySelector('[data-cf="si"]').click();
    document.querySelector('#seg-drawer [data-dr="q-sd"][data-v="SSC"]').click();
    document.querySelector('#seg-drawer [data-dr="crear"]').click();
    await esperar(12);
    const creada = db.seguimiento_tareas.find(t => t.titulo === 'Renovar póliza de seguro');
    expect(sb.subidos.some(x => x.nombre === 'poliza.pdf' && x.ruta.startsWith(creada.id + '/'))).toBe(true);
    expect(creada.evidencias.map(e => e.nombre)).toEqual(['poliza.pdf']);
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
});

/* El navegador vacía la MISMA lista al limpiar el campo (value = ''); jsdom no. */
function elegirComoNavegador(entrada, archivos) {
    const lista = archivos.slice();
    Object.defineProperty(entrada, 'files', { value: lista, configurable: true });
    Object.defineProperty(entrada, 'value', { configurable: true, get: () => (lista.length ? 'C:\\fakepath\\x' : ''), set: v => { if (v === '') lista.length = 0; } });
    entrada.dispatchEvent(new Event('change'));
    delete entrada.value;
}

test('en una tarea que ya existe, la evidencia elegida sí se sube', async () => {
    const t = db.seguimiento_tareas.find(x => x.titulo === 'Renovar póliza de seguro');
    window.seguimientoModule.abrir(t.id);
    await esperar();
    const entrada = document.getElementById('seg-file');
    entrada.click = () => {};
    document.querySelector('#seg-drawer [data-dr="subir"]').click();
    elegirComoNavegador(entrada, [new File(['%PDF-1.4 recibo'], 'recibo.pdf', { type: 'application/pdf' })]);
    await esperar(12);
    expect(sb.subidos.some(x => x.nombre === 'recibo.pdf' && x.ruta.startsWith(t.id + '/'))).toBe(true);
    expect(db.seguimiento_tareas.find(x => x.id === t.id).evidencias.map(e => e.nombre)).toEqual(['poliza.pdf', 'recibo.pdf']);
    expect(document.querySelector('#seg-evid').textContent).toContain('recibo.pdf');
    delete entrada.click;
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
    await esperar();
});

test('en el detalle se palomea con un botón grande', async () => {
    const nueva = db.seguimiento_tareas.find(t => t.titulo === 'Renovar póliza de seguro');
    window.seguimientoModule.abrir(nueva.id);
    await esperar();
    const barra = document.querySelector('#seg-drawer button.seg-barra-hecho');
    expect(barra.textContent).toContain('Marcar como hecha');
    barra.click();
    await esperar();
    expect(db.seguimiento_tareas.find(t => t.id === nueva.id).estatus).toBe('completada');
    expect(document.querySelector('#seg-drawer .seg-barra-hecho.is-done').textContent).toContain('Hecha');
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
});

test('reabrir una renovación ofrece quitar la siguiente que ya se programó', async () => {
    window.confirm = jest.fn(() => true);
    const original = db.seguimiento_tareas.find(t => t.id === 'a2');
    const siguiente = db.seguimiento_tareas.find(t => t.id === original.siguiente_id);
    expect(siguiente.estatus).toBe('pendiente');
    window.seguimientoModule.abrir('a2');
    await esperar();
    document.querySelector('#seg-drawer .seg-barra-hecho [data-dr="completar"]').click();
    await esperar(12);
    // La pregunta es el diálogo del módulo, no el cuadro del navegador.
    expect(window.confirm).not.toHaveBeenCalled();
    const dialogo = document.getElementById('seg-confirm');
    expect(dialogo.hidden).toBe(false);
    expect(dialogo.textContent).toContain('¿Quitar la siguiente renovación?');
    dialogo.querySelector('[data-cf="si"]').click();
    await esperar(12);
    expect(db.seguimiento_tareas.find(t => t.id === 'a2').estatus).toBe('pendiente');
    expect(db.seguimiento_tareas.find(t => t.id === siguiente.id).estatus).toBe('cancelada');
    expect(db.seguimiento_tareas.find(t => t.id === 'a2').siguiente_id).toBeNull();
    document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
});

test('eliminar pregunta con un diálogo propio que dice qué se pierde y ofrece cancelarla', async () => {
    window.confirm = jest.fn(() => true);
    const input = document.querySelector('#seg-body input[data-add="SSO"]');
    input.value = 'Tarea para borrar';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await esperar();
    const t = db.seguimiento_tareas.find(x => x.titulo === 'Tarea para borrar');
    const abrirMenuYEliminar = async () => {
        window.seguimientoModule.abrir(t.id);
        await esperar();
        document.querySelector('#seg-drawer [data-dr="mas"]').click();
        [...document.querySelectorAll('#seg-menu .seg-menu-item')].find(b => b.textContent.includes('Eliminar definitivamente')).click();
        await esperar(2);
    };
    const dialogo = document.getElementById('seg-confirm');

    // 1. «No, conservarla»: no pasa nada.
    await abrirMenuYEliminar();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(dialogo.hidden).toBe(false);
    expect(dialogo.textContent).toContain('¿Eliminar esta tarea definitivamente?');
    expect(dialogo.textContent).toContain('Tarea para borrar');
    expect(dialogo.textContent).toContain('No se puede deshacer');
    expect(dialogo.querySelectorAll('.seg-confirm-lista li').length).toBeGreaterThanOrEqual(3);
    expect(document.activeElement && document.activeElement.dataset.cf).toBe('no');   // el foco empieza en no borrar
    dialogo.querySelector('[data-cf="no"]').click();
    await esperar(4);
    expect(dialogo.hidden).toBe(true);
    expect(db.seguimiento_tareas.some(x => x.id === t.id)).toBe(true);

    // 2. «Cancelarla en su lugar»: se conserva y queda Cancelada.
    await abrirMenuYEliminar();
    dialogo.querySelector('[data-cf="alterno"]').click();
    await esperar(8);
    expect(db.seguimiento_tareas.find(x => x.id === t.id).estatus).toBe('cancelada');

    // 3. «Eliminar definitivamente»: se borra.
    await abrirMenuYEliminar();
    expect(dialogo.querySelector('[data-cf="alterno"]')).toBeNull();   // ya está cancelada
    dialogo.querySelector('[data-cf="si"]').click();
    await esperar(8);
    expect(db.seguimiento_tareas.some(x => x.id === t.id)).toBe(false);
});

test('ya no queda ningún cuadro del navegador en el módulo', () => {
    // Sólo queda el respaldo dentro de confirmar(), por si la capa del diálogo no existe.
    const usos = leer('js/seguimiento.js').match(/window\.confirm\(/g) || [];
    expect(usos).toHaveLength(1);
    expect(leer('js/seguimiento.js')).toContain("if (!el) return Promise.resolve(window.confirm(");
});

test('tablero y calendario se pintan con las mismas tareas', async () => {
    document.querySelector('#seg-views [data-vista="tablero"]').click();
    await esperar();
    const cols = [...document.querySelectorAll('#seg-body .seg-col-head .seg-pill')].map(p => p.textContent.trim());
    // Con la validación del Director instalada, «Por validar» va antes de Completada.
    expect(cols).toEqual(['Pendiente', 'En proceso', 'En revisión', 'Detenida', 'Por validar', 'Incompleta', 'Completada']);
    expect(document.querySelector('#seg-body .seg-card[data-id="a1"]')).not.toBeNull();
    // Las tarjetas también se pueden palomear.
    expect(document.querySelector('#seg-body .seg-card[data-id="a1"] .seg-hecho[data-accion="completar"]')).not.toBeNull();

    document.querySelector('#seg-views [data-vista="calendario"]').click();
    await esperar();
    expect(document.querySelectorAll('#seg-body .seg-cal-day').length % 7).toBe(0);

    document.querySelector('#seg-views [data-vista="resumen"]').click();
    await esperar();
    expect(document.querySelectorAll('#seg-body .seg-sd-card')).toHaveLength(6);

    document.querySelector('#seg-views [data-vista="lista"]').click();
    await esperar();
});

test('los tooltips son propios del módulo, no los del navegador', async () => {
    // Ningún title nativo en el módulo: todos pasan por data-tip.
    expect(document.querySelectorAll('#seguimiento-section [title], #seg-portal [title]')).toHaveLength(0);
    const casilla = document.querySelector('#seg-body .seg-row .seg-hecho');
    casilla.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 450));
    const tipEl = document.getElementById('seg-tip');
    expect(tipEl.hidden).toBe(false);
    expect(tipEl.querySelector('.seg-tip-h').textContent).toContain('Marcar como hecha');
    expect(tipEl.querySelector('.seg-tip-sub')).not.toBeNull();
    // Al salir del elemento se va.
    casilla.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
    expect(tipEl.hidden).toBe(true);
    // El botón de nueva tarea enseña su atajo.
    expect(document.getElementById('seg-btn-nueva').dataset.tipKbd).toBe('N');
});

test('quien no tiene acceso no ve mensaje: regresa a su sección de inicio', async () => {
    rol = null;
    window.dispatchEvent(new CustomEvent('aifa:login'));
    await esperar();
    expect(document.getElementById('menu-seguimiento').style.display).toBe('none');
    expect(document.getElementById('seg-body')).toBeNull();
    expect(seccion().textContent.trim()).toBe('');
    expect(window.showSection).toHaveBeenCalledWith('coord-auditoria');
    expect(seccion().classList.contains('active')).toBe(false);
});

test('sin sesión no se mueve nada: manda la pantalla de inicio de sesión', async () => {
    window.showSection.mockClear();
    sesion = null;
    rol = 'admin';
    seccion().classList.add('active');
    window.dispatchEvent(new CustomEvent('aifa:login'));
    await esperar();
    expect(document.getElementById('menu-seguimiento').style.display).toBe('none');
    expect(window.showSection).not.toHaveBeenCalled();
    seccion().classList.remove('active');
});

test('al volver a tener acceso, reaparece', async () => {
    sesion = { user: { email: 'isaac.lopez@aifa.operaciones', user_metadata: {} } };
    rol = 'admin';
    window.dispatchEvent(new CustomEvent('aifa:login'));
    await esperar();
    expect(document.getElementById('menu-seguimiento').style.display).toBe('');
});

test('si Seguimiento es su único módulo y no tiene acceso, se le dice por qué no ve nada (no una pantalla en blanco)', async () => {
    const antes = window.getDefaultAllowedSection;
    window.getDefaultAllowedSection = () => 'seguimiento';
    rol = null;
    seccion().classList.add('active');
    window.dispatchEvent(new CustomEvent('aifa:login'));
    await esperar();
    expect(seccion().textContent).toContain('no tiene acceso a Seguimiento');
    expect(seccion().textContent).toContain('Seguimiento → Acceso');
    window.getDefaultAllowedSection = antes;
    rol = 'admin';
    window.dispatchEvent(new CustomEvent('aifa:login'));
    await esperar();
});

test('quien está en Acceso ve el módulo aunque la lista de módulos de Usuarios lo esconda', async () => {
    const link = document.getElementById('menu-seguimiento');
    link.classList.add('perm-hidden');
    rol = 'editor';
    window.dispatchEvent(new CustomEvent('aifa:login'));
    await esperar();
    expect(link.classList.contains('perm-hidden')).toBe(false);
    // Y si los permisos de la plataforma se aplican después, se vuelve a mostrar.
    link.classList.add('perm-hidden');
    await esperar(2);
    expect(link.classList.contains('perm-hidden')).toBe(false);
    rol = 'admin';
    window.dispatchEvent(new CustomEvent('aifa:login'));
    await esperar();
});

test('Acceso avisa quién tiene el módulo marcado pero no está dado de alta, y lo deja listo con un clic', async () => {
    const original = sb.rpc.getMockImplementation();
    sb.rpc.mockImplementation(async nombre => (nombre === 'seguimiento_pendientes_acceso'
        ? { data: [{ email: 'persona.prueba@aifa.operaciones', nombre: 'Persona Prueba' }], error: null }
        : original(nombre)));
    await entrar();
    document.getElementById('seg-btn-acceso').click();
    await esperar();
    const barra = document.querySelector('#seg-acc-lista .seg-acc-bar.is-pend');
    expect(barra.textContent).toContain('1 persona tiene Seguimiento marcado en Usuarios pero no está aquí');
    barra.querySelector('[data-acc-pend]').click();
    expect(document.getElementById('seg-acc-user').value).toBe('persona.prueba@aifa.operaciones');
    expect(document.getElementById('seg-acc-nombre').value).toBe('Persona Prueba');
    sb.rpc.mockImplementation(original);
    document.querySelector('#seg-modal [data-m="cerrar"]')?.click();
    seccion().classList.remove('active');
});

test('la plataforma deja entrar a Seguimiento sin la casilla de Usuarios: ahí manda Acceso (script.js)', () => {
    const src = leer('script.js');
    expect(src).toMatch(/if \(sectionKey === 'seguimiento'\) return true;/);
    expect(src).toMatch(/from\('seguimiento_acceso'\)\.insert\(fila\)/);
    expect(leer('index.html')).toContain('id="au-reg-seg"');
});

test('index.html sólo agrega el botón oculto y los archivos del módulo', () => {
    const html = leer('index.html');
    expect(html).toMatch(/<a class="menu-item si-link si-link--l2" href="#" data-section="seguimiento" id="menu-seguimiento" style="display:none;" aria-hidden="true">/);
    // Va en Operación → Dirección (abajo de GPyC, antes de Archivo), junto
    // con la Agenda de Comités.
    const op = html.indexOf('id="sg-operacion"');
    const gpyc = html.indexOf('id="sg-gpyc"');
    const dir = html.indexOf('id="sg-direccion"');
    const archivo = html.indexOf('id="sg-archivo"');
    const link = html.indexOf('id="menu-seguimiento"');
    const agenda = html.indexOf('data-section="agenda"');
    expect(op).toBeLessThan(gpyc);
    expect(gpyc).toBeLessThan(dir);
    expect(dir).toBeLessThan(agenda);
    expect(agenda).toBeLessThan(link);
    expect(link).toBeLessThan(archivo);
    expect(html.match(/<a class="menu-item[^>]*data-section="agenda"/g)).toHaveLength(1);
    expect(html).toContain('<span class="si-grp-lbl">Dirección</span>');
    expect(html).toContain('<script src="js/seguimiento-core.js');
    expect(html).toContain('<script src="js/seguimiento.js');
});
