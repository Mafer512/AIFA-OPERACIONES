/**
 * @jest-environment jsdom
 *
 * Avisos y confirmaciones con el diseño de la plataforma (js/aifa-dialogo.js),
 * en lugar de los cuadros del navegador («127.0.0.1 dice…»). Colaboradores ya no
 * usa alert / confirm / prompt.
 */
const fs = require('fs');
const path = require('path');
const D = require('../js/aifa-dialogo.js');

const boton = r => document.querySelector('.aifa-dlg [data-r="' + r + '"]');
const tecla = key => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

afterEach(() => { document.querySelectorAll('.aifa-dlg-fondo').forEach(n => n.remove()); });

test('confirmar: título, texto con lista, detalle y botones; Aceptar → true', async () => {
    const p = D.confirmar({ titulo: '¿Dar de baja a Ana Prueba?', mensaje: 'Se conserva:\n\n- ficha\n- documentos', detalle: '60-2 → 61-2', tipo: 'peligro', aceptar: 'Sí, dar de baja' });
    await Promise.resolve();
    const dlg = document.querySelector('.aifa-dlg');
    expect(dlg.getAttribute('role')).toBe('alertdialog');
    expect(dlg.querySelector('h5').textContent).toBe('¿Dar de baja a Ana Prueba?');
    expect([...dlg.querySelectorAll('li')].map(l => l.textContent)).toEqual(['ficha', 'documentos']);
    expect(dlg.querySelector('.aifa-dlg-det').textContent).toBe('60-2 → 61-2');
    expect(boton('si').textContent).toBe('Sí, dar de baja');
    // En lo peligroso el foco empieza en «Cancelar»: un Enter distraído no borra nada.
    expect(document.activeElement).toBe(boton('no'));
    boton('si').click();
    await expect(p).resolves.toBe(true);
    expect(document.querySelector('.aifa-dlg')).toBeNull();
});

test('Cancelar, Esc o clic afuera → false; el texto va escapado', async () => {
    let p = D.confirmar({ titulo: '<b>x</b>', mensaje: 'a' });
    await Promise.resolve();
    expect(document.querySelector('.aifa-dlg h5').innerHTML).toBe('&lt;b&gt;x&lt;/b&gt;');
    boton('no').click();
    await expect(p).resolves.toBe(false);
    p = D.confirmar('¿Seguro?');
    await Promise.resolve();
    tecla('Escape');
    await expect(p).resolves.toBe(false);
    p = D.confirmar('¿Seguro?');
    await Promise.resolve();
    document.querySelector('.aifa-dlg-fondo').click();
    await expect(p).resolves.toBe(false);
});

test('avisar: un solo botón; uno a la vez; preguntar devuelve el texto o null', async () => {
    const a = D.avisar({ titulo: '¡Listo!', mensaje: 'Guardado.', tipo: 'ok' });
    const b = D.avisar({ titulo: 'Segundo', mensaje: 'Espera su turno.' });
    await Promise.resolve();
    expect(document.querySelectorAll('.aifa-dlg')).toHaveLength(1);
    expect(boton('no')).toBeNull();
    expect(boton('si').textContent).toBe('Entendido');
    tecla('Enter');
    await a;
    await new Promise(r => setTimeout(r, 0));
    expect(document.querySelector('.aifa-dlg h5').textContent).toBe('Segundo');
    boton('si').click();
    await b;

    let q = D.preguntar({ titulo: 'Nueva carpeta', valor: 'CURSOS' });
    await new Promise(r => setTimeout(r, 0));
    const campo = document.querySelector('.aifa-dlg-campo');
    expect(document.activeElement).toBe(campo);
    campo.value = 'SEGURIDAD';
    boton('si').click();
    await expect(q).resolves.toBe('SEGURIDAD');
    q = D.preguntar({ titulo: 'Nueva carpeta' });
    await new Promise(r => setTimeout(r, 0));
    tecla('Escape');
    await expect(q).resolves.toBeNull();
});

test('Colaboradores ya no usa los cuadros del navegador (sólo como respaldo si no cargó js/aifa-dialogo.js)', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const ini = html.indexOf('window.colabAviso = function');
    const fin = html.indexOf('</script>', html.indexOf('window.colabImprimirFicha'));
    const codigo = html.slice(ini, fin);
    const usos = (codigo.match(/(^|[^.\w])(alert|confirm|prompt)\(/g) || []).length;
    expect(usos).toBe(3);                          // los tres respaldos de colabAviso / colabPreguntar / colabConfirmar
    expect(html.indexOf('<script src="js/aifa-dialogo.js')).toBeLessThan(html.indexOf('window.colabAviso = function'));
    expect(codigo).toContain("titulo: `¿Dar de baja a ${nomBaja}?`");
});
