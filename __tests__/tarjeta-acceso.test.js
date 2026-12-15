/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://aifa.test/app/index.html?usuario=jose.perez#inicio"}
 *
 * Pase de acceso: la tarjeta que se comparte al crear un usuario (o al
 * restablecer su contraseña) para que entre por primera vez.
 */
const fs = require('fs');
const path = require('path');

const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const $ = id => document.getElementById(id);
const esperar = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };

const DATOS = {
    nombre: 'José Pérez García', usuario: 'jose.perez', password: 'Kp7#mQ2*xR9_',
    rol: 'Lector', modulos: ['Agenda de Comités', 'Seguimiento'], area: 'GPyC', correo: '', forzarCambio: true, motivo: 'alta',
};

let copiado;

beforeAll(() => {
    // Login de la página, para el relleno desde el enlace.
    document.body.innerHTML = '<input id="username"><input id="password" type="password">';
    HTMLCanvasElement.prototype.getContext = () => null;
    window.eval(leer('js/tarjeta-acceso.js'));
});

beforeEach(() => {
    copiado = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { copiado.push(t); } } });
    window.TarjetaAcceso.cerrar(true);
});

describe('llegada desde el enlace o el QR', () => {
    test('escribe el usuario en el inicio de sesión y quita el dato de la dirección', () => {
        expect($('username').value).toBe('jose.perez');
        expect(window.location.search).toBe('');
        expect(window.location.hash).toBe('#inicio');
    });
});

describe('mensaje y enlaces', () => {
    const T = () => window.TarjetaAcceso;

    test('el mensaje trae enlace con su usuario, usuario y contraseña, y avisa del cambio', () => {
        const m = T().mensaje(DATOS, true, 'chat');
        expect(m).toContain('*Acceso a AIFA Operaciones*');
        expect(m).toContain('Hola, José.');
        expect(m).toContain('https://aifa.test/app/?usuario=jose.perez');
        expect(m).toContain('Usuario: jose.perez');
        expect(m).toContain('Contraseña temporal: Kp7#mQ2*xR9_');
        expect(m).toMatch(/crear tu propia contraseña/);
        expect(m).toContain('Lector · 2 módulos');
    });

    test('sin contraseña el mensaje no la trae', () => {
        const m = T().mensaje(DATOS, false, 'plano');
        expect(m).not.toContain(DATOS.password);
        expect(m).toMatch(/te la mando por separado/);
        expect(m).not.toContain('*');
    });

    test('al restablecer dice que es su nueva contraseña', () => {
        const m = T().mensaje({ ...DATOS, motivo: 'restablecida' }, true, 'plano');
        expect(m).toMatch(/Se restableció tu contraseña/);
    });

    test('WhatsApp con celular de 10 dígitos agrega la lada 52; sin celular deja elegir el contacto', () => {
        expect(T().enlaces(DATOS, true, '55 1234 5678', '').whatsapp).toMatch(/^https:\/\/wa\.me\/525512345678\?text=/);
        expect(T().enlaces(DATOS, true, '', '').whatsapp).toMatch(/^https:\/\/wa\.me\/\?text=/);
        const txt = decodeURIComponent(T().enlaces(DATOS, true, '', '').whatsapp.split('text=')[1]);
        expect(txt).toContain(DATOS.password);
    });

    test('correo, Outlook y Teams usan el correo escrito; Teams sólo con correo', () => {
        const sin = T().enlaces(DATOS, true, '', '');
        expect(sin.teams).toBe('');
        expect(sin.correo).toMatch(/^mailto:\?subject=/);
        const con = T().enlaces(DATOS, true, '', 'jose@aifa.mx');
        expect(con.correo).toMatch(/^mailto:jose%40aifa\.mx\?subject=Tu%20acceso/);
        expect(con.outlook).toContain('to=jose%40aifa.mx');
        expect(con.teams).toContain('users=jose%40aifa.mx');
        expect(decodeURIComponent(con.correo)).toContain('Contraseña temporal: ' + DATOS.password);
    });

    test('Telegram y SMS llevan el mensaje', () => {
        const e = T().enlaces(DATOS, false, '5512345678', '');
        expect(e.telegram).toMatch(/^https:\/\/t\.me\/share\/url\?url=/);
        expect(e.sms).toMatch(/^sms:\+525512345678\?&body=/);
        expect(decodeURIComponent(e.sms)).not.toContain(DATOS.password);
    });
});

describe('el pase en pantalla', () => {
    test('muestra nombre, rol, módulos y usuario; la contraseña oculta hasta pedirla', () => {
        window.TarjetaAcceso.abrir(DATOS);
        const pase = $('ta-pase');
        expect(pase.textContent).toContain('José Pérez García');
        expect(pase.textContent).toContain('Lector');
        expect(pase.textContent).toContain('2 módulos');
        expect(pase.textContent).toContain('Seguimiento');
        expect(pase.textContent).toContain('jose.perez');
        expect($('ta-pass').textContent).not.toContain(DATOS.password);
        $('ta-ver').click();
        expect($('ta-pass').textContent).toBe(DATOS.password);
        $('ta-ver').click();
        expect($('ta-pass').textContent).not.toContain(DATOS.password);
        expect($('ta-velo').getAttribute('role')).toBe('dialog');
        expect($('ta-velo').getAttribute('aria-modal')).toBe('true');
    });

    test('tocar usuario o contraseña los copia', async () => {
        window.TarjetaAcceso.abrir(DATOS);
        document.querySelector('.ta-campo[data-ta="copiar-usuario"]').click();
        await esperar();
        $('ta-campo-pass').click();
        await esperar();
        expect(copiado).toEqual(['jose.perez', DATOS.password]);
    });

    test('los botones de canal llevan el mensaje y se actualizan al escribir celular o correo', () => {
        window.TarjetaAcceso.abrir(DATOS);
        expect($('ta-c-whatsapp').getAttribute('href')).toMatch(/^https:\/\/wa\.me\/\?text=/);
        expect($('ta-c-teams').getAttribute('aria-disabled')).toBe('true');
        $('ta-tel').value = '5512345678';
        $('ta-tel').dispatchEvent(new Event('input'));
        $('ta-correo').value = 'jose@aifa.mx';
        $('ta-correo').dispatchEvent(new Event('input'));
        expect($('ta-c-whatsapp').getAttribute('href')).toMatch(/^https:\/\/wa\.me\/525512345678/);
        expect($('ta-c-teams').hasAttribute('aria-disabled')).toBe(false);
        expect($('ta-c-teams').getAttribute('target')).toBe('_blank');
        expect($('ta-c-teams').getAttribute('rel')).toBe('noopener');
    });

    test('quitar la contraseña la saca del mensaje y de los enlaces, y ofrece copiarla aparte', async () => {
        window.TarjetaAcceso.abrir(DATOS);
        expect($('ta-aviso-pass').hidden).toBe(true);
        expect($('ta-msg').textContent).toContain(DATOS.password);
        const sw = $('ta-con-pass');
        sw.checked = false;
        sw.dispatchEvent(new Event('change'));
        expect($('ta-aviso-pass').hidden).toBe(false);
        expect($('ta-msg').textContent).not.toContain(DATOS.password);
        expect(decodeURIComponent($('ta-c-whatsapp').getAttribute('href'))).not.toContain(DATOS.password);
        expect($('ta-pass').textContent).toMatch(/aparte/);
        $('ta-aviso-pass').querySelector('[data-ta="copiar-pass"]').click();
        await esperar();
        expect(copiado).toEqual([DATOS.password]);
        expect($('ta-estado').textContent).toMatch(/Contraseña copiada/);
    });

    test('copiar mensaje copia el texto para chat', async () => {
        window.TarjetaAcceso.abrir(DATOS);
        document.querySelector('[data-ta="copiar-msg"]').click();
        await esperar();
        expect(copiado[0]).toContain('*Acceso a AIFA Operaciones*');
        expect($('ta-estado').textContent).toMatch(/Mensaje copiado/);
    });

    test('Compartir del equipo manda el mensaje (y la imagen cuando se puede)', async () => {
        const share = jest.fn(async () => {});
        navigator.share = share;
        window.TarjetaAcceso.abrir(DATOS);
        expect($('ta-btn-compartir')).not.toBeNull();
        $('ta-btn-compartir').click();
        await esperar(8);
        expect(share).toHaveBeenCalledTimes(1);
        expect(share.mock.calls[0][0].text).toContain('jose.perez');
        expect(share.mock.calls[0][0].title).toMatch(/Tu acceso/);
        delete navigator.share;
    });

    test('sin Compartir del equipo no se muestra ese botón', () => {
        window.TarjetaAcceso.abrir(DATOS);
        expect($('ta-btn-compartir')).toBeNull();
    });

    test('Escape cierra y regresa el foco a donde estaba', () => {
        const b = document.createElement('button');
        document.body.appendChild(b);
        b.focus();
        window.TarjetaAcceso.abrir(DATOS);
        $('ta-velo').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect($('ta-velo')).toBeNull();
        expect(document.activeElement).toBe(b);
    });

    test('los datos se escapan', () => {
        window.TarjetaAcceso.abrir({ ...DATOS, nombre: '<img src=x onerror=alert(1)>' });
        expect($('ta-pase').querySelector('img[src="x"]')).toBeNull();
        expect($('ta-titulo').textContent).toBe('<img src=x onerror=alert(1)>');
    });

    test('al restablecer el pase lo dice', () => {
        window.TarjetaAcceso.abrir({ ...DATOS, motivo: 'restablecida' });
        expect($('ta-pase').textContent).toMatch(/Nueva contraseña/);
    });
});
