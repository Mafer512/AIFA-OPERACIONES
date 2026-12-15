/**
 * @jest-environment jsdom
 *
 * «Incompleta»: quien valida marca lo que le entregaron como incompleto, con un
 * comentario si quiere; la base avisa sola a quien la hizo (db/seguimiento_incompleta.sql).
 */
const fs = require('fs');
const path = require('path');
const C = require('../js/seguimiento-core');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

describe('reglas', () => {
    const HOY = '2026-12-10';
    test('sigue abierta, cuenta como en curso y vuelve a correr su fecha límite', () => {
        const t = { estatus: 'incompleta', fecha_limite: '2026-12-01' };
        expect(C.estaAbierta(t)).toBe(true);
        expect(C.situacion(t, HOY)).toBe('vencida');
        expect(C.estadisticas([t], HOY)).toMatchObject({ abiertas: 1, en_proceso: 1, por_validar: 0, vencidas: 1 });
    });
    test('el tablero del inicio la cuenta y pide atención aunque no esté por vencer', () => {
        const r = C.resumenMando([{ id: '1', estatus: 'incompleta', subdireccion: 'SSO', fecha_limite: '2027-06-01' }], HOY);
        expect(r.incompletas).toBe(1);
        expect(r.atencion).toHaveLength(1);
    });
    test('la base: sólo la pone quien valida y el aviso lleva el comentario', () => {
        const sql = leer('db/seguimiento_incompleta.sql');
        expect(sql).toMatch(/RAISE EXCEPTION 'Sólo el Director o quien valida puede marcar/);
        expect(sql).toContain("'seg_regresada', 'seg_incompleta'))");
        expect(sql).toContain("CHECK (tipo IN ('asignada', 'entrega', 'validada', 'regresada', 'incompleta'))");
        expect(sql).toContain('left(NEW.incompleta_nota, 500)');
        // No manda además el de «regresada».
        expect(sql).toContain("NEW.estatus NOT IN ('por_validar', 'incompleta')");
        expect(leer('supabase/functions/agenda-alertas/index.ts')).toContain("seg_incompleta: { etiqueta: 'INCOMPLETA'");
    });
});

/* ---------- En la página ---------- */
function baseFalsa(db, rol, correo) {
    let n = 100;
    const correr = q => {
        const filas = db[q.tabla] || (db[q.tabla] = []);
        // Sin el script corrido, la columna no existe.
        if (q.op === 'select' && q.columnas === 'incompleta_nota' && db.sinIncompleta) return { data: null, error: { message: 'column does not exist' } };
        const hits = filas.filter(r => q.filtros.every(([c, v]) => r[c] === v));
        if (q.op === 'insert') {
            const nueva = Object.assign({ id: 'n' + (++n), folio: n, creado_en: new Date().toISOString() }, q.datos);
            filas.push(nueva);
            return { data: Object.assign({}, nueva), error: null };
        }
        if (q.op === 'update') {
            hits.forEach(r => {
                const d = Object.assign({}, q.datos);
                if (d.estatus === 'incompleta') Object.assign(d, { incompleta_en: new Date().toISOString(), entregada_por: null, entregada_en: null });
                Object.assign(r, d);
            });
        }
        const data = hits.map(r => Object.assign({}, r));
        return { data: q.uno ? data[0] || null : data, error: null };
    };
    const canal = { on: () => canal, subscribe: () => canal };
    return {
        rpc: async () => ({ data: rol, error: null }),
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [], uno: false };
            const api = {
                select(c) { if (q.op === 'select') q.columnas = c; return api; }, order: () => api, limit: () => api,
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
const tarea = o => Object.assign({ folio: 1, tipo: 'orden', estatus: 'pendiente', prioridad: 'normal', aviso_dias: 7, recurrencia: 'ninguna',
    checklist: [], evidencias: [], etiquetas: [], subdireccion: 'SSO', entregada_en: null, entregada_por: null, validada_en: null, validada_por: null }, o);

async function abrirComo(rol, nombre, tareas, extra) {
    const correo = rol + '@prueba.mx';
    document.body.innerHTML = `
        <nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;">Seguimiento</a></nav>
        <main><div id="coord-auditoria-section" class="content-section"></div></main>`;
    const db = Object.assign({ seguimiento_acceso: [{ email: correo, nombre, rol }], seguimiento_tareas: tareas,
        seguimiento_comentarios: [], seguimiento_actividad: [], agenda_2026: [] }, extra);
    window.supabaseClient = baseFalsa(db, rol, correo);
    sessionStorage.setItem('user_fullname', nombre);
    window.showSection = jest.fn();
    window.AifaPush = { despachar: jest.fn(async () => {}), estado: async () => 'activo' };
    new Function(leer('js/seguimiento.js'))();
    await esperar();
    document.getElementById('seguimiento-section').classList.add('active');
    await esperar();
    return db;
}
const fila = id => document.querySelector('#seg-body .seg-row[data-id="' + id + '"]');
const opciones = () => [...document.querySelectorAll('#seg-menu .seg-menu-item[data-i]')];
const nombres = () => opciones().map(b => b.textContent.trim());
const cerrarMenu = () => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
const elegir = async (id, txt) => {
    fila(id).querySelector('[data-accion="estatus"]').click();
    opciones().find(b => b.textContent.trim() === txt).click();
    await esperar(4);
};
const campo = () => document.getElementById('seg-cf-campo');
const boton = async cual => { document.querySelector('#seg-confirm [data-cf="' + cual + '"]').click(); await esperar(); };

describe('quien valida', () => {
    let db;
    const de = id => db.seguimiento_tareas.find(t => t.id === id);
    beforeAll(async () => {
        db = await abrirComo('admin', 'El Director', [
            tarea({ id: 'p1', folio: 1, titulo: 'Bacheo de rodaje', estatus: 'por_validar', responsable: 'Ana Ruiz', entregada_por: 'Luis García', entregada_en: '2026-12-09T10:00:00' }),
            tarea({ id: 'p2', folio: 2, titulo: 'Señalización', responsable: 'Ana Ruiz' }),
            tarea({ id: 'p3', folio: 3, titulo: 'Sin dueño' }),
        ]);
    });

    test('en el menú de estatus, «Incompleta» va después de «Por validar»', () => {
        fila('p1').querySelector('[data-accion="estatus"]').click();
        expect(nombres().indexOf('Incompleta')).toBe(nombres().indexOf('Por validar') + 1);
        cerrarMenu();
    });

    test('al elegirla pregunta qué falta y dice a quién le llega; cancelar no cambia nada', async () => {
        await elegir('p1', 'Incompleta');
        const caja = document.getElementById('seg-confirm');
        expect(caja.textContent).toContain('Marcar como incompleta');
        expect(caja.textContent).toContain('Ana Ruiz y Luis García');
        expect(campo()).not.toBeNull();
        await boton('no');
        expect(de('p1').estatus).toBe('por_validar');
    });

    test('al enviarla: estatus y comentario en un solo guardado, y queda en los comentarios', async () => {
        await elegir('p1', 'Incompleta');
        campo().value = '  Falta el oficio firmado  ';
        await boton('si');
        expect(de('p1')).toMatchObject({ estatus: 'incompleta', incompleta_nota: 'Falta el oficio firmado', incompleta_por: 'El Director' });
        expect(db.seguimiento_comentarios.map(c => c.texto)).toEqual(['⚠️ Incompleta: Falta el oficio firmado']);
        expect(db.seguimiento_actividad.filter(a => a.tarea_id === 'p1').map(a => a.accion)).toEqual(['incompleta']);
        expect(window.AifaPush.despachar).toHaveBeenCalled();
        expect(document.getElementById('seg-toasts').textContent).toContain('El aviso es para Ana Ruiz y Luis García');
    });

    test('volver a elegirla sirve para mandar otro comentario', async () => {
        await elegir('p1', 'Incompleta');
        expect(document.getElementById('seg-confirm').textContent).toContain('Enviar otro comentario');
        campo().value = 'Y la foto del terminado';
        await boton('si');
        expect(de('p1').incompleta_nota).toBe('Y la foto del terminado');
        expect(db.seguimiento_comentarios).toHaveLength(2);
    });

    test('el comentario es opcional', async () => {
        await elegir('p2', 'Incompleta');
        await boton('si');
        expect(de('p2')).toMatchObject({ estatus: 'incompleta', incompleta_nota: null });
        expect(db.seguimiento_comentarios).toHaveLength(2);
    });

    test('sin responsable lo dice: no hay a quién avisarle', async () => {
        await elegir('p3', 'Incompleta');
        expect(document.getElementById('seg-confirm').textContent).toContain('no hay a quién avisarle');
        await boton('no');
    });
});

test('mientras no se corra el script en la base, «Incompleta» no aparece', async () => {
    await abrirComo('admin', 'El Director', [tarea({ id: 'x1', titulo: 'Algo' })], { sinIncompleta: true });
    fila('x1').querySelector('[data-accion="estatus"]').click();
    expect(nombres()).toContain('Por validar');
    expect(nombres()).not.toContain('Incompleta');
    cerrarMenu();
});

describe('quien la hizo', () => {
    let db;
    beforeAll(async () => {
        db = await abrirComo('editor', 'Luis García', [
            tarea({ id: 'i1', folio: 1, titulo: 'Bacheo', estatus: 'incompleta', responsable: 'Luis García', incompleta_nota: 'Falta <b>el oficio</b>', incompleta_por: 'El Director', incompleta_en: '2026-12-10T09:00:00' }),
            tarea({ id: 'i2', folio: 2, titulo: 'Otra', responsable: 'Luis García' }),
        ]);
    });

    test('al abrirla ve arriba qué falta, y con un botón la vuelve a entregar', async () => {
        window.seguimientoModule.abrir('i1');
        await esperar(4);
        const barra = document.querySelector('#seg-drawer .seg-barra-hecho.is-incompleta');
        expect(barra.querySelector('.seg-incompleta-nota').textContent).toContain('Falta <b>el oficio</b>');
        expect(barra.textContent).toContain('La marcó El Director');
        expect(barra.querySelector('[data-dr="incompleta"]')).toBeNull();
        barra.querySelector('[data-dr="completar"]').click();
        await esperar();
        expect(document.querySelector('#seg-modal .seg-ent-box')).not.toBeNull();
        document.querySelector('#seg-modal [data-ent="cancelar"]').click();
        await esperar();
        document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
        await esperar();
    });

    test('no puede poner «Incompleta»', () => {
        fila('i2').querySelector('[data-accion="estatus"]').click();
        expect(nombres()).not.toContain('Incompleta');
        cerrarMenu();
        expect(db.seguimiento_tareas.find(t => t.id === 'i2').estatus).toBe('pendiente');
    });
});
