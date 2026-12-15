/**
 * La ficha de Colaboradores muestra lo que dice el mapa del organigrama:
 * dónde trabaja la persona y qué áreas encabeza (titular, encargado o
 * «también a cargo»), aunque su comisión esté vacía.
 */
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

describe('Ficha: línea «En el organigrama»', () => {
    test('la fila existe en la tabla de Organización y empieza oculta', () => {
        expect(html).toMatch(/<tr id="cf-mapa-fila" hidden>\s*<th>En el organigrama<\/th>\s*<td colspan="4" id="cf-mapa">/);
    });

    test('la ficha la pide al pintarse, con el número de empleado', () => {
        expect(html).toContain("window.colabPintarEnMapa?.(val(gc(c, 'num')));");
    });

    test('se arma con el mapa real y distingue titular, encargado y también a cargo', () => {
        const i = html.indexOf('window.colabPintarEnMapa = async function');
        expect(i).toBeGreaterThan(0);
        const cuerpo = html.slice(i, i + 4000);
        expect(cuerpo).toContain('También a cargo');
        expect(cuerpo).toContain('Encargado(a)');
        expect(cuerpo).toContain('Titular');
        expect(cuerpo).toContain('fijado en el organigrama');
        // Un resultado viejo no pisa la ficha que se abrió después.
        expect(cuerpo).toMatch(/turno/);
        expect(html).toContain('window.colabTitularesDelMapa(');
    });
});
