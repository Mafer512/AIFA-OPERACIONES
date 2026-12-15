/**
 * @jest-environment jsdom
 *
 * Administración de Usuarios: alta en 4 pasos, sencilla y con el mínimo
 * acceso por defecto. El acceso total (todos los módulos o rol de
 * administrador) sólo se da confirmándolo; hay pestaña de ayuda.
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');
const esperar = async (veces = 8) => { for (let i = 0; i < veces; i++) await new Promise(r => setTimeout(r, 5)); };

const script = leer('script.js');
const html = leer('index.html');

// Módulo del panel (WhatsApp + usuarios + organigrama), tal cual vive en script.js.
function moduloPanel() {
    const i = script.indexOf('(function () {\n    \'use strict\';\n\n    const WHA_AGENDA_DAYS');
    const j = script.indexOf('\n})();', script.indexOf('window.auOrgSaveEdit = async function'));
    if (i < 0 || j < 0) throw new Error('No se encontró el módulo del panel de usuarios');
    return script.slice(i, j + 6);
}

// Sección del panel tal cual está en index.html.
function seccionPanel() {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const sec = doc.getElementById('admin-usuarios-section');
    if (!sec) throw new Error('No se encontró #admin-usuarios-section');
    return sec.outerHTML;
}

let llamadas;
let usuarios;
let colab;

function fakeSupabase() {
    const filas = {
        areas: [
            { id: 'dg', clave: 'DG', nombre: 'Dirección General', nivel: 1, parent_area_id: null, orden_visualizacion: 1 },
            { id: 'a1', clave: 'DO', nombre: 'Dirección de Operación', nivel: 2, parent_area_id: 'dg', orden_visualizacion: 2 },
            { id: 'dpe', clave: 'DPE', nombre: 'Dirección de Planeación Estratégica', nivel: 2, parent_area_id: 'dg', orden_visualizacion: 3 },
            { id: 'sdso', clave: 'SD-SO', nombre: 'Subdirección de Seguridad Operacional', nivel: 3, parent_area_id: 'a1', orden_visualizacion: 1 },
            { id: 'sdge', clave: 'SD-GE', nombre: 'Subdirección de Gestión Energética', nivel: 3, parent_area_id: 'a1', orden_visualizacion: 5 },
            { id: 'sdce', clave: 'SD-CE', nombre: 'Subdirección de Coordinación Estratégica', nivel: 3, parent_area_id: 'dpe', orden_visualizacion: 1 },
        ],
        v_usuarios_roles: () => usuarios.map(u => ({ user_id: u.user_id, email: u.email, username: u.username, full_name: u.full_name, role: u.role })),
        user_roles: () => usuarios.map(u => ({ user_id: u.user_id, permissions: u.permissions, role: u.role })),
        colab_sin_confirmar: () => (colab.sinSql ? null : colab.exentos.map(user_id => ({ user_id }))),
        colab_accesos: () => colab.accesos,
    };
    return {
        from(tabla) {
            const q = { tabla, op: 'select', datos: null, filtros: [] };
            const api = {
                select() { return api; }, order() { return api; }, gte() { return api; }, limit() { return api; },
                eq(c, v) { q.filtros.push([c, v]); return api; },
                update(d) { q.op = 'update'; q.datos = d; return api; },
                maybeSingle() { q.uno = true; return api; }, single() { q.uno = true; return api; },
                then(ok, mal) {
                    if (q.op === 'update') llamadas.push({ update: tabla, datos: q.datos, filtros: q.filtros });
                    let data = typeof filas[tabla] === 'function' ? filas[tabla]() : (filas[tabla] || []);
                    if (data === null) return Promise.resolve({ data: null, error: { code: '42P01', message: `relation "public.${tabla}" does not exist` } }).then(ok, mal);
                    q.filtros.forEach(([c, v]) => { if (tabla !== 'areas') data = data.filter(r => r[c] === v); });
                    return Promise.resolve({ data: q.uno ? data[0] || null : data, error: null }).then(ok, mal);
                },
            };
            return api;
        },
        rpc(nombre, args) {
            llamadas.push({ rpc: nombre, args });
            if (nombre === 'admin_list_operaciones_user_ids') return Promise.resolve({ data: usuarios.map(u => ({ user_id: u.user_id })), error: null });
            return Promise.resolve({ data: { ok: true }, error: null });
        },
        auth: {
            getUser: async () => ({ data: { user: { id: 'yo' } } }),
            getSession: async () => ({ data: { session: { access_token: 't', refresh_token: 'r' } } }),
            setSession: async s => { llamadas.push({ setSession: s }); return {}; },
            signUp: async p => {
                llamadas.push({ signUp: p });
                usuarios.push({ user_id: 'nuevo-1', username: p.options.data.username, full_name: p.options.data.full_name, role: 'lector', permissions: {} });
                return { data: { user: { id: 'nuevo-1' } }, error: null }; },
        },
    };
}

const $ = id => document.getElementById(id);
const escribir = (id, v) => { const el = $(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
const msg = () => $('au-reg-msg').textContent.replace(/\s+/g, ' ');

beforeEach(async () => {
    jest.useRealTimers();
    llamadas = [];
    colab = { exentos: [], accesos: [], sinSql: false };
    usuarios = [
        { user_id: 'u1', username: 'ana.lopez', email: 'ana.lopez@aifa.operaciones', full_name: 'Ana López', role: 'admin', permissions: {} },
        { user_id: 'u2', username: 'luis.mora', full_name: 'Luis Mora', role: 'lector', permissions: {} },
        { user_id: 'u3', username: 'eva.ruiz', full_name: 'Eva Ruiz', role: 'lector', permissions: { allowed_sections: ['inicio'] } },
        { user_id: 'u4', username: 'raul.paz', full_name: 'Raúl Paz', role: 'lector', permissions: { estado: 'INACTIVO' } },
    ];
    document.body.innerHTML = seccionPanel();
    sessionStorage.setItem('user_role', 'admin');
    window.supabaseClient = fakeSupabase();
    window.bootstrap = {
        Modal: class { constructor() {} show() {} hide() {} static getInstance() { return null; } static getOrCreateInstance() { return new this(); } },
        Collapse: class { constructor(el) { this.el = el; } show() { this.el.classList.add('show'); } hide() { this.el.classList.remove('show'); } toggle() {} static getOrCreateInstance(el) { return new this(el); } },
        Tab: class { constructor(el) { this.el = el; } show() { this.el.classList.add('active'); } static getOrCreateInstance(el) { return new this(el); } },
    };
    window.confirm = jest.fn(() => true);
    if (!window.ColaboradoresCatalogos) window.eval(leer('js/colaboradores-catalogos.js'));
    if (!window.ComboBonito) window.eval(leer('js/combo-bonito.js'));
    window.eval(moduloPanel());
    await window.adminUsersLoad();
    await esperar();
});

describe('alta de usuarios con el mínimo acceso', () => {
    test('arranca como Lector, con selección manual y ningún módulo marcado', () => {
        expect($('au-reg-role').value).toBe('lector');
        expect(document.querySelector('input[name="au-reg-vmode"]:checked').value).toBe('manual');
        expect(document.querySelectorAll('#au-reg-views-grid .au-reg-sec').length).toBeGreaterThan(5);
        expect(document.querySelectorAll('#au-reg-views-grid .au-reg-sec:checked').length).toBe(0);
        expect($('au-reg-forzar').checked).toBe(true);
    });

    test('sugiere el usuario a partir del nombre y no repite uno existente', () => {
        escribir('au-reg-fullname', 'José Pérez García');
        expect($('au-reg-username').value).toBe('jose.perez');
        escribir('au-reg-fullname', 'Ana López Díaz');
        expect($('au-reg-username').value).not.toBe('ana.lopez');
        expect($('au-reg-username').value).toMatch(/^ana\.lopez/);
    });

    test('no crea si no marcó ningún módulo', async () => {
        escribir('au-reg-fullname', 'José Pérez');
        escribir('au-reg-password', 'ClaveSegura1');
        await window.auCreateUser();
        expect(msg()).toMatch(/al menos un módulo/);
        expect(llamadas.some(l => l.signUp)).toBe(false);
    });

    test('no deja repetir un usuario, y avisa si está dado de baja', async () => {
        escribir('au-reg-fullname', 'Raúl Paz');
        escribir('au-reg-username', 'raul.paz');
        escribir('au-reg-password', 'ClaveSegura1');
        await window.auCreateUser();
        expect(msg()).toMatch(/Ya existe el usuario raul\.paz y está dado de baja/);
    });

    test('todos los módulos exige confirmar que de verdad los necesita', async () => {
        escribir('au-reg-fullname', 'José Pérez');
        escribir('au-reg-password', 'ClaveSegura1');
        const todos = $('au-reg-vmode-all');
        todos.checked = true;
        todos.dispatchEvent(new Event('change', { bubbles: true }));
        expect($('au-reg-full-aviso').textContent).toMatch(/\S/);
        expect($('au-reg-full-ok')).not.toBeNull();
        await window.auCreateUser();
        expect(msg()).toMatch(/requiere todos los módulos/);
        expect(llamadas.some(l => l.signUp)).toBe(false);
    });

    test('el rol de administrador exige confirmación y avisa del riesgo', async () => {
        document.querySelector('#au-reg-mas-roles').open = true;
        window.auRegElegirRol('admin');
        expect($('au-reg-role').value).toBe('admin');
        expect($('au-reg-admin-ok')).not.toBeNull();
        escribir('au-reg-fullname', 'José Pérez');
        escribir('au-reg-password', 'ClaveSegura1');
        await window.auCreateUser();
        expect(msg()).toMatch(/necesita acceso total/);
        expect(llamadas.some(l => l.signUp)).toBe(false);
    });

    test('crea con sus módulos, pide cambiar contraseña, sincroniza OPERACIONES y entrega los datos', async () => {
        escribir('au-reg-fullname', 'José Pérez');
        escribir('au-reg-password', 'ClaveSegura1');
        const mods = document.querySelectorAll('#au-reg-views-grid .au-reg-sec');
        mods[0].checked = true; mods[0].dispatchEvent(new Event('change', { bubbles: true }));
        mods[1].checked = true; mods[1].dispatchEvent(new Event('change', { bubbles: true }));
        expect($('au-reg-resumen').textContent).toMatch(/2 módulos|mínimo/i);

        await window.auCreateUser();
        await esperar();

        const alta = llamadas.find(l => l.rpc === 'admin_create_user_role');
        expect(alta.args.p_role).toBe('lector');
        expect(alta.args.p_allowed_sections).toEqual([mods[0].value, mods[1].value]);
        const perm = llamadas.find(l => l.update === 'user_roles' && l.datos.permissions && 'must_change_password' in l.datos.permissions);
        expect(perm.datos.permissions.must_change_password).toBe(true);
        expect(llamadas.filter(l => l.rpc === 'admin_assign_operaciones_access').length).toBeGreaterThanOrEqual(2);

        const listo = $('au-reg-listo');
        expect(listo).not.toBeNull();
        expect(listo.textContent).toContain('jose.perez');
        expect(listo.textContent).toContain('ClaveSegura1');
        expect(listo.textContent).toMatch(/Copiar datos/);
        // El formulario queda limpio para el siguiente.
        expect($('au-reg-fullname').value).toBe('');
        expect($('au-reg-crear').disabled).toBe(false);
    });
});

// Lo que hace el inicio de sesión con lo que escribe la persona (script.js · login).
function correoDelLogin(escrito) {
    const i = script.indexOf("if (!emailOrUsername.includes('@')) {");
    const bloque = script.slice(i, script.indexOf('emailOrUsername = `${normalized}@aifa.operaciones`;', i));
    expect(bloque).toContain('.toLowerCase()');
    expect(bloque).toContain(String.raw`.replace(/\s+/g, '.')`);
    const n = escrito.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '.');
    return escrito.includes('@') ? escrito : `${n}@aifa.operaciones`;
}

describe('el usuario se ve tal cual se escribe al entrar', () => {
    test.each([
        ['José Pérez García', 'jose.perez.garcia'],
        ['Ñoño  RUIZ', 'nono.ruiz'],
        ['María_Fernanda-2', 'maria_fernanda-2'],
        ['luis/ortiz!', 'luisortiz'],
    ])('«%s» queda como %s y lo muestra debajo', (escrito, queda) => {
        const inp = $('au-reg-username');
        inp.value = escrito;
        window.auRegUsuarioEscrito(inp);
        expect(inp.value).toBe(queda);
        expect($('au-reg-login').textContent).toContain('exactamente');
        expect($('au-reg-login').querySelector('code').textContent).toBe(queda);
    });

    test('al crear abre su pase de acceso con nombre, usuario, contraseña, rol y módulos', async () => {
        const abrir = jest.fn();
        window.TarjetaAcceso = { abrir };
        escribir('au-reg-fullname', 'José Pérez');
        escribir('au-reg-password', 'ClaveSegura1');
        const mods = document.querySelectorAll('#au-reg-views-grid .au-reg-sec');
        mods[0].checked = true; mods[0].dispatchEvent(new Event('change', { bubbles: true }));
        await window.auCreateUser();
        await esperar();
        expect(abrir).toHaveBeenCalledTimes(1);
        const d = abrir.mock.calls[0][0];
        expect(d).toMatchObject({ nombre: 'José Pérez', usuario: 'jose.perez', password: 'ClaveSegura1', rol: 'Lector', forzarCambio: true, motivo: 'alta' });
        expect(d.modulos).toHaveLength(1);
        expect(typeof d.modulos[0]).toBe('string');
        // Se puede volver a abrir desde el aviso de listo.
        expect($('au-reg-listo').textContent).toMatch(/Ver y enviar su pase/);
        $('au-reg-listo').querySelector('[onclick="auAbrirPase()"]').click();
        expect(abrir).toHaveBeenCalledTimes(2);
        delete window.TarjetaAcceso;
    });

    test('la cuenta se crea con el mismo correo que arma el inicio de sesión', async () => {
        escribir('au-reg-fullname', 'José Pérez');
        const inp = $('au-reg-username');
        inp.value = 'Pepe Pérez';
        window.auRegUsuarioEscrito(inp);
        escribir('au-reg-password', 'ClaveSegura1');
        const mod = document.querySelector('#au-reg-views-grid .au-reg-sec');
        mod.checked = true; mod.dispatchEvent(new Event('change', { bubbles: true }));
        await window.auCreateUser();
        await esperar();
        const alta = llamadas.find(l => l.signUp).signUp;
        expect(alta.email).toBe('pepe.perez@aifa.operaciones');
        expect(alta.options.data.username).toBe('pepe.perez');
        // Escriba como lo ve, o con mayúsculas y acentos, entra a la misma cuenta.
        expect(correoDelLogin('pepe.perez')).toBe(alta.email);
        expect(correoDelLogin('Pepe.Pérez')).toBe(alta.email);
        expect($('au-reg-listo').querySelector('.au2-cred code').textContent).toBe('pepe.perez');
    });

    test('no deja crear otro con el mismo inicio de sesión aunque cambien acentos o mayúsculas', async () => {
        escribir('au-reg-fullname', 'Ana López');
        const inp = $('au-reg-username');
        inp.value = 'Ana.Lópéz';
        window.auRegUsuarioEscrito(inp);
        escribir('au-reg-password', 'ClaveSegura1');
        await window.auCreateUser();
        expect(msg()).toMatch(/Ya existe el usuario ana\.lopez/);
    });

    test('en la lista cada tarjeta dice con qué usuario entra', () => {
        expect(document.getElementById('au-tbody').textContent).toMatch(/Entra como\s*ana\.lopez/);
    });
});

const opciones = id => Array.from($(id).options).map(o => o.textContent);
const elegir = (id, texto) => {
    const sel = $(id);
    const op = Array.from(sel.options).find(o => o.textContent.startsWith(texto));
    if (!op) throw new Error(`No hay «${texto}» en ${id}: ${opciones(id).join(' | ')}`);
    sel.value = op.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
};

describe('área con el catálogo de Colaboradores', () => {
    test('Dirección de Operación baja a subdirección, gerencia y coordinación del catálogo', () => {
        elegir('au-reg-dir', 'Dirección de Operación');
        expect(opciones('au-reg-sub')).toEqual(expect.arrayContaining([
            'Subdirección de Seguridad Operacional · SD-SO', 'Subdirección de Ingeniería', 'Subdirección de Servicios Conexos',
            'Subdirección de Gestión Energética · SD-GE', 'Subdirección de Seguridad de la Aviación', 'Directo de la Dirección de Operación',
        ]));
        expect($('au-reg-ger').disabled).toBe(true);
        elegir('au-reg-sub', 'Subdirección de Seguridad Operacional');
        expect(opciones('au-reg-ger')).toEqual(expect.arrayContaining(['Gerencia de Operaciones Parte Aeronáutica', 'Gerencia de Servicios Médicos']));
        expect($('au-reg-coord').disabled).toBe(true);
        elegir('au-reg-ger', 'Gerencia de Operaciones Parte Aeronáutica');
        expect(opciones('au-reg-coord')).toEqual(expect.arrayContaining(['Centro de Control Operativo (C.C.O.)', 'Coordinación de Slots y Demoras']));
        elegir('au-reg-coord', 'Coordinación de Slots');
        // Cambiar la subdirección vacía gerencia y coordinación.
        elegir('au-reg-sub', 'Subdirección de Gestión Energética');
        expect($('au-reg-ger').value).toBe('');
        expect($('au-reg-coord').value).toBe('');
        expect(opciones('au-reg-ger')).toEqual(expect.arrayContaining(['Gerencia de Generación', 'Gerencia de Transformación y Distribución']));
    });

    test('lo que depende directo de la Dirección (Auditoría, Archivo, Proyectos y Concursos)', () => {
        elegir('au-reg-dir', 'Dirección de Operación');
        elegir('au-reg-sub', 'Directo de la Dirección');
        expect(opciones('au-reg-ger')).toContain('Gerencia de Proyectos y Concursos');
        expect(opciones('au-reg-coord')).toEqual(expect.arrayContaining(['Coordinación de Auditoría', 'Archivo']));
    });

    test('otras direcciones siguen con la tabla de áreas', () => {
        elegir('au-reg-dir', 'Dirección de Planeación');
        expect(opciones('au-reg-sub')).toContain('Subdirección de Coordinación Estratégica · SD-CE');
        expect($('au-reg-coord').disabled).toBe(true);
    });

    test('los cuatro combos son combos bonitos', () => {
        ['dir', 'sub', 'ger', 'coord'].forEach(k => {
            const sel = $(`au-reg-${k}`);
            expect(sel.dataset.cb).toBe('1');
            expect(sel.parentNode.querySelector('.cb-btn')).not.toBeNull();
        });
    });

    test('al crear guarda ids, clave para la Agenda y la ruta completa', async () => {
        escribir('au-reg-fullname', 'Laura Gómez');
        escribir('au-reg-password', 'ClaveSegura1');
        elegir('au-reg-dir', 'Dirección de Operación');
        elegir('au-reg-sub', 'Subdirección de Seguridad Operacional');
        elegir('au-reg-ger', 'Gerencia de Operaciones Parte Aeronáutica');
        elegir('au-reg-coord', 'Centro de Control Operativo');
        expect($('au-reg-resumen').textContent).toContain('Centro de Control Operativo (C.C.O.)');
        const mod = document.querySelector('#au-reg-views-grid .au-reg-sec');
        mod.checked = true; mod.dispatchEvent(new Event('change', { bubbles: true }));
        await window.auCreateUser();
        await esperar();
        const alta = llamadas.find(l => l.rpc === 'admin_create_user_role').args;
        expect(alta.p_dir_id).toBe('a1');
        expect(alta.p_subdir_id).toBe('sdso');
        const perm = llamadas.find(l => l.update === 'user_roles' && l.datos.permissions?.area_ruta).datos.permissions;
        expect(perm.area).toBe('SD-SO');
        expect(perm.direccion_id).toBe('a1');
        expect(perm.subdireccion_id).toBe('sdso');
        expect(perm.area_ruta).toEqual({
            direccion: 'Dirección de Operación', subdireccion: 'Subdirección de Seguridad Operacional',
            gerencia: 'Gerencia de Operaciones Parte Aeronáutica', coordinacion: 'Centro de Control Operativo (C.C.O.)',
        });
    });

    test('el botón Área de la tarjeta usa los mismos combos, con lo guardado', async () => {
        usuarios[1].permissions = { direccion_id: 'a1', subdireccion_id: 'sdge', area: 'SD-GE',
            area_ruta: { direccion: 'Dirección de Operación', subdireccion: 'Subdirección de Gestión Energética', gerencia: 'Gerencia de Generación', coordinacion: '' } };
        await window.adminUsersLoad();
        await esperar();
        expect(document.getElementById('au-tbody').textContent).toContain('Gerencia de Generación');
        window.auToggleAreaEdit('u2', 'u2');
        expect($('au-area-u2-sub').value).toBe('n:Subdirección de Gestión Energética');
        expect($('au-area-u2-ger').value).toBe('n:Gerencia de Generación');
        elegir('au-area-u2-coord', 'Coordinación de Respaldo');
        await window.auSaveArea('u2', 'u2');
        const guardo = llamadas.find(l => l.rpc === 'admin_update_user_permissions').args.p_permissions;
        expect(guardo.area).toBe('SD-GE');
        expect(guardo.area_ruta.coordinacion).toBe('Coordinación de Respaldo Energético');
        expect(llamadas.some(l => l.rpc === 'admin_assign_operaciones_access' && l.args.p_user_id === 'u2')).toBe(true);
    });
});

describe('cargo en la empresa', () => {
    test('al dar de alta sugiere el cargo según su área y lo guarda', async () => {
        escribir('au-reg-fullname', 'Laura Gómez');
        escribir('au-reg-password', 'ClaveSegura1');
        elegir('au-reg-dir', 'Dirección de Operación');
        elegir('au-reg-sub', 'Subdirección de Seguridad Operacional');
        elegir('au-reg-ger', 'Gerencia de Operaciones Parte Aeronáutica');
        const chips = [...document.querySelectorAll('#au-reg-cargo-sug .au2-cargo-chip')].map(b => b.textContent);
        expect(chips).toEqual(['Gerente de Operaciones Parte Aeronáutica', 'Subdirector(a) de Seguridad Operacional', 'Director(a) de Operación']);
        document.querySelector('#au-reg-cargo-sug .au2-cargo-chip').click();
        expect($('au-reg-cargo').value).toBe('Gerente de Operaciones Parte Aeronáutica');
        // La sugerencia ya usada no se repite.
        expect($('au-reg-cargo-sug').textContent).not.toContain('Gerente de Operaciones Parte Aeronáutica');
        const abrir = jest.fn();
        window.TarjetaAcceso = { abrir };
        const mod = document.querySelector('#au-reg-views-grid .au-reg-sec');
        mod.checked = true; mod.dispatchEvent(new Event('change', { bubbles: true }));
        await window.auCreateUser();
        await esperar();
        const perm = llamadas.find(l => l.update === 'user_roles' && l.datos.permissions?.area_ruta).datos.permissions;
        expect(perm.cargo).toBe('Gerente de Operaciones Parte Aeronáutica');
        expect(abrir.mock.calls[0][0].cargo).toBe('Gerente de Operaciones Parte Aeronáutica');
        // Queda limpio para el siguiente.
        expect($('au-reg-cargo').value).toBe('');
        delete window.TarjetaAcceso;
    });

    test('la tarjeta muestra el cargo y «Área y cargo» lo edita, lo guarda y lo sincroniza', async () => {
        usuarios[1].permissions = { cargo: 'Coordinador de Slots' };
        usuarios[2].permissions = { allowed_sections: ['inicio'], cargo: 'Gerente de Generación' };
        await window.adminUsersLoad();
        await esperar();
        expect($('au-tbody').textContent).toContain('Coordinador de Slots');
        expect([...document.querySelectorAll('#au-cargos-lista option')].map(o => o.value)).toEqual(['Coordinador de Slots', 'Gerente de Generación']);
        window.auToggleAreaEdit('u2', 'u2');
        expect($('au-area-u2-cargo').value).toBe('Coordinador de Slots');
        $('au-area-u2-cargo').value = '  Coordinador  de Slots y Demoras ';
        await window.auSaveArea('u2', 'u2');
        const guardo = llamadas.filter(l => l.rpc === 'admin_update_user_permissions').pop().args.p_permissions;
        expect(guardo.cargo).toBe('Coordinador de Slots y Demoras');
        expect(llamadas.some(l => l.rpc === 'admin_assign_operaciones_access' && l.args.p_user_id === 'u2')).toBe(true);
        expect($('au-status').textContent).toContain('Coordinador de Slots y Demoras');
    });

    test('dejarlo vacío quita el cargo', async () => {
        usuarios[1].permissions = { cargo: 'Coordinador de Slots' };
        await window.adminUsersLoad();
        await esperar();
        window.auToggleAreaEdit('u2', 'u2');
        $('au-area-u2-cargo').value = '   ';
        await window.auSaveArea('u2', 'u2');
        const guardo = llamadas.filter(l => l.rpc === 'admin_update_user_permissions').pop().args.p_permissions;
        expect('cargo' in guardo).toBe(false);
    });

    test('el cargo se escapa en la tarjeta', async () => {
        usuarios[1].permissions = { cargo: '<img src=x onerror=alert(1)>' };
        await window.adminUsersLoad();
        await esperar();
        expect($('au-tbody').querySelector('img[src="x"]')).toBeNull();
        expect($('au-tbody').textContent).toContain('<img src=x onerror=alert(1)>');
    });
});

describe('módulo Dirección en los permisos', () => {
    const grupo = (raizSel, sel) => {
        const cb = document.querySelector(`${raizSel} input[data-grp="DIR"]${sel}`);
        return cb && cb.closest(raizSel === '#au-reg-views-grid' ? '.au2-grupo' : '.border.rounded-3');
    };

    test('en Vistas aparece Dirección con Agenda de Comités y Seguimiento, y Operación ya no trae la Agenda', () => {
        window.auToggleViews('u3', 'u3');
        const secs = [...document.querySelectorAll('#au-panel-u3 .auv-sec-u3[data-grp="DIR"]')].map(c => c.value);
        expect(secs).toEqual(['agenda', 'seguimiento']);
        const caja = grupo('#au-panel-u3', '.auv-grp-u3');
        expect(caja.textContent).toContain('Dirección');
        expect(caja.textContent).toContain('Agenda de Comités');
        expect(caja.textContent).toContain('Seguimiento');
        expect(caja.textContent).toMatch(/Seguimiento → Acceso/);
        const op = [...document.querySelectorAll('#au-panel-u3 .auv-sec-u3[data-grp="OP"]')].map(c => c.value);
        expect(op).not.toContain('agenda');
    });

    test('marcar Dirección guarda las dos vistas', async () => {
        window.auToggleViews('u3', 'u3');
        const cb = document.querySelector('#au-panel-u3 .auv-grp-u3[data-grp="DIR"]');
        cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true }));
        await window.auSaveViews('u3', 'u3');
        await esperar();
        const guardo = llamadas.filter(l => l.rpc === 'admin_update_user_permissions').pop().args.p_permissions;
        expect(guardo.allowed_sections).toEqual(expect.arrayContaining(['inicio', 'agenda', 'seguimiento']));
    });

    test('el alta también ofrece Dirección', () => {
        const secs = [...document.querySelectorAll('#au-reg-views-grid .au-reg-sec[data-grp="DIR"]')].map(c => c.value);
        expect(secs).toEqual(['agenda', 'seguimiento']);
    });
});

describe('indicadores y ayuda', () => {
    test('cuenta quién tiene acceso total (sólo usuarios activos)', () => {
        expect($('au-stat-total').textContent).toBe('4');
        // ana (admin) y luis (sin restricción); eva tiene un módulo; raúl está de baja.
        expect($('au-stat-full').textContent).toBe('2');
    });

    test('la pestaña de ayuda explica el alta y la regla del mínimo acceso, con buscador', () => {
        const ayuda = $('au-pane-ayuda');
        expect(ayuda.textContent).toMatch(/mínimo acceso/i);
        const faqs = ayuda.querySelectorAll('.au2-faq');
        expect(faqs.length).toBeGreaterThan(3);
        escribir('au-ay-q', 'contraseña');
        const visibles = Array.from(faqs).filter(f => !f.hidden);
        expect(visibles.length).toBeGreaterThan(0);
        expect(visibles.length).toBeLessThan(faqs.length);
        escribir('au-ay-q', 'zzzxxyy');
        expect($('au-ay-nada').style.display).not.toBe('none');
    });
});

describe('Acceso a Colaboradores (quién entra sin confirmar e historial)', () => {
    beforeEach(() => {
        usuarios.push(
            { user_id: 'c1', username: 'rh.uno', email: 'rh.uno@aifa.operaciones', full_name: 'Rita Hernández', role: 'colab_editor', permissions: {} },
            { user_id: 'c2', username: 'mod.col', email: 'mod.col@aifa.operaciones', full_name: 'Mario Col', role: 'lector', permissions: { allowed_sections: ['colaboradores', 'inicio'] } },
            { user_id: 'c3', username: 'sin.col', email: 'sin.col@aifa.operaciones', full_name: 'Sonia Sin', role: 'lector', permissions: { allowed_sections: ['inicio'] } },
        );
        colab.exentos = ['c2'];
        const hoy = new Date();
        const t = m => new Date(hoy.getTime() - m * 60000).toISOString();
        colab.accesos = [
            { id: 3, user_id: 'c1', email: 'rh.uno@aifa.operaciones', nombre: 'Rita Hernández', evento: 'entrada', dispositivo: 'Chrome · Windows', creado_en: t(5) },
            { id: 2, user_id: 'c1', email: 'rh.uno@aifa.operaciones', nombre: 'Rita Hernández', evento: 'fallo', dispositivo: 'Chrome · Windows', creado_en: t(6) },
            { id: 1, user_id: 'c2', email: 'mod.col@aifa.operaciones', nombre: 'Mario Col', evento: 'sin_confirmar', dispositivo: 'Edge · Windows', creado_en: t(30) },
        ];
    });

    test('lista a quien tiene Colaboradores (admins, rol de Colaboradores o el módulo marcado), sin los de baja', async () => {
        await window.auColabCargar(true);
        await esperar();
        const nombres = Array.from(document.querySelectorAll('#au-cs-personas .au2-cs-p b')).map(b => b.textContent);
        expect(nombres[0]).toBe('Mario Col');            // los que entran sin confirmar, primero
        expect(nombres).toEqual(expect.arrayContaining(['Ana López', 'Rita Hernández', 'Mario Col']));
        expect(nombres).not.toContain('Sonia Sin');       // sin el módulo
        expect(nombres).not.toContain('Raúl Paz');        // dado de baja
        expect(nombres).not.toContain('Luis Mora');       // acceso total a módulos, pero Colaboradores va aparte
        const mario = document.querySelector('#au-cs-personas .au2-cs-p.is-ex');
        expect(mario.textContent).toContain('Sin confirmar');
    });

    test('marcar a alguien pide confirmación y lo guarda con la función del administrador', async () => {
        await window.auColabCargar(true);
        await esperar();
        const fila = Array.from(document.querySelectorAll('#au-cs-personas .au2-cs-p')).find(f => f.textContent.includes('Rita Hernández'));
        const chk = fila.querySelector('input[type=checkbox]');
        window.confirm.mockReturnValueOnce(false);
        chk.checked = true;
        await window.auColabExento('c1', chk);
        expect(chk.checked).toBe(false);
        expect(llamadas.some(l => l.rpc === 'colab_poner_sin_confirmar')).toBe(false);
        chk.checked = true;
        await window.auColabExento('c1', chk);
        expect(llamadas.find(l => l.rpc === 'colab_poner_sin_confirmar').args).toEqual({ p_user_id: 'c1', p_si: true });
        expect(document.querySelectorAll('#au-cs-personas .au2-cs-p.is-ex')).toHaveLength(2);
    });

    test('el historial dice quién entró, cuándo, cómo y desde qué equipo, y se filtra', async () => {
        await window.auColabCargar(true);
        await esperar();
        const h = document.getElementById('au-cs-historial');
        expect(h.querySelectorAll('tr:not(.au2-cs-dia)')).toHaveLength(3);
        expect(h.textContent).toContain('Entró con contraseña');
        expect(h.textContent).toContain('Contraseña incorrecta');
        expect(h.textContent).toContain('Entró sin confirmar');
        expect(h.textContent).toContain('Chrome · Windows');
        expect(h.querySelector('.au2-cs-dia')).not.toBeNull();
        document.getElementById('au-cs-h-ev').value = 'fallo';
        window.auColabPintarHistorial();
        expect(h.querySelectorAll('tr:not(.au2-cs-dia)')).toHaveLength(1);
        const stats = document.getElementById('au-cs-stats').textContent;
        expect(stats).toMatch(/1\s*Entran sin confirmar/);
        expect(stats).toMatch(/2\s*Entradas · 2 personas/);
        expect(stats).toMatch(/1\s*Contraseñas incorrectas/);
    });

    test('sin el SQL avisa qué correr y no deja marcar a nadie', async () => {
        colab.sinSql = true;
        await window.auColabCargar(true);
        await esperar();
        expect(document.getElementById('au-cs-aviso').textContent).toContain('db/colaboradores_seguridad.sql');
        expect(document.querySelector('#au-cs-personas input[type=checkbox]').disabled).toBe(true);
    });
});
