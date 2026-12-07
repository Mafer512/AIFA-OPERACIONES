/**
 * @jest-environment jsdom
 *
 * Colaboradores pide la contraseña de la propia cuenta al entrar al módulo,
 * deja pasar a quien el administrador marcó como «sin confirmar», se vuelve
 * a cerrar tras 15 minutos sin uso y la base sólo deja leer a quien tiene el
 * módulo (db/colaboradores_seguridad.sql).
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');
const esperar = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 5)); };

let llamadas;
let resp;

function fakeSupabase() {
    return {
        rpc(nombre, args) {
            llamadas.push({ rpc: nombre, args });
            const r = resp[nombre];
            return Promise.resolve(typeof r === 'function' ? r(args) : (r || { data: null, error: null }));
        },
        auth: {
            getUser: async () => ({ data: { user: { id: 'u1', email: 'jose.perez@aifa.operaciones', user_metadata: { full_name: 'José Pérez' } } } }),
            signInWithPassword: async p => { llamadas.push({ signIn: p }); return { error: p.password === 'buena' ? null : { message: 'Invalid login' } }; },
        },
    };
}

const sec = () => document.getElementById('colaboradores-section');
const capa = () => sec().querySelector('.colab-candado');
const entrar = async () => { sec().classList.add('active'); await esperar(); };
const salir = async () => { sec().classList.remove('active'); await esperar(); };
const escribirClave = async (v) => {
    document.getElementById('colab-candado-pwd').value = v;
    await window.colabCandadoEntrar();
    await esperar();
};

beforeAll(() => {
    document.body.innerHTML = '<div id="colaboradores-section" class="content-section"><h2>Directorio</h2><table id="datos"></table></div>';
    llamadas = [];
    resp = {};
    window.supabaseClient = fakeSupabase();
    window.eval(leer('js/colab-candado.js'));
});

beforeEach(async () => {
    await salir();
    llamadas = [];
    resp = {
        colab_acceso_inicio: { data: { puede_ver: true, exento: false }, error: null },
        colab_verificar_contrasena: a => ({ data: a.p_password === 'buena' ? { ok: true } : { ok: false, motivo: 'contrasena', restantes: 3 }, error: null }),
    };
    sessionStorage.clear();
});

test('al entrar al módulo se cubre y pide la contraseña de la propia cuenta', async () => {
    await entrar();
    expect(sec().classList.contains('colab-bloqueado')).toBe(true);
    expect(capa().textContent).toContain('Confirma que eres tú');
    expect(capa().textContent).toContain('José Pérez');
    expect(capa().textContent).toContain('Entra como jose.perez');
    expect(document.getElementById('colab-candado-css').textContent).toContain('visibility:hidden');
    expect(llamadas[0].rpc).toBe('colab_acceso_inicio');
});

test('contraseña incorrecta avisa; la correcta abre el módulo', async () => {
    await entrar();
    await escribirClave('mala');
    expect(capa().textContent).toContain('Contraseña incorrecta');
    expect(sec().classList.contains('colab-bloqueado')).toBe(true);
    await escribirClave('buena');
    expect(capa()).toBeNull();
    expect(sec().classList.contains('colab-bloqueado')).toBe(false);
    expect(llamadas.filter(l => l.rpc === 'colab_verificar_contrasena').map(l => l.args.p_password)).toEqual(['mala', 'buena']);
    // No abre otra sesión: la base revisa la contraseña.
    expect(llamadas.some(l => l.signIn)).toBe(false);
});

test('ya confirmado, salir y volver antes de 15 minutos no la vuelve a pedir', async () => {
    await entrar();
    await escribirClave('buena');
    await salir();
    await entrar();
    expect(capa()).toBeNull();
});

test('tras 15 minutos sin uso se cierra, queda en el historial y avisa por qué', async () => {
    await entrar();
    await escribirClave('buena');
    const k = JSON.parse(sessionStorage.getItem('colab_candado'));
    sessionStorage.setItem('colab_candado', JSON.stringify({ ...k, hasta: Date.now() - 1000 }));
    await window.ColabCandado.vigilar();
    await esperar();
    expect(sec().classList.contains('colab-bloqueado')).toBe(true);
    expect(capa().textContent).toContain('Se cerró tras 15 minutos sin uso');
    expect(llamadas.some(l => l.rpc === 'colab_registrar_inactividad')).toBe(true);
});

test('quien el administrador marcó «sin confirmar» entra directo', async () => {
    resp.colab_acceso_inicio = { data: { puede_ver: true, exento: true }, error: null };
    await entrar();
    expect(capa()).toBeNull();
    expect(sec().classList.contains('colab-bloqueado')).toBe(false);
});

test('sin el SQL todavía, revisa la contraseña iniciando sesión con la misma cuenta', async () => {
    const falta = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
    resp.colab_acceso_inicio = falta;
    resp.colab_verificar_contrasena = falta;
    await entrar();
    expect(capa().textContent).toContain('Confirma que eres tú');
    await escribirClave('buena');
    expect(llamadas.find(l => l.signIn).signIn).toEqual({ email: 'jose.perez@aifa.operaciones', password: 'buena' });
    expect(capa()).toBeNull();
});

// Al final: la espera de 10 minutos se queda en memoria.
test('demasiados intentos: espera de 10 minutos', async () => {
    resp.colab_verificar_contrasena = { data: { ok: false, motivo: 'bloqueado', minutos: 10 }, error: null };
    await entrar();
    await escribirClave('mala');
    expect(capa().textContent).toContain('Demasiados intentos');
    expect(document.getElementById('colab-candado-pwd').disabled).toBe(true);
});

describe('la base sólo deja leer a quien tiene Colaboradores', () => {
    const sql = leer('db/colaboradores_seguridad.sql');

    test('agenda_2026: se quitan todas las lecturas y queda una con colab_puede_ver', () => {
        expect(sql).toMatch(/tablename = 'agenda_2026' AND cmd = 'SELECT'/);
        expect(sql).toContain('FOR SELECT TO authenticated USING (public.colab_puede_ver())');
    });

    test('la regla es la del menú: admin, módulo en la lista, o rol de Colaboradores sin lista; nunca dados de baja', () => {
        const f = sql.slice(sql.indexOf('FUNCTION public.colab_puede_ver()'), sql.indexOf('-- ── 1. Lectura cerrada'));
        expect(f).toContain("v_perm ->> 'estado' = 'INACTIVO'");
        expect(f).toContain("RETURN v_secs ? 'colaboradores'");
        expect(f).toContain("RETURN v_rol IN ('colabviewer', 'colabeditor')");
        // Primero OPERACIONES, como el inicio de sesión.
        expect(f.indexOf('usuarios_aplicaciones')).toBeLessThan(f.indexOf('FROM public.user_roles'));
    });

    test('expediente, cursos, documentos y la vista de plaza también se cierran', () => {
        expect(sql).toContain('USING (public.colab_puede_ver() AND (tipo <> \'\'incapacidad\'\' OR public.is_colab_editor()))');
        expect(sql).toMatch(/colab_cursos_select" ON public\.colab_cursos\s+FOR SELECT TO authenticated USING \(public\.colab_puede_ver\(\)\)/);
        expect(sql).toMatch(/bucket_id = 'colab-expediente-docs'\s+AND public\.colab_puede_ver\(\)/);
        expect(sql).toContain('SET (security_invoker = true)');
    });

    test('la contraseña se compara en la base, con límite de intentos, y nadie escribe el historial a mano', () => {
        const f = sql.slice(sql.indexOf('FUNCTION public.colab_verificar_contrasena'), sql.indexOf('FUNCTION public.colab_registrar_inactividad'));
        expect(f).toContain('crypt(coalesce(p_password');
        expect(f).toContain("interval '10 minutes'");
        expect(f).toContain('v_fallos >= 5');
        expect(f).not.toMatch(/RETURN jsonb_build_object\([^;]*v_hash/);
        expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE ON public.colab_accesos FROM authenticated, anon;');
        expect(sql).toContain("IF NOT public.colab_es_admin() THEN\n    RAISE EXCEPTION 'Sólo un administrador");
    });
});
