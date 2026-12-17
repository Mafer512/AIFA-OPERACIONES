(function (root, factory) {
    'use strict';
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ColabVigencias = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    /* Radar de vencimientos de Colaboradores: TIA, INE, licencia de manejo y cursos que se
       repiten. Se arma aquí, con lo que el directorio ya trae cargado.

       Las vigencias vienen de una hoja de Excel y están escritas de muchas formas
       («9/30/27», «05/09/2027», «0», «20288», «Permanente»…). Lo que no se entiende no se
       adivina: sale como «Por revisar», con el texto tal cual.

       La corrección por QR (mis-vigencias.html) y su aprobación están en
       db/colab_vigencias.sql. La lógica de fechas la comparte esa página. */

    const DIA = 86400000;
    const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const TIPOS = Object.freeze([
        { k: 'tia', t: 'TIA', largo: 'Tarjeta de identificación (TIA)', i: 'fa-id-badge' },
        { k: 'ine', t: 'INE', largo: 'Credencial del INE', i: 'fa-id-card' },
        { k: 'licencia', t: 'Licencia', largo: 'Licencia de manejo', i: 'fa-car' },
        { k: 'curso', t: 'Cursos', largo: 'Cursos que se repiten', i: 'fa-graduation-cap' },
    ]);
    const TIPO = Object.freeze(Object.fromEntries(TIPOS.map(x => [x.k, x])));
    // De lo más urgente a lo que no pide nada.
    const ESTADOS = Object.freeze([
        { k: 'vencido', t: 'Vencidos', uno: 'Vencido', c: '#b91c1c', i: 'fa-circle-xmark', d: 'Ya pasó su fecha' },
        { k: 'pronto', t: 'Vencen en 30 días', uno: 'Vence pronto', c: '#c2410c', i: 'fa-hourglass-end', d: 'Hay que tramitarlos ya' },
        { k: 'cerca', t: 'De 31 a 90 días', uno: 'Se acerca', c: '#a16207', i: 'fa-hourglass-half', d: 'Para ir preparando' },
        { k: 'vigente', t: 'Al corriente', uno: 'Vigente', c: '#0f766e', i: 'fa-circle-check', d: 'Más de 90 días, o permanente' },
        { k: 'revisar', t: 'Por revisar', uno: 'Por revisar', c: '#3b6e8f', i: 'fa-magnifying-glass', d: 'Lo capturado no se entiende' },
        { k: 'sin_dato', t: 'Sin dato', uno: 'Sin dato', c: '#64748b', i: 'fa-circle-question', d: 'No está capturado' },
    ]);
    const ESTADO = Object.freeze(Object.fromEntries(ESTADOS.map(x => [x.k, x])));

    const txt = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const nrm = v => txt(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const dia0 = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());

    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /* ======================= Lógica (sin pantalla) ======================= */

    /**
     * Fecha como está escrita. Con año de cuatro cifras es día/mes/año; con dos viene de
     * Excel y es mes/día/año. Si el número no puede ser un mes, se lee al revés.
     */
    function leerFecha(v) {
        const s = txt(v);
        let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
        let a, mes, dia;
        if (m) { a = +m[1]; mes = +m[2]; dia = +m[3]; } else {
            m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/.exec(s);
            if (!m) return null;
            a = +m[3];
            if (m[3].length === 4) { dia = +m[1]; mes = +m[2]; } else { a += 2000; mes = +m[1]; dia = +m[2]; }
            if (mes > 12 && dia <= 12) { const x = mes; mes = dia; dia = x; }
        }
        const d = new Date(a, mes - 1, dia);
        return d.getFullYear() === a && d.getMonth() === mes - 1 && d.getDate() === dia ? d : null;
    }

    const VACIO = /^(?:|0|-+|sin dato|pendiente|p|en tramite|null)$/;
    const NO_APLICA = /^(?:n ?\/? ?a|no aplica|no tiene|no)$/;

    function conFecha(fecha, hoy) {
        const dias = Math.round((dia0(fecha) - dia0(hoy)) / DIA);
        return { fecha, dias, estado: dias < 0 ? 'vencido' : dias <= 30 ? 'pronto' : dias <= 90 ? 'cerca' : 'vigente' };
    }

    /** Una fecha creíble: ni de antes de 2015 ni de dentro de más de 15 años. */
    const creible = (d, hoy) => d.getFullYear() >= 2015 && d.getFullYear() <= hoy.getFullYear() + 15;

    /**
     * Lo capturado de un documento → { estado, fecha, dias, texto }.
     * licencia: texto es lo de la columna que haya; tiene, si dice que tiene licencia.
     */
    function leerDocumento(tipo, valor, hoy, tiene) {
        const texto = txt(valor);
        const n = nrm(valor);
        const base = { tipo, texto, fecha: null, dias: null };
        if (tipo === 'licencia' && VACIO.test(n)) {
            // Sin vigencia y sin decir que tiene licencia: no le toca.
            return Object.assign(base, { estado: /^si\b/.test(nrm(tiene)) ? 'sin_dato' : 'no_aplica' });
        }
        if (VACIO.test(n)) return Object.assign(base, { estado: 'sin_dato' });
        if (NO_APLICA.test(n)) return Object.assign(base, { estado: 'no_aplica' });
        if (tipo === 'licencia' && n === 'permanente') return Object.assign(base, { estado: 'vigente', permanente: true });
        let d = null;
        if (tipo === 'ine') {
            // La credencial trae sólo el año y vale hasta que termina.
            if (/^\d{4}$/.test(n)) d = new Date(Number(n), 11, 31);
            else d = leerFecha(texto);
        } else d = leerFecha(texto);
        if (!d || !creible(d, hoy)) return Object.assign(base, { estado: 'revisar' });
        return Object.assign(base, conFecha(d, hoy));
    }

    /** Cursos que se repiten: de cada uno cuenta el último que tomó. */
    function cursosDe(cursos, hoy) {
        const ult = new Map();
        (cursos || []).forEach(c => {
            const f = c && c.es_recurrente && Number(c.frecuencia_dias) > 0 ? leerFecha(c.fecha_realizacion) : null;
            if (!f) return;
            const k = txt(c.num_empleado) + '#' + nrm(c.nombre);
            if (!ult.has(k) || ult.get(k).f < f) ult.set(k, { c, f });
        });
        const por = new Map();
        ult.forEach(({ c, f }) => {
            const num = txt(c.num_empleado);
            const vence = new Date(f.getFullYear(), f.getMonth(), f.getDate() + Number(c.frecuencia_dias));
            if (!por.has(num)) por.set(num, []);
            por.get(num).push(Object.assign({ tipo: 'curso', texto: txt(c.nombre) || 'Curso' }, conFecha(vence, hoy)));
        });
        return por;
    }

    /**
     * gente: registros activos. o: { get, licencia2(r), cursos, hoy }
     * → [{ num, nombre, puesto, sub, ger, registro, docs: [...] }]
     */
    function evaluar(gente, o) {
        const hoy = o.hoy || new Date();
        const cursos = cursosDe(o.cursos, hoy);
        return (gente || []).map(r => {
            const g = k => o.get(r, k);
            const num = txt(g('num'));
            const lic = txt(g('vig_licencia')) || txt(o.licencia2 ? o.licencia2(r) : '');
            const docs = [leerDocumento('tia', g('vig_credencial'), hoy), leerDocumento('ine', g('vig_ine'), hoy), leerDocumento('licencia', lic, hoy, g('licencia'))]
                .concat(cursos.get(num) || []);
            const com = v => (v && !/^(?:-+|0|n\/?a)$/i.test(txt(v)) ? txt(v) : '');
            return {
                num, nombre: txt(g('nombre')) || 'Sin nombre', puesto: txt(g('puesto')), registro: r, docs,
                sub: com(g('subdireccion_comisionado')) || com(g('subdireccion')), ger: com(g('gerencia_comisionado')) || com(g('gerencia')),
            };
        });
    }

    function contar(personas, tipo) {
        const c = Object.fromEntries(ESTADOS.map(e => [e.k, 0]));
        c.no_aplica = 0;
        personas.forEach(p => p.docs.forEach(d => { if (!tipo || d.tipo === tipo) c[d.estado]++; }));
        return c;
    }

    /** Personas con al menos un documento que pasa el filtro, la más urgente primero. */
    function filtrar(personas, f) {
        const q = nrm(f.q);
        const orden = new Map(ESTADOS.map((e, i) => [e.k, i]));
        const sirve = d => d.estado !== 'no_aplica' && (!f.tipo || d.tipo === f.tipo) && (!f.estado || d.estado === f.estado)
            && (!f.mes || (d.fecha && llaveMes(d.fecha) === f.mes));
        return personas.filter(p => (!f.sub || p.sub === f.sub) && (!q || nrm([p.nombre, p.num, p.puesto, p.sub, p.ger].join(' ')).includes(q)))
            .map(p => ({ p, docs: p.docs.filter(sirve) }))
            .filter(x => x.docs.length)
            .map(x => {
                x.docs.sort((a, b) => (orden.get(a.estado) - orden.get(b.estado)) || ((a.dias == null ? 1e9 : a.dias) - (b.dias == null ? 1e9 : b.dias)));
                x.peor = x.docs[0];
                return x;
            })
            .sort((a, b) => (orden.get(a.peor.estado) - orden.get(b.peor.estado)) || ((a.peor.dias == null ? 1e9 : a.peor.dias) - (b.peor.dias == null ? 1e9 : b.peor.dias)) || a.p.nombre.localeCompare(b.p.nombre, 'es'));
    }

    const llaveMes = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');

    function fechaCorta(d) { return d.getDate() + ' ' + MESES[d.getMonth()] + ' ' + d.getFullYear(); }

    function plazo(dias) {
        if (dias == null) return '';
        const a = Math.abs(dias);
        const n = a < 60 ? a + (a === 1 ? ' día' : ' días') : a < 700 ? Math.round(a / 30.4) + ' meses' : Math.round(a / 365) + ' años';
        return dias < 0 ? 'venció hace ' + n : dias === 0 ? 'vence hoy' : dias === 1 ? 'vence mañana' : 'vence en ' + n;
    }

    /** Cómo se lee un documento en una línea. */
    function leyenda(d) {
        if (d.permanente) return 'Permanente';
        if (d.estado === 'sin_dato') return 'Sin dato';
        if (d.estado === 'no_aplica') return 'No aplica';
        if (d.estado === 'revisar') return 'Dice «' + d.texto + '»';
        return (d.tipo === 'ine' ? 'Año ' + d.fecha.getFullYear() : fechaCorta(d.fecha)) + ' · ' + plazo(d.dias);
    }

    /** Lo que mandó una persona, como se lee: '2027-03-06' → «6 mar 2027». */
    function leerEnviado(campo, v) {
        if (campo === 'ine') return 'Año ' + v;
        if (v === 'permanente') return 'Permanente';
        if (v === 'no_tengo') return 'No tiene licencia';
        const d = leerFecha(v);
        return d ? fechaCorta(d) : String(v);
    }

    /**
     * Dónde va cada punto del radar (0…1 desde el centro, y ángulo en grados). El centro es
     * lo vencido; hacia fuera, hasta un año. Siempre cae en el mismo lugar.
     */
    const NUCLEO = 0.27;
    const radio = dias => (dias < 0 ? NUCLEO * 0.82 * Math.max(0.12, 1 - Math.min(-dias, 730) / 730 * 0.88) : NUCLEO + (1 - NUCLEO) * Math.sqrt(Math.min(dias, 365) / 365));
    function puntosRadar(personas, tipo) {
        const usados = tipo ? [tipo] : TIPOS.map(t => t.k);
        const ancho = 360 / usados.length;
        const azar = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 10007) / 10007; };
        const pts = [];
        personas.forEach(p => p.docs.forEach(d => {
            if (d.dias == null || d.dias > 365) return;
            const i = usados.indexOf(d.tipo);
            if (i < 0) return;
            const margen = Math.min(8, ancho * 0.08);
            const ang = i * ancho + margen + azar(p.num + d.tipo + d.texto + p.nombre) * (ancho - 2 * margen);
            // Un poco de aire hacia dentro o fuera: muchas INE vencen el mismo día.
            const r = Math.max(0.03, Math.min(1, radio(d.dias) + (azar(p.nombre + d.tipo) - 0.5) * 0.045));
            pts.push({ num: p.num, nombre: p.nombre, d, ang, r: d.dias < 0 ? Math.min(r, NUCLEO * 0.9) : Math.max(r, NUCLEO + 0.02) });
        }));
        return pts;
    }

    /** Los próximos doce meses con cuántos vencen en cada uno. */
    function porMes(personas, hoy, tipo) {
        const meses = [];
        for (let i = 0; i < 12; i++) { const d = new Date(hoy.getFullYear(), hoy.getMonth() + i, 1); meses.push({ k: llaveMes(d), t: MESES[d.getMonth()], a: d.getFullYear(), n: 0 }); }
        const m = new Map(meses.map(x => [x.k, x]));
        personas.forEach(p => p.docs.forEach(d => { if (d.dias != null && d.dias >= 0 && (!tipo || d.tipo === tipo)) { const x = m.get(llaveMes(d.fecha)); if (x) x.n++; } }));
        return meses;
    }

    /** La página que abre el QR. Desde la copia local se usa la publicada: el celular no ve ésta. */
    function direccionQr(llave, lugar) {
        const l = lugar || (root && root.location) || {};
        const local = !/^https?:$/.test(l.protocol || '') || /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1)/.test(l.hostname || '');
        const base = local ? 'https://opn-nlu.com/' : String(l.href).replace(/[?#].*$/, '').replace(/[^/]*$/, '');
        // Va después del #: así la llave no viaja al servidor ni queda en sus registros.
        return base + 'mis-vigencias.html#' + llave;
    }

    /* ======================= Pantalla ======================= */

    const CSS = `
#colabVigModal .modal-content{background:#eef2f7;color:#1e293b;overflow:hidden}
.vig-cab{display:flex;align-items:center;gap:.6rem .8rem;flex-wrap:wrap;padding:.7rem 3.4rem .7rem 1.1rem;color:#fff;background:linear-gradient(120deg,#0d2152,#12304f 55%,#0f5f6e);position:relative;z-index:2}
.vig-cab>i{font-size:1.35rem;color:#f0cf8a}
.vig-cab h5{margin:0;font-size:1.08rem;font-weight:800}
.vig-cab small{color:#cfe0ff;font-size:.77rem;display:block}
.vig-cab .btn-close{position:absolute;right:1.1rem;top:1.15rem}
.vig-tabs{display:flex;background:rgba(255,255,255,.14);border-radius:999px;padding:3px;margin-left:auto}
.vig-tabs button,.vig-cab .vig-b{border:0;background:none;color:#fff;border-radius:999px;font-size:.82rem;font-weight:700;padding:.34rem .9rem;white-space:nowrap}
.vig-tabs button.on{background:#fff;color:#0d2152}
.vig-tabs b{background:#f0cf8a;color:#3b2a05;border-radius:999px;font-size:.7rem;padding:.05rem .42rem;margin-left:.3rem}
.vig-cab .vig-b{border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12)}
.vig-cab .vig-b:hover{background:rgba(255,255,255,.24)}
.vig-cab .vig-b.on{background:#f0cf8a;border-color:#f0cf8a;color:#3b2a05}
.vig-cu{flex:1;min-height:0;overflow:auto;padding:1rem 1.1rem 2rem}
.vig-rej{display:grid;grid-template-columns:minmax(330px,430px) minmax(0,1fr);gap:1rem;max-width:1500px;margin:0 auto;align-items:start}
.vig-caja{background:#fff;border:1px solid #dfe6ef;border-radius:1rem;box-shadow:0 8px 24px -18px rgba(13,33,82,.5)}
.vig-radar{background:radial-gradient(circle at 50% 45%,#16406b,#0d2152 70%);border-color:#0d2152;color:#fff;padding:.9rem .9rem .8rem;position:sticky;top:0}
.vig-radar svg{display:block;width:100%;height:auto;touch-action:manipulation}
.vig-radar .vig-sec{cursor:pointer;fill:transparent}
.vig-radar .vig-sec:hover{fill:rgba(255,255,255,.07)}
.vig-radar .vig-sec:focus-visible{outline:0;fill:rgba(240,207,138,.2)}
.vig-pt{cursor:pointer;stroke:#0d2152;stroke-width:1}
.vig-pt:hover{stroke:#fff;stroke-width:2}
.vig-barrido{transform-origin:200px 200px;animation:vig-gira 9s linear infinite;pointer-events:none}
@keyframes vig-gira{to{transform:rotate(360deg)}}
.vig-rtxt{font-size:10.5px;fill:#b9cdeb;font-weight:600;pointer-events:none}
.vig-rtip{font-size:13px;fill:#fff;font-weight:800;pointer-events:none}
.vig-rnum{font-size:11px;fill:#f0cf8a;font-weight:700;pointer-events:none}
.vig-rpie{min-height:2.6rem;font-size:.8rem;color:#cfe0ff;text-align:center;margin:.4rem 0 0;line-height:1.35}
.vig-rpie b{color:#fff}
.vig-tarj{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.6rem}
.vig-t{text-align:left;background:#fff;border:1px solid #dfe6ef;border-left:5px solid var(--c);border-radius:.9rem;padding:.6rem .75rem;transition:transform .15s,box-shadow .15s}
.vig-t:hover{transform:translateY(-2px);box-shadow:0 10px 22px -14px var(--c)}
.vig-t.on{background:color-mix(in srgb,var(--c) 9%,#fff);border-color:var(--c);box-shadow:0 0 0 2px color-mix(in srgb,var(--c) 35%,#fff)}
.vig-t b{display:block;font-size:1.6rem;line-height:1.1;color:var(--c);font-weight:800}
.vig-t span{display:block;font-size:.82rem;font-weight:700;color:#1e293b}
.vig-t small{display:block;font-size:.72rem;color:#64748b}
.vig-meses{display:flex;gap:.35rem;align-items:flex-end;height:104px;padding:.7rem .8rem .5rem;margin-top:.7rem}
.vig-meses button{flex:1;min-width:0;height:100%;border:0;background:none;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:3px;border-radius:.5rem;padding:0 1px;color:#475569;font-size:.7rem;font-weight:600}
.vig-meses button i{display:block;width:min(34px,86%);border-radius:5px 5px 0 0;background:#3b6e8f;min-height:3px}
.vig-meses button:hover:not(:disabled){background:#f1f5fa}
.vig-meses button.on{background:#e7eefb}
.vig-meses button.on i{background:#0d2152}
.vig-meses button em{font-style:normal;font-weight:800;color:#0d2152;font-size:.76rem}
.vig-meses button:disabled i{background:#d8e0ea}
.vig-fil{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin:.9rem 0 .6rem}
.vig-chip{border:1px solid #cfd9e6;background:#fff;border-radius:999px;font-size:.8rem;font-weight:700;color:#334155;padding:.36rem .85rem}
.vig-chip:hover{border-color:#0d2152}
.vig-chip.on{background:#0d2152;border-color:#0d2152;color:#fff}
.vig-fil input[type=search]{border:1px solid #cfd9e6;border-radius:999px;font-size:.85rem;padding:.4rem .9rem;min-width:200px;flex:1;max-width:340px}
.vig-fil .vig-sub{width:270px;max-width:100%}
.vig-fil .vig-sub .form-select{height:2.35rem}
.vig-cuenta{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;font-size:.84rem;color:#475569;margin:.2rem 0 .5rem}
.vig-cuenta b{color:#0d2152}
.vig-cuenta .vig-qr-todos{margin-left:auto}
.vig-fila{display:flex;gap:.8rem;align-items:center;padding:.65rem .8rem;border-top:1px solid #e8edf4}
.vig-fila:first-child{border-top:0}
.vig-fila.vig-luz{background:#fff8e6}
.vig-ini{flex:none;width:2.4rem;height:2.4rem;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:.8rem;color:#fff;background:var(--c)}
.vig-quien{min-width:0;flex:1 1 220px}
.vig-quien b{display:block;font-size:.9rem;line-height:1.25}
.vig-quien small{display:block;color:#64748b;font-size:.76rem;line-height:1.3}
.vig-docs{display:flex;gap:.4rem;flex-wrap:wrap;flex:2 1 320px}
.vig-doc{border-radius:.6rem;padding:.28rem .6rem;font-size:.76rem;line-height:1.3;color:#1e293b;background:color-mix(in srgb,var(--c) 9%,#fff);border:1px solid color-mix(in srgb,var(--c) 32%,#fff);overflow-wrap:anywhere}
.vig-doc b{color:var(--c);font-weight:800}
.vig-acc{display:flex;gap:.35rem;flex:none}
.vig-acc button,.vig-btn{border:1px solid #cfd9e6;background:#fff;color:#0d2152;border-radius:.6rem;font-size:.78rem;font-weight:700;padding:.36rem .7rem;white-space:nowrap}
.vig-acc button:hover,.vig-btn:hover:not(:disabled){background:#eef4ff;border-color:#0d2152}
.vig-btn.pri{background:#0d2152;color:#fff;border-color:#0d2152}
.vig-btn.pri:hover:not(:disabled){background:#173374}
.vig-btn.ok{background:#0f766e;color:#fff;border-color:#0f766e}
.vig-btn.ok:hover:not(:disabled){background:#0b5f59}
.vig-btn:disabled{opacity:.5}
.vig-vacio{text-align:center;color:#64748b;padding:2.4rem 1rem;font-size:.9rem}
.vig-vacio i{display:block;font-size:1.8rem;color:#94a3b8;margin-bottom:.5rem}
.vig-mas{display:block;margin:.7rem auto}
.vig-aprob{max-width:980px;margin:0 auto;display:grid;gap:.8rem}
.vig-sol{padding:.9rem 1rem}
.vig-sol-cab{display:flex;gap:.7rem;align-items:center;flex-wrap:wrap}
.vig-sol-cab time{margin-left:auto;font-size:.76rem;color:#64748b}
.vig-cambio{display:grid;grid-template-columns:auto 92px minmax(0,1fr) auto minmax(0,1fr);gap:.6rem;align-items:center;padding:.5rem .3rem;border-top:1px dashed #dfe6ef;font-size:.85rem}
.vig-cambio input{width:1.15rem;height:1.15rem;accent-color:#0f766e}
.vig-cambio del{color:#64748b;text-decoration:none}
.vig-cambio b{color:#0f5f58}
.vig-grupo{border-top:1px dashed #dfe6ef}
.vig-grupo .vig-cambio{border-top:0}
.vig-fotos{display:flex;flex-wrap:wrap;gap:.7rem;padding:.1rem .3rem .7rem 2.1rem}
.vig-foto{width:176px;max-width:100%}
.vig-mini{display:grid;place-items:center;width:100%;height:112px;padding:0;border:1px solid #cfd9e6;border-radius:.7rem;background:#f1f5fa;color:#64748b;overflow:hidden;font-size:.76rem}
.vig-mini img{width:100%;height:100%;object-fit:cover}
.vig-mini:hover:not(:disabled){border-color:#0d2152;box-shadow:0 0 0 2px #d7e3f5}
.vig-foto label{display:flex;gap:.4rem;align-items:center;font-size:.78rem;font-weight:700;color:#334155;margin-top:.3rem;line-height:1.2}
.vig-foto input{width:1.1rem;height:1.1rem;accent-color:#0f766e;flex:none}
.vig-dlg>div.vig-grande{width:min(920px,100%)}
.vig-grande img{display:block;max-width:100%;max-height:calc(100vh - 15rem);margin:.7rem auto 0;border-radius:.6rem}
.vig-ya{display:inline-block;margin-left:.5rem;color:#b91c1c;font-weight:700;font-size:.78rem}
.vig-sol-pie{display:flex;gap:.5rem;flex-wrap:wrap;margin-top:.6rem;justify-content:flex-end}
.vig-sol-pie input{flex:1 1 220px;font-size:.83rem;border:1px solid #cfd9e6;border-radius:.6rem;padding:.36rem .7rem}
.vig-dlg{position:absolute;inset:0;z-index:20;background:rgba(15,23,42,.5);display:flex;align-items:center;justify-content:center;padding:1rem}
.vig-dlg[hidden]{display:none}
.vig-dlg>div{background:#fff;border-radius:1.1rem;width:min(440px,100%);max-height:100%;overflow:auto;padding:1.2rem 1.3rem;box-shadow:0 24px 60px -12px rgba(0,0,0,.5)}
.vig-dlg h6{font-weight:800;color:#0d2152;font-size:1.02rem;margin:0 0 .35rem}
.vig-dlg p{font-size:.86rem;color:#475569;margin:.3rem 0}
.vig-dlg .vig-qr{display:grid;place-items:center;margin:.8rem 0}
.vig-dlg .vig-qr img,.vig-dlg .vig-qr canvas{border:10px solid #fff;box-shadow:0 0 0 1px #dfe6ef;border-radius:.6rem;max-width:100%}
.vig-dlg-pie{display:flex;gap:.5rem;flex-wrap:wrap;justify-content:flex-end;margin-top:1rem}
.vig-toast{position:absolute;left:50%;bottom:1.2rem;transform:translate(-50%,8px);opacity:0;visibility:hidden;z-index:30;background:#0f172a;color:#fff;border-radius:.8rem;padding:.6rem 1rem;font-size:.86rem;font-weight:600;transition:transform .2s,opacity .2s,visibility .2s;max-width:calc(100% - 2rem)}
.vig-toast.on{transform:translate(-50%,0);opacity:1;visibility:visible}
.vig-toast.mal{background:#991b1b}
@media (max-width:980px){.vig-rej{grid-template-columns:1fr}.vig-radar{position:static;max-width:460px;margin:0 auto;width:100%}}
@media (max-width:640px){
  .vig-cab{padding-left:.8rem}.vig-cab>i{display:none}.vig-tabs{margin-left:0;order:3}.vig-cab .vig-b span{display:none}
  .vig-cu{padding:.7rem .6rem 2rem}.vig-tarj{grid-template-columns:1fr 1fr}
  .vig-t{padding:.5rem .6rem}.vig-t b{font-size:1.35rem}
  .vig-fila{flex-wrap:wrap;gap:.5rem .7rem}.vig-quien{flex:1 1 60%}.vig-docs{flex:1 1 100%;order:3}.vig-acc{order:2}
  .vig-fil input[type=search],.vig-fil .vig-sub{max-width:none;width:100%;flex:1 1 100%}
  .vig-meses{overflow-x:auto;gap:.15rem;padding:.6rem .4rem .4rem}
  .vig-cambio{grid-template-columns:auto 1fr;gap:.15rem .6rem}.vig-cambio>i{display:none}.vig-cambio>del,.vig-cambio>b{grid-column:2}.vig-fotos{padding-left:.3rem}.vig-foto{width:calc(50% - .35rem)}
}
@media (prefers-reduced-motion:reduce){.vig-barrido{animation:none}.vig-t,.vig-toast{transition:none}}`;

    const st = { ctx: null, personas: [], cursos: [], f: {}, vista: 'radar', sol: [], solOk: null, fotos: {}, cuantas: 60, avisos: null, hoy: new Date(), luz: null };
    const $ = id => root.document.getElementById(id);
    let _t = null;

    function aviso(t, mal) {
        const x = $('vig-toast');
        if (!x) return;
        x.textContent = t;
        x.classList.toggle('mal', Boolean(mal));
        x.classList.add('on');
        clearTimeout(_t);
        _t = setTimeout(() => x.classList.remove('on'), mal ? 7000 : 3600);
    }

    const mensaje = e => (e && (e.message || e.error_description)) || String(e);
    const faltaSql = e => /PGRST20[25]|42P01|42883/.test(String(e && e.code)) || /does not exist|could not find/i.test(mensaje(e));
    const SIN_SQL = 'Falta correr db/colab_vigencias.sql en Supabase para esta parte.';

    function crearModal() {
        let el = $('colabVigModal');
        if (el) return el;
        const doc = root.document;
        const s = doc.createElement('style');
        s.textContent = CSS;
        doc.head.appendChild(s);
        el = doc.createElement('div');
        el.className = 'modal fade';
        el.id = 'colabVigModal';
        el.tabIndex = -1;
        el.setAttribute('aria-labelledby', 'vig-tit');
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = '<div class="modal-dialog modal-fullscreen"><div class="modal-content">'
            + '<div class="vig-cab"><i class="fas fa-satellite-dish" aria-hidden="true"></i><div><h5 id="vig-tit">Radar de vencimientos</h5><small id="vig-res">Cargando…</small></div>'
            + '<div class="vig-tabs" role="group" aria-label="Qué ver"><button type="button" data-vig="vista" data-k="radar">Radar</button><button type="button" data-vig="vista" data-k="aprobar" hidden>Por aprobar<b id="vig-n" hidden>0</b></button></div>'
            + '<button type="button" class="vig-b" data-vig="avisos" id="vig-avisos" hidden><i class="fas fa-bell" aria-hidden="true"></i> <span>Avísame</span></button>'
            + '<button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button></div>'
            + '<div class="vig-cu" id="vig-cu"></div><div class="vig-dlg" id="vig-dlg" hidden></div><div class="vig-toast" id="vig-toast" role="status" aria-live="polite"></div></div></div>';
        ((st.ctx && st.ctx.contenedor) || doc.body).appendChild(el);
        el.addEventListener('click', tocar);
        el.addEventListener('keydown', e => {
            if (e.key === 'Escape' && !$('vig-dlg').hidden) { e.stopImmediatePropagation(); e.preventDefault(); cerrarDlg(); }
            if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('vig-sec')) { e.preventDefault(); ponerTipo(e.target.dataset.k); }
        }, true);
        let tq = null;
        el.addEventListener('input', e => {
            if (e.target.id !== 'vig-q') return;
            clearTimeout(tq);
            tq = setTimeout(() => { st.f.q = e.target.value; st.cuantas = 60; pintarLista(); }, 140);
        });
        el.addEventListener('change', e => { if (e.target.id === 'vig-sub') { st.f.sub = e.target.value; st.cuantas = 60; pintarRadar(); } });
        const pie = e => {
            const p = e.target.closest && e.target.closest('.vig-pt');
            if (!p) return;
            $('vig-pie').innerHTML = '<b>' + esc(p.dataset.n) + '</b><br>' + esc(p.dataset.t);
        };
        el.addEventListener('mouseover', pie);
        el.addEventListener('focusin', pie);
        return el;
    }

    const editor = () => Boolean(st.ctx && st.ctx.puedeEditar);

    /* ---------- El radar y la lista ---------- */

    const deSub = () => (st.f.sub ? st.personas.filter(p => p.sub === st.f.sub) : st.personas);

    function svgRadar(gente) {
        const R = 172, C0 = 200;
        const pol = (r, a) => { const t = (a - 90) * Math.PI / 180; return [(C0 + r * R * Math.cos(t)).toFixed(1), (C0 + r * R * Math.sin(t)).toFixed(1)]; };
        const usados = st.f.tipo ? [TIPO[st.f.tipo]] : TIPOS;
        const ancho = 360 / usados.length;
        const aros = [[NUCLEO, 'Hoy'], [radio(30), '30 días'], [radio(90), '90 días'], [1, '1 año']];
        const c = contarCerca(gente);
        let s = '<svg viewBox="0 0 400 400" role="group" aria-label="Radar: en el centro lo vencido; mientras más lejos del centro, más tiempo falta">'
            + '<defs><linearGradient id="vig-g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7fd6cb" stop-opacity="0"/><stop offset="1" stop-color="#7fd6cb" stop-opacity=".42"/></linearGradient></defs>'
            + '<circle cx="200" cy="200" r="' + R + '" fill="rgba(255,255,255,.03)"/>'
            + '<circle cx="200" cy="200" r="' + (NUCLEO * R).toFixed(1) + '" fill="rgba(185,28,28,.34)"/>'
            + aros.map(a => '<circle cx="200" cy="200" r="' + (a[0] * R).toFixed(1) + '" fill="none" stroke="rgba(185,205,235,.32)" stroke-width="1"/>').join('');
        // El barrido: una cuña que gira.
        const [bx, by] = pol(1, 0), [cx, cy] = pol(1, -38);
        s += '<g class="vig-barrido"><path d="M200 200 L' + cx + ' ' + cy + ' A' + R + ' ' + R + ' 0 0 1 ' + bx + ' ' + by + ' Z" fill="url(#vig-g)"/><line x1="200" y1="200" x2="' + bx + '" y2="' + by + '" stroke="#9be7dd" stroke-width="1.5" stroke-opacity=".8"/></g>';
        usados.forEach((t, i) => {
            const a = i * ancho, b = a + ancho;
            const [x1, y1] = pol(1, a), [x2, y2] = pol(1, b - 0.01);
            if (usados.length > 1) s += '<line x1="200" y1="200" x2="' + x1 + '" y2="' + y1 + '" stroke="rgba(185,205,235,.32)"/>';
            s += '<path class="vig-sec" tabindex="0" role="button" data-vig="sector" data-k="' + t.k + '" aria-label="' + (st.f.tipo ? 'Ver todos los documentos' : 'Ver sólo ' + t.t) + '" d="M200 200 L' + x1 + ' ' + y1 + ' A' + R + ' ' + R + ' 0 ' + (ancho > 180 ? 1 : 0) + ' 1 ' + x2 + ' ' + y2 + ' Z"/>';
        });
        s += aros.map(a => { const [x, y] = pol(a[0], 0); return '<text class="vig-rtxt" x="' + (Number(x) + 4) + '" y="' + (Number(y) + 11) + '">' + a[1] + '</text>'; }).join('');
        const pts = puntosRadar(gente, st.f.tipo).sort((a, b) => b.d.dias - a.d.dias);
        s += pts.map(p => {
            const [x, y] = pol(p.r, p.ang);
            const apaga = st.f.estado && p.d.estado !== st.f.estado;
            const col = { vencido: '#ff8a80', pronto: '#ffb15c', cerca: '#f6d976', vigente: '#7fd6cb' }[p.d.estado];
            return '<circle class="vig-pt" data-vig="punto" data-num="' + esc(p.num) + '" data-n="' + esc(p.nombre) + '" data-t="' + esc(TIPO[p.d.tipo].t + (p.d.tipo === 'curso' ? ' «' + p.d.texto + '»' : '') + ': ' + leyenda(p.d)) + '" cx="' + x + '" cy="' + y + '" r="' + (p.d.estado === 'vigente' ? 3.6 : 4.8) + '" fill="' + col + '"' + (apaga ? ' opacity=".16"' : '') + '/>';
        }).join('');
        // El nombre de cada tipo va fuera del círculo, en las esquinas.
        const lugar = [[392, 22, 'end'], [392, 380, 'end'], [8, 380, 'start'], [8, 22, 'start']];
        usados.forEach((t, i) => {
            const l = usados.length > 1 ? lugar[i] : lugar[3];
            s += '<text class="vig-rtip" x="' + l[0] + '" y="' + l[1] + '" text-anchor="' + l[2] + '">' + t.t + '</text><text class="vig-rnum" x="' + l[0] + '" y="' + (l[1] + 14) + '" text-anchor="' + l[2] + '">' + c[t.k] + ' en 90 días</text>';
        });
        return s + '</svg>';
    }

    function contarCerca(gente) {
        const c = { tia: 0, ine: 0, licencia: 0, curso: 0 };
        gente.forEach(p => p.docs.forEach(d => { if (d.dias != null && d.dias <= 90) c[d.tipo]++; }));
        return c;
    }

    function pintarCabecera() {
        const c = contar(st.personas);
        $('vig-res').textContent = st.personas.length + ' personas · ' + c.vencido + ' documentos vencidos · ' + c.pronto + ' vencen en 30 días';
        const el = $('colabVigModal');
        el.querySelectorAll('.vig-tabs button').forEach(b => { const on = b.dataset.k === st.vista; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
        el.querySelector('.vig-tabs [data-k="aprobar"]').hidden = !editor();
        $('vig-n').hidden = !st.sol.length;
        $('vig-n').textContent = st.sol.length;
        const a = $('vig-avisos');
        a.hidden = !editor() || !st.avisos;
        a.classList.toggle('on', Boolean(st.avisos && st.avisos.activo));
        a.querySelector('span').textContent = st.avisos && st.avisos.activo ? 'Avisos activados' : 'Avísame';
    }

    function pintarRadar() {
        const cu = $('vig-cu');
        const gente = deSub();
        const c = contar(gente, st.f.tipo);
        const meses = porMes(gente, st.hoy, st.f.tipo);
        const mayor = Math.max(1, ...meses.map(m => m.n));
        const subs = [...new Set(st.personas.map(p => p.sub).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
        const arriba = cu.scrollTop;
        cu.innerHTML = '<div class="vig-rej"><div class="vig-caja vig-radar" id="vig-radar">' + svgRadar(gente)
            + '<p class="vig-rpie" id="vig-pie">' + pieRadar() + '</p></div>'
            + '<div><div class="vig-tarj">' + ESTADOS.map(e => '<button type="button" class="vig-t' + (st.f.estado === e.k ? ' on' : '') + '" style="--c:' + e.c + '" data-vig="estado" data-k="' + e.k + '" aria-pressed="' + (st.f.estado === e.k) + '"><b>' + c[e.k] + '</b><span><i class="fas ' + e.i + ' me-1" style="color:' + e.c + '" aria-hidden="true"></i>' + e.t + '</span><small>' + e.d + '</small></button>').join('') + '</div>'
            + '<div class="vig-caja vig-meses" role="group" aria-label="Cuántos vencen cada mes">' + meses.map(m => '<button type="button" data-vig="mes" data-k="' + m.k + '"' + (m.n ? '' : ' disabled') + (st.f.mes === m.k ? ' class="on" aria-pressed="true"' : '') + ' title="' + m.n + ' vencen en ' + m.t + ' ' + m.a + '">' + (m.n ? '<em>' + m.n + '</em>' : '') + '<i style="height:' + Math.round((m.n / mayor) * 52) + 'px"></i>' + m.t + '</button>').join('') + '</div>'
            + '<div class="vig-fil"><button type="button" class="vig-chip' + (st.f.tipo ? '' : ' on') + '" data-vig="tipo" data-k="">Todos</button>'
            + TIPOS.map(t => '<button type="button" class="vig-chip' + (st.f.tipo === t.k ? ' on' : '') + '" data-vig="tipo" data-k="' + t.k + '"><i class="fas ' + t.i + ' me-1" aria-hidden="true"></i>' + t.t + '</button>').join('')
            + '<div class="vig-sub"><select id="vig-sub" class="form-select" aria-label="Subdirección"><option value="">Todas las subdirecciones</option>' + subs.map(s => '<option value="' + esc(s) + '"' + (st.f.sub === s ? ' selected' : '') + '>' + esc(s) + '</option>').join('') + '</select></div>'
            + '<input type="search" id="vig-q" placeholder="Buscar persona, puesto o área…" aria-label="Buscar" autocomplete="off" value="' + esc(st.f.q || '') + '"></div>'
            + '<div id="vig-lista"></div></div></div>';
        if (root.ComboBonito) root.ComboBonito.mejorar($('vig-sub'));
        cu.scrollTop = arriba;
        pintarLista();
    }

    function pieRadar() {
        return 'En el centro, lo vencido. Mientras más afuera, más falta.<br>Toca un punto para ver de quién es' + (st.f.tipo ? ', o el radar para ver todos.' : ', o una parte para ver sólo ese documento.');
    }

    function iniciales(n) { const p = txt(n).split(' ').filter(Boolean); return ((p[0] || '?')[0] + ((p[1] || '')[0] || '')).toUpperCase(); }

    function htmlDoc(d) {
        const e = ESTADO[d.estado] || ESTADO.sin_dato;
        return '<span class="vig-doc" style="--c:' + e.c + '" title="' + esc(e.uno) + '"><b><i class="fas ' + e.i + ' me-1" aria-hidden="true"></i>' + TIPO[d.tipo].t.replace('Cursos', 'Curso') + '</b> ' + esc((d.tipo === 'curso' ? d.texto + ': ' : '') + leyenda(d)) + '</span>';
    }

    function pintarLista() {
        const l = $('vig-lista');
        if (!l) return;
        const lista = filtrar(st.personas, st.f);
        const hay = st.f.estado || st.f.tipo || st.f.mes || st.f.sub || st.f.q;
        const docs = lista.reduce((s, x) => s + x.docs.length, 0);
        if (!lista.length) {
            l.innerHTML = '<div class="vig-caja vig-vacio"><i class="fas fa-circle-check" aria-hidden="true"></i>' + (hay ? 'Nadie con esos filtros.<br><button type="button" class="vig-btn mt-2" data-vig="quitar">Quitar filtros</button>' : 'No hay personas en el directorio.') + '</div>';
            return;
        }
        const ver = lista.slice(0, st.cuantas);
        l.innerHTML = '<div class="vig-cuenta"><span><b>' + lista.length + '</b> persona' + (lista.length === 1 ? '' : 's') + ' · <b>' + docs + '</b> documento' + (docs === 1 ? '' : 's') + '</span>'
            + (hay ? '<button type="button" class="vig-btn" data-vig="quitar"><i class="fas fa-filter-circle-xmark me-1" aria-hidden="true"></i>Quitar filtros</button>' : '')
            + (editor() ? '<button type="button" class="vig-btn pri vig-qr-todos" data-vig="qr-todos"><i class="fas fa-qrcode me-1" aria-hidden="true"></i>Hojas con QR para ' + (lista.length === 1 ? 'esta persona' : 'estas ' + lista.length) + '</button>' : '') + '</div>'
            + '<div class="vig-caja">' + ver.map(x => '<div class="vig-fila' + (st.luz === x.p.num ? ' vig-luz' : '') + '" data-num="' + esc(x.p.num) + '"><span class="vig-ini" style="--c:' + (ESTADO[x.peor.estado] || ESTADO.sin_dato).c + '" aria-hidden="true">' + esc(iniciales(x.p.nombre)) + '</span>'
                + '<div class="vig-quien"><b>' + esc(x.p.nombre) + '</b><small>' + esc([x.p.puesto, x.p.ger || x.p.sub].filter(Boolean).join(' · ') || 'Sin área capturada') + '</small></div>'
                + '<div class="vig-docs">' + x.docs.map(htmlDoc).join('') + '</div>'
                + '<div class="vig-acc"><button type="button" data-vig="ficha" data-num="' + esc(x.p.num) + '" title="Ver su ficha"><i class="fas fa-address-card" aria-hidden="true"></i> Ficha</button>'
                + (editor() && x.p.num ? '<button type="button" data-vig="qr" data-num="' + esc(x.p.num) + '" title="QR para que corrija sus datos"><i class="fas fa-qrcode" aria-hidden="true"></i> QR</button>' : '') + '</div></div>').join('') + '</div>'
            + (lista.length > ver.length ? '<button type="button" class="vig-btn vig-mas" data-vig="mas">Ver ' + Math.min(60, lista.length - ver.length) + ' más (faltan ' + (lista.length - ver.length) + ')</button>' : '');
    }

    function ponerTipo(k) { st.f.tipo = st.f.tipo === k ? '' : k; st.cuantas = 60; pintarRadar(); }

    /* ---------- Por aprobar ---------- */

    const CAMPO = { tia: 'TIA', ine: 'INE', licencia: 'Licencia' };
    // Fotos que puede traer cada documento: cómo las guarda db/colab_vigencias.sql, el tipo con
    // que se suben (js/employee-document-upload.js) y el campo de la ficha donde quedan.
    const FOTOS = [
        { t: 'foto_tia', de: 'tia', kind: 'credential', campo: 'foto_cred', n: 'Foto de la TIA' },
        { t: 'foto_ine', de: 'ine', kind: 'ine_front', campo: 'foto_ine', n: 'INE, frente' },
        { t: 'foto_ine_rev', de: 'ine', kind: 'ine_back', campo: 'foto_ine_rev', n: 'INE, atrás' },
        { t: 'foto_licencia', de: 'licencia', kind: 'license', campo: 'foto_licencia', n: 'Foto de la licencia' },
    ];
    const FOTO = Object.fromEntries(FOTOS.map(f => [f.t, f]));
    const persona = num => st.personas.find(p => p.num === num);
    const fotosDe = id => st.fotos[id] || {};   // { foto_tia: '' (sin cargar) | 'data:image/…' }

    async function traerFoto(id, tipo) {
        if (fotosDe(id)[tipo]) return fotosDe(id)[tipo];
        const c = await st.ctx.cliente();
        const { data, error } = await c.from('colab_vigencias_fotos').select('tipo,imagen').eq('solicitud_id', id).eq('tipo', tipo).limit(1);
        if (error) throw error;
        const v = data && data[0] && data[0].imagen;
        if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v || '')) throw new Error('esa foto ya no está');
        if (st.fotos[id]) st.fotos[id][tipo] = v;
        return v;
    }

    /** Las miniaturas se piden cuando su tarjeta está a la vista: son fotos, pesan. */
    let _ojo = null;
    function cargarMiniaturas() {
        if (_ojo) _ojo.disconnect();
        const cargar = async b => {
            const id = Number(b.closest('.vig-sol').dataset.id), t = b.dataset.t;
            try {
                const v = await traerFoto(id, t);
                b.innerHTML = '<img alt="" src="' + v + '">';
            } catch (_) { b.textContent = 'No se pudo cargar. Toca para reintentar.'; }
        };
        const faltan = [...$('vig-cu').querySelectorAll('.vig-mini')].filter(b => !b.querySelector('img'));
        if (!root.IntersectionObserver) { faltan.forEach(cargar); return; }
        _ojo = new root.IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { _ojo.unobserve(e.target); cargar(e.target); } }), { root: $('vig-cu'), rootMargin: '300px' });
        faltan.forEach(b => _ojo.observe(b));
    }

    async function verFoto(b) {
        const art = b.closest('.vig-sol');
        const s = st.sol.find(x => x.id === Number(art.dataset.id));
        const f = FOTO[b.dataset.t];
        if (!s || !f) return;
        try {
            const v = await traerFoto(s.id, f.t);
            if (!b.querySelector('img')) b.innerHTML = '<img alt="" src="' + v + '">';
            const p = persona(s.num_empleado);
            const dice = s.campos && s.campos[f.de] != null ? 'Escribió: <b>' + esc(leerEnviado(f.de, s.campos[f.de])) + '</b>. Comprueba que sea lo que dice la foto.' : 'No cambió la fecha; sólo mandó la foto.';
            dialogo('<h6>' + esc(f.n) + ' · ' + esc(p ? p.nombre : 'No. ' + s.num_empleado) + '</h6><p>' + dice + '</p><img src="' + v + '" alt="' + esc(f.n) + '">'
                + '<div class="vig-dlg-pie"><button type="button" class="vig-btn pri" data-vig="cerrar-dlg">Cerrar</button></div>').firstElementChild.classList.add('vig-grande');
            // Queda en la bitácora quién vio el documento de quién.
            if (typeof root.colabBitacora === 'function') root.colabBitacora('documento', s.num_empleado, { titulo: f.n + ', por aprobar' });
        } catch (err) { aviso('No se pudo abrir la foto: ' + mensaje(err), true); }
    }

    function archivoDe(dataUrl) {
        const bin = root.atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
        const u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return new root.File([u], 'foto.jpg', { type: 'image/jpeg' });
    }

    function pintarAprobar() {
        const cu = $('vig-cu');
        if (st.solOk === false) { cu.innerHTML = '<div class="vig-caja vig-vacio vig-aprob"><i class="fas fa-database" aria-hidden="true"></i>' + SIN_SQL + '</div>'; return; }
        if (!st.sol.length) {
            cu.innerHTML = '<div class="vig-caja vig-vacio vig-aprob"><i class="fas fa-inbox" aria-hidden="true"></i>No hay correcciones por aprobar.<br>Cuando alguien corrija sus datos con su QR, aparecerá aquí. Su ficha no cambia hasta que la apruebes.</div>';
            return;
        }
        cu.innerHTML = '<div class="vig-aprob">' + st.sol.map(s => {
            const p = persona(s.num_empleado);
            const c = new Date(s.creado_en);
            return '<article class="vig-caja vig-sol" data-id="' + s.id + '"><div class="vig-sol-cab"><span class="vig-ini" style="--c:#0d2152" aria-hidden="true">' + esc(iniciales(p ? p.nombre : '?')) + '</span>'
                + '<div class="vig-quien"><b>' + esc(p ? p.nombre : 'No. ' + s.num_empleado) + '</b><small>' + esc(p ? [p.puesto, p.ger || p.sub].filter(Boolean).join(' · ') : 'Ya no está entre el personal activo') + '</small></div>'
                + '<time>' + fechaCorta(c) + '</time>' + (p ? '<button type="button" class="vig-btn" data-vig="ficha" data-num="' + esc(p.num) + '"><i class="fas fa-address-card me-1" aria-hidden="true"></i>Comparar con su ficha</button>' : '') + '</div>'
                + '<div class="mt-2">' + Object.keys(CAMPO).map(k => {
                    const cambia = s.campos && s.campos[k] != null;
                    const suyas = FOTOS.filter(f => f.de === k && f.t in fotosDe(s.id));
                    if (!cambia && !suyas.length) return '';
                    const d = p && p.docs.find(x => x.tipo === k);
                    const hoy = d && d.texto && d.estado !== 'sin_dato' ? (d.estado === 'revisar' ? d.texto : leyenda(d).split(' · ')[0]) : 'Sin dato';
                    const tiras = suyas.length ? '<div class="vig-fotos">' + suyas.map(f => '<div class="vig-foto"><button type="button" class="vig-mini" data-vig="foto" data-t="' + f.t + '" aria-label="Ver en grande: ' + f.n + '">'
                        + (fotosDe(s.id)[f.t] ? '<img alt="" src="' + fotosDe(s.id)[f.t] + '">' : 'Cargando…') + '</button><label><input type="checkbox" data-campo="' + f.t + '" checked> ' + f.n + '</label></div>').join('') + '</div>' : '';
                    const vencida = cambia && leerDocumento(k, s.campos[k], st.hoy, 'si').estado === 'vencido';
                    if (!cambia) return '<div class="vig-grupo"><div class="vig-cambio"><span></span><span class="fw-bold">' + CAMPO[k] + '</span><del>' + esc(hoy) + '</del><span></span><span class="text-secondary">Sólo mandó la foto</span></div>' + tiras + '</div>';
                    return '<div class="vig-grupo"><label class="vig-cambio"><input type="checkbox" data-campo="' + k + '" checked aria-label="Aprobar ' + CAMPO[k] + '"><span class="fw-bold">' + CAMPO[k] + '</span><del>' + esc(hoy) + '</del><i class="fas fa-arrow-right text-secondary" aria-hidden="true"></i><b>' + esc(leerEnviado(k, s.campos[k])) + (vencida ? '<small class="vig-ya"><i class="fas fa-triangle-exclamation me-1" aria-hidden="true"></i>Ya venció</small>' : '') + '</b></label>' + tiras + '</div>';
                }).join('') + '</div>'
                + '<div class="vig-sol-pie"><input type="text" maxlength="400" placeholder="Nota para la persona (por ejemplo: no coincide con tu credencial)" aria-label="Nota para la persona">'
                + '<button type="button" class="vig-btn" data-vig="regresar">No aprobar</button><button type="button" class="vig-btn ok" data-vig="aprobar"><i class="fas fa-check me-1" aria-hidden="true"></i>Aprobar lo marcado</button></div></article>';
        }).join('') + '</div>';
        cargarMiniaturas();
    }

    async function resolver(art, aprobar) {
        const id = Number(art.dataset.id);
        const campos = aprobar ? [...art.querySelectorAll('input[data-campo]:checked')].map(x => x.dataset.campo) : [];
        const nota = art.querySelector('.vig-sol-pie input').value.trim();
        if (aprobar && !campos.length) { aviso('Marca al menos uno para aprobar, o toca «No aprobar».', true); return; }
        if (!aprobar && !nota) { aviso('Escribe por qué, para que la persona sepa qué corregir.', true); art.querySelector('.vig-sol-pie input').focus(); return; }
        const bs = [...art.querySelectorAll('button')];
        bs.forEach(b => { b.disabled = true; });
        const elegidas = campos.filter(k => FOTO[k]).map(k => FOTO[k]);
        const sol = st.sol.find(s => s.id === id);
        const almacen = root.employeeDocumentUpload;
        const subidas = [];
        let c = null, preguntada = false;
        try {
            c = await st.ctx.cliente();
            const pedido = { p_visto: sol.creado_en, p_id: id, p_campos: campos, p_nota: nota || null, p_nombre: st.ctx.usuario ? st.ctx.usuario() : null };
            if (elegidas.length) {
                if (!almacen) throw new Error('no se cargó lo necesario para guardar las fotos. Recarga la página');
                aviso(elegidas.length === 1 ? 'Guardando la foto…' : 'Guardando las fotos…');
                for (const f of elegidas) {
                    const r = await almacen.upload({ client: c, file: archivoDe(await traerFoto(id, f.t)), employeeNumber: sol.num_empleado, kind: f.kind });
                    subidas.push({ f, ref: r.storageReference });
                }
                pedido.p_fotos = Object.fromEntries(subidas.map(x => [x.f.t, x.ref]));
            }
            preguntada = true;
            const { data, error } = await c.rpc('colab_vigencias_resolver', pedido);
            if (error) throw error;
            if (campos.length && st.ctx.alAprobar) {
                const cambios = { vig_credencial: data.tia, vig_ine: data.ine, vig_licencia: data.licencia, licencia: data.tiene_licencia };
                subidas.forEach(x => { cambios[x.f.campo] = x.ref; });
                st.ctx.alAprobar(data.num, cambios);
            }
            // La foto anterior ya no se usa; igual que al cambiarla desde la ficha.
            subidas.forEach(x => { const v = (data.anteriores || {})[x.f.t]; if (v && almacen.isStorageReference(v)) almacen.remove(c, v, x.f.kind).catch(() => false); });
            delete st.fotos[id];
            st.sol = st.sol.filter(s => s.id !== id);
            calcular();
            pintar();
            aviso(campos.length ? 'Listo: la ficha ya quedó actualizada.' : 'Listo: la persona verá tu nota al abrir su QR.');
        } catch (err) {
            bs.forEach(b => { b.disabled = false; });
            // Si no se guardó, lo subido sobra. Si se cortó la conexión pudo haber quedado guardado: no se borra.
            if (!preguntada || err.code) subidas.forEach(x => almacen.remove(c, x.ref, x.f.kind).catch(() => false));
            aviso('No se guardó: ' + ((err && err.userMessage) || mensaje(err)), true);
            if (/ya la revis|algo nuevo/.test(mensaje(err))) { await cargarSolicitudes(); pintar(); }
        }
    }

    /* ---------- Los QR ---------- */

    function cerrarDlg() { const d = $('vig-dlg'); d.hidden = true; d.innerHTML = ''; }
    function dialogo(html) {
        const d = $('vig-dlg');
        d.innerHTML = '<div role="dialog" aria-modal="true">' + html + '</div>';
        d.hidden = false;
        const b = d.querySelector('button');
        if (b) b.focus();
        return d;
    }

    async function pedirLlaves(nums) {
        const c = await st.ctx.cliente();
        const { data, error } = await c.rpc('colab_vigencias_enlaces_crear', { p_nums: nums, p_dias: 30 });
        if (error) throw new Error(faltaSql(error) ? SIN_SQL : mensaje(error));
        return data || [];
    }

    /** El QR se dibuja en este equipo; la dirección no se manda a ningún otro servicio. */
    function dibujarQr(texto, lado) {
        const caja = root.document.createElement('div');
        // eslint-disable-next-line no-new
        new root.QRCode(caja, { text: texto, width: lado, height: lado, colorDark: '#0d2152', colorLight: '#ffffff', correctLevel: root.QRCode.CorrectLevel.M });
        const cv = caja.querySelector('canvas');
        return cv && cv.toDataURL ? cv.toDataURL('image/png') : (caja.querySelector('img') || {}).src || '';
    }

    async function qrDe(num) {
        const p = persona(num);
        if (!p) return;
        if (!root.QRCode) { aviso('No se pudo cargar lo necesario para dibujar el QR. Recarga la página.', true); return; }
        aviso('Preparando el QR…');
        try {
            const [r] = await pedirLlaves([num]);
            if (!r) throw new Error('esa persona no está como Activo en el directorio');
            const url = direccionQr(r.llave);
            dialogo('<h6>QR de ' + esc(p.nombre) + '</h6><p>Que lo escanee con su teléfono. Le pedirá su <b>número de empleado</b> y podrá actualizar la fecha y la foto de su TIA, su INE y su licencia.</p>'
                + '<div class="vig-qr"><img src="' + dibujarQr(url, 240) + '" width="240" height="240" alt="Código QR"></div>'
                + '<p>Sirve hasta el <b>' + fechaCorta(new Date(r.expira)) + '</b>. Lo que mande queda «Por aprobar».</p>'
                + '<div class="vig-dlg-pie"><button type="button" class="vig-btn" data-vig="copiar" data-url="' + esc(url) + '"><i class="fas fa-link me-1" aria-hidden="true"></i>Copiar enlace</button>'
                + '<button type="button" class="vig-btn" data-vig="imprimir-uno"><i class="fas fa-print me-1" aria-hidden="true"></i>Imprimir</button><button type="button" class="vig-btn pri" data-vig="cerrar-dlg">Listo</button></div>');
            st.imprimir = [{ p, url, expira: r.expira }];
            $('vig-toast').classList.remove('on');
        } catch (err) { aviso('No se pudo generar: ' + mensaje(err), true); }
    }

    const POR_VEZ = 150;
    function qrTodos() {
        const lista = filtrar(st.personas, st.f).map(x => x.p).filter(p => p.num);
        const n = Math.min(lista.length, POR_VEZ);
        st.lote = lista.slice(0, POR_VEZ).map(p => p.num);
        dialogo('<h6>Hojas con QR para ' + n + (n === 1 ? ' persona' : ' personas') + '</h6><p>Salen seis por hoja, con el nombre y el área de cada quien, para recortar y repartir. Cada QR es de una sola persona y sirve 30 días.</p>'
            + '<p>No llevan el número de empleado: es lo que se le pide al abrirlo.</p>'
            + (lista.length > POR_VEZ ? '<p><b>Son ' + lista.length + ':</b> se preparan las primeras ' + POR_VEZ + '. Filtra por subdirección para hacerlo por partes.</p>' : '')
            + '<div class="vig-dlg-pie"><button type="button" class="vig-btn" data-vig="cerrar-dlg">Cancelar</button><button type="button" class="vig-btn pri" data-vig="imprimir-lote"><i class="fas fa-print me-1" aria-hidden="true"></i>Preparar e imprimir</button></div>');
    }

    async function imprimirLote(b) {
        if (!root.QRCode) { aviso('No se pudo cargar lo necesario para dibujar el QR. Recarga la página.', true); return; }
        b.disabled = true;
        b.textContent = 'Preparando…';
        try {
            const r = await pedirLlaves(st.lote);
            const m = new Map(r.map(x => [x.num, x]));
            const listos = st.lote.filter(n => m.has(n)).map(n => ({ p: persona(n), url: direccionQr(m.get(n).llave), expira: m.get(n).expira }));
            if (!listos.length) throw new Error('ninguna está como Activo en el directorio');
            cerrarDlg();
            imprimir(listos);
        } catch (err) { cerrarDlg(); aviso('No se pudo preparar: ' + mensaje(err), true); }
    }

    function hojas(lista) {
        const t = x => '<div class="q"><img src="' + dibujarQr(x.url, 300) + '" alt=""><div><h2>' + esc(x.p.nombre) + '</h2><p class="a">' + esc(x.p.ger || x.p.sub || '') + '</p>'
            + '<p>Revisa hasta cuándo valen tu <b>TIA</b>, tu <b>INE</b> y tu <b>licencia</b>.</p><ol><li>Escanea el código con tu teléfono.</li><li>Escribe tu número de empleado.</li><li>Actualiza la fecha, toma la foto y envía.</li></ol>'
            + '<p class="p">Es sólo para ti. Sirve hasta el ' + fechaCorta(new Date(x.expira)) + '.</p></div></div>';
        return '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>QR para revisar vigencias</title><style>'
            + '@page{size:letter;margin:10mm}*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#1e293b}'
            + '.h{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:83mm;gap:0}.q{border:1px dashed #94a3b8;padding:5mm;display:flex;gap:4mm;align-items:center;break-inside:avoid;overflow:hidden}'
            + '.q img{width:38mm;height:38mm;flex:none}h2{font-size:11.5pt;margin:0 0 1mm;color:#0d2152;line-height:1.15}p{font-size:8.6pt;margin:0 0 1.5mm;line-height:1.3}.a{color:#475569}ol{margin:0 0 1.5mm;padding-left:4.5mm;font-size:8.6pt;line-height:1.35}.p{font-size:7.6pt;color:#64748b}'
            + '</style></head><body><div class="h">' + lista.map(t).join('') + '</div></body></html>';
    }

    function imprimir(lista) {
        const viejo = $('vig-marco');
        if (viejo) viejo.remove();
        const f = root.document.createElement('iframe');
        f.id = 'vig-marco';
        f.setAttribute('aria-hidden', 'true');
        f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
        f.onload = () => setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (_) { aviso('Tu navegador no dejó imprimir.', true); } }, 250);
        f.srcdoc = hojas(lista);
        root.document.body.appendChild(f);
    }

    /* ---------- Avisos ---------- */

    const MOTIVO = {
        bloqueado: 'Este navegador tiene bloqueadas las notificaciones: permítelas en el candado de la barra de direcciones.',
        ios_instalar: 'En iPhone primero agrega la plataforma a tu pantalla de inicio y ábrela desde ahí.',
        sin_soporte: 'Este navegador no puede recibir notificaciones. Usa Chrome o Edge, o la app AIFA Ops en Android.',
        local: 'Las notificaciones sólo funcionan en la página publicada.',
        sin_permiso: 'No se dio permiso para las notificaciones.',
    };

    function dialogoAvisos() {
        const on = st.avisos && st.avisos.activo;
        dialogo('<h6><i class="fas fa-bell me-2" style="color:#a16207" aria-hidden="true"></i>Avisos de vencimientos</h6>'
            + '<p>Los <b>lunes a las 8:00</b> te llega un solo aviso con cuántos documentos vencen esa semana y en 30 días. También el día en que llegue una corrección por aprobar.</p>'
            + '<p>Trae sólo cuentas, sin nombres: el aviso se ve aunque el teléfono esté bloqueado.</p>'
            + '<div class="vig-dlg-pie"><button type="button" class="vig-btn" data-vig="cerrar-dlg">Cerrar</button>'
            + (on ? '<button type="button" class="vig-btn" data-vig="avisos-no">Ya no quiero avisos</button>' : '<button type="button" class="vig-btn pri" data-vig="avisos-si">Activar avisos</button>') + '</div>');
    }

    async function elegirAvisos(si) {
        cerrarDlg();
        try {
            const c = await st.ctx.cliente();
            const { data, error } = await c.rpc('colab_vigencias_avisos_elegir', { p_activo: si });
            if (error) throw error;
            st.avisos = data;
            pintarCabecera();
            if (!si) { aviso('Ya no te llegarán avisos de vencimientos.'); return; }
            let r = { ok: true };
            if (root.AifaPush && (await root.AifaPush.estado()) !== 'activo') r = await root.AifaPush.activar();
            if (r && r.ok) aviso('Listo: te avisaremos los lunes a las 8:00.');
            else aviso('Quedaron activados, pero este equipo no los recibe. ' + ((r && MOTIVO[r.motivo]) || ''), true);
        } catch (err) { aviso(faltaSql(err) ? SIN_SQL : 'No se pudo guardar: ' + mensaje(err), true); }
    }

    /* ---------- Cargar y pintar ---------- */

    function calcular() {
        st.hoy = new Date();
        st.personas = evaluar(st.ctx.gente(), { get: st.ctx.get, licencia2: st.ctx.licencia2, cursos: st.cursos, hoy: st.hoy });
    }

    function pintar() {
        pintarCabecera();
        if (st.vista === 'aprobar') pintarAprobar(); else pintarRadar();
    }

    async function cargarSolicitudes() {
        if (!editor()) { st.sol = []; return; }
        try {
            const c = await st.ctx.cliente();
            const { data, error } = await c.from('colab_vigencias_solicitudes').select('id,num_empleado,campos,creado_en').eq('estado', 'pendiente').order('creado_en', { ascending: true }).limit(500);
            if (error) throw error;
            st.sol = data || [];
            st.solOk = true;
            st.fotos = {};
            // Sólo cuáles hay; la imagen se pide al verla. Si falta la tabla, se sigue sin fotos.
            const fo = st.sol.length ? await c.from('colab_vigencias_fotos').select('solicitud_id,tipo').limit(2000) : { data: [] };
            if (!fo.error) (fo.data || []).forEach(f => { if (FOTO[f.tipo]) (st.fotos[f.solicitud_id] = st.fotos[f.solicitud_id] || {})[f.tipo] = ''; });
            const a = await c.rpc('colab_vigencias_avisos_mios');
            st.avisos = a.error ? null : a.data;
        } catch (_) { st.sol = []; st.solOk = false; st.avisos = null; }
    }

    async function cargarCursos() {
        try {
            const c = await st.ctx.cliente();
            const { data, error } = await c.from('colab_cursos').select('num_empleado,nombre,es_recurrente,frecuencia_dias,fecha_realizacion').eq('es_recurrente', true).limit(5000);
            st.cursos = error ? [] : data || [];
        } catch (_) { st.cursos = []; }
    }

    function tocar(e) {
        const d = $('vig-dlg');
        if (e.target === d) { cerrarDlg(); return; }
        const b = e.target.closest('[data-vig]');
        if (!b) return;
        const a = b.dataset.vig, k = b.dataset.k;
        if (a === 'vista') { st.vista = k; pintar(); $('vig-cu').scrollTop = 0; } else if (a === 'estado') { st.f.estado = st.f.estado === k ? '' : k; st.f.mes = ''; st.cuantas = 60; pintarRadar(); } else if (a === 'mes') { st.f.mes = st.f.mes === k ? '' : k; st.f.estado = ''; st.cuantas = 60; pintarRadar(); } else if (a === 'tipo') { st.f.tipo = k; st.cuantas = 60; pintarRadar(); } else if (a === 'sector') ponerTipo(k);
        else if (a === 'quitar') { st.f = {}; st.cuantas = 60; pintarRadar(); } else if (a === 'mas') { st.cuantas += 60; pintarLista(); } else if (a === 'punto') irAPunto(b);
        else if (a === 'ficha') verFicha(b.dataset.num);
        else if (a === 'foto') verFoto(b);
        else if (a === 'qr') qrDe(b.dataset.num);
        else if (a === 'qr-todos') qrTodos();
        else if (a === 'imprimir-lote') imprimirLote(b);
        else if (a === 'imprimir-uno') imprimir(st.imprimir);
        else if (a === 'copiar') copiar(b.dataset.url);
        else if (a === 'cerrar-dlg') cerrarDlg();
        else if (a === 'aprobar' || a === 'regresar') resolver(b.closest('.vig-sol'), a === 'aprobar');
        else if (a === 'avisos') dialogoAvisos();
        else if (a === 'avisos-si' || a === 'avisos-no') elegirAvisos(a === 'avisos-si');
    }

    async function copiar(url) {
        try { await root.navigator.clipboard.writeText(url); aviso('Enlace copiado. Mándaselo sólo a esa persona.'); } catch (_) { aviso('No se pudo copiar en este navegador.', true); }
    }

    /** Un punto del radar: se busca a la persona en la lista y se lleva la vista ahí. */
    function irAPunto(b) {
        const num = b.dataset.num;
        const p = persona(num);
        if (!p) return;
        $('vig-pie').innerHTML = '<b>' + esc(b.dataset.n) + '</b><br>' + esc(b.dataset.t);
        st.luz = num;
        st.f.q = '';
        const q = $('vig-q');
        if (q) q.value = '';
        const i = filtrar(st.personas, st.f).findIndex(x => x.p.num === num);
        if (i < 0) { st.f = { sub: st.f.sub, tipo: st.f.tipo }; pintarRadar(); irAPunto(b); return; }
        st.cuantas = Math.max(st.cuantas, i + 10);
        pintarLista();
        const f = [...$('vig-lista').querySelectorAll('.vig-fila')].find(x => x.dataset.num === num);
        if (f) {
            const cu = $('vig-cu');
            cu.scrollTop += f.getBoundingClientRect().top - cu.getBoundingClientRect().top - cu.clientHeight / 2;
        }
    }

    function verFicha(num) {
        const p = persona(num);
        if (!p || !st.ctx.verFicha) return;
        if (root.bootstrap) root.bootstrap.Modal.getOrCreateInstance($('colabVigModal')).hide();
        st.ctx.verFicha(p.registro);
    }

    /**
     * ctx (lo pone index.html): gente() → registros activos · get(r, clave) · licencia2(r)
     *   cliente() · puedeEditar · usuario() · verFicha(r) · alAprobar(num, cambios) · contenedor
     * vista: 'radar' (por omisión) o 'aprobar'.
     */
    async function abrir(ctx, vista) {
        st.ctx = ctx;
        st.f = {};
        st.cuantas = 60;
        st.luz = null;
        st.vista = vista === 'aprobar' && ctx.puedeEditar ? 'aprobar' : 'radar';
        const el = crearModal();
        cerrarDlg();
        if (root.bootstrap) root.bootstrap.Modal.getOrCreateInstance(el).show();
        calcular();
        pintar();
        await Promise.all([cargarCursos(), cargarSolicitudes()]);
        calcular();
        pintar();
    }

    return Object.freeze({
        TIPOS, ESTADOS, leerFecha, leerDocumento, cursosDe, evaluar, contar, filtrar, puntosRadar, porMes, leyenda, plazo, fechaCorta, leerEnviado, direccionQr, hojas, abrir,
    });
});
