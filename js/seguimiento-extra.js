/* ============================================================================
   Seguimiento · Prórrogas, menciones, plantillas, pasar pendientes y avisos
   ----------------------------------------------------------------------------
   Requiere db/seguimiento_avisos_prorroga.sql. Sin ese script nada de esto
   aparece (P.listo() es false) y el módulo sigue como estaba.

     · Pedir más tiempo: quien no puede mover la fecha la pide con su motivo; quien
       valida (o quien creó la tarea) la aprueba con un toque, pone otra o dice que no.
     · @menciones en los comentarios: le llegan a esa persona.
     · Plantillas: una tarea con sus subtareas, lista para repetirla.
     · Pasar pendientes: las tareas de una persona pasan a otra de una vez.
     · La invitación a activar los avisos del teléfono.
     · La lista exacta de lo que cuenta cada cifra del Resumen.

   Aquí no se decide ningún permiso: los cuida la base. js/seguimiento.js le pasa
   el «puente» P con sus mismas funciones.
   ============================================================================ */
(function (global) {
    'use strict';

    /* ------------------------------------------------------------------------
       Cálculos (sin pantalla): los usan las pruebas tal cual.
       ------------------------------------------------------------------------ */

    /** La prórroga pendiente de una tarea que sigue en trabajo, o null. */
    function pendiente(C, t) {
        const p = t && t.prorroga;
        return p && p.estado === 'pendiente' && C.estaAbierta(t) && t.estatus !== 'por_validar' ? p : null;
    }

    /** ¿Tiene sentido pedir más tiempo? (que no pueda mover la fecha lo revisa el módulo). */
    function admiteProrroga(C, t) {
        return Boolean(t && t.id && t.fecha_limite && C.estaAbierta(t) && t.estatus !== 'por_validar' && C.claseDe(t) !== 'diaria');
    }

    /** Fechas de un clic para pedir más tiempo: desde la actual, o desde hoy si ya venció. */
    function fechasMas(C, limite, hoy) {
        const base = limite > hoy ? limite : hoy;
        return [['3 días más', C.sumarDias(base, 3)], ['1 semana más', C.sumarDias(base, 7)], ['15 días más', C.sumarDias(base, 15)], ['1 mes más', C.sumarMeses(base, 1)]]
            .map(([txt, iso]) => ({ txt, iso }));
    }

    /* ---------- Menciones ---------- */
    const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const reNombres = nombres => {
        const l = [...new Set(nombres.filter(Boolean))].sort((a, b) => b.length - a.length).map(escRe);
        // El nombre completo: «@Ana Ruiz» no es «@Ana Ruizesparza».
        return l.length ? new RegExp('@(' + l.join('|') + ')(?![A-Za-zÀ-ÿ0-9])', 'gi') : null;
    };

    /** La mención que se está escribiendo justo antes del cursor: { ini, q }, o null. */
    function mencionEn(texto, pos) {
        const antes = String(texto || '').slice(0, pos);
        const m = /(^|[\s(¿¡])@([^@\n]{0,40})$/.exec(antes);
        if (!m || /^\s/.test(m[2])) return null;
        return { ini: antes.length - m[2].length - 1, q: m[2] };
    }
    /** A quién ofrecer: por nombre o cargo, primero los que empiezan así. */
    function sugerirMenciones(C, gente, q, max) {
        const v = C.normalizar(q).trim();
        const partes = v.split(/\s+/).filter(Boolean);
        // Ya está escrito completo (y con el espacio): no estorbar.
        if (/\s$/.test(q) && gente.some(p => C.normalizar(p.nombre) === v)) return [];
        const peso = p => (C.normalizar(p.nombre).startsWith(v) ? 0 : C.normalizar(p.nombre).split(/\s+/).some(w => w.startsWith(partes[0] || '')) ? 1 : 2);
        return gente.filter(p => { const txt = C.normalizar(p.nombre + ' ' + (p.cargo || '')); return partes.every(x => txt.includes(x)); })
            .sort((a, b) => peso(a) - peso(b) || a.nombre.localeCompare(b.nombre, 'es')).slice(0, max || 6);
    }
    /** Las cuentas mencionadas en un texto (hasta 10, sin repetir). */
    function mencionesDe(C, texto, gente) {
        const re = reNombres(gente.map(p => p.nombre));
        if (!re) return [];
        const dichos = new Set([...String(texto || '').matchAll(re)].map(m => C.normalizar(m[1])));
        return [...new Set(gente.filter(p => p.email && dichos.has(C.normalizar(p.nombre))).map(p => p.email))].slice(0, 10);
    }
    /** Resalta las menciones en un texto que YA pasó por esc(). */
    function resaltarMenciones(html, nombresEsc) {
        const re = reNombres(nombresEsc);
        return re ? html.replace(re, '<span class="segx-at">@$1</span>') : html;
    }

    /* ---------- Plantillas ---------- */
    const CAMPOS_PLANTILLA = ['titulo', 'descripcion', 'tipo', 'prioridad', 'clase', 'gerencia', 'recurrencia', 'recurrencia_meses', 'aviso_dias', 'referencia'];
    const RESP = ['responsable', 'responsable_nombre', 'responsable_num', 'responsable_tel', 'responsable_nota', 'responsable_email'];

    /** Lo que se guarda de una tarea: las fechas van como días desde el inicio. */
    function plantillaDe(C, t, o) {
        const op = o || {};
        const subs = Array.isArray(t.checklist) ? t.checklist : [];
        const inicios = subs.filter(i => i.fecha).map(i => C.inicioSubtarea(i)).concat(t.fecha_inicio || []).sort();
        const creada = t.creado_en ? C.aISO(new Date(t.creado_en)) : null;
        const base = inicios[0] || (creada && t.fecha_limite && creada <= t.fecha_limite ? creada : t.fecha_limite) || null;
        const dias = iso => (base && iso ? Math.max(0, C.diasEntre(base, iso)) : null);
        const d = {};
        CAMPOS_PLANTILLA.forEach(k => { if (t[k] != null && t[k] !== '') d[k] = t[k]; });
        if (op.general) delete d.gerencia;
        d.etiquetas = (t.etiquetas || []).slice(0, 12);
        if (t.fecha_limite) d.dias = dias(t.fecha_limite);
        if (t.fecha_inicio) d.conInicio = true;
        if (op.responsables) {
            RESP.forEach(k => { if (t[k]) d[k] = t[k]; });
            if (Array.isArray(t.corresponsables) && t.corresponsables.length) d.corresponsables = t.corresponsables.map(x => Object.assign({}, x));
        }
        d.checklist = subs.map(i => Object.assign({ texto: i.texto },
            i.fecha ? { ini: dias(C.inicioSubtarea(i)), fin: dias(i.fecha) } : {},
            op.responsables && Array.isArray(i.resp) && i.resp.length ? { resp: i.resp.slice() } : {}));
        return d;
    }
    /** La base de la tarea nueva: las mismas fechas, contadas desde «inicio». */
    function tareaDePlantilla(C, datos, inicio) {
        const d = datos || {};
        const t = {};
        CAMPOS_PLANTILLA.concat(RESP).forEach(k => { if (d[k] != null) t[k] = d[k]; });
        const dia = n => (n == null ? null : C.sumarDias(inicio, n));
        t.etiquetas = (d.etiquetas || []).slice();
        t.fecha_limite = dia(d.dias);
        if (d.conInicio) t.fecha_inicio = inicio;
        if (Array.isArray(d.corresponsables)) t.corresponsables = d.corresponsables.map(x => Object.assign({}, x));
        t.checklist = (Array.isArray(d.checklist) ? d.checklist : []).filter(i => i && i.texto).map(i => Object.assign({ id: C.idCorto(), texto: i.texto, hecho: false },
            i.fin != null ? { fecha_inicio: dia(i.ini == null ? i.fin : i.ini), fecha: dia(i.fin) } : {},
            Array.isArray(i.resp) && i.resp.length ? { resp: i.resp.slice() } : {}));
        return t;
    }

    /* ---------- Pasar pendientes ---------- */
    const personaDe = x => String((x && (x.responsable_nombre || x.responsable)) || '').trim();
    /** Qué tiene esa persona en la tarea: { principal, otro, subtareas } o null. */
    function papelDe(C, t, de) {
        const k = C.normalizar(de);
        const es = n => C.normalizar(n) === k;
        const principal = es(personaDe(t)), otro = C.corresponsablesDe(t).some(x => es(personaDe(x)));
        if (!k || (!principal && !otro)) return null;
        return { principal, otro, subtareas: (t.checklist || []).filter(i => !i.hecho && Array.isArray(i.resp) && i.resp.some(es)).length };
    }
    /** Lo que cambia en la tarea al pasar de «de» a la persona nueva (con forma de responsable). */
    function traspasar(C, t, de, nuevo) {
        const es = n => C.normalizar(n) === C.normalizar(de);
        const a = personaDe(nuevo), esNuevo = x => C.normalizar(personaDe(x)) === C.normalizar(a);
        const con = x => Object.assign({}, nuevo, { responsable_nota: x.responsable_nota || null });
        const solo = x => Object.fromEntries(RESP.map(k => [k, x[k] || null]));
        const era = es(personaDe(t));
        const principal = solo(era ? con(t) : t);
        // Si ya estaba en la tarea, no queda dos veces.
        const vistos = new Set([C.normalizar(personaDe(principal))]);
        const otros = C.corresponsablesDe(t).map(x => (es(personaDe(x)) ? con(x) : x))
            .filter(x => { const k = C.normalizar(personaDe(x)); if (vistos.has(k)) return false; vistos.add(k); return true; });
        const checklist = (t.checklist || []).map(i => {
            if (i.hecho || !Array.isArray(i.resp) || !i.resp.some(es)) return i;
            const resp = i.resp.map(n => (es(n) ? a : n));
            return Object.assign({}, i, { resp: resp.filter((n, k) => resp.findIndex(m => C.normalizar(m) === C.normalizar(n)) === k) });
        });
        return Object.assign({ id: t.id }, principal, { corresponsables: otros, checklist, yaEstaba: esNuevo(t) || C.corresponsablesDe(t).some(esNuevo) });
    }

    /* ------------------------------------------------------------------------
       En la página
       ------------------------------------------------------------------------ */
    function crear(P) {
        const { C, esc, tip, toast } = P;
        const $ = id => document.getElementById(id);
        const corta = iso => C.fechaCorta(iso);
        const despachar = () => { if (global.AifaPush && typeof global.AifaPush.despachar === 'function') global.AifaPush.despachar().catch(() => {}); };
        const yo = () => String(P.usuario().email || '').toLowerCase();

        /* ---------- Ventana ---------- */
        function ventana(o) {
            const m = $('seg-modal');
            if (!m) return null;
            m.hidden = false;
            m.innerHTML = '<div class="seg-modal-box segx-box' + (o.clase ? ' ' + o.clase : '') + '" role="dialog" aria-modal="true" aria-labelledby="segx-t">' +
                '<div class="seg-modal-head"><span class="segx-ico" style="--c:' + (o.color || '#12304f') + '"><i class="fas fa-' + o.ico + '"></i></span>' +
                '<h3 id="segx-t">' + esc(o.titulo) + (o.sub ? '<small>' + esc(o.sub) + '</small>' : '') + '</h3>' +
                '<button type="button" class="seg-icon-btn" data-m="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
                '<div class="seg-modal-body">' + o.cuerpo + '</div>' +
                (o.pie ? '<div class="seg-dup-foot segx-pie">' + o.pie + '</div>' : '') + '</div>';
            return m.firstElementChild;
        }
        function cerrarVentana() { const m = $('seg-modal'); if (m) { m.hidden = true; m.innerHTML = ''; } }
        /** Deshabilita el botón mientras trabaja: un doble clic no lo manda dos veces. */
        async function trabajando(b, f) {
            if (b && b.disabled) return;
            const antes = b && b.innerHTML;
            if (b) { b.disabled = true; b.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i>Un momento…'; }
            try { await f(); } finally { if (b && b.isConnected) { b.disabled = false; b.innerHTML = antes; } }
        }
        async function rpc(nombre, args) {
            const c = await P.sb();
            if (!c) return { error: { message: 'sin conexión' } };
            try { return await c.rpc(nombre, args); } catch (e) { return { error: e }; }
        }
        const boton = (txt, ico, attrs, clase) => '<button type="button" class="seg-btn' + (clase ? ' ' + clase : '') + '" ' + attrs + '><i class="fas fa-' + ico + '"></i>' + txt + '</button>';

        /* ---------- Más tiempo (prórroga) ---------- */
        const decide = t => P.puedeEditar() && P.puedeCambiarLimite(t);
        const puedePedir = t => Boolean(P.listo() && P.puedeEditar() && admiteProrroga(C, t) && !P.puedeCambiarLimite(t)
            && !(pendiente(C, t) && pendiente(C, t).de_email !== yo()));
        /** Las que esperan mi respuesta. */
        const porResponder = () => (P.listo() ? P.tareas().filter(t => pendiente(C, t) && t.prorroga.de_email !== yo() && decide(t)) : []);

        async function llamarProrroga(nombre, args, aviso) {
            const { data, error } = await rpc(nombre, args);
            const fila = Array.isArray(data) ? data[0] : data;
            if (error || !fila) { toast('No se guardó: ' + (error ? P.mensajeError(error) : 'la base no respondió.'), 'error'); return false; }
            P.recibir(fila);
            despachar();
            toast(aviso(fila), 'ok');
            return true;
        }

        function pedir(t, fechaPropuesta) {
            if (!puedePedir(t)) return;
            const h = P.hoy();
            const pend = pendiente(C, t);
            const ops = fechasMas(C, t.fecha_limite, h);
            const min = t.fecha_limite >= h ? C.sumarDias(t.fecha_limite, 1) : h;
            const est = { fecha: (pend && pend.fecha) || (fechaPropuesta && fechaPropuesta >= min ? fechaPropuesta : ops[1].iso) };
            const caja = ventana({
                clase: 'is-chica', ico: 'hourglass-half', color: '#b7791f', titulo: pend ? 'Cambiar tu solicitud' : 'Pedir más tiempo',
                cuerpo: P.tarjetaTarea(t) +
                    '<div class="segx-campo"><label for="segx-fecha">¿Hasta cuándo?</label><div class="segx-chips">' +
                      ops.map(o => '<button type="button" class="segx-chip" data-f="' + o.iso + '">' + esc(o.txt) + '<small>' + esc(corta(o.iso).replace(/ \d+$/, '')) + '</small></button>').join('') +
                      '<input type="date" class="seg-ctl" id="segx-fecha" min="' + min + '" aria-label="Otra fecha"></div><p class="segx-prev" id="segx-prev"></p></div>' +
                    '<div class="segx-campo"><label for="segx-motivo">¿Por qué?</label><textarea id="segx-motivo" class="seg-ctl" rows="3" maxlength="500" placeholder="Ej. El proveedor entrega el equipo hasta el lunes.">' + esc((pend && pend.motivo) || '') + '</textarea>' +
                      '<p class="segx-mal" id="segx-mal" hidden></p></div>' +
                    '<p class="segx-nota"><i class="fas fa-circle-info"></i>La decide quien valida el área o quien creó la tarea. Se le avisa al momento, y a ti cuando responda.</p>',
                pie: '<button type="button" class="seg-btn" data-m="cerrar">Cancelar</button>' + boton('Enviar solicitud', 'paper-plane', 'data-x="enviar"', 'seg-btn-primary'),
            });
            if (!caja) return;
            const fecha = caja.querySelector('#segx-fecha'), motivo = caja.querySelector('#segx-motivo'), mal = caja.querySelector('#segx-mal');
            const pintar = () => {
                fecha.value = est.fecha || '';
                caja.querySelectorAll('[data-f]').forEach(b => { b.classList.toggle('is-on', b.dataset.f === est.fecha); b.setAttribute('aria-pressed', String(b.dataset.f === est.fecha)); });
                const bien = est.fecha && est.fecha >= min;
                caja.querySelector('#segx-prev').innerHTML = bien
                    ? 'De <b>' + esc(corta(t.fecha_limite)) + '</b> a <b>' + esc(C.fechaLarga(est.fecha)) + '</b> · ' + P.plural(C.diasEntre(t.fecha_limite, est.fecha), 'día más', 'días más')
                    : 'Elige una fecha después de la actual.';
            };
            caja.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { est.fecha = b.dataset.f; pintar(); }));
            fecha.addEventListener('change', () => { est.fecha = fecha.value; pintar(); });
            motivo.addEventListener('input', () => { mal.hidden = true; });
            caja.querySelector('[data-x="enviar"]').addEventListener('click', e => trabajando(e.currentTarget, async () => {
                const txt = motivo.value.trim();
                if (!est.fecha || est.fecha < min) { fecha.focus(); return; }
                if (txt.length < 5) { mal.textContent = 'Escribe el motivo: con eso deciden.'; mal.hidden = false; motivo.focus(); return; }
                if (await llamarProrroga('seguimiento_prorroga_pedir', { p_id: t.id, p_fecha: est.fecha, p_motivo: txt },
                    () => 'Solicitud enviada: te avisamos cuando la respondan.')) cerrarVentana();
            }));
            pintar();
            setTimeout(() => motivo.focus(), 60);
        }

        const aprobar = (t, fecha, nota) => llamarProrroga('seguimiento_prorroga_responder', { p_id: t.id, p_aprobar: true, p_nota: nota || null, p_fecha: fecha || null },
            f => 'Aprobada: ahora vence el ' + C.fechaLarga(f.fecha_limite) + '. Ya se le avisó a ' + ((f.prorroga && f.prorroga.de) || 'quien la pidió') + '.');

        function responder(t) {
            const p = pendiente(C, t);
            if (!p || !decide(t)) return;
            const h = P.hoy();
            const min = C.sumarDias(t.fecha_limite, 1);
            const caja = ventana({
                clase: 'is-chica', ico: 'hourglass-half', color: '#b7791f', titulo: (p.de || 'Alguien') + ' pide más tiempo',
                cuerpo: P.tarjetaTarea(t) +
                    '<blockquote class="segx-cita">' + esc(p.motivo || '') + '<small>' + esc(P.hace(p.en)) + '</small></blockquote>' +
                    '<div class="segx-cambio"><span><small>Vence</small><b>' + esc(corta(t.fecha_limite)) + '</b><em>' + esc(C.relativo(t.fecha_limite, h)) + '</em></span><i class="fas fa-arrow-right-long"></i>' +
                      '<span class="is-nueva"><small>Pide</small><b>' + esc(corta(p.fecha)) + '</b><em>' + P.plural(C.diasEntre(t.fecha_limite, p.fecha), 'día más', 'días más') + '</em></span></div>' +
                    (t.limite_movida ? '<p class="segx-nota"><i class="fas fa-clock-rotate-left"></i>' + esc(textoMovida(t)) + '</p>' : '') +
                    '<div class="segx-campo"><label for="segx-fecha">Aprobar hasta</label><input type="date" class="seg-ctl" id="segx-fecha" min="' + min + '" value="' + esc(p.fecha) + '"></div>' +
                    '<div class="segx-campo"><label for="segx-motivo">Nota para ' + esc(String(p.de || 'quien la pidió').split(' ')[0]) + ' <span class="seg-opc">opcional</span></label><textarea id="segx-motivo" class="seg-ctl" rows="2" maxlength="500" placeholder="Ej. De acuerdo, pero manda un avance el viernes."></textarea></div>',
                pie: boton('No aprobar', 'xmark', 'data-x="no"', 'seg-btn-danger') + boton('Aprobar', 'check', 'data-x="si"', 'seg-btn-primary'),
            });
            if (!caja) return;
            const fecha = caja.querySelector('#segx-fecha'), nota = caja.querySelector('#segx-motivo'), si = caja.querySelector('[data-x="si"]');
            const pintar = () => { si.innerHTML = '<i class="fas fa-check"></i>Aprobar' + (fecha.value ? ' hasta el ' + esc(corta(fecha.value).replace(/ \d+$/, '')) : ''); si.disabled = !fecha.value || fecha.value < min; };
            fecha.addEventListener('change', pintar);
            pintar();
            si.addEventListener('click', e => trabajando(e.currentTarget, async () => { if (await aprobar(t, fecha.value, nota.value.trim())) cerrarVentana(); }));
            caja.querySelector('[data-x="no"]').addEventListener('click', e => trabajando(e.currentTarget, async () => {
                if (await llamarProrroga('seguimiento_prorroga_responder', { p_id: t.id, p_aprobar: false, p_nota: nota.value.trim() || null, p_fecha: null },
                    f => 'No aprobada: sigue venciendo el ' + C.fechaLarga(f.fecha_limite) + '. Ya se le avisó a ' + ((f.prorroga && f.prorroga.de) || 'quien la pidió') + '.')) cerrarVentana();
            }));
        }

        const textoMovida = t => 'La fecha ya se recorrió ' + P.plural(t.limite_movida, 'vez', 'veces') + (t.limite_original ? ': la original era el ' + corta(t.limite_original) : '') + '.';

        /** En la tarea abierta: la solicitud de más tiempo, o el botón para pedirla. */
        function htmlPlazo(t) {
            if (!P.listo() || !admiteProrroga(C, t)) return '';
            const p = pendiente(C, t);
            const movida = t.limite_movida ? '<small class="segx-movida"><i class="fas fa-clock-rotate-left"></i>' + esc(textoMovida(t)) + '</small>' : '';
            const barra = (clase, ico, titulo, sub, acc) => '<div class="segx-plazo ' + clase + '"><i class="fas fa-' + ico + '" aria-hidden="true"></i><div class="segx-plazo-txt"><b>' + titulo + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + movida + '</div>' +
                (acc ? '<div class="seg-barra-acc">' + acc + '</div>' : '') + '</div>';
            if (p) {
                const hasta = 'hasta el ' + esc(C.fechaLarga(p.fecha));
                if (p.de_email === yo()) {
                    return barra('is-pend', 'hourglass-half', 'Pediste más tiempo ' + hasta, 'Espera la respuesta de quien valida o de quien creó la tarea. «' + esc(p.motivo) + '»',
                        boton('Cambiar', 'pen', 'data-dr="pr-pedir"', 'seg-btn-sm') + boton('Retirar', 'rotate-left', 'data-dr="pr-retirar"', 'seg-btn-sm'));
                }
                return barra('is-pend', 'hourglass-half', esc(p.de || 'Alguien') + ' pide más tiempo ' + hasta, '«' + esc(p.motivo) + '» · ' + esc(P.hace(p.en)),
                    decide(t) ? boton('Otra respuesta', 'pen', 'data-dr="pr-responder"' + tip('Otra respuesta', 'Pon otra fecha, deja una nota o dile que no.'), 'seg-btn-sm') +
                        boton('Aprobar', 'check', 'data-dr="pr-aprobar"', 'seg-btn-sm seg-btn-primary') : '');
            }
            const r = t.prorroga;
            // Lo que le respondieron, una semana a la vista.
            const reciente = r && r.de_email === yo() && r.respondio_en && Date.now() - new Date(r.respondio_en).getTime() < 7 * 86400e3;
            const pedirB = puedePedir(t) ? boton(reciente && r.estado === 'rechazada' ? 'Pedir otra vez' : 'Pedir más tiempo', 'hourglass-half', 'data-dr="pr-pedir"', 'seg-btn-sm') : '';
            if (reciente && r.estado === 'rechazada') {
                return barra('is-no', 'calendar-xmark', 'No aprobaron más tiempo', esc((r.respondio ? r.respondio + ' respondió ' + P.hace(r.respondio_en) + '. ' : '') + (r.nota ? '«' + r.nota + '»' : 'Sigue la misma fecha.')), pedirB);
            }
            if (reciente && r.estado === 'aprobada' && t.fecha_limite === r.quedo) {
                return barra('is-si', 'calendar-check', 'Hay más tiempo: vence el ' + esc(C.fechaLarga(t.fecha_limite)), esc('Lo aprobó ' + (r.respondio || 'quien valida') + '.' + (r.nota ? ' «' + r.nota + '»' : '')), pedirB);
            }
            if (pedirB) return barra('is-suave', 'hourglass-half', '¿No alcanza el tiempo?', 'Pide otra fecha con tu motivo, antes de que venza.', pedirB);
            return movida ? '<div class="segx-plazo is-linea">' + movida + '</div>' : '';
        }

        /** Arriba de la lista: las solicitudes que esperan mi respuesta. */
        function htmlPorResponder() {
            const l = porResponder();
            if (!l.length) return '';
            const t = l[0], p = t.prorroga;
            return '<i class="fas fa-hourglass-half"></i><div class="seg-alerta-txt"><b>' + (l.length === 1 ? esc(p.de || 'Alguien') + ' te pide más tiempo.' : l.length + ' solicitudes de más tiempo esperan tu respuesta.') + '</b> ' +
                (l.length === 1 ? '«' + esc(P.recortar(t.titulo, 60)) + '», del ' + esc(corta(t.fecha_limite)) + ' al ' + esc(corta(p.fecha)) + '.' : 'La primera: «' + esc(P.recortar(t.titulo, 60)) + '», de ' + esc(p.de || 'alguien') + '.') + '</div>' +
                '<button type="button" class="seg-btn seg-btn-sm" data-prorrogas="ver"><i class="fas fa-reply"></i>Responder</button>';
        }
        function verPorResponder() {
            const l = porResponder();
            if (l.length === 1) { responder(l[0]); return; }
            lista({ titulo: 'Solicitudes de más tiempo', sub: P.plural(l.length, 'espera tu respuesta', 'esperan tu respuesta'), ico: 'hourglass-half', color: '#b7791f', tareas: l,
                cuando: t => '→ ' + corta(t.prorroga.fecha), detalle: t => (t.prorroga.de || 'Alguien') + ': «' + P.recortar(t.prorroga.motivo, 70) + '»', alElegir: responder });
        }

        /* ---------- La lista exacta de lo que cuenta una cifra ---------- */
        function lista(o) {
            const h = P.hoy();
            const caja = ventana({
                ico: o.ico || 'list-ul', color: o.color, titulo: o.titulo, sub: o.sub || P.plural(o.tareas.length, 'tarea', 'tareas'),
                cuerpo: o.tareas.length ? '<div class="segx-lista">' + o.tareas.map((t, i) => {
                    const sd = C.SUBDIR[t.subdireccion] || { color: '#64748b', corto: '' };
                    const est = C.EST[t.estatus] || C.ESTATUS[0];
                    return '<button type="button" class="segx-fila" data-i="' + i + '"><span class="seg-li-dot" style="--c:' + sd.color + '"></span>' +
                        '<span class="segx-fila-txt"><b>' + esc(t.titulo) + '</b><small>' + esc(o.detalle ? o.detalle(t) : [C.folio(t), sd.corto, t.responsable].filter(Boolean).join(' · ')) + '</small></span>' +
                        '<span class="segx-fila-f is-' + C.situacion(t, h) + '"><b>' + esc(o.cuando ? o.cuando(t) : t.fecha_limite ? corta(t.fecha_limite) : 'Sin fecha') + '</b><small style="color:' + est.color + '">' + esc(est.nombre) + '</small></span></button>';
                }).join('') + '</div>' : '<div class="seg-vacio-mini">' + esc(o.vacio || 'Nada por aquí.') + '</div>',
                pie: (o.acciones || []).map((a, i) => boton(esc(a.texto), a.ico, 'data-acc="' + i + '"')).join(''),
            });
            if (!caja) return;
            caja.querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => { const t = o.tareas[+b.dataset.i]; cerrarVentana(); (o.alElegir || (x => P.abrirTarea(x.id)))(t); }));
            caja.querySelectorAll('[data-acc]').forEach(b => b.addEventListener('click', () => { cerrarVentana(); o.acciones[+b.dataset.acc].fn(); }));
        }

        /* ---------- Pasar pendientes ---------- */
        const pasables = () => P.tareas().filter(t => C.estaAbierta(t) && t.estatus !== 'por_validar');
        function quienesTienen() {
            const m = new Map();
            pasables().forEach(t => P.todosResp(t).forEach(x => {
                const n = personaDe(x), k = C.normalizar(n);
                if (!n) return;
                const y = m.get(k) || { nombre: n, cargo: x.responsable_nombre ? x.responsable : '', ids: new Set() };
                y.ids.add(t.id);
                m.set(k, y);
            }));
            return [...m.values()].sort((a, b) => b.ids.size - a.ids.size || a.nombre.localeCompare(b.nombre, 'es'));
        }
        const puedePasar = () => Boolean(P.listo() && P.puedeValidar());

        function pasarPendientes(deQuien) {
            if (!puedePasar()) return;
            const est = { de: deQuien || '', para: null, quitadas: new Set() };
            const caja = ventana({ ico: 'people-arrows', color: '#0f766e', titulo: 'Pasar pendientes', sub: 'Las tareas de una persona pasan a otra, de una vez', cuerpo: '<div id="segx-pasar"></div>',
                pie: '<button type="button" class="seg-btn" data-m="cerrar">Cancelar</button>' + boton('Pasar', 'people-arrows', 'data-x="pasar"', 'seg-btn-primary') });
            if (!caja) return;
            const cuerpo = caja.querySelector('#segx-pasar'), ok = caja.querySelector('[data-x="pasar"]');
            const suyas = () => (est.de ? pasables().filter(t => papelDe(C, t, est.de)) : []);
            const elegidas = () => suyas().filter(t => !est.quitadas.has(t.id));
            const persona = (cual, x, vacio) => '<button type="button" class="segx-quien' + (x ? '' : ' is-vacio') + '" data-x="' + cual + '"><small>' + (cual === 'de' ? 'De' : 'Para') + '</small>' +
                (x ? P.avatar(x.nombre) + '<span><b>' + esc(x.nombre) + '</b>' + (x.cargo ? '<em>' + esc(x.cargo) + '</em>' : '') + '</span>' : '<span><b>' + vacio + '</b></span>') + '<i class="fas fa-chevron-down"></i></button>';
            function pintar() {
                const l = suyas(), n = elegidas().length;
                const de = est.de && (quienesTienen().find(x => C.normalizar(x.nombre) === C.normalizar(est.de)) || { nombre: est.de });
                cuerpo.innerHTML = '<div class="segx-pase">' + persona('de', de, 'Elige a la persona') + '<i class="fas fa-arrow-right-long" aria-hidden="true"></i>' +
                    persona('para', est.para && { nombre: est.para.nombre, cargo: est.para.cargo }, 'Elige a quién') + '</div>' +
                    (!est.de ? '<div class="seg-vacio-mini">Elige de quién son los pendientes.</div>'
                        : !l.length ? '<div class="seg-vacio-mini">No tiene pendientes que pasar.</div>'
                        : '<div class="segx-todas"><label><input type="checkbox" data-x="todas"' + (n === l.length ? ' checked' : '') + '>Todas (' + l.length + ')</label><small>Desmarca las que se quedan con la misma persona.</small></div>' +
                          '<div class="segx-lista is-chk">' + l.map(t => {
                            const r = papelDe(C, t, est.de), sd = C.SUBDIR[t.subdireccion] || {};
                            return '<label class="segx-fila"><input type="checkbox" data-id="' + esc(t.id) + '"' + (est.quitadas.has(t.id) ? '' : ' checked') + '>' +
                                '<span class="segx-fila-txt"><b>' + esc(t.titulo) + '</b><small>' + esc([C.folio(t), sd.corto, r.principal ? 'Responsable' : 'También responsable', r.subtareas ? P.plural(r.subtareas, 'subtarea suya', 'subtareas suyas') : ''].filter(Boolean).join(' · ')) + '</small></span>' +
                                '<span class="segx-fila-f is-' + C.situacion(t, P.hoy()) + '"><b>' + esc(t.fecha_limite ? corta(t.fecha_limite) : 'Sin fecha') + '</b></span></label>';
                        }).join('') + '</div>') +
                    '<p class="segx-nota"><i class="fas fa-circle-info"></i>No cambian las fechas, el avance ni los archivos. Lo que ya se entregó no se mueve.' + (est.para && !est.para.email ? ' Esa persona no tiene cuenta: no le llegará el aviso.' : ' A quien las recibe le llega un solo aviso.') + '</p>';
                ok.disabled = !n || !est.para;
                ok.innerHTML = '<i class="fas fa-people-arrows"></i>' + (n ? 'Pasar ' + P.plural(n, 'tarea', 'tareas') : 'Pasar');
            }
            cuerpo.addEventListener('click', e => {
                const b = e.target.closest('button[data-x]');
                if (!b) return;
                if (b.dataset.x === 'de') {
                    P.abrirMenu(b, { titulo: '¿De quién?', buscar: 'Buscar persona…', ancho: 320,
                        items: quienesTienen().map(x => ({ valor: x.nombre, texto: x.nombre, avatar: x.nombre, sub: P.plural(x.ids.size, 'pendiente', 'pendientes') + (x.cargo ? ' · ' + x.cargo : ''), sel: C.normalizar(x.nombre) === C.normalizar(est.de) })),
                        alElegir: v => { est.de = v; est.quitadas.clear(); if (est.para && C.normalizar(est.para.nombre) === C.normalizar(v)) est.para = null; pintar(); } });
                } else if (b.dataset.x === 'para') {
                    const t0 = suyas()[0];
                    // «otro»: no ofrece «Sin responsable» ni a la misma persona.
                    P.menuResponsable(b, { subdireccion: t0 ? t0.subdireccion : '', responsable: est.de || '', corresponsables: [] }, p => {
                        if (!p || C.normalizar(p.nombre) === C.normalizar(est.de)) return;
                        est.para = p; pintar();
                    }, { otro: true });
                }
            });
            cuerpo.addEventListener('change', e => {
                if (e.target.dataset.x === 'todas') { est.quitadas = new Set(e.target.checked ? [] : suyas().map(t => t.id)); pintar(); } else if (e.target.dataset.id) {
                    if (e.target.checked) est.quitadas.delete(e.target.dataset.id); else est.quitadas.add(e.target.dataset.id);
                    pintar();
                }
            });
            ok.addEventListener('click', () => trabajando(ok, async () => {
                const l = elegidas();
                if (!l.length || !est.para) return;
                const nuevo = P.itemResponsable(est.para);
                const cambios = l.map(t => { const c = traspasar(C, t, est.de, nuevo); delete c.yaEstaba; return c; });
                const { data, error } = await rpc('seguimiento_traspasar', { p_cambios: cambios, p_para: nuevo.responsable_email || '', p_de: est.de });
                if (error) { toast('No se pasaron: ' + P.mensajeError(error), 'error'); return; }
                const filas = Array.isArray(data) ? data : [];
                filas.forEach(f => { P.recibir(f); P.bitacora(f.id, 'traspaso', { de: est.de, a: est.para.nombre }); });
                despachar();
                cerrarVentana();
                const faltan = l.length - filas.length;
                toast(P.plural(filas.length, 'tarea pasó', 'tareas pasaron') + ' a ' + est.para.nombre + '.' + (faltan ? ' ' + P.plural(faltan, 'no se pudo', 'no se pudieron') + ' (ya estaban cerradas o son de otra área).' : ''), filas.length ? 'ok' : 'error');
            }));
            pintar();
        }

        /** Un renglón de «Carga por responsable»: sus tareas y, si se puede, pasarlas. */
        function verCarga(nombre, tareas) {
            const t0 = tareas.find(t => t.responsable);
            lista({ titulo: nombre, sub: P.plural(tareas.length, 'tarea abierta', 'tareas abiertas'), ico: 'user', tareas,
                detalle: t => [C.folio(t), (C.SUBDIR[t.subdireccion] || {}).corto, t.responsable_nombre].filter(Boolean).join(' · '),
                acciones: [].concat(t0 && puedePasar() ? { texto: 'Pasar sus pendientes', ico: 'people-arrows', fn: () => pasarPendientes(personaDe(t0)) } : [],
                    t0 ? { texto: 'Ver en la lista', ico: 'list-ul', fn: () => P.filtrar({ responsable: nombre }) } : []) });
        }

        /* ---------- Plantillas ---------- */
        const pl = { lista: null };
        async function leerPlantillas() {
            const c = await P.sb();
            const { data, error } = await c.from('seguimiento_plantillas').select('*').order('nombre');
            if (error) throw error;
            pl.lista = data || [];
            return pl.lista;
        }
        function guardarPlantilla(t) {
            const sd = C.SUBDIR[t.subdireccion] || {}, n = (t.checklist || []).length, conResp = Boolean(t.responsable);
            const caja = ventana({
                clase: 'is-chica', ico: 'layer-group', color: '#0e7f96', titulo: 'Guardar como plantilla',
                cuerpo: '<div class="segx-campo"><label for="segx-nombre">Nombre de la plantilla</label><input type="text" id="segx-nombre" class="seg-ctl" maxlength="120" value="' + esc(P.recortar(t.titulo, 118)) + '"></div>' +
                    '<p class="segx-nota"><i class="fas fa-circle-check"></i>Se guarda: descripción, tipo, prioridad, repetición' + (n ? ', ' + P.plural(n, 'subtarea', 'subtareas') : '') + (t.fecha_limite ? ' y cuántos días toma' : '') + '. No se guardan los archivos, los comentarios ni el avance.</p>' +
                    (conResp ? '<label class="segx-chk"><input type="checkbox" id="segx-resp" checked><span>Guardar también a los responsables</span></label>' : '') +
                    (P.esAdmin() ? '<label class="segx-chk"><input type="checkbox" id="segx-general"><span>Para toda la Dirección <small>Si no, sólo la ve ' + esc(sd.corto || 'su área') + '.</small></span></label>' : ''),
                pie: '<button type="button" class="seg-btn" data-m="cerrar">Cancelar</button>' + boton('Guardar plantilla', 'check', 'data-x="guardar"', 'seg-btn-primary'),
            });
            if (!caja) return;
            const nombre = caja.querySelector('#segx-nombre');
            setTimeout(() => { nombre.focus(); nombre.select(); }, 60);
            caja.querySelector('[data-x="guardar"]').addEventListener('click', e => trabajando(e.currentTarget, async () => {
                const nom = nombre.value.trim();
                if (!nom) { nombre.focus(); return; }
                const general = Boolean((caja.querySelector('#segx-general') || {}).checked);
                const datos = plantillaDe(C, t, { general, responsables: Boolean((caja.querySelector('#segx-resp') || {}).checked) });
                const c = await P.sb();
                const { error } = await c.from('seguimiento_plantillas').insert({ nombre: nom, subdireccion: general ? null : t.subdireccion, datos, autor: P.usuario().nombre });
                if (error) { toast('No se guardó la plantilla: ' + P.mensajeError(error), 'error'); return; }
                pl.lista = null;
                cerrarVentana();
                toast('Plantilla guardada. Úsala desde «Nueva tarea», en «Plantillas».', 'ok');
            }));
        }
        async function elegirPlantilla() {
            const caja = ventana({ ico: 'layer-group', color: '#0e7f96', titulo: 'Usar una plantilla', cuerpo: '<div id="segx-pl"><div class="seg-skel" style="height:48px"></div></div>' });
            if (!caja) return;
            const cont = caja.querySelector('#segx-pl');
            try { if (!pl.lista) await leerPlantillas(); } catch (e) { if (cont.isConnected) cont.innerHTML = '<div class="seg-vacio-mini">No se pudieron leer: ' + esc(P.mensajeError(e)) + '</div>'; return; }
            if (!cont.isConnected) return;
            const est = { ini: P.hoy() };
            function pintar() {
                if (!pl.lista.length) {
                    cont.innerHTML = '<div class="segx-vacio"><i class="fas fa-layer-group"></i><b>Aún no hay plantillas</b><p>Abre una tarea que ya tengas armada y, en «…» (Más opciones), elige <b>Guardar como plantilla</b>. Después aparece aquí, con sus subtareas y sus tiempos.</p></div>';
                    return;
                }
                cont.innerHTML = '<div class="segx-campo is-linea"><label for="segx-ini">¿Cuándo empieza?</label><input type="date" class="seg-ctl" id="segx-ini" value="' + esc(est.ini) + '"><small>Las fechas se cuentan desde ese día.</small></div>' +
                    '<div class="segx-lista">' + pl.lista.map((p, i) => {
                        const d = p.datos || {}, n = (d.checklist || []).length, sd = C.SUBDIR[p.subdireccion];
                        const tipo = C.TIPO[d.tipo] || C.TIPO.tarea;
                        return '<div class="segx-fila is-pl"><button type="button" data-i="' + i + '"><span class="segx-ico" style="--c:' + (sd ? sd.color : '#12304f') + '"><i class="fas fa-' + tipo.icono + '"></i></span>' +
                            '<span class="segx-fila-txt"><b>' + esc(p.nombre) + '</b><small>' + esc([sd ? sd.corto : 'Toda la Dirección', n ? P.plural(n, 'subtarea', 'subtareas') : 'Sin subtareas', d.dias != null ? 'vence ' + (d.dias ? 'en ' + P.plural(d.dias, 'día', 'días') : 'el mismo día') : '', p.autor ? 'de ' + p.autor : ''].filter(Boolean).join(' · ')) + '</small></span>' +
                            '<span class="segx-usar">Usar<i class="fas fa-arrow-right"></i></span></button>' +
                            (P.esAdmin() || String(p.autor_email || '').toLowerCase() === yo() ? '<button type="button" class="seg-icon-btn" data-borrar="' + i + '" aria-label="Eliminar la plantilla ' + esc(p.nombre) + '"><i class="fas fa-trash-can"></i></button>' : '') + '</div>';
                    }).join('') + '</div>';
            }
            cont.addEventListener('change', e => { if (e.target.id === 'segx-ini') est.ini = e.target.value || P.hoy(); });
            cont.addEventListener('click', async e => {
                const del = e.target.closest('[data-borrar]'), usar = e.target.closest('[data-i]');
                if (del) {
                    const p = pl.lista[+del.dataset.borrar];
                    const r = await P.confirmar({ tono: 'peligro', titulo: '¿Eliminar esta plantilla?', texto: '«' + esc(p.nombre) + '» ya no se podrá usar. Las tareas que se crearon con ella no cambian.', aceptar: 'Eliminar plantilla' });
                    if (r !== 'si') return;
                    const c = await P.sb();
                    const { error } = await c.from('seguimiento_plantillas').delete().eq('id', p.id);
                    if (error) { toast('No se eliminó: ' + P.mensajeError(error), 'error'); return; }
                    pl.lista = pl.lista.filter(x => x.id !== p.id);
                    if (cont.isConnected) pintar();
                } else if (usar) {
                    const p = pl.lista[+usar.dataset.i];
                    cerrarVentana();
                    P.nuevaTarea(Object.assign(tareaDePlantilla(C, p.datos, est.ini), p.subdireccion ? { subdireccion: p.subdireccion } : {}), { plantilla: true });
                    toast('Plantilla «' + P.recortar(p.nombre, 50) + '» lista: revisa las fechas y crea la tarea.', 'ok');
                }
            });
            pintar();
        }

        /* ---------- Menciones en el comentario ---------- */
        const men = { ops: [], i: 0, ini: 0 };
        /** Con cuenta y con acceso al área de la tarea (a los demás la base no les avisa). */
        const mencionables = t => P.personas().filter(p => p.cuenta && p.email && p.email !== yo()
            && (!p.sd || !t || (p.sd === t.subdireccion && (!p.ger || !t.gerencia || C.normalizar(p.ger) === C.normalizar(t.gerencia)))));
        const ocultarMenciones = () => { men.ops = []; const el = $('segx-men'); if (el) { el.hidden = true; el.innerHTML = ''; } };
        function pintarMenciones() {
            const el = $('segx-men');
            if (!el) return;
            el.hidden = !men.ops.length;
            el.innerHTML = men.ops.map((p, i) => '<button type="button" role="option" aria-selected="' + (i === men.i) + '" class="' + (i === men.i ? 'is-on' : '') + '" data-men="' + i + '">' + P.avatar(p.nombre) +
                '<span><b>' + esc(p.nombre) + '</b>' + (p.cargo || p.puesto ? '<small>' + esc(p.cargo || p.puesto) + '</small>' : '') + '</span></button>').join('');
        }
        function alEscribir(ta) {
            if (!P.listo()) return;
            const m = mencionEn(ta.value, ta.selectionStart);
            if (!m) { ocultarMenciones(); return; }
            men.ini = m.ini; men.i = 0;
            men.ops = sugerirMenciones(C, mencionables(P.tareaDelPanel()), m.q);
            pintarMenciones();
        }
        function ponerMencion(i) {
            const ta = $('seg-composer'), p = men.ops[i];
            if (!ta || !p) return;
            const fin = ta.selectionStart, despues = ta.value.slice(fin);
            const puesto = '@' + p.nombre + (/^\s/.test(despues) ? '' : ' ');
            ta.value = ta.value.slice(0, men.ini) + puesto + despues;
            ocultarMenciones();
            ta.focus();
            ta.setSelectionRange(men.ini + puesto.length, men.ini + puesto.length);
        }
        /** Teclas con la lista abierta. true si la usó. */
        function tecla(e) {
            if (!men.ops.length || !$('segx-men') || $('segx-men').hidden) return false;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') men.i = (men.i + (e.key === 'ArrowDown' ? 1 : men.ops.length - 1)) % men.ops.length;
            else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); ponerMencion(men.i); return true; }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ocultarMenciones(); return true; }
            else return false;
            e.preventDefault();
            pintarMenciones();
            return true;
        }
        /** El botón «@»: lo escribe y abre la lista (en el teléfono, sin buscar la tecla). */
        function mencionar() {
            const ta = $('seg-composer');
            if (!ta) return;
            const p = ta.selectionStart == null ? ta.value.length : ta.selectionStart, antes = ta.value.slice(0, p);
            const txt = (antes && !/\s$/.test(antes) ? ' ' : '') + '@';
            ta.value = antes + txt + ta.value.slice(p);
            ta.focus();
            ta.setSelectionRange(p + txt.length, p + txt.length);
            alEscribir(ta);
            if (!men.ops.length) toast('Todavía no hay usuarios de esta área a quién mencionar.', 'info');
        }

        /* ---------- Invitación a activar los avisos del teléfono ---------- */
        const CLAVE_INV = 'aifa_seg_invita_avisos', DIAS_INV = 7;
        async function invitar() {
            const el = $('seg-invita'), A = global.AifaPush;
            if (!el || !A || el.dataset.lista) return;
            el.dataset.lista = '1';
            try { const v = +localStorage.getItem(CLAVE_INV); if (v && Date.now() - v < DIAS_INV * 86400e3) return; } catch (_) { /* sin almacenamiento: se ofrece */ }
            const est = await A.estado().catch(() => 'sin_soporte');
            if (['activo', 'local', 'sin_soporte'].includes(est)) return;
            // Si ya los recibe en algún aparato suyo, no se le insiste en los demás.
            try { const c = await P.sb(); const r = await c.from('push_subscriptions').select('id').limit(1); if (r.error || (r.data || []).length) return; } catch (_) { return; }
            const directo = est !== 'ios_instalar' && est !== 'bloqueado' && Boolean(A.instalada && A.instalada());
            el.innerHTML = '<span class="segx-inv-ico"><i class="fas fa-bell"></i></span><div class="segx-inv-txt"><b>Entérate en tu teléfono, al momento</b>' +
                '<small>Cuando te asignen una tarea, te comenten, cambie una fecha o esté por vencer.</small></div>' +
                boton(directo ? 'Activar avisos' : 'Cómo activarlos', directo ? 'bell' : 'mobile-screen', 'data-inv="si"', 'seg-btn-primary seg-btn-sm') +
                '<button type="button" class="seg-icon-btn" data-inv="no" aria-label="Ahora no"' + tip('Ahora no', 'Te lo vuelvo a ofrecer en una semana. Siempre está en «Avisos».') + '><i class="fas fa-xmark"></i></button>';
            el.hidden = false;
            el.addEventListener('click', async e => {
                const b = e.target.closest('[data-inv]');
                if (!b) return;
                if (b.dataset.inv === 'no') { try { localStorage.setItem(CLAVE_INV, String(Date.now())); } catch (_) { /* nada */ } el.hidden = true; return; }
                if (!directo) { P.menuAvisos(b); return; }
                await trabajando(b, async () => { if (await P.activarAvisos()) el.hidden = true; });
            });
        }

        document.addEventListener('mousedown', e => {
            const b = e.target.closest && e.target.closest('[data-men]');
            if (b) { e.preventDefault(); ponerMencion(+b.dataset.men); } else if (men.ops.length && e.target.id !== 'seg-composer') ocultarMenciones();
        });

        return {
            puedePedir, pedir, aprobar, responder, htmlPlazo, htmlPorResponder, verPorResponder, porResponder,
            retirar: t => llamarProrroga('seguimiento_prorroga_retirar', { p_id: t.id }, () => 'Solicitud retirada: sigue la misma fecha.'),
            decide, lista, verCarga, pasarPendientes, puedePasar, guardarPlantilla, elegirPlantilla,
            alEscribir, tecla, mencionar, ocultarMenciones,
            menciones: (texto, t) => mencionesDe(C, texto, mencionables(t)),
            resaltar: html => resaltarMenciones(html, P.personas().filter(p => p.cuenta).map(p => esc(p.nombre))),
            invitar,
        };
    }

    const api = { pendiente, admiteProrroga, fechasMas, mencionEn, sugerirMenciones, mencionesDe, resaltarMenciones, plantillaDe, tareaDePlantilla, papelDe, traspasar, crear };
    global.SeguimientoExtra = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
