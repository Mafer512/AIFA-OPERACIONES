/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://aifa.test/app/"}
 *
 * Alertas de la Agenda al teléfono: cada quien activa las notificaciones en
 * su teléfono (js/notifications.js), el administrador elige a quién avisa el
 * sistema solo y manda alertas (js/agenda-alertas.js), el teléfono las muestra
 * con su arte (sw.js + js/notif-arte.js), y la base decide qué sale
 * (db/agenda_alertas_push.sql, supabase/functions/agenda-alertas).
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');
const esperar = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 10)); };
const iso = dias => { const d = new Date(Date.now() + dias * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Una llave pública VAPID válida (65 bytes).
const CLAVE = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

let llamadas, db, sub;

function fakeSupabase() {
    const rpc = async (nombre, args) => {
        llamadas.push({ rpc: nombre, args });
        const r = db.rpc[nombre];
        return typeof r === 'function' ? r(args) : (r || { data: null, error: null });
    };
    function from(tabla) {
        const filtros = [];
        let uno = false;
        const api = {
            select() { return api; }, order() { return api; },
            eq(c, v) { filtros.push(r => r[c] === v); return api; },
            in(c, v) { filtros.push(r => v.includes(r[c])); return api; },
            maybeSingle() { uno = true; return api; },
            then(ok, mal) {
                const filas = (db.tablas[tabla] || []).filter(r => filtros.every(f => f(r)));
                return Promise.resolve({ data: uno ? filas[0] || null : filas, error: null }).then(ok, mal);
            },
        };
        return api;
    }
    return {
        rpc, from,
        auth: { getUser: async () => ({ data: { user: { id: 'yo', email: 'isaac.lopez@aifa.operaciones' } } }) },
        functions: {
            invoke: async (nombre, { body }) => {
                llamadas.push({ invoke: nombre, body });
                if (body.modo === 'clave') return { data: { clave: CLAVE }, error: null };
                // La función manda lo que está en la fila.
                (db.tablas.agenda_alertas_envios || []).forEach(e => { if (e.estado === 'pendiente') e.estado = 'enviada'; });
                return { data: { enviadas: 1 }, error: null };
            },
        },
    };
}

class ModalFalso {
    constructor(el) { this.el = el; el._modal = this; }
    show() { this.el.classList.add('show'); }
    hide() { this.el.classList.remove('show'); this.el.dispatchEvent(new Event('hidden.bs.modal')); }
    static getOrCreateInstance(el) { return el._modal || new ModalFalso(el); }
    static getInstance(el) { return el._modal || null; }
}

const modal = () => document.getElementById('ag2-modal');
let swMensaje = null;
const irSeccion = jest.fn();   // agenda.js lo envuelve en window.showSection

beforeAll(async () => {
    document.body.innerHTML = `
        <div id="main-app" class="main-app">
        <div id="agenda-section" class="content-section active">
            <button id="ag-btn-nueva-reunion" style="display:none"></button>
            <button id="ag-btn-notif" onclick="agNotifAbrir()"><i class="fas fa-bell"></i><span class="aga-punto"></span></button>
            <ul id="ag-main-tabs"><li><button class="nav-link active" id="ag-tab-calendario"></button></li>
                <li id="ag-li-alertas" style="display:none"><button id="ag-tab-alertas"></button></li></ul>
            <select id="ag-area-select"><option value="all">Todas las áreas</option></select>
            <div id="ag-pane-calendario"></div>
            <div id="ag-pane-alertas"></div>
        </div></div>
        <a class="menu-item" data-section="agenda"></a>`;
    llamadas = [];
    db = {
        tablas: {
            agenda_comites: [
                { id: 'c1', numero: 1, area: 'DO', acronimo: 'COYH', nombre: 'Comité de Operación y Horarios', activo: true },
                { id: 'c2', numero: 2, area: 'DA', acronimo: 'COCODI', nombre: 'Comité de Control y Desempeño Institucional', activo: true },
            ],
            agenda_reuniones: [
                { id: 'r1', comite_id: 'c1', area: 'DO', numero_sesion: '12ª Sesión', fecha_sesion: iso(1), hora_inicio: '11:00:00', lugar: 'Sala de Juntas AIFA', modalidad: 'Presencial', estatus: 'Programada' },
                { id: 'r2', comite_id: 'c2', area: 'DA', numero_sesion: '4ª Sesión', fecha_sesion: iso(9), hora_inicio: '10:00:00', estatus: 'Programada' },
            ],
            agenda_actas: [], agenda_acuerdos: [], agenda_temas: [],
            push_subscriptions: [],
            agenda_alertas_destinatarios: [],
            agenda_alertas_envios: [],
        },
        rpc: {},
    };
    window.supabaseClient = fakeSupabase();
    window.bootstrap = { Modal: ModalFalso, Tab: { getOrCreateInstance: () => ({ show() {} }) } };
    window.logHistory = jest.fn();
    window.showSection = irSeccion;
    sessionStorage.setItem('user_role', 'viewer');

    // Un teléfono Android con Chrome.
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', configurable: true });
    sub = null;
    const reg = {
        active: {},
        pushManager: {
            getSubscription: async () => sub,
            subscribe: async (o) => {
                llamadas.push({ subscribe: o });
                sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', options: o, toJSON: () => ({ keys: { p256dh: 'P256', auth: 'AUTH' } }), unsubscribe: async () => { sub = null; return true; } };
                return sub;
            },
        },
    };
    Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: { getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg), addEventListener: (t, fn) => { if (t === 'message') swMensaje = fn; } },
    });
    window.PushManager = function () { };
    HTMLCanvasElement.prototype.getContext = () => null;   // jsdom no dibuja: el aviso sale sin imagen
    window.Notification = { permission: 'default', requestPermission: async () => (window.Notification.permission = 'granted') };

    for (const f of ['js/agenda.js', 'js/notif-arte.js', 'js/notifications.js', 'js/agenda-alertas.js']) {
        const s = document.createElement('script');
        s.textContent = fs.readFileSync(path.join(raiz, f), 'utf8');
        document.head.appendChild(s);
    }
    await window.agLoadCalendario();
});

afterEach(() => { modal()?.remove(); });

describe('cada quien en su teléfono', () => {
    test('sin administrador no se ve la pestaña Alertas', () => {
        window.agAlertasAccesos();
        expect(document.getElementById('ag-li-alertas').style.display).toBe('none');
    });

    test('«Notificaciones» muestra cómo se ve el aviso de la próxima sesión y ofrece activarlas', async () => {
        await window.agNotifAbrir();
        await esperar();
        const m = modal();
        expect(m.querySelector('.aga-tel [data-v="titulo"]').textContent).toBe('📅 COYH · mañana a las 11:00 h');
        expect(m.querySelector('.aga-tel [data-v="cuerpo"]').textContent).toContain('📍 Sala de Juntas AIFA');
        expect(m.textContent).toContain('Aún no están activas aquí');
        expect(m.textContent).toContain('Un administrador decide quién recibe los avisos automáticos');
    });

    test('activar: pide permiso, se suscribe con la llave de la función, registra el teléfono y manda una prueba', async () => {
        db.rpc.push_registrar = (a) => { db.tablas.push_subscriptions.push({ id: 's1', user_id: 'yo', endpoint: a.p_endpoint }); return { data: { ok: true, dispositivos: 1 }, error: null }; };
        db.rpc.push_probar = () => { db.tablas.agenda_alertas_envios.push({ id: 1, user_id: 'yo', tipo: 'prueba', estado: 'pendiente' }); return { data: { id: 1 }, error: null }; };
        await window.agNotifAbrir();
        await esperar();
        modal().querySelector('[onclick^="agNotifActivar"]').click();
        await esperar(12);
        expect(window.Notification.permission).toBe('granted');
        expect(llamadas.find(l => l.invoke && l.body.modo === 'clave')).toBeTruthy();
        const s = llamadas.find(l => l.subscribe);
        expect(s.subscribe.userVisibleOnly).toBe(true);
        expect(s.subscribe.applicationServerKey).toHaveLength(65);
        expect(llamadas.find(l => l.rpc === 'push_registrar').args).toEqual({
            p_endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p_p256dh: 'P256', p_auth: 'AUTH', p_dispositivo: 'Android · Chrome', p_en_app: false,
        });
        expect(modal().textContent).toContain('Activas en este teléfono');
        expect(modal().textContent).toContain('Android · Chrome');
        expect(llamadas.some(l => l.rpc === 'push_probar')).toBe(true);
        expect(llamadas.some(l => l.invoke && l.body.modo === 'enviar')).toBe(true);
        expect(document.getElementById('ag-btn-notif').classList.contains('is-on')).toBe(true);
    });

    test('en iPhone sin la app en el inicio explica cómo agregarla', async () => {
        const antes = navigator.userAgent;
        Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/604.1', configurable: true });
        expect(window.AifaPush.soporte()).toEqual({ ok: false, motivo: 'ios_instalar' });
        await window.agNotifAbrir();
        await esperar();
        expect(modal().textContent).toContain('«Agregar a inicio»');
        Object.defineProperty(navigator, 'userAgent', { value: antes, configurable: true });
    });
});

describe('el administrador', () => {
    beforeAll(() => {
        sessionStorage.setItem('user_role', 'superadmin');
        sessionStorage.setItem('user_fullname', 'Isaac López');
        db.rpc.agenda_alertas_personas = () => ({
            data: [
                { user_id: 'yo', nombre: 'Isaac López', email: 'isaac.lopez@aifa.operaciones', dispositivos: 1, automatico: true, activo: true, comites: null, dia_antes: true, mismo_dia: true, hora_antes: true },
                { user_id: 'ana', nombre: 'Ana Ruiz', email: 'ana.ruiz@aifa.operaciones', dispositivos: 2, automatico: false, activo: false, comites: null, dia_antes: true, mismo_dia: true, hora_antes: true },
                { user_id: 'beto', nombre: 'Beto Díaz', email: 'beto.diaz@aifa.operaciones', dispositivos: 0, automatico: false, activo: false, comites: null, dia_antes: true, mismo_dia: true, hora_antes: true },
                { user_id: 'caro', nombre: 'Carolina Paz', email: 'carolina.paz@aifa.operaciones', dispositivos: 1, automatico: true, activo: true, comites: ['c1'], dia_antes: true, mismo_dia: false, hora_antes: true },
            ], error: null,
        });
        db.rpc.agenda_alertas_historial = { data: [{ id: 9, creado_en: '2026-12-07T15:00:00Z', enviado_en: '2026-12-07T15:00:05Z', nombre: 'Carolina Paz', tipo: 'dia_antes', estado: 'enviada', entregados: 1, dispositivos: 1, comite: 'COYH', fecha_sesion: iso(1), hora_inicio: '11:00:00', enviado_por: 'Automático' }], error: null };
        db.rpc.agenda_alertas_guardar_destinatario = { data: null, error: null };
    });

    test('ve la pestaña Alertas: quién recibe avisos automáticos, de qué comités, cuándo y lo enviado', async () => {
        window.agAlertasAccesos();
        expect(document.getElementById('ag-li-alertas').style.display).toBe('');
        await window.agAlertasCargar();
        const pane = document.getElementById('ag-pane-alertas');
        expect(pane.querySelector('.aga-stats').textContent).toMatch(/3\s*con teléfono activo/);
        expect(pane.querySelector('.aga-stats').textContent).toMatch(/2\s*reciben avisos automáticos/);
        expect([...pane.querySelectorAll('#aga-dest .aga-row')].map(r => r.dataset.uid)).toEqual(['yo', 'caro']);
        const caro = pane.querySelector('.aga-row[data-uid="caro"]');
        expect(caro.querySelector('[data-t="mismo_dia"]').getAttribute('aria-pressed')).toBe('false');
        expect(caro.textContent).toContain('COYH');
        expect(pane.querySelector('#aga-hist').textContent).toContain('Carolina Paz');
        expect(pane.querySelector('#aga-hist').textContent).toContain('Entregada');
    });

    test('agrega a una persona: le avisa de todos los comités, un día antes, el mismo día y 1 hora antes', async () => {
        window.agAlertasSugerir('beto');
        const btn = document.querySelector('#aga-sug button');
        expect(btn.textContent).toContain('Aún no activa su teléfono');
        btn.click();
        await esperar();
        expect(llamadas.filter(l => l.rpc === 'agenda_alertas_guardar_destinatario').pop().args).toEqual({
            p_user: 'beto', p_activo: true, p_comites: null, p_dia_antes: true, p_mismo_dia: true, p_hora_antes: true, p_avisos: [60],
        });
        expect(document.querySelector('#aga-dest .aga-row[data-uid="beto"]')).not.toBeNull();
    });

    test('cambia cuándo avisarle, pero no deja quitar todos los momentos', async () => {
        await window.agAlertasAntes('caro', 'quitar', 60);
        expect(llamadas.filter(l => l.rpc === 'agenda_alertas_guardar_destinatario').pop().args)
            .toMatchObject({ p_user: 'caro', p_comites: ['c1'], p_dia_antes: true, p_mismo_dia: false, p_hora_antes: false, p_avisos: [] });
        const n = llamadas.length;
        await window.agAlertasTiempo('caro', 'dia_antes');
        expect(llamadas.length).toBe(n);
        expect(document.querySelector('.aga-row[data-uid="caro"] [data-t="dia_antes"]').getAttribute('aria-pressed')).toBe('true');
    });

    test('el tiempo antes lo elige cada quien: de la lista, uno escrito, y como máximo seis', async () => {
        await window.agAlertasAntes('caro', 'poner', '15');
        expect(llamadas.filter(l => l.rpc === 'agenda_alertas_guardar_destinatario').pop().args.p_avisos).toEqual([15]);
        // «Otro tiempo…»: 3 horas.
        await window.agAlertasAntes('caro', 'poner', 'otro');
        expect(document.getElementById('aga-otro-caro').hidden).toBe(false);
        document.getElementById('aga-otro-n-caro').value = '3';
        document.getElementById('aga-otro-u-caro').value = '60';
        window.agAlertasOtroOk('caro');
        await esperar();
        expect(llamadas.filter(l => l.rpc === 'agenda_alertas_guardar_destinatario').pop().args.p_avisos).toEqual([180, 15]);
        const fila = document.querySelector('.aga-row[data-uid="caro"]');
        expect(fila.textContent).toContain('3 h antes');
        expect(fila.textContent).toContain('15 min antes');
        for (const m of [5, 10, 30, 45]) await window.agAlertasAntes('caro', 'poner', String(m));
        const n = llamadas.length;
        await window.agAlertasAntes('caro', 'poner', '60');       // ya son seis
        expect(llamadas.length).toBe(n);
        expect(document.querySelector('.aga-row[data-uid="caro"] .aga-antes-add')).toBeNull();
    });

    test('desde la ficha de la sesión manda una alerta: elige personas, ve la vista previa y se envía', async () => {
        db.rpc.agenda_alertas_enviar = (a) => {
            a.p_usuarios.forEach((u, i) => db.tablas.agenda_alertas_envios.push({ id: 100 + i, user_id: u, tipo: 'manual', estado: 'pendiente' }));
            return { data: { ids: a.p_usuarios.map((_, i) => 100 + i), total: a.p_usuarios.length, sin_dispositivo: 0 }, error: null };
        };
        window.agAbrirSesion('r1');
        const b = modal().querySelector('[data-acc="alerta"]');
        expect(b.textContent).toContain('Enviar alerta al teléfono');
        await window.agAlertaEnviar('r1');
        await esperar();
        expect(document.getElementById('aga-e-ses').value).toBe('r1');
        expect(document.querySelector('#aga-e-tel [data-v="titulo"]').textContent).toBe('📣 COYH · mañana a las 11:00 h');
        // Quien no ha activado su teléfono no se puede elegir.
        expect(document.querySelector('#aga-e-pers input[value="beto"]').disabled).toBe(true);
        window.agAlertaMarcar('auto');
        expect([...document.querySelectorAll('#aga-e-pers input:checked')].map(i => i.value).sort()).toEqual(['caro', 'yo']);
        const msg = document.getElementById('aga-e-msg');
        msg.value = 'Traer la presentación del punto 3';
        window.agAlertaCambio();
        expect(document.querySelector('#aga-e-tel [data-v="cuerpo"]').textContent).toMatch(/^Traer la presentación del punto 3\n🗓 /);
        expect(document.querySelector('#aga-e-tel [data-v="cuerpo"]').textContent).toContain('— Isaac López');
        expect(document.getElementById('aga-e-btn').textContent).toContain('Enviar a 2');
        await window.agAlertaMandar();
        await esperar();
        expect(llamadas.find(l => l.rpc === 'agenda_alertas_enviar').args).toEqual({
            p_reunion: 'r1', p_usuarios: expect.arrayContaining(['yo', 'caro']), p_mensaje: 'Traer la presentación del punto 3',
        });
        expect(modal().textContent).toContain('¡Listo!');
        expect(modal().textContent).toContain('Llegó a 2 personas');
    });

    test('al tocar el aviso con la app abierta, se abre la sesión', async () => {
        irSeccion.mockClear();
        swMensaje({ data: { tipo: 'aifa-abrir', url: 'https://aifa.test/app/?ag_sesion=r2#agenda', sesion: null } });
        await new Promise(r => setTimeout(r, 600));
        await esperar();
        expect(irSeccion).toHaveBeenCalledWith('agenda', expect.anything());
        expect(modal().textContent).toContain('COCODI');
    });
});

describe('cada quien elige cuándo le avisan', () => {
    test('en «Notificaciones» quien recibe los avisos cambia sus tiempos y se guardan para sí', async () => {
        db.tablas.agenda_alertas_destinatarios = [{ user_id: 'yo', activo: true, comites: null, dia_antes: true, mismo_dia: false, hora_antes: true, avisos_min: [60] }];
        db.rpc.agenda_alertas_mis_tiempos = () => ({ data: null, error: null });
        await window.agNotifAbrir();
        await esperar(10);
        const caja = document.querySelector('[data-tiempos="yo"]');
        expect(caja.textContent).toContain('1 h antes');
        await window.agAlertasAntes('yo', 'poner', '1440');
        expect(llamadas.filter(l => l.rpc === 'agenda_alertas_mis_tiempos').pop().args).toEqual({ p_avisos: [1440, 60], p_dia_antes: true, p_mismo_dia: false });
        expect(document.querySelector('[data-tiempos="yo"]').textContent).toContain('1 día antes');
        await window.agAlertasTiempo('yo', 'dia_antes');
        expect(llamadas.filter(l => l.rpc === 'agenda_alertas_mis_tiempos').pop().args.p_dia_antes).toBe(false);
    });

    test('el aviso dice en cuánto empieza, con el tiempo que eligió', () => {
        const a = window.AgAlertas.armarAviso({ tipo: 'antes', comite_siglas: 'COYH', fecha_sesion: '2026-12-15', hora_inicio: '11:00:00', reunion_id: 'r1' },
            { fecha: '2026-12-15', min: 10 * 60 + 45 });
        expect(a.titulo).toBe('⏰ COYH · empieza en 15 minutos (11:00 h)');
        expect(a.sesion.etiqueta).toBe('EN 15 MINUTOS');
        const b = window.AgAlertas.armarAviso({ tipo: 'antes', comite_siglas: 'COYH', fecha_sesion: '2026-12-15', hora_inicio: '11:00:00', reunion_id: 'r1' },
            { fecha: '2026-12-15', min: 8 * 60 + 30 });
        expect(b.titulo).toBe('⏰ COYH · empieza en 2 h 30 min (11:00 h)');
    });

    test('la base: cada quien sus tiempos, sin repetir, y el reloj de cada minuto los manda a tiempo', () => {
        const sql = leer('db/agenda_alertas_tiempos.sql');
        expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS avisos_min int\[\]/);
        expect(sql).toMatch(/FUNCTION public\.agenda_alertas_mis_tiempos/);
        expect(sql).toMatch(/WHERE user_id = auth\.uid\(\) AND activo/);
        expect(sql).toMatch(/OR EXISTS \(SELECT 1 FROM public\._agenda_alertas_por_avisar\(\)\)/);
        expect(sql).toMatch(/ON CONFLICT \(user_id, clave\) DO NOTHING/);
    });
});

describe('el teléfono (sw.js)', () => {
    function cargarSW() {
        const oyentes = {};
        const mostradas = [];
        const ventanas = [];
        const abiertas = [];
        const self = {
            registration: { scope: 'https://aifa.test/app/', showNotification: async (t, o) => { mostradas.push([t, o]); } },
            addEventListener: (t, fn) => { oyentes[t] = fn; },
            skipWaiting() { },
        };
        const clients = {
            matchAll: async () => ventanas,
            openWindow: async (u) => { abiertas.push(u); },
            claim: async () => { },
        };
        const importScripts = (f) => { new Function('self', leer(f.split('?')[0]))(self); };
        new Function('self', 'clients', 'importScripts', leer('sw.js'))(self, clients, importScripts);
        const disparar = async (tipo, ev) => { let p; ev.waitUntil = x => { p = x; }; oyentes[tipo](ev); await p; };
        return { self, oyentes, mostradas, ventanas, abiertas, disparar };
    }
    const aviso = {
        v: 2, tipo: 'hora_antes', titulo: '⏰ COYH · empieza en 1 hora (11:00 h)', cuerpo: '🗓 Martes 8 de diciembre · 11:00 h', tag: 'ag-r1-hora_antes',
        insistente: true, url: '?ag_sesion=r1#agenda', gcal: 'https://calendar.google.com/calendar/render?action=TEMPLATE',
        sesion: { id: 'r1', siglas: 'COYH', color: '#059669', fecha: '2026-12-08', hora: '11:00', etiqueta: 'EN 1 HORA' },
    };

    test('muestra el aviso con su ícono de AIFA en la barra, botones y se queda en pantalla si es importante', async () => {
        const sw = cargarSW();
        expect(sw.self.AifaNotifArte).toBeTruthy();
        await sw.disparar('push', { data: { json: () => aviso } });
        const [titulo, o] = sw.mostradas[0];
        expect(titulo).toBe(aviso.titulo);
        expect(o.body).toBe(aviso.cuerpo);
        // Rutas contra la carpeta de la app, no la raíz del dominio.
        expect(o.badge).toBe('https://aifa.test/app/images/icons/notif-badge.png');
        expect(o.icon).toMatch(/^(data:image\/png|https:\/\/aifa\.test\/app\/images\/icons\/aifa-app-icon-192\.png)/);
        expect(o.actions.map(a => a.action)).toEqual(['ver', 'calendario']);
        expect(o.requireInteraction).toBe(true);
        expect(o.tag).toBe('ag-r1-hora_antes');
        expect(o.data).toEqual({ url: '?ag_sesion=r1#agenda', gcal: aviso.gcal, sesion: 'r1' });
    });

    test('tocarlo abre la sesión; «A mi calendario» abre Google Calendar', async () => {
        const sw = cargarSW();
        const notification = { data: { url: '?ag_sesion=r1#agenda', gcal: aviso.gcal, sesion: 'r1' }, close: jest.fn() };
        await sw.disparar('notificationclick', { notification, action: '' });
        expect(sw.abiertas).toEqual(['https://aifa.test/app/?ag_sesion=r1#agenda']);
        const mensajes = [];
        sw.ventanas.push({ url: 'https://aifa.test/app/#inicio', focus: jest.fn(async () => { }), postMessage: m => mensajes.push(m) });
        await sw.disparar('notificationclick', { notification, action: 'ver' });
        expect(mensajes).toEqual([{ tipo: 'aifa-abrir', url: 'https://aifa.test/app/?ag_sesion=r1#agenda', sesion: 'r1' }]);
        await sw.disparar('notificationclick', { notification, action: 'calendario' });
        expect(sw.abiertas.pop()).toBe(aviso.gcal);
    });

    test('los avisos con el formato anterior se siguen mostrando', async () => {
        const sw = cargarSW();
        await sw.disparar('push', { data: { json: () => ({ title: 'Hola', body: 'Prueba' }) } });
        expect(sw.mostradas[0][0]).toBe('Hola');
        expect(sw.mostradas[0][1].body).toBe('Prueba');
    });
});

describe('la base decide quién recibe qué (db/agenda_alertas_push.sql)', () => {
    const sql = leer('db/agenda_alertas_push.sql');

    test('las llaves de cada teléfono sólo las lee su dueño; se registran por teléfono', () => {
        expect(sql).toContain('DROP POLICY IF EXISTS "push_subs_service_read"');
        expect(sql).toContain('FOR SELECT TO authenticated USING (user_id = auth.uid())');
        expect(sql).toContain('DROP CONSTRAINT IF EXISTS push_subscriptions_user_id_key');
        expect(sql).toContain('ON public.push_subscriptions (endpoint)');
        expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE ON public.push_subscriptions FROM authenticated, anon;');
    });

    test('sólo un administrador elige a quién avisar y manda alertas', () => {
        for (const f of ['agenda_alertas_personas', 'agenda_alertas_guardar_destinatario', 'agenda_alertas_quitar_destinatario', 'agenda_alertas_enviar', 'agenda_alertas_historial']) {
            const cuerpo = sql.slice(sql.indexOf(`FUNCTION public.${f}(`));
            expect(cuerpo.slice(0, cuerpo.indexOf('$$;'))).toContain('IF NOT public.agenda_alertas_es_admin() THEN');
        }
        // Lo que usa la función: sólo service_role.
        expect(sql).toContain('REVOKE ALL ON FUNCTION public.agenda_alertas_preparar() FROM public, authenticated, anon;');
        expect(sql).toContain('REVOKE ALL ON FUNCTION public.agenda_alertas_tomar(int) FROM public, authenticated, anon;');
    });

    test('avisos automáticos: un día antes 9:00, el mismo día 7:30, una hora antes; una sola vez y sólo con teléfono', () => {
        const f = sql.slice(sql.indexOf('FUNCTION public.agenda_alertas_preparar()'), sql.indexOf('FUNCTION public.agenda_alertas_tomar'));
        expect(f).toContain("AT TIME ZONE 'America/Mexico_City'");
        expect(f).toContain("WHERE r.estatus = 'Programada'");
        expect(f).toContain("s.fecha_sesion = v_hoy + 1 AND v_ahora::time >= time '09:00'");
        expect(f).toContain("v_ahora::time >= time '07:30'");
        expect(f).toContain("s.inicio - v_ahora <= interval '65 minutes'");
        expect(f).toContain('ON CONFLICT (user_id, clave) DO NOTHING');
        expect(f).toContain('EXISTS (SELECT 1 FROM public.push_subscriptions p WHERE p.user_id = d.user_id)');
        expect(f).toMatch(/d\.comites IS NULL OR cardinality\(d\.comites\) = 0 OR s\.comite_id = ANY \(d\.comites\)/);
    });

    test('el reloj llama a la función cada 10 minutos', () => {
        expect(sql).toContain("'agenda-alertas-cada-10-min',\n  '*/10 * * * *'");
        expect(sql).toContain('/functions/v1/agenda-alertas');
    });
});

describe('la función agenda-alertas', () => {
    const ts = leer('supabase/functions/agenda-alertas/index.ts');

    test('sólo manda lo que la base dejó en la fila, y olvida los teléfonos que ya no existen', () => {
        expect(ts).toContain("sb.rpc('agenda_alertas_preparar')");
        expect(ts).toContain("sb.rpc('agenda_alertas_tomar'");
        expect(ts).toContain("if (code === 404 || code === 410) await sb.from('push_subscriptions').delete()");
        expect(ts).toContain("if (modo === 'clave')");
        expect(ts).toContain("'Access-Control-Allow-Origin': '*'");
    });

    test('arma el aviso igual que la vista previa de la app', () => {
        // Mismo texto en los dos lados (la vista previa usa window.AgAlertas.armarAviso).
        for (const trozo of ["titulo += ` · ${faltan < 1 ? 'empieza ahora' : 'empieza en ' + enCuanto(faltan)}${hora ? ` (${hora} h)` : ''}`", "lineas.push(`📍 ${donde}`)", "if (f.tipo === 'manual' && f.enviado_por) lineas.push(`— ${f.enviado_por}`)"]) {
            expect(ts).toContain(trozo);
            expect(leer('js/agenda-alertas.js')).toContain(trozo);
        }
    });
});
