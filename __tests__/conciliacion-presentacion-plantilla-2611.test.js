/**
 * La plantilla de la presentación de carga sigue a la baraja del 26/11/2026:
 * AIR CLASS LINEAS AEREAS en la tabla de la lámina 2 (renglón 28, entre
 * Aerolíneas Argentinas y Air China) y como número 36 de fletamento en la
 * lámina 9, la nota de mixtas en la lámina 2 y el título de la lámina 5.
 */
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const raiz = path.join(__dirname, '..');
const lamina = async (zip, n) => (await zip.file(`ppt/slides/slide${n}.xml`).async('string'));
const textos = xml => (xml.match(/<a:t>[^<]*<\/a:t>/g) || []).map(s => s.slice(5, -6));

describe('plantilla de la presentación de carga (baraja del 26/11)', () => {
  let zip;
  beforeAll(async () => {
    zip = await JSZip.loadAsync(fs.readFileSync(path.join(raiz, 'plantillas', 'presentacion-carga.pptx')));
  });

  test('la tabla de la lámina 2 trae los 60 renglones del catálogo, en su orden', async () => {
    const t = textos(await lamina(zip, 2));
    const window = {};
    new Function('window', fs.readFileSync(path.join(raiz, 'js', 'conci-carga-catalogo.js'), 'utf8'))(window);
    window.ConciCargaCatalogo.AEROLINEAS.forEach((a, i) => {
      // El último: GALISTAIR también sale antes, en la tabla de wet lease.
      const k = t.lastIndexOf(a.nombre);
      expect(k).toBeGreaterThan(-1);
      expect(t.slice(k + 1, k + 3)).toEqual([`{{H1_OPS_${i + 1}}}`, `{{H1_TON_${i + 1}}}`]);
    });
    expect(t.indexOf('AIR CLASS LINEAS AEREAS')).toBe(t.indexOf('{{H1_TON_27}}') + 1);
    // FLY 7 AIR (libro del 30/11) entre AIR ATLANTA EUROPE y AMERISTAR.
    expect(t.indexOf('FLY 7 AIR')).toBe(t.indexOf('{{H1_TON_58}}') + 1);
    expect(t.join('')).not.toMatch(/\{\{H1_OPS_61\}\}/);
  });

  test('lleva la nota de mixtas y ninguna cifra fija', async () => {
    const xml = await lamina(zip, 2);
    expect(textos(xml).join('')).toContain('Nota: A partir del 17 de septiembre del 2026, las operaciones realizadas por aerolíneas mixtas no se contabilizan');
    for (const cifra of ['14,317', '389,060.31', '1,938.76', '51,600', '14,390', '390,999.07']) {
      expect(xml).not.toContain(`<a:t>${cifra}</a:t>`);
    }
  });

  test('lámina 9: AIR CLASS es la número 36 de fletamento', async () => {
    const t = textos(await lamina(zip, 9)).join('|');
    expect(t).toMatch(/\|36\|Air Class \|?Lineas\|? \|?Aereas/);
  });

  test('lámina 9: FLY 7 AIR es la número 37 y las columnas combinadas cubren los 37', async () => {
    const xml = await lamina(zip, 9);
    expect(textos(xml).join('|')).toMatch(/\|37\|FLY 7 AIR(\||$)/);
    expect(xml).toContain('rowSpan="37"');
    expect(xml).not.toContain('rowSpan="35"');
  });

  test('lámina 5: sin el avión (en su lugar va la tarjeta de FLY 7 AIR)', async () => {
    const xml = await lamina(zip, 5);
    expect(xml).not.toMatch(/name="Picture 6"/);
    expect(await zip.file('ppt/slides/_rels/slide5.xml.rels').async('string')).not.toContain('image11.jpeg');
    expect(fs.existsSync(path.join(raiz, 'images', 'presentacion-carga', 'logos', 'fly-7-air.png'))).toBe(true);
  });

  test('lámina 5: el título dice fletamento de carga', async () => {
    expect(textos(await lamina(zip, 5))[0]).toBe('Aerolíneas que operan en la modalidad de fletamento de carga: ');
  });

  test('el navegador pide la plantilla con versión (se lee con force-cache)', () => {
    const fuente = fs.readFileSync(path.join(raiz, 'js', 'conci-reportes-carga.js'), 'utf8');
    expect(fuente).toMatch(/fetch\(`\$\{ruta\}\?v=\$\{VERSION_RECURSOS\}`, \{ cache: 'force-cache' \}\)/);
  });

  test('el logotipo de AIR CLASS existe', () => {
    expect(fs.existsSync(path.join(raiz, 'images', 'presentacion-carga', 'logos', 'air-class-lineas-aereas.png'))).toBe(true);
  });
});
