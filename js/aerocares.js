
(function() {
    let hasLoadedAerocares = false;
    let hasLoadedOperadores = false;
    let hasLoadedPosiciones = false;
    let hasLoadedAeropuertos = false;
    let _aeropuertosAll = [];
    let hasLoadedMechAerolineas = false;
    let _mechAerolineasAll = [];
    let _mechAerolineasFilter = 'all';

    // --- UTILIDADES DE INTERFAZ ---
    function esc(v) {
        return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
    const sinAcentos = v => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

    // Conteos del resumen del catálogo (se llenan al cargar cada catálogo).
    const conteos = { aerocares: null, operadores: null, tiaVencidas: 0, tiaPorVencer: 0, posiciones: null, aeropuertos: null, aerolineas: null };
    const KPIS = [
        { clave: 'aerocares',   tab: 'tab-mech-cat-aerocares',   label: 'Aerocares',           icono: 'fa-bus',          color: '#2462af' },
        { clave: 'operadores',  tab: 'tab-mech-cat-operadores',  label: 'Operadores activos',  icono: 'fa-id-card',      color: '#15803d' },
        { clave: 'posiciones',  tab: 'tab-mech-cat-posiciones',  label: 'Posiciones',          icono: 'fa-map-pin',      color: '#7c3aed' },
        { clave: 'aeropuertos', tab: 'tab-mech-cat-aeropuertos', label: 'Aeropuertos',         icono: 'fa-plane-arrival', color: '#0891b2' },
        { clave: 'aerolineas',  tab: 'tab-mech-cat-aerolineas',  label: 'Aerolíneas',          icono: 'fa-plane',        color: '#ea580c' }
    ];

    function pintarResumen() {
        const box = document.getElementById('mech-cat-resumen');
        if (box) {
            const activa = document.querySelector('#mechCatalogsTabs .nav-link.active')?.id;
            box.innerHTML = KPIS.map(k => {
                const n = conteos[k.clave];
                let extra = '';
                if (k.clave === 'operadores' && n != null) {
                    extra = conteos.tiaVencidas
                        ? `<div class="mc-kpi__extra bad"><i class="fas fa-exclamation-triangle me-1"></i>${conteos.tiaVencidas} TIA vencida${conteos.tiaVencidas === 1 ? '' : 's'}</div>`
                        : conteos.tiaPorVencer
                        ? `<div class="mc-kpi__extra warn"><i class="fas fa-clock me-1"></i>${conteos.tiaPorVencer} TIA por vencer</div>`
                        : '<div class="mc-kpi__extra ok"><i class="fas fa-check me-1"></i>TIA vigentes</div>';
                }
                return `<button type="button" class="mc-kpi ${activa === k.tab ? 'is-activo' : ''}" data-mc-tab="${k.tab}">
                    <span class="mc-kpi__ico" style="--c:${k.color}"><i class="fas ${k.icono}"></i></span>
                    <span><div class="mc-kpi__n">${n == null ? '—' : n}</div><div class="mc-kpi__l">${k.label}</div>${extra}</span>
                </button>`;
            }).join('');
        }
        KPIS.forEach(k => {
            const el = document.querySelector(`.mc-tab-n[data-n="${k.clave}"]`);
            if (el) el.textContent = conteos[k.clave] == null ? '' : conteos[k.clave];
        });
    }

    function setConteo(clave, n) {
        conteos[clave] = n;
        pintarResumen();
    }

    // Columnas técnicas que no le dicen nada a quien consulta el catálogo.
    const COLUMNAS_OCULTAS = /^(id|uuid|created_at|updated_at|inserted_at|createdat|updatedat|actualizado_en|creado_en)$/i;
    const ESTADO_COL = /estado|estatus|status|activo|situaci/i;

    function tituloColumna(h) {
        const t = String(h).replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
        return t.charAt(0).toUpperCase() + t.slice(1);
    }

    function valorCelda(h, val) {
        if (val === null || val === undefined || val === '') return '<span class="text-muted">—</span>';
        if (typeof val === 'boolean') return val ? '<span class="mc-pill ok">Sí</span>' : '<span class="mc-pill neutral">No</span>';
        if (typeof val === 'object') return esc(JSON.stringify(val));
        if (ESTADO_COL.test(h)) {
            const v = sinAcentos(val);
            const cls = /(^|\b)(activo|operativo|disponible|vigente|en servicio|ok|si)\b/.test(v) ? 'ok'
                : /(mantenimiento|taller|revision|pendiente)/.test(v) ? 'warn'
                : /(baja|fuera|inactivo|averiado|danad|no disponible)/.test(v) ? 'bad' : 'neutral';
            return `<span class="mc-pill ${cls}">${esc(val)}</span>`;
        }
        return esc(val);
    }

    // --- TABLA GENÉRICA (con búsqueda) ---
    function renderGenericTable(data, container, opciones = {}) {
        if (!data || !data.length) return;
        const todas = Object.keys(data[0]);
        const headers = todas.filter(h => !COLUMNAS_OCULTAS.test(h));
        const cols = headers.length ? headers : todas;
        const nombre = opciones.nombre || 'registros';

        container.innerHTML = `
            <div class="mc-herr mb-2">
                <div class="mc-buscar"><i class="fas fa-search"></i>
                    <input type="search" class="form-control form-control-sm" placeholder="Buscar en ${esc(nombre)}…" data-mc-buscar></div>
            </div>
            <div class="mc-tabla-wrap">
                <div class="mc-tabla-scroll">
                    <table class="table mc-tabla mb-0">
                        <thead><tr>${cols.map(h => `<th>${esc(tituloColumna(h))}</th>`).join('')}</tr></thead>
                        <tbody></tbody>
                    </table>
                </div>
                <div class="mc-pie"><span data-mc-total></span></div>
            </div>`;

        const tbody = container.querySelector('tbody');
        const total = container.querySelector('[data-mc-total]');
        const filas = data.map(row => ({ row, texto: sinAcentos(cols.map(h => row[h]).join(' ')) }));
        const pintar = (q) => {
            const vis = q ? filas.filter(f => f.texto.includes(q)) : filas;
            tbody.innerHTML = vis.length
                ? vis.map(f => `<tr>${cols.map(h => `<td class="text-nowrap">${valorCelda(h, f.row[h])}</td>`).join('')}</tr>`).join('')
                : `<tr><td colspan="${cols.length}"><div class="mc-vacio"><i class="fas fa-search"></i>Nada coincide con la búsqueda.</div></td></tr>`;
            total.textContent = q ? `${vis.length} de ${data.length} ${nombre}` : `Total: ${data.length} ${nombre}`;
        };
        container.querySelector('[data-mc-buscar]').addEventListener('input', e => pintar(sinAcentos(e.target.value.trim())));
        pintar('');
    }

    // --- AEROCARES ---
    async function loadAerocaresData() {
        const container = document.getElementById('table-aerocares-container');
        if (!container) return;
        
        container.innerHTML = '<div class="text-center py-5 text-muted"><i class="fas fa-spinner fa-spin me-2"></i>Cargando datos de Aerocares...</div>';

        try {
            const supabase = await window.ensureSupabaseClient();
            
            let { data, error } = await supabase.from('Aerocares').select('*');

            if (error && (error.code === '42P01' || error.message.includes('does not exist'))) {
                 console.warn("Table 'Aerocares' not found, trying 'aerocares'...");
                 const result = await supabase.from('aerocares').select('*');
                 data = result.data;
                 error = result.error;
            }

            if (error) throw error;

            if (!data || data.length === 0) {
                container.innerHTML = '<div class="alert alert-info text-center m-3">No hay registros de Aerocares en la base de datos.</div>';
                return;
            }

            renderGenericTable(data, container, { nombre: 'aerocares' });
            hasLoadedAerocares = true;
            setConteo('aerocares', data.length);

            // Expose globally so other modules (e.g. abordadores-registro) can use it
            window._aerocaresCatalogData = data;
            document.dispatchEvent(new CustomEvent('aerocaresCatalogLoaded', { detail: data }));

        } catch (err) {
            console.error('Error loading Aerocares:', err);
            container.innerHTML = `<div class="alert alert-danger m-3">Error al cargar datos: ${err.message}</div>`;
        }
    }

    // --- OPERADORES AEROCARES ---
    // public.aerocares_operadores (db/aerocares_operadores.sql): la lista vigente
    // queda activa (verde) y la anterior se conserva como inactiva. Si esa tabla
    // aún no existe, se muestra la tabla anterior "Operadores Aerocares".
    let _operadores = [];
    let _opFiltro = 'activos';

    function diasA(fecha) {
        if (!fecha) return null;
        const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
        return Math.round((new Date(String(fecha).slice(0, 10) + 'T00:00:00') - hoy) / 86400000);
    }

    function tiaBadge(fecha) {
        const dias = diasA(fecha);
        if (dias === null) return '<span class="mc-pill neutral">Sin dato</span>';
        const txt = new Date(String(fecha).slice(0, 10) + 'T00:00:00').toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
        if (dias < 0)   return `<span class="mc-pill bad" title="Venció hace ${-dias} días">${txt} · Vencida</span>`;
        if (dias <= 60) return `<span class="mc-pill warn" title="Vence en ${dias} días">${txt} · Vence en ${dias}d</span>`;
        return `<span class="mc-pill ok" title="Vence en ${dias} días">${txt} · Vigente</span>`;
    }

    function iniciales(nombre) {
        const p = String(nombre || '').trim().split(/\s+/).filter(Boolean);
        return ((p[0]?.[0] || '') + (p.length > 2 ? p[p.length - 2][0] : (p[1]?.[0] || ''))).toUpperCase();
    }

    function tarjetaOperador(r) {
        const activo = r.activo !== false;
        return `
            <article class="op-card ${activo ? 'is-activo' : 'is-inactivo'}">
                <div class="op-avatar" aria-hidden="true">${esc(iniciales(r.nombre))}</div>
                <div class="op-info">
                    <div class="op-nombre">${esc(r.nombre)}</div>
                    <div class="op-meta"><span class="op-num">${esc(r.no_empleado)}</span> · ${esc(r.puesto || 'Operador')}</div>
                    ${activo ? `<div class="op-tia"><i class="fas fa-id-card"></i>TIA ${tiaBadge(r.vigencia_tia)}</div>` : ''}
                </div>
                <span class="op-estado">${activo ? '<span class="mc-pill ok"><i class="fas fa-circle me-1" style="font-size:.5rem;vertical-align:middle"></i>Activo</span>' : '<span class="mc-pill neutral">Inactivo</span>'}</span>
            </article>`;
    }

    function pintarOperadores() {
        const container = document.getElementById('table-operadores-aerocares-container');
        if (!container) return;
        const activos = _operadores.filter(r => r.activo !== false);
        const inactivos = _operadores.filter(r => r.activo === false);
        const q = sinAcentos(container.querySelector('[data-op-buscar]')?.value.trim() || '');
        const coincide = r => !q || sinAcentos(`${r.nombre} ${r.no_empleado} ${r.puesto}`).includes(q);
        const ver = (lista) => lista.filter(coincide);

        let cuerpo = '';
        if (_opFiltro !== 'inactivos') {
            const a = ver(activos);
            cuerpo += `<div class="op-sec">Activos · ${a.length}</div>` +
                (a.length ? `<div class="op-grid">${a.map(tarjetaOperador).join('')}</div>` : '<div class="mc-vacio"><i class="fas fa-user-slash"></i>Ningún operador activo coincide.</div>');
        }
        if (_opFiltro !== 'activos') {
            const i = ver(inactivos);
            cuerpo += `<div class="op-sec">Inactivos · lista anterior · ${i.length}</div>` +
                (i.length ? `<div class="op-grid">${i.map(tarjetaOperador).join('')}</div>` : '<div class="mc-vacio"><i class="fas fa-user-slash"></i>Sin operadores inactivos.</div>');
        }
        const zona = container.querySelector('[data-op-cuerpo]');
        if (zona) zona.innerHTML = cuerpo;
        container.querySelectorAll('[data-op-filtro]').forEach(b => b.classList.toggle('is-on', b.dataset.opFiltro === _opFiltro));
    }

    function renderOperadoresAerocares(rows, container) {
        _operadores = rows;
        const activos = rows.filter(r => r.activo !== false);
        const inactivos = rows.length - activos.length;
        conteos.tiaVencidas = activos.filter(r => { const d = diasA(r.vigencia_tia); return d !== null && d < 0; }).length;
        conteos.tiaPorVencer = activos.filter(r => { const d = diasA(r.vigencia_tia); return d !== null && d >= 0 && d <= 60; }).length;
        setConteo('operadores', activos.length);
        container.innerHTML = `
            <div class="mc-herr mb-1">
                <div class="mc-seg" role="group" aria-label="Mostrar">
                    <button type="button" data-op-filtro="activos">Activos (${activos.length})</button>
                    <button type="button" data-op-filtro="inactivos">Inactivos (${inactivos})</button>
                    <button type="button" data-op-filtro="todos">Todos</button>
                </div>
                <div class="mc-buscar"><i class="fas fa-search"></i>
                    <input type="search" class="form-control form-control-sm" placeholder="Nombre o no. de empleado…" data-op-buscar></div>
            </div>
            <div data-op-cuerpo></div>`;
        container.querySelectorAll('[data-op-filtro]').forEach(b => b.addEventListener('click', () => { _opFiltro = b.dataset.opFiltro; pintarOperadores(); }));
        container.querySelector('[data-op-buscar]').addEventListener('input', pintarOperadores);
        pintarOperadores();
    }

    async function loadOperadoresAerocaresData() {
        const container = document.getElementById('table-operadores-aerocares-container');
        if (!container) return;

        container.innerHTML = '<div class="text-center py-5 text-muted"><i class="fas fa-spinner fa-spin me-2"></i>Cargando datos de Operadores...</div>';

        try {
            const supabase = await window.ensureSupabaseClient();

            const nueva = await supabase
                .from('aerocares_operadores')
                .select('no_empleado,nombre,puesto,vigencia_tia,activo,orden')
                .order('activo', { ascending: false })
                .order('orden', { ascending: true })
                .order('nombre', { ascending: true });

            if (!nueva.error) {
                if (!nueva.data || nueva.data.length === 0) {
                    container.innerHTML = '<div class="mc-vacio"><i class="fas fa-users"></i>No hay operadores de aerocares registrados.</div>';
                    return;
                }
                renderOperadoresAerocares(nueva.data, container);
                hasLoadedOperadores = true;
                return;
            }
            console.warn('[aerocares] aerocares_operadores no disponible (¿falta db/aerocares_operadores.sql?):', nueva.error.message);

            // Tabla anterior, tal como se mostraba.
            let { data, error } = await supabase.from('Operadores Aerocares').select('*');
            if (error) throw error;
            if (!data || data.length === 0) {
                container.innerHTML = '<div class="alert alert-info text-center m-3">No hay registros de Operadores en la base de datos.</div>';
                return;
            }
            renderGenericTable(data, container, { nombre: 'operadores' });
            hasLoadedOperadores = true;
            setConteo('operadores', data.length);

        } catch (err) {
            console.error('Error loading Operadores Aerocares:', err);
            container.innerHTML = `<div class="alert alert-danger m-3">Error al cargar datos: ${esc(err.message)}</div>`;
        }
    }

    // --- POSICIONES AEROCARES ---
    async function loadPosicionesAerocaresData() {
        const container = document.getElementById('table-posiciones-aerocares-container');
        if (!container) return;
        
        container.innerHTML = '<div class="text-center py-5 text-muted"><i class="fas fa-spinner fa-spin me-2"></i>Cargando datos de Posiciones...</div>';

        try {
            const supabase = await window.ensureSupabaseClient();
            
            // Try 'Posiciones Aerocares'
            let { data, error } = await supabase.from('Posiciones Aerocares').select('*');

            if (error) {
                 // Try snake_case callbacks
                 console.warn("Table 'Posiciones Aerocares' error, trying alternatives...", error.message);
                 let attempts = ['posiciones_aerocares', 'Posiciones_Aerocares', 'PosicionesAerocares'];
                 
                 for (const tableName of attempts) {
                    const res = await supabase.from(tableName).select('*');
                    if (!res.error) {
                        data = res.data;
                        error = null;
                        break;
                    }
                 }
            }

            if (error) throw error;

            if (!data || data.length === 0) {
                container.innerHTML = '<div class="alert alert-info text-center m-3">No hay registros de Posiciones en la base de datos.</div>';
                return;
            }

            renderGenericTable(data, container, { nombre: 'posiciones' });
            hasLoadedPosiciones = true;
            setConteo('posiciones', data.length);

        } catch (err) {
            console.error('Error loading Posiciones Aerocares:', err);
            container.innerHTML = `<div class="alert alert-danger m-3">Error al cargar datos: ${err.message}</div>`;
        }
    }


    // --- AEROPUERTOS ---
    function renderAeropuertosTable(rows) {
        const container = document.getElementById('table-mech-cat-aeropuertos-container');
        if (!container) return;
        if (!rows || !rows.length) {
            container.innerHTML = '<div class="alert alert-info m-3">No hay registros.</div>';
            return;
        }
        container.innerHTML = `
          <div class="mc-tabla-wrap"><div class="mc-tabla-scroll">
            <table class="table mc-tabla mb-0">
                <thead><tr>
                    <th>IATA</th>
                    <th>ICAO</th>
                    <th>Nombre</th>
                    <th>País</th>
                    <th>Ciudad</th>
                    <th>Tipo</th>
                </tr></thead>
                <tbody>
                    ${rows.map(r => `<tr>
                        <td><span class="badge bg-secondary">${esc(r.iata)}</span></td>
                        <td class="text-muted small">${esc(r.icao)}</td>
                        <td>${esc(r.nombre)}</td>
                        <td>${esc(r.pais)}</td>
                        <td>${esc(r.ciudad)}</td>
                        <td>${r.tipo ? `<span class="badge ${r.tipo==='Domestic'?'bg-info text-dark':'bg-primary'}">${esc(r.tipo)}</span>` : ''}</td>
                    </tr>`).join('')}
                </tbody>
            </table></div>
            <div class="mc-pie"><span>Total: ${rows.length} aeropuertos</span></div>
          </div>
        `;
    }

    async function loadAeropuertosData() {
        const container = document.getElementById('table-mech-cat-aeropuertos-container');
        if (!container) return;
        container.innerHTML = '<div class="text-center py-5 text-muted"><i class="fas fa-spinner fa-spin me-2"></i>Cargando aeropuertos...</div>';
        try {
            const supabase = await window.ensureSupabaseClient();
            const { data, error } = await supabase.from('aeropuertos').select('*').order('iata', { ascending: true });
            if (error) throw error;
            _aeropuertosAll = data || [];
            hasLoadedAeropuertos = true;
            setConteo('aeropuertos', _aeropuertosAll.length);
            renderAeropuertosTable(_aeropuertosAll);
        } catch (err) {
            console.error('Error loading Aeropuertos:', err);
            if (container) container.innerHTML = `<div class="alert alert-danger m-3">Error al cargar: ${err.message}</div>`;
        }
    }

    window.mechCatAeropuertosFilter = function () {
        const q = (document.getElementById('mech-cat-aeropuertos-search')?.value || '').toLowerCase().trim();
        if (!q) { renderAeropuertosTable(_aeropuertosAll); return; }
        renderAeropuertosTable(_aeropuertosAll.filter(r =>
            ['iata','icao','nombre','pais','ciudad','tipo'].some(k => r[k] && String(r[k]).toLowerCase().includes(q))
        ));
    };

    // Conteos del resumen sin esperar a abrir cada catálogo.
    async function precargarConteos() {
        try {
            const sb = await window.ensureSupabaseClient();
            const contar = async (tabla, filtro) => {
                let q = sb.from(tabla).select('*', { count: 'exact', head: true });
                if (filtro) q = filtro(q);
                const { count, error } = await q;
                return error ? null : count;
            };
            const [aerocares, posiciones, aeropuertos] = await Promise.all([
                contar('Aerocares'), contar('Posiciones Aerocares'), contar('aeropuertos')
            ]);
            if (conteos.aerocares == null && aerocares != null) conteos.aerocares = aerocares;
            if (conteos.posiciones == null && posiciones != null) conteos.posiciones = posiciones;
            if (conteos.aeropuertos == null && aeropuertos != null) conteos.aeropuertos = aeropuertos;
            const ops = await sb.from('aerocares_operadores').select('vigencia_tia,activo').eq('activo', true);
            if (!ops.error && conteos.operadores == null) {
                const filas = ops.data || [];
                conteos.tiaVencidas = filas.filter(r => { const d = diasA(r.vigencia_tia); return d !== null && d < 0; }).length;
                conteos.tiaPorVencer = filas.filter(r => { const d = diasA(r.vigencia_tia); return d !== null && d >= 0 && d <= 60; }).length;
                conteos.operadores = filas.length;
            }
            if (!hasLoadedMechAerolineas) loadMechAerolineasData();
            pintarResumen();
        } catch (err) {
            console.warn('[aerocares] conteos del catálogo:', err?.message || err);
        }
    }

    // Initialize listeners
    function init() {
        pintarResumen();
        document.getElementById('mech-cat-resumen')?.addEventListener('click', e => {
            const b = e.target.closest('[data-mc-tab]');
            const tab = b && document.getElementById(b.dataset.mcTab);
            if (tab && window.bootstrap?.Tab) window.bootstrap.Tab.getOrCreateInstance(tab).show();
        });
        document.getElementById('mechCatalogsTabs')?.addEventListener('shown.bs.tab', pintarResumen);
        precargarConteos();

        // Pre-load aerocares catalog silently on startup so datalist autocomplete is ready
        // even if the user never visits the Catálogo tab.
        loadAerocaresDataSilent();
        // Pre-load aeropuertos data for airport search autocomplete
        ensureAirportDataSilent();

        // Aerocares Tab
        const tabAerocares = document.getElementById('tab-mech-cat-aerocares');
        if (tabAerocares) {
            tabAerocares.addEventListener('shown.bs.tab', () => {
                if (!hasLoadedAerocares) loadAerocaresData();
            });
            if (tabAerocares.classList.contains('active')) loadAerocaresData();
        }

        // Operadores Tab
        const tabOperadores = document.getElementById('tab-mech-cat-operadores');
        if (tabOperadores) {
            tabOperadores.addEventListener('shown.bs.tab', () => {
                if (!hasLoadedOperadores) loadOperadoresAerocaresData();
            });
            // Usually not active by default, but check anyway
            if (tabOperadores.classList.contains('active')) loadOperadoresAerocaresData();
        }

        // Posiciones Tab
        const tabPosiciones = document.getElementById('tab-mech-cat-posiciones');
        if (tabPosiciones) {
            tabPosiciones.addEventListener('shown.bs.tab', () => {
                if (!hasLoadedPosiciones) loadPosicionesAerocaresData();
            });
            if (tabPosiciones.classList.contains('active')) loadPosicionesAerocaresData();
        }

        // Aeropuertos Tab
        const tabAeropuertos = document.getElementById('tab-mech-cat-aeropuertos');
        if (tabAeropuertos) {
            tabAeropuertos.addEventListener('shown.bs.tab', () => {
                if (!hasLoadedAeropuertos) loadAeropuertosData();
            });
            if (tabAeropuertos.classList.contains('active')) loadAeropuertosData();
        }

        // Aerolíneas tab
        const tabAerolineas = document.getElementById('tab-mech-cat-aerolineas');
        if (tabAerolineas) {
            tabAerolineas.addEventListener('shown.bs.tab', () => {
                if (!hasLoadedMechAerolineas) loadMechAerolineasData();
            });
            if (tabAerolineas.classList.contains('active')) loadMechAerolineasData();
        }
    }

    // --- AEROLÍNEAS DE PASAJEROS ---
    function renderMechAerolineas(rows) {
        const container = document.getElementById('table-mech-cat-aerolineas-container');
        if (!container) return;
        if (!rows.length) {
            container.innerHTML = '<div class="mc-vacio"><i class="fas fa-plane"></i>No hay aerolíneas que coincidan.</div>';
            return;
        }
        const GURL = iata => `https://www.gstatic.com/flights/airline_logos/70px/${iata}.png`;
        const typeColor = { nacional: '#16a34a', internacional: '#1d4ed8' };
        container.innerHTML = `
          <div class="mc-tabla-wrap"><div class="mc-tabla-scroll">
            <table class="table mc-tabla mb-0">
                <thead><tr>
                    <th style="width:70px">Logo</th>
                    <th>Aerolínea</th>
                    <th style="width:70px">IATA</th>
                    <th style="width:70px">ICAO</th>
                    <th>Tipo</th>
                </tr></thead>
                <tbody>
                ${rows.map(a => {
                    const logoSrc = a.logo_url || (a.iata ? GURL(a.iata) : '');
                    const logoCell = logoSrc
                        ? `<img src="${esc(logoSrc)}" alt="${esc(a.name)}" style="max-width:52px;max-height:30px;object-fit:contain" onerror="this.style.display='none'">`
                        : `<span style="font-size:.6rem;color:#9ca3af">Sin logo</span>`;
                    const types = (a.types || []).filter(t => t !== 'carga');
                    const badges = types.map(t =>
                        `<span style="background:${typeColor[t]||'#6b7280'};color:#fff;border-radius:4px;padding:1px 7px;font-size:.6rem">${esc(t)}</span>`
                    ).join(' ');
                    return `<tr>
                        <td style="vertical-align:middle;padding:5px 8px">${logoCell}</td>
                        <td style="font-weight:600;font-size:.82rem;vertical-align:middle">${esc(a.name)}</td>
                        <td style="vertical-align:middle">${a.iata ? `<code style="background:#e9ecef;padding:1px 6px;border-radius:3px;font-size:.8rem">${esc(a.iata)}</code>` : ''}</td>
                        <td style="vertical-align:middle;color:#6b7280;font-size:.78rem">${esc(a.icao || '')}</td>
                        <td style="vertical-align:middle">${badges}</td>
                    </tr>`;
                }).join('')}
                </tbody>
            </table></div>
            <div class="mc-pie"><span>Total: ${rows.length} aerolíneas</span></div>
          </div>
        `;
    }

    async function loadMechAerolineasData() {
        const container = document.getElementById('table-mech-cat-aerolineas-container');
        if (!container) return;
        container.innerHTML = '<div class="text-center py-5 text-muted"><i class="fas fa-spinner fa-spin me-2"></i>Cargando aerolíneas...</div>';
        try {
            const supabase = await window.ensureSupabaseClient();
            const { data, error } = await supabase
                .from('airlines')
                .select('id,name,iata,icao,logo_url,types')
                .order('name', { ascending: true });
            if (error) throw error;
            // Solo pasajeros: incluyen nacional o internacional
            _mechAerolineasAll = (data || []).filter(a =>
                (a.types || []).some(t => t === 'nacional' || t === 'internacional')
            );
            hasLoadedMechAerolineas = true;
            setConteo('aerolineas', _mechAerolineasAll.length);
            mechCatAerolineasApply();
        } catch (err) {
            console.error('Error loading Aerolíneas:', err);
            if (container) container.innerHTML = `<div class="alert alert-danger m-3">Error al cargar: ${err.message}</div>`;
        }
    }

    function mechCatAerolineasApply() {
        const q = (document.getElementById('mech-cat-aerolineas-search')?.value || '').toLowerCase().trim();
        let rows = _mechAerolineasAll;
        if (_mechAerolineasFilter !== 'all') rows = rows.filter(a => (a.types||[]).includes(_mechAerolineasFilter));
        if (q) rows = rows.filter(a => [a.name,a.iata,a.icao].join(' ').toLowerCase().includes(q));
        renderMechAerolineas(rows);
    }

    window.mechCatAerolineasFilter = mechCatAerolineasApply;

    window.mechCatAerolineasSetFilter = function (f, btn) {
        _mechAerolineasFilter = f;
        document.querySelectorAll('#subpane-mech-cat-aerolineas .btn-group .btn').forEach(b => b.classList.remove('active'));
        if (btn) btn.classList.add('active');
        mechCatAerolineasApply();
    };

    // Silent prefetch of aeropuertos table for autocomplete in Aerocares form
    async function ensureAirportDataSilent() {
        if (window._aeropuertosData?.length) return;
        try {
            const supabase = await window.ensureSupabaseClient();
            const { data, error } = await supabase.from('aeropuertos').select('*').order('iata', { ascending: true });
            if (!error && data?.length) window._aeropuertosData = data;
        } catch (_) {}
    }

    // Airline search autocomplete — attach to an input element by ID
    window.initAirlineSearchInput = function (inputId) {
        const input    = document.getElementById(inputId);
        const dropdown = document.getElementById('ao-airline-dropdown');
        const info     = document.getElementById('ao-airline-info');
        if (!input || !dropdown) return;

        const GURL = iata => `https://www.gstatic.com/flights/airline_logos/70px/${iata}.png`;
        const esc  = v => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

        function typeColor(t) { return t === 'nacional' ? '#16a34a' : '#1d4ed8'; }

        function showInfo(a) {
            if (!info) return;
            if (!a) { info.innerHTML = ''; return; }
            const types = (a.types || []).filter(t => t === 'nacional' || t === 'internacional');
            const badges = types.map(t =>
                `<span style="background:${typeColor(t)};color:#fff;border-radius:3px;padding:0 5px;font-size:.58rem;margin-right:3px">${esc(t)}</span>`
            ).join('');
            info.innerHTML = `${badges}<strong style="color:#1e3a5f">${esc(a.icao || a.iata)}</strong>&nbsp;—&nbsp;${esc(a.name)}`;
        }

        async function getAirlineData() {
            if (window._mechAerolineasAll?.length) return window._mechAerolineasAll;
            try {
                const sb = await window.ensureSupabaseClient();
                const { data, error } = await sb.from('airlines').select('id,name,iata,icao,logo_url,types').order('name');
                if (!error && data) {
                    window._mechAerolineasAll = data.filter(a =>
                        (a.types || []).some(t => t === 'nacional' || t === 'internacional')
                    );
                }
            } catch (_) {}
            return window._mechAerolineasAll || [];
        }

        function renderDropdown(rows) {
            if (!rows.length) { dropdown.style.display = 'none'; return; }
            dropdown.innerHTML = rows.slice(0, 10).map(a => {
                const logoSrc = a.logo_url || (a.iata ? GURL(a.iata) : '');
                const logoHtml = logoSrc
                    ? `<img src="${esc(logoSrc)}" alt="" style="width:36px;height:22px;object-fit:contain" onerror="this.style.display='none'">`
                    : `<span style="width:36px;height:22px;display:inline-flex;align-items:center;justify-content:center"><i class="fas fa-plane" style="font-size:.7rem;color:#9ca3af"></i></span>`;
                const types = (a.types || []).filter(t => t === 'nacional' || t === 'internacional');
                const badges = types.map(t =>
                    `<span style="background:${typeColor(t)};color:#fff;border-radius:3px;padding:0 4px;font-size:.55rem">${esc(t)}</span>`
                ).join(' ');
                return `<div class="ao-al-opt" data-icao="${esc(a.icao || a.iata)}"
                    style="padding:6px 10px;cursor:pointer;border-bottom:1px solid #f1f5f9;display:flex;align-items:center;gap:8px;transition:background .1s">
                    <div style="flex-shrink:0;width:38px;text-align:center">${logoHtml}</div>
                    <div style="flex:1;min-width:0">
                        <div style="font-weight:600;font-size:.78rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(a.name)}</div>
                        <div style="display:flex;gap:5px;align-items:center;margin-top:1px">
                            ${a.icao ? `<code style="background:#e9ecef;padding:0 5px;border-radius:3px;font-size:.7rem">${esc(a.icao)}</code>` : ''}
                            ${a.iata ? `<code style="background:#f1f5f9;padding:0 4px;border-radius:3px;font-size:.65rem;color:#6b7280">IATA: ${esc(a.iata)}</code>` : ''}
                            ${badges}
                        </div>
                    </div>
                </div>`;
            }).join('');
            dropdown.style.display = 'block';
            dropdown.querySelectorAll('.ao-al-opt').forEach(el => {
                el.addEventListener('mouseenter', () => el.style.background = '#eff6ff');
                el.addEventListener('mouseleave', () => el.style.background = '');
                el.addEventListener('mousedown', e => {
                    e.preventDefault();
                    const icao = el.dataset.icao;
                    input.value = icao;
                    dropdown.style.display = 'none';
                    const row = (window._mechAerolineasAll || []).find(a => (a.icao || a.iata) === icao);
                    showInfo(row);
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                });
            });
        }

        input.addEventListener('input', async () => {
            const q = input.value.trim().toUpperCase();
            if (!q) { dropdown.style.display = 'none'; showInfo(null); return; }
            const data = await getAirlineData();
            const matches = data.filter(a =>
                (a.icao  && a.icao.toUpperCase().includes(q)) ||
                (a.name  && a.name.toUpperCase().includes(q)) ||
                (a.iata  && a.iata.toUpperCase().includes(q))
            ).sort((a, b) =>
                (a.icao?.toUpperCase().startsWith(q) ? 0 : 1) -
                (b.icao?.toUpperCase().startsWith(q) ? 0 : 1)
            );
            renderDropdown(matches);
            if (q.length >= 3) {
                const exact = data.find(a => a.icao?.toUpperCase() === q);
                showInfo(exact || null);
            } else {
                showInfo(null);
            }
        });

        input.addEventListener('blur',    () => setTimeout(() => { dropdown.style.display = 'none'; }, 150));
        input.addEventListener('keydown', e => { if (e.key === 'Escape') dropdown.style.display = 'none'; });
    };

    // Airport search autocomplete — attach to an input element by ID
    window.initAirportSearchInput = function (inputId) {
        const input    = document.getElementById(inputId);
        const dropdown = document.getElementById('ao-airport-dropdown');
        const info     = document.getElementById('ao-airport-info');
        if (!input || !dropdown) return;

        function esc(v) {
            return String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        }

        function showInfo(r) {
            if (!info) return;
            if (!r) { info.innerHTML = ''; return; }
            const badge = r.tipo
                ? `<span style="background:${r.tipo==='Domestic'?'#0891b2':'#1d4ed8'};color:#fff;border-radius:3px;padding:0 5px;font-size:.58rem;margin-right:4px">${esc(r.tipo)}</span>`
                : '';
            info.innerHTML = `${badge}<strong style="color:#1e3a5f">${esc(r.iata)}</strong>&nbsp;${esc(r.nombre)}${r.ciudad ? ' &middot; ' + esc(r.ciudad) : ''}`;
        }

        async function loadAirportData() {
            if (window._aeropuertosData?.length) return;
            try {
                const sb = await window.ensureSupabaseClient();
                const { data, error } = await sb.from('aeropuertos').select('*').order('iata', { ascending: true });
                if (!error && data?.length) window._aeropuertosData = data;
            } catch (_) {}
        }

        function renderDropdown(rows) {
            if (!rows.length) { dropdown.style.display = 'none'; return; }
            dropdown.innerHTML = rows.slice(0, 10).map(r => {
                const ciudad = r.ciudad ? esc(r.ciudad) : '';
                const pais   = r.pais && r.pais !== r.ciudad ? ' &middot; ' + esc(r.pais) : '';
                return `<div class="ao-ap-opt" data-iata="${esc(r.iata)}"
                    style="padding:7px 11px;cursor:pointer;border-bottom:1px solid #f1f5f9;display:flex;align-items:center;gap:9px;transition:background .1s">
                    <span style="background:#1e3a5f;color:#fff;border-radius:4px;padding:1px 7px;font-size:.68rem;font-weight:700;min-width:34px;text-align:center;flex-shrink:0">${esc(r.iata)}</span>
                    <span style="flex:1;font-size:.75rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#111">${esc(r.nombre)}<span style="color:#9ca3af;margin-left:5px">${ciudad}${pais}</span></span>
                </div>`;
            }).join('');
            dropdown.style.display = 'block';
            dropdown.querySelectorAll('.ao-ap-opt').forEach(el => {
                el.addEventListener('mouseenter', () => el.style.background = '#eff6ff');
                el.addEventListener('mouseleave', () => el.style.background = '');
                el.addEventListener('mousedown', e => {
                    e.preventDefault();
                    const iata = el.dataset.iata;
                    input.value = iata;
                    dropdown.style.display = 'none';
                    const row = (window._aeropuertosData || []).find(r => r.iata === iata);
                    showInfo(row);
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                });
            });
        }

        input.addEventListener('input', async () => {
            const q = input.value.trim().toUpperCase();
            if (!q) { dropdown.style.display = 'none'; showInfo(null); return; }
            await loadAirportData();
            const data = window._aeropuertosData || [];
            const matches = data.filter(r =>
                (r.iata  && r.iata.toUpperCase().startsWith(q)) ||
                (r.nombre && r.nombre.toUpperCase().includes(q)) ||
                (r.ciudad && r.ciudad.toUpperCase().includes(q))
            ).sort((a, b) =>
                (a.iata?.toUpperCase().startsWith(q) ? 0 : 1) -
                (b.iata?.toUpperCase().startsWith(q) ? 0 : 1)
            );
            renderDropdown(matches);
            if (q.length === 3) {
                const exact = data.find(r => r.iata?.toUpperCase() === q);
                showInfo(exact || null);
            } else {
                showInfo(null);
            }
        });

        input.addEventListener('blur',    () => setTimeout(() => { dropdown.style.display = 'none'; }, 150));
        input.addEventListener('keydown', e => { if (e.key === 'Escape') dropdown.style.display = 'none'; });
    };

    // Silent background pre-fetch (no UI update, just populates window._aerocaresCatalogData)
    async function loadAerocaresDataSilent() {
        if (window._aerocaresCatalogData) return; // already loaded
        try {
            const supabase = await window.ensureSupabaseClient();
            for (const tbl of ['Aerocares', 'aerocares']) {
                const res = await supabase.from(tbl).select('*');
                if (!res.error && res.data?.length) {
                    window._aerocaresCatalogData = res.data;
                    document.dispatchEvent(new CustomEvent('aerocaresCatalogLoaded', { detail: res.data }));
                    return;
                }
            }
        } catch (_) {}
    }

    // Run on DOM content loaded, or immediately if already loaded
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // Expose globally
    window.loadAerocaresData = loadAerocaresData;
    window.loadOperadoresAerocaresData = loadOperadoresAerocaresData;
    window.loadPosicionesAerocaresData = loadPosicionesAerocaresData;

})();
