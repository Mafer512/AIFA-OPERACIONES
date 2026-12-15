/* ==========================================================================
   Dirección · Calendario (privado)
   Lo que un jefe tiene programado día con día. La base decide quién ve qué
   (db/agenda_privada.sql): aquí sólo se pinta lo que ella entrega.

   Cuidados de privacidad en la página:
   · Nada de la agenda se guarda en el navegador: sólo en memoria. Lo único que se
     recuerda es si la persona pidió ocultar las tareas del inicio (sí o no).
   · Al cerrar sesión o cambiar de cuenta se borra todo de la pantalla y la memoria.
   · En el inicio, quien tiene acceso ve lo de hoy y mañana en su propio renglón,
     abajo del de comités. Con el ojo se ocultan las tareas (al proyectar la
     pantalla, por ejemplo) y sólo queda cuántas son.
   · Sin tiempo real: se relee al entrar y cada minuto.
   · Recordatorios al teléfono sólo si la tarea lo pide, por su propia fila privada
     (db/calendario_avisos.sql); cada quien puede ocultar el nombre de la tarea.
   ========================================================================== */
(function () {
    'use strict';
    if (window.AgendaPrivada && window.AgendaPrivada.iniciado) return;

    const $ = id => document.getElementById(id);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    const DIAS_C = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const PAPEL = { dueno: 'Dueño', captura: 'Captura', consulta: 'Sólo consulta' };

    /* ---------- Fechas (días calendario, hora local) ---------- */
    const aISO = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const deISO = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : null; };
    const hoy = () => aISO(new Date());
    const sumarDias = (iso, n) => { const d = deISO(iso); d.setDate(d.getDate() + n); return aISO(d); };
    const lunesDe = iso => sumarDias(iso, -((deISO(iso).getDay() + 6) % 7));
    const fechaLarga = iso => { const d = deISO(iso); return d ? DIAS[d.getDay()].replace(/^./, c => c.toUpperCase()) + ' ' + d.getDate() + ' de ' + MESES[d.getMonth()] : ''; };
    const fechaCorta = iso => { const d = deISO(iso); return d ? DIAS_C[d.getDay()] + ' ' + d.getDate() + ' ' + MESES[d.getMonth()].slice(0, 3) : ''; };
    const hora = h => (h ? String(h).slice(0, 5) : '');

    /* ---------- Tipo de actividad: da el color. Se elige al editar; si no, se deduce de lo escrito ---------- */
    const TIPOS = {
        junta: ['Junta', 'fa-users', /\b(junta|reunion|acuerdo|comite|sesion|mesa de|audiencia|entrevista)/],
        llamada: ['Llamada', 'fa-phone', /\b(llamad|llamar|videollamada|videoconferencia|telefon)/],
        evento: ['Evento', 'fa-award', /\b(ceremonia|evento|inauguracion|aniversario|homenaje|honores|graduacion|celebracion|comida|desayuno|cena|brindis|posada)/],
        visita: ['Visita o recorrido', 'fa-route', /\b(visita|recorrido|viaje|vuelo|traslado|inspeccion|supervision|gira)/],
        documento: ['Documento', 'fa-file-signature', /\b(firm|oficio|document|entreg|enviar|reporte|informe|presupuesto|revis|responder|correo|nota informativa)/],
        clase: ['Clase o curso', 'fa-graduation-cap', /\b(clase|curso|capacitacion|taller|conferencia|seminario|platica|simulacro)/],
        personal: ['Personal', 'fa-user', /\b(personal|medic|doctor|dentista|cumpleanos|familia|vacacion)/],
        otro: ['Otro', 'fa-bookmark', null],
    };
    function tipoDe(t) {
        if (t.tipo && TIPOS[t.tipo]) return t.tipo;
        const x = String(t.titulo || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        let mejor = 'otro', donde = Infinity;   // gana la palabra que aparece primero
        Object.keys(TIPOS).forEach(k => { const i = TIPOS[k][2] ? x.search(TIPOS[k][2]) : -1; if (i >= 0 && i < donde) { donde = i; mejor = k; } });
        return mejor;
    }

    /* ---------- Captura rápida: «10:30 Junta con SENEAM», «9 a 11am Revisión», «! Firmar oficio» ---------- */
    function parseCaptura(texto) {
        let t = String(texto || '').trim().replace(/\s+/g, ' ');
        let prioridad = 'normal';
        if (/^!+\s*/.test(t) || /\s!+$/.test(t)) { prioridad = 'alta'; t = t.replace(/^!+\s*/, '').replace(/\s!+$/, ''); }
        const suf = '(a\\.?\\s?m\\.?|p\\.?\\s?m\\.?|hrs?\\.?|h)';
        const re = new RegExp('^(?:a las\\s+)?(\\d{1,2})(?:[:.](\\d{2}))?\\s*' + suf + '?(?:\\s*(?:-|–|a)\\s*(\\d{1,2})(?:[:.](\\d{2}))?\\s*' + suf + '?)?\\s+(.+)$', 'i');
        const m = re.exec(t);
        const aHora = (h, mi, s, sufijoFin) => {
            let n = +h;
            const sx = String(s || sufijoFin || '').toLowerCase();
            if (/^p/.test(sx) && n < 12) n += 12;
            if (/^a/.test(sx) && n === 12) n = 0;
            if (n > 23 || (mi && +mi > 59)) return null;
            return String(n).padStart(2, '0') + ':' + (mi || '00');
        };
        // Sólo es hora si trae minutos o am/pm/h, o si es rango («9 a 11»): «3 informes» no es una hora.
        if (m && (m[2] || m[3] || m[4] || m[5])) {
            const ini = aHora(m[1], m[2], m[3], m[6]);
            const fin = m[4] ? aHora(m[4], m[5], m[6]) : null;
            if (ini && m[7].trim()) {
                return { titulo: m[7].trim().slice(0, 200), hora: ini, hora_fin: fin && fin >= ini ? fin : null, prioridad };
            }
        }
        return { titulo: t.slice(0, 200), hora: null, hora_fin: null, prioridad };
    }

    /* ---------- Estado (sólo en memoria) ---------- */
    const st = {
        listo: false, email: '', super: false, agendas: [], actual: null,
        vista: 'dia', fecha: hoy(), tareas: [], atrasadas: [], rango: null, cargando: false, error: null, barra: null, avisoNuevo: null,
    };
    const agenda = () => st.agendas.find(a => a.id === st.actual) || null;
    const rol = () => (agenda() || {}).rol || null;
    const puedeCapturar = () => ['dueno', 'captura'].includes(rol());
    const puedeAdministrar = () => rol() === 'dueno' || st.super;
    const miembroDeAlguna = () => st.agendas.some(a => a.rol);

    async function sb() {
        let c = window.supabaseClient;
        if (!c && typeof window.ensureSupabaseClient === 'function') { try { c = await window.ensureSupabaseClient(); } catch (_) { c = null; } }
        return c || null;
    }
    const errTxt = e => String((e && (e.message || e.error_description)) || e || 'Error');

    function toast(msg, tipo) {
        let cont = $('agp-toasts');
        if (!cont) { cont = document.createElement('div'); cont.id = 'agp-toasts'; cont.className = 'agp-toasts'; document.body.appendChild(cont); }
        const el = document.createElement('div');
        el.className = 'agp-toast is-' + (tipo || 'ok');
        el.setAttribute('role', 'status');
        el.textContent = msg;
        cont.appendChild(el);
        setTimeout(() => el.remove(), 4200);
    }

    /* ==========================================================================
       Acceso: ¿quién soy y qué agendas veo?
       ========================================================================== */
    async function revisar() {
        if (st.detenido) return;
        const c = await sb();
        if (!c || st.detenido) return;
        let email = '';
        try { const r = await c.auth.getSession(); email = String((r && r.data && r.data.session && r.data.session.user && r.data.session.user.email) || '').toLowerCase(); } catch (_) { email = ''; }
        if (!email) { olvidar(); return; }
        if (email !== st.email) olvidar();
        st.email = email;
        const { data, error } = await c.rpc('agpriv_mis_agendas');
        if (error || !data || typeof data !== 'object') { olvidar(); st.email = email; return; }   // sin el script o sin permiso: nada
        st.super = Boolean(data.super || data.superadmin);
        st.agendas = Array.isArray(data.agendas) ? data.agendas : [];
        if (!agenda()) st.actual = (st.agendas.find(a => a.rol) || st.agendas[0] || {}).id || null;
        st.listo = true;
        pintarMenu();
        refrescarBarra();
        if (seccionActiva()) entrar();
    }

    /** Se borra todo lo de la cuenta anterior: memoria, pantalla, barra y menú. */
    function olvidar() {
        Object.assign(st, { listo: false, email: '', super: false, agendas: [], actual: null, tareas: [], atrasadas: [], rango: null, error: null, barra: null, avisoNuevo: null });
        const raiz = $('agp-root');
        if (raiz) raiz.innerHTML = '';
        cerrarModal();
        if (window.ComboBonito) window.ComboBonito.cerrar();
        quitarBarra();
        pintarMenu();
        if (seccionActiva() && typeof window.showSection === 'function') {
            try { window.showSection(typeof window.getDefaultAllowedSection === 'function' ? window.getDefaultAllowedSection() : 'operaciones-totales'); } catch (_) { /* nada */ }
        }
    }

    function pintarMenu() {
        const link = $('menu-agenda-privada');
        if (!link) return;
        const ver = st.listo && (st.super || st.agendas.length > 0);
        link.style.display = ver ? '' : 'none';
        link.setAttribute('aria-hidden', ver ? 'false' : 'true');
    }

    /* ==========================================================================
       Sección
       ========================================================================== */
    function asegurarSeccion() {
        if ($('agenda-privada-section')) return $('agenda-privada-section');
        const host = ($('seguimiento-section') || $('agenda-section') || document.querySelector('.content-section'))?.parentElement;
        if (!host) return null;
        host.insertAdjacentHTML('beforeend', '<div id="agenda-privada-section" class="content-section"><div class="agp" id="agp-root"></div></div>');
        return $('agenda-privada-section');
    }
    const seccionActiva = () => Boolean($('agenda-privada-section') && $('agenda-privada-section').classList.contains('active'));

    function abrirModulo(fecha) {
        if (fecha) { st.fecha = fecha; st.vista = 'dia'; }
        const link = $('menu-agenda-privada');
        if (typeof window.showSection === 'function') window.showSection('agenda-privada', link);
        if (document.body.classList.contains('navdeck-mode') && !document.body.classList.contains('navdeck-active')) {
            document.body.classList.add('navdeck-active');
            try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { window.scrollTo(0, 0); }
        }
        if (seccionActiva()) entrar();
    }

    function entrar() {
        if (!st.listo) { pintarEsperando(); return; }
        if (!st.agendas.length) { pintarSinAcceso(); return; }
        cargar();
    }

    function pintarEsperando() {
        const r = $('agp-root');
        if (r) r.innerHTML = '<div class="agp-vacio"><i class="fas fa-circle-notch fa-spin"></i>Revisando tu acceso…</div>';
    }
    function pintarSinAcceso() {
        const r = $('agp-root');
        if (!r) return;
        r.innerHTML = '<div class="agp-vacio"><i class="fas fa-lock"></i><b>Sin acceso</b><span>Este calendario es privado. Sólo lo ve quien su dueño autoriza.</span>' +
            (st.super ? '<button type="button" class="agp-btn agp-btn-pri" data-agp="nueva-agenda"><i class="fas fa-plus"></i>Nuevo calendario</button>' : '') + '</div>';
    }

    /* ---------- Rango que se pide ---------- */
    function rangoVista() {
        if (st.vista === 'semana') { const a = lunesDe(st.fecha); return { desde: a, hasta: sumarDias(a, 6) }; }
        // El mes completo (el día lo usa para el mini calendario y «Lo que viene»).
        const d = deISO(st.fecha);
        const desde = lunesDe(aISO(new Date(d.getFullYear(), d.getMonth(), 1, 12)));
        const fin = sumarDias(desde, 41), dos = sumarDias(st.fecha, 14);
        return { desde, hasta: st.vista === 'dia' && dos > fin ? dos : fin };
    }

    async function cargar(silencioso) {
        const ag = agenda();
        if (!ag) { pintarSinAcceso(); return; }
        if (!ag.rol) { pintar(); return; }   // superadministrador que no es miembro: no ve el contenido
        const c = await sb();
        if (!c) return;
        const r = rangoVista();
        st.conserva = Boolean(silencioso);
        st.cargando = !silencioso;
        if (!silencioso) pintar();
        const consultas = [
            c.from('agpriv_tareas').select('*').eq('agenda_id', ag.id).gte('fecha', r.desde).lte('fecha', r.hasta)
                .order('fecha', { ascending: true }).order('hora', { ascending: true, nullsFirst: true }).limit(2000),
        ];
        // En el día de hoy: lo que quedó pendiente de días anteriores (últimos 60 días).
        const verAtrasadas = st.vista === 'dia' && st.fecha === hoy();
        if (verAtrasadas) {
            consultas.push(c.from('agpriv_tareas').select('*').eq('agenda_id', ag.id).eq('estado', 'pendiente')
                .lt('fecha', hoy()).gte('fecha', sumarDias(hoy(), -60)).order('fecha', { ascending: true }).limit(200));
        }
        const [t, a] = await Promise.all(consultas);
        if (ag.id !== st.actual) return;   // cambió de agenda mientras tanto
        st.cargando = false;
        if (t.error) { st.error = errTxt(t.error); pintar(); return; }
        st.error = null;
        st.tareas = t.data || [];
        st.atrasadas = verAtrasadas && a && !a.error ? (a.data || []) : [];
        st.rango = r;
        pintar();
    }

    /* ==========================================================================
       Pintar
       ========================================================================== */
    function pintar() {
        const raiz = $('agp-root');
        if (!raiz || !st.listo) return;
        const ag = agenda();
        if (!ag) { pintarSinAcceso(); return; }
        // Si alguien está escribiendo, lo que lleva no se pierde al refrescar.
        const campos = ['agp-captura', 'agp-captura-hora', 'agp-captura-dia'];
        const antes = {}, foco = (document.activeElement || {}).id;
        campos.forEach(id => { if ($(id)) antes[id] = $(id).value; });
        raiz.innerHTML = htmlCabecera(ag) + (ag.rol ? htmlBarraVista() + htmlCaptura() + htmlCuerpo() : htmlSoloAdmin(ag));
        campos.forEach(id => { if ($(id) && antes[id] != null && (st.conserva || id !== 'agp-captura-dia')) { if (id === 'agp-captura-dia') ponFecha($(id), antes[id]); else $(id).value = antes[id]; } });
        if (campos.includes(foco) && $(foco)) { const c = $(foco); c.dataset.callado = '1'; c.focus(); delete c.dataset.callado; }
        embellecer(raiz);
        pintarResumen();
    }

    /* ---------- Encabezado ---------- */
    function htmlCabecera(ag) {
        return '<header class="agp-cab">' +
            '<span class="agp-cab-ico" aria-hidden="true"><i class="fas fa-calendar-day"></i></span>' +
            '<div class="agp-cab-id">' +
              '<span class="agp-candado" title="Sólo lo ven las personas autorizadas"><i class="fas fa-lock" aria-hidden="true"></i>Privado · ' + esc(ag.rol ? PAPEL[ag.rol] : 'Administras el acceso') + '</span>' +
              '<div class="agp-nombre-f">' + (st.agendas.length > 1
                ? '<select class="agp-sel agp-cab-sel" id="agp-agenda" aria-label="Calendario">' + st.agendas.map(a => '<option value="' + esc(a.id) + '"' + (a.id === ag.id ? ' selected' : '') + '>' + esc(a.nombre) + (a.rol ? '' : ' (sólo administras)') + '</option>').join('') + '</select>'
                : '<h2 class="agp-nombre">' + esc(ag.nombre) + '</h2>') +
                (puedeAdministrar() ? '<button type="button" class="agp-lapiz" data-agp="renombrar" title="Cambiar el nombre" aria-label="Cambiar el nombre del calendario"><i class="fas fa-pen" aria-hidden="true"></i></button>' : '') + '</div>' +
            '</div>' +
            (ag.rol ? '<div class="agp-resumen" id="agp-resumen"></div>' : '') +
            '<div class="agp-cab-acc">' +
              (ag.rol ? '<button type="button" class="agp-btn agp-btn-ico" data-agp="avisos" title="Mis avisos" aria-label="Mis avisos"><i class="fas fa-bell" aria-hidden="true"></i></button>' : '') +
              (puedeAdministrar() ? '<button type="button" class="agp-btn" data-agp="acceso" title="Quién tiene acceso"><i class="fas fa-user-shield" aria-hidden="true"></i><span>Acceso</span></button>' : '') +
              (st.super ? '<button type="button" class="agp-btn" data-agp="nueva-agenda" title="Nuevo calendario"><i class="fas fa-plus" aria-hidden="true"></i><span>Nuevo calendario</span></button>' : '') +
            '</div>' +
            '</header>';
    }

    /** Hoy, mañana y lo que sigue: sale de lo mismo que el renglón del inicio. */
    function pintarResumen() {
        const r = $('agp-resumen'), d = st.barra;
        if (!r) return;
        if (!d) { r.innerHTML = ''; return; }
        const mias = l => l.filter(t => t.agenda_id === st.actual && t.estado === 'pendiente');
        const h = mias(d.dHoy), m = mias(d.dManana);
        const sigue = h.find(t => t.hora && !yaPaso(t)) || m.find(t => t.hora);
        const dato = (n, txt, f) => '<button type="button" class="agp-dato" data-agp="dia" data-f="' + f + '"><b>' + n + '</b><span>' + txt + '</span></button>';
        r.innerHTML = dato(h.length, h.length === 1 ? 'pendiente hoy' : 'pendientes hoy', d.hoy) + dato(m.length, 'para mañana', d.manana) +
            (sigue ? '<button type="button" class="agp-dato is-sigue" data-agp="dia" data-f="' + esc(sigue.fecha) + '"><b>' + esc(hora(sigue.hora)) + '</b><span>' + (sigue.fecha === d.hoy ? 'Sigue: ' : 'Mañana: ') + esc(sigue.titulo) + '</span></button>' : '');
    }

    /** Anterior · Hoy · Siguiente, la fecha, el avance y las vistas. */
    function htmlBarraVista() {
        const f = deISO(st.fecha);
        const mayus = x => x.replace(/^./, c => c.toUpperCase());
        let titulo, sub;
        if (st.vista === 'dia') {
            titulo = fechaLarga(st.fecha);
            const dif = Math.round((deISO(st.fecha) - deISO(hoy())) / 864e5);
            sub = dif === 0 ? 'Hoy' : dif === 1 ? 'Mañana' : dif === -1 ? 'Ayer' : dif > 0 ? 'En ' + dif + ' días' : 'Hace ' + -dif + ' días';
        } else if (st.vista === 'semana') {
            const a = deISO(lunesDe(st.fecha)), z = deISO(sumarDias(lunesDe(st.fecha), 6));
            titulo = a.getDate() + (a.getMonth() === z.getMonth() ? '' : ' de ' + MESES[a.getMonth()]) + ' al ' + z.getDate() + ' de ' + MESES[z.getMonth()];
            sub = lunesDe(st.fecha) === lunesDe(hoy()) ? 'Esta semana' : 'Semana · ' + z.getFullYear();
        } else {
            titulo = mayus(MESES[f.getMonth()]) + ' ' + f.getFullYear();
            sub = st.fecha.slice(0, 7) === hoy().slice(0, 7) ? 'Este mes' : 'Mes';
        }
        const r = rangoTitulo();
        const vis = st.tareas.filter(t => t.fecha >= r.desde && t.fecha <= r.hasta && t.estado !== 'cancelada');
        const hechas = vis.filter(t => t.estado === 'hecha').length;
        const pct = vis.length ? Math.round(100 * hechas / vis.length) : 0;
        const vistas = [['dia', 'Día', 'fa-calendar-day'], ['semana', 'Semana', 'fa-calendar-week'], ['mes', 'Mes', 'fa-calendar-days']];
        return '<div class="agp-tb">' +
            '<div class="agp-nav">' +
              '<button type="button" class="agp-ico" data-agp="ant" aria-label="Anterior"><i class="fas fa-chevron-left" aria-hidden="true"></i></button>' +
              '<button type="button" class="agp-btn agp-hoy" data-agp="hoy">Hoy</button>' +
              '<button type="button" class="agp-ico" data-agp="sig" aria-label="Siguiente"><i class="fas fa-chevron-right" aria-hidden="true"></i></button>' +
            '</div>' +
            '<div class="agp-titulo"><small>' + esc(sub) + '</small><b>' + esc(titulo) + '</b></div>' +
            (vis.length ? '<div class="agp-avance"><span><i style="width:' + pct + '%"></i></span><small>' + hechas + ' de ' + vis.length + (vis.length === 1 ? ' hecha' : ' hechas') + '</small></div>' : '') +
            '<div class="agp-vistas" role="group" aria-label="Vista">' + vistas.map(([k, n, i]) => '<button type="button" data-agp="vista" data-v="' + k + '" class="' + (st.vista === k ? 'is-on' : '') + '" aria-pressed="' + (st.vista === k) + '"><i class="fas ' + i + '" aria-hidden="true"></i>' + n + '</button>').join('') + '</div>' +
            '</div>';
    }
    /** Los días que nombra el título (el mes, sin los días vecinos que completan la cuadrícula). */
    function rangoTitulo() {
        if (st.vista === 'semana') return { desde: lunesDe(st.fecha), hasta: sumarDias(lunesDe(st.fecha), 6) };
        if (st.vista === 'mes') { const d = deISO(st.fecha); return { desde: aISO(new Date(d.getFullYear(), d.getMonth(), 1, 12)), hasta: aISO(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)) }; }
        return { desde: st.fecha, hasta: st.fecha };
    }

    function htmlSoloAdmin(ag) {
        return '<div class="agp-vacio agp-panel"><span class="agp-vacio-ico"><i class="fas fa-user-shield" aria-hidden="true"></i></span><b>Administras el acceso a «' + esc(ag.nombre) + '»</b>' +
            '<span>Por privacidad no ves lo que hay dentro: sólo quién entra. Su dueño' + (ag.dueno ? ' es ' + esc(ag.dueno) : '') + '.</span>' +
            '<button type="button" class="agp-btn agp-btn-pri" data-agp="acceso"><i class="fas fa-user-shield" aria-hidden="true"></i>Ver quién tiene acceso</button></div>';
    }

    function htmlCaptura() {
        if (!puedeCapturar()) return '<div class="agp-sololee"><i class="fas fa-eye" aria-hidden="true"></i>Tu acceso es de sólo consulta.</div>';
        return '<form class="agp-captura" id="agp-form" autocomplete="off">' +
            '<input id="agp-captura" type="text" maxlength="220" enterkeyhint="done" placeholder="Nueva tarea… Ej. 10:30 Junta con SENEAM" aria-label="Nueva tarea" title="Con la hora al principio («10:30 …», «9 a 11am …») queda en su horario. Con «!» al inicio, es importante.">' +
            htmlHora('agp-captura-hora', '', 'aria-label="Hora (opcional)"', 'Hora') +
            htmlFecha('agp-captura-dia', st.fecha) +
            '<button type="button" class="agp-cb' + (st.avisoNuevo == null ? '' : ' is-on') + '" data-agp="aviso-nuevo" title="Avisarme antes" aria-label="Recordatorio: ' + esc(textoAviso(st.avisoNuevo)) + '"><i class="' + (st.avisoNuevo == null ? 'far' : 'fas') + ' fa-bell" aria-hidden="true"></i><span>' + (st.avisoNuevo == null ? 'Aviso' : esc(textoAviso(st.avisoNuevo))) + '</span></button>' +
            '<button type="submit" class="agp-btn agp-btn-pri"><i class="fas fa-plus" aria-hidden="true"></i><span>Agregar</span></button>' +
            '</form>';
    }

    function htmlCuerpo() {
        if (st.error) return '<div class="agp-vacio agp-panel is-error"><span class="agp-vacio-ico"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i></span><b>No se pudo cargar</b><span>' + esc(st.error) + '</span><button type="button" class="agp-btn" data-agp="recargar">Reintentar</button></div>';
        if (st.cargando && !st.rango) return '<div class="agp-vacio"><i class="fas fa-circle-notch fa-spin" aria-hidden="true"></i>Cargando…</div>';
        if (st.vista === 'semana') return htmlSemana() + htmlLeyenda();
        if (st.vista === 'mes') return htmlMes() + htmlLeyenda();
        return htmlDia();
    }

    const delDia = iso => st.tareas.filter(t => t.fecha === iso)
        .sort((a, b) => (a.hora ? 1 : 0) - (b.hora ? 1 : 0) || String(a.hora || '').localeCompare(String(b.hora || '')) || (b.prioridad === 'alta') - (a.prioridad === 'alta'));

    /** Qué color es cada tipo: sólo los que hay a la vista. */
    function htmlLeyenda() {
        const r = rangoTitulo();
        const hay = new Set(st.tareas.filter(t => t.fecha >= r.desde && t.fecha <= r.hasta && t.estado !== 'cancelada').map(tipoDe));
        const l = Object.keys(TIPOS).filter(k => hay.has(k));
        return l.length ? '<div class="agp-leyenda">' + l.map(k => '<span class="t-' + k + '"><i class="fas ' + TIPOS[k][1] + '" aria-hidden="true"></i>' + TIPOS[k][0] + '</span>').join('') + '</div>' : '';
    }

    const claseT = t => 't-' + tipoDe(t) + (t.estado === 'hecha' ? ' is-hecha' : '') + (t.estado === 'cancelada' ? ' is-cancelada' : '') + (t.prioridad === 'alta' ? ' is-alta' : '') + (yaPaso(t) ? ' is-pasada' : '');

    function htmlTarea(t, opc) {
        const o = opc || {};
        const ed = puedeCapturar();
        const hecha = t.estado === 'hecha', cancelada = t.estado === 'cancelada';
        const meta = [o.fecha ? ['fa-calendar', fechaCorta(t.fecha)] : null, t.avisar_min != null && t.hora && t.estado === 'pendiente' ? ['fa-bell', textoAviso(t.avisar_min) + (t.avisar_min ? ' antes' : '')] : null, t.lugar ? ['fa-location-dot', t.lugar] : null, t.notas ? ['fa-note-sticky', t.notas] : null].filter(Boolean);
        const tipo = TIPOS[tipoDe(t)];
        return '<article class="agp-t ' + claseT(t) + '" data-id="' + esc(t.id) + '">' +
            '<button type="button" class="agp-t-cuerpo" data-agp="editar">' +
              '<span class="agp-t-hora">' + (t.hora ? '<b>' + esc(hora(t.hora)) + '</b>' + (t.hora_fin ? '<small>' + esc(hora(t.hora_fin)) + '</small>' : '') : '<small>Sin hora</small>') + '</span>' +
              '<span class="agp-t-ico" title="' + esc(tipo[0]) + '"><i class="fas ' + tipo[1] + '" aria-hidden="true"></i></span>' +
              '<span class="agp-t-txt"><b>' + esc(t.titulo) + '</b>' +
                (t.prioridad === 'alta' ? '<em><i class="fas fa-circle-exclamation" aria-hidden="true"></i>Importante</em>' : '') +
                (meta.length ? '<small>' + meta.map(([i, x]) => '<span><i class="fas ' + i + '" aria-hidden="true"></i>' + esc(x) + '</span>').join('') + '</small>' : '') +
              '</span>' +
            '</button>' +
            (o.mover && ed ? '<button type="button" class="agp-btn agp-btn-sm" data-agp="a-hoy">Pasar a hoy</button>' : '') +
            '<button type="button" class="agp-check" data-agp="hecha" aria-pressed="' + hecha + '" title="' + (hecha ? 'Marcar como pendiente' : 'Marcar como hecha') + '" aria-label="' + (hecha ? 'Marcar como pendiente' : 'Marcar como hecha') + '"' + (ed && !cancelada ? '' : ' disabled') + '><i class="fas fa-check" aria-hidden="true"></i></button>' +
            '</article>';
    }

    /* ---------- Día ---------- */
    function htmlDia() {
        const lista = delDia(st.fecha);
        const sinHora = lista.filter(t => !t.hora), conHora = lista.filter(t => t.hora);
        const atr = st.atrasadas;
        // En el día de hoy, una raya marca por dónde va la hora.
        const d = new Date(), ahora = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        const raya = '<div class="agp-ahora" aria-hidden="true"><span>' + ahora + '</span></div>';
        const corte = st.fecha === hoy() ? conHora.findIndex(t => hora(t.hora) > ahora) : -2;
        const horario = conHora.map((t, i) => (i === corte ? raya : '') + htmlTarea(t)).join('') + (corte === -1 ? raya : '');
        const prox = st.tareas.filter(t => t.fecha > st.fecha && t.estado === 'pendiente')
            .sort((a, b) => a.fecha.localeCompare(b.fecha) || String(a.hora || '').localeCompare(String(b.hora || ''))).slice(0, 5);
        return '<div class="agp-dia">' +
            '<div class="agp-dia-main">' +
              (atr.length ? '<section class="agp-panel agp-atr"><div class="agp-atr-h"><i class="fas fa-clock-rotate-left" aria-hidden="true"></i><b>' + atr.length + (atr.length === 1 ? ' pendiente de días anteriores' : ' pendientes de días anteriores') + '</b>' +
                  (puedeCapturar() && atr.length > 1 ? '<button type="button" class="agp-btn agp-btn-sm" data-agp="todas-a-hoy">Pasar todas a hoy</button>' : '') + '</div><div class="agp-lista">' +
                  atr.map(t => htmlTarea(t, { fecha: true, mover: true })).join('') + '</div></section>' : '') +
              (!lista.length ? '<div class="agp-vacio agp-panel"><span class="agp-vacio-ico"><i class="fas fa-mug-hot" aria-hidden="true"></i></span><b>Día libre</b><span>Nada programado para este día.' + (puedeCapturar() ? ' Escríbelo arriba y presiona Enter.' : '') + '</span></div>' : '') +
              (conHora.length ? '<section class="agp-panel"><h3><i class="far fa-clock" aria-hidden="true"></i>Con horario<span>' + conHora.length + '</span></h3><div class="agp-lista">' + horario + '</div></section>' : '') +
              (sinHora.length ? '<section class="agp-panel"><h3><i class="fas fa-list-check" aria-hidden="true"></i>Durante el día<span>' + sinHora.length + '</span></h3><div class="agp-lista is-sinhora">' + sinHora.map(t => htmlTarea(t)).join('') + '</div></section>' : '') +
            '</div>' +
            '<aside class="agp-lado">' + htmlMini() +
              (prox.length ? '<section class="agp-panel agp-prox"><h3><i class="fas fa-forward" aria-hidden="true"></i>Lo que viene</h3>' + prox.map(t => '<button type="button" class="t-' + tipoDe(t) + '" data-agp="dia" data-f="' + esc(t.fecha) + '"><i aria-hidden="true"></i><span><b>' + esc(t.titulo) + '</b><small>' + esc(fechaCorta(t.fecha)) + (t.hora ? ' · ' + esc(hora(t.hora)) : '') + '</small></span></button>').join('') + '</section>' : '') +
            '</aside></div>';
    }

    /** Días que se pintan del mes: semanas completas, sólo las que hacen falta. */
    function diasDelMes(iso) {
        const d = deISO(iso);
        const fin = aISO(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12));
        const out = [];
        for (let x = lunesDe(aISO(new Date(d.getFullYear(), d.getMonth(), 1, 12))); x <= fin || out.length % 7; x = sumarDias(x, 1)) out.push(x);
        return out;
    }
    const puntos = lista => {
        const ts = [...new Set(lista.map(tipoDe))].slice(0, 4);
        return ts.length ? '<span class="agp-puntos" aria-hidden="true">' + ts.map(k => '<i class="t-' + k + '"></i>').join('') + '</span>' : '';
    };

    function htmlMini() {
        const mes = st.fecha.slice(0, 7), d = deISO(st.fecha);
        return '<section class="agp-panel agp-mini"><h3>' + MESES[d.getMonth()].replace(/^./, c => c.toUpperCase()) + ' ' + d.getFullYear() + '</h3>' +
            '<div class="agp-mini-g">' + ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(x => '<small aria-hidden="true">' + x + '</small>').join('') +
            diasDelMes(st.fecha).map(iso => {
                const l = delDia(iso).filter(t => t.estado !== 'cancelada');
                return '<button type="button" data-agp="dia" data-f="' + iso + '" class="' + (iso.slice(0, 7) !== mes ? 'is-fuera' : '') + (iso === hoy() ? ' is-hoy' : '') + (iso === st.fecha ? ' is-sel' : '') + '" aria-label="' + esc(fechaLarga(iso)) + ': ' + l.length + (l.length === 1 ? ' tarea' : ' tareas') + '">' + deISO(iso).getDate() + puntos(l) + '</button>';
            }).join('') + '</div></section>';
    }

    /* ---------- Semana: los siete días a la vista ---------- */
    const ICONO_LIBRE = ['fa-couch', 'fa-seedling', 'fa-mug-hot', 'fa-feather', 'fa-sun', 'fa-paper-plane', 'fa-umbrella-beach'];   // domingo a sábado
    /** Un día sin nada: si aún no pasa, se toca para capturar ahí. */
    function htmlLibre(iso, agrega) {
        const dentro = '<i class="fas ' + (iso < hoy() ? 'fa-moon' : ICONO_LIBRE[deISO(iso).getDay()]) + '" aria-hidden="true"></i><b>' + (iso < hoy() ? 'Sin actividades' : 'Día libre') + '</b>';
        return agrega ? '<button type="button" class="agp-libre" data-agp="en-dia" data-f="' + iso + '" aria-label="Día libre. Agregar el ' + esc(fechaLarga(iso).toLowerCase()) + '">' + dentro + '<span>Agregar</span></button>'
            : '<div class="agp-libre">' + dentro + '</div>';
    }

    function htmlSemana() {
        const a = lunesDe(st.fecha);
        return '<div class="agp-semana">' + Array.from({ length: 7 }, (_, i) => {
            const iso = sumarDias(a, i), d = deISO(iso);
            const agrega = puedeCapturar() && iso >= hoy();
            const lista = delDia(iso), larga = esc(fechaLarga(iso).toLowerCase());
            return '<section class="agp-sd' + (iso === hoy() ? ' is-hoy' : iso < hoy() ? ' is-paso' : '') + (i > 4 ? ' is-finde' : '') + '">' +
                '<div class="agp-sd-h"><button type="button" class="agp-sd-dia" data-agp="dia" data-f="' + iso + '" title="Ver ' + larga + '"><small>' + DIAS_C[d.getDay()] + '</small><b>' + d.getDate() + '</b></button>' +
                  (agrega ? '<button type="button" class="agp-sd-mas" data-agp="en-dia" data-f="' + iso + '" title="Agregar en este día" aria-label="Agregar el ' + larga + '"><i class="fas fa-plus" aria-hidden="true"></i></button>' : '') + '</div>' +
                '<div class="agp-sd-c">' + (lista.length ? lista.map(t => htmlTarea(t)).join('') : htmlLibre(iso, agrega)) + '</div></section>';
        }).join('') + '</div>';
    }

    /* ---------- Mes ---------- */
    function htmlMes() {
        const mes = st.fecha.slice(0, 7);
        return '<div class="agp-mes"><div class="agp-mes-dias" aria-hidden="true">' + ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'].map(x => '<span>' + x.slice(0, 3) + '<i>' + x.slice(3) + '</i></span>').join('') + '</div>' +
            '<div class="agp-mes-grid">' + diasDelMes(st.fecha).map((iso, i) => {
                // Lo ya hecho al final: si no caben todas, se ve primero lo que falta.
                const lista = delDia(iso).filter(t => t.estado !== 'cancelada').sort((a, b) => (a.estado === 'hecha') - (b.estado === 'hecha'));
                const caben = lista.length > 4 ? 3 : 4;
                return '<div class="agp-mc' + (iso.slice(0, 7) !== mes ? ' is-fuera' : '') + (iso === hoy() ? ' is-hoy' : '') + (i % 7 > 4 ? ' is-finde' : '') + '" data-agp="dia" data-f="' + iso + '">' +
                    '<button type="button" class="agp-mc-n" data-agp="dia" data-f="' + iso + '" aria-label="' + esc(fechaLarga(iso)) + ': ' + lista.length + (lista.length === 1 ? ' tarea' : ' tareas') + '">' + deISO(iso).getDate() + '</button>' +
                    lista.slice(0, caben).map(t => '<button type="button" class="agp-mc-t ' + claseT(t) + '" data-agp="editar" data-id="' + esc(t.id) + '" title="' + esc((t.hora ? hora(t.hora) + ' · ' : '') + t.titulo) + '">' + (t.hora ? '<b>' + esc(hora(t.hora)) + '</b>' : '') + '<span>' + esc(t.titulo) + '</span></button>').join('') +
                    (lista.length > caben ? '<span class="agp-mc-mas">+' + (lista.length - caben) + ' más</span>' : '') +
                    puntos(lista) + '</div>';
            }).join('') + '</div></div>';
    }

    /* ==========================================================================
       Escribir
       ========================================================================== */
    const buscarT = id => st.tareas.find(t => t.id === id) || st.atrasadas.find(t => t.id === id) || null;

    /** Columnas que la base todavía no tiene (falta correr un script): se guarda lo demás. */
    const NUEVAS = { tipo: 'el tipo', avisar_min: 'el aviso' };
    async function guardarSinFaltantes(datos, guardar) {
        let d = datos, r = await guardar(d);
        const sin = [];
        for (let i = 0; i < 2 && r.error; i++) {
            const k = Object.keys(NUEVAS).find(x => x in d && new RegExp('\\b' + x + '\\b').test(errTxt(r.error)) && /column|schema/i.test(errTxt(r.error)));
            if (!k) break;
            d = Object.assign({}, d);
            delete d[k];
            sin.push(NUEVAS[k]);
            r = await guardar(d);
        }
        return Object.assign({}, r, { faltante: !r.error && sin.length ? 'Se guardó, menos ' + sin.join(' y ') + ': falta actualizar la base de datos.' : null });
    }

    async function crear(datos) {
        const ag = agenda();
        if (!ag || !puedeCapturar()) return false;
        const c = await sb();
        const { error, faltante } = await guardarSinFaltantes(datos, d => c.from('agpriv_tareas').insert(Object.assign({ agenda_id: ag.id }, d)).select().single());
        if (error) { toast('No se guardó: ' + errTxt(error), 'error'); return false; }
        if (faltante) toast(faltante, 'error');
        await cargar(true);
        refrescarBarra();
        return true;
    }

    async function cambiar(id, patch, aviso) {
        if (!puedeCapturar()) return false;
        const t = buscarT(id);
        const copias = st.tareas.concat(st.atrasadas).filter(x => x.id === id);
        const antes = t ? Object.assign({}, t) : null;
        if (t) { copias.forEach(x => Object.assign(x, patch)); st.conserva = true; pintar(); }
        const c = await sb();
        const { data, error, faltante } = await guardarSinFaltantes(patch, p => c.from('agpriv_tareas').update(p).eq('id', id).select().maybeSingle());
        if (faltante) aviso = faltante;
        if (error || !data) {
            if (antes) copias.forEach(x => Object.assign(x, antes));
            pintar();
            toast('No se guardó: ' + (error ? errTxt(error) : 'no tienes permiso para cambiarla.'), 'error');
            return false;
        }
        if (aviso) toast(aviso, 'ok');
        await cargar(true);
        refrescarBarra();
        return true;
    }

    async function borrar(id) {
        const c = await sb();
        const { error } = await c.from('agpriv_tareas').delete().eq('id', id);
        if (error) { toast('No se borró: ' + errTxt(error), 'error'); return false; }
        toast('Tarea borrada.', 'ok');
        await cargar(true);
        refrescarBarra();
        return true;
    }

    async function capturar() {
        const i = $('agp-captura');
        if (!i) return;
        const texto = i.value.trim();
        if (!texto) { i.focus(); return; }
        const datos = parseCaptura(texto);
        const ch = $('agp-captura-hora');
        if (!datos.hora && ch && ch.value) {
            if (!ponHora(ch, ch.value)) { toast('Esa hora no es válida. Ej. 10:30', 'error'); ch.focus(); return; }
            datos.hora = ch.value;
        }
        const dia = ($('agp-captura-dia') && $('agp-captura-dia').value) || st.fecha;
        const problema = problemaAviso(st.avisoNuevo, dia, datos.hora);
        if (st.avisoNuevo != null) datos.avisar_min = st.avisoNuevo;
        i.disabled = true;
        const ok = await crear(Object.assign(datos, { fecha: dia }));
        const i2 = $('agp-captura');
        if (i2) { i2.disabled = false; if (ok) { i2.value = ''; if ($('agp-captura-hora')) $('agp-captura-hora').value = ''; } i2.focus(); }
        if (ok && problema) toast(problema, 'info');
        if (ok && dia !== st.fecha && st.vista === 'dia') toast('Quedó para el ' + fechaLarga(dia) + '.', 'ok');
    }

    /* ==========================================================================
       Fecha y hora con lista propia (en vez de las del navegador)
       · Fecha: un botón con el día escrito y un <input type="hidden"> con el valor.
       · Hora: se escribe («1030», «4pm») o se elige; la de fin dice cuánto dura.
       ========================================================================== */
    const textoFecha = iso => (iso === hoy() ? 'Hoy, ' : iso === sumarDias(hoy(), 1) ? 'Mañana, ' : '') + fechaCorta(iso).toLowerCase().replace(/^./, c => (iso === hoy() || iso === sumarDias(hoy(), 1) ? c : c.toUpperCase()));
    function htmlFecha(id, iso, extra) {
        return '<span class="agp-fc"><input type="hidden" id="' + id + '" ' + (extra || '') + ' value="' + esc(iso) + '">' +
            '<button type="button" data-fecha-de="' + id + '" aria-haspopup="dialog"' + (/disabled/.test(extra || '') ? ' disabled' : '') + '><i class="far fa-calendar" aria-hidden="true"></i><span>' + esc(textoFecha(iso)) + '</span></button></span>';
    }
    /** Cambia la fecha y lo que se lee en su botón. */
    function ponFecha(campo, iso) {
        if (!campo || !deISO(iso)) return;
        campo.value = iso;
        const b = document.querySelector('[data-fecha-de="' + campo.id + '"] span');
        if (b) b.textContent = textoFecha(iso);
    }
    function htmlHora(id, valor, extra, pista) {
        return '<span class="agp-hc"><i class="far fa-clock" aria-hidden="true"></i><input type="text" id="' + id + '" data-hora autocomplete="off" maxlength="8" placeholder="' + pista + '" value="' + esc(valor || '') + '" ' + (extra || '') + '></span>';
    }
    /** «1030», «10.30», «9», «4pm» → «HH:MM»; '' si está vacío; null si no es una hora. */
    function leerHora(texto) {
        const t = String(texto || '').trim().toLowerCase().replace(/\s+/g, '');
        if (!t) return '';
        const m = /^(\d{1,2})(?:[:.]?(\d{2}))?(a\.?m?\.?|p\.?m?\.?|h|hrs?\.?)?$/.exec(t);
        if (!m) return null;
        let h = +m[1];
        if (/^p/.test(m[3] || '') && h < 12) h += 12;
        if (/^a/.test(m[3] || '') && h === 12) h = 0;
        const mi = +(m[2] || 0);
        return h > 23 || mi > 59 ? null : String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
    }
    const aMin = h => +h.slice(0, 2) * 60 + +h.slice(3, 5);
    const deMin = n => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
    const dura = n => (n < 60 ? n + ' min' : Math.floor(n / 60) + (n % 60 ? (n % 60 === 30 ? '.5' : ' h ' + n % 60) : '') + (n % 60 && n % 60 !== 30 ? ' min' : ' h'));

    let pop = null;   // { el, ancla, tipo }
    function cerrarPop() { if (pop) { pop.el.remove(); pop.ancla.classList.remove('is-abierto'); pop = null; } }
    function abrirPop(ancla, tipo, html) {
        cerrarPop();
        const el = document.createElement('div');
        el.className = 'agp-pop is-' + tipo;
        el.innerHTML = html;
        document.body.appendChild(el);
        ancla.classList.add('is-abierto');
        pop = { el, ancla, tipo };
        colocarPop();
    }
    function colocarPop() {
        if (!pop) return;
        if (!pop.ancla.isConnected) { cerrarPop(); return; }
        const r = pop.ancla.getBoundingClientRect(), el = pop.el, aire = 6;
        const abajo = window.innerHeight - r.bottom - aire - 8, arriba = r.top - aire - 8;
        const sube = el.offsetHeight > abajo && arriba > abajo;
        el.style.maxHeight = Math.max(160, sube ? arriba : abajo) + 'px';
        el.style.left = Math.max(8, Math.min(r.left, window.innerWidth - el.offsetWidth - 8)) + 'px';
        el.style.top = (sube ? Math.max(8, r.top - aire - el.offsetHeight) : r.bottom + aire) + 'px';
    }

    function htmlCalendario(mes, sel) {
        const d = deISO(mes), h = hoy();
        const lunes = sumarDias(lunesDe(h), 7);
        const rapidos = [[h, 'Hoy'], [sumarDias(h, 1), 'Mañana'], [lunes, 'Próximo lunes']];
        return '<div class="agp-pop-r">' + rapidos.map(([iso, n]) => '<button type="button" data-elige="' + iso + '" class="' + (iso === sel ? 'is-sel' : '') + '">' + n + '</button>').join('') + '</div>' +
            '<div class="agp-pop-m"><button type="button" data-mes="-1" aria-label="Mes anterior"><i class="fas fa-chevron-left" aria-hidden="true"></i></button><b>' + MESES[d.getMonth()].replace(/^./, c => c.toUpperCase()) + ' ' + d.getFullYear() + '</b><button type="button" data-mes="1" aria-label="Mes siguiente"><i class="fas fa-chevron-right" aria-hidden="true"></i></button></div>' +
            '<div class="agp-pop-g">' + ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(x => '<small aria-hidden="true">' + x + '</small>').join('') +
            diasDelMes(mes).map(iso => '<button type="button" data-elige="' + iso + '" aria-label="' + esc(fechaLarga(iso)) + '" class="' + (iso.slice(0, 7) !== mes.slice(0, 7) ? 'is-fuera' : '') + (iso === h ? ' is-hoy' : '') + (iso === sel ? ' is-sel' : '') + '">' + deISO(iso).getDate() + '</button>').join('') + '</div>';
    }
    function abrirFecha(boton) {
        if (pop && pop.ancla === boton) { cerrarPop(); return; }
        const campo = $(boton.dataset.fechaDe);
        if (!campo) return;
        abrirPop(boton, 'fecha', htmlCalendario(campo.value || hoy(), campo.value));
        pop.campo = campo;
        pop.mes = campo.value || hoy();
        const s = pop.el.querySelector('.agp-pop-g .is-sel');
        if (s) s.focus({ preventScroll: true });
    }

    function abrirHora(campo) {
        if (campo.disabled) return;
        const ini = campo.dataset.desde ? leerHora(($(campo.dataset.desde) || {}).value) : '';
        const v = leerHora(campo.value) || '';
        const ops = [];
        if (ini) [15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480].forEach(n => { if (aMin(ini) + n < 1440) ops.push([deMin(aMin(ini) + n), dura(n)]); });
        else for (let n = 6 * 60; n <= 22 * 60; n += 30) ops.push([deMin(n), '']);
        abrirPop(campo, 'hora', '<div class="agp-pop-h" role="listbox">' + ops.map(([h, d]) => '<button type="button" role="option" tabindex="-1" data-elige="' + h + '" aria-selected="' + (h === v) + '" class="' + (h === v ? 'is-sel' : '') + '"><b>' + h + '</b>' + (d ? '<small>' + d + '</small>' : '') + '</button>').join('') + '</div>' +
            (v ? '<button type="button" class="agp-pop-x" data-elige="">Quitar la hora</button>' : ''));
        pop.campo = campo;
        // A la vista: la elegida o, si no hay, la hora que sigue.
        const ref = v || deMin(Math.min(22 * 60, Math.ceil((new Date().getHours() * 60 + new Date().getMinutes()) / 30) * 30));
        const l = pop.el.querySelector('.agp-pop-h');
        const x = [...l.children].find(b => b.dataset.elige >= ref) || l.lastElementChild;
        if (x && !ini) l.scrollTop = x.offsetTop - 60;
        else if (x && v) l.scrollTop = x.offsetTop - 60;
    }
    /** Deja la hora bien escrita; si cambió el inicio, el fin conserva la duración. */
    function ponHora(campo, texto) {
        const antes = campo.dataset.antes || '', h = leerHora(texto);
        campo.classList.toggle('is-mal', h === null);
        if (h === null) return false;
        campo.value = h;
        campo.dataset.antes = h;
        const fin = campo.dataset.hasta && $(campo.dataset.hasta);
        if (fin) {
            const f = leerHora(fin.value);
            if (!h) ponHora(fin, '');
            else if (f && antes && f > antes) { const n = aMin(h) + aMin(f) - aMin(antes); ponHora(fin, n < 1440 ? deMin(n) : ''); }
            else if (f && f < h) ponHora(fin, '');
        }
        return true;
    }

    function conectarFechaHora() {
        document.addEventListener('mousedown', e => {
            if (!pop) return;
            if (pop.el.contains(e.target)) { if (pop.tipo === 'hora') e.preventDefault(); return; }   // el foco se queda en el campo
            if (!pop.ancla.contains(e.target)) cerrarPop();
        }, true);
        document.addEventListener('click', e => {
            if (!st.listo) return;
            const f = e.target.closest && e.target.closest('[data-fecha-de]');
            if (f && !f.disabled) { e.preventDefault(); abrirFecha(f); return; }
            if (e.target.matches && e.target.matches('input[data-hora]') && !(pop && pop.ancla === e.target)) { abrirHora(e.target); return; }
            if (!pop || !pop.el.contains(e.target)) return;
            const m = e.target.closest('[data-mes]');
            if (m) {
                const d = deISO(pop.mes);
                pop.mes = aISO(new Date(d.getFullYear(), d.getMonth() + Number(m.dataset.mes), 1, 12));
                pop.el.innerHTML = htmlCalendario(pop.mes, pop.campo.value);
                const otra = pop.el.querySelector('[data-mes="' + m.dataset.mes + '"]');
                if (otra) otra.focus({ preventScroll: true });
                colocarPop();
                return;
            }
            const x = e.target.closest('[data-elige]');
            if (!x) return;
            const { campo, ancla, tipo } = pop;
            if (tipo === 'fecha') ponFecha(campo, x.dataset.elige); else ponHora(campo, x.dataset.elige);
            cerrarPop();
            ancla.focus({ preventScroll: true });
        });
        document.addEventListener('focusin', e => {
            const c = e.target;
            if (st.listo && c.matches && c.matches('input[data-hora]')) { c.dataset.antes = leerHora(c.value) || ''; if (!c.dataset.callado) abrirHora(c); }
        });
        document.addEventListener('focusout', e => {
            const c = e.target;
            if (st.listo && c.matches && c.matches('input[data-hora]')) { ponHora(c, c.value); if (pop && pop.ancla === c) cerrarPop(); }
        });
        document.addEventListener('input', e => {
            if (e.target.matches && e.target.matches('input[data-hora]')) { e.target.classList.remove('is-mal'); if (pop && pop.ancla === e.target) cerrarPop(); }
        });
        // En la fase de captura: Escape cierra primero la lista, no la ventana.
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && pop) { const a = pop.ancla; e.stopPropagation(); e.preventDefault(); cerrarPop(); a.focus({ preventScroll: true }); return; }
            if (!pop || pop.tipo !== 'hora' || pop.ancla !== e.target || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
            const l = [...pop.el.querySelectorAll('.agp-pop-h button')], i = l.findIndex(b => b.classList.contains('is-act'));
            if (e.key === 'Enter') { if (i >= 0) { e.preventDefault(); ponHora(e.target, l[i].dataset.elige); cerrarPop(); } return; }
            e.preventDefault();
            const sel = l.findIndex(b => b.classList.contains('is-sel'));
            const j = Math.max(0, Math.min(l.length - 1, i < 0 ? (sel >= 0 ? sel : 0) : i + (e.key === 'ArrowDown' ? 1 : -1)));
            l.forEach((b, k) => b.classList.toggle('is-act', k === j));
            if (l[j].scrollIntoView) l[j].scrollIntoView({ block: 'nearest' });
        }, true);
        document.addEventListener('scroll', e => { if (pop && !pop.el.contains(e.target)) colocarPop(); }, true);
        window.addEventListener('resize', colocarPop);
    }
    /** Los selectores que quedan (calendario, papel) con la lista bonita de la plataforma. */
    const embellecer = raiz => { if (raiz && window.ComboBonito) raiz.querySelectorAll('select').forEach(s => window.ComboBonito.mejorar(s)); };

    /* ---------- Recordatorio: cuántos minutos antes (null = sin aviso) ---------- */
    const AVISOS = [[null, 'Sin aviso'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [60, '1 hora'], [1440, '1 día']];
    const UNIDADES = { min: [1, 'minutos'], h: [60, 'horas'], d: [1440, 'días'] };
    const AVISO_MAX = 10080;   // 7 días: lo mismo que acepta la base
    function textoAviso(n) {
        if (n == null) return 'Sin aviso';
        if (n === 0) return 'A la hora';
        if (n % 1440 === 0) return n / 1440 + (n === 1440 ? ' día' : ' días');
        if (n % 60 === 0) return n / 60 + (n === 60 ? ' hora' : ' horas');
        return n > 60 ? Math.floor(n / 60) + ' h ' + n % 60 + ' min' : n + ' min';
    }
    /** Las opciones y, si se quiere otra, «Personalizado» con su número y su unidad. */
    function htmlAviso(valor, dis) {
        const v = valor == null ? null : Number(valor);
        const propio = v != null && !AVISOS.some(([n]) => n === v);
        const u = !v ? 'min' : v % 1440 === 0 ? 'd' : v % 60 === 0 ? 'h' : 'min';
        return '<div class="agp-av" data-aviso><div class="agp-av-l" role="radiogroup" aria-label="Avisarme antes">' +
            AVISOS.map(([n, t]) => '<label><input type="radio" name="aviso" value="' + (n == null ? '' : n) + '"' + (!propio && n === v ? ' checked' : '') + (dis || '') + '><span>' + t + '</span></label>').join('') +
            '<label><input type="radio" name="aviso" value="otro"' + (propio ? ' checked' : '') + (dis || '') + '><span>Personalizado</span></label></div>' +
            '<div class="agp-av-p"' + (propio ? '' : ' hidden') + '><input type="number" inputmode="numeric" min="0" max="999" value="' + (propio ? v / UNIDADES[u][0] : 20) + '" aria-label="Cuánto antes"' + (dis || '') + '>' +
              '<div class="agp-seg" role="radiogroup" aria-label="Unidad">' + Object.keys(UNIDADES).map(k => '<label><input type="radio" name="aviso-u" value="' + k + '"' + (k === u ? ' checked' : '') + (dis || '') + '><span>' + UNIDADES[k][1] + '</span></label>').join('') + '</div><em>antes</em></div>' +
            '</div>';
    }
    /** Lo elegido, en minutos; null sin aviso; NaN si lo personalizado no es válido. */
    function leerAviso(raiz) {
        const caja = raiz.querySelector('[data-aviso]');
        const m = caja && caja.querySelector('[name="aviso"]:checked');
        if (!m || m.value === '') return null;
        if (m.value !== 'otro') return Number(m.value);
        const texto = caja.querySelector('input[type="number"]').value.trim();
        const n = Number(texto) * UNIDADES[(caja.querySelector('[name="aviso-u"]:checked') || { value: 'min' }).value][0];
        return texto !== '' && Number.isInteger(n) && n >= 0 && n <= AVISO_MAX ? n : NaN;
    }
    function conectarAviso(raiz) {
        const caja = raiz.querySelector('[data-aviso]');
        if (!caja) return;
        caja.addEventListener('change', () => {
            const otro = (caja.querySelector('[name="aviso"]:checked') || {}).value === 'otro';
            const p = caja.querySelector('.agp-av-p');
            if (otro && p.hidden) setTimeout(() => { const i = p.querySelector('input'); i.focus(); i.select(); }, 0);
            p.hidden = !otro;
        });
    }
    /** Por qué no llegaría (o null si todo bien). */
    function problemaAviso(min, fecha, h) {
        if (min == null) return null;
        if (!h) return 'Ponle hora a la tarea para poder avisarte.';
        const inicio = new Date(fecha + 'T' + h.slice(0, 5) + ':00');
        if (inicio <= new Date()) return null;
        return inicio - min * 60000 < Date.now() - 14 * 60000 ? 'Ese aviso ya no alcanza a salir: falta menos tiempo del que elegiste.' : null;
    }
    const AVISO_INVALIDO = 'El aviso puede ser de 0 minutos a 7 días antes.';

    /** En la captura rápida: con cuánto tiempo se avisará de las que se agreguen. */
    function elegirAvisoNuevo() {
        const m = modal(
            '<div class="agp-modal-h"><b><i class="fas fa-bell" aria-hidden="true"></i> Avisarme antes</b><button type="button" class="agp-ico" data-agm="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<form class="agp-form agp-ed" id="agp-aviso-nuevo">' + htmlAviso(st.avisoNuevo) +
              '<p class="agp-quien">Se usará en las tareas con hora que agregues ahora. En cada tarea lo puedes cambiar.</p>' +
              '<div class="agp-modal-pie"><span></span><button type="button" class="agp-btn" data-agm="cerrar">Cancelar</button><button type="submit" class="agp-btn agp-btn-pri">Listo</button></div></form>');
        conectarAviso(m);
        m.querySelector('form').addEventListener('submit', e => {
            e.preventDefault();
            const v = leerAviso(e.target);
            if (Number.isNaN(v)) { toast(AVISO_INVALIDO, 'error'); return; }
            st.avisoNuevo = v;
            st.conserva = true;
            cerrarModal();
            pintar();
            const i = $('agp-captura');
            if (i) i.focus();
        });
    }

    /* ---------- Mis avisos: cada quien decide si los recibe en su teléfono ---------- */
    async function misAvisos() {
        const ag = agenda();
        if (!ag || !ag.rol) return;
        const c = await sb();
        const { data: yo, error } = await c.from('agpriv_miembros').select('*').eq('agenda_id', ag.id).eq('email', st.email).maybeSingle();
        const falta = error || !yo || !('avisos_titulo' in yo);
        const P = window.AifaPush;
        const est = P ? await P.estado().catch(() => 'inactivo') : 'sin_soporte';
        const activo = est === 'activo';
        const prende = falta ? false : yo.avisos == null ? ag.rol !== 'consulta' : yo.avisos;
        const porque = { ios_instalar: 'En iPhone, primero agrega la app a la pantalla de inicio (Compartir → «Agregar a inicio») y ábrela desde ahí.', bloqueado: 'Las notificaciones están bloqueadas para esta app: permítelas en los ajustes del teléfono.', sin_soporte: 'Este navegador no puede recibir avisos.', local: 'Los avisos sólo funcionan en la página publicada.' }[est];
        const sw = (n, t, d, on) => '<label class="agp-sw agp-sw-f"><span><b>' + t + '</b><small>' + d + '</small></span><input type="checkbox" role="switch" name="' + n + '"' + (on ? ' checked' : '') + '><i aria-hidden="true"></i></label>';
        const m = modal(
            '<div class="agp-modal-h"><b><i class="fas fa-bell" aria-hidden="true"></i> Mis avisos</b><button type="button" class="agp-ico" data-agm="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            (falta ? '<p class="agp-nota"><i class="fas fa-triangle-exclamation"></i>Los recordatorios todavía no están listos: falta actualizar la base de datos (db/calendario_avisos.sql).</p>' :
            '<p class="agp-nota">El tiempo se elige en cada tarea: 5 minutos, 1 hora o lo que quieras. Esto es sólo para ti.</p>' +
            sw('avisos', 'Avisarme en mi teléfono', 'De las tareas que tengan recordatorio.', prende) +
            sw('titulo', 'Mostrar el nombre de la tarea', 'Si lo apagas, el aviso sólo dice «Tienes una actividad» y la hora. Útil si otros ven tu pantalla bloqueada.', yo.avisos_titulo) +
            '<div class="agp-av-tel' + (activo ? ' is-ok' : '') + '"><i class="fas ' + (activo ? 'fa-circle-check' : 'fa-mobile-screen') + '" aria-hidden="true"></i><span>' + (activo ? 'Este dispositivo ya recibe avisos.' : esc(porque || 'Este dispositivo todavía no recibe avisos.')) + '</span>' +
              (activo ? '<button type="button" class="agp-btn agp-btn-sm" data-agm="probar">Mandarme una prueba</button>' : porque ? '' : '<button type="button" class="agp-btn agp-btn-pri agp-btn-sm" data-agm="activar">Activar aquí</button>') + '</div>') +
            (window.AifaTonoIphone && window.AifaTonoIphone.esIOS() ? '<button type="button" class="agp-btn agp-av-tono" data-agm="tono"><i class="fas fa-music" aria-hidden="true"></i>Ponerle el sonido de AIFA a mi iPhone</button>' : ''));
        m.addEventListener('change', async e => {
            const s = e.target;
            if (!s.matches('[role="switch"]')) return;
            s.disabled = true;
            const r = await c.rpc('agpriv_mis_avisos', { p_agenda: ag.id, p_avisos: s.name === 'avisos' ? s.checked : null, p_titulo: s.name === 'titulo' ? s.checked : null });
            s.disabled = false;
            if (r.error) { s.checked = !s.checked; toast('No se guardó: ' + errTxt(r.error), 'error'); }
        });
        m.addEventListener('click', async e => {
            const b = e.target.closest('[data-agm]');
            if (!b || b.disabled) return;
            if (b.dataset.agm === 'tono') { window.AifaTonoIphone.abrir(); return; }
            if (!['activar', 'probar'].includes(b.dataset.agm)) return;
            b.disabled = true;
            const r = b.dataset.agm === 'activar' ? await P.activar() : await P.probar();
            b.disabled = false;
            if (!r.ok) { toast((b.dataset.agm === 'activar' ? 'No se activaron: ' : 'La prueba no salió: ') + (r.error || r.motivo || 'permiso negado'), 'error'); return; }
            if (b.dataset.agm === 'probar') { toast('Prueba enviada: debe llegarte en unos segundos.', 'ok'); return; }
            toast('Listo: este dispositivo ya recibe tus avisos.', 'ok');
            misAvisos();
        });
    }

    /* ==========================================================================
       Ventanas: editar una tarea, acceso, nueva agenda
       ========================================================================== */
    function modal(html, alMontar) {
        cerrarModal();
        const m = document.createElement('div');
        m.id = 'agp-modal';
        m.className = 'agp-modal';
        m.innerHTML = '<div class="agp-modal-box" role="dialog" aria-modal="true">' + html + '</div>';
        document.body.appendChild(m);
        m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-agm="cerrar"]')) cerrarModal(); });
        if (alMontar) alMontar(m);
        setTimeout(() => (m.querySelector('[autofocus]') || m.querySelector('input, select, textarea, button'))?.focus(), 30);
        return m;
    }
    function cerrarModal() { cerrarPop(); const m = $('agp-modal'); if (m) m.remove(); }

    function editar(id) {
        const t = buscarT(id);
        if (!t) return;
        const ed = puedeCapturar();
        const dis = ed ? '' : ' disabled';
        const ESTADOS = [['pendiente', 'Pendiente', 'fa-hourglass-half'], ['hecha', 'Hecha', 'fa-check'], ['cancelada', 'Cancelada', 'fa-ban']];
        const m = modal(
            '<div class="agp-modal-h"><b>' + (ed ? 'Editar tarea' : 'Tarea') + '</b><button type="button" class="agp-ico" data-agm="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<form class="agp-form agp-ed" id="agp-ed" autocomplete="off">' +
              '<input class="agp-ed-tit" name="titulo" maxlength="200" required value="' + esc(t.titulo) + '"' + dis + ' aria-label="Qué hay que hacer" placeholder="¿Qué hay que hacer?" autofocus>' +
              '<div class="agp-ed-estado"><div class="agp-seg" role="radiogroup" aria-label="Estado">' + ESTADOS.map(([v, n, i]) => '<label class="is-' + v + '"><input type="radio" name="estado" value="' + v + '"' + (t.estado === v ? ' checked' : '') + dis + '><span><i class="fas ' + i + '" aria-hidden="true"></i>' + n + '</span></label>').join('') + '</div>' +
                '<label class="agp-sw"><input type="checkbox" role="switch" name="alta"' + (t.prioridad === 'alta' ? ' checked' : '') + dis + '><i aria-hidden="true"></i><span>Importante</span></label></div>' +
              '<div class="agp-ed-cuando"><span class="agp-ed-l">Cuándo</span>' +
                htmlFecha('agp-ed-fecha', t.fecha, 'name="fecha"' + dis) +
                '<div class="agp-ed-horas">' + htmlHora('agp-ed-hora', hora(t.hora), 'name="hora" data-hasta="agp-ed-fin" aria-label="Empieza"' + dis, 'Sin hora') + '<em>a</em>' + htmlHora('agp-ed-fin', hora(t.hora_fin), 'name="hora_fin" data-desde="agp-ed-hora" aria-label="Termina"' + dis, 'Sin fin') + '</div></div>' +
              '<div class="agp-ed-aviso"><span class="agp-ed-l"><i class="fas fa-bell" aria-hidden="true"></i> Avisarme antes</span>' + htmlAviso(t.avisar_min, dis) + '</div>' +
              '<fieldset class="agp-f agp-f-full agp-tipos"><legend>Tipo</legend>' + Object.keys(TIPOS).map(k => '<label class="t-' + k + '"><input type="radio" name="tipo" value="' + k + '"' + (tipoDe(t) === k ? ' checked' : '') + dis + '><span><i class="fas ' + TIPOS[k][1] + '" aria-hidden="true"></i>' + TIPOS[k][0] + '</span></label>').join('') + '</fieldset>' +
              '<label class="agp-ed-c"><i class="fas fa-location-dot" aria-hidden="true"></i><input name="lugar" maxlength="200" value="' + esc(t.lugar || '') + '"' + dis + ' aria-label="Dónde" placeholder="Agregar lugar"></label>' +
              '<label class="agp-ed-c is-notas"><i class="fas fa-align-left" aria-hidden="true"></i><textarea name="notas" rows="2" maxlength="2000"' + dis + ' aria-label="Notas" placeholder="Agregar notas">' + esc(t.notas || '') + '</textarea></label>' +
              '<p class="agp-quien">Capturó ' + esc(t.creado_por || '—') + (t.actualizado_por && t.actualizado_por !== t.creado_por ? ' · último cambio: ' + esc(t.actualizado_por) : '') + '</p>' +
              (ed ? '<div class="agp-modal-pie"><button type="button" class="agp-btn agp-btn-borrar" data-agm="borrar"><i class="far fa-trash-can"></i>Borrar</button>' +
                    '<span></span><button type="button" class="agp-btn" data-agm="cerrar">Cancelar</button><button type="submit" class="agp-btn agp-btn-pri">Guardar</button></div>' : '') +
            '</form>');
        // Las notas crecen con lo que se escribe.
        const notas = m.querySelector('[name="notas"]');
        const crecer = () => { notas.style.height = 'auto'; notas.style.height = Math.min(240, notas.scrollHeight + 2) + 'px'; };
        notas.addEventListener('input', crecer);
        crecer();
        conectarAviso(m);
        if (!ed) return;
        m.querySelector('#agp-ed').addEventListener('submit', async e => {
            e.preventDefault();
            const f = e.target.elements;
            if (![f.hora, f.hora_fin].every(c => ponHora(c, c.value))) { toast('Esa hora no es válida. Ej. 10:30', 'error'); return; }
            const antesDe = leerAviso(e.target);
            if (Number.isNaN(antesDe)) { toast(AVISO_INVALIDO, 'error'); return; }
            const patch = {
                titulo: f.titulo.value.trim(), fecha: f.fecha.value, hora: f.hora.value || null, hora_fin: f.hora.value && f.hora_fin.value ? f.hora_fin.value : null,
                lugar: f.lugar.value.trim() || null, notas: f.notas.value.trim() || null, prioridad: f.alta.checked ? 'alta' : 'normal', estado: f.estado.value,
            };
            // El tipo sólo se guarda si la persona lo cambió; si no, se sigue deduciendo de lo escrito.
            const tipo = (e.target.querySelector('[name="tipo"]:checked') || {}).value;
            if (tipo && tipo !== tipoDe(t)) patch.tipo = tipo;
            if (antesDe !== (t.avisar_min == null ? null : t.avisar_min)) patch.avisar_min = antesDe;
            const problema = problemaAviso(antesDe, patch.fecha, patch.hora);
            if (!patch.titulo || !patch.fecha) return;
            if (patch.hora_fin && patch.hora_fin < patch.hora) { toast('La hora de fin no puede ser antes del inicio.', 'error'); return; }
            cerrarModal();
            const ok = await cambiar(id, patch, 'Guardado.');
            if (ok && problema && patch.estado === 'pendiente') toast(problema, 'info');
        });
        m.querySelector('[data-agm="borrar"]').addEventListener('click', async ev => {
            const b = ev.currentTarget;
            if (b.dataset.seguro !== '1') { b.dataset.seguro = '1'; b.innerHTML = '<i class="far fa-trash-can"></i>¿Seguro? Borrar'; b.classList.add('is-seguro'); return; }
            cerrarModal();
            await borrar(id);
        });
    }

    /* ---------- Acceso ---------- */
    async function abrirAcceso() {
        const ag = agenda();
        if (!ag || !puedeAdministrar()) return;
        const c = await sb();
        const [mi, bi] = await Promise.all([
            c.from('agpriv_miembros').select('*').eq('agenda_id', ag.id).order('creado_en', { ascending: true }),
            c.from('agpriv_bitacora').select('*').eq('agenda_id', ag.id).order('creado_en', { ascending: false }).limit(50),
        ]);
        if (mi.error) { toast('No se pudo leer el acceso: ' + errTxt(mi.error), 'error'); return; }
        const miembros = mi.data || [];
        const bita = (bi && !bi.error && bi.data) || [];
        // Sólo el dueño da acceso. El superadministrador lo consulta, quita a alguien y, si
        // la agenda se quedó sin dueño activo, nombra a otro (la base lo exige igual).
        const esDueno = ag.rol === 'dueno';
        const rescate = !esDueno && st.super && ag.sin_dueno === true;
        const ACC = { creo: 'creó el calendario', dio_acceso: 'dio acceso', cambio_papel: 'cambió el papel', quito_acceso: 'quitó el acceso', borro: 'borró' };
        const m = modal(
            '<div class="agp-modal-h"><b><i class="fas fa-user-shield"></i> Acceso a «' + esc(ag.nombre) + '»</b><button type="button" class="agp-ico" data-agm="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<p class="agp-nota"><i class="fas fa-lock"></i>Sólo estas personas ven el calendario. <b>Dueño</b>: ve, captura y da acceso. <b>Captura</b>: ve y captura. <b>Sólo consulta</b>: ve.' +
              (esDueno ? '' : rescate ? ' <b>Se quedó sin dueño activo:</b> nombra a otro.' : ' Sólo su dueño deja entrar a más personas; tú no ves el contenido.') + '</p>' +
            '<div class="agp-miembros">' + miembros.map(x => '<div class="agp-miembro" data-email="' + esc(x.email) + '">' +
                '<span class="agp-avatar">' + esc(String(x.nombre || x.email).trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase()) + '</span>' +
                '<span class="agp-m-nom"><b>' + esc(x.nombre || x.email.split('@')[0]) + (x.email === st.email ? ' (tú)' : '') + '</b><small>' + esc(x.email) + '</small></span>' +
                '<select class="agp-sel" data-agm="papel"' + (esDueno ? '' : ' disabled') + ' aria-label="Papel de ' + esc(x.nombre || x.email) + '">' + Object.keys(PAPEL).map(k => '<option value="' + k + '"' + (x.rol === k ? ' selected' : '') + '>' + PAPEL[k] + '</option>').join('') + '</select>' +
                '<button type="button" class="agp-ico" data-agm="quitar" aria-label="Quitar acceso a ' + esc(x.nombre || x.email) + '"><i class="fas fa-user-minus"></i></button>' +
                '</div>').join('') + '</div>' +
            (esDueno || rescate ? '<div class="agp-agregar"><b>' + (rescate ? 'Nombrar al nuevo dueño' : 'Dar acceso a alguien más') + '</b>' +
              '<input type="search" id="agp-busca" placeholder="Busca por nombre o usuario (mín. 2 letras)" autocomplete="off" autofocus>' +
              '<div class="agp-resultados" id="agp-resultados"></div></div>' : '') +
            '<div class="agp-modal-pie agp-pie-acc"><button type="button" class="agp-btn agp-btn-peligro agp-btn-sm" data-agm="eliminar"><i class="fas fa-trash-can"></i>Eliminar este calendario</button></div>' +
            (bita.length ? '<details class="agp-bitacora"><summary>Bitácora (' + bita.length + ')</summary><ul>' + bita.map(b => '<li><small>' + esc(new Date(b.creado_en).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })) + '</small> <b>' + esc(b.quien || '—') + '</b> ' + esc(ACC[b.accion] || b.accion) + (b.detalle ? ': ' + esc(b.detalle) : '') + '</li>').join('') + '</ul></details>' : ''));
        embellecer(m);
        const recargar = () => { cerrarModal(); abrirAcceso(); };
        m.querySelectorAll('[data-agm="papel"]').forEach(s => s.addEventListener('change', async () => {
            const fila = s.closest('[data-email]');
            const x = miembros.find(y => y.email === fila.dataset.email);
            const { error } = await c.rpc('agpriv_dar_acceso', { p_agenda: ag.id, p_email: x.email, p_nombre: x.nombre || null, p_rol: s.value });
            if (error) { toast(errTxt(error), 'error'); s.value = x.rol; return; }
            toast('Listo: ' + (x.nombre || x.email) + ' → ' + PAPEL[s.value] + '.', 'ok');
            if (x.email === st.email) await revisar(); else recargar();
        }));
        m.querySelectorAll('[data-agm="quitar"]').forEach(b => b.addEventListener('click', async () => {
            const fila = b.closest('[data-email]');
            const x = miembros.find(y => y.email === fila.dataset.email);
            if (b.dataset.seguro !== '1') { b.dataset.seguro = '1'; b.classList.add('is-seguro'); b.title = 'Clic otra vez para quitar'; toast('Clic otra vez para quitarle el acceso a ' + (x.nombre || x.email) + '.', 'info'); return; }
            const { error } = await c.rpc('agpriv_quitar_acceso', { p_agenda: ag.id, p_email: x.email });
            if (error) { toast(errTxt(error), 'error'); return; }
            toast('Se le quitó el acceso a ' + (x.nombre || x.email) + '.', 'ok');
            if (x.email === st.email) { cerrarModal(); await revisar(); } else recargar();
        }));
        m.querySelector('[data-agm="eliminar"]').addEventListener('click', async ev => {
            const b = ev.currentTarget;
            if (b.dataset.seguro !== '1') { b.dataset.seguro = '1'; b.innerHTML = '<i class="fas fa-triangle-exclamation"></i>¿Seguro? Se borra con todas sus tareas'; return; }
            const { error } = await c.rpc('agpriv_eliminar', { p_agenda: ag.id });
            if (error) { toast(errTxt(error), 'error'); return; }
            toast('Calendario eliminado.', 'ok');
            cerrarModal();
            Object.assign(st, { actual: null, tareas: [], atrasadas: [], rango: null });
            await revisar();
        });
        if (!$('agp-busca')) return;
        let tBusca = 0;
        m.querySelector('#agp-busca').addEventListener('input', e => {
            clearTimeout(tBusca);
            const q = e.target.value.trim();
            const res = $('agp-resultados');
            if (q.length < 2) { res.innerHTML = ''; return; }
            tBusca = setTimeout(async () => {
                const { data, error } = await c.rpc('agpriv_buscar_cuentas', { p_texto: q });
                if (error) { res.innerHTML = '<small class="agp-error">' + esc(errTxt(error)) + '</small>'; return; }
                const ya = new Set(rescate ? [] : miembros.map(x => x.email));
                const lista = (data || []).filter(x => !ya.has(x.email));
                res.innerHTML = lista.length ? lista.map(x => '<div class="agp-res" data-email="' + esc(x.email) + '" data-nombre="' + esc(x.nombre || '') + '"><span><b>' + esc(x.nombre || x.email) + '</b><small>' + esc(x.email) + '</small></span>' +
                    (rescate ? '<button type="button" class="agp-btn agp-btn-sm" data-papel="dueno">Nombrar dueño</button>'
                        : '<button type="button" class="agp-btn agp-btn-sm" data-papel="captura">Captura</button><button type="button" class="agp-btn agp-btn-sm" data-papel="consulta">Sólo consulta</button>') + '</div>').join('')
                    : '<small class="agp-nota-sm">Nadie activo con ese nombre.</small>';
            }, 250);
        });
        m.querySelector('#agp-resultados').addEventListener('click', async e => {
            const b = e.target.closest('[data-papel]');
            if (!b) return;
            const fila = b.closest('[data-email]');
            const { error } = await c.rpc('agpriv_dar_acceso', { p_agenda: ag.id, p_email: fila.dataset.email, p_nombre: fila.dataset.nombre || null, p_rol: b.dataset.papel });
            if (error) { toast(errTxt(error), 'error'); return; }
            toast((fila.dataset.nombre || fila.dataset.email) + ' ya tiene acceso (' + PAPEL[b.dataset.papel] + ').', 'ok');
            recargar();
        });
    }

    /* ---------- Cambiar el nombre (dueño o superadministrador; la base lo exige igual) ---------- */
    function renombrar() {
        const ag = agenda();
        if (!ag || !puedeAdministrar()) return;
        const m = modal(
            '<div class="agp-modal-h"><b>Nombre del calendario</b><button type="button" class="agp-ico" data-agm="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<form class="agp-form" id="agp-renombrar">' +
              '<label class="agp-f agp-f-full"><span>Nombre</span><input name="nombre" maxlength="80" required autofocus value="' + esc(ag.nombre) + '"></label>' +
              '<p class="agp-nota agp-f-full"><i class="fas fa-circle-info"></i>Lo verán así todas las personas con acceso. Las tareas y los accesos no cambian.</p>' +
              '<div class="agp-modal-pie"><span></span><button type="button" class="agp-btn" data-agm="cerrar">Cancelar</button><button type="submit" class="agp-btn agp-btn-pri"><i class="fas fa-check"></i>Guardar</button></div>' +
            '</form>');
        m.querySelector('#agp-renombrar').addEventListener('submit', async e => {
            e.preventDefault();
            const campo = e.target.elements.nombre, nombre = campo.value.trim().replace(/\s+/g, ' ');
            if (!nombre) { campo.value = ''; campo.focus(); toast('Escribe un nombre.', 'error'); return; }
            if (nombre === ag.nombre) { cerrarModal(); return; }
            const boton = e.target.querySelector('[type="submit"]');
            boton.disabled = true;
            const c = await sb();
            const { error } = await c.rpc('agpriv_renombrar', { p_agenda: ag.id, p_nombre: nombre });
            boton.disabled = false;
            if (error) { toast('No se cambió: ' + errTxt(error), 'error'); return; }
            ag.nombre = nombre;
            cerrarModal();
            pintar();
            pintarBarra();
            toast('Listo: ahora se llama «' + nombre + '».', 'ok');
        });
    }

    /* ---------- Nueva agenda (superadministrador) ---------- */
    function nuevaAgenda() {
        if (!st.super) return;
        let dueno = null;
        const m = modal(
            '<div class="agp-modal-h"><b><i class="fas fa-lock"></i> Nuevo calendario privado</b><button type="button" class="agp-ico" data-agm="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<form class="agp-form" id="agp-nueva">' +
              '<label class="agp-f agp-f-full"><span>Nombre</span><input name="nombre" maxlength="80" required placeholder="Ej. Calendario del Director de Operación" autofocus></label>' +
              '<label class="agp-f agp-f-full"><span>Dueño (el jefe)</span><input type="search" id="agp-busca-d" placeholder="Busca por nombre o usuario" autocomplete="off"></label>' +
              '<div class="agp-resultados agp-f-full" id="agp-res-d"></div>' +
              '<p class="agp-nota agp-f-full"><i class="fas fa-circle-info"></i>Revisa bien quién es: a partir de aquí sólo el dueño deja entrar a alguien más. Tú no verás lo que se capture, a menos que te dé acceso.</p>' +
              '<div class="agp-modal-pie"><span></span><button type="button" class="agp-btn" data-agm="cerrar">Cancelar</button><button type="submit" class="agp-btn agp-btn-pri"><i class="fas fa-check"></i>Crear</button></div>' +
            '</form>');
        let tBusca = 0;
        m.querySelector('#agp-busca-d').addEventListener('input', e => {
            clearTimeout(tBusca);
            dueno = null;
            const q = e.target.value.trim();
            if (q.length < 2) { $('agp-res-d').innerHTML = ''; return; }
            tBusca = setTimeout(async () => {
                const c = await sb();
                const { data } = await c.rpc('agpriv_buscar_cuentas', { p_texto: q });
                $('agp-res-d').innerHTML = (data || []).map(x => '<button type="button" class="agp-res agp-res-b" data-email="' + esc(x.email) + '" data-nombre="' + esc(x.nombre || '') + '"><b>' + esc(x.nombre || x.email) + '</b><small>' + esc(x.email) + '</small></button>').join('') || '<small class="agp-nota-sm">Nadie activo con ese nombre.</small>';
            }, 250);
        });
        m.querySelector('#agp-res-d').addEventListener('click', e => {
            const b = e.target.closest('[data-email]');
            if (!b) return;
            dueno = { email: b.dataset.email, nombre: b.dataset.nombre };
            m.querySelector('#agp-busca-d').value = (dueno.nombre || dueno.email) + ' · ' + dueno.email;
            $('agp-res-d').innerHTML = '';
        });
        m.querySelector('#agp-nueva').addEventListener('submit', async e => {
            e.preventDefault();
            const nombre = e.target.elements.nombre.value.trim();
            if (!nombre) return;
            if (!dueno) { toast('Elige al dueño de la lista.', 'error'); return; }
            const c = await sb();
            const { data, error } = await c.rpc('agpriv_crear', { p_nombre: nombre, p_dueno_email: dueno.email, p_dueno_nombre: dueno.nombre || null });
            if (error) { toast(errTxt(error), 'error'); return; }
            cerrarModal();
            st.actual = data || st.actual;
            toast('Calendario creado. ' + (dueno.nombre || dueno.email) + ' es su dueño.', 'ok');
            await revisar();
        });
    }

    /* ==========================================================================
       En el inicio: mi renglón, abajo del de comités, con lo de hoy y mañana
       ========================================================================== */
    const CLAVE_OCULTAR = 'agp-ocultar';   // sólo «sí» o «no»; nunca contenido
    const ocultas = () => { try { return localStorage.getItem(CLAVE_OCULTAR) === '1'; } catch (_) { return false; } };
    const apilada = () => window.innerWidth < 1200;

    function yaPaso(t) {
        const d = new Date(), ahora = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
        return t.estado === 'pendiente' && t.fecha === hoy() && Boolean(t.hora) && hora(t.hora_fin || t.hora) < ahora;
    }

    function quitarBarra() { const b = $('agp-barra'); if (b) b.remove(); }

    async function refrescarBarra() {
        const ids = st.agendas.filter(a => a.rol).map(a => a.id);
        if (!st.listo || !ids.length || !$('ag-today-bar')) { quitarBarra(); return; }
        const c = await sb();
        if (!c) return;
        const de = st.email, h = hoy(), m = sumarDias(h, 1);
        const { data, error } = await c.from('agpriv_tareas').select('*')
            .in('agenda_id', ids).in('fecha', [h, m]).neq('estado', 'cancelada').limit(500);
        if (error || !st.listo || de !== st.email) return;   // se salió o cambió de cuenta mientras tanto
        // Primero lo que sigue por hora, luego lo que no tiene hora, lo que ya se pasó y al final lo hecho.
        const peso = t => (t.estado === 'hecha' ? 3 : yaPaso(t) ? 2 : t.hora ? 0 : 1);
        const del = f => (data || []).filter(t => t.fecha === f).sort((a, b) => peso(a) - peso(b) || String(a.hora || '').localeCompare(String(b.hora || '')) || (b.prioridad === 'alta') - (a.prioridad === 'alta'));
        st.barra = { hoy: h, manana: m, dHoy: del(h), dManana: del(m) };
        pintarBarra();
        pintarResumen();
    }

    function htmlFichaBarra(t) {
        const ag = st.agendas.filter(a => a.rol).length > 1 ? st.agendas.find(a => a.id === t.agenda_id) : null;
        const hecha = t.estado === 'hecha';
        const pista = [(t.hora ? hora(t.hora) + (t.hora_fin ? ' a ' + hora(t.hora_fin) : '') + ' · ' : '') + t.titulo, t.lugar, hecha ? 'Hecha' : yaPaso(t) ? 'Ya pasó su hora' : '', ag && ag.nombre].filter(Boolean).join('\n');
        return '<button type="button" class="agp-b-t t-' + tipoDe(t) + (hecha ? ' is-hecha' : '') + (t.prioridad === 'alta' && !hecha ? ' is-alta' : '') + (yaPaso(t) ? ' is-pasada' : '') + '" data-agb="dia" data-f="' + esc(t.fecha) + '" data-ag="' + esc(t.agenda_id) + '" title="' + esc(pista) + '">' +
            (hecha ? '<i class="fas fa-check" aria-label="Hecha"></i>' : t.prioridad === 'alta' ? '<i class="fas fa-circle-exclamation" aria-label="Importante"></i>' : '<i class="fas ' + TIPOS[tipoDe(t)][1] + '" aria-hidden="true"></i>') +
            (t.hora ? '<b>' + esc(hora(t.hora)) + '</b>' : '') + '<span>' + esc(t.titulo) + '</span></button>';
    }

    function htmlDiaBarra(nombre, clase, iso, lista, caben) {
        const mas = lista.length - caben;
        const pend = lista.filter(t => t.estado === 'pendiente').length;
        return '<div class="ag-tb-day-block agp-b-dia">' +
            '<button type="button" class="ag-tb-day-label ' + clase + '" data-agb="dia" data-f="' + iso + '" title="Ver ' + esc(fechaLarga(iso).toLowerCase()) + '">' + nombre + '</button>' +
            '<span class="ag-tb-date">' + esc(fechaCorta(iso)) + '</span>' +
            '<div class="agp-b-lista">' +
              (!lista.length ? '<span class="agp-b-nada">Nada programado</span>'
                : ocultas() ? '<span class="agp-b-nada">' + (pend ? pend + (pend === 1 ? ' pendiente' : ' pendientes') : 'Todo hecho') + '</span>'
                : lista.slice(0, caben).map(htmlFichaBarra).join('') + (mas > 0 ? '<button type="button" class="agp-b-mas" data-agb="dia" data-f="' + iso + '" title="Ver todas">+' + mas + '</button>' : '')) +
            '</div></div>';
    }

    function pintarBarra() {
        const d = st.barra, arriba = $('ag-today-bar');
        if (!d || !st.listo || !arriba) { quitarBarra(); return; }
        let b = $('agp-barra');
        if (!b) {
            b = document.createElement('div');
            b.id = 'agp-barra';
            b.className = 'agp-barra';
            b.addEventListener('click', alClicBarra);
            arriba.insertAdjacentElement('afterend', b);
        }
        const mias = st.agendas.filter(a => a.rol);
        const ver = mias.length > 1 ? 'Ver mis calendarios' : mias[0].rol === 'dueno' ? 'Ver mi calendario' : 'Ver calendario';
        const captura = mias.some(a => ['dueno', 'captura'].includes(a.rol));
        const oc = ocultas();
        b.setAttribute('aria-label', 'Calendario: hoy y mañana');
        const pintarCon = n => {
            b.innerHTML = '<button type="button" class="agp-b-quien" data-agb="ver" title="' + esc(mias.map(a => a.nombre).join(' · ')) + ' (privado)">' +
                  '<span class="agp-b-ico" aria-hidden="true"><i class="fas fa-calendar-day"></i></span>' +
                  '<span class="agp-b-nom"><b>Calendario</b><small>' + ver + ' <i class="fas fa-arrow-right" aria-hidden="true"></i></small></span></button>' +
                '<div class="agp-b-dias">' + htmlDiaBarra('HOY', 'ag-tb-today-lbl', d.hoy, d.dHoy, n[0]) + htmlDiaBarra('MAÑANA', 'ag-tb-tom-lbl', d.manana, d.dManana, n[1]) + '</div>' +
                '<div class="agp-b-acc">' +
                  (captura ? '<button type="button" class="agp-b-btn is-mas" data-agb="agregar" title="Agregar una tarea"><i class="fas fa-plus" aria-hidden="true"></i><span>Agregar</span></button>' : '') +
                  '<button type="button" class="agp-b-btn is-ojo" data-agb="ocultar" aria-pressed="' + oc + '" title="' + (oc ? 'Mostrar las tareas' : 'Ocultar las tareas (por si alguien ve tu pantalla)') + '" aria-label="' + (oc ? 'Mostrar las tareas' : 'Ocultar las tareas') + '"><i class="fas ' + (oc ? 'fa-eye-slash' : 'fa-eye') + '" aria-hidden="true"></i></button>' +
                '</div>';
        };
        // En el teléfono y la tableta bajan de renglón: hasta tres por día y el resto en «+N».
        const tope = apilada() ? 3 : 6;
        const n = [Math.min(tope, d.dHoy.length), Math.min(tope, d.dManana.length)];
        pintarCon(n);
        if (apilada()) return;
        // En cada día, las que quepan; el resto queda en «+N». Si sólo cabe una, se recorta su texto.
        [0, 1].forEach(i => {
            const lista = () => b.querySelectorAll('.agp-b-lista')[i];
            const sobra = () => lista().scrollWidth > lista().clientWidth + 1;
            while (sobra() && n[i] > 1) { n[i]--; pintarCon(n); }
        });
        b.querySelectorAll('.agp-b-lista').forEach((l, i) => l.classList.toggle('is-justa', n[i] === 1));
    }

    function alClicBarra(e) {
        const x = e.target.closest('[data-agb]');
        if (!x || !st.listo) return;
        const que = x.dataset.agb;
        if (que === 'ocultar') {
            try { if (ocultas()) localStorage.removeItem(CLAVE_OCULTAR); else localStorage.setItem(CLAVE_OCULTAR, '1'); } catch (_) { /* sin almacenamiento */ }
            pintarBarra();
            const ojo = document.querySelector('#agp-barra .is-ojo');
            if (ojo) ojo.focus();
            return;
        }
        if (x.dataset.ag) st.actual = x.dataset.ag;
        else if (que === 'agregar' && !puedeCapturar()) st.actual = (st.agendas.find(a => ['dueno', 'captura'].includes(a.rol)) || {}).id || st.actual;
        else if (!rol()) st.actual = (st.agendas.find(a => a.rol) || {}).id || st.actual;
        abrirModulo(x.dataset.f || hoy());
        if (que === 'agregar') setTimeout(() => { const i = $('agp-captura'); if (i) i.focus(); }, 350);
    }

    /* ==========================================================================
       Eventos
       ========================================================================== */
    function mover(n) {
        if (st.vista === 'dia') st.fecha = sumarDias(st.fecha, n);
        else if (st.vista === 'semana') st.fecha = sumarDias(st.fecha, 7 * n);
        else { const d = deISO(st.fecha); st.fecha = aISO(new Date(d.getFullYear(), d.getMonth() + n, 1, 12)); }
        cargar();
    }

    async function pasarAHoy(ids) {
        if (!puedeCapturar() || !ids.length) return;
        const c = await sb();
        const { error } = await c.from('agpriv_tareas').update({ fecha: hoy() }).in('id', ids);
        if (error) { toast('No se pudo: ' + errTxt(error), 'error'); return; }
        toast(ids.length === 1 ? 'Pasó a hoy.' : ids.length + ' tareas pasaron a hoy.', 'ok');
        await cargar(true);
        refrescarBarra();
    }

    function conectar() {
        document.addEventListener('click', e => {
            const raiz = $('agp-root');
            const b = e.target.closest('[data-agp]');
            if (!b || !raiz || !raiz.contains(b) || !st.listo) return;
            const t = b.closest('[data-id]');
            switch (b.dataset.agp) {
                case 'ant': return mover(-1);
                case 'sig': return mover(1);
                case 'hoy': st.fecha = hoy(); return cargar();
                case 'vista': st.vista = b.dataset.v; return cargar();
                case 'dia': st.fecha = b.dataset.f; st.vista = 'dia'; return cargar();
                case 'en-dia': {
                    const i = $('agp-captura'), dia = $('agp-captura-dia');
                    ponFecha(dia, b.dataset.f);
                    if (i) { i.focus(); if (i.scrollIntoView) i.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
                    return;
                }
                case 'recargar': return cargar();
                case 'editar': return editar(t.dataset.id);
                case 'hecha': {
                    const x = buscarT(t.dataset.id);
                    if (!x) return;
                    return cambiar(x.id, { estado: x.estado === 'hecha' ? 'pendiente' : 'hecha' });
                }
                case 'a-hoy': return pasarAHoy([t.dataset.id]);
                case 'todas-a-hoy': return pasarAHoy(st.atrasadas.map(x => x.id));
                case 'acceso': return abrirAcceso();
                case 'nueva-agenda': return nuevaAgenda();
                case 'renombrar': return renombrar();
                case 'avisos': return misAvisos();
                case 'aviso-nuevo': return elegirAvisoNuevo();
                default:
            }
        });
        document.addEventListener('submit', e => {
            if (e.target && e.target.id === 'agp-form' && st.listo) { e.preventDefault(); capturar(); }
        });
        document.addEventListener('change', e => {
            if (e.target && e.target.id === 'agp-agenda' && st.listo) { st.actual = e.target.value; st.tareas = []; st.atrasadas = []; st.rango = null; cargar(); }
        });
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && $('agp-modal')) { cerrarModal(); return; }
            if (!seccionActiva() || $('agp-modal') || e.ctrlKey || e.metaKey || e.altKey) return;
            const escribiendo = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
            if (escribiendo) return;
            if (e.key === 'n' || e.key === 'N') { const i = $('agp-captura'); if (i) { e.preventDefault(); i.focus(); } }
            else if (e.key === 'ArrowLeft') mover(-1);
            else if (e.key === 'ArrowRight') mover(1);
            else if (e.key === 't' || e.key === 'T') { st.fecha = hoy(); cargar(); }
        });
        // En el teléfono: deslizar a los lados cambia de día.
        let x0 = null, y0 = null;
        document.addEventListener('touchstart', e => { if (!seccionActiva() || $('agp-modal') || !e.target.closest('.agp-dia, .agp-semana, .agp-mes')) { x0 = null; return; } x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
        document.addEventListener('touchend', e => {
            if (x0 == null) return;
            const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
            x0 = null;
            if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) mover(dx < 0 ? 1 : -1);
        }, { passive: true });
    }

    /* ==========================================================================
       Arranque
       ========================================================================== */
    function iniciar() {
        const sec = asegurarSeccion();
        conectar();
        conectarFechaHora();
        if (sec) {
            new MutationObserver(() => { if (!st.listo) return; if (seccionActiva()) entrar(); else cerrarModal(); })
                .observe(sec, { attributes: true, attributeFilter: ['class'] });
        }
        const link = $('menu-agenda-privada');
        if (link) link.addEventListener('click', () => setTimeout(() => { if (seccionActiva()) entrar(); }, 0));
        // La sesión: al entrar, salir o cambiar de cuenta se vuelve a revisar (y lo anterior se borra).
        sb().then(c => {
            if (c && c.auth && typeof c.auth.onAuthStateChange === 'function') {
                c.auth.onAuthStateChange((ev, session) => setTimeout(() => {
                    const email = String((session && session.user && session.user.email) || '').toLowerCase();
                    if (ev === 'SIGNED_OUT' || !email) { olvidar(); return; }
                    if (email !== st.email) revisar();
                }, 0));
            }
        }).catch(() => {});
        window.addEventListener('aifa:login', () => { olvidar(); revisar(); });
        let intentos = 0;
        const probar = () => revisar().then(() => { if (!st.listo && !st.email && ++intentos < 6) setTimeout(probar, 1500); });
        probar();
        // Al día: cada minuto si está a la vista; la barra cada 2 minutos.
        setInterval(() => { if (st.listo && seccionActiva() && document.visibilityState === 'visible' && !$('agp-modal') && !pop && !document.querySelector('.cb-pop')) cargar(true); }, 60 * 1000);
        setInterval(() => { if (st.listo && document.visibilityState === 'visible') refrescarBarra(); }, 2 * 60 * 1000);
        let tAncho = 0;
        window.addEventListener('resize', () => { clearTimeout(tAncho); tAncho = setTimeout(() => { if (st.barra) pintarBarra(); }, 180); });
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && st.listo) { refrescarBarra(); if (seccionActiva()) cargar(true); } });
    }

    /* Al tocar un recordatorio: abre el Calendario en ese día. */
    function abrirDesdeAviso(fecha, id) {
        const t0 = Date.now();
        const ir = () => {
            const m = $('main-app');
            if (!st.listo || (m && m.classList.contains('hidden'))) { if (Date.now() - t0 < 60000 && !st.detenido) setTimeout(ir, 500); return; }
            if (id && st.agendas.some(a => a.id === id && a.rol)) st.actual = id;
            abrirModulo(deISO(fecha) ? fecha : hoy());
        };
        ir();
    }
    (function desdeLaURL() {
        try {
            const u = new URL(location.href), f = u.searchParams.get('cal_fecha'), id = u.searchParams.get('cal_id');
            if (!f) return;
            u.searchParams.delete('cal_fecha');
            u.searchParams.delete('cal_id');
            history.replaceState(null, '', u.pathname + u.search + u.hash);
            setTimeout(() => abrirDesdeAviso(f, id), 600);
        } catch (_) { /* dirección rara: no se abre nada */ }
    })();
    if (navigator.serviceWorker && navigator.serviceWorker.addEventListener) {
        navigator.serviceWorker.addEventListener('message', ev => {
            const d = ev.data || {};
            if (d.tipo === 'aifa-abrir-calendario' && d.calendario && !st.detenido) abrirDesdeAviso(d.calendario.fecha, d.calendario.id);
        });
    }

    asegurarSeccion();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();

    /** Apaga el módulo del todo (al recargarlo en las pruebas): no vuelve a pedir nada. */
    function detener() { olvidar(); st.detenido = true; }

    window.AgendaPrivada = Object.freeze({ iniciado: true, parseCaptura, leerHora, abrir: abrirModulo, revisar, olvidar, detener });
})();
