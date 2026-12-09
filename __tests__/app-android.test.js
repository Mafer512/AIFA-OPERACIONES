/**
 * @jest-environment jsdom
 *
 * La app de Android (APK): avisos propios, sin servicios de Google.
 */
const fs = require('fs');
const path = require('path');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const LLAVE = 'ab'.repeat(32);

describe('la base (db/app_android.sql)', () => {
    const sql = leer('db/app_android.sql');
    test('guarda la huella, no la llave; y la tabla no se puede leer directo', () => {
        expect(sql).toContain("sha256(convert_to(v_llave, 'UTF8'))");
        expect(sql).toContain('REVOKE ALL ON public.app_dispositivos FROM anon, authenticated;');
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    });
    test('sin sesión sólo se pueden pedir avisos, y con llave válida', () => {
        const anon = [...sql.matchAll(/GRANT EXECUTE ON FUNCTION public\.(\w+)\([^)]*\) TO ([^;]+);/g)].filter(m => /anon/.test(m[2])).map(m => m[1]);
        expect(anon).toEqual(['app_avisos']);
        expect(sql).toMatch(/p_llave, ''\) !~ '\^\[0-9a-f\]\{64\}\$' THEN RETURN jsonb_build_object\('ok', false\)/);
    });
});

describe('la plataforma dentro de la app', () => {
    let guardado, rpc;
    beforeEach(() => {
        sessionStorage.clear(); localStorage.clear();
        guardado = { version: '1.0', activo: false, permiso: false, llave: '', telefono: 'HUAWEI ELE-L29' };
        window.AifaApp = {
            estado: () => ({ ...guardado }),
            pedirPermiso: jest.fn(() => { guardado.permiso = true; window.dispatchEvent(new Event('aifa:app-permiso')); }),
            activar: jest.fn(l => { guardado.llave = l; guardado.activo = true; return true; }),
            quitar: jest.fn(() => { guardado.activo = false; guardado.llave = ''; }),
            probar: jest.fn(), ajustes: jest.fn(),
        };
        rpc = jest.fn(async n => ({ data: n === 'app_registrar' ? { ok: true, llave: LLAVE } : true, error: null }));
        window.SUPABASE_URL = 'https://x.supabase.co'; window.SUPABASE_ANON_KEY = 'anon';
        window.supabaseClient = { rpc, auth: { getSession: async () => ({ data: { session: { user: { id: 'u' } } } }) } };
        window.matchMedia = () => ({ matches: false });
        new Function(leer('js/notifications.js'))();
    });
    afterEach(() => { delete window.AifaApp; });

    test('activa sin pasar por el push del navegador (que en un Huawei no existe)', async () => {
        expect(window.PushManager).toBeUndefined();
        expect(window.AifaPush.soporte()).toEqual({ ok: true, motivo: null });
        expect(window.AifaPush.instalada()).toBe(true);
        expect(await window.AifaPush.estado()).toBe('inactivo');
        expect(await window.AifaPush.activar()).toEqual({ ok: true });
        expect(rpc).toHaveBeenCalledWith('app_registrar', { p_llave: null, p_nombre: 'HUAWEI ELE-L29', p_version: '1.0' });
        expect(window.AifaApp.activar).toHaveBeenCalledWith(LLAVE, 'https://x.supabase.co', 'anon');
        expect(await window.AifaPush.estado()).toBe('activo');
        await window.AifaPush.probar();
        expect(window.AifaApp.probar).toHaveBeenCalled();
    });
    test('si entra otra persona, el teléfono pasa a su cuenta; y al desactivar se borra la llave', async () => {
        await window.AifaPush.activar();
        rpc.mockClear();
        await window.AifaPush.sincronizar();
        expect(rpc).toHaveBeenCalledWith('app_registrar', expect.objectContaining({ p_llave: LLAVE }));
        await window.AifaPush.sincronizar();
        expect(rpc).toHaveBeenCalledTimes(1);   // una vez por sesión
        await window.AifaPush.desactivar();
        expect(rpc).toHaveBeenCalledWith('app_quitar', { p_llave: LLAVE });
        expect(guardado.activo).toBe(false);
    });
    test('si falta el SQL, lo dice', async () => {
        guardado.permiso = true;
        rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
        expect((await window.AifaPush.activar()).error).toContain('db/app_android.sql');
    });
});
