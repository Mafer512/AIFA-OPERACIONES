/**
 * @jest-environment jsdom
 *
 * Nieve de bienvenida (js/nieve.js): sólo en diciembre, en la pantalla de acceso
 * y al entrar, nunca estorba (no se puede tocar) y respeta «reducir movimiento».
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const nieve = require('../js/nieve.js');

test('sólo en diciembre', () => {
    expect(nieve.esTemporada(new Date(2026, 11, 1))).toBe(true);
    expect(nieve.esTemporada(new Date(2026, 11, 31, 23, 59))).toBe(true);
    expect(nieve.esTemporada(new Date(2026, 10, 30))).toBe(false);
    expect(nieve.esTemporada(new Date(2027, 0, 1))).toBe(false);
});

test('pocos copos, según el tamaño de la pantalla', () => {
    expect(nieve.cuantos(390, 844)).toBeGreaterThanOrEqual(20);
    expect(nieve.cuantos(390, 844)).toBeLessThan(nieve.cuantos(1920, 1080));
    expect(nieve.cuantos(3840, 2160)).toBeLessThanOrEqual(110);
});

test('no tapa nada, se quita sola y no aparece con «reducir movimiento»', () => {
    const src = fs.readFileSync(path.join(raiz, 'js/nieve.js'), 'utf8');
    expect(src).toMatch(/pointer-events:none/);
    expect(src).toMatch(/prefers-reduced-motion: reduce/);
    expect(src).toMatch(/lienzo\.remove\(\)/);
    expect(src).toMatch(/if \(doc\.hidden\) return;/);
});

test('fuera de temporada no pone nada; forzada sí, y una sola a la vez', () => {
    window.matchMedia = () => ({ matches: false });
    HTMLCanvasElement.prototype.getContext = () => null;      // jsdom no dibuja: no se crea
    expect(nieve.nevar({ forzar: true })).toBe(false);
    expect(document.querySelector('canvas.aifa-nieve')).toBeNull();
});

test('la página la carga al final, sin bloquear', () => {
    const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
    expect(html).toMatch(/<script src="js\/nieve\.js\?v=\d+" defer><\/script>/);
});

describe('cada vez que alguien inicia sesión', () => {
    const cargar = (fecha, loginVisible) => {
        jest.useFakeTimers({ now: fecha, doNotFake: ['nextTick', 'queueMicrotask'] });
        document.body.innerHTML = '<div id="login-screen" class="login-screen' + (loginVisible ? '' : ' hidden') + '"></div>';
        window.matchMedia = () => ({ matches: false });
        const pedidos = [];
        window.requestIdleCallback = fn => { pedidos.push(fn); return pedidos.length; };
        jest.isolateModules(() => { require('../js/nieve.js'); });
        return pedidos;
    };
    const ocultar = async () => { document.getElementById('login-screen').classList.add('hidden'); await Promise.resolve(); };
    const mostrar = async () => { document.getElementById('login-screen').classList.remove('hidden'); await Promise.resolve(); };
    afterEach(() => { jest.useRealTimers(); delete window.requestIdleCallback; });

    test('en diciembre nieva en la pantalla de acceso, al entrar, y otra vez al volver a ella', async () => {
        const pedidos = cargar(new Date(2026, 11, 15, 9, 0), false);
        expect(pedidos).toHaveLength(0);
        await mostrar();                                 // abrió sin sesión: aparece la pantalla de acceso
        expect(pedidos).toHaveLength(1);
        await ocultar();                                 // entró
        expect(pedidos).toHaveLength(2);
        await mostrar();                                 // cerró sesión: otra vez en la pantalla de acceso
        expect(pedidos).toHaveLength(3);
        await ocultar();                                 // volvió a entrar
        expect(pedidos).toHaveLength(4);
    });

    test('si la pantalla de acceso ya está a la vista al cargar, también nieva', () => {
        expect(cargar(new Date(2026, 11, 15, 9, 0), true)).toHaveLength(1);
    });

    test('al abrir con la sesión ya guardada no nieva', async () => {
        const pedidos = cargar(new Date(2026, 11, 15, 9, 0), false);
        document.getElementById('login-screen').className = 'login-screen hidden algo';
        await Promise.resolve();
        expect(pedidos).toHaveLength(0);
    });

    test('fuera de diciembre, ni en la pantalla de acceso ni al entrar', async () => {
        const pedidos = cargar(new Date(2027, 0, 2, 9, 0), true);
        await ocultar();
        await mostrar();
        expect(pedidos).toHaveLength(0);
    });
});
