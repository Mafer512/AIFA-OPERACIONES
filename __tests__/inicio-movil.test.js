/**
 * La pantalla de inicio en el teléfono (inicio-movil.css): no debe tocar la
 * computadora ni los módulos.
 */
const fs = require('fs');
const path = require('path');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const css = leer('inicio-movil.css').replace(/\/\*[\s\S]*?\*\//g, '');

test('todo va dentro de una consulta de pantalla de teléfono', () => {
    let nivel = 0, medio = '';
    css.split('\n').forEach(l => {
        if (nivel === 0 && l.trim()) { medio = l; expect(l).toMatch(/^@media \(max-width: (767|384|359)\.98px\)/); }
        nivel += (l.match(/{/g) || []).length - (l.match(/}/g) || []).length;
    });
    expect(nivel).toBe(0);
    expect(medio).not.toBe('');
});

test('el encabezado, los accesos y las tarjetas sólo cambian en el inicio, no dentro de un módulo', () => {
    const sel = css.match(/body\.navdeck-mode[^ ,{]*/g);
    expect(sel.length).toBeGreaterThan(20);
    expect(sel.every(s => s.startsWith('body.navdeck-mode:not(.navdeck-active)'))).toBe(true);
});

test('se carga después de los estilos que ajusta', () => {
    const html = leer('index.html');
    expect(html.indexOf('inicio-movil.css')).toBeGreaterThan(html.indexOf('href="seguimiento.css'));
    expect(html.indexOf('inicio-movil.css')).toBeGreaterThan(html.indexOf('href="style.css'));
});
