/**
 * @jest-environment jsdom
 *
 * Seguimiento en tiempo real y la campanita de avisos
 * (db/seguimiento_notificaciones.sql): lo que cambian los demás se ve sin
 * recargar, y a cada quien le llegan sus avisos.
 */
const fs = require('fs');
const path = require('path');
require('../js/seguimiento-core');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

describe('la base (db/seguimiento_notificaciones.sql)', () => {
    const sql = leer('db/seguimiento_notificaciones.sql');
    test('cada quien sólo ve sus avisos y sólo los marca como leídos', () => {
        expect(sql).toContain('FOR SELECT TO authenticated USING (user_id = auth.uid())');
        expect(sql).toContain('REVOKE ALL ON public.seguimiento_notificaciones FROM anon, authenticated;');
        expect(sql).toContain('WHERE user_id = auth.uid() AND leida_en IS NULL');
    });
    test('avisa al asignar, al entregar, al validar y al regresar; nunca a quien hizo el cambio', () => {
        expect(sql).toContain("CHECK (tipo IN ('asignada', 'entrega', 'validada', 'regresada'))");
        expect(sql).toContain('AFTER INSERT OR UPDATE ON public.seguimiento_tareas');
        expect((sql.match(/<> v_quien/g) || []).length).toBeGreaterThanOrEqual(3);
        // Las Diarias y la siguiente de una que se repite no avisan «tarea nueva».
        expect(sql).toContain("NOT (TG_OP = 'INSERT' AND NEW.tarea_origen IS NOT NULL)");
        // Retirar la entrega no le avisa a nadie.
        expect(sql).toContain('IF v_entrego IS NULL OR v_entrego <> v_quien THEN');
    });
    test('las tablas entran a Realtime', () => {
        expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.seguimiento_tareas;');
        expect(sql).toContain('ALTER PUBLICATION supabase_realtime ADD TABLE public.seguimiento_notificaciones;');
    });
    test('el nombre se compara sin acentos ni mayúsculas, y sólo con cuentas activas de Seguimiento', () => {
        expect(sql).toContain("translate(lower(btrim(coalesce(p, ''))), 'áéíóúüñàèìòù', 'aeiouunaeiou')");
        const f = sql.slice(sql.indexOf('FUNCTION public.seguimiento_cuentas_por_nombre'));
        expect(f.slice(0, f.indexOf('$$;'))).toContain("public.seguimiento_estado_cuenta(a.email) <> 'baja'");
    });
});

function fakeSupabase(db) {
    const canales = [];
    const rpcs = [];
    const cliente = {
        canales, rpcs,
        rpc: async (nombre, args) => { rpcs.push([nombre, args]); return nombre === 'seguimiento_mi_rol' ? { data: 'admin', error: null } : { data: 1, error: null }; },
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [] };
            const correr = () => {
                const filas = (db[tabla] || []).filter(r => q.filtros.every(([c, v]) => r[c] === v));
                if (q.op === 'update') { filas.forEach(r => Object.assign(r, q.datos)); return { data: q.uno ? Object.assign({}, filas[0]) : filas, error: null }; }
                return { data: q.uno ? Object.assign({}, filas[0] || null) : filas.map(r => Object.assign({}, r)), error: null };
            };
            const api = {
                select() { return api; }, order() { return api; }, limit() { return api; }, range() { return api; },
                eq(c, v) { q.filtros.push([c, v]); return api; },
                update(d) { q.op = 'update'; q.datos = d; return api; },
                single() { q.uno = true; return api; }, maybeSingle() { q.uno = true; return api; },
                then(ok, mal) { return Promise.resolve(correr()).then(ok, mal); },
            };
            return api;
        },
        channel(nombre) {
            const ch = { nombre, oyentes: [], on(tipo, cfg, fn) { ch.oyentes.push({ cfg, fn }); return ch; }, subscribe() { ch.suscrito = true; return ch; } };
            canales.push(ch);
            return ch;
        },
        removeChannel() {},
        auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: { user: { id: 'u-isaac', email: 'isaac.lopez@aifa.operaciones', user_metadata: {} } } } }) },
        storage: { from() { return {}; } },
    };
    // Manda un cambio como lo haría Realtime.
    cliente.emitir = (tabla, payload) => canales.forEach(ch => ch.oyentes.filter(o => o.cfg.table === tabla).forEach(o => o.fn(payload)));
    return cliente;
}
const esperar = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 20)); };
const tarea = o => Object.assign({ tipo: 'orden', estatus: 'pendiente', prioridad: 'normal', aviso_dias: 7, recurrencia: 'ninguna',
    checklist: [], evidencias: [], etiquetas: [], subdireccion: 'SSO', fecha_limite: '2026-12-30', actualizado_en: '2026-12-09T10:00:00Z' }, o);

describe('en la página', () => {
    let db;
    let sb;
    beforeAll(async () => {
        document.body.innerHTML = `
            <header><div class="header-title-row"><div class="hdr-user" id="hdr-user"><button id="hdr-user-btn">Isaac</button></div></div></header>
            <nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;">Seguimiento</a></nav>
            <main><div id="coord-auditoria-section" class="content-section"></div></main>`;
        db = {
            seguimiento_acceso: [{ email: 'isaac.lopez@aifa.operaciones', nombre: 'Isaac López', rol: 'admin' }],
            seguimiento_tareas: [
                tarea({ id: 't1', folio: 1, folio_area: 1, titulo: 'Inspección de pista' }),
                tarea({ id: 't2', folio: 2, folio_area: 2, titulo: 'Bacheo de rodaje' }),
            ],
            seguimiento_comentarios: [], seguimiento_actividad: [], agenda_2026: [],
            seguimiento_notificaciones: [
                { id: 1, user_id: 'u-isaac', tipo: 'asignada', tarea_id: 't1', folio: 'SSO-001', titulo: '🗂️ SSO-001 · tienes una tarea nueva', cuerpo: 'Gonzalo te asignó «Inspección de pista».', creado_en: new Date().toISOString(), leida_en: null },
                { id: 2, user_id: 'u-isaac', tipo: 'validada', tarea_id: 't2', folio: 'SSO-002', titulo: '✅ SSO-002 · validada', cuerpo: 'Gonzalo validó «Bacheo de rodaje».', creado_en: new Date(Date.now() - 3600e3).toISOString(), leida_en: '2026-12-09T09:00:00Z' },
            ],
        };
        sb = fakeSupabase(db);
        window.supabaseClient = sb;
        sessionStorage.setItem('user_fullname', 'Isaac López');
        window.showSection = jest.fn(k => { document.getElementById('seguimiento-section')?.classList.toggle('active', k === 'seguimiento'); });
        new Function(leer('js/seguimiento.js'))();
        await esperar();
        document.getElementById('seguimiento-section').classList.add('active');
        await esperar();
    });
    const fila = id => document.querySelector('#seg-body .seg-row[data-id="' + id + '"]');

    test('se suscribe a los cambios de las tareas y a sus propios avisos', () => {
        const ch = sb.canales[0];
        expect(ch.suscrito).toBe(true);
        expect(ch.oyentes.map(o => o.cfg.table)).toEqual(['seguimiento_tareas', 'seguimiento_notificaciones']);
        expect(ch.oyentes[1].cfg.filter).toBe('user_id=eq.u-isaac');
    });

    test('lo que cambia otra persona se ve al momento, sin recargar', async () => {
        expect(fila('t1').classList.contains('is-por_validar')).toBe(false);
        sb.emitir('seguimiento_tareas', { eventType: 'UPDATE', new: tarea({ id: 't1', folio: 1, folio_area: 1, titulo: 'Inspección de pista', estatus: 'por_validar', entregada_por: 'Luis García', entregada_en: new Date().toISOString(), actualizado_en: '2026-12-09T11:00:00Z' }) });
        await esperar(4);
        expect(fila('t1').classList.contains('is-por_validar')).toBe(true);
        // El aviso de «esperan tu validación» también se actualiza.
        expect(document.getElementById('seg-validar').textContent).toContain('espera tu validación');
        // Un eco atrasado no lo regresa.
        sb.emitir('seguimiento_tareas', { eventType: 'UPDATE', new: tarea({ id: 't1', folio: 1, titulo: 'Inspección de pista', estatus: 'pendiente', actualizado_en: '2026-12-09T10:30:00Z' }) });
        await esperar(4);
        expect(fila('t1').classList.contains('is-por_validar')).toBe(true);
    });

    test('una tarea nueva aparece y una eliminada desaparece', async () => {
        sb.emitir('seguimiento_tareas', { eventType: 'INSERT', new: tarea({ id: 't3', folio: 3, folio_area: 3, titulo: 'Simulacro de emergencia' }) });
        await esperar(4);
        expect(fila('t3')).not.toBeNull();
        sb.emitir('seguimiento_tareas', { eventType: 'DELETE', old: { id: 't3' } });
        await esperar(4);
        expect(fila('t3')).toBeNull();
    });

    test('la campanita está arriba, junto al usuario, con cuántos avisos faltan por leer', () => {
        const b = document.getElementById('seg-campana');
        expect(b.hidden).toBe(false);
        expect(b.nextElementSibling.id).toBe('hdr-user');
        expect(b.querySelector('.seg-campana-n').textContent).toBe('1');
        b.click();
        const panel = document.getElementById('seg-campana-panel');
        expect(panel.hidden).toBe(false);
        const items = [...panel.querySelectorAll('.seg-cp-item')];
        expect(items).toHaveLength(2);
        expect(items[0].classList.contains('is-nueva')).toBe(true);
        expect(items[0].textContent).toContain('tienes una tarea nueva');
        b.click();
    });

    test('un aviso nuevo suena la campanita y sale una tarjeta; «Revisar» abre la tarea', async () => {
        sb.emitir('seguimiento_notificaciones', { eventType: 'INSERT', new: { id: 3, user_id: 'u-isaac', tipo: 'entrega', tarea_id: 't1', folio: 'SSO-001', titulo: '📦 SSO-001 · lista para validar', cuerpo: 'De acuerdo con la tarea «Inspección de pista», Luis García informa que ya se le dio cumplimiento.', creado_en: new Date().toISOString(), leida_en: null } });
        await esperar(2);
        const b = document.getElementById('seg-campana');
        expect(b.querySelector('.seg-campana-n').textContent).toBe('2');
        expect(b.classList.contains('is-timbre')).toBe(true);
        const tarjeta = document.querySelector('#seg-avisos-vivos .seg-aviso-vivo');
        expect(tarjeta.textContent).toContain('lista para validar');
        tarjeta.querySelector('.seg-aviso-vivo-ver').click();
        await esperar(4);
        expect(document.getElementById('seg-drawer').classList.contains('is-open')).toBe(true);
        expect(sb.rpcs.some(([n, a]) => n === 'seguimiento_notif_leer' && a.p_ids && a.p_ids[0] === 3)).toBe(true);
        expect(b.querySelector('.seg-campana-n').textContent).toBe('1');
        document.querySelector('#seg-drawer [data-dr="cerrar"]').click();
        await esperar();
    });

    test('«Marcar todas como leídas»', async () => {
        const b = document.getElementById('seg-campana');
        b.click();
        document.querySelector('#seg-campana-panel [data-cp="leer-todas"]').click();
        await esperar(2);
        expect(b.querySelector('.seg-campana-n').hidden).toBe(true);
        expect(sb.rpcs.some(([n, a]) => n === 'seguimiento_notif_leer' && a.p_ids === null)).toBe(true);
    });
});
