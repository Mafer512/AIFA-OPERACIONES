/**
 * @jest-environment jsdom
 *
 * Que «Instalar la app» instale de verdad (y no deje un acceso directo, con
 * el que Android muestra los avisos como de Chrome).
 */
const fs = require('fs');
const path = require('path');
const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('el manifiesto se declara a sí mismo con la misma dirección que usa la página', () => {
    const m = JSON.parse(leer('manifest.webmanifest'));
    const href = leer('index.html').match(/<link rel="manifest" href="([^"]+)"/)[1];
    expect(m.related_applications).toEqual([{ platform: 'webapp', url: href }]);
    expect(m.prefer_related_applications).toBe(false);
    expect(m.display).toBe('standalone');
});

describe('¿app o acceso directo?', () => {
    const conEquipo = async ({ android, standalone, apps }) => {
        jest.spyOn(navigator, 'userAgent', 'get').mockReturnValue(android ? 'Linux; Android 15; Chrome' : 'Windows; Chrome');
        window.matchMedia = () => ({ matches: standalone });
        navigator.getInstalledRelatedApps = apps ? async () => apps : undefined;
        new Function(leer('js/notifications.js'))();
        return window.AifaPush.tipoInstalacion();
    };
    test('distingue la app instalada del acceso directo', async () => {
        expect(await conEquipo({ android: true, standalone: true, apps: [{ platform: 'webapp' }] })).toBe('app');
        expect(await conEquipo({ android: true, standalone: true, apps: [] })).toBe('acceso');
        expect(await conEquipo({ android: true, standalone: false, apps: [] })).toBe('navegador');
        expect(await conEquipo({ android: true, standalone: true })).toBe('desconocido');
        expect(await conEquipo({ android: false, standalone: true })).toBe('app');
    });
});

describe('el botón de instalar', () => {
    const js = leer('script.js');
    const cuerpo = js.slice(js.indexOf('function setupPwaInstallExperience()'), js.indexOf('function parseIsoDay('));
    const montar = previo => {
        window.__aifaInstalar = previo;
        const pasos = jest.fn();
        new Function('showInstallInstructions', `const isAndroidDevice = false; let deferredPwaInstallEvent = null, installAppModalInstance = null;
            const registerServiceWorkerIfNeeded = () => null, setupServiceWorkerLifecycle = () => {}, startAppUpdatePolling = () => {},
                updateInstallSupportAlert = () => {}, showNotification = () => {}, checkForAppUpdates = async () => {};
            ${cuerpo}; setupPwaInstallExperience();`)(pasos);
        return pasos;
    };
    test('usa lo que Chrome ofreció antes de cargar script.js', async () => {
        const prompt = jest.fn();
        const pasos = montar({ prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) });
        await window.instalarApp();
        expect(prompt).toHaveBeenCalledTimes(1);
        expect(pasos).not.toHaveBeenCalled();
    });
    test('en Android, sin oferta de Chrome, manda a la página ligera de instalación', () => {
        expect(cuerpo).toContain("if (isAndroidDevice) { window.location.href = 'instalar.html'; return; }");
    });
    test('en computadora, si Chrome no lo ofrece, muestra los pasos', async () => {
        const pasos = montar(null);
        await window.instalarApp();
        expect(pasos).toHaveBeenCalledTimes(1);
    });
});
