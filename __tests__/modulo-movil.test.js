/**
 * El encabezado dentro de un módulo, en teléfono y tableta (modulo-movil.css):
 * un solo renglón de botones. No toca el inicio, la computadora ni Estadística.
 * Y en el inicio del teléfono, Hoy y Mañana van en dos columnas a la vista.
 */
const fs = require('fs');
const path = require('path');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const css = leer('modulo-movil.css').replace(/\/\*[\s\S]*?\*\//g, '');
const html = leer('index.html');

test('sólo en pantallas chicas y sólo con un módulo abierto', () => {
    let nivel = 0;
    css.split('\n').forEach(l => {
        if (nivel === 0 && l.trim()) expect(l).toMatch(/^@media .*\(max-width: (991|374)\.98px\) \{$/);
        nivel += (l.match(/{/g) || []).length - (l.match(/}/g) || []).length;
    });
    expect(nivel).toBe(0);
    const sel = css.match(/body\.[^ ,{]*/g);
    expect(sel.length).toBeGreaterThan(20);
    expect(sel.every(s => s === 'body.navdeck-mode.navdeck-active:not(.conci-estadistica-workspace)')).toBe(true);
});

test('lo que se quita del encabezado sigue a la mano: cerrar sesión va en el menú del usuario', () => {
    expect(css).toContain('.logout-button-mobile { display: none !important; }');
    const menu = html.slice(html.indexOf('id="hdr-user-menu"'), html.indexOf('header-subtext'));
    expect(menu).toContain('data-action="logout"');
    expect(css).not.toMatch(/\.(navdeck-back-btn|seg-campana|hdr-user-btn)[^{\[]*\{ display: none/);
});

test('se carga después de los estilos que ajusta', () => {
    ['href="style.css', 'href="director-general.css', 'href="inicio-movil.css'].forEach(x => expect(html.indexOf('href="modulo-movil.css')).toBeGreaterThan(html.indexOf(x)));
});

test('en el inicio del teléfono, Hoy y Mañana son dos columnas (nada que deslizar)', () => {
    const st = leer('style.css');
    const i = st.indexOf('/* Teléfono y tableta: Hoy y Mañana en dos columnas');
    const bloque = st.slice(i, i + 900);
    expect(bloque).toContain('@media (max-width: 1199.98px)');
    expect(bloque).toContain('grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);');
    expect(leer('agenda-privada.css')).not.toMatch(/\.agp-b-lista \{[^}]*overflow-x: auto/);
});
