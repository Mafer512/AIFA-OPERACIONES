/**
 * @jest-environment jsdom
 *
 * Seguridad y carga (db/seguimiento_mejoras.sql), vistas desde la página: lo
 * instalado se pregunta en una sola llamada, los comentarios los cuenta la base,
 * no se traen las cerradas de hace más de un año hasta que se piden, la fecha
 * límite sólo la mueve quien puede y cada responsable queda con su cuenta.
 */
const fs = require('fs');
const path = require('path');
require('../js/seguimiento-core');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

test('la base: hora real de entrega, autor por la base, fecha límite y lista de acceso', () => {
    const sql = leer('db/seguimiento_mejoras.sql');
    expect(sql).toContain("NEW.entregada_en  := CASE WHEN v_sistema THEN coalesce(NEW.entregada_en, now()) ELSE now() END;");
    expect(sql).toContain('trg_seguimiento_comentario_autor');
    expect(sql).toContain('trg_seguimiento_actividad_autor');
    expect(sql).toMatch(/RAISE EXCEPTION 'Sólo el Director, quien valida o quien creó la tarea puede cambiar la fecha límite\.'/);
    expect(sql).toContain("USING (public.seguimiento_es_admin() OR email = lower(coalesce(auth.jwt() ->> 'email', '')));");
    // Los avisos ya no buscan sólo por nombre.
    expect(sql).not.toMatch(/_seguimiento_notificar[\s\S]*seguimiento_cuentas_por_nombre\(p\.nombre\)/);
    expect(sql).toContain('public._seguimiento_cuenta_de(v_nuevo, ');
});

function baseFalsa(db, rol, correo) {
    const llamadas = [];
    let n = 100;
    const correr = q => {
        llamadas.push(q);
        const filas = db[q.tabla] || (db[q.tabla] = []);
        let hits = filas.filter(r => q.filtros.every(([c, v]) => r[c] === v));
        if (q.lt) hits = hits.filter(r => String(r[q.lt[0]]) < q.lt[1]);
        if (q.en) hits = hits.filter(r => q.en[1].includes(r[q.en[0]]));
        // «or»: abiertas, o cerradas de hace menos de un año.
        if (q.o) { const corte = q.o.split('actualizado_en.gte.')[1]; hits = hits.filter(r => !['completada', 'cancelada'].includes(r.estatus) || String(r.actualizado_en) >= corte); }
        if (q.op === 'insert') {
            const nueva = Object.assign({ id: 'n' + (++n), creado_en: new Date().toISOString() }, JSON.parse(JSON.stringify(q.datos)));
            filas.push(nueva);
            return { data: Object.assign({}, nueva), error: null };
        }
        if (q.op === 'update') hits.forEach(r => Object.assign(r, JSON.parse(JSON.stringify(q.datos))));
        const data = JSON.parse(JSON.stringify(hits));
        return { data: q.uno ? data[0] || null : data, error: null };
    };
    const canal = { on: () => canal, subscribe: () => canal };
    return {
        llamadas,
        rpc: async f => {
            llamadas.push({ rpc: f });
            if (f === 'seguimiento_capacidades') {
                const columnas = {};
                ['entregada_en', 'clase', 'responsable_nombre', 'corresponsables', 'responsable_nota', 'entrega_nota', 'incompleta_nota', 'responsable_email'].forEach(c => { columnas[c] = true; });
                return { data: { columnas, reparto: { mios: [], con_cuenta: [] } }, error: null };
            }
            if (f === 'seguimiento_n_comentarios') return { data: [{ tarea_id: 'a1', n: 7 }], error: null };
            if (f === 'seguimiento_validadores_nombres') return { data: ['El Director'], error: null };
            if (f === 'seguimiento_responsables') return { data: [{ email: 'juan1@x.mx', nombre: 'Juan Pérez' }, { email: 'juan2@x.mx', nombre: 'Juan Pérez' }], error: null };
            return { data: rol, error: null };
        },
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [], uno: false };
            const api = {
                select(c) { if (q.op === 'select') q.columnas = c; return api; }, order: () => api, limit: () => api,
                or(o) { q.o = o; return api; }, lt(c, v) { q.lt = [c, v]; return api; }, in(c, v) { q.en = [c, v]; return api; },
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
const tarea = o => Object.assign({ folio: 1, tipo: 'orden', estatus: 'pendiente', prioridad: 'normal', aviso_dias: 7, recurrencia: 'ninguna', clase: 'agenda',
    checklist: [], evidencias: [], etiquetas: [], subdireccion: 'DO', fecha_limite: '2026-12-20', actualizado_en: '2026-12-01T00:00:00' }, o);

describe('un editor', () => {
    let db, sb;
    const fila = id => document.querySelector('#seg-body .seg-row[data-id="' + id + '"]');
    beforeAll(async () => {
        document.body.innerHTML = `
            <nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;">Seguimiento</a></nav>
            <main><div id="coord-auditoria-section" class="content-section"></div></main>`;
        db = { seguimiento_acceso: [{ email: 'luis@x.mx', nombre: 'Luis García', rol: 'editor' }], seguimiento_comentarios: [], seguimiento_actividad: [], agenda_2026: [],
            seguimiento_tareas: [
                tarea({ id: 'a1', titulo: 'Del Director', creado_por_email: 'director@x.mx', creado_por: 'El Director' }),
                tarea({ id: 'a2', folio: 2, titulo: 'Mía', creado_por_email: 'luis@x.mx' }),
                tarea({ id: 'v1', folio: 3, titulo: 'Cerrada vieja', estatus: 'completada', actualizado_en: '2024-01-10T00:00:00' }),
                tarea({ id: 'v2', folio: 4, titulo: 'Cerrada reciente', estatus: 'completada', actualizado_en: '2026-11-10T00:00:00', descripcion: 'Lo que se pidió', validada_por: 'El Director' }),
            ] };
        sb = baseFalsa(db, 'editor', 'luis@x.mx');
        window.supabaseClient = sb;
        sessionStorage.setItem('user_fullname', 'Luis García');
        window.showSection = jest.fn();
        new Function(leer('js/seguimiento.js'))();
        await esperar();
        document.getElementById('seguimiento-section').classList.add('active');
        await esperar();
    });

    test('lo instalado, en una sola llamada (no una consulta por columna)', () => {
        const sondeos = sb.llamadas.filter(q => q.tabla === 'seguimiento_tareas' && q.op === 'select' && q.columnas && q.columnas !== '*');
        expect(sondeos).toEqual([]);
        expect(sb.llamadas.some(q => q.rpc === 'seguimiento_capacidades')).toBe(true);
    });

    test('los comentarios los cuenta la base', () => {
        expect(sb.llamadas.some(q => q.tabla === 'seguimiento_comentarios' && q.op === 'select')).toBe(false);
        expect(fila('a1').querySelector('[data-accion="comentarios"]').textContent).toBe('7');
    });

    test('las cerradas de hace más de un año llegan al pedir ver las cerradas', async () => {
        document.getElementById('seg-btn-cerradas').click();
        await esperar(4);
        expect(fila('v2')).not.toBeNull();
        expect(fila('v1')).not.toBeNull();
        expect(sb.llamadas.some(q => q.tabla === 'seguimiento_tareas' && q.lt)).toBe(true);
        document.getElementById('seg-btn-cerradas').click();
        await esperar(2);
    });

    test('la fecha límite: la de su tarea sí, la del Director no', async () => {
        expect(fila('a1').querySelector('[data-accion="fecha"]').disabled).toBe(true);
        expect(fila('a2').querySelector('[data-accion="fecha"]').disabled).toBe(false);
        window.seguimientoModule.abrir('a1');
        await esperar(4);
        document.querySelector('#seg-drawer [data-dr="datos"]').click();
        await esperar(2);
        expect(document.querySelector('#seg-drawer input[data-campo="fecha_limite"]').disabled).toBe(true);
        document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
        await esperar(2);
    });

    test('al asignar, se guarda la cuenta: dos que se llaman igual son dos personas', async () => {
        window.seguimientoModule.abrir('a2');
        await esperar(4);
        document.querySelector('#seg-drawer [data-dr="datos"]').click();
        await esperar(2);
        document.querySelector('#seg-drawer [data-dr="responsable"]').click();
        await esperar(4);
        const juanes = [...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')].filter(b => b.textContent.includes('Juan Pérez'));
        expect(juanes).toHaveLength(2);
        juanes[1].click();
        await esperar(4);
        expect(db.seguimiento_tareas.find(t => t.id === 'a2')).toMatchObject({ responsable: 'Juan Pérez', responsable_email: 'juan2@x.mx' });
    });

    test('una tarea validada la lee y la comenta, pero ya no la cambia', async () => {
        window.seguimientoModule.abrir('v2');
        await esperar(4);
        document.querySelector('#seg-drawer [data-dr="datos"]').click();
        await esperar(2);
        const d = document.getElementById('seg-drawer');
        expect(d.querySelector('[data-campo="descripcion"]').disabled).toBe(true);
        expect(d.querySelector('#seg-drop')).toBeNull();
        expect(d.querySelector('#seg-composer')).not.toBeNull();
        d.querySelector('[data-dr="cerrar"]').click();
        await esperar(2);
    });
});
