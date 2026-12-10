/**
 * @jest-environment jsdom
 *
 * A quién le toca cada subtarea: en una tarea con varios responsables se arrastra
 * a la persona a su subtarea (o se elige en «Asignar») y la base le avisa sola
 * (db/seguimiento_subtareas_responsables.sql).
 */
const fs = require('fs');
const path = require('path');
const C = require('../js/seguimiento-core');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

const base = o => Object.assign({ responsable: 'Karen Tovar', corresponsables: [{ responsable: 'Gerente de Proyectos', responsable_nombre: 'Luis García' }],
    checklist: [{ id: 'a', texto: 'paso 1', hecho: false }, { id: 'b', texto: 'paso 2', hecho: false }] }, o);

describe('reglas', () => {
    test('las personas de la tarea: el principal y los demás, con quien ocupa el cargo', () => {
        expect(C.personasDe(base())).toEqual(['Karen Tovar', 'Luis García']);
        expect(C.personasDe({ responsable: 'Ana', corresponsables: [{ responsable: 'ANA ' }] })).toEqual(['Ana']);
        expect(C.personasDe({})).toEqual([]);
    });
    test('poner y quitar; no repite ni toca las demás subtareas', () => {
        const t = base();
        t.checklist = C.asignarSubtarea(t, 'a', 'Karen Tovar', true);
        t.checklist = C.asignarSubtarea(t, 'a', 'karen  tovar'.replace('  ', ' '), true);
        expect(t.checklist[0].resp).toHaveLength(1);
        expect(t.checklist[1]).toEqual({ id: 'b', texto: 'paso 2', hecho: false });
        t.checklist = C.asignarSubtarea(t, 'a', 'Karen Tovar', false);
        expect(t.checklist[0]).toEqual({ id: 'a', texto: 'paso 1', hecho: false });
    });
    test('quien ya no es responsable de la tarea deja de aparecer en sus subtareas', () => {
        const t = base({ checklist: [{ id: 'a', texto: 'x', resp: ['Luis García', 'Karen Tovar'] }] });
        expect(C.asignadosDe(t.checklist[0], t)).toEqual(['Karen Tovar', 'Luis García']);
        t.corresponsables = [];
        expect(C.asignadosDe(t.checklist[0], t)).toEqual(['Karen Tovar']);
    });
    test('la siguiente de una que se repite conserva el reparto', () => {
        const t = base({ id: 't', recurrencia: 'mensual', fecha_limite: '2026-12-10', checklist: [{ id: 'a', texto: 'x', hecho: true, resp: ['Karen Tovar'] }] });
        expect(C.siguienteOcurrencia(t, '2026-12-10').checklist).toEqual([{ id: 'a', texto: 'x', hecho: false, resp: ['Karen Tovar'] }]);
    });
    test('el recordatorio por WhatsApp le dice a cada quien lo suyo', () => {
        const t = base({ titulo: 'Prueba 16', estatus: 'pendiente', checklist: [{ id: 'a', texto: 'paso 1', resp: ['Karen Tovar'] }, { id: 'b', texto: 'paso 2', resp: ['Luis García'] }] });
        const m = C.mensajeWhatsApp(t, '2026-12-10', '');
        expect(m).toContain('Lo que te toca a ti');
        expect(m).toContain('paso 1');
        expect(m).not.toContain('paso 2');
        // Sin repartir, como siempre.
        expect(C.mensajeWhatsApp(base({ titulo: 'x', estatus: 'pendiente' }), '2026-12-10', '')).toContain('Pendiente por atender:');
    });
    test('la base: sólo avisa de lo nuevo, a responsables de la tarea', () => {
        const sql = leer('db/seguimiento_subtareas_responsables.sql');
        expect(sql).toContain("'seg_incompleta', 'seg_subtarea'))");
        expect(sql).toContain("'regresada', 'incompleta', 'subtarea'))");
        expect(sql).toContain('a.persona = ANY (public._seguimiento_personas(p_nuevo))');
        // Conserva lo que ya avisaba.
        ['seg_asignada', 'seg_incompleta', "'seg_' || v_tipo", "'entrega'"].forEach(x => expect(sql).toContain(x));
        expect(leer('supabase/functions/agenda-alertas/index.ts')).toContain("seg_subtarea: { etiqueta: 'TE TOCA'");
    });
});

/* ---------- En la página ---------- */
function baseFalsa(db, rol, correo) {
    let n = 100;
    const correr = q => {
        const filas = db[q.tabla] || (db[q.tabla] = []);
        const hits = filas.filter(r => q.filtros.every(([c, v]) => r[c] === v));
        if (q.op === 'insert') {
            const nueva = Object.assign({ id: 'n' + (++n), folio: n, creado_en: new Date().toISOString() }, JSON.parse(JSON.stringify(q.datos)));
            filas.push(nueva);
            return { data: Object.assign({}, nueva), error: null };
        }
        if (q.op === 'update') { db.guardados.push(q.datos); hits.forEach(r => Object.assign(r, JSON.parse(JSON.stringify(q.datos)))); }
        const data = JSON.parse(JSON.stringify(hits));
        return { data: q.uno ? data[0] || null : data, error: null };
    };
    const canal = { on: () => canal, subscribe: () => canal };
    return {
        rpc: async () => ({ data: rol, error: null }),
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
const tarea = o => Object.assign({ folio: 1, tipo: 'orden', estatus: 'en_proceso', prioridad: 'normal', aviso_dias: 7, recurrencia: 'ninguna',
    evidencias: [], etiquetas: [], subdireccion: 'DO', fecha_limite: '2026-12-20', entregada_en: null, responsable_nombre: null }, base(), o);

describe('repartir desde la tarea', () => {
    let db;
    const de = id => db.seguimiento_tareas.find(t => t.id === id);
    const item = cid => document.querySelector('#seg-ck .seg-ck-lista [data-ck="' + cid + '"]');
    const abrir = async id => { document.querySelector('#seg-drawer [data-dr="cerrar"]')?.click(); await esperar(3); window.seguimientoModule.abrir(id); await esperar(5); };
    const arrastrar = (origen, hasta) => {
        const datos = {};
        const ev = (tipo, el) => {
            const e = new Event(tipo, { bubbles: true, cancelable: true });
            e.dataTransfer = { setData: (k, v) => { datos[k] = v; }, getData: k => datos[k], files: [] };
            el.dispatchEvent(e);
            return e;
        };
        ev('dragstart', origen);
        const sobre = ev('dragover', hasta);
        const marcada = hasta.classList.contains('is-soltar');
        ev('drop', hasta);
        return { permitido: sobre.defaultPrevented, marcada };
    };
    const toasts = () => document.getElementById('seg-toasts').textContent;

    beforeAll(async () => {
        document.body.innerHTML = `
            <nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;">Seguimiento</a></nav>
            <main><div id="coord-auditoria-section" class="content-section"></div></main>`;
        db = { guardados: [], seguimiento_acceso: [{ email: 'a@prueba.mx', nombre: 'El Director', rol: 'admin' }], seguimiento_comentarios: [], seguimiento_actividad: [], agenda_2026: [],
            seguimiento_tareas: [
                tarea({ id: 'r1', folio: 1, titulo: 'Prueba 16' }),
                tarea({ id: 'r2', folio: 2, titulo: 'De una persona', corresponsables: [] }),
                tarea({ id: 'r3', folio: 3, titulo: 'Ya validada', estatus: 'completada', checklist: [{ id: 'a', texto: 'paso 1', hecho: true, resp: ['Luis García'] }] }),
            ] };
        window.supabaseClient = baseFalsa(db, 'admin', 'a@prueba.mx');
        sessionStorage.setItem('user_fullname', 'El Director');
        window.showSection = jest.fn();
        window.AifaPush = { despachar: jest.fn(async () => {}), estado: async () => 'activo' };
        new Function(leer('js/seguimiento.js'))();
        await esperar();
        document.getElementById('seguimiento-section').classList.add('active');
        await esperar();
    });

    test('con dos responsables y subtareas, se ven las personas para arrastrar, arriba y junto a la lista', async () => {
        await abrir('r1');
        const nombres = sel => [...document.querySelectorAll(sel)].map(x => x.dataset.persona);
        expect(nombres('#seg-drawer .seg-resumen [data-persona]')).toEqual(['Karen Tovar', 'Luis García']);
        expect(nombres('#seg-ck .seg-ck-equipo [data-persona]')).toEqual(['Karen Tovar', 'Luis García']);
        expect(item('a').querySelector('.seg-ck-quien').textContent).toBe('Asignar');
    });

    test('arrastrar a dos personas: se ve al momento y es un solo guardado (un aviso por persona)', async () => {
        db.guardados.length = 0;
        const persona = n => document.querySelector('#seg-drawer .seg-resumen [data-persona="' + n + '"]');
        expect(arrastrar(persona('Karen Tovar'), item('a'))).toEqual({ permitido: true, marcada: true });
        expect(item('a').querySelector('.seg-ck-quien').textContent).toContain('Karen Tovar');
        arrastrar(document.querySelector('#seg-ck .seg-ck-equipo [data-persona="Luis García"]'), item('b'));
        expect(toasts()).toContain('A Luis García le toca «paso 2»');
        expect(db.guardados).toHaveLength(0);
        await esperar(140);
        expect(db.guardados.filter(g => g.checklist)).toHaveLength(1);
        expect(de('r1').checklist.map(i => i.resp)).toEqual([['Karen Tovar'], ['Luis García']]);
        expect(window.AifaPush.despachar).toHaveBeenCalled();
        expect(db.seguimiento_actividad.find(a => a.accion === 'reparto').detalle.lista).toEqual(['Karen Tovar → «paso 1»', 'Luis García → «paso 2»']);
    });

    test('si llega un cambio con la persona agarrada, el panel espera a que se suelte', async () => {
        await abrir('r1');
        const chip = document.querySelector('#seg-ck .seg-ck-equipo [data-persona="Karen Tovar"]');
        chip.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        const otra = document.querySelector('#seg-drawer [data-dr="datos"]');
        otra.click();   // cualquier cosa que repinte el panel
        expect(chip.isConnected).toBe(true);
        document.dispatchEvent(new Event('pointerup', { bubbles: true }));
        await esperar(2);
        expect(chip.isConnected).toBe(false);
        expect(document.querySelector('#seg-ck .seg-ck-equipo [data-persona="Karen Tovar"]')).not.toBeNull();
    });

    test('soltar fuera de una subtarea no hace nada', () => {
        const r = arrastrar(document.querySelector('#seg-ck [data-persona="Karen Tovar"]'), document.getElementById('seg-ck-nuevo'));
        expect(r.permitido).toBe(false);
        expect(document.getElementById('seg-ck-nuevo').value).toBe('');
        expect(document.querySelector('#seg-drawer.is-repartiendo, .is-soltar')).toBeNull();
    });

    test('sin arrastrar (teléfono): «Asignar» pone a otra persona o la quita; cerrar guarda de inmediato', async () => {
        const elegir = async n => {
            item('a').querySelector('[data-ck-accion="asignar"]').click();
            [...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')].find(b => b.textContent.includes(n)).click();
            await esperar(2);
        };
        await elegir('Luis García');
        expect(item('a').querySelector('.seg-ck-quien').textContent).toContain('2 personas');
        await elegir('Karen Tovar');
        expect(item('a').querySelector('.seg-ck-quien').textContent).toContain('Luis García');
        document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
        await esperar();
        expect(de('r1').checklist[0].resp).toEqual(['Luis García']);
    });

    test('tocar a la persona muestra sus subtareas para elegir', async () => {
        await abrir('r1');
        document.querySelector('#seg-ck .seg-ck-equipo [data-persona="Karen Tovar"]').click();
        const menu = document.getElementById('seg-menu');
        expect(menu.textContent).toContain('Le toca a Karen Tovar');
        expect(menu.querySelectorAll('.seg-menu-item[data-i]')).toHaveLength(2);
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

    test('con un solo responsable no estorba; ya validada, sólo se lee', async () => {
        await abrir('r2');
        expect(document.querySelector('#seg-drawer [data-persona], #seg-ck .seg-ck-quien')).toBeNull();
        await abrir('r3');
        expect(document.querySelector('#seg-drawer [data-persona]')).toBeNull();
        expect(item('a').querySelector('span.seg-ck-quien').textContent).toContain('Luis García');
    });
});
