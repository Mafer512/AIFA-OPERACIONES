/**
 * @jest-environment jsdom
 *
 * «Descargar la app» en Android (js/app-descarga.js): a quién se le ofrece.
 */
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

function cargar() {
    delete window.AifaDescargaApp;
    Object.defineProperty(window.navigator, 'userAgent', { value: 'Mozilla/5.0 (Windows NT 10.0)', configurable: true });
    // eslint-disable-next-line no-new-func
    new Function(leer('js/app-descarga.js'))();
    return window.AifaDescargaApp;
}

const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const HUAWEI = 'Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-NX9) AppleWebKit/537.36 (KHTML, like Gecko) HuaweiBrowser/15.0 Mobile Safari/537.36';
const LA_APP = CHROME_ANDROID + ' AIFAOpsApp/1.3';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

describe('a quién se le ofrece la app', () => {
    const { decidir } = cargar();
    const ahora = Date.UTC(2026, 11, 18);
    const dia = 864e5;
    const base = { ua: CHROME_ANDROID, sesion: true, tiene: false, ahora };

    test('Android en el navegador o en acceso directo, sin la app: menú y aviso', () => {
        expect(decidir(base)).toEqual({ menu: true, aviso: true });
        expect(decidir({ ...base, ua: HUAWEI })).toEqual({ menu: true, aviso: true });
    });

    test('si la base no confirma que no la tiene (sin red, sin el script), no se ofrece', () => {
        expect(decidir({ ...base, tiene: null })).toEqual({ menu: false, aviso: false });
        expect(decidir({ ...base, tiene: undefined })).toEqual({ menu: false, aviso: false });
    });

    test('si su cuenta ya tiene la app, nada', () => {
        expect(decidir({ ...base, tiene: true })).toEqual({ menu: false, aviso: false });
    });

    test('dentro de la app, nada', () => {
        expect(decidir({ ...base, ua: LA_APP })).toEqual({ menu: false, aviso: false });
        expect(decidir({ ...base, app: {} })).toEqual({ menu: false, aviso: false });
    });

    test('iPhone y computadora, nada', () => {
        expect(decidir({ ...base, ua: IPHONE })).toEqual({ menu: false, aviso: false });
        expect(decidir({ ...base, ua: PC })).toEqual({ menu: false, aviso: false });
    });

    test('sin sesión, nada', () => {
        expect(decidir({ ...base, sesion: false })).toEqual({ menu: false, aviso: false });
    });

    test('«Ahora no» esconde el aviso 14 días; el menú se queda', () => {
        expect(decidir({ ...base, cerrado: ahora - 13 * dia })).toEqual({ menu: true, aviso: false });
        expect(decidir({ ...base, cerrado: ahora - 15 * dia })).toEqual({ menu: true, aviso: true });
    });

    test('ya la bajó: 3 días para instalarla sin repetirle el aviso', () => {
        expect(decidir({ ...base, bajado: ahora - 2 * dia })).toEqual({ menu: true, aviso: false });
        expect(decidir({ ...base, bajado: ahora - 4 * dia })).toEqual({ menu: true, aviso: true });
    });

    test('en la computadora no hace nada al cargar', () => {
        expect(document.getElementById('aifa-app-aviso')).toBeNull();
    });
});

describe('la página', () => {
    const html = leer('index.html');

    test('el menú trae «Descargar la app», escondido de entrada y apuntando al APK', () => {
        const m = html.match(/<a[^>]*id="menu-descargar-app"[^>]*>/);
        expect(m).not.toBeNull();
        expect(m[0]).toMatch(/class="si-link nav-hidden"/);
        expect(m[0]).toMatch(/href="descargas\/AIFA-Ops\.apk"/);
        expect(m[0]).toMatch(/download="AIFA-Ops\.apk"/);
    });

    test('carga el script', () => {
        expect(html).toMatch(/<script src="js\/app-descarga\.js\?v=[^"]+" defer><\/script>/);
    });

    test('el APK existe y el servidor lo deja bajar', () => {
        expect(fs.existsSync(path.join(raiz, 'descargas/AIFA-Ops.apk'))).toBe(true);
        expect(leer('lib/archivos-publicos.js')).toMatch(/descargas:\s*\[[^\]]*'apk'/);
    });

    test('el aviso no trae colores morados', () => {
        expect(leer('js/app-descarga.js')).not.toMatch(/#(7c3aed|8b5cf6|6d28d9|a855f7|9333ea|5b21b6)/i);
    });
});

describe('dentro de la app', () => {
    const sesion = { data: { session: { user: { id: 'u-1' } } } };
    function conCliente(rpc) {
        window.supabaseClient = { auth: { getSession: async () => sesion, onAuthStateChange() {} }, rpc };
        return cargar();
    }
    afterEach(() => { delete window.supabaseClient; });

    test('anota que la cuenta la abrió, con la versión de la app, una sola vez', async () => {
        const rpc = jest.fn(async () => ({ data: null, error: null }));
        const api = conCliente(rpc);
        Object.defineProperty(window.navigator, 'userAgent', { value: LA_APP, configurable: true });
        await api.anotarQueLaTiene();
        await api.anotarQueLaTiene();
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc).toHaveBeenCalledWith('app_me_vi', { p_version: '1.3' });
    });

    test('si falla, lo vuelve a intentar la próxima vez', async () => {
        const rpc = jest.fn(async () => ({ data: null, error: { message: 'sin red' } }));
        const api = conCliente(rpc);
        Object.defineProperty(window.navigator, 'userAgent', { value: LA_APP, configurable: true });
        await api.anotarQueLaTiene();
        await api.anotarQueLaTiene();
        expect(rpc).toHaveBeenCalledTimes(2);
    });

    test('nunca pinta el aviso ni el menú dentro de la app', async () => {
        const rpc = jest.fn(async () => ({ data: false, error: null }));
        const api = conCliente(rpc);
        Object.defineProperty(window.navigator, 'userAgent', { value: LA_APP, configurable: true });
        await api.revisar();
        expect(document.getElementById('aifa-app-aviso')).toBeNull();
        expect(rpc).not.toHaveBeenCalledWith('app_tengo_la_app');
    });
});

describe('la base', () => {
    const sql = leer('db/app_tengo_la_app.sql');

    test('sólo responde sí o no de la cuenta que pregunta, y sólo con sesión', () => {
        expect(sql).toMatch(/RETURNS boolean/);
        expect(sql).toMatch(/auth\.uid\(\)/);
        expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.app_tengo_la_app\(\) FROM public, anon/);
        expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.app_tengo_la_app\(\) TO authenticated/);
    });

    test('cuenta la app con avisos y también la que sólo se abrió', () => {
        const f = sql.slice(sql.indexOf('FUNCTION public.app_tengo_la_app()'));
        expect(f).toMatch(/public\.app_dispositivos/);
        expect(f).toMatch(/public\.app_instalada/);
    });

    test('app_me_vi sólo anota la cuenta que tiene la sesión', () => {
        expect(sql).toMatch(/SELECT auth\.uid\(\), left\(p_version, 20\) WHERE auth\.uid\(\) IS NOT NULL/);
        expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.app_me_vi\(text\) FROM public, anon/);
    });

    test('no abre las tablas: sin políticas ni permisos directos', () => {
        expect(sql).not.toMatch(/CREATE POLICY/i);
        expect(sql).not.toMatch(/GRANT [^;]*ON (TABLE )?public\.app_(dispositivos|instalada)/i);
        expect(sql).toMatch(/ALTER TABLE public\.app_instalada ENABLE ROW LEVEL SECURITY/);
        expect(sql).toMatch(/REVOKE ALL ON public\.app_instalada FROM anon, authenticated/);
    });
});
