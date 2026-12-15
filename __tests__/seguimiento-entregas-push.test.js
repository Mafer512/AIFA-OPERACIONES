/**
 * Seguimiento · aviso al teléfono de quien valida cuando se entrega una tarea
 * (db/seguimiento_entregas_push.sql + supabase/functions/agenda-alertas + sw.js).
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

describe('la base (db/seguimiento_entregas_push.sql)', () => {
    const sql = leer('db/seguimiento_entregas_push.sql');

    test('al quedar «Por validar» deja un aviso para cada quien valida esa área, menos para quien la entregó', () => {
        expect(sql).toContain('AFTER INSERT OR UPDATE OF estatus ON public.seguimiento_tareas');
        expect(sql).toContain("IF NEW.estatus IS DISTINCT FROM 'por_validar' THEN RETURN NULL; END IF;");
        expect(sql).toContain("IF TG_OP = 'UPDATE' AND OLD.estatus = 'por_validar' THEN RETURN NULL; END IF;");
        expect(sql).toContain('FROM public.seguimiento_validadores_de(NEW.subdireccion, NEW.gerencia) v');
        expect(sql).toContain('WHERE v.email <> v_quien');
        expect(sql).toContain('ON CONFLICT (user_id, clave) DO NOTHING');
        // Las Diarias no avisan.
        expect(sql).toContain("IF coalesce(to_jsonb(NEW) ->> 'clase', 'agenda') = 'diaria' THEN RETURN NULL; END IF;");
    });

    test('quien valida: el admin, o el editor con «Valida» de esa subdirección/gerencia; nunca una cuenta de baja', () => {
        const f = sql.slice(sql.indexOf('FUNCTION public.seguimiento_validadores_de'), sql.indexOf('REVOKE ALL ON FUNCTION public.seguimiento_validadores_de'));
        expect(f).toContain("a.rol = 'admin'");
        expect(f).toContain("a.rol = 'editor' AND a.puede_validar");
        expect(f).toContain('a.subdireccion = p_subdireccion');
        expect(f).toContain("public.seguimiento_estado_cuenta(a.email) <> 'baja'");
        expect(sql).toContain('REVOKE ALL ON FUNCTION public.seguimiento_validadores_de(text, text) FROM public, anon, authenticated;');
    });

    test('sale en ese momento (pg_net) y, si no, con el reloj; la función recibe la tarea', () => {
        expect(sql).toContain('PERFORM net.http_post(');
        expect(sql).toContain("/functions/v1/agenda-alertas");
        expect(sql).toMatch(/enviado_por text, tarea_id uuid, datos jsonb\)/);
        expect(sql).toContain("CHECK (tipo IN ('dia_antes', 'mismo_dia', 'hora_antes', 'manual', 'prueba', 'seg_entrega'))");
        // El historial de la Agenda no se llena con avisos de Seguimiento.
        expect(sql).toContain("WHERE e.tipo NOT IN ('prueba', 'seg_entrega')");
    });
});

describe('la función y la app dicen lo mismo', () => {
    const ts = leer('supabase/functions/agenda-alertas/index.ts');
    const app = leer('js/seguimiento.js');
    test('el texto del aviso', () => {
        for (const trozo of [
            'const lineas = [`De acuerdo con la tarea «${d.titulo || folio}», ${quien} informa que ya se le dio cumplimiento.`];',
            "lineas.push(n ? `📎 ${n} ${n === 1 ? 'archivo' : 'archivos'} de evidencia` : '📎 Sin archivos de evidencia');",
            "lineas.push('Revísala para validarla o regresarla con observaciones.');",
            'titulo: `📦 ${folio} · lista para validar`',
        ]) {
            expect(ts).toContain(trozo);
            expect(app).toContain(trozo);
        }
        expect(ts).toContain("if (f.tipo === 'seg_entrega') return avisoEntrega(f.datos || {}, f.tarea_id || null, ahora.fecha);");
        expect(ts).toContain('url: `?seg_tarea=${tareaId}#seguimiento`');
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
        const clients = { matchAll: async () => ventanas, openWindow: async (u) => { abiertas.push(u); }, claim: async () => { } };
        const importScripts = (f) => { new Function('self', leer(f.split('?')[0]))(self); };
        new Function('self', 'clients', 'importScripts', leer('sw.js'))(self, clients, importScripts);
        const disparar = async (tipo, ev) => { let p; ev.waitUntil = x => { p = x; }; oyentes[tipo](ev); await p; };
        return { self, mostradas, ventanas, abiertas, disparar };
    }
    const aviso = {
        v: 2, tipo: 'seg_entrega', titulo: '📦 SSO-003 · lista para validar', cuerpo: 'De acuerdo con la tarea «Bacheo»…', tag: 'seg-t1',
        insistente: true, url: '?seg_tarea=t1#seguimiento', accion: 'Revisar y validar', tarea: 't1',
        sesion: { siglas: 'SSO-003', nombre: 'Bacheo', color: '#2563eb', fecha: '2026-12-08', etiqueta: 'POR VALIDAR', marca: 'AIFA · SEGUIMIENTO', icono: 'validar', area: 'SSO',
            bloques: [{ ico: 'persona', txt: 'Luis García' }, { ico: 'calendario', txt: 'Vence 20 dic' }, { ico: 'clip', txt: '2 evidencias' }] },
    };

    test('muestra «Revisar y validar» y se queda en pantalla', async () => {
        const sw = cargarSW();
        await sw.disparar('push', { data: { json: () => aviso } });
        const [titulo, o] = sw.mostradas[0];
        expect(titulo).toBe(aviso.titulo);
        expect(o.actions).toEqual([{ action: 'ver', title: 'Revisar y validar' }]);
        expect(o.requireInteraction).toBe(true);
        expect(o.data).toEqual({ url: '?seg_tarea=t1#seguimiento', gcal: '', sesion: null, tarea: 't1' });
    });

    test('tocarlo abre la tarea (o, con la app abierta, le avisa a Seguimiento)', async () => {
        const sw = cargarSW();
        const notification = { data: { url: '?seg_tarea=t1#seguimiento', gcal: '', sesion: null, tarea: 't1' }, close: jest.fn() };
        await sw.disparar('notificationclick', { notification, action: '' });
        expect(sw.abiertas).toEqual(['https://aifa.test/app/?seg_tarea=t1#seguimiento']);
        const mensajes = [];
        sw.ventanas.push({ url: 'https://aifa.test/app/#inicio', focus: jest.fn(async () => { }), postMessage: m => mensajes.push(m) });
        await sw.disparar('notificationclick', { notification, action: 'ver' });
        expect(mensajes).toEqual([{ tipo: 'aifa-abrir-tarea', url: 'https://aifa.test/app/?seg_tarea=t1#seguimiento', tarea: 't1' }]);
    });

    test('el arte acepta la marca y los tres datos de Seguimiento', () => {
        const self = {};
        new Function('self', leer('js/notif-arte.js'))(self);
        const llamadas = [];
        const ctx = new Proxy({}, {
            get: (o, k) => (k in o ? o[k] : (k === 'measureText' ? (t) => ({ width: String(t).length * 10 }) : k === 'createLinearGradient' ? () => ({ addColorStop() { } } ) : (...a) => { llamadas.push([k, ...a]); })),
            set: (o, k, v) => { o[k] = v; return true; },
        });
        self.AifaNotifArte.dibujarPortada(ctx, 1024, 512, aviso);
        const textos = llamadas.filter(l => l[0] === 'fillText').map(l => l[1]);
        expect(textos).toContain('AIFA · SEGUIMIENTO');
        expect(textos).toContain('POR VALIDAR');
        expect(textos).toEqual(expect.arrayContaining(['Luis García', 'Vence 20 dic', '2 evidencias']));
        llamadas.length = 0;
        self.AifaNotifArte.dibujarIcono(ctx, 192, aviso.sesion);
        expect(llamadas.filter(l => l[0] === 'fillText').map(l => l[1])).toEqual(['SSO']);
    });
});
