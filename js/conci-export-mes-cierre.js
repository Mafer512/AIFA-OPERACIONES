/* ==========================================================================
   Conciliación › Manifiestos › Exportar Excel › Mes con cierre
   --------------------------------------------------------------------------
   El mes completo (el del filtro de la tabla), en dos hojas —Pasajeros y
   Carga— con el formato de Exportar Excel, pero SÓLO lo que ya tiene Cierre
   de Subsecretaría: es lo que cuentan los oficios y el SWEAR, para
   corroborarlo contra los libros.

   · Cada manifiesto va con sus valores vigentes (ya corregidos).
   · La carga mixta que tomaron los cierres de carga (074/076, y los archivos
     de carga mixta) va en la hoja Carga, en verde: suma kilos, no operación.
   · Correcciones a cierres anteriores (conciliacion_ajustes): el renglón va
     en ámbar, la celda corregida resaltada y con una nota; además una hoja
     "Correcciones" y un aviso al descargar que dicen qué cierre se corrigió,
     en qué campo y en qué cierre se aplicó (o si está pendiente).
   ========================================================================== */
(function (root) {
    'use strict';

    const TABLA = 'Conciliación Manifiestos';
    const PAGINA = 1000;
    const AMBAR = 'FFFFF2CC';
    const AMBAR_CELDA = 'FFFFC000';
    const VERDE_MIXTA = 'FFE2EFDA';
    const VERDE = 'FF15683F';

    const dos = n => String(n).padStart(2, '0');
    const ddmmaaaa = iso => { const [a, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${a}`; };
    const esInformativo = f => f.INFORMATIVO === true || f.INFORMATIVO === 'true';
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre',
        'octubre', 'noviembre', 'diciembre'];

    /** FECHA a AAAA-MM-DD (ISO o DD/MM/AAAA). */
    function aIso(valor) {
        const txt = String(valor ?? '').trim();
        const iso = txt.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
        const dmy = txt.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
        if (!dmy) return '';
        const anio = dmy[3].length === 2 ? '20' + dmy[3] : dmy[3];
        return `${anio}-${dos(dmy[2])}-${dos(dmy[1])}`;
    }

    const fechaDe = f => aIso(f.FECHA) || aIso(f._portal_flight_date);
    const tieneCierre = f => !!aIso(f['CIERRE SUBSECRETARIA']);

    /** El mes del filtro de la tabla; si no hay, el actual. */
    function mesElegido(doc = root.document) {
        const hoy = new Date();
        const anio = Number(doc && doc.getElementById('filter-conci-manifiestos-year')?.value) || hoy.getFullYear();
        const mes = Number(doc && doc.getElementById('filter-conci-manifiestos-month')?.value) || (hoy.getMonth() + 1);
        return { anio, mes, prefijo: `${anio}-${dos(mes)}` };
    }

    /**
     * Encabezados de la hoja que muestran un campo corregido. Los kilos de
     * carga salen en Carga como IMPORTACIÓN / EXPORTACIÓN / … NLU.
     */
    function encabezadosDe(campo) {
        const kilosCarga = ['IMPORTACIÓN', 'KGS CARGA LLEGADA NLU', 'EXPORTACIÓN', 'KG. DE CARGA SALIDA NLU'];
        const mapa = {
            'KGS. DE CARGA NACIONAL': kilosCarga,
            'KGS. DE CARGA INTERNACIONAL': kilosCarga,
            'KG DE CARGA TOTAL': ['KGS. DE CARGA', ...kilosCarga],
            'PAX QUE PAGAN TUA': ['PAX. QUE PAGAN TUA', 'PAX QUE PAGAN TUA'],
            'DEMORA +- 15 MIN.': ['DEMORA 15 MIN.', 'DEMORA +-15'],
            'CIERRE SUBSECRETARIA': ['CIERRE SUBSECRETARIA', 'CIERRE DE PRESENTACIÓN']
        };
        return mapa[campo] || [campo];
    }

    /**
     * Arma lo que va en el libro.
     * leido: { filas, mixta, ajustes, cierres } tal como vienen de la base.
     */
    function analizar(leido, { prefijo }) {
        const cierres = new Map((leido.cierres || []).map(c => [String(c.id), c]));
        const fechaCierre = id => { const c = cierres.get(String(id)); return c ? ddmmaaaa(c.fecha_corte) : ''; };

        const filas = (leido.filas || []).filter(f => fechaDe(f).startsWith(prefijo) && tieneCierre(f) && !esInformativo(f));
        const ids = new Set(filas.map(f => String(f.id)));

        const mixta = (leido.mixta || [])
            .map(x => {
                const d = typeof x.datos === 'string' ? JSON.parse(x.datos) : (x.datos || {});
                return { ...d, 'CIERRE SUBSECRETARIA': fechaCierre(x.cierre_id), _mixta: true, _mixtaId: x.id,
                    _mixtaOrigen: d._origen || '' };
            })
            .filter(f => fechaDe(f).startsWith(prefijo) && f['CIERRE SUBSECRETARIA']);

        const correcciones = (leido.ajustes || [])
            .filter(a => ids.has(String(a.manifiesto_id)))
            .sort((a, b) => Number(a.id) - Number(b.id))
            .map(a => {
                const fila = filas.find(f => String(f.id) === String(a.manifiesto_id)) || {};
                return {
                    id: a.id,
                    manifiesto: a.manifiesto_id,
                    fila,
                    campo: String(a.campo ?? ''),
                    antes: a.valor_anterior ?? '',
                    despues: a.valor_nuevo ?? '',
                    cierreOrigen: fechaCierre(a.cierre_origen_id),
                    aplicadoEn: a.estado === 'aplicado' ? fechaCierre(a.cierre_aplicacion_id) : '',
                    pendiente: a.estado !== 'aplicado'
                };
            });

        const porManifiesto = new Map();
        for (const c of correcciones) {
            const k = String(c.manifiesto);
            if (!porManifiesto.has(k)) porManifiesto.set(k, []);
            porManifiesto.get(k).push(c);
        }
        return { filas, mixta, correcciones, porManifiesto };
    }

    const textoCorreccion = c => `Cierre del ${c.cierreOrigen || '¿?'}: ${c.campo} ${c.antes === '' ? '(vacío)' : c.antes} → `
        + `${c.despues === '' ? '(vacío)' : c.despues}`
        + (c.pendiente ? ' · pendiente: entrará al próximo cierre' : ` · aplicada en el cierre del ${c.aplicadoEn}`);

    /** Marca de cada renglón para el exportador (script.js, opts.estiloFila). */
    function estiloFila(a) {
        return fila => {
            if (fila._mixta) {
                return {
                    relleno: VERDE_MIXTA,
                    nota: 'Carga mixta: kilos de un manifiesto de pasajeros que tomó el cierre de carga'
                        + (fila._mixtaOrigen ? ` (${fila._mixtaOrigen})` : '') + '. Suma kilos, no operación.'
                };
            }
            const lista = a.porManifiesto.get(String(fila.id));
            if (!lista) return null;
            const celdas = new Set(lista.flatMap(c => encabezadosDe(c.campo)));
            return { relleno: AMBAR, colorCelda: AMBAR_CELDA, celdas, nota: `Corregido:\n${lista.map(textoCorreccion).join('\n')}` };
        };
    }

    function escribirCorrecciones(ws, a, mes) {
        const encabezados = ['Cierre corregido', 'Aplicada en el cierre', 'Manifiesto', 'Segmento', 'FECHA', 'TIPO DE MANIFIESTO',
            'AEROLINEA', '# DE VUELO', 'Campo corregido', 'Antes', 'Después'];
        const anchos = [16, 22, 12, 12, 12, 18, 26, 14, 30, 16, 16];
        ws.mergeCells(1, 1, 1, encabezados.length);
        const t = ws.getCell(1, 1);
        t.value = `Correcciones a cierres anteriores de manifiestos de ${mes}`;
        t.font = { name: 'Noto Sans', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
        t.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE } };
        ws.mergeCells(2, 1, 2, encabezados.length);
        const n = ws.getCell(2, 1);
        n.value = 'Cada corrección cambia el cierre en que se aplicó, no el original. En las hojas Pasajeros y Carga el renglón va en ámbar y la celda corregida resaltada.';
        n.font = { name: 'Noto Sans', size: 9, italic: true, color: { argb: 'FF555555' } };
        n.alignment = { wrapText: true };
        ws.getRow(2).height = 28;
        encabezados.forEach((h, i) => {
            ws.getColumn(i + 1).width = anchos[i];
            const c = ws.getCell(4, i + 1);
            c.value = h;
            c.font = { name: 'Noto Sans', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE } };
            c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        });
        a.correcciones.forEach((c, r) => {
            const f = c.fila;
            const valores = [c.cierreOrigen, c.pendiente ? 'Pendiente (próximo cierre)' : c.aplicadoEn, c.manifiesto,
                f.cierre_es_carga_reportado === true || f.cierre_es_carga_reportado === 'true' ? 'Carga' : 'Pasajeros',
                aIso(f.FECHA) ? ddmmaaaa(aIso(f.FECHA)) : String(f.FECHA ?? ''), String(f['TIPO DE MANIFIESTO'] ?? ''),
                String(f.cierre_aerolinea_reportada || f.AEROLINEA || ''), String(f['# DE VUELO'] ?? ''),
                c.campo, String(c.antes), String(c.despues)];
            valores.forEach((v, i) => {
                const cell = ws.getCell(5 + r, i + 1);
                cell.value = v;
                cell.font = { name: 'Noto Sans', size: 10, bold: i < 2 };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i >= 8 ? AMBAR_CELDA : AMBAR } };
                cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
            });
        });
    }

    /** El aviso al descargar: qué cierres se corrigieron y dónde. */
    function avisoCorrecciones(a) {
        if (!a.correcciones.length) return '';
        const porCierre = new Map();
        for (const c of a.correcciones) {
            const k = c.cierreOrigen || '¿?';
            if (!porCierre.has(k)) porCierre.set(k, []);
            porCierre.get(k).push(c);
        }
        const renglones = [...porCierre.entries()].map(([cierre, lista]) => {
            const detalle = lista.slice(0, 4).map(c => {
                const f = c.fila;
                return `${String(f.cierre_aerolinea_reportada || f.AEROLINEA || '')} ${String(f['# DE VUELO'] ?? '')} `
                    + `(${String(f['TIPO DE MANIFIESTO'] ?? '').toLowerCase()} ${aIso(f.FECHA) ? ddmmaaaa(aIso(f.FECHA)) : ''}): `
                    + `${c.campo} ${c.antes || '(vacío)'} → ${c.despues || '(vacío)'}`
                    + (c.pendiente ? ', pendiente' : `, aplicada en el cierre del ${c.aplicadoEn}`);
            });
            const mas = lista.length > 4 ? `\n   … y ${lista.length - 4} más (hoja Correcciones)` : '';
            return `• Cierre del ${cierre}: ${lista.length} corrección(es)\n   ${detalle.join('\n   ')}${mas}`;
        });
        return `Hubo correcciones a cierres anteriores:\n${renglones.join('\n')}\n\nVan marcadas en ámbar en las hojas Pasajeros y Carga.`;
    }

    async function armarLibro(ExcelJS, a, { exportarHoja, mes }) {
        const wb = new ExcelJS.Workbook();
        const marca = estiloFila(a);
        const base = { soloRecibidos: false, sinHojaInformativos: true, sinReleer: true, estiloFila: marca };
        const rows = [...a.filas, ...a.mixta];
        await exportarHoja('pax', wb, { ...base, rows, sheetName: 'Pasajeros' });
        await exportarHoja('carga', wb, { ...base, rows, sheetName: 'Carga' });
        if (a.correcciones.length) escribirCorrecciones(wb.addWorksheet('Correcciones'), a, mes);
        return wb;
    }

    /* ── lectura ────────────────────────────────────────────────────────── */

    async function leerTodo(armar) {
        const filas = [];
        let ultimo = null;
        for (;;) {
            let q = armar();
            if (ultimo !== null) q = q.gt('id', ultimo);
            const { data, error } = await q.order('id', { ascending: true }).limit(PAGINA);
            if (error) throw error;
            const pagina = Array.isArray(data) ? data : [];
            if (!pagina.length) break;
            filas.push(...pagina);
            ultimo = pagina[pagina.length - 1].id;
            if (pagina.length < PAGINA) break;
        }
        return filas;
    }

    async function leerMes(client, { anio, mes }) {
        const mm = dos(mes);
        const ultimoDia = new Date(anio, mes, 0).getDate();
        const opcional = async armar => { try { return await leerTodo(armar); } catch (_) { return []; } };
        const [filas, mixta, ajustes, cierres] = await Promise.all([
            leerTodo(() => client.from(TABLA).select('*')
                .or(`FECHA.ilike.*/${mm}/${anio}*,FECHA.ilike.${anio}-${mm}-*,`
                    + `and(_portal_flight_date.gte.${anio}-${mm}-01,_portal_flight_date.lte.${anio}-${mm}-${dos(ultimoDia)})`)),
            // Sin la migración 074 no existe: no hay carga mixta.
            opcional(() => client.from('conciliacion_carga_mixta').select('id, cierre_id, manifiesto_id, kg_nacional, kg_internacional, datos')),
            opcional(() => client.from('conciliacion_ajustes')
                .select('id, manifiesto_id, cierre_origen_id, campo, valor_anterior, valor_nuevo, estado, cierre_aplicacion_id')),
            opcional(() => client.from('conciliacion_cierres_subsecretaria').select('id, fecha_corte'))
        ]);
        return { filas, mixta, ajustes, cierres };
    }

    /* ── botón ──────────────────────────────────────────────────────────── */

    let enCurso = false;

    async function exportarMesCierre() {
        if (enCurso) return;
        const avisar = (msg, tipo) => { if (typeof root.showNotification === 'function') root.showNotification(msg, tipo); };
        if (typeof root.ExcelJS === 'undefined' || typeof root.saveAs === 'undefined') {
            alert('No se pudo cargar la librería de Excel. Verifica tu conexión e inténtalo de nuevo.');
            return;
        }
        if (typeof root.conciExportExcel !== 'function') {
            alert('No se cargó la tabla de Conciliación: recarga la página.');
            return;
        }
        enCurso = true;
        try {
            const elegido = mesElegido();
            const nombreMes = `${MESES[elegido.mes - 1]} ${elegido.anio}`;
            avisar(`Leyendo los manifiestos con cierre de ${nombreMes}…`, 'info');
            let client = root.supabaseClient;
            if (!client && typeof root.ensureSupabaseClient === 'function') client = await root.ensureSupabaseClient();
            if (!client) throw new Error('No hay conexión con la base de datos.');
            if (typeof root._ensureConciAirlineCatalog === 'function') {
                try { await root._ensureConciAirlineCatalog(); } catch (_) { /* se usa lo capturado */ }
            }
            const leido = await leerMes(client, elegido);
            const a = analizar(leido, elegido);
            if (!a.filas.length && !a.mixta.length) {
                alert(`No hay manifiestos con Cierre de Subsecretaría de ${nombreMes}.`);
                return;
            }
            const wb = await armarLibro(root.ExcelJS, a, { exportarHoja: root.conciExportExcel, mes: nombreMes });
            const buf = await wb.xlsx.writeBuffer();
            root.saveAs(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
                `Conciliacion_Mes_Cierre_${elegido.prefijo}.xlsx`);
            avisar(`${nombreMes}: ${a.filas.length} manifiestos con cierre${a.mixta.length ? ` y ${a.mixta.length} de carga mixta` : ''} descargados.`, 'success');
            const aviso = avisoCorrecciones(a);
            if (aviso) alert(aviso);
        } catch (err) {
            alert(`No se pudo descargar el mes: ${err && err.message ? err.message : err}`);
        } finally {
            enCurso = false;
        }
    }

    const api = { aIso, mesElegido, encabezadosDe, analizar, estiloFila, avisoCorrecciones, armarLibro, leerMes, exportarMesCierre };
    root.ConciExportMesCierre = api;
    root.conciExportMesCierre = exportarMesCierre;
    if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
