/**
 * @jest-environment jsdom
 *
 * Más tiempo, menciones, plantillas, pasar pendientes, motivo de «Detenida», la
 * invitación a los avisos y las cifras del Resumen que se tocan
 * (js/seguimiento-extra.js y db/seguimiento_avisos_prorroga.sql).
 */
const fs = require('fs');
const path = require('path');
const C = require('../js/seguimiento-core');
const X = require('../js/seguimiento-extra');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');
const HOY = C.aISO(new Date());
const dia = n => C.sumarDias(HOY, n);

describe('cálculos', () => {
    test('pedir más tiempo: sólo en lo abierto, con fecha y de la agenda', () => {
        const t = { id: '1', fecha_limite: HOY, estatus: 'en_proceso' };
        expect(X.admiteProrroga(C, t)).toBe(true);
        expect(X.admiteProrroga(C, { ...t, estatus: 'por_validar' })).toBe(false);
        expect(X.admiteProrroga(C, { ...t, estatus: 'completada' })).toBe(false);
        expect(X.admiteProrroga(C, { ...t, fecha_limite: null })).toBe(false);
        expect(X.admiteProrroga(C, { ...t, clase: 'diaria' })).toBe(false);
    });
    test('las fechas de un clic parten de hoy si ya venció', () => {
        expect(X.fechasMas(C, '2026-12-01', '2026-12-17').map(x => x.iso)).toEqual(['2026-12-20', '2026-12-24', '2027-01-01', '2027-01-17']);
        expect(X.fechasMas(C, '2026-12-20', '2026-12-17')[1].iso).toBe('2026-12-27');
    });
    const gente = [{ nombre: 'Ana Ruiz', email: 'ana@x.mx', cargo: 'Gerente de Rampa' }, { nombre: 'Ana Ruizesparza', email: 'esparza@x.mx' }, { nombre: 'Luis García', email: 'luis@x.mx' }, { nombre: 'Sin Cuenta' }];
    test('detecta la mención que se escribe, no los correos', () => {
        expect(X.mencionEn('hola @an', 8)).toEqual({ ini: 5, q: 'an' });
        expect(X.mencionEn('escribe a ana@x', 15)).toBeNull();
        expect(X.mencionEn('@ nada', 6)).toBeNull();
        expect(X.mencionEn('hola', 4)).toBeNull();
    });
    test('sugiere por nombre (sin acentos) o por cargo', () => {
        expect(X.sugerirMenciones(C, gente, 'garcia').map(p => p.nombre)).toEqual(['Luis García']);
        expect(X.sugerirMenciones(C, gente, 'rampa').map(p => p.nombre)).toEqual(['Ana Ruiz']);
        expect(X.sugerirMenciones(C, gente, 'Ana Ruiz ')).toEqual([]);
    });
    test('el nombre completo cuenta, y no se confunde con uno más largo', () => {
        expect(X.mencionesDe(C, 'Ok @Ana Ruizesparza y @luis garcía.', gente).sort()).toEqual(['esparza@x.mx', 'luis@x.mx']);
        expect(X.mencionesDe(C, 'Ana Ruiz sin arroba', gente)).toEqual([]);
        expect(X.resaltarMenciones('va @Ana Ruiz, ok', ['Ana Ruiz'])).toBe('va <span class="segx-at">@Ana Ruiz</span>, ok');
    });
    test('plantilla: ida y vuelta, con los mismos tiempos y sin lo ya hecho', () => {
        const t = { titulo: 'Simulacro', tipo: 'orden', subdireccion: 'SSO', gerencia: 'G', fecha_inicio: '2026-12-01', fecha_limite: '2026-12-11', responsable: 'Ana', etiquetas: ['x'], evidencias: [{ path: 'p' }],
            checklist: [{ id: 'a', texto: 'Oficio', hecho: true, hecho_por: 'Ana', fecha_inicio: '2026-12-01', fecha: '2026-12-03', resp: ['Ana'] }, { id: 'b', texto: 'Revisar' }] };
        const d = X.plantillaDe(C, t, { responsables: false });
        expect(d).toMatchObject({ dias: 10, gerencia: 'G', checklist: [{ texto: 'Oficio', ini: 0, fin: 2 }, { texto: 'Revisar' }] });
        expect(d.responsable).toBeUndefined();
        expect(JSON.stringify(d)).not.toContain('"p"');
        const n = X.tareaDePlantilla(C, d, '2027-02-01');
        expect(n).toMatchObject({ titulo: 'Simulacro', fecha_inicio: '2027-02-01', fecha_limite: '2027-02-11' });
        expect(n.checklist[0]).toMatchObject({ texto: 'Oficio', hecho: false, fecha_inicio: '2027-02-01', fecha: '2027-02-03' });
        expect(n.checklist[0].resp).toBeUndefined();
        expect(X.plantillaDe(C, t, { responsables: true, general: true })).toMatchObject({ responsable: 'Ana', checklist: [{ resp: ['Ana'] }, {}] });
    });
    test('pasar pendientes: cambia a la persona en todo lo pendiente y no la duplica', () => {
        const t = { id: '1', responsable: 'Ana', corresponsables: [{ responsable: 'Luis' }], checklist: [{ texto: 'a', hecho: true, resp: ['Ana'] }, { texto: 'b', hecho: false, resp: ['Ana', 'Luis'] }] };
        expect(X.papelDe(C, t, 'ana')).toEqual({ principal: true, otro: false, subtareas: 1 });
        expect(X.papelDe(C, t, 'Otro')).toBeNull();
        const r = X.traspasar(C, t, 'Ana', { responsable: 'Luis', responsable_email: 'luis@x.mx' });
        expect(r).toMatchObject({ responsable: 'Luis', responsable_email: 'luis@x.mx', corresponsables: [] });
        expect(r.checklist[0].resp).toEqual(['Ana']);
        expect(r.checklist[1].resp).toEqual(['Luis']);
    });
});

describe('la base y los avisos del teléfono', () => {
    const sql = leer('db/seguimiento_avisos_prorroga.sql'), ts = leer('supabase/functions/agenda-alertas/index.ts');
    test('cada aviso nuevo tiene su texto en el teléfono y en la campanita', () => {
        const seg = leer('js/seguimiento.js');
        ['comentario', 'mencion', 'fecha', 'detenida', 'prorroga', 'prorroga_r', 'por_vencer', 'traspaso'].forEach(t => {
            expect(sql).toContain("'" + t + "'");
            expect(ts).toContain('seg_' + t + ': {');
            expect(seg.slice(seg.indexOf('CAMPANA_TIPO'))).toMatch(new RegExp('\\b' + t + ': '));
        });
    });
    test('la página carga el archivo antes del módulo', () => {
        const html = leer('index.html');
        expect(html.indexOf('js/seguimiento-extra.js')).toBeGreaterThan(0);
        expect(html.indexOf('js/seguimiento-extra.js')).toBeLessThan(html.indexOf('js/seguimiento.js?'));
    });
});

/* ---------- En la página ---------- */
const COLS = ['entregada_en', 'clase', 'responsable_nombre', 'corresponsables', 'responsable_nota', 'entrega_nota', 'incompleta_nota', 'responsable_email', 'cadena', 'prorroga'];
let rpcs = [];
function baseFalsa(db, rol, correo) {
    let n = 100;
    const correr = q => {
        const filas = db[q.tabla] || (db[q.tabla] = []);
        const hits = filas.filter(r => q.filtros.every(([c, v]) => r[c] === v));
        if (q.op === 'insert') {
            const nueva = Object.assign({ id: 'n' + (++n), folio: n, creado_en: new Date().toISOString() }, q.datos);
            filas.push(nueva);
            return { data: Object.assign({}, nueva), error: null };
        }
        if (q.op === 'update') hits.forEach(r => Object.assign(r, q.datos, q.datos.estatus === 'detenida' ? { detenida_por: 'Quien sea', detenida_en: new Date().toISOString() } : {}));
        const data = hits.map(r => Object.assign({}, r));
        return { data: q.uno ? data[0] || null : data, error: null };
    };
    const canal = { on: () => canal, subscribe: () => canal };
    return {
        rpc: async (f, a) => {
            rpcs.push([f, a]);
            const t = a && db.seguimiento_tareas.find(x => x.id === a.p_id);
            if (f === 'seguimiento_capacidades') return { data: { columnas: Object.fromEntries((db.cols || COLS).map(c => [c, true])), reparto: null }, error: null };
            if (f === 'seguimiento_responsables') return { data: db.cuentas || [], error: null };
            if (f === 'seguimiento_prorroga_pedir') { t.prorroga = { estado: 'pendiente', de: 'Quien pide', de_email: correo, fecha: a.p_fecha, motivo: a.p_motivo, en: new Date().toISOString() }; return { data: Object.assign({}, t), error: null }; }
            if (f === 'seguimiento_prorroga_responder') {
                Object.assign(t.prorroga, { estado: a.p_aprobar ? 'aprobada' : 'rechazada', nota: a.p_nota, respondio: 'Director', respondio_en: new Date().toISOString(), quedo: a.p_aprobar ? a.p_fecha || t.prorroga.fecha : t.fecha_limite });
                if (a.p_aprobar) { t.limite_original = t.fecha_limite; t.limite_movida = 1; t.fecha_limite = t.prorroga.quedo; }
                return { data: [Object.assign({}, t)], error: null };
            }
            if (f === 'seguimiento_traspasar') return { data: a.p_cambios.map(c => Object.assign(db.seguimiento_tareas.find(x => x.id === c.id), c)).map(x => Object.assign({}, x)), error: null };
            if (['seguimiento_n_comentarios', 'seguimiento_mi_reparto', 'seguimiento_cuentas'].includes(f)) return { data: [], error: null };
            return { data: rol, error: null };
        },
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [], uno: false };
            const api = { select: () => api, order: () => api, limit: () => api, eq(c, v) { q.filtros.push([c, v]); return api; },
                insert(d) { q.op = 'insert'; q.datos = d; return api; }, update(d) { q.op = 'update'; q.datos = d; return api; },
                single() { q.uno = true; return api; }, maybeSingle() { q.uno = true; return api; },
                then: (ok, mal) => Promise.resolve(correr(q)).then(ok, mal) };
            return api;
        },
        channel: () => canal, removeChannel() {},
        auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: { user: { email: correo, user_metadata: {} } } } }) },
        storage: { from: () => ({}) },
    };
}
const esperar = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 20)); };
const tarea = o => Object.assign({ folio: 1, tipo: 'orden', estatus: 'en_proceso', prioridad: 'normal', aviso_dias: 3, recurrencia: 'ninguna', checklist: [], evidencias: [], etiquetas: [], corresponsables: [],
    subdireccion: 'SSO', creado_en: new Date().toISOString(), creado_por_email: 'otra@prueba.mx', limite_movida: 0, prorroga: null }, o);
async function abrirComo(rol, nombre, tareas, extra, push) {
    const correo = rol + '@prueba.mx';
    localStorage.clear();
    rpcs = [];
    document.body.innerHTML = '<nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;">S</a></nav><main><div id="coord-auditoria-section" class="content-section"></div></main>';
    const db = Object.assign({ seguimiento_acceso: [{ email: correo, nombre, rol }], seguimiento_tareas: tareas, seguimiento_comentarios: [], seguimiento_actividad: [], agenda_2026: [] }, extra);
    window.supabaseClient = baseFalsa(db, rol, correo);
    sessionStorage.setItem('user_fullname', nombre);
    window.showSection = jest.fn(); window.scrollTo = jest.fn();
    window.AifaPush = Object.assign({ despachar: jest.fn(async () => {}), estado: async () => 'activo', instalada: () => true }, push);
    new Function(leer('js/seguimiento-extra.js'))();
    new Function(leer('js/seguimiento.js'))();
    await esperar();
    document.getElementById('seguimiento-section').classList.add('active');
    await esperar();
    return db;
}
const $ = s => document.querySelector(s);
const abrir = async id => { window.seguimientoModule.abrir(id); await esperar(4); };
const clic = async (s, n) => { $(s).click(); await esperar(n || 4); };
const toasts = () => document.getElementById('seg-toasts').textContent;

describe('quien trabaja la tarea (no puede mover la fecha)', () => {
    let db;
    beforeAll(async () => {
        db = await abrirComo('editor', 'Beto Pérez', [tarea({ id: 'a', titulo: 'Bacheo', responsable: 'Beto Pérez', fecha_limite: dia(2) })],
            { cuentas: [{ email: 'ana@x.mx', nombre: 'Ana Ruiz', subdireccion: 'SSO' }, { email: 'lejos@x.mx', nombre: 'Anabel Lejos', subdireccion: 'SSOPS' }] });
    });
    test('pide más tiempo con motivo; sin motivo no se envía', async () => {
        await abrir('a');
        expect($('.segx-plazo').textContent).toContain('¿No alcanza el tiempo?');
        await clic('[data-dr="pr-pedir"]');
        expect($('#segx-t').textContent).toContain('Pedir más tiempo');
        await clic('[data-x="enviar"]');
        expect($('#segx-mal').hidden).toBe(false);
        expect(rpcs.some(r => r[0] === 'seguimiento_prorroga_pedir')).toBe(false);
        document.querySelectorAll('.segx-chip')[0].click();
        $('#segx-motivo').value = 'El proveedor entrega el lunes';
        await clic('[data-x="enviar"]');
        expect(rpcs.find(r => r[0] === 'seguimiento_prorroga_pedir')[1]).toEqual({ p_id: 'a', p_fecha: dia(5), p_motivo: 'El proveedor entrega el lunes' });
        expect($('#seg-modal').hidden).toBe(true);
        expect($('.segx-plazo').textContent).toContain('Pediste más tiempo');
        expect($('#seg-body .seg-tag.is-prorroga')).not.toBeNull();
        expect(db.seguimiento_tareas[0].fecha_limite).toBe(dia(2));
    });
    test('con @ ofrece a los de su área y la mención va con el comentario', async () => {
        const ta = $('#seg-composer');
        ta.value = 'Listo, @ana'; ta.setSelectionRange(11, 11);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        expect([...document.querySelectorAll('#segx-men b')].map(b => b.textContent)).toEqual(['Ana Ruiz']);
        ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        expect(ta.value).toBe('Listo, @Ana Ruiz ');
        expect($('#segx-men').hidden).toBe(true);
        await clic('[data-dr="comentar"]');
        expect(db.seguimiento_comentarios[0]).toMatchObject({ texto: 'Listo, @Ana Ruiz', menciones: ['ana@x.mx'] });
        expect($('.segx-at').textContent).toBe('@Ana Ruiz');
    });
    test('al detenerla se pregunta qué la detiene, y se puede destrabar', async () => {
        document.querySelector('#seg-body .seg-row[data-id="a"] [data-accion="estatus"]').click();
        [...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')].find(b => b.textContent.trim() === 'Detenida').click();
        await esperar(3);
        expect($('#seg-confirm').textContent).toContain('Poner como detenida');
        $('#seg-cf-campo').value = 'Falta el oficio de Finanzas';
        await clic('#seg-confirm [data-cf="si"]');
        expect(db.seguimiento_tareas[0]).toMatchObject({ estatus: 'detenida', detenida_motivo: 'Falta el oficio de Finanzas' });
        expect($('.seg-barra-hecho.is-detenida').textContent).toContain('Falta el oficio de Finanzas');
        expect(db.seguimiento_actividad.map(a => a.accion)).toContain('detenida');
        await clic('[data-dr="destrabar"]');
        expect(db.seguimiento_tareas[0].estatus).toBe('en_proceso');
    });
    test('no ofrece pasar pendientes: no valida', () => {
        $('[data-vista="resumen"]').click();
        expect($('.seg-dash')).not.toBeNull();
        expect($('[data-res="pasar"]')).toBeNull();
    });
});

describe('quien valida', () => {
    let db;
    beforeAll(async () => {
        db = await abrirComo('admin', 'El Director', [
            tarea({ id: 'a', folio: 1, titulo: 'Bacheo', responsable: 'Beto Pérez', fecha_limite: dia(2), prorroga: { estado: 'pendiente', de: 'Beto Pérez', de_email: 'beto@x.mx', fecha: dia(9), motivo: 'Falta el material', en: new Date().toISOString() } }),
            tarea({ id: 'b', folio: 2, titulo: 'Señales', responsable: 'Beto Pérez', fecha_limite: dia(-3), checklist: [{ id: 'k', texto: 'Uno', hecho: false, resp: ['Beto Pérez'] }] }),
            tarea({ id: 'c', folio: 3, titulo: 'Luces', responsable: 'Ana Ruiz', fecha_limite: dia(20) }),
        ], { cuentas: [{ email: 'ana@x.mx', nombre: 'Ana Ruiz', subdireccion: 'SSO' }, { email: 'beto@x.mx', nombre: 'Beto Pérez', subdireccion: 'SSO' }] });
    });
    test('ve la solicitud arriba y la aprueba con otra fecha', async () => {
        expect($('#seg-prorrogas').textContent).toContain('Beto Pérez te pide más tiempo');
        await clic('[data-prorrogas]');
        expect($('#seg-modal').textContent).toContain('Falta el material');
        $('#segx-fecha').value = dia(5);
        $('#segx-fecha').dispatchEvent(new Event('change', { bubbles: true }));
        await clic('[data-x="si"]');
        expect(rpcs.find(r => r[0] === 'seguimiento_prorroga_responder')[1]).toEqual({ p_id: 'a', p_aprobar: true, p_nota: null, p_fecha: dia(5) });
        expect(db.seguimiento_tareas[0].fecha_limite).toBe(dia(5));
        expect($('#seg-prorrogas').innerHTML).toBe('');
        await abrir('a');
        expect($('.segx-movida').textContent).toContain('se recorrió 1 vez');
    });
    test('Resumen: cada cifra abre justo lo que cuenta', async () => {
        $('[data-vista="resumen"]').click();
        expect(+$('.seg-dash [data-res="nuevas"] b').textContent).toBe(3);
        await clic('.seg-dash [data-res="vencidas"]');
        expect([...document.querySelectorAll('#seg-modal .segx-fila-txt b')].map(x => x.textContent)).toEqual(['Señales']);
        await clic('#seg-modal [data-m="cerrar"]');
        await clic('.seg-load-row[data-v="Beto Pérez"]');
        expect(document.querySelectorAll('#seg-modal .segx-fila')).toHaveLength(2);
        await clic('#seg-modal [data-m="cerrar"]');
        await clic('.seg-legend [data-v="en_proceso"]');
        expect(document.querySelectorAll('#seg-body .seg-row[data-id]')).toHaveLength(3);
    });
    test('pasa los pendientes de una persona a otra, menos los que se desmarcan', async () => {
        $('[data-vista="resumen"]').click();
        await clic('.seg-load-row[data-v="Beto Pérez"]');
        await clic('[data-acc="0"]');
        expect($('[data-x="pasar"]').disabled).toBe(true);
        $('#segx-pasar [data-x="para"]').click();
        await esperar(2);
        [...document.querySelectorAll('#seg-menu .seg-menu-item')].find(b => b.textContent.includes('Ana Ruiz')).click();
        await esperar(2);
        const ch = $('#segx-pasar input[data-id="a"]');
        ch.checked = false; ch.dispatchEvent(new Event('change', { bubbles: true }));
        expect($('[data-x="pasar"]').textContent).toBe('Pasar 1 tarea');
        await clic('[data-x="pasar"]');
        const de = id => db.seguimiento_tareas.find(t => t.id === id);
        expect(de('b')).toMatchObject({ responsable: 'Ana Ruiz', responsable_email: 'ana@x.mx' });
        expect(de('b').checklist[0].resp).toEqual(['Ana Ruiz']);
        expect(de('a').responsable).toBe('Beto Pérez');
        expect(toasts()).toContain('1 tarea pasó a Ana Ruiz');
    });
    test('guarda una plantilla y la usa al crear', async () => {
        await abrir('b');
        $('[data-dr="mas"]').click();
        [...document.querySelectorAll('#seg-menu .seg-menu-item')].find(b => b.textContent.includes('Guardar como plantilla')).click();
        $('#segx-nombre').value = 'Señales de rampa';
        await clic('[data-x="guardar"]');
        expect(db.seguimiento_plantillas[0]).toMatchObject({ nombre: 'Señales de rampa', subdireccion: 'SSO' });
        document.getElementById('seg-btn-nueva').click();
        await esperar(2);
        await clic('[data-dr="plantillas"]');
        expect($('#segx-pl').textContent).toContain('Señales de rampa');
        await clic('#segx-pl [data-i="0"]');
        expect($('#seg-dr-titulo').value).toBe('Señales');
        expect($('#seg-drawer').innerHTML).toContain('Uno');   // la subtarea, a la vista
    });
});

describe('sin el script de la base y con los avisos apagados', () => {
    test('nada nuevo aparece, y «Detenida» cambia como antes', async () => {
        const db = await abrirComo('editor', 'Beto Pérez', [tarea({ id: 'a', titulo: 'Bacheo', responsable: 'Beto Pérez', fecha_limite: dia(2) })], { cols: COLS.filter(c => c !== 'prorroga') });
        await abrir('a');
        expect($('.segx-plazo')).toBeNull();
        expect($('#segx-men')).toBeNull();
        document.querySelector('#seg-body .seg-row[data-id="a"] [data-accion="estatus"]').click();
        [...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')].find(b => b.textContent.trim() === 'Detenida').click();
        await esperar(4);
        expect(db.seguimiento_tareas[0].estatus).toBe('detenida');
        expect(db.seguimiento_tareas[0]).not.toHaveProperty('detenida_motivo');
        expect($('#seg-invita').hidden).toBe(true);
    });
    test('la invitación: sale si no los tiene, y «Ahora no» la guarda una semana', async () => {
        await abrirComo('editor', 'Beto Pérez', [], {}, { estado: async () => 'apagado' });
        expect($('#seg-invita').hidden).toBe(false);
        await clic('[data-inv="no"]');
        expect($('#seg-invita').hidden).toBe(true);
        expect(+localStorage.getItem('aifa_seg_invita_avisos')).toBeGreaterThan(0);
        await abrirComo('editor', 'Beto Pérez', [], { push_subscriptions: [{ id: 1 }] }, { estado: async () => 'apagado' });
        expect($('#seg-invita').hidden).toBe(true);
    });
});
