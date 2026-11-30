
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

    // --- TARJETAS DE CATÁLOGO (esquema libre: Aerocares) ---
    const TITULO_COL = /aerocar|unidad|n[uú]mero|numero|nombre|c[oó]digo|clave|econ|identific/i;
    const claseEstado = (val) => {
        const v = sinAcentos(val);
        if (/(activo|operativo|disponible|vigente|en servicio|\bok\b)/.test(v) && !/inactivo|no disponible/.test(v)) return 'ok';
        if (/(mantenimiento|taller|revision|pendiente)/.test(v)) return 'warn';
        if (/(baja|fuera|inactivo|averiado|danad|no disponible)/.test(v)) return 'bad';
        return 'neutral';
    };

    function renderCatalogoTarjetas(data, container, opciones = {}) {
        const nombre = opciones.nombre || 'registros';
        const todas = Object.keys(data[0] || {});
        const cols = todas.filter(h => !COLUMNAS_OCULTAS.test(h));
        const colTitulo = cols.find(h => TITULO_COL.test(h)) || cols[0] || todas[0];
        const colEstado = cols.find(h => ESTADO_COL.test(h) && h !== colTitulo) || null;
        const colsDetalle = cols.filter(h => h !== colTitulo && h !== colEstado).slice(0, 6);
        const filas = data.map(row => ({
            row,
            estado: colEstado ? String(row[colEstado] ?? '').trim() : '',
            texto: sinAcentos(cols.map(h => row[h]).join(' '))
        })).sort((a, b) => String(a.row[colTitulo] ?? '').localeCompare(String(b.row[colTitulo] ?? ''), 'es', { numeric: true }));
        const estados = colEstado ? [...new Set(filas.map(f => f.estado).filter(Boolean))] : [];
        let filtro = '';

        container.innerHTML = `
            <div class="mc-herr mb-3">
                ${estados.length > 1 ? `<div class="mc-seg" role="group" aria-label="Estado">
                    <button type="button" class="is-on" data-mc-estado="">Todos (${filas.length})</button>
                    ${estados.map(e => `<button type="button" data-mc-estado="${esc(e)}">${esc(e)} (${filas.filter(f => f.estado === e).length})</button>`).join('')}
                </div>` : ''}
                <div class="mc-buscar"><i class="fas fa-search"></i>
                    <input type="search" class="form-control form-control-sm" placeholder="Buscar en ${esc(nombre)}…" data-mc-buscar></div>
            </div>
            <div class="mc-cards" data-mc-cards></div>
            <div class="mc-nota" data-mc-total></div>`;

        const zona = container.querySelector('[data-mc-cards]');
        const total = container.querySelector('[data-mc-total]');
        const buscar = container.querySelector('[data-mc-buscar]');
        const pintar = () => {
            const q = sinAcentos(buscar.value.trim());
            const vis = filas.filter(f => (!filtro || f.estado === filtro) && (!q || f.texto.includes(q)));
            zona.innerHTML = vis.length ? vis.map(f => {
                const cls = f.estado ? claseEstado(f.estado) : 'neutral';
                return `<article class="mc-card mc-card--${cls}">
                    <div class="mc-card__cab">
                        <span class="mc-card__ico" style="--c:${opciones.color || '#2462af'}"><i class="fas ${opciones.icono || 'fa-cube'}"></i></span>
                        <div class="mc-card__tit">${esc(f.row[colTitulo] ?? '—')}</div>
                        ${f.estado ? `<span class="mc-pill ${cls}">${esc(f.estado)}</span>` : ''}
                    </div>
                    ${colsDetalle.length ? `<dl class="mc-card__datos">${colsDetalle.map(h => `<div><dt>${esc(tituloColumna(h))}</dt><dd>${valorCelda(h, f.row[h])}</dd></div>`).join('')}</dl>` : ''}
                </article>`;
            }).join('') : '<div class="mc-vacio"><i class="fas fa-search"></i>Nada coincide con la búsqueda.</div>';
            total.textContent = vis.length === filas.length ? `Total: ${filas.length} ${nombre}` : `${vis.length} de ${filas.length} ${nombre}`;
        };
        container.querySelectorAll('[data-mc-estado]').forEach(b => b.addEventListener('click', () => {
            filtro = b.dataset.mcEstado;
            container.querySelectorAll('[data-mc-estado]').forEach(x => x.classList.toggle('is-on', x === b));
            pintar();
        }));
        buscar.addEventListener('input', pintar);
        pintar();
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

            renderCatalogoTarjetas(data, container, { nombre: 'aerocares', icono: 'fa-bus', color: '#2462af' });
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
    // public.aerocares_posiciones (db/aerocares_posiciones.sql). Sin esa tabla se
    // leen las de la tabla anterior "Posiciones Aerocares" con el mismo diseño.
    let _posiciones = [];
    let _posTipo = '';

    /** Convierte renglones de la tabla anterior (columnas libres) a { posicion, tipo, datos }. */
    function posicionesDeTablaAnterior(data) {
        const cols = Object.keys(data[0] || {}).filter(h => !COLUMNAS_OCULTAS.test(h));
        const cPos = cols.find(h => /posic/i.test(h)) || cols[0];
        const cTipo = cols.find(h => /tipo/i.test(h) && h !== cPos) || null;
        return data.map(r => {
            const datos = {};
            cols.filter(h => h !== cPos && h !== cTipo).forEach(h => { datos[h] = r[h]; });
            return { posicion: String(r[cPos] ?? '').trim(), tipo: cTipo ? r[cTipo] : null, datos, activo: true };
        }).filter(r => r.posicion);
    }

    // Combo "Posición" de la orden de aerocares (o datalist, si la página lo trae así).
    function llenarListaPosiciones(rows) {
        const activas = rows.filter(r => r.activo !== false)
            .sort((a, b) => a.posicion.localeCompare(b.posicion, 'es', { numeric: true }));
        const sel = document.getElementById('ao-posicion');
        if (sel && sel.tagName === 'SELECT') {
            const valor = sel.value;
            const propias = [...sel.options].filter(o => o.value && !o.value.startsWith('__') && !activas.some(r => r.posicion === o.value));
            sel.innerHTML = '<option value="">Selecciona la posición</option>'
                + activas.map(r => `<option value="${esc(r.posicion)}">${esc(r.posicion)}${r.tipo ? ` · ${esc(String(r.tipo).slice(0, 6))}` : ''}</option>`).join('')
                + propias.map(o => `<option value="${esc(o.value)}">${esc(o.value)}</option>`).join('')
                + '<option value="__otra" data-cb-siempre="1">Otra posición (escribir)…</option>';
            sel.value = valor;
            return;
        }
        const dl = document.getElementById('ao-posicion-list');
        if (!dl) return;
        dl.innerHTML = activas.map(r => `<option value="${esc(r.posicion)}">${r.tipo ? esc(r.tipo) : ''}</option>`).join('');
    }

    function pintarPosiciones() {
        const container = document.getElementById('table-posiciones-aerocares-container');
        if (!container) return;
        const q = sinAcentos(container.querySelector('[data-pos-buscar]')?.value.trim() || '');
        const vis = _posiciones.filter(r =>
            (!_posTipo || (r.tipo || 'Sin tipo') === _posTipo) &&
            (!q || sinAcentos(`${r.posicion} ${r.tipo || ''} ${Object.values(r.datos || {}).join(' ')}`).includes(q)));
        const zona = container.querySelector('[data-pos-cuerpo]');
        zona.innerHTML = vis.length ? `<div class="pos-grid">${vis.map(r => {
            const extra = Object.entries(r.datos || {}).filter(([, v]) => v !== null && v !== '' && typeof v !== 'object').slice(0, 3);
            return `<article class="pos-tile">
                <span class="pos-tile__ico"><i class="fas fa-map-pin"></i></span>
                <div class="pos-tile__cod">${esc(r.posicion)}</div>
                ${r.tipo ? `<span class="mc-pill neutral">${esc(r.tipo)}</span>` : ''}
                ${extra.length ? `<div class="pos-tile__extra">${extra.map(([k, v]) => `<div><span>${esc(tituloColumna(k))}</span> ${esc(v)}</div>`).join('')}</div>` : ''}
            </article>`;
        }).join('')}</div>` : '<div class="mc-vacio"><i class="fas fa-search"></i>Ninguna posición coincide.</div>';
        container.querySelector('[data-pos-total]').textContent =
            vis.length === _posiciones.length ? `Total: ${_posiciones.length} posiciones` : `${vis.length} de ${_posiciones.length} posiciones`;
    }

    function renderPosiciones(rows, container) {
        _posiciones = rows.filter(r => r.activo !== false)
            .sort((a, b) => a.posicion.localeCompare(b.posicion, 'es', { numeric: true }));
        const tipos = [...new Set(_posiciones.map(r => r.tipo || 'Sin tipo'))];
        container.innerHTML = `
            <div class="mc-herr mb-3">
                ${tipos.length > 1 ? `<div class="mc-seg" role="group" aria-label="Tipo">
                    <button type="button" class="is-on" data-pos-tipo="">Todas (${_posiciones.length})</button>
                    ${tipos.map(t => `<button type="button" data-pos-tipo="${esc(t)}">${esc(t)} (${_posiciones.filter(r => (r.tipo || 'Sin tipo') === t).length})</button>`).join('')}
                </div>` : ''}
                <div class="mc-buscar"><i class="fas fa-search"></i>
                    <input type="search" class="form-control form-control-sm" placeholder="Buscar posición…" data-pos-buscar></div>
            </div>
            <div data-pos-cuerpo></div>
            <div class="mc-nota" data-pos-total></div>`;
        container.querySelectorAll('[data-pos-tipo]').forEach(b => b.addEventListener('click', () => {
            _posTipo = b.dataset.posTipo;
            container.querySelectorAll('[data-pos-tipo]').forEach(x => x.classList.toggle('is-on', x === b));
            pintarPosiciones();
        }));
        container.querySelector('[data-pos-buscar]').addEventListener('input', pintarPosiciones);
        pintarPosiciones();
    }

    async function leerPosiciones(supabase) {
        const nueva = await supabase.from('aerocares_posiciones').select('posicion,tipo,datos,activo').order('posicion', { ascending: true });
        if (!nueva.error) return nueva.data || [];
        console.warn('[aerocares] aerocares_posiciones no disponible (¿falta db/aerocares_posiciones.sql?):', nueva.error.message);
        for (const tabla of ['Posiciones Aerocares', 'posiciones_aerocares']) {
            const res = await supabase.from(tabla).select('*');
            if (!res.error) return res.data?.length ? posicionesDeTablaAnterior(res.data) : [];
        }
        throw new Error('No se encontró el catálogo de posiciones.');
    }

    async function loadPosicionesAerocaresData() {
        const container = document.getElementById('table-posiciones-aerocares-container');
        if (!container) return;

        container.innerHTML = '<div class="text-center py-5 text-muted"><i class="fas fa-spinner fa-spin me-2"></i>Cargando datos de Posiciones...</div>';

        try {
            const supabase = await window.ensureSupabaseClient();
            const rows = await leerPosiciones(supabase);
            if (!rows.length) {
                container.innerHTML = '<div class="mc-vacio"><i class="fas fa-map-pin"></i>No hay posiciones registradas.</div>';
                return;
            }
            renderPosiciones(rows, container);
            llenarListaPosiciones(rows);
            hasLoadedPosiciones = true;
            setConteo('posiciones', _posiciones.length);
        } catch (err) {
            console.error('Error loading Posiciones Aerocares:', err);
            container.innerHTML = `<div class="alert alert-danger m-3">Error al cargar datos: ${esc(err.message)}</div>`;
        }
    }

    // --- AEROPUERTOS ---
    const MAX_TARJETAS = 120;

    function renderAeropuertosTable(rows) {
        const container = document.getElementById('table-mech-cat-aeropuertos-container');
        if (!container) return;
        if (!rows || !rows.length) {
            container.innerHTML = '<div class="mc-vacio"><i class="fas fa-plane-arrival"></i>Ningún aeropuerto coincide.</div>';
            return;
        }
        const vis = rows.slice(0, MAX_TARJETAS);
        container.innerHTML = `
            <div class="mc-cards mc-cards--compactas">${vis.map(r => {
                const nacional = r.tipo === 'Domestic' || /nacional/i.test(r.tipo || '');
                return `<article class="mc-card mc-card--${nacional ? 'ok' : 'info'}">
                    <div class="mc-card__cab">
                        <span class="apt-iata">${esc(r.iata || '—')}</span>
                        <div class="min-w-0">
                            <div class="mc-card__tit">${esc(r.nombre || '—')}</div>
                            <div class="mc-card__sub">${esc([r.ciudad, r.pais].filter(Boolean).join(', '))}</div>
                        </div>
                    </div>
                    <div class="mc-card__pie">
                        ${r.icao ? `<span class="op-num">${esc(r.icao)}</span>` : ''}
                        ${r.tipo ? `<span class="mc-pill ${nacional ? 'ok' : 'info'}">${nacional ? 'Nacional' : 'Internacional'}</span>` : ''}
                    </div>
                </article>`;
            }).join('')}</div>
            <div class="mc-nota">${rows.length > vis.length
                ? `Mostrando ${vis.length} de ${rows.length} aeropuertos · usa la búsqueda para encontrar otros`
                : `Total: ${rows.length} aeropuertos`}</div>`;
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
            const [aerocares, aeropuertos] = await Promise.all([contar('Aerocares'), contar('aeropuertos')]);
            if (conteos.aerocares == null && aerocares != null) conteos.aerocares = aerocares;
            try {
                const pos = await leerPosiciones(sb);
                llenarListaPosiciones(pos);
                if (conteos.posiciones == null) conteos.posiciones = pos.filter(r => r.activo !== false).length;
            } catch (_) { /* sin catálogo de posiciones */ }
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
        container.innerHTML = `
            <div class="mc-cards mc-cards--compactas">${rows.map(a => {
                const logo = a.logo_url || (a.iata ? GURL(a.iata) : '');
                const tipos = (a.types || []).filter(t => t !== 'carga');
                return `<article class="mc-card mc-card--${tipos.includes('internacional') ? 'info' : 'ok'}">
                    <div class="mc-card__cab">
                        <span class="al-logo">${logo
                            ? `<img src="${esc(logo)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'fas fa-plane'}))">`
                            : '<i class="fas fa-plane"></i>'}</span>
                        <div class="min-w-0"><div class="mc-card__tit">${esc(a.name)}</div>
                            <div class="mc-card__sub">${[a.iata && `IATA ${esc(a.iata)}`, a.icao && `ICAO ${esc(a.icao)}`].filter(Boolean).join(' · ')}</div></div>
                    </div>
                    <div class="mc-card__pie">${tipos.map(t => `<span class="mc-pill ${t === 'internacional' ? 'info' : 'ok'}">${t === 'internacional' ? 'Internacional' : 'Nacional'}</span>`).join('')}</div>
                </article>`;
            }).join('')}</div>
            <div class="mc-nota">Total: ${rows.length} aerolíneas</div>`;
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

        // Valor puesto desde un acceso rápido o desde la otra tableta: sólo la ficha, sin lista.
        input.addEventListener('ao-refrescar', async () => {
            const q = input.value.trim().toUpperCase();
            if (!q) { showInfo(null); return; }
            const data = await getAirlineData();
            showInfo(data.find(a => (a.icao || a.iata)?.toUpperCase() === q) || null);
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

        input.addEventListener('ao-refrescar', async () => {
            const q = input.value.trim().toUpperCase();
            if (!q) { showInfo(null); return; }
            await loadAirportData();
            showInfo((window._aeropuertosData || []).find(r => r.iata?.toUpperCase() === q) || null);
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
