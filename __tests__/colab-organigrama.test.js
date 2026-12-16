/**
 * @jest-environment jsdom
 *
 * Organigrama de Colaboradores: cada quien en el área donde trabaja de verdad
 * (su comisión; si no tiene, su plaza), el titular sacado del puesto o fijado
 * a mano, y «Solo cargos» sin un solo nombre.
 *
 * Los nombres de aquí son inventados.
 */
const fs = require('fs');
const path = require('path');

const cat = require('../js/colaboradores-catalogos.js');
global.ColaboradoresCatalogos = cat;
const policy = require('../js/colaboradores-directory-policy.js');
const org = require('../js/colab-organigrama.js');

const SSO = 'Subdirección de Seguridad Operacional';
const GSO = 'Gerencia de Seguridad Operacional';
const FAUNA = 'Coordinación de Control de Fauna';
const CARGA = 'Gerencia de Carga';
const SSC = 'Subdirección de Servicios Conexos';

let n = 0;
function fila(extra) {
    n++;
    return Object.assign({
        num: String(1000 + n), nombre: 'Persona Prueba ' + n, puesto: 'Profesional Ejecutivo Aeroportuario', nivel: 'N4',
        estatus: 'Activo', comisionado: '0',
        direccion: 'Dirección de Operación', subdireccion: '', gerencia: '', coordinacion: '',
        direccion_comisionado: '', subdireccion_comisionado: '', gerencia_comisionado: '', coordinacion_comisionado: '',
    }, extra);
}
const get = (r, k) => (k in r ? r[k] : null);
const clave = ruta => org.claveDe(Object.assign({ direccion: '', subdireccion: '', gerencia: '', coordinacion: '' }, ruta));
const modelo = (filas, titulares) => org.construirModelo(filas, { get, policy, titulares: titulares || new Map() });

describe('dónde trabaja cada quien', () => {
    test('sin comisión queda en su plaza, y la plaza llena lo de arriba aunque no se haya capturado', () => {
        const u = org.ubicar(fila({ coordinacion: FAUNA }), get);
        expect(u.origen).toBe('plaza');
        expect(u.ruta).toEqual({ direccion: 'Dirección de Operación', subdireccion: SSO, gerencia: GSO, coordinacion: FAUNA });
    });

    test('la comisión manda cuando dice otra área', () => {
        const u = org.ubicar(fila({ gerencia: GSO, comisionado: '1', gerencia_comisionado: CARGA }), get);
        expect(u.origen).toBe('comision');
        expect(u.ruta.subdireccion).toBe(SSC);
        expect(u.ruta.gerencia).toBe(CARGA);
    });

    test('una comisión que sólo repite lo de arriba no le quita el detalle de su plaza', () => {
        const u = org.ubicar(fila({ coordinacion: FAUNA, direccion_comisionado: 'Dirección de Operación' }), get);
        expect(u.ruta.coordinacion).toBe(FAUNA);
        expect(u.origen).toBe('plaza');
    });

    test('lo capturado fuera del catálogo no se pierde: cuelga de su área de arriba', () => {
        const m = modelo([fila({ gerencia: GSO, coordinacion: 'Coordinación Inventada' })]);
        const libre = m.nodos.get(clave({ direccion: 'Dirección de Operación', subdireccion: SSO, gerencia: GSO, coordinacion: 'Coordinación Inventada' }));
        expect(libre).toBeTruthy();
        expect(libre.libre).toBe(true);
        expect(libre.padre.nombre).toBe(GSO);
    });

    test('quien no tiene área queda «por acomodar»', () => {
        const m = modelo([fila({ direccion: '', direccion_comisionado: '----' })]);
        expect(m.sinArea).toHaveLength(1);
    });

    test('cuenta a la misma gente que el Resumen: fuera bajas; las vacantes son plazas, no personas', () => {
        const m = modelo([
            fila({ gerencia: CARGA }),
            fila({ gerencia: CARGA, estatus: 'Baja' }),
            fila({ gerencia: CARGA, nombre: 'VACANTE', num: '', puesto: 'Gerente de Carga' }),
        ]);
        const g = m.nodos.get(clave({ direccion: 'Dirección de Operación', subdireccion: SSC, gerencia: CARGA }));
        expect(g.personas).toHaveLength(1);
        expect(g.vacantes).toEqual([{ puesto: 'Gerente de Carga' }]);
        expect(m.personas).toHaveLength(1);
    });
});

describe('a cargo de quién', () => {
    test('el titular sale del puesto de mando del nivel', () => {
        const m = modelo([
            fila({ gerencia: CARGA, nombre: 'Ana Integrante' }),
            fila({ gerencia: CARGA, nombre: 'Beto Gerente', puesto: 'Gerente de Carga', nivel: 'N32' }),
        ]);
        const g = m.nodos.get(clave({ direccion: 'Dirección de Operación', subdireccion: SSC, gerencia: CARGA }));
        expect(g.titular.persona.nombre).toBe('Beto Gerente');
        expect(g.titular.encargado).toBe(false);
    });

    test('un titular fijado a mano manda, y si su puesto no lo dice sale como «Enc.»', () => {
        const a = fila({ gerencia: CARGA, nombre: 'Carla Encargada' });
        const filas = [a, fila({ gerencia: CARGA })];
        const k = clave({ direccion: 'Dirección de Operación', subdireccion: SSC, gerencia: CARGA });
        const m = modelo(filas, new Map([[k, a.num]]));
        const g = m.nodos.get(k);
        expect(g.titular.persona.nombre).toBe('Carla Encargada');
        expect(g.titular.fijo).toBe(true);
        expect(g.titular.encargado).toBe(true);
        expect(org.dibujarLienzo(m, { modo: 'personas' })).toContain('Enc. Gerencia de Carga');
    });

    test('sin nadie al mando, el área dice Vacante o Sin titular', () => {
        const m = modelo([fila({ gerencia: CARGA, nombre: 'VACANTE', num: '', puesto: 'Gerente de Carga' })]);
        const g = m.nodos.get(clave({ direccion: 'Dirección de Operación', subdireccion: SSC, gerencia: CARGA }));
        expect(g.titular).toBeNull();
        expect(org.dibujarLienzo(m, { modo: 'personas' })).toMatch(/Gerencia de Carga<\/div><div class="og-nombre">Vacante/);
    });

    test('el orden de niveles: Director > Subdirector > Gerente > N7 > N4', () => {
        expect(org.puntajeNivel('K11')).toBeGreaterThan(org.puntajeNivel('M33'));
        expect(org.puntajeNivel('M33')).toBeGreaterThan(org.puntajeNivel('N32'));
        expect(org.puntajeNivel('N32')).toBeGreaterThan(org.puntajeNivel('N7'));
        expect(org.puntajeNivel('N7')).toBeGreaterThan(org.puntajeNivel('N4'));
    });
});

describe('reacomodar', () => {
    const rutaCarga = { direccion: 'Dirección de Operación', subdireccion: SSC, gerencia: CARGA, coordinacion: '' };

    test('a otra área: queda comisionado ahí, con «----» donde esa área no tiene nivel', () => {
        const cambios = org.cambiosParaMover(fila({ gerencia: GSO, coordinacion_comisionado: FAUNA }), get, rutaCarga);
        const por = Object.fromEntries(cambios.map(c => [c.campo, c.valor_nuevo]));
        expect(por).toEqual({
            comisionado: '1', direccion_comisionado: 'Dirección de Operación', subdireccion_comisionado: SSC,
            gerencia_comisionado: CARGA, coordinacion_comisionado: '----',
        });
        // Un nivel que ya estaba vacío no se reescribe: no hay cambios de mentira en el historial.
        const sinCoord = org.cambiosParaMover(fila({ gerencia: GSO }), get, rutaCarga).map(c => c.campo);
        expect(sinCoord).not.toContain('coordinacion_comisionado');
    });

    test('de vuelta a su plaza: deja de estar comisionado y se limpia la comisión', () => {
        const r = fila({ subdireccion: SSC, gerencia: CARGA, comisionado: '1', gerencia_comisionado: GSO, subdireccion_comisionado: SSO });
        const cambios = org.cambiosParaMover(r, get, rutaCarga);
        const por = Object.fromEntries(cambios.map(c => [c.campo, c.valor_nuevo]));
        expect(por).toEqual({ comisionado: '0', subdireccion_comisionado: null, gerencia_comisionado: null });
    });

    test('llevarlo a un área de arriba de su plaza sí se nota (la comisión marcada manda)', () => {
        const r = fila({ coordinacion: FAUNA });
        const destino = { direccion: 'Dirección de Operación', subdireccion: SSO, gerencia: GSO, coordinacion: '' };
        const cambios = org.cambiosParaMover(r, get, destino);
        cambios.forEach(c => { r[c.campo] = c.valor_nuevo; });
        expect(org.ubicar(r, get).ruta).toEqual(destino);
    });
});

describe('solo cargos', () => {
    const filas = () => [
        fila({ gerencia: CARGA, nombre: 'Daniela Secreta', puesto: 'Gerente de Carga', nivel: 'N32', foto: 'https://ejemplo.invalid/f.jpg' }),
        fila({ gerencia: CARGA, nombre: 'Esteban Reservado' }),
    ];

    test('el organigrama de cargos no lleva nombres ni fotos', () => {
        const m = modelo(filas());
        const html = org.dibujarLienzo(m, { modo: 'cargos', fotoBase: 'https://ejemplo.invalid/' });
        expect(html).toContain('Gerente de Carga');
        expect(html).not.toMatch(/Daniela|Esteban|<img/);
        const k = clave({ direccion: 'Dirección de Operación', subdireccion: SSC, gerencia: CARGA });
        const panel = org.dibujarPanel(m, k, { modo: 'cargos' });
        expect(panel).toContain('Profesional Ejecutivo Aeroportuario');
        expect(panel).not.toMatch(/Daniela|Esteban|<img/);
    });

    test('con personas sí se ven nombre y foto', () => {
        const html = org.dibujarLienzo(modelo(filas()), { modo: 'personas' });
        expect(html).toContain('Daniela Secreta');
        expect(html).toContain('https://ejemplo.invalid/f.jpg');
    });

    test('lo escrito se escapa', () => {
        const html = org.dibujarLienzo(modelo([fila({ gerencia: CARGA, nombre: '<img src=x onerror=alert(1)>', puesto: 'Gerente de Carga' })]), { modo: 'personas' });
        expect(html).not.toContain('<img src=x');
    });
});

describe('la pantalla', () => {
    test('se abre con el botón de Colaboradores, sin pedir nada a otro servicio', async () => {
        document.body.innerHTML = '<div id="colaboradores-section"></div>';
        const guardados = [];
        const filasPrueba = [fila({ gerencia: CARGA, puesto: 'Gerente de Carga' }), fila({ gerencia: GSO })];
        await org.abrir({
            contenedor: document.getElementById('colaboradores-section'),
            cargar: async () => filasPrueba,
            get, columna: k => k, policy, puedeEditar: true,
            cliente: async () => null,
            guardar: async (num, cambios) => guardados.push({ num, cambios }),
            historial: async () => {},
            fotoBase: '', fotoExts: ['jpg'],
        });
        const tarjetas = document.querySelectorAll('#og-lienzo .og-t');
        expect(tarjetas.length).toBeGreaterThan(20);
        expect(document.getElementById('og-resumen').textContent).toMatch(/^2 personas/);
        expect(document.getElementById('og-aviso').textContent).toMatch(/colab_organigrama\.sql/);
        const gerencia = Array.from(tarjetas).find(t => t.textContent.includes('Gerencia de Carga'));
        gerencia.click();
        expect(document.getElementById('og-panel').hidden).toBe(false);
        expect(document.getElementById('og-panel').textContent).toContain('Gerencia de Carga');
    });

    const abrirCon = async (filas, extra) => {
        document.body.innerHTML = '<div id="colaboradores-section"></div>';
        const lecturas = { n: 0 };
        await org.abrir(Object.assign({
            contenedor: document.getElementById('colaboradores-section'),
            cargar: async () => { lecturas.n++; return filas; },
            get, columna: k => k, policy, puedeEditar: true,
            cliente: async () => null,
            guardar: async () => {},
            historial: async () => {},
            fotoBase: '', fotoExts: ['jpg'],
        }, extra));
        return lecturas;
    };
    const tocar = k => Array.from(document.querySelectorAll('#og-lienzo .og-t')).find(t => t.dataset.clave === k).click();
    const boton = txt => Array.from(document.querySelectorAll('#og-dialogo button')).find(b => b.textContent === txt);
    const espera = ms => new Promise(r => setTimeout(r, ms));
    const kGSO = clave({ direccion: 'Dirección de Operación', subdireccion: SSO, gerencia: GSO });
    const kCarga = clave({ direccion: 'Dirección de Operación', subdireccion: SSC, gerencia: CARGA });

    test('cambiar de área: ⇄ y luego tocar el área; se ve al instante, sin volver a bajar el directorio', async () => {
        const persona = fila({ gerencia: GSO, nombre: 'Fer Movible' });
        const guardados = [];
        let soltar;
        const lecturas = await abrirCon([persona], {
            guardar: (num, cambios) => { guardados.push({ num, cambios }); return new Promise(r => { soltar = r; }); },
        });
        tocar(kGSO);
        document.querySelector('#og-panel [data-acc=colocar]').click();
        expect(document.getElementById('og-colocar').hidden).toBe(false);
        tocar(kCarga);
        boton('Como integrante').click();
        await espera(0);
        // Todavía guardando y ya se ve en su área nueva.
        expect(document.getElementById('og-panel').textContent).toContain('Fer Movible');
        expect(document.getElementById('og-panel').textContent).toContain('Gerencia de Carga');
        expect(guardados).toHaveLength(1);
        expect(Object.fromEntries(guardados[0].cambios.map(c => [c.campo, c.valor_nuevo]))).toMatchObject({ comisionado: '1', gerencia_comisionado: CARGA });
        soltar();
        await espera(5);
        expect(document.getElementById('og-toast').textContent).toMatch(/^Listo: Fer Movible quedó en Gerencia de Carga/);
        expect(lecturas.n).toBe(1);
    });

    test('si la base no lo guarda, regresa a donde estaba y lo dice', async () => {
        const persona = fila({ gerencia: GSO, nombre: 'Gil Rebotado' });
        await abrirCon([persona], { guardar: async () => { throw new Error('sin permiso'); } });
        tocar(kGSO);
        document.querySelector('#og-panel [data-acc=colocar]').click();
        tocar(kCarga);
        boton('Como integrante').click();
        await espera(10);
        expect(persona.gerencia_comisionado).toBe('');
        expect(org.ubicar(persona, get).ruta.gerencia).toBe(GSO);
        expect(document.getElementById('og-toast').textContent).toMatch(/No se guardó y quedó como estaba: sin permiso/);
    });

    test('agregar desde el área a alguien que no salía en el organigrama', async () => {
        const oculta = fila({ gerencia: '', direccion: 'Dirección de Operación', nombre: 'Hilda Oculta', pertenece_direccion: false });
        const guardados = [];
        await abrirCon([fila({ gerencia: CARGA, puesto: 'Gerente de Carga' }), oculta], {
            guardar: async (num, cambios) => { guardados.push(cambios); },
        });
        expect(document.getElementById('og-resumen').textContent).toMatch(/^1 personas/);
        tocar(kCarga);
        const input = document.querySelector('#og-panel [data-agregar]');
        input.value = 'hilda';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await espera(160);
        const fila1 = document.querySelector('#og-panel .og-agr-res button[data-num]');
        expect(fila1.textContent).toMatch(/Hilda Oculta.*No aparece: sin palomita de la Dirección/);
        fila1.click();
        await espera(0);
        expect(document.getElementById('og-dialogo').textContent).toMatch(/pertenece a la Dirección de Operación/);
        boton('Como integrante').click();
        await espera(5);
        const por = Object.fromEntries(guardados[0].map(c => [c.campo, c.valor_nuevo]));
        expect(por).toMatchObject({ pertenece_direccion: true, gerencia_comisionado: CARGA });
        expect(document.getElementById('og-resumen').textContent).toMatch(/^2 personas/);
        expect(document.getElementById('og-panel').textContent).toContain('Hilda Oculta');
    });

    test('«Agregar persona» sugiere primero a quien no aparece', async () => {
        await abrirCon([fila({ gerencia: CARGA }), fila({ direccion: '', nombre: 'Iris Sinarea' })]);
        expect(document.getElementById('og-agregar-btn').hidden).toBe(false);
        document.getElementById('og-agregar-btn').click();
        expect(document.getElementById('og-dialogo').textContent).toMatch(/No aparecen en el organigrama \(1\).*Iris Sinarea/);
        document.querySelector('#og-dialogo button[data-num]').click();
        expect(document.getElementById('og-colocar').textContent).toContain('Iris Sinarea');
    });

    test('arrastrar el fondo mueve la vista y no selecciona nada', async () => {
        await abrirCon([fila({ gerencia: CARGA })]);
        document.querySelector('#og-panel [data-acc=cerrar-panel]')?.click();
        const s = document.getElementById('og-scroll');
        const ev = (tipo, x, y, target) => {
            const e = new Event(tipo, { bubbles: true, cancelable: true });
            Object.assign(e, { pointerType: 'mouse', button: 0, clientX: x, clientY: y, pointerId: 1 });
            (target || s).dispatchEvent(e);
        };
        s.setPointerCapture = () => {};
        const t = Array.from(document.querySelectorAll('#og-lienzo .og-t')).find(x => x.dataset.clave === kCarga);
        ev('pointerdown', 300, 300, t);
        ev('pointermove', 200, 250);
        expect(s.classList.contains('og-paneando')).toBe(true);
        ev('pointerup', 200, 250);
        t.click();
        expect(document.getElementById('og-panel').hidden).toBe(true);
        t.click();
        expect(document.getElementById('og-panel').hidden).toBe(false);
    });

    test('moverse y acercar es un solo transform (sin volver a acomodar el organigrama)', async () => {
        await abrirCon([fila({ gerencia: CARGA })]);
        const l = document.getElementById('og-lienzo');
        document.querySelector('[data-zoom="todo"]').click();
        document.querySelector('[data-zoom="+"]').click();
        expect(l.getAttribute('style') || '').not.toMatch(/(^|;)\s*zoom\s*:/);
        expect(l.style.transform).toMatch(/^translate\(-?\d+px, ?-?\d+px\) scale\([\d.]+\)$/);
        const z = parseFloat(l.style.transform.match(/scale\(([\d.]+)\)/)[1]);
        expect(document.getElementById('og-zoom-v').textContent).toBe(Math.round(z * 100) + '%');
        expect(document.getElementById('og-caja-zoom')).toBeNull();
        expect(document.getElementById('og-scroll').scrollLeft).toBe(0);
    });

    test('con el teclado: + acerca, − aleja, flechas recorren', async () => {
        await abrirCon([fila({ gerencia: CARGA })]);
        const l = document.getElementById('og-lienzo');
        const escala = () => parseFloat(l.style.transform.match(/scale\(([\d.]+)\)/)[1]);
        const tecla = (key) => document.getElementById('og-scroll').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        document.querySelector('[data-zoom="todo"]').click();
        const z0 = escala();
        tecla('-');
        expect(escala()).toBeLessThan(z0);
        tecla('+'); tecla('+');
        expect(escala()).toBeGreaterThan(z0);
        const antes = l.style.transform;
        tecla('ArrowLeft');
        expect(l.style.transform).not.toBe(antes);
    });

    test('la rueda siempre acerca o aleja, gire como gire; con Mayús no', async () => {
        await abrirCon([fila({ gerencia: CARGA })]);
        const s = document.getElementById('og-scroll');
        // La escala exacta (el % en pantalla va redondeado).
        const v = () => parseFloat((document.getElementById('og-lienzo').style.transform.match(/scale\(([\d.]+)\)/) || [0, 1])[1]);
        document.querySelector('[data-zoom="todo"]').click();   // arranca lejos de los límites
        for (let i = 0; i < 4; i++) document.querySelector('[data-zoom="-"]').click();
        const girar = async (o) => {
            s.dispatchEvent(new WheelEvent('wheel', Object.assign({ clientX: 10, clientY: 10, bubbles: true, cancelable: true }, o)));
            await new Promise(r => setTimeout(r, 80));
        };
        let antes = v();
        for (const o of [{ deltaY: -100 }, { deltaY: -102.4 }, { deltaY: -8.33 }, { deltaY: -3, deltaMode: 1 }, { deltaY: -4, ctrlKey: true }]) {
            await girar(o);
            expect(v()).toBeGreaterThan(antes);
            antes = v();
        }
        await girar({ deltaY: 120 });
        expect(v()).toBeLessThan(antes);
        antes = v();
        await girar({ deltaY: 100, shiftKey: true });
        expect(v()).toBe(antes);
    });

    test('sin permiso de edición no hay nada que arrastrar ni botones de mover', async () => {
        document.body.innerHTML = '<div id="colaboradores-section"></div>';
        await org.abrir({
            contenedor: document.getElementById('colaboradores-section'),
            cargar: async () => [fila({ gerencia: CARGA, puesto: 'Gerente de Carga' })],
            get, columna: k => k, policy, puedeEditar: false,
            cliente: async () => null, guardar: async () => { throw new Error('no debía guardar'); }, historial: async () => {},
            fotoBase: '', fotoExts: ['jpg'],
        });
        expect(document.querySelectorAll('#og-lienzo [draggable=true]')).toHaveLength(0);
        expect(document.getElementById('og-aviso').textContent).toMatch(/Solo consulta/);
    });

    test('index.html tiene el botón y carga el módulo después de los catálogos', () => {
        const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
        expect(html).toContain('onclick="colabAbrirOrganigrama()"');
        expect(html.indexOf('js/colab-organigrama.js')).toBeGreaterThan(html.indexOf('js/colaboradores-catalogos.js'));
        expect(html).toContain('window.colabAbrirOrganigrama = function()');
    });

    test('la tabla de titulares sólo la leen quienes ven Colaboradores y la cambian sus editores', () => {
        const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'colab_organigrama.sql'), 'utf8');
        expect(sql).toMatch(/FOR SELECT TO authenticated USING \(\(SELECT public\.colab_puede_ver\(\)\)\)/);
        expect(sql).toMatch(/FOR INSERT TO authenticated WITH CHECK \(\(SELECT public\.is_colab_editor\(\)\)\)/);
        expect(sql).toMatch(/REVOKE ALL ON public\.colab_organigrama_titulares FROM anon/);
    });
});

/* ── Acomodar áreas: que una dependa de otra, agregar y borrar tarjetas ── */
describe('áreas acomodadas a mano', () => {
    const DO = 'Dirección de Operación';
    const SUELTA = 'Coord. Control de Fauna';                 // la misma que FAUNA, capturada de otra forma
    const kFauna = clave({ direccion: DO, subdireccion: SSO, gerencia: GSO, coordinacion: FAUNA });
    const kSuelta = clave({ direccion: DO, coordinacion: SUELTA });
    const kCarga = clave({ direccion: DO, subdireccion: SSC, gerencia: CARGA });
    const kGSO = clave({ direccion: DO, subdireccion: SSO, gerencia: GSO });
    const gente = () => [
        fila({ coordinacion: FAUNA }), fila({ coordinacion: SUELTA }), fila({ coordinacion: SUELTA }),
        fila({ coordinacion: 'Rampa Inventada' }),
    ];
    const con = (filas, areas) => org.construirModelo(filas, { get, policy, titulares: new Map(), areas });

    test('detecta la duplicada, y no confunde «Turno 1» con «Turno 2» ni a un área con la que tiene a su cargo', () => {
        const m = con(gente());
        expect(m.parecidas.map(p => [p.a.clave, p.b.clave].sort())).toEqual([[kFauna, kSuelta].sort()]);
        expect(org.parecido('Coordinación de Turno 1', 'Coordinación de Turno 2')).toBe(0);
        expect(org.parecido('Rampa Norte', 'Rampa Sur')).toBeLessThan(0.8);
        const hija = con([fila({ gerencia: CARGA, coordinacion: 'Coordinación de Carga' })]);
        expect(hija.parecidas).toEqual([]);
    });

    test('tarjeta borrada: su gente cae en la otra, también la que llegue después (y las reglas viejas de «unir» se respetan)', () => {
        const regla = [{ clave: kSuelta, accion: 'mover', unir: true, ruta: { direccion: DO, subdireccion: SSO, gerencia: GSO, coordinacion: FAUNA } }];
        const m = con(gente().concat(fila({ coordinacion: SUELTA })), regla);
        expect(m.nodos.has(kSuelta)).toBe(false);
        expect(m.nodos.get(kFauna).personas).toHaveLength(4);
        expect(m.parecidas).toEqual([]);
    });

    const nodo = (m, nombre) => [...m.nodos.values()].find(x => x.nombre === nombre);
    const depende = (m, a, b) => ({ clave: nodo(m, a).clave, accion: 'mover', ruta: { padre: nodo(m, b).ruta }, origen: nodo(m, a).ruta });

    test('depender: la tarjeta se conserva con su gente y sus áreas; sólo cambia de quién cuelga', () => {
        const filas = gente();
        const m0 = con(filas);
        // Una coordinación bajo otra coordinación, y una gerencia con coordinaciones bajo otra gerencia.
        const reglas = [depende(m0, SUELTA, FAUNA), depende(m0, GSO, CARGA)];
        const m = con(filas, reglas);
        expect(m.nodos.size).toBe(m0.nodos.size);                       // ninguna tarjeta desaparece
        expect(nodo(m, SUELTA).personas).toHaveLength(2);
        expect(nodo(m, SUELTA).padre).toBe(nodo(m, FAUNA));
        expect(nodo(m, FAUNA).personas).toHaveLength(1);
        expect(nodo(m, GSO).padre).toBe(nodo(m, CARGA));
        expect(nodo(m, FAUNA).padre).toBe(nodo(m, GSO));
        expect(org.caminoDe(nodo(m, SUELTA))).toEqual([DO, SSC, CARGA, GSO, FAUNA, SUELTA]);
        expect(nodo(m, CARGA).total).toBe(3);
        const html = org.dibujarLienzo(m, { modo: 'personas' });
        m.nodos.forEach(n => { if (org.caminoDe(n)[0] === DO) expect(html.split('data-clave="' + n.clave + '"').length).toBe(2); });
    });

    test('el orden en que se guardaron las reglas no importa', () => {
        const m0 = con(gente());
        const r = [depende(m0, SSO, SSC), depende(m0, GSO, 'Rampa Inventada'), depende(m0, 'Rampa Inventada', CARGA)];
        [r, r.slice().reverse()].forEach(reglas => {
            const m = con(gente(), reglas);
            expect(org.caminoDe(nodo(m, FAUNA))).toEqual([DO, SSC, CARGA, 'Rampa Inventada', GSO, FAUNA]);
            expect(nodo(m, SSO).padre.nombre).toBe(SSC);
        });
    });

    test('un área acomodada conserva su tarjeta aunque ya no tenga gente', () => {
        const m0 = con(gente());
        const m = con([], [depende(m0, SUELTA, 'Rampa Inventada')]);
        expect(nodo(m, SUELTA).padre.nombre).toBe('Rampa Inventada');
    });

    test('no deja que un área dependa de la que tiene a su cargo', () => {
        const m = con(gente());
        const sub = m.nodos.get(clave({ direccion: DO, subdireccion: SSO }));
        const ger = m.nodos.get(kGSO);
        const raiz = m.nodos.get(clave({ direccion: DO }));
        expect(org.puedeDepender(sub, ger).motivo).toMatch(/está a cargo de/);
        expect(org.puedeDepender(ger, sub).motivo).toMatch(/ya depende/);
        expect(org.puedeDepender(raiz, sub).motivo).toMatch(/cabeza/);
        expect(org.puedeDepender(m.nodos.get(kSuelta), m.nodos.get(kFauna)).ok).toBe(true);
        expect(org.puedeDepender(ger, m.nodos.get(kCarga)).ok).toBe(true);
    });

    test('dos reglas que se apuntan entre sí no dejan la página dando vueltas', () => {
        const a = { direccion: DO, coordinacion: 'Uno Inventado' };
        const b = { direccion: DO, coordinacion: 'Dos Inventado' };
        const m = con([fila({ coordinacion: 'Uno Inventado' })], [
            { clave: clave(a), accion: 'mover', ruta: b }, { clave: clave(b), accion: 'mover', ruta: a }]);
        expect(m.personas).toHaveLength(1);
        expect(m.personas[0].clave).toBeTruthy();
        const n = k => ({ direccion: DO, coordinacion: k });
        const m2 = con([], [
            { clave: clave(a), accion: 'mover', ruta: { padre: n('Dos Inventado') }, origen: a },
            { clave: clave(b), accion: 'mover', ruta: { padre: n('Uno Inventado') }, origen: b }]);
        expect(org.caminoDe(nodo(m2, 'Uno Inventado'))[0]).toBe(DO);
    });

    test('quitar sólo esconde lo vacío: si le llega gente, vuelve a verse', () => {
        const regla = [{ clave: kFauna, accion: 'ocultar' }];
        expect(con([], regla).nodos.has(kFauna)).toBe(false);
        expect(con([], regla).ocultas.map(x => x.clave)).toEqual([kFauna]);
        const m = con([fila({ coordinacion: FAUNA })], regla);
        expect(m.nodos.get(kFauna).personas).toHaveLength(1);
        expect(m.nodos.get(kFauna).quitadaConGente).toBe(true);
    });

    /* Base de mentiras: guarda las reglas como lo haría Supabase. */
    function base(falla) {
        const areas = new Map();
        const titulares = new Map();
        const personas = new Map();          // la ficha «fresca» de cada quien, si se quiere simular otro cambio
        let reloj = 0;
        const canal = { avisos: [], presencia: {}, quitado: false };
        const tabla = nombre => {
            const q = { f: [] };
            const fin = () => {
                if (nombre === 'agenda_2026') {
                    const [col, num] = q.f[0] || [];
                    // Como PostgREST: un nombre con punto o espacio, sin comillas, da 400.
                    if (/[\s.]/.test(String(col).replace(/^".*"$/, ''))) return { data: null, error: { code: 'PGRST108' } };
                    return { data: personas.has(num) ? [personas.get(num)] : [], error: null };
                }
                if (nombre === org.TABLA_TITULARES) {
                    if (q.op === 'upsert') { titulares.set(q.fila.area, q.fila.num_empleado); return { data: [{ area: q.fila.area }], error: null }; }
                    if (q.op === 'delete') { const k = (q.f.find(([c]) => c === 'area') || [])[1]; titulares.delete(k); return { data: [{ area: k }], error: null }; }
                    return { data: [...titulares].map(([area, num_empleado]) => ({ area, num_empleado })), error: null };
                }
                if (nombre !== org.TABLA_AREAS) return { data: [], error: null };
                if (q.op && falla && falla()) return { data: null, error: { message: 'sin permiso' } };
                if (q.op === 'upsert') {
                    const fila = Object.assign({}, q.fila, { actualizado_en: 't' + (++reloj) });
                    areas.set(q.fila.clave + '#' + q.fila.accion, fila);
                    return { data: [{ clave: q.fila.clave, actualizado_en: fila.actualizado_en }], error: null };
                }
                if (q.op === 'delete') {
                    const quita = [...areas].filter(([, r]) => q.f.every(([c, v]) => r[c] === v));
                    quita.forEach(([k]) => areas.delete(k));
                    return { data: quita.map(([, r]) => ({ clave: r.clave })), error: null };
                }
                const lista = [...areas.values()].filter(r => (!q.en || q.en.includes(r.clave)) && q.f.every(([c, v]) => r[c] === v));
                return { data: lista, error: null };
            };
            const api = {
                select: () => api, limit: () => api, eq: (c, v) => { q.f.push([c, v]); return api; },
                in: (c, v) => { q.en = v; return api; },
                upsert: x => { q.op = 'upsert'; q.fila = x; return api; }, delete: () => { q.op = 'delete'; return api; },
                then: (ok, no) => Promise.resolve().then(fin).then(ok, no),
            };
            return api;
        };
        const cliente = {
            from: tabla,
            channel: () => {
                const ch = {
                    on: (tipo, filtro, cb) => { canal.avisos.push({ tipo, tabla: filtro.table, evento: filtro.event, cb }); return ch; },
                    subscribe: cb => { cb && cb('SUBSCRIBED'); return ch; },
                    track: x => { canal.yo = x; },
                    presenceState: () => canal.presencia,
                };
                return ch;
            },
            removeChannel: () => { canal.quitado = true; },
        };
        /** Otra persona cambia algo: la base avisa por el canal. */
        const otroCambio = (tablaNombre, payload) => canal.avisos.filter(a => a.tabla === tablaNombre).forEach(a => a.cb(payload || {}));
        const presencia = estado => { canal.presencia = estado; canal.avisos.filter(a => a.tipo === 'presence').forEach(a => a.cb()); };
        return { areas, titulares, personas, canal, otroCambio, presencia, tocar: (k, fila) => areas.set(k, Object.assign({}, fila, { actualizado_en: 't' + (++reloj) })), cliente: async () => cliente };
    }
    const espera = (ms) => new Promise(r => setTimeout(r, ms || 20));
    const tarjeta = k => Array.from(document.querySelectorAll('#og-lienzo .og-t')).find(t => t.dataset.clave === k);
    const boton = txt => Array.from(document.querySelectorAll('#og-dialogo button, #og-toast button')).find(b => b.textContent === txt);
    const acc = a => document.querySelector('#og-panel [data-acc="' + a + '"]');
    const abrir = async (filas, b, extra) => {
        document.body.innerHTML = '<div id="colaboradores-section"></div>';
        await org.abrir(Object.assign({
            contenedor: document.getElementById('colaboradores-section'), cargar: async () => filas, get, columna: k => k, policy, puedeEditar: true,
            cliente: b.cliente, guardar: async () => { throw new Error('la ficha no se toca'); }, historial: async () => { throw new Error('la ficha no se toca'); },
            fotoBase: '/fotos/', fotoExts: ['jpg'], verFicha: () => {},
        }, extra));
    };
    const puntero = (donde, tipo, x, y, extra) => {
        const e = new MouseEvent(tipo, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
        Object.defineProperty(e, 'pointerId', { value: 1 });
        Object.defineProperty(e, 'pointerType', { value: (extra && extra.tipo) || 'mouse' });
        donde.dispatchEvent(e);
    };

    const tarjetas = () => document.querySelectorAll('#og-lienzo .og-t').length;
    const arrastrar = (de, a) => {
        const t = tarjeta(de);
        document.elementFromPoint = () => tarjeta(a);
        puntero(t, 'pointerdown', 10, 10);
        puntero(t, 'pointermove', 60, 60);
        const nota = document.querySelector('.og-fantasma').textContent;
        puntero(t, 'pointerup', 60, 60);
        delete document.elementFromPoint;
        return nota;
    };
    const elegir = txt => Array.from(document.querySelectorAll('#og-dialogo .og-opc')).find(x => x.querySelector('b').textContent === txt).click();

    test('arrastrar un área sobre otra la subordina sin quitar ninguna tarjeta, se guarda y se deshace', async () => {
        const b = base();
        await abrir(gente(), b);
        const antes = tarjetas();
        expect(arrastrar(kSuelta, kFauna)).toContain('Depender de');
        expect(document.querySelector('.og-fantasma')).toBeNull();
        expect(b.areas.size).toBe(0);                          // primero pregunta
        expect(document.activeElement.textContent).toContain('Que dependa');
        elegir('Que dependa');
        await espera();
        expect(tarjetas()).toBe(antes);
        expect(tarjeta(kSuelta).querySelector('.og-cnt').textContent).toBe('2');
        expect(document.querySelector('#og-panel .og-p-dep').textContent).toContain('Control de Fauna');
        expect([...b.areas.values()]).toEqual([expect.objectContaining({ clave: kSuelta, accion: 'mover', unir: false })]);
        boton('Deshacer').click();
        await espera();
        expect(tarjetas()).toBe(antes);
        expect(b.areas.size).toBe(0);
        // Y de regreso a su lugar a mano, la regla se quita.
        arrastrar(kSuelta, kCarga);
        elegir('Que dependa');
        await espera();
        arrastrar(kSuelta, clave({ direccion: DO }));
        elegir('Que dependa');
        await espera();
        expect(b.areas.size).toBe(0);
    });

    test('al soltar también se puede unir: queda una tarjeta con toda la gente, y la otra se puede regresar', async () => {
        const b = base();
        await abrir(gente(), b);
        const antes = tarjetas();
        arrastrar(kGSO, kCarga);                               // con coordinaciones a su cargo
        elegir('Unir');
        await espera();
        expect(tarjetas()).toBe(antes - 1);                    // sólo se va la que se unió
        expect(tarjeta(kFauna)).toBeTruthy();
        arrastrar(kSuelta, kFauna);
        boton('Cancelar').click();
        await espera();
        expect(tarjetas()).toBe(antes - 1);
        arrastrar(kSuelta, kFauna);
        elegir('Unir');
        await espera();
        expect(tarjeta(kFauna).querySelector('.og-cnt').textContent).toBe('3');
        expect(document.querySelector('#og-bor b').textContent).toBe('2');
        document.getElementById('og-bor').click();
        boton('Regresar').click();
        await espera();
        boton('Regresar').click();
        await espera();
        expect(tarjetas()).toBe(antes);
        expect(b.areas.size).toBe(0);
    });

    test('con la que ya depende sólo ofrece unir; con una que tiene a su cargo, nada', async () => {
        const b = base();
        await abrir(gente(), b);
        arrastrar(kFauna, kGSO);
        expect(Array.from(document.querySelectorAll('#og-dialogo .og-opc b')).map(x => x.textContent)).toEqual(['Unir']);
        boton('Cancelar').click();
        arrastrar(kGSO, kFauna);
        expect(document.getElementById('og-dialogo').hidden).toBe(true);
    });

    test('un clic sobre una tarjeta la sigue seleccionando, y soltar en el fondo no hace nada', async () => {
        const b = base();
        await abrir(gente(), b);
        const t = tarjeta(kSuelta);
        document.elementFromPoint = () => document.getElementById('og-scroll');
        puntero(t, 'pointerdown', 10, 10);
        puntero(t, 'pointerup', 10, 10);
        t.click();
        expect(document.getElementById('og-panel').textContent).toContain(SUELTA);
        puntero(t, 'pointerdown', 10, 10);
        puntero(t, 'pointermove', 90, 90);
        puntero(t, 'pointerup', 90, 90);
        expect(document.getElementById('og-dialogo').hidden).toBe(true);
        expect(b.areas.size).toBe(0);
        delete document.elementFromPoint;
    });

    test('las parecidas se avisan; sólo se quita la tarjeta que se borra, y regresa con su gente', async () => {
        const b = base();
        await abrir(gente(), b);
        expect(document.querySelector('#og-dup b').textContent).toBe('1');
        document.getElementById('og-dup').click();
        expect(boton('Unir o que dependa…')).toBeTruthy();
        const par = document.querySelector('.og-dup-par');
        const cual = Array.from(par.querySelectorAll('.og-borrada')).find(x => x.textContent.includes(SUELTA));
        cual.querySelector('[data-r=borrar]').click();
        expect(document.getElementById('og-area-sel').value).toBe(kFauna);   // sugiere la parecida
        boton('Borrar tarjeta').click();
        await espera();
        expect(tarjeta(kSuelta)).toBeFalsy();
        expect(tarjeta(kFauna).querySelector('.og-cnt').textContent).toBe('3');
        expect(document.getElementById('og-dup').hidden).toBe(true);
        document.getElementById('og-bor').click();
        boton('Regresar').click();
        await espera();
        expect(tarjeta(kSuelta).querySelector('.og-cnt').textContent).toBe('2');
        expect(tarjeta(kFauna).querySelector('.og-cnt').textContent).toBe('1');
        expect(document.getElementById('og-bor').hidden).toBe(true);
        expect(b.areas.size).toBe(0);
    });

    test('borrar una tarjeta con áreas a su cargo: esas áreas conservan la suya', async () => {
        const b = base();
        await abrir(gente().concat(fila({ gerencia: GSO })), b);
        const antes = tarjetas();
        tarjeta(kGSO).click();
        acc('area-quitar').click();
        const sel = document.getElementById('og-area-sel');
        expect(Array.from(sel.options).some(o => o.value === kFauna)).toBe(false);
        sel.value = kCarga;
        Array.from(document.querySelectorAll('#og-dialogo button')).find(x => x.textContent === 'Borrar tarjeta').click();
        await espera();
        expect(tarjeta(kGSO)).toBeFalsy();
        expect(tarjetas()).toBe(antes - 1);
        expect(tarjeta(kCarga).querySelector('.og-cnt').textContent).toBe('1');
        tarjeta(kFauna).click();
        expect(document.querySelector('#og-panel .og-p-dep').textContent).toContain('Gerencia de Carga');
        document.getElementById('og-bor').click();
        boton('Regresar').click();
        await espera();
        expect(tarjetas()).toBe(antes);
        tarjeta(kFauna).click();
        expect(document.querySelector('#og-panel .og-p-dep').textContent).toContain('Gerencia de Seguridad Operacional');
        expect(b.areas.size).toBe(0);
    });

    test('llevarse a la última persona de un área no le quita la tarjeta', async () => {
        const b = base();
        await abrir(gente(), b, { guardar: async () => {}, historial: async () => {} });
        const kRampa = clave({ direccion: DO, coordinacion: 'Rampa Inventada' });
        tarjeta(kRampa).click();
        acc('colocar').click();
        tarjeta(kCarga).click();
        boton('Como integrante').click();
        await espera();
        expect(tarjeta(kCarga).querySelector('.og-cnt').textContent).toBe('1');
        expect(tarjeta(kRampa)).toBeTruthy();
        expect([...b.areas.values()][0].accion).toBe('agregar');
    });

    test('«Son distintas» deja de sugerirlo y se guarda', async () => {
        const b = base();
        await abrir(gente(), b);
        tarjeta(kSuelta).click();
        acc('area-distinta').click();
        await espera();
        expect(document.getElementById('og-dup').hidden).toBe(true);
        expect([...b.areas.values()][0].accion).toBe('distinta');
    });

    test('agregar un área que no está (también bajo una coordinación), y borrarla', async () => {
        const b = base();
        await abrir(gente(), b);
        tarjeta(kFauna).click();
        acc('area-nueva').click();
        const input = document.getElementById('og-na-nombre');
        expect(input.value).toBe('Coordinación de ');
        boton('Agregar').click();                              // sin nombre no se agrega
        expect(document.getElementById('og-na-aviso').textContent).toMatch(/Escribe el nombre/);
        input.value = 'Coordinación de Pruebas Nuevas';
        boton('Agregar').click();
        await espera();
        const k = clave({ direccion: DO, subdireccion: SSO, gerencia: GSO, coordinacion: 'Coordinación de Pruebas Nuevas' });
        expect(tarjeta(k).classList.contains('og-agregada')).toBe(true);
        expect(document.querySelector('#og-panel .og-p-dep').textContent).toContain('Control de Fauna');
        acc('area-quitar').click();
        boton('Borrar tarjeta').click();
        await espera();
        expect(tarjeta(k)).toBeFalsy();
    });

    test('el área nueva puede ser de cualquier tipo, debajo de cualquier otra', async () => {
        const b = base();
        await abrir(gente(), b);
        const agregar = async (bajo, tipo, resto, otro) => {
            puntero(tarjeta(bajo), 'pointerdown', 10, 10);
            tarjeta(bajo).click();
            acc('area-nueva').click();
            const sel = document.getElementById('og-na-nivel');
            const input = document.getElementById('og-na-nombre');
            input.value += resto;                              // el nombre antes que el tipo: se respeta
            sel.value = tipo;
            sel.dispatchEvent(new Event('change'));
            if (otro) {
                const t = document.getElementById('og-na-tipo');
                expect(document.getElementById('og-na-otro').hidden).toBe(false);
                boton('Agregar').click();                      // falta decir cuál
                expect(document.getElementById('og-na-aviso').textContent).toMatch(/qué tipo/);
                t.value = otro;
                t.dispatchEvent(new Event('input'));
            }
            const nombre = input.value;
            boton('Agregar').click();
            await espera();
            const panel = document.getElementById('og-panel');
            return { nombre, tipo: panel.querySelector('.og-p-nivel').textContent, arriba: panel.querySelector('.og-p-dep a').dataset.clave };
        };
        expect(await agregar(kFauna, 'Jefatura', 'Pruebas Uno')).toEqual({ nombre: 'Jefatura de Pruebas Uno', tipo: 'Jefatura', arriba: kFauna });
        expect(await agregar(kCarga, 'Gerencia', 'Pruebas Dos')).toEqual({ nombre: 'Gerencia de Pruebas Dos', tipo: 'Gerencia', arriba: kCarga });
        expect(await agregar(kFauna, 'Subdirección', 'Pruebas Tres')).toEqual({ nombre: 'Subdirección de Pruebas Tres', tipo: 'Subdirección', arriba: kFauna });
        expect(await agregar(kCarga, '__otro__', 'Pruebas Cuatro', 'Módulo')).toEqual({ nombre: 'Módulo de Pruebas Cuatro', tipo: 'Módulo', arriba: kCarga });
        // El tipo escrito queda en la lista para la próxima.
        acc('area-nueva').click();
        const ops = Array.from(document.getElementById('og-na-nivel').options).map(o => o.value);
        expect(ops).toContain('Módulo');
        expect(ops).toEqual(expect.arrayContaining(['Subdirección', 'Gerencia', 'Coordinación', 'Jefatura', 'Departamento', 'Supervisión']));
    });

    test('quitar un área vacía del catálogo la esconde y se puede volver a poner', async () => {
        const b = base();
        await abrir([], b);
        tarjeta(kFauna).click();
        acc('area-quitar').click();
        boton('Borrar tarjeta').click();
        await espera();
        expect(tarjeta(kFauna)).toBeFalsy();
        expect(document.getElementById('og-panel').textContent).toContain('Borrada');
        acc('area-restaurar').click();
        await espera();
        expect(tarjeta(kFauna)).toBeTruthy();
        expect(b.areas.size).toBe(0);
    });


    test('si la base no lo guarda, queda como estaba y lo dice', async () => {
        const b = base(() => true);
        await abrir(gente(), b);
        arrastrar(kSuelta, kCarga);
        elegir('Que dependa');
        await espera();
        puntero(tarjeta(kSuelta), 'pointerdown', 10, 10);
        puntero(tarjeta(kSuelta), 'pointerup', 10, 10);
        tarjeta(kSuelta).click();
        expect(document.querySelector('#og-panel .og-p-dep').textContent).toContain('Dirección de Operación');
        expect(document.getElementById('og-toast').textContent).toMatch(/No se guardó y quedó como estaba/);
    });

    test('quien sólo consulta no ve ni puede mover áreas', async () => {
        const b = base();
        await abrir(gente(), b, { puedeEditar: false });
        const t = tarjeta(kSuelta);
        puntero(t, 'pointerdown', 10, 10);
        puntero(t, 'pointermove', 90, 90);
        expect(document.querySelector('.og-fantasma')).toBeNull();
        puntero(t, 'pointerup', 90, 90);
        puntero(t, 'pointerdown', 10, 10);
        puntero(t, 'pointerup', 10, 10);
        t.click();
        expect(document.getElementById('og-panel').textContent).toContain(SUELTA);
        expect(document.querySelector('#og-panel [data-acc^="area-"]')).toBeNull();
        expect(document.getElementById('og-dup').hidden).toBe(true);
    });

    test('al pasar el mouse por una foto se ve en grande, y al salir se quita', async () => {
        await abrir(gente(), base());
        const img = tarjeta(kFauna).querySelector('.og-foto img');
        img.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        await espera(300);
        const v = document.getElementById('og-vista-foto');
        expect(v.classList.contains('on')).toBe(true);
        expect(v.querySelector('img').getAttribute('src')).toBe(img.src);
        expect(v.textContent).toMatch(/Persona Prueba/);
        img.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        expect(v.classList.contains('on')).toBe(false);
        // En «Solo cargos» no hay fotos que enseñar.
        document.querySelector('[data-modo="cargos"]').click();
        expect(document.querySelector('#og-lienzo .og-foto img')).toBeNull();
        document.querySelector('[data-modo="personas"]').click();
    });

    test('colores de subdirecciones, gerencias y coordinaciones: se eligen, se ven y se quedan', async () => {
        localStorage.removeItem('colab-organigrama-colores');
        await abrir(gente(), base());
        const modal = document.getElementById('colabOrgModal');
        document.getElementById('og-colores').click();
        const fila = k => document.querySelector('.og-col-fila[data-k="' + k + '"]');
        expect(['subdireccion', 'gerencia', 'coordinacion'].every(fila)).toBe(true);
        fila('gerencia').querySelector('button[data-color="#0d2152"]').click();
        expect(modal.style.getPropertyValue('--og-c-gerencia')).toBe('#0d2152');
        expect(modal.style.getPropertyValue('--og-c-gerencia-t')).toBe('#fff');          // letra clara sobre marino
        const otro = fila('coordinacion').querySelector('input[type=color]');
        otro.value = '#d4a72c';
        otro.dispatchEvent(new Event('input', { bubbles: true }));
        expect(modal.style.getPropertyValue('--og-c-coordinacion-t')).toBe('#1f2937');   // letra oscura sobre dorado
        boton('Cancelar').click();
        expect(modal.style.getPropertyValue('--og-c-gerencia')).toBe('');                // cancelar deja lo de antes
        document.getElementById('og-colores').click();
        fila('subdireccion').querySelector('button[data-color="#0f766e"]').click();
        boton('Listo').click();
        expect(JSON.parse(localStorage.getItem('colab-organigrama-colores'))).toEqual({ subdireccion: '#0f766e' });
        document.getElementById('og-colores').click();
        boton('Los de siempre').click();
        boton('Listo').click();
        expect(modal.style.getPropertyValue('--og-c-subdireccion')).toBe('');
        // Las de fuera del catálogo también llevan el color; gris sólo si se pide.
        expect(modal.classList.contains('og-gris-libres')).toBe(false);
        document.getElementById('og-colores').click();
        const gris = document.getElementById('og-col-gris');
        gris.checked = true;
        gris.dispatchEvent(new Event('input', { bubbles: true }));
        boton('Listo').click();
        expect(modal.classList.contains('og-gris-libres')).toBe(true);
        expect(JSON.parse(localStorage.getItem('colab-organigrama-colores'))).toEqual({ grisLibres: true });
        expect(document.getElementById('og-css').textContent).not.toMatch(/(^|\n)\.og-libre \.og-cargo\{background/);
        expect(document.getElementById('og-css').textContent).toMatch(/\.og-n-gerencia \.og-cargo\{background:linear-gradient\(180deg,var\(--og-c-gerencia/);
    });

    test('editar la tarjeta: otro nombre, el texto del cargo y ocultar su línea; se guarda y se puede quitar', async () => {
        const b = base();
        await abrir(gente(), b);
        puntero(tarjeta(kGSO), 'pointerdown', 10, 10);
        tarjeta(kGSO).click();
        expect(tarjeta(kGSO).querySelector('.og-editar')).not.toBeNull();   // el lápiz en la tarjeta elegida
        tarjeta(kGSO).querySelector('.og-editar').click();
        document.getElementById('og-et-nombre').value = 'Gerencia de Seguridad Operacional y Prueba';
        document.getElementById('og-et-cargo').value = 'Encargado de la Gerencia de Prueba';
        document.getElementById('og-et-linea').checked = true;
        boton('Guardar').click();
        await espera();
        const fila = [...b.areas.values()].find(f => f.accion === 'ajuste');
        expect(fila).toEqual(expect.objectContaining({ clave: kGSO, ruta: { nombre: 'Gerencia de Seguridad Operacional y Prueba', cargo: 'Encargado de la Gerencia de Prueba', sin_linea: true } }));
        const t = tarjeta(kGSO);                                              // misma clave: la ficha de nadie cambia
        expect(t.querySelector('.og-cargo').textContent).toBe('Encargado de la Gerencia de Prueba');
        expect(t.querySelector('.og-cargo').getAttribute('title')).toBe('Gerencia de Seguridad Operacional y Prueba');
        expect(t.closest('li').classList.contains('og-sin-linea')).toBe(true);
        expect(document.getElementById('og-panel').textContent).toContain('Nombre cambiado');
        // Dejarlo todo como estaba borra el ajuste.
        tarjeta(kGSO).click();
        acc('area-editar').click();
        document.getElementById('og-et-nombre').value = GSO;
        document.getElementById('og-et-cargo').value = '';
        document.getElementById('og-et-linea').checked = false;
        boton('Guardar').click();
        await espera();
        expect([...b.areas.values()].some(f => f.accion === 'ajuste')).toBe(false);
        expect(tarjeta(kGSO).closest('li').classList.contains('og-sin-linea')).toBe(false);
    });

    test('la línea punteada del director llega sólo hasta la tarjeta más lejana y no queda sola', () => {
        const css = document.getElementById('og-css').textContent;
        expect(css).toMatch(/\.og-lado-in\.og-medido::before\{left:var\(--og-l-izq\);right:auto;width:var\(--og-l-ancho\)\}/);
        expect(css).toMatch(/\.og-lado-in\.og-sin-lado::before\{display:none\}/);
        // Las tarjetas siempre con su título completo (atributo bien cerrado).
        expect(document.querySelector('#og-lienzo .og-cargo').getAttribute('title')).toBeTruthy();
        expect(document.querySelector('#og-lienzo .og-cargo').outerHTML).not.toMatch(/title=""/);
    });

    test('los colores se guardan en la base para todos y se leen al abrir en otro equipo', async () => {
        localStorage.removeItem('colab-organigrama-colores');
        const b = base();
        await abrir(gente(), b);
        document.getElementById('og-colores').click();
        expect(document.getElementById('og-dialogo').textContent).toContain('para todos');
        document.querySelector('.og-col-fila[data-k="gerencia"] button[data-color="#0d2152"]').click();
        boton('Listo').click();
        await espera();
        expect(b.areas.get('__colores__#ajuste').ruta).toEqual({ gerencia: '#0d2152' });
        // Otro equipo: sin nada en su navegador, los toma de la base.
        localStorage.removeItem('colab-organigrama-colores');
        document.getElementById('colabOrgModal').style.removeProperty('--og-c-gerencia');
        await abrir(gente(), b);
        expect(document.getElementById('colabOrgModal').style.getPropertyValue('--og-c-gerencia')).toBe('#0d2152');
    });

    test('una persona puede estar a cargo de dos áreas: su subdirección y una gerencia, sin cambiarla de área', async () => {
        const b = base();
        const sub = fila({ subdireccion: SSC, nombre: 'Rosa Doble Cargo', puesto: 'Subdirector de Servicios Conexos', nivel: 'M33' });
        const guardados = [];
        await abrir(gente().concat(sub), b, { guardar: async (num, c) => { guardados.push(c); }, historial: async () => {} });
        const kSSC = clave({ direccion: DO, subdireccion: SSC });
        expect(tarjeta(kSSC).textContent).toContain('Rosa Doble Cargo');
        // La llevo a la Gerencia de Carga como «Sólo a cargo».
        puntero(tarjeta(kSSC), 'pointerdown', 10, 10);
        tarjeta(kSSC).click();
        document.querySelector('#og-panel [data-acc=colocar]').click();
        tarjeta(kCarga).click();
        boton('Sólo a cargo (no cambia de área)').click();
        await espera();
        expect(guardados).toEqual([]);                                   // su ficha no cambia
        expect(b.titulares.get(kCarga)).toBe(sub.num);
        expect(tarjeta(kSSC).textContent).toContain('Rosa Doble Cargo');  // sigue en su subdirección
        expect(tarjeta(kCarga).textContent).toContain('Rosa Doble Cargo'); // y encabeza la gerencia
        expect(tarjeta(kCarga).querySelector('.og-cargo').textContent).toMatch(/^Enc\. /);
        expect(tarjeta(kCarga).querySelector('.og-cnt')).toBeNull();      // no cuenta como integrante
        expect(document.getElementById('og-panel').textContent).toContain('también a cargo de otra área');
    });

    test('tiempo real: lo que cambia otra persona se ve solo, sin recargar', async () => {
        const b = base();
        await abrir(gente(), b);
        expect(b.canal.avisos.map(a => a.tabla).filter(Boolean)).toEqual(expect.arrayContaining(['colab_organigrama_areas', 'colab_organigrama_titulares', 'agenda_2026']));
        // Otra persona le cambia el cargo a la tarjeta de GSO.
        b.tocar(kGSO + '#ajuste', { clave: kGSO, accion: 'ajuste', ruta: { cargo: 'Cargo que puso otra persona' } });
        b.otroCambio('colab_organigrama_areas', { eventType: 'INSERT' });
        await espera(700);
        expect(tarjeta(kGSO).querySelector('.og-cargo').textContent).toBe('Cargo que puso otra persona');
        expect(document.getElementById('og-toast').textContent).toContain('otra persona');
        // Otra persona mueve a alguien de área (llega la ficha nueva).
        const movida = gente()[3];
        b.otroCambio('agenda_2026', { eventType: 'UPDATE', new: Object.assign({}, movida, { num: '1004-x' }) });
        await espera(700);
        expect(document.getElementById('og-resumen').textContent).toMatch(/personas/);
    });

    test('quién más lo tiene abierto, y si tiene la misma área, se avisa', async () => {
        const b = base();
        await abrir(gente(), b);
        b.presencia({ otro: [{ nombre: 'Ana Prueba Uno', sel: kGSO, area: GSO }] });
        const pres = document.getElementById('og-presencia');
        expect(pres.hidden).toBe(false);
        expect(pres.textContent).toContain('AP');
        expect(pres.title).toContain('Ana Prueba Uno');
        puntero(tarjeta(kGSO), 'pointerdown', 10, 10);
        tarjeta(kGSO).click();
        expect(document.querySelector('#og-panel .og-p-junto').textContent).toContain('Ana Prueba Uno también tiene abierta esta área');
        expect(b.canal.yo).toEqual(expect.objectContaining({ sel: kGSO }));
    });

    test('si otra persona cambió la misma área mientras tanto, no se pisa: se enseña lo último', async () => {
        const b = base();
        await abrir(gente(), b);
        // Mientras yo la veo, otra persona le pone un cargo (sin que me llegue el aviso todavía).
        b.tocar(kGSO + '#ajuste', { clave: kGSO, accion: 'ajuste', ruta: { cargo: 'El de la otra persona' } });
        puntero(tarjeta(kGSO), 'pointerdown', 10, 10);
        tarjeta(kGSO).click();
        acc('area-editar').click();
        document.getElementById('og-et-cargo').value = 'El mío';
        boton('Guardar').click();
        await espera(60);
        expect(b.areas.get(kGSO + '#ajuste').ruta.cargo).toBe('El de la otra persona');   // no se pisó
        expect(document.getElementById('og-toast').textContent).toContain('Otra persona acaba de cambiar esta misma área');
        expect(tarjeta(kGSO).querySelector('.og-cargo').textContent).toBe('El de la otra persona');
    });

    test.each(['num', 'No. Empleado'])('si otra persona movió a alguien mientras tanto, se dice dónde quedó y se pregunta (columna «%s»)', async (colNum) => {
        const b = base();
        const persona = fila({ gerencia: GSO, nombre: 'Lalo Movido' });
        const guardados = [];
        await abrir([persona], b, { guardar: async (num, c) => { guardados.push(c); }, historial: async () => {}, columna: k => (k === 'num' ? colNum : k) });
        // En la base ya está en Carga (lo movió otra persona).
        b.personas.set(persona.num, Object.assign({}, persona, { comisionado: '1', gerencia_comisionado: CARGA, subdireccion_comisionado: SSC, direccion_comisionado: DO }));
        tarjeta(kGSO).click();
        document.querySelector('#og-panel [data-acc=colocar]').click();
        tarjeta(kFauna).click();
        boton('Como integrante').click();
        await espera(60);
        expect(document.getElementById('og-dialogo').textContent).toContain('Alguien más acaba de cambiar a esta persona');
        expect(document.getElementById('og-dialogo').textContent).toContain(CARGA);
        boton('No, dejarlo así').click();
        await espera();
        expect(guardados).toEqual([]);
        expect(tarjeta(kCarga).querySelector('.og-cnt').textContent).toBe('1');
    });

    test('la tabla de áreas: la leen los de Colaboradores, la cambian los editores, nadie de fuera', () => {
        const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'colab_organigrama.sql'), 'utf8');
        expect(sql).toMatch(/ALTER TABLE public\.colab_organigrama_areas ENABLE ROW LEVEL SECURITY/);
        expect(sql).toMatch(/REVOKE ALL ON public\.colab_organigrama_areas FROM anon/);
        ['INSERT', 'UPDATE', 'DELETE'].forEach(op => expect(sql).toMatch(new RegExp('ON public\\.colab_organigrama_areas\\s+FOR ' + op + ' TO authenticated (USING|WITH CHECK) \\(\\(SELECT public\\.is_colab_editor\\(\\)\\)\\)')));
    });
});

describe('descargar (PDF, Word, PowerPoint) y moverse sin rueda', () => {
    const DO = 'Dirección de Operación';
    const espera = ms => new Promise(r => setTimeout(r, ms || 20));
    const gente = () => [
        fila({ subdireccion: SSO, puesto: 'Subdirector de Seguridad Operacional', nivel: 'M33' }),
        fila({ gerencia: GSO }), fila({ coordinacion: FAUNA }), fila({ gerencia: CARGA }),
    ];
    const abrir = async filas => {
        document.body.innerHTML = '<div id="colaboradores-section"></div>';
        await org.abrir({
            contenedor: document.getElementById('colaboradores-section'), cargar: async () => filas, get, columna: k => k, policy,
            puedeEditar: true, cliente: async () => null, guardar: async () => {}, historial: async () => {}, fotoBase: '', fotoExts: ['jpg'],
        });
    };
    const boton = txt => Array.from(document.querySelectorAll('#og-dialogo button')).find(b => b.textContent.trim() === txt);
    const hasta = async (fn, ms) => { const fin = Date.now() + (ms || 4000); while (!fn() && Date.now() < fin) await espera(25); return fn(); };

    test('las páginas: la vista general y una por cada subdirección con áreas a su cargo', () => {
        const m = modelo(gente());
        const pags = org.paginasDescarga(m, { modo: 'personas' }, true);
        expect(pags[0]).toMatchObject({ titulo: 'Vista general', general: true });
        const sso = pags.find(p => p.titulo === SSO);
        expect(sso.sub).toMatch(/^Depende de la Dirección de Operación · 3 personas · \d+ áreas a su cargo$/);
        expect(sso.html).toContain('og-fila og-raiz');
        expect(pags.some(p => p.titulo === SSC)).toBe(true);
        expect(new Set(pags.map(p => p.titulo)).size).toBe(pags.length);
        expect(org.paginasDescarga(m, { modo: 'personas' }, false)).toHaveLength(1);
        // «Solo cargos»: ni un nombre ni cuántas personas.
        const cargos = org.paginasDescarga(m, { modo: 'cargos' }, true);
        expect(cargos.every(p => !/persona/.test(p.sub))).toBe(true);
        expect(cargos.map(p => p.html).join('')).not.toContain('Persona Prueba');
        expect(org.resumenDescarga(m, 'personas')).toEqual([{ v: 4, t: 'personas' }, { v: expect.any(Number), t: 'áreas con gente' }, { v: 0, t: 'vacantes' }]);
        expect(org.nombreDescarga('docx', 'cargos', new Date(2026, 11, 4))).toBe('Organigrama 2026-12-04 (solo cargos).docx');
    });

    test('el Word sale bien formado: hoja horizontal, una página por área, imágenes y textos escapados', () => {
        const pags = [{ titulo: 'Vista general', sub: 'Todo & más' }, { titulo: 'Subdirección <de> Prueba', sub: 'Depende de la DO' }];
        const imgs = [{ url: 'data:image/png;base64,QUJD', w: 3000, h: 900 }, { url: 'data:image/png;base64,REVG', w: 800, h: 900 }];
        const info = { sub: DO, fecha: '14 de diciembre de 2026', modo: 'personas', hoja: 'carta', cifras: [{ v: 4, t: 'personas' }, { v: 3, t: 'áreas con gente' }, { v: 0, t: 'vacantes' }] };
        const a = org.armarDocx(pags, imgs, info);
        const xmls = Object.keys(a).filter(k => typeof a[k] === 'string');
        xmls.forEach(k => {
            const d = new DOMParser().parseFromString(a[k], 'application/xml');
            expect([k, d.getElementsByTagName('parsererror').length]).toEqual([k, 0]);
        });
        const doc = a['word/document.xml'];
        expect(doc).toContain('<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>');
        expect(doc.match(/<w:pageBreakBefore\/>/g)).toHaveLength(2);
        expect(doc).toContain('Subdirección &lt;de&gt; Prueba');
        expect(doc).toContain('Todo &amp; más');
        expect(a['word/media/organigrama1.png']).toEqual({ base64: 'QUJD' });
        expect(a['word/media/organigrama2.png']).toEqual({ base64: 'REVG' });
        expect(a['word/_rels/document.xml.rels']).toMatch(/Id="rIdImg2"[^>]*Target="media\/organigrama2\.png"/);
        // La imagen cabe en la hoja (ancho útil 14112 twips = 8 960 120 EMU).
        const cx = Number(doc.match(/<wp:extent cx="(\d+)"/)[1]);
        expect(cx).toBeLessThanOrEqual(14112 * 635);
        expect(a['word/footer1.xml']).toContain('w:instr="PAGE"');
        expect(org.armarDocx(pags, imgs, Object.assign({}, info, { hoja: 'doble' }))['word/document.xml']).toContain('w:w="24480"');
    });

    test('el botón Descargar: se elige formato, qué mostrar y hoja; arma el Word sin mandar nada fuera', async () => {
        await abrir(gente());
        const capturas = [];
        const zips = [];
        window.html2canvas = jest.fn(async el => { capturas.push(el.textContent); return { toDataURL: () => 'data:image/png;base64,QUJD', width: 1600, height: 800 }; });
        window.JSZip = class { constructor() { this.f = {}; zips.push(this); } file(k, v) { this.f[k] = v; } async generateAsync() { return new Blob(['x']); } };
        const crear = URL.createObjectURL, quitar = URL.revokeObjectURL, clic = HTMLAnchorElement.prototype.click;
        URL.createObjectURL = jest.fn(() => 'blob:prueba');
        URL.revokeObjectURL = jest.fn();
        const bajados = [];
        HTMLAnchorElement.prototype.click = function () { bajados.push(this.download); };
        try {
            document.getElementById('og-descargar').click();
            const dlg = document.querySelector('.og-dsc');
            expect(Array.from(dlg.querySelectorAll('[data-fmt]')).map(b => b.textContent)).toEqual([
                expect.stringContaining('PDF'), expect.stringContaining('Word'), expect.stringContaining('PowerPoint')]);
            const total = () => Number(document.querySelector('.og-dsc-res b').textContent.match(/\d+/)[0]);
            const conAreas = total();
            expect(conAreas).toBeGreaterThan(3);
            document.querySelector('[data-fmt="pptx"]').click();
            expect(document.querySelector('.og-dsc-res').textContent).toMatch(/diapositivas/);
            expect(document.querySelector('[data-hoja]')).toBeNull();                // en PowerPoint no hay hoja que elegir
            const chk = document.getElementById('og-dsc-areas');
            chk.checked = false;
            chk.dispatchEvent(new Event('change', { bubbles: true }));
            expect(total()).toBe(2);                                                 // portada y vista general
            const chk2 = document.getElementById('og-dsc-areas');                   // se volvió a pintar
            chk2.checked = true;
            chk2.dispatchEvent(new Event('change', { bubbles: true }));
            expect(total()).toBe(conAreas);
            document.querySelector('[data-fmt="docx"]').click();
            document.querySelector('.og-dsc [data-modo="cargos"]').click();
            document.querySelector('.og-dsc [data-hoja="doble"]').click();
            boton('Descargar Word').click();
            expect(document.getElementById('og-dialogo').hidden).toBe(true);
            expect(document.getElementById('og-prep').textContent).toMatch(/Preparando tu Word/);
            await hasta(() => /Listo/.test(document.getElementById('og-toast').textContent));
            expect(document.getElementById('og-toast').textContent).toMatch(/Listo: se descargó «Organigrama \d{4}-\d\d-\d\d \(solo cargos\)\.docx»/);
            expect(bajados).toEqual([expect.stringMatching(/\(solo cargos\)\.docx$/)]);
            expect(window.html2canvas).toHaveBeenCalledTimes(conAreas - 1);
            expect(capturas.join(' ')).not.toContain('Persona Prueba');                // solo cargos: sin nombres
            const f = zips[0].f;
            expect(f['word/document.xml']).toContain('w:w="24480"');
            expect(Object.keys(f).filter(k => k.startsWith('word/media/'))).toHaveLength(conAreas - 1);
            expect(document.getElementById('og-prep')).toBeNull();
            expect(document.querySelector('.og-export-caja')).toBeNull();            // no deja nada colgado
            expect(document.getElementById('og-lienzo').textContent).toContain('Persona Prueba');   // la vista sigue igual

            // Si algo falla, lo dice y no se queda el aviso de «Preparando».
            window.html2canvas = jest.fn(async () => { throw new Error('sin memoria'); });
            document.getElementById('og-descargar').click();
            boton('Descargar Word').click();
            await hasta(() => /No se pudo/.test(document.getElementById('og-toast').textContent));
            expect(document.getElementById('og-toast').textContent).toBe('No se pudo descargar: sin memoria');
            expect(document.getElementById('og-prep')).toBeNull();
        } finally {
            URL.createObjectURL = crear; URL.revokeObjectURL = quitar; HTMLAnchorElement.prototype.click = clic;
            delete window.html2canvas; delete window.JSZip;
        }
    });

    test('fotos: quien no tiene no se vuelve a pedir, y la que sólo existe en png se encuentra', async () => {
        const fotos = require('../js/employee-photo-upload.js');        // deja window.employeePhotoUpload
        const filas = [fila({ gerencia: GSO, num: '7001' }), fila({ gerencia: GSO, num: '7002' }), fila({ gerencia: GSO, num: '7003' })];
        fotos.recordarFoto('7002', '');
        fotos.recordarFoto('7003', 'png');
        document.body.innerHTML = '<div id="colaboradores-section"></div>';
        await org.abrir({
            contenedor: document.getElementById('colaboradores-section'), cargar: async () => filas, get, columna: k => k, policy,
            puedeEditar: false, cliente: async () => null, guardar: async () => {}, historial: async () => {}, fotoBase: '/fotos/', fotoExts: ['jpg'],
        });
        Array.from(document.querySelectorAll('#og-lienzo .og-t')).find(t => t.textContent.includes('Gerencia de Seguridad Operacional')).click();
        const foto = num => document.querySelector('#og-panel .og-chip[data-num="' + num + '"] .og-chip-foto');
        expect(foto('7002').querySelector('img')).toBeNull();                        // ni se pide
        expect(foto('7003').querySelector('img').getAttribute('src')).toBe('/fotos/7003.png');
        const img = foto('7001').querySelector('img');
        expect(img.getAttribute('src')).toBe('/fotos/7001.jpg');
        img.dispatchEvent(new Event('error'));                                       // no hay .jpg: prueba .png
        expect(img.getAttribute('src')).toBe('/fotos/7001.png');
        img.dispatchEvent(new Event('error'));                                       // tampoco .png: prueba .jpeg
        expect(img.getAttribute('src')).toBe('/fotos/7001.jpeg');
        img.dispatchEvent(new Event('error'));                                       // ninguna: iniciales, y se recuerda
        expect(foto('7001').querySelector('img')).toBeNull();
        expect(fotos.fotoConocida('7001')).toBe('');
        delete window.employeePhotoUpload;
    });

    test('botón de ayuda: cuatro pestañas, se cambia entre ellas, cierra con «Entendido» y abre con «?»', async () => {
        await abrir(gente());
        document.getElementById('og-ayuda').click();
        const dlg = () => document.querySelector('#og-dialogo .og-ayuda');
        expect(dlg()).not.toBeNull();
        expect([...dlg().querySelectorAll('[data-tab]')].map(b => b.textContent)).toEqual(['Moverte y ver', 'Acomodar personas', 'Áreas y tarjetas', 'Colores y descargar']);
        expect(dlg().textContent).toContain('Ver todo');
        expect(dlg().textContent).toContain('Tienes permiso para acomodar');
        dlg().querySelector('[data-tab="areas"]').click();
        expect(dlg().querySelector('[data-tab="areas"]').classList.contains('on')).toBe(true);
        expect(dlg().textContent).toContain('Que un área dependa de otra');
        boton('Entendido').click();
        expect(document.getElementById('og-dialogo').hidden).toBe(true);
        document.getElementById('colabOrgModal').dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }));
        expect(dlg()).not.toBeNull();
        boton('Entendido').click();
    });

    test('el panel trae barra gruesa con flechas y botones Subir y Bajar, para quien no usa la rueda', async () => {
        await abrir(gente());
        const css = document.getElementById('og-css').textContent;
        expect(css).toContain('#colabOrgModal .og-panel::-webkit-scrollbar,');
        expect(css).toMatch(/::-webkit-scrollbar-button:single-button:vertical:increment/);
        expect(css).toMatch(/@supports not selector\(::-webkit-scrollbar\)\{[^}]*\.og-panel/);
        Array.from(document.querySelectorAll('#og-lienzo .og-t')).find(t => t.textContent.includes('Seguridad Operacional')).click();
        const panel = document.getElementById('og-panel');
        const f = panel.querySelector('.og-flechas');
        expect(Array.from(f.querySelectorAll('button')).map(b => b.textContent.trim())).toEqual(['Subir', 'Bajar']);
        expect(f.hidden).toBe(true);                                   // jsdom no mide: aquí todo «cabe»
        Object.defineProperty(panel, 'scrollHeight', { value: 2000, configurable: true });
        Object.defineProperty(panel, 'clientHeight', { value: 500, configurable: true });
        panel.dispatchEvent(new Event('scroll'));
        expect(f.hidden).toBe(false);
        expect(f.querySelector('[data-flecha="-1"]').disabled).toBe(true);     // arriba del todo
        panel.scrollBy = jest.fn();
        f.querySelector('[data-flecha="1"]').click();
        expect(panel.scrollBy).toHaveBeenCalledWith({ top: 375, behavior: 'smooth' });
    });
});

test('tiempo real sin romper el guardado: agenda_2026 (sin llave primaria) lleva REPLICA IDENTITY FULL antes de publicarse', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'colab_organigrama.sql'), 'utf8');
    const full = sql.indexOf("EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', t)");
    const pub = sql.indexOf("EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t)");
    expect(full).toBeGreaterThan(0);
    expect(full).toBeLessThan(pub);
});

describe('titulares del mapa, para otros módulos', () => {
    const SI = 'Subdirección de Ingeniería';
    const SGE = 'Subdirección de Gestión Energética';
    const cliente = (titulares) => async () => ({
        from(tabla) {
            const datos = tabla === org.TABLA_TITULARES ? titulares : [];
            const q = { select() { return q; }, limit() { return q; }, then(ok, mal) { return Promise.resolve({ data: datos, error: null }).then(ok, mal); } };
            return q;
        },
    });

    test('cada subdirección la encabeza quien está ahí de verdad (su comisión), no su puesto', async () => {
        const filas = [
            fila({ num: '7001', nombre: 'Subdirector Comisionado Demo', puesto: 'Subdirector de Ingeniería', subdireccion: SI,
                comisionado: '1', subdireccion_comisionado: SGE }),
            fila({ num: '7002', nombre: 'Gerente Encargado Demo', puesto: 'Gerente de Carga', subdireccion: SSC, gerencia: CARGA }),
        ];
        const r = await org.titularesDelMapa({ filas, get, policy, cliente: cliente([]), nivel: 'subdireccion' });
        const de = sd => r.find(n => n.ruta.subdireccion === sd);
        expect(r.every(n => n.nivel === 'subdireccion')).toBe(true);
        expect(de(SGE).titular).toMatchObject({ num: '7001', fijo: false });
        expect(de(SI).titular).toBeNull();
        // Sin titular fijado, Servicios Conexos no tiene a nadie con puesto de subdirector.
        expect(de(SSC).titular).toBeNull();

        // Con el titular fijado a mano en el organigrama, ese manda (aunque sea de otra área).
        const fijados = [{ area: clave({ direccion: 'Dirección de Operación', subdireccion: SSC }), num_empleado: '7002' }];
        const r2 = await org.titularesDelMapa({ filas, get, policy, cliente: cliente(fijados), nivel: 'subdireccion' });
        expect(r2.find(n => n.ruta.subdireccion === SSC).titular).toMatchObject({ num: '7002', fijo: true, encargado: true });
    });

    test('sin filas o sin política no inventa nada', async () => {
        expect(await org.titularesDelMapa({ filas: [], get, policy })).toEqual([]);
        expect(await org.titularesDelMapa({ filas: [fila({})], get })).toEqual([]);
    });
});

describe('desplegar y compactar el equipo de cada tarjeta', () => {
    const DOP = 'Dirección de Operación';
    const kCarga = clave({ direccion: DOP, subdireccion: SSC, gerencia: CARGA });
    const kGSO = clave({ direccion: DOP, subdireccion: SSO, gerencia: GSO });
    const kFauna = clave({ direccion: DOP, subdireccion: SSO, gerencia: GSO, coordinacion: FAUNA });
    const gente = () => [
        fila({ gerencia: CARGA, num: '9001', nombre: 'Jefa Inventada', puesto: 'Gerente de Carga', nivel: 'N32' }),
        fila({ gerencia: CARGA, num: '9002', nombre: 'Equipo Uno', puesto: 'Analista', nivel: 'N3' }),
        fila({ gerencia: CARGA, num: '9003', nombre: 'Equipo Dos', puesto: 'Analista', nivel: 'N5' }),
        fila({ gerencia: GSO, num: '9004', nombre: 'Equipo Tres', puesto: 'Técnico', nivel: 'N4', comisionado: '1', direccion_comisionado: DOP, gerencia_comisionado: CARGA }),
        fila({ gerencia: CARGA, num: '', nombre: 'VACANTE', puesto: 'Auxiliar' }),
        fila({ coordinacion: FAUNA, num: '9005', nombre: 'Sola Inventada', puesto: 'Coordinador de Control de Fauna' }),
    ];
    const abrir = async (filas, extra) => {
        document.body.innerHTML = '<div id="colaboradores-section"></div>';
        await org.abrir(Object.assign({
            contenedor: document.getElementById('colaboradores-section'), cargar: async () => filas || gente(), get, columna: k => k, policy,
            puedeEditar: true, cliente: async () => null, guardar: async () => {}, historial: async () => {}, fotoBase: '', fotoExts: ['jpg'], verFicha: () => {},
        }, extra));
        const c = document.querySelector('[data-equipos="cerrar"]');       // lo desplegado se recuerda: cada prueba empieza compacta
        if (!c.disabled) c.click();
    };
    const tarjeta = k => Array.from(document.querySelectorAll('#og-lienzo .og-t')).find(t => t.dataset.clave === k);
    const numero = k => tarjeta(k).querySelector('.og-cnt');
    const equipo = k => { const e = tarjeta(k).nextElementSibling; return e && e.classList.contains('og-eq') ? e : null; };

    test('empieza compacto; el número despliega a su gente debajo, sin repetir a quien encabeza, y otra vez lo compacta', async () => {
        await abrir();
        expect(document.querySelector('.og-eq')).toBeNull();
        expect(numero(kCarga).textContent).toBe('4');
        expect(numero(kCarga).getAttribute('aria-expanded')).toBe('false');
        numero(kCarga).click();
        expect(numero(kCarga).getAttribute('aria-expanded')).toBe('true');
        expect(Array.from(equipo(kCarga).querySelectorAll('.og-per b')).map(b => b.textContent)).toEqual(['Equipo Dos', 'Equipo Tres', 'Equipo Uno']);  // por nivel
        expect(equipo(kCarga).querySelector('.og-eq-tit').textContent).toBe('3 a su cargo');
        expect(equipo(kCarga).querySelector('[data-num="9004"]').textContent).toContain('comisión');
        expect(equipo(kCarga).textContent).toContain('1 plaza vacante');
        expect(Array.from(equipo(kCarga).querySelectorAll('.og-per-niv')).map(x => x.textContent)).toEqual(['N5', 'N4', 'N3']);
        expect(tarjeta(kCarga).querySelector('.og-per-niv')).toBeNull();     // el nivel sólo va en la gente desplegada
        expect(document.getElementById('og-panel').hidden).toBe(true);     // desplegar no abre el panel
        numero(kCarga).click();
        expect(equipo(kCarga)).toBeNull();
        expect(numero(kCarga).getAttribute('aria-expanded')).toBe('false');
        numero(kCarga).click();
        equipo(kCarga).querySelector('.og-eq-tit').click();                // también desde la caja
        expect(equipo(kCarga)).toBeNull();
    });

    test('si sólo está quien encabeza, el número se queda como número', async () => {
        await abrir();
        expect(numero(kFauna).textContent).toBe('1');
        expect(numero(kFauna).tagName).toBe('SPAN');
    });

    test('tocar a alguien del equipo abre su área con esa persona señalada; con Enter también', async () => {
        await abrir();
        numero(kCarga).click();
        equipo(kCarga).querySelector('[data-num="9002"]').click();
        expect(document.getElementById('og-panel').hidden).toBe(false);
        expect(document.querySelector('#og-panel .og-chip-on').dataset.num).toBe('9002');
        expect(equipo(kCarga).querySelector('.og-per.on').dataset.num).toBe('9002');
        equipo(kCarga).querySelector('[data-num="9003"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        expect(document.querySelector('#og-panel .og-chip-on').dataset.num).toBe('9003');
        expect(document.querySelectorAll('.og-per.on')).toHaveLength(1);
    });

    test('Enter en el número lo despliega; no selecciona la tarjeta', async () => {
        await abrir();
        const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        numero(kCarga).dispatchEvent(e);
        expect(e.defaultPrevented).toBe(false);                            // el navegador lo convierte en clic del botón
        expect(document.getElementById('og-panel').hidden).toBe(true);
    });

    test('«Equipos» despliega o compacta todas a la vez, y lo desplegado sigue así al redibujar', async () => {
        await abrir();
        const abre = document.querySelector('[data-equipos="abrir"]');
        const cierra = document.querySelector('[data-equipos="cerrar"]');
        expect(cierra.disabled).toBe(true);
        abre.click();
        expect(document.querySelectorAll('.og-eq')).toHaveLength(document.querySelectorAll('button.og-cnt').length);
        expect(abre.disabled).toBe(true);
        cierra.click();
        expect(document.querySelector('.og-eq')).toBeNull();
        numero(kCarga).click();
        document.querySelector('[data-modo="cargos"]').click();
        document.querySelector('[data-modo="personas"]').click();
        expect(equipo(kCarga)).not.toBeNull();
    });

    test('en «Solo cargos» salen los puestos con sus plazas, sin un solo nombre', async () => {
        await abrir();
        numero(kCarga).click();
        document.querySelector('[data-modo="cargos"]').click();
        const t = equipo(kCarga).textContent;
        expect(t).toContain('Analista');
        expect(t).toContain('2 ocupadas');
        expect(t).toContain('1 vacante');
        expect(document.getElementById('og-lienzo').textContent).not.toMatch(/Equipo (Uno|Dos|Tres)|Jefa Inventada/);
        expect(equipo(kCarga).querySelector('[data-num]')).toBeNull();
        document.querySelector('[data-modo="personas"]').click();
    });

    test('buscar a alguien que está dentro de un equipo lo despliega y lo señala', async () => {
        await abrir();
        const q = document.getElementById('og-buscar');
        q.value = 'Equipo Uno';
        q.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 160));
        document.querySelector('#og-res button').click();
        expect(equipo(kCarga).querySelector('.og-per.on').dataset.num).toBe('9002');
        expect(tarjeta(kCarga).classList.contains('og-sel')).toBe(true);
    });

    test('con ⇄ en marcha, tocar el equipo de un área es tocar el área', async () => {
        await abrir();
        numero(kCarga).click();
        tarjeta(kFauna).click();
        document.querySelector('#og-panel [data-acc="colocar"]').click();
        equipo(kCarga).querySelector('.og-per').click();
        expect(document.getElementById('og-dialogo').hidden).toBe(false);
        expect(document.getElementById('og-dialogo').textContent).toContain('Gerencia de Carga');
    });

    test('lo escrito se escapa, y al descargar se elige cómo salen los equipos', () => {
        const m = modelo([fila({ gerencia: GSO, nombre: 'Uno' }), fila({ gerencia: GSO, nombre: '<img src=x onerror=alert(1)>', puesto: '<b>x</b>' })]);
        const html = org.dibujarLienzo(m, { modo: 'personas', abiertos: new Set([kGSO]) });
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(html).not.toContain('<img src=x');
        expect(org.dibujarLienzo(m, { modo: 'personas' })).not.toContain('og-eq');
        const archivo = org.paginasDescarga(m, { modo: 'personas', exportar: true, todosAbiertos: true }, true);
        expect(archivo[0].html).toContain('og-eq-gente');
        expect(archivo.map(p => p.html).join('')).not.toContain('<button');    // en el archivo no hay nada que tocar
    });

    test('descargar: por omisión como se ve; si una página sale en blanco, se dibuja otra vez', async () => {
        await abrir();
        numero(kCarga).click();
        document.getElementById('og-descargar').click();
        const op = () => Array.from(document.querySelectorAll('.og-dsc [data-equipos]'));
        expect(op().map(b => b.textContent)).toEqual(['Solo el número', 'Como en el mapa (1)', 'Todos desplegados']);
        expect(op().find(b => b.classList.contains('on')).dataset.equipos).toBe('mapa');
        const chk = document.getElementById('og-dsc-areas');
        chk.checked = false;
        chk.dispatchEvent(new Event('change', { bubbles: true }));
        const vistas = [];
        window.html2canvas = jest.fn(async (el, o) => {
            vistas.push({ texto: el.textContent, escala: o.scale });
            const alfa = vistas.length === 1 ? 0 : 255;
            return { width: 100, height: 50, toDataURL: () => 'data:image/png;base64,QUJD', getContext: () => ({ getImageData: () => ({ data: [0, 0, 0, alfa] }) }) };
        });
        window.JSZip = class { file() {} async generateAsync() { return new Blob(['x']); } };
        const crear = URL.createObjectURL, quitar = URL.revokeObjectURL, clic = HTMLAnchorElement.prototype.click;
        URL.createObjectURL = () => 'blob:prueba'; URL.revokeObjectURL = () => {}; HTMLAnchorElement.prototype.click = () => {};
        try {
            document.querySelector('[data-fmt="docx"]').click();
            document.querySelector('.og-dsc [data-r="ok"]').click();
            for (let i = 0; i < 160 && !/Listo|No se/.test(document.getElementById('og-toast').textContent); i++) await new Promise(r => setTimeout(r, 25));
            expect(document.getElementById('og-toast').textContent).toMatch(/Listo/);
            expect(vistas).toHaveLength(2);
            expect(vistas[1].escala).toBeLessThan(vistas[0].escala);
            expect(vistas[1].texto).toContain('Equipo Uno');
        } finally {
            URL.createObjectURL = crear; URL.revokeObjectURL = quitar; HTMLAnchorElement.prototype.click = clic;
            delete window.html2canvas; delete window.JSZip;
        }
    });
});

describe('fotos ligeras: miniaturas sólo de lo que se ve', () => {
    const DOP = 'Dirección de Operación';
    const kCarga = clave({ direccion: DOP, subdireccion: SSC, gerencia: CARGA });
    const BASE = 'https://fotos.invalid/';
    let pedidas, sinFoto, medidas, guardado, activas, tope;
    beforeEach(() => {
        pedidas = []; sinFoto = new Set(); activas = 0; tope = 0;
        guardado = { rect: Element.prototype.getBoundingClientRect, ctx: HTMLCanvasElement.prototype.getContext, blob: HTMLCanvasElement.prototype.toBlob, url: URL.createObjectURL, quitar: URL.revokeObjectURL };
        medidas = { left: 100, top: 100, right: 140, bottom: 140, width: 40, height: 40 };
        Element.prototype.getBoundingClientRect = () => medidas;
        HTMLCanvasElement.prototype.getContext = () => ({ drawImage: () => {} });
        HTMLCanvasElement.prototype.toBlob = function (ok) { ok(new Blob(['x'])); };
        URL.createObjectURL = () => 'blob:mini';
        URL.revokeObjectURL = () => {};
        window.createImageBitmap = async () => ({ width: 200, height: 250, close: () => {} });
        window.fetch = async u => {
            pedidas.push(u.replace(BASE, ''));
            activas++; tope = Math.max(tope, activas);
            await new Promise(r => setTimeout(r, 5));
            activas--;
            const falta = sinFoto.has(u.replace(BASE, ''));
            return { ok: !falta, status: falta ? 400 : 200, blob: async () => new Blob(['x']) };
        };
    });
    afterEach(() => {
        Element.prototype.getBoundingClientRect = guardado.rect;
        HTMLCanvasElement.prototype.getContext = guardado.ctx;
        HTMLCanvasElement.prototype.toBlob = guardado.blob;
        URL.createObjectURL = guardado.url; URL.revokeObjectURL = guardado.quitar;
        delete window.createImageBitmap; delete window.fetch; delete window.employeePhotoUpload;
    });
    const abrir = async desde => {
        const filas = Array.from({ length: 9 }, (_, i) => fila({ gerencia: CARGA, num: String(desde + i), puesto: i ? 'Analista' : 'Gerente de Carga', nivel: i ? 'N4' : 'N32' }));
        document.body.innerHTML = '<div id="colaboradores-section"></div>';
        await org.abrir({
            contenedor: document.getElementById('colaboradores-section'), cargar: async () => filas, get, columna: k => k, policy,
            puedeEditar: false, cliente: async () => null, guardar: async () => {}, historial: async () => {}, fotoBase: BASE, fotoExts: ['jpg'],
        });
        const c = document.querySelector('[data-equipos="cerrar"]');
        if (!c.disabled) c.click();
    };
    const numero = () => Array.from(document.querySelectorAll('#og-lienzo .og-t')).find(t => t.dataset.clave === kCarga).querySelector('.og-cnt');
    const espera = ms => new Promise(r => setTimeout(r, ms));

    test('la gente sin desplegar no pide su foto; al desplegar, primero iniciales y luego la miniatura, de tres en tres y una sola vez', async () => {
        await abrir(81000);
        await espera(200);
        expect(pedidas).toEqual(['81000.jpg']);                                  // sólo quien encabeza, que es quien se ve
        numero().click();
        const eq = document.querySelector('.og-eq');
        expect(eq.querySelectorAll('img')).toHaveLength(0);
        expect(eq.querySelectorAll('.og-ini')).toHaveLength(8);
        await espera(260);
        expect(eq.querySelectorAll('img[src="blob:mini"]')).toHaveLength(8);
        expect(eq.querySelector('img').dataset.grande).toMatch(/^https:\/\/fotos\.invalid\/8100\d\.jpg$/);   // para verla en grande
        expect(tope).toBeLessThanOrEqual(3);
        numero().click();
        numero().click();                                                        // ya hechas: salen de una vez
        expect(document.querySelectorAll('.og-eq img')).toHaveLength(8);
        expect(pedidas).toHaveLength(9);
    });

    test('lo que está fuera de la pantalla o tan lejos que no se distingue no se baja', async () => {
        medidas = { left: 9000, top: 100, right: 9040, bottom: 140, width: 40, height: 40 };
        await abrir(82000);
        numero().click();
        await espera(220);
        expect(pedidas).toEqual([]);
        medidas = { left: 100, top: 100, right: 108, bottom: 108, width: 8, height: 8 };
        document.querySelector('[data-zoom="-"]').click();
        await espera(220);
        expect(pedidas).toEqual([]);
        medidas = { left: 100, top: 100, right: 140, bottom: 140, width: 40, height: 40 };
        document.querySelector('[data-zoom="+"]').click();
        await espera(300);
        expect(pedidas).toHaveLength(9);
    });

    test('la que sólo existe en png se encuentra; quien no tiene se queda con sus iniciales y se recuerda', async () => {
        const fotos = require('../js/employee-photo-upload.js');
        window.employeePhotoUpload = fotos;
        ['83000.jpg', '83001.jpg', '83001.png', '83001.jpeg'].forEach(x => sinFoto.add(x));
        await abrir(83000);
        numero().click();
        await espera(400);
        expect(document.querySelector('#og-lienzo .og-t img').dataset.grande).toBe(BASE + '83000.png');
        expect(fotos.fotoConocida('83000')).toBe('png');
        expect(document.querySelector('.og-per[data-num="83001"] .og-ini')).not.toBeNull();
        expect(fotos.fotoConocida('83001')).toBe('');
    });
});
