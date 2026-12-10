/**
 * @jest-environment jsdom
 *
 * En Android un PDF puesto en un <iframe> se descarga solo. Estas pruebas cuidan
 * que, al abrir la plataforma, ningún recuadro reciba un PDF en esos equipos.
 */
const fs = require('fs');
const path = require('path');
const leer = (f) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
const codigo = leer('js/pdf-movil.js');
const html = leer('index.html');

const UA = {
    huawei: 'Mozilla/5.0 (Linux; Android 12; NOH-LX9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
    linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
};

/** Cada equipo en su propia ventana: el archivo cambia el prototipo de <iframe>. */
function equipo(userAgent, extra, cuerpo) {
    const marco = document.createElement('iframe');
    document.body.appendChild(marco);
    const w = marco.contentWindow;
    Object.entries({ userAgent, maxTouchPoints: 0, pdfViewerEnabled: true, ...extra })
        .forEach(([k, v]) => Object.defineProperty(w.navigator, k, { value: v, configurable: true }));
    w.document.body.innerHTML = cuerpo || '<iframe id="f" data-es-pdf></iframe>';
    w.Function('window', codigo)(w);
    return { w, f: w.document.getElementById('f') };
}
const PDF = 'https://ejemplo.mx/parte-operaciones/parte_operaciones_2026-12-09.pdf?t=1';

describe('En Android el recuadro nunca recibe el PDF', () => {
    test.each([
        ['teléfono', UA.huawei, {}],
        ['teléfono que dice tener visor', UA.huawei, { pdfViewerEnabled: true }],
        ['tableta en modo computadora', UA.linux, { pdfViewerEnabled: false, maxTouchPoints: 5 }],
        ['la app (APK)', UA.linux + ' AIFAOpsApp/1.5', {}],
    ])('%s: queda un botón «Abrir PDF»', (_n, ua, extra) => {
        const { w, f } = equipo(ua, extra);
        expect(w.AifaPdf.sinVisor).toBe(true);
        for (const poner of [() => { f.src = PDF; }, () => f.setAttribute('src', PDF)]) {
            f.removeAttribute('src');
            poner();
            expect(f.getAttribute('src')).toBeNull();
            expect(f.getAttribute('srcdoc')).toContain('Abrir PDF');
            expect(f.getAttribute('srcdoc')).toContain(`href="${PDF}"`);
            expect(f.src).toBe(PDF);
        }
    });

    test('al quitar el PDF o poner otra página, el botón desaparece', () => {
        const { f } = equipo(UA.huawei);
        f.src = PDF; f.removeAttribute('src');
        expect(f.hasAttribute('srcdoc')).toBe(false);
        f.src = PDF; f.src = '';
        expect(f.hasAttribute('srcdoc')).toBe(false);
        f.src = PDF; f.src = 'portal.html?embed=1';
        expect(f.hasAttribute('srcdoc')).toBe(false);
        expect(f.getAttribute('src')).toBe('portal.html?embed=1');
    });

    test('los recuadros que no son PDF siguen igual', () => {
        const { f } = equipo(UA.huawei, {}, '<iframe id="f"></iframe>');
        f.src = 'aifa_plano_interactivo.html';
        expect(f.getAttribute('src')).toBe('aifa_plano_interactivo.html');
        f.src = 'blob:https://ejemplo.mx/1';
        expect(f.getAttribute('src')).toBe('blob:https://ejemplo.mx/1');
    });

    test('el PDF fijo del HTML también queda como botón', () => {
        const { f } = equipo(UA.huawei, {}, '<iframe id="f" data-pdf-src="pdfs/itinerario_mensual.pdf"></iframe>');
        expect(f.getAttribute('src')).toBeNull();
        expect(f.getAttribute('srcdoc')).toContain('Abrir PDF');
    });

    test('recuadros armados como texto: la dirección va escapada', () => {
        const { w } = equipo(UA.huawei);
        const d = w.document.createElement('div');
        d.innerHTML = `<iframe ${w.AifaPdf.atributos('https://x.mx/a.pdf?b=1&c="><i>', true)}></iframe>`;
        expect(d.children).toHaveLength(1);
        expect(d.querySelector('i')).toBeNull();
        expect(d.firstChild.hasAttribute('src')).toBe(false);
    });
});

describe('En computadora y iPhone no cambia nada', () => {
    test.each([
        ['Windows', UA.windows, {}],
        ['Edge que dice no tener visor', UA.windows, { pdfViewerEnabled: false }],
        ['Edge en pantalla táctil', UA.windows, { pdfViewerEnabled: false, maxTouchPoints: 10 }],
        ['Linux de escritorio', UA.linux, {}],
        ['iPhone', UA.iphone, { maxTouchPoints: 5 }],
    ])('%s: el PDF se ve en su recuadro', (_n, ua, extra) => {
        const { w, f } = equipo(ua, extra, '<iframe id="f" data-pdf-src="pdfs/itinerario_mensual.pdf"></iframe>');
        expect(w.AifaPdf.sinVisor).toBe(false);
        expect(f.getAttribute('src')).toBe('pdfs/itinerario_mensual.pdf');
        f.src = PDF;
        expect(f.getAttribute('src')).toBe(PDF);
        expect(w.AifaPdf.atributos('a.pdf', true)).toBe('src="a.pdf"');
    });
});

describe('La página', () => {
    test('carga la protección antes que cualquier otro archivo', () => {
        expect(html.match(/<script[^>]+src="([^"]+)"/)[1]).toMatch(/^js\/pdf-movil\.js/);
    });
    test('ningún recuadro trae un PDF escrito en src: se pediría antes de poder evitarlo', () => {
        const marcos = html.match(/<(iframe|embed|object)\b[^>]*>/g);
        expect(marcos.filter((m) => /\s(src|data)="[^"]*\.pdf/i.test(m))).toEqual([]);
    });
    test('el recuadro del parte de operaciones está marcado como PDF', () => {
        expect(html).toMatch(/<iframe data-es-pdf id="operations-pdf-frame"/);
    });
});
