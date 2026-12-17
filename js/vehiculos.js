// ============================================================
// vehiculos.js — Catálogo de Vehículos Terrestres
// Coordinación de Auditoría · Dirección de Operación · AIFA
// ============================================================
(function () {
    'use strict';

    // ── Estado interno ────────────────────────────────────────
    const state = {
        all: [],          // todos los registros de la BD
        filtered: [],     // subset con filtros aplicados
        view: 'grid',     // 'grid' | 'list'
        foco: '',         // indicador elegido: 'poliza' | 'verif'
        loaded: false,
        loading: false,
        isAdmin: false,
        editingId: null,  // UUID del registro en edición
        uploadFile: null, // File object pendiente de subir (foto)
        resguardoFile: null, // File object pendiente de subir (PDF de resguardo)
        docs: [],         // vehiculo_documentos: verificación vehicular y cambio de neumáticos
        mants: [],        // vehiculo_mantenimientos: mantenimientos realizados (con PDF)
        docsError: null,  // texto si no se pudieron leer (p. ej. falta el SQL)
        docsVehId: null,  // vehículo y rubro abiertos en el historial
        docsTipo: null,
        previewRequest: null, // token de la última solicitud de vista previa (evita respuestas fuera de orden)
        mantVehiculoId: null, // vehículo activo al registrar un mantenimiento
        // Visor de PDF embebido (modal)
        viewerRequest: 0,
        viewerPdf: null,
        viewerVehId: null,
        viewerNombre: null,
        viewerPage: 1,
        viewerPages: null,
        viewerScale: 1,
        viewerFitMode: 'page',
        viewerRenderRequest: 0,
        viewerRenderTask: null,
        viewerResizeTimer: null,
        viewerSignedUrl: null
    };

    // Cache de miniaturas ya renderizadas: "id:storage_path" -> dataURL
    const resguardoPreviewCache = new Map();

    // ── Paleta de colores por tipo de vehículo ────────────────
    const TYPE_COLOR = {
        'Camioneta':      { bg: '#12304f', text: '#ffffff', icon: 'fa-truck-pickup' },
        'Camioneta Van':  { bg: '#1f5f99', text: '#ffffff', icon: 'fa-van-shuttle' },
        'Automóvil':      { bg: '#0f766e', text: '#ffffff', icon: 'fa-car' },
        'Motocicleta':    { bg: '#b9501a', text: '#ffffff', icon: 'fa-motorcycle' },
        'Camión':         { bg: '#5d7086', text: '#ffffff', icon: 'fa-truck' },
        'Autobús':        { bg: '#2b7a4b', text: '#ffffff', icon: 'fa-bus' },
        'Ambulancia':     { bg: '#b91c1c', text: '#ffffff', icon: 'fa-truck-medical' },
        'Montacargas':    { bg: '#a86f12', text: '#ffffff', icon: 'fa-dolly' },
        'default':        { bg: '#475569', text: '#ffffff', icon: 'fa-car' }
    };

    const FUEL_BADGE = {
        'Diesel':     { cls: 'bg-dark text-white',     icon: 'fa-oil-can' },
        'Gasolina':   { cls: 'bg-warning text-dark',   icon: 'fa-gas-pump' },
        'Eléctrico':  { cls: 'bg-success text-white',  icon: 'fa-bolt' },
        'Híbrido':    { cls: 'bg-info text-dark',      icon: 'fa-leaf' },
        'default':    { cls: 'bg-secondary text-white', icon: 'fa-gas-pump' }
    };

    // ── Helpers ───────────────────────────────────────────────
    function normalize(str) {
        return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    }

    function escapeHtml(str) {
        return String(str ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    function daysUntil(dateStr) {
        if (!dateStr) return null;
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        const exp = new Date(dateStr + 'T00:00:00');
        return Math.ceil((exp - now) / 86400000);
    }

    function formatDate(dateStr) {
        if (!dateStr) return '—';
        const d = new Date(dateStr + 'T00:00:00');
        return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
    }

    /** Pastilla suave: «ok» verde, «ojo» ámbar, «mal» rojo, «nada» gris. */
    function pill(tono, icon, txt, title) {
        return `<span class="veh-pill is-${tono}"${title ? ` title="${escapeHtml(title)}"` : ''}>${icon ? `<i class="fas ${icon}"></i>` : ''}${txt}</span>`;
    }

    /** «Vencida hace 3 d», «Vence hoy», «Vence en 17 d». */
    function plazoTxt(dias) {
        if (dias < 0) return dias === -1 ? 'Venció ayer' : `Vencida hace ${-dias} d`;
        if (dias === 0) return 'Vence hoy';
        if (dias === 1) return 'Vence mañana';
        return `Vence en ${dias} d`;
    }

    function proximoTxt(dias) {
        if (dias < 0) return `Próximo: atrasado ${-dias} d`;
        if (dias === 0) return 'Próximo: hoy';
        if (dias === 1) return 'Próximo: mañana';
        return `Próximo en ${dias} d`;
    }

    function insuranceBadge(vigencia) {
        const days = daysUntil(vigencia);
        if (days === null)  return pill('nada', 'fa-circle-question', 'Sin datos', 'Sin vigencia de póliza capturada');
        const t = `Vigencia: ${formatDate(vigencia)}`;
        if (days < 0)       return pill('mal', 'fa-circle-xmark', plazoTxt(days), t);
        if (days <= 30)     return pill(days <= 7 ? 'mal' : 'ojo', 'fa-triangle-exclamation', plazoTxt(days), t);
        if (days <= 90)     return pill('ojo', 'fa-clock', plazoTxt(days), t);
        return pill('ok', 'fa-shield-halved', `Vigente · ${fechaCorta(vigencia)}`, t);
    }

    function statusBadge(estado) {
        const map = { 'Activo': 'ok', 'Mantenimiento': 'ojo', 'Baja': 'mal' };
        return `<span class="veh-estado is-${map[estado] || 'nada'}">${escapeHtml(estado || '—')}</span>`;
    }

    // ── KPIs ──────────────────────────────────────────────────
    function updateKPIs(data) {
        const total      = data.length;
        const activos    = data.filter(v => v.estado === 'Activo').length;
        const mant       = data.filter(v => v.estado === 'Mantenimiento').length;
        const porVencer  = data.filter(FOCOS.poliza.entra).length;

        const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        set('veh-kpi-total',       total);
        set('veh-kpi-activos',     activos);
        set('veh-kpi-mantenimiento', mant);
        set('veh-kpi-vigencia',    porVencer);
        set('veh-kpi-verif',       data.filter(FOCOS.verif.entra).length);
        if (gas) set('veh-kpi-tanque', data.filter(FOCOS.tanque.entra).length);
        pintarIndicadores();
        pintarVencimientos();
    }

    // ── Indicadores que filtran: tocar uno muestra sólo esos vehículos ──
    // El mismo criterio cuenta y filtra, así que el número siempre coincide con lo que sale.
    const FOCOS = {
        poliza: {
            titulo: 'Pólizas por vencer', detalle: 'Vencidas o que vencen en los próximos 90 días; primero la más próxima.',
            vacio: 'Ninguna póliza vence en los próximos 90 días.',
            entra: v => { const d = daysUntil(v.vigencia_seguro); return v.estado !== 'Baja' && d !== null && d <= 90; },
            orden: v => daysUntil(v.vigencia_seguro)
        },
        verif: {
            titulo: 'Verificaciones por atender', detalle: 'Primero las vencidas, luego las que vencen en 30 días y al final las que no tienen registro.',
            vacio: 'Todas las verificaciones están al día.',
            entra: v => { const e = estadoVerificacion(principalDe(v.id, 'verificacion')); return v.estado !== 'Baja' && (!e || e.vencida || e.porVencer); },
            orden: v => { const e = estadoVerificacion(principalDe(v.id, 'verificacion')); return e ? e.dias : 1e6; }
        }
    };
    const ESTADO_KPI = {
        activos:       { valor: 'Activo',        titulo: 'Vehículos activos',            vacio: 'No hay vehículos activos.' },
        mantenimiento: { valor: 'Mantenimiento', titulo: 'Vehículos en mantenimiento',   vacio: 'Ningún vehículo está en mantenimiento.' }
    };
    const FILTROS = ['veh-filter-tipo', 'veh-filter-estado', 'veh-filter-combustible'];

    /** Cuál indicador está puesto ahora ('' = ninguno). */
    function indicadorActual() {
        if (state.foco) return state.foco;
        const est = document.getElementById('veh-filter-estado')?.value;
        return Object.keys(ESTADO_KPI).find(k => ESTADO_KPI[k].valor === est) || '';
    }

    function limpiarFiltros() {
        state.foco = '';
        const q = document.getElementById('veh-search');
        if (q) q.value = '';
        FILTROS.forEach(id => { const el = document.getElementById(id); if (el) el.value = 'all'; });
    }

    function tocarIndicador(cual) {
        const quitar = cual === 'total' || cual === indicadorActual();
        // Se empieza limpio: así salen tantos vehículos como dice el número.
        limpiarFiltros();
        if (!quitar) {
            if (FOCOS[cual]) state.foco = cual;
            else { const est = document.getElementById('veh-filter-estado'); if (est) est.value = ESTADO_KPI[cual].valor; }
        }
        applyFilters();
        if (!quitar) document.getElementById('veh-foco')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function pintarIndicadores() {
        const actual = indicadorActual();
        document.querySelectorAll('#veh-kpi-row [data-veh-kpi]').forEach(b => {
            const on = b.dataset.vehKpi === actual;
            b.classList.toggle('is-on', on);
            b.setAttribute('aria-pressed', String(on));
        });
        const vacio = document.getElementById('veh-empty');
        if (!vacio) return;
        let barra = document.getElementById('veh-foco');
        if (!barra) {
            barra = document.createElement('div');
            barra.id = 'veh-foco';
            barra.className = 'veh-foco';
            barra.setAttribute('role', 'status');
            vacio.parentNode.insertBefore(barra, vacio);
        }
        barra.hidden = !actual;
        if (!actual) { barra.innerHTML = ''; return; }
        const f = FOCOS[actual] || ESTADO_KPI[actual];
        const n = state.filtered.length;
        barra.innerHTML = `<i class="fas fa-filter"></i><div><b>${f.titulo} · ${n} ${n === 1 ? 'vehículo' : 'vehículos'}</b><small>${n ? f.detalle || '' : f.vacio}</small></div>
          <button type="button" onclick="window.vehiculosModule.tocarIndicador('total')"><i class="fas fa-filter-circle-xmark"></i>Quitar filtro</button>`;
    }

    // ── Render: tarjeta de vehículo (grid) ───────────────────
    function cardHTML(v) {
        const e = escapeHtml;
        const tc = TYPE_COLOR[v.tipo_vehiculo] || TYPE_COLOR['default'];
        const fullName = [v.marca, v.submarca].filter(Boolean).join(' ');
        const days = daysUntil(v.vigencia_seguro);
        const aviso = days !== null && days < 0 ? ' is-mal' : days !== null && days <= 30 ? ' is-ojo' : '';
        const dato = (icon, txt) => (txt ? `<span><i class="fas ${icon}"></i>${e(txt)}</span>` : '');
        return `
        <div class="col-12 col-md-6 col-xl-4" data-veh-id="${v.id}">
          <article class="vc${aviso}" style="--t:${tc.bg}" onclick="window.vehiculosModule.openDetail('${v.id}')">
            <div class="vc-foto">
              <i class="fas ${tc.icon} vc-ic" aria-hidden="true"></i>
              ${v.imagen_url ? `<img src="${e(v.imagen_url)}" alt="${e(fullName)}" loading="lazy" onerror="this.remove()">` : ''}
              <span class="vf-cod">${e(v.codigo_aifa)}</span>
              ${statusBadge(v.estado)}
            </div>
            <div class="vc-tx">
              <div class="vc-h"><div><h6>${e(fullName)}</h6><small>${[v.tipo_vehiculo, v.anio_modelo ? `Modelo ${v.anio_modelo}` : ''].filter(Boolean).map(e).join(' · ')}</small></div>
                ${v.placas ? `<span class="veh-placa">${e(v.placas)}</span>` : ''}</div>
              <div class="vc-datos">${dato('fa-gas-pump', v.combustible)}${dato('fa-gears', v.transmision)}${dato('fa-palette', v.color)}</div>
              ${gas ? gas.miniHTML(v) : ''}
              ${docsChipsHTML(v)}
              <div class="vc-pie"><span><small>Póliza</small>${insuranceBadge(v.vigencia_seguro)}</span>
                <button type="button" onclick="event.stopPropagation();window.vehiculosModule.openDetail('${v.id}')">Ver ficha<i class="fas fa-arrow-right"></i></button></div>
            </div>
          </article>
        </div>`;
    }

    // ── Render: fila de tabla (list view) ────────────────────
    function rowHTML(v) {
        const fullName = [v.marca, v.submarca].filter(Boolean).join(' ');
        const tc = TYPE_COLOR[v.tipo_vehiculo] || TYPE_COLOR['default'];
        const fc = FUEL_BADGE[v.combustible] || FUEL_BADGE['default'];
        return `
        <tr class="veh-fila" onclick="window.vehiculosModule.openDetail('${v.id}')">
          <td class="veh-fija">
            <div class="veh-v">
              <span class="veh-v-ic" style="--t:${tc.bg}"><i class="fas ${tc.icon}"></i></span>
              <div class="min-w-0"><b><span class="veh-cod">${escapeHtml(v.codigo_aifa)}</span>${escapeHtml(fullName)}</b><small>${escapeHtml(v.tipo_vehiculo || '')}${v.anio_modelo ? ' · ' + v.anio_modelo : ''}${v.combustible ? ` · <span class="veh-comb"><i class="fas ${fc.icon}"></i>${escapeHtml(v.combustible)}</span>` : ''}</small></div>
            </div>
          </td>
          <td>${v.placas ? `<span class="veh-placa">${escapeHtml(v.placas)}</span>` : '<span class="veh-nada">—</span>'}</td>
          <td>${statusBadge(v.estado)}</td>
          <td id="veh-cell-responsable_nombre-${v.id}" onclick="event.stopPropagation()">${editableCellHTML(v, 'responsable_nombre')}</td>
          <td id="veh-cell-numero_resguardo-${v.id}" onclick="event.stopPropagation()">${editableCellHTML(v, 'numero_resguardo')}</td>
          <td id="veh-cell-vigencia_seguro-${v.id}" onclick="event.stopPropagation()">${editableCellHTML(v, 'vigencia_seguro')}</td>
          <td id="veh-cell-mant_realizado-${v.id}" onclick="event.stopPropagation()">${docCellHTML(v, 'mant_realizado')}</td>
          <td id="veh-cell-verificacion-${v.id}" onclick="event.stopPropagation()">${docCellHTML(v, 'verificacion')}</td>
          <td id="veh-cell-neumaticos-${v.id}" onclick="event.stopPropagation()">${docCellHTML(v, 'neumaticos')}</td>
          <td class="text-end">
            <button type="button" class="veh-ver" onclick="event.stopPropagation();window.vehiculosModule.openDetail('${v.id}')"
                    title="Ver ficha" aria-label="Ver la ficha de ${escapeHtml(v.codigo_aifa)}">
              <i class="fas fa-chevron-right"></i>
            </button>
          </td>
        </tr>`;
    }

    // ── Celdas editables in-line: Responsable / Resguardo / Vigencia de póliza ──
    const EDITABLE_FIELDS = {
        responsable_nombre: { label: 'Responsable',          placeholder: 'Nombre del responsable',
                              render: v => v.responsable_nombre ? `<span class="veh-resp" title="${escapeHtml(v.responsable_nombre)}"><span class="veh-ini">${escapeHtml(iniciales(v.responsable_nombre))}</span><span>${escapeHtml(v.responsable_nombre)}</span></span>` : '<span class="veh-nada">Sin asignar</span>' },
        numero_resguardo:   { label: 'Número de resguardo',  placeholder: 'No. de resguardo',
                              render: v => v.numero_resguardo ? `<span class="veh-mono">${escapeHtml(v.numero_resguardo)}</span>` : '<span class="veh-nada">—</span>' },
        vigencia_seguro:    { label: 'Vigencia de póliza',   type: 'date', render: v => insuranceBadge(v.vigencia_seguro) }
    };

    function iniciales(nombre) {
        return String(nombre || '').replace(/^(ing|lic|arq|dr|dra|mtro|mtra|c)\.?\s+/i, '').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase() || '?';
    }

    function editableCellHTML(v, field) {
        const cfg = EDITABLE_FIELDS[field];
        const raw = v[field];
        const val = cfg.render ? cfg.render(v) : (raw ? escapeHtml(raw) : '<span class="text-muted">—</span>');
        const pdfBtn = (field === 'numero_resguardo' && v.resguardo_pdf_path)
            ? `<button type="button" class="veh-ico is-pdf"
                       onclick="window.vehiculosModule.viewResguardoPdf('${v.id}')"
                       onmouseenter="window.vehiculosModule.showResguardoPreview(event,'${v.id}')"
                       onmouseleave="window.vehiculosModule.hideResguardoPreview()"
                       title="Ver PDF: ${escapeHtml(v.resguardo_pdf_nombre || 'resguardo.pdf')}">
                 <i class="fas fa-file-pdf"></i>
               </button>`
            : '';
        return `
          <span class="veh-celda">
            <span>${val}</span>
            ${pdfBtn}
            <button type="button" class="veh-ico veh-lapiz"
                    onclick="window.vehiculosModule.editCell('${v.id}','${field}')" title="Editar ${cfg.label.toLowerCase()}" aria-label="Editar ${cfg.label.toLowerCase()}">
              <i class="fas fa-pen"></i>
            </button>
          </span>`;
    }

    function editCell(id, field) {
        const cfg  = EDITABLE_FIELDS[field];
        const v    = state.all.find(x => x.id === id);
        const cell = document.getElementById(`veh-cell-${field}-${id}`);
        if (!v || !cell || !cfg) return;
        state.resguardoFile = null;
        const isDate  = cfg.type === 'date';
        const rawVal  = v[field] ? String(v[field]).slice(0, 10) : '';
        const pdfRow  = field === 'numero_resguardo' ? `
            <div class="d-flex align-items-center justify-content-center gap-2 mt-1 w-100">
              <label for="veh-input-resguardo-pdf-${id}"
                     class="btn btn-sm btn-outline-primary rounded-pill py-0 px-2 mb-0 d-inline-flex align-items-center"
                     style="font-size:.7rem;line-height:1;cursor:pointer;white-space:nowrap;">
                <i class="fas fa-paperclip me-1"></i>Adjuntar PDF
              </label>
              <input type="file" accept="application/pdf,.pdf" class="d-none"
                     id="veh-input-resguardo-pdf-${id}"
                     onchange="window.vehiculosModule.handleResguardoFileChange('${id}', this)">
              <span id="veh-resguardo-filename-${id}" class="small text-muted text-truncate d-inline-flex align-items-center" style="max-width:130px;font-size:.7rem;line-height:1;">
                Ningún archivo seleccionado
              </span>
            </div>
            ${v.resguardo_pdf_path ? `<div class="d-flex align-items-center justify-content-center gap-2 small text-muted mt-1" style="font-size:.7rem;">
                <span><i class="fas fa-file-pdf me-1 text-danger"></i>Actual: ${escapeHtml(v.resguardo_pdf_nombre || 'archivo.pdf')}</span>
                <button type="button" class="btn btn-sm btn-link p-0 text-danger" style="font-size:.78rem;line-height:1;"
                        onclick="window.vehiculosModule.removeResguardoPdf('${id}')" title="Eliminar PDF adjunto">
                  <i class="fas fa-trash-alt"></i>
                </button>
              </div>` : ''}` : '';
        cell.innerHTML = `
          <div class="d-flex flex-column gap-1">
            <div class="d-flex align-items-center gap-1">
              <input type="${isDate ? 'date' : 'text'}" class="form-control form-control-sm"
                     style="min-width:${isDate ? '150' : '130'}px;font-size:.78rem;"
                     id="veh-input-${field}-${id}" value="${rawVal}"
                     ${isDate ? '' : `placeholder="${cfg.placeholder}"`}>
              <button type="button" class="btn btn-sm btn-success py-0 px-2"
                      onclick="window.vehiculosModule.saveCell('${id}','${field}')" title="Guardar">
                <i class="fas fa-check"></i>
              </button>
              <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2"
                      onclick="window.vehiculosModule.cancelCell('${id}','${field}')" title="Cancelar">
                <i class="fas fa-times"></i>
              </button>
            </div>
            ${pdfRow}
          </div>`;
        const input = document.getElementById(`veh-input-${field}-${id}`);
        if (input) {
            input.focus();
            input.select();
            input.addEventListener('keydown', e => {
                if (e.key === 'Enter') { e.preventDefault(); saveCell(id, field); }
                if (e.key === 'Escape') { e.preventDefault(); cancelCell(id, field); }
            });
        }
    }

    function handleResguardoFileChange(id, input) {
        const label = document.getElementById(`veh-resguardo-filename-${id}`);
        const file  = input.files?.[0];
        if (!file) {
            state.resguardoFile = null;
            if (label) label.textContent = 'Ningún archivo seleccionado';
            return;
        }
        const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
        if (!isPdf) {
            showToast('Solo se permiten archivos PDF.', 'danger');
            input.value = '';
            state.resguardoFile = null;
            if (label) label.textContent = 'Ningún archivo seleccionado';
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            showToast('El PDF no debe superar 10 MB.', 'danger');
            input.value = '';
            state.resguardoFile = null;
            if (label) label.textContent = 'Ningún archivo seleccionado';
            return;
        }
        state.resguardoFile = file;
        if (label) { label.textContent = file.name; label.title = file.name; }
    }

    function cancelCell(id, field) {
        state.resguardoFile = null;
        const v = state.all.find(x => x.id === id);
        const cell = document.getElementById(`veh-cell-${field}-${id}`);
        if (v && cell) cell.innerHTML = editableCellHTML(v, field);
    }

    async function saveCell(id, field) {
        const cfg   = EDITABLE_FIELDS[field];
        const input = document.getElementById(`veh-input-${field}-${id}`);
        const cell  = document.getElementById(`veh-cell-${field}-${id}`);
        if (!input || !cell || !cfg) return;
        const value = input.value.trim() || null;
        const file  = field === 'numero_resguardo' ? state.resguardoFile : null;

        cell.innerHTML = '<span class="small text-muted"><span class="spinner-border spinner-border-sm me-1"></span>Guardando…</span>';
        try {
            const supabase = await window.ensureSupabaseClient();
            const payload = { [field]: value };

            if (file) {
                const v = state.all.find(x => x.id === id);
                const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
                const path = `${(v?.codigo_aifa || id).replace(/[^a-zA-Z0-9._-]/g, '_')}-${Date.now()}-${safeName}`;
                const { error: upErr } = await supabase.storage
                    .from('vehiculos-resguardos')
                    .upload(path, file, { upsert: true, contentType: 'application/pdf' });
                if (upErr) throw upErr;
                payload.resguardo_pdf_path   = path;
                payload.resguardo_pdf_nombre = file.name;
            }

            const { error } = await supabase
                .from('catalogo_vehiculos')
                .update(payload)
                .eq('id', id);
            if (error) throw error;

            const v  = state.all.find(x => x.id === id);
            const vf = state.filtered.find(x => x.id === id);
            Object.entries(payload).forEach(([k, val]) => {
                if (v)  v[k]  = val;
                if (vf) vf[k] = val;
            });
            if (field === 'vigencia_seguro') updateKPIs(state.all);

            state.resguardoFile = null;
            cell.innerHTML = editableCellHTML(v || { id, ...payload }, field);
            showToast(`${cfg.label} actualizado ✓`, 'success');
        } catch (err) {
            console.error(`[vehiculos] saveCell(${field}) error:`, err);
            showToast(`Error al guardar ${cfg.label.toLowerCase()}: ` + (err.message || err), 'danger');
            const v = state.all.find(x => x.id === id);
            cell.innerHTML = editableCellHTML(v || {}, field);
        }
    }


    // ── Mantenimientos realizados · Verificación vehicular · Cambio de neumáticos ──
    // Tres rubros con PDF + fecha e historial:
    //   · Mantenimientos realizados → public.vehiculo_mantenimientos (el mismo
    //     historial de la ficha y del botón "Mantenimientos"; ahora con PDF,
    //     db/vehiculo_mantenimientos_pdf.sql).
    //   · Verificación vehicular y cambio de neumáticos →
    //     public.vehiculo_documentos (db/vehiculo_documentos.sql y
    //     db/vehiculo_documentos_neumaticos.sql).
    // La tabla muestra lo más reciente, la ficha del vehículo los historiales y
    // las tarjetas su estado. En cada registro el PDF se puede adjuntar después,
    // reemplazar o quitar (por si se subió el que no era).
    const DOC_TIPOS = {
        mant_realizado:  { label: 'Mantenimientos realizados',  corto: 'Mant. realizado',  icon: 'fa-screwdriver-wrench', pdfObligatorio: true,  fechaFutura: false },
        verificacion:    { label: 'Verificación vehicular',     corto: 'Verificación',     icon: 'fa-clipboard-check',    pdfObligatorio: true,  fechaFutura: false },
        neumaticos:      { label: 'Cambio de neumáticos',       corto: 'Cambio de neumáticos', icon: 'fa-circle-dot',    pdfObligatorio: true,  fechaFutura: false }
    };
    const DOC_MAX_BYTES = 10 * 1024 * 1024; // límite del bucket vehiculos-resguardos
    // La verificación vehicular es semestral: a los 6 meses se marca como vencida.
    const VERIF_MESES = 6;

    function hoyISO() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function fechaCorta(iso) {
        if (!iso) return '—';
        const [y, m, d] = String(iso).slice(0, 10).split('-');
        return `${d}/${m}/${y.slice(2)}`;
    }

    function sumarMeses(iso, meses) {
        const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
        d.setMonth(d.getMonth() + meses);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    const porFechaDesc = (a, b) => (b.fecha || '').localeCompare(a.fecha || '') || (b.created_at || '').localeCompare(a.created_at || '');

    function docsDe(vehId, tipo) {
        return state.docs.filter(d => d.vehiculo_id === vehId && d.tipo === tipo).sort(porFechaDesc);
    }

    /** Mantenimientos realizados: el historial de siempre (+ los subidos como documento antes del SQL). */
    function realizadosDe(vehId) {
        const mants = state.mants.filter(m => m.vehiculo_id === vehId).map(m => ({ ...m, origen: 'mant' }));
        const legado = docsDe(vehId, 'mant_realizado')
            .filter(d => !mants.some(m => m.pdf_path && m.pdf_path === d.pdf_path))
            .map(d => ({ ...d, tipo: 'Con PDF', descripcion: d.notas || 'Mantenimiento (ver PDF adjunto)', origen: 'doc' }));
        return [...mants, ...legado].sort(porFechaDesc);
    }

    function listaDe(vehId, tipo) {
        if (tipo === 'mant_realizado') return realizadosDe(vehId);
        return docsDe(vehId, tipo).map(d => ({ ...d, origen: 'doc' }));
    }

    /** Lo que se muestra en la celda: el registro más reciente. */
    function principalDe(vehId, tipo) {
        return listaDe(vehId, tipo)[0] || null;
    }

    /** Estado de la verificación: vigente los 6 meses siguientes a la última. */
    function estadoVerificacion(doc) {
        if (!doc) return null;
        const vence = sumarMeses(doc.fecha, VERIF_MESES);
        const dias = daysUntil(vence);
        return { vence, dias, vencida: dias < 0, porVencer: dias >= 0 && dias <= 30 };
    }

    function fechaDocHTML(doc, tipo, corta) {
        const f = corta ? fechaCorta(doc.fecha) : formatDate(doc.fecha);
        if (tipo === 'verificacion') {
            const e = estadoVerificacion(doc);
            const tono = e.vencida ? 'mal' : e.porVencer ? 'ojo' : 'ok';
            const txt = `${f} · ${e.vencida ? 'Vencida' : e.porVencer ? plazoTxt(e.dias) : 'Vigente'}`;
            return pill(tono, e.vencida ? 'fa-circle-xmark' : e.porVencer ? 'fa-clock' : 'fa-circle-check', txt,
                `Verificada el ${formatDate(doc.fecha)} · vigente hasta ${formatDate(e.vence)} (semestral)`);
        }
        return `<span class="veh-fecha" title="${formatDate(doc.fecha)}">${f}</span>`;
    }

    function pdfBtnHTML(doc) {
        if (!doc?.pdf_path) return '';
        const fn = doc.origen === 'mant' ? 'viewMantPdf' : 'viewDocPdf';
        return `<button type="button" class="veh-ico is-pdf"
                        onclick="window.vehiculosModule.${fn}('${doc.id}')" title="Ver PDF: ${escapeHtml(doc.pdf_nombre || 'documento.pdf')}" aria-label="Ver el PDF">
                  <i class="fas fa-file-pdf"></i></button>`;
    }

    // Abrir el historial de cada rubro y agregar uno nuevo.
    const abrirRubro = (vehId, tipo) => tipo === 'mant_realizado'
        ? `window.vehiculosModule.openDetail('${vehId}','mant_realizado')`
        : `window.vehiculosModule.openDocsModal('${vehId}','${tipo}')`;
    const agregarRubro = (vehId, tipo) => tipo === 'mant_realizado'
        ? `window.vehiculosModule.openMantModal('${vehId}')`
        : `window.vehiculosModule.openDocsModal('${vehId}','${tipo}')`;

    function docCellHTML(v, tipo) {
        const cfg = DOC_TIPOS[tipo];
        const lista = listaDe(v.id, tipo);
        const doc = principalDe(v.id, tipo);
        if (!doc) {
            return `
              <span class="veh-doc-cell is-vacia">
                <span class="veh-nada">Sin registro</span>
                ${state.isAdmin ? `<button type="button" class="veh-ico veh-mas"
                        onclick="${agregarRubro(v.id, tipo)}" title="Agregar ${cfg.corto.toLowerCase()}" aria-label="Agregar ${cfg.corto.toLowerCase()}"><i class="fas fa-plus"></i></button>` : ''}
              </span>`;
        }
        // Mantenimiento: si el último trae «próximo», eso es lo que importa ver.
        const prox = tipo === 'mant_realizado' && doc.proximo_mantenimiento ? daysUntil(String(doc.proximo_mantenimiento).slice(0, 10)) : null;
        const proxHTML = prox === null ? '' : `<span class="veh-sub">${prox <= 30
            ? pill(prox < 0 ? 'mal' : 'ojo', 'fa-wrench', proximoTxt(prox), `Próximo mantenimiento: ${formatDate(String(doc.proximo_mantenimiento).slice(0, 10))}`)
            : `Próximo: ${fechaCorta(doc.proximo_mantenimiento)}`}</span>`;
        return `
          <span class="veh-doc-cell">
            <span class="veh-doc-l">
              ${fechaDocHTML(doc, tipo, true)}
              ${pdfBtnHTML(doc)}
              <button type="button" class="veh-hist"
                      onclick="${abrirRubro(v.id, tipo)}" title="Ver historial (${lista.length})${state.isAdmin ? ' y agregar' : ''}">
                <i class="fas fa-clock-rotate-left"></i>${lista.length}
              </button>
            </span>
            ${proxHTML}
          </span>`;
    }

    /** Resumen para las tarjetas (vista de cuadrícula). */
    function docsChipsHTML(v) {
        const verif = principalDe(v.id, 'verificacion');
        const e = estadoVerificacion(verif);
        const neum = principalDe(v.id, 'neumaticos');
        const real = principalDe(v.id, 'mant_realizado');
        return `<div class="d-flex flex-wrap gap-1">
          ${verif ? pill(e.vencida ? 'mal' : e.porVencer ? 'ojo' : 'ok', 'fa-clipboard-check', `Verif. ${fechaCorta(verif.fecha)}`, `Verificación vehicular · vigente hasta ${formatDate(e.vence)}`)
                  : pill('nada', 'fa-clipboard-check', 'Sin verificación', 'Sin verificación vehicular registrada')}
          ${real ? pill('nada', 'fa-screwdriver-wrench', `Mant. ${fechaCorta(real.fecha)}`, 'Último mantenimiento realizado') : ''}
          ${neum ? pill('nada', 'fa-circle-dot', `Neum. ${fechaCorta(neum.fecha)}`, 'Último cambio de neumáticos') : ''}
        </div>`;
    }

    function refreshDocCell(vehId, tipo) {
        const cell = document.getElementById(`veh-cell-${tipo}-${vehId}`);
        const v = state.all.find(x => x.id === vehId);
        if (cell && v) cell.innerHTML = docCellHTML(v, tipo);
        updateKPIs(state.all);
        if (state.view === 'grid') render();
        refreshDetailDocs(vehId);
    }

    function ensureDocsStyles() {
        if (document.getElementById('veh-docs-styles')) return;
        document.head.insertAdjacentHTML('beforeend', `<style id="veh-docs-styles">
          /* ── Tabla ── */
          #veh-list-wrapper .card{border:1px solid #e3e9f1!important;box-shadow:0 1px 2px rgba(15,23,42,.04),0 8px 24px -12px rgba(15,23,42,.12)!important}
          #veh-list-wrapper .table-responsive{overflow-x:auto;overflow-y:hidden}
          #veh-list-wrapper .card{overflow:visible!important}
          .veh-tabla{font-size:.84rem;color:#1e293b;border-collapse:separate;border-spacing:0}
          table.veh-tabla.table{overflow:visible;border-radius:0}
          /* style.css le pone 40 px de alto a todo botón: aquí cada uno trae su medida. */
          .veh-tabla button,.veh-venc button,.veh-nudge button,#veh-avisos-body .veh-av-est button{min-height:0}
          /* style.css pinta todo «.table thead th» casi blanco: aquí con más peso. */
          table.veh-tabla.table > thead > tr > th{background:#12304f;color:#fff;font-size:.68rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;
            white-space:nowrap;padding:.8rem .6rem;border-bottom:2px solid #b7791f}
          table.veh-tabla.table > thead > tr > th.veh-th-doc{background:#1b4670;color:#e6eef8}
          table.veh-tabla.table > thead > tr > th.veh-fija{background:#0b1b33}
          /* Encabezado que se queda arriba al bajar por la página (lo pone fijarEncabezado). */
          .veh-thead-flota{position:fixed;top:0;z-index:1020;overflow:hidden;box-shadow:0 6px 14px -8px rgba(11,27,51,.55);border-radius:0 0 10px 10px;pointer-events:none}
          .veh-thead-flota table{margin:0;table-layout:fixed}
          .veh-thead-flota th.veh-fija{position:relative;z-index:2}
          .veh-tabla tbody td{padding:.7rem .6rem;border-bottom:1px solid #eef2f7;background:#fff;vertical-align:middle}
          .veh-tabla tbody tr.veh-fila{cursor:pointer;transition:background .12s}
          .veh-tabla tbody tr.veh-fila:hover td{background:#f5f9fd}
          .veh-tabla tbody tr:last-child td{border-bottom:0}
          .veh-cod{display:inline-block;font:700 .74rem/1 ui-monospace,'Roboto Mono',Consolas,monospace;color:#12304f;background:#e8eff7;border:1px solid #d3e0ee;border-radius:7px;padding:.35rem .5rem;white-space:nowrap}
          .veh-v{display:flex;align-items:center;gap:.6rem;min-width:170px}
          .veh-v-ic{flex:none;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;color:var(--t);background:color-mix(in srgb,var(--t) 12%,#fff);font-size:.9rem}
          .veh-v b{display:flex;align-items:center;gap:.45rem;font-weight:700;color:#0f172a;line-height:1.2;white-space:nowrap}
          .veh-v .veh-cod{padding:.22rem .4rem;font-size:.68rem}
          /* El vehículo se queda a la vista al recorrer la tabla a los lados. */
          .veh-tabla .veh-fija{position:sticky;left:0;z-index:1;box-shadow:1px 0 0 #eef2f7,6px 0 12px -10px rgba(15,23,42,.35)}
          .veh-tabla thead th.veh-fija{z-index:3;box-shadow:6px 0 12px -10px rgba(0,0,0,.6)}
          .veh-v small{display:block;color:#64748b;font-size:.74rem}
          .veh-placa{display:inline-block;font:700 .74rem/1 ui-monospace,'Roboto Mono',Consolas,monospace;letter-spacing:.06em;color:#0f172a;background:#fff;border:1.5px solid #cbd5e1;border-radius:5px;padding:.3rem .45rem;box-shadow:inset 0 -2px 0 #e2e8f0;white-space:nowrap}
          .veh-comb{display:inline-flex;align-items:center;gap:.25rem;white-space:nowrap}
          .veh-comb i{color:#94a3b8;font-size:.68rem}
          .veh-v small{white-space:nowrap}
          .veh-estado{display:inline-flex;align-items:center;gap:.4rem;font-size:.76rem;font-weight:700;padding:.25rem .6rem;border-radius:999px;white-space:nowrap}
          .veh-estado::before{content:'';width:7px;height:7px;border-radius:50%;background:currentColor}
          .veh-estado.is-ok{color:#15803d;background:#ecf8f0}.veh-estado.is-ojo{color:#b45309;background:#fdf5e6}
          .veh-estado.is-mal{color:#b91c1c;background:#fdeeee}.veh-estado.is-nada{color:#64748b;background:#f1f5f9}
          .veh-pill{display:inline-flex;align-items:center;gap:.35rem;font-size:.72rem;font-weight:700;line-height:1;padding:.32rem .55rem;border-radius:999px;white-space:nowrap;border:1px solid transparent}
          .veh-pill i{font-size:.7rem}
          .veh-pill.is-ok{color:#15803d;background:#ecf8f0;border-color:#cdebd7}.veh-pill.is-ojo{color:#a15c07;background:#fdf5e6;border-color:#f3dfb4}
          .veh-pill.is-mal{color:#b91c1c;background:#fdeeee;border-color:#f6cccc}.veh-pill.is-nada{color:#64748b;background:#f1f5f9;border-color:#e2e8f0}
          .veh-nada{color:#94a3b8;font-size:.78rem}
          .veh-mono{font:600 .76rem ui-monospace,'Roboto Mono',Consolas,monospace;color:#334155}
          .veh-resp{display:inline-flex;align-items:center;gap:.45rem;max-width:190px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
          .veh-resp > span + *{overflow:hidden;text-overflow:ellipsis}
          .veh-mono{white-space:nowrap}
          .veh-celda{white-space:nowrap}
          .veh-ini{flex:none;width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:#e8eff7;color:#12304f;font-size:.64rem;font-weight:800}
          .veh-celda{display:inline-flex;align-items:center;gap:.3rem}
          .veh-ico{border:0;background:transparent;color:#94a3b8;width:24px;height:24px;border-radius:6px;display:inline-grid;place-items:center;padding:0;font-size:.74rem;flex:none}
          .veh-ico:hover{background:#eef3f9;color:#12304f}
          .veh-ico.is-pdf{color:#c2410c}.veh-ico.is-pdf:hover{background:#fdf0e8;color:#9a3412}
          .veh-lapiz{opacity:0;transition:opacity .12s}
          tr.veh-fila:hover .veh-lapiz,.veh-lapiz:focus-visible{opacity:1}
          @media (hover:none){.veh-lapiz{opacity:.7}}
          .veh-mas{color:#1f5f99;border:1px dashed #b9cde3}
          .veh-doc-cell{display:inline-flex;flex-direction:column;align-items:flex-start;gap:.25rem;min-width:118px}
          .veh-doc-cell.is-vacia{flex-direction:row;align-items:center;gap:.4rem}
          .veh-doc-l{display:inline-flex;align-items:center;gap:.25rem}
          .veh-fecha{font-weight:700;color:#0f172a;font-variant-numeric:tabular-nums}
          .veh-hist{border:1px solid #e2e8f0;background:#fff;color:#475569;border-radius:999px;font-size:.66rem;font-weight:700;padding:.15rem .45rem;display:inline-flex;align-items:center;gap:.25rem;line-height:1.3}
          .veh-hist:hover{border-color:#1f5f99;color:#1f5f99}
          .veh-sub{font-size:.7rem;color:#64748b}
          .veh-ver{border:1px solid #e2e8f0;background:#fff;color:#1f5f99;width:32px;height:32px;border-radius:9px;display:inline-grid;place-items:center}
          tr.veh-fila:hover .veh-ver{background:#12304f;border-color:#12304f;color:#fff}
          /* ── Encabezado, indicadores y barra ── */
          .veh-hero h1{letter-spacing:-.01em}
          .veh-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:.75rem}
          .veh-kpi{display:flex;align-items:center;gap:.75rem;background:#fff;border:1px solid #e3e9f1;border-radius:14px;padding:.85rem 1rem;box-shadow:0 1px 2px rgba(15,23,42,.04)}
          button.veh-kpi{width:100%;text-align:left;cursor:pointer;position:relative;transition:transform .15s,box-shadow .15s,border-color .15s}
          button.veh-kpi:hover{transform:translateY(-2px);border-color:color-mix(in srgb,var(--k) 45%,#e3e9f1);box-shadow:0 12px 24px -16px color-mix(in srgb,var(--k) 70%,transparent)}
          button.veh-kpi:focus-visible{outline:3px solid color-mix(in srgb,var(--k) 35%,transparent);outline-offset:2px}
          button.veh-kpi.is-on{border-color:var(--k);background:color-mix(in srgb,var(--k) 6%,#fff);box-shadow:inset 0 -3px 0 var(--k)}
          button.veh-kpi.is-on .veh-kpi-ic{background:var(--k);color:#fff}
          .veh-foco{display:flex;align-items:center;gap:.75rem;margin-bottom:1rem;padding:.7rem 1rem;border-radius:14px;color:#fff;background:linear-gradient(135deg,#12304f,#1f5f99);scroll-margin-top:90px}
          .veh-foco[hidden],.veh-kpi[hidden]{display:none}
          .veh-foco div{flex:1;min-width:0}.veh-foco b{display:block;font-size:.92rem}.veh-foco small{font-size:.78rem;color:#d6e3f1}
          .veh-foco button{flex:none;min-height:0;display:inline-flex;align-items:center;gap:.4rem;border:0;border-radius:999px;padding:.45rem .9rem;background:#fff;color:#12304f;font-size:.78rem;font-weight:700}
          .veh-foco button:hover{background:#e8eff7}
          @media (max-width:575px){.veh-foco{flex-wrap:wrap}.veh-foco button{width:100%;justify-content:center}}
          .veh-kpi-ic{flex:none;width:40px;height:40px;border-radius:11px;display:grid;place-items:center;color:var(--k);background:color-mix(in srgb,var(--k) 11%,#fff);font-size:1rem}
          .veh-kpi b{display:block;font-size:1.45rem;font-weight:800;line-height:1;color:#0f172a;font-variant-numeric:tabular-nums}
          .veh-kpi small{display:block;font-size:.74rem;color:#64748b;font-weight:600;margin-top:.2rem}
          @media (max-width:991px){.veh-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}
          @media (max-width:575px){.veh-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
          .veh-toolbar{border:1px solid #e3e9f1!important}
          .veh-btn-avisos{border:1px solid #cbd5e1;background:#fff;color:#12304f;font-weight:700}
          .veh-btn-avisos:hover{border-color:#12304f;background:#f5f9fd;color:#12304f}
          .veh-btn-avisos.is-on{border-color:#cdebd7;background:#ecf8f0;color:#15803d}
          .veh-btn-avisos.is-falta{border-color:#f3dfb4;background:#fdf5e6;color:#a15c07}
          /* ── Próximos vencimientos ── */
          .veh-venc{background:#fff;border:1px solid #e3e9f1;border-radius:14px;padding:.8rem 1rem .9rem;box-shadow:0 1px 2px rgba(15,23,42,.04)}
          .veh-venc-cab{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;margin-bottom:.6rem}
          .veh-venc-cab h6{margin:0;font-size:.86rem;font-weight:800;color:#0f172a}
          .veh-venc-cab small{color:#64748b;font-size:.74rem}
          .veh-venc-lista{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:.5rem}
          .veh-venc-it{display:flex;align-items:center;gap:.6rem;text-align:left;border:1px solid #e9eef5;border-left:3px solid var(--c);background:#fbfcfe;border-radius:10px;padding:.5rem .65rem;width:100%}
          .veh-venc-it:hover{background:#f5f9fd;border-color:#d5e1ee;border-left-color:var(--c)}
          .veh-venc-it > i{flex:none;width:30px;height:30px;border-radius:8px;display:grid;place-items:center;color:var(--c);background:color-mix(in srgb,var(--c) 11%,#fff);font-size:.8rem}
          .veh-venc-it b{display:block;font-size:.8rem;color:#0f172a;line-height:1.2}
          .veh-venc-it small{display:block;font-size:.72rem;color:#64748b}
          .veh-venc-it .veh-pill{margin-left:auto}
          .veh-venc-mas{border:0;background:none;color:#1f5f99;font-size:.76rem;font-weight:700;padding:.3rem 0 0}
          /* ── Aviso para activar las notificaciones ── */
          .veh-nudge{position:fixed;left:18px;bottom:18px;z-index:10990;width:min(380px,calc(100vw - 36px));background:#fff;border:1px solid #e3e9f1;border-radius:16px;
            box-shadow:0 24px 60px -18px rgba(11,27,51,.45);padding:1rem 1rem .9rem;display:flex;gap:.8rem;animation:vehNudge .35s ease}
          .veh-nudge-ic{flex:none;width:44px;height:44px;border-radius:13px;display:grid;place-items:center;color:#fff;background:linear-gradient(135deg,#0b1b33,#12304f 55%,#0f766e);font-size:1.05rem;position:relative}
          .veh-nudge-ic i.fa-bell{position:absolute;right:-5px;top:-5px;width:20px;height:20px;border-radius:50%;background:#b45309;border:2px solid #fff;font-size:.55rem;display:grid;place-items:center}
          .veh-nudge b{display:block;font-size:.9rem;color:#0f172a}
          .veh-nudge p{margin:.2rem 0 .65rem;font-size:.78rem;color:#475569;line-height:1.35}
          .veh-nudge .veh-nudge-bot{display:flex;gap:.4rem;flex-wrap:wrap}
          .veh-nudge button{border-radius:999px;font-size:.78rem;font-weight:700;padding:.38rem .85rem;border:1px solid #cbd5e1;background:#fff;color:#334155}
          .veh-nudge button.is-pri{background:linear-gradient(135deg,#12304f,#1f5f99);border-color:transparent;color:#fff}
          @keyframes vehNudge{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
          .veh-av-est{display:flex;align-items:center;gap:.6rem;padding:.6rem .75rem;border-radius:10px;background:#f6f8fb;border:1px solid #e9eef5;font-size:.82rem;margin-bottom:.5rem}
          .veh-av-est i{width:18px;text-align:center}
          .veh-av-est.is-ok i{color:#15803d}.veh-av-est.is-ojo i{color:#b45309}.veh-av-est.is-mal i{color:#b91c1c}
          .veh-av-reglas{font-size:.8rem;color:#475569;margin:0 0 .75rem;padding-left:1.1rem}
          .veh-av-reglas li{margin-bottom:.2rem}
          /* ── Ficha del vehículo y tarjetas ── */
          #veh-detail-modal,#veh-grid{--vf-fondo:#f3f6fa;--vf-card:#fff;--vf-tx:#0f172a;--vf-mu:#64748b;--vf-bd:#e3e9f1;--vf-suave:#f6f8fb;--vf-marino:#12304f;--vf-acero:#1f5f99}
          body.dark-mode #veh-detail-modal,body.dark-mode #veh-grid{--vf-fondo:#0f1a2b;--vf-card:#17243a;--vf-tx:#e8eef7;--vf-mu:#9db0c8;--vf-bd:#2a3b55;--vf-suave:#1d2d47;--vf-marino:#8cc0ec;--vf-acero:#8cc0ec}
          #veh-detail-modal .modal-dialog{max-width:940px}
          #veh-detail-modal .modal-content{max-height:100%;border:0;background:var(--vf-fondo);box-shadow:0 30px 80px -20px rgba(11,27,51,.6)}
          #veh-detail-modal .modal-header{position:absolute;inset:0 0 auto auto;z-index:5;padding:14px;background:none!important}
          #veh-detail-modal .modal-title{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
          #veh-detail-modal .modal-header.is-fija{left:0;align-items:center;justify-content:space-between;padding:9px 14px 9px 22px;background:linear-gradient(135deg,#0b1b33,#12304f)!important;border-bottom:2px solid #d9a441!important;border-radius:0}
          #veh-detail-modal .is-fija .modal-title{position:static;width:auto;height:auto;clip-path:none;font-size:1rem;white-space:nowrap;text-overflow:ellipsis}
          #veh-detail-modal .is-fija .btn-close{background-color:rgba(255,255,255,.14);box-shadow:none}
          #veh-detail-modal .btn-close{width:38px;height:38px;padding:0;margin:0;border-radius:50%;background-color:rgba(11,27,51,.62);background-size:13px;opacity:1;filter:none;box-shadow:0 2px 10px rgba(0,0,0,.25);
            background-image:url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='%23fff'%3e%3cpath d='M.293.293a1 1 0 0 1 1.414 0L8 6.586 14.293.293a1 1 0 1 1 1.414 1.414L9.414 8l6.293 6.293a1 1 0 0 1-1.414 1.414L8 9.414l-6.293 6.293a1 1 0 0 1-1.414-1.414L6.586 8 .293 1.707a1 1 0 0 1 0-1.414z'/%3e%3c/svg%3e")}
          #veh-detail-modal .btn-close:hover{background-color:#0b1b33}
          #veh-detail-modal .modal-body{padding:0!important;background:var(--vf-fondo)}
          #veh-detail-modal .modal-footer{background:var(--vf-card)!important;border-top:1px solid var(--vf-bd)!important;padding:.7rem 1.1rem}
          #veh-detail-modal button{min-height:0}
          .vf-hero{position:relative;height:300px;overflow:hidden;color:#fff;background:linear-gradient(135deg,#0b1b33,#12304f 55%,var(--t))}
          .vf-hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
          .vf-hero::after{content:'';position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,27,51,.12) 25%,rgba(11,27,51,.88))}
          .vf-hero-ic{position:absolute;right:56px;top:50%;transform:translateY(-58%);font-size:7.5rem;color:rgba(255,255,255,.13)}
          .vf-hero-tx{position:absolute;left:26px;right:190px;bottom:20px;z-index:2}
          .vf-hero-chips{display:flex;align-items:center;gap:.5rem;margin-bottom:.5rem}
          .vf-hero h4{margin:0;font-size:1.75rem;font-weight:800;line-height:1.1;letter-spacing:-.01em;color:#fff;text-shadow:0 2px 12px rgba(0,0,0,.4)}
          .vf-hero p{margin:.25rem 0 0;font-size:.88rem;color:#dbe6f3}
          .vf-cod{display:inline-block;font:800 .8rem/1 'Roboto Mono',ui-monospace,Consolas,monospace;letter-spacing:.04em;color:#0b1b33;background:linear-gradient(135deg,#f3d48a,#d9a441);border-radius:8px;padding:.42rem .62rem;box-shadow:0 2px 8px rgba(0,0,0,.25)}
          .vf-placa{position:absolute;right:26px;bottom:22px;z-index:2;font:800 1.12rem/1 'Roboto Mono',ui-monospace,Consolas,monospace;letter-spacing:.07em;color:#0f172a;background:#fff;border:2px solid #0f172a;border-radius:8px;padding:.34rem .7rem .46rem;text-align:center;box-shadow:0 4px 14px rgba(0,0,0,.35)}
          .vf-placa small{display:block;font:700 .5rem/1 Roboto,sans-serif;letter-spacing:.2em;color:#0f766e;margin-bottom:.24rem}
          .vf-ampliar{position:absolute;left:20px;top:16px;z-index:3;display:inline-flex;align-items:center;gap:.4rem;border:0;border-radius:999px;padding:.42rem .8rem;font-size:.75rem;font-weight:700;color:#fff;background:rgba(11,27,51,.55)}
          .vf-ampliar:hover{background:#0b1b33}
          .veh-foto-grande{position:fixed;inset:0;z-index:20;display:grid;place-items:center;padding:24px;background:rgba(5,12,24,.92);cursor:zoom-out}
          .veh-foto-grande img{max-width:100%;max-height:calc(100vh - 48px);border-radius:12px}
          .veh-foto-grande button{position:absolute;right:20px;top:20px;width:42px;height:42px;border:0;border-radius:50%;background:rgba(255,255,255,.16);color:#fff;font-size:1.1rem}
          .vf-cuerpo{display:grid;gap:.9rem;padding:1.1rem 1.25rem 1.4rem}
          .vf-semaforo{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.7rem}
          .vf-sem{--k:#64748b;position:relative;overflow:hidden;display:flex;gap:.65rem;align-items:flex-start;background:var(--vf-card);border:1px solid var(--vf-bd);border-radius:14px;padding:.8rem .8rem .95rem}
          .vf-sem.is-ok{--k:#15803d}.vf-sem.is-ojo{--k:#b45309}.vf-sem.is-mal{--k:#c22f2f}.vf-sem.is-info{--k:#1f5f99}
          body.dark-mode .vf-sem.is-ok{--k:#4ade80}body.dark-mode .vf-sem.is-ojo{--k:#fbbf24}body.dark-mode .vf-sem.is-mal{--k:#f87171}body.dark-mode .vf-sem.is-info{--k:#8cc0ec}body.dark-mode .vf-sem{--k:#9db0c8}
          .vf-sem.is-mal,.vf-sem.is-ojo{border-color:color-mix(in srgb,var(--k) 35%,var(--vf-bd));background:color-mix(in srgb,var(--k) 5%,var(--vf-card))}
          .vf-sem-ic{--k2:var(--k,var(--vf-acero));flex:none;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;font-size:.88rem;color:var(--k2);background:color-mix(in srgb,var(--k2) 13%,var(--vf-card))}
          .vf-sem-tx{min-width:0}
          .vf-sem-tx small{display:block;font-size:.7rem;font-weight:600;color:var(--vf-mu);line-height:1.2}
          .vf-sem-tx b{display:block;font-size:.92rem;font-weight:800;color:var(--vf-tx);line-height:1.25;margin:.12rem 0}
          .vf-sem.is-ojo b,.vf-sem.is-mal b{color:var(--k)}
          .vf-sem-tx span{font-size:.73rem;color:var(--vf-mu)}
          .vf-sem-bar{position:absolute;left:0;right:0;bottom:0;height:4px;background:color-mix(in srgb,var(--k) 16%,transparent)}
          .vf-sem-bar i{display:block;height:100%;background:var(--k);border-radius:0 4px 4px 0}
          .vf-cols{display:grid;grid-template-columns:1fr 1fr;gap:.9rem}
          .vf-card{background:var(--vf-card);border:1px solid var(--vf-bd);border-radius:16px;padding:1rem 1.1rem;box-shadow:0 1px 2px rgba(15,23,42,.04);min-width:0}
          .vf-card h6{display:flex;align-items:center;gap:.5rem;margin:0 0 .75rem;font-size:.88rem;font-weight:800;color:var(--vf-tx)}
          .vf-card h6 > i{color:var(--vf-acero);font-size:.85rem}
          .vf-der{margin-left:auto}
          .vf-card dl{margin:0}
          .vf-dato{display:flex;align-items:center;justify-content:space-between;gap:.8rem;padding:.48rem 0;border-top:1px solid var(--vf-bd)}
          .vf-dato:first-child{border-top:0;padding-top:0}
          .vf-dato dt{flex:none;font-size:.78rem;font-weight:500;color:var(--vf-mu)}
          .vf-dato dd{margin:0;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:.35rem;text-align:right;font-size:.85rem;font-weight:700;color:var(--vf-tx);min-width:0;overflow-wrap:anywhere}
          .vf-card dl.is-fila{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.7rem}
          .is-fila .vf-dato{display:block;border:0;background:var(--vf-suave);border-radius:11px;padding:.6rem .75rem}
          .is-fila .vf-dato dd{justify-content:flex-start;text-align:left;margin-top:.15rem}
          .is-fila .vf-dato:nth-child(4){grid-column:1/-1}
          .vf-mono{font-family:'Roboto Mono',ui-monospace,Consolas,monospace;font-size:.82rem;letter-spacing:.01em}
          .vf-vacio{font-size:.78rem;font-weight:500;color:var(--vf-mu);opacity:.85}
          .vf-copia{border:0;background:none;color:var(--vf-mu);width:24px;height:24px;border-radius:7px;font-size:.74rem;display:inline-grid;place-items:center;padding:0}
          .vf-copia:hover{background:var(--vf-suave);color:var(--vf-acero)}.vf-copia.is-ok{color:#15803d}
          .vf-pdf{display:inline-flex;align-items:center;gap:.3rem;border:1px solid #f0c9b4;background:#fdf3ed;color:#a8410f;border-radius:999px;font-size:.72rem;font-weight:700;padding:.22rem .6rem}
          .vf-pdf:hover{background:#a8410f;border-color:#a8410f;color:#fff}
          .vf-resp{display:flex;align-items:center;gap:.75rem;padding-bottom:.85rem}
          .vf-ini{flex:none;width:46px;height:46px;border-radius:50%;display:grid;place-items:center;font-size:.95rem;font-weight:800;color:#fff;background:linear-gradient(135deg,#12304f,#0f766e)}
          .vf-resp b{display:block;font-size:.95rem;color:var(--vf-tx);line-height:1.2}
          .vf-resp small{font-size:.78rem;color:var(--vf-mu)}
          .vf-specs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.55rem}
          .vf-spec{background:var(--vf-suave);border-radius:12px;padding:.65rem .4rem;text-align:center;min-width:0}
          .vf-spec i{color:var(--vf-acero);font-size:.95rem}
          .vf-spec small{display:block;margin-top:.3rem;font-size:.67rem;color:var(--vf-mu)}
          .vf-spec b{display:block;font-size:.8rem;color:var(--vf-tx);overflow-wrap:anywhere}
          .vf-notas{border-left:4px solid #d9a441}
          .vf-notas p{margin:0;font-size:.84rem;color:var(--vf-tx);white-space:pre-line}
          .vf-rubros{display:grid;gap:.6rem}
          .vf-rubro{display:flex;align-items:center;gap:.75rem;background:var(--vf-suave);border-radius:12px;padding:.7rem .8rem;flex-wrap:wrap}
          .vf-rubro-tx{flex:1 1 190px;min-width:0}
          .vf-rubro-tx b{display:block;font-size:.84rem;color:var(--vf-tx);margin-bottom:.2rem}
          .vf-rubro-tx .veh-fecha{color:var(--vf-tx);font-size:.82rem}
          .vf-rubro-bt{display:flex;gap:.4rem;flex-wrap:wrap}
          .vf-btn{display:inline-flex;align-items:center;gap:.35rem;border:1px solid transparent;border-radius:999px;padding:.4rem .85rem;font-size:.75rem;font-weight:700;color:#fff;background:linear-gradient(135deg,#12304f,#1f5f99);white-space:nowrap}
          .vf-btn:hover{filter:brightness(1.12)}
          .vf-btn.is-claro{color:var(--vf-marino);background:var(--vf-card);border-color:var(--vf-bd)}
          .vf-nada{margin:0;padding:1.1rem 0;text-align:center;font-size:.82rem;color:var(--vf-mu)}.vf-nada i{margin-right:.45rem;opacity:.6}
          .vf-linea{list-style:none;margin:0;padding:0}
          .vf-linea li{position:relative;display:flex;gap:.8rem;padding-bottom:.8rem}
          .vf-linea li:last-child{padding-bottom:0}
          .vf-linea li:not(:last-child)::before{content:'';position:absolute;left:15px;top:34px;bottom:2px;width:2px;background:var(--vf-bd)}
          .vf-punto{flex:none;width:32px;height:32px;border-radius:50%;display:grid;place-items:center;font-size:.76rem;color:#fff;background:#0f766e}
          .is-correctivo .vf-punto{background:#b45309}
          .vf-mant{flex:1;min-width:0;background:var(--vf-suave);border-radius:12px;padding:.65rem .8rem}
          .vf-mant-h{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
          .vf-mant-h > b{font-size:.84rem;color:var(--vf-tx)}
          .vf-mant-h .vf-der{display:inline-flex;align-items:center;gap:.25rem}
          .vf-mant p{margin:.3rem 0 0;font-size:.84rem;color:var(--vf-tx)}
          .vf-mant-x{display:flex;flex-wrap:wrap;gap:.2rem .95rem;font-size:.75rem;color:var(--vf-mu)}
          .vf-mant-x span{margin-top:.4rem}.vf-mant-x i{margin-right:.35rem;opacity:.75}
          .vf-mant .btn{display:inline-flex;align-items:center;justify-content:center;gap:.3rem;min-width:28px;height:28px;min-height:0;margin:0;padding:0 .5rem!important;font-size:.74rem;font-weight:700;line-height:1;color:var(--vf-acero);background:var(--vf-card);border:1px solid var(--vf-bd)}
          .vf-mant .btn:hover{border-color:var(--vf-acero)}.vf-mant .btn-outline-primary{color:#c2410c}.vf-mant .btn-outline-warning{color:var(--vf-mu)}
          .vf-borrar:hover{background:#fdeeee;color:#b91c1c}
          .vc{height:100%;display:flex;flex-direction:column;overflow:hidden;cursor:pointer;background:var(--vf-card);border:1px solid var(--vf-bd);border-radius:18px;box-shadow:0 1px 2px rgba(15,23,42,.05);transition:transform .18s,box-shadow .18s}
          .vc:hover{transform:translateY(-3px);box-shadow:0 18px 36px -18px rgba(11,27,51,.45)}
          .vc.is-ojo{border-color:#e6b95c}.vc.is-mal{border-color:#e08a8a}
          .vc-foto{position:relative;height:184px;overflow:hidden;display:grid;place-items:center;background:linear-gradient(135deg,#0b1b33,#12304f 55%,var(--t))}
          .vc-foto img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transition:transform .35s}
          .vc:hover .vc-foto img{transform:scale(1.04)}
          .vc-ic{font-size:4.2rem;color:rgba(255,255,255,.2)}
          .vc-foto .vf-cod{position:absolute;left:12px;bottom:12px;font-size:.74rem}
          .vc-foto .veh-estado{position:absolute;right:12px;top:12px;box-shadow:0 2px 8px rgba(0,0,0,.18)}
          .vc-tx{flex:1;display:flex;flex-direction:column;gap:.6rem;padding:.9rem 1rem 1rem}
          .vc-h{display:flex;justify-content:space-between;align-items:flex-start;gap:.6rem}
          .vc-h h6{margin:0;font-size:1rem;font-weight:800;color:var(--vf-tx);line-height:1.2}
          .vc-h small{font-size:.77rem;color:var(--vf-mu)}
          .vc-datos{display:flex;flex-wrap:wrap;gap:.2rem .9rem;font-size:.77rem;color:var(--vf-mu)}.vc-datos i{margin-right:.35rem;opacity:.7}
          .vc-pie{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:.5rem;border-top:1px solid var(--vf-bd);padding-top:.7rem}
          .vc-pie small{margin-right:.4rem;font-size:.74rem;color:var(--vf-mu)}
          .vc-pie button{min-height:0;border:0;background:none;padding:.2rem 0;font-size:.8rem;font-weight:800;color:var(--vf-acero);white-space:nowrap}
          .vc-pie button i{margin-left:.4rem;font-size:.7rem;transition:transform .18s}.vc:hover .vc-pie button i{transform:translateX(3px)}
          @media (max-width:767.98px){
            #veh-detail-modal .modal-dialog{margin:0;max-width:none;height:100%;max-height:none}
            #veh-detail-modal .modal-content{border-radius:0!important;height:100%;max-height:none}
            .vf-hero{height:230px}.vf-hero-tx{left:16px;right:130px;bottom:14px}.vf-hero h4{font-size:1.3rem}.vf-hero p{font-size:.78rem}
            .vf-placa{right:14px;bottom:16px;font-size:.9rem;padding:.3rem .5rem .38rem}.vf-ampliar{left:12px;top:12px}
            .vf-cuerpo{padding:.8rem .75rem 1.1rem}
            .vf-semaforo{grid-template-columns:1fr 1fr;gap:.55rem}.vf-sem{gap:.5rem;padding:.7rem .6rem .85rem}.vf-sem-ic{width:30px;height:30px}.vf-sem-tx b{font-size:.82rem;white-space:nowrap}.vf-cols,.vf-card dl.is-fila{grid-template-columns:1fr}
            .vf-rubro-bt{width:100%}.vf-rubro-bt .vf-btn{flex:1;justify-content:center}
          }
          @media (prefers-reduced-motion:reduce){.vc,.vc-foto img,.vc-pie button i{transition:none}.vc:hover,.vc:hover .vc-foto img{transform:none}}
          #veh-docs-modal{z-index:1060}
          #veh-pdf-modal{z-index:1070}
          .modal-backdrop.show ~ .modal-backdrop.show{z-index:1057}
          .modal-backdrop.show ~ .modal-backdrop.show ~ .modal-backdrop.show{z-index:1065}
          .veh-rubro{border:1px solid #e9ecef;border-radius:12px;padding:12px 14px;background:#fff}
          .veh-rubro + .veh-rubro{margin-top:12px}
        </style>`);
    }

    function ensureDocsModal() {
        ensureDocsStyles();
        if (document.getElementById('veh-docs-modal')) return;
        document.body.insertAdjacentHTML('beforeend', `
          <div class="modal fade" id="veh-docs-modal" tabindex="-1" aria-labelledby="veh-docs-title">
            <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
              <div class="modal-content rounded-4 border-0">
                <div class="modal-header text-white" style="background:linear-gradient(135deg,#0a1f44,#1a3a6e);">
                  <div class="min-w-0">
                    <h6 id="veh-docs-title" class="modal-title mb-0"></h6>
                    <small id="veh-docs-sub" class="text-white-50 d-block text-truncate"></small>
                  </div>
                  <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button>
                </div>
                <div class="modal-body">
                  <div id="veh-docs-form-wrap"></div>
                  <div id="veh-docs-list"></div>
                </div>
              </div>
            </div>
          </div>`);
        // Si la ficha del vehículo sigue abierta debajo, que siga sin desplazar la página.
        document.getElementById('veh-docs-modal').addEventListener('hidden.bs.modal', () => {
            if (document.querySelector('.modal.show')) document.body.classList.add('modal-open');
        });
    }

    function docsListHTML(vehId, tipo) {
        if (state.docsError) {
            return `<div class="alert alert-warning small mb-0"><i class="fas fa-database me-2"></i>${escapeHtml(state.docsError)}</div>`;
        }
        const lista = listaDe(vehId, tipo);
        if (!lista.length) {
            return `<div class="text-center text-muted py-4"><i class="fas ${DOC_TIPOS[tipo].icon} fa-2x mb-2 opacity-50"></i><div class="small">Aún no hay registros.</div></div>`;
        }
        return `
          <div class="table-responsive">
            <table class="table table-sm align-middle mb-0">
              <thead class="table-light"><tr>
                <th style="width:150px;">Fecha</th><th>Documento</th><th>Notas</th><th class="text-end" style="width:150px;">PDF / registro</th>
              </tr></thead>
              <tbody>${lista.map(d => `
                <tr>
                  <td>${fechaDocHTML(d, tipo, false)}</td>
                  <td>${d.pdf_path
                        ? `<button type="button" class="btn btn-link btn-sm p-0 text-start text-decoration-none" onclick="window.vehiculosModule.${d.origen === 'mant' ? 'viewMantPdf' : 'viewDocPdf'}('${d.id}')">
                             <i class="fas fa-file-pdf text-danger me-1"></i>${escapeHtml(d.pdf_nombre || 'documento.pdf')}</button>`
                        : '<span class="text-muted small">Sin PDF</span>'}
                      ${d.creado_por ? `<div class="text-muted" style="font-size:.7rem;">Subió: ${escapeHtml(d.creado_por)}</div>` : ''}</td>
                  <td class="small text-muted">${escapeHtml(d.notas || d.descripcion || '')}</td>
                  <td class="text-end text-nowrap">
                    ${pdfAccionesHTML(d.origen === 'mant' ? 'mant' : 'doc', d)}
                    ${state.isAdmin && d.origen === 'doc' ? `<button type="button" class="btn btn-sm btn-outline-danger rounded-pill py-0 px-2" onclick="window.vehiculosModule.deleteDoc('${d.id}')" title="Eliminar el registro completo"><i class="fas fa-trash-alt"></i></button>` : ''}
                  </td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>`;
    }

    function docsFormHTML(vehId, tipo) {
        if (!state.isAdmin || state.docsError) return '';
        const cfg = DOC_TIPOS[tipo];
        const hoy = hoyISO();
        const ultima = tipo === 'verificacion' ? principalDe(vehId, 'verificacion') : null;
        const aviso = ultima ? (() => {
            const e = estadoVerificacion(ultima);
            return `<div class="small mb-2 ${e.vencida ? 'text-danger' : 'text-muted'}"><i class="fas fa-info-circle me-1"></i>Última verificación: ${formatDate(ultima.fecha)} · ${e.vencida ? 'vencida desde' : 'vigente hasta'} ${formatDate(e.vence)} (semestral).</div>`;
        })() : '';
        return `
          <form id="veh-docs-form" class="border rounded-3 p-3 mb-3 bg-light" novalidate>
            <div class="fw-semibold small mb-2"><i class="fas fa-plus-circle me-1 text-primary"></i>${tipo === 'verificacion' ? 'Registrar verificación' : 'Registrar cambio de neumáticos'}</div>
            ${aviso}
            <div class="row g-2 align-items-end">
              <div class="col-sm-4">
                <label class="form-label small mb-1" for="veh-doc-fecha">Fecha en que se realizó *</label>
                <input type="date" class="form-control form-control-sm" id="veh-doc-fecha" required
                       value="${hoy}" ${cfg.fechaFutura ? '' : `max="${hoy}"`}>
              </div>
              <div class="col-sm-8">
                <label class="form-label small mb-1" for="veh-doc-pdf">${tipo === 'verificacion' ? 'PDF del certificado de verificación' : 'PDF (factura, orden de servicio…)'} ${cfg.pdfObligatorio ? '*' : '(opcional)'} · máx. 10 MB</label>
                <input type="file" class="form-control form-control-sm" id="veh-doc-pdf" accept="application/pdf,.pdf">
              </div>
              <div class="col-12">
                <input type="text" class="form-control form-control-sm" id="veh-doc-notas" maxlength="300"
                       placeholder="${tipo === 'verificacion' ? 'Notas (opcional): holograma, folio, verificentro…' : 'Notas (opcional): cuántas llantas, medida, marca, kilometraje…'}">
              </div>
              <div class="col-12 d-flex align-items-center gap-2">
                <span id="veh-doc-error" class="small text-danger flex-grow-1"></span>
                <button type="submit" class="btn btn-sm btn-primary rounded-pill px-3" id="veh-doc-guardar">
                  <i class="fas fa-save me-1"></i>Guardar
                </button>
              </div>
            </div>
          </form>`;
    }

    function openDocsModal(vehId, tipo) {
        if (tipo === 'mant_realizado') return openMantModal(vehId); // vive en el historial de mantenimientos
        const v = state.all.find(x => x.id === vehId);
        const cfg = DOC_TIPOS[tipo];
        if (!v || !cfg) return;
        ensureDocsModal();
        state.docsVehId = vehId;
        state.docsTipo = tipo;
        document.getElementById('veh-docs-title').innerHTML = `<i class="fas ${cfg.icon} me-2"></i>${cfg.label}`;
        document.getElementById('veh-docs-sub').textContent =
            [v.codigo_aifa, [v.marca, v.submarca].filter(Boolean).join(' '), v.placas].filter(Boolean).join(' · ');
        document.getElementById('veh-docs-form-wrap').innerHTML = docsFormHTML(vehId, tipo);
        document.getElementById('veh-docs-list').innerHTML = docsListHTML(vehId, tipo);
        const form = document.getElementById('veh-docs-form');
        if (form) form.addEventListener('submit', e => { e.preventDefault(); saveDoc(); });
        bootstrap.Modal.getOrCreateInstance(document.getElementById('veh-docs-modal')).show();
    }

    async function esPdf(file) {
        const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
        return String.fromCharCode(...head) === '%PDF-';
    }

    /** Revisa el PDF elegido. Devuelve el texto del problema o '' si está bien. */
    async function problemaPdf(file) {
        if (!(file.type === 'application/pdf' || /\.pdf$/i.test(file.name || ''))) return 'Solo se permiten archivos PDF.';
        if (file.size > DOC_MAX_BYTES) return 'El PDF no debe superar 10 MB.';
        if (!(await esPdf(file))) return 'El archivo no es un PDF válido.';
        return '';
    }

    async function subirPdf(supabase, vehId, tipo, file) {
        const safeName = file.name.replace(/\.pdf$/i, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'documento';
        const path = `documentos/${vehId}/${tipo}/${Date.now()}-${safeName}.pdf`;
        const { error } = await supabase.storage
            .from('vehiculos-resguardos')
            .upload(path, file, { upsert: false, contentType: 'application/pdf' });
        if (error) throw error;
        return path;
    }

    const quienSoy = () => (sessionStorage.getItem('user_fullname') || sessionStorage.getItem('currentUser') || '').slice(0, 120) || null;

    async function saveDoc() {
        const vehId = state.docsVehId;
        const tipo = state.docsTipo;
        const cfg = DOC_TIPOS[tipo];
        const errEl = document.getElementById('veh-doc-error');
        const btn = document.getElementById('veh-doc-guardar');
        const fecha = document.getElementById('veh-doc-fecha')?.value || '';
        const file = document.getElementById('veh-doc-pdf')?.files?.[0] || null;
        const notas = (document.getElementById('veh-doc-notas')?.value || '').trim().slice(0, 300);
        const fallar = msg => { if (errEl) errEl.textContent = msg; };

        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return fallar('Indica la fecha.');
        if (!cfg.fechaFutura && fecha > hoyISO()) return fallar('La fecha no puede ser futura.');
        if (cfg.pdfObligatorio && !file) return fallar('Adjunta el PDF.');
        if (file) {
            const p = await problemaPdf(file);
            if (p) return fallar(p);
        }
        fallar('');
        if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Guardando…'; }

        let path = null;
        try {
            const supabase = await window.ensureSupabaseClient();
            if (file) path = await subirPdf(supabase, vehId, tipo, file);
            const payload = {
                vehiculo_id: vehId,
                tipo,
                fecha,
                pdf_path: path,
                pdf_nombre: file ? file.name.slice(0, 200) : null,
                notas: notas || null,
                creado_por: quienSoy()
            };
            const { data, error } = await supabase.from('vehiculo_documentos').insert(payload).select('*').single();
            if (error) {
                if (path) supabase.storage.from('vehiculos-resguardos').remove([path]).catch(() => {});
                throw error;
            }
            state.docs.push(data);
            refreshDocCell(vehId, tipo);
            openDocsModal(vehId, tipo);
            showToast(`${cfg.corto} guardado ✓`, 'success');
        } catch (err) {
            console.error('[vehiculos] saveDoc error:', err);
            fallar('No se pudo guardar: ' + (err.message || err));
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-save me-1"></i>Guardar'; }
        }
    }

    async function deleteDoc(docId) {
        const d = state.docs.find(x => x.id === docId);
        if (!d) return;
        const cfg = DOC_TIPOS[d.tipo];
        if (!confirm(`¿Eliminar el registro de ${cfg.corto.toLowerCase()} del ${formatDate(d.fecha)}${d.pdf_nombre ? ` y su PDF "${d.pdf_nombre}"` : ''}?\nEsta acción no se puede deshacer.`)) return;
        try {
            const supabase = await window.ensureSupabaseClient();
            const { error } = await supabase.from('vehiculo_documentos').delete().eq('id', docId);
            if (error) throw error;
            if (d.pdf_path) await supabase.storage.from('vehiculos-resguardos').remove([d.pdf_path]).catch(() => {});
            state.docs = state.docs.filter(x => x.id !== docId);
            refreshDocCell(d.vehiculo_id, d.tipo);
            if (state.docsVehId === d.vehiculo_id && state.docsTipo === d.tipo && document.getElementById('veh-docs-list')) {
                document.getElementById('veh-docs-list').innerHTML = docsListHTML(d.vehiculo_id, d.tipo);
            }
            showToast('Registro eliminado', 'success');
        } catch (err) {
            console.error('[vehiculos] deleteDoc error:', err);
            showToast('No se pudo eliminar: ' + (err.message || err), 'danger');
        }
    }

    // ── PDF de un registro ya guardado: adjuntar, reemplazar o quitar ──
    // kind: 'doc' (vehiculo_documentos) | 'mant' (vehiculo_mantenimientos)
    function registroDe(kind, id) {
        return kind === 'mant' ? state.mants.find(x => x.id === id) : state.docs.find(x => x.id === id);
    }

    function pdfAccionesHTML(kind, row) {
        const ver = row.pdf_path
            ? `<button type="button" class="btn btn-sm btn-outline-primary rounded-pill py-0 px-2" title="Ver PDF: ${escapeHtml(row.pdf_nombre || 'documento.pdf')}"
                       onclick="window.vehiculosModule.${kind === 'mant' ? 'viewMantPdf' : 'viewDocPdf'}('${row.id}')"><i class="fas fa-file-pdf"></i></button>`
            : '';
        if (!state.isAdmin) return ver || '<span class="text-muted small">—</span>';
        const inputId = `veh-pdf-in-${kind}-${row.id}`;
        const subir = `<label for="${inputId}" class="btn btn-sm btn-outline-secondary rounded-pill py-0 px-2 mb-0"
                              title="${row.pdf_path ? 'Reemplazar por otro PDF' : 'Adjuntar PDF'}" style="cursor:pointer;">
                         <i class="fas ${row.pdf_path ? 'fa-arrows-rotate' : 'fa-paperclip'}"></i>${row.pdf_path ? '' : ' Adjuntar'}</label>
                       <input type="file" id="${inputId}" class="d-none" accept="application/pdf,.pdf"
                              onchange="window.vehiculosModule.attachPdf('${kind}','${row.id}',this)">`;
        const quitar = row.pdf_path
            ? `<button type="button" class="btn btn-sm btn-outline-warning rounded-pill py-0 px-2" title="Quitar este PDF (el registro se queda)"
                       onclick="window.vehiculosModule.removePdf('${kind}','${row.id}')"><i class="fas fa-file-circle-xmark"></i></button>`
            : '';
        return `<span class="d-inline-flex align-items-center gap-1">${ver}${subir}${quitar}</span>`;
    }

    function despuesDeCambiarPdf(kind, row) {
        const tipo = kind === 'mant' ? 'mant_realizado' : row.tipo;
        refreshDocCell(row.vehiculo_id, tipo === 'mant_realizado' || kind === 'mant' ? 'mant_realizado' : tipo);
        if (document.getElementById('veh-docs-modal')?.classList.contains('show') && state.docsVehId === row.vehiculo_id) {
            document.getElementById('veh-docs-list').innerHTML = docsListHTML(row.vehiculo_id, state.docsTipo);
        }
    }

    const faltaSqlPdf = err => /veh_docs_pdf_chk|violates check constraint|pdf_path|pdf_nombre/i.test(err?.message || '');

    async function attachPdf(kind, id, input) {
        const row = registroDe(kind, id);
        const file = input?.files?.[0] || null;
        if (input) input.value = '';
        if (!row || !file || !state.isAdmin) return;
        const problema = await problemaPdf(file);
        if (problema) { showToast(problema, 'danger'); return; }
        const anterior = row.pdf_path;
        const carpeta = kind === 'mant' ? 'mant_realizado' : row.tipo;
        let path = null;
        try {
            const supabase = await window.ensureSupabaseClient();
            path = await subirPdf(supabase, row.vehiculo_id, carpeta, file);
            const cambios = { pdf_path: path, pdf_nombre: file.name.slice(0, 200) };
            const { error } = await supabase.from(kind === 'mant' ? 'vehiculo_mantenimientos' : 'vehiculo_documentos').update(cambios).eq('id', id);
            if (error) {
                supabase.storage.from('vehiculos-resguardos').remove([path]).catch(() => {});
                throw error;
            }
            if (anterior) supabase.storage.from('vehiculos-resguardos').remove([anterior]).catch(() => {});
            Object.assign(row, cambios);
            despuesDeCambiarPdf(kind, row);
            showToast(anterior ? 'PDF reemplazado ✓' : 'PDF adjuntado ✓', 'success');
        } catch (err) {
            console.error('[vehiculos] attachPdf error:', err);
            showToast('No se pudo guardar el PDF: ' + (faltaSqlPdf(err) && kind === 'mant'
                ? 'falta correr db/vehiculo_mantenimientos_pdf.sql en Supabase.' : (err.message || err)), 'danger');
        }
    }

    async function removePdf(kind, id) {
        const row = registroDe(kind, id);
        if (!row?.pdf_path || !state.isAdmin) return;
        if (!confirm(`¿Quitar el PDF "${row.pdf_nombre || 'documento.pdf'}" del registro del ${formatDate(String(row.fecha).slice(0, 10))}?\nEl registro y su fecha se quedan; el archivo se borra.`)) return;
        try {
            const supabase = await window.ensureSupabaseClient();
            const { error } = await supabase.from(kind === 'mant' ? 'vehiculo_mantenimientos' : 'vehiculo_documentos')
                .update({ pdf_path: null, pdf_nombre: null }).eq('id', id);
            if (error) throw error;
            const anterior = row.pdf_path;
            await supabase.storage.from('vehiculos-resguardos').remove([anterior]).catch(() => {});
            row.pdf_path = null;
            row.pdf_nombre = null;
            despuesDeCambiarPdf(kind, row);
            showToast('PDF quitado', 'success');
        } catch (err) {
            console.error('[vehiculos] removePdf error:', err);
            showToast('No se pudo quitar el PDF: ' + (faltaSqlPdf(err) && kind === 'doc'
                ? 'falta correr db/vehiculo_documentos_neumaticos.sql en Supabase.' : (err.message || err)), 'danger');
        }
    }

    function viewDocPdf(docId) {
        const d = state.docs.find(x => x.id === docId);
        if (!d?.pdf_path) return;
        const v = state.all.find(x => x.id === d.vehiculo_id);
        return openPdfViewer({
            vehId: d.vehiculo_id,
            path: d.pdf_path,
            nombre: d.pdf_nombre || 'documento.pdf',
            meta: `${v?.codigo_aifa || ''} · ${DOC_TIPOS[d.tipo].corto} · ${formatDate(d.fecha)}`
        });
    }

    function viewMantPdf(mantId) {
        const m = state.mants.find(x => x.id === mantId);
        if (!m?.pdf_path) return;
        const v = state.all.find(x => x.id === m.vehiculo_id);
        return openPdfViewer({
            vehId: m.vehiculo_id,
            path: m.pdf_path,
            nombre: m.pdf_nombre || 'mantenimiento.pdf',
            meta: `${v?.codigo_aifa || ''} · Mantenimiento ${String(m.tipo || '').toLowerCase()} · ${formatDate(String(m.fecha).slice(0, 10))}`
        });
    }

    // ── Ficha del vehículo: verificación y neumáticos ─────────
    function rubroFichaHTML(vehId, tipo) {
        const cfg = DOC_TIPOS[tipo];
        const lista = listaDe(vehId, tipo);
        const principal = principalDe(vehId, tipo);
        const abrir = `window.vehiculosModule.openDocsModal('${vehId}','${tipo}')`;
        return `
          <div class="vf-rubro">
            <span class="vf-sem-ic"><i class="fas ${cfg.icon}"></i></span>
            <div class="vf-rubro-tx">
              <b>${cfg.label}</b>
              <div>${principal ? `${fechaDocHTML(principal, tipo, false)} ${pdfBtnHTML(principal)}` : '<span class="vf-vacio">Sin registros</span>'}</div>
            </div>
            <div class="vf-rubro-bt">
              ${lista.length ? `<button type="button" class="vf-btn is-claro" onclick="${abrir}"><i class="fas fa-clock-rotate-left"></i>Historial${lista.length > 1 ? ` (${lista.length})` : ''}</button>` : ''}
              ${state.isAdmin ? `<button type="button" class="vf-btn" onclick="${abrir}"><i class="fas fa-plus"></i>${tipo === 'verificacion' ? 'Registrar verificación' : 'Registrar cambio'}</button>` : ''}
            </div>
          </div>`;
    }

    function refreshDetailDocs(vehId) {
        const box = document.getElementById('veh-ficha-rubros');
        if (box && box.dataset.veh === vehId) {
            box.innerHTML = rubroFichaHTML(vehId, 'verificacion') + rubroFichaHTML(vehId, 'neumaticos');
        }
        const lista = document.getElementById('veh-mant-list');
        if (lista && lista.dataset.veh === vehId) lista.innerHTML = mantenimientosListHTML(realizadosDe(vehId));
        const sem = document.getElementById('veh-ficha-semaforo');
        const v = state.all.find(x => x.id === vehId);
        if (sem && v && sem.dataset.veh === vehId) sem.innerHTML = semaforoFichaHTML(v);
    }

    async function loadDocs(supabase) {
        state.docsError = null;
        const { data, error } = await supabase
            .from('vehiculo_documentos')
            .select('id,vehiculo_id,tipo,fecha,pdf_path,pdf_nombre,notas,creado_por,created_at')
            .order('fecha', { ascending: false });
        if (error) {
            console.warn('[vehiculos] vehiculo_documentos:', error.message || error);
            state.docs = [];
            state.docsError = /does not exist|could not find|schema cache/i.test(error.message || '')
                ? 'Falta crear la tabla de documentos: corre db/vehiculo_documentos.sql en Supabase.'
                : 'No se pudieron cargar los documentos de mantenimiento y verificación.';
            return;
        }
        state.docs = data || [];
    }

    async function loadMants(supabase) {
        const { data, error } = await supabase
            .from('vehiculo_mantenimientos')
            .select('*')
            .order('fecha', { ascending: false });
        if (error) {
            console.warn('[vehiculos] vehiculo_mantenimientos:', error.message || error);
            state.mants = [];
            return;
        }
        state.mants = data || [];
    }

    // ── Visor de PDF embebido (modal, sin abrir pestaña nueva) ──
    function ensureViewerUI() {
        if (document.getElementById('veh-pdf-modal')) return;
        document.body.insertAdjacentHTML('beforeend', `
          <div class="modal fade" id="veh-pdf-modal" tabindex="-1" aria-labelledby="veh-pdf-title">
            <div class="modal-dialog modal-dialog-centered">
              <div class="modal-content">
                <div class="modal-header py-2">
                  <div class="min-w-0 overflow-hidden">
                    <h6 id="veh-pdf-title" class="modal-title mb-0 text-truncate">Documento PDF</h6>
                    <small id="veh-pdf-meta" class="text-muted text-truncate d-block"></small>
                  </div>
                  <button class="btn-close flex-shrink-0" data-bs-dismiss="modal" aria-label="Cerrar"></button>
                </div>
                <div class="modal-body p-0 veh-pdf-body">
                  <div class="veh-pdf-toolbar d-flex flex-wrap gap-2 align-items-center p-2 border-bottom bg-light">
                    <button id="veh-pdf-prev" type="button" class="btn btn-sm btn-outline-secondary" title="Página anterior" aria-label="Página anterior" onclick="window.vehiculosModule.viewerPage(-1)"><i class="fas fa-chevron-left"></i></button>
                    <span id="veh-pdf-page-label" class="small text-nowrap">Página 1</span>
                    <button id="veh-pdf-next" type="button" class="btn btn-sm btn-outline-secondary" title="Página siguiente" aria-label="Página siguiente" onclick="window.vehiculosModule.viewerPage(1)"><i class="fas fa-chevron-right"></i></button>
                    <button type="button" class="btn btn-sm btn-outline-secondary" title="Alejar" aria-label="Alejar" onclick="window.vehiculosModule.viewerZoom(-1)"><i class="fas fa-search-minus"></i></button>
                    <span id="veh-pdf-zoom-label" class="small text-nowrap">100%</span>
                    <button type="button" class="btn btn-sm btn-outline-secondary" title="Acercar" aria-label="Acercar" onclick="window.vehiculosModule.viewerZoom(1)"><i class="fas fa-search-plus"></i></button>
                    <button type="button" class="btn btn-sm btn-outline-secondary" onclick="window.vehiculosModule.viewerFit()">Ajustar al ancho</button>
                    <button type="button" class="btn btn-sm btn-outline-secondary" onclick="window.vehiculosModule.viewerFitPage()">Ajustar página</button>
                    <button type="button" class="btn btn-sm btn-outline-secondary" title="Restablecer zoom inicial" onclick="window.vehiculosModule.viewerReset()"><i class="fas fa-rotate-left me-1"></i>Restablecer</button>
                    <button type="button" class="btn btn-sm btn-outline-primary ms-auto" onclick="window.vehiculosModule.viewerOpenTab()"><i class="fas fa-external-link-alt me-1"></i>Otra pestaña</button>
                    <button type="button" class="btn btn-sm btn-primary" onclick="window.vehiculosModule.viewerDownload()"><i class="fas fa-download me-1"></i>Descargar</button>
                  </div>
                  <div id="veh-pdf-stage" tabindex="0" aria-label="Visor PDF desplazable">
                    <div id="veh-pdf-loading" class="position-absolute top-50 start-50 translate-middle text-center text-white">
                      <span class="spinner-border"></span>
                      <div class="small mt-2">Preparando documento…</div>
                    </div>
                    <div id="veh-pdf-canvas-wrap"><canvas id="veh-pdf-canvas" class="d-none" aria-label="Página del documento PDF"></canvas></div>
                    <div id="veh-pdf-fallback" class="alert alert-warning position-absolute top-50 start-50 translate-middle d-none mb-0">
                      No se pudo mostrar el PDF.
                      <button type="button" class="btn btn-sm btn-outline-dark" onclick="window.vehiculosModule.viewerOpenTab()">Abrir en otra pestaña</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>`);
        document.head.insertAdjacentHTML('beforeend', `<style id="veh-pdf-styles">
          #veh-pdf-modal{z-index:1070}
          .modal-backdrop.show ~ .modal-backdrop.show{z-index:1065}
          #veh-pdf-modal .modal-dialog{width:min(1500px,96vw);max-width:none;height:96vh;margin:2vh auto}
          #veh-pdf-modal .modal-content{height:100%;overflow:hidden}
          #veh-pdf-modal .modal-header{flex:0 0 auto}
          #veh-pdf-modal .veh-pdf-body{display:flex;flex-direction:column;min-height:0;overflow:hidden}
          #veh-pdf-modal .veh-pdf-toolbar{flex:0 0 auto;z-index:2}
          #veh-pdf-stage{position:relative;flex:1 1 auto;min-height:0;overflow:auto;background:#525659;overscroll-behavior:contain;touch-action:pan-x pan-y}
          #veh-pdf-canvas-wrap{box-sizing:border-box;display:flex;align-items:center;justify-content:center;min-width:100%;min-height:100%;width:max-content;height:max-content;padding:16px}
          #veh-pdf-canvas{display:block;flex:none;background:#fff;box-shadow:0 2px 12px rgba(0,0,0,.35)}
          #veh-pdf-loading,#veh-pdf-fallback{z-index:3}
          @media(max-width:767.98px){
            #veh-pdf-modal .modal-dialog{width:100vw;max-width:none;height:100vh;height:100dvh;margin:0}
            #veh-pdf-modal .modal-content{border:0;border-radius:0}
            #veh-pdf-modal .modal-header{padding:.5rem .75rem}
            #veh-pdf-modal .veh-pdf-toolbar{padding:.4rem!important;gap:.3rem!important}
            #veh-pdf-modal .veh-pdf-toolbar .btn{padding:.25rem .45rem}
            #veh-pdf-canvas-wrap{padding:8px}
          }
        </style>`);
        document.getElementById('veh-pdf-modal')?.addEventListener('hidden.bs.modal', clearViewer);
        window.addEventListener('resize', () => {
            clearTimeout(state.viewerResizeTimer);
            state.viewerResizeTimer = setTimeout(() => {
                if (state.viewerPdf && document.getElementById('veh-pdf-modal')?.classList.contains('show')) {
                    applyViewerChange(Boolean(state.viewerFitMode));
                }
            }, 150);
        });
    }

    function cancelViewerRender() {
        state.viewerRenderRequest = (state.viewerRenderRequest || 0) + 1;
        try { state.viewerRenderTask?.cancel?.(); } catch (_) { /* noop */ }
        state.viewerRenderTask = null;
    }

    function clearViewer() {
        cancelViewerRender();
        clearTimeout(state.viewerResizeTimer);
        const pdf = state.viewerPdf;
        state.viewerPdf = null;
        state.viewerVehId = null;
        state.viewerPages = null;
        state.viewerPage = 1;
        state.viewerScale = 1;
        state.viewerFitMode = 'page';
        try { pdf?.destroy?.()?.catch?.(() => {}); } catch (_) { /* noop */ }
        const canvas = document.getElementById('veh-pdf-canvas');
        const ctx = canvas?.getContext?.('2d');
        if (canvas) { ctx?.clearRect(0, 0, canvas.width, canvas.height); canvas.width = 0; canvas.height = 0; canvas.classList.add('d-none'); }
        document.getElementById('veh-pdf-loading')?.classList.remove('d-none');
        document.getElementById('veh-pdf-fallback')?.classList.add('d-none');
    }

    function showViewerModal() {
        const el = document.getElementById('veh-pdf-modal');
        const modal = bootstrap.Modal.getOrCreateInstance(el);
        if (el.classList.contains('show')) return Promise.resolve();
        const shown = new Promise(resolve => el.addEventListener('shown.bs.modal', () => alSiguienteCuadro(resolve), { once: true }));
        modal.show();
        return shown;
    }

    // ── Ver PDF de resguardo (visor embebido, URL firmada) ─────
    function viewResguardoPdf(id) {
        const v = state.all.find(x => x.id === id);
        if (!v?.resguardo_pdf_path) return;
        return openPdfViewer({
            vehId: id,
            path: v.resguardo_pdf_path,
            nombre: v.resguardo_pdf_nombre || 'resguardo.pdf',
            meta: `${v.codigo_aifa} · Núm. de resguardo: ${v.numero_resguardo || '—'}`
        });
    }

    // Visor de cualquier PDF de un bucket privado (por omisión, vehiculos-resguardos).
    async function openPdfViewer({ vehId, path, nombre, meta, bucket = 'vehiculos-resguardos' }) {
        const id = vehId;
        ensureViewerUI();

        const request = (state.viewerRequest = (state.viewerRequest || 0) + 1);
        let pdf = null;
        try {
            const supabase = await window.ensureSupabaseClient();
            const { data, error } = await supabase.storage
                .from(bucket)
                .createSignedUrl(path, 300);
            if (error) throw error;
            if (!window.pdfjsLib?.getDocument) throw new Error('El visor PDF no está disponible en este momento.');

            pdf = await window.pdfjsLib.getDocument({ isEvalSupported: false, url: data.signedUrl }).promise;
            if (request !== state.viewerRequest) { pdf.destroy?.(); return; }
            if (!pdf?.numPages) throw new Error('El archivo no contiene páginas PDF legibles.');

            clearViewer();
            state.viewerPdf       = pdf;
            state.viewerVehId     = id;
            state.viewerPage      = 1;
            state.viewerPages     = pdf.numPages;
            state.viewerScale     = 1;
            state.viewerFitMode   = 'page';
            state.viewerSignedUrl = data.signedUrl;
            state.viewerNombre    = nombre;

            const titleEl = document.getElementById('veh-pdf-title');
            const metaEl  = document.getElementById('veh-pdf-meta');
            if (titleEl) titleEl.textContent = nombre || 'Documento PDF';
            if (metaEl)  metaEl.textContent  = meta || '';
            document.getElementById('veh-pdf-fallback')?.classList.add('d-none');
            document.getElementById('veh-pdf-loading')?.classList.remove('d-none');
            updateViewerStatus();

            await showViewerModal();
            if (request !== state.viewerRequest) return;
            await applyViewerChange(true);
        } catch (err) {
            console.error('[vehiculos] openPdfViewer error:', err);
            if (request === state.viewerRequest) {
                if (state.viewerVehId) {
                    showActiveViewerError(err);
                } else {
                    if (pdf && state.viewerPdf !== pdf) { try { pdf.destroy?.(); } catch (_) { /* noop */ } }
                    clearViewer();
                    showToast('No se pudo abrir el PDF: ' + (err.message || err), 'danger');
                }
            }
        }
    }

    function viewerFitScale(baseViewport, mode) {
        const stage = document.getElementById('veh-pdf-stage');
        const padding = window.innerWidth < 768 ? 16 : 32;
        const availableWidth  = Math.max(1, stage.clientWidth  - padding - 2);
        const availableHeight = Math.max(1, stage.clientHeight - padding - 2);
        const widthScale = availableWidth / baseViewport.width;
        return Math.max(.1, mode === 'width' ? widthScale : Math.min(widthScale, availableHeight / baseViewport.height));
    }

    function updateViewerStatus() {
        const pageLabel = document.getElementById('veh-pdf-page-label');
        const zoomLabel = document.getElementById('veh-pdf-zoom-label');
        if (pageLabel) pageLabel.textContent = `Página ${state.viewerPage}${state.viewerPages ? ` de ${state.viewerPages}` : ''}`;
        if (zoomLabel) zoomLabel.textContent = `${Math.round((state.viewerScale || 1) * 100)}%`;
        const prevBtn = document.getElementById('veh-pdf-prev');
        const nextBtn = document.getElementById('veh-pdf-next');
        if (prevBtn) prevBtn.disabled = state.viewerPage <= 1;
        if (nextBtn) nextBtn.disabled = !state.viewerPages || state.viewerPage >= state.viewerPages;
    }

    async function refreshViewer(recalculateFit = false) {
        if (!state.viewerPdf) return;
        cancelViewerRender();
        const request = state.viewerRenderRequest;
        const pdf = state.viewerPdf;
        state.viewerPage = Math.min(state.viewerPages, Math.max(1, state.viewerPage));
        updateViewerStatus();
        document.getElementById('veh-pdf-loading')?.classList.remove('d-none');
        document.getElementById('veh-pdf-fallback')?.classList.add('d-none');

        try {
            const page = await pdf.getPage(state.viewerPage);
            if (request !== state.viewerRenderRequest || pdf !== state.viewerPdf) return;
            const base = page.getViewport({ scale: 1 });
            if (recalculateFit) state.viewerScale = viewerFitScale(base, state.viewerFitMode || 'page');
            state.viewerScale = Math.min(4, Math.max(.1, state.viewerScale));

            const cssViewport    = page.getViewport({ scale: state.viewerScale });
            const outputScale    = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
            const renderViewport = page.getViewport({ scale: state.viewerScale * outputScale });
            const canvas  = document.getElementById('veh-pdf-canvas');
            const context = canvas.getContext('2d', { alpha: false });
            canvas.width  = Math.ceil(renderViewport.width);
            canvas.height = Math.ceil(renderViewport.height);
            canvas.style.width  = `${cssViewport.width}px`;
            canvas.style.height = `${cssViewport.height}px`;

            const task = page.render({ canvasContext: context, viewport: renderViewport });
            state.viewerRenderTask = task;
            await task.promise;
            if (request !== state.viewerRenderRequest || pdf !== state.viewerPdf) return;
            state.viewerRenderTask = null;
            canvas.classList.remove('d-none');
            document.getElementById('veh-pdf-loading')?.classList.add('d-none');
            updateViewerStatus();
            const stage = document.getElementById('veh-pdf-stage');
            alSiguienteCuadro(() => stage.scrollTo({ top: 0, left: Math.max(0, (stage.scrollWidth - stage.clientWidth) / 2), behavior: 'auto' }));
        } catch (err) {
            if (err?.name === 'RenderingCancelledException' || request !== state.viewerRenderRequest) return;
            state.viewerRenderTask = null;
            throw err;
        }
    }

    function showActiveViewerError(err) {
        const canvas   = document.getElementById('veh-pdf-canvas');
        const fallback = document.getElementById('veh-pdf-fallback');
        cancelViewerRender();
        canvas?.classList.add('d-none');
        document.getElementById('veh-pdf-loading')?.classList.add('d-none');
        if (fallback) {
            fallback.innerHTML = `No se pudo mostrar el PDF. ${escapeHtml(err?.message || '')}
              <button type="button" class="btn btn-sm btn-outline-dark" onclick="window.vehiculosModule.viewerOpenTab()">Abrir en otra pestaña</button>`;
            fallback.classList.remove('d-none');
        }
        showToast('No se pudo mostrar el PDF: ' + (err?.message || err), 'danger');
    }

    async function applyViewerChange(recalculateFit = false) {
        try { await refreshViewer(recalculateFit); }
        catch (err) { showActiveViewerError(err); }
    }

    async function viewerPage(delta) {
        const next = Math.min(state.viewerPages || 1, Math.max(1, state.viewerPage + delta));
        if (next === state.viewerPage) return;
        state.viewerPage = next;
        await applyViewerChange(false);
    }

    async function viewerZoom(direction) {
        state.viewerFitMode = null;
        state.viewerScale = Math.min(4, Math.max(.1, (state.viewerScale || 1) * (direction > 0 ? 1.15 : 1 / 1.15)));
        await applyViewerChange(false);
    }

    async function viewerFit()     { state.viewerFitMode = 'width'; await applyViewerChange(true); }
    async function viewerFitPage() { state.viewerFitMode = 'page';  await applyViewerChange(true); }
    async function viewerReset()   { state.viewerFitMode = 'page';  await applyViewerChange(true); }

    function viewerOpenTab() {
        if (!state.viewerVehId || !state.viewerSignedUrl) return;
        const opened = window.open(state.viewerSignedUrl, '_blank', 'noopener');
        if (opened === null) showToast('El navegador bloqueó la nueva pestaña.', 'warning');
    }

    function viewerDownload() {
        if (!state.viewerVehId || !state.viewerSignedUrl) return;
        const a = document.createElement('a');
        a.href = state.viewerSignedUrl;
        a.download = state.viewerNombre || 'documento.pdf';
        a.rel = 'noopener';
        a.click();
    }

    // ── Vista previa al pasar el mouse sobre el ícono de PDF ────
    function ensureResguardoPreviewEl() {
        let el = document.getElementById('veh-resguardo-preview');
        if (!el) {
            el = document.createElement('div');
            el.id = 'veh-resguardo-preview';
            el.style.cssText = 'position:fixed;z-index:3000;display:none;background:#fff;'
                + 'border:1px solid rgba(0,0,0,.15);border-radius:10px;'
                + 'box-shadow:0 10px 30px rgba(0,0,0,.25);padding:8px;pointer-events:none;';
            el.innerHTML = `<div id="veh-resguardo-preview-body"
                                  class="d-flex align-items-center justify-content-center"
                                  style="width:200px;height:260px;"></div>`;
            document.body.appendChild(el);
        }
        return el;
    }

    function positionResguardoPreview(el, evt) {
        const margin = 14;
        const w = el.offsetWidth  || 216;
        const h = el.offsetHeight || 276;
        let x = evt.clientX + margin;
        let y = evt.clientY + margin;
        if (x + w > window.innerWidth)  x = evt.clientX - w - margin;
        if (y + h > window.innerHeight) y = window.innerHeight - h - margin;
        el.style.left = `${Math.max(margin, x)}px`;
        el.style.top  = `${Math.max(margin, y)}px`;
    }

    async function showResguardoPreview(evt, id) {
        const v = state.all.find(x => x.id === id);
        if (!v?.resguardo_pdf_path) return;

        const el   = ensureResguardoPreviewEl();
        const body = document.getElementById('veh-resguardo-preview-body');
        el.style.display = 'block';
        positionResguardoPreview(el, evt);

        const cacheKey = `${id}:${v.resguardo_pdf_path}`;
        const cached = resguardoPreviewCache.get(cacheKey);
        if (cached) {
            body.innerHTML = `<img src="${cached}" alt="Vista previa del PDF" style="max-width:100%;max-height:100%;border-radius:6px;box-shadow:0 1px 4px rgba(0,0,0,.15);">`;
            positionResguardoPreview(el, evt);
            return;
        }

        body.innerHTML = '<span class="spinner-border spinner-border-sm text-muted"></span>';
        const token = `${id}:${Date.now()}`;
        state.previewRequest = token;
        try {
            if (!window.pdfjsLib?.getDocument) throw new Error('PDF.js no está disponible.');
            const supabase = await window.ensureSupabaseClient();
            const { data, error } = await supabase.storage
                .from('vehiculos-resguardos')
                .createSignedUrl(v.resguardo_pdf_path, 120);
            if (error) throw error;

            const pdf   = await window.pdfjsLib.getDocument({ isEvalSupported: false, url: data.signedUrl }).promise;
            const page  = await pdf.getPage(1);
            const base  = page.getViewport({ scale: 1 });
            const scale = 200 / base.width;
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width  = viewport.width;
            canvas.height = viewport.height;
            await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: '#fff' }).promise;
            const src = canvas.toDataURL('image/jpeg', .85);
            pdf.destroy?.();

            resguardoPreviewCache.set(cacheKey, src);
            if (state.previewRequest === token) {
                body.innerHTML = `<img src="${src}" alt="Vista previa del PDF" style="max-width:100%;max-height:100%;border-radius:6px;box-shadow:0 1px 4px rgba(0,0,0,.15);">`;
                positionResguardoPreview(el, evt);
            }
        } catch (err) {
            console.error('[vehiculos] showResguardoPreview error:', err);
            if (state.previewRequest === token) {
                body.innerHTML = '<span class="small text-muted text-center px-2">Vista previa no disponible</span>';
            }
        }
    }

    function hideResguardoPreview() {
        const el = document.getElementById('veh-resguardo-preview');
        if (el) el.style.display = 'none';
        state.previewRequest = null;
    }

    // ── Eliminar PDF de resguardo (archivo + referencia en BD) ──
    async function removeResguardoPdf(id) {
        const v = state.all.find(x => x.id === id);
        if (!v?.resguardo_pdf_path) return;
        if (!confirm(`¿Eliminar el PDF adjunto "${v.resguardo_pdf_nombre || 'archivo.pdf'}"?\nEsta acción no se puede deshacer.`)) return;

        try {
            const supabase = await window.ensureSupabaseClient();
            const { error: rmErr } = await supabase.storage
                .from('vehiculos-resguardos')
                .remove([v.resguardo_pdf_path]);
            if (rmErr) throw rmErr;

            const { error } = await supabase
                .from('catalogo_vehiculos')
                .update({ resguardo_pdf_path: null, resguardo_pdf_nombre: null })
                .eq('id', id);
            if (error) throw error;

            v.resguardo_pdf_path = null;
            v.resguardo_pdf_nombre = null;
            const vf = state.filtered.find(x => x.id === id);
            if (vf) { vf.resguardo_pdf_path = null; vf.resguardo_pdf_nombre = null; }

            showToast('PDF de resguardo eliminado', 'warning');

            // Si la celda sigue en modo edición, la redibuja sin el PDF; si no, refresca la vista normal.
            const cell = document.getElementById(`veh-cell-numero_resguardo-${id}`);
            if (cell && document.getElementById(`veh-input-numero_resguardo-${id}`)) {
                editCell(id, 'numero_resguardo');
            } else if (cell) {
                cell.innerHTML = editableCellHTML(v, 'numero_resguardo');
            }
        } catch (err) {
            console.error('[vehiculos] removeResguardoPdf error:', err);
            showToast('Error al eliminar el PDF: ' + (err.message || err), 'danger');
        }
    }

    // ── Placeholder cuando no hay imagen ─────────────────────
    function placeholderHTML(bg, icon, name) {
        return `<div class="w-100 h-100 d-flex flex-column align-items-center justify-content-center"
                     style="background:linear-gradient(135deg,${bg}22,${bg}44);">
                  <i class="fas ${icon} fa-4x" style="color:${bg};opacity:.5;"></i>
                  <span class="small text-muted mt-2">${name}</span>
                </div>`;
    }

    // ── Render principal ──────────────────────────────────────
    function render() {
        const grid    = document.getElementById('veh-grid');
        const table   = document.getElementById('veh-table-body');
        const empty   = document.getElementById('veh-empty');
        const gridWr  = document.getElementById('veh-grid-wrapper');
        const listWr  = document.getElementById('veh-list-wrapper');
        if (!grid) return;

        const data = state.filtered;

        if (!data.length) {
            if (empty) empty.classList.remove('d-none');
            if (grid) grid.innerHTML = '';
            if (table) table.innerHTML = '';
            updateKPIs(state.all);
            return;
        }
        if (empty) empty.classList.add('d-none');

        if (state.view === 'grid') {
            if (gridWr) gridWr.classList.remove('d-none');
            if (listWr) listWr.classList.add('d-none');
            grid.innerHTML = data.map(cardHTML).join('');
        } else {
            if (gridWr) gridWr.classList.add('d-none');
            if (listWr) listWr.classList.remove('d-none');
            if (table) table.innerHTML = data.map(rowHTML).join('');
            fijarEncabezado();
            alSiguienteCuadro(() => moverEncabezado(true));
        }

        updateKPIs(state.all);
    }

    // ── Encabezado flotante: al bajar por la página, los títulos se quedan arriba ──
    // (la tabla se recorre a los lados dentro de su caja, así que un «sticky» normal
    // sólo funcionaría dentro de ella; esta copia sigue al de verdad).
    const alSiguienteCuadro = fn => (window.requestAnimationFrame ? window.requestAnimationFrame(fn) : setTimeout(fn, 16));
    let _flota = null;
    function flotaDe() {
        if (_flota && document.body.contains(_flota)) return _flota;
        _flota = document.createElement('div');
        _flota.id = 'veh-thead-flota';
        _flota.className = 'veh-thead-flota';
        _flota.setAttribute('aria-hidden', 'true');
        _flota.hidden = true;
        _flota.innerHTML = '<table class="table veh-tabla"><thead></thead></table>';
        document.body.appendChild(_flota);
        return _flota;
    }
    function moverEncabezado(reconstruir) {
        const tabla = document.querySelector('#veh-list-wrapper .veh-tabla');
        const caja = tabla && tabla.parentElement;
        const thead = tabla && tabla.tHead;
        const fl = flotaDe();
        const lista = document.getElementById('veh-list-wrapper');
        if (!thead || !lista || lista.classList.contains('d-none') || !tabla.offsetParent) { fl.hidden = true; return; }
        const rT = thead.getBoundingClientRect();
        const rTab = tabla.getBoundingClientRect();
        const mostrar = rT.top < 0 && rTab.bottom > rT.height + 60 && rTab.width > 0;
        if (!mostrar) { fl.hidden = true; return; }
        const rCaja = caja.getBoundingClientRect();
        if (reconstruir || fl.dataset.ancho !== String(Math.round(rTab.width)) || !fl.querySelector('th')) {
            const copia = fl.querySelector('table');
            copia.querySelector('thead').innerHTML = thead.innerHTML;
            const orig = thead.querySelectorAll('th');
            copia.querySelectorAll('th').forEach((th, i) => {
                const w = orig[i] ? orig[i].getBoundingClientRect().width : 0;
                th.style.width = th.style.minWidth = th.style.maxWidth = w + 'px';
            });
            copia.style.width = rTab.width + 'px';
            fl.dataset.ancho = String(Math.round(rTab.width));
        }
        fl.style.left = rCaja.left + 'px';
        fl.style.width = rCaja.width + 'px';
        fl.hidden = false;
        // Igual que la tabla de verdad: mismo corrimiento a los lados y la columna del vehículo en su lugar.
        fl.querySelector('table').style.transform = `translateX(${rTab.left - rCaja.left}px)`;
        const fija = fl.querySelector('th.veh-fija');
        const origFija = thead.querySelector('th.veh-fija');
        if (fija && origFija) {
            fija.style.left = '0px';
            fija.style.left = (origFija.getBoundingClientRect().left - fija.getBoundingClientRect().left) + 'px';
        }
    }
    let _encabezadoListo = false;
    function fijarEncabezado() {
        if (_encabezadoListo) return;
        _encabezadoListo = true;
        let pendiente = false;
        const pedir = () => { if (pendiente) return; pendiente = true; alSiguienteCuadro(() => { pendiente = false; moverEncabezado(false); }); };
        document.addEventListener('scroll', pedir, true);       // la página o cualquier caja (también la de la tabla, a los lados)
        // Al cambiar de sección (el menú cambia la clase «active»), que no se quede encima de otro módulo.
        const sec = document.getElementById('coord-auditoria-section');
        if (sec && window.MutationObserver) new MutationObserver(pedir).observe(sec, { attributes: true, attributeFilter: ['class', 'style'] });
        const lista = document.getElementById('veh-list-wrapper');
        if (lista && window.MutationObserver) new MutationObserver(pedir).observe(lista, { attributes: true, attributeFilter: ['class'] });
        window.addEventListener('resize', () => alSiguienteCuadro(() => moverEncabezado(true)));
    }

    // ── Filtrado ──────────────────────────────────────────────
    function applyFilters() {
        const q     = normalize(document.getElementById('veh-search')?.value || '');
        const tipo  = document.getElementById('veh-filter-tipo')?.value || 'all';
        const est   = document.getElementById('veh-filter-estado')?.value || 'all';
        const comb  = document.getElementById('veh-filter-combustible')?.value || 'all';

        state.filtered = state.all.filter(v => {
            if (tipo !== 'all' && v.tipo_vehiculo !== tipo) return false;
            if (est  !== 'all' && v.estado !== est)         return false;
            if (comb !== 'all' && v.combustible !== comb)   return false;
            if (state.foco && !FOCOS[state.foco].entra(v))  return false;
            if (q) {
                const searchable = [
                    v.codigo_aifa, v.marca, v.submarca, v.tipo_vehiculo,
                    v.placas, v.numero_serie, v.numero_economico, v.color,
                    v.aseguradora, v.area_responsable,
                    v.responsable_nombre, v.numero_resguardo
                ].map(normalize).join(' ');
                if (!searchable.includes(q)) return false;
            }
            return true;
        });
        if (state.foco) {
            const orden = FOCOS[state.foco].orden;
            state.filtered.sort((a, b) => orden(a) - orden(b) || String(a.codigo_aifa).localeCompare(String(b.codigo_aifa)));
        }
        render();
    }

    // ── Cambiar vista ─────────────────────────────────────────
    function setView(mode) {
        state.view = mode;
        const btnGrid = document.getElementById('veh-view-grid');
        const btnList = document.getElementById('veh-view-list');
        if (btnGrid) { btnGrid.classList.toggle('btn-primary', mode === 'grid'); btnGrid.classList.toggle('btn-outline-secondary', mode !== 'grid'); }
        if (btnList) { btnList.classList.toggle('btn-primary', mode === 'list'); btnList.classList.toggle('btn-outline-secondary', mode !== 'list'); }
        render();
    }

    // ── Modal: ficha de detalle ───────────────────────────────
    const MANT_ICONO = { 'Preventivo': 'fa-screwdriver-wrench', 'Correctivo': 'fa-triangle-exclamation' };

    /** Copiar placas, serie o resguardo con un clic. */
    function copiar(btn, texto) {
        const listo = () => {
            const i = btn.querySelector('i');
            if (!i) return;
            i.className = 'fas fa-check';
            btn.classList.add('is-ok');
            setTimeout(() => { i.className = 'far fa-copy'; btn.classList.remove('is-ok'); }, 1400);
        };
        try { navigator.clipboard.writeText(texto).then(listo, () => {}); } catch (_) { /* sin portapapeles */ }
    }

    function verFoto(id) {
        const v = state.all.find(x => x.id === id);
        if (!v || !v.imagen_url) return;
        document.getElementById('veh-foto-grande')?.remove();
        const d = document.createElement('div');
        d.id = 'veh-foto-grande';
        d.className = 'veh-foto-grande';
        d.setAttribute('role', 'dialog');
        d.setAttribute('aria-label', 'Foto del vehículo');
        d.innerHTML = `<img src="${escapeHtml(v.imagen_url)}" alt="${escapeHtml(v.codigo_aifa)}"><button type="button" aria-label="Cerrar la foto"><i class="fas fa-xmark"></i></button>`;
        const tecla = e => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } };
        const cerrar = () => { d.remove(); document.removeEventListener('keydown', tecla, true); };
        d.addEventListener('click', cerrar);
        document.addEventListener('keydown', tecla, true);
        // Dentro de la ficha: así el teclado y el lector de pantalla no salen de ella.
        (document.getElementById('veh-detail-modal') || document.body).appendChild(d);
        d.querySelector('button').focus();
    }

    /** Lo que vence, de un vistazo: póliza, verificación, mantenimiento y neumáticos. */
    function semaforoFichaHTML(v) {
        const tile = (tono, icon, titulo, valor, detalle, pct) => `
          <div class="vf-sem is-${tono}">
            <span class="vf-sem-ic"><i class="fas ${icon}"></i></span>
            <div class="vf-sem-tx"><small>${titulo}</small><b>${valor}</b><span>${detalle}</span></div>
            ${pct == null ? '' : `<i class="vf-sem-bar" aria-hidden="true"><i style="width:${Math.max(3, Math.min(100, Math.round(pct)))}%"></i></i>`}
          </div>`;
        const tono = d => (d < 0 || d <= 7 ? 'mal' : d <= 30 ? 'ojo' : 'ok');
        const dP = daysUntil(v.vigencia_seguro);
        const verif = principalDe(v.id, 'verificacion');
        const eV = estadoVerificacion(verif);
        const mants = realizadosDe(v.id);
        const prox = mants.length && mants[0].proximo_mantenimiento ? String(mants[0].proximo_mantenimiento).slice(0, 10) : null;
        const dM = daysUntil(prox);
        const neum = principalDe(v.id, 'neumaticos');
        return tile(dP === null ? 'nada' : tono(dP), 'fa-shield-halved', 'Póliza de seguro',
                dP === null ? 'Sin vigencia' : plazoTxt(dP), dP === null ? 'No está capturada' : formatDate(v.vigencia_seguro), dP === null ? null : dP / 365 * 100)
            + tile(!eV ? 'nada' : tono(eV.dias), 'fa-clipboard-check', 'Verificación',
                !eV ? 'Sin registro' : plazoTxt(eV.dias), !eV ? 'Aún no se registra' : formatDate(eV.vence), !eV ? null : eV.dias / 183 * 100)
            + tile(dM === null ? 'nada' : tono(dM), 'fa-screwdriver-wrench', 'Próximo mantenimiento',
                dM === null ? 'Sin programar' : dM < 0 ? `Atrasado ${-dM} d` : dM === 0 ? 'Hoy' : dM === 1 ? 'Mañana' : `En ${dM} d`,
                prox ? formatDate(prox) : mants.length ? `Último: ${formatDate(String(mants[0].fecha).slice(0, 10))}` : 'Sin mantenimientos', null)
            + tile(neum ? 'info' : 'nada', 'fa-circle-dot', 'Neumáticos',
                neum ? formatDate(String(neum.fecha).slice(0, 10)) : 'Sin registro', neum ? 'Último cambio' : 'Aún no se registra', null);
    }

    function openDetail(id, foco) {
        const v = state.all.find(x => x.id === id);
        if (!v) return;

        ensureDocsStyles();
        const fullName = [v.marca, v.submarca].filter(Boolean).join(' ');
        const tc       = TYPE_COLOR[v.tipo_vehiculo] || TYPE_COLOR['default'];
        const body     = document.getElementById('veh-detail-body');
        if (!body) return;

        const e = escapeHtml;
        const vacio = '<span class="vf-vacio">Sin capturar</span>';
        const copia = val => `<button type="button" class="vf-copia" data-vf-copia="${e(val)}" title="Copiar" aria-label="Copiar ${e(val)}"><i class="far fa-copy"></i></button>`;
        const dato = (label, html) => `<div class="vf-dato"><dt>${label}</dt><dd>${html || vacio}</dd></div>`;
        const clave = val => (val ? `<span class="vf-mono">${e(val)}</span>${copia(val)}` : '');
        const spec = (icon, label, val) => `<div class="vf-spec"><i class="fas ${icon}"></i><small>${label}</small><b>${val ? e(val) : '—'}</b></div>`;
        const meta = [v.tipo_vehiculo, v.anio_modelo ? `Modelo ${v.anio_modelo}` : '', v.color].filter(Boolean).map(e).join(' · ');
        const icono = `<span class="vf-hero-ic"><i class="fas ${tc.icon}"></i></span>`;

        body.innerHTML = `
          <header class="vf-hero${v.imagen_url ? '' : ' is-sin-foto'}" style="--t:${tc.bg}">
            ${icono}
            ${v.imagen_url ? `<img src="${e(v.imagen_url)}" alt="Foto de ${e(v.codigo_aifa)}">` : ''}
            <div class="vf-hero-tx">
              <div class="vf-hero-chips">
                <span class="vf-cod">${e(v.codigo_aifa)}</span>
                ${statusBadge(v.estado)}
              </div>
              <h4>${e(fullName) || e(v.codigo_aifa)}</h4>
              <p>${meta}</p>
            </div>
            ${v.placas ? `<span class="vf-placa" title="Placas"><small>PLACAS</small>${e(v.placas)}</span>` : ''}
            ${v.imagen_url ? `<button type="button" class="vf-ampliar" onclick="window.vehiculosModule.verFoto('${v.id}')"><i class="fas fa-expand"></i>Ver foto</button>` : ''}
          </header>

          <div class="vf-cuerpo">
            <section class="vf-semaforo" id="veh-ficha-semaforo" data-veh="${v.id}" aria-label="Vencimientos">${semaforoFichaHTML(v)}</section>

            ${gas ? gas.fichaHTML(v) : ''}

            <div class="vf-cols">
              <section class="vf-card">
                <h6><i class="fas fa-id-card"></i>Datos de registro</h6>
                <dl>
                  ${dato('Número de serie', clave(v.numero_serie))}
                  ${dato('Placas', clave(v.placas))}
                  ${dato('No. económico', clave(v.numero_economico))}
                  ${dato('Resguardo', (v.numero_resguardo ? clave(v.numero_resguardo) : '') + (v.resguardo_pdf_path
                        ? `<button type="button" class="vf-pdf" onclick="window.vehiculosModule.viewResguardoPdf('${v.id}')" title="Ver PDF: ${e(v.resguardo_pdf_nombre || 'resguardo.pdf')}"><i class="fas fa-file-pdf"></i>Ver PDF</button>` : ''))}
                </dl>
              </section>

              <section class="vf-card">
                <h6><i class="fas fa-user-shield"></i>A cargo de</h6>
                <div class="vf-resp">
                  <span class="vf-ini">${v.responsable_nombre ? e(iniciales(v.responsable_nombre)) : '<i class="fas fa-user"></i>'}</span>
                  <div><b>${v.responsable_nombre ? e(v.responsable_nombre) : 'Sin responsable'}</b><small>${v.area_responsable ? e(v.area_responsable) : 'Sin área asignada'}</small></div>
                </div>
                <div class="vf-specs">
                  ${spec('fa-gas-pump', 'Combustible', v.combustible)}
                  ${spec('fa-gears', 'Transmisión', v.transmision)}
                  ${spec('fa-users', 'Capacidad', v.capacidad_pasajeros ? `${v.capacidad_pasajeros} personas` : '')}
                </div>
              </section>
            </div>

            <section class="vf-card">
              <h6><i class="fas fa-shield-halved"></i>Seguro vehicular<span class="vf-der">${insuranceBadge(v.vigencia_seguro)}</span></h6>
              <dl class="is-fila">
                ${dato('Aseguradora', v.aseguradora ? e(v.aseguradora) : '')}
                ${dato('Póliza', clave(v.poliza_numero))}
                ${dato('Vigencia', v.vigencia_seguro ? formatDate(v.vigencia_seguro) : '')}
                ${v.poliza_descripcion ? dato('Descripción', e(v.poliza_descripcion)) : ''}
              </dl>
            </section>

            ${v.notas ? `<section class="vf-card vf-notas"><h6><i class="fas fa-note-sticky"></i>Notas</h6><p>${e(v.notas)}</p></section>` : ''}

            <section class="vf-card">
              <h6><i class="fas fa-folder-open"></i>Verificación y neumáticos</h6>
              <div id="veh-ficha-rubros" class="vf-rubros" data-veh="${v.id}">
                ${rubroFichaHTML(v.id, 'verificacion')}${rubroFichaHTML(v.id, 'neumaticos')}
              </div>
            </section>

            <section class="vf-card" id="veh-ficha-mant">
              <h6><i class="fas fa-screwdriver-wrench"></i>Mantenimientos realizados
                ${state.isAdmin ? `<button type="button" class="vf-btn vf-der" onclick="window.vehiculosModule.openMantModal('${v.id}')"><i class="fas fa-plus"></i>Registrar</button>` : ''}
              </h6>
              <div id="veh-mant-list" data-veh="${v.id}">
                <p class="vf-nada"><span class="spinner-border spinner-border-sm me-2"></span>Cargando historial…</p>
              </div>
            </section>
          </div>`;
        body.scrollTop = 0;
        // Al bajar, el nombre del vehículo se queda arriba junto a la ✕.
        const cab = document.querySelector('#veh-detail-modal .modal-header');
        cab?.classList.remove('is-fija');
        body.onscroll = () => cab?.classList.toggle('is-fija', body.scrollTop > (body.querySelector('.vf-hero')?.offsetHeight || 300) - 70);
        body.querySelectorAll('[data-vf-copia]').forEach(b => b.addEventListener('click', () => copiar(b, b.dataset.vfCopia)));
        // Si la foto no carga, queda el ícono del tipo de vehículo.
        body.querySelector('.vf-hero img')?.addEventListener('error', ev => {
            ev.target.parentElement.classList.add('is-sin-foto');
            body.querySelector('.vf-ampliar')?.remove();
            ev.target.remove();
        });

        document.getElementById('veh-detail-title').textContent = `${v.codigo_aifa} · ${fullName}`;

        // Botón editar (solo admin)
        const editBtn = document.getElementById('veh-detail-edit-btn');
        if (editBtn) {
            editBtn.classList.toggle('d-none', !state.isAdmin);
            editBtn.onclick = () => { closeDetailModal(); openFormModal(v.id); };
        }

        const detailEl = document.getElementById('veh-detail-modal');
        const modal = bootstrap.Modal.getOrCreateInstance(detailEl);
        const destino = { mant_realizado: 'veh-ficha-mant', combustible: 'veh-ficha-gas' }[foco];
        if (destino) {
            detailEl.addEventListener('shown.bs.modal', () => {
                document.getElementById(destino)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, { once: true });
        }
        modal.show();
        if (gas) gas.animar();
        loadMantenimientos(v.id);
    }

    // ── Mantenimientos: helpers de presentación ───────────────
    function mantTypeBadge(tipo) {
        return pill({ 'Preventivo': 'ok', 'Correctivo': 'ojo' }[tipo] || 'nada', '', escapeHtml(tipo || '—'));
    }

    function formatMoney(val) {
        if (val === null || val === undefined || val === '') return '—';
        const n = Number(val);
        if (Number.isNaN(n)) return '—';
        return '$' + n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function mantPdfHTML(m) {
        if (!m.pdf_path) return '<span class="text-muted small">—</span>';
        const fn = m.origen === 'doc' ? 'viewDocPdf' : 'viewMantPdf';
        return `<button type="button" class="btn btn-sm btn-link p-0 text-danger" onclick="window.vehiculosModule.${fn}('${m.id}')"
                        title="Ver PDF: ${escapeHtml(m.pdf_nombre || 'mantenimiento.pdf')}"><i class="fas fa-file-pdf"></i></button>`;
    }

    function mantenimientosListHTML(rows) {
        if (!rows.length) return `<p class="vf-nada"><i class="fas fa-screwdriver-wrench"></i>Sin mantenimientos registrados.</p>`;
        const extra = (icon, txt, title) => (txt ? `<span title="${title}"><i class="fas ${icon}"></i>${txt}</span>` : '');
        return `<ol class="vf-linea">${rows.map(m => {
            const prox = m.proximo_mantenimiento ? String(m.proximo_mantenimiento).slice(0, 10) : null;
            return `
              <li class="${m.tipo === 'Correctivo' ? 'is-correctivo' : ''}">
                <span class="vf-punto"><i class="fas ${MANT_ICONO[m.tipo] || 'fa-file-lines'}"></i></span>
                <div class="vf-mant">
                  <div class="vf-mant-h"><b>${formatDate(String(m.fecha).slice(0, 10))}</b>${mantTypeBadge(m.tipo)}
                    <span class="vf-der">${pdfAccionesHTML(m.origen === 'doc' ? 'doc' : 'mant', m)}
                      ${state.isAdmin ? `<button type="button" class="veh-ico vf-borrar" title="Eliminar registro" aria-label="Eliminar registro"
                          onclick="window.vehiculosModule.${m.origen === 'doc' ? `deleteDoc('${m.id}')` : `deleteMantenimiento('${m.id}','${m.vehiculo_id}')`}"><i class="fas fa-trash-alt"></i></button>` : ''}</span>
                  </div>
                  <p>${escapeHtml(m.descripcion || 'Sin descripción')}</p>
                  <div class="vf-mant-x">
                    ${extra('fa-gauge-high', m.kilometraje != null ? Number(m.kilometraje).toLocaleString('es-MX') + ' km' : '', 'Kilometraje')}
                    ${extra('fa-dollar-sign', m.costo != null && m.costo !== '' ? formatMoney(m.costo).replace('$', '') : '', 'Costo')}
                    ${extra('fa-warehouse', m.taller ? escapeHtml(m.taller) : '', 'Taller')}
                    ${extra('fa-user', m.responsable ? escapeHtml(m.responsable) : '', 'Responsable')}
                    ${extra('fa-calendar-day', prox ? 'Próximo: ' + formatDate(prox) : '', 'Próximo mantenimiento')}
                  </div>
                </div>
              </li>`;
        }).join('')}</ol>`;
    }

    async function loadMantenimientos(vehiculoId) {
        const container = document.getElementById('veh-mant-list');
        if (!container) return;
        try {
            const supabase = await window.ensureSupabaseClient();
            const { data, error } = await supabase
                .from('vehiculo_mantenimientos')
                .select('*')
                .eq('vehiculo_id', vehiculoId)
                .order('fecha', { ascending: false });
            if (error) throw error;
            state.mants = [...state.mants.filter(m => m.vehiculo_id !== vehiculoId), ...(data || [])];
            container.innerHTML = mantenimientosListHTML(realizadosDe(vehiculoId));
            refreshDocCell(vehiculoId, 'mant_realizado');
        } catch (err) {
            console.error('[vehiculos] loadMantenimientos error:', err);
            container.innerHTML = '';
        }
    }

    // ── Mantenimientos: modal de registro ──────────────────────
    function openMantModal(vehiculoId) {
        state.mantVehiculoId = vehiculoId;
        ['vm-kilometraje', 'vm-descripcion', 'vm-costo', 'vm-taller', 'vm-responsable', 'vm-proximo'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        const tipoEl = document.getElementById('vm-tipo');
        if (tipoEl) tipoEl.value = 'Preventivo';
        const fechaEl = document.getElementById('vm-fecha');
        if (fechaEl) { fechaEl.value = hoyISO(); fechaEl.max = hoyISO(); }
        const pdfEl = document.getElementById('vm-pdf');
        if (pdfEl) pdfEl.value = '';
        const msgEl = document.getElementById('veh-mant-msg');
        if (msgEl) msgEl.innerHTML = '';

        const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('veh-mant-modal'));
        modal.show();
    }

    async function saveMantenimiento() {
        const msgEl = document.getElementById('veh-mant-msg');
        const btn   = document.getElementById('vm-save-btn');
        const setMsg = (html, type) => {
            if (msgEl) msgEl.innerHTML = html ? `<div class="alert alert-${type} p-2 small mb-3">${html}</div>` : '';
        };

        const vehiculoId     = state.mantVehiculoId;
        const fecha           = document.getElementById('vm-fecha')?.value || '';
        const tipo             = document.getElementById('vm-tipo')?.value || '';
        const descripcion     = document.getElementById('vm-descripcion')?.value.trim() || '';
        const kilometrajeRaw  = document.getElementById('vm-kilometraje')?.value;
        const costoRaw         = document.getElementById('vm-costo')?.value;
        const taller           = document.getElementById('vm-taller')?.value.trim() || null;
        const responsable     = document.getElementById('vm-responsable')?.value.trim() || null;
        const proximo          = document.getElementById('vm-proximo')?.value || null;

        if (!vehiculoId)  { setMsg('No se identificó el vehículo.', 'danger'); return; }
        if (!fecha)       { setMsg('La fecha es obligatoria.', 'warning'); return; }
        if (!tipo)        { setMsg('El tipo de mantenimiento es obligatorio.', 'warning'); return; }
        if (!descripcion) { setMsg('La descripción del trabajo realizado es obligatoria.', 'warning'); return; }
        if (fecha > hoyISO()) { setMsg('La fecha del mantenimiento realizado no puede ser futura.', 'warning'); return; }
        const pdfFile = document.getElementById('vm-pdf')?.files?.[0] || null;
        if (pdfFile) {
            const p = await problemaPdf(pdfFile);
            if (p) { setMsg(p, 'warning'); return; }
        }

        const payload = {
            vehiculo_id: vehiculoId,
            fecha,
            tipo,
            descripcion,
            kilometraje: kilometrajeRaw ? parseInt(kilometrajeRaw, 10) : null,
            costo: costoRaw ? parseFloat(costoRaw) : null,
            taller,
            responsable,
            proximo_mantenimiento: proximo || null
        };

        if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Guardando…'; }
        let path = null;
        try {
            const supabase = await window.ensureSupabaseClient();
            if (pdfFile) {
                path = await subirPdf(supabase, vehiculoId, 'mant_realizado', pdfFile);
                payload.pdf_path = path;
                payload.pdf_nombre = pdfFile.name.slice(0, 200);
            }
            const { data, error } = await supabase.from('vehiculo_mantenimientos').insert(payload).select('*').single();
            if (error) {
                if (path) supabase.storage.from('vehiculos-resguardos').remove([path]).catch(() => {});
                throw error;
            }
            if (data) state.mants.push(data);

            bootstrap.Modal.getInstance(document.getElementById('veh-mant-modal'))?.hide();
            refreshDocCell(vehiculoId, 'mant_realizado');
            if (document.getElementById('veh-mant-list')?.dataset.veh === vehiculoId) await loadMantenimientos(vehiculoId);
            if (document.getElementById('veh-mant-all-modal')?.classList.contains('show')) await loadMantAll();
            showToast('Mantenimiento registrado ✓', 'success');
        } catch (err) {
            console.error('[vehiculos] saveMantenimiento error:', err);
            const falta = /pdf_path|pdf_nombre/i.test(err.message || '') && /column|schema/i.test(err.message || '');
            setMsg(falta ? 'Para adjuntar el PDF falta correr db/vehiculo_mantenimientos_pdf.sql en Supabase.' : escapeHtml(err.message || String(err)), 'danger');
        } finally {
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-save me-1"></i>Guardar'; }
        }
    }

    // ── Mantenimientos: tabla consolidada (todos los vehículos) ──
    function mantenimientosAllListHTML(rows) {
        if (!rows.length) {
            return `<p class="small text-muted text-center py-4 mb-0">Sin mantenimientos registrados.</p>`;
        }
        return `
          <div class="table-responsive">
            <table class="table table-sm table-hover align-middle mb-0">
              <thead>
                <tr class="small text-muted text-uppercase">
                  <th>Vehículo</th><th>Fecha</th><th>PDF</th><th>Tipo</th><th>Descripción</th><th>Km</th>
                  <th>Costo</th><th>Taller</th><th>Responsable</th><th>Próximo</th>
                  ${state.isAdmin ? '<th></th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${rows.map(m => {
                    const veh = m.catalogo_vehiculos;
                    const vehLabel = veh ? [veh.marca, veh.submarca].filter(Boolean).join(' ') : '';
                    return `
                      <tr>
                        <td class="small text-nowrap">
                          <span class="badge rounded-pill fw-bold px-2 py-1 me-1" style="background:#E8770A;color:#fff;font-size:.7rem;">${veh ? escapeHtml(veh.codigo_aifa) : '—'}</span>
                          ${escapeHtml(vehLabel)}
                        </td>
                        <td class="small text-nowrap">${formatDate(String(m.fecha).slice(0, 10))}</td>
                        <td>${mantPdfHTML(m)}</td>
                        <td>${mantTypeBadge(m.tipo)}</td>
                        <td class="small">${escapeHtml(m.descripcion)}</td>
                        <td class="small text-nowrap">${m.kilometraje != null ? Number(m.kilometraje).toLocaleString('es-MX') + ' km' : '—'}</td>
                        <td class="small text-nowrap">${formatMoney(m.costo)}</td>
                        <td class="small">${m.taller ? escapeHtml(m.taller) : '—'}</td>
                        <td class="small">${m.responsable ? escapeHtml(m.responsable) : '—'}</td>
                        <td class="small text-nowrap">${m.proximo_mantenimiento ? formatDate(m.proximo_mantenimiento) : '—'}</td>
                        ${state.isAdmin ? `<td class="text-center">
                          <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2"
                                  onclick="window.vehiculosModule.deleteMantenimiento('${m.id}','${m.vehiculo_id}')"
                                  title="Eliminar registro">
                            <i class="fas fa-trash-alt"></i>
                          </button>
                        </td>` : ''}
                      </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`;
    }

    async function loadMantAll() {
        const container = document.getElementById('veh-mant-all-body');
        if (!container) return;
        container.innerHTML = `<p class="small text-muted text-center py-4 mb-0"><span class="spinner-border spinner-border-sm me-2"></span>Cargando mantenimientos…</p>`;
        try {
            const supabase = await window.ensureSupabaseClient();
            const { data, error } = await supabase
                .from('vehiculo_mantenimientos')
                .select('*, catalogo_vehiculos(codigo_aifa, marca, submarca)')
                .order('fecha', { ascending: false });
            if (error) throw error;
            (data || []).forEach(m => { if (!state.mants.some(x => x.id === m.id)) state.mants.push(m); });
            container.innerHTML = mantenimientosAllListHTML(data || []);
        } catch (err) {
            console.error('[vehiculos] loadMantAll error:', err);
            container.innerHTML = '';
        }
    }

    function openMantAllModal() {
        const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('veh-mant-all-modal'));
        modal.show();
        loadMantAll();
    }

    async function deleteMantenimiento(id, vehiculoId) {
        if (!state.isAdmin) return;
        if (!confirm('¿Eliminar este registro de mantenimiento?\nEsta acción no se puede deshacer.')) return;
        try {
            const supabase = await window.ensureSupabaseClient();
            const borrado = state.mants.find(m => m.id === id);
            const { error } = await supabase.from('vehiculo_mantenimientos').delete().eq('id', id);
            if (error) throw error;
            if (borrado?.pdf_path) await supabase.storage.from('vehiculos-resguardos').remove([borrado.pdf_path]).catch(() => {});
            state.mants = state.mants.filter(m => m.id !== id);
            if (vehiculoId) refreshDocCell(vehiculoId, 'mant_realizado');

            if (vehiculoId && document.getElementById('veh-mant-list')) await loadMantenimientos(vehiculoId);
            if (document.getElementById('veh-mant-all-body')) await loadMantAll();
            showToast('Mantenimiento eliminado', 'warning');
        } catch (err) {
            console.error('[vehiculos] deleteMantenimiento error:', err);
            showToast('Error al eliminar: ' + (err.message || err), 'danger');
        }
    }

    function closeDetailModal() {
        const modal = bootstrap.Modal.getInstance(document.getElementById('veh-detail-modal'));
        if (modal) modal.hide();
    }

    // ── Modal: formulario agregar / editar ────────────────────
    function openFormModal(id) {
        const v = id ? state.all.find(x => x.id === id) : null;
        state.editingId = id || null;
        state.uploadFile = null;

        const modal = document.getElementById('veh-form-modal');
        if (!modal) return;

        // Título
        document.getElementById('veh-form-title').textContent = v ? `Editar ${v.codigo_aifa}` : 'Agregar vehículo';

        // Llenar campos
        const fields = ['codigo_aifa','tipo_vehiculo','marca','submarca','anio_modelo','color',
                        'numero_serie','numero_economico','placas','combustible','transmision',
                        'capacidad_pasajeros','aseguradora','poliza_numero','poliza_descripcion',
                        'vigencia_seguro','estado','area_responsable','responsable_nombre',
                        'numero_resguardo','notas'];
        fields.forEach(f => {
            const el = document.getElementById(`vf-${f}`);
            if (el) el.value = v ? (v[f] ?? '') : '';
        });

        // Preview foto
        const prev = document.getElementById('vf-foto-preview');
        if (prev) {
            prev.src = (v && v.imagen_url) ? v.imagen_url : '';
            prev.classList.toggle('d-none', !(v && v.imagen_url));
        }

        // Botón eliminar: solo al editar, no al agregar
        const delBtn = document.getElementById('vf-delete-btn');
        if (delBtn) delBtn.classList.toggle('d-none', !state.editingId);

        const m = bootstrap.Modal.getOrCreateInstance(modal);
        m.show();
    }

    // ── Guardar (insert/update) ────────────────────────────────
    async function saveVehiculo() {
        const btn = document.getElementById('vf-save-btn');
        if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Guardando…'; }

        try {
            const supabase = await window.ensureSupabaseClient();
            const payload = {};
            const fields = ['codigo_aifa','tipo_vehiculo','marca','submarca','anio_modelo','color',
                            'numero_serie','numero_economico','placas','combustible','transmision',
                            'capacidad_pasajeros','aseguradora','poliza_numero','poliza_descripcion',
                            'vigencia_seguro','estado','area_responsable','responsable_nombre','notas'];
            fields.forEach(f => {
                const el = document.getElementById(`vf-${f}`);
                if (!el) return;
                const raw = el.value.trim();
                payload[f] = raw === '' ? null : raw;
            });

            // Convertir numéricos
            if (payload.anio_modelo) payload.anio_modelo = parseInt(payload.anio_modelo) || null;
            if (payload.capacidad_pasajeros) payload.capacidad_pasajeros = parseInt(payload.capacidad_pasajeros) || null;
            if (!payload.vigencia_seguro) payload.vigencia_seguro = null;

            // Subir foto si hay archivo pendiente
            if (state.uploadFile) {
                const ext = state.uploadFile.name.split('.').pop().toLowerCase();
                const path = `${payload.codigo_aifa || 'vehiculo'}-${Date.now()}.${ext}`;
                const { error: upErr } = await supabase.storage
                    .from('vehiculos-fotos')
                    .upload(path, state.uploadFile, { upsert: true });
                if (!upErr) {
                    const { data: urlData } = supabase.storage.from('vehiculos-fotos').getPublicUrl(path);
                    payload.imagen_url = urlData?.publicUrl || null;
                }
            }

            let error;
            if (state.editingId) {
                ({ error } = await supabase.from('catalogo_vehiculos').update(payload).eq('id', state.editingId));
            } else {
                ({ error } = await supabase.from('catalogo_vehiculos').insert(payload));
            }

            if (error) throw error;

            bootstrap.Modal.getInstance(document.getElementById('veh-form-modal'))?.hide();
            await load(true);
            showToast(state.editingId ? 'Vehículo actualizado ✓' : 'Vehículo agregado ✓', 'success');
        } catch (err) {
            console.error('[vehiculos] save error:', err);
            showToast('Error al guardar: ' + (err.message || err), 'danger');
        } finally {
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-save me-2"></i>Guardar'; }
        }
    }

    // ── Eliminar con confirmación desde formulario ─────────
    function confirmDelete() {
        if (!state.editingId) return;
        const v = state.all.find(x => x.id === state.editingId);
        const label = v ? `${v.codigo_aifa} – ${[v.marca, v.submarca].filter(Boolean).join(' ')}` : 'este vehículo';
        if (!confirm(`¿Eliminar ${label} del catálogo?\nEsta acción no se puede deshacer.`)) return;
        bootstrap.Modal.getInstance(document.getElementById('veh-form-modal'))?.hide();
        deleteVehiculo(state.editingId);
    }

    // ── Eliminar ──────────────────────────────────────────────
    async function deleteVehiculo(id) {
        if (!confirm('¿Eliminar este vehículo del catálogo? Esta acción no se puede deshacer.')) return;
        try {
            const supabase = await window.ensureSupabaseClient();
            const { error } = await supabase.from('catalogo_vehiculos').delete().eq('id', id);
            if (error) throw error;
            closeDetailModal();
            await load(true);
            showToast('Vehículo eliminado', 'warning');
        } catch (err) {
            if (/vehiculo_cargas/.test(err.message || '')) return showToast('Este vehículo tiene tickets de combustible y no se puede eliminar. Cámbialo a «Baja».', 'danger');
            showToast('Error al eliminar: ' + (err.message || err), 'danger');
        }
    }

    // ── Toast de notificación ─────────────────────────────────
    function showToast(msg, type = 'success') {
        const container = document.getElementById('veh-toast-container');
        if (!container) return;
        const id = 'vt-' + Date.now();
        container.insertAdjacentHTML('beforeend', `
          <div id="${id}" class="toast align-items-center text-white bg-${type} border-0 show" role="alert" style="min-width:260px;">
            <div class="d-flex">
              <div class="toast-body small fw-semibold">${msg}</div>
              <button type="button" class="btn-close btn-close-white me-2 m-auto" onclick="document.getElementById('${id}').remove()"></button>
            </div>
          </div>`);
        setTimeout(() => { document.getElementById(id)?.remove(); }, 4000);
    }

    // ── Carga desde Supabase ──────────────────────────────────
    async function load(force = false) {
        if (state.loading) return;
        if (state.loaded && !force) { applyFilters(); return; }

        state.loading = true;
        const loading = document.getElementById('veh-loading');
        const grid    = document.getElementById('veh-grid');
        if (loading) loading.classList.remove('d-none');
        if (grid)    grid.innerHTML = '';

        try {
            const supabase = await window.ensureSupabaseClient();
            const { data, error } = await supabase
                .from('catalogo_vehiculos')
                .select('*')
                .order('codigo_aifa', { ascending: true });

            if (error) throw error;

            state.all    = data || [];
            state.loaded = true;
            ensureDocsStyles();
            await Promise.all([loadDocs(supabase), loadMants(supabase), gas ? gas.cargar(supabase) : null]);

            // Detectar rol admin
            const role = sessionStorage.getItem('user_role') || '';
            state.isAdmin = ['admin', 'superadmin'].includes(role);

            // Mostrar botón agregar si admin
            const addBtn = document.getElementById('veh-add-btn');
            if (addBtn) addBtn.classList.toggle('d-none', !state.isAdmin);
            mostrarCombustible();

            applyFilters();
        } catch (err) {
            console.error('[vehiculos] load error:', err);
            if (grid) grid.innerHTML = `
              <div class="col-12 text-center py-5">
                <i class="fas fa-exclamation-triangle fa-3x text-warning mb-3"></i>
                <p class="text-muted">No se pudieron cargar los vehículos. Verifica tu conexión.</p>
                <button class="btn btn-sm btn-outline-primary rounded-pill" onclick="window.vehiculosModule.reload()">
                  <i class="fas fa-redo me-1"></i>Reintentar
                </button>
              </div>`;
        } finally {
            state.loading = false;
            if (loading) loading.classList.add('d-none');
        }
    }

    // ── Manejo de foto ────────────────────────────────────────
    function handlePhotoChange(input) {
        const file = input.files?.[0];
        if (!file) return;
        state.uploadFile = file;
        const prev = document.getElementById('vf-foto-preview');
        if (prev) {
            prev.src = URL.createObjectURL(file);
            prev.classList.remove('d-none');
        }
    }


    // ── Próximos vencimientos (lo mismo que avisa la base: db/vehiculos_avisos.sql) ──
    const RUBROS_VENCE = {
        poliza:        { txt: 'Póliza de seguro',       icon: 'fa-shield-halved' },
        verificacion:  { txt: 'Verificación vehicular', icon: 'fa-clipboard-check' },
        mantenimiento: { txt: 'Próximo mantenimiento',  icon: 'fa-screwdriver-wrench' }
    };
    const VENCE_DIAS = 30;          // lo que entra en la lista: vencido o dentro de 30 días

    function vencimientos() {
        const out = [];
        state.all.filter(v => v.estado !== 'Baja').forEach(v => {
            const nombre = [v.marca, v.submarca].filter(Boolean).join(' ');
            const add = (rubro, fecha) => {
                if (!fecha) return;
                const f = String(fecha).slice(0, 10);
                out.push({ vehId: v.id, codigo: v.codigo_aifa, nombre, rubro, fecha: f, dias: daysUntil(f) });
            };
            add('poliza', v.vigencia_seguro);
            const verif = principalDe(v.id, 'verificacion');
            if (verif) add('verificacion', sumarMeses(verif.fecha, VERIF_MESES));
            const mant = state.mants.filter(m => m.vehiculo_id === v.id).sort(porFechaDesc)[0];
            if (mant && mant.proximo_mantenimiento) add('mantenimiento', mant.proximo_mantenimiento);
        });
        return out.sort((a, b) => a.dias - b.dias || String(a.codigo).localeCompare(String(b.codigo)));
    }

    function pintarVencimientos() {
        const box = document.getElementById('veh-venc');
        if (!box) return;
        const lista = vencimientos().filter(x => x.dias <= VENCE_DIAS);
        if (!state.loaded || !lista.length) { box.hidden = true; box.innerHTML = ''; return; }
        const vencidos = lista.filter(x => x.dias < 0).length;
        const ver = state.vencTodos ? lista : lista.slice(0, 6);
        const item = x => {
            const r = RUBROS_VENCE[x.rubro];
            const tono = x.dias < 0 ? 'mal' : x.dias <= 7 ? 'mal' : 'ojo';
            const color = x.dias < 0 ? '#b91c1c' : x.dias <= 7 ? '#c2410c' : '#b45309';
            return `<button type="button" class="veh-venc-it" style="--c:${color}" onclick="window.vehiculosModule.openDetail('${x.vehId}')"
                      title="${escapeHtml(r.txt)} · ${formatDate(x.fecha)}">
                <i class="fas ${r.icon}"></i>
                <span class="min-w-0"><b>${escapeHtml(x.codigo)} · ${escapeHtml(r.txt)}</b><small>${escapeHtml(x.nombre)} · ${fechaCorta(x.fecha)}</small></span>
                ${pill(tono, '', plazoTxt(x.dias))}
              </button>`;
        };
        box.innerHTML = `
          <div class="veh-venc-cab">
            <h6><i class="fas fa-calendar-day me-1" style="color:#b45309"></i>Próximos vencimientos</h6>
            <small>${lista.length} en los próximos ${VENCE_DIAS} días${vencidos ? ` · <b style="color:#b91c1c">${vencidos} ya vencido${vencidos === 1 ? '' : 's'}</b>` : ''}</small>
          </div>
          <div class="veh-venc-lista">${ver.map(item).join('')}</div>
          ${lista.length > 6 ? `<button type="button" class="veh-venc-mas" onclick="window.vehiculosModule.verTodosVencimientos()">${state.vencTodos ? 'Ver menos' : `Ver los ${lista.length}`}</button>` : ''}`;
        box.hidden = false;
    }

    function verTodosVencimientos() {
        state.vencTodos = !state.vencTodos;
        pintarVencimientos();
    }

    // ── Avisos de vencimientos al teléfono o la computadora ──
    // Quién los recibe y cuándo lo decide la base (db/vehiculos_avisos.sql); aquí se
    // activan en este equipo (js/notifications.js, AifaPush) y se elige si se quieren.
    const POSPUESTO = 'veh-avisos-pospuesto';
    const avisos = { mio: null, equipo: null };

    async function leerAvisos() {
        try {
            const c = await window.ensureSupabaseClient();
            // Sin sesión (pantalla de inicio, sesión vencida) no se pregunta: la base lo rechaza
            // y cada intento quedaba como error «permission denied» en Supabase.
            const { data: ses } = await c.auth.getSession();
            if (!ses?.session) { avisos.mio = null; }
            else {
                const { data, error } = await c.rpc('vehiculos_avisos_mi_estado');
                avisos.mio = error ? null : data;
            }
        } catch (_) { avisos.mio = null; }
        try { avisos.equipo = window.AifaPush ? await window.AifaPush.estado() : 'sin_soporte'; } catch (_) { avisos.equipo = 'sin_soporte'; }
        return avisos;
    }

    async function pintarBotonAvisos() {
        const b = document.getElementById('veh-avisos-btn');
        if (!b) return;
        await leerAvisos();
        const m = avisos.mio;
        b.hidden = !m || !m.acceso;
        if (b.hidden) return;
        const listo = m.activo && avisos.equipo === 'activo';
        b.classList.toggle('is-on', listo);
        b.classList.toggle('is-falta', Boolean(m.activo) && !listo);
        b.querySelector('span').textContent = listo ? 'Avisos activados' : m.activo ? 'Activar en este equipo' : 'Activar avisos';
        b.querySelector('i').className = 'fas ' + (listo ? 'fa-bell' : 'fa-bell-slash') + ' me-1';
    }

    const MOTIVO_EQUIPO = {
        bloqueado: 'Este navegador tiene bloqueadas las notificaciones de la página. Permítelas en el candado de la barra de direcciones (Notificaciones → Permitir) y vuelve a intentarlo.',
        ios_instalar: 'En iPhone primero agrega la plataforma a tu pantalla de inicio (Compartir → Agregar a inicio) y ábrela desde ahí.',
        sin_soporte: 'Este navegador no puede recibir notificaciones. Usa Chrome o Edge, o la app AIFA Ops en Android.',
        local: 'Las notificaciones sólo funcionan en la página publicada.',
        sin_permiso: 'No se dio permiso para las notificaciones. Vuelve a intentarlo y elige «Permitir».'
    };

    function estadoEquipoHTML() {
        const e = avisos.equipo;
        if (e === 'activo') return '<div class="veh-av-est is-ok"><i class="fas fa-circle-check"></i><span><b>Este equipo ya recibe avisos.</b></span></div>';
        if (e === 'inactivo') return '<div class="veh-av-est is-ojo"><i class="fas fa-mobile-screen"></i><span>Este equipo todavía <b>no</b> recibe avisos.</span></div>';
        return `<div class="veh-av-est is-mal"><i class="fas fa-circle-exclamation"></i><span>${escapeHtml(MOTIVO_EQUIPO[e] || 'Este equipo no puede recibir avisos.')}</span></div>`;
    }

    function ensureAvisosModal() {
        if (document.getElementById('veh-avisos-modal')) return;
        document.body.insertAdjacentHTML('beforeend', `
          <div class="modal fade" id="veh-avisos-modal" tabindex="-1" aria-labelledby="veh-avisos-title">
            <div class="modal-dialog modal-dialog-centered">
              <div class="modal-content rounded-4 border-0 overflow-hidden">
                <div class="modal-header text-white border-0" style="background:linear-gradient(120deg,#0b1b33,#12304f 55%,#0f766e);">
                  <h6 id="veh-avisos-title" class="modal-title mb-0"><i class="fas fa-bell me-2"></i>Avisos de vencimientos</h6>
                  <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button>
                </div>
                <div class="modal-body" id="veh-avisos-body"></div>
              </div>
            </div>
          </div>`);
    }

    function pintarAvisosModal(msg) {
        const body = document.getElementById('veh-avisos-body');
        if (!body) return;
        const m = avisos.mio || {};
        const prox = vencimientos().filter(x => x.dias <= VENCE_DIAS).length;
        body.innerHTML = `
          <p class="small text-muted mb-2">Te llega <b>un solo aviso al día</b>, a las 8:00, con todo lo que toca, a tu teléfono o computadora:</p>
          <ul class="veh-av-reglas">
            <li><i class="fas fa-shield-halved me-1 text-secondary"></i>Póliza de seguro, <i class="fas fa-clipboard-check mx-1 text-secondary"></i>verificación vehicular y <i class="fas fa-screwdriver-wrench mx-1 text-secondary"></i>próximo mantenimiento.</li>
            <li>30, 15, 7, 3 y 1 día antes, y el mismo día.</li>
            <li>Si ya venció, cada semana hasta que se capture el nuevo.</li>
          </ul>
          <div class="veh-av-est ${m.activo ? 'is-ok' : 'is-ojo'}"><i class="fas ${m.activo ? 'fa-bell' : 'fa-bell-slash'}"></i>
            <span>${m.activo ? '<b>Tus avisos están activados.</b>' : 'Tus avisos están <b>desactivados</b>.'}${prox ? ` Hoy hay ${prox} vencimiento${prox === 1 ? '' : 's'} en los próximos ${VENCE_DIAS} días.` : ''}</span></div>
          ${estadoEquipoHTML()}
          ${msg ? `<div class="alert alert-${msg.tipo} py-2 small mb-2">${msg.html}</div>` : ''}
          <div class="d-flex flex-wrap gap-2 justify-content-end mt-3">
            ${m.activo ? `<button type="button" class="btn btn-sm btn-outline-secondary rounded-pill" onclick="window.vehiculosModule.elegirAvisos(false)">Ya no quiero avisos</button>` : ''}
            ${m.activo && avisos.equipo === 'activo' ? `<button type="button" class="btn btn-sm btn-outline-primary rounded-pill" onclick="window.vehiculosModule.probarAvisos()"><i class="fas fa-paper-plane me-1"></i>Mandarme una prueba</button>` : ''}
            ${!m.activo || avisos.equipo !== 'activo' ? `<button type="button" class="btn btn-sm rounded-pill text-white px-3" style="background:linear-gradient(135deg,#12304f,#1f5f99)" onclick="window.vehiculosModule.activarAvisos()"><i class="fas fa-bell me-1"></i>${m.activo ? 'Activar en este equipo' : 'Activar avisos'}</button>` : ''}
          </div>`;
    }

    async function abrirAvisos(msg) {
        ensureDocsStyles();
        ensureAvisosModal();
        await leerAvisos();
        if (!avisos.mio) {
            showToast('Falta correr db/vehiculos_avisos.sql en Supabase para los avisos.', 'danger');
            return;
        }
        pintarAvisosModal(msg);
        const el = document.getElementById('veh-avisos-modal');
        if (window.bootstrap) window.bootstrap.Modal.getOrCreateInstance(el).show();
    }

    async function guardarEleccion(activo) {
        const c = await window.ensureSupabaseClient();
        const { error } = await c.rpc('vehiculos_avisos_elegir', { p_activo: activo });
        if (error) throw error;
    }

    /** Las dos cosas: que la persona quiere avisos y que este equipo los reciba. */
    async function activarAvisos() {
        try {
            await guardarEleccion(true);
            let r = { ok: true };
            if (window.AifaPush && (await window.AifaPush.estado()) !== 'activo') r = await window.AifaPush.activar();
            try { localStorage.removeItem(POSPUESTO); } catch (_) {}
            quitarNudge();
            await leerAvisos();
            pintarBotonAvisos();
            const msg = r && r.ok ? { tipo: 'success', html: '<b>¡Listo!</b> Te avisaremos aquí cuando se acerque un vencimiento.' }
                : { tipo: 'warning', html: escapeHtml((r && (MOTIVO_EQUIPO[r.motivo] || r.error)) || 'No se pudo activar en este equipo.') + ' Tus avisos quedaron activados para tus otros equipos.' };
            if (document.getElementById('veh-avisos-modal')?.classList.contains('show')) pintarAvisosModal(msg);
            else abrirAvisos(msg);
            return r;
        } catch (err) {
            showToast('No se pudieron activar los avisos: ' + (err.message || err), 'danger');
            return { ok: false };
        }
    }

    async function elegirAvisos(activo) {
        try {
            await guardarEleccion(activo);
            await leerAvisos();
            pintarBotonAvisos();
            pintarAvisosModal(activo ? null : { tipo: 'secondary', html: 'Ya no te llegarán avisos de vencimientos de vehículos. Puedes volver a activarlos cuando quieras.' });
        } catch (err) {
            showToast('No se pudo guardar: ' + (err.message || err), 'danger');
        }
    }

    async function probarAvisos() {
        try {
            const c = await window.ensureSupabaseClient();
            const { error } = await c.rpc('vehiculos_avisos_probar');
            if (error) throw error;
            const r = window.AifaPush ? await window.AifaPush.despachar() : { ok: true };
            pintarAvisosModal(r && r.ok === false
                ? { tipo: 'warning', html: escapeHtml(r.error || 'No se pudo mandar.') }
                : { tipo: 'success', html: 'Te mandamos un aviso de prueba con lo que vence pronto. Debe llegarte en unos segundos.' });
        } catch (err) {
            pintarAvisosModal({ tipo: 'danger', html: escapeHtml('No se pudo mandar la prueba: ' + (err.message || err)) });
        }
    }

    // Al entrar a la plataforma: a quien tiene el módulo y aún no recibe los avisos en este
    // equipo, se le invita a activarlos (si dice «Ahora no», se le vuelve a ofrecer en 3 días).
    function quitarNudge() {
        const n = document.getElementById('veh-nudge');
        if (n) n.remove();
    }

    async function ofrecerAvisos() {
        try {
            const app = document.getElementById('main-app');
            if (!sessionStorage.getItem('user_role') || !app || app.classList.contains('hidden')) return;
            if (document.getElementById('veh-nudge')) return;
            const t = Number(localStorage.getItem(POSPUESTO) || 0);
            if (t && Date.now() - t < 3 * 24 * 3600 * 1000) return;
            await leerAvisos();
            const m = avisos.mio;
            if (!m || !m.acceso || !m.activo || avisos.equipo !== 'inactivo') return;
            ensureDocsStyles();
            document.body.insertAdjacentHTML('beforeend', `
              <div class="veh-nudge" id="veh-nudge" role="dialog" aria-labelledby="veh-nudge-t">
                <span class="veh-nudge-ic"><i class="fas fa-car-side"></i><i class="fas fa-bell"></i></span>
                <div>
                  <b id="veh-nudge-t">Activa los avisos de vehículos</b>
                  <p>Te avisamos aquí antes de que venza una póliza, la verificación o el próximo mantenimiento de los vehículos.</p>
                  <div class="veh-nudge-bot">
                    <button type="button" class="is-pri" onclick="window.vehiculosModule.activarAvisos()"><i class="fas fa-bell me-1"></i>Activar</button>
                    <button type="button" onclick="window.vehiculosModule.posponerAvisos()">Ahora no</button>
                  </div>
                </div>
              </div>`);
        } catch (_) { /* nunca estorba */ }
    }

    function posponerAvisos() {
        try { localStorage.setItem(POSPUESTO, String(Date.now())); } catch (_) {}
        quitarNudge();
    }

    // Desde un aviso: ?veh_aviso=1#coord-auditoria, o la app ya abierta (sw.js).
    function irAVehiculos() {
        const link = document.querySelector('.menu-item[data-section="coord-auditoria"]');
        if (typeof window.showSection === 'function') window.showSection('coord-auditoria', link);
        else if (link) link.click();
        setTimeout(() => document.getElementById('veh-venc')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 900);
    }
    (function desdeAviso() {
        let viene = false;
        try {
            const u = new URL(location.href);
            viene = u.searchParams.has('veh_aviso');
            if (viene) { u.searchParams.delete('veh_aviso'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
        } catch (_) {}
        const cuandoEntre = fn => {
            const lista = () => !!sessionStorage.getItem('user_role') && !document.getElementById('main-app')?.classList.contains('hidden');
            if (lista()) { setTimeout(fn, 500); return; }
            window.addEventListener('aifa:login', () => setTimeout(fn, 1200), { once: true });
        };
        if (viene) cuandoEntre(irAVehiculos);
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.addEventListener('message', ev => {
                if ((ev.data || {}).tipo === 'aifa-abrir-vehiculos') cuandoEntre(irAVehiculos);
            });
        }
        window.addEventListener('aifa:login', () => setTimeout(ofrecerAvisos, 6000));
        window.addEventListener('aifa:push-cambio', () => { pintarBotonAvisos(); });
        if (document.readyState === 'complete') setTimeout(ofrecerAvisos, 6000);
        else window.addEventListener('load', () => setTimeout(ofrecerAvisos, 6000));
    })();

    // ── Inicialización del módulo (llamada al entrar a sección)
    function init() {
        ensureDocsStyles();
        pintarBotonAvisos();
        // Bind filtros (solo primera vez, usando flag en el DOM)
        const search = document.getElementById('veh-search');
        if (search && !search.dataset.bound) {
            search.dataset.bound = '1';
            document.querySelectorAll('#veh-kpi-row [data-veh-kpi]').forEach(b => b.addEventListener('click', () => tocarIndicador(b.dataset.vehKpi)));
            search.addEventListener('input', applyFilters);
            ['veh-filter-tipo','veh-filter-estado','veh-filter-combustible'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.addEventListener('change', applyFilters);
            });
        }
        load();
    }

    // ── Combustible (js/vehiculos-combustible.js; sin ese archivo, el catálogo sigue igual) ──
    const gas = window.VehiculosCombustible ? window.VehiculosCombustible.conectar({
        state, escapeHtml, formatDate, formatMoney, hoyISO, showToast, quienSoy, esPdf, openPdfViewer, openDetail, repintar: applyFilters
    }) : null;
    if (gas) FOCOS.tanque = gas.foco;

    function mostrarCombustible() {
        if (!gas) return;
        document.getElementById('veh-gas-btn')?.classList.remove('d-none');
        document.querySelector('#veh-kpi-row [data-veh-kpi="tanque"]')?.removeAttribute('hidden');
        document.getElementById('veh-kpi-row')?.classList.add('con-gas');
    }

    // ── API pública ───────────────────────────────────────────
    window.vehiculosModule = {
        init,
        reload:          () => load(true),
        openDetail,
        verFoto,
        tocarIndicador,
        openFormModal,
        saveVehiculo,
        deleteVehiculo,
        editCell,
        saveCell,
        cancelCell,
        handleResguardoFileChange,
        viewResguardoPdf,
        removeResguardoPdf,
        openDocsModal,
        abrirCombustible: () => { if (gas) gas.abrirFlota(); },
        viewDocPdf,
        viewMantPdf,
        attachPdf,
        removePdf,
        deleteDoc,
        showResguardoPreview,
        hideResguardoPreview,
        viewerPage,
        viewerZoom,
        viewerFit,
        viewerFitPage,
        viewerReset,
        viewerOpenTab,
        viewerDownload,
        openMantModal,
        saveMantenimiento,
        openMantAllModal,
        deleteMantenimiento,
        confirmDelete,
        setView,
        applyFilters,
        placeholderHTML,
        handlePhotoChange,
        abrirAvisos,
        activarAvisos,
        elegirAvisos,
        probarAvisos,
        posponerAvisos,
        verTodosVencimientos,
        vencimientos
    };

    // Funciones globales para onclick en HTML
    window.setVehView         = mode => window.vehiculosModule.setView(mode);
    window.openVehModal       = ()   => window.vehiculosModule.openFormModal(null);
    window.saveVehForm        = ()   => window.vehiculosModule.saveVehiculo();
    window.deleteVeh          = id   => window.vehiculosModule.deleteVehiculo(id);
    window.vehPhotoChanged    = el   => window.vehiculosModule.handlePhotoChange(el);

})();
