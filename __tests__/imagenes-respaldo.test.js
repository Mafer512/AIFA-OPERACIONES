/** @jest-environment jsdom */
// «SIN LOGO AEROLÍNEA» es sólo para logos: la foto de una persona nunca lo muestra.
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const desde = html.indexOf('// Respaldo de imágenes que no cargan.');
const bloque = html.slice(desde, html.indexOf('// Fallback de inicio de sesión', desde));
const LOGO = 'images/airlines/default-airline-logo.svg';
const BASE = 'https://ejemplo.invalid/storage/employee-photos/';
const espera = () => new Promise(r => setTimeout(r, 5));
const falla = async img => { img.dispatchEvent(new Event('error')); await espera(); };
const poner = h => { document.body.innerHTML = h; return document.querySelector('img'); };

beforeAll(() => { expect(desde).toBeGreaterThan(0); new Function(bloque)(); });

test('la foto de una persona cae en una silueta, no en el letrero de aerolínea', async () => {
  const img = poner(`<img src="${BASE}1.jpg" alt="">`);
  await falla(img);
  expect(img.getAttribute('src')).toMatch(/^data:image\/svg/);
  expect(decodeURIComponent(img.getAttribute('src'))).not.toContain('SIN LOGO');
});

test('un logo de aerolínea sí muestra su letrero', async () => {
  let img = poner('<img src="images/airlines/logo_x.png" alt="">');
  await falla(img);
  expect(img.getAttribute('src')).toBe(LOGO);
  img = poner('<div class="itinerary-airline-cell"><img src="images/x.png" alt=""></div>');
  await falla(img);
  expect(img.getAttribute('src')).toBe(LOGO);
});

test('una imagen cualquiera recibe un respaldo neutro y no se repite sin fin', async () => {
  const img = poner('<img src="images/algo.png" alt="">');
  await falla(img);
  const puesto = img.getAttribute('src');
  expect(puesto).toMatch(/^data:image\/svg/);
  await falla(img);
  expect(img.getAttribute('src')).toBe(puesto);
});

test('respeta a la imagen con respaldo propio', async () => {
  const img = poner(`<img src="${BASE}2.jpg" alt="" onerror="void 0">`);
  await falla(img);
  expect(img.getAttribute('src')).toBe(BASE + '2.jpg');
});

test('en el organigrama: encuentra la foto en png, y sin foto pone las iniciales', async () => {
  window.ColaboradoresCatalogos = require('../js/colaboradores-catalogos.js');
  const org = require('../js/colab-organigrama.js');
  const policy = require('../js/colaboradores-directory-policy.js');
  const fila = num => ({ num, nombre: 'Persona Prueba ' + num, puesto: 'Profesional', nivel: 'N4', estatus: 'Activo', comisionado: '0',
    direccion: 'Dirección de Operación', subdireccion: '', gerencia: 'Gerencia de Seguridad Operacional', coordinacion: '',
    direccion_comisionado: '', subdireccion_comisionado: '', gerencia_comisionado: '', coordinacion_comisionado: '' });
  document.body.innerHTML = '<div id="colaboradores-section"></div>';
  await org.abrir({
    contenedor: document.getElementById('colaboradores-section'), cargar: async () => [fila('7001')], get: (r, k) => r[k], columna: k => k, policy,
    puedeEditar: false, cliente: async () => null, guardar: async () => {}, historial: async () => {}, fotoBase: BASE, fotoExts: ['jpg'],
  });
  [...document.querySelectorAll('#og-lienzo .og-t')].find(t => t.textContent.includes('Gerencia de Seguridad Operacional')).click();
  const img = document.querySelector('#og-panel img[data-num="7001"]');
  expect(img.getAttribute('src')).toBe(BASE + '7001.jpg');
  await falla(img);
  expect(img.getAttribute('src')).toBe(BASE + '7001.png');
  await falla(img);
  await falla(img);
  expect(img.isConnected).toBe(false);
  expect(document.body.innerHTML).not.toContain('default-airline-logo');
});
