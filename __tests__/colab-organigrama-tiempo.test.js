/**
 * @jest-environment jsdom
 *
 * Organigrama en el tiempo y ensayos (js/colab-organigrama-tiempo.js): cómo estaba un día
 * a partir del historial, y mover gente sin que nada llegue a la base. Nombres inventados.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const policy = require('../js/colaboradores-directory-policy.js');
const T = require('../js/colab-organigrama-tiempo.js');
const org = require('../js/colab-organigrama.js');

const DO = 'Dirección de Operación';
const SSO = 'Subdirección de Seguridad Operacional';
const GSO = 'Gerencia de Seguridad Operacional';
const SSC = 'Subdirección de Servicios Conexos';
const CARGA = 'Gerencia de Carga';

let seq = 100;
function fila(extra) {
    seq++;
    return Object.assign({
        num: String(seq), nombre: 'Persona ' + seq, puesto: 'Analista', nivel: 'N4', estatus: 'Activo', fecha_ingreso: '01/02/2023', fecha_baja: null,
        comisionado: '0', direccion: DO, subdireccion: SSO, gerencia: GSO, coordinacion: '',
        direccion_comisionado: '', subdireccion_comisionado: '', gerencia_comisionado: '', coordinacion_comisionado: '',
    }, extra);
}
const get = (r, k) => (k in r ? r[k] : null);
const o = { get, columna: k => k };
const ev = (num, campo, antes, despues, fecha, id) => ({ id: id || 1, num_empleado: num, campo, valor_anterior: antes, valor_nuevo: despues, fecha });
const finDe = s => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d, 23, 59, 59, 999).getTime(); };
const modelo = (filas, titulares, t) => org.construirModelo(filas, { get, policy, titulares: titulares || new Map(), today: t ? new Date(t) : undefined });
const clave = r => org.claveDe(Object.assign({ direccion: DO, subdireccion: '', gerencia: '', coordinacion: '' }, r));

describe('fechas como vienen en la tabla', () => {
    test('con año de cuatro cifras es día/mes; con dos, mes/día (Excel)', () => {
        expect(T.llaveDia(T.leerFecha('05/09/2026'))).toBe('2026-09-05');
        expect(T.llaveDia(T.leerFecha('9/5/26'))).toBe('2026-09-05');
        expect(T.llaveDia(T.leerFecha('16/09/2024'))).toBe('2024-09-16');
        expect(T.llaveDia(T.leerFecha('16/9/24'))).toBe('2024-09-16');
        expect(T.llaveDia(T.leerFecha('2026-10-03'))).toBe('2026-10-03');
        ['', null, 'VACANTE', '31/02/2026', '12/10/202'].forEach(v => expect(T.leerFecha(v)).toBeNull());
    });
});

describe('cómo estaba un día', () => {
    test('se deshacen los cambios posteriores, del más nuevo al más viejo, sin tocar lo de hoy', () => {
        const p = fila({ subdireccion: SSC, gerencia: CARGA, puesto: 'Gerente de Carga' });
        const e = T.prepararHistorial([
            ev(p.num, 'gerencia', 'Otra', CARGA, '2026-11-20T18:00:00Z', 5),
            ev(p.num, 'gerencia', GSO, 'Otra', '2026-10-10T18:00:00Z', 4),
            ev(p.num, 'subdireccion', SSO, SSC, '2026-11-20T18:00:00Z', 6),
            ev(p.num, 'puesto', 'Analista', 'Gerente de Carga', '2026-09-15T18:00:00Z', 3),
            ev(p.num, 'rfc', 'x', 'y', '2026-11-21T18:00:00Z', 9),
        ]);
        expect(e.some(x => x.campo === 'rfc')).toBe(false);
        const oct = T.filasEn([p], e, finDe('2026-10-15'), o)[0];
        expect(oct).toMatchObject({ gerencia: 'Otra', subdireccion: SSO, puesto: 'Gerente de Carga' });
        const ago = T.filasEn([p], e, finDe('2026-08-31'), o)[0];
        expect(ago).toMatchObject({ gerencia: GSO, subdireccion: SSO, puesto: 'Analista' });
        expect(p.gerencia).toBe(CARGA);
    });

    test('un cambio hecho ese mismo día ya cuenta: se ve como terminó el día', () => {
        const p = fila({ puesto: 'Jefe' });
        const dia = new Date(2026, 9, 5, 13).toISOString();
        const e = T.prepararHistorial([ev(p.num, 'puesto', 'Analista', 'Jefe', dia)]);
        expect(T.filasEn([p], e, finDe('2026-10-05'), o)[0].puesto).toBe('Jefe');
        expect(T.filasEn([p], e, finDe('2026-10-04'), o)[0].puesto).toBe('Analista');
    });

    test('altas y bajas por su fecha real; las bajas sin ninguna fecha no se inventan', () => {
        const nuevo = fila({ fecha_ingreso: '16/10/2026' });
        const seFue = fila({ estatus: 'Baja', fecha_baja: '2026-10-01' });
        const sinFecha = fila({ estatus: 'Baja', fecha_baja: null });
        const soloHist = fila({ estatus: 'Baja', fecha_baja: null });
        const regreso = fila({ estatus: 'Activo' });
        const e = T.prepararHistorial([
            ev(seFue.num, 'estatus', 'Activo', 'Baja', '2026-10-20T18:00:00Z', 1),   // se capturó tarde
            ev(soloHist.num, 'estatus', 'Activo', 'Baja', '2026-11-10T18:00:00Z', 2),
            ev(regreso.num, 'estatus', 'Baja', 'Activo', '2026-11-12T18:00:00Z', 3),
        ]);
        const todas = [nuevo, seFue, sinFecha, soloHist, regreso];
        const en = s => modelo(T.filasEn(todas, e, finDe(s), o), null, finDe(s)).personas.map(p => p.num).sort();
        expect(en('2026-09-15')).toEqual([seFue.num, soloHist.num].sort());
        expect(en('2026-10-10')).toEqual([soloHist.num]);
        expect(en('2026-10-16')).toEqual([nuevo.num, soloHist.num].sort());
        expect(en('2026-11-30')).toEqual([nuevo.num, regreso.num].sort());
    });

    test('una vacante no se pierde aunque diga VACANTE en la fecha de alta', () => {
        const v = fila({ num: '', nombre: 'VACANTE', fecha_ingreso: 'VACANTE' });
        expect(T.filasEn([v], [], finDe('2026-09-01'), o)).toHaveLength(1);
    });

    test('titulares: se regresa al que consta; los de antes de la tabla se quedan', () => {
        const a = fila({ puesto: 'Analista' }), b = fila({ puesto: 'Analista' });
        const hoy = modelo([a, b]);
        const k = clave({ subdireccion: SSO, gerencia: GSO });
        const e = T.prepararHistorial([
            ev(b.num, 'titular_organigrama', null, GSO, '2026-12-14T18:00:00Z', 3),
            ev(a.num, 'titular_organigrama', GSO, null, '2026-12-14T18:00:00Z', 4),
            ev(a.num, 'titular_organigrama', null, GSO, '2026-12-11T18:00:00Z', 1),
        ]);
        const hoyT = new Map([[k, b.num]]);
        expect(T.titularesEn(hoyT, e, finDe('2026-12-12'), hoy).get(k)).toBe(a.num);
        expect(T.titularesEn(hoyT, [], finDe('2026-09-12'), hoy).get(k)).toBe(b.num);
        // Uno que se fijó y se quitó después: antes de fijarse no encabezaba.
        const e2 = T.prepararHistorial([ev(a.num, 'titular_organigrama', null, GSO, '2026-12-11T18:00:00Z', 1), ev(a.num, 'titular_organigrama', GSO + ' (también a cargo)', null, '2026-12-13T18:00:00Z', 2)]);
        expect(T.titularesEn(new Map(), e2, finDe('2026-12-12'), hoy).get(k)).toBe(a.num);
        expect(T.titularesEn(new Map(), e2, finDe('2026-12-01'), hoy).has(k)).toBe(false);
    });

    test('un área agregada a mano después no sale antes; las demás reglas se respetan', () => {
        const f = [{ clave: 'a', accion: 'agregar', actualizado_en: '2026-12-15T10:00:00Z' }, { clave: 'b', accion: 'mover', actualizado_en: '2026-12-15T10:00:00Z' }, { clave: 'c', accion: 'agregar', actualizado_en: '2026-09-01T10:00:00Z' }];
        expect(T.areasEn(f, finDe('2026-11-01')).map(x => x.clave)).toEqual(['b', 'c']);
    });

    test('hasta dónde llega: desde el primer alta o baja registrada', () => {
        const e = T.prepararHistorial([ev('1', 'direccion', 'a', 'b', '2026-04-17T18:00:00Z'), ev('1', 'estatus', 'Activo', 'Baja', '2026-07-28T18:00:00Z'), ev('1', 'gerencia_comisionado', 'a', 'b', '2026-10-12T18:00:00Z')]);
        const a = T.alcance(e);
        expect(T.llaveDia(a.desde)).toBe('2026-07-28');
        expect(T.llaveDia(a.comision)).toBe('2026-10-12');
        expect(T.alcance([]).desde).toBeNull();
    });

    test('días con cambios: personas, no renglones; la baja cuenta en su fecha', () => {
        const p = fila({ estatus: 'Baja', fecha_baja: '2026-10-01' }), q = fila({ fecha_ingreso: '02/10/2026' });
        const e = T.prepararHistorial([
            ev(p.num, 'estatus', 'Activo', 'Baja', new Date(2026, 9, 20, 12).toISOString()),
            ev(q.num, 'puesto', 'a', 'b', new Date(2026, 9, 5, 12).toISOString()), ev(q.num, 'nivel', 'N1', 'N2', new Date(2026, 9, 5, 12).toISOString()),
            ev(q.num, 'puesto', 'Jefe ', 'jefe', new Date(2026, 9, 6, 12).toISOString()),
        ]);
        expect([...T.diasConCambios(e, [p, q], o, new Date(2026, 8, 1), new Date(2026, 11, 1))]).toEqual([['2026-10-01', 1], ['2026-10-02', 1], ['2026-10-05', 1]]);
    });
});

describe('diferencias entre dos mapas', () => {
    const jefe = fila({ puesto: 'Gerente de Seguridad Operacional', nivel: 'N32' });
    const ana = fila({}), luis = fila({}), eva = fila({});
    const antes = modelo([jefe, ana, luis]);
    const despues = modelo([Object.assign({}, jefe, { subdireccion: SSC, gerencia: CARGA }), Object.assign({}, ana, { puesto: 'Coordinador' }), eva]);
    const d = T.diferencias(antes, despues);

    test('quién llegó, se fue, se movió o cambió de puesto, y quién dejó de encabezar', () => {
        expect(d.llegaron.map(x => x.p.num)).toEqual([eva.num]);
        expect(d.salieron.map(x => x.p.num)).toEqual([luis.num]);
        expect(d.movidos.map(x => [x.p.num, x.de, x.a])).toEqual([[jefe.num, clave({ subdireccion: SSO, gerencia: GSO }), clave({ subdireccion: SSC, gerencia: CARGA })]]);
        expect(d.puestos.map(x => x.p.num)).toEqual([ana.num]);
        expect(d.titulares.map(t => t.nombre)).toContain(GSO);
        expect(d.areas.get(clave({ subdireccion: SSO, gerencia: GSO }))).toMatchObject({ antes: 3, despues: 2 });
        expect(d.personas).toBe(4);
        expect(T.diferencias(antes, modelo([jefe, ana, luis])).hay).toBe(false);
    });

    test('efectos y lista para copiar', () => {
        const e = T.efectos(antes, despues);
        expect(e.sinTitular.map(n => n.nombre)).toContain(GSO);
        const t = T.textoEnsayo(d, e, (k, c) => (c === 'a' ? antes : despues).nodos.get(k).nombre);
        expect(t).toMatch(/ENSAYO DEL ORGANIGRAMA \(no está aplicado\)/);
        expect(t).toContain(jefe.nombre + ': ' + GSO + ' → ' + CARGA);
        expect(t).toContain('Se quedarían sin titular');
    });
});

describe('en pantalla', () => {
    let escrito, filas, historial;
    const real = () => {
        const q = { x: null };
        const tabla = nombre => {
            const a = { _n: nombre };
            ['select', 'limit', 'eq', 'in', 'order', 'range'].forEach(k => { a[k] = () => a; });
            ['upsert', 'delete', 'insert', 'update'].forEach(k => { a[k] = () => { escrito.push(nombre + ':' + k); return a; }; });
            a.then = (ok, mal) => Promise.resolve({ data: nombre === 'colab_historial' ? historial : [], error: null }).then(ok, mal);
            return a;
        };
        q.from = tabla;
        return q;
    };
    const espera = (ms = 30) => new Promise(r => setTimeout(r, ms));
    const $ = s => document.querySelector(s);
    const texto = s => $(s).textContent.replace(/\s+/g, ' ');

    beforeEach(async () => {
        document.body.innerHTML = '';
        escrito = [];
        window.logHistory = () => escrito.push('bitacora');
        const hace = n => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
        filas = [
            fila({ num: '1', nombre: 'Gerente Demo', puesto: 'Gerente de Seguridad Operacional', nivel: 'N32' }),
            fila({ num: '2', nombre: 'Ana Demo', subdireccion: SSC, gerencia: CARGA }),
            fila({ num: '3', nombre: 'Luis Demo', estatus: 'Baja', fecha_baja: T.llaveDia(hace(10)) }),
        ];
        historial = [
            ev('2', 'gerencia', GSO, CARGA, hace(15).toISOString(), 2), ev('2', 'subdireccion', SSO, SSC, hace(15).toISOString(), 3),
            ev('3', 'estatus', 'Activo', 'Baja', hace(9).toISOString(), 4), ev('9', 'estatus', 'Baja', 'Activo', hace(90).toISOString(), 1),
        ];
        await org.abrir({
            contenedor: document.body, cargar: async () => filas, get, columna: k => k, policy, puedeEditar: true, cliente: async () => real(),
            guardar: async () => { escrito.push('ficha'); }, historial: async () => { escrito.push('historial'); }, fotoBase: '', fotoExts: ['jpg'], verFicha: () => {},
        });
        await espera();
    });
    afterEach(() => { const m = $('#colabOrgModal'); if (m) m.dispatchEvent(new Event('hidden.bs.modal')); });

    test('En el tiempo: la barra arranca un mes atrás, con sus cifras, y «Volver a hoy» deja todo igual', async () => {
        $('#ogt-tiempo').click();
        await espera();
        expect($('#ogt').hidden).toBe(false);
        expect(texto('#ogt-hace')).toMatch(/hace/);
        expect(texto('#ogt-chips')).toMatch(/1\s*cambiaron de área/);
        expect(texto('#ogt-chips')).toMatch(/1\s*se fueron/);
        expect(texto('#og-resumen')).toMatch(/^3 personas/);
        // Se ve, no se mueve.
        expect($('#og-agregar-btn').hidden).toBe(true);
        // La cifra abre la lista y la persona lleva a su tarjeta de ese día.
        $('#ogt-chips [data-k="movio"]').click();
        expect(texto('#ogt-lista')).toContain('Ana Demo');
        $('#ogt-lista [data-num="2"]').click();
        expect($('#og-panel').textContent).toContain(GSO);
        $('#ogt [data-ogt="salir"]').click();
        await espera();
        expect($('#ogt').hidden).toBe(true);
        expect(texto('#og-resumen')).toMatch(/^2 personas/);
        expect($('#og-agregar-btn').hidden).toBe(false);
        expect(escrito).toEqual([]);
    });

    test('¿Qué pasa si…?: baja, deshacer y persona nueva sin escribir nada en la base', async () => {
        $('#ogt-ensayo').click();
        await espera();
        expect(texto('#ogt')).toContain('nada se guarda');
        const k = clave({ subdireccion: SSO, gerencia: GSO });
        [...document.querySelectorAll('#og-lienzo .og-t')].find(t => t.dataset.clave === k).click();
        $('#og-panel [data-acc="ensayo-persona"][data-num="1"]').click();
        $('#og-dialogo [data-v="baja"]').click();
        await espera();
        expect(texto('#og-resumen')).toMatch(/^1 personas/);
        expect(texto('.ogt-chips')).toMatch(/1\s*sin titular/);
        expect(filas[0].estatus).toBe('Activo');
        $('#ogt [data-ogt="deshacer"]').click();
        expect(texto('#og-resumen')).toMatch(/^2 personas/);

        $('#ogt [data-ogt="nueva"]').click();
        $('#ogt-nom').value = 'Alguien Más';
        $('#og-dialogo [data-r="ok"]').click();
        await espera();
        expect(texto('#og-resumen')).toMatch(/^3 personas/);

        // Mover como siempre: funciona, y se queda en la copia.
        const otra = clave({ subdireccion: SSC, gerencia: CARGA });
        $('#og-panel [data-acc="colocar"][data-num="1"]').click();
        [...document.querySelectorAll('#og-lienzo .og-t')].find(t => t.dataset.clave === otra).click();
        await espera();
        expect($('#og-dialogo').textContent).toContain('su ficha no cambia');
        [...document.querySelectorAll('#og-dialogo button')].find(b => b.textContent === 'Como titular').click();
        await espera(60);
        expect($('#og-toast').textContent).toMatch(/^Ensayo: /);
        expect(texto('.ogt-chips')).toMatch(/cambios/);
        expect(escrito).toEqual([]);
        expect(filas).toHaveLength(3);
        expect(filas[0]).toMatchObject({ gerencia: GSO, comisionado: '0', gerencia_comisionado: '' });

        // Salir pregunta; al aceptar, vuelve lo de verdad.
        $('#ogt [data-ogt="salir"]').click();
        await espera();
        [...document.querySelectorAll('#og-dialogo button')].find(b => b.textContent === 'Terminar').click();
        await espera();
        expect($('#ogt').hidden).toBe(true);
        expect(texto('#og-resumen')).toMatch(/^2 personas/);
        expect(escrito).toEqual([]);
    });

    test('«Regresar» en la lista deja a esa persona como está de verdad', async () => {
        $('#ogt-ensayo').click();
        await espera();
        const k = clave({ subdireccion: SSC, gerencia: CARGA });
        [...document.querySelectorAll('#og-lienzo .og-t')].find(t => t.dataset.clave === k).click();
        $('#og-panel [data-acc="ensayo-persona"][data-num="2"]').click();
        $('#og-dialogo [data-v="puesto"]').click();
        await espera();
        $('#ogt-pue').value = 'Gerente de Carga';
        $('#og-dialogo [data-r="ok"]').click();
        $('#ogt .ogt-chip[data-k="mov"]').click();
        expect(texto('#ogt-lista')).toContain('Analista → Gerente de Carga');
        $('#ogt-lista [data-ogt="regresar"][data-num="2"]').click();
        expect(texto('.ogt-chips')).toMatch(/Lleva a alguien/);
    });
});

test('la página carga el archivo antes que el organigrama', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const a = html.indexOf('js/colab-organigrama-tiempo.js?v=');
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(html.indexOf('js/colab-organigrama.js?v='));
});
