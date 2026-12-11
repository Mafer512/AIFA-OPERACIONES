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
        'Camioneta':      { bg: '#1a3a6e', text: '#ffffff', icon: 'fa-truck-pickup' },
        'Camioneta Van':  { bg: '#0d6efd', text: '#ffffff', icon: 'fa-van-shuttle' },
        'Automóvil':      { bg: '#198754', text: '#ffffff', icon: 'fa-car' },
        'Motocicleta':    { bg: '#fd7e14', text: '#ffffff', icon: 'fa-motorcycle' },
        'Camión':         { bg: '#6f42c1', text: '#ffffff', icon: 'fa-truck' },
        'Autobús':        { bg: '#0a6640', text: '#ffffff', icon: 'fa-bus' },
        'Ambulancia':     { bg: '#dc3545', text: '#ffffff', icon: 'fa-ambulance' },
        'Montacargas':    { bg: '#e67e22', text: '#ffffff', icon: 'fa-forklift' },
        'default':        { bg: '#495057', text: '#ffffff', icon: 'fa-car' }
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

    function insuranceBadge(vigencia) {
        const days = daysUntil(vigencia);
        if (days === null)  return '<span class="badge bg-secondary"><i class="fas fa-question me-1"></i>Sin datos</span>';
        if (days < 0)       return '<span class="badge bg-danger"><i class="fas fa-times-circle me-1"></i>Vencida</span>';
        if (days <= 30)     return `<span class="badge bg-danger"><i class="fas fa-exclamation-triangle me-1"></i>Vence en ${days}d</span>`;
        if (days <= 90)     return `<span class="badge bg-warning text-dark"><i class="fas fa-clock me-1"></i>Vence en ${days}d</span>`;
        return `<span class="badge bg-success"><i class="fas fa-shield-alt me-1"></i>Vigente · ${formatDate(vigencia)}</span>`;
    }

    function statusBadge(estado) {
        const map = {
            'Activo':        'bg-success',
            'Mantenimiento': 'bg-warning text-dark',
            'Baja':          'bg-danger'
        };
        return `<span class="badge ${map[estado] || 'bg-secondary'}">${estado || '—'}</span>`;
    }

    // ── KPIs ──────────────────────────────────────────────────
    function updateKPIs(data) {
        const total      = data.length;
        const activos    = data.filter(v => v.estado === 'Activo').length;
        const mant       = data.filter(v => v.estado === 'Mantenimiento').length;
        const porVencer  = data.filter(v => {
            const d = daysUntil(v.vigencia_seguro);
            return d !== null && d >= 0 && d <= 90;
        }).length;

        const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        set('veh-kpi-total',       total);
        set('veh-kpi-activos',     activos);
        set('veh-kpi-mantenimiento', mant);
        set('veh-kpi-vigencia',    porVencer);
    }

    // ── Render: tarjeta de vehículo (grid) ───────────────────
    function cardHTML(v) {
        const tc       = TYPE_COLOR[v.tipo_vehiculo] || TYPE_COLOR['default'];
        const fc       = FUEL_BADGE[v.combustible]   || FUEL_BADGE['default'];
        const fullName = [v.marca, v.submarca].filter(Boolean).join(' ');
        const imgSrc   = v.imagen_url || null;

        const days = daysUntil(v.vigencia_seguro);
        const cardBorder = (days !== null && days < 0)  ? 'border-danger' :
                           (days !== null && days <= 30) ? 'border-warning' : 'border-0';

        return `
        <div class="col-12 col-md-6 col-xl-4" data-veh-id="${v.id}">
          <div class="card shadow-sm rounded-4 h-100 overflow-hidden veh-card ${cardBorder}"
               style="cursor:pointer; transition: transform .18s, box-shadow .18s;"
               onmouseenter="this.style.transform='translateY(-4px)';this.style.boxShadow='0 12px 32px rgba(0,0,0,.15)'"
               onmouseleave="this.style.transform='';this.style.boxShadow=''"
               onclick="window.vehiculosModule.openDetail('${v.id}')">

            <!-- Franja superior de color por tipo -->
            <div class="position-absolute top-0 start-0 end-0" style="height:4px;background:${tc.bg};"></div>

            <!-- Foto del vehículo -->
            <div class="position-relative" style="height:180px;background:#f0f2f5;overflow:hidden;">
              ${imgSrc
                ? `<img src="${imgSrc}" alt="${fullName}" class="w-100 h-100" style="object-fit:cover;"
                        onerror="this.parentElement.innerHTML=window.vehiculosModule.placeholderHTML('${tc.bg}','${tc.icon}','${fullName}')">`
                : `<div class="w-100 h-100 d-flex flex-column align-items-center justify-content-center"
                        style="background:linear-gradient(135deg,${tc.bg}22,${tc.bg}44);">
                     <i class="fas ${tc.icon} fa-4x" style="color:${tc.bg};opacity:.5;"></i>
                     <span class="small text-muted mt-2">${fullName}</span>
                   </div>`
              }
              <!-- Badge código AIFA -->
              <div class="position-absolute bottom-0 start-0 m-2">
                <span class="badge rounded-pill fw-bold px-3 py-2 shadow"
                      style="background:#E8770A;color:#fff;font-size:.8rem;letter-spacing:.05em;">
                  <i class="fas fa-id-badge me-1"></i>${v.codigo_aifa}
                </span>
              </div>
              <!-- Badge estado -->
              <div class="position-absolute top-0 end-0 m-2">
                ${statusBadge(v.estado)}
              </div>
            </div>

            <!-- Cuerpo -->
            <div class="card-body p-3">
              <h6 class="fw-bold mb-0 text-dark" style="font-size:.95rem;">${fullName}</h6>
              <p class="text-muted mb-2" style="font-size:.78rem;">${v.tipo_vehiculo} · Modelo ${v.anio_modelo || '—'}</p>

              <!-- Specs rápidas -->
              <div class="d-flex flex-wrap gap-1 mb-2">
                <span class="badge rounded-pill ${fc.cls}" style="font-size:.72rem;">
                  <i class="fas ${fc.icon} me-1"></i>${v.combustible || '—'}
                </span>
                <span class="badge rounded-pill bg-light text-dark" style="font-size:.72rem;">
                  <i class="fas fa-cog me-1"></i>${v.transmision || '—'}
                </span>
                ${v.color ? `<span class="badge rounded-pill bg-light text-dark" style="font-size:.72rem;"><i class="fas fa-palette me-1"></i>${v.color}</span>` : ''}
              </div>

              <!-- Verificación y mantenimiento -->
              ${docsChipsHTML(v)}

              <!-- Placas -->
              <div class="d-flex align-items-center gap-2 mb-2 p-2 rounded-3" style="background:#f8f9fa;">
                <i class="fas fa-car-side text-muted" style="font-size:.8rem;"></i>
                <span class="fw-semibold" style="font-size:.78rem;font-family:'Roboto Mono',monospace;">
                  ${v.placas || '—'}
                </span>
              </div>

              <!-- Seguro -->
              <div style="font-size:.78rem;">${insuranceBadge(v.vigencia_seguro)}</div>
            </div>

            <!-- Footer con acción -->
            <div class="card-footer bg-white border-top-0 pt-0 pb-3 px-3">
              <button class="btn btn-sm w-100 rounded-pill fw-semibold"
                      style="background:linear-gradient(135deg,#0a1f44,#1a3a6e);color:white;font-size:.78rem;"
                      onclick="event.stopPropagation();window.vehiculosModule.openDetail('${v.id}')">
                <i class="fas fa-eye me-1"></i>Ver ficha completa
              </button>
            </div>
          </div>
        </div>`;
    }

    // ── Render: fila de tabla (list view) ────────────────────
    function rowHTML(v) {
        const fullName = [v.marca, v.submarca].filter(Boolean).join(' ');
        return `
        <tr style="cursor:pointer;" onclick="window.vehiculosModule.openDetail('${v.id}')">
          <td>
            <span class="badge rounded-pill fw-bold px-2 py-1" style="background:#E8770A;color:#fff;font-size:.75rem;">
              ${v.codigo_aifa}
            </span>
          </td>
          <td>
            <div class="fw-semibold">${fullName}</div>
            <div class="text-muted small">${v.tipo_vehiculo}</div>
          </td>
          <td>${v.anio_modelo || '—'}</td>
          <td><code class="small">${v.placas || '—'}</code></td>
          <td>${v.combustible || '—'}</td>
          <td>${statusBadge(v.estado)}</td>
          <td id="veh-cell-responsable_nombre-${v.id}" onclick="event.stopPropagation()">${editableCellHTML(v, 'responsable_nombre')}</td>
          <td id="veh-cell-numero_resguardo-${v.id}" onclick="event.stopPropagation()">${editableCellHTML(v, 'numero_resguardo')}</td>
          <td id="veh-cell-vigencia_seguro-${v.id}" onclick="event.stopPropagation()">${editableCellHTML(v, 'vigencia_seguro')}</td>
          <td id="veh-cell-mant_realizado-${v.id}" onclick="event.stopPropagation()">${docCellHTML(v, 'mant_realizado')}</td>
          <td id="veh-cell-verificacion-${v.id}" onclick="event.stopPropagation()">${docCellHTML(v, 'verificacion')}</td>
          <td id="veh-cell-neumaticos-${v.id}" onclick="event.stopPropagation()">${docCellHTML(v, 'neumaticos')}</td>
          <td>
            <button class="btn btn-sm btn-outline-primary rounded-pill"
                    onclick="event.stopPropagation();window.vehiculosModule.openDetail('${v.id}')"
                    title="Ver ficha">
              <i class="fas fa-eye"></i>
            </button>
          </td>
        </tr>`;
    }

    // ── Celdas editables in-line: Responsable / Resguardo / Vigencia de póliza ──
    const EDITABLE_FIELDS = {
        responsable_nombre: { label: 'Responsable',          placeholder: 'Nombre del responsable' },
        numero_resguardo:   { label: 'Número de resguardo',  placeholder: 'No. de resguardo' },
        vigencia_seguro:    { label: 'Vigencia de póliza',   type: 'date', render: v => insuranceBadge(v.vigencia_seguro) }
    };

    function editableCellHTML(v, field) {
        const cfg = EDITABLE_FIELDS[field];
        const raw = v[field];
        const val = cfg.render ? cfg.render(v) : (raw ? escapeHtml(raw) : '<span class="text-muted">—</span>');
        const pdfBtn = (field === 'numero_resguardo' && v.resguardo_pdf_path)
            ? `<button type="button" class="btn btn-sm btn-link p-0 text-danger" style="font-size:.8rem;"
                       onclick="window.vehiculosModule.viewResguardoPdf('${v.id}')"
                       onmouseenter="window.vehiculosModule.showResguardoPreview(event,'${v.id}')"
                       onmouseleave="window.vehiculosModule.hideResguardoPreview()"
                       title="Ver PDF: ${escapeHtml(v.resguardo_pdf_nombre || 'resguardo.pdf')}">
                 <i class="fas fa-file-pdf"></i>
               </button>`
            : '';
        return `
          <span class="d-inline-flex align-items-center gap-1">
            <span class="small">${val}</span>
            ${pdfBtn}
            <button type="button" class="btn btn-sm btn-link p-0 text-muted" style="font-size:.72rem;"
                    onclick="window.vehiculosModule.editCell('${v.id}','${field}')" title="Editar ${cfg.label.toLowerCase()}">
              <i class="fas fa-pencil-alt"></i>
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
            const cls = e.vencida ? 'bg-danger' : e.porVencer ? 'bg-warning text-dark' : 'bg-success';
            const txt = e.vencida ? 'Vencida' : e.porVencer ? `Vence en ${e.dias}d` : 'Vigente';
            return `<span class="badge ${cls}" title="Verificada el ${formatDate(doc.fecha)} · vigente hasta ${formatDate(e.vence)} (semestral)">${f} · ${txt}</span>`;
        }
        return `<span class="fw-semibold" title="${formatDate(doc.fecha)}">${f}</span>`;
    }

    function pdfBtnHTML(doc) {
        if (!doc?.pdf_path) return '';
        const fn = doc.origen === 'mant' ? 'viewMantPdf' : 'viewDocPdf';
        return `<button type="button" class="btn btn-sm btn-link p-0 text-danger" style="font-size:.82rem;"
                        onclick="window.vehiculosModule.${fn}('${doc.id}')" title="Ver PDF: ${escapeHtml(doc.pdf_nombre || 'documento.pdf')}">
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
              <span class="veh-doc-cell d-inline-flex align-items-center gap-1">
                <span class="text-muted">—</span>
                ${state.isAdmin ? `<button type="button" class="btn btn-sm btn-link p-0 text-primary" style="font-size:.82rem;"
                        onclick="${agregarRubro(v.id, tipo)}" title="Agregar ${cfg.corto.toLowerCase()}"><i class="fas fa-plus-circle"></i></button>` : ''}
              </span>`;
        }
        return `
          <span class="veh-doc-cell d-inline-flex align-items-center gap-1 flex-wrap">
            ${fechaDocHTML(doc, tipo, true)}
            ${pdfBtnHTML(doc)}
            <button type="button" class="btn btn-sm btn-light border rounded-pill py-0 px-1" style="font-size:.66rem;"
                    onclick="${abrirRubro(v.id, tipo)}" title="Ver historial (${lista.length})${state.isAdmin ? ' y agregar' : ''}">
              <i class="fas fa-folder-open me-1"></i>${lista.length}
            </button>
          </span>`;
    }

    /** Resumen para las tarjetas (vista de cuadrícula). */
    function docsChipsHTML(v) {
        const verif = principalDe(v.id, 'verificacion');
        const e = estadoVerificacion(verif);
        const neum = principalDe(v.id, 'neumaticos');
        const real = principalDe(v.id, 'mant_realizado');
        const chip = (cls, icon, txt, title) => `<span class="badge rounded-pill ${cls}" style="font-size:.7rem;" title="${title}"><i class="fas ${icon} me-1"></i>${txt}</span>`;
        return `<div class="d-flex flex-wrap gap-1 mb-2">
          ${verif ? chip(e.vencida ? 'bg-danger' : e.porVencer ? 'bg-warning text-dark' : 'bg-success', 'fa-clipboard-check', `Verif. ${fechaCorta(verif.fecha)}`, `Verificación vehicular · vigente hasta ${formatDate(e.vence)}`)
                  : chip('bg-light text-muted border', 'fa-clipboard-check', 'Sin verificación', 'Sin verificación vehicular registrada')}
          ${real ? chip('bg-light text-dark border', 'fa-screwdriver-wrench', `Mant. ${fechaCorta(real.fecha)}`, 'Último mantenimiento realizado') : ''}
          ${neum ? chip('bg-light text-dark border', 'fa-circle-dot', `Neum. ${fechaCorta(neum.fecha)}`, 'Último cambio de neumáticos') : ''}
        </div>`;
    }

    function refreshDocCell(vehId, tipo) {
        const cell = document.getElementById(`veh-cell-${tipo}-${vehId}`);
        const v = state.all.find(x => x.id === vehId);
        if (cell && v) cell.innerHTML = docCellHTML(v, tipo);
        if (state.view === 'grid') render();
        refreshDetailDocs(vehId);
    }

    function ensureDocsStyles() {
        if (document.getElementById('veh-docs-styles')) return;
        document.head.insertAdjacentHTML('beforeend', `<style id="veh-docs-styles">
          #veh-list-wrapper table{font-size:.82rem}
          #veh-list-wrapper thead th{white-space:normal;vertical-align:bottom;font-size:.76rem;line-height:1.15;padding:.55rem .45rem}
          #veh-list-wrapper tbody td{padding:.45rem .45rem}
          #veh-list-wrapper .veh-doc-cell{min-width:92px;font-size:.78rem}
          #veh-list-wrapper .veh-doc-cell .badge{font-size:.68rem;font-weight:600}
          #veh-list-wrapper th.veh-th-doc{min-width:100px;background:#12305f!important}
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
        const resumen = !principal ? '<span class="text-muted small">Sin registros</span>'
            : `${fechaDocHTML(principal, tipo, false)} ${pdfBtnHTML(principal)}`;
        return `
          <div class="veh-rubro">
            <div class="d-flex align-items-center justify-content-between flex-wrap gap-2">
              <div class="min-w-0">
                <div class="fw-bold small text-uppercase text-muted"><i class="fas ${cfg.icon} me-1"></i>${cfg.label}</div>
                <div class="mt-1 d-flex align-items-center gap-2 flex-wrap">${resumen}
                  ${lista.length > 1 ? `<span class="text-muted small">· ${lista.length} registros</span>` : ''}</div>
              </div>
              <div class="d-flex gap-2">
                ${lista.length ? `<button type="button" class="btn btn-sm btn-outline-secondary rounded-pill px-3" onclick="window.vehiculosModule.openDocsModal('${vehId}','${tipo}')"><i class="fas fa-folder-open me-1"></i>Historial</button>` : ''}
                ${state.isAdmin ? `<button type="button" class="btn btn-sm btn-outline-primary rounded-pill px-3" onclick="window.vehiculosModule.openDocsModal('${vehId}','${tipo}')"><i class="fas fa-plus me-1"></i>${tipo === 'verificacion' ? 'Registrar verificación' : 'Registrar cambio'}</button>` : ''}
              </div>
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
        const shown = new Promise(resolve => el.addEventListener('shown.bs.modal', () => requestAnimationFrame(resolve), { once: true }));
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

    // Visor de cualquier PDF del bucket privado vehiculos-resguardos.
    async function openPdfViewer({ vehId, path, nombre, meta }) {
        const id = vehId;
        ensureViewerUI();

        const request = (state.viewerRequest = (state.viewerRequest || 0) + 1);
        let pdf = null;
        try {
            const supabase = await window.ensureSupabaseClient();
            const { data, error } = await supabase.storage
                .from('vehiculos-resguardos')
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
            requestAnimationFrame(() => stage.scrollTo({ top: 0, left: Math.max(0, (stage.scrollWidth - stage.clientWidth) / 2), behavior: 'auto' }));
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
        }

        updateKPIs(state.all);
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
    function openDetail(id, foco) {
        const v = state.all.find(x => x.id === id);
        if (!v) return;

        const fullName  = [v.marca, v.submarca].filter(Boolean).join(' ');
        const tc        = TYPE_COLOR[v.tipo_vehiculo] || TYPE_COLOR['default'];
        const days      = daysUntil(v.vigencia_seguro);
        const imgSrc    = v.imagen_url || null;

        const insuranceAlert = (days !== null && days < 0)
            ? `<div class="alert alert-danger p-2 small mb-3"><i class="fas fa-exclamation-circle me-2"></i>Póliza <strong>VENCIDA</strong> desde ${formatDate(v.vigencia_seguro)}</div>`
            : (days !== null && days <= 30)
            ? `<div class="alert alert-warning p-2 small mb-3"><i class="fas fa-clock me-2"></i>Póliza vence en <strong>${days} días</strong> (${formatDate(v.vigencia_seguro)})</div>`
            : '';

        const body = document.getElementById('veh-detail-body');
        if (!body) return;

        body.innerHTML = `
          <!-- Cabecera de ficha -->
          <div class="rounded-3 mb-4 p-4 text-white d-flex align-items-center gap-4"
               style="background:linear-gradient(135deg,#0a1f44,#1a3a6e);">
            <div class="rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
                 style="width:72px;height:72px;background:rgba(255,255,255,.12);">
              <i class="fas ${tc.icon} fa-2x" style="color:rgba(255,255,255,.9);"></i>
            </div>
            <div>
              <div class="d-flex align-items-center gap-2 mb-1">
                <span class="badge rounded-pill fw-bold px-3 py-2" style="background:#E8770A;font-size:.85rem;">
                  ${v.codigo_aifa}
                </span>
                ${statusBadge(v.estado)}
              </div>
              <h4 class="fw-black mb-0">${fullName}</h4>
              <p class="mb-0 opacity-75 small">${v.tipo_vehiculo} · Modelo ${v.anio_modelo || '—'} · ${v.color || ''}</p>
            </div>
          </div>

          ${insuranceAlert}

          <!-- Foto -->
          ${imgSrc ? `<div class="mb-4 rounded-4 overflow-hidden shadow-sm" style="max-height:280px;">
            <img src="${imgSrc}" alt="${fullName}" class="w-100" style="object-fit:cover;max-height:280px;">
          </div>` : ''}

          <!-- Datos en grid -->
          <div class="row g-3">
            <!-- Col izquierda -->
            <div class="col-md-6">
              <h6 class="fw-bold text-uppercase small text-muted mb-2 letter-spacing-1">
                <i class="fas fa-clipboard-list me-1"></i>Datos de Registro
              </h6>
              <table class="table table-sm table-borderless mb-0">
                <tbody>
                  ${row2('Número de Serie', v.numero_serie, 'fa-barcode')}
                  ${row2('No. Económico',   v.numero_economico, 'fa-hashtag')}
                  ${row2('Placas',          v.placas, 'fa-car-side')}
                  ${row2('Área',            v.area_responsable, 'fa-building')}
                  ${row2('Responsable',        v.responsable_nombre, 'fa-user')}
                  ${row2('Número de Resguardo', (v.numero_resguardo || '—') + (v.resguardo_pdf_path
                        ? ` <button type="button" class="btn btn-sm btn-link p-0 ms-1 text-danger" style="font-size:.85rem;"
                                    onclick="window.vehiculosModule.viewResguardoPdf('${v.id}')"
                                    title="Ver PDF: ${escapeHtml(v.resguardo_pdf_nombre || 'resguardo.pdf')}">
                              <i class="fas fa-file-pdf"></i></button>`
                        : ''), 'fa-file-signature')}
                </tbody>
              </table>
            </div>
            <!-- Col derecha -->
            <div class="col-md-6">
              <h6 class="fw-bold text-uppercase small text-muted mb-2 letter-spacing-1">
                <i class="fas fa-cogs me-1"></i>Especificaciones Técnicas
              </h6>
              <table class="table table-sm table-borderless mb-0">
                <tbody>
                  ${row2('Combustible',  v.combustible,  'fa-gas-pump')}
                  ${row2('Transmisión',  v.transmision,  'fa-cog')}
                  ${row2('Capacidad',    v.capacidad_pasajeros ? v.capacidad_pasajeros + ' personas' : '—', 'fa-users')}
                </tbody>
              </table>
            </div>
            <!-- Seguro (ancho completo) -->
            <div class="col-12">
              <hr class="my-2">
              <h6 class="fw-bold text-uppercase small text-muted mb-2">
                <i class="fas fa-shield-alt me-1"></i>Seguro Vehicular
              </h6>
              <table class="table table-sm table-borderless mb-0">
                <tbody>
                  ${row2('Aseguradora', v.aseguradora, 'fa-building-shield')}
                  ${row2('Póliza No.',  v.poliza_numero, 'fa-file-contract')}
                  ${row2('Descripción', v.poliza_descripcion, 'fa-align-left')}
                  ${row2('Vigencia',    formatDate(v.vigencia_seguro) + ' ' + (days !== null ? (days >= 0 ? `<span class="text-muted small">(${days}d restantes)</span>` : `<span class="text-danger small">(VENCIDA)</span>`) : ''), 'fa-calendar-check')}
                </tbody>
              </table>
            </div>
            ${v.notas ? `<div class="col-12"><hr class="my-2">
              <h6 class="fw-bold text-uppercase small text-muted mb-2"><i class="fas fa-sticky-note me-1"></i>Notas</h6>
              <p class="small text-muted mb-0 ps-2">${v.notas}</p>
            </div>` : ''}

            <!-- Verificación vehicular y cambio de neumáticos -->
            <div class="col-12">
              <hr class="my-2">
              <h6 class="fw-bold text-uppercase small text-muted mb-2">
                <i class="fas fa-clipboard-check me-1"></i>Verificación y neumáticos
              </h6>
              <div id="veh-ficha-rubros" data-veh="${v.id}">
                ${rubroFichaHTML(v.id, 'verificacion')}${rubroFichaHTML(v.id, 'neumaticos')}
              </div>
            </div>

            <!-- Mantenimientos realizados -->
            <div class="col-12" id="veh-ficha-mant">
              <hr class="my-2">
              <div class="d-flex align-items-center justify-content-between mb-2 flex-wrap gap-2">
                <h6 class="fw-bold text-uppercase small text-muted mb-0">
                  <i class="fas fa-wrench me-1"></i>Mantenimientos Realizados
                </h6>
                ${state.isAdmin ? `<button type="button" class="btn btn-sm btn-outline-primary rounded-pill px-3"
                        onclick="window.vehiculosModule.openMantModal('${v.id}')">
                  <i class="fas fa-plus me-1"></i>Registrar mantenimiento
                </button>` : ''}
              </div>
              <div id="veh-mant-list" data-veh="${v.id}">
                <p class="small text-muted text-center py-3 mb-0">
                  <span class="spinner-border spinner-border-sm me-2"></span>Cargando historial…
                </p>
              </div>
            </div>
          </div>`;

        document.getElementById('veh-detail-title').textContent = `${v.codigo_aifa} · ${fullName}`;

        // Botón editar (solo admin)
        const editBtn = document.getElementById('veh-detail-edit-btn');
        if (editBtn) {
            editBtn.classList.toggle('d-none', !state.isAdmin);
            editBtn.onclick = () => { closeDetailModal(); openFormModal(v.id); };
        }

        const detailEl = document.getElementById('veh-detail-modal');
        const modal = bootstrap.Modal.getOrCreateInstance(detailEl);
        if (foco === 'mant_realizado') {
            detailEl.addEventListener('shown.bs.modal', () => {
                document.getElementById('veh-ficha-mant')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, { once: true });
        }
        modal.show();
        loadMantenimientos(v.id);
    }

    // ── Mantenimientos: helpers de presentación ───────────────
    function mantTypeBadge(tipo) {
        const map = { 'Preventivo': 'bg-info text-dark', 'Correctivo': 'bg-warning text-dark' };
        return `<span class="badge ${map[tipo] || 'bg-secondary'}">${tipo || '—'}</span>`;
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
        if (!rows.length) {
            return `<p class="small text-muted text-center py-3 mb-0">Sin mantenimientos registrados.</p>`;
        }
        return `
          <div class="table-responsive">
            <table class="table table-sm table-hover align-middle mb-0">
              <thead>
                <tr class="small text-muted text-uppercase">
                  <th>Fecha</th><th>PDF</th><th>Tipo</th><th>Descripción</th><th>Km</th>
                  <th>Costo</th><th>Taller</th><th>Responsable</th><th>Próximo</th>
                  ${state.isAdmin ? '<th></th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${rows.map(m => `
                  <tr>
                    <td class="small text-nowrap">${formatDate(String(m.fecha).slice(0, 10))}</td>
                    <td class="text-nowrap">${pdfAccionesHTML(m.origen === 'doc' ? 'doc' : 'mant', m)}</td>
                    <td>${mantTypeBadge(m.tipo)}</td>
                    <td class="small">${escapeHtml(m.descripcion)}</td>
                    <td class="small text-nowrap">${m.kilometraje != null ? Number(m.kilometraje).toLocaleString('es-MX') + ' km' : '—'}</td>
                    <td class="small text-nowrap">${formatMoney(m.costo)}</td>
                    <td class="small">${m.taller ? escapeHtml(m.taller) : '—'}</td>
                    <td class="small">${m.responsable ? escapeHtml(m.responsable) : '—'}</td>
                    <td class="small text-nowrap">${m.proximo_mantenimiento ? formatDate(m.proximo_mantenimiento) : '—'}</td>
                    ${state.isAdmin ? `<td class="text-center">
                      ${m.origen === 'doc'
                        ? `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="window.vehiculosModule.deleteDoc('${m.id}')" title="Eliminar registro"><i class="fas fa-trash-alt"></i></button>`
                        : `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2"
                              onclick="window.vehiculosModule.deleteMantenimiento('${m.id}','${m.vehiculo_id}')"
                              title="Eliminar registro">
                        <i class="fas fa-trash-alt"></i>
                      </button>`}
                    </td>` : ''}
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>`;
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

    function row2(label, value, icon) {
        return `<tr>
          <td class="text-muted small py-1" style="width:40%;white-space:nowrap;">
            <i class="fas ${icon} me-1 opacity-50"></i>${label}
          </td>
          <td class="fw-semibold small py-1">${value || '—'}</td>
        </tr>`;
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
            await Promise.all([loadDocs(supabase), loadMants(supabase)]);

            // Detectar rol admin
            const role = sessionStorage.getItem('user_role') || '';
            state.isAdmin = ['admin', 'superadmin'].includes(role);

            // Mostrar botón agregar si admin
            const addBtn = document.getElementById('veh-add-btn');
            if (addBtn) addBtn.classList.toggle('d-none', !state.isAdmin);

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

    // ── Inicialización del módulo (llamada al entrar a sección)
    function init() {
        // Bind filtros (solo primera vez, usando flag en el DOM)
        const search = document.getElementById('veh-search');
        if (search && !search.dataset.bound) {
            search.dataset.bound = '1';
            search.addEventListener('input', applyFilters);
            ['veh-filter-tipo','veh-filter-estado','veh-filter-combustible'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.addEventListener('change', applyFilters);
            });
        }
        load();
    }

    // ── API pública ───────────────────────────────────────────
    window.vehiculosModule = {
        init,
        reload:          () => load(true),
        openDetail,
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
        handlePhotoChange
    };

    // Funciones globales para onclick en HTML
    window.setVehView         = mode => window.vehiculosModule.setView(mode);
    window.openVehModal       = ()   => window.vehiculosModule.openFormModal(null);
    window.saveVehForm        = ()   => window.vehiculosModule.saveVehiculo();
    window.deleteVeh          = id   => window.vehiculosModule.deleteVehiculo(id);
    window.vehPhotoChanged    = el   => window.vehiculosModule.handlePhotoChange(el);

})();
