/**
 * Agenda de Comités: los avisos también suenan con el teléfono bloqueado.
 * La app de Android recibe los de las próximas 48 horas (app_avisos → «proximos»)
 * y los agenda en el reloj del teléfono, como los recordatorios del Calendario.
 */
const fs = require('fs');
const path = require('path');

const leer = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sql = leer('db/comites_telefono_bloqueado.sql');
const app = leer('db/app_avisos_comites.sql');

describe('db/comites_telefono_bloqueado.sql', () => {
    test('se puede correr de nuevo y no la puede llamar cualquiera', () => {
        expect(sql).toMatch(/^BEGIN;$/m);
        expect(sql).toMatch(/^COMMIT;$/m);
        expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\._agenda_alertas_app_proximos\(p_user uuid\)/);
        expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\._agenda_alertas_app_proximos\(uuid\) FROM public, anon, authenticated/);
    });

    test('la clave es la misma que la de la fila: el aviso no sale dos veces', () => {
        // Fila (agenda_alertas_envios.clave): tipo || minutos || ':' || reunión || ':' || fecha || 'T' || HH:MI
        expect(sql).toMatch(/'ag@' \|\| x\.tipo \|\| coalesce\(x\.m::text, ''\) \|\| ':' \|\| x\.id \|\| ':' \|\| x\.fecha_sesion \|\| 'T' \|\| x\.hora/);
        expect(sql).toMatch(/t\.tipo \|\| coalesce\(t\.m::text, ''\) \|\| ':' \|\| t\.reunion_id \|\| ':' \|\| t\.fecha_sesion \|\| 'T' \|\| coalesce\(to_char\(t\.hora_inicio, 'HH24:MI'\), ''\)/);
        expect(app).toMatch(/'ag@' \|\| coalesce\(e\.clave, e\.id::text\)/);
    });

    test('los mismos momentos que el reloj de cada minuto, sólo de las próximas 48 horas', () => {
        expect(sql).toMatch(/\(\(s\.fecha_sesion - 1\) \+ time '09:00'\) AT TIME ZONE 'America\/Mexico_City'/);
        expect(sql).toMatch(/\(s\.fecha_sesion \+ time '07:30'\) AT TIME ZONE 'America\/Mexico_City'/);
        expect(sql).toMatch(/s\.inicio - make_interval\(mins => m\)/);
        expect(sql).toMatch(/t\.mo > now\(\) - interval '1 minute' AND t\.mo < now\(\) \+ interval '48 hours'/);
        expect(sql).toMatch(/WHERE r\.estatus = 'Programada'/);
    });

    test('quien sólo tiene la app también entra a la fila', () => {
        expect(sql).toMatch(/OR EXISTS \(SELECT 1 FROM public\.app_dispositivos a WHERE a\.user_id = d\.user_id\)/);
    });
});

describe('app_avisos', () => {
    test('entrega los de comités en «proximos» si ya existe la función, sin depender de ella', () => {
        expect(app).toMatch(/IF to_regprocedure\('public\._agenda_alertas_app_proximos\(uuid\)'\) IS NOT NULL THEN/);
        expect(app).toMatch(/'proximos', v_prox \|\| coalesce\(v_agp, '\[\]'::jsonb\)/);
    });
});
