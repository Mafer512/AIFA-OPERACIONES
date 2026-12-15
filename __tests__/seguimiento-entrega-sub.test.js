/**
 * @jest-environment jsdom
 *
 * Cada quien entrega su subtarea (db/seguimiento_entrega_subtareas.sql): la suya
 * con nota y evidencia; la de otro no la puede palomear; quien valida puede
 * regresarla con su comentario. Arriba de la tarea se ve cómo va lo de cada quien.
 */
const fs = require('fs');
const path = require('path');
const C = require('../js/seguimiento-core');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

test('reglas: cómo va cada quien', () => {
    const t = { responsable: 'Ana Ruiz', corresponsables: [{ responsable: 'Luis García' }], checklist: [
        { id: 'a', texto: 'uno', hecho: true, resp: ['Ana Ruiz'] }, { id: 'b', texto: 'dos', resp: ['Luis García'] }, { id: 'c', texto: 'tres' }] };
    expect(C.repartoDe(t).map(x => [x.persona, x.total, x.faltan.length])).toEqual([['Ana Ruiz', 1, 0], ['Luis García', 1, 1]]);
    expect(C.repartoDe({ responsable: 'Ana', checklist: [{ id: 'a', texto: 'x' }] })).toEqual([]);
    // El recordatorio de quien ya cumplió no le pide lo de los demás.
    const m = C.mensajeWhatsApp(Object.assign({ titulo: 'T', estatus: 'en_proceso' }, t), '2026-12-10', '');
    expect(m).not.toContain('Pendiente por atender');
    expect(m).not.toContain('dos');
});

test('la base: cada quien lo suyo, aviso por subtarea y la última entrega la tarea', () => {
    const sql = leer('db/seguimiento_entrega_subtareas.sql');
    expect(sql).toContain("'subentrega', 'subregreso'))");
    expect(sql).toContain("NEW.estatus       := 'por_validar';");
    expect(sql).toContain('trg_seguimiento_entrega_subtareas');
    // Conserva los avisos que ya había.
    ['seg_asignada', 'seg_incompleta', 'seg_subtarea', "'seg_' || v_tipo"].forEach(x => expect(sql).toContain(x));
    expect(leer('supabase/functions/agenda-alertas/index.ts')).toContain("seg_subentrega: { etiqueta: 'AVANCE'");
});

/* ---------- En la página ---------- */
function baseFalsa(db, rol, correo, nombre) {
    let n = 100;
    const correr = q => {
        const filas = db[q.tabla] || (db[q.tabla] = []);
        const hits = filas.filter(r => q.filtros.every(([c, v]) => r[c] === v));
        if (q.op === 'insert') {
            const nueva = Object.assign({ id: 'n' + (++n), creado_en: new Date().toISOString() }, JSON.parse(JSON.stringify(q.datos)));
            filas.push(nueva);
            return { data: Object.assign({}, nueva), error: null };
        }
        if (q.op === 'update') {
            hits.forEach(r => {
                const d = JSON.parse(JSON.stringify(q.datos));
                // Lo que hace la base: apunta quién la entregó; con la última, la tarea queda por validar.
                if (Array.isArray(d.checklist)) {
                    d.checklist = d.checklist.map(i => {
                        const antes = (r.checklist || []).find(x => x.id === i.id) || {};
                        if (i.hecho && !antes.hecho) return Object.assign({}, i, { entregado_por: nombre, entregado_en: '2026-12-10T12:00:00Z' });
                        if (!i.hecho && antes.hecho) { const x = Object.assign({}, i); delete x.entregado_por; return x; }
                        return i;
                    });
                    if (d.checklist.every(i => i.hecho) && r.estatus !== 'por_validar') d.estatus = 'por_validar';
                }
                Object.assign(r, d);
            });
        }
        const data = JSON.parse(JSON.stringify(hits));
        return { data: q.uno ? data[0] || null : data, error: null };
    };
    const canal = { on: () => canal, subscribe: () => canal };
    return {
        rpc: async f => (f === 'seguimiento_mi_reparto'
            ? { data: { mios: [nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')], con_cuenta: ['ana ruiz', 'luis garcia', 'el director'] }, error: null }
            : { data: rol, error: null }),
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [], uno: false };
            const api = {
                select: () => api, order: () => api, limit: () => api,
                eq(c, v) { q.filtros.push([c, v]); return api; },
                insert(d) { q.op = 'insert'; q.datos = d; return api; },
                update(d) { q.op = 'update'; q.datos = d; return api; },
                single() { q.uno = true; return api; }, maybeSingle() { q.uno = true; return api; },
                then: (ok, mal) => Promise.resolve(correr(q)).then(ok, mal),
            };
            return api;
        },
        channel: () => canal, removeChannel() {},
        auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: { user: { email: correo, user_metadata: {} } } } }) },
        storage: { from: () => ({}) },
    };
}
const esperar = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 20)); };
const tarea = o => Object.assign({ id: 't1', folio: 4, titulo: 'Prueba 16', tipo: 'orden', estatus: 'en_proceso', prioridad: 'normal', aviso_dias: 7, recurrencia: 'ninguna',
    evidencias: [], etiquetas: [], subdireccion: 'DO', fecha_limite: '2026-12-20', entregada_en: null, responsable: 'Ana Ruiz', corresponsables: [{ responsable: 'Luis García' }],
    checklist: [{ id: 'a', texto: 'Levantamiento', hecho: false, resp: ['Ana Ruiz'] }, { id: 'b', texto: 'Dictamen', hecho: false, resp: ['Luis García'] }] }, o);

async function abrirComo(rol, nombre, t) {
    const correo = rol + '@prueba.mx';
    document.body.innerHTML = `
        <nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;">Seguimiento</a></nav>
        <main><div id="coord-auditoria-section" class="content-section"></div></main>`;
    const db = { seguimiento_acceso: [{ email: correo, nombre, rol }], seguimiento_tareas: [t], seguimiento_comentarios: [], seguimiento_actividad: [], agenda_2026: [] };
    window.supabaseClient = baseFalsa(db, rol, correo, nombre);
    sessionStorage.setItem('user_fullname', nombre);
    window.showSection = jest.fn();
    window.AifaPush = { despachar: jest.fn(async () => {}), estado: async () => 'activo' };
    new Function(leer('js/seguimiento.js'))();
    await esperar();
    document.getElementById('seguimiento-section').classList.add('active');
    await esperar();
    window.seguimientoModule.abrir('t1');
    await esperar(5);
    return db;
}
const casilla = cid => document.querySelector('#seg-ck .seg-ck-lista [data-ck="' + cid + '"] input[data-ck-accion="marcar"]');
const palomear = async (cid, si) => { const c = casilla(cid); c.checked = si; c.dispatchEvent(new Event('change', { bubbles: true })); await esperar(3); };
const parte = () => document.querySelector('#seg-drawer .seg-mi-parte');
const dialogo = () => document.getElementById('seg-confirm');
const aceptar = async () => { dialogo().querySelector('[data-cf="si"]').click(); await esperar(); };
const toasts = () => document.getElementById('seg-toasts').textContent;

describe('a quien le toca', () => {
    let db;
    const sub = cid => db.seguimiento_tareas[0].checklist.find(i => i.id === cid);
    beforeAll(async () => { db = await abrirComo('editor', 'Ana Ruiz', tarea()); });

    test('arriba ve lo que le toca, y la de Luis no la puede palomear', () => {
        expect(parte().textContent).toContain('Te toca 1 subtarea');
        expect(parte().textContent).toContain('Levantamiento');
        expect(casilla('a').disabled).toBe(false);
        expect(casilla('b').disabled).toBe(true);
        // La tarea no se entrega a mano: se entrega sola con la última subtarea.
        expect(document.querySelector('#seg-drawer button.seg-barra-hecho')).toBeNull();
    });

    test('al palomear la suya: nota y evidencia; cancelar no entrega', async () => {
        await palomear('a', true);
        expect(dialogo().textContent).toContain('Entregar tu subtarea');
        expect(dialogo().querySelector('#seg-cf-arch')).not.toBeNull();
        dialogo().querySelector('[data-cf="no"]').click();
        await esperar();
        expect(sub('a').hecho).toBe(false);
        expect(casilla('a').checked).toBe(false);
    });

    test('al entregarla: queda con su nombre, ve que ya cumplió y qué falta de los demás', async () => {
        await palomear('a', true);
        document.getElementById('seg-cf-campo').value = 'Se levantó el acta';
        await aceptar();
        expect(sub('a')).toMatchObject({ hecho: true, obs: 'Se levantó el acta', entregado_por: 'Ana Ruiz' });
        expect(db.seguimiento_actividad.find(a => a.accion === 'subentrega').detalle).toMatchObject({ subtarea: 'Levantamiento', nota: 'Se levantó el acta' });
        expect(toasts()).toContain('Entregaste «Levantamiento»');
        expect(window.AifaPush.despachar).toHaveBeenCalled();
        expect(parte().textContent).toContain('Ya entregaste lo tuyo');
        expect(parte().textContent).toContain('Falta: Luis García (1)');
        expect(document.querySelector('#seg-ck [data-ck="a"] .seg-ck-quien').textContent).toContain('La entregaste');
        expect(document.querySelector('#seg-body .seg-row[data-id="t1"] .seg-tag.is-mi-ok')).not.toBeNull();
    });

    test('puede retirar su entrega', async () => {
        await palomear('a', false);
        expect(dialogo().textContent).toContain('¿Retirar tu entrega?');
        await aceptar();
        expect(sub('a').hecho).toBe(false);
        expect(parte().textContent).toContain('Te toca 1 subtarea');
    });
});

describe('quien valida', () => {
    let db;
    const sub = cid => db.seguimiento_tareas[0].checklist.find(i => i.id === cid);
    beforeAll(async () => {
        db = await abrirComo('admin', 'El Director', tarea({ checklist: [
            { id: 'a', texto: 'Levantamiento', hecho: true, resp: ['Ana Ruiz'], entregado_por: 'Ana Ruiz', entregado_en: '2026-12-09T12:00:00Z' },
            { id: 'b', texto: 'Dictamen', hecho: false, resp: ['Luis García'] }] }));
    });

    test('ve cómo va cada quien y quién entregó', () => {
        expect(parte().textContent).toContain('Falta: Luis García (1)');
        expect(parte().textContent).toContain('Ya entregaron: Ana Ruiz');
        expect(document.querySelector('#seg-ck [data-ck="a"] .seg-ck-quien').textContent).toContain('Entregó Ana Ruiz');
        expect(casilla('b').disabled).toBe(false);
    });

    test('regresa la de Ana con su comentario; a Luis no le afecta', async () => {
        await palomear('a', false);
        expect(dialogo().textContent).toContain('Regresar la subtarea');
        expect(dialogo().textContent).toContain('Ana Ruiz');
        document.getElementById('seg-cf-campo').value = 'Falta la firma';
        await aceptar();
        expect(sub('a')).toMatchObject({ hecho: false, regreso: { nota: 'Falta la firma' } });
        expect(sub('b').hecho).toBe(false);
        expect(db.seguimiento_comentarios.map(c => c.texto)).toEqual(['↩ «Levantamiento» regresada a Ana Ruiz: Falta la firma']);
        expect(document.querySelector('#seg-ck [data-ck="a"] .seg-ck-regreso').textContent).toContain('Falta la firma');
    });

    test('puede palomear la de otro; con la última la tarea queda por validar', async () => {
        await palomear('a', true);
        await esperar(3);
        expect(sub('a').hecho).toBe(true);
        await palomear('b', true);
        await esperar(3);
        expect(db.seguimiento_tareas[0].estatus).toBe('por_validar');
        expect(toasts()).toContain('la tarea pasó a «Por validar»');
    });
});
