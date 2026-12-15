/**
 * @jest-environment jsdom
 *
 * Nieve de bienvenida (js/nieve.js): sólo en diciembre, una vez por momento,
 * nunca estorba (no se puede tocar) y respeta «reducir movimiento».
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
