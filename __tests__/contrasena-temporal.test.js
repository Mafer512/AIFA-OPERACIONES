/**
 * @jest-environment jsdom
 *
 * Contraseña temporal (olvidó su contraseña): lo que se guarda es exactamente
 * lo que se copia y se comparte, la temporal es fácil de teclear, el pase se
 * abre para enviarla y el cambio obligatorio no vuelve a pedirse en falso.
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');
const script = leer('script.js');
const $ = id => document.getElementById(id);
const esperar = async (ms = 0) => { await new Promise(r => setTimeout(r, ms)); for (let i = 0; i < 4; i++) await Promise.resolve(); };

function moduloContrasenas() {
    const i = script.indexOf('(function _pwPasswordModule() {');
    const j = script.indexOf('\n})();', i);
    if (i < 0 || j < 0) throw new Error('No se encontró el módulo de contraseñas');
    return script.slice(i, j + 6);
}

let rpc, respuesta, updateUser, copiado, abrirPase;

beforeAll(() => {
    window.bootstrap = { Modal: class {
        constructor(el) { this.el = el; }
        show() { this.el.classList.add('show'); }
        hide() { this.el.classList.remove('show'); }
        static getOrCreateInstance(el) { return new this(el); }
    } };
    window.eval(moduloContrasenas());
});

beforeEach(() => {
    respuesta = { data: { ok: true, version: 2, verificada: true, acceso_operaciones: true, bloqueada: false, correo_confirmado: false }, error: null };
    rpc = jest.fn(async () => respuesta);
    updateUser = jest.fn(async () => ({ error: null }));
    window.supabaseClient = { rpc, auth: { updateUser, refreshSession: jest.fn(async () => ({})) } };
    copiado = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { copiado.push(t); } } });
    abrirPase = jest.fn();
    window.TarjetaAcceso = { abrir: abrirPase };
    sessionStorage.clear();
});

describe('la temporal que se genera', () => {
    test('es fácil de teclear: sin letras ni números que se confundan, en grupos de 4', () => {
        for (let i = 0; i < 200; i++) {
            const p = window.aifaClaveTemporal();
            expect(p).toMatch(/^Aifa-[ACDEFHJKMNPQRTUVWXY34679]{4}-[ACDEFHJKMNPQRTUVWXY34679]{4}$/);
        }
        expect(window.aifaClaveTemporal(3)).toMatch(/^Aifa-(\w{4}-){2}\w{4}$/);
    });

    test('el alta de usuarios usa el mismo generador', () => {
        const i = script.indexOf('window.auGenPassword = function');
        expect(script.slice(i, i + 600)).toContain('window.aifaClaveTemporal(3)');
    });
});

describe('restablecer contraseña', () => {
    const abrir = () => window.auResetPassword('u-1', 'jose.perez@aifa.operaciones', 'José Pérez');

    test('guarda lo que está en el campo y después ya no se puede cambiar sin querer', async () => {
        abrir();
        const temp = $('pw-reset-temp').value;
        expect(temp).toMatch(/^Aifa-/);
        $('pw-reset-save').click();
        await esperar();
        expect(rpc).toHaveBeenCalledWith('admin_reset_user_password', { p_user_id: 'u-1', p_new_password: temp });
        // El dado ya no cambia el texto: antes se entregaba una distinta a la guardada.
        $('pw-reset-gen').click();
        expect($('pw-reset-temp').value).toBe(temp);
        expect($('pw-reset-temp').readOnly).toBe(true);
        expect($('pw-reset-gen').disabled).toBe(true);
        expect($('pw-reset-save').hidden).toBe(true);
        $('pw-reset-copy').click();
        await esperar();
        expect(copiado).toEqual([temp]);
        // Copiar no borra el resultado ni los avisos.
        expect($('pw-reset-msg').textContent).toMatch(/Comprobada en el servidor/);
        expect($('pw-reset-copy').innerHTML).toContain('fa-check');
    });

    test('quita espacios de sobra y no acepta espacios en medio', async () => {
        abrir();
        $('pw-reset-temp').value = '  Aifa-K7MX-RT4P  ';
        $('pw-reset-save').click();
        await esperar();
        expect(rpc.mock.calls[0][1].p_new_password).toBe('Aifa-K7MX-RT4P');

        abrir();
        rpc.mockClear();
        $('pw-reset-temp').value = 'Aifa K7MX RT4P';
        $('pw-reset-save').click();
        await esperar();
        expect(rpc).not.toHaveBeenCalled();
        expect($('pw-reset-msg').textContent).toMatch(/Sin espacios/);
    });

    test('pide al menos 8 caracteres', async () => {
        abrir();
        $('pw-reset-temp').value = 'abc123';
        $('pw-reset-save').click();
        await esperar();
        expect(rpc).not.toHaveBeenCalled();
        expect($('pw-reset-msg').textContent).toMatch(/Mínimo 8/);
    });

    test('al guardar abre su pase con la contraseña guardada para enviarlo', async () => {
        abrir();
        const temp = $('pw-reset-temp').value;
        $('pw-reset-save').click();
        await esperar(800);
        expect(abrirPase).toHaveBeenCalledTimes(1);
        expect(abrirPase.mock.calls[0][0]).toMatchObject({ nombre: 'José Pérez', usuario: 'jose.perez', password: temp, motivo: 'restablecida', forzarCambio: true });
        expect($('pw-reset-pase').hidden).toBe(false);
        $('pw-reset-pase').click();
        expect(abrirPase).toHaveBeenCalledTimes(2);
    });

    test('si la cuenta no podrá entrar lo avisa y no abre el pase solo', async () => {
        respuesta = { data: { ok: true, verificada: true, acceso_operaciones: false, bloqueada: false }, error: null };
        abrir();
        $('pw-reset-save').click();
        await esperar(800);
        expect($('pw-reset-msg').textContent).toMatch(/no tiene acceso activo a AIFA Operaciones/);
        expect(abrirPase).not.toHaveBeenCalled();
        expect($('pw-reset-pase').hidden).toBe(false);
    });

    test('si falla, dice que no se cambió y deja corregir', async () => {
        respuesta = { data: null, error: { message: 'Acceso denegado' } };
        abrir();
        $('pw-reset-save').click();
        await esperar();
        expect($('pw-reset-msg').textContent).toMatch(/No se cambió la contraseña/);
        expect($('pw-reset-temp').readOnly).toBe(false);
        expect($('pw-reset-gen').disabled).toBe(false);
        expect($('pw-reset-save').hidden).toBe(false);
    });

    test('con la función anterior del servidor (sin comprobación) también funciona', async () => {
        respuesta = { data: { ok: true }, error: null };
        abrir();
        $('pw-reset-save').click();
        await esperar(800);
        expect($('pw-reset-msg').textContent).toMatch(/Contraseña temporal fijada/);
        expect($('pw-reset-msg').textContent).not.toMatch(/Comprobada/);
        expect(abrirPase).toHaveBeenCalledTimes(1);
    });

    test('al volver a abrir empieza de nuevo, con otra temporal y editable', async () => {
        abrir();
        $('pw-reset-save').click();
        await esperar();
        const antes = $('pw-reset-temp').value;
        abrir();
        expect($('pw-reset-temp').readOnly).toBe(false);
        expect($('pw-reset-save').hidden).toBe(false);
        expect($('pw-reset-pase').hidden).toBe(true);
        expect($('pw-reset-msg').textContent).toBe('');
        expect($('pw-reset-temp').value).not.toBe(antes);
    });
});

describe('cambio obligatorio al entrar con la temporal', () => {
    const guardar = async (nueva) => {
        window.pwOpenForcedChange();
        $('pwf-new').value = nueva;
        $('pwf-new2').value = nueva;
        $('pwf-save').click();
        await esperar();
    };

    test('si la repite, lo explica en español', async () => {
        updateUser.mockResolvedValueOnce({ error: { code: 'same_password', message: 'New password should be different from the old password.' } });
        await guardar('Aifa-K7MX-RT4P');
        expect($('pw-forced-msg').textContent).toMatch(/distinta a la contraseña temporal/);
        expect(rpc).not.toHaveBeenCalledWith('clear_my_must_change_password');
    });

    test('si la sesión aún no estaba lista, la renueva y lo logra al primer intento', async () => {
        updateUser.mockResolvedValueOnce({ error: { message: 'Auth session missing!' } });
        await guardar('MiClave2026');
        expect(window.supabaseClient.auth.refreshSession).toHaveBeenCalled();
        expect(updateUser).toHaveBeenCalledTimes(2);
        expect($('pw-forced-msg').textContent).toMatch(/Contraseña actualizada/);
    });

    test('ya cambiada, limpia la bandera y no se vuelve a pedir en la sesión', async () => {
        await guardar('MiClave2026');
        expect(rpc).toHaveBeenCalledWith('clear_my_must_change_password');
        expect(sessionStorage.getItem('pw_cambiada')).toBe('1');
        $('pw-forced-modal').classList.remove('show');
        window.pwOpenForcedChange();
        expect($('pw-forced-modal').classList.contains('show')).toBe(false);
    });

    test('pide al menos 8 caracteres', async () => {
        await guardar('abc12');
        expect(updateUser).not.toHaveBeenCalled();
        expect($('pw-forced-msg').textContent).toMatch(/Mínimo 8/);
    });
});

describe('inicio de sesión', () => {
    const login = (() => {
        const i = script.indexOf('async function handleLogin(e)');
        return script.slice(i, script.indexOf('\nfunction friendlyLoginError', i));
    })();

    test('si la contraseña trae espacios de sobra, reintenta sin ellos', () => {
        expect(login).toMatch(/invalid login credentials[\s\S]*password !== password\.trim\(\)[\s\S]*password: password\.trim\(\)/);
    });

    test('si falla la consulta de acceso por red, no dice que no tiene acceso', () => {
        expect(login).toContain('consultaFallida ? OPERACIONES_ACCESS_RED');
        const i = script.indexOf('async function getOperacionesAccess(user)');
        const f = script.slice(i, script.indexOf('\n}\n', i));
        expect(f).toMatch(/if \(error\) \{[\s\S]*consultar\(\)/);
        expect(f).toContain('consultaFallida: true');
    });
});

describe('función del servidor', () => {
    const sql = leer('db/admin_password_management.sql');

    test('acepta admin de cualquiera de las dos tablas de roles', () => {
        expect(sql).toMatch(/usuarios_aplicaciones[\s\S]*clave = 'OPERACIONES'[\s\S]*'admin', 'superadmin'/);
    });

    test('guarda con el costo de Supabase Auth, confirma la cuenta y comprueba lo guardado', () => {
        expect(sql).toContain("gen_salt('bf', 10)");
        expect(sql).toContain('email_confirmed_at = coalesce(email_confirmed_at, now())');
        expect(sql).toContain('encrypted_password = crypt(p_new_password, encrypted_password)');
        expect(sql).toMatch(/'acceso_operaciones', _acceso/);
    });
});
