(function (root, factory) {
    'use strict';
    const cat = (root && root.ColaboradoresCatalogos)
        || (typeof module === 'object' && module.exports ? require('./colaboradores-catalogos.js') : null);
    const api = factory(root, cat);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ColabOrganigramaTiempo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, C) {
    'use strict';

    /* Dos formas más de ver el organigrama de Colaboradores. Ninguna escribe en la base.

       Máquina del tiempo · arma el mapa como estaba al terminar un día. Parte de lo de
         hoy y va deshaciendo, del más nuevo al más viejo, los cambios que guardó
         colab_historial; las altas y las bajas se toman de su fecha. Llega hasta el
         primer movimiento registrado.

       ¿Qué pasa si…? · un ensayo: se trabaja con una copia de las personas, los titulares
         y las áreas. Todo el organigrama funciona igual (arrastrar, encabezar, depender),
         pero en lugar de la base hay un cliente de mentiras que sólo contesta desde la
         copia. Al salir, la copia se tira.

       La pantalla la pone js/colab-organigrama.js, que pasa su «puente» a crear(). */

    const NIVELES = ['direccion', 'subdireccion', 'gerencia', 'coordinacion'];
    // Lo que decide dónde sale cada quien y cómo se lee. Lo demás del historial no mueve el mapa.
    const CAMPOS = Object.freeze(['estatus', 'nombre', 'puesto', 'nivel', 'plaza', 'comisionado', 'pertenece_direccion', 'fecha_baja']
        .concat(NIVELES, NIVELES.map(k => k + '_comisionado')));
    const CAMPO_TITULAR = 'titular_organigrama';
    const TABLA_HISTORIAL = 'colab_historial';
    const DIA = 86400000;
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

    /* ======================= Lógica (sin pantalla) ======================= */

    const txt = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const nrm = v => C.normalize(txt(v));

    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function inicioDia(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
    function finDia(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999); }
    function masDias(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
    function llaveDia(d) {
        const p = n => String(n).padStart(2, '0');
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }
    function deLlave(k) { const [a, m, d] = k.split('-').map(Number); return new Date(a, m - 1, d); }
    function entreDias(a, b) { return Math.round((inicioDia(b) - inicioDia(a)) / DIA); }

    function fechaLarga(d, sinAnio) {
        return d.getDate() + ' de ' + MESES[d.getMonth()] + (sinAnio ? '' : ' de ' + d.getFullYear());
    }

    /**
     * Fecha de alta o de baja como está escrita en la tabla. Con año de cuatro cifras es
     * día/mes/año; con dos cifras viene de Excel y es mes/día/año (9/30/24). Si el número
     * no puede ser un mes, se lee al revés. Lo que no se entiende es null.
     */
    function leerFecha(v) {
        const s = txt(v);
        let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
        let a, mes, dia;
        if (m) { a = +m[1]; mes = +m[2]; dia = +m[3]; } else {
            m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/.exec(s);
            if (!m) return null;
            if (m[3].length === 4) { a = +m[3]; dia = +m[1]; mes = +m[2]; } else { a = +m[3]; a += a >= 70 ? 1900 : 2000; mes = +m[1]; dia = +m[2]; }
            if (mes > 12 && dia <= 12) { const x = mes; mes = dia; dia = x; }
        }
        const d = new Date(a, mes - 1, dia);
        return d.getFullYear() === a && d.getMonth() === mes - 1 && d.getDate() === dia ? d : null;
    }

    /** Filas de colab_historial → eventos del más nuevo al más viejo. */
    function prepararHistorial(filas) {
        const sirve = new Set(CAMPOS.concat(CAMPO_TITULAR));
        return (filas || []).map(f => ({
            num: txt(f && f.num_empleado), campo: txt(f && f.campo),
            antes: f ? f.valor_anterior : null, despues: f ? f.valor_nuevo : null,
            t: f && f.fecha ? new Date(f.fecha).getTime() : NaN, id: Number(f && f.id) || 0,
        })).filter(e => e.num && sirve.has(e.campo) && Number.isFinite(e.t))
            .sort((a, b) => b.t - a.t || b.id - a.id);
    }

    /**
     * Desde cuándo se puede ver. Manda el primer cambio de estatus (alta o baja): antes de
     * eso sólo hay capturas sueltas y el mapa saldría igual al de ese día.
     */
    function alcance(eventos) {
        const primero = lista => (lista.length ? new Date(lista[lista.length - 1].t) : null);
        return {
            desde: primero(eventos.filter(e => e.campo === 'estatus')) || primero(eventos),
            comision: primero(eventos.filter(e => /^(?:direccion|subdireccion|gerencia|coordinacion)_comisionado$/.test(e.campo))),
            titulares: primero(eventos.filter(e => e.campo === CAMPO_TITULAR)),
        };
    }

    /**
     * Las personas como estaban en el momento t. No toca las filas que recibe.
     * o: { get(r, clave), columna(clave) }
     */
    function filasEn(filas, eventos, t, o) {
        const porNum = new Map();
        eventos.forEach(e => {
            if (e.t <= t || e.campo === CAMPO_TITULAR) return;
            if (!porNum.has(e.num)) porNum.set(e.num, []);
            porNum.get(e.num).push(e);
        });
        const conEstatus = new Set(eventos.filter(e => e.campo === 'estatus').map(e => e.num));
        const salida = [];
        (filas || []).forEach(r => {
            const num = txt(o.get(r, 'num'));
            const c = Object.assign({}, r);
            const poner = (campo, v) => { const col = o.columna(campo); if (col) c[col] = v; };
            (porNum.get(num) || []).forEach(e => poner(e.campo, e.antes));

            const vacante = /^(?:plaza )?vacante/.test(nrm(o.get(c, 'nombre')));
            // Quien entró después de ese día todavía no estaba.
            const alta = num && !vacante ? leerFecha(o.get(r, 'fecha_ingreso')) : null;
            if (alta && alta.getTime() > t) return;

            // Una baja con fecha vale por su fecha, no por el día en que se capturó.
            if (nrm(o.get(r, 'estatus')) === 'baja') {
                const baja = leerFecha(o.get(r, 'fecha_baja'));
                if (baja) {
                    const yaBaja = baja.getTime() <= t;
                    poner('estatus', yaBaja ? 'Baja' : 'Activo');
                    poner('fecha_baja', yaBaja ? o.get(r, 'fecha_baja') : null);
                } else if (!conEstatus.has(num)) poner('estatus', 'Baja');   // no se sabe cuándo: no se inventa
                else if (nrm(o.get(c, 'estatus')) !== 'baja') poner('fecha_baja', null);
            } else if (nrm(o.get(c, 'estatus')) !== 'baja') poner('fecha_baja', null);
            salida.push(c);
        });
        return salida;
    }

    /**
     * Quién encabezaba cada área (los fijados a mano). El historial guarda el nombre del
     * área, no su clave. Que alguien «se haya fijado» no prueba que antes no hubiera nadie:
     * esa tabla nació en diciembre de 2026, así que sólo se regresa lo que sí se sabe.
     */
    function titularesEn(titulares, eventos, t, modelo) {
        const m = new Map(titulares || []);
        const porNombre = new Map();
        if (modelo) modelo.nodos.forEach(n => [n.nombre, n.nombreCapturado].filter(Boolean).forEach(x => {
            const k = nrm(x);
            porNombre.set(k, porNombre.has(k) && porNombre.get(k) !== n.clave ? null : n.clave);
        }));
        const clave = v => porNombre.get(nrm(String(v == null ? '' : v).replace(/\s*\(también a cargo\)\s*$/i, ''))) || null;
        eventos.forEach(e => {
            if (e.campo !== CAMPO_TITULAR || e.t <= t) return;
            const era = clave(e.antes);
            const fue = clave(e.despues);
            if (era) m.set(era, e.num);
            else if (fue && m.get(fue) === e.num && !(titulares && titulares.has(fue))) m.delete(fue);
        });
        return m;
    }

    /** Las áreas agregadas a mano después de ese momento no salen, salvo que ya tuvieran gente. */
    function areasEn(filas, t) {
        return (filas || []).filter(f => !(f && f.accion === 'agregar' && f.actualizado_en && new Date(f.actualizado_en).getTime() > t));
    }

    /** Días con movimiento → cuántas personas. Para la gráfica de la barra y los saltos. */
    function diasConCambios(eventos, filas, o, desde, hasta) {
        const dias = new Map();
        const suma = (d, num) => {
            if (!d || d < inicioDia(desde) || d > finDia(hasta)) return;
            const k = llaveDia(d);
            if (!dias.has(k)) dias.set(k, new Set());
            dias.get(k).add(num);
        };
        const bajas = new Set();
        (filas || []).forEach(r => {
            const num = txt(o.get(r, 'num'));
            if (!num) return;
            suma(leerFecha(o.get(r, 'fecha_ingreso')), num);
            if (nrm(o.get(r, 'estatus')) === 'baja') {
                const b = leerFecha(o.get(r, 'fecha_baja'));
                if (b) { bajas.add(num); suma(b, num); }
            }
        });
        eventos.forEach(e => {
            if (e.campo === 'fecha_baja' || (e.campo === 'estatus' && bajas.has(e.num))) return;
            if (nrm(e.antes) === nrm(e.despues)) return;
            suma(new Date(e.t), e.num);
        });
        return new Map([...dias.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, s]) => [k, s.size]));
    }

    /** Qué cambió entre dos mapas (a = antes, b = después). */
    function diferencias(a, b) {
        const de = m => new Map(m.personas.filter(p => p.num).map(p => [p.num, p]));
        const pa = de(a);
        const pb = de(b);
        const d = { llegaron: [], salieron: [], movidos: [], puestos: [], titulares: [], areasNuevas: [], areasQuitadas: [], areasMovidas: [], areas: new Map() };
        const area = k => {
            if (!d.areas.has(k)) {
                const na = a.nodos.get(k), nb = b.nodos.get(k);
                d.areas.set(k, { clave: k, nombre: (nb || na || {}).nombre || 'Sin área', antes: na ? na.personas.length : 0, despues: nb ? nb.personas.length : 0, titular: null });
            }
            return d.areas.get(k);
        };
        pb.forEach((p, num) => {
            const x = pa.get(num);
            if (!x) { d.llegaron.push({ p, a: p.clave }); area(p.clave); return; }
            if (x.clave !== p.clave) { d.movidos.push({ p, antes: x, de: x.clave, a: p.clave }); area(x.clave); area(p.clave); }
            if (nrm(x.puesto) !== nrm(p.puesto) || nrm(x.nivel) !== nrm(p.nivel)) d.puestos.push({ p, antes: x });
        });
        pa.forEach((p, num) => { if (!pb.has(num)) { d.salieron.push({ p, de: p.clave }); area(p.clave); } });
        const quien = n => (n && n.titular ? n.titular.persona : null);
        b.nodos.forEach((n, k) => {
            const x = a.nodos.get(k);
            if (!x) { d.areasNuevas.push(n); if (n.personas.length) area(k); return; }
            const ta = quien(x), tb = quien(n);
            if ((ta ? ta.num || ta.nombre : '') !== (tb ? tb.num || tb.nombre : '')) {
                const t = { clave: k, nombre: n.nombre, antes: ta, despues: tb };
                d.titulares.push(t);
                area(k).titular = t;
            }
            if ((x.padre ? x.padre.clave : '') !== (n.padre ? n.padre.clave : '')) d.areasMovidas.push({ n, de: x.padre, a: n.padre });
        });
        a.nodos.forEach((n, k) => { if (!b.nodos.has(k)) d.areasQuitadas.push(n); });
        d.personas = new Set([].concat(d.llegaron, d.salieron, d.movidos, d.puestos).map(x => x.p.num)).size;
        d.hay = Boolean(d.personas || d.titulares.length || d.areasNuevas.length || d.areasQuitadas.length || d.areasMovidas.length);
        return d;
    }

    /** Lo que habría que resolver después de un ensayo. */
    function efectos(a, b) {
        const sinTitular = [], sinGente = [];
        b.nodos.forEach((n, k) => {
            const x = a.nodos.get(k);
            if (!x) return;
            if (x.titular && !n.titular) sinTitular.push(n);
            if (x.personas.length && !n.personas.length) sinGente.push(n);
        });
        return { sinTitular, sinGente, antes: a.personas.length, despues: b.personas.length };
    }

    /** El ensayo en texto, para pegarlo en un correo o un mensaje. */
    function textoEnsayo(d, e, nombreDe) {
        const l = ['ENSAYO DEL ORGANIGRAMA (no está aplicado)', ''];
        const grupo = (t, lista, f) => { if (lista.length) { l.push(t + ' (' + lista.length + ')'); lista.forEach(x => l.push('• ' + f(x))); l.push(''); } };
        grupo('Cambian de área', d.movidos, x => x.p.nombre + ': ' + nombreDe(x.de, 'a') + ' → ' + nombreDe(x.a, 'b'));
        grupo('Cambian de puesto', d.puestos, x => x.p.nombre + ': ' + (x.antes.puesto || 'sin puesto') + ' → ' + (x.p.puesto || 'sin puesto'));
        grupo('Se van', d.salieron, x => x.p.nombre + ' (' + nombreDe(x.de, 'a') + ')');
        grupo('Llegan', d.llegaron, x => x.p.nombre + ' (' + nombreDe(x.a, 'b') + ')');
        grupo('Cambia quién encabeza', d.titulares, x => x.nombre + ': ' + (x.antes ? x.antes.nombre : 'sin titular') + ' → ' + (x.despues ? x.despues.nombre : 'sin titular'));
        grupo('Áreas que dependen de otra', d.areasMovidas, x => x.n.nombre + ': ' + (x.de ? x.de.nombre : '—') + ' → ' + (x.a ? x.a.nombre : '—'));
        grupo('Áreas nuevas', d.areasNuevas, n => n.nombre);
        grupo('Áreas que desaparecen', d.areasQuitadas, n => n.nombre);
        grupo('Se quedarían sin titular', e.sinTitular, n => n.nombre);
        grupo('Se quedarían sin gente', e.sinGente, n => n.nombre);
        l.push('Personas: ' + e.antes + ' hoy · ' + e.despues + ' en el ensayo');
        return l.join('\n');
    }

    /**
     * El cliente de mentiras del ensayo: contesta lo que pide el organigrama desde la copia
     * en memoria y dice que sí a lo que se «guarda». No conoce la base ni puede llegar a ella.
     */
    function clienteDeEnsayo(st, get) {
        const limpio = c => String(c).replace(/^"|"$/g, '');
        const datos = tabla => {
            if (tabla === 'colab_organigrama_titulares') return [...st.titulares].map(([area, num_empleado]) => ({ area, num_empleado }));
            if (tabla === 'colab_organigrama_areas') return st.areasFilas.map(f => Object.assign({}, f));
            if (tabla === 'agenda_2026') return st.filas;
            return [];
        };
        return {
            from(tabla) {
                const filtros = [];
                let puesto = null;
                const q = {
                    select: () => q, limit: () => q, order: () => q, range: () => q,
                    eq: (c, v) => { filtros.push(r => String(r[limpio(c)]) === String(v)); return q; },
                    in: (c, vs) => { const s = new Set((vs || []).map(String)); filtros.push(r => s.has(String(r[limpio(c)]))); return q; },
                    upsert: v => { puesto = [].concat(v); return q; },
                    insert: v => { puesto = [].concat(v); return q; },
                    update: v => { puesto = [].concat(v); return q; },
                    delete: () => { puesto = [{}]; return q; },
                    then: (ok, mal) => Promise.resolve({
                        data: puesto ? puesto.map(x => Object.assign({}, x)) : datos(tabla).filter(r => filtros.every(f => f(r))).map(r => Object.assign({}, r)),
                        error: null,
                    }).then(ok, mal),
                };
                return q;
            },
        };
    }

    /* ======================= Pantalla ======================= */

    const CSS = `
.ogt-btn{border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12);color:#fff;border-radius:999px;height:2rem;padding:0 .8rem;font-size:.82rem;font-weight:700;white-space:nowrap}
.ogt-btn:hover{background:rgba(255,255,255,.22)}
.ogt-btn.on{background:#f0cf8a;color:#3b2a05;border-color:#f0cf8a}
.og-esp #og-colores,.og-esp #og-ayuda,.og-esp .og-hint{display:none}
.og-esp .og-toast{bottom:6.2rem}
.og-esp.og-tiempo-si .og-toast{bottom:9rem}
/* Con dos botones más, la barra ya casi siempre ocupa dos renglones: la tacha se queda arriba a la derecha. */
#colabOrgModal .og-barra{position:relative;padding-right:3.2rem}
#colabOrgModal .og-barra>.btn-close{position:absolute;right:1rem;top:1rem;margin:0}
.ogt{position:relative;z-index:6;flex:none;background:#0d2152;color:#fff;border-top:3px solid #f0cf8a;padding:.55rem 1rem .6rem;box-shadow:0 -10px 28px rgba(13,33,82,.22)}
.ogt[hidden]{display:none}
.ogt-ens{background:#0f4c4a}
.ogt-f1{display:flex;align-items:center;gap:.5rem .9rem;flex-wrap:wrap}
.ogt-mandos{display:flex;align-items:center;gap:.35rem}
.ogt-mandos button{width:2.35rem;height:2.35rem;border-radius:50%;border:0;background:rgba(255,255,255,.14);color:#fff;font-size:.85rem}
.ogt-mandos button:hover:not(:disabled){background:rgba(255,255,255,.28)}
.ogt-mandos button:disabled{opacity:.35}
.ogt-mandos .ogt-play{background:#f0cf8a;color:#3b2a05;width:2.7rem;height:2.7rem;font-size:1rem}
.ogt-mandos .ogt-play:hover:not(:disabled){background:#f6dca5}
.ogt-fecha{min-width:12.5rem;line-height:1.15}
.ogt-fecha b{display:block;font-size:1.12rem;font-weight:800;letter-spacing:.01em}
.ogt-fecha small{font-size:.75rem;color:#c4d6f5}
.ogt-ens .ogt-fecha small{color:#bfe3df}
.ogt-chips{display:flex;gap:.4rem;flex-wrap:wrap;flex:1;min-width:0;align-items:center}
.ogt-chips>span{font-size:.75rem;color:#c4d6f5}
.ogt-ens .ogt-chips>span{color:#d7efec}
.ogt-chip{border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.08);color:#fff;border-radius:.7rem;padding:.22rem .65rem;font-size:.78rem;font-weight:600;display:inline-flex;align-items:baseline;gap:.35rem}
.ogt-chip b{font-size:.98rem;font-weight:800}
.ogt-chip:hover,.ogt-chip.on{background:rgba(240,207,138,.24);border-color:#f0cf8a}
.ogt-chip.ogt-ojo{border-color:#f6b26b;background:rgba(246,178,107,.2)}
.ogt-der{display:flex;gap:.4rem;align-items:center;flex-wrap:wrap}
.ogt-der button,.ogt-sw{border:1px solid rgba(255,255,255,.3);background:transparent;color:#fff;border-radius:999px;font-size:.78rem;font-weight:700;padding:.34rem .8rem;white-space:nowrap}
.ogt-der button:hover:not(:disabled){background:rgba(255,255,255,.16)}
.ogt-der button:disabled{opacity:.4}
.ogt-der .ogt-salir{background:#f0cf8a;border-color:#f0cf8a;color:#3b2a05}
.ogt-der .ogt-salir:hover{background:#f6dca5}
.ogt-der.ogt-fin{flex:none}
.ogt-der .on{background:rgba(240,207,138,.24);border-color:#f0cf8a}
.ogt-linea{position:relative;margin:.5rem .55rem 0;height:3.15rem}
.ogt-barras{position:absolute;left:0;right:0;top:0;height:1.3rem}
.ogt-barras i{position:absolute;bottom:0;width:3px;margin-left:-1.5px;border-radius:2px 2px 0 0;background:#7fa7e0}
.ogt-barras i.ya{background:#f0cf8a}
.ogt-linea input[type=range]{position:absolute;left:-.55rem;right:-.55rem;width:calc(100% + 1.1rem);top:1.12rem;height:1.1rem;margin:0;background:transparent;-webkit-appearance:none;appearance:none;cursor:pointer}
.ogt-linea input[type=range]::-webkit-slider-runnable-track{height:5px;border-radius:99px;background:linear-gradient(90deg,#f0cf8a var(--p,100%),rgba(255,255,255,.3) var(--p,100%))}
.ogt-linea input[type=range]::-moz-range-track{height:5px;border-radius:99px;background:linear-gradient(90deg,#f0cf8a var(--p,100%),rgba(255,255,255,.3) var(--p,100%))}
.ogt-linea input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:1.1rem;height:1.1rem;margin-top:-6.5px;border-radius:50%;background:#fff;border:4px solid #f0cf8a;box-shadow:0 2px 8px rgba(0,0,0,.4)}
.ogt-linea input[type=range]::-moz-range-thumb{width:.7rem;height:.7rem;border-radius:50%;background:#fff;border:4px solid #f0cf8a;box-shadow:0 2px 8px rgba(0,0,0,.4)}
.ogt-linea input[type=range]:focus-visible{outline:2px solid #f0cf8a;outline-offset:3px;border-radius:99px}
.ogt-meses{position:absolute;left:0;right:0;top:2.15rem}
.ogt-meses button{position:absolute;transform:translateX(-50%);border:0;background:none;color:#c4d6f5;font-size:.74rem;font-weight:700;padding:.1rem .4rem;border-radius:.4rem;white-space:nowrap}
.ogt-meses button:first-child{transform:translateX(-.55rem)}
.ogt-meses button:last-child{transform:translateX(calc(-100% + .55rem))}
.ogt-meses button:hover{background:rgba(255,255,255,.16);color:#fff}
.ogt-meses button.on{color:#f0cf8a}
.ogt-lista{position:absolute;right:1rem;bottom:calc(100% + .7rem);width:min(430px,calc(100% - 2rem));max-height:min(62vh,540px);display:flex;flex-direction:column;background:#fff;color:#1e293b;border-radius:1rem;box-shadow:0 24px 60px -12px rgba(0,0,0,.45);overflow:hidden}
.ogt-lista[hidden]{display:none}
.ogt-l-cab{display:flex;align-items:center;gap:.5rem;padding:.7rem .9rem .5rem;border-bottom:1px solid #e2e8f0}
.ogt-l-cab h6{margin:0;font-weight:800;color:#0d2152;font-size:.95rem;flex:1}
.ogt-l-cab button{border:0;background:#eef2f8;width:1.9rem;height:1.9rem;border-radius:50%;color:#475569}
.ogt-tabs{display:flex;gap:.35rem;flex-wrap:wrap;padding:.5rem .9rem;border-bottom:1px solid #e2e8f0;background:#f8fafc}
.ogt-tabs button{border:1px solid #d6deea;background:#fff;color:#334155;border-radius:999px;font-size:.75rem;font-weight:700;padding:.2rem .65rem}
.ogt-tabs button.on{background:#0d2152;border-color:#0d2152;color:#fff}
.ogt-l-cu{overflow:auto;padding:.35rem .5rem .7rem}
.ogt-it{display:flex;gap:.6rem;align-items:center;width:100%;text-align:left;border:0;background:none;border-radius:.6rem;padding:.45rem .5rem;font-size:.82rem;color:#1e293b}
button.ogt-it:hover,button.ogt-it:focus-visible{background:#eef4ff;outline:0}
.ogt-it>i{width:1.7rem;height:1.7rem;flex:none;border-radius:50%;display:grid;place-items:center;font-size:.72rem;background:color-mix(in srgb,var(--c) 14%,#fff);color:var(--c)}
.ogt-it span{min-width:0;flex:1}
.ogt-it b{display:block;font-weight:700;line-height:1.25}
.ogt-it small{display:block;color:#64748b;font-size:.75rem;line-height:1.35}
.ogt-it small em{font-style:normal;color:#0d2152;font-weight:700}
.ogt-it .ogt-x{border:1px solid #d6deea;background:#fff;color:#0f4c4a;border-radius:999px;font-size:.72rem;font-weight:700;padding:.2rem .6rem;flex:none}
.ogt-it .ogt-x:hover{background:#e8f5f3}
.ogt-vacio{padding:1.1rem .8rem;color:#64748b;font-size:.83rem;margin:0}
.ogt-sec{font-size:.7rem;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:#64748b;padding:.55rem .5rem .15rem}
.og-t .ogt-marca{position:absolute;left:34px;bottom:-9px;z-index:3;background:#f0cf8a;color:#3b2a05;border-radius:999px;font-size:.62rem;font-weight:800;padding:.05rem .5rem;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,.25);pointer-events:none}
.og-t.ogt-cambio>.og-caja{box-shadow:0 0 0 3px #f0cf8a,0 3px 10px rgba(0,0,0,.18)}
.ogt-dlg-c{display:grid;gap:.6rem;margin-top:.6rem}
.ogt-dlg-c label{font-size:.75rem;font-weight:700;color:#475569;display:block}
.ogt-dlg-c input{margin-top:.2rem}
@media (min-width:821px){.og-cuerpo-modal:has(>.og-panel:not([hidden]))+.ogt .ogt-lista{right:calc(360px + 1rem)}}
@media (max-width:820px){
  .ogt{padding:.5rem .7rem .55rem}
  .ogt-btn span{display:none}
  /* En el teléfono, el espacio es para el mapa: arriba queda sólo buscar, acercar y los dos modos. */
  .og-esp .og-modos,.og-esp .og-sin,.og-esp .og-agregar-btn,.og-esp .og-equipos{display:none!important}
  .og-esp .og-panel{max-height:48%}
  .ogt-largo{display:none}
  .ogt-fecha{min-width:0;flex:1}
  .ogt-fecha b{font-size:1rem}
  .ogt-f1{gap:.45rem .6rem}
  .ogt-chips{order:3;flex:1 1 100%;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;padding-bottom:2px}
  .ogt-chips>span{display:none}
  .ogt-chips::-webkit-scrollbar{display:none}
  .ogt-chip{flex:none}
  .ogt-der{order:4;flex:1 1 100%;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}
  .ogt-der button{flex:none}
  .ogt-tiempo .ogt-der{order:2;flex:none}
  .ogt-ens .ogt-fecha{order:1}
  .ogt-ens .ogt-der.ogt-fin{order:2;flex:none}
  .ogt-tiempo .ogt-der .ogt-opc{display:none}
  .ogt-lista{left:.5rem;right:.5rem;width:auto;max-height:52vh}
  .ogt-meses button{font-size:.68rem;padding:.1rem .2rem}
}
@media print{.ogt{display:none!important}}`;

    function crear(pu) {
        const st = pu.st;
        const $ = id => root.document.getElementById(id);
        const corto = s => pu.abreviar(s || '');
        let modo = null;            // null · 'tiempo' · 'ensayo'
        let real = null;            // lo de verdad, guardado mientras se está en otro modo
        let hoy = null;             // el mapa de hoy, para comparar
        let eventos = null;
        let lim = null;             // { desde, hasta, comision }
        let dias = new Map();
        let fecha = null;
        let dif = null;
        let marcar = true;
        let pestana = null;
        let tocando = null;
        let pila = [];
        let remoto = false;
        let ocupado = false;

        function estilos() {
            if ($('ogt-css')) return;
            const s = root.document.createElement('style');
            s.id = 'ogt-css';
            s.textContent = CSS;
            root.document.head.appendChild(s);
        }

        const el = () => $('colabOrgModal');
        const caja = () => $('ogt');

        /* ---------- Entrar y salir ---------- */

        async function tomarReal() {
            try { await st.cola; } catch (_) { /* nada */ }
            real = { ctx: st.ctx, filas: st.filas, titulares: st.titulares, areasFilas: st.areasFilas };
            hoy = st.modelo;
            remoto = false;
        }

        function vestir() {
            el().classList.toggle('og-esp', Boolean(modo));
            el().classList.toggle('og-tiempo-si', modo === 'tiempo');
            const bt = $('ogt-tiempo'), be = $('ogt-ensayo');
            if (bt) { bt.classList.toggle('on', modo === 'tiempo'); bt.setAttribute('aria-pressed', String(modo === 'tiempo')); }
            if (be) { be.classList.toggle('on', modo === 'ensayo'); be.setAttribute('aria-pressed', String(modo === 'ensayo')); }
            const c = caja();
            if (c) { c.hidden = !modo; c.className = 'ogt ' + (modo === 'ensayo' ? 'ogt-ens' : 'ogt-tiempo'); if (!modo) c.innerHTML = ''; }
        }

        /** Regresa a lo de verdad. callado: se cerró el organigrama, no hay nada que pintar. */
        async function volver(callado) {
            if (!modo) return;
            clearInterval(tocando); tocando = null;
            const r = real;
            const hubo = remoto;
            modo = null; st.modoEsp = null; st.hoy = null; real = null; pila = []; dif = null; pestana = null; remoto = false;
            st.ctx = r.ctx; st.filas = r.filas; st.titulares = r.titulares; st.areasFilas = r.areasFilas;
            pu.terminarColocar();
            vestir();
            hoy = null;
            if (callado) return;
            quieto(() => pu.reconstruir());
            // Mientras tanto alguien guardó algo de verdad: se vuelve a leer.
            if (hubo) { try { await pu.recargar(true); } catch (_) { /* se queda lo que había */ } }
        }

        /** Cambia el mapa sin que la Dirección se mueva de donde se está viendo. */
        function quieto(fn) {
            const t0 = root.document.querySelector('#og-lienzo .og-n-direccion');
            const a = t0 ? t0.getBoundingClientRect() : null;
            fn();
            const t1 = root.document.querySelector('#og-lienzo .og-n-direccion');
            if (!a || !t1) return;
            const b = t1.getBoundingClientRect();
            st.tx += a.left - b.left;
            st.ty += a.top - b.top;
            pu.limitar();
            pu.aplicarVista();
        }

        const ensayado = () => modo === 'ensayo' && pila.length > 1;

        async function confirmarSalida() {
            if (!ensayado()) return true;
            const r = await pu.dialogo('<h6>¿Terminar el ensayo?</h6><p>Lo que moviste aquí se borra y vuelves al organigrama de verdad. '
                + 'Si quieres conservarlo, antes descárgalo o copia la lista.</p>',
                [{ txt: 'Seguir ensayando', valor: null }, { txt: 'Terminar', clase: 'og-b-pri', valor: 'si' }]);
            return r === 'si';
        }

        async function cambiarModo(cual) {
            if (ocupado || !st.modelo) return;
            ocupado = true;
            try {
                if (modo) {
                    const era = modo;
                    if (!(await confirmarSalida())) return;
                    await volver(false);
                    if (era === cual) return;
                }
                if (cual === 'tiempo') await entrarTiempo(); else await entrarEnsayo();
            } finally { ocupado = false; }
        }

        /* ---------- Máquina del tiempo ---------- */

        async function leerHistorial() {
            const sb = await st.ctx.cliente();
            if (!sb) throw new Error('sin conexión con la base');
            const filas = [];
            for (let de = 0; de < 40000; de += 1000) {
                const { data, error } = await sb.from(TABLA_HISTORIAL).select('id,num_empleado,campo,valor_anterior,valor_nuevo,fecha')
                    .in('campo', CAMPOS.concat(CAMPO_TITULAR)).order('id', { ascending: true }).range(de, de + 999);
                if (error) throw error;
                filas.push(...(data || []));
                if (!data || data.length < 1000) break;
            }
            return prepararHistorial(filas);
        }

        async function entrarTiempo() {
            pu.aviso('Leyendo el historial…', false, true);
            try { eventos = await leerHistorial(); } catch (err) { pu.aviso('No se pudo leer el historial: ' + pu.mensaje(err), true); return; }
            const a = alcance(eventos);
            const ahora = inicioDia(new Date());
            if (!a.desde || entreDias(a.desde, ahora) < 1) { pu.aviso('Todavía no hay historial de movimientos para ver meses pasados.', true); return; }
            pu.quitarAviso();
            await tomarReal();
            lim = { desde: inicioDia(a.desde), hasta: ahora, comision: a.comision };
            dias = diasConCambios(eventos, real.filas, real.ctx, lim.desde, lim.hasta);
            modo = 'tiempo'; st.modoEsp = 'tiempo';
            st.ctx = Object.assign({}, real.ctx, { puedeEditar: false, verFicha: null });
            pu.terminarColocar();
            vestir();
            // Se empieza un mes atrás: en «hoy» no se vería nada distinto.
            const d = new Date(ahora.getFullYear(), ahora.getMonth() - 1, ahora.getDate());
            pintarTiempo();
            irAFecha(d < lim.desde ? lim.desde : d);
        }

        function modeloEn(d) {
            const t = finDia(d).getTime();
            const filas = filasEn(real.filas, eventos, t, real.ctx);
            return {
                filas, titulares: titularesEn(real.titulares, eventos, t, hoy), areasFilas: areasEn(real.areasFilas, t), hoy: finDia(d),
            };
        }

        const esHoy = () => modo === 'tiempo' && entreDias(fecha, lim.hasta) <= 0;

        function irAFecha(d) {
            if (modo !== 'tiempo') return;
            fecha = d < lim.desde ? lim.desde : d > lim.hasta ? lim.hasta : inicioDia(d);
            if (esHoy()) { st.filas = real.filas; st.titulares = real.titulares; st.areasFilas = real.areasFilas; st.hoy = null; } else Object.assign(st, modeloEn(fecha));
            quieto(() => pu.reconstruir());
        }

        function pintarTiempo() {
            const total = Math.max(1, entreDias(lim.desde, lim.hasta));
            const en = d => (entreDias(lim.desde, d) / total) * 100;
            const mayor = Math.max(1, ...dias.values());
            const meses = [{ d: lim.desde, t: lim.desde.getDate() + ' ' + MESES[lim.desde.getMonth()].slice(0, 3) }];
            for (let m = new Date(lim.desde.getFullYear(), lim.desde.getMonth() + 1, 1); m < lim.hasta; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
                if (en(m) > 5 && en(m) < 94) meses.push({ d: m, t: MESES[m.getMonth()].slice(0, 3) + (m.getMonth() === 0 ? ' ' + m.getFullYear() : '') });
            }
            meses.push({ d: lim.hasta, t: 'Hoy' });
            caja().innerHTML = '<div class="ogt-lista" id="ogt-lista" hidden></div>'
                + '<div class="ogt-f1"><div class="ogt-mandos">'
                + '<button type="button" data-ogt="antes" title="El cambio anterior" aria-label="Ir al cambio anterior"><i class="fas fa-backward-step" aria-hidden="true"></i></button>'
                + '<button type="button" class="ogt-play" data-ogt="play" title="Ver pasar el tiempo" aria-label="Ver pasar el tiempo"><i class="fas fa-play" aria-hidden="true"></i></button>'
                + '<button type="button" data-ogt="despues" title="El cambio siguiente" aria-label="Ir al cambio siguiente"><i class="fas fa-forward-step" aria-hidden="true"></i></button></div>'
                + '<div class="ogt-fecha" aria-live="polite"><b id="ogt-dia"></b><small id="ogt-hace"></small></div>'
                + '<div class="ogt-chips" id="ogt-chips"></div>'
                + '<div class="ogt-der"><button type="button" class="ogt-opc" data-ogt="marcar" title="Señalar en el mapa las áreas que cambiaron"><i class="fas fa-highlighter me-1" aria-hidden="true"></i>Marcar</button>'
                + '<button type="button" class="ogt-opc" data-ogt="exacto" title="Qué tan exacto es"><i class="fas fa-circle-info" aria-hidden="true"></i></button>'
                + '<button type="button" class="ogt-salir" data-ogt="salir">Volver a hoy</button></div></div>'
                + '<div class="ogt-linea"><div class="ogt-barras" aria-hidden="true">'
                + [...dias.entries()].map(([k, n]) => '<i data-dia="' + k + '" style="left:' + en(deLlave(k)).toFixed(2) + '%;height:' + Math.max(14, Math.round((Math.sqrt(n) / Math.sqrt(mayor)) * 100)) + '%"></i>').join('')
                + '</div><input type="range" id="ogt-rango" min="0" max="' + total + '" step="1" value="' + total + '" aria-label="Día que se ve en el organigrama">'
                + '<div class="ogt-meses">' + meses.map(m => '<button type="button" data-ogt="mes" data-dia="' + llaveDia(m.d) + '" style="left:' + en(m.d).toFixed(2) + '%">' + m.t + '</button>').join('') + '</div></div>';
            const r = $('ogt-rango');
            let t = null;
            r.addEventListener('input', () => {
                pausa();
                const d = masDias(lim.desde, Number(r.value));
                rotular(d);
                clearTimeout(t);
                t = setTimeout(() => irAFecha(d), 90);
            });
        }

        function rotular(d) {
            const total = Math.max(1, entreDias(lim.desde, lim.hasta));
            const n = entreDias(lim.desde, d);
            const r = $('ogt-rango');
            if (!r) return;
            if (Number(r.value) !== n) r.value = n;
            r.style.setProperty('--p', (n / total) * 100 + '%');
            r.setAttribute('aria-valuetext', fechaLarga(d));
            $('ogt-dia').innerHTML = entreDias(d, lim.hasta) <= 0 ? 'Hoy'
                : d.getDate() + '<span class="ogt-largo"> de</span> ' + MESES[d.getMonth()].slice(0, 3) + '<span class="ogt-largo">' + MESES[d.getMonth()].slice(3) + ' de</span> ' + d.getFullYear();
            const f = entreDias(d, lim.hasta);
            const pers = dias.get(llaveDia(d));
            const hace = f <= 0 ? fechaLarga(lim.hasta) : f === 1 ? 'ayer' : f < 31 ? 'hace ' + f + ' días' : 'hace ' + (Math.round(f / 30.4) === 1 ? 'un mes' : Math.round(f / 30.4) + ' meses');
            $('ogt-hace').innerHTML = hace + (pers ? '<span class="ogt-largo"> · ese día: ' + pers + (pers === 1 ? ' persona' : ' personas') + ' con cambios</span>' : '');
            const k = llaveDia(d);
            caja().querySelectorAll('.ogt-barras i').forEach(x => x.classList.toggle('ya', x.dataset.dia <= k));
            caja().querySelectorAll('.ogt-meses button').forEach(x => x.classList.toggle('on', x.dataset.dia === k));
            caja().querySelector('[data-ogt="antes"]').disabled = n <= 0;
            caja().querySelector('[data-ogt="despues"]').disabled = n >= total;
        }

        function saltar(hacia) {
            const k = llaveDia(fecha);
            const lista = [...dias.keys()];
            const sig = hacia > 0 ? lista.find(x => x > k) : lista.filter(x => x < k).pop();
            irAFecha(sig ? deLlave(sig) : hacia > 0 ? lim.hasta : lim.desde);
        }

        function pausa() {
            clearInterval(tocando); tocando = null;
            const b = caja() && caja().querySelector('.ogt-play');
            if (b) { b.innerHTML = '<i class="fas fa-play" aria-hidden="true"></i>'; b.setAttribute('aria-label', 'Ver pasar el tiempo'); b.title = 'Ver pasar el tiempo'; }
        }

        /** Recorre los días con cambios hasta hoy; si son muchos, los salta para durar unos 25 segundos. */
        function tocar() {
            if (tocando) { pausa(); return; }
            cerrarLista();
            if (esHoy()) irAFecha(lim.desde);
            const b = caja().querySelector('.ogt-play');
            b.innerHTML = '<i class="fas fa-pause" aria-hidden="true"></i>';
            b.setAttribute('aria-label', 'Pausar'); b.title = 'Pausar';
            const lista = [...dias.keys()].filter(x => x > llaveDia(fecha));
            const paso = Math.max(1, Math.ceil(lista.length / 30));
            const cuadros = lista.filter((x, i) => i % paso === paso - 1).map(deLlave);
            if (!cuadros.length || entreDias(cuadros[cuadros.length - 1], lim.hasta) > 0) cuadros.push(lim.hasta);
            tocando = setInterval(() => {
                const d = cuadros.shift();
                if (!d || modo !== 'tiempo') { pausa(); return; }
                irAFecha(d);
                if (!cuadros.length) pausa();
            }, 850);
        }

        function explicarExactitud() {
            const com = lim.comision && lim.comision > lim.desde ? '<li>El área de comisión se guarda en el historial desde el <b>' + fechaLarga(lim.comision) + '</b>. Antes de esa fecha se usa la más antigua que se conoce.</li>' : '';
            const sinFecha = real.filas.filter(r => nrm(real.ctx.get(r, 'estatus')) === 'baja' && !leerFecha(real.ctx.get(r, 'fecha_baja')) && !eventos.some(e => e.campo === 'estatus' && e.num === txt(real.ctx.get(r, 'num')))).length;
            pu.dialogo('<h6>Qué tan exacto es</h6><p>Se parte de lo de hoy y se deshacen los cambios que guardó el historial de Colaboradores. Cada día se ve <b>como terminó</b>.</p>'
                + '<ul style="font-size:.84rem;color:#334155;padding-left:1.1rem;margin:.5rem 0 0">'
                + '<li>El historial de movimientos empieza el <b>' + fechaLarga(lim.desde) + '</b>; antes de eso no hay registro.</li>'
                + '<li>Las altas y las bajas salen el día de su fecha, aunque se hayan capturado después.</li>' + com
                + (sinFecha ? '<li><b>' + sinFecha + '</b> bajas no tienen fecha ni registro de cuándo fueron: no se muestran en ningún día.</li>' : '')
                + '<li>De quién depende cada área es como está acomodado hoy: de eso no se guarda historia, ni de las vacantes.</li></ul>',
                [{ txt: 'Entendido', clase: 'og-b-pri', valor: 'ok' }]);
        }

        /* ---------- ¿Qué pasa si…? ---------- */

        const copia = e => ({ filas: e.filas.map(r => Object.assign({}, r)), titulares: new Map(e.titulares), areasFilas: e.areasFilas.map(f => Object.assign({}, f)) });

        function firma() {
            const cols = CAMPOS.map(k => real.ctx.columna(k)).filter(Boolean);
            return JSON.stringify([
                st.filas.map(r => cols.map(c => r[c])), [...st.titulares].sort(),
                st.areasFilas.map(f => [f.clave, f.accion, f.ruta, Boolean(f.unir)]).sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1)),
            ]);
        }

        async function entrarEnsayo() {
            await tomarReal();
            modo = 'ensayo'; st.modoEsp = 'ensayo';
            Object.assign(st, copia(real));
            st.ctx = Object.assign({}, real.ctx, {
                puedeEditar: true, verFicha: null,
                cliente: async () => falso, guardar: async () => {}, historial: async () => {},
            });
            const falso = clienteDeEnsayo(st, real.ctx.get);
            st.areasOk = true; st.titularesOk = true;
            pila = [];
            vestir();
            pu.terminarColocar();
            quieto(() => pu.reconstruir());
            pu.aviso('Ensayo: mueve lo que quieras. Nada se guarda.');
        }

        function pintarEnsayo() {
            const d = dif;
            const e = efectos(hoy, st.modelo);
            const mov = d.movidos.length + d.puestos.length + d.salieron.length + d.llegaron.length + d.titulares.length + d.areasMovidas.length + d.areasNuevas.length + d.areasQuitadas.length;
            const abierta = pestana;
            const chip = (k, n, t, ojo) => '<button type="button" class="ogt-chip' + (ojo && n ? ' ogt-ojo' : '') + (abierta === k ? ' on' : '') + '" data-ogt="lista" data-k="' + k + '"><b>' + n + '</b>' + t + '</button>';
            caja().innerHTML = '<div class="ogt-lista" id="ogt-lista" hidden></div><div class="ogt-f1">'
                + '<div class="ogt-fecha"><b><i class="fas fa-flask me-2" style="color:#f0cf8a" aria-hidden="true"></i>¿Qué pasa si…?</b><small>Es un ensayo: nada se guarda</small></div>'
                + '<div class="ogt-chips">' + (mov
                    ? chip('mov', mov, mov === 1 ? 'cambio' : 'cambios')
                        + chip('areas', d.areas.size, d.areas.size === 1 ? 'área distinta' : 'áreas distintas')
                        + (e.sinTitular.length ? chip('efe', e.sinTitular.length, 'sin titular', true) : '')
                        + (e.sinGente.length ? chip('efe', e.sinGente.length, 'sin gente', true) : '')
                        + '<button type="button" class="ogt-chip" data-ogt="lista" data-k="areas"><b>' + e.antes + ' → ' + e.despues + '</b>personas</button>'
                    : '<span>Lleva a alguien a otra área, o toca una tarjeta y usa <i class="fas fa-flask" aria-hidden="true"></i> junto a una persona.</span>') + '</div>'
                + '<div class="ogt-der"><button type="button" data-ogt="deshacer"' + (pila.length > 1 ? '' : ' disabled') + '><i class="fas fa-rotate-left me-1" aria-hidden="true"></i>Deshacer</button>'
                + '<button type="button" data-ogt="nueva"><i class="fas fa-user-plus me-1" aria-hidden="true"></i>Persona nueva</button>'
                + '<button type="button" data-ogt="copiar"' + (mov ? '' : ' disabled') + '><i class="fas fa-copy me-1" aria-hidden="true"></i>Copiar lista</button>'
                + '</div><div class="ogt-der ogt-fin"><button type="button" class="ogt-salir" data-ogt="salir">Terminar</button></div></div>';
            if (abierta && mov) abrirLista(abierta); else pestana = null;
        }

        function deshacer() {
            if (!ensayado()) return;
            pila.pop();
            Object.assign(st, copia(pila[pila.length - 1].e));
            quieto(() => pu.reconstruir());
            pu.aviso('Se deshizo el último cambio del ensayo.');
        }

        function ponerEnFila(num, cambios) {
            st.filas.forEach(r => {
                if (txt(real.ctx.get(r, 'num')) !== num) return;
                Object.keys(cambios).forEach(k => { const c = real.ctx.columna(k); if (c) r[c] = cambios[k]; });
            });
        }

        /** Regresa a una persona a como está de verdad (o la quita, si era inventada). */
        function regresarPersona(num) {
            const r = real.filas.find(x => txt(real.ctx.get(x, 'num')) === num);
            const i = st.filas.findIndex(x => txt(real.ctx.get(x, 'num')) === num);
            if (i < 0) return;
            if (r) st.filas[i] = Object.assign({}, r); else st.filas.splice(i, 1);
            st.titulares.forEach((v, k) => { if (v === num && real.titulares.get(k) !== num) st.titulares.delete(k); });
            real.titulares.forEach((v, k) => { if (v === num) st.titulares.set(k, v); });
            quieto(() => pu.reconstruir());
        }

        async function opcionesPersona(num) {
            const p = pu.personaPorNum(num);
            if (!p) return;
            const opc = (valor, icono, t, s) => '<button type="button" class="og-opc" data-v="' + valor + '"><i class="fas ' + icono + '" aria-hidden="true"></i><span><b>' + t + '</b><small>' + s + '</small></span></button>';
            const html = '<h6>¿Qué pasa si…?</h6><p><b>' + esc(p.nombre) + '</b>' + (p.puesto ? ' · ' + esc(p.puesto) : '') + '</p>'
                + opc('mover', 'fa-right-left', 'Cambia de área', 'Después tocas el área a la que iría.')
                + opc('puesto', 'fa-arrow-up-right-dots', 'Cambia de puesto', 'Un ascenso o un puesto distinto, en su misma área.')
                + opc('baja', 'fa-user-minus', 'Se va', 'Sale del mapa: se ve qué queda sin titular o sin gente.');
            const cajaD = $('og-dialogo');
            let elegido = null;
            const leer = e => { const b = e.target.closest('[data-v]'); if (b) { elegido = b.dataset.v; const no = cajaD.querySelector('.og-dlg-bot button'); if (no) no.click(); } };
            const espera = pu.dialogo(html, [{ txt: 'Cancelar', valor: null }]);
            cajaD.addEventListener('click', leer);
            await espera;
            cajaD.removeEventListener('click', leer);
            if (elegido === 'mover') pu.empezarColocar(p);
            else if (elegido === 'puesto') dialogoPersona(p);
            else if (elegido === 'baja') {
                ponerEnFila(num, { estatus: 'Baja' });
                [...st.titulares].forEach(([k, v]) => { if (v === num) st.titulares.delete(k); });
                quieto(() => pu.reconstruir());
                pu.aviso('Ensayo: sin ' + p.nombre + '.');
            }
        }

        /** Cambiar el puesto de alguien, o inventar a una persona para ver cómo quedaría. */
        function dialogoPersona(p) {
            const c = $('og-dialogo');
            const n = !p && st.sel && st.modelo.nodos.get(st.sel);
            c.innerHTML = '<div class="og-dlg" role="dialog" aria-modal="true"><h6>' + (p ? '¿Qué pasa si cambia de puesto?' : '¿Qué pasa si llega alguien?') + '</h6>'
                + (p ? '<p><b>' + esc(p.nombre) + '</b></p>' : '<p class="og-dlg-de">' + (n ? 'Entra a <b>' + esc(n.nombre) + '</b>.' : 'Después tocas el área a la que entraría.') + '</p>')
                + '<div class="ogt-dlg-c">' + (p ? '' : '<label>Cómo se llama (o «Vacante a cubrir»)<input type="text" class="form-control" id="ogt-nom" maxlength="120" autocomplete="off" value="Persona nueva"></label>')
                + '<label>Puesto<input type="text" class="form-control" id="ogt-pue" maxlength="160" autocomplete="off" value="' + esc(p ? p.puesto : '') + '" placeholder="Por ejemplo: Coordinador de Rampa"></label>'
                + '<label>Nivel<input type="text" class="form-control" id="ogt-niv" maxlength="10" autocomplete="off" value="' + esc(p ? p.nivel : '') + '" placeholder="N4"></label></div>'
                + '<div class="og-dlg-bot"><button type="button" class="og-b-sec" data-r="no">Cancelar</button><button type="button" class="og-b-pri" data-r="ok">Ver cómo queda</button></div></div>';
            c.hidden = false;
            const cerrar = () => { c.hidden = true; c.innerHTML = ''; c.onclick = null; c.onkeydown = null; };
            const ok = () => {
                const val = id => { const x = $(id); return x ? txt(x.value) : ''; };
                const puesto = val('ogt-pue'), nivel = val('ogt-niv'), nombre = val('ogt-nom');
                cerrar();
                if (p) { ponerEnFila(p.num, { puesto, nivel }); quieto(() => pu.reconstruir()); pu.aviso('Ensayo: ' + p.nombre + ' con otro puesto.'); return; }
                let i = 1;
                while (st.filas.some(r => txt(real.ctx.get(r, 'num')) === 'ENSAYO-' + i)) i++;
                const num = 'ENSAYO-' + i;
                const fila = {};
                const poner = (k, v) => { const col = real.ctx.columna(k); if (col) fila[col] = v; };
                // «Vacante…» como nombre se leería como plaza sin nadie y no contaría.
                poner('num', num); poner('nombre', /^vacante/i.test(nombre) || !nombre ? 'Por contratar ' + i : nombre);
                poner('puesto', puesto); poner('nivel', nivel); poner('estatus', 'Activo'); poner('pertenece_direccion', true);
                if (n) { poner('comisionado', '1'); NIVELES.forEach(k => poner(k + '_comisionado', n.ruta[k] || '----')); }
                st.filas.push(fila);
                quieto(() => pu.reconstruir());
                const nueva = pu.personaPorNum(num);
                if (n) pu.seleccionar(n.clave, true);
                else if (nueva) pu.empezarColocar(nueva);
            };
            c.onclick = e => {
                if (e.target === c) { cerrar(); return; }
                const b = e.target.closest('button[data-r]');
                if (b) { if (b.dataset.r === 'ok') ok(); else cerrar(); }
            };
            c.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } else if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); ok(); } };
            const foco = $(p ? 'ogt-pue' : 'ogt-nom');
            foco.focus();
            foco.select();
        }

        async function copiar() {
            const t = textoEnsayo(dif, efectos(hoy, st.modelo), nombreEn);
            try { await root.navigator.clipboard.writeText(t); pu.aviso('Lista copiada: pégala donde la necesites.'); } catch (_) {
                pu.dialogo('<h6>Lista del ensayo</h6><textarea class="form-control" rows="12" readonly style="font-size:.8rem">' + esc(t) + '</textarea>', [{ txt: 'Cerrar', clase: 'og-b-pri', valor: 'ok' }]);
            }
        }

        /* ---------- Lo que cambió: cifras y lista ---------- */

        /** Nombre del área en el mapa de antes ('a') o en el de después ('b'). */
        function nombreEn(clave, cual) {
            const dos = modo === 'tiempo' ? [st.modelo, hoy] : [hoy, st.modelo];
            const n = dos[cual === 'a' ? 0 : 1].nodos.get(clave) || dos[cual === 'a' ? 1 : 0].nodos.get(clave);
            return n ? corto(n.nombre) : 'Sin área';
        }

        const ICO = { llego: ['fa-user-plus', '#15803d'], salio: ['fa-user-minus', '#b91c1c'], movio: ['fa-right-left', '#1565c0'], puesto: ['fa-briefcase', '#b45309'], titular: ['fa-star', '#a16207'], area: ['fa-sitemap', '#0f766e'] };

        function fila(tipo, titulo, detalle, datos, regresar) {
            const [i, c] = ICO[tipo];
            const cuerpo = '<i class="fas ' + i + '" style="--c:' + c + '" aria-hidden="true"></i><span><b>' + esc(titulo) + '</b><small>' + detalle + '</small></span>';
            // Con botón «Regresar» no puede ser un botón dentro de otro.
            return regresar
                ? '<div class="ogt-it"><button type="button" class="ogt-it" style="padding:0;--c:' + c + '" ' + datos + '>' + cuerpo + '</button><button type="button" class="ogt-x" data-ogt="regresar" data-num="' + esc(regresar) + '">Regresar</button></div>'
                : '<button type="button" class="ogt-it" style="--c:' + c + '" ' + datos + '>' + cuerpo + '</button>';
        }

        function filasDe(d, k, ens) {
            const ir = (num, clave) => 'data-ogt="ir" data-num="' + esc(num || '') + '" data-clave="' + esc(clave || '') + '"';
            const r = p => (ens ? p.num : null);
            const F = {
                llego: () => d.llegaron.map(x => fila('llego', x.p.nombre, esc(x.p.puesto || 'Sin puesto') + ' · entra a <em>' + esc(nombreEn(x.a, 'b')) + '</em>', ir(x.p.num, x.a), r(x.p))),
                salio: () => d.salieron.map(x => fila('salio', x.p.nombre, esc(x.p.puesto || 'Sin puesto') + ' · estaba en <em>' + esc(nombreEn(x.de, 'a')) + '</em>', ir(x.p.num, x.de), r(x.p))),
                movio: () => d.movidos.map(x => fila('movio', x.p.nombre, esc(nombreEn(x.de, 'a')) + ' → <em>' + esc(nombreEn(x.a, 'b')) + '</em>', ir(x.p.num, ens ? x.a : x.de), r(x.p))),
                puesto: () => d.puestos.map(x => {
                    const p = nrm(x.antes.puesto) !== nrm(x.p.puesto);
                    const de = p ? x.antes.puesto : 'Nivel ' + (x.antes.nivel || 'sin capturar');
                    const a = p ? x.p.puesto : 'Nivel ' + (x.p.nivel || 'sin capturar');
                    return fila('puesto', x.p.nombre, esc(de || 'Sin puesto') + ' → <em>' + esc(a || 'Sin puesto') + '</em>', ir(x.p.num, ens ? x.p.clave : x.antes.clave), r(x.p));
                }),
                titular: () => d.titulares.map(x => fila('titular', corto(x.nombre), esc(x.antes ? x.antes.nombre : 'Sin titular') + ' → <em>' + esc(x.despues ? x.despues.nombre : 'Sin titular') + '</em>', ir('', x.clave))),
                area: () => d.areasMovidas.map(x => fila('area', corto(x.n.nombre), 'Dependía de ' + esc(x.de ? corto(x.de.nombre) : '—') + ' → <em>' + esc(x.a ? corto(x.a.nombre) : '—') + '</em>', ir('', x.n.clave)))
                    .concat(d.areasNuevas.map(n => fila('area', corto(n.nombre), 'Área nueva', ir('', n.clave))))
                    .concat(d.areasQuitadas.map(n => fila('area', corto(n.nombre), 'Ya no está', ir('', n.clave)))),
            };
            return F[k]();
        }

        const GRUPOS = [['movio', 'Cambiaron de área', 'movidos'], ['puesto', 'Cambiaron de puesto o nivel', 'puestos'], ['llego', 'Llegaron', 'llegaron'], ['salio', 'Se fueron', 'salieron'], ['titular', 'Cambió quién encabeza', 'titulares'], ['area', 'Áreas', null]];
        const cuantos = (d, g) => (g[2] ? d[g[2]].length : d.areasMovidas.length + d.areasNuevas.length + d.areasQuitadas.length);

        function todasDe(d, ens) {
            return GRUPOS.map(g => { const f = filasDe(d, g[0], ens); return f.length ? '<div class="ogt-sec">' + g[1] + ' (' + f.length + ')</div>' + f.join('') : ''; }).join('');
        }

        function abrirLista(k) {
            const l = $('ogt-lista');
            if (!l || !dif) return;
            pestana = k;
            const ens = modo === 'ensayo';
            let titulo, tabs, html;
            if (ens) {
                titulo = 'Tu ensayo contra lo de hoy';
                tabs = [['mov', 'Cambios'], ['areas', 'Áreas, antes y después'], ['efe', 'Qué queda pendiente']];
                if (k === 'mov') html = todasDe(dif, true);
                else if (k === 'areas') {
                    html = [...dif.areas.values()].sort((a, b) => Math.abs(b.despues - b.antes) - Math.abs(a.despues - a.antes))
                        .map(a => fila('area', corto(a.nombre), 'Personas: ' + a.antes + ' → <em>' + a.despues + '</em>' + (a.titular ? ' · encabeza <em>' + esc(a.titular.despues ? a.titular.despues.nombre : 'nadie') + '</em>' : ''), 'data-ogt="ir" data-num="" data-clave="' + esc(a.clave) + '"')).join('');
                } else {
                    const e = efectos(hoy, st.modelo);
                    const b = (t, lista, d) => (lista.length ? '<div class="ogt-sec">' + t + ' (' + lista.length + ')</div>' + lista.map(n => fila('titular', corto(n.nombre), d, 'data-ogt="ir" data-num="" data-clave="' + esc(n.clave) + '"')).join('') : '');
                    html = b('Se quedan sin titular', e.sinTitular, 'Habría que nombrar a quien la encabece') + b('Se quedan sin gente', e.sinGente, 'Nadie trabajaría aquí')
                        || '<p class="ogt-vacio">Ningún área se queda sin titular ni sin gente.</p>';
                }
            } else {
                titulo = k === 'dia' ? 'Lo que cambió el ' + fechaLarga(fecha, true) : 'Del ' + fechaLarga(fecha, true) + ' a hoy';
                const delDia = dias.has(llaveDia(fecha));
                tabs = GRUPOS.filter(g => cuantos(dif, g)).map(g => [g[0], g[1]]).concat(delDia ? [['dia', 'Ese día']] : []);
                html = k === 'dia' ? todasDe(difDelDia(), false) : filasDe(dif, k, false).join('');
            }
            l.innerHTML = '<div class="ogt-l-cab"><h6>' + titulo + '</h6><button type="button" data-ogt="cerrar-lista" aria-label="Cerrar la lista"><i class="fas fa-xmark" aria-hidden="true"></i></button></div>'
                + (tabs.length > 1 ? '<div class="ogt-tabs">' + tabs.map(t => '<button type="button" data-ogt="lista" data-k="' + t[0] + '"' + (t[0] === k ? ' class="on"' : '') + '>' + t[1] + '</button>').join('') + '</div>' : '')
                + '<div class="ogt-l-cu">' + (html || '<p class="ogt-vacio">Nada que mostrar: ese día sólo se corrigieron datos que no mueven el mapa.</p>') + '</div>';
            l.hidden = false;
            caja().querySelectorAll('.ogt-chip').forEach(b => b.classList.toggle('on', b.dataset.k === k));
        }

        function cerrarLista() {
            pestana = null;
            const l = $('ogt-lista');
            if (l) { l.hidden = true; l.innerHTML = ''; }
            if (caja()) caja().querySelectorAll('.ogt-chip').forEach(b => b.classList.remove('on'));
        }

        function difDelDia() {
            const ay = modeloEn(masDias(fecha, -1));
            const m = pu.construir(ay.filas, ay.titulares, ay.areasFilas, ay.hoy);
            return diferencias(m, st.modelo);
        }

        function irA(num, clave) {
            if (num && st.modelo.personas.some(p => p.num === num)) {
                const p = st.modelo.personas.find(x => x.num === num);
                if (p.clave === pu.SIN_AREA) { pu.seleccionar(pu.SIN_AREA, false); return; }
                pu.irAPersona(p.clave, num);
                return;
            }
            if (st.modelo.nodos.has(clave)) { pu.seleccionar(clave, true); if (num) pu.aviso(modo === 'tiempo' ? 'Ese día todavía no estaba; ésta es su área de hoy.' : 'En el ensayo ya no está; aquí trabajaba.'); return; }
            pu.aviso(modo === 'tiempo' ? 'Ese día todavía no estaba en el organigrama.' : 'Esa área ya no está en el ensayo.');
        }

        /* ---------- Lo que llama el organigrama ---------- */

        function alReconstruir() {
            if (!modo || !hoy) return;
            if (modo === 'tiempo') {
                dif = diferencias(st.modelo, hoy);
                rotular(fecha);
                const c = $('ogt-chips');
                const cifra = { movio: 'cambiaron de área', puesto: 'de puesto o nivel', llego: 'llegaron', salio: 'se fueron', titular: 'con otro titular', area: 'áreas' };
                c.innerHTML = esHoy() ? '<span>Mueve la barra para ver cómo estaba antes.</span>'
                    : '<span>De ahí a hoy:</span>' + (GRUPOS.filter(g => cuantos(dif, g)).map(g => '<button type="button" class="ogt-chip" data-ogt="lista" data-k="' + g[0] + '"><b>' + cuantos(dif, g) + '</b>' + cifra[g[0]] + '</button>').join('') || '<span>sin cambios</span>');
                caja().querySelector('[data-ogt="marcar"]').classList.toggle('on', marcar);
                if (pestana) {
                    const g = GRUPOS.find(x => x[0] === pestana);
                    if ((g && cuantos(dif, g)) || (pestana === 'dia' && dias.has(llaveDia(fecha)))) abrirLista(pestana); else cerrarLista();
                }
            } else {
                const f = firma();
                if (!pila.length || pila[pila.length - 1].f !== f) pila.push({ f, e: copia(st) });
                if (pila.length > 60) pila.splice(1, 1);
                dif = diferencias(hoy, st.modelo);
                pintarEnsayo();
            }
            alPintar();
        }

        /** Señala en el mapa las tarjetas distintas. */
        function alPintar() {
            if (!modo || !dif) return;
            const l = $('og-lienzo');
            if (!l) return;
            l.querySelectorAll('.ogt-marca').forEach(x => x.remove());
            l.querySelectorAll('.ogt-cambio').forEach(x => x.classList.remove('ogt-cambio'));
            if (!marcar || esHoy() || st.modo === 'cargos') return;
            l.querySelectorAll('.og-t').forEach(t => {
                const a = dif.areas.get(t.dataset.clave);
                if (!a || (a.antes === a.despues && !a.titular)) return;
                const otro = modo === 'tiempo' ? a.despues : a.antes;
                const palabra = modo === 'tiempo' ? 'hoy' : 'antes';
                t.classList.add('ogt-cambio');
                const m = root.document.createElement('span');
                m.className = 'ogt-marca';
                m.textContent = a.antes !== a.despues ? palabra + ' ' + otro : (modo === 'tiempo' ? 'hoy, otro titular' : 'otro titular');
                t.appendChild(m);
            });
        }

        function conectar(modal) {
            estilos();
            const grupo = modal.querySelector('#og-descargar');
            grupo.insertAdjacentHTML('beforebegin', '<button type="button" class="ogt-btn" id="ogt-tiempo" aria-pressed="false" title="Cómo era el organigrama en meses pasados"><i class="fas fa-clock-rotate-left" aria-hidden="true"></i> <span>En el tiempo</span></button>'
                + '<button type="button" class="ogt-btn" id="ogt-ensayo" aria-pressed="false" title="Ensayar movimientos de personal sin guardar nada"><i class="fas fa-flask" aria-hidden="true"></i> <span>¿Qué pasa si…?</span></button>');
            modal.querySelector('.og-cuerpo-modal').insertAdjacentHTML('afterend', '<div class="ogt" id="ogt" hidden role="region" aria-label="Organigrama en el tiempo y ensayos"></div>');
            $('ogt-tiempo').addEventListener('click', () => cambiarModo('tiempo'));
            $('ogt-ensayo').addEventListener('click', () => cambiarModo('ensayo'));
            caja().addEventListener('click', e => {
                const b = e.target.closest('[data-ogt]');
                if (!b || !modo) return;
                const k = b.dataset.ogt;
                if (k !== 'play' && tocando) pausa();
                if (k === 'salir') cambiarModo(modo);
                else if (k === 'play') tocar();
                else if (k === 'antes') saltar(-1);
                else if (k === 'despues') saltar(1);
                else if (k === 'mes') irAFecha(deLlave(b.dataset.dia));
                else if (k === 'marcar') { marcar = !marcar; b.classList.toggle('on', marcar); alPintar(); }
                else if (k === 'exacto') explicarExactitud();
                else if (k === 'lista') { if (pestana === b.dataset.k && b.classList.contains('ogt-chip')) cerrarLista(); else abrirLista(b.dataset.k); }
                else if (k === 'cerrar-lista') cerrarLista();
                else if (k === 'ir') { if (root.matchMedia && root.matchMedia('(max-width:820px)').matches) cerrarLista(); irA(b.dataset.num, b.dataset.clave); }
                else if (k === 'deshacer') deshacer();
                else if (k === 'nueva') dialogoPersona(null);
                else if (k === 'copiar') copiar();
                else if (k === 'regresar') regresarPersona(b.dataset.num);
            });
            // Cerrar el organigrama a media prueba pregunta antes de tirarla.
            modal.addEventListener('hide.bs.modal', e => {
                if (!ensayado()) return;
                e.preventDefault();
                if (ocupado) return;
                ocupado = true;
                confirmarSalida().then(si => {
                    ocupado = false;
                    if (!si) return;
                    return volver(true).then(() => { if (root.bootstrap) root.bootstrap.Modal.getOrCreateInstance(modal).hide(); });
                });
            });
            modal.addEventListener('hidden.bs.modal', () => { volver(true); });
        }

        /** Lo que dice el archivo descargado. */
        function paraDescarga(d) {
            if (modo === 'tiempo' && !esHoy()) return { fecha: fecha, texto: fechaLarga(fecha), prefijo: 'Organigrama' };
            if (modo === 'ensayo') return { fecha: d, texto: fechaLarga(d) + ' · ENSAYO, no aplicado', prefijo: 'ENSAYO de organigrama' };
            return null;
        }

        return {
            conectar, alReconstruir, alPintar, paraDescarga, opcionesPersona,
            reiniciar: () => volver(true),
            remoto: () => { if (modo) remoto = true; return Boolean(modo); },
            irAFecha, saltar, deshacer, cambiarModo,
            modo: () => modo,
        };
    }

    return Object.freeze({
        CAMPOS, CAMPO_TITULAR, leerFecha, prepararHistorial, alcance, filasEn, titularesEn, areasEn, diasConCambios,
        diferencias, efectos, textoEnsayo, clienteDeEnsayo, llaveDia, fechaLarga, crear,
    });
});
