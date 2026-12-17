/**
 * @jest-environment jsdom
 *
 * Vista previa de las evidencias (js/seguimiento-visor.js): Word y Excel se
 * convierten aquí mismo, sin dejar pasar nada activo del archivo, y en la
 * página se abren sin descargar.
 */
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const XLSX = require('xlsx');
const C = require('../js/seguimiento-core');
const V = require('../js/seguimiento-visor');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const p = (t, pr = '', r = '') => `<w:p><w:pPr>${pr}</w:pPr><w:r><w:rPr>${r}</w:rPr><w:t>${t}</w:t></w:r></w:p>`;

async function docx(cuerpo, partes = {}) {
    const z = new JSZip();
    z.file('word/document.xml', `<?xml version="1.0"?><w:document ${W}><w:body>${cuerpo}</w:body></w:document>`);
    Object.entries(partes).forEach(([k, v]) => z.file(k, v));
    return z.generateAsync({ type: 'uint8array' });
}
const ver = async bytes => {
    const r = await V.docxAHtml(JSZip, bytes);
    const d = document.createElement('div');
    d.innerHTML = r.html;
    return Object.assign(r, { d });
};

describe('Word', () => {
    test('texto con formato, título, lista numerada y viñetas', async () => {
        const lista = n => `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${n}"/></w:numPr>`;
        const r = await ver(await docx(
            p('Acta de entrega', '<w:pStyle w:val="T1"/><w:jc w:val="center"/>') + p('Importante', '', '<w:b/><w:color w:val="C00000"/>') +
            p('Primero', lista(1)) + p('Segundo', lista(1)) + p('Punto', lista(2)) +
            '<w:p><w:del><w:r><w:delText>borrado</w:delText></w:r></w:del><w:ins><w:r><w:t>agregado</w:t></w:r></w:ins></w:p><w:sectPr><w:pgSz w:w="12240"/></w:sectPr>', {
                'word/styles.xml': `<w:styles ${W}><w:style w:type="paragraph" w:styleId="B"><w:rPr><w:b/></w:rPr></w:style>` +
                    '<w:style w:type="paragraph" w:styleId="T1"><w:basedOn w:val="B"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:sz w:val="32"/></w:rPr></w:style></w:styles>',
                'word/numbering.xml': `<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>` +
                    '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="x"/></w:lvl></w:abstractNum>' +
                    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>',
            }));
        const titulo = r.d.querySelector('.is-titulo');
        expect(titulo.textContent).toBe('Acta de entrega');
        expect(titulo.style.textAlign).toBe('center');
        expect(titulo.innerHTML).toContain('font-size:16pt');
        expect(titulo.innerHTML).toContain('font-weight:700');   // heredado del estilo base
        expect(r.html).toContain('color:#C00000');
        expect([...r.d.querySelectorAll('.segv-num')].map(x => x.textContent)).toEqual(['1.', '2.', '•']);
        expect(r.d.textContent).toContain('agregado');
        expect(r.d.textContent).not.toContain('borrado');
        expect(r.ancho).toBe(816);
    });

    test('tablas con celdas unidas', async () => {
        const tc = (t, pr = '') => `<w:tc><w:tcPr>${pr}</w:tcPr>${p(t)}</w:tc>`;
        const r = await ver(await docx(`<w:tbl><w:tr>${tc('Título', '<w:gridSpan w:val="2"/><w:shd w:fill="12304F"/>')}</w:tr>` +
            `<w:tr>${tc('A', '<w:vMerge w:val="restart"/>')}${tc('B')}</w:tr><w:tr>${tc('', '<w:vMerge/>')}${tc('C')}</w:tr></w:tbl>`));
        const celdas = [...r.d.querySelectorAll('td')];
        expect(celdas.map(x => x.textContent)).toEqual(['Título', 'A', 'B', 'C']);
        expect(celdas[0].colSpan).toBe(2);
        expect(celdas[1].rowSpan).toBe(2);
    });

    test('lo que trae el archivo es sólo texto: nada activo ni de fuera', async () => {
        const rel = '<Relationships xmlns="x"><Relationship Id="r1" Target="https://malo.example/x.png" TargetMode="External"/>' +
            '<Relationship Id="r2" Target="media/a.svg"/><Relationship Id="r3" Target="media/a.png"/></Relationships>';
        const img = id => `<w:p><w:r><w:drawing><a:blip r:embed="${id}"/></w:drawing></w:r></w:p>`;
        const r = await ver(await docx(p('&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;alert(2)&lt;/script&gt;', '', '<w:color w:val="red;background:url(x)"/>') +
            '<w:p><w:hyperlink r:id="r1"><w:r><w:t>liga</w:t></w:r></w:hyperlink></w:p>' + img('r1') + img('r2') + img('r3'),
            { 'word/_rels/document.xml.rels': rel, 'word/media/a.svg': '<svg onload="alert(3)"/>', 'word/media/a.png': 'png' }));
        expect(r.d.querySelector('script, a, svg, [onerror], [onload]')).toBeNull();
        expect(r.html).not.toContain('malo.example');
        expect(r.html).not.toContain('url(');
        const imgs = [...r.d.querySelectorAll('img')];
        expect(imgs).toHaveLength(1);
        expect(imgs[0].src.startsWith('data:image/png;base64,')).toBe(true);
    });

    test('un archivo que no es de Word avisa', async () => {
        const z = new JSZip();
        z.file('otra.xml', '<x/>');
        await expect(V.docxAHtml(JSZip, await z.generateAsync({ type: 'uint8array' }))).rejects.toThrow('no trae un documento');
    });
});

describe('Excel', () => {
    test('encabezados, celdas unidas, formato y texto escapado', () => {
        const h = XLSX.utils.aoa_to_sheet([['Reporte', null], ['<b>x</b>', 1234.5]]);
        h['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
        h.B2.w = '$1,234.50';
        const d = document.createElement('div');
        d.innerHTML = V.hojaATabla(XLSX, h).html;
        expect([...d.querySelectorAll('thead th')].map(x => x.textContent)).toEqual(['', 'A', 'B']);
        expect(d.querySelector('tbody td').colSpan).toBe(2);
        expect(d.querySelector('td b')).toBeNull();
        expect(d.querySelector('td.is-num').textContent).toBe('$1,234.50');
    });

    test('hoja vacía y hoja enorme', () => {
        expect(V.hojaATabla(XLSX, XLSX.utils.aoa_to_sheet([])).html).toContain('está vacía');
        const r = V.hojaATabla(XLSX, XLSX.utils.aoa_to_sheet(Array.from({ length: 1200 }, (_, i) => [i])));
        expect(r.recortada).toBe(true);
        expect((r.html.match(/<tr>/g) || []).length).toBe(1001);
    });
});

describe('en la página', () => {
    const esperar = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 20)); };
    const ar = (ruta, nombre, tipo) => ({ path: 'e1/' + ruta, nombre, tipo, tam: 5000, subido_por: 'Ana Demo', subido_en: '2026-12-10T10:00:00' });
    const firmados = [];
    const visor = () => document.querySelector('.segv');
    const tecla = key => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

    beforeAll(async () => {
        document.body.innerHTML = '<nav><a class="menu-item" href="#" id="menu-seguimiento" data-section="seguimiento" style="display:none;">S</a></nav>' +
            '<main><div id="coord-auditoria-section" class="content-section"></div></main>';
        const db = {
            seguimiento_acceso: [{ email: 'ana.demo', nombre: 'Ana Demo', rol: 'admin' }],
            seguimiento_tareas: [{ id: 'e1', folio: 1, titulo: 'Demo', tipo: 'orden', estatus: 'pendiente', prioridad: 'normal', aviso_dias: 7, recurrencia: 'ninguna', subdireccion: 'SSO',
                checklist: [], etiquetas: [], evidencias: [ar('a.xlsx', 'Cuentas.xlsx', 'xlsx'), ar('b.docx', 'Oficio.docx', 'docx'), ar('c.doc', 'Viejo.doc', 'doc'), ar('d.png', 'Foto.png', 'png')] }],
            seguimiento_comentarios: [], seguimiento_actividad: [], agenda_2026: [],
        };
        const libro = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet([['Litros'], [40]]), 'Enero');
        XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet([['Febrero ok']]), 'Febrero');
        const archivos = {
            'e1/a.xlsx': new Uint8Array(XLSX.write(libro, { type: 'array' })),
            'e1/b.docx': await docx(p('Se entrega el oficio')),
            'e1/c.doc': new Uint8Array([0xD0, 0xCF, 0x11, 0xE0]),
        };
        const from = t => {
            const f = [];
            let uno = false;
            const a = {
                eq(c, v) { f.push([c, v]); return a; }, single() { uno = true; return a; }, maybeSingle() { uno = true; return a; },
                then(ok, no) { const d = (db[t] || []).filter(r => f.every(([c, v]) => r[c] === v)); return Promise.resolve({ data: uno ? d[0] || null : d, error: null }).then(ok, no); },
            };
            ['select', 'order', 'limit', 'insert', 'update'].forEach(k => { a[k] = () => a; });
            return a;
        };
        window.supabaseClient = {
            rpc: async () => ({ data: 'admin', error: null }), from, removeChannel() {},
            channel() { const c = { on: () => c, subscribe: () => c }; return c; },
            auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: { user: { email: 'ana.demo', user_metadata: {} } } } }) },
            storage: { from: () => ({
                download: async ruta => (archivos[ruta] ? { data: new Blob([archivos[ruta]]), error: null } : { data: null, error: new Error('no') }),
                createSignedUrl: async (ruta, s, o) => { firmados.push({ ruta, o }); return { data: { signedUrl: 'https://x/' + ruta }, error: null }; },
                createSignedUrls: async rutas => ({ data: rutas.map(r => ({ path: r, signedUrl: 'https://x/' + r })) }),
            }) },
        };
        window.JSZip = JSZip; window.XLSX = XLSX; window.SeguimientoVisor = V;
        window.open = jest.fn(); window.showSection = jest.fn();
        jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        new Function(leer('js/seguimiento.js'))();
        await esperar();
        document.getElementById('seguimiento-section').classList.add('active');
        await esperar();
        window.seguimientoModule.abrir('e1');
        await esperar();
    });

    test('la foto sale en chiquito y todas dicen «Ver»', () => {
        const t = [...document.querySelectorAll('#seg-evid .seg-evid')];
        expect(t).toHaveLength(4);
        expect(t.every(x => x.textContent.includes('Ver'))).toBe(true);
        expect(t[3].querySelector('img').src).toBe('https://x/e1/d.png');
        expect(t[0].querySelector('img')).toBeNull();
    });

    test('Excel se ve aquí mismo, con sus hojas; no descarga ni abre pestañas', async () => {
        document.querySelector('[data-ev="0"]').click();
        await esperar();
        expect(visor().hidden).toBe(false);
        expect(visor().textContent).toContain('Cuentas.xlsx');
        expect(visor().querySelector('.segv-excel').textContent).toContain('Litros');
        // Arriba, al centro, el logo del aeropuerto.
        expect(visor().querySelector('.segv-head .segv-logo img').getAttribute('src')).toBe('images/aifa-alas.png');
        visor().querySelectorAll('.segv-hojas button')[1].click();
        expect(visor().querySelector('.segv-excel').textContent).toContain('Febrero ok');
        expect(window.open).not.toHaveBeenCalled();
        expect(firmados).toHaveLength(0);
    });

    test('con las flechas se pasa a los demás; el .doc lo explica y ofrece descargarlo', async () => {
        tecla('ArrowRight');
        await esperar();
        expect(visor().querySelector('.segv-word').textContent).toContain('Se entrega el oficio');
        tecla('ArrowRight');
        await esperar();
        expect(visor().textContent).toContain('formato anterior (.doc)');
        visor().querySelector('.segv-aviso [data-v="bajar"]').click();
        await esperar(2);
        expect(firmados.pop()).toMatchObject({ ruta: 'e1/c.doc', o: { download: 'Viejo.doc' } });
        tecla('ArrowRight');
        await esperar();
        expect(visor().textContent).toContain('No se pudo mostrar este archivo');
        expect(visor().querySelector('[data-v="otra"]')).not.toBeNull();
    });

    test('Esc cierra sólo la vista previa, no la tarea', () => {
        tecla('Escape');
        expect(visor().hidden).toBe(true);
        expect(document.getElementById('seg-drawer').getAttribute('aria-hidden')).toBe('false');
    });

    test('la página lo carga antes del módulo', () => {
        const h = leer('index.html');
        expect(h.indexOf('js/seguimiento-visor.js')).toBeGreaterThan(0);
        expect(h.indexOf('js/seguimiento-visor.js')).toBeLessThan(h.indexOf('<script src="js/seguimiento.js'));
        expect(C.datosArchivo('docx').nombre).toBe('Word');
    });
});
