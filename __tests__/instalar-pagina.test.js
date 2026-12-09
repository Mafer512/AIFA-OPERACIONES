/**
 * @jest-environment jsdom
 *
 * instalar.html: página ligera que instala la app y comprueba que quede como
 * app de verdad (no como acceso directo).
 */
const fs = require('fs');
const path = require('path');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = leer('instalar.html');
const codigo = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const { setImmediate: turno } = require('timers');
const pausa = () => new Promise(r => turno(r));

let escuchas;
const montar = async ({ navegador = 'Android Chrome/140', standalone = false, instalada = [false] } = {}) => {
    document.body.innerHTML = html.match(/<body>([\s\S]*?)<script>/)[1];
    jest.spyOn(navigator, 'userAgent', 'get').mockReturnValue(navegador);
    window.matchMedia = () => ({ matches: standalone });
    const cola = [...instalada];
    navigator.getInstalledRelatedApps = async () => ((cola.length > 1 ? cola.shift() : cola[0]) ? [{ platform: 'webapp' }] : []);
    escuchas = [];
    const real = window.addEventListener;
    window.addEventListener = (t, f) => { if (t === 'beforeinstallprompt') escuchas.push(f); else real.call(window, t, f); };
    new Function(codigo)();
    window.addEventListener = real;
    for (let i = 0; i < 5; i++) await pausa();
};
const ofrecer = outcome => {
    const e = { preventDefault() {}, prompt: jest.fn(), userChoice: Promise.resolve({ outcome }) };
    escuchas.forEach(f => f(e));
    return e;
};
const titulo = () => document.getElementById('titulo').textContent;
const boton = () => document.getElementById('instalar');
const avanzar = async ms => { for (let t = 0; t < ms; t += 1000) { jest.advanceTimersByTime(1000); for (let i = 0; i < 4; i++) await pausa(); } };

beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('es ligera y usa el mismo manifiesto que la plataforma', () => {
    const m = s => s.match(/<link rel="manifest" href="([^"]+)"/)[1];
    expect(m(html)).toBe(m(leer('index.html')));
    expect(html.length).toBeLessThan(30000);
    expect(html).not.toMatch(/<script[^>]+src=/);
});

test('instala y confirma que quedó como app', async () => {
    await montar({ instalada: [false, false, true] });
    const e = ofrecer('accepted');
    expect(boton().textContent).toBe('Instalar');
    boton().click();
    expect(e.prompt).toHaveBeenCalledTimes(1);
    await pausa();
    expect(titulo()).toBe('Instalando AIFA Ops…');
    await avanzar(5000);
    expect(titulo()).toBe('AIFA Ops quedó instalada');
});

test('si Chrome no logra crear la app, dice qué revisar', async () => {
    await montar();
    ofrecer('accepted'); boton().click();
    await avanzar(95000);
    expect(titulo()).toBe('Chrome no pudo crear la app');
    expect(document.getElementById('apk').className).toContain('es-principal');   // y ofrece la app directa
    expect(document.getElementById('apk-bajar').getAttribute('href')).toBe('descargas/AIFA-Ops.apk');
    expect(document.getElementById('lista-otros').textContent).toBe('EdgeBraveFirefoxSamsung Internet');
    expect(document.querySelector('#lista-otros a').getAttribute('href')).toContain('package=com.microsoft.emmx;S.browser_fallback_url=https%3A%2F%2Fplay.google.com');
    expect(document.getElementById('caja').textContent).toContain('Play Store');
    expect(boton().textContent).toBe('Volver a intentar');
});

test('sin oferta de Chrome: pasos del menú, y avisa si al final quedó bien', async () => {
    await montar({ instalada: [false, false, false, true] });
    await avanzar(11000);
    expect(document.getElementById('caja').textContent).toContain('no «Crear acceso directo»');
    await avanzar(6000);
    expect(titulo()).toBe('AIFA Ops quedó instalada');
});

test('se instala desde cualquier navegador: botón si lo ofrece, o los pasos de su menú', async () => {
    const pasos = () => document.getElementById('caja').textContent;
    // Edge, Samsung, Opera: con el botón; si no confirman el resultado, no se dice que falló.
    for (const n of ['Android Chrome/140 EdgA/140', 'Android SamsungBrowser/28 Chrome/130', 'Android Chrome/140 OPR/90']) {
        await montar({ navegador: n });
        ofrecer('accepted');
        expect(boton().textContent).toBe('Instalar');
        boton().click();
        await avanzar(20000);
        expect(titulo()).toBe('Busca AIFA Ops en tu teléfono');
    }
    // Firefox no tiene botón automático: los pasos salen de inmediato.
    await montar({ navegador: 'Android Firefox/145' });
    expect(titulo()).toBe('Instálala desde el menú');
    expect(document.getElementById('texto').textContent).toContain('Firefox');
    expect(pasos()).toContain('pantalla de inicio');
    // Brave se presenta como Chrome; además necesita un ajuste para los avisos.
    navigator.brave = {};
    await montar();
    ofrecer('accepted'); boton().click();
    await avanzar(20000);
    expect(pasos()).toContain('Usar servicios de Google para mensajes push');
    delete navigator.brave;
});

test('acceso directo, dentro de otra app, ya instalada y iPhone', async () => {
    await montar({ standalone: true });
    expect(titulo()).toBe('Este ícono es un acceso directo');
    await montar({ standalone: true, navegador: 'Android Firefox/145' });
    expect(titulo()).toBe('Ya estás en la app');
    await montar({ navegador: 'Android; wv) Chrome/140 FBAV' });
    expect(titulo()).toBe('Ábrela en tu navegador');
    expect(document.getElementById('otro').getAttribute('href')).not.toContain('package=');
    await montar({ instalada: [true] });
    expect(titulo()).toBe('AIFA Ops ya está instalada');
    await montar({ navegador: 'iPhone CriOS/140' });
    expect(titulo()).toBe('Agrégala a tu iPhone');
    expect(document.getElementById('texto').textContent).toContain('Safari, Chrome, Edge o Firefox');
});

test('en un Huawei, la app directa va primero; en iPhone no se ofrece', async () => {
    await montar({ navegador: 'Linux; Android 10; HUAWEI ELE-L29 Chrome/114' });
    expect(document.getElementById('apk').hidden).toBe(false);
    expect(document.getElementById('apk').className).toContain('es-principal');
    await montar();
    expect(document.getElementById('apk').className).toBe('apk');
    await montar({ navegador: 'iPhone Safari' });
    expect(document.getElementById('apk').hidden).toBe(true);
});
