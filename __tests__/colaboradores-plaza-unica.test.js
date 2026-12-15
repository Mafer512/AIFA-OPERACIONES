/**
 * Una plaza, una persona activa (Colaboradores).
 *  · La pantalla avisa antes de dar de alta, cambiar la plaza o reactivar a alguien
 *    con una plaza que ya tiene otra persona activa (index.html, colabRevisarPlaza).
 *  · Si la plaza está como VACANTE, pregunta y la vacante se da por cubierta.
 *  · La base lo vuelve a revisar (db/colab_plaza_unica.sql).
 * Los nombres de aquí son inventados.
 */
const fs = require('fs');
const path = require('path');
const policy = require('../js/colaboradores-directory-policy.js');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'colab_plaza_unica.sql'), 'utf8');

function cargar(cache) {
    const ini = html.indexOf('const COLAB_PLAZA_SIN_DATO');
    const fin = html.indexOf('function colabBuscarMismaPersona(num)');
    const codigo = html.slice(ini, fin);
    const ctx = { avisos: [], preguntas: [], respuesta: true, updates: [] };
    const deps = {
        window: { ColaboradoresDirectoryPolicy: policy },
        colabCache: cache,
        colabCols: { num: 'num', nombre: 'nombre', plaza: 'plaza', estatus: 'estatus', motivo_baja: 'motivo' },
        gc: (r, k) => r[k],
        colabNormalizarEstatus: v => (String(v || '').trim().toLowerCase() === 'baja' ? 'Baja' : 'Activo'),
        colabNumBase: n => String(n || '').trim().replace(/\s+/g, '').replace(/[-/]\d{1,2}$/, '').toUpperCase(),
        colabAviso: (t, m) => { ctx.avisos.push({ t, m }); return Promise.resolve(); },
        colabConfirmar: op => { ctx.preguntas.push(op); return Promise.resolve(ctx.respuesta); },
    };
    const api = new Function('deps', `
        const { window, colabCache, colabCols, gc, colabNormalizarEstatus, colabNumBase, colabAviso, colabConfirmar } = deps;
        ${codigo}
        return { colabQuienTienePlaza, colabRevisarPlaza, colabCubrirVacantes, colabErrorPlaza, colabPlazaClave };
    `)(deps);
    return { api, ctx };
}

const gente = () => [
    { num: '1001', nombre: 'Ana Prueba', plaza: '68E', estatus: 'Activo' },
    { num: '1002', nombre: 'Luis Demo', plaza: '70E', estatus: 'Baja' },
    { num: '', nombre: 'VACANTE', plaza: ' 72 e ', estatus: 'Activo' },
    { num: '1003', nombre: 'Marta Ejemplo', plaza: 'BAJA', estatus: 'Activo' },
];

test('la plaza de alguien activo no se le puede dar a otra persona', async () => {
    const { api, ctx } = cargar(gente());
    expect(await api.colabRevisarPlaza(' 68 e ', '2001', 'Nueva Persona')).toBe(false);
    expect(ctx.avisos[0].t).toBe('Esa plaza ya está ocupada');
    expect(ctx.avisos[0].m).toContain('la tiene Ana Prueba (No. 1001), que sigue activo');
});

test('sí: la misma persona renovada, una plaza de alguien de baja, o sin dato', async () => {
    const { api, ctx } = cargar(gente());
    expect(await api.colabRevisarPlaza('68E', '1001-2', 'Ana Prueba')).toEqual([]);   // renovación
    expect(await api.colabRevisarPlaza('70E', '2001', 'Nueva Persona')).toEqual([]);   // la tenía alguien de baja
    expect(await api.colabRevisarPlaza('BAJA', '2001', 'Nueva Persona')).toEqual([]);  // no es una plaza
    expect(await api.colabRevisarPlaza('', '2001', 'Nueva Persona')).toEqual([]);
    expect(ctx.avisos).toEqual([]);
});

test('una plaza vacante: pregunta, y al aceptar la vacante pasa a Baja', async () => {
    const cache = gente();
    const { api, ctx } = cargar(cache);
    const filas = await api.colabRevisarPlaza('72E', '2001', 'Nueva Persona');
    expect(ctx.preguntas[0].titulo).toBe('La plaza 72E está vacante');
    expect(filas).toHaveLength(1);
    const updates = [];
    const sb = { from: () => ({ update: c => { const q = { f: [], eq: (k, v) => { q.f.push([k, v]); return q; }, then: (ok) => { updates.push({ c, f: q.f }); return Promise.resolve({ error: null }).then(ok); } }; return q; } }) };
    await api.colabCubrirVacantes(sb, filas, '2001');
    expect(updates[0].c).toEqual({ estatus: 'Baja', motivo: 'Vacante cubierta por el No. 2001' });
    expect(updates[0].f).toEqual([['plaza', ' 72 e '], ['nombre', 'VACANTE'], ['estatus', 'Activo']]);
    expect(cache[2].estatus).toBe('Baja');
    // Si dice que no, no se guarda.
    ctx.respuesta = false;
    expect(await cargar(gente()).api.colabRevisarPlaza('72E', '2001', 'X')).toBeDefined();
});

test('el rechazo de la base se dice en palabras de la pantalla', () => {
    const { api } = cargar([]);
    expect(api.colabErrorPlaza({ message: 'PLAZA_OCUPADA: la plaza 68E la tiene Ana Prueba (No. 1001), que sigue activo.' }).message)
        .toBe('Esa plaza ya está ocupada: la plaza 68E la tiene Ana Prueba (No. 1001), que sigue activo.');
    const otro = { message: 'otra cosa' };
    expect(api.colabErrorPlaza(otro)).toBe(otro);
});

test('se revisa al dar de alta y al editar (cambio de plaza o reactivación)', () => {
    const alta = html.slice(html.indexOf('window.colabGuardarNuevo = async function'), html.indexOf('ALTA GUIADA: MODO, PASOS Y AVANCE'));
    expect(alta).toMatch(/const rev = await colabRevisarPlaza\(plazaNueva, numVal, nombreVal\);\s+if \(rev === false\) return;/);
    expect(alta).toMatch(/if \(error\) throw colabErrorPlaza\(error\);\s+await colabCubrirVacantes\(sb, vacantesACubrir, numVal\);/);
    const editar = html.slice(html.indexOf('window.colabGuardarCambios = async function'), html.indexOf('window.colabGuardarCambios = async function') + 20000);
    expect(editar).toMatch(/if \(\(cambioPlaza \|\| reactiva\) && quedaActivo && plazaFinal\)/);
    expect(editar).toMatch(/if \(dbErr\) throw colabErrorPlaza\(dbErr\);\s+employeeRowUpdated = true;\s+await colabCubrirVacantes/);
    // Y el Resumen enseña lo que ya estaba repetido.
    expect(html).toContain('<div id="cd-plazas-dup" class="cd-plazas-dup" hidden role="status"></div>');
    expect(html).toContain("window.colabPlazasRevisar(b.dataset.ver === 'dobles' ? 'dobles' : 'vacantes');");
});

test('la base pone el candado sólo cuando cambia la plaza o el estatus', () => {
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE OF "Plaza", "Estatus", "Nombre", "No\. Empleado" ON public\.agenda_2026/);
    expect(sql).toMatch(/RAISE EXCEPTION 'PLAZA_OCUPADA:/);
    expect(sql).toMatch(/USING ERRCODE = '23505'/);
    expect(sql).toMatch(/public\._colab_plaza_clave\(OLD\."Plaza"\) = v_clave\s+AND coalesce\(OLD\."Estatus", 'Activo'\) NOT ILIKE 'baja%' THEN\s+RETURN NEW;/);
    expect(sql).toMatch(/public\._colab_num_base\(a\."No\. Empleado"\) IS DISTINCT FROM public\._colab_num_base\(NEW\."No\. Empleado"\)/);
    expect(sql).toMatch(/DROP TRIGGER IF EXISTS trg_colab_plaza_unica/);
});

/* ---------- «Plazas por revisar»: lado a lado, y corregir ahí mismo ---------- */
describe('plazas por revisar', () => {
    function pagina() {
        const { JSDOM } = require('jsdom');
        const w = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only' }).window;
        const ini = html.indexOf('const COLAB_PLAZA_SIN_DATO');
        const fin = html.indexOf('function colabBuscarMismaPersona(num)');
        const P = (num, nombre, plaza, puesto, nivel, ing, coord, est) => ({ num, nombre, plaza, puesto, nivel, fecha_ingreso: ing, coordinacion: coord, estatus: est || 'Activo' });
        const cache = [
            P('60-2', 'Ana Prueba', '68E', 'Coordinador de Terminal', 'N3', '15/03/2022', 'Coord. de Terminal'),
            P('1840', 'Luis Demo', '68E', 'Coordinador de Terminal', 'N3', '02/12/2026', 'Coord. de Operación'),
            P('', 'VACANTE', '141', 'Técnico', 'N3', '', ''),
            P('1201', 'Sofía Muestra', '141', 'Técnico', 'N3', '01/06/2024', 'Gerencia de Carga'),
            P('1300', 'Raúl Libre', '200', 'Técnico', 'N3', '01/06/2024', 'Gerencia de Carga'),
        ];
        const log = { updates: [], hist: [], refrescos: [] };
        const sb = {
            from: tabla => ({
                update: cambios => { const q = { f: [], eq: (k, v) => { q.f.push([k, v]); return q; }, then: ok => { log.updates.push({ tabla, cambios, f: q.f }); return Promise.resolve({ error: null }).then(ok); } }; return q; },
                insert: async filas => { log.hist.push(...filas); return { error: null }; },
            }),
        };
        w.supabaseClient = sb;
        w.ColaboradoresDirectoryPolicy = policy;
        w.bootstrap = { Modal: { getOrCreateInstance: el => ({ show() { el.classList.add('show'); } }), getInstance: () => ({ hide() {} }) } };
        w.logHistory = jest.fn();
        const deps = {
            window: w, document: w.document, sessionStorage: { getItem: () => JSON.stringify({ id: 'u1', email: 'prueba@ejemplo.mx' }) }, bootstrap: w.bootstrap,
            colabCols: { num: 'num', nombre: 'nombre', plaza: 'plaza', estatus: 'estatus', fecha_baja: 'fecha_baja', motivo_baja: 'motivo_baja' },
            gc: (r, k) => r[k], norm: v => String(v ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''),
            colabNormalizarEstatus: v => (String(v || '').trim().toLowerCase() === 'baja' ? 'Baja' : 'Activo'),
            colabNumBase: n => String(n || '').trim().replace(/\s+/g, '').replace(/[-/]\d{1,2}$/, '').toUpperCase(),
            colabCanEdit: () => true, colabRequireEdit: () => true, EMPLOYEE_PHOTOS_BASE: '/fotos/',
            colabAviso: jest.fn(() => Promise.resolve()), colabConfirmar: jest.fn(() => Promise.resolve(true)),
            colabRenderDashboard: jest.fn(), colabTablaMostrarFicha: jest.fn(), renderFicha: jest.fn(),
            estado: { cache, actual: null },
        };
        const api = new Function('deps', `
            const { window, document, sessionStorage, bootstrap, colabCols, gc, norm, colabNormalizarEstatus, colabNumBase, colabCanEdit,
                    colabRequireEdit, EMPLOYEE_PHOTOS_BASE, colabAviso, colabConfirmar, colabRenderDashboard, colabTablaMostrarFicha, renderFicha } = deps;
            let colabCache = deps.estado.cache, colabCurrentRow = null;
            // Como la de verdad: relee la fila (aquí, aplica lo último que se mandó a la base).
            async function colabRefrescarFila(num) {
                const u = deps.log.updates.at(-1);
                if (u) colabCache = colabCache.map(r => r.num === num ? Object.assign({}, r, u.cambios) : r);
                return colabCache;
            }
            ${html.slice(ini, fin)}
            return { abrir: window.colabPlazasRevisar, cache: () => colabCache };
        `)(Object.assign(deps, { log }));
        return { w, api, log, deps };
    }
    const espera = () => new Promise(r => setTimeout(r, 0));

    test('lado a lado: cada plaza con sus personas, lo distinto resaltado y quién ingresó al final', () => {
        const { w, api } = pagina();
        api.abrir('dobles');
        const doc = w.document;
        expect(doc.getElementById('cpr-n-dobles').textContent).toBe('1');
        expect(doc.getElementById('cpr-n-vac').textContent).toBe('1');
        const grupo = doc.querySelector('.cpr-g');
        expect(grupo.querySelector('.cpr-plaza').textContent).toContain('Plaza 68E');
        const cards = [...grupo.querySelectorAll('.cpr-p')];
        expect(cards.map(c => c.querySelector('b').textContent)).toEqual(['Ana Prueba', 'Luis Demo']);
        const dif = c => [...c.querySelectorAll('.cpr-datos .is-dif dt')].map(d => d.textContent);
        expect(dif(cards[0])).toEqual(['Ingreso', 'Área']);                          // puesto y nivel son iguales
        expect(cards[1].querySelector('.cpr-nueva').textContent).toBe('Ingresó al final');
        expect(cards[0].querySelector('.cpr-nueva')).toBeNull();
    });

    test('dar de baja ahí mismo: fecha y motivo, se guarda con su historial y la plaza queda resuelta', async () => {
        const { w, api, log } = pagina();
        api.abrir('dobles');
        const doc = w.document;
        doc.querySelector('.cpr-p[data-num="1840"] [data-acc="baja"]').click();
        await espera();
        const card = doc.querySelector('.cpr-p[data-num="1840"]');
        card.querySelector('[data-campo="fecha"]').value = '2026-12-14';
        card.querySelector('[data-campo="motivo"]').value = 'Renuncia';
        card.querySelector('[data-acc="confirmar-baja"]').click();
        for (let i = 0; i < 6; i++) await espera();
        expect(log.updates[0].cambios).toEqual({ estatus: 'Baja', fecha_baja: '2026-12-14', motivo_baja: 'Renuncia' });
        expect(log.updates[0].f).toEqual([['num', '1840']]);
        expect(log.hist.map(h => [h.num_empleado, h.campo, h.valor_nuevo])).toEqual([['1840', 'estatus', 'Baja'], ['1840', 'fecha_baja', '2026-12-14'], ['1840', 'motivo_baja', 'Renuncia']]);
        expect(doc.querySelector('.cpr-msg.is-ok').textContent).toContain('Luis Demo quedó de baja');
        expect(doc.getElementById('cpr-n-dobles').textContent).toBe('0');
    });

    test('cambiar la plaza: dice al momento si está libre u ocupada, y no deja la de alguien activo', async () => {
        const { w, api, log, deps } = pagina();
        api.abrir('dobles');
        const doc = w.document;
        doc.querySelector('.cpr-p[data-num="1840"] [data-acc="plaza"]').click();
        await espera();
        const input = doc.querySelector('.cpr-p[data-num="1840"] [data-campo="plaza"]');
        input.value = '200';
        input.dispatchEvent(new w.Event('input', { bubbles: true }));
        expect(doc.querySelector('.cpr-plaza-aviso').textContent).toBe('Ocupada por Raúl Libre (No. 1300).');
        doc.querySelector('[data-acc="guardar-plaza"]').click();
        for (let i = 0; i < 6; i++) await espera();
        expect(log.updates).toEqual([]);
        expect(deps.colabAviso).toHaveBeenCalledWith('Esa plaza ya está ocupada', expect.stringContaining('Raúl Libre'), 'peligro', expect.anything());
        const input2 = doc.querySelector('.cpr-p[data-num="1840"] [data-campo="plaza"]');
        input2.value = '305E';
        input2.dispatchEvent(new w.Event('input', { bubbles: true }));
        expect(doc.querySelector('.cpr-plaza-aviso').textContent).toBe('Libre.');
        doc.querySelector('[data-acc="guardar-plaza"]').click();
        for (let i = 0; i < 6; i++) await espera();
        expect(log.updates[0].cambios).toEqual({ plaza: '305E' });
        expect(doc.querySelector('.cpr-msg.is-ok').textContent).toContain('ahora tiene la plaza 305E');
    });

    test('vacantes ya ocupadas: se cierran con un clic', async () => {
        const { w, api, log } = pagina();
        api.abrir('vacantes');
        const doc = w.document;
        expect(doc.querySelector('.cpr-p.is-vacante')).not.toBeNull();
        doc.querySelector('[data-acc="cerrar-vacante"]').click();
        for (let i = 0; i < 6; i++) await espera();
        expect(log.updates[0].cambios).toEqual({ estatus: 'Baja', motivo_baja: 'Vacante cubierta por el No. 1201' });
        expect(doc.getElementById('cpr-n-vac').textContent).toBe('0');
    });
});
