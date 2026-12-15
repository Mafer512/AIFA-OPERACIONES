/**
 * @jest-environment jsdom
 *
 * Tutorial interactivo de Seguimiento (js/seguimiento-tutorial.js).
 * Lo de verdad (el cursor llenando el formulario) se probó en el navegador;
 * aquí, que nunca cree nada y que esté conectado.
 */
const fs = require('fs');
const path = require('path');
const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

const T = require('../js/seguimiento-tutorial.js');

test('dos recorridos: tarea rápida y con subtareas', () => {
    expect(Object.keys(T.RECORRIDOS)).toEqual(['rapida', 'subtareas']);
    expect(T.RECORRIDOS.rapida.pasos.map(p => p.titulo)).toEqual(expect.arrayContaining(['¿Qué hay que hacer?', '¿De qué área?', '¿Para cuándo?']));
    expect(T.RECORRIDOS.subtareas.pasos.some(p => p.sel === '#seg-ck-nuevo')).toBe(true);
});

test('nunca da clic en «Crear tarea»: sólo lo señala', () => {
    const src = leer('js/seguimiento-tutorial.js');
    expect(src).not.toMatch(/clic\('\[data-dr="crear"\]'/);
    expect(src).not.toMatch(/data-dr="crear-otra"/);
    const crear = T.RECORRIDOS.rapida.pasos.find(p => p.sel === '[data-dr="crear"]');
    expect(crear.accion).toBeUndefined();
});

test('al terminar se elige: ajustarla y crearla, o descartar la práctica', () => {
    const src = leer('js/seguimiento-tutorial.js');
    expect(src).toMatch(/data-segt="descartar"/);
    expect(src).toMatch(/data-segt="quedar"/);
});

test('arranca, se ve la tarjeta y Esc lo cierra sin dejar nada', () => {
    document.body.innerHTML = '<button id="seg-btn-nueva">Nueva tarea</button>';
    window.matchMedia = () => ({ matches: true });
    expect(T.iniciar('rapida')).toBe(true);
    expect(document.querySelector('.segt-card').textContent).toContain('Tarea rápida');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(T._activo()).toBe(false);
    expect(document.querySelector('.segt-card')).toBeNull();
    expect(localStorage.getItem('seg_tutorial_visto_v1')).toBe('1');
});

test('la página lo carga antes del módulo y hay botón «Tutorial» y acceso desde la Guía', () => {
    const html = leer('index.html');
    expect(html.indexOf('js/seguimiento-tutorial.js')).toBeGreaterThan(0);
    expect(html.indexOf('js/seguimiento-tutorial.js')).toBeLessThan(html.indexOf('js/seguimiento.js?v='));
    const seg = leer(path.join('js', 'seguimiento' + '.js'));
    expect(seg).toMatch(/id="seg-btn-tutorial"/);
    expect(seg).toMatch(/data-segt-abrir="rapida"/);
    expect(seg).toMatch(/data-segt-abrir="subtareas"/);
});
