/**
 * @jest-environment jsdom
 *
 * Agenda privada (Dirección): sólo la ve quien su dueño autoriza; la base lo
 * exige (db/agenda_privada.sql) y la página no deja rastro de nada más.
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const esperar = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 20)); };
const hoyISO = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const masDias = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

describe('la base', () => {
    const sql = leer('db/agenda_privada.sql');
    test('las tareas sólo las ven los miembros (ni el superadministrador si no es miembro)', () => {
        expect(sql).toMatch(/CREATE POLICY "agpriv_tareas_ver"[^;]*USING \(public\._agpriv_rol\(agenda_id\) IS NOT NULL\);/);
        expect(sql).toContain('REVOKE ALL ON public.agpriv_agendas, public.agpriv_miembros, public.agpriv_tareas, public.agpriv_bitacora FROM anon, authenticated, public;');
        // Miembros y agendas no se escriben directo: sólo con las funciones que revisan al dueño.
        expect(sql).toContain('GRANT SELECT ON public.agpriv_agendas, public.agpriv_miembros, public.agpriv_bitacora TO authenticated;');
    });
    test('un IF con NULL no deja pasar a quien no es dueño', () => {
        expect(sql).not.toMatch(/IF NOT \(public\._agpriv_rol/);
        // Ni el superadministrador se mete: sólo nombra dueño si ya no hay uno activo.
        expect(sql).toContain("AND NOT coalesce(public.agpriv_soy_superadmin() AND p_rol = 'dueno' AND public._agpriv_sin_dueno(p_agenda), false) THEN");
    });
    test('no deja rastro en el Historial de Cambios que ven los administradores', () => {
        const A = require('../js/audit-supabase');
        ['agpriv_tareas', 'agpriv_miembros', 'agpriv_agendas'].forEach(t => expect(A.seAudita(t)).toBe(false));
        expect(A.seAudita('demoras')).toBe(true);
        // En su bitácora, el superadministrador no ve los títulos de lo borrado.
        expect(sql).toContain("(accion <> 'borro' AND public.agpriv_soy_superadmin())");
    });
    test('quién capturó lo pone la base, y la agenda de una tarea no se cambia', () => {
        expect(sql).toContain('NEW.creado_por_email := public._agpriv_yo();');
        expect(sql).toContain('NEW.agenda_id        := OLD.agenda_id;');
    });
});

describe('capturar escribiendo', () => {
    let P;
    beforeAll(() => { document.body.innerHTML = ''; new Function(leer('js/agenda-privada.js'))(); P = window.AgendaPrivada; });
    test.each([
        ['10:30 Junta con SENEAM', { hora: '10:30', hora_fin: null, titulo: 'Junta con SENEAM', prioridad: 'normal' }],
        ['9 a 11am Revisión de pista', { hora: '09:00', hora_fin: '11:00', titulo: 'Revisión de pista' }],
        ['4pm Llamar al Director', { hora: '16:00', titulo: 'Llamar al Director' }],
        ['a las 17:15 Firma', { hora: '17:15', titulo: 'Firma' }],
        ['! Firmar el oficio', { hora: null, titulo: 'Firmar el oficio', prioridad: 'alta' }],
        ['3 informes para el lunes', { hora: null, titulo: '3 informes para el lunes' }],
        ['25:00 algo', { hora: null, titulo: '25:00 algo' }],
    ])('«%s»', (txt, esperado) => { expect(P.parseCaptura(txt)).toMatchObject(esperado); });
});

/* ---------- En la página ---------- */
function baseFalsa(db, cuenta) {
    const llamadas = [];
    const correr = q => {
        llamadas.push(q);
        const filas = db[q.tabla] || (db[q.tabla] = []);
        let hits = filas.filter(r => q.f.every(fn => fn(r)));
        if (q.op === 'insert') { const n = Object.assign({ id: 'n' + Math.random().toString(36).slice(2), estado: 'pendiente', prioridad: 'normal', creado_por: cuenta.nombre }, q.datos); filas.push(n); return { data: Object.assign({}, n), error: null }; }
        if (q.op === 'update') hits.forEach(r => Object.assign(r, q.datos));
        if (q.op === 'delete') { db[q.tabla] = filas.filter(r => !hits.includes(r)); }
        hits = JSON.parse(JSON.stringify(hits));
        return { data: q.uno ? hits[0] || null : hits, error: null };
    };
    return {
        llamadas,
        rpc: async (f, a) => {
            llamadas.push({ rpc: f, a });
            if (f === 'agpriv_mis_agendas') return { data: cuenta.agendas, error: null };
            return { data: null, error: null };
        },
        from(tabla) {
            const q = { tabla, op: 'select', f: [], uno: false };
            const api = {
                select: () => api, order: () => api, limit: () => api,
                eq(c, v) { q.f.push(r => r[c] === v); return api; }, neq(c, v) { q.f.push(r => r[c] !== v); return api; },
                gte(c, v) { q.f.push(r => r[c] >= v); return api; }, lte(c, v) { q.f.push(r => r[c] <= v); return api; }, lt(c, v) { q.f.push(r => r[c] < v); return api; },
                in(c, v) { q.f.push(r => v.includes(r[c])); return api; },
                insert(d) { q.op = 'insert'; q.datos = d; return api; }, update(d) { q.op = 'update'; q.datos = d; return api; }, delete() { q.op = 'delete'; return api; },
                single() { q.uno = true; return api; }, maybeSingle() { q.uno = true; return api; },
                then: (ok, mal) => Promise.resolve(correr(q)).then(ok, mal),
            };
            return api;
        },
        auth: {
            getSession: async () => ({ data: { session: cuenta.email ? { user: { email: cuenta.email } } : null } }),
            onAuthStateChange(fn) { cuenta.alCambiar = fn; },
        },
    };
}

function montar(cuenta, tareas) {
    // Cada prueba vuelve a cargar el módulo: el anterior se apaga (como al cerrar sesión).
    if (window.AgendaPrivada) window.AgendaPrivada.detener();
    delete window.AgendaPrivada;
    document.body.innerHTML = `
        <div id="ag-today-bar" class="ag-today-bar"><div class="ag-tb-inner"><div class="ag-tb-day-block"></div><span class="ag-tb-hint">Ver agenda</span></div></div>
        <a class="menu-item" id="menu-agenda-privada" data-section="agenda-privada" style="display:none" aria-hidden="true">Agenda privada</a>
        <main><div id="agenda-section" class="content-section"></div></main>`;
    const db = { agpriv_tareas: tareas || [] };
    const sb = baseFalsa(db, cuenta);
    window.supabaseClient = sb;
    window.showSection = jest.fn(key => {
        document.querySelectorAll('.content-section').forEach(s => s.classList.remove('active'));
        const s = document.getElementById(key + '-section');
        if (s) s.classList.add('active');
    });
    new Function(leer('js/agenda-privada.js'))();
    return { db, sb };
}
const AG = { id: 'ag1', nombre: 'Agenda del Director', rol: 'captura', dueno: 'El Jefe' };

describe('quien no tiene acceso', () => {
    test('no ve el enlace, ni nada en la barra, ni se piden tareas', async () => {
        const { sb } = montar({ email: 'otro@x.mx', agendas: { superadmin: false, agendas: [] } });
        await esperar(4);
        expect(document.getElementById('menu-agenda-privada').style.display).toBe('none');
        expect(document.getElementById('agp-barra')).toBeNull();
        expect(sb.llamadas.some(q => q.tabla === 'agpriv_tareas')).toBe(false);
    });
    test('sin sesión, ni siquiera pregunta', async () => {
        const { sb } = montar({ email: '', agendas: null });
        await esperar(4);
        expect(sb.llamadas.some(q => q.rpc === 'agpriv_mis_agendas')).toBe(false);
    });
});

describe('quien captura', () => {
    let db, cuenta;
    const raizTxt = () => document.getElementById('agp-root').textContent;
    beforeAll(async () => {
        cuenta = { email: 'asis@x.mx', nombre: 'La Asistente', agendas: { superadmin: false, agendas: [AG] } };
        ({ db } = montar(cuenta, [
            { id: 't1', agenda_id: 'ag1', fecha: hoyISO(), hora: '23:59:00', titulo: 'Cena de trabajo', estado: 'pendiente', prioridad: 'normal' },
            { id: 't2', agenda_id: 'ag1', fecha: masDias(-2), hora: null, titulo: 'Revisar presupuesto', estado: 'pendiente', prioridad: 'alta' },
            { id: 't3', agenda_id: 'ag1', fecha: masDias(1), hora: '09:00:00', titulo: 'Recorrido', estado: 'pendiente', prioridad: 'normal' },
            { id: 'x9', agenda_id: 'otra', fecha: hoyISO(), hora: '08:00:00', titulo: 'De otra agenda', estado: 'pendiente', prioridad: 'normal' },
        ]));
        await esperar(4);
    });

    test('ve el enlace y, en el inicio, lo de hoy y mañana en su renglón, abajo del de comités', () => {
        expect(document.getElementById('menu-agenda-privada').style.display).toBe('');
        const b = document.getElementById('agp-barra');
        expect(b).not.toBeNull();
        expect(b.previousElementSibling.id).toBe('ag-today-bar');
        // Fuera de la barra de comités: ahí «.ag-today-bar *» pisaba el color y el texto no se leía.
        expect(b.closest('.ag-today-bar')).toBeNull();
        const [hoyB, mananaB] = b.querySelectorAll('.agp-b-dia');
        expect(hoyB.textContent).toContain('HOY');
        expect(hoyB.textContent).toContain('23:59Cena de trabajo');
        expect(mananaB.textContent).toContain('MAÑANA');
        expect(mananaB.textContent).toContain('09:00Recorrido');
        expect(b.textContent).not.toContain('De otra agenda');
        expect(b.querySelector('.agp-b-nom').textContent).toContain('CalendarioVer calendario');
    });

    test('el ojo oculta las tareas (ni el título queda en la página) y sólo recuerda el sí o no', () => {
        const ojo = () => document.querySelector('#agp-barra [data-agb="ocultar"]');
        ojo().click();
        expect(document.getElementById('agp-barra').innerHTML).not.toContain('Cena');
        expect(document.getElementById('agp-barra').textContent).toContain('1 pendiente');
        expect(Object.assign({}, localStorage)).toEqual({ 'agp-ocultar': '1' });
        ojo().click();
        expect(document.getElementById('agp-barra').textContent).toContain('Cena de trabajo');
        expect(localStorage).toHaveLength(0);
    });

    test('desde la barra abre el día de hoy, con lo pendiente de días anteriores', async () => {
        document.querySelector('#agp-barra [data-agb="ver"]').click();
        await esperar(4);
        expect(raizTxt()).toContain('Cena de trabajo');
        expect(raizTxt()).toContain('1 pendiente de días anteriores');
        expect(raizTxt()).toContain('Revisar presupuesto');
        expect(raizTxt()).not.toContain('De otra agenda');
    });

    test('captura escribiendo: «10:30 Junta…» queda a esa hora y en ese día', async () => {
        const i = document.getElementById('agp-captura');
        i.value = '10:30 Junta con SENEAM';
        document.getElementById('agp-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await esperar(4);
        const nueva = db.agpriv_tareas.find(t => t.titulo === 'Junta con SENEAM');
        expect(nueva).toMatchObject({ agenda_id: 'ag1', fecha: hoyISO(), hora: '10:30' });
        expect(raizTxt()).toContain('Junta con SENEAM');
        expect(document.getElementById('agp-captura').value).toBe('');
        // Y el inicio queda al día sin esperar.
        expect(document.getElementById('agp-barra').textContent).toContain('Junta con SENEAM');
    });

    test('palomear la marca como hecha; «Pasar a hoy» mueve la atrasada', async () => {
        document.querySelector('[data-id="t1"] [data-agp="hecha"]').click();
        await esperar(4);
        expect(db.agpriv_tareas.find(t => t.id === 't1').estado).toBe('hecha');
        document.querySelector('[data-id="t2"] [data-agp="a-hoy"]').click();
        await esperar(4);
        expect(db.agpriv_tareas.find(t => t.id === 't2').fecha).toBe(hoyISO());
    });

    test('editar: se abre con sus datos y guarda', async () => {
        document.querySelector('[data-id="t2"] [data-agp="editar"]').click();
        await esperar(2);
        const f = document.getElementById('agp-ed');
        expect(f.elements.titulo.value).toBe('Revisar presupuesto');
        f.elements.lugar.value = 'Sala 2';
        f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await esperar(4);
        expect(db.agpriv_tareas.find(t => t.id === 't2').lugar).toBe('Sala 2');
    });

    test('la ventana de edición: estado en botones, hora escrita como sea y la duración se conserva', async () => {
        document.querySelector('[data-id="t2"] [data-agp="editar"]').click();
        await esperar(2);
        const f = document.getElementById('agp-ed');
        expect(f.querySelector('select, input[type="date"], input[type="time"]')).toBeNull();   // nada del navegador
        const [ini, fin] = [f.elements.hora, f.elements.hora_fin];
        const escribir = (c, t) => { c.focus(); c.value = t; c.blur(); };
        escribir(ini, '10');
        expect(ini.value).toBe('10:00');
        fin.focus();
        // La lista del fin dice cuánto dura, desde la hora de inicio.
        const op = [...document.querySelectorAll('.agp-pop [data-elige]')].find(b => b.dataset.elige === '11:30');
        expect(op.textContent).toContain('1.5 h');
        op.click();
        expect(fin.value).toBe('11:30');
        escribir(ini, '4pm');
        expect([ini.value, fin.value]).toEqual(['16:00', '17:30']);
        // Una hora imposible no se guarda.
        escribir(ini, '99');
        const enviar = () => f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        enviar();
        await esperar(2);
        expect(document.getElementById('agp-ed')).not.toBeNull();
        escribir(ini, '1600');
        // El día se elige en el calendario propio.
        document.querySelector('[data-fecha-de="agp-ed-fecha"]').click();
        document.querySelector('.agp-pop.is-fecha [data-elige="' + masDias(1) + '"]').click();
        expect(document.querySelector('.agp-pop')).toBeNull();
        f.querySelector('[name="estado"][value="cancelada"]').checked = true;
        enviar();
        await esperar(4);
        expect(db.agpriv_tareas.find(t => t.id === 't2')).toMatchObject({ fecha: masDias(1), hora: '16:00', estado: 'cancelada' });
        Object.assign(db.agpriv_tareas.find(t => t.id === 't2'), { fecha: hoyISO(), hora: null, hora_fin: null, estado: 'pendiente' });
    });

    test('semana y mes', async () => {
        document.querySelector('[data-agp="vista"][data-v="semana"]').click();
        await esperar(3);
        expect(document.querySelectorAll('.agp-sd')).toHaveLength(7);
        // Un día sin nada se ve libre, no con un guion; sólo se agrega en los que aún no pasan.
        expect(document.querySelector('.agp-semana').textContent).not.toContain('—');
        expect(document.querySelectorAll('.agp-sd.is-paso button.agp-libre')).toHaveLength(0);
        document.querySelector('[data-agp="sig"]').click();
        await esperar(3);
        const libre = [...document.querySelectorAll('button.agp-libre')].pop();
        expect(libre.textContent).toContain('Día libre');
        libre.click();
        expect(document.getElementById('agp-captura-dia').value).toBe(libre.dataset.f);
        expect(document.activeElement.id).toBe('agp-captura');
        document.querySelector('[data-agp="vista"][data-v="mes"]').click();
        await esperar(3);
        // Semanas completas, sólo las que el mes necesita; cada tarea se abre desde ahí.
        const celdas = document.querySelectorAll('.agp-mc');
        expect(celdas.length % 7).toBe(0);
        expect(celdas.length).toBeGreaterThanOrEqual(28);
        expect(document.querySelectorAll('.agp-mc:not(.is-fuera)').length).toBeGreaterThanOrEqual(28);
    });

    test('cada tipo con su color: se deduce de lo escrito y al editar se puede cambiar', async () => {
        document.querySelector('[data-agp="hoy"]').click();
        document.querySelector('[data-agp="vista"][data-v="dia"]').click();
        await esperar(4);
        const ficha = () => document.querySelector('article[data-id="t2"]');   // «Revisar presupuesto»
        expect(ficha().className).toContain('t-documento');
        ficha().querySelector('[data-agp="editar"]').click();
        await esperar(2);
        const f = document.getElementById('agp-ed');
        f.querySelector('[name="tipo"][value="junta"]').checked = true;
        f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await esperar(4);
        expect(db.agpriv_tareas.find(t => t.id === 't2').tipo).toBe('junta');
        expect(ficha().className).toContain('t-junta');
    });

    test('quien captura no ve el botón de acceso ni el de cambiar el nombre', () => {
        expect(document.querySelector('[data-agp="acceso"]')).toBeNull();
        expect(document.querySelector('[data-agp="renombrar"]')).toBeNull();
    });

    test('al cerrar sesión se borra todo: pantalla, barra y enlace', async () => {
        cuenta.alCambiar('SIGNED_OUT', null);
        await esperar(2);
        expect(document.getElementById('agp-root').textContent).toBe('');
        expect(document.getElementById('agp-barra')).toBeNull();
        expect(document.getElementById('menu-agenda-privada').style.display).toBe('none');
    });
});

describe('el dueño', () => {
    test('cambia el nombre de la agenda ya creada, y se ve igual en el inicio', async () => {
        const otra = Object.assign({}, AG, { id: 'ag2', nombre: 'Otra agenda', rol: 'captura' });
        const { sb } = montar({ email: 'jefe@x.mx', agendas: { superadmin: false, agendas: [Object.assign({}, AG, { rol: 'dueno' }), otra] } }, []);
        await esperar(4);
        window.AgendaPrivada.abrir();
        await esperar(4);
        document.querySelector('[data-agp="renombrar"]').click();
        const f = document.getElementById('agp-renombrar');
        expect(f.elements.nombre.value).toBe('Agenda del Director');
        const enviar = () => f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        f.elements.nombre.value = '   ';
        enviar();
        await esperar(2);
        expect(sb.llamadas.some(q => q.rpc === 'agpriv_renombrar')).toBe(false);
        f.elements.nombre.value = '  Agenda de <b>Operación</b> ';
        enviar();
        await esperar(4);
        expect(sb.llamadas.find(q => q.rpc === 'agpriv_renombrar').a).toEqual({ p_agenda: 'ag1', p_nombre: 'Agenda de <b>Operación</b>' });
        expect(document.getElementById('agp-modal')).toBeNull();
        expect(document.getElementById('agp-agenda').selectedOptions[0].textContent).toBe('Agenda de <b>Operación</b>');
        expect(document.querySelector('#agp-agenda b')).toBeNull();
    });
});

describe('quien sólo consulta y el superadministrador', () => {
    test('sólo consulta: ve, pero no hay captura y no puede palomear', async () => {
        montar({ email: 'lee@x.mx', agendas: { superadmin: false, agendas: [Object.assign({}, AG, { rol: 'consulta' })] } },
            [{ id: 't1', agenda_id: 'ag1', fecha: hoyISO(), hora: null, titulo: 'Visita', estado: 'pendiente', prioridad: 'normal' }]);
        await esperar(4);
        expect(document.querySelector('#agp-barra [data-agb="agregar"]')).toBeNull();
        window.AgendaPrivada.abrir();
        await esperar(4);
        expect(document.getElementById('agp-captura')).toBeNull();
        expect(document.querySelector('[data-id="t1"] [data-agp="hecha"]').disabled).toBe(true);
    });
    test('superadministrador que no es miembro: administra el acceso, no ve el contenido', async () => {
        const { sb } = montar({ email: 'super@x.mx', agendas: { superadmin: true, agendas: [Object.assign({}, AG, { rol: null })] } },
            [{ id: 't1', agenda_id: 'ag1', fecha: hoyISO(), hora: null, titulo: 'Secreto', estado: 'pendiente', prioridad: 'normal' }]);
        await esperar(4);
        expect(document.getElementById('menu-agenda-privada').style.display).toBe('');
        expect(document.getElementById('agp-barra')).toBeNull();
        window.AgendaPrivada.abrir();
        await esperar(4);
        const txt = document.getElementById('agp-root').textContent;
        expect(txt).toContain('Administras el acceso');
        expect(txt).not.toContain('Secreto');
        expect(sb.llamadas.some(q => q.tabla === 'agpriv_tareas')).toBe(false);
        expect(document.querySelector('[data-agp="nueva-agenda"]')).not.toBeNull();
    });
    test('en Acceso, el superadministrador mira quién entra pero no puede meter a nadie', async () => {
        document.querySelector('#agp-root [data-agp="acceso"]').click();
        await esperar(4);
        const m = document.getElementById('agp-modal');
        expect(m.textContent).toContain('Sólo su dueño deja entrar a más personas');
        expect(document.getElementById('agp-busca')).toBeNull();
    });
});
