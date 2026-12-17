// ============================================================
// vehiculos-combustible.js — Combustible del Catálogo de Vehículos
// Coordinación de Auditoría · Dirección de Operación · AIFA
//
// Tickets de carga (foto o PDF) por vehículo, historial, rendimiento y el
// esquema del vehículo con su tanque. El nivel es una ESTIMACIÓN: sale de
// los tickets y del ritmo de consumo, no del tablero.
//
// Arriba están las cuentas (sin pantalla, se prueban solas); abajo, la
// pantalla, que js/vehiculos.js conecta con `conectar(ctx)`. Si este archivo
// no está, el catálogo funciona igual, sin la parte de combustible.
// SQL: db/vehiculo_combustible.sql
// ============================================================
(function (root, factory) {
    'use strict';
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.VehiculosCombustible = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    /* ══════════ Las cuentas ══════════ */

    const NIVEL_BAJO = 25;                  // % a partir del cual «toca cargar»
    const REND_BAJO = 0.85, REND_ALTO = 1.3;  // contra lo normal de ese vehículo
    const KM_DIA = 900;                     // más que esto en un día es un número mal leído
    const PRECIO_LITRO = [15, 40];          // fuera de esto, seguro hay un número mal capturado

    const num = x => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
    const dia = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;
    const diasEntre = (a, b) => dia(b) - dia(a);
    const masDias = (iso, n) => new Date((dia(iso) + n) * 864e5).toISOString().slice(0, 10);
    const suma = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);

    /** «1,250.50», «45,5» o «45.5» → número; null si no lo es. */
    function leerNumero(txt) {
        let t = String(txt == null ? '' : txt).replace(/[\s$]/g, '');
        if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.');
        t = t.replace(/,/g, '');
        return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
    }

    const cargaCombustible = v => v.combustible !== 'Eléctrico';

    /** De la más vieja a la más nueva; el mismo día, por kilometraje. */
    function ordenar(cargas) {
        return [...cargas].sort((a, b) => a.fecha.localeCompare(b.fecha)
            || ((num(a.kilometraje) !== null && num(b.kilometraje) !== null) ? a.kilometraje - b.kilometraje : 0)
            || String(a.created_at || '').localeCompare(String(b.created_at || '')));
    }

    const llaveFolio = c => (c.folio ? `f|${String(c.estacion || '').trim().toLowerCase()}|${String(c.folio).trim().toLowerCase()}` : '');
    const llaveMonto = c => `m|${c.fecha}|${num(c.litros)}|${num(c.importe)}`;

    const vale = c => !c.anulado_en;

    /** Lo que aparece dos veces, aunque sea en otro vehículo: el ticket, o la misma foto. */
    function repetidos(todas) {
        const m = new Map();
        const llaves = c => [llaveFolio(c), llaveMonto(c), c.archivo_huella ? `h|${c.archivo_huella}` : '', c.tablero_huella ? `h|${c.tablero_huella}` : ''];
        todas.filter(vale).forEach(c => llaves(c).forEach(k => { if (k) m.set(k, [...(m.get(k) || []), c]); }));
        const otra = (c, ks) => ks.map(k => (k && m.get(k) || []).find(x => x.id !== c.id)).find(Boolean) || null;
        return c => {
            const [folio, monto, ticket, tablero] = llaves(c);
            const t = otra(c, [folio, monto, ticket]);
            if (t) return { otra: t, txt: 'Ticket repetido' };
            const f = otra(c, [tablero]);
            return f ? { otra: f, txt: 'La foto del tablero ya se había usado' } : null;
        };
    }

    function mediana(a) {
        const o = [...a].sort((x, y) => x - y), n = o.length;
        return n ? (n % 2 ? o[(n - 1) / 2] : (o[n / 2 - 1] + o[n / 2]) / 2) : null;
    }

    const limpias = cargas => ordenar(cargas.filter(vale)).map(c => ({ ...c, litros: num(c.litros), importe: num(c.importe), kilometraje: num(c.kilometraje), nivel: num(c.nivel) }));

    /**
     * Rendimiento: entre dos cargas de las que se sabe cómo quedó el tanque, lo
     * cargado (más o menos la diferencia de nivel) es lo que se gastó en esos km.
     */
    function medirTramos(C, lista) {
        const tramos = [];
        let ancla = null, litros = 0, pesos = 0;
        lista.forEach(c => {
            c.tramo = null;
            if (ancla) { litros += c.litros; pesos = pesos === null || c.importe === null ? null : pesos + c.importe; }
            if (c.kilometraje === null || c.nivel === null) return;
            if (ancla && c.kilometraje > ancla.kilometraje && (C || c.nivel === ancla.nivel)) {
                const gastado = litros - (C || 0) * (c.nivel - ancla.nivel) / 100;
                if (gastado > 0) {
                    c.tramo = { km: c.kilometraje - ancla.kilometraje, litros: gastado, pesos: pesos === null ? null : pesos * gastado / litros };
                    c.tramo.kmL = c.tramo.km / gastado;
                    tramos.push(c.tramo);
                }
            }
            ancla = c; litros = 0; pesos = 0;
        });
        return tramos;
    }
    const rendDe = tramos => suma(tramos, t => t.km) / suma(tramos, t => t.litros);

    /** Rendimiento de los vehículos iguales (tipo, marca y submarca): la mediana, con al menos dos que ya se midieron. */
    function comparar(vehiculos, cargasDe) {
        const llave = v => [v.tipo_vehiculo, v.marca, v.submarca].map(x => String(x || '').trim().toLowerCase()).join('|');
        const grupos = new Map();
        vehiculos.filter(v => v.submarca).forEach(v => {
            const t = medirTramos(num(v.tanque_litros), limpias(cargasDe(v.id)));
            if (t.length >= 3) grupos.set(llave(v), [...(grupos.get(llave(v)) || []), { id: v.id, rend: rendDe(t) }]);
        });
        return v => {
            const otros = (grupos.get(llave(v)) || []).filter(x => x.id !== v.id);
            return otros.length >= 2 ? mediana(otros.map(x => x.rend)) : null;
        };
    }

    /**
     * Todo lo que se sabe de un vehículo a partir de sus tickets.
     * v: { tanque_litros, combustible }, cargas: las suyas,
     * op: { hoy, kms:[{fecha,km}], repetida(c), iguales: km/l de los vehículos iguales }
     */
    function analizar(v, cargas, op) {
        const hoy = op.hoy;
        const C = num(v.tanque_litros);
        const lista = limpias(cargas);
        const r = {
            cargas: lista, capacidad: C, rend: null, rendAprox: false, costoKm: null, litrosDia: null,
            nivel: null, pct: null, alCargar: false, agotado: false, autonomia: null, hasta: null, ultima: lista[lista.length - 1] || null, motivo: '', alertas: []
        };
        if (!lista.length) { r.motivo = 'sin-cargas'; return r; }

        const tramos = medirTramos(C, lista);
        if (tramos.length) {
            r.rend = rendDe(tramos);
            const conPesos = tramos.filter(t => t.pesos !== null);
            if (conPesos.length) r.costoKm = suma(conPesos, t => t.pesos) / suma(conPesos, t => t.km);
        } else {
            const km = lista.filter(c => c.kilometraje !== null);
            const a = km[0], b = km[km.length - 1];
            if (km.length > 1 && b.kilometraje > a.kilometraje) {
                const enMedio = lista.slice(lista.indexOf(a) + 1, lista.indexOf(b) + 1);
                r.rend = (b.kilometraje - a.kilometraje) / suma(enMedio, c => c.litros);
                r.costoKm = suma(enMedio, c => c.importe) / (b.kilometraje - a.kilometraje);
                r.rendAprox = true;
            }
        }

        // Ritmo: litros por día de las últimas cargas (la primera sólo marca el inicio).
        const rec = lista.slice(-8);
        const dd = diasEntre(rec[0].fecha, rec[rec.length - 1].fecha);
        if (rec.length > 1 && dd >= 1) {
            const a = rec[0].nivel, b = rec[rec.length - 1].nivel;
            const gastado = suma(rec.slice(1), c => c.litros) - (C && a !== null && b !== null ? C * (b - a) / 100 : 0);
            if (gastado > 0) r.litrosDia = gastado / dd;
        }

        // Cómo quedó el tanque después de cada carga.
        if (C) {
            let queda = null, antes = null;
            lista.forEach(c => {
                if (c.nivel !== null) queda = C * c.nivel / 100;
                else if (queda !== null) {
                    const km = r.rend && antes.kilometraje !== null && c.kilometraje > antes.kilometraje ? (c.kilometraje - antes.kilometraje) / r.rend : null;
                    const gasto = km !== null ? km : (r.litrosDia || 0) * diasEntre(antes.fecha, c.fecha);
                    queda = Math.min(C, Math.max(0, queda - gasto) + c.litros);
                }
                c.despues = queda;
                c.antes = queda === null ? null : Math.max(0, queda - c.litros);
                antes = c;
            });
        }

        // Revisión de cada ticket.
        const conRend = lista.filter(c => c.tramo);
        const horas = v.tipo_vehiculo === 'Montacargas';
        const medida = horas ? 'h' : 'km';
        // Lo normal se saca de las otras cargas, para que la dudosa no se justifique sola.
        const normalSin = c => {
            const t = conRend.filter(x => x !== c).map(x => x.tramo.kmL);
            return t.length >= 3 ? mediana(t) : op.iguales || null;
        };
        const espera = mediana(lista.slice(1).map((c, i) => diasEntre(lista[i].fecha, c.fecha)));
        lista.forEach((c, i) => {
            c.avisos = [];
            const ant = lista[i - 1];
            const normal = normalSin(c);
            const previo = lista.slice(0, i).reverse().find(x => x.kilometraje !== null);
            const otra = op.repetida ? op.repetida(c) : null;
            if (otra) c.avisos.push({ que: 'repetido', otra: otra.otra, txt: otra.txt });
            if (C && c.litros > C * 1.05) c.avisos.push({ que: 'litros', txt: `Son más litros de los que le caben al tanque (${fmt(C, 1)} L)` });
            if (previo && c.kilometraje !== null && c.kilometraje < previo.kilometraje) c.avisos.push({ que: 'km', txt: `${v.tipo_vehiculo === 'Montacargas' ? 'Las horas de uso son menos que las' : 'El kilometraje es menor que el'} de la carga anterior (${fmt(previo.kilometraje)})` });
            const precio = c.importe / c.litros;
            if (precio < PRECIO_LITRO[0] || precio > PRECIO_LITRO[1]) c.avisos.push({ que: 'precio', txt: `Sale a $${precio.toFixed(2)} por litro: revisa litros e importe` });
            if ((v.combustible === 'Diesel' && c.producto && c.producto !== 'Diesel') || (v.combustible === 'Gasolina' && c.producto === 'Diesel')) {
                c.avisos.push({ que: 'producto', txt: `Se cargó ${c.producto} y el vehículo usa ${v.combustible}` });
            }
            if (c.sin_tablero) c.avisos.push({ que: 'tablero', txt: `Sin foto del tablero: ${c.sin_tablero}` });
            if (c.estado_vehiculo === 'Mantenimiento' || c.estado_vehiculo === 'Baja') c.avisos.push({ que: 'estado', txt: c.estado_vehiculo === 'Baja' ? 'El vehículo estaba dado de baja' : 'El vehículo estaba en mantenimiento' });
            const avanzo = previo && c.kilometraje !== null ? c.kilometraje - previo.kilometraje : null;
            const otroKm = c.kilometraje === null ? null : (op.kms || []).find(k => (k.fecha > c.fecha && k.km < c.kilometraje) || (k.fecha < c.fecha && k.km > c.kilometraje));
            if (avanzo !== null && avanzo > KM_DIA * (diasEntre(previo.fecha, c.fecha) + 1) / (horas ? 40 : 1)) c.avisos.push({ que: 'salto', txt: `Avanzó ${fmt(avanzo)} ${medida} en ${fmt(diasEntre(previo.fecha, c.fecha))} días: revisa la lectura` });
            else if (otroKm) c.avisos.push({ que: 'mant', txt: `No cuadra con la lectura de un mantenimiento (${fmt(otroKm.km)} ${medida})` });

            // ¿Cabía? Lo que debía quedarle por lo recorrido contra lo que dice el ticket.
            let cupo = false;
            if (C && c.litros <= C * 1.05 && normal && ant && ant === previo && ant.despues !== null && avanzo !== null && avanzo >= 0) {
                const cabian = C - Math.max(0, ant.despues - avanzo / normal);
                if (c.litros > cabian + C * 0.12) {
                    cupo = true;
                    c.avisos.push({ que: 'cabian', txt: `Se cargaron ${fmt(c.litros, 1)} L y, por lo recorrido, sólo le cabían unos ${fmt(cabian)}` });
                }
            }
            // Los tramos cortos no se juzgan: ahí pesa más qué tanto se llenó el tanque.
            if (!cupo && c.tramo && normal && (!C || c.tramo.litros >= C * 0.25)) {
                if (c.tramo.kmL < normal * REND_BAJO) c.avisos.push({ que: 'rend', txt: `Rindió ${fmt(c.tramo.kmL, 1)} ${medida} por litro; lo normal es ${fmt(normal, 1)}` });
                else if (c.tramo.kmL > normal * REND_ALTO) c.avisos.push({ que: 'rend', txt: `Rindió ${fmt(c.tramo.kmL, 1)} ${medida} por litro, demasiado: revisa el ${horas ? 'horómetro' : 'kilometraje'}` });
            }
            if (!cupo && ant && lista.length >= 5 && espera >= 4 && diasEntre(ant.fecha, c.fecha) <= espera * 0.35) {
                const d = diasEntre(ant.fecha, c.fecha);
                c.avisos.push({ que: 'seguida', txt: `${d ? `Volvió a cargar a los ${d} días` : 'Volvió a cargar el mismo día'}; suele hacerlo cada ${fmt(espera)}`.replace('a los 1 días', 'al día siguiente') });
            }
        });

        // Lo que se ve en el vehículo y no en un solo ticket.
        if (tramos.length >= 6) {
            const antes = rendDe(tramos.slice(0, -3)), ahora = rendDe(tramos.slice(-3));
            if (ahora < antes * 0.9) r.alertas.push({ que: 'baja', txt: `Su rendimiento viene bajando: antes ${fmt(antes, 1)} ${medida} por litro y en las últimas tres cargas ${fmt(ahora, 1)}` });
        }
        if (op.iguales && tramos.length >= 3 && r.rend < op.iguales * REND_BAJO) {
            r.alertas.push({ que: 'iguales', txt: `Gasta más que los vehículos iguales: rinde ${fmt(r.rend, 1)} ${medida} por litro y los otros ${fmt(op.iguales, 1)}` });
        }

        // Lo que tendría hoy.
        const u = r.ultima;
        if (!C) { r.motivo = 'sin-tanque'; return r; }
        if (u.despues === null) { r.motivo = 'sin-nivel'; return r; }
        const dias = Math.max(0, diasEntre(u.fecha, hoy));
        const lectura = r.rend && u.kilometraje !== null
            ? (op.kms || []).filter(k => k.fecha >= u.fecha && k.fecha <= hoy && k.km > u.kilometraje).sort((a, b) => b.km - a.km)[0] : null;
        let gasto = 0;
        if (lectura) gasto = (lectura.km - u.kilometraje) / r.rend + (r.litrosDia || 0) * Math.max(0, diasEntre(lectura.fecha, hoy));
        else if (r.litrosDia) gasto = r.litrosDia * dias;
        else r.alCargar = dias > 0;
        r.agotado = gasto > u.despues;
        r.nivel = Math.max(0, u.despues - gasto);
        r.pct = r.nivel / C * 100;
        if (r.rend) r.autonomia = r.nivel * r.rend;
        if (r.litrosDia && !r.agotado) r.hasta = masDias(hoy, Math.floor(r.nivel / r.litrosDia));
        return r;
    }

    const bajo = a => a.pct !== null && !a.alCargar && a.pct <= NIVEL_BAJO;

    function fmt(n, dec) {
        return n === null || n === undefined ? '—' : Number(n).toLocaleString('es-MX', { maximumFractionDigits: dec || 0 });
    }

    const modelo = { NIVEL_BAJO, analizar, comparar, bajo, ordenar, repetidos, leerNumero, cargaCombustible, masDias, diasEntre };

    /* ══════════ El dibujo ══════════ */

    // Todos en 640 × 240, viendo a la derecha y con el piso en y = 222.
    const ARCO = 'L548 188 A42 42 0 0 0 464 188 L196 188 A42 42 0 0 0 112 188';
    const LLANTAS = [[154, 190, 32], [506, 190, 32]];
    const DIBUJO = {
        'Camioneta': {
            cuerpo: `M44 176 L44 130 Q44 120 54 120 L270 120 L284 68 Q287 58 300 58 L394 58 Q406 58 414 66 L458 116 L560 126 Q592 130 597 150 L601 178 Q601 188 590 188 ${ARCO} L54 188 Q44 188 44 176 Z`,
            vidrios: 'M294 112 L305 75 Q307 68 315 68 L346 68 L346 112 Z M357 112 L357 68 L390 68 Q398 68 403 73 L440 112 Z',
            lineas: 'M270 120 V188 M351 112 V188 M452 120 V150 M372 128 H388 M60 134 H256', faro: [572, 138, 24, 12], cola: [44, 130, 8, 22],
            tanque: [206, 134, 214, 46], llantas: LLANTAS
        },
        'Camioneta Van': {
            cuerpo: `M40 176 L40 62 Q40 42 60 42 L402 42 Q432 42 450 59 L508 114 L572 131 Q597 138 599 158 L601 178 Q601 188 590 188 ${ARCO} L52 188 Q40 188 40 176 Z`,
            vidrios: 'M58 56 H140 V104 H58 Z M152 56 H236 V104 H152 Z M248 56 H332 V104 H248 Z M346 104 V56 H400 Q418 56 430 67 L469 104 Z',
            lineas: 'M146 112 V188 M339 50 V188 M464 112 V150 M356 118 H374 M316 118 H330', faro: [572, 142, 22, 13], cola: [40, 112, 8, 26],
            tanque: [206, 126, 244, 52], llantas: LLANTAS
        },
        'Automóvil': {
            cuerpo: `M42 172 L44 142 Q46 124 70 120 L140 111 L206 71 Q222 61 244 61 L356 61 Q376 61 392 71 L452 111 L560 126 Q592 132 597 152 L601 176 Q601 188 588 188 ${ARCO} L54 188 Q42 188 42 172 Z`,
            vidrios: 'M166 111 L214 80 Q222 74 236 74 L290 74 L290 111 Z M301 111 L301 74 L352 74 Q366 74 378 82 L424 111 Z',
            lineas: 'M295 74 V188 M200 118 V160 M440 118 V150 M312 122 H330 M216 122 H234', faro: [566, 136, 26, 12], cola: [43, 130, 16, 12],
            tanque: [206, 128, 206, 50], llantas: LLANTAS
        },
        'Camión': {
            cuerpo: 'M30 176 L30 48 Q30 36 42 36 L392 36 Q404 36 404 48 L404 66 L500 66 Q517 66 523 82 L545 132 L582 141 Q602 146 604 164 L604 178 Q604 188 594 188 L560 188 A42 42 0 0 0 476 188 L246 188 A38 38 0 0 0 170 188 L158 188 A38 38 0 0 0 82 188 L42 188 Q30 188 30 176 Z',
            vidrios: 'M430 126 L430 80 L494 80 Q505 80 510 91 L524 126 Z',
            lineas: 'M404 60 V188 M54 52 V112 M112 52 V112 M170 52 V112 M228 52 V112 M286 52 V112 M344 52 V112 M418 136 V186 M436 140 H454', faro: [574, 150, 24, 13], cola: [30, 146, 8, 20],
            tanque: [258, 126, 204, 54], llantas: [[120, 192, 30], [208, 192, 30], [518, 190, 32]]
        },
        'Autobús': {
            cuerpo: 'M28 176 L28 56 Q28 38 46 38 L568 38 Q591 38 597 60 L613 130 L613 176 Q613 188 601 188 L560 188 A42 42 0 0 0 476 188 L196 188 A42 42 0 0 0 112 188 L40 188 Q28 188 28 176 Z',
            vidrios: 'M44 54 H108 V108 H44 Z M118 54 H182 V108 H118 Z M192 54 H256 V108 H192 Z M266 54 H330 V108 H266 Z M340 54 H404 V108 H340 Z M414 54 H478 V108 H414 Z M488 54 H546 V108 H488 Z M557 118 V54 L570 54 Q580 54 583 64 L596 118 Z',
            lineas: 'M28 118 H550 M552 46 V150', faro: [584, 146, 26, 14], cola: [28, 128, 8, 26],
            tanque: [208, 126, 254, 54], llantas: [[154, 190, 32], [518, 190, 32]]
        },
        'Ambulancia': {
            cuerpo: `M40 176 L40 48 Q40 36 52 36 L402 36 Q415 36 421 48 L435 72 L470 72 Q485 72 493 84 L516 121 L573 134 Q597 140 599 160 L601 178 Q601 188 590 188 ${ARCO} L52 188 Q40 188 40 176 Z`,
            vidrios: 'M60 54 H150 V98 H60 Z M444 116 V84 H468 Q478 84 484 93 L498 116 Z',
            lineas: 'M432 72 V188 M168 44 V118 M40 116 H426', faro: [574, 144, 22, 13], cola: [40, 122, 8, 22],
            extra: '<path class="vg-cruz" d="M286 52 h16 v14 h14 v16 h-14 v14 h-16 v-14 h-14 v-16 h14 Z"/><rect class="vg-torreta" x="350" y="23" width="42" height="13" rx="5"/>',
            tanque: [206, 128, 218, 50], llantas: LLANTAS
        },
        'Montacargas': {
            cuerpo: 'M106 178 L106 128 Q108 98 142 98 L256 98 L272 130 L420 130 Q434 130 434 144 L434 188 L428 188 A42 42 0 0 0 344 188 L204 188 A36 36 0 0 0 132 188 L118 188 Q106 188 106 178 Z',
            vidrios: '', lineas: 'M204 98 V80 M204 80 H232 M300 130 L318 92 M304 92 H332 M452 40 H468 M452 80 H468 M452 120 H468',
            extra: '<path class="vg-fuerte" d="M166 98 L188 30 H392 L412 130 M452 16 V206 M468 16 V206 H604"/>', faro: [414, 138, 14, 12], cola: [106, 132, 8, 20],
            tanque: [206, 138, 130, 42], llantas: [[168, 194, 28], [386, 190, 32]]
        },
        'Motocicleta': {
            cuerpo: 'M150 112 Q200 88 262 104 L392 88 Q414 92 410 112 L392 140 L366 182 L262 182 L238 134 L170 128 Q146 124 150 112 Z',
            vidrios: '', lineas: 'M300 150 a22 22 0 1 0 1 0 M322 182 L214 196 L120 190',
            extra: '<path class="vg-fuerte" d="M238 134 L166 176 L262 182 M406 70 L478 176 M372 58 L410 66"/>', faro: [412, 78, 18, 18], cola: [146, 108, 14, 9],
            tanque: [272, 88, 120, 46], llantas: [[166, 176, 46], [478, 176, 46]]
        }
    };

    let serie = 0;

    function onda(x, w, alto) {
        // Dos periodos de más para que, al correr, no se vea la orilla.
        const p = w / 2;
        let d = `M${x - p} 0`;
        for (let i = 0; i < 3; i++) d += ` q${p / 4} ${-alto} ${p / 2} 0 t${p / 2} 0`;
        return `${d} V120 H${x - p} Z`;
    }

    function escenaSVG(v) {
        const d = DIBUJO[v.tipo_vehiculo] || DIBUJO['Automóvil'];
        const [x, y, w, h] = d.tanque;
        const id = `vg${++serie}`;
        const llanta = ([cx, cy, r]) => `<g class="vg-llanta" style="transform-origin:${cx}px ${cy}px">
            <circle cx="${cx}" cy="${cy}" r="${r}" class="vg-hule"/><circle cx="${cx}" cy="${cy}" r="${r * 0.58}" class="vg-rin"/>
            <path class="vg-rayo" d="M${cx - r * 0.5} ${cy} H${cx + r * 0.5} M${cx} ${cy - r * 0.5} V${cy + r * 0.5}"/><circle cx="${cx}" cy="${cy}" r="3.5" class="vg-buje"/></g>`;
        return `<svg class="vg-svg" viewBox="0 0 640 240" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="${id}b" x2="0" y2="1"><stop stop-color="#9fd0f5" stop-opacity=".26"/><stop offset="1" stop-color="#9fd0f5" stop-opacity=".07"/></linearGradient>
            <clipPath id="${id}t"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="13"/></clipPath>
          </defs>
          <path class="vg-piso" d="M14 223 H626"/>
          <g class="vg-carro">
            <path class="vg-casco" fill="url(#${id}b)" d="${d.cuerpo}"/>
            ${d.vidrios ? `<path class="vg-vidrio" d="${d.vidrios}"/>` : ''}
            <path class="vg-linea" d="${d.lineas}"/>
            ${d.extra || ''}
            <rect class="vg-faro" x="${d.faro[0]}" y="${d.faro[1]}" width="${d.faro[2]}" height="${d.faro[3]}" rx="4"/>
            <rect class="vg-cola" x="${d.cola[0]}" y="${d.cola[1]}" width="${d.cola[2]}" height="${d.cola[3]}" rx="3"/>
            ${d.llantas.map(llanta).join('')}
            <rect class="vg-tq-fondo" x="${x}" y="${y}" width="${w}" height="${h}" rx="13"/>
            <g clip-path="url(#${id}t)"><g class="vg-liq" data-y="${y}" data-h="${h}" style="transform:translateY(${y + h + 8}px)">
              <path class="vg-onda is-atras" style="--p:${w / 2}px" d="${onda(x, w, 7)}"/><path class="vg-onda" style="--p:${w / 2}px" d="${onda(x, w, 5)}"/>
            </g>
            <path class="vg-marca" d="${[0.25, 0.5, 0.75].map(k => `M${x} ${y + h * k} h9 M${x + w} ${y + h * k} h-9`).join(' ')}"/></g>
            <rect class="vg-tq" x="${x}" y="${y}" width="${w}" height="${h}" rx="13"/>
            <text class="vg-tq-tx" x="${x + w / 2}" y="${y + h / 2 + 8}" text-anchor="middle"></text>
          </g>
        </svg>`;
    }

    function relojSVG() {
        const punto = (ang, r) => { const a = Math.PI * (1 - ang); return `${(110 + r * Math.cos(a)).toFixed(1)} ${(104 - r * Math.sin(a)).toFixed(1)}`; };
        const arco = (a, b, r) => `M${punto(a, r)} A${r} ${r} 0 0 1 ${punto(b, r)}`;
        const rayas = [...Array(17)].map((_, i) => `M${punto(i / 16, 70)} L${punto(i / 16, i % 4 ? 64 : 58)}`).join(' ');
        return `<svg class="vg-reloj" viewBox="0 0 220 122" aria-hidden="true" focusable="false">
          <path class="vg-arco" d="${arco(0, 1, 82)}"/><path class="vg-arco is-bajo" d="${arco(0, 0.25, 82)}"/>
          <path class="vg-rayas" d="${rayas}"/>
          <text x="22" y="119">V</text><text x="110" y="62" text-anchor="middle" class="vg-medio">1/2</text><text x="198" y="119" text-anchor="end">LL</text>
          <g class="vg-aguja" style="transform:rotate(-90deg)"><path d="M106 104 L110 34 L114 104 Z"/></g><circle class="vg-eje" cx="110" cy="104" r="8"/>
        </svg>`;
    }

    /* ══════════ La pantalla ══════════ */

    const BUCKET = 'vehiculos-combustible';
    const MAX_BYTES = 10 * 1024 * 1024;
    const NIVELES = [[100, 'Lleno'], [75, '¾'], [50, '½'], [25, '¼'], ['', 'No sé']];
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

    const CSS = `
      .vg-panel,#vg-modal,#vg-flota{--vg-oro:#f0bd4f;--vg-oro2:#d9a441}
      #vg-modal,#vg-flota{--vf-fondo:#f3f6fa;--vf-card:#fff;--vf-tx:#0f172a;--vf-mu:#64748b;--vf-bd:#e3e9f1;--vf-suave:#f6f8fb;--vf-marino:#12304f;--vf-acero:#1f5f99}
      body.dark-mode #vg-modal,body.dark-mode #vg-flota{--vf-fondo:#0f1a2b;--vf-card:#17243a;--vf-tx:#e8eef7;--vf-mu:#9db0c8;--vf-bd:#2a3b55;--vf-suave:#1d2d47;--vf-marino:#8cc0ec;--vf-acero:#8cc0ec}
      /* style.css pone todas las ventanas en 1650 y su fondo en 1600: ésta va encima de la ficha. */
      #vg-modal{z-index:1670!important}body:has(#vg-modal.show) .modal-backdrop ~ .modal-backdrop{z-index:1660!important}
      #vg-modal{--cb-acento:#1f5f99;--cb-acento-sombra:rgba(31,95,153,.18);--cb-hover:#9fc0de;--cb-suave:#eaf2f9}
      #vg-modal button,#vg-flota button,.vg button{min-height:0}
      .vg{padding:0!important;overflow:hidden;scroll-margin-top:64px}
      .vg-cab{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;padding:1rem 1.1rem .8rem}.vg-cab h6{margin:0!important}
      .vg-cuerpo{display:grid;gap:.9rem;padding:1rem 1.1rem 1.1rem}
      .vg-panel{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 236px;gap:.4rem;align-items:center;padding:1rem 1.1rem .9rem;color:#e6effa;
        background:linear-gradient(rgba(140,192,236,.055) 1px,transparent 1px) 0 0/22px 22px,linear-gradient(90deg,rgba(140,192,236,.055) 1px,transparent 1px) 0 0/22px 22px,radial-gradient(120% 140% at 30% 0,#1a4672,#12304f 45%,#0b1b33)}
      .vg-svg{display:block;width:100%;height:auto;overflow:visible}
      .vg-cuerpo-svg{min-width:0}
      .vg-casco{stroke:#a9d3f5;stroke-width:2.4;stroke-linejoin:round}
      .vg-vidrio{fill:rgba(159,208,245,.2);stroke:rgba(169,211,245,.55);stroke-width:1.4}
      .vg-linea{fill:none;stroke:rgba(169,211,245,.42);stroke-width:1.6;stroke-linecap:round}
      .vg-fuerte{fill:none;stroke:#a9d3f5;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
      .vg-piso{stroke:rgba(169,211,245,.35);stroke-width:2;stroke-dasharray:14 10}
      .vg-faro{fill:#ffe6a6}.vg-cola{fill:#e0603f}.vg-cruz{fill:#e0603f}.vg-torreta{fill:#e0603f}
      .vg-hule{fill:#0a1626;stroke:#a9d3f5;stroke-width:2.4}.vg-rin{fill:#1c3e60;stroke:rgba(169,211,245,.6);stroke-width:1.4}.vg-rayo{stroke:rgba(169,211,245,.6);stroke-width:2}.vg-buje{fill:#a9d3f5}
      .vg-tq-fondo{fill:#081424;opacity:.82}
      .vg-tq{fill:none;stroke:var(--vg-oro);stroke-width:2.6}
      .vg-marca{stroke:rgba(255,255,255,.5);stroke-width:1.6}
      .vg-liq{transition:transform 1.5s cubic-bezier(.3,.9,.35,1)}
      .vg-onda{fill:var(--vg-oro2);animation:vgOnda 2.8s linear infinite}.vg-onda.is-atras{fill:var(--vg-oro);opacity:.6;animation-duration:4.4s;animation-direction:reverse}
      .vg-tq-tx{font:800 24px/1 Roboto,system-ui,sans-serif;fill:#fff;stroke:#0b1b33;stroke-width:5px;paint-order:stroke;stroke-linejoin:round}
      .vg-panel.is-bajo{--vg-oro:#f08a5d;--vg-oro2:#d9593a}
      .vg-panel.is-sin .vg-tq{stroke-dasharray:8 7;stroke:rgba(169,211,245,.7)}
      .vg-carro{animation:vgLlega .95s cubic-bezier(.2,.8,.3,1)}.vg-llanta{animation:vgRueda .95s cubic-bezier(.2,.8,.3,1)}
      @keyframes vgOnda{to{transform:translateX(var(--p))}}
      @keyframes vgLlega{from{transform:translateX(-120px);opacity:0}}
      @keyframes vgRueda{from{transform:rotate(-260deg)}}
      .vg-tablero{text-align:center;min-width:0}
      .vg-reloj{display:block;width:190px;max-width:100%;margin:0 auto}
      .vg-reloj text{font:700 13px/1 Roboto,system-ui,sans-serif;fill:#a9c4de}
      .vg-reloj .vg-medio{font-size:11px}
      .vg-arco{fill:none;stroke:rgba(169,211,245,.32);stroke-width:7;stroke-linecap:round}.vg-arco.is-bajo{stroke:#e0714c}
      .vg-rayas{stroke:rgba(230,239,250,.6);stroke-width:1.8}
      .vg-aguja{transform-origin:110px 104px;transition:transform 1.5s cubic-bezier(.3,1.35,.5,1)}.vg-aguja path{fill:var(--vg-oro)}.vg-eje{fill:#e6effa}
      .vg-cuanto b{display:block;margin-top:.35rem;font-size:1.5rem;font-weight:800;line-height:1.15;color:#fff;font-variant-numeric:tabular-nums}
      .vg-cuanto span{display:block;font-size:.78rem;color:#c2d6ea;line-height:1.4}
      .vg-cuanto .vg-hoy{display:inline-flex;align-items:center;gap:.35rem;margin-top:.4rem;border:1px solid rgba(255,255,255,.4);border-radius:999px;background:none;color:#fff;font-size:.72rem;font-weight:700;padding:.25rem .7rem}
      .vg-cuanto .vg-hoy:hover{background:#fff;color:#12304f}
      .vg-nota{grid-column:1/-1;display:flex;gap:.5rem;align-items:baseline;margin:.1rem 0 0;font-size:.76rem;color:#c2d6ea;line-height:1.4}
      .vg-nota i{color:var(--vg-oro)}
      .vg-tanque{grid-column:1/-1;display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;border:1px dashed rgba(240,189,79,.65);border-radius:12px;padding:.6rem .8rem;background:rgba(11,27,51,.5);font-size:.8rem}
      .vg-tanque label{flex:1 1 220px;margin:0}.vg-tanque input{width:92px;border:0;border-radius:8px;padding:.35rem .55rem;font-weight:700;color:#0f172a;background:#fff}
      .vg-tanque button{border:0;border-radius:999px;padding:.4rem .9rem;font-size:.76rem;font-weight:800;color:#0b1b33;background:linear-gradient(135deg,#f3d48a,#d9a441)}
      .vg-lapiz{border:0;background:none;color:#c2d6ea;padding:0 .2rem;font-size:.72rem;text-decoration:underline}.vg-lapiz:hover{color:#fff}
      .vg-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.6rem}
      .vg-tile{--k:#1f5f99;display:block;width:100%;text-align:left;border:1px solid var(--vf-bd);border-radius:13px;padding:.65rem .8rem;background:var(--vf-suave);color:var(--vf-tx);transition:border-color .15s,transform .15s}
      .vg-tile:hover{transform:translateY(-2px);border-color:var(--k)}.vg-tile.is-on{border-color:var(--k);box-shadow:inset 0 -3px 0 var(--k)}
      .vg-tile.is-ojo{--k:#b45309}.vg-tile:focus-visible{outline:3px solid color-mix(in srgb,var(--k) 35%,transparent);outline-offset:2px}
      .vg-tile small{display:block;font-size:.72rem;font-weight:600;color:var(--vf-mu)}.vg-tile small i{margin-right:.35rem;color:var(--k)}
      .vg-tile b{display:block;font-size:1.12rem;font-weight:800;line-height:1.3;font-variant-numeric:tabular-nums}.vg-tile span{display:block;font-size:.72rem;color:var(--vf-mu)}
      .vg-meses{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:.5rem;align-items:end}
      .vg-mes{display:flex;flex-direction:column;align-items:center;gap:.25rem;border:0;background:none;padding:0;color:var(--vf-mu);font-size:.7rem;font-weight:600}
      .vg-mes em{font-style:normal;font-weight:800;color:var(--vf-tx);font-size:.72rem;font-variant-numeric:tabular-nums}
      .vg-mes i{display:block;width:100%;max-width:54px;height:78px;border-radius:4px 4px 0 0;border-bottom:1px solid var(--vf-bd);position:relative}
      .vg-mes i::after{content:'';position:absolute;left:0;right:0;bottom:0;height:var(--h);border-radius:4px 4px 0 0;background:#3f7fb8;transition:height .5s}
      .vg-mes:hover i::after{background:#1f5f99}.vg-mes.is-on i::after{background:#d9a441}.vg-mes:disabled{opacity:.6}
      .vg-sub{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;margin:0;font-size:.82rem;font-weight:800;color:var(--vf-tx)}
      .vg-alerta{display:flex;gap:.6rem;align-items:baseline;width:100%;margin:0;padding:.65rem .85rem;text-align:left;border:1px solid #f0c98a;border-left:4px solid #d08a1f;border-radius:12px;background:#fdf6e8;color:#7a4a05;font-size:.82rem;font-weight:600}
      button.vg-alerta{margin-bottom:.5rem}button.vg-alerta:hover{border-color:#d08a1f}body.dark-mode .vg-alerta{background:#33270f;border-color:#7a5a1c;color:#fbd38d}
      .vg-it.is-nulo{border-style:dashed;background:var(--vf-suave)}.vg-it.is-nulo .vg-it-nu b{text-decoration:line-through}.vg-nulo{font-style:normal;font-size:.68rem;font-weight:800;color:#b91c1c;border:1px solid #f0b8b8;border-radius:99px;padding:.1rem .5rem;margin-left:.5rem}
      .vg-cambios{margin-top:.3rem;cursor:default;font-size:.75rem;color:var(--vf-mu)}.vg-cambios summary{cursor:pointer;font-weight:700;color:var(--vf-acero)}
      .vg-cambios div{display:grid;gap:.1rem;border-left:2px solid var(--vf-bd);margin:.4rem 0 0 .2rem;padding-left:.6rem}.vg-cambios div b,.vg-dif b{color:var(--vf-tx)}.vg-dif{display:flex;flex-wrap:wrap;gap:.1rem .9rem;font-size:.75rem;color:var(--vf-mu)}
      .vg-liga{justify-self:start;border:0;background:none;padding:0;font-size:.75rem;font-weight:700;color:var(--vf-acero);text-decoration:underline}
      .vg-archivos{display:grid;gap:.7rem;align-content:start}.vg-suelta[hidden],.vg-c input[hidden]{display:none}
      .vg-suelta>b{font-size:.8rem;color:var(--vf-tx)}.vg-suelta>b em{font-style:normal;font-weight:500;color:var(--vf-mu)}.vg-est:empty{display:none}
      .vg-c label.vg-nosirve{display:flex;align-items:center;gap:.5rem;font-weight:600;cursor:pointer}.vg-c label.vg-nosirve input{width:17px;height:17px;flex:none;accent-color:#1f5f99}
      .vg-visor h5 small{display:block;font-size:.8rem;font-weight:500;color:#9db7d1;margin-top:.15rem}.vg-visor aside .vg-no{justify-content:center;margin-top:auto;color:#12304f;background:#fff}.vg-visor aside .vg-no+a{margin-top:0}
      .vg-quitar{border:0;border-radius:999px;background:#12304f;color:#fff;font-size:.72rem;font-weight:700;padding:.25rem .7rem}
      .vg-lista{display:grid;gap:.5rem;margin:0;padding:0;list-style:none}
      .vg-it{display:flex;gap:.7rem;align-items:center;border:1px solid var(--vf-bd);border-radius:13px;background:var(--vf-card);padding:.6rem .7rem;cursor:pointer;transition:border-color .15s}
      .vg-it:hover{border-color:var(--vf-acero)}.vg-it.is-on{border-color:#d9a441;box-shadow:0 0 0 1px #d9a441}
      .vg-it.is-ojo{border-left:4px solid #d08a1f}
      .vg-tubo{flex:none;position:relative;width:22px;height:46px;border:2px solid var(--vf-acero);border-radius:7px;background:var(--vf-suave);padding:0;overflow:hidden}
      .vg-tubo i{position:absolute;left:0;right:0;bottom:0;background:#d9a441}.vg-tubo i.is-antes{background:#8d6a24}
      .vg-it-tx{flex:1;min-width:0}.vg-it-tx>b{display:block;font-size:.87rem;color:var(--vf-tx);line-height:1.3}
      .vg-it-tx small{display:block;font-size:.75rem;color:var(--vf-mu);line-height:1.45;overflow-wrap:anywhere}
      .vg-ojo{display:block;font-size:.74rem;font-weight:700;color:#a15c07;line-height:1.4}body.dark-mode .vg-ojo{color:#fbbf24}.vg-ojo i{margin-right:.3rem}
      .vg-it-nu{flex:none;text-align:right;font-variant-numeric:tabular-nums}.vg-it-nu b{display:block;font-size:.95rem;font-weight:800;color:var(--vf-tx)}.vg-it-nu small{font-size:.73rem;color:var(--vf-mu)}
      .vg-it-bt{flex:none;display:flex;gap:.25rem}
      .vg-ico{width:34px;height:34px;border:1px solid var(--vf-bd);border-radius:10px;background:var(--vf-card);color:var(--vf-acero);display:grid;place-items:center;font-size:.82rem;padding:0}
      .vg-ico:hover{background:#12304f;border-color:#12304f;color:#fff}.vg-ico:disabled{opacity:.35;pointer-events:none}.vg-ico.is-mal:hover{background:#b91c1c;border-color:#b91c1c}
      .vg-vacio{text-align:center;padding:1.2rem .5rem;color:var(--vf-mu);font-size:.84rem}.vg-vacio b{display:block;color:var(--vf-tx);font-size:.95rem;margin-bottom:.2rem}
      .vg-mas{justify-self:center;border:1px solid var(--vf-bd);background:var(--vf-card);color:var(--vf-acero);font-size:.76rem;font-weight:700;border-radius:999px;padding:.35rem .9rem}
      .vg-mini{display:flex;align-items:center;gap:.5rem;font-size:.74rem;font-weight:700;color:var(--vf-mu)}
      .vg-mini i{color:#b57e18}.vg-mini span{flex:1;height:7px;border-radius:99px;background:var(--vf-bd);overflow:hidden}.vg-mini span u{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#d9a441,#f0bd4f)}
      .vg-mini.is-bajo{color:#b4431f}.vg-mini.is-bajo i{color:#d9593a}.vg-mini.is-bajo span u{background:#d9593a}
      #vg-modal .modal-content,#vg-flota .modal-content{border:0;border-radius:18px;overflow:hidden;background:var(--vf-fondo);color:var(--vf-tx)}
      .vg-mh{display:flex;align-items:center;gap:.8rem;padding:.95rem 1.2rem;color:#fff;background:linear-gradient(135deg,#0b1b33,#12304f 60%,#1f5f99);border-bottom:2px solid #d9a441}
      .vg-mh>i{flex:none;width:40px;height:40px;border-radius:12px;display:grid;place-items:center;color:#0b1b33;background:linear-gradient(135deg,#f3d48a,#d9a441)}
      .vg-mh div{flex:1;min-width:0}.vg-mh h5{margin:0;font-size:1.05rem;font-weight:800;color:#fff}.vg-mh small{color:#c2d6ea;font-size:.78rem}
      .vg-form{display:grid;grid-template-columns:minmax(0,270px) minmax(0,1fr);gap:1.1rem}
      .vg-suelta{display:flex;flex-direction:column;gap:.6rem;border:2px dashed #b9cde3;border-radius:16px;background:var(--vf-card);padding:.8rem}
      .vg-suelta.is-encima{border-color:#d9a441;background:#fdf8ec}.vg-suelta.is-listo{border-style:solid;border-color:#9fcdb0}
      .vg-prev{flex:1;min-height:104px;display:grid;place-items:center;text-align:center;border-radius:11px;background:var(--vf-suave);overflow:hidden;color:var(--vf-mu);font-size:.8rem;padding:.4rem}
      .vg-prev img{max-width:100%;max-height:150px;border-radius:8px}.vg-prev i{display:block;font-size:1.6rem;margin-bottom:.35rem;color:#8aa6c1}
      .vg-suelta-bt{display:grid;grid-template-columns:1fr 1fr;gap:.4rem}
      .vg-arch{position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;gap:.4rem;margin:0;border:1px solid var(--vf-bd);border-radius:10px;padding:.55rem .4rem;font-size:.78rem;font-weight:700;color:var(--vf-marino);background:var(--vf-card);cursor:pointer}
      .vg-arch.is-pri{color:#fff;background:linear-gradient(135deg,#12304f,#1f5f99);border-color:transparent}.vg-arch input{position:absolute;inset:0;opacity:0;font-size:0;cursor:pointer}
      .vg-arch:focus-within{outline:3px solid rgba(31,95,153,.35)}
      .vg-est{font-size:.75rem;line-height:1.4;color:var(--vf-mu)}.vg-est.is-ojo{color:#a15c07}.vg-est.is-ok{color:#15803d}
      .vg-campos{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.7rem .8rem;align-content:start}
      .vg-c{min-width:0}.vg-c.is-todo{grid-column:1/-1}
      .vg-c>label,.vg-c>span.vg-l{display:block;font-size:.75rem;font-weight:700;color:var(--vf-tx);margin-bottom:.22rem}.vg-c .cb-wrap.cb-wrap{display:block;width:100%}.vg-c em{font-style:normal;font-weight:500;color:var(--vf-mu)}
      .vg-c input:not([type=radio]),.vg-c select{width:100%;height:40px;border:1px solid #cfd9e5;border-radius:10px;padding:0 .7rem;font-size:.9rem;background:var(--vf-card);color:var(--vf-tx)}
      .vg-c input:focus,.vg-c select:focus{outline:0;border-color:#1f5f99;box-shadow:0 0 0 .18rem rgba(31,95,153,.18)}
      .vg-seg{display:flex;gap:.35rem}.vg-seg label{flex:1;position:relative;display:flex;flex-direction:column;align-items:center;gap:.25rem;margin:0;border:1px solid #cfd9e5;border-radius:10px;padding:.4rem .2rem;font-size:.76rem;font-weight:700;color:var(--vf-mu);background:var(--vf-card);cursor:pointer}
      .vg-seg input{position:absolute;inset:0;opacity:0;cursor:pointer}.vg-seg label:has(input:checked){border-color:#d9a441;background:#fdf6e3;color:#6f4c08;box-shadow:0 0 0 1px #d9a441}
      .vg-seg label:has(input:focus-visible){outline:3px solid rgba(31,95,153,.35)}
      .vg-seg u{display:block;width:20px;height:24px;border:2px solid currentColor;border-radius:5px;position:relative;overflow:hidden;text-decoration:none}.vg-seg u::after{content:'';position:absolute;left:0;right:0;bottom:0;height:var(--n);background:#d9a441}
      .vg-revisa{grid-column:1/-1;display:grid;gap:.25rem}.vg-revisa:empty{display:none}
      .vg-revisa p{margin:0;padding:.45rem .7rem;border-radius:9px;background:#fdf5e6;border:1px solid #f3dfb4;color:#8a5300;font-size:.78rem;font-weight:600}.vg-revisa i{margin-right:.4rem}
      .vg-error{color:#b91c1c;font-size:.82rem;font-weight:700;margin-right:auto}body.dark-mode .vg-error{color:#f87171}
      .vg-mf{display:flex;align-items:center;justify-content:flex-end;gap:.6rem;flex-wrap:wrap;padding:.8rem 1.2rem;background:var(--vf-card);border-top:1px solid var(--vf-bd)}
      .vg-ok,.vg-no{display:inline-flex;align-items:center;gap:.45rem;border-radius:999px;padding:.6rem 1.2rem;font-size:.85rem;font-weight:800;border:1px solid transparent}
      .vg-ok{color:#0b1b33;background:linear-gradient(135deg,#f3d48a,#d9a441)}.vg-ok:hover{filter:brightness(1.05)}.vg-ok:disabled{opacity:.6}
      .vg-no{color:var(--vf-marino);background:var(--vf-card);border-color:var(--vf-bd)}
      .vg-nav{display:flex;align-items:center;gap:.4rem;flex:1;min-width:220px}.vg-nav b{min-width:150px;text-align:center;font-size:.98rem;text-transform:capitalize}
      .vg-flota-t{grid-template-columns:repeat(6,minmax(0,1fr))}@media (max-width:1199px){.vg-flota-t{grid-template-columns:repeat(3,minmax(0,1fr))}}
      .vg-rank{display:grid;grid-template-columns:150px minmax(0,1fr) 96px;gap:.7rem;align-items:center;width:100%;border:0;background:none;padding:.35rem .4rem;border-radius:9px;text-align:left;color:var(--vf-tx)}
      .vg-rank:hover{background:var(--vf-suave)}.vg-rank b{display:block;font-size:.82rem}.vg-rank small{display:block;font-size:.72rem;color:var(--vf-mu);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .vg-rank i{display:block;height:14px;border-radius:0 4px 4px 0;background:#3f7fb8;min-width:3px}.vg-rank:hover i{background:#1f5f99}.vg-rank em{font-style:normal;font-weight:800;font-size:.84rem;text-align:right;font-variant-numeric:tabular-nums}
      .vg-visor{position:fixed;inset:0;z-index:30;display:grid;grid-template-columns:minmax(0,1fr) 290px;background:rgba(5,12,24,.94);color:#e6effa}
      .vg-visor-f{overflow:auto;display:grid;place-items:center;padding:20px}.vg-visor-f img{max-width:100%;max-height:calc(100vh - 40px);border-radius:10px;cursor:zoom-in}.vg-visor-f.is-zoom{place-items:start center}.vg-visor-f.is-zoom img{max-width:none;max-height:none;cursor:zoom-out}
      .vg-visor aside{background:#0b1b33;border-left:1px solid #24405f;padding:1.1rem;display:flex;flex-direction:column;gap:.55rem;overflow:auto}
      .vg-visor aside h5{margin:0 2.4rem .3rem 0;font-size:1.05rem;font-weight:800;color:#fff}.vg-visor dl{display:grid;gap:.45rem;margin:0}.vg-visor dl div{display:flex;justify-content:space-between;gap:.8rem;border-top:1px solid #24405f;padding-top:.45rem;font-size:.84rem}.vg-visor dt{font-weight:500;color:#9db7d1}.vg-visor dd{margin:0;font-weight:700;text-align:right;overflow-wrap:anywhere}
      .vg-visor-x{position:absolute;right:12px;top:12px;width:38px;height:38px;border:0;border-radius:50%;background:#1f5f99;color:#fff;box-shadow:0 2px 10px rgba(0,0,0,.35)}
      .vg-visor aside a{margin-top:auto;text-align:center;border-radius:999px;padding:.6rem;font-size:.82rem;font-weight:800;text-decoration:none;color:#0b1b33;background:linear-gradient(135deg,#f3d48a,#d9a441)}
      .veh-kpis.con-gas{grid-template-columns:repeat(6,minmax(0,1fr))}
      @media (max-width:1199px){.veh-kpis.con-gas{grid-template-columns:repeat(3,minmax(0,1fr))}}
      @media (max-width:767.98px){
        .veh-kpis.con-gas{grid-template-columns:repeat(2,minmax(0,1fr))}
        .vg-panel{grid-template-columns:1fr;padding:.8rem .7rem}.vg-cab{padding:.85rem .8rem .7rem}.vg-cuerpo{padding:.8rem}
        .vg-tablero{display:grid;grid-template-columns:130px minmax(0,1fr);gap:.7rem;align-items:center;text-align:left}.vg-reloj{width:130px}.vg-cuanto b{font-size:1.25rem}
        .vg-tiles{grid-template-columns:1fr 1fr}.vg-tile:last-child:nth-child(odd){grid-column:1/-1}.vg-mes em{font-size:.64rem;white-space:nowrap}.vg-meses{gap:.25rem}.vg-form{grid-template-columns:1fr}.vg-prev{min-height:84px}
        .vg-it{flex-wrap:wrap}.vg-it-tx{flex-basis:50%}.vg-it-bt{width:100%;justify-content:flex-end}
        .vg-rank{grid-template-columns:minmax(0,1fr) 92px}.vg-rank i{grid-column:1/-1;order:3}
        .vg-visor{grid-template-columns:1fr;grid-template-rows:minmax(0,1fr) auto}.vg-visor aside{max-height:42vh;border-left:0;border-top:1px solid #24405f}.vg-visor-f img{max-height:none}
        .vg-mf .vg-ok{flex:1;justify-content:center}.vg-error{flex-basis:100%}
        .vg-seg label{font-size:.72rem}
      }
      @media (prefers-reduced-motion:reduce){.vg-onda,.vg-carro,.vg-llanta{animation:none}.vg-liq,.vg-aguja,.vg-mes i::after,.vg-tile{transition:none}.vg-tile:hover{transform:none}}
    `;

    /**
     * Conecta la pantalla con el catálogo. ctx: lo que vehiculos.js ya tiene
     * (state, escapeHtml, formatDate, formatMoney, fechaCorta, hoyISO, showToast,
     * quienSoy, esPdf, openPdfViewer, openDetail, repintar).
     */
    function conectar(ctx) {
        const doc = root.document;
        const e = ctx.escapeHtml;
        const $ = id => doc.getElementById(id);
        const S = {
            cargas: [], cambios: [], sinControl: false, error: '', cache: new Map(), repetida: () => null,
            ficha: { veh: '', filtro: '', todas: false, sel: '' },
            form: null, flota: { mes: '', vista: 'gasto' }, visorAntes: null
        };

        const pesos = n => '$' + fmt(n, 0);
        const corto = n => (n >= 10000 ? `$${fmt(n / 1000, 0)} mil` : n >= 1000 ? `$${fmt(n / 1000, 1)} mil` : pesos(n));
        const plural = (n, uno, varios) => `${fmt(n)} ${n === 1 ? uno : varios}`;
        const nombreMes = k => `${MESES[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`;
        // El montacargas no lleva kilómetros sino horas de uso.
        const unidad = v => (v && v.tipo_vehiculo === 'Montacargas' ? 'h' : 'km');
        const deVeh = id => S.cargas.filter(c => c.vehiculo_id === id);
        const veh = id => ctx.state.all.find(v => v.id === id);
        const nombre = v => [v.marca, v.submarca].filter(Boolean).join(' ');
        const diaLocal = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
        const moverMes = (k, n) => { const d = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7); };

        function cambio() {
            S.cache.clear();
            S.repetida = repetidos(S.cargas);
            S.iguales = null;
        }

        function datos(v) {
            // Un mantenimiento nuevo trae otro kilometraje, y cada día baja el nivel.
            const sello = `${(ctx.state.mants || []).length}|${ctx.hoyISO()}`;
            if (S.sello !== sello) { S.cache.clear(); S.sello = sello; }
            if (!S.iguales) S.iguales = comparar(ctx.state.all, deVeh);
            if (!S.cache.has(v.id)) {
                S.cache.set(v.id, analizar(v, deVeh(v.id), { ...conQue(v), repetida: S.repetida }));
            }
            return S.cache.get(v.id);
        }

        /** Con qué se compara un vehículo: sus lecturas en mantenimientos y los vehículos iguales. */
        function conQue(v) {
            const kms = (ctx.state.mants || []).filter(m => m.vehiculo_id === v.id && num(m.kilometraje) !== null && m.fecha)
                .map(m => ({ fecha: String(m.fecha).slice(0, 10), km: Number(m.kilometraje) }));
            return { hoy: ctx.hoyISO(), kms, iguales: S.iguales ? S.iguales(v) : null };
        }

        function estilos() {
            if ($('vg-estilos')) return;
            const st = doc.createElement('style');
            st.id = 'vg-estilos';
            st.textContent = CSS;
            doc.head.appendChild(st);
        }

        /** Trae todas las cargas, por páginas (la base entrega hasta 1000 filas a la vez). */
        async function cargar(supabase) {
            estilos();
            S.error = '';
            const filas = [];
            try {
                for (let desde = 0; desde < 50000; desde += 1000) {
                    const { data, error } = await supabase.from('vehiculo_cargas').select('*')
                        .order('fecha', { ascending: false }).order('id', { ascending: true }).range(desde, desde + 999);
                    if (error) throw error;
                    filas.push(...(data || []));
                    if (!data || data.length < 1000) break;
                }
            } catch (err) {
                console.warn('[combustible] vehiculo_cargas:', err.message || err);
                S.error = /does not exist|could not find|schema cache/i.test(err.message || '')
                    ? 'Falta crear la tabla de combustible: corre db/vehiculo_combustible.sql en Supabase.'
                    : 'No se pudieron cargar los tickets de combustible. Actualiza el catálogo para intentarlo de nuevo.';
            }
            S.cargas = filas;
            if (!S.error) await traerCambios(supabase);
            cambio();
        }

        /** Las correcciones y anulaciones, que escribe la base. Si no se pueden leer, lo demás sigue. */
        async function traerCambios(supabase) {
            const filas = [];
            try {
                for (let desde = 0; desde < 50000; desde += 1000) {
                    const { data, error } = await supabase.from('vehiculo_cargas_historial').select('*').neq('accion', 'alta')
                        .order('fecha', { ascending: false }).order('id', { ascending: false }).range(desde, desde + 999);
                    if (error) throw error;
                    filas.push(...(data || []));
                    if (!data || data.length < 1000) break;
                }
                S.cambios = filas;
                S.sinControl = false;
            } catch (err) {
                console.warn('[combustible] vehiculo_cargas_historial:', err.message || err);
                S.sinControl = FALTA_SQL.test(err.message || '');
            }
        }

        /* ── Ficha del vehículo ── */

        function fichaHTML(v) {
            if (!cargaCombustible(v)) return '';
            if (S.ficha.veh !== v.id) S.ficha = { veh: v.id, filtro: '', todas: false, sel: '' };
            return `<section class="vf-card vg" id="veh-ficha-gas" data-veh="${v.id}">${interior(v)}</section>`;
        }

        function interior(v) {
            const a = datos(v);
            const admin = ctx.state.isAdmin && !S.error;
            return `<div class="vg-cab"><h6><i class="fas fa-gas-pump"></i>Combustible</h6>
                ${admin ? `<button type="button" class="vf-btn vf-der" data-vg="nuevo" data-id="${v.id}"><i class="fas fa-receipt"></i>Agregar ticket</button>` : ''}</div>
              <div class="vg-panel${a.motivo ? ' is-sin' : ''}">
                <div class="vg-cuerpo-svg" role="img" aria-label="${e(descripcion(v, a))}">${escenaSVG(v)}</div>
                <div class="vg-tablero">${relojSVG()}<div class="vg-cuanto" aria-live="polite"></div></div>
                ${tanqueHTML(v, a, admin)}
              </div>
              <div class="vg-cuerpo">${S.error ? `<p class="vg-vacio"><i class="fas fa-circle-info me-2"></i>${e(S.error)}</p>` : historialHTML(v, a, admin)}</div>`;
        }

        function descripcion(v, a) {
            return a.pct === null ? `Esquema del vehículo ${v.codigo_aifa}; aún no se puede estimar su combustible`
                : `Esquema del vehículo ${v.codigo_aifa} con el tanque al ${Math.round(a.pct)} por ciento, aproximadamente`;
        }

        /** Debajo del dibujo: pedir la capacidad del tanque, o decir de dónde sale el nivel. */
        function tanqueHTML(v, a, admin) {
            const mayor = Math.max(0, ...a.cargas.map(c => c.litros));
            if (S.editarTanque === v.id || (!a.capacidad && admin)) {
                return `<form class="vg-tanque" data-vg-tanque="${v.id}"><label for="vg-tanque-l"><b>¿Cuántos litros le caben al tanque?</b><br>Viene en el manual. ${mayor ? `En un ticket se le cargaron ${fmt(mayor, 1)} L, así que le caben al menos ésos.` : 'Con ese dato se llena el dibujo.'}</label>
                  <input id="vg-tanque-l" inputmode="decimal" autocomplete="off" value="${a.capacidad || ''}" aria-label="Litros del tanque"> L <button type="submit">Guardar</button></form>`;
            }
            const texto = !a.capacidad ? 'Falta capturar cuántos litros le caben al tanque para estimar su nivel.'
                : a.motivo === 'sin-cargas' ? `Tanque de ${fmt(a.capacidad, 1)} L. Con el primer ticket se empieza a llenar.`
                    : a.motivo === 'sin-nivel' ? 'En los tickets no se marcó cómo quedó el tanque. Con uno que diga «Lleno» ya se puede estimar.'
                        : a.alCargar ? 'Es el nivel de cuando se cargó. Con otro ticket ya se sabe a qué ritmo gasta y se va bajando solo.'
                            : a.agotado ? 'Por su ritmo de gasto ya debió cargar: quizá falta registrar un ticket.'
                                : `Es una estimación con ${plural(a.cargas.length, 'ticket', 'tickets')}; no es la lectura del tablero.`;
            return `<p class="vg-nota"><i class="fas fa-circle-info"></i><span>${texto}${a.capacidad && admin ? ` <button type="button" class="vg-lapiz" data-vg="tanque" data-id="${v.id}">Tanque de ${fmt(a.capacidad, 1)} L · cambiar</button>` : ''}</span></p>`;
        }

        function historialHTML(v, a, admin) {
            const nulos = S.cargas.filter(c => c.vehiculo_id === v.id && c.anulado_en).sort((x, y) => x.fecha.localeCompare(y.fecha))
                .map(c => ({ ...c, litros: num(c.litros), importe: num(c.importe), kilometraje: num(c.kilometraje), avisos: [] }));
            const falta = S.sinControl && admin ? `<p class="vg-alerta"><i class="fas fa-database"></i><span>${CORRE_SQL} Sin eso no se pueden guardar tickets.</span></p>` : '';
            if (!a.cargas.length && !nulos.length) {
                return `${falta}<div class="vg-vacio"><b>Aún no hay tickets de este vehículo</b>${admin ? 'Agrega el primero con su ticket y la foto del tablero: aquí irán quedando su gasto, su rendimiento y su historial.' : 'Cuando se registren, aquí se verán su gasto, su rendimiento y su historial.'}</div>`;
            }
            const F = S.ficha, hoy = ctx.hoyISO(), mes = hoy.slice(0, 7);
            const delMes = k => a.cargas.filter(c => c.fecha.startsWith(k));
            const este = delMes(mes), ojo = a.cargas.filter(c => c.avisos.length), rinde = a.cargas.filter(c => c.tramo);
            const tile = (f, icon, t, val, det, cls) => `<button type="button" class="vg-tile${cls || ''}${F.filtro === f ? ' is-on' : ''}" aria-pressed="${F.filtro === f}" data-vg="filtro" data-f="${f}"><small><i class="fas ${icon}"></i>${t}</small><b>${val}</b><span>${det}</span></button>`;
            const seis = [...Array(6)].map((_, i) => moverMes(mes, i - 5)).map(k => ({ k, n: delMes(k).length, $: suma(delMes(k), c => c.importe), l: suma(delMes(k), c => c.litros) }));
            const tope = Math.max(1, ...seis.map(m => m.$));
            const [tit, filas] = !F.filtro ? ['Historial de tickets', a.cargas]
                : F.filtro === 'ojo' ? ['Tickets por revisar', ojo]
                    : F.filtro === 'rend' ? ['Tickets con rendimiento medido', rinde]
                        : F.filtro === 'nulos' ? ['Tickets anulados', nulos]
                        : [`Tickets de ${nombreMes(F.filtro.slice(4))}`, delMes(F.filtro.slice(4))];
            const orden = [...filas].reverse();
            const vista = F.todas ? orden : orden.slice(0, 6);
            return `${falta}${a.alertas.map(x => `<p class="vg-alerta"><i class="fas fa-triangle-exclamation"></i><span>${e(x.txt)}</span></p>`).join('')}<div class="vg-tiles">
                ${tile(`mes:${mes}`, 'fa-calendar-day', 'Este mes', ctx.formatMoney(suma(este, c => c.importe)), este.length ? `${plural(este.length, 'ticket', 'tickets')} · ${fmt(suma(este, c => c.litros), 1)} L` : 'Sin tickets')}
                ${tile('rend', 'fa-route', 'Rendimiento', a.rend ? `${a.rendAprox ? '≈ ' : ''}${fmt(a.rend, 1)} ${unidad(v)}/l` : 'Por medir', a.costoKm ? `${ctx.formatMoney(a.costoKm)} por ${unidad(v)}` : `Con dos tickets con ${unidad(v) === 'h' ? 'horas de uso' : 'kilometraje'}`)}
                ${tile('ojo', 'fa-magnifying-glass', 'Por revisar', fmt(ojo.length), ojo.length ? 'Algo no cuadra' : 'Todo cuadra', ojo.length ? ' is-ojo' : '')}
              </div>
              <div class="vg-meses" role="group" aria-label="Gasto de los últimos seis meses">${seis.map(m => `
                <button type="button" class="vg-mes${F.filtro === `mes:${m.k}` ? ' is-on' : ''}" data-vg="filtro" data-f="mes:${m.k}"${m.n ? '' : ' disabled'}
                  title="${nombreMes(m.k)}: ${ctx.formatMoney(m.$)} · ${fmt(m.l, 1)} L · ${plural(m.n, 'ticket', 'tickets')}" aria-label="${nombreMes(m.k)}: ${ctx.formatMoney(m.$)}, ${plural(m.n, 'ticket', 'tickets')}">
                  <em>${m.n ? corto(m.$) : '—'}</em><i style="--h:${m.n ? Math.max(4, Math.round(m.$ / tope * 78)) : 0}px"></i>${MESES[+m.k.slice(5) - 1].slice(0, 3)}</button>`).join('')}</div>
              <p class="vg-sub">${tit}<span class="vf-vacio">${fmt(filas.length)}</span>${F.filtro ? '<button type="button" class="vg-quitar vf-der" data-vg="filtro" data-f=""><i class="fas fa-filter-circle-xmark me-1"></i>Quitar filtro</button>' : nulos.length ? `<button type="button" class="vg-mas vf-der" data-vg="filtro" data-f="nulos">Anulados: ${fmt(nulos.length)}</button>` : ''}</p>
              ${filas.length ? `<ul class="vg-lista">${vista.map(c => ticketHTML(c, { admin, a, sel: F.sel === c.id })).join('')}</ul>` : `<p class="vg-vacio">${F.filtro === 'rend' ? 'Para medirlo hacen falta dos tickets con kilometraje y con el tanque marcado.' : 'No hay tickets aquí.'}</p>`}
              ${orden.length > vista.length ? `<button type="button" class="vg-mas" data-vg="todas">Ver los ${fmt(orden.length)} tickets</button>` : ''}`;
        }

        function avisoHTML(x) {
            const otro = x.otra && veh(x.otra.vehiculo_id);
            return `<span class="vg-ojo"><i class="fas fa-triangle-exclamation"></i>${e(x.txt)}${x.otra ? ` (también el ${ctx.formatDate(x.otra.fecha)}${otro ? ` en ${e(otro.codigo_aifa)}` : ''})` : ''}</span>`;
        }

        /** Un ticket en la lista. Con `v` (lista de toda la flota) dice de qué vehículo es. */
        function ticketHTML(c, { admin, a, sel, v }) {
            const u = unidad(v || veh(c.vehiculo_id));
            const C = a && a.capacidad, p = x => Math.round(Math.max(0, Math.min(100, x / C * 100)));
            const tubo = v ? '' : `<button type="button" class="vg-tubo" data-vg="momento" data-id="${c.id}" aria-pressed="${!!sel}" title="Ver cómo quedó el tanque" aria-label="Ver cómo quedó el tanque el ${ctx.formatDate(c.fecha)}">
                ${C && c.despues !== null ? `<i style="height:${p(c.despues)}%"></i><i class="is-antes" style="height:${p(c.antes)}%"></i>` : ''}</button>`;
            const linea1 = [c.producto, c.estacion, c.folio ? `Folio ${c.folio}` : ''].filter(Boolean).map(e).join(' · ');
            const linea2 = [c.kilometraje !== null ? `${fmt(c.kilometraje)} ${u}` : '', c.tramo ? `rindió ${fmt(c.tramo.kmL, 1)} ${u}/l` : '', `$${(c.importe / c.litros).toFixed(2)} por litro`].filter(Boolean).join(' · ');
            const nulo = !!c.anulado_en, f = ctx.formatDate(c.fecha);
            return `<li class="vg-it${sel ? ' is-on' : ''}${c.avisos.length ? ' is-ojo' : ''}${nulo ? ' is-nulo' : ''}" data-vg="${v || nulo ? 'ver' : 'momento'}" data-id="${c.id}">${nulo ? '' : tubo}
              <div class="vg-it-tx"><b>${v ? `${e(v.codigo_aifa)} · ` : ''}${f}${nulo ? '<em class="vg-nulo">Anulado</em>' : ''}</b>${v ? `<small>${e(nombre(v))}</small>` : ''}${linea1 ? `<small>${linea1}</small>` : ''}<small>${linea2}</small>${c.notas ? `<small>${e(c.notas)}</small>` : ''}${c.avisos.map(avisoHTML).join('')}${cambiosHTML(c)}</div>
              <div class="vg-it-nu"><b>${ctx.formatMoney(c.importe)}</b><small>${fmt(c.litros, 2)} L</small></div>
              <div class="vg-it-bt">
                <button type="button" class="vg-ico" data-vg="ver" data-id="${c.id}" title="Ver el ticket" aria-label="Ver el ticket del ${f}"><i class="fas ${/\.pdf$/.test(c.archivo_path) ? 'fa-file-pdf' : 'fa-receipt'}"></i></button>
                ${c.tablero_path ? `<button type="button" class="vg-ico" data-vg="tablero" data-id="${c.id}" title="Ver el tablero" aria-label="Ver la foto del tablero del ${f}"><i class="fas fa-gauge-high"></i></button>` : ''}
                ${admin && !nulo ? `<button type="button" class="vg-ico" data-vg="editar" data-id="${c.id}" title="Corregir" aria-label="Corregir el ticket del ${f}"><i class="fas fa-pen"></i></button>
                <button type="button" class="vg-ico is-mal" data-vg="anular" data-id="${c.id}" title="Anular" aria-label="Anular el ticket del ${f}"><i class="fas fa-ban"></i></button>` : ''}
              </div></li>`;
        }

        const CAMPOS = { fecha: 'Fecha', litros: 'Litros', importe: 'Importe', kilometraje: 'Kilometraje', nivel: 'Tanque', producto: 'Combustible', estacion: 'Gasolinera', folio: 'Folio', notas: 'Notas', sin_tablero: 'Sin tablero por' };
        const cuando = h => { const d = new Date(h.fecha); return `${ctx.formatDate(diaLocal(h.fecha))}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

        /** Qué cambió en una corrección: «Litros: 60 → 40», y los archivos que se reemplazaron. */
        function detalleHTML(h) {
            if (h.accion !== 'correccion') return '';
            const A = h.antes || {}, D = h.despues || {};
            const igual = (a, b) => String(a ?? '') === String(b ?? '') || (num(a) !== null && num(a) === num(b));
            const txt = (k, x) => {
                if (k === 'nivel') return nivelTxt(x);
                if (x === null || x === undefined || x === '') return '—';
                return k === 'fecha' ? ctx.formatDate(x) : k === 'importe' ? ctx.formatMoney(x) : k === 'litros' || k === 'kilometraje' ? fmt(x, 2) : x;
            };
            const dif = Object.keys(CAMPOS).filter(k => !igual(A[k], D[k])).map(k => `<span>${CAMPOS[k]}: ${e(txt(k, A[k]))} → <b>${e(txt(k, D[k]))}</b></span>`);
            const viejo = (k, cual, t) => (A[k] && A[k] !== D[k] ? `<button type="button" class="vg-liga" data-vg="anterior" data-id="${h.carga_id}" data-f="${cual}" data-ruta="${e(A[k])}">Ver ${t} anterior</button>` : '');
            return dif.join('') + viejo('archivo_path', 'ver', 'el ticket') + viejo('tablero_path', 'tablero', 'el tablero');
        }

        function cambiosHTML(c) {
            const hs = S.cambios.filter(h => h.carga_id === c.id);
            if (!hs.length) return '';
            const n = hs.filter(h => h.accion === 'correccion').length;
            return `<details class="vg-cambios" data-vg="nada"><summary>${[n ? (n === 1 ? 'Corregido 1 vez' : `Corregido ${fmt(n)} veces`) : '', c.anulado_en ? 'Por qué se anuló' : ''].filter(Boolean).join(' · ')}</summary>
              ${hs.map(h => `<div><b>${cuando(h)} · ${e(h.usuario_nombre)}</b><span>${h.accion === 'anulacion' ? 'Lo anuló' : 'Lo corrigió'}: «${e(h.motivo || '')}»</span>${detalleHTML(h)}</div>`).join('')}</details>`;
        }

        /** Mueve el líquido y la aguja: al nivel de hoy, o al de cuando se cargó un ticket. */
        function pintarTanque() {
            const sec = $('veh-ficha-gas');
            const v = sec && veh(sec.dataset.veh);
            if (!v) return;
            const a = datos(v), C = a.capacidad;
            const c = a.cargas.find(x => x.id === S.ficha.sel);
            const litros = c ? (C ? c.despues : null) : a.nivel;
            const pct = litros === null || !C ? null : Math.max(0, Math.min(100, litros / C * 100));
            const panel = sec.querySelector('.vg-panel');
            panel.classList.toggle('is-bajo', pct !== null && pct <= NIVEL_BAJO);
            panel.classList.toggle('is-sin', pct === null);
            const liq = sec.querySelector('.vg-liq');
            const y = +liq.dataset.y, h = +liq.dataset.h;
            liq.style.transform = `translateY(${pct ? y + h * (1 - pct / 100) - (pct > 97 ? 6 : 0) : y + h + 8}px)`;
            sec.querySelector('.vg-aguja').style.transform = `rotate(${-90 + 1.8 * (pct || 0)}deg)`;
            sec.querySelector('.vg-tq-tx').textContent = pct === null ? '?' : `${Math.round(pct)}%`;
            const linea = t => (t ? `<span>${t}</span>` : '');
            sec.querySelector('.vg-cuanto').innerHTML = c
                ? `<b>${litros === null ? 'Sin dato' : `${fmt(litros, 0)} de ${fmt(C, 1)} L`}</b>${linea(litros === null ? 'No se sabe cómo quedó el tanque' : `Así quedó el ${ctx.formatDate(c.fecha)}, al cargar ${fmt(c.litros, 1)} L`)}
                   <button type="button" class="vg-hoy" data-vg="hoy"><i class="fas fa-rotate-left"></i>Volver a hoy</button>`
                : pct === null ? `<b>${a.cargas.length ? 'Falta un dato' : 'Sin tickets'}</b>${linea(a.ultima ? `Última carga: ${ctx.formatDate(a.ultima.fecha)}` : '')}`
                    : `<b>${a.alCargar ? '' : '≈ '}${fmt(litros, 0)} de ${fmt(C, 1)} L</b>
                       ${linea(a.agotado ? 'Toca cargar' : a.autonomia && !a.alCargar ? `Le alcanza para ${unidad(v) === 'h' ? `unas ${fmt(a.autonomia)} horas` : `unos ${fmt(Math.round(a.autonomia / 10) * 10)} km`}` : '')}
                       ${linea(a.hasta ? `Hasta el ${ctx.formatDate(a.hasta)}, a su ritmo` : `Última carga: ${ctx.formatDate(a.ultima.fecha)}`)}`;
        }

        /** Se llama después de pintar la ficha: el tanque arranca vacío y se llena. */
        function animar() {
            const cuadro = root.requestAnimationFrame || (f => root.setTimeout(f, 16));
            cuadro(() => cuadro(pintarTanque));
        }

        function repintarFicha(conservar) {
            const sec = $('veh-ficha-gas');
            const v = sec && veh(sec.dataset.veh);
            if (!v) return;
            if (conservar) {            // sólo la lista: el dibujo no vuelve a empezar
                sec.querySelector('.vg-cuerpo').innerHTML = historialHTML(v, datos(v), ctx.state.isAdmin && !S.error);
                pintarTanque();
                return;
            }
            sec.innerHTML = interior(v);
            animar();
        }

        /* ── Tarjeta del catálogo e indicador ── */

        function miniHTML(v) {
            if (!cargaCombustible(v)) return '';
            const a = datos(v);
            if (a.pct === null) return '';
            const p = Math.round(a.pct);
            return `<div class="vg-mini${bajo(a) ? ' is-bajo' : ''}" title="Combustible estimado con sus tickets"><i class="fas fa-gas-pump"></i><span><u style="width:${p}%"></u></span>≈ ${p}%</div>`;
        }

        const foco = {
            titulo: 'Tanques bajos', detalle: `Los que tendrían ${NIVEL_BAJO}% o menos, según sus tickets; primero el más vacío.`,
            get vacio() { return S.cargas.length ? 'Ningún tanque está bajo según los tickets.' : 'Aún no hay tickets de combustible: con ellos se estima el nivel de cada tanque.'; },
            entra: v => v.estado !== 'Baja' && cargaCombustible(v) && bajo(datos(v)),
            orden: v => datos(v).pct
        };

        /* ── Agregar o corregir un ticket ── */

        function ventana(id, ancho, titulo) {
            estilos();
            let m = $(id);
            if (!m) {
                doc.body.insertAdjacentHTML('beforeend', `<div class="modal fade" id="${id}" tabindex="-1" aria-label="${titulo}"><div class="modal-dialog modal-dialog-centered modal-dialog-scrollable ${ancho}"><div class="modal-content"></div></div></div>`);
                m = $(id);
                m.addEventListener('hidden.bs.modal', () => { if (doc.querySelector('.modal.show')) doc.body.classList.add('modal-open'); });
            }
            return m;
        }

        /** Recuadro para una foto: el ticket (foto o PDF) o el tablero (sólo foto). */
        function cajaHTML(cual, ya) {
            const tab = cual === 'tablero';
            const guia = ya ? `<span><i class="fas fa-circle-check"></i>Ya tiene su ${tab ? 'foto' : 'ticket'}. Elige ${tab ? 'otra' : 'otro'} sólo si hay que cambiarl${tab ? 'a' : 'o'}.</span>`
                : tab ? '<span><i class="fas fa-gauge-high"></i>Que se vean el kilometraje y la aguja</span>' : '<span><i class="fas fa-receipt"></i>Que se vean fecha, litros e importe</span>';
            return `<div class="vg-suelta${ya ? ' is-listo' : ''}" id="vg-suelta-${cual}"><b>${tab ? '2. Tablero <em>después de cargar</em>' : '1. Ticket'}</b>
                <div class="vg-prev">${guia}</div>
                <div class="vg-suelta-bt">
                  <label class="vg-arch is-pri"><i class="fas fa-camera"></i>Tomar foto<input type="file" accept="image/*" capture="environment" data-vg-archivo="${cual}" aria-label="Tomar foto del ${cual}"></label>
                  <label class="vg-arch"><i class="fas fa-paperclip"></i>${tab ? 'Subir foto' : 'Foto o PDF'}<input type="file" accept="image/*${tab ? '' : ',application/pdf,.pdf'}" data-vg-archivo="${cual}" aria-label="${tab ? 'Elegir la foto del tablero' : 'Elegir la foto o el PDF del ticket'}"></label>
                </div><div class="vg-est" aria-live="polite"></div></div>`;
        }

        function abrirForm(vehId, carga) {
            if (!ctx.state.isAdmin) return;
            const fijo = vehId ? veh(vehId) : null;
            S.form = { id: carga ? carga.id : '', archivos: {}, tablero: !!(carga && carga.tablero_path), guardando: false };
            const c = carga || {};
            const val = x => e(x === null || x === undefined ? '' : x);
            const opciones = ctx.state.all.filter(v => cargaCombustible(v) && (v.estado !== 'Baja' || v.id === vehId));
            const m = ventana('vg-modal', 'modal-lg', 'Ticket de combustible');
            m.querySelector('.modal-content').innerHTML = `
              <div class="vg-mh"><i class="fas fa-gas-pump"></i><div><h5>${carga ? 'Corregir ticket' : 'Agregar ticket de combustible'}</h5><small id="vg-para"></small></div>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button></div>
              <div class="modal-body"><form id="vg-form" class="vg-form" novalidate>
                <div class="vg-archivos">${cajaHTML('ticket', !!carga)}${cajaHTML('tablero', S.form.tablero)}</div>
                <div class="vg-campos">
                  ${carga ? '<div class="vg-c is-todo"><label for="vg-motivo">¿Por qué lo corriges? <em>(queda en el historial con tu nombre)</em></label><input id="vg-motivo" maxlength="300" autocomplete="off"></div>' : ''}
                  <div class="vg-c is-todo"${fijo ? ' hidden' : ''}><label for="vg-veh">Vehículo</label><select id="vg-veh"><option value="">Elige el vehículo…</option>${opciones.map(v => `<option value="${v.id}"${v.id === vehId ? ' selected' : ''}>${e([v.codigo_aifa, nombre(v)].filter(Boolean).join(' · ') + (v.placas ? ` (${v.placas})` : ''))}</option>`).join('')}</select></div>
                  <div class="vg-c"><label for="vg-fecha">Fecha del ticket</label><input type="date" id="vg-fecha" max="${ctx.hoyISO()}" value="${val(c.fecha || ctx.hoyISO())}"></div>
                  <div class="vg-c"><label for="vg-km"><span id="vg-km-l">Kilometraje</span> <em id="vg-km-ant"></em></label><input id="vg-km" inputmode="numeric" autocomplete="off" placeholder="Lo que marca" value="${val(c.kilometraje)}"></div>
                  <div class="vg-c"><label for="vg-litros">Litros</label><input id="vg-litros" inputmode="decimal" autocomplete="off" value="${val(c.litros)}"></div>
                  <div class="vg-c"><label for="vg-importe">Importe <em id="vg-precio"></em></label><input id="vg-importe" inputmode="decimal" autocomplete="off" placeholder="$" value="${val(c.importe)}"></div>
                  <div class="vg-c is-todo"><span class="vg-l" id="vg-l-nivel">¿Cómo quedó el tanque?</span><div class="vg-seg" role="radiogroup" aria-labelledby="vg-l-nivel">${NIVELES.map(([n, t]) => `<label><input type="radio" name="vg-nivel" value="${n}"${String(carga ? (c.nivel === null ? '' : c.nivel) : 100) === String(n) ? ' checked' : ''}>${n === '' ? '<u style="--n:0%"></u>' : `<u style="--n:${n}%"></u>`}${t}</label>`).join('')}</div></div>
                  <div class="vg-c is-todo"><span class="vg-l" id="vg-l-prod">¿Qué se cargó?</span><div class="vg-seg" role="radiogroup" aria-labelledby="vg-l-prod">${['Diesel', 'Magna', 'Premium'].map(t => `<label><input type="radio" name="vg-prod" value="${t}"${c.producto === t ? ' checked' : ''}>${t}</label>`).join('')}</div></div>
                  <div class="vg-c"><label for="vg-estacion">Gasolinera <em>(opcional)</em></label><input id="vg-estacion" maxlength="120" autocomplete="off" list="vg-estaciones" value="${val(c.estacion)}"><datalist id="vg-estaciones">${[...new Set(S.cargas.map(x => x.estacion).filter(Boolean))].slice(0, 40).map(x => `<option value="${e(x)}">`).join('')}</datalist></div>
                  <div class="vg-c"><label for="vg-folio">Folio del ticket <em>(opcional)</em></label><input id="vg-folio" maxlength="60" autocomplete="off" value="${val(c.folio)}"></div>
                  <div class="vg-c is-todo"><label for="vg-notas">Notas <em>(opcional)</em></label><input id="vg-notas" maxlength="300" autocomplete="off" value="${val(c.notas)}"></div>
                  <div class="vg-c is-todo"><label class="vg-nosirve"><input type="checkbox" id="vg-nosirve"${c.sin_tablero ? ' checked' : ''}>El tablero no funciona o no se puede ver</label>
                    <input id="vg-sin" maxlength="200" autocomplete="off" placeholder="¿Qué le pasa?" aria-label="Qué le pasa al tablero" value="${val(c.sin_tablero)}" hidden></div>
                  <div class="vg-revisa" id="vg-revisa" aria-live="polite"></div>
                </div></form></div>
              <div class="vg-mf"><span class="vg-error" id="vg-error" role="alert"></span><button type="button" class="vg-no" data-bs-dismiss="modal">Cancelar</button>
                <button type="button" class="vg-ok" id="vg-guardar" data-vg="guardar"><i class="fas fa-check"></i>${carga ? 'Guardar cambios' : 'Guardar ticket'}</button></div>`;
            const f = $('vg-form');
            f.addEventListener('submit', ev => { ev.preventDefault(); guardar(); });
            f.addEventListener('input', revisar);
            f.addEventListener('change', ev => { if (ev.target.id === 'vg-veh') elegirProducto(); if (ev.target.matches('[data-vg-archivo]')) { recibir(ev.target.files && ev.target.files[0], ev.target.dataset.vgArchivo); ev.target.value = ''; } revisar(); });
            ['ticket', 'tablero'].forEach(cual => ['dragover', 'dragleave', 'drop'].forEach(t => $(`vg-suelta-${cual}`).addEventListener(t, ev => {
                ev.preventDefault();
                ev.currentTarget.classList.toggle('is-encima', t === 'dragover');
                if (t === 'drop') recibir(ev.dataTransfer && ev.dataTransfer.files[0], cual);
            })));
            if (!carga) elegirProducto();
            if (!fijo && root.ComboBonito) root.ComboBonito.mejorar($('vg-veh'));
            revisar();
            root.bootstrap.Modal.getOrCreateInstance(m).show();
        }

        function elegirProducto() {
            const v = veh($('vg-veh').value);
            const p = v && (v.combustible === 'Diesel' ? 'Diesel' : v.combustible === 'Gasolina' ? 'Magna' : '');
            const r = p && doc.querySelector(`#vg-form input[name="vg-prod"][value="${p}"]`);
            if (r) r.checked = true;
        }

        /** Lo capturado, tal como se guardaría. */
        function leerForm() {
            const t = id => $(id).value.trim();
            const marcado = n => (doc.querySelector(`#vg-form input[name="${n}"]:checked`) || {}).value || '';
            return {
                vehiculo_id: $('vg-veh').value, fecha: t('vg-fecha'), litros: leerNumero(t('vg-litros')), importe: leerNumero(t('vg-importe')),
                kilometraje: t('vg-km') ? leerNumero(t('vg-km')) : null, nivel: marcado('vg-nivel') ? Number(marcado('vg-nivel')) : null, producto: marcado('vg-prod') || null,
                estacion: t('vg-estacion') || null, folio: t('vg-folio') || null, notas: t('vg-notas') || null,
                sin_tablero: $('vg-nosirve').checked ? t('vg-sin') || null : null
            };
        }

        /** Mientras se escribe: precio por litro, último kilometraje y lo que no cuadra. */
        function revisar() {
            const d = leerForm(), v = veh(d.vehiculo_id), roto = $('vg-nosirve').checked;
            $('vg-sin').hidden = !roto;
            $('vg-suelta-tablero').hidden = roto;
            $('vg-para').textContent = v ? [v.codigo_aifa, nombre(v), v.placas].filter(Boolean).join(' · ') : 'Elige el vehículo y adjunta su ticket';
            $('vg-km-l').textContent = unidad(v) === 'h' ? 'Horas de uso' : 'Kilometraje';
            $('vg-precio').textContent = d.litros && d.importe ? `($${(d.importe / d.litros).toFixed(2)} por litro)` : '';
            const otras = v ? deVeh(v.id).filter(c => c.id !== S.form.id && vale(c)) : [];
            const ant = ordenar(otras).filter(c => num(c.kilometraje) !== null && c.fecha <= d.fecha).pop();
            $('vg-km-ant').textContent = ant ? `(antes: ${fmt(ant.kilometraje)})` : '';
            let avisos = [];
            if (v && d.litros && d.importe && /^\d{4}-\d{2}-\d{2}$/.test(d.fecha)) {
                const x = S.form.archivos;
                const yo = { ...d, id: S.form.id || 'nuevo', created_at: '9999', sin_tablero: null, estado_vehiculo: S.form.id ? null : v.estado, archivo_huella: x.ticket && x.ticket.huella, tablero_huella: x.tablero && x.tablero.huella };
                const a = analizar(v, [...otras, yo], { ...conQue(v), repetida: repetidos([...S.cargas.filter(c => c.id !== yo.id), yo]) });
                avisos = a.cargas.find(c => c.id === yo.id).avisos;
            }
            $('vg-revisa').innerHTML = avisos.map(x => `<p>${avisoHTML(x).replace(/^<span[^>]*>|<\/span>$/g, '')}</p>`).join('');
        }

        /** SHA-256 del archivo tal como se eligió: si alguien usa la misma foto otra vez, se nota. */
        async function huella(file) {
            try {
                const h = new Uint8Array(await root.crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
                return [...h].map(b => b.toString(16).padStart(2, '0')).join('');
            } catch (_) { return null; }
        }

        async function recibir(file, cual) {
            if (!file || !S.form) return;
            const form = S.form, sue = $(`vg-suelta-${cual}`), est = sue.querySelector('.vg-est'), prev = sue.querySelector('.vg-prev');
            const decir = (t, cls) => { est.className = `vg-est${cls ? ` is-${cls}` : ''}`; est.textContent = t; };
            decir('Revisando el archivo…');
            try {
                if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
                    if (cual === 'tablero') throw new Error('Del tablero se necesita una foto, no un PDF.');
                    if (file.size > MAX_BYTES) throw new Error('El PDF no debe superar 10 MB.');
                    if (!(await ctx.esPdf(file))) throw new Error('El archivo no es un PDF válido.');
                    const h = await huella(file);
                    if (form !== S.form) return;
                    form.archivos[cual] = { blob: file, ext: 'pdf', mime: 'application/pdf', nombre: file.name, huella: h };
                    prev.innerHTML = `<span><i class="fas fa-file-pdf"></i>${e(file.name)}</span>`;
                    decir('✓ PDF listo.', 'ok');
                } else {
                    if (!root.DocumentoFoto) throw new Error('No se pudo preparar la foto. Recarga la página e inténtalo de nuevo.');
                    const { dataUrl, calidad } = await root.DocumentoFoto.procesar(file);
                    const h = await huella(file);
                    if (form !== S.form) return;
                    const bin = root.atob(dataUrl.split(',')[1]);
                    const bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                    form.archivos[cual] = { blob: new root.Blob([bytes], { type: 'image/jpeg' }), ext: 'jpg', mime: 'image/jpeg', nombre: file.name || `${cual}.jpg`, huella: h };
                    prev.innerHTML = `<img alt="Foto del ${cual}" src="${e(dataUrl)}">`;
                    if (calidad.avisos.length) decir(`La foto ${calidad.avisos.join(', ')}. Revisa que se lean los datos; si no, tómala de nuevo.`, 'ojo');
                    else decir('✓ Foto lista. Revisa que se lean los datos.', 'ok');
                }
                sue.classList.add('is-listo');
                $('vg-error').textContent = '';
                revisar();
            } catch (err) {
                decir(err && err.message ? err.message : 'No se pudo usar ese archivo.', 'ojo');
            }
        }

        const FALTA_SQL = /does not exist|could not find|schema cache|bucket not found/i;
        const CORRE_SQL = 'Falta preparar la base: corre db/vehiculo_combustible_control.sql en Supabase.';

        async function guardar() {
            const f = S.form;
            if (!f || f.guardando || !ctx.state.isAdmin) return;
            const d = leerForm();
            const fallar = (t, id) => { $('vg-error').textContent = t; if (id) $(id).focus(); };
            if (!d.vehiculo_id) return fallar('Elige el vehículo.');
            if (!f.id && !f.archivos.ticket) return fallar('Adjunta la foto o el PDF del ticket.');
            if ($('vg-nosirve').checked) {
                if (!d.sin_tablero || d.sin_tablero.length < 5) return fallar('Escribe qué le pasa al tablero.', 'vg-sin');
            } else {
                if (!f.tablero && !f.archivos.tablero) return fallar('Adjunta la foto del tablero: ahí se ven el kilometraje y la aguja.');
                if (!$('vg-km').value.trim()) return fallar(`Escribe ${unidad(veh(d.vehiculo_id)) === 'h' ? 'las horas de uso' : 'el kilometraje'} que marca el tablero.`, 'vg-km');
            }
            if (!/^\d{4}-\d{2}-\d{2}$/.test(d.fecha)) return fallar('Indica la fecha del ticket.', 'vg-fecha');
            if (d.fecha > ctx.hoyISO()) return fallar('La fecha no puede ser futura.', 'vg-fecha');
            if (d.fecha < '2000-01-01') return fallar('Revisa el año de la fecha.', 'vg-fecha');
            if (!(d.litros > 0 && d.litros <= 2000)) return fallar('Escribe los litros, por ejemplo 45.5', 'vg-litros');
            if (!(d.importe > 0 && d.importe <= 200000)) return fallar('Escribe el importe, por ejemplo 1250.50', 'vg-importe');
            if ($('vg-km').value.trim() && !(Number.isInteger(d.kilometraje) && d.kilometraje <= 5000000)) return fallar('Escribe el kilometraje sólo con números.', 'vg-km');
            if (f.id) {
                d.cambio_motivo = $('vg-motivo').value.trim();
                if (d.cambio_motivo.length < 5) return fallar('Escribe por qué lo corriges.', 'vg-motivo');
            }
            fallar('');
            f.guardando = true;
            const btn = $('vg-guardar'), antes = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>Guardando…';
            const nuevas = [];
            try {
                const supabase = await root.ensureSupabaseClient();
                const almacen = supabase.storage.from(BUCKET);
                for (const cual of ['ticket', 'tablero']) {
                    const x = f.archivos[cual];
                    if (!x || (cual === 'tablero' && d.sin_tablero)) continue;
                    const base = String(x.nombre).replace(/\.[a-z0-9]+$/i, '').normalize('NFD').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || cual;
                    const ruta = `cargas/${d.vehiculo_id}/${Date.now()}-${cual}-${base}.${x.ext}`;
                    const { error } = await almacen.upload(ruta, x.blob, { upsert: false, contentType: x.mime });
                    if (error) throw error;
                    nuevas.push(ruta);
                    if (cual === 'ticket') Object.assign(d, { archivo_path: ruta, archivo_nombre: String(x.nombre).slice(0, 200), archivo_huella: x.huella });
                    else Object.assign(d, { tablero_path: ruta, tablero_huella: x.huella });
                }
                const tabla = supabase.from('vehiculo_cargas');
                // El archivo anterior no se borra: se queda como parte del historial.
                const { data, error } = await (f.id ? tabla.update(d).eq('id', f.id) : tabla.insert(d)).select('*').single();
                if (error) throw error;
                S.cargas = [...S.cargas.filter(c => c.id !== data.id), data];
                if (f.id) await traerCambios(supabase);
                cambio();
                S.form = null;
                root.bootstrap.Modal.getInstance($('vg-modal'))?.hide();
                Object.assign(S.ficha, { filtro: '', sel: '' });
                despues();
                ctx.showToast(f.id ? 'Ticket corregido ✓' : `Ticket guardado en ${e(veh(d.vehiculo_id).codigo_aifa)} ✓`, 'success');
            } catch (err) {
                console.error('[combustible] guardar:', err);
                if (nuevas.length) root.ensureSupabaseClient().then(x => x.storage.from(BUCKET).remove(nuevas)).catch(() => {});
                f.guardando = false;
                if (S.form !== f || !$('vg-error')) return;
                btn.disabled = false;
                btn.innerHTML = antes;
                fallar(FALTA_SQL.test(err.message || '') ? CORRE_SQL : `No se pudo guardar: ${err.message || err}`);
            }
        }

        function despues() {
            ctx.repintar();
            repintarFicha();
            if ($('vg-flota')?.classList.contains('show')) pintarFlota();
        }

        const MOTIVOS = ['Se capturó dos veces', 'Era de otro vehículo', 'El ticket no corresponde'];

        /** Un ticket no se borra: se anula con motivo y deja de contar, pero se sigue viendo. */
        function pedirAnular(id) {
            const c = S.cargas.find(x => x.id === id), v = c && veh(c.vehiculo_id);
            if (!v || !ctx.state.isAdmin) return;
            S.form = { anular: id, guardando: false };
            const m = ventana('vg-modal', 'modal-lg', 'Ticket de combustible');
            m.querySelector('.modal-content').innerHTML = `
              <div class="vg-mh"><i class="fas fa-ban"></i><div><h5>Anular ticket</h5><small>${e(v.codigo_aifa)} · ${ctx.formatDate(c.fecha)} · ${fmt(c.litros, 2)} L · ${ctx.formatMoney(c.importe)}</small></div>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button></div>
              <div class="modal-body"><div class="vg-c"><p class="mb-3" style="font-size:.86rem">Deja de contar en el gasto y en el tanque, pero no se borra: queda en el historial con tu nombre y el motivo. No se puede deshacer.</p>
                <label for="vg-motivo">¿Por qué lo anulas?</label><input id="vg-motivo" maxlength="300" autocomplete="off">
                <div class="d-flex flex-wrap gap-2 mt-2">${MOTIVOS.map(t => `<button type="button" class="vg-mas" data-vg="motivo" data-f="${t}">${t}</button>`).join('')}</div></div></div>
              <div class="vg-mf"><span class="vg-error" id="vg-error" role="alert"></span><button type="button" class="vg-no" data-bs-dismiss="modal">Cancelar</button>
                <button type="button" class="vg-ok" id="vg-guardar" data-vg="anular-ya"><i class="fas fa-ban"></i>Anular ticket</button></div>`;
            root.bootstrap.Modal.getOrCreateInstance(m).show();
        }

        async function anular() {
            const f = S.form;
            if (!f || !f.anular || f.guardando || !ctx.state.isAdmin) return;
            const motivo = $('vg-motivo').value.trim();
            if (motivo.length < 5) { $('vg-error').textContent = 'Escribe el motivo.'; $('vg-motivo').focus(); return; }
            f.guardando = true;
            $('vg-guardar').disabled = true;
            try {
                const supabase = await root.ensureSupabaseClient();
                const { data, error } = await supabase.from('vehiculo_cargas').update({ anulado_motivo: motivo }).eq('id', f.anular).select('*').single();
                if (error) throw error;
                S.cargas = S.cargas.map(x => (x.id === f.anular ? data : x));
                if (S.ficha.sel === f.anular) S.ficha.sel = '';
                await traerCambios(supabase);
                cambio();
                S.form = null;
                root.bootstrap.Modal.getInstance($('vg-modal'))?.hide();
                despues();
                ctx.showToast('Ticket anulado', 'warning');
            } catch (err) {
                console.error('[combustible] anular:', err);
                f.guardando = false;
                if (S.form !== f || !$('vg-error')) return;
                $('vg-guardar').disabled = false;
                $('vg-error').textContent = FALTA_SQL.test(err.message || '') ? CORRE_SQL : `No se pudo anular: ${err.message || err}`;
            }
        }

        async function guardarTanque(vehId, txt) {
            const n = leerNumero(txt);
            if (!(n >= 3 && n <= 2000)) { ctx.showToast('Escribe los litros del tanque, por ejemplo 80.', 'warning'); return; }
            try {
                const supabase = await root.ensureSupabaseClient();
                const { data, error } = await supabase.from('catalogo_vehiculos').update({ tanque_litros: n }).eq('id', vehId).select('id,tanque_litros').single();
                if (error) throw error;
                veh(vehId).tanque_litros = data.tanque_litros;
                await traerCambios(supabase);
                S.editarTanque = '';
                cambio();
                despues();
                ctx.showToast('Capacidad del tanque guardada ✓', 'success');
            } catch (err) {
                console.error('[combustible] tanque:', err);
                ctx.showToast(/tanque_litros/.test(err.message || '') ? 'Falta preparar la base: corre db/vehiculo_combustible.sql en Supabase.' : 'No se pudo guardar: ' + e(err.message || err), 'danger');
            }
        }

        /* ── Ver el ticket ── */

        const nivelTxt = n => (NIVELES.find(x => String(x[0]) === String(n === null || n === undefined ? '' : n)) || ['', ''])[1];

        /** cual: 'ver' (ticket) o 'tablero'. Con `ruta` se abre un archivo anterior a una corrección. */
        async function verTicket(id, cual, ruta) {
            const c = S.cargas.find(x => x.id === id), v = c && veh(c.vehiculo_id);
            if (!v) return;
            const tablero = cual === 'tablero';
            const camino = ruta || (tablero ? c.tablero_path : c.archivo_path);
            if (!camino) return;
            const titulo = `${v.codigo_aifa} · ${ctx.formatDate(c.fecha)}`;
            $('vg-visor')?.remove();
            if (/\.pdf$/.test(camino)) {
                return ctx.openPdfViewer({ vehId: v.id, path: camino, nombre: ruta ? 'ticket-anterior.pdf' : c.archivo_nombre || 'ticket.pdf', bucket: BUCKET, meta: `${titulo} · ${fmt(c.litros, 2)} L · ${ctx.formatMoney(c.importe)}` });
            }
            try {
                const supabase = await root.ensureSupabaseClient();
                const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(camino, 300);
                if (error) throw error;
                const que = tablero ? 'tablero' : 'ticket';
                const dato = (t, x) => (x ? `<div><dt>${t}</dt><dd>${e(x)}</dd></div>` : '');
                const km = dato(unidad(v) === 'h' ? 'Horas de uso' : 'Kilometraje', num(c.kilometraje) !== null ? `${fmt(c.kilometraje)} ${unidad(v)}` : '');
                const datosTicket = `${dato('Por litro', `$${(c.importe / c.litros).toFixed(2)}`)}${dato('Combustible', c.producto)}${km}${dato('Gasolinera', c.estacion)}${dato('Folio', c.folio)}`;
                const otro = !ruta && (tablero ? c.archivo_path : c.tablero_path);
                const d = doc.createElement('div');
                d.id = 'vg-visor';
                d.className = 'vg-visor';
                d.setAttribute('role', 'dialog');
                d.setAttribute('aria-label', `Foto del ${que}, ${titulo}`);
                d.innerHTML = `<div class="vg-visor-f"><img src="${e(data.signedUrl)}" alt="Foto del ${que}" title="Toca para acercar o alejar"></div>
                  <aside><h5>${tablero ? 'Tablero' : 'Ticket'}${ruta ? ' anterior' : ''}<small>${e(titulo)}</small></h5><dl>${tablero ? km + dato('Tanque', nivelTxt(c.nivel)) : ''}${dato('Vehículo', nombre(v))}${dato('Importe', ctx.formatMoney(c.importe))}${dato('Litros', `${fmt(c.litros, 2)} L`)}${tablero ? '' : datosTicket}${dato('Notas', c.notas)}${dato('Lo registró', c.creado_por)}</dl>
                  ${otro ? `<button type="button" class="vg-no" data-vg="${tablero ? 'ver' : 'tablero'}" data-id="${c.id}"><i class="fas ${tablero ? 'fa-receipt' : 'fa-gauge-high'}"></i>Ver el ${tablero ? 'ticket' : 'tablero'}</button>` : ''}
                  <a href="${e(data.signedUrl)}" target="_blank" rel="noopener"><i class="fas fa-arrow-up-right-from-square me-2"></i>Abrir en otra pestaña</a></aside>
                  <button type="button" class="vg-visor-x" aria-label="Cerrar la foto"><i class="fas fa-xmark"></i></button>`;
                const volver = doc.activeElement;
                const tecla = ev => {
                    if (!d.isConnected) return doc.removeEventListener('keydown', tecla, true);
                    if (ev.key === 'Escape') { ev.stopPropagation(); cerrar(); }
                };
                const cerrar = () => { d.remove(); doc.removeEventListener('keydown', tecla, true); if (volver && volver.focus) volver.focus(); };
                d.querySelector('.vg-visor-x').addEventListener('click', cerrar);
                d.querySelector('.vg-visor-f').addEventListener('click', ev => { if (ev.target.tagName === 'IMG') ev.currentTarget.classList.toggle('is-zoom'); else cerrar(); });
                d.querySelector('img').addEventListener('error', ev => ev.target.replaceWith('No se pudo abrir la foto.'));
                doc.addEventListener('keydown', tecla, true);
                // Dentro de la ventana abierta: así el teclado no sale de ella.
                ([...doc.querySelectorAll('.modal.show')].pop() || doc.body).appendChild(d);
                d.querySelector('.vg-visor-x').focus();
            } catch (err) {
                console.error('[combustible] ver:', err);
                ctx.showToast('No se pudo abrir la foto: ' + e(err.message || err), 'danger');
            }
        }

        /* ── Combustible de toda la flota ── */

        function abrirFlota() {
            S.flota = { mes: ctx.hoyISO().slice(0, 7), vista: 'gasto' };
            const m = ventana('vg-flota', 'modal-xl', 'Combustible de la flota');
            pintarFlota();
            root.bootstrap.Modal.getOrCreateInstance(m).show();
        }

        function pintarFlota() {
            const { mes, vista } = S.flota, actual = ctx.hoyISO().slice(0, 7);
            const admin = ctx.state.isAdmin && !S.error;
            const filas = [];
            const por = [];
            const sin = [];
            ctx.state.all.filter(cargaCombustible).forEach(v => {
                const suyas = datos(v).cargas.filter(c => c.fecha.startsWith(mes));
                suyas.forEach(c => filas.push({ c, v }));
                if (suyas.length) por.push({ v, $: suma(suyas, c => c.importe), l: suma(suyas, c => c.litros), n: suyas.length });
                else if (v.estado === 'Activo') sin.push(v);
            });
            filas.sort((x, y) => y.c.fecha.localeCompare(x.c.fecha) || String(y.c.created_at).localeCompare(String(x.c.created_at)));
            const ojo = filas.filter(x => x.c.avisos.length);
            const raros = ctx.state.all.filter(v => cargaCombustible(v) && v.estado !== 'Baja').flatMap(v => datos(v).alertas.map(x => ({ v, x })));
            const pendientes = ojo.length + raros.length;
            const hechos = S.cambios.filter(h => veh(h.vehiculo_id) && diaLocal(h.fecha).startsWith(mes));
            const cambioHTML = h => {
                const v = veh(h.vehiculo_id), c = S.cargas.find(x => x.id === h.carga_id);
                const que = h.accion === 'tanque' ? `Cambió la capacidad del tanque: ${fmt(num((h.antes || {}).tanque_litros), 1)} → ${fmt(num((h.despues || {}).tanque_litros), 1)} L`
                    : `${h.accion === 'anulacion' ? 'Anuló' : 'Corrigió'} el ticket${c ? ` del ${ctx.formatDate(c.fecha)}` : ''}: «${e(h.motivo || '')}»`;
                return `<li class="vg-it" data-vg="ir" data-id="${v.id}"><div class="vg-it-tx"><b>${e(v.codigo_aifa)} · ${e(h.usuario_nombre)}</b><small>${que}</small><div class="vg-dif">${detalleHTML(h)}</div></div><div class="vg-it-nu"><small>${cuando(h)}</small></div></li>`;
            };
            const raroHTML = ({ v, x }) => `<button type="button" class="vg-alerta" data-vg="ir" data-id="${v.id}"><i class="fas fa-triangle-exclamation"></i><span><b>${e(v.codigo_aifa)}.</b> ${e(x.txt)}</span></button>`;
            const tile = (k, icon, t, val, det, cls) => `<button type="button" class="vg-tile${cls || ''}${vista === k ? ' is-on' : ''}" aria-pressed="${vista === k}" data-vg="vista" data-f="${k}"><small><i class="fas ${icon}"></i>${t}</small><b>${val}</b><span>${det}</span></button>`;
            const ranking = k => {
                const o = [...por].sort((x, y) => y[k] - x[k]), tope = o.length ? o[0][k] : 1;
                return o.map(x => `<button type="button" class="vg-rank" data-vg="ir" data-id="${x.v.id}" title="Abrir su ficha"><span><b>${e(x.v.codigo_aifa)}</b><small>${e(nombre(x.v))} · ${plural(x.n, 'ticket', 'tickets')}</small></span><i style="width:${(x[k] / tope * 100).toFixed(1)}%"></i><em>${k === '$' ? ctx.formatMoney(x.$) : `${fmt(x.l, 1)} L`}</em></button>`).join('');
            };
            const lista = xs => `<ul class="vg-lista">${xs.map(x => ticketHTML(x.c, { admin, v: x.v })).join('')}</ul>`;
            const nada = t => `<p class="vg-vacio"><b>${t}</b>${admin && !S.cargas.length ? 'Agrega el primer ticket con una foto o el PDF y elige su vehículo.' : ''}</p>`;
            const [tit, html] = {
                gasto: ['Gasto por vehículo', por.length ? ranking('$') : nada('Sin tickets en este mes')],
                litros: ['Litros por vehículo', por.length ? ranking('l') : nada('Sin tickets en este mes')],
                tickets: ['Tickets del mes', filas.length ? lista(filas) : nada('Sin tickets en este mes')],
                ojo: ['Por revisar', pendientes ? raros.map(raroHTML).join('') + (ojo.length ? lista(ojo) : '') : nada('Nada por revisar')],
                cambios: ['Correcciones y anulaciones del mes', hechos.length ? `<ul class="vg-lista">${hechos.map(cambioHTML).join('')}</ul>` : nada('Nadie corrigió ni anuló tickets en este mes')],
                sin: ['Vehículos activos sin ticket en el mes', sin.length ? `<ul class="vg-lista">${sin.map(v => `<li class="vg-it" data-vg="ir" data-id="${v.id}"><div class="vg-it-tx"><b>${e(v.codigo_aifa)}</b><small>${e([nombre(v), v.placas].filter(Boolean).join(' · '))}</small></div><div class="vg-it-nu"><small>${datos(v).ultima ? `Última carga: ${ctx.formatDate(datos(v).ultima.fecha)}` : 'Sin cargas registradas'}</small></div>${admin ? `<button type="button" class="vf-btn" data-vg="nuevo" data-id="${v.id}"><i class="fas fa-receipt"></i>Agregar</button>` : ''}</li>`).join('')}</ul>` : nada('Todos los activos tienen ticket en el mes')]
            }[vista];
            $('vg-flota').querySelector('.modal-content').innerHTML = `
              <div class="vg-mh"><i class="fas fa-gas-pump"></i><div><h5>Combustible de la flota</h5><small>Lo que se cargó cada mes, por vehículo</small></div>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button></div>
              <div class="modal-body" style="display:grid;gap:.9rem;align-content:start">
                <div class="d-flex align-items-center gap-2 flex-wrap"><div class="vg-nav"><button type="button" class="vg-ico" data-vg="mes" data-f="-1" aria-label="Mes anterior"><i class="fas fa-chevron-left"></i></button><b aria-live="polite">${nombreMes(mes)}</b><button type="button" class="vg-ico" data-vg="mes" data-f="1" aria-label="Mes siguiente"${mes >= actual ? ' disabled' : ''}><i class="fas fa-chevron-right"></i></button></div>
                  ${admin ? '<button type="button" class="vg-ok" data-vg="nuevo"><i class="fas fa-receipt"></i>Agregar ticket</button>' : ''}</div>
                ${S.error ? `<p class="vg-vacio">${e(S.error)}</p>` : `<div class="vg-tiles vg-flota-t">
                  ${tile('gasto', 'fa-sack-dollar', 'Gasto', ctx.formatMoney(suma(filas, x => x.c.importe)), 'Por vehículo')}
                  ${tile('litros', 'fa-droplet', 'Litros', fmt(suma(filas, x => x.c.litros), 1), 'Por vehículo')}
                  ${tile('tickets', 'fa-receipt', 'Tickets', fmt(filas.length), plural(por.length, 'vehículo', 'vehículos'))}
                  ${tile('ojo', 'fa-magnifying-glass', 'Por revisar', fmt(pendientes), pendientes ? 'Algo no cuadra' : 'Todo cuadra', pendientes ? ' is-ojo' : '')}
                  ${tile('cambios', 'fa-clock-rotate-left', 'Cambios', fmt(hechos.length), 'Quién y por qué')}
                  ${tile('sin', 'fa-car', 'Sin ticket', fmt(sin.length), 'Activos')}
                </div><section class="vf-card"><p class="vg-sub mb-2">${tit}</p>${html}</section>`}
              </div>`;
        }

        /* ── Un solo oído para todos los botones ── */

        function alTocar(ev) {
            const b = ev.target.closest && ev.target.closest('[data-vg]');
            if (!b || b.disabled) return;
            const { vg, id, f } = b.dataset;
            if (vg === 'nuevo') abrirForm(id || '');
            else if (vg === 'editar') { const c = S.cargas.find(x => x.id === id); if (c) abrirForm(c.vehiculo_id, c); }
            else if (vg === 'anular') pedirAnular(id);
            else if (vg === 'anular-ya') anular();
            else if (vg === 'motivo') { $('vg-motivo').value = f; $('vg-motivo').focus(); }
            else if (vg === 'guardar') guardar();
            else if (vg === 'ver' || vg === 'tablero') verTicket(id, vg);
            else if (vg === 'anterior') verTicket(id, f, b.dataset.ruta);
            else if (vg === 'filtro') { S.ficha.filtro = S.ficha.filtro === f ? '' : f; S.ficha.todas = false; repintarFicha(true); }
            else if (vg === 'todas') { S.ficha.todas = true; repintarFicha(true); }
            else if (vg === 'momento') { S.ficha.sel = S.ficha.sel === id ? '' : id; repintarFicha(true); if (S.ficha.sel) $('veh-ficha-gas').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
            else if (vg === 'hoy') { S.ficha.sel = ''; repintarFicha(true); }
            else if (vg === 'tanque') { S.editarTanque = id; repintarFicha(); $('vg-tanque-l')?.focus(); }
            else if (vg === 'vista') { S.flota.vista = f; pintarFlota(); }
            else if (vg === 'mes') { S.flota.mes = moverMes(S.flota.mes, +f); pintarFlota(); }
            else if (vg === 'ir') { root.bootstrap.Modal.getInstance($('vg-flota'))?.hide(); ctx.openDetail(id, 'combustible'); }
            // Al volver a pintar, el botón es otro: que el teclado siga donde estaba.
            if (!b.isConnected && ['filtro', 'momento', 'vista', 'mes'].includes(vg)) {
                const igual = [...doc.querySelectorAll(`button[data-vg="${vg}"]`)].find(x => x.dataset.f === f && x.dataset.id === id && !x.disabled);
                if (igual) igual.focus({ preventScroll: true });
            }
        }
        doc.addEventListener('click', alTocar);
        doc.addEventListener('submit', ev => {
            const id = ev.target.dataset && ev.target.dataset.vgTanque;
            if (!id) return;
            ev.preventDefault();
            guardarTanque(id, ev.target.querySelector('input').value);
        });

        return { cargar, fichaHTML, animar, miniHTML, foco, abrirFlota, abrirForm, datos, cuantos: () => S.cargas.length };
    }

    return { ...modelo, conectar };
});
