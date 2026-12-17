/**
 * Seguimiento: en la validación por niveles, el titular es el cargo. Si no tiene
 * usuario propio, el paso lo toma la cuenta de su área (db/seguimiento_cadena_cuentas_area.sql).
 */
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const sql = fs.readFileSync(path.join(raiz, 'db/seguimiento_cadena_cuentas_area.sql'), 'utf8').replace(/\r/g, '');
const js = fs.readFileSync(path.join(raiz, 'js/seguimiento.js'), 'utf8');

describe('SQL', () => {
    test('la cuenta del área: gerencia por su gerencia, subdirección sin gerencia', () => {
        expect(sql).toMatch(/WHEN p_nivel = 'gerencia' THEN public\._seguimiento_norm\(a\.gerencia\) = public\._seguimiento_norm\(p_area\)/);
        expect(sql).toMatch(/WHEN p_nivel = 'subdireccion' THEN a\.gerencia IS NULL AND a\.subdireccion IS NOT NULL/);
        expect(sql).toMatch(/WHEN p_nivel = 'direccion' THEN false/);
        expect(sql).toMatch(/a\.rol = 'editor' AND a\.puede_validar/);
    });
    test('primero el usuario del titular; si no, la cuenta del área', () => {
        expect(sql).toMatch(/public\._seguimiento_cuenta_de_area\(e\.s ->> 'nivel', e\.s ->> 'area', p_sd\),\s*x0\.em0\) AS em\) x/);
    });
    test('la función interna sigue cerrada y la vista previa no da correos', () => {
        expect(sql).toMatch(/IF coalesce\(current_setting\('seguimiento\.en_regla', true\), ''\) <> '1' THEN RETURN NULL; END IF;/);
        expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\._seguimiento_cuenta_de_area\(text, text, text\) FROM public, anon, authenticated;/);
        expect(sql).toMatch(/\(e\.s - 'email'\) \|\| jsonb_build_object\('con_cuenta', e\.s \? 'email'\)/);
        expect(sql).toMatch(/IF NOT coalesce\(public\.seguimiento_puede_ver\(\), false\) THEN RETURN NULL; END IF;/);
    });
    test('corre dentro de una transacción', () => {
        expect(sql.split('\n').filter(l => !l.startsWith('--')).join('\n').trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    });
});

describe('Página', () => {
    test('antes de entregar muestra la cadena que guardará la base', () => {
        expect(js).toMatch(/cadenaPara\(t\)\.then\(cadenaPrevia\(t\)\)/);
        expect(js).toMatch(/c\.rpc\('seguimiento_cadena_previa', \{ p_cadena: cad, p_subdireccion: t\.subdireccion \}\)/);
    });
    test('el paso se nombra con la cuenta del área cuando la toma', () => {
        expect(js).toMatch(/const quien = p => p\.cuenta \|\| p\.nombre \|\| p\.area;/);
        expect(js).toMatch(/const quien = p\.cuenta \|\| p\.nombre \|\| \(p\.estado === 'saltada'/);
    });
});
