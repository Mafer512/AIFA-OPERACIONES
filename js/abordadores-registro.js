'use strict';

// ============================================================
//  ABORDADORES — REGISTRO DIGITAL
//  Handles:
//    1. Orden de Servicio Aerocares (COBUS) — prefix ao-
//    2. Registro de Servicio Aeropasillos  — prefix ap-
// ============================================================

(function () {

    // ── Helpers ──────────────────────────────────────────────

    function todayISO() {
        return new Date().toISOString().slice(0, 10);
    }

    /** Folio que sigue: el número más alto + 1 (los folios vacíos o "AUTO"
     *  no cuentan; ordenar el texto en la base los ponía primero). */
    function siguienteFolioDe(rows) {
        let max = 0;
        (rows || []).forEach(r => {
            const t = String(r?.folio ?? '').trim();
            if (/^\d{1,12}$/.test(t)) max = Math.max(max, Number(t));
        });
        return String(max + 1).padStart(6, '0');
    }

    /** Calculate difference in minutes between two HH:MM strings. Returns null if invalid. */
    function diffMinutes(start, end) {
        if (!start || !end) return null;
        const [sh, sm] = start.split(':').map(Number);
        const [eh, em] = end.split(':').map(Number);
        if ([sh, sm, eh, em].some(isNaN)) return null;
        let diff = (eh * 60 + em) - (sh * 60 + sm);
        if (diff < 0) diff += 24 * 60; // overnight wrap
        return diff;
    }

    function formatMinutes(mins) {
        if (mins === null) return '';
        return mins + ' min';
    }

    function showFeedback(elId, type, msg) {
        const el = document.getElementById(elId);
        if (!el) return;
        el.className = `alert alert-${type} mb-3`;
        el.textContent = msg;
        el.classList.remove('d-none');
        if (type === 'success') setTimeout(() => el.classList.add('d-none'), 5000);
    }

    function setLoadingBtn(btnId, loading) {
        const btn = document.getElementById(btnId);
        if (!btn) return;
        if (loading) {
            btn.disabled = true;
            btn.dataset.originalHtml = btn.innerHTML;
            btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Guardando…';
        } else {
            btn.disabled = false;
            if (btn.dataset.originalHtml) btn.innerHTML = btn.dataset.originalHtml;
        }
    }

    // ── EXCEL EXPORT (simple CSV) ─────────────────────────────

    function exportToCSV(rows, filename) {
        if (!rows || !rows.length) return;
        const headers = Object.keys(rows[0]);
        const lines = [
            headers.join(','),
            ...rows.map(r => headers.map(h => {
                let v = r[h];
                if (v === null || v === undefined) v = '';
                if (typeof v === 'object') v = JSON.stringify(v);
                return '"' + String(v).replace(/"/g, '""') + '"';
            }).join(','))
        ];
        const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    }

    // ════════════════════════════════════════════════════════════
    //  AEROCARES (COBUS)
    // ════════════════════════════════════════════════════════════

    const AO_TABLE = 'ordenes_servicio_aerocares';
    let aoRowCount = 0;

    // Catálogo de aerocares para el combo de cada renglón: [{ valor, estado }].
    // null = aún no se carga; [] = no se pudo cargar o está vacío.
    let aoCatalogo = null;

    // Operadores vigentes para el combo de cada renglón: [{ nombre, no }].
    let aoOperadores = null;

    const aoEsc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // ── Avisos de cambios (para trabajar con dos tabletas) ────────────────
    // Cada cambio del formulario se avisa como (tipo, datos); lo que llega de
    // la otra tableta se aplica con aoAplicandoRemoto = true para no volver a
    // avisarlo.
    const aoOyentes = new Set();
    let aoAplicandoRemoto = false;
    function aoAvisar(tipo, datos) {
        if (aoAplicandoRemoto) return;
        aoOyentes.forEach(f => { try { f(tipo, datos || {}); } catch (e) { console.warn('[aerocares] aviso:', e); } });
    }
    const aoNuevaClave = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

    /** Si el valor no está entre las opciones del select (posición u operador escrito a mano), se agrega. */
    function aoAsegurarOpcion(sel, valor) {
        if (!sel || sel.tagName !== 'SELECT' || !valor || [...sel.options].some(o => o.value === valor)) return;
        const op = new Option(valor, valor);
        const antes = sel.querySelector('option[data-cb-siempre]');
        sel.insertBefore(op, antes || null);
    }

    /** "Otra posición / Otro operador (escribir)…": usa lo que se buscó en el combo o lo pregunta. */
    function aoValorEscrito(sel, pregunta, limpiar) {
        let texto = (sel.dataset.cbBuscado || '').trim();
        if (!texto) texto = (window.prompt(pregunta) || '').trim();
        texto = limpiar(texto);
        if (!texto) { sel.value = ''; return; }
        aoAsegurarOpcion(sel, texto);
        sel.value = texto;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
    }

    /** Opciones del combo de operador: los vigentes del catálogo + "escribir otro". */
    function aoOpcionesOperador(valor) {
        const otro = '<option value="__otro" data-cb-siempre="1">Otro operador (escribir)…</option>';
        const extra = valor && !(aoOperadores || []).some(o => o.nombre === valor)
            ? `<option value="${aoEsc(valor)}" selected>${aoEsc(valor)}</option>` : '';
        if (aoOperadores === null) return `<option value="">Cargando…</option>${extra}${otro}`;
        const ops = aoOperadores.map(o => `<option value="${aoEsc(o.nombre)}"${o.nombre === valor ? ' selected' : ''}>${aoEsc(o.nombre)}</option>`).join('');
        return `<option value="">Selecciona…</option>${ops}${extra}${otro}`;
    }

    function aoRepintarCombosOperador() {
        document.querySelectorAll('#ao-operaciones-body select[name="ao-operador"]').forEach(sel => {
            const valor = sel.value.startsWith('__') ? '' : sel.value;
            sel.innerHTML = aoOpcionesOperador(valor);
            sel.value = valor;
        });
    }

    async function aoCargarOperadores() {
        try {
            const supabase = await window.ensureSupabaseClient();
            const nueva = await supabase.from('aerocares_operadores')
                .select('no_empleado,nombre,activo,orden').eq('activo', true)
                .order('orden', { ascending: true }).order('nombre', { ascending: true });
            let lista = [];
            if (!nueva.error && nueva.data?.length) {
                lista = nueva.data.map(r => ({ nombre: String(r.nombre || '').trim(), no: r.no_empleado }));
            } else {
                // Sin db/aerocares_operadores.sql: la tabla anterior.
                const vieja = await supabase.from('Operadores Aerocares').select('*');
                const filas = (!vieja.error && vieja.data) || [];
                if (filas.length) {
                    const cols = Object.keys(filas[0]);
                    const cNom = cols.find(c => /nombre|name|operador/i.test(c));
                    const cNo = cols.find(c => /empleado|n[uú]mero|^no[\s_.]/i.test(c));
                    if (cNom) lista = filas.map(r => ({ nombre: String(r[cNom] || '').trim(), no: cNo ? r[cNo] : '' }));
                }
            }
            const vistos = new Set();
            aoOperadores = lista.filter(o => o.nombre && !vistos.has(o.nombre) && vistos.add(o.nombre));
        } catch (e) {
            console.warn('[aerocares] operadores:', e);
            aoOperadores = [];
        }
        aoRepintarCombosOperador();
    }

    /** Opciones del combo de aerocar, agrupadas por estado si el catálogo lo trae. */
    function aoOpcionesAerocar(valor) {
        if (aoCatalogo === null) return '<option value="">Cargando aerocares…</option>';
        if (!aoCatalogo.length) return '<option value="">Sin catálogo de aerocares</option>';
        const op = a => `<option value="${aoEsc(a.valor)}"${a.valor === valor ? ' selected' : ''}>${aoEsc(a.valor)}</option>`;
        const grupos = [...new Set(aoCatalogo.map(a => a.estado || ''))];
        const cuerpo = grupos.length > 1
            ? grupos.map(g => `<optgroup label="${aoEsc(g || 'Sin estado')}">${aoCatalogo.filter(a => (a.estado || '') === g).map(op).join('')}</optgroup>`).join('')
            : aoCatalogo.map(op).join('');
        return `<option value="">Selecciona…</option>${cuerpo}`;
    }

    function aoMejorarCombo(sel) {
        if (sel && window.ComboBonito) window.ComboBonito.mejorar(sel);
    }

    /** Vuelve a llenar los combos de los renglones (al terminar de cargar el catálogo). */
    function aoRepintarCombosAerocar() {
        document.querySelectorAll('#ao-operaciones-body select[name="ao-aerocar"]').forEach(sel => {
            const valor = sel.value;
            sel.innerHTML = aoOpcionesAerocar(valor);
            sel.value = valor;
        });
    }

    function aoMakeRow(idx, clave) {
        const i = idx;
        return `
        <tr id="ao-row-${i}" data-key="${aoEsc(clave)}">
            <td class="ps-2" style="min-width:170px"><select class="form-select ao-aerocar-sel" name="ao-aerocar" required aria-label="Aerocar">${aoOpcionesAerocar('')}</select></td>
            <td><div class="input-group"><input type="text" class="form-control time-24h" name="ao-h-sal-edif" placeholder="HH:MM" maxlength="5" inputmode="numeric" autocomplete="off"><button type="button" class="btn btn-outline-secondary btn-now" tabindex="-1" title="Ahora"><i class="fas fa-clock"></i></button></div></td>
            <td><div class="input-group"><input type="text" class="form-control time-24h" name="ao-h-abordaje" placeholder="HH:MM" maxlength="5" inputmode="numeric" autocomplete="off"><button type="button" class="btn btn-outline-secondary btn-now" tabindex="-1" title="Ahora"><i class="fas fa-clock"></i></button></div></td>
            <td><div class="input-group"><input type="text" class="form-control time-24h" name="ao-h-ter-serv" placeholder="HH:MM" maxlength="5" inputmode="numeric" autocomplete="off"><button type="button" class="btn btn-outline-secondary btn-now" tabindex="-1" title="Ahora"><i class="fas fa-clock"></i></button></div></td>
            <td><input type="number" class="form-control" name="ao-pax" min="0" max="999" placeholder="Pax"></td>
            <td style="min-width:190px"><select class="form-select ao-oper-sel" name="ao-operador" aria-label="Operador">${aoOpcionesOperador('')}</select></td>
            <td class="text-center" style="padding:4px;min-width:130px">
                <div style="border:1px solid #d0d5dd;border-radius:6px;background:#fafafa;overflow:hidden;height:58px;">
                    <canvas id="ao-sig-row-${i}" style="width:100%;height:58px;display:block;touch-action:none;cursor:pointer"></canvas>
                </div>
                <button type="button" class="btn btn-link p-0 text-muted sig-clear-btn" data-sig="ao-sig-row-${i}" style="font-size:.6rem;line-height:1.2" title="Borrar firma"><i class="fas fa-eraser"></i></button>
            </td>
            <td class="pe-2 text-center">
                <button type="button" class="btn btn-outline-danger rounded-circle ao-btn-del-row" data-row="${i}">
                    <i class="fas fa-times"></i>
                </button>
            </td>
        </tr>`;
    }

    /** Agrega un renglón. clave: la que trae la otra tableta (o una nueva). */
    function aoAddRow(clave) {
        const tbody = document.getElementById('ao-operaciones-body');
        if (!tbody) return null;
        const key = typeof clave === 'string' && clave ? clave : aoNuevaClave();
        const ya = aoFila(key);
        if (ya) return ya;
        aoRowCount++;
        tbody.insertAdjacentHTML('beforeend', aoMakeRow(aoRowCount, key));
        const tr = tbody.querySelector(`#ao-row-${aoRowCount}`);
        initSigPad(`ao-sig-row-${aoRowCount}`);
        aoMejorarCombo(tr.querySelector('select[name="ao-aerocar"]'));
        aoMejorarCombo(tr.querySelector('select[name="ao-operador"]'));
        aoAvisar('fila+', { key });
        return tr;
    }

    function aoFila(key) {
        return [...document.querySelectorAll('#ao-operaciones-body tr[data-key]')].find(tr => tr.dataset.key === key) || null;
    }

    function aoQuitarFila(key) {
        const tr = aoFila(key);
        if (!tr) return;
        tr.querySelectorAll('canvas[id]').forEach(c => { delete _sigImg[c.id]; delete _sigPads[c.id]; });
        tr.remove();
        aoAvisar('fila-', { key });
    }

    /** Un renglón con cualquier dato capturado debe llevar su aerocar del catálogo. */
    function aoValidarAerocares() {
        const tbody = document.getElementById('ao-operaciones-body');
        let faltan = 0, conAerocar = 0;
        tbody?.querySelectorAll('tr').forEach(tr => {
            const sel = tr.querySelector('[name="ao-aerocar"]');
            const rowId = tr.id.replace('ao-row-', '');
            const otros = ['ao-h-sal-edif', 'ao-h-abordaje', 'ao-h-ter-serv', 'ao-pax', 'ao-operador']
                .some(n => (tr.querySelector(`[name="${n}"]`)?.value || '').trim() !== '') || !!getSigData(`ao-sig-row-${rowId}`);
            const falta = !sel?.value && otros;
            sel?.classList.toggle('is-invalid', falta);
            if (falta) faltan++;
            if (sel?.value) conAerocar++;
        });
        if (faltan) return `Selecciona el aerocar en ${faltan === 1 ? 'el renglón que llenaste' : `los ${faltan} renglones que llenaste`}.`;
        if (!conAerocar) {
            const primero = tbody?.querySelector('[name="ao-aerocar"]');
            primero?.classList.add('is-invalid');
            return aoCatalogo && !aoCatalogo.length
                ? 'No se pudo cargar el catálogo de aerocares; recarga la página para poder elegirlo.'
                : 'Selecciona al menos un aerocar.';
        }
        return '';
    }

    function aoCollectRows() {
        const tbody = document.getElementById('ao-operaciones-body');
        if (!tbody) return [];
        const rows = [];
        tbody.querySelectorAll('tr').forEach(tr => {
            const rowId = tr.id.replace('ao-row-', '');
            const vals = {
                aerocar:     tr.querySelector('[name="ao-aerocar"]')?.value.trim() || '',
                h_sal_edif:  tr.querySelector('[name="ao-h-sal-edif"]')?.value || null,
                h_abordaje:  tr.querySelector('[name="ao-h-abordaje"]')?.value || null,
                h_ter_serv:  tr.querySelector('[name="ao-h-ter-serv"]')?.value || null,
                no_pax:      parseInt(tr.querySelector('[name="ao-pax"]')?.value) || null,
                operador:    (tr.querySelector('[name="ao-operador"]')?.value || '').replace(/^__.*/, '').trim(),
                firma:       getSigData(`ao-sig-row-${rowId}`) || null,
            };
            if (vals.aerocar || vals.h_abordaje || vals.operador) rows.push(vals);
        });
        return rows;
    }

    /** Deja la boleta en blanco. gen: con el mismo gen, las dos tabletas crean
     *  los mismos renglones iniciales (mismas claves). */
    function aoReset(gen) {
        const g = typeof gen === 'string' && gen ? gen : aoNuevaClave();
        const antes = aoAplicandoRemoto;
        aoAplicandoRemoto = true;   // limpiar no se avisa campo por campo
        try {
            const form = document.getElementById('form-orden-aerocar');
            if (form) form.reset();
            const tbody = document.getElementById('ao-operaciones-body');
            if (tbody) {
                tbody.querySelectorAll('canvas[id]').forEach(c => { delete _sigImg[c.id]; delete _sigPads[c.id]; });
                tbody.innerHTML = '';
            }
            aoRowCount = 0;
            // Pre-populate 3 empty rows
            aoAddRow(`${g}-1`); aoAddRow(`${g}-2`); aoAddRow(`${g}-3`);
            const folioEl = document.getElementById('ao-folio');
            folioEl.value = aoFolioSugerido;
            folioEl.dataset.auto = '1';
            aoPintarFolioModo();
            document.getElementById('ao-fecha').value = todayISO();
            aoFillCoordinador();
            const fb = document.getElementById('ao-form-feedback');
            if (fb) fb.classList.add('d-none');
            ['ao-sig-aerolinea','ao-sig-coordinador'].forEach(id => clearSigPad(id));
            // Clear airport/airline info hints
            const airInfo = document.getElementById('ao-airport-info');
            if (airInfo) airInfo.innerHTML = '';
            const alInfo = document.getElementById('ao-airline-info');
            if (alInfo) alInfo.innerHTML = '';
            const hint = document.getElementById('ao-vuelo-hint');
            if (hint) hint.textContent = '';
            aoPintarAccesos();
        } finally {
            aoAplicandoRemoto = antes;
        }
        return g;
    }

    // El nombre del coordinador se escribe (la sesión puede ser una cuenta
    // compartida como "cobus"); la tableta recuerda el último que se usó.
    const AO_COORD_KEY = 'aifa.aerocares.coordinador';
    function guardarLocal(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* sin almacenamiento */ } }
    function leerLocal(k) { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } }

    function aoFillCoordinador() {
        const el = document.getElementById('ao-coordinador');
        if (el && !el.value) el.value = leerLocal(AO_COORD_KEY);
    }

    // ── Accesos rápidos ───────────────────────────────────────────────────
    // Debajo de cada campo, botones con lo que más se usa (boletas anteriores)
    // y lo último que se capturó en esta tableta: un toque y queda lleno.
    const AO_ACCESOS = [
        { id: 'ao-base',           campo: 'base',               max: 6, ancla: el => el },
        { id: 'ao-posicion',       campo: 'posicion',           max: 6, ancla: el => el.closest('.cb-wrap') || el },
        { id: 'ao-no-vuelo',       campo: 'no_vuelo',           max: 4, ancla: el => el },
        { id: 'ao-origen-destino', campo: 'origen_destino',     max: 4, ancla: el => el.parentElement },
        { id: 'ao-aerolinea',      campo: 'aerolinea',          max: 4, ancla: el => el.parentElement },
        { id: 'ao-matricula',      campo: 'matricula',          max: 3, ancla: el => el },
        { id: 'ao-coordinador',    campo: 'nombre_coordinador', max: 3, ancla: el => el },
    ];
    const AO_RECIENTES_KEY = 'aifa.aerocares.recientes';
    let aoHistorialAccesos = [];     // boletas recientes (sólo los campos de arriba)
    let aoAccesos = {};              // campo → [valores]

    function aoLeerRecientes() {
        try { return JSON.parse(leerLocal(AO_RECIENTES_KEY) || '{}') || {}; } catch (_) { return {}; }
    }

    function aoRecordarRecientes(p) {
        const rec = aoLeerRecientes();
        AO_ACCESOS.forEach(({ campo }) => {
            const v = String(p[campo] ?? '').trim();
            if (!v) return;
            rec[campo] = [v, ...(rec[campo] || []).filter(x => x !== v)].slice(0, 6);
        });
        guardarLocal(AO_RECIENTES_KEY, JSON.stringify(rec));
        aoHistorialAccesos.unshift(p);
        aoCalcularAccesos();
    }

    function aoCalcularAccesos() {
        const rec = aoLeerRecientes();
        aoAccesos = {};
        AO_ACCESOS.forEach(({ campo, max }) => {
            const cuenta = new Map();
            aoHistorialAccesos.forEach(r => {
                const v = String(r[campo] ?? '').trim();
                if (v) cuenta.set(v, (cuenta.get(v) || 0) + 1);
            });
            const frecuentes = [...cuenta.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
            aoAccesos[campo] = [...new Set([...(rec[campo] || []).slice(0, 2), ...frecuentes, ...(rec[campo] || [])])].slice(0, max);
        });
        aoPintarAccesos();
    }

    function aoPintarAccesos() {
        AO_ACCESOS.forEach(cfg => {
            const el = document.getElementById(cfg.id);
            if (!el) return;
            const valores = aoAccesos[cfg.campo] || [];
            let cont = document.querySelector(`.ao-accesos[data-para="${cfg.id}"]`);
            if (!valores.length) { cont?.remove(); return; }
            if (!cont) {
                cont = document.createElement('div');
                cont.className = 'ao-accesos';
                cont.dataset.para = cfg.id;
                cont.setAttribute('aria-label', 'Accesos rápidos');
                (cfg.ancla(el) || el).insertAdjacentElement('afterend', cont);
            }
            const actual = (el.value || '').trim();
            cont.innerHTML = valores.map(v =>
                `<button type="button" class="ao-chip${v === actual ? ' is-on' : ''}" data-v="${aoEsc(v)}" title="Usar ${aoEsc(v)}">${aoEsc(v)}</button>`).join('');
        });
    }

    /** Pone un valor en un campo del encabezado como si se hubiera capturado. */
    function aoPonerCampo(el, valor) {
        if (!el) return;
        aoAsegurarOpcion(el, valor);
        el.value = valor;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new CustomEvent('ao-refrescar'));
    }

    async function aoCargarAccesos() {
        try {
            const supabase = await window.ensureSupabaseClient();
            const { data, error } = await supabase.from(AO_TABLE)
                .select('base,posicion,no_vuelo,origen_destino,aerolinea,matricula,nombre_coordinador,tipo_vuelo')
                .order('folio', { ascending: false }).limit(400);
            if (!error && Array.isArray(data)) aoHistorialAccesos = data;
        } catch (e) {
            console.warn('[aerocares] accesos rápidos:', e);
        }
        aoCalcularAccesos();
    }

    /** Al capturar el vuelo, lo que siempre es igual (aerolínea, origen/destino,
     *  nacional/internacional) se toma de la última boleta de ese vuelo. */
    function aoAutollenarVuelo() {
        const vuelo = (document.getElementById('ao-no-vuelo')?.value || '').trim().toUpperCase();
        const hint = document.getElementById('ao-vuelo-hint');
        if (hint) hint.textContent = '';
        if (!vuelo) return;
        const previa = aoHistorialAccesos.find(r => String(r.no_vuelo || '').trim().toUpperCase() === vuelo);
        if (!previa) return;
        const llenos = [];
        [['ao-aerolinea', 'aerolinea', 'aerolínea'], ['ao-origen-destino', 'origen_destino', 'origen/destino']].forEach(([id, campo, txt]) => {
            const el = document.getElementById(id);
            if (el && !el.value.trim() && previa[campo]) { aoPonerCampo(el, previa[campo]); llenos.push(txt); }
        });
        if (llenos.length && previa.tipo_vuelo) {
            const radio = document.querySelector(`[name="ao-tipo-vuelo"][value="${previa.tipo_vuelo}"]`);
            if (radio && !radio.checked) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
        }
        if (hint && llenos.length) hint.textContent = `Se llenó ${llenos.join(' y ')} con la última boleta del vuelo ${vuelo}.`;
    }

    // ── Folio ─────────────────────────────────────────────────────────────
    // Consecutivo: con db/aerocares_folios.sql lo da la base de datos
    // (aerocares_folio_sugerido) y, al guardar sin folio escrito a mano, la
    // base asigna el siguiente, así dos tabletas nunca repiten número. Se
    // puede escribir uno a mano (p. ej. el de una boleta en papel).
    let aoFolioSugerido = '';
    let aoFolioServidor = false;   // la base asigna el folio al guardar

    function aoFolioManual() {
        const el = document.getElementById('ao-folio');
        return !!el && el.dataset.auto === '0';
    }

    function aoPintarFolioModo() {
        const el = document.getElementById('ao-folio');
        const modo = document.getElementById('ao-folio-modo');
        const btn = document.getElementById('ao-folio-auto');
        const manual = aoFolioManual();
        if (modo) {
            modo.classList.toggle('is-manual', manual);
            modo.innerHTML = manual
                ? '<i class="fas fa-pen me-1"></i>Escrito a mano'
                : '<i class="fas fa-arrow-up-1-9 me-1"></i>Consecutivo automático';
        }
        if (btn) btn.hidden = !manual || !aoFolioSugerido;
        if (el) el.title = manual ? 'Folio escrito a mano' : 'Folio consecutivo; tócalo para escribir otro';
    }

    /** Pone el folio que sigue (si no se escribió uno a mano). */
    async function aoLoadNextFolio() {
        const el = document.getElementById('ao-folio');
        if (!el) return;
        let sug = '';
        try {
            const supabase = await window.ensureSupabaseClient();
            try {
                const { data, error } = await supabase.rpc('aerocares_folio_sugerido');
                if (!error && data) sug = String(data);
            } catch (_) { /* falta db/aerocares_folios.sql */ }
            aoFolioServidor = !!sug;
            if (!sug) {
                const { data } = await supabase.from(AO_TABLE).select('folio').limit(5000);
                sug = siguienteFolioDe(data);
            }
        } catch (_) {
            aoFolioServidor = false;
        }
        aoFolioSugerido = sug;
        if (!aoFolioManual() || !el.value) {
            el.value = sug;
            el.dataset.auto = '1';
        }
        aoPintarFolioModo();
    }

    function aoFolioEscrito() {
        const el = document.getElementById('ao-folio');
        const limpio = el.value.toUpperCase().replace(/[^0-9A-Z-]/g, '').slice(0, 12);
        if (limpio !== el.value) el.value = limpio;
        el.dataset.auto = (!limpio || limpio === aoFolioSugerido) ? '1' : '0';
        aoPintarFolioModo();
    }

    async function aoSubmit(e) {
        e.preventDefault();
        const fecha = document.getElementById('ao-fecha').value;
        const noVuelo = document.getElementById('ao-no-vuelo').value.trim();
        if (!fecha || !noVuelo) {
            showFeedback('ao-form-feedback', 'warning', 'Completa los campos obligatorios: Fecha y No. de Vuelo.');
            return;
        }
        const faltaAerocar = aoValidarAerocares();
        if (faltaAerocar) {
            showFeedback('ao-form-feedback', 'warning', faltaAerocar);
            document.querySelector('#ao-operaciones-body select.is-invalid')?.focus();
            return;
        }
        const operaciones = aoCollectRows().filter(r => r.aerocar);
        if (operaciones.length === 0) {
            showFeedback('ao-form-feedback', 'warning', 'Selecciona al menos un aerocar.');
            return;
        }

        const folioEl = document.getElementById('ao-folio');
        const folioManual = aoFolioManual() ? folioEl.value.trim().toUpperCase() : '';
        if (aoFolioManual() && !/^[0-9A-Z-]{1,12}$/.test(folioManual)) {
            showFeedback('ao-form-feedback', 'warning', 'El folio sólo lleva números, letras o guion (máximo 12).');
            folioEl.focus();
            return;
        }

        setLoadingBtn('ao-btn-guardar', true);
        aoAvisar('guardando');
        let guardada = false;

        try {
            const supabase = await window.ensureSupabaseClient();
            const { data: { user } } = await supabase.auth.getUser();

            const payload = {
                // Automático: la base pone el siguiente (si ya tiene db/aerocares_folios.sql).
                folio:             folioManual || (aoFolioServidor ? null : (folioEl.value.trim() || null)),
                fecha:             fecha,
                h_programada:      document.getElementById('ao-h-programada').value || null,
                tipo_vuelo:        document.querySelector('[name="ao-tipo-vuelo"]:checked')?.value || 'nacional',
                tipo_operacion:    document.querySelector('[name="ao-tipo-op"]:checked')?.value || 'llegada',
                base:              document.getElementById('ao-base').value.trim() || null,
                posicion:          (document.getElementById('ao-posicion').value || '').replace(/^__.*/, '').trim() || null,
                no_vuelo:          noVuelo,
                origen_destino:    document.getElementById('ao-origen-destino').value.trim() || null,
                aerolinea:         document.getElementById('ao-aerolinea').value.trim() || null,
                matricula:         document.getElementById('ao-matricula').value.trim().toUpperCase() || null,
                h_solicitud:       document.getElementById('ao-h-solicitud').value || null,
                h_entrega:         document.getElementById('ao-h-entrega').value || null,
                operaciones:       operaciones,
                obs_aerolinea:     document.getElementById('ao-obs-aerolinea').value.trim() || null,
                obs_operador:      document.getElementById('ao-obs-operador').value.trim() || null,
                nombre_conformidad:document.getElementById('ao-nombre-conformidad').value.trim() || null,
                nombre_coordinador:document.getElementById('ao-coordinador').value.trim() || null,
                sig_aerolinea:     getSigData('ao-sig-aerolinea'),
                sig_coordinador:   getSigData('ao-sig-coordinador'),
                created_by:        user?.id || null,
            };

            const { data: aoInserted, error } = await supabase.from(AO_TABLE).insert([payload]).select('id, folio').single();
            if (error) {
                if (error.code === '23505') {
                    throw new Error(`el folio ${payload.folio} ya existe. Escribe otro o toca "Volver al automático".`);
                }
                throw error;
            }
            if (aoInserted?.folio) payload.folio = aoInserted.folio;

            // Generar PDF de la boleta y guardarlo en Storage. La orden ya quedó
            // guardada: si el PDF falla no se reporta como error (se duplicaría).
            try {
                const pdfBlob = await boletaCaptureFromHtml(buildAoBoleta(payload, _aifaLogoB64));
                if (pdfBlob && aoInserted?.id) {
                    const pdfPath = `aerocares/${payload.folio || aoInserted.id}.pdf`;
                    const pdfUrl  = await boletaUploadPdf(pdfBlob, pdfPath, supabase);
                    if (pdfUrl) {
                        await supabase.from(AO_TABLE).update({ pdf_url: pdfUrl }).eq('id', aoInserted.id);
                    }
                }
            } catch (pdfErr) {
                console.warn('PDF de la boleta no generado:', pdfErr);
            }

            if (payload.nombre_coordinador) guardarLocal(AO_COORD_KEY, payload.nombre_coordinador);
            aoRecordarRecientes(payload);
            guardada = true;
            const gen = aoReset();
            showFeedback('ao-form-feedback', 'success', `✅ Orden guardada correctamente (Folio ${payload.folio}).`);
            aoAvisar('guardada', { folio: payload.folio, gen });
            aoLoadNextFolio();

        } catch (err) {
            console.error('AO save error:', err);
            showFeedback('ao-form-feedback', 'danger', 'Error al guardar: ' + (err.message || err));
        } finally {
            setLoadingBtn('ao-btn-guardar', false);
            if (!guardada) aoAvisar('error-guardar');
        }
    }

    /** La otra tableta guardó la boleta: se deja en blanco con sus mismos renglones. */
    function aoRecibirGuardada(folio, gen) {
        aoBloquearGuardar(false);
        aoReset(gen);
        showFeedback('ao-form-feedback', 'success', `✅ La otra tableta guardó la orden${folio ? ` (Folio ${folio})` : ''}. Pueden seguir con la siguiente.`);
        aoLoadNextFolio();
        aoCargarAccesos();
    }

    function aoBloquearGuardar(si, texto) {
        const btn = document.getElementById('ao-btn-guardar');
        if (!btn) return;
        if (si) {
            if (!btn.dataset.htmlLibre) btn.dataset.htmlLibre = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = `<span class="spinner-border spinner-border-sm me-1"></span>${aoEsc(texto || 'Guardando en la otra tableta…')}`;
        } else if (btn.dataset.htmlLibre) {
            btn.disabled = false;
            btn.innerHTML = btn.dataset.htmlLibre;
            delete btn.dataset.htmlLibre;
        }
    }

    function aoFmtDateTime(iso) {
        if (!iso) return '—';
        try {
            const d = new Date(iso);
            const date = d.toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
            const time = d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
            return `${date} ${time}`;
        } catch (_) { return iso; }
    }

    let _aoSearchDebounce = null;
    async function aoSearch() {
        const desde  = document.getElementById('ao-hist-desde')?.value || '';
        const hasta  = document.getElementById('ao-hist-hasta')?.value || '';
        const filtro = (document.getElementById('ao-hist-filtro')?.value || '').trim().toUpperCase();
        const cont   = document.getElementById('ao-historial-container');
        if (!cont) return;

        cont.innerHTML = '<div class="text-center py-5 text-primary"><span class="spinner-border spinner-border-sm me-2"></span>Cargando boletas…</div>';

        try {
            const supabase = await window.ensureSupabaseClient();
            let q = supabase.from(AO_TABLE).select('*').order('created_at', { ascending: false }).limit(300);
            if (desde) q = q.gte('fecha', desde);
            if (hasta) q = q.lte('fecha', hasta);

            const { data, error } = await q;
            if (error) throw error;

            let rows = data || [];
            if (filtro) {
                rows = rows.filter(r =>
                    (r.no_vuelo || '').toUpperCase().includes(filtro) ||
                    (r.aerolinea || '').toUpperCase().includes(filtro) ||
                    (r.matricula || '').toUpperCase().includes(filtro) ||
                    (r.folio || '').toUpperCase().includes(filtro)
                );
            }

            window._aoHistData = rows;

            if (!rows.length) {
                cont.innerHTML = '<div class="alert alert-info text-center mt-2"><i class="fas fa-info-circle me-1"></i>No se encontraron órdenes con esos criterios.</div>';
                return;
            }

            const thStyle = 'padding:10px 10px;font-size:.72rem;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#fff;background:linear-gradient(135deg,#1a3a6b,#2462af);position:sticky;top:0;z-index:2;white-space:nowrap;border-bottom:2px solid #0d2657;';
            const tRows = rows.map((r, idx) => {
                const ops = r.operaciones || [];
                const totalPax = ops.reduce((s, o) => s + (o.no_pax || 0), 0);
                const rowBg = idx % 2 === 0 ? '#fff' : '#f5f8ff';
                const opBadge = r.tipo_operacion === 'salida'
                    ? '<span style="background:#fff3cd;color:#856404;border:1px solid #ffc107;border-radius:20px;padding:2px 10px;font-size:.7rem;font-weight:700">SALIDA</span>'
                    : '<span style="background:#cfe2ff;color:#05356a;border:1px solid #9ec5fe;border-radius:20px;padding:2px 10px;font-size:.7rem;font-weight:700">LLEGADA</span>';
                return `<tr style="background:${rowBg};transition:background .15s" onmouseover="this.style.background='#e8f0fe'" onmouseout="this.style.background='${rowBg}'">
                    <td style="padding:8px 10px;font-weight:700;color:#1456c8;white-space:nowrap">${r.folio || '—'}</td>
                    <td style="padding:8px 10px;white-space:nowrap;font-size:.8rem">${r.fecha || '—'}</td>
                    <td style="padding:8px 10px;white-space:nowrap;font-size:.78rem;color:#555">${aoFmtDateTime(r.created_at)}</td>
                    <td style="padding:8px 10px;font-weight:600">${r.no_vuelo || '—'}</td>
                    <td style="padding:8px 10px">${r.aerolinea || '—'}</td>
                    <td style="padding:8px 10px;font-family:monospace">${r.matricula || '—'}</td>
                    <td style="padding:8px 10px">${opBadge}</td>
                    <td style="padding:8px 10px">${r.posicion || '—'}</td>
                    <td style="padding:8px 10px;text-align:center;font-weight:700;color:#1456c8">${ops.length}</td>
                    <td style="padding:8px 10px;text-align:center;font-weight:700">${totalPax || '—'}</td>
                    <td style="padding:8px 10px;font-size:.8rem;color:#555">${r.nombre_coordinador || '—'}</td>
                    <td style="padding:8px 10px;text-align:right;white-space:nowrap">
                        <button class="btn btn-sm btn-outline-primary rounded-pill px-2 me-1" onclick="window.aoVerDetalle(${r.id})" title="Ver detalle"><i class="fas fa-eye"></i></button>
                        ${r.pdf_url
                            ? `<a href="${r.pdf_url}" target="_blank" class="btn btn-sm btn-outline-danger rounded-pill px-2" title="Ver PDF"><i class="fas fa-file-pdf"></i></a>`
                            : '<span class="text-muted" title="Sin PDF" style="font-size:.75rem"><i class="fas fa-file-pdf opacity-25"></i></span>'}
                    </td>
                </tr>`;
            }).join('');

            cont.innerHTML = `
                <div style="border-radius:10px;overflow:hidden;box-shadow:0 2px 12px rgba(26,58,107,.10);border:1px solid #d0daf0">
                    <div style="max-height:62vh;overflow-y:auto">
                        <table style="width:100%;border-collapse:collapse;font-size:.84rem">
                            <thead>
                                <tr>
                                    <th style="${thStyle}padding-left:14px">Folio</th>
                                    <th style="${thStyle}">Fecha</th>
                                    <th style="${thStyle}">Hora registro</th>
                                    <th style="${thStyle}">Vuelo</th>
                                    <th style="${thStyle}">Aerolínea</th>
                                    <th style="${thStyle}">Matrícula</th>
                                    <th style="${thStyle}">Operación</th>
                                    <th style="${thStyle}">Posición</th>
                                    <th style="${thStyle}text-align:center">Aerocares</th>
                                    <th style="${thStyle}text-align:center">Pax</th>
                                    <th style="${thStyle}">Coordinador</th>
                                    <th style="${thStyle}text-align:right;padding-right:14px">Acciones</th>
                                </tr>
                            </thead>
                            <tbody>${tRows}</tbody>
                        </table>
                    </div>
                    <div style="padding:8px 14px;background:#f0f4ff;border-top:1px solid #d0daf0;font-size:.75rem;color:#667;display:flex;align-items:center;gap:8px">
                        <i class="fas fa-list-ul" style="opacity:.5"></i><strong>${rows.length}</strong> registro(s)
                        <span style="margin-left:auto;font-size:.68rem"><i class="fas fa-file-pdf" style="color:#dc3545;margin-right:3px"></i>= PDF disponible</span>
                    </div>
                </div>`;

        } catch (err) {
            cont.innerHTML = `<div class="alert alert-danger">Error: ${err.message}</div>`;
        }
    }

    window.aoVerDetalle = function (id) {
        const rows = window._aoHistData || [];
        const r = rows.find(x => x.id === id);
        if (!r) return;
        const ops = (r.operaciones || []).map(o =>
            `<tr><td>${o.aerocar||'—'}</td><td>${o.h_sal_edif||'—'}</td><td>${o.h_abordaje||'—'}</td><td>${o.h_ter_serv||'—'}</td><td>${o.no_pax ?? '—'}</td><td>${o.operador||'—'}</td></tr>`
        ).join('');
        const html = `
            <dl class="row small mb-2">
                <dt class="col-sm-4">Folio</dt><dd class="col-sm-8">${r.folio||'—'}</dd>
                <dt class="col-sm-4">Fecha / H. Prog.</dt><dd class="col-sm-8">${r.fecha||''} ${r.h_programada||''}</dd>
                <dt class="col-sm-4">Vuelo</dt><dd class="col-sm-8">${r.no_vuelo||'—'} (${r.tipo_operacion||''})</dd>
                <dt class="col-sm-4">Aerolínea / Mat.</dt><dd class="col-sm-8">${r.aerolinea||'—'} / ${r.matricula||'—'}</dd>
                <dt class="col-sm-4">Origen/Destino</dt><dd class="col-sm-8">${r.origen_destino||'—'}</dd>
                <dt class="col-sm-4">Base / Posición</dt><dd class="col-sm-8">${r.base||'—'} / ${r.posicion||'—'}</dd>
                <dt class="col-sm-4">Tipo vuelo</dt><dd class="col-sm-8">${r.tipo_vuelo||'—'}</dd>
            </dl>
            <table class="table table-sm table-bordered" style="font-size:.78rem">
                <thead class="table-light"><tr><th>Aerocar</th><th>H. Sal. Edif.</th><th>H. Abordaje</th><th>H. Ter. Serv.</th><th>Pax</th><th>Operador</th></tr></thead>
                <tbody>${ops}</tbody>
            </table>
            <p class="small text-muted mb-1"><b>Obs. Aerolínea:</b> ${r.obs_aerolinea||'—'}</p>
            <p class="small text-muted mb-1"><b>Obs. Operador:</b> ${r.obs_operador||'—'}</p>
            <p class="small text-muted mb-0"><b>Coordinador:</b> ${r.nombre_coordinador||'—'} | <b>Conformidad:</b> ${r.nombre_conformidad||'—'} | <b>Firma Operador:</b> ${r.firma_operador||'—'}</p>
            <div class="mt-3 pt-2 border-top">
                ${r.pdf_url
                    ? `<a href="${r.pdf_url}" target="_blank" class="btn btn-danger btn-sm rounded-pill px-3"><i class="fas fa-file-pdf me-1"></i>Ver / Descargar Boleta PDF</a>`
                    : `<span class="small text-muted fst-italic"><i class="fas fa-file-pdf me-1 opacity-50"></i>Boleta PDF no disponible para este registro.</span>`}
            </div>`;

        // Reuse / create a simple modal
        let modal = document.getElementById('ao-detalle-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'ao-detalle-modal';
            modal.className = 'modal fade';
            modal.tabIndex = -1;
            modal.innerHTML = `
                <div class="modal-dialog modal-lg modal-dialog-scrollable">
                    <div class="modal-content">
                        <div class="modal-header py-2" style="background:linear-gradient(135deg,#1a3a6b,#2462af)">
                            <div class="d-flex align-items-center gap-2">
                                <img src="images/aifa-logo.png" alt="AIFA" style="height:30px;width:auto;filter:brightness(0) invert(1)">
                                <h6 class="modal-title fw-bold text-white mb-0"><i class="fas fa-bus me-2"></i>Orden de Servicio Aerocares</h6>
                            </div>
                            <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                        </div>
                        <div class="modal-body" id="ao-detalle-body"></div>
                    </div>
                </div>`;
            document.body.appendChild(modal);
        }
        document.getElementById('ao-detalle-body').innerHTML = html;
        new bootstrap.Modal(modal).show();
    };

    // ── Aerocar catalog for datalist autocomplete ────────────────

    function aoFillDatalistFromRows(data) {
        const datalist = document.getElementById('ao-aerocar-list');
        if (!datalist || !data || !data.length) return;

        const cols = Object.keys(data[0]);
        const sysCols = new Set(['id','created_at','updated_at','deleted_at']);

        // Score each column: prefer short text columns that look like identifiers
        const preferredCols = ['nombre','name','aerocar','identificador','unidad','numero','descripcion','clave','codigo'];
        const labelCol =
            preferredCols.find(c => cols.includes(c)) ||
            preferredCols.find(c => cols.map(x=>x.toLowerCase()).includes(c)) ||
            cols.find(c => !sysCols.has(c.toLowerCase())) ||
            cols[0];

        // Use exact match (preserving original case)
        const actualCol = cols.find(c => c === labelCol) ||
                          cols.find(c => c.toLowerCase() === labelCol.toLowerCase()) ||
                          cols[0];

        datalist.innerHTML = data
            .map(r => r[actualCol])
            .filter(v => v != null && String(v).trim() !== '')
            .map(v => `<option value="${String(v).replace(/"/g, '&quot;')}">`) 
            .join('');

        datalist.dataset.loaded = '1';
        console.log(`[aerocares] datalist filled: ${datalist.options.length} options from column "${actualCol}"`);

        // Combo de cada renglón: valor + estado (si el catálogo tiene columna de estado).
        const colEstado = cols.find(c => /estado|estatus|status/i.test(c));
        const vistos = new Set();
        aoCatalogo = data
            .map(r => ({ valor: String(r[actualCol] ?? '').trim(), estado: colEstado ? String(r[colEstado] ?? '').trim() : '' }))
            .filter(a => a.valor && !vistos.has(a.valor) && vistos.add(a.valor))
            .sort((a, b) => a.valor.localeCompare(b.valor, 'es', { numeric: true }));
        aoRepintarCombosAerocar();
    }

    async function aoLoadAerocarCatalog() {
        const datalist = document.getElementById('ao-aerocar-list');
        if (!datalist) return;
        if (datalist.dataset.loaded) return;

        // If aerocares.js already fetched the data, use it immediately
        if (window._aerocaresCatalogData?.length) {
            aoFillDatalistFromRows(window._aerocaresCatalogData);
            return;
        }

        // Otherwise listen for the event fired by aerocares.js
        document.addEventListener('aerocaresCatalogLoaded', e => {
            if (!document.getElementById('ao-aerocar-list')?.dataset.loaded) {
                aoFillDatalistFromRows(e.detail);
            }
        }, { once: true });

        // Also fetch directly (in case user never visits the Catálogo tab)
        try {
            const supabase = await window.ensureSupabaseClient();
            for (const tbl of ['Aerocares', 'aerocares']) {
                const res = await supabase.from(tbl).select('*').order('id', { ascending: true });
                if (!res.error && res.data?.length) {
                    window._aerocaresCatalogData = res.data;
                    aoFillDatalistFromRows(res.data);
                    return;
                }
                if (res.error) console.warn(`[aoLoadAerocarCatalog] table ${tbl}:`, res.error.message);
            }
            console.warn('[aoLoadAerocarCatalog] No data found in Aerocares table.');
            if (aoCatalogo === null) { aoCatalogo = []; aoRepintarCombosAerocar(); }
        } catch (e) {
            console.warn('[aoLoadAerocarCatalog] fetch error:', e);
            if (aoCatalogo === null) { aoCatalogo = []; aoRepintarCombosAerocar(); }
        }
    }

    // Expose for external refresh (e.g. after catalog edit)
    window.aoReloadAerocarCatalog = function () {
        const dl = document.getElementById('ao-aerocar-list');
        if (dl) { delete dl.dataset.loaded; dl.innerHTML = ''; }
        delete window._aerocaresCatalogData;
        aoLoadAerocarCatalog();
    };

    function aoInitEvents() {
        const form = document.getElementById('form-orden-aerocar');
        if (!form) return;

        form.addEventListener('submit', aoSubmit);

        document.getElementById('ao-btn-add-row')?.addEventListener('click', () => aoAddRow());

        // Al elegir el aerocar se quita la marca de "falta"; "Otro operador" se escribe.
        document.getElementById('ao-operaciones-body')?.addEventListener('change', e => {
            if (e.target.matches('select[name="ao-aerocar"]') && e.target.value) e.target.classList.remove('is-invalid');
            if (e.target.matches('select[name="ao-operador"]') && e.target.value === '__otro') {
                aoValorEscrito(e.target, 'Escribe el nombre del operador:', t => t.replace(/\s+/g, ' ').slice(0, 60));
            }
        });

        // Posición: combo con el catálogo; "Otra posición" usa lo que se escribió en el buscador.
        const posSel = document.getElementById('ao-posicion');
        if (posSel && posSel.tagName === 'SELECT') {
            aoMejorarCombo(posSel);
            posSel.addEventListener('change', () => {
                if (posSel.value !== '__otra') return;
                aoValorEscrito(posSel, 'Escribe la posición (p. ej. 115B):',
                    t => t.toUpperCase().replace(/[^0-9A-Z -]/g, '').slice(0, 20));
            });
        }

        document.getElementById('ao-operaciones-body')?.addEventListener('click', e => {
            const btn = e.target.closest('.ao-btn-del-row');
            if (!btn) return;
            const tr = btn.closest('tr[data-key]');
            if (tr) aoQuitarFila(tr.dataset.key);
        });

        // Accesos rápidos: un toque llena el campo.
        form.addEventListener('click', e => {
            const chip = e.target.closest('.ao-chip');
            if (!chip) return;
            const cont = chip.closest('.ao-accesos');
            aoPonerCampo(document.getElementById(cont?.dataset.para), chip.dataset.v);
        });
        document.getElementById('ao-no-vuelo')?.addEventListener('change', aoAutollenarVuelo);
        document.getElementById('ao-folio')?.addEventListener('input', aoFolioEscrito);
        document.getElementById('ao-folio')?.addEventListener('blur', e => {
            if (e.target.value.trim()) return;
            e.target.value = aoFolioSugerido;
            aoFolioEscrito();
            e.target.dispatchEvent(new Event('change', { bubbles: true }));
        });
        document.getElementById('ao-folio-auto')?.addEventListener('click', () => {
            const el = document.getElementById('ao-folio');
            el.value = aoFolioSugerido;
            aoFolioEscrito();
            el.dispatchEvent(new Event('change', { bubbles: true }));
        });

        // Todo cambio del formulario se avisa (lo usa el modo "dos tabletas").
        const avisarCampo = e => {
            const k = aoClaveDe(e.target);
            if (!k) return;
            const v = aoValorDe(e.target);
            if (typeof v === 'string' && v.startsWith('__')) return;
            aoAvisar('campo', { k, v });
            if (e.type === 'change') aoPintarAccesos();
        };
        form.addEventListener('input', avisarCampo);
        form.addEventListener('change', avisarCampo);

        document.getElementById('ao-btn-limpiar')?.addEventListener('click', () => {
            const gen = aoReset();
            aoAvisar('limpiar', { gen });
        });
        document.getElementById('ao-btn-buscar')?.addEventListener('click', aoSearch);
        document.getElementById('ao-btn-exportar-hist')?.addEventListener('click', () => {
            if (window._aoHistData) exportToCSV(window._aoHistData, `aerocares_${todayISO()}.csv`);
        });

        // Debounced auto-search on filter inputs
        const aoAutoSearch = () => {
            clearTimeout(_aoSearchDebounce);
            _aoSearchDebounce = setTimeout(aoSearch, 400);
        };
        document.getElementById('ao-hist-filtro')?.addEventListener('input', aoAutoSearch);
        document.getElementById('ao-hist-desde')?.addEventListener('change', aoSearch);
        document.getElementById('ao-hist-hasta')?.addEventListener('change', aoSearch);

        // Auto-load when historial tab is activated
        document.getElementById('aerocar-tab-historial')?.addEventListener('shown.bs.tab', aoSearch);

        // Init form state
        aoReset();
        aoLoadNextFolio();
        aoLoadAerocarCatalog();
        aoCargarOperadores();
        aoCargarAccesos();
        // Airport autocomplete for Origen/Destino
        if (window.initAirportSearchInput) window.initAirportSearchInput('ao-origen-destino');
        // Airline autocomplete for Aerolínea
        if (window.initAirlineSearchInput) window.initAirlineSearchInput('ao-aerolinea');
    }

    // ── La boleta como datos (para trabajar con dos tabletas) ────────────
    // Claves: "f:<id>" campo del encabezado, "r:<name>" opción (radio),
    // "s:<canvas>" firma del encabezado, "row:<clave>:<name>" campo de un
    // renglón y "row:<clave>:firma" la firma del operador de ese renglón.
    const AO_CAMPOS = ['ao-folio', 'ao-fecha', 'ao-h-programada', 'ao-base', 'ao-posicion', 'ao-no-vuelo', 'ao-origen-destino',
        'ao-aerolinea', 'ao-matricula', 'ao-h-solicitud', 'ao-h-entrega', 'ao-obs-aerolinea', 'ao-obs-operador',
        'ao-nombre-conformidad', 'ao-coordinador'];
    const AO_RADIOS = ['ao-tipo-vuelo', 'ao-tipo-op'];
    const AO_CAMPOS_FILA = ['ao-aerocar', 'ao-h-sal-edif', 'ao-h-abordaje', 'ao-h-ter-serv', 'ao-pax', 'ao-operador'];
    const AO_FIRMAS = ['ao-sig-aerolinea', 'ao-sig-coordinador'];

    function aoClaveDe(el) {
        if (!el || !el.closest) return null;
        const tr = el.closest('#ao-operaciones-body tr[data-key]');
        if (tr) return AO_CAMPOS_FILA.includes(el.name) ? `row:${tr.dataset.key}:${el.name}` : null;
        if (el.type === 'radio') return AO_RADIOS.includes(el.name) ? `r:${el.name}` : null;
        return AO_CAMPOS.includes(el.id) ? `f:${el.id}` : null;
    }

    function aoValorDe(el) {
        if (el.type === 'radio') return document.querySelector(`[name="${el.name}"]:checked`)?.value || '';
        return el.value ?? '';
    }

    function aoEstado() {
        const campos = {}, firmas = {};
        AO_CAMPOS.forEach(id => {
            const el = document.getElementById(id);
            if (el) campos[`f:${id}`] = el.value.startsWith('__') ? '' : el.value;
        });
        AO_RADIOS.forEach(n => { campos[`r:${n}`] = document.querySelector(`[name="${n}"]:checked`)?.value || ''; });
        AO_FIRMAS.forEach(id => { firmas[`s:${id}`] = getSigData(id) || ''; });
        const filas = [];
        document.querySelectorAll('#ao-operaciones-body tr[data-key]').forEach(tr => {
            const key = tr.dataset.key;
            filas.push(key);
            AO_CAMPOS_FILA.forEach(n => {
                const el = tr.querySelector(`[name="${n}"]`);
                if (el) campos[`row:${key}:${n}`] = el.value.startsWith('__') ? '' : el.value;
            });
            const c = tr.querySelector('canvas[id]');
            if (c) firmas[`row:${key}:firma`] = getSigData(c.id) || '';
        });
        return { campos, firmas, filas };
    }

    function aoResaltar(el) {
        const blanco = el?.closest('.sig-caja') || el?.closest('.cb-wrap')?.querySelector('.cb-btn') || el;
        if (!blanco?.classList) return;
        blanco.classList.remove('ao-remoto');
        void blanco.offsetWidth;
        blanco.classList.add('ao-remoto');
        setTimeout(() => blanco.classList.remove('ao-remoto'), 1600);
    }

    /** Aplica un valor que llegó de la otra tableta. */
    function aoAplicar(k, v, opc) {
        const resaltar = !opc || opc.resaltar !== false;
        const val = v == null ? '' : String(v);
        aoAplicandoRemoto = true;
        try {
            let el = null;
            if (k.startsWith('f:')) {
                el = document.getElementById(k.slice(2));
                if (!el || !AO_CAMPOS.includes(el.id)) return;
                aoAsegurarOpcion(el, val);
                if (el.value === val) return;
                el.value = val;
                el.dispatchEvent(new CustomEvent('ao-refrescar'));
                if (el.id === 'ao-folio') {
                    el.dataset.auto = (!val || val === aoFolioSugerido) ? '1' : '0';
                    aoPintarFolioModo();
                }
            } else if (k.startsWith('r:')) {
                if (!AO_RADIOS.includes(k.slice(2)) || !/^[a-z_]+$/.test(val)) return;
                el = document.querySelector(`[name="${k.slice(2)}"][value="${val}"]`);
                if (!el || el.checked) return;
                el.checked = true;
            } else if (k.startsWith('s:')) {
                const id = k.slice(2);
                if (!AO_FIRMAS.includes(id) || (getSigData(id) || '') === val) return;
                setSigData(id, val || null);
                el = document.getElementById(id);
            } else if (k.startsWith('row:')) {
                const [, key, n] = k.match(/^row:([^:]+):(.+)$/) || [];
                if (!key) return;
                const tr = aoFila(key) || aoAddRow(key);
                if (!tr) return;
                if (n === 'firma') {
                    el = tr.querySelector('canvas[id]');
                    if (!el || (getSigData(el.id) || '') === val) return;
                    setSigData(el.id, val || null);
                } else {
                    if (!AO_CAMPOS_FILA.includes(n)) return;
                    el = tr.querySelector(`[name="${n}"]`);
                    if (!el || el.value === val) return;
                    aoAsegurarOpcion(el, val);
                    el.value = val;
                    if (val) el.classList.remove('is-invalid');
                }
            } else return;
            if (resaltar) aoResaltar(el);
        } finally {
            aoAplicandoRemoto = false;
        }
    }

    /** Reemplaza la boleta completa por la que manda la otra tableta. */
    function aoReemplazar(estado) {
        if (!estado) return;
        aoAplicandoRemoto = true;
        try {
            const quedan = new Set(estado.filas || []);
            document.querySelectorAll('#ao-operaciones-body tr[data-key]').forEach(tr => {
                if (!quedan.has(tr.dataset.key)) aoQuitarFila(tr.dataset.key);
            });
            (estado.filas || []).forEach(key => aoAddRow(key));
            // Mismo orden que en la otra tableta.
            const tbody = document.getElementById('ao-operaciones-body');
            (estado.filas || []).forEach(key => { const tr = aoFila(key); if (tr) tbody.appendChild(tr); });
        } finally {
            aoAplicandoRemoto = false;
        }
        Object.entries(estado.campos || {}).forEach(([k, v]) => aoAplicar(k, v, { resaltar: false }));
        Object.entries(estado.firmas || {}).forEach(([k, v]) => aoAplicar(k, v, { resaltar: false }));
        aoPintarAccesos();
    }

    function aoTieneDatos() {
        const { campos, firmas } = aoEstado();
        const ignorar = new Set(['f:ao-folio', 'f:ao-fecha', 'f:ao-coordinador', 'r:ao-tipo-vuelo', 'r:ao-tipo-op']);
        return Object.entries(campos).some(([k, v]) => !ignorar.has(k) && String(v || '').trim() !== '')
            || Object.values(firmas).some(Boolean);
    }

    window.aoBoleta = {
        estado: aoEstado,
        aplicar: (k, v) => aoAplicar(k, v),
        reemplazar: aoReemplazar,
        agregarFila: key => { aoAplicandoRemoto = true; try { aoAddRow(key); } finally { aoAplicandoRemoto = false; } },
        quitarFila: key => { aoAplicandoRemoto = true; try { aoQuitarFila(key); } finally { aoAplicandoRemoto = false; } },
        limpiar: gen => aoReset(gen),
        recibirGuardada: aoRecibirGuardada,
        bloquearGuardar: aoBloquearGuardar,
        tieneDatos: aoTieneDatos,
        resumen: () => ({
            vuelo: (document.getElementById('ao-no-vuelo')?.value || '').trim().toUpperCase(),
            aerolinea: (document.getElementById('ao-aerolinea')?.value || '').trim().toUpperCase(),
            coordinador: (document.getElementById('ao-coordinador')?.value || '').trim(),
        }),
        alCambiar(fn) { aoOyentes.add(fn); return () => aoOyentes.delete(fn); },
    };

    // ════════════════════════════════════════════════════════════
    //  AEROPASILLOS
    // ════════════════════════════════════════════════════════════

    const AP_TABLE = 'registros_servicio_aeropasillos';

    function apAutoTiempos() {
        // Auto-calc GPU tiempo total
        const gpuDiff = diffMinutes(
            document.getElementById('ap-gpu-inicio')?.value,
            document.getElementById('ap-gpu-termino')?.value
        );
        const gpuTotal = document.getElementById('ap-gpu-total');
        if (gpuTotal && gpuDiff !== null) gpuTotal.value = formatMinutes(gpuDiff);

        // Auto-calc PCA tiempo total
        const pcaDiff = diffMinutes(
            document.getElementById('ap-pca-inicio')?.value,
            document.getElementById('ap-pca-termino')?.value
        );
        const pcaTotal = document.getElementById('ap-pca-total');
        if (pcaTotal && pcaDiff !== null) pcaTotal.value = formatMinutes(pcaDiff);

        // Auto-calc SALIDA tiempo total (desacople → salida, or acople → salida)
        const salDiff = diffMinutes(
            document.getElementById('ap-lleg-h-acople')?.value,
            document.getElementById('ap-sal-h-salida')?.value
        );
        const salTotal = document.getElementById('ap-sal-tiempo-total');
        if (salTotal && salDiff !== null && !salTotal.dataset.manualOverride) salTotal.value = formatMinutes(salDiff);
    }

    const AP_COORD_KEY = 'aifa.aeropasillos.coordinador';
    function apFillCoordinador() {
        const el = document.getElementById('ap-coordinador');
        if (el && !el.value) el.value = leerLocal(AP_COORD_KEY);
    }

    async function apLoadNextFolio() {
        try {
            const supabase = await window.ensureSupabaseClient();
            const { data } = await supabase.from(AP_TABLE).select('folio').limit(5000);
            document.getElementById('ap-folio').value = siguienteFolioDe(data);
        } catch (_) {
            document.getElementById('ap-folio').value = 'AUTO';
        }
    }

    function apReset() {
        const form = document.getElementById('form-registro-aeropasillo');
        if (form) form.reset();
        document.getElementById('ap-fecha').value = todayISO();
        document.getElementById('ap-folio').value = '';
        const gpuEl = document.getElementById('ap-gpu-total');
        const pcaEl = document.getElementById('ap-pca-total');
        const salEl = document.getElementById('ap-sal-tiempo-total');
        if (gpuEl) gpuEl.value = '';
        if (pcaEl) pcaEl.value = '';
        if (salEl) { salEl.value = ''; delete salEl.dataset.manualOverride; }
        apFillCoordinador();
        const llegProgEl = document.getElementById('ap-lleg-programada');
        const salProgEl  = document.getElementById('ap-sal-programada');
        if (llegProgEl) llegProgEl.value = '';
        if (salProgEl)  salProgEl.value  = '';
        const fb = document.getElementById('ap-form-feedback');
        if (fb) fb.classList.add('d-none');
        ['ap-sig-aerolinea','ap-sig-operador','ap-sig-coordinador'].forEach(clearSigPad);
    }

    async function apSubmit(e) {
        e.preventDefault();
        const fecha    = document.getElementById('ap-fecha').value;
        const posicion = document.getElementById('ap-posicion').value.trim();
        if (!fecha || !posicion) {
            showFeedback('ap-form-feedback', 'warning', 'Completa los campos obligatorios: Fecha y Posición.');
            return;
        }

        setLoadingBtn('ap-btn-guardar', true);

        try {
            const supabase = await window.ensureSupabaseClient();
            const { data: { user } } = await supabase.auth.getUser();

            const payload = {
                folio:                    document.getElementById('ap-folio').value || null,
                fecha:                    fecha,
                tipo_vuelo:               document.querySelector('[name="ap-tipo-vuelo"]:checked')?.value || 'nacional',
                posicion:                 posicion,
                aeropasillo_numero:       document.getElementById('ap-numero').value.trim() || null,
                aeropasillo_dedo:         document.getElementById('ap-dedo').value || null,
                matricula:                document.getElementById('ap-matricula').value.trim().toUpperCase() || null,
                linea_aerea:              document.getElementById('ap-linea-aerea').value.trim() || null,
                aeronave:                 document.getElementById('ap-aeronave').value.trim() || null,
                empleado_acople:          document.getElementById('ap-empleado-acople').value.trim() || null,
                lleg_programada:          document.getElementById('ap-lleg-programada')?.value || null,
                lleg_no_vuelo:            document.getElementById('ap-lleg-vuelo').value.trim() || null,
                lleg_origen:              document.getElementById('ap-lleg-origen').value.trim().toUpperCase() || null,
                lleg_h_calzos:            document.getElementById('ap-lleg-h-calzos').value || null,
                lleg_auth_acople:         document.getElementById('ap-lleg-auth-acople').value || null,
                lleg_h_acople:            document.getElementById('ap-lleg-h-acople').value || null,
                lleg_no_pax:              document.getElementById('ap-lleg-pax').value.trim() || null,
                lleg_empleado_desacople:  document.getElementById('ap-lleg-empleado-desacople').value.trim() || null,
                sal_programada:           document.getElementById('ap-sal-programada')?.value || null,
                sal_no_vuelo:             document.getElementById('ap-sal-vuelo').value.trim() || null,
                sal_destino:              document.getElementById('ap-sal-destino').value.trim().toUpperCase() || null,
                sal_no_pax:               document.getElementById('ap-sal-pax').value.trim() || null,
                sal_cierre_puerta:        document.getElementById('ap-sal-cierre-puerta').value || null,
                sal_h_desacople:          document.getElementById('ap-sal-h-desacople').value || null,
                sal_h_salida:             document.getElementById('ap-sal-h-salida').value || null,
                sal_tiempo_total:         document.getElementById('ap-sal-tiempo-total').value.trim() || null,
                gpu_h_inicio:             document.getElementById('ap-gpu-inicio').value || null,
                gpu_h_termino:            document.getElementById('ap-gpu-termino').value || null,
                gpu_tiempo_total:         document.getElementById('ap-gpu-total').value.trim() || null,
                gpu_encargado:            document.getElementById('ap-gpu-encargado').value.trim() || null,
                pca_h_inicio:             document.getElementById('ap-pca-inicio').value || null,
                pca_h_termino:            document.getElementById('ap-pca-termino').value || null,
                pca_tiempo_total:         document.getElementById('ap-pca-total').value.trim() || null,
                pca_encargado:            document.getElementById('ap-pca-encargado').value.trim() || null,
                obs_aerolinea_nombre:     document.getElementById('ap-obs-aerolinea-nombre').value.trim() || null,
                obs_operador_nombre:      document.getElementById('ap-obs-operador-nombre').value.trim() || null,
                observaciones:            document.getElementById('ap-observaciones').value.trim() || null,
                nombre_coordinador:       document.getElementById('ap-coordinador').value.trim() || null,
                sig_aerolinea:            getSigData('ap-sig-aerolinea'),
                sig_operador:             getSigData('ap-sig-operador'),
                sig_coordinador:          getSigData('ap-sig-coordinador'),
                created_by:               user?.id || null,
            };

            const { data: apInserted, error } = await supabase.from(AP_TABLE).insert([payload]).select('id').single();
            if (error) throw error;

            // Generar PDF de la boleta y guardarlo en Storage. La orden ya quedó
            // guardada: si el PDF falla no se reporta como error (se duplicaría).
            try {
                const pdfBlob = await boletaCaptureFromHtml(buildApBoleta(payload, _aifaLogoB64));
                if (pdfBlob && apInserted?.id) {
                    const pdfPath = `aeropasillos/${payload.folio || apInserted.id}.pdf`;
                    const pdfUrl  = await boletaUploadPdf(pdfBlob, pdfPath, supabase);
                    if (pdfUrl) {
                        await supabase.from(AP_TABLE).update({ pdf_url: pdfUrl }).eq('id', apInserted.id);
                    }
                }
            } catch (pdfErr) {
                console.warn('PDF de la boleta no generado:', pdfErr);
            }

            if (payload.nombre_coordinador) guardarLocal(AP_COORD_KEY, payload.nombre_coordinador);
            apReset();
            showFeedback('ap-form-feedback', 'success', `✅ Registro guardado correctamente (Folio ${payload.folio}).`);
            apLoadNextFolio();

        } catch (err) {
            console.error('AP save error:', err);
            showFeedback('ap-form-feedback', 'danger', 'Error al guardar: ' + (err.message || err));
        } finally {
            setLoadingBtn('ap-btn-guardar', false);
        }
    }

    async function apSearch() {
        const desde  = document.getElementById('ap-hist-desde').value;
        const hasta  = document.getElementById('ap-hist-hasta').value;
        const filtro = document.getElementById('ap-hist-filtro').value.trim().toUpperCase();
        const cont   = document.getElementById('ap-historial-container');
        if (!cont) return;

        cont.innerHTML = '<div class="text-center py-4"><span class="spinner-border spinner-border-sm text-success"></span> Buscando…</div>';

        try {
            const supabase = await window.ensureSupabaseClient();
            let q = supabase.from(AP_TABLE).select('*').order('fecha', { ascending: false }).order('created_at', { ascending: false }).limit(200);
            if (desde) q = q.gte('fecha', desde);
            if (hasta) q = q.lte('fecha', hasta);

            const { data, error } = await q;
            if (error) throw error;

            let rows = data || [];
            if (filtro) {
                rows = rows.filter(r =>
                    (r.posicion || '').toUpperCase().includes(filtro) ||
                    (r.lleg_no_vuelo || '').toUpperCase().includes(filtro) ||
                    (r.sal_no_vuelo || '').toUpperCase().includes(filtro) ||
                    (r.matricula || '').toUpperCase().includes(filtro) ||
                    (r.linea_aerea || '').toUpperCase().includes(filtro) ||
                    (r.folio || '').toUpperCase().includes(filtro)
                );
            }

            window._apHistData = rows;

            if (!rows.length) {
                cont.innerHTML = '<div class="alert alert-info text-center">No se encontraron registros con esos criterios.</div>';
                return;
            }

            const tRows = rows.map(r => {
                const pdfBtn = r.pdf_url
                    ? `<a href="${r.pdf_url}" target="_blank" class="btn btn-sm btn-outline-danger rounded-pill px-2" title="Ver PDF boleta"><i class="fas fa-file-pdf"></i></a>`
                    : `<span class="text-muted" title="Sin PDF"><i class="fas fa-file-pdf opacity-25" style="font-size:.75rem"></i></span>`;
                return `<tr>
                <td class="fw-bold text-success">${r.folio || '—'}</td>
                <td class="text-muted">${r.fecha || ''}</td>
                <td>${r.posicion || '—'}</td>
                <td class="fw-semibold">${r.aeropasillo_numero || '—'}${r.aeropasillo_dedo ? '-' + r.aeropasillo_dedo : ''}</td>
                <td>${r.linea_aerea || '—'}</td>
                <td class="font-monospace">${r.matricula || '—'}</td>
                <td>${r.lleg_no_vuelo || '—'}</td>
                <td>${r.sal_no_vuelo || '—'}</td>
                <td class="fw-semibold">${r.sal_tiempo_total || '—'}</td>
                <td class="text-muted small">${r.nombre_coordinador || '—'}</td>
                <td class="text-end pe-1" style="white-space:nowrap">
                    <button class="btn btn-sm btn-outline-success rounded-pill px-2 me-1" onclick="window.apVerDetalle(${r.id})" title="Ver detalle"><i class="fas fa-eye"></i></button>
                    ${pdfBtn}
                </td>
            </tr>`;
            }).join('');

            cont.innerHTML = `
                <div class="table-responsive" style="max-height:60vh;overflow-y:auto">
                    <table class="table table-hover table-sm align-middle mb-0" style="font-size:.82rem">
                        <thead class="sticky-top" style="z-index:1;background:linear-gradient(135deg,#14452f,#1d6b47)">
                            <tr style="font-size:.7rem;color:rgba(255,255,255,.85)">
                                <th class="fw-semibold py-2 ps-2">Folio</th><th>Fecha</th><th>Posición</th><th>Pasillo</th>
                                <th>Aerolínea</th><th>Matrícula</th>
                                <th>Vuelo Lleg.</th><th>Vuelo Sal.</th>
                                <th>T. Total</th><th>Coordinador</th><th class="text-end pe-2">Acciones</th>
                            </tr>
                        </thead>
                        <tbody>${tRows}</tbody>
                    </table>
                    <div class="px-3 py-2 border-top small text-muted d-flex align-items-center gap-2">
                        <i class="fas fa-list-ul opacity-50"></i>${rows.length} registro(s)
                        <span class="ms-auto" style="font-size:.65rem"><i class="fas fa-file-pdf text-danger me-1"></i>= PDF disponible</span>
                    </div>
                </div>`;

        } catch (err) {
            cont.innerHTML = `<div class="alert alert-danger">Error: ${err.message}</div>`;
        }
    }

    window.apVerDetalle = function (id) {
        const rows = window._apHistData || [];
        const r = rows.find(x => x.id === id);
        if (!r) return;
        const html = `
            <div class="row small g-2">
                <div class="col-6">
                    <b>Folio:</b> ${r.folio||'—'}<br>
                    <b>Fecha:</b> ${r.fecha||'—'}<br>
                    <b>Tipo vuelo:</b> ${r.tipo_vuelo||'—'}<br>
                    <b>Posición:</b> ${r.posicion||'—'} | Pasillo: ${r.aeropasillo_numero||'—'}${r.aeropasillo_dedo||''}<br>
                    <b>Aerolínea:</b> ${r.linea_aerea||'—'} | <b>Aeronave:</b> ${r.aeronave||'—'}<br>
                    <b>Matrícula:</b> ${r.matricula||'—'}<br>
                    <b>Empleado Acople:</b> ${r.empleado_acople||'—'}
                </div>
                <div class="col-6">
                    <b>LLEGADA</b><br>
                    Vuelo: ${r.lleg_no_vuelo||'—'} | Origen: ${r.lleg_origen||'—'}<br>
                    Calzos: ${r.lleg_h_calzos||'—'} | Auth: ${r.lleg_auth_acople||'—'} | Acople: ${r.lleg_h_acople||'—'}<br>
                    Pax: ${r.lleg_no_pax||'—'} | Desacople: ${r.lleg_empleado_desacople||'—'}<br><br>
                    <b>SALIDA</b><br>
                    Vuelo: ${r.sal_no_vuelo||'—'} | Destino: ${r.sal_destino||'—'}<br>
                    Pax: ${r.sal_no_pax||'—'} | C. Puerta: ${r.sal_cierre_puerta||'—'}<br>
                    H. Desacople: ${r.sal_h_desacople||'—'} | H. Salida: ${r.sal_h_salida||'—'}<br>
                    Tiempo total: <b>${r.sal_tiempo_total||'—'}</b>
                </div>
                <div class="col-12 mt-2">
                    <b>GPU:</b> ${r.gpu_h_inicio||'—'} – ${r.gpu_h_termino||'—'} (${r.gpu_tiempo_total||'—'}) | ${r.gpu_encargado||'—'}<br>
                    <b>PCA:</b> ${r.pca_h_inicio||'—'} – ${r.pca_h_termino||'—'} (${r.pca_tiempo_total||'—'}) | ${r.pca_encargado||'—'}<br>
                    <b>Obs. Aerolínea:</b> ${r.obs_aerolinea_nombre||'—'} &nbsp;|&nbsp; <b>Obs. Operador:</b> ${r.obs_operador_nombre||'—'}<br>
                    <b>Observaciones:</b> ${r.observaciones||'—'}<br>
                    <b>Coordinador:</b> ${r.nombre_coordinador||'—'}
                </div>
                <div class="col-12 mt-2 pt-2 border-top">
                    ${r.pdf_url
                        ? `<a href="${r.pdf_url}" target="_blank" class="btn btn-danger btn-sm rounded-pill px-3"><i class="fas fa-file-pdf me-1"></i>Ver / Descargar Boleta PDF</a>`
                        : `<span class="small text-muted fst-italic"><i class="fas fa-file-pdf me-1 opacity-50"></i>Boleta PDF no disponible para este registro.</span>`}
                </div>
            </div>`;

        let modal = document.getElementById('ap-detalle-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'ap-detalle-modal';
            modal.className = 'modal fade';
            modal.tabIndex = -1;
            modal.innerHTML = `
                <div class="modal-dialog modal-lg modal-dialog-scrollable">
                    <div class="modal-content">
                        <div class="modal-header py-2" style="background:linear-gradient(135deg,#14452f,#1d6b47)">
                            <div class="d-flex align-items-center gap-2">
                                <img src="images/aifa-logo.png" alt="AIFA" style="height:30px;width:auto;filter:brightness(0) invert(1)">
                                <h6 class="modal-title fw-bold text-white mb-0"><i class="fas fa-tunnel me-2"></i>Registro de Servicio Aeropasillo</h6>
                            </div>
                            <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                        </div>
                        <div class="modal-body" id="ap-detalle-body"></div>
                    </div>
                </div>`;
            document.body.appendChild(modal);
        }
        document.getElementById('ap-detalle-body').innerHTML = html;
        new bootstrap.Modal(modal).show();
    };

    function apInitEvents() {
        const form = document.getElementById('form-registro-aeropasillo');
        if (!form) return;

        form.addEventListener('submit', apSubmit);
        document.getElementById('ap-btn-limpiar')?.addEventListener('click', apReset);
        document.getElementById('ap-btn-buscar')?.addEventListener('click', apSearch);
        document.getElementById('ap-btn-exportar-hist')?.addEventListener('click', () => {
            if (window._apHistData) exportToCSV(window._apHistData, `aeropasillos_${todayISO()}.csv`);
        });

        // Auto-calc tiempos when time inputs change
        ['ap-gpu-inicio', 'ap-gpu-termino', 'ap-pca-inicio', 'ap-pca-termino',
         'ap-lleg-h-acople', 'ap-sal-h-salida'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', apAutoTiempos);
        });

        // Allow manual override of sal-tiempo-total
        document.getElementById('ap-sal-tiempo-total')?.addEventListener('input', function () {
            this.dataset.manualOverride = '1';
        });

        apReset();
        apLoadNextFolio();
    }

    // ── Bootstrap tab listeners ─────────────────────────────

    function bindTabListeners() {
        // Aerocares tab activated
        const tabAerocares = document.querySelector('[data-bs-target="#pane-mech-aerocares"]');
        const tabAeropasillos = document.querySelector('[data-bs-target="#pane-mech-aeropasillos"]');

        if (tabAerocares) {
            tabAerocares.addEventListener('shown.bs.tab', () => {
                if (!document.getElementById('ao-fecha').value) aoReset();
            });
        }

        if (tabAeropasillos) {
            tabAeropasillos.addEventListener('shown.bs.tab', () => {
                if (!document.getElementById('ap-fecha').value) apReset();
            });
        }
    }

    // ── Global time field setup (24h, auto-colon, AHORA button) ──────────

    function setupGlobalTimeHandling() {
        // Auto-colon as user types: 1800 → 18:00
        document.addEventListener('input', function (e) {
            if (!e.target.classList.contains('time-24h')) return;
            let digits = e.target.value.replace(/\D/g, '');
            if (digits.length > 4) digits = digits.slice(0, 4);
            e.target.value = digits.length >= 3 ? digits.slice(0, 2) + ':' + digits.slice(2) : digits;
        }, false);

        // Pad to HH:MM on blur (8:5 → 08:05) then fire change for auto-calc
        document.addEventListener('blur', function (e) {
            if (!e.target.classList.contains('time-24h')) return;
            const m = e.target.value.match(/^(\d{1,2}):?(\d{0,2})$/);
            if (!m) return;
            const h = parseInt(m[1] || 0), min = parseInt(m[2] || 0);
            if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
                e.target.value = String(h).padStart(2, '0') + ':' + String(min).padStart(2, '0');
                e.target.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }, true); // capture phase (blur doesn't bubble)

        // AHORA button: fills the adjacent time-24h input with current HH:MM
        document.addEventListener('click', function (e) {
            const btn = e.target.closest('.btn-now');
            if (!btn) return;
            const now = new Date();
            const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
            const targetId = btn.dataset.target;
            const inp = targetId
                ? document.getElementById(targetId)
                : btn.closest('.input-group')?.querySelector('input.time-24h');
            if (!inp) return;
            inp.value = hhmm;
            inp.dispatchEvent(new Event('change', { bubbles: true }));
        }, false);
    }

    // ── PDF boleta ─────────────────────────────────────────────────────────

    // Logo AIFA en base64 (se carga al init para evitar cors en html2canvas)
    let _aifaLogoB64 = '';
    async function _loadAifaLogo() {
        try {
            const res  = await fetch('images/aifa-logo.png');
            const blob = await res.blob();
            return await new Promise(ok => {
                const r = new FileReader();
                r.onload = () => ok(r.result);
                r.readAsDataURL(blob);
            });
        } catch { return ''; }
    }

    // Genera el HTML de la boleta Aerocares lista para imprimir
    function buildAoBoleta(p, logo) {
        const ops = (p.operaciones || []).map((r, i) => `
            <tr style="background:${i%2?'#f7f9ff':'#fff'}">
              <td style="padding:10px 10px;border-bottom:1px solid #e8eef8;border-right:1px solid #e8eef8;font-size:15px;font-weight:700">${r.aerocar||'—'}</td>
              <td style="padding:10px 10px;border-bottom:1px solid #e8eef8;border-right:1px solid #e8eef8;font-size:15px">${r.h_sal_edif||'—'}</td>
              <td style="padding:10px 10px;border-bottom:1px solid #e8eef8;border-right:1px solid #e8eef8;font-size:15px">${r.h_abordaje||'—'}</td>
              <td style="padding:10px 10px;border-bottom:1px solid #e8eef8;border-right:1px solid #e8eef8;font-size:15px">${r.h_ter_serv||'—'}</td>
              <td style="padding:10px 10px;border-bottom:1px solid #e8eef8;border-right:1px solid #e8eef8;font-size:15px;text-align:center;font-weight:700">${r.no_pax??'—'}</td>
              <td style="padding:10px 10px;border-bottom:1px solid #e8eef8;border-right:1px solid #e8eef8;font-size:15px">${r.operador||'—'}</td>
              <td style="padding:6px 8px;border-bottom:1px solid #e8eef8;text-align:center;vertical-align:middle">
                ${r.firma ? `<img src="${r.firma}" style="max-width:120px;max-height:52px;object-fit:contain;display:block;margin:0 auto">` : '<div style="height:44px;width:80%;border-bottom:1px solid #ccc;margin:0 auto"></div>'}
              </td>
            </tr>`).join('');

        const sigRight = (src, nombre, label) =>
            `<div style="display:flex;flex-direction:column;padding:10px 14px;min-height:90px">
              <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px;margin-bottom:6px">${label}</div>
              <div style="font-size:10px;font-weight:600;color:#222;margin-bottom:6px">${nombre||''}</div>
              ${src
                ? `<img src="${src}" style="max-height:60px;max-width:100%;object-fit:contain;display:block;">`
                : `<div style="flex:1;border-bottom:1.5px solid #bbb;min-height:50px"></div>`}
              <div style="font-size:6.5px;text-align:center;color:#bbb;letter-spacing:.5px;text-transform:uppercase;margin-top:3px">Firma</div>
            </div>`;

        const opColor = p.tipo_operacion === 'llegada' ? '#1456c8' : '#d46000';
        return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:10px;color:#111;width:978px;height:750px;background:#fff;display:flex;flex-direction:column;border:1px solid #c8cfe0;overflow:hidden">

  <!-- ① HEADER -->
  <div style="flex-shrink:0;display:flex;align-items:center;gap:14px;padding:14px 18px;background:linear-gradient(135deg,#1a3a6b,#2462af);color:#fff">
    ${logo ? `<img src="${logo}" style="height:48px;width:auto;filter:brightness(0) invert(1)">` : '<div style="width:48px"></div>'}
    <div style="flex:1;text-align:center">
      <div style="font-size:9px;letter-spacing:1.8px;opacity:.85;text-transform:uppercase">Aeropuerto Internacional Felipe Ángeles</div>
      <div style="font-size:18px;font-weight:900;letter-spacing:1.6px;text-transform:uppercase;margin-top:3px">Orden de Servicio Aerocares</div>
    </div>
    <div style="width:48px"></div>
  </div>

  <!-- ② FECHA / H.PROGRAMADA / FOLIO -->
  <div style="flex-shrink:0;display:flex;border-bottom:1px solid #c8cfe0">
    <div style="flex:0 0 240px;padding:10px 14px;border-right:1px solid #c8cfe0">
      <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px">Fecha</div>
      <div style="font-size:17px;font-weight:700;margin-top:4px">${p.fecha||''}</div>
    </div>
    <div style="flex:0 0 240px;padding:10px 14px;border-right:1px solid #c8cfe0">
      <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px">H. Programada</div>
      <div style="font-size:17px;font-weight:700;margin-top:4px">${p.h_programada||'—'}</div>
    </div>
    <div style="flex:1;padding:10px 14px">
      <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px">Folio No.</div>
      <div style="font-size:28px;font-weight:900;letter-spacing:6px;color:#1456c8;margin-top:2px">${p.folio||''}</div>
    </div>
  </div>

  <!-- ③ TIPO / BASE / POSICIÓN / OPERACIÓN -->
  <div style="flex-shrink:0;display:flex;align-items:center;border-bottom:1px solid #c8cfe0;background:#f8f9fd">
    <div style="flex:0 0 240px;padding:10px 14px;border-right:1px solid #c8cfe0">
      <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px">Tipo Vuelo</div>
      <div style="font-size:14px;font-weight:700;text-transform:uppercase;margin-top:4px">${(p.tipo_vuelo||'Nacional').toUpperCase()}</div>
    </div>
    <div style="flex:0 0 240px;padding:10px 14px;border-right:1px solid #c8cfe0">
      <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px">Base</div>
      <div style="font-size:14px;font-weight:700;margin-top:4px">${p.base||'—'}</div>
    </div>
    <div style="flex:1;padding:10px 14px;display:flex;align-items:center;gap:22px">
      <div>
        <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px">Posición</div>
        <div style="font-size:14px;font-weight:700;margin-top:4px">${p.posicion||'—'}</div>
      </div>
      <span style="display:inline-block;padding:6px 20px;background:${opColor};color:#fff;border-radius:6px;font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.7px">${(p.tipo_operacion||'').toUpperCase()}</span>
    </div>
  </div>

  <!-- ④ BODY: col. izq. datos vuelo + tabla operaciones — FLEX:1 -->
  <div style="flex:1;display:flex;border-bottom:1px solid #c8cfe0;min-height:0;overflow:hidden">
    <div style="flex:0 0 200px;border-right:1px solid #c8cfe0;padding:12px 14px;background:#fafbff;overflow:hidden">
      ${[['No. Vuelo',p.no_vuelo,'22px'],['Origen / Destino',p.origen_destino,'16px'],
         ['Aerolínea',p.aerolinea,'16px'],['Matrícula',p.matricula,'16px'],
         ['H. Solicitud',p.h_solicitud,'16px'],['H. Entrega',p.h_entrega,'16px']].map(([lbl,val,sz]) => `
      <div style="margin-bottom:11px">
        <div style="font-size:8px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.4px">${lbl}</div>
        <div style="font-size:${sz};font-weight:700;margin-top:3px">${val||'—'}</div>
      </div>`).join('')}
    </div>
    <div style="flex:1;overflow:hidden">
      <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:15px">
        <thead>
          <tr style="background:#edf1fb">
            ${['Aerocar','H. Sal. Edif.','H. Abordaje','H. Ter. Serv.','No. PAX','Operador','Firma'].map(h =>
              `<th style="padding:10px 10px;border-bottom:1px solid #c8cfe0;border-right:1px solid #e0e6f0;text-align:left;font-size:9px;font-weight:700;text-transform:uppercase;color:#556;letter-spacing:.3px">${h}</th>`
            ).join('')}
          </tr>
        </thead>
        <tbody>${ops}</tbody>
      </table>
    </div>
  </div>

  <!-- ⑤ OBSERVACIONES AEROLÍNEA + NOMBRE Y FIRMA DE CONFORMIDAD -->
  <div style="flex-shrink:0;display:flex;border-bottom:1px solid #c8cfe0">
    <div style="flex:7;padding:10px 14px;border-right:1px solid #c8cfe0;min-height:90px">
      <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px;margin-bottom:5px">Observaciones Aerolínea</div>
      <div style="font-size:10px">${p.obs_aerolinea||''}</div>
    </div>
    <div style="flex:5;border-right:none">
      ${sigRight(p.sig_aerolinea, p.nombre_conformidad, 'Nombre y Firma de Conformidad')}
    </div>
  </div>

  <!-- ⑥ OBSERVACIONES OPERADOR + NOMBRE Y FIRMA DEL COORDINADOR -->
  <div style="flex-shrink:0;display:flex">
    <div style="flex:7;padding:10px 14px;border-right:1px solid #c8cfe0;min-height:90px">
      <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px;margin-bottom:5px">Observaciones Operador</div>
      <div style="font-size:10px">${p.obs_operador||''}</div>
    </div>
    <div style="flex:5">
      ${sigRight(p.sig_coordinador, p.nombre_coordinador, 'Nombre y Firma del Coordinador')}
    </div>
  </div>

</div>`;
    }

    // Genera el HTML de la boleta Aeropasillos lista para imprimir
    function buildApBoleta(p, logo) {
        // fc: flex cell — border-right controlled by `br`, NO border-bottom (handled by parent row)
        const fc = (lbl, val, br=true) =>
            `<div style="flex:1;padding:9px 11px;${br?'border-right:1px solid #c8cfe0;':''}">
              <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.4px">${lbl}</div>
              <div style="font-size:10px;font-weight:700;margin-top:3px">${val||'—'}</div>
            </div>`;

        const sigBlock = (src, nombre, label, br) =>
            `<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;padding:12px 18px;${br?'border-right:1px solid #c8cfe0;':''}">
              <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px;margin-bottom:10px">${label}</div>
              ${src ? `<img src="${src}" style="max-width:200px;max-height:76px;object-fit:contain;display:block;margin-bottom:8px">` : '<div style="height:76px;width:68%;border-bottom:1.5px solid #bbb;margin-bottom:8px"></div>'}
              <div style="font-size:11px;font-weight:600;color:#222;text-align:center">${nombre||''}</div>
            </div>`;

        return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:10px;color:#111;width:978px;height:750px;background:#fff;display:flex;flex-direction:column;border:1px solid #c8cfe0;overflow:hidden">

  <!-- ① HEADER -->
  <div style="flex-shrink:0;display:flex;align-items:center;gap:14px;padding:14px 18px;background:linear-gradient(135deg,#14452f,#1d6b47);color:#fff">
    ${logo ? `<img src="${logo}" style="height:48px;width:auto;filter:brightness(0) invert(1)">` : '<div style="width:48px"></div>'}
    <div style="flex:1;text-align:center">
      <div style="font-size:9px;letter-spacing:1.8px;opacity:.85;text-transform:uppercase">Aeropuerto Internacional Felipe Ángeles</div>
      <div style="font-size:18px;font-weight:900;letter-spacing:1.2px;text-transform:uppercase;margin-top:3px">Registro de Servicio de Aeropasillos</div>
    </div>
    <div style="width:48px"></div>
  </div>

  <!-- ② FILA 1: fecha / tipo / posición / pasillo / dedo / folio -->
  <div style="flex-shrink:0;display:flex;border-bottom:1px solid #c8cfe0">
    ${fc('Fecha', p.fecha)}
    ${fc('Tipo Vuelo', (p.tipo_vuelo||'').toUpperCase())}
    ${fc('Posición', p.posicion)}
    ${fc('Aeropasillo No.', p.aeropasillo_numero)}
    ${fc('Dedo', p.aeropasillo_dedo)}
    <div style="flex:2;padding:9px 11px">
      <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.4px">Folio No.</div>
      <div style="font-size:22px;font-weight:900;letter-spacing:4px;color:#1d6b47;margin-top:2px">${p.folio||''}</div>
    </div>
  </div>

  <!-- ③ FILA 2: matrícula / aerolínea / aeronave / empleado acople -->
  <div style="flex-shrink:0;display:flex;border-bottom:1px solid #c8cfe0">
    ${fc('Matrícula', p.matricula)}
    ${fc('Línea Aérea', p.linea_aerea)}
    ${fc('Aeronave', p.aeronave)}
    <div style="flex:1;padding:9px 11px">
      <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.4px">Empleado Acople</div>
      <div style="font-size:10px;font-weight:700;margin-top:3px">${p.empleado_acople||'—'}</div>
    </div>
  </div>

  <!-- ④ LLEGADA + SALIDA — FLEX:1 -->
  <div style="flex:1;display:flex;border-bottom:1px solid #c8cfe0;min-height:0">

    <!-- LLEGADA -->
    <div style="flex:1;display:flex;flex-direction:column;border-right:1px solid #c8cfe0">
      <div style="flex-shrink:0;padding:5px 11px;background:#dbeafe;font-size:9px;font-weight:700;text-transform:uppercase;color:#1456c8;letter-spacing:.6px;border-bottom:1px solid #c8cfe0">Llegada</div>
      <div style="flex:1;display:flex;flex-direction:column">
        <div style="display:flex;flex:1;border-bottom:1px solid #e8eef8">
          ${fc('Programada', p.lleg_programada)}
          ${fc('No. Vuelo', p.lleg_no_vuelo)}
          ${fc('Origen', p.lleg_origen, false)}
        </div>
        <div style="display:flex;flex:1;border-bottom:1px solid #e8eef8">
          ${fc('H. Calzos', p.lleg_h_calzos)}
          ${fc('Auth. Acople', p.lleg_auth_acople)}
          ${fc('H. Acople', p.lleg_h_acople, false)}
        </div>
        <div style="display:flex;flex:1">
          ${fc('No. PAX', p.lleg_no_pax)}
          <div style="flex:2;padding:9px 11px">
            <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.4px">Empleado Desacople</div>
            <div style="font-size:10px;font-weight:700;margin-top:3px">${p.lleg_empleado_desacople||'—'}</div>
          </div>
        </div>
      </div>
    </div>

    <!-- SALIDA -->
    <div style="flex:1;display:flex;flex-direction:column">
      <div style="flex-shrink:0;padding:5px 11px;background:#fff3e0;font-size:9px;font-weight:700;text-transform:uppercase;color:#d46000;letter-spacing:.6px;border-bottom:1px solid #c8cfe0">Salida</div>
      <div style="flex:1;display:flex;flex-direction:column">
        <div style="display:flex;flex:1;border-bottom:1px solid #e8eef8">
          ${fc('Programada', p.sal_programada)}
          ${fc('No. Vuelo', p.sal_no_vuelo)}
          ${fc('Destino', p.sal_destino, false)}
        </div>
        <div style="display:flex;flex:1;border-bottom:1px solid #e8eef8">
          ${fc('No. PAX', p.sal_no_pax)}
          ${fc('Cierre Puerta', p.sal_cierre_puerta)}
          ${fc('H. Desacople', p.sal_h_desacople, false)}
        </div>
        <div style="display:flex;flex:1">
          ${fc('H. Salida', p.sal_h_salida)}
          <div style="flex:2;padding:9px 11px">
            <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.4px">Tiempo Total</div>
            <div style="font-size:13px;font-weight:700;color:#166534;margin-top:3px">${p.sal_tiempo_total||'—'}</div>
          </div>
        </div>
      </div>
    </div>

  </div>

  <!-- ⑤ GPU / PCA -->
  <div style="flex-shrink:0;display:flex;border-bottom:1px solid #c8cfe0">
    <div style="flex:1;border-right:1px solid #c8cfe0">
      <div style="padding:4px 11px;background:#f0fdf4;font-size:8px;font-weight:700;text-transform:uppercase;color:#166534;letter-spacing:.5px;border-bottom:1px solid #c8cfe0">GPU</div>
      <div style="display:flex">
        ${fc('H. Inicio', p.gpu_h_inicio)}
        ${fc('H. Término', p.gpu_h_termino)}
        ${fc('Tiempo Total', p.gpu_tiempo_total)}
        ${fc('Encargado', p.gpu_encargado, false)}
      </div>
    </div>
    <div style="flex:1">
      <div style="padding:4px 11px;background:#f0fdf4;font-size:8px;font-weight:700;text-transform:uppercase;color:#166534;letter-spacing:.5px;border-bottom:1px solid #c8cfe0">PCA</div>
      <div style="display:flex">
        ${fc('H. Inicio', p.pca_h_inicio)}
        ${fc('H. Término', p.pca_h_termino)}
        ${fc('Tiempo Total', p.pca_tiempo_total)}
        ${fc('Encargado', p.pca_encargado, false)}
      </div>
    </div>
  </div>

  <!-- ⑥ OBSERVACIONES -->
  <div style="flex-shrink:0;padding:10px 14px;border-bottom:1px solid #c8cfe0;min-height:48px">
    <div style="font-size:7px;font-weight:700;text-transform:uppercase;color:#888;letter-spacing:.5px;margin-bottom:5px">Observaciones</div>
    <div style="font-size:10px">${p.observaciones||''}</div>
  </div>

  <!-- ⑦ FIRMAS -->
  <div style="flex-shrink:0;display:flex;height:138px">
    ${sigBlock(p.sig_aerolinea, p.obs_aerolinea_nombre, 'Conforme Aerolínea',   true)}
    ${sigBlock(p.sig_operador,  p.obs_operador_nombre,  'Operadores',           true)}
    ${sigBlock(p.sig_coordinador, p.nombre_coordinador, 'Coordinador Mecánico', false)}
  </div>

</div>`;
    }

    // Captura HTML string → Blob PDF (renderiza en div off-screen temporal)
    async function boletaCaptureFromHtml(html) {
        // html2canvas reads window.scrollX/Y from the CALLING window context.
        // When called on an iframe element from the parent window it uses the
        // parent page's scroll offset, clipping the left/top of the content.
        // Fix: inject html2pdf INTO the iframe so it runs in that window's own
        // context (scrollX/Y are always 0,0 there) and send the blob back via postMessage.
        const H2P   = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.14.0/html2pdf.bundle.min.js';
        const nonce = Math.random().toString(36).slice(2);

        const iframeDoc = `<!DOCTYPE html><html><head>
<meta charset="utf-8">
<script src="${H2P}"><\/script>
<style>*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;width:1060px}</style>
</head><body>
<div id="r" style="width:978px;background:#fff">${html}</div>
<script>
window.onload = async function() {
  try {
    var el = document.getElementById('r');
    var blob = await html2pdf().set({
      margin: [5, 5],
      image: { type: 'jpeg', quality: 0.97 },
      html2canvas: {
        scale: 2, useCORS: true, allowTaint: true,
        logging: false, backgroundColor: '#ffffff',
        scrollX: 0, scrollY: 0, windowWidth: 1060
      },
      jsPDF: { unit: 'mm', format: 'letter', orientation: 'landscape' }
    }).from(el).output('blob');
    var fr = new FileReader();
    fr.onload = function() {
      window.parent.postMessage({ _boleta: '${nonce}', ok: true, d: fr.result }, '*');
    };
    fr.readAsDataURL(blob);
  } catch(err) {
    window.parent.postMessage({ _boleta: '${nonce}', ok: false, msg: String(err) }, '*');
  }
};
<\/script>
</body></html>`;

        return new Promise((resolve) => {
            const blobUrl = URL.createObjectURL(new Blob([iframeDoc], { type: 'text/html' }));
            const iframe  = document.createElement('iframe');
            Object.assign(iframe.style, {
                position:      'absolute',
                top:           '-9999px',
                left:          '0',
                width:         '1060px',
                height:        '1400px',
                border:        'none',
                visibility:    'hidden',
                zIndex:        '-1',
                pointerEvents: 'none',
            });
            iframe.src = blobUrl;

            const cleanup = (result) => {
                clearTimeout(timer);
                window.removeEventListener('message', onMsg);
                if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
                URL.revokeObjectURL(blobUrl);
                resolve(result);
            };

            const onMsg = (e) => {
                if (!e.data || e.data._boleta !== nonce) return;
                if (!e.data.ok) {
                    console.warn('boletaCaptureFromHtml iframe error:', e.data.msg);
                    cleanup(null);
                    return;
                }
                // Convert dataURL back to Blob
                const parts = e.data.d.split(',');
                const mime  = parts[0].match(/:(.*?);/)[1];
                const bin   = atob(parts[1]);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                cleanup(new Blob([bytes], { type: mime }));
            };

            const timer = setTimeout(() => {
                console.warn('boletaCaptureFromHtml: timeout after 30s');
                cleanup(null);
            }, 30000);

            window.addEventListener('message', onMsg);
            document.body.appendChild(iframe);
        });
    }

    // Sube un Blob PDF al bucket de Supabase Storage y devuelve la URL pública.
    async function boletaUploadPdf(blob, storagePath, supabase) {
        if (!blob) return null;
        try {
            const { error } = await supabase.storage
                .from('boletas_aerocares')
                .upload(storagePath, blob, { contentType: 'application/pdf', upsert: true });
            if (error) { console.warn('PDF upload error:', error); return null; }
            const { data } = supabase.storage.from('boletas_aerocares').getPublicUrl(storagePath);
            return data?.publicUrl || null;
        } catch (err) {
            console.warn('boletaUploadPdf error:', err);
            return null;
        }
    }

    // ── Signature pads ─────────────────────────────────────────────────────
    // El recuadro de la boleta sólo muestra la firma: al tocarlo se abre la
    // firma grande (js/firma-grande.js), cómoda con el dedo o con lapicero.
    // Si ese archivo no cargó, se firma en el recuadro como antes.

    const _sigPads = {};
    const _sigImg = {};   // firma tomada en la firma grande (dataURL)

    const FIRMAS_INFO = {
        'ao-sig-aerolinea':   { titulo: 'Firma de conformidad (aerolínea)', nombre: 'ao-nombre-conformidad', etiqueta: 'Nombre', placeholder: 'Nombre de quien recibe', mayusculas: true },
        'ao-sig-coordinador': { titulo: 'Firma del coordinador', nombre: 'ao-coordinador', etiqueta: 'Coordinador', placeholder: 'Nombre del coordinador' },
        'ap-sig-aerolinea':   { titulo: 'Firma de conformidad (aerolínea)', nombre: 'ap-obs-aerolinea-nombre', etiqueta: 'Nombre', placeholder: 'Nombre de quien recibe' },
        'ap-sig-operador':    { titulo: 'Firma del operador', nombre: 'ap-obs-operador-nombre', etiqueta: 'Operador', placeholder: 'Nombre del operador' },
        'ap-sig-coordinador': { titulo: 'Firma del coordinador mecánico', nombre: 'ap-coordinador', etiqueta: 'Coordinador', placeholder: 'Nombre del coordinador' },
    };

    /** Dibuja en el recuadro la firma guardada (ajustada sin deformarla). */
    function pintarFirma(canvasId) {
        const canvas = document.getElementById(canvasId);
        if (!canvas) return;
        const caja = canvas.parentElement;
        const url = _sigImg[canvasId];
        const pad = _sigPads[canvasId];
        if (caja?.classList.contains('sig-caja')) caja.dataset.vacia = (url || (pad && !pad.isEmpty())) ? '0' : '1';
        if (!url) return;
        const ctx = canvas.getContext && canvas.getContext('2d');
        if (!ctx || typeof Image === 'undefined') return;
        const img = new Image();
        img.onload = () => {
            if (_sigImg[canvasId] !== url) return;
            const w = canvas.width, h = canvas.height;
            if (pad) pad.clear(); else ctx.clearRect(0, 0, w, h);
            const m = 4;
            const k = Math.min((w - 2 * m) / img.width, (h - 2 * m) / img.height, 1.5);
            const dw = img.width * k, dh = img.height * k;
            ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
        };
        img.src = url;
    }

    function initSigPad(canvasId) {
        const canvas = document.getElementById(canvasId);
        if (!canvas) return;
        const grande = !!window.FirmaGrande;

        // Sync canvas pixel buffer to its CSS layout size.
        // SignaturePad v4 reads pointer coords as CSS px (clientX - rect.left),
        // so canvas.width must equal offsetWidth exactly (no DPR scaling).
        function syncSize() {
            const w = canvas.offsetWidth;
            const h = canvas.offsetHeight;
            if (!w || !h) return; // element not yet laid out
            if (canvas.width === w && canvas.height === h) return;
            canvas.width  = w;
            canvas.height = h;
            _sigPads[canvasId]?.clear();
            pintarFirma(canvasId);
        }

        syncSize();
        if (window.SignaturePad) {
            _sigPads[canvasId] = new SignaturePad(canvas, {
                backgroundColor: 'rgb(250,250,250)',
                penColor: '#111',
                minWidth: 1.5,
                maxWidth: 3,
            });
            // Con la firma grande, el recuadro no se raya al tocarlo.
            if (grande) _sigPads[canvasId].off();
        }
        if (grande) {
            const caja = canvas.parentElement;
            caja.classList.add('sig-caja');
            caja.dataset.sig = canvasId;
            caja.setAttribute('role', 'button');
            caja.setAttribute('tabindex', '0');
            caja.setAttribute('aria-label', 'Firmar');
            canvas.style.cursor = 'pointer';
        }
        pintarFirma(canvasId);

        // ResizeObserver fires when the canvas gains a real size (e.g. hidden tab
        // becomes visible, modal opens). This is the most reliable way to handle
        // canvases that start inside display:none containers.
        if (window.ResizeObserver) {
            new ResizeObserver(syncSize).observe(canvas);
        } else {
            // Fallback for older browsers: watch nearest tab-pane class changes
            const pane = canvas.closest('.tab-pane');
            if (pane) {
                new MutationObserver(syncSize).observe(pane, { attributeFilter: ['class'] });
            }
        }
    }

    function getSigData(canvasId) {
        if (_sigImg[canvasId]) return _sigImg[canvasId];
        const pad = _sigPads[canvasId];
        if (!pad || pad.isEmpty()) return null;
        return pad.toDataURL('image/png');
    }

    /** Pone (o quita, con null) la firma de un recuadro y lo avisa. */
    function setSigData(canvasId, url) {
        if (url) _sigImg[canvasId] = url; else delete _sigImg[canvasId];
        _sigPads[canvasId]?.clear();
        pintarFirma(canvasId);
        const canvas = document.getElementById(canvasId);
        const tr = canvas?.closest('#ao-operaciones-body tr[data-key]');
        if (tr) aoAvisar('campo', { k: `row:${tr.dataset.key}:firma`, v: url || '' });
        else if (AO_FIRMAS.includes(canvasId)) aoAvisar('campo', { k: `s:${canvasId}`, v: url || '' });
    }

    function clearSigPad(canvasId) {
        setSigData(canvasId, null);
    }

    function infoFirma(canvasId) {
        const canvas = document.getElementById(canvasId);
        const tr = canvas?.closest('#ao-operaciones-body tr');
        if (tr) {
            const aerocar = tr.querySelector('[name="ao-aerocar"]')?.value || '';
            const oper = (tr.querySelector('[name="ao-operador"]')?.value || '').replace(/^__.*/, '');
            return {
                titulo: 'Firma del operador',
                subtitulo: `Aerocar ${aerocar || 'sin elegir'} · ${oper || 'operador sin elegir'}`,
            };
        }
        return FIRMAS_INFO[canvasId] || { titulo: 'Firma' };
    }

    async function abrirFirmaGrande(canvasId) {
        if (!window.FirmaGrande || window.FirmaGrande.abierta) return;
        const info = infoFirma(canvasId);
        const inNombre = info.nombre ? document.getElementById(info.nombre) : null;
        const res = await window.FirmaGrande.abrir({
            titulo: info.titulo,
            subtitulo: info.subtitulo,
            valor: getSigData(canvasId),
            nombre: inNombre && !inNombre.readOnly ? {
                valor: inNombre.value, etiqueta: info.etiqueta, placeholder: info.placeholder, mayusculas: info.mayusculas,
            } : null,
        });
        if (!res) return;
        if (inNombre && typeof res.nombre === 'string' && res.nombre !== inNombre.value) {
            inNombre.value = res.nombre;
            inNombre.dispatchEvent(new Event('input', { bubbles: true }));
            inNombre.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if ((res.firma || null) !== (getSigData(canvasId) || null)) setSigData(canvasId, res.firma || null);
    }

    function initAllSigPads() {
        ['ao-sig-aerolinea','ao-sig-coordinador',
         'ap-sig-aerolinea','ap-sig-operador','ap-sig-coordinador'].forEach(initSigPad);
        // Wire the eraser buttons globally
        document.addEventListener('click', e => {
            const btn = e.target.closest('.sig-clear-btn');
            if (btn) { clearSigPad(btn.dataset.sig); return; }
            const caja = e.target.closest('.sig-caja');
            if (caja) abrirFirmaGrande(caja.dataset.sig);
        });
        document.addEventListener('keydown', e => {
            if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('sig-caja')) {
                e.preventDefault();
                abrirFirmaGrande(e.target.dataset.sig);
            }
        });
    }

    // ── Tablet-friendly upgrade: remove -sm from form controls ────────────

    function upgradeFormsForTablet() {
        ['#pane-mech-aerocares', '#pane-mech-aeropasillos'].forEach(sel => {
            const pane = document.querySelector(sel);
            if (!pane) return;
            pane.querySelectorAll('.form-control-sm').forEach(el => el.classList.remove('form-control-sm'));
            pane.querySelectorAll('.form-select-sm').forEach(el => el.classList.remove('form-select-sm'));
            pane.querySelectorAll('.form-label.small').forEach(el => el.classList.remove('small', 'text-muted'));
            pane.querySelectorAll('.btn.btn-sm').forEach(el => el.classList.remove('btn-sm'));
        });
        document.querySelectorAll('#aerocar-subtabs .nav-link, #aeropasillo-subtabs .nav-link')
            .forEach(el => el.classList.remove('small'));
    }

    // ── Init ────────────────────────────────────────────────

    function init() {
        _loadAifaLogo().then(b64 => { _aifaLogoB64 = b64; });
        setupGlobalTimeHandling();
        initAllSigPads();
        aoInitEvents();
        apInitEvents();
        bindTabListeners();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();
