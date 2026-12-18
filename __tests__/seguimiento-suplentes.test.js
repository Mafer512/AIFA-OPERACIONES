/**
 * Seguimiento: suplente fijo por área (db/seguimiento_suplentes.sql). Un paso de la
 * cadena lo valida su dueño, su suplente elegido en Acceso o un Admin; nadie más.
 */
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const sql = fs.readFileSync(path.join(raiz, 'db/seguimiento_suplentes.sql'), 'utf8').replace(/\r/g, '');
const js = fs.readFileSync(path.join(raiz, 'js/seguimiento.js'), 'utf8');
const css = fs.readFileSync(path.join(raiz, 'seguimiento.css'), 'utf8');

describe('SQL', () => {
    test('la columna y su revisión', () => {
        expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS suplente_email text;/);
        expect(sql).toMatch(/Una cuenta no puede ser su propio suplente/);
        expect(sql).toMatch(/s\.rol IN \('admin', 'editor'\)\) THEN/);
    });
    test('suple sólo el elegido (y no el paso de la Dirección)', () => {
        expect(sql).toMatch(/o\.suplente_email = v_quien\)/);
        expect(sql).toMatch(/WHEN v_suplo AND NOT coalesce\(\(v_paso ->> 'admin'\)::boolean, false\) THEN 'suplente'/);
        expect(sql).not.toMatch(/WHEN v_suple AND NOT coalesce/);
    });
    test('el aviso le llega también al suplente', () => {
        expect(sql).toMatch(/JOIN public\.seguimiento_acceso s ON s\.email = o\.suplente_email/);
    });
    test('corre dentro de una transacción', () => {
        expect(sql.split('\n').filter(l => !l.startsWith('--')).join('\n').trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    });
});

describe('Página', () => {
    test('el suplente se elige en Acceso, sólo para Editores', () => {
        expect(js).toMatch(/if \(!\('suplente_email' in a\) \|\| a\.rol !== 'editor'\) return '';/);
        expect(js).toMatch(/update\(\{ suplente_email: valor \}\)/);
        expect(css).toMatch(/\.seg-acc-supl \{/);
    });
    test('«Por validar»: con el script, sólo a quien suplo; sin él, como antes', () => {
        expect(js).toMatch(/c\.rpc\('seguimiento_mis_suplidos'\)/);
        expect(js.match(/if \(Array\.isArray\(state\.suplo\)\) return suploA\(p\);/g)).toHaveLength(2);
    });
});
