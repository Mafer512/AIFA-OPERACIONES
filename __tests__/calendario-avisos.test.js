/**
 * @jest-environment jsdom
 *
 * Recordatorios del Calendario: cada tarea con su tiempo (5 minutos o el que se
 * quiera), por una fila privada, y con el sonido de AIFA en el iPhone.
 */
const fs = require('fs');
const path = require('path');
const { stripTypeScriptTypes } = require('module');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const esperar = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 20)); };
const iso = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

describe('la base', () => {
    const sql = leer('db/calendario_avisos.sql');
    test('la fila de recordatorios no la lee nadie desde la página, ni el administrador', () => {
        expect(sql).toContain('REVOKE ALL ON public.agpriv_avisos FROM anon, authenticated, public;');
        expect(sql).not.toMatch(/CREATE POLICY[^;]*agpriv_avisos/);
        expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.agpriv_avisos_tomar\(int\)[^;]*TO service_role;/);
        // Ni pasa por el historial de alertas que ven los administradores.
        expect(sql).not.toMatch(/INSERT INTO public\.(agenda_alertas_envios|seguimiento_notificaciones)/);
    });
    test('de 0 minutos a 7 días, y nunca dos veces el mismo', () => {
        expect(sql).toContain('avisar_min BETWEEN 0 AND 10080');
        expect(sql).toContain('UNIQUE (tarea_id, user_id, momento)');
    });
});

describe('la app de Android', () => {
    const sql = require('fs').readFileSync(require('path').join(__dirname, '..', 'db', 'calendario_avisos.sql'), 'utf8');
    const java = n => require('fs').readFileSync(require('path').join(__dirname, '..', 'android', 'src', 'com', 'opnnlu', 'aifaops', n), 'utf8');

    test('recibe los de las próximas 48 horas con la misma clave que los de la fila, para no repetirlos', () => {
        expect(sql).toMatch(/'proximos', v_prox/);
        const claves = sql.match(/'clave', [a-z]\.(?:tarea_)?id::text \|\| '@' \|\| floor\(extract\(epoch FROM [a-z]\.(?:momento|mo)\)\)::bigint/g) || [];
        expect(claves).toHaveLength(2);
        expect(sql).toMatch(/w\.mo < now\(\) \+ interval '48 hours'/);
    });

    test('los agenda en el reloj del teléfono y los muestra sin red, una sola vez', () => {
        const r = java('Recordatorios.java');
        expect(r).toMatch(/setAlarmClock|setExactAndAllowWhileIdle/);
        expect(r).toMatch(/am\.cancel\(p\)/);                     // la tarea que cambió o se canceló
        expect(r).toMatch(/nuevoClave\(clave\)/);
        expect(java('AvisosService.java')).toMatch(/g\.nuevoClave\(clave\)/);
        expect(java('Despertador.java')).toMatch(/Recordatorios\.SONAR\.equals/);
        expect(java('Avisos.java')).toMatch(/canales\(c\);\s+\/\/ puede sonar una alarma/);
        const m = require('fs').readFileSync(require('path').join(__dirname, '..', 'android', 'AndroidManifest.xml'), 'utf8');
        expect(m).toMatch(/android\.permission\.USE_EXACT_ALARM/);
    });
});

describe('la función que los manda', () => {
    const ts = leer('supabase/functions/agenda-alertas/index.ts');
    const js = stripTypeScriptTypes(ts).replace(/^import .*$/gm, '').replace(/^export /gm, '').replace(/Deno\.serve\([\s\S]*$/, '');
    const { avisoCalendario, enCuanto } = new Function(js + '\nreturn { avisoCalendario, enCuanto };')();
    const fila = { id: 7, user_id: 'u', intentos: 1, agenda_id: 'ag1', agenda: 'X', fecha: '2026-12-10', hora: '10:30:00', hora_fin: '11:30:00', titulo: 'Junta con SENEAM', lugar: 'Sala 2', tipo: null, faltan: 5 };
    test('dice qué es, en cuánto empieza y dónde', () => {
        const a = avisoCalendario(fila);
        expect(a.titulo).toBe('⏰ Junta con SENEAM');
        expect(a.cuerpo).toBe('Empieza en 5 minutos · 10:30 a 11:30\n📍 Sala 2');
        expect(a.calendario).toEqual({ fecha: '2026-12-10', id: 'ag1' });
    });
    test('si la persona pidió ocultar el nombre, no va en ninguna parte del aviso', () => {
        const a = avisoCalendario({ ...fila, titulo: null, lugar: null });
        expect(a.titulo).toBe('⏰ Tienes una actividad');
        expect(JSON.stringify(a)).not.toMatch(/SENEAM|Sala/);
    });
    test.each([[0, '0 minutos'], [1, '1 minuto'], [45, '45 minutos'], [60, '1 hora'], [90, '1 h 30 min'], [180, '3 horas'], [1440, '1 día'], [2880, '2 días']])('%i min → %s', (n, t) => { expect(enCuanto(n)).toBe(t); });
    test('el Calendario no detiene a los demás avisos', () => {
        expect(ts).toContain("const calendario = await enviarCalendario(sb).catch(");
        expect(ts).toContain("if (modo === 'calendario') return json({ calendario });");
    });
});

describe('en el teléfono (sw.js)', () => {
    let eventos, mostrados, clientes;
    beforeEach(() => {
        eventos = {}; mostrados = []; clientes = [];
        const self = { registration: { scope: 'https://x.mx/', showNotification: async (t, o) => { mostrados.push([t, o]); } }, addEventListener: (n, f) => { eventos[n] = f; }, skipWaiting() {} };
        const clients = { matchAll: async () => clientes, openWindow: jest.fn(async () => {}), claim() {} };
        new Function('self', 'importScripts', 'clients', leer('sw.js'))(self, () => {}, clients);
        eventos.clients = clients;
    });
    const correr = async (n, ev) => { let p; eventos[n](Object.assign({ waitUntil: x => { p = x; } }, ev)); await p; };
    const aviso = { v: 2, tipo: 'cal_aviso', titulo: '⏰ Junta', cuerpo: 'Empieza en 5 minutos', insistente: true, url: '?cal_fecha=2026-12-10&cal_id=ag1#agenda-privada', accion: 'Ver mi calendario', calendario: { fecha: '2026-12-10', id: 'ag1' } };
    test('suena (en iPhone nunca va en silencio) y al tocarlo abre ese día', async () => {
        await correr('push', { data: { json: () => aviso } });
        expect(mostrados[0][1]).toMatchObject({ silent: false, requireInteraction: true, data: { calendario: aviso.calendario } });
        const cliente = { url: 'https://x.mx/#inicio', focus: jest.fn(), postMessage: jest.fn() };
        clientes = [cliente];
        await correr('notificationclick', { action: '', notification: { close() {}, data: mostrados[0][1].data } });
        expect(cliente.postMessage).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'aifa-abrir-calendario', calendario: aviso.calendario }));
    });
    test('el formato anterior tampoco va en silencio', async () => {
        await correr('push', { data: { json: () => ({ title: 'x' }) } });
        expect(mostrados[0][1].silent).toBe(false);
    });
});

describe('en el Calendario', () => {
    const src = leer('__tests__/agenda-privada.test.js');
    const { montar } = new Function('jest', 'window', 'document', 'leer', src.slice(src.indexOf('function baseFalsa'), src.indexOf("const AG = {")) + '\nreturn { montar };')(jest, window, document, leer);
    const AG = { id: 'ag1', nombre: 'Agenda del Director', rol: 'dueno', dueno: 'El Jefe' };
    let db, sb;
    const abrir = async (tareas, cuenta) => {
        ({ db, sb } = montar(Object.assign({ email: 'jefe@x.mx', nombre: 'Jefe', agendas: { superadmin: false, agendas: [AG] } }, cuenta), tareas));
        db.agpriv_miembros = [{ agenda_id: 'ag1', email: 'jefe@x.mx', nombre: 'Jefe', rol: 'dueno', avisos: null, avisos_titulo: true }];
        await esperar();
        window.AgendaPrivada.abrir();
        await esperar();
    };
    const T = o => Object.assign({ id: 't1', agenda_id: 'ag1', fecha: iso(1), hora: '10:30:00', hora_fin: null, titulo: 'Junta', estado: 'pendiente', prioridad: 'normal', avisar_min: null }, o);
    const editar = async () => { window.AgendaPrivada.abrir(iso(1)); await esperar(); document.querySelector('article[data-id="t1"] [data-agp="editar"]').click(); await esperar(2); return document.getElementById('agp-ed'); };
    const enviar = async f => { f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await esperar(); };
    const marcar = i => { i.checked = true; i.dispatchEvent(new Event('change', { bubbles: true })); };

    test('se elige 5 minutos, se guarda y se ve en la tarea', async () => {
        await abrir([T()]);
        const f = await editar();
        marcar(f.querySelector('[name="aviso"][value="5"]'));
        await enviar(f);
        expect(db.agpriv_tareas[0].avisar_min).toBe(5);
        expect(document.querySelector('article[data-id="t1"]').textContent).toContain('5 min antes');
    });
    test('o un tiempo personalizado: 2 horas', async () => {
        await abrir([T()]);
        const f = await editar();
        expect(f.querySelector('.agp-av-p').hidden).toBe(true);
        marcar(f.querySelector('[name="aviso"][value="otro"]'));
        expect(f.querySelector('.agp-av-p').hidden).toBe(false);
        f.querySelector('.agp-av-p input[type="number"]').value = '2';
        marcar(f.querySelector('[name="aviso-u"][value="h"]'));
        await enviar(f);
        expect(db.agpriv_tareas[0].avisar_min).toBe(120);
        // Al volver a abrirla, sigue diciendo 2 horas.
        const g = await editar();
        expect([g.querySelector('.agp-av-p input[type="number"]').value, g.querySelector('[name="aviso-u"]:checked').value]).toEqual(['2', 'h']);
        // Más de 7 días no se acepta.
        g.querySelector('.agp-av-p input[type="number"]').value = '400';
        await enviar(g);
        expect(db.agpriv_tareas[0].avisar_min).toBe(120);
        expect(document.getElementById('agp-ed')).not.toBeNull();
    });
    test('quitarlo lo deja vacío; sin hora, avisa que no puede avisar', async () => {
        await abrir([T({ avisar_min: 10 })]);
        const f = await editar();
        f.elements.hora.value = '';
        await enviar(f);
        expect(db.agpriv_tareas[0]).toMatchObject({ hora: null, avisar_min: 10 });
        expect(document.getElementById('agp-toasts').textContent).toContain('Ponle hora a la tarea');
        const g = await editar();
        marcar(g.querySelector('[name="aviso"][value=""]'));
        await enviar(g);
        expect(db.agpriv_tareas[0].avisar_min).toBeNull();
    });
    test('en la captura rápida', async () => {
        await abrir([]);
        document.querySelector('[data-agp="aviso-nuevo"]').click();
        const f = document.getElementById('agp-aviso-nuevo');
        marcar(f.querySelector('[name="aviso"][value="15"]'));
        await enviar(f);
        expect(document.querySelector('[data-agp="aviso-nuevo"]').textContent).toContain('15 min');
        document.getElementById('agp-captura').value = '23:58 Cierre';
        await enviar(document.getElementById('agp-form'));
        expect(db.agpriv_tareas[0]).toMatchObject({ titulo: 'Cierre', hora: '23:58', avisar_min: 15 });
    });
    test('si la base todavía no tiene la columna, la tarea se guarda de todos modos', async () => {
        await abrir([T()]);
        const de = sb.from;
        sb.from = t => {
            const q = de(t), up = q.update;
            q.update = d => ('avisar_min' in d ? { eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: { message: "Could not find the 'avisar_min' column of 'agpriv_tareas' in the schema cache" } }) }) }) } : up(d));
            return q;
        };
        const f = await editar();
        f.elements.titulo.value = 'Junta nueva';
        marcar(f.querySelector('[name="aviso"][value="5"]'));
        await enviar(f);
        expect(db.agpriv_tareas[0].titulo).toBe('Junta nueva');
        expect(document.getElementById('agp-toasts').textContent).toContain('menos el aviso');
    });
    test('«Mis avisos»: cada quien los prende, los apaga y oculta el nombre', async () => {
        await abrir([]);
        document.querySelector('[data-agp="avisos"]').click();
        await esperar();
        const m = document.getElementById('agp-modal');
        expect([m.querySelector('[name="avisos"]').checked, m.querySelector('[name="titulo"]').checked]).toEqual([true, true]);
        m.querySelector('[name="titulo"]').click();
        await esperar(2);
        expect(sb.llamadas.find(q => q.rpc === 'agpriv_mis_avisos').a).toEqual({ p_agenda: 'ag1', p_avisos: null, p_titulo: false });
    });
});

describe('el tono de AIFA en el iPhone', () => {
    test('se comparte en un formato que el iPhone acepta y explica dónde ponerlo', async () => {
        const audio = fs.readFileSync(path.join(__dirname, '..', 'sounds/tono-aifa.m4a'));
        expect(audio.slice(4, 8).toString()).toBe('ftyp');
        new Function(leer('js/tono-iphone.js'))();
        global.fetch = window.fetch = jest.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) }));
        navigator.canShare = () => true;
        navigator.share = jest.fn(async () => {});
        window.AifaTonoIphone.abrir();
        await esperar(2);
        expect(document.getElementById('tono-iphone').textContent).toContain('Alertas por omisión');
        document.querySelector('[data-tono="compartir"]').click();
        await esperar(2);
        expect(navigator.share.mock.calls[0][0].files[0].name).toBe('Tono AIFA.m4a');
    });
});
