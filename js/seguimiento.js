/* ==========================================================================
   SEGUIMIENTO · Dirección de Operación

   Órdenes, renovaciones, certificados y pendientes de las subdirecciones, con
   vistas de lista, tablero, calendario, cronograma y resumen; comentarios,
   bitácora, evidencias y recordatorio por WhatsApp.

   Por ahora sólo lo ven las cuentas en public.seguimiento_acceso
   (db/create_seguimiento.sql). La base aplica la misma regla con RLS, así que
   esconder el botón del menú es comodidad, no seguridad.

   Las reglas (vencimientos, recurrencia, filtros, mensaje de WhatsApp) viven
   en js/seguimiento-core.js; aquí sólo se pinta y se guarda. No toca nada de
   otros módulos: su sección, su menú flotante y su panel se crean solos.
   ========================================================================== */
(function () {
    'use strict';

    const C = window.SeguimientoCore;
    if (!C) { console.error('[Seguimiento] Falta js/seguimiento-core.js'); return; }

    const DUENO = 'isaac.lopez@aifa.operaciones';
    const BUCKET = 'seguimiento-evidencias';
    const PREFS = 'aifa_seguimiento_prefs_v1';
    // PDF, Word, Excel e imágenes (C.ARCHIVOS); el selector acepta lo mismo.
    const ACEPTA = '.pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,' + Object.values(C.ARCHIVOS).map(a => a.mime).join(',');
    const AVISOS = [0, 1, 3, 7, 15, 30, 60, 90];
    const VISTAS = [
        { clave: 'lista', nombre: 'Lista', icono: 'list-ul', ayuda: 'Tareas agrupadas, con todo a la vista para cambiarlo ahí mismo.' },
        { clave: 'tablero', nombre: 'Tablero', icono: 'table-columns', ayuda: 'Columnas por estatus: arrastra una tarjeta para cambiarlo.' },
        { clave: 'calendario', nombre: 'Calendario', icono: 'calendar-days', ayuda: 'Fechas límite del mes: arrastra para mover una fecha.' },
        { clave: 'cronograma', nombre: 'Cronograma', icono: 'chart-gantt', ayuda: 'Barras de inicio a fecha límite, como un Gantt.' },
        { clave: 'resumen', nombre: 'Resumen', icono: 'chart-pie', ayuda: 'Indicadores, vencidas y avance por subdirección.' },
    ];
    const SITUACION_UNO = {
        vencida: 'Vencida', vence_hoy: 'Vence hoy', por_vencer: 'Por vencer', a_tiempo: 'A tiempo',
        sin_fecha: 'Sin fecha', completada: 'Completada', cancelada: 'Cancelada', por_validar: 'Por validar',
    };
    const CAMPO_NOMBRE = {
        clase: 'Espacio', titulo: 'Nombre', estatus: 'Estatus', prioridad: 'Prioridad', subdireccion: 'Subdirección', gerencia: 'Gerencia',
        responsable: 'Responsable', corresponsables: 'Otros responsables', fecha_inicio: 'Inicio', fecha_limite: 'Fecha límite', recurrencia: 'Repetición', recurrencia_meses: 'Repetición', tipo: 'Tipo',
    };
    const DIAS_SEMANA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    // Tamaños del Cronograma: 1 = cabe en la pantalla; más = más ancho, se recorre de lado.
    const ZOOMS_GANTT = [1, 1.5, 2, 3, 4, 6, 8];

    const $ = id => document.getElementById(id);
    const esc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const errTxt = e => (e && (e.message || e.error_description || e.details || e.hint)) || String(e || 'error desconocido');
    const recortar = (s, n = 60) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
    const plural = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);
    const hoy = () => C.hoyISO();
    const cssEsc = v => (window.CSS && typeof window.CSS.escape === 'function') ? window.CSS.escape(v) : String(v).replace(/["\\\]\[]/g, '\\$&');
    const raf = f => (typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame(f) : setTimeout(f, 16));

    const state = {
        rol: null, revisado: false, revisando: null, sinInstalar: false, errorAcceso: null,
        sesion: { email: '', nombre: '' }, sinSesion: false,
        conValidacion: false, subirA: null,
        // Espacio a la vista: 'agenda' u 'diaria' (db/seguimiento_diarias.sql).
        espacio: 'agenda', conDiarias: false,
        diaAdd: { texto: '', para: 'hoy', sd: '', rutina: '' },
        area: C.ALCANCE_DIRECCION, directorio: null, acceso: { filas: [], conArea: true, sugerencias: [], areaTocada: false, cuentas: null, cuentasFaltan: false, q: '', sugLista: [], sugIdx: -1 },
        tareas: [], nComent: new Map(), personas: [], personasCargadas: false,
        cargado: false, cargando: null, errorCarga: null,
        vista: 'lista', agrupar: 'subdireccion', orden: { campo: 'fecha_limite', asc: true },
        filtros: { texto: '', subdirecciones: [], estatus: [], prioridades: [], tipos: [], responsable: '', situacion: '', verCerradas: false },
        colapsados: [], cal: null, gantt: { escala: 'semanas', inicio: null, cerradas: new Set(), foco: null, zoom: 1, rango: null, textos: true },
        dr: null, drTimers: {}, menu: null, pintando: 0, sucio: false,
        arrastrando: null, gruposPintados: new Map(),
    };

    /* ---------- Preferencias de quien mira (sólo comodidad) ---------- */
    function cargarPrefs() {
        try {
            const p = JSON.parse(localStorage.getItem(PREFS) || '{}');
            if (VISTAS.some(v => v.clave === p.vista)) state.vista = p.vista;
            if (C.AGRUPACIONES.some(a => a.clave === p.agrupar)) state.agrupar = p.agrupar;
            if (Array.isArray(p.colapsados)) state.colapsados = p.colapsados.slice(0, 60);
            if (typeof p.verCerradas === 'boolean') state.filtros.verCerradas = p.verCerradas;
            if (p.orden && p.orden.campo) state.orden = { campo: String(p.orden.campo), asc: p.orden.asc !== false };
            if (p.escala === 'meses' || p.escala === 'semanas' || p.escala === 'todo') state.gantt.escala = p.escala;
            if (ZOOMS_GANTT.includes(p.zoom)) state.gantt.zoom = p.zoom;
            if (typeof p.textosGantt === 'boolean') state.gantt.textos = p.textosGantt;
            if (typeof p.guiaOculta === 'boolean') state.guiaOculta = p.guiaOculta;
            if (p.espacio === 'diaria' || p.espacio === 'agenda') state.espacio = p.espacio;
            if (p.diaAdd && typeof p.diaAdd === 'object') {
                if (['hoy', 'manana', 'sin'].includes(p.diaAdd.para)) state.diaAdd.para = p.diaAdd.para;
                if (typeof p.diaAdd.sd === 'string') state.diaAdd.sd = p.diaAdd.sd;
            }
        } catch (_) { /* sin almacenamiento: valores por defecto */ }
    }
    function guardarPrefs() {
        try {
            localStorage.setItem(PREFS, JSON.stringify({
                vista: state.vista, agrupar: state.agrupar, colapsados: state.colapsados,
                verCerradas: state.filtros.verCerradas, orden: state.orden, escala: state.gantt.escala, zoom: state.gantt.zoom, textosGantt: state.gantt.textos !== false, guiaOculta: Boolean(state.guiaOculta),
                espacio: state.espacio, diaAdd: { para: state.diaAdd.para, sd: state.diaAdd.sd },
            }));
        } catch (_) { /* nada */ }
    }

    /* ---------- Sesión y Supabase ---------- */
    async function sb() {
        let c = window.supabaseClient;
        if (!c && typeof window.ensureSupabaseClient === 'function') {
            try { c = await window.ensureSupabaseClient(); } catch (_) { c = null; }
        }
        return c || null;
    }

    /* Quién está conectado. Manda la sesión de Supabase (la toma revisarAcceso);
       después, lo que la aplicación guarda al iniciar sesión: 'currentUser' (el
       correo) y 'user_fullname'. 'user' en JSON es de la página de acceso vieja. */
    function usuario() {
        const leer = k => { try { return String(sessionStorage.getItem(k) || '').trim(); } catch (_) { return ''; } };
        let u = null;
        try { u = JSON.parse(sessionStorage.getItem('user') || 'null'); } catch (_) { u = null; }
        const meta = (u && u.user_metadata) || {};
        const actual = leer('currentUser');
        const email = (state.sesion.email || (actual.includes('@') ? actual : '') || String((u && u.email) || '')).toLowerCase();
        const util = n => (n && !n.includes('@') ? n : '');
        const nombre = util(leer('user_fullname')) || util(state.sesion.nombre) || util(String(meta.full_name || meta.name || '').trim())
            || (email ? email.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) : 'Usuario');
        return { email, nombre };
    }

    const puedeEditar = () => state.rol === 'admin' || state.rol === 'editor';
    const esAdmin = () => state.rol === 'admin';
    /* Validación: con db/seguimiento_validacion.sql, lo que marca como hecho
       quien no valida queda «Por validar» hasta que alguien que valida lo da
       por terminado o lo regresa. Validan el admin (el Director de Operación)
       y, con db/seguimiento_validadores.sql, los editores con la casilla
       «Valida» en Acceso (sólo lo de su área). */
    const puedeValidar = () => esAdmin() || (state.rol === 'editor' && Boolean(state.validador));
    /* Lo que yo marco como hecho, ¿espera validación? Quien no valida, sí; y también un admin
       que quitó su casilla «Valida» (db/seguimiento_admin_valida.sql): lo suyo lo valida otro. */
    const requiereValidar = () => Boolean(state.conValidacion) && (!puedeValidar() || (esAdmin() && state.adminValida === false));
    /** Una tarea ya validada, ¿la puedo reabrir? Sólo quien valida (un admin, aunque ya no valide). */
    const noReabre = () => Boolean(state.conValidacion) && !puedeValidar();
    /** Un admin valida siempre, salvo que haya quitado su casilla «Valida» (db/seguimiento_admin_valida.sql). */
    const adminValida = () => esAdmin() && state.adminValida !== false;
    /* Validación por niveles (db/seguimiento_cadena.sql): al entregar, la tarea lleva su
       cadena (Coordinación → Gerencia → Subdirección → Dirección, según el organigrama)
       y cada quien la valida cuando le toca. Sin cadena, valida quien siempre validó. */
    const pasoActual = t => (t && Array.isArray(t.cadena) && t.cadena_paso != null && t.cadena[t.cadena_paso]) || null;
    const conCadenaPendiente = t => Boolean(pasoActual(t));
    function meToca(t) {
        if (!t || t.estatus !== 'por_validar') return false;
        // Un admin que ya no valida no se valida lo que él mismo entregó (la base tampoco lo deja).
        if (esAdmin() && state.adminValida === false && t.entregada_por && soyYo(t.entregada_por)) return false;
        const p = pasoActual(t);
        if (!p) return puedeValidar();
        if (esAdmin()) return true;
        const yo = String(usuario().email || '').toLowerCase();
        if (yo && String(p.email || '').toLowerCase() === yo) return true;
        // Suplente: el que eligió el área dueña del paso en Acceso (db/seguimiento_suplentes.sql).
        if (Array.isArray(state.suplo)) return suploA(p);
        // Sin ese script, como antes: un editor con «Valida» en esa área (el paso de la Dirección, sólo un admin).
        return state.rol === 'editor' && Boolean(state.validador) && enMiArea(t.subdireccion, t.gerencia) && !p.admin;
    }
    /** ¿Soy el suplente fijo del dueño de este paso? (Nunca del paso de la Dirección.) */
    const suploA = p => Boolean(p && !p.admin && !p.admins && p.email && (state.suplo || []).includes(String(p.email).toLowerCase()));
    /** Lo que espera a quien está conectado (para contar): su paso, o sin cadena, lo de siempre.
        El Director puede validar cualquiera, pero sólo cuenta las que ya llegaron a él. */
    function esMiTurno(t) {
        if (!meToca(t)) return false;
        const p = pasoActual(t);
        // Un admin que quitó su casilla «Valida» puede validar si la abre, pero ya no se le cuenta.
        if (!p) return !esAdmin() || adminValida();
        const yo = String(usuario().email || '').toLowerCase();
        // El paso de la Dirección sin titular con usuario: le toca a cualquier admin (que valida).
        if (p.admins) return adminValida();
        if (yo && String(p.email || '').toLowerCase() === yo) return true;
        if (Array.isArray(state.suplo)) return suploA(p);
        return !esAdmin() && state.rol === 'editor' && Boolean(state.validador) && !p.admin;
    }
    /* Eliminar: sólo el admin, o quien valida (sólo lo de su área: la base lo
       limita con db/seguimiento_eliminar.sql). Los demás, si ya no aplica, la cancelan. */
    const puedeEliminar = () => esAdmin() || (state.rol === 'editor' && Boolean(state.validador));
    /* El área de la cuenta: un gerente trabaja su gerencia y lo de toda su
       subdirección; un subdirector, toda su subdirección; sin área, todo. La
       base aplica la misma regla (db/seguimiento_alcance_por_area.sql). */
    const areaRestringida = () => Boolean(state.area && state.area.tipo !== 'todo');
    const enMiArea = (sd, ger) => C.dentroDeAlcance(state.area, sd, ger);
    const gerenciaPorDefecto = () => (state.area && state.area.tipo === 'gerencia' ? state.area.gerencia : '');
    const fueraDeArea = () => 'Sólo puedes crear y trabajar tareas de tu área: ' + C.nombreAlcanceArea(state.area) + '.';
    function explicarArea() {
        const a = state.area;
        const sd = C.SUBDIR[a.subdireccion] || {};
        if (a.tipo === 'gerencia') return 'Ves, creas y respondes las tareas de tu gerencia y las que son de toda la ' + (sd.nombre || a.subdireccion) + '. Las de otras gerencias no.';
        if (a.tipo === 'subdireccion') return 'Ves, creas y respondes todas las tareas de la ' + (sd.nombre || a.subdireccion) + ', de cualquiera de sus gerencias.';
        return 'Ves toda la Dirección.';
    }
    const buscar = id => state.tareas.find(t => t.id === id);
    const seccionActiva = () => Boolean($('seguimiento-section') && $('seguimiento-section').classList.contains('active'));

    /* ---------- Avisos ---------- */
    function toast(msg, tipo, accion) {
        const cont = $('seg-toasts');
        if (!cont) return;
        const el = document.createElement('div');
        el.className = 'seg-toast is-' + (tipo || 'ok');
        const ico = { ok: 'circle-check', error: 'circle-exclamation', info: 'circle-info' }[tipo || 'ok'] || 'circle-info';
        el.innerHTML = '<i class="fas fa-' + ico + '"></i><span>' + esc(msg) + '</span>';
        if (accion) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'seg-link';
            b.textContent = accion.texto;
            b.addEventListener('click', () => { el.remove(); accion.fn(); });
            el.appendChild(b);
        }
        cont.appendChild(el);
        setTimeout(() => el.remove(), accion ? 8000 : (tipo === 'error' ? 6500 : 4200));
    }

    function hace(ts) {
        if (!ts) return '';
        const d = new Date(ts);
        if (isNaN(d)) return '';
        const s = (Date.now() - d.getTime()) / 1000;
        if (s < 60) return 'hace un momento';
        if (s < 3600) return 'hace ' + Math.round(s / 60) + ' min';
        if (s < 86400) return 'hace ' + Math.round(s / 3600) + ' h';
        if (s < 86400 * 7) return 'hace ' + Math.round(s / 86400) + ' d';
        return C.fechaCorta(C.aISO(d));
    }

    /* Tooltips propios (ver "Tooltips" más abajo): título, detalle, atajo de
       teclado, ícono y un punto de color. Reemplazan al title del navegador. */
    function tip(titulo, sub, extra) {
        const e = extra || {};
        return ' data-tip="' + esc(titulo) + '"' +
            (sub ? ' data-tip-sub="' + esc(sub) + '"' : '') +
            (e.kbd ? ' data-tip-kbd="' + esc(e.kbd) + '"' : '') +
            (e.ico ? ' data-tip-ico="' + esc(e.ico) + '"' : '') +
            (e.c ? ' data-tip-c="' + esc(e.c) + '"' : '');
    }

    /** Iniciales en un círculo. Con conTip, el nombre completo al pasar el ratón.
        Con cargo, el círculo lleva las iniciales de la persona y el globo dice
        el cargo y quién lo ocupa. */
    function avatar(nombre, conTip, cargo) {
        const n = String(nombre || '').trim();
        if (!n) return '<span class="seg-avatar is-empty"' + (conTip ? tip('Sin responsable', 'Asígnale a alguien para poder recordarle.', { ico: 'user-slash' }) : '') +
            '><i class="fas fa-user" style="font-size:.7rem"></i></span>';
        const k = String(cargo || '').trim();
        return '<span class="seg-avatar" style="--c:' + C.colorDeNombre(n) + '"' + (conTip ? tip(k || n, k ? n : 'Responsable', { ico: k ? 'id-badge' : 'user' }) : '') + '>' + esc(C.iniciales(n)) + '</span>';
    }
    /** El responsable de una tarea: con cargo, «responsable» es el cargo y
        «responsable_nombre» la persona que lo ocupa. */
    const personaDe = t => String((t && (t.responsable_nombre || t.responsable)) || '').trim();
    const avatarT = (t, conTip) => avatar(personaDe(t), conTip, t && t.responsable_nombre ? t.responsable : '');
    /** Tareas asignadas por nombre a alguien que ya tiene cargo capturado: se
        ven con su cargo (como si se hubieran asignado al cargo). Sólo en
        pantalla: la base cambia al reasignarla o con el paso 3 de
        db/seguimiento_cargos.sql. */
    function alCargo(t) {
        if (!state.conCargo || !t || !state.cargoPorNombre) return t;
        [t].concat(otrosDe(t)).forEach(x => {
            if (x.responsable_nombre || !x.responsable) return;
            const cargo = state.cargoPorNombre.get(C.normalizar(x.responsable));
            if (cargo) { x.responsable_nombre = x.responsable; x.responsable = cargo; }
        });
        return t;
    }

    /* Varios responsables: el principal va en «responsable» (con él se
       agrupa, se filtra y se cuenta) y los demás en «corresponsables», cada
       uno con la misma forma: { responsable, responsable_nombre,
       responsable_tel, responsable_num, responsable_nota }. La nota es lo
       que se le pide a esa persona y va en su recordatorio por WhatsApp. */
    const MAX_OTROS = 10;
    const otrosDe = t => (t && Array.isArray(t.corresponsables)
        ? t.corresponsables.filter(x => x && typeof x === 'object' && String(x.responsable || '').trim()) : []);
    /** El principal y luego los demás. */
    const todosResp = t => (t && t.responsable ? [t] : []).concat(otrosDe(t));
    const responsablesTxt = t => todosResp(t).map(x => x.responsable).join(', ');
    /** Iniciales del principal y, si hay más, un «+N» con todos en el globo. */
    function avataresT(t, conTip) {
        const otros = otrosDe(t);
        if (!otros.length || !t.responsable) return avatarT(t, conTip);
        const todos = todosResp(t).map(x => x.responsable + (x.responsable_nombre ? ' (' + x.responsable_nombre + ')' : '')).join(' · ');
        return '<span class="seg-avatares">' + avatarT(t, conTip) +
            '<span class="seg-avatar is-mas"' + (conTip ? tip(plural(otros.length + 1, 'responsable', 'responsables'), todos, { ico: 'users' }) : '') + '>+' + otros.length + '</span></span>';
    }
    /* A quién le toca cada subtarea: sólo con dos o más responsables. La persona
       se arrastra a la subtarea, o se elige en «Asignar» (en el teléfono). */
    const repartible = t => C.personasDe(t).length > 1;
    const puedeRepartirSubs = t => puedeEditar() && t.estatus !== 'completada' && repartible(t);
    const normal = p => C.normalizar(p).replace(/\s+/g, ' ');
    const soyYo = p => normal(p) === normal(usuario().nombre) || (state.mios || []).includes(normal(p));
    const chipPersona = (p, n) => '<span class="seg-persona" draggable="true" role="button" tabindex="0" data-ck-accion="persona" data-persona="' + esc(p) + '"' +
        tip(p, 'Arrastra a su subtarea, o haz clic para elegirla.', { ico: 'hand-pointer' }) + '>' + avatar(p) + '<span class="seg-persona-nom">' + esc(p) + '</span>' +
        (n ? '<span class="seg-persona-n">' + n + '</span>' : '') + '</span>';
    /** Lo elegido en la lista, con la forma de un responsable de la tarea. */
    function itemResponsable(p) {
        const cargo = state.conCargo ? String(p.cargo || '').trim() : '';
        return Object.assign({ responsable: cargo || p.nombre, responsable_nombre: cargo ? p.nombre : null, responsable_tel: p.tel || null, responsable_num: p.num || null, responsable_nota: null },
            // Con su cuenta: los avisos le llegan a esa persona aunque haya otra con el mismo nombre.
            state.conMejoras ? { responsable_email: (p.cuenta && p.email) || null } : {});
    }

    const linkify = html => html.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    const tamTxt = n => C.tamanoTexto(n);
    const fechaDMY = iso => { const d = C.deISO(iso); return d ? String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear() : ''; };

    /* ==========================================================================
       Estructura
       ========================================================================== */
    function asegurarSeccion() {
        if ($('seguimiento-section')) return $('seguimiento-section');
        const host = ($('coord-auditoria-section') || document.querySelector('.content-section'))?.parentElement;
        if (!host) return null;
        host.insertAdjacentHTML('beforeend',
            '<div id="seguimiento-section" class="content-section"><div class="seg-root"><div class="seg-shell" id="seg-shell"></div></div></div>');
        return $('seguimiento-section');
    }

    /* El panel, el menú y los avisos van colgados del body: dentro de la sección
       quedarían atrapados por cualquier transform de los contenedores. */
    function asegurarPortal() {
        if ($('seg-portal')) return;
        document.body.insertAdjacentHTML('beforeend',
            '<div class="seg-root" id="seg-portal">' +
            '<div class="seg-drawer-bd" id="seg-drawer-bd"></div>' +
            '<aside class="seg-drawer" id="seg-drawer" role="dialog" aria-modal="true" aria-label="Detalle de la tarea" aria-hidden="true"></aside>' +
            '<div class="seg-menu" id="seg-menu" role="menu" hidden></div>' +
            '<div class="seg-modal" id="seg-modal" hidden></div>' +
            '<div class="seg-confirm" id="seg-confirm" hidden></div>' +
            '<div class="seg-toasts" id="seg-toasts" aria-live="polite"></div>' +
            '<div class="seg-tip" id="seg-tip" role="tooltip" hidden></div>' +
            '<input type="file" id="seg-file" accept="' + ACEPTA + '" multiple hidden>' +
            '</div>');
        conectarPortal();
    }

    function pintarEsqueleto() {
        const shell = $('seg-shell');
        if (!shell) return;
        shell.innerHTML =
            '<header class="seg-head">' +
              '<div class="seg-head-title">' +
                '<div class="seg-logo"><i class="fas fa-list-check"></i></div>' +
                '<div>' +
                  '<div class="seg-crumb"><span>Dirección de Operación</span><i class="fas fa-chevron-right" style="font-size:.55rem"></i>' +
                  '<span class="seg-crumb-tag">Seguimiento</span><span class="seg-crumb-hoy" id="seg-hoy">' + esc(textoHoy()) + '</span>' +
                    '<span class="seg-envivo" id="seg-envivo" hidden aria-live="polite"></span></div>' +
                  '<h2>Seguimiento de órdenes y pendientes</h2>' +
                '</div>' +
              '</div>' +
              '<div class="seg-head-actions">' +
                '<button type="button" class="seg-btn" id="seg-btn-guia"' + tip('Guía', 'Cómo organizar tu información y dar de alta una tarea.', { ico: 'book-open' }) + '><i class="fas fa-book-open"></i>Guía</button>' +
                // Tutorial interactivo (js/seguimiento-tutorial.js): sólo para quien crea tareas.
                '<button type="button" class="seg-btn" id="seg-btn-tutorial" hidden' + tip('Tutorial', 'Te enseño a crear una tarea: el cursor se mueve por la página y lo hace contigo.', { ico: 'graduation-cap' }) + '><i class="fas fa-graduation-cap"></i>Tutorial</button>' +
                // Los pendientes a toda la pantalla, uno por uno (js/seguimiento-junta.js).
                '<button type="button" class="seg-btn seg-btn-junta" id="seg-btn-junta"' + (window.SeguimientoJunta ? '' : ' hidden') + tip('Modo junta', 'Los pendientes a toda la pantalla, uno por uno y por subdirección: valida, regresa o cambia la fecha ahí mismo.', { ico: 'person-chalkboard' }) + '><i class="fas fa-person-chalkboard"></i>Modo junta</button>' +
                '<button type="button" class="seg-btn" id="seg-btn-resumen"' + tip('Descargar resumen', 'Resumen ejecutivo en PDF o Excel: indicadores, quién hizo qué y cuánto tardó.', { ico: 'download' }) + '><i class="fas fa-download"></i>Descargar resumen</button>' +
                '<button type="button" class="seg-btn seg-btn-avisos" id="seg-btn-avisos" hidden' + tip('Avisos al teléfono', 'Para que te llegue al teléfono cuando te entreguen una tarea para validar.', { ico: 'bell' }) + '><i class="fas fa-bell"></i>Avisos</button>' +
                '<button type="button" class="seg-btn" id="seg-btn-historial" hidden' + tip('Historial', 'Quién dio de alta, cambió o eliminó cada tarea, y cuándo. Lo registra la base.', { ico: 'clock-rotate-left' }) + '><i class="fas fa-clock-rotate-left"></i>Historial</button>' +
                '<button type="button" class="seg-btn" id="seg-btn-acceso" hidden' + tip('Quién puede ver Seguimiento', 'Agrega o quita cuentas y elige su rol.', { ico: 'user-lock' }) + '><i class="fas fa-user-plus"></i>Acceso</button>' +
                '<button type="button" class="seg-btn seg-btn-primary" id="seg-btn-nueva"' + tip('Nueva tarea', 'Registra una orden, renovación, certificado o pendiente.', { kbd: 'N', ico: 'plus' }) + '><i class="fas fa-plus"></i>Nueva tarea<kbd class="seg-kbd" aria-hidden="true">N</kbd></button>' +
              '</div>' +
            '</header>' +
            // Para activar los avisos del teléfono con un toque (js/seguimiento-extra.js).
            '<div class="segx-invita" id="seg-invita" hidden></div>' +
            '<nav class="seg-espacios" id="seg-espacios" role="tablist" aria-label="Espacios" hidden></nav>' +
            '<div class="seg-kpis" id="seg-kpis"></div>' +
            '<div class="seg-toolbar">' +
              '<nav class="seg-views" id="seg-views" role="tablist" aria-label="Vistas">' +
                VISTAS.map(v => '<button type="button" class="seg-view" role="tab" data-vista="' + v.clave + '"' + tip(v.nombre, v.ayuda, { ico: v.icono }) + '><i class="fas fa-' + v.icono + '"></i>' + v.nombre + '</button>').join('') +
              '</nav>' +
              '<div class="seg-tools">' +
                '<label class="seg-search"' + tip('Buscar', 'Por nombre, responsable, oficio, folio (SSO-001) o etiqueta.', { kbd: '/', ico: 'magnifying-glass' }) + '><i class="fas fa-magnifying-glass"></i>' +
                  '<input id="seg-q" type="search" placeholder="Buscar tarea, responsable, oficio…" autocomplete="off" aria-label="Buscar"><kbd>/</kbd></label>' +
                '<button type="button" class="seg-tool" id="seg-btn-filtros"' + tip('Filtrar', 'Por situación, estatus, prioridad, tipo o responsable.', { ico: 'filter' }) + '><i class="fas fa-filter"></i>Filtros<span class="seg-badge" id="seg-nfiltros" hidden></span></button>' +
                // Aparece sólo con algún filtro o búsqueda puestos: los quita de un clic.
                '<button type="button" class="seg-tool seg-tool-limpiar" id="seg-btn-limpiar" hidden' + tip('Quitar filtros', 'Regresa a todas las subdirecciones y quita la búsqueda y los filtros de situación, estatus, prioridad, tipo y responsable.', { ico: 'filter-circle-xmark' }) + '><i class="fas fa-filter-circle-xmark"></i>Quitar filtros</button>' +
                '<button type="button" class="seg-tool" id="seg-btn-agrupar"' + tip('Agrupar la lista', 'Por subdirección, estatus, responsable, prioridad, tipo o vencimiento.', { ico: 'layer-group' }) + '><i class="fas fa-layer-group"></i><span id="seg-agrupar-txt"></span></button>' +
                '<button type="button" class="seg-tool" id="seg-btn-cerradas"' + tip('Mostrar cerradas', 'Incluye también las completadas y canceladas.', { ico: 'eye' }) + '><i class="fas fa-eye-slash"></i>Cerradas</button>' +
              '</div>' +
            '</div>' +
            '<div class="seg-chips" id="seg-chips" role="group" aria-label="Subdirecciones"></div>' +
            '<div class="seg-alerta is-validar" id="seg-validar"></div>' +
            '<div class="seg-alerta is-warn" id="seg-prorrogas"></div>' +
            '<div class="seg-alerta" id="seg-alerta"></div>' +
            '<div id="seg-body" class="seg-body"></div>' +
            // En el teléfono: barra de abajo con las vistas, «Nueva» y «Más» (seguimiento.css la muestra sólo en pantallas chicas).
            '<nav class="seg-nav-movil" id="seg-nav-movil" aria-label="Navegación de Seguimiento">' +
              '<button type="button" class="seg-nav-btn" data-mov="lista"><i class="fas fa-list-ul"></i><span>Lista</span></button>' +
              '<button type="button" class="seg-nav-btn" data-mov="tablero"><i class="fas fa-table-columns"></i><span>Tablero</span></button>' +
              '<button type="button" class="seg-nav-btn seg-nav-nueva" data-mov="nueva" aria-label="Nueva tarea"><span class="seg-nav-mas"><i class="fas fa-plus"></i></span><span>Nueva</span></button>' +
              '<button type="button" class="seg-nav-btn" data-mov="cronograma"><i class="fas fa-chart-gantt"></i><span>Cronograma</span></button>' +
              '<button type="button" class="seg-nav-btn" data-mov="mas" aria-haspopup="true"><i class="fas fa-ellipsis"></i><span>Más</span></button>' +
            '</nav>';
        conectarEsqueleto();
    }

    /** «Lunes 9 de noviembre de 2026». */
    function textoHoy() {
        let dia = '';
        try { dia = new Date().toLocaleDateString('es-MX', { weekday: 'long' }); } catch (_) { dia = ''; }
        return (dia ? dia.charAt(0).toUpperCase() + dia.slice(1) + ' ' : '') + C.fechaLarga(hoy());
    }

    function pintarPuerta(tipo) {
        const shell = $('seg-shell');
        if (!shell) return;
        let html;
        if (tipo === 'instalar') {
            html = '<div class="seg-empty seg-gate"><div class="seg-empty-ico"><i class="fas fa-database"></i></div>' +
                '<h3>Falta preparar la base de datos</h3>' +
                '<p>El módulo ya está listo en la página, pero Supabase todavía no tiene sus tablas. Abre Supabase → SQL Editor, ' +
                'pega el contenido de <code>db/create_seguimiento.sql</code> y pulsa <b>Run</b>. Es seguro correrlo más de una vez.</p>' +
                '<button type="button" class="seg-btn seg-btn-primary" id="seg-reintentar-acceso"><i class="fas fa-rotate"></i>Ya lo corrí, revisar de nuevo</button></div>';
        } else if (tipo === 'error') {
            html = '<div class="seg-empty seg-gate"><div class="seg-empty-ico" style="color:var(--seg-danger);background:var(--seg-danger-soft)"><i class="fas fa-plug-circle-xmark"></i></div>' +
                '<h3>No se pudo cargar Seguimiento</h3><p>' + esc(state.errorCarga || 'Revisa tu conexión.') + '</p>' +
                '<button type="button" class="seg-btn seg-btn-primary" id="seg-reintentar-acceso"><i class="fas fa-rotate"></i>Reintentar</button></div>';
        } else if (tipo === 'sin_acceso') {
            html = '<div class="seg-empty seg-gate"><div class="seg-empty-ico"><i class="fas fa-user-lock"></i></div>' +
                '<h3>Tu usuario no tiene acceso a Seguimiento</h3>' +
                '<p>Pídeselo a un administrador de Seguimiento: te da de alta en <b>Seguimiento → Acceso</b> con tu área. Después vuelve a entrar.</p>' +
                '<button type="button" class="seg-btn seg-btn-primary" id="seg-reintentar-acceso"><i class="fas fa-rotate"></i>Ya me lo dieron, revisar de nuevo</button></div>';
        } else {
            html = '';
        }
        shell.innerHTML = html;
        $('seg-reintentar-acceso')?.addEventListener('click', () => {
            state.revisado = false; state.cargado = false; state.errorCarga = null;
            entrar();
        });
    }

    /* ==========================================================================
       Acceso
       ========================================================================== */
    function pintarMenu() {
        const link = $('menu-seguimiento');
        if (!link) return;
        const ver = Boolean(state.rol);
        link.style.display = ver ? '' : 'none';
        link.setAttribute('aria-hidden', ver ? 'false' : 'true');
        // Quién entra lo decide Acceso (y la base), no la lista de módulos de Usuarios:
        // si está en Acceso, el menú y la sección se le muestran aunque falte esa casilla.
        if (ver) {
            link.classList.remove('perm-hidden');
            $('seguimiento-section')?.classList.remove('perm-hidden');
            for (let g = link.parentElement; g; g = g.parentElement) if (g.classList && g.classList.contains('si-group')) g.classList.remove('perm-hidden');
        }
        // Los permisos de la plataforma se aplican a su ritmo: si vuelven a esconder el
        // enlace (o su grupo) a alguien que sí está en Acceso, se vuelve a mostrar.
        if (!link.dataset.segVigila && typeof MutationObserver === 'function') {
            link.dataset.segVigila = '1';
            const vigila = new MutationObserver(() => {
                if (!state.rol) return;
                const tapado = link.classList.contains('perm-hidden')
                    || [...document.querySelectorAll('#sidebar-nav .si-group.perm-hidden')].some(g => g.contains(link));
                if (tapado) pintarMenu();
            });
            vigila.observe(link, { attributes: true, attributeFilter: ['class'] });
            for (let g = link.parentElement; g; g = g.parentElement) if (g.classList && g.classList.contains('si-group')) vigila.observe(g, { attributes: true, attributeFilter: ['class'] });
        }
    }

    function revisarAcceso() {
        if (state.revisando) return state.revisando;
        state.revisando = (async () => {
            const c = await sb();
            if (!c) { state.revisado = false; return null; }
            // La sesión real, no lo que haya quedado en sessionStorage.
            let sesion = null;
            try {
                const r = c.auth && typeof c.auth.getSession === 'function' ? await c.auth.getSession() : null;
                sesion = r && r.data && r.data.session;
            } catch (_) { sesion = null; }
            state.errorAcceso = null;
            if (!sesion || !sesion.user) {
                state.sesion = { email: '', nombre: '' };
                state.sinSesion = true;
                state.rol = null; state.revisado = true; pintarMenu();
                return null;
            }
            const meta = sesion.user.user_metadata || {};
            state.sesion = { email: String(sesion.user.email || '').toLowerCase(), nombre: String(meta.full_name || meta.name || '').trim(), uid: sesion.user.id || '' };
            state.sinSesion = false;
            const u = usuario();
            const conocida = 'aifa_seguimiento_con_acceso:' + state.sesion.email;
            try {
                // A quien ya tenía acceso en este equipo se le adelantan las tareas (la base
                // sólo entrega las suyas): al mostrarse el Inicio la barra ya está lista.
                let antes = null;
                try { antes = localStorage.getItem(conocida); } catch (_) { /* nada */ }
                if (antes && !state.cargado && !state.cargando) state.adelanto = { en: Date.now(), datos: pedirBase(c) };
                const { data, error } = await c.rpc('seguimiento_mi_rol');
                if (error) throw error;
                state.rol = data || null;
                state.sinInstalar = false;
                try { if (state.rol) localStorage.setItem(conocida, '1'); else localStorage.removeItem(conocida); } catch (_) { /* nada */ }
            } catch (e) {
                const msg = errTxt(e) + ' ' + String((e && e.code) || '');
                state.sinInstalar = /PGRST202|42883|42P01|does not exist|Could not find the function/i.test(msg);
                // Sin tablas, sólo el dueño ve el módulo, para que sepa qué falta.
                state.rol = state.sinInstalar && u.email === DUENO ? 'instalar' : null;
                if (!state.sinInstalar) {
                    console.warn('[Seguimiento] No se pudo revisar el acceso:', e);
                    state.errorAcceso = errTxt(e);
                }
            }
            await cargarMiArea(c);
            state.revisado = true;
            pintarMenu();
            // Con acceso: cambios en tiempo real y la campanita de avisos.
            if (state.rol && state.rol !== 'instalar') { conectarTiempoReal(); iniciarCampana(); }
            return state.rol;
        })().finally(() => { state.revisando = null; });
        return state.revisando;
    }

    /* El área de quien entra (Seguimiento → Acceso). Si la base todavía no tiene
       las columnas (falta db/seguimiento_alcance_por_area.sql), todo sigue igual. */
    async function cargarMiArea(c) {
        state.area = C.ALCANCE_DIRECCION;
        state.validador = false;
        state.adminValida = true;
        state.suplo = null;
        if (!state.rol || state.rol === 'instalar') return;
        if (state.rol === 'admin') {
            // Un admin ve toda la Dirección; sólo se lee si quitó su casilla «Valida» (db/seguimiento_admin_valida.sql).
            try {
                const { data, error } = await c.from('seguimiento_acceso').select('*').eq('email', state.sesion.email).limit(1);
                if (!error && data && data[0]) state.adminValida = data[0].admin_valida !== false;
            } catch (_) { /* como siempre: valida */ }
            return;
        }
        try {
            // A la par: a quién suplo (db/seguimiento_suplentes.sql). Sin ese script, null: como antes.
            const [{ data, error }, sup] = await Promise.all([
                c.from('seguimiento_acceso').select('*').eq('email', state.sesion.email).limit(1),
                Promise.resolve(c.rpc('seguimiento_mis_suplidos')).catch(e => ({ error: e })),
            ]);
            state.suplo = sup && !sup.error && Array.isArray(sup.data)
                ? sup.data.map(x => String(typeof x === 'string' ? x : (x && x.seguimiento_mis_suplidos) || '').toLowerCase()).filter(Boolean) : null;
            if (!error && data && data[0]) {
                state.area = C.alcanceDeAcceso(data[0]);
                // Casilla «Valida» (db/seguimiento_validadores.sql).
                state.validador = data[0].puede_validar === true;
            }
        } catch (_) { /* sin área: toda la Dirección */ }
    }

    function olvidarSesion() {
        state.area = C.ALCANCE_DIRECCION; state.directorio = null;
        state.rol = null; state.revisado = false; state.cargado = false; state.tareas = []; state.nComent = new Map();
        state.sesion = { email: '', nombre: '' };
        desconectarTiempoReal();
        apagarCampana();
        state.personas = []; state.personasCargadas = false;
        // La junta es de quien la abrió: no pasa a la siguiente cuenta.
        if (junta) { junta.cerrar(); junta = null; }
        cerrarDrawer(true);
        pintarMenu();
        if ($('seg-shell')) $('seg-shell').innerHTML = '';
        mando.clave = null; mando.area = undefined; mando.alcance = null; mando.alcanceBase = null; mando.cargadoEn = 0; mando.abierto = false;
        mando.areaConfirmada = false; state.adelanto = null;
        const panel = $('seg-mando');
        if (panel) { panel.hidden = true; panel.innerHTML = ''; }
        pintarInsignia(0);
    }

    async function entrar() {
        asegurarPortal();
        if (!state.revisado) await revisarAcceso();
        if (!seccionActiva()) return;
        if (!state.rol) {
            if (state.errorAcceso) { state.errorCarga = state.errorAcceso; pintarPuerta('error'); return; }
            salirDeSeccion();
            return;
        }
        if (state.rol === 'instalar') { pintarPuerta('instalar'); return; }
        if (!$('seg-body')) pintarEsqueleto();
        const acc = $('seg-btn-acceso');
        if (acc) acc.hidden = !esAdmin();
        const his = $('seg-btn-historial');
        if (his) his.hidden = !esAdmin();
        const nueva = $('seg-btn-nueva');
        if (nueva) nueva.hidden = !puedeEditar();
        const tuto = $('seg-btn-tutorial');
        if (tuto) tuto.hidden = !puedeEditar() || !window.SeguimientoTutorial;
        if (!state.cargado) {
            pintarCargando();
            const ok = await cargar();
            if (!ok) { pintarPuerta('error'); return; }
            cargarPersonas();
        }
        renderTodo();
        pintarBotonAvisos();
        pintarEnVivo();
        abrirTareaPendiente();
        abrirHoyPendiente();
        if (state.abrirAvisos) {
            state.abrirAvisos = false;
            setTimeout(() => { const b = $('seg-btn-avisos'); if (b && !b.hidden) menuAvisos(b); }, 300);
        } else if (state.conEntrega && obtenerExtra()) extra.invitar().catch(() => {});
    }

    /* Sin acceso no hay nada que mostrar: se regresa a la sección de inicio
       de la persona, como si el módulo no existiera. Sin sesión no se mueve
       nada, porque ahí manda la pantalla de inicio de sesión. */
    function salirDeSeccion() {
        const shell = $('seg-shell');
        if (shell) shell.innerHTML = '';
        if (state.sinSesion) return;
        if (typeof window.showSection !== 'function') { pintarPuerta('sin_acceso'); return; }
        let destino = 'operaciones-totales';
        try { if (typeof window.getDefaultAllowedSection === 'function') destino = window.getDefaultAllowedSection() || destino; } catch (_) { /* nada */ }
        if (destino !== 'seguimiento') window.showSection(destino);
        else pintarPuerta('sin_acceso');      // es su único módulo: que sepa por qué no ve nada
    }

    function pintarCargando() {
        const body = $('seg-body');
        if (body) body.innerHTML = '<div class="seg-skel"></div><div class="seg-skel"></div><div class="seg-skel"></div><div class="seg-skel" style="opacity:.6"></div>';
    }

    /* ==========================================================================
       Datos
       ========================================================================== */
    /* Al abrir no se traen las tareas cerradas de hace más de un año (con el
       uso, serían la mayor parte): se piden al ver las cerradas o al descargar
       un resumen de un periodo más viejo. */
    const DIAS_HISTORIAL = 400;
    const corteHistorial = () => C.sumarDias(hoy(), -DIAS_HISTORIAL);
    function consultaTareas(c) {
        let q = c.from('seguimiento_tareas').select('*');
        if (!state.historialCompleto && typeof q.or === 'function') {
            q = q.or('estatus.not.in.(completada,cancelada),actualizado_en.gte.' + corteHistorial());
        } else {
            state.historialCompleto = true;   // (sin filtro, ya viene todo)
        }
        return q.order('fecha_limite', { ascending: true, nullsFirst: false }).limit(5000);
    }
    /** Trae las cerradas de hace más de un año, si todavía no están. */
    let historialPromesa = null;
    function asegurarHistorial() {
        if (state.historialCompleto) return Promise.resolve(true);
        if (historialPromesa) return historialPromesa;
        historialPromesa = (async () => {
            const c = await sb();
            const { data, error } = await c.from('seguimiento_tareas').select('*')
                .in('estatus', ['completada', 'cancelada']).lt('actualizado_en', corteHistorial()).limit(20000);
            if (error) { toast('No se pudieron traer las tareas más viejas: ' + errTxt(error), 'error'); return false; }
            const ya = new Set(state.tareas.map(t => t.id));
            (data || []).filter(x => !ya.has(x.id) && enMiArea(x.subdireccion, x.gerencia)).forEach(x => state.tareas.push(alCargo(x)));
            state.historialCompleto = true;
            renderPronto();
            return true;
        })().finally(() => { historialPromesa = null; });
        return historialPromesa;
    }

    /* Mis nombres: además del mío, el de las tareas donde quedé asignado con mi
       cuenta (db/seguimiento_mejoras.sql), aunque ahí se haya escrito distinto. */
    function misNombres() {
        const yo = usuario().email;
        const base = (state.misosBase || state.mios || []).slice();
        state.misosBase = base;
        if (!yo) { state.mios = base; return; }
        const extra = new Set(base);
        state.tareas.forEach(t => todosResp(t).forEach(x => { if (String(x.responsable_email || '').toLowerCase() === yo) extra.add(normal(personaDe(x))); }));
        state.mios = [...extra];
    }

    const llamarCon = c => (f, args) => Promise.resolve().then(() => c.rpc(f, args)).catch(e => ({ error: e }));
    // Lo instalado se pregunta en una sola llamada (db/seguimiento_mejoras.sql) y el
    // número de comentarios lo cuenta la base; sin ese script, como antes.
    function pedirBase(c) {
        const llamar = llamarCon(c);
        return Promise.all([
            Promise.resolve(consultaTareas(c)).catch(e => ({ error: e })), llamar('seguimiento_n_comentarios'), llamar('seguimiento_capacidades'),
        ]);
    }

    function cargar() {
        if (state.cargando) return state.cargando;
        state.cargando = (async () => {
            const c = await sb();
            if (!c) throw new Error('Supabase no está disponible.');
            const llamar = llamarCon(c);
            const ad = state.adelanto;
            state.adelanto = null;
            let base = ad && Date.now() - ad.en < 15000 ? await ad.datos : null;
            if (!base || base[0].error) base = await pedirBase(c);
            const [t, cmBase, capR] = base;
            if (t.error) throw t.error;
            const cap = capR && !capR.error && capR.data && typeof capR.data === 'object' && capR.data.columnas ? capR.data : null;
            const cm = cmBase && !cmBase.error && Array.isArray(cmBase.data) ? cmBase
                : await c.from('seguimiento_comentarios').select('tarea_id').limit(50000);
            const columna = col => (cap ? Promise.resolve(cap.columnas[col] ? {} : { error: { message: 'no existe' } }) : c.from('seguimiento_tareas').select(col).limit(1));
            const [val, esp, car, cor, nta, ent, inc, mail, rep, cad] = await Promise.all([
                columna('entregada_en'),        // db/seguimiento_validacion.sql
                columna('clase'),               // db/seguimiento_diarias.sql
                columna('responsable_nombre'),  // db/seguimiento_cargos.sql (tareas al cargo)
                columna('corresponsables'),     // varios responsables por tarea (mismo script)
                columna('responsable_nota'),    // la nota para el responsable principal
                columna('entrega_nota'),        // entrega con nota y aviso (db/seguimiento_entregas_push.sql)
                columna('incompleta_nota'),     // estatus Incompleta (db/seguimiento_incompleta.sql)
                columna('responsable_email'),   // cada responsable con su cuenta (db/seguimiento_mejoras.sql)
                // Cada quien entrega su subtarea (db/seguimiento_entrega_subtareas.sql).
                cap ? Promise.resolve({ data: cap.reparto }) : llamar('seguimiento_mi_reparto'),
                columna('cadena'),              // validación por niveles (db/seguimiento_cadena.sql)
            ]);
            state.conCadena = Boolean(cad && !cad.error);
            state.conValidacion = Boolean(val && !val.error);
            state.conDiarias = Boolean(esp && !esp.error);
            state.conCargo = Boolean(car && !car.error);
            state.conCorresp = Boolean(cor && !cor.error);
            state.conNota = Boolean(nta && !nta.error);
            state.conEntrega = Boolean(ent && !ent.error);
            state.conIncompleta = state.conValidacion && Boolean(inc && !inc.error);
            state.conMejoras = Boolean(mail && !mail.error);
            // Prórrogas, menciones, plantillas y traspaso (db/seguimiento_avisos_prorroga.sql).
            state.conPlazo = Boolean(cap && cap.columnas.prorroga && obtenerExtra());
            const rd = rep && !rep.error && rep.data && typeof rep.data === 'object' && Array.isArray(rep.data.con_cuenta) ? rep.data : null;
            state.conEntregaSub = Boolean(rd);
            state.mios = rd ? (rd.mios || []).map(normal) : [];
            state.misosBase = state.mios.slice();
            state.conCuenta = rd ? new Set(rd.con_cuenta.map(normal)) : null;
            if (!state.conDiarias) state.espacio = 'agenda';
            state.tareas = (t.data || []).filter(x => enMiArea(x.subdireccion, x.gerencia));
            state.tareas.forEach(alCargo);
            misNombres();
            state.nComent = new Map();
            (cm.data || []).forEach(r => state.nComent.set(r.tarea_id, (state.nComent.get(r.tarea_id) || 0) + (r.n != null ? Number(r.n) || 0 : 1)));
            state.cargado = true;
            if (state.filtros.verCerradas && !state.historialCompleto) setTimeout(asegurarHistorial, 0);
            // Quien crea tareas: el mapa del organigrama listo de antemano (subdirector automático y cadena).
            if (puedeEditar() && !state.mapaPreparado) {
                state.mapaPreparado = true;
                const listo = () => { try { prepararSubdirectores(); } catch (_) { /* no estorba */ } };
                if (window.requestIdleCallback) window.requestIdleCallback(listo, { timeout: 4000 }); else setTimeout(listo, 1500);
            }
            state.errorCarga = null;
            return true;
        })().catch(e => {
            console.error('[Seguimiento] Error al cargar:', e);
            state.errorCarga = errTxt(e);
            return false;
        }).finally(() => { state.cargando = null; });
        return state.cargando;
    }

    /* Responsables sugeridos: primero los usuarios dados de alta en la
       plataforma (seguimiento_responsables, con su área), completados con su
       puesto y teléfono de Colaboradores; luego el resto de Colaboradores y
       quien ya tenga tareas. */
    const nombreDeUsuario = email => String(email || '').split('@')[0].split(/[._-]+/).filter(Boolean)
        .map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    const datosColaborador = r => (r ? {
        num: r['No. Empleado'] != null ? String(r['No. Empleado']) : null,
        tel: String(r['No. telefónico'] || '').trim(),
        puesto: String(r['Puesto'] || '').trim(),
    } : {});

    async function cuentasResponsables(c) {
        const limpiar = filas => (filas || []).map(x => ({
            email: String(x.email || '').trim().toLowerCase(), nombre: String(x.nombre || x.full_name || '').trim(),
            sd: x.subdireccion || '', ger: x.gerencia || '', cargo: String(x.cargo || '').trim(),
        })).filter(x => x.email.includes('@'));
        try {
            const r = await c.rpc('seguimiento_responsables');
            if (!r.error && Array.isArray(r.data)) return limpiar(r.data);
        } catch (_) { /* aún no se corre db/seguimiento_responsables.sql */ }
        // Sin la función nueva: un admin todavía puede leer las cuentas.
        if (esAdmin()) {
            try {
                const r = await c.rpc('seguimiento_cuentas');
                if (!r.error && Array.isArray(r.data)) return limpiar(r.data);
            } catch (_) { /* nada */ }
        }
        return [];
    }

    function cargarPersonas() {
        if (state.personasCargadas) return state.personasPromesa || Promise.resolve();
        state.personasCargadas = true;
        state.personasPromesa = (async () => {
            const mapa = new Map();
            const porNombre1 = new Map();
            // Cada cuenta es una persona aunque dos se llamen igual; lo demás se junta por nombre.
            const agregar = (nombre, extra) => {
                const n = String(nombre || '').trim().replace(/\s+/g, ' ');
                if (!n || /^vacante/i.test(n)) return;
                const kn = C.normalizar(n);
                const k = extra && extra.cuenta && extra.email ? 'cta:' + extra.email : (porNombre1.get(kn) || 'n:' + kn);
                if (!porNombre1.has(kn)) porNombre1.set(kn, k);
                if (!mapa.has(k)) { mapa.set(k, Object.assign({ nombre: n, num: null, tel: '', puesto: '', cargo: '' }, extra || {})); return; }
                const p = mapa.get(k);
                Object.keys(extra || {}).forEach(x => { if (!p[x] && extra[x]) p[x] = extra[x]; });
            };
            let cuentas = [];
            let dir = [];
            try {
                const c = await sb();
                [cuentas, dir] = await Promise.all([cuentasResponsables(c), cargarDirectorio()]);
            } catch (e) {
                console.info('[Seguimiento] Sin lista para sugerir responsables:', errTxt(e));
            }
            const activos = (dir || []).filter(r => !/baja/i.test(String(r['Estatus'] || '')));
            const yaUsados = new Set();
            cuentas.forEach(cta => {
                const col = C.colaboradorDeCuenta(cta, activos);
                if (col) yaUsados.add(col);
                const nombre = cta.nombre || (col && String(col['Nombre'] || '').trim()) || nombreDeUsuario(cta.email);
                agregar(nombre, Object.assign({ email: cta.email, cuenta: true, sd: cta.sd, ger: cta.ger, cargo: cta.cargo }, datosColaborador(col)));
            });
            activos.forEach(r => { if (!yaUsados.has(r)) agregar(r['Nombre'], datosColaborador(r)); });
            // Quien ya tiene tareas: con cargo, la persona es responsable_nombre.
            state.tareas.forEach(t => todosResp(t).forEach(x => agregar(personaDe(x), Object.assign({ tel: x.responsable_tel || '' }, x.responsable_nombre ? { cargo: x.responsable } : {}))));
            state.personas = [...mapa.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
            // Quien tiene cargo: sus tareas asignadas por nombre se ven con el cargo.
            const porNombre = new Map();
            cuentas.forEach(cta => { if (cta.cargo && cta.nombre) porNombre.set(C.normalizar(cta.nombre), cta.cargo); });
            state.personas.forEach(p => { if (p.cuenta && p.cargo) porNombre.set(C.normalizar(p.nombre), p.cargo); });
            state.cargoPorNombre = porNombre;
            const sinCargo = () => state.tareas.reduce((n, t) => n + todosResp(t).filter(x => !x.responsable_nombre).length, 0);
            const antes = sinCargo();
            state.tareas.forEach(alCargo);
            if (sinCargo() !== antes) renderPronto();
        })().finally(() => { state.personasPromesa = null; });
        return state.personasPromesa;
    }

    /* ---------- Escritura ---------- */
    const TEXTOS_NULOS = ['descripcion', 'gerencia', 'responsable', 'responsable_tel', 'referencia', 'responsable_num', 'responsable_nombre', 'responsable_nota', 'entrega_nota', 'incompleta_nota', 'detenida_motivo'];
    function limpiarFila(datos) {
        const f = Object.assign({}, datos);
        // Sin db/seguimiento_cargos.sql la columna no existe: no se manda.
        if (!state.conCargo) delete f.responsable_nombre;
        if (!state.conNota) delete f.responsable_nota;
        if (!state.conEntrega) delete f.entrega_nota;
        if (!state.conIncompleta) { delete f.incompleta_nota; delete f.incompleta_por; }
        // La cadena la revisa la base (db/seguimiento_cadena.sql); sin ese script no se manda.
        if (!state.conCadena) { delete f.cadena; delete f.cadena_paso; }
        delete f.cadena_paso;
        // Estos los lleva la base (db/seguimiento_avisos_prorroga.sql): nunca se mandan.
        ['detenida_por', 'detenida_en', 'limite_original', 'limite_movida', 'prorroga'].forEach(k => { delete f[k]; });
        if (!state.conPlazo) delete f.detenida_motivo;
        if (!state.conMejoras) delete f.responsable_email;
        else if ('responsable_email' in f) f.responsable_email = String(f.responsable_email || '').trim().toLowerCase() || null;
        // Sin la columna «corresponsables» tampoco se mandan los demás responsables.
        if (!state.conCorresp) delete f.corresponsables;
        else if ('corresponsables' in f) {
            const corto = (v, n) => (String(v == null ? '' : v).trim().slice(0, n) || null);
            f.corresponsables = (Array.isArray(f.corresponsables) ? f.corresponsables : []).slice(0, MAX_OTROS)
                .map(x => Object.assign({ responsable: corto(x && x.responsable, C.LIMITES.responsable), responsable_nombre: corto(x && x.responsable_nombre, C.LIMITES.responsable),
                    responsable_tel: corto(x && x.responsable_tel, C.LIMITES.telefono), responsable_num: corto(x && x.responsable_num, 40),
                    responsable_nota: corto(x && x.responsable_nota, C.LIMITES.nota) },
                    state.conMejoras && x && x.responsable_email ? { responsable_email: String(x.responsable_email).trim().toLowerCase() } : {}))
                .filter(x => x.responsable);
        }
        TEXTOS_NULOS.forEach(k => { if (k in f) { const v = String(f[k] == null ? '' : f[k]).trim(); f[k] = v || null; } });
        ['fecha_inicio', 'fecha_limite'].forEach(k => { if (k in f && !f[k]) f[k] = null; });
        if ('titulo' in f) f.titulo = String(f.titulo || '').trim();
        // Lo mismo que limita la base: nada desmedido llega a guardarse.
        const largos = { titulo: C.LIMITES.titulo, descripcion: C.LIMITES.descripcion, referencia: C.LIMITES.referencia,
            responsable: C.LIMITES.responsable, responsable_nombre: C.LIMITES.responsable, gerencia: C.LIMITES.gerencia, responsable_tel: C.LIMITES.telefono,
            responsable_nota: C.LIMITES.nota, entrega_nota: 1000, incompleta_nota: 2000, detenida_motivo: 500 };
        Object.keys(largos).forEach(k => { if (typeof f[k] === 'string' && f[k].length > largos[k]) f[k] = f[k].slice(0, largos[k]); });
        if (Array.isArray(f.etiquetas)) f.etiquetas = f.etiquetas.slice(0, 12).map(e => String(e).slice(0, 40));
        if (!state.conDiarias) delete f.clase;
        else if ('clase' in f) f.clase = f.clase === 'diaria' ? 'diaria' : 'agenda';
        if ('aviso_dias' in f) f.aviso_dias = Math.max(0, Math.min(365, parseInt(f.aviso_dias, 10) || 0));
        return f;
    }

    /** El error de la base, dicho de forma que se sepa qué hacer. */
    function mensajeError(e) {
        const m = errTxt(e) + ' ' + String((e && e.code) || '');
        if (/recurrencia_meses|seguimiento_tareas_recurr/i.test(m)) {
            return 'para repetir con un tiempo personalizado falta correr db/seguimiento_recurrencia_personalizada.sql en Supabase.';
        }
        if (/limites_chk|largo_chk/i.test(m)) return 'excede un límite de la base (texto muy largo, demasiadas subtareas o archivos).';
        if (/ya fue validada/i.test(m)) return 'esta tarea ya fue validada: sólo el Director o quien valida puede reabrirla.';
        if (/row-level security|42501/i.test(m) && areaRestringida()) return 'sólo puedes trabajar tareas de tu área (' + C.nombreAlcanceArea(state.area) + ').';
        return errTxt(e);
    }

    /* ---------- Que no se dupliquen las tareas ----------
       Cada tarea nueva se compara con las abiertas antes de guardarse. Se leen
       de la base en ese momento (no sólo de lo que hay en pantalla) para que
       cuente también lo que otra persona acaba de crear. Una igual en la misma
       subdirección no se crea; una parecida, o igual en otra subdirección, se
       avisa y se puede crear de todos modos. */
    let resolverDuplicado = null;

    async function tareasParaComparar() {
        try {
            const c = await sb();
            const { data, error } = await c.from('seguimiento_tareas').select('id, folio, titulo, subdireccion, estatus, fecha_limite, responsable');
            if (error || !Array.isArray(data)) return state.tareas;
            const vistas = new Set(data.map(t => t.id));
            return data.concat(state.tareas.filter(t => !vistas.has(t.id)));
        } catch (_) {
            return state.tareas;
        }
    }

    function htmlCandidata(c) {
        const t = c.tarea;
        const est = C.EST[t.estatus] || C.ESTATUS[0];
        const sd = C.SUBDIR[t.subdireccion];
        return '<button type="button" class="seg-dup-item" data-dup="abrir" data-dup-id="' + esc(t.id) + '">' +
            '<span class="seg-dup-folio">' + esc(C.folio(t)) + '</span>' +
            '<span class="seg-dup-txt"><b>' + esc(t.titulo) + '</b><small>' + esc(est.nombre) +
                (sd ? ' · ' + esc(sd.corto) : '') + (t.fecha_limite ? ' · vence ' + esc(C.fechaCorta(t.fecha_limite)) : '') +
                (t.responsable ? ' · ' + esc(t.responsable) : '') + '</small></span>' +
            '<span class="seg-dup-tipo is-' + c.tipo + '">' + (c.tipo === 'igual' ? 'Igual' : 'Parecida') + '</span>' +
            '<i class="fas fa-arrow-up-right-from-square"></i></button>';
    }

    /** Pregunta qué hacer con las posibles duplicadas: 'abrir:<id>', 'crear' o 'cancelar'. */
    function preguntarDuplicado(candidatas) {
        const bloquea = C.bloqueaDuplicado(candidatas);
        const m = $('seg-modal');
        if (!m) return Promise.resolve(bloquea ? 'cancelar' : 'crear');
        if (resolverDuplicado) terminarDuplicado('cancelar');
        m.hidden = false;
        m.innerHTML = '<div class="seg-modal-box seg-dup-box" role="dialog" aria-modal="true" aria-labelledby="seg-dup-t">' +
            '<div class="seg-modal-head"><i class="fas fa-clone" style="color:' + (bloquea ? 'var(--seg-danger)' : '#d97706') + '"></i>' +
            '<h3 id="seg-dup-t">' + (bloquea ? 'Esta tarea ya existe' : 'Puede que esta tarea ya exista') + '</h3>' +
            '<button type="button" class="seg-icon-btn" data-m="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<div class="seg-modal-body"><p class="seg-dup-p">' + (bloquea
                ? 'Hay una tarea abierta con el mismo nombre en la misma subdirección. Para no duplicarla, ábrela y dale seguimiento ahí. Si de verdad es otra, cámbiale el nombre para distinguirla.'
                : 'Encontramos tareas abiertas con un nombre igual o muy parecido. Revisa si es la misma antes de crear otra.') + '</p>' +
            '<div class="seg-dup-lista">' + candidatas.map(htmlCandidata).join('') + '</div></div>' +
            '<div class="seg-dup-foot">' +
              '<button type="button" class="seg-btn" data-dup="cancelar">' + (bloquea ? 'Cambiar el nombre' : 'Cancelar') + '</button>' +
              (bloquea ? '' : '<button type="button" class="seg-btn seg-btn-primary" data-dup="crear"><i class="fas fa-plus"></i>Es otra, crearla</button>') +
            '</div></div>';
        setTimeout(() => m.querySelector('[data-dup="abrir"]')?.focus(), 30);
        return new Promise(res => { resolverDuplicado = res; });
    }

    function terminarDuplicado(decision) {
        const r = resolverDuplicado;
        resolverDuplicado = null;
        const m = $('seg-modal');
        if (m) { m.hidden = true; m.innerHTML = ''; }
        if (r) r(decision);
    }

    /** true si se puede crear; si no, ya avisó o abrió la existente. */
    async function revisarDuplicado(datos) {
        const candidatas = C.posiblesDuplicadas(datos, await tareasParaComparar());
        if (!candidatas.length) return true;
        const decision = await preguntarDuplicado(candidatas);
        if (decision === 'crear' && !C.bloqueaDuplicado(candidatas)) return true;
        if (decision && decision.startsWith('abrir:')) {
            const id = decision.slice(6);
            if (buscar(id)) abrirTarea(id); else toast('La tarea existe, pero no está en tu vista actual (revisa los filtros).', 'info');
        }
        return false;
    }

    /** Aviso en vivo mientras se escribe el nombre de una tarea nueva. */
    function pintarDuplicadoEnVivo() {
        const dr = state.dr;
        const el = $('seg-dr-dup');
        if (!dr || dr.modo !== 'crear' || !el) return;
        const candidatas = C.posiblesDuplicadas(dr.t, state.tareas);
        if (!candidatas.length) { el.hidden = true; el.innerHTML = ''; return; }
        const bloquea = C.bloqueaDuplicado(candidatas);
        el.hidden = false;
        el.className = 'seg-dr-dup' + (bloquea ? ' is-bloquea' : '');
        el.innerHTML = '<div class="seg-dr-dup-h"><i class="fas fa-clone"></i>' +
            (bloquea ? 'Ya existe una tarea abierta con este nombre en esta subdirección' : plural(candidatas.length, 'tarea abierta se parece', 'tareas abiertas se parecen') + ' a esta') + '</div>' +
            candidatas.slice(0, 3).map(htmlCandidata).join('');
    }

    async function crearEnBase(datos, opts) {
        const o = opts || {};
        if (!puedeEditar()) { toast('Tu acceso a Seguimiento es de solo consulta.', 'error'); return null; }
        if (!enMiArea(datos.subdireccion, datos.gerencia)) { toast(fueraDeArea(), 'error'); return null; }
        if (requiereValidar() && datos.estatus === 'completada') datos = Object.assign({}, datos, { estatus: 'por_validar', entregada_por: usuario().nombre });
        // La siguiente de una renovación lleva el mismo nombre a propósito: la anterior ya se cerró.
        if (!o.origen && !(await revisarDuplicado(datos))) return null;
        const u = usuario();
        const fila = limpiarFila(Object.assign({}, datos, { creado_por: u.nombre, creado_por_email: u.email, actualizado_por: u.nombre }));
        delete fila.id; delete fila.folio; delete fila.folio_area;   // los pone la base
        const c = await sb();
        const { data, error } = await c.from('seguimiento_tareas').insert(fila).select().single();
        if (error) { toast('No se pudo crear la tarea: ' + mensajeError(error), 'error'); return null; }
        if (!buscar(data.id)) state.tareas.push(alCargo(data));
        bitacora(data.id, 'creo', o.origen ? { origen: C.folio(o.origen) } : {});
        renderPronto();
        return data;
    }

    async function actualizar(id, patchIn, opts) {
        const o = opts || {};
        const t = buscar(id);
        if (!t) return false;
        if (!puedeEditar()) { toast('Tu acceso a Seguimiento es de solo consulta.', 'error'); return false; }
        // Quien no valida entrega: antes, la ventana de entrega (qué se hizo y la evidencia).
        // (Las Diarias, del día a día, se entregan directo: sin ventana ni aviso.)
        if (requiereValidar() && !o.entrega && ['completada', 'por_validar'].includes(patchIn.estatus)
            && !['completada', 'por_validar'].includes(t.estatus) && C.claseDe(t) !== 'diaria') {
            return abrirEntrega(t, patchIn);
        }
        if ('fecha_limite' in patchIn && (patchIn.fecha_limite || null) !== (t.fecha_limite || null) && !puedeCambiarLimite(t)) {
            const pide = puedePedirTiempo(t);
            toast(NO_LIMITE, 'error', pide ? { texto: 'Pedir más tiempo', fn: () => extra.pedir(t, patchIn.fecha_limite) } : null);
            pintarDrawerSi(id, true);
            return false;
        }
        // «Incompleta» siempre pasa por su ventana: el comentario y el aviso al responsable.
        if (patchIn.estatus === 'incompleta' && !o.incompleta) return marcarIncompleta(t);
        // «Detenida» también: qué la detiene, para avisarle a quien la puede destrabar.
        if (patchIn.estatus === 'detenida' && !o.detenida && state.conPlazo && C.claseDe(t) !== 'diaria') return detenerTarea(t);
        if (state.conValidacion && patchIn.estatus && patchIn.estatus !== t.estatus) {
            if (!puedeValidar() && t.estatus === 'completada') {
                toast('Esta tarea ya fue validada: sólo el Director o quien valida puede reabrirla.', 'error');
                pintarDrawerSi(id, true);
                return false;
            }
            patchIn = Object.assign({}, patchIn);
            // Lo suyo, quien no valida lo entrega (un admin que ya no valida, también; lo que otros
            // entregaron, si lo abre, sí lo valida).
            if (patchIn.estatus === 'completada' && (!puedeValidar() || (requiereValidar() && t.estatus !== 'por_validar'))) patchIn.estatus = 'por_validar';
            if (patchIn.estatus === 'por_validar') patchIn.entregada_por = usuario().nombre;
            if (patchIn.estatus === 'completada') patchIn.validada_por = usuario().nombre;
            // Al entregarla, su cadena de validación por niveles (la base la revisa y decide).
            if (['por_validar', 'completada'].includes(patchIn.estatus) && !['por_validar', 'completada'].includes(t.estatus)
                && state.conCadena && (!esAdmin() || state.adminValida === false) && C.claseDe(t) !== 'diaria') {
                const cad = await cadenaPara(t);
                if (cad) patchIn.cadena = cad;
            }
        }
        if (('subdireccion' in patchIn || 'gerencia' in patchIn) && !enMiArea('subdireccion' in patchIn ? patchIn.subdireccion : t.subdireccion, 'gerencia' in patchIn ? patchIn.gerencia : t.gerencia)) {
            toast(fueraDeArea(), 'error'); pintarDrawerSi(id, true); return false;
        }
        const patch = limpiarFila(patchIn);
        // La base exige inicio <= límite: si el límite se adelanta, el inicio lo sigue.
        const limite = 'fecha_limite' in patch ? patch.fecha_limite : t.fecha_limite;
        const inicio = 'fecha_inicio' in patch ? patch.fecha_inicio : t.fecha_inicio;
        if (limite && inicio && inicio > limite) {
            if ('fecha_inicio' in patch) { toast('El inicio no puede ser después de la fecha límite.', 'error'); pintarDrawerSi(id, true); return false; }
            patch.fecha_inicio = limite;
        }
        if ('titulo' in patch && !patch.titulo) { pintarDrawerSi(id, true); return false; }
        const antes = {};
        Object.keys(patch).forEach(k => { antes[k] = t[k]; });
        Object.assign(t, patch);
        renderPronto();
        if (!o.sinPintar) pintarDrawerSi(id);
        indicador('guardando');
        const c = await sb();
        const { data, error } = await c.from('seguimiento_tareas')
            .update(Object.assign({}, patch, { actualizado_por: usuario().nombre }))
            .eq('id', id).select().maybeSingle();
        if (error || !data) {
            Object.assign(t, antes);
            renderPronto();
            pintarDrawerSi(id, true);
            indicador('error');
            toast(error ? 'No se guardó: ' + mensajeError(error) : 'No se guardó: la base no aceptó el cambio (revisa tu acceso).', 'error');
            return false;
        }
        Object.assign(t, data);
        alCargo(t);
        indicador('ok');
        // Lo que dice la base manda (la regla de validación puede cambiar el estatus).
        const cambioEstatus = 'estatus' in patch && t.estatus !== antes.estatus;
        const entrego = cambioEstatus && t.estatus === 'por_validar';
        const valido = cambioEstatus && t.estatus === 'completada' && antes.estatus === 'por_validar';
        let cs = C.cambios(antes, patch).filter(x => !['entregada_por', 'validada_por', 'incompleta_nota', 'incompleta_por', 'cadena', 'cadena_paso'].includes(x.campo));
        if (entrego || valido) cs = cs.filter(x => x.campo !== 'estatus');
        if (o.bitacora !== false) {
            if (cs.length) bitacora(id, 'cambio', { cambios: cs });
            if (entrego) bitacora(id, 'entrego', {});
            if (valido) bitacora(id, 'valido', {});
        }
        if (antes.estatus === 'completada' && cambioEstatus && C.ABIERTOS.includes(t.estatus)) {
            await quitarSiguienteSiSobra(t);
        }
        const previo = antes.estatus;
        if (cambioEstatus && t.estatus === 'completada') {
            const sig = await programarSiguiente(t);
            if (!sig && !o.silencioso) {
                toast('«' + recortar(t.titulo, 48) + '» ' + (valido ? 'validada: queda como terminada.' : 'completada.'), 'ok', { texto: 'Deshacer', fn: () => actualizar(id, { estatus: previo }) });
            }
        }
        // Una rutina no espera al visto bueno: la de mañana queda lista al entregar la de hoy.
        const sigRutina = entrego && C.diasRecurrencia(t) ? await programarSiguiente(t, { silencioso: true }) : null;
        if (entrego && !o.silencioso) {
            const primero = pasoActual(t);
            toast('«' + recortar(t.titulo, 48) + '» entregada. Queda «Por validar» hasta que ' +
                (primero ? 'la validen por niveles. Primero: ' + (primero.nombre || primero.area) + ' (' + (NIVEL_CADENA[primero.nivel] || 'Área') + '); ya se le avisó.'
                    : state.conEntrega ? 'quien valida la revise; ya se le avisó.' : 'el Director la revise.') +
                (sigRutina ? ' La siguiente quedó para el ' + C.fechaLarga(sigRutina.fecha_limite) + '.' : ''), 'ok', { texto: 'Deshacer', fn: () => actualizar(id, { estatus: previo }) });
        }
        renderPronto();
        if (!o.sinPintar) pintarDrawerSi(id);
        return true;
    }

    /* ---------- Confirmaciones propias del módulo ----------
       En lugar del cuadro gris del navegador: dice qué se va a hacer, sobre qué,
       qué se pierde y, cuando la hay, ofrece la salida menos drástica.
       Devuelve una promesa: 'si', 'alterno' o false. El foco arranca en
       «Cancelar» para que un Enter distraído no borre nada. */
    let resolverConfirmar = null;

    function confirmar(o) {
        const el = $('seg-confirm');
        if (!el) return Promise.resolve(window.confirm(o.titulo + (o.textoPlano ? '\n\n' + o.textoPlano : '')) ? 'si' : false);
        if (resolverConfirmar) cerrarConfirmar(false);
        const tono = o.tono || 'aviso';
        const icono = o.icono || (tono === 'peligro' ? 'trash-can' : 'circle-question');
        el.hidden = false;
        el.innerHTML = '<div class="seg-confirm-box is-' + tono + '" role="alertdialog" aria-modal="true" aria-labelledby="seg-cf-t"' + (o.texto ? ' aria-describedby="seg-cf-d"' : '') + '>' +
            '<div class="seg-confirm-ico"><i class="fas fa-' + icono + '"></i></div>' +
            '<h3 id="seg-cf-t">' + esc(o.titulo) + '</h3>' +
            (o.texto ? '<p class="seg-confirm-txt" id="seg-cf-d">' + o.texto + '</p>' : '') +
            (o.tarjeta || '') +
            (o.lista && o.lista.length
                ? '<div class="seg-confirm-lista-h">' + esc(o.listaTitulo || 'Se borra también') + '</div><ul class="seg-confirm-lista">' +
                    o.lista.map(i => '<li><i class="fas fa-' + i.ico + '"></i><span>' + i.txt + '</span></li>').join('') + '</ul>'
                : '') +
            (o.alterno
                ? '<div class="seg-confirm-alt"><i class="fas fa-lightbulb"></i><div><b>' + esc(o.alterno.titulo) + '</b><small>' + esc(o.alterno.texto) + '</small></div>' +
                    '<button type="button" class="seg-btn seg-btn-sm" data-cf="alterno"><i class="fas fa-' + (o.alterno.icono || 'ban') + '"></i>' + esc(o.alterno.boton) + '</button></div>'
                : '') +
            (o.nota ? '<div class="seg-confirm-nota"><i class="fas fa-triangle-exclamation"></i>' + esc(o.nota) + '</div>' : '') +
            (o.campo ? '<textarea class="seg-confirm-campo" id="seg-cf-campo" maxlength="' + (o.campo.max || 2000) + '" rows="3" placeholder="' + esc(o.campo.placeholder || '') + '"' +
                (o.campo.requerido ? ' data-requerido="1"' : '') + ' aria-label="' + esc(o.campo.etiqueta || 'Observaciones') + '">' + esc(o.campo.valor || '') + '</textarea>' : '') +
            '<div class="seg-confirm-foot">' +
              (o.soloAceptar ? '' : '<button type="button" class="seg-btn" data-cf="no">' + esc(o.cancelar || 'Cancelar') + '</button>') +
              '<button type="button" class="seg-btn ' + (tono === 'peligro' ? 'seg-cf-peligro' : 'seg-btn-primary') + '" data-cf="si"><i class="fas fa-' + (o.iconoAceptar || icono) + '"></i>' + esc(o.aceptar || 'Aceptar') + '</button>' +
            '</div></div>';
        setTimeout(() => (el.querySelector('#seg-cf-campo') || el.querySelector('[data-cf="no"]') || el.querySelector('[data-cf="si"]'))?.focus(), 30);
        return new Promise(res => { resolverConfirmar = res; });
    }
    // Lo que se escribió en el campo del último diálogo (o.campo).
    let ultimoCampo = '';
    let ultimosArchivos = [];

    function cerrarConfirmar(valor) {
        const r = resolverConfirmar;
        resolverConfirmar = null;
        ultimoCampo = $('seg-cf-campo') ? $('seg-cf-campo').value : '';
        ultimosArchivos = $('seg-cf-arch') ? Array.from($('seg-cf-arch').files || []) : [];
        const el = $('seg-confirm');
        if (el) { el.hidden = true; el.innerHTML = ''; }
        if (r) r(valor);
    }

    /** Tarjeta con la tarea de la que se habla: folio, nombre, subdirección y estatus. */
    function tarjetaTarea(t) {
        const sd = C.SUBDIR[t.subdireccion];
        const est = C.EST[t.estatus] || C.ESTATUS[0];
        return '<div class="seg-confirm-tarea">' +
            '<span class="seg-confirm-folio">' + esc(C.folio(t)) + '</span>' +
            '<div><b>' + esc(recortar(t.titulo, 90)) + '</b><small>' +
              (sd ? '<span style="color:' + sd.color + '"><i class="fas fa-' + sd.icono + '"></i> ' + esc(sd.corto) + '</span> · ' : '') +
              '<span style="color:' + est.color + '">' + esc(est.nombre) + '</span>' +
              (t.fecha_limite ? ' · vence ' + esc(C.fechaCorta(t.fecha_limite)) : '') +
            '</small></div></div>';
    }

    /* Si se reabre una renovación que ya había programado la siguiente, esa
       siguiente sobra: se ofrece quitarla para que no quede repetida. */
    async function quitarSiguienteSiSobra(t) {
        const sig = t.siguiente_id && buscar(t.siguiente_id);
        if (!sig || !C.estaAbierta(sig)) return;
        const ok = await confirmar({
            tono: 'aviso', icono: 'repeat', iconoAceptar: 'ban',
            titulo: '¿Quitar la siguiente renovación?',
            texto: 'Al completarla se había programado la siguiente para el <b>' + esc(C.fechaLarga(sig.fecha_limite)) + '</b>. Si la reabres, esa sobra y quedaría repetida.',
            tarjeta: tarjetaTarea(sig),
            nota: 'Se marca como Cancelada: no se borra nada.',
            aceptar: 'Sí, quitarla', cancelar: 'Dejarla',
        });
        if (ok !== 'si') return;
        const hecho = await actualizar(sig.id, { estatus: 'cancelada' }, { silencioso: true });
        if (hecho) {
            await actualizar(t.id, { siguiente_id: null }, { bitacora: false, silencioso: true });
            toast('Se quitó la siguiente que estaba programada (' + C.folio(sig) + ').', 'ok');
        }
    }

    /* ==========================================================================
       Entregar para validación: qué se hizo y la evidencia (foto o PDF). Con
       db/seguimiento_entregas_push.sql, la base le avisa al teléfono a quien
       valida esa área.
       ========================================================================== */
    /** Lo que le llega al teléfono a quien valida (igual que la función agenda-alertas, avisoEntrega). */
    function avisoEntrega(d) {
        const folio = d.folio || 'Tarea';
        const quien = (d.entregada_por || '').trim() || 'El responsable';
        const n = Number(d.evidencias) || 0;
        const lineas = [`De acuerdo con la tarea «${d.titulo || folio}», ${quien} informa que ya se le dio cumplimiento.`];
        if (d.nota) lineas.push(`📝 «${d.nota}»`);
        lineas.push(n ? `📎 ${n} ${n === 1 ? 'archivo' : 'archivos'} de evidencia` : '📎 Sin archivos de evidencia');
        lineas.push('Revísala para validarla o regresarla con observaciones.');
        return { titulo: `📦 ${folio} · lista para validar`, cuerpo: lineas.join('\n') };
    }

    /** Quién valida la tarea (admin y editores con «Valida» de esa área). */
    async function validadoresDe(t) {
        try {
            const c = await sb();
            // Con db/seguimiento_mejoras.sql la lista de acceso sólo la lee un admin: los nombres se piden aparte.
            if (state.conMejoras) {
                const r = await c.rpc('seguimiento_validadores_nombres', { p_subdireccion: t.subdireccion, p_gerencia: t.gerencia || null });
                if (!r.error && Array.isArray(r.data)) return r.data.map(x => (typeof x === 'string' ? x : x && x.seguimiento_validadores_nombres)).filter(Boolean);
            }
            const { data, error } = await c.from('seguimiento_acceso').select('*');
            if (error || !Array.isArray(data)) return [];
            const ger = String(t.gerencia || '').trim().toLowerCase();
            return data.filter(a => a.email !== usuario().email && ((a.rol === 'admin' && a.admin_valida !== false) || (a.rol === 'editor' && a.puede_validar === true && (
                !a.subdireccion || (a.subdireccion === t.subdireccion && (!a.gerencia || !ger || String(a.gerencia).trim().toLowerCase() === ger))))))
                .map(a => a.nombre || a.email.split('@')[0]);
        } catch (_) { return []; }
    }

    function abrirEntrega(t, patchIn) {
        return new Promise(resolve => {
            const m = $('seg-modal');
            if (!m) { resolve(actualizar(t.id, patchIn, { entrega: true })); return; }
            state.entrega = { id: t.id, extra: Object.assign({}, patchIn), archivos: [], resolve, enviando: false, quienes: null };
            m.hidden = false;
            m.innerHTML = '<div class="seg-modal-box seg-ent-box" role="dialog" aria-modal="true" aria-labelledby="seg-ent-t">' +
                '<div class="seg-modal-head"><i class="fas fa-box-archive" style="color:#0e7f96"></i><h3 id="seg-ent-t">Entregar para validación</h3>' +
                '<button type="button" class="seg-icon-btn" data-ent="cancelar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
                '<div class="seg-modal-body">' +
                  tarjetaTarea(t) +
                  '<label class="seg-ent-lbl" for="seg-ent-nota"><i class="fas fa-pen"></i>¿Qué se hizo? <span class="seg-badge-rec">Recomendado</span></label>' +
                  '<textarea id="seg-ent-nota" class="seg-ent-nota" maxlength="1000" rows="3" placeholder="Ej. Se instaló el soporte y se levantó el acta con el proveedor; queda pendiente sólo la firma."></textarea>' +
                  '<div class="seg-ent-lbl"><i class="fas fa-camera"></i>Evidencia <span class="seg-opc">foto o PDF</span></div>' +
                  '<div id="seg-ent-arch" class="seg-ent-arch"></div>' +
                  '<input type="file" id="seg-ent-file" accept="image/*,application/pdf" multiple hidden>' +
                  '<div class="seg-ent-ayuda"><i class="fas fa-circle-info"></i>Las fotos se reducen solas (quedan de unos cientos de KB) para no llenar el espacio. Un PDF va tal cual, hasta 25 MB.</div>' +
                  '<div id="seg-ent-prev"></div>' +
                '</div>' +
                '<div class="seg-ent-foot"><button type="button" class="seg-btn" data-ent="cancelar">Cancelar</button>' +
                  '<button type="button" class="seg-btn seg-btn-primary seg-ent-ok" data-ent="entregar"><i class="fas fa-paper-plane"></i>Entregar</button></div>' +
                '</div>';
            pintarEntrega();
            validadoresDe(t).then(q => { if (state.entrega && state.entrega.id === t.id) { state.entrega.quienes = q; pintarEntrega(); } });
            // Por niveles: quién la va a validar, en orden (según el organigrama).
            if (state.conCadena && (!esAdmin() || state.adminValida === false) && C.claseDe(t) !== 'diaria') {
                cadenaPara(t).then(cadenaPrevia(t)).then(cad => { if (state.entrega && state.entrega.id === t.id) { state.entrega.cadena = cad; pintarEntrega(); } }).catch(() => {});
            }
            setTimeout(() => $('seg-ent-nota')?.focus(), 60);
        });
    }

    function pintarEntrega() {
        const e = state.entrega;
        if (!e) return;
        const t = buscar(e.id);
        const arch = $('seg-ent-arch');
        if (arch) {
            arch.innerHTML = e.archivos.map((a, i) => '<div class="seg-ent-file">' +
                (a.url ? '<img src="' + esc(a.url) + '" alt="">' : '<span class="seg-ent-file-ico"><i class="fas fa-file-pdf"></i></span>') +
                '<span class="seg-ent-file-txt"><b>' + esc(a.file.name) + '</b><small>' + esc(tamTxt(a.file.size)) + (a.url && a.file.size > 500 * 1024 ? ' · se reducirá al subir' : '') + '</small></span>' +
                '<button type="button" class="seg-icon-btn" data-ent-quitar="' + i + '" aria-label="Quitar ' + esc(a.file.name) + '"><i class="fas fa-xmark"></i></button></div>').join('') +
                '<button type="button" class="seg-ent-add" data-ent="archivo"><i class="fas fa-camera"></i>' + (e.archivos.length ? 'Agregar otra' : 'Tomar foto o elegir archivo') + '</button>';
        }
        const prev = $('seg-ent-prev');
        if (prev && t) {
            const nota = String(($('seg-ent-nota') || {}).value || '').trim();
            const av = avisoEntrega({
                folio: C.folio(t), titulo: t.titulo, entregada_por: usuario().nombre, nota: nota ? recortar(nota, 300) : '',
                evidencias: (t.evidencias || []).length + e.archivos.length,
            });
            // Con cadena, le llega primero al del primer nivel que tiene usuario. Si la base ya la
            // revisó (seguimiento_cadena_previa), es exactamente la que se guardará: cada paso con
            // su estado, y si el titular no tiene usuario, la cuenta de su área.
            const cad = Array.isArray(e.cadena) ? e.cadena : null;
            const yo = String(usuario().email || '').toLowerCase();
            const revisada = Boolean(cad && cad.some(p => p.estado));
            const leToca = p => (revisada ? p.estado === 'pendiente' : Boolean(p.email && String(p.email).toLowerCase() !== yo));
            const quien = p => p.cuenta || p.nombre || p.area;
            const conUsuario = cad ? cad.filter(leToca) : [];
            const quienes = cad && conUsuario.length
                ? [conUsuario[0].admins ? 'la Dirección (los Admin que validan)' : quien(conUsuario[0])] : e.quienes;
            const orden = cad ? '<div class="seg-ent-lbl"><i class="fas fa-layer-group"></i>La validan por niveles, en este orden</div>' +
                '<ol class="seg-ent-cadena">' + cad.map(p => {
                    // La Dirección nunca se salta: sin titular con usuario, la valida cualquier admin.
                    if (p.admins || (p.nivel === 'direccion' && !p.email && !p.con_cuenta)) return '<li><small>Dirección</small><b>' + esc(p.nombre || 'Dirección') + '</b><em>la valida cualquier admin de Seguimiento</em></li>';
                    const salta = !leToca(p);
                    const porque = revisada ? (p.motivo || 'se salta')
                        : !p.nombre ? 'se salta: sin titular' : !p.email ? 'se salta: sin usuario en Seguimiento' : 'eres tú: se salta';
                    return '<li class="' + (salta ? 'is-salto' : '') + '"><small>' + esc(NIVEL_CADENA[p.nivel] || 'Área') + '</small><b>' + esc(quien(p) || 'Sin titular') + '</b>' +
                        (salta ? '<em>' + esc(porque) + '</em>' : '') + '</li>';
                }).join('') + '</ol>' : '';
            prev.innerHTML = orden + (state.conEntrega
                ? '<div class="seg-ent-lbl"><i class="fas fa-bell"></i>Así le llega al teléfono ' +
                    (quienes == null ? 'a quien valida' : quienes.length ? 'a ' + esc(quienes.join(', ')) : 'a quien valida (todavía nadie valida esta área)') + '</div>' +
                  '<div class="seg-ent-notif"><span class="seg-ent-notif-ico" style="--c:' + ((C.SUBDIR[t.subdireccion] || {}).color || '#0a1f44') + '"><i class="fas fa-check"></i></span>' +
                    '<div><b>' + esc(av.titulo) + '</b><p>' + esc(av.cuerpo).replace(/\n/g, '<br>') + '</p></div></div>'
                : '<div class="seg-ent-ayuda"><i class="fas fa-bell-slash"></i>Para avisarle al teléfono a quien valida, falta correr <code>db/seguimiento_entregas_push.sql</code> en Supabase.</div>');
        }
    }

    function agregarArchivosEntrega(files) {
        const e = state.entrega;
        if (!e) return;
        Array.from(files || []).forEach(f => {
            const ext = extArchivo(f);
            if (!['jpg', 'png', 'pdf'].includes(ext) && !/^image\//i.test(f.type || '')) { toast(f.name + ': sólo fotos o PDF.', 'error'); return; }
            if (f.size > C.LIMITES.archivoBytes) { toast(f.name + ': pesa más de ' + tamTxt(C.LIMITES.archivoBytes) + '.', 'error'); return; }
            if (e.archivos.length >= 10) { toast('Hasta 10 archivos por entrega.', 'error'); return; }
            const url = /^image\//i.test(f.type || '') && typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(f) : '';
            e.archivos.push({ file: f, url });
        });
        pintarEntrega();
    }

    function terminarEntrega(valor) {
        const e = state.entrega;
        state.entrega = null;
        if (e) e.archivos.forEach(a => { if (a.url && URL.revokeObjectURL) URL.revokeObjectURL(a.url); });
        const m = $('seg-modal');
        if (m) { m.hidden = true; m.innerHTML = ''; }
        if (e) e.resolve(valor);
    }

    async function confirmarEntrega() {
        const e = state.entrega;
        if (!e || e.enviando) return;
        const t = buscar(e.id);
        if (!t) { terminarEntrega(false); return; }
        e.enviando = true;
        const nota = String(($('seg-ent-nota') || {}).value || '').trim().slice(0, 1000);
        const btn = document.querySelector('#seg-modal [data-ent="entregar"]');
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i>' + (e.archivos.length ? 'Subiendo evidencia…' : 'Entregando…'); }
        let nuevas = [];
        if (e.archivos.length) {
            nuevas = await subirArchivos(t, e.archivos.map(a => a.file), { entrega: true });
            if (nuevas.length < e.archivos.length && !nuevas.length) {
                e.enviando = false;
                if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-paper-plane"></i>Entregar'; }
                toast('No se pudo subir la evidencia. Revisa tu conexión e inténtalo otra vez.', 'error');
                return;
            }
        }
        const patch = Object.assign({}, e.extra, { estatus: 'completada' });
        if (nuevas.length) patch.evidencias = (t.evidencias || []).concat(nuevas);
        if (state.conEntrega) patch.entrega_nota = nota || null;
        const resolver = e.resolve;
        e.resolve = () => {};
        terminarEntrega(false);
        const ok = await actualizar(t.id, patch, { entrega: true });
        if (!ok && nuevas.length) sb().then(c => c.storage.from(BUCKET).remove(nuevas.map(n => n.path))).catch(() => {});
        if (ok) {
            if (nuevas.length) bitacora(t.id, 'evidencia', { nombres: nuevas.map(n => n.nombre) });
            // Sin la columna, la nota queda como comentario para no perderla.
            if (nota && !state.conEntrega) {
                sb().then(c => c.from('seguimiento_comentarios').insert({ tarea_id: t.id, autor: usuario().nombre, texto: '📦 Entrega: ' + nota })).catch(() => {});
            }
            // La base ya pidió mandar el aviso; esto es por si pg_net no está.
            if (state.conEntrega && window.AifaPush && typeof window.AifaPush.despachar === 'function') window.AifaPush.despachar().catch(() => {});
            pintarDrawerSi(t.id, true);
        }
        resolver(ok);
    }

    /* ---------- Sonido propio de los avisos ----------
       Con la app a la vista, suena el tono de AIFA. Con la app cerrada el tono
       lo pone el teléfono (la web no puede elegirlo): por eso se puede descargar
       y ponerlo en los ajustes de notificaciones. */
    const TONO = 'sounds/aviso-aifa-v2.wav';
    const PREF_SONIDO = 'aifa.seg.sonido';
    const sonidoActivo = () => { try { return localStorage.getItem(PREF_SONIDO) !== 'no'; } catch (_) { return true; } };
    let ultimoTono = 0;

    /* iPhone y iPad no dejan sonar nada que no salga de un toque. El primer toque
       en la pantalla habilita el audio y deja el tono cargado; después ya puede
       sonar solo. Al volver de otra app iOS lo suspende: el siguiente toque lo
       reanuda. En los demás equipos no hace falta. */
    const esIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const audioIOS = { ctx: null, tono: null, cargando: false };
    function habilitarAudioIOS() {
        const Contexto = window.AudioContext || window.webkitAudioContext;
        if (!Contexto || !sonidoActivo()) return;
        try {
            if (!audioIOS.ctx) {
                audioIOS.ctx = new Contexto();
                // Un sonido vacío dentro del toque: es lo que iOS toma como permiso.
                const s = audioIOS.ctx.createBufferSource();
                s.buffer = audioIOS.ctx.createBuffer(1, 1, 22050);
                s.connect(audioIOS.ctx.destination);
                s.start(0);
            }
            if (audioIOS.ctx.state !== 'running') { const p = audioIOS.ctx.resume(); if (p && p.catch) p.catch(() => {}); }
        } catch (_) { audioIOS.ctx = null; return; }
        if (audioIOS.tono || audioIOS.cargando) return;
        audioIOS.cargando = true;
        fetch(TONO).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
            .then(b => new Promise((ok, mal) => audioIOS.ctx.decodeAudioData(b, ok, mal)))
            .then(t => { audioIOS.tono = t; })
            .catch(() => { /* se intenta de nuevo con el siguiente toque */ })
            .then(() => { audioIOS.cargando = false; });
    }
    if (esIOS()) ['touchend', 'click', 'keydown'].forEach(e => document.addEventListener(e, habilitarAudioIOS, { capture: true, passive: true }));

    function sonarIOS() {
        const { ctx, tono } = audioIOS;
        if (!ctx || !tono || ctx.state !== 'running') return false;
        const s = ctx.createBufferSource(), v = ctx.createGain();
        s.buffer = tono;
        v.gain.value = .8;
        s.connect(v); v.connect(ctx.destination);
        s.start(0);
        return true;
    }

    function sonarAviso(forzar) {
        if (!forzar && (!sonidoActivo() || document.visibilityState === 'hidden')) return;
        // Varios avisos juntos suenan una sola vez.
        if (!forzar && Date.now() - ultimoTono < 2500) return;
        ultimoTono = Date.now();
        try {
            if (sonarIOS()) return;
            const a = new Audio(TONO);
            a.volume = .8;
            const p = a.play();
            // El navegador puede negarlo si aún no se ha tocado la pantalla: el aviso sale igual.
            if (p && p.catch) p.catch(() => {});
        } catch (_) { /* sin audio */ }
    }

    const esAndroid = () => /Android/i.test(navigator.userAgent || '');

    /* Android crea los avisos web con importancia normal: suenan y se quedan en la
       barra, sin asomarse. Sólo la persona puede subirla, una vez, en los ajustes. */
    async function guiaEnPantalla() {
        const v = await confirmar({
            tono: 'aviso', icono: 'mobile-screen-button',
            titulo: 'Que el aviso salga en pantalla',
            texto: 'Android los deja en la barra de arriba hasta que tú le des permiso de asomarse. Se hace <b>una sola vez</b> en cada teléfono:',
            listaTitulo: 'Pasos',
            lista: [
                { ico: 'paper-plane', txt: 'Toca <b>Mandarme una prueba</b>, aquí abajo.' },
                { ico: 'hand-pointer', txt: 'Baja la barra de avisos y <b>deja presionado</b> el aviso. Toca el engrane o <b>Configuración</b>.' },
                { ico: 'bell', txt: 'Elige <b>Predeterminado</b> o <b>Alerta</b> y enciende <b>Mostrar en pantalla</b> (según el teléfono: «Aparecer en pantalla», «Mostrar como emergente» o «Notificaciones flotantes»).' },
                { ico: 'music', txt: 'Ahí mismo, en <b>Sonido</b>, elige el tono que quieras para estos avisos.' },
                { ico: 'circle-question', txt: 'Si arriba dice <b>Chrome</b> y no <b>AIFA Ops</b>, lo más probable es que haya quedado como acceso directo: bórralo e instala la app desde el menú ⋮ de Chrome → <b>Instalar app</b>.' },
            ],
            alterno: { titulo: 'Tono de AIFA', texto: 'Descárgalo y elígelo en «Sonido», para reconocer estos avisos sin ver el teléfono.', boton: 'Descargar', icono: 'download' },
            cancelar: 'Listo', aceptar: 'Mandarme una prueba', iconoAceptar: 'paper-plane',
        });
        if (v === 'alterno') {
            const a = document.createElement('a');
            a.href = TONO; a.download = 'Aviso AIFA.wav';
            document.body.appendChild(a); a.click(); a.remove();
            sonarAviso(true);
            toast('Tono descargado: búscalo en «Sonido» al configurar el aviso.', 'ok');
        } else if (v === 'si') {
            const r = await window.AifaPush.probar();
            toast(r.ok ? 'Prueba enviada: déjala presionada en la barra de avisos para configurarla.' : 'La prueba no salió: ' + r.error, r.ok ? 'ok' : 'error');
        }
    }

    /* ---------- Avisos al teléfono para quien valida ---------- */
    async function menuAvisos(anchor) {
        const P = window.AifaPush;
        if (!P) { toast('Las notificaciones no están disponibles en esta página.', 'error'); return; }
        const est = await P.estado().catch(() => 'inactivo');
        const motivo = {
            ios_instalar: 'En iPhone, primero agrega la app a la pantalla de inicio (Compartir → «Agregar a inicio») y ábrela desde ahí.',
            bloqueado: 'Las notificaciones están bloqueadas para este sitio: permítelas en los ajustes del navegador.',
            sin_soporte: 'Este navegador no puede recibir notificaciones.',
            local: 'Las notificaciones sólo funcionan en la página publicada.',
        }[est];
        // Los avisos de tareas sólo llegan a la app instalada (así salen como de «AIFA Ops», no de
        // Chrome): en el navegador sólo se ofrece instalarla. Dentro de la app, activarlos ahí mismo.
        const enApp = Boolean(P.instalada && P.instalada());
        const app = P.nativa ? P.nativa() : null;   // la app de Android (APK)
        const puedeInstalar = typeof window.showInstallInstructions === 'function';
        const que = 'te asignen una tarea' + (puedeValidar() ? ', te entreguen una para validar' : '') + ' o validen (o regresen) la tuya';
        let items, html;
        if (!enApp && !motivo) {
            items = puedeInstalar ? [{ valor: 'instalar', texto: 'Instalar la app', icono: 'download', color: '#0e7f96' }] : [];
            html = '<div class="seg-avisos-txt"><i class="fas fa-mobile-screen"></i><span>Los avisos de tareas llegan <b>sólo a la app instalada</b>, para que se vean como de <b>AIFA Ops</b> (con su nombre e ícono) y no de Chrome. ' +
                'Instálala, ábrela desde su ícono y activa aquí los avisos.</span></div>';
        } else {
            items = est === 'activo'
                ? [{ valor: 'probar', texto: 'Mandarme una prueba', icono: 'paper-plane' },
                    ...(app ? [] : esAndroid() ? [{ valor: 'pantalla', texto: 'Que salga en pantalla y con su tono', icono: 'mobile-screen-button', color: '#12304f' }] : []),
                    { valor: 'reactivar', texto: 'Volver a activar aquí, en la app', icono: 'rotate', color: '#0e7f96' },
                    { valor: 'quitar', texto: 'Desactivar en este teléfono', icono: 'bell-slash', peligro: true }]
                : motivo ? [] : [{ valor: 'activar', texto: 'Activar en este teléfono', icono: 'bell', color: '#0e7f96' }];
            html = '<div class="seg-avisos-txt">' + (est === 'activo'
                ? '<i class="fas fa-circle-check" style="color:var(--seg-ok)"></i>Activos en la app: te llega aquí cuando ' + que + '.'
                : motivo ? '<i class="fas fa-circle-info"></i>' + esc(motivo)
                : '<i class="fas fa-bell"></i>Actívalos para enterarte al momento cuando ' + que + '. El teléfono te pedirá permiso para <b>AIFA Ops</b>: acéptalo.') + '</div>';
        }
        // En la app de Android: los dos permisos que evitan que el teléfono la cierre.
        if (app && est === 'activo') {
            const e = app.estado();
            if (!e.bateria) items.unshift({ valor: 'bateria', texto: 'Permitir que trabaje en segundo plano', icono: 'battery-full', color: '#d97706' });
            if (e.ajusteArranque) items.splice(e.bateria ? 1 : 2, 0, { valor: 'arranque', texto: 'Evitar que el teléfono la cierre', icono: 'shield-halved', color: '#12304f' });
            // El teléfono la tuvo dormida hace poco: es señal de que falta el ajuste.
            if (e.pausaMinutos && Date.now() - e.pausaFin < 24 * 3600e3) {
                const cuanto = e.pausaMinutos < 90 ? plural(e.pausaMinutos, 'minuto', 'minutos') : Math.round(e.pausaMinutos / 60) + ' horas';
                html += '<div class="seg-avisos-txt is-acceso"><i class="fas fa-moon"></i><span>La app estuvo <b>' + cuanto + '</b> sin poder revisar avisos. Si no fue por falta de internet ni porque el teléfono estuviera apagado, ' +
                    (e.ajusteArranque ? 'toca <b>«Evitar que el teléfono la cierre»</b>.' : 'quítale el límite de batería en los ajustes del teléfono.') + '</span></div>';
            }
            if (!e.bateria) html += '<div class="seg-avisos-txt is-acceso"><i class="fas fa-triangle-exclamation"></i><span>Falta un permiso: sin él, el teléfono puede cerrar la app y <b>dejarían de llegar los avisos</b>.</span></div>';
        }
        // Abierta desde un acceso directo: se ve igual que la app, pero Android muestra los avisos como de Chrome.
        if (enApp && typeof P.tipoInstalacion === 'function' && await P.tipoInstalacion() === 'acceso') {
            html = '<div class="seg-avisos-txt is-acceso"><i class="fas fa-triangle-exclamation"></i><span>Este ícono parece un <b>acceso directo</b>, no la app instalada: por eso los avisos salen como de <b>Chrome</b>. ' +
                'Bórralo, abre esta página en Chrome e instálala con «Instalar».</span></div>' + html;
            if (puedeInstalar) items = [{ valor: 'pasos', texto: 'Ver cómo instalarla bien', icono: 'download', color: '#d97706' }].concat(items);
        }
        // En iPhone el sonido lo pone el teléfono: se explica cómo dejar ahí el de AIFA (js/tono-iphone.js).
        if (enApp && esIOS() && window.AifaTonoIphone) items = items.concat({ valor: 'tonoiphone', texto: 'Ponerle el sonido de AIFA a mi iPhone', icono: 'music', color: '#0f766e' });
        items = items.concat({ valor: 'sonido', texto: sonidoActivo() ? 'Silenciar el tono dentro de la app' : 'Activar el tono dentro de la app', icono: sonidoActivo() ? 'volume-xmark' : 'volume-high' });
        abrirMenu(anchor, {
            titulo: 'Avisos al teléfono', ancho: 310,
            html,
            items,
            alElegir: async v => {
                if (v === 'bateria') {
                    app.ajustes('bateria');
                } else if (v === 'arranque') {
                    const r = await confirmar({
                        tono: 'aviso', icono: 'shield-halved', iconoAceptar: 'gear',
                        titulo: 'Que el teléfono no cierre la app',
                        texto: 'Huawei y otras marcas cierran las apps para ahorrar batería. Se cambia <b>una sola vez</b>:',
                        listaTitulo: 'Pasos',
                        lista: [{ ico: 'magnifying-glass', txt: 'Busca <b>AIFA Ops</b> en la lista que se abre.' },
                            { ico: 'toggle-off', txt: 'Apaga <b>Gestionar automáticamente</b>.' },
                            { ico: 'toggle-on', txt: 'Deja encendidos <b>Inicio automático</b>, <b>Inicio secundario</b> y <b>Ejecutar en segundo plano</b>.' }],
                        cancelar: 'Ahora no', aceptar: 'Abrir ajustes',
                    });
                    if (r === 'si') app.ajustes('arranque');
                } else if (v === 'tonoiphone') {
                    window.AifaTonoIphone.abrir();
                } else if (v === 'pantalla') {
                    await guiaEnPantalla();
                } else if (v === 'sonido') {
                    const prender = !sonidoActivo();
                    try { localStorage.setItem(PREF_SONIDO, prender ? 'si' : 'no'); } catch (_) { /* nada */ }
                    if (prender) sonarAviso(true);
                    toast(prender ? 'Los avisos suenan con la app abierta.' : 'Los avisos ya no suenan con la app abierta.', 'ok');
                } else if (v === 'activar') {
                    await activarAvisos();
                } else if (v === 'reactivar') {
                    await P.desactivar();
                    const r = await P.activar();
                    if (r.ok) { toast('Listo: activados dentro de la app. Te mandamos una prueba.', 'ok'); P.probar().catch(() => {}); }
                    else toast('No se activaron: ' + (r.error || r.motivo || 'permiso negado') + '. Revisa en Ajustes → Apps → AIFA Ops → Notificaciones.', 'error');
                } else if (v === 'probar') {
                    const r = await P.probar();
                    toast(r.ok ? 'Prueba enviada: debe llegarte en unos segundos.' : 'La prueba no salió: ' + r.error, r.ok ? 'ok' : 'error');
                } else if (v === 'quitar') {
                    await P.desactivar();
                    toast('Avisos desactivados en este teléfono.', 'ok');
                } else if (v === 'instalar') {
                    // Abre el «Instalar» de Chrome; si no está disponible, los pasos.
                    if (typeof window.instalarApp === 'function') await window.instalarApp();
                    else window.showInstallInstructions();
                } else if (v === 'pasos') {
                    // Página ligera: la abre en Chrome, instala y comprueba que quede como app.
                    window.location.href = 'instalar.html';
                }
                pintarBotonAvisos();
            },
        });
    }

    /** Activa los avisos en este teléfono (desde el menú o la invitación). true si quedaron. */
    async function activarAvisos() {
        const P = window.AifaPush;
        const app = P.nativa ? P.nativa() : null;
        const r = await P.activar();
        if (!r.ok) { toast('No se activaron: ' + (r.error || r.motivo || 'permiso negado'), 'error'); return false; }
        toast('Listo: te llegará el aviso cuando te entreguen una tarea. Te mandamos una prueba.', 'ok');
        P.probar().catch(() => {});
        if (app) { if (!app.estado().bateria) app.ajustes('bateria'); }
        else if (esAndroid()) guiaEnPantalla();
        pintarBotonAvisos();
        return true;
    }

    async function pintarBotonAvisos() {
        const b = $('seg-btn-avisos');
        if (!b) return;
        b.hidden = !(state.conEntrega && window.AifaPush);
        if (b.hidden) return;
        const est = await window.AifaPush.estado().catch(() => 'inactivo');
        b.classList.toggle('is-on', est === 'activo');
        b.innerHTML = '<i class="fas fa-' + (est === 'activo' ? 'bell' : 'bell-slash') + '"></i>Avisos';
    }

    /* Abierta desde un aviso: ?seg_tarea=…#seguimiento (o el teléfono avisa con la app abierta). */
    function abrirTareaPendiente() {
        const id = state.tareaPendiente;
        if (!id || !state.cargado) return;
        state.tareaPendiente = null;
        if (buscar(id)) abrirTarea(id);
        else toast('Esa tarea ya no está o no es de tu área.', 'info');
    }

    /* ==========================================================================
       Tiempo real (db/seguimiento_notificaciones.sql): lo que cambian los demás
       se ve al momento, sin recargar. Cada quien recibe sólo lo que la base le
       deja ver (su área).
       ========================================================================== */
    /*
     * Cada tabla en su propio canal (si uno falla no se lleva al otro), con
     * nombre nuevo en cada apertura (supabase-js devuelve el canal que ya
     * exista con ese nombre, aunque esté muerto). Si el canal se cae, se
     * reabre solo; y como lo que pasó durante el corte no se repite, al
     * recuperarlo, al volver a la app (el teléfono suspende la conexión en
     * segundo plano) o al regresar la red, se relee todo. Si aun así el canal
     * no está arriba, cada 30 s se relee mientras la app está a la vista.
     */
    const rt = { canales: {}, estado: {}, intentos: {}, timers: {}, n: 0, ultimoSync: 0, ultimaSeguridad: Date.now(), escuchando: false };
    const RT_CLAVES = ['tareas', 'avisos'];

    function conectarTiempoReal() {
        if (state.rtActivo) return;
        state.rtActivo = true;
        RT_CLAVES.forEach(k => { rt.intentos[k] = 0; abrirCanalRT(k); });
        if (!rt.escuchando) {
            rt.escuchando = true;
            document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') alVolverRT(); else if (state.drTimers.reparto) { const p = state.drTimers.reparto; clearTimeout(p.timer); p.fn(); } });
            window.addEventListener('online', alVolverRT);
            window.addEventListener('focus', alVolverRT);
            window.addEventListener('pageshow', alVolverRT);
            setInterval(sondeoRT, 30 * 1000);
        }
    }

    function desconectarTiempoReal() {
        state.rtActivo = false;
        RT_CLAVES.forEach(k => { clearTimeout(rt.timers[k]); rt.timers[k] = null; cerrarCanalRT(k); rt.estado[k] = null; });
        pintarEnVivo();
    }

    function cerrarCanalRT(clave) {
        const v = rt.canales[clave];
        rt.canales[clave] = null;
        if (v) { try { Promise.resolve(v.c.removeChannel(v.ch)).catch(() => {}); } catch (_) { /* ya estaba muerto */ } }
    }

    async function abrirCanalRT(clave) {
        if (!state.rtActivo) return;
        const c = await sb().catch(() => null);
        if (!c || typeof c.channel !== 'function' || !state.rtActivo) return;
        if (clave === 'avisos' && !state.sesion.uid) return;
        cerrarCanalRT(clave);
        rt.n++;
        const ch = c.channel('seg-' + clave + '-' + rt.n + '-' + Date.now().toString(36));
        if (clave === 'tareas') ch.on('postgres_changes', { event: '*', schema: 'public', table: 'seguimiento_tareas' }, cambioRemoto);
        else ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'seguimiento_notificaciones', filter: 'user_id=eq.' + state.sesion.uid }, p => avisoNuevo(p && p.new));
        rt.canales[clave] = { c, ch };
        rt.estado[clave] = 'conectando';
        pintarEnVivo();
        ch.subscribe(status => {
            const v = rt.canales[clave];
            if (!v || v.ch !== ch) return;   // un canal ya retirado sigue avisando: no cuenta
            const huboCorte = rt.estado[clave] === 'caido' || rt.intentos[clave] > 0;
            if (status === 'SUBSCRIBED') {
                rt.estado[clave] = 'vivo';
                rt.intentos[clave] = 0;
                pintarEnVivo();
                // Lo que pasó mientras estaba caído no va a llegar: se relee.
                if (huboCorte) resincronizarRT(clave === 'tareas' ? 'tareas' : 'avisos');
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                console.info('[Seguimiento] Tiempo real (' + clave + '): ' + status + '; se vuelve a conectar.');
                rt.estado[clave] = 'caido';
                pintarEnVivo();
                programarReintentoRT(clave);
            }
        });
    }

    function programarReintentoRT(clave) {
        if (rt.timers[clave] || !state.rtActivo) return;
        // Con muchos intentos seguidos se espera a que la app vuelva a estar a la vista o regrese la red.
        if (rt.intentos[clave] >= 10) return;
        const espera = Math.min(2000 * Math.pow(2, rt.intentos[clave]), 30000);
        rt.intentos[clave]++;
        rt.timers[clave] = setTimeout(() => { rt.timers[clave] = null; abrirCanalRT(clave); }, espera);
    }

    /** Volvió a la app, a la ventana o regresó la red: se reconecta lo caído y se relee. */
    let tVolver = 0;
    function alVolverRT() {
        if (!state.rtActivo) return;
        clearTimeout(tVolver);
        tVolver = setTimeout(() => {
            RT_CLAVES.forEach(k => {
                if (rt.estado[k] !== 'vivo') { clearTimeout(rt.timers[k]); rt.timers[k] = null; rt.intentos[k] = 0; abrirCanalRT(k); }
            });
            resincronizarRT('todo');
        }, 300);
    }

    /** Respaldo: si el canal no está arriba, se relee cada 30 s; aunque lo esté, cada 5 min. */
    function sondeoRT() {
        if (!state.rtActivo || document.visibilityState !== 'visible') return;
        const caido = RT_CLAVES.some(k => rt.estado[k] !== 'vivo');
        if (caido) {
            RT_CLAVES.forEach(k => { if (rt.estado[k] === 'caido' && !rt.timers[k]) { rt.intentos[k] = 0; abrirCanalRT(k); } });
            resincronizarRT('todo');
        } else if (Date.now() - rt.ultimaSeguridad > 5 * 60 * 1000) {
            rt.ultimaSeguridad = Date.now();
            resincronizarRT('todo');
        }
    }

    /** Relee de la base las tareas (si están a la vista) y los avisos. */
    let rtSync = null;
    let rtPendiente = null;
    function resincronizarRT(que) {
        // No más de una relectura cada 2.5 s: lo que se pida antes no se pierde, se hace al cumplirse
        // (y si el reloj del equipo se movió hacia atrás, no se traba).
        const ahora = Date.now();
        if (rtSync || (ahora >= rt.ultimoSync && ahora - rt.ultimoSync < 2500)) {
            const junta = rtPendiente && rtPendiente.que !== que ? 'todo' : que;
            if (rtPendiente) clearTimeout(rtPendiente.timer);
            const falta = rtSync ? 2500 : Math.max(50, 2500 - (ahora - rt.ultimoSync));
            rtPendiente = { que: junta, timer: setTimeout(() => { const q = rtPendiente && rtPendiente.que; rtPendiente = null; if (q) resincronizarRT(q); }, falta) };
            return rtSync || Promise.resolve();
        }
        rt.ultimoSync = ahora;
        rtSync = (async () => {
            const c = await sb().catch(() => null);
            if (!c) return;
            if (que !== 'avisos' && state.cargado) {
                // Si ya se habían traído las cerradas viejas, la consulta las incluye.
                const { data, error } = await consultaTareas(c);
                if (!error && Array.isArray(data)) {
                    const porId = new Map(state.tareas.map(t => [t.id, t]));
                    const nuevas = data.filter(x => enMiArea(x.subdireccion, x.gerencia)).map(x => {
                        const t = porId.get(x.id);
                        // Se conserva el mismo objeto: el panel abierto lo sigue usando.
                        if (t) { Object.assign(t, x); return alCargo(t); }
                        return alCargo(Object.assign({}, x));
                    });
                    const ids = new Set(nuevas.map(t => t.id));
                    if (state.dr && state.dr.modo === 'editar' && !ids.has(state.dr.id)) { cerrarDrawer(true); toast('Esa tarea ya no está o ya no es de tu área.', 'info'); }
                    state.tareas = nuevas;
                    misNombres();
                    renderPronto();
                    if (state.dr && state.dr.id) pintarDrawerSi(state.dr.id);
                }
            }
            if (que !== 'tareas' && campana.cargada) await cargarCampana(true);
            if (enInicio()) actualizarMandoPronto();
        })().catch(e => console.info('[Seguimiento] No se pudo releer:', errTxt(e)))
            .finally(() => { rtSync = null; });
        return rtSync;
    }

    /** «En vivo» junto a la fecha: verde si llegan los cambios al momento. */
    function pintarEnVivo() {
        const el = $('seg-envivo');
        if (!el) return;
        const vivo = state.rtActivo && RT_CLAVES.every(k => rt.estado[k] === 'vivo');
        const conectando = state.rtActivo && !vivo;
        el.hidden = !state.rtActivo;
        el.className = 'seg-envivo' + (vivo ? ' is-vivo' : conectando ? ' is-conectando' : '');
        el.textContent = vivo ? 'En vivo' : 'Conectando…';
        // Globo propio del módulo (no el title del navegador).
        el.dataset.tip = vivo ? 'En vivo' : 'Reconectando';
        el.dataset.tipSub = vivo ? 'Lo que cambian los demás aparece al momento, sin recargar.' : 'Mientras tanto, la lista se actualiza cada 30 segundos.';
    }

    /** Llega un cambio de otra persona (o el eco del propio). */
    function cambioRemoto(p) {
        if (!p) return;
        const tipo = p.eventType || p.type;
        const fila = p.new || {};
        const vieja = p.old || {};
        // Sin la lista cargada no hay nada que acomodar: se lee al entrar.
        if (!state.cargado) { if (enInicio()) actualizarMandoPronto(); return; }
        if (tipo === 'DELETE') {
            const id = vieja.id;
            if (!id || !buscar(id)) return;
            state.tareas = state.tareas.filter(x => x.id !== id);
            if (state.dr && state.dr.id === id) { cerrarDrawer(true); toast('Esta tarea la eliminaron.', 'info'); }
            renderPronto();
            return;
        }
        if (!fila.id) return;
        const t = buscar(fila.id);
        if (!enMiArea(fila.subdireccion, fila.gerencia)) {
            if (t) { state.tareas = state.tareas.filter(x => x !== t); renderPronto(); }
            return;
        }
        if (!t) {
            state.tareas.push(alCargo(Object.assign({}, fila)));
            renderPronto();
            if (enInicio()) actualizarMandoPronto();
            return;
        }
        // Un eco atrasado no pisa lo más nuevo que ya se tiene.
        if (t.actualizado_en && fila.actualizado_en && String(fila.actualizado_en) < String(t.actualizado_en)) return;
        const antes = t.estatus;
        Object.assign(t, fila);
        alCargo(t);
        renderPronto();
        pintarDrawerSi(t.id);
        if (antes !== t.estatus && enInicio()) actualizarMandoPronto();
    }
    let tMando = 0;
    function actualizarMandoPronto() { clearTimeout(tMando); tMando = setTimeout(() => actualizarMando(true), 1500); }

    /* ==========================================================================
       La campanita (arriba, en toda la aplicación): avisos de las tareas de
       cada quien. Te asignaron una tarea, te entregaron una para validar, la
       que entregaste quedó validada o te la regresaron.
       ========================================================================== */
    const CAMPANA_TIPO = {
        asignada: { ico: 'folder-plus', color: '#2b77b8', nombre: 'Tarea nueva' },
        entrega: { ico: 'box-archive', color: '#0e7f96', nombre: 'Por validar' },
        validada: { ico: 'circle-check', color: '#16a34a', nombre: 'Validada' },
        regresada: { ico: 'reply', color: '#d97706', nombre: 'Regresada' },
        incompleta: { ico: 'circle-exclamation', color: '#be123c', nombre: 'Incompleta' },
        subtarea: { ico: 'hand-point-right', color: '#0f766e', nombre: 'Te toca' },
        subentrega: { ico: 'box-archive', color: '#0e7f96', nombre: 'Avance' },
        subregreso: { ico: 'reply', color: '#be123c', nombre: 'Te la regresaron' },
        // El de las 8:00 (db/seguimiento_resumen_diario.sql): no es de una tarea, abre la lista de hoy.
        resumen: { ico: 'sun', color: '#b7791f', nombre: 'Tus pendientes de hoy' },
        // db/seguimiento_avisos_prorroga.sql
        comentario: { ico: 'comment-dots', color: '#2b77b8', nombre: 'Comentario' },
        mencion: { ico: 'at', color: '#0f766e', nombre: 'Te mencionaron' },
        fecha: { ico: 'calendar-day', color: '#2b77b8', nombre: 'Cambió la fecha' },
        detenida: { ico: 'circle-pause', color: '#be123c', nombre: 'Detenida' },
        prorroga: { ico: 'hourglass-half', color: '#b7791f', nombre: 'Piden más tiempo' },
        prorroga_r: { ico: 'calendar-check', color: '#0e7f96', nombre: 'Respuesta a tu solicitud' },
        por_vencer: { ico: 'clock', color: '#d97706', nombre: 'Por vencer' },
        traspaso: { ico: 'people-arrows', color: '#0f766e', nombre: 'Te pasaron tareas' },
    };
    const campana = { lista: [], cargada: false, sinTabla: false, abierta: false };

    function asegurarCampana() {
        let b = $('seg-campana');
        if (b) return b;
        const usuario = $('hdr-user');
        if (!usuario || !usuario.parentElement) return null;
        b = document.createElement('button');
        b.type = 'button';
        b.id = 'seg-campana';
        b.className = 'seg-campana';
        b.hidden = true;
        b.setAttribute('aria-haspopup', 'true');
        b.setAttribute('aria-expanded', 'false');
        b.setAttribute('aria-label', 'Avisos de tareas');
        b.title = 'Avisos de tareas';
        b.innerHTML = '<i class="fas fa-bell" aria-hidden="true"></i><span class="seg-campana-n" hidden></span>';
        usuario.parentElement.insertBefore(b, usuario);
        const panel = document.createElement('div');
        panel.id = 'seg-campana-panel';
        panel.className = 'seg-campana-panel';
        panel.hidden = true;
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'Avisos de tareas');
        document.body.appendChild(panel);
        b.addEventListener('click', e => { e.stopPropagation(); abrirCampana(!campana.abierta); });
        panel.addEventListener('click', clicCampana);
        document.addEventListener('click', e => {
            if (campana.abierta && !panel.contains(e.target) && e.target !== b && !b.contains(e.target)) abrirCampana(false);
        });
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && campana.abierta) { abrirCampana(false); b.focus(); } });
        window.addEventListener('resize', () => { if (campana.abierta) posicionarCampana(); });
        return b;
    }

    async function iniciarCampana() { return cargarCampana(false); }

    /** Lee los avisos; con «avisar», los que no se habían visto salen como tarjeta y suena la campanita. */
    async function cargarCampana(avisar) {
        const b = asegurarCampana();
        if (!b) return;
        const c = await sb();
        if (!c) return;
        const { data, error } = await c.from('seguimiento_notificaciones').select('*').order('creado_en', { ascending: false }).limit(40);
        if (error) {
            // Sin db/seguimiento_notificaciones.sql la campanita no aparece.
            if (!campana.cargada) { campana.sinTabla = true; b.hidden = true; }
            return;
        }
        const conocidas = new Set(campana.lista.map(n => n.id));
        const nuevas = avisar && campana.cargada ? (data || []).filter(n => !conocidas.has(n.id) && !n.leida_en) : [];
        campana.sinTabla = false;
        campana.lista = data || [];
        campana.cargada = true;
        b.hidden = false;
        pintarCampana();
        if (nuevas.length) {
            b.classList.remove('is-timbre'); void b.offsetWidth; b.classList.add('is-timbre');
            nuevas.slice(0, 3).reverse().forEach(mostrarTarjetaAviso);
            sonarAviso();
        }
    }

    function apagarCampana() {
        campana.lista = []; campana.cargada = false; campana.abierta = false;
        const b = $('seg-campana');
        if (b) b.hidden = true;
        const panel = $('seg-campana-panel');
        if (panel) { panel.hidden = true; panel.innerHTML = ''; }
    }

    function pintarCampana() {
        const b = $('seg-campana');
        if (!b) return;
        const sinLeer = campana.lista.filter(n => !n.leida_en).length;
        const n = b.querySelector('.seg-campana-n');
        if (n) { n.hidden = !sinLeer; n.textContent = sinLeer > 99 ? '99+' : String(sinLeer); }
        b.classList.toggle('has-n', sinLeer > 0);
        b.setAttribute('aria-label', sinLeer ? 'Avisos de tareas: ' + plural(sinLeer, 'sin leer', 'sin leer') : 'Avisos de tareas');
        if (campana.abierta) pintarPanelCampana();
    }

    function pintarPanelCampana() {
        const panel = $('seg-campana-panel');
        if (!panel) return;
        const sinLeer = campana.lista.filter(n => !n.leida_en).length;
        const items = campana.lista.map(n => {
            const tp = CAMPANA_TIPO[n.tipo] || CAMPANA_TIPO.asignada;
            return '<button type="button" class="seg-cp-item' + (n.leida_en ? '' : ' is-nueva') + '" data-cp-id="' + esc(n.id) + '" data-cp-tarea="' + esc(n.tarea_id || '') + '">' +
                '<span class="seg-cp-ico" style="--c:' + tp.color + '"><i class="fas fa-' + tp.ico + '"></i></span>' +
                '<span class="seg-cp-txt"><b>' + esc(n.titulo) + '</b>' +
                  (n.cuerpo ? '<span class="seg-cp-cuerpo">' + esc(n.cuerpo).replace(/\n/g, '<br>') + '</span>' : '') +
                  '<small>' + esc(tp.nombre) + ' · ' + esc(hace(n.creado_en)) + '</small></span>' +
                (n.leida_en ? '' : '<span class="seg-cp-punto" aria-label="Sin leer"></span>') + '</button>';
        }).join('');
        const P = window.AifaPush;
        panel.innerHTML = '<div class="seg-cp-head"><i class="fas fa-bell"></i><b>Avisos de tareas</b>' +
                (sinLeer ? '<button type="button" class="seg-cp-link" data-cp="leer-todas">Marcar todas como leídas</button>' : '') + '</div>' +
            '<div class="seg-cp-lista">' + (items || '<div class="seg-cp-vacio"><i class="far fa-bell-slash"></i>Sin avisos por ahora. Aquí te enteras cuando te asignen una tarea, te entreguen una para validar o validen la tuya.</div>') + '</div>' +
            (P ? '<div class="seg-cp-pie"><button type="button" class="seg-cp-link" data-cp="telefono"><i class="fas fa-mobile-screen"></i>Recibirlos también en el teléfono</button></div>' : '');
    }

    function posicionarCampana() {
        const b = $('seg-campana'), panel = $('seg-campana-panel');
        if (!b || !panel) return;
        const r = b.getBoundingClientRect();
        const ancho = Math.min(400, window.innerWidth - 16);
        panel.style.width = ancho + 'px';
        panel.style.top = Math.round(r.bottom + 8) + 'px';
        panel.style.left = Math.round(Math.max(8, Math.min(r.right - ancho, window.innerWidth - ancho - 8))) + 'px';
    }

    function abrirCampana(si) {
        const b = $('seg-campana'), panel = $('seg-campana-panel');
        if (!b || !panel) return;
        campana.abierta = Boolean(si);
        b.setAttribute('aria-expanded', String(campana.abierta));
        b.classList.toggle('is-open', campana.abierta);
        panel.hidden = !campana.abierta;
        if (campana.abierta) { pintarPanelCampana(); posicionarCampana(); }
    }

    async function marcarLeidas(ids) {
        const ahora = new Date().toISOString();
        campana.lista.forEach(n => { if (!n.leida_en && (!ids || ids.includes(n.id))) n.leida_en = ahora; });
        pintarCampana();
        try { const c = await sb(); await c.rpc('seguimiento_notif_leer', { p_ids: ids || null }); } catch (_) { /* se intenta la próxima vez */ }
    }

    function clicCampana(e) {
        const acc = e.target.closest('[data-cp]');
        if (acc && acc.dataset.cp === 'leer-todas') { marcarLeidas(null); return; }
        if (acc && acc.dataset.cp === 'telefono') { abrirCampana(false); irATarea(null, true); return; }
        const it = e.target.closest('[data-cp-id]');
        if (!it) return;
        const id = Number(it.dataset.cpId);
        marcarLeidas([id]);
        abrirCampana(false);
        if (it.dataset.cpTarea) irATarea(it.dataset.cpTarea);
        else if ((campana.lista.find(n => n.id === id) || {}).tipo === 'resumen') irAHoy();
    }

    /** Lleva a Seguimiento y abre la tarea (o, con «telefono», el menú de avisos al teléfono). */
    function irATarea(id, telefono) {
        if (id) state.tareaPendiente = id;
        if (telefono) state.abrirAvisos = true;
        if (seccionActiva() && state.cargado) {
            abrirTareaPendiente();
            if (state.abrirAvisos) { state.abrirAvisos = false; const b = $('seg-btn-avisos'); if (b && !b.hidden) menuAvisos(b); }
            return;
        }
        const link = $('menu-seguimiento');
        if (link) link.click();
        else if (typeof window.showSection === 'function') window.showSection('seguimiento');
    }

    /** Llega un aviso nuevo: a la campanita y una tarjeta en pantalla. */
    function avisoNuevo(n) {
        if (!n || !n.id || campana.lista.some(x => x.id === n.id)) return;
        // Varios seguidos (comentarios o cambios de fecha): la base deja sólo el último.
        if (['comentario', 'fecha'].includes(n.tipo)) {
            const desde = new Date(Date.now() - 10 * 60000).toISOString();
            campana.lista = campana.lista.filter(x => !(x.tipo === n.tipo && x.tarea_id === n.tarea_id && !x.leida_en && new Date(x.creado_en).toISOString() > desde
                && (n.tipo === 'fecha' || x.de_nombre === n.de_nombre)));
        }
        // El comentario nuevo se ve al momento si la tarea está abierta.
        if (['comentario', 'mencion'].includes(n.tipo) && n.tarea_id && buscar(n.tarea_id)) {
            if (state.dr && state.dr.id === n.tarea_id) cargarComentarios(n.tarea_id);
            else { state.nComent.set(n.tarea_id, (state.nComent.get(n.tarea_id) || 0) + 1); renderPronto(); }
        }
        campana.lista.unshift(n);
        campana.lista = campana.lista.slice(0, 60);
        const b = $('seg-campana');
        if (b) { b.hidden = false; b.classList.remove('is-timbre'); void b.offsetWidth; b.classList.add('is-timbre'); }
        pintarCampana();
        mostrarTarjetaAviso(n);
        sonarAviso();
    }

    function mostrarTarjetaAviso(n) {
        let caja = $('seg-avisos-vivos');
        if (!caja) {
            caja = document.createElement('div');
            caja.id = 'seg-avisos-vivos';
            caja.className = 'seg-avisos-vivos';
            caja.setAttribute('aria-live', 'polite');
            document.body.appendChild(caja);
        }
        const tp = CAMPANA_TIPO[n.tipo] || CAMPANA_TIPO.asignada;
        const el = document.createElement('div');
        el.className = 'seg-aviso-vivo';
        el.style.setProperty('--c', tp.color);
        el.innerHTML = '<span class="seg-cp-ico" style="--c:' + tp.color + '"><i class="fas fa-' + tp.ico + '"></i></span>' +
            '<div class="seg-cp-txt"><b>' + esc(n.titulo) + '</b>' + (n.cuerpo ? '<span class="seg-cp-cuerpo">' + esc(n.cuerpo).replace(/\n/g, '<br>') + '</span>' : '') + '</div>' +
            '<div class="seg-aviso-vivo-acc">' + (n.tarea_id || n.tipo === 'resumen' ? '<button type="button" class="seg-aviso-vivo-ver">' + (n.tipo === 'entrega' ? 'Revisar' : n.tipo === 'prorroga' ? 'Responder' : 'Ver') + '</button>' : '') +
            '<button type="button" class="seg-aviso-vivo-x" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>';
        const quitar = () => { el.classList.add('is-sale'); setTimeout(() => el.remove(), 250); };
        el.querySelector('.seg-aviso-vivo-x').addEventListener('click', quitar);
        const ver = el.querySelector('.seg-aviso-vivo-ver');
        if (ver) ver.addEventListener('click', () => { quitar(); marcarLeidas([n.id]); if (n.tarea_id) irATarea(n.tarea_id); else irAHoy(); });
        caja.appendChild(el);
        setTimeout(quitar, 12000);
    }

    /* ---------- La casilla de «hecha» y la validación del Director ----------
       Quien no es admin, al palomear, entrega la tarea: queda «Por validar».
       El admin valida lo entregado (queda terminada) o lo regresa con sus
       observaciones; también puede cerrar directo lo que él mismo palomea. */
    function alternarHecha(t) {
        if (!t) return false;
        if (seEntregaSola(t)) {
            toast('Esta tarea se entrega sola cuando cada quien entregue su subtarea. Ábrela para entregar la tuya.', 'info');
            abrirTarea(t.id);
            return false;
        }
        if (t.estatus === 'por_validar') return meToca(t) ? validarTarea(t) : retirarEntrega(t);
        if (t.estatus === 'completada') return actualizar(t.id, { estatus: 'pendiente' });
        return actualizar(t.id, { estatus: 'completada' });
    }

    async function validarTarea(t) {
        if (!t || !meToca(t)) return false;
        if (!conCadenaPendiente(t)) return actualizar(t.id, { estatus: 'completada' });
        // Por niveles: el paso que toca. El Director, si no es su turno, puede validarla de una vez.
        const p = pasoActual(t);
        const yo = String(usuario().email || '').toLowerCase();
        const esSuTurno = yo && String(p.email || '').toLowerCase() === yo;
        let deUnaVez = false;
        if (esAdmin() && !esSuTurno) {
            const faltan = t.cadena.filter((x, i) => i >= t.cadena_paso && x.estado === 'pendiente' && String(x.email || '').toLowerCase() !== yo);
            const ok = await confirmar({
                tono: 'aviso', icono: 'stamp', iconoAceptar: 'stamp',
                titulo: '¿Validarla de una vez?',
                texto: 'Le toca a <b>' + esc(p.nombre || p.area) + '</b> (' + esc(NIVEL_CADENA[p.nivel] || 'Área') + ')' +
                    (faltan.length > 1 ? ' y después ' + (faltan.length - 1) + (faltan.length - 1 === 1 ? ' nivel más' : ' niveles más') : '') +
                    '. Si la validas ahora, queda terminada y esos pasos quedan como <b>saltados por ti</b>.',
                tarjeta: tarjetaTarea(t),
                aceptar: 'Validar de una vez', cancelar: 'Esperar a los niveles',
            });
            if (ok !== 'si') return false;
            deUnaVez = true;
        }
        return validarPaso(t, deUnaVez);
    }

    async function validarPaso(t, deUnaVez) {
        const c = await sb();
        indicador('guardando');
        const { data, error } = await c.rpc('seguimiento_validar_paso', { p_id: t.id, p_todo: Boolean(deUnaVez) });
        const fila = Array.isArray(data) ? data[0] : data;
        if (error || !fila) {
            indicador('error');
            toast('No se validó: ' + (error ? mensajeError(error) : 'la base no respondió.'), 'error');
            return false;
        }
        indicador('ok');
        const local = buscar(t.id) || t;
        Object.assign(local, fila);
        alCargo(local);
        if (local.estatus === 'completada') {
            bitacora(t.id, 'valido', {});
            const sig = await programarSiguiente(local);
            if (!sig) toast('«' + recortar(local.titulo, 48) + '» validada: queda como terminada.', 'ok');
        } else {
            const p = pasoActual(local);
            bitacora(t.id, 'valido_paso', { nivel: (t.cadena[t.cadena_paso] || {}).area || '', sigue: p ? (p.nombre || p.area) : '' });
            toast('Validaste tu parte. Ahora la revisa ' + (p ? (p.nombre || p.area) + ' (' + (NIVEL_CADENA[p.nivel] || 'Área') + ')' : 'el siguiente nivel') + '; ya se le avisó.', 'ok');
        }
        renderPronto();
        pintarDrawerSi(t.id, true);
        return true;
    }

    async function retirarEntrega(t) {
        const ok = await confirmar({
            tono: 'aviso', icono: 'rotate-left', iconoAceptar: 'rotate-left',
            titulo: '¿Retirar la entrega?',
            texto: 'La tarea vuelve a <b>En proceso</b> y deja de esperar la validación del Director.',
            tarjeta: tarjetaTarea(t),
            aceptar: 'Retirar entrega', cancelar: 'Dejarla entregada',
        });
        if (ok !== 'si') return false;
        return actualizar(t.id, { estatus: 'en_proceso' });
    }

    /** Deja un comentario en la tarea (y a la vista, si está abierta). */
    async function comentarEn(t, texto) {
        const c = await sb();
        const { data, error } = await c.from('seguimiento_comentarios')
            .insert({ tarea_id: t.id, autor: usuario().nombre, texto: texto.slice(0, C.LIMITES.comentario) }).select().single();
        if (error || !data) return false;
        state.nComent.set(t.id, (state.nComent.get(t.id) || 0) + 1);
        const dr = state.dr;
        if (dr && dr.id === t.id && Array.isArray(dr.comentarios) && !dr.comentarios.some(x => x.id === data.id)) { dr.comentarios.push(data); pintarTab(); }
        return true;
    }

    /* Incompleta: quien valida la revisó y le falta algo. El comentario es
       opcional; la base le avisa sola al responsable y a quien la entregó, en la
       campanita y en el teléfono, con el comentario (db/seguimiento_incompleta.sql).
       Si ya estaba incompleta, sirve para mandarle otro comentario. */
    async function marcarIncompleta(t) {
        if (!t) return false;
        if (!puedeValidar() && !meToca(t)) { toast('Sólo el Director o quien valida puede marcar una tarea como incompleta.', 'error'); return false; }
        if (!state.conIncompleta) { toast('Para usar «Incompleta» falta correr db/seguimiento_incompleta.sql en Supabase.', 'error'); return false; }
        const ya = t.estatus === 'incompleta';
        const nombres = [responsablesTxt(t), t.entregada_por].map(x => String(x || '').trim()).filter(Boolean);
        const aQuien = nombres.filter((n, i) => !nombres.slice(0, i).some(m => C.normalizar(m).includes(C.normalizar(n)))).join(' y ');
        const ok = await confirmar({
            tono: 'aviso', icono: 'circle-exclamation', iconoAceptar: 'paper-plane',
            titulo: ya ? 'Enviar otro comentario' : 'Marcar como incompleta',
            texto: aQuien
                ? 'El aviso les llega en automático, con tu comentario, a: <b>' + esc(aQuien) + '</b>.'
                : 'La tarea no tiene responsable: queda como incompleta, pero <b>no hay a quién avisarle</b>.',
            tarjeta: tarjetaTarea(t),
            campo: { placeholder: ya ? 'Escribe el nuevo comentario…' : '¿Qué falta? (opcional) Ej. Falta el oficio firmado…', requerido: ya, etiqueta: 'Comentario para el responsable' },
            aceptar: ya ? 'Enviar comentario' : 'Enviar como incompleta', cancelar: 'Cancelar',
        });
        if (ok !== 'si') return false;
        const nota = String(ultimoCampo || '').trim();
        if (ya && nota === String(t.incompleta_nota || '').trim()) { toast('Ese comentario ya se le había enviado.', 'error'); return false; }
        const hecho = await actualizar(t.id, { estatus: 'incompleta', incompleta_nota: nota || null, incompleta_por: usuario().nombre },
            { incompleta: true, bitacora: false, silencioso: true });
        if (!hecho) return false;
        bitacora(t.id, 'incompleta', nota ? { motivo: nota } : {});
        if (nota) await comentarEn(t, '⚠️ Incompleta: ' + nota);
        // La base ya pidió mandar el aviso; esto es por si pg_net no está.
        if (window.AifaPush && typeof window.AifaPush.despachar === 'function') window.AifaPush.despachar().catch(() => {});
        toast(aQuien ? (ya ? 'Comentario enviado' : 'Marcada como incompleta') + '. El aviso es para ' + aQuien + '.' : 'Marcada como incompleta. No tiene responsable a quién avisarle.', 'ok');
        renderPronto();
        pintarDrawerSi(t.id, true);
        return true;
    }

    /* Detenida: se pregunta qué la detiene. La base le avisa a quien valida, a quien
       la creó y a los responsables (db/seguimiento_avisos_prorroga.sql). Si ya estaba
       detenida, sirve para cambiar el motivo. */
    async function detenerTarea(t) {
        const ya = t.estatus === 'detenida';
        const ok = await confirmar({
            tono: 'aviso', icono: 'circle-pause', iconoAceptar: ya ? 'check' : 'circle-pause',
            titulo: ya ? '¿Qué la detiene?' : 'Poner como detenida',
            texto: ya ? 'El motivo se ve arriba de la tarea, para que se pueda destrabar.'
                : 'Di qué la detiene: se le avisa en automático a <b>quien valida el área</b>, a <b>quien la creó</b> y a los responsables, para que la puedan destrabar.',
            tarjeta: tarjetaTarea(t),
            campo: { placeholder: 'Ej. Falta que Finanzas autorice la compra…', requerido: true, etiqueta: 'Qué la detiene', valor: ya ? t.detenida_motivo || '' : '', max: 500 },
            aceptar: ya ? 'Guardar motivo' : 'Detener y avisar', cancelar: 'Cancelar',
        });
        if (ok !== 'si') return false;
        const motivo = String(ultimoCampo || '').trim();
        if (ya && motivo === String(t.detenida_motivo || '').trim()) return true;
        const hecho = await actualizar(t.id, { estatus: 'detenida', detenida_motivo: motivo }, { detenida: true, bitacora: false, silencioso: true });
        if (!hecho) return false;
        bitacora(t.id, 'detenida', { motivo });
        if (window.AifaPush && typeof window.AifaPush.despachar === 'function') window.AifaPush.despachar().catch(() => {});
        toast(ya ? 'Motivo guardado.' : 'Quedó como detenida. Ya se avisó para que la puedan destrabar.', 'ok');
        renderPronto();
        pintarDrawerSi(t.id, true);
        return true;
    }
    async function destrabarTarea(t) {
        const hecho = await actualizar(t.id, { estatus: 'en_proceso' }, { silencioso: true });
        if (hecho) toast('Destrabada: vuelve a «En proceso».', 'ok');
        return hecho;
    }

    async function regresarTarea(t) {
        if (!t || !(puedeValidar() || meToca(t))) return false;
        const ok = await confirmar({
            tono: 'aviso', icono: 'reply', iconoAceptar: 'reply',
            titulo: 'Regresar para corrección',
            texto: 'La tarea vuelve a <b>En proceso</b>. Escribe qué falta o qué hay que corregir: queda como comentario en la tarea, con tu nombre.',
            tarjeta: tarjetaTarea(t),
            campo: { placeholder: 'Ej. Falta el oficio firmado; la evidencia no corresponde a la subtarea 2…', requerido: true, etiqueta: 'Qué falta' },
            aceptar: 'Regresar', cancelar: 'Cancelar',
        });
        if (ok !== 'si') return false;
        const motivo = String(ultimoCampo || '').trim();
        const hecho = await actualizar(t.id, { estatus: 'en_proceso' }, { bitacora: false, silencioso: true });
        if (!hecho) return false;
        bitacora(t.id, 'regreso', { motivo });
        await comentarEn(t, '↩ Regresada para corrección: ' + motivo);
        toast('Regresada' + (t.responsable ? ' a ' + t.responsable : '') + ' con tus observaciones.', 'ok');
        renderPronto();
        return true;
    }

    /* Una renovación completada deja programada la siguiente, con su ciclo. */
    async function programarSiguiente(t, opts) {
        if (t.siguiente_id) return null;
        const datos = C.siguienteOcurrencia(t);
        if (!datos) return null;
        const nueva = await crearEnBase(datos, { origen: t });
        if (!nueva) return null;
        await actualizar(t.id, { siguiente_id: nueva.id }, { bitacora: false, silencioso: true });
        bitacora(t.id, 'recurrencia', { fecha: nueva.fecha_limite, folio: C.folio(nueva) });
        if (opts && opts.silencioso) return nueva;
        const que = t.tipo === 'certificado' ? 'renovación del certificado' : t.tipo === 'renovacion' ? 'renovación' : 'ocurrencia';
        toast('Completada. La siguiente ' + que + ' quedó programada para el ' + C.fechaLarga(nueva.fecha_limite) + '.', 'ok',
            { texto: 'Abrir', fn: () => abrirTarea(nueva.id) });
        return nueva;
    }

    function bitacora(tareaId, accion, detalle) {
        sb().then(c => c && c.from('seguimiento_actividad').insert({ tarea_id: tareaId, autor: usuario().nombre, accion, detalle: detalle || {} }))
            .then(r => {
                if (r && r.error) console.warn('[Seguimiento] Bitácora:', r.error.message);
                const dr = state.dr;
                if (dr && dr.id === tareaId && dr.tab === 'actividad') cargarActividad(tareaId);
            })
            .catch(() => {});
    }

    async function eliminarTarea(id) {
        const t = buscar(id);
        if (!t) return;
        if (!puedeEliminar()) { toast('Sólo un admin de Seguimiento o quien valida puede eliminar tareas. Si ya no aplica, márcala como Cancelada.', 'error'); return; }
        const nComent = state.nComent.get(id) || 0;
        const nEvid = C.rutasDeArchivos(t).length;
        const nSubs = (t.checklist || []).length;
        const decision = await confirmar({
            tono: 'peligro', icono: 'trash-can',
            titulo: '¿Eliminar esta tarea definitivamente?',
            texto: 'Se borra de Seguimiento para todos. <b>No se puede deshacer.</b> En el Historial queda quién la eliminó, cuándo y cómo estaba.',
            tarjeta: tarjetaTarea(t),
            lista: [
                { ico: 'comments', txt: nComent ? plural(nComent, 'comentario', 'comentarios') : 'Sus comentarios' },
                { ico: 'clock-rotate-left', txt: 'Su bitácora de actividad' },
                { ico: 'paperclip', txt: nEvid ? plural(nEvid, 'archivo', 'archivos') + ' (evidencias y de sus subtareas)' : 'Sus evidencias' },
            ].concat(nSubs ? [{ ico: 'list-check', txt: plural(nSubs, 'subtarea', 'subtareas') }] : []),
            alterno: t.estatus !== 'cancelada' && puedeEditar() ? {
                titulo: '¿Sólo ya no aplica?',
                texto: 'Márcala como Cancelada: deja de contar como pendiente y se conserva todo su historial.',
                boton: 'Cancelarla en su lugar', icono: 'ban',
            } : null,
            aceptar: 'Eliminar definitivamente', cancelar: 'No, conservarla',
        });
        if (decision === 'alterno') {
            const hecho = await actualizar(id, { estatus: 'cancelada' });
            if (hecho) toast('Tarea marcada como Cancelada; se conservó todo.', 'ok');
            return;
        }
        if (decision !== 'si') return;
        const c = await sb();
        const rutas = C.rutasDeArchivos(t);
        // .select(): si la base no lo permite, no da error, sólo no borra nada.
        const { data, error } = await c.from('seguimiento_tareas').delete().eq('id', id).select('id');
        if (error) { toast('No se pudo eliminar: ' + errTxt(error), 'error'); return; }
        if (Array.isArray(data) && !data.length) {
            toast('La base no permitió eliminarla: sólo un admin de Seguimiento o quien valida esa área puede eliminar tareas.', 'error');
            return;
        }
        if (rutas.length) c.storage.from(BUCKET).remove(rutas).catch(() => {});
        state.tareas = state.tareas.filter(x => x.id !== id);
        cerrarDrawer(true);
        renderPronto();
        toast('Tarea eliminada.', 'ok');
    }

    /* ==========================================================================
       Filtros y alcance
       ========================================================================== */
    /** Las tareas del espacio a la vista (Diarias o Agenda). */
    function delEspacio() {
        return state.conDiarias ? state.tareas.filter(t => C.claseDe(t) === state.espacio) : state.tareas;
    }
    const enDiarias = () => state.conDiarias && state.espacio === 'diaria';
    const tareasAgenda = () => (state.conDiarias ? state.tareas.filter(t => C.claseDe(t) === 'agenda') : state.tareas);
    function alcance() {
        // Todo lo que entra en subdirección, búsqueda y filtros de detalle, sin
        // importar estatus ni vencimiento: base de indicadores y resumen.
        return C.filtrar(delEspacio(), Object.assign({}, state.filtros, { situacion: '', estatus: [], verCerradas: true }), hoy());
    }
    function visibles() {
        return C.ordenar(C.filtrar(delEspacio(), state.filtros, hoy()), state.orden.campo, state.orden.asc);
    }
    function nFiltrosDetalle() {
        const f = state.filtros;
        return f.estatus.length + f.prioridades.length + f.tipos.length + (f.situacion ? 1 : 0) + (f.responsable ? 1 : 0);
    }
    const hayFiltros = () => Boolean(state.filtros.texto) || nFiltrosDetalle() > 0;
    function limpiarFiltros() {
        // También regresa a «Todas» las subdirecciones: las tarjetas de arriba filtran igual que el menú.
        Object.assign(state.filtros, { texto: '', subdirecciones: [], estatus: [], prioridades: [], tipos: [], responsable: '', situacion: '' });
        const q = $('seg-q');
        if (q) q.value = '';
        renderTodo();
    }
    const subdirUnica = () => state.filtros.subdirecciones.length === 1 ? state.filtros.subdirecciones[0] : (areaRestringida() ? state.area.subdireccion : '');

    /* ==========================================================================
       Pintado general
       ========================================================================== */
    function renderPronto() {
        programarMando();
        if (!seccionActiva()) { state.sucio = true; return; }
        if (state.pintando) return;
        state.pintando = raf(() => { state.pintando = 0; renderTodo(); });
    }

    function renderTodo() {
        if (!$('seg-body') || !state.cargado) return;
        state.sucio = false;
        if ($('seg-hoy')) $('seg-hoy').textContent = textoHoy();
        pintarEspacios();
        if (enDiarias()) pintarKpisDia(); else pintarKpis();
        pintarChips();
        pintarValidar();
        if ($('seg-prorrogas')) $('seg-prorrogas').innerHTML = state.conPlazo ? extra.htmlPorResponder() : '';
        if (enDiarias()) { const al = $('seg-alerta'); if (al) { al.className = 'seg-alerta'; al.innerHTML = ''; } } else pintarAlerta();
        pintarHerramientas();
        pintarVista();
        if (junta && junta.abierta()) junta.refrescar();
    }

    function pintarHerramientas() {
        const dia = enDiarias();
        pintarNavMovil();
        if ($('seg-views')) $('seg-views').hidden = dia;
        document.querySelectorAll('#seg-views .seg-view').forEach(b => {
            const on = b.dataset.vista === state.vista;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        const ag = $('seg-btn-agrupar');
        if (ag) {
            ag.hidden = dia || state.vista !== 'lista';
            const a = C.AGRUPACIONES.find(x => x.clave === state.agrupar);
            $('seg-agrupar-txt').textContent = a ? (a.clave === 'ninguno' ? 'Sin agrupar' : 'Por ' + a.nombre.toLowerCase()) : '';
        }
        const ce = $('seg-btn-cerradas');
        if (ce) {
            ce.classList.toggle('is-on', state.filtros.verCerradas);
            ce.querySelector('i').className = 'fas fa-' + (state.filtros.verCerradas ? 'eye' : 'eye-slash');
            ce.dataset.tip = state.filtros.verCerradas ? 'Ocultar cerradas' : 'Mostrar cerradas';
            ce.dataset.tipSub = state.filtros.verCerradas ? 'Deja a la vista sólo lo que sigue abierto.' : 'Incluye también las completadas y canceladas.';
            ce.hidden = dia || state.vista === 'resumen';
        }
        const n = nFiltrosDetalle();
        const badge = $('seg-nfiltros');
        if (badge) { badge.hidden = !n; badge.textContent = n; }
        $('seg-btn-filtros')?.classList.toggle('is-on', n > 0);
        const lim = $('seg-btn-limpiar');
        if (lim) lim.hidden = !hayFiltros() && !state.filtros.subdirecciones.length;
    }

    function pintarKpis() {
        const el = $('seg-kpis');
        if (!el) return;
        const f = state.filtros;
        const s = C.estadisticas(alcance(), hoy());
        const enCurso = ['en_proceso', 'en_revision', 'detenida', 'incompleta'];
        const igual = (a, b) => a.length === b.length && a.every(x => b.includes(x));
        const kpis = [
            { id: 'abiertas', lbl: 'Pendientes', ico: 'list-check', c: '#12304f', val: s.abiertas,
              sub: s.pendientes + ' sin iniciar · ' + s.en_proceso + ' en curso', on: !f.situacion && !f.estatus.length,
              ayuda: 'Todo lo que sigue abierto. Clic para ver la lista completa.' },
            { id: 'vencidas', lbl: 'Vencidas', ico: 'triangle-exclamation', c: '#dc2626', val: s.vencidas,
              sub: s.vencidas ? 'Requieren atención hoy' : 'Nada vencido', on: f.situacion === 'vencida',
              ayuda: 'Su fecha límite ya pasó y siguen abiertas. Clic para ver sólo esas.' },
            { id: 'por_vencer', lbl: 'Por vencer', ico: 'hourglass-half', c: '#d97706', val: s.por_vencer,
              sub: 'Dentro de su plazo de aviso', on: f.situacion === 'por_vencer',
              ayuda: 'Vencen pronto: ya entraron en los días de aviso de cada tarea. Clic para verlas.' },
            { id: 'en_curso', lbl: 'En curso', ico: 'circle-half-stroke', c: '#2b77b8', val: s.en_proceso,
              sub: 'En proceso, revisión, detenidas o incompletas', on: igual(f.estatus, enCurso),
              ayuda: 'Ya se empezaron pero no se terminan. Clic para verlas.' },
            { id: 'completadas', lbl: 'Completadas', ico: 'circle-check', c: '#16a34a', val: s.completadas,
              sub: s.completadas_mes + ' este mes' + (s.por_validar ? ' · ' + s.por_validar + ' por validar' : ''), on: igual(f.estatus, ['completada']),
              ayuda: 'Tareas palomeadas como hechas. Clic para verlas.' },
            { id: 'cumplimiento', lbl: 'A tiempo', ico: 'bullseye', c: '#0e7f96', val: s.cumplimiento == null ? '—' : s.cumplimiento + '%',
              sub: s.con_fecha_cerradas ? s.a_tiempo + ' de ' + s.con_fecha_cerradas + ' cerradas en fecha' : 'Aún sin cierres con fecha', on: false,
              ayuda: 'De las que se cerraron con fecha límite, cuántas se hicieron a tiempo. Clic para ver el resumen.' },
        ];
        el.innerHTML = kpis.map(k =>
            '<button type="button" class="seg-kpi' + (k.on ? ' is-active' : '') + '" style="--c:' + k.c + '" data-kpi="' + k.id + '"' +
            tip(k.lbl + ': ' + k.val, k.ayuda, { c: k.c }) + '>' +
            '<span class="seg-kpi-ico"><i class="fas fa-' + k.ico + '"></i></span>' +
            '<span class="seg-kpi-txt"><span class="seg-kpi-lbl">' + k.lbl + '</span>' +
            '<span class="seg-kpi-val">' + esc(k.val) + '</span><span class="seg-kpi-sub">' + esc(k.sub) + '</span></span></button>').join('');
    }

    /* ==========================================================================
       Espacios: Diarias y Agenda
       ========================================================================== */
    function pintarEspacios() {
        const el = $('seg-espacios');
        if (!el) return;
        if (!state.conDiarias) {
            el.hidden = !esAdmin();
            el.innerHTML = esAdmin() ? '<div class="seg-esp-falta"><i class="fas fa-sun"></i><span><b>Diarias y Agenda.</b> Para separar el día a día de lo que va por agenda, ' +
                'falta correr <code>db/seguimiento_diarias.sql</code> en Supabase (SQL Editor → Run).</span></div>' : '';
            return;
        }
        el.hidden = false;
        const h = hoy();
        el.innerHTML = C.CLASES.map(c => {
            const lista = state.tareas.filter(t => C.claseDe(t) === c.clave);
            const abiertas = lista.filter(t => C.estaAbierta(t) && t.estatus !== 'por_validar');
            const atrasadas = abiertas.filter(t => t.fecha_limite && t.fecha_limite < h).length;
            const porValidar = puedeValidar() ? lista.filter(t => t.estatus === 'por_validar').length : 0;
            const sub = c.clave === 'diaria'
                ? plural(abiertas.filter(t => t.fecha_limite === h).length, 'para hoy', 'para hoy') + (atrasadas ? ' · ' + plural(atrasadas, 'atrasada', 'atrasadas') : '')
                : plural(abiertas.length, 'abierta', 'abiertas') + (atrasadas ? ' · ' + plural(atrasadas, 'vencida', 'vencidas') : '');
            const on = state.espacio === c.clave;
            return '<button type="button" class="seg-esp is-' + c.clave + (on ? ' is-on' : '') + '" role="tab" aria-selected="' + on + '" data-espacio="' + c.clave + '"' +
                tip(c.nombre, c.ayuda, { ico: c.icono }) + '>' +
                '<span class="seg-esp-ico"><i class="fas fa-' + c.icono + '"></i>' + (atrasadas ? '<span class="seg-esp-alerta" aria-hidden="true"></span>' : '') + '</span>' +
                '<span class="seg-esp-txt"><b>' + esc(c.nombre) + '</b><small>' + esc(sub) + '</small></span>' +
                (porValidar ? '<span class="seg-esp-val"' + tip(plural(porValidar, 'tarea espera', 'tareas esperan') + ' tu validación', 'En ' + c.nombre + '.', { ico: 'stamp', c: '#0e7f96' }) + '><i class="fas fa-stamp"></i>' + porValidar + '</span>' : '') +
                '</button>';
        }).join('');
    }

    function cambiarEspacio(clave) {
        if (!state.conDiarias || (clave !== 'diaria' && clave !== 'agenda') || clave === state.espacio) return;
        state.espacio = clave;
        Object.assign(state.filtros, { situacion: '', estatus: [] });
        guardarPrefs();
        renderTodo();
    }

    /** Indicadores de Diarias: lo de hoy, lo atrasado, lo entregado y lo hecho. */
    function pintarKpisDia() {
        const el = $('seg-kpis');
        if (!el) return;
        const h = hoy();
        const d = C.agendaDelDia(alcance(), h);
        const rutinas = alcance().filter(t => C.estaAbierta(t) && C.diasRecurrencia(t)).length;
        const kpis = [
            { id: 'hoy', lbl: 'Para hoy', ico: 'sun', c: '#d97706', val: d.hoy.length, sub: d.manana.length ? plural(d.manana.length, 'más mañana', 'más mañana') : 'Lo que toca hoy' },
            { id: 'atrasadas', lbl: 'Atrasadas', ico: 'triangle-exclamation', c: '#dc2626', val: d.atrasadas.length, sub: d.atrasadas.length ? 'De días anteriores' : 'Nada atrasado' },
            { id: 'semana', lbl: 'Esta semana', ico: 'calendar-week', c: '#2b77b8', val: d.semana.length, sub: 'Los próximos 7 días' },
            { id: 'entregadas', lbl: 'Entregadas', ico: 'stamp', c: '#0e7f96', val: d.entregadas.length, sub: puedeValidar() ? 'Esperan tu validación' : 'Esperan validación' },
            { id: 'hechas', lbl: 'Hechas hoy', ico: 'circle-check', c: '#16a34a', val: d.hechas.length, sub: 'Validadas hoy' },
            { id: 'rutinas', lbl: 'Rutinas', ico: 'repeat', c: '#0f766e', val: rutinas, sub: 'Se repiten solas' },
        ];
        el.innerHTML = kpis.map(k =>
            '<button type="button" class="seg-kpi" style="--c:' + k.c + '" data-kpi="dia:' + k.id + '"' + tip(k.lbl + ': ' + k.val, 'Clic para ir a esa parte.', { c: k.c }) + '>' +
            '<span class="seg-kpi-ico"><i class="fas fa-' + k.ico + '"></i></span>' +
            '<span class="seg-kpi-txt"><span class="seg-kpi-lbl">' + k.lbl + '</span>' +
            '<span class="seg-kpi-val">' + k.val + '</span><span class="seg-kpi-sub">' + esc(k.sub) + '</span></span></button>').join('');
    }

    /** El área con la que se capturan los pendientes del día (la última elegida, si se puede). */
    function sdDiaria() {
        const permitidas = C.subdireccionesPermitidas(state.area);
        if (state.diaAdd.sd && permitidas.includes(state.diaAdd.sd)) return state.diaAdd.sd;
        return subdirUnica() || (permitidas.includes('DO') ? 'DO' : permitidas[0]);
    }

    const DIA_PARA = { hoy: { txt: 'Hoy', ico: 'sun' }, manana: { txt: 'Mañana', ico: 'cloud-sun' }, sin: { txt: 'Sin fecha', ico: 'inbox' } };

    function htmlDiaAgregar() {
        const a = state.diaAdd;
        const sd = C.SUBDIR[sdDiaria()] || { corto: '—', color: '#64748b' };
        const para = DIA_PARA[a.para] || DIA_PARA.hoy;
        return '<div class="seg-dia-add">' +
            '<i class="fas fa-plus seg-dia-add-ico"></i>' +
            '<input type="text" id="seg-dia-nueva" maxlength="' + C.LIMITES.titulo + '" value="' + esc(a.texto) + '" placeholder="Agregar un pendiente del día… y Enter" aria-label="Nuevo pendiente del día" autocomplete="off">' +
            '<div class="seg-dia-ops">' +
              '<button type="button" class="seg-dia-op" data-accion="dia-op" data-dia="para"' + tip('¿Para cuándo?', 'Hoy, mañana o sin fecha.', { ico: 'calendar' }) + '><i class="fas fa-' + para.ico + '"></i>' + para.txt + '</button>' +
              '<button type="button" class="seg-dia-op" data-accion="dia-op" data-dia="sd" style="--c:' + sd.color + '"' + tip('¿De qué área?', 'Subdirección a la que se le asigna.', { ico: 'sitemap' }) + '><span class="seg-chip-dot"></span>' + esc(sd.corto) + '</button>' +
              '<button type="button" class="seg-dia-op' + (a.rutina ? ' is-on' : '') + '" data-accion="dia-op" data-dia="rutina"' + tip('¿Se repite?', 'Para rutinas: revisar el parte, firmar la bitácora… La siguiente se programa sola al entregarla.', { ico: 'repeat' }) + '>' +
                '<i class="fas fa-repeat"></i>' + (a.rutina ? esc(C.RECU[a.rutina].nombre) : 'Una vez') + '</button>' +
            '</div></div>';
    }

    const DIA_CORTO = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const diaYFecha = iso => { const d = C.deISO(iso); return d ? DIA_CORTO[d.getDay()] + ' ' + C.fechaCorta(iso).replace(/ \d{2}$/, '') : ''; };

    function htmlDiaItem(t, h, sec) {
        const sd = C.SUBDIR[t.subdireccion];
        const ck = C.avanceChecklist(t);
        const nC = state.nComent.get(t.id) || 0;
        const prio = C.PRIO[t.prioridad] || C.PRIO.normal;
        const cuando = sec === 'atrasadas' ? C.relativo(t.fecha_limite, h)
            : sec === 'semana' || sec === 'despues' ? diaYFecha(t.fecha_limite)
            : sec === 'entregadas' ? (t.entregada_en ? 'entregada ' + hace(t.entregada_en) : 'entregada')
            : '';
        const meta = [
            sd ? '<span class="seg-dia-sd" style="--c:' + sd.color + '"><i aria-hidden="true"></i>' + esc(sd.corto) + '</span>' : '',
            C.seRepite(t) ? '<span' + tipRepeticion(t) + '><i class="fas fa-repeat"></i>' + esc(C.nombreRecurrencia(t)) + '</span>' : '',
            ck.total ? '<span' + tipSubtareas(t) + '><i class="fas fa-list-check"></i>' + ck.hechos + '/' + ck.total + '</span>' : '',
            nC ? '<span><i class="far fa-comment"></i>' + nC + '</span>' : '',
            t.prioridad === 'urgente' || t.prioridad === 'alta' ? '<span class="seg-dia-prio" style="--c:' + prio.color + '"><i class="fas fa-flag"></i>' + esc(prio.nombre) + '</span>' : '',
        ].filter(Boolean);
        return '<div class="seg-dia-item is-' + sec + (C.estaAbierta(t) ? '' : ' is-cerrada') + marcaAbierta(t.id) + '" data-id="' + t.id + '" tabindex="0">' +
            htmlHecho(t, puedeEditar() ? '' : ' disabled', true) +
            '<div class="seg-dia-main"><span class="seg-dia-tit">' + esc(t.titulo) + '</span>' +
              (meta.length ? '<span class="seg-dia-meta">' + meta.join('') + '</span>' : '') + '</div>' +
            (cuando ? '<span class="seg-dia-cuando">' + esc(cuando) + '</span>' : '') +
            avatarT(t, true) + '</div>';
    }

    /** Diarias: lo del día como una agenda personal. */
    function htmlDiarias(h) {
        const d = C.agendaDelDia(alcance(), h);
        const sec = (clave, titulo, icono, lista, o) => {
            const op = o || {};
            if (!lista.length && !op.siempre) return '';
            return '<section class="seg-dia-sec is-' + clave + '" id="seg-dia-' + clave + '">' +
                '<h4 class="seg-dia-h"><i class="fas fa-' + icono + '"></i>' + titulo + (op.fecha ? '<small>' + esc(op.fecha) + '</small>' : '') +
                  '<span class="seg-dia-n">' + lista.length + '</span></h4>' +
                (lista.length ? '<div class="seg-dia-lista">' + lista.map(t => htmlDiaItem(t, h, clave)).join('') + '</div>'
                    : '<div class="seg-dia-vacio">' + (op.vacio || 'Nada aquí.') + '</div>') +
                '</section>';
        };
        const nada = !Object.values(d).some(l => l.length);
        return '<div class="seg-dia">' +
            (puedeEditar() ? htmlDiaAgregar() : '') +
            (nada && !hayFiltros()
                ? '<div class="seg-dia-bienvenida"><i class="fas fa-sun"></i><div><b>Tu día, en un solo lugar.</b>' +
                    '<span>Anota aquí los pendientes cortos y las rutinas (revisar el parte, firmar la bitácora…). Lo que tiene seguimiento formal —órdenes, compromisos, renovaciones— va en <b>Agenda</b>.</span></div></div>'
                : '') +
            sec('atrasadas', 'Atrasadas', 'triangle-exclamation', d.atrasadas) +
            sec('hoy', 'Hoy', 'sun', d.hoy, { siempre: !nada, fecha: textoHoy(), vacio: d.atrasadas.length ? 'Nada más para hoy: ponte al corriente con lo atrasado.' : 'Nada pendiente para hoy.' }) +
            sec('manana', 'Mañana', 'cloud-sun', d.manana) +
            sec('semana', 'Esta semana', 'calendar-week', d.semana) +
            sec('despues', 'Más adelante', 'calendar', d.despues) +
            sec('sinFecha', 'Sin fecha', 'inbox', d.sinFecha) +
            sec('entregadas', puedeValidar() ? 'Entregadas · por validar' : 'Entregadas · esperan validación', 'stamp', d.entregadas) +
            sec('hechas', 'Hechas hoy', 'circle-check', d.hechas) +
            '</div>';
    }

    async function crearDiaria(input) {
        const titulo = String(input.value || '').trim().slice(0, C.LIMITES.titulo);
        if (!titulo) return;
        const a = state.diaAdd;
        const h = hoy();
        let fecha = a.para === 'manana' ? C.sumarDias(h, 1) : a.para === 'sin' ? null : h;
        if (a.rutina && !fecha) fecha = h;                        // una rutina necesita su día
        if (a.rutina === 'laborable') while (!C.esLaborable(fecha)) fecha = C.sumarDias(fecha, 1);
        const sd = sdDiaria();
        input.disabled = true;
        const nueva = await crearEnBase({
            titulo, clase: 'diaria', tipo: 'tarea', prioridad: 'normal', estatus: 'pendiente',
            subdireccion: sd, gerencia: (state.area.tipo === 'gerencia' && sd === state.area.subdireccion) ? state.area.gerencia : null,
            fecha_limite: fecha, recurrencia: a.rutina || 'ninguna', aviso_dias: 0,
        });
        input.disabled = false;
        if (!nueva) { input.focus(); return; }
        a.texto = '';
        renderTodo();
        $('seg-dia-nueva')?.focus();
        destellar(nueva.id);
    }

    function menuDia(el) {
        const a = state.diaAdd;
        const cambiar = fn => v => { fn(v); guardarPrefs(); renderTodo(); $('seg-dia-nueva')?.focus(); };
        if (el.dataset.dia === 'para') {
            return menuSimple(el, '¿Para cuándo?', Object.keys(DIA_PARA).map(k => ({ valor: k, texto: DIA_PARA[k].txt, icono: DIA_PARA[k].ico })), a.para, cambiar(v => { a.para = v; }));
        }
        if (el.dataset.dia === 'sd') {
            const permitidas = C.subdireccionesPermitidas(state.area);
            return menuSimple(el, '¿De qué área?', C.SUBDIRECCIONES.filter(x => permitidas.includes(x.clave))
                .map(x => ({ valor: x.clave, texto: x.nombre, icono: x.icono, color: x.color })), sdDiaria(), cambiar(v => { a.sd = v; }));
        }
        const op = [{ valor: '', texto: 'Una vez', icono: 'minus' }].concat(['diaria', 'laborable', 'semanal'].map(k => ({ valor: k, texto: C.RECU[k].nombre, icono: 'repeat' })));
        return menuSimple(el, '¿Se repite?', op, a.rutina, cambiar(v => { a.rutina = v; }));
    }

    function clicKpi(id) {
        if (String(id).startsWith('dia:')) {
            const s = document.getElementById('seg-dia-' + id.slice(4));
            if (s && typeof s.scrollIntoView === 'function') s.scrollIntoView({ block: 'start', behavior: 'smooth' });
            return;
        }
        const f = state.filtros;
        const enCurso = ['en_proceso', 'en_revision', 'detenida', 'incompleta'];
        if (id === 'cumplimiento') { state.vista = 'resumen'; guardarPrefs(); renderTodo(); return; }
        if (state.vista === 'resumen') state.vista = 'lista';
        if (id === 'abiertas') { f.situacion = ''; f.estatus = []; }
        else if (id === 'vencidas' || id === 'por_vencer') { f.estatus = []; f.situacion = f.situacion === id ? '' : id; }
        else if (id === 'en_curso') { f.situacion = ''; f.estatus = f.estatus.length === enCurso.length &&f.estatus.every(x => enCurso.includes(x)) ? [] : enCurso.slice(); }
        else if (id === 'completadas') { f.situacion = ''; f.estatus = f.estatus.length === 1 && f.estatus[0] === 'completada' ? [] : ['completada']; }
        guardarPrefs();
        renderTodo();
    }

    function pintarChips() {
        const el = $('seg-chips');
        if (!el) return;
        const base = C.filtrar(delEspacio(), Object.assign({}, state.filtros, { subdirecciones: [], situacion: '', estatus: [], verCerradas: false }), hoy());
        if (areaRestringida()) {
            const sd = C.SUBDIR[state.area.subdireccion] || {};
            el.innerHTML = '<span class="seg-area-tag" style="--c:' + (sd.color || '#12304f') + '"' + tip('Tu área en Seguimiento', explicarArea(), { ico: 'lock' }) + '>' +
                '<i class="fas fa-' + (state.area.tipo === 'gerencia' ? 'building' : (sd.icono || 'sitemap')) + '"></i>' +
                '<span class="seg-area-tag-k">Tu área</span>' + esc(C.nombreAlcanceArea(state.area)) +
                (state.area.tipo === 'gerencia' ? '<span class="seg-area-tag-sd">' + esc(sd.corto || '') + '</span>' : '') +
                '<span class="seg-chip-n">' + base.length + '</span></span>';
            return;
        }
        const sel = state.filtros.subdirecciones;
        el.innerHTML = '<button type="button" class="seg-chip' + (sel.length ? '' : ' is-on') + '" data-sd="" style="--c:#12304f"' +
            tip('Todas las subdirecciones', plural(base.length, 'tarea abierta', 'tareas abiertas'), { ico: 'layer-group' }) + '>' +
            '<i class="fas fa-layer-group" style="color:var(--seg-accent)"></i>Todas<span class="seg-chip-n">' + base.length + '</span></button>' +
            C.SUBDIRECCIONES.map(s => {
                const delSd = base.filter(t => t.subdireccion === s.clave);
                const n = delSd.length;
                const venc = delSd.filter(t => C.situacion(t, hoy()) === 'vencida').length;
                return '<button type="button" class="seg-chip' + (sel.includes(s.clave) ? ' is-on' : '') + '" data-sd="' + s.clave + '" style="--c:' + s.color + '"' +
                    tip(s.nombre, plural(n, 'abierta', 'abiertas') + (venc ? ' · ' + plural(venc, 'vencida', 'vencidas') : '') + '. Clic para ver sólo esta; puedes elegir varias.', { c: s.color }) + '>' +
                    '<span class="seg-chip-dot"></span>' + esc(s.corto) + '<span class="seg-chip-n">' + n + '</span></button>';
            }).join('');
    }

    /** Para quien valida: cuántas tareas entregadas esperan su validación. */
    function pintarValidar() {
        const el = $('seg-validar');
        if (!el) return;
        // Con la validación por niveles, también a quien le toca un paso aunque no sea validador.
        if (!puedeValidar() && !state.tareas.some(esMiTurno)) { el.innerHTML = ''; return; }
        if (!state.conValidacion) {
            if (!esAdmin()) { el.innerHTML = ''; return; }
            el.innerHTML = '<i class="fas fa-stamp"></i><div class="seg-alerta-txt"><b>Validación del Director.</b> Para que lo que se marca como hecho espere tu visto bueno, ' +
                'falta correr <code>db/seguimiento_validacion.sql</code> en Supabase (SQL Editor → Run).</div>';
            return;
        }
        const lista = alcance().filter(esMiTurno)
            .sort((a, b) => String(a.entregada_en || '').localeCompare(String(b.entregada_en || '')));
        if (!lista.length) { el.innerHTML = ''; return; }
        const primera = lista[0];
        el.innerHTML = '<i class="fas fa-stamp"></i><div class="seg-alerta-txt"><b>' + plural(lista.length, 'tarea entregada espera', 'tareas entregadas esperan') + ' tu validación.</b> ' +
            'La más antigua: «' + esc(recortar(primera.titulo, 64)) + '»' + (primera.entregada_por ? ', de ' + esc(primera.entregada_por) : '') +
            (primera.entregada_en ? ' (' + esc(hace(primera.entregada_en)) + ')' : '') + '.</div>' +
            '<button type="button" class="seg-btn seg-btn-sm seg-btn-validar" data-validar="ver"><i class="fas fa-list-check"></i>Revisar' + (lista.length > 1 ? ' las ' + lista.length : '') + '</button>';
    }

    function pintarAlerta() {
        const el = $('seg-alerta');
        if (!el) return;
        const h = hoy();
        const lista = alcance().filter(C.estaAbierta);
        const venc = lista.filter(t => C.situacion(t, h) === 'vencida').sort((a, b) => (a.fecha_limite < b.fecha_limite ? -1 : 1));
        const pronto = lista.filter(t => ['vence_hoy', 'por_vencer'].includes(C.situacion(t, h)));
        el.className = 'seg-alerta';
        if (venc.length) {
            const peor = venc[0];
            el.innerHTML = '<i class="fas fa-triangle-exclamation"></i><div class="seg-alerta-txt"><b>' + plural(venc.length, 'tarea vencida', 'tareas vencidas') + '</b>' +
                (pronto.length ? ' y ' + plural(pronto.length, 'por vencer', 'por vencer') : '') +
                '. La más atrasada: «' + esc(recortar(peor.titulo, 70)) + '» (' + esc(C.relativo(peor.fecha_limite, h)) + ').</div>' +
                '<button type="button" class="seg-btn seg-btn-sm" data-alerta="vencida"><i class="fas fa-eye"></i>Ver vencidas</button>';
        } else if (pronto.length) {
            el.classList.add('is-warn');
            el.innerHTML = '<i class="fas fa-hourglass-half"></i><div class="seg-alerta-txt"><b>' + plural(pronto.length, 'tarea', 'tareas') + '</b> dentro de su plazo de aviso. Buen momento para recordar al responsable.</div>' +
                '<button type="button" class="seg-btn seg-btn-sm" data-alerta="por_vencer"><i class="fas fa-eye"></i>Ver</button>';
        } else {
            el.innerHTML = '';
        }
    }

    function pintarVista() {
        const body = $('seg-body');
        if (!body) return;
        // Si se estaba escribiendo una tarea rápida, se conserva tras repintar.
        const act = document.activeElement;
        const rapida = act && body.contains(act) && act.dataset && act.dataset.add != null
            ? { clave: act.dataset.add, valor: act.value, pos: act.selectionStart } : null;
        const h = hoy();
        const centroAntes = state.vista === 'cronograma' ? centroGantt(body) : null;
        if (enDiarias()) body.innerHTML = htmlDiarias(h);
        else if (!state.tareas.length && state.vista !== 'resumen') {
            body.innerHTML = vacioInicial();
        } else if (state.vista === 'tablero') body.innerHTML = htmlTablero(h);
        else if (state.vista === 'calendario') body.innerHTML = htmlCalendario(h);
        else if (state.vista === 'cronograma') body.innerHTML = htmlCronograma(h);
        else if (state.vista === 'resumen') body.innerHTML = htmlResumen(h);
        else body.innerHTML = htmlLista(h);
        if (state.vista === 'cronograma') centrarGantt(body, centroAntes, h);
        if (rapida) {
            const inp = body.querySelector('input[data-add="' + cssEsc(rapida.clave) + '"]');
            if (inp) { inp.value = rapida.valor; inp.focus(); try { inp.setSelectionRange(rapida.pos, rapida.pos); } catch (_) { /* nada */ } }
        }
    }

    function vacioInicial() {
        const ideas = [
            { tipo: 'certificado', titulo: 'Renovación de certificado', ico: 'certificate', recurrencia: 'anual', aviso: 60 },
            { tipo: 'renovacion', titulo: 'Renovación de contrato de servicio', ico: 'rotate', recurrencia: 'anual', aviso: 90 },
            { tipo: 'orden', titulo: 'Orden de la Dirección', ico: 'bullhorn', recurrencia: 'ninguna', aviso: 3 },
            { tipo: 'compromiso', titulo: 'Compromiso de comité', ico: 'handshake', recurrencia: 'ninguna', aviso: 7 },
        ];
        return '<div class="seg-empty"><div class="seg-empty-ico"><i class="fas fa-list-check"></i></div>' +
            '<h3>Empieza a darle seguimiento a las órdenes</h3>' +
            '<p>Registra lo que se le encarga a cada subdirección, las renovaciones de contratos y certificados con su vencimiento, ' +
            'y los compromisos de reuniones. El sistema avisa lo que está por vencer y lo que ya se pasó.</p>' +
            (puedeEditar()
                ? '<button type="button" class="seg-btn seg-btn-primary" data-accion="nueva"><i class="fas fa-plus"></i>Crear la primera tarea</button>' +
                  '<div class="seg-ideas">' + ideas.map(i =>
                    '<button type="button" class="seg-btn seg-btn-sm" data-accion="idea" data-tipo="' + i.tipo + '" data-titulo="' + esc(i.titulo) + '" data-recurrencia="' + i.recurrencia + '" data-aviso="' + i.aviso + '">' +
                    '<i class="fas fa-' + i.ico + '"></i>' + esc(i.titulo) + '</button>').join('') + '</div>'
                : '<p>Todavía no hay tareas registradas.</p>') +
            '</div>';
    }

    /* ==========================================================================
       Vista: Lista
       ========================================================================== */
    function htmlLista(h) {
        const vis = visibles();
        const todas = alcance();
        const gruposTodo = new Map(C.agrupar(todas, state.agrupar, h).map(g => [g.clave, g.tareas]));
        let grupos = C.agrupar(vis, state.agrupar, h);
        if (state.agrupar === 'subdireccion' && areaRestringida()) grupos = grupos.filter(g => C.subdireccionesPermitidas(state.area).includes(g.clave));
        if (state.agrupar === 'subdireccion') {
            if (state.filtros.subdirecciones.length) grupos = grupos.filter(g => state.filtros.subdirecciones.includes(g.clave));
            else if (hayFiltros()) grupos = grupos.filter(g => g.tareas.length);
        }
        state.gruposPintados = new Map(grupos.map(g => [g.clave, g]));
        if (!grupos.length || grupos.every(g => !g.tareas.length) && state.agrupar !== 'subdireccion') {
            return '<div class="seg-empty"><div class="seg-empty-ico"><i class="fas fa-magnifying-glass"></i></div><h3>Nada coincide</h3>' +
                '<p>No hay tareas con estos filtros' + (state.filtros.verCerradas ? '' : ' (las cerradas están ocultas)') + '.</p>' +
                '<button type="button" class="seg-btn" data-accion="quitar-filtros"><i class="fas fa-filter-circle-xmark"></i>Quitar filtros</button></div>';
        }
        return grupos.map(g => htmlGrupo(g, gruposTodo.get(g.clave) || [], h)).join('');
    }

    function htmlEncabezado() {
        const col = (campo, txt) => {
            const on = state.orden.campo === campo;
            return '<button type="button" class="seg-sort' + (on ? ' is-on' : '') + '" data-accion="ordenar" data-campo="' + campo + '">' + txt +
                (on ? '<i class="fas fa-arrow-' + (state.orden.asc ? 'up' : 'down') + '"></i>' : '') + '</button>';
        };
        return '<div class="seg-tr seg-th" role="row">' +
            '<div role="columnheader" class="seg-th-hecha"' + tip('Hecha', 'Palomea la casilla cuando la tarea ya se cumplió.', { ico: 'square-check' }) + '>Hecha</div>' +
            '<div role="columnheader">' + col('titulo', 'Nombre') + '</div>' +
            '<div role="columnheader">Comentarios</div>' +
            '<div role="columnheader"><i class="fab fa-whatsapp seg-th-wa"></i>Recordatorio</div>' +
            '<div role="columnheader">' + col('responsable', 'Responsable') + '</div>' +
            '<div role="columnheader">' + col('fecha_limite', 'Fecha límite') + '</div>' +
            '<div role="columnheader">' + col('prioridad', 'Prioridad') + '</div>' +
            '<div role="columnheader">' + col('estatus', 'Estatus') + '</div></div>';
    }

    function htmlGrupo(g, todasDelGrupo, h) {
        const reales = todasDelGrupo.filter(t => t.estatus !== 'cancelada');
        const hechas = reales.filter(t => t.estatus === 'completada').length;
        const venc = reales.filter(t => C.situacion(t, h) === 'vencida').length;
        const porV = reales.filter(t => ['por_vencer', 'vence_hoy'].includes(C.situacion(t, h))).length;
        const pct = reales.length ? Math.round(hechas * 100 / reales.length) : 0;
        const llave = state.agrupar + ':' + g.clave;
        const col = state.colapsados.includes(llave);
        const ed = puedeEditar();
        const vacio = !g.tareas.length && !hayFiltros();
        return '<section class="seg-group' + (col ? ' is-collapsed' : '') + (vacio ? ' is-vacio' : '') + '" style="--g:' + g.color + '">' +
            '<header class="seg-group-head" data-accion="grupo" data-grupo="' + esc(g.clave) + '" aria-expanded="' + (!col) + '">' +
              '<span class="seg-caret"><i class="fas fa-chevron-down"></i></span>' +
              '<span class="seg-group-pill" style="--c:' + g.color + '"><span class="seg-group-ico"><i class="fas fa-' + g.icono + '"></i></span>' + esc(g.nombre) + '</span>' +
              '<span class="seg-group-n">' + g.tareas.length + '</span>' +
              (reales.length ? '<span class="seg-group-prog"><span class="seg-mini-bar"><span style="width:' + pct + '%"></span></span>' + hechas + '/' + reales.length + ' completadas</span>' : '') +
              (vacio ? '<span class="seg-group-sin">Sin tareas abiertas</span>' : '') +
              (venc ? '<span class="seg-group-flag is-danger"><i class="fas fa-triangle-exclamation"></i> ' + plural(venc, 'vencida', 'vencidas') + '</span>' : '') +
              (porV ? '<span class="seg-group-flag is-warn">' + porV + ' por vencer</span>' : '') +
              (ed ? '<button type="button" class="seg-btn seg-btn-sm seg-btn-ghost seg-group-add" data-accion="grupo-nueva" data-grupo="' + esc(g.clave) + '"><i class="fas fa-plus"></i>Tarea</button>' : '') +
            '</header>' +
            '<div class="seg-table" role="table" aria-label="' + esc(g.nombre) + '">' +
              (vacio ? '' : htmlEncabezado()) +
              (g.tareas.length ? g.tareas.map(t => htmlFila(t, h)).join('')
                : vacio ? '' : '<div class="seg-group-vacio">Nada con estos filtros.</div>') +
              (ed ? '<div class="seg-add-row"><i class="fas fa-plus"></i><input type="text" data-add="' + esc(g.clave) + '" maxlength="300" placeholder="Agregar tarea" aria-label="Agregar tarea en ' + esc(g.nombre) + '"><span class="seg-add-hint">Enter para guardar</span></div>' : '') +
            '</div></section>';
    }

    /** Prioridad como barras de señal (baja 1 · normal 2 · alta 3) y urgente con signo de alerta. */
    function iconoPrioridad(clave) {
        if (clave === 'urgente') return '<span class="seg-prio-ico is-urgente" aria-hidden="true"><i class="fas fa-exclamation"></i></span>';
        const n = clave === 'alta' ? 3 : clave === 'baja' ? 1 : 2;
        return '<span class="seg-prio-ico" aria-hidden="true">' + [1, 2, 3].map(i => '<i class="' + (i <= n ? 'is-on' : '') + '"></i>').join('') + '</span>';
    }

    const marcaAbierta = id => (state.dr && state.dr.id === id && $('seg-drawer')?.classList.contains('is-open') ? ' is-abierta' : '');

    function htmlFila(t, h) {
        const sit = C.situacion(t, h);
        const est = C.EST[t.estatus] || C.ESTATUS[0];
        const prio = C.PRIO[t.prioridad] || C.PRIO.normal;
        const tipo = C.TIPO[t.tipo] || C.TIPO.tarea;
        const sd = C.SUBDIR[t.subdireccion];
        const ck = C.avanceChecklist(t);
        const nC = state.nComent.get(t.id) || 0;
        const cerrada = !C.estaAbierta(t);
        const ed = puedeEditar() && !validadaParaMi(t);
        const dis = ed ? '' : ' disabled';
        const meta =['<span class="seg-tipo"><i class="fas fa-' + tipo.icono + '"></i>' + esc(tipo.nombre) + '</span>', '<span>' + C.folio(t) + '</span>'];
        if (state.agrupar !== 'subdireccion' && sd) meta.push('<span style="color:' + sd.color + '">' + esc(sd.corto) + '</span>');
        if (t.gerencia) meta.push('<span>' + esc(t.gerencia) + '</span>');
        const tags = [];
        const mp = miParte(t);
        if (mp && C.estaAbierta(t) && t.estatus !== 'por_validar') tags.push(mp.faltan.length
            ? '<span class="seg-tag is-mi-toca"' + tip('Te ' + (mp.faltan.length === 1 ? 'toca 1 subtarea' : 'tocan ' + mp.faltan.length + ' subtareas'), mp.faltan.map(i => '▫ ' + i.texto).slice(0, 4).join('  '), { ico: 'hand-point-right' }) + '><i class="fas fa-hand-point-right"></i>Te ' + (mp.faltan.length === 1 ? 'toca 1' : 'tocan ' + mp.faltan.length) + '</span>'
            : '<span class="seg-tag is-mi-ok"' + tip('Ya entregaste lo tuyo', 'Falta lo de los demás para que la tarea se entregue.', { ico: 'circle-check' }) + '><i class="fas fa-circle-check"></i>Lo tuyo listo</span>');
        if (t.estatus === 'detenida' && t.detenida_motivo) tags.push('<span class="seg-tag is-detenida"' + tip('Qué la detiene', t.detenida_motivo, { ico: 'circle-pause' }) + '><i class="fas fa-circle-pause"></i>' + esc(recortar(t.detenida_motivo, 36)) + '</span>');
        if (state.conPlazo && C.estaAbierta(t) && t.prorroga && t.prorroga.estado === 'pendiente') tags.push('<span class="seg-tag is-prorroga"' +
            tip((t.prorroga.de || 'Alguien') + ' pide más tiempo', 'Hasta el ' + C.fechaLarga(t.prorroga.fecha) + '. «' + (t.prorroga.motivo || '') + '»', { ico: 'hourglass-half' }) + '><i class="fas fa-hourglass-half"></i>Piden más tiempo</span>');
        if (ck.total) tags.push('<span class="seg-tag' + (ck.hechos === ck.total ? ' is-ok' : '') + '"' + tipSubtareas(t) + '><i class="fas fa-list-check"></i>' + ck.hechos + '/' + ck.total + '</span>');
        if (C.seRepite(t)) tags.push('<span class="seg-tag"' + tipRepeticion(t) + '><i class="fas fa-repeat"></i>' + esc(C.nombreRecurrencia(t)) + '</span>');
        const nombresArch = (t.evidencias || []).map(e => e.nombre).concat((t.checklist || []).flatMap(i => (i.archivos || []).map(a => a.nombre)));
        const nEv = nombresArch.length;
        if (nEv) tags.push('<span class="seg-tag"' + tip(plural(nEv, 'archivo adjunto', 'archivos adjuntos'), nombresArch.slice(0, 4).join(' · ') + (nEv > 4 ? '…' : ''), { ico: 'paperclip' }) + '><i class="fas fa-paperclip"></i>' + nEv + '</span>');
        if (t.referencia) tags.push('<span class="seg-tag"' + tip('Referencia', t.referencia, { ico: 'file-lines' }) + '><i class="fas fa-file-lines"></i>' + esc(recortar(t.referencia, 32)) + '</span>');
        (t.etiquetas || []).slice(0, 3).forEach(e => tags.push('<span class="seg-tag is-label">#' + esc(e) + '</span>'));
        let fecha;
        if (!t.fecha_limite) fecha = '<span class="seg-fecha is-vacia"><b>Sin fecha</b></span>';
        else {
            const sub = t.estatus === 'completada'
                ? (t.completada_en ? 'cerrada ' + C.fechaCorta(C.aISO(new Date(t.completada_en))) : 'cerrada')
                : t.estatus === 'por_validar' ? (t.entregada_en ? 'entregada ' + C.fechaCorta(C.aISO(new Date(t.entregada_en))).replace(/ \d{2}$/, '') : 'entregada')
                : cerrada ? '' : C.relativo(t.fecha_limite, h);
            fecha = '<span class="seg-fecha is-' + (cerrada ? 'cerrada' : sit) + '"><b>' + C.fechaCorta(t.fecha_limite) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span>';
        }
        const tel = C.telefonoWhatsApp(t.responsable_tel);
        const waTitle = tel ? 'Enviar recordatorio por WhatsApp a ' + (t.responsable || 'el responsable') : 'Recordatorio por WhatsApp (falta el número)';
        const nombreSit = { vencida: 'Venció', vence_hoy: 'Vence hoy', por_vencer: 'Vence', a_tiempo: 'Vence' }[sit];
        const tipFecha = t.fecha_limite
            ? tip(C.fechaLarga(t.fecha_limite), t.estatus === 'por_validar' ? textoEntrega(t) + ' Espera la validación del Director.' : cerrada ? (t.estatus === 'completada' ? 'Ya está hecha.' : 'Cancelada.')
                : (nombreSit === 'Vence hoy' ? 'Vence hoy' : nombreSit + ' ' + C.relativo(t.fecha_limite, h)) + ' · avisa ' + plural(+t.aviso_dias || 0, 'día', 'días') + ' antes.' + (!ed ? '' : puedePedirTiempo(t) ? ' Clic para pedir más tiempo.' : ' Clic para cambiarla.'),
                { ico: 'calendar-check', c: sit === 'vencida' ? '#dc2626' : ['por_vencer', 'vence_hoy'].includes(sit) ? '#d97706' : '' })
            : tip('Sin fecha límite', ed ? 'Clic para ponerle una: así el sistema avisa antes de que venza.' : 'No tiene fecha límite.', { ico: 'calendar' });
        return '<div class="seg-tr seg-row is-' + sit + (cerrada ? ' is-cerrada' : '') + marcaAbierta(t.id) + '" data-id="' + t.id + '" role="row" tabindex="0">' +
            '<div class="seg-td seg-td-hecha" role="cell">' + htmlHecho(t, dis) + '</div>' +
            '<div class="seg-td seg-td-nombre" role="cell">' +
              '<div class="seg-nombre"><div class="seg-titulo">' + esc(t.titulo) + '</div>' +
                '<div class="seg-sub-linea"><div class="seg-meta">' + meta.join('<span>·</span>') + '</div>' +
                (tags.length ? '<div class="seg-tags">' + tags.join('') + '</div>' : '') + '</div></div>' +
            '</div>' +
            '<div class="seg-td" role="cell"><button type="button" class="seg-cell-btn' + (nC ? ' has-n' : '') + '" data-accion="comentarios"' + tip(nC ? plural(nC, 'comentario', 'comentarios') : 'Sin comentarios', nC ? 'Clic para leerlos o escribir un avance.' : 'Clic para escribir el primer avance.', { ico: 'comments' }) + '><i class="far fa-comment"></i>' + (nC || '') + '</button></div>' +
            '<div class="seg-td" role="cell"><div class="seg-wa-cell"><button type="button" class="seg-wa' + (tel ? '' : ' is-sin-tel') + '" data-accion="whatsapp"' + tipWhatsApp(t) + ' aria-label="' + esc(waTitle) + '"><i class="fab fa-whatsapp"></i></button>' +
              (t.ultimo_recordatorio ? '<small' + tip('Último recordatorio', new Date(t.ultimo_recordatorio).toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' }), { ico: 'clock-rotate-left' }) + '>' + esc(hace(t.ultimo_recordatorio)) + '</small>' : '') + '</div></div>' +
            '<div class="seg-td" role="cell"><button type="button" class="seg-cell-btn seg-resp" data-accion="responsable"' + dis +
              (t.responsable ? tip(t.responsable, [t.responsable_nombre || '', t.responsable_tel ? 'WhatsApp ' + t.responsable_tel : 'Sin WhatsApp registrado',
                  otrosDe(t).length ? 'Con ' + otrosDe(t).map(x => x.responsable).join(', ') : '', ed ? 'Clic para cambiar' : ''].filter(Boolean).join(' · '), { ico: t.responsable_nombre ? 'id-badge' : 'user' })
                : tip('Sin responsable', ed ? 'Clic para asignar a alguien del directorio.' : '', { ico: 'user-plus' })) + '>' + avataresT(t) +
              '<span class="seg-resp-nombre">' + esc(t.responsable || 'Asignar') + '</span></button></div>' +
            '<div class="seg-td" role="cell"><button type="button" class="seg-cell-btn" data-accion="fecha"' + (puedeCambiarLimite(t) || puedePedirTiempo(t) ? dis : ' disabled') + tipFecha + '>' + fecha + '</button></div>' +
            '<div class="seg-td" role="cell"><button type="button" class="seg-cell-btn seg-prio" style="--c:' + prio.color + '" data-accion="prioridad"' + dis +
              tip('Prioridad ' + prio.nombre.toLowerCase(), ed ? 'Clic para cambiarla.' : '', { c: prio.color }) + '>' + iconoPrioridad(t.prioridad) + prio.nombre + '</button></div>' +
            '<div class="seg-td" role="cell"><button type="button" class="seg-pill" style="--c:' + est.color + '" data-accion="estatus"' + dis +
              tip('Estatus: ' + est.nombre, ed ? 'Clic para cambiarlo.' : '', { c: est.color }) + '><i class="fas fa-' + est.icono + ' seg-pill-ico"></i><span class="seg-pill-txt">' + est.nombre + '</span>' + (ed ? '<i class="fas fa-chevron-down"></i>' : '') + '</button></div>' +
            '</div>';
    }

    /** La casilla para palomear que ya se hizo. */
    const fechaDe = v => (v ? C.fechaLarga(C.aISO(new Date(v))) : '');
    const textoEntrega = t => (t.entregada_por ? 'La entregó ' + t.entregada_por : 'Se entregó') + (t.entregada_en ? ' el ' + fechaDe(t.entregada_en) : '') + '.';

    function htmlHecho(t, dis, chica) {
        if (t.estatus === 'por_validar') {
            const adm = puedeValidar();
            return '<button type="button" class="seg-hecho is-validar' + (chica ? ' seg-hecho-sm' : '') + '" data-accion="completar"' + (dis || '') +
                tip(adm ? 'Entregada · falta tu validación' : 'Entregada · espera validación',
                    textoEntrega(t) + ' ' + (adm ? 'Clic para validarla y darla por terminada.' : 'El Director (o quien valida) la revisa y la valida. Clic para retirar la entrega.'), { c: '#0e7f96', ico: 'stamp' }) +
                ' aria-label="' + (adm ? 'Validar tarea' : 'Retirar entrega') + '"><i class="fas fa-hourglass-half"></i></button>';
        }
        const hecha = t.estatus === 'completada';
        // Validada: sólo un admin la reabre.
        if (hecha && noReabre()) dis = ' disabled';
        const txt = hecha ? 'Hecha. Clic para reabrir' : 'Marcar como hecha';
        const cuando = hecha ? (t.validada_por ? 'La validó ' + t.validada_por + (t.validada_en ? ' el ' + fechaDe(t.validada_en) : '') + '. '
            : t.completada_en ? 'Se completó el ' + fechaDe(t.completada_en) + '. ' : '') : '';
        const sub = hecha ? cuando + (noReabre() ? 'Sólo el Director o quien valida puede reabrirla.' : 'Clic para reabrirla.')
            : requiereValidar() ? 'Al palomearla se entrega al Director para que la valide.'
            : C.seRepite(t) && t.fecha_limite ? 'Al palomearla se programa sola la siguiente (' + C.nombreRecurrencia(t).toLowerCase() + ').'
            : 'Palomea cuando ya se cumplió.';
        return '<button type="button" class="seg-hecho' + (hecha ? ' is-done' : '') + (chica ? ' seg-hecho-sm' : '') + '" data-accion="completar"' + (dis || '') +
            tip(hecha ? (state.conValidacion ? 'Hecha y validada' : 'Hecha') : 'Marcar como hecha', dis && !hecha ? '' : sub, { c: hecha ? '#16a34a' : '' }) + ' aria-label="' + txt + '" aria-pressed="' + hecha + '"><i class="fas fa-check"></i></button>';
    }

    function tipSubtareas(t) {
        const items = C.subtareasVistas(t);
        const falta = items.filter(i => !i.hecho).map(i => '▫ ' + i.texto);
        const ck = C.avanceChecklist(t);
        return tip('Subtareas: ' + ck.hechos + ' de ' + ck.total + ' hechas', falta.length ? 'Falta: ' + falta.slice(0, 4).join('  ') + (falta.length > 4 ? '…' : '') : 'Todas hechas.', { ico: 'list-check' });
    }

    function tipRepeticion(t) {
        const sig = C.fechaSiguiente(t, hoy());
        const cuando = C.diasRecurrencia(t) ? 'Al entregarla' : 'Al completarla';
        return tip('Se repite ' + C.nombreRecurrencia(t).toLowerCase(), sig ? cuando + ' se programa la siguiente para el ' + C.fechaLarga(sig) + '.' : 'Ponle fecha límite para programar la siguiente.', { ico: 'repeat' });
    }

    function tipWhatsApp(t) {
        const tel = C.telefonoWhatsApp(t.responsable_tel);
        return tel
            ? tip('Recordar por WhatsApp', 'A ' + (t.responsable || 'el responsable') + ' · ' + t.responsable_tel + '. Abre WhatsApp con el mensaje listo.', { ico: 'fab fa-whatsapp' })
            : tip('Recordar por WhatsApp', 'Falta el número: te lo pido y lo guardo para la próxima.', { ico: 'fab fa-whatsapp' });
    }

    /** Lo que una tarea nueva hereda del grupo donde se escribió. */
    function baseDeGrupo(clave) {
        const b = {};
        const g = state.gruposPintados.get(clave);
        if (state.agrupar === 'subdireccion') b.subdireccion = clave;
        else if (state.agrupar === 'estatus') b.estatus = clave;
        else if (state.agrupar === 'prioridad') b.prioridad = clave;
        else if (state.agrupar === 'tipo') b.tipo = clave;
        else if (state.agrupar === 'responsable' && g && g.nombre !== 'Sin responsable') b.responsable = g.nombre;
        if (!b.subdireccion && subdirUnica()) b.subdireccion = subdirUnica();
        // Un gerente escribe, de entrada, para su gerencia.
        if (gerenciaPorDefecto() && b.subdireccion === state.area.subdireccion) b.gerencia = gerenciaPorDefecto();
        return b;
    }

    async function crearRapida(input) {
        const titulo = String(input.value || '').trim();
        if (!titulo) return;
        const clave = input.dataset.add;
        const base = baseDeGrupo(clave);
        if (!base.subdireccion) { input.value = ''; nuevaTarea(Object.assign(base, { titulo })); return; }
        input.disabled = true;
        const nueva = await crearEnBase(Object.assign({ titulo, tipo: 'orden', prioridad: 'normal', estatus: 'pendiente', clase: 'agenda' }, base));
        input.disabled = false;
        if (!nueva) return;
        input.value = '';
        renderTodo();
        const inp = document.querySelector('#seg-body input[data-add="' + cssEsc(clave) + '"]');
        if (inp) inp.focus();
        destellar(nueva.id);
    }

    function destellar(id) {
        raf(() => {
            const fila = document.querySelector('#seg-body [data-id="' + cssEsc(id) + '"]');
            if (!fila) return;
            fila.classList.add('is-flash');
            if (typeof fila.scrollIntoView === 'function') fila.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            setTimeout(() => fila.classList.remove('is-flash'), 1700);
        });
    }

    /* ==========================================================================
       Vista: Tablero
       ========================================================================== */
    function htmlTablero(h) {
        const vis = visibles();
        const ids = new Set(vis.map(t => t.id));
        // Las recién completadas se ven aunque las cerradas estén ocultas: así
        // el tablero muestra lo que se va cerrando.
        const recientes = state.filtros.verCerradas ? [] : alcance().filter(t => t.estatus === 'completada' && !ids.has(t.id)
            && t.completada_en && (Date.now() - new Date(t.completada_en).getTime()) / 864e5 <= 14);
        const tareas = vis.concat(recientes);
        const ed = puedeEditar();
        return '<div class="seg-board">' + C.ESTATUS.filter(e => (e.clave !== 'cancelada' || state.filtros.verCerradas) && (e.clave !== 'por_validar' || state.conValidacion) && (e.clave !== 'incompleta' || state.conIncompleta)).map(e => {
            const lista = C.ordenar(tareas.filter(t => t.estatus === e.clave), state.orden.campo, state.orden.asc);
            return '<div class="seg-col" style="--c:' + e.color + '"' + (ed ? ' data-drop-estatus="' + e.clave + '"' : '') + '>' +
                '<div class="seg-col-head"><span class="seg-pill seg-col-pill" style="--c:' + e.color + '"><i class="fas fa-' + e.icono + '" aria-hidden="true"></i>' + e.nombre + '</span><span class="seg-group-n">' + lista.length + '</span>' +
                (e.clave === 'completada' && recientes.length ? '<span class="seg-group-n" style="margin-left:auto;font-size:.68rem">últimos 14 días</span>' : '') + '</div>' +
                '<div class="seg-col-body">' + (lista.map(t => htmlTarjeta(t, h)).join('') || '<div class="seg-col-vacia">Arrastra aquí una tarea</div>') +
                (ed && C.ABIERTOS.includes(e.clave) && !['por_validar', 'incompleta'].includes(e.clave) ?'<button type="button" class="seg-col-add" data-accion="col-nueva" data-estatus="' + e.clave + '"><i class="fas fa-plus me-1"></i>Agregar</button>' : '') +
                '</div></div>';
        }).join('') + '</div>';
    }

    function htmlTarjeta(t, h) {
        const sit = C.situacion(t, h);
        const sd = C.SUBDIR[t.subdireccion] || { corto: t.subdireccion, color: '#64748b', icono: 'sitemap' };
        const prio = C.PRIO[t.prioridad] || C.PRIO.normal;
        const ck = C.avanceChecklist(t);
        const nC = state.nComent.get(t.id) || 0;
        const cerrada = !C.estaAbierta(t);
        return '<div class="seg-card is-' + sit + (cerrada ? ' is-cerrada' : '') + marcaAbierta(t.id) + '" data-id="' + t.id + '"' + (puedeEditar() ? ' draggable="true"' : '') + ' tabindex="0">' +
            '<div class="seg-card-sd" style="--c:' + sd.color + '"><i class="fas fa-' + sd.icono + '"></i><span>' + esc(sd.corto) + '</span><span class="seg-card-folio">' + C.folio(t) + '</span></div>' +
            '<div class="seg-card-title">' + htmlHecho(t, puedeEditar() ? '' : ' disabled', true) + '<span>' + esc(t.titulo) + '</span></div>' +
            '<div class="seg-card-foot">' +
              '<span class="seg-fecha is-' + (t.fecha_limite ? (cerrada ? 'cerrada' : sit) : 'vacia') + '"><i class="far fa-calendar"></i><b>' + (t.fecha_limite ? C.fechaCorta(t.fecha_limite) : 'Sin fecha') + '</b></span>' +
              '<span class="seg-card-icons">' +
                '<i class="fas fa-flag" style="color:' + prio.color + '"' + tip('Prioridad ' + prio.nombre.toLowerCase(), '', { c: prio.color }) + '></i>' +
                (ck.total ? '<span' + tipSubtareas(t) + '><i class="fas fa-list-check"></i> ' + ck.hechos + '/' + ck.total + '</span>' : '') +
                (nC ? '<span' + tip(plural(nC, 'comentario', 'comentarios'), 'Abre la tarea para leerlos.', { ico: 'comments' }) + '><i class="far fa-comment"></i> ' + nC + '</span>' : '') +
                (C.seRepite(t) ? '<i class="fas fa-repeat"' + tipRepeticion(t) + '></i>' : '') +
              '</span>' + avataresT(t, true) +
            '</div></div>';
    }

    /* ==========================================================================
       Vista: Calendario
       ========================================================================== */
    function htmlCalendario(h) {
        const mes = state.cal || h.slice(0, 7);
        const y = +mes.slice(0, 4), m = +mes.slice(5, 7);
        const primero = new Date(y, m - 1, 1, 12);
        const offset = (primero.getDay() + 6) % 7;
        const inicio = C.sumarDias(C.aISO(primero), -offset);
        const diasMes = new Date(y, m, 0).getDate();
        const celdas = Math.ceil((offset + diasMes) / 7) * 7;
        const vis = visibles();
        const porDia = new Map();
        vis.forEach(t => { if (t.fecha_limite) { if (!porDia.has(t.fecha_limite)) porDia.set(t.fecha_limite, []); porDia.get(t.fecha_limite).push(t); } });
        const sinFecha = vis.filter(t => !t.fecha_limite).length;
        const ed = puedeEditar();
        let html = '<div class="seg-cal"><div class="seg-cal-head">' +
            '<button type="button" class="seg-icon-btn" data-accion="cal-mover" data-n="-1" aria-label="Mes anterior"><i class="fas fa-chevron-left"></i></button>' +
            '<h3>' + C.MESES_LARGOS[m - 1] + ' ' + y + '</h3>' +
            '<button type="button" class="seg-icon-btn" data-accion="cal-mover" data-n="1" aria-label="Mes siguiente"><i class="fas fa-chevron-right"></i></button>' +
            '<button type="button" class="seg-btn seg-btn-sm" data-accion="cal-hoy">Hoy</button>' +
            '<span class="seg-cal-nota">' + (sinFecha ? plural(sinFecha, 'tarea sin fecha', 'tareas sin fecha') + ' · ' : '') +
            (ed ? 'Arrastra una tarea para cambiar su fecha límite · clic en un día para crear' : 'Fechas límite del mes') + '</span></div>' +
            '<div class="seg-cal-grid">' + DIAS_SEMANA.map(d => '<div class="seg-cal-dow">' + d + '</div>').join('');
        for (let i = 0; i < celdas; i++) {
            const iso = C.sumarDias(inicio, i);
            const d = C.deISO(iso);
            const lista = C.ordenar(porDia.get(iso) || [], 'prioridad', true);
            const max = 3;
            html += '<div class="seg-cal-day' + (d.getMonth() !== m - 1 ? ' is-otro' : '') + (iso === h ? ' is-hoy' : '') + '"' +
                (ed ? ' data-accion="cal-dia" data-drop-fecha="' + iso + '"' : '') + ' data-fecha="' + iso + '">' +
                '<span class="seg-cal-num">' + d.getDate() + '</span>' +
                lista.slice(0, max).map(t => {
                    const sd = C.SUBDIR[t.subdireccion] || { color: '#64748b' };
                    const sit = C.situacion(t, h);
                    const prio = C.PRIO[t.prioridad] || C.PRIO.normal;
                    return '<div class="seg-cal-ev' + (sit === 'vencida' ? ' is-vencida' : '') + (C.estaAbierta(t) ? '' : ' is-cerrada') + '" data-id="' + t.id + '" style="--c:' + sd.color + '"' +
                        (ed ? ' draggable="true"' : '') + tip(t.titulo, [(C.SUBDIR[t.subdireccion] || {}).corto, (C.EST[t.estatus] || {}).nombre, t.responsable].filter(Boolean).join(' · ') +
                            (ed ? '. Arrástrala a otro día para cambiar la fecha.' : ''), { c: sd.color }) + '>' +
                        '<i class="fas fa-flag" style="color:' + prio.color + ';font-size:.6rem"></i><span>' + esc(t.titulo) + '</span></div>';
                }).join('') +
                (lista.length > max ? '<button type="button" class="seg-cal-mas" data-accion="cal-mas" data-fecha="' + iso + '">+' + (lista.length - max) + ' más</button>' : '') +
                '</div>';
        }
        return html + '</div></div>';
    }

    /* ==========================================================================
       Vista: Cronograma
       ========================================================================== */
    // Al repintar (acercar, abrir subtareas…) el cronograma ancho se queda en la
    // misma fecha que se estaba viendo; la primera vez, en «Hoy».
    function medidasGantt(body) {
        const sc = body.querySelector('.seg-gantt-scroll');
        const r = state.gantt.rango;
        if (!sc || !r || sc.scrollWidth <= sc.clientWidth + 1) return null;
        const lbl = (sc.querySelector('.seg-gantt-label') || {}).offsetWidth || 280;
        const pista = sc.scrollWidth - lbl;
        return pista > 0 ? { sc, r, lbl, pista, visible: sc.clientWidth - lbl } : null;
    }
    function centroGantt(body) {
        const m = medidasGantt(body);
        if (!m) return null;
        return C.sumarDias(m.r.inicio, Math.floor((m.sc.scrollLeft + m.visible / 2) / m.pista * m.r.dias));
    }
    function centrarGantt(body, centro, h) {
        const m = medidasGantt(body);
        if (!m) return;
        const dentro = x => x && C.diasEntre(m.r.inicio, x) >= 0 && C.diasEntre(m.r.inicio, x) < m.r.dias;
        const fecha = [centro, h].find(dentro);
        if (!fecha) return;
        m.sc.scrollLeft = Math.max(0, (C.diasEntre(m.r.inicio, fecha) + 0.5) / m.r.dias * m.pista - m.visible / 2);
    }

    function htmlCronograma(h) {
        const g = state.gantt;
        const lunesDe = iso => C.sumarDias(iso, -((C.deISO(iso).getDay() + 6) % 7));
        const lunesHoy = lunesDe(h);
        // Una sola tarea («Ver su cronograma»): sólo ésa, con sus subtareas.
        const foco = g.foco && buscar(g.foco) ? g.foco : null;
        if (!foco) g.foco = null;
        const base = () => (foco ? state.tareas.filter(t => t.id === foco) : visibles());
        // «Ver todo»: el rango se ajusta a lo que hay, de la primera fecha a la última.
        let todo = g.escala === 'todo';
        // Largo plazo (más de ~14 meses): una columna por mes y arriba los años.
        let mensual = false;
        let inicio, paso, ncols, ultimo;
        if (todo) {
            let a = null, b = null;
            base().filter(t => t.fecha_limite).forEach(t => {
                const p = C.periodoTarea(t);
                const subs = C.subtareasConFecha(t);
                [p.inicio].concat(subs.map(C.inicioSubtarea)).forEach(x => { if (x && (!a || x < a)) a = x; });
                [t.fecha_limite].concat(subs.map(i => i.fecha)).forEach(x => { if (x && (!b || x > b)) b = x; });
            });
            if (a && b) {
                const span = C.diasEntre(a, b) + 1;
                ultimo = b;
                if (span > 420) {
                    mensual = true;
                    inicio = a.slice(0, 8) + '01';
                } else {
                    paso = span <= 60 ? 1 : 7;
                    inicio = paso === 1 ? C.sumarDias(a, -1) : lunesDe(a);
                    ncols = Math.max(paso === 1 ? 14 : 8, Math.ceil((C.diasEntre(inicio, b) + 1 + (paso === 1 ? 1 : 0)) / paso));
                }
            } else todo = false;
        }
        if (!todo) {
            const sem = g.escala !== 'meses';
            paso = sem ? 1 : 7;
            ncols = sem ? 42 : 26;
            inicio = g.inicio || C.sumarDias(lunesHoy, sem ? -7 : -28);
        }
        const semanas = !todo && g.escala !== 'meses';
        const cols = [];
        if (mensual) {
            // Cada mes pesa sus días reales (28 a 31): las barras caen justo en su fecha.
            for (let m = inicio; m <= ultimo || cols.length < 12; m = C.sumarMeses(m, 1)) {
                const sig = C.sumarMeses(m, 1);
                cols.push({ iso: m, dias: C.diasEntre(m, sig), finde: false, esHoy: h >= m && h < sig, lbl: C.MESES_LARGOS[+m.slice(5, 7) - 1].slice(0, 3) });
            }
            ncols = cols.length;
        } else {
            for (let i = 0; i < ncols; i++) {
                const iso = C.sumarDias(inicio, i * paso);
                const d = C.deISO(iso);
                const finde = paso === 1 && (d.getDay() === 0 || d.getDay() === 6);
                const esHoy = paso === 1 ? iso === h : (C.diasEntre(iso, h) >= 0 && C.diasEntre(iso, h) < paso);
                cols.push({ iso, dias: paso, finde, esHoy, lbl: String(d.getDate()) });
            }
        }
        const dias = cols.reduce((s, c) => s + c.dias, 0);
        const fin = C.sumarDias(inicio, dias - 1);
        g.rango = { inicio, dias };
        // Fila de arriba: los meses sobre los días (o las semanas); los años sobre los meses.
        const meses = [];
        cols.forEach(c => {
            const k = mensual ? c.iso.slice(0, 4) : c.iso.slice(0, 7);
            if (meses.length && meses[meses.length - 1].k === k) { meses[meses.length - 1].n++; meses[meses.length - 1].dias += c.dias; }
            else meses.push({ k, n: 1, dias: c.dias });
        });
        const plantilla = 'grid-template-columns:' + (mensual
            ? cols.map(c => 'minmax(0,' + c.dias + 'fr)').join(' ')
            : 'repeat(' + ncols + ',minmax(0,1fr))');
        // Tamaño: con «Acercar» el cronograma se hace más ancho que la pantalla y se recorre de lado.
        const zoom = ZOOMS_GANTT.includes(g.zoom) ? g.zoom : 1;
        const anchoPista = Math.max(760, Math.min(window.innerWidth || 1280, 1920) - 360) * zoom;
        const px = nDias => nDias / dias * anchoPista;
        // Nombre al lado de una barra que no alcanza a mostrarlo dentro: del lado con más espacio.
        const etiquetaFuera = (c0, c1, texto) => {
            const a0 = c0 / dias, a1 = (c1 + 1) / dias;
            const der = 1 - a1 >= a0;
            const pos = der
                ? 'left:calc(' + (a1 * 100).toFixed(3) + '% + 6px);max-width:calc(' + ((1 - a1) * 100).toFixed(3) + '% - 10px)'
                : 'right:calc(' + ((1 - a0) * 100).toFixed(3) + '% + 6px);max-width:calc(' + (a0 * 100).toFixed(3) + '% - 10px)';
            return '<span class="seg-gantt-fuera' + (der ? '' : ' is-izq') + '" style="' + pos + '" aria-hidden="true">' + esc(texto) + '</span>';
        };
        const fondo = '<div class="seg-gantt-cols" style="' + plantilla + '">' + cols.map(c => '<div' + (c.finde ? ' class="is-finde"' : '') + '></div>').join('') + '</div>';
        const hoyPos = C.diasEntre(inicio, h);
        const lineaHoy = (hoyPos >= 0 && hoyPos < dias) ? (etq) => '<div class="seg-gantt-hoy' + (etq ? ' is-label' : '') + '" style="left:' + ((hoyPos + 0.5) / dias * 100).toFixed(3) + '%"></div>' : () => '';
        // El periodo de cada tarea incluye sus subtareas con fecha: si no trae
        // inicio, arranca en la primera subtarea.
        const enRango = base().filter(t => {
            if (!t.fecha_limite) return false;
            const p = C.periodoTarea(t);
            return p.inicio <= fin && p.fin >= inicio;
        });
        const columna = iso => C.diasEntre(inicio, iso);
        const sinFecha = base().filter(t => !t.fecha_limite).length;
        let filas = '';
        C.SUBDIRECCIONES.forEach(sd => {
            const lista = C.ordenar(enRango.filter(t => t.subdireccion === sd.clave), 'fecha_limite', true);
            if (!lista.length) return;
            filas += '<div class="seg-gantt-row is-grupo"><div class="seg-gantt-label"><span class="seg-group-pill" style="--c:' + sd.color + ';font-size:.72rem;padding:3px 9px"><i class="fas fa-' + sd.icono + '"></i>' + esc(sd.corto) + '</span><span class="seg-group-n">' + lista.length + '</span></div><div class="seg-gantt-track">' + fondo + lineaHoy(false) + '</div></div>';
            lista.forEach(t => {
                const periodo = C.periodoTarea(t);
                const subs = C.subtareasConFecha(t);
                const ck = C.avanceChecklist(t);
                const s = Math.max(0, columna(periodo.inicio));
                const e = Math.min(dias - 1, columna(t.fecha_limite));
                const sit = C.situacion(t, h);
                const est = C.EST[t.estatus] || C.ESTATUS[0];
                const hito = periodo.inicio === t.fecha_limite;
                const left = (s / dias * 100).toFixed(3);
                const width = ((e - s + 1) / dias * 100).toFixed(3);
                const estilo = hito ? 'left:calc(' + ((e + 0.5) / dias * 100).toFixed(3) + '% - 8px)' : 'left:' + left + '%;width:' + width + '%';
                const abierta = subs.length && !g.cerradas.has(t.id);
                // Con subtareas fechadas la barra es el total: se rellena con lo
                // que ya está hecho y debajo va cada subtarea en su día.
                const total = subs.length && !hito;
                const cabe = !hito && px(e - s + 1) >= 130;
                const caret = subs.length
                    ? '<button type="button" class="seg-gantt-caret' + (abierta ? ' is-open' : '') + '" data-accion="gantt-subs"' +
                        tip(abierta ? 'Ocultar subtareas' : 'Ver subtareas', plural(subs.length, 'subtarea con fecha', 'subtareas con fecha')) + ' aria-expanded="' + Boolean(abierta) + '" aria-label="Subtareas"><i class="fas fa-chevron-right"></i></button>'
                    : '';
                filas += '<div class="seg-gantt-row' + (subs.length ? ' has-subs' : '') + '"><div class="seg-gantt-label" data-id="' + t.id + '">' + caret + avatarT(t, true) +
                    '<div style="min-width:0;flex:1"><div class="seg-titulo">' + esc(t.titulo) + '</div><div class="seg-meta">' + C.folio(t) + ' · ' + C.fechaCorta(t.fecha_limite) +
                    (ck.total ? ' · ' + ck.hechos + '/' + ck.total + ' subtareas' : '') + '</div></div>' +
                    (foco ? '' : '<button type="button" class="seg-gantt-enfocar" data-accion="gantt-enfocar"' + tip('Ver su cronograma completo', 'Sólo esta tarea y sus subtareas, de principio a fin.', { ico: 'up-right-and-down-left-from-center' }) + ' aria-label="Ver su cronograma completo"><i class="fas fa-up-right-and-down-left-from-center"></i></button>') +
                    '</div>' +
                    '<div class="seg-gantt-track">' + fondo + lineaHoy(false) +
                    '<div class="seg-gantt-bar' + (hito ? ' is-hito' : '') + (total ? ' is-total' : '') + (sit === 'vencida' ? ' is-vencida' : '') + '" data-id="' + t.id + '" style="--c:' + est.color + ';' + estilo + (total ? ';--avance:' + ck.pct + '%' : '') + '"' +
                    tip(t.titulo, C.fechaCorta(periodo.inicio) + (hito ? '' : ' → ' + C.fechaCorta(t.fecha_limite)) + ' · ' + est.nombre +
                        (ck.total ? ' · ' + ck.hechos + ' de ' + ck.total + ' subtareas' : '') +
                        (sit === 'vencida' ? ' · vencida' : '') + (t.responsable ? ' · ' + t.responsable : ''), { c: est.color }) + '>' +
                    (cabe ? '<span class="seg-gantt-bar-txt">' + esc(t.titulo) + (total ? ' · ' + ck.pct + '%' : '') + '</span>' : '') + '</div>' +
                    (cabe ? '' : etiquetaFuera(s, e, t.titulo + (total ? ' · ' + ck.pct + '%' : ''))) + '</div></div>';
                if (!abierta) return;
                subs.forEach(i => {
                    const atrasada = !i.hecho && i.fecha < h;
                    const fuera = C.subtareaFueraDePeriodo(i, t);
                    const ini = C.inicioSubtarea(i);
                    const c0 = Math.max(0, columna(ini));
                    const c1 = Math.min(dias - 1, columna(i.fecha));
                    const rangoTxt = ini === i.fecha ? C.fechaLarga(i.fecha) : C.fechaCorta(ini) + ' → ' + C.fechaCorta(i.fecha) + ' (' + C.diasSubtarea(i) + ' días)';
                    // El nombre va dentro del tramo si cabe completo; si no, a su lado (completo).
                    // Sólo si tampoco cabe al lado, se queda dentro recortado con «…».
                    const necesita = String(i.texto || '').length * 6.4 + 18 + (i.hecho ? 16 : 0);
                    const ancho = px(c1 - c0 + 1);
                    const aLado = Math.max(px(c0), px(dias - c1 - 1)) - 12;
                    const dentro = ancho >= necesita || (ancho >= 90 && aLado < necesita && aLado < ancho);
                    const bloque = c1 >= c0   // también si el tramo empieza o termina fuera de lo que se ve
                        ? '<div class="seg-gantt-sub' + (i.hecho ? ' is-done' : atrasada ? ' is-atrasada' : '') + (dentro ? ' con-txt' : '') + '" data-id="' + t.id + '" style="--c:' + est.color + ';left:' + (c0 / dias * 100).toFixed(3) + '%;width:' + ((c1 - c0 + 1) / dias * 100).toFixed(3) + '%"' +
                            tip(i.texto, rangoTxt + ' · ' + (i.hecho ? 'hecha' : atrasada ? 'atrasada' : 'pendiente') + (fuera ? ' · fuera del periodo de la tarea' : ''), { c: i.hecho ? '#16a34a' : atrasada ? '#dc2626' : est.color }) +
                            '>' + (i.hecho ? '<i class="fas fa-check"></i>' : '') + (dentro ? '<span class="seg-gantt-sub-txt">' + esc(i.texto) + '</span>' : '') + '</div>' +
                            (dentro ? '' : etiquetaFuera(c0, c1, i.texto))
                        : '';
                    filas += '<div class="seg-gantt-row is-sub"><div class="seg-gantt-label" data-id="' + t.id + '">' +
                        '<span class="seg-gantt-sub-check' + (i.hecho ? ' is-done' : '') + '"><i class="fas fa-' + (i.hecho ? 'check' : 'circle') + '"></i></span>' +
                        '<div style="min-width:0"><div class="seg-titulo' + (i.hecho ? ' is-hecha' : '') + '">' + esc(i.texto) + '</div>' +
                        '<div class="seg-meta' + (atrasada ? ' is-atrasada' : '') + '">' + (ini === i.fecha ? C.fechaCorta(i.fecha) : C.fechaCorta(ini) + ' → ' + C.fechaCorta(i.fecha)) + (atrasada ? ' · atrasada' : '') + (fuera ? ' · fuera del periodo' : '') + '</div></div></div>' +
                        '<div class="seg-gantt-track">' + fondo + lineaHoy(false) + bloque + '</div></div>';
                });
            });
        });
        // Nombres dentro y junto a las barras: se pueden ocultar (botón «Nombres» o la tecla T).
        const conTextos = g.textos !== false;
        const raizGantt = 'seg-gantt' + (conTextos ? '' : ' is-sin-textos');
        const tf = foco && buscar(foco);
        const cab = '<div class="seg-cal-head">' +
            (todo ? '' : '<button type="button" class="seg-icon-btn" data-accion="gantt-mover" data-n="-1" aria-label="Antes"><i class="fas fa-chevron-left"></i></button>') +
            '<h3 style="min-width:0">' + C.fechaCorta(inicio) + ' – ' + C.fechaCorta(fin) + '</h3>' +
            (todo ? '' : '<button type="button" class="seg-icon-btn" data-accion="gantt-mover" data-n="1" aria-label="Después"><i class="fas fa-chevron-right"></i></button>' +
              '<button type="button" class="seg-btn seg-btn-sm" data-accion="gantt-hoy">Hoy</button>') +
            '<div class="seg-gantt-plazos" role="group" aria-label="Plazo">' +
              '<button type="button" class="seg-tool' + (semanas ? ' is-on' : '') + '" data-accion="gantt-escala" data-escala="semanas"' +
                tip('Corto plazo', 'Seis semanas, día por día.', { ico: 'calendar-day' }) + '><small>Corto</small>6 semanas</button>' +
              '<button type="button" class="seg-tool' + (!todo && !semanas ? ' is-on' : '') + '" data-accion="gantt-escala" data-escala="meses"' +
                tip('Mediano plazo', 'Seis meses, semana por semana.', { ico: 'calendar-week' }) + '><small>Mediano</small>6 meses</button>' +
              '<button type="button" class="seg-tool' + (todo ? ' is-on' : '') + '" data-accion="gantt-escala" data-escala="todo"' +
                tip('Largo plazo: ver todo', 'De la primera fecha a la última, aunque sean varios años: mes por mes.', { ico: 'up-right-and-down-left-from-center' }) + '><small>Largo</small>Ver todo</button></div>' +
            '<div class="seg-gantt-zoom" role="group" aria-label="Tamaño del cronograma">' +
              '<button type="button" class="seg-icon-btn" data-accion="gantt-zoom" data-n="-1"' + (zoom === ZOOMS_GANTT[0] ? ' disabled' : '') +
                tip('Alejar', 'Ver más tiempo de un vistazo.', { ico: 'magnifying-glass-minus' }) + ' aria-label="Alejar"><i class="fas fa-magnifying-glass-minus"></i></button>' +
              '<span class="seg-gantt-zoom-val" aria-live="polite">' + Math.round(zoom * 100) + '%</span>' +
              '<button type="button" class="seg-icon-btn" data-accion="gantt-zoom" data-n="1"' + (zoom === ZOOMS_GANTT[ZOOMS_GANTT.length - 1] ? ' disabled' : '') +
                tip('Acercar', 'Agranda el cronograma para leer cada subtarea; se recorre de lado.', { ico: 'magnifying-glass-plus' }) + ' aria-label="Acercar"><i class="fas fa-magnifying-glass-plus"></i></button></div>' +
            '<button type="button" class="seg-tool seg-gantt-textos' + (conTextos ? ' is-on' : '') + '" data-accion="gantt-textos" aria-pressed="' + conTextos + '"' +
              tip(conTextos ? 'Ocultar nombres de las barras' : 'Mostrar nombres en las barras', 'Deja sólo los bloques de color para ver el cronograma limpio. El nombre sigue al pasar el cursor.', { kbd: 'T', ico: 'font' }) + '>' +
              '<i class="fas fa-' + (conTextos ? 'font' : 'eye-slash') + '"></i>' + (conTextos ? 'Nombres' : 'Sin nombres') + '</button>' +
            (tf ? '<span class="seg-gantt-foco"><i class="fas fa-crosshairs"></i>Sólo ' + esc(C.folio(tf)) + ' · ' + esc(recortar(tf.titulo, 40)) +
              '<button type="button" data-accion="gantt-foco-quitar"' + tip('Ver todas las tareas', '') + ' aria-label="Ver todas las tareas"><i class="fas fa-xmark"></i></button></span>' : '') +
            '<span class="seg-cal-nota">' + (sinFecha ? plural(sinFecha, 'tarea sin fecha no aparece', 'tareas sin fecha no aparecen') + ' · ' : '') + 'Barra: de inicio a fecha límite · rombo: sólo fecha límite · debajo: cada subtarea en su tramo</span></div>';
        if (!filas) {
            return '<div class="' + raizGantt + '">' + cab + '<div class="seg-vacio-mini" style="padding:40px">No hay tareas con fecha en este periodo.</div></div>';
        }
        return '<div class="' + raizGantt + '">' + cab + '<div class="seg-gantt-scroll"><div class="seg-gantt-inner"' +
            (zoom > 1 ? ' style="width:calc(var(--seg-gantt-lbl) + (100% - var(--seg-gantt-lbl)) * ' + zoom + ')"' : '') + '>' +
            '<div class="seg-gantt-row is-grupo" style="min-height:30px"><div class="seg-gantt-label" style="font-size:.68rem;font-weight:800;color:var(--seg-faint);text-transform:uppercase;letter-spacing:.06em">Tarea</div>' +
            '<div class="seg-gantt-track"><div class="seg-gantt-scale seg-gantt-meses' + (mensual ? ' is-anios' : '') + '" style="' + plantilla + '">' +
            meses.map(x => '<div style="grid-column:span ' + x.n + '">' +
                esc(mensual ? (px(x.dias) >= 28 ? x.k : '') : x.n > 2 ? C.MESES_LARGOS[+x.k.slice(5) - 1] + ' ' + x.k.slice(0, 4) : C.MESES_LARGOS[+x.k.slice(5) - 1].slice(0, 3)) + '</div>').join('') + '</div>' +
            '<div class="seg-gantt-scale" style="' + plantilla + '">' +
            // Meses angostos: sólo la inicial (E F M A…); aún más angostos, nada.
            cols.map(c => '<div' + (c.esHoy ? ' class="is-hoy"' : '') + '>' +
                esc(!mensual || px(c.dias) >= 30 ? c.lbl : px(c.dias) >= 10 ? c.lbl[0].toUpperCase() : '') + '</div>').join('') + '</div>' + lineaHoy(true) + '</div></div>' +
            filas + '</div></div></div>';
    }

    /* ==========================================================================
       Vista: Resumen
       ========================================================================== */
    /** Las tareas detrás de cada cifra del Resumen (las mismas reglas con que se cuentan). */
    function gruposResumen(h) {
        const todas = alcance(), mes = h.slice(0, 7);
        const abiertas = todas.filter(C.estaAbierta);
        const porFecha = l => l.slice().sort((a, b) => (a.fecha_limite < b.fecha_limite ? -1 : 1));
        const mesDe = ts => (ts ? C.aISO(new Date(ts)).slice(0, 7) : '');
        return {
            nuevas: todas.filter(t => mesDe(t.creado_en) === mes),
            cerradas: todas.filter(t => t.estatus === 'completada' && mesDe(t.completada_en) === mes),
            a_tiempo: todas.filter(t => C.completadaATiempo(t) === true),
            tarde: todas.filter(t => C.completadaATiempo(t) === false),
            vencidas: porFecha(abiertas.filter(t => C.situacion(t, h) === 'vencida')),
            proximas: porFecha(abiertas.filter(t => { const n = C.diasEntre(h, t.fecha_limite); return n != null && n >= 0 && n <= 30; })),
            renov: porFecha(abiertas.filter(t => ['renovacion', 'certificado'].includes(t.tipo) && t.fecha_limite)),
            carga: nombre => porFecha(abiertas.filter(t => (String(t.responsable || '').trim() || 'Sin responsable') === nombre)),
        };
    }
    const RES_TITULO = {
        nuevas: ['Nuevas este mes', 'folder-plus', '#2b77b8'], cerradas: ['Cerradas este mes', 'circle-check', '#16a34a'],
        a_tiempo: ['Cerradas a tiempo', 'bullseye', '#16a34a'], tarde: ['Cerradas después de su fecha', 'calendar-xmark', '#d97706'],
        vencidas: ['Vencidas', 'triangle-exclamation', '#dc2626'], proximas: ['Próximos 30 días', 'calendar-week', '#2b77b8'],
        renov: ['Renovaciones y certificados', 'certificate', '#0e7f96'],
    };
    /** Clic en una cifra del Resumen. */
    function clicResumen(el) {
        const k = el.dataset.res, f = state.filtros;
        const aLista = cambio => {
            Object.assign(f, { estatus: [], situacion: '' }, cambio);
            state.vista = 'lista'; guardarPrefs(); renderTodo(); window.scrollTo({ top: 0, behavior: 'smooth' });
        };
        if (k === 'estatus') { aLista({ estatus: [el.dataset.v] }); return; }
        if (k === 'todas') { aLista({ verCerradas: true }); asegurarHistorial(); return; }
        if (k === 'abiertas') { aLista({ verCerradas: false }); return; }
        if (k === 'situacion') { aLista({ situacion: el.dataset.v }); return; }
        if (k === 'gente') { state.resGente = true; renderTodo(); return; }
        if (!obtenerExtra()) return;
        if (k === 'pasar') { extra.pasarPendientes(); return; }
        const g = gruposResumen(hoy());
        if (k === 'carga') { extra.verCarga(el.dataset.v, g.carga(el.dataset.v)); return; }
        const r = RES_TITULO[k];
        if (r) extra.lista({ titulo: r[0], ico: r[1], color: r[2], tareas: g[k] });
    }

    function htmlResumen(h) {
        const todas = alcance();
        const s = C.estadisticas(todas, h);
        const sel = state.filtros.subdirecciones;
        const porSd = C.estadisticasPorSubdireccion(todas, h).filter(x => !sel.length || sel.includes(x.clave));
        const abiertas = todas.filter(C.estaAbierta);

        // Estado general: dona por estatus.
        const conteo = C.ESTATUS.filter(e => e.clave !== 'cancelada').map(e => ({ e, n: todas.filter(t => t.estatus === e.clave).length }));
        const total = conteo.reduce((a, x) => a + x.n, 0);
        let acum = 0;
        const segmentos = total ? conteo.filter(x => x.n).map(x => {
            const a = acum / total * 360; acum += x.n; const b = acum / total * 360;
            return x.e.color + ' ' + a.toFixed(2) + 'deg ' + b.toFixed(2) + 'deg';
        }).join(',') : 'var(--seg-border) 0 360deg';
        // Cada cifra abre justo lo que cuenta: un estatus filtra la lista; lo demás, su lista.
        const cifra = (k, txt, n, clase) => '<button type="button" class="' + (clase || '') + '" data-accion="res" data-res="' + k + '"' + (n ? '' : ' disabled') + tip(txt + ': ' + n, n ? 'Clic para verlas.' : '') + '><b>' + n + '</b><small>' + txt + '</small></button>';
        const dona = '<div class="seg-donut-wrap"><button type="button" class="seg-donut" data-accion="res" data-res="todas"' + (total ? '' : ' disabled') + tip('Todas las tareas', 'Clic para verlas en la lista, también las cerradas.') + ' style="background:conic-gradient(' + segmentos + ')"><span class="seg-donut-c"><span><b>' + total + '</b><small>tareas</small></span></span></button>' +
            '<div class="seg-legend">' + conteo.map(x => '<button type="button" data-accion="res" data-res="estatus" data-v="' + x.e.clave + '" style="--c:' + x.e.color + '"' + (x.n ? '' : ' disabled') + tip(x.e.nombre, x.n ? 'Clic para ver sólo esas.' : 'Ninguna.', { c: x.e.color }) + '><i></i>' + x.e.nombre + '<b>' + x.n + '</b></button>').join('') + '</div></div>';

        const mes = h.slice(0, 7);
        const g = gruposResumen(h);
        const panelCumpl = '<div class="seg-gauge" style="color:' + (s.cumplimiento == null ? 'var(--seg-faint)' : s.cumplimiento >= 85 ? 'var(--seg-ok)' : s.cumplimiento >= 60 ? 'var(--seg-warn)' : 'var(--seg-danger)') + '">' +
            (s.cumplimiento == null ? '—' : s.cumplimiento + '%') + '</div>' +
            '<div style="font-size:.8rem;color:var(--seg-muted);margin:4px 0 14px">' + (s.con_fecha_cerradas ? s.a_tiempo + ' de ' + s.con_fecha_cerradas + ' tareas cerradas se completaron en fecha' : 'Se calcula al cerrar tareas con fecha límite') +
              (g.a_tiempo.length || g.tarde.length ? '<span class="seg-res-links">' + [['a_tiempo', plural(g.a_tiempo.length, 'a tiempo', 'a tiempo')], ['tarde', plural(g.tarde.length, 'después', 'después')]].filter(x => g[x[0]].length)
                  .map(x => '<button type="button" class="seg-link" data-accion="res" data-res="' + x[0] + '">' + x[1] + '</button>').join(' · ') + '</span>' : '') + '</div>' +
            '<div class="seg-sd-foot" style="margin:0 0 4px"><span>Avance general</span><b>' + s.avance + '%</b></div><div class="seg-bar" style="--c:var(--seg-accent)"><span style="width:' + s.avance + '%"></span></div>';
        const panelMes = '<div class="seg-sd-nums" style="margin:0">' +
            cifra('nuevas', 'Nuevas', g.nuevas.length) + cifra('cerradas', 'Cerradas', g.cerradas.length) +
            cifra('vencidas', 'Vencidas hoy', g.vencidas.length, g.vencidas.length ? 'is-danger' : '') + '</div>' +
            '<div class="seg-res-links"><button type="button" class="seg-link" data-accion="res" data-res="abiertas">' + plural(abiertas.length, 'tarea abierta', 'tareas abiertas') + '</button> · ' +
              '<button type="button" class="seg-link" data-accion="res" data-res="situacion" data-v="por_vencer">' + s.por_vencer + ' por vencer</button></div>';

        const sdCards = '<div class="seg-sd-grid">' + porSd.map(x =>
            '<button type="button" class="seg-sd-card" style="--c:' + x.color + '" data-accion="sd" data-sd="' + x.clave + '"' +
            tip(x.nombre, 'Clic para ver su lista de tareas.', { c: x.color }) + '>' +
            '<div class="seg-sd-top"><span class="seg-sd-ico"><i class="fas fa-' + x.icono + '"></i></span><span class="seg-sd-name">' + esc(x.nombre) + '</span></div>' +
            '<div class="seg-sd-nums"><div><b>' + x.abiertas + '</b><small>Abiertas</small></div>' +
            '<div class="' + (x.vencidas ? 'is-danger' : '') + '"><b>' + x.vencidas + '</b><small>Vencidas</small></div>' +
            '<div class="' + (x.por_vencer ? 'is-warn' : '') + '"><b>' + x.por_vencer + '</b><small>Por vencer</small></div></div>' +
            '<div class="seg-bar"><span style="width:' + x.avance + '%"></span></div>' +
            '<div class="seg-sd-foot"><span>' + x.completadas + '/' + x.total + ' completadas</span><span>' + (x.cumplimiento == null ? '' : x.cumplimiento + '% a tiempo') + '</span></div></button>').join('') + '</div>';

        const li = (t, extra) => {
            const sd = C.SUBDIR[t.subdireccion] || { color: '#64748b', corto: '' };
            const sit = C.situacion(t, h);
            return '<div class="seg-li" data-id="' + t.id + '"><span class="seg-li-dot" style="--c:' + sd.color + '"></span>' +
                '<div class="seg-li-txt"><b>' + esc(t.titulo) + '</b><small>' + esc(sd.corto) + (t.responsable ? ' · ' + esc(t.responsable) : '') + '</small></div>' +
                '<span class="seg-li-when is-' + sit + '">' + esc(extra || C.relativo(t.fecha_limite, h)) + '</span>' +
                '<button type="button" class="seg-wa' + (C.telefonoWhatsApp(t.responsable_tel) ? '' : ' is-sin-tel') + '" style="width:28px;height:28px;font-size:.9rem" data-accion="whatsapp"' + tipWhatsApp(t) + '><i class="fab fa-whatsapp"></i></button></div>';
        };
        const { vencidas, proximas, renov } = g;
        const carga = new Map();
        abiertas.forEach(t => {
            const n = String(t.responsable || '').trim() || 'Sin responsable';
            const x = carga.get(n) || { n, total: 0, venc: 0 };
            x.total++; if (C.situacion(t, h) === 'vencida') x.venc++;
            carga.set(n, x);
        });
        const cargaTop = [...carga.values()].sort((a, b) => b.total - a.total || b.venc - a.venc).slice(0, state.resGente ? undefined : 10);
        const maxCarga = Math.max(1, ...cargaTop.map(x => x.total));

        const listaHTML = (k, vacio, extra, arr = g[k]) => arr.length
            ? '<div class="seg-list-mini">' + arr.slice(0, 10).map(t => li(t, extra && extra(t))).join('') + '</div>' + (arr.length > 10 ? '<button type="button" class="seg-res-mas" data-accion="res" data-res="' + k + '">y ' + (arr.length - 10) + ' más<i class="fas fa-chevron-right"></i></button>' : '')
            : '<div class="seg-vacio-mini">' + vacio + '</div>';

        return '<div class="seg-dash">' +
            '<div class="seg-panel seg-span-4"><h4><i class="fas fa-chart-pie"></i>Estado general</h4>' + dona + '</div>' +
            '<div class="seg-panel seg-span-4"><h4><i class="fas fa-bullseye"></i>Cumplimiento a tiempo</h4>' + panelCumpl + '</div>' +
            '<div class="seg-panel seg-span-4"><h4><i class="fas fa-calendar-check"></i>' + C.MESES_LARGOS[+mes.slice(5, 7) - 1] + '</h4>' + panelMes + '</div>' +
            '<div class="seg-panel seg-span-12"><h4><i class="fas fa-sitemap"></i>Por subdirección<span class="seg-panel-n">Clic para ver su lista</span></h4>' + sdCards + '</div>' +
            '<div class="seg-panel seg-span-6"><h4><i class="fas fa-triangle-exclamation" style="color:var(--seg-danger)"></i>Atención inmediata<span class="seg-panel-n">' + plural(vencidas.length, 'vencida', 'vencidas') + '</span></h4>' +
              listaHTML('vencidas','Nada vencido. ¡Bien!') + '</div>' +
            '<div class="seg-panel seg-span-6"><h4><i class="fas fa-calendar-week"></i>Próximos 30 días<span class="seg-panel-n">' + proximas.length + '</span></h4>' +
              listaHTML('proximas','Nada vence en los próximos 30 días.', t => C.fechaCorta(t.fecha_limite)) + '</div>' +
            '<div class="seg-panel seg-span-7"><h4><i class="fas fa-certificate"></i>Renovaciones y certificados<span class="seg-panel-n">' + renov.length + '</span></h4>' +
              listaHTML('renov','Sin renovaciones ni certificados registrados. Agrégalos con tipo "Renovación" o "Certificado / licencia" y su ciclo.', t => C.fechaCorta(t.fecha_limite)) + '</div>' +
            '<div class="seg-panel seg-span-5"><h4><i class="fas fa-users"></i>Carga por responsable<span class="seg-panel-n">abiertas · vencidas en rojo</span></h4>' +
              (cargaTop.length ? cargaTop.map(x => '<button type="button" class="seg-load-row" data-accion="res" data-res="carga" data-v="' + esc(x.n) + '"' + tip(x.n, plural(x.total, 'tarea abierta', 'tareas abiertas') + (x.venc ? ' · ' + plural(x.venc, 'vencida', 'vencidas') : ' · nada vencido') + '. Clic para verlas.', { ico: 'user' }) + '><span>' + esc(x.n) + '</span><span class="seg-load-bar">' +
                '<i style="width:' + (x.venc / maxCarga * 100) + '%;background:var(--seg-danger)"></i><i style="width:' + ((x.total - x.venc) / maxCarga * 100) + '%;background:var(--seg-accent-2)"></i></span><b>' + x.total + '</b></button>').join('') +
                  (carga.size > cargaTop.length ? '<button type="button" class="seg-res-mas" data-accion="res" data-res="gente">y ' + plural(carga.size - cargaTop.length, 'persona más', 'personas más') + '<i class="fas fa-chevron-down"></i></button>' : '') +
                  (obtenerExtra() && extra.puedePasar() ? '<button type="button" class="seg-btn seg-btn-sm seg-res-pasar" data-accion="res" data-res="pasar"' + tip('Pasar pendientes', 'Las tareas de una persona pasan a otra de una vez: vacaciones, cambio de área o baja.', { ico: 'people-arrows' }) + '><i class="fas fa-people-arrows"></i>Pasar pendientes de una persona a otra</button>' : '')
                : '<div class="seg-vacio-mini">Sin tareas abiertas.</div>') + '</div>' +
            '</div>';
    }

    /* ==========================================================================
       Menú flotante
       ========================================================================== */
    function abrirMenu(anchor, cfg) {
        cerrarMenu();
        const el = $('seg-menu');
        if (!el || !anchor) return;
        const items = cfg.items || [];
        let html = cfg.titulo ? '<div class="seg-menu-title">' + esc(cfg.titulo) + '</div>' : '';
        if (cfg.buscar) html += '<div style="padding:2px 2px 6px"><input type="text" class="seg-menu-q" placeholder="' + esc(cfg.buscar) + '" autocomplete="off"></div>' +
            (cfg.libre ? '<button type="button" class="seg-menu-item seg-menu-libre" hidden><i class="fas fa-pen" style="width:16px"></i><span></span></button>' : '');
        if (cfg.html) html += cfg.html;
        html += '<div class="seg-menu-items">' + items.map((it, i) => it.sep ? '<div class="seg-menu-sep"></div>' :
            it.grupo ? '<div class="seg-menu-grupo">' + esc(it.grupo) + '</div>' :
            '<button type="button" class="seg-menu-item' + (it.sel ? ' is-sel' : '') + (it.peligro ? ' is-danger' : '') + '" data-i="' + i + '" data-q="' + esc(C.normalizar((it.texto || '') + ' ' + (it.sub || ''))) + '"' + (it.color ? ' style="--c:' + it.color + '"' : '') + '>' +
            (it.color && !it.icono ? '<span class="seg-sw"></span>' : '') + (it.icono ? '<i class="' + (it.icono.includes(' ') ? it.icono : 'fas fa-' + it.icono) + '"' + (it.color ? ' style="color:' + it.color + ';width:16px"' : ' style="width:16px"') + '></i>' : '') +
            (it.avatar ? avatar(it.avatar) : '') +
            '<span style="min-width:0;flex:1"><span style="display:block;overflow:hidden;text-overflow:ellipsis">' + esc(it.texto) + '</span>' + (it.sub ? '<small style="display:block;color:var(--seg-faint);font-weight:500;font-size:.72rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(it.sub) + '</small>' : '') + '</span>' +
            (it.sel ? '<i class="fas fa-check"></i>' : '') + '</button>').join('') + '</div>';
        el.innerHTML = html;
        el.hidden = false;
        // Abierto desde una ventana, va por encima de ella.
        el.style.zIndex = $('seg-modal') && $('seg-modal').contains(anchor) ? '2466' : '';
        el.style.minWidth = (cfg.ancho || 210) + 'px';
        state.menu = { anchor, cfg, el };
        posicionar(el, anchor);
        el.querySelectorAll('.seg-menu-item[data-i]').forEach(b => b.addEventListener('click', () => {
            const it = items[+b.dataset.i];
            cerrarMenu();
            if (cfg.alElegir) cfg.alElegir(it.valor, it);
        }));
        const q = el.querySelector('.seg-menu-q');
        if (q) {
            const libre = el.querySelector('.seg-menu-libre');
            const candidatos = () => [...el.querySelectorAll('.seg-menu-item[data-i]:not([hidden])')].filter(b => !items[+b.dataset.i].fijo);
            const filtrar = () => {
                const v = C.normalizar(q.value);
                const partes = v.split(/\s+/).filter(Boolean);
                el.querySelectorAll('.seg-menu-item[data-i]').forEach(b => {
                    const it = items[+b.dataset.i];
                    b.hidden = !(it.fijo || !partes.length || partes.every(p => (b.dataset.q || '').includes(p)));
                });
                el.querySelectorAll('.seg-menu-grupo').forEach(g => { g.hidden = partes.length > 0; });
                if (libre) {
                    libre.hidden = !q.value.trim();
                    libre.querySelector('span').textContent = 'Usar «' + q.value.trim() + '»';
                }
            };
            if (libre) libre.addEventListener('click', () => { const texto = q.value.trim(); cerrarMenu(); cfg.libre(texto); });
            q.addEventListener('input', filtrar);
            q.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const texto = q.value.trim();
                    const cand = candidatos();
                    if (texto && cand.length) cand[0].click();
                    else if (texto && cfg.libre) { cerrarMenu(); cfg.libre(texto); }
                    else el.querySelector('.seg-menu-item[data-i]:not([hidden])')?.click();
                } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    el.querySelector('.seg-menu-item[data-i]:not([hidden])')?.focus();
                }
            });
            setTimeout(() => q.focus(), 20);
        } else {
            setTimeout(() => (el.querySelector('.seg-menu-item.is-sel') || el.querySelector('.seg-menu-item'))?.focus({ preventScroll: true }), 20);
        }
        if (cfg.montar) cfg.montar(el);
    }

    function posicionar(el, anchor) {
        const r = anchor.getBoundingClientRect();
        el.style.left = '0px';
        el.style.top = '0px';
        const w = el.offsetWidth, hgt = el.offsetHeight;
        let left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
        let top = r.bottom + 6;
        if (top + hgt > window.innerHeight - 8) top = Math.max(8, r.top - hgt - 6);
        el.style.left = left + 'px';
        el.style.top = top + 'px';
    }

    function cerrarMenu() {
        const el = $('seg-menu');
        if (el && !el.hidden) { el.hidden = true; el.innerHTML = ''; }
        state.menu = null;
    }

    /* Menús de propiedades: sirven igual para la lista que para el panel. */
    function menuEstatus(anchor, t, alElegir) {
        // Sin la validación instalada no existe «Por validar»; con ella, quien no
        // es admin no puede poner «Completada»: entrega (Por validar).
        // «Incompleta» sólo la pone quien valida, y sobre una tarea que ya existe.
        const lista = C.ESTATUS.filter(e => e.clave === t.estatus
            || (e.clave === 'por_validar' ? state.conValidacion
                : e.clave === 'incompleta' ? state.conIncompleta && puedeValidar() && Boolean(buscar(t.id))
                : e.clave === 'completada' ? !requiereValidar() : true));
        abrirMenu(anchor, {
            titulo: 'Estatus',
            items: lista.map(e => ({ valor: e.clave, texto: e.clave === 'por_validar' && requiereValidar() && t.estatus !== 'por_validar' ? 'Entregar · por validar' : e.nombre,
                color: e.color, icono: e.icono, sel: t.estatus === e.clave })),
            alElegir,
        });
    }
    function menuPrioridad(anchor, t, alElegir) {
        abrirMenu(anchor, {
            titulo: 'Prioridad',
            items: C.PRIORIDADES.map(p => ({ valor: p.clave, texto: p.nombre, color: p.color, icono: 'flag', sel: t.prioridad === p.clave })),
            alElegir,
        });
    }
    function menuFecha(anchor, t, campo, alElegir) {
        const h = hoy();
        const finMes = (() => { const d = C.deISO(h); return C.aISO(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)); })();
        const viernes = C.sumarDias(h, (5 - C.deISO(h).getDay() + 7) % 7);
        const rapidas = [['Hoy', h], ['Mañana', C.sumarDias(h, 1)], ['Viernes', viernes], ['En 1 semana', C.sumarDias(h, 7)],
            ['En 15 días', C.sumarDias(h, 15)], ['Fin de mes', finMes], ['En 1 mes', C.sumarMeses(h, 1)], ['En 3 meses', C.sumarMeses(h, 3)]];
        abrirMenu(anchor, {
            titulo: campo === 'fecha_inicio' ? 'Fecha de inicio' : 'Fecha límite',
            ancho: 260,
            html: '<div style="padding:2px"><input type="date" class="seg-menu-fecha" value="' + esc(t[campo] || '') + '"></div>' +
                '<div class="seg-menu-quick">' + rapidas.map(([txt, iso]) => '<button type="button" class="seg-menu-item" data-f="' + iso + '">' + txt + '<small style="margin-left:auto;color:var(--seg-faint)">' + C.fechaCorta(iso).replace(/ \d+$/, '') + '</small></button>').join('') + '</div>' +
                (t[campo] ? '<div class="seg-menu-sep"></div><button type="button" class="seg-menu-item is-danger" data-f="">Quitar fecha</button>' : ''),
            montar(el) {
                const inp = el.querySelector('.seg-menu-fecha');
                inp.addEventListener('change', () => { if (inp.value) { cerrarMenu(); alElegir(inp.value); } });
                el.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { cerrarMenu(); alElegir(b.dataset.f || null); }));
            },
        });
    }
    function menuResponsable(anchor, t, alElegir, opc) {
        const otro = Boolean(opc && opc.otro);
        const titulo = otro ? 'Agregar responsable' : 'Responsable';
        // Si la lista aún viene en camino, se abre ya y se rellena al llegar.
        const pend = state.personasPromesa || (!state.personasCargadas ? cargarPersonas() : null);
        if (pend) pend.then(() => { if (state.menu && state.menu.anchor === anchor && state.menu.cfg.titulo === titulo && !state.menu.el.querySelector('.seg-menu-q').value) menuResponsable(anchor, t, alElegir, opc); });
        const actual = C.normalizar(personaDe(t));
        const conocidos = new Set(state.personas.map(p => C.normalizar(p.nombre)));
        const extra = [];
        state.tareas.forEach(tt => todosResp(tt).forEach(x => {
            const n = personaDe(x);
            if (n && !conocidos.has(C.normalizar(n))) { conocidos.add(C.normalizar(n)); extra.push({ nombre: n, num: x.responsable_num || null, tel: x.responsable_tel || '', puesto: '', cargo: x.responsable_nombre ? x.responsable : '' }); }
        }));
        // Al agregar otro, no se ofrece a quien ya está en la tarea.
        const yaEstan = new Set(todosResp(t).map(x => C.normalizar(personaDe(x))));
        const sdT = C.SUBDIR[t.subdireccion];
        // Primero los usuarios del área de la tarea, luego los demás usuarios, y al final Colaboradores.
        const grupo = p => (p.cuenta ? (sdT && p.sd === t.subdireccion ? 0 : 1) : 2);
        // Dentro de cada grupo, primero quien tiene cargo (por cargo) y luego el resto por nombre.
        const etiqueta = p => p.cargo || p.nombre;
        const personas = state.personas.concat(extra).filter(p => !otro || !yaEstan.has(C.normalizar(p.nombre))).sort((a, b) => grupo(a) - grupo(b) || (!a.cargo) - (!b.cargo) || etiqueta(a).localeCompare(etiqueta(b), 'es'));
        const titulos = [sdT ? 'Usuarios de ' + sdT.corto : 'Usuarios del sistema', sdT ? 'Otros usuarios del sistema' : 'Usuarios del sistema', 'Colaboradores y otros'];
        const areaDe = p => (C.SUBDIR[p.sd] ? C.SUBDIR[p.sd].corto + (p.ger ? ' · ' + p.ger : '') : '');
        const items = otro ? [] : [{ valor: '__nadie__', texto: 'Sin responsable', icono: 'user-slash', fijo: true }];
        let previo = -1;
        personas.forEach(p => {
            const g = grupo(p);
            if (g !== previo && (g < 2 || items.length > (otro ? 0 : 1))) items.push({ grupo: titulos[g] });
            previo = g;
            // Con cargo: el cargo en grande y quién lo ocupa debajo (también se busca por nombre).
            items.push({
                valor: p, texto: etiqueta(p), avatar: p.nombre, sel: C.normalizar(p.nombre) === actual,
                sub: (p.cargo ? [p.nombre, p.tel] : [p.puesto || areaDe(p), p.tel]).filter(Boolean).join(' · ') || p.email || '',
            });
        });
        abrirMenu(anchor, {
            titulo, buscar: 'Buscar cargo, persona o escribir…', ancho: 340, items,
            alElegir: v => alElegir(v === '__nadie__' ? null : v),
            libre: texto => alElegir({ nombre: texto, num: null, tel: '' }),
        });
    }
    function menuSimple(anchor, titulo, opciones, actual, alElegir) {
        abrirMenu(anchor, { titulo, items: opciones.map(o => Object.assign({ sel: o.valor === actual }, o)), alElegir });
    }

    /* Con cargo (y la base lista), la tarea queda asignada al cargo:
       «responsable» = cargo y «responsable_nombre» = quien lo ocupa (para el
       WhatsApp y para saber a quién se le asignó). */
    function patchResponsable(t, p) {
        const base = patchResponsableSinCuenta(t, p);
        if (!state.conMejoras) return base;
        // La cuenta va con la persona: la elegida, la del que sube a principal, o ninguna.
        const otros = state.conCorresp ? otrosDe(t) : [];
        const cuenta = !p ? (otros[0] ? otros[0].responsable_email || null : null)
            : C.normalizar(p.nombre) === C.normalizar(personaDe(t)) && !p.email ? t.responsable_email || null
            : (p.cuenta && p.email) || null;
        return Object.assign(base, { responsable_email: cuenta });
    }
    function patchResponsableSinCuenta(t, p) {
        const vacio = state.conCargo ? { responsable_nombre: null } : {};
        const otros = state.conCorresp ? otrosDe(t) : [];
        // Sin principal pero con otros: el primero de ellos pasa a ser el principal.
        if (!p && otros.length) {
            const [primero, ...resto] = otros;
            return Object.assign({}, vacio, { responsable: primero.responsable, responsable_num: primero.responsable_num || null,
                responsable_tel: primero.responsable_tel || null, corresponsables: resto },
            state.conCargo ? { responsable_nombre: primero.responsable_nombre || null } : {},
            state.conNota ? { responsable_nota: primero.responsable_nota || null } : {});
        }
        if (!p) return Object.assign({ responsable: null, responsable_num: null, responsable_tel: null }, vacio, state.conNota ? { responsable_nota: null } : {});
        // Quien pasa a ser el principal deja de estar entre los demás.
        const sinEl = otros.filter(x => C.normalizar(personaDe(x)) !== C.normalizar(p.nombre));
        const quitar = sinEl.length !== otros.length ? { corresponsables: sinEl } : {};
        // La nota es de la persona: si cambia, se lleva la suya (o ninguna).
        const eraOtro = otros.find(x => C.normalizar(personaDe(x)) === C.normalizar(p.nombre));
        const mismo = C.normalizar(p.nombre) === C.normalizar(personaDe(t));
        const cargo = state.conCargo ? String(p.cargo || '').trim() : '';
        return Object.assign({}, vacio, {
            responsable: cargo || p.nombre,
            responsable_num: p.num || null,
            responsable_tel: p.tel || (mismo ? t.responsable_tel : null) || null,
        }, cargo ? { responsable_nombre: p.nombre } : {}, quitar,
        state.conNota && !mismo ? { responsable_nota: (eraOtro && eraOtro.responsable_nota) || null } : {});
    }

    /** Agrega a alguien más a la tarea (desde el panel). */
    function agregarOtro(t, p) {
        if (!p) return;
        const nuevo = itemResponsable(p);
        if (todosResp(t).some(x => C.normalizar(personaDe(x)) === C.normalizar(personaDe(nuevo)))) {
            toast(nuevo.responsable + ' ya es responsable de esta tarea.', 'info');
            return;
        }
        const otros = otrosDe(t);
        if (otros.length >= MAX_OTROS) { toast('Una tarea admite hasta ' + (MAX_OTROS + 1) + ' responsables.', 'error'); return; }
        cambiarDesdePanel({ corresponsables: otros.concat([nuevo]) });
        // Recién agregado, se ofrece escribirle su nota (se puede cerrar sin nada).
        const i = otros.length;
        setTimeout(() => {
            const b = document.querySelector('#seg-drawer [data-dr="otro-nota"][data-i="' + i + '"]');
            if (b) notaDeOtro(b, t, i);
        }, 40);
    }

    /** Editor de una nota para un responsable. */
    function editarNota(anchor, nombre, actual, alGuardar) {
        state.ultimaNota = actual || '';
        abrirMenu(anchor, {
            titulo: 'Nota para ' + nombre, ancho: 340,
            html: '<div class="seg-menu-nota-box"><textarea class="seg-menu-nota" maxlength="' + C.LIMITES.nota + '" rows="3" ' +
                'placeholder="Ej. Tú consigues la cotización y la mandas el viernes.">' + esc(actual || '') + '</textarea>' +
                '<small class="seg-menu-nota-ayuda">Se le manda en su recordatorio por WhatsApp.</small></div>',
            items: [{ valor: 'guardar', texto: 'Guardar nota', icono: 'check', color: '#12304f' }]
                .concat(actual ? [{ valor: 'quitar', texto: 'Quitar la nota', icono: 'trash-can', peligro: true }] : []),
            montar(el) {
                const ta = el.querySelector('.seg-menu-nota');
                setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 30);
                ta.addEventListener('input', () => { state.ultimaNota = ta.value; });
                ta.addEventListener('keydown', e => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); el.querySelector('.seg-menu-item[data-i="0"]').click(); }
                });
            },
            alElegir: v => alGuardar(v === 'quitar' ? '' : String(state.ultimaNota || '').trim().slice(0, C.LIMITES.nota)),
        });
    }
    function notaDeOtro(anchor, t, i) {
        const x = otrosDe(t)[i];
        if (!x) return;
        editarNota(anchor, personaDe(x), x.responsable_nota || '', nota => {
            const otros = otrosDe(t);
            if (!otros[i] || (otros[i].responsable_nota || '') === nota) return;
            cambiarDesdePanel({ corresponsables: otros.map((y, k) => (k === i ? Object.assign({}, y, { responsable_nota: nota || null }) : y)) });
        });
    }

    /* ==========================================================================
       WhatsApp
       ========================================================================== */
    function recordar(id, anchor, cual) {
        const t = buscar(id);
        if (!t) return;
        const otros = otrosDe(t);
        // Con varios responsables, primero se elige a quién.
        if (cual == null && otros.length && t.responsable) {
            abrirMenu(anchor, {
                titulo: '¿A quién le recuerdas?', ancho: 320,
                items: todosResp(t).map((x, i) => ({
                    valor: String(i), texto: x.responsable, avatar: personaDe(x),
                    sub: [x.responsable_nombre, x.responsable_tel ? 'WhatsApp ' + x.responsable_tel : 'Sin WhatsApp: se pide al elegir',
                        x.responsable_nota ? 'Nota: ' + x.responsable_nota : ''].filter(Boolean).join(' · '),
                })),
                alElegir: v => setTimeout(() => recordar(id, anchor, +v), 0),
            });
            return;
        }
        const n = cual > 0 && otros[cual - 1] ? cual : 0;
        // «v» es la tarea vista desde quien recibe el recordatorio.
        const v = n ? Object.assign({}, t, { responsable_nota: null }, otros[n - 1]) : t;
        const guardarTel = raw => (n
            ? actualizar(t.id, { corresponsables: otros.map((x, i) => (i === n - 1 ? Object.assign({}, x, { responsable_tel: raw }) : x)) }, { bitacora: false, silencioso: true })
            : actualizar(t.id, { responsable_tel: raw }, { bitacora: false, silencioso: true }));
        if (!C.telefonoWhatsApp(v.responsable_tel)) {
            state.ultimoTel = '';
            abrirMenu(anchor, {
                titulo: 'WhatsApp de ' + (personaDe(v) || 'el responsable'), ancho: 280,
                html: '<div style="padding:2px 2px 6px"><input type="text" class="seg-menu-tel" inputmode="tel" placeholder="10 dígitos, ej. 55 1234 5678"></div>',
                items: [
                    { valor: 'guardar', texto: puedeEditar() ? 'Guardar número y enviar' : 'Enviar a este número', icono: 'fab fa-whatsapp', color: '#25a55a' },
                    { valor: 'sin', texto: 'Enviar eligiendo el contacto', icono: 'address-book' },
                ],
                montar(el) {
                    const inp = el.querySelector('.seg-menu-tel');
                    setTimeout(() => inp.focus(), 30);
                    inp.addEventListener('input', () => { state.ultimoTel = inp.value; });
                    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); el.querySelector('.seg-menu-item[data-i="0"]').click(); } });
                },
                alElegir: op => {
                    if (op === 'sin') { abrirWhatsApp(v, ''); return; }
                    const raw = state.ultimoTel || '';
                    const tel = C.telefonoWhatsApp(raw);
                    if (!tel) { toast('Ese número no parece válido: escribe 10 dígitos.', 'error'); return; }
                    if (puedeEditar()) guardarTel(raw.trim());
                    abrirWhatsApp(Object.assign({}, v, { responsable_tel: raw }), tel);
                },
            });
            return;
        }
        abrirWhatsApp(v, C.telefonoWhatsApp(v.responsable_tel));
    }

    function abrirWhatsApp(t, tel) {
        const texto = C.mensajeWhatsApp(t, hoy(), usuario().nombre);
        window.open('https://wa.me/' + (tel || '') + '?text=' + encodeURIComponent(texto), '_blank', 'noopener');
        if (puedeEditar()) actualizar(t.id, { ultimo_recordatorio: new Date().toISOString() }, { bitacora: false, silencioso: true });
        bitacora(t.id, 'whatsapp', { a: t.responsable || null });
    }

    /* ==========================================================================
       Panel de detalle (crear y editar)
       ========================================================================== */
    function abrirTarea(id, opts) {
        const o = opts || {};
        if (!buscar(id)) return;
        flushTextos();
        cerrarMenu();
        state.dr = { modo: 'editar', id, tab: o.tab || 'comentarios', comentarios: null, actividad: null,
            datos: false, ckEditar: [] };
        pintarDrawer();
        mostrarDrawer(true);
        cargarComentarios(id);
        if (o.foco === 'composer') setTimeout(() => $('seg-composer')?.focus(), 260);
    }

    function nuevaTarea(base, opts) {
        if (!puedeEditar()) { toast('Tu acceso a Seguimiento es de solo consulta.', 'error'); return; }
        flushTextos();
        cerrarMenu();
        const t = Object.assign({
            titulo: '', descripcion: '', tipo: 'orden', subdireccion: subdirUnica(), gerencia: gerenciaPorDefecto(), estatus: 'pendiente', prioridad: 'normal',
            responsable: '', responsable_num: null, responsable_tel: '', responsable_nombre: null, responsable_nota: null, corresponsables: [], fecha_inicio: null, fecha_limite: null,
            recurrencia: 'ninguna', aviso_dias: 7, referencia: '', etiquetas: [], checklist: [], evidencias: [],
            clase: state.espacio,
        }, enDiarias() ? { tipo: 'tarea', fecha_limite: hoy(), aviso_dias: 0, subdireccion: sdDiaria() } : {}, base || {});
        // De una plantilla, lo ya armado (las subtareas) se ve de una vez.
        state.dr = Object.assign({ modo: 'crear', id: null, t, tab: 'comentarios', archivos: [] }, opts && opts.plantilla ? { detalles: true } : {});
        pintarDrawer();
        mostrarDrawer(true);
        if (t.subdireccion) autoSubdirector();
        else prepararSubdirectores();
        setTimeout(() => { const ti = $('seg-dr-titulo'); if (ti) { ti.focus(); ti.setSelectionRange(ti.value.length, ti.value.length); } }, 230);
    }

    function tareaDelPanel() {
        const dr = state.dr;
        if (!dr) return null;
        return dr.modo === 'crear' ? dr.t : buscar(dr.id);
    }

    /* Al crear una tarea, quien encabeza la subdirección elegida queda como primer
       responsable (se puede cambiar). Sale del mapa del organigrama de Colaboradores,
       que es lo real: cada quien va donde está comisionado y cuentan los titulares
       fijados a mano, no el puesto capturado. Sólo si no se puede leer Colaboradores,
       se reconoce por el cargo de su usuario. En la Dirección, el responsable se elige
       a mano. Sólo se pone si no hay responsable o si el que hay lo puso esto mismo:
       lo que alguien eligió no se toca. */
    const MAPA_VIGENCIA_MS = 5 * 60 * 1000;
    function titularesMapa() {
        const m = state.mapaTitulares;
        if (m && Date.now() - m.en < MAPA_VIGENCIA_MS) return Promise.resolve(m.nodos);
        // Ya viejo: se usa el que hay (sin esperar) y se renueva por detrás.
        if (m && m.nodos) {
            if (!state.mapaPromesa) leerMapa();
            return Promise.resolve(m.nodos);
        }
        if (state.mapaPromesa) return state.mapaPromesa;
        return leerMapa();
    }
    function leerMapa() {
        state.mapaPromesa = (async () => {
            const f = window.colabTitularesDelMapa;
            if (typeof f !== 'function') return null;
            try {
                const dir = await cargarDirectorio();
                if (!dir || !dir.length) return null;
                const nodos = await f(dir);    // todos los niveles: también arma la cadena de validación
                return Array.isArray(nodos) && nodos.length ? nodos : null;
            } catch (e) {
                console.info('[Seguimiento] Sin el mapa del organigrama:', errTxt(e));
                return null;
            }
        })().then(nodos => {
            state.mapaTitulares = nodos ? { en: Date.now(), nodos } : null;
            return nodos;
        }).finally(() => { state.mapaPromesa = null; });
        return state.mapaPromesa;
    }
    function subdirectorDe(clave, mapa) {
        const sd = C.SUBDIR[clave];
        if (!sd || clave === 'DO') return null;
        const personas = state.personas || [];
        const area = C.normalizar(sd.corto);
        if (mapa) {
            const meta = C.normalizar(sd.nombre);
            const nodos = mapa.filter(n => (!n.nivel || n.nivel === 'subdireccion')
                && [n.ruta && n.ruta.subdireccion, n.capturado, n.nombre].some(x => C.normalizar(x || '') === meta));
            const n = nodos.find(x => /operacion/.test(C.normalizar((x.ruta && x.ruta.direccion) || ''))) || nodos[0];
            if (n) {                                            // el mapa manda, aunque no tenga titular
                const t = n.titular;
                if (!t || !t.nombre) return null;
                const mismos = personas.filter(p => (t.num && p.num && String(p.num) === String(t.num))
                    || (!p.num && C.normalizar(p.nombre) === C.normalizar(t.nombre)));
                const p = mismos.find(x => x.cuenta) || mismos[0] || null;
                const cargoDeEsta = c => { const x = C.normalizar(c || ''); return /^(sub)?director|^enc/.test(x) && x.includes(area); };
                const cargo = n.cargo || (p && cargoDeEsta(p.cargo) ? p.cargo : '')
                    || (t.encargado ? 'Encargado(a) de la ' + sd.nombre : 'Subdirector(a) de ' + sd.corto);
                return Object.assign({ nombre: t.nombre, num: t.num || null, tel: '', puesto: t.puesto || '' }, p || {}, { cargo });
            }
        }
        // Sin el mapa (sin permiso para leer Colaboradores): por el cargo de su usuario.
        const cands = personas.filter(p => p.cuenta && /^subdirector/.test(C.normalizar(p.cargo || '')) && C.normalizar(p.cargo || '').includes(area));
        return cands[0] || null;
    }
    /* La cadena de validación de una tarea, según el organigrama: desde el área del
       responsable hacia arriba, quien encabeza cada nivel, hasta la Dirección.
         · Si el responsable encabeza su área, empieza en el nivel de arriba.
         · Si una misma persona encabeza dos niveles seguidos, es un solo paso.
         · Un nivel sin titular, o cuyo titular no tiene usuario, va igual (la base lo
           marca como saltado): así se ve en la cadena que se saltó y por qué.
       Sin el mapa (sin permiso para leer Colaboradores) no hay cadena: se valida como
       siempre. La base revisa lo que se manda (db/seguimiento_cadena.sql). */
    const NIVEL_CADENA = { coordinacion: 'Coordinación', gerencia: 'Gerencia', subdireccion: 'Subdirección', direccion: 'Dirección', otro: 'Área' };
    async function cadenaPara(t) {
        if (!state.conCadena || !t) return null;
        const pend = state.personasPromesa || (!state.personasCargadas ? cargarPersonas() : null);
        const [mapa] = await Promise.all([titularesMapa().catch(() => null), pend ? pend.catch(() => {}) : null]);
        if (!Array.isArray(mapa) || !mapa.length) return null;
        const porClave = new Map(mapa.map(n => [n.clave, n]));
        const personas = state.personas || [];
        const norm = x => C.normalizar(x || '');
        // ¿Quién es el responsable en el directorio?
        let resp = t.responsable_num ? String(t.responsable_num) : null;
        if (!resp) {
            const nom = norm(personaDe(t));
            const p = nom && personas.find(x => x.num && norm(x.nombre) === nom);
            if (p) resp = String(p.num);
        }
        let nodo = resp ? mapa.find(n => (n.nums || []).some(x => String(x) === resp)) : null;
        // Sin responsable en el mapa: el área de la tarea (su gerencia o su subdirección).
        if (!nodo && t.gerencia) nodo = mapa.find(n => n.nivel === 'gerencia' && [n.nombre, n.capturado, n.ruta && n.ruta.gerencia].some(x => norm(x) === norm(t.gerencia)));
        if (!nodo && C.SUBDIR[t.subdireccion] && t.subdireccion !== 'DO') {
            const sd = norm(C.SUBDIR[t.subdireccion].nombre);
            nodo = mapa.find(n => n.nivel === 'subdireccion' && [n.nombre, n.capturado, n.ruta && n.ruta.subdireccion].some(x => norm(x) === sd));
        }
        if (!nodo) nodo = mapa.find(n => n.nivel === 'direccion' && /operacion/.test(norm(n.nombre)));
        if (!nodo) return null;
        const pasos = [];
        for (let n = nodo, vueltas = 0; n && vueltas < 8; n = n.padre ? porClave.get(n.padre) : null, vueltas++) {
            const tit = n.titular;
            if (tit && resp && String(tit.num) === resp) continue;           // él mismo encabeza: empieza arriba
            const ant = pasos[pasos.length - 1];
            if (tit && ant && ant.num && String(ant.num) === String(tit.num)) {   // la misma persona, dos niveles
                ant.area = ant.area + ' y ' + n.nombre;
                ant.nivel = n.nivel;
                continue;
            }
            const cuentas = tit && tit.num ? personas.filter(p => p.cuenta && p.email && String(p.num) === String(tit.num)) : [];
            pasos.push({
                nivel: NIVEL_CADENA[n.nivel] ? n.nivel : 'otro', area: n.nombre,
                num: tit ? (tit.num || null) : null, nombre: tit ? tit.nombre : null,
                email: cuentas.length ? String(cuentas[0].email).toLowerCase() : null,
            });
        }
        return pasos.length ? pasos : null;
    }
    /** La cadena tal como la guardará la base (quién toma cada paso, también las cuentas de área),
        para mostrarla antes de entregar. Sin db/seguimiento_cadena_cuentas_area.sql, la del mapa. */
    const cadenaPrevia = t => async cad => {
        if (!cad) return cad;
        try {
            const c = await sb();
            const { data, error } = await c.rpc('seguimiento_cadena_previa', { p_cadena: cad, p_subdireccion: t.subdireccion });
            return !error && Array.isArray(data) && data.length ? data : cad;
        } catch (_) { return cad; }
    };

    /* El mapa y la lista de personas se preparan desde que se abre «Nueva tarea»
       (y una vez al cargar el módulo, con el navegador desocupado): al elegir la
       subdirección, el subdirector aparece al instante, sin esperar. */
    function prepararSubdirectores() {
        if (!state.personasCargadas && !state.personasPromesa) cargarPersonas();
        titularesMapa().catch(() => null);
    }

    async function autoSubdirector() {
        const dr = state.dr;
        if (!dr || dr.modo !== 'crear') return;
        const t = dr.t;
        const puso = dr.respAuto && C.normalizar(personaDe(t)) === C.normalizar(dr.respAuto);
        if (personaDe(t) && !puso) return;                      // ya hay uno elegido a mano
        if (t.subdireccion === 'DO' || !C.SUBDIR[t.subdireccion]) {
            if (puso) { dr.respAuto = null; cambiarDesdePanel(patchResponsable(t, null)); }
            return;
        }
        const clave = t.subdireccion;
        const pend = state.personasPromesa || (!state.personasCargadas ? cargarPersonas() : null);
        const [mapa] = await Promise.all([titularesMapa().catch(() => null), pend ? pend.catch(() => {}) : null]);
        if (state.dr !== dr) return;                            // se cerró o se abrió otra
        if (t.subdireccion !== clave) return;                   // cambió de área mientras se leía
        if (personaDe(t) && !(dr.respAuto && C.normalizar(personaDe(t)) === C.normalizar(dr.respAuto))) return;   // lo eligieron a mano mientras tanto
        const p = subdirectorDe(t.subdireccion, mapa);
        if (!p) { if (puso) { dr.respAuto = null; cambiarDesdePanel(patchResponsable(t, null)); } return; }
        dr.respAuto = p.nombre;
        cambiarDesdePanel(patchResponsable(t, p));
    }

    function mostrarDrawer(si) {
        const d = $('seg-drawer'), bd = $('seg-drawer-bd');
        if (!d) return;
        d.classList.toggle('is-open', si);
        bd.classList.toggle('is-open', si);
        if (!si) d.dataset.pintada = '';   // al volver a abrir, empieza arriba
        d.setAttribute('aria-hidden', si ? 'false' : 'true');
        document.querySelectorAll('#seg-body .is-abierta').forEach(x => x.classList.remove('is-abierta'));
        if (si && state.dr && state.dr.id) document.querySelectorAll('#seg-body [data-id="' + cssEsc(state.dr.id) + '"]').forEach(x => x.classList.add('is-abierta'));
    }

    function cerrarDrawer(forzar) {
        const dr = state.dr;
        if (!dr) { mostrarDrawer(false); return; }
        const borrador = String(($('seg-ck-nuevo') || {}).value || (dr.ckBorrador && dr.ckBorrador.texto) || '').trim();
        const nSubs = dr.modo === 'crear' ? (dr.t.checklist || []).length + (borrador ? 1 : 0) : 0;
        if (!forzar && dr.modo === 'crear' && (String(dr.t.titulo || '').trim() || nSubs)) {
            confirmar({
                tono: 'aviso', icono: 'file-circle-xmark', iconoAceptar: 'xmark',
                titulo: '¿Descartar la tarea nueva?',
                texto: 'Todavía no se ha creado. Si sales, se pierde lo que capturaste' +
                    (String(dr.t.titulo || '').trim() ? ' de <b>' + esc(recortar(dr.t.titulo, 70)) + '</b>' : '') +
                    (nSubs ? ', con ' + plural(nSubs, 'subtarea', 'subtareas') : '') + '.',
                aceptar: 'Descartar', cancelar: 'Seguir editando',
            }).then(ok => { if (ok === 'si') cerrarDrawer(true); });
            return;
        }
        flushTextos();
        // Al salir de una tarea ya creada, la subtarea que quedó escrita se guarda.
        if (!forzar && dr.modo === 'editar') guardarBorradorSubtarea();
        state.dr = null;
        cerrarMenu();
        mostrarDrawer(false);
    }

    /* ---------- Formulario del panel ----------
       Cada dato con su etiqueta arriba y su control con borde, agrupados en
       pasos que responden una pregunta. Lo obligatorio lleva *, lo que conviene
       llenar dice "Recomendado" y lo demás "opcional": así se sabe qué falta. */
    function campo(lbl, ico, control, o) {
        const op = o || {};
        const marca = op.req ? ' <b class="seg-req"' + tip('Obligatorio', 'Sin este dato no se puede crear la tarea.') + '>*</b>'
            : op.rec ? ' <span class="seg-badge-rec">Recomendado</span>'
            : op.opc ? ' <span class="seg-opc">opcional</span>' : '';
        return '<div class="seg-campo' + (op.full ? ' seg-campo-full' : '') + (op.falta ? ' is-falta' : '') + '"' + (op.id ? ' data-campo-de="' + op.id + '"' : '') + '>' +
            '<div class="seg-campo-lbl"><i class="fas fa-' + ico + '"></i>' + lbl + marca + '</div>' +
            control +
            (op.ayuda ? '<div class="seg-campo-ayuda' + (op.ayudaClase ? ' ' + op.ayudaClase : '') + '">' + op.ayuda + '</div>' : '') +
            '</div>';
    }
    /** «Otros responsables»: quien más atiende la tarea, además del principal. */
    function campoOtros(t, dis) {
        if (!state.conCorresp || !t.responsable) return '';
        const otros = otrosDe(t);
        const chips = otros.map((x, i) => '<span class="seg-otro' + (x.responsable_nota ? ' has-nota' : '') + '">' + avatar(personaDe(x), false) +
            '<span class="seg-otro-txt"><b>' + esc(x.responsable) + '</b>' +
              ([x.responsable_nombre, x.responsable_tel].filter(Boolean).length ? '<small>' + esc([x.responsable_nombre, x.responsable_tel].filter(Boolean).join(' · ')) + '</small>' : '') +
              (x.responsable_nota ? '<small class="seg-otro-nota"' + tip('Nota para ' + personaDe(x), x.responsable_nota, { ico: 'note-sticky' }) + '><i class="fas fa-note-sticky"></i><span>' + esc(x.responsable_nota) + '</span></small>' : '') + '</span>' +
            (dis ? '' : '<button type="button" class="seg-otro-btn" data-dr="otro-nota" data-i="' + i + '" aria-label="' + (x.responsable_nota ? 'Cambiar la nota para ' : 'Agregar una nota para ') + esc(personaDe(x)) + '"' +
              tip(x.responsable_nota ? 'Cambiar la nota' : 'Agregar una nota', 'Lo que le toca a ' + personaDe(x) + '. Va en su recordatorio.', { ico: 'note-sticky' }) + '><i class="fas fa-' + (x.responsable_nota ? 'pen' : 'note-sticky') + '"></i></button>' +
              '<button type="button" class="seg-otro-btn seg-otro-x" data-dr="otro-quitar" data-i="' + i + '" aria-label="Quitar a ' + esc(x.responsable) + '"' +
              tip('Quitar', x.responsable + ' deja de ser responsable.', { ico: 'user-minus' }) + '><i class="fas fa-xmark"></i></button>') + '</span>').join('');
        const mas = dis || otros.length >= MAX_OTROS ? '' : '<button type="button" class="seg-otro-mas" data-dr="otro-agregar"><i class="fas fa-user-plus"></i>' +
            (otros.length ? 'Agregar otro' : 'Agregar otro responsable') + '</button>';
        if (!chips && !mas) return '';
        return campo('Otros responsables', 'users', '<div class="seg-otros">' + chips + mas + '</div>',
            { opc: true, full: true, ayuda: otros.length ? 'A cada uno le puedes dejar una nota; el recordatorio por WhatsApp te deja elegir a quién mandarlo.' : 'Si la atienden entre varios.' });
    }
    /** Nota para el responsable principal (va en su recordatorio). */
    function campoNota(t, dis, full) {
        if (!state.conNota || !t.responsable) return '';
        return campo('Nota para ' + esc(personaDe(t).split(' ')[0]), 'note-sticky',
            '<input type="text" class="seg-ctl" data-campo="responsable_nota" placeholder="Lo que le toca; va en su recordatorio" value="' + esc(t.responsable_nota || '') + '" maxlength="' + C.LIMITES.nota + '"' + dis + '>',
            { opc: true, full });
    }
    /** Botón que abre un menú; se ve como una lista desplegable. */
    function ctlMenu(accion, html, dis, vacio) {
        return '<button type="button" class="seg-ctl seg-ctl-sel' + (vacio ? ' is-vacio' : '') + '" data-dr="' + accion + '"' + dis + '>' +
            '<span class="seg-ctl-txt">' + html + '</span><i class="fas fa-chevron-down seg-ctl-chev"></i></button>';
    }
    function paso(n, titulo, cuerpo) {
        return '<section class="seg-paso"><div class="seg-paso-h"><span class="seg-paso-n">' + n + '</span>' + titulo + '</div>' +
            '<div class="seg-campos">' + cuerpo + '</div></section>';
    }

    /* ==========================================================================
       Guía completa: cómo organizar la información y dar de alta una tarea.
       Para quien empieza a usar el módulo. Se abre desde «Guía» arriba o
       desde la guía rápida del panel.
       ========================================================================== */
    function htmlEjemploGuia() {
        // Ejemplo fijo (22 al 27 de octubre) con las mismas piezas del panel.
        const dias = ['22', '23', '24', '25', '26', '27'];
        const tramos = [
            ['Levantamiento en sitio', 0, 1, true],
            ['Desmontar y revisar cableado', 1, 2, true],
            ['Instalar soporte nuevo', 3, 2, false],
            ['Pruebas y acta de entrega', 5, 1, false],
        ];
        const pct = n => (n / dias.length * 100).toFixed(2) + '%';
        return '<div class="seg-gc-ejemplo">' +
            '<div class="seg-gc-ej-h"><b>Mantenimiento de antena VHF</b><span>Inicio 22 oct → Fecha límite 27 oct · 6 días</span></div>' +
            '<div class="seg-ck-linea"><div class="seg-ck-regla" style="grid-template-columns:repeat(6,minmax(0,1fr))">' + dias.map(d => '<span>' + d + '</span>').join('') + '</div>' +
            '<div class="seg-ck-carriles">' + tramos.map(([txt, ini, n, hecha]) =>
                '<div class="seg-ck-carril"><span class="seg-ck-tramo' + (hecha ? ' is-done' : '') + '" style="left:' + pct(ini) + ';width:' + pct(n) + '">' + esc(txt) + '</span></div>').join('') +
            '</div></div>' +
            '<ol class="seg-gc-ej-lista">' + tramos.map(([txt, ini, n]) =>
                '<li><b>' + esc(txt) + '</b><span>' + (n === 1 ? dias[ini] + ' oct · 1 día' : dias[ini] + ' → ' + dias[ini + n - 1] + ' oct · ' + n + ' días') + '</span></li>').join('') + '</ol>' +
            '</div>';
    }

    function abrirGuiaCompleta() {
        const m = $('seg-modal');
        if (!m) return;
        if (resolverDuplicado) terminarDuplicado('cancelar');
        const tarjeta = (ico, titulo, txt, ej) => '<div class="seg-gc-card"><span class="seg-gc-ico"><i class="fas fa-' + ico + '"></i></span><div><b>' + titulo + '</b><p>' + txt + '</p>' + (ej ? '<small>' + ej + '</small>' : '') + '</div></div>';
        const seccion = (n, titulo, cuerpo) => '<section class="seg-gc-sec"><h4><span>' + n + '</span>' + titulo + '</h4>' + cuerpo + '</section>';
        m.hidden = false;
        m.innerHTML = '<div class="seg-modal-box seg-gc-box" role="dialog" aria-modal="true" aria-labelledby="seg-gc-t">' +
            '<div class="seg-modal-head"><i class="fas fa-book-open" style="color:var(--seg-accent)"></i><h3 id="seg-gc-t">Guía: cómo organizar y dar de alta una tarea</h3>' +
              '<button type="button" class="seg-icon-btn" data-m="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<div class="seg-modal-body seg-gc">' +
              '<p class="seg-gc-intro">Una tarea es algo que alguien tiene que cumplir para una fecha. Bien capturada, cualquiera puede ver <b>qué falta, quién lo atiende y si va a tiempo</b>, sin tener que preguntar.</p>' +
              (puedeEditar() && window.SeguimientoTutorial
                ? '<div class="seg-gc-tuto"><i class="fas fa-graduation-cap"></i><span><b>¿Prefieres verlo?</b> El tutorial mueve el cursor por la página y lo hace contigo.</span>' +
                    '<button type="button" class="seg-btn seg-btn-sm seg-btn-primary" data-segt-abrir="rapida"><i class="fas fa-bolt"></i>Tarea rápida</button>' +
                    '<button type="button" class="seg-btn seg-btn-sm" data-segt-abrir="subtareas"><i class="fas fa-list-check"></i>Con subtareas</button></div>'
                : '') +

              seccion(1, 'Antes de capturar, junta esta información',
                '<div class="seg-gc-grid">' +
                  tarjeta('bullseye', '¿Qué hay que lograr?', 'El resultado, en una frase que empiece con verbo.', 'Ej. «Renovar licencia de radio ante el IFT»') +
                  tarjeta('sitemap', '¿A quién le toca?', 'La subdirección (obligatoria) y, si lo sabes, el responsable y su WhatsApp.', 'Para mandarle recordatorios con un clic.') +
                  tarjeta('calendar-days', '¿Para cuándo?', 'El inicio y la fecha límite. Si se renueva, cada cuánto se repite.', 'Licencias, certificados y contratos.') +
                  tarjeta('list-check', '¿Cómo se va a hacer?', 'Los pasos para lograrlo. Cada paso será una subtarea con su inicio y su fin.', 'Ej. levantamiento, instalación, pruebas.') +
                  tarjeta('paperclip', '¿Con qué se comprueba?', 'El oficio, acta, fotos o PDF que demuestran que se cumplió.', 'Se suben como evidencia.') +
                '</div>') +

              seccion(2, 'Escribe un nombre que se entienda solo',
                '<div class="seg-gc-dos">' +
                  '<div class="seg-gc-si"><b><i class="fas fa-circle-check"></i>Así sí</b><ul><li>Renovar licencia de radio ante el IFT</li><li>Instalar antena VHF en la torre norte</li><li>Entregar informe mensual de fauna a la AFAC</li></ul></div>' +
                  '<div class="seg-gc-no"><b><i class="fas fa-circle-xmark"></i>Así no</b><ul><li>«Licencia» <small>no dice qué hay que hacer</small></li><li>«Pendiente de Luis» <small>el responsable va en su campo</small></li><li>«URGENTE antena» <small>la urgencia va en Prioridad</small></li></ul></div>' +
                '</div>' +
                '<p class="seg-gc-nota"><i class="fas fa-clone"></i>Si al escribir el nombre el sistema te avisa que <b>ya existe una igual</b>, ábrela y dale seguimiento ahí: no la dupliques.</p>') +

              seccion(3, 'Divide el trabajo en subtareas con fechas',
                '<p>El <b>periodo de la tarea</b> va de su <b>Inicio</b> a su <b>Fecha límite</b>. Cada subtarea ocupa un tramo de ese periodo: ponle su <b>Inicio</b> y su <b>Fin</b>. Si dura un solo día, las dos fechas son la misma.</p>' +
                htmlEjemploGuia() +
                '<ul class="seg-gc-tips">' +
                  '<li><i class="fas fa-wand-magic-sparkles"></i>¿No sabes cómo repartirlas? Captúralas sin fecha y usa <b>«Repartir en el periodo»</b>: el sistema divide los días parejo, un tramo por subtarea.</li>' +
                  '<li><i class="fas fa-square-check"></i>Palomea cada subtarea al terminarla: en el cronograma la barra de la tarea se va llenando sola.</li>' +
                  '<li><i class="fas fa-paperclip"></i>En cada subtarea, <b>«Observaciones y archivos»</b>: anota cómo se hizo y adjunta el respaldo (Word, Excel, PDF o imagen). Así el Director ve cómo se cumplió cada paso.</li>' +
                  '<li><i class="fas fa-triangle-exclamation"></i>Si una subtarea se sale del periodo se marca en ámbar: ajusta su fecha o la de la tarea.</li>' +
                '</ul>') +

              seccion(4, 'Captúrala en menos de un minuto',
                '<ol class="seg-gc-pasos">' +
                  '<li><b>Nueva tarea</b> (arriba a la derecha, o la tecla <kbd>N</kbd>).</li>' +
                  '<li><b>¿Qué hay que hacer?</b> El nombre, en una frase.</li>' +
                  '<li><b>¿De qué área?</b> Un clic en la subdirección.</li>' +
                  '<li><b>¿Para cuándo?</b> Un clic: Hoy, Mañana, Viernes, En 1 semana, Fin de mes… u otra fecha.</li>' +
                  '<li>Si lo sabes, <b>quién lo atiende</b> y la <b>prioridad</b>.</li>' +
                  '<li><b>Crear tarea</b> (<kbd>Ctrl</kbd>+<kbd>Enter</kbd>). Para dar de alta varias seguidas, <b>Crear y otra</b>: conserva el área y la fecha.</li>' +
                '</ol>' +
                '<p class="seg-gc-nota"><i class="fas fa-sliders"></i>Tipo, descripción, gerencia, inicio, si se repite, aviso, referencia, etiquetas, subtareas y evidencias están en <b>«Más detalles»</b>. Son opcionales y se pueden llenar después, al abrir la tarea: todo se guarda solo.</p>') +

              seccion(5, 'Durante el seguimiento',
                '<ul class="seg-gc-tips">' +
                  '<li><i class="fas fa-circle-half-stroke"></i>Mueve el <b>estatus</b> conforme avance: Pendiente → En proceso → En revisión → Por validar → Completada. Si algo la frena, ponla en <b>Detenida</b> y explica por qué en los comentarios.</li>' +
                  '<li><i class="far fa-comments"></i>Deja en <b>comentarios</b> los acuerdos y avances: quedan con fecha y autor.</li>' +
                  '<li><i class="fas fa-sun"></i>Lo del <b>día a día</b> (pendientes cortos y rutinas como revisar el parte) va en <b>Diarias</b>; lo que tiene seguimiento formal (órdenes, compromisos, renovaciones), en <b>Agenda</b>. Las dos pasan por la validación del Director.</li>' +
                  '<li><i class="fab fa-whatsapp"></i>Con <b>Recordar</b> le mandas al responsable un WhatsApp con lo que falta.</li>' +
                  '<li><i class="fas fa-chart-gantt"></i>En <b>Cronograma</b> ves todas las tareas en el tiempo, con sus subtareas debajo.</li>' +
                '</ul>') +

              seccion(6, 'Al terminar',
                '<ul class="seg-gc-tips">' +
                  '<li><i class="fas fa-check"></i>Sube la evidencia, anota cómo se hizo cada subtarea y palomea <b>Hecha</b>: la tarea se entrega y queda <b>Por validar</b>.</li>' +
                  '<li><i class="fas fa-stamp"></i>El <b>Director</b> la revisa: si está completa la <b>valida</b> y queda terminada; si falta algo, la <b>regresa</b> con sus observaciones en los comentarios.</li>' +
                  '<li><i class="fas fa-repeat"></i>Si se repite, la siguiente se programa sola, con sus subtareas recorridas a las nuevas fechas.</li>' +
                '</ul>') +
            '</div>' +
            '<div class="seg-dup-foot"><button type="button" class="seg-btn" data-m="cerrar">Cerrar</button>' +
              (puedeEditar() ? '<button type="button" class="seg-btn seg-btn-primary" data-m="nueva"><i class="fas fa-plus"></i>Crear una tarea</button>' : '') + '</div>' +
            '</div>';
    }

    function htmlGuia() {
        return '<div class="seg-guia" id="seg-guia">' +
            '<div class="seg-guia-h"><i class="fas fa-lightbulb"></i>Guía rápida de llenado' +
              '<button type="button" class="seg-link" data-dr="guia">Ocultar</button></div>' +
            '<ol>' +
              '<li><b>Escribe qué hay que hacer.</b> Corto y claro, por ejemplo: «Renovar licencia de radio ante el IFT».</li>' +
              '<li><b>Toca el área</b> a la que le toca y, con otro clic, <b>para cuándo</b>: Hoy, Mañana, Viernes… o elige otra fecha.</li>' +
              '<li><b>Crear tarea</b> (o <kbd>Ctrl</kbd>+<kbd>Enter</kbd>). ¿Son varias? Usa <b>«Crear y otra»</b>: el panel se queda listo para la siguiente.</li>' +
              '<li><b>Lo demás es opcional</b> y está en «Más detalles»: tipo, descripción, si se repite, subtareas y evidencias. También se puede llenar después, al abrir la tarea.</li>' +
              '<li><b>Cuando se cumpla, palomea la casilla</b> de la tarea (columna «Hecha»): queda <b>Por validar</b> hasta que el Director la valide. Si se repite, la siguiente se programa al validarla.</li>' +
            '</ol>' +
            '<div class="seg-guia-ley"><span><b class="seg-req">*</b> Obligatorio</span><span><span class="seg-badge-rec">Recomendado</span> Conviene llenarlo</span>' +
              '<span><span class="seg-opc">opcional</span> Puede quedar vacío</span>' +
              '<button type="button" class="seg-link seg-guia-mas" data-dr="guia-completa"><i class="fas fa-book-open"></i>Ver la guía completa</button></div>' +
            '</div>';
    }

    /* ==========================================================================
       Alta rápida: al crear sólo se pide qué, de qué área y para cuándo, cada
       cosa con un clic. Lo demás queda plegado en «Más detalles» y se puede
       completar después (al abrir la tarea se ve el formulario completo).
       ========================================================================== */
    function fechasRapidas(h) {
        const d = C.deISO(h);
        const aViernes = ((5 - d.getDay() + 7) % 7) || 7;
        const ops = [
            { txt: 'Hoy', iso: h },
            { txt: 'Mañana', iso: C.sumarDias(h, 1) },
            { txt: 'Viernes', iso: C.sumarDias(h, aViernes) },
            { txt: 'En 1 semana', iso: C.sumarDias(h, 7) },
            { txt: 'Fin de mes', iso: C.aISO(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)) },
        ];
        // Sin repetidas: el jueves «Viernes» es «Mañana»; el último día, «Fin de mes» es «Hoy».
        return ops.filter((o, i) => ops.findIndex(x => x.iso === o.iso) === i);
    }
    const diaCorto = iso => { const s = C.fechaCorta(iso); return s.slice(0, s.lastIndexOf(' ')); };

    function htmlAltaRapida(t, tituloCtl, marcadas, dis, conPista) {
        const h = hoy();
        const permitidas = C.subdireccionesPermitidas(state.area);
        const prio = C.PRIO[t.prioridad] || C.PRIO.normal;
        const chip = (accion, valor, on, html, extra) => '<button type="button" class="seg-qchip' + (on ? ' is-on' : '') + '" data-dr="' + accion + '" data-v="' + esc(valor) + '"' +
            ' aria-pressed="' + (on ? 'true' : 'false') + '"' + (extra || '') + dis + '>' + html + '</button>';

        const pista = conPista && !state.guiaOculta
            ? '<div class="seg-q-tip"><i class="fas fa-lightbulb"></i><span>Sólo el <b>nombre</b> y el <b>área</b> son obligatorios. Lo demás se completa después y se guarda solo.</span>' +
                '<button type="button" class="seg-link" data-dr="guia">¿Cómo se llena?</button>' +
                '<button type="button" class="seg-icon-btn seg-q-tip-x" data-dr="pista-ok" aria-label="Ocultar la pista"><i class="fas fa-xmark"></i></button></div>'
            : '';

        const espacio = state.conDiarias
            ? '<div class="seg-q-seg" role="group" aria-label="Espacio">' + C.CLASES.map(x =>
                chip('q-clase', x.clave, C.claseDe(t) === x.clave, '<i class="fas fa-' + x.icono + '"></i>' + esc(x.nombre), tip(x.nombre, x.ayuda, { ico: x.icono }))).join('') + '</div>'
            : '';

        const nombre = campo('¿Qué hay que hacer?', 'pen', tituloCtl + '<div class="seg-dr-dup" id="seg-dr-dup" hidden></div>',
            { req: true, full: true, id: 'titulo', falta: marcadas.includes('titulo') });

        const area = permitidas.length > 1 || !t.subdireccion
            ? campo('¿De qué área?', 'sitemap', '<div class="seg-q-chips">' + C.SUBDIRECCIONES.filter(s => permitidas.includes(s.clave)).map(s =>
                chip('q-sd', s.clave, t.subdireccion === s.clave, '<i class="fas fa-' + s.icono + '"></i>' + esc(s.corto), ' style="--c:' + s.color + '"' + tip(s.nombre))).join('') + '</div>',
                { req: true, full: true, id: 'subdireccion', falta: marcadas.includes('subdireccion') })
            : (() => {   // Sólo tiene un área: no hay nada que elegir, sólo se dice adónde va.
                const sd = C.SUBDIR[t.subdireccion] || {};
                return '<div class="seg-q-va seg-campo-full"><i class="fas fa-' + (sd.icono || 'sitemap') + '" style="color:' + (sd.color || 'inherit') + '"></i>' +
                    '<span>Va a <b>' + esc(sd.corto || t.subdireccion) + '</b>' + (t.gerencia ? ' · ' + esc(t.gerencia) : '') + '</span></div>';
            })();

        const rapidas = fechasRapidas(h);
        const otra = t.fecha_limite && !rapidas.some(o => o.iso === t.fecha_limite);
        let ayudaFecha = C.claseDe(t) === 'diaria' ? 'Sin fecha queda en la bandeja «Sin fecha».' : 'Sin fecha no se le puede avisar a tiempo.';
        if (t.fecha_limite) ayudaFecha = 'Vence el <b>' + esc(C.fechaLarga(t.fecha_limite)) + '</b> · ' + esc(C.relativo(t.fecha_limite, h)) + '. <span class="seg-q-quitar">Clic otra vez para quitarla.</span>';
        const fecha = campo('¿Para cuándo?', 'calendar-check', '<div class="seg-q-chips">' +
            rapidas.map(o => chip('q-fecha', o.iso, t.fecha_limite === o.iso, esc(o.txt) + '<small>' + esc(diaCorto(o.iso)) + '</small>', tip(C.fechaLarga(o.iso)))).join('') +
            '<span class="seg-q-otra' + (otra ? ' is-on' : '') + '"><input type="date" class="seg-ctl" data-campo="fecha_limite" aria-label="Otra fecha" value="' + esc(t.fecha_limite || '') + '"' + dis + '></span>' +
            '</div>', { rec: C.claseDe(t) !== 'diaria', full: true, ayuda: ayudaFecha });

        const quien = campo('¿Quién lo atiende?', 'user', ctlMenu('responsable', t.responsable ? avatarT(t) + esc(t.responsable) + (t.responsable_nombre ? '<small class="seg-resp-quien">' + esc(t.responsable_nombre) + '</small>' : '') : 'Elige o escribe un nombre', dis, !t.responsable), { opc: true });
        const prioridad = campo('Prioridad', 'flag', '<div class="seg-q-seg seg-q-prio" role="group" aria-label="Prioridad">' + C.PRIORIDADES.map(p =>
            chip('q-prio', p.clave, prio.clave === p.clave, '<i class="fas fa-flag" style="color:' + p.color + '"></i>' + esc(p.nombre))).join('') + '</div>');
        // El WhatsApp sólo se pide cuando ya hay a quién mandárselo.
        const tel = t.responsable
            ? campo('WhatsApp de ' + esc(personaDe(t).split(' ')[0]), 'phone',
                '<input type="tel" class="seg-ctl" data-campo="responsable_tel" placeholder="10 dígitos" value="' + esc(t.responsable_tel || '') + '" maxlength="30"' + dis + '>',
                { opc: true, ayuda: 'Para recordarle con un clic.' })
            : '';

        return pista + espacio + '<div class="seg-campos seg-q-campos">' + nombre + area + fecha + quien + prioridad + tel + campoNota(t, dis, false) + campoOtros(t, dis) + '</div>';
    }

    /** Lo que ya trae «Más detalles», para verlo sin abrirlo. */
    function resumenDetalles(t, dr) {
        const tipoBase = enDiarias() ? 'tarea' : 'orden';
        const hay = [];
        if (t.tipo && t.tipo !== tipoBase && C.TIPO[t.tipo]) hay.push(C.TIPO[t.tipo].nombre);
        if (t.recurrencia && t.recurrencia !== 'ninguna') hay.push(C.nombreRecurrencia(t));
        if (String(t.descripcion || '').trim()) hay.push('descripción');
        if (t.gerencia) hay.push(t.gerencia);
        if (t.fecha_inicio) hay.push('inicio ' + C.fechaCorta(t.fecha_inicio));
        if (String(t.referencia || '').trim()) hay.push('referencia');
        if ((t.etiquetas || []).length) hay.push(plural(t.etiquetas.length, 'etiqueta', 'etiquetas'));
        if ((t.checklist || []).length) hay.push(plural(t.checklist.length, 'subtarea', 'subtareas'));
        if ((dr.archivos || []).length) hay.push(plural(dr.archivos.length, 'archivo', 'archivos'));
        return hay.length ? 'Con: ' + hay.join(' · ') : 'Tipo, descripción, gerencia, si se repite, subtareas y evidencias';
    }

    function htmlDetallesAlta(t, dis) {
        const h = hoy();
        const sd = C.SUBDIR[t.subdireccion];
        const tipo = C.TIPO[t.tipo] || C.TIPO.orden;
        const est = C.EST[t.estatus] || C.ESTATUS[0];
        const aviso = +t.aviso_dias;
        const sigRep = C.fechaSiguiente(t, h);
        return campo('Tipo', 'shapes', ctlMenu('tipo', '<i class="fas fa-' + tipo.icono + '"></i>' + esc(tipo.nombre), dis)) +
            campo('Gerencia', 'building', ctlMenu('gerencia', t.gerencia ? esc(t.gerencia) : (sd ? 'Toda la subdirección' : 'Primero elige el área'), dis, !t.gerencia), { opc: true }) +
            campo('Descripción', 'align-left',
                '<textarea class="seg-ctl seg-desc" data-campo="descripcion" placeholder="Instrucción completa, alcance, acuerdos…" maxlength="8000"' + dis + '>' + esc(t.descripcion || '') + '</textarea>',
                { opc: true, full: true }) +
            campo('Inicio', 'calendar-plus',
                '<input type="date" class="seg-ctl" data-campo="fecha_inicio" value="' + esc(t.fecha_inicio || '') + '"' + dis + '>',
                { opc: true, ayuda: 'Para verla como barra en el cronograma.' }) +
            campo('¿Se repite?', 'repeat', ctlMenu('recurrencia', esc(C.nombreRecurrencia(t)), dis),
                { ayuda: sigRep ? 'Al cumplirla se crea sola la siguiente, para el <b>' + esc(C.fechaLarga(sigRep)) + '</b>.' : 'Licencias, certificados, contratos, rutinas.' }) +
            campo('Avisar antes', 'bell', ctlMenu('aviso', esc(aviso === 0 ? 'El mismo día' : plural(aviso, 'día antes', 'días antes')), dis)) +
            campo('Estatus', 'circle-half-stroke', ctlMenu('estatus', '<span class="seg-sw-dot" style="--c:' + est.color + '"></span>' + esc(est.nombre), dis)) +
            campo('Referencia', 'file-lines',
                '<input type="text" class="seg-ctl" data-campo="referencia" placeholder="Oficio, minuta o acuerdo" value="' + esc(t.referencia || '') + '" maxlength="200"' + dis + '>',
                { opc: true }) +
            campo('Etiquetas', 'hashtag',
                '<input type="text" class="seg-ctl" data-campo="etiquetas" placeholder="Separadas por coma" value="' + esc((t.etiquetas || []).join(', ')) + '" maxlength="300"' + dis + '>',
                { opc: true });
    }

    /* La tarea de un vistazo, hasta arriba (con o sin subtareas): quién, para cuándo,
       cómo va y qué tan urgente. Estatus y prioridad se cambian aquí mismo;
       responsable y fecha abren los datos de la tarea en su campo. */
    function htmlResumenTarea(t, ed) {
        const h = hoy();
        const est = C.EST[t.estatus] || C.ESTATUS[0];
        const prio = C.PRIO[t.prioridad] || C.PRIO.normal;
        const ck = C.avanceChecklist(t);
        const sit = C.situacion(t, h);
        const abierta = C.estaAbierta(t);
        const otros = otrosDe(t).length;
        const sd = C.SUBDIR[t.subdireccion];
        const ficha =(attrs, ico, lbl, valor, sub, clase) =>
            '<button type="button" class="seg-res-t' + (clase ? ' ' + clase : '') + '"' + attrs + '>' +
              '<span class="seg-res-l"><i class="fas fa-' + ico + '"></i>' + lbl + '</span>' +
              '<span class="seg-res-v">' + valor + '</span>' +
              (sub ? '<small>' + sub + '</small>' : '') + '</button>';
        const limite = t.fecha_limite
            ? ficha(' data-dr="ver-datos" data-ir="fecha_limite"', 'calendar-check', 'Fecha límite', esc(C.fechaCorta(t.fecha_limite)),
                abierta ? esc((sit === 'vencida' ? 'Venció ' : 'Vence ') + C.relativo(t.fecha_limite, h)) : '', abierta ? 'is-' + sit : '')
            : ficha(' data-dr="ver-datos" data-ir="fecha_limite"', 'calendar-check', 'Fecha límite', 'Sin fecha', ed ? 'Clic para ponerla' : '', 'is-vacio');
        // (Para repartir, las personas se arrastran desde «¿A quién le toca cada subtarea?», junto a la lista.)
        return '<div class="seg-resumen" role="group" aria-label="Resumen de la tarea">' +
            (ficha(' data-dr="ver-datos" data-ir="responsable"', 'user', otros ? 'Responsables' : 'Responsable',
                t.responsable ? avataresT(t) + '<span class="seg-res-nom">' + esc(t.responsable) + '</span>' : 'Sin responsable',
                t.responsable_nombre ? esc(t.responsable_nombre) + (otros ? ' · +' + otros : '') : otros ? 'y ' + plural(otros, 'persona más', 'personas más') : '',
                t.responsable ? '' : 'is-vacio')) +
            limite +
            ficha(' data-dr="estatus"' + (ed ? '' : ' disabled'), 'circle-half-stroke', 'Estatus',
                '<span class="seg-sw-dot" style="--c:' + est.color + '"></span>' + esc(est.nombre), '') +
            ficha(' data-dr="prioridad"' + (ed ? '' : ' disabled'), 'flag', 'Prioridad',
                '<i class="fas fa-flag" style="color:' + prio.color + '"></i>' + esc(prio.nombre), '') +
            (ck.total
                ? '<div class="seg-res-t is-avance">' +
                    '<span class="seg-res-l"><i class="fas fa-list-check"></i>Avance</span>' +
                    '<span class="seg-res-v">' + ck.hechos + ' de ' + ck.total + ' <small>' + (ck.total === 1 ? 'subtarea' : 'subtareas') + '</small></span>' +
                    '<span class="seg-res-bar"><span style="width:' + ck.pct + '%"></span></span></div>'
                // Sin subtareas no hay avance que medir: en su lugar, a qué área le toca.
                : ficha(' data-dr="ver-datos" data-ir="subdireccion"', 'sitemap', 'Área',
                    '<span class="seg-res-nom">' + esc(sd ? sd.corto || sd.nombre : 'Sin área') + '</span>', t.gerencia ? esc(t.gerencia) : '', 'is-area' + (sd ? '' : ' is-vacio'))) +
            '</div>';
    }

    /** La cadena de validación por niveles: quién validó, a quién le toca y qué se saltó. */
    function htmlCadena(t) {
        if (!t || !Array.isArray(t.cadena) || !t.cadena.length) return '';
        const ICO = { validada: 'check', pendiente: 'hourglass-half', saltada: 'forward' };
        const pasos = t.cadena.map((p, i) => {
            const actual = t.estatus === 'por_validar' && i === t.cadena_paso;
            const cls = p.estado === 'validada' ? 'is-ok' : actual ? 'is-actual' : p.estado === 'saltada' ? 'is-salto' : 'is-espera';
            // Si el titular no tiene usuario, el paso lo toma la cuenta de su área (db/seguimiento_cadena_cuentas_area.sql).
            const quien = p.cuenta || p.nombre || (p.estado === 'saltada' ? 'Sin titular' : '—');
            const det = p.estado === 'validada'
                ? 'Validó ' + (p.por_nombre || p.por || quien) + (p.en ? ' · ' + fechaDe(p.en) : '') +
                  (p.como === 'suplente' ? ' (suplente)' : p.como === 'director' ? ' (Director)' : '')
                : actual ? 'Le toca validar'
                : p.estado === 'saltada' ? (p.motivo || 'Se saltó')
                : t.estatus === 'por_validar' ? 'Después' : 'No llegó a este nivel';
            return '<li class="seg-cad-paso ' + cls + '"' + tip(NIVEL_CADENA[p.nivel] || 'Área', (p.area || '') + (p.nota ? ' · «' + p.nota + '»' : ''), { ico: 'sitemap' }) + '>' +
                '<span class="seg-cad-ico"><i class="fas fa-' + (actual ? 'user-clock' : ICO[p.estado] || 'circle') + '"></i></span>' +
                '<span class="seg-cad-txt"><small>' + esc(NIVEL_CADENA[p.nivel] || 'Área') + '</small><b>' + esc(quien) + '</b><em>' + esc(det) + '</em></span></li>';
        }).join('');
        return '<div class="seg-cadena"><div class="seg-cadena-t"><i class="fas fa-layer-group"></i>Validación por niveles</div><ol>' + pasos + '</ol></div>';
    }

    /** La instrucción, a la vista bajo el resumen (se edita en los datos de la tarea). */
    function htmlResumenDescripcion(t) {
        const d = String(t.descripcion || '').trim();
        return d ? '<div class="seg-res-desc"><span class="seg-res-l"><i class="fas fa-align-left"></i>Descripción</span><div class="seg-res-desc-txt" tabindex="0">' + linkify(esc(d)) + '</div></div>' : '';
    }

    /** Detenida: qué la detiene, desde cuándo y el botón para destrabarla. */
    function htmlDetenida(t, ed) {
        if (t.estatus !== 'detenida' || !state.conPlazo || C.claseDe(t) === 'diaria') return '';
        const dias = t.detenida_en ? Math.max(0, C.diasEntre(C.aISO(new Date(t.detenida_en)), hoy())) : 0;
        return '<div class="seg-barra-hecho is-incompleta is-detenida"><i class="fas fa-circle-pause" aria-hidden="true"></i>' +
            '<div class="seg-barra-txt"><b>Detenida' + (dias ? ' desde hace ' + plural(dias, 'día', 'días') : '') + '</b>' +
              '<small>' + esc(t.detenida_por ? 'La detuvo ' + t.detenida_por + (t.detenida_en ? ' el ' + fechaDe(t.detenida_en) : '') + '.' : 'Nadie ha dicho qué la detiene.') + '</small>' +
              (t.detenida_motivo ? '<div class="seg-incompleta-nota">🚧 ' + esc(t.detenida_motivo) + '</div>' : '') + '</div>' +
            (ed ? '<div class="seg-barra-acc"><button type="button" class="seg-btn seg-btn-sm" data-dr="detener"><i class="fas fa-pen"></i>' + (t.detenida_motivo ? 'Cambiar el motivo' : 'Decir qué la detiene') + '</button>' +
                '<button type="button" class="seg-btn seg-btn-sm seg-btn-primary" data-dr="destrabar"><i class="fas fa-play"></i>Ya se destrabó</button></div>' : '') + '</div>';
    }

    /** En el detalle: palomear que ya se hizo, grande y a la vista. */
    function htmlBarraHecho(t, ed) {
        if (t.estatus === 'completada') {
            const cuando = fechaDe(t.validada_en || t.completada_en);
            const quien = t.validada_por ? 'La validó ' + t.validada_por + (cuando ? ' el ' + cuando : '') + '.'
                : cuando ? 'Se completó el ' + cuando + '.' : 'Ya se completó.';
            const entrega = t.entregada_en || t.entregada_por ? ' ' + textoEntrega(t) : '';
            return htmlCadena(t) + '<div class="seg-barra-hecho is-done"><span class="seg-hecho is-done" aria-hidden="true"><i class="fas fa-check"></i></span>' +
                '<div class="seg-barra-txt"><b>' + (t.validada_por ? 'Hecha y validada' : 'Hecha') + '</b><small>' + esc(quien + entrega) + '</small></div>' +
                (ed && !noReabre() ? '<button type="button" class="seg-btn seg-btn-sm" data-dr="completar"><i class="fas fa-rotate-left"></i>Reabrir</button>' : '') + '</div>';
        }
        if (t.estatus === 'por_validar') {
            const icono = '<span class="seg-hecho is-validar" aria-hidden="true"><i class="fas fa-hourglass-half"></i></span>';
            const paso = pasoActual(t);
            const yo = String(usuario().email || '').toLowerCase();
            if (meToca(t)) {
                const titulo = !paso ? 'Entregada · falta tu validación'
                    : String(paso.email || '').toLowerCase() === yo ? 'Entregada · te toca validar (' + (NIVEL_CADENA[paso.nivel] || 'tu nivel') + ')'
                    : esAdmin() ? 'Entregada · la está validando ' + (paso.nombre || paso.area)
                    : 'Entregada · puedes validarla como suplente';
                return htmlCadena(t) + '<div class="seg-barra-hecho is-validar">' + icono +
                    '<div class="seg-barra-txt"><b>' + esc(titulo) + '</b><small>' + esc(textoEntrega(t)) + ' Revisa las subtareas con sus observaciones y archivos, y la evidencia, antes de validarla.</small>' + (t.entrega_nota ? '<div class="seg-entrega-nota">📝 ' + esc(t.entrega_nota) + '</div>' : '') + '</div>' +
                    '<div class="seg-barra-acc">' +
                      (state.conIncompleta
                        ? '<button type="button" class="seg-btn seg-btn-sm seg-btn-incompleta" data-dr="incompleta"' + tip('Incompleta', 'Le avisa en automático a quien la hizo, con tu comentario si escribes uno.', { ico: 'circle-exclamation' }) + '><i class="fas fa-circle-exclamation"></i>Incompleta</button>'
                        : '<button type="button" class="seg-btn seg-btn-sm" data-dr="regresar"' + tip('Regresar para corrección', 'Vuelve a En proceso con tus observaciones como comentario.', { ico: 'reply' }) + '><i class="fas fa-reply"></i>Regresar</button>') +
                      '<button type="button" class="seg-btn seg-btn-sm seg-btn-validar" data-dr="validar"' + tip('Validar', 'Queda como terminada, con tu nombre y la fecha.', { ico: 'stamp' }) + '><i class="fas fa-stamp"></i>Validar</button>' +
                    '</div></div>';
            }
            return htmlCadena(t) + '<div class="seg-barra-hecho is-validar">' + icono +
                '<div class="seg-barra-txt"><b>' + esc(paso ? 'Entregada · la está validando ' + (paso.nombre || paso.area) + ' (' + (NIVEL_CADENA[paso.nivel] || 'Área') + ')' : 'Entregada · espera la validación del Director') + '</b><small>' + esc(textoEntrega(t)) + (paso ? ' Pasa sola a cada nivel; cuando la valide el último, quedará como terminada.' : ' Cuando la valide, quedará como terminada.') + '</small>' + (t.entrega_nota ? '<div class="seg-entrega-nota">📝 ' + esc(t.entrega_nota) + '</div>' : '') + '</div>' +
                (ed ? '<button type="button" class="seg-btn seg-btn-sm" data-dr="retirar"><i class="fas fa-rotate-left"></i>Retirar entrega</button>' : '') + '</div>';
        }
        if (t.estatus === 'incompleta') {
            const cuando = fechaDe(t.incompleta_en);
            return '<div class="seg-barra-hecho is-incompleta"><i class="fas fa-circle-exclamation" aria-hidden="true"></i>' +
                '<div class="seg-barra-txt"><b>Incompleta · falta terminarla</b>' +
                  '<small>' + esc((t.incompleta_por ? 'La marcó ' + t.incompleta_por : 'Se marcó') + (cuando ? ' el ' + cuando : '') + '.') + (t.incompleta_nota ? '' : ' Sin comentario.') + '</small>' +
                  (t.incompleta_nota ? '<div class="seg-incompleta-nota">💬 ' + esc(t.incompleta_nota) + '</div>' : '') + '</div>' +
                (ed ? '<div class="seg-barra-acc">' +
                    (puedeValidar() && state.conIncompleta ? '<button type="button" class="seg-btn seg-btn-sm" data-dr="incompleta"><i class="fas fa-comment-dots"></i>Enviar otro comentario</button>' : '') +
                    '<button type="button" class="seg-btn seg-btn-sm seg-btn-primary" data-dr="completar"><i class="fas fa-check"></i>' + (requiereValidar() ? 'Ya la completé · entregar' : 'Darla por terminada') + '</button></div>' : '') + '</div>';
        }
        if (t.estatus === 'cancelada') {
            return '<div class="seg-barra-hecho is-cancelada"><i class="fas fa-ban"></i><div class="seg-barra-txt"><b>Cancelada</b><small>Ya no aplica.</small></div>' +
                (ed ? '<button type="button" class="seg-btn seg-btn-sm" data-dr="reabrir"><i class="fas fa-rotate-left"></i>Reabrir</button>' : '') + '</div>';
        }
        const detenida = htmlDetenida(t, ed);
        if (!ed) return detenida;
        // Repartida: se entrega sola con la última subtarea (lo de cada quien va abajo).
        if (seEntregaSola(t)) return detenida;
        return detenida + '<button type="button" class="seg-barra-hecho" data-dr="completar">' +
            '<span class="seg-hecho" aria-hidden="true"><i class="fas fa-check"></i></span>' +
            '<span class="seg-barra-txt"><b>' + (requiereValidar() ? 'Marcar como hecha y entregar' : 'Marcar como hecha') + '</b><small>' +
              (requiereValidar() ? 'Palomea aquí cuando ya se cumplió: se entrega al Director para que la valide. Antes, sube la evidencia y anota cómo se hizo cada subtarea.'
                : 'Palomea aquí cuando ya se cumplió. Si tienes la evidencia, súbela abajo.') + '</small></span></button>';
    }

    /** Lo que falta para poder crear la tarea. */
    function faltantes(t) {
        const f = [];
        if (!String(t.titulo || '').trim()) f.push('titulo');
        if (!t.subdireccion) f.push('subdireccion');
        return f;
    }
    const NOMBRE_FALTA = { titulo: 'el nombre', subdireccion: 'el área' };

    function pintarFalta() {
        const dr = state.dr;
        const el = $('seg-dr-falta');
        if (!dr || dr.modo !== 'crear' || !el) return;
        const f = faltantes(dr.t);
        el.className = 'seg-dr-falta' + (f.length ? '' : ' is-ok');
        el.innerHTML = f.length
            ? '<i class="fas fa-circle-exclamation"></i>Falta ' + f.map(k => '<b>' + NOMBRE_FALTA[k] + '</b>').join(' y ')
            : '<i class="fas fa-circle-check"></i>Lista para crear';
    }

    /* Repinta el panel sólo si no se está escribiendo en él: un cambio remoto
       o el propio guardado no deben comerse lo que se está tecleando. */
    function pintarDrawerSi(id, forzar) {
        const dr = state.dr;
        if (!dr || dr.modo !== 'editar' || dr.id !== id) return;
        const act = document.activeElement;
        const escribiendo = act && $('seg-drawer').contains(act) && act.matches('textarea, input[type="text"], input[type="tel"], input:not([type])');
        if (escribiendo && !forzar) return;
        pintarDrawer();
    }

    function pintarDrawer() {
        const dr = state.dr;
        const el = $('seg-drawer');
        if (!dr || !el) return;
        // Con una persona agarrada no se repinta (se perdería el arrastre): al soltarla.
        if (state.agarre) { state.pintarAlSoltar = true; return; }
        const t = tareaDelPanel();
        if (!t) { cerrarDrawer(true); return; }
        const creando = dr.modo === 'crear';
        // Validada: sólo quien valida la cambia (db/seguimiento_cierre.sql); los demás la leen y comentan.
        const ed = puedeEditar() && !validadaParaMi(t);
        const dis = ed ? '' : ' disabled';
        const h = hoy();
        const est = C.EST[t.estatus] || C.ESTATUS[0];
        const prio = C.PRIO[t.prioridad] || C.PRIO.normal;
        const sd = C.SUBDIR[t.subdireccion];
        const tipo = C.TIPO[t.tipo] || C.TIPO.orden;
        const sigRep = C.fechaSiguiente(t, h);
        const sit = C.situacion(t, h);
        const ck = C.avanceChecklist(t);
        const nC = state.nComent.get(t.id) || 0;
        const aviso = +t.aviso_dias;
        const evid = t.evidencias || [];
        const marcadas = dr.marcarFaltas ? faltantes(t) : [];
        // La guía completa sale con el botón de ayuda; al crear basta una línea de pista.
        const verGuia = Boolean(dr.guia);

        let ayudaLimite = 'El sistema avisa antes de que venza.';
        let claseLimite = '';
        if (t.fecha_limite && C.estaAbierta(t)) {
            ayudaLimite = sit === 'vencida' ? 'Venció ' + esc(C.relativo(t.fecha_limite, h)) + '.' : 'Vence ' + esc(C.relativo(t.fecha_limite, h)) + '.';
            claseLimite = 'is-' + sit;
        }
        const tituloCtl = '<textarea class="seg-dr-titulo' + (creando ? ' is-form' : '') + '" id="seg-dr-titulo" rows="1" maxlength="300" data-campo="titulo" aria-label="Nombre de la tarea"' +
            ' placeholder="' + (creando ? 'Ej. Renovar licencia de radio ante el IFT' : 'Nombre de la tarea') + '"' + dis + '>' + esc(t.titulo) + '</textarea>';

        const paso1 = (creando
                ? campo('Nombre de la tarea', 'pen', tituloCtl + '<div class="seg-dr-dup" id="seg-dr-dup" hidden></div>', { req: true, full: true, id: 'titulo', falta: marcadas.includes('titulo') })
                : '') +
            (state.conDiarias ? campo('Espacio', 'layer-group', ctlMenu('clase', '<i class="fas fa-' + (C.claseDe(t) === 'diaria' ? 'sun' : 'calendar-days') + '"></i>' +
                (C.claseDe(t) === 'diaria' ? 'Diarias · día a día' : 'Agenda · seguimiento formal'), dis), { full: true }) : '') +
            campo('Tipo', 'shapes', ctlMenu('tipo', '<i class="fas fa-' + tipo.icono + '"></i>' + esc(tipo.nombre), dis)) +
            campo('Prioridad', 'flag', ctlMenu('prioridad', '<i class="fas fa-flag" style="color:' + prio.color + '"></i>' + esc(prio.nombre), dis)) +
            campo('Descripción', 'align-left',
                '<textarea class="seg-ctl seg-desc" data-campo="descripcion" placeholder="Instrucción completa, alcance, acuerdos…" maxlength="8000"' + dis + '>' + esc(t.descripcion || '') + '</textarea>',
                { opc: true, full: true });

        const paso2 =
            campo('Subdirección', 'sitemap', ctlMenu('subdireccion', sd
                ? '<i class="fas fa-' + sd.icono + '" style="color:' + sd.color + '"></i>' + esc(sd.nombre)
                : 'Elige a quién le toca', dis, !sd), { req: true, id: 'subdireccion', falta: marcadas.includes('subdireccion') }) +
            campo('Gerencia', 'building', ctlMenu('gerencia', t.gerencia ? esc(t.gerencia) : (sd ? 'Toda la subdirección' : 'Primero elige la subdirección'), dis, !t.gerencia), { opc: true }) +
            campo('Responsable', 'user', ctlMenu('responsable', t.responsable ? avatarT(t) + esc(t.responsable) + (t.responsable_nombre ? '<small class="seg-resp-quien">' + esc(t.responsable_nombre) + '</small>' : '') : 'Elige del directorio o escribe un nombre', dis, !t.responsable), { opc: true }) +
            campo('WhatsApp del responsable', 'phone',
                '<input type="tel" class="seg-ctl" data-campo="responsable_tel" placeholder="10 dígitos, ej. 55 1234 5678" value="' + esc(t.responsable_tel || '') + '" maxlength="30"' + dis + '>',
                { opc: true, ayuda: 'Para mandarle recordatorios con un clic.' }) +
            campoNota(t, dis, true) +
            campoOtros(t, dis);

        const paso3 =
            campo('Fecha límite', 'calendar-check',
                '<input type="date" class="seg-ctl" data-campo="fecha_limite" value="' + esc(t.fecha_limite || '') + '"' + (puedeCambiarLimite(t) ? dis : ' disabled') + '>',
                { rec: true, ayuda: puedeCambiarLimite(t) ? ayudaLimite : NO_LIMITE, ayudaClase: puedeCambiarLimite(t) ? claseLimite : '' }) +
            campo('Inicio', 'calendar-plus',
                '<input type="date" class="seg-ctl" data-campo="fecha_inicio" value="' + esc(t.fecha_inicio || '') + '"' + dis + '>',
                { opc: true, ayuda: 'Para verla como barra en el cronograma.' }) +
            campo('¿Se repite?', 'repeat', ctlMenu('recurrencia', esc(C.nombreRecurrencia(t)), dis),
                { ayuda: sigRep && C.estaAbierta(t)
                    ? (C.diasRecurrencia(t) ? 'Al entregarla' : 'Al completarla') + ' se crea sola la siguiente, para el <b>' + esc(C.fechaLarga(sigRep)) + '</b>.'
                    : 'Para licencias, certificados y contratos que se renuevan.' }) +
            campo('Avisar antes', 'bell', ctlMenu('aviso', esc(aviso === 0 ? 'El mismo día' : plural(aviso, 'día antes', 'días antes')), dis),
                { ayuda: !state.conPlazo || C.claseDe(t) === 'diaria' ? 'Desde cuándo se marca «Por vencer».'
                    : aviso ? 'Ese día les llega el aviso a los responsables' + (aviso > 1 ? ', y otra vez la víspera.' : '.') : 'Sólo sale en el resumen de las 8:00 del día que vence.' });

        const paso4 =
            campo('Estatus', 'circle-half-stroke', ctlMenu('estatus', '<span class="seg-sw-dot" style="--c:' + est.color + '"></span>' + esc(est.nombre), dis)) +
            campo('Referencia', 'file-lines',
                '<input type="text" class="seg-ctl" data-campo="referencia" placeholder="Oficio, minuta o acuerdo" value="' + esc(t.referencia || '') + '" maxlength="200"' + dis + '>',
                { opc: true }) +
            campo('Etiquetas', 'hashtag',
                '<input type="text" class="seg-ctl" data-campo="etiquetas" placeholder="Separadas por coma, ej. IFT, licencias" value="' + esc((t.etiquetas || []).join(', ')) + '" maxlength="300"' + dis + '>',
                { opc: true, full: true });

        // Al abrir una tarea, lo primero es su resumen y, si tiene, el cronograma
        // con la lista compacta de subtareas; los datos quedan plegados (se abren
        // con un clic). Sin subtareas, agregarlas también es un renglón plegado.
        const verDatos = Boolean(dr.datos);
        const hayBorrador = Boolean(dr.ckBorrador && String(dr.ckBorrador.texto || '').trim());
        const verSubs = creando || (t.checklist || []).length > 0 || Boolean(dr.subsAbiertas) || hayBorrador;
        const pasos = creando ? '' :
            paso(1, '¿Qué hay que hacer?', paso1) +
            paso(2, '¿A quién le toca?', paso2) +
            paso(3, '¿Para cuándo?', paso3) +
            paso(4, 'Seguimiento', paso4);
        const secSubtareas = verSubs
            ? '<div class="seg-sec seg-sec-subtareas"><div class="seg-sec-h">' + htmlCabeceraSubtareas(t) + '</div><div id="seg-ck">' + htmlChecklist(t, ed) + '</div></div>'
            : ed ? '<button type="button" class="seg-q-mas seg-subs-btn" data-dr="subs" aria-expanded="false"><i class="fas fa-plus seg-q-mas-chev"></i><span><b>Agregar subtareas</b> <span class="seg-opc">opcional</span>' +
                '<small>Divide la tarea en pasos, cada uno con sus fechas.</small></span></button>' : '';

        // Si se repinta la misma tarea, se conserva el desplazamiento.
        const pintada = dr.id || 'nueva';
        const cuerpoAntes = el.querySelector('.seg-dr-body');
        const arriba = cuerpoAntes && el.dataset.pintada === pintada ? cuerpoAntes.scrollTop : 0;
        // Nueva o ya creada, la tarea se abre a pantalla completa.
        el.classList.add('is-completo');
        el.innerHTML =
            '<div class="seg-dr-head">' +
              '<span class="seg-dr-folio">' + (creando ? 'Nueva tarea' : C.folio(t)) + '</span>' +
              '<span class="seg-dr-guardado" id="seg-dr-guardado">' + (creando ? '' : esc([t.creado_por ? 'Creada por ' + t.creado_por : t.creado_en ? 'Creada' : '', hace(t.creado_en)].filter(Boolean).join(t.creado_por ? ' · ' : ' '))) + '</span>' +
              (creando ? (state.conPlazo ? '<button type="button" class="seg-btn seg-btn-sm" data-dr="plantillas"' + tip('Usar una plantilla', 'Una tarea ya armada, con sus subtareas y sus tiempos.', { ico: 'layer-group' }) + '><i class="fas fa-layer-group"></i>Plantillas</button>' : '')
                : '<button type="button" class="seg-btn seg-btn-sm seg-btn-wa" data-dr="whatsapp"' + tipWhatsApp(t) + '><i class="fab fa-whatsapp"></i>Recordar</button>') +
              '<button type="button" class="seg-icon-btn' + (verGuia ? ' is-on' : '') + '" data-dr="guia"' + tip(verGuia ? 'Ocultar la guía' : 'Guía de llenado', 'Pasos sencillos para llenar la tarea.', { ico: 'lightbulb' }) + ' aria-label="Guía de llenado"><i class="far fa-circle-question"></i></button>' +
              (creando ? '' : '<button type="button" class="seg-icon-btn" data-dr="mas"' + tip('Más opciones', 'Copiar el mensaje, duplicar o cancelar' + (puedeEliminar() ? ' o eliminar.' : '.'), { ico: 'ellipsis' }) + ' aria-label="Más opciones"><i class="fas fa-ellipsis"></i></button>') +
              '<button type="button" class="seg-icon-btn" data-dr="cerrar"' + tip('Cerrar', creando ? 'Lo que no se haya creado se descarta.' : 'Todo se guarda solo.', { kbd: 'Esc' }) + ' aria-label="Cerrar"><i class="fas fa-xmark"></i></button>' +
            '</div>' +
            '<div class="seg-dr-body">' +
              (verGuia ? htmlGuia() : '') +
              (creando
                ? htmlAltaRapida(t, tituloCtl, marcadas, dis, !verGuia) +
                  '<button type="button" class="seg-q-mas' + (dr.detalles ? ' is-open' : '') + '" data-dr="detalles" aria-expanded="' + (dr.detalles ? 'true' : 'false') + '">' +
                    '<i class="fas fa-chevron-right seg-q-mas-chev"></i><span><b>' + (dr.detalles ? 'Ocultar detalles' : 'Más detalles') + '</b> <span class="seg-opc">opcional</span>' +
                    '<small>' + esc(resumenDetalles(t, dr)) + '</small></span></button>' +
                  (dr.detalles ? '<div class="seg-q-det"><div class="seg-campos seg-q-campos">' + htmlDetallesAlta(t, dis) + '</div>' : '')
                : tituloCtl + htmlBarraHecho(t, ed) + htmlMiParte(t) +
                  htmlResumenTarea(t, ed) + (state.conPlazo ? extra.htmlPlazo(t) : '') + (verDatos ? '' : htmlResumenDescripcion(t)) + secSubtareas +
                  '<button type="button" class="seg-q-mas seg-datos-btn' + (verDatos ? ' is-open' : '') + '" data-dr="datos" aria-expanded="' + (verDatos ? 'true' : 'false') + '">' +
                    '<i class="fas fa-chevron-right seg-q-mas-chev"></i><span><b>' + (!ed ? (verDatos ? 'Ocultar los datos de la tarea' : 'Ver los datos de la tarea') : verDatos ? 'Ocultar los datos de la tarea' : 'Ver y editar los datos de la tarea') + '</b>' +
                    '<small>Descripción, área, responsables, fechas, repetición, estatus y referencia.</small></span></button>' +
                  (verDatos ? '<div class="seg-q-det seg-datos">' + pasos + '</div>' : '')) +
              (creando && !dr.detalles ? '' :
              (creando ? secSubtareas : '') +
              '<div class="seg-sec"><div class="seg-sec-h"><i class="fas fa-paperclip"></i>Evidencias <span class="seg-opc">opcional</span><span class="seg-sec-n">' + (evid.length || '') + '</span></div>' +
                '<div id="seg-evid">' + (creando ? htmlEvidenciasPendientes() : htmlEvidencias(t, ed)) + '</div></div>') +
              (creando && dr.detalles ? '</div>' : '') +
              (creando ? '' :
                '<div class="seg-sec"><div class="seg-tabs" role="tablist">' +
                  '<button type="button" class="seg-tab' + (dr.tab === 'comentarios' ? ' is-active' : '') + '" data-dr="tab" data-tab="comentarios"><i class="far fa-comments me-1"></i>Comentarios ' + (nC ? '<span class="seg-sec-n">' + nC + '</span>' : '') + '</button>' +
                  '<button type="button" class="seg-tab' + (dr.tab === 'actividad' ? ' is-active' : '') + '" data-dr="tab" data-tab="actividad"><i class="fas fa-clock-rotate-left me-1"></i>Actividad</button>' +
                '</div><div id="seg-dr-tab"></div></div>') +
            '</div>' +
            '<div class="seg-dr-foot"' + (creando ? '' : ' hidden') + '>' +
              '<div class="seg-dr-falta" id="seg-dr-falta"></div>' +
              '<button type="button" class="seg-btn" data-dr="cerrar">Cancelar</button>' +
              '<button type="button" class="seg-btn seg-btn-otra" data-dr="crear-otra"' + tip('Crear y capturar otra', 'Crea ésta y deja el panel listo para la siguiente, con la misma área y fecha.', { ico: 'plus' }) + '><i class="fas fa-plus"></i>Crear y otra</button>' +
              '<button type="button" class="seg-btn seg-btn-primary" data-dr="crear"' + tip('Crear tarea', 'Lo demás se puede completar después: se guarda solo.', { kbd: 'Ctrl+Enter' }) + '><i class="fas fa-check"></i>Crear tarea</button>' +
            '</div>';
        autoAltura($('seg-dr-titulo'));
        el.dataset.pintada = pintada;
        if (arriba) { const cuerpo = el.querySelector('.seg-dr-body'); if (cuerpo) cuerpo.scrollTop = arriba; }
        if (creando) { pintarFalta(); pintarDuplicadoEnVivo(); }
        else { pintarTab(); pintarMiniaturas(); }
    }

    function autoAltura(ta) {
        if (!ta) return;
        ta.style.height = 'auto';
        ta.style.height = ta.scrollHeight + 'px';
    }

    /* Subtareas con su tramo de fechas. Arriba va el periodo de la tarea con
       una línea de tiempo que muestra qué parte cubre cada subtarea; cada
       subtarea dice claramente su Inicio y su Fin; y abajo se agrega la
       siguiente con sus fechas ya propuestas. */
    const rangoSubtarea = i => {
        const ini = C.inicioSubtarea(i);
        if (!i.fecha) return '';
        return ini === i.fecha ? C.fechaCorta(i.fecha) : C.fechaCorta(ini) + ' → ' + C.fechaCorta(i.fecha);
    };
    const textoDias = n => n === 1 ? '1 día' : n + ' días';

    function htmlPlanSubtareas(t, ed) {
        // Sin ninguna subtarea con fecha no hay nada que dibujar: sólo ocuparía lugar
        // (para ponérselas están «Ponerle fechas» y «Repartir en el periodo»).
        if (!C.subtareasConFecha(t).length) return '';
        const p = C.periodoTarea(t);
        if (!t.fecha_limite || !p) {
            return '<div class="seg-ck-plan is-vacio"><i class="fas fa-calendar-plus"></i><div><b>Primero define el periodo de la tarea</b>' +
                '<small>Pon el <b>Inicio</b> y la <b>Fecha límite</b> de la tarea. Después, cada subtarea toma un tramo de ese periodo.</small></div>' +
                (ed ? '<button type="button" class="seg-btn seg-btn-sm" data-ck-accion="ir-fechas"><i class="fas fa-arrow-up"></i>Poner fechas</button>' : '') + '</div>';
        }
        const h = hoy();
        const lista = Array.isArray(t.checklist) ? t.checklist : [];
        const subs = C.subtareasConFecha(t);
        const sinFecha = lista.length - subs.length;
        // Lo que se ve: el periodo de la tarea y, si alguna subtarea se sale, también ese tramo.
        let v0 = p.inicio, v1 = p.fin;
        subs.forEach(i => { const a = C.inicioSubtarea(i); if (a < v0) v0 = a; if (i.fecha > v1) v1 = i.fecha; });
        const dias = C.diasEntre(v0, v1) + 1;
        const diasPeriodo = C.diasEntre(p.inicio, p.fin) + 1;
        const pos = iso => C.diasEntre(v0, iso);
        const pct = n => (n / dias * 100).toFixed(3) + '%';
        const cob = C.diasCubiertos(t);

        // Regla: día por día hasta mes y medio; más largo, por meses.
        let regla = '';
        if (dias <= 45) {
            regla = '<div class="seg-ck-pl-dias" style="grid-template-columns:repeat(' + dias + ',minmax(0,1fr))">' +
                Array.from({ length: dias }, (_, k) => {
                    const iso = C.sumarDias(v0, k);
                    const d = C.deISO(iso);
                    const dw = d.getDay();
                    return '<span class="' + (dw === 0 || dw === 6 ? 'is-finde' : '') + (iso === h ? ' is-hoy' : '') + '">' + d.getDate() + '</span>';
                }).join('') + '</div>';
        } else {
            let cursor = v0;
            const partes = [];
            while (cursor <= v1) {
                const d = C.deISO(cursor);
                const finMes = C.aISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
                const hasta = finMes < v1 ? finMes : v1;
                const ancho = (C.diasEntre(cursor, hasta) + 1) / dias * 100;
                const nombre = C.MESES_CORTOS[d.getMonth()] + (d.getMonth() === 0 || !partes.length ? ' ' + String(d.getFullYear()).slice(2) : '');
                partes.push('<span style="left:' + pct(pos(cursor)) + ';width:' + ancho.toFixed(3) + '%"' + tip(C.MESES_LARGOS[d.getMonth()] + ' ' + d.getFullYear(), '') + '>' + (ancho >= 5 ? esc(nombre) : '') + '</span>');
                cursor = C.sumarDias(hasta, 1);
            }
            regla = '<div class="seg-ck-pl-meses">' + partes.join('') + '</div>';
        }
        const hoyPos = pos(h);
        const lineaHoy = hoyPos >= 0 && hoyPos < dias ? '<span class="seg-ck-pl-hoy" style="left:' + pct(hoyPos + 0.5) + '"></span>' : '';
        // Fuera del periodo de la tarea: sombreado.
        const fuera = (p.inicio > v0 ? '<span class="seg-ck-pl-fuera" style="left:0;width:' + pct(pos(p.inicio)) + '"></span>' : '') +
            (p.fin < v1 ? '<span class="seg-ck-pl-fuera" style="left:' + pct(pos(p.fin) + 1) + ';right:0"></span>' : '');
        const fondo = fuera + lineaHoy;

        // Cobertura: qué días del periodo tienen subtarea y cuáles quedan sueltos.
        const cubierto = Array.from({ length: diasPeriodo }, (_, k) => {
            const iso = C.sumarDias(p.inicio, k);
            return subs.some(i => C.inicioSubtarea(i) <= iso && iso <= i.fecha);
        });
        let tramos = '';
        for (let k = 0; k < diasPeriodo;) {
            let j = k;
            while (j + 1 < diasPeriodo && cubierto[j + 1] === cubierto[k]) j++;
            const a = C.sumarDias(p.inicio, k), b = C.sumarDias(p.inicio, j);
            const n = j - k + 1;
            tramos += '<span class="seg-ck-pl-cob' + (cubierto[k] ? ' is-si' : ' is-no') + '" style="left:' + pct(pos(a)) + ';width:' + pct(n) + '"' +
                tip(cubierto[k] ? 'Con subtarea' : 'Sin subtarea', C.fechaCorta(a) + (n > 1 ? ' → ' + C.fechaCorta(b) : '') + ' · ' + textoDias(n), { ico: cubierto[k] ? 'check' : 'circle-exclamation' }) + '></span>';
            k = j + 1;
        }

        const numero = id => lista.findIndex(x => x.id === id) + 1;
        const filas = subs.map(i => {
            const a = C.inicioSubtarea(i);
            const s0 = pos(a), e0 = pos(i.fecha);
            const atrasada = !i.hecho && i.fecha < h;
            const fueraP = C.subtareaFueraDePeriodo(i, t);
            const n = C.diasSubtarea(i);
            const ancho = (e0 - s0 + 1) / dias * 100;
            const rango = (a === i.fecha ? C.fechaCorta(a) : C.fechaCorta(a) + ' → ' + C.fechaCorta(i.fecha)) + ' · ' + textoDias(n);
            const estado = i.hecho ? 'hecha' : atrasada ? 'atrasada' : 'pendiente';
            return '<div class="seg-ck-pl-fila' + (i.hecho ? ' is-done' : atrasada ? ' is-atrasada' : '') + '" data-ck-ir="' + esc(i.id) + '" role="button" tabindex="0"' +
                tip(i.texto, rango + ' · ' + estado + (fueraP ? ' · fuera del periodo de la tarea' : '') + '. Clic para ir a ella.', { ico: 'list-check' }) + '>' +
                '<div class="seg-ck-pl-nombre"><span class="seg-ck-pl-n">' + (i.hecho ? '<i class="fas fa-check"></i>' : numero(i.id)) + '</span>' +
                  '<span class="seg-ck-pl-txt"><b>' + esc(i.texto) + '</b><small>' + (fueraP ? '<i class="fas fa-triangle-exclamation"></i>' : '') + esc([rango].concat(C.asignadosDe(i, t).join(', ') || []).join(' · ')) + '</small></span></div>' +
                '<div class="seg-ck-pl-track">' + fondo +
                  '<span class="seg-ck-pl-bar' + (i.hecho ? ' is-done' : atrasada ? ' is-atrasada' : '') + (fueraP ? ' is-fuera' : '') + '" style="left:' + pct(s0) + ';width:' + ancho.toFixed(3) + '%">' +
                    (ancho >= 9 ? '<span>' + textoDias(n) + '</span>' : '') + '</span></div>' +
                '</div>';
        }).join('');

        return '<div class="seg-ck-plan">' +
            '<div class="seg-ck-plan-h"><i class="fas fa-calendar-week"></i><div><b>Así quedan programadas</b>' +
              '<small>Periodo de la tarea: ' + esc(C.fechaCorta(p.inicio)) + ' → ' + esc(C.fechaCorta(p.fin)) + ' · ' + textoDias(diasPeriodo) + '</small></div>' +
              '<span class="seg-ck-cob' + (cob.cubiertos >= cob.total ? ' is-ok' : '') + '"' + tip('Días con subtarea', cob.cubiertos >= cob.total ? 'Todo el periodo tiene una subtarea.' : 'Las franjas ámbar de abajo son los días sin subtarea.', { ico: 'calendar-check' }) + '>' +
                cob.cubiertos + ' de ' + textoDias(cob.total) + ' con subtarea</span>' +
              (state.dr && state.dr.modo === 'editar' ? '<button type="button" class="seg-btn seg-btn-sm" data-ck-accion="ver-cronograma"' + tip('Ver en el Cronograma', 'Toda la tarea con sus subtareas, de principio a fin, sin cambiar de semana.', { ico: 'chart-gantt' }) + '><i class="fas fa-up-right-and-down-left-from-center"></i>Cronograma</button>' : '') +
            '</div>' +
            '<div class="seg-ck-pl">' +
              '<div class="seg-ck-pl-fila is-cab"><div class="seg-ck-pl-nombre"><small>' + plural(subs.length, 'subtarea con fecha', 'subtareas con fecha') + '</small></div>' +
                '<div class="seg-ck-pl-track is-regla">' + regla + lineaHoy + '</div></div>' +
              '<div class="seg-ck-pl-fila is-cob"><div class="seg-ck-pl-nombre"><small>Cobertura del periodo</small></div><div class="seg-ck-pl-track">' + fuera + tramos + lineaHoy + '</div></div>' +
              (filas || '<div class="seg-ck-pl-vacio">Ponles fechas a las subtareas y aquí se ve cada una en su tramo.</div>') +
            '</div>' +
            '<div class="seg-ck-pl-ley">' +
              '<span><i class="seg-ck-pl-sw"></i>Pendiente</span><span><i class="seg-ck-pl-sw is-done"></i>Hecha</span><span><i class="seg-ck-pl-sw is-atrasada"></i>Atrasada</span>' +
              '<span><i class="seg-ck-pl-sw is-no"></i>Sin subtarea</span>' + (lineaHoy ? '<span><i class="seg-ck-pl-sw is-hoy"></i>Hoy</span>' : '') +
              (p.inicio > v0 || p.fin < v1 ? '<span><i class="seg-ck-pl-sw is-fuera"></i>Fuera del periodo</span>' : '') +
              (sinFecha ? '<span class="seg-ck-pl-sinfecha">' + plural(sinFecha, 'subtarea sin fecha', 'subtareas sin fecha') + ' (no se ven aquí)</span>' : '') +
            '</div>' +
            '</div>';
    }

    function htmlChecklist(t, ed) {
        const items = C.subtareasVistas(t);
        // Tarea completada: sus subtareas ya cuentan como hechas; para cambiarlas, se reabre.
        const cerrada = t.estatus === 'completada';
        const rango =(t.fecha_inicio ? ' min="' + esc(t.fecha_inicio) + '"' : '') + (t.fecha_limite ? ' max="' + esc(t.fecha_limite) + '"' : '');
        const fecha = (valor, attrs) => '<span class="seg-ck-fecha"><input type="date" value="' + esc(valor || '') + '"' + rango + attrs + '></span>';
        const parFechas = (ini, fin, attrsIni, attrsFin, extra) => '<div class="seg-ck-fechas">' +
            '<div class="seg-ck-f"><span class="seg-ck-f-lbl"><i class="fas fa-play"></i>Inicio</span>' + fecha(ini, attrsIni) + '</div>' +
            '<i class="fas fa-arrow-right-long seg-ck-flecha" aria-hidden="true"></i>' +
            '<div class="seg-ck-f"><span class="seg-ck-f-lbl"><i class="fas fa-flag-checkered"></i>Fin</span>' + fecha(fin, attrsFin) + '</div>' + (extra || '') + '</div>';
        const sinFecha = items.filter(i => !i.fecha).length;
        const puedeRepartir = ed && sinFecha && t.fecha_inicio && t.fecha_limite && t.fecha_inicio <= t.fecha_limite;
        const nSinFecha = plural(sinFecha, 'subtarea sin fecha', 'subtareas sin fecha');
        const sug = C.sugerirFechasSubtarea(t);
        // Lo escrito y no guardado se conserva aunque el panel se repinte.
        const dr = state.dr || {};
        const bor = dr.ckBorrador || {};
        const conFechas = Boolean(dr.ckFechas);
        const compactas = dr.modo === 'editar';
        const abiertas = dr.ckEditar || [];
        const h = hoy();
        const asignable = puedeRepartirSubs(t);
        const filas = items.map((i, k) => {
            const quien = htmlQuien(i, t, asignable);
            const mia = !i.hecho && C.asignadosDe(i, t).some(soyYo) ? ' is-mia' : '';
            const fuera = C.subtareaFueraDePeriodo(i, t);
            const dur = C.diasSubtarea(i);
            const etiqueta = i.fecha
                ? '<span class="seg-ck-dur' + (fuera ? ' is-fuera' : '') + '">' + (fuera ? '<i class="fas fa-triangle-exclamation"></i>Fuera del periodo · ' : '') + textoDias(dur) + '</span>'
                : '<span class="seg-ck-dur is-sin">Sin fecha</span>';
            const ajena = ed && !cerrada && !puedeMarcar(i, t);
            const marcar = '<input type="checkbox" ' + (i.hecho ? 'checked ' : '') + 'data-ck-accion="marcar" aria-label="Hecho"' + (ed && !cerrada && !ajena ? '' : ' disabled') +
                (ajena ? tip('Le toca a ' + C.asignadosDe(i, t).join(', '), 'Sólo esa persona (o quien valida) la entrega.', { ico: 'lock' }) : '') + '>' +
                '<span class="seg-ck-num">' + (k + 1) + '</span>';
            // En una tarea ya creada, cada subtarea es un renglón: nombre, fechas y
            // días. Con un clic se abre para editarla (fechas, observaciones, archivos).
            if (compactas && !abiertas.includes(i.id)) {
                const nArch = (i.archivos || []).length;
                const conObs = String(i.obs || '').trim();
                const atrasada = !i.hecho && i.fecha && i.fecha < h;
                return '<div class="seg-ck-item is-compacta' + (i.hecho ? ' is-done' : '') + (fuera ? ' is-fuera' : '') + (atrasada ? ' is-atrasada' : '') + mia + '" data-ck="' + esc(i.id) + '">' +
                    '<div class="seg-ck-fila">' + marcar +
                      '<button type="button" class="seg-ck-resumen" data-ck-accion="expandir" aria-expanded="false"' +
                        tip(ed ? 'Abrir para editar' : 'Ver el detalle', ed ? 'Nombre, fechas, observaciones y archivos.' : 'Fechas, observaciones y archivos.', { ico: ed ? 'pen' : 'eye' }) + '>' +
                        '<span class="seg-ck-r-txt">' + esc(i.texto) + '</span>' +
                        (conObs || nArch ? '<span class="seg-ck-r-obs"><i class="fas fa-' + (nArch ? 'paperclip' : 'comment-dots') + '"></i>' + (nArch || '') + '</span>' : '') +
                        (i.fecha ? '<span class="seg-ck-r-fecha">' + (atrasada ? '<i class="fas fa-triangle-exclamation"></i>' : '') + esc(rangoSubtarea(i)) + '</span>' : '') +
                        etiqueta +
                        '<i class="fas fa-chevron-down seg-ck-r-chev" aria-hidden="true"></i>' +
                      '</button>' + quien +
                    '</div>' + htmlRegreso(i) + '</div>';
            }
            return '<div class="seg-ck-item' + (i.hecho ? ' is-done' : '') + (fuera ? ' is-fuera' : '') + (compactas ? ' is-abierta-ed' : '') + mia + '" data-ck="' + esc(i.id) + '">' +
                '<div class="seg-ck-fila">' + marcar +
                  '<input type="text" value="' + esc(i.texto) + '" data-ck-accion="texto" maxlength="300" aria-label="Subtarea"' + (ed ? '' : ' disabled') + '>' + quien +
                  (ed ? '<button type="button" class="seg-icon-btn" data-ck-accion="borrar"' + tip('Quitar subtarea') + ' aria-label="Quitar subtarea"><i class="fas fa-xmark"></i></button>' : '') +
                  (compactas ? '<button type="button" class="seg-icon-btn seg-ck-contraer" data-ck-accion="contraer"' + tip('Cerrar', 'Vuelve a dejarla en un renglón.', { ico: 'chevron-up' }) + ' aria-label="Cerrar la subtarea"><i class="fas fa-chevron-up"></i></button>' : '') +
                '</div>' + htmlRegreso(i) +
                (ed ? parFechas(C.inicioSubtarea(i), i.fecha, ' data-ck-accion="inicio" aria-label="Inicio de la subtarea"', ' data-ck-accion="fin" aria-label="Fin de la subtarea"', etiqueta)
                    : '<div class="seg-ck-fechas is-lectura"><i class="far fa-calendar"></i>' + (i.fecha ? esc(rangoSubtarea(i)) + ' · ' + textoDias(dur) : 'Sin fecha') + '</div>') +
                htmlCkObs(i, ed) +
                '</div>';
        }).join('');
        return htmlPlanSubtareas(t, ed) +
            (filas && asignable ? '<div class="seg-ck-equipo"><div class="seg-ck-equipo-t"><b>¿A quién le toca cada subtarea?</b>' +
                '<small>Arrastra a la persona a su subtarea, o tócala para elegir. ' + (dr.modo === 'crear' ? 'Se le avisa al crear la tarea.' : 'Se le avisa en automático.') + '</small></div>' +
                '<div class="seg-ck-equipo-l">' + C.personasDe(t).map(p => chipPersona(p, items.filter(i => C.asignadosDe(i, t).includes(p)).length)).join('') + '</div></div>' : '') +
            (filas ? '<div class="seg-ck-lista">' + filas + '</div>' : '') +
            (ed ? '<div class="seg-ck-new' + (bor.texto ? ' has-borrador' : '') + '">' +
                    '<div class="seg-ck-new-h"><i class="fas fa-plus"></i>Nueva subtarea</div>' +
                    '<div class="seg-ck-new-fila">' +
                      '<input type="text" class="seg-ck-new-txt" id="seg-ck-nuevo" maxlength="300" value="' + esc(bor.texto || '') + '" enterkeyhint="done" autocomplete="off" ' +
                        'placeholder="Escribe el paso y presiona Enter. Ej. Levantamiento en sitio" aria-label="Nueva subtarea">' +
                      '<button type="button" class="seg-btn seg-btn-sm seg-btn-primary seg-ck-add" data-ck-accion="agregar"><i class="fas fa-check"></i>Guardar</button>' +
                    '</div>' +
                    (conFechas
                        ? parFechas(bor.ini != null ? bor.ini : sug.inicio, bor.fin != null ? bor.fin : sug.fin,
                            ' id="seg-ck-nueva-ini" aria-label="Inicio de la nueva subtarea"', ' id="seg-ck-nueva-fin" aria-label="Fin de la nueva subtarea"',
                            '<button type="button" class="seg-link seg-ck-sin-fechas" data-ck-accion="sin-fechas">Sin fechas</button>')
                        : '') +
                    '<div class="seg-ck-new-ayuda">' +
                      (bor.texto ? '<span class="seg-ck-borrador"><i class="fas fa-circle-exclamation"></i>Falta guardarla: presiona Enter o «Guardar».</span> ' : '') +
                      (conFechas ? '' : '<button type="button" class="seg-link seg-ck-con-fechas" data-ck-accion="con-fechas"><i class="far fa-calendar-plus"></i>Ponerle fechas</button><span aria-hidden="true"> · </span>') +
                      '¿Ya tienes la lista? Pégala aquí y se agrega una subtarea por renglón.</div>' +
                  '</div>' +
                  (puedeRepartir ? '<button type="button" class="seg-ck-repartir" data-ck-accion="repartir"' +
                      tip('Repartir en el periodo', 'Les pone fechas a las ' + nSinFecha + ': divide el periodo del ' + C.fechaCorta(t.fecha_inicio) + ' al ' + C.fechaCorta(t.fecha_limite) + ' en tramos seguidos, uno por subtarea.', { ico: 'calendar-days' }) +
                      '><i class="fas fa-wand-magic-sparkles"></i>Repartir ' + nSinFecha + ' en el periodo</button>' : '') +
                  // Asistente: cuánto dura cada paso y el sistema pone las fechas, uno tras otro.
                  (items.filter(i => !i.hecho).length && !cerrada
                    ? '<button type="button" class="seg-ck-asistente" data-ck-accion="asistente"><span class="seg-ck-asis-ico"><i class="fas fa-calendar-week"></i></span>' +
                        '<span><b>Asistente de fechas</b><small>Dime cuánto dura cada paso y yo les pongo inicio y fin, uno tras otro' + (t.fecha_limite ? ', dentro del plazo' : '') + '.</small></span>' +
                        '<i class="fas fa-chevron-right"></i></button>'
                    : '')
                : (items.length ? '' : '<div class="seg-vacio-mini" style="text-align:left;padding:4px 0">Sin subtareas.</div>'));
    }

    /* La fecha límite la mueve quien valida o quien creó la tarea; las Diarias, cualquiera
       (db/seguimiento_mejoras.sql: la base lo exige igual). */
    const NO_LIMITE = 'Sólo el Director, quien valida o quien creó la tarea puede cambiar la fecha límite.';
    /** Ya validada y no la puedo validar: sólo lectura (y comentarios). */
    const validadaParaMi = t => Boolean(t && t.estatus === 'completada' && state.conValidacion && noReabre());
    const puedeCambiarLimite = t => !state.conMejoras || !t || !t.id || !buscar(t.id) || puedeValidar() || C.claseDe(t) === 'diaria'
        || String(t.creado_por_email || '').toLowerCase() === usuario().email;

    /* ---------- Cada quien entrega su subtarea (db/seguimiento_entrega_subtareas.sql) ---------- */
    const conEntregaSub = t => Boolean(state.conEntregaSub && state.dr && state.dr.modo === 'editar' && t && repartible(t));
    const tieneCuenta = p => !state.conCuenta || state.conCuenta.has(normal(p));
    /** Repartida y sin poder validar: la tarea no se entrega a mano, sino con la última subtarea. */
    const seEntregaSola = t => Boolean(state.conEntregaSub && t && !puedeValidar() && C.estaAbierta(t)
        && !['por_validar', 'completada'].includes(t.estatus) && C.repartoDe(t).length);
    /** ¿Puedo palomear (o despalomear) esta subtarea? La de otro, sólo quien valida. */
    function puedeMarcar(i, t) {
        if (!state.conEntregaSub || puedeValidar()) return true;
        const quienes = C.asignadosDe(i, t);
        return !quienes.length || quienes.some(soyYo) || !quienes.some(tieneCuenta);
    }
    /** Lo que me toca en esta tarea: { total, faltan, otros } o null si no me toca nada. */
    function miParte(t) {
        if (!state.conEntregaSub || !t) return null;
        const reparto = C.repartoDe(t);
        const mio = reparto.filter(x => soyYo(x.persona));
        if (!mio.length) return null;
        return { total: mio.reduce((n, x) => n + x.total, 0), faltan: [...new Set(mio.flatMap(x => x.faltan))], otros: reparto.filter(x => !soyYo(x.persona) && x.faltan.length) };
    }

    /** Arriba de la tarea: cómo va lo mío; a quien valida, cómo va cada quien. */
    function htmlMiParte(t) {
        if (!state.conEntregaSub || !C.estaAbierta(t) || t.estatus === 'por_validar') return '';
        const mp = miParte(t);
        const quienes = x => x.map(o => nombreCorto(o.persona) + ' (' + o.faltan.length + ')').join(', ');
        if (mp && !mp.faltan.length) {
            return '<div class="seg-mi-parte is-ok"><i class="fas fa-circle-check" aria-hidden="true"></i><div class="seg-mi-parte-txt">' +
                '<b>Ya entregaste lo tuyo</b><small>' + (mp.otros.length ? 'Falta: ' + esc(quienes(mp.otros)) + '. Cuando terminen, la tarea se entrega sola para validar.' : 'Ya están todas.') + '</small></div></div>';
        }
        if (mp) {
            return '<div class="seg-mi-parte"><i class="fas fa-hand-point-right" aria-hidden="true"></i><div class="seg-mi-parte-txt">' +
                '<b>Te ' + (mp.faltan.length === 1 ? 'toca 1 subtarea' : 'tocan ' + mp.faltan.length + ' subtareas') + (mp.total > mp.faltan.length ? ' (de ' + mp.total + ')' : '') + '</b>' +
                '<small>' + esc(mp.faltan.map(i => i.texto).slice(0, 3).join(' · ') + (mp.faltan.length > 3 ? '…' : '')) + '. Palomea cada una al terminarla: se le avisa a quien valida.</small></div></div>';
        }
        const reparto = C.repartoDe(t);
        if (!reparto.length || !puedeValidar()) return '';
        const listos = reparto.filter(x => !x.faltan.length).map(x => nombreCorto(x.persona));
        const faltan = reparto.filter(x => x.faltan.length);
        return '<div class="seg-mi-parte is-info"><i class="fas fa-users" aria-hidden="true"></i><div class="seg-mi-parte-txt">' +
            '<b>' + (faltan.length ? 'Falta: ' + esc(quienes(faltan)) : 'Todos entregaron lo suyo') + '</b>' +
            (listos.length ? '<small>Ya entregaron: ' + esc(listos.join(', ')) + '</small>' : '') + '</div></div>';
    }

    /** Bajo la subtarea, si quien valida la regresó: qué falta. */
    function htmlRegreso(i) {
        const r = i && !i.hecho && i.regreso;
        if (!r || typeof r !== 'object') return '';
        return '<div class="seg-ck-regreso"><i class="fas fa-reply" aria-hidden="true"></i><span>' + esc((r.por ? r.por + ' la regresó' : 'La regresaron') + (r.nota ? ': ' + r.nota : '.')) + '</span></div>';
    }

    /* Al palomear una subtarea repartida: la mía, con nota y evidencia; la de
       otro, sólo quien valida (y al quitarle la palomita, la regresa con su
       comentario). Devuelve true si ya se encargó; false si sigue como siempre. */
    function marcarSubtarea(t, cid, el) {
        const item = t && (t.checklist || []).find(i => i.id === cid);
        if (!item || !conEntregaSub(t)) return false;
        const quienes = C.asignadosDe(item, t);
        if (!quienes.length) return false;
        const mia = quienes.some(soyYo);
        el.checked = Boolean(item.hecho);   // lo decide el diálogo
        if (!puedeMarcar(item, t)) { toast('«' + recortar(item.texto, 40) + '» le toca a ' + quienes.join(', ') + ': sólo esa persona (o quien valida) la entrega.', 'error'); return true; }
        if (!item.hecho && mia) entregarSubtarea(t, item);
        else if (!item.hecho) cambiarSubtarea(t, item, { hecho: true }, 'Marcaste «' + recortar(item.texto, 40) + '» como hecha.');
        else if (mia) retirarSubtarea(t, item);
        else regresarSubtarea(t, item, quienes);
        return true;
    }

    async function cambiarSubtarea(t, item, cambio, aviso, extra) {
        const actual = buscar(t.id);
        if (!actual) return false;
        const items = (actual.checklist || []).map(i => (i.id !== item.id ? i : Object.assign({}, i, cambio)));
        estadoSubtareas('guardando');
        const antes = actual.estatus;
        const patch = { checklist: items };
        // Si con ésta quedan todas, la base la entrega sola: va con su cadena de validación.
        if (cambio.hecho && items.length && items.every(i => i.hecho) && !['por_validar', 'completada'].includes(actual.estatus)
            && state.conCadena && (!esAdmin() || state.adminValida === false) && C.claseDe(actual) !== 'diaria') {
            const cad = await cadenaPara(actual);
            if (cad) patch.cadena = cad;
        }
        const ok = await actualizar(t.id, patch, { bitacora: false, sinPintar: true });
        estadoSubtareas(ok ? 'ok' : 'error');
        if (!ok) { repintarChecklist(); return false; }
        if (extra) bitacora(t.id, extra.accion, extra.detalle);
        if (window.AifaPush && typeof window.AifaPush.despachar === 'function') window.AifaPush.despachar().catch(() => {});
        const ahora = buscar(t.id).estatus;
        toast(ahora === 'por_validar' && antes !== 'por_validar' ? 'Con ésa quedaron todas: la tarea pasó a «Por validar» y ya se le avisó a quien valida.'
            : antes === 'por_validar' && ahora !== 'por_validar' ? aviso + ' La tarea volvió a «En proceso».' : aviso, 'ok');
        pintarDrawerSi(t.id, true);
        return true;
    }

    async function entregarSubtarea(t, item) {
        const ok = await confirmar({
            tono: 'aviso', icono: 'box-archive', iconoAceptar: 'paper-plane',
            titulo: 'Entregar tu subtarea',
            texto: '«<b>' + esc(recortar(item.texto, 90)) + '</b>». Se le avisa a quien valida. Si tienes la evidencia, adjúntala.',
            tarjeta: '<label class="seg-cf-archivos"><input type="file" id="seg-cf-arch" accept="' + ACEPTA + '" multiple>' +
                '<span class="seg-btn seg-btn-sm"><i class="fas fa-paperclip"></i>Adjuntar evidencia</span><small>Opcional · PDF, Word, Excel o imagen</small></label>',
            campo: { placeholder: '¿Qué se hizo? (opcional)', etiqueta: 'Nota de la entrega' },
            aceptar: 'Entregar', cancelar: 'Cancelar',
        });
        if (ok !== 'si') return;
        const nota = String(ultimoCampo || '').trim().slice(0, 1000);
        const files = ultimosArchivos;
        let nuevos = [];
        if (files.length) {
            const validos = await filtrarArchivos(files, { existentes: (item.archivos || []).map(a => ({ nombre: a.nombre, tam: a.tam })), max: C.LIMITES.archivosPorSubtarea, donde: 'La subtarea' });
            nuevos = validos.length ? await subirArchivos(t, validos) : [];
        }
        const actual = ((buscar(t.id) || t).checklist || []).find(i => i.id === item.id) || item;
        const obs = [String(actual.obs || '').trim(), nota].filter(Boolean).join('\n');
        const cambio = Object.assign({ hecho: true }, obs ? { obs } : {}, nuevos.length ? { archivos: (actual.archivos || []).concat(nuevos) } : {});
        const hecho = await cambiarSubtarea(t, item, cambio, 'Entregaste «' + recortar(item.texto, 40) + '». Ya se le avisó a quien valida.', { accion: 'subentrega', detalle: { subtarea: item.texto, nota } });
        if (!hecho && nuevos.length) sb().then(c => c.storage.from(BUCKET).remove(nuevos.map(n => n.path))).catch(() => {});
    }

    async function retirarSubtarea(t, item) {
        const ok = await confirmar({
            tono: 'aviso', icono: 'rotate-left', iconoAceptar: 'rotate-left', titulo: '¿Retirar tu entrega?',
            texto: '«<b>' + esc(recortar(item.texto, 90)) + '</b>» vuelve a quedar pendiente.' + (t.estatus === 'por_validar' ? ' La tarea deja de estar «Por validar».' : ''),
            aceptar: 'Retirar entrega', cancelar: 'Dejarla entregada',
        });
        if (ok !== 'si') return;
        cambiarSubtarea(t, item, { hecho: false }, 'Retiraste la entrega de «' + recortar(item.texto, 40) + '».', { accion: 'subretiro', detalle: { subtarea: item.texto } });
    }

    async function regresarSubtarea(t, item, quienes) {
        const ok = await confirmar({
            tono: 'aviso', icono: 'reply', iconoAceptar: 'reply', titulo: 'Regresar la subtarea',
            texto: '«<b>' + esc(recortar(item.texto, 90)) + '</b>» vuelve a <b>' + esc(quienes.join(', ')) + '</b>, con tu comentario. A los demás no les afecta.' +
                (t.estatus === 'por_validar' ? ' La tarea vuelve a «En proceso».' : ''),
            campo: { placeholder: '¿Qué falta o qué hay que corregir? (opcional)', etiqueta: 'Comentario para ' + quienes.join(', ') },
            aceptar: 'Regresar', cancelar: 'Cancelar',
        });
        if (ok !== 'si') return;
        const nota = String(ultimoCampo || '').trim().slice(0, 1000);
        const hecho = await cambiarSubtarea(t, item, { hecho: false, regreso: nota ? { nota } : {} },
            'Se le regresó «' + recortar(item.texto, 40) + '» a ' + quienes.join(', ') + '.', { accion: 'subregreso', detalle: { subtarea: item.texto, a: quienes.join(', '), nota } });
        if (hecho && nota) comentarEn(t, '↩ «' + item.texto + '» regresada a ' + quienes.join(', ') + ': ' + nota);
    }

    /** A quién le toca la subtarea, en su renglón (y «Asignar» si todavía no es de nadie). */
    function htmlQuien(i, t, asignable) {
        const lista = C.asignadosDe(i, t);
        if (!lista.length && !asignable) return '';
        // Ya entregada: quién y cuándo.
        if (i.hecho && lista.length && i.entregado_por) {
            const cuando = i.entregado_en ? C.fechaCorta(C.aISO(new Date(i.entregado_en))).replace(/ \d{2}$/, '') : '';
            return '<span class="seg-ck-quien is-entregada"' + tip('Entregada por ' + i.entregado_por, (cuando ? 'El ' + fechaDe(i.entregado_en) + '. ' : '') + 'Le tocaba a ' + lista.join(', ') + '.', { ico: 'circle-check' }) + '>' +
                '<i class="fas fa-circle-check"></i><span class="seg-ck-q-nom">' + esc((soyYo(i.entregado_por) ? 'La entregaste' : 'Entregó ' + nombreCorto(i.entregado_por)) + (cuando ? ' · ' + cuando : '')) + '</span></span>';
        }
        const txt = !lista.length ? 'Asignar' : lista.some(soyYo) ? 'Te toca a ti' + (lista.length > 1 ? ' y ' + (lista.length - 1) + ' más' : '')
            : lista.length === 1 ? lista[0] : plural(lista.length, 'persona', 'personas');
        const dentro = (lista.length ? '<span class="seg-avatares">' + lista.slice(0, 3).map(p => avatar(p)).join('') + '</span>' : '<i class="fas fa-user-plus"></i>') +
            '<span class="seg-ck-q-nom">' + esc(txt) + '</span>';
        const globo = tip(lista.length ? 'Le toca a ' + lista.join(', ') : 'Asignar la subtarea', asignable ? 'Clic para cambiar a quién le toca.' : '', { ico: 'user' });
        return asignable
            ? '<button type="button" class="seg-ck-quien' + (lista.length ? '' : ' is-vacio') + '" data-ck-accion="asignar"' + globo + ' aria-label="' + esc(lista.length ? 'Le toca a ' + lista.join(', ') + '. Cambiar' : 'Asignar la subtarea') + '">' + dentro + '</button>'
            : '<span class="seg-ck-quien"' + globo + '>' + dentro + '</span>';
    }

    /** Desde la subtarea: a quién le toca (se marcan y desmarcan). */
    function menuQuien(anchor, cid) {
        const t = tareaDelPanel();
        const item = t && (t.checklist || []).find(i => i.id === cid);
        if (!item || !puedeRepartirSubs(t)) return;
        const lista = C.asignadosDe(item, t);
        abrirMenu(anchor, {
            titulo: '¿A quién le toca?', ancho: 250,
            items: C.personasDe(t).map(p => ({ valor: p, texto: p, avatar: p, sel: lista.includes(p), sub: soyYo(p) ? 'Tú' : '' })),
            alElegir: p => asignarA(cid, p, !lista.includes(p)),
        });
    }
    /** Desde la persona: cuáles le tocan. */
    function menuDePersona(anchor, persona) {
        const t = tareaDelPanel();
        if (!t || !puedeRepartirSubs(t)) return;
        abrirMenu(anchor, {
            titulo: 'Le toca a ' + persona, ancho: 280,
            items: (t.checklist || []).map((i, k) => ({ valor: i.id, texto: (k + 1) + '. ' + i.texto, sel: C.asignadosDe(i, t).includes(persona), sub: i.hecho ? 'Ya está hecha' : '' })),
            alElegir: (cid, it) => asignarA(cid, persona, !it.sel),
        });
    }

    /* Pone (o quita) a una persona en una subtarea. Se ve al momento, pero se
       guarda a los 2.5 s de la última: así, repartir varias seguidas es un solo
       aviso por persona, y «Deshacer» alcanza a detenerlo. */
    const ESPERA_REPARTO = 2500;
    function asignarA(cid, persona, poner) {
        const dr = state.dr;
        const t = tareaDelPanel();
        const item = t && (t.checklist || []).find(i => i.id === cid);
        if (!dr || !item || !puedeRepartirSubs(t)) return;
        if (C.asignadosDe(item, t).some(n => C.normalizar(n) === C.normalizar(persona)) === Boolean(poner)) {
            if (poner) toast('«' + recortar(item.texto, 40) + '» ya le toca a ' + persona + '.', 'info');
            return;
        }
        t.checklist = C.asignarSubtarea(t, cid, persona, poner);
        if (dr.modo !== 'crear') {
            const id = dr.id;
            const pend = state.drTimers.reparto || (state.drTimers.reparto = { cambios: new Map(), log: new Map() });
            clearTimeout(pend.timer);
            pend.cambios.set(cid, t.checklist.find(i => i.id === cid).resp || []);
            pend.log.set(cid + '|' + persona, poner ? persona + ' → «' + item.texto + '»' : '');
            pend.fn = () => {
                delete state.drTimers.reparto;
                const tt = buscar(id);
                if (!tt) return;
                // Sobre lo que haya ahora: mientras tanto pudo llegar un cambio de alguien más.
                const items = (tt.checklist || []).map(i => {
                    if (!i || !pend.cambios.has(i.id)) return i;
                    const n = Object.assign({}, i, { resp: pend.cambios.get(i.id) });
                    if (!n.resp.length) delete n.resp;
                    return n;
                });
                tt.checklist = items;
                const marca = e => { if (state.dr && state.dr.id === id) estadoSubtareas(e); };
                marca('guardando');
                actualizar(id, { checklist: items }, { bitacora: false, sinPintar: true }).then(ok => {
                    marca(ok ? 'ok' : 'error');
                    if (!ok) return;
                    const hechos = [...pend.log.values()].filter(Boolean);
                    if (hechos.length) bitacora(id, 'reparto', { lista: hechos.slice(0, 20) });
                    if (window.AifaPush && typeof window.AifaPush.despachar === 'function') window.AifaPush.despachar().catch(() => {});
                });
            };
            // Si ya se está arrastrando a alguien más, se espera a que lo suelte.
            let vueltas = 0;
            const alTerminar = () => {
                if (state.arrastra && vueltas++ < 12) pend.timer = setTimeout(alTerminar, 800);
                else pend.fn();
            };
            pend.timer = setTimeout(alTerminar, ESPERA_REPARTO);
        }
        repintarChecklist();
        const fila = document.querySelector('#seg-ck .seg-ck-lista [data-ck="' + cssEsc(cid) + '"]');
        if (fila && poner) { fila.classList.add('is-nueva'); setTimeout(() => fila.classList.remove('is-nueva'), 1800); }
        const que = '«' + recortar(item.texto, 40) + '»';
        const idT = dr.id;
        // Si ya se cerró la tarea, «Deshacer» la corrige directo en la base.
        const deshacer = () => {
            if (state.dr && state.dr.id === idT) { asignarA(cid, persona, !poner); return; }
            const tt = idT && buscar(idT);
            if (tt) actualizar(idT, { checklist: C.asignarSubtarea(tt, cid, persona, !poner) }, { bitacora: false, silencioso: true });
        };
        toast(!poner ? que + ' ya no le toca a ' + persona + '.'
            : soyYo(persona) ? 'Te toca ' + que + '.'
            : 'A ' + persona + ' le toca ' + que + '.' + (item.hecho ? '' : dr.modo === 'crear' ? ' Se le avisa al crear la tarea.' : ' Se le avisa en un momento.'),
        'ok', { texto: 'Deshacer', fn: deshacer });
    }

    /* Observaciones y archivos de una subtarea: cómo se hizo, con su respaldo
       (Word, Excel, PDF o imagen). Así quien valida ve cómo se cumplió cada paso. */
    function htmlCkObs(i, ed) {
        const archivos = Array.isArray(i.archivos) ? i.archivos : [];
        const obs = String(i.obs || '');
        const dr = state.dr;
        const abierta = obs || archivos.length || (dr && dr.ckAbiertas && dr.ckAbiertas.includes(i.id));
        if (!abierta) {
            return ed ? '<button type="button" class="seg-ck-obs-abrir" data-ck-accion="obs-abrir"><i class="fas fa-paperclip"></i>Observaciones y archivos</button>' : '';
        }
        const enCrear = dr && dr.modo === 'crear';
        return '<div class="seg-ck-obs">' +
            '<div class="seg-ck-obs-h"><i class="fas fa-clipboard-list"></i>Cómo se hizo' +
              (archivos.length ? '<span class="seg-ck-obs-n"><i class="fas fa-paperclip"></i>' + archivos.length + '</span>' : '') + '</div>' +
            (ed ? '<textarea class="seg-ck-obs-txt" data-ck-accion="obs" maxlength="2000" rows="2" placeholder="Observaciones: qué se hizo, cómo, con quién, qué quedó pendiente…" aria-label="Observaciones de la subtarea">' + esc(obs) + '</textarea>'
                : obs ? '<div class="seg-ck-obs-leer">' + linkify(esc(obs)) + '</div>' : '') +
            (archivos.length ? '<div class="seg-ck-files">' + archivos.map((a, k) => {
                const d = C.datosArchivo(a.tipo);
                return '<div class="seg-ck-file" data-ck-file="' + k + '" role="button" tabindex="0"' +
                    tip(a.nombre, [d.nombre, tamTxt(a.tam), a.subido_por, a.subido_en ? C.fechaCorta(C.aISO(new Date(a.subido_en))) : ''].filter(Boolean).join(' · ') +
                        ' · clic para verlo', { ico: d.icono, c: d.color }) + '>' +
                    iconoArch(a.tipo) + '<span class="seg-ck-file-n">' + esc(a.nombre) + '</span><small>' + esc(tamTxt(a.tam)) + '</small>' +
                    (ed ? '<button type="button" class="seg-ck-file-x" data-ck-accion="archivo-quitar" data-k="' + k + '" aria-label="Quitar ' + esc(a.nombre) + '"><i class="fas fa-xmark"></i></button>' : '') +
                    '</div>';
            }).join('') + '</div>' : '') +
            (ed ? '<div class="seg-ck-obs-pie">' + (enCrear
                    ? '<span class="seg-ck-obs-ayuda"><i class="fas fa-circle-info"></i>Los archivos se adjuntan en cuanto se cree la tarea.</span>'
                    : '<button type="button" class="seg-btn seg-btn-sm seg-ck-adjuntar" data-ck-accion="adjuntar"><i class="fas fa-paperclip"></i>Adjuntar archivo</button>' +
                      '<span class="seg-ck-obs-ayuda">Word, Excel, PDF o imagen · hasta 25 MB · máximo ' + C.LIMITES.archivosPorSubtarea + '</span>') + '</div>' : '') +
            '</div>';
    }

    /** Guarda la observación de una subtarea sin volver a pintar el panel (se está escribiendo). */
    function guardarTextoSubtarea(cid, valor) {
        const t = tareaDelPanel();
        if (!state.dr || !t) return;
        const texto = String(valor || '').trim().slice(0, C.LIMITES.titulo);
        const actual = (t.checklist || []).find(i => i.id === cid);
        // Vacío no se guarda: se queda el nombre que tenía.
        if (!actual || !texto || actual.texto === texto) return;
        guardarChecklist((t.checklist || []).map(i => (i.id !== cid ? i : Object.assign({}, i, { texto }))), false, { sinRepintar: true });
    }

    function guardarObsSubtarea(cid, valor) {
        const dr = state.dr;
        const t = tareaDelPanel();
        if (!dr || !t) return;
        const obs = String(valor || '').trim();
        const actual = (t.checklist || []).find(i => i.id === cid);
        if (!actual || String(actual.obs || '') === obs) return;
        const items = (t.checklist || []).map(i => i.id !== cid ? i : Object.assign({}, i, { obs }));
        if (dr.modo === 'crear') { dr.t.checklist = items; return; }
        t.checklist = items;
        estadoSubtareas('guardando');
        const id = dr.id;
        actualizar(id, { checklist: items }, { bitacora: false, sinPintar: true })
            .then(ok => { if (state.dr && state.dr.id === id) estadoSubtareas(ok ? 'ok' : 'error'); });
    }

    async function subirArchivosSubtarea(cid, files) {
        const dr = state.dr;
        if (!dr || dr.modo !== 'editar' || !puedeEditar()) return;
        const t = buscar(dr.id);
        const item = t && (t.checklist || []).find(i => i.id === cid);
        if (!item) return;
        const validos = await filtrarArchivos(files, {
            existentes: (item.archivos || []).map(a => ({ nombre: a.nombre, tam: a.tam })), max: C.LIMITES.archivosPorSubtarea, donde: 'La subtarea',
        });
        if (!validos.length) return;
        const nuevos = await subirArchivos(t, validos);
        if (!nuevos.length) return;
        // Se lee de nuevo: pudo cambiar mientras se subía.
        const items = (buscar(t.id).checklist || []).map(i => i.id !== cid ? i : Object.assign({}, i, { archivos: (i.archivos || []).concat(nuevos) }));
        const ok = await actualizar(t.id, { checklist: items }, { bitacora: false, sinPintar: true });
        if (!ok) { sb().then(c => c.storage.from(BUCKET).remove(nuevos.map(n => n.path))).catch(() => {}); return; }
        bitacora(t.id, 'archivo_subtarea', { subtarea: item.texto, nombres: nuevos.map(n => n.nombre) });
        toast(nuevos.length === 1 ? 'Archivo adjuntado a la subtarea.' : nuevos.length + ' archivos adjuntados a la subtarea.', 'ok');
        repintarChecklist();
    }

    async function quitarArchivoSubtarea(cid, k) {
        const t = tareaDelPanel();
        const item = t && (t.checklist || []).find(i => i.id === cid);
        const a = item && (item.archivos || [])[k];
        if (!a) return;
        const quitar = await confirmar({
            tono: 'peligro', icono: 'file-circle-minus', iconoAceptar: 'trash-can',
            titulo: '¿Quitar este archivo?',
            texto: '<span class="seg-confirm-archivo">' + iconoArch(a.tipo) + esc(a.nombre) + '</span> de la subtarea «' + esc(recortar(item.texto, 60)) + '».',
            nota: 'El archivo se borra del almacenamiento. Queda anotado en la bitácora.',
            aceptar: 'Quitar archivo',
        });
        if (quitar !== 'si') return;
        const items = (tareaDelPanel().checklist || []).map(i => i.id !== cid ? i : Object.assign({}, i, { archivos: (i.archivos || []).filter((_, x) => x !== k) }));
        const ok = await actualizar(t.id, { checklist: items }, { bitacora: false, sinPintar: true });
        if (!ok) return;
        sb().then(c => c.storage.from(BUCKET).remove([a.path])).catch(() => {});
        bitacora(t.id, 'archivo_subtarea_borrado', { subtarea: item.texto, nombre: a.nombre });
        repintarChecklist();
    }

    /** Quitar una subtarea: si tiene observaciones o archivos, se pregunta antes y se borran sus archivos. */
    async function quitarSubtarea(cid) {
        const t = tareaDelPanel();
        const item = t && (t.checklist || []).find(i => i.id === cid);
        if (!item) return;
        const archivos = item.archivos || [];
        if (archivos.length || String(item.obs || '').trim()) {
            const ok = await confirmar({
                tono: 'peligro', icono: 'trash-can', iconoAceptar: 'trash-can',
                titulo: '¿Quitar la subtarea?',
                texto: '«<b>' + esc(recortar(item.texto, 80)) + '</b>» tiene registrado cómo se hizo.',
                lista: [].concat(String(item.obs || '').trim() ? [{ ico: 'clipboard-list', txt: 'Sus observaciones' }] : [],
                    archivos.map(a => ({ ico: C.datosArchivo(a.tipo).icono, txt: esc(a.nombre) }))),
                aceptar: 'Quitar subtarea',
            });
            if (ok !== 'si') return;
        }
        guardarChecklist((tareaDelPanel().checklist || []).filter(i => i.id !== cid));
        if (archivos.length && state.dr && state.dr.modo === 'editar') {
            sb().then(c => c.storage.from(BUCKET).remove(archivos.map(a => a.path))).catch(() => {});
            bitacora(t.id, 'archivo_subtarea_borrado', { subtarea: item.texto, nombre: plural(archivos.length, 'archivo', 'archivos') });
        }
    }

    /** Agrega la subtarea del renglón «Nueva subtarea» con sus fechas. */
    function agregarSubtarea(opts) {
        const o = opts || {};
        const dr = state.dr;
        if (!dr) return false;
        const input = $('seg-ck-nuevo');
        const bor = dr.ckBorrador || {};
        const texto = String(input ? input.value : bor.texto || '').trim().slice(0, C.LIMITES.titulo);
        if (!texto) { if (input && !o.silencioso) input.focus(); return false; }
        if ((tareaDelPanel().checklist || []).length >= C.LIMITES.subtareas) {
            toast('Una tarea admite hasta ' + C.LIMITES.subtareas + ' subtareas. Si hay más pasos, divídela en otra tarea.', 'error');
            return false;
        }
        // Las fechas sólo si se pidieron («Ponerle fechas»); si no, se reparten después.
        const leer = (id, v) => { const el = $(id); return el ? el.value : (v || ''); };
        const ini = dr.ckFechas ? leer('seg-ck-nueva-ini', bor.ini) : '';
        const fin = dr.ckFechas ? leer('seg-ck-nueva-fin', bor.fin) : '';
        let item = { id: C.idCorto(), texto, hecho: false };
        if (ini || fin) {
            item = C.ajustarFechasSubtarea(item, 'inicio', ini || fin);
            item = C.ajustarFechasSubtarea(item, 'fin', fin || ini);
        }
        dr.ckBorrador = {};
        if (input) input.value = '';
        const t = tareaDelPanel();
        guardarChecklist((t.checklist || []).concat(item), !o.silencioso);
        if (o.silencioso) return true;
        // Se queda donde estaba: la nueva aparece justo arriba del renglón para
        // agregar, se ilumina un momento y el cursor sigue listo para la siguiente.
        const nueva = document.querySelector('#seg-ck [data-ck="' + cssEsc(item.id) + '"]');
        if (nueva) { nueva.classList.add('is-nueva'); setTimeout(() => nueva.classList.remove('is-nueva'), 1800); }
        const caja = document.querySelector('#seg-ck .seg-ck-new');
        if (caja && typeof caja.scrollIntoView === 'function') caja.scrollIntoView({ block: 'nearest' });
        return true;
    }

    /** Una lista pegada: cada renglón es una subtarea (sin fechas; se reparten después). */
    function agregarVariasSubtareas(lineas) {
        const t = tareaDelPanel();
        if (!t || !lineas.length) return;
        const actuales = t.checklist || [];
        const cupo = Math.max(0, C.LIMITES.subtareas - actuales.length);
        const nuevas = lineas.slice(0, cupo).map(texto => ({ id: C.idCorto(), texto, hecho: false }));
        if (!nuevas.length) { toast('Una tarea admite hasta ' + C.LIMITES.subtareas + ' subtareas.', 'error'); return; }
        guardarChecklist(actuales.concat(nuevas), true);
        toast('Se agregaron ' + plural(nuevas.length, 'subtarea', 'subtareas') + '.' +
            (nuevas.length < lineas.length ? ' Las demás no caben: el máximo es ' + C.LIMITES.subtareas + '.' : ''), nuevas.length < lineas.length ? 'error' : 'ok');
    }

    /** Antes de cerrar o crear: lo escrito en «Nueva subtarea» se guarda, no se pierde. */
    function guardarBorradorSubtarea() {
        const dr = state.dr;
        const input = $('seg-ck-nuevo');
        if (dr && input) dr.ckBorrador = Object.assign({}, dr.ckBorrador, { texto: input.value });
        const texto = dr && dr.ckBorrador && String(dr.ckBorrador.texto || '').trim();
        if (!texto || !puedeEditar()) return false;
        const ok = agregarSubtarea({ silencioso: true });
        if (ok) toast('Se guardó la subtarea «' + recortar(texto, 50) + '», que estaba escrita.', 'ok');
        return ok;
    }

    const htmlZonaArchivos = (txt) => '<div class="seg-drop" data-dr="subir" id="seg-drop" role="button" tabindex="0">' +
        '<i class="fas fa-paperclip"></i><b>Adjuntar archivos</b><small>' + txt + '</small></div>';
    const iconoArch = tipo => { const d = C.datosArchivo(tipo); return '<i class="fas fa-' + d.icono + '" style="color:' + d.color + '"></i>'; };

    /** Al crear: los archivos elegidos esperan y se suben en cuanto exista la tarea. */
    function htmlEvidenciasPendientes() {
        const lista = (state.dr && state.dr.archivos) || [];
        return (lista.length ? '<div class="seg-evid-list">' + lista.map((f, i) =>
            '<div class="seg-evid is-pend" data-ev-pend="' + i + '" role="button" tabindex="0">' + '<span class="seg-evid-mini">' + iconoArch(extArchivo(f)) + '</span>' +
            '<div><b>' + esc(f.name) + '</b><small>' + esc(tamTxt(f.size)) + ' · se sube al crear</small>' +
              (window.SeguimientoVisor ? '<span class="seg-evid-ver"><i class="fas fa-eye"></i>Ver</span>' : '') + '</div>' +
            '<button type="button" class="seg-icon-btn" data-dr="quitar-pendiente" data-i="' + i + '"' + tip('Quitar archivo', 'Ya no se subirá con la tarea.') + ' aria-label="Quitar archivo"><i class="fas fa-xmark"></i></button></div>').join('') + '</div>' : '') +
            htmlZonaArchivos('Arrastra aquí o haz clic · PDF, Word, Excel o imagen hasta 25 MB · se suben al crear la tarea');
    }

    function pintarEvidenciasPendientes() {
        const cont = $('seg-evid');
        if (cont && state.dr && state.dr.modo === 'crear') cont.innerHTML = htmlEvidenciasPendientes();
    }

    const extArchivo = f => C.extensionArchivo(f && f.name, f && f.type);
    const problemaArchivo = f => C.problemaArchivo(f);

    /* ---------- Filtro de archivos: nada que no sirva llega al almacenamiento ----------
       Antes de subir se revisa cada archivo: tipo (por su extensión y por su
       contenido real), tamaño, que no esté vacío, cuántos van a la vez, el cupo
       de la tarea o de la subtarea y que no esté repetido. Lo que no pasa no se
       sube y se explica en un aviso; lo demás sigue normal. */
    const leerInicio = f => new Promise(res => {
        try {
            const trozo = f.slice(0, 1024);
            if (typeof trozo.arrayBuffer === 'function') { trozo.arrayBuffer().then(b => res(new Uint8Array(b)), () => res(null)); return; }
            const r = new FileReader();
            r.onload = () => res(new Uint8Array(r.result));
            r.onerror = () => res(null);
            r.readAsArrayBuffer(trozo);
        } catch (_) { res(null); }
    });

    /** Los archivos que sí se pueden subir. o: { existentes: [{nombre, tam}], max, donde } */
    async function filtrarArchivos(files, o) {
        const lista = Array.from(files || []);
        const existentes = o.existentes || [];
        const cupo = Math.max(0, o.max - existentes.length);
        const llave = (nombre, tam) => C.normalizar(nombre) + '|' + (+tam || 0);
        const vistos = new Set(existentes.map(a => llave(a.nombre, a.tam)));
        const ok = [];
        const rechazados = [];
        for (let k = 0; k < lista.length; k++) {
            const f = lista[k];
            const nombre = (f && f.name) || 'Archivo sin nombre';
            let motivo = k >= C.LIMITES.archivosPorVez ? 'Se pueden adjuntar hasta ' + C.LIMITES.archivosPorVez + ' archivos a la vez.' : problemaArchivo(f);
            if (!motivo && ok.length >= cupo) motivo = o.donde + ' ya tiene el máximo de ' + o.max + ' archivos.';
            if (!motivo && vistos.has(llave(nombre, f.size))) motivo = 'Ya está adjunto aquí.';
            if (!motivo) {
                const ext = extArchivo(f);
                const bytes = await leerInicio(f);
                if (bytes && !C.firmaValida(ext, bytes)) motivo = 'Su contenido no es de un ' + C.datosArchivo(ext).nombre + ' (¿se le cambió la extensión?).';
            }
            if (motivo) rechazados.push({ nombre, motivo });
            else { ok.push(f); vistos.add(llave(nombre, f.size)); }
        }
        if (rechazados.length) avisarRechazados(rechazados, ok.length);
        return ok;
    }

    function avisarRechazados(lista, nOk) {
        const uno = lista.length === 1;
        confirmar({
            tono: 'aviso', icono: 'file-circle-xmark', iconoAceptar: 'check', soloAceptar: true,
            titulo: uno ? 'No se adjuntó «' + recortar(lista[0].nombre, 48) + '»' : 'No se adjuntaron ' + lista.length + ' archivos',
            texto: (uno ? esc(lista[0].motivo) : 'No cumplen con lo que acepta el sistema, así que no se subieron.') +
                (nOk ? ' ' + (nOk === 1 ? 'El otro archivo sí se adjunta.' : 'Los otros ' + nOk + ' sí se adjuntan.') : ''),
            lista: uno ? [] : lista.map(r => ({ ico: 'file-circle-xmark', txt: '<b>' + esc(recortar(r.nombre, 60)) + '</b> · ' + esc(r.motivo) })),
            listaTitulo: 'No se subieron',
            nota: 'Se aceptan PDF, Word, Excel, JPG o PNG de hasta ' + tamTxt(C.LIMITES.archivoBytes) + ', hasta ' + C.LIMITES.archivosPorVez + ' a la vez.',
            aceptar: 'Entendido',
        });
    }

    /** Archivos elegidos o arrastrados: al crear se guardan para después; al editar se suben ya. */
    async function recibirArchivos(files) {
        const dr = state.dr;
        if (!dr || !puedeEditar()) return;
        if (dr.modo !== 'crear') { subirEvidencias(files); return; }
        const ok = await filtrarArchivos(files, {
            existentes: dr.archivos.map(f => ({ nombre: f.name, tam: f.size })), max: C.LIMITES.evidenciasPorTarea, donde: 'La tarea',
        });
        if (state.dr !== dr) return;
        dr.archivos.push(...ok);
        // Al crear, las evidencias viven en «Más detalles»: se abre para verlas.
        if (ok.length && !dr.detalles) { dr.detalles = true; pintarDrawer(); return; }
        pintarEvidenciasPendientes();
    }

    function htmlEvidencias(t, ed) {
        const evid = t.evidencias || [];
        return (evid.length ? '<div class="seg-evid-list">' + evid.map((ev, i) =>
            '<div class="seg-evid" data-ev="' + i + '" role="button" tabindex="0"' + tip(ev.nombre, 'Clic para verla aquí mismo.', { ico: C.datosArchivo(ev.tipo).icono }) + '>' + htmlMini(ev) +
            '<div><b>' + esc(ev.nombre) + (ev.entrega ? ' <span class="seg-tag is-label seg-evid-entrega">De la entrega</span>' : '') + '</b><small>' + esc([tamTxt(ev.tam), ev.subido_por, C.fechaCorta(ev.subido_en)].filter(Boolean).join(' · ')) + '</small>' +
              '<span class="seg-evid-ver"><i class="fas fa-eye"></i>Ver</span></div>' +
            (ed ? '<button type="button" class="seg-icon-btn" data-ev-borrar="' + i + '"' + tip('Quitar evidencia', 'Se borra el archivo de la tarea.') + ' aria-label="Quitar evidencia"><i class="fas fa-trash"></i></button>' : '') + '</div>').join('') + '</div>' : '') +
            (ed ? htmlZonaArchivos('Arrastra aquí o haz clic · PDF, Word, Excel o imagen hasta 25 MB')
                : (evid.length ? '' : '<div class="seg-vacio-mini" style="text-align:left;padding:4px 0">Sin evidencias.</div>'));
    }

    function pintarTab() {
        const dr = state.dr;
        const cont = $('seg-dr-tab');
        if (!dr || !cont || dr.modo !== 'editar') return;
        const antesCx = $('seg-composer');
        const borrador = antesCx ? antesCx.value : '';
        // Si llega un comentario mientras se escribe, el cursor sigue donde estaba.
        const cursor = antesCx && document.activeElement === antesCx ? [antesCx.selectionStart, antesCx.selectionEnd] : null;
        if (dr.tab === 'actividad') {
            if (!dr.actividad) { cont.innerHTML = '<div class="seg-skel" style="height:30px"></div><div class="seg-skel" style="height:30px"></div>'; cargarActividad(dr.id); return; }
            cont.innerHTML = dr.actividad.length ? dr.actividad.map(a =>
                '<div class="seg-act"><i class="fas fa-' + iconoActividad(a.accion) + '"></i><div><b>' + esc(a.autor || a.autor_email || 'Alguien') + '</b> ' + textoActividad(a) + '</div><small>' + esc(hace(a.creado_en)) + '</small></div>').join('')
                : '<div class="seg-vacio-mini">Sin movimientos registrados.</div>';
            return;
        }
        const lista = dr.comentarios;
        const yo = usuario().email;
        cont.innerHTML = (lista == null ? '<div class="seg-skel" style="height:50px"></div>'
            : lista.length ? lista.map(cm =>
                '<div class="seg-coment' + (cm.autor_email === yo ? ' is-mio' : '') + '">' + avatar(cm.autor || cm.autor_email) +
                '<div class="seg-coment-body"><div class="seg-coment-head"><b>' + esc(cm.autor || cm.autor_email) + '</b><small' + tip(new Date(cm.creado_en).toLocaleString('es-MX', { dateStyle: 'long', timeStyle: 'short' }), '', { ico: 'clock' }) + '>' + esc(hace(cm.creado_en)) + '</small>' +
                ((cm.autor_email === yo || esAdmin()) ? '<button type="button" class="seg-link" data-coment-borrar="' + esc(cm.id) + '">Borrar</button>' : '') + '</div>' +
                '<div class="seg-coment-txt">' + (state.conPlazo ? extra.resaltar(linkify(esc(cm.texto))) : linkify(esc(cm.texto))) + '</div></div></div>').join('')
            : '<div class="seg-vacio-mini" style="text-align:left">Sin comentarios. Anota aquí los avances: quedan con nombre y hora.</div>') +
            '<div class="seg-composer">' + avatar(usuario().nombre) +
            (state.conPlazo ? '<div class="segx-cx"><div class="segx-men" id="segx-men" role="listbox" aria-label="A quién mencionar" hidden></div>' : '') +
            '<textarea id="seg-composer" maxlength="4000" placeholder="Escribe un avance o comentario…  ' + (state.conPlazo ? 'Con @ le avisas a alguien' : '(Ctrl+Enter para enviar)') + '" aria-label="Nuevo comentario"></textarea>' +
            (state.conPlazo ? '<button type="button" class="segx-arroba" data-dr="mencionar" aria-label="Mencionar a alguien"' + tip('Mencionar a alguien', 'Le llega el aviso aunque no sea responsable de la tarea.', { ico: 'at' }) + '><i class="fas fa-at"></i></button></div>' : '') +
            '<button type="button" class="seg-btn seg-btn-primary seg-btn-sm" data-dr="comentar"' + tip('Enviar comentario', 'Queda con tu nombre y la hora.', { kbd: 'Ctrl+Enter' }) + ' aria-label="Enviar comentario" style="height:44px"><i class="fas fa-paper-plane"></i></button></div>';
        if (borrador) $('seg-composer').value = borrador;
        if (cursor) { $('seg-composer').focus({ preventScroll: true }); $('seg-composer').setSelectionRange(cursor[0], cursor[1]); }
    }

    function iconoActividad(a) {
        return { creo: 'plus', cambio: 'pen', whatsapp: 'paper-plane', evidencia: 'paperclip', evidencia_borrada: 'trash', recurrencia: 'repeat',
            entrego: 'share-from-square', valido: 'stamp', valido_paso: 'stamp', regreso: 'reply', incompleta: 'circle-exclamation', reparto: 'user-check', subentrega: 'share-from-square', subregreso: 'reply', subretiro: 'rotate-left', detenida: 'circle-pause', traspaso: 'people-arrows',
            prorroga_pidio: 'hourglass-half', prorroga_retiro: 'rotate-left', prorroga_aprobo: 'calendar-check', prorroga_nego: 'calendar-xmark', archivo_subtarea: 'paperclip', archivo_subtarea_borrado: 'trash' }[a] || 'circle';
    }
    function textoActividad(a) {
        const d = a.detalle || {};
        switch (a.accion) {
            case 'creo': return d.origen ? 'programó esta ocurrencia (viene de ' + esc(d.origen) + ')' : 'creó la tarea';
            case 'cambio': return (d.cambios || []).map(c => 'cambió <b>' + esc(CAMPO_NOMBRE[c.campo] || c.campo) + '</b>: ' + esc(C.etiquetaValor(c.campo, c.de)) + ' → <b>' + esc(C.etiquetaValor(c.campo, c.a)) + '</b>').join('; ') || 'editó la tarea';
            case 'whatsapp': return 'envió recordatorio por WhatsApp' + (d.a ? ' a ' + esc(d.a) : '');
            case 'evidencia': return 'adjuntó ' + esc((d.nombres || []).join(', '));
            case 'evidencia_borrada': return 'quitó la evidencia ' + esc(d.nombre || '');
            case 'entrego': return 'entregó la tarea para que el Director la valide';
            case 'valido': return 'validó la tarea: queda como <b>terminada</b>';
            case 'valido_paso': return 'validó su nivel' + (d.nivel ? ' (' + esc(d.nivel) + ')' : '') + (d.sigue ? '; ahora la revisa <b>' + esc(d.sigue) + '</b>' : '');
            case 'regreso': return 'la regresó para corrección' + (d.motivo ? ': «' + esc(d.motivo) + '»' : '');
            case 'reparto': return 'repartió subtareas: ' + esc((d.lista || []).join('; '));
            case 'subentrega': return 'entregó su subtarea «' + esc(d.subtarea || '') + '»' + (d.nota ? ': «' + esc(d.nota) + '»' : '');
            case 'subretiro': return 'retiró la entrega de «' + esc(d.subtarea || '') + '»';
            case 'subregreso': return 'le regresó a ' + esc(d.a || 'su responsable') + ' la subtarea «' + esc(d.subtarea || '') + '»' + (d.nota ? ': «' + esc(d.nota) + '»' : '');
            case 'incompleta': return 'la marcó como <b>incompleta</b>' + (d.motivo ? ': «' + esc(d.motivo) + '»' : '');
            case 'detenida': return 'la puso como <b>detenida</b>' + (d.motivo ? ': «' + esc(d.motivo) + '»' : '');
            case 'traspaso': return 'pasó lo de ' + esc(d.de || 'otra persona') + ' a <b>' + esc(d.a || '') + '</b>';
            case 'prorroga_pidio': return 'pidió más tiempo, hasta el <b>' + esc(C.fechaLarga(d.fecha)) + '</b>' + (d.motivo ? ': «' + esc(d.motivo) + '»' : '');
            case 'prorroga_retiro': return 'retiró su solicitud de más tiempo';
            case 'prorroga_aprobo': return 'aprobó más tiempo' + (d.pidio ? ' a ' + esc(d.pidio) : '') + ': ' + esc(C.fechaCorta(d.de)) + ' → <b>' + esc(C.fechaCorta(d.fecha)) + '</b>' + (d.nota ? ' · «' + esc(d.nota) + '»' : '');
            case 'prorroga_nego': return 'no aprobó más tiempo' + (d.pidio ? ' a ' + esc(d.pidio) : '') + (d.nota ? ': «' + esc(d.nota) + '»' : '');
            case 'archivo_subtarea': return 'adjuntó ' + esc((d.nombres || []).join(', ')) + ' a la subtarea «' + esc(d.subtarea || '') + '»';
            case 'archivo_subtarea_borrado': return 'quitó ' + esc(d.nombre || 'un archivo') + ' de la subtarea «' + esc(d.subtarea || '') + '»';
            case 'recurrencia': return 'completó y programó la siguiente para el ' + esc(C.fechaLarga(d.fecha)) + (d.folio ? ' (' + esc(d.folio) + ')' : '');
            default: return esc(a.accion);
        }
    }

    async function cargarComentarios(id) {
        const c = await sb();
        if (!c) return;
        const { data, error } = await c.from('seguimiento_comentarios').select('*').eq('tarea_id', id).order('creado_en', { ascending: true });
        const dr = state.dr;
        if (!dr || dr.id !== id) return;
        dr.comentarios = error ? [] : (data || []);
        if (!error) state.nComent.set(id, dr.comentarios.length);
        if (error) toast('No se pudieron cargar los comentarios: ' + errTxt(error), 'error');
        pintarTab();
        renderPronto();
    }

    async function cargarActividad(id) {
        const c = await sb();
        if (!c) return;
        const { data } = await c.from('seguimiento_actividad').select('*').eq('tarea_id', id).order('creado_en', { ascending: false }).limit(200);
        const dr = state.dr;
        if (!dr || dr.id !== id) return;
        dr.actividad = data || [];
        if (dr.tab === 'actividad') pintarTab();
    }

    async function enviarComentario() {
        const dr = state.dr;
        const ta = $('seg-composer');
        if (!dr || !ta) return;
        const texto = ta.value.trim().slice(0, C.LIMITES.comentario);
        if (!texto) { ta.focus(); return; }
        const menciones = state.conPlazo ? extra.menciones(texto, buscar(dr.id)) : [];
        ta.disabled = true;
        const c = await sb();
        const { data, error } = await c.from('seguimiento_comentarios').insert(Object.assign({ tarea_id: dr.id, autor: usuario().nombre, texto }, menciones.length ? { menciones } : {})).select().single();
        ta.disabled = false;
        if (error) { toast('No se envió el comentario: ' + errTxt(error), 'error'); ta.focus(); return; }
        ta.value = '';
        if (Array.isArray(dr.comentarios) && !dr.comentarios.some(x => x.id === data.id)) dr.comentarios.push(data);
        state.nComent.set(dr.id, (dr.comentarios || []).length);
        pintarTab();
        renderPronto();
        setTimeout(() => $('seg-composer')?.focus(), 0);
    }

    async function borrarComentario(cid) {
        const dr = state.dr;
        if (!dr) return;
        const com = (dr.comentarios || []).find(x => x.id === cid);
        const ok = await confirmar({
            tono: 'peligro', icono: 'comment-slash', iconoAceptar: 'trash-can',
            titulo: '¿Borrar este comentario?',
            texto: com ? '<span class="seg-confirm-cita">«' + esc(recortar(com.texto, 160)) + '»</span>' + (com.autor ? '<small class="seg-confirm-autor">' + esc(com.autor) + '</small>' : '') : '',
            nota: 'No se puede deshacer.',
            aceptar: 'Borrar comentario',
        });
        if (ok !== 'si') return;
        const c = await sb();
        const { error } = await c.from('seguimiento_comentarios').delete().eq('id', cid);
        if (error) { toast('No se pudo borrar: ' + errTxt(error), 'error'); return; }
        dr.comentarios = (dr.comentarios || []).filter(x => x.id !== cid);
        state.nComent.set(dr.id, dr.comentarios.length);
        pintarTab();
        renderPronto();
    }

    /* ---------- Guardado de los campos del panel ---------- */
    function indicador(estado) {
        const el = $('seg-dr-guardado');
        if (!el || !state.dr || state.dr.modo !== 'editar') return;
        el.className = 'seg-dr-guardado' + (estado === 'ok' ? ' is-ok' : estado === 'error' ? ' is-error' : '');
        el.innerHTML = estado === 'guardando' ? '<i class="fas fa-circle-notch fa-spin"></i>Guardando…'
            : estado === 'editando' ? '<i class="fas fa-pen"></i>Editando…'
            : estado === 'ok' ? '<i class="fas fa-check"></i>Guardado'
            : '<i class="fas fa-circle-exclamation"></i>No se guardó';
    }

    function valorCampo(campo, raw) {
        if (campo === 'etiquetas') return C.etiquetasDeTexto(raw);
        return raw;
    }

    /** Texto del panel: se guarda al dejar de escribir (o al salir del campo). */
    function guardarTexto(campo, raw, ya) {
        const dr = state.dr;
        if (!dr) return;
        if (dr.modo === 'crear') { dr.t[campo] = valorCampo(campo, raw); return; }
        const id = dr.id;
        const pend = state.drTimers[campo];
        if (pend) clearTimeout(pend.timer);
        const fn = () => {
            delete state.drTimers[campo];
            const t = buscar(id);
            if (!t) return;
            const v = valorCampo(campo, raw);
            const igual = campo === 'etiquetas' ? JSON.stringify(t.etiquetas || []) === JSON.stringify(v) : String(t[campo] == null ? '' : t[campo]) === String(v == null ? '' : v).trim();
            if (igual) { indicador('ok'); return; }
            if (campo === 'titulo' && !String(v).trim()) { indicador('error'); toast('La tarea necesita un nombre.', 'error'); return; }
            actualizar(id, { [campo]: v }, { bitacora: campo === 'titulo' });
        };
        if (ya) { fn(); return; }
        indicador('editando');
        state.drTimers[campo] = { timer: setTimeout(fn, 800), fn };
    }

    function flushTextos() {
        Object.keys(state.drTimers).forEach(k => {
            const p = state.drTimers[k];
            clearTimeout(p.timer);
            p.fn();
        });
    }

    /** Cambio de una propiedad desde un menú del panel. */
    /* ---------- Asistente de fechas de las subtareas ----------
       Se dice cuánto dura cada paso (o se reparte parejo en el plazo) y el sistema
       pone inicio y fin, uno tras otro, con o sin fines de semana. Se ve en una
       línea de tiempo antes de aplicarlo y avisa si se pasa del plazo. */
    function abrirAsistenteFechas() {
        const t = tareaDelPanel();
        const m = $('seg-modal');
        if (!t || !m) return;
        const todos = (t.checklist || []).filter(i => i && !i.hecho);
        if (!todos.length) { toast('Primero agrega las subtareas (los pasos).', 'info'); return; }
        const hayConFecha = todos.some(i => i.fecha);
        const h = hoy();
        const inicio = t.fecha_inicio || (t.fecha_limite && t.fecha_limite < h ? t.fecha_limite : h);
        const a = state.asis = { id: t.id || null, inicio, habiles: true, todas: !hayConFecha, durs: {} };
        repartirParejoAsistente();
        // Las que ya tienen fecha conservan lo que duran.
        todos.forEach(i => { if (i.fecha) a.durs[i.id] = C.diasSubtarea(i) || 1; });
        m.hidden = false;
        pintarAsistente();
    }
    function pasosAsistente() {
        const t = tareaDelPanel();
        const a = state.asis;
        return (t && t.checklist || []).filter(i => i && !i.hecho && (a.todas || !i.fecha));
    }
    function repartirParejoAsistente() {
        const t = tareaDelPanel();
        const a = state.asis;
        const pasos = pasosAsistente();
        const total = t.fecha_limite && t.fecha_limite >= a.inicio ? C.diasDisponibles(a.inicio, t.fecha_limite, a.habiles) : pasos.length * 2;
        C.duracionesParejas(pasos.length, total).forEach((d, k) => { a.durs[pasos[k].id] = d; });
    }
    function planAsistente() {
        const t = tareaDelPanel();
        const a = state.asis;
        const pasos = pasosAsistente();
        const r = C.planearSubtareas(t.checklist || [], { inicio: a.inicio, habiles: a.habiles, cuales: pasos.map(i => i.id), duraciones: pasos.map(i => a.durs[i.id] || 1) });
        return { t, pasos, items: r.items, fin: r.fin, porId: new Map(r.items.map(i => [i.id, i])) };
    }
    function pintarAsistente() {
        const m = $('seg-modal');
        const a = state.asis;
        if (!m || !a) return;
        const { t, pasos, porId, fin } = planAsistente();
        const lim = t.fecha_limite || null;
        const sobra = lim && fin ? C.diasEntre(fin, lim) : null;
        const disp = lim && lim >= a.inicio ? C.diasDisponibles(a.inicio, lim, a.habiles) : 0;
        const usados = pasos.reduce((s, i) => s + (a.durs[i.id] || 1), 0);
        // Línea de tiempo: del inicio al fin del plan o al plazo, lo que llegue más lejos.
        const hasta = lim && lim > (fin || a.inicio) ? lim : (fin || a.inicio);
        const dias = C.diasEntre(a.inicio, hasta) + 1;
        const pct = iso => (C.diasEntre(a.inicio, iso) / dias * 100).toFixed(2) + '%';
        const ancho = (x, y) => ((C.diasEntre(x, y) + 1) / dias * 100).toFixed(2) + '%';
        const colores = ['#0d2152', '#3b6e8f', '#0f766e', '#b7791f', '#1565c0', '#7a4f0e'];
        const regla = dias <= 45 ? '<div class="seg-asis-dias" style="grid-template-columns:repeat(' + dias + ',1fr)">' +
            Array.from({ length: dias }, (_, k) => { const iso = C.sumarDias(a.inicio, k); return '<span class="' + (C.esFinde(iso) ? 'is-finde' : '') + (iso === lim ? ' is-lim' : '') + '">' + C.deISO(iso).getDate() + '</span>'; }).join('') + '</div>' : '';
        const fecha = iso => C.fechaCorta(iso).replace(/ \d{4}$/, '');
        const filas = pasos.map((i, k) => {
            const p = porId.get(i.id) || {};
            const ini = p.fecha_inicio || p.fecha;
            const d = a.durs[i.id] || 1;
            const fuera = lim && p.fecha > lim;
            return '<div class="seg-asis-fila' + (fuera ? ' is-fuera' : '') + '" style="--c:' + colores[k % colores.length] + '">' +
                '<span class="seg-asis-n">' + (k + 1) + '</span>' +
                '<span class="seg-asis-nom" title="' + esc(i.texto) + '">' + esc(i.texto) + '</span>' +
                '<span class="seg-asis-dur" role="group" aria-label="Duración de ' + esc(i.texto) + '">' +
                  '<button type="button" data-asis="menos" data-id="' + esc(i.id) + '" aria-label="Un día menos"' + (d <= 1 ? ' disabled' : '') + '>−</button>' +
                  '<input type="number" min="1" max="365" value="' + d + '" data-asis-dur="' + esc(i.id) + '" aria-label="Días">' +
                  '<button type="button" data-asis="mas" data-id="' + esc(i.id) + '" aria-label="Un día más">+</button>' +
                  '<small>' + (d === 1 ? 'día' : 'días') + (a.habiles ? ' háb.' : '') + '</small></span>' +
                '<span class="seg-asis-rango">' + esc(fecha(ini)) + (ini !== p.fecha ? ' → ' + esc(fecha(p.fecha)) : '') + (fuera ? ' <i class="fas fa-triangle-exclamation" title="Se pasa del plazo"></i>' : '') + '</span>' +
                '<span class="seg-asis-pista"><i style="left:' + pct(ini) + ';width:' + ancho(ini, p.fecha) + '"></i></span>' +
                '</div>';
        }).join('');
        const estado = !lim ? '<span class="is-info"><i class="fas fa-circle-info"></i>La tarea no tiene fecha límite: se le pondrá el ' + esc(C.fechaLarga(fin)) + ', cuando termina el último paso.</span>'
            : sobra >= 0 ? '<span class="is-ok"><i class="fas fa-circle-check"></i>Termina el ' + esc(C.fechaLarga(fin)) + (sobra ? ' · ' + plural(sobra, 'día', 'días') + ' antes del plazo' : ' · justo en el plazo') + '.</span>'
            : '<span class="is-mal"><i class="fas fa-triangle-exclamation"></i>Se pasa ' + plural(-sobra, 'día', 'días') + ' del plazo (' + esc(C.fechaLarga(lim)) + ').</span>' +
              '<button type="button" class="seg-btn seg-btn-sm" data-asis="parejo"><i class="fas fa-compress"></i>Que quepa en el plazo</button>';
        m.innerHTML = '<div class="seg-modal-box seg-asis" id="seg-asis" role="dialog" aria-modal="true" aria-labelledby="seg-asis-t">' +
            '<div class="seg-modal-head"><span class="seg-asis-ico"><i class="fas fa-calendar-week"></i></span><h3 id="seg-asis-t">Asistente de fechas<small>Cuánto dura cada paso; yo pongo inicio y fin, uno tras otro.</small></h3>' +
              '<button type="button" class="seg-icon-btn" data-asis="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<div class="seg-modal-body">' +
              '<div class="seg-asis-ctl">' +
                '<label class="seg-asis-campo"><span>Empieza el</span><input type="date" data-asis-inicio value="' + esc(a.inicio) + '"' + (lim ? ' max="' + esc(lim) + '"' : '') + '></label>' +
                '<label class="seg-asis-sw"><input type="checkbox" data-asis-habiles' + (a.habiles ? ' checked' : '') + '><span></span>Sólo días hábiles<small>lunes a viernes</small></label>' +
                (lim ? '<div class="seg-asis-plazo"><i class="fas fa-flag-checkered"></i><span>Plazo: <b>' + esc(fecha(lim)) + '</b><small>' + plural(disp, a.habiles ? 'día hábil' : 'día', a.habiles ? 'días hábiles' : 'días') + ' · usas ' + usados + '</small></span>' +
                    '<button type="button" class="seg-btn seg-btn-sm" data-asis="parejo"' + tip('Repartir parejo', 'Divide el plazo entre los pasos, lo más parejo posible.', { ico: 'scale-balanced' }) + '><i class="fas fa-scale-balanced"></i>Repartir parejo</button></div>' : '') +
              '</div>' +
              (state.asis && (t.checklist || []).some(i => i && !i.hecho && i.fecha) ? '<label class="seg-asis-todas"><input type="checkbox" data-asis-todas' + (a.todas ? ' checked' : '') + '> Cambiar también las que ya tienen fecha</label>' : '') +
              '<div class="seg-asis-tl">' + regla +
                '<div class="seg-asis-lista">' + (filas || '<p class="seg-vacio-mini">Todas tus subtareas ya tienen fecha.</p>') + '</div></div>' +
              '<div class="seg-asis-estado">' + (pasos.length ? estado : '') + '</div>' +
            '</div>' +
            '<div class="seg-dup-foot"><button type="button" class="seg-btn" data-asis="cerrar">Cancelar</button>' +
              '<button type="button" class="seg-btn seg-btn-primary" data-asis="aplicar"' + (pasos.length ? '' : ' disabled') + '><i class="fas fa-calendar-check"></i>Poner fechas</button></div>' +
            '</div>';
        const box = m.querySelector('#seg-asis');
        box.addEventListener('click', clicAsistente);
        box.addEventListener('change', cambioAsistente);
    }
    function cerrarAsistente() {
        state.asis = null;
        const m = $('seg-modal');
        if (m) { m.hidden = true; m.innerHTML = ''; }
    }
    function clicAsistente(e) {
        const b = e.target.closest('[data-asis]');
        const a = state.asis;
        if (!b || !a) return;
        const acc = b.dataset.asis;
        if (acc === 'cerrar') { cerrarAsistente(); return; }
        if (acc === 'menos' || acc === 'mas') {
            a.durs[b.dataset.id] = Math.max(1, Math.min(365, (a.durs[b.dataset.id] || 1) + (acc === 'mas' ? 1 : -1)));
            pintarAsistente();
            return;
        }
        if (acc === 'parejo') { repartirParejoAsistente(); pintarAsistente(); return; }
        if (acc === 'aplicar') aplicarAsistente();
    }
    function cambioAsistente(e) {
        const a = state.asis;
        if (!a) return;
        const el = e.target;
        if (el.matches('[data-asis-dur]')) a.durs[el.dataset.asisDur] = Math.max(1, Math.min(365, Math.round(+el.value || 1)));
        else if (el.matches('[data-asis-inicio]') && el.value) a.inicio = el.value;
        else if (el.matches('[data-asis-habiles]')) a.habiles = el.checked;
        else if (el.matches('[data-asis-todas]')) a.todas = el.checked;
        else return;
        pintarAsistente();
    }
    function aplicarAsistente() {
        const a = state.asis;
        const { t, items, fin, pasos } = planAsistente();
        if (!pasos.length || !fin) { cerrarAsistente(); return; }
        cerrarAsistente();
        const dr = state.dr;
        // La tarea toma su inicio y, si no tenía, su fecha límite.
        const patch = {};
        const primero = items.filter(i => pasos.some(p => p.id === i.id)).map(i => i.fecha_inicio || i.fecha).sort()[0];
        if (!t.fecha_inicio || (primero && primero < t.fecha_inicio)) patch.fecha_inicio = primero || a.inicio;
        if (!t.fecha_limite) patch.fecha_limite = fin;
        if (dr && dr.modo === 'crear') { Object.assign(dr.t, patch); dr.t.checklist = items; pintarDrawer(); }
        else {
            guardarChecklist(items);
            if (Object.keys(patch).length && t.id) actualizar(t.id, patch, { bitacora: true });
        }
        toast('Listo: ' + plural(pasos.length, 'paso', 'pasos') + ' con fechas, del ' + C.fechaCorta(primero || a.inicio) + ' al ' + C.fechaCorta(fin) + '.', 'ok');
    }

    function cambiarDesdePanel(patch) {
        const dr = state.dr;
        if (!dr) return;
        if (dr.modo === 'crear') {
            Object.assign(dr.t, patch);
            pintarDrawer();
            return;
        }
        actualizar(dr.id, patch);
    }

    async function crearDesdePanel(opts) {
        const o = opts || {};
        const dr = state.dr;
        if (!dr || dr.modo !== 'crear') return;
        const ti = $('seg-dr-titulo');
        if (ti) dr.t.titulo = ti.value;
        // Lo escrito en las subtareas (y la que quedó sin guardar) va con la tarea.
        flushTextos();
        guardarBorradorSubtarea();
        document.querySelectorAll('#seg-drawer [data-campo]').forEach(i => {
            if (i.dataset.campo !== 'titulo') dr.t[i.dataset.campo] = valorCampo(i.dataset.campo, i.value);
        });
        const falta = faltantes(dr.t);
        if (falta.length) {
            dr.marcarFaltas = true;
            pintarDrawer();
            toast('Falta ' + falta.map(k => NOMBRE_FALTA[k]).join(' y ') + '.', 'error');
            if (falta[0] === 'titulo') $('seg-dr-titulo')?.focus();
            else {
                const b = document.querySelector('#seg-drawer [data-dr="q-sd"]');
                if (b) { if (typeof b.scrollIntoView === 'function') b.scrollIntoView({ block: 'center', behavior: 'smooth' }); b.focus(); }
            }
            return;
        }
        if (dr.t.recurrencia !== C.PERSONALIZADA) delete dr.t.recurrencia_meses;
        if (dr.t.fecha_inicio && dr.t.fecha_limite && dr.t.fecha_inicio > dr.t.fecha_limite) { toast('El inicio no puede ser después de la fecha límite.', 'error'); return; }
        const btn = document.querySelector('#seg-drawer [data-dr="' + (o.otra ? 'crear-otra' : 'crear') + '"]');
        const btnHtml = btn && btn.innerHTML;
        document.querySelectorAll('#seg-drawer .seg-dr-foot .seg-btn').forEach(b => { b.disabled = true; });
        if (btn) btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i>Creando…';
        const nueva = await crearEnBase(dr.t);
        if (!nueva) {
            document.querySelectorAll('#seg-drawer .seg-dr-foot .seg-btn').forEach(b => { b.disabled = false; });
            if (btn) btn.innerHTML = btnHtml;
            return;
        }
        const pendientes = dr.archivos || [];
        // Salió de un acuerdo de la junta: queda anotado en la tarea que se revisaba.
        const origen = dr.acuerdoDe && buscar(dr.acuerdoDe);
        if (origen) comentarEn(origen, '🤝 Acuerdo de la junta: ' + nueva.titulo + ' → quedó como la tarea ' + C.folio(nueva) + '.').catch(() => {});
        // Lo que se repite de una a otra al capturar varias seguidas.
        const sigue = { subdireccion: dr.t.subdireccion, gerencia: dr.t.gerencia, fecha_limite: dr.t.fecha_limite, clase: dr.t.clase };
        state.dr = { modo: 'editar', id: nueva.id, tab: 'comentarios', comentarios: [], actividad: null };
        if (!o.otra) pintarDrawer();
        renderTodo();
        destellar(nueva.id);
        if (pendientes.length) await subirEvidencias(pendientes);
        if (o.otra) {
            toast('Tarea ' + C.folio(nueva) + ' creada. Captura la siguiente.', 'ok', { texto: 'Abrirla', fn: () => abrirTarea(nueva.id) });
            state.dr = null;
            nuevaTarea(sigue);
            return;
        }
        toast('Tarea ' + C.folio(nueva) + ' creada.', 'ok');
    }

    /* ---------- Subtareas ---------- */
    function guardarChecklist(items, enfocarNuevo, opts) {
        const o = opts || {};
        const dr = state.dr;
        if (!dr) return;
        if (dr.modo === 'crear') dr.t.checklist = items;
        else {
            const t = buscar(dr.id);
            if (t) t.checklist = items;
            estadoSubtareas('guardando');
            const id = dr.id;
            actualizar(id, { checklist: items }, { bitacora: false, sinPintar: true })
                .then(ok => { if (state.dr && state.dr.id === id) estadoSubtareas(ok ? 'ok' : 'error'); });
        }
        // Al escribir en una subtarea no se repinta: el cursor sigue donde estaba.
        if (o.sinRepintar) pintarCabeceraSubtareas();
        else repintarChecklist(enfocarNuevo);
    }

    /** Qué campo de las subtareas tiene el cursor (para devolverlo tras repintar). */
    function campoEnfocado(cont) {
        let el = document.activeElement;
        if (!el || !cont.contains(el)) return null;
        // El campo de fecha visible es un texto junto al <input type="date"> real.
        if (el.classList.contains('fecha-ddmm-texto') && el.parentElement) el = el.parentElement.querySelector('input[type="date"]') || el;
        const fila = el.closest('[data-ck]');
        return {
            id: el.id || '', ck: fila ? fila.dataset.ck : '', acc: el.dataset ? el.dataset.ckAccion || '' : '',
            fecha: el.type === 'date', pos: typeof el.selectionStart === 'number' ? el.selectionStart : null,
        };
    }
    function volverAlCampo(f) {
        let el = f.id ? $(f.id) : (f.ck && f.acc ? document.querySelector('#seg-ck [data-ck="' + cssEsc(f.ck) + '"] [data-ck-accion="' + f.acc + '"]') : null);
        if (!el) return;
        if (f.fecha && el.parentElement) el = el.parentElement.querySelector('.fecha-ddmm-texto') || el;
        if (document.activeElement === el) return;
        try { el.focus({ preventScroll: true }); } catch (_) { el.focus(); }
        if (typeof el.setSelectionRange === 'function' && el.value != null) {
            const n = f.pos != null && !f.fecha ? Math.min(f.pos, el.value.length) : el.value.length;
            try { el.setSelectionRange(n, n); } catch (_) { /* sin soporte */ }
        }
    }

    /** Cronograma: muestra u oculta los nombres de las barras, sin perder el desplazamiento. */
    function alternarTextosGantt() {
        state.gantt.textos = state.gantt.textos === false;
        guardarPrefs();
        renderTodo();   // pintarVista conserva la fecha que se estaba viendo
        toast(state.gantt.textos ? 'Nombres visibles en el cronograma.' : 'Nombres ocultos: pasa el cursor sobre un bloque para verlo.', 'info');
    }

    /** Desde el plan: lleva a la subtarea en la lista y la ilumina. */
    function irASubtarea(cid) {
        // En la lista compacta, la subtarea elegida se abre para editarla.
        const dr = state.dr;
        if (dr && dr.modo === 'editar' && !(dr.ckEditar || []).includes(cid)) {
            dr.ckEditar = (dr.ckEditar || []).concat(cid);
            repintarChecklist();
            state.ckMovio = true;   // que el repintado no regrese la vista
        }
        const fila = document.querySelector('#seg-ck .seg-ck-lista [data-ck="' + cssEsc(cid) + '"]');
        if (!fila) return;
        if (typeof fila.scrollIntoView === 'function') fila.scrollIntoView({ block: 'center', behavior: 'smooth' });
        fila.classList.add('is-nueva');
        setTimeout(() => fila.classList.remove('is-nueva'), 1800);
        const txt = fila.querySelector('input[data-ck-accion="texto"]');
        if (txt && !txt.disabled) { try { txt.focus({ preventScroll: true }); } catch (_) { /* nada */ } }
    }

    /** El Cronograma con toda la tarea y sus subtareas, de principio a fin. */
    function verCronogramaDe(id) {
        if (!id || !buscar(id)) return;
        flushTextos();
        guardarBorradorSubtarea();
        cerrarDrawer(true);
        state.vista = 'cronograma';
        state.gantt.escala = 'todo';
        state.gantt.foco = id;
        state.gantt.cerradas.delete(id);
        guardarPrefs();
        renderTodo();
        const raiz = $('seg-body');
        if (raiz && typeof raiz.scrollIntoView === 'function') raiz.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }

    /** Encabezado de «Subtareas»: avance y si ya quedó guardado. */
    function htmlCabeceraSubtareas(t) {
        const ck = C.avanceChecklist(t);
        const dr = state.dr || {};
        const est = dr.modo === 'crear'
            ? ((t.checklist || []).length ? '<span class="seg-ck-estado"><i class="fas fa-circle-info"></i>Se guardan al crear la tarea</span>' : '')
            : dr.ckEstado === 'guardando' ? '<span class="seg-ck-estado"><i class="fas fa-circle-notch fa-spin"></i>Guardando…</span>'
            : dr.ckEstado === 'error' ? '<span class="seg-ck-estado is-error"><i class="fas fa-triangle-exclamation"></i>No se guardó: revisa tu conexión</span>'
            : dr.ckEstado === 'ok' ? '<span class="seg-ck-estado is-ok"><i class="fas fa-check"></i>Guardado</span>' : '';
        return '<i class="fas fa-list-check"></i>Subtareas <span class="seg-opc">opcional</span><span class="seg-sec-n">' + (ck.total ? ck.hechos + '/' + ck.total : '') + '</span>' +
            (ck.total ? '<span class="seg-mini-bar"><span style="width:' + ck.pct + '%"></span></span>' : '') + est;
    }
    function pintarCabeceraSubtareas() {
        const t = tareaDelPanel();
        const cont = $('seg-ck');
        const h = cont && cont.parentElement.querySelector('.seg-sec-h');
        if (h && t) h.innerHTML = htmlCabeceraSubtareas(t);
        // El avance del resumen va con las subtareas.
        const res = document.querySelector('#seg-drawer .seg-resumen');
        if (res && t && state.agarre) state.pintarAlSoltar = true;
        else if (res && t) res.outerHTML = htmlResumenTarea(t, puedeEditar());
    }

    /** Abre los datos de la tarea (plegados cuando hay subtareas) y lleva al campo. */
    function verDatosTarea(campo) {
        const dr = state.dr;
        if (!dr) return;
        if (dr.modo === 'editar' && !dr.datos) { flushTextos(); dr.datos = true; pintarDrawer(); }
        const sel = ['responsable', 'subdireccion'].includes(campo) ? '#seg-drawer [data-dr="' + campo + '"]'
            : campo ? '#seg-drawer [data-campo="' + campo + '"]' : '#seg-drawer .seg-datos';
        const el = document.querySelector(sel);
        if (!el) return;
        const visible = (el.closest('.fecha-ddmm') && el.closest('.fecha-ddmm').querySelector('.fecha-ddmm-texto')) || el;
        state.ckMovio = true;
        if (typeof visible.scrollIntoView === 'function') visible.scrollIntoView({ block: 'center', behavior: 'smooth' });
        try { visible.focus({ preventScroll: true }); } catch (_) { /* nada */ }
    }
    function estadoSubtareas(e) {
        if (!state.dr) return;
        state.dr.ckEstado = e;
        pintarCabeceraSubtareas();
    }

    function repintarChecklist(enfocarNuevo) {
        const t = tareaDelPanel();
        const cont = $('seg-ck');
        // Se repinta sin mover la vista: cambiar una fecha abajo no te sube al principio.
        const cuerpo = document.querySelector('#seg-drawer .seg-dr-body');
        const arriba = cuerpo ? cuerpo.scrollTop : 0;
        // Y sin perder el campo en el que se está: al teclear una fecha completa se
        // guarda en ese momento, y el cursor debe seguir ahí (no saltar al inicio).
        const foco = !enfocarNuevo && cont ? campoEnfocado(cont) : null;
        // Lo que se esté escribiendo en «Nueva subtarea» pasa al borrador antes de repintar.
        const input = $('seg-ck-nuevo');
        if (input && state.dr) state.dr.ckBorrador = Object.assign({}, state.dr.ckBorrador, { texto: input.value });
        if (cont && t) cont.innerHTML = htmlChecklist(t, puedeEditar());
        pintarCabeceraSubtareas();
        if (cuerpo) {
            cuerpo.scrollTop = arriba;
            const fijar = () => { if (Math.abs(cuerpo.scrollTop - arriba) > 2 && !state.ckMovio) cuerpo.scrollTop = arriba; };
            state.ckMovio = false;
            (window.requestAnimationFrame || setTimeout)(fijar);
            setTimeout(fijar, 60);
            setTimeout(fijar, 200);
        }
        if (foco) setTimeout(() => volverAlCampo(foco), 0);
        if (enfocarNuevo) {
            const nuevo = $('seg-ck-nuevo');
            if (nuevo) { try { nuevo.focus({ preventScroll: true }); } catch (_) { nuevo.focus(); } }
        }
    }

    /* ---------- Evidencias ---------- */
    /** Sube archivos a la carpeta de la tarea; devuelve sus datos para guardarlos. */
    /* Fotos más ligeras: una foto de teléfono pesa 3 a 6 MB; a 1920 px y en
       JPEG queda en unos cientos de KB y se sigue leyendo bien. Si no se puede
       (o no sale más chica), se sube tal cual. Los PDF no se tocan. */
    async function reducirImagen(f) {
        if (!f || !/^image\/(jpeg|png|webp)$/i.test(f.type || '') || f.size < 500 * 1024) return f;
        if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return f;
        try {
            const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
            const k = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
            const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
            const cv = document.createElement('canvas');
            cv.width = w; cv.height = h;
            const ctx = cv.getContext('2d');
            if (!ctx) return f;
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
            ctx.drawImage(bmp, 0, 0, w, h);
            if (bmp.close) bmp.close();
            const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.82));
            if (!blob || blob.size >= f.size) return f;
            return new File([blob], String(f.name || 'foto').replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg', { type: 'image/jpeg', lastModified: Date.now() });
        } catch (_) { return f; }
    }

    async function subirArchivos(t, files, opts) {
        const o = opts || {};
        const c = await sb();
        if (!t || !c) return [];
        const nuevas = [];
        for (let f of Array.from(files || [])) {
            f = await reducirImagen(f);
            const mal = problemaArchivo(f);
            if (mal) { toast(f.name + ': ' + mal, 'error'); continue; }
            const ext = extArchivo(f);
            const path = t.id + '/' + C.idCorto() + '.' + ext;
            toast('Subiendo ' + f.name + '…', 'info');
            const { error } = await c.storage.from(BUCKET).upload(path, f, { contentType: C.datosArchivo(ext).mime, upsert: false });
            if (error) { toast(f.name + ': ' + (/mime|type/i.test(errTxt(error)) ? 'la base todavía no acepta este tipo de archivo (falta correr db/seguimiento_validacion.sql).' : errTxt(error)), 'error'); continue; }
            nuevas.push(Object.assign({ path, nombre: String(f.name).slice(0, C.LIMITES.nombreArchivo), tipo: ext, tam: f.size, subido_por: usuario().nombre, subido_en: new Date().toISOString() },
                o.entrega ? { entrega: true } : {}));
        }
        return nuevas;
    }

    async function subirEvidencias(files) {
        const dr = state.dr;
        if (!dr || dr.modo !== 'editar' || !puedeEditar()) return;
        const t = buscar(dr.id);
        const c = await sb();
        if (!t || !c) return;
        const validos = await filtrarArchivos(files, {
            existentes: (t.evidencias || []).map(e => ({ nombre: e.nombre, tam: e.tam })), max: C.LIMITES.evidenciasPorTarea, donde: 'La tarea',
        });
        if (!validos.length) return;
        const nuevas = await subirArchivos(t, validos);
        if (!nuevas.length) return;
        const fresca = buscar(t.id) || t;
        const ok = await actualizar(t.id, { evidencias: (fresca.evidencias || []).concat(nuevas) }, { bitacora: false });
        if (!ok) { c.storage.from(BUCKET).remove(nuevas.map(n => n.path)).catch(() => {}); return; }
        bitacora(t.id, 'evidencia', { nombres: nuevas.map(n => n.nombre) });
        toast(nuevas.length === 1 ? 'Evidencia adjuntada.' : nuevas.length + ' evidencias adjuntadas.', 'ok');
        pintarDrawerSi(t.id, true);
    }

    async function abrirEvidencia(i) {
        const t = tareaDelPanel();
        const ev = t && (t.evidencias || [])[i];
        if (ev) abrirArchivo(ev, t.evidencias);
    }

    /* Vista previa (js/seguimiento-visor.js): foto, PDF, Word y Excel se ven
       aquí mismo; descargar es aparte y sólo si se pide. */
    let visor = null;
    function obtenerVisor() {
        if (!visor && window.SeguimientoVisor) {
            visor = window.SeguimientoVisor.crear({
                C, tamTxt,
                cuando: a => (a.subido_en ? C.fechaCorta(C.aISO(new Date(a.subido_en))) : ''),
                bajar: async a => {
                    const c = await sb();
                    const { data, error } = await c.storage.from(BUCKET).download(a.path);
                    if (error || !data) throw error || new Error('Sin archivo');
                    return data;
                },
                descargar: descargarArchivo,
            });
        }
        return visor;
    }

    /** Baja el archivo con su nombre. */
    async function descargarArchivo(a) {
        if (!a || !a.path) return;
        const c = await sb();
        const { data, error } = await c.storage.from(BUCKET).createSignedUrl(a.path, 600, { download: a.nombre || true });
        if (error || !data) { toast('No se pudo descargar el archivo: ' + errTxt(error), 'error'); return; }
        const enlace = document.createElement('a');
        enlace.href = data.signedUrl;
        enlace.download = a.nombre || '';
        enlace.rel = 'noopener';
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
    }

    /* La foto en chiquito de cada evidencia. El enlace firmado dura una hora y se
       guarda, para no pedirlo cada vez que se vuelve a pintar el panel. */
    const miniaturas = new Map();
    const conMiniatura = tipo => tipo === 'jpg' || tipo === 'png';
    const miniVigente = path => { const m = miniaturas.get(path); return m && m.vence > Date.now() ? m.url : ''; };
    function htmlMini(a) {
        const url = conMiniatura(a.tipo) ? miniVigente(a.path) : '';
        return '<span class="seg-evid-mini"' + (conMiniatura(a.tipo) && !url ? ' data-mini="' + esc(a.path) + '"' : '') + '>' + iconoArch(a.tipo) +
            (url ? '<img src="' + esc(url) + '" alt="" loading="lazy">' : '') + '</span>';
    }
    async function pintarMiniaturas() {
        const faltan = Array.from(document.querySelectorAll('#seg-evid [data-mini]')).map(x => x.dataset.mini);
        if (!faltan.length) return;
        try {
            const c = await sb();
            const cubo = c.storage.from(BUCKET);
            if (typeof cubo.createSignedUrls !== 'function') return;
            const { data } = await cubo.createSignedUrls(faltan, 3600);
            (data || []).forEach(x => { if (x && x.signedUrl && x.path) miniaturas.set(x.path, { url: x.signedUrl, vence: Date.now() + 50 * 60000 }); });
            document.querySelectorAll('#seg-evid [data-mini]').forEach(el => {
                const url = miniVigente(el.dataset.mini);
                if (!url) return;
                el.removeAttribute('data-mini');
                const img = document.createElement('img');
                img.alt = ''; img.src = url;
                img.onerror = () => img.remove();   // se queda el ícono
                el.appendChild(img);
            });
        } catch (_) { /* sin miniatura se queda el ícono */ }
    }

    // Sin el visor: PDF e imágenes en otra pestaña; Word y Excel se descargan con su nombre.
    const abreEnPestana = tipo => ['pdf', 'jpg', 'png'].includes(tipo);

    /** lista: los archivos entre los que se puede pasar con ← →. */
    async function abrirArchivo(a, lista) {
        if (!a || !a.path) return;
        if (obtenerVisor()) {
            asegurarPortal();
            const todos = (Array.isArray(lista) ? lista : [a]).filter(x => x && x.path);
            visor.abrir(todos, Math.max(0, todos.indexOf(a)));
            return;
        }
        const ver = abreEnPestana(a.tipo);
        // La ventana se abre en el clic: si se abre después del await, el
        // navegador la bloquea.
        const w = ver ? window.open('', '_blank') : null;
        const c = await sb();
        const { data, error } = await c.storage.from(BUCKET).createSignedUrl(a.path, 600, ver ? undefined : { download: a.nombre || true });
        if (error || !data) { if (w) w.close(); toast('No se pudo abrir el archivo: ' + errTxt(error), 'error'); return; }
        if (ver) {
            if (w) { w.opener = null; w.location.href = data.signedUrl; } else window.location.assign(data.signedUrl);
            return;
        }
        const enlace = document.createElement('a');
        enlace.href = data.signedUrl;
        enlace.download = a.nombre || '';
        enlace.rel = 'noopener';
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
    }

    async function borrarEvidencia(i) {
        const t = tareaDelPanel();
        const ev = t && (t.evidencias || [])[i];
        if (!ev) return;
        const quitar = await confirmar({
            tono: 'peligro', icono: 'file-circle-minus', iconoAceptar: 'trash-can',
            titulo: '¿Quitar esta evidencia?',
            texto: '<span class="seg-confirm-archivo"><i class="fas fa-file"></i>' + esc(ev.nombre) + '</span>',
            nota: 'El archivo se borra del almacenamiento. Queda anotado en la bitácora.',
            aceptar: 'Quitar evidencia',
        });
        if (quitar !== 'si') return;
        const resto = t.evidencias.filter((_, k) => k !== i);
        const ok = await actualizar(t.id, { evidencias: resto }, { bitacora: false });
        if (!ok) return;
        sb().then(c => c.storage.from(BUCKET).remove([ev.path])).catch(() => {});
        bitacora(t.id, 'evidencia_borrada', { nombre: ev.nombre });
        pintarDrawerSi(t.id, true);
    }

    function duplicar(id) {
        const t = buscar(id);
        if (!t) return;
        nuevaTarea({
            titulo: t.titulo + ' (copia)', descripcion: t.descripcion || '', tipo: t.tipo, subdireccion: t.subdireccion, clase: C.claseDe(t),
            gerencia: t.gerencia || '', prioridad: t.prioridad, responsable: t.responsable || '', responsable_num: t.responsable_num || null, responsable_nombre: t.responsable_nombre || null,
            corresponsables: otrosDe(t).map(x => Object.assign({}, x)), responsable_nota: t.responsable_nota || null, responsable_email: t.responsable_email || null,
            responsable_tel: t.responsable_tel || '', fecha_inicio: t.fecha_inicio, fecha_limite: t.fecha_limite,
            recurrencia: t.recurrencia, aviso_dias: t.aviso_dias, referencia: t.referencia || '', etiquetas: (t.etiquetas || []).slice(),
            checklist: (t.checklist || []).map(i => Object.assign({ id: C.idCorto(), texto: i.texto, hecho: false },
                i.fecha_inicio ? { fecha_inicio: i.fecha_inicio } : {}, i.fecha ? { fecha: i.fecha } : {}, Array.isArray(i.resp) && i.resp.length ? { resp: i.resp.slice() } : {})),
        });
    }

    /* ==========================================================================
       Acceso (admin)
       ========================================================================== */
    function usuarioAEmail(u) {
        const s = String(u || '').trim().toLowerCase();
        if (!s) return '';
        if (s.includes('@')) return s;
        return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '.') + '@aifa.operaciones';
    }

    /* ==========================================================================
       Historial (db/seguimiento_auditoria.sql): la huella que deja la base de
       cada alta, cambio y eliminación de tareas. Sólo lo ve un admin.
       ========================================================================== */
    const HIST_PAG = 150;
    const HIST_ACCION = {
        alta: { verbo: 'dio de alta', ico: 'circle-plus', nombre: 'Altas' },
        cambio: { verbo: 'modificó', ico: 'pen', nombre: 'Cambios' },
        eliminacion: { verbo: 'eliminó', ico: 'trash-can', nombre: 'Eliminadas' },
    };
    const HIST_CAMPO = Object.assign({}, CAMPO_NOMBRE, {
        descripcion: 'Descripción', referencia: 'Referencia', etiquetas: 'Etiquetas', checklist: 'Subtareas', evidencias: 'Evidencias',
        responsable_tel: 'WhatsApp del responsable', responsable_num: 'No. de empleado del responsable', responsable_nombre: 'Quién ocupa el cargo',
        responsable_nota: 'Nota para el responsable', corresponsables: 'Otros responsables', aviso_dias: 'Avisar antes (días)',
        ultimo_recordatorio: 'Recordatorio por WhatsApp', completada_en: 'Cerrada el', entregada_en: 'Entregada el', entregada_por: 'Entregada por',
        validada_en: 'Validada el', validada_por: 'Validada por', incompleta_nota: 'Qué falta', incompleta_por: 'Incompleta según', incompleta_en: 'Incompleta desde',
        detenida_motivo: 'Qué la detiene', detenida_por: 'Detenida por', detenida_en: 'Detenida desde', limite_original: 'Fecha límite original', limite_movida: 'Veces que se recorrió la fecha', prorroga: 'Solicitud de más tiempo', siguiente_id: 'Siguiente ocurrencia', tarea_origen: 'Tarea de origen',
        creado_por: 'Creada por', creado_por_email: 'Correo de quien la creó', folio: 'Folio',
    });

    /** El folio de un renglón del Historial: el que guardó la base o el de su tarea. */
    const folioHist = r => r.folio_clave || C.folio(buscar(r.tarea_id) || r.foto || { folio: r.folio });

    function abrirHistorial() {
        if (!esAdmin()) return;
        const m = $('seg-modal');
        m.hidden = false;
        state.hist = { filtro: 'todo', q: '', filas: [], hayMas: false, abiertos: new Set(), error: null, sinTabla: false, cargando: true };
        m.innerHTML = '<div class="seg-modal-box seg-hist-box" role="dialog" aria-modal="true" aria-labelledby="seg-hist-t">' +
            '<div class="seg-modal-head"><i class="fas fa-clock-rotate-left" style="color:var(--seg-accent)"></i><h3 id="seg-hist-t">Historial de tareas</h3>' +
            '<button type="button" class="seg-icon-btn" data-m="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<div class="seg-modal-body">' +
              '<p class="seg-hist-intro"><i class="fas fa-shield-halved"></i>Quién dio de alta, modificó o eliminó cada tarea, y cuándo. Lo registra la base de datos: nadie lo puede editar ni borrar, y lo eliminado conserva cómo estaba.</p>' +
              '<div class="seg-hist-barra"><div class="seg-q-seg" role="group" aria-label="Qué mostrar" id="seg-hist-filtros"></div>' +
                '<label class="seg-hist-buscar"><i class="fas fa-magnifying-glass"></i><input id="seg-hist-q" type="search" placeholder="Folio, tarea o persona…" autocomplete="off" aria-label="Buscar en el historial"></label></div>' +
              '<div id="seg-hist-lista"><div class="seg-skel"></div></div>' +
            '</div></div>';
        cargarHistorial();
        setTimeout(() => $('seg-hist-q')?.focus(), 50);
    }

    async function cargarHistorial(mas) {
        const h = state.hist;
        if (!h) return;
        h.cargando = true;
        if (!mas) { h.filas = []; pintarHistorial(); }
        const c = await sb();
        const desde = mas ? h.filas.length : 0;
        let q = c.from('seguimiento_auditoria').select('*');
        if (h.filtro !== 'todo') q = q.eq('accion', h.filtro);
        const { data, error } = await q.order('creado_en', { ascending: false }).range(desde, desde + HIST_PAG - 1);
        if (state.hist !== h) return;
        h.cargando = false;
        if (error) {
            h.error = errTxt(error);
            h.sinTabla = /42P01|PGRST205|does not exist|Could not find the table/i.test(h.error + ' ' + String(error.code || ''));
        } else {
            h.error = null;
            h.filas = (mas ? h.filas : []).concat(data || []);
            h.hayMas = (data || []).length === HIST_PAG;
        }
        pintarHistorial();
    }

    /** Lo que cambió en las subtareas, en palabras. */
    function difSubtareas(de, a) {
        const antes = new Map((Array.isArray(de) ? de : []).filter(Boolean).map(i => [i.id, i]));
        const ahora = Array.isArray(a) ? a.filter(Boolean) : [];
        const ids = new Set(ahora.map(i => i.id));
        const q = t => '«' + recortar(t, 40) + '»';
        const out = [];
        ahora.forEach(i => {
            const x = antes.get(i.id);
            if (!x) { out.push('agregó ' + q(i.texto)); return; }
            if (!x.hecho && i.hecho) out.push('palomeó ' + q(i.texto));
            else if (x.hecho && !i.hecho) out.push('desmarcó ' + q(i.texto));
            if (x.texto !== i.texto) out.push('renombró ' + q(x.texto) + ' a ' + q(i.texto));
            if ((x.fecha || '') !== (i.fecha || '') || (x.fecha_inicio || '') !== (i.fecha_inicio || '')) out.push('cambió las fechas de ' + q(i.texto));
            if ((x.obs || '') !== (i.obs || '')) out.push('anotó en ' + q(i.texto));
            const ra = (x.resp || []).join(', '), rb = (i.resp || []).join(', ');
            if (ra !== rb) out.push(rb ? 'asignó ' + q(i.texto) + ' a ' + rb : 'dejó sin asignar ' + q(i.texto));
            const na = (x.archivos || []).length, nb = (i.archivos || []).length;
            if (na !== nb) out.push((nb > na ? 'adjuntó ' : 'quitó ') + plural(Math.abs(nb - na), 'archivo', 'archivos') + ' en ' + q(i.texto));
        });
        antes.forEach(x => { if (!ids.has(x.id)) out.push('quitó ' + q(x.texto)); });
        return out.length ? out : ['cambió el orden'];
    }

    function valorHist(k, v) {
        if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '—';
        if (k === 'evidencias') return plural(v.length, 'archivo', 'archivos');
        if (k === 'corresponsables') return C.corresponsablesDe({ corresponsables: v }).map(x => x.responsable).join(', ') || '—';
        if (k === 'etiquetas') return Array.isArray(v) ? v.join(', ') : String(v);
        if (k === 'siguiente_id' || k === 'tarea_origen') return 'registrada';
        if (/_en$/.test(k) || k === 'ultimo_recordatorio') {
            const d = new Date(v);
            return isNaN(d) ? String(v) : d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
        }
        if (k === 'prorroga') return ({ pendiente: 'pendiente', aprobada: 'aprobada', rechazada: 'no aprobada', retirada: 'retirada', resuelta: 'resuelta' }[v.estado] || '—') + (v.fecha ? ', hasta el ' + C.fechaCorta(v.quedo || v.fecha) : '');
        if (k === 'limite_original') return C.fechaCorta(v);
        if (typeof v === 'object') return recortar(JSON.stringify(v), 80);
        if (k === 'descripcion' || k === 'responsable_nota') return '«' + recortar(v, 90) + '»';
        return C.etiquetaValor(k, v);
    }

    function htmlCambiosHist(cambios) {
        const ks = Object.keys(cambios || {}).filter(k => k.charAt(0) !== '_');
        if (!ks.length) return '';
        return '<ul class="seg-hist-cambios">' + ks.map(k => {
            const c = cambios[k] || {};
            let txt;
            if (k === 'checklist') txt = difSubtareas(c.de, c.a).map(esc).join('; ');
            else if (k === 'evidencias') {
                const nom = l => (Array.isArray(l) ? l : []).map(x => x && (x.nombre || x.path)).filter(Boolean);
                const de = nom(c.de), a = nom(c.a);
                const mas = a.filter(x => !de.includes(x)), menos = de.filter(x => !a.includes(x));
                txt = [mas.length ? 'subió ' + mas.map(x => '«' + esc(x) + '»').join(', ') : '', menos.length ? 'quitó ' + menos.map(x => '«' + esc(x) + '»').join(', ') : '']
                    .filter(Boolean).join('; ') || esc(valorHist(k, c.de)) + ' → ' + esc(valorHist(k, c.a));
            } else txt = '<span class="seg-hist-de">' + esc(valorHist(k, c.de)) + '</span><i class="fas fa-arrow-right-long"></i><span class="seg-hist-a">' + esc(valorHist(k, c.a)) + '</span>';
            return '<li><b>' + esc(HIST_CAMPO[k] || k) + '</b>' + txt + '</li>';
        }).join('') + '</ul>';
    }

    /** Cómo estaba una tarea eliminada. */
    function htmlFotoHist(f) {
        if (!f) return '';
        const sd = C.SUBDIR[f.subdireccion];
        const subs = Array.isArray(f.checklist) ? f.checklist : [];
        const resp = [f.responsable].concat(C.corresponsablesDe(f).map(x => x.responsable)).filter(Boolean).join(', ');
        const dato = (lbl, v) => (v ? '<div><span>' + lbl + '</span><b>' + esc(v) + '</b></div>' : '');
        return '<div class="seg-hist-foto">' +
            dato('Subdirección', sd ? sd.nombre : f.subdireccion) + dato('Gerencia', f.gerencia) + dato('Responsable', resp) +
            dato('Estatus', (C.EST[f.estatus] || {}).nombre || f.estatus) + dato('Prioridad', (C.PRIO[f.prioridad] || {}).nombre || f.prioridad) +
            dato('Inicio', f.fecha_inicio ? C.fechaLarga(f.fecha_inicio) : '') + dato('Fecha límite', f.fecha_limite ? C.fechaLarga(f.fecha_limite) : '') +
            dato('Referencia', f.referencia) +
            dato('Subtareas', subs.length ? subs.length + ' (' + subs.filter(i => i && i.hecho).length + ' hechas): ' + subs.map(i => i && i.texto).filter(Boolean).join(' · ') : '') +
            dato('Evidencias', (f.evidencias || []).length ? (f.evidencias || []).map(x => x && x.nombre).filter(Boolean).join(', ') : '') +
            dato('Creada', [f.creado_por, f.creado_en ? new Date(f.creado_en).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : ''].filter(Boolean).join(' · ')) +
            (f.descripcion ? '<p>' + esc(recortar(f.descripcion, 400)) + '</p>' : '') +
            '</div>';
    }

    function pintarHistorial() {
        const h = state.hist;
        const cont = $('seg-hist-lista');
        if (!h || !cont) return;
        const fil = $('seg-hist-filtros');
        if (fil) {
            fil.innerHTML = [['todo', 'Todo', 'list']].concat(Object.keys(HIST_ACCION).map(k => [k, HIST_ACCION[k].nombre, HIST_ACCION[k].ico]))
                .map(([k, n, ico]) => '<button type="button" class="seg-qchip' + (h.filtro === k ? ' is-on' : '') + '" data-hist-f="' + k + '" aria-pressed="' + (h.filtro === k) + '"><i class="fas fa-' + ico + '"></i>' + n + '</button>').join('');
        }
        if (h.sinTabla) {
            cont.innerHTML = '<div class="seg-acc-aviso"><i class="fas fa-database"></i><div><b>Falta un paso en la base.</b> Corre <code>db/seguimiento_auditoria.sql</code> en Supabase (SQL Editor → Run). ' +
                'Desde ese momento queda la huella de cada alta, cambio y eliminación; las tareas que ya existen quedan registradas con su alta.</div></div>';
            return;
        }
        if (h.error) { cont.innerHTML = '<div class="seg-vacio-mini">No se pudo leer el historial: ' + esc(h.error) + '</div>'; return; }
        if (h.cargando && !h.filas.length) { cont.innerHTML = '<div class="seg-skel"></div>'; return; }
        const q = C.normalizar(h.q);
        const lista = h.filas.filter(r => !q || q.split(/\s+/).every(p => C.normalizar([folioHist(r), C.folio(r.folio), r.titulo, r.usuario_nombre, r.usuario_email].join(' ')).includes(p)));
        if (!lista.length) {
            cont.innerHTML = '<div class="seg-vacio-mini">' + (h.filas.length ? 'Nada coincide con «' + esc(h.q) + '» en lo cargado.' : 'Todavía no hay movimientos.') + '</div>' +
                (h.hayMas ? '<button type="button" class="seg-btn seg-btn-sm seg-hist-mas" data-hist-mas>Cargar más antiguos</button>' : '');
            return;
        }
        const hoyIso = hoy();
        const diaDe = r => { const d = new Date(r.creado_en); return isNaN(d) ? '' : C.aISO(d); };
        const titDia = iso => (iso === hoyIso ? 'Hoy' : iso === C.sumarDias(hoyIso, -1) ? 'Ayer' : C.fechaLarga(iso));
        let previo = null;
        cont.innerHTML = lista.map(r => {
            const a = HIST_ACCION[r.accion] || HIST_ACCION.cambio;
            const dia = diaDe(r);
            const cab = dia !== previo ? '<div class="seg-hist-dia">' + esc(titDia(dia)) + '</div>' : '';
            previo = dia;
            const quien = r.usuario_nombre || (r.usuario_email ? r.usuario_email.split('@')[0] : 'Alguien');
            const sd = C.SUBDIR[r.subdireccion];
            const hora = new Date(r.creado_en).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
            const abierto = h.abiertos.has(String(r.id));
            const existe = Boolean(buscar(r.tarea_id));
            return cab + '<div class="seg-hist-item is-' + esc(r.accion) + '">' +
                '<span class="seg-hist-ico"><i class="fas fa-' + a.ico + '"></i></span>' +
                '<div class="seg-hist-txt">' +
                  '<div class="seg-hist-linea"><b>' + esc(quien) + '</b> ' + a.verbo + ' ' +
                    '<span class="seg-hist-tarea">' + esc(folioHist(r)) + ' · ' + esc(r.titulo || '') + '</span></div>' +
                  (r.accion === 'cambio' ? htmlCambiosHist(r.cambios) : '') +
                  (r.cambios && r.cambios._nota ? '<div class="seg-hist-nota">' + esc(r.cambios._nota) + '</div>' : '') +
                  (r.accion === 'eliminacion' && abierto ? htmlFotoHist(r.foto) : '') +
                  '<small>' + esc(hora) + (r.usuario_email ? ' · ' + esc(r.usuario_email) : '') + (sd ? ' · ' + esc(sd.corto) : '') + '</small>' +
                '</div>' +
                (r.accion === 'eliminacion' && r.foto
                    ? '<button type="button" class="seg-btn seg-btn-sm" data-hist-ver="' + esc(r.id) + '" aria-expanded="' + abierto + '"><i class="fas fa-' + (abierto ? 'chevron-up' : 'eye') + '"></i>' + (abierto ? 'Ocultar' : 'Cómo estaba') + '</button>'
                    : existe ? '<button type="button" class="seg-btn seg-btn-sm" data-hist-abrir="' + esc(r.tarea_id) + '"><i class="fas fa-up-right-from-square"></i>Abrir</button>' : '') +
                '</div>';
        }).join('') +
            (h.hayMas ? '<button type="button" class="seg-btn seg-btn-sm seg-hist-mas" data-hist-mas' + (h.cargando ? ' disabled' : '') + '>' + (h.cargando ? 'Cargando…' : 'Cargar más antiguos') + '</button>' : '');
    }

    function abrirAcceso() {
        if (!esAdmin()) return;
        const m = $('seg-modal');
        m.hidden = false;
        Object.assign(state.acceso, { areaTocada: false, cuentas: null, q: '', sugLista: [], sugIdx: -1 });
        cargarCuentas();
        m.innerHTML = '<div class="seg-modal-box seg-acc-box" role="dialog" aria-modal="true" aria-labelledby="seg-acc-t">' +
            '<div class="seg-modal-head"><i class="fas fa-user-lock" style="color:var(--seg-accent)"></i><h3 id="seg-acc-t">Quién puede ver Seguimiento</h3>' +
            '<button type="button" class="seg-icon-btn" data-m="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<div class="seg-modal-body"><p style="color:var(--seg-muted);font-size:.86rem;margin:0 0 10px">Sólo estas cuentas ven el módulo, y cada una sólo las tareas de <b>su área</b>. ' +
            'A las demás no les aparece en el menú y la base tampoco les entrega los datos.</p>' +
            '<div id="seg-acc-lista"><div class="seg-skel"></div></div>' +
            '<div class="seg-acc-add"><label class="seg-acc-buscar"><i class="fas fa-magnifying-glass"></i><input id="seg-acc-user" placeholder="Buscar persona o usuario…" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="seg-acc-sugs" aria-expanded="false"></label>' +
            '<input id="seg-acc-nombre" placeholder="Nombre" autocomplete="off">' +
            '<select id="seg-acc-area" aria-label="Área">' + opcionesArea('', '') + '</select>' +
            '<select id="seg-acc-rol" aria-label="Rol"><option value="editor">Editor</option><option value="admin">Admin</option><option value="lector">Lector</option></select>' +
            '<button type="button" class="seg-btn seg-btn-primary" data-m="agregar"><i class="fas fa-plus"></i>Agregar</button></div>' +
            '<div class="seg-acc-sugs" id="seg-acc-sugs" role="listbox" aria-label="Cuentas de la plataforma" hidden></div>' +
            '<div class="seg-acc-hint" id="seg-acc-hint" hidden></div>' +
            '<div class="seg-acc-ayuda">' +
              '<div><b>Área</b> · <b>Toda la Dirección</b>: ve todo (Director y su equipo) · <b>Subdirección (toda)</b>: el subdirector ve y trabaja todo lo de su subdirección · ' +
              '<b>Una gerencia</b>: el gerente ve y trabaja lo de su gerencia y lo que es de toda su subdirección; nada de las otras gerencias.</div>' +
              '<div><b>Rol</b> · <b>Admin</b>: ve todo y administra este acceso · <b>Editor</b>: crea y edita · <b>Lector</b>: consulta y comenta. Es el mismo usuario con el que entra a la plataforma.</div>' +
              '<div><b>Valida</b> · Lo que se entrega como hecho queda <b>Por validar</b> hasta que alguien que valida lo revisa: el <b>Director</b> (admin) siempre, y los <b>editores</b> con esta casilla, ' +
              'sólo lo de su área. Validar lo da por terminado; regresarlo lo devuelve con observaciones.</div>' +
            '</div></div></div>';
        cargarAcceso();
        setTimeout(() => $('seg-acc-user')?.focus(), 50);
    }

    /** Opciones del área: Toda la Dirección, cada subdirección completa y sus gerencias. */
    function opcionesArea(sd, ger) {
        const actual = sd ? sd + '|' + (ger || '') : '';
        const op = (valor, texto) => '<option value="' + esc(valor) + '"' + (valor === actual ? ' selected' : '') + '>' + esc(texto) + '</option>';
        return op('', 'Toda la Dirección') + C.SUBDIRECCIONES.map(s => {
            const gerencias = s.gerencias.slice();
            if (s.clave === sd && ger && !gerencias.includes(ger)) gerencias.push(ger);
            return '<optgroup label="' + esc(s.nombre) + '">' + op(s.clave + '|', s.corto + ' · toda la subdirección') +
                gerencias.map(g => op(s.clave + '|' + g, g)).join('') + '</optgroup>';
        }).join('');
    }
    const leerArea = v => {
        const [sd, ...resto] = String(v || '').split('|');
        return { subdireccion: sd || null, gerencia: (sd && resto.join('|').trim()) || null };
    };
    const textoArea = a => C.nombreAlcanceArea(C.alcanceDeAcceso({ rol: 'editor', subdireccion: a.subdireccion, gerencia: a.gerencia }));

    /** Colaboradores (agenda_2026), para sugerir el área de cada cuenta. */
    async function cargarDirectorio() {
        if (state.directorio) return state.directorio;
        try {
            const c = await sb();
            const { data, error } = await c.from('agenda_2026').select('*').limit(3000);
            if (error) throw error;
            state.directorio = data || [];
        } catch (e) {
            console.info('[Seguimiento] Sin Colaboradores para sugerir áreas:', errTxt(e));
            state.directorio = [];
        }
        return state.directorio;
    }
    function sugerenciaArea(cuenta) {
        const col = C.colaboradorDeCuenta(cuenta, state.directorio || []);
        const a = col && C.areaDeColaborador(col);
        return a && a.subdireccion ? a : null;
    }

    async function cargarAcceso() {
        const c = await sb();
        const [{ data, error }, , est, pend] = await Promise.all([
            c.from('seguimiento_acceso').select('*').order('creado_en'), cargarDirectorio(),
            // Estado de cada cuenta en la plataforma (db/seguimiento_acceso_bajas.sql).
            Promise.resolve(c.rpc('seguimiento_acceso_estado')).catch(e => ({ error: e })),
            // Quién tiene el módulo marcado en Usuarios pero no está aquí (db/seguimiento_acceso_alta.sql).
            Promise.resolve(c.rpc('seguimiento_pendientes_acceso')).catch(e => ({ error: e })),
        ]);
        const pendientes = pend && !pend.error && Array.isArray(pend.data) ? pend.data : [];
        const cont = $('seg-acc-lista');
        if (!cont) return;
        if (error) { cont.innerHTML = '<div class="seg-vacio-mini">No se pudo leer: ' + esc(errTxt(error)) + '</div>'; return; }
        const conEstado = Boolean(est && !est.error && Array.isArray(est.data));
        const estadoDe = new Map(conEstado ? est.data.map(x => [String(x.email || '').toLowerCase(), x.estado]) : []);
        // Las cuentas dadas de baja en Administración de usuarios ya no se listan.
        const yoEmail = usuario().email;
        const bajas = (data || []).filter(a => estadoDe.get(a.email) === 'baja' && a.email !== yoEmail);
        const filas = (data || []).filter(a => !bajas.includes(a));
        const conArea = !filas.length || filas.some(a => 'subdireccion' in a);
        // Casilla «Valida»: con db/seguimiento_validadores.sql existe la columna.
        const conValidadores = filas.some(a => 'puede_validar' in a);
        const yo = usuario().email;
        const sugerencias = [];
        const filasHtml = filas.map(a => {
            const esYo = a.email === yo;
            const admin = a.rol === 'admin';
            const sug = conArea && !admin && !a.subdireccion ? sugerenciaArea(a) : null;
            if (sug) sugerencias.push({ email: a.email, nombre: a.nombre || a.email.split('@')[0], sug });
            const area = !conArea
                ? '<select disabled aria-label="Área"' + tip('Falta preparar la base', 'Corre db/seguimiento_alcance_por_area.sql en Supabase para asignar áreas.', { ico: 'database' }) + '><option>Toda la Dirección</option></select>'
                : admin
                    ? '<select disabled aria-label="Área"' + tip('Admin ve todo', 'Un admin ve y administra toda la Dirección, sin importar su área.', { ico: 'user-shield' }) + '><option>Toda la Dirección</option></select>'
                    : '<select data-acc-area="' + esc(a.email) + '" aria-label="Área de ' + esc(a.nombre || a.email) + '">' + opcionesArea(a.subdireccion, a.gerencia) + '</select>';
            return '<div class="seg-acc-row">' + avatar(a.nombre || a.email) +
                '<div style="min-width:0"><b>' + esc(a.nombre || a.email.split('@')[0]) + (esYo ? ' <span class="seg-tag is-label"' + tip('Esta es tu cuenta', 'No puedes quitarte el acceso ni cambiar tu rol.') + '>Tú</span>' : '') +
                  (estadoDe.get(a.email) === 'sin_cuenta' ? ' <span class="seg-tag is-label seg-acc-sincuenta"' + tip('Sin cuenta en la plataforma', 'Este correo no tiene usuario: no podrá entrar hasta que se le dé de alta en Administración de usuarios.', { ico: 'circle-question' }) + '>Sin cuenta</span>' : '') +
                  '</b><small>' + esc(a.email) + '</small>' +
                selectSuplente(a, filas) +
                (sug ?'<span class="seg-acc-sug"><i class="fas fa-wand-magic-sparkles"></i>Según Colaboradores: <b>' + esc(textoArea(sug)) + '</b> · ' + esc(sug.motivo) +
                    '<button type="button" class="seg-link" data-acc-aplicar="' + esc(a.email) + '" data-sd="' + esc(sug.subdireccion) + '" data-ger="' + esc(sug.gerencia || '') + '">Asignar</button></span>' : '') +
                '</div>' + area +
                '<select data-acc-rol="' + esc(a.email) + '"' + (esYo ? ' disabled' : '') + ' aria-label="Rol">' +
                ['admin', 'editor', 'lector'].map(r => '<option value="' + r + '"' + (a.rol === r ? ' selected' : '') + '>' + r.charAt(0).toUpperCase() + r.slice(1) + '</option>').join('') + '</select>' +
                casillaValida(a, conValidadores) +
                (esYo ? '<span></span>' : '<button type="button" class="seg-icon-btn" data-acc-quitar="' + esc(a.email) + '"' + tip('Quitar acceso', 'Deja de ver el módulo en cuanto vuelva a entrar.') + ' aria-label="Quitar acceso"><i class="fas fa-user-minus"></i></button>') +
                '</div>';
        }).join('');
        state.acceso = Object.assign(state.acceso, { filas, conArea, sugerencias, conValidadores, bajas, pendientes });
        const add = $('seg-acc-area');
        if (add) add.disabled = !conArea;
        cont.innerHTML =
            (pendientes.length ? '<div class="seg-acc-bar is-pend"><i class="fas fa-user-clock"></i><span><b>' +
                plural(pendientes.length, 'persona tiene', 'personas tienen') + ' Seguimiento marcado en Usuarios pero no está aquí</b>: entran y no ven nada. Toca su nombre para darle acceso: ' +
                pendientes.map((p, i) => '<button type="button" class="seg-chip-pend" data-acc-pend="' + i + '">' + esc(p.nombre || String(p.email).split('@')[0]) + '</button>').join(' ') +
                '</span></div>' : '') +
            (conArea ? '' : '<div class="seg-acc-aviso"><i class="fas fa-database"></i><div><b>Falta un paso en la base para separar por áreas.</b> Corre <code>db/seguimiento_alcance_por_area.sql</code> en Supabase (SQL Editor → Run). Mientras tanto, todos ven toda la Dirección.</div></div>') +
            (bajas.length ? '<div class="seg-acc-bar is-bajas"><i class="fas fa-user-slash"></i><span>' + plural(bajas.length, 'cuenta dada de baja ya no se muestra', 'cuentas dadas de baja ya no se muestran') +
                ': ' + esc(bajas.map(a => a.nombre || a.email.split('@')[0]).join(', ')) + '. Ya no entran a la plataforma.</span>' +
                '<button type="button" class="seg-btn seg-btn-sm" data-m="limpiar-bajas"' + tip('Quitarles el acceso', 'Las borra de esta lista también en la base. Si alguna se reactiva, se le vuelve a dar acceso.', { ico: 'user-minus' }) + '><i class="fas fa-user-minus"></i>Quitarles el acceso</button></div>' : '') +
            (conEstado || !filas.length ? '' : '<div class="seg-acc-aviso"><i class="fas fa-user-slash"></i><div><b>Para ocultar aquí a quien se dio de baja</b> en Administración de usuarios, corre <code>db/seguimiento_acceso_bajas.sql</code> en Supabase (SQL Editor → Run).</div></div>') +
            (conValidadores || !filas.length ? '' : '<div class="seg-acc-aviso"><i class="fas fa-stamp"></i><div><b>Para que alguien más valide las tareas</b> (además del Director), corre <code>db/seguimiento_validadores.sql</code> en Supabase (SQL Editor → Run). Después aparece la casilla «Valida» en cada cuenta.</div></div>') +
            (sugerencias.length ? '<div class="seg-acc-bar"><i class="fas fa-wand-magic-sparkles"></i><span>' + plural(sugerencias.length, 'cuenta sin área tiene', 'cuentas sin área tienen') + ' su área en Colaboradores.</span>' +
                '<button type="button" class="seg-btn seg-btn-sm" data-m="completar"><i class="fas fa-check-double"></i>Asignar ' + (sugerencias.length === 1 ? 'la sugerida' : 'las ' + sugerencias.length) + '</button></div>' : '') +
            (filasHtml || '<div class="seg-vacio-mini">Nadie todavía.</div>');
    }

    /* Suplente fijo (db/seguimiento_suplentes.sql): quién valida en lugar de esta cuenta los pasos
       de la cadena que le tocan. Sólo para Editores (el paso de la Dirección es de los Admin); el
       suplente es otra cuenta Admin o Editor. Sin la columna, no se muestra. */
    function selectSuplente(a, filas) {
        if (!('suplente_email' in a) || a.rol !== 'editor') return '';
        const actual = String(a.suplente_email || '').toLowerCase();
        const nombre = x => x.nombre || x.email.split('@')[0];
        const otras = filas.filter(x => x.email !== a.email && (x.rol === 'admin' || x.rol === 'editor'))
            .sort((x, y) => nombre(x).localeCompare(nombre(y), 'es'));
        // Si su suplente ya no está en la lista (de baja o de consulta), se ve igual para poder quitarlo.
        const fuera = actual && !otras.some(x => x.email === actual) ? '<option value="' + esc(actual) + '" selected>' + esc(actual.split('@')[0]) + ' (sin acceso)</option>' : '';
        return '<label class="seg-acc-supl"' + tip('Suplente fijo', 'Valida en su lugar los pasos de la cadena que le tocan a esta cuenta, y también le llega el aviso. Sólo él; los Admin, como siempre.', { ico: 'user-group' }) + '>' +
            '<i class="fas fa-user-group" aria-hidden="true"></i>Suplente:' +
            '<select data-acc-supl="' + esc(a.email) + '" aria-label="Suplente de ' + esc(nombre(a)) + '">' +
            '<option value=""' + (actual ? '' : ' selected') + '>Sin suplente</option>' + fuera +
            otras.map(x => '<option value="' + esc(x.email) + '"' + (x.email === actual ? ' selected' : '') + '>' + esc(nombre(x)) + '</option>').join('') +
            '</select></label>';
    }

    /** La casilla «Valida» de una cuenta: el admin siempre valida; un lector, nunca. */
    function casillaValida(a, conValidadores) {
        const nombre = a.nombre || a.email.split('@')[0];
        if (a.rol === 'admin') {
            // Con db/seguimiento_admin_valida.sql, un admin también puede dejar de validar sin dejar de ser admin.
            if (!('admin_valida' in a)) {
                return '<label class="seg-acc-valida is-fija"' + tip('Valida siempre', 'Un admin (el Director) valida todas las tareas entregadas.', { ico: 'stamp' }) + '>' +
                    '<input type="checkbox" checked disabled aria-label="' + esc(nombre) + ' valida tareas"><span><i class="fas fa-stamp"></i>Valida</span></label>';
            }
            const siAdm = a.admin_valida !== false;
            return '<label class="seg-acc-valida' + (siAdm ? ' is-on' : '') + '"' +
                tip(siAdm ? 'Valida las tareas entregadas' : 'Admin que no valida',
                    siAdm ? 'Le llegan las tareas por validar de toda la Dirección. Clic para quitárselo: sigue siendo Admin.'
                        : 'Sigue siendo Admin, pero ya no le llegan las tareas por validar (si abre una, la puede validar). Clic para que vuelva a validar.', { ico: 'stamp' }) + '>' +
                '<input type="checkbox" data-acc-valida="' + esc(a.email) + '" data-acc-admin="1"' + (siAdm ? ' checked' : '') + ' aria-label="' + esc(nombre) + ' valida tareas"><span><i class="fas fa-stamp"></i>Valida</span></label>';
        }
        if (!conValidadores) {
            return '<label class="seg-acc-valida is-off"' + tip('Falta preparar la base', 'Corre db/seguimiento_validadores.sql en Supabase para marcar quién más valida.', { ico: 'database' }) + '>' +
                '<input type="checkbox" disabled aria-label="Valida (falta preparar la base)"><span><i class="fas fa-stamp"></i>Valida</span></label>';
        }
        if (a.rol !== 'editor') {
            return '<label class="seg-acc-valida is-off"' + tip('Un lector no valida', 'Para validar, primero cámbialo a Editor.', { ico: 'eye' }) + '>' +
                '<input type="checkbox" disabled aria-label="Valida (sólo editores)"><span><i class="fas fa-stamp"></i>Valida</span></label>';
        }
        const on = a.puede_validar === true;
        return '<label class="seg-acc-valida' + (on ? ' is-on' : '') + '"' +
            tip(on ? 'Valida las tareas de su área' : 'No valida', on ? 'Puede dar por terminadas (o regresar) las tareas entregadas de su área. Clic para quitárselo.'
                : 'Clic para que también valide las tareas entregadas de su área, además del Director.', { ico: 'stamp' }) + '>' +
            '<input type="checkbox" data-acc-valida="' + esc(a.email) + '"' + (on ? ' checked' : '') + ' aria-label="' + esc(nombre) + ' valida tareas de su área">' +
            '<span><i class="fas fa-stamp"></i>Valida</span></label>';
    }

    /** Quita de Acceso a las cuentas que se dieron de baja en la plataforma. */
    async function limpiarBajas() {
        const lista = (state.acceso && state.acceso.bajas) || [];
        if (!lista.length) return;
        const ok = await confirmar({
            tono: 'peligro', icono: 'user-slash', iconoAceptar: 'user-minus',
            titulo: lista.length === 1 ? '¿Quitarle el acceso a la cuenta dada de baja?' : '¿Quitarles el acceso a las ' + lista.length + ' cuentas dadas de baja?',
            texto: 'Ya no entran a la plataforma; con esto tampoco quedan en la lista de Seguimiento. Sus tareas y comentarios no se tocan.',
            lista: lista.map(a => ({ ico: 'user', txt: esc((a.nombre || a.email.split('@')[0]) + ' · ' + a.email) })),
            aceptar: 'Quitar acceso',
        });
        if (ok !== 'si') return;
        const c = await sb();
        let fallas = 0;
        for (const a of lista) {
            const r = await c.from('seguimiento_acceso').delete().eq('email', a.email);
            if (r && r.error) fallas++;
        }
        toast(fallas ? 'No se pudo quitar ' + plural(fallas, 'cuenta', 'cuentas') + '.' : 'Listo: ' + plural(lista.length, 'cuenta dada de baja quitada', 'cuentas dadas de baja quitadas') + ' de Acceso.', fallas ? 'error' : 'ok');
        cargarAcceso();
    }

    async function guardarArea(email, area, silencio) {
        const c = await sb();
        const { error } = await c.from('seguimiento_acceso').update({ subdireccion: area.subdireccion || null, gerencia: (area.subdireccion && area.gerencia) || null }).eq('email', email);
        if (error) { toast('No se cambió el área: ' + errTxt(error), 'error'); return false; }
        if (!silencio) toast('Área de ' + email.split('@')[0] + ': ' + textoArea(area) + '. Se aplica cuando vuelva a entrar.', 'ok');
        return true;
    }

    async function completarAreas() {
        const lista = state.acceso.sugerencias || [];
        if (!lista.length) return;
        const ok = await confirmar({
            tono: 'aviso', icono: 'wand-magic-sparkles', iconoAceptar: 'check-double',
            titulo: lista.length === 1 ? '¿Asignar el área sugerida?' : '¿Asignar las ' + lista.length + ' áreas sugeridas?',
            texto: 'Se toman de Colaboradores (subdirección, gerencia, comisión y puesto). Después puedes cambiar cualquiera.',
            listaTitulo: 'Se asigna', lista: lista.map(x => ({ ico: 'user', txt: '<b>' + esc(x.nombre) + '</b> → ' + esc(textoArea(x.sug)) })),
            aceptar: 'Asignar',
        });
        if (ok !== 'si') return;
        let n = 0;
        for (const x of lista) if (await guardarArea(x.email, x.sug, true)) n++;
        toast(plural(n, 'área asignada', 'áreas asignadas') + '. Se aplican cuando cada quien vuelva a entrar.', n ? 'ok' : 'error');
        cargarAcceso();
    }

    /* ---------- Buscar a quién darle acceso ----------
       Las cuentas de la plataforma (seguimiento_cuentas, sólo para admins de
       Seguimiento; si aún no existe, la vista del panel de usuarios). Al
       escribir se listan las que coinciden por nombre o usuario, con su puesto
       y el área que les toca según Colaboradores. */
    async function cargarCuentas() {
        if (state.acceso.cuentas) return state.acceso.cuentas;
        if (state.acceso.cargandoCuentas) return state.acceso.cargandoCuentas;
        state.acceso.cargandoCuentas = (async () => {
            const c = await sb();
            const limpiar = filas => filas.map(x => ({ email: String(x.email || '').trim().toLowerCase(), nombre: String(x.nombre || x.full_name || '').trim() }))
                .filter(x => x.email.includes('@'));
            let lista = null;
            try {
                const r = await c.rpc('seguimiento_cuentas');
                if (!r.error && Array.isArray(r.data)) lista = limpiar(r.data);
            } catch (_) { /* aún no existe */ }
            if (!lista) {
                try {
                    const r = await c.from('v_usuarios_roles').select('email, full_name').limit(5000);
                    if (!r.error && Array.isArray(r.data)) lista = limpiar(r.data);
                } catch (_) { /* sin permiso */ }
            }
            const vistas = new Set();
            state.acceso.cuentasFaltan = !lista;
            state.acceso.cuentas = (lista || []).filter(x => !vistas.has(x.email) && vistas.add(x.email));
            await cargarDirectorio();
            return state.acceso.cuentas;
        })().finally(() => { state.acceso.cargandoCuentas = null; });
        return state.acceso.cargandoCuentas;
    }

    const tokensBusqueda = v => C.normalizar(v).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

    /** Hasta 8 cuentas que coinciden: cada palabra escrita es inicio de su nombre o usuario. */
    function buscarCuentas(q) {
        const tq = tokensBusqueda(q);
        if (!tq.length) return [];
        const ya = new Set(state.acceso.filas.map(a => a.email));
        return (state.acceso.cuentas || []).map(cta => {
            const toks = tokensBusqueda(cta.nombre + ' ' + cta.email);
            if (!tq.every(w => toks.some(t => t.startsWith(w)))) return null;
            return { cta, ya: ya.has(cta.email), inicio: toks[0].startsWith(tq[0]) ? 0 : 1 };
        }).filter(Boolean)
            .sort((a, b) => a.ya - b.ya || a.inicio - b.inicio || (a.cta.nombre || a.cta.email).localeCompare(b.cta.nombre || b.cta.email, 'es'))
            .slice(0, 8);
    }

    function cerrarSugCuentas() {
        const box = $('seg-acc-sugs');
        if (box) { box.hidden = true; box.innerHTML = ''; }
        $('seg-acc-user')?.setAttribute('aria-expanded', 'false');
        state.acceso.sugLista = [];
        state.acceso.sugIdx = -1;
    }

    function pintarSugCuentas() {
        const box = $('seg-acc-sugs');
        if (!box) return;
        const q = state.acceso.q.trim();
        if (q.length < 2) { cerrarSugCuentas(); return; }
        box.hidden = false;
        $('seg-acc-user')?.setAttribute('aria-expanded', 'true');
        if (!state.acceso.cuentas) {
            box.innerHTML = '<div class="seg-acc-sugs-msg"><i class="fas fa-spinner fa-spin"></i>Buscando cuentas…</div>';
            cargarCuentas().then(() => { if (state.acceso.q.trim() === q) pintarSugCuentas(); });
            return;
        }
        const res = buscarCuentas(q);
        state.acceso.sugLista = res;
        const elegibles = res.map((r, i) => (r.ya ? -1 : i)).filter(i => i >= 0);
        if (!elegibles.includes(state.acceso.sugIdx)) state.acceso.sugIdx = elegibles.length ? elegibles[0] : -1;
        if (!res.length) {
            box.innerHTML = '<div class="seg-acc-sugs-msg"><i class="fas fa-circle-info"></i>' + (state.acceso.cuentasFaltan
                ? 'No se pudo leer la lista de cuentas. Corre <code>db/seguimiento_alcance_por_area.sql</code> en Supabase para buscarlas aquí; mientras, escribe el usuario completo.'
                : 'Ninguna cuenta de la plataforma coincide con «' + esc(q) + '». Si aún no tiene cuenta, primero hay que crearla.') + '</div>';
            return;
        }
        box.innerHTML = res.map((r, i) => {
            const col = C.colaboradorDeCuenta(r.cta, state.directorio || []);
            const area = col && C.areaDeColaborador(col);
            const puesto = col ? String(col['Puesto'] || col['puesto'] || '').trim() : '';
            return '<button type="button" class="seg-acc-sug-op' + (i === state.acceso.sugIdx ? ' is-on' : '') + '" role="option" data-acc-cuenta="' + i + '"' +
                ' aria-selected="' + (i === state.acceso.sugIdx) + '"' + (r.ya ? ' disabled' : '') + '>' + avatar(r.cta.nombre || r.cta.email) +
                '<span class="seg-acc-sug-txt"><b>' + esc(r.cta.nombre || r.cta.email.split('@')[0]) + '</b><small>' + esc(r.cta.email) + (puesto ? ' · ' + esc(puesto) : '') + '</small></span>' +
                (r.ya ? '<span class="seg-acc-sug-area is-ya"><i class="fas fa-check"></i>Ya tiene acceso</span>'
                    : area && area.subdireccion ? '<span class="seg-acc-sug-area"><i class="fas fa-sitemap"></i>' + esc(textoArea(area)) + '</span>' : '') +
                '</button>';
        }).join('');
        box.querySelector('.is-on')?.scrollIntoView?.({ block: 'nearest' });
    }

    function moverSugCuentas(paso) {
        const lista = state.acceso.sugLista;
        if (!lista.length) return;
        let i = state.acceso.sugIdx;
        for (let n = 0; n < lista.length; n++) {
            i = (i + paso + lista.length) % lista.length;
            if (!lista[i].ya) break;
        }
        state.acceso.sugIdx = i;
        pintarSugCuentas();
    }

    function elegirCuenta(i) {
        const r = state.acceso.sugLista[i];
        if (!r || r.ya) return;
        const email = r.cta.email;
        $('seg-acc-user').value = email.endsWith('@aifa.operaciones') ? email.split('@')[0] : email;
        $('seg-acc-nombre').value = r.cta.nombre || '';
        state.acceso.q = '';
        state.acceso.areaTocada = false;
        cerrarSugCuentas();
        sugerirAreaNueva();
        $('seg-acc-rol')?.focus();
    }

    /* Al escribir una cuenta nueva se propone su área según Colaboradores. */
    /** Toca a una persona pendiente: se llenan usuario y nombre, y se sugiere su área. */
    function elegirPendiente(i) {
        const p = (state.acceso.pendientes || [])[i];
        if (!p || !$('seg-acc-user')) return;
        $('seg-acc-user').value = String(p.email || '');
        $('seg-acc-nombre').value = p.nombre || '';
        state.acceso.areaTocada = false;
        cerrarSugCuentas();
        sugerirAreaNueva();
        $('seg-acc-rol')?.focus();
    }

    function sugerirAreaNueva() {
        const hint = $('seg-acc-hint');
        const sel = $('seg-acc-area');
        if (!hint || !sel || !state.acceso.conArea) return;
        const cuenta = { email: usuarioAEmail($('seg-acc-user').value), nombre: $('seg-acc-nombre').value.trim() };
        const sug = (cuenta.nombre || cuenta.email) ? sugerenciaArea(cuenta) : null;
        hint.hidden = !sug;
        if (!sug) return;
        hint.innerHTML = '<i class="fas fa-wand-magic-sparkles"></i>Según Colaboradores: <b>' + esc(textoArea(sug)) + '</b> · ' + esc(sug.motivo) +
            (state.acceso.areaTocada ? ' <button type="button" class="seg-link" data-m="usar-sugerida">Usar</button>' : '');
        hint.dataset.valor = sug.subdireccion + '|' + (sug.gerencia || '');
        if (!state.acceso.areaTocada) sel.value = hint.dataset.valor;
    }

    async function agregarAcceso() {
        const email = usuarioAEmail($('seg-acc-user').value);
        const nombre = $('seg-acc-nombre').value.trim();
        const rol = $('seg-acc-rol').value;
        if (!email || !/^[^@\s]+@[^@\s]+$/.test(email)) { toast('Escribe el usuario con el que entra a la plataforma.', 'error'); return; }
        const fila = { email, nombre: nombre || null, rol, agregado_por: usuario().nombre };
        if (state.acceso.conArea && $('seg-acc-area')) Object.assign(fila, leerArea($('seg-acc-area').value));
        const c = await sb();
        const { error } = await c.from('seguimiento_acceso').insert(fila);
        if (error) { toast(/duplicate|23505/i.test(errTxt(error) + error.code) ? 'Esa cuenta ya tiene acceso.' : 'No se pudo agregar: ' + errTxt(error), 'error'); return; }
        $('seg-acc-user').value = '';
        $('seg-acc-nombre').value = '';
        state.acceso.q = '';
        cerrarSugCuentas();
        if ($('seg-acc-area')) $('seg-acc-area').value = '';
        if ($('seg-acc-hint')) $('seg-acc-hint').hidden = true;
        state.acceso.areaTocada = false;
        toast('Acceso dado a ' + email + (fila.subdireccion ? ' (' + textoArea(fila) + ')' : '') + '. Lo verá al volver a entrar.', 'ok');
        cargarAcceso();
    }

    /* ==========================================================================
       Resumen ejecutivo: PDF y Excel
       Para los jefes: cómo está hoy, qué se hizo en el periodo, quién lo hizo y
       cuánto tardó, y lo más importante dicho en palabras. Respeta el área de
       quien lo descarga y los filtros activos (subdirección, búsqueda…).
       ========================================================================== */
    const REP_LOGO = 'images/aifa-logo.png';
    const REP_TONO = { rojo: '#dc2626', ambar: '#d97706', verde: '#16a34a', azul: '#2b77b8', cian: '#0e7f96', gris: '#64748b' };
    const REP_TONO_SUAVE = { rojo: '#fef2f2', ambar: '#fffbeb', verde: '#f0fdf4', azul: '#eff6ff', cian: '#ecfeff', gris: '#f1f5f9' };
    const REP_MAX_FILAS = 40;   // en el PDF; el Excel lleva todo

    /** Las tareas que entran al resumen: el espacio elegido y los filtros activos (sin estatus ni situación). */
    function tareasParaReporte(espacio) {
        const base = !state.conDiarias || espacio === 'ambos' ? state.tareas : state.tareas.filter(t => C.claseDe(t) === espacio);
        return C.filtrar(base, Object.assign({}, state.filtros, { situacion: '', estatus: [], verCerradas: true }), hoy());
    }

    function textoAlcance(espacio) {
        const f = state.filtros;
        const partes = [];
        if (state.conDiarias) partes.push(espacio === 'ambos' ? 'Agenda y Diarias' : espacio === 'diaria' ? 'Diarias' : 'Agenda');
        if (areaRestringida()) partes.push(C.nombreAlcanceArea(state.area));
        else partes.push(f.subdirecciones.length ? f.subdirecciones.map(k => (C.SUBDIR[k] || {}).corto || k).join(', ') : 'Todas las subdirecciones');
        if (f.texto) partes.push('búsqueda «' + f.texto + '»');
        const otros = f.prioridades.length + f.tipos.length + (f.responsable ? 1 : 0);
        if (otros) partes.push(plural(otros, 'filtro más', 'filtros más'));
        return partes.join(' · ');
    }

    /** Todo lo que lleva el resumen, con sus datos de portada. o: { periodo, desde, hasta, espacio } */
    function armarReporte(o) {
        const h = hoy();
        const periodo = C.rangoPeriodo(o.periodo, h, o.desde, o.hasta);
        const lista = tareasParaReporte(o.espacio);
        const r = C.reporteEjecutivo(lista, { hoy: h, desde: periodo.desde, hasta: periodo.hasta });
        const ahora = new Date();
        return Object.assign(r, {
            lista, periodo, destacados: C.destacadosReporte(r),
            meta: {
                alcance: textoAlcance(o.espacio),
                generadoPor: usuario().nombre,
                corte: C.fechaLarga(h) + ', ' + ahora.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false }) + ' h',
                archivo: 'Resumen_Seguimiento_DO_' + (periodo.desde || 'historial') + '_al_' + periodo.hasta,
            },
        });
    }

    const repDias = n => (n == null ? '—' : n === 1 ? '1 día' : n + ' días');
    const repPct = n => (n == null ? '—' : n + '%');
    const repFecha = iso => (iso ? C.fechaCorta(iso) : '—');
    const repDia = ts => (ts ? C.aISO(new Date(ts)) : null);
    /** «Gonzalo Sandoval González» → «Gonzalo Sandoval» (para que quepa en la tabla). */
    const nombreCorto = n => String(n || '').trim().split(/\s+/).slice(0, 2).join(' ');

    /** Cómo le fue a una tarea terminada contra su fecha límite. */
    function resultadoTerminada(x) {
        if (x.desfase == null) return { txt: 'Sin fecha límite', tono: 'gris' };
        if (x.desfase > 0) return { txt: (x.desfase === 1 ? '1 día tarde' : x.desfase + ' días tarde'), tono: 'rojo' };
        if (x.desfase < 0) return { txt: 'A tiempo · ' + (x.desfase === -1 ? '1 día antes' : -x.desfase + ' días antes'), tono: 'verde' };
        return { txt: 'A tiempo', tono: 'verde' };
    }

    /** Dona del estado de las tareas, como imagen (se ve igual en el PDF y al imprimir). */
    function repDona(estatus, total) {
        const R = 40, L = 2 * Math.PI * R;
        let off = 0;
        const arcos = total
            ? estatus.filter(e => e.n).map(e => {
                const len = e.n / total * L;
                const arco = '<circle r="' + R + '" cx="60" cy="60" fill="none" stroke="' + e.color + '" stroke-width="18" stroke-dasharray="' + len.toFixed(2) + ' ' + (L - len).toFixed(2) +
                    '" stroke-dashoffset="' + (-off).toFixed(2) + '" transform="rotate(-90 60 60)"/>';
                off += len;
                return arco;
            }).join('')
            : '<circle r="' + R + '" cx="60" cy="60" fill="none" stroke="#e2e8f0" stroke-width="18"/>';
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 120 120">' + arcos +
            '<text x="60" y="61" text-anchor="middle" font-family="Segoe UI,Roboto,Arial" font-size="24" font-weight="800" fill="#0f172a">' + total + '</text>' +
            '<text x="60" y="77" text-anchor="middle" font-family="Segoe UI,Roboto,Arial" font-size="8.5" font-weight="700" fill="#64748b" letter-spacing="1.2">TAREAS</text></svg>';
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }

    const REP_CSS =
        '.rp{width:736px;font-family:"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;font-size:10.5px;line-height:1.42;background:#fff}' +
        '.rp *{box-sizing:border-box}' +
        '.rp-head{background:linear-gradient(120deg,#0b1b33 0%,#12304f 50%,#0f766e 100%);color:#fff;border-radius:14px;padding:18px 20px;display:flex;justify-content:space-between;align-items:center;gap:18px}' +
        '.rp-brand{display:flex;gap:14px;align-items:center;min-width:0}' +
        '.rp-logo{width:58px;height:58px;border-radius:12px;background:#fff;display:flex;align-items:center;justify-content:center;padding:6px;flex:none}' +
        '.rp-logo img{max-width:100%;max-height:100%}' +
        '.rp-head small{display:block;font-size:8px;letter-spacing:.14em;text-transform:uppercase;color:#bfd3f2;font-weight:700}' +
        '.rp-head h1{margin:4px 0 2px;font-size:21px;font-weight:800;letter-spacing:-.01em;line-height:1.15}' +
        '.rp-head p{margin:0;color:#dbe7f5;font-size:10.5px}' +
        '.rp-meta{display:flex;flex-direction:column;gap:5px;width:230px;flex:none}' +
        '.rp-meta div{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:5px 9px}' +
        '.rp-meta span{display:block;font-size:7.5px;letter-spacing:.12em;text-transform:uppercase;color:#bfd3f2;font-weight:800}' +
        '.rp-meta b{font-size:10px;font-weight:700}' +
        '.rp-grupo{margin-top:14px}' +
        '.rp-grupo-h{display:flex;align-items:center;gap:8px;font-size:8.5px;font-weight:800;letter-spacing:.13em;text-transform:uppercase;color:#64748b;margin:0 0 6px}' +
        '.rp-grupo-h:after{content:"";flex:1;height:1px;background:#e2e8f0}' +
        '.rp-kpis{display:flex;gap:8px}' +
        '.rp-kpi{flex:1;min-width:0;border:1px solid #e2e8f0;border-top:3px solid var(--c);border-radius:11px;padding:9px 11px;background:#fff}' +
        '.rp-kpi span{display:block;font-size:8px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:#64748b}' +
        '.rp-kpi b{display:block;font-size:23px;font-weight:800;color:var(--c);line-height:1.12;margin-top:3px}' +
        '.rp-kpi small{display:block;color:#94a3b8;font-size:8.5px;margin-top:1px}' +
        '.rp-kpi b em{font-style:normal;font-size:11px;font-weight:700;margin-left:3px}' +
        '.rp-box{border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;margin-top:14px;background:#fff;page-break-inside:avoid}' +
        '.rp-box.is-dest{background:#f8fafc}' +
        '.rp h2{font-size:11.5px;font-weight:800;color:#1e1b4b;margin:0 0 9px;display:flex;align-items:center;gap:8px}' +
        '.rp h2 .n{display:inline-block;line-height:13px;font-size:8.5px;color:#fff;background:#12304f;border-radius:999px;padding:0 7px;font-weight:700}' +
        '.rp h2 .n.r{background:#dc2626}.rp h2 .n.c{background:#0e7f96}.rp h2 .n.v{background:#16a34a}.rp h2 .n.a{background:#d97706}' +
        '.rp-dest{list-style:none;margin:0;padding:0}' +
        '.rp-dest li{display:flex;gap:9px;align-items:flex-start;font-size:10.5px;padding:3px 0}' +
        '.rp-dest i{width:8px;height:8px;border-radius:50%;background:var(--c);flex:none;margin-top:5px}' +
        '.rp-dos{display:flex;gap:14px}.rp-dos>.rp-box{flex:1;min-width:0}' +
        '.rp-dona{display:flex;gap:16px;align-items:center}.rp-dona img{width:120px;height:120px;flex:none}' +
        '.rp-ley{flex:1;display:flex;flex-direction:column;gap:5px}' +
        '.rp-ley div{display:flex;align-items:center;gap:7px;font-size:10px}' +
        '.rp-ley i{width:9px;height:9px;border-radius:3px;background:var(--c);flex:none}.rp-ley b{margin-left:auto}' +
        '.rp-sd{display:flex;flex-direction:column;gap:8px}' +
        '.rp-sd-f{display:flex;align-items:center;gap:8px;font-size:9.5px}' +
        '.rp-sd-n{width:132px;flex:none;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
        '.rp-sd-n i{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--c);margin-right:5px}' +
        '.rp-barra{flex:1;height:10px;background:#f1f5f9;border-radius:9px;overflow:hidden;display:flex}' +
        '.rp-barra i{display:block;height:100%}' +
        '.rp-sd-v{width:96px;flex:none;text-align:right;color:#475569;white-space:nowrap}' +
        '.rp-sd-v b{color:#0f172a}' +
        '.rp-ley2{display:flex;gap:12px;margin-top:8px;font-size:8.5px;color:#64748b}.rp-ley2 i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;vertical-align:-1px}' +
        '.rp-sec{margin-top:12px;padding-top:5px}' +
        '.rp .nw{white-space:nowrap}' +
        '.rp table{width:100%;border-collapse:collapse;font-size:9.5px}' +
        '.rp th{background:#e8f1f9;color:#12304f;font-size:7.5px;letter-spacing:.08em;text-transform:uppercase;text-align:left;padding:6px 7px;font-weight:800}' +
        '.rp th:first-child{border-radius:7px 0 0 7px}.rp th:last-child{border-radius:0 7px 7px 0}' +
        '.rp td{padding:6px 7px;border-bottom:1px solid #eef0f4;vertical-align:top}' +
        '.rp tr{page-break-inside:avoid}' +
        '.rp .num{text-align:right;white-space:nowrap}' +
        '.rp .folio{color:#64748b;font-size:8.5px;white-space:nowrap;font-weight:600}' +
        '.rp .tit{font-weight:700;color:#0f172a}' +
        '.rp .sub{display:block;color:#64748b;font-size:8.5px;margin-top:1px}' +
        '.rp .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:8.5px;font-weight:700;white-space:nowrap}' +
        '.rp .vacio{padding:10px 12px;border:1px dashed #cbd5e1;border-radius:10px;color:#64748b;font-size:10px}' +
        '.rp .vacio.ok{border:1px solid #bbf7d0;background:#f0fdf4;color:#15803d;font-weight:600}' +
        '.rp .mas{color:#64748b;font-size:9px;padding-top:6px;font-style:italic}' +
        '.rp-mini{display:inline-block;position:relative;width:42px;height:6px;background:#e2e8f0;border-radius:6px;vertical-align:middle;margin-right:5px}' +
        '.rp-mini i{position:absolute;left:0;top:0;height:6px;border-radius:6px}' +
        '.rp-pie{margin-top:18px;color:#94a3b8;font-size:8.5px;border-top:1px solid #e2e8f0;padding-top:7px;display:flex;justify-content:space-between;gap:10px}';

    /** El resumen ejecutivo como HTML (para el PDF o para imprimir). */
    function htmlReporteEjecutivo(rep, logoUrl) {
        const k = rep.kpis;
        const pill = (txt, tono) => '<span class="pill" style="background:' + REP_TONO_SUAVE[tono] + ';color:' + REP_TONO[tono] + '">' + esc(txt) + '</span>';
        const subdir = t => { const sd = C.SUBDIR[t.subdireccion]; return [sd ? sd.corto : t.subdireccion, t.gerencia].filter(Boolean).join(' · '); };
        const tarea = t => '<span class="tit">' + esc(t.titulo) + '</span><span class="sub">' + esc(subdir(t)) + (t.referencia ? ' · ' + esc(t.referencia) : '') + '</span>';
        const kpi = (lbl, val, sub, c, unidad) => '<div class="rp-kpi" style="--c:' + c + '"><span>' + esc(lbl) + '</span><b>' + esc(String(val)) +
            (unidad && val !== '—' ? '<em>' + esc(unidad) + '</em>' : '') + '</b><small>' + esc(sub) + '</small></div>';
        const tabla = (cols, filas, total) => '<table><thead><tr>' + cols.map(c => '<th' + (c.num ? ' class="num"' : '') + '>' + c.t + '</th>').join('') + '</tr></thead><tbody>' +
            filas.join('') + '</tbody></table>' + (total > filas.length ? '<div class="mas">… y ' + (total - filas.length) + ' más. El detalle completo está en el Excel.</div>' : '');
        const seccion = (titulo, n, tonoN, cuerpo) => '<section class="rp-sec"><h2>' + titulo + '<span class="n ' + tonoN + '">' + n + '</span></h2>' + cuerpo + '</section>';
        const corta = arr => arr.slice(0, REP_MAX_FILAS);

        const maxSd = Math.max(1, ...rep.porSubdireccion.map(s => s.abiertas + s.porValidar));
        const sds = rep.porSubdireccion.filter(s => s.total);
        const barraSd = s => {
            const a = s.abiertas - s.vencidas;
            const w = n => (n / maxSd * 100).toFixed(1) + '%';
            return '<div class="rp-sd-f"><span class="rp-sd-n" style="--c:' + s.color + '"><i></i>' + esc(s.corto) + '</span>' +
                '<span class="rp-barra"><i style="width:' + w(s.vencidas) + ';background:#dc2626"></i><i style="width:' + w(a) + ';background:#1f5f99"></i><i style="width:' + w(s.porValidar) + ';background:#0e7f96"></i></span>' +
                '<span class="rp-sd-v"><b>' + s.abiertas + '</b> abiertas' + (s.terminadas ? ' · ' + s.terminadas + ' ✓' : '') + '</span></div>';
        };

        const filasResp = rep.porResponsable.map(p => '<tr><td class="tit">' + esc(p.nombre) + '</td>' +
            '<td class="num"><b>' + p.terminadas + '</b></td>' +
            '<td>' + (p.aTiempoPct == null ? '<span class="sub">—</span>' : '<span class="rp-mini"><i style="width:' + Math.round(42 * p.aTiempoPct / 100) + 'px;background:' + (p.aTiempoPct >= 80 ? '#16a34a' : p.aTiempoPct >= 60 ? '#d97706' : '#dc2626') + '"></i></span>' + p.aTiempoPct + '%') + '</td>' +
            '<td class="num">' + repDias(p.diasPromedio) + '</td><td class="num">' + p.abiertas + '</td>' +
            '<td class="num">' + (p.vencidas ? pill(String(p.vencidas), 'rojo') : '0') + '</td><td class="num">' + (p.porValidar ? pill(String(p.porValidar), 'cian') : '0') + '</td></tr>');

        const venc = corta(rep.vencidas).map(x => '<tr><td class="folio">' + C.folio(x.tarea) + '</td><td>' + tarea(x.tarea) + '</td><td>' + esc(responsablesTxt(x.tarea) || 'Sin responsable') + '</td>' +
            '<td class="num">' + repFecha(x.tarea.fecha_limite) + '</td><td class="num">' + pill(repDias(x.atraso) + ' de atraso', 'rojo') + '</td></tr>');
        const pv = corta(rep.porValidar).map(x => '<tr><td class="folio">' + C.folio(x.tarea) + '</td><td>' + tarea(x.tarea) + '</td><td>' + esc(x.tarea.entregada_por || x.tarea.responsable || '—') + '</td>' +
            '<td class="num">' + repFecha(repDia(x.tarea.entregada_en)) + '</td><td class="num">' + pill(x.esperando == null ? 'Entregada' : x.esperando === 0 ? 'Hoy' : repDias(x.esperando) + ' esperando', 'cian') + '</td></tr>');
        const term = corta(rep.terminadas).map(x => {
            const res = resultadoTerminada(x);
            const t = x.tarea;
            return '<tr><td class="folio">' + C.folio(t) + '</td><td>' + tarea(t) + '</td>' +
                '<td>' + esc(responsablesTxt(t) || 'Sin responsable') + (t.entregada_por && C.normalizar(t.entregada_por) !== C.normalizar(t.responsable) ? '<span class="sub">Entregó ' + esc(nombreCorto(t.entregada_por)) + '</span>' : '') + '</td>' +
                '<td class="num">' + repFecha(x.inicio) + '<span class="sub">→ ' + repFecha(x.fin) + '</span></td>' +
                '<td class="num"><b>' + repDias(x.dias) + '</b></td>' +
                '<td class="nw">' + esc(t.validada_por ? nombreCorto(t.validada_por) : '—') + (x.validacion != null ? '<span class="sub">' + (x.validacion === 0 ? 'el mismo día' : 'en ' + repDias(x.validacion)) + '</span>' : '') + '</td>' +
                '<td>' + pill(res.txt, res.tono) + '</td></tr>';
        });
        const prox = corta(rep.proximas).map(x => '<tr><td class="folio">' + C.folio(x.tarea) + '</td><td>' + tarea(x.tarea) + '</td><td>' + esc(responsablesTxt(x.tarea) || 'Sin responsable') + '</td>' +
            '<td>' + esc((C.EST[x.tarea.estatus] || {}).nombre || '') + '</td><td class="num">' + repFecha(x.tarea.fecha_limite) + '</td>' +
            '<td class="num">' + pill(x.dias === 0 ? 'Vence hoy' : 'Faltan ' + repDias(x.dias), x.dias <= 3 ? 'ambar' : 'azul') + '</td></tr>');
        const ren = corta(rep.renovaciones).map(x => '<tr><td class="folio">' + C.folio(x.tarea) + '</td><td>' + tarea(x.tarea) + '</td><td>' + esc((C.TIPO[x.tarea.tipo] || {}).nombre || '') + '</td>' +
            '<td>' + esc(responsablesTxt(x.tarea) || 'Sin responsable') + '</td><td class="num">' + repFecha(x.tarea.fecha_limite) + '</td><td class="num">' + pill('Faltan ' + repDias(x.dias), x.dias <= 30 ? 'ambar' : 'azul') + '</td></tr>');

        return '<div class="rp">' +
            '<header class="rp-head"><div class="rp-brand">' + (logoUrl ? '<div class="rp-logo"><img src="' + esc(logoUrl) + '" alt="AIFA"></div>' : '') +
              '<div><small>Aeropuerto Internacional Felipe Ángeles · Dirección de Operación</small><h1>Resumen ejecutivo de seguimiento</h1>' +
              '<p>Órdenes, compromisos, renovaciones y pendientes</p></div></div>' +
              '<div class="rp-meta"><div><span>Periodo</span><b>' + esc(rep.periodo.texto) + '</b></div><div><span>Corte</span><b>' + esc(rep.meta.corte) + '</b></div>' +
              '<div><span>Alcance</span><b>' + esc(rep.meta.alcance) + '</b></div></div></header>' +

            '<div class="rp-grupo"><div class="rp-grupo-h">Hoy, al corte</div><div class="rp-kpis">' +
              kpi('Abiertas', k.abiertas, k.porVencer ? k.porVencer + ' por vencer' : 'En trabajo', '#12304f') +
              kpi('Vencidas', k.vencidas, k.vencidas ? 'Requieren atención' : 'Nada vencido', k.vencidas ? '#dc2626' : '#16a34a') +
              kpi('Por validar', k.porValidar, 'Esperan al Director', '#0e7f96') +
              kpi('Avance general', repPct(k.avance), k.total + ' tareas en total', '#16a34a') +
            '</div></div>' +
            '<div class="rp-grupo"><div class="rp-grupo-h">En el periodo · ' + esc(rep.periodo.nombre.toLowerCase()) + '</div><div class="rp-kpis">' +
              kpi('Nuevas', k.nuevas, 'Se registraron', '#2b77b8') +
              kpi('Terminadas', k.terminadas, k.entregadas + ' entregadas', '#16a34a') +
              kpi('A tiempo', repPct(k.aTiempoPct), k.conFecha ? k.aTiempo + ' de ' + k.conFecha + ' con fecha' : 'Sin cierres con fecha', '#0e7f96') +
              kpi('Tiempo de atención', k.diasPromedio == null ? '—' : k.diasPromedio, 'Promedio por tarea', '#0f766e', 'días') +
              kpi('Validación', k.validacionPromedio == null ? '—' : k.validacionPromedio, 'Promedio del Director', '#d97706', 'días') +
            '</div></div>' +

            (rep.destacados.length ? '<section class="rp-box is-dest"><h2>Lo más importante</h2><ul class="rp-dest">' +
              rep.destacados.map(d => '<li style="--c:' + REP_TONO[d.tono] + '"><i></i><span>' + esc(d.texto) + '</span></li>').join('') + '</ul></section>' : '') +

            '<div class="rp-dos">' +
              '<section class="rp-box"><h2>Estado de las tareas</h2><div class="rp-dona"><img src="' + repDona(rep.estatus, k.total) + '" alt="">' +
                '<div class="rp-ley">' + rep.estatus.map(e => '<div style="--c:' + e.color + '"><i></i>' + esc(e.nombre) + '<b>' + e.n + '</b></div>').join('') + '</div></div></section>' +
              '<section class="rp-box"><h2>Por subdirección</h2>' +
                (sds.length ? '<div class="rp-sd">' + sds.map(barraSd).join('') + '</div>' +
                  '<div class="rp-ley2"><span><i style="background:#dc2626"></i>Vencidas</span><span><i style="background:#1f5f99"></i>Abiertas</span><span><i style="background:#0e7f96"></i>Por validar</span><span>✓ terminadas en el periodo</span></div>'
                  : '<div class="vacio">Sin tareas en el alcance.</div>') + '</section>' +
            '</div>' +

            '<section class="rp-box"><h2>Desempeño por responsable</h2>' +
              (filasResp.length ? tabla([{ t: 'Responsable' }, { t: 'Terminadas', num: 1 }, { t: 'A tiempo' }, { t: 'Tiempo promedio', num: 1 }, { t: 'Abiertas', num: 1 }, { t: 'Vencidas', num: 1 }, { t: 'Por validar', num: 1 }], filasResp, filasResp.length)
                : '<div class="vacio">Sin responsables con tareas en el alcance.</div>') + '</section>' +

            seccion('Atención inmediata · vencidas', rep.vencidas.length, 'r', venc.length
                ? tabla([{ t: 'Folio' }, { t: 'Tarea' }, { t: 'Responsable' }, { t: 'Venció', num: 1 }, { t: 'Atraso', num: 1 }], venc, rep.vencidas.length)
                : '<div class="vacio ok">Nada vencido a la fecha de corte.</div>') +
            (rep.porValidar.length ? seccion('Esperan la validación del Director', rep.porValidar.length, 'c',
                tabla([{ t: 'Folio' }, { t: 'Tarea' }, { t: 'Entregó' }, { t: 'Entregada', num: 1 }, { t: 'Esperando', num: 1 }], pv, rep.porValidar.length)) : '') +
            seccion('Terminadas en el periodo', rep.terminadas.length, 'v', term.length
                ? tabla([{ t: 'Folio' }, { t: 'Tarea' }, { t: 'Responsable' }, { t: 'Inició → entregó', num: 1 }, { t: 'Tardó', num: 1 }, { t: 'Validó' }, { t: 'Resultado' }], term, rep.terminadas.length)
                : '<div class="vacio">En el periodo no se terminó ninguna tarea.</div>') +
            seccion('Vencen en los próximos 30 días', rep.proximas.length, 'a', prox.length
                ? tabla([{ t: 'Folio' }, { t: 'Tarea' }, { t: 'Responsable' }, { t: 'Estatus' }, { t: 'Fecha límite', num: 1 }, { t: 'Faltan', num: 1 }], prox, rep.proximas.length)
                : '<div class="vacio">Nada vence en los próximos 30 días.</div>') +
            (rep.renovaciones.length ? seccion('Renovaciones y certificados · próximos 90 días', rep.renovaciones.length, 'a',
                tabla([{ t: 'Folio' }, { t: 'Tarea' }, { t: 'Tipo' }, { t: 'Responsable' }, { t: 'Vence', num: 1 }, { t: 'Faltan', num: 1 }], ren, rep.renovaciones.length)) : '') +

            '<footer class="rp-pie"><span>Generado por ' + esc(rep.meta.generadoPor) + ' · ' + esc(rep.meta.corte) + '</span><span>Módulo Seguimiento · documento generado automáticamente</span></footer>' +
            '</div>';
    }

    /** Las hojas del Excel, ya con sus datos (el formato lo pone escribirExcel). */
    function hojasReporte(rep) {
        const k = rep.kpis;
        const sd = t => (C.SUBDIR[t.subdireccion] || {}).nombre || t.subdireccion;
        const est = t => (C.EST[t.estatus] || {}).nombre || t.estatus;
        const sit = t => SITUACION_UNO[C.situacion(t, rep.hoy)] || '';
        const tonoSit = t => ({ vencida: 'rojo', vence_hoy: 'ambar', por_vencer: 'ambar', a_tiempo: 'verde', por_validar: 'cian', completada: 'verde' }[C.situacion(t, rep.hoy)] || 'gris');
        const archivos = t => C.rutasDeArchivos(t).length;
        const resumen = {
            titulo: 'Resumen ejecutivo de seguimiento',
            subtitulo: 'Aeropuerto Internacional Felipe Ángeles · Dirección de Operación',
            meta: 'Periodo: ' + rep.periodo.texto + '   ·   Corte: ' + rep.meta.corte + '   ·   Alcance: ' + rep.meta.alcance + '   ·   Generado por: ' + rep.meta.generadoPor,
            kpisHoy: [
                { lbl: 'Abiertas', val: k.abiertas, sub: k.porVencer ? k.porVencer + ' por vencer' : 'En trabajo', tono: 'azul' },
                { lbl: 'Vencidas', val: k.vencidas, sub: k.vencidas ? 'Requieren atención' : 'Nada vencido', tono: k.vencidas ? 'rojo' : 'verde' },
                { lbl: 'Por validar', val: k.porValidar, sub: 'Esperan al Director', tono: 'cian' },
                { lbl: 'Avance general', val: k.avance == null ? '—' : k.avance / 100, pct: k.avance != null, sub: k.total + ' tareas en total', tono: 'verde' },
            ],
            kpisPeriodo: [
                { lbl: 'Terminadas', val: k.terminadas, sub: k.nuevas + ' nuevas · ' + k.entregadas + ' entregadas', tono: 'verde' },
                { lbl: 'A tiempo', val: k.aTiempoPct == null ? '—' : k.aTiempoPct / 100, pct: k.aTiempoPct != null, sub: k.conFecha ? k.aTiempo + ' de ' + k.conFecha + ' con fecha' : 'Sin cierres con fecha', tono: 'cian' },
                { lbl: 'Tiempo de atención', val: k.diasPromedio == null ? '—' : k.diasPromedio, sub: 'Días promedio por tarea', tono: 'morado' },
                { lbl: 'Validación', val: k.validacionPromedio == null ? '—' : k.validacionPromedio, sub: 'Días promedio del Director', tono: 'ambar' },
            ],
            destacados: rep.destacados,
            subdirecciones: {
                columnas: ['Subdirección', 'Abiertas', 'Vencidas', 'Por validar', 'Terminadas', 'A tiempo', 'Avance'],
                filas: rep.porSubdireccion.filter(s => s.total).map(s => [s.corto, s.abiertas, s.vencidas, s.porValidar, s.terminadas,
                    s.aTiempoPct == null ? '—' : s.aTiempoPct / 100, s.avance == null ? '—' : s.avance / 100]),
                total: ['TOTAL', k.abiertas, k.vencidas, k.porValidar, k.terminadas, k.aTiempoPct == null ? '—' : k.aTiempoPct / 100, k.avance == null ? '—' : k.avance / 100],
                pct: [5, 6],
            },
            responsables: {
                columnas: ['Responsable', 'Terminadas', 'A tiempo', 'Días promedio', 'Abiertas', 'Vencidas', 'Por validar'],
                filas: rep.porResponsable.map(p => [p.nombre, p.terminadas, p.aTiempoPct == null ? '—' : p.aTiempoPct / 100,
                    p.diasPromedio == null ? '—' : p.diasPromedio, p.abiertas, p.vencidas, p.porValidar]),
                pct: [2],
            },
        };
        const c = (t, ancho, tipo) => ({ t, ancho, tipo: tipo || 'texto' });
        const tablas = [
            {
                nombre: 'Terminadas', titulo: 'Terminadas en el periodo · ' + rep.periodo.texto, tonoCol: 13,
                columnas: [c('Folio', 11), c('Tarea', 46), c('Subdirección', 32), c('Gerencia', 28), c('Responsable', 26), c('Entregó', 24), c('Validó', 24),
                    c('Inició', 12, 'fecha'), c('Entregada', 12, 'fecha'), c('Validada', 12, 'fecha'), c('Fecha límite', 12, 'fecha'),
                    c('Días de atención', 11, 'num'), c('Días de validación', 11, 'num'), c('Resultado', 24)],
                filas: rep.terminadas.map(x => {
                    const res = resultadoTerminada(x);
                    const t = x.tarea;
                    return { tono: res.tono, celdas: [C.folio(t), t.titulo, sd(t), t.gerencia || '', responsablesTxt(t), t.entregada_por || '', t.validada_por || '',
                        x.inicio, x.fin, x.validada, t.fecha_limite || null, x.dias, x.validacion, res.txt] };
                }),
            },
            {
                nombre: 'Pendientes', titulo: 'Pendientes al corte · ' + rep.meta.corte, tonoCol: 9,
                columnas: [c('Folio', 11), c('Tarea', 46), c('Espacio', 10), c('Subdirección', 32), c('Gerencia', 28), c('Responsable', 26),
                    c('Estatus', 13), c('Prioridad', 11), c('Fecha límite', 12, 'fecha'), c('Situación', 13), c('Días para vencer (negativo: atraso)', 14, 'num'), c('Subtareas', 10), c('Archivos', 9, 'num')],
                filas: C.ordenar(rep.abiertas.concat(rep.porValidar.map(x => x.tarea)), 'fecha_limite', true)
                    .map(t => {
                        const ck = C.avanceChecklist(t);
                        const n = C.diasEntre(rep.hoy, t.fecha_limite);
                        return { tono: tonoSit(t), celdas: [C.folio(t), t.titulo, C.claseDe(t) === 'diaria' ? 'Diarias' : 'Agenda', sd(t), t.gerencia || '', responsablesTxt(t),
                            est(t), (C.PRIO[t.prioridad] || {}).nombre || t.prioridad, t.fecha_limite || null, sit(t), n, ck.total ? ck.hechos + '/' + ck.total : '', archivos(t)] };
                    }),
            },
            {
                nombre: 'Por validar', titulo: 'Esperan la validación del Director', tonoCol: 7,
                columnas: [c('Folio', 11), c('Tarea', 46), c('Subdirección', 32), c('Responsable', 26), c('Entregó', 24), c('Entregada', 12, 'fecha'),
                    c('Fecha límite', 12, 'fecha'), c('Días esperando', 12, 'num')],
                filas: rep.porValidar.map(x => ({ tono: 'cian', celdas: [C.folio(x.tarea), x.tarea.titulo, sd(x.tarea), responsablesTxt(x.tarea), x.tarea.entregada_por || '',
                    repDia(x.tarea.entregada_en), x.tarea.fecha_limite || null, x.esperando] })),
            },
            {
                nombre: 'Todas las tareas', titulo: 'Todas las tareas del alcance · ' + rep.meta.alcance, tonoCol: 11,
                columnas: [c('Folio', 11), c('Tarea', 46), c('Espacio', 10), c('Tipo', 18), c('Subdirección', 32), c('Gerencia', 28), c('Responsable', 26),
                    c('Estatus', 13), c('Prioridad', 11), c('Inicio', 12, 'fecha'), c('Fecha límite', 12, 'fecha'), c('Situación', 13),
                    c('Entregó', 22), c('Entregada', 12, 'fecha'), c('Validó', 22), c('Validada', 12, 'fecha'), c('Días de atención', 11, 'num'),
                    c('Se repite', 16), c('Referencia', 24), c('Subtareas', 10), c('Comentarios', 11, 'num'), c('Archivos', 9, 'num'),
                    c('Creada por', 22), c('Creada', 12, 'fecha'), c('Descripción', 60)],
                filas: C.ordenar(rep.lista, 'fecha_limite', true).map(t => {
                    const ck = C.avanceChecklist(t);
                    const f = t.estatus === 'completada' ? C.fichaTerminada(t) : null;
                    return { tono: tonoSit(t), celdas: [C.folio(t), t.titulo, C.claseDe(t) === 'diaria' ? 'Diarias' : 'Agenda', (C.TIPO[t.tipo] || {}).nombre || t.tipo,
                        sd(t), t.gerencia || '', responsablesTxt(t), est(t), (C.PRIO[t.prioridad] || {}).nombre || t.prioridad, t.fecha_inicio || null, t.fecha_limite || null, sit(t),
                        t.entregada_por || '', repDia(t.entregada_en), t.validada_por || '', repDia(t.validada_en) || (t.estatus === 'completada' ? repDia(t.completada_en) : null),
                        f ? f.dias : null, C.seRepite(t) ? C.nombreRecurrencia(t) : '', t.referencia || '', ck.total ? ck.hechos + '/' + ck.total : '',
                        state.nComent.get(t.id) || 0, archivos(t), t.creado_por || '', repDia(t.creado_en), t.descripcion || ''] };
                }),
            },
        ];
        return { resumen, tablas };
    }

    const XL = { indigo: 'FF312E81', indigo2: 'FF4F46E5', indigoSuave: 'FFEEF2FF', borde: 'FFE2E8F0', zebra: 'FFF8FAFC', gris: 'FF64748B', texto: 'FF0F172A' };
    const XL_TONO = { rojo: 'FFDC2626', ambar: 'FFD97706', verde: 'FF16A34A', azul: 'FF4F46E5', cian: 'FF0891B2', gris: 'FF64748B', morado: 'FF7C3AED' };
    const XL_SUAVE = { rojo: 'FFFEF2F2', ambar: 'FFFFFBEB', verde: 'FFF0FDF4', azul: 'FFEEF2FF', cian: 'FFECFEFF', gris: 'FFF1F5F9', morado: 'FFF5F3FF' };
    const xlFecha = iso => { const d = C.deISO(iso); return d ? new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12)) : null; };

    /** El libro de Excel con formato. ExcelJS se recibe para poder probarlo; logo: base64 del PNG o null. */
    function libroExcel(rep, Excel, logo) {
        const H = hojasReporte(rep);
        const wb = new Excel.Workbook();
        wb.creator = 'AIFA · Dirección de Operación · Seguimiento';
        wb.created = new Date();
        const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
        const borde = { top: { style: 'thin', color: { argb: XL.borde } }, bottom: { style: 'thin', color: { argb: XL.borde } },
            left: { style: 'thin', color: { argb: XL.borde } }, right: { style: 'thin', color: { argb: XL.borde } } };

        // ── Hoja Resumen ──
        const ws = wb.addWorksheet('Resumen', { views: [{ showGridLines: false }],
            pageSetup: { paperSize: 1, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } } });
        ws.columns = [{ width: 2 }].concat(Array.from({ length: 8 }, () => ({ width: 15 })));
        const banda = (fila, texto, argb, fuente, alto) => {
            ws.mergeCells(fila, 2, fila, 9);
            const cel = ws.getCell(fila, 2);
            cel.value = texto;
            cel.fill = fill(argb);
            cel.font = fuente;
            cel.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
            ws.getRow(fila).height = alto;
        };
        banda(1, H.resumen.titulo, XL.indigo, { name: 'Calibri', size: 18, bold: true, color: { argb: 'FFFFFFFF' } }, 36);
        banda(2, H.resumen.subtitulo, XL.indigo2, { name: 'Calibri', size: 10.5, color: { argb: 'FFE0E7FF' } }, 20);
        banda(3, H.resumen.meta, XL.indigoSuave, { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF3730A3' } }, 30);
        if (logo) {
            try {
                const id = wb.addImage({ base64: logo, extension: 'png' });
                ws.addImage(id, { tl: { col: 8.15, row: 0.12 }, ext: { width: 54, height: 54 } });
            } catch (_) { /* sin logo */ }
        }
        let fila = 5;
        const etiqueta = texto => {
            ws.mergeCells(fila, 2, fila, 9);
            const cel = ws.getCell(fila, 2);
            cel.value = texto.toUpperCase();
            cel.font = { name: 'Calibri', size: 9, bold: true, color: { argb: XL.gris } };
            cel.border = { bottom: { style: 'thin', color: { argb: XL.borde } } };
            fila++;
        };
        const tarjetas = lista => {
            lista.forEach((kp, i) => {
                const col = 2 + i * 2;
                const tono = XL_TONO[kp.tono] || XL.indigo2;
                const suave = XL_SUAVE[kp.tono] || XL.indigoSuave;
                [[fila, kp.lbl.toUpperCase(), { size: 8.5, bold: true, color: { argb: XL.gris } }],
                    [fila + 1, kp.val, { size: 22, bold: true, color: { argb: tono } }],
                    [fila + 2, kp.sub, { size: 8.5, color: { argb: XL.gris } }]].forEach(([r, v, f]) => {
                    ws.mergeCells(r, col, r, col + 1);
                    const cel = ws.getCell(r, col);
                    cel.value = v;
                    cel.font = Object.assign({ name: 'Calibri' }, f);
                    cel.fill = fill(suave);
                    cel.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
                    if (r === fila + 1 && kp.pct) cel.numFmt = '0%';
                    if (r === fila + 1 && typeof v === 'number' && !kp.pct && !Number.isInteger(v)) cel.numFmt = '0.0';
                    cel.border = { left: { style: 'thick', color: { argb: tono } } };
                });
            });
            ws.getRow(fila).height = 16;
            ws.getRow(fila + 1).height = 32;
            ws.getRow(fila + 2).height = 15;
            fila += 4;
        };
        etiqueta('Hoy, al corte');
        tarjetas(H.resumen.kpisHoy);
        etiqueta('En el periodo · ' + rep.periodo.texto);
        tarjetas(H.resumen.kpisPeriodo);
        if (H.resumen.destacados.length) {
            etiqueta('Lo más importante');
            H.resumen.destacados.forEach(d => {
                ws.mergeCells(fila, 2, fila, 9);
                const cel = ws.getCell(fila, 2);
                cel.value = { richText: [{ text: '●  ', font: { name: 'Calibri', size: 11, color: { argb: XL_TONO[d.tono] || XL.indigo2 } } },
                    { text: d.texto, font: { name: 'Calibri', size: 10.5, color: { argb: XL.texto } } }] };
                cel.alignment = { vertical: 'middle', wrapText: true, indent: 1 };
                ws.getRow(fila).height = d.texto.length > 105 ? 30 : 18;
                fila++;
            });
            fila++;
        }
        // Tabla dentro del resumen: la primera columna ocupa dos.
        const tablaResumen = (titulo, t) => {
            etiqueta(titulo);
            const enc = ws.getRow(fila);
            t.columnas.forEach((nom, i) => {
                const col = i === 0 ? 2 : i + 3;
                if (i === 0) ws.mergeCells(fila, 2, fila, 3);
                const cel = ws.getCell(fila, col);
                cel.value = nom;
                cel.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
                cel.fill = fill(XL.indigo2);
                cel.alignment = { vertical: 'middle', horizontal: i === 0 ? 'left' : 'center', indent: i === 0 ? 1 : 0 };
            });
            enc.height = 20;
            fila++;
            const pintar = (valores, extra) => {
                valores.forEach((v, i) => {
                    const alerta = (t.columnas[i] === 'Vencidas' && v > 0) ? { color: { argb: XL_TONO.rojo }, bold: true } : null;
                    const col = i === 0 ? 2 : i + 3;
                    if (i === 0) ws.mergeCells(fila, 2, fila, 3);
                    const cel = ws.getCell(fila, col);
                    cel.value = v;
                    cel.font = Object.assign({ name: 'Calibri', size: 10, color: { argb: XL.texto } }, extra && extra.font, alerta);
                    cel.alignment = { vertical: 'middle', horizontal: i === 0 ? 'left' : 'center', indent: i === 0 ? 1 : 0 };
                    cel.border = borde;
                    if ((t.pct || []).includes(i) && typeof v === 'number') cel.numFmt = '0%';
                    if (typeof v === 'number' && !Number.isInteger(v) && !(t.pct || []).includes(i)) cel.numFmt = '0.0';
                    if (extra && extra.fill) cel.fill = fill(extra.fill);
                    else if (fila % 2 === 0) cel.fill = fill(XL.zebra);
                });
                fila++;
            };
            t.filas.forEach(v => pintar(v));
            if (t.total) pintar(t.total, { font: { bold: true }, fill: XL.indigoSuave });
            fila++;
        };
        if (H.resumen.subdirecciones.filas.length) tablaResumen('Por subdirección', H.resumen.subdirecciones);
        if (H.resumen.responsables.filas.length) tablaResumen('Desempeño por responsable', H.resumen.responsables);
        ws.getCell(fila, 2).value = 'Tiempo de atención: días desde el inicio de la tarea (o su registro) hasta su entrega. Validación: días desde la entrega hasta el visto bueno del Director.';
        ws.mergeCells(fila, 2, fila, 9);
        ws.getCell(fila, 2).font = { name: 'Calibri', size: 8.5, italic: true, color: { argb: XL.gris } };
        ws.getCell(fila, 2).alignment = { wrapText: true, vertical: 'top' };
        ws.getRow(fila).height = 26;

        // ── Hojas de detalle ──
        H.tablas.forEach(t => {
            const h = wb.addWorksheet(t.nombre, { views: [{ state: 'frozen', ySplit: 3, xSplit: 2, showGridLines: false }],
                pageSetup: { paperSize: 1, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
            h.columns = t.columnas.map(col => ({ width: col.ancho }));
            h.mergeCells(1, 1, 1, Math.min(t.columnas.length, 8));
            const tit = h.getCell(1, 1);
            tit.value = t.titulo + '   (' + t.filas.length + ')';
            tit.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
            tit.fill = fill(XL.indigo);
            tit.alignment = { vertical: 'middle', indent: 1 };
            h.getRow(1).height = 26;
            for (let i = 2; i <= t.columnas.length; i++) if (i > 8) h.getCell(1, i).fill = fill(XL.indigo);
            const enc = h.getRow(3);
            t.columnas.forEach((col, i) => {
                const cel = enc.getCell(i + 1);
                cel.value = col.t;
                cel.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
                cel.fill = fill(XL.indigo2);
                cel.alignment = { vertical: 'middle', horizontal: col.tipo === 'texto' ? 'left' : 'center', wrapText: true };
                cel.border = borde;
            });
            enc.height = 30;
            t.filas.forEach((f, n) => {
                const r = h.getRow(4 + n);
                f.celdas.forEach((v, i) => {
                    const col = t.columnas[i];
                    const cel = r.getCell(i + 1);
                    cel.value = col.tipo === 'fecha' ? xlFecha(v) : (v == null ? null : v);
                    if (col.tipo === 'fecha') cel.numFmt = 'dd/mm/yyyy';
                    cel.font = { name: 'Calibri', size: 10, color: { argb: XL.texto }, bold: i === 1 };
                    cel.alignment = { vertical: 'top', horizontal: col.tipo === 'texto' ? 'left' : 'center', wrapText: col.ancho >= 28 };
                    cel.border = borde;
                    if (n % 2 === 1) cel.fill = fill(XL.zebra);
                });
                if (t.tonoCol != null && f.tono) {
                    const cel = r.getCell(t.tonoCol + 1);
                    cel.fill = fill(XL_SUAVE[f.tono] || XL.zebra);
                    cel.font = { name: 'Calibri', size: 10, bold: true, color: { argb: XL_TONO[f.tono] || XL.texto } };
                }
            });
            if (!t.filas.length) {
                h.mergeCells(4, 1, 4, Math.min(t.columnas.length, 8));
                h.getCell(4, 1).value = 'Sin tareas en esta parte.';
                h.getCell(4, 1).font = { name: 'Calibri', size: 10, italic: true, color: { argb: XL.gris } };
            } else {
                h.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + t.filas.length, column: t.columnas.length } };
            }
        });
        return wb;
    }

    async function logoBase64() {
        try {
            const r = await fetch(REP_LOGO);
            if (!r.ok) return null;
            const b = await r.blob();
            return await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || null); fr.onerror = () => res(null); fr.readAsDataURL(b); });
        } catch (_) { return null; }
    }

    function descargarBlob(blob, nombre) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nombre;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
    }

    async function exportarExcel(rep) {
        if (typeof ExcelJS === 'undefined') { toast('La librería de Excel aún no carga. Intenta en unos segundos.', 'error'); return false; }
        toast('Preparando el Excel…', 'info');
        const wb = libroExcel(rep, ExcelJS, await logoBase64());
        const buf = await wb.xlsx.writeBuffer();
        descargarBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), rep.meta.archivo + '.xlsx');
        toast('Excel descargado.', 'ok');
        return true;
    }

    /** Prepara el PDF con html2pdf (número de página incluido). Devuelve { trabajo, limpiar }. */
    function trabajoPDF(rep, logoUrl) {
        const hoja = document.createElement('div');
        hoja.style.cssText = 'position:fixed;left:-10000px;top:0;width:736px;background:#fff;';
        // Con «html», otro documento con este mismo formato (el resumen del modo junta).
        hoja.innerHTML = '<style>' + REP_CSS + '</style>' + (rep.html ? rep.html(logoUrl) : htmlReporteEjecutivo(rep, logoUrl));
        document.body.appendChild(hoja);
        const trabajo = window.html2pdf().set({
            margin: [10, 10, 14, 10],
            filename: rep.meta.archivo + '.pdf',
            image: { type: 'jpeg', quality: 0.96 },
            html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
            jsPDF: { unit: 'mm', format: 'letter', orientation: 'portrait' },
            // Cada sección, recuadro y renglón se queda junto: no se parte entre páginas.
            pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', '.rp-box', '.rp-grupo', '.rp-sec', 'h2'] },
        }).from(hoja.querySelector('.rp')).toPdf().get('pdf').then(pdf => {
            const n = pdf.internal.getNumberOfPages();
            const ancho = pdf.internal.pageSize.getWidth(), alto = pdf.internal.pageSize.getHeight();
            for (let i = 1; i <= n; i++) {
                pdf.setPage(i);
                pdf.setFontSize(7.5);
                pdf.setTextColor(148, 163, 184);
                pdf.text(rep.pie || 'AIFA · Dirección de Operación · Resumen ejecutivo de seguimiento · ' + rep.periodo.texto, 10, alto - 6);
                pdf.text('Página ' + i + ' de ' + n, ancho - 10, alto - 6, { align: 'right' });
            }
        });
        return { trabajo, limpiar: () => hoja.remove() };
    }

    /** PDF directo; si no está la librería, se abre para imprimir. */
    async function exportarPDF(rep) {
        const logo = new URL(REP_LOGO, location.href).href;
        if (typeof window.html2pdf !== 'function') {
            const w = window.open('', '_blank');
            if (!w) { toast('El navegador bloqueó la ventana del reporte. Permite ventanas emergentes.', 'error'); return false; }
            w.document.open();
            w.document.write('<!doctype html><html lang="es"><head><meta charset="utf-8"><title>' + esc(rep.meta.archivo) + '</title><style>@page{size:letter portrait;margin:10mm}' +
                'body{margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}.rp{margin:0 auto}' + REP_CSS + '</style></head><body>' +
                (rep.html ? rep.html(logo) : htmlReporteEjecutivo(rep, logo)) + '</body></html>');
            w.document.close();
            setTimeout(() => { try { w.focus(); w.print(); } catch (_) { /* nada */ } }, 700);
            return true;
        }
        toast('Preparando el PDF…', 'info');
        const { trabajo, limpiar } = trabajoPDF(rep, logo);
        try {
            await trabajo.save();
            toast('PDF descargado.', 'ok');
            return true;
        } catch (e) {
            console.error('[Seguimiento] PDF:', e);
            toast('No se pudo generar el PDF: ' + errTxt(e), 'error');
            return false;
        } finally {
            limpiar();
        }
    }

    /* ---------- Ventana para elegir periodo y espacio ---------- */
    function abrirResumen() {
        const m = $('seg-modal');
        const r = state.reporte || (state.reporte = { periodo: 'mes', desde: '', hasta: '', espacio: state.espacio });
        if (!state.conDiarias) r.espacio = 'agenda';
        m.hidden = false;
        m.innerHTML = '<div class="seg-modal-box seg-rep-box" role="dialog" aria-modal="true" aria-labelledby="seg-rep-t">' +
            '<div class="seg-modal-head"><span class="seg-rep-ico"><i class="fas fa-file-export"></i></span><h3 id="seg-rep-t">Descargar resumen ejecutivo</h3>' +
            '<button type="button" class="seg-icon-btn" data-m="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<div class="seg-modal-body" id="seg-rep-cuerpo"></div>' +
            '<div class="seg-rep-pie">' +
              '<button type="button" class="seg-rep-btn is-pdf" data-rep-fmt="pdf"><i class="fas fa-file-pdf"></i><span><b>PDF ejecutivo</b><small>Para presentar o enviar a los jefes</small></span></button>' +
              '<button type="button" class="seg-rep-btn is-xlsx" data-rep-fmt="xlsx"><i class="fas fa-file-excel"></i><span><b>Excel completo</b><small>Resumen y detalle con filtros</small></span></button>' +
            '</div></div>';
        pintarResumenOpciones();
    }

    function pintarResumenOpciones() {
        const cont = $('seg-rep-cuerpo');
        const r = state.reporte;
        if (!cont || !r) return;
        const rep = armarReporte(r);
        const k = rep.kpis;
        const chip = (grupo, valor, texto, on, icono) => '<button type="button" class="seg-opt' + (on ? ' is-on' : '') + '" data-rep="' + grupo + '" data-rv="' + valor + '">' +
            (icono ? '<i class="fas fa-' + icono + '"></i>' : '') + esc(texto) + '</button>';
        cont.innerHTML =
            '<div class="seg-rep-sec"><h6>Periodo</h6><div class="seg-opts">' +
              C.PERIODOS.map(p => chip('periodo', p.clave, p.nombre, r.periodo === p.clave)).join('') + chip('periodo', 'libre', 'Personalizado…', r.periodo === 'libre', 'calendar-days') + '</div>' +
              (r.periodo === 'libre' ? '<div class="seg-rep-fechas"><label>Del <input type="date" data-rep-f="desde" value="' + esc(r.desde || '') + '"></label>' +
                '<label>al <input type="date" data-rep-f="hasta" value="' + esc(r.hasta || hoy()) + '"></label></div>' : '') +
              '<div class="seg-rep-rango"><i class="far fa-calendar"></i>' + esc(rep.periodo.texto) + '</div></div>' +
            (state.conDiarias ? '<div class="seg-rep-sec"><h6>Espacio</h6><div class="seg-opts">' +
              chip('espacio', 'agenda', 'Agenda', r.espacio === 'agenda', 'calendar-days') + chip('espacio', 'diaria', 'Diarias', r.espacio === 'diaria', 'sun') +
              chip('espacio', 'ambos', 'Las dos', r.espacio === 'ambos', 'layer-group') + '</div></div>' : '') +
            '<div class="seg-rep-vista">' +
              '<div><b>' + k.total + '</b><span>tareas</span></div><div><b>' + k.terminadas + '</b><span>terminadas</span></div>' +
              '<div class="' + (k.vencidas ? 'is-rojo' : '') + '"><b>' + k.vencidas + '</b><span>vencidas</span></div><div><b>' + rep.porResponsable.filter(p => p.nombre !== 'Sin responsable').length + '</b><span>responsables</span></div>' +
            '</div>' +
            '<div class="seg-rep-alc"><i class="fas fa-filter"></i><span><b>Alcance:</b> ' + esc(rep.meta.alcance) + '. Se respetan tu área y los filtros activos.</span></div>' +
            '<ul class="seg-rep-incluye"><li><i class="fas fa-check"></i>Indicadores de hoy y del periodo, y lo más importante en palabras</li>' +
              '<li><i class="fas fa-check"></i>Quién hizo cada tarea, cuánto tardó y cuánto tardó la validación</li>' +
              '<li><i class="fas fa-check"></i>Vencidas, por validar, terminadas, próximas y renovaciones</li></ul>';
    }

    async function descargarResumen(formato, boton) {
        if (boton) boton.disabled = true;
        try {
            // Un periodo de hace más de un año necesita también las cerradas viejas.
            const p = C.rangoPeriodo(state.reporte.periodo, hoy(), state.reporte.desde, state.reporte.hasta);
            if (!p.desde || p.desde < corteHistorial()) await asegurarHistorial();
            const rep = armarReporte(state.reporte);
            const ok = formato === 'pdf' ? await exportarPDF(rep) : await exportarExcel(rep);
            if (ok) { const m = $('seg-modal'); m.hidden = true; m.innerHTML = ''; }
        } finally {
            if (boton) boton.disabled = false;
        }
    }

    /* ==========================================================================
       Filtros (menú)
       ========================================================================== */
    function abrirFiltros(anchor) {
        const f = state.filtros;
        const responsables = [...new Set(state.tareas.flatMap(t => todosResp(t).map(x => String(x.responsable || '').trim())).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
        const opt = (grupo, valor, texto, color, on, icono) =>
            '<button type="button" class="seg-opt' + (on ? ' is-on' : '') + '" data-fg="' + grupo + '" data-fv="' + esc(valor) + '" style="--c:' + (color || 'var(--seg-accent)') + '">' +
            (icono ? '<i class="fas fa-' + icono + '"></i>' : '') + esc(texto) + '</button>';
        const html = '<div class="seg-filtros">' +
            '<h6>Situación</h6><div class="seg-opts">' +
              [['vencida', 'Vencidas', '#dc2626'], ['por_vencer', 'Por vencer', '#d97706'], ['a_tiempo', 'A tiempo', '#16a34a'], ['sin_fecha', 'Sin fecha', '#64748b']]
                .map(([v, t, c]) => opt('situacion', v, t, c, f.situacion === v, 'circle')).join('') + '</div>' +
            '<h6>Estatus</h6><div class="seg-opts">' + C.ESTATUS.map(e => opt('estatus', e.clave, e.nombre, e.color, f.estatus.includes(e.clave), 'circle')).join('') + '</div>' +
            '<h6>Prioridad</h6><div class="seg-opts">' + C.PRIORIDADES.map(p => opt('prioridades', p.clave, p.nombre, p.color, f.prioridades.includes(p.clave), 'flag')).join('') + '</div>' +
            '<h6>Tipo</h6><div class="seg-opts">' + C.TIPOS.map(x => opt('tipos', x.clave, x.nombre, null, f.tipos.includes(x.clave), x.icono)).join('') + '</div>' +
            (responsables.length ? '<h6>Responsable</h6><select class="seg-filtro-resp"><option value="">Todos</option>' +
                responsables.map(r => '<option' + (r === f.responsable ? ' selected' : '') + '>' + esc(r) + '</option>').join('') + '</select>' : '') +
            '<div class="seg-menu-sep" style="margin-top:10px"></div><button type="button" class="seg-menu-item" data-fl="1"><i class="fas fa-filter-circle-xmark"></i>Quitar todos los filtros</button></div>';
        abrirMenu(anchor, {
            html, ancho: 300,
            montar(el) {
                el.querySelectorAll('[data-fg]').forEach(b => b.addEventListener('click', () => {
                    const g = b.dataset.fg, v = b.dataset.fv;
                    if (g === 'situacion') f.situacion = f.situacion === v ? '' : v;
                    else f[g] = f[g].includes(v) ? f[g].filter(x => x !== v) : f[g].concat(v);
                    renderTodo();
                    abrirFiltros(anchor);
                }));
                el.querySelector('.seg-filtro-resp')?.addEventListener('change', e => { f.responsable = e.target.value; renderTodo(); });
                el.querySelector('[data-fl]').addEventListener('click', () => { cerrarMenu(); limpiarFiltros(); });
            },
        });
    }

    /* ==========================================================================
       Eventos
       ========================================================================== */
    /* En el teléfono: la barra de abajo. */
    function clicNavMovil(e) {
        const b = e.target.closest('[data-mov]');
        if (!b) return;
        const m = b.dataset.mov;
        if (m === 'nueva') { if (puedeEditar()) nuevaTarea(); else toast('Tu acceso a Seguimiento es de solo consulta.', 'info'); return; }
        if (m === 'mas') { menuMasMovil(b); return; }
        const tab = document.querySelector('#seg-views .seg-view[data-vista="' + m + '"]');
        if (tab) tab.click();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    function menuMasMovil(anchor) {
        const dia = enDiarias();
        const vistas = dia ? [] : VISTAS.filter(v => !['lista', 'tablero', 'cronograma'].includes(v.clave))
            .map(v => ({ valor: 'vista:' + v.clave, texto: v.nombre, icono: v.icono, sel: state.vista === v.clave }));
        const botones = [['seg-btn-junta', 'Modo junta', 'person-chalkboard'], ['seg-btn-avisos', 'Avisos al teléfono', 'bell'], ['seg-btn-guia', 'Guía', 'book-open'], ['seg-btn-tutorial', 'Tutorial', 'graduation-cap'], ['seg-btn-resumen', 'Descargar resumen', 'download'],
            ['seg-btn-historial', 'Historial', 'clock-rotate-left'], ['seg-btn-acceso', 'Quién puede ver Seguimiento', 'user-lock']]
            .filter(([id]) => $(id) && !$(id).hidden)
            .map(([id, texto, icono]) => ({ valor: 'btn:' + id, texto, icono }));
        abrirMenu(anchor, {
            titulo: 'Más', ancho: 260,
            items: vistas.concat(vistas.length && botones.length ? [{ sep: true }] : [], botones),
            alElegir: v => {
                if (v.startsWith('vista:')) { const tab = document.querySelector('#seg-views .seg-view[data-vista="' + v.slice(6) + '"]'); if (tab) tab.click(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
                else if (v.startsWith('btn:')) { const btn = $(v.slice(4)); if (btn) btn.click(); }
            },
        });
    }
    function pintarNavMovil() {
        const nav = $('seg-nav-movil');
        if (!nav) return;
        const dia = enDiarias();
        nav.classList.toggle('is-diarias', dia);
        nav.querySelectorAll('[data-mov]').forEach(b => {
            const m = b.dataset.mov;
            if (['lista', 'tablero', 'cronograma'].includes(m)) b.classList.toggle('is-on', !dia && state.vista === m);
            if (m === 'mas') b.classList.toggle('is-on', !dia && ['calendario', 'resumen'].includes(state.vista));
            if (m === 'nueva') b.hidden = !puedeEditar();
        });
    }

    function conectarEsqueleto() {
        $('seg-nav-movil')?.addEventListener('click', clicNavMovil);
        $('seg-btn-nueva').addEventListener('click', () => nuevaTarea());
        $('seg-btn-guia').addEventListener('click', abrirGuiaCompleta);
        $('seg-btn-acceso').addEventListener('click', abrirAcceso);
        $('seg-btn-historial')?.addEventListener('click', abrirHistorial);
        $('seg-btn-avisos')?.addEventListener('click', e => menuAvisos(e.currentTarget));
        $('seg-btn-junta')?.addEventListener('click', abrirJunta);
        $('seg-btn-resumen').addEventListener('click', abrirResumen);
        $('seg-views').addEventListener('click', e => {
            const b = e.target.closest('[data-vista]');
            if (!b) return;
            state.vista = b.dataset.vista;
            guardarPrefs();
            renderTodo();
        });
        let tq = 0;
        $('seg-q').addEventListener('input', e => {
            clearTimeout(tq);
            tq = setTimeout(() => { state.filtros.texto = e.target.value; renderTodo(); }, 160);
        });
        $('seg-btn-filtros').addEventListener('click', e => abrirFiltros(e.currentTarget));
        $('seg-btn-limpiar').addEventListener('click', () => { clearTimeout(tq); limpiarFiltros(); });
        $('seg-btn-agrupar').addEventListener('click', e => abrirMenu(e.currentTarget, {
            titulo: 'Agrupar por',
            items: C.AGRUPACIONES.map(a => ({ valor: a.clave, texto: a.nombre, sel: a.clave === state.agrupar,
                icono: { subdireccion: 'sitemap', estatus: 'circle-half-stroke', responsable: 'user', prioridad: 'flag', tipo: 'shapes', vencimiento: 'clock', ninguno: 'bars' }[a.clave] })),
            alElegir: v => { state.agrupar = v; guardarPrefs(); renderTodo(); },
        }));
        $('seg-btn-cerradas').addEventListener('click', () => {
            state.filtros.verCerradas = !state.filtros.verCerradas;
            guardarPrefs();
            renderTodo();
            // Al ver las cerradas, también las de hace más de un año.
            if (state.filtros.verCerradas) asegurarHistorial();
        });
        $('seg-kpis').addEventListener('click', e => { const k = e.target.closest('[data-kpi]'); if (k) clicKpi(k.dataset.kpi); });
        $('seg-espacios').addEventListener('click', e => { const b = e.target.closest('[data-espacio]'); if (b) cambiarEspacio(b.dataset.espacio); });
        $('seg-chips').addEventListener('click', e => {
            const b = e.target.closest('[data-sd]');
            if (!b) return;
            const v = b.dataset.sd;
            const sel = state.filtros.subdirecciones;
            state.filtros.subdirecciones = !v ? [] : sel.includes(v) ? sel.filter(x => x !== v) : sel.concat(v);
            renderTodo();
        });
        $('seg-validar').addEventListener('click', e => {
            if (!e.target.closest('[data-validar]')) return;
            Object.assign(state.filtros, { situacion: '', estatus: ['por_validar'] });
            if (state.vista === 'resumen' || state.vista === 'calendario') state.vista = 'lista';
            guardarPrefs();
            renderTodo();
        });
        $('seg-prorrogas').addEventListener('click', e => { if (e.target.closest('[data-prorrogas]')) extra.verPorResponder(); });
        $('seg-alerta').addEventListener('click', e => {
            const b = e.target.closest('[data-alerta]');
            if (!b) return;
            state.filtros.estatus = [];
            state.filtros.situacion = b.dataset.alerta;
            if (state.vista === 'resumen') state.vista = 'lista';
            renderTodo();
        });

        const body = $('seg-body');
        body.addEventListener('click', e => {
            const objetivo = e.target.closest('[data-accion], [data-id]');
            if (!objetivo || !body.contains(objetivo)) return;
            if (objetivo.dataset.accion) { accionCuerpo(objetivo.dataset.accion, objetivo, e); return; }
            if (e.target.closest('input, textarea, a')) return;
            abrirTarea(objetivo.dataset.id);
        });
        body.addEventListener('input', e => { if (e.target.id === 'seg-dia-nueva') state.diaAdd.texto = e.target.value; });
        body.addEventListener('keydown', e => {
            if (e.target.id === 'seg-dia-nueva') {
                if (e.key === 'Enter') { e.preventDefault(); crearDiaria(e.target); }
                else if (e.key === 'Escape') { e.target.value = ''; state.diaAdd.texto = ''; e.target.blur(); }
                return;
            }
            if (e.target.matches('input[data-add]')) {
                if (e.key === 'Enter') { e.preventDefault(); crearRapida(e.target); }
                else if (e.key === 'Escape') { e.target.value = ''; e.target.blur(); }
                return;
            }
            if (e.key === 'Enter' && e.target.matches('[data-id]')) { e.preventDefault(); abrirTarea(e.target.dataset.id); }
        });
        // Arrastrar: tablero (cambia estatus) y calendario (cambia fecha).
        body.addEventListener('dragstart', e => {
            const card = e.target.closest && e.target.closest('[data-id][draggable="true"]');
            if (!card) return;
            state.arrastrando = card.dataset.id;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', card.dataset.id);
            card.classList.add('is-dragging');
        });
        body.addEventListener('dragend', () => {
            state.arrastrando = null;
            body.querySelectorAll('.is-dragging, .is-over').forEach(x => x.classList.remove('is-dragging', 'is-over'));
        });
        body.addEventListener('dragover', e => {
            const z = e.target.closest && e.target.closest('[data-drop-estatus], [data-drop-fecha]');
            if (!z || !state.arrastrando) return;
            e.preventDefault();
            body.querySelectorAll('.is-over').forEach(x => { if (x !== z) x.classList.remove('is-over'); });
            z.classList.add('is-over');
        });
        body.addEventListener('drop', e => {
            const z = e.target.closest && e.target.closest('[data-drop-estatus], [data-drop-fecha]');
            const id = state.arrastrando || e.dataTransfer.getData('text/plain');
            if (!z || !id) return;
            e.preventDefault();
            z.classList.remove('is-over');
            const t = buscar(id);
            if (!t) return;
            if (z.dataset.dropEstatus && z.dataset.dropEstatus !== t.estatus) actualizar(id, { estatus: z.dataset.dropEstatus });
            else if (z.dataset.dropFecha && z.dataset.dropFecha !== t.fecha_limite) actualizar(id, { fecha_limite: z.dataset.dropFecha });
        });
    }

    function accionCuerpo(accion, el, e) {
        const fila = el.closest('[data-id]');
        const id = fila && fila.dataset.id;
        const t = id && buscar(id);
        switch (accion) {
            case 'completar':
                if (t) alternarHecha(t);
                return;
            case 'dia-op': return menuDia(el);
            case 'estatus': return t && menuEstatus(el, t, v => (v !== t.estatus || (v === 'incompleta' && puedeValidar()) || (v === 'detenida' && state.conPlazo)) && actualizar(id, { estatus: v }));
            case 'prioridad': return t && menuPrioridad(el, t, v => v !== t.prioridad && actualizar(id, { prioridad: v }));
            case 'fecha': if (t && puedePedirTiempo(t)) { extra.pedir(t); return; } return t && menuFecha(el, t, 'fecha_limite', v => actualizar(id, { fecha_limite: v }));
            case 'responsable': return t && menuResponsable(el, t, p => actualizar(id, patchResponsable(t, p)));
            case 'whatsapp': return t && recordar(id, el);
            case 'comentarios': return t && abrirTarea(id, { tab: 'comentarios', foco: 'composer' });
            case 'grupo': {
                const llave = state.agrupar + ':' + el.dataset.grupo;
                state.colapsados = state.colapsados.includes(llave) ? state.colapsados.filter(x => x !== llave) : state.colapsados.concat(llave);
                guardarPrefs();
                el.closest('.seg-group')?.classList.toggle('is-collapsed');
                el.setAttribute('aria-expanded', String(!state.colapsados.includes(llave)));
                return;
            }
            case 'grupo-nueva': e.stopPropagation(); return nuevaTarea(baseDeGrupo(el.dataset.grupo));
            case 'col-nueva': return nuevaTarea({ estatus: el.dataset.estatus });
            case 'ordenar': {
                const c = el.dataset.campo;
                state.orden = state.orden.campo === c ? { campo: c, asc: !state.orden.asc } : { campo: c, asc: true };
                guardarPrefs();
                renderTodo();
                return;
            }
            case 'cal-mover': {
                const base = state.cal || hoy().slice(0, 7);
                state.cal = C.sumarMeses(base + '-01', +el.dataset.n).slice(0, 7);
                renderTodo();
                return;
            }
            case 'cal-hoy': state.cal = null; renderTodo(); return;
            case 'cal-dia': return nuevaTarea({ fecha_limite: el.dataset.fecha });
            case 'cal-mas': {
                const lista = visibles().filter(x => x.fecha_limite === el.dataset.fecha);
                abrirMenu(el, {
                    titulo: C.fechaLarga(el.dataset.fecha), ancho: 280,
                    items: lista.map(x => ({ valor: x.id, texto: x.titulo, sub: (C.SUBDIR[x.subdireccion] || {}).corto, color: (C.SUBDIR[x.subdireccion] || {}).color })),
                    alElegir: v => abrirTarea(v),
                });
                return;
            }
            case 'gantt-mover': {
                const g = state.gantt;
                const h = hoy();
                const lunes = C.sumarDias(h, -((C.deISO(h).getDay() + 6) % 7));
                const actual = g.inicio || C.sumarDias(lunes, g.escala === 'semanas' ? -7 : -28);
                g.inicio = g.escala === 'semanas' ? C.sumarDias(actual, 28 * +el.dataset.n) : C.sumarMeses(actual, 3 * +el.dataset.n);
                renderTodo();
                return;
            }
            case 'gantt-hoy': state.gantt.inicio = null; renderTodo(); return;
            case 'gantt-subs':
                if (!id) return;
                if (state.gantt.cerradas.has(id)) state.gantt.cerradas.delete(id); else state.gantt.cerradas.add(id);
                renderTodo();
                return;
            case 'gantt-escala': state.gantt.escala = el.dataset.escala; state.gantt.inicio = null; guardarPrefs(); renderTodo(); return;
            case 'gantt-enfocar':
                if (!id) return;
                state.gantt.foco = id; state.gantt.escala = 'todo'; state.gantt.cerradas.delete(id);
                guardarPrefs(); renderTodo();
                return;
            case 'gantt-textos': alternarTextosGantt(); return;
            case 'gantt-foco-quitar': state.gantt.foco = null; renderTodo(); return;
            case 'gantt-zoom': {
                const i = ZOOMS_GANTT.indexOf(ZOOMS_GANTT.includes(state.gantt.zoom) ? state.gantt.zoom : 1);
                state.gantt.zoom = ZOOMS_GANTT[Math.max(0, Math.min(ZOOMS_GANTT.length - 1, i + +el.dataset.n))];
                guardarPrefs(); renderTodo();
                return;
            }
            case 'sd': state.filtros.subdirecciones = [el.dataset.sd]; state.vista = 'lista'; guardarPrefs(); renderTodo(); window.scrollTo({ top: 0, behavior: 'smooth' }); return;
            case 'res': clicResumen(el); return;
            case 'quitar-filtros': limpiarFiltros(); return;
            case 'nueva': return nuevaTarea();
            case 'idea': return nuevaTarea({ tipo: el.dataset.tipo, titulo: '', recurrencia: el.dataset.recurrencia, aviso_dias: +el.dataset.aviso, descripcion: '' });
            default:
        }
    }

    function conectarPortal() {
        $('seg-drawer-bd').addEventListener('click', () => cerrarDrawer());
        const d = $('seg-drawer');
        d.addEventListener('click', e => {
            const dupEnVivo = e.target.closest('#seg-dr-dup [data-dup-id]');
            if (dupEnVivo) { abrirTarea(dupEnVivo.dataset.dupId); return; }
            const b = e.target.closest('[data-dr], [data-ck-accion="borrar"], [data-ck-accion="repartir"], [data-ck-accion="asistente"], [data-ck-accion="agregar"], [data-ck-accion="ir-fechas"], ' +
                '[data-ck-accion="con-fechas"], [data-ck-accion="sin-fechas"], [data-ck-accion="ver-cronograma"], [data-ck-ir], ' +
                '[data-ck-accion="expandir"], [data-ck-accion="contraer"], [data-ck-accion="asignar"], [data-ck-accion="persona"], ' +
                '[data-ck-accion="obs-abrir"], [data-ck-accion="adjuntar"], [data-ck-accion="archivo-quitar"], [data-ck-file], [data-ev], [data-ev-pend], [data-ev-borrar], [data-coment-borrar]');
            if (!b) return;
            const ckId = b.closest('[data-ck]') && b.closest('[data-ck]').dataset.ck;
            if (b.dataset.ckAccion === 'obs-abrir') {
                const dr = state.dr;
                dr.ckAbiertas = (dr.ckAbiertas || []).concat(ckId);
                repintarChecklist();
                document.querySelector('#seg-ck [data-ck="' + cssEsc(ckId) + '"] .seg-ck-obs-txt')?.focus();
                return;
            }
            if (b.dataset.ckAccion === 'asignar') { menuQuien(b, ckId); return; }
            if (b.dataset.ckAccion === 'persona') { menuDePersona(b, b.dataset.persona); return; }
            if (b.dataset.ckAccion === 'adjuntar') { state.subirA = ckId; $('seg-file').click(); return; }
            if (b.dataset.ckAccion === 'archivo-quitar') { e.stopPropagation(); quitarArchivoSubtarea(ckId, +b.dataset.k); return; }
            if (b.dataset.ckFile != null) {
                const item = (tareaDelPanel().checklist || []).find(i => i.id === ckId);
                abrirArchivo(item && (item.archivos || [])[+b.dataset.ckFile], item && item.archivos);
                return;
            }
            // Al crear, lo elegido todavía no se sube: se ve desde la computadora.
            if (b.dataset.evPend != null) {
                const x = obtenerVisor();
                if (x) x.abrir(((state.dr && state.dr.archivos) || []).map(f => ({ file: f, nombre: f.name, tipo: extArchivo(f), tam: f.size })), +b.dataset.evPend);
                return;
            }
            if (b.dataset.evBorrar != null) { e.stopPropagation(); borrarEvidencia(+b.dataset.evBorrar); return; }
            if (b.dataset.comentBorrar) { borrarComentario(b.dataset.comentBorrar); return; }
            if (b.dataset.ckAccion === 'agregar') { agregarSubtarea(); return; }
            if (b.dataset.ckIr) { irASubtarea(b.dataset.ckIr); return; }
            if (b.dataset.ckAccion === 'ver-cronograma') { verCronogramaDe(state.dr && state.dr.id); return; }
            if (b.dataset.ckAccion === 'con-fechas' || b.dataset.ckAccion === 'sin-fechas') {
                state.dr.ckFechas = b.dataset.ckAccion === 'con-fechas';
                if (!state.dr.ckFechas && state.dr.ckBorrador) { delete state.dr.ckBorrador.ini; delete state.dr.ckBorrador.fin; }
                repintarChecklist(true);
                return;
            }
            if (b.dataset.ckAccion === 'ir-fechas') { verDatosTarea('fecha_inicio'); return; }
            if (b.dataset.ckAccion === 'expandir' || b.dataset.ckAccion === 'contraer') {
                const dr = state.dr;
                const abiertas = (dr.ckEditar || []).filter(x => x !== ckId);
                dr.ckEditar = b.dataset.ckAccion === 'expandir' ? abiertas.concat(ckId) : abiertas;
                repintarChecklist();
                const fila = document.querySelector('#seg-ck [data-ck="' + cssEsc(ckId) + '"]');
                const ir = fila && fila.querySelector(b.dataset.ckAccion === 'expandir' ? 'input[data-ck-accion="texto"]' : '.seg-ck-resumen');
                if (ir) setTimeout(() => { try { ir.focus({ preventScroll: true }); } catch (_) { /* nada */ } }, 0);
                return;
            }
            if (b.dataset.ckAccion === 'repartir') {
                const t = tareaDelPanel();
                guardarChecklist(C.repartirSubtareas(t.checklist || [], t.fecha_inicio, t.fecha_limite));
                return;
            }
            if (b.dataset.ckAccion === 'asistente') { abrirAsistenteFechas(); return; }
            if (b.dataset.ckAccion === 'borrar') { quitarSubtarea(ckId); return; }
            if (b.dataset.ev != null) { abrirEvidencia(+b.dataset.ev); return; }
            accionPanel(b.dataset.dr, b);
        });
        d.addEventListener('input', e => {
            if (e.target.id === 'seg-composer') { if (state.conPlazo) extra.alEscribir(e.target); return; }
            if (e.target.id === 'seg-ck-nuevo') {
                state.dr.ckBorrador = Object.assign({}, state.dr.ckBorrador, { texto: e.target.value });
                return;
            }
            // El nombre de una subtarea se guarda solo al dejar de escribir.
            if (e.target.dataset.ckAccion === 'texto') {
                const cid = e.target.closest('[data-ck]').dataset.ck;
                const el = e.target;
                const p = state.drTimers['ck:' + cid] || (state.drTimers['ck:' + cid] = {});
                clearTimeout(p.timer);
                p.fn = () => { delete state.drTimers['ck:' + cid]; guardarTextoSubtarea(cid, el.value); };
                p.timer = setTimeout(p.fn, 700);
                return;
            }
            if (e.target.dataset.ckAccion === 'obs') {
                const cid = e.target.closest('[data-ck]').dataset.ck;
                const el = e.target;
                const p = state.drTimers['obs:' + cid] || (state.drTimers['obs:' + cid] = {});
                clearTimeout(p.timer);
                p.fn = () => { delete state.drTimers['obs:' + cid]; guardarObsSubtarea(cid, el.value); };
                p.timer = setTimeout(p.fn, 800);
                return;
            }
            const c = e.target.dataset.campo;
            if (e.target.id === 'seg-dr-titulo') {
                autoAltura(e.target);
                if (state.dr && state.dr.modo === 'crear') {
                    state.dr.t.titulo = e.target.value;
                    pintarFalta();
                    pintarDuplicadoEnVivo();
                    if (e.target.value.trim()) e.target.closest('.seg-campo')?.classList.remove('is-falta');
                }
            }
            if (!c || e.target.type === 'date') return;
            if (c === 'etiquetas') { if (state.dr && state.dr.modo === 'crear') state.dr.t.etiquetas = C.etiquetasDeTexto(e.target.value); return; }
            guardarTexto(c, e.target.value);
        });
        d.addEventListener('change', e => {
            const el = e.target;
            const c = el.dataset.campo;
            if (c && el.type === 'date') {
                if (state.dr.modo === 'crear') { state.dr.t[c] = el.value || null; pintarDrawer(); return; }
                actualizar(state.dr.id, { [c]: el.value || null });
                return;
            }
            if (c === 'etiquetas') { guardarTexto(c, el.value, true); return; }
            if (el.dataset.ckAccion === 'inicio' || el.dataset.ckAccion === 'fin') {
                const t = tareaDelPanel();
                const cid = el.closest('[data-ck]').dataset.ck;
                guardarChecklist((t.checklist || []).map(i => i.id !== cid ? i : C.ajustarFechasSubtarea(i, el.dataset.ckAccion, el.value)));
                return;
            }
            // En la subtarea nueva el fin acompaña al inicio para que nunca quede antes.
            if (el.id === 'seg-ck-nueva-ini' || el.id === 'seg-ck-nueva-fin') {
                const ini = $('seg-ck-nueva-ini'), fin = $('seg-ck-nueva-fin');
                if (el === ini && ini.value && (!fin.value || fin.value < ini.value)) fin.value = ini.value;
                if (el === fin && fin.value && ini.value > fin.value) ini.value = fin.value;
                state.dr.ckBorrador = Object.assign({}, state.dr.ckBorrador, { ini: ini.value, fin: fin.value });
                return;
            }
            if (el.dataset.ckAccion === 'texto') {
                const cid = el.closest('[data-ck]').dataset.ck;
                const p = state.drTimers['ck:' + cid];
                if (p) clearTimeout(p.timer);
                delete state.drTimers['ck:' + cid];
                guardarTextoSubtarea(cid, el.value);
                return;
            }
            if (el.dataset.ckAccion === 'marcar') {
                const t = tareaDelPanel();
                const cid = el.closest('[data-ck]').dataset.ck;
                if (marcarSubtarea(t, cid, el)) return;
                guardarChecklist((t.checklist || []).map(i => i.id !== cid ? i : Object.assign({}, i, { hecho: el.checked })));
            }
        });
        d.addEventListener('wheel', () => { state.ckMovio = true; }, { passive: true });
        d.addEventListener('touchmove', () => { state.ckMovio = true; }, { passive: true });
        // Pegar una lista en «Nueva subtarea»: una subtarea por renglón.
        d.addEventListener('paste', e => {
            if (e.target.id !== 'seg-ck-nuevo') return;
            const datos = e.clipboardData || window.clipboardData;
            const lineas = C.lineasDeLista(datos ? datos.getData('text') : '', C.LIMITES.titulo);
            if (lineas.length < 2) return;
            e.preventDefault();
            agregarVariasSubtareas(lineas);
        });
        d.addEventListener('focusout', e => {
            if (e.target.dataset && e.target.dataset.ckAccion === 'texto') {
                const p = state.drTimers['ck:' + e.target.closest('[data-ck]').dataset.ck];
                if (p && p.fn) { clearTimeout(p.timer); p.fn(); }
                return;
            }
            if (e.target.dataset && e.target.dataset.ckAccion === 'obs') {
                const p = state.drTimers['obs:' + e.target.closest('[data-ck]').dataset.ck];
                if (p && p.fn) { clearTimeout(p.timer); p.fn(); }
                return;
            }
            const c = e.target.dataset && e.target.dataset.campo;
            if (c && state.drTimers[c]) { const p = state.drTimers[c]; clearTimeout(p.timer); p.fn(); }
        });
        d.addEventListener('keydown', e => {
            if (e.target.id === 'seg-composer' && state.conPlazo && extra.tecla(e)) return;
            if (e.target.id === 'seg-ck-nuevo' && e.key === 'Enter') {
                e.preventDefault();
                agregarSubtarea();
                return;
            }
            if (e.target.matches && e.target.matches('[data-persona], .seg-res-t.is-equipo, [data-ev], [data-ev-pend], [data-ck-file]') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.target.click(); return; }
            if (e.target.dataset && e.target.dataset.ckIr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); irASubtarea(e.target.dataset.ckIr); return; }
            // Enter en una subtarea: queda guardada y el cursor pasa a la nueva.
            if (e.target.dataset && e.target.dataset.ckAccion === 'texto' && e.key === 'Enter') {
                e.preventDefault();
                const nuevo = $('seg-ck-nuevo');
                if (nuevo) nuevo.focus(); else e.target.blur();
                return;
            }
            if (e.target.id === 'seg-dr-titulo' && e.key === 'Enter') {
                e.preventDefault();
                if (state.dr && state.dr.modo === 'crear' && (e.ctrlKey || e.metaKey)) crearDesdePanel();
                else e.target.blur();
                return;
            }
            if (e.target.id === 'seg-composer' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); enviarComentario(); return; }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && state.dr && state.dr.modo === 'crear') { e.preventDefault(); crearDesdePanel(); }
        });
        // Arrastrar a un responsable a su subtarea.
        const destino = e => state.arrastra && e.target.closest ? e.target.closest('#seg-ck .seg-ck-lista [data-ck]') : null;
        const sinDestino = salvo => d.querySelectorAll('.seg-ck-item.is-soltar').forEach(x => { if (x !== salvo) x.classList.remove('is-soltar'); });
        // Desde que se agarra a la persona hasta que se suelta, el panel no se repinta.
        const soltar = () => {
            state.agarre = false;
            if (state.pintarAlSoltar) { state.pintarAlSoltar = false; pintarDrawer(); }
        };
        const finArrastre = () => { state.arrastra = null; d.classList.remove('is-repartiendo'); sinDestino(); soltar(); };
        d.addEventListener('pointerdown', e => { if (e.target.closest && e.target.closest('[data-persona]')) state.agarre = true; });
        // Un clic suelta después de abrir su menú; y si el dedo sólo desplazó la pantalla, también.
        ['pointerup', 'pointercancel'].forEach(k => document.addEventListener(k, () => {
            if (state.agarre) setTimeout(() => { if (!state.arrastra) soltar(); }, 0);
        }));
        d.addEventListener('dragstart', e => {
            const p = e.target.closest && e.target.closest('[data-persona]');
            if (!p) return;
            state.arrastra = p.dataset.persona;
            state.agarre = true;
            e.dataTransfer.effectAllowed = 'copy';
            e.dataTransfer.setData('text/plain', state.arrastra);
            d.classList.add('is-repartiendo');
        });
        d.addEventListener('dragend', finArrastre);
        d.addEventListener('dragover', e => {
            const f = destino(e);
            sinDestino(f);
            if (f) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; f.classList.add('is-soltar'); }
        });
        d.addEventListener('drop', e => {
            const f = destino(e);
            if (!state.arrastra) return;
            // Soltar el nombre sobre un campo de texto no debe escribirlo ahí.
            e.preventDefault();
            const persona = state.arrastra;
            finArrastre();
            if (f) asignarA(f.dataset.ck, persona, true);
        });
        d.addEventListener('dragover', e => { const z = !state.arrastra && e.target.closest && e.target.closest('#seg-drop'); if (z) { e.preventDefault(); z.classList.add('is-over'); } });
        d.addEventListener('dragleave', e => { const z = e.target.closest && e.target.closest('#seg-drop'); if (z) z.classList.remove('is-over'); });
        d.addEventListener('drop', e => {
            const z = e.target.closest && e.target.closest('#seg-drop');
            if (!z) return;
            e.preventDefault();
            z.classList.remove('is-over');
            recibirArchivos(Array.from(e.dataTransfer.files || []));
        });
        $('seg-file').addEventListener('change', e => {
            const destino = state.subirA;
            state.subirA = null;
            // Copia de la lista: al vaciar el campo, el navegador vacía también la
            // original, y quien la lea después de una espera no encuentra nada.
            const files = Array.from(e.target.files || []);
            e.target.value = '';
            if (!files.length) return;
            if (destino) subirArchivosSubtarea(destino, files); else recibirArchivos(files);
        });

        $('seg-confirm').addEventListener('click', e => {
            const b = e.target.closest('[data-cf]');
            const campo = $('seg-cf-campo');
            if (b && b.dataset.cf === 'si' && campo && campo.dataset.requerido && !campo.value.trim()) {
                campo.classList.add('is-falta');
                campo.focus();
                return;
            }
            if (b) { cerrarConfirmar(b.dataset.cf === 'si' ? 'si' : b.dataset.cf === 'alterno' ? 'alterno' : false); return; }
            if (e.target === e.currentTarget) cerrarConfirmar(false);
        });
        $('seg-modal').addEventListener('click', e => {
            if (state.entrega) {
                const be = e.target.closest('[data-ent]');
                if (e.target === e.currentTarget || (be && be.dataset.ent === 'cancelar')) { terminarEntrega(false); return; }
                if (be && be.dataset.ent === 'entregar') { confirmarEntrega(); return; }
                if (be && be.dataset.ent === 'archivo') { $('seg-ent-file')?.click(); return; }
                const q = e.target.closest('[data-ent-quitar]');
                if (q) {
                    const a = state.entrega.archivos.splice(+q.dataset.entQuitar, 1)[0];
                    if (a && a.url && URL.revokeObjectURL) URL.revokeObjectURL(a.url);
                    pintarEntrega();
                }
                return;
            }
            const hf = e.target.closest('[data-hist-f]');
            if (hf && state.hist) { state.hist.filtro = hf.dataset.histF; cargarHistorial(); return; }
            const hv = e.target.closest('[data-hist-ver]');
            if (hv && state.hist) {
                const k = hv.dataset.histVer;
                if (state.hist.abiertos.has(k)) state.hist.abiertos.delete(k); else state.hist.abiertos.add(k);
                pintarHistorial();
                return;
            }
            if (e.target.closest('[data-hist-mas]') && state.hist) { cargarHistorial(true); return; }
            const ha = e.target.closest('[data-hist-abrir]');
            if (ha) { const m = $('seg-modal'); m.hidden = true; m.innerHTML = ''; state.hist = null; abrirTarea(ha.dataset.histAbrir); return; }
            const opRep = e.target.closest('[data-rep]');
            if (opRep && state.reporte) {
                state.reporte[opRep.dataset.rep] = opRep.dataset.rv;
                if (opRep.dataset.rep === 'periodo' && opRep.dataset.rv === 'libre' && !state.reporte.desde) state.reporte.desde = C.sumarDias(hoy(), -29);
                pintarResumenOpciones();
                return;
            }
            const fmt = e.target.closest('[data-rep-fmt]');
            if (fmt) { descargarResumen(fmt.dataset.repFmt, fmt); return; }
            const dup = e.target.closest('[data-dup]');
            if (dup) { terminarDuplicado(dup.dataset.dup === 'abrir' ? 'abrir:' + dup.dataset.dupId : dup.dataset.dup); return; }
            if (resolverDuplicado && (e.target === e.currentTarget || e.target.closest('[data-m="cerrar"]'))) { terminarDuplicado('cancelar'); return; }
            if (e.target.closest('[data-m="nueva"]')) { e.currentTarget.hidden = true; e.currentTarget.innerHTML = ''; nuevaTarea(); return; }
            if (e.target === e.currentTarget || e.target.closest('[data-m="cerrar"]')) { e.currentTarget.hidden = true; e.currentTarget.innerHTML = ''; return; }
            const pend = e.target.closest('[data-acc-pend]');
            if (pend) { elegirPendiente(+pend.dataset.accPend); return; }
            const cuenta = e.target.closest('[data-acc-cuenta]');
            if (cuenta) { elegirCuenta(+cuenta.dataset.accCuenta); return; }
            if (!e.target.closest('.seg-acc-add, #seg-acc-sugs')) cerrarSugCuentas();
            if (e.target.closest('[data-m="agregar"]')) { agregarAcceso(); return; }
            if (e.target.closest('[data-m="completar"]')) { completarAreas(); return; }
            if (e.target.closest('[data-m="limpiar-bajas"]')) { limpiarBajas(); return; }
            if (e.target.closest('[data-m="usar-sugerida"]')) { const h = $('seg-acc-hint'); if (h && $('seg-acc-area')) { $('seg-acc-area').value = h.dataset.valor || ''; state.acceso.areaTocada = false; sugerirAreaNueva(); } return; }
            const ap = e.target.closest('[data-acc-aplicar]');
            if (ap) { guardarArea(ap.dataset.accAplicar, { subdireccion: ap.dataset.sd, gerencia: ap.dataset.ger }).then(ok => ok && cargarAcceso()); return; }
            const q = e.target.closest('[data-acc-quitar]');
            if (q) {
                confirmar({
                    tono: 'peligro', icono: 'user-slash', iconoAceptar: 'user-minus',
                    titulo: '¿Quitar el acceso?',
                    texto: '<b>' + esc(q.dataset.accQuitar) + '</b> dejará de ver Seguimiento en el menú y la base ya no le entregará las tareas.',
                    aceptar: 'Quitar acceso',
                }).then(ok => ok === 'si' && sb().then(c => c.from('seguimiento_acceso').delete().eq('email', q.dataset.accQuitar)).then(r => {
                    if (r.error) toast('No se pudo quitar: ' + errTxt(r.error), 'error'); else { toast('Acceso retirado.', 'ok'); cargarAcceso(); }
                }));
            }
        });
        $('seg-modal').addEventListener('change', e => {
            if (e.target.id === 'seg-ent-file') { agregarArchivosEntrega(e.target.files); e.target.value = ''; return; }
            if (e.target.dataset.repF && state.reporte) { state.reporte[e.target.dataset.repF] = e.target.value; pintarResumenOpciones(); return; }
            if (e.target.id === 'seg-acc-area') { state.acceso.areaTocada = true; sugerirAreaNueva(); return; }
            const ar = e.target.closest('[data-acc-area]');
            if (ar) { guardarArea(ar.dataset.accArea, leerArea(ar.value)).then(ok => ok && cargarAcceso()); return; }
            const su = e.target.closest('[data-acc-supl]');
            if (su) {
                const email = su.dataset.accSupl;
                const valor = su.value || null;
                sb().then(c => c.from('seguimiento_acceso').update({ suplente_email: valor }).eq('email', email)).then(r => {
                    if (r.error) { toast('No se cambió el suplente: ' + errTxt(r.error), 'error'); cargarAcceso(); return; }
                    const op = su.options[su.selectedIndex];
                    toast(valor ? 'Suplente de ' + email.split('@')[0] + ': ' + (op ? op.textContent : valor) + '. Desde la próxima vez que entre.'
                        : email.split('@')[0] + ' ya no tiene suplente.', 'ok');
                    cargarAcceso();
                });
                return;
            }
            const v = e.target.closest('[data-acc-valida]');
            if (v) {
                const email = v.dataset.accValida;
                const si = v.checked;
                const deAdmin = v.dataset.accAdmin === '1';
                const esYoMismo = String(email).toLowerCase() === String(usuario().email || '').toLowerCase();
                sb().then(c => c.from('seguimiento_acceso').update(deAdmin ? { admin_valida: si } : { puede_validar: si }).eq('email', email)).then(r => {
                    if (r.error) { v.checked = !si; toast('No se cambió: ' + errTxt(r.error), 'error'); return; }
                    if (deAdmin && esYoMismo) { state.adminValida = si; renderPronto(); }
                    const quien = esYoMismo ? 'Tú' : email.split('@')[0];
                    toast(deAdmin
                        ? (si ? quien + (esYoMismo ? ' vuelves a validar' : ' vuelve a validar') + ' las tareas entregadas.'
                            : quien + (esYoMismo ? ' ya no validas' : ' ya no valida') + ' tareas: ' + (esYoMismo ? 'sigues' : 'sigue') + ' siendo Admin.')
                        : si ? email.split('@')[0] + ' ya puede validar las tareas de su área. Se aplica cuando vuelva a entrar.'
                        : email.split('@')[0] + ' ya no valida tareas.', 'ok');
                    cargarAcceso();
                });
                return;
            }
            const s = e.target.closest('[data-acc-rol]');
            if (!s) return;
            sb().then(c => c.from('seguimiento_acceso').update({ rol: s.value }).eq('email', s.dataset.accRol)).then(r => {
                if (r.error) toast('No se cambió el rol: ' + errTxt(r.error), 'error');
                else { toast('Rol actualizado.', 'ok'); cargarAcceso(); }   // un admin ve todo: su área se bloquea
            });
        });
        let tSugerir = 0;
        $('seg-modal').addEventListener('input', e => {
            if (e.target.id === 'seg-ent-nota' && state.entrega) {
                clearTimeout(state.entrega.tPrev);
                state.entrega.tPrev = setTimeout(pintarEntrega, 250);
                return;
            }
            if (e.target.id === 'seg-hist-q' && state.hist) { state.hist.q = e.target.value; pintarHistorial(); return; }
            if (e.target.id !== 'seg-acc-user' && e.target.id !== 'seg-acc-nombre') return;
            state.acceso.q = e.target.value;
            state.acceso.sugIdx = -1;
            pintarSugCuentas();
            clearTimeout(tSugerir);
            tSugerir = setTimeout(sugerirAreaNueva, 250);
        });
        $('seg-modal').addEventListener('keydown', e => {
            if (!e.target.closest('.seg-acc-add input')) return;
            const abiertas = !$('seg-acc-sugs')?.hidden && state.acceso.sugLista.length;
            if (abiertas && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); moverSugCuentas(e.key === 'ArrowDown' ? 1 : -1); return; }
            if (!$('seg-acc-sugs')?.hidden && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrarSugCuentas(); return; }
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (abiertas && state.acceso.sugIdx >= 0) elegirCuenta(state.acceso.sugIdx);
            else agregarAcceso();
        });

        // Cerrar el menú flotante al hacer clic fuera, al desplazarse o al cambiar el tamaño.
        document.addEventListener('mousedown', e => {
            const m = state.menu;
            if (m && !m.el.contains(e.target) && !m.anchor.contains(e.target)) cerrarMenu();
        }, true);
        window.addEventListener('resize', cerrarMenu);
        document.addEventListener('scroll', e => {
            if (state.menu && !state.menu.el.contains(e.target)) cerrarMenu();
        }, true);
    }

    function accionPanel(accion, el) {
        const dr = state.dr;
        const t = tareaDelPanel();
        if (!dr || !t) return;
        switch (accion) {
            case 'cerrar': return cerrarDrawer();
            case 'crear': return crearDesdePanel();
            case 'crear-otra': return crearDesdePanel({ otra: true });
            // Alta rápida: cada dato con un clic.
            case 'q-sd': {
                const sd = C.SUBDIR[el.dataset.v];
                const patch = { subdireccion: el.dataset.v };
                if (t.gerencia && sd && !sd.gerencias.includes(t.gerencia)) patch.gerencia = null;
                cambiarDesdePanel(patch);
                return autoSubdirector();
            }
            case 'q-fecha': return cambiarDesdePanel({ fecha_limite: t.fecha_limite === el.dataset.v ? null : el.dataset.v });
            case 'q-prio': return cambiarDesdePanel({ prioridad: el.dataset.v });
            case 'q-clase': return cambiarDesdePanel({ clase: el.dataset.v });
            case 'detalles': dr.detalles = !dr.detalles; pintarDrawer(); return;
            case 'datos': flushTextos(); dr.datos = !dr.datos; pintarDrawer(); return;
            case 'ver-datos': return verDatosTarea(el.dataset.ir);
            case 'subs': dr.subsAbiertas = true; pintarDrawer(); $('seg-ck-nuevo')?.focus(); return;
            case 'pista-ok': state.guiaOculta = true; guardarPrefs(); pintarDrawer(); return;
            case 'whatsapp': return recordar(t.id, el);
            case 'estatus': return menuEstatus(el, t, v => cambiarDesdePanel({ estatus: v }));
            case 'prioridad': return menuPrioridad(el, t, v => cambiarDesdePanel({ prioridad: v }));
            case 'subdireccion':
                return menuSimple(el, 'Subdirección', C.SUBDIRECCIONES.filter(s => C.subdireccionesPermitidas(state.area).includes(s.clave))
                    .map(s => ({ valor: s.clave, texto: s.nombre, icono: s.icono, color: s.color })), t.subdireccion, v => {
                    const sd = C.SUBDIR[v];
                    const patch = { subdireccion: v };
                    if (t.gerencia && sd && !sd.gerencias.includes(t.gerencia)) patch.gerencia = null;
                    cambiarDesdePanel(patch);
                    autoSubdirector();
                });
            case 'gerencia': {
                const sd = C.SUBDIR[t.subdireccion];
                if (!sd) { toast('Primero elige la subdirección.', 'info'); return; }
                // Un gerente sólo elige entre su gerencia y toda la subdirección.
                const perm = C.gerenciasPermitidas(state.area, t.subdireccion);
                const ops = perm.opciones.map(g => (g ? { valor: g, texto: g, icono: 'building' } : { valor: '', texto: 'Sin gerencia (toda la subdirección)', icono: 'minus' }));
                return abrirMenu(el, {
                    titulo: 'Gerencia · ' + sd.corto, buscar: perm.libre ? 'Buscar o escribir otra área…' : 'Buscar…', ancho: 320,
                    items: ops.map(o => Object.assign({ sel: (t.gerencia || '') === o.valor, fijo: !o.valor }, o)),
                    alElegir: v => cambiarDesdePanel({ gerencia: v || null }),
                    libre: perm.libre ? texto => cambiarDesdePanel({ gerencia: texto }) : null,
                });
            }
            case 'responsable': return menuResponsable(el, t, p => cambiarDesdePanel(patchResponsable(t, p)));
            case 'otro-agregar': return menuResponsable(el, t, p => agregarOtro(t, p), { otro: true });
            case 'otro-quitar': return cambiarDesdePanel({ corresponsables: otrosDe(t).filter((_, i) => i !== +el.dataset.i) });
            case 'otro-nota': return notaDeOtro(el, t, +el.dataset.i);
            case 'clase':
                return menuSimple(el, '¿En qué espacio va?', C.CLASES.map(x => ({ valor: x.clave, texto: x.nombre, sub: x.ayuda, icono: x.icono })), C.claseDe(t), v => {
                    if (v === C.claseDe(t)) return;
                    cambiarDesdePanel({ clase: v });
                    if (dr.modo === 'editar') toast('Se movió a ' + (v === 'diaria' ? 'Diarias' : 'Agenda') + '.', 'ok', { texto: 'Ir allá', fn: () => cambiarEspacio(v) });
                });
            case 'tipo': return menuSimple(el, 'Tipo', C.TIPOS.map(x => ({ valor: x.clave, texto: x.nombre, icono: x.icono })), t.tipo, v => cambiarDesdePanel({ tipo: v }));
            case 'recurrencia': return menuRepeticion(el, t);
            case 'completar': return alternarHecha(t);
            case 'validar': return validarTarea(t);
            case 'regresar': return regresarTarea(t);
            case 'incompleta': return marcarIncompleta(t);
            case 'retirar': return retirarEntrega(t);
            case 'reabrir': return actualizar(t.id, { estatus: 'pendiente' });
            case 'aviso':
                return menuSimple(el, 'Avisar antes del vencimiento', AVISOS.map(n => ({ valor: n, texto: n === 0 ? 'El mismo día' : plural(n, 'día antes', 'días antes'), icono: 'bell' })), +t.aviso_dias, v => cambiarDesdePanel({ aviso_dias: v }));
            case 'tab':
                dr.tab = el.dataset.tab;
                document.querySelectorAll('#seg-drawer .seg-tab').forEach(b => b.classList.toggle('is-active', b.dataset.tab === dr.tab));
                pintarTab();
                return;
            case 'guia-completa': abrirGuiaCompleta(); return;
            case 'guia': {
                dr.guia = !$('seg-guia');
                pintarDrawer();
                if (dr.guia) $('seg-drawer').querySelector('.seg-dr-body').scrollTop = 0;
                return;
            }
            case 'comentar': return enviarComentario();
            // js/seguimiento-extra.js
            case 'mencionar': return extra.mencionar();
            case 'pr-pedir': return extra.pedir(t);
            case 'pr-responder': return extra.responder(t);
            case 'pr-aprobar': el.disabled = true; return extra.aprobar(t).then(ok => { if (!ok) el.disabled = false; });
            case 'pr-retirar': el.disabled = true; return extra.retirar(t).then(ok => { if (!ok) el.disabled = false; });
            case 'plantillas': return extra.elegirPlantilla();
            case 'detener': return detenerTarea(t);
            case 'destrabar': return destrabarTarea(t);
            case 'subir': state.subirA = null; return $('seg-file').click();
            case 'quitar-pendiente':
                dr.archivos = (dr.archivos || []).filter((_, k) => k !== +el.dataset.i);
                pintarEvidenciasPendientes();
                return;
            case 'mas': {
                const items = [
                    { valor: 'copiar', texto: 'Copiar mensaje de recordatorio', icono: 'copy' },
                    { valor: 'duplicar', texto: 'Duplicar tarea', icono: 'clone' },
                ];
                if (state.conPlazo && puedeEditar()) items.push({ valor: 'plantilla', texto: 'Guardar como plantilla', icono: 'layer-group' });
                if (puedeEditar() && C.estaAbierta(t)) items.push({ valor: 'cancelar', texto: 'Marcar como cancelada', icono: 'ban' });
                if (puedeEliminar()) items.push({ sep: true }, { valor: 'eliminar', texto: 'Eliminar definitivamente', icono: 'trash', peligro: true });
                return abrirMenu(el, {
                    items, ancho: 240,
                    alElegir: v => {
                        if (v === 'copiar') {
                            const txt = C.mensajeWhatsApp(t, hoy(), usuario().nombre);
                            (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject())
                                .then(() => toast('Mensaje copiado.', 'ok'), () => toast('No se pudo copiar.', 'error'));
                        } else if (v === 'duplicar') duplicar(t.id);
                        else if (v === 'plantilla') extra.guardarPlantilla(t);
                        else if (v === 'cancelar') actualizar(t.id, { estatus: 'cancelada' });
                        else if (v === 'eliminar') eliminarTarea(t.id);
                    },
                });
            }
            default:
        }
    }

    /* ¿Se repite? Las opciones de siempre y "Personalizado": cada N meses o años. */
    function patchRepeticion(t, r) {
        const patch = { recurrencia: r.recurrencia };
        // Sólo se manda recurrencia_meses si hace falta: así funciona aunque la
        // base todavía no tenga la columna (db/seguimiento_recurrencia_personalizada.sql).
        if (r.recurrencia === C.PERSONALIZADA || t.recurrencia_meses != null) patch.recurrencia_meses = r.recurrencia_meses;
        return patch;
    }

    function menuRepeticion(anchor, t) {
        const actual = C.mesesRecurrencia(t);
        const siguiente = clave => { const f = C.fechaSiguiente(Object.assign({}, t, { recurrencia: clave, recurrencia_meses: null }), hoy()); return f ? 'Siguiente: ' + C.fechaCorta(f) : ''; };
        // Primero lo que más se usa en cada espacio: rutinas en Diarias, ciclos largos en Agenda.
        const porDias = C.RECURRENCIAS.filter(r => r.dias);
        const porMeses = C.RECURRENCIAS.filter(r => r.meses);
        const orden = [C.RECURRENCIAS[0]].concat(C.claseDe(t) === 'diaria' ? porDias.concat(porMeses) : porMeses.concat(porDias));
        const items = orden.map(r => ({ valor: r.clave, texto: r.nombre, icono: r.clave === 'ninguna' ? 'minus' : 'repeat', sub: siguiente(r.clave),
            sel: t.recurrencia === r.clave }));
        items.push({ sep: true });
        items.push({ valor: '__otro__', texto: t.recurrencia === C.PERSONALIZADA ? C.textoCada(actual) + ' (personalizado)' : 'Personalizado…',
            sub: t.recurrencia === C.PERSONALIZADA ? siguiente(actual) : 'Cada cierto número de meses o años', icono: 'sliders', sel: t.recurrencia === C.PERSONALIZADA });
        abrirMenu(anchor, {
            titulo: '¿Cada cuándo se repite?', ancho: 250, items,
            alElegir: v => {
                if (v === '__otro__') { menuRepeticionPersonalizada(anchor, t); return; }
                cambiarDesdePanel(patchRepeticion(t, { recurrencia: v, recurrencia_meses: null }));
            },
        });
    }

    function menuRepeticionPersonalizada(anchor, t) {
        const actual = C.mesesRecurrencia(t) || 18;
        const enAnios = actual % 12 === 0;
        abrirMenu(anchor, {
            titulo: 'Repetir cada…', ancho: 270,
            html: '<div class="seg-rep">' +
                '<input type="number" class="seg-rep-n" min="1" max="240" value="' + (enAnios ? actual / 12 : actual) + '" aria-label="Cantidad">' +
                '<select class="seg-rep-u" aria-label="Unidad"><option value="meses"' + (enAnios ? '' : ' selected') + '>meses</option><option value="anios"' + (enAnios ? ' selected' : '') + '>años</option></select></div>' +
                '<div class="seg-rep-prev"></div>' +
                '<div class="seg-rep-acc"><button type="button" class="seg-btn seg-btn-sm" data-rep="volver">Volver</button>' +
                '<button type="button" class="seg-btn seg-btn-sm seg-btn-primary" data-rep="ok"><i class="fas fa-check"></i>Aplicar</button></div>',
            montar(el) {
                const n = el.querySelector('.seg-rep-n'), u = el.querySelector('.seg-rep-u'), prev = el.querySelector('.seg-rep-prev');
                const meses = () => (parseInt(n.value, 10) || 0) * (u.value === 'anios' ? 12 : 1);
                const pintar = () => {
                    const m = meses();
                    if (m < 1 || m > C.MAX_MESES) { prev.className = 'seg-rep-prev is-mal'; prev.textContent = 'De 1 mes a 20 años.'; return; }
                    prev.className = 'seg-rep-prev';
                    prev.innerHTML = esc(C.textoCada(m)) + (t.fecha_limite ? ' · siguiente: <b>' + esc(C.fechaLarga(C.sumarMeses(t.fecha_limite, m))) + '</b>' : '');
                };
                const aplicar = () => {
                    const m = meses();
                    if (m < 1 || m > C.MAX_MESES) { n.focus(); return; }
                    cerrarMenu();
                    cambiarDesdePanel(patchRepeticion(t, C.recurrenciaDeMeses(m)));
                };
                n.addEventListener('input', pintar);
                u.addEventListener('change', pintar);
                n.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); aplicar(); } });
                el.querySelector('[data-rep="ok"]').addEventListener('click', aplicar);
                el.querySelector('[data-rep="volver"]').addEventListener('click', () => menuRepeticion(anchor, t));
                pintar();
                setTimeout(() => { n.focus(); n.select(); }, 30);
            },
        });
    }

    /* ==========================================================================
       Tooltips
       Uno solo para todo el módulo, colgado del portal: oscuro, con título,
       detalle, atajo e ícono, flecha hacia el elemento y un retraso corto que
       desaparece al pasar de uno a otro. En pantallas táctiles no se usan.
       ========================================================================== */
    const tipEdo = { objetivo: null, timer: 0, visibleHasta: 0 };

    function pintarTip(obj) {
        const el = $('seg-tip');
        if (!el || !obj || !obj.isConnected || !obj.dataset.tip) return;
        const d = obj.dataset;
        const ico = d.tipIco ? '<i class="' + (d.tipIco.includes(' ') ? d.tipIco : 'fas fa-' + d.tipIco) + '"></i>' : '';
        el.innerHTML = '<div class="seg-tip-h">' + (d.tipC ? '<span class="seg-tip-dot" style="--c:' + esc(d.tipC) + '"></span>' : ico) +
            '<span>' + esc(d.tip) + '</span>' + (d.tipKbd ? '<kbd>' + esc(d.tipKbd) + '</kbd>' : '') + '</div>' +
            (d.tipSub ? '<div class="seg-tip-sub">' + esc(d.tipSub) + '</div>' : '');
        el.hidden = false;
        el.classList.remove('is-on');
        const r = obj.getBoundingClientRect();
        const w = el.offsetWidth, h = el.offsetHeight;
        let top = r.top - h - 10;
        const abajo = top < 8;
        if (abajo) top = r.bottom + 10;
        const centro = r.left + r.width / 2;
        const left = Math.max(8, Math.min(centro - w / 2, window.innerWidth - w - 8));
        el.style.left = left + 'px';
        el.style.top = top + 'px';
        el.style.setProperty('--flecha', Math.max(12, Math.min(w - 12, centro - left)) + 'px');
        el.classList.toggle('is-abajo', abajo);
        raf(() => el.classList.add('is-on'));
    }

    function ocultarTip() {
        clearTimeout(tipEdo.timer);
        const el = $('seg-tip');
        if (el && !el.hidden) { el.hidden = true; el.classList.remove('is-on'); tipEdo.visibleHasta = Date.now(); }
        tipEdo.objetivo = null;
    }

    function conectarTips() {
        const tactil = window.matchMedia && window.matchMedia('(hover: none)').matches;
        const buscarObj = n => (n && n.closest ? n.closest('.seg-root [data-tip]') : null);
        if (!tactil) {
            document.addEventListener('mouseover', e => {
                const obj = buscarObj(e.target);
                if (obj === tipEdo.objetivo) return;
                ocultarTip();
                if (!obj) return;
                tipEdo.objetivo = obj;
                // Recién visto otro: aparece casi de inmediato, como al recorrer una barra.
                const espera = Date.now() - tipEdo.visibleHasta < 350 ? 40 : 380;
                tipEdo.timer = setTimeout(() => { if (tipEdo.objetivo === obj) pintarTip(obj); }, espera);
            });
            document.addEventListener('mouseout', e => {
                const obj = tipEdo.objetivo;
                if (obj && !obj.contains(e.relatedTarget)) ocultarTip();
            });
        }
        // Con teclado: al llegar con Tab se explica igual.
        document.addEventListener('focusin', e => {
            const obj = buscarObj(e.target);
            if (!obj || obj !== e.target) return;
            try { if (!obj.matches(':focus-visible')) return; } catch (_) { /* sin :focus-visible */ }
            tipEdo.objetivo = obj;
            pintarTip(obj);
        });
        document.addEventListener('focusout', () => ocultarTip());
        ['mousedown', 'wheel', 'keydown'].forEach(ev => document.addEventListener(ev, () => ocultarTip(), true));
        document.addEventListener('scroll', () => ocultarTip(), true);
    }

    /* ==========================================================================
       Modo junta y «Tus pendientes de hoy» (js/seguimiento-junta.js). Aquí sólo
       se le pasa el puente: usa estas mismas funciones, con sus permisos, sus
       avisos y su bitácora.
       ========================================================================== */
    let junta = null;
    function obtenerJunta() {
        if (!junta && window.SeguimientoJunta) {
            junta = window.SeguimientoJunta.crear({
                C, esc, recortar, hoy, tip, avatar, toast, buscar, recordar, abrirTarea, abrirArchivo,
                tareas: tareasAgenda,
                todas: () => state.tareas,
                areas: () => C.subdireccionesPermitidas(state.area),
                responsables: t => todosResp(t).map(x => ({ persona: personaDe(x), texto: x.responsable, sub: x.responsable_nombre || '' })),
                yo: () => usuario().nombre,
                soyYo, meToca, esMiTurno, puedeValidar, puedeEditar, puedeCambiarLimite, noLimite: NO_LIMITE,
                conIncompleta: () => Boolean(state.conIncompleta),
                quienValida: t => { const p = pasoActual(t); return p ? p.nombre || p.area || '' : ''; },
                menuFecha: (anchor, t, cb) => menuFecha(anchor, t, 'fecha_limite', cb),
                cambiarFecha: (t, iso) => actualizar(t.id, { fecha_limite: iso }),
                validar: validarTarea,
                terminar: t => alternarHecha(t),
                // El motivo que se escribió ('' si no pusieron), o false si no se hizo.
                regresar: async t => ((await regresarTarea(t)) ? String(ultimoCampo || '').trim() : false),
                incompleta: async t => ((await marcarIncompleta(t)) ? String(ultimoCampo || '').trim() : false),
                acuerdo: async t => {
                    const ok = await confirmar({
                        tono: 'info', icono: 'comment-dots', iconoAceptar: 'check', titulo: 'Anotar un acuerdo',
                        texto: 'Queda como comentario en la tarea, con tu nombre.', tarjeta: tarjetaTarea(t),
                        campo: { placeholder: 'Ej. Se acordó entregarlo con el oficio de la aerolínea…', requerido: true, etiqueta: 'Acuerdo' },
                        alterno: { titulo: '¿Es algo por hacer?', texto: 'Hazlo tarea: le pones responsable y fecha aquí mismo.', boton: 'Crear tarea', icono: 'plus' },
                        aceptar: 'Guardar acuerdo', cancelar: 'Cancelar',
                    });
                    if (ok === 'alterno') { tareaDeAcuerdo(t, String(ultimoCampo || '').trim()); return false; }
                    if (ok !== 'si') return false;
                    const hecho = await comentarEn(t, '🤝 Acuerdo de la junta: ' + String(ultimoCampo || '').trim());
                    toast(hecho ? 'Acuerdo anotado en la tarea.' : 'No se pudo guardar el acuerdo.', hecho ? 'ok' : 'error');
                    return hecho;
                },
                pdf: o => exportarPDF({ html: o.html, pie: o.pie, meta: { archivo: o.archivo } }),
                ocupado: () => Boolean((visor && visor.abierto()) || state.dr || state.menu || resolverConfirmar || ($('seg-modal') && !$('seg-modal').hidden)),
            });
        }
        return junta;
    }
    /** Un acuerdo de la junta que es algo por hacer: la tarea nueva, con de dónde salió. */
    function tareaDeAcuerdo(t, texto) {
        nuevaTarea({
            titulo: texto.slice(0, C.LIMITES.titulo), tipo: 'compromiso', clase: 'agenda', subdireccion: t.subdireccion, gerencia: t.gerencia || '', fecha_limite: null, aviso_dias: 3,
            descripcion: 'Acuerdo de la junta del ' + C.fechaLarga(hoy()) + ', al revisar ' + C.folio(t) + ' «' + t.titulo + '».',
        });
        if (state.dr && state.dr.modo === 'crear') state.dr.acuerdoDe = t.id;
    }

    /* ==========================================================================
       Prórrogas, menciones, plantillas, pasar pendientes y la invitación a los
       avisos (js/seguimiento-extra.js). El mismo trato que con la junta: usa
       estas funciones, con sus permisos y su bitácora.
       ========================================================================== */
    let extra = null;
    function obtenerExtra() {
        if (!extra && window.SeguimientoExtra) {
            extra = window.SeguimientoExtra.crear({
                C, esc, recortar, plural, hoy, hace, tip, toast, avatar, confirmar, tarjetaTarea, sb, mensajeError, usuario,
                tareas: () => state.tareas,
                personas: () => state.personas,
                tareaDelPanel, todosResp, itemResponsable, puedeValidar, puedeEditar, esAdmin, puedeCambiarLimite,
                listo: () => Boolean(state.conPlazo),
                abrirMenu, menuResponsable, abrirTarea, nuevaTarea, menuAvisos, activarAvisos, bitacora,
                /** La fila como quedó en la base: a la lista y al panel abierto. */
                recibir: fila => {
                    const t = buscar(fila.id);
                    if (!t) return;
                    Object.assign(t, fila);
                    alCargo(t);
                    if (state.dr && state.dr.id === t.id) state.dr.actividad = null;
                    renderPronto();
                    pintarDrawerSi(t.id, true);
                },
                filtrar: cambio => {
                    Object.assign(state.filtros, { estatus: [], situacion: '' }, cambio);
                    state.vista = 'lista'; guardarPrefs(); renderTodo(); window.scrollTo({ top: 0, behavior: 'smooth' });
                },
            });
        }
        return extra;
    }
    const puedePedirTiempo = t => Boolean(state.conPlazo && extra.puedePedir(t));

    function abrirJunta() {
        if (!state.cargado) return;
        asegurarPortal();
        const x = obtenerJunta();
        if (x) x.abrir();
    }
    /** El aviso de las 8:00 (o su renglón en la campanita): la lista de lo de hoy. */
    function abrirHoyPendiente() {
        if (!state.hoyPendiente || !state.cargado) return;
        state.hoyPendiente = false;
        asegurarPortal();
        const x = obtenerJunta();
        if (x) x.abrirHoy();
    }
    function irAHoy() {
        state.hoyPendiente = true;
        if (seccionActiva() && state.cargado) { abrirHoyPendiente(); return; }
        const link = $('menu-seguimiento');
        if (link) link.click();
        else if (typeof window.showSection === 'function') window.showSection('seguimiento');
    }

    /* Atajos: N nueva tarea, / buscar, Esc cerrar. Sólo con la sección a la vista. */
    function atajos(e) {
        if (visor && visor.abierto()) { visor.tecla(e); return; }
        if (e.key === 'Escape') {
            if (resolverConfirmar) { cerrarConfirmar(false); e.preventDefault(); return; }
            if (state.menu) { cerrarMenu(); e.preventDefault(); return; }
            const m = $('seg-modal');
            if (m && !m.hidden) { if (state.entrega) terminarEntrega(false); else if (resolverDuplicado) terminarDuplicado('cancelar'); else { m.hidden = true; m.innerHTML = ''; } return; }
            if (state.dr) {
                // Con un comentario o descripción a medio escribir, Esc sólo sale del campo.
                const a = document.activeElement;
                if (a && a.tagName === 'TEXTAREA' && a.value.trim() && $('seg-drawer').contains(a)) { a.blur(); return; }
                cerrarDrawer();
            } else if (junta && junta.abierta()) junta.tecla(e);
            return;
        }
        if (!seccionActiva() || !state.cargado || e.ctrlKey || e.metaKey || e.altKey) return;
        const t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        if (state.dr || document.querySelector('.modal.show')) return;
        // En el modo junta las teclas son suyas (← → V R F).
        if (junta && junta.abierta()) { if (!state.menu && !resolverConfirmar && $('seg-modal').hidden) junta.tecla(e); return; }
        if (e.key === '/') { e.preventDefault(); $('seg-q')?.focus(); }
        if ((e.key === 't' || e.key === 'T') && state.vista === 'cronograma') { e.preventDefault(); alternarTextosGantt(); }
        else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); nuevaTarea(); }
    }

    /* ==========================================================================
       Arranque
       ========================================================================== */
    /* ==========================================================================
       Tablero de mando en el Inicio
       --------------------------------------------------------------------------
       Para directores, subdirectores y gerentes: lo que requiere atención, sin
       entrar al módulo. Vive en el Inicio (dentro de #sidebar-nav, que es la
       pantalla de tarjetas), así que se ve al entrar y se esconde solo al abrir
       cualquier sección. Cada quien ve su parte según el área de su usuario
       (gerencia → subdirección → toda la Dirección) y puede ampliar la vista.
       Lo ven las mismas cuentas que tienen acceso a Seguimiento.
       ========================================================================== */
    const PREF_MANDO = 'aifa_seguimiento_mando_v1';
    const LIMITE_ATENCION = 6;
    const mando = { clave: null, area: undefined, alcanceBase: null, alcance: null, cargadoEn: 0, actualizando: null, pintado: 0, abierto: false };

    const enInicio = () => document.body.classList.contains('navdeck-mode') && !document.body.classList.contains('navdeck-active');

    function asegurarMando() {
        let el = $('seg-mando');
        if (el) return el;
        const nav = $('sidebar-nav');
        if (!nav) return null;
        el = document.createElement('section');
        el.className = 'seg-root seg-mando';
        el.id = 'seg-mando';
        el.hidden = true;
        el.setAttribute('aria-labelledby', 'seg-mando-t');
        // Arriba de Operaciones Totales en la vista de Dirección General; para los
        // demás, justo después de los accesos directos.
        const antes = $('dg-operaciones') || nav.querySelector(':scope > .si-sep');
        nav.insertBefore(el, antes || null);
        el.addEventListener('click', clicMando);
        return el;
    }

    /** El área del usuario (tabla areas), con la de arriba para gerencias fuera de catálogo. */
    async function cargarAreaMando() {
        let clave = '';
        try { clave = String(sessionStorage.getItem('user_area') || '').trim(); } catch (_) { /* nada */ }
        // Al iniciar sesión el área llega un poco después: mientras, la última de esta cuenta.
        const guardada = PREF_MANDO + ':area:' + state.sesion.email;
        try {
            if (clave || mando.areaConfirmada) localStorage.setItem(guardada, clave);
            else clave = localStorage.getItem(guardada) || '';
        } catch (_) { /* sin almacenamiento */ }
        if (mando.clave === clave && mando.area !== undefined) return mando.area;
        mando.clave = clave;
        mando.area = null;
        if (!clave) return null;
        // El nombre del área casi nunca cambia: se guarda una semana para no esperar dos consultas al entrar.
        const enEquipo = PREF_MANDO + ':nombre:' + clave;
        try {
            const g = JSON.parse(localStorage.getItem(enEquipo) || 'null');
            if (g && g.area && g.area.clave === clave && Date.now() - g.en < 7 * 864e5) return (mando.area = g.area);
        } catch (_) { /* se pide a la base */ }
        try {
            const c = await sb();
            const { data } = await c.from('areas').select('id, clave, nombre, nivel, parent_area_id').eq('clave', clave).limit(1);
            const a = data && data[0];
            mando.area = a ? { clave: a.clave, nombre: a.nombre, nivel: a.nivel } : { clave, nombre: clave };
            if (a && a.parent_area_id) {
                const arriba = await c.from('areas').select('clave, nombre, nivel').eq('id', a.parent_area_id).limit(1);
                if (arriba.data && arriba.data[0]) mando.area.padre = arriba.data[0];
            }
            if (a) { try { localStorage.setItem(enEquipo, JSON.stringify({ en: Date.now(), area: mando.area })); } catch (_) { /* sin almacenamiento */ } }
        } catch (_) {
            mando.area = { clave, nombre: clave };
        }
        return mando.area;
    }

    function rolDeAplicacion() {
        try { return sessionStorage.getItem('user_role') || ''; } catch (_) { return ''; }
    }

    function guardarAlcance() {
        try { localStorage.setItem(PREF_MANDO + ':' + state.sesion.email, mando.alcance ? mando.alcance.tipo : ''); } catch (_) { /* nada */ }
    }
    function alcanceGuardado(opciones) {
        try {
            const tipo = localStorage.getItem(PREF_MANDO + ':' + state.sesion.email);
            return opciones.find(o => o.tipo === tipo) || null;
        } catch (_) { return null; }
    }

    /** Carga (si hace falta) y pinta el tablero. Se llama al llegar al Inicio. */
    const mandoCargando = () => Boolean($('seg-mando')?.querySelector('.seg-mando-cargando'));
    const errorMando = el => {
        el.hidden = false;
        el.innerHTML = '<div class="seg-mando-error"><i class="fas fa-circle-exclamation"></i>No se pudieron cargar los pendientes. <button type="button" class="seg-link" data-mando="reintentar">Reintentar</button></div>';
    };
    function actualizarMando(forzar) {
        // Lo pedido a la fuerza (inicio de sesión) no se pierde si había otra carga en curso.
        if (mando.actualizando) { if (forzar) mando.otraVez = true; return mando.actualizando; }
        mando.otraVez = false;
        mando.actualizando = (async () => {
            const el = asegurarMando();
            if (!el) return;
            if (!state.rol || state.rol === 'instalar') { el.hidden = true; el.innerHTML = ''; pintarInsignia(0); return; }
            if (!enInicio()) return;   // se pinta al volver al Inicio
            asegurarPortal();
            if (forzar || !state.cargado || Date.now() - mando.cargadoEn > 2 * 60 * 1000) {
                // La barra con su nombre desde el principio: sólo las cifras se ven cargando.
                if (!el.innerHTML) {
                    el.hidden = false;
                    el.innerHTML = '<div class="seg-mando-barra seg-mando-cargando" aria-busy="true"><span class="seg-mando-logo"><i class="fas fa-list-check"></i></span>' +
                        '<span class="seg-mando-titulo"><b id="seg-mando-t">Pendientes</b><small>Cargando…</small></span><span class="seg-skel"></span></div>';
                }
                const de = state.sesion.email;
                const area = areaRestringida() ? null : cargarAreaMando();   // al mismo tiempo que las tareas
                const ok = await cargar();
                if (de !== state.sesion.email) return;   // salió o cambió de cuenta mientras tanto
                if (!ok) { errorMando(el); return; }
                mando.cargadoEn = Date.now();
                await area;
            }
            const base = areaRestringida() ? state.area : C.alcanceDeArea(await cargarAreaMando(), rolDeAplicacion());
            if (!state.rol) return;
            const cambio = JSON.stringify(base) !== JSON.stringify(mando.alcanceBase);
            mando.alcanceBase = base;
            const opciones = opcionesMando();
            if (cambio || !mando.alcance || !opciones.some(o => o.tipo === mando.alcance.tipo)) mando.alcance = alcanceGuardado(opciones) || opciones[0];
            pintarMando();
        })().catch(e => {
            console.warn('[Seguimiento] Tablero de mando:', e);
            if (mandoCargando()) errorMando($('seg-mando'));
        }).finally(() => {
            mando.actualizando = null;
            // Si la sesión cambió a media carga, se vuelve a pedir con la cuenta que quedó.
            if ((mando.otraVez || mandoCargando()) && state.rol && state.rol !== 'instalar' && enInicio()) actualizarMando(true);
        });
        return mando.actualizando;
    }

    /** Repinta tras cualquier cambio (crear, editar, completar, eliminar). */
    function programarMando() {
        if (mando.pintado || !$('seg-mando') || !hayParaMando()) return;
        mando.pintado = raf(() => { mando.pintado = 0; pintarMando(); });
    }
    // Con las tareas ya traídas alguna vez en esta sesión (olvidarSesion lo regresa a 0).
    const hayParaMando = () => Boolean(state.rol) && (state.cargado || mando.cargadoEn > 0);

    // Con área fija en Seguimiento no hay «Toda la Dirección»: la base no le entrega más.
    const opcionesMando = () => C.alcancesPosibles(mando.alcanceBase).filter(o => !areaRestringida() || o.tipo !== 'todo');

    const nombreAlcance = a => a.tipo === 'gerencia' ? a.gerencia
        : a.tipo === 'subdireccion' ? ((C.SUBDIR[a.subdireccion] || {}).nombre || a.subdireccion)
        : 'Dirección de Operación';
    const etiquetaAlcance = a => a.tipo === 'gerencia' ? 'Mi gerencia' : a.tipo === 'subdireccion' ? 'Mi subdirección' : 'Toda la Dirección';

    function estadoAtencion(x) {
        if (x.situacion === 'vencida') return { txt: -x.dias === 1 ? '1 día de atraso' : -x.dias + ' días de atraso', cls: 'rojo' };
        if (x.situacion === 'vence_hoy') return { txt: 'Vence hoy', cls: 'naranja' };
        if (x.tarea.estatus === 'incompleta') return { txt: 'Incompleta', cls: 'incompleta' };
        if (x.tarea.estatus === 'detenida') return { txt: 'Detenida', cls: 'detenida' };
        const txt = x.dias === 1 ? 'Vence mañana' : 'Vence en ' + x.dias + ' días';
        return { txt, cls: x.situacion === 'a_tiempo' ? 'tiempo' : 'ambar' };
    }

    function pintarInsignia(n) {
        const link = $('menu-seguimiento');
        if (!link) return;
        let b = link.querySelector('.seg-insignia');
        if (!n) { if (b) b.remove(); return; }
        if (!b) { b = document.createElement('span'); b.className = 'seg-insignia'; link.appendChild(b); }
        b.textContent = n > 99 ? '99+' : String(n);
        b.title = plural(n, 'tarea vencida', 'tareas vencidas');
    }

    /* El Inicio es la pantalla de tarjetas: el tablero no puede comérsela. Se
       pinta como una barra del alto de los accesos directos (cifras en chips y
       semáforo en luces); el detalle se despliega debajo sólo cuando se pide. */
    const ABREV = { SSO: 'SSO', SSA: 'SSA', SSC: 'SSC', SI: 'ING', SGE: 'SGE', DO: 'DO' };
    const nivelCumplimiento = p => (p >= 85 ? 'is-bien' : p >= 60 ? 'is-regular' : 'is-mal');

    function pintarMando() {
        const el = $('seg-mando');
        if (!el || !hayParaMando()) return;
        const h = hoy();
        const alc = mando.alcance || C.alcancesPosibles(null)[0];
        // El tablero es de lo que va por Agenda; Diarias tiene su propio acceso.
        const formales = tareasAgenda();
        const r = C.resumenMando(C.filtrarAlcance(formales, alc), h);
        const desglose = C.desgloseMando(formales, alc, h);
        const diariasHoy = state.conDiarias ? C.filtrarAlcance(state.tareas, alc).filter(t => C.claseDe(t) === 'diaria' && C.estaAbierta(t)
            && t.estatus !== 'por_validar' && t.fecha_limite && t.fecha_limite <= h).length : 0;
        const opciones = opcionesMando();
        const verArea = alc.tipo === 'todo';
        // Por validar: las que esperan a quien está conectado (su nivel de la cadena, o lo de siempre).
        const miValidar = state.conValidacion ? C.filtrarAlcance(formales, alc).filter(esMiTurno).length : 0;
        const conValidar = state.conValidacion && (puedeValidar() || miValidar > 0);
        const alDia = !r.vencidas && !r.semana && !r.detenidas && !r.incompletas && !miValidar;
        // Lo siguiente que vence, para que el detalle nunca quede vacío.
        const proximas = r.atencion.length ? [] : C.filtrarAlcance(formales, alc)
            .filter(t => C.estaAbierta(t) && t.fecha_limite && C.diasEntre(h, t.fecha_limite) >= 0)
            .sort((a, b) => (a.fecha_limite < b.fecha_limite ? -1 : 1))
            .slice(0, 4)
            .map(t => ({ tarea: t, situacion: C.situacion(t, h), dias: C.diasEntre(h, t.fecha_limite) }));

        const chip = (filtro, n, uno, varios, cls, ico) => n
            ? '<button type="button" class="seg-mando-chip is-' + cls + '" data-mando="filtro" data-filtro="' + filtro + '"' + tip(plural(n, uno, varios), 'Abrir Seguimiento con sólo éstas.', { ico }) + '>' +
                '<i class="fas fa-' + ico + '"></i><b>' + n + '</b>' + (n === 1 ? uno : varios) + '</button>'
            : '';
        // Recuadro del detalle: ícono, cifra grande y qué es. En cero se ve apagado.
        const stat = (acc, filtro, n, lbl, cls, ico) =>
            '<button type="button" class="seg-mando-stat is-' + cls + (n ? '' : ' is-cero') + '" data-mando="' + acc + '"' + (filtro ? ' data-filtro="' + filtro + '"' : '') + '>' +
              '<span class="seg-mando-stat-ico" aria-hidden="true"><i class="fas fa-' + ico + '"></i></span>' +
              '<span class="seg-mando-stat-txt"><b>' + (n || 0) + '</b><small>' + esc(lbl) + '</small></span></button>';
        const maxAbiertas = Math.max(1, ...desglose.map(d => d.abiertas || 0));

        // Semáforo en luces: sólo en la vista de toda la Dirección (una por subdirección).
        const luces = verArea
            ? '<div class="seg-mando-luces" role="group" aria-label="Semáforo por subdirección">' + desglose.map(d =>
                '<button type="button" class="seg-mando-luz-btn is-' + d.nivel + '" data-mando="area" data-tipo="todo" data-clave="' + esc(d.clave) + '"' +
                  tip(d.nombre, d.abiertas ? plural(d.abiertas, 'abierta', 'abiertas') + (d.vencidas ? ' · ' + d.vencidas + ' vencidas' : '') + (d.porVencer ? ' · ' + d.porVencer + ' por vencer' : '') : 'Sin pendientes', { c: d.color }) +
                  ' aria-label="' + esc(d.nombre) + '"><span class="seg-mando-luz"></span>' + esc(ABREV[d.clave] || d.clave) + '</button>').join('') + '</div>'
            : '';

        const filaAtencion = x => {
            const t = x.tarea;
            const e = estadoAtencion(x);
            const sd = C.SUBDIR[t.subdireccion];
            return '<div class="seg-mando-fila is-' + e.cls + '">' +
                '<span class="seg-mando-luz" aria-hidden="true"></span>' +
                '<button type="button" class="seg-mando-info" data-mando="ver" data-id="' + esc(t.id) + '">' +
                  '<span class="seg-mando-nom"><span class="seg-mando-folio">' + esc(C.folio(t)) + '</span>' + esc(recortar(t.titulo, 70)) + '</span>' +
                  '<span class="seg-mando-meta">' +
                    (verArea && sd ? '<span>' + esc(sd.corto) + '</span>' : (t.gerencia ? '<span>' + esc(t.gerencia) + '</span>' : '')) +
                    '<span>' + esc(responsablesTxt(t) || 'Sin responsable') + '</span></span>' +
                '</button>' +
                '<span class="seg-mando-estado">' + esc(e.txt) + '</span>' +
                (t.responsable ? '<button type="button" class="seg-icon-btn seg-mando-wa" data-mando="whatsapp" data-id="' + esc(t.id) + '"' + tip('Recordar por WhatsApp', 'A ' + t.responsable + ', con lo que falta.', { ico: 'comment' }) + ' aria-label="Recordar por WhatsApp"><i class="fab fa-whatsapp"></i></button>' : '<span class="seg-mando-wa-vacio"></span>') +
                '</div>';
        };

        const tituloDesglose = alc.tipo === 'todo' ? 'Por subdirección' : alc.tipo === 'subdireccion' ? 'Por gerencia' : 'Por responsable';
        const filaDesglose = d => '<button type="button" class="seg-mando-sem is-' + d.nivel + '" data-mando="area" data-tipo="' + alc.tipo + '" data-clave="' + esc(d.clave) + '">' +
            '<span class="seg-mando-luz" aria-hidden="true"></span><span class="seg-mando-sem-nom">' + esc(d.nombre) + '</span>' +
            '<span class="seg-mando-sem-bar" aria-hidden="true"><i style="width:' + Math.round(((d.abiertas || 0) / maxAbiertas) * 100) + '%"></i></span>' +
            '<span class="seg-mando-sem-num">' + (d.vencidas ? '<b class="is-rojo">' + d.vencidas + '</b>' : '') + (d.porVencer ? '<b class="is-ambar">' + d.porVencer + '</b>' : '') +
              '<span>' + (d.abiertas || '—') + '</span></span></button>';
        const filaRenovacion = x => '<button type="button" class="seg-mando-ren' + (x.dias <= 30 ? ' is-pronto' : '') + '" data-mando="ver" data-id="' + esc(x.tarea.id) + '">' +
            '<span class="seg-mando-ren-nom">' + esc(recortar(x.tarea.titulo, 48)) + '</span>' +
            '<span class="seg-mando-ren-dias">' + (x.dias === 0 ? 'hoy' : x.dias === 1 ? 'mañana' : esc(C.fechaCorta(x.tarea.fecha_limite))) + '</span></button>';

        el.hidden = false;
        el.classList.toggle('is-abierto', Boolean(mando.abierto));
        el.innerHTML =
            '<div class="seg-mando-barra">' +
              '<button type="button" class="seg-mando-cabeza" data-mando="toggle" aria-expanded="' + Boolean(mando.abierto) + '" aria-controls="seg-mando-pop">' +
                '<span class="seg-mando-logo' + (r.vencidas ? ' is-alerta' : '') + '"><i class="fas fa-list-check"></i></span>' +
                '<span class="seg-mando-titulo"><b id="seg-mando-t">Pendientes</b><small>' + esc(nombreAlcance(alc)) + '</small></span>' +
              '</button>' +
              '<div class="seg-mando-chips">' +
                (alDia
                    ? '<span class="seg-mando-ok"><i class="fas fa-circle-check"></i>Todo al día</span>'
                    : chip('vencida', r.vencidas, 'vencida', 'vencidas', 'rojo', 'triangle-exclamation') +
                      chip('semana', r.semana, 'vence esta semana', 'vencen esta semana', 'ambar', 'hourglass-half') +
                      chip('incompleta', r.incompletas, 'incompleta', 'incompletas', 'rosa', 'circle-exclamation') +
                      chip('detenida', r.detenidas, 'detenida', 'detenidas', 'naranja', 'circle-pause') +
                      (conValidar ? chip('validar', miValidar, 'por validar', 'por validar', 'cian', 'stamp') : '')) +
                chip('diarias', diariasHoy, 'diaria para hoy', 'diarias para hoy', 'sol', 'sun') +
                '<span class="seg-mando-dato">' +
                  (r.cumplimiento == null ? '' : '<span class="seg-mando-anillo ' + nivelCumplimiento(r.cumplimiento) + '" style="--p:' + r.cumplimiento + '" aria-hidden="true"></span>') +
                  '<span class="seg-mando-dato-txt">' + (r.abiertas ? plural(r.abiertas, 'abierta', 'abiertas') : 'Sin tareas abiertas') +
                  (r.cumplimiento == null ? '' : ' · <b>' + r.cumplimiento + '%</b> a tiempo') + '</span></span>' +
              '</div>' +
              luces +
              '<button type="button" class="seg-mando-toggle" data-mando="toggle" aria-expanded="' + Boolean(mando.abierto) + '" aria-controls="seg-mando-pop">' +
                (mando.abierto ? 'Ocultar' : 'Ver detalle') + '<i class="fas fa-chevron-down"></i></button>' +
            '</div>' +
            '<div class="seg-mando-pop" id="seg-mando-pop" role="region" aria-label="Detalle de pendientes"' + (mando.abierto ? '' : ' hidden') + '>' +
              '<div class="seg-mando-pop-h">' +
                (opciones.length > 1 ? '<div class="seg-mando-alcance" role="group" aria-label="Qué ver">' + opciones.map((o, i) =>
                    '<button type="button" class="' + (o.tipo === alc.tipo ? 'is-on' : '') + '" data-mando="alcance" data-i="' + i + '" aria-pressed="' + (o.tipo === alc.tipo) + '">' + etiquetaAlcance(o) + '</button>').join('') + '</div>'
                  : '<span class="seg-mando-pop-t">' + esc(nombreAlcance(alc)) + '</span>') +
                '<span class="seg-mando-corte"><i class="far fa-calendar" aria-hidden="true"></i>Corte: ' + esc(C.fechaLarga(h)) + '</span>' +
                (puedeEditar() ? '<button type="button" class="seg-btn seg-btn-sm seg-btn-primary" data-mando="instruccion"><i class="fas fa-bullhorn"></i>Dar una instrucción</button>' : '') +
                '<button type="button" class="seg-btn seg-btn-sm" data-mando="abrir">Abrir Seguimiento<i class="fas fa-arrow-right"></i></button>' +
              '</div>' +
              // Las cifras grandes de un vistazo; cada una abre Seguimiento ya filtrado.
              '<div class="seg-mando-stats">' +
                stat('abrir', '', r.abiertas, 'Abiertas', 'acero', 'layer-group') +
                stat('filtro', 'vencida', r.vencidas, r.vencidas === 1 ? 'Vencida' : 'Vencidas', 'rojo', 'triangle-exclamation') +
                stat('filtro', 'semana', r.semana, 'Vencen esta semana', 'ambar', 'hourglass-half') +
                (conValidar ? stat('filtro', 'validar', miValidar, 'Por validar', 'cian', 'stamp') : '') +
                (r.cumplimiento == null ? '' :
                  '<div class="seg-mando-stat is-anillo">' +
                    '<span class="seg-mando-anillo is-grande ' + nivelCumplimiento(r.cumplimiento) + '" style="--p:' + r.cumplimiento + '" aria-hidden="true"><b>' + r.cumplimiento + '%</b></span>' +
                    '<span class="seg-mando-stat-txt"><b>' + r.cumplimiento + '%</b><small>Entregadas a tiempo</small></span></div>') +
              '</div>' +
              '<div class="seg-mando-pop-grid">' +
                '<section class="seg-mando-col seg-mando-card">' +
                  '<h3><i class="fas fa-bell" aria-hidden="true"></i>Requiere atención<span class="seg-mando-n">' + r.atencion.length + '</span>' +
                    (r.atencion.length > LIMITE_ATENCION ? '<button type="button" class="seg-link" data-mando="abrir">Ver todas</button>' : '') + '</h3>' +
                  (r.atencion.length
                      ? '<div class="seg-mando-lista">' + r.atencion.slice(0, LIMITE_ATENCION).map(filaAtencion).join('') + '</div>'
                      : '<p class="seg-mando-vacio"><i class="fas fa-circle-check"></i>Nada vencido, por vencer ni detenido.</p>' +
                        (proximas.length ? '<h3 class="seg-mando-h3-sep"><i class="fas fa-calendar-day" aria-hidden="true"></i>Próximas</h3><div class="seg-mando-lista">' + proximas.map(filaAtencion).join('') + '</div>' : '')) +
                '</section>' +
                '<div class="seg-mando-col seg-mando-col-der">' +
                  '<section class="seg-mando-card">' +
                    '<h3><i class="fas fa-sitemap" aria-hidden="true"></i>' + tituloDesglose + '</h3>' +
                    (desglose.length ? '<div class="seg-mando-semaforo">' + desglose.map(filaDesglose).join('') + '</div>' : '<p class="seg-mando-vacio">Sin tareas abiertas.</p>') +
                  '</section>' +
                  '<section class="seg-mando-card">' +
                    '<h3><i class="fas fa-rotate" aria-hidden="true"></i>Renovaciones · 90 días</h3>' +
                    (r.renovaciones.length ? '<div class="seg-mando-rens">' + r.renovaciones.slice(0, 4).map(filaRenovacion).join('') + '</div>'
                        : '<p class="seg-mando-vacio"><i class="fas fa-shield-halved"></i>Ninguna licencia ni certificado por vencer.</p>') +
                  '</section>' +
                '</div>' +
              '</div>' +
            '</div>';
        // El globo del menú cuenta las vencidas de su propia área.
        pintarInsignia(C.resumenMando(C.filtrarAlcance(formales, mando.alcanceBase || alc), h).vencidas);
    }

    function abrirDetalleMando(si) {
        mando.abierto = Boolean(si);
        pintarMando();
    }

    // Cambió el cargo de alguien en Administración de usuarios: volver a pedir
    // la lista de responsables (la próxima vez que se abra o, si está abierta, ya).
    window.addEventListener('aifa:cargos-cambiaron', () => {
        if (state.personasPromesa) return;
        state.personasCargadas = false;
        if (state.cargado) cargarPersonas();
    });

    // Esc cierra el detalle (si no hay otra ventana del módulo encima).
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && mando.abierto && !state.dr && !resolverConfirmar) abrirDetalleMando(false);
    });

    /** Abre Seguimiento ya filtrado a lo que se estaba viendo. */
    function abrirSeguimiento(cambios) {
        const alc = mando.alcance || {};
        const extra = Object.assign({}, cambios || {});
        const vista = extra.vista;
        delete extra.vista;
        if (state.conDiarias) state.espacio = extra.espacio === 'diaria' ? 'diaria' : 'agenda';
        delete extra.espacio;
        state.filtros = Object.assign({}, state.filtros, {
            texto: alc.tipo === 'gerencia' ? alc.gerencia : '', subdirecciones: alc.subdireccion ? [alc.subdireccion] : [],
            estatus: [], prioridades: [], tipos: [], responsable: '', situacion: '',
        }, extra);
        if (vista) state.vista = vista;
        mando.abierto = false;
        const link = $('menu-seguimiento');
        if (link) link.click();
        else if (typeof window.showSection === 'function') window.showSection('seguimiento');
    }

    function clicMando(e) {
        const b = e.target.closest('[data-mando]');
        if (!b) return;
        e.preventDefault();
        e.stopPropagation();
        const acc = b.dataset.mando;
        if (acc === 'toggle') { abrirDetalleMando(!mando.abierto); return; }
        if (acc === 'ver') { abrirTarea(b.dataset.id); return; }
        if (acc === 'whatsapp') { recordar(b.dataset.id, b); return; }
        if (acc === 'reintentar') { actualizarMando(true); return; }
        if (acc === 'alcance') {
            mando.alcance = opcionesMando()[+b.dataset.i] || mando.alcance;
            guardarAlcance();
            pintarMando();
            return;
        }
        if (acc === 'instruccion') {
            const a = mando.alcance || {};
            nuevaTarea({ tipo: 'orden', clase: 'agenda', subdireccion: a.subdireccion || subdirUnica(), gerencia: a.gerencia || gerenciaPorDefecto() });
            return;
        }
        if (acc === 'abrir') { abrirSeguimiento(); return; }
        if (acc === 'filtro') {
            const f = b.dataset.filtro;
            abrirSeguimiento(f === 'vencida' ? { situacion: 'vencida' } : f === 'semana' ? { situacion: 'por_vencer' }
                : f === 'validar' ? { estatus: ['por_validar'] }
                : f === 'diarias' ? { espacio: 'diaria' }
                : f === 'detenida' ? { estatus: ['detenida'] } : f === 'incompleta' ? { estatus: ['incompleta'] } : f === 'cumplimiento' ? { vista: 'resumen' } : {});
            return;
        }
        if (acc === 'area') {
            const clave = b.dataset.clave;
            if (b.dataset.tipo === 'todo') abrirSeguimiento({ subdirecciones: [clave] });
            else if (b.dataset.tipo === 'subdireccion') abrirSeguimiento({ texto: clave });
            else abrirSeguimiento({ responsable: clave === 'Sin responsable' ? '' : clave });
        }
    }

    function iniciar() {
        const sec = asegurarSeccion();
        if (!sec) return;
        cargarPrefs();
        // Abierta desde un aviso al teléfono: ?seg_tarea=…#seguimiento
        try {
            const u = new URL(location.href);
            const id = u.searchParams.get('seg_tarea');
            if (id && /^[0-9a-f-]{36}$/i.test(id)) {
                state.tareaPendiente = id;
                u.searchParams.delete('seg_tarea');
                history.replaceState(null, '', u.pathname + u.search + u.hash);
            }
            // Desde el resumen de las 8:00: ?seg_hoy=1#seguimiento
            if (u.searchParams.get('seg_hoy')) {
                state.hoyPendiente = true;
                u.searchParams.delete('seg_hoy');
                history.replaceState(null, '', u.pathname + u.search + u.hash);
            }
        } catch (_) { /* sin URL: nada */ }
        if (typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.addEventListener) {
            navigator.serviceWorker.addEventListener('message', ev => {
                const d = ev.data || {};
                if (d.tipo === 'aifa-abrir-hoy') { irAHoy(); return; }
                if (d.tipo !== 'aifa-abrir-tarea' || !d.tarea) return;
                state.tareaPendiente = d.tarea;
                if (seccionActiva() && state.cargado) abrirTareaPendiente();
                else { const link = $('menu-seguimiento'); if (link) link.click(); else if (typeof window.showSection === 'function') window.showSection('seguimiento'); }
            });
        }
        window.addEventListener('aifa:push-cambio', () => pintarBotonAvisos());
        let estabaAbierta = seccionActiva();
        new MutationObserver(() => {
            const abierta = seccionActiva(), seFue = estabaAbierta && !abierta;
            estabaAbierta = abierta;
            if (abierta) { if (!state.cargado || !$('seg-body')) entrar(); else if (state.sucio) renderTodo(); }
            // Sólo al salir de verdad: los permisos también tocan la clase de la sección al
            // iniciar sesión, y eso dejaba la barra del Inicio en los recuadros de carga.
            else if (seFue) {
                if (junta) junta.cerrar();
                if (state.dr) cerrarDrawer(true);
                // Lo de los demás llega en tiempo real; al volver se relee igual, por si algo se perdió.
                state.cargado = false;
            }
        }).observe(sec, { attributes: true, attributeFilter: ['class'] });
        document.addEventListener('keydown', atajos);
        conectarTips();
        asegurarMando();
        let estabaEnInicio = enInicio();
        new MutationObserver(() => {
            const ahora = enInicio();
            if (ahora && !estabaEnInicio) actualizarMando();
            estabaEnInicio = ahora;
        }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        const reRevisar = () => { olvidarSesion(); revisarAcceso().then(() => { if (seccionActiva()) entrar(); actualizarMando(true); }); };
        window.addEventListener('aifa:login', reRevisar);
        // La aplicación confirmó el área de la cuenta: la barra muestra su parte.
        window.addEventListener('aifa:area', () => {
            mando.areaConfirmada = true;
            const poner = () => { if (state.rol && enInicio()) actualizarMando(); };
            if (mando.actualizando) mando.actualizando.then(poner); else poner();
        });
        // Al entrar, salir o cambiar de cuenta se vuelve a revisar el acceso.
        // Fuera del callback (setTimeout): supabase-js se traba si dentro de él
        // se llama a otra función de auth.
        sb().then(c => {
            if (c && c.auth && typeof c.auth.onAuthStateChange === 'function') {
                c.auth.onAuthStateChange((ev, session) => setTimeout(() => {
                    const email = String((session && session.user && session.user.email) || '').toLowerCase();
                    if (ev === 'SIGNED_OUT' || !email) { if (state.sesion.email || state.rol) olvidarSesion(); return; }
                    if (email !== state.sesion.email && !state.revisando) reRevisar();
                }, 0));
            }
        }).catch(() => {});
        // La sesión puede restaurarse un poco después de cargar la página.
        let intentos = 0;
        const probar = () => {
            revisarAcceso().then(rol => {
                if (seccionActiva()) entrar();
                if (rol) actualizarMando();
                if (rol == null && !state.revisado && ++intentos < 6) setTimeout(probar, 1500);
            });
        };
        probar();
        // Las vencidas cambian a medianoche aunque nadie toque nada.
        setInterval(() => { if (state.cargado) renderPronto(); if (enInicio()) actualizarMando(); }, 5 * 60 * 1000);
    }

    // La sección se crea en cuanto carga el script: así existe cuando la
    // aplicación restaura #seguimiento desde la URL.
    asegurarSeccion();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();

    window.seguimientoModule = Object.freeze({
        abrir: abrirTarea,
        nueva: nuevaTarea,
        recargar: () => { state.cargado = false; return entrar(); },
        revisarAcceso,
        // El resumen ejecutivo, para revisarlo sin descargar (pruebas).
        resumen: Object.freeze({ armar: armarReporte, html: htmlReporteEjecutivo, hojas: hojasReporte, libro: libroExcel, pdf: trabajoPDF, css: REP_CSS }),
    });
})();
