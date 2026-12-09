/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://aifa.test/app/"}
 *
 * Avisos al teléfono que no se pierden (js/notifications.js, AifaPush.sincronizar):
 * al abrir la app, la suscripción de este teléfono se vuelve a registrar; si
 * el navegador la perdió pero se habían activado, se rehace sola.
 */
const fs = require('fs');
const path = require('path');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function preparar({ sub, permiso = 'granted', clave = 'BAAA' } = {}) {
    const rpcs = [];
    const suscritos = [];
    let actual = sub || null;
    const pushManager = {
        getSubscription: async () => actual,
        subscribe: async (o) => { suscritos.push(o); actual = { endpoint: 'https://push.example/nuevo', options: o, toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => true }; return actual; },
    };
    Object.defineProperty(window.navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => ({ active: {}, pushManager }), register: async () => ({ active: {}, pushManager }), ready: Promise.resolve({ pushManager }) } });
    window.PushManager = function () {};
    window.Notification = { permission: permiso, requestPermission: async () => permiso };
    window.supabaseClient = {
        rpc: async (n, a) => { rpcs.push([n, a]); return { data: { ok: true }, error: null }; },
        functions: { invoke: async () => ({ data: { clave }, error: null }) },
        auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
    };
    sessionStorage.clear();
    new Function(leer('js/notifications.js'))();
    return { rpcs, suscritos };
}

describe('AifaPush.sincronizar', () => {
    beforeEach(() => { localStorage.clear(); });

    test('con permiso y suscripción, la vuelve a registrar con la cuenta actual', async () => {
        const sub = { endpoint: 'https://push.example/abc', options: {}, toJSON: () => ({ keys: { p256dh: 'x', auth: 'y' } }) };
        const { rpcs } = preparar({ sub });
        const r = await window.AifaPush.sincronizar(true);
        expect(r.ok).toBe(true);
        expect(rpcs).toEqual([['push_registrar', expect.objectContaining({ p_endpoint: 'https://push.example/abc', p_p256dh: 'x', p_auth: 'y' })]]);
        expect(localStorage.getItem('aifa.push.activo')).toBe('1');
    });

    test('si el navegador la perdió pero se habían activado, se rehace sin preguntar', async () => {
        localStorage.setItem('aifa.push.activo', '1');
        const { rpcs, suscritos } = preparar({ sub: null });
        const r = await window.AifaPush.sincronizar(true);
        expect(r.ok).toBe(true);
        expect(suscritos).toHaveLength(1);
        expect(rpcs[0][1].p_endpoint).toBe('https://push.example/nuevo');
    });

    test('si se desactivaron (o nunca se activaron), no hace nada', async () => {
        const { rpcs, suscritos } = preparar({ sub: null });
        const r = await window.AifaPush.sincronizar(true);
        expect(r.ok).toBe(false);
        expect(suscritos).toHaveLength(0);
        expect(rpcs).toHaveLength(0);
    });

    test('sin permiso, no hace nada', async () => {
        const { rpcs } = preparar({ permiso: 'default', sub: { endpoint: 'https://push.example/abc', options: {}, toJSON: () => ({ keys: {} }) } });
        expect((await window.AifaPush.sincronizar(true)).ok).toBe(false);
        expect(rpcs).toHaveLength(0);
    });
});

describe('el servicio que manda (supabase/functions/agenda-alertas)', () => {
    const ts = leer('supabase/functions/agenda-alertas/index.ts');
    test('una falla pasajera vuelve a la fila (hasta 5 intentos) en vez de perderse', () => {
        expect(ts).toContain("else if (!code || code === 429 || code >= 500) pasajeros++;");
        expect(ts).toContain('if (!ok && pasajeros && intentos < 5) {');
        expect(ts).toContain("estado: 'pendiente', ...('intentos' in f ? { intentos: intentos + 1 } : {})");
    });
    test('el reloj de cada minuto sólo llama si hay pendientes', () => {
        const sql = leer('db/avisos_reintentos.sql');
        expect(sql).toContain("'avisos-pendientes-cada-minuto',\n  '* * * * *'");
        expect(sql).toMatch(/timeout_milliseconds := 30000\)\s+WHERE public\.avisos_hay_pendientes\(\);/);
        // Lo que pregunta el reloj es lo mismo que toma la función (con su tope de intentos).
        const f = sql.slice(sql.indexOf('FUNCTION public.avisos_hay_pendientes'));
        expect(f.slice(0, f.indexOf('$$;'))).toContain('AND e.intentos < 6');
    });
    test('sin ciclos ni avalanchas: tope de intentos, una llamada por operación y nada desde el SQL Editor', () => {
        const sql = leer('db/avisos_reintentos.sql');
        expect(sql).toContain("intentos = e.intentos + CASE WHEN e.estado = 'enviando' THEN 1 ELSE 0 END");
        expect(sql).toContain("IF current_setting('aifa.despacho_pedido', true) = '1' THEN RETURN; END IF;");
        expect((sql.match(/WHEN \(nullif\(current_setting\('request\.jwt\.claims', true\), ''\) IS NOT NULL\)/g) || [])).toHaveLength(2);
        expect(sql).toContain("DELETE FROM public.seguimiento_notificaciones WHERE creado_en < now() - interval '120 days';");
        // Ningún disparador de seguimiento_tareas escribe en seguimiento_tareas.
        for (const f of ['db/avisos_reintentos.sql', 'db/seguimiento_notificaciones.sql', 'db/seguimiento_entregas_push.sql', 'db/seguimiento_auditoria.sql']) {
            expect(leer(f)).not.toMatch(/(UPDATE|INSERT INTO|DELETE FROM)\s+public\.seguimiento_tareas/);
        }
    });
    test('el teléfono nunca se queda sin mostrarlo, aunque falle el dibujo', () => {
        const sw = leer('sw.js');
        expect(sw).toContain('setTimeout(() => r(null), 3000)');
        expect(sw).toContain('try { opciones = await opcionesAgenda(data); } catch (_) { opciones = null; }');
    });
});

describe('los avisos de Seguimiento sólo van a la app instalada', () => {
    test('se registra si el teléfono está usando la app instalada; sin el SQL, se registra como antes', async () => {
        localStorage.clear();
        const sub = { endpoint: 'https://push.example/abc', options: {}, toJSON: () => ({ keys: { p256dh: 'x', auth: 'y' } }) };
        const { rpcs } = preparar({ sub });
        window.matchMedia = () => ({ matches: true });   // abierta como app
        await window.AifaPush.sincronizar(true);
        expect(rpcs[0][1].p_en_app).toBe(true);
        // Base sin la columna nueva: vuelve a intentar sin el parámetro.
        let llamadas = 0;
        window.supabaseClient.rpc = async (n, a) => {
            llamadas++;
            rpcs.push([n, a]);
            return 'p_en_app' in a ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.push_registrar(p_en_app, …)' } } : { data: {}, error: null };
        };
        const r = await window.AifaPush.sincronizar(true);
        expect(r.ok).toBe(true);
        expect(llamadas).toBe(2);
        expect('p_en_app' in rpcs[rpcs.length - 1][1]).toBe(false);
    });
    test('la función sólo los manda a teléfonos con la app; la base no lo baja a «no» si luego se abre en el navegador', () => {
        const ts = leer('supabase/functions/agenda-alertas/index.ts');
        expect(ts).toContain("&& (!f.tipo.startsWith('seg_') || !('en_app' in s) || s.en_app === true));");
        const sql = leer('db/avisos_solo_app.sql');
        expect(sql).toContain('en_app = public.push_subscriptions.en_app OR excluded.en_app;');
        expect(sql).toContain('DROP FUNCTION IF EXISTS public.push_registrar(text, text, text, text);');
    });
});
