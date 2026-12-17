/**
 * @jest-environment jsdom
 *
 * Modo junta (los pendientes uno por uno, a toda la pantalla) y el resumen de las
 * 8:00 (js/seguimiento-junta.js, db/seguimiento_resumen_diario.sql).
 */
const fs = require('fs');
const path = require('path');
const C = require('../js/seguimiento-core');
const J = require('../js/seguimiento-junta');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');
const HOY = '2026-12-17';
const base = o => Object.assign({ estatus: 'pendiente', aviso_dias: 7, subdireccion: 'SSO', checklist: [], corresponsables: [], evidencias: [] }, o);

describe('qué se revisa y en qué orden', () => {
    const lista = [
        base({ id: 'lejos', titulo: 'Lejos', fecha_limite: '2027-03-01' }),
        base({ id: 'sin', titulo: 'Sin fecha' }),
        base({ id: 'prox', titulo: 'Próxima', fecha_limite: '2026-12-20' }),
        base({ id: 'hoy', titulo: 'Hoy', fecha_limite: HOY }),
        base({ id: 'det', titulo: 'Detenida', fecha_limite: '2027-02-01', estatus: 'detenida' }),
        base({ id: 'val', titulo: 'Entregada', fecha_limite: '2026-12-01', estatus: 'por_validar' }),
        base({ id: 'v2', titulo: 'Vencida 2', fecha_limite: '2026-12-15', subdireccion: 'SSA' }),
        base({ id: 'v1', titulo: 'Vencida 1', fecha_limite: '2026-12-10' }),
        base({ id: 'ok', titulo: 'Ya', fecha_limite: '2026-12-10', estatus: 'completada' }),
        base({ id: 'no', titulo: 'No', fecha_limite: '2026-12-10', estatus: 'cancelada' }),
    ];
    const ids = o => J.armarCola(C, lista, HOY, o).map(t => t.id);
    test('vencidas, por validar, incompletas o detenidas y próximas; las cerradas no', () => {
        expect(ids()).toEqual(['v1', 'v2', 'val', 'det', 'hoy', 'prox']);
    });
    test('por subdirección, y si se pide, también las que van a tiempo', () => {
        expect(ids({ subdireccion: 'SSA' })).toEqual(['v2']);
        expect(ids({ todas: true }).slice(-2)).toEqual(['lejos', 'sin']);
    });
    test('las cuentas de la portada', () => {
        expect(J.contarGrupos(C, lista, HOY)).toEqual({ vencida: 2, por_validar: 1, detenida: 1, proxima: 2, resto: 2, revisar: 6, total: 8 });
    });
    test('el resumen dicho en palabras', () => {
        expect(J.textoResumen({ validada: 4, regresada: 2, fecha: 2 })).toBe('8 revisadas: 4 validadas, 2 regresadas y 2 con nueva fecha');
        expect(J.textoResumen({ terminada: 1 })).toBe('1 revisada: 1 terminada');
        expect(J.textoResumen({})).toBe('No se revisó ninguna tarea');
        expect(J.duracion(70)).toBe('1 min');
        expect(J.duracion(3900)).toBe('1 h 05 min');
    });
});

describe('tus pendientes de hoy', () => {
    const soyYo = n => n === 'Ana Demo';
    const de = (tareas, jefe) => {
        const r = J.pendientesDeHoy(C, tareas, HOY, { soyYo, meToca: t => t.id === 'val', jefe });
        return { mias: r.mias.map(x => x.t.id), validar: r.validar.map(t => t.id), area: r.area.map(x => x.t.id) };
    };
    const tareas = [
        base({ id: 'mia', responsable: 'Ana Demo', fecha_limite: HOY }),
        base({ id: 'tarde', responsable: 'Ana Demo', fecha_limite: '2026-12-01' }),
        base({ id: 'futura', responsable: 'Ana Demo', fecha_limite: '2026-12-30' }),
        base({ id: 'otra', responsable: 'Luis Demo', fecha_limite: '2026-12-10' }),
        base({ id: 'val', responsable: 'Luis Demo', fecha_limite: '2026-12-10', estatus: 'por_validar' }),
        base({ id: 'ya_entregue', responsable: 'Luis Demo', corresponsables: [{ responsable: 'Ana Demo' }], fecha_limite: '2026-12-10',
            checklist: [{ id: 'a', texto: 'x', hecho: true, resp: ['Ana Demo'] }, { id: 'b', texto: 'y', hecho: false, resp: ['Luis Demo'] }] }),
        base({ id: 'mi_parte', responsable: 'Luis Demo', corresponsables: [{ responsable: 'Ana Demo' }], fecha_limite: '2026-12-30',
            checklist: [{ id: 'a', texto: 'x', hecho: false, resp: ['Ana Demo'], fecha: '2026-12-16' }] }),
    ];
    test('lo mío vencido o de hoy (con subtareas, sólo mi parte) y lo que espera mi validación', () => {
        expect(de(tareas, false)).toEqual({ mias: ['tarde', 'mi_parte', 'mia'], validar: ['val'], area: [] });
    });
    test('quien encabeza ve además lo de su área, sin repetir lo suyo', () => {
        expect(de(tareas, true).area).toEqual(['otra', 'ya_entregue']);
    });
});

/* ---------- En la página ---------- */
function baseFalsa(db, rol, correo) {
    let n = 100;
    const correr = q => {
        const filas = db[q.tabla] || (db[q.tabla] = []);
        const hits = filas.filter(r => q.filtros.every(([c, v]) => r[c] === v));
        if (q.op === 'insert') { const x = Object.assign({ id: 'n' + (++n), folio: n }, q.datos); filas.push(x); return { data: Object.assign({}, x), error: null }; }
        if (q.op === 'update') hits.forEach(r => Object.assign(r, q.datos));
        const data = hits.map(r => Object.assign({}, r));
        return { data: q.uno ? data[0] || null : data, error: null };
    };
    const canal = { on: () => canal, subscribe: () => canal };
    return {
        rpc: async () => ({ data: rol, error: null }),
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [], uno: false };
            const api = {
                select: () => api, order: () => api, limit: () => api, eq(c, v) { q.filtros.push([c, v]); return api; },
                insert(d) { q.op = 'insert'; q.datos = d; return api; }, update(d) { q.op = 'update'; q.datos = d; return api; },
                single() { q.uno = true; return api; }, maybeSingle() { q.uno = true; return api; },
                then: (ok, mal) => Promise.resolve(correr(q)).then(ok, mal),
            };
            return api;
        },
        channel: () => canal, removeChannel() {},
        auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: { user: { email: correo, user_metadata: {} } } } }) },
        storage: { from: () => ({}) },
    };
}
const esperar = async (k = 8) => { for (let i = 0; i < k; i++) await new Promise(r => setTimeout(r, 20)); };
const enDias = n => C.sumarDias(C.hoyISO(), n);
const tarea = o => base(Object.assign({ folio: 1, tipo: 'orden', prioridad: 'normal', recurrencia: 'ninguna', etiquetas: [], entregada_en: null, entregada_por: null,
    validada_en: null, validada_por: null, incompleta_nota: null }, o));
async function abrirComo(rol, nombre, tareas) {
    const correo = rol + '@prueba.mx';
    document.body.innerHTML = '<nav><a href="#" id="menu-seguimiento" style="display:none;">Seguimiento</a></nav><main><div id="coord-auditoria-section" class="content-section"></div></main>';
    const db = { seguimiento_acceso: [{ email: correo, nombre, rol }], seguimiento_tareas: tareas, seguimiento_comentarios: [], seguimiento_actividad: [], agenda_2026: [] };
    window.supabaseClient = baseFalsa(db, rol, correo);
    sessionStorage.setItem('user_fullname', nombre);
    window.showSection = jest.fn();
    new Function(leer('js/seguimiento-junta.js'))();
    new Function(leer('js/seguimiento.js'))();
    await esperar();
    document.getElementById('seguimiento-section').classList.add('active');
    await esperar();
    return db;
}
const jt = sel => document.querySelector('#seg-junta ' + sel);
const toca = async k => { jt('[data-j="' + k + '"]').click(); await esperar(4); };
const tecla = k => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
const titulo = () => jt('.segj-tarea h2').textContent;

describe('en la página', () => {
    let db;
    const de = id => db.seguimiento_tareas.find(t => t.id === id);
    beforeAll(async () => {
        db = await abrirComo('admin', 'Directora Demo', [
            tarea({ id: 'a', folio: 1, titulo: 'Vencida <b>uno</b>', fecha_limite: enDias(-6), responsable: 'Ana Demo' }),
            tarea({ id: 'b', folio: 2, titulo: 'Vencida dos', fecha_limite: enDias(-2), responsable: 'Luis Demo' }),
            tarea({ id: 'c', folio: 3, titulo: 'Entregada', fecha_limite: enDias(-1), estatus: 'por_validar', entregada_en: new Date().toISOString(), entregada_por: 'Luis Demo', responsable: 'Luis Demo' }),
            tarea({ id: 'd', folio: 4, titulo: 'Próxima', fecha_limite: enDias(3), subdireccion: 'SSA' }),
        ]);
    });
    test('la portada: toda la Dirección y cada subdirección con lo suyo', () => {
        document.getElementById('seg-btn-junta').click();
        expect(document.getElementById('seg-junta').hidden).toBe(false);
        const areas = [...document.querySelectorAll('.segj-area')].map(b => [b.dataset.sd, b.querySelector('.segj-area-n b').textContent]);
        expect(areas).toEqual([['', '4'], ['SSO', '3'], ['SSA', '1']]);
        expect(jt('.segj-sin').textContent).toContain('Servicios Conexos');
    });
    test('abre la más atrasada, con el título tal cual (sin interpretar HTML)', async () => {
        jt('[data-sd="SSO"]').click();
        expect(titulo()).toBe('Vencida <b>uno</b>');
        expect(jt('.segj-plazo b').textContent).toBe('6 días de atraso');
        expect(jt('.segj-cuenta b').textContent).toBe('Tarea 1 de 3');
    });
    test('cambiar la fecha se guarda, queda en la bitácora y el sello lo dice', async () => {
        tecla('f');
        const f = document.querySelector('.seg-menu-fecha');
        f.value = enDias(5);
        f.dispatchEvent(new Event('change'));
        await esperar(5);
        expect(de('a').fecha_limite).toBe(enDias(5));
        expect(db.seguimiento_actividad.some(x => x.tarea_id === 'a' && x.accion === 'cambio')).toBe(true);
        expect(jt('.segj-sello b').textContent).toBe('Nueva fecha');
        expect(jt('.segj-cuenta b').textContent).toBe('Tarea 1 de 3');   // no se reacomoda la fila
    });
    test('pasa sola a la siguiente; «Falta algo» la marca incompleta con el comentario', async () => {
        await esperar(80);
        expect(titulo()).toBe('Vencida dos');
        tecla('r');
        document.getElementById('seg-cf-campo').value = 'Falta la firma';
        document.querySelector('#seg-confirm [data-cf="si"]').click();
        await esperar(6);
        expect(de('b')).toMatchObject({ estatus: 'incompleta', incompleta_nota: 'Falta la firma' });
        expect(jt('.segj-sello').textContent).toContain('Falta la firma');
    });
    test('validar la entregada la deja terminada', async () => {
        tecla('ArrowRight');
        expect(titulo()).toBe('Entregada');
        expect([...document.querySelectorAll('.segj-acc .segj-btn > span')].map(x => x.textContent)).toEqual(['Validar', 'Regresar', 'Cambiar fecha']);
        await toca('validar');
        expect(de('c').estatus).toBe('completada');
    });
    test('al terminar, el resumen; cada tarjeta filtra y el renglón regresa a la tarea', async () => {
        await toca('fin');
        expect(jt('.segj-final-h p').textContent).toMatch(/^3 revisadas: 1 validada, 1 regresada y 1 con nueva fecha\. Duró 1 min\.$/);
        jt('.segj-cifras [data-k="regresada"]').click();
        expect([...document.querySelectorAll('.segj-lista b')].map(x => x.textContent)).toEqual(['Vencida dos']);
        jt('.segj-lista [data-id="b"]').click();
        expect(titulo()).toBe('Vencida dos');
    });
    test('si alguien más la cambia, se ve al momento; Esc cierra la junta y no lo de abajo', async () => {
        tecla('Escape');
        expect(document.getElementById('seg-junta').hidden).toBe(true);
        expect(document.documentElement.classList.contains('segj-on')).toBe(false);
        document.getElementById('seg-btn-junta').click();
        expect(jt('.segj-area.is-grande .segj-area-n b').textContent).toBe('3');
        tecla('n');   // en la junta, «N» no abre una tarea nueva
        expect(document.getElementById('seg-drawer').classList.contains('is-open')).toBe(false);
        tecla('Escape');
    });
});

describe('cada quien con su permiso', () => {
    test('quien no valida entrega (con su ventana) y no puede marcar «Falta algo»', async () => {
        const db = await abrirComo('editor', 'Ana Demo', [tarea({ id: 'a', titulo: 'Mía', fecha_limite: enDias(-1), responsable: 'Ana Demo' }),
            tarea({ id: 'b', folio: 2, titulo: 'Entregada', fecha_limite: enDias(-1), estatus: 'por_validar', responsable: 'Luis Demo' })]);
        document.getElementById('seg-btn-junta').click();
        jt('.segj-area').click();
        expect(jt('[data-j="falta"]').getAttribute('aria-disabled')).toBe('true');
        jt('[data-j="falta"]').click();
        await esperar(3);
        expect(db.seguimiento_tareas[0].estatus).toBe('pendiente');
        expect(document.getElementById('seg-confirm').hidden).toBe(true);
        jt('[data-j="entregar"]').click();
        await esperar(3);
        expect(document.querySelector('#seg-modal .seg-ent-box')).toBeTruthy();
        document.querySelector('#seg-modal [data-ent="cancelar"]').click();
        await esperar(3);
        expect(jt('.segj-sello')).toBeNull();
        tecla('ArrowRight');
        expect(jt('[data-j="validar"]').getAttribute('aria-disabled')).toBe('true');
        tecla('Escape');
    });
    test('sin tareas todavía, lo dice claro', async () => {
        await abrirComo('admin', 'Directora Demo', []);
        document.getElementById('seg-btn-junta').click();
        expect(jt('.segj-vacio h3').textContent).toBe('Todavía no hay tareas');
        tecla('Escape');
    });
});

describe('el resumen de las 8:00', () => {
    const sql = leer('db/seguimiento_resumen_diario.sql');
    const ts = leer('supabase/functions/agenda-alertas/index.ts');
    test('uno por persona y día, a las 8:00 de México, y nadie de fuera lo puede pedir', () => {
        expect(sql).toContain("'seg_resumen:' || v_hoy");
        expect(sql).toContain('ON CONFLICT (user_id, clave) DO NOTHING');
        expect(sql).toContain("cron.schedule('seguimiento-resumen-diario', '0 14 * * *'");
        expect((sql.match(/FROM PUBLIC, anon, authenticated;/g) || []).length).toBe(3);
        expect(sql).toContain("seguimiento_estado_cuenta(a.email) <> 'baja'");
    });
    test('la función lo manda con su enlace y sólo a la app instalada (como todo «seg_»)', () => {
        expect(ts).toContain("if (f.tipo === 'seg_resumen') return avisoResumen(");
        expect(ts).toContain("url: '?seg_hoy=1#seguimiento'");
        expect(ts).toContain("!f.tipo.startsWith('seg_') || !('en_app' in s) || s.en_app === true");
    });
    test('tocarlo abre la lista de hoy (con la app abierta, sin recargar)', async () => {
        const oyentes = {}, mensajes = [], mostradas = [];
        const self = { registration: { scope: 'https://aifa.test/app/', showNotification: async (t, o) => mostradas.push([t, o]) }, addEventListener: (t, fn) => { oyentes[t] = fn; }, skipWaiting() {} };
        const clients = { matchAll: async () => [{ url: 'https://aifa.test/app/#inicio', focus: async () => {}, postMessage: m => mensajes.push(m) }], claim: async () => {} };
        new Function('self', 'clients', 'importScripts', leer('sw.js'))(self, clients, () => {});
        let p;
        oyentes.push({ data: { json: () => ({ v: 2, tipo: 'seg_resumen', titulo: '📋 Tus pendientes de hoy', cuerpo: 'Te tocan 3 tareas y 1 está vencida.', url: '?seg_hoy=1#seguimiento', accion: 'Ver mis pendientes', hoy: true }) }, waitUntil: x => { p = x; } });
        await p;
        expect(mostradas[0][1].actions).toEqual([{ action: 'ver', title: 'Ver mis pendientes' }]);
        oyentes.notificationclick({ notification: { data: mostradas[0][1].data, close() {} }, action: '', waitUntil: x => { p = x; } });
        await p;
        expect(mensajes).toEqual([{ tipo: 'aifa-abrir-hoy', url: 'https://aifa.test/app/?seg_hoy=1#seguimiento' }]);
    });
});
