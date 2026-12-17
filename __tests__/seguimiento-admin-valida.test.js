/**
 * Seguimiento: un Admin puede quitarse la casilla «Valida» sin dejar de ser Admin
 * (db/seguimiento_admin_valida.sql).
 */
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const sql = fs.readFileSync(path.join(raiz, 'db/seguimiento_admin_valida.sql'), 'utf8');
const js = fs.readFileSync(path.join(raiz, 'js/seguimiento.js'), 'utf8');

describe('SQL', () => {
    test('la columna existe y de entrada el Admin valida', () => {
        expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS admin_valida boolean NOT NULL DEFAULT true/);
    });
    test('a quién se le avisa: sólo los Admin que validan', () => {
        expect(sql).toMatch(/\(a\.rol = 'admin' AND a\.admin_valida\)/);
        expect(sql).toMatch(/WHERE a\.rol = 'admin' AND a\.admin_valida AND public\.seguimiento_estado_cuenta/);
    });
    test('siempre queda un Admin que valida', () => {
        expect(sql).toMatch(/BEFORE UPDATE OF admin_valida, rol ON public\.seguimiento_acceso/);
        expect(sql).toMatch(/Debe quedar al menos un Admin que valide/);
    });
    test('no toca el permiso de validar', () => {
        expect(sql).not.toMatch(/FUNCTION public\.seguimiento_puede_validar/);
    });
    test('lo que él mismo marca como hecho queda «Por validar» y no se lo valida él', () => {
        expect(sql).toMatch(/v_propia := v_no_valida AND v_antes IS DISTINCT FROM 'por_validar';/);
        expect(sql).toMatch(/IF v_admin AND NOT v_propia THEN/);
        expect(sql).toMatch(/ELSIF NOT v_valida OR v_propia OR public\._seguimiento_cadena_primero\(v_cad\) IS NOT NULL THEN/);
        expect(sql).toMatch(/Tú la entregaste y ya no validas/);
    });
    test('corre dentro de una transacción', () => {
        expect(sql.replace(/\r/g, '').split('\n').filter(l => !l.startsWith('--')).join('\n').trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    });
});

describe('Acceso y conteos', () => {
    test('la casilla de un Admin se puede desmarcar (también la propia) cuando existe la columna', () => {
        expect(js).toMatch(/if \(!\('admin_valida' in a\)\)/);
        expect(js).toMatch(/data-acc-admin="1"/);
        expect(js).toMatch(/update\(deAdmin \? \{ admin_valida: si \} : \{ puede_validar: si \}\)/);
    });
    test('al Admin que no valida no se le cuentan las por validar, pero puede validar si la abre', () => {
        expect(js).toMatch(/const adminValida = \(\) => esAdmin\(\) && state\.adminValida !== false;/);
        expect(js).toMatch(/if \(!p\) return !esAdmin\(\) \|\| adminValida\(\);/);
        expect(js).toMatch(/if \(p\.admins\) return adminValida\(\);/);
        expect(js).toMatch(/const puedeValidar = \(\) => esAdmin\(\) \|\|/);
    });
    test('lo suyo lo entrega (con su ventana y su cadena), pero puede reabrir', () => {
        expect(js).toMatch(/const requiereValidar = \(\) => Boolean\(state\.conValidacion\) && \(!puedeValidar\(\) \|\| \(esAdmin\(\) && state\.adminValida === false\)\);/);
        expect(js).toMatch(/const noReabre = \(\) => Boolean\(state\.conValidacion\) && !puedeValidar\(\);/);
        expect(js).toMatch(/\(!puedeValidar\(\) \|\| \(requiereValidar\(\) && t\.estatus !== 'por_validar'\)\)\) patchIn\.estatus = 'por_validar'/);
        expect(js.match(/\(!esAdmin\(\) \|\| state\.adminValida === false\)/g)).toHaveLength(2);
        expect(js).toMatch(/state\.adminValida === false && t\.entregada_por && soyYo\(t\.entregada_por\)\) return false;/);
    });
});
