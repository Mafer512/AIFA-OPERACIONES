/* ═══════════════════════════════════════════════════════════════════
   AIFA OPERACIONES — Alertas de la Agenda de Comités al teléfono
   js/agenda-alertas.js  (después de js/agenda.js y js/notifications.js)

   · Botón «Notificaciones» (todos): activar en este teléfono, probar.
   · Pestaña «Alertas» (administradores): a quién avisa el sistema solo,
     de qué comités y cuándo; historial de lo enviado.
   · «Enviar alerta» (administradores, también desde la ficha de una
     sesión): elegir sesión y personas, con vista previa del aviso.
   · Al tocar un aviso se abre la sesión en la app.
   La base (db/agenda_alertas_push.sql) decide y la función
   supabase/functions/agenda-alertas manda.
   ═══════════════════════════════════════════════════════════════════ */
(function () {
    'use strict';

    const st = {
        personas: null,       // agenda_alertas_personas()
        historial: null,
        faltaSql: false,
        cargando: false,
        envio: null,          // estado del modal «Enviar alerta»
    };

    /* ── Utilidades ─────────────────────────────────────────────────── */
    const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const $ = id => document.getElementById(id);
    const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const esAdmin = () => ['admin', 'superadmin'].includes(sessionStorage.getItem('user_role') || '');
    const toast = (m, c) => (typeof _agToast === 'function' ? _agToast(m, c) : console.info(m));
    async function cliente() {
        if (window.supabaseClient) return window.supabaseClient;
        if (typeof window.ensureSupabaseClient === 'function') { try { return await window.ensureSupabaseClient(); } catch (_) { } }
        return window.supabaseClient || null;
    }
    const faltaFuncion = e => /PGRST202|42883|Could not find the function|does not exist/i.test((e && (e.code + ' ' + e.message)) || '');
    const iniciales = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
    const PALETA = ['#4f46e5', '#059669', '#d97706', '#db2777', '#0891b2', '#7c3aed', '#2563eb', '#dc2626'];
    const colorDe = s => PALETA[[...String(s || '')].reduce((a, ch) => a + ch.charCodeAt(0), 0) % PALETA.length];

    // Dos resúmenes a hora fija; lo demás, el tiempo antes que elija cada quien (avisos_min).
    const TIEMPOS = [
        ['dia_antes', 'Un día antes', '9:00 a. m. del día anterior', 'fa-calendar-day'],
        ['mismo_dia', 'El mismo día', '7:30 a. m.', 'fa-sun'],
    ];
    const TIPO_TXT = { dia_antes: 'Un día antes', mismo_dia: 'El mismo día', hora_antes: '1 hora antes', antes: 'Recordatorio', manual: 'Enviada a mano', prueba: 'Prueba' };
    const OPC_MIN = [5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 1440, 2880];
    const MAX_AVISOS = 6;
    /** «15 min», «1 h 30 min», «1 día». */
    function txtMin(m) {
        if (m < 60) return m + ' min';
        if (m < 1440) { const h = Math.floor(m / 60), r = m % 60; return r ? `${h} h ${r} min` : `${h} h`; }
        const d = Math.round(m / 144) / 10;
        return d === 1 ? '1 día' : `${d} días`;
    }
    /** Los minutos antes de cada sesión en que se le avisa (lo viejo: «1 hora antes»). */
    function avisosDe(x) {
        const l = Array.isArray(x.avisos_min) ? x.avisos_min : (x.hora_antes ? [60] : []);
        return [...new Set(l.map(Number).filter(m => m >= 1 && m <= 10080))].sort((a, b) => b - a);
    }
    /**
     * Cuándo le avisan: los dos resúmenes (se prenden y apagan) y sus tiempos antes de
     * cada sesión (se quitan con ×, se agregan de la lista o se escribe otro).
     * «quien»: el id de la persona (administrador) o 'yo' (cada quien lo suyo).
     */
    function tiemposHTML(x, quien) {
        const avisos = avisosDe(x);
        const q = esc(quien);
        const lleno = avisos.length >= MAX_AVISOS;
        return `<div class="aga-chips aga-tiempos-ed" data-tiempos="${q}">
            ${TIEMPOS.map(t => `<button type="button" class="aga-chip" aria-pressed="${!!x[t[0]]}" data-t="${t[0]}"
                onclick="agAlertasTiempo('${q}','${t[0]}')" title="${esc(t[2])}"><i class="fas ${t[3]}"></i>${t[1]}</button>`).join('')}
            ${avisos.map(m => `<span class="aga-chip aga-antes" aria-pressed="true"><i class="fas fa-stopwatch"></i>${esc(txtMin(m))} antes
                <button type="button" class="aga-antes-x" onclick="agAlertasAntes('${q}','quitar',${m})" aria-label="Quitar el aviso de ${esc(txtMin(m))} antes"><i class="fas fa-xmark"></i></button></span>`).join('')}
            ${lleno ? '' : `<select class="aga-antes-add" aria-label="Agregar un aviso antes de la sesión" onchange="agAlertasAntes('${q}','poner',this.value);this.value=''">
                <option value="">+ Avisar antes…</option>
                ${OPC_MIN.filter(m => !avisos.includes(m)).map(m => `<option value="${m}">${esc(txtMin(m))} antes</option>`).join('')}
                <option value="otro">Otro tiempo…</option></select>`}
            <span class="aga-otro" id="aga-otro-${q}" hidden>
                <input type="number" min="1" max="999" id="aga-otro-n-${q}" placeholder="20" aria-label="Cuánto tiempo">
                <select id="aga-otro-u-${q}" aria-label="Unidad"><option value="1">minutos</option><option value="60">horas</option><option value="1440">días</option></select>
                <button type="button" class="aga-b is-sm is-pri" onclick="agAlertasOtroOk('${q}')">Agregar</button></span>
        </div>`;
    }

    /* ── El aviso, igual que lo arma la función (supabase/functions/agenda-alertas) ── */
    const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const AREA_COLOR = {
        DG: '#0ea5e9', DO: '#059669', DPE: '#4f46e5', DCS: '#2563eb', DA: '#d97706', DJ: '#ef4444',
        GPE: '#0284c7', SMS: '#06b6d4', 'SD-SO': '#0ea5e9', 'SD-SA': '#6366f1', 'SD-ING': '#8b5cf6',
        'SD-SC': '#14b8a6', 'SD-CE': '#0ea5e9', 'SD-PROY': '#06b6d4', 'SD-SCPE': '#22d3ee', 'SD-CYS': '#3b82f6',
        'SD-SAYC': '#60a5fa', 'SD-MYC': '#93c5fd', 'SD-RH': '#f59e0b', 'SD-RM': '#d97706', 'SD-RF': '#b45309',
        'SD-SIS': '#a855f7', 'SD-CONS': '#ef4444', 'SD-CONT': '#dc2626', 'SD-ACORP': '#f87171',
        GSO: '#7c3aed', GC: '#db2777', UT: '#0891b2', AFAC: '#475569',
    };
    const diaDe = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
    const difDias = (a, b) => Math.round((diaDe(a).getTime() - diaDe(b).getTime()) / 86400000);
    const hhmm = h => (h ? String(h).slice(0, 5) : '');
    const minDe = h => { if (!h) return null; const [a, b] = String(h).split(':').map(Number); return a * 60 + (b || 0); };
    const fechaLarga = iso => { const d = diaDe(iso); return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`; };
    function ahoraLocal() {
        const d = new Date();
        const p = n => String(n).padStart(2, '0');
        return { fecha: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, min: d.getHours() * 60 + d.getMinutes() };
    }
    function cuando(f, ahora) {
        if (!f.fecha_sesion) return { corto: 'AVISO', frase: '' };
        const dd = difDias(f.fecha_sesion, ahora.fecha);
        const ini = minDe(f.hora_inicio);
        if (dd === 0 && ini !== null && ini > ahora.min && ini - ahora.min <= 90) {
            const faltan = ini - ahora.min;
            const t = faltan >= 55 ? '1 hora' : `${faltan} min`;
            return { corto: `EN ${t.toUpperCase()}`, frase: `empieza en ${t}` };
        }
        if (dd === 0) return { corto: 'HOY', frase: 'hoy' };
        if (dd === 1) return { corto: 'MAÑANA', frase: 'mañana' };
        if (dd > 1 && dd < 7) return { corto: DIAS[diaDe(f.fecha_sesion).getUTCDay()].toUpperCase(), frase: `el ${DIAS[diaDe(f.fecha_sesion).getUTCDay()]}` };
        if (dd < 0) return { corto: 'AVISO', frase: '' };
        return { corto: 'PRÓXIMA', frase: `el ${fechaLarga(f.fecha_sesion)}` };
    }
    function armarAviso(f, ahora) {
        ahora = ahora || ahoraLocal();
        const siglas = (f.comite_siglas || '').trim() || (f.comite_nombre || 'Comité').split(/\s+/).slice(0, 3).join(' ');
        const c = cuando(f, ahora);
        const hora = hhmm(f.hora_inicio);
        const color = AREA_COLOR[f.area || ''] || '#0a1f44';
        const cancelada = f.estatus === 'Cancelada';
        // «antes»: el tiempo que eligió cada quien (db/agenda_alertas_tiempos.sql).
        const recordatorio = f.tipo === 'hora_antes' || f.tipo === 'antes';
        const ini = minDe(f.hora_inicio);
        const faltan = f.fecha_sesion && ini !== null ? difDias(f.fecha_sesion, ahora.fecha) * 1440 + ini - ahora.min : null;
        const ico = cancelada ? '🚫' : recordatorio ? '⏰' : f.tipo === 'manual' ? '📣' : f.tipo === 'mismo_dia' ? '📌' : '📅';
        let titulo = `${ico} ${siglas}`;
        if (cancelada) titulo += ' · sesión cancelada';
        else if (recordatorio && faltan !== null && faltan < 1440) titulo += ` · ${faltan < 1 ? 'empieza ahora' : 'empieza en ' + enCuanto(faltan)}${hora ? ` (${hora} h)` : ''}`;
        else if (recordatorio) titulo += ` · ${c.frase}${hora ? ` a las ${hora} h` : ''}`;
        else if (c.frase) titulo += ` · ${c.frase}${hora ? ` a las ${hora} h` : ''}`;
        else if (hora) titulo += ` · ${hora} h`;
        const lineas = [];
        if (f.mensaje) lineas.push(f.mensaje);
        if (f.fecha_sesion) {
            const fl = fechaLarga(f.fecha_sesion);
            lineas.push(`🗓 ${fl.charAt(0).toUpperCase()}${fl.slice(1)}${hora ? ` · ${hora}${f.hora_fin ? '–' + hhmm(f.hora_fin) : ''} h` : ''}`);
        }
        const donde = [f.lugar, f.modalidad && f.modalidad !== 'Presencial' ? f.modalidad : ''].filter(Boolean).join(' · ');
        if (donde) lineas.push(`📍 ${donde}`);
        const sub = [f.numero_sesion, f.comite_nombre && f.comite_nombre !== siglas ? f.comite_nombre : ''].filter(Boolean).join(' · ');
        if (sub && !f.mensaje) lineas.push(sub);
        if (f.tipo === 'manual' && f.enviado_por) lineas.push(`— ${f.enviado_por}`);
        return {
            v: 2, tipo: f.tipo, titulo, cuerpo: lineas.join('\n'),
            sesion: {
                id: f.reunion_id, siglas, nombre: f.comite_nombre || '', color, area: f.area || '',
                fecha: f.fecha_sesion, hora, lugar: donde, numero: f.numero_sesion || '',
                etiqueta: cancelada ? 'CANCELADA' : f.tipo === 'manual' && !c.frase ? 'AVISO'
                    : recordatorio && faltan !== null && faltan >= 1 && faltan < 1440 ? `EN ${enCuanto(faltan).toUpperCase()}` : c.corto,
            },
        };
    }
    /** «5 minutos», «1 hora», «2 h 30 min», «1 día» (igual que la función). */
    function enCuanto(min) {
        if (min < 60) return min === 1 ? '1 minuto' : `${min} minutos`;
        if (min < 1440) { const h = Math.floor(min / 60), m = min % 60; return m ? `${h} h ${m} min` : h === 1 ? '1 hora' : `${h} horas`; }
        const d = Math.round(min / 1440);
        return d === 1 ? '1 día' : `${d} días`;
    }
    /** Una sesión de la Agenda en la forma que usa armarAviso. */
    function filaDe(r, extra) {
        const c = (typeof _agComite === 'function' ? _agComite(r.comite_id) : {}) || {};
        return Object.assign({
            reunion_id: r.id, tipo: 'manual', mensaje: null, comite_siglas: c.acronimo || '', comite_nombre: c.nombre || '',
            area: c.area || r.area, numero_sesion: r.numero_sesion, fecha_sesion: r.fecha_sesion, hora_inicio: r.hora_inicio,
            hora_fin: r.hora_fin, lugar: r.lugar, modalidad: r.modalidad, estatus: r.estatus, enviado_por: null,
        }, extra || {});
    }
    const miNombre = () => sessionStorage.getItem('user_fullname') || '';

    /* ── Estilos ────────────────────────────────────────────────────── */
    function css() {
        if ($('aga-css')) return;
        const s = document.createElement('style');
        s.id = 'aga-css';
        s.textContent = `
.aga{display:flex;flex-direction:column;gap:14px}
.aga-hero{position:relative;overflow:hidden;border-radius:18px;padding:20px 22px;color:#fff;
  background:radial-gradient(120% 140% at 100% 0%,#6366f1 0%,#4338ca 38%,#1e1b4b 100%);box-shadow:0 14px 30px -18px rgba(67,56,202,.8)}
.aga-hero::after{content:'';position:absolute;right:-60px;top:-60px;width:220px;height:220px;border-radius:50%;background:rgba(255,255,255,.08)}
.aga-hero h3{font-size:1.15rem;font-weight:800;margin:0;display:flex;align-items:center;gap:10px}
.aga-hero h3 .aga-campana{width:40px;height:40px;border-radius:12px;display:inline-grid;place-items:center;background:rgba(255,255,255,.16);font-size:1.05rem}
.aga-hero p{margin:6px 0 0;opacity:.86;font-size:.88rem;max-width:640px}
.aga-stats{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px;position:relative;z-index:1}
.aga-stat{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.18);border-radius:12px;padding:8px 14px;min-width:120px}
.aga-stat b{display:block;font-size:1.25rem;line-height:1.1}
.aga-stat span{font-size:.74rem;opacity:.85}
.aga-hero-acc{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;position:relative;z-index:1}
.aga-b{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:38px;padding:0 15px;border-radius:11px;border:1px solid #cbd5e1;
  background:#fff;color:#0f172a;font-weight:700;font-size:.84rem;cursor:pointer;white-space:nowrap;transition:filter .15s,box-shadow .15s,border-color .15s}
.aga-b:hover{border-color:#6366f1;color:#4338ca}
.aga-b:disabled{opacity:.55;cursor:not-allowed}
.aga-b.is-pri{background:linear-gradient(135deg,#6366f1,#4338ca);border-color:transparent;color:#fff;box-shadow:0 6px 16px -8px rgba(67,56,202,.9)}
.aga-b.is-pri:hover{filter:brightness(1.08);color:#fff}
.aga-b.is-ok{background:#059669;border-color:#059669;color:#fff}
.aga-b.is-glass{background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.28);color:#fff}
.aga-b.is-glass:hover{background:rgba(255,255,255,.24);color:#fff}
.aga-b.is-sm{height:32px;padding:0 11px;font-size:.78rem;border-radius:9px}
.aga-card{background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:16px 18px;box-shadow:0 2px 10px rgba(15,23,42,.05)}
.aga-card-h{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.aga-card-h h4{font-size:1rem;font-weight:800;margin:0;color:#0f172a;display:flex;align-items:center;gap:8px}
.aga-card-h h4 i{color:#4f46e5}
.aga-card-h small{display:block;color:#64748b;font-size:.8rem;margin-top:2px}
.aga-tiempos{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.aga-tiempo{display:inline-flex;align-items:center;gap:8px;padding:7px 12px;border-radius:12px;background:#f5f3ff;border:1px solid #ede9fe;color:#3730a3;font-size:.8rem}
.aga-tiempo i{color:#6366f1}
.aga-tiempo small{color:#6366f1;opacity:.85}
.aga-buscar{position:relative}
.aga-buscar input{width:100%;height:42px;border-radius:12px;border:1px solid #d6dbe4;padding:0 14px 0 38px;font-size:.9rem;background:#fff}
.aga-buscar input:focus{outline:0;border-color:#6366f1;box-shadow:0 0 0 .2rem rgba(99,102,241,.16)}
.aga-buscar > i{position:absolute;left:14px;top:50%;transform:translateY(-50%);color:#94a3b8}
.aga-sug{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:30;background:#fff;border:1px solid #e3e8ef;border-radius:14px;
  box-shadow:0 18px 40px -14px rgba(15,23,42,.3);max-height:290px;overflow:auto;padding:6px}
.aga-sug button{display:flex;align-items:center;gap:10px;width:100%;border:0;background:none;padding:8px 10px;border-radius:10px;text-align:left}
.aga-sug button:hover,.aga-sug button:focus{background:#f5f3ff;outline:0}
.aga-sug .aga-vacio{padding:12px;color:#64748b;font-size:.85rem}
.aga-lista{display:flex;flex-direction:column;gap:8px;margin-top:12px}
.aga-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 12px;border:1px solid #eef0f4;border-radius:14px;background:#fbfcfe}
.aga-row:hover{border-color:#e0e7ff;background:#fff}
.aga-av{width:38px;height:38px;border-radius:12px;display:inline-grid;place-items:center;flex:none;color:#fff;font-weight:800;font-size:.82rem;
  background:linear-gradient(135deg,var(--c),color-mix(in srgb,var(--c) 70%,#000))}
.aga-who{flex:1 1 200px;min-width:0}
.aga-who b{display:block;font-size:.9rem;color:#0f172a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aga-who small{display:block;color:#64748b;font-size:.76rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aga-dev{display:inline-flex;align-items:center;gap:5px;font-size:.72rem;font-weight:700;padding:2px 9px;border-radius:999px;margin-top:4px}
.aga-dev.ok{background:#dcfce7;color:#166534}
.aga-dev.no{background:#fef3c7;color:#92400e}
.aga-chips{display:flex;flex-wrap:wrap;gap:6px}
.aga-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border-radius:999px;border:1px solid #d6dbe4;background:#fff;
  color:#64748b;font-size:.76rem;font-weight:700;cursor:pointer;transition:all .15s}
.aga-chip[aria-pressed="true"]{background:#eef2ff;border-color:#a5b4fc;color:#3730a3}
.aga-chip[aria-pressed="true"] i{color:#4f46e5}
.aga-chip:hover{border-color:#a5b4fc}
.aga-antes{padding-right:4px}
.aga-antes-x{border:0;background:transparent;color:#6366f1;width:20px;height:20px;border-radius:50%;display:inline-grid;place-items:center;font-size:.7rem}
.aga-antes-x:hover{background:#e0e7ff;color:#b91c1c}
.aga-antes-add{height:30px;border-radius:999px;border:1px dashed #a5b4fc;background:#fff;color:#3730a3;font-size:.78rem;font-weight:600;padding:0 10px}
.aga-otro{display:inline-flex;align-items:center;gap:6px}
.aga-otro[hidden]{display:none}
.aga-otro input{width:64px;height:30px;border:1px solid #d6dbe4;border-radius:8px;padding:0 6px}
.aga-otro select{height:30px;border:1px solid #d6dbe4;border-radius:8px}
.aga-x{width:32px;height:32px;border-radius:9px;border:1px solid transparent;background:none;color:#94a3b8}
.aga-x:hover{background:#fef2f2;color:#dc2626;border-color:#fecaca}
.aga-nada{text-align:center;padding:22px 10px;color:#64748b;font-size:.88rem;border:1px dashed #d6dbe4;border-radius:14px}
.aga-nada i{display:block;font-size:1.6rem;color:#c7d2fe;margin-bottom:6px}
.aga-hist{display:flex;flex-direction:column;gap:6px}
.aga-h{display:grid;grid-template-columns:86px 1fr auto;gap:10px;align-items:center;padding:8px 10px;border-radius:12px;border:1px solid #f1f3f7}
.aga-h:nth-child(odd){background:#fafbfd}
.aga-h-t{font-size:.74rem;color:#64748b;line-height:1.2}
.aga-h-t b{display:block;color:#0f172a;font-size:.8rem}
.aga-h-m{min-width:0;font-size:.82rem;color:#0f172a}
.aga-h-m small{display:block;color:#64748b;font-size:.74rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aga-est{font-size:.72rem;font-weight:800;padding:3px 10px;border-radius:999px;white-space:nowrap}
.aga-est.enviada{background:#dcfce7;color:#166534}
.aga-est.sin_dispositivo{background:#fef3c7;color:#92400e}
.aga-est.fallida{background:#fee2e2;color:#991b1b}
.aga-est.pendiente,.aga-est.enviando{background:#e0e7ff;color:#3730a3}
.aga-aviso{display:flex;gap:12px;align-items:flex-start;padding:14px 16px;border-radius:14px;background:#fffbeb;border:1px solid #fde68a;color:#78350f;font-size:.85rem}
.aga-aviso > i{font-size:1.1rem;margin-top:2px;color:#d97706}
.aga-aviso ol{margin:6px 0 0;padding-left:18px}
.aga-aviso code{background:#fef3c7;color:#92400e;padding:1px 5px;border-radius:5px}
.aga-aviso.is-ok{background:#f0fdf4;border-color:#bbf7d0;color:#14532d}
.aga-aviso.is-ok > i{color:#16a34a}
.aga-aviso.is-err{background:#fef2f2;border-color:#fecaca;color:#7f1d1d}
.aga-aviso.is-err > i{color:#dc2626}
.aga-aviso.is-info{background:#eef2ff;border-color:#c7d2fe;color:#312e81}
.aga-aviso.is-info > i{color:#4f46e5}
/* Vista previa: así se ve en el teléfono */
.aga-tel{background:linear-gradient(160deg,#1e293b,#0f172a);border-radius:26px;padding:16px 12px 14px;box-shadow:inset 0 0 0 2px rgba(255,255,255,.06),0 18px 40px -20px rgba(15,23,42,.8)}
.aga-tel-hora{color:#e2e8f0;text-align:center;font-weight:300;font-size:1.9rem;letter-spacing:.02em;line-height:1}
.aga-tel-fecha{color:#94a3b8;text-align:center;font-size:.72rem;margin:2px 0 12px}
.aga-noti{background:rgba(248,250,252,.97);border-radius:18px;overflow:hidden;box-shadow:0 8px 24px -10px rgba(0,0,0,.6)}
.aga-noti-top{display:flex;align-items:center;gap:6px;padding:10px 12px 0;font-size:.7rem;color:#475569}
.aga-noti-top img{width:16px;height:16px;border-radius:4px}
.aga-noti-main{display:flex;gap:10px;padding:6px 12px 10px}
.aga-noti-txt{flex:1;min-width:0}
.aga-noti-txt b{display:block;font-size:.86rem;color:#0f172a;line-height:1.25}
.aga-noti-txt p{margin:3px 0 0;font-size:.78rem;color:#334155;white-space:pre-line;line-height:1.35}
.aga-noti-ico{width:44px;height:44px;border-radius:10px;flex:none}
.aga-noti-img{display:block;width:100%;aspect-ratio:2/1;object-fit:cover;background:#e2e8f0}
.aga-noti-acc{display:flex;gap:18px;padding:9px 14px;font-size:.78rem;font-weight:700;color:#4338ca;border-top:1px solid #e2e8f0}
/* Modal «Enviar alerta» */
.aga-env{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:16px}
@media (max-width:767.98px){.aga-env{grid-template-columns:1fr}}
.aga-lbl{display:block;font-size:.76rem;font-weight:800;color:#475569;text-transform:uppercase;letter-spacing:.05em;margin:0 0 6px}
.aga-sec + .aga-sec{margin-top:14px}
.aga-sel-acc{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.aga-pers{max-height:270px;overflow:auto;border:1px solid #e5e7eb;border-radius:12px;padding:4px}
.aga-p{display:flex;align-items:center;gap:10px;padding:7px 8px;border-radius:10px;cursor:pointer;margin:0}
.aga-p:hover{background:#f8fafc}
.aga-p input{width:18px;height:18px;accent-color:#4f46e5;flex:none}
.aga-p.is-off{opacity:.55;cursor:not-allowed}
.aga-p .aga-av{width:30px;height:30px;border-radius:9px;font-size:.7rem}
.aga-p .aga-who b{font-size:.84rem}
.aga-p .aga-dev{margin-top:0}
.aga-txt{width:100%;min-height:72px;border-radius:12px;border:1px solid #d6dbe4;padding:10px 12px;font-size:.88rem;resize:vertical}
.aga-txt:focus{outline:0;border-color:#6366f1;box-shadow:0 0 0 .2rem rgba(99,102,241,.16)}
.aga-cuenta{font-size:.74rem;color:#94a3b8;text-align:right}
.aga-pie{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:12px 18px;border-top:1px solid #eef0f4}
.aga-pie small{color:#64748b}
.aga-res{text-align:center;padding:24px 10px}
.aga-res .aga-res-ico{width:64px;height:64px;border-radius:20px;display:inline-grid;place-items:center;font-size:1.6rem;color:#fff;
  background:linear-gradient(135deg,#10b981,#059669);box-shadow:0 12px 26px -12px rgba(5,150,105,.9);margin-bottom:10px}
.aga-res.is-err .aga-res-ico{background:linear-gradient(135deg,#f87171,#dc2626)}
.aga-res h5{font-weight:800;margin:0 0 4px}
.aga-res p{color:#475569;margin:0 auto;max-width:420px;font-size:.88rem}
/* Modal «Notificaciones» (cada quien) */
.aga-mio{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start}
@media (max-width:767.98px){.aga-mio{grid-template-columns:1fr}}
.aga-estado{display:flex;align-items:center;gap:12px;padding:14px;border-radius:14px;border:1px solid #e5e7eb;margin-bottom:12px}
.aga-estado .aga-e-ico{width:44px;height:44px;border-radius:13px;display:inline-grid;place-items:center;font-size:1.1rem;flex:none}
.aga-estado b{display:block;font-size:.95rem;color:#0f172a}
.aga-estado small{color:#64748b;font-size:.8rem}
.aga-estado.is-on{background:#f0fdf4;border-color:#bbf7d0}.aga-estado.is-on .aga-e-ico{background:#16a34a;color:#fff}
.aga-estado.is-off{background:#f8fafc}.aga-estado.is-off .aga-e-ico{background:#e0e7ff;color:#4338ca}
.aga-estado.is-warn{background:#fffbeb;border-color:#fde68a}.aga-estado.is-warn .aga-e-ico{background:#f59e0b;color:#fff}
.aga-pasos{margin:0;padding-left:20px;font-size:.86rem;color:#334155}
.aga-pasos li{margin:4px 0}
.aga-acc{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
#ag-btn-notif{position:relative}
#ag-btn-notif .aga-punto{position:absolute;top:6px;right:7px;width:8px;height:8px;border-radius:50%;background:#94a3b8;box-shadow:0 0 0 2px #fff}
#ag-btn-notif.is-on .aga-punto{background:#22c55e}
#ag-btn-notif.is-on i{color:#16a34a}
body.dark-mode .aga-card,body.dark-mode .aga-sug{background:#1e293b;border-color:#334155}
body.dark-mode .aga-card-h h4,body.dark-mode .aga-who b,body.dark-mode .aga-h-m,body.dark-mode .aga-h-t b,body.dark-mode .aga-estado b{color:#e2e8f0}
body.dark-mode .aga-row,body.dark-mode .aga-h:nth-child(odd){background:#0f172a;border-color:#334155}
body.dark-mode .aga-buscar input,body.dark-mode .aga-txt,body.dark-mode .aga-chip,body.dark-mode .aga-b:not(.is-pri):not(.is-glass):not(.is-ok){background:#0f172a;border-color:#475569;color:#e2e8f0}
body.dark-mode .aga-p:hover,body.dark-mode .aga-sug button:hover{background:#334155}
`;
        document.head.appendChild(s);
    }

    /* ── Botón «Notificaciones» del encabezado de la Agenda ─────────── */
    async function pintarBoton() {
        const b = $('ag-btn-notif');
        if (!b || !window.AifaPush) return;
        const e = await window.AifaPush.estado().catch(() => 'inactivo');
        b.classList.toggle('is-on', e === 'activo');
        b.title = e === 'activo' ? 'Las notificaciones están activas en este teléfono' : 'Recibir los avisos de comités en este teléfono';
    }

    /** Pestaña «Alertas» y botones sólo para administradores. */
    function accesos() {
        const li = $('ag-li-alertas');
        if (li) li.style.display = esAdmin() ? '' : 'none';
        pintarBoton();
    }

    /* ── Vista previa: un teléfono con el aviso ─────────────────────── */
    function telefonoHTML(aviso, id) {
        const d = new Date();
        const hora = d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
        const fecha = d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
        const acc = ['Ver la sesión', aviso.sesion && aviso.sesion.etiqueta !== 'CANCELADA' ? 'A mi calendario' : ''].filter(Boolean);
        return `<div class="aga-tel" id="${id}">
            <div class="aga-tel-hora">${esc(hora)}</div><div class="aga-tel-fecha">${esc(fecha)}</div>
            <div class="aga-noti">
                <div class="aga-noti-top"><img src="images/icons/aifa-app-icon-192.png" alt=""><span>AIFA Operaciones · ahora</span></div>
                <div class="aga-noti-main">
                    <div class="aga-noti-txt"><b data-v="titulo">${esc(aviso.titulo)}</b><p data-v="cuerpo">${esc(aviso.cuerpo)}</p></div>
                    <img class="aga-noti-ico" data-v="icono" alt="">
                </div>
                <img class="aga-noti-img" data-v="imagen" alt="">
                <div class="aga-noti-acc">${acc.map(a => `<span>${esc(a)}</span>`).join('')}</div>
            </div></div>`;
    }
    async function pintarArte(cont, aviso) {
        if (!cont || !window.AifaNotifArte) return;
        cont.querySelector('[data-v="titulo"]').textContent = aviso.titulo;
        cont.querySelector('[data-v="cuerpo"]').textContent = aviso.cuerpo;
        try { cont.querySelector('[data-v="icono"]').src = await window.AifaNotifArte.icono(aviso.sesion, 96); } catch (_) { }
        try { cont.querySelector('[data-v="imagen"]').src = await window.AifaNotifArte.portada(aviso, 720); } catch (_) { }
    }
    /** Un aviso de ejemplo: la próxima sesión, o uno de muestra. */
    function avisoEjemplo() {
        const hoy = ahoraLocal().fecha;
        const prox = (typeof _ag !== 'undefined' && _ag.reuniones || [])
            .filter(r => r.estatus === 'Programada' && r.fecha_sesion >= hoy)
            .sort((a, b) => (a.fecha_sesion + (a.hora_inicio || '')).localeCompare(b.fecha_sesion + (b.hora_inicio || '')))[0];
        if (prox) return armarAviso(filaDe(prox, { tipo: 'dia_antes' }));
        const man = new Date(Date.now() + 86400000);
        const p = n => String(n).padStart(2, '0');
        return armarAviso({
            tipo: 'dia_antes', comite_siglas: 'COYH', comite_nombre: 'Comité de Operación y Horarios', area: 'DO',
            numero_sesion: '12ª Sesión', fecha_sesion: `${man.getFullYear()}-${p(man.getMonth() + 1)}-${p(man.getDate())}`,
            hora_inicio: '11:00', lugar: 'Sala de Juntas AIFA', modalidad: 'Presencial', estatus: 'Programada',
        });
    }

    /* ── «Notificaciones» (cada quien, en su teléfono) ──────────────── */
    async function abrirMio() {
        css();
        if (typeof _agPintarModal !== 'function') return;
        const aviso = avisoEjemplo();
        _agPintarModal(_agCabecera(null, '', '<i class="fas fa-bell me-2" style="color:#4f46e5"></i>Notificaciones en tu teléfono',
            'Te llegan los avisos de los comités aunque la app esté cerrada, como en cualquier app.') +
            `<div class="ag2-m-body"><div class="aga-mio">
                <div>${telefonoHTML(aviso, 'aga-mio-tel')}</div>
                <div id="aga-mio-estado"><div class="text-muted small"><i class="fas fa-spinner fa-spin me-2"></i>Revisando este teléfono…</div></div>
            </div></div>`, 'modal-lg');
        pintarArte($('aga-mio-tel'), aviso);
        pintarMio();
    }

    async function pintarMio(msg) {
        const box = $('aga-mio-estado');
        if (!box || !window.AifaPush) return;
        const e = await window.AifaPush.estado().catch(() => 'inactivo');
        const disp = window.AifaPush.nombreDispositivo();
        let html = '';
        if (e === 'activo') {
            html = `<div class="aga-estado is-on"><span class="aga-e-ico"><i class="fas fa-bell"></i></span><div><b>Activas en este teléfono</b><small>${esc(disp)}</small></div></div>
                <div class="aga-acc"><button type="button" class="aga-b is-pri" onclick="agNotifProbar(this)"><i class="fas fa-paper-plane"></i>Enviarme una prueba</button>
                <button type="button" class="aga-b" onclick="agNotifDesactivar(this)"><i class="fas fa-bell-slash"></i>Desactivar aquí</button></div>`;
        } else if (e === 'ios_instalar') {
            html = `<div class="aga-estado is-warn"><span class="aga-e-ico"><i class="fab fa-apple"></i></span><div><b>En iPhone, primero agrega la app a tu inicio</b><small>Apple sólo deja recibir avisos así (iOS 16.4 o más nuevo).</small></div></div>
                <ol class="aga-pasos"><li>Abre esta página en <b>Safari</b>.</li><li>Toca <b>Compartir</b> <i class="fas fa-arrow-up-from-bracket"></i>.</li>
                <li>Elige <b>«Agregar a inicio»</b>.</li><li>Abre la app desde el nuevo ícono, entra a la Agenda y toca <b>Notificaciones → Activar</b>.</li></ol>`;
        } else if (e === 'bloqueado') {
            html = `<div class="aga-estado is-warn"><span class="aga-e-ico"><i class="fas fa-ban"></i></span><div><b>El navegador las tiene bloqueadas</b><small>Hay que permitirlas una vez.</small></div></div>
                <ol class="aga-pasos"><li>Toca el <b>candado</b> <i class="fas fa-lock"></i> junto a la dirección de la página.</li>
                <li>En <b>Permisos → Notificaciones</b> elige <b>Permitir</b>.</li><li>Vuelve aquí y toca <b>Activar</b>.</li></ol>
                <div class="aga-acc"><button type="button" class="aga-b is-pri" onclick="agNotifActivar(this)"><i class="fas fa-bell"></i>Activar</button></div>`;
        } else if (e === 'sin_soporte') {
            html = `<div class="aga-estado is-warn"><span class="aga-e-ico"><i class="fas fa-triangle-exclamation"></i></span><div><b>Este navegador no permite avisos</b><small>Usa Chrome, Edge o Samsung Internet actualizados (o Safari en iPhone con la app en el inicio).</small></div></div>`;
        } else if (e === 'local') {
            html = `<div class="aga-estado is-warn"><span class="aga-e-ico"><i class="fas fa-laptop-code"></i></span><div><b>Sólo en la app publicada</b><small>En una copia local no se pueden activar.</small></div></div>`;
        } else {
            html = `<div class="aga-estado is-off"><span class="aga-e-ico"><i class="far fa-bell"></i></span><div><b>Aún no están activas aquí</b><small>Actívalas en cada teléfono o computadora donde quieras recibirlas.</small></div></div>
                <div class="aga-acc"><button type="button" class="aga-b is-pri" onclick="agNotifActivar(this)"><i class="fas fa-bell"></i>Activar notificaciones</button></div>`;
        }
        html += msg || '';
        html += await misAutomaticos();
        if (esAdmin()) html += `<div class="aga-aviso is-info mt-3"><i class="fas fa-user-gear"></i><div>Como administrador eliges <b>a quién</b> le llegan los avisos automáticos y puedes mandar alertas.
            <div class="aga-acc"><button type="button" class="aga-b is-sm" onclick="_agCerrarModal(()=>agAlertasIr())"><i class="fas fa-sliders"></i>Elegir a quién avisar</button></div></div></div>`;
        box.innerHTML = html;
        pintarBoton();
    }

    async function misAutomaticos() {
        try {
            const c = await cliente();
            const { data: u } = await c.auth.getUser();
            if (!u || !u.user) return '';
            const { data, error } = await c.from('agenda_alertas_destinatarios').select('*').eq('user_id', u.user.id).maybeSingle();
            if (error) return '';
            if (!data || !data.activo) return `<p class="text-muted small mt-3 mb-0"><i class="fas fa-circle-info me-1"></i>Un administrador decide quién recibe los avisos automáticos de las sesiones. Las alertas que te manden también te llegarán aquí.</p>`;
            st.mio = data;
            const comites = data.comites && data.comites.length ? `${data.comites.length} ${data.comites.length === 1 ? 'comité' : 'comités'}` : 'todos los comités';
            return `<div class="aga-aviso is-ok mt-3"><i class="fas fa-calendar-check"></i><div style="flex:1;min-width:0">Recibes avisos automáticos de <b>${esc(comites)}</b>.
                <div class="mt-2 small"><b>¿Cuándo te avisamos?</b> Elige los que quieras; se guarda solo.</div>
                <div class="mt-1">${tiemposHTML(data, 'yo')}</div></div></div>`;
        } catch (_) { return ''; }
    }

    const MOTIVO = {
        bloqueado: 'El navegador tiene bloqueadas las notificaciones. Permítelas desde el candado junto a la dirección.',
        sin_permiso: 'No se dio el permiso. Vuelve a tocar «Activar» y elige «Permitir».',
        ios_instalar: 'En iPhone primero agrega la app a tu pantalla de inicio.',
        sin_soporte: 'Este navegador no permite notificaciones.',
        local: 'Sólo funcionan en la app publicada.',
    };
    window.agNotifActivar = async function (btn) {
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>Activando…'; }
        const r = await window.AifaPush.activar();
        if (r.ok) {
            await pintarMio(`<div class="aga-aviso is-ok mt-3"><i class="fas fa-circle-check"></i><div><b>¡Listo!</b> Te mandamos una prueba para que veas cómo llegan.</div></div>`);
            window.AifaPush.probar().then(p => { if (!p.ok) toast('La prueba no salió: ' + p.error, '#b45309'); });
        } else {
            await pintarMio(`<div class="aga-aviso is-err mt-3"><i class="fas fa-circle-xmark"></i><div>${esc(r.error || MOTIVO[r.motivo] || 'No se pudo activar.')}</div></div>`);
        }
    };
    window.agNotifDesactivar = async function (btn) {
        if (btn) btn.disabled = true;
        await window.AifaPush.desactivar();
        await pintarMio(`<div class="aga-aviso is-info mt-3"><i class="fas fa-bell-slash"></i><div>Ya no te llegarán avisos en este teléfono.</div></div>`);
    };
    window.agNotifProbar = async function (btn) {
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>Enviando…'; }
        const r = await window.AifaPush.probar();
        await pintarMio(r.ok
            ? `<div class="aga-aviso is-ok mt-3"><i class="fas fa-paper-plane"></i><div>Prueba enviada. Debe llegarte en unos segundos.</div></div>`
            : `<div class="aga-aviso is-err mt-3"><i class="fas fa-circle-xmark"></i><div>${esc(r.error)}</div></div>`);
    };

    /* ── Datos para el administrador ────────────────────────────────── */
    async function cargarPersonas(forzar) {
        if (st.personas && !forzar) return st.personas;
        const c = await cliente();
        const { data, error } = await c.rpc('agenda_alertas_personas');
        if (error) {
            if (faltaFuncion(error)) st.faltaSql = true;
            throw error;
        }
        st.faltaSql = false;
        st.personas = data || [];
        return st.personas;
    }
    async function cargarHistorial() {
        const c = await cliente();
        const { data, error } = await c.rpc('agenda_alertas_historial', { p_limite: 60 });
        if (error) { if (faltaFuncion(error)) st.faltaSql = true; return []; }
        st.historial = data || [];
        return st.historial;
    }

    function avisoInstalacion() {
        return `<div class="aga-aviso"><i class="fas fa-screwdriver-wrench"></i><div><b>Falta dejar listo Supabase (una sola vez)</b>
            <ol><li>Publicar la función <code>agenda-alertas</code> (Edge Functions) y ponerle sus secretos <code>VAPID_PUBLIC_KEY</code>, <code>VAPID_PRIVATE_KEY</code> y <code>VAPID_SUBJECT</code>.</li>
            <li>Correr <code>db/agenda_alertas_push.sql</code> en el SQL Editor.</li></ol>
            Después de eso esta pestaña ya muestra a las personas.</div></div>`;
    }

    /* ── Pestaña «Alertas» ──────────────────────────────────────────── */
    async function cargarPestana() {
        css();
        const pane = $('ag-pane-alertas');
        if (!pane) return;
        if (!esAdmin()) { pane.innerHTML = '<div class="aga-nada"><i class="fas fa-lock"></i>Sólo los administradores eligen a quién avisar.</div>'; return; }
        pane.innerHTML = `<div class="aga">${heroHTML(null)}<div class="aga-card"><div class="text-muted small"><i class="fas fa-spinner fa-spin me-2"></i>Cargando…</div></div></div>`;
        try { await cargarPersonas(true); } catch (_) { /* se muestra abajo */ }
        await cargarHistorial();
        pintarPestana();
    }

    function heroHTML(p) {
        const conTel = p ? p.filter(x => x.dispositivos > 0).length : '—';
        const auto = p ? p.filter(x => x.automatico && x.activo).length : '—';
        return `<div class="aga-hero">
            <h3><span class="aga-campana"><i class="fas fa-bell"></i></span>Alertas al teléfono</h3>
            <p>Avisa de las sesiones de los comités con una notificación en el teléfono, como cualquier app. El sistema avisa solo a quien elijas aquí, y tú puedes mandar una alerta cuando quieras.</p>
            <div class="aga-stats">
                <div class="aga-stat"><b>${conTel}</b><span>con teléfono activo</span></div>
                <div class="aga-stat"><b>${auto}</b><span>reciben avisos automáticos</span></div>
            </div>
            <div class="aga-hero-acc">
                <button type="button" class="aga-b is-glass" style="background:#fff;color:#3730a3" onclick="agAlertaEnviar()"><i class="fas fa-paper-plane"></i>Enviar una alerta ahora</button>
                <button type="button" class="aga-b is-glass" onclick="agNotifAbrir()"><i class="fas fa-mobile-screen"></i>Mi teléfono</button>
            </div></div>`;
    }

    function pintarPestana() {
        const pane = $('ag-pane-alertas');
        if (!pane) return;
        if (st.faltaSql || !st.personas) { pane.innerHTML = `<div class="aga">${heroHTML(null)}${avisoInstalacion()}</div>`; return; }
        const p = st.personas;
        const dest = p.filter(x => x.automatico);
        pane.innerHTML = `<div class="aga">${heroHTML(p)}
            <div class="aga-card">
                <div class="aga-card-h"><div><h4><i class="fas fa-robot"></i>Avisos automáticos</h4>
                    <small>A estas personas el sistema les avisa solo de las sesiones programadas. Elige de qué comités y cuándo.</small></div></div>
                <div class="aga-tiempos">${TIEMPOS.map(t => `<span class="aga-tiempo"><i class="fas ${t[3]}"></i><b>${t[1]}</b><small>${t[2]}</small></span>`).join('')}
                    <span class="aga-tiempo"><i class="fas fa-stopwatch"></i><b>Antes de cada sesión</b><small>el tiempo que elijas: 15 min, 1 h, 1 día… (hasta ${MAX_AVISOS})</small></span></div>
                <div class="aga-buscar"><i class="fas fa-user-plus"></i>
                    <input type="search" id="aga-q" placeholder="Agregar persona: escribe su nombre o correo…" autocomplete="off"
                        oninput="agAlertasSugerir(this.value)" onfocus="agAlertasSugerir(this.value)">
                    <div class="aga-sug" id="aga-sug" hidden></div></div>
                <div class="aga-lista" id="aga-dest">${dest.length ? dest.map(filaDestino).join('') :
                    '<div class="aga-nada"><i class="fas fa-user-clock"></i>Todavía no hay nadie. Agrega a quien deba recibir los avisos de las sesiones.</div>'}</div>
            </div>
            <div class="aga-card">
                <div class="aga-card-h"><div><h4><i class="fas fa-clock-rotate-left"></i>Lo que se ha enviado</h4><small>Los últimos avisos, automáticos y a mano.</small></div>
                    <button type="button" class="aga-b is-sm" onclick="agAlertasHistorial()"><i class="fas fa-rotate"></i>Actualizar</button></div>
                <div class="aga-hist" id="aga-hist">${historialHTML()}</div>
            </div></div>`;
    }

    function devHTML(x) {
        return x.dispositivos > 0
            ? `<span class="aga-dev ok"><i class="fas fa-mobile-screen"></i>${x.dispositivos === 1 ? 'Teléfono activo' : `${x.dispositivos} dispositivos`}</span>`
            : `<span class="aga-dev no" title="Le llegarán cuando active las notificaciones en su teléfono (Agenda → Notificaciones)"><i class="fas fa-triangle-exclamation"></i>Aún no activa su teléfono</span>`;
    }

    function comitesTxt(x) {
        if (!x.comites || !x.comites.length) return 'Todos los comités';
        const nombres = x.comites.map(id => (typeof _agComite === 'function' ? _agComite(id) : {})).map(c => c.acronimo || c.nombre).filter(Boolean);
        return nombres.length <= 2 ? nombres.join(', ') : `${x.comites.length} comités`;
    }

    function filaDestino(x) {
        return `<div class="aga-row" data-uid="${esc(x.user_id)}">
            <span class="aga-av" style="--c:${colorDe(x.email)}">${esc(iniciales(x.nombre))}</span>
            <div class="aga-who"><b>${esc(x.nombre)}</b><small>${esc(x.email)}</small>${devHTML(x)}</div>
            ${tiemposHTML(x, x.user_id)}
            <button type="button" class="aga-b is-sm" onclick="agAlertasComites('${x.user_id}')" title="De qué comités le avisa"><i class="fas fa-users-rectangle"></i>${esc(comitesTxt(x))}</button>
            <button type="button" class="aga-x" onclick="agAlertasQuitar('${x.user_id}')" title="Ya no avisarle" aria-label="Quitar"><i class="fas fa-xmark"></i></button>
        </div>`;
    }

    function historialHTML() {
        const h = st.historial || [];
        if (!h.length) return '<div class="aga-nada"><i class="far fa-paper-plane"></i>Aún no se ha enviado nada.</div>';
        const EST = { enviada: 'Entregada', sin_dispositivo: 'Sin teléfono', fallida: 'No llegó', pendiente: 'En cola', enviando: 'Enviando' };
        return h.map(e => {
            const d = new Date(e.enviado_en || e.creado_en);
            const ses = [e.comite, e.fecha_sesion ? (typeof _agFechaCorta === 'function' ? _agFechaCorta(e.fecha_sesion) : e.fecha_sesion) : '', hhmm(e.hora_inicio)].filter(Boolean).join(' · ');
            const est = e.estado === 'enviada' && e.dispositivos > 1 ? `${EST.enviada} ${e.entregados}/${e.dispositivos}` : EST[e.estado] || e.estado;
            return `<div class="aga-h">
                <div class="aga-h-t"><b>${esc(d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }))}</b>${esc(d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }))}</div>
                <div class="aga-h-m">${esc(e.nombre)} <small>${esc(ses)} · ${esc(TIPO_TXT[e.tipo] || e.tipo)}${e.tipo === 'manual' && e.enviado_por ? ' por ' + esc(e.enviado_por) : ''}${e.mensaje ? ' · «' + esc(e.mensaje) + '»' : ''}</small></div>
                <span class="aga-est ${esc(e.estado)}" ${e.error ? `title="${esc(e.error)}"` : ''}>${esc(est)}</span></div>`;
        }).join('');
    }

    window.agAlertasHistorial = async function () {
        await cargarHistorial();
        const h = $('aga-hist');
        if (h) h.innerHTML = historialHTML();
    };

    window.agAlertasSugerir = function (q) {
        const box = $('aga-sug');
        if (!box || !st.personas) return;
        const n = norm(q).trim();
        const lista = st.personas.filter(x => !x.automatico && (!n || norm(x.nombre + ' ' + x.email).includes(n))).slice(0, 30);
        box.hidden = false;
        box.innerHTML = lista.length ? lista.map(x => `<button type="button" onclick="agAlertasAgregar('${x.user_id}')">
                <span class="aga-av" style="--c:${colorDe(x.email)};width:32px;height:32px;font-size:.72rem">${esc(iniciales(x.nombre))}</span>
                <span class="aga-who"><b>${esc(x.nombre)}</b><small>${esc(x.email)}</small></span>${devHTML(x)}</button>`).join('')
            : `<div class="aga-vacio">${n ? 'Nadie con ese nombre (o ya está en la lista).' : 'Ya están todos en la lista.'}</div>`;
    };
    document.addEventListener('click', ev => {
        const box = $('aga-sug');
        if (box && !box.hidden && !ev.target.closest('.aga-buscar')) box.hidden = true;
    });

    async function guardar(x) {
        const c = await cliente();
        const { error } = await c.rpc('agenda_alertas_guardar_destinatario', {
            p_user: x.user_id, p_activo: true, p_comites: x.comites && x.comites.length ? x.comites : null,
            p_dia_antes: !!x.dia_antes, p_mismo_dia: !!x.mismo_dia, p_hora_antes: avisosDe(x).includes(60),
            p_avisos: avisosDe(x),
        });
        if (error) { toast('No se guardó: ' + error.message, '#dc2626'); return false; }
        return true;
    }

    window.agAlertasAgregar = async function (uid) {
        const x = (st.personas || []).find(p => p.user_id === uid);
        if (!x) return;
        const nuevo = Object.assign({}, x, { automatico: true, activo: true, comites: null, dia_antes: true, mismo_dia: true, hora_antes: true, avisos_min: [60] });
        if (!(await guardar(nuevo))) return;
        Object.assign(x, nuevo);
        pintarPestana();
        toast(`${x.nombre} recibirá los avisos automáticos`, '#059669');
        if (!x.dispositivos) toast('Aún no activa su teléfono: le llegarán cuando lo active', '#b45309');
    };

    /** La persona (o «yo») cuyos tiempos se están cambiando. */
    const personaDe = quien => (quien === 'yo' ? st.mio : (st.personas || []).find(p => p.user_id === quien));
    async function guardarTiempos(quien, x) {
        if (quien !== 'yo') return guardar(x);
        const c = await cliente();
        const { error } = await c.rpc('agenda_alertas_mis_tiempos', { p_avisos: avisosDe(x), p_dia_antes: !!x.dia_antes, p_mismo_dia: !!x.mismo_dia });
        if (error) { toast('No se guardó: ' + error.message, '#dc2626'); return false; }
        return true;
    }
    function repintarTiempos(quien) {
        const x = personaDe(quien);
        const box = document.querySelector(`[data-tiempos="${quien}"]`);
        if (x && box) box.outerHTML = tiemposHTML(x, quien);
    }
    const sinMomentos = x => !x.dia_antes && !x.mismo_dia && !avisosDe(x).length;

    window.agAlertasTiempo = async function (quien, t) {
        const x = personaDe(quien);
        if (!x) return;
        const prev = x[t];
        x[t] = !prev;
        if (sinMomentos(x)) { x[t] = prev; toast(quien === 'yo' ? 'Deja al menos un momento para avisarte' : 'Deja al menos un momento para avisarle (o quítalo de la lista)', '#b45309'); return; }
        repintarTiempos(quien);
        if (!(await guardarTiempos(quien, x))) { x[t] = prev; repintarTiempos(quien); }
        else if (quien === 'yo') toast('Listo: así te avisaremos', '#059669');
    };

    /** Agrega o quita un «N minutos antes». */
    window.agAlertasAntes = async function (quien, accion, valor) {
        const x = personaDe(quien);
        if (!x || !valor) return;
        if (valor === 'otro') {
            const o = document.getElementById('aga-otro-' + quien);
            if (o) { o.hidden = false; document.getElementById('aga-otro-n-' + quien)?.focus(); }
            return;
        }
        const m = Math.round(Number(valor));
        const antes = avisosDe(x);
        let nuevos;
        if (accion === 'quitar') nuevos = antes.filter(v => v !== m);
        else {
            if (!(m >= 1 && m <= 10080)) { toast('Elige entre 1 minuto y 7 días antes', '#b45309'); return; }
            if (antes.includes(m)) return;
            if (antes.length >= MAX_AVISOS) { toast(`Como máximo ${MAX_AVISOS} avisos antes de cada sesión`, '#b45309'); return; }
            nuevos = antes.concat(m);
        }
        const prev = x.avisos_min;
        x.avisos_min = nuevos;
        if (sinMomentos(x)) { x.avisos_min = prev; toast(quien === 'yo' ? 'Deja al menos un momento para avisarte' : 'Deja al menos un momento para avisarle (o quítalo de la lista)', '#b45309'); return; }
        x.hora_antes = nuevos.includes(60);
        repintarTiempos(quien);
        if (!(await guardarTiempos(quien, x))) { x.avisos_min = prev; x.hora_antes = avisosDe(x).includes(60); repintarTiempos(quien); }
        else toast(accion === 'quitar' ? 'Aviso quitado' : `Listo: ${quien === 'yo' ? 'te avisaremos' : 'le avisaremos'} ${txtMin(m)} antes`, '#059669');
    };
    window.agAlertasOtroOk = function (quien) {
        const n = Number(document.getElementById('aga-otro-n-' + quien)?.value);
        const u = Number(document.getElementById('aga-otro-u-' + quien)?.value) || 1;
        if (!(n > 0)) { toast('Escribe cuánto tiempo antes', '#b45309'); return; }
        window.agAlertasAntes(quien, 'poner', n * u);
    };

    window.agAlertasQuitar = async function (uid) {
        const x = (st.personas || []).find(p => p.user_id === uid);
        if (!x || !confirm(`¿Dejar de avisarle a ${x.nombre}? Ya no recibirá los avisos automáticos (sí las alertas que le mandes).`)) return;
        const c = await cliente();
        const { error } = await c.rpc('agenda_alertas_quitar_destinatario', { p_user: uid });
        if (error) { toast('No se quitó: ' + error.message, '#dc2626'); return; }
        x.automatico = false; x.activo = false;
        pintarPestana();
    };

    /* De qué comités le avisa */
    window.agAlertasComites = function (uid) {
        const x = (st.personas || []).find(p => p.user_id === uid);
        if (!x || typeof _agPintarModal !== 'function') return;
        const comites = (typeof _ag !== 'undefined' ? _ag.comites : []).slice()
            .sort((a, b) => String(a.acronimo || a.nombre).localeCompare(String(b.acronimo || b.nombre), 'es'));
        const sel = new Set(x.comites || []);
        const todos = !sel.size;
        _agPintarModal(_agCabecera(null, '', `Comités de ${esc(x.nombre)}`, 'Le llegan avisos sólo de los que marques.') +
            `<div class="ag2-m-body">
                <label class="aga-p" style="font-weight:800"><input type="checkbox" id="aga-c-todos" ${todos ? 'checked' : ''}
                    onchange="document.querySelectorAll('.aga-c-uno').forEach(i=>{i.checked=false;i.disabled=this.checked})">Todos los comités</label>
                <div class="aga-pers mt-2">${comites.map(c => {
                    const ac = typeof _agColor === 'function' ? _agColor(c.area) : { border: '#64748b' };
                    return `<label class="aga-p"><input type="checkbox" class="aga-c-uno" value="${esc(c.id)}" ${sel.has(c.id) ? 'checked' : ''} ${todos ? 'disabled' : ''}>
                        <span class="aga-av" style="--c:${ac.border}">${esc(String(c.acronimo || c.nombre || '?').slice(0, 4))}</span>
                        <span class="aga-who"><b>${esc(c.acronimo || c.nombre)}</b><small>${esc(c.nombre || '')}</small></span></label>`;
                }).join('')}</div></div>
            <div class="aga-pie"><small>Los avisos salen sólo de sesiones programadas.</small>
                <button type="button" class="aga-b is-pri" onclick="agAlertasComitesGuardar('${uid}')"><i class="fas fa-check"></i>Guardar</button></div>`);
    };
    window.agAlertasComitesGuardar = async function (uid) {
        const x = (st.personas || []).find(p => p.user_id === uid);
        if (!x) return;
        const todos = $('aga-c-todos') && $('aga-c-todos').checked;
        const ids = todos ? null : [...document.querySelectorAll('.aga-c-uno:checked')].map(i => i.value);
        if (!todos && !ids.length) { toast('Marca al menos un comité, o «Todos»', '#b45309'); return; }
        const prev = x.comites;
        x.comites = ids;
        if (!(await guardar(x))) { x.comites = prev; return; }
        _agCerrarModal(() => pintarPestana());
    };

    /* ── «Enviar alerta» ─────────────────────────────────────────────── */
    function sesionesElegibles(incluir) {
        const hoy = ahoraLocal().fecha;
        const desde = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
        const lista = (typeof _ag !== 'undefined' ? _ag.reuniones : [])
            .filter(r => r.id === incluir || (r.fecha_sesion >= desde && r.estatus !== 'Celebrada'))
            .sort((a, b) => (a.fecha_sesion + (a.hora_inicio || '')).localeCompare(b.fecha_sesion + (b.hora_inicio || '')));
        return { lista: lista.slice(0, 200), hoy };
    }

    window.agAlertaEnviar = async function (reunionId) {
        css();
        if (!esAdmin()) { toast('Sólo un administrador puede enviar alertas', '#b45309'); return; }
        if (typeof _agEnsureData === 'function') await _agEnsureData();
        const { lista } = sesionesElegibles(reunionId);
        const r = lista.find(x => x.id === reunionId) || lista.find(x => x.fecha_sesion >= ahoraLocal().fecha) || lista[0];
        if (!r) { toast('No hay sesiones próximas a las que avisar', '#b45309'); return; }
        st.envio = { reunion: r.id, sel: new Set(), mensaje: '', q: '' };
        const etiqueta = x => {
            const c = _agComite(x.comite_id);
            return `${_agEtiqueta(c)} — ${typeof _agFechaCorta === 'function' ? _agFechaCorta(x.fecha_sesion) : x.fecha_sesion}${x.hora_inicio ? ' ' + _agHora(x.hora_inicio) + ' h' : ''}${x.estatus === 'Cancelada' ? ' (cancelada)' : ''} · ${_agAreaDe(x)}`;
        };
        _agPintarModal(_agCabecera(null, '', '<i class="fas fa-paper-plane me-2" style="color:#4f46e5"></i>Enviar una alerta', 'Les llega al teléfono como notificación, aunque tengan la app cerrada.') +
            `<div class="ag2-m-body"><div class="aga-env">
                <div>
                    <div class="aga-sec"><label class="aga-lbl" for="aga-e-ses">Sesión</label>
                        <select id="aga-e-ses" class="form-select" onchange="agAlertaCambio()">${lista.map(x =>
                            `<option value="${esc(x.id)}" ${x.id === r.id ? 'selected' : ''}>${esc(etiqueta(x))}</option>`).join('')}</select></div>
                    <div class="aga-sec"><label class="aga-lbl" for="aga-e-q">¿A quién?</label>
                        <div class="aga-buscar"><i class="fas fa-magnifying-glass"></i><input type="search" id="aga-e-q" placeholder="Buscar persona…" autocomplete="off" oninput="agAlertaFiltrar(this.value)"></div>
                        <div class="aga-sel-acc">
                            <button type="button" class="aga-chip" onclick="agAlertaMarcar('auto')"><i class="fas fa-robot"></i>Quienes reciben avisos</button>
                            <button type="button" class="aga-chip" onclick="agAlertaMarcar('todos')"><i class="fas fa-mobile-screen"></i>Todos con teléfono</button>
                            <button type="button" class="aga-chip" onclick="agAlertaMarcar('nadie')"><i class="fas fa-eraser"></i>Ninguno</button></div>
                        <div class="aga-pers" id="aga-e-pers"><div class="text-muted small p-2"><i class="fas fa-spinner fa-spin me-2"></i>Cargando personas…</div></div></div>
                    <div class="aga-sec"><label class="aga-lbl" for="aga-e-msg">Mensaje (opcional)</label>
                        <textarea id="aga-e-msg" class="aga-txt" maxlength="180" placeholder="Ej. Favor de traer la presentación del punto 3." oninput="agAlertaCambio()"></textarea>
                        <div class="aga-cuenta" id="aga-e-cuenta">0 / 180</div></div>
                </div>
                <div><label class="aga-lbl">Así le llega</label><div id="aga-e-vista"></div></div>
            </div></div>
            <div class="aga-pie"><small id="aga-e-resumen">Elige a quién.</small>
                <button type="button" class="aga-b is-pri" id="aga-e-btn" onclick="agAlertaMandar()" disabled><i class="fas fa-paper-plane"></i>Enviar alerta</button></div>`,
            'modal-xl');
        const sel = $('aga-e-ses');
        if (sel && window.ComboBonito && typeof window.ComboBonito.mejorar === 'function') window.ComboBonito.mejorar(sel);
        agAlertaCambio();
        try { await cargarPersonas(true); } catch (e) {
            const box = $('aga-e-pers');
            if (box) box.innerHTML = st.faltaSql ? avisoInstalacion() : `<div class="aga-aviso is-err"><i class="fas fa-circle-xmark"></i><div>${esc(e.message || e)}</div></div>`;
            return;
        }
        pintarPersonasEnvio();
    };

    function pintarPersonasEnvio() {
        const box = $('aga-e-pers');
        if (!box || !st.envio || !st.personas) return;
        const n = norm(st.envio.q).trim();
        const lista = st.personas.filter(x => !n || norm(x.nombre + ' ' + x.email).includes(n))
            .sort((a, b) => (b.dispositivos > 0) - (a.dispositivos > 0) || String(a.nombre).localeCompare(String(b.nombre), 'es'));
        box.innerHTML = lista.length ? lista.map(x => {
            const off = !(x.dispositivos > 0);
            return `<label class="aga-p${off ? ' is-off' : ''}" ${off ? 'title="Aún no activa las notificaciones en su teléfono"' : ''}>
                <input type="checkbox" value="${esc(x.user_id)}" ${st.envio.sel.has(x.user_id) ? 'checked' : ''} ${off ? 'disabled' : ''} onchange="agAlertaToggle(this)">
                <span class="aga-av" style="--c:${colorDe(x.email)}">${esc(iniciales(x.nombre))}</span>
                <span class="aga-who"><b>${esc(x.nombre)}</b><small>${esc(x.email)}</small></span>${off ? devHTML(x) : ''}</label>`;
        }).join('') : '<div class="aga-vacio p-2 text-muted small">Nadie con ese nombre.</div>';
        resumenEnvio();
    }
    window.agAlertaFiltrar = q => { if (st.envio) { st.envio.q = q; pintarPersonasEnvio(); } };
    window.agAlertaToggle = inp => {
        if (!st.envio) return;
        if (inp.checked) st.envio.sel.add(inp.value); else st.envio.sel.delete(inp.value);
        resumenEnvio();
    };
    window.agAlertaMarcar = modo => {
        if (!st.envio || !st.personas) return;
        st.envio.sel = new Set(modo === 'nadie' ? [] : st.personas
            .filter(x => x.dispositivos > 0 && (modo === 'todos' || (x.automatico && x.activo)))
            .map(x => x.user_id));
        pintarPersonasEnvio();
    };
    function resumenEnvio() {
        const n = st.envio ? st.envio.sel.size : 0;
        const r = $('aga-e-resumen'), b = $('aga-e-btn');
        if (r) r.textContent = n ? `Se enviará a ${n} ${n === 1 ? 'persona' : 'personas'}.` : 'Elige a quién.';
        if (b) { b.disabled = !n; b.innerHTML = `<i class="fas fa-paper-plane"></i>${n ? `Enviar a ${n}` : 'Enviar alerta'}`; }
    }

    let _vistaT = null;
    window.agAlertaCambio = function () {
        if (!st.envio) return;
        const sel = $('aga-e-ses'), msg = $('aga-e-msg');
        if (sel) st.envio.reunion = sel.value;
        if (msg) { st.envio.mensaje = msg.value; const cu = $('aga-e-cuenta'); if (cu) cu.textContent = `${msg.value.length} / 180`; }
        const r = _ag.reuniones.find(x => x.id === st.envio.reunion);
        const box = $('aga-e-vista');
        if (!r || !box) return;
        const aviso = armarAviso(filaDe(r, { mensaje: st.envio.mensaje.trim() || null, enviado_por: miNombre() || null }));
        const tel = $('aga-e-tel');
        if (!tel) box.innerHTML = telefonoHTML(aviso, 'aga-e-tel');
        else {
            // El texto cambia al instante; el arte, al dejar de escribir.
            tel.querySelector('[data-v="titulo"]').textContent = aviso.titulo;
            tel.querySelector('[data-v="cuerpo"]').textContent = aviso.cuerpo;
        }
        clearTimeout(_vistaT);
        _vistaT = setTimeout(() => pintarArte($('aga-e-tel'), aviso), 120);
    };

    window.agAlertaMandar = async function () {
        if (!st.envio || !st.envio.sel.size) return;
        const btn = $('aga-e-btn');
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>Enviando…'; }
        const c = await cliente();
        const { data, error } = await c.rpc('agenda_alertas_enviar', {
            p_reunion: st.envio.reunion, p_usuarios: [...st.envio.sel], p_mensaje: st.envio.mensaje.trim() || null,
        });
        if (error) { resultadoEnvio(false, error.message); return; }
        const d = await window.AifaPush.despachar();
        const ids = (data && data.ids) || [];
        let filas = [];
        try {
            const r = await c.from('agenda_alertas_envios').select('id, estado, entregados').in('id', ids);
            filas = r.data || [];
        } catch (_) { }
        const ok = filas.filter(f => f.estado === 'enviada').length;
        const sin = filas.filter(f => f.estado === 'sin_dispositivo').length;
        const mal = filas.filter(f => f.estado === 'fallida').length;
        if (!d.ok && !ok) { resultadoEnvio(false, d.error || 'No se pudo enviar.'); return; }
        resultadoEnvio(true, [
            ok ? `Llegó a <b>${ok}</b> ${ok === 1 ? 'persona' : 'personas'}.` : '',
            sin ? `${sin} sin teléfono activo.` : '',
            mal ? `A ${mal} no le llegó (quizá quitó el permiso).` : '',
        ].filter(Boolean).join(' ') || 'Quedó en camino.');
        cargarHistorial().then(() => { const h = $('aga-hist'); if (h) h.innerHTML = historialHTML(); });
    };

    function resultadoEnvio(ok, html) {
        _agPintarModal(_agCabecera(null, '', ok ? 'Alerta enviada' : 'No se envió', '') +
            `<div class="ag2-m-body"><div class="aga-res${ok ? '' : ' is-err'}">
                <span class="aga-res-ico"><i class="fas fa-${ok ? 'check' : 'xmark'}"></i></span>
                <h5>${ok ? '¡Listo!' : 'Algo falló'}</h5><p>${ok ? html : esc(html)}</p></div></div>
            <div class="aga-pie"><small></small><button type="button" class="aga-b" data-bs-dismiss="modal">Cerrar</button></div>`);
    }

    /* ── Al tocar un aviso: abrir la sesión ─────────────────────────── */
    function irAAgenda() {
        const link = document.querySelector('.menu-item[data-section="agenda"]');
        if (typeof showSection === 'function') showSection('agenda', link);
        else if (link) link.click();
        if (typeof window._navdeckEnterSection === 'function') window._navdeckEnterSection();
        else if (document.body.classList.contains('navdeck-mode')) document.body.classList.add('navdeck-active');
    }
    async function abrirSesion(id) {
        irAAgenda();
        if (typeof _agEnsureData === 'function') await _agEnsureData();
        if (id && typeof agAbrirSesion === 'function' && _ag.reuniones.some(r => r.id === id)) agAbrirSesion(id);
    }
    function conSesionLista(fn) {
        const lista = () => { const m = $('main-app'); return !!sessionStorage.getItem('user_role') && !!m && !m.classList.contains('hidden'); };
        if (lista()) { setTimeout(fn, 400); return; }
        let hecho = false;
        const ir = () => { if (hecho) return; hecho = true; setTimeout(fn, 900); };
        window.addEventListener('aifa:login', ir, { once: true });
        const t0 = Date.now();
        const iv = setInterval(() => { if (lista()) { clearInterval(iv); ir(); } else if (Date.now() - t0 > 60000) clearInterval(iv); }, 700);
    }
    function sesionDeURL(url) {
        try { return new URL(url, location.href).searchParams.get('ag_sesion'); } catch (_) { return null; }
    }

    // Abierta desde un aviso: ?ag_sesion=…#agenda
    (function desdeLaURL() {
        const id = sesionDeURL(location.href);
        if (!id) return;
        try {
            const u = new URL(location.href);
            u.searchParams.delete('ag_sesion');
            history.replaceState(null, '', u.pathname + u.search + u.hash);
        } catch (_) { }
        conSesionLista(() => abrirSesion(id));
    })();
    // La app ya estaba abierta: el service worker avisa.
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', ev => {
            const d = ev.data || {};
            if (d.tipo !== 'aifa-abrir') return;
            const id = d.sesion || sesionDeURL(d.url || '');
            conSesionLista(() => abrirSesion(id));
        });
    }

    /* ── Entradas ───────────────────────────────────────────────────── */
    window.agNotifAbrir = abrirMio;
    window.agAlertasCargar = cargarPestana;
    window.agAlertasAccesos = accesos;
    window.agAlertasIr = function () {
        const tab = $('ag-tab-alertas');
        if (tab && typeof bootstrap !== 'undefined') bootstrap.Tab.getOrCreateInstance(tab).show();
        cargarPestana();
    };
    window.AgAlertas = { armarAviso, filaDe, cuando, st };

    window.addEventListener('aifa:login', () => setTimeout(accesos, 600));
    window.addEventListener('aifa:push-cambio', pintarBoton);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', accesos);
    else accesos();
})();
