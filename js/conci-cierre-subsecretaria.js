/**
 * conci-cierre-subsecretaria.js
 * Cierre de Subsecretaría de Conciliación > Manifiestos: corte manual que se
 * lleva TODOS los manifiestos capturados y aún no cerrados —sea cual sea la
 * fecha de operación de cada vuelo—, les escribe la fecha del corte en
 * "CIERRE SUBSECRETARIA", los congela en un snapshot y bloquea su edición.
 * Una corrección autorizada posterior no reescribe el histórico: registra un
 * evento con la fila completa antes y después, y ese evento entra (una sola
 * vez) al siguiente corte.
 *
 * DOS FECHAS DISTINTAS: "FECHA" es la de la operación; "CIERRE SUBSECRETARIA"
 * es la del informe en que se reportó. Un vuelo del 21 capturado el 22 se
 * cierra en el corte del 22. Por eso este módulo NUNCA manda al RPC la fecha
 * del filtro de la tabla.
 *
 * La lógica de negocio (candado, snapshot, ajustes, consumo, atomicidad,
 * privilegios, reautenticación) vive en Postgres — ver
 * supabase/migrations/053_conciliacion_cierre_subsecretaria.sql y sus RPC:
 * conciliacion_cerrar_subsecretaria, conciliacion_solicitar_correccion,
 * conciliacion_resolver_solicitud_correccion, conciliacion_resumen_lote_abierto,
 * conciliacion_ajustes_detalle, conciliacion_solicitudes_pendientes. Este
 * módulo es solo interfaz; nunca decide privilegios ni calcula ajustes por
 * su cuenta — solo interpreta lo que el RPC devuelve, y lo que decide aquí
 * (qué botones mostrar) es SOLO UX: la BD vuelve a exigir todo del lado
 * servidor sin importar qué haga este archivo.
 *
 * Autorización: no existen roles "Supervisor"/"Jefe en turno" en el sistema.
 * Se usan DOS privilegios granulares independientes (misma arquitectura
 * JSONB que ya usa section_levels): permissions.conciliacion_cierra_subsecretaria
 * (realizar el corte diario) y permissions.conciliacion_autoriza_correccion
 * (resolver correcciones sobre manifiestos ya cerrados) — editor (071),
 * admin y superadmin
 * tienen ambos implícitos; cualquier otro usuario puede recibir uno, el
 * otro, o ninguno, sin volverse admin de todo el sistema. Quien NO tiene el
 * segundo puede igualmente levantar una SOLICITUD de corrección; queda
 * pendiente hasta que alguien con ese privilegio la aprueba o rechaza (con
 * su propia sesión, su propia reautenticación).
 */
(function () {
    'use strict';

    const esc = (v) => (typeof window.escapeHTML === 'function') ? window.escapeHTML(v) : String(v ?? '');

    // Mismas listas que _conci_campos_editables_cierre() / _conci_campos_numericos_cierre()
    // en la migración 053 — aquí solo para poblar el <select> del modal; la
    // whitelist real (la que importa para seguridad) se valida en el RPC.
    //
    // "CIERRE SUBSECRETARIA" NO está y no debe volver: desde el nuevo
    // mecanismo la escribe el sistema con la fecha del corte. Nadie mueve una
    // fila de un corte a otro editando una celda.
    const CAMPOS_EDITABLES = [
        'MES', 'FECHA', 'TIPO DE MANIFIESTO', 'AEROLINEA',
        'TIPO DE OPERACIÓN', 'AERONAVE', 'MATRÍCULA', 'ESTATUS MATRÍCULA', '# DE VUELO',
        'DESTINO / ORIGEN', 'RUTA', 'SLOT ASIGNADO', 'SLOT COORDINADO',
        'HR. DE INICIO O TERMINO DE PERNOCTA', 'HR. DE EMBARQUE O DESEMBARQUE',
        'HR. DE OPERACIÓN', 'HR. MÁXIMA DE ENTREGA', 'HR. DE RECEPCIÓN', 'HRS. CUMPLIDAS',
        'TOTAL PAX', 'DIPLOMATICOS', 'EN COMISION', 'INFANTES', 'TRANSITOS', 'CONEXIONES',
        'OTROS EXENTOS', 'TOTAL EXENTOS', 'PAX QUE PAGAN TUA', 'KGS. DE EQUIPAJE',
        'KGS. DE CARGA NACIONAL', 'KGS. DE CARGA INTERNACIONAL', 'KG DE CARGA TOTAL',
        'KGS. DE CARGA EN TRANSITO', 'CORREO',
        'PUNTUALIDAD / CANCELACIÓN', 'DEMORA +- 15 MIN.', 'CÓDIGO DEMORA', 'OBSERVACIONES',
        'CAPTURÓ', 'CAPACIDAD MÁXIMA', 'FACTOR DE OCUPACIÓN', 'EVIDENCIA', 'Hora y Fecha Generación',
        'INFORMATIVO'
    ];
    // Casilla de vuelo informativo (070): sí/no en vez de texto libre. Marcarla
    // saca el vuelo completo de los totales; desmarcarla lo regresa.
    const CAMPO_INFORMATIVO = 'INFORMATIVO';
    // Debe coincidir EXACTAMENTE con _conci_campos_numericos_cierre() del SQL
    // (hay una prueba que lo verifica). Son los campos que MUEVEN TOTALES.
    // Ojo: TODA corrección autorizada genera un evento del ledger, numérica o
    // no —una reclasificación de TIPO DE OPERACIÓN cambia el informe sin
    // cambiar ningún total—; esta lista solo sirve para etiquetar en el
    // desplegable cuáles además mueven una cifra.
    const CAMPOS_NUMERICOS = new Set([
        'TOTAL PAX', 'DIPLOMATICOS', 'EN COMISION', 'INFANTES', 'TRANSITOS', 'CONEXIONES',
        'OTROS EXENTOS', 'TOTAL EXENTOS', 'PAX QUE PAGAN TUA', 'KGS. DE EQUIPAJE',
        'KGS. DE CARGA NACIONAL', 'KGS. DE CARGA INTERNACIONAL', 'KG DE CARGA TOTAL',
        'CORREO'
    ]);

    let _cierreRowMap = new Map();   // manifiesto id (string) -> cierre_id
    let _previoPax = 0;
    let _fijoData = null;            // último resultado de conciliacion_resumen_lote_abierto
    let _cargandoLote = false;       // evita pedir el mismo resumen dos veces a la vez
    let _errorResumen = '';          // por qué falló el último resumen (se muestra en el modal)

    /* ── Privilegios (solo UX — la BD vuelve a exigirlos siempre) ── */
    // Editor, admin y superadmin (071): cierran el día y resuelven
    // correcciones. Al editor se le respeta además el nivel de Conciliación.
    function _conciEsEditorOMas() {
        const role = (typeof window._conciCurrentUserRole === 'function') ? window._conciCurrentUserRole() : '';
        if (role === 'admin' || role === 'superadmin') return true;
        return role === 'editor'
            && typeof window._conciCanCurrentUserManage === 'function'
            && window._conciCanCurrentUserManage();
    }

    // Puede realizar el Cierre de Subsecretaría: editor/admin/superadmin, o
    // permissions.conciliacion_cierra_subsecretaria = true.
    function puedeCerrar() {
        if (_conciEsEditorOMas()) return true;
        try {
            return window.dataManager?.permissions?.conciliacion_cierra_subsecretaria === true;
        } catch (_) {
            return false;
        }
    }

    // Puede aplicar/resolver correcciones sobre manifiestos cerrados:
    // editor/admin/superadmin, o permissions.conciliacion_autoriza_correccion = true.
    // Privilegio distinto de puedeCerrar(): cerrar el día es una acción
    // rutinaria; autorizar una corrección retroactiva a un informe ya
    // oficial es más sensible y puede recaer en otra persona.
    function puedeAutorizarCorreccion() {
        if (_conciEsEditorOMas()) return true;
        try {
            return window.dataManager?.permissions?.conciliacion_autoriza_correccion === true;
        } catch (_) {
            return false;
        }
    }

    // Puede levantar una solicitud de corrección sobre un manifiesto cerrado
    // (aunque no tenga privilegio para resolverla ella misma): cualquiera que
    // ya pueda capturar/editar Manifiestos hoy.
    function puedeSolicitarCorreccion() {
        return typeof window._conciCanCurrentUserEdit === 'function' ? window._conciCanCurrentUserEdit() : false;
    }

    function bsModal(id) {
        const el = document.getElementById(id);
        if (!el || !window.bootstrap) return null;
        return window.bootstrap.Modal.getOrCreateInstance(el);
    }

    function fmt(n) {
        return (Number(n) || 0).toLocaleString('es-MX');
    }

    // Nota deliberada: aquí NO hay ninguna función que lea el filtro de fecha
    // de la tabla. El corte no se decide por la fecha que el usuario esté
    // mirando —ésa es una fecha de OPERACIÓN— sino por el lote pendiente, y su
    // fecha de informe la pone el servidor. Reintroducir un
    // "fechaSeleccionadaIso()" aquí volvería a meter el error de origen.

    async function reautenticar(password) {
        const email = sessionStorage.getItem('currentUser') || '';
        const { error } = await window.supabaseClient.auth.signInWithPassword({ email, password });
        if (error) throw new Error('Contraseña incorrecta. No se realizó ningún cambio.');
    }

    /**
     * Avisa de que los datos de Manifiestos cambiaron. Lo escuchan los módulos
     * de Reportes (pasajeros y carga) para tirar su caché: si no, después de un
     * cierre o de una corrección seguirían sirviendo las filas que descargaron
     * antes, porque su caché sólo compara la fecha pedida. Se emite tras cada
     * escritura CONFIRMADA, nunca "por si acaso": el objetivo es que la caché
     * no sobreviva a una modificación, no dejar de cachear.
     *
     * script.js emite el mismo evento desde sus propios puntos de escritura
     * confirmada (_conciWriteRowSafe y _conciEliminarRegistro); aquí se usa la
     * función que expone, y si no estuviera se emite igual desde este módulo.
     */
    function notificarManifiestosCambiaron() {
        try {
            if (typeof window._conciNotificarManifiestosCambiaron === 'function') {
                window._conciNotificarManifiestosCambiaron();
                return;
            }
            window.dispatchEvent(new CustomEvent('conciliacion:manifiestos-cambiaron'));
        } catch (_) { /* nunca debe tumbar el flujo que acaba de guardar */ }
    }

    /* ── Tarjetas FIJO / PREVIO / TOTAL ──────────────────────────────────
     * FIJO   = el LOTE que entraría al próximo corte (todo lo capturado y aún
     *          no cerrado) más el efecto neto de los ajustes pendientes. No es
     *          un día: el lote no se define por fecha de operación, igual que
     *          el corte. Lo calcula el servidor con la MISMA aritmética que
     *          después verá el informe (−antes +después), así que el KPI y el
     *          oficio no pueden divergir.
     * PREVIO = vuelos programados sin manifiesto capturado ("Solo Vuelos") de
     *          lo que hay en pantalla; lo calcula el cliente al recibir las
     *          filas ya enriquecidas.
     * TOTAL  = FIJO + PREVIO.
     */
    function renderKpiCards() {
        const fijoPax = Number(_fijoData?.totales_reportados?.['TOTAL PAX']) || 0;
        const total = fijoPax + _previoPax;
        const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        setEl('mf-cierre-fijo', fmt(fijoPax));
        setEl('mf-cierre-previo', fmt(_previoPax));
        setEl('mf-cierre-total', fmt(total));

        const fijoCard = document.getElementById('mf-cierre-card-fijo');
        if (fijoCard) {
            const n = Number(_fijoData?.total_manifiestos) || 0;
            const ajustes = Number(_fijoData?.ajustes_pendientes) || 0;
            const ultimo = _fijoData?.ultimo_cierre;
            const cola = ultimo
                ? ` Último corte: ${ultimo.fecha_corte || ''} (${ultimo.total_manifiestos || 0} manifiestos), por ${ultimo.cerrado_por_nombre || ''}.`
                : ' Todavía no se ha realizado ningún Cierre de Subsecretaría.';
            fijoCard.title = `Lote pendiente del próximo Cierre de Subsecretaría: ${n} manifiestos capturados`
                + (ajustes ? ` y ${ajustes} ajuste(s) de cortes anteriores por aplicar.` : ', sin ajustes por aplicar.')
                + cola;
        }
        ['mf-cierre-card-fijo', 'mf-cierre-card-previo', 'mf-cierre-card-total'].forEach(id => {
            document.getElementById(id)?.classList.remove('d-none');
        });
    }

    // El resumen recorre el lote en la base: al refrescar la tabla se pide a
    // lo más una vez por minuto (todas las computadoras lo piden). Al abrir el
    // modal del cierre y después de cerrar se pide siempre.
    const RESUMEN_VIGENCIA_MS = 60 * 1000;
    let _resumenLeidoEn = 0;

    // La carga mixta pendiente (076) sólo se calcula cuando la pide el modal
    // del cierre (conMixta): recorre más tabla que el resto del resumen.
    let _cargaEnCurso = null;

    async function cargarResumenLote({ siVencido = false, conMixta = false } = {}) {
        if (!window.supabaseClient) return;
        if (_cargandoLote) {
            // El modal necesita la carga mixta: espera la lectura en curso y pide la suya.
            if (!conMixta) return;
            try { await _cargaEnCurso; } catch (_) { /* se vuelve a pedir abajo */ }
        }
        if (siVencido && _fijoData && !_errorResumen && Date.now() - _resumenLeidoEn < RESUMEN_VIGENCIA_MS) {
            renderKpiCards();
            return;
        }
        _cargandoLote = true;
        let fin;
        _cargaEnCurso = new Promise(resolve => { fin = resolve; });
        try {
            let respuesta = conMixta
                ? await window.supabaseClient.rpc('conciliacion_resumen_lote_abierto', { p_con_mixta: true })
                : await window.supabaseClient.rpc('conciliacion_resumen_lote_abierto');
            // Base sin la migración 076: el resumen sin parámetro.
            if (conMixta && respuesta.error && funcionNoExiste(respuesta.error)) {
                respuesta = await window.supabaseClient.rpc('conciliacion_resumen_lote_abierto');
            }
            const { data, error } = respuesta;
            if (error) throw error;
            // Sin conMixta la carga mixta viene vacía: se conserva la última leída.
            const previa = _fijoData?.por_tipo?.carga;
            const nueva = data?.por_tipo?.carga;
            if (!conMixta && previa && nueva && (nueva.carga_mixta_manifiestos === null || nueva.carga_mixta_manifiestos === undefined)) {
                nueva.carga_mixta_manifiestos = previa.carga_mixta_manifiestos;
                nueva.carga_mixta_kg = previa.carga_mixta_kg;
            }
            _fijoData = data;
            _errorResumen = '';
            _resumenLeidoEn = Date.now();
        } catch (err) {
            _errorResumen = err?.message || String(err);
            console.warn('[Cierre Subsecretaría] No se pudo cargar el resumen del lote abierto:', err);
        } finally {
            _cargandoLote = false;
            fin();
            // Aunque el lado servidor falle, PREVIO se calcula en el cliente:
            // se pintan las tarjetas igual para no dejar la fila en blanco.
            renderKpiCards();
        }
    }

    // Hook llamado por script.js (_updateManifiestosSummaryStrip) con las
    // mismas filas ya enriquecidas (capturadas + "Solo Vuelos") que usan sus
    // propias tarjetas — así PREVIO no duplica la lógica de cruce con
    // itinerario, y el candado por fila usa el mismo cierre_id ya traído.
    window._conciCierreOnSummaryData = function (rows) {
        const list = Array.isArray(rows) ? rows : [];
        const map = new Map();
        let previoPax = 0;
        for (const row of list) {
            if (!row) continue;
            const id = String(row.id ?? '').trim();
            if (id && row.cierre_id !== undefined && row.cierre_id !== null) {
                map.set(id, row.cierre_id);
            }
            if (row._fuente === 'Solo Vuelos') {
                const pax = Number(row['TOTAL PAX']);
                if (Number.isFinite(pax)) previoPax += pax;
            }
        }
        _cierreRowMap = map;
        _previoPax = previoPax;

        // PREVIO ya está calculado con lo que acaba de llegar: se pinta de
        // inmediato, sin esperar al servidor. El FIJO se pide en paralelo y las
        // tarjetas se repintan cuando responda (o cuando falle:
        // cargarResumenLote repinta siempre).
        renderKpiCards();
        cargarResumenLote({ siVencido: true });
    };

    // ¿Este manifiesto ya está cerrado? Lo usa "Limpiar registro" (script.js)
    // para no ofrecerse en filas cerradas; la base lo vuelve a revisar.
    window._conciCierreEstaCerrado = function (persistedId) {
        return _cierreRowMap.has(String(persistedId ?? '').trim());
    };

    /* ── Icono de fila cerrada + acceso a corrección/solicitud ── */
    window._conciCierreExtraRowAction = function (group, persistedId) {
        const id = String(persistedId || '').trim();
        if (!id || !_cierreRowMap.has(id)) return;
        if (puedeSolicitarCorreccion()) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-outline-warning conci-cierre-corregir-row';
            btn.title = puedeAutorizarCorreccion()
                ? 'Manifiesto cerrado por Cierre de Subsecretaría — corregir'
                : 'Manifiesto cerrado por Cierre de Subsecretaría — solicitar corrección';
            btn.innerHTML = '<i class="fas fa-lock"></i>';
            btn.addEventListener('click', () => abrirModalCorreccion({ manifiestoId: id }));
            group.appendChild(btn);
        } else {
            const span = document.createElement('span');
            span.className = 'btn btn-outline-secondary disabled';
            span.title = 'Manifiesto cerrado por Cierre de Subsecretaría';
            span.innerHTML = '<i class="fas fa-lock"></i>';
            group.appendChild(span);
        }
    };

    /* ── Modal: Cierre de Subsecretaría (doble confirmación + contraseña) ── */
    function modalCierreEl() {
        let modal = document.getElementById('modal-conci-cierre-subsecretaria');
        if (modal) return modal;
        modal = document.createElement('div');
        modal.id = 'modal-conci-cierre-subsecretaria';
        modal.className = 'modal fade';
        modal.tabIndex = -1;
        modal.setAttribute('data-bs-backdrop', 'static');
        modal.innerHTML = `<div class="modal-dialog modal-dialog-centered">
            <div class="modal-content">
                <div class="modal-header bg-warning">
                    <h5 class="modal-title"><i class="fas fa-lock me-2"></i>Cierre de Subsecretaría</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cerrar"></button>
                </div>
                <div class="modal-body">
                    <div id="conci-cierre-paso-0">
                        <p class="mb-2">Fecha de corte <strong id="conci-cierre-fecha-0">—</strong>. ¿Qué cierre desea realizar?</p>
                        <div class="d-grid gap-2">
                            <button type="button" class="btn btn-outline-primary text-start conci-cierre-tipo" data-cierre-tipo="pasajeros">
                                <i class="fas fa-users me-2"></i><strong>Pasajeros</strong>
                                <span class="d-block small conci-cierre-tipo-info" id="conci-cierre-info-pasajeros"></span>
                                <span class="d-block small conci-cierre-tipo-totales" id="conci-cierre-totales-pasajeros"></span>
                            </button>
                            <button type="button" class="btn btn-outline-primary text-start conci-cierre-tipo" data-cierre-tipo="carga">
                                <i class="fas fa-box me-2"></i><strong>Carga</strong>
                                <span class="d-block small conci-cierre-tipo-info" id="conci-cierre-info-carga"></span>
                                <span class="d-block small conci-cierre-tipo-totales" id="conci-cierre-totales-carga"></span>
                            </button>
                            <button type="button" class="btn btn-warning text-start conci-cierre-tipo" data-cierre-tipo="ambos">
                                <i class="fas fa-layer-group me-2"></i><strong>Ambos</strong>
                                <span class="d-block small conci-cierre-tipo-info" id="conci-cierre-info-ambos">Pasajeros y carga con una sola contraseña.</span>
                                <span class="d-block small conci-cierre-tipo-totales" id="conci-cierre-totales-ambos"></span>
                            </button>
                        </div>
                        <div class="small text-muted mt-2 d-none" id="conci-cierre-tipos-aviso"></div>
                    </div>
                    <div id="conci-cierre-paso-1" class="d-none">
                        <div class="alert alert-secondary py-2 px-3 small d-none" id="conci-cierre-ya-cerrado"></div>
                        <p>Está por realizar el <strong>Cierre de Subsecretaría <span id="conci-cierre-tipo-texto"></span></strong> con fecha de corte <strong id="conci-cierre-fecha-1">—</strong>.</p>
                        <p class="small text-muted mb-2" id="conci-cierre-detalle"></p>
                        <p class="mb-0" id="conci-cierre-alcance">Entran <strong>todos</strong> los manifiestos capturados que todavía no se han cerrado, sea cual sea la fecha de operación de cada vuelo. Quedarán cerrados con esa fecha de corte en <em>CIERRE SUBSECRETARIA</em>, y los informes generados no podrán modificarse posteriormente.</p>
                    </div>
                    <div id="conci-cierre-paso-2" class="d-none">
                        <div class="alert alert-warning py-2 px-3 small mb-3">
                            Confirme el Cierre de Subsecretaría. Las modificaciones posteriores a los manifiestos
                            requerirán autorización y sus diferencias serán aplicadas en un informe posterior.
                        </div>
                        <label class="form-label small fw-semibold" for="conci-cierre-password">Confirme su contraseña</label>
                        <input type="password" class="form-control" id="conci-cierre-password" autocomplete="current-password">
                        <div id="conci-cierre-msg" class="small mt-2"></div>
                    </div>
                    <div id="conci-cierre-resultado" class="d-none"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-light border" data-bs-dismiss="modal" id="conci-cierre-cancelar">Cancelar</button>
                    <button type="button" class="btn btn-outline-secondary d-none" id="conci-cierre-regresar">Regresar</button>
                    <button type="button" class="btn btn-warning d-none" id="conci-cierre-continuar">Continuar</button>
                    <button type="button" class="btn btn-danger d-none" id="conci-cierre-confirmar">Confirmar cierre</button>
                </div>
            </div>
        </div>`;
        document.body.appendChild(modal);

        modal.querySelectorAll('[data-cierre-tipo]').forEach(boton => {
            boton.addEventListener('click', () => elegirTipoCierre(modal, boton.dataset.cierreTipo));
        });
        modal.querySelector('#conci-cierre-regresar').addEventListener('click', () => {
            resetModalCierre(modal);
            pintarEstadoModalCierre(modal);
        });
        modal.querySelector('#conci-cierre-continuar').addEventListener('click', () => {
            modal.querySelector('#conci-cierre-paso-1').classList.add('d-none');
            modal.querySelector('#conci-cierre-paso-2').classList.remove('d-none');
            modal.querySelector('#conci-cierre-continuar').classList.add('d-none');
            modal.querySelector('#conci-cierre-confirmar').classList.remove('d-none');
            modal.querySelector('#conci-cierre-password')?.focus();
        });
        modal.querySelector('#conci-cierre-confirmar').addEventListener('click', ejecutarCierre);
        modal.addEventListener('hidden.bs.modal', () => resetModalCierre(modal));
        return modal;
    }

    /* ── Tipo de cierre (migración 074): pasajeros, carga o ambos ── */
    const TIPOS_CIERRE = {
        pasajeros: { texto: 'de pasajeros', nombre: 'Pasajeros' },
        carga: { texto: 'de carga', nombre: 'Carga' },
        ambos: { texto: 'de pasajeros y carga', nombre: 'Ambos' }
    };
    let _tipoCierre = null;

    /** Lo que dice el resumen del lote para un tipo; null si la base aún no separa por tipo. */
    function datosDeTipo(tipo) {
        const por = _fijoData && _fijoData.por_tipo;
        if (!por) return null;
        if (tipo === 'ambos') return null;
        return por[tipo] || null;
    }

    const separaPorTipo = () => !!(_fijoData && _fijoData.por_tipo);

    function horaDe(instante) {
        if (!instante) return '';
        const d = new Date(instante);
        return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
    }

    function textoPendiente(tipo, d) {
        if (!d) return '';
        const n = Number(d.total_manifiestos) || 0;
        const aj = Number(d.ajustes_pendientes) || 0;
        let t = `${fmt(n)} manifiesto(s) pendiente(s)` + (aj ? ` · ${fmt(aj)} ajuste(s)` : '');
        const mixtos = Number(d.carga_mixta_manifiestos) || 0;
        if (tipo === 'carga' && mixtos) {
            t += ` · más la carga de ${fmt(mixtos)} vuelo(s) de pasajeros (${fmt(Math.round(Number(d.carga_mixta_kg) || 0))} kg)`;
        }
        return t;
    }

    /* ── Totales de lo que entrará: pasajeros y carga, nacionales e
          internacionales, como el bloque del día del SWEAR ── */
    let _totalesLote = null;      // cifras de ConciExportLoteCierre.totalesDelLote
    let _totalesEstado = '';      // '' | 'cargando' | 'error'
    let _totalesError = '';

    const desglose = (t, unidad = '') => `${fmt(t.total)}${unidad} (${fmt(t.nacional)} nacionales · ${fmt(t.internacional)} internacionales)`;

    // Un renglón para las cifras y otro para las operaciones.
    function lineasTotales(tipo) {
        const c = _totalesLote;
        if (!c) return [];
        if (tipo === 'pasajeros') return [`Pasajeros: ${desglose(c.pax)}`, `Operaciones: ${desglose(c.opsPax)}`];
        if (tipo === 'carga') return [`Carga: ${desglose(c.toneladas, ' t')}`, `Operaciones: ${desglose(c.opsCarga)}`];
        return [];
    }

    function pintarTotales(modal) {
        const hecho = t => datosDeTipo(t)?.cierre_de_hoy_realizado === true;
        for (const tipo of ['pasajeros', 'carga', 'ambos']) {
            const el = modal.querySelector(`#conci-cierre-totales-${tipo}`);
            if (!el) continue;
            el.innerHTML = '';
            el.classList.remove('text-danger');
            const tipos = tipo === 'ambos' ? ['pasajeros', 'carga'] : [tipo];
            if (_errorResumen || tipos.some(hecho)) continue;
            if (_totalesEstado === 'cargando') {
                el.textContent = 'Calculando pasajeros y carga…';
                continue;
            }
            if (_totalesEstado === 'error') {
                el.textContent = `No se pudieron calcular los totales: ${_totalesError}`;
                el.classList.add('text-danger');
                continue;
            }
            tipos.flatMap(lineasTotales).forEach(texto => {
                const linea = document.createElement('span');
                linea.className = 'd-block fw-semibold';
                linea.textContent = texto;
                el.appendChild(linea);
            });
        }
    }

    async function cargarTotalesLote(modal) {
        const L = window.ConciExportLoteCierre;
        const P = window.conciReportesPasajeros;
        const C = window.conciReportesCarga;
        if (!window.supabaseClient || !L || typeof L.totalesDelLote !== 'function' || !P || !C) return;
        _totalesEstado = 'cargando';
        pintarTotales(modal);
        try {
            if (typeof window._ensureConciAirlineCatalog === 'function') {
                try { await window._ensureConciAirlineCatalog(); } catch (_) { /* se usa lo capturado */ }
            }
            _totalesLote = await L.totalesDelLote(window.supabaseClient, { P, C });
            _totalesEstado = '';
        } catch (err) {
            _totalesLote = null;
            _totalesEstado = 'error';
            _totalesError = err?.message || String(err);
            console.warn('[Cierre Subsecretaría] No se pudieron calcular los totales del lote:', err);
        }
        pintarTotales(modal);
    }

    function textoYaCerrado(d) {
        const u = d && d.ultimo_cierre;
        if (!u) return 'Ya se realizó hoy.';
        const hora = horaDe(u.cerrado_en);
        return `Ya se realizó hoy${u.cerrado_por_nombre ? `, por ${u.cerrado_por_nombre}` : ''}${hora ? ` a las ${hora}` : ''}.`;
    }

    function elegirTipoCierre(modal, tipo) {
        if (!TIPOS_CIERRE[tipo]) return;
        _tipoCierre = tipo;
        modal.querySelector('#conci-cierre-paso-0').classList.add('d-none');
        modal.querySelector('#conci-cierre-paso-1').classList.remove('d-none');
        modal.querySelector('#conci-cierre-continuar').classList.remove('d-none');
        modal.querySelector('#conci-cierre-regresar').classList.remove('d-none');
        pintarPasoUno(modal);
    }

    function resetModalCierre(modal) {
        _tipoCierre = null;
        modal.querySelector('#conci-cierre-ya-cerrado')?.classList.add('d-none');
        modal.querySelector('#conci-cierre-continuar').disabled = false;
        modal.querySelector('#conci-cierre-paso-0').classList.remove('d-none');
        modal.querySelector('#conci-cierre-paso-1').classList.add('d-none');
        modal.querySelector('#conci-cierre-paso-2').classList.add('d-none');
        modal.querySelector('#conci-cierre-resultado').classList.add('d-none');
        modal.querySelector('#conci-cierre-resultado').innerHTML = '';
        modal.querySelector('#conci-cierre-continuar').classList.add('d-none');
        modal.querySelector('#conci-cierre-regresar').classList.add('d-none');
        modal.querySelector('#conci-cierre-confirmar').classList.add('d-none');
        modal.querySelector('#conci-cierre-password').value = '';
        modal.querySelector('#conci-cierre-msg').innerHTML = '';
        modal.querySelector('#conci-cierre-cancelar').textContent = 'Cancelar';
    }

    async function ejecutarCierre() {
        const modal = modalCierreEl();
        const msgEl = modal.querySelector('#conci-cierre-msg');
        const pwEl = modal.querySelector('#conci-cierre-password');
        const btnConfirmar = modal.querySelector('#conci-cierre-confirmar');
        let password = pwEl.value;
        if (!password) {
            msgEl.innerHTML = '<span class="text-danger">Ingresa tu contraseña.</span>';
            return;
        }
        btnConfirmar.disabled = true;
        msgEl.innerHTML = '<span class="text-muted"><i class="fas fa-spinner fa-spin me-1"></i>Verificando contraseña…</span>';
        try {
            // Re-autenticación real contra Supabase Auth (mismo patrón que el
            // cambio de contraseña del usuario) — nunca se compara la
            // contraseña "a mano" en el cliente.
            await reautenticar(password);

            msgEl.innerHTML = '<span class="text-muted"><i class="fas fa-spinner fa-spin me-1"></i>Realizando el cierre…</span>';
            // Sólo el TIPO. La fecha no se manda: la pone el servidor (el día
            // en curso en México, derivado del mismo instante lógico del
            // corte). Así no hay nada que enviar desde DevTools para fechar un
            // cierre en el pasado.
            const tipo = _tipoCierre || 'ambos';
            let respuesta = await window.supabaseClient.rpc('conciliacion_cerrar_subsecretaria', { p_tipo: tipo });
            // Base sin la migración 074: el cierre de siempre (ambos).
            if (respuesta.error && tipo === 'ambos' && funcionNoExiste(respuesta.error)) {
                respuesta = await window.supabaseClient.rpc('conciliacion_cerrar_subsecretaria');
            }
            const { data, error } = respuesta;
            if (error) throw error;

            const resEl = modal.querySelector('#conci-cierre-resultado');
            resEl.classList.remove('d-none');
            resEl.innerHTML = htmlResultadoCierre(data, tipo);
            modal.querySelector('#conci-cierre-paso-2').classList.add('d-none');
            modal.querySelector('#conci-cierre-regresar').classList.add('d-none');
            btnConfirmar.classList.add('d-none');
            modal.querySelector('#conci-cierre-cancelar').textContent = 'Cerrar';

            if (typeof window.loadConciliacionManifiestos === 'function') {
                window.loadConciliacionManifiestos({ forceRefresh: true, allowLocalEditsReplace: true });
            }
            notificarManifiestosCambiaron();
            cargarResumenLote({ conMixta: true });
        } catch (err) {
            msgEl.innerHTML = `<span class="text-danger">${esc(err.message || String(err))}</span>`;
        } finally {
            btnConfirmar.disabled = false;
            // La contraseña no sobrevive al intento: ni en el input ni en la
            // variable local. Nunca se guarda, ni se registra, ni viaja al RPC.
            pwEl.value = '';
            password = '';
        }
    }

    const funcionNoExiste = e => /PGRST202|42883/.test(String(e?.code || ''))
        || /could not find the function|does not exist/i.test(String(e?.message || ''));

    /** El aviso verde después del cierre, con lo que hizo cada tipo. */
    function htmlResultadoCierre(data, tipo) {
        const fecha = esc(data.fecha_corte);
        const lista = Array.isArray(data.cierres) ? data.cierres.filter(c => c && !c.vacio) : null;
        if (!lista) {
            const ajustes = Number(data.total_ajustes_consumidos) || 0;
            return `<div class="alert alert-success py-2 px-3 small mb-0">
                <i class="fas fa-check-circle me-1"></i>Cierre realizado con fecha <strong>${fecha}</strong>:
                <strong>${esc(data.total_manifiestos)}</strong> manifiestos quedaron cerrados${ajustes
                    ? ` y se aplicaron <strong>${esc(ajustes)}</strong> ajuste(s) de cortes anteriores`
                    : ''}.
            </div>`;
        }
        const renglones = lista.map(c => {
            const n = Number(c.total_manifiestos) || 0;
            const aj = Number(c.total_ajustes_consumidos) || 0;
            const mixta = Number(c.total_carga_mixta) || 0;
            const partes = [`<strong>${esc(fmt(n))}</strong> manifiesto(s) cerrado(s)`];
            if (aj) partes.push(`<strong>${esc(fmt(aj))}</strong> ajuste(s) aplicado(s)`);
            if (mixta) partes.push(`la carga de <strong>${esc(fmt(mixta))}</strong> vuelo(s) de pasajeros`);
            return `<li><strong>${esc(TIPOS_CIERRE[c.tipo]?.nombre || c.tipo)}:</strong> ${partes.join(', ')}.</li>`;
        }).join('');
        const vacios = data.cierres.filter(c => c && c.vacio).map(c => TIPOS_CIERRE[c.tipo]?.texto || c.tipo);
        const notaVacios = vacios.length
            ? `<div class="mt-1">No había nada ${esc(vacios.join(' ni '))} por cerrar: ese cierre no se realizó.</div>`
            : '';
        const falta = tipo === 'pasajeros' ? 'carga' : tipo === 'carga' ? 'pasajeros' : null;
        const notaFalta = falta
            ? `<div class="mt-1">Falta el Cierre de Subsecretaría ${esc(TIPOS_CIERRE[falta].texto)} de hoy para el mensaje SWEAR completo.</div>`
            : '';
        return `<div class="alert alert-success py-2 px-3 small mb-0">
            <i class="fas fa-check-circle me-1"></i>Cierre ${esc(TIPOS_CIERRE[tipo]?.texto || '')} realizado con fecha <strong>${fecha}</strong>:
            <ul class="mb-0 ps-3">${renglones}</ul>${notaVacios}${notaFalta}
        </div>`;
    }

    /**
     * Paso 0: los tres botones con lo que tiene pendiente cada tipo. Un tipo
     * ya cerrado hoy queda deshabilitado (y Ambos, si cualquiera de los dos
     * ya se cerró). Es sólo claridad: quien rechaza sigue siendo la base.
     */
    function pintarEstadoModalCierre(modal) {
        pintarTotales(modal);
        modal.querySelector('#conci-cierre-fecha-0').textContent =
            _fijoData?.siguiente_fecha_corte || new Date().toLocaleDateString('es-MX');

        const aviso = modal.querySelector('#conci-cierre-tipos-aviso');
        const botones = {};
        modal.querySelectorAll('[data-cierre-tipo]').forEach(b => { botones[b.dataset.cierreTipo] = b; });

        if (_errorResumen) {
            // Sin resumen no se sabe qué hay pendiente ni qué ya se cerró:
            // se dice por qué en vez de mostrar ceros. Los botones siguen
            // activos: el servidor vuelve a revisar todo al cerrar.
            Object.values(botones).forEach(b => { b.disabled = false; });
            ['pasajeros', 'carga', 'ambos'].forEach(t => {
                const info = modal.querySelector(`#conci-cierre-info-${t}`);
                if (info) info.textContent = 'No se pudo leer lo pendiente.';
            });
            if (aviso) {
                aviso.textContent = `No se pudo leer el lote pendiente del servidor: ${_errorResumen}`;
                aviso.classList.remove('d-none');
            }
            return;
        }

        if (!separaPorTipo()) {
            // Base sin la migración 074: sólo el cierre de siempre.
            ['pasajeros', 'carga'].forEach(t => {
                if (!botones[t]) return;
                botones[t].disabled = true;
                modal.querySelector(`#conci-cierre-info-${t}`).textContent = 'Disponible cuando se corra la migración 074 en Supabase.';
            });
            if (botones.ambos) {
                botones.ambos.disabled = false;
                modal.querySelector('#conci-cierre-info-ambos').textContent = textoPendiente('ambos', {
                    total_manifiestos: _fijoData?.total_manifiestos, ajustes_pendientes: _fijoData?.ajustes_pendientes
                }) || 'Pasajeros y carga con una sola contraseña.';
            }
            aviso?.classList.add('d-none');
            return;
        }

        const hechos = [];
        for (const t of ['pasajeros', 'carga']) {
            const d = datosDeTipo(t);
            const hecho = d?.cierre_de_hoy_realizado === true;
            if (hecho) hechos.push(t);
            if (botones[t]) botones[t].disabled = hecho;
            const info = modal.querySelector(`#conci-cierre-info-${t}`);
            if (info) info.textContent = hecho ? textoYaCerrado(d) : textoPendiente(t, d);
        }
        if (botones.ambos) {
            botones.ambos.disabled = hechos.length > 0;
            modal.querySelector('#conci-cierre-info-ambos').textContent = hechos.length
                ? `No disponible: el cierre ${TIPOS_CIERRE[hechos[0]].texto} ya se realizó hoy.`
                : 'Pasajeros y carga con una sola contraseña.';
        }
        if (aviso) {
            const texto = hechos.length === 2
                ? 'Los dos cierres de hoy ya se realizaron. Lo capturado después entrará a los del día siguiente.'
                : hechos.length === 1
                    ? `Falta el cierre ${TIPOS_CIERRE[hechos[0] === 'pasajeros' ? 'carga' : 'pasajeros'].texto} de hoy.`
                    : '';
            aviso.textContent = texto;
            aviso.classList.toggle('d-none', !texto);
        }
    }

    /**
     * Paso 1: la fecha DEL CORTE (no la del filtro de la tabla), qué entrará
     * del tipo elegido y —si ese corte ya se hizo hoy— que sólo se admite uno
     * por fecha y tipo, y a qué corte irá lo pendiente.
     */
    function pintarPasoUno(modal) {
        const tipo = _tipoCierre || 'ambos';
        const d = datosDeTipo(tipo);
        const fuente = d || _fijoData || {};
        modal.querySelector('#conci-cierre-tipo-texto').textContent = separaPorTipo() ? TIPOS_CIERRE[tipo].texto : '';
        modal.querySelector('#conci-cierre-fecha-1').textContent =
            fuente.siguiente_fecha_corte || _fijoData?.siguiente_fecha_corte || new Date().toLocaleDateString('es-MX');

        let n = Number(fuente.total_manifiestos) || 0;
        let ajustes = Number(fuente.ajustes_pendientes) || 0;
        let mixtos = tipo === 'carga' ? Number(d?.carga_mixta_manifiestos) || 0 : 0;
        if (tipo === 'ambos' && separaPorTipo()) {
            const p = datosDeTipo('pasajeros') || {};
            const c = datosDeTipo('carga') || {};
            n = (Number(p.total_manifiestos) || 0) + (Number(c.total_manifiestos) || 0);
            ajustes = Number(_fijoData?.ajustes_pendientes) || 0;
            mixtos = Number(c.carga_mixta_manifiestos) || 0;
        }
        const detalle = modal.querySelector('#conci-cierre-detalle');
        if (detalle) {
            detalle.textContent = `Entrarán al corte ${n} manifiesto(s) capturado(s) y aún no cerrado(s)`
                + (ajustes ? `, más ${ajustes} ajuste(s) autorizado(s) de cortes anteriores` : '')
                + (mixtos ? `, y la carga nacional e internacional de ${mixtos} vuelo(s) de pasajeros (carga mixta)` : '')
                + '.';
        }
        const alcance = modal.querySelector('#conci-cierre-alcance');
        if (alcance && separaPorTipo()) {
            const quienes = tipo === 'pasajeros' ? 'de pasajeros' : tipo === 'carga' ? 'de carga' : 'de pasajeros y de carga';
            alcance.innerHTML = `Entran <strong>todos</strong> los manifiestos ${quienes} capturados que todavía no se han cerrado, sea cual sea la fecha de operación de cada vuelo.`
                + (tipo !== 'pasajeros'
                    ? ' La carga que traen los manifiestos de pasajeros (aerolíneas mixtas) se suma a la carga, sin contar como operación de carga.'
                    : ' Su carga (aerolíneas mixtas) la toma el cierre de carga.')
                + ' Quedarán cerrados con esa fecha de corte en <em>CIERRE SUBSECRETARIA</em>, y los informes generados no podrán modificarse posteriormente.';
        }

        const yaCerradoHoy = tipo === 'ambos' && separaPorTipo()
            ? ['pasajeros', 'carga'].some(t => datosDeTipo(t)?.cierre_de_hoy_realizado === true)
            : fuente.cierre_de_hoy_realizado === true;
        const aviso = modal.querySelector('#conci-cierre-ya-cerrado');
        if (aviso) {
            aviso.classList.toggle('d-none', !yaCerradoHoy);
            if (yaCerradoHoy) {
                const ultimo = fuente.ultimo_cierre || _fijoData?.ultimo_cierre;
                aviso.textContent = `El Cierre de Subsecretaría ${separaPorTipo() ? TIPOS_CIERRE[tipo].texto + ' ' : ''}del ${ultimo?.fecha_corte || 'día de hoy'}`
                    + ' ya se realizó, y sólo se admite uno por fecha. Lo capturado después y las correcciones'
                    + ` autorizadas después entrarán al corte del ${fuente.siguiente_fecha_corte || 'día siguiente'}.`;
            }
        }
        modal.querySelector('#conci-cierre-continuar').disabled = yaCerradoHoy;
    }

    function abrirModalCierre() {
        if (!puedeCerrar()) {
            alert('No tienes privilegio para realizar el Cierre de Subsecretaría.');
            return;
        }
        const modal = modalCierreEl();
        resetModalCierre(modal);
        pintarEstadoModalCierre(modal);
        // El resumen suele estar ya cargado (lo pide cada carga de la tabla),
        // pero si no, se repinta en cuanto responda: el aviso de "ya se cerró
        // hoy" no puede depender de haber abierto antes otra pantalla.
        cargarResumenLote({ conMixta: true }).then(() => {
            pintarEstadoModalCierre(modal);
            if (_tipoCierre && !modal.querySelector('#conci-cierre-paso-1').classList.contains('d-none')) pintarPasoUno(modal);
        });
        // Pasajeros y carga, nacionales e internacionales, de lo que entrará.
        _totalesLote = null;
        cargarTotalesLote(modal);
        bsModal('modal-conci-cierre-subsecretaria')?.show();
    }

    /* ── Modal: corregir / solicitar corrección de un manifiesto cerrado ── */
    function modalCorreccionEl() {
        let modal = document.getElementById('modal-conci-correccion-cerrado');
        if (modal) return modal;
        modal = document.createElement('div');
        modal.id = 'modal-conci-correccion-cerrado';
        modal.className = 'modal fade';
        modal.tabIndex = -1;
        modal.setAttribute('data-bs-backdrop', 'static');
        modal.innerHTML = `<div class="modal-dialog modal-dialog-centered">
            <div class="modal-content">
                <div class="modal-header bg-warning">
                    <h5 class="modal-title"><i class="fas fa-unlock-alt me-2"></i>Corregir manifiesto cerrado</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cerrar"></button>
                </div>
                <div class="modal-body">
                    <div class="alert alert-warning py-2 px-3 small" id="conci-corr-aviso">
                        El informe ya cerrado no se reescribe: se registra un ajuste con la fila completa antes y
                        después, y ese ajuste entra al siguiente Cierre de Subsecretaría que se realice.
                    </div>
                    <div class="mb-2">
                        <label class="form-label small fw-semibold">ID del manifiesto</label>
                        <input type="number" class="form-control" id="conci-corr-manifiesto-id">
                    </div>
                    <div class="mb-2">
                        <label class="form-label small fw-semibold">Campo a corregir</label>
                        <select class="form-select" id="conci-corr-campo"></select>
                    </div>
                    <div class="mb-2">
                        <label class="form-label small fw-semibold">Nuevo valor</label>
                        <input type="text" class="form-control" id="conci-corr-valor-nuevo">
                        <select class="form-select d-none" id="conci-corr-valor-informativo">
                            <option value="true">Sí, es informativo (no cuenta en ninguna suma)</option>
                            <option value="false">No, cuenta normal</option>
                        </select>
                    </div>
                    <div class="mb-2">
                        <label class="form-label small fw-semibold">Motivo de la corrección</label>
                        <textarea class="form-control" id="conci-corr-motivo" rows="2"></textarea>
                    </div>
                    <div class="mb-2" id="conci-corr-password-grp">
                        <label class="form-label small fw-semibold">Confirme su contraseña</label>
                        <input type="password" class="form-control" id="conci-corr-password" autocomplete="current-password">
                    </div>
                    <div id="conci-corr-msg" class="small"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-light border" data-bs-dismiss="modal">Cancelar</button>
                    <button type="button" class="btn btn-warning" id="conci-corr-confirmar">Enviar</button>
                </div>
            </div>
        </div>`;
        document.body.appendChild(modal);
        const sel = modal.querySelector('#conci-corr-campo');
        sel.innerHTML = CAMPOS_EDITABLES.map(c =>
            `<option value="${esc(c)}">${esc(c)}${CAMPOS_NUMERICOS.has(c) ? ' (mueve totales)' : ''}</option>`
        ).join('');
        sel.addEventListener('change', () => alternarValorInformativo(modal));
        modal.querySelector('#conci-corr-confirmar').addEventListener('click', ejecutarCorreccion);
        modal.addEventListener('hidden.bs.modal', () => {
            modal.querySelector('#conci-corr-valor-nuevo').value = '';
            modal.querySelector('#conci-corr-motivo').value = '';
            modal.querySelector('#conci-corr-password').value = '';
            modal.querySelector('#conci-corr-msg').innerHTML = '';
        });
        return modal;
    }

    async function ejecutarCorreccion() {
        const modal = modalCorreccionEl();
        const msgEl = modal.querySelector('#conci-corr-msg');
        const manifiestoId = Number(modal.querySelector('#conci-corr-manifiesto-id').value);
        const campo = modal.querySelector('#conci-corr-campo').value;
        const esInformativo = campo === CAMPO_INFORMATIVO;
        const valorNuevo = esInformativo
            ? modal.querySelector('#conci-corr-valor-informativo').value
            : modal.querySelector('#conci-corr-valor-nuevo').value;
        const motivo = modal.querySelector('#conci-corr-motivo').value.trim();
        const requierePassword = puedeAutorizarCorreccion(); // se aplicará de inmediato: escribe datos
        const pwEl = modal.querySelector('#conci-corr-password');
        let password = pwEl.value;

        if (!manifiestoId) { msgEl.innerHTML = '<span class="text-danger">Indica el ID del manifiesto.</span>'; return; }
        if (!campo) { msgEl.innerHTML = '<span class="text-danger">Elige el campo a corregir.</span>'; return; }
        // Una corrección sin valor nuevo no dice qué corregir: no se envía vacía.
        if (!String(valorNuevo ?? '').trim()) { msgEl.innerHTML = '<span class="text-danger">Indica el nuevo valor.</span>'; return; }
        if (!motivo) { msgEl.innerHTML = '<span class="text-danger">Indica el motivo de la corrección.</span>'; return; }
        if (requierePassword && !password) { msgEl.innerHTML = '<span class="text-danger">Ingresa tu contraseña.</span>'; return; }

        const btn = modal.querySelector('#conci-corr-confirmar');
        btn.disabled = true;
        try {
            if (requierePassword) {
                msgEl.innerHTML = '<span class="text-muted"><i class="fas fa-spinner fa-spin me-1"></i>Verificando contraseña…</span>';
                await reautenticar(password);
            }

            msgEl.innerHTML = '<span class="text-muted"><i class="fas fa-spinner fa-spin me-1"></i>Enviando…</span>';
            const { data, error } = await window.supabaseClient.rpc('conciliacion_solicitar_correccion', {
                p_manifiesto_id: manifiestoId,
                p_campo: campo,
                p_valor_nuevo: valorNuevo,
                p_motivo: motivo,
            });
            if (error) throw error;

            const dif = data?.diferencia;
            const difTxt = esInformativo
                ? (valorNuevo === 'true'
                    ? 'el vuelo sale de los totales en el siguiente informe'
                    : 'el vuelo vuelve a contar en el siguiente informe')
                : (dif === null || dif === undefined)
                ? 'sin efecto sobre los totales; la reclasificación sí se reflejará en el siguiente informe'
                : `ajuste ${dif > 0 ? '+' : ''}${dif}`;
            if (data.estado === 'aplicada') {
                msgEl.innerHTML = `<span class="text-success"><i class="fas fa-check-circle me-1"></i>Corrección aplicada (${esc(difTxt)}).</span>`;
            } else {
                msgEl.innerHTML = '<span class="text-success"><i class="fas fa-paper-plane me-1"></i>Solicitud enviada. Un usuario con privilegio de autorización debe aprobarla.</span>';
            }

            if (typeof window.loadConciliacionManifiestos === 'function') {
                window.loadConciliacionManifiestos({ forceRefresh: true, allowLocalEditsReplace: true });
            }
            notificarManifiestosCambiaron();
            refrescarBadgeSolicitudes();
            setTimeout(() => bsModal('modal-conci-correccion-cerrado')?.hide(), 1800);
        } catch (err) {
            msgEl.innerHTML = `<span class="text-danger">${esc(err.message || String(err))}</span>`;
        } finally {
            btn.disabled = false;
            // La contraseña no sobrevive al intento.
            pwEl.value = '';
            password = '';
        }
    }

    // El valor de INFORMATIVO se elige con sí/no; los demás campos, con texto.
    function alternarValorInformativo(modal) {
        const esInformativo = modal.querySelector('#conci-corr-campo').value === CAMPO_INFORMATIVO;
        modal.querySelector('#conci-corr-valor-nuevo').classList.toggle('d-none', esInformativo);
        modal.querySelector('#conci-corr-valor-informativo').classList.toggle('d-none', !esInformativo);
    }

    // campo/valor: la casilla INFORMATIVO de una fila cerrada abre el modal ya
    // con el campo y el valor que se quiso marcar.
    function abrirModalCorreccion({ manifiestoId = '', campo = '', valor } = {}) {
        if (!puedeSolicitarCorreccion()) {
            alert('No tienes permiso de captura en Manifiestos.');
            return;
        }
        const modal = modalCorreccionEl();
        modal.querySelector('#conci-corr-manifiesto-id').value = manifiestoId || '';
        if (campo && CAMPOS_EDITABLES.includes(campo)) modal.querySelector('#conci-corr-campo').value = campo;
        if (campo === CAMPO_INFORMATIVO && typeof valor === 'boolean') {
            modal.querySelector('#conci-corr-valor-informativo').value = String(valor);
        }
        alternarValorInformativo(modal);
        const privilegiado = puedeAutorizarCorreccion();
        modal.querySelector('#conci-corr-password-grp').classList.toggle('d-none', !privilegiado);
        modal.querySelector('#conci-corr-confirmar').textContent = privilegiado ? 'Aplicar corrección' : 'Enviar solicitud';
        modal.querySelector('#conci-corr-aviso').textContent = privilegiado
            ? 'El informe ya cerrado no se reescribe: se registra un ajuste con la fila completa antes y después, y ese ajuste entra al siguiente Cierre de Subsecretaría. Vale igual para un número (150 → 180 suma +30) que para una reclasificación (NACIONAL → INTERNACIONAL mueve la operación de columna).'
            : 'No tienes privilegio para autorizar correcciones: esto queda como SOLICITUD hasta que alguien con ese privilegio la apruebe. El manifiesto no cambia todavía.';
        bsModal('modal-conci-correccion-cerrado')?.show();
    }

    /* ── Modal: bandeja de solicitudes pendientes (solo quien autoriza) ── */
    function modalSolicitudesEl() {
        let modal = document.getElementById('modal-conci-solicitudes-pendientes');
        if (modal) return modal;
        modal = document.createElement('div');
        modal.id = 'modal-conci-solicitudes-pendientes';
        modal.className = 'modal fade';
        modal.tabIndex = -1;
        modal.innerHTML = `<div class="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
            <div class="modal-content">
                <div class="modal-header bg-warning">
                    <h5 class="modal-title"><i class="fas fa-inbox me-2"></i>Solicitudes de corrección pendientes</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Cerrar"></button>
                </div>
                <div class="modal-body">
                    <div id="conci-sol-loading" class="text-center text-muted py-3"><i class="fas fa-spinner fa-spin me-2"></i>Cargando…</div>
                    <div id="conci-sol-vacio" class="text-center text-muted py-4 d-none"><i class="fas fa-inbox fa-2x mb-2 d-block"></i>No hay solicitudes pendientes.</div>
                    <div id="conci-sol-lista"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-light border" data-bs-dismiss="modal">Cerrar</button>
                </div>
            </div>
        </div>`;
        document.body.appendChild(modal);
        modal.querySelector('#conci-sol-lista').addEventListener('click', (e) => {
            const item = e.target.closest('.conci-sol-item');
            if (!item) return;

            // Paso 1: abre el bloque de confirmación de esa solicitud.
            const abrir = e.target.closest('[data-sol-pedir]');
            if (abrir) {
                const aprobar = abrir.dataset.solPedir === 'aprobar';
                const conf = item.querySelector('.conci-sol-confirmar');
                conf.dataset.solAprobar = aprobar ? '1' : '0';
                conf.classList.remove('d-none');
                conf.querySelector('.conci-sol-titulo').textContent = aprobar
                    ? 'Confirma tu contraseña para APROBAR y aplicar esta corrección.'
                    : 'Confirma tu contraseña para RECHAZAR esta solicitud.';
                conf.querySelector('.conci-sol-password').focus();
                return;
            }

            // Cancelar la confirmación: limpia la contraseña escrita.
            const cancelar = e.target.closest('[data-sol-cancelar]');
            if (cancelar) {
                const conf = item.querySelector('.conci-sol-confirmar');
                conf.querySelector('.conci-sol-password').value = '';
                conf.querySelector('.conci-sol-comentario').value = '';
                conf.classList.add('d-none');
                return;
            }

            // Paso 2: ejecuta.
            const ejecutar = e.target.closest('[data-sol-ejecutar]');
            if (ejecutar) {
                const conf = item.querySelector('.conci-sol-confirmar');
                resolverSolicitudDesdeLista(
                    Number(item.dataset.solItemId),
                    conf.dataset.solAprobar === '1',
                    item
                );
            }
        });
        return modal;
    }

    function renderSolicitudItem(sol) {
        const fecha = sol.creado_en ? new Date(sol.creado_en).toLocaleString('es-MX') : '';
        const dif = sol.diferencia;
        const difTxt = (dif === null || dif === undefined) ? '' : ` · ajuste ${dif > 0 ? '+' : ''}${dif}`;
        return `<div class="conci-sol-item border rounded p-2 mb-2" data-sol-item-id="${esc(sol.id)}">
            <div class="d-flex justify-content-between align-items-start gap-2">
                <div>
                    <div><strong>Manifiesto #${esc(sol.manifiesto_id)}</strong> — ${esc(sol.campo)}</div>
                    <div class="small text-muted">${esc(sol.valor_anterior ?? '—')} → <strong>${esc(sol.valor_nuevo ?? '—')}</strong>${difTxt}</div>
                    <div class="small">${esc(sol.motivo)}</div>
                    <div class="small text-muted">Solicitó: ${esc(sol.usuario_modifica_nombre)} · ${esc(fecha)}</div>
                </div>
                <div class="d-flex gap-1 flex-shrink-0">
                    <button type="button" class="btn btn-sm btn-success" data-sol-pedir="aprobar" title="Aprobar y aplicar"><i class="fas fa-check"></i></button>
                    <button type="button" class="btn btn-sm btn-outline-danger" data-sol-pedir="rechazar" title="Rechazar"><i class="fas fa-times"></i></button>
                </div>
            </div>
            <div class="conci-sol-confirmar border-top mt-2 pt-2 d-none">
                <div class="small fw-semibold conci-sol-titulo mb-1"></div>
                <div class="d-flex gap-2 flex-wrap align-items-start">
                    <input type="password" class="form-control form-control-sm conci-sol-password" style="max-width:14rem" autocomplete="current-password" placeholder="Contraseña">
                    <input type="text" class="form-control form-control-sm conci-sol-comentario" style="max-width:18rem" placeholder="Comentario (opcional)">
                    <button type="button" class="btn btn-sm btn-warning" data-sol-ejecutar="1">Confirmar</button>
                    <button type="button" class="btn btn-sm btn-light border" data-sol-cancelar="1">Cancelar</button>
                </div>
            </div>
            <div class="conci-sol-resultado small mt-1"></div>
        </div>`;
    }

    async function resolverSolicitudDesdeLista(id, aprobar, itemEl) {
        const resultadoEl = itemEl?.querySelector('.conci-sol-resultado');
        const confEl = itemEl?.querySelector('.conci-sol-confirmar');
        const pwEl = confEl?.querySelector('.conci-sol-password');
        const comentarioEl = confEl?.querySelector('.conci-sol-comentario');
        let password = pwEl ? pwEl.value : '';
        const comentario = comentarioEl && comentarioEl.value.trim() ? comentarioEl.value.trim() : null;

        if (!password) {
            if (resultadoEl) resultadoEl.innerHTML = '<span class="text-danger">Ingresa tu contraseña.</span>';
            return;
        }
        if (resultadoEl) resultadoEl.innerHTML = '<span class="text-muted"><i class="fas fa-spinner fa-spin me-1"></i>Procesando…</span>';
        try {
            await reautenticar(password);
            const { error } = await window.supabaseClient.rpc('conciliacion_resolver_solicitud_correccion', {
                p_solicitud_id: id,
                p_aprobar: aprobar,
                p_comentario: comentario,
            });
            if (error) throw error;
            if (resultadoEl) {
                resultadoEl.innerHTML = aprobar
                    ? '<span class="text-success"><i class="fas fa-check-circle me-1"></i>Aprobada y aplicada.</span>'
                    : '<span class="text-danger"><i class="fas fa-times-circle me-1"></i>Rechazada.</span>';
            }
            confEl?.classList.add('d-none');
            itemEl?.querySelectorAll('[data-sol-pedir]').forEach(b => { b.disabled = true; });
            if (typeof window.loadConciliacionManifiestos === 'function') {
                window.loadConciliacionManifiestos({ forceRefresh: true, allowLocalEditsReplace: true });
            }
            notificarManifiestosCambiaron();
            refrescarBadgeSolicitudes();
        } catch (err) {
            if (resultadoEl) resultadoEl.innerHTML = `<span class="text-danger">${esc(err.message || String(err))}</span>`;
        } finally {
            // La contraseña no sobrevive al intento, ni en el DOM ni en memoria.
            if (pwEl) pwEl.value = '';
            password = '';
        }
    }

    async function abrirModalSolicitudes() {
        if (!puedeAutorizarCorreccion()) {
            alert('No tienes privilegio para resolver solicitudes de corrección.');
            return;
        }
        const modal = modalSolicitudesEl();
        const loading = modal.querySelector('#conci-sol-loading');
        const vacio = modal.querySelector('#conci-sol-vacio');
        const lista = modal.querySelector('#conci-sol-lista');
        loading.classList.remove('d-none');
        vacio.classList.add('d-none');
        lista.innerHTML = '';
        bsModal('modal-conci-solicitudes-pendientes')?.show();
        try {
            const { data, error } = await window.supabaseClient.rpc('conciliacion_solicitudes_pendientes');
            if (error) throw error;
            const rows = Array.isArray(data) ? data : [];
            if (!rows.length) {
                vacio.classList.remove('d-none');
            } else {
                lista.innerHTML = rows.map(renderSolicitudItem).join('');
            }
        } catch (err) {
            lista.innerHTML = `<div class="alert alert-danger small">${esc(err.message || String(err))}</div>`;
        } finally {
            loading.classList.add('d-none');
        }
    }

    async function refrescarBadgeSolicitudes() {
        const badge = document.getElementById('badge-conci-solicitudes-pendientes');
        const btn = document.getElementById('btn-conci-solicitudes-pendientes');
        if (!btn || !puedeAutorizarCorreccion() || !window.supabaseClient) return;
        try {
            const { data, error } = await window.supabaseClient.rpc('conciliacion_solicitudes_pendientes');
            if (error) throw error;
            const n = Array.isArray(data) ? data.length : 0;
            if (badge) {
                badge.textContent = String(n);
                badge.classList.toggle('d-none', n === 0);
            }
        } catch (err) {
            console.warn('[Cierre Subsecretaría] No se pudo consultar solicitudes pendientes:', err);
        }
    }

    /* ── Init: botones de la barra de herramientas ── */
    function updateToolbarVisibility() {
        const cierra = puedeCerrar();
        const autoriza = puedeAutorizarCorreccion();
        const solicita = puedeSolicitarCorreccion();
        document.getElementById('btn-conci-cierre-subsecretaria')?.classList.toggle('d-none', !cierra);
        document.getElementById('btn-conci-corregir-cerrado')?.classList.toggle('d-none', !solicita);
        document.getElementById('btn-conci-solicitudes-pendientes')?.classList.toggle('d-none', !autoriza);
        if (autoriza) refrescarBadgeSolicitudes();
    }

    function init() {
        document.getElementById('btn-conci-cierre-subsecretaria')?.addEventListener('click', abrirModalCierre);
        document.getElementById('btn-conci-corregir-cerrado')?.addEventListener('click', () => abrirModalCorreccion({}));
        document.getElementById('btn-conci-solicitudes-pendientes')?.addEventListener('click', abrirModalSolicitudes);

        // El FIJO ya no depende del filtro de fecha: el lote pendiente es el
        // mismo se mire el día que se mire. Se refresca cuando llegan filas
        // nuevas (hook de la tira de resumen) y tras cada cierre o corrección.
        window.addEventListener('admin-mode-changed', updateToolbarVisibility);
        setTimeout(updateToolbarVisibility, 500);
    }

    document.addEventListener('DOMContentLoaded', init);
    /**
     * Qué cierres hay de una fecha: { pasajeros, carga } con el cierre de cada
     * tipo o null. Un cierre 'ambos' (anteriores a la migración 074) cuenta
     * para los dos. Lo usan el mensaje SWEAR y los reportes para avisar si
     * falta uno. Devuelve null si no se pudo saber (sin conexión o base sin
     * la columna tipo): entonces nadie avisa de más.
     */
    async function cierresDeFecha(fechaIso, conDatos = {}) {
        const client = window.supabaseClient;
        if (!client || typeof client.from !== 'function' || !fechaIso) return null;
        // Los días que cerró el libro (recargas) no tienen registro de cierre,
        // pero sus manifiestos traen esa fecha en CIERRE SUBSECRETARIA: si hay
        // cifras de ese tipo en esa fecha, ese cierre está hecho.
        const porDatos = res => {
            for (const t of ['pasajeros', 'carga']) {
                if (!res[t] && conDatos[t]) res[t] = { fecha_corte: fechaIso, tipo: t, origen: 'manifiestos' };
            }
            return res;
        };
        try {
            const { data, error } = await client
                .from('conciliacion_cierres_subsecretaria')
                .select('id, fecha_corte, tipo, cerrado_por_nombre, cerrado_en')
                .eq('fecha_corte', fechaIso);
            if (error) return null;
            const res = { pasajeros: null, carga: null };
            for (const c of data || []) {
                const tipo = c.tipo || 'ambos';
                if (tipo === 'ambos' || tipo === 'pasajeros') res.pasajeros = res.pasajeros || c;
                if (tipo === 'ambos' || tipo === 'carga') res.carga = res.carga || c;
            }
            return porDatos(res);
        } catch (_) {
            return null;
        }
    }

    /** "Falta el cierre de carga del 30/11/2026." o '' si están los dos (o no se sabe). */
    function avisoCierreFaltante(cierres, fechaIso, que = ['pasajeros', 'carga']) {
        if (!cierres) return '';
        const faltan = que.filter(t => !cierres[t]);
        if (!faltan.length) return '';
        const [a, m, d] = String(fechaIso).split('-');
        const fecha = `${d}/${m}/${a}`;
        if (faltan.length === 2) return `No hay Cierre de Subsecretaría del ${fecha} (ni de pasajeros ni de carga).`;
        return `Falta el Cierre de Subsecretaría ${TIPOS_CIERRE[faltan[0]].texto} del ${fecha}.`;
    }

    window.conciCierreSubsecretaria = {
        abrirModalCierre, abrirModalCorreccion, abrirModalSolicitudes, cierresDeFecha, avisoCierreFaltante
    };
})();
