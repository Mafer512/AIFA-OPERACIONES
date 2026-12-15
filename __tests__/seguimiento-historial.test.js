/**
 * @jest-environment jsdom
 *
 * Seguimiento · Historial (db/seguimiento_auditoria.sql): la base deja huella
 * de cada alta, cambio y eliminación de tareas, y el admin la consulta.
 */
const fs = require('fs');
const path = require('path');
require('../js/seguimiento-core');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

describe('la base', () => {
    const sql = leer('db/seguimiento_auditoria.sql');
    test('un disparador registra altas, cambios y eliminaciones', () => {
        expect(sql).toMatch(/AFTER INSERT OR UPDATE OR DELETE ON public\.seguimiento_tareas/);
        expect(sql).toContain("CASE TG_OP WHEN 'INSERT' THEN 'alta' WHEN 'UPDATE' THEN 'cambio' ELSE 'eliminacion' END");
        // Al eliminar se guarda la foto completa de la tarea.
        expect(sql).toContain("CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) END");
    });
    test('la huella sobrevive a la tarea y nadie la altera desde la plataforma', () => {
        const tabla = sql.slice(sql.indexOf('CREATE TABLE IF NOT EXISTS public.seguimiento_auditoria'), sql.indexOf('COMMENT ON TABLE'));
        expect(tabla).not.toMatch(/REFERENCES/);
        expect(sql).toContain('FOR SELECT TO authenticated USING (public.seguimiento_es_admin())');
        expect(sql).toContain('REVOKE ALL ON public.seguimiento_auditoria FROM anon, authenticated;');
        expect(sql).toContain('GRANT SELECT ON public.seguimiento_auditoria TO authenticated;');
        expect(sql).not.toMatch(/POLICY[^;]*seguimiento_auditoria[^;]*FOR (INSERT|UPDATE|DELETE|ALL)/);
    });
});

function fakeSupabase(db, opciones) {
    const llamadas = [];
    return {
        llamadas,
        rpc: async () => ({ data: opciones.rol, error: null }),
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [], rango: null };
            const correr = () => {
                llamadas.push(q);
                if (tabla === 'seguimiento_auditoria' && db.sinAuditoria) return { data: null, error: { code: '42P01', message: 'relation "public.seguimiento_auditoria" does not exist' } };
                const filas = (db[tabla] || []).filter(r => q.filtros.every(([c, v]) => r[c] === v));
                const data = q.rango ? filas.slice(q.rango[0], q.rango[1] + 1) : filas;
                return { data: data.map(r => Object.assign({}, r)), error: null };
            };
            const api = {
                select() { return api; }, order() { return api; }, limit() { return api; },
                eq(c, v) { q.filtros.push([c, v]); return api; },
                range(a, b) { q.rango = [a, b]; return api; },
                single() { return api; }, maybeSingle() { return api; },
                then(ok, mal) { return Promise.resolve(correr()).then(ok, mal); },
            };
            return api;
        },
        channel() { const ch = { on() { return ch; }, subscribe() { return ch; } }; return ch; },
        removeChannel() {},
        auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: { user: { email: opciones.email, user_metadata: {} } } } }) },
        storage: { from() { return {}; } },
    };
}
const esperar = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 20)); };
const ahora = new Date();
const hace = min => new Date(ahora.getTime() - min * 60000).toISOString();

describe('Seguimiento → Historial', () => {
    let db;
    let sb;
    beforeAll(async () => {
        document.body.innerHTML = `
            <nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;">Seguimiento</a></nav>
            <main><div id="coord-auditoria-section" class="content-section"></div></main>`;
        db = {
            seguimiento_acceso: [{ email: 'isaac.lopez@aifa.operaciones', nombre: 'Isaac López', rol: 'admin' }],
            seguimiento_tareas: [
                { id: 't1', folio: 12, folio_area: 1, titulo: 'Inspección de pista', tipo: 'orden', subdireccion: 'SSO', estatus: 'en_proceso', prioridad: 'normal',
                  aviso_dias: 7, recurrencia: 'ninguna', checklist: [], evidencias: [], etiquetas: [], fecha_limite: '2026-12-20' },
            ],
            seguimiento_comentarios: [], seguimiento_actividad: [], agenda_2026: [],
            seguimiento_auditoria: [
                { id: 5, creado_en: hace(5), accion: 'eliminacion', tarea_id: 't9', folio: 9, folio_clave: 'SI-004', titulo: 'Licencia vieja', subdireccion: 'SI',
                  usuario_email: 'gonzalo@aifa.operaciones', usuario_nombre: 'Gonzalo Sandoval', cambios: {},
                  foto: { id: 't9', folio: 9, titulo: 'Licencia vieja', subdireccion: 'SI', estatus: 'pendiente', prioridad: 'alta', responsable: 'Ing. César',
                          fecha_limite: '2026-12-31', checklist: [{ id: 'a', texto: 'Pedir oficio', hecho: true }], evidencias: [{ nombre: 'oficio.pdf' }] } },
                { id: 4, creado_en: hace(10), accion: 'cambio', tarea_id: 't1', folio: 12, titulo: 'Inspección de pista', subdireccion: 'SSO',
                  usuario_email: 'luis.garcia@aifa.operaciones', usuario_nombre: 'Luis García',
                  cambios: {
                      estatus: { de: 'pendiente', a: 'en_proceso' },
                      checklist: { de: [{ id: 's1', texto: 'Levantamiento', hecho: false }], a: [{ id: 's1', texto: 'Levantamiento', hecho: true }, { id: 's2', texto: 'Informe', hecho: false }] },
                  } },
                { id: 3, creado_en: hace(20), accion: 'alta', tarea_id: 't1', folio: 12, titulo: 'Inspección de pista', subdireccion: 'SSO',
                  usuario_email: 'luis.garcia@aifa.operaciones', usuario_nombre: 'Luis García', cambios: {} },
            ],
        };
        sb = fakeSupabase(db, { rol: 'admin', email: 'isaac.lopez@aifa.operaciones' });
        window.supabaseClient = sb;
        sessionStorage.setItem('user_fullname', 'Isaac López');
        window.showSection = jest.fn();
        new Function(leer('js/seguimiento.js'))();
        await esperar();
        document.getElementById('seguimiento-section').classList.add('active');
        await esperar();
    });

    const lista = () => document.getElementById('seg-hist-lista');
    const abrir = async () => { document.getElementById('seg-btn-historial').click(); await esperar(); };

    test('el admin lo abre: quién, qué y cuándo, del más reciente al más antiguo', async () => {
        expect(document.getElementById('seg-btn-historial').hidden).toBe(false);
        await abrir();
        const items = [...lista().querySelectorAll('.seg-hist-item')];
        expect(items.map(i => i.className.replace('seg-hist-item is-', ''))).toEqual(['eliminacion', 'cambio', 'alta']);
        expect(items[0].textContent).toContain('Gonzalo Sandoval eliminó SI-004 · Licencia vieja');
        // El folio por subdirección: el que guardó la base o, si no, el de la tarea.
        expect(items[2].textContent).toContain('Luis García dio de alta SSO-001');
        // En la lista también se ve así.
        expect(document.querySelector('#seg-body .seg-row[data-id="t1"]').textContent).toContain('SSO-001');
        expect(lista().querySelector('.seg-hist-dia').textContent).toBe('Hoy');
    });

    test('en un cambio dice cada dato con su antes y después; en subtareas, qué se hizo', () => {
        const cambio = lista().querySelector('.seg-hist-item.is-cambio');
        const li = [...cambio.querySelectorAll('.seg-hist-cambios li')].map(x => x.textContent);
        expect(li[0]).toBe('EstatusPendienteEn proceso');
        expect(cambio.querySelector('.seg-hist-de').textContent).toBe('Pendiente');
        expect(li[1]).toContain('palomeó «Levantamiento»');
        expect(li[1]).toContain('agregó «Informe»');
    });

    test('lo eliminado conserva cómo estaba', async () => {
        const btn = lista().querySelector('[data-hist-ver]');
        expect(btn.textContent).toContain('Cómo estaba');
        btn.click();
        await esperar(2);
        const foto = lista().querySelector('.seg-hist-foto');
        expect(foto.textContent).toContain('Ing. César');
        expect(foto.textContent).toContain('Pedir oficio');
        expect(foto.textContent).toContain('oficio.pdf');
    });

    test('se filtra por tipo (en la base) y se busca por folio, tarea o persona', async () => {
        lista().closest('.seg-modal-box').querySelector('[data-hist-f="eliminacion"]').click();
        await esperar();
        expect(sb.llamadas.filter(q => q.tabla === 'seguimiento_auditoria').pop().filtros).toEqual([['accion', 'eliminacion']]);
        expect(lista().querySelectorAll('.seg-hist-item')).toHaveLength(1);
        document.querySelector('[data-hist-f="todo"]').click();
        await esperar();
        const q = document.getElementById('seg-hist-q');
        q.value = 'luis';
        q.dispatchEvent(new Event('input', { bubbles: true }));
        expect(lista().querySelectorAll('.seg-hist-item')).toHaveLength(2);
        q.value = 'SI-004';
        q.dispatchEvent(new Event('input', { bubbles: true }));
        expect(lista().querySelectorAll('.seg-hist-item')).toHaveLength(1);
        q.value = '';
        q.dispatchEvent(new Event('input', { bubbles: true }));
    });

    test('«Abrir» lleva a la tarea si todavía existe', async () => {
        const btn = lista().querySelector('.seg-hist-item.is-cambio [data-hist-abrir]');
        expect(btn.dataset.histAbrir).toBe('t1');
        btn.click();
        await esperar(3);
        expect(document.getElementById('seg-modal').hidden).toBe(true);
        expect(document.getElementById('seg-drawer').classList.contains('is-open')).toBe(true);
        document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
        await esperar();
    });

    test('sin la tabla, dice qué correr', async () => {
        db.sinAuditoria = true;
        await abrir();
        expect(lista().textContent).toContain('db/seguimiento_auditoria.sql');
        document.querySelector('[data-m="cerrar"]').click();
    });
});
