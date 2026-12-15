/**
 * @jest-environment jsdom
 *
 * Agenda de Comités (js/agenda.js): calendario sencillo, ficha de la sesión,
 * reagendar por el área (con motivo y sin chocar), alta corta de sesión y ayuda.
 */
const fs = require('fs');
const path = require('path');

const esperar = async (veces = 6) => { for (let i = 0; i < veces; i++) await new Promise(r => setTimeout(r, 10)); };

let db;
let cambios;
let archivos;   // lo que pasa por el almacenamiento: subidas, borrados y enlaces

function fakeSupabase() {
    function correr(q) {
        const filas = db[q.tabla] || [];
        if (db.falla && db.falla[q.tabla]) return { data: null, error: db.falla[q.tabla] };
        const coincide = r => q.filtros.every(([c, v, op]) => (op === 'in' ? v.includes(r[c]) : r[c] === v));
        if (q.op === 'delete') {
            cambios.push({ tabla: q.tabla, borrar: q.filtros });
            db[q.tabla] = filas.filter(r => !coincide(r));
            return { data: null, error: null };
        }
        if (q.op === 'update') {
            cambios.push({ tabla: q.tabla, datos: q.datos, filtros: q.filtros });
            filas.filter(coincide).forEach(r => Object.assign(r, q.datos));
            return { data: null, error: null };
        }
        if (q.op === 'insert') {
            const fila = Object.assign({ id: 'nueva-' + (filas.length + 1) }, q.datos);
            filas.push(fila);
            cambios.push({ tabla: q.tabla, insert: fila });
            return { data: q.uno ? Object.assign({}, fila) : [fila], error: null };
        }
        const data = filas.filter(coincide).map(r => Object.assign({}, r));
        return { data: q.uno ? data[0] || null : data, error: null };
    }
    return {
        from(tabla) {
            const q = { tabla, op: 'select', filtros: [], datos: null, uno: false };
            const api = {
                select() { return api; }, order() { return api; }, gte() { return api; }, lte() { return api; }, limit() { return api; },
                eq(c, v) { q.filtros.push([c, v]); return api; },
                in(c, v) { q.filtros.push([c, v, 'in']); return api; },
                delete() { q.op = 'delete'; return api; },
                update(d) { q.op = 'update'; q.datos = d; return api; },
                insert(d) { q.op = 'insert'; q.datos = d; return api; },
                single() { q.uno = true; return api; }, maybeSingle() { q.uno = true; return api; },
                then(ok, mal) { return Promise.resolve(correr(q)).then(ok, mal); },
            };
            return api;
        },
        auth: { getUser: async () => ({ data: { user: null } }) },
        storage: {
            from(bucket) {
                return {
                    async upload(ruta, f, o) { archivos.subidas.push({ bucket, ruta, nombre: f.name, o }); return { data: { path: ruta }, error: null }; },
                    async remove(rutas) { archivos.borradas.push(...rutas); return { data: null, error: null }; },
                    async createSignedUrl(ruta, seg, o) {
                        archivos.enlaces.push({ bucket, ruta, seg, o });
                        return { data: { signedUrl: 'https://firmado.test/' + ruta + (o && o.download ? '?download=' + o.download : '') }, error: null };
                    },
                };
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
const ev = codigo => window.eval(codigo);

beforeAll(async () => {
    document.body.innerHTML = `
        <div id="agenda-section" class="content-section active">
            <button id="ag-btn-nueva-reunion" style="display:none"></button>
            <ul id="ag-main-tabs"><li><button class="nav-link active" id="ag-tab-calendario"></button></li></ul>
            <select id="ag-area-select"><option value="all">Todas las áreas</option></select>
            <div id="ag-pane-calendario"></div>
        </div>`;
    db = {
        agenda_comites: [
            { id: 'c1', numero: 1, area: 'DO', acronimo: 'COYH', nombre: 'Comité de Obras y Hacienda', hora_sesion: '11:00:00', activo: true },
            { id: 'c2', numero: 2, area: 'DA', acronimo: 'CBM', nombre: 'Comité de Bienes Muebles', activo: true },
        ],
        agenda_reuniones: [
            { id: 'r1', comite_id: 'c1', area: 'DO', numero_sesion: '1ª Sesión Ordinaria 2026', fecha_sesion: '2026-12-08', hora_inicio: '11:00:00', estatus: 'Programada' },
            { id: 'r2', comite_id: 'c2', area: 'DA', numero_sesion: '4ª Sesión', fecha_sesion: '2026-12-08', hora_inicio: '11:30:00', estatus: 'Programada' },
            { id: 'r3', comite_id: 'c2', area: 'DA', numero_sesion: '5ª Sesión', fecha_sesion: '2026-12-15', hora_inicio: '10:00:00', estatus: 'Celebrada' },
        ],
        agenda_actas: [],
        agenda_acuerdos: [],
        agenda_temas: [{ id: 't1', reunion_id: 'r3', numero_punto: 1, titulo: 'Lectura del acta anterior' }],
    };
    cambios = [];
    archivos = { subidas: [], borradas: [], enlaces: [] };
    window.supabaseClient = fakeSupabase();
    window.bootstrap = { Modal: ModalFalso, Tab: { getOrCreateInstance: () => ({ show() {} }) } };
    window.logHistory = jest.fn();
    sessionStorage.setItem('user_role', 'superadmin');
    sessionStorage.setItem('user_area', '');
    const fuente = fs.readFileSync(path.join(__dirname, '..', 'js', 'agenda.js'), 'utf8');
    const s = document.createElement('script');
    s.textContent = fuente;
    document.head.appendChild(s);
    await window.agLoadCalendario();
    ev('_ag.calYear = 2026; _ag.calMonth = 11; _agCalDraw();');
});

afterEach(() => { modal()?.remove(); });

test('el mes se ve limpio: una línea por sesión, y el choque de horario se marca en el día', () => {
    const dia8 = document.getElementById('ag-cal-day-2026-12-08');
    expect([...dia8.querySelectorAll('.ag2-ses-n')].map(x => x.textContent)).toEqual(['COYH', 'CBM']);
    expect(dia8.querySelector('.ag2-alerta')).not.toBeNull();
    expect(dia8.querySelectorAll('.ag2-ses.is-choque')).toHaveLength(2);
    expect(document.getElementById('ag2-ver-choques').textContent).toContain('1 día con choque de horario');
    // Celebrada atenuada con su palomita; sin el párrafo largo de antes.
    expect(document.querySelector('#ag-cal-day-2026-12-15 .ag2-ses').classList.contains('is-cel')).toBe(true);
    expect(document.getElementById('ag-pane-calendario').textContent).not.toContain('Sesiones periódicas anuales:');
    // El detalle de choques va plegado.
    expect(document.getElementById('ag2-choques').open).toBe(false);
});

test('el filtro de área también aplica al calendario', () => {
    const sel = document.getElementById('ag-area-select');
    expect([...sel.options].map(o => o.value)).toEqual(expect.arrayContaining(['all', 'DO', 'DA']));
    sel.value = 'DO';
    ev('_agCalDraw()');
    expect(document.querySelectorAll('#ag-cal-day-2026-12-08 .ag2-ses')).toHaveLength(1);
    sel.value = 'all';
    ev('_agCalDraw()');
});

test('un administrador reagenda una sesión: nueva fecha, motivo y constancia de la anterior', async () => {
    document.querySelector('#ag-cal-day-2026-12-08 [data-ses="r1"]').click();
    expect(modal().classList.contains('show')).toBe(true);
    expect(modal().textContent).toContain('Choque de horario');
    modal().querySelector('[data-acc="reagendar"]').click();
    const fecha = document.getElementById('ag2-rg-fecha');
    fecha.value = '2026-12-10';
    fecha.dispatchEvent(new Event('change'));
    expect(document.getElementById('ag2-rg-aviso').textContent).toContain('no hay otras sesiones');
    document.getElementById('ag2-rg-motivo').value = 'Agenda del presidente';
    document.getElementById('ag2-rg-ok').click();
    await esperar();
    const upd = cambios.find(c => c.tabla === 'agenda_reuniones' && c.datos && c.datos.fecha_sesion === '2026-12-10');
    expect(upd.datos).toMatchObject({ reprogramada_de: '2026-12-08', motivo_reprogramacion: 'Agenda del presidente', estatus: 'Programada' });
    // Se mueve en el calendario, con su marca de reagendada, y la ficha lo dice.
    expect(document.querySelector('#ag-cal-day-2026-12-10 [data-ses="r1"] .fa-rotate')).not.toBeNull();
    expect(document.querySelector('#ag-cal-day-2026-12-08 [data-ses="r1"]')).toBeNull();
    expect(modal().textContent).toContain('antes era el');
    expect(modal().textContent).toContain('Agenda del presidente');
});

test('el área reagenda sola lo suyo: con motivo y sin chocar; lo de otra área sólo lo consulta', async () => {
    sessionStorage.setItem('user_role', 'lector');
    sessionStorage.setItem('user_area', 'DO');
    try {
        window.agAbrirSesion('r1');
        expect(modal().querySelector('[data-acc="celebrada"]')).not.toBeNull();
        modal().querySelector('[data-acc="reagendar"]').click();
        const fecha = document.getElementById('ag2-rg-fecha');
        const hora = document.getElementById('ag2-rg-hora');
        // Encima de la sesión de DA (8 dic 11:30): no se guarda y se proponen horas libres.
        fecha.value = '2026-12-08'; hora.value = '10:00';
        fecha.dispatchEvent(new Event('change'));
        const aviso = document.getElementById('ag2-rg-aviso');
        expect(aviso.textContent).toContain('Choca con');
        expect(aviso.querySelector('.ag2-libre')).not.toBeNull();
        expect(document.getElementById('ag2-choque-motivo')).toBeNull();      // autorizar es de administradores
        // Sin motivo no se reagenda.
        fecha.value = '2026-12-11'; hora.value = '09:00';
        fecha.dispatchEvent(new Event('change'));
        const antes = cambios.length;
        document.getElementById('ag2-rg-ok').click();
        await esperar();
        expect(cambios.length).toBe(antes);
        // Con motivo, a una hora libre: sí.
        document.getElementById('ag2-rg-motivo').value = 'Cambio de sede';
        document.getElementById('ag2-rg-ok').click();
        await esperar();
        expect(cambios.find(c => c.tabla === 'agenda_reuniones' && c.datos && c.datos.fecha_sesion === '2026-12-11'))
            .toEqual(expect.objectContaining({ datos: expect.objectContaining({ motivo_reprogramacion: 'Cambio de sede', hora_inicio: '09:00' }) }));
        // De otra área sólo consulta, y ni llamándolo directo.
        window.agAbrirSesion('r2');
        expect(modal().querySelector('[data-acc="celebrada"]')).toBeNull();
        expect(modal().querySelector('[data-acc="reagendar"]')).toBeNull();
        const n = cambios.length;
        window.agReagendar('r2');
        expect(cambios.length).toBe(n);
    } finally {
        sessionStorage.setItem('user_role', 'superadmin');
        sessionStorage.setItem('user_area', '');
    }
});

test('marcar como celebrada y cancelar con motivo, desde la ficha', async () => {
    window.agAbrirSesion('r2');
    modal().querySelector('[data-acc="cancelar"]').click();
    document.getElementById('ag2-motivo-can').value = 'Falta de quórum';
    document.getElementById('ag2-si-cancelar').click();
    await esperar();
    expect(db.agenda_reuniones.find(r => r.id === 'r2')).toMatchObject({ estatus: 'Cancelada' });
    expect(db.agenda_reuniones.find(r => r.id === 'r2').observaciones).toContain('Falta de quórum');
    modal().querySelector('[data-acc="reabrir"]').click();
    await esperar();
    modal().querySelector('[data-acc="celebrada"]').click();
    await esperar();
    expect(db.agenda_reuniones.find(r => r.id === 'r2').estatus).toBe('Celebrada');
});

test('nueva sesión: comité, fecha y listo; la hora y el nombre se sugieren solos', async () => {
    window.agNuevaSesion({ fecha: '2026-12-22' });
    const q = document.getElementById('ag2-ns-q');
    q.value = 'coyh';
    q.dispatchEvent(new Event('input'));
    const ops = modal().querySelectorAll('#ag2-ns-lista .ag2-op[data-comite]');
    expect(ops).toHaveLength(1);
    ops[0].click();
    expect(document.getElementById('ag2-ns-hora').value).toBe('11:00');
    expect(document.getElementById('ag2-ns-numero').value).toBe('2ª Sesión Ordinaria 2026');
    document.getElementById('ag2-ns-ok').click();
    await esperar();
    const ins = cambios.find(c => c.insert && c.insert.fecha_sesion === '2026-12-22');
    expect(ins.insert).toMatchObject({ comite_id: 'c1', area: 'DO', hora_inicio: '11:00', estatus: 'Programada', numero_sesion: '2ª Sesión Ordinaria 2026' });
    expect(document.querySelector('#ag-cal-day-2026-12-22 .ag2-ses')).not.toBeNull();
});

test('la ayuda explica el módulo y se puede buscar', () => {
    window.agAyuda();
    const temas = modal().querySelectorAll('.ag2-faq');
    expect(temas.length).toBeGreaterThanOrEqual(10);
    expect(modal().textContent).toContain('Eres administrador');
    const q = document.getElementById('ag2-ay-q');
    q.value = 'reagendo';
    q.dispatchEvent(new Event('input'));
    const visibles = [...temas].filter(t => !t.hidden);
    expect(visibles.map(t => t.dataset.tema)).toContain('reagendar');
    expect(visibles.length).toBeLessThan(temas.length);
});

/* ── Expediente de la sesión: acta (PDF), acuerdos y observaciones ── */
const pdf = (nombre, kb = 300) => new File([new Uint8Array(kb * 1024)], nombre, { type: nombre.endsWith('.pdf') ? 'application/pdf' : 'image/png' });
const tab = k => modal().querySelector(`.ag2-tab[data-tab="${k}"]`);

test('la ficha tiene pestañas y el expediente se ve desde la pestaña Sesión', async () => {
    window.agAbrirSesion('r3');
    await esperar();
    expect([...modal().querySelectorAll('.ag2-tab')].map(t => t.dataset.tab)).toEqual(['sesion', 'acta', 'acuerdos', 'notas']);
    expect(tab('sesion').classList.contains('is-on')).toBe(true);
    // Atajos a cada parte del expediente, y el orden del día si lo hay.
    expect([...modal().querySelectorAll('.ag2-exp-i')].map(b => b.dataset.ir)).toEqual(['acta', 'acuerdos', 'notas']);
    expect(modal().querySelector('[data-ir="acta"]').textContent).toContain('Subir PDF');
    expect(modal().querySelector('.ag2-od').textContent).toContain('Lectura del acta anterior');
    modal().querySelector('[data-ir="acta"]').click();
    expect(tab('acta').classList.contains('is-on')).toBe(true);
    expect(document.getElementById('ag2-drop')).not.toBeNull();
});

test('acta: se suben uno o varios PDF (lo que no es PDF se omite), se ven, se descargan y se eliminan', async () => {
    window.agAbrirSesion('r3', 'acta');
    await esperar();
    expect(modal().textContent).toContain('Todavía no hay acta');
    await window.eval('_agSubirActas')('r3', [pdf('Acta 5a sesion.pdf'), pdf('foto.png'), pdf('Anexo lista asistencia.pdf', 80)]);
    await esperar();
    expect(archivos.subidas.map(x => x.nombre)).toEqual(['Acta 5a sesion.pdf', 'Anexo lista asistencia.pdf']);
    archivos.subidas.forEach(x => {
        expect(x.bucket).toBe('agenda-actas');
        expect(x.ruta).toMatch(/^r3\/[A-Za-z0-9_-]{6,64}\.pdf$/);
        expect(x.o.contentType).toBe('application/pdf');
    });
    expect(db.agenda_actas).toHaveLength(2);
    expect(db.agenda_actas[0]).toMatchObject({ reunion_id: 'r3', comite_id: 'c2', nombre: 'Acta 5a sesion.pdf', tamano: 300 * 1024 });
    const docs = modal().querySelectorAll('.ag2-doc');
    expect(docs).toHaveLength(2);
    expect(docs[0].textContent).toContain('300 KB');
    expect(tab('acta').textContent).toContain('2');
    // Ver: abre pestaña nueva con un enlace firmado de 10 minutos.
    const w = { location: {}, close: jest.fn() };
    window.open = jest.fn(() => w);
    const id0 = db.agenda_actas[0].id;
    modal().querySelector(`[data-ver="${id0}"]`).click();
    await esperar();
    expect(archivos.enlaces[0]).toMatchObject({ bucket: 'agenda-actas', ruta: db.agenda_actas[0].ruta, seg: 600 });
    expect(w.location.href).toBe('https://firmado.test/' + db.agenda_actas[0].ruta);
    // Eliminar pide confirmación ahí mismo.
    modal().querySelector(`[data-borrar="${id0}"]`).click();
    expect(modal().textContent).toContain('¿Eliminar?');
    const ruta0 = db.agenda_actas[0].ruta;
    document.getElementById('ag2-si-borrar-acta').click();
    await esperar();
    expect(db.agenda_actas).toHaveLength(1);
    expect(archivos.borradas).toContain(ruta0);
    expect(modal().querySelectorAll('.ag2-doc')).toHaveLength(1);
});

test('acuerdos: se escriben en una línea, se numeran solos y se les cambia el estatus', async () => {
    window.agAbrirSesion('r3', 'acuerdos');
    await esperar();
    expect(modal().textContent).toContain('Sin acuerdos registrados');
    document.getElementById('ag2-acu-desc').value = 'La DA enviará el informe de bienes.';
    document.getElementById('ag2-acu-resp').value = 'Lic. Pérez';
    document.getElementById('ag2-acu-fecha').value = '2026-12-01';
    document.getElementById('ag2-acu-ok').click();
    await esperar();
    document.getElementById('ag2-acu-desc').value = 'Revisar el contrato de limpieza.';
    document.getElementById('ag2-acu-ok').click();
    await esperar();
    expect(db.agenda_acuerdos.map(a => a.numero_acuerdo)).toEqual(['ACU-01', 'ACU-02']);
    expect(db.agenda_acuerdos[0]).toMatchObject({ reunion_id: 'r3', area: 'DA', responsable: 'Lic. Pérez', fecha_limite: '2026-12-01', estatus: 'Pendiente' });
    expect(db.agenda_acuerdos[1]).toMatchObject({ responsable: null, fecha_limite: null });
    const filas = modal().querySelectorAll('.ag2-acu');
    expect(filas).toHaveLength(2);
    expect(filas[0].textContent).toContain('vencido');   // la fecha límite ya pasó y sigue pendiente
    // Sin descripción no se guarda.
    document.getElementById('ag2-acu-ok').click();
    await esperar();
    expect(db.agenda_acuerdos).toHaveLength(2);
    // Estatus desde la lista.
    const sel = filas[0].querySelector('select');
    sel.value = 'Cumplido';
    sel.dispatchEvent(new Event('change'));
    await esperar();
    expect(db.agenda_acuerdos[0].estatus).toBe('Cumplido');
    expect(modal().querySelectorAll('.ag2-acu')[0].textContent).not.toContain('vencido');
    expect(tab('acuerdos').title).toBe('1 sin cumplir');
});

test('observaciones: lo escrito no se pierde al cambiar de pestaña y se guarda en la sesión', async () => {
    window.agAbrirSesion('r3', 'notas');
    const ta = document.getElementById('ag2-obs');
    ta.value = 'Asistieron 7 de 9 integrantes.';
    ta.dispatchEvent(new Event('input'));
    expect(document.getElementById('ag2-obs-estado').textContent).toContain('Sin guardar');
    tab('acta').click();
    tab('notas').click();
    expect(document.getElementById('ag2-obs').value).toBe('Asistieron 7 de 9 integrantes.');
    document.getElementById('ag2-obs-ok').click();
    await esperar();
    expect(db.agenda_reuniones.find(r => r.id === 'r3').observaciones).toBe('Asistieron 7 de 9 integrantes.');
    expect(document.getElementById('ag2-obs-estado').textContent).toBe('');
    tab('sesion').click();
    expect(modal().querySelector('[data-ir="notas"]').textContent).toContain('Asistieron 7 de 9');
});

test('en el detalle del comité cada sesión muestra su acta, acuerdos y observaciones', async () => {
    window.eval("_agShowComiteDetail('c2')");
    await esperar();
    const celda = document.getElementById('ag2-exp-r3');
    const [acta, acu, notas] = celda.querySelectorAll('.ag2-expi');
    expect(acta.textContent).toBe('1');
    expect(acta.classList.contains('is-on')).toBe(true);
    expect(acu.textContent).toBe('2');
    expect(notas.classList.contains('is-on')).toBe(true);
    expect(document.getElementById('ag2-exp-r2').querySelector('.ag2-expi').classList.contains('is-on')).toBe(false);
    acta.click();
    await esperar();
    expect(tab('acta').classList.contains('is-on')).toBe(true);
    document.getElementById('_ag-det-modal')?.remove();
});

test('el acta sólo la ven administradores y el área del comité; quien consulta no agrega acuerdos ni edita observaciones', async () => {
    sessionStorage.setItem('user_role', 'viewer');
    try {
        window.agAbrirSesion('r3', 'acta');
        await esperar();
        expect(document.getElementById('ag2-drop')).toBeNull();
        expect(modal().querySelectorAll('.ag2-doc')).toHaveLength(0);
        expect(modal().textContent).toContain('sólo las ven los administradores');
        const antes = archivos.subidas.length;
        await window.eval('_agSubirActas')('r3', [pdf('otra.pdf')]);
        expect(archivos.subidas.length).toBe(antes);
        tab('acuerdos').click();
        expect(document.getElementById('ag2-acu-desc')).toBeNull();
        expect(modal().querySelector('.ag2-acu select')).toBeNull();
        tab('notas').click();
        expect(document.getElementById('ag2-obs')).toBeNull();
        expect(modal().textContent).toContain('Asistieron 7 de 9');
    } finally {
        sessionStorage.setItem('user_role', 'superadmin');
    }
    // El área del comité sí lo ve.
    sessionStorage.setItem('user_role', 'lector');
    sessionStorage.setItem('user_area', 'DA');
    try {
        window.agAbrirSesion('r3', 'acta');
        await esperar();
        expect(modal().querySelectorAll('.ag2-doc')).toHaveLength(1);
    } finally {
        sessionStorage.setItem('user_role', 'superadmin');
        sessionStorage.setItem('user_area', '');
    }
});

test('si la tabla de actas aún no existe, la pestaña lo explica en lugar de fallar', async () => {
    db.falla = { agenda_actas: { code: '42P01', message: 'relation "public.agenda_actas" does not exist' } };
    try {
        await window.eval('_agCargarExp')('r1', true);
        window.agAbrirSesion('r1', 'acta');
        expect(modal().textContent).toContain('db/agenda_actas.sql');
        expect(document.getElementById('ag2-drop')).toBeNull();
    } finally {
        db.falla = null;
    }
});

/* ── Nuevo comité ─────────────────────────────────────────────────── */
const escribir = (id, v, ev = 'input') => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event(ev)); };

test('nuevo comité: nombre, siglas sugeridas, área y listo; luego se agenda su primera sesión', async () => {
    window.agNuevoComite();
    expect(modal().textContent).toContain('Nuevo comité');
    escribir('ag2-nc-nombre', 'Comité de Ética y Prevención de Conflictos');
    expect(document.getElementById('ag2-nc-siglas').value).toBe('CEPC');
    // Sin área no se guarda (el administrador la elige).
    document.getElementById('ag2-nc-ok').click();
    await esperar();
    expect(db.agenda_comites).toHaveLength(2);
    escribir('ag2-nc-area', 'DG', 'change');
    modal().querySelector('[data-frec="Trimestral"]').click();
    expect(modal().querySelector('[data-frec="Trimestral"]').getAttribute('aria-pressed')).toBe('true');
    document.getElementById('ag2-nc-hora').value = '12:30';
    document.getElementById('ag2-nc-mas').open = true;
    document.getElementById('ag2-nc-integrantes').value = 'Ana Ruiz — Presidenta\n\nLuis Mora — Secretario';
    document.getElementById('ag2-nc-ok').click();
    await esperar();
    const nuevo = db.agenda_comites[2];
    expect(nuevo).toMatchObject({ nombre: 'Comité de Ética y Prevención de Conflictos', acronimo: 'CEPC', area: 'DG', frecuencia: 'Trimestral',
        hora_sesion: '12:30', numero: '3', activo: true, integrantes: 'Ana Ruiz — Presidenta|Luis Mora — Secretario' });
    expect(nuevo.fundamento).toBeUndefined();   // lo vacío no se manda
    expect(document.getElementById('ag2-nc-listo')).not.toBeNull();
    expect([...document.getElementById('ag-area-select').options].map(o => o.value)).toContain('DG');
    modal().querySelector('[data-acc="primera"]').click();
    expect(modal().querySelector('.ag2-elegido').textContent).toContain('CEPC');
    expect(document.getElementById('ag2-ns-hora').value).toBe('12:30');
});

test('nuevo comité: avisa si ya existe uno con esas siglas en el área', () => {
    window.agNuevoComite({ area: 'DA' });
    escribir('ag2-nc-siglas', 'cbm');
    expect(document.getElementById('ag2-nc-aviso').textContent).toContain('Ya existe');
    escribir('ag2-nc-siglas', 'CBX');
    expect(document.getElementById('ag2-nc-aviso').textContent).toBe('');
});

test('un editor crea el comité en su área desde «Nueva sesión» y vuelve a la sesión con él elegido', async () => {
    sessionStorage.setItem('user_role', 'editor');
    sessionStorage.setItem('user_area', 'DO');
    try {
        window.agNuevaSesion({ fecha: '2026-12-23' });
        // Su área tiene un solo comité y viene elegido: «Cambiar» abre la lista, con la opción de crear.
        modal().querySelector('.ag2-elegido button').click();
        escribir('ag2-ns-q', 'CSH');
        expect(document.getElementById('ag2-ns-crear').textContent).toContain('Crear «CSH» como comité nuevo');
        document.getElementById('ag2-ns-crear').click();
        expect(document.getElementById('ag2-nc-siglas').value).toBe('CSH');
        expect(document.getElementById('ag2-nc-area').value).toBe('DO');          // fija: su área
        expect(document.querySelector('select#ag2-nc-area')).toBeNull();
        escribir('ag2-nc-nombre', 'Comité de Seguridad e Higiene');
        expect(document.getElementById('ag2-nc-siglas').value).toBe('CSH');       // no pisa lo que escribió
        document.getElementById('ag2-nc-ok').click();
        await esperar();
        expect(db.agenda_comites.find(c => c.acronimo === 'CSH')).toMatchObject({ area: 'DO', nombre: 'Comité de Seguridad e Higiene' });
        expect(modal().querySelector('.ag2-elegido').textContent).toContain('CSH');
        expect(document.getElementById('ag2-ns-fecha').value).toBe('2026-12-23');
    } finally {
        sessionStorage.setItem('user_role', 'superadmin');
        sessionStorage.setItem('user_area', '');
    }
});

test('quien sólo consulta no puede crear comités', () => {
    sessionStorage.setItem('user_role', 'viewer');
    try {
        const antes = db.agenda_comites.length;
        window.agNuevoComite();
        expect(modal()).toBeNull();
        expect(db.agenda_comites.length).toBe(antes);
    } finally {
        sessionStorage.setItem('user_role', 'superadmin');
    }
});

describe('designaciones del Director de Operación', () => {
    const designacion = c => window.eval('agDesignacionDO')(c);

    test.each([
        [{ acronimo: 'COCODI', nombre: 'Comité de Control Interno y Desempeño Institucional' }, 'Invitado especial'],
        [{ acronimo: 'CAAS', nombre: 'Comité de Adquisiciones, Arrendamientos y Servicios' }, 'Primer Vocal'],
        [{ acronimo: 'CBM', nombre: 'Comité de Bienes Muebles' }, 'Vocal propietario 2'],
        [{ acronimo: 'CSH', nombre: 'Comité de Seguridad e Higiene en el Trabajo' }, 'Coordinador de la CSH, Presidente'],
        [{ acronimo: 'GIA', nombre: 'Grupo Interdisciplinario de Archivo' }, 'Integrante'],
        [{ acronimo: 'JCSO', nombre: 'Junta de Control de Seguridad Operacional' }, 'Integrante'],
        [{ acronimo: 'COyH', nombre: 'Comité de Operación y Horarios' }, 'Secretario de Actas'],
        [{ acronimo: null, nombre: 'Subcomité de Obras' }, 'Presidente'],
        [{ acronimo: null, nombre: 'Comité de Ética' }, 'Presidente Suplente'],
        [{ acronimo: 'COCOSA', nombre: 'Comité Interno de Contratación, Tarifas y Crédito…' }, 'Presidente Suplente y Segundo Vocal suplente'],
        [{ acronimo: null, nombre: 'Comité de Calidad y Mejora Continua' }, 'Cuarto Vocal'],
        [{ acronimo: 'CIAFA', nombre: 'Comité de Innovación del AIFA, S.A. de C.V.' }, 'Vocal'],
        [{ acronimo: null, nombre: 'Comisión Consultiva' }, 'Invitado especial'],
    ])('%o → %s', (c, cargo) => {
        expect(designacion(c).cargo).toBe(cargo);
    });

    test('los que aún no tienen datos quedan sin cargo, y el RST no se confunde con la Junta', () => {
        expect(designacion({ acronimo: 'RST', nombre: 'Subcomité de Seguridad Operacional en Pista (Runway Safety Team)' }).cargo).toBeUndefined();
        expect(designacion({ nombre: 'Comité Local de Fauna Silvestre' }).area).toBe('DO');
        expect(designacion({ nombre: 'Comité de Transparencia' }).cargo).toBeUndefined();
        expect(designacion({ nombre: 'Comité de Turismo' })).toBeNull();
        // «CSH - …» al inicio del nombre no basta: en un catálogo viejo era Sustentabilidad Hídrica.
        expect(designacion({ nombre: 'CSH - Comité de Sustentabilidad Hídrica' })).toBeNull();
    });

    test('el detalle del comité muestra su cargo, suplente, fundamento y control', async () => {
        window.eval("_agShowComiteDetail('c2')");
        await esperar();
        const bloque = document.getElementById('ag2-do');
        expect(bloque.textContent).toContain('Director de Operación en este comité');
        expect(bloque.textContent).toContain('Vocal propietario 2');
        expect(bloque.textContent).toContain('Nivel jerárquico inmediato inferior (Subdirector)');
        expect(bloque.textContent).toContain('Capítulo VI Reglas de operación');
        expect(bloque.textContent).toContain('Voz y voto');
        document.getElementById('_ag-det-modal')?.remove();
    });

    test('lo que falta se ve como «Por definir» y N/A como «No aplica»', async () => {
        db.agenda_comites.push({ id: 'c9', numero: 9, area: 'DA', acronimo: 'COCODI', nombre: 'Comité de Control Interno y Desempeño Institucional', activo: true },
            { id: 'c10', numero: 10, area: 'DPE', acronimo: null, nombre: 'Comisión Consultiva', activo: true });
        await window.eval('_agEnsureData(true)');
        window.eval("_agShowComiteDetail('c9')");
        await esperar();
        let bloque = document.getElementById('ag2-do');
        expect(bloque.textContent).toContain('Invitado especial');
        expect(bloque.querySelectorAll('.ag2-do-pend')).toHaveLength(3);
        document.getElementById('_ag-det-modal')?.remove();
        window.eval("_agShowComiteDetail('c10')");
        await esperar();
        bloque = document.getElementById('ag2-do');
        expect(bloque.querySelectorAll('.ag2-do-na')).toHaveLength(3);
        document.getElementById('_ag-det-modal')?.remove();
    });

    test('la ficha de la sesión dice el cargo del Director de Operación', async () => {
        window.agAbrirSesion('r1');
        await esperar();
        expect(modal().querySelector('.ag2-do-li').textContent).toContain('Secretario de Actas');
        expect(modal().querySelector('.ag2-do-li').textContent).toContain('Cargo del Director de Operación');
    });
});

test('las tarjetas de la pestaña Comités muestran el cargo del Director de Operación', () => {
    const script = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');
    const i = script.indexOf('function agComiteCard(c)');
    const tarjeta = script.slice(i, script.indexOf('window.agToggleHorarioFijo', i));
    expect(tarjeta).toContain('${agChipDO(c)}');
    expect(tarjeta).toContain("typeof agDesignacionDO === 'function' ? agDesignacionDO(c) : null");
});

describe('choques, responsables y planeación (db/agenda_areas_seguridad.sql)', () => {
    test('una sesión dura lo que su comité: 10:00 choca con la de 11:30 si dura 2 h, no si dura 1 h', () => {
        const ch = ev('_agChoquesCon');
        expect(ch('2026-12-08', '10:00', 'c1', null).map(x => x.r.id)).toEqual(['r2']);
        ev("_ag.comites.find(c => c.id === 'c1').duracion_min = 60");
        expect(ch('2026-12-08', '10:00', 'c1', null)).toEqual([]);
        ev("delete _ag.comites.find(c => c.id === 'c1').duracion_min; delete _ag.comites.find(c => c.id === 'c2').duracion_min");
    });
    test('cuenta los integrantes en común aunque traigan título o cargo distinto', () => {
        ev("_ag.comites.find(c => c.id === 'c1').integrantes = 'Lic. Ana Prueba Uno — Presidenta|Luis Ejemplo — Vocal'");
        ev("_ag.comites.find(c => c.id === 'c2').integrantes = 'Ana Prueba Uno - Secretaria|Otra Persona — Vocal'");
        expect(ev("_agComunes(_agComite('c1'), _agComite('c2'))")).toBe(1);
    });
    test('las horas libres de un día evitan lo ocupado', () => {
        const libres = ev("_agHorasLibres('2026-12-08', 'c1', null)");   // ocupado: 11:30 a 13:30
        expect(libres).toContain('08:00');
        expect(libres).toContain('09:30');
        expect(libres).not.toContain('10:00');
        expect(libres).not.toContain('12:00');
        expect(libres).toContain('13:30');
    });
    test('el administrador puede autorizar un choque escribiendo por qué; sin motivo no', () => {
        document.body.insertAdjacentHTML('beforeend', '<input id="ag2-choque-motivo">');
        const rev = ev('_agRevisarHorario');
        expect(rev('2026-12-08', '11:30', 'c1', 'x').ok).toBe(false);
        document.getElementById('ag2-choque-motivo').value = 'Sesión extraordinaria';
        expect(rev('2026-12-08', '11:30', 'c1', 'x')).toEqual({ ok: true, autorizado: 'Sesión extraordinaria' });
        document.getElementById('ag2-choque-motivo').remove();
    });
    test('el mismo día de la semana y la misma semana del mes, un año después', () => {
        const f = ev('_agMismaSemanaSiguienteAnio');
        expect(f('2026-03-10')).toBe('2027-03-09');      // 2.º martes de marzo
        expect(f('2026-12-29')).toBe('2027-12-28');      // 5.º martes no existe en 2027: el último
    });
    test('la base trae las áreas de cada quien y deja de usar el rol «editor» para todas', () => {
        const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'agenda_areas_seguridad.sql'), 'utf8');
        expect(sql).toMatch(/FUNCTION public\.agenda_puede_editar\(p_area text\)[\s\S]*?agenda_es_admin\(\) OR p_area = ANY \(public\.agenda_mis_areas\(\)\)/);
        expect(sql).not.toMatch(/v_role IN \('admin', 'editor'/);
        expect(sql).toMatch(/borra admin" ON public\.%I FOR DELETE TO authenticated USING \(\(SELECT public\.agenda_es_admin\(\)\)\)/);
        expect(sql).toMatch(/RAISE EXCEPTION 'CHOQUE: Se encima con %'/);
        expect(sql).toMatch(/agenda_actas_archivos_select" ON storage\.objects FOR SELECT TO authenticated\s+USING \(bucket_id = 'agenda-actas' AND public\.agenda_actas_puede_editar/);
    });
});

describe('quién agenda y cómo lo sabe', () => {
    afterEach(() => {
        ev('_ag.misAreas = undefined');
        sessionStorage.setItem('user_role', 'superadmin');
        sessionStorage.setItem('user_area', '');
        document.getElementById('ag-mi-acceso')?.remove();
    });
    const conTabs = () => { if (!document.getElementById('ag-main-tabs').parentNode) throw new Error('sin pestañas'); };

    test('el responsable ve qué áreas agenda y puede ver sólo lo suyo', () => {
        conTabs();
        sessionStorage.setItem('user_role', 'lector');
        ev("_ag.misAreas = ['DA']");
        ev('_agPopulateAreaSelect(); _agShowAdminButtons()');
        const box = document.getElementById('ag-mi-acceso');
        expect(box.textContent).toContain('Agendas por DA');
        expect(box.textContent).toContain('Administración');
        const sel = document.getElementById('ag-area-select');
        expect([...sel.options].some(o => o.value === '__mias')).toBe(true);
        box.querySelector('button').click();
        expect(sel.value).toBe('__mias');
        expect(ev('_agSesionesVisibles()').every(r => r.area === 'DA')).toBe(true);
        expect(ev('_agSesionesVisibles()').length).toBeGreaterThan(0);
        expect(document.getElementById('ag-mi-acceso').querySelector('button').textContent).toContain('Ver todas');
        document.getElementById('ag-mi-acceso').querySelector('button').click();
        expect(sel.value).toBe('all');
    });

    test('a quien no tiene área se le dice que su acceso es de consulta y a quién pedirlo', () => {
        sessionStorage.setItem('user_role', 'lector');
        ev('_ag.misAreas = []');
        ev('_agShowAdminButtons()');
        expect(document.getElementById('ag-mi-acceso').textContent).toMatch(/de consulta[\s\S]*Responsables/);
        expect(ev('_agCanEditAny()')).toBe(false);
    });

    test('al administrador no se le pone la franja', () => {
        ev('_agShowAdminButtons()');
        expect(document.getElementById('ag-mi-acceso')).toBeNull();
    });

    test('el área de organización del usuario ya no da permiso de agendar', () => {
        const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'agenda_areas_seguridad.sql'), 'utf8');
        const mis = sql.slice(sql.indexOf('FUNCTION public.agenda_mis_areas()'), sql.indexOf('FUNCTION public.agenda_puede_editar'));
        expect(mis).not.toMatch(/permissions->>'area'/);
        expect(sql).toMatch(/FUNCTION public\.agenda_sin_area\(\)/);
    });
});

describe('alta de usuario: el área que agenda (script.js)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');
    test('al marcar la Agenda se elige el área, y se guarda en agenda_responsables al crearlo', () => {
        expect(src).toMatch(/au-reg-sec\[value="agenda"\]:checked/);
        expect(src).toMatch(/from\('agenda_responsables'\)\s*\.insert\(agendaAreas\.map\(area => \(\{ user_id: userId, area \}\)\)\)/);
        expect(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')).toContain('id="au-reg-agenda"');
    });
});
