/**
 * Velocidad del módulo de Colaboradores: después de guardar, crear o borrar a
 * una persona no se vuelve a bajar el directorio entero, y el universo del
 * resumen se calcula una vez por carga.
 */
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r\n/g, '\n');

function extraer(nombre) {
    const i = html.indexOf('async function ' + nombre + '(');
    if (i < 0) throw new Error('No está ' + nombre);
    let nivel = 0;
    for (let j = html.indexOf('{', i); j < html.length; j++) {
        if (html[j] === '{') nivel++;
        else if (html[j] === '}' && --nivel === 0) return html.slice(i, j + 1);
    }
    throw new Error('Sin cierre');
}

function armar({ filas, respuesta }) {
    const estado = { colabCache: filas, colabLoaded: true, colabCols: { num: 'No. Empleado' }, recargas: 0, consultas: [] };
    const fabrica = new Function('estado', 'window', `
        let colabCache = estado.colabCache, colabLoaded = estado.colabLoaded, colabCols = estado.colabCols;
        let colabDirectoryUniverse = {}, colabLoadPromise = null;
        async function colabCargarTodos() { estado.recargas++; colabCache = [{ 'No. Empleado': 'todo' }]; colabLoaded = true; return colabCache; }
        ${extraer('colabRefrescarFila')}
        return { colabRefrescarFila, cache: () => colabCache, universo: () => colabDirectoryUniverse };
    `);
    const sb = {
        from: () => ({
            select: () => ({
                eq: (col, val) => { estado.consultas.push([col, val]); return { limit: async () => respuesta }; },
            }),
        }),
    };
    return { estado, api: fabrica(estado, { supabaseClient: sb }) };
}

describe('releer sólo a la persona que cambió', () => {
    const filas = () => [{ 'No. Empleado': '10', nombre: 'Uno' }, { 'No. Empleado': '20', nombre: 'Dos' }];

    test('reemplaza su fila y no baja el directorio entero', async () => {
        const { estado, api } = armar({ filas: filas(), respuesta: { data: [{ 'No. Empleado': '20', nombre: 'Dos editado' }], error: null } });
        const antes = api.cache();
        const todos = await api.colabRefrescarFila('20');
        expect(estado.recargas).toBe(0);
        expect(estado.consultas).toEqual([['"No. Empleado"', '20']]);
        expect(todos.map(r => r.nombre)).toEqual(['Uno', 'Dos editado']);
        expect(todos).not.toBe(antes);              // arreglo nuevo: el universo se vuelve a calcular
        expect(api.universo()).toBeNull();
    });

    test('una persona nueva se agrega al final', async () => {
        const { api } = armar({ filas: filas(), respuesta: { data: [{ 'No. Empleado': '30', nombre: 'Tres' }], error: null } });
        const todos = await api.colabRefrescarFila('30');
        expect(todos.map(r => r['No. Empleado'])).toEqual(['10', '20', '30']);
    });

    test('si la relectura falla, cae a la recarga completa', async () => {
        const { estado, api } = armar({ filas: filas(), respuesta: { data: null, error: { message: 'red' } } });
        await api.colabRefrescarFila('20');
        expect(estado.recargas).toBe(1);
    });
});

describe('cableado en index.html', () => {
    test('editar y crear usan la relectura de una fila', () => {
        expect(html).toContain('const todos   = await colabRefrescarFila(numEmpl);');
        expect(html).toContain('await colabRefrescarFila(numVal);');
    });

    test('borrar quita la fila de la memoria', () => {
        expect(html).toMatch(/colabCache = colabCache\.filter\(r => String\(r\?\.\[numColBorrado\]/);
    });

    test('el universo del resumen se reutiliza mientras el directorio no cambie', () => {
        expect(html).toMatch(/colabDirectoryUniverse\._de === colabCache && colabDirectoryUniverse\._dia === hoy/);
    });

    test('al iniciar sesión se precarga el directorio en un momento libre', () => {
        expect(html).toMatch(/aifa:login[\s\S]{0,600}requestIdleCallback\(precargar/);
    });
});

describe('reglas de acceso que no se repiten fila por fila', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'colab_rls_rapida.sql'), 'utf8');

    test('reescribe con ALTER POLICY envolviendo la función en un SELECT', () => {
        expect(sql).toMatch(/ALTER POLICY %I ON %I\.%I/);
        expect(sql).toContain("'(SELECT public.\\2())'");
        expect(sql).toMatch(/colab_puede_ver\|is_colab_editor\|colab_es_admin/);
    });

    test('no vuelve a envolver las que ya están y sólo toca el esquema public', () => {
        expect(sql).toContain('(?<!SELECT )(?<!SELECT public\\.)');
        expect(sql).toMatch(/WHERE schemaname = 'public'/);
    });

    test('corre dentro de una transacción', () => {
        expect(sql).toMatch(/BEGIN;[\s\S]*COMMIT;/);
    });
});
