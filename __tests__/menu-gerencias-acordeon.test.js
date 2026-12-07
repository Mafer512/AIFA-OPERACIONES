/**
 * @jest-environment jsdom
 *
 * Inicio en tarjetas: al abrir una gerencia (GOPA, GPyC, Dirección…) se
 * cierran las que estaban abiertas, para que la columna no crezca de más.
 * Y la gerencia abierta se ve como lista con íconos (style.css).
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8').replace(/\r\n/g, '\n');

let cerradas;

beforeAll(() => {
    document.body.innerHTML = `
      <nav id="sidebar-nav">
        <div class="si-group si-group--sub"><div class="collapse show" id="sg-operacion"><div class="si-body si-body--sub">
          <div class="si-group si-group--ger"><button class="si-grp-btn--ger"></button>
            <div class="collapse show" id="sg-gpyc"><div class="si-body si-body--ger"></div></div></div>
          <div class="si-group si-group--ger"><button class="si-grp-btn--ger"></button>
            <div class="collapse" id="sg-direccion"><div class="si-body si-body--ger"></div></div></div>
        </div></div></div>
        <div class="si-group si-group--sub"><div class="collapse show" id="sg-sso"><div class="si-body si-body--sub">
          <div class="si-group si-group--ger"><button class="si-grp-btn--ger"></button>
            <div class="collapse show" id="sg-gopa"><div class="si-body si-body--ger"></div></div></div>
        </div></div></div>
      </nav>`;
    window.bootstrap = {
        Collapse: {
            getInstance: () => null,
            getOrCreateInstance: (el) => ({ hide() { cerradas.push(el.id); el.classList.remove('show'); } }),
        },
    };
    window.eval(leer('js/navigation.js'));
    document.dispatchEvent(new Event('DOMContentLoaded'));
});

beforeEach(() => { cerradas = []; });

const abrir = id => document.getElementById(id).dispatchEvent(new Event('show.bs.collapse', { bubbles: true }));

test('abrir una gerencia cierra las demás que estaban abiertas, también en otra tarjeta', () => {
    abrir('sg-direccion');
    expect(cerradas.sort()).toEqual(['sg-gopa', 'sg-gpyc']);
    // No toca las subdirecciones (Operación y SSO siguen abiertas).
    expect(document.getElementById('sg-operacion').classList.contains('show')).toBe(true);
    expect(document.getElementById('sg-sso').classList.contains('show')).toBe(true);
});

test('si no había otra abierta no cierra nada', () => {
    document.getElementById('sg-direccion').classList.add('show');
    abrir('sg-direccion');
    expect(cerradas).toEqual([]);
});

test('style.css: la gerencia abierta es una lista con íconos, nombre completo y sin cortar', () => {
    const css = leer('style.css');
    const bloque = css.slice(css.indexOf('GERENCIAS DESPLEGADAS'));
    expect(bloque).toContain('.si-group--ger:has(> .collapse.show)');
    expect(bloque).toMatch(/\.si-body--ger \{[^}]*flex-direction: column !important;/);
    expect(bloque).toMatch(/> \.si-link--l2 \{[^}]*justify-content: flex-start !important;/);
    expect(bloque).toMatch(/\.si-txt \{\s*white-space: normal;/);
    expect(bloque).toContain('prefers-reduced-motion');
});

test('style.css: la entrada corre una sola vez (mientras crece y ya abierta) y sin brinco al final', () => {
    const css = leer('style.css');
    const bloque = css.slice(css.indexOf('GERENCIAS DESPLEGADAS'), css.indexOf('PASADA MÓVIL'));
    // El mismo animation en .collapsing y en .collapse.show: no se reinicia al terminar.
    expect(bloque).toMatch(/> \.collapsing > \.si-body--ger > \*,\s*\n\s*body[^{]*> \.collapse\.show > \.si-body--ger > \* \{\s*animation: siGerEntra/);
    // Sin margen abajo en el cuerpo: Bootstrap no lo mide y daba un brinco.
    expect(bloque).toContain('margin: 0 .6rem !important;');
    // La flecha da un cuarto de vuelta (derecha → abajo), no tres cuartos.
    expect(bloque).toMatch(/:not\(\.collapsed\) > \.si-chev \{ transform: none !important; \}/);
});
