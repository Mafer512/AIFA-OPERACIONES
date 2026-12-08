/* ==========================================================================
   Conciliación › Manifiestos › Exportar Excel › Próximo cierre
   --------------------------------------------------------------------------
   Descarga SOLO los manifiestos que entrarán al próximo Cierre de
   Subsecretaría, como los contará el SWEAR de ese día: ni más ni menos.

   · El lote es el mismo que toma el botón del cierre
     (conciliacion_cerrar_subsecretaria, migración 053): todo manifiesto sin
     cierre_id con cierre_capturado_en desde baseline_en, sea cual sea su
     FECHA. Antes de entregar el archivo se compara con el conteo del
     servidor (conciliacion_resumen_lote_abierto) leído antes y después; si
     no coincide, se vuelve a leer y, si sigue sin coincidir, no se descarga.
   · Cada fila se clasifica en carga o pasajeros con la regla con la que el
     cierre escribe cierre_es_carga_reportado (_conci_clasificacion_reportable,
     migración 069) y lleva en CIERRE SUBSECRETARIA la fecha de ese corte.
   · Los ajustes autorizados pendientes entran a ese mismo corte (−como se
     reportó, +corregido), igual que en la vista reportable (070).
   · Las cifras de la hoja Resumen salen de las funciones del SWEAR
     (conciReportesPasajeros / conciReportesCarga .agregar) sobre esas filas.
   · Lo que entra al cierre pero el SWEAR no cuenta (INFORMATIVO, sin
     LLEGADA/SALIDA, cifras que no son número) no va en las hojas de datos:
     se enlista en el Resumen.
   ========================================================================== */
(function (root) {
    'use strict';

    const TABLA = 'Conciliación Manifiestos';
    // Se pide por id hasta recibir una página vacía: así no importa el tope de
    // filas por respuesta de la API (max_rows).
    const PAGINA = 1000;
    const INTENTOS = 3;

    const normaliza = t => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
    const esLlegada = t => /LLEG|ARR/.test(normaliza(t));
    const esSalida = t => /SAL|DEP/.test(normaliza(t));
    const esInternacional = t => /INTERNACIONAL/.test(normaliza(t));
    const esInformativo = f => f.INFORMATIVO === true || f.INFORMATIVO === 'true';
    const vacio = v => String(v ?? '').trim() === '';
    // btrim de Postgres: sólo espacios.
    const btrim = v => String(v).replace(/^ +| +$/g, '');
    // jsonb ->> 'campo': el texto del valor, o null.
    const texto = v => (v === null || v === undefined) ? null : (typeof v === 'object' ? JSON.stringify(v) : String(v));
    const dos = n => String(n).padStart(2, '0');
    const ddmmaaaa = iso => { const [a, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${a}`; };
    const uid = (prefijo, id, sufijo = '') => prefijo + String(id ?? '').padStart(18, '0') + sufijo;

    /** FECHA a AAAA-MM-DD, como los reportes (ISO o DD/MM/AAAA). */
    function aIso(valor) {
        const txt = String(valor ?? '').trim();
        const iso = txt.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
        const dmy = txt.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
        if (!dmy) return '';
        const anio = dmy[3].length === 2 ? '20' + dmy[3] : dmy[3];
        return `${anio}-${dos(dmy[2])}-${dos(dmy[1])}`;
    }

    /** public._aifa_safe_numeric: deja dígitos, punto y signo; si no es número, null. */
    function numeroSeguro(valor) {
        const t = texto(valor);
        if (t === null) return null;
        const limpio = t.replace(/[^0-9.-]/g, '');
        return /^-?(\d+\.?\d*|\.\d+)$/.test(limpio) ? Number(limpio) : null;
    }

    /** Como los reportes: vacío vale; si trae algo, debe ser número (sin espacios ni comas). */
    function esNumeroDelReporte(valor) {
        const t = String(valor ?? '').trim();
        return !t || Number.isFinite(Number(t.replace(/\s/g, '').replace(/,/g, '')));
    }

    function kilosDe(fila) {
        const total = numeroSeguro(fila['KG DE CARGA TOTAL']);
        if (total !== null && total !== 0) return total;
        return (numeroSeguro(fila['KGS. DE CARGA NACIONAL']) ?? 0) + (numeroSeguro(fila['KGS. DE CARGA INTERNACIONAL']) ?? 0);
    }

    /**
     * Carga o pasajeros, y la aerolínea a reportar, como los escribe el cierre
     * en una fila todavía abierta (public._conci_clasificacion_reportable, 069):
     *   · si la fila ya trae la marca (recargas del libro), ésa;
     *   · aerolínea del catálogo sólo de carga → carga;
     *   · si no: sin pasajeros y con kilos → carga; si no, pasajeros.
     * catalogo: filas activas de conciliacion_catalogo_aerolineas por id.
     */
    function clasificar(fila, catalogo) {
        let crudo = null;
        for (const k of ['AEROLINEA', 'aerolinea', 'AIRLINE', 'airline']) {
            if (fila[k] !== null && fila[k] !== undefined) { crudo = texto(fila[k]); break; }
        }
        const bruto = crudo === null ? null : (btrim(crudo) || null);

        const marca = texto(fila.cierre_es_carga_reportado);
        if (!texto(fila.cierre_id) && marca) {
            const reportada = btrim(texto(fila.cierre_aerolinea_reportada) ?? '');
            return { esCarga: marca === 'true', aerolinea: reportada || bruto };
        }

        const igual = (a, b) => a !== null && a !== undefined && btrim(String(a)).toLowerCase() === b.toLowerCase();
        const entrada = bruto === null ? null : (catalogo || []).find(c => c && c.active === true && (
            (c.iata !== null && c.iata !== undefined && btrim(String(c.iata)).toUpperCase() === bruto.toUpperCase())
            || igual(c.name, bruto)
            || (Array.isArray(c.aliases) && c.aliases.some(a => igual(a, bruto)))
        )) || null;
        const tipos = (entrada && Array.isArray(entrada.types) ? entrada.types : [])
            .filter(t => t !== null && t !== undefined)
            .map(t => btrim(String(t)).toLowerCase());
        const deCarga = tipos.some(t => t === 'carga' || t === 'cargo');
        const dePasajeros = tipos.some(t => t.includes('pasajeros'));
        const pax = numeroSeguro(fila['TOTAL PAX']) ?? 0;
        return {
            esCarga: (deCarga && !dePasajeros) || (pax === 0 && kilosDe(fila) > 0),
            aerolinea: entrada ? entrada.name : bruto
        };
    }

    /** Las filas del lote tal como quedarán al cerrarse. */
    function prepararLote(filas, catalogo, fechaCorteIso) {
        const cat = [...(catalogo || [])].sort((a, b) => Number(a.id) - Number(b.id));
        const corte = ddmmaaaa(fechaCorteIso);
        return (filas || []).map(fila => {
            const c = clasificar(fila, cat);
            return {
                ...fila,
                cierre_es_carga_reportado: c.esCarga,
                cierre_aerolinea_reportada: c.aerolinea,
                'CIERRE SUBSECRETARIA': corte,
                _es_ajuste: false,
                _signo: 1,
                _uid: uid('M', fila.id)
            };
        });
    }

    /** Ajustes pendientes como los sirve la vista reportable al aplicarse. */
    function filasDeAjustes(ajustes, fechaCorteIso) {
        const corte = ddmmaaaa(fechaCorteIso);
        const filas = [];
        for (const a of [...(ajustes || [])].sort((x, y) => Number(x.id) - Number(y.id))) {
            for (const [datos, signo, sufijo] of [[a.datos_antes, -1, 'A'], [a.datos_despues, 1, 'D']]) {
                const d = typeof datos === 'string' ? JSON.parse(datos) : datos;
                if (!d || typeof d !== 'object') continue;
                const fila = { ...d, 'CIERRE SUBSECRETARIA': corte, _es_ajuste: true, _signo: signo, _ajuste_id: a.id, _uid: uid('X', a.id, sufijo) };
                if (!esInformativo(fila)) filas.push(fila);
            }
        }
        return filas;
    }

    // Desde qué FECHA de vuelo el cierre de carga toma la carga de los
    // manifiestos de pasajeros (conciliacion_cierre_config.carga_mixta_desde,
    // migración 076: piso de noviembre; ya no sólo desde el 30/11).
    const CARGA_MIXTA_DESDE = '2026-11-01';

    /**
     * La carga mixta que tomará el cierre de carga de las filas de pasajeros
     * del lote (public._conci_carga_mixta_pendiente, 074): sus kilos como un
     * renglón de carga sin pasajeros y sin operación (_carga_mixta). No se
     * toma si el vuelo ya trae su renglón de carga aparte en el lote.
     */
    function filasCargaMixta(lote) {
        const clave = f => [normaliza(f.AEROLINEA), btrim(String(f['# DE VUELO'] ?? '')),
            normaliza(f['TIPO DE MANIFIESTO']).slice(0, 3), aIso(f.FECHA)].join('|');
        const conRenglonCarga = new Set(lote
            .filter(f => !esInformativo(f) && !(numeroSeguro(f['TOTAL PAX']) ?? 0) && kilosDe(f) > 0)
            .map(clave));
        const filas = [];
        for (const f of lote) {
            if (f.cierre_es_carga_reportado || esInformativo(f)) continue;
            const fecha = aIso(f.FECHA);
            if (!fecha || fecha < CARGA_MIXTA_DESDE || conRenglonCarga.has(clave(f))) continue;
            let nac = numeroSeguro(f['KGS. DE CARGA NACIONAL']) ?? 0;
            let int = numeroSeguro(f['KGS. DE CARGA INTERNACIONAL']) ?? 0;
            if (!nac && !int) {
                const total = numeroSeguro(f['KG DE CARGA TOTAL']) ?? 0;
                if (esInternacional(f['TIPO DE OPERACIÓN'])) int = total; else nac = total;
            }
            if (!nac && !int) continue;
            filas.push({
                ...f,
                'TOTAL PAX': 0,
                'KGS. DE CARGA NACIONAL': nac,
                'KGS. DE CARGA INTERNACIONAL': int,
                'KG DE CARGA TOTAL': String(nac + int),
                cierre_es_carga_reportado: true,
                _carga_mixta: true,
                _uid: uid('K', f.id)
            });
        }
        return filas;
    }

    /**
     * La carga mixta tal como la tomará el cierre de carga, calculada por el
     * servidor (migración 077: conciliacion_carga_mixta_pendiente_lista, con
     * la regla de la 076: cualquier día capturado, sin contarla doble). Cada
     * elemento: { manifiesto_id, kg_nacional, kg_internacional, datos }.
     */
    function filasCargaMixtaServidor(lista, fechaCorteIso) {
        const corte = ddmmaaaa(fechaCorteIso);
        return (lista || []).map(p => {
            const d = typeof p.datos === 'string' ? JSON.parse(p.datos) : (p.datos || {});
            const nac = Number(p.kg_nacional) || 0;
            const int = Number(p.kg_internacional) || 0;
            return {
                ...d,
                'TOTAL PAX': 0,
                'KGS. DE CARGA NACIONAL': nac,
                'KGS. DE CARGA INTERNACIONAL': int,
                'KG DE CARGA TOTAL': String(nac + int),
                'CIERRE SUBSECRETARIA': corte,
                cierre_es_carga_reportado: true,
                _carga_mixta: true,
                _es_ajuste: false,
                _signo: 1,
                _uid: uid('K', p.manifiesto_id)
            };
        }).filter(f => f['KGS. DE CARGA NACIONAL'] || f['KGS. DE CARGA INTERNACIONAL']);
    }

    /** Por qué una fila del lote no suma en el SWEAR ('' si sí suma). */
    function motivoNoCuenta(fila) {
        if (esInformativo(fila)) return 'INFORMATIVO: se cierra, pero no suma';
        const tipo = fila['TIPO DE MANIFIESTO'];
        if (!esLlegada(tipo) && !esSalida(tipo)) return 'TIPO DE MANIFIESTO sin LLEGADA ni SALIDA: no suma';
        const campos = fila.cierre_es_carga_reportado
            ? ['KGS. DE CARGA NACIONAL', 'KGS. DE CARGA INTERNACIONAL', 'KG DE CARGA TOTAL']
            : ['TOTAL PAX'];
        const malo = campos.find(c => !esNumeroDelReporte(fila[c]));
        return malo ? `${malo} no es un número: no suma` : '';
    }

    /**
     * Lo que conviene revisar antes de cerrar entre lo que sí suma.
     * rutaOperacion(fila) → 'Nacional' | 'Internacional' | '' según la ruta.
     */
    function revisar(filas, rutaOperacion) {
        const avisos = [];
        const grupos = new Map();
        for (const f of filas) {
            const op = f['TIPO DE OPERACIÓN'];
            const cuenta = esInternacional(op) ? 'Internacional' : 'Nacional';
            const reconocido = /^(NACIONAL|INTERNACIONAL)$/.test(normaliza(op));
            let ruta = '';
            try { ruta = rutaOperacion ? String(rutaOperacion(f) || '') : ''; } catch (_) { ruta = ''; }
            const rutaDistinta = ruta && normaliza(ruta) !== normaliza(cuenta);
            if (!reconocido && (rutaDistinta || !ruta)) {
                avisos.push({ fila: f, motivo: `TIPO DE OPERACIÓN ${vacio(op) ? 'vacío' : `«${String(op).trim()}»`}: el SWEAR lo cuenta ${cuenta.toLowerCase()}`
                    + (rutaDistinta ? `; la ruta indica ${ruta.toLowerCase()}` : '') });
            } else if (reconocido && rutaDistinta) {
                avisos.push({ fila: f, motivo: `TIPO DE OPERACIÓN dice ${cuenta.toLowerCase()} y la ruta indica ${ruta.toLowerCase()}` });
            }
            if (vacio(f['HR. DE RECEPCIÓN']) && !(numeroSeguro(f['TOTAL PAX']) ?? 0) && !kilosDe(f)) {
                avisos.push({ fila: f, motivo: 'Sin HR. DE RECEPCIÓN, sin pasajeros ni kilos: ¿es una captura real?' });
            }
            if (vacio(f.AEROLINEA)) {
                avisos.push({ fila: f, motivo: 'Sin AEROLINEA: sus cifras suman, pero no cuenta como operación' });
            }
            const num = (/([0-9]+)\s*$/.exec(String(f['# DE VUELO'] ?? '')) || [])[1];
            const fecha = aIso(f.FECHA);
            if (num && fecha) {
                const clave = [f.cierre_es_carga_reportado ? 'C' : 'P', normaliza(f.cierre_aerolinea_reportada || f.AEROLINEA),
                    num.replace(/^0+/, ''), fecha, esLlegada(f['TIPO DE MANIFIESTO']) ? 'L' : 'S'].join('|');
                if (!grupos.has(clave)) grupos.set(clave, []);
                grupos.get(clave).push(f);
            }
        }
        for (const grupo of grupos.values()) {
            if (grupo.length < 2) continue;
            const ids = grupo.map(g => g.id).join(', ');
            for (const f of grupo) avisos.push({ fila: f, motivo: `Mismo vuelo, fecha y sentido más de una vez en el lote (ids ${ids})` });
        }
        return avisos;
    }

    /** El bloque del día del SWEAR, con las funciones del SWEAR (js/conci-mensaje-envio.js). */
    function cifrasDelDia(filas, fechaIso, P, C, sinSaldos = false) {
        const tercia = (b, campo) => {
            const nacional = b.LLEGADA.NACIONAL[campo] + b.SALIDA.NACIONAL[campo];
            const internacional = b.LLEGADA.INTERNACIONAL[campo] + b.SALIDA.INTERNACIONAL[campo];
            return { total: nacional + internacional, nacional, internacional };
        };
        const columnas = P.columnas(filas[0] || {});
        const pax = P.agregar({ filas, columnas, hasta: fechaIso, sinSaldos }, fechaIso).sub.actual.dia;
        // _carga_mixta se nombra aquí: las columnas salen del primer renglón,
        // que es del lote y no la trae, y sin ella la carga mixta contaba
        // operación.
        const carga = C.agregar({ filas, columnas: { ...C.columnas(filas[0] || {}), cierre: columnas.cierre, cargaMixta: '_carga_mixta' }, sinSaldos }, fechaIso).sub.actual.dia;
        const ton = C.toneladas(carga).enteras;
        const tot = C.totales(carga);
        return {
            pax: tercia(pax, 'pax'),
            opsPax: tercia(pax, 'ops'),
            toneladas: { total: ton.total, nacional: ton.nacional, internacional: ton.internacional },
            kilos: { total: tot.total.kg, nacional: tot.nacional.kg, internacional: tot.internacional.kg },
            opsCarga: { total: tot.total.ops, nacional: tot.nacional.ops, internacional: tot.internacional.ops }
        };
    }

    /**
     * Todo lo que va en el archivo. leido: { filas, ajustes, catalogo, fechaCorte }.
     */
    function analizar(leido, { P, C, rutaOperacion, sinSaldos = false } = {}) {
        const fechaCorte = leido.fechaCorte;
        const lote = prepararLote(leido.filas, leido.catalogo, fechaCorte);
        const cuentan = [];
        const noCuentan = [];
        for (const fila of lote) {
            const motivo = motivoNoCuenta(fila);
            if (motivo) noCuentan.push({ fila, motivo });
            else cuentan.push(fila);
        }
        const filasAjuste = filasDeAjustes(leido.ajustes, fechaCorte);
        // Carga mixta: la que calcula el servidor (077); sin ella, la del lote
        // si la base ya cierra por tipo (074).
        const cargaMixta = Array.isArray(leido.mixtaServidor)
            ? filasCargaMixtaServidor(leido.mixtaServidor, fechaCorte)
            : leido.servidor && leido.servidor.por_tipo ? filasCargaMixta(lote) : [];
        // Como la vista reportable: sin INFORMATIVOS en ningún bloque.
        const cifras = cifrasDelDia([...lote.filter(f => !esInformativo(f)), ...filasAjuste, ...cargaMixta], fechaCorte, P, C, sinSaldos);
        // Registros de carga que suman kilos pero no operación (aerolíneas mixtas).
        const cargaConAerolinea = cuentan.filter(f => f.cierre_es_carga_reportado && !vacio(f.AEROLINEA));
        const mixtas = cargaConAerolinea.length
            ? cargaConAerolinea.length - cifrasDelDia(cargaConAerolinea, fechaCorte, P, C).opsCarga.total
            : 0;
        return {
            fechaCorte,
            totalLote: lote.length,
            cuentan,
            noCuentan,
            pasajeros: cuentan.filter(f => !f.cierre_es_carga_reportado).length,
            carga: cuentan.filter(f => f.cierre_es_carga_reportado).length,
            ajustes: [...(leido.ajustes || [])].sort((x, y) => Number(x.id) - Number(y.id)),
            cifras,
            mixtas,
            cargaMixta,
            revisar: revisar(cuentan, rutaOperacion)
        };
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
        }
        return filas;
    }

    async function resumenServidor(client) {
        const { data, error } = await client.rpc('conciliacion_resumen_lote_abierto');
        if (error) throw error;
        return data || {};
    }

    /** La carga mixta pendiente según el servidor (077); null si la base aún no la sirve. */
    async function mixtaDelServidor(client) {
        const { data, error } = await client.rpc('conciliacion_carga_mixta_pendiente_lista');
        if (error) {
            if (/PGRST202|42883/.test(String(error.code || ''))) return null;
            throw error;
        }
        return Array.isArray(data) ? data : [];
    }

    /**
     * Los totales de lo que entrará al próximo cierre, como el bloque del día
     * del SWEAR (pasajeros y carga, nacionales e internacionales, con sus
     * operaciones). Para el modal del Cierre de Subsecretaría.
     */
    async function totalesDelLote(client, { P, C } = {}) {
        const leido = await leerLote(client);
        return analizar(leido, { P, C }).cifras;
    }

    /** El lote, los ajustes pendientes y el catálogo, cuadrados con el servidor. */
    async function leerLote(client) {
        for (let intento = 1; ; intento++) {
            const antes = await resumenServidor(client);
            if (!antes.baseline_en) throw new Error('Falta la configuración del Cierre de Subsecretaría (conciliacion_cierre_config).');
            const [filas, ajustes, catalogo] = await Promise.all([
                leerTodo(() => client.from(TABLA).select('*')
                    .is('cierre_id', null)
                    .not('cierre_capturado_en', 'is', null)
                    .gte('cierre_capturado_en', antes.baseline_en)),
                leerTodo(() => client.from('conciliacion_ajustes').select('*')
                    .eq('estado', 'pendiente')
                    .is('cierre_aplicacion_id', null)),
                leerTodo(() => client.from('conciliacion_catalogo_aerolineas')
                    .select('id,name,iata,aliases,types,active')
                    .eq('active', true))
            ]);
            const despues = await resumenServidor(client);
            const n = filas.length;
            const cuadra = Number(antes.total_manifiestos) === n && Number(despues.total_manifiestos) === n
                && Number(antes.ajustes_pendientes) === ajustes.length && Number(despues.ajustes_pendientes) === ajustes.length
                && String(antes.siguiente_fecha_corte) === String(despues.siguiente_fecha_corte);
            if (cuadra) {
                return {
                    filas, ajustes, catalogo, fechaCorte: String(despues.siguiente_fecha_corte).slice(0, 10), servidor: despues,
                    mixtaServidor: await mixtaDelServidor(client)
                };
            }
            if (intento >= INTENTOS) {
                throw new Error(`La base reporta ${despues.total_manifiestos} manifiestos en el lote y se leyeron ${n}`
                    + ` (ajustes: ${despues.ajustes_pendientes} y ${ajustes.length}). Puede que alguien esté capturando o cerrando;`
                    + ' no se descargó nada para no entregar un archivo incompleto. Vuelve a intentarlo.');
            }
        }
    }

    /* ── libro ──────────────────────────────────────────────────────────── */

    const VERDE = 'FF15683F';
    const borde = { style: 'thin', color: { argb: 'FFBFBFBF' } };
    const bordes = { top: borde, left: borde, bottom: borde, right: borde };
    const fuente = (extra = {}) => ({ name: 'Noto Sans', size: 10, ...extra });

    function escribirTabla(ws, fila, encabezados, renglones) {
        encabezados.forEach((h, i) => {
            const c = ws.getCell(fila, i + 1);
            c.value = h;
            c.font = fuente({ bold: true, color: { argb: 'FFFFFFFF' } });
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE } };
            c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
            c.border = bordes;
        });
        renglones.forEach((valores, r) => {
            valores.forEach((v, i) => {
                const c = ws.getCell(fila + 1 + r, i + 1);
                c.value = v ?? '';
                c.font = fuente(i === 0 ? { bold: true } : {});
                c.alignment = { vertical: 'middle', horizontal: typeof v === 'number' ? 'right' : (i === 0 ? 'left' : 'center'), wrapText: i === 0 };
                c.border = bordes;
                if (typeof v === 'number') c.numFmt = '#,##0';
            });
        });
        return fila + renglones.length + 2;
    }

    function escribirResumen(ws, a, meta) {
        [56, 16, 16, 18, 14, 20, 16, 14, 26].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
        const fecha = ddmmaaaa(a.fechaCorte);
        let n = 1;
        const titulo = (txt, tam = 11) => {
            ws.mergeCells(n, 1, n, 9);
            const c = ws.getCell(n, 1);
            c.value = txt;
            c.font = fuente({ size: tam, bold: true, color: { argb: 'FFFFFFFF' } });
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE } };
            c.alignment = { vertical: 'middle', horizontal: 'left' };
            n++;
        };
        const nota = txt => {
            ws.mergeCells(n, 1, n, 9);
            const c = ws.getCell(n, 1);
            c.value = txt;
            c.font = fuente({ size: 9, italic: true, color: { argb: 'FF555555' } });
            c.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
            n++;
        };

        titulo(meta.titulo || `Próximo Cierre de Subsecretaría: ${fecha}`, 13);
        nota(meta.nota || `Descargado el ${meta.generado}. Es el lote en ese momento: lo que se capture después también entrará a este cierre.`);
        nota('En las hojas, CIERRE SUBSECRETARIA trae la fecha del cierre al que entrarán y TIPO DE OPERACIÓN va como lo cuenta el SWEAR.');
        n++;

        titulo(`Lo que contará el SWEAR del ${fecha} (el día)`);
        const c = a.cifras;
        n = escribirTabla(ws, n, ['', 'Total', 'Nacionales', 'Internacionales'], [
            ['a. Pasajeros', c.pax.total, c.pax.nacional, c.pax.internacional],
            ['b. Operaciones', c.opsPax.total, c.opsPax.nacional, c.opsPax.internacional],
            ['c. Carga (toneladas)', c.toneladas.total, c.toneladas.nacional, c.toneladas.internacional],
            ['d. Operaciones', c.opsCarga.total, c.opsCarga.nacional, c.opsCarga.internacional],
            ['Carga en kilos', c.kilos.total, c.kilos.nacional, c.kilos.internacional]
        ]);

        titulo('Manifiestos');
        const renglones = [
            ['Entran al cierre (según la base)', a.totalLote],
            ['En la hoja Pasajeros', a.pasajeros],
            ['En la hoja Carga', a.carga],
            ['Entran al cierre pero el SWEAR no los cuenta (lista abajo)', a.noCuentan.length]
        ];
        if (a.mixtas) renglones.push(['De la hoja Carga, aerolíneas mixtas: suman kilos, no cuentan como operación', a.mixtas]);
        if (a.cargaMixta && a.cargaMixta.length) {
            const kg = a.cargaMixta.reduce((s, f) => s + (Number(f['KGS. DE CARGA NACIONAL']) || 0) + (Number(f['KGS. DE CARGA INTERNACIONAL']) || 0), 0);
            renglones.push([`De la hoja Pasajeros, con carga (mixta): el cierre de carga toma sus ${kg.toLocaleString('es-MX')} kg, sin operación`, a.cargaMixta.length]);
        }
        if (a.ajustes.length) renglones.push(['Ajustes autorizados que se aplican en este cierre (hoja Ajustes)', a.ajustes.length]);
        n = escribirTabla(ws, n, ['', 'Cantidad'], renglones);

        const lista = (encabezado, items) => {
            if (!items.length) return;
            titulo(encabezado);
            n = escribirTabla(ws, n,
                ['Motivo', 'Id', 'Aerolínea', '# de vuelo', 'FECHA', 'Tipo de manifiesto', 'Destino / Origen', 'Segmento', 'Capturó'],
                items.map(({ fila: f, motivo }) => [
                    motivo, f.id ?? '', meta.aerolinea(f), String(f['# DE VUELO'] ?? ''),
                    aIso(f.FECHA) ? ddmmaaaa(aIso(f.FECHA)) : String(f.FECHA ?? ''),
                    String(f['TIPO DE MANIFIESTO'] ?? ''), String(f['DESTINO / ORIGEN'] ?? ''),
                    f.cierre_es_carga_reportado ? 'Carga' : 'Pasajeros', String(f['CAPTURÓ'] ?? '')
                ]));
        };
        lista('Entran al cierre pero el SWEAR no los cuenta (no van en las hojas)', a.noCuentan);
        lista('Revisar antes de cerrar (sí van en las hojas y sí cuentan)', a.revisar);
    }

    function escribirAjustes(ws, ajustes, meta) {
        const campos = ['TOTAL PAX', 'KGS. DE CARGA NACIONAL', 'KGS. DE CARGA INTERNACIONAL', 'KG DE CARGA TOTAL'];
        const renglones = [];
        for (const a of ajustes) {
            for (const [datos, efecto] of [[a.datos_antes, '− como se reportó'], [a.datos_despues, '+ corregido']]) {
                const d = (typeof datos === 'string' ? JSON.parse(datos) : datos) || {};
                const num = v => { const x = numeroSeguro(v); return x === null ? String(v ?? '') : x; };
                renglones.push([
                    a.id, a.manifiesto_id, esInformativo(d) ? `${efecto} (INFORMATIVO: no suma)` : efecto,
                    d.cierre_es_carga_reportado === true ? 'Carga' : 'Pasajeros',
                    aIso(d.FECHA) ? ddmmaaaa(aIso(d.FECHA)) : String(d.FECHA ?? ''),
                    String(d['TIPO DE MANIFIESTO'] ?? ''), String(d['TIPO DE OPERACIÓN'] ?? ''),
                    meta.aerolinea(d), String(d['# DE VUELO'] ?? ''),
                    ...campos.map(c => num(d[c])),
                    String(a.campo ?? ''), `${a.valor_anterior ?? ''} → ${a.valor_nuevo ?? ''}`
                ]);
            }
        }
        const encabezados = ['Ajuste', 'Manifiesto', 'Efecto', 'Segmento', 'FECHA', 'TIPO DE MANIFIESTO', 'TIPO DE OPERACIÓN',
            'AEROLINEA', '# DE VUELO', ...campos, 'Campo corregido', 'Antes → después'];
        encabezados.forEach((h, i) => { ws.getColumn(i + 1).width = Math.max(12, Math.min(34, h.length + 4)); });
        escribirTabla(ws, 1, encabezados, renglones);
    }

    /**
     * Arma el libro: Resumen, Pasajeros y Carga (formato de Exportar Excel),
     * y Ajustes si hay. exportarHoja = window.conciExportExcel.
     */
    async function armarLibro(ExcelJS, a, { exportarHoja, generado, aerolinea, titulo, nota }) {
        const wb = new ExcelJS.Workbook();
        const resumen = wb.addWorksheet('Resumen');
        const meta = { generado, titulo, nota, aerolinea: aerolinea || (f => String(f.cierre_aerolinea_reportada || f.AEROLINEA || '')) };
        if (a.cuentan.length) {
            // TIPO DE OPERACIÓN como lo cuenta el SWEAR: si no dice internacional, nacional.
            const rows = a.cuentan.map(f => ({ ...f, 'TIPO DE OPERACIÓN': esInternacional(f['TIPO DE OPERACIÓN']) ? 'Internacional' : 'Nacional' }));
            const base = { rows, soloRecibidos: false, sinHojaInformativos: true };
            if (a.pasajeros) await exportarHoja('pax', wb, { ...base, sheetName: 'Pasajeros' });
            if (a.carga) await exportarHoja('carga', wb, { ...base, sheetName: 'Carga' });
        }
        if (a.ajustes.length) escribirAjustes(wb.addWorksheet('Ajustes'), a.ajustes, meta);
        escribirResumen(resumen, a, meta);
        return wb;
    }

    /* ── foto del cierre (migración 078) ────────────────────────────────── */

    /**
     * Lo que devuelve conciliacion_cierre_tomar_foto, en la forma de leerLote.
     * Las filas ya traen la clasificación que les escribirá el cierre
     * (cierre_es_carga_reportado / cierre_aerolinea_reportada), así que no
     * hace falta el catálogo: manda la del servidor.
     */
    function leidoDeFoto(foto) {
        const f = foto || {};
        return {
            filas: Array.isArray(f.filas) ? f.filas : [],
            ajustes: Array.isArray(f.ajustes) ? f.ajustes : [],
            catalogo: [],
            fechaCorte: String(f.fecha_corte || '').slice(0, 10),
            servidor: { por_tipo: {} },
            mixtaServidor: Array.isArray(f.mixta) ? f.mixta : []
        };
    }

    const analizarFoto = (foto, opciones) => analizar(leidoDeFoto(foto), opciones);

    /* ── Editar cerrado: ampliar el cierre de hoy (migración 079) ───────── */

    const tiposDe = tipo => (tipo === 'ambos' ? ['pasajeros', 'carga'] : [tipo]);
    const deTipo = (fila, tipo) => (texto(fila.cierre_es_carga_reportado) === 'true') === (tipo === 'carga');
    // _conci_ajuste_es_de_tipo (074): por la clasificación antes o después.
    function ajusteEsDeTipo(a, tipo) {
        const lee = d => { const x = typeof d === 'string' ? JSON.parse(d) : d; return texto(x && x.cierre_es_carga_reportado) === 'true'; };
        const antes = lee(a.datos_antes);
        const despues = lee(a.datos_despues);
        return tipo === 'carga' ? (antes || despues) : (!antes || !despues);
    }

    /**
     * Lo pendiente de un tipo en ORDEN DE CAPTURA, como lo verifica el
     * servidor (cierre_capturado_en, luego manifiesto 'M' / carga mixta 'K',
     * luego id). valor: pasajeros (TOTAL PAX) o kilos; lo INFORMATIVO vale 0.
     */
    function ordenLista(foto, tipo) {
        const items = [];
        for (const f of (foto.filas || [])) {
            if (!deTipo(f, tipo)) continue;
            const valor = esInformativo(f) ? 0 : (tipo === 'carga' ? kilosDe(f) : (numeroSeguro(f['TOTAL PAX']) ?? 0));
            items.push({ clase: 'M', id: Number(f.id), capturado: String(f.cierre_capturado_en || ''), valor, fila: f });
        }
        if (tipo === 'carga') {
            for (const m of (foto.mixta || [])) {
                const d = typeof m.datos === 'string' ? JSON.parse(m.datos) : (m.datos || {});
                items.push({ clase: 'K', id: Number(m.manifiesto_id), capturado: String(d.cierre_capturado_en || ''),
                    valor: (Number(m.kg_nacional) || 0) + (Number(m.kg_internacional) || 0), mixta: m });
            }
        }
        // Sin hora de captura, al final (como NULL en el ORDER BY de Postgres).
        const clave = i => i.capturado || '￿';
        return items.sort((a, b) => (clave(a) < clave(b) ? -1 : clave(a) > clave(b) ? 1
            : a.clase < b.clase ? -1 : a.clase > b.clase ? 1 : a.id - b.id));
    }

    /** Cuántos de la lista (en orden) dejan la suma más cerca de "faltante"; empate: los menos. */
    function cuantosHasta(items, faltante) {
        let mejor = 0;
        let distancia = Math.abs(faltante);
        let suma = 0;
        items.forEach((it, i) => {
            suma += it.valor;
            const d = Math.abs(faltante - suma);
            if (d < distancia) { distancia = d; mejor = i + 1; }
        });
        return mejor;
    }

    /**
     * Qué entra de lo nuevo. objetivos: { pasajeros: número | null, carga:
     * kilos | null } (total del cierre ya ampliado); null = todo lo de ese
     * tipo. Devuelve { porTipo: { tipo: { todo, items, entran } }, seleccion }
     * con seleccion para conciliacion_ampliar_cierre (null si todo va completo).
     */
    function seleccionAmpliacion(foto, objetivos, yaCerrado) {
        const porTipo = {};
        let seleccion = null;
        for (const tipo of tiposDe(foto.tipo)) {
            const items = ordenLista(foto, tipo);
            const objetivo = objetivos ? objetivos[tipo] : null;
            if (objetivo === null || objetivo === undefined || objetivo === '' || !Number.isFinite(Number(objetivo))) {
                porTipo[tipo] = { todo: true, items, entran: items.length };
                continue;
            }
            const ya = Number(yaCerrado && yaCerrado[tipo]) || 0;
            const entran = cuantosHasta(items, Number(objetivo) - ya);
            porTipo[tipo] = { todo: false, items, entran, objetivo: Number(objetivo) };
            seleccion = seleccion || {};
            const elegidos = items.slice(0, entran);
            seleccion[tipo] = {
                manifiestos: elegidos.filter(i => i.clase === 'M').map(i => i.id),
                objetivo: tipo === 'carga' ? { kilos: Number(objetivo) } : { pasajeros: Number(objetivo) }
            };
            if (tipo === 'carga') seleccion[tipo].mixta = elegidos.filter(i => i.clase === 'K').map(i => i.id);
        }
        return { porTipo, seleccion };
    }

    /** Lo que ya tiene el cierre de hoy, en la forma de leerLote. */
    function leidoCerrado(foto) {
        const leido = { filas: [], ajustes: [], catalogo: [], fechaCorte: String(foto.fecha_corte || '').slice(0, 10), servidor: { por_tipo: {} }, mixtaServidor: [] };
        for (const tipo of tiposDe(foto.tipo)) {
            const c = (foto.cerrados || {})[tipo] || {};
            // Sin cierre_id: así la clasificación es la marca que les escribió el cierre.
            leido.filas.push(...(c.filas || []).map(f => ({ ...f, cierre_id: null })));
            leido.ajustes.push(...(c.ajustes || []));
            leido.mixtaServidor.push(...(c.mixta || []));
        }
        return leido;
    }

    /** Lo nuevo que entraría con esa selección. */
    function leidoNuevo(foto, sel) {
        const elegidos = Object.values(sel.porTipo).flatMap(t => t.items.slice(0, t.entran));
        const todos = Object.keys(sel.porTipo).filter(t => sel.porTipo[t].todo);
        return {
            filas: elegidos.filter(i => i.clase === 'M').map(i => i.fila),
            ajustes: (foto.ajustes || []).filter(a => todos.some(t => ajusteEsDeTipo(a, t))),
            catalogo: [],
            fechaCorte: String(foto.fecha_corte || '').slice(0, 10),
            servidor: { por_tipo: {} },
            mixtaServidor: elegidos.filter(i => i.clase === 'K').map(i => i.mixta)
        };
    }

    const juntar = (a, b) => ({ ...a, filas: [...a.filas, ...b.filas], ajustes: [...a.ajustes, ...b.ajustes], mixtaServidor: [...a.mixtaServidor, ...b.mixtaServidor] });

    /** Suma campo por campo de dos cifras del día ({ total, nacional, internacional } en cada una). */
    function sumarCifras(a, b) {
        const out = {};
        for (const k of Object.keys(a)) {
            out[k] = {};
            for (const c of Object.keys(a[k])) out[k][c] = (Number(a[k][c]) || 0) + (Number(b[k] && b[k][c]) || 0);
        }
        return out;
    }

    /**
     * Ya cerrado, nuevo y total (cifras del SWEAR) para la pantalla y el
     * Excel. objetivos como en seleccionAmpliacion.
     * Ya cerrado lleva el oficio del día si lo hay (lo que se envió); lo nuevo
     * son sólo sus filas (sin oficio, para que sin nada nuevo dé 0), y el total
     * es la suma de los dos.
     */
    function analizarAmpliacion(foto, objetivos, opciones) {
        const cerrado = leidoCerrado(foto);
        const aCerrado = analizar(cerrado, opciones);
        const ya = { pasajeros: aCerrado.cifras.pax.total, carga: aCerrado.cifras.kilos.total };
        const sel = seleccionAmpliacion(foto, objetivos, ya);
        const nuevo = leidoNuevo(foto, sel);
        const aNuevo = analizar(nuevo, { ...opciones, sinSaldos: true });
        const total = analizar(juntar(cerrado, nuevo), opciones);
        total.cifras = sumarCifras(aCerrado.cifras, aNuevo.cifras);
        return { sel, cerrado: aCerrado, nuevo: aNuevo, total };
    }

    /** ¿Hay algo pendiente que pueda entrar al cierre de hoy? */
    function hayPendienteAmpliacion(foto) {
        return tiposDe((foto || {}).tipo).some(t => ordenLista(foto, t).length > 0)
            || ((foto && foto.ajustes) || []).length > 0;
    }

    const TIPO_TEXTO = { pasajeros: 'de pasajeros', carga: 'de carga', ambos: 'de pasajeros y carga' };
    const TIPO_ARCHIVO = { pasajeros: 'Pasajeros', carga: 'Carga', ambos: 'Pasajeros_y_Carga' };

    /** Hora local HH:MM de un instante ISO. */
    function horaLocal(instante) {
        const d = new Date(instante);
        return Number.isNaN(d.getTime()) ? '' : `${dos(d.getHours())}:${dos(d.getMinutes())}`;
    }

    /* ── botón ──────────────────────────────────────────────────────────── */

    let enCurso = false;

    /** Lo que hace falta para armar el libro; si falta algo, avisa y devuelve null. */
    function dependencias() {
        const P = root.conciReportesPasajeros;
        const C = root.conciReportesCarga;
        if (typeof root.ExcelJS === 'undefined' || typeof root.saveAs === 'undefined') {
            alert('No se pudo cargar la librería de Excel. Verifica tu conexión e inténtalo de nuevo.');
            return null;
        }
        if (!P || !C || typeof P.columnas !== 'function' || typeof C.columnas !== 'function' || typeof root.conciExportExcel !== 'function') {
            alert('No se cargaron los reportes de Conciliación: recarga la página.');
            return null;
        }
        return { P, C };
    }

    const rutaOperacionDeLaPagina = () => (typeof root._conciResolveOperationTypeFromRoute === 'function'
        ? f => root._conciResolveOperationTypeFromRoute(String(f['DESTINO / ORIGEN'] || f.RUTA || ''), String(f['TIPO DE MANIFIESTO'] || ''))
        : null);

    const ahoraTexto = () => {
        const ahora = new Date();
        return `${dos(ahora.getDate())}/${dos(ahora.getMonth() + 1)}/${ahora.getFullYear()} ${dos(ahora.getHours())}:${dos(ahora.getMinutes())}`;
    };

    async function guardarLibro(a, P, nombre, extra = {}) {
        const wb = await armarLibro(root.ExcelJS, a, {
            exportarHoja: root.conciExportExcel,
            generado: ahoraTexto(),
            aerolinea: f => String(f.cierre_aerolinea_reportada || (typeof P.nombreAerolinea === 'function' ? P.nombreAerolinea(f.AEROLINEA) : f.AEROLINEA) || ''),
            ...extra
        });
        const buf = await wb.xlsx.writeBuffer();
        root.saveAs(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), nombre);
    }

    /**
     * El Excel de la foto del cierre: exactamente lo que entrará si se
     * confirma con esa foto. Devuelve true si se descargó.
     */
    async function descargarFoto(foto) {
        if (enCurso || !foto) return false;
        const dep = dependencias();
        if (!dep) return false;
        enCurso = true;
        try {
            if (typeof root._ensureConciAirlineCatalog === 'function') {
                try { await root._ensureConciAirlineCatalog(); } catch (_) { /* se usa lo capturado */ }
            }
            const a = analizarFoto(foto, { ...dep, rutaOperacion: rutaOperacionDeLaPagina() });
            const fecha = ddmmaaaa(a.fechaCorte);
            const hora = horaLocal(foto.instante);
            const tipo = TIPO_TEXTO[foto.tipo] ? foto.tipo : 'ambos';
            await guardarLibro(a, dep.P,
                `Cierre_Subsecretaria_${TIPO_ARCHIVO[tipo]}_${fecha.replace(/\//g, '-')}_lista_${hora.replace(':', '')}.xlsx`, {
                    titulo: `Cierre de Subsecretaría ${TIPO_TEXTO[tipo]}: ${fecha}`,
                    nota: `Lista del cierre congelada a las ${hora} (descargada el ${ahoraTexto()}). Entra exactamente esto: lo capturado después entra al siguiente cierre.`
                        + ' Si algo de esta lista se edita o se elimina antes de confirmar, el cierre no se aplica y pide actualizar la lista.'
                });
            return true;
        } catch (err) {
            alert(`No se pudo descargar el Excel del cierre: ${err && err.message ? err.message : err}`);
            return false;
        } finally {
            enCurso = false;
        }
    }

    /** Resumen de la ampliación: ya cerrado | nuevo | total. */
    function escribirResumenAmpliacion(ws, r, meta) {
        [56, 18, 18, 18, 16, 20, 16, 14, 26].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
        let n = 1;
        const titulo = (txt, tam = 11) => {
            ws.mergeCells(n, 1, n, 9);
            const c = ws.getCell(n, 1);
            c.value = txt;
            c.font = fuente({ size: tam, bold: true, color: { argb: 'FFFFFFFF' } });
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: VERDE } };
            n++;
        };
        const nota = txt => {
            ws.mergeCells(n, 1, n, 9);
            const c = ws.getCell(n, 1);
            c.value = txt;
            c.font = fuente({ size: 9, italic: true, color: { argb: 'FF555555' } });
            c.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
            n++;
        };
        titulo(meta.titulo, 13);
        meta.notas.forEach(nota);
        n++;
        const [y, nu, t] = [r.cerrado.cifras, r.nuevo.cifras, r.total.cifras];
        const renglon = (etiqueta, f) => [etiqueta, f(y), f(nu), f(t)];
        titulo('Cómo quedaría el cierre (cifras del SWEAR del día)');
        n = escribirTabla(ws, n, ['', 'Ya cerrado', 'Nuevo', 'Total'], [
            renglon('Pasajeros', c => c.pax.total),
            renglon('   Nacionales', c => c.pax.nacional),
            renglon('   Internacionales', c => c.pax.internacional),
            renglon('Operaciones de pasajeros', c => c.opsPax.total),
            renglon('Carga (toneladas)', c => c.toneladas.total),
            renglon('   Nacional', c => c.toneladas.nacional),
            renglon('   Internacional', c => c.toneladas.internacional),
            renglon('Operaciones de carga', c => c.opsCarga.total),
            renglon('Carga en kilos', c => c.kilos.total)
        ]);
        titulo('Manifiestos');
        n = escribirTabla(ws, n, ['', 'Ya cerrado', 'Nuevo', 'Total'], [
            ['Manifiestos', r.cerrado.totalLote, r.nuevo.totalLote, r.total.totalLote],
            ['Vuelos de pasajeros con carga (carga mixta)', r.cerrado.cargaMixta.length, r.nuevo.cargaMixta.length, r.total.cargaMixta.length],
            ['Ajustes autorizados', r.cerrado.ajustes.length, r.nuevo.ajustes.length, r.total.ajustes.length]
        ]);
        const lista = (encabezado, items) => {
            if (!items.length) return;
            titulo(encabezado);
            n = escribirTabla(ws, n,
                ['Motivo', 'Id', 'Aerolínea', '# de vuelo', 'FECHA', 'Tipo de manifiesto', 'Destino / Origen', 'Segmento', 'Capturó'],
                items.map(({ fila: f, motivo }) => [
                    motivo, f.id ?? '', meta.aerolinea(f), String(f['# DE VUELO'] ?? ''),
                    aIso(f.FECHA) ? ddmmaaaa(aIso(f.FECHA)) : String(f.FECHA ?? ''),
                    String(f['TIPO DE MANIFIESTO'] ?? ''), String(f['DESTINO / ORIGEN'] ?? ''),
                    f.cierre_es_carga_reportado ? 'Carga' : 'Pasajeros', String(f['CAPTURÓ'] ?? '')
                ]));
        };
        lista('Lo nuevo que entra pero el SWEAR no cuenta', r.nuevo.noCuentan);
        lista('Lo nuevo: revisar antes de confirmar', r.nuevo.revisar);
    }

    /** Libro de la ampliación: Resumen, lo nuevo y lo ya cerrado por segmento, y ajustes nuevos. */
    async function armarLibroAmpliacion(ExcelJS, r, { exportarHoja, aerolinea, titulo, notas }) {
        const wb = new ExcelJS.Workbook();
        const resumen = wb.addWorksheet('Resumen');
        const meta = { titulo, notas: notas || [], aerolinea: aerolinea || (f => String(f.cierre_aerolinea_reportada || f.AEROLINEA || '')) };
        const hojas = async (a, prefijo) => {
            if (!a.cuentan.length) return;
            const rows = a.cuentan.map(f => ({ ...f, 'TIPO DE OPERACIÓN': esInternacional(f['TIPO DE OPERACIÓN']) ? 'Internacional' : 'Nacional' }));
            const base = { rows, soloRecibidos: false, sinHojaInformativos: true };
            if (a.pasajeros) await exportarHoja('pax', wb, { ...base, sheetName: `${prefijo} - Pasajeros` });
            if (a.carga) await exportarHoja('carga', wb, { ...base, sheetName: `${prefijo} - Carga` });
        };
        await hojas(r.nuevo, 'Nuevo');
        await hojas(r.cerrado, 'Ya cerrado');
        if (r.nuevo.ajustes.length) escribirAjustes(wb.addWorksheet('Ajustes nuevos'), r.nuevo.ajustes, meta);
        escribirResumenAmpliacion(resumen, r, meta);
        return wb;
    }

    /** El Excel de "Editar cerrado": lo ya cerrado, lo nuevo y cómo quedaría. */
    async function descargarAmpliacion(foto, objetivos) {
        if (enCurso || !foto) return false;
        const dep = dependencias();
        if (!dep) return false;
        enCurso = true;
        try {
            if (typeof root._ensureConciAirlineCatalog === 'function') {
                try { await root._ensureConciAirlineCatalog(); } catch (_) { /* se usa lo capturado */ }
            }
            const r = analizarAmpliacion(foto, objetivos, { ...dep, rutaOperacion: rutaOperacionDeLaPagina() });
            const fecha = ddmmaaaa(String(foto.fecha_corte).slice(0, 10));
            const hora = horaLocal(foto.instante);
            const tipo = TIPO_TEXTO[foto.tipo] ? foto.tipo : 'ambos';
            const parcial = Object.values(r.sel.porTipo).filter(t => !t.todo);
            const notas = [
                `Lista del cierre congelada a las ${hora} (descargada el ${ahoraTexto()}). Lo nuevo entra al cierre del ${fecha}, con la misma fecha de corte.`,
                parcial.length
                    ? 'Hasta una cantidad: entran los primeros manifiestos de la lista en orden de captura, sin saltarse ninguno. Los ajustes pendientes de ese tipo quedan para el siguiente cierre.'
                    : 'Entra todo lo pendiente de la lista.',
                'Si algo de lo nuevo se edita o se elimina antes de confirmar, no se amplía nada y pide actualizar la lista.'
            ];
            const wb = await armarLibroAmpliacion(root.ExcelJS, r, {
                exportarHoja: root.conciExportExcel,
                aerolinea: f => String(f.cierre_aerolinea_reportada || (typeof dep.P.nombreAerolinea === 'function' ? dep.P.nombreAerolinea(f.AEROLINEA) : f.AEROLINEA) || ''),
                titulo: `Editar Cierre de Subsecretaría ${TIPO_TEXTO[tipo]}: ${fecha}`,
                notas
            });
            const buf = await wb.xlsx.writeBuffer();
            root.saveAs(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
                `Editar_Cierre_${TIPO_ARCHIVO[tipo]}_${fecha.replace(/\//g, '-')}_lista_${hora.replace(':', '')}.xlsx`);
            return true;
        } catch (err) {
            alert(`No se pudo descargar el Excel: ${err && err.message ? err.message : err}`);
            return false;
        } finally {
            enCurso = false;
        }
    }

    async function exportarLoteCierre() {
        if (enCurso) return;
        const avisar = (msg, tipo) => { if (typeof root.showNotification === 'function') root.showNotification(msg, tipo); };
        const dep = dependencias();
        if (!dep) return;
        const { P, C } = dep;
        enCurso = true;
        try {
            avisar('Leyendo los manifiestos que entrarán al próximo cierre…', 'info');
            let client = root.supabaseClient;
            if (!client && typeof root.ensureSupabaseClient === 'function') client = await root.ensureSupabaseClient();
            if (!client) throw new Error('No hay conexión con la base de datos.');
            // Nombres y colores de aerolíneas, y cuáles son mixtas, como en el SWEAR.
            if (typeof root._ensureConciAirlineCatalog === 'function') {
                try { await root._ensureConciAirlineCatalog(); } catch (_) { /* se usa lo capturado */ }
            }
            const leido = await leerLote(client);
            if (!leido.filas.length && !leido.ajustes.length) {
                alert('No hay manifiestos por cerrar: el próximo Cierre de Subsecretaría está vacío.');
                return;
            }
            const a = analizar(leido, { P, C, rutaOperacion: rutaOperacionDeLaPagina() });
            await guardarLibro(a, P, `Proximo_Cierre_Subsecretaria_${ddmmaaaa(a.fechaCorte).replace(/\//g, '-')}.xlsx`);
            avisar(`Cierre del ${ddmmaaaa(a.fechaCorte)}: ${a.totalLote} manifiestos descargados.`, 'success');
        } catch (err) {
            alert(`No se pudo descargar el lote del cierre: ${err && err.message ? err.message : err}`);
        } finally {
            enCurso = false;
        }
    }

    const api = {
        clasificar, numeroSeguro, prepararLote, filasDeAjustes, filasCargaMixta, filasCargaMixtaServidor, motivoNoCuenta, revisar,
        cifrasDelDia, analizar, leerLote, totalesDelLote, armarLibro, exportarLoteCierre,
        leidoDeFoto, analizarFoto, descargarFoto,
        ordenLista, cuantosHasta, seleccionAmpliacion, analizarAmpliacion, hayPendienteAmpliacion, sumarCifras, armarLibroAmpliacion, descargarAmpliacion
    };
    root.ConciExportLoteCierre = api;
    root.conciExportLoteCierre = exportarLoteCierre;
    if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
