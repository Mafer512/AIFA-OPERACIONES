/**
 * @jest-environment jsdom
 *
 * Colaboradores: bitácora de consultas (js/colab-bitacora.js, db/colab_bitacora.sql)
 * y archivos cerrados (CV, amonestaciones, comentarios y cursos con enlace firmado).
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');
const BASE = 'https://x.supabase.co/storage/v1/object/public/';

let llamadas;
function cliente() {
    llamadas = { rpc: [], firmas: [] };
    return {
        rpc: jest.fn(async (fn, args) => { llamadas.rpc.push([fn, args]); return { data: null, error: null }; }),
        storage: { from: bucket => ({ createSignedUrl: async (ruta, seg, op) => { llamadas.firmas.push([bucket, ruta, seg, op]); return { data: { signedUrl: 'https://x/firmado/' + ruta }, error: null }; } }) },
    };
}

let B;
const vistaPrevia = jest.fn();
beforeAll(() => {
    document.body.innerHTML = '<div id="colaboradores-section" class="content-section"><div class="cd-exec-actions"></div></div>' +
        '<div id="colab-cv-inline-preview" class="d-none"></div>';
    sessionStorage.setItem('user_role', 'superadmin');
    window.supabaseClient = cliente();
    window.colabToggleCvPreview = vistaPrevia;
    window.colabAbrirTabla = jest.fn();
    B = require('../js/colab-bitacora.js');
});
const esperar = () => new Promise(r => setTimeout(r, 0));

describe('qué archivo es y de quién', () => {
    test('CV, amonestación, comentario y curso', () => {
        const cv = B.ruta(BASE + 'employee-cvs/1525-3.pdf');
        expect(cv).toEqual({ bucket: 'employee-cvs', path: '1525-3.pdf' });
        expect([B.tipoDe(cv), B.numDe(cv)]).toEqual(['cv', '1525-3']);
        const am = B.ruta(BASE + 'employee-cvs/amonest/1525_2.pdf');
        expect([B.tipoDe(am), B.numDe(am)]).toEqual(['amonestacion', '1525']);
        const co = B.ruta(BASE + 'employee-cvs/comentarios/77_1.pdf');
        expect([B.tipoDe(co), B.numDe(co)]).toEqual(['comentario', '77']);
        const cu = B.ruta(BASE + 'colab-cursos-pdfs/1551/curso%20uno.pdf');
        expect(cu.path).toBe('1551/curso uno.pdf');
        expect([B.tipoDe(cu), B.numDe(cu)]).toEqual(['curso', '1551']);
        // Las fotos y otros archivos no se tocan.
        expect(B.ruta(BASE + 'employee-photos/1525.jpg')).toBeNull();
        expect(B.ruta('https://otro.sitio/archivo.pdf')).toBeNull();
    });
});

describe('abrir un archivo cerrado', () => {
    test('un clic en el enlace lo firma 5 minutos, lo abre y lo anota', async () => {
        const w = { location: { replace: jest.fn() }, close: jest.fn() };
        window.open = jest.fn(() => w);
        const li = document.createElement('li');
        li.className = 'ca-item';
        li.innerHTML = '<span class="ca-text">Llegó tarde   al turno del 3 de marzo</span><div class="ca-actions"></div>';
        const a = document.createElement('a');
        a.href = BASE + 'employee-cvs/amonest/1525_2.pdf';
        a.target = '_blank';
        li.querySelector('.ca-actions').appendChild(a);
        document.body.appendChild(li);
        a.click();
        await esperar(); await esperar();
        expect(llamadas.firmas[0]).toEqual(['employee-cvs', 'amonest/1525_2.pdf', 300, undefined]);
        expect(w.location.replace).toHaveBeenCalledWith('https://x/firmado/amonest/1525_2.pdf');
        // Qué amonestación: su número y lo que dice en la ficha.
        expect(llamadas.rpc).toContainEqual(['colab_bitacora_registrar', { p_accion: 'documento', p_num: '1525',
            p_detalle: { tipo: 'amonestacion', archivo: 'amonest/1525_2.pdf', n: 2, titulo: 'Llegó tarde al turno del 3 de marzo' } }]);
    });

    test('«Descargar» pide el enlace de descarga y queda como descarga', async () => {
        llamadas.firmas.length = 0; llamadas.rpc.length = 0;
        const a = document.createElement('a');
        a.href = BASE + 'employee-cvs/880.pdf';
        a.setAttribute('download', '');
        document.body.appendChild(a);
        a.click();
        await esperar(); await esperar();
        expect(llamadas.firmas[0][3]).toEqual({ download: true });
        expect(llamadas.rpc[0][1]).toMatchObject({ p_accion: 'descargar', p_num: '880' });
    });

    test('la vista previa del CV recibe el enlace firmado, no el público', async () => {
        llamadas.rpc.length = 0;
        await window.colabToggleCvPreview(BASE + 'employee-cvs/880.pdf');
        expect(vistaPrevia).toHaveBeenCalledWith('https://x/firmado/880.pdf');
        expect(llamadas.rpc[0][1]).toMatchObject({ p_accion: 'documento', p_num: '880', p_detalle: { tipo: 'cv', vista: 'previa' } });
    });
});

describe('anotar', () => {
    test('lo mismo dos veces seguidas cuenta una; acciones desconocidas no se mandan', async () => {
        llamadas.rpc.length = 0;
        await B.anotar('ficha', '42', {});
        await B.anotar('ficha', '42', {});
        await B.anotar('borrar', '42', {});
        expect(llamadas.rpc.filter(x => x[1].p_accion === 'ficha')).toHaveLength(1);
        expect(llamadas.rpc.some(x => x[1].p_accion === 'borrar')).toBe(false);
    });

    test('abrir la tabla completa queda anotado y la tabla se abre igual', async () => {
        llamadas.rpc.length = 0;
        window.colabAbrirTabla();
        await esperar();
        expect(llamadas.rpc[0][1].p_accion).toBe('tabla');
    });

    test('aviso en el módulo y botón «Bitácora» sólo para el superadministrador', () => {
        expect(document.querySelector('#colaboradores-section .colab-aviso-bitacora').textContent).toMatch(/datos personales[\s\S]*queda registrada con tu usuario/);
        expect(document.querySelector('.cd-exec-actions [data-bitacora]')).not.toBeNull();
    });

    test('describe cada consulta en palabras', () => {
        expect(B.describir({ accion: 'buscar', detalle: { texto: 'juan', encontrado: '15' } })).toBe('«juan» → encontró No. 15');
        expect(B.describir({ accion: 'documento', detalle: { tipo: 'cv', vista: 'previa', archivo: '880.pdf' } })).toBe('CV (currículum) (vista previa) · archivo 880.pdf');
        const com = { accion: 'documento', detalle: { tipo: 'comentario', n: 2, titulo: 'Felicitación por apoyo', archivo: 'comentarios/1551_2.pdf' } };
        expect(B.etiqueta(com)).toBe('Abrió un comentario');
        expect(B.describir(com)).toBe('Comentario #2: «Felicitación por apoyo» · archivo 1551_2.pdf');
        const curso = { accion: 'documento', detalle: { tipo: 'curso', titulo: 'Seguridad en plataforma', archivo: '1551/constancia.pdf' } };
        expect(B.describir(curso)).toBe('Constancia del curso: «Seguridad en plataforma» · archivo constancia.pdf');
        expect(B.describir({ accion: 'ficha', detalle: { mostro: ['INE (frente)', 'CV'] } })).toBe('En la ficha se mostraron: INE (frente), CV');
        expect(B.etiqueta({ accion: 'descargar', detalle: { que: 'tabla completa', formato: 'excel' } })).toBe('Descargó la tabla completa');
        expect(B.etiqueta({ accion: 'descargar', detalle: { tipo: 'cv' } })).toBe('Descargó el CV');
        expect(B.navegador('Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537')).toBe('Windows · Chrome');
    });
});

describe('la base (db/colab_bitacora.sql)', () => {
    const sql = leer('db/colab_bitacora.sql');
    test('los archivos dejan de ser públicos y se vuelven a cerrar solos', () => {
        expect(sql).toMatch(/UPDATE storage\.buckets SET public = false WHERE id IN \('employee-cvs', 'colab-cursos-pdfs'\)/);
        expect(sql).toMatch(/DROP POLICY IF EXISTS "colab_cursos_pdfs_public_read"/);
        expect(sql).not.toMatch(/TO (public|anon)\b[^;]*bucket_id/);
        expect(sql).toMatch(/cron\.schedule\('colab-archivos-cerrados', '\*\/5 \* \* \* \*'/);
        expect(sql).toMatch(/FOR SELECT TO authenticated\s+USING \(bucket_id IN \('employee-cvs', 'colab-cursos-pdfs'\) AND \(SELECT public\.colab_puede_ver\(\)\)\)/);
    });
    test('la bitácora: sólo se escribe por la función, nadie la edita ni la borra, sólo la lee un superadministrador', () => {
        expect(sql).toMatch(/REVOKE ALL ON public\.colab_bitacora FROM anon, authenticated/);
        expect(sql).toMatch(/BEFORE UPDATE OR DELETE ON public\.colab_bitacora/);
        expect(sql).toMatch(/BEFORE TRUNCATE ON public\.colab_bitacora/);
        expect(sql).toMatch(/IF NOT public\.colab_bitacora_es_superadmin\(\) THEN/);
        expect(sql).toMatch(/current_setting\('request\.headers', true\)/);
    });
    test('la página anota fichas y búsquedas, y carga el módulo', () => {
        const html = leer('index.html');
        expect(html).toMatch(/window\.colabBitacora\?\.\('ficha'/);
        expect(html).toMatch(/window\.colabBitacora\?\.\('buscar'/);
        expect(html).toMatch(/<script src="js\/colab-bitacora\.js\?v=\d+" defer><\/script>/);
    });
});
