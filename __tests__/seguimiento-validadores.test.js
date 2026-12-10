/**
 * @jest-environment jsdom
 *
 * Seguimiento · quién más valida (db/seguimiento_validadores.sql): un editor
 * con la casilla «Valida» en Acceso da por terminadas (o regresa) las tareas
 * entregadas de su área, igual que el Director.
 */
const fs = require('fs');
const path = require('path');
require('../js/seguimiento-core');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

test('la base: valida el admin o el editor con la casilla, y la regla usa esa función', () => {
    const sql = leer('db/seguimiento_validadores.sql');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS puede_validar boolean NOT NULL DEFAULT false');
    expect(sql).toMatch(/a\.rol = 'admin' OR \(a\.rol = 'editor' AND a\.puede_validar\)/);
    expect(sql).toMatch(/AND NOT v_valida THEN\s+NEW\.estatus := 'por_validar'/);
    expect(sql).toMatch(/v_antes = 'completada' AND NEW\.estatus <> 'completada' AND NOT v_valida THEN\s+RAISE EXCEPTION 'Esta tarea ya fue validada/);
});

/* ---------- En la página, con la cuenta de un editor ---------- */
function fakeSupabase(db, opciones) {
    const llamadas = [];
    let folio = 100;
    const cliente = {
        llamadas, subidos: [], borrados: [], firmados: [],
        rpc: async () => ({ data: opciones.rol, error: null }),
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [], datos: null, uno: false };
            const correr = () => {
                llamadas.push(q);
                const filas = db[tabla] || (db[tabla] = []);
                const coincide = r => q.filtros.every(([c, v]) => r[c] === v);
                if (q.op === 'insert') {
                    const nueva = Object.assign({ id: 'n' + (++folio), folio, creado_en: new Date().toISOString() }, q.datos);
                    filas.push(nueva);
                    return { data: Object.assign({}, nueva), error: null };
                }
                if (q.op === 'update') {
                    const hits = filas.filter(coincide);
                    hits.forEach(r => {
                        const d = Object.assign({}, q.datos);
                        // Lo que hace el disparador de la base.
                        if (d.estatus === 'completada' && !(opciones.rol === 'admin' || opciones.valida)) d.estatus = 'por_validar';
                        if (r.estatus === 'completada' && d.estatus && d.estatus !== 'completada' && !(opciones.rol === 'admin' || opciones.valida)) {
                            throw Object.assign(new Error('Esta tarea ya fue validada'), { code: '42501' });
                        }
                        if (d.estatus === 'por_validar' && r.estatus !== 'por_validar') d.entregada_en = new Date().toISOString();
                        Object.assign(r, d);
                    });
                    return { data: q.uno ? (hits[0] ? Object.assign({}, hits[0]) : null) : hits, error: null };
                }
                if (q.op === 'delete') {
                    // Como la base: sólo admin o quien valida borra; si no, 0 renglones y sin error.
                    if (!(opciones.rol === 'admin' || opciones.valida)) return { data: [], error: null };
                    const hits = filas.filter(coincide);
                    db[tabla] = filas.filter(r => !coincide(r));
                    return { data: hits, error: null };
                }
                const data = filas.filter(coincide).map(r => Object.assign({}, r));
                return { data: q.uno ? data[0] || null : data, error: null };
            };
            const api = {
                select() { return api; }, order() { return api; }, limit() { return api; },
                eq(c, v) { q.filtros.push([c, v]); return api; },
                insert(d) { q.op = 'insert'; q.datos = d; return api; },
                update(d) { q.op = 'update'; q.datos = d; return api; },
                delete() { q.op = 'delete'; return api; },
                single() { q.uno = true; return api; }, maybeSingle() { q.uno = true; return api; },
                then(ok, mal) {
                    let r;
                    try { r = correr(); } catch (e) { r = { data: null, error: e }; }
                    return Promise.resolve(r).then(ok, mal);
                },
            };
            return api;
        },
        channel() { const ch = { on() { return ch; }, subscribe() { return ch; } }; return ch; },
        removeChannel() {},
        auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: { user: { email: opciones.email, user_metadata: {} } } } }) },
        storage: { from() { return {
            upload: async (ruta, archivo, o) => { cliente.subidos.push({ ruta, nombre: archivo.name, tipo: o && o.contentType }); return { error: null }; },
            remove: async rutas => { cliente.borrados.push(...rutas); return {}; },
            createSignedUrl: async (ruta, seg, o) => { cliente.firmados.push({ ruta, o }); return { data: { signedUrl: 'https://x/' + ruta }, error: null }; },
        }; } },
    };
    return cliente;
}
const esperar = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 20)); };
const tarea = o => Object.assign({ folio: 1, tipo: 'orden', estatus: 'pendiente', prioridad: 'normal', aviso_dias: 7, recurrencia: 'ninguna',
    checklist: [], evidencias: [], etiquetas: [], subdireccion: 'SSO', entregada_en: null, entregada_por: null, validada_en: null, validada_por: null }, o);


describe('un editor con «Valida»', () => {
    let db;
    beforeAll(async () => {
        document.body.innerHTML = `
            <nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;">Seguimiento</a></nav>
            <main><div id="coord-auditoria-section" class="content-section"></div></main>`;
        db = {
            seguimiento_acceso: [{ email: 'ana.ruiz@aifa.operaciones', nombre: 'Ana Ruiz', rol: 'editor', subdireccion: 'SSO', gerencia: null, puede_validar: true }],
            seguimiento_tareas: [
                tarea({ id: 'p1', folio: 7, titulo: 'Informe de fauna', estatus: 'por_validar', entregada_por: 'Luis García', entregada_en: '2026-12-01T10:00:00', fecha_limite: '2026-12-20' }),
                tarea({ id: 'p2', folio: 8, titulo: 'Bitácora de balizamiento', estatus: 'por_validar', entregada_por: 'Luis García', entregada_en: '2026-12-02T10:00:00', fecha_limite: '2026-12-20' }),
                tarea({ id: 'h1', folio: 9, titulo: 'Simulacro', estatus: 'en_proceso', fecha_limite: '2026-12-30' }),
            ],
            seguimiento_comentarios: [], seguimiento_actividad: [], agenda_2026: [],
        };
        window.supabaseClient = fakeSupabase(db, { rol: 'editor', valida: true, email: 'ana.ruiz@aifa.operaciones' });
        sessionStorage.setItem('user_fullname', 'Ana Ruiz');
        window.showSection = jest.fn();
        new Function(leer('js/seguimiento.js'))();
        await esperar();
        document.getElementById('seguimiento-section').classList.add('active');
        await esperar();
    });
    const fila = id => document.querySelector('#seg-body .seg-row[data-id="' + id + '"]');

    test('ve lo entregado como «falta tu validación» y lo valida con un clic', async () => {
        const c = fila('p1').querySelector('.seg-hecho.is-validar');
        expect(c.getAttribute('aria-label')).toBe('Validar tarea');
        c.click();
        await esperar();
        expect(db.seguimiento_tareas.find(t => t.id === 'p1').estatus).toBe('completada');
    });

    test('en el detalle tiene «Validar» e «Incompleta»', async () => {
        window.seguimientoModule.abrir('p2');
        await esperar(4);
        const barra = document.querySelector('#seg-drawer .seg-barra-hecho');
        expect(barra.textContent).toContain('falta tu validación');
        expect(barra.querySelector('[data-dr="validar"]')).not.toBeNull();
        expect(barra.querySelector('[data-dr="incompleta"]')).not.toBeNull();
        document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
        await esperar();
    });

    test('puede eliminar tareas (de su área); la base lo confirma', async () => {
        window.seguimientoModule.abrir('p2');
        await esperar(4);
        document.querySelector('#seg-drawer [data-dr="mas"]').click();
        const op = [...document.querySelectorAll('#seg-menu .seg-menu-item')].find(b => b.textContent.includes('Eliminar definitivamente'));
        expect(op).toBeTruthy();
        op.click();
        await esperar(2);
        document.querySelector('#seg-confirm [data-cf="si"]').click();
        await esperar(6);
        expect(db.seguimiento_tareas.some(t => t.id === 'p2')).toBe(false);
    });

    test('la base: sólo el admin, o quien valida dentro de su área, elimina', () => {
        const sql = leer('db/seguimiento_eliminar.sql');
        expect(sql).toMatch(/FOR DELETE TO authenticated\s+USING \(\s+public\.seguimiento_es_admin\(\)\s+OR \(public\.seguimiento_puede_validar\(\) AND public\.seguimiento_en_alcance\(subdireccion, gerencia\)\)/);
    });

    test('lo que él mismo palomea queda terminado (no espera a nadie)', async () => {
        fila('h1').querySelector('.seg-hecho').click();
        await esperar();
        expect(db.seguimiento_tareas.find(t => t.id === 'h1').estatus).toBe('completada');
    });
});
