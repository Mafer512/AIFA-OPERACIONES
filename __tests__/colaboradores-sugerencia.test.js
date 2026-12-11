/**
 * @jest-environment jsdom
 *
 * Buscador de Colaboradores: tocar una sugerencia abre a esa persona, aunque
 * su número de empleado traiga guion («1525-3»). Antes ese número se ponía en
 * el campo del nombre y salía «Sin resultados».
 *
 * Los nombres de aquí son inventados.
 */
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r\n/g, '\n');

function extraer(inicio) {
    const i = html.indexOf(inicio);
    if (i < 0) throw new Error('No está ' + inicio);
    let nivel = 0;
    for (let j = html.indexOf('{', i); j < html.length; j++) {
        if (html[j] === '{') nivel++;
        else if (html[j] === '}' && --nivel === 0) return html.slice(i, j + 1) + ';';
    }
    throw new Error('Sin cierre');
}

const FILAS = [
    { num: '1139', nombre: 'Ana Prueba Martínez', puesto: 'Técnico' },
    { num: '1525-3', nombre: 'Luis Ejemplo Martínez', puesto: 'Oficial' },
    { num: '1769', nombre: 'Sofía Demo Martínez', puesto: 'Oficial' },
];

function armar() {
    document.body.innerHTML = '<input id="colab-num-input"><input id="colab-name-input"><div id="colab-suggestions-list"></div>';
    const abiertas = [];
    const busquedas = [];
    new Function('window', 'document', 'FILAS', 'abiertas', 'busquedas', `
        const gc = (c, k) => c[k];
        const val = v => (v == null ? '' : String(v));
        const norm = v => String(v == null ? '' : v).normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().trim();
        const colabSemaforoHtml = () => '';
        async function colabCargarTodos() { return FILAS; }
        function renderFicha(c) { abiertas.push(c); }
        window.colabBuscar = async () => { busquedas.push([document.getElementById('colab-num-input').value, document.getElementById('colab-name-input').value]); };
        const colabBuscar = (...a) => window.colabBuscar(...a);
        ${extraer('async function colabAutocompletar(')}
        ${extraer('window.colabSeleccionarSugerencia = async function(')}
        window.colabAutocompletar = colabAutocompletar;
    `)(window, document, FILAS, abiertas, busquedas);
    return { abiertas, busquedas };
}

const espera = () => new Promise(r => setTimeout(r, 0));

test('tocar la sugerencia de un número con guion abre a esa persona y pone su número donde va', async () => {
    const { abiertas, busquedas } = armar();
    document.getElementById('colab-name-input').value = 'martin';
    await window.colabAutocompletar('martin');
    const items = document.querySelectorAll('.colab-sug-item');
    expect(items).toHaveLength(3);
    items[1].click();
    await espera();
    expect(abiertas).toEqual([FILAS[1]]);
    expect(busquedas).toEqual([]);
    expect(document.getElementById('colab-num-input').value).toBe('1525-3');
    expect(document.getElementById('colab-name-input').value).toBe('');
    expect(document.getElementById('colab-suggestions-list').innerHTML).toBe('');
});

test('desde otros módulos, un número con guion también se busca como número', async () => {
    const { busquedas } = armar();
    await window.colabSeleccionarSugerencia('1525-3');
    expect(busquedas).toEqual([['1525-3', '']]);
    await window.colabSeleccionarSugerencia('Sofía Demo');
    expect(busquedas[1]).toEqual(['', 'Sofía Demo']);
});
