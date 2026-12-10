/**
 * @jest-environment jsdom
 *
 * El tono de los avisos con la app abierta en iPhone: iOS sólo deja sonar lo
 * que un toque habilitó antes.
 */
const fs = require('fs');
const path = require('path');
const js = fs.readFileSync(path.join(__dirname, '..', 'js', 'seguimiento.js'), 'utf8');
const bloque = js.slice(js.indexOf("    const TONO = "), js.indexOf('    const esAndroid = '));
const pausa = () => new Promise(r => setTimeout(r, 0));

let sonaron, contexto, conAudio;
const montar = plataforma => {
    sonaron = []; conAudio = []; contexto = null;
    jest.spyOn(navigator, 'userAgent', 'get').mockReturnValue(plataforma);
    jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    window.AudioContext = function () {
        contexto = this;
        this.state = 'suspended';
        this.resume = jest.fn(async () => { this.state = 'running'; });
        this.createBuffer = () => 'vacio';
        this.createBufferSource = () => ({ connect() {}, start() { sonaron.push(this.buffer); } });
        this.createGain = () => ({ gain: {}, connect() {} });
        this.decodeAudioData = (b, ok) => ok('tono');
    };
    global.fetch = jest.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
    global.Audio = window.Audio = function () { this.play = async () => { conAudio.push('audio'); }; };
    return new Function(bloque + '; return sonarAviso;')();
};
const tocar = async () => { document.dispatchEvent(new Event('touchend')); await pausa(); await pausa(); };
afterEach(() => { jest.restoreAllMocks(); localStorage.clear(); });

test('tras el primer toque, el aviso suena solo; el tono se baja una vez', async () => {
    const sonar = montar('iPhone');
    expect(contexto).toBeNull();            // sin toque no se prepara nada
    await tocar(); await tocar(); await tocar();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    sonar();
    expect(sonaron).toEqual(['vacio', 'tono']);
    expect(conAudio).toEqual([]);
});

test('al volver de otra app iOS lo suspende: el siguiente toque lo reanuda', async () => {
    const sonar = montar('iPhone');
    await tocar();
    contexto.state = 'interrupted';
    sonar();
    expect(conAudio).toEqual(['audio']);    // intenta por la otra vía
    await tocar();
    sonar(true);
    expect(sonaron).toContain('tono');
});

test('silenciado no prepara nada, y en los demás equipos sigue como antes', async () => {
    localStorage.setItem('aifa.seg.sonido', 'no');
    montar('iPhone');
    await tocar();
    expect(contexto).toBeNull();
    localStorage.clear();
    const sonar = montar('Android Chrome');
    await pausa();
    sonar();
    expect(conAudio).toEqual(['audio']);
});
