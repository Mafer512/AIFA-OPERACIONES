// ═══════════════════════════════════════════════════════════════════
//  AGENDA DE COMITÉS — js/agenda.js
//  Gestión de comités, sesiones y acuerdos del AIFA
// ═══════════════════════════════════════════════════════════════════

/* ── Constantes de colores por área ─────────────────────────────── */
const AG_AREA = {
    // ── Nivel 1 / Dirección General ──────────────────────────────
    DG:      { bg:'#e0f2fe', color:'#0c4a6e', border:'#0ea5e9', name:'Dirección General' },
    // ── Nivel 2 / Direcciones ─────────────────────────────────────
    DO:      { bg:'#ecfdf5', color:'#064e3b', border:'#059669', name:'Dirección de Operación' },
    DPE:     { bg:'#eef2ff', color:'#312e81', border:'#4f46e5', name:'Planeación Estratégica' },
    DCS:     { bg:'#eff6ff', color:'#1e3a8a', border:'#2563eb', name:'Comercial y Servicios' },
    DA:      { bg:'#fffbeb', color:'#78350f', border:'#d97706', name:'Administración' },
    DJ:      { bg:'#fef2f2', color:'#7f1d1d', border:'#ef4444', name:'Dirección Jurídica' },
    // ── Nivel 2 / Entidades especiales ───────────────────────────
    GPE:     { bg:'#f0f9ff', color:'#0369a1', border:'#0284c7', name:'Gerencia de Procesos y Estadística' },
    SMS:     { bg:'#ecfeff', color:'#155e75', border:'#06b6d4', name:'SMS' },
    // ── Nivel 3 / Subdirecciones de DO ───────────────────────────
    'SD-SO': { bg:'#e0f2fe', color:'#075985', border:'#0ea5e9', name:'Subdirección Seg. Operacional' },
    'SD-SA': { bg:'#eef2ff', color:'#3730a3', border:'#6366f1', name:'Subdirección Seg. Aviación' },
    'SD-ING':{ bg:'#f5f3ff', color:'#4c1d95', border:'#8b5cf6', name:'Subdirección de Ingeniería' },
    'SD-SC': { bg:'#f0fdfa', color:'#134e4a', border:'#14b8a6', name:'Subdirección Servicios Conexos' },
    // ── Nivel 3 / Subdirecciones de DPE ──────────────────────────
    'SD-CE':   { bg:'#e0f2fe', color:'#075985', border:'#0ea5e9', name:'Subdirección Coordinación Estratégica' },
    'SD-PROY': { bg:'#ecfeff', color:'#155e75', border:'#06b6d4', name:'Subdirección de Proyectos' },
    'SD-SCPE': { bg:'#cffafe', color:'#164e63', border:'#22d3ee', name:'Subdirección Seguimiento y Control' },
    // ── Nivel 3 / Subdirecciones de DCS ──────────────────────────
    'SD-CYS':  { bg:'#eff6ff', color:'#1e3a8a', border:'#3b82f6', name:'Subdirección Comercial y Servicios' },
    'SD-SAYC': { bg:'#dbeafe', color:'#1d4ed8', border:'#60a5fa', name:'Subdirección Servicios Aeroportuarios' },
    'SD-MYC':  { bg:'#bfdbfe', color:'#1e40af', border:'#93c5fd', name:'Subdirección Movilidad y Calidad' },
    // ── Nivel 3 / Subdirecciones de DA ───────────────────────────
    'SD-RH':   { bg:'#fffbeb', color:'#92400e', border:'#f59e0b', name:'Subdirección Recursos Humanos' },
    'SD-RM':   { bg:'#fef3c7', color:'#78350f', border:'#d97706', name:'Subdirección Recursos Materiales' },
    'SD-RF':   { bg:'#fde68a', color:'#713f12', border:'#b45309', name:'Subdirección Recursos Financieros' },
    'SD-SIS':  { bg:'#faf5ff', color:'#581c87', border:'#a855f7', name:'Subdirección de Sistemas' },
    // ── Nivel 3 / Subdirecciones de DJ ───────────────────────────
    'SD-CONS': { bg:'#fef2f2', color:'#991b1b', border:'#ef4444', name:'Subdirección Consultiva' },
    'SD-CONT': { bg:'#fee2e2', color:'#7f1d1d', border:'#dc2626', name:'Subdirección Contenciosa' },
    'SD-ACORP':{ bg:'#fecaca', color:'#6b2222', border:'#f87171', name:'Subdirección Asuntos Corporativos' },
    // ── Nivel 4 / Gerencias (pueden aparecer en comités) ─────────
    GSO:     { bg:'#f5f3ff', color:'#4c1d95', border:'#7c3aed', name:'Gerencia Seg. Operacional' },
    GC:      { bg:'#fdf2f8', color:'#831843', border:'#db2777', name:'Gerencia de Calidad' },
    UT:      { bg:'#ecfeff', color:'#164e63', border:'#0891b2', name:'Unidad de Transparencia' },
    // ── Fallback ──────────────────────────────────────────────────
    AFAC:    { bg:'#f8fafc', color:'#1e293b', border:'#475569', name:'AFAC / General' },
};

const AG_MONTHS = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const AG_MONTHS_FULL = ['Enero','Febrero','Marzo','Abril','Mayo','Junio',
                        'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

/* ── Estado interno ─────────────────────────────────────────────── */
let _ag = { comites:[], reuniones:[], acuerdos:[], ready:false, activeArea:'all', calMonth: new Date().getMonth(), calYear: new Date().getFullYear() };

/* ── Supabase helper ────────────────────────────────────────────── */
function _agSB() { return window.supabaseClient || window._supabase || null; }

/* ── Carga de datos (lazy, con caché) ──────────────────────────── */
async function _agEnsureData(force) {
    if (_ag.ready && !force) return;

    /* Asegurar cliente Supabase (igual que el resto de la app) */
    if (typeof window.ensureSupabaseClient === 'function') {
        try { await window.ensureSupabaseClient(); } catch (_) {}
    }
    const sb = _agSB();
    if (!sb) { console.warn('[Agenda] Supabase client not available'); return; }

    const [rC, rR] = await Promise.all([
        sb.from('agenda_comites')
          .select('*')
          .eq('activo', true)
          .order('numero'),
        sb.from('agenda_reuniones')
          .select('*')
          .order('fecha_sesion'),
    ]);

    if (rC.error) console.error('[Agenda] comites error:', rC.error);
    if (rR.error) console.error('[Agenda] reuniones error:', rR.error);

    _ag.comites   = rC.data  || [];
    _ag.reuniones = rR.data  || [];
    // Las áreas que agenda quien entró (responsable o rol del área). Sin el SQL nuevo: como antes.
    try {
        const { data: mis, error: eMis } = await sb.rpc('agenda_mis_areas');
        _ag.misAreas = eMis ? null : (Array.isArray(mis) ? mis : []);
    } catch (_) { _ag.misAreas = null; }
    _ag.ready = true;
    console.log(`[Agenda] Loaded: ${_ag.comites.length} comités, ${_ag.reuniones.length} reuniones`);

    /* ── Asegurar user_area antes de renderizar (por si el flujo de login lo
       cargó antes de que las funciones async del re-fetch lo guardaran) ── */
    if (!sessionStorage.getItem('user_area')) {
        try {
            const { data: _authData } = await sb.auth.getUser();
            if (_authData?.user) {
                const { data: _rd } = await sb
                    .from('user_roles').select('role, permissions')
                    .eq('user_id', _authData.user.id).maybeSingle();
                if (_rd) {
                    const _r2 = _rd.role;
                    const _rl = { operacion:'DO', administracion:'DA', planeacion:'DPE', comercial:'DCS', seguridad_op:'GSO', transparencia:'UT', calidad:'GC' };
                    const _gl = ['admin','superadmin','director_general','editor','capturista','lector','viewer','colab_viewer','colab_editor'];
                    const _ua = _rd.permissions?.area || _rl[_r2] || (!_gl.includes(_r2) && _r2 ? _r2 : null);
                    if (_ua) sessionStorage.setItem('user_area', _ua);
                }
            }
        } catch (_) { /* silencioso — no bloquear la carga */ }
    }

    _agShowAdminButtons();
    _agPopulateAreaSelect();
}

/* Populate el <select> de filtro con solo las áreas que tienen datos */
function _agPopulateAreaSelect() {
    const sel = document.getElementById('ag-area-select');
    if (!sel) return;
    const current = sel.value;
    const usedAreas = new Set([
        ..._ag.comites.map(c => c.area),
        ..._ag.reuniones.map(r => r.area),
    ]);
    sel.innerHTML = '<option value="all">Todas las áreas</option>';
    if (_agMisAreas().length && !_agIsAdmin()) {
        const opt = document.createElement('option');
        opt.value = _AG_MIAS;
        opt.textContent = `Sólo mis áreas (${_agMisAreas().join(', ')})`;
        sel.appendChild(opt);
    }
    Object.entries(AG_AREA).forEach(([key, ac]) => {
        if (!usedAreas.has(key)) return;
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = `${ac.name} (${key})`;
        sel.appendChild(opt);
    });
    // Restaurar selección previa si sigue siendo válida
    if (current && (current === 'all' || usedAreas.has(current) || (current === _AG_MIAS && sel.querySelector(`option[value="${_AG_MIAS}"]`)))) sel.value = current;
}

/* ─────────────────────────────────────────────────────────────────
   FILTRO DE ÁREA
───────────────────────────────────────────────────────────────────*/
function agFilterArea(area, btn) {
    _ag.activeArea = area;
    setTimeout(() => { if (typeof _agPintarMiAcceso === 'function') _agPintarMiAcceso(); }, 0);

    /* Sincronizar el select desplegable */
    const sel = document.getElementById('ag-area-select');
    if (sel) sel.value = area;

    const activeTabId = document.querySelector('#ag-main-tabs .nav-link.active')?.id;
    if (activeTabId === 'ag-tab-calendario') agLoadCalendario();
    else if (activeTabId === 'ag-tab-anual')     agLoadAnual();
    else if (activeTabId === 'ag-tab-comites')   agLoadComites();
    else if (activeTabId === 'ag-tab-reuniones') agLoadReuniones();
}

/* ─────────────────────────────────────────────────────────────────
   CALENDARIO GENERAL — grid mensual con detección de conflictos
───────────────────────────────────────────────────────────────────*/
/* Navega al calendario y desplaza hasta el día indicado (YYYY-MM-DD) */
async function agNavToDate(dateStr) {
    /* 1. Ir a la sección agenda */
    try {
        const link = document.querySelector('.menu-item[data-section="agenda"]');
        if (typeof showSection === 'function') showSection('agenda', link);
        else if (link) link.click();
    } catch (_) {}

    /* 2. Activar pestaña Calendario General */
    const tab = document.getElementById('ag-tab-calendario');
    if (tab) {
        const bsTab = bootstrap.Tab.getOrCreateInstance(tab);
        bsTab.show();
    }

    /* 3. Establecer el mes correcto y dibujar */
    const d = new Date(dateStr + 'T00:00:00');
    _ag.calMonth = d.getMonth();
    _ag.calYear = d.getFullYear();
    await agLoadCalendario();

    /* 4. Scroll suave a la celda del día */
    setTimeout(function() {
        const cell = document.getElementById('ag-cal-day-' + dateStr);
        if (cell) {
            cell.scrollIntoView({ behavior: 'smooth', block: 'center' });
            /* Pulso visual para que sea obvio */
            cell.style.transition = 'outline .1s';
            cell.style.outline = '3px solid #4f46e5';
            cell.style.outlineOffset = '2px';
            setTimeout(function() { cell.style.outline = ''; cell.style.outlineOffset = ''; }, 1800);
        }
    }, 350);
}

async function agLoadCalendario() {
    const pane = document.getElementById('ag-pane-calendario');
    if (!pane) return;
    if (!_ag.ready) {
        pane.innerHTML = `<div class="ag2-cargando"><div class="spinner-border text-primary" role="status"></div>
            <p>Cargando calendario…</p></div>`;
    }
    await _agEnsureData();
    _agCalDraw();
}

/* Navega mes ±1 (cambia de año al pasar de diciembre a enero) y redibuja */
function agCalNavMonth(delta) {
    const d = new Date(_ag.calYear, _ag.calMonth + delta, 1);
    _ag.calYear = d.getFullYear();
    _ag.calMonth = d.getMonth();
    _agCalDraw();
}
function agCalHoy() {
    const h = new Date();
    _ag.calYear = h.getFullYear();
    _ag.calMonth = h.getMonth();
    _agCalDraw();
}

/* ═══════════════════════════════════════════════════════════════════
   Utilidades compartidas por calendario, ficha de sesión, reagendar,
   nueva sesión y ayuda.
═══════════════════════════════════════════════════════════════════ */
const _AG_DOW = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
const _AG_MES_CORTO = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
function _agEsc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const _agPad = n => String(n).padStart(2, '0');
const _agISO = d => d.getFullYear() + '-' + _agPad(d.getMonth() + 1) + '-' + _agPad(d.getDate());
const _agHoyISO = () => _agISO(new Date());
const _agDeISO = iso => new Date(String(iso).slice(0, 10) + 'T12:00:00');
function _agSumarDias(iso, n) { const d = _agDeISO(iso); d.setDate(d.getDate() + n); return _agISO(d); }
function _agSumarMes(iso) {
    const d = _agDeISO(iso), dia = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + 1);
    d.setDate(Math.min(dia, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return _agISO(d);
}
function _agFechaLarga(iso) {
    const d = _agDeISO(iso);
    return `${_AG_DOW[d.getDay()]} ${d.getDate()} de ${AG_MONTHS_FULL[d.getMonth()].toLowerCase()} de ${d.getFullYear()}`;
}
function _agFechaCorta(iso) { const d = _agDeISO(iso); return `${d.getDate()} ${_AG_MES_CORTO[d.getMonth()]} ${d.getFullYear()}`; }
const _agHora = h => (h ? String(h).slice(0, 5) : '');
const _agMin = h => { if (!h) return null; const [a, b] = String(h).split(':').map(Number); return a * 60 + (b || 0); };
function _agRelativo(iso) {
    const n = Math.round((_agDeISO(iso) - _agDeISO(_agHoyISO())) / 86400000);
    if (n === 0) return 'hoy';
    if (n === 1) return 'mañana';
    if (n === -1) return 'ayer';
    return n > 0 ? `en ${n} días` : `hace ${-n} días`;
}
const _agComite = id => _ag.comites.find(c => c.id === id) || {};
const _agAreaDe = r => _agComite(r.comite_id).area || r.area;          // el comité manda
const _agColor = area => AG_AREA[area] || AG_AREA.AFAC;
const _agEtiqueta = c => c.acronimo || (c.nombre || '').split(' ').slice(0, 3).join(' ') || 'Comité';
/** El área elegida en el filtro (el <select> es la fuente de verdad). */
function _agAreaActiva() {
    const sel = document.getElementById('ag-area-select');
    return (sel && sel.value) || _ag.activeArea || 'all';
}
const _AG_MIAS = '__mias';
/** ¿Esa área entra en el filtro? («Sólo mis áreas» junta las que agenda quien entró.) */
function _agEnFiltro(area, filtro) {
    const f = filtro || _agAreaActiva();
    if (f === 'all') return true;
    if (f === _AG_MIAS) return _agMisAreas().includes(area);
    return area === f;
}
function _agSesionesVisibles() {
    const area = _agAreaActiva();
    return area === 'all' ? _ag.reuniones : _ag.reuniones.filter(r => _agEnFiltro(_agAreaDe(r), area));
}
/** Sesiones del mismo día que empiezan a menos de una hora entre sí. */
function _agChoquesDe(lista) {
    const ids = new Set();
    const act = lista.filter(r => r.hora_inicio && r.estatus !== 'Cancelada');
    for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
        const [a1, a2] = _agRango(act[i]);
        const [b1, b2] = _agRango(act[j]);
        if (a1 < b2 && b1 < a2) { ids.add(act[i].id); ids.add(act[j].id); }
    }
    return ids;
}
const _AG_ESTADO = {
    Programada: { cls: 'is-prog', ico: 'calendar-day', txt: 'Programada' },
    Celebrada:  { cls: 'is-cel',  ico: 'circle-check', txt: 'Celebrada' },
    Cancelada:  { cls: 'is-can',  ico: 'ban',          txt: 'Cancelada' },
    Pospuesta:  { cls: 'is-pos',  ico: 'hourglass-half', txt: 'Pospuesta' },
};
const _agEstado = e => _AG_ESTADO[e] || _AG_ESTADO.Programada;

/* ── Estilos del módulo (una sola vez) ────────────────────────────── */
function _agCss() {
    if (document.getElementById('ag2-css')) return;
    const s = document.createElement('style');
    s.id = 'ag2-css';
    s.textContent = `
    #agenda-section, .ag2-modal { --ag2-tx:#0f172a; --ag2-mu:#64748b; --ag2-fa:#94a3b8; --ag2-bd:#e2e8f0; --ag2-bd2:#cbd5e1;
        --ag2-sf:#fff; --ag2-sf2:#f8fafc; --ag2-ac:#4f46e5; --ag2-ac-s:#eef2ff; --ag2-ok:#059669; --ag2-ok-s:#ecfdf5;
        --ag2-wa:#d97706; --ag2-wa-s:#fffbeb; --ag2-da:#dc2626; --ag2-da-s:#fef2f2; }
    body.dark-mode #agenda-section, body.dark-mode .ag2-modal { --ag2-tx:#e2e8f0; --ag2-mu:#94a3b8; --ag2-fa:#64748b; --ag2-bd:#334155;
        --ag2-bd2:#475569; --ag2-sf:#1e293b; --ag2-sf2:#0f172a; --ag2-ac:#818cf8; --ag2-ac-s:rgba(99,102,241,.16);
        --ag2-ok-s:rgba(5,150,105,.16); --ag2-wa-s:rgba(217,119,6,.16); --ag2-da-s:rgba(220,38,38,.16); }
    .ag2-cargando { text-align:center; padding:56px 0; color:var(--ag2-mu); font-size:.85rem; }
    .ag2-cargando p { margin:10px 0 0; }
    /* Barra del mes */
    .ag2-bar { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px 16px; margin-bottom:12px; }
    .ag2-nav { display:flex; align-items:center; gap:6px; }
    .ag2-mes { margin:0 6px; font-size:1.25rem; font-weight:800; color:var(--ag2-tx); min-width:170px; text-align:center; letter-spacing:-.01em; }
    .ag2-mes span { font-weight:500; color:var(--ag2-mu); }
    .ag2-icon { width:34px; height:34px; display:inline-grid; place-items:center; border-radius:9px; border:1px solid var(--ag2-bd);
        background:var(--ag2-sf); color:var(--ag2-mu); cursor:pointer; transition:all .12s; }
    .ag2-icon:hover { border-color:var(--ag2-bd2); color:var(--ag2-tx); }
    .ag2-btn-ghost { height:34px; padding:0 12px; border-radius:9px; border:1px solid var(--ag2-bd); background:var(--ag2-sf);
        font-size:.8rem; font-weight:700; color:var(--ag2-tx); cursor:pointer; }
    .ag2-btn-ghost:hover { border-color:var(--ag2-ac); color:var(--ag2-ac); }
    .ag2-resumen { display:flex; align-items:center; flex-wrap:wrap; gap:6px; font-size:.78rem; color:var(--ag2-mu); }
    .ag2-resumen > * { display:inline-flex; align-items:center; gap:5px; padding:5px 10px; border-radius:999px; background:var(--ag2-sf2);
        border:1px solid var(--ag2-bd); white-space:nowrap; }
    .ag2-resumen b { color:var(--ag2-tx); font-weight:800; }
    .ag2-resumen .is-ok b { color:var(--ag2-ok); }
    .ag2-resumen button.is-warn { background:var(--ag2-da-s); border-color:transparent; color:var(--ag2-da); cursor:pointer; font-weight:600; }
    .ag2-resumen button.is-warn b { color:var(--ag2-da); }
    /* Cuadrícula: fines de semana angostos */
    .ag2-scroll { overflow-x:auto; }
    .ag2-cal { display:grid; grid-template-columns:repeat(5, minmax(120px, 1fr)) repeat(2, minmax(70px, .5fr)); gap:4px; min-width:820px; }
    .ag2-dow { font-size:.7rem; font-weight:700; color:var(--ag2-mu); text-transform:uppercase; letter-spacing:.06em; padding:2px 8px 4px; }
    .ag2-dia { position:relative; min-height:104px; padding:6px 6px 8px; border-radius:10px; background:var(--ag2-sf); border:1px solid var(--ag2-bd);
        display:flex; flex-direction:column; gap:3px; min-width:0; }
    .ag2-dia.is-finde { background:var(--ag2-sf2); }
    .ag2-dia.is-fuera { background:transparent; border-color:transparent; }
    .ag2-dia.is-pasado .ag2-num { color:var(--ag2-fa); }
    .ag2-dia.is-hoy { border-color:var(--ag2-ac); box-shadow:0 0 0 1px var(--ag2-ac) inset; }
    .ag2-dia-h { display:flex; align-items:center; gap:4px; min-height:22px; margin-bottom:1px; }
    .ag2-num { font-size:.8rem; font-weight:700; color:var(--ag2-tx); width:22px; height:22px; display:inline-grid; place-items:center; border-radius:50%; }
    .ag2-dia.is-hoy .ag2-num { background:var(--ag2-ac); color:#fff; }
    .ag2-alerta { color:var(--ag2-da); font-size:.7rem; cursor:help; }
    .ag2-add { margin-left:auto; width:22px; height:22px; border-radius:6px; border:0; background:none; color:var(--ag2-fa); opacity:0;
        cursor:pointer; transition:opacity .12s, background .12s; font-size:.72rem; }
    .ag2-dia:hover .ag2-add, .ag2-add:focus-visible { opacity:1; }
    .ag2-add:hover { background:var(--ag2-ac-s); color:var(--ag2-ac); }
    /* Una sesión: hora + siglas, coloreada por área */
    .ag2-ses { display:flex; align-items:center; gap:5px; width:100%; min-width:0; padding:3px 6px; border:0; border-left:3px solid var(--c);
        border-radius:0 6px 6px 0; background:var(--bg); color:var(--tx); font-size:.72rem; line-height:1.3; text-align:left; cursor:pointer;
        transition:filter .12s, transform .08s; }
    .ag2-ses:hover { filter:brightness(.96); }
    .ag2-ses:active { transform:scale(.98); }
    .ag2-ses-h { font-variant-numeric:tabular-nums; opacity:.65; font-size:.66rem; flex:0 0 auto; }
    .ag2-ses-n { font-weight:700; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1; min-width:0; }
    .ag2-ses i { font-size:.6rem; flex:0 0 auto; }
    .ag2-ses.is-cel { opacity:.6; }
    .ag2-ses.is-can { opacity:.45; text-decoration:line-through; }
    .ag2-ses.is-choque { box-shadow:inset 0 0 0 1px var(--ag2-da); }
    body.dark-mode .ag2-ses { background:color-mix(in srgb, var(--c) 18%, transparent); color:var(--ag2-tx); }
    .ag2-mas { border:0; background:none; padding:1px 6px; font-size:.68rem; font-weight:700; color:var(--ag2-ac); text-align:left; cursor:pointer; }
    .ag2-mas:hover { text-decoration:underline; }
    /* Leyenda en una línea */
    .ag2-ley { display:flex; flex-wrap:wrap; align-items:center; gap:6px 14px; margin-top:12px; font-size:.72rem; color:var(--ag2-mu); }
    .ag2-ley-area { display:inline-flex; align-items:center; gap:5px; font-weight:700; color:var(--ag2-tx); cursor:help; }
    .ag2-ley-area i { width:9px; height:9px; border-radius:3px; background:var(--c); display:inline-block; }
    .ag2-ley-sep { width:1px; height:14px; background:var(--ag2-bd); }
    .ag2-ley-ayuda { margin-left:auto; border:0; background:none; color:var(--ag2-ac); font-weight:700; cursor:pointer; padding:0; }
    .ag2-ley-ayuda:hover { text-decoration:underline; }
    /* Choques: plegado */
    .ag-mi-acceso { display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin:0 0 10px; padding:9px 14px; border-radius:12px;
        background:#ecfdf5; border:1px solid #a7f3d0; color:#065f46; font-size:.84rem; }
    .ag-mi-acceso > i { font-size:1rem; }
    .ag-mi-acceso > span { flex:1; min-width:16rem; }
    .ag-mi-acceso.is-consulta { background:#f1f5f9; border-color:#e2e8f0; color:#334155; }
    .ag-mi-btn { border:1px solid #059669; background:#fff; color:#065f46; border-radius:999px; padding:4px 12px; font-size:.78rem; font-weight:700; }
    .ag-mi-btn[aria-pressed="true"] { background:#059669; color:#fff; }
    .ag2-libre { margin:2px 2px 0 0; padding:2px 9px; font-size:.75rem; }
    .ag2-resp-lista { display:grid; gap:8px; margin-top:14px; }
    .ag2-resp-area { display:flex; flex-wrap:wrap; align-items:center; gap:6px; padding:8px 10px; border:1px solid var(--ag2-bd); border-radius:10px; }
    .ag2-resp-area > b { font-size:.82rem; margin-right:6px; }
    .ag2-resp-p { display:inline-flex; align-items:center; gap:4px; background:var(--ag2-sf2); border-radius:999px; padding:2px 4px 2px 10px; font-size:.78rem; }
    .ag2-resp-p button { border:0; background:transparent; color:var(--ag2-fa); padding:0 4px; }
    .ag2-resp-p button:hover { color:var(--ag2-da); }
    .ag2-resp-nadie { color:var(--ag2-fa); font-size:.74rem; }
    .ag2-plan { list-style:none; margin:0; padding:0; max-height:52vh; overflow:auto; }
    .ag2-plan li { display:flex; align-items:center; gap:8px; padding:6px 0; border-bottom:1px dashed var(--ag2-bd); font-size:.82rem; }
    .ag2-plan li small { display:block; color:var(--ag2-fa); font-size:.72rem; }
    .ag2-plan li.ag2-plan-no small { color:var(--ag2-da); }
    .ag2-plan li.ag2-plan-ya { opacity:.6; }
    .ag2-choques { margin-top:14px; border:1px solid var(--ag2-bd); border-radius:12px; background:var(--ag2-sf); }
    .ag2-choques > summary { list-style:none; cursor:pointer; padding:10px 14px; font-size:.82rem; font-weight:700; color:var(--ag2-da);
        display:flex; align-items:center; gap:8px; }
    .ag2-choques > summary::-webkit-details-marker { display:none; }
    .ag2-choques > summary .fa-chevron-right { margin-left:auto; color:var(--ag2-fa); transition:transform .15s; font-size:.7rem; }
    .ag2-choques[open] > summary .fa-chevron-right { transform:rotate(90deg); }
    .ag2-choques-lista { display:grid; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); gap:10px; padding:0 14px 14px; }
    .ag2-choque { border:1px solid var(--ag2-bd); border-radius:10px; padding:8px 10px; }
    .ag2-choque > b { display:block; font-size:.78rem; color:var(--ag2-tx); margin-bottom:4px; }
    .ag2-choque > b::first-letter { text-transform:uppercase; }
    .ag2-choque .ag2-ses { margin-top:3px; }
    /* Modal compartido */
    .ag2-modal .modal-content { border:0; border-radius:16px; overflow:hidden; background:var(--ag2-sf); color:var(--ag2-tx); }
    .ag2-m-head { padding:16px 20px 14px; border-bottom:1px solid var(--ag2-bd); position:relative; }
    .ag2-m-head.has-area { border-top:4px solid var(--c); }
    .ag2-m-head h5 { margin:6px 34px 2px 0; font-size:1.08rem; font-weight:800; line-height:1.3; }
    .ag2-m-sub { font-size:.8rem; color:var(--ag2-mu); }
    .ag2-m-head .btn-close { position:absolute; top:16px; right:16px; }
    .ag2-m-body { padding:16px 20px; }
    .ag2-m-foot { display:flex; align-items:center; gap:8px; padding:12px 20px; border-top:1px solid var(--ag2-bd); background:var(--ag2-sf2); }
    .ag2-m-foot .ag2-m-nota { margin-right:auto; font-size:.76rem; color:var(--ag2-mu); }
    .ag2-pill { display:inline-flex; align-items:center; gap:5px; padding:2px 9px; border-radius:999px; font-size:.68rem; font-weight:800; letter-spacing:.02em; }
    .ag2-pill-area { background:var(--bg); color:var(--tx); box-shadow:inset 0 0 0 1px var(--c); }
    .ag2-estado.is-prog { background:#dbeafe; color:#1e40af; } .ag2-estado.is-cel { background:#dcfce7; color:#166534; }
    .ag2-estado.is-can { background:#fee2e2; color:#991b1b; } .ag2-estado.is-pos { background:#fef3c7; color:#92400e; }
    .ag2-estado.is-rep { background:var(--ag2-ac-s); color:var(--ag2-ac); }
    .ag2-datos { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:10px; }
    .ag2-datos li { display:flex; gap:10px; font-size:.86rem; line-height:1.4; }
    .ag2-datos li > i { width:16px; text-align:center; color:var(--ag2-fa); margin-top:3px; flex:0 0 auto; }
    .ag2-datos small { color:var(--ag2-mu); }
    .ag2-do-li > i { color:#059669 !important; }
    .ag2-do { border:1px solid #a7f3d0; border-radius:14px; background:linear-gradient(135deg,#ecfdf5,#f8fafc 70%); padding:14px 16px; margin-bottom:18px; color:#0f172a; }
    .ag2-do-h { display:flex; align-items:center; gap:12px; }
    .ag2-do-h small { display:block; font-size:.68rem; font-weight:800; text-transform:uppercase; letter-spacing:.05em; color:#047857; }
    .ag2-do-h b { font-size:1.05rem; line-height:1.3; }
    .ag2-do-ico { width:40px; height:40px; border-radius:12px; display:grid; place-items:center; background:#059669; color:#fff; flex:0 0 auto; }
    .ag2-do-area { margin-left:auto; padding:3px 10px; border-radius:999px; font-size:.72rem; font-weight:800; background:#fff; border:1px solid #a7f3d0; color:#065f46; white-space:nowrap; }
    .ag2-do-g { display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:10px; margin-top:12px; }
    @media (max-width:767px) { .ag2-do-g { grid-template-columns:1fr; } }
    .ag2-do-f { display:flex; gap:9px; padding:9px 11px; border-radius:10px; background:#fff; border:1px solid #e2e8f0; font-size:.82rem; line-height:1.4; }
    .ag2-do-f > i { color:#059669; margin-top:3px; width:14px; text-align:center; flex:0 0 auto; }
    .ag2-do-f small { display:block; font-size:.68rem; font-weight:700; color:#64748b; margin-bottom:2px; }
    .ag2-do-pend { color:#94a3b8; font-style:italic; font-weight:500; }
    .ag2-do-na { color:#64748b; font-weight:600; }
    .ag2-do-src { margin-top:8px; font-size:.7rem; color:#64748b; }
    body.dark-mode .ag2-do { background:linear-gradient(135deg,rgba(5,150,105,.16),#1e293b 70%); border-color:rgba(5,150,105,.4); color:#e2e8f0; }
    body.dark-mode .ag2-do-h small { color:#6ee7b7; }
    body.dark-mode .ag2-do-f, body.dark-mode .ag2-do-area { background:#0f172a; border-color:#334155; color:#e2e8f0; }
    .ag-do-chip { display:inline-flex; align-items:center; gap:5px; margin-top:6px; padding:2px 9px; border-radius:999px; font-size:.72rem; font-weight:700;
        background:#ecfdf5; color:#065f46; border:1px solid #a7f3d0; max-width:100%; }
    .ag-do-chip.is-pend { background:#f8fafc; color:#94a3b8; border-color:#e2e8f0; font-weight:600; }
    body.dark-mode .ag-do-chip { background:rgba(5,150,105,.16); color:#6ee7b7; border-color:rgba(5,150,105,.4); }
    .ag2-cap::first-letter { text-transform:uppercase; }
    .ag2-aviso { display:flex; gap:9px; align-items:flex-start; padding:9px 12px; border-radius:10px; font-size:.8rem; line-height:1.4; margin-top:12px; }
    .ag2-aviso > i { margin-top:2px; }
    .ag2-aviso.is-info { background:var(--ag2-ac-s); color:var(--ag2-tx); } .ag2-aviso.is-info > i { color:var(--ag2-ac); }
    .ag2-aviso.is-warn { background:var(--ag2-wa-s); color:var(--ag2-tx); } .ag2-aviso.is-warn > i { color:var(--ag2-wa); }
    .ag2-aviso.is-err { background:var(--ag2-da-s); color:var(--ag2-tx); } .ag2-aviso.is-err > i { color:var(--ag2-da); }
    .ag2-aviso.is-ok { background:var(--ag2-ok-s); color:var(--ag2-tx); } .ag2-aviso.is-ok > i { color:var(--ag2-ok); }
    .ag2-acc { display:grid; grid-template-columns:repeat(auto-fill, minmax(170px, 1fr)); gap:8px; margin-top:16px; }
    .ag2-b { display:inline-flex; align-items:center; justify-content:center; gap:7px; min-height:38px; padding:0 14px; border-radius:10px;
        border:1px solid var(--ag2-bd2); background:var(--ag2-sf); color:var(--ag2-tx); font-size:.82rem; font-weight:700; cursor:pointer;
        text-decoration:none; transition:all .12s; }
    .ag2-b:hover { border-color:var(--ag2-ac); color:var(--ag2-ac); }
    .ag2-b[disabled] { opacity:.6; cursor:not-allowed; }
    .ag2-b-pri { background:var(--ag2-ac); border-color:var(--ag2-ac); color:#fff; }
    .ag2-b-pri:hover { filter:brightness(1.08); color:#fff; }
    .ag2-b-ok { background:var(--ag2-ok); border-color:var(--ag2-ok); color:#fff; } .ag2-b-ok:hover { filter:brightness(1.08); color:#fff; }
    .ag2-b-da { color:var(--ag2-da); } .ag2-b-da:hover { border-color:var(--ag2-da); color:var(--ag2-da); background:var(--ag2-da-s); }
    .ag2-b-rep { color:var(--ag2-ac); border-color:color-mix(in srgb, var(--ag2-ac) 40%, var(--ag2-bd)); background:var(--ag2-ac-s); }
    /* Formularios cortos */
    .ag2-f { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:14px; }
    .ag2-f .is-full { grid-column:1 / -1; }
    @media (max-width:575px) { .ag2-f { grid-template-columns:1fr; } }
    .ag2-lbl { display:flex; align-items:center; gap:6px; font-size:.76rem; font-weight:700; color:var(--ag2-mu); margin-bottom:5px; }
    .ag2-lbl .req { color:var(--ag2-da); }
    .ag2-lbl .opc { font-weight:500; color:var(--ag2-fa); font-size:.7rem; }
    .ag2-in { width:100%; min-height:38px; padding:7px 11px; border:1px solid var(--ag2-bd2); border-radius:9px; background:var(--ag2-sf);
        color:var(--ag2-tx); font-size:.88rem; }
    .ag2-in:focus { outline:none; border-color:var(--ag2-ac); box-shadow:0 0 0 3px var(--ag2-ac-s); }
    textarea.ag2-in { resize:vertical; min-height:62px; }
    .ag2-chips { display:flex; flex-wrap:wrap; gap:6px; }
    .ag2-chip { height:30px; padding:0 11px; border-radius:999px; border:1px solid var(--ag2-bd2); background:var(--ag2-sf); color:var(--ag2-tx);
        font-size:.76rem; font-weight:700; cursor:pointer; }
    .ag2-chip:hover { border-color:var(--ag2-ac); color:var(--ag2-ac); }
    .ag2-chip small { font-weight:500; color:var(--ag2-fa); margin-left:4px; }
    .ag2-antes { display:flex; align-items:center; gap:10px; padding:10px 12px; border-radius:10px; background:var(--ag2-sf2); border:1px solid var(--ag2-bd);
        font-size:.84rem; margin-bottom:14px; }
    .ag2-antes i { color:var(--ag2-fa); }
    /* Elegir comité */
    .ag2-buscar { position:relative; }
    .ag2-buscar > i { position:absolute; left:11px; top:50%; transform:translateY(-50%); color:var(--ag2-fa); font-size:.8rem; }
    .ag2-buscar .ag2-in { padding-left:32px; }
    .ag2-lista { max-height:230px; overflow-y:auto; margin-top:6px; border:1px solid var(--ag2-bd); border-radius:10px; }
    .ag2-op { display:flex; align-items:center; gap:10px; width:100%; padding:8px 12px; border:0; border-bottom:1px solid var(--ag2-bd);
        background:var(--ag2-sf); color:var(--ag2-tx); text-align:left; font-size:.84rem; cursor:pointer; }
    .ag2-op:last-child { border-bottom:0; }
    .ag2-op:hover, .ag2-op:focus-visible { background:var(--ag2-ac-s); outline:none; }
    .ag2-op span:last-child { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .ag2-op b { margin-right:6px; }
    .ag2-elegido { display:flex; align-items:center; gap:10px; padding:9px 12px; border-radius:10px; border:1px solid var(--c);
        background:var(--bg); color:var(--tx); font-size:.86rem; }
    .ag2-elegido > span:not(.ag2-pill) { flex:1; min-width:0; }
    .ag2-elegido small { display:block; opacity:.75; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .ag2-elegido button { border:0; background:none; color:inherit; font-size:.76rem; font-weight:700; text-decoration:underline; cursor:pointer; }
    .ag2-vacio { padding:18px; text-align:center; font-size:.82rem; color:var(--ag2-mu); }
    .ag2-op.ag2-op-nuevo { color:var(--ag2-ac); background:var(--ag2-sf2); font-weight:600; }
    .ag2-op.ag2-op-nuevo > i { width:20px; text-align:center; }
    .ag2-chip.is-on { background:var(--ag2-ac); border-color:var(--ag2-ac); color:#fff; }
    .ag2-nc-mas > summary { list-style:none; cursor:pointer; font-size:.8rem; font-weight:700; color:var(--ag2-ac); display:inline-flex; align-items:center; gap:7px; }
    .ag2-nc-mas > summary::-webkit-details-marker { display:none; }
    .ag2-nc-mas[open] > summary .fa-plus { transform:rotate(45deg); }
    .ag2-nc-mas > summary .fa-plus { transition:transform .15s; font-size:.72rem; }
    /* Ayuda */
    .ag2-rol { display:flex; gap:10px; align-items:flex-start; padding:10px 12px; border-radius:10px; background:var(--ag2-ac-s); font-size:.82rem; margin-bottom:12px; }
    .ag2-rol > i { color:var(--ag2-ac); margin-top:2px; }
    .ag2-faq { border:1px solid var(--ag2-bd); border-radius:10px; margin-top:8px; background:var(--ag2-sf); }
    .ag2-faq > summary { list-style:none; cursor:pointer; padding:11px 14px; font-size:.86rem; font-weight:700; display:flex; align-items:center; gap:10px; }
    .ag2-faq > summary::-webkit-details-marker { display:none; }
    .ag2-faq > summary > i:first-child { width:18px; text-align:center; color:var(--ag2-ac); }
    .ag2-faq > summary .fa-chevron-right { margin-left:auto; font-size:.68rem; color:var(--ag2-fa); transition:transform .15s; }
    .ag2-faq[open] > summary .fa-chevron-right { transform:rotate(90deg); }
    .ag2-faq-c { padding:0 14px 12px 42px; font-size:.84rem; line-height:1.55; color:var(--ag2-tx); }
    .ag2-faq-c ol, .ag2-faq-c ul { padding-left:18px; margin:4px 0; }
    .ag2-solo { display:inline-flex; align-items:center; gap:5px; font-size:.7rem; font-weight:800; color:var(--ag2-ac);
        background:var(--ag2-ac-s); border-radius:999px; padding:1px 8px; margin-bottom:6px; }
    .ag2-tabla-roles { width:100%; font-size:.8rem; border-collapse:collapse; margin-top:4px; }
    .ag2-tabla-roles th, .ag2-tabla-roles td { border-bottom:1px solid var(--ag2-bd); padding:6px 8px; text-align:center; }
    .ag2-tabla-roles th:first-child, .ag2-tabla-roles td:first-child { text-align:left; }
    .ag2-tabla-roles .fa-check { color:var(--ag2-ok); } .ag2-tabla-roles .fa-minus { color:var(--ag2-fa); }
    .ag2-sin-res { display:none; padding:18px; text-align:center; color:var(--ag2-mu); font-size:.84rem; }
    /* Ficha con pestañas: Sesión · Acta · Acuerdos · Observaciones */
    @media (min-width:576px) { .ag2-modal .ag2-dlg-ficha { max-width:640px; } }
    .ag2-tabs { display:flex; gap:2px; padding:0 14px; border-bottom:1px solid var(--ag2-bd); background:var(--ag2-sf); overflow-x:auto; scrollbar-width:none; }
    .ag2-m-head + .ag2-tabs { margin-top:-1px; }
    .ag2-tab { display:inline-flex; align-items:center; gap:6px; padding:10px 10px 9px; border:0; border-bottom:2px solid transparent; background:none;
        color:var(--ag2-mu); font-size:.8rem; font-weight:700; white-space:nowrap; cursor:pointer; }
    .ag2-tab:hover { color:var(--ag2-tx); }
    .ag2-tab.is-on { color:var(--ag2-ac); border-bottom-color:var(--ag2-ac); }
    .ag2-tab-n { min-width:18px; padding:0 6px; border-radius:999px; background:var(--ag2-sf2); border:1px solid var(--ag2-bd); color:var(--ag2-tx);
        font-size:.66rem; line-height:16px; text-align:center; }
    .ag2-tab.is-on .ag2-tab-n { background:var(--ag2-ac-s); border-color:transparent; color:var(--ag2-ac); }
    .ag2-exp { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:8px; margin-top:16px; }
    @media (max-width:575px) { .ag2-exp { grid-template-columns:1fr; } }
    .ag2-exp-i { display:flex; align-items:center; gap:10px; min-width:0; padding:9px 11px; border-radius:10px; border:1px dashed var(--ag2-bd2);
        background:var(--ag2-sf); color:var(--ag2-tx); text-align:left; cursor:pointer; transition:all .12s; }
    .ag2-exp-i:hover { border-color:var(--ag2-ac); }
    .ag2-exp-i > i { font-size:1rem; color:var(--ag2-fa); width:18px; text-align:center; }
    .ag2-exp-i.is-on { border-style:solid; background:var(--ag2-sf2); }
    .ag2-exp-i.is-on > i { color:var(--ag2-ac); }
    .ag2-exp-i span { min-width:0; display:flex; flex-direction:column; }
    .ag2-exp-i b { font-size:.8rem; }
    .ag2-exp-i small { font-size:.72rem; color:var(--ag2-mu); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .ag2-od { margin-top:14px; font-size:.82rem; }
    .ag2-od-t { font-size:.72rem; font-weight:800; color:var(--ag2-mu); text-transform:uppercase; letter-spacing:.05em; margin-bottom:4px; }
    .ag2-od-t i { margin-right:6px; }
    .ag2-od ol { margin:0; padding-left:20px; } .ag2-od small { color:var(--ag2-mu); }
    /* Acta: subir y lista de PDF */
    .ag2-drop { display:flex; align-items:center; gap:14px; padding:16px 18px; border:2px dashed var(--ag2-bd2); border-radius:12px; background:var(--ag2-sf2);
        cursor:pointer; transition:all .12s; margin:0; }
    .ag2-drop:hover, .ag2-drop.is-over { border-color:var(--ag2-ac); background:var(--ag2-ac-s); }
    .ag2-drop > i { font-size:1.6rem; color:var(--ag2-ac); }
    .ag2-drop span { display:flex; flex-direction:column; gap:2px; }
    .ag2-drop b { font-size:.88rem; color:var(--ag2-tx); }
    .ag2-drop small { font-size:.74rem; color:var(--ag2-mu); }
    .ag2-docs { display:flex; flex-direction:column; gap:6px; margin-top:12px; }
    .ag2-doc { display:flex; align-items:center; gap:10px; padding:8px 10px; border:1px solid var(--ag2-bd); border-radius:10px; background:var(--ag2-sf); }
    .ag2-doc-ico { width:34px; height:34px; border-radius:8px; display:grid; place-items:center; background:#fef2f2; color:#dc2626; flex:0 0 auto; }
    .ag2-doc-t { flex:1; min-width:0; display:flex; flex-direction:column; }
    .ag2-doc-t b { font-size:.84rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .ag2-doc-t small { font-size:.72rem; color:var(--ag2-mu); }
    .ag2-doc-acc { display:flex; align-items:center; gap:4px; flex:0 0 auto; }
    .ag2-doc-q { font-size:.78rem; font-weight:700; color:var(--ag2-da); margin-right:4px; }
    .ag2-icon.is-da:hover { color:var(--ag2-da); border-color:var(--ag2-da); background:var(--ag2-da-s); }
    /* Acuerdos */
    .ag2-acu-form { padding:12px; border:1px solid var(--ag2-bd); border-radius:12px; background:var(--ag2-sf2); }
    .ag2-acu-fila { display:grid; grid-template-columns:minmax(0, 1fr) 160px auto; gap:8px; margin-top:8px; }
    @media (max-width:575px) { .ag2-acu-fila { grid-template-columns:1fr; } }
    .ag2-acus { display:flex; flex-direction:column; margin-top:12px; border:1px solid var(--ag2-bd); border-radius:12px; overflow:hidden; }
    .ag2-acu { display:flex; align-items:flex-start; gap:10px; padding:10px 12px; border-bottom:1px solid var(--ag2-bd); background:var(--ag2-sf); }
    .ag2-acu:last-child { border-bottom:0; }
    .ag2-acu.is-can .ag2-acu-t > div:first-child { text-decoration:line-through; opacity:.6; }
    .ag2-acu-n { flex:0 0 auto; font-size:.7rem; font-weight:800; color:var(--ag2-mu); background:var(--ag2-sf2); border:1px solid var(--ag2-bd);
        border-radius:6px; padding:2px 6px; margin-top:1px; font-variant-numeric:tabular-nums; }
    .ag2-acu-t { flex:1; min-width:0; font-size:.86rem; line-height:1.4; }
    .ag2-acu-t small { display:flex; flex-wrap:wrap; gap:4px 12px; margin-top:3px; font-size:.74rem; color:var(--ag2-mu); }
    .ag2-acu-t small i { margin-right:4px; }
    .ag2-acu-t small .is-venc { color:var(--ag2-da); font-weight:700; }
    .ag2-acu-d { display:flex; align-items:center; gap:4px; flex:0 0 auto; }
    .ag2-acu-est { height:30px; border-radius:999px; border:0; padding:0 24px 0 10px; font-size:.72rem; font-weight:800; cursor:pointer; appearance:none;
        background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%23475569' fill='none' stroke-width='1.5'/%3E%3C/svg%3E");
        background-repeat:no-repeat; background-position:right 9px center; }
    .ag2-acu-est.is-prog { background-color:#dbeafe; color:#1e40af; } .ag2-acu-est.is-cel { background-color:#dcfce7; color:#166534; }
    .ag2-acu-est.is-can { background-color:#fee2e2; color:#991b1b; } .ag2-acu-est.is-pos { background-color:#fef3c7; color:#92400e; }
    .ag2-acu-conf { display:flex; align-items:center; gap:6px; margin-top:6px; font-size:.78rem; font-weight:700; color:var(--ag2-da); }
    .ag2-nota-pie { margin-top:12px; font-size:.74rem; color:var(--ag2-mu); }
    .ag2-nota-pie i { margin-right:6px; color:var(--ag2-fa); }
    .ag2-obs-leer { white-space:pre-line; font-size:.88rem; line-height:1.55; padding:12px 14px; border-radius:10px; background:var(--ag2-sf2); border:1px solid var(--ag2-bd); }
    /* Íconos del expediente en la tabla del comité */
    .ag2-expi { display:inline-flex; align-items:center; gap:3px; height:24px; padding:0 6px; margin-right:2px; border:0; border-radius:6px; background:none;
        color:#cbd5e1; font-size:.74rem; cursor:pointer; }
    .ag2-expi:hover { background:#eef2ff; color:#4f46e5; }
    .ag2-expi.is-on { color:#4f46e5; }
    .ag2-expi.is-on .fa-file-pdf { color:#dc2626; }
    .ag2-expi span { font-weight:800; font-size:.7rem; }
    `;
    document.head.appendChild(s);
}

/* ── Una sesión como renglón de color (calendario, día, choques) ─── */
function _agHtmlSes(r, o) {
    const op = o || {};
    const c = _agComite(r.comite_id);
    const ac = _agColor(_agAreaDe(r));
    const est = _agEstado(r.estatus);
    const cls = r.estatus === 'Celebrada' ? ' is-cel' : r.estatus === 'Cancelada' ? ' is-can' : '';
    const titulo = [c.nombre || _agEtiqueta(c), [r.numero_sesion, est.txt].filter(Boolean).join(' · ') + (r.hora_inicio ? ' · ' + _agHora(r.hora_inicio) + ' h' : ''),
        r.reprogramada_de ? 'Reagendada (antes ' + _agFechaCorta(r.reprogramada_de) + ')' : '',
        op.choque ? '⚠ Choque de horario con otra sesión' : '', 'Clic para ver la sesión'].filter(Boolean).join('\n');
    return `<button type="button" class="ag2-ses${cls}${op.choque ? ' is-choque' : ''}" style="--c:${ac.border};--bg:${ac.bg};--tx:${ac.color}"
        title="${_agEsc(titulo)}" data-ses="${_agEsc(r.id)}" onclick="event.stopPropagation();agAbrirSesion('${r.id}')">
        ${r.hora_inicio ? `<span class="ag2-ses-h">${_agHora(r.hora_inicio)}</span>` : ''}
        <span class="ag2-ses-n">${_agEsc(op.nombreLargo ? (c.nombre || _agEtiqueta(c)) : _agEtiqueta(c))}</span>
        ${r.estatus === 'Celebrada' ? '<i class="fas fa-check" aria-label="Celebrada"></i>' : ''}
        ${r.reprogramada_de && r.estatus !== 'Cancelada' ? '<i class="fas fa-rotate" aria-label="Reagendada"></i>' : ''}
        ${c.horario_fijo ? '<i class="fas fa-clock" style="color:#d97706" aria-label="Fecha fija anual"></i>' : ''}
    </button>`;
}

/* ── Renderiza el mes: limpio, una línea por sesión ────────────── */
function _agCalDraw() {
    const pane = document.getElementById('ag-pane-calendario');
    if (!pane) return;
    _agCss();
    const y = _ag.calYear, m = _ag.calMonth;
    const hoy = _agHoyISO();
    const pref = `${y}-${_agPad(m + 1)}-`;
    const ses = _agSesionesVisibles().filter(r => String(r.fecha_sesion).startsWith(pref));

    const porDia = {};
    ses.forEach(r => { (porDia[r.fecha_sesion] = porDia[r.fecha_sesion] || []).push(r); });
    Object.values(porDia).forEach(l => l.sort((a, b) => (a.hora_inicio || '99').localeCompare(b.hora_inicio || '99')));
    const choques = new Set();
    const diasChoque = [];
    Object.keys(porDia).sort().forEach(f => {
        const ids = _agChoquesDe(porDia[f]);
        if (ids.size) { ids.forEach(i => choques.add(i)); diasChoque.push(f); }
    });
    const celebradas = ses.filter(r => r.estatus === 'Celebrada').length;
    const en7 = _agSumarDias(hoy, 7);
    const proximas = ses.filter(r => r.fecha_sesion >= hoy && r.fecha_sesion <= en7 && r.estatus === 'Programada').length;
    const puede = _agCanEditAny();

    let html = `<div class="ag2-bar">
        <div class="ag2-nav">
            <button type="button" class="ag2-icon" onclick="agCalNavMonth(-1)" aria-label="Mes anterior" title="Mes anterior"><i class="fas fa-chevron-left"></i></button>
            <h3 class="ag2-mes">${AG_MONTHS_FULL[m]} <span>${y}</span></h3>
            <button type="button" class="ag2-icon" onclick="agCalNavMonth(1)" aria-label="Mes siguiente" title="Mes siguiente"><i class="fas fa-chevron-right"></i></button>
            <button type="button" class="ag2-btn-ghost ms-1" onclick="agCalHoy()">Hoy</button>
        </div>
        <div class="ag2-resumen">
            <span><b>${ses.length}</b> ${ses.length === 1 ? 'sesión' : 'sesiones'}</span>
            <span class="is-ok"><b>${celebradas}</b> ${celebradas === 1 ? 'celebrada' : 'celebradas'}</span>
            ${proximas ? `<span><b>${proximas}</b> en los próximos 7 días</span>` : ''}
            ${diasChoque.length ? `<button type="button" class="is-warn" id="ag2-ver-choques" onclick="const d=document.getElementById('ag2-choques');d.open=true;d.scrollIntoView&&d.scrollIntoView({behavior:'smooth',block:'start'})">
                <i class="fas fa-triangle-exclamation"></i><b>${diasChoque.length}</b> ${diasChoque.length === 1 ? 'día' : 'días'} con choque de horario</button>` : ''}
        </div>
    </div>
    <div class="ag2-scroll"><div class="ag2-cal" role="grid" aria-label="Calendario de ${AG_MONTHS_FULL[m]} ${y}">
        ${['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(d => `<div class="ag2-dow" role="columnheader">${d}</div>`).join('')}`;

    const inicio = (new Date(y, m, 1).getDay() + 6) % 7;
    const dias = new Date(y, m + 1, 0).getDate();
    for (let i = 0; i < inicio; i++) html += '<div class="ag2-dia is-fuera" aria-hidden="true"></div>';
    for (let d = 1; d <= dias; d++) {
        const f = pref + _agPad(d);
        const lista = porDia[f] || [];
        const col = (inicio + d - 1) % 7;
        const choqueDia = diasChoque.includes(f);
        const cls = (col >= 5 ? ' is-finde' : '') + (f === hoy ? ' is-hoy' : f < hoy ? ' is-pasado' : '');
        const max = col >= 5 ? 2 : 3;
        const visibles = lista.length > max + 1 ? lista.slice(0, max) : lista;
        html += `<div class="ag2-dia${cls}" id="ag-cal-day-${f}" role="gridcell" aria-label="${_agEsc(_agFechaLarga(f))}: ${lista.length} ${lista.length === 1 ? 'sesión' : 'sesiones'}">
            <div class="ag2-dia-h"><span class="ag2-num">${d}</span>
                ${choqueDia ? `<i class="fas fa-triangle-exclamation ag2-alerta" title="Choque de horario: dos sesiones con menos de una hora de diferencia"></i>` : ''}
                ${puede ? `<button type="button" class="ag2-add" onclick="agNuevaSesion({fecha:'${f}'})" title="Agregar sesión este día" aria-label="Agregar sesión el ${d}"><i class="fas fa-plus"></i></button>` : ''}
            </div>
            ${visibles.map(r => _agHtmlSes(r, { choque: choques.has(r.id) })).join('')}
            ${lista.length > visibles.length ? `<button type="button" class="ag2-mas" onclick="agVerDia('${f}')">+${lista.length - visibles.length} más</button>` : ''}
        </div>`;
    }
    const resto = (7 - ((inicio + dias) % 7)) % 7;
    for (let i = 0; i < resto; i++) html += '<div class="ag2-dia is-fuera" aria-hidden="true"></div>';
    html += '</div></div>';

    /* Leyenda: sólo las áreas que aparecen este mes, en una línea */
    const areasMes = [...new Set(ses.map(_agAreaDe))].filter(Boolean).sort();
    html += `<div class="ag2-ley">
        ${areasMes.map(a => `<span class="ag2-ley-area" style="--c:${_agColor(a).border}" title="${_agEsc(_agColor(a).name)}"><i></i>${_agEsc(a)}</span>`).join('')}
        ${areasMes.length ? '<span class="ag2-ley-sep"></span>' : ''}
        <span><i class="fas fa-check me-1"></i>Celebrada</span>
        <span><s>Tachada</s> = cancelada</span>
        <span><i class="fas fa-rotate me-1"></i>Reagendada</span>
        <span><i class="fas fa-triangle-exclamation me-1" style="color:#dc2626"></i>Choque de horario</span>
        <span><i class="fas fa-clock me-1" style="color:#d97706"></i>Fecha fija cada año</span>
        <button type="button" class="ag2-ley-ayuda" onclick="agAyuda()"><i class="far fa-circle-question me-1"></i>¿Cómo se usa?</button>
    </div>`;

    if (diasChoque.length) {
        html += `<details class="ag2-choques" id="ag2-choques"><summary><i class="fas fa-triangle-exclamation"></i>
            ${diasChoque.length} ${diasChoque.length === 1 ? 'día' : 'días'} con choque de horario en ${AG_MONTHS_FULL[m].toLowerCase()}
            <span style="font-weight:500;color:var(--ag2-mu)">· sesiones con menos de una hora de diferencia</span><i class="fas fa-chevron-right"></i></summary>
            <div class="ag2-choques-lista">${diasChoque.map(f => `<div class="ag2-choque"><b>${_agEsc(_agFechaLarga(f))}</b>
                ${porDia[f].filter(r => r.estatus !== 'Cancelada').map(r => _agHtmlSes(r, { choque: choques.has(r.id), nombreLargo: true })).join('')}</div>`).join('')}
            </div></details>`;
    }
    pane.innerHTML = html;
}

/* ═══════════════════════════════════════════════════════════════════
   Modal compartido: una sola ventana que cambia de contenido (ficha,
   reagendar, nueva sesión, ayuda). Así nunca se apilan dos.
═══════════════════════════════════════════════════════════════════ */
function _agTrasCerrarOtros(fn) {
    const abiertos = [...document.querySelectorAll('.modal.show')].filter(x => x.id !== 'ag2-modal');
    if (!abiertos.length || typeof bootstrap === 'undefined') { fn(); return; }
    let pend = abiertos.length;
    abiertos.forEach(x => {
        x.addEventListener('hidden.bs.modal', () => { if (--pend === 0) setTimeout(fn, 20); }, { once: true });
        bootstrap.Modal.getOrCreateInstance(x).hide();
    });
}
function _agPintarModal(html, tam) {
    _agCss();
    _ag.fichaId = null;        // otra ventana (reagendar, ayuda…) ocupa el lugar de la ficha
    const dlgCls = 'modal-dialog modal-dialog-centered modal-dialog-scrollable ' + (tam || '');
    const vivo = document.getElementById('ag2-modal');
    // Si ya está abierta (o abriéndose) se cambia el contenido en su lugar.
    if (vivo && !vivo._agCerrando) {
        const dlg = vivo.querySelector('.modal-dialog');
        dlg.className = dlgCls;
        dlg.innerHTML = `<div class="modal-content">${html}</div>`;
        return vivo;
    }
    if (vivo) vivo.remove();
    const el = document.createElement('div');
    el.className = 'modal fade ag2-modal';
    el.id = 'ag2-modal';
    el.tabIndex = -1;
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('role', 'dialog');
    el.innerHTML = `<div class="${dlgCls}"><div class="modal-content">${html}</div></div>`;
    document.body.appendChild(el);
    el.addEventListener('hide.bs.modal', () => { el._agCerrando = true; });
    el.addEventListener('hidden.bs.modal', () => { el.remove(); _ag.fichaId = null; });
    _agTrasCerrarOtros(() => { if (typeof bootstrap !== 'undefined') bootstrap.Modal.getOrCreateInstance(el).show(); });
    return el;
}
function _agCerrarModal(despues) {
    const el = document.getElementById('ag2-modal');
    if (!el || typeof bootstrap === 'undefined') { if (el) el.remove(); if (despues) despues(); return; }
    if (despues) el.addEventListener('hidden.bs.modal', () => setTimeout(despues, 20), { once: true });
    bootstrap.Modal.getOrCreateInstance(el).hide();
}
const _agCabecera = (ac, arriba, titulo, sub) => `<div class="ag2-m-head${ac ? ' has-area' : ''}"${ac ? ` style="--c:${ac.border}"` : ''}>
    ${arriba ? `<div class="d-flex flex-wrap gap-1">${arriba}</div>` : ''}
    <h5>${titulo}</h5>${sub ? `<div class="ag2-m-sub">${sub}</div>` : ''}
    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cerrar"></button></div>`;
const _agPillArea = area => { const ac = _agColor(area); return `<span class="ag2-pill ag2-pill-area" style="--c:${ac.border};--bg:${ac.bg};--tx:${ac.color}" title="${_agEsc(ac.name)}">${_agEsc(area)}</span>`; };
const _agPillEstado = e => { const x = _agEstado(e); return `<span class="ag2-pill ag2-estado ${x.cls}"><i class="fas fa-${x.ico}"></i>${x.txt}</span>`; };

/* ── Todas las sesiones de un día ────────────────────────────────── */
function agVerDia(fecha) {
    const lista = _agSesionesVisibles().filter(r => r.fecha_sesion === fecha)
        .sort((a, b) => (a.hora_inicio || '99').localeCompare(b.hora_inicio || '99'));
    const choques = _agChoquesDe(lista);
    _agPintarModal(_agCabecera(null, '', `<span class="ag2-cap d-inline-block">${_agEsc(_agFechaLarga(fecha))}</span>`,
        `${lista.length} ${lista.length === 1 ? 'sesión' : 'sesiones'}`) +
        `<div class="ag2-m-body d-flex flex-column gap-1">${lista.map(r => _agHtmlSes(r, { choque: choques.has(r.id), nombreLargo: true })).join('')}
        ${choques.size ? '<div class="ag2-aviso is-err"><i class="fas fa-triangle-exclamation"></i><span>Las marcadas en rojo empiezan con menos de una hora de diferencia.</span></div>' : ''}</div>` +
        (_agCanEditAny() ? `<div class="ag2-m-foot"><span class="ag2-m-nota"></span><button type="button" class="ag2-b ag2-b-pri" onclick="agNuevaSesion({fecha:'${fecha}'})"><i class="fas fa-plus"></i>Agregar sesión este día</button></div>` : ''));
}

/* ═══════════════════════════════════════════════════════════════════
   FICHA DE LA SESIÓN: todo lo que se puede hacer con ella en un lugar
═══════════════════════════════════════════════════════════════════ */
function _agLinkGoogle(r) {
    const c = _agComite(r.comite_id);
    const ini = (r.hora_inicio || c.hora_sesion || '09:00').slice(0, 5);
    const d0 = new Date(r.fecha_sesion + 'T' + ini + ':00');
    const d1 = new Date(d0.getTime() + 2 * 3600000);
    const f = d => d.getFullYear() + _agPad(d.getMonth() + 1) + _agPad(d.getDate()) + 'T' + _agPad(d.getHours()) + _agPad(d.getMinutes()) + '00';
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent([_agEtiqueta(c), r.numero_sesion].filter(Boolean).join(' – ')) +
        '&dates=' + f(d0) + '/' + f(d1) + '&details=' + encodeURIComponent(c.nombre || '') +
        '&location=' + encodeURIComponent(r.lugar || 'AIFA – Aeropuerto Internacional Felipe Ángeles');
}

/* La ficha tiene cuatro pestañas: la sesión, su acta (PDF), sus acuerdos
   y sus observaciones. `tab` elige cuál se ve. */
function agAbrirSesion(id, tab) {
    const r = _ag.reuniones.find(x => x.id === id);
    if (!r) return;
    // Lo escrito en Observaciones sin guardar no se pierde al cambiar de pestaña.
    const ta = document.getElementById('ag2-obs');
    const previa = ta && _ag.reuniones.find(x => x.id === _ag.fichaId);
    if (previa) {
        if (ta.value !== (previa.observaciones || '')) _ag.borrador[previa.id] = ta.value;
        else delete _ag.borrador[previa.id];
    }
    tab = tab || 'sesion';
    const ex = _ag.exp[id] || null;
    if (!ex) _agCargarExp(id).then(() => {
        if (_ag.fichaId === id && document.getElementById('ag2-modal')) agAbrirSesion(id, _ag.fichaTab);
    });
    const c = _agComite(r.comite_id);
    const area = _agAreaDe(r);
    const ac = _agColor(area);
    const puede = _agCanEdit(area);
    const cabecera = _agCabecera(ac, _agPillArea(area) + _agPillEstado(r.estatus) + (r.reprogramada_de ? '<span class="ag2-pill ag2-estado is-rep"><i class="fas fa-rotate"></i>Reagendada</span>' : ''),
        _agEsc([_agEtiqueta(c), r.numero_sesion].filter(Boolean).join(' · ')), _agEsc(c.nombre || '')) + _agFichaTabs(r, tab, ex);
    const cuerpo = tab === 'acta' ? _agFichaActa(r, ex, puede)
        : tab === 'acuerdos' ? _agFichaAcuerdos(r, ex, puede)
        : tab === 'notas' ? _agFichaNotas(r, puede)
        : _agFichaSesion(r, ex, puede);
    _agPintarModal(cabecera + cuerpo, 'ag2-dlg-ficha');
    _ag.fichaId = id;          // después de pintar: _agPintarModal lo limpia
    _ag.fichaTab = tab;
}

function _agFichaTabs(r, tab, ex) {
    const pend = ex ? ex.acuerdos.filter(a => a.estatus === 'Pendiente' || a.estatus === 'En proceso').length : 0;
    const t = [
        ['sesion', 'far fa-calendar', 'Sesión', ''],
        ['acta', 'far fa-file-pdf', 'Acta', ex && ex.actas.length ? ex.actas.length : ''],
        ['acuerdos', 'fas fa-list-check', 'Acuerdos', ex && ex.acuerdos.length ? ex.acuerdos.length : '', pend ? `${pend} sin cumplir` : ''],
        ['notas', 'far fa-note-sticky', 'Observaciones', r.observaciones ? '•' : ''],
    ];
    return `<div class="ag2-tabs" role="tablist">${t.map(([k, ic, txt, n, tip]) =>
        `<button type="button" role="tab" class="ag2-tab${k === tab ? ' is-on' : ''}" data-tab="${k}" aria-selected="${k === tab}"${tip ? ` title="${tip}"` : ''}
            onclick="agAbrirSesion('${r.id}','${k}')"><i class="${ic}"></i>${txt}${n !== '' ? `<span class="ag2-tab-n">${n}</span>` : ''}</button>`).join('')}</div>`;
}

function _agFichaSesion(r, ex, puede) {
    const c = _agComite(r.comite_id);
    const admin = _agIsAdmin();
    const abierta = r.estatus === 'Programada' || r.estatus === 'Pospuesta';
    void admin;
    const choca = r.estatus !== 'Cancelada' && r.hora_inicio ? _agChoquesCon(r.fecha_sesion, r.hora_inicio, r.comite_id, r.id, r.hora_fin) : [];

    const datos = [
        `<li><i class="far fa-calendar"></i><span><b class="ag2-cap d-inline-block">${_agEsc(_agFechaLarga(r.fecha_sesion))}</b>${r.hora_inicio ? ' · ' + _agHora(r.hora_inicio) + ' h' : ''}
            <br><small>${_agEsc(_agRelativo(r.fecha_sesion))}</small></span></li>`,
        r.lugar || r.modalidad ? `<li><i class="fas fa-location-dot"></i><span>${_agEsc([r.lugar, r.modalidad].filter(Boolean).join(' · '))}</span></li>` : '',
        c.presidente ? `<li><i class="fas fa-user-tie"></i><span>${_agEsc(c.presidente)}<br><small>Preside</small></span></li>` : '',
        agDesignacionDO(c)?.cargo ? `<li class="ag2-do-li"><i class="fas fa-id-badge"></i><span>${_agEsc(agDesignacionDO(c).cargo)}<br><small>Cargo del Director de Operación</small></span></li>` : '',
        r.reprogramada_de ? `<li><i class="fas fa-rotate" style="color:var(--ag2-ac)"></i><span>Reagendada · antes era el <b>${_agEsc(_agFechaCorta(r.reprogramada_de))}</b>
            ${r.motivo_reprogramacion ? `<br><small>Motivo: ${_agEsc(r.motivo_reprogramacion)}</small>` : ''}
            ${r.reprogramada_por ? `<br><small>Por ${_agEsc(r.reprogramada_por)}${r.reprogramada_en ? ' · ' + _agEsc(_agFechaCorta(r.reprogramada_en)) : ''}</small>` : ''}</span></li>` : '',
    ].join('');

    // Expediente en una línea: acta, acuerdos y observaciones; cada uno abre su pestaña.
    const nA = ex ? ex.actas.length : null;
    const nB = ex ? ex.acuerdos.length : null;
    const pend = ex ? ex.acuerdos.filter(a => a.estatus === 'Pendiente' || a.estatus === 'En proceso').length : 0;
    const obs = String(r.observaciones || '').trim();
    const item = (tab, ico, titulo, txt, on) => `<button type="button" class="ag2-exp-i${on ? ' is-on' : ''}" data-ir="${tab}" onclick="agAbrirSesion('${r.id}','${tab}')">
        <i class="${ico}"></i><span><b>${titulo}</b><small>${txt}</small></span></button>`;
    const expediente = `<div class="ag2-exp">
        ${item('acta', 'far fa-file-pdf', 'Acta', nA === null ? 'Cargando…' : nA ? `${nA} PDF` : puede ? 'Subir PDF' : 'Sin acta', nA)}
        ${item('acuerdos', 'fas fa-list-check', 'Acuerdos', nB === null ? 'Cargando…' : nB ? `${nB}${pend ? ` · ${pend} sin cumplir` : ' · cumplidos'}` : puede ? 'Agregar' : 'Sin acuerdos', nB)}
        ${item('notas', 'far fa-note-sticky', 'Observaciones', obs ? _agEsc(obs.length > 38 ? obs.slice(0, 38) + '…' : obs) : puede ? 'Escribir' : 'Sin observaciones', obs)}
    </div>`;
    const temas = ex && ex.temas.length ? `<div class="ag2-od"><div class="ag2-od-t"><i class="fas fa-list-ol"></i>Orden del día</div><ol>${ex.temas.map(t =>
        `<li>${_agEsc(t.titulo)}${t.responsable ? ` <small>· ${_agEsc(t.responsable)}</small>` : ''}</li>`).join('')}</ol></div>` : '';

    const acciones = [];
    if (puede && abierta) acciones.push(`<button type="button" class="ag2-b ag2-b-ok" data-acc="celebrada" onclick="_agCambiarEstatus('${r.id}','Celebrada')"><i class="fas fa-check"></i>Marcar como celebrada</button>`);
    if (puede && r.estatus !== 'Celebrada') acciones.push(`<button type="button" class="ag2-b ag2-b-rep" data-acc="reagendar" onclick="agReagendar('${r.id}')"><i class="fas fa-rotate"></i>Reagendar</button>`);
    if (puede && abierta) acciones.push(`<button type="button" class="ag2-b ag2-b-da" data-acc="cancelar" onclick="_agPedirCancelar('${r.id}')"><i class="fas fa-ban"></i>Cancelar sesión</button>`);
    if (puede && !abierta) acciones.push(`<button type="button" class="ag2-b" data-acc="reabrir" onclick="_agCambiarEstatus('${r.id}','Programada')"><i class="fas fa-rotate-left"></i>Volver a programada</button>`);
    if (puede) acciones.push(`<button type="button" class="ag2-b" data-acc="editar" onclick="_agCerrarModal(()=>agOpenEditSesion('${r.id}','${r.comite_id}'))"><i class="fas fa-pen"></i>Editar datos</button>`);
    acciones.push(`<button type="button" class="ag2-b" data-acc="comite" onclick="_agCerrarModal(()=>_agShowComiteDetail('${r.comite_id}'))"><i class="fas fa-users"></i>Ver el comité</button>`);
    if (r.estatus !== 'Cancelada') acciones.push(`<a class="ag2-b" data-acc="google" href="${_agLinkGoogle(r)}" target="_blank" rel="noopener noreferrer"><i class="fab fa-google"></i>A mi Google Calendar</a>`);
    // Avisar al teléfono de quien elija el administrador (js/agenda-alertas.js).
    if (admin && typeof agAlertaEnviar === 'function') acciones.push(`<button type="button" class="ag2-b" data-acc="alerta" onclick="_agCerrarModal(()=>agAlertaEnviar('${r.id}'))"><i class="fas fa-bell"></i>Enviar alerta al teléfono</button>`);

    return `<div class="ag2-m-body"><ul class="ag2-datos">${datos}</ul>
            ${choca.length ? `<div class="ag2-aviso is-err"><i class="fas fa-triangle-exclamation"></i><span><b>Choque de horario</b> con ${_agTextoChoque(choca)}.
                ${r.choque_autorizado ? `Lo autorizó un administrador: ${_agEsc(r.choque_autorizado)}.` : puede ? 'Reagenda una de las dos.' : 'Avísale al área responsable.'}</span></div>` : ''}
            ${expediente}
            ${temas}
            <div class="ag2-acc">${acciones.join('')}</div>
            <div id="ag2-confirmar"></div>
        </div>`;
}

/* ═══════════════════════════════════════════════════════════════════
   DESIGNACIONES DEL DIRECTOR DE OPERACIÓN EN CADA COMITÉ
   Fuente: tabla «Designaciones de comités del Director de Operación».
   Lo que aún no se llena en la tabla queda vacío y se muestra
   «Por definir»; 'N/A' se muestra «No aplica». Cada comité se reconoce
   por sus siglas o por su nombre (las dos cargas de catálogo usan nombres
   distintos), en el orden de esta lista.
═══════════════════════════════════════════════════════════════════ */
const AG_DESIGNACIONES_DO = [
    { siglas: [], frases: ['consejo de administracion'], area: 'DPE' },
    { siglas: [], frases: ['comision consultiva'], area: 'DPE',
      cargo: 'Invitado especial', suplente: 'N/A', fundamento: 'N/A', control: 'N/A' },
    { siglas: ['COCODI'], frases: ['control interno', 'control y desempeno'], area: 'DA', cargo: 'Invitado especial' },
    { siglas: ['CAAS'], frases: ['adquisiciones, arrendamientos', 'adquisiciones arrendamientos'], area: 'DA',
      cargo: 'Primer Vocal', suplente: 'Nivel jerárquico inmediato inferior (Subdirector)',
      fundamento: 'Capítulo V, fracción XI. Suplencias de su Manual de Funcionamiento', control: 'Voz y voto' },
    { siglas: ['CBBMM', 'CBM'], frases: ['bienes muebles'], area: 'DA',
      cargo: 'Vocal propietario 2', suplente: 'Nivel jerárquico inmediato inferior (Subdirector)',
      fundamento: 'Capítulo VI Reglas de operación, inciso C de su Manual de Funcionamiento', control: 'Voz y voto' },
    { siglas: ['CSH'], frases: ['seguridad e higiene'], area: 'DA', cargo: 'Coordinador de la CSH, Presidente' },
    { siglas: [], frases: ['capacitacion, adiestramiento', 'comision mixta de capacitacion', 'comite de capacitacion'], area: 'DA' },
    { siglas: ['GIA'], frases: ['interdisciplinario de archivo', 'comite de archivo'], area: 'DA', cargo: 'Integrante' },
    // RST antes que la Junta: los dos dicen «seguridad operacional».
    { siglas: ['RST'], frases: ['runway safety', 'seguridad operacional en pista'], area: 'GSO' },
    { siglas: ['JCSO'], frases: ['junta de control de seguridad', 'junta del comite de seguridad'], area: 'GSO', cargo: 'Integrante' },
    { siglas: [], frases: ['fauna'], area: 'DO' },
    { siglas: ['COYH'], frases: ['operacion y horarios'], area: 'DO', cargo: 'Secretario de Actas',
      suplente: 'El suplente debe contar con acreditación y un oficio de designación de su cargo',
      fundamento: 'Reglamento del Comité de Operación y Horarios',
      control: 'Verificar que exista quórum, entregar la convocatoria de la sesión y elaborar el acta de los asuntos tratados.' },
    { siglas: [], frases: ['subcomite de demoras'], area: 'AFAC (Externo)' },
    { siglas: [], frases: ['subcomite de obras'], area: 'DO', cargo: 'Presidente' },
    { siglas: [], frases: ['comite de transparencia'], area: 'UT' },
    { siglas: [], frases: ['comite de etica'], area: 'UT', cargo: 'Presidente Suplente' },
    { siglas: ['COCOSA'], frases: ['contratacion, tarifas', 'tarifas y credito'], area: 'DCyS', cargo: 'Presidente Suplente y Segundo Vocal suplente' },
    { siglas: [], frases: ['calidad y mejora continua', 'comite de calidad'], area: 'GC', cargo: 'Cuarto Vocal' },
    { siglas: ['COCOA'], frases: ['coordinadora de autoridades'], area: 'AFAC (Externo)' },
    { siglas: ['CLSA'], frases: ['local de seguridad aeroportuaria'], area: 'AFAC (Externo)' },
    { siglas: ['CIAFA'], frases: ['innovacion'], area: 'DPE', cargo: 'Vocal' },
];

/** Designación del Director de Operación en un comité (o null si no está en la tabla). */
function agDesignacionDO(c) {
    if (!c) return null;
    const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    const siglas = String(c.acronimo || '').toUpperCase().replace(/[^A-Z]/g, '');
    const nombre = norm(c.nombre);
    // Sólo la columna de siglas o el nombre: un «CSH - …» al inicio del nombre no
    // basta (en un catálogo viejo CSH era Sustentabilidad Hídrica).
    return AG_DESIGNACIONES_DO.find(d => siglas && d.siglas.includes(siglas))
        || AG_DESIGNACIONES_DO.find(d => d.frases.some(f => nombre.includes(f)))
        || null;
}

/* Bloque «Director de Operación en este comité» para el detalle del comité. */
function _agBloqueDO(c) {
    const d = agDesignacionDO(c);
    if (!d) return '';
    const valor = v => !v ? '<span class="ag2-do-pend">Por definir</span>'
        : /^n\/?a$/i.test(v) ? '<span class="ag2-do-na">No aplica</span>' : _agEsc(v);
    const fila = (ico, titulo, v) => `<div class="ag2-do-f"><i class="${ico}"></i><div><small>${titulo}</small><div>${valor(v)}</div></div></div>`;
    return `<div class="ag2-do" id="ag2-do">
        <div class="ag2-do-h">
            <span class="ag2-do-ico"><i class="fas fa-user-tie"></i></span>
            <div><small>Director de Operación en este comité</small>
                <b>${d.cargo ? _agEsc(d.cargo) : '<span class="ag2-do-pend">Cargo por definir</span>'}</b></div>
            ${d.area ? `<span class="ag2-do-area" title="Área responsable del comité">${_agEsc(d.area)}</span>` : ''}
        </div>
        <div class="ag2-do-g">
            ${fila('fas fa-user-group', 'Suplente (cargo y nivel jerárquico)', d.suplente)}
            ${fila('fas fa-scale-balanced', 'Fundamento normativo de la suplencia', d.fundamento)}
            ${fila('fas fa-clipboard-check', 'Control de observaciones y seguimientos', d.control)}
        </div>
        <div class="ag2-do-src">Fuente: Designaciones de comités del Director de Operación.</div>
    </div>`;
}

/* ═══════════════════════════════════════════════════════════════════
   EXPEDIENTE DE LA SESIÓN: acta en PDF (una o varias), acuerdos y
   observaciones. Las actas viven en el bucket privado «agenda-actas»
   y en la tabla agenda_actas (db/agenda_actas.sql).
═══════════════════════════════════════════════════════════════════ */
const AG_ACTAS_BUCKET = 'agenda-actas';
const AG_ACTA_MAX = 25 * 1024 * 1024;
_ag.exp = {};        // id de sesión → { actas, acuerdos, temas, sinActas }
_ag.borrador = {};   // id de sesión → observaciones escritas sin guardar

const _agCargando = () => '<div class="ag2-m-body"><div class="ag2-cargando" style="padding:28px 0"><span class="spinner-border spinner-border-sm"></span><p>Cargando…</p></div></div>';
const _agTablaFalta = e => e && (e.code === '42P01' || e.code === 'PGRST205' || /agenda_actas|does not exist|schema cache/i.test(e.message || ''));
function _agPeso(b) {
    const n = Number(b) || 0;
    return n >= 1048576 ? (n / 1048576).toFixed(1).replace('.0', '') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
}
const _agAleatorio = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const _agQuien = () => sessionStorage.getItem('user_fullname') || sessionStorage.getItem('currentUser') || sessionStorage.getItem('user_email') || '';

async function _agCargarExp(id, force) {
    if (_ag.exp[id] && !force) return _ag.exp[id];
    const ex = { actas: [], acuerdos: [], temas: [], sinActas: false };
    const sb = _agSB();
    if (sb) {
        try {
            const [a, b, t] = await Promise.all([
                sb.from('agenda_actas').select('*').eq('reunion_id', id).order('created_at'),
                sb.from('agenda_acuerdos').select('*').eq('reunion_id', id).order('created_at'),
                sb.from('agenda_temas').select('*').eq('reunion_id', id).order('numero_punto'),
            ]);
            if (a.error) { ex.sinActas = _agTablaFalta(a.error); if (!ex.sinActas) console.warn('[Agenda] actas:', a.error); }
            else ex.actas = a.data || [];
            ex.acuerdos = b.data || [];
            ex.temas = t.data || [];
        } catch (e) { console.warn('[Agenda] expediente:', e); }
    }
    _ag.exp[id] = ex;
    return ex;
}
const _agRepintarFicha = id => { if (_ag.fichaId === id && document.getElementById('ag2-modal')) agAbrirSesion(id, _ag.fichaTab); };

/* ── Acta ─────────────────────────────────────────────────────────── */
function _agFichaActa(r, ex, puede) {
    if (!ex) return _agCargando();
    if (!puede && !_agIsAdmin()) return `<div class="ag2-m-body"><div class="ag2-aviso is-info" style="margin-top:0"><i class="fas fa-lock"></i><span>
        Las actas sólo las ven los <b>administradores</b> y el <b>área del comité</b> (${_agEsc(_agAreaDe(r))}).</span></div></div>`;
    if (ex.sinActas) return `<div class="ag2-m-body"><div class="ag2-aviso is-warn" style="margin-top:0"><i class="fas fa-database"></i><span>
        El guardado de actas todavía no está activado en la base de datos. Un administrador debe correr <b>db/agenda_actas.sql</b> en Supabase.</span></div></div>`;
    const hoy = _agHoyISO();
    const docs = ex.actas.map(a => `<div class="ag2-doc" data-acta="${a.id}">
        <span class="ag2-doc-ico"><i class="far fa-file-pdf"></i></span>
        <span class="ag2-doc-t"><b title="${_agEsc(a.nombre)}">${_agEsc(a.nombre)}</b>
            <small>${_agPeso(a.tamano)}${a.created_at ? ' · ' + _agEsc(_agFechaCorta(a.created_at)) : ''}${a.subido_por ? ' · ' + _agEsc(a.subido_por) : ''}</small></span>
        <span class="ag2-doc-acc" id="ag2-doc-acc-${a.id}">
            <button type="button" class="ag2-icon" title="Ver" data-ver="${a.id}" onclick="_agAbrirActa('${r.id}','${a.id}')"><i class="far fa-eye"></i></button>
            <button type="button" class="ag2-icon" title="Descargar" onclick="_agAbrirActa('${r.id}','${a.id}',true)"><i class="fas fa-download"></i></button>
            ${puede ? `<button type="button" class="ag2-icon is-da" title="Eliminar" data-borrar="${a.id}" onclick="_agPedirBorrarActa('${r.id}','${a.id}')"><i class="far fa-trash-can"></i></button>` : ''}
        </span></div>`).join('');
    const subir = puede ? `<label class="ag2-drop" id="ag2-drop"
            ondragover="event.preventDefault();this.classList.add('is-over')" ondragleave="this.classList.remove('is-over')"
            ondrop="event.preventDefault();this.classList.remove('is-over');_agSubirActas('${r.id}',event.dataTransfer.files)">
        <input type="file" id="ag2-acta-file" accept="application/pdf,.pdf" multiple hidden onchange="_agSubirActas('${r.id}',this.files)">
        <i class="fas fa-cloud-arrow-up"></i>
        <span><b>${ex.actas.length ? 'Agregar otro PDF' : 'Subir el acta en PDF'}</b>
        <small>Arrástralos aquí o haz clic para elegirlos · uno o varios · hasta 25 MB cada uno</small></span></label>
        <div id="ag2-subiendo"></div>` : '';
    const vacio = !ex.actas.length ? `<div class="ag2-vacio"><i class="far fa-file-pdf fa-2x d-block mb-2" style="opacity:.35"></i>Todavía no hay acta de esta sesión.${puede ? '' : '<br>Cuando el área la suba, aparecerá aquí.'}</div>` : '';
    const celebrar = puede && ex.actas.length && r.estatus === 'Programada' && r.fecha_sesion <= hoy
        ? `<div class="ag2-aviso is-ok"><i class="fas fa-circle-check"></i><span>Ya tiene acta. ¿La sesión se celebró?</span>
            <button type="button" class="ag2-b ag2-b-ok ms-auto" style="min-height:32px" onclick="_agCambiarEstatus('${r.id}','Celebrada')">Marcar como celebrada</button></div>` : '';
    return `<div class="ag2-m-body">${subir}${docs ? `<div class="ag2-docs">${docs}</div>` : vacio}${celebrar}</div>`;
}

async function _agSubirActas(id, files) {
    const r = _ag.reuniones.find(x => x.id === id);
    if (!r || !_agCanEdit(_agAreaDe(r))) return;
    const sb = _agSB();
    if (!sb || !sb.storage) { _agToast('No hay conexión con el almacenamiento.', '#dc2626'); return; }
    const todos = [...(files || [])];
    const noPdf = todos.filter(f => !/\.pdf$/i.test(f.name || '') && f.type !== 'application/pdf');
    const grandes = todos.filter(f => !noPdf.includes(f) && f.size > AG_ACTA_MAX);
    const ok = todos.filter(f => !noPdf.includes(f) && !grandes.includes(f));
    if (noPdf.length) _agToast(`Sólo se aceptan PDF. Se omitió: ${noPdf.map(f => f.name).join(', ')}`, '#d97706');
    if (grandes.length) _agToast(`Pesa más de 25 MB: ${grandes.map(f => f.name).join(', ')}`, '#d97706');
    if (!ok.length) return;
    const ex = await _agCargarExp(id);
    const box = () => document.getElementById('ag2-subiendo');
    let subidos = 0;
    for (let i = 0; i < ok.length; i++) {
        const f = ok[i];
        if (box()) box().innerHTML = `<div class="ag2-aviso is-info"><span class="spinner-border spinner-border-sm"></span><span>Subiendo ${ok.length > 1 ? `${i + 1} de ${ok.length}: ` : ''}<b>${_agEsc(f.name)}</b>…</span></div>`;
        const ruta = `${id}/${_agAleatorio()}.pdf`;
        const up = await sb.storage.from(AG_ACTAS_BUCKET).upload(ruta, f, { contentType: 'application/pdf', upsert: false });
        if (up.error) {
            const sinBucket = /bucket/i.test(up.error.message || '') && /not found/i.test(up.error.message || '');
            _agToast(sinBucket ? 'Falta activar el guardado de actas (db/agenda_actas.sql).' : `No se pudo subir ${f.name}: ${up.error.message}`, '#dc2626');
            if (sinBucket) break;
            continue;
        }
        const fila = { reunion_id: id, comite_id: r.comite_id, nombre: f.name, ruta, tamano: f.size, subido_por: _agQuien() || null };
        const ins = await sb.from('agenda_actas').insert(fila).select().single();
        if (ins.error) {
            await sb.storage.from(AG_ACTAS_BUCKET).remove([ruta]);
            _agToast(_agTablaFalta(ins.error) ? 'Falta activar el guardado de actas (db/agenda_actas.sql).' : `No se pudo registrar ${f.name}: ${ins.error.message}`, '#dc2626');
            continue;
        }
        ex.actas.push(ins.data || Object.assign({ id: ruta, created_at: new Date().toISOString() }, fila));
        subidos++;
        window.logHistory?.('CREAR', 'agenda_actas', ins.data?.id || ruta, { new: fila,
            summary: `Acta «${f.name}» — ${_agEtiqueta(_agComite(r.comite_id))} ${r.numero_sesion || ''}` });
    }
    if (box()) box().innerHTML = '';
    _agRepintarFicha(id);
    _agPintarExpComite(id);
    if (subidos) _agToast(subidos === 1 ? 'Acta guardada ✓' : `${subidos} PDF guardados ✓`, '#059669');
}

async function _agAbrirActa(id, actaId, descargar) {
    const a = _ag.exp[id]?.actas.find(x => x.id === actaId);
    const sb = _agSB();
    if (!a || !sb?.storage) return;
    // La pestaña se abre antes de pedir el enlace: si no, el navegador la bloquea.
    const w = descargar ? null : window.open('', '_blank');
    const { data, error } = await sb.storage.from(AG_ACTAS_BUCKET).createSignedUrl(a.ruta, 600, descargar ? { download: a.nombre } : undefined);
    if (error || !data?.signedUrl) {
        if (w) w.close();
        _agToast('No se pudo abrir el acta' + (error ? ': ' + error.message : '.'), '#dc2626');
        return;
    }
    if (w) { w.location.href = data.signedUrl; return; }
    if (!descargar) { window.open(data.signedUrl, '_blank', 'noopener'); return; }
    const l = document.createElement('a');
    l.href = data.signedUrl;
    l.download = a.nombre;
    document.body.appendChild(l);
    l.click();
    l.remove();
}

function _agPedirBorrarActa(id, actaId) {
    const box = document.getElementById('ag2-doc-acc-' + actaId);
    if (!box) return;
    box.innerHTML = `<span class="ag2-doc-q">¿Eliminar?</span>
        <button type="button" class="ag2-b" style="min-height:30px;padding:0 10px" onclick="_agRepintarFicha('${id}')">No</button>
        <button type="button" class="ag2-b ag2-b-da" style="min-height:30px;padding:0 10px" id="ag2-si-borrar-acta" onclick="_agBorrarActa('${id}','${actaId}')">Sí, eliminar</button>`;
}

async function _agBorrarActa(id, actaId) {
    const r = _ag.reuniones.find(x => x.id === id);
    const ex = _ag.exp[id];
    const a = ex?.actas.find(x => x.id === actaId);
    if (!r || !a || !_agCanEdit(_agAreaDe(r))) return;
    const sb = _agSB();
    const { error } = await sb.from('agenda_actas').delete().eq('id', actaId);
    if (error) { _agToast('No se pudo eliminar: ' + error.message, '#dc2626'); return; }
    await sb.storage.from(AG_ACTAS_BUCKET).remove([a.ruta]);
    ex.actas = ex.actas.filter(x => x.id !== actaId);
    window.logHistory?.('ELIMINAR', 'agenda_actas', actaId, { old: a,
        summary: `Acta «${a.nombre}» — ${_agEtiqueta(_agComite(r.comite_id))} ${r.numero_sesion || ''}` });
    _agRepintarFicha(id);
    _agPintarExpComite(id);
    _agToast('Acta eliminada', '#dc2626');
}

/* ── Acuerdos ─────────────────────────────────────────────────────── */
const _AG_ACU_ESTADOS = ['Pendiente', 'En proceso', 'Cumplido', 'Cancelado'];
function _agFichaAcuerdos(r, ex, puede) {
    if (!ex) return _agCargando();
    const hoy = _agHoyISO();
    const form = puede ? `<div class="ag2-acu-form">
        <textarea class="ag2-in" id="ag2-acu-desc" rows="2" maxlength="1000" placeholder="¿Qué se acordó? Ej. La DA enviará el informe de bienes antes del 15 de enero."
            onkeydown="if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();_agAgregarAcuerdo('${r.id}')}"></textarea>
        <div class="ag2-acu-fila">
            <input class="ag2-in" id="ag2-acu-resp" maxlength="160" placeholder="Responsable (opcional)">
            <input type="date" class="ag2-in" id="ag2-acu-fecha" title="Fecha límite (opcional)" aria-label="Fecha límite">
            <button type="button" class="ag2-b ag2-b-pri" id="ag2-acu-ok" onclick="_agAgregarAcuerdo('${r.id}')"><i class="fas fa-plus"></i>Agregar</button>
        </div></div>` : '';
    const lista = ex.acuerdos.map(a => {
        const vencido = a.fecha_limite && a.fecha_limite < hoy && (a.estatus === 'Pendiente' || a.estatus === 'En proceso');
        const cls = { Pendiente: 'is-pos', 'En proceso': 'is-prog', Cumplido: 'is-cel', Cancelado: 'is-can' }[a.estatus] || 'is-pos';
        const est = puede
            ? `<select class="ag2-acu-est ${cls}" aria-label="Estatus" onchange="_agEstatusAcuerdo('${r.id}','${a.id}',this.value)">${_AG_ACU_ESTADOS.map(e =>
                `<option${e === a.estatus ? ' selected' : ''}>${e}</option>`).join('')}</select>`
            : `<span class="ag2-pill ag2-estado ${cls}">${_agEsc(a.estatus)}</span>`;
        return `<div class="ag2-acu${a.estatus === 'Cancelado' ? ' is-can' : ''}" data-acu="${a.id}">
            <span class="ag2-acu-n">${_agEsc(a.numero_acuerdo || '—')}</span>
            <div class="ag2-acu-t"><div>${_agEsc(a.descripcion)}</div>
                ${a.responsable || a.fecha_limite ? `<small>${a.responsable ? `<i class="far fa-user"></i>${_agEsc(a.responsable)}` : ''}
                ${a.fecha_limite ? `<span class="${vencido ? 'is-venc' : ''}"><i class="far fa-calendar"></i>${_agEsc(_agFechaCorta(a.fecha_limite))}${vencido ? ' · vencido' : ''}</span>` : ''}</small>` : ''}
                <div id="ag2-acu-q-${a.id}"></div></div>
            <div class="ag2-acu-d">${est}
                ${puede ? `<button type="button" class="ag2-icon is-da" title="Eliminar acuerdo" onclick="_agPedirBorrarAcuerdo('${r.id}','${a.id}')"><i class="far fa-trash-can"></i></button>` : ''}</div>
        </div>`;
    }).join('');
    return `<div class="ag2-m-body">${form}
        ${lista ? `<div class="ag2-acus">${lista}</div>` : `<div class="ag2-vacio">Sin acuerdos registrados en esta sesión.</div>`}
        <div class="ag2-nota-pie"><i class="fas fa-circle-info"></i>La pestaña <b>Acuerdos</b> del módulo junta los de todas las sesiones para darles seguimiento.</div></div>`;
}

function _agSiguienteAcuerdo(ex) {
    const max = ex.acuerdos.reduce((m, a) => Math.max(m, Number((String(a.numero_acuerdo || '').match(/(\d+)\s*$/) || [])[1]) || 0), 0);
    return 'ACU-' + _agPad(Math.max(max, ex.acuerdos.length) + 1);
}

async function _agAgregarAcuerdo(id) {
    const r = _ag.reuniones.find(x => x.id === id);
    if (!r || !_agCanEdit(_agAreaDe(r))) return;
    const desc = (document.getElementById('ag2-acu-desc')?.value || '').trim();
    if (!desc) { document.getElementById('ag2-acu-desc')?.focus(); _agToast('Escribe el acuerdo.', '#dc2626'); return; }
    const ex = await _agCargarExp(id);
    const fila = {
        reunion_id: id, area: r.area || _agAreaDe(r), numero_acuerdo: _agSiguienteAcuerdo(ex), descripcion: desc,
        responsable: (document.getElementById('ag2-acu-resp')?.value || '').trim() || null,
        fecha_limite: document.getElementById('ag2-acu-fecha')?.value || null, estatus: 'Pendiente',
    };
    const btn = document.getElementById('ag2-acu-ok');
    if (btn) btn.disabled = true;
    const { data, error } = await _agSB().from('agenda_acuerdos').insert(fila).select().single();
    if (error) { if (btn) btn.disabled = false; _agToast('No se pudo guardar: ' + error.message, '#dc2626'); return; }
    ex.acuerdos.push(data || fila);
    window.logHistory?.('CREAR', 'agenda_acuerdos', data?.id || '', { new: fila,
        summary: `Acuerdo ${fila.numero_acuerdo} — ${_agEtiqueta(_agComite(r.comite_id))} ${r.numero_sesion || ''}` });
    _agRepintarFicha(id);
    _agPintarExpComite(id);
    setTimeout(() => document.getElementById('ag2-acu-desc')?.focus(), 30);
    _agToast(`Acuerdo ${fila.numero_acuerdo} agregado ✓`, '#059669');
}

async function _agEstatusAcuerdo(id, acuId, estatus) {
    const r = _ag.reuniones.find(x => x.id === id);
    const a = _ag.exp[id]?.acuerdos.find(x => x.id === acuId);
    if (!r || !a || !_agCanEdit(_agAreaDe(r))) return;
    const antes = a.estatus;
    const { error } = await _agSB().from('agenda_acuerdos').update({ estatus }).eq('id', acuId);
    if (error) { _agToast('No se pudo guardar: ' + error.message, '#dc2626'); _agRepintarFicha(id); return; }
    a.estatus = estatus;
    window.logHistory?.('EDITAR', 'agenda_acuerdos', acuId, { old: { estatus: antes }, new: { estatus },
        summary: `Acuerdo ${a.numero_acuerdo || ''}: ${antes} → ${estatus}` });
    _agRepintarFicha(id);
    _agPintarExpComite(id);
}

function _agPedirBorrarAcuerdo(id, acuId) {
    const box = document.getElementById('ag2-acu-q-' + acuId);
    if (!box) return;
    box.innerHTML = `<div class="ag2-acu-conf"><span>¿Eliminar este acuerdo?</span>
        <button type="button" class="ag2-b" style="min-height:28px;padding:0 10px" onclick="this.closest('.ag2-acu-conf').remove()">No</button>
        <button type="button" class="ag2-b ag2-b-da" style="min-height:28px;padding:0 10px" id="ag2-si-borrar-acu" onclick="_agBorrarAcuerdo('${id}','${acuId}')">Sí, eliminar</button></div>`;
}

async function _agBorrarAcuerdo(id, acuId) {
    const r = _ag.reuniones.find(x => x.id === id);
    const ex = _ag.exp[id];
    const a = ex?.acuerdos.find(x => x.id === acuId);
    if (!r || !a || !_agCanEdit(_agAreaDe(r))) return;
    const { error } = await _agSB().from('agenda_acuerdos').delete().eq('id', acuId);
    if (error) { _agToast('No se pudo eliminar: ' + error.message, '#dc2626'); return; }
    ex.acuerdos = ex.acuerdos.filter(x => x.id !== acuId);
    window.logHistory?.('ELIMINAR', 'agenda_acuerdos', acuId, { old: a, summary: `Acuerdo ${a.numero_acuerdo || ''} eliminado` });
    _agRepintarFicha(id);
    _agPintarExpComite(id);
}

/* ── Observaciones ────────────────────────────────────────────────── */
function _agFichaNotas(r, puede) {
    const guardado = r.observaciones || '';
    if (!puede) return `<div class="ag2-m-body">${guardado.trim()
        ? `<div class="ag2-obs-leer">${_agEsc(guardado)}</div>`
        : '<div class="ag2-vacio">Sin observaciones.</div>'}</div>`;
    const valor = _ag.borrador[r.id] !== undefined ? _ag.borrador[r.id] : guardado;
    return `<div class="ag2-m-body">
        <label class="ag2-lbl" for="ag2-obs">Observaciones de la sesión <span class="opc">asistencia, lugar, liga, comentarios, pendientes…</span></label>
        <textarea class="ag2-in" id="ag2-obs" rows="8" maxlength="5000" oninput="_agObsCambio('${r.id}')"
            placeholder="Ej. Asistieron 7 de 9 integrantes. Se presentó el informe trimestral. Queda pendiente la revisión del contrato…">${_agEsc(valor)}</textarea></div>
        <div class="ag2-m-foot"><span class="ag2-m-nota" id="ag2-obs-estado">${valor !== guardado ? '<i class="fas fa-circle" style="color:#d97706;font-size:.5rem"></i> Sin guardar' : ''}</span>
            <button type="button" class="ag2-b ag2-b-pri" id="ag2-obs-ok" onclick="_agGuardarObs('${r.id}')"><i class="fas fa-check"></i>Guardar</button></div>`;
}
function _agObsCambio(id) {
    const r = _ag.reuniones.find(x => x.id === id);
    const est = document.getElementById('ag2-obs-estado');
    const ta = document.getElementById('ag2-obs');
    if (!r || !est || !ta) return;
    est.innerHTML = ta.value !== (r.observaciones || '') ? '<i class="fas fa-circle" style="color:#d97706;font-size:.5rem"></i> Sin guardar' : '';
}
async function _agGuardarObs(id) {
    const r = _ag.reuniones.find(x => x.id === id);
    const ta = document.getElementById('ag2-obs');
    if (!r || !ta || !_agCanEdit(_agAreaDe(r))) return;
    const valor = ta.value.trim() || null;
    const btn = document.getElementById('ag2-obs-ok');
    if (btn) btn.disabled = true;
    const { error } = await _agSB().from('agenda_reuniones').update({ observaciones: valor }).eq('id', id);
    if (btn) btn.disabled = false;
    if (error) { _agToast('No se pudo guardar: ' + error.message, '#dc2626'); return; }
    window.logHistory?.('EDITAR', 'agenda_reuniones', id, { old: { observaciones: r.observaciones }, new: { observaciones: valor },
        summary: `Observaciones — ${_agEtiqueta(_agComite(r.comite_id))} ${r.numero_sesion || ''}` });
    r.observaciones = valor;
    delete _ag.borrador[id];
    _agRepintarFicha(id);
    _agPintarExpComite(id);
    _agToast('Observaciones guardadas ✓', '#059669');
}

/* ── Íconos del expediente en la tabla de sesiones del comité ─────── */
function _agExpIconos(r, nA, nB, pend) {
    const i = (tab, ico, n, tip) => `<button type="button" class="ag2-expi${n ? ' is-on' : ''}" title="${tip}"
        onclick="event.stopPropagation();agAbrirSesion('${r.id}','${tab}')"><i class="${ico}"></i>${n && n !== true ? `<span>${n}</span>` : ''}</button>`;
    return i('acta', 'far fa-file-pdf', nA, nA ? `${nA} PDF de acta` : 'Sin acta')
        + i('acuerdos', 'fas fa-list-check', nB, nB ? `${nB} acuerdos${pend ? `, ${pend} sin cumplir` : ''}` : 'Sin acuerdos')
        + i('notas', 'far fa-note-sticky', !!String(r.observaciones || '').trim(), r.observaciones ? _agEsc(String(r.observaciones).slice(0, 120)) : 'Sin observaciones');
}
function _agPintarExpComite(id, nA, nB, pend) {
    const el = document.getElementById('ag2-exp-' + id);
    const r = _ag.reuniones.find(x => x.id === id);
    if (!el || !r) return;
    const ex = _ag.exp[id];
    if (ex && nA === undefined) {
        nA = ex.actas.length;
        nB = ex.acuerdos.length;
        pend = ex.acuerdos.filter(a => a.estatus === 'Pendiente' || a.estatus === 'En proceso').length;
    }
    el.innerHTML = _agExpIconos(r, nA || 0, nB || 0, pend || 0);
}
async function _agConteosComite(comiteId) {
    const ids = _ag.reuniones.filter(r => r.comite_id === comiteId).map(r => r.id);
    const sb = _agSB();
    if (!ids.length || !sb) return;
    try {
        const [a, b] = await Promise.all([
            sb.from('agenda_actas').select('reunion_id').in('reunion_id', ids),
            sb.from('agenda_acuerdos').select('reunion_id,estatus').in('reunion_id', ids),
        ]);
        ids.forEach(id => {
            if (_ag.exp[id]) { _agPintarExpComite(id); return; }
            const acus = (b.data || []).filter(x => x.reunion_id === id);
            _agPintarExpComite(id, (a.data || []).filter(x => x.reunion_id === id).length, acus.length,
                acus.filter(x => x.estatus === 'Pendiente' || x.estatus === 'En proceso').length);
        });
    } catch (e) { console.warn('[Agenda] conteos del comité:', e); }
}

/* Cancelar pide confirmación ahí mismo, con motivo opcional */
function _agPedirCancelar(id) {
    const box = document.getElementById('ag2-confirmar');
    if (!box) return;
    box.innerHTML = `<div class="ag2-aviso is-warn" style="flex-direction:column;align-items:stretch">
        <span><i class="fas fa-ban me-1"></i><b>¿Cancelar esta sesión?</b> Queda tachada en el calendario; no se borra.</span>
        <textarea class="ag2-in mt-2" id="ag2-motivo-can" rows="2" placeholder="Motivo (opcional), ej. falta de quórum"></textarea>
        <div class="d-flex justify-content-end gap-2 mt-2">
            <button type="button" class="ag2-b" onclick="document.getElementById('ag2-confirmar').innerHTML=''">No cancelar</button>
            <button type="button" class="ag2-b ag2-b-da" id="ag2-si-cancelar" onclick="_agCambiarEstatus('${id}','Cancelada',document.getElementById('ag2-motivo-can').value)"><i class="fas fa-ban"></i>Sí, cancelar</button>
        </div></div>`;
    document.getElementById('ag2-motivo-can')?.focus();
}

async function _agCambiarEstatus(id, estatus, motivo) {
    const r = _ag.reuniones.find(x => x.id === id);
    if (!r || !_agCanEdit(_agAreaDe(r))) return;
    const sb = _agSB();
    if (!sb) return;
    const patch = { estatus };
    const m = String(motivo || '').trim();
    if (estatus === 'Cancelada' && m) patch.observaciones = [r.observaciones, 'Cancelada: ' + m].filter(Boolean).join('\n');
    document.querySelectorAll('#ag2-modal .ag2-b').forEach(b => { b.disabled = true; });
    const { error } = await sb.from('agenda_reuniones').update(patch).eq('id', id);
    if (error) {
        document.querySelectorAll('#ag2-modal .ag2-b').forEach(b => { b.disabled = false; });
        _agToast('No se pudo guardar: ' + error.message, '#dc2626');
        return;
    }
    window.logHistory?.('EDITAR', 'agenda_reuniones', id, { old: { estatus: r.estatus }, new: patch,
        summary: `Sesión ${r.numero_sesion || ''} — ${_agEtiqueta(_agComite(r.comite_id))}: ${r.estatus} → ${estatus}` });
    Object.assign(r, patch);
    _agRefreshActiveTab();
    agAbrirSesion(id, _ag.fichaId === id ? _ag.fichaTab : undefined);
    _agPintarExpComite(id);
    _agToast(estatus === 'Celebrada' ? 'Sesión marcada como celebrada ✓' : estatus === 'Cancelada' ? 'Sesión cancelada' : 'Sesión de nuevo programada ✓',
        estatus === 'Cancelada' ? '#dc2626' : '#059669');
}

/* ═══════════════════════════════════════════════════════════════════
   REAGENDAR — el área responsable y los administradores. Con motivo y sin
   chocar con otra sesión (la base también lo exige: db/agenda_areas_seguridad.sql)
═══════════════════════════════════════════════════════════════════ */
/* ═══════════════════════════════════════════════════════════════════
   CHOQUES DE HORARIO — una sesión dura lo que dura su comité (2 h si
   no se dice) o hasta su hora de fin. Dos sesiones del mismo día no se
   enciman. La base también lo revisa (db/agenda_areas_seguridad.sql):
   sólo un administrador puede autorizar un choque, diciendo por qué.
═══════════════════════════════════════════════════════════════════ */
const _AG_DURACION = 120;
function _agDuracion(c) { const d = Number(c && c.duracion_min); return d >= 15 ? d : _AG_DURACION; }
function _agRango(r, hora) {
    const ini = _agMin(hora || r.hora_inicio);
    const fin = r.hora_fin && _agMin(r.hora_fin) > ini ? _agMin(r.hora_fin) : ini + _agDuracion(_agComite(r.comite_id));
    return [ini, fin];
}
const _agHoraDeMin = m => _agPad(Math.floor(m / 60) % 24) + ':' + _agPad(m % 60);
/** Integrantes normalizados de un comité («Lic. Juan Pérez — Presidente» → «juan perez»). */
function _agPersonas(c) {
    return [...new Set(String((c && c.integrantes) || '').split(/\s*[|\n]\s*/).map(x =>
        _agNorm(x.split('—')[0].split(' - ')[0]).replace(/^(lic|ing|mtro|mtra|dr|dra|arq|cp|c\.p|gral|cap|tte|cor)\.?\s+/, '').trim())
        .filter(n => n.length >= 5))];
}
function _agComunes(a, b) { const pa = _agPersonas(a); const pb = new Set(_agPersonas(b)); return pa.filter(x => pb.has(x)).length; }
/** Sesiones de ese día que se enciman con la que empieza a «hora» (del comité dado). */
function _agChoquesCon(fecha, hora, comiteId, excluirId, horaFin) {
    if (!fecha || !hora) return [];
    const c = _agComite(comiteId);
    const ini = _agMin(hora);
    const fin = horaFin && _agMin(horaFin) > ini ? _agMin(horaFin) : ini + _agDuracion(c);
    return _ag.reuniones.filter(x => x.fecha_sesion === fecha && x.id !== excluirId && x.estatus !== 'Cancelada' && x.hora_inicio)
        .filter(x => { const [i, f] = _agRango(x); return i < fin && f > ini; })
        .map(x => ({ r: x, rango: _agRango(x), comunes: _agComunes(c, _agComite(x.comite_id)) }));
}
/** Horas libres de ese día (8:00 a 18:00, cada media hora) para la duración del comité. */
function _agHorasLibres(fecha, comiteId, excluirId) {
    const dur = _agDuracion(_agComite(comiteId));
    const ocupado = _ag.reuniones.filter(x => x.fecha_sesion === fecha && x.id !== excluirId && x.estatus !== 'Cancelada' && x.hora_inicio).map(x => _agRango(x));
    const libres = [];
    for (let m = 8 * 60; m + dur <= 19 * 60; m += 30) if (!ocupado.some(([i, f]) => i < m + dur && f > m)) libres.push(_agHoraDeMin(m));
    return libres;
}
function _agTextoChoque(ch) {
    return ch.map(x => `<b>${_agEsc(_agEtiqueta(_agComite(x.r.comite_id)))}</b> (${_agHoraDeMin(x.rango[0])}–${_agHoraDeMin(x.rango[1])}${x.comunes ? `, ${x.comunes} ${x.comunes === 1 ? 'integrante' : 'integrantes'} en común` : ''})`).join(', ');
}
/**
 * Aviso del día al elegir fecha y hora. Si choca: lo dice, propone horas libres
 * (tocarlas pone la hora en el campo «horaInput») y, al administrador, le deja
 * autorizar el choque escribiendo por qué.
 */
function _agAvisoDia(fecha, hora, comiteId, excluirId, horaInput) {
    if (!fecha) return '';
    const mismo = _ag.reuniones.filter(x => x.fecha_sesion === fecha && x.id !== excluirId && x.estatus !== 'Cancelada');
    if (mismo.some(x => x.comite_id === comiteId))
        return `<div class="ag2-aviso is-err"><i class="fas fa-circle-xmark"></i><span>Este comité <b>ya tiene una sesión</b> ese día. Elige otra fecha.</span></div>`;
    const dw = _agDeISO(fecha).getDay();
    const finde = dw === 0 || dw === 6 ? `<div class="ag2-aviso is-warn"><i class="fas fa-calendar-xmark"></i><span>Es <b>${_AG_DOW[dw]}</b>.</span></div>` : '';
    const sinHora = !hora ? `<div class="ag2-aviso is-warn"><i class="fas fa-clock"></i><span>Pon la <b>hora</b>: sin ella no se puede revisar que no choque con otra sesión.</span></div>` : '';
    const ch = _agChoquesCon(fecha, hora, comiteId, excluirId);
    if (ch.length) {
        const libres = _agHorasLibres(fecha, comiteId, excluirId).slice(0, 8);
        const dur = _agDuracion(_agComite(comiteId));
        return finde + `<div class="ag2-aviso is-err" data-choque="1"><i class="fas fa-triangle-exclamation"></i><span><b>Choca</b> con ${_agTextoChoque(ch)}.
            Una sesión de este comité dura ${dur >= 60 && dur % 60 === 0 ? dur / 60 + ' h' : dur + ' min'}.
            ${libres.length && horaInput ? `<br>Horas libres ese día: ${libres.map(h => `<button type="button" class="ag2-chip ag2-libre" onclick="const i=document.getElementById('${horaInput}');i.value='${h}';i.dispatchEvent(new Event('change'))">${h}</button>`).join(' ')}`
                : libres.length ? '' : '<br>Ese día ya no hay horario libre: elige otra fecha.'}</span></div>`
            + (_agIsAdmin() ? `<div class="ag2-aviso is-warn"><i class="fas fa-user-shield"></i><span style="flex:1">Como administrador puedes <b>autorizar el choque</b>; queda registrado.
                <input class="ag2-in" id="ag2-choque-motivo" maxlength="300" placeholder="¿Por qué se autoriza? (si lo dejas vacío, no se guarda)" style="margin-top:6px"></span></div>` : '');
    }
    if (!mismo.length) return finde + sinHora + `<div class="ag2-aviso is-ok"><i class="fas fa-circle-check"></i><span>Ese día no hay otras sesiones.</span></div>`;
    const txt = mismo.slice().sort((a, b) => (a.hora_inicio || '').localeCompare(b.hora_inicio || ''))
        .map(x => `${_agEsc(_agEtiqueta(_agComite(x.comite_id)))}${x.hora_inicio ? ' ' + _agHoraDeMin(_agRango(x)[0]) + '–' + _agHoraDeMin(_agRango(x)[1]) : ''}`).join(', ');
    return finde + sinHora + `<div class="ag2-aviso is-info"><i class="fas fa-circle-info"></i><span>Ese día también: ${txt}. No se enciman.</span></div>`;
}
/**
 * ¿Se puede guardar? Devuelve { ok } o { ok:false, msg }, y en «autorizado» el motivo
 * si un administrador autorizó el choque.
 */
function _agRevisarHorario(fecha, hora, comiteId, excluirId) {
    if (!hora) return _agIsAdmin() ? { ok: true } : { ok: false, msg: 'Pon la hora de la sesión: sin ella no se puede revisar que no choque con otra.' };
    const ch = _agChoquesCon(fecha, hora, comiteId, excluirId);
    if (!ch.length) return { ok: true };
    const motivo = (document.getElementById('ag2-choque-motivo')?.value || '').trim();
    if (_agIsAdmin() && motivo) return { ok: true, autorizado: motivo };
    return { ok: false, msg: 'Choca con ' + ch.map(x => _agEtiqueta(_agComite(x.r.comite_id)) + ' (' + _agHoraDeMin(x.rango[0]) + '–' + _agHoraDeMin(x.rango[1]) + ')').join(', ')
        + (_agIsAdmin() ? '. Para guardarla así, escribe por qué se autoriza el choque.' : '. Elige otra hora o fecha.') };
}
/** Lo que dice la base al no dejar guardar, en palabras de la agenda. */
function _agMensajeBase(error) {
    if (!error) return '';
    const m = String(error.message || '');
    if (error.code === '23P01' || /^CHOQUE:/.test(m)) return m.replace(/^CHOQUE:\s*/, '') + '. Elige otra hora o fecha.';
    if (error.code === '23505') return 'este comité ya tiene una sesión ese día.';
    if (error.code === '42501') return /celebrada/i.test(m) ? m : 'no tienes permiso para cambiar sesiones de esa área.';
    return m;
}
/** Manda enseguida los avisos que dejó la base (p. ej. de una reagenda). */
function _agDespacharAvisos() {
    try { if (window.AifaPush && typeof window.AifaPush.despachar === 'function') window.AifaPush.despachar().catch(() => {}); } catch (_) { /* el reloj de la base los manda */ }
}

/* ═══════════════════════════════════════════════════════════════════
   RESPONSABLES POR ÁREA — el administrador elige quién agenda por cada
   área (db/agenda_areas_seguridad.sql: agenda_responsables).
═══════════════════════════════════════════════════════════════════ */
async function agResponsables() {
    if (!_agIsAdmin()) { _agToast('Sólo un administrador asigna responsables.', '#dc2626'); return; }
    const sb = _agSB();
    if (!sb) return;
    _agPintarModal(_agCabecera(null, '', '<i class="fas fa-user-tag me-2" style="color:var(--ag2-ac)"></i>Responsables por área',
        'Quién agenda los comités y sesiones de cada área') + '<div class="ag2-m-body" id="ag2-resp"><div class="ag2-vacio">Cargando…</div></div>');
    const [rl, rp, rs] = await Promise.all([sb.rpc('agenda_responsables_lista'), sb.rpc('agenda_alertas_personas'), sb.rpc('agenda_sin_area')]);
    const box = document.getElementById('ag2-resp');
    if (!box) return;
    if (rl.error) {
        box.innerHTML = `<div class="ag2-aviso is-err"><i class="fas fa-triangle-exclamation"></i><span>${/agenda_responsables_lista|PGRST202|42883/.test((rl.error.message || '') + rl.error.code)
            ? 'Falta correr <b>db/agenda_areas_seguridad.sql</b> en Supabase.' : _agEsc(rl.error.message)}</span></div>`;
        return;
    }
    _ag.resp = { sinArea: rs && !rs.error ? rs.data || [] : [], lista: rl.data || [], personas: (rp.data || []).slice().sort((a, b) => String(a.nombre || a.email).localeCompare(String(b.nombre || b.email), 'es')) };
    _agPintarResponsables();
}
function _agPintarResponsables() {
    const box = document.getElementById('ag2-resp');
    if (!box || !_ag.resp) return;
    const { lista, personas, sinArea } = _ag.resp;
    const porArea = {};
    lista.forEach(x => { (porArea[x.area] = porArea[x.area] || []).push(x); });
    const areas = Object.keys(AG_AREA).filter(k => porArea[k] || _ag.comites.some(c => c.area === k));
    const avisoSin = (sinArea || []).length ? `<div class="ag2-aviso is-warn" style="margin-top:0"><i class="fas fa-user-clock"></i><span>
        <b>${sinArea.length === 1 ? 'Una persona tiene' : sinArea.length + ' personas tienen'} la Agenda pero ningún área</b>: entran y sólo pueden consultar.
        ${sinArea.map(p => `<button type="button" class="ag2-chip" onclick="_agElegirPersonaResp('${p.user_id}')">${_agEsc(p.nombre || p.email)}</button>`).join(' ')}</span></div>` : '';
    box.innerHTML = avisoSin + `<p class="ag2-m-nota" style="margin:0 0 10px">Cada responsable <b>ve toda la agenda</b> y <b>agenda, reagenda y cancela</b> sólo lo de sus áreas. Una persona puede llevar varias áreas.
        Lo más fácil es elegir su área al <b>crear su usuario</b> (rol <b>Lector</b> y el módulo «Agenda de Comités»); aquí se cambia después.
        La persona debe <b>volver a entrar</b> para ver sus permisos nuevos.</p>
        <div class="ag2-f" style="align-items:end">
            <div><label class="ag2-lbl" for="ag2-resp-persona">Persona</label><select class="ag2-in" id="ag2-resp-persona"><option value="">Elige a la persona…</option>
                ${personas.map(p => `<option value="${_agEsc(p.user_id)}">${_agEsc(p.nombre || p.email)}${p.nombre && p.email ? ' · ' + _agEsc(p.email) : ''}</option>`).join('')}</select></div>
            <div><label class="ag2-lbl" for="ag2-resp-area">Área</label><select class="ag2-in" id="ag2-resp-area"><option value="">Elige el área…</option>
                ${Object.keys(AG_AREA).map(k => `<option value="${k}">${_agEsc(AG_AREA[k].name)} (${k})</option>`).join('')}</select></div>
            <div class="is-full"><button type="button" class="ag2-b ag2-b-pri" id="ag2-resp-ok" onclick="_agAsignarResponsable()"><i class="fas fa-plus"></i>Asignar</button></div>
        </div>
        <div class="ag2-resp-lista">${areas.map(k => `<div class="ag2-resp-area">${_agPillArea(k)}<b>${_agEsc(AG_AREA[k].name)}</b>
            ${(porArea[k] || []).length ? (porArea[k] || []).map(x => `<span class="ag2-resp-p">${_agEsc(x.nombre || x.email)}
                <button type="button" title="Quitar" aria-label="Quitar a ${_agEsc(x.nombre || x.email)} de ${k}" onclick="_agQuitarResponsable('${x.user_id}','${k}')"><i class="fas fa-xmark"></i></button></span>`).join('')
                : '<small class="ag2-resp-nadie">Sin responsable: sólo los administradores agendan lo de esta área.</small>'}</div>`).join('')}</div>`;
    if (window.ComboBonito) ['ag2-resp-persona', 'ag2-resp-area'].forEach(id => { const s = document.getElementById(id); if (s) window.ComboBonito.mejorar(s); });
}
function _agElegirPersonaResp(uid) {
    const sel = document.getElementById('ag2-resp-persona');
    if (!sel) return;
    sel.value = uid;
    sel.dispatchEvent(new Event('change'));
    document.getElementById('ag2-resp-area')?.focus();
}
async function _agAsignarResponsable() {
    const uid = document.getElementById('ag2-resp-persona')?.value;
    const area = document.getElementById('ag2-resp-area')?.value;
    if (!uid || !area) { _agToast('Elige a la persona y el área.', '#dc2626'); return; }
    const { error } = await _agSB().from('agenda_responsables').insert({ user_id: uid, area });
    if (error && error.code !== '23505') { _agToast('No se asignó: ' + error.message, '#dc2626'); return; }
    window.logHistory?.('EDITAR', 'agenda_responsables', uid, { summary: `Responsable de agenda asignado al área ${area}` });
    _agToast('Listo: ya agenda lo de ' + area + '. Dile que salga y vuelva a entrar para ver sus permisos.', '#059669');
    await agResponsables();
}
async function _agQuitarResponsable(uid, area) {
    const p = (_ag.resp && _ag.resp.lista.find(x => x.user_id === uid && x.area === area)) || {};
    if (!confirm(`¿Quitar a ${p.nombre || p.email || 'esta persona'} como responsable de ${area}? Seguirá viendo la agenda.`)) return;
    const { error } = await _agSB().from('agenda_responsables').delete().eq('user_id', uid).eq('area', area);
    if (error) { _agToast('No se quitó: ' + error.message, '#dc2626'); return; }
    window.logHistory?.('EDITAR', 'agenda_responsables', uid, { summary: `Responsable de agenda quitado del área ${area}` });
    await agResponsables();
}

/* ═══════════════════════════════════════════════════════════════════
   PLANEAR EL AÑO SIGUIENTE — casi todos los comités sesionan las mismas
   semanas cada año: copia las sesiones del año, cada una al mismo día
   de la semana y la misma semana del mes («2.º martes de marzo»), a la
   misma hora. Lo que chocaría no se agenda: se lista para acomodarlo.
═══════════════════════════════════════════════════════════════════ */
/** El mismo «n-ésimo día de la semana» del mismo mes, un año después (el último, si no existe). */
function _agMismaSemanaSiguienteAnio(fecha) {
    const d = _agDeISO(fecha);
    const nth = Math.floor((d.getDate() - 1) / 7);
    const dw = d.getDay();
    const y = d.getFullYear() + 1, m = d.getMonth();
    const primero = new Date(y, m, 1);
    let dia = 1 + ((dw - primero.getDay() + 7) % 7) + nth * 7;
    const enMes = new Date(y, m + 1, 0).getDate();
    while (dia > enMes) dia -= 7;
    return `${y}-${_agPad(m + 1)}-${_agPad(dia)}`;
}
function agPlanearAnio() {
    if (!_agCanEditAny()) { _agToast('Tu acceso a la agenda es de consulta.', '#dc2626'); return; }
    const y = _ag.calYear || new Date().getFullYear();
    const propuestas = _agPropuestaAnio(y);
    const n = propuestas.filter(p => p.estado === 'ok').length;
    const fila = p => `<li class="ag2-plan-${p.estado}">${_agPillArea(p.c.area)}<span><b>${_agEsc(_agEtiqueta(p.c))}</b> · ${_agEsc(_agFechaCorta(p.fecha))}${p.hora ? ' ' + _agHora(p.hora) : ''}
        <small>${p.estado === 'ok' ? 'se agenda' : p.estado === 'ya' ? 'ya tiene sesión ese mes' : _agEsc(p.motivo)}</small></span></li>`;
    _agPintarModal(_agCabecera(null, '', `<i class="fas fa-wand-magic-sparkles me-2" style="color:var(--ag2-ac)"></i>Planear ${y + 1}`,
        `Copia las sesiones de ${y} de ${_agIsAdmin() ? 'todas las áreas' : 'tus áreas'} a las mismas semanas de ${y + 1}`) +
        `<div class="ag2-m-body">${propuestas.length ? `<p class="ag2-m-nota" style="margin:0 0 8px">Cada sesión va al mismo día de la semana y la misma semana del mes, a la misma hora.
            Las que chocarían o ya existen no se agendan; acomódalas después a mano.</p>
            <ul class="ag2-plan">${propuestas.map(fila).join('')}</ul>`
            : `<div class="ag2-vacio">No hay sesiones de ${y} de ${_agIsAdmin() ? 'ningún área' : 'tus áreas'} para copiar.</div>`}</div>
        <div class="ag2-m-foot"><span class="ag2-m-nota">${n} de ${propuestas.length} se pueden agendar</span>
            <button type="button" class="ag2-b" data-bs-dismiss="modal">Cancelar</button>
            ${n ? `<button type="button" class="ag2-b ag2-b-pri" id="ag2-plan-ok" onclick="_agGuardarPlan(${y})"><i class="fas fa-check"></i>Agendar ${n} ${n === 1 ? 'sesión' : 'sesiones'}</button>` : ''}</div>`);
}
function _agPropuestaAnio(y) {
    const fuente = _ag.reuniones.filter(r => String(r.fecha_sesion).startsWith(y + '-') && r.estatus !== 'Cancelada' && _agCanEdit(_agAreaDe(r)))
        .sort((a, b) => (a.fecha_sesion + (a.hora_inicio || '')).localeCompare(b.fecha_sesion + (b.hora_inicio || '')));
    const nuevas = [];
    return fuente.map(r => {
        const c = _agComite(r.comite_id);
        const fecha = _agMismaSemanaSiguienteAnio(r.fecha_sesion);
        const hora = r.hora_inicio || c.hora_sesion || null;
        const p = { r, c, fecha, hora, estado: 'ok', motivo: '' };
        const mes = fecha.slice(0, 7);
        if (_ag.reuniones.concat(nuevas).some(x => x.comite_id === r.comite_id && String(x.fecha_sesion).startsWith(mes) && x.estatus !== 'Cancelada')) p.estado = 'ya';
        else if (!hora) { p.estado = 'no'; p.motivo = 'sin hora: agéndala a mano'; }
        else {
            const ch = _agChoquesCon(fecha, hora, r.comite_id, null)
                .concat(nuevas.filter(x => x.fecha_sesion === fecha).filter(x => { const [i, f] = _agRango(x); const a = _agMin(hora); return i < a + _agDuracion(c) && f > a; }).map(x => ({ r: x })));
            if (ch.length) { p.estado = 'no'; p.motivo = 'chocaría con ' + ch.map(x => _agEtiqueta(_agComite(x.r.comite_id))).join(', '); }
        }
        if (p.estado === 'ok') nuevas.push({ comite_id: r.comite_id, fecha_sesion: fecha, hora_inicio: hora, estatus: 'Programada' });
        return p;
    });
}
async function _agGuardarPlan(y) {
    const propuestas = _agPropuestaAnio(y).filter(p => p.estado === 'ok');
    const sb = _agSB();
    if (!sb || !propuestas.length) return;
    const btn = document.getElementById('ag2-plan-ok');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>Agendando…'; }
    let bien = 0;
    const fallas = [];
    for (const p of propuestas) {
        const data = { comite_id: p.c.id, area: p.c.area, fecha_sesion: p.fecha, hora_inicio: p.hora, estatus: 'Programada',
            numero_sesion: _agSugerirNumero(p.c.id, p.fecha) };
        const { data: ins, error } = await sb.from('agenda_reuniones').insert(data).select('*').single();
        if (error) { fallas.push(`${_agEtiqueta(p.c)} ${_agFechaCorta(p.fecha)}: ${_agMensajeBase(error)}`); continue; }
        _ag.reuniones.push(Object.assign({}, data, ins || {}));
        bien++;
    }
    window.logHistory?.('CREAR', 'agenda_reuniones', null, { summary: `Planeación ${y + 1}: ${bien} sesiones agendadas` });
    _ag.calYear = y + 1; _ag.calMonth = 0;
    _agRefreshActiveTab();
    _agPintarModal(_agCabecera(null, '', `Planeación ${y + 1}`, `${bien} ${bien === 1 ? 'sesión agendada' : 'sesiones agendadas'}`) +
        `<div class="ag2-m-body">${fallas.length ? `<div class="ag2-aviso is-warn"><i class="fas fa-triangle-exclamation"></i><span>No se agendaron: ${fallas.map(_agEsc).join('; ')}</span></div>`
            : '<div class="ag2-aviso is-ok"><i class="fas fa-circle-check"></i><span>Listo. Revisa el calendario y ajusta lo que haga falta.</span></div>'}</div>
        <div class="ag2-m-foot"><span class="ag2-m-nota"></span><button type="button" class="ag2-b ag2-b-pri" data-bs-dismiss="modal">Listo</button></div>`);
}

function agReagendar(id) {
    const r = _ag.reuniones.find(x => x.id === id);
    if (!r) return;
    if (!_agCanEdit(_agAreaDe(r))) { _agToast('Sólo el área responsable o un administrador reagenda esta sesión.', '#dc2626'); return; }
    if (r.estatus === 'Celebrada' && !_agIsAdmin()) { _agToast('Una sesión ya celebrada no se reagenda.', '#dc2626'); return; }
    const admin = _agIsAdmin();
    const c = _agComite(r.comite_id);
    const ac = _agColor(_agAreaDe(r));
    const base = r.fecha_sesion < _agHoyISO() ? _agHoyISO() : r.fecha_sesion;
    const rapidas = [['+1 semana', _agSumarDias(base, 7)], ['+2 semanas', _agSumarDias(base, 14)], ['+1 mes', _agSumarMes(base)]];
    _agPintarModal(
        _agCabecera(ac, _agPillArea(_agAreaDe(r)), 'Reagendar sesión', _agEsc([_agEtiqueta(c), r.numero_sesion].filter(Boolean).join(' · '))) +
        `<div class="ag2-m-body">
            <div class="ag2-antes"><i class="far fa-calendar"></i><span>Fecha actual: <b class="ag2-cap d-inline-block">${_agEsc(_agFechaLarga(r.fecha_sesion))}</b>${r.hora_inicio ? ' · ' + _agHora(r.hora_inicio) + ' h' : ''}</span></div>
            <div class="ag2-f">
                <div><label class="ag2-lbl" for="ag2-rg-fecha">Nueva fecha <span class="req">*</span></label>
                    <input type="date" class="ag2-in" id="ag2-rg-fecha" value="" oninput="_agRgAviso('${r.id}')" onchange="_agRgAviso('${r.id}')"></div>
                <div><label class="ag2-lbl" for="ag2-rg-hora">Hora</label>
                    <input type="time" class="ag2-in" id="ag2-rg-hora" value="${_agHora(r.hora_inicio || c.hora_sesion)}" oninput="_agRgAviso('${r.id}')" onchange="_agRgAviso('${r.id}')"></div>
                <div class="is-full ag2-chips" style="margin-top:-6px">${rapidas.map(([t, f]) =>
                    `<button type="button" class="ag2-chip" data-fecha="${f}" onclick="const i=document.getElementById('ag2-rg-fecha');i.value='${f}';i.dispatchEvent(new Event('change'))">${t}<small>${_agEsc(_agFechaCorta(f))}</small></button>`).join('')}</div>
                <div class="is-full"><label class="ag2-lbl" for="ag2-rg-motivo">Motivo ${admin ? '<span class="opc">recomendado · queda registrado</span>' : '<span class="req">*</span> <span class="opc">queda registrado y se avisa</span>'}</label>
                    <textarea class="ag2-in" id="ag2-rg-motivo" rows="2" maxlength="300" placeholder="Ej. Agenda del presidente, día inhábil, falta de quórum…"></textarea></div>
            </div>
            <div id="ag2-rg-aviso"></div>
        </div>
        <div class="ag2-m-foot"><span class="ag2-m-nota"><i class="fas fa-bell me-1"></i>Se avisa a quienes reciben las alertas y a las áreas con integrantes en común</span>
            <button type="button" class="ag2-b" onclick="agAbrirSesion('${r.id}')">Volver</button>
            <button type="button" class="ag2-b ag2-b-pri" id="ag2-rg-ok" onclick="_agGuardarReagenda('${r.id}')"><i class="fas fa-rotate"></i>Reagendar</button></div>`);
    setTimeout(() => document.getElementById('ag2-rg-fecha')?.focus(), 250);
}
function _agRgAviso(id) {
    const r = _ag.reuniones.find(x => x.id === id);
    const box = document.getElementById('ag2-rg-aviso');
    if (!r || !box) return;
    const motivo = document.getElementById('ag2-choque-motivo')?.value || '';
    box.innerHTML = _agAvisoDia(document.getElementById('ag2-rg-fecha').value, document.getElementById('ag2-rg-hora').value, r.comite_id, r.id, 'ag2-rg-hora');
    const m = document.getElementById('ag2-choque-motivo');
    if (m) m.value = motivo;
}
const _agColumnaFalta = e => e && (e.code === '42703' || e.code === 'PGRST204' || /reprogramad|motivo_reprogramacion/i.test(e.message || ''));

async function _agGuardarReagenda(id) {
    const r = _ag.reuniones.find(x => x.id === id);
    if (!r || !_agCanEdit(_agAreaDe(r))) return;
    const fecha = document.getElementById('ag2-rg-fecha').value;
    const hora = document.getElementById('ag2-rg-hora').value || null;
    const motivo = document.getElementById('ag2-rg-motivo').value.trim();
    if (!fecha) { document.getElementById('ag2-rg-fecha').focus(); _agToast('Elige la nueva fecha.', '#dc2626'); return; }
    if (fecha === r.fecha_sesion && _agHora(hora) === _agHora(r.hora_inicio)) { _agToast('Es la misma fecha y hora que ya tiene.', '#dc2626'); return; }
    if (_ag.reuniones.some(x => x.comite_id === r.comite_id && x.fecha_sesion === fecha && x.id !== r.id)) {
        _agToast('Este comité ya tiene una sesión ese día.', '#dc2626'); return;
    }
    if (!motivo && !_agIsAdmin()) { _agToast('Escribe el motivo: queda registrado y se avisa a las áreas.', '#dc2626'); document.getElementById('ag2-rg-motivo').focus(); return; }
    const rev = _agRevisarHorario(fecha, hora, r.comite_id, r.id);
    if (!rev.ok) { _agToast(rev.msg, '#dc2626'); _agRgAviso(id); return; }
    const sb = _agSB();
    if (!sb) return;
    const btn = document.getElementById('ag2-rg-ok');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>Guardando…'; }
    const quien = sessionStorage.getItem('user_fullname') || sessionStorage.getItem('currentUser') || '';
    const base = { fecha_sesion: fecha, hora_inicio: hora, estatus: 'Programada' };
    if (rev.autorizado) base.choque_autorizado = rev.autorizado;
    const completo = Object.assign({}, base, { reprogramada_de: r.fecha_sesion, motivo_reprogramacion: motivo || null,
        reprogramada_por: quien || null, reprogramada_en: new Date().toISOString() });
    let { error } = await sb.from('agenda_reuniones').update(completo).eq('id', id);
    let guardado = completo;
    if (error && _agColumnaFalta(error)) {
        // La base aún no tiene las columnas: se deja constancia en observaciones.
        guardado = Object.assign({}, base, { observaciones: [r.observaciones,
            `Reagendada del ${_agFechaCorta(r.fecha_sesion)}${r.hora_inicio ? ' ' + _agHora(r.hora_inicio) : ''}${motivo ? ': ' + motivo : ''}${quien ? ' (' + quien + ')' : ''}`].filter(Boolean).join('\n') });
        ({ error } = await sb.from('agenda_reuniones').update(guardado).eq('id', id));
    }
    if (error) {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-rotate"></i>Reagendar'; }
        _agToast('No se reagendó: ' + _agMensajeBase(error), '#dc2626');
        return;
    }
    window.logHistory?.('EDITAR', 'agenda_reuniones', id, {
        old: { fecha_sesion: r.fecha_sesion, hora_inicio: r.hora_inicio, estatus: r.estatus }, new: guardado,
        summary: `Reagendada: ${_agEtiqueta(_agComite(r.comite_id))} ${r.numero_sesion || ''} del ${_agFechaCorta(r.fecha_sesion)} al ${_agFechaCorta(fecha)}${motivo ? ' — ' + motivo : ''}`,
    });
    Object.assign(r, guardado);
    const d = _agDeISO(fecha);
    _ag.calYear = d.getFullYear(); _ag.calMonth = d.getMonth();
    _agRefreshActiveTab();
    agAbrirSesion(id);
    _agDespacharAvisos();
    _agToast('Sesión reagendada al ' + _agFechaCorta(fecha) + ' ✓', '#4f46e5');
}

/* ═══════════════════════════════════════════════════════════════════
   NUEVA SESIÓN — comité, fecha y listo. El nombre se sugiere solo.
═══════════════════════════════════════════════════════════════════ */
function _agSugerirNumero(comiteId, fecha) {
    if (!comiteId || !fecha) return '';
    const y = fecha.slice(0, 4);
    const previas = _ag.reuniones.filter(x => x.comite_id === comiteId && String(x.fecha_sesion).startsWith(y) && x.fecha_sesion < fecha && x.estatus !== 'Cancelada').length;
    return `${previas + 1}ª Sesión Ordinaria ${y}`;
}
function agNuevaSesion(opts) {
    if (!_agCanEditAny()) { _agToast('Tu acceso a la agenda es de consulta.', '#dc2626'); return; }
    const o = opts || {};
    const editables = _ag.comites.filter(c => _agCanEdit(c.area));
    if (!editables.length) {   // sin comités todavía: primero se crea el comité
        agNuevoComite({ luegoSesion: { fecha: o.fecha || '' } });
        _agToast('Tu área aún no tiene comités: créalo y enseguida agendas la sesión.', '#4f46e5');
        return;
    }
    const area = _agAreaActiva();
    const sel = o.comiteId || (editables.length === 1 ? editables[0].id : null);
    const c0 = sel ? _agComite(sel) : null;
    const enArea = area !== 'all' ? editables.filter(c => c.area === area) : [];
    _ag.nueva = { comiteId: sel, numeroTocado: false, lista: enArea.length ? enArea.concat(editables.filter(c => c.area !== area)) : editables };
    _agPintarModal(
        _agCabecera(null, '', '<i class="fas fa-calendar-plus me-2" style="color:var(--ag2-ac)"></i>Nueva sesión', 'Comité, fecha y hora. Te avisa si choca con otra sesión.') +
        `<div class="ag2-m-body"><div class="ag2-f">
            <div class="is-full"><label class="ag2-lbl">¿De qué comité? <span class="req">*</span></label><div id="ag2-ns-comite"></div></div>
            <div><label class="ag2-lbl" for="ag2-ns-fecha">Fecha <span class="req">*</span></label>
                <input type="date" class="ag2-in" id="ag2-ns-fecha" value="${_agEsc(o.fecha || '')}" onchange="_agNsCambio()" oninput="_agNsCambio()"></div>
            <div><label class="ag2-lbl" for="ag2-ns-hora">Hora <span class="req">*</span></label>
                <input type="time" class="ag2-in" id="ag2-ns-hora" value="${_agHora(c0 && c0.hora_sesion)}" onchange="_agNsCambio()" oninput="_agNsCambio()"></div>
            <div class="is-full"><label class="ag2-lbl" for="ag2-ns-numero">Nombre de la sesión <span class="opc">se sugiere solo</span></label>
                <input class="ag2-in" id="ag2-ns-numero" maxlength="120" placeholder="Ej. 5ª Sesión Ordinaria 2026" oninput="_ag.nueva.numeroTocado=true"></div>
            <div class="is-full"><label class="ag2-lbl" for="ag2-ns-obs">Notas <span class="opc">opcional</span></label>
                <textarea class="ag2-in" id="ag2-ns-obs" rows="2" maxlength="1000" placeholder="Lugar, liga de la videollamada, pendientes…"></textarea></div>
        </div><div id="ag2-ns-aviso"></div></div>
        <div class="ag2-m-foot"><span class="ag2-m-nota"></span>
            <button type="button" class="ag2-b" data-bs-dismiss="modal">Cancelar</button>
            <button type="button" class="ag2-b ag2-b-pri" id="ag2-ns-ok" onclick="_agGuardarNueva()"><i class="fas fa-check"></i>Guardar sesión</button></div>`);
    _agNsPintarComite();
    _agNsCambio();
}
function _agNsPintarComite(q) {
    const box = document.getElementById('ag2-ns-comite');
    if (!box || !_ag.nueva) return;
    const sel = _ag.nueva.comiteId && _agComite(_ag.nueva.comiteId);
    if (sel && sel.id) {
        const ac = _agColor(sel.area);
        box.innerHTML = `<div class="ag2-elegido" style="--c:${ac.border};--bg:${ac.bg};--tx:${ac.color}">${_agPillArea(sel.area)}
            <span><b>${_agEsc(_agEtiqueta(sel))}</b><small>${_agEsc(sel.nombre || '')}</small></span>
            <button type="button" onclick="_ag.nueva.comiteId=null;_agNsPintarComite();_agNsCambio()">Cambiar</button></div>`;
        return;
    }
    const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const partes = norm(q).split(/\s+/).filter(Boolean);
    const lista = _ag.nueva.lista.filter(c => partes.every(p => norm([c.acronimo, c.nombre, c.area].join(' ')).includes(p)));
    if (!document.getElementById('ag2-ns-q')) {
        box.innerHTML = `<div class="ag2-buscar"><i class="fas fa-magnifying-glass"></i>
            <input class="ag2-in" id="ag2-ns-q" placeholder="Escribe siglas o nombre, ej. COYH" autocomplete="off"
                oninput="_agNsPintarComite(this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();document.querySelector('#ag2-ns-lista .ag2-op[data-comite]')?.click();}"></div>
            <div class="ag2-lista" id="ag2-ns-lista"></div>`;
        setTimeout(() => document.getElementById('ag2-ns-q')?.focus(), 250);
    }
    const q0 = String(q || '').trim();
    // Si el comité no existe, se crea aquí mismo y se vuelve a la sesión.
    const pre = q0 ? `,${/^[A-Za-z]{2,10}$/.test(q0) ? 'siglas' : 'nombre'}:${_agEsc(JSON.stringify(q0))}` : '';
    const crear = `<button type="button" class="ag2-op ag2-op-nuevo" id="ag2-ns-crear"
        onclick="agNuevoComite({luegoSesion:{fecha:document.getElementById('ag2-ns-fecha')?.value||''}${pre}})">
        <i class="fas fa-plus"></i><span>${q0 && !lista.length ? `Crear «${_agEsc(q0)}» como comité nuevo` : '¿No está en la lista? <b>Crear un comité nuevo</b>'}</span></button>`;
    document.getElementById('ag2-ns-lista').innerHTML = (lista.length ? lista.map(c =>
        `<button type="button" class="ag2-op" data-comite="${_agEsc(c.id)}" onclick="_agNsElegir('${c.id}')">${_agPillArea(c.area)}<span><b>${_agEsc(_agEtiqueta(c))}</b>${c.acronimo ? _agEsc(c.nombre || '') : ''}</span></button>`).join('')
        : '<div class="ag2-vacio">Ningún comité coincide.</div>') + crear;
}
function _agNsElegir(id) {
    _ag.nueva.comiteId = id;
    const c = _agComite(id);
    const h = document.getElementById('ag2-ns-hora');
    if (h && !h.value && c.hora_sesion) h.value = _agHora(c.hora_sesion);
    _agNsPintarComite();
    _agNsCambio();
    const f = document.getElementById('ag2-ns-fecha');
    if (f && !f.value) f.focus();
}
function _agNsCambio() {
    const n = _ag.nueva;
    if (!n) return;
    const fecha = document.getElementById('ag2-ns-fecha')?.value;
    const hora = document.getElementById('ag2-ns-hora')?.value;
    const num = document.getElementById('ag2-ns-numero');
    if (num && !n.numeroTocado) num.value = _agSugerirNumero(n.comiteId, fecha);
    const box = document.getElementById('ag2-ns-aviso');
    const motivo = document.getElementById('ag2-choque-motivo')?.value || '';
    if (box) box.innerHTML = n.comiteId ? _agAvisoDia(fecha, hora, n.comiteId, null, 'ag2-ns-hora') : '';
    const m = document.getElementById('ag2-choque-motivo');
    if (m) m.value = motivo;
}
async function _agGuardarNueva() {
    const n = _ag.nueva;
    if (!n) return;
    const c = n.comiteId && _agComite(n.comiteId);
    const fecha = document.getElementById('ag2-ns-fecha').value;
    if (!c || !c.id) { _agToast('Elige el comité.', '#dc2626'); document.getElementById('ag2-ns-q')?.focus(); return; }
    if (!fecha) { _agToast('Elige la fecha.', '#dc2626'); document.getElementById('ag2-ns-fecha').focus(); return; }
    if (!_agCanEdit(c.area)) { _agToast('Sólo puedes agregar sesiones a comités de tu área.', '#dc2626'); return; }
    if (_ag.reuniones.some(x => x.comite_id === c.id && x.fecha_sesion === fecha)) { _agToast('Este comité ya tiene una sesión ese día.', '#dc2626'); return; }
    const rev = _agRevisarHorario(fecha, document.getElementById('ag2-ns-hora').value, c.id, null);
    if (!rev.ok) { _agToast(rev.msg, '#dc2626'); document.getElementById('ag2-ns-hora').focus(); _agNsCambio(); return; }
    const data = {
        comite_id: c.id, area: c.area, fecha_sesion: fecha, estatus: 'Programada',
        hora_inicio: document.getElementById('ag2-ns-hora').value || null,
        numero_sesion: document.getElementById('ag2-ns-numero').value.trim() || null,
        observaciones: document.getElementById('ag2-ns-obs').value.trim() || null,
    };
    if (rev.autorizado) data.choque_autorizado = rev.autorizado;
    const sb = _agSB();
    if (!sb) return;
    const btn = document.getElementById('ag2-ns-ok');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>Guardando…'; }
    const { data: ins, error } = await sb.from('agenda_reuniones').insert(data).select('*').single();
    if (error) {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-check"></i>Guardar sesión'; }
        _agToast('No se guardó: ' + _agMensajeBase(error), '#dc2626');
        return;
    }
    window.logHistory?.('CREAR', 'agenda_reuniones', ins?.id || null, { comite: c.nombre, area: c.area, fecha, numero_sesion: data.numero_sesion, estatus: data.estatus });
    _ag.reuniones.push(Object.assign({}, data, ins || {}));
    const d = _agDeISO(fecha);
    _ag.calYear = d.getFullYear(); _ag.calMonth = d.getMonth();
    _agRefreshActiveTab();
    _agCerrarModal();
    _agToast('Sesión agregada ✓', '#059669');
    setTimeout(() => {
        const cell = document.getElementById('ag-cal-day-' + fecha);
        if (cell && cell.scrollIntoView) cell.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (cell && cell.animate) cell.animate([{ boxShadow: '0 0 0 3px #4f46e5' }, { boxShadow: '0 0 0 0 transparent' }], { duration: 1400 });
    }, 350);
}

/* ═══════════════════════════════════════════════════════════════════
   NUEVO COMITÉ — nombre, siglas, área y listo. Lo demás es opcional y
   se puede completar después con «Editar comité».
═══════════════════════════════════════════════════════════════════ */
const _AG_DURACIONES = [[30, '30 minutos'], [60, '1 hora'], [90, '1 hora y media'], [120, '2 horas'], [150, '2 horas y media'], [180, '3 horas'], [240, '4 horas'], [300, '5 horas'], [360, '6 horas']];
const _AG_FRECUENCIAS = ['Mensual', 'Bimestral', 'Trimestral', 'Semestral', 'Anual', 'Extraordinaria'];
const _AG_GRUPOS_AREA = [
    ['Dirección General', k => k === 'DG'],
    ['Direcciones', k => ['DO', 'DPE', 'DCS', 'DA', 'DJ'].includes(k)],
    ['Gerencias y unidades', k => ['GPE', 'SMS', 'GSO', 'GC', 'UT'].includes(k)],
    ['Subdirecciones', k => k.startsWith('SD-')],
    ['Otros', k => k === 'AFAC'],
];
const _agNorm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
function _agSiglasDe(nombre) {
    const vacias = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'en', 'para', 'por', 'a', 'al', 'con']);
    return String(nombre || '').split(/[\s\-–—/,.]+/).filter(p => p && !vacias.has(_agNorm(p)))
        .map(p => p[0]).join('').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().slice(0, 10);
}

function agNuevoComite(opts) {
    if (!_agCanEditAny()) { _agToast('Tu acceso a la agenda es de consulta.', '#dc2626'); return; }
    const o = opts || {};
    const admin = _agIsAdmin();
    const misAreas = _agMisAreas();
    const miArea = misAreas[0] || '';
    const activa = _agAreaActiva();
    const area0 = admin ? (o.area || (activa !== 'all' ? activa : '')) : (misAreas.includes(activa) ? activa : miArea);
    _ag.nuevoComite = { siglasTocadas: !!o.siglas, frecuencia: '', luegoSesion: o.luegoSesion || null };
    const opcionesArea = _AG_GRUPOS_AREA.map(([g, f]) => {
        const ks = Object.keys(AG_AREA).filter(f);
        return ks.length ? `<optgroup label="${g}">${ks.map(k => `<option value="${k}"${k === area0 ? ' selected' : ''}>${_agEsc(AG_AREA[k].name)} (${k})</option>`).join('')}</optgroup>` : '';
    }).join('');
    const campoArea = admin
        ? `<select class="ag2-in" id="ag2-nc-area" onchange="_agNcCambio()"><option value="">Elige el área…</option>${opcionesArea}</select>`
        : misAreas.length > 1
        ? `<select class="ag2-in" id="ag2-nc-area" onchange="_agNcCambio()">${misAreas.map(k => `<option value="${_agEsc(k)}"${k === area0 ? ' selected' : ''}>${_agEsc((AG_AREA[k] || {}).name || k)} (${_agEsc(k)})</option>`).join('')}</select>`
        : `<div class="ag2-in d-flex align-items-center gap-2" style="background:var(--ag2-sf2)">${_agPillArea(miArea)}<span>${_agEsc((AG_AREA[miArea] || {}).name || miArea)}</span></div>
           <input type="hidden" id="ag2-nc-area" value="${_agEsc(miArea)}">`;
    _agPintarModal(
        _agCabecera(null, '', '<i class="fas fa-users-gear me-2" style="color:var(--ag2-ac)"></i>Nuevo comité',
            'Nombre, siglas y área. Lo demás es opcional y se completa cuando quieras.') +
        `<div class="ag2-m-body"><div class="ag2-f">
            <div class="is-full"><label class="ag2-lbl" for="ag2-nc-nombre">Nombre del comité <span class="req">*</span></label>
                <input class="ag2-in" id="ag2-nc-nombre" maxlength="200" value="${_agEsc(o.nombre || '')}" placeholder="Ej. Comité de Bienes Muebles" oninput="_agNcCambio(true)"></div>
            <div><label class="ag2-lbl" for="ag2-nc-siglas">Siglas <span class="opc">se sugieren solas</span></label>
                <input class="ag2-in" id="ag2-nc-siglas" maxlength="20" value="${_agEsc(o.siglas || '')}" placeholder="Ej. CBM" style="text-transform:uppercase"
                    oninput="_ag.nuevoComite.siglasTocadas=!!this.value.trim();_agNcCambio()"></div>
            <div><label class="ag2-lbl" for="ag2-nc-area">Área responsable <span class="req">*</span></label>${campoArea}</div>
            <div class="is-full"><label class="ag2-lbl">¿Cada cuándo sesiona? <span class="opc">opcional</span></label>
                <div class="ag2-chips" id="ag2-nc-frec">${_AG_FRECUENCIAS.map(f => `<button type="button" class="ag2-chip" data-frec="${f}" aria-pressed="false" onclick="_agNcFrecuencia('${f}')">${f}</button>`).join('')}</div></div>
            <div><label class="ag2-lbl" for="ag2-nc-hora">Hora habitual <span class="opc">opcional</span></label>
                <input type="time" class="ag2-in" id="ag2-nc-hora"></div>
            <div><label class="ag2-lbl" for="ag2-nc-dur">¿Cuánto dura una sesión? <span class="opc">para revisar choques</span></label>
                <select class="ag2-in" id="ag2-nc-dur">${_AG_DURACIONES.map(([m, t]) => `<option value="${m}"${m === _AG_DURACION ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
            <div><label class="ag2-lbl" for="ag2-nc-preside">Preside <span class="opc">opcional</span></label>
                <input class="ag2-in" id="ag2-nc-preside" maxlength="200" placeholder="Nombre o cargo"></div>
            <details class="is-full ag2-nc-mas" id="ag2-nc-mas"><summary><i class="fas fa-plus"></i>Más datos: descripción, integrantes y fundamento legal</summary>
                <div class="ag2-f" style="margin-top:12px">
                <div class="is-full"><label class="ag2-lbl" for="ag2-nc-desc">Descripción</label>
                    <textarea class="ag2-in" id="ag2-nc-desc" rows="2" maxlength="2000" placeholder="Propósito y alcance del comité"></textarea></div>
                <div class="is-full"><label class="ag2-lbl" for="ag2-nc-integrantes">Integrantes <span class="opc">uno por renglón · Nombre — Cargo</span></label>
                    <textarea class="ag2-in" id="ag2-nc-integrantes" rows="4" maxlength="5000" placeholder="Juan Pérez — Presidente&#10;María García — Secretaria Técnica"></textarea></div>
                <div class="is-full"><label class="ag2-lbl" for="ag2-nc-fundamento">Fundamento legal</label>
                    <textarea class="ag2-in" id="ag2-nc-fundamento" rows="2" maxlength="2000" placeholder="Ley, artículo o acuerdo que le da origen"></textarea></div>
                </div></details>
        </div><div id="ag2-nc-aviso"></div></div>
        <div class="ag2-m-foot"><span class="ag2-m-nota">${admin || misAreas.length > 1 ? '' : '<i class="fas fa-circle-info me-1"></i>Se crea en tu área'}</span>
            <button type="button" class="ag2-b" ${o.luegoSesion ? `onclick="agNuevaSesion(${_agEsc(JSON.stringify({ fecha: o.luegoSesion.fecha || '' }))})"` : 'data-bs-dismiss="modal"'}>${o.luegoSesion ? 'Volver' : 'Cancelar'}</button>
            <button type="button" class="ag2-b ag2-b-pri" id="ag2-nc-ok" onclick="_agGuardarComite()"><i class="fas fa-check"></i>Crear comité</button></div>`);
    _agNcCambio(true);
    setTimeout(() => document.getElementById('ag2-nc-nombre')?.focus(), 250);
}
function _agNcFrecuencia(f) {
    const n = _ag.nuevoComite;
    if (!n) return;
    n.frecuencia = n.frecuencia === f ? '' : f;
    document.querySelectorAll('#ag2-nc-frec .ag2-chip').forEach(b => {
        const on = b.dataset.frec === n.frecuencia;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', String(on));
    });
}
function _agNcCambio(desdeNombre) {
    const n = _ag.nuevoComite;
    if (!n) return;
    const nombre = document.getElementById('ag2-nc-nombre')?.value || '';
    const sig = document.getElementById('ag2-nc-siglas');
    if (sig && desdeNombre && !n.siglasTocadas) sig.value = _agSiglasDe(nombre);
    const siglas = _agNorm(sig?.value);
    const area = document.getElementById('ag2-nc-area')?.value || '';
    // ¿Ya existe? Mismo nombre, o mismas siglas en la misma área.
    const igual = _ag.comites.find(c => (_agNorm(nombre).length > 3 && _agNorm(c.nombre) === _agNorm(nombre))
        || (siglas && _agNorm(c.acronimo) === siglas && (!area || c.area === area)));
    const box = document.getElementById('ag2-nc-aviso');
    if (box) box.innerHTML = igual
        ? `<div class="ag2-aviso is-warn"><i class="fas fa-triangle-exclamation"></i><span>Ya existe <b>${_agEsc(_agEtiqueta(igual))}</b> · ${_agEsc(igual.nombre || '')} (${_agEsc(igual.area)}).
            ¿Es el mismo? <button type="button" class="btn btn-link btn-sm p-0 align-baseline" onclick="_agCerrarModal(()=>_agShowComiteDetail('${igual.id}'))">Ver ese comité</button></span></div>`
        : '';
}
function _agSiguienteNumeroComite() {
    const max = _ag.comites.reduce((m, c) => Math.max(m, parseInt(c.numero, 10) || 0), 0);
    return String(max + 1);
}
async function _agGuardarComite() {
    const n = _ag.nuevoComite;
    if (!n) return;
    const nombre = (document.getElementById('ag2-nc-nombre')?.value || '').trim();
    const area = document.getElementById('ag2-nc-area')?.value || '';
    if (!nombre) { _agToast('Escribe el nombre del comité.', '#dc2626'); document.getElementById('ag2-nc-nombre')?.focus(); return; }
    if (!area) { _agToast('Elige el área responsable.', '#dc2626'); document.getElementById('ag2-nc-area')?.focus(); return; }
    if (!_agCanEdit(area)) { _agToast('Sólo puedes crear comités de tu área.', '#dc2626'); return; }
    const val = id => (document.getElementById(id)?.value || '').trim();
    const integrantes = val('ag2-nc-integrantes').split('\n').map(s => s.trim()).filter(Boolean).join('|');
    const data = {
        nombre, area, activo: true, numero: _agSiguienteNumeroComite(),
        acronimo: val('ag2-nc-siglas').toUpperCase() || null,
        frecuencia: n.frecuencia || null,
        hora_sesion: val('ag2-nc-hora') || null,
        presidente: val('ag2-nc-preside') || null,
        descripcion: val('ag2-nc-desc') || null,
        duracion_min: Number(val('ag2-nc-dur')) || _AG_DURACION,
    };
    // Estas dos columnas vienen de db/add_comite_normativa.sql: sólo se mandan si se llenaron.
    if (integrantes) data.integrantes = integrantes;
    if (val('ag2-nc-fundamento')) data.fundamento = val('ag2-nc-fundamento');
    const sb = _agSB();
    if (!sb) return;
    const btn = document.getElementById('ag2-nc-ok');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>Guardando…'; }
    let res = await sb.from('agenda_comites').insert(data).select('*').single();
    if (res.error && res.error.code === '23505') {          // el número ya lo usa otro comité (inactivo)
        delete data.numero;
        res = await sb.from('agenda_comites').insert(data).select('*').single();
    }
    let sinExtras = false;
    if (res.error && (res.error.code === 'PGRST204' || res.error.code === '42703') && /duracion_min/.test(res.error.message || '')) {
        delete data.duracion_min;          // sin db/agenda_areas_seguridad.sql
        res = await sb.from('agenda_comites').insert(data).select('*').single();
    }
    if (res.error && (res.error.code === 'PGRST204' || res.error.code === '42703') && (data.integrantes || data.fundamento)) {
        delete data.integrantes; delete data.fundamento; sinExtras = true;
        res = await sb.from('agenda_comites').insert(data).select('*').single();
    }
    if (res.error) {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-check"></i>Crear comité'; }
        _agToast('No se creó: ' + (res.error.code === '42501' ? 'no tienes permiso para crear comités en esa área.' : res.error.message), '#dc2626');
        return;
    }
    const c = Object.assign({}, data, res.data || {});
    if (!c.id) c.id = 'tmp-' + _agAleatorio();
    _ag.comites.push(c);
    window.logHistory?.('CREAR', 'agenda_comites', c.id, { nombre: c.nombre, area: c.area, frecuencia: c.frecuencia,
        summary: `Comité nuevo: ${_agEtiqueta(c)} — ${c.nombre}` });
    _agPopulateAreaSelect();
    _agRefreshActiveTab();
    if (sinExtras) _agToast('Se creó sin integrantes ni fundamento: falta correr db/add_comite_normativa.sql.', '#d97706');
    if (n.luegoSesion) {
        agNuevaSesion({ comiteId: c.id, fecha: n.luegoSesion.fecha || '' });
        _agToast(`Comité ${_agEtiqueta(c)} creado ✓ Ahora agenda su sesión.`, '#059669');
        return;
    }
    const ac = _agColor(c.area);
    _agPintarModal(_agCabecera(ac, _agPillArea(c.area), `${_agEsc(_agEtiqueta(c))} · comité creado`, _agEsc(c.nombre)) +
        `<div class="ag2-m-body" id="ag2-nc-listo"><div class="ag2-aviso is-ok" style="margin-top:0"><i class="fas fa-circle-check"></i>
            <span>Ya aparece en la pestaña <b>Comités</b> y se puede elegir al agregar sesiones.</span></div>
            <div class="ag2-acc">
                <button type="button" class="ag2-b ag2-b-pri" data-acc="primera" onclick="agNuevaSesion({comiteId:'${c.id}'})"><i class="fas fa-calendar-plus"></i>Agendar su primera sesión</button>
                <button type="button" class="ag2-b" data-acc="ver" onclick="_agCerrarModal(()=>_agShowComiteDetail('${c.id}'))"><i class="fas fa-users"></i>Ver el comité</button>
                <button type="button" class="ag2-b" data-bs-dismiss="modal">Listo</button>
            </div></div>`);
    _agToast(`Comité ${_agEtiqueta(c)} creado ✓`, '#059669');
}

/* ═══════════════════════════════════════════════════════════════════
   AYUDA — preguntas frecuentes con buscador, según el acceso de cada quien
═══════════════════════════════════════════════════════════════════ */
function agAyuda(tema) {
    const admin = _agIsAdmin();
    const area = _agUserArea();
    const editor = !admin && _agCanEditAny();
    const rol = admin
        ? '<b>Eres administrador.</b> Puedes consultar todo, agregar y editar sesiones de cualquier área y <b>reagendar</b>.'
        : editor ? `<b>Agendas por ${_agEsc(_agMisAreas().join(', ') || area)}</b>${_agMisAreas().length === 1 && AG_AREA[area] ? ' (' + _agEsc(AG_AREA[area].name) + ')' : ''}: agregar sesiones, reagendarlas (con motivo y sin chocar con otra), marcarlas como celebradas o cancelarlas, subir sus actas y registrar acuerdos y observaciones. Ves la agenda de todas las áreas para coordinarte.`
        : '<b>Tu acceso es de consulta.</b> Puedes ver el calendario, abrir cada sesión y agregarla a tu calendario personal.';
    const solo = t => `<span class="ag2-solo"><i class="fas fa-user-shield"></i>${t}</span><br>`;
    const temas = [
        ['leer', 'calendar', '¿Cómo leo el calendario?', `<ul>
            <li>Cada renglón es <b>una sesión</b>: la hora y las siglas del comité. El <b>color</b> indica el área (la clave está abajo del calendario).</li>
            <li><i class="fas fa-check"></i> = ya se celebró. <s>Tachada</s> = se canceló. <i class="fas fa-rotate"></i> = se reagendó.</li>
            <li><i class="fas fa-triangle-exclamation" style="color:#dc2626"></i> en el día = <b>choque de horario</b>: dos sesiones que se enciman (cada una dura lo que dura su comité).</li>
            <li>El día de hoy está marcado con un círculo. Sábado y domingo van más angostos.</li>
            <li>Si un día tiene muchas, verás <b>«+2 más»</b>: dale clic para ver la lista completa.</li></ul>`],
        ['ver', 'hand-pointer', '¿Cómo veo los datos de una sesión?', `Dale <b>clic a la sesión</b> en el calendario. Se abre su ficha con cuatro pestañas: <b>Sesión</b> (fecha, hora, lugar, quién preside y choques de horario), <b>Acta</b> (los PDF), <b>Acuerdos</b> y <b>Observaciones</b>. Desde ahí también llegas al comité completo (integrantes y fundamento legal).`],
        ['nueva', 'calendar-plus', '¿Cómo agrego una sesión?', `${solo('Editores de área y administradores')}<ol>
            <li>Botón <b>«Nueva sesión»</b> arriba a la derecha, o el <b>+</b> que aparece al pasar el cursor sobre un día (ya trae esa fecha).</li>
            <li>Escribe las siglas o el nombre del comité y elígelo.</li>
            <li>Pon la fecha y la hora (la hora habitual del comité se pone sola). El nombre de la sesión (ej. «5ª Sesión Ordinaria 2026») se llena solo.</li>
            <li><b>Guardar sesión.</b> Si se encima con otra sesión, <b>no se guarda</b>: te dice con cuál y te propone las horas libres de ese día.</li></ol>`],
        ['celebrada', 'circle-check', '¿Cómo marco que una sesión ya se celebró?', `${solo('Editores de área y administradores')}Abre la sesión y presiona <b>«Marcar como celebrada»</b>. En el calendario aparece con <i class="fas fa-check"></i> y atenuada. Si fue un error, «Volver a programada».`],
        ['reagendar', 'rotate', '¿Cómo reagendo una sesión?', `${solo('El área del comité y administradores')}<ol>
            <li>Abre la sesión y presiona <b>«Reagendar»</b>.</li>
            <li>Elige la nueva fecha (o usa <b>+1 semana</b>, <b>+2 semanas</b>, <b>+1 mes</b>) y, si cambia, la hora.</li>
            <li>Escribe el <b>motivo</b> (obligatorio): queda registrado junto con quién la movió y la fecha anterior.</li>
            <li>Si se encima con otra sesión no se puede guardar: elige una de las horas libres que te propone.</li></ol>
            Al reagendar se avisa a quienes reciben las alertas de la agenda y a las áreas cuyos comités tienen integrantes en común. Una sesión ya celebrada no se reagenda.`],
        ['cancelar', 'ban', '¿Cómo cancelo una sesión?', `${solo('Editores de área y administradores')}Abre la sesión, <b>«Cancelar sesión»</b>, escribe el motivo si quieres y confirma. Queda tachada (no se borra) y el motivo se guarda en sus observaciones.`],
        ['area', 'filter', '¿Cómo veo sólo las sesiones de un área?', `Usa el filtro <b>«Área»</b>, junto a las pestañas. Aplica al calendario, la vista anual, comités, sesiones y acuerdos. Para ver todo de nuevo elige «Todas las áreas».`],
        ['choque', 'triangle-exclamation', '¿Qué es un choque de horario?', `Cuando dos sesiones del mismo día <b>se enciman</b>. Cada sesión dura lo que dura su comité (se elige al darlo de alta; 2 horas si no se dijo). Al agendar o reagendar, una sesión que choca <b>no se guarda</b> y se proponen las horas libres. Sólo un administrador puede autorizar un choque, escribiendo por qué. Los días con choques ya existentes se marcan con <i class="fas fa-triangle-exclamation" style="color:#dc2626"></i>.`],
        ['google', 'calendar-week', '¿Cómo las paso a mi Google Calendar u Outlook?', `<ul>
            <li>Una sesión: ábrela y presiona <b>«A mi Google Calendar»</b>.</li>
            <li>Todas las próximas: botón <b>Google Calendar</b> arriba; ahí puedes agregarlas una por una o descargar el archivo <b>.ics</b>, que también abre en Outlook y en el calendario del celular.</li></ul>`],
        ['comite', 'users-gear', '¿Cómo doy de alta un comité nuevo?', `${solo('Editores de área y administradores')}<ol>
            <li>Botón <b>«Nuevo comité»</b> arriba a la derecha, en la pestaña <b>Comités</b>, o desde «Nueva sesión» con <b>«Crear un comité nuevo»</b> si no está en la lista.</li>
            <li>Escribe el <b>nombre</b>; las <b>siglas</b> se sugieren solas (puedes cambiarlas). El área: el administrador la elige; un editor lo crea en su área.</li>
            <li>Si quieres, marca cada cuándo sesiona, la hora habitual y quién preside. Descripción, integrantes y fundamento legal van en «Más datos» y se pueden llenar después.</li>
            <li><b>Crear comité.</b> Si ya existe uno con el mismo nombre o siglas, te avisa. Al terminar puedes agendar su primera sesión.</li></ol>
            Para cambiar sus datos: pestaña <b>Comités</b> → lápiz <i class="fas fa-pen"></i> en su tarjeta, o «Editar comité» en su detalle. El reloj <i class="fas fa-clock" style="color:#d97706"></i> marca a los comités que sesionan en las <b>mismas fechas cada año</b>.`],
        ['acta', 'file-pdf', '¿Dónde subo el acta de una sesión?', `${solo('Editores de área y administradores')}<ol>
            <li>Abre la sesión (en el calendario, o en <b>Comités</b> → el comité → su sesión) y entra a la pestaña <b>«Acta»</b>.</li>
            <li>Arrastra el PDF al recuadro o dale clic para elegirlo. Puedes subir <b>uno o varios</b> (acta firmada, anexos, lista de asistencia…), de hasta 25 MB cada uno.</li>
            <li>Listo: lo pueden <b>ver</b> <i class="far fa-eye"></i> o <b>descargar</b> <i class="fas fa-download"></i> los administradores y el área del comité. Para quitar uno, el bote <i class="far fa-trash-can"></i>.</li></ol>
            En la tabla de sesiones de cada comité, el ícono <i class="far fa-file-pdf" style="color:#dc2626"></i> con número indica cuántos PDF tiene cada sesión.`],
        ['acuerdos', 'list-check', '¿Cómo registro los acuerdos de una sesión?', `${solo('Editores de área y administradores')}<ol>
            <li>Abre la sesión y entra a la pestaña <b>«Acuerdos»</b>.</li>
            <li>Escribe qué se acordó y, si quieres, el responsable y la fecha límite. <b>Agregar</b> (o Ctrl + Enter). El número (ACU-01, ACU-02…) se pone solo.</li>
            <li>Cambia su estatus ahí mismo: Pendiente, En proceso, Cumplido o Cancelado. Si se pasa la fecha límite sin cumplirse, se marca <b style="color:#dc2626">vencido</b>.</li></ol>
            La pestaña <b>Acuerdos</b> del módulo junta los de todas las sesiones para darles seguimiento.`],
        ['notas', 'note-sticky', '¿Dónde anoto observaciones de una sesión?', `${solo('Editores de área y administradores')}Abre la sesión, pestaña <b>«Observaciones»</b>, escribe (asistencia, lugar, liga de la videollamada, comentarios, pendientes…) y <b>Guardar</b>. Si cambias de pestaña sin guardar, lo escrito no se pierde mientras la ficha siga abierta.`],
        ['quien', 'user-lock', '¿Quién puede hacer qué?', `<table class="ag2-tabla-roles"><thead><tr><th></th><th>Consulta</th><th>Editor de área</th><th>Administrador</th></tr></thead><tbody>
            <tr><td>Ver calendario, sesiones y comités</td><td><i class="fas fa-check"></i></td><td><i class="fas fa-check"></i></td><td><i class="fas fa-check"></i></td></tr>
            <tr><td>Agregar, editar, celebrar o cancelar sesiones</td><td><i class="fas fa-minus"></i></td><td>De su área</td><td>Todas</td></tr>
            <tr><td>Ver acuerdos y observaciones</td><td><i class="fas fa-check"></i></td><td><i class="fas fa-check"></i></td><td><i class="fas fa-check"></i></td></tr>
            <tr><td>Ver y descargar actas</td><td><i class="fas fa-minus"></i></td><td>De su área</td><td>Todas</td></tr>
            <tr><td>Subir actas, registrar acuerdos y observaciones</td><td><i class="fas fa-minus"></i></td><td>De su área</td><td>Todas</td></tr>
            <tr><td>Alta y edición de comités</td><td><i class="fas fa-minus"></i></td><td>De su área</td><td>Todos</td></tr>
            <tr><td><b>Reagendar</b> una sesión (con motivo, sin chocar)</td><td><i class="fas fa-minus"></i></td><td>De su área</td><td>Todas</td></tr>
            <tr><td>Autorizar un choque de horario</td><td><i class="fas fa-minus"></i></td><td><i class="fas fa-minus"></i></td><td><i class="fas fa-check"></i></td></tr>
            <tr><td>Borrar comités o sesiones</td><td><i class="fas fa-minus"></i></td><td><i class="fas fa-minus"></i> (las cancela)</td><td><i class="fas fa-check"></i></td></tr>
            <tr><td>Asignar responsables por área</td><td><i class="fas fa-minus"></i></td><td><i class="fas fa-minus"></i></td><td><i class="fas fa-check"></i></td></tr></tbody></table>
            <p style="margin-top:8px">Para dar acceso a un área: un administrador crea el usuario (rol <b>Lector</b>) y en <b>Responsables</b> le asigna el área.</p>`],
    ];
    _agPintarModal(
        _agCabecera(null, '', '<i class="far fa-circle-question me-2" style="color:var(--ag2-ac)"></i>Ayuda · Agenda de Comités', '¿Tienes una duda? Búscala aquí.') +
        `<div class="ag2-m-body">
            <div class="ag2-rol"><i class="fas fa-id-badge"></i><span>${rol}</span></div>
            <div class="ag2-buscar"><i class="fas fa-magnifying-glass"></i><input class="ag2-in" id="ag2-ay-q" placeholder="Busca, ej. reagendar, cancelar, Google…" autocomplete="off" oninput="_agAyudaFiltrar(this.value)"></div>
            <div id="ag2-ay-lista">${temas.map(([k, ico, t, c]) => `<details class="ag2-faq" data-tema="${k}"${k === tema ? ' open' : ''}><summary><i class="fas fa-${ico}"></i>${t}<i class="fas fa-chevron-right"></i></summary><div class="ag2-faq-c">${c}</div></details>`).join('')}</div>
            <div class="ag2-sin-res" id="ag2-ay-nada">No encontramos esa duda. Prueba con otra palabra.</div>
        </div>`, 'modal-lg');
}
function _agAyudaFiltrar(q) {
    const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const partes = norm(q).split(/\s+/).filter(Boolean);
    let n = 0;
    document.querySelectorAll('#ag2-ay-lista .ag2-faq').forEach(d => {
        const ok = partes.every(p => norm(d.textContent).includes(p));
        d.hidden = !ok;
        if (ok) n++;
        d.open = Boolean(partes.length && ok && n <= 2);
    });
    const nada = document.getElementById('ag2-ay-nada');
    if (nada) nada.style.display = n ? 'none' : 'block';
}

/* ── Modal de detalle de comité ─────────────────────────────────── */
function _agShowComiteDetail(comiteId) {
    const comite = _ag.comites.find(c => c.id === comiteId);
    if (!comite) return;
    _agCss();

    const ac      = AG_AREA[comite.area] || AG_AREA.AFAC;
    const today   = new Date();
    const sesiones = _ag.reuniones
        .filter(r => r.comite_id === comiteId)
        .sort((a, b) => a.fecha_sesion.localeCompare(b.fecha_sesion));

    /* ── Integrantes ── */
    let integrantesHtml = '<p class="text-muted small mb-0">Sin información de integrantes registrada.</p>';
    if (comite.integrantes) {
        const items = comite.integrantes.split('|').map(s => s.trim()).filter(Boolean);
        integrantesHtml = `<ul class="list-unstyled mb-0">${
            items.map(item => {
                const [nombre, rol = ''] = item.split('—').map(s => s.trim());
                return `<li class="d-flex align-items-start gap-2 py-1" style="border-bottom:1px solid #f3f4f6">
                    <i class="fas fa-user-tie mt-1 flex-shrink-0" style="font-size:.6rem;color:${ac.color}"></i>
                    <span style="font-size:.82rem"><strong>${nombre}</strong>${rol ? `<span class="text-muted"> — ${rol}</span>` : ''}</span>
                </li>`;
            }).join('')
        }</ul>`;
    }

    /* ── Sesiones ── */
    const _isCOYH = (comite.acronimo || '').toUpperCase() === 'COYH';
    const _colCount = 5 + (_agCanEdit(comite.area) ? 1 : 0) + (_isCOYH ? 1 : 0);
    let sesionesHtml = `<tr><td colspan="${_colCount}" class="text-center text-muted py-3 small">Sin sesiones registradas</td></tr>`;
    if (sesiones.length) {
        sesionesHtml = sesiones.map(r => {
            const d        = new Date(r.fecha_sesion + 'T00:00:00');
            const isCan    = r.estatus === 'Cancelada';
            const isCel    = r.estatus === 'Celebrada';
            const isPast   = d < today;
            const badge    = isCan ? '#dc2626' : isCel ? '#16a34a' : isPast ? '#6b7280' : '#2563eb';
            const fechaStr = `${d.getDate()} ${AG_MONTHS_FULL[d.getMonth()]} ${d.getFullYear()}`;
            return `<tr style="cursor:pointer;${isCan ? 'opacity:.55;text-decoration:line-through' : isCel ? 'background:#f0fdf4' : ''}" title="Abrir la sesión"
                onclick="agAbrirSesion('${r.id}')">
                <td class="text-center fw-semibold" style="font-size:.78rem">${r.numero_sesion || '—'}</td>
                <td style="font-size:.78rem">${fechaStr}</td>
                <td class="text-center" style="font-size:.78rem">${r.hora_inicio ? r.hora_inicio.slice(0,5) + 'h' : '—'}</td>
                <td><span class="badge" style="background:${badge};font-size:.63rem">${r.estatus}</span></td>
                <td style="white-space:nowrap" id="ag2-exp-${r.id}">${_agExpIconos(r, null, null, 0)}</td>
                ${_isCOYH ? `
                <td class="text-center">
                  <button class="btn btn-sm fw-semibold"
                    style="font-size:.65rem;padding:3px 8px;border-radius:7px;white-space:nowrap;
                           background:#1e3a5f;color:#fff;border:none"
                    title="Directorio y lista de asistencia del COyH"
                    onclick="event.stopPropagation();coyhAbrirAsistencia('${r.id}','${r.numero_sesion || 'Sesión'}','${fechaStr}')">
                    <i class='fas fa-address-book me-1'></i>Directorio
                  </button>
                </td>` : ''}
                ${_agCanEdit(comite.area) ? `
                <td class="text-center">
                  <button class="btn btn-link btn-sm p-0" style="color:#6b7280" title="Editar sesión"
                    onclick="event.stopPropagation();agOpenEditSesion('${r.id}','${comite.id}')">
                    <i class='fas fa-pen' style='font-size:.7rem'></i>
                  </button>
                </td>` : ''}
            </tr>`;
        }).join('');
    }

    /* ── Si el modal ya está abierto, actualizar contenido en lugar de recrearlo ── */
    const _existingDet = document.getElementById('_ag-det-modal');
    const _isRefresh   = _existingDet && _existingDet.classList.contains('show');

    const _innerHtml = `
        <div class="modal-content border-0" style="border-radius:14px;overflow:hidden">
          <div class="modal-header border-0 pb-2" style="background:${ac.bg}">
            <div class="flex-grow-1">
              <div class="d-flex align-items-center gap-2 mb-1">
                <span class="badge fw-bold" style="background:${ac.bg};color:${ac.color};border:2px solid ${ac.border};font-size:.72rem">
                  ${comite.area}${comite.acronimo ? ' — ' + comite.acronimo : ''}
                </span>
                <span class="text-muted" style="font-size:.75rem">#${comite.numero}</span>
              </div>
              <h5 class="modal-title fw-bold mb-0" style="color:${ac.color};font-size:1rem;line-height:1.35">${comite.nombre}${comite.horario_fijo ? ` <i class="fas fa-clock ms-1" style="font-size:.75rem;color:#d97706" title="Horario preestablecido"></i>` : ''}</h5>
              ${comite.frecuencia ? `<div class="mt-1 text-muted" style="font-size:.74rem"><i class="fas fa-redo me-1" style="color:${ac.color};opacity:.7"></i>${comite.frecuencia}</div>` : ''}
            </div>
            ${_agCanEdit(comite.area) ? `
            <button class="btn btn-sm ms-2 flex-shrink-0"
              style="background:${ac.color};color:#fff;border:none;border-radius:8px;font-size:.75rem;padding:5px 12px"
              onclick="bootstrap.Modal.getInstance(document.getElementById('_ag-det-modal'))?.hide();setTimeout(()=>agOpenEditComite('${comite.id}'),300)">
              <i class='fas fa-pen me-1'></i>Editar comité</button>` : ''}
            <button type="button" class="btn-close ms-3" data-bs-dismiss="modal" aria-label="Cerrar"></button>
          </div>
          <div style="height:4px;background:linear-gradient(90deg,${ac.border},${ac.color})"></div>

          <div class="modal-body p-4">

            ${_agBloqueDO(comite)}

            ${comite.descripcion ? `
            <div class="mb-4">
              <div class="d-flex align-items-center gap-2 mb-2">
                <i class="fas fa-info-circle" style="color:${ac.color}"></i>
                <span class="fw-bold text-uppercase" style="font-size:.7rem;color:#6b7280;letter-spacing:.05em">Descripción General</span>
              </div>
              <p class="mb-0" style="font-size:.87rem">${comite.descripcion}</p>
            </div>` : ''}

            ${comite.fundamento ? `
            <div class="mb-4 p-3 rounded-3" style="background:#f8fafc;border-left:4px solid ${ac.border}">
              <div class="d-flex align-items-center gap-2 mb-2">
                <i class="fas fa-balance-scale" style="color:${ac.color}"></i>
                <span class="fw-bold text-uppercase" style="font-size:.7rem;color:${ac.color};letter-spacing:.05em">Fundamento Legal</span>
              </div>
              <p class="mb-0" style="font-size:.82rem;color:#374151">${comite.fundamento}</p>
            </div>` : ''}

            ${comite.integrantes ? `
            <div class="mb-4">
              <div class="d-flex align-items-center gap-2 mb-2">
                <i class="fas fa-users" style="color:${ac.color}"></i>
                <span class="fw-bold text-uppercase" style="font-size:.7rem;color:#6b7280;letter-spacing:.05em">Integrantes</span>
              </div>
              ${integrantesHtml}
            </div>` : ''}

            <div>
              <div class="d-flex align-items-center gap-2 mb-2">
                <i class="fas fa-calendar-alt" style="color:${ac.color}"></i>
                <span class="fw-bold text-uppercase" style="font-size:.7rem;color:#6b7280;letter-spacing:.05em">Sesiones</span>
                <span class="badge bg-secondary" style="font-size:.63rem">${sesiones.length}</span>
                ${_agCanEdit(comite.area) ? `
                <button class="btn btn-sm ms-auto py-1 px-2"
                  style="background:${ac.color};color:#fff;font-size:.7rem;border:none;border-radius:6px"
                  onclick="agNuevaSesion({comiteId:'${comite.id}'})">
                  <i class='fas fa-plus me-1'></i>Agregar sesión</button>` : ''}
              </div>
              <div class="table-responsive">
                <table class="table table-sm table-hover mb-0" style="font-size:.77rem">
                  <thead class="table-light">
                    <tr>
                      <th class="text-center" style="width:80px">No. Sesión</th>
                      <th>Fecha</th>
                      <th class="text-center" style="width:75px">Hora</th>
                      <th style="width:95px">Estatus</th>
                      <th style="width:130px" title="Acta (PDF), acuerdos y observaciones de cada sesión">Expediente</th>
                      ${_isCOYH ? '<th style="width:110px;text-align:center">Directorio</th>' : ''}
                      ${_agCanEdit(comite.area) ? '<th style="width:46px"></th>' : ''}
                    </tr>
                  </thead>
                  <tbody>${sesionesHtml}</tbody>
                </table>
              </div>
            </div>

          </div><!-- /modal-body -->
        </div>`;

    if (_isRefresh && _existingDet) {
        /* Modal ya está visible: reemplazar solo el contenido sin tocarlo a nivel Bootstrap */
        const dialogEl = _existingDet.querySelector('.modal-dialog');
        if (dialogEl) dialogEl.innerHTML = _innerHtml;
    } else {
        if (_existingDet) _existingDet.remove();
        document.body.insertAdjacentHTML('beforeend', `
    <div class="modal fade" id="_ag-det-modal" tabindex="-1">
      <div class="modal-dialog modal-lg modal-dialog-scrollable">
        ${_innerHtml}
      </div>
    </div>`);
        const bsM = new bootstrap.Modal(document.getElementById('_ag-det-modal'), { backdrop: true });
        document.getElementById('_ag-det-modal').addEventListener('hidden.bs.modal', () => {
            document.getElementById('_ag-det-modal')?.remove();
        });
        bsM.show();
    }
    // Cuántos PDF de acta y acuerdos tiene cada sesión (se llena al llegar).
    sesiones.forEach(r => { if (_ag.exp[r.id]) _agPintarExpComite(r.id); });
    _agConteosComite(comiteId);
}
/* ─────────────────────────────────────────────────────────────────
   VISTA ANUAL 2026
─────────────────────────────────────────────────────────────────*/
async function agLoadAnual() {
    const pane = document.getElementById('ag-pane-anual');
    if (!pane) return;
    pane.innerHTML = `<div class="text-center py-5">
        <div class="spinner-border text-primary" role="status"></div>
        <p class="text-muted mt-2 small">Cargando vista anual…</p></div>`;
    await _agEnsureData();
    _agAnualDraw();
}

function _agAnualDraw() {
    const pane = document.getElementById('ag-pane-anual');
    if (!pane) return;

    const now    = new Date();
    const today  = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const soon   = new Date(today.getTime() + 14 * 86400000);
    const area   = _agAreaActiva();
    const year   = _ag.calYear;

    const reuniones = _agSesionesVisibles().filter(r => String(r.fecha_sesion).startsWith(year + '-'));

    /* Estadísticas anuales */
    const totalYear  = reuniones.length;
    const celebYear  = reuniones.filter(r => r.estatus === 'Celebrada').length;
    const cancelYear = reuniones.filter(r => r.estatus === 'Cancelada').length;
    const pendYear   = reuniones.filter(r => r.estatus !== 'Celebrada' && r.estatus !== 'Cancelada').length;

    /* Conteo por área para el resumen */
    const areaCounts = {};
    reuniones.forEach(r => {
        const k = r.area || 'AFAC';
        areaCounts[k] = (areaCounts[k] || 0) + 1;
    });

    let html = `
    <!-- Encabezado anual -->
    <div style="background:linear-gradient(135deg,#0f172a 0%,#1e3a5f 60%,#1e40af 100%);border-radius:14px;padding:18px 22px;margin-bottom:20px">
      <div class="d-flex align-items-center justify-content-between flex-wrap gap-3">
        <div>
          <div style="color:#7dd3fc;font-size:.72rem;font-weight:700;letter-spacing:.1em;text-transform:uppercase">Agenda de Comités</div>
          <div style="color:#fff;font-size:1.6rem;font-weight:900;line-height:1.1">Vista anual ${year}</div>
          <div style="color:#94a3b8;font-size:.76rem;margin-top:4px">${area === 'all' ? 'Todas las áreas' : 'Área: ' + area + ' — ' + (AG_AREA[area]?.name || '')}</div>
        </div>
        <div class="d-flex gap-2 flex-wrap">
          <div style="background:rgba(255,255,255,.08);border-radius:10px;padding:10px 16px;text-align:center;min-width:75px">
            <div style="color:#fff;font-size:1.5rem;font-weight:900;line-height:1">${totalYear}</div>
            <div style="color:#94a3b8;font-size:.62rem">Total sesiones</div>
          </div>
          <div style="background:rgba(134,239,172,.12);border-radius:10px;padding:10px 16px;text-align:center;min-width:75px">
            <div style="color:#86efac;font-size:1.5rem;font-weight:900;line-height:1">${celebYear}</div>
            <div style="color:#86efac;font-size:.62rem;opacity:.8">Celebradas</div>
          </div>
          <div style="background:rgba(251,146,60,.12);border-radius:10px;padding:10px 16px;text-align:center;min-width:75px">
            <div style="color:#fb923c;font-size:1.5rem;font-weight:900;line-height:1">${pendYear}</div>
            <div style="color:#fb923c;font-size:.62rem;opacity:.8">Pendientes</div>
          </div>
          ${cancelYear > 0 ? `<div style="background:rgba(248,113,113,.12);border-radius:10px;padding:10px 16px;text-align:center;min-width:75px">
            <div style="color:#f87171;font-size:1.5rem;font-weight:900;line-height:1">${cancelYear}</div>
            <div style="color:#f87171;font-size:.62rem;opacity:.8">Canceladas</div>
          </div>` : ''}
        </div>
      </div>
    </div>

    <!-- Resumen por área -->
    <div class="d-flex flex-wrap gap-2 mb-4">
      ${Object.entries(areaCounts).sort((a,b)=>b[1]-a[1]).map(([k,v])=>{
        const ac = AG_AREA[k] || AG_AREA.AFAC;
        return `<div style="background:${ac.bg};border:1.5px solid ${ac.border};border-radius:8px;padding:5px 11px;
          cursor:pointer;transition:box-shadow .15s" onclick="agFilterArea('${k}',null)">
          <span style="color:${ac.color};font-weight:700;font-size:.75rem">${k}</span>
          <span style="color:${ac.color};opacity:.7;font-size:.7rem"> — ${ac.name}</span>
          <span style="background:${ac.color};color:#fff;border-radius:10px;padding:1px 7px;font-size:.65rem;font-weight:700;margin-left:6px">${v}</span>
        </div>`;
      }).join('')}
      ${area !== 'all' ? `<div style="background:#f1f5f9;border:1.5px solid #cbd5e1;border-radius:8px;padding:5px 11px;cursor:pointer"
        onclick="agFilterArea('all',document.querySelector('[data-ag-area=all]'))">
        <span style="color:#475569;font-size:.75rem">← Todas las áreas</span>
      </div>` : ''}
    </div>

    <!-- Grid de 12 meses -->
    <div class="row g-3">`;

    for (let m = 0; m < 12; m++) {
        const firstDay  = new Date(year, m, 1);
        const totalDays = new Date(year, m + 1, 0).getDate();
        const startDow  = (firstDay.getDay() + 6) % 7; // Lunes=0
        const isCurrentMonth = (now.getFullYear() === year && now.getMonth() === m);

        /* Sesiones de este mes */
        const byDay = {};
        reuniones.forEach(r => {
            const d = new Date(r.fecha_sesion + 'T00:00:00');
            if (d.getFullYear() === year && d.getMonth() === m) {
                const k = d.getDate();
                if (!byDay[k]) byDay[k] = [];
                byDay[k].push(r);
            }
        });

        const totalMes  = Object.values(byDay).flat().length;
        const celebMes  = Object.values(byDay).flat().filter(r=>r.estatus==='Celebrada').length;

        /* Sesiones ordenadas por día/hora para el mes */
        const allSess = Object.entries(byDay)
            .flatMap(([d, sess]) => sess.map(r => ({...r, _day: +d})))
            .sort((a,b) => a._day - b._day || (a.hora_inicio||'').localeCompare(b.hora_inicio||''));

        /* Agrupar por día */
        const byDayOrdered = [];
        allSess.forEach(r => {
            const last = byDayOrdered[byDayOrdered.length - 1];
            if (last && last.day === r._day) last.sessions.push(r);
            else byDayOrdered.push({ day: r._day, sessions: [r] });
        });

        const DOW_SHORT = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
        const pendMes   = totalMes - celebMes;
        const pct       = totalMes > 0 ? Math.round(celebMes / totalMes * 100) : 0;

        html += `
        <div class="col-12 col-sm-6 col-xl-4">
          <div class="card border-0" style="border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.08);
              ${isCurrentMonth ? 'outline:2px solid #4f46e5;outline-offset:-1px;' : ''}">

            <!-- Cabecera del mes -->
            <div class="card-header border-0 px-3 py-0" style="background:${isCurrentMonth?'#eef2ff':'#f8fafc'};
                border-radius:12px 12px 0 0;cursor:pointer" onclick="_agAnualGoMonth(${m})">
              <div class="d-flex align-items-center justify-content-between" style="padding:10px 0 6px">
                <div class="d-flex align-items-center gap-2">
                  <span class="fw-bold" style="font-size:1rem;color:${isCurrentMonth?'#4338ca':'#1e293b'}">${AG_MONTHS_FULL[m]}</span>
                  ${totalMes > 0
                    ? `<span style="background:${isCurrentMonth?'#4f46e5':'#475569'};color:#fff;border-radius:20px;padding:1px 8px;font-size:.62rem;font-weight:700">${totalMes} ses.</span>`
                    : `<span style="font-size:.65rem;color:#9ca3af">Sin sesiones</span>`}
                </div>
                <div class="d-flex align-items-center gap-2">
                  ${celebMes > 0 ? `<span style="font-size:.68rem;color:#059669;font-weight:600"><i class="fas fa-check-circle me-1"></i>${celebMes} realizadas</span>` : ''}
                  ${pendMes > 0  ? `<span style="font-size:.68rem;color:#d97706;font-weight:600">${pendMes} pend.</span>` : ''}
                  <i class="fas fa-calendar-alt" style="font-size:.65rem;color:#94a3b8"></i>
                </div>
              </div>
              ${totalMes > 0 ? `
              <div style="height:3px;background:#e2e8f0;border-radius:2px;margin-bottom:8px">
                <div style="height:3px;width:${pct}%;background:${pct===100?'#059669':'#4f46e5'};border-radius:2px;transition:width .3s"></div>
              </div>` : ''}
            </div>

            <!-- Agenda por día -->
            <div class="card-body p-0" style="max-height:320px;overflow-y:auto">`;

        if (byDayOrdered.length === 0) {
            html += `<div class="text-center py-4" style="color:#cbd5e1;font-size:.8rem">
                <i class="fas fa-calendar-times d-block mb-1" style="font-size:1.4rem;opacity:.3"></i>
                Sin sesiones programadas</div>`;
        } else {
            byDayOrdered.forEach(({ day: d, sessions: daySess }) => {
                const dDate  = new Date(year, m, d);
                const isToday2 = (now.getFullYear()===year && now.getMonth()===m && now.getDate()===d);
                const isPast2  = dDate < today;
                const isSoon2  = !isPast2 && dDate <= soon;
                const dow    = DOW_SHORT[dDate.getDay()];
                const allCel = daySess.every(r => r.estatus === 'Celebrada');
                const allCan = daySess.every(r => r.estatus === 'Cancelada');

                /* Color del encabezado de día */
                let dayBg = '#f8fafc', dayColor = '#64748b';
                if (isToday2)      { dayBg = '#4f46e5'; dayColor = '#fff'; }
                else if (allCel)   { dayBg = '#ecfdf5'; dayColor = '#059669'; }
                else if (allCan)   { dayBg = '#fef2f2'; dayColor = '#dc2626'; }
                else if (isSoon2)  { dayBg = '#fffbeb'; dayColor = '#92400e'; }

                html += `<div style="border-bottom:1px solid #f1f5f9">
                  <!-- Encabezado del día -->
                  <div style="display:flex;align-items:center;gap:6px;padding:5px 12px 3px;background:${dayBg}">
                    <span style="background:${isToday2?'#fff':'rgba(0,0,0,.08)'};color:${isToday2?'#4f46e5':dayColor};
                      border-radius:50%;width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;
                      font-size:.72rem;font-weight:800;flex-shrink:0">${d}</span>
                    <span style="font-size:.65rem;font-weight:600;color:${dayColor};text-transform:uppercase;letter-spacing:.05em">${dow}</span>
                    ${isToday2 ? `<span style="font-size:.57rem;background:#fff;color:#4f46e5;border-radius:10px;padding:0 5px;font-weight:700">HOY</span>` : ''}
                    ${isSoon2 && !isToday2 ? `<span style="font-size:.57rem;color:#d97706"><i class="fas fa-bell"></i></span>` : ''}
                  </div>
                  <!-- Sesiones del día -->
                  <div style="padding:2px 6px 4px 6px">`;

                daySess.forEach(r => {
                    const comite  = _ag.comites.find(c => c.id === r.comite_id) || {};
                    const _chipArea = comite.area || r.area; // comite.area es la fuente de verdad
                    const ac      = AG_AREA[_chipArea] || AG_AREA.AFAC;
                    const isCan   = r.estatus === 'Cancelada';
                    const isCel   = r.estatus === 'Celebrada';
                    const hora    = r.hora_inicio ? r.hora_inicio.slice(0,5) : '';
                    const nombre  = comite.nombre || comite.acronimo || '—';

                    html += `<div style="display:flex;align-items:center;gap:5px;padding:3px 4px;border-radius:6px;
                        cursor:pointer;transition:background .12s;${isCan?'opacity:.45;text-decoration:line-through':''}
                        border-left:3px solid ${isCan?'#e5e7eb':ac.border};background:${isCan?'transparent':ac.bg}20;
                        margin-bottom:2px"
                        onmouseover="this.style.background='${ac.bg}'"
                        onmouseout="this.style.background='${isCan?'transparent':ac.bg}20'"
                        onclick="agAbrirSesion('${r.id}')">
                      <span style="background:${ac.bg};color:${ac.color};border:1px solid ${ac.border};
                        font-size:.53rem;font-weight:800;padding:1px 4px;border-radius:3px;white-space:nowrap;flex-shrink:0">${_chipArea}</span>
                      ${hora ? `<span style="font-size:.62rem;color:#94a3b8;font-weight:600;flex-shrink:0;min-width:32px">${hora}</span>` : ''}
                      <span style="font-size:.73rem;color:${isCel?'#374151':'#1e293b'};font-weight:${isCel?'400':'600'};
                        line-height:1.3;flex:1;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${nombre}</span>
                      ${comite.horario_fijo ? `<i class="fas fa-clock" style="font-size:.6rem;color:#d97706;flex-shrink:0" title="Horario preestablecido"></i>` : ''}
                      ${isCel ? `<i class="fas fa-check-circle flex-shrink-0" style="font-size:.65rem;color:#059669"></i>` : ''}
                      ${isCan ? `<i class="fas fa-times-circle flex-shrink-0" style="font-size:.65rem;color:#dc2626"></i>` : ''}
                    </div>`;
                });

                html += `</div></div>`;
            });
        }

        html += `</div></div></div>`; // card-body / card / col
    }

    html += `</div>`; // row

    /* Leyenda de áreas al pie (solo las que tienen datos) */
    const _legendAreasAnual = new Set([
        ..._ag.comites.map(c => c.area),
        ..._ag.reuniones.map(r => r.area),
    ]);
    html += `<div class="d-flex flex-wrap gap-2 mt-4 align-items-center" style="font-size:.72rem">
        <span class="text-muted fw-semibold me-1">Áreas:</span>`;
    Object.entries(AG_AREA).forEach(([key, ac]) => {
        if (!_legendAreasAnual.has(key)) return;
        html += `<span style="background:${ac.bg};color:${ac.color};border-left:3px solid ${ac.border};
            padding:3px 8px;border-radius:0 5px 5px 0;font-weight:600">${key} <span style="font-weight:400;opacity:.8">— ${ac.name}</span></span>`;
    });
    html += `</div>`;
    html += `<div class="d-flex justify-content-end mt-2" style="font-size:.74rem"><button type="button" class="btn btn-link btn-sm p-0" onclick="agAyuda('leer')"><i class="far fa-circle-question me-1"></i>¿Cómo se usa?</button></div>`;
    pane.innerHTML = html;
}

/* Navega al mes desde la vista anual */
function _agAnualGoMonth(m) {
    _ag.calMonth = m;   // el año es el mismo que se ve en la vista anual
    /* Activar tab de calendario general */
    const tabBtn = document.getElementById('ag-tab-calendario');
    const tabPane = document.getElementById('ag-pane-calendario');
    if (tabBtn && tabPane) {
        document.querySelectorAll('#ag-main-tabs .nav-link').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('#agenda-section .tab-pane').forEach(p => { p.classList.remove('show','active'); });
        tabBtn.classList.add('active');
        tabPane.classList.add('show','active');
    }
    agLoadCalendario();
}

/* ─────────────────────────────────────────────────────────────────
   COMITÉS (TARJETAS)
───────────────────────────────────────────────────────────────────*/
async function agLoadComites() {
    const grid    = document.getElementById('ag-comites-grid');
    const loading = document.getElementById('ag-comites-loading');
    const empty   = document.getElementById('ag-comites-empty');
    if (!grid) return;

    if (loading) loading.style.display = '';
    grid.style.display = 'none';
    if (empty) empty.classList.add('d-none');

    await _agEnsureData();

    const area    = _ag.activeArea || 'all';
    const comites = area === 'all' ? _ag.comites : _ag.comites.filter(c => _agEnFiltro(c.area, area));

    if (loading) loading.style.display = 'none';

    if (!comites.length) {
        if (empty) empty.classList.remove('d-none');
        return;
    }

    const today = new Date();

    let html = '';
    comites.forEach(c => {
        const ac = AG_AREA[c.area] || AG_AREA.AFAC;

        /* Próxima sesión */
        const next = _ag.reuniones
            .filter(r => r.comite_id === c.id && new Date(r.fecha_sesion + 'T00:00:00') >= today && r.estatus !== 'Cancelada')
            .sort((a, b) => a.fecha_sesion.localeCompare(b.fecha_sesion))[0];

        /* Conteo del año */
        const total    = _ag.reuniones.filter(r => r.comite_id === c.id).length;
        const celebradas = _ag.reuniones.filter(r => r.comite_id === c.id && r.estatus === 'Celebrada').length;
        const pct = total ? Math.round(celebradas * 100 / total) : 0;

        let nextHtml = '';
        if (next) {
            const d    = new Date(next.fecha_sesion + 'T00:00:00');
            const diff = Math.ceil((d - today) / 86400000);
            nextHtml = `<div class="mt-2 pt-2 border-top" style="font-size:.75rem">
                <i class="fas fa-calendar-day me-1 text-muted"></i>
                <strong>Próxima:</strong> ${d.getDate()} ${AG_MONTHS_FULL[d.getMonth()]}
                ${next.hora_inicio ? ' · ' + next.hora_inicio.slice(0,5)+'h' : ''}
                <span class="badge ms-1" style="background:${diff<=7?'#dc2626':'#2563eb'};color:#fff;font-size:.6rem">${diff}d</span>
            </div>`;
        } else {
            nextHtml = `<div class="mt-2 pt-2 border-top text-muted" style="font-size:.75rem">
                <i class="fas fa-calendar-times me-1"></i>Sin sesiones pendientes en 2026</div>`;
        }

        html += `<div class="col-12 col-md-6 col-xl-4">
          <div class="ag-card-comite h-100" style="padding:14px 16px">
            <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
              <span class="badge" style="background:${ac.bg};color:${ac.color};border:1px solid ${ac.border};font-size:.72rem">
                ${c.area}${c.acronimo ? ' — ' + c.acronimo : ''}
              </span>
              <div class="d-flex align-items-center gap-1">
                ${c.horario_fijo ? `<span title="Horario preestablecido — siempre sesiona en las mismas fechas"
                  style="font-size:.72rem;color:#d97706;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:1px 5px">
                  <i class="fas fa-clock"></i></span>` : ''}
                <span class="badge bg-secondary" style="font-size:.62rem">#${c.numero}</span>
              </div>
            </div>
            <div class="fw-semibold mb-1" style="font-size:.85rem;line-height:1.35">${c.nombre}</div>
            ${c.frecuencia ? `<div class="text-muted" style="font-size:.72rem"><i class="fas fa-redo me-1"></i>${c.frecuencia}</div>` : ''}
            ${c.hora_sesion ? `<div class="text-muted" style="font-size:.72rem"><i class="fas fa-clock me-1"></i>${c.hora_sesion.slice(0,5)} h</div>` : ''}
            ${c.presidente ? `<div class="text-muted mt-1" style="font-size:.72rem"><i class="fas fa-user-tie me-1"></i>${c.presidente}</div>` : ''}
            <!-- Barra de avance -->
            ${total ? `<div class="mt-2">
              <div class="d-flex justify-content-between" style="font-size:.68rem;color:#6b7280">
                <span>${celebradas}/${total} sesiones celebradas</span><span>${pct}%</span>
              </div>
              <div class="progress" style="height:5px;border-radius:3px">
                <div class="progress-bar" style="width:${pct}%;background:${ac.color}" role="progressbar"></div>
              </div>
            </div>` : ''}
            ${_agCanEdit(c.area) ? `
            <div class="d-flex gap-1 mt-2 pt-2" style="border-top:1px solid #e5e7eb">
              <button class="btn btn-outline-secondary btn-sm py-0 px-2 flex-fill" style="font-size:.7rem"
                onclick="event.stopPropagation();agOpenEditComite('${c.id}')">
                <i class="fas fa-pen me-1"></i>Editar</button>
              <button class="btn btn-outline-primary btn-sm py-0 px-2 flex-fill" style="font-size:.7rem"
                onclick="event.stopPropagation();agOpenEditSesion(null,'${c.id}')">
                <i class="fas fa-calendar-plus me-1"></i>+ Sesión</button>
              <button data-clock-id="${c.id}"
                class="btn btn-sm py-0 px-2" style="font-size:.7rem;flex-shrink:0;
                  ${c.horario_fijo
                    ? 'background:#fffbeb;border:1.5px solid #fbbf24;color:#d97706;font-weight:700'
                    : 'background:#f9fafb;border:1.5px solid #d1d5db;color:#9ca3af'}"
                title="${c.horario_fijo ? 'Quitar horario preestablecido' : 'Marcar como horario preestablecido (mismas fechas cada año)'}"
                onclick="event.stopPropagation();_agToggleHorarioFijo('${c.id}')">
                <i class="fas fa-clock"></i>
              </button>
            </div>` : ''}
            ${nextHtml}
          </div>
        </div>`;
    });

    grid.innerHTML = html;
    grid.style.display = '';
}

/* ─────────────────────────────────────────────────────────────────
   REUNIONES (LISTA)
───────────────────────────────────────────────────────────────────*/
async function agLoadReuniones() {
    const list    = document.getElementById('ag-reuniones-list');
    const loading = document.getElementById('ag-reuniones-loading');
    const empty   = document.getElementById('ag-reuniones-empty');
    if (!list) return;

    if (loading) loading.style.display = '';
    list.style.display = 'none';
    if (empty) empty.classList.add('d-none');

    await _agEnsureData();

    const area       = _ag.activeArea || 'all';
    const filtEstatus = document.getElementById('ag-reuniones-filtro-estatus')?.value || '';
    const filtMes    = document.getElementById('ag-reuniones-filtro-mes')?.value || '';  // YYYY-MM

    let reuniones = area === 'all' ? [..._ag.reuniones] : _ag.reuniones.filter(r => _agEnFiltro(_agAreaDe(r), area));
    if (filtEstatus) reuniones = reuniones.filter(r => r.estatus === filtEstatus);
    if (filtMes)     reuniones = reuniones.filter(r => r.fecha_sesion.startsWith(filtMes));

    if (loading) loading.style.display = 'none';

    if (!reuniones.length) {
        if (empty) empty.classList.remove('d-none');
        return;
    }

    const today = new Date();
    let html = `<div class="table-responsive"><table class="table table-sm table-hover">
      <thead class="table-light">
        <tr>
          <th style="min-width:60px">Fecha</th>
          <th>Comité</th>
          <th>Área</th>
          <th>Sesión</th>
          <th>Hora</th>
          <th>Estatus</th>
        </tr>
      </thead><tbody>`;

    reuniones.forEach(r => {
        const comite = _ag.comites.find(c => c.id === r.comite_id) || {};
        const ac     = AG_AREA[r.area] || AG_AREA.AFAC;
        const d      = new Date(r.fecha_sesion + 'T00:00:00');
        const isPast = d < today;

        html += `<tr class="${isPast ? 'text-muted' : ''}">
          <td class="text-nowrap small fw-semibold">${d.getDate()} ${AG_MONTHS[d.getMonth()]} ${d.getFullYear()}</td>
          <td class="small" title="${comite.nombre}">${comite.acronimo || (comite.nombre||'').slice(0,40)}</td>
          <td><span class="badge" style="background:${ac.bg};color:${ac.color};font-size:.65rem">${r.area}</span></td>
          <td class="small">${r.numero_sesion || '—'}</td>
          <td class="small text-nowrap">${r.hora_inicio ? r.hora_inicio.slice(0,5)+'h' : '—'}</td>
          <td><span class="ag-status-badge ag-status-${r.estatus}">${r.estatus}</span></td>
        </tr>`;
        if (r.observaciones) {
            html += `<tr class="bg-light"><td colspan="6" class="small text-muted py-1 ps-4">
                <i class="fas fa-info-circle me-1"></i>${r.observaciones}</td></tr>`;
        }
    });

    html += `</tbody></table></div>`;
    list.innerHTML = html;
    list.style.display = '';
}

/* ─────────────────────────────────────────────────────────────────
   ACUERDOS (LISTA)
───────────────────────────────────────────────────────────────────*/
async function agLoadAcuerdos() {
    const list    = document.getElementById('ag-acuerdos-list');
    const loading = document.getElementById('ag-acuerdos-loading');
    const empty   = document.getElementById('ag-acuerdos-empty');
    if (!list) return;

    if (loading) loading.style.display = '';
    list.style.display = 'none';
    if (empty) empty.classList.add('d-none');

    const sb = _agSB();
    if (!sb) { if (loading) loading.style.display = 'none'; return; }

    const filtEstatus = document.getElementById('ag-acuerdos-filtro-estatus')?.value || '';
    const area = _ag.activeArea || 'all';

    let q = sb.from('agenda_acuerdos')
        .select('*, reunion:reunion_id(fecha_sesion,numero_sesion,comite_id,area)')
        .order('created_at', { ascending: false })
        .limit(200);
    if (filtEstatus) q = q.eq('estatus', filtEstatus);
    if (area === _AG_MIAS) q = q.in('area', _agMisAreas().length ? _agMisAreas() : ['-']);
    else if (area !== 'all') q = q.eq('area', area);

    const { data, error } = await q;
    if (loading) loading.style.display = 'none';

    if (error || !data || !data.length) {
        if (empty) empty.classList.remove('d-none');
        return;
    }

    let html = `<div class="table-responsive"><table class="table table-sm table-hover">
      <thead class="table-light"><tr>
        <th>#</th><th>Descripción</th><th>Área</th><th>Responsable</th>
        <th>Fecha límite</th><th>Estatus</th>
      </tr></thead><tbody>`;

    data.forEach(a => {
        const ac = AG_AREA[a.area] || AG_AREA.AFAC;
        const fl = a.fecha_limite ? new Date(a.fecha_limite + 'T00:00:00') : null;
        const vencido = fl && fl < new Date() && a.estatus !== 'Cumplido' && a.estatus !== 'Cancelado';
        html += `<tr class="${vencido?'table-danger':''}">
          <td class="small text-muted">${a.numero_acuerdo || '—'}</td>
          <td class="small">${a.descripcion}</td>
          <td><span class="badge" style="background:${ac.bg};color:${ac.color};font-size:.65rem">${a.area}</span></td>
          <td class="small">${a.responsable || '—'}</td>
          <td class="small text-nowrap">${fl ? fl.getDate()+' '+AG_MONTHS[fl.getMonth()] : '—'}</td>
          <td><span class="ag-status-badge ag-status-${a.estatus}">${a.estatus}</span></td>
        </tr>`;
    });

    html += `</tbody></table></div>`;
    list.innerHTML = html;
    list.style.display = '';
}

/* ═══════════════════════════════════════════════════════════════════
   ADMINISTRACIÓN — Módulo de Gestión de Comités y Sesiones
   admin/superadmin → acceso total (todas las áreas)
   editor         → solo puede editar el área asignada (permissions.area)
   Clave de área  → solo su área (nuevo esquema: role = 'DPE', 'GSO', etc.)
═══════════════════════════════════════════════════════════════════ */

/* ── Helpers de permisos ─────────────────────────────────────────── */
function _agUserRole()   { return sessionStorage.getItem('user_role') || 'viewer'; }

// Roles globales (sin área asignada)
const _AG_GLOBAL_ROLES = ['admin','editor','superadmin','director_general','capturista','lector','viewer','colab_viewer','colab_editor'];

// Mapa de compatibilidad con roles legacy de nombre descriptivo
const _AG_ROLE_AREA = {
    operacion:'DO', administracion:'DA', planeacion:'DPE',
    comercial:'DCS', seguridad_op:'GSO', transparencia:'UT', calidad:'GC',
};

function _agIsAdmin()    { return ['admin','superadmin'].includes(_agUserRole()); }

// Puede editar algún comité (tiene área asignada o es admin)
function _agCanEditAny() {
    if (_agIsAdmin()) return true;
    if (Array.isArray(_ag.misAreas)) return _ag.misAreas.length > 0;
    return !!_agUserArea();
}
/** Las áreas que agenda quien entró (las asignadas por un administrador y la de su rol). */
function _agMisAreas() {
    if (Array.isArray(_ag.misAreas)) return _ag.misAreas;
    const a = _agUserArea();
    return a ? [a] : [];
}

// Puede editar comités de un área específica
function _agCanEdit(area) {
    if (_agIsAdmin()) return true;
    if (!area) return false;          // comité sin área: sólo administradores
    if (Array.isArray(_ag.misAreas)) return _ag.misAreas.includes(area);
    const userArea = _agUserArea();
    if (!userArea) return false;
    return userArea === area;
}

// Devuelve la clave de área del usuario actual:
//   1. sessionStorage.user_area (calculado al login)
//   2. mapeo legacy: role 'seguridad_op' → 'GSO', etc.
//   3. role IS la clave directa (nuevo esquema: role='GSO', 'SD-SO', etc.)
function _agUserArea() {
    if (Array.isArray(_ag.misAreas)) return _ag.misAreas[0] || null;
    const stored = sessionStorage.getItem('user_area');
    if (stored) return stored;
    const role = _agUserRole();
    if (_AG_ROLE_AREA[role]) return _AG_ROLE_AREA[role];
    if (!_AG_GLOBAL_ROLES.includes(role)) return role; // role = clave directa
    return null;
}

/* ── Muestra botones admin según rol (llamado después de cargar datos) ── */
function _agShowAdminButtons() {
    const can = _agCanEditAny();
    const b1 = document.getElementById('ag-btn-nueva-reunion');
    const b2 = document.getElementById('ag-btn-nuevo-comite');
    const b3 = document.getElementById('ag-comites-actions');
    const b4 = document.getElementById('ag-btn-nueva-reunion-tab');
    const b5 = document.getElementById('ag-btn-nuevo-comite-h');
    if (b5) b5.style.display = can ? '' : 'none';
    if (b1) b1.style.display = can ? '' : 'none';
    if (b2) b2.style.display = can ? '' : 'none';
    if (b3 && can) b3.style.removeProperty('display');
    if (b4) b4.style.display = can ? '' : 'none';
    const b6 = document.getElementById('ag-btn-responsables');
    if (b6) b6.style.display = _agIsAdmin() ? '' : 'none';
    const b7 = document.getElementById('ag-btn-planear');
    if (b7) b7.style.display = can ? '' : 'none';
    if (typeof window.agAlertasAccesos === 'function') window.agAlertasAccesos();
    _agPintarMiAcceso();
}

/**
 * Franja arriba de las pestañas: qué puede hacer quien entró. Al responsable le dice sus
 * áreas y le deja ver sólo lo suyo; a quien sólo consulta, a quién pedir acceso.
 */
function _agPintarMiAcceso() {
    const tabs = document.getElementById('ag-main-tabs');
    if (!tabs || !tabs.parentNode) return;
    _agCss();
    let box = document.getElementById('ag-mi-acceso');
    if (_agIsAdmin()) { if (box) box.remove(); return; }
    if (!box) {
        box = document.createElement('div');
        box.id = 'ag-mi-acceso';
        box.className = 'ag-mi-acceso';
        box.setAttribute('role', 'status');
        tabs.parentNode.insertBefore(box, tabs);
    }
    const mias = _agMisAreas();
    if (!mias.length) {
        box.className = 'ag-mi-acceso is-consulta';
        box.innerHTML = `<i class="fas fa-eye" aria-hidden="true"></i><span><b>Tu acceso a la agenda es de consulta.</b>
            Si agendas los comités de un área, pide a un administrador que te asigne en <b>Responsables</b> y vuelve a entrar.</span>`;
        return;
    }
    const nombres = mias.map(k => `<b>${_agEsc(k)}</b>${AG_AREA[k] ? ' · ' + _agEsc(AG_AREA[k].name) : ''}`).join(', ');
    const soloMias = _agAreaActiva() === _AG_MIAS;
    box.className = 'ag-mi-acceso';
    box.innerHTML = `<i class="fas fa-user-tag" aria-hidden="true"></i><span>Agendas por ${nombres}. Ves la agenda de todas las áreas para coordinarte;
        agendas, reagendas y cancelas sólo lo de ${mias.length === 1 ? 'tu área' : 'tus áreas'}.</span>
        <button type="button" class="ag-mi-btn" onclick="agSoloMisAreas()" aria-pressed="${soloMias}">${soloMias ? 'Ver todas las áreas' : 'Sólo mis áreas'}</button>`;
}
function agSoloMisAreas() {
    const sel = document.getElementById('ag-area-select');
    const ya = _agAreaActiva() === _AG_MIAS;
    if (sel && !sel.querySelector(`option[value="${_AG_MIAS}"]`)) _agPopulateAreaSelect();
    agFilterArea(ya ? 'all' : _AG_MIAS);
    _agPintarMiAcceso();
}

/* ── Helpers UI ──────────────────────────────────────────────────── */
function _agRemoveModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    const inst = bootstrap.Modal.getInstance(m);
    if (inst) { inst.hide(); setTimeout(() => m.remove(), 300); }
    else m.remove();
}
function _agShowModal(id) {
    const m = document.getElementById(id);
    if (m) new bootstrap.Modal(m).show();
}
window._agToast = _agToast;
function _agToast(msg, color = '#1e293b') {
    const t = document.createElement('div');
    t.style.cssText = `position:fixed;bottom:24px;right:24px;z-index:2000;` +
        `background:${color};color:#fff;padding:10px 18px;border-radius:10px;` +
        `font-size:.85rem;font-weight:600;box-shadow:0 4px 16px rgba(0,0,0,.2);` +
        `animation:_ag-toast-in .2s ease`;
    t.textContent = msg;
    if (!document.getElementById('_ag-toast-style')) {
        const s = document.createElement('style');
        s.id = '_ag-toast-style';
        s.textContent = '@keyframes _ag-toast-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}';
        document.head.appendChild(s);
    }
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2800);
}
function _agRefreshActiveTab() {
    const id = document.querySelector('#ag-main-tabs .nav-link.active')?.id;
    if (id === 'ag-tab-calendario') agLoadCalendario();
    else if (id === 'ag-tab-anual')     agLoadAnual();
    else if (id === 'ag-tab-comites')   agLoadComites();
    else if (id === 'ag-tab-reuniones') agLoadReuniones();
}

/* ══════════════════════════════════════════════════════════════════
   TOGGLE HORARIO FIJO (desde tarjeta, sin abrir modal)
══════════════════════════════════════════════════════════════════ */
async function _agToggleHorarioFijo(comiteId) {
    const comite = _ag.comites.find(c => c.id === comiteId);
    if (!comite || !_agCanEdit(comite.area)) return;
    const newVal = !comite.horario_fijo;
    const sb = _agSB();
    if (!sb) return;
    const btn = document.querySelector(`[data-clock-id="${comiteId}"]`);
    if (btn) { btn.disabled = true; btn.style.opacity = '.5'; }
    const { error } = await sb.from('agenda_comites').update({ horario_fijo: newVal }).eq('id', comiteId);
    if (error) {
        if (btn) { btn.disabled = false; btn.style.opacity = ''; }
        alert('Error al actualizar: ' + error.message);
        return;
    }
    comite.horario_fijo = newVal;
    agLoadComites();
}

/* ══════════════════════════════════════════════════════════════════
   1. EDITAR / NUEVO COMITÉ
══════════════════════════════════════════════════════════════════ */
function agOpenEditComite(comiteId) {
    const comite = comiteId ? _ag.comites.find(c => c.id === comiteId) : null;
    if (comiteId && (!comite || !_agCanEdit(comite.area))) return;
    if (!comiteId && !_agCanEditAny()) return;

    const isAdmin  = _agIsAdmin();
    const userArea = _agUserArea();
    const isNew    = !comiteId;
    const curArea  = comite?.area || userArea || 'DO';
    const ac       = AG_AREA[curArea] || AG_AREA.AFAC;

    /* Integrantes pipe-sep → líneas */
    const integrantesLines = comite?.integrantes
        ? comite.integrantes.split('|').map(s => s.trim()).join('\n')
        : '';

    const FRECS = ['Quincenal','Mensual','Bimestral','Trimestral','Cuatrimestral','Semestral','Anual','Extraordinaria'];
    const AREAS = Object.entries(AG_AREA)
        .map(([k, v]) => `<option value="${k}" ${curArea === k ? 'selected' : ''}>${k} — ${v.name}</option>`)
        .join('');

    const areaHtml = isAdmin
        ? `<select class="form-select form-select-sm" id="_ag-ec-area">${AREAS}</select>`
        : `<input type="text" class="form-control form-control-sm" value="${curArea}" readonly style="background:#f8f9fa">`;

    const numReadonly = (!isAdmin && !isNew) ? 'readonly style="background:#f8f9fa"' : '';

    _agRemoveModal('_ag-edit-comite-modal');

    document.body.insertAdjacentHTML('beforeend', `
    <div class="modal fade" id="_ag-edit-comite-modal" tabindex="-1">
      <div class="modal-dialog modal-lg modal-dialog-scrollable">
        <div class="modal-content border-0" style="border-radius:14px">
          <div class="modal-header border-0 pb-2" style="background:${ac.bg}">
            <h5 class="modal-title fw-bold" style="color:${ac.color}">
              <i class="fas fa-${isNew ? 'plus-circle' : 'edit'} me-2"></i>
              ${isNew ? 'Nuevo Comité' : 'Editar Comité'}
            </h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div style="height:3px;background:linear-gradient(90deg,${ac.border},${ac.color})"></div>
          <div class="modal-body p-4">
            <input type="hidden" id="_ag-ec-id" value="${comiteId || ''}">
            <div class="row g-3">
              <div class="col-sm-8">
                <label class="form-label small fw-semibold mb-1">Nombre completo <span class="text-danger">*</span></label>
                <input class="form-control form-control-sm" id="_ag-ec-nombre"
                  value="${(comite?.nombre || '').replace(/"/g, '&quot;')}"
                  placeholder="Nombre del comité">
              </div>
              <div class="col-sm-4">
                <label class="form-label small fw-semibold mb-1">Acrónimo</label>
                <input class="form-control form-control-sm" id="_ag-ec-acronimo"
                  value="${comite?.acronimo || ''}" placeholder="Ej: CAAS">
              </div>
              <div class="col-sm-3">
                <label class="form-label small fw-semibold mb-1">Número</label>
                <input class="form-control form-control-sm" id="_ag-ec-numero"
                  value="${comite?.numero || ''}" placeholder="1, 11.1…" ${numReadonly}>
              </div>
              <div class="col-sm-3">
                <label class="form-label small fw-semibold mb-1">Área</label>
                ${areaHtml}
              </div>
              <div class="col-sm-3">
                <label class="form-label small fw-semibold mb-1">Frecuencia</label>
                <select class="form-select form-select-sm" id="_ag-ec-frecuencia">
                  ${FRECS.map(f => `<option ${comite?.frecuencia === f ? 'selected' : ''}>${f}</option>`).join('')}
                </select>
              </div>
              <div class="col-sm-3">
                <label class="form-label small fw-semibold mb-1">Hora de sesión</label>
                <input type="time" class="form-control form-control-sm" id="_ag-ec-hora"
                  value="${comite?.hora_sesion?.slice(0, 5) || ''}">
                <label class="form-label small fw-semibold text-muted mt-2 mb-1" for="_ag-ec-dur">Duración de una sesión (para revisar choques)</label>
                <select class="form-select form-select-sm" id="_ag-ec-dur">${_AG_DURACIONES.map(([m, t]) => `<option value="${m}"${m === _agDuracion(comite) ? ' selected' : ''}>${t}</option>`).join('')}</select>
              </div>
              <div class="col-12">
                <div class="form-check d-flex align-items-center gap-2 p-3 rounded-3"
                     style="background:#fffbeb;border:1.5px solid #fde68a;cursor:pointer"
                     onclick="document.getElementById('_ag-ec-horario-fijo').click()">
                  <input class="form-check-input flex-shrink-0 mt-0" type="checkbox" id="_ag-ec-horario-fijo"
                    onclick="event.stopPropagation()" ${comite?.horario_fijo ? 'checked' : ''}>
                  <label class="form-check-label mb-0" for="_ag-ec-horario-fijo" style="cursor:pointer;user-select:none">
                    <i class="fas fa-clock text-warning me-1"></i>
                    <span class="fw-semibold" style="font-size:.85rem">Horario preestablecido</span>
                    <span class="text-muted d-block" style="font-size:.73rem;line-height:1.3">
                      El comité siempre sesiona en las mismas fechas cada año. Se mostrará un ícono
                      <i class="fas fa-clock text-warning"></i> en el calendario y en la ficha del comité.
                    </span>
                  </label>
                </div>
              </div>
              <div class="col-12">
                <label class="form-label small fw-semibold mb-1">Presidente / Coordinador</label>
                <input class="form-control form-control-sm" id="_ag-ec-presidente"
                  value="${(comite?.presidente || '').replace(/"/g, '&quot;')}"
                  placeholder="Nombre del presidente o coordinador">
              </div>
              <div class="col-12">
                <label class="form-label small fw-semibold mb-1">Descripción general</label>
                <textarea class="form-control form-control-sm" id="_ag-ec-descripcion" rows="2"
                  placeholder="Propósito u objetivo del comité">${comite?.descripcion || ''}</textarea>
              </div>
              <div class="col-12">
                <label class="form-label small fw-semibold mb-1">Fundamento legal / Normativa</label>
                <textarea class="form-control form-control-sm" id="_ag-ec-fundamento" rows="3"
                  placeholder="Artículo, decreto o acuerdo que le da origen…">${comite?.fundamento || ''}</textarea>
              </div>
              <div class="col-12">
                <label class="form-label small fw-semibold mb-1">
                  Integrantes
                  <span class="text-muted fw-normal">(una persona por línea &mdash; Nombre — Cargo)</span>
                </label>
                <textarea class="form-control form-control-sm" id="_ag-ec-integrantes" rows="5"
                  placeholder="Juan Pérez — Director General&#10;María García — Secretaria Técnica">${integrantesLines}</textarea>
              </div>
            </div>
          </div>
          <div class="modal-footer border-0 pt-0">
            <button class="btn btn-sm btn-secondary" data-bs-dismiss="modal">Cancelar</button>
            <button class="btn btn-sm btn-primary fw-semibold" onclick="_agSaveComite()">
              <i class="fas fa-save me-1"></i>Guardar cambios
            </button>
          </div>
        </div>
      </div>
    </div>`);

    document.getElementById('_ag-edit-comite-modal')
        .addEventListener('hidden.bs.modal', () => document.getElementById('_ag-edit-comite-modal')?.remove());
    _agShowModal('_ag-edit-comite-modal');
}

async function _agSaveComite() {
    const id     = document.getElementById('_ag-ec-id').value;
    const nombre = document.getElementById('_ag-ec-nombre').value.trim();
    if (!nombre) { alert('El nombre es obligatorio'); return; }

    /* Integrantes: líneas → pipe-sep */
    const integrantes = document.getElementById('_ag-ec-integrantes').value
        .split('\n').map(s => s.trim()).filter(Boolean).join('|') || null;

    const isAdmin = _agIsAdmin();
    const data = {
        nombre,
        acronimo:    document.getElementById('_ag-ec-acronimo').value.trim()    || null,
        descripcion: document.getElementById('_ag-ec-descripcion').value.trim() || null,
        fundamento:  document.getElementById('_ag-ec-fundamento').value.trim()  || null,
        integrantes,
        frecuencia:  document.getElementById('_ag-ec-frecuencia').value         || null,
        hora_sesion:   document.getElementById('_ag-ec-hora').value               || null,
        duracion_min:  Number(document.getElementById('_ag-ec-dur')?.value) || _AG_DURACION,
        presidente:    document.getElementById('_ag-ec-presidente').value.trim()  || null,
        horario_fijo:  document.getElementById('_ag-ec-horario-fijo').checked,
    };
    if (isAdmin) {
        data.area   = document.getElementById('_ag-ec-area').value;
        const num   = document.getElementById('_ag-ec-numero').value.trim();
        if (num) data.numero = num;
    }

    const sb = _agSB();
    if (!sb) return;

    let error, savedData;
    if (id) {
        ({ error } = await sb.from('agenda_comites').update(data).eq('id', id));
        if (error && (error.code === 'PGRST204' || error.code === '42703') && /duracion_min/.test(error.message || '')) {
            delete data.duracion_min;
            ({ error } = await sb.from('agenda_comites').update(data).eq('id', id));
        }
        if (!error) {
            const c0 = _ag.comites.find(c => c.id === id);
            if (c0) Object.assign(c0, data);
            const prevComite = _ag.comites.find(c => c.id === id) || {};
            window.logHistory?.('EDITAR', 'agenda_comites', id, {
                old: prevComite,
                new: { ...prevComite, ...data },
                summary: `Comité: ${data.nombre || prevComite.nombre}`
            });
        }
    } else {
        if (!data.area) data.area = _agUserArea();
        if (!_agCanEdit(data.area)) { alert('Sólo puedes crear comités de tus áreas.'); return; }
        const { error: insErr, data: insData } = await sb.from('agenda_comites').insert(data).select('id').single();
        error = insErr;
        if (!error) {
            window.logHistory?.('CREAR', 'agenda_comites', insData?.id || null, {
                nombre: data.nombre,
                area: data.area,
                frecuencia: data.frecuencia
            });
        }
    }

    if (error) { alert('No se guardó: ' + _agMensajeBase(error)); return; }

    _agRemoveModal('_ag-edit-comite-modal');
    _ag.ready = false;
    await _agEnsureData(true);
    _agRefreshActiveTab();
    /* Si el modal de detalle sigue abierto, refrescarlo con los datos nuevos */
    if (id && document.getElementById('_ag-det-modal')) {
        _agShowComiteDetail(id);
    }
    _agToast(id ? 'Comité actualizado ✓' : 'Comité creado ✓', '#059669');
}

/* ══════════════════════════════════════════════════════════════════
   2. AGREGAR / EDITAR SESIÓN
══════════════════════════════════════════════════════════════════ */
function agOpenEditSesion(sesionId, comiteId) {
    const sesion = sesionId ? _ag.reuniones.find(r => r.id === sesionId) : null;
    const cid    = sesion?.comite_id || comiteId;
    const comite = _ag.comites.find(c => c.id === cid);
    if (!comite || !_agCanEdit(comite.area)) return;

    const ac    = AG_AREA[comite.area] || AG_AREA.AFAC;
    const isNew = !sesionId;
    // Mover una sesión ya agendada es reagendar (con motivo y aviso): se hace con «Reagendar».
    const fechaFija = !isNew && !_agIsAdmin();
    const bloqueo = fechaFija ? ' disabled title="La fecha y la hora se cambian con «Reagendar»"' : '';

    _agRemoveModal('_ag-edit-sesion-modal');

    document.body.insertAdjacentHTML('beforeend', `
    <div class="modal fade" id="_ag-edit-sesion-modal" tabindex="-1" style="z-index:1060">
      <div class="modal-dialog modal-dialog-scrollable" style="max-width:480px">
        <div class="modal-content border-0" style="border-radius:14px">
          <div class="modal-header border-0 pb-2" style="background:${ac.bg}">
            <h6 class="modal-title fw-bold" style="color:${ac.color}">
              <i class="fas fa-calendar-${isNew ? 'plus' : 'check'} me-2"></i>
              ${isNew ? 'Nueva Sesión' : 'Editar Sesión'}
              <span class="text-muted fw-normal ms-1" style="font-size:.78rem">
                — ${comite.acronimo || comite.nombre}
              </span>
            </h6>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div style="height:3px;background:linear-gradient(90deg,${ac.border},${ac.color})"></div>
          <div class="modal-body p-4">
            <input type="hidden" id="_ag-es-id"        value="${sesionId || ''}">
            <input type="hidden" id="_ag-es-comite-id" value="${cid || ''}">
            <div class="row g-3">
              <div class="col-12">
                <label class="form-label small fw-semibold mb-1">Número / Nombre de sesión</label>
                <input class="form-control form-control-sm" id="_ag-es-numero"
                  value="${(sesion?.numero_sesion || '').replace(/"/g, '&quot;')}"
                  placeholder="Ej: 5a Sesión Ordinaria 2026">
              </div>
              <div class="col-sm-7">
                <label class="form-label small fw-semibold mb-1">Fecha <span class="text-danger">*</span></label>
                <input type="date" class="form-control form-control-sm" id="_ag-es-fecha"
                  value="${sesion?.fecha_sesion || ''}"${bloqueo}>
              </div>
              <div class="col-sm-5">
                <label class="form-label small fw-semibold mb-1">Hora de inicio</label>
                <input type="time" class="form-control form-control-sm" id="_ag-es-hora"
                  value="${sesion?.hora_inicio?.slice(0, 5) || comite?.hora_sesion?.slice(0, 5) || ''}"${bloqueo}>
              </div>
              ${fechaFija ? `<div class="col-12"><div class="small text-muted"><i class="fas fa-lock me-1"></i>La fecha y la hora se cambian con <b>Reagendar</b> (pide el motivo y avisa a las áreas).</div></div>` : ''}
              <div class="col-12">
                <label class="form-label small fw-semibold mb-1">Estatus</label>
                <select class="form-select form-select-sm" id="_ag-es-estatus">
                  ${['Programada','Celebrada','Cancelada','Pospuesta'].map(e =>
                      `<option ${(sesion?.estatus || 'Programada') === e ? 'selected' : ''}>${e}</option>`
                  ).join('')}
                </select>
              </div>
              <div class="col-12">
                <label class="form-label small fw-semibold mb-1">Observaciones</label>
                <textarea class="form-control form-control-sm" id="_ag-es-obs" rows="2"
                  placeholder="Notas, lugar, confirmación pendiente…">${sesion?.observaciones || ''}</textarea>
              </div>
            </div>
          </div>
          <div class="modal-footer border-0 pt-0 ${!isNew ? 'justify-content-between' : ''}">
            ${!isNew && _agIsAdmin() ? `<button class="btn btn-sm btn-outline-danger"
                onclick="_agDeleteSesion('${sesionId}')">
                <i class="fas fa-trash me-1"></i>Eliminar</button>` : ''}
            <div class="d-flex gap-2">
              <button class="btn btn-sm btn-secondary" data-bs-dismiss="modal">Cancelar</button>
              <button class="btn btn-sm btn-primary fw-semibold" onclick="_agSaveSesion()">
                <i class="fas fa-save me-1"></i>Guardar
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>`);

    document.getElementById('_ag-edit-sesion-modal')
        .addEventListener('hidden.bs.modal', () => document.getElementById('_ag-edit-sesion-modal')?.remove());
    _agShowModal('_ag-edit-sesion-modal');
}

async function _agSaveSesion() {
    const id    = document.getElementById('_ag-es-id').value;
    const cid   = document.getElementById('_ag-es-comite-id').value;
    const fecha = document.getElementById('_ag-es-fecha').value;
    if (!fecha) { alert('La fecha es obligatoria'); return; }

    const comite = _ag.comites.find(c => c.id === cid);
    if (!comite || !_agCanEdit(comite.area)) return;
    const previa = id ? _ag.reuniones.find(r => r.id === id) : null;
    if (previa && !_agIsAdmin() && (fecha !== previa.fecha_sesion
            || (document.getElementById('_ag-es-hora').value || '') !== String(previa.hora_inicio || '').slice(0, 5))) {
        alert('La fecha y la hora se cambian con «Reagendar»: pide el motivo y avisa a las áreas.');
        return;
    }
    // Al crearla o al moverla (sólo administradores aquí): que no se encime con otra.
    const horaNueva = document.getElementById('_ag-es-hora').value || null;
    if (!previa || fecha !== previa.fecha_sesion || (horaNueva || '') !== String(previa.hora_inicio || '').slice(0, 5)) {
        const rev = _agRevisarHorario(fecha, horaNueva, cid, id || null);
        if (!rev.ok) { alert(rev.msg + (previa ? ' (Para autorizar un choque usa «Reagendar».)' : '')); return; }
    }

    const data = {
        comite_id:     cid,
        area:          comite.area,
        numero_sesion: document.getElementById('_ag-es-numero').value.trim() || null,
        fecha_sesion:  fecha,
        hora_inicio:   document.getElementById('_ag-es-hora').value || null,
        estatus:       document.getElementById('_ag-es-estatus').value,
        observaciones: document.getElementById('_ag-es-obs').value.trim() || null,
    };

    const sb = _agSB();
    if (!sb) return;

    let error;
    if (id) {
        // Quien no es administrador no manda fecha ni hora: no puede reagendar.
        const cambios = _agIsAdmin() ? data : Object.assign({}, data);
        if (!_agIsAdmin()) { delete cambios.fecha_sesion; delete cambios.hora_inicio; }
        ({ error } = await sb.from('agenda_reuniones').update(cambios).eq('id', id));
        if (!error) {
            const prevSesion = _ag.reuniones.find(r => r.id === id) || {};
            window.logHistory?.('EDITAR', 'agenda_reuniones', id, {
                old: prevSesion,
                new: { ...prevSesion, ...data },
                summary: `Sesión ${data.numero_sesion || prevSesion.numero_sesion || ''} — ${comite?.acronimo || comite?.nombre || ''}`
            });
        }
    } else {
        const { error: insErr, data: insData } = await sb.from('agenda_reuniones').insert(data).select('id').single();
        error = insErr;
        if (!error) {
            window.logHistory?.('CREAR', 'agenda_reuniones', insData?.id || null, {
                comite: comite?.nombre,
                area: data.area,
                fecha: data.fecha_sesion,
                numero_sesion: data.numero_sesion,
                estatus: data.estatus
            });
        }
    }

    if (error) { alert('No se guardó: ' + _agMensajeBase(error)); return; }

    _agRemoveModal('_ag-edit-sesion-modal');
    _ag.ready = false;
    await _agEnsureData(true);
    _agRefreshActiveTab();
    /* Si el modal de detalle sigue abierto, refrescarlo con los datos nuevos */
    if (document.getElementById('_ag-det-modal')) {
        _agShowComiteDetail(cid);
    }
    _agToast(id ? 'Sesión actualizada ✓' : 'Sesión agregada ✓', '#2563eb');
}

async function _agDeleteSesion(sesionId) {
    if (!_agIsAdmin()) { _agToast('Sólo un administrador borra sesiones. Si no se hará, cancélala.', '#dc2626'); return; }
    if (!confirm('¿Eliminar esta sesión permanentemente? Esta acción no se puede deshacer.')) return;
    const sesion = _ag.reuniones.find(r => r.id === sesionId);
    if (!sesion) return;
    const comite = _ag.comites.find(c => c.id === sesion.comite_id);
    if (!comite || !_agCanEdit(comite.area)) return;

    const sb = _agSB();
    const { error } = await sb.from('agenda_reuniones').delete().eq('id', sesionId);
    if (error) { alert('Error al eliminar: ' + error.message); return; }
    window.logHistory?.('ELIMINAR', 'agenda_reuniones', sesionId, {
        comite: comite?.nombre,
        area: sesion.area,
        fecha: sesion.fecha_sesion,
        numero_sesion: sesion.numero_sesion
    });

    _agRemoveModal('_ag-edit-sesion-modal');
    _ag.ready = false;
    await _agEnsureData(true);
    _agRefreshActiveTab();
    /* Si el modal de detalle sigue abierto, refrescarlo */
    if (document.getElementById('_ag-det-modal') && sesion?.comite_id) {
        _agShowComiteDetail(sesion.comite_id);
    }
    _agToast('Sesión eliminada', '#dc2626');
}

/* ── Selección de comité cuando se abre "Nueva Reunión" ─────────── */
function _agPickComiteForSesion(lista) {
    _agRemoveModal('_ag-pick-comite-modal');
    const opts = lista.map(c => {
        const ac = AG_AREA[c.area] || AG_AREA.AFAC;
        return `<button class="list-group-item list-group-item-action d-flex align-items-center gap-3 py-2"
            onclick="agOpenEditSesion(null,'${c.id}');_agRemoveModal('_ag-pick-comite-modal')">
            <span style="background:${ac.bg};color:${ac.color};border:1px solid ${ac.border};
              font-size:.65rem;font-weight:700;padding:2px 7px;border-radius:4px;white-space:nowrap">${c.area}</span>
            <span style="font-size:.84rem">${c.nombre}</span>
        </button>`;
    }).join('');

    document.body.insertAdjacentHTML('beforeend', `
    <div class="modal fade" id="_ag-pick-comite-modal" tabindex="-1">
      <div class="modal-dialog modal-dialog-scrollable" style="max-width:520px">
        <div class="modal-content border-0" style="border-radius:14px">
          <div class="modal-header">
            <h6 class="modal-title fw-bold">
              <i class="fas fa-calendar-plus me-2 text-primary"></i>
              ¿A qué comité agregar la sesión?
            </h6>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body p-2">
            <div class="list-group list-group-flush">${opts}</div>
          </div>
        </div>
      </div>
    </div>`);

    document.getElementById('_ag-pick-comite-modal')
        .addEventListener('hidden.bs.modal', () => document.getElementById('_ag-pick-comite-modal')?.remove());
    _agShowModal('_ag-pick-comite-modal');
}

/* ── Punto de entrada para "Nueva Reunión" (header) ─────────────── */
function agOpenNuevaReunion() {
    if (!_agCanEditAny()) return;
    const area    = _ag.activeArea !== 'all' ? _ag.activeArea : _agUserArea();
    const lista   = area ? _ag.comites.filter(c => c.area === area) : _ag.comites;
    _agPickComiteForSesion(lista);
}

/* ── Punto de entrada para "Nuevo Comité" ──────────────────────── */
function agOpenNuevoComite() {
    agNuevoComite();
}

/* ═══════════════════════════════════════════════════════════════════
   EXPORTAR SESIONES A GOOGLE CALENDAR / .ICS
   Muestra un modal con las sesiones próximas del área del usuario.
   Cada evento tiene un link directo a Google Calendar y hay un
   botón para descargar el archivo .ics (compatible con todos los
   calendarios: Google, Apple, Outlook, etc.)
═══════════════════════════════════════════════════════════════════ */
async function agOpenGoogleCalendar() {
    await _agEnsureData();

    const userArea = _agUserArea();
    const isAdmin  = _agIsAdmin();
    const today    = new Date();
    today.setHours(0, 0, 0, 0);

    /* ── Filtrar sesiones próximas (no canceladas) ────────────── */
    let sesiones = _ag.reuniones.filter(r => {
        const d = new Date(r.fecha_sesion + 'T00:00:00');
        return d >= today && r.estatus !== 'Cancelada';
    });
    if (!isAdmin && userArea) {
        sesiones = sesiones.filter(r => r.area === userArea);
    }
    sesiones.sort((a, b) => a.fecha_sesion.localeCompare(b.fecha_sesion));

    /* ── Construir objetos de evento ──────────────────────────── */
    function _padDT(r) {
        const comite  = _ag.comites.find(c => c.id === r.comite_id) || {};
        const dateStr = r.fecha_sesion.replace(/-/g, '');
        const rawHora = r.hora_inicio || comite.hora_sesion || '09:00:00';
        const hora6   = rawHora.replace(/:/g, '').slice(0, 6).padEnd(6, '0');
        const startDT = dateStr + 'T' + hora6;

        /* end = start + 2 h */
        const startD  = new Date(r.fecha_sesion + 'T' + rawHora);
        const endD    = new Date(startD.getTime() + 2 * 3600000);
        const endDT   = endD.getFullYear().toString()
            + String(endD.getMonth() + 1).padStart(2, '0')
            + String(endD.getDate()).padStart(2, '0')
            + 'T'
            + String(endD.getHours()).padStart(2, '0')
            + String(endD.getMinutes()).padStart(2, '0')
            + '00';
        return { startDT, endDT };
    }

    const eventos = sesiones.map(r => {
        const comite  = _ag.comites.find(c => c.id === r.comite_id) || {};
        const ac      = AG_AREA[r.area] || AG_AREA.AFAC;
        const { startDT, endDT } = _padDT(r);
        const title   = [comite.acronimo || comite.nombre || 'Comité',
                         'Sesión ' + (r.numero_sesion || '')].filter(Boolean).join(' – ').trim();
        const details = [
            comite.nombre || '',
            r.observaciones ? 'Observaciones: ' + r.observaciones : '',
            'Área: ' + (ac.name || r.area),
            comite.presidente ? 'Presidente: ' + comite.presidente : '',
        ].filter(Boolean).join('\n');

        const location = 'AIFA – Aeropuerto Internacional Felipe Ángeles, Zumpango, Estado de México';
        const gcalUrl  = 'https://calendar.google.com/calendar/render?action=TEMPLATE'
            + '&text='     + encodeURIComponent(title)
            + '&dates='    + startDT + '/' + endDT
            + '&details='  + encodeURIComponent(details)
            + '&location=' + encodeURIComponent(location);

        return { r, comite, ac, title, startDT, endDT, gcalUrl, details, location };
    });

    /* ── Genera contenido ICS ─────────────────────────────────── */
    function buildICS(evs) {
        const escICS = s => (s || '').toString()
            .replace(/\\/g, '\\\\')
            .replace(/;/g, '\\;')
            .replace(/,/g, '\\,')
            .replace(/\n/g, '\\n');

        const lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//AIFA OPERACIONES//Agenda Comités 2026//ES',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH',
            'X-WR-CALNAME:AIFA – Sesiones 2026',
            'X-WR-TIMEZONE:America/Mexico_City',
        ];
        evs.forEach(ev => {
            lines.push(
                'BEGIN:VEVENT',
                'UID:aifa-sesion-' + ev.r.id + '@aifa.gob.mx',
                'DTSTART;TZID=America/Mexico_City:' + ev.startDT,
                'DTEND;TZID=America/Mexico_City:'   + ev.endDT,
                'SUMMARY:'     + escICS(ev.title),
                'DESCRIPTION:' + escICS(ev.details),
                'LOCATION:'    + escICS(ev.location),
                'STATUS:CONFIRMED',
                'END:VEVENT',
            );
        });
        lines.push('END:VCALENDAR');
        return lines.join('\r\n');
    }

    /* ── Construir filas del modal ────────────────────────────── */
    const areaLabel  = isAdmin ? 'Todas las áreas' : (AG_AREA[userArea]?.name || userArea || 'Tu área');
    const countLabel = eventos.length
        ? `${eventos.length} sesión${eventos.length !== 1 ? 'es' : ''} próxima${eventos.length !== 1 ? 's' : ''}`
        : 'sin sesiones próximas';

    let rows = '';
    if (!eventos.length) {
        rows = `<div class="text-center text-muted py-5">
            <i class="fas fa-calendar-times fa-2x mb-2 d-block"></i>
            No hay sesiones próximas para <strong>${areaLabel}</strong>
        </div>`;
    } else {
        eventos.forEach(ev => {
            const d  = new Date(ev.r.fecha_sesion + 'T00:00:00');
            const ac = ev.ac;
            rows += `
            <div class="d-flex align-items-center gap-2 py-2 border-bottom">
              <div class="flex-shrink-0 text-center rounded px-2 py-1"
                   style="background:${ac.bg};color:${ac.color};border:1px solid ${ac.border};min-width:54px">
                <div style="font-size:.62rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em">${AG_MONTHS[d.getMonth()]}</div>
                <div style="font-size:1.15rem;font-weight:700;line-height:1.1">${d.getDate()}</div>
                <div style="font-size:.58rem;opacity:.75">${d.getFullYear()}</div>
              </div>
              <div class="flex-grow-1" style="min-width:0">
                <div class="fw-semibold text-truncate" style="font-size:.83rem" title="${ev.title}">${ev.title}</div>
                <div class="text-muted d-flex align-items-center gap-1 flex-wrap mt-1" style="font-size:.72rem">
                  ${ev.r.hora_inicio ? `<span><i class="fas fa-clock me-1"></i>${ev.r.hora_inicio.slice(0,5)} h</span>` : ''}
                  <span class="badge" style="background:${ac.bg};color:${ac.color};border:1px solid ${ac.border};font-size:.6rem">${ev.r.area}</span>
                </div>
              </div>
              <a href="${ev.gcalUrl}" target="_blank" rel="noopener noreferrer"
                 class="btn btn-sm flex-shrink-0"
                 style="background:#1a73e8;color:#fff;font-size:.72rem;white-space:nowrap;padding:5px 10px;border-radius:6px"
                 aria-label="Agregar al calendario de Google: ${ev.title}">
                <i class="fab fa-google me-1"></i><span class="d-none d-sm-inline">Agregar</span><span class="d-sm-none">+</span>
              </a>
            </div>`;
        });
    }

    /* ── Montar y mostrar el modal ────────────────────────────── */
    document.getElementById('_ag-gcal-modal')?.remove();
    const modal = document.createElement('div');
    modal.id        = '_ag-gcal-modal';
    modal.className = 'modal fade';
    modal.setAttribute('tabindex', '-1');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-labelledby', '_ag-gcal-title');

    modal.innerHTML = `
      <div class="modal-dialog modal-dialog-scrollable" style="max-width:500px">
        <div class="modal-content">
          <div class="modal-header border-0 pb-2 text-white"
               style="background:linear-gradient(135deg,#1a73e8 0%,#0d47a1 100%)">
            <div>
              <h5 class="modal-title mb-0" id="_ag-gcal-title">
                <i class="fab fa-google me-2"></i>Sincronizar con Google Calendar
              </h5>
              <div style="font-size:.74rem;opacity:.85;margin-top:2px">
                ${areaLabel} &middot; ${countLabel}
              </div>
            </div>
            <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button>
          </div>

          <div class="modal-body px-3 py-2">
            ${eventos.length ? `
            <div class="alert alert-light border mb-2 py-2 px-3" style="font-size:.76rem">
              <i class="fas fa-info-circle me-1 text-primary"></i>
              Haz click en <strong>Agregar</strong> en cada sesión que quieras añadir a tu calendario,
              o descarga el archivo <strong>.ics</strong> para importar todas de una vez.
            </div>` : ''}
            ${rows}
          </div>

          ${eventos.length ? `
          <div class="modal-footer border-0 py-2 justify-content-between flex-wrap gap-2">
            <small class="text-muted" style="font-size:.71rem">
              <i class="fas fa-mobile-alt me-1"></i>
              El archivo .ics se abre directamente con Google Calendar en Android e iOS
            </small>
            <button id="_ag-gcal-ics-btn" class="btn btn-outline-secondary btn-sm" style="font-size:.75rem">
              <i class="fas fa-download me-1"></i>Descargar .ics (${eventos.length})
            </button>
          </div>` : ''}
        </div>
      </div>`;

    document.body.appendChild(modal);

    /* Descargar ICS */
    modal.querySelector('#_ag-gcal-ics-btn')?.addEventListener('click', () => {
        const ics  = buildICS(eventos);
        const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
        const url  = URL.createObjectURL(blob);
        const a    = Object.assign(document.createElement('a'), {
            href: url, download: 'aifa-sesiones-2026.ics',
        });
        a.click();
        URL.revokeObjectURL(url);
    });

    modal.addEventListener('hidden.bs.modal', () => modal.remove());
    _agShowModal('_ag-gcal-modal');
}

/* ─────────────────────────────────────────────────────────────────
   HOOK EN showSection — auto-carga al navegar a la sección
───────────────────────────────────────────────────────────────────*/
(function _agPatchNav() {
    function patch() {
        const orig = window.showSection;
        if (typeof orig !== 'function') return false;
        if (orig._agPatched) return true;

        window.showSection = function(sectionKey, linkEl) {
            orig(sectionKey, linkEl);
            if (sectionKey === 'agenda') {
                /* Carga el calendario al entrar a la sección */
                setTimeout(agLoadCalendario, 50);
                /* También carga comités para que el tab esté listo */
                setTimeout(agLoadComites, 80);
            }
        };
        window.showSection._agPatched = true;
        return true;
    }

    if (!patch()) {
        document.addEventListener('DOMContentLoaded', function _agDomReady() {
            if (!patch()) {
                /* Reintentar cada 300ms durante 5s */
                let attempts = 0;
                const timer = setInterval(() => {
                    if (patch() || ++attempts > 16) clearInterval(timer);
                }, 300);
            }
            document.removeEventListener('DOMContentLoaded', _agDomReady);
        });
    }
})();

/* Bootstrap tab events */
document.addEventListener('DOMContentLoaded', function() {

    document.getElementById('ag-main-tabs')?.addEventListener('shown.bs.tab', function() {
        const filter = document.getElementById('ag-area-filters');
        if (filter) filter.style.display = '';
    });

    const tabComites = document.getElementById('ag-tab-comites');
    if (tabComites) {
        tabComites.addEventListener('shown.bs.tab', agLoadComites);
    }

    /* Si llegamos con la sección ya activa (recarga directa) */
    const agSection = document.getElementById('agenda-section');
    if (agSection && agSection.classList.contains('active')) {
        agLoadCalendario();
    }

    /* Inicializar estado del botón de notificaciones */
    if (typeof window.agNotificationsInit === 'function') {
        window.agNotificationsInit();
    }
});

