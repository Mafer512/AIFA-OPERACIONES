/**
 * Qué entrega el servidor: sólo los archivos de la página. El código del servidor,
 * las pruebas, los scripts, las bases y las exportaciones responden 404.
 * @jest-environment node
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { esPublico } = require('../lib/archivos-publicos');
const raiz = path.resolve(__dirname, '..');
const leer = f => fs.readFileSync(path.join(raiz, f), 'utf8');

test.each([
    '/script.js', '/style.css', '/sw.js', '/manifest.webmanifest', '/js/core.js', '/images/aifa-logo.png', '/pdfs/itinerario_mensual.pdf',
    '/data/master/aircraft%20type.csv', '/data/airlines.json', '/excel/itinerario_completo.xlsx', '/descargas/AIFA-Ops.apk', '/vendor/pdfjs/pdf.min.js',
    '/defaultLayout/DefaultLayout.html', '/calidad/index.html', '/plantillas/presentacion-carga.pptx', '/sounds/aviso-aifa-v2.wav', '/videos/Aterrizaje%20Cargo.mp4',
])('la página sí recibe %s', r => { expect(esPublico(r)).toBe(true); });

test.each([
    '/server.js', '/package.json', '/package-lock.json', '/.env', '/.git/config', '/backup.bundle', '/log.txt', '/snippet1.txt', '/default.json', '/daily_operations.csv',
    '/node_modules/express/package.json', '/__tests__/permisos.test.js', '/supabase/functions/agenda-alertas/index.ts', '/db/agenda_privada.sql', '/scripts/x.py', '/lib/watermark-service.js',
    '/excel/Correos%20de%20entrada.xlsx', '/agenda_2026_corrige_fechas_nacimiento_20260728_auditoria.json', '/docs/modulo-estadistico.md', '/android/construir.sh', '/privado/algo.xlsx',
    '/data/custom_parte_operaciones.json', '/data/README.md', '/calidad/server.js', '/calidad/paquete/modulo-calidad-v0.2.0.zip',
    '/js/../server.js', '/js/%2e%2e/server.js', '/js/..%2fserver.js', '/js%5c..%5cserver.js', '/%00', '/%E0%A4%A',
])('%s no se entrega', r => { expect(esPublico(r)).toBe(false); });

test('todo lo que la página pide de su carpeta está permitido', () => {
    const pedidos = new Set();
    const html = leer('index.html');
    [...html.matchAll(/\s(?:src|href)="([^"#?{$:']+\.[a-z0-9]{2,11})[?#"]/gi)].forEach(m => pedidos.add(m[1]));
    const js = fs.readdirSync(path.join(raiz, 'js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f).concat('script.js');
    js.forEach(f => [...leer(f).matchAll(/["'`](?:\.?\/)?((?:data|pdfs|excel|examples|images|vendor|videos|sounds|plantillas|descargas|defaultLayout)\/[^"'`${}<>*]+\.[a-z0-9]{2,5})(?:\?[^"'`]*)?["'`]/gi)].forEach(m => pedidos.add(m[1])));
    expect(pedidos.size).toBeGreaterThan(100);
    expect([...pedidos].filter(p => !p.startsWith('//') && !esPublico('/' + p.replace(/^\.?\//, '')))).toEqual([]);
});

describe('el servidor', () => {
    let srv, base;
    const pedir = ruta => new Promise((ok, mal) => http.get(base + ruta, r => { let n = 0; r.on('data', d => { n += d.length; }); r.on('end', () => ok({ estado: r.statusCode, n, h: r.headers })); }).on('error', mal));
    beforeAll(done => { srv = require('../server').listen(0, '127.0.0.1', () => { base = 'http://127.0.0.1:' + srv.address().port; done(); }); });
    afterAll(done => { srv.close(done); });
    test('entrega la página y sus archivos, y nada más', async () => {
        expect((await pedir('/')).estado).toBe(200);
        expect((await pedir('/una-seccion')).estado).toBe(200);   // rutas de la página
        expect((await pedir('/js/core.js')).estado).toBe(200);
        expect((await pedir('/calidad/index.html')).estado).toBe(200);
        for (const r of ['/server.js', '/package.json', '/node_modules/express/package.json', '/images/no-existe.png', '/__tests__/permisos.test.js']) {
            const x = await pedir(r);
            expect([r, x.estado]).toEqual([r, 404]);
            expect(x.n).toBeLessThan(100);
        }
        expect((await pedir('/')).h['x-powered-by']).toBeUndefined();
    });
});
