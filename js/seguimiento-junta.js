/* ============================================================================
   Seguimiento · Modo junta y «Tus pendientes de hoy»
   ----------------------------------------------------------------------------
   Modo junta: los pendientes a toda la pantalla, uno por uno y por
   subdirección, para revisarlos en la junta: validar, regresar o cambiar la
   fecha sin abrir la tarea. Al final queda el resumen de lo que se decidió,
   que también se descarga en PDF.

   Nada se guarda aquí: cada botón usa las mismas funciones (y los mismos
   permisos y avisos) de js/seguimiento.js, que le pasa un «puente».

   «Tus pendientes de hoy»: lo que abre el aviso de las 8:00 del teléfono
   (db/seguimiento_resumen_diario.sql): lo mío que vence hoy o ya venció y lo
   que espera mi validación.
   ============================================================================ */
(function (global) {
    'use strict';

    /* ------------------------------------------------------------------------
       Cálculos (sin pantalla): los usan las pruebas tal cual.
       ------------------------------------------------------------------------ */

    /* El orden en que se revisan: lo que más urge primero. */
    const GRUPOS = Object.freeze([
        { clave: 'vencida', nombre: 'Vencidas', uno: 'vencida', varios: 'vencidas', color: '#dc2626', ico: 'triangle-exclamation' },
        { clave: 'por_validar', nombre: 'Esperan validación', uno: 'por validar', varios: 'por validar', color: '#0e7f96', ico: 'stamp' },
        { clave: 'detenida', nombre: 'Incompletas o detenidas', uno: 'incompleta o detenida', varios: 'incompletas o detenidas', color: '#be123c', ico: 'circle-pause' },
        { clave: 'proxima', nombre: 'Próximas a vencer', uno: 'próxima a vencer', varios: 'próximas a vencer', color: '#d97706', ico: 'hourglass-half' },
        { clave: 'resto', nombre: 'A tiempo o sin fecha', uno: 'a tiempo', varios: 'a tiempo', color: '#16a34a', ico: 'circle-check' },
    ]);
    const GRUPO = Object.freeze(Object.fromEntries(GRUPOS.map(g => [g.clave, g])));
    const DIAS_PROXIMA = 7;

    /** En qué grupo se revisa una tarea, o null si ya está cerrada. */
    function grupoDe(C, t, hoy) {
        if (!C.estaAbierta(t)) return null;
        const s = C.situacion(t, hoy);
        if (s === 'por_validar') return 'por_validar';
        if (s === 'vencida') return 'vencida';
        if (t.estatus === 'incompleta' || t.estatus === 'detenida') return 'detenida';
        if (s === 'vence_hoy' || s === 'por_vencer') return 'proxima';
        const dias = C.diasEntre(hoy, t.fecha_limite);
        return dias != null && dias <= DIAS_PROXIMA ? 'proxima' : 'resto';
    }

    /** Las tareas de la junta en su orden. o: { subdireccion ('' = todas), todas (también las que van a tiempo) } */
    function armarCola(C, tareas, hoy, o) {
        const op = o || {};
        const peso = Object.fromEntries(GRUPOS.map((g, i) => [g.clave, i]));
        const fecha = t => t.fecha_limite || '9999-12-31';
        return tareas
            .filter(t => !op.subdireccion || t.subdireccion === op.subdireccion)
            .map(t => ({ t, g: grupoDe(C, t, hoy) }))
            .filter(x => x.g && (op.todas || x.g !== 'resto'))
            .sort((a, b) => peso[a.g] - peso[b.g] || (fecha(a.t) < fecha(b.t) ? -1 : fecha(a.t) > fecha(b.t) ? 1 : 0)
                || String(a.t.titulo || '').localeCompare(String(b.t.titulo || ''), 'es'))
            .map(x => x.t);
    }

    /** Cuántas hay de cada grupo: { vencida, por_validar, detenida, proxima, resto, revisar, total }. */
    function contarGrupos(C, tareas, hoy) {
        const n = Object.fromEntries(GRUPOS.map(g => [g.clave, 0]));
        tareas.forEach(t => { const g = grupoDe(C, t, hoy); if (g) n[g]++; });
        n.revisar = n.vencida + n.por_validar + n.detenida + n.proxima;
        n.total = n.revisar + n.resto;
        return n;
    }

    /* Lo que se decidió de cada tarea. */
    const DECISIONES = Object.freeze({
        validada: { uno: 'validada', varias: 'validadas', sello: 'Validada', color: '#15803d', ico: 'circle-check' },
        terminada: { uno: 'terminada', varias: 'terminadas', sello: 'Terminada', color: '#15803d', ico: 'circle-check' },
        entregada: { uno: 'entregada', varias: 'entregadas', sello: 'Entregada', color: '#0e7f96', ico: 'box-archive' },
        regresada: { uno: 'regresada', varias: 'regresadas', sello: 'Regresada', color: '#b45309', ico: 'reply' },
        fecha: { uno: 'con nueva fecha', varias: 'con nueva fecha', sello: 'Nueva fecha', color: '#1f5f99', ico: 'calendar-day' },
        sin_cambio: { uno: 'sin cambios', varias: 'sin cambios', sello: 'Sin cambios', color: '#64748b', ico: 'minus' },
    });

    /** «8 revisadas: 4 validadas, 2 regresadas, 2 con nueva fecha». */
    function textoResumen(conteo) {
        const total = Object.values(conteo).reduce((a, b) => a + b, 0);
        if (!total) return 'No se revisó ninguna tarea';
        const partes = Object.keys(DECISIONES).filter(k => conteo[k]).map(k => conteo[k] + ' ' + (conteo[k] === 1 ? DECISIONES[k].uno : DECISIONES[k].varias));
        const lista = partes.length > 1 ? partes.slice(0, -1).join(', ') + ' y ' + partes[partes.length - 1] : partes[0];
        return total + (total === 1 ? ' revisada: ' : ' revisadas: ') + lista;
    }

    /** Segundos → «4 min», «1 h 05 min». */
    function duracion(seg) {
        const m = Math.max(1, Math.round(seg / 60));
        return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min';
    }

    /** ¿A esta persona le falta algo en la tarea? Con subtareas repartidas, cuenta sólo lo
        suyo sin entregar (con su propia fecha); si no, la tarea completa. Devuelve la fecha
        que le toca ('' si no tiene) o null si no le falta nada. */
    function fechaQueMeToca(C, t, soyYo) {
        if (!C.estaAbierta(t) || t.estatus === 'por_validar') return null;
        const yo = C.personasDe(t).filter(soyYo);
        if (!yo.length) return null;
        const reparto = C.repartoDe(t);
        const mia = reparto.filter(r => yo.includes(r.persona));
        if (!mia.length) return t.fecha_limite || '';
        const faltan = mia.flatMap(r => r.faltan);
        if (!faltan.length) return null;
        return faltan.map(i => i.fecha || t.fecha_limite || '9999-12-31').sort()[0].replace('9999-12-31', '');
    }

    /**
     * «Tus pendientes de hoy»: igual que el aviso de las 8:00.
     * o: { soyYo(nombre), meToca(t), jefe (bool) }
     * Devuelve { mias: [{t, fecha, dias}], validar: [t], area: [{t, fecha, dias}] } (área: lo demás
     * vencido o para hoy, sólo para quien encabeza; las mías y las por validar no se repiten).
     */
    function pendientesDeHoy(C, tareas, hoy, o) {
        const mias = [], validar = [], area = [];
        const orden = (a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);
        tareas.forEach(t => {
            if (!C.estaAbierta(t)) return;
            if (t.estatus === 'por_validar') { if (o.meToca(t)) validar.push(t); return; }
            const f = fechaQueMeToca(C, t, o.soyYo);
            if (f && f <= hoy) { mias.push({ t, fecha: f, dias: C.diasEntre(hoy, f) }); return; }
            if (o.jefe && t.fecha_limite && t.fecha_limite <= hoy) area.push({ t, fecha: t.fecha_limite, dias: C.diasEntre(hoy, t.fecha_limite) });
        });
        return { mias: mias.sort(orden), validar, area: area.sort(orden) };
    }

    const nucleo = { GRUPOS, GRUPO, DECISIONES, grupoDe, armarCola, contarGrupos, textoResumen, duracion, fechaQueMeToca, pendientesDeHoy };
    if (typeof module === 'object' && module.exports) { module.exports = nucleo; if (typeof document === 'undefined') return; }

    /* ------------------------------------------------------------------------
       Pantalla
       ------------------------------------------------------------------------ */
    function crear(P) {
        const C = P.C, esc = P.esc;
        const $ = id => document.getElementById(id);
        const plural = (n, u, v) => n + ' ' + (n === 1 ? u : v);
        const atr = v => esc(v);

        // La junta en curso. Si se cierra a la mitad, se puede continuar.
        let j = null;
        let abierta = false;
        let opciones = { todas: false };
        let reloj = 0, avance = 0, previo = null, ocupado = false;

        const el = () => $('seg-junta');
        const tareas = () => P.tareas();
        const dela = sd => (sd ? (C.SUBDIR[sd] || { nombre: sd, corto: sd, color: '#12304f', icono: 'sitemap' })
            : { nombre: 'Toda la Dirección de Operación', corto: 'Toda la Dirección', color: '#12304f', icono: 'building' });

        function asegurar() {
            if (el()) return el();
            const d = document.createElement('div');
            d.id = 'seg-junta';
            d.className = 'segj';
            d.hidden = true;
            d.setAttribute('role', 'dialog');
            d.setAttribute('aria-modal', 'true');
            d.setAttribute('aria-label', 'Modo junta');
            d.tabIndex = -1;
            // Antes del panel y los menús del módulo: así se abren encima de la junta.
            const portal = $('seg-portal');
            portal.insertBefore(d, portal.firstChild);
            d.addEventListener('click', clic);
            let x0 = null, y0 = null;
            d.addEventListener('touchstart', e => { const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; }, { passive: true });
            d.addEventListener('touchend', e => {
                if (x0 == null || !j || j.vista !== 'tarea' || ocupado) return;
                const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
                x0 = null;
                if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2) ir(dx < 0 ? 1 : -1);
            }, { passive: true });
            return d;
        }

        function abrir() {
            const d = asegurar();
            previo = document.activeElement;
            abierta = true;
            d.hidden = false;
            document.documentElement.classList.add('segj-on');
            // Con una junta a medias se ofrece continuarla desde la portada.
            pintarPortada();
            d.focus();
            clearInterval(reloj);
            reloj = setInterval(() => { const r = $('segj-reloj'); if (r && j) r.textContent = tiempo(); }, 1000);
        }

        function cerrar() {
            const d = el();
            if (!abierta || !d) return;
            abierta = false;
            clearInterval(reloj);
            clearTimeout(avance);
            if (j && j.vista !== 'fin') j.pausa = Date.now();
            d.hidden = true;
            d.innerHTML = '';
            document.documentElement.classList.remove('segj-on');
            if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
            if (previo && previo.focus && document.contains(previo)) previo.focus();
        }

        const segundos = () => (j ? ((j.fin || Date.now()) - j.inicio - j.pausado) / 1000 : 0);
        function tiempo() {
            const s = Math.max(0, Math.floor(segundos()));
            const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
            return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
        }

        const cabeza = (sd, extra) => '<header class="segj-head">' +
            '<span class="segj-marca"><i class="fas fa-person-chalkboard"></i></span>' +
            '<span class="segj-tit"><b>Modo junta</b><small>' + esc(sd == null ? 'Elige qué van a revisar' : dela(sd).nombre) + '</small></span>' +
            // Las alas son imagen y el nombre es texto: en blanco se lee sobre el fondo oscuro.
            '<span class="segj-logo" role="img" aria-label="Aeropuerto Internacional Felipe Ángeles"><img src="images/aifa-alas.png" alt="" width="440" height="172"><small>Aeropuerto Internacional</small><b>Felipe Ángeles</b></span>' +
            (extra || '') +
            '<span class="segj-head-acc">' +
              (document.documentElement.requestFullscreen ? '<button type="button" class="segj-ib" data-j="pantalla" aria-label="Pantalla completa"' + P.tip('Pantalla completa', 'Para proyectarla en la junta.', { ico: 'expand' }) + '><i class="fas fa-expand"></i></button>' : '') +
              '<button type="button" class="segj-ib" data-j="cerrar" aria-label="Salir del modo junta"' + P.tip('Salir', 'Lo que ya decidiste queda guardado.', { kbd: 'Esc', ico: 'xmark' }) + '><i class="fas fa-xmark"></i></button>' +
            '</span></header>';

        /* ---------- Portada: de qué subdirección ---------- */
        function pintarPortada() {
            const d = el();
            const h = P.hoy();
            const lista = tareas();
            const areas = P.areas();
            const datos = areas.map(sd => ({ sd, n: contarGrupos(C, lista.filter(t => t.subdireccion === sd), h) }));
            const total = contarGrupos(C, lista, h);
            const cuantas = n => (opciones.todas ? n.total : n.revisar);
            const con = datos.filter(x => cuantas(x.n)).sort((a, b) => cuantas(b.n) - cuantas(a.n));
            const sin = datos.filter(x => !cuantas(x.n));
            const chips = n => GRUPOS.filter(g => n[g.clave] && (g.clave !== 'resto' || opciones.todas))
                .map(g => '<em style="--c:' + g.color + '"><i class="fas fa-' + g.ico + '"></i>' + n[g.clave] + ' ' + (n[g.clave] === 1 ? g.uno : g.varios) + '</em>').join('');
            const tarjeta = (sd, n, grande) => {
                const a = dela(sd);
                return '<button type="button" class="segj-area' + (grande ? ' is-grande' : '') + '" data-j="empezar" data-sd="' + atr(sd) + '" style="--c:' + a.color + '">' +
                    '<span class="segj-area-ico"><i class="fas fa-' + (a.icono || 'sitemap') + '"></i></span>' +
                    '<span class="segj-area-txt"><b>' + esc(a.nombre) + '</b><span class="segj-area-chips">' + chips(n) + '</span></span>' +
                    '<span class="segj-area-n"><b>' + cuantas(n) + '</b><small>' + (cuantas(n) === 1 ? 'tarea' : 'tareas') + '</small></span>' +
                    '<i class="fas fa-play segj-area-ir" aria-hidden="true"></i></button>';
            };
            const aMedias = j && j.vista !== 'fin' && j.cola.some(id => !j.hechas.has(id));
            d.className = 'segj is-portada';
            d.innerHTML = cabeza(null) + '<div class="segj-cuerpo"><div class="segj-portada">' +
                (aMedias ? '<button type="button" class="segj-seguir" data-j="continuar"><i class="fas fa-rotate-right"></i><span><b>Continuar donde se quedaron</b><small>' +
                    esc(dela(j.sd).corto) + ' · iban en la ' + (j.i + 1) + ' de ' + j.cola.length + '</small></span><i class="fas fa-arrow-right"></i></button>' : '') +
                (con.length
                    ? (areas.length > 1 ? tarjeta('', total, true) : '') + '<div class="segj-areas">' + con.map(x => tarjeta(x.sd, x.n)).join('') + '</div>'
                    : '<div class="segj-vacio"><span><i class="fas fa-mug-hot"></i></span><h3>' + (total.total ? 'Nada urgente que revisar' : 'Todavía no hay tareas') + '</h3><p>' +
                        (total.total ? 'No hay tareas vencidas, por validar ni próximas a vencer. Si quieren, revisen también las que van a tiempo.'
                            : 'Cuando las subdirecciones registren sus tareas, aquí aparecerán las vencidas, las que esperan validación y las próximas a vencer.') + '</p></div>') +
                '<div class="segj-opciones">' + (!total.total ? '' :
                  '<label class="segj-switch"><input type="checkbox" data-j-todas' + (opciones.todas ? ' checked' : '') + '><span></span>Incluir también las que van a tiempo o no tienen fecha' +
                    (total.resto ? ' <b>(' + total.resto + ')</b>' : '') + '</label>') +
                  (sin.length && con.length ? '<p class="segj-sin"><i class="fas fa-circle-check"></i>Sin nada que revisar: ' + sin.map(x => esc(dela(x.sd).corto)).join(', ') + '</p>' : '') +
                '</div></div></div>';
            const sw = d.querySelector('[data-j-todas]');
            if (sw) sw.addEventListener('change', () => { opciones.todas = sw.checked; pintarPortada(); el().querySelector('[data-j-todas]').focus(); });
        }

        function empezar(sd) {
            const cola = armarCola(C, tareas(), P.hoy(), { subdireccion: sd, todas: opciones.todas }).map(t => t.id);
            if (!cola.length) { pintarPortada(); return; }
            j = { sd, cola, i: 0, hechas: new Map(), vistas: new Set(), inicio: Date.now(), pausado: 0, pausa: 0, fin: 0, vista: 'tarea', filtro: '' };
            pintarTarea('entra');
        }

        function continuar() {
            if (!j) return;
            if (j.pausa) { j.pausado += Date.now() - j.pausa; j.pausa = 0; }
            j.vista = 'tarea';
            limpiarCola();
            if (!j.cola.length) { pintarPortada(); return; }
            pintarTarea('entra');
        }

        /** Las que alguien eliminó (o pasó a otra área) salen de la fila. */
        function limpiarCola() {
            const vivas = new Set(tareas().map(t => t.id));
            const antes = j.cola.slice(0, j.i).filter(id => !vivas.has(id) && !j.hechas.has(id)).length;
            j.cola = j.cola.filter(id => vivas.has(id) || j.hechas.has(id));
            j.i = Math.max(0, Math.min(j.i - antes, j.cola.length - 1));
        }

        const actual = () => (j ? P.buscar(j.cola[j.i]) : null);

        /* ---------- Una tarea ---------- */
        function plazo(t, h) {
            const n = C.diasEntre(h, t.fecha_limite);
            if (t.estatus === 'por_validar') {
                const ent = t.entregada_en ? C.diasEntre(C.aISO(new Date(t.entregada_en)), h) : null;
                return { cls: 'is-validar', ico: 'stamp', txt: 'Espera validación', sub: ent == null ? '' : ent <= 0 ? 'Se entregó hoy' : 'Desde hace ' + plural(ent, 'día', 'días') };
            }
            if (n == null) return { cls: 'is-sin', ico: 'calendar-xmark', txt: 'Sin fecha límite', sub: 'Conviene ponerle una' };
            const sub = 'Fecha límite: ' + C.fechaLarga(t.fecha_limite);
            if (n < 0) return { cls: 'is-vencida', ico: 'triangle-exclamation', txt: plural(-n, 'día de atraso', 'días de atraso'), sub };
            if (n === 0) return { cls: 'is-hoy', ico: 'bell', txt: 'Vence hoy', sub };
            return { cls: n <= DIAS_PROXIMA ? 'is-proxima' : 'is-tiempo', ico: 'calendar-day', txt: n === 1 ? 'Vence mañana' : 'Faltan ' + n + ' días', sub };
        }

        /** Qué botones se ven y cuáles sirven, según los permisos de quien está conectado. */
        function acciones(t) {
            const valida = P.puedeValidar(), toca = P.meToca(t), edita = P.puedeEditar();
            const cerrada = !C.estaAbierta(t);
            if (cerrada) return [];
            const a = [];
            if (t.estatus === 'por_validar') {
                a.push({ k: 'validar', txt: 'Validar', ico: 'circle-check', cls: 'is-ok', kbd: 'V', si: toca, no: 'Le toca validarla a ' + (P.quienValida(t) || 'otra persona') + '.' });
                a.push({ k: 'regresar', txt: 'Regresar', ico: 'reply', cls: 'is-mal', kbd: 'R', si: valida || toca, no: 'Sólo quien valida puede regresarla.' });
            } else {
                a.push(valida ? { k: 'terminar', txt: 'Dar por terminada', ico: 'circle-check', cls: 'is-ok', kbd: 'V', si: edita }
                    : { k: 'entregar', txt: 'Entregar', ico: 'box-archive', cls: 'is-ok', kbd: 'V', si: edita, no: 'Tu acceso es de solo consulta.' });
                a.push({ k: 'falta', txt: 'Falta algo', ico: 'circle-exclamation', cls: 'is-mal', kbd: 'R', si: valida && P.conIncompleta(), no: 'Sólo el Director o quien valida puede marcarla como incompleta.' });
            }
            a.push({ k: 'fecha', txt: t.fecha_limite ? 'Cambiar fecha' : 'Poner fecha', ico: 'calendar-day', cls: 'is-fecha', kbd: 'F', si: edita && P.puedeCambiarLimite(t), no: P.noLimite });
            return a;
        }

        function pintarTarea(mov) {
            const d = el();
            if (!d || !abierta) return;
            clearTimeout(avance);
            const t = actual();
            if (!t) {
                limpiarCola();
                if (!j.cola.length) { pintarFin(); return; }
                if (!actual()) { j.i = Math.min(j.i + 1, j.cola.length - 1); if (!actual()) { pintarFin(); return; } }
                pintarTarea(mov);
                return;
            }
            const h = P.hoy();
            j.vista = 'tarea';
            j.vistas.add(t.id);
            const a = dela(t.subdireccion), pl = plazo(t, h);
            const av = C.avanceChecklist(t);
            const subs = C.subtareasVistas(t).filter(Boolean);
            const evid = (Array.isArray(t.evidencias) ? t.evidencias : []).filter(x => x && x.path);
            const dec = j.hechas.get(t.id);
            const g = GRUPO[grupoDe(C, t, h)] || GRUPO.resto;
            const hechasN = j.hechas.size;
            const nota = t.estatus === 'por_validar' && t.entrega_nota ? { ico: 'pen-to-square', t: 'Lo que se hizo', txt: t.entrega_nota }
                : t.estatus === 'incompleta' && t.incompleta_nota ? { ico: 'circle-exclamation', t: 'Lo que faltó', txt: t.incompleta_nota }
                : t.estatus === 'detenida' && t.detenida_motivo ? { ico: 'circle-pause', t: 'Qué la detiene', txt: t.detenida_motivo }
                : t.descripcion ? { ico: 'align-left', t: 'De qué se trata', txt: t.descripcion } : null;
            const est = C.EST[t.estatus] || { nombre: t.estatus, color: '#64748b' };
            d.className = 'segj is-tarea ' + pl.cls;
            d.innerHTML = cabeza(j.sd,
                '<span class="segj-cuenta"><b>Tarea ' + (j.i + 1) + ' de ' + j.cola.length + '</b><small>' + esc(g.nombre) + '</small></span>' +
                '<span class="segj-reloj"><i class="far fa-clock"></i><span id="segj-reloj">' + tiempo() + '</span></span>') +
                '<div class="segj-pasos" role="group" aria-label="Tareas de la junta">' + j.cola.map((id, i) => {
                    const r = j.hechas.get(id);
                    const tt = P.buscar(id);
                    return '<button type="button" data-j="ir" data-i="' + i + '" class="' + (i === j.i ? 'is-aqui' : '') + (r ? ' is-hecha' : '') + '"' +
                        (r ? ' style="--c:' + DECISIONES[r.que].color + '"' : '') + ' aria-label="Tarea ' + (i + 1) + (r ? ', ' + DECISIONES[r.que].sello : '') + '"' +
                        P.tip(tt ? P.recortar(tt.titulo, 60) : 'Tarea ' + (i + 1), r ? DECISIONES[r.que].sello : 'Sin decidir') + '></button>';
                }).join('') + '</div>' +
                '<div class="segj-cuerpo"><article class="segj-tarea' + (mov ? ' mov-' + mov : '') + '" style="--c:' + a.color + '">' +
                  '<div class="segj-plazo ' + pl.cls + '"><i class="fas fa-' + pl.ico + '"></i><span><b>' + esc(pl.txt) + '</b>' + (pl.sub ? '<small>' + esc(pl.sub) + '</small>' : '') + '</span></div>' +
                  '<div class="segj-migas"><span class="segj-sd"><i class="fas fa-' + (a.icono || 'sitemap') + '"></i>' + esc(a.corto || a.nombre) + (t.gerencia ? ' · ' + esc(t.gerencia) : '') + '</span>' +
                    '<span>' + esc(C.folio(t)) + '</span><span class="segj-est" style="--e:' + est.color + '">' + esc(est.nombre) + '</span>' +
                    (t.prioridad === 'urgente' || t.prioridad === 'alta' ? '<span class="segj-prio"><i class="fas fa-flag"></i>Prioridad ' + esc(t.prioridad) + '</span>' : '') +
                    (t.referencia ? '<span><i class="fas fa-file-lines"></i>' + esc(t.referencia) + '</span>' : '') + '</div>' +
                  '<h2>' + esc(t.titulo) + '</h2>' +
                  '<div class="segj-quien">' + (P.responsables(t).length
                      ? P.responsables(t).slice(0, 6).map(r => '<span>' + P.avatar(r.persona) + '<span><b>' + esc(r.texto) + '</b>' + (r.sub ? '<small>' + esc(r.sub) + '</small>' : '') + '</span></span>').join('')
                      : '<span class="segj-nadie"><i class="fas fa-user-slash"></i>Sin responsable</span>') + '</div>' +
                  (t.estatus === 'por_validar' && P.quienValida(t) ? '<p class="segj-turno"><i class="fas fa-user-clock"></i>Le toca validarla a <b>' + esc(P.quienValida(t)) + '</b>' + (t.entregada_por ? ' · la entregó ' + esc(t.entregada_por) : '') + '</p>' : '') +
                  '<div class="segj-info">' +
                    (nota ? '<section class="segj-nota"><h4><i class="fas fa-' + nota.ico + '"></i>' + nota.t + '</h4><p>' + esc(P.recortar(nota.txt, 420)) + '</p></section>' : '') +
                    (subs.length ? '<section class="segj-subs"><h4><i class="fas fa-list-check"></i>Subtareas<b>' + av.hechos + ' de ' + av.total + '</b></h4>' +
                        '<div class="segj-barra"><i style="width:' + av.pct + '%"></i></div><ul>' +
                        subs.slice(0, 7).map(i => '<li class="' + (i.hecho ? 'is-ok' : '') + '"><i class="' + (i.hecho ? 'fas fa-circle-check' : 'far fa-circle') + '"></i><span>' + esc(i.texto || '') +
                            (!i.hecho && C.asignadosDe(i, t).length ? '<small>' + esc(C.asignadosDe(i, t).join(', ')) + '</small>' : '') + '</span>' +
                            (i.fecha ? '<em class="' + (!i.hecho && i.fecha < h ? 'is-tarde' : '') + '">' + esc(C.fechaCorta(i.fecha).replace(/ \d+$/, '')) + '</em>' : '') + '</li>').join('') +
                        (subs.length > 7 ? '<li class="segj-mas">y ' + (subs.length - 7) + ' más</li>' : '') + '</ul></section>' : '') +
                    '<section class="segj-evid"><h4><i class="fas fa-paperclip"></i>Evidencias<b>' + evid.length + '</b></h4>' +
                        (evid.length ? '<div>' + evid.slice(0, 6).map((x, i) => '<button type="button" data-j="archivo" data-i="' + i + '"><i class="fas fa-' + (x.tipo === 'pdf' ? 'file-pdf' : /^(jpg|png|jpeg)$/.test(x.tipo || '') ? 'image' : 'file') + '"></i>' + esc(P.recortar(x.nombre || 'Archivo', 34)) + '</button>').join('') + '</div>'
                            : '<p class="segj-nada">Sin archivos todavía.</p>') + '</section>' +
                  '</div>' +
                  '<div class="segj-mini">' +
                    '<button type="button" data-j="abrir"><i class="fas fa-up-right-from-square"></i>Ver la tarea completa</button>' +
                    (P.puedeEditar() ? '<button type="button" data-j="acuerdo"><i class="fas fa-comment-dots"></i>Anotar un acuerdo</button>' : '') +
                    (t.responsable ? '<button type="button" data-j="whatsapp"><i class="fab fa-whatsapp"></i>Recordarle</button>' : '') +
                  '</div>' +
                  (dec ? '<div class="segj-sello" style="--c:' + DECISIONES[dec.que].color + '"><i class="fas fa-' + DECISIONES[dec.que].ico + '"></i><span><b>' + DECISIONES[dec.que].sello + '</b>' + (dec.detalle ? '<small>' + esc(dec.detalle) + '</small>' : '') + '</span></div>' : '') +
                '</article></div>' +
                '<footer class="segj-pie">' +
                  '<button type="button" class="segj-nav" data-j="prev"' + (j.i ? '' : ' disabled') + '><i class="fas fa-arrow-left"></i><span>Anterior</span></button>' +
                  '<div class="segj-acc">' + (acciones(t).map(x => '<button type="button" class="segj-btn ' + x.cls + (x.si ? '' : ' is-no') + '" data-j="' + x.k + '"' + (x.si ? '' : ' aria-disabled="true"') +
                      P.tip(x.txt, x.si ? '' : x.no, { kbd: x.kbd }) + '><i class="fas fa-' + x.ico + '"></i><span>' + x.txt + '</span><kbd aria-hidden="true">' + x.kbd + '</kbd></button>').join('')
                      || '<span class="segj-cerrada"><i class="fas fa-circle-check"></i>Esta tarea ya quedó cerrada.</span>') + '</div>' +
                  (j.i < j.cola.length - 1
                      ? '<button type="button" class="segj-nav is-sig" data-j="sig"><span>Siguiente</span><i class="fas fa-arrow-right"></i></button>'
                      : '<button type="button" class="segj-nav is-sig is-fin" data-j="fin"><span>Terminar</span><i class="fas fa-flag-checkered"></i></button>') +
                '</footer>' +
                '<span class="visually-hidden" aria-live="polite">Tarea ' + (j.i + 1) + ' de ' + j.cola.length + '. ' + hechasN + ' decididas.</span>';
            const aqui = d.querySelector('.segj-pasos .is-aqui');
            if (aqui && aqui.scrollIntoView && j.cola.length > 20) aqui.scrollIntoView({ block: 'nearest', inline: 'center' });
        }

        function ir(paso) {
            if (!j || j.vista !== 'tarea') return;
            const n = j.i + paso;
            if (n < 0) return;
            if (n >= j.cola.length) { pintarFin(); return; }
            j.i = n;
            pintarTarea(paso > 0 ? 'entra' : 'vuelve');
        }

        /** Queda anotado lo decidido y, en un momento, pasa sola a la siguiente. */
        function decidir(t, que, detalle) {
            j.hechas.set(t.id, { que, detalle: detalle || '', titulo: t.titulo, folio: C.folio(t), sd: t.subdireccion, quien: P.responsables(t).map(r => r.texto).join(', '), en: Date.now() });
            pintarTarea();
            const deEsta = j.i;
            avance = setTimeout(() => { if (abierta && j && j.vista === 'tarea' && j.i === deEsta && !P.ocupado()) ir(1); }, 1500);
        }

        async function accion(k, boton) {
            const t = actual();
            if (!t || ocupado) return;
            const a = acciones(t).find(x => x.k === k);
            if (!a) return;
            if (!a.si) { P.toast(a.no || 'No puedes hacer esto con tu acceso.', 'info'); return; }
            clearTimeout(avance);
            if (k === 'fecha') {
                P.menuFecha(boton || el().querySelector('[data-j="fecha"]'), t, async iso => {
                    const antes = t.fecha_limite || null;
                    if (!iso || iso === antes) return;
                    if (await P.cambiarFecha(t, iso)) decidir(P.buscar(t.id) || t, 'fecha', (antes ? C.fechaCorta(antes) + ' → ' : '') + C.fechaCorta(iso));
                });
                return;
            }
            ocupado = true;
            el().classList.add('is-ocupado');
            try {
                if (k === 'validar') {
                    if (await P.validar(t)) {
                        const n = P.buscar(t.id) || t;
                        decidir(n, 'validada', n.estatus === 'por_validar' ? 'Ahora le toca a ' + (P.quienValida(n) || 'el siguiente nivel') : 'Quedó como terminada');
                    }
                } else if (k === 'regresar' || k === 'falta') {
                    const motivo = await (k === 'regresar' ? P.regresar(t) : P.incompleta(t));
                    if (motivo !== false) decidir(P.buscar(t.id) || t, 'regresada', motivo ? P.recortar(motivo, 120) : 'Marcada como incompleta');
                } else if (k === 'terminar') {
                    if (await P.terminar(t)) decidir(P.buscar(t.id) || t, 'terminada');
                } else if (k === 'entregar') {
                    if (await P.terminar(t)) decidir(P.buscar(t.id) || t, 'entregada', 'Espera validación');
                }
            } finally {
                ocupado = false;
                if (el()) el().classList.remove('is-ocupado');
            }
        }

        /* ---------- Al terminar ---------- */
        function resultados() {
            return j.cola.filter(id => j.vistas.has(id) || j.hechas.has(id)).map(id => {
                const r = j.hechas.get(id);
                if (r) return Object.assign({ id }, r);
                const t = P.buscar(id);
                return t ? { id, que: 'sin_cambio', detalle: '', titulo: t.titulo, folio: C.folio(t), sd: t.subdireccion, quien: P.responsables(t).map(x => x.texto).join(', ') } : null;
            }).filter(Boolean);
        }
        function conteo(lista) {
            const n = {};
            lista.forEach(r => { n[r.que] = (n[r.que] || 0) + 1; });
            return n;
        }

        function pintarFin() {
            const d = el();
            if (!d) return;
            clearTimeout(avance);
            if (j.vista !== 'fin' || !j.fin) j.fin = Date.now();
            j.vista = 'fin';
            const lista = resultados(), n = conteo(lista);
            const faltan = j.cola.filter(id => !j.vistas.has(id) && !j.hechas.has(id)).length;
            const ver = j.filtro ? lista.filter(r => r.que === j.filtro) : lista;
            d.className = 'segj is-finlado';
            d.innerHTML = cabeza(j.sd) + '<div class="segj-cuerpo"><div class="segj-final">' +
                '<div class="segj-final-h"><span><i class="fas fa-flag-checkered"></i></span><div><h2>Junta terminada</h2><p>' + esc(textoResumen(n)) + '. Duró ' + duracion(segundos()) + '.</p></div></div>' +
                '<div class="segj-cifras">' + Object.keys(DECISIONES).filter(k => n[k]).map(k => '<button type="button" data-j="ver" data-k="' + k + '" class="' + (j.filtro === k ? 'is-on' : '') + '" aria-pressed="' + (j.filtro === k) + '" style="--c:' + DECISIONES[k].color + '">' +
                    '<i class="fas fa-' + DECISIONES[k].ico + '"></i><b>' + n[k] + '</b><small>' + (n[k] === 1 ? DECISIONES[k].uno : DECISIONES[k].varias) + '</small></button>').join('') + '</div>' +
                '<div class="segj-lista">' + ver.map(r => '<button type="button" data-j="volver" data-id="' + atr(r.id) + '" style="--c:' + DECISIONES[r.que].color + '">' +
                    '<i class="fas fa-' + DECISIONES[r.que].ico + '"></i><span><b>' + esc(r.titulo) + '</b><small>' + esc([r.folio, r.quien || 'Sin responsable'].join(' · ')) + '</small></span>' +
                    '<em>' + DECISIONES[r.que].sello + (r.detalle ? '<small>' + esc(r.detalle) + '</small>' : '') + '</em></button>').join('') + '</div>' +
                (faltan ? '<button type="button" class="segj-seguir" data-j="faltan"><i class="fas fa-forward"></i><span><b>' + (faltan === 1 ? 'Quedó 1 tarea sin revisar' : 'Quedaron ' + faltan + ' tareas sin revisar') + '</b><small>Toca aquí para continuar con ' + (faltan === 1 ? 'ella' : 'ellas') + '</small></span><i class="fas fa-arrow-right"></i></button>' : '') +
                '<div class="segj-final-acc"><button type="button" class="segj-btn is-fecha" data-j="pdf"><i class="fas fa-file-pdf"></i><span>Descargar el resumen</span></button>' +
                  (P.areas().length > 1 || j.sd ? '<button type="button" class="segj-btn is-gris" data-j="otra"><i class="fas fa-sitemap"></i><span>Revisar otra área</span></button>' : '') +
                  '<button type="button" class="segj-btn is-ok" data-j="cerrar"><i class="fas fa-check"></i><span>Listo</span></button></div>' +
                '</div></div>';
        }

        /** El resumen de la junta en PDF, con el formato de los demás reportes del módulo. */
        function htmlMinuta(logo) {
            const lista = resultados(), n = conteo(lista), a = dela(j.sd);
            const kpi = (lbl, v, c) => '<div class="rp-kpi" style="--c:' + c + '"><span>' + esc(lbl) + '</span><b>' + v + '</b></div>';
            const bien = (n.validada || 0) + (n.terminada || 0) + (n.entregada || 0);
            return '<div class="rp"><div class="rp-head"><div class="rp-brand"><div class="rp-logo"><img src="' + esc(logo) + '" alt=""></div><div><small>AIFA · Dirección de Operación</small>' +
                '<h1>Resumen de la junta</h1><p>' + esc(a.nombre) + '</p></div></div>' +
                '<div class="rp-meta"><div><span>Fecha</span><b>' + esc(C.fechaLarga(P.hoy())) + '</b></div><div><span>Duración</span><b>' + duracion(segundos()) + '</b></div><div><span>Condujo</span><b>' + esc(P.yo()) + '</b></div></div></div>' +
                '<div class="rp-grupo"><div class="rp-kpis">' + kpi('Revisadas', lista.length, '#12304f') + kpi('Validadas o terminadas', bien, '#15803d') + kpi('Regresadas', n.regresada || 0, '#b45309') + kpi('Con nueva fecha', n.fecha || 0, '#1f5f99') + '</div></div>' +
                '<section class="rp-sec"><h2>Lo que se decidió<span class="n">' + lista.length + '</span></h2><table><thead><tr><th>Folio</th><th>Tarea</th><th>Responsable</th><th>Decisión</th></tr></thead><tbody>' +
                lista.map(r => '<tr><td class="folio">' + esc(r.folio) + '</td><td><span class="tit">' + esc(r.titulo) + '</span><span class="sub">' + esc(dela(r.sd).corto || '') + '</span></td><td>' + esc(r.quien || 'Sin responsable') + '</td>' +
                    '<td><span class="pill" style="background:#f1f5f9;color:' + DECISIONES[r.que].color + '">' + DECISIONES[r.que].sello + '</span>' + (r.detalle ? '<span class="sub">' + esc(r.detalle) + '</span>' : '') + '</td></tr>').join('') +
                '</tbody></table></section></div>';
        }
        async function descargar(b) {
            if (b) b.disabled = true;
            try {
                await P.pdf({ html: htmlMinuta, archivo: 'Junta_Seguimiento_' + (j.sd || 'DO') + '_' + P.hoy(), pie: 'AIFA · Dirección de Operación · Resumen de la junta · ' + C.fechaLarga(P.hoy()) });
            } finally { if (b) b.disabled = false; }
        }

        /* ---------- Eventos ---------- */
        function clic(e) {
            const b = e.target.closest('[data-j]');
            if (!b || !el().contains(b)) return;
            const k = b.dataset.j, t = actual();
            if (k === 'cerrar') cerrar();
            else if (k === 'pantalla') pantallaCompleta();
            else if (k === 'empezar') empezar(b.dataset.sd || '');
            else if (k === 'continuar') continuar();
            else if (ocupado) return;
            else if (k === 'ir') { const n = +b.dataset.i, va = n >= j.i; j.i = n; pintarTarea(va ? 'entra' : 'vuelve'); }
            else if (k === 'prev') ir(-1);
            else if (k === 'sig') ir(1);
            else if (k === 'fin') pintarFin();
            else if (k === 'ver') { j.filtro = j.filtro === b.dataset.k ? '' : b.dataset.k; pintarFin(); }
            else if (k === 'volver') { const i = j.cola.indexOf(b.dataset.id); if (i >= 0 && P.buscar(b.dataset.id)) { j.i = i; retomar(); } }
            else if (k === 'faltan') { const i = j.cola.findIndex(id => !j.vistas.has(id) && !j.hechas.has(id)); if (i >= 0) { j.i = i; retomar(); } }
            else if (k === 'otra') { j = null; pintarPortada(); }
            else if (k === 'pdf') descargar(b);
            else if (!t) return;
            else if (k === 'abrir') { clearTimeout(avance); P.abrirTarea(t.id); }
            else if (k === 'archivo') { const ev = t.evidencias.filter(x => x && x.path); P.abrirArchivo(ev[+b.dataset.i], ev); }
            else if (k === 'whatsapp') { clearTimeout(avance); P.recordar(t.id, b); }
            else if (k === 'acuerdo') { clearTimeout(avance); P.acuerdo(t); }
            else accion(k, b);
        }
        function retomar() { if (j.fin) { j.pausado += Date.now() - j.fin; j.fin = 0; } j.vista = 'tarea'; pintarTarea('entra'); }

        function pantallaCompleta() {
            if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
            document.documentElement.requestFullscreen().catch(() => P.toast('El navegador no dejó usar la pantalla completa. Prueba con la tecla F11.', 'info'));
        }

        /** Teclas; lo llama el módulo cuando no hay nada abierto encima. true si la usó. */
        function tecla(e) {
            if (!abierta) return false;
            if (e.key === 'Escape') { e.preventDefault(); cerrar(); return true; }
            if (!j || j.vista !== 'tarea' || ocupado || e.ctrlKey || e.metaKey || e.altKey) return true;
            const k = e.key.toLowerCase();
            if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); ir(1); }
            else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); ir(-1); }
            else if ('vrf'.includes(k) && k.length === 1) {
                const t = actual(), a = t && acciones(t).find(x => x.kbd.toLowerCase() === k);
                if (a) { e.preventDefault(); accion(a.k); }
            }
            return true;
        }

        /** Cambió algo (otra persona, o la tarea que se abrió encima): se repinta lo que se ve. */
        function refrescar() {
            if (!abierta || ocupado) return;
            if (!j || el().classList.contains('is-portada')) { if (!document.activeElement || !document.activeElement.matches('[data-j-todas]')) pintarPortada(); return; }
            // «Deshacer» (o alguien la reabrió): esa decisión ya no cuenta.
            j.hechas.forEach((d, id) => {
                const t = P.buscar(id);
                if (t && ['validada', 'terminada', 'entregada'].includes(d.que) && C.estaAbierta(t) && t.estatus !== 'por_validar') j.hechas.delete(id);
            });
            if (j.vista === 'fin') { pintarFin(); return; }
            if (j.vista === 'tarea') {
                const sc = el().querySelector('.segj-cuerpo'), y = sc ? sc.scrollTop : 0;
                const enFoco = document.activeElement && el().contains(document.activeElement) ? document.activeElement.dataset.j : '';
                pintarTareaQuieta();
                const s2 = el().querySelector('.segj-cuerpo');
                if (s2) s2.scrollTop = y;
                if (enFoco) el().querySelector('[data-j="' + enFoco + '"]')?.focus();
            }
        }
        /** Repinta sin perder el paso automático a la siguiente. */
        function pintarTareaQuieta() {
            const t = actual(), dec = t && j.hechas.get(t.id);
            pintarTarea();
            if (dec && Date.now() - dec.en < 1500) { const deEsta = j.i; avance = setTimeout(() => { if (abierta && j && j.vista === 'tarea' && j.i === deEsta && !P.ocupado()) ir(1); }, 1500 - (Date.now() - dec.en)); }
        }

        /* ---------- «Tus pendientes de hoy» (el aviso de las 8:00) ---------- */
        function abrirHoy() {
            const m = $('seg-modal');
            if (!m) return;
            const h = P.hoy();
            const r = pendientesDeHoy(C, P.todas(), h, { soyYo: P.soyYo, meToca: P.esMiTurno, jefe: P.puedeValidar() });
            const n = r.mias.length + r.validar.length + r.area.length;
            const cuando = x => (x.dias < 0 ? plural(-x.dias, 'día de atraso', 'días de atraso') : 'Vence hoy');
            const fila = (t, txt, cls) => {
                const a = dela(t.subdireccion);
                return '<button type="button" class="segj-hoy-fila ' + cls + '" data-hoy="' + atr(t.id) + '" style="--c:' + a.color + '"><i></i><span><b>' + esc(t.titulo) + '</b><small>' +
                    esc([C.folio(t), P.responsables(t).map(x => x.texto).join(', ') || 'Sin responsable'].join(' · ')) + '</small></span><em>' + esc(txt) + '</em></button>';
            };
            const sec = (titulo, ico, filas) => (filas.length ? '<section><h4><i class="fas fa-' + ico + '"></i>' + titulo + '<b>' + filas.length + '</b></h4>' + filas.join('') + '</section>' : '');
            const f = x => fila(x.t, cuando(x), x.dias < 0 ? 'is-vencida' : 'is-hoy');
            m.hidden = false;
            m.innerHTML = '<div class="seg-modal-box segj-hoy" role="dialog" aria-modal="true" aria-labelledby="segj-hoy-t">' +
                '<div class="seg-modal-head"><span class="seg-rep-ico"><i class="fas fa-sun"></i></span><h3 id="segj-hoy-t">Tus pendientes de hoy</h3>' +
                '<button type="button" class="seg-icon-btn" data-m="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
                '<div class="seg-modal-body">' + (n
                    ? sec('Te tocan a ti', 'user-check', r.mias.map(f)) + sec('Esperan tu validación', 'stamp', r.validar.map(t => fila(t, 'Por validar', 'is-validar'))) + sec('De tu área', 'sitemap', r.area.map(f))
                    : '<div class="segj-vacio is-chico"><span><i class="fas fa-circle-check"></i></span><h3>Estás al día</h3><p>No tienes nada vencido ni para hoy, y nadie espera tu validación.</p></div>') + '</div></div>';
            m.querySelectorAll('[data-hoy]').forEach(b => b.addEventListener('click', () => { m.hidden = true; m.innerHTML = ''; P.abrirTarea(b.dataset.hoy); }));
        }

        return Object.freeze({ abrir, cerrar, tecla, refrescar, abrirHoy, abierta: () => abierta, _estado: () => j, _minuta: htmlMinuta });
    }

    global.SeguimientoJunta = Object.freeze(Object.assign({ crear }, nucleo));
})(typeof window !== 'undefined' ? window : globalThis);
