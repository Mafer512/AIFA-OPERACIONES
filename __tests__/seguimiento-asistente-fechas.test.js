/**
 * Asistente de fechas de las subtareas (js/seguimiento-core.js): cada paso con su
 * duración, uno tras otro, con o sin fines de semana.
 */
const C = require('../js/seguimiento-core.js');
const items = [{ id: 'a', texto: 'Levantamiento' }, { id: 'b', texto: 'Instalación' }, { id: 'c', texto: 'Pruebas' }];

test('uno tras otro, en días hábiles: se brinca sábado y domingo', () => {
    // 18 dic 2026 es viernes.
    const r = C.planearSubtareas(items, { inicio: '2026-12-18', duraciones: [2, 3, 1], habiles: true });
    expect(r.items.map(i => [i.fecha_inicio || i.fecha, i.fecha])).toEqual([
        ['2026-12-18', '2026-12-21'],   // viernes y lunes
        ['2026-12-22', '2026-12-24'],
        ['2026-12-25', '2026-12-25'],   // un solo día: sin fecha_inicio
    ]);
    expect(r.items[2].fecha_inicio).toBeUndefined();
    expect(r.fin).toBe('2026-12-25');
});

test('en días naturales cuenta el fin de semana; si empieza en sábado y son hábiles, se recorre al lunes', () => {
    expect(C.planearSubtareas(items, { inicio: '2026-12-18', duraciones: [2, 3, 1] }).fin).toBe('2026-12-23');
    const r = C.planearSubtareas([items[0]], { inicio: '2026-12-19', duraciones: [1], habiles: true });
    expect(r.items[0].fecha).toBe('2026-12-21');
});

test('sólo las que se piden; las demás no se tocan', () => {
    const conFecha = [{ id: 'x', texto: 'Ya tenía', fecha: '2026-12-01' }, ...items];
    const r = C.planearSubtareas(conFecha, { inicio: '2026-12-15', duraciones: [1, 1, 1], cuales: ['a', 'b', 'c'] });
    expect(r.items[0]).toEqual(conFecha[0]);
    expect(r.items.slice(1).map(i => i.fecha)).toEqual(['2026-12-15', '2026-12-16', '2026-12-17']);
});

test('repartir parejo y contar días disponibles', () => {
    expect(C.duracionesParejas(3, 8)).toEqual([2, 3, 3]);
    expect(C.duracionesParejas(3, 1)).toEqual([1, 1, 1]);      // al menos un día cada uno
    expect(C.diasDisponibles('2026-12-15', '2026-12-22', true)).toBe(6);
    expect(C.diasDisponibles('2026-12-15', '2026-12-22', false)).toBe(8);
});
