/**
 * @jest-environment jsdom
 *
 * Radar de vencimientos (js/colab-vigencias.js), la página que abre el QR
 * (mis-vigencias.html) y su SQL (db/colab_vigencias.sql). Nombres inventados.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const V = require('../js/colab-vigencias.js');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');
const HOY = new Date(2026, 11, 17);
const iso = d => d && [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-');
const doc = (tipo, v, tiene) => V.leerDocumento(tipo, v, HOY, tiene);
const esperar = () => new Promise(r => setTimeout(r, 0));

describe('fechas como están escritas', () => {
    test.each([
        ['9/30/27', '2027-9-30'], ['05/09/2027', '2027-9-5'], ['30/9/27', '2027-9-30'], ['12/25/2027', '2027-12-25'], ['2027-03-06', '2027-3-6'],
    ])('%s', (t, e) => expect(iso(V.leerFecha(t))).toBe(e));
    test.each(['', '0', '2/30/27', '20288', 'En trámite', '1/1/27 y 2/2/28'])('«%s» no es una fecha', t => expect(V.leerFecha(t)).toBeNull());
});

describe('el semáforo', () => {
    test.each([
        ['tia', '12/16/26', 'vencido'], ['tia', '12/17/26', 'pronto'], ['tia', '1/16/27', 'pronto'], ['tia', '1/17/27', 'cerca'], ['tia', '3/17/27', 'cerca'], ['tia', '3/18/27', 'vigente'],
        ['ine', '2025', 'vencido'], ['ine', '2026', 'pronto'], ['ine', '2031', 'vigente'], ['ine', '20288', 'revisar'], ['ine', '----', 'sin_dato'], ['ine', 'En trámite', 'sin_dato'],
        ['tia', null, 'sin_dato'], ['tia', '0', 'sin_dato'], ['tia', '1/1/99', 'revisar'], ['tia', 'pronto', 'revisar'],
    ])('%s %s → %s', (t, v, e) => expect(doc(t, v).estado).toBe(e));
    test('la INE vale hasta que termina el año', () => expect(iso(doc('ine', '2026').fecha)).toBe('2026-12-31'));
    test('licencia: a quien no tiene no se le pide', () => {
        expect(doc('licencia', '', '0').estado).toBe('no_aplica');
        expect(doc('licencia', '', 'Sí').estado).toBe('sin_dato');
        expect(doc('licencia', 'N/A', 'si').estado).toBe('no_aplica');
        expect(doc('licencia', 'PERMANENTE')).toMatchObject({ estado: 'vigente', permanente: true });
        expect(doc('licencia', '1/5/27').estado).toBe('pronto');
    });
    test('de cada curso que se repite cuenta el último', () => {
        const m = V.cursosDe([
            { num_empleado: '1', nombre: 'Curso A', es_recurrente: true, frecuencia_dias: 365, fecha_realizacion: '2024-01-10' },
            { num_empleado: '1', nombre: ' curso a', es_recurrente: true, frecuencia_dias: 365, fecha_realizacion: '2026-01-10' },
            { num_empleado: '1', nombre: 'Curso B', es_recurrente: false, frecuencia_dias: null, fecha_realizacion: '2024-01-10' },
        ], HOY);
        expect(m.get('1')).toHaveLength(1);
        expect(m.get('1')[0]).toMatchObject({ estado: 'pronto', dias: 24 });
    });
});

const gente = () => [
    { num: '100', nombre: 'Ana Demo', puesto: 'Analista', vig_credencial: '12/1/26', vig_ine: '2031', vig_licencia: '', licencia: '0', subdireccion: 'Norte', gerencia: 'G1' },
    { num: '101', nombre: 'Luis Demo', puesto: 'Técnico', vig_credencial: '12/27/26', vig_ine: '20288', vig_licencia: '', licencia: 'Sí', otra: '2/1/27', subdireccion: 'Norte', subdireccion_comisionado: 'Sur', gerencia: 'G2' },
    { num: '102', nombre: 'Eva <Demo>', puesto: 'Jefa', vig_credencial: '', vig_ine: '2030', vig_licencia: 'Permanente', licencia: 'Sí', subdireccion: 'Sur', gerencia: 'G3' },
];
const get = (r, k) => (k in r ? r[k] : null);
const evaluar = () => V.evaluar(gente(), { get, licencia2: r => r.otra, cursos: [], hoy: HOY });

describe('la lista', () => {
    test('cuenta por estado y toma la segunda columna de licencia si la primera está vacía', () => {
        const p = evaluar();
        expect(V.contar(p)).toEqual({ vencido: 1, pronto: 1, cerca: 1, vigente: 3, revisar: 1, sin_dato: 1, no_aplica: 1 });
        expect(p[1].docs.find(d => d.tipo === 'licencia').estado).toBe('cerca');
        expect(p[1].sub).toBe('Sur');
    });
    test('la más urgente primero, y los filtros', () => {
        const p = evaluar();
        expect(V.filtrar(p, {}).map(x => x.p.num)).toEqual(['100', '101', '102']);
        expect(V.filtrar(p, { estado: 'sin_dato' }).map(x => x.p.num)).toEqual(['102']);
        expect(V.filtrar(p, { tipo: 'licencia' }).map(x => x.p.num)).toEqual(['101', '102']);
        expect(V.filtrar(p, { sub: 'Sur', q: 'tecnico' }).map(x => x.p.num)).toEqual(['101']);
        expect(V.filtrar(p, { mes: '2026-12' }).map(x => x.p.num)).toEqual(['100', '101']);
    });
    test('el radar pone lo vencido en el centro, cada tipo en su parte, y siempre igual', () => {
        const p = evaluar();
        const pts = V.puntosRadar(p);
        expect(pts).toEqual(V.puntosRadar(p));
        expect(pts.map(x => x.num + x.d.tipo).sort()).toEqual(['100tia', '101licencia', '101tia']);
        const de = k => pts.find(x => x.num + x.d.tipo === k);
        expect(de('100tia').r).toBeLessThan(0.27);
        expect(de('101tia').r).toBeGreaterThan(0.27);
        expect(de('101licencia').r).toBeGreaterThan(de('101tia').r);
        expect(de('100tia').ang).toBeLessThan(90);
        expect(de('101licencia').ang).toBeGreaterThan(180);
        expect(de('101licencia').ang).toBeLessThan(270);
    });
    test('por mes cuenta sólo lo que falta por vencer', () => {
        const m = V.porMes(evaluar(), HOY);
        expect(m).toHaveLength(12);
        expect(m[0]).toMatchObject({ k: '2026-12', n: 1 });
        expect(m[2]).toMatchObject({ k: '2027-02', n: 1 });
    });
});

describe('en palabras', () => {
    test('leyendas', () => {
        expect(V.leyenda(doc('tia', '12/16/26'))).toBe('16 dic 2026 · venció hace 1 día');
        expect(V.leyenda(doc('ine', '2026'))).toBe('Año 2026 · vence en 14 días');
        expect(V.leyenda(doc('ine', '20288'))).toBe('Dice «20288»');
        expect(V.leerEnviado('tia', '2027-03-06')).toBe('6 mar 2027');
        expect(V.leerEnviado('licencia', 'no_tengo')).toBe('No tiene licencia');
    });
    test('el QR: la llave después del #, y desde la copia local se usa la página publicada', () => {
        const de = href => V.direccionQr('abc', new URL(href));
        expect(de('http://127.0.0.1:5500/index.html#x')).toBe('https://opn-nlu.com/mis-vigencias.html#abc');
        expect(de('http://192.168.1.4:3000/')).toBe('https://opn-nlu.com/mis-vigencias.html#abc');
        expect(de('https://ejemplo.org/ops/index.html?a=1#colaboradores')).toBe('https://ejemplo.org/ops/mis-vigencias.html#abc');
    });
});

describe('la pantalla', () => {
    let rpcs, rpc, abierto, fotos = [];
    const FOTO_DEMO = 'data:image/jpeg;base64,/9j/4AAQ';
    const solicitudes = [{ id: 7, num_empleado: '102', campos: { tia: '2028-05-09', licencia: 'no_tengo' }, creado_en: '2026-12-16T18:00:00Z' }];
    const tabla = n => {
        const a = {};
        ['select', 'eq', 'order', 'limit'].forEach(k => { a[k] = () => a; });
        const col = {};
        a.select = c => { col.c = c; return a; };
        a.eq = (c, v) => { col[c] = v; return a; };
        const datos = () => {
            if (n === 'colab_cursos') return [];
            if (n !== 'colab_vigencias_fotos') return solicitudes;
            if (/imagen/.test(col.c)) return [{ tipo: col.tipo, imagen: FOTO_DEMO }];
            return fotos.map(tipo => ({ solicitud_id: 7, tipo }));
        };
        a.then = (o, m) => Promise.resolve({ data: datos(), error: null }).then(o, m);
        return a;
    };
    const abrir = async (extra, vista) => {
        document.body.innerHTML = '';
        rpcs = [];
        rpc = async (n, p) => {
            rpcs.push([n, p]);
            if (n === 'colab_vigencias_avisos_mios') return { data: { acceso: true, activo: false }, error: null };
            if (n === 'colab_vigencias_enlaces_crear') return { data: p.p_nums.map(x => ({ num: x, llave: 'f'.repeat(64), expira: '2027-01-16T00:00:00Z' })), error: null };
            return { data: { ok: true, num: '102', tia: '09/05/2028', ine: '2030', licencia: 'Permanente', tiene_licencia: 'Sí' }, error: null };
        };
        const filas = gente();
        abierto = Object.assign({ gente: () => filas, get, licencia2: r => r.otra, puedeEditar: true, cliente: async () => ({ from: tabla, rpc: (n, p) => rpc(n, p) }), usuario: () => 'Editora Demo', verFicha: jest.fn(), alAprobar: jest.fn() }, extra);
        await V.abrir(abierto, vista);
    };
    const $ = s => document.querySelector(s);
    const tocar = s => (typeof s === 'string' ? $(s) : s).dispatchEvent(new MouseEvent('click', { bubbles: true }));

    test('toda tarjeta filtra, y otro toque quita el filtro', async () => {
        await abrir();
        expect(document.querySelectorAll('.vig-t')).toHaveLength(6);
        expect(document.querySelectorAll('.vig-fila')).toHaveLength(3);
        tocar('.vig-t[data-k="sin_dato"]');
        expect([...document.querySelectorAll('.vig-fila')].map(x => x.dataset.num)).toEqual(['102']);
        expect($('.vig-t[data-k="sin_dato"]').classList.contains('on')).toBe(true);
        tocar('.vig-t[data-k="sin_dato"]');
        expect(document.querySelectorAll('.vig-fila')).toHaveLength(3);
        expect($('#vig-lista').innerHTML).toContain('Eva &lt;Demo&gt;');
    });
    test('quien sólo consulta no ve QR, aprobación ni avisos, y no se pide nada de eso', async () => {
        await abrir({ puedeEditar: false }, 'aprobar');
        expect($('[data-vig="qr"]')).toBeNull();
        expect($('[data-vig="qr-todos"]')).toBeNull();
        expect($('.vig-tabs [data-k="aprobar"]').hidden).toBe(true);
        expect($('#vig-avisos').hidden).toBe(true);
        expect(rpcs).toEqual([]);
        expect($('#vig-radar')).not.toBeNull();
    });
    test('aprobar sólo lo marcado, y la ficha en memoria se corrige', async () => {
        await abrir({}, 'aprobar');
        expect($('#vig-n').textContent).toBe('1');
        expect($('.vig-sol').textContent).toContain('9 may 2028');
        expect($('.vig-ya')).toBeNull();
        $('input[data-campo="licencia"]').checked = false;
        tocar('[data-vig="aprobar"]');
        await esperar(); await esperar();
        const r = rpcs.find(x => x[0] === 'colab_vigencias_resolver');
        expect(r[1]).toEqual({ p_id: 7, p_campos: ['tia'], p_nota: null, p_nombre: 'Editora Demo', p_visto: '2026-12-16T18:00:00Z' });
        expect(abierto.alAprobar).toHaveBeenCalledWith('102', { vig_credencial: '09/05/2028', vig_ine: '2030', vig_licencia: 'Permanente', licencia: 'Sí' });
        expect($('.vig-sol')).toBeNull();
    });
    test('a quien aprueba se le marca la fecha que ya venció', async () => {
        const antes = solicitudes[0].campos;
        solicitudes[0].campos = { tia: '2025-05-24', licencia: 'no_tengo' };
        await abrir({}, 'aprobar');
        solicitudes[0].campos = antes;
        expect(document.querySelectorAll('.vig-ya')).toHaveLength(1);
        expect($('.vig-cambio').textContent).toContain('Ya venció');
    });
    test('para no aprobar hay que decir por qué; si la base falla, la corrección sigue ahí', async () => {
        await abrir({}, 'aprobar');
        tocar('[data-vig="regresar"]');
        await esperar();
        expect(rpcs.some(x => x[0] === 'colab_vigencias_resolver')).toBe(false);
        $('.vig-sol-pie input').value = 'No coincide';
        rpc = async () => ({ data: null, error: { message: 'sin conexión' } });
        tocar('[data-vig="regresar"]');
        await esperar(); await esperar();
        expect($('.vig-sol')).not.toBeNull();
        expect($('[data-vig="regresar"]').disabled).toBe(false);
        expect($('#vig-toast').textContent).toContain('sin conexión');
    });
    describe('con fotos', () => {
        const REF = 'storage://employee-document-images/102/';
        let quitadas;
        beforeEach(() => {
            fotos = ['foto_tia', 'foto_ine'];
            quitadas = [];
            window.employeeDocumentUpload = {
                upload: jest.fn(async o => ({ storageReference: REF + o.kind + '-nueva.jpg' })),
                remove: jest.fn(async (c, v) => { quitadas.push(v); return true; }),
                isStorageReference: v => /^storage:/.test(v),
            };
        });
        afterEach(() => { fotos = []; delete window.employeeDocumentUpload; delete window.colabBitacora; });
        const varias = async () => { for (let i = 0; i < 12; i++) await esperar(); };

        test('se ven junto a la fecha, también la de quien sólo mandó foto, y en grande queda anotado', async () => {
            window.colabBitacora = jest.fn();
            await abrir({}, 'aprobar');
            await varias();
            expect([...document.querySelectorAll('.vig-mini')].map(b => b.dataset.t)).toEqual(['foto_tia', 'foto_ine']);
            expect($('.vig-mini img').getAttribute('src')).toBe(FOTO_DEMO);
            expect($('.vig-sol').textContent).toContain('Sólo mandó la foto');
            tocar('.vig-mini[data-t="foto_tia"]');
            await varias();
            expect($('#vig-dlg').hidden).toBe(false);
            expect($('#vig-dlg').textContent).toContain('9 may 2028');
            expect(window.colabBitacora).toHaveBeenCalledWith('documento', '102', { titulo: 'Foto de la TIA, por aprobar' });
        });
        test('al aprobar se suben sólo las marcadas, se corrige la ficha y se quita la anterior', async () => {
            await abrir({}, 'aprobar');
            const antes = rpc;
            rpc = async (n, p) => { const r = await antes(n, p); if (n === 'colab_vigencias_resolver') r.data.anteriores = { foto_tia: REF + 'credential-vieja.jpg' }; return r; };
            $('input[data-campo="foto_ine"]').checked = false;
            tocar('[data-vig="aprobar"]');
            await varias();
            const up = window.employeeDocumentUpload.upload;
            expect(up).toHaveBeenCalledTimes(1);
            expect(up.mock.calls[0][0]).toMatchObject({ employeeNumber: '102', kind: 'credential' });
            expect(up.mock.calls[0][0].file.type).toBe('image/jpeg');
            const r = rpcs.find(x => x[0] === 'colab_vigencias_resolver')[1];
            expect(r.p_campos).toEqual(['tia', 'foto_tia', 'licencia']);
            expect(r.p_fotos).toEqual({ foto_tia: REF + 'credential-nueva.jpg' });
            expect(abierto.alAprobar.mock.calls[0][1].foto_cred).toBe(REF + 'credential-nueva.jpg');
            expect(quitadas).toEqual([REF + 'credential-vieja.jpg']);
        });
        test('si la base dice que no, se borra lo subido; si se cortó la conexión, no', async () => {
            for (const [error, borradas] of [[{ code: 'P0001', message: 'no' }, 2], [{ code: '', message: 'Failed to fetch' }, 0]]) {
                quitadas.length = 0;
                await abrir({}, 'aprobar');
                rpc = async () => ({ data: null, error });
                tocar('[data-vig="aprobar"]');
                await varias();
                expect(quitadas).toHaveLength(borradas);
                expect($('.vig-sol')).not.toBeNull();
            }
        });
        test('si una foto no sube, no se aprueba nada', async () => {
            await abrir({}, 'aprobar');
            window.employeeDocumentUpload.upload.mockImplementationOnce(async () => ({ storageReference: REF + 'x.jpg' })).mockImplementationOnce(async () => { throw new Error('sin red'); });
            tocar('[data-vig="aprobar"]');
            await varias();
            expect(rpcs.some(x => x[0] === 'colab_vigencias_resolver')).toBe(false);
            expect(quitadas).toEqual([REF + 'x.jpg']);
            expect($('#vig-toast').textContent).toContain('sin red');
        });
    });
    test('sin el SQL, el radar funciona y lo demás lo dice', async () => {
        await abrir({ cliente: async () => ({ from: () => { throw new Error('x'); }, rpc: async () => ({ error: { code: 'PGRST202' } }) }) });
        expect(document.querySelectorAll('.vig-fila')).toHaveLength(3);
        tocar('.vig-tabs [data-k="aprobar"]');
        expect($('#vig-cu').textContent).toContain('db/colab_vigencias.sql');
    });
    test('la hoja para imprimir no lleva el número de empleado', () => {
        window.QRCode = Object.assign(function (caja) { caja.innerHTML = '<img src="data:qr">'; }, { CorrectLevel: { M: 0 } });
        const h = V.hojas([{ p: { num: '98765', nombre: 'Eva <Demo>', ger: 'G3' }, url: 'https://x/#' + 'f'.repeat(64), expira: '2027-01-16T18:00:00Z' }]);
        expect(h).toContain('Eva &lt;Demo&gt;');
        expect(h).not.toContain('98765');
    });
});

describe('la página del QR', () => {
    const html = leer('mis-vigencias.html');
    const codigo = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].pop()[1];
    const $ = s => document.querySelector(s);
    let pedidos, respuesta;
    const ficha = { ok: true, nombre: 'Ana Demo', tia: '12/1/26', ine: '2031', licencia: 'Permanente', tiene_licencia: 'si', ultima: null };
    let camaras;
    const cargar = llave => {
        camaras = {};
        // El recuadro de la foto tiene sus propias pruebas (documento-foto.test.js).
        window.DocumentoFoto = { conectar: o => { o.contenedor.innerHTML = '<div class="df-vacia"><span></span></div>'; camaras[o.contenedor.dataset.foto] = o.alCambiar; } };
        document.body.innerHTML = '<p id="sub"></p><main id="main"></main>';
        history.replaceState(null, '', '/mis-vigencias.html#' + llave);
        pedidos = [];
        window.ColabVigencias = V;
        window.SUPABASE_URL = 'https://base'; window.SUPABASE_ANON_KEY = 'anon';
        window.scrollTo = () => {};
        window.fetch = async (u, o) => { pedidos.push([u.split('/').pop(), JSON.parse(o.body)]); return { ok: true, json: async () => respuesta(u) }; };
        // eslint-disable-next-line no-new-func
        new Function(codigo)();
    };
    const entrar = async num => {
        $('#num').value = num;
        $('#f').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await esperar(); await esperar();
    };
    const tocar = s => $(s).dispatchEvent(new MouseEvent('click', { bubbles: true }));

    test('sin una llave completa no pide nada', () => {
        cargar('abc');
        expect($('#num')).toBeNull();
        expect($('main').textContent).toContain('ya no sirve');
        expect(pedidos).toEqual([]);
    });
    test('con otro número no enseña nada', async () => {
        respuesta = () => ({ ok: false, error: 'numero' });
        cargar('a'.repeat(64));
        await entrar('5');
        expect($('.doc')).toBeNull();
        expect($('#e-num').textContent).toContain('no corresponde');
    });
    test('lo vencido se abre solo, y se manda sólo lo que cambió', async () => {
        respuesta = u => (/abrir$/.test(u) ? ficha : { ok: true });
        cargar('a'.repeat(64));
        await entrar('100');
        expect($('#sub').textContent).toBe('Ana Demo');
        expect($('#ed-tia').hidden).toBe(false);
        expect($('#ed-ine').hidden).toBe(true);
        tocar('#enviar');
        await esperar();
        expect(pedidos).toHaveLength(1);
        expect($('#e').textContent).toContain('No cambiaste nada');
        $('#v-tia').value = '2028-02-10';
        tocar('[data-ed="ine"]');
        tocar('[data-ed="licencia"]');
        tocar('[data-lic="no_tengo"]');
        tocar('#enviar');
        await esperar(); await esperar();
        expect(pedidos[1]).toEqual(['colab_vigencias_enviar', { p_llave: 'a'.repeat(64), p_num: '100', p_campos: { tia: '2028-02-10', licencia: 'no_tengo' } }]);
        expect($('.listo').textContent).toContain('10 feb 2028');
    });
    test('un año mal escrito no sale', async () => {
        respuesta = () => ficha;
        cargar('a'.repeat(64));
        await entrar('100');
        tocar('[data-ed="ine"]');
        $('#v-ine').value = '31';
        tocar('#enviar');
        await esperar();
        expect(pedidos).toHaveLength(1);
        expect($('#e').textContent).toContain('cuatro cifras');
    });
    describe('con fotos', () => {
        const sin = { foto_tia: false, foto_ine: true, foto_ine_rev: false, foto_licencia: false };
        const F = 'data:image/jpeg;base64,/9j/AAAA';
        const abrirCon = async extra => {
            respuesta = u => (/abrir$/.test(u) ? Object.assign({}, ficha, { fotos: sin }, extra) : { ok: true });
            cargar('a'.repeat(64));
            await entrar('100');
        };
        test('manda la fecha y la foto juntas', async () => {
            await abrirCon();
            expect(Object.keys(camaras)).toEqual(['foto_tia']);
            expect($('[data-doc="tia"] .falta').textContent).toContain('falta la foto');
            expect($('[data-doc="ine"] .falta')).toBeNull();
            $('#v-tia').value = '2028-02-10';
            camaras.foto_tia(F);
            tocar('#enviar');
            await esperar(); await esperar();
            expect(pedidos[1][1]).toMatchObject({ p_campos: { tia: '2028-02-10' }, p_fotos: { foto_tia: F } });
            expect($('.listo').textContent).toContain('Foto de tu TIA: recibida');
        });
        test('sin la foto pregunta una vez y deja enviar', async () => {
            await abrirCon();
            $('#v-tia').value = '2028-02-10';
            tocar('#enviar');
            await esperar();
            expect(pedidos).toHaveLength(1);
            expect($('#e').textContent).toContain('Falta la foto de: TIA');
            expect($('#enviar').textContent).toBe('Enviar sin foto');
            tocar('#enviar');
            await esperar(); await esperar();
            expect(pedidos[1][1]).not.toHaveProperty('p_fotos');
        });
        test('una fecha que ya pasó se avisa al escribirla y se pregunta antes de enviar', async () => {
            await abrirCon();
            camaras.foto_tia(F);
            const escribir = v => { $('#v-tia').value = v; $('#v-tia').dispatchEvent(new Event('input', { bubbles: true })); };
            escribir('2025-05-24');
            expect($('#paso-tia').textContent).toContain('ya pasó');
            tocar('#enviar');
            await esperar();
            expect(pedidos).toHaveLength(1);
            expect($('#e').textContent).toContain('Ya venció: TIA (24 may 2025)');
            expect($('#e').textContent).not.toContain('Falta la foto');
            expect($('#enviar').textContent).toBe('Sí, enviar así');
            // Cambia la fecha: se vuelve a preguntar si también ya pasó, y con una vigente no.
            escribir('2025-05-25');
            expect($('#enviar').textContent).toBe('Enviar para revisión');
            tocar('#enviar');
            await esperar();
            expect(pedidos).toHaveLength(1);
            tocar('#enviar');
            await esperar(); await esperar();
            expect(pedidos[1][1].p_campos).toEqual({ tia: '2025-05-25' });
        });
        test('con fecha vigente no hay aviso de vencida', async () => {
            await abrirCon();
            camaras.foto_tia(F);
            $('#v-tia').value = '2045-01-01';
            $('#v-tia').dispatchEvent(new Event('input', { bubbles: true }));
            expect($('#paso-tia')).toBeNull();
            tocar('[data-ed="ine"]');
            $('#v-ine').value = '20';
            $('#v-ine').dispatchEvent(new Event('input', { bubbles: true }));
            expect($('#paso-ine')).toBeNull();
            $('#v-ine').value = '2031';
            tocar('#enviar');
            await esperar(); await esperar();
            expect(pedidos[1][1].p_campos).toEqual({ tia: '2045-01-01' });
        });
        test('se puede mandar sólo la foto; la de la licencia no, si dice que no tiene', async () => {
            await abrirCon();
            tocar('[data-ed="licencia"]');
            camaras.foto_tia(F);
            camaras.foto_licencia(F);
            tocar('[data-lic="no_tengo"]');
            expect($('#fotos-licencia').hidden).toBe(true);
            tocar('#enviar');
            await esperar(); await esperar();
            expect(pedidos[1][1]).toMatchObject({ p_campos: { licencia: 'no_tengo' }, p_fotos: { foto_tia: F } });
            expect(pedidos[1][1].p_fotos).not.toHaveProperty('foto_licencia');
        });
        test('con una en revisión, compara con lo que ya mandó', async () => {
            await abrirCon({ ultima: { estado: 'pendiente', campos: { tia: '2028-02-10' }, fotos: ['foto_tia'] } });
            expect($('.aviso').textContent).toContain('Foto de tu TIA: recibida');
            expect($('[data-doc="tia"] .falta')).toBeNull();
            tocar('[data-ed="tia"]');
            expect($('#v-tia').value).toBe('2028-02-10');
            expect($('.df-vacia').textContent).toContain('Ya mandaste esta foto');
            tocar('#enviar');
            await esperar();
            expect($('#e').textContent).toContain('No cambiaste nada');
            $('#v-tia').value = '2028-02-11';
            tocar('#enviar');
            await esperar(); await esperar();
            expect(pedidos[1][1].p_campos).toEqual({ tia: '2028-02-11' });
        });
        test('si la base no pudo con una foto, dice cuál y no se pierde lo escrito', async () => {
            await abrirCon();
            respuesta = () => ({ ok: false, error: 'foto', campo: 'foto_tia' });
            $('#v-tia').value = '2028-02-10';
            camaras.foto_tia(F);
            tocar('#enviar');
            await esperar(); await esperar();
            expect($('#e').textContent).toContain('foto de tu TIA (frente)');
            expect($('#v-tia').value).toBe('2028-02-10');
            expect($('#enviar').disabled).toBe(false);
        });
        test('mientras la base no reciba fotos, no se ofrecen', async () => {
            await abrirCon({ fotos: undefined });
            expect(camaras).toEqual({});
            expect($('.falta')).toBeNull();
        });
    });
    test('no carga nada de otros sitios y el servidor sí la entrega', () => {
        expect(html).not.toMatch(/(?:src|href)="(?:https?:)?\/\//);
        expect(html).toContain('noindex');
        expect(html).toContain('no-referrer');
        expect(require('../lib/archivos-publicos').esPublico('/mis-vigencias.html')).toBe(true);
    });
});

describe('cómo se conecta', () => {
    const index = leer('index.html');
    const sql = leer('db/colab_vigencias.sql');
    test('la ficha ya encuentra la columna real de la TIA', () => {
        const pats = /vig_credencial:\s+find\(([^)]*)\)/.exec(index)[1].split(',').map(x => new RegExp(x.trim().slice(1, -1), 'i'));
        expect(pats.some(p => p.test('Vigencia de la TIA'))).toBe(true);
        expect(pats.some(p => p.test('Vigencia de INE') || p.test('Licencia Vigencia'))).toBe(false);
    });
    test('botón, archivo y aviso', () => {
        expect(index).toContain('onclick="colabAbrirVigencias()"');
        expect(index).toMatch(/js\/colab-vigencias\.js\?v=/);
        expect(index).toContain("searchParams.get('vigencias')");
        expect(leer('sw.js')).toContain('aifa-abrir-vigencias');
        const f = leer('supabase/functions/agenda-alertas/index.ts');
        expect(f).toContain("f.tipo.startsWith('colab_')");
        expect(f).toContain('?vigencias=aprobar#colaboradores');
        expect(leer('db/seguimiento_resumen_diario.sql')).toContain("NOT LIKE 'colab\\_%'");
    });
    test('el público sólo puede abrir y enviar; la llave nunca se guarda', () => {
        const anon = [...sql.matchAll(/GRANT EXECUTE ON FUNCTION public\.(\w+)\([^;]*TO ([^;]+);/g)].filter(m => /anon/.test(m[2])).map(m => m[1]).sort();
        expect(anon).toEqual(['colab_vigencias_abrir', 'colab_vigencias_enviar']);
        expect(sql).toContain("encode(sha256(convert_to(llave, 'UTF8')), 'hex')");
        expect(sql).not.toMatch(/GRANT (?:ALL|INSERT|UPDATE|DELETE)/);
    });
    test('las fotos: sólo las leen los editores, al público nunca se le devuelven y se borran al revisarlas', () => {
        expect(sql).toContain('ALTER TABLE public.colab_vigencias_fotos ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('REVOKE ALL ON public.colab_vigencias_fotos FROM PUBLIC, anon, authenticated');
        const abrirSql = /FUNCTION public\.colab_vigencias_abrir[\s\S]*?\n\$\$;/.exec(sql)[0];
        expect(abrirSql).not.toContain('imagen');
        expect(abrirSql).not.toMatch(/'foto_\w+', x\./);
        expect(/FUNCTION public\.colab_vigencias_resolver[\s\S]*?\n\$\$;/.exec(sql)[0]).toContain('DELETE FROM public.colab_vigencias_fotos WHERE solicitud_id = p_id');
        // Los tipos con que se suben son los que acepta el almacén.
        const tipos = Object.keys(require('../js/employee-document-upload.js').TYPES);
        [...leer('js/colab-vigencias.js').matchAll(/kind: '(\w+)', campo: '(\w+)'/g)].forEach(m => {
            expect(tipos).toContain(m[1]);
            expect(sql).toContain("'" + m[1] + "'");
            expect(index).toContain("field: '" + m[2] + "'");
        });
    });
});
