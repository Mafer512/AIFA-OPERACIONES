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
    expect(html.length).toBeLessThan(20000);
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
    expect(titulo()).toBe('No se pudo instalar como app');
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

test('acceso directo, otro navegador, ya instalada y iPhone', async () => {
    await montar({ standalone: true });
    expect(titulo()).toBe('Este ícono es un acceso directo');
    expect(document.getElementById('otro').getAttribute('href')).toContain('package=com.android.chrome');
    await montar({ navegador: 'Android SamsungBrowser/25 Chrome/120' });
    expect(titulo()).toBe('Ábrela en Chrome');
    await montar({ instalada: [true] });
    expect(titulo()).toBe('AIFA Ops ya está instalada');
    await montar({ navegador: 'iPhone Safari' });
    expect(titulo()).toBe('Agrégala a tu iPhone');
});
