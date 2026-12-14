/**
 * Tabla completa de Colaboradores: un archivo guardado dentro de la tabla (foto o PDF
 * de varios MB) o una lista de datos (vacaciones) no se escribe tal cual en la celda.
 * Una sola celda así dejaba la tabla de 33 millones de píxeles de ancho y cada filtro
 * u orden tardaba varias veces más.
 */
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const ini = html.indexOf('const CTBL_LARGO_MAX');
const fin = html.indexOf('function ctblValorFiltro(r, col)');
const { ctblClasificar } = new Function(html.slice(ini, fin) + '\nreturn { ctblClasificar };')();

test('archivos, listas y textos largos salen cortos', () => {
    expect(ctblClasificar('data:image/jpeg;base64,' + 'A'.repeat(800000))).toEqual({ tipo: 'archivo', texto: 'Imagen adjunta', pdf: false });
    expect(ctblClasificar('data:application/pdf;base64,JVBER' + 'A'.repeat(1000))).toMatchObject({ tipo: 'archivo', texto: 'PDF adjunto', pdf: true });
    expect(ctblClasificar('https://x.supabase.co/storage/v1/object/public/employee-cvs/1792.pdf')).toMatchObject({ tipo: 'archivo', pdf: true });
    expect(ctblClasificar(JSON.stringify([{ a: 1 }, { a: 2 }, { a: 3 }]))).toEqual({ tipo: 'lista', texto: '3 registros' });
    expect(ctblClasificar('[]')).toEqual({ tipo: 'lista', texto: '—' });
    const largo = ctblClasificar('x'.repeat(5000));
    expect(largo.tipo).toBe('largo');
    expect(largo.texto.length).toBe(90);
    expect(largo.completo.length).toBe(400);
    expect(ctblClasificar('  Activo ')).toEqual({ tipo: 'texto', texto: 'Activo' });
    expect(ctblClasificar(null)).toEqual({ tipo: 'vacio', texto: '—' });
    expect(ctblClasificar('[nota entre corchetes')).toMatchObject({ tipo: 'texto' });
});

test('la celda, los filtros y el Excel usan la versión corta', () => {
    const fila = html.slice(html.indexOf('function ctblConstruirFilaHtml'), html.indexOf('function ctblPrepararRenderCache'));
    expect(fila).toContain("if (clase.tipo === 'archivo') return `<td><span class=\"ctbl-archivo\">");
    expect(fila).toContain("if (clase.tipo === 'lista')");
    const filtro = html.slice(html.indexOf('function ctblValorFiltro(r, col)'), html.indexOf('function ctblValorFiltro(r, col)') + 400);
    expect(filtro).toContain("c.tipo === 'archivo' || c.tipo === 'lista' ? c.texto");
    const exp = html.slice(html.indexOf('function ctblValorExport(r, k)'), html.indexOf('function ctblValorExport(r, k)') + 500);
    expect(exp).toContain("if (c.tipo === 'archivo') return c.texto + ' (ver en la ficha)';");
});
