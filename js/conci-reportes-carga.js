/* ==========================================================================
   Reportes > Carga
   --------------------------------------------------------------------------
   Los cuatro reportes de carga y la presentación que hasta ahora se armaban a
   mano en "BASE DE CARGA 2026" y "PRESENTACIÓN CARGA", reproducidos sobre lo
   capturado en Conciliación Manifiestos. Las fórmulas salieron de las nueve
   tablas dinámicas del libro.

   El libro parte la carga en cuatro campos:

       IMPORTACIÓN              llegada internacional
       EXPORTACIÓN              salida internacional
       KGS CARGA LLEGADA NLU    llegada nacional
       KG. DE CARGA SALIDA NLU  salida nacional

   Aquí no hace falta inventarlos: la tabla ya guarda KGS. DE CARGA NACIONAL y
   KGS. DE CARGA INTERNACIONAL, así que cruzándolos con TIPO DE MANIFIESTO se
   obtienen los cuatro exactos. Derivarlos de TIPO DE OPERACIÓN habría sido un
   error: en el libro hay 137 salidas internacionales cuya carga está anotada
   como nacional y 54 manifiestos que llevan las dos cosas a la vez.

   Los reportes:

     SUBSECRETARÍA  filtra por Cierre Subsecretaria, igual que el de pasajeros:
                    la columna del día pedido y la del día anterior, que puede
                    caer en el mes previo. Operaciones = cuenta de
                    AEROLINEA cruzando LLEGADA/SALIDA contra NACIONAL/
                    INTERNACIONAL. Toneladas = kilos entre mil, y el entero se
                    reparte de modo que nacional + internacional cuadre con el
                    total redondeado, que es lo que el libro hace a mano en su
                    renglón "REDONDEO".

     HOJA 1         por AEROLINEA: operaciones y carga en toneladas. El libro
                    trunca a dos decimales —TRUNC, no ROUND— para que la suma
                    de las partes nunca pase del total real.

     HOJA 2         las mismas cifras en tarjetas, que es la maqueta de la
                    presentación.

     REPORTE CARGA  la hoja del mismo nombre: concentrado del año por mes de
                    FECHA. Carga internacional y nacional en kilos (llegada,
                    salida, subtotal) y el total en toneladas; operaciones
                    internacionales y nacionales. No considera operaciones
                    mixtas: sus kilos sí cuentan, sus operaciones no.

     PRESENTACIÓN   réplica de la baraja: portada, resumen de la terminal,
                    tarjetas por modalidad, totales y los catálogos.
   ========================================================================== */
(function () {
    'use strict';

    // Fuente reportable, no la tabla viva. Ver supabase/migrations/053_…:
    //   · fila legacy o abierta  → la fila viva, igual que siempre;
    //   · fila ya cerrada        → SIEMPRE su snapshot, para que el reporte de
    //                              carga y la presentación de un periodo ya
    //                              cerrado no cambien al regenerarse;
    //   · ajuste aplicado        → DOS filas sintéticas, _signo −1 con los
    //                              kilos anteriores y _signo +1 con los nuevos,
    //                              ambas fechadas en "CIERRE SUBSECRETARIA" con
    //                              el corte que las aplicó.
    // Por eso este archivo multiplica por _signo tanto los kilos como el conteo
    // de operaciones: una corrección de carga no inventa un vuelo (−1 +1 = 0) y
    // una reclasificación nacional↔internacional mueve la operación de bucket.
    const TABLA = 'v_conciliacion_manifiestos_reportable';
    const PAGINA = 1000;
    // Páginas de la RPC reportable (ver descargar).
    const PAGINA_RPC = 5000;

    const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
        'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
    const MES_CORTO = ['Ene.', 'Feb.', 'Mar.', 'Abr.', 'May.', 'Jun.',
        'Jul.', 'Ago.', 'Sep.', 'Oct.', 'Nov.', 'Dic.'];

    /* El catálogo de aerolíneas de la presentación —su orden, modalidad y
       logotipo—, el arrendamiento húmedo y la línea base histórica viven en
       js/conci-carga-catalogo.js; el armado del .pptx, en
       js/conci-presentacion-carga.js. */
    const CAT = () => window.ConciCargaCatalogo;

    let cache = null;
    let cacheEpoch = 0;
    let reporteActivo = 'subsecretaria';
    let ultimo = null;

    // La caché sólo compara la fecha pedida, así que por sí sola sobreviviría a
    // un cierre, a una corrección o a cualquier captura: el reporte se
    // regeneraría con las filas de antes. Quien escribe en Manifiestos emite
    // este evento tras confirmar la escritura (script.js y
    // js/conci-cierre-subsecretaria.js), y aquí se tira la caché. Se conserva
    // el resto del tiempo: lo que no puede es sobrevivir a una modificación.
    window.addEventListener('conciliacion:manifiestos-cambiaron', () => { cache = null; });
    window.addEventListener('conciliacion:manifiestos-cambiaron', () => { cacheEpoch++; });

    /* ── utilidades ─────────────────────────────────────────────────────── */

    const el = id => document.getElementById(id);
    const valorNumerico = n => {
        if (typeof n === 'number') return Number.isFinite(n) ? n : 0;
        const limpio = String(n ?? '').trim().replace(/\s/g, '').replace(/,/g, '');
        if (!limpio) return 0;
        const v = Number(limpio);
        return Number.isFinite(v) ? v : 0;
    };
    const entero = n => Math.round(valorNumerico(n)).toLocaleString('es-MX');
    const dosDec = n => valorNumerico(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    function escapar(texto) {
        return String(texto ?? '').replace(/[&<>"']/g, c => (
            { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
        ));
    }

    function aIso(valor) {
        if (valor === null || valor === undefined) return '';
        if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
            return `${valor.getFullYear()}-${String(valor.getMonth() + 1).padStart(2, '0')}-${String(valor.getDate()).padStart(2, '0')}`;
        }
        const txt = String(valor).trim();
        if (!txt) return '';
        const iso = txt.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
        const dmy = txt.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
        if (dmy) {
            let [, d, m, a] = dmy;
            if (a.length === 2) a = '20' + a;
            return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        }
        return '';
    }

    const cuentaSiHay = valor => String(valor ?? '').trim() !== '';

    function normaliza(texto) {
        return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
    }

    const esLlegada = t => /LLEG|ARR/.test(normaliza(t));
    const esSalida = t => /SAL|DEP/.test(normaliza(t));
    const esInternacional = o => /INTERNACIONAL/.test(normaliza(o));

    const dosDigitos = n => String(n).padStart(2, '0');

    /** AAAA-MM-DD de hoy, en la hora local. */
    function hoyIso() {
        const h = new Date();
        return `${h.getFullYear()}-${dosDigitos(h.getMonth() + 1)}-${dosDigitos(h.getDate())}`;
    }
    /**
     * Hasta qué cierre se leen los manifiestos: hoy, o la fecha pedida si es
     * posterior. Los acumulados del oficio parten del saldo oficial y para
     * llevarlo a la fecha pedida hace falta lo cerrado hasta esa fecha del
     * saldo; los reportes por FECHA siguen con lo cerrado hasta la fecha
     * pedida (agregar() lo filtra).
     */
    const corteDeLectura = fechaIso => (fechaIso > hoyIso() ? fechaIso : hoyIso());
    const diasDelMes = (a, m) => new Date(a, m, 0).getDate();
    /** AAAA-MM-DD del día anterior, cruzando mes y año. */
    function diaAnterior(iso) {
        const [a, m, d] = iso.split('-').map(Number);
        const f = new Date(a, m - 1, d - 1);
        return `${f.getFullYear()}-${dosDigitos(f.getMonth() + 1)}-${dosDigitos(f.getDate())}`;
    }

    function fechaLarga(iso) {
        const [a, m, d] = iso.split('-').map(Number);
        return `${dosDigitos(d)}/${dosDigitos(m)}/${a}`;
    }

    /** Nombre comercial, del mismo catálogo que pinta la tabla de Manifiestos. */
    function nombreAerolinea(valor) {
        const bruto = String(valor ?? '').trim();
        if (!bruto) return '';
        try {
            const meta = typeof window._conciResolveAirlineMeta === 'function'
                ? window._conciResolveAirlineMeta(bruto) : null;
            if (meta && meta.name) return String(meta.name).toUpperCase();
        } catch (_) { /* sin catálogo se queda lo capturado */ }
        return bruto.toUpperCase();
    }

    /** Código IATA que el catálogo de la tabla le conoce a lo capturado. */
    function iataDe(valor) {
        try {
            const meta = typeof window._conciResolveAirlineMeta === 'function'
                ? window._conciResolveAirlineMeta(String(valor ?? '').trim()) : null;
            return meta && meta.iata ? String(meta.iata).toUpperCase() : '';
        } catch (_) { return ''; }
    }

    /**
     * Aerolíneas de operación mixta (pasajeros y carga). En el Reporte de
     * Carga sus kilos cuentan y sus operaciones no: es la nota del libro y así
     * sale el concentrado mensual de Estadística. Las marca el catálogo de la
     * presentación; si no cargó, la lista de su diapositiva 8.
     */
    const MIXTAS = new Set(['AEROMEXICO', 'CONVIASA', 'MEXICANA', 'VIVA AEROBUS', 'VOLARIS']);
    // En el oficio a la Subsecretaría las mixtas dejaron de contar como
    // operación desde el cierre del 14/09/2026 (hasta el 12/09 sí contaban,
    // según la hoja Subsecretaría del libro). Sus kilos cuentan siempre.
    const OFICIO_SIN_MIXTAS_DESDE = '2026-09-14';
    function esMixta(nombre, iata) {
        const C = CAT();
        const entrada = C && typeof C.entradaDe === 'function' ? C.entradaDe(nombre, iata) : null;
        return entrada ? entrada.grupo === 'mixta' : MIXTAS.has(normaliza(nombre));
    }

    /**
     * Reparte un total de toneladas en dos enteros que sumen el total
     * redondeado. El libro lo hace a mano en su renglón "REDONDEO": toma la
     * parte entera de cada lado y suma 1 al que arrastra el decimal mayor.
     */
    function repartirEnteros(nacional, internacional) {
        const total = Math.round(nacional + internacional);
        const baseNac = Math.floor(nacional);
        const baseInt = Math.floor(internacional);
        let sobra = total - baseNac - baseInt;
        const nac = { valor: baseNac, frac: nacional - baseNac };
        const int = { valor: baseInt, frac: internacional - baseInt };
        // Se reparte de mayor a menor fracción; con dos lados basta una vuelta.
        const orden = nac.frac >= int.frac ? [nac, int] : [int, nac];
        for (const lado of orden) {
            if (sobra <= 0) break;
            lado.valor++;
            sobra--;
        }
        return { nacional: nac.valor, internacional: int.valor, total };
    }

    /* ── columnas ───────────────────────────────────────────────────────── */

    function detectarColumnas(fila) {
        const claves = Object.keys(fila || {});
        const buscar = re => claves.find(c => re.test(normaliza(c))) || null;
        return {
            cierre: buscar(/^CIERRE\s+SUBSECRETARIA/),
            fecha: buscar(/^FECHA$/) || buscar(/(^|\s)FECHA(\s|$)/),
            tipo: buscar(/TIPO\s+DE\s+MANIF/),
            operacion: buscar(/TIPO\s+DE\s+OPERACION/),
            aerolinea: buscar(/AEROLINEA|AIRLINE/),
            cargaNac: buscar(/CARGA\s+NACIONAL/),
            cargaInt: buscar(/CARGA\s+INTERNACIONAL/),
            cargaTotal: buscar(/CARGA\s+TOTAL/) || buscar(/^KGS\.?\s+DE\s+CARGA$/),
            portal: claves.find(c => c === '_portal_flight_date') || null,
            // Metadatos de la vista reportable (nombre exacto: son columnas del
            // sistema, no capturas). Sin la migración 053 no existen y cada
            // fila cuenta con signo +1, el comportamiento de siempre.
            signo: claves.find(c => c === '_signo') || null,
            esAjuste: claves.find(c => c === '_es_ajuste') || null,
            uid: claves.find(c => c === '_uid') || null,
            esCargaReportado: claves.find(c => c === 'cierre_es_carga_reportado') || null,
            aerolineaReportada: claves.find(c => c === 'cierre_aerolinea_reportada') || null,
            // Carga mixta (migración 074): kilos de un manifiesto de pasajeros
            // que tomó un cierre de carga. Suman kilos, nunca operación.
            cargaMixta: claves.find(c => c === '_carga_mixta') || null
        };
    }

    /* ── datos ──────────────────────────────────────────────────────────── */

    function cliente() {
        const c = window.supabaseClient;
        if (!c) throw new Error('No hay conexión con la base de datos.');
        return c;
    }

    const filasDe = r => Array.isArray(r.data) ? r.data : (Array.isArray(r.data?.filas) ? r.data.filas : []);
    const funcionNoExiste = e => /PGRST202|42883/.test(String(e?.code || ''))
        || /could not find the function|does not exist/i.test(String(e?.message || ''));

    // Lectura ligera y por cursor (migración 057); si la base aún no la tiene,
    // la de siempre por páginas. Ver leerReportable en conci-reportes-pasajeros.js.
    async function leerReportable(client, hastaIso, avisar) {
        const filas = [];
        let despues = '';
        for (;;) {
            const respuesta = await client.rpc('conciliacion_reporte_reportable_pagina',
                { p_hasta: hastaIso, p_despues: despues, p_limite: PAGINA_RPC });
            if (respuesta.error) {
                if (!filas.length && funcionNoExiste(respuesta.error)) return leerReportableCompleto(client, hastaIso, avisar);
                throw respuesta.error;
            }
            const pagina = filasDe(respuesta);
            filas.push(...pagina);
            if (avisar) avisar(filas.length);
            const ultimo = pagina.length ? pagina[pagina.length - 1]._uid : null;
            if (pagina.length < PAGINA_RPC || !ultimo) break;
            despues = ultimo;
        }
        return filas;
    }

    async function leerReportableCompleto(client, hastaIso, avisar) {
        const filas = [];
        for (let desde = 0; ; ) {
            const consulta = client.rpc('conciliacion_reporte_reportable', { p_hasta: hastaIso });
            const paginada = consulta && typeof consulta.range === 'function';
            const respuesta = await (paginada ? consulta.range(desde, desde + PAGINA_RPC - 1) : consulta);
            if (respuesta.error) throw respuesta.error;
            const pagina = filasDe(respuesta);
            filas.push(...pagina);
            if (avisar) avisar(filas.length);
            if (!paginada || !pagina.length) break;
            desde += pagina.length;
        }
        return filas;
    }

    async function descargar(hastaIso, avisar) {
        // Los ajustes de la Conciliación del mes antes de calcular nada.
        const S = window.ConciSaldosOficio;
        if (S && typeof S.cargarAjustesMes === 'function') await S.cargarAjustesMes();
        if (cache && cache.hasta === hastaIso && cache.epoch === cacheEpoch) return cache;
        const client = cliente();
        const epoch = cacheEpoch;
        if (typeof client.rpc === 'function') {
            const filasRpc = await leerReportable(client, hastaIso, avisar);
            const resultadoRpc = { hasta: hastaIso, filas: filasRpc, columnas: detectarColumnas(filasRpc[0] || {}), epoch };
            if (epoch === cacheEpoch) cache = resultadoRpc;
            return resultadoRpc;
        }
        const muestra = await client.from(TABLA).select('*').limit(1);
        if (muestra.error) throw muestra.error;
        if (!muestra.data || !muestra.data.length) {
            const vacio = { hasta: hastaIso, filas: [], columnas: detectarColumnas({}), epoch };
            if (epoch === cacheEpoch) cache = vacio;
            return vacio;
        }
        const columnas = detectarColumnas(muestra.data[0]);
        const pedidas = [...new Set(Object.values(columnas).filter(Boolean))];
        const select = pedidas.map(c => `"${c}"`).join(',');

        const filas = [];
        // Orden total y estable para paginar con .range(): una fila sintética
        // de ajuste comparte "id" con su manifiesto, así que ordenar por id se
        // saltaría o duplicaría filas en los bordes de página. _uid es único.
        const orden = columnas.uid || 'id';
        let ultimo = null;
        for (let desde = 0; ; desde += PAGINA) {
            let q = client.from(TABLA).select(select).order(orden, { ascending: true });
            if (ultimo !== null && typeof q.gt === 'function') q = q.gt(orden, ultimo).limit(PAGINA);
            else if (ultimo !== null) q = q.range(desde, desde + PAGINA - 1); // clientes antiguos sin cursor
            else if (typeof q.limit === 'function') q = q.limit(PAGINA);
            else q = q.range(desde, desde + PAGINA - 1); // compatibilidad con clientes antiguos
            const { data, error } = await q;
            if (error) throw error;
            const pagina = (data || []).filter(fila => {
                const cierre = aIso(columnas.cierre ? fila[columnas.cierre] : '');
                if (cierre) return cierre <= hastaIso;
                const vuelo = aIso(columnas.portal ? fila[columnas.portal] : '') || aIso(columnas.fecha ? fila[columnas.fecha] : '');
                return !vuelo || vuelo <= hastaIso;
            });
            filas.push(...pagina);
            if (data?.length) ultimo = data[data.length - 1][orden];
            if (avisar) avisar(filas.length);
            if (!data || data.length < PAGINA) break;
        }
        const resultado = { hasta: hastaIso, filas, columnas, epoch };
        if (epoch === cacheEpoch) cache = resultado;
        return resultado;
    }

    /* ── agregación ─────────────────────────────────────────────────────── */

    const cubo = () => ({ kg: 0, ops: 0 });
    const cuadro = () => ({
        LLEGADA: { NACIONAL: cubo(), INTERNACIONAL: cubo() },
        SALIDA: { NACIONAL: cubo(), INTERNACIONAL: cubo() }
    });

    /**
     * Una pasada llena los cuatro reportes y la presentación. Cada fila aporta
     * sus kilos al carril que le toca —llegada o salida, nacional o
     * internacional— y una operación si trae aerolínea.
     */
    function agregar(datos, fechaIso) {
        const { filas, columnas } = datos;
        const [anio, mes] = fechaIso.split('-').map(Number);
        const prefijoAnio = fechaIso.slice(0, 4);

        // Dos cierres, como el de pasajeros: el del día pedido y el del día
        // anterior, que puede caer en el mes previo.
        const anioSub = anio;
        const mesSub = mes;
        const cierres = { anterior: diaAnterior(fechaIso), actual: fechaIso };
        // Los acumulados parten del saldo oficial (js/conci-saldos-oficio.js),
        // como en el de pasajeros: la columna auxiliar de su fecha da cuánto
        // le falta a la base.
        // Hay varios saldos; cada columna usa el suyo (ConciSaldosOficio.vigente).
        // datos.sinSaldos: sólo las filas, sin oficios (lo nuevo de un cierre editado).
        const saldos = !datos.sinSaldos && window.ConciSaldosOficio && window.ConciSaldosOficio.carga ? window.ConciSaldosOficio : null;
        if (saldos) for (const s of cortesDeSaldo(saldos)) cierres[`saldo ${s.fecha}`] = s.fecha;

        const sub = {};
        for (const clave of Object.keys(cierres)) {
            sub[clave] = {};
            for (const alcance of ['dia', 'mes', 'anio', 'historico']) sub[clave][alcance] = cuadro();
        }
        const kgPorCierre = new Map();                 // cierre → kilos del día

        const porAerolinea = new Map();               // Hoja 1 y Hoja 2
        const porMes = Array.from({ length: 12 }, () => ({
            impKg: 0, expKg: 0, nacLlegadaKg: 0, nacSalidaKg: 0,
            opsIntLlegada: 0, opsIntSalida: 0, opsNacLlegada: 0, opsNacSalida: 0
        }));                                           // REPORTE CARGA
        const mixtas = new Map();                      // aerolínea → ¿mixta?
        const anioActual = { ops: 0, kg: 0 };          // presentación
        const delDia = { ops: 0, kg: 0 };
        let descartadosPax = 0;
        let invalidos = 0;

        for (const fila of filas) {
            // Estos son los reportes de carga: los de pasajeros no entran.
            const congelada = columnas.esCargaReportado
                && fila[columnas.esCargaReportado] !== null
                && fila[columnas.esCargaReportado] !== undefined;
            const esCargo = congelada
                ? (fila[columnas.esCargaReportado] === true || fila[columnas.esCargaReportado] === 'true')
                : (typeof window._conciRowIsCargo === 'function'
                    && window._conciRowIsCargo(fila, columnas.operacion, columnas.aerolinea));
            if (!esCargo) {
                descartadosPax++;
                continue;
            }

            const tipo = columnas.tipo ? fila[columnas.tipo] : '';
            const llegada = esLlegada(tipo);
            const salida = esSalida(tipo);
            if (!llegada && !salida) continue;

            const operacion = columnas.operacion ? fila[columnas.operacion] : '';
            const bruto = String(columnas.aerolinea ? fila[columnas.aerolinea] : '').trim();
            // +1 para una fila normal; −1 / +1 para las dos contribuciones de
            // un ajuste aplicado. opDelta es el mismo signo, y 0 si la fila no
            // cuenta como operación (sin AEROLINEA), igual que en el libro.
            const signo = columnas.signo ? (Number(fila[columnas.signo]) || 1) : 1;
            const esCargaMixta = columnas.cargaMixta
                ? (fila[columnas.cargaMixta] === true || fila[columnas.cargaMixta] === 'true')
                : false;
            const opDelta = cuentaSiHay(bruto) && !esCargaMixta ? signo : 0;
            const esAjuste = columnas.esAjuste
                ? (fila[columnas.esAjuste] === true || fila[columnas.esAjuste] === 'true')
                : false;

            let nacKg = valorNumerico(columnas.cargaNac ? fila[columnas.cargaNac] : 0);
            let intKg = valorNumerico(columnas.cargaInt ? fila[columnas.cargaInt] : 0);
            const revisarNumero = valor => {
                const txt = String(valor ?? '').trim();
                return !txt || Number.isFinite(Number(txt.replace(/\s/g, '').replace(/,/g, '')));
            };
            if (!revisarNumero(columnas.cargaNac ? fila[columnas.cargaNac] : '')
                || !revisarNumero(columnas.cargaInt ? fila[columnas.cargaInt] : '')
                || (columnas.cargaTotal && !revisarNumero(fila[columnas.cargaTotal]))) {
                invalidos++;
                continue;
            }
            // Captura vieja: solo el total. Se atribuye por tipo de operación,
            // que es lo único que hay para decidir de qué lado va.
            if (!nacKg && !intKg && columnas.cargaTotal) {
                const total = valorNumerico(fila[columnas.cargaTotal]);
                if (esInternacional(operacion)) intKg = total; else nacKg = total;
            }
            // El signo se aplica DESPUÉS de resolver el reparto nacional /
            // internacional, para que la atribución siga siendo la misma en la
            // contribución negativa y en la positiva.
            nacKg *= signo;
            intKg *= signo;
            const kg = nacKg + intKg;

            const aerolinea = columnas.aerolineaReportada && fila[columnas.aerolineaReportada]
                ? String(fila[columnas.aerolineaReportada]).trim().toUpperCase()
                : nombreAerolinea(bruto);
            const esFilaMixta = () => {
                if (!mixtas.has(aerolinea)) mixtas.set(aerolinea, esMixta(aerolinea, iataDe(bruto)));
                return mixtas.get(aerolinea);
            };

            // ── Subsecretaría: por Cierre Subsecretaria ──
            const cierre = aIso(columnas.cierre ? fila[columnas.cierre] : '');
            if (cierre) {
                const carril = llegada ? 'LLEGADA' : 'SALIDA';
                const opsOficio = cierre >= OFICIO_SIN_MIXTAS_DESDE && opDelta && esFilaMixta() ? 0 : opDelta;
                // En el cierre, los kilos van del lado de su COLUMNA (nacional o
                // internacional) y la operación del lado de TIPO DE OPERACIÓN,
                // como el oficio: el Estafeta 615 SALIDA es internacional pero
                // deja su carga en Mérida (columna nacional); el 10/12/2026 el
                // oficio dio 98 / 2,343 t así, y por tipo de operación habría
                // dado 69 / 2,372.
                const subNac = nacKg;
                const subInt = intKg;
                const delDiaKg = kgPorCierre.get(cierre) || { nac: 0, int: 0, opsNac: 0, opsInt: 0 };
                delDiaKg.nac += subNac;
                delDiaKg.int += subInt;
                if (esInternacional(operacion)) delDiaKg.opsInt += opsOficio;
                else delDiaKg.opsNac += opsOficio;
                kgPorCierre.set(cierre, delDiaKg);
                for (const clave of Object.keys(cierres)) {
                    const corte = cierres[clave];
                    if (cierre > corte) continue;
                    const suma = alcance => {
                        const c = sub[clave][alcance][carril];
                        c.NACIONAL.kg += subNac;
                        c.INTERNACIONAL.kg += subInt;
                        // El libro cuenta AEROLINEA, y la operación cae del
                        // lado que diga TIPO DE OPERACIÓN, no de los kilos.
                        if (esInternacional(operacion)) c.INTERNACIONAL.ops += opsOficio;
                        else c.NACIONAL.ops += opsOficio;
                    };
                    suma('historico');
                    if (cierre.slice(0, 4) === corte.slice(0, 4)) suma('anio');
                    if (cierre.slice(0, 7) === corte.slice(0, 7)) suma('mes');
                    if (cierre === corte) suma('dia');
                }
            }

            // ── Hoja 1, Hoja 2, Reporte de Carga y presentación: por FECHA ──
            //
            // Aquí se PARAN las contribuciones sintéticas de un ajuste, igual
            // que en el reporte de pasajeros y por la misma razón: un ajuste
            // corrige un manifiesto YA CERRADO, de una fecha cuyo informe ya se
            // emitió. Dejarlo entrar reescribiría la Hoja 1, la Hoja 2, el
            // Reporte de Carga y la presentación de un periodo ya reportado. El
            // ajuste se cobra en el oficio de SUBSECRETARÍA del corte que lo
            // consumió (bloque de arriba, agrupado por CIERRE SUBSECRETARIA).
            //
            // Las filas normales de un periodo cerrado vienen del snapshot, así
            // que estos bloques ven exactamente lo que se reportó.
            if (esAjuste) continue;

            // Se lee hasta hoy (los saldos del oficio lo necesitan), pero estos
            // reportes van con lo cerrado hasta la fecha pedida: el concentrado
            // de un mes aún sin validar no incluye lo cerrado después.
            if (cierre && cierre > fechaIso) continue;

            // Como en el libro de carga: sólo lo cerrado. Su Hoja 1, su REPORTE
            // CARGA y su presentación no cuentan los renglones todavía sin
            // CIERRE SUBSECRETARIA (libro del 27/11: noviembre por FECHA con
            // cierre = 28,180,007.88 kg de importación; con los 33 sin cierre
            // serían 28,989,301.88). Las Plantillas de pasajeros sí los cuentan.
            if (!cierre) continue;

            const fecha = aIso(columnas.fecha ? fila[columnas.fecha] : '');
            if (!fecha || fecha > fechaIso) continue;

            if (fecha.startsWith(prefijoAnio)) {
                if (aerolinea) {
                    const acc = porAerolinea.get(aerolinea) || { kg: 0, ops: 0, iata: iataDe(bruto) };
                    acc.kg += kg;
                    acc.ops += opDelta;
                    porAerolinea.set(aerolinea, acc);
                }
                anioActual.kg += kg;
                anioActual.ops += opDelta;

                const casilla = porMes[Number(fecha.slice(5, 7)) - 1];
                if (casilla) {
                    // Los cuatro campos del libro: IMPORTACIÓN, EXPORTACIÓN,
                    // KGS CARGA LLEGADA NLU y KG. DE CARGA SALIDA NLU.
                    if (llegada) {
                        casilla.impKg += intKg;
                        casilla.nacLlegadaKg += nacKg;
                    } else {
                        casilla.expKg += intKg;
                        casilla.nacSalidaKg += nacKg;
                    }
                    // Operaciones del lado que diga TIPO DE OPERACIÓN, como la
                    // tabla dinámica del libro; las de aerolíneas mixtas no.
                    if (!esFilaMixta()) {
                        const lado = esInternacional(operacion) ? 'Int' : 'Nac';
                        casilla[`ops${lado}${llegada ? 'Llegada' : 'Salida'}`] += opDelta;
                    }
                }
            }

            if (fecha === fechaIso) {
                delDia.kg += kg;
                delDia.ops += opDelta;
            }
        }

        // Toneladas de cada alcance como las suma el oficio: el dato entero de
        // cada día (nacional + internacional cuadrando con el total, renglón
        // "REDONDEO") acumulado día por día, no el total redondeado una vez.
        for (const clave of Object.keys(cierres)) {
            const corte = cierres[clave];
            for (const alcance of ['dia', 'mes', 'anio', 'historico']) {
                sub[clave][alcance].enteras = { nacional: 0, internacional: 0, total: 0 };
            }
            for (const [dia, k] of kgPorCierre) {
                if (dia > corte) continue;
                const e = repartirEnteros(k.nac / 1000, k.int / 1000);
                const suma = alcance => {
                    const t = sub[clave][alcance].enteras;
                    t.nacional += e.nacional;
                    t.internacional += e.internacional;
                    t.total += e.total;
                };
                suma('historico');
                if (dia.slice(0, 4) === corte.slice(0, 4)) suma('anio');
                if (dia.slice(0, 7) === corte.slice(0, 7)) suma('mes');
                if (dia === corte) suma('dia');
            }
        }
        if (saldos) aplicarEnviados(sub, cierres, kgPorCierre, (saldos.enviados && saldos.enviados.carga) || {});
        if (saldos) aplicarSaldos(sub, cierres, saldos);
        if (saldos) aplicarAjustesMes(sub, cierres, saldos);

        return {
            sub, cierres, anioSub, mesSub,
            porAerolinea, porMes, anioActual, delDia,
            anio, mes, fechaIso, descartadosPax, invalidos, totalFilas: filas.length
        };
    }

    /**
     * Días cuyo libro cambió después de enviar el oficio: el día y todo lo que
     * lo acumula llevan el dato ENVIADO (toneladas y operaciones), no el que
     * hoy da el libro. La diferencia de operaciones va en el carril de
     * LLEGADA, como la del saldo.
     */
    function aplicarEnviados(sub, cierres, kgPorCierre, enviados) {
        for (const [dia, enviado] of Object.entries(enviados)) {
            const k = kgPorCierre.get(dia) || { nac: 0, int: 0, opsNac: 0, opsInt: 0 };
            const calculado = repartirEnteros(k.nac / 1000, k.int / 1000);
            const ton = {
                nacional: enviado.ton.nacional - calculado.nacional,
                internacional: enviado.ton.internacional - calculado.internacional
            };
            const ops = { NACIONAL: enviado.ops.nacional - k.opsNac, INTERNACIONAL: enviado.ops.internacional - k.opsInt };
            for (const clave of Object.keys(cierres)) {
                const corte = cierres[clave];
                if (dia > corte) continue;
                const ajusta = alcance => {
                    const b = sub[clave][alcance];
                    b.enteras.nacional += ton.nacional;
                    b.enteras.internacional += ton.internacional;
                    b.enteras.total = b.enteras.nacional + b.enteras.internacional;
                    b.LLEGADA.NACIONAL.ops += ops.NACIONAL;
                    b.LLEGADA.INTERNACIONAL.ops += ops.INTERNACIONAL;
                };
                ajusta('historico');
                if (dia.slice(0, 4) === corte.slice(0, 4)) ajusta('anio');
                if (dia.slice(0, 7) === corte.slice(0, 7)) ajusta('mes');
                if (dia === corte) ajusta('dia');
            }
        }
    }

    /**
     * Ajusta los acumulados al saldo oficial, como el de pasajeros: diferencia
     * = oficio de la fecha del saldo − lo que la base da a esa fecha, aplicada
     * a cada columna en los alcances que comparte con el saldo. Las toneladas
     * se ajustan en enteras (las del oficio) y las operaciones en el carril de
     * LLEGADA: los acumulados sólo se muestran por nacional e internacional.
     */
    function aplicarSaldos(sub, cierres, saldos) {
        // Las diferencias se calculan antes de tocar ninguna columna.
        const ajustes = ['anterior', 'actual'].map(clave => {
            const s = saldoDe(saldos, cierres[clave]);
            return { clave, s, dif: Object.fromEntries(ALCANCES_SALDO.filter(a => s.carga[a]).map(alcance => {
                const oficial = s.carga[alcance];
                const base = sub[`saldo ${s.fecha}`][alcance];
                const t = totales(base);
                return [alcance, {
                    ton: {
                        nacional: oficial.ton.nacional - base.enteras.nacional,
                        internacional: oficial.ton.internacional - base.enteras.internacional
                    },
                    ops: {
                        NACIONAL: oficial.ops.nacional - t.nacional.ops,
                        INTERNACIONAL: oficial.ops.internacional - t.internacional.ops
                    }
                }];
            })) };
        });
        for (const { clave, s, dif } of ajustes) {
            for (const alcance of Object.keys(dif)) {
                if (!saldos.aplica(alcance, cierres[clave], s.fecha)) continue;
                const { ton, ops } = dif[alcance];
                const b = sub[clave][alcance];
                b.enteras.nacional += ton.nacional;
                b.enteras.internacional += ton.internacional;
                b.enteras.total = b.enteras.nacional + b.enteras.internacional;
                b.LLEGADA.NACIONAL.ops += ops.NACIONAL;
                b.LLEGADA.INTERNACIONAL.ops += ops.INTERNACIONAL;
            }
        }
        for (const s of cortesDeSaldo(saldos)) {
            delete sub[`saldo ${s.fecha}`];
            delete cierres[`saldo ${s.fecha}`];
        }
    }

    /**
     * Conciliación del mes (ConciSaldosOficio.deltaAjustes): lo de un mes que
     * se cerró en el siguiente pasa a su mes. Toneladas en enteras (las del
     * oficio) y operaciones en el carril de LLEGADA, como el saldo.
     */
    function aplicarAjustesMes(sub, cierres, saldos) {
        if (typeof saldos.deltaAjustes !== 'function') return;
        for (const clave of ['anterior', 'actual']) {
            if (!cierres[clave] || !sub[clave]) continue;
            const delta = saldos.deltaAjustes(cierres[clave]);
            if (!delta) continue;
            for (const [alcance, d] of Object.entries(delta.carga)) {
                const b = sub[clave][alcance];
                b.enteras.nacional += d.ton.nacional;
                b.enteras.internacional += d.ton.internacional;
                b.enteras.total = b.enteras.nacional + b.enteras.internacional;
                b.LLEGADA.NACIONAL.ops += d.ops.nacional;
                b.LLEGADA.INTERNACIONAL.ops += d.ops.internacional;
            }
        }
    }

    // Saldos de ConciSaldosOficio: la lista y el que usa un corte (con uno
    // solo, como antes de haber varios, ése).
    function cortesDeSaldo(saldos) {
        return Array.isArray(saldos.cortes) && saldos.cortes.length ? saldos.cortes : [saldos];
    }
    function saldoDe(saldos, corteIso) {
        return typeof saldos.vigente === 'function' ? saldos.vigente(corteIso) : cortesDeSaldo(saldos)[0];
    }
    // El día sólo lo trae el oficio de esa misma fecha (el dato tal como se envió).
    const ALCANCES_SALDO = ['dia', 'mes', 'anio', 'historico'];

    /* ── totales derivados ──────────────────────────────────────────────── */

    /** Kilos y operaciones de un cuadro, por lado y en total. */
    function totales(bloque) {
        const t = {
            nacional: cubo(), internacional: cubo(), total: cubo(),
            llegada: cubo(), salida: cubo()
        };
        for (const carril of ['LLEGADA', 'SALIDA']) {
            for (const lado of ['NACIONAL', 'INTERNACIONAL']) {
                const c = bloque[carril][lado];
                const destino = lado === 'NACIONAL' ? t.nacional : t.internacional;
                destino.kg += c.kg; destino.ops += c.ops;
                const carrilT = carril === 'LLEGADA' ? t.llegada : t.salida;
                carrilT.kg += c.kg; carrilT.ops += c.ops;
            }
        }
        t.total.kg = t.nacional.kg + t.internacional.kg;
        t.total.ops = t.nacional.ops + t.internacional.ops;
        return t;
    }

    /** Toneladas del bloque, con el entero repartido como en el libro. */
    function toneladas(bloque) {
        const t = totales(bloque);
        const nac = t.nacional.kg / 1000;
        const int = t.internacional.kg / 1000;
        // Las enteras del oficio: si agregar() ya las sumó día por día (y con
        // el saldo oficial), ésas; si no, el total del bloque repartido.
        const enteras = bloque.enteras ? { ...bloque.enteras } : repartirEnteros(nac, int);
        return { exactas: { nacional: nac, internacional: int, total: nac + int }, enteras };
    }

    /** Filas de la Hoja 1: aerolínea, operaciones y toneladas de presentación.
     *  Se descartan los renglones que un ajuste dejó en cero neto: una
     *  reclasificación de AEROLINEA resta −1 operación y −X kilos del renglón
     *  anterior, y ese renglón fantasma no aporta nada al informe. */
    function filasHoja1(datos) {
        return [...datos.porAerolinea.entries()]
            .filter(([, v]) => v.kg !== 0 || v.ops !== 0)
            .sort((a, b) => a[0].localeCompare(b[0], 'es'))
            .map(([aerolinea, v]) => ({
                aerolinea,
                ops: v.ops,
                kg: v.kg,
                // Redondeo a dos decimales, como la columna "De Presentación"
                // de la Hoja 1 del libro.
                ton: CAT().round2(v.kg)
            }));
    }


    /* ── render: marco común ────────────────────────────────────────────── */

    const NOTA = 'Los valores mostrados son el resultado de los registros de manifiestos recibidos '
        + 'por parte de los prestadores de servicios. Sin embargo, estos datos pueden variar de acuerdo '
        + 'al período de reporte y ajustes realizados por las aerolíneas.';

    function hoja(titulo, subtitulo, cuerpo, ancha) {
        return `
        <div class="conci-rep-hoja${ancha ? ' conci-rep-hoja-ancha' : ''}" id="conci-rep-hoja">
            <div class="conci-rep-logo">
                <img src="images/aifa-logo.png" alt="Aeropuerto Internacional Felipe Ángeles">
            </div>
            <h1 class="conci-rep-h1">${escapar(titulo)}</h1>
            ${subtitulo ? `<p class="conci-rep-actualizacion">${subtitulo}</p>` : ''}
            ${cuerpo}
            <p class="conci-rep-nota"><strong>Nota:</strong> ${NOTA}</p>
        </div>`;
    }

    /* ── Reporte 1: Subsecretaría (carga) ───────────────────────────────── */

    function renderSubsecretaria(datos) {
        const { sub, cierres, anioSub, mesSub } = datos;
        // El acumulado del mes nombra un mes o los dos, según caigan las columnas.
        const corto = iso => MES_CORTO[Number(iso.slice(5, 7)) - 1];
        const mesesDelOficio = corto(cierres.anterior) === corto(cierres.actual)
            ? corto(cierres.actual) : `${corto(cierres.anterior)} / ${corto(cierres.actual)}`;
        const aniosDelOficio = cierres.anterior.slice(0, 4) === cierres.actual.slice(0, 4)
            ? cierres.actual.slice(0, 4) : `${cierres.anterior.slice(0, 4)} / ${cierres.actual.slice(0, 4)}`;

        const dia = sub.actual.dia;
        const tDia = totales(dia);

        const dinamica = `
            <table class="conci-rep-pivote">
                <thead>
                    <tr><th class="conci-rep-pivote-titulo" colspan="4">Cuenta de AEROLINEA</th></tr>
                    <tr><th>Etiquetas de fila</th><th>INTERNACIONAL</th><th>NACIONAL</th><th>Total general</th></tr>
                </thead>
                <tbody>
                    ${['LLEGADA', 'SALIDA'].map(carril => `
                        <tr>
                            <td>${carril}</td>
                            <td class="num">${entero(dia[carril].INTERNACIONAL.ops)}</td>
                            <td class="num">${entero(dia[carril].NACIONAL.ops)}</td>
                            <td class="num">${entero(dia[carril].INTERNACIONAL.ops + dia[carril].NACIONAL.ops)}</td>
                        </tr>`).join('')}
                    <tr class="conci-rep-pivote-total">
                        <td>Total general</td>
                        <td class="num">${entero(tDia.internacional.ops)}</td>
                        <td class="num">${entero(tDia.nacional.ops)}</td>
                        <td class="num">${entero(tDia.total.ops)}</td>
                    </tr>
                </tbody>
            </table>`;

        const kilos = `
            <table class="conci-rep-pivote">
                <thead>
                    <tr><th class="conci-rep-pivote-titulo" colspan="4">Kilogramos del cierre</th></tr>
                    <tr><th>Concepto</th><th>LLEGADA</th><th>SALIDA</th><th>Total general</th></tr>
                </thead>
                <tbody>
                    <tr>
                        <td>Importación / Exportación</td>
                        <td class="num">${entero(dia.LLEGADA.INTERNACIONAL.kg)}</td>
                        <td class="num">${entero(dia.SALIDA.INTERNACIONAL.kg)}</td>
                        <td class="num">${entero(tDia.internacional.kg)}</td>
                    </tr>
                    <tr>
                        <td>Carga nacional NLU</td>
                        <td class="num">${entero(dia.LLEGADA.NACIONAL.kg)}</td>
                        <td class="num">${entero(dia.SALIDA.NACIONAL.kg)}</td>
                        <td class="num">${entero(tDia.nacional.kg)}</td>
                    </tr>
                    <tr class="conci-rep-pivote-total">
                        <td>Total general</td>
                        <td class="num">${entero(tDia.llegada.kg)}</td>
                        <td class="num">${entero(tDia.salida.kg)}</td>
                        <td class="num">${entero(tDia.total.kg)}</td>
                    </tr>
                </tbody>
            </table>`;

        const apartados = [
            ['', 'dia'],
            [`A. Acumulado del mes ${mesesDelOficio}:`, 'mes'],
            [`B. Acumulado en el año ${aniosDelOficio}:`, 'anio'],
            ['C. Acumulado desde el inicio de operaciones AIFA:', 'historico']
        ];

        const bloque = (etiqueta, alcance) => {
            const lados = ['anterior', 'actual'].map(clave => {
                const t = totales(sub[clave][alcance]);
                const ton = toneladas(sub[clave][alcance]);
                return { t, ton };
            });
            const trio = (d, campo) => campo === 'ton'
                ? `<td class="num">${entero(d.ton.enteras.total)}</td>
                   <td class="num">${entero(d.ton.enteras.nacional)}</td>
                   <td class="num">${entero(d.ton.enteras.internacional)}</td>`
                : `<td class="num">${entero(d.t.total.ops)}</td>
                   <td class="num">${entero(d.t.nacional.ops)}</td>
                   <td class="num">${entero(d.t.internacional.ops)}</td>`;
            return `
            ${etiqueta ? `<p class="conci-rep-sub-apartado">${escapar(etiqueta)}</p>` : ''}
            <table class="conci-rep-oficio${alcance === 'dia' ? ' conci-rep-oficio-hoy' : ''}">
                <thead>
                    <tr>
                        <th></th>
                        <th class="conci-rep-oficio-fecha" colspan="3">${fechaLarga(cierres.anterior)}</th>
                        <th class="conci-rep-oficio-fecha" colspan="3">${fechaLarga(cierres.actual)}</th>
                    </tr>
                    <tr>
                        <th></th>
                        <th>Dato</th><th>Nacional</th><th>Internacional</th>
                        <th>Dato</th><th>Nacional</th><th>Internacional</th>
                    </tr>
                </thead>
                <tbody>
                    <tr><td class="rot">a. Carga (ton):</td>${trio(lados[0], 'ton')}${trio(lados[1], 'ton')}</tr>
                    <tr><td class="rot">b. Operaciones:</td>${trio(lados[0], 'ops')}${trio(lados[1], 'ops')}</tr>
                </tbody>
            </table>`;
        };

        const aviso = tDia.total.kg + tDia.total.ops === 0
            ? `<p class="conci-rep-aviso">No hay manifiestos de carga con CIERRE SUBSECRETARIA del
                 ${fechaLarga(cierres.actual)}. Revisa que la captura de ese día esté cerrada.</p>`
            : '';

        const cuerpo = `
            ${aviso}
            <div class="conci-rep-sub-rejilla">
                <div class="conci-rep-sub-izq">
                    <p class="conci-rep-filtro">CIERRE SUBSECRETARÍA <strong>${fechaLarga(cierres.actual)}</strong></p>
                    ${dinamica}
                    ${kilos}
                </div>
                <div class="conci-rep-sub-der">
                    <p class="conci-rep-sub-intro">Se envía la información correspondiente (carga) al:</p>
                    ${apartados.map(([e, a]) => bloque(e, a)).join('')}
                </div>
            </div>`;

        return hoja(`REPORTE DE CARGA A LA SUBSECRETARÍA ${MESES[mesSub - 1]} ${anioSub}`, '', cuerpo, true);
    }

    /* ── Reporte 2: Hoja 1 — numeralia por aerolínea ────────────────────── */

    function renderHoja1(datos) {
        const filas = filasHoja1(datos);
        const totOps = filas.reduce((a, f) => a + f.ops, 0);
        // "Total general" de la tabla dinámica: el total real redondeado, no
        // la suma de los renglones redondeados (libro 27/11: 390,999.04).
        const totTon = CAT().round2(filas.reduce((a, f) => a + f.kg, 0));
        const cuerpo = filas.length
            ? filas.map(f => `
                <tr>
                    <td class="conci-rep-aero">${escapar(f.aerolinea)}</td>
                    <td class="num">${entero(f.ops)}</td>
                    <td class="num">${dosDec(f.ton)}</td>
                </tr>`).join('')
            : '<tr><td colspan="3" class="conci-rep-vacia">Sin manifiestos de carga en el periodo.</td></tr>';

        return hoja(
            `CARGA POR AEROLÍNEA ${datos.anio}`,
            `Fecha de actualización: <strong><u>${fechaLarga(datos.fechaIso)}</u></strong>`,
            `<table class="conci-rep-plantilla conci-rep-p1">
                <thead><tr><th>AEROLÍNEA</th><th>OPERACIONES</th><th>CARGA EN TONELADAS</th></tr></thead>
                <tbody>${cuerpo}</tbody>
                <tfoot>
                    <tr class="conci-rep-fila-total">
                        <td>TOTAL</td>
                        <td class="num"><u>${entero(totOps)}</u></td>
                        <td class="num"><u>${dosDec(totTon)}</u></td>
                    </tr>
                </tfoot>
            </table>`
        );
    }

    /* ── Reporte 3: Hoja 2 — tarjetas con logotipo ─────────────────────── */

    /** Logotipo de una aerolínea fuera del catálogo: el mismo que usa el resto de la app. */
    function logosDeLaApp(nombre) {
        try {
            return typeof window.getAirlineLogoCandidates === 'function'
                ? (window.getAirlineLogoCandidates(nombre) || []) : [];
        } catch (_) { return []; }
    }

    // Una aerolínea nueva sin logotipo todavía: en su lugar, el nombre.
    const LOGO_SIN_ARCHIVO = "this.onerror=null;this.replaceWith(Object.assign(document.createElement('span'),{textContent:this.alt,className:'cc-logo-nombre'}))";

    function tarjetaHtml({ nombre, logos, ops, ton }) {
        const [primero, ...resto] = logos || [];
        const logo = primero
            ? `<img src="${escapar(primero)}" alt="${escapar(nombre)}" loading="lazy"${resto.length
                ? ` data-cands="${escapar(logos.join('|'))}" data-cand-idx="0" onerror="window.handleLogoError && window.handleLogoError(this)"`
                : ` onerror="${LOGO_SIN_ARCHIVO}"`}>`
            : `<span>${escapar(nombre)}</span>`;
        return `<div class="cc-tarjeta" title="${escapar(nombre)}">
                <div class="cc-logo">${logo}</div>
                <dl class="cc-cifras">
                    <dt>No. de operaciones</dt><dd>${escapar(ops)}</dd>
                    <dt>Total de carga en Tn.</dt><dd>${escapar(ton)}</dd>
                </dl>
            </div>`;
    }

    /**
     * La Hoja 2 del libro es la maqueta de las diapositivas 3 a 6: las mismas
     * tarjetas, en los mismos grupos y con el mismo logotipo. Una aerolínea sin
     * operaciones en el periodo lleva 0 en sus cifras (antes iba en blanco).
     */
    function renderHoja2(datos) {
        const modelo = modeloPresentacion(datos);
        const grupos = [3, 4, 5, 6].map(n => `
            <section class="cc-grupo">
                <h2 class="cc-grupo-titulo">${escapar(CAT().TARJETAS[n].titulo)}</h2>
                <div class="cc-tarjetas">${modelo.tarjetas[n].map(t => tarjetaHtml({ ...t, logos: [t.logo] })).join('')}</div>
            </section>`).join('');
        const otras = modelo.sinCatalogo.length ? `
            <section class="cc-grupo">
                <h2 class="cc-grupo-titulo">Otras aerolíneas con manifiestos de carga</h2>
                <p class="conci-rep-aviso">No están en el catálogo de la presentación, así que sus cifras no salen
                    en ninguna tarjeta de la baraja; sí cuentan en los totales.</p>
                <div class="cc-tarjetas">${modelo.sinCatalogo.map(s => tarjetaHtml({
                    nombre: s.nombre, logos: logosDeLaApp(s.nombre),
                    ops: entero(s.ops), ton: dosDec(CAT().round2(s.kg))
                })).join('')}</div>
            </section>` : '';
        return hoja(
            `TARJETAS POR AEROLÍNEA ${datos.anio}`,
            `Fecha de actualización: <strong><u>${fechaLarga(datos.fechaIso)}</u></strong>`,
            grupos + otras,
            true
        );
    }

    /* ── Reporte 4: Reporte de Carga — concentrado del año ──────────────── */

    /**
     * La hoja REPORTE CARGA del libro: arriba los kilos —internacional y
     * nacional, llegada y salida— con el total en toneladas, y su resumen por
     * llegada/salida; abajo las operaciones, con el mismo par de tablas.
     */
    function renderReporteCarga(datos) {
        const { porMes, anio, fechaIso } = datos;
        const kg = { formato: dosDec };
        const ops = { formato: entero };
        const kilosDe = m => m.impKg + m.expKg + m.nacLlegadaKg + m.nacSalidaKg;
        const opsDe = m => m.opsIntLlegada + m.opsIntSalida + m.opsNacLlegada + m.opsNacSalida;
        const toneladas = { titulo: 'CARGA EN TONELADAS', columnas: [{ ...kg, titulo: 'TOTAL', valor: m => kilosDe(m) / 1000 }] };

        // grupos: [{ titulo, columnas: [{ titulo, valor(mes), formato }] }]
        const tabla = (grupos, hay) => {
            const columnas = grupos.flatMap(g => g.columnas);
            const filas = porMes.map((m, i) => {
                const con = hay(m);
                return `<tr${con ? '' : ' class="conci-rep-sin-datos"'}>
                    <td>${MESES[i]}</td>
                    ${columnas.map(c => `<td class="num">${con ? c.formato(c.valor(m)) : '—'}</td>`).join('')}
                </tr>`;
            }).join('');
            const total = columnas.map(c => `<td class="num"><u>${c.formato(porMes.reduce((a, m) => a + c.valor(m), 0))}</u></td>`);
            return `
            <div class="conci-rep-rc-marco">
            <table class="conci-rep-plantilla conci-rep-p2 conci-rep-rc">
                <thead>
                    <tr><th></th>${grupos.map(g => `<th class="conci-rep-banda" colspan="${g.columnas.length}">${g.titulo}</th>`).join('')}</tr>
                    <tr class="conci-rep-subcabecera"><th>MES</th>${columnas.map(c => `<th>${c.titulo}</th>`).join('')}</tr>
                </thead>
                <tbody>${filas}</tbody>
                <tfoot>
                    <tr class="conci-rep-fila-total"><td>TOTAL</td>${total.join('')}</tr>
                </tfoot>
            </table>
            </div>`;
        };
        const lados = (titulo, llegada, salida, formato, suma = 'SUBTOTAL') => ({
            titulo,
            columnas: [
                { ...formato, titulo: 'LLEGADA', valor: llegada },
                { ...formato, titulo: 'SALIDA', valor: salida },
                { ...formato, titulo: suma, valor: m => llegada(m) + salida(m) }
            ]
        });

        const cuerpo = `
            <div class="conci-rep-rc-par">
                ${tabla([
                    lados('CARGA INTERNACIONAL KG', m => m.impKg, m => m.expKg, kg),
                    lados('CARGA NACIONAL KG', m => m.nacLlegadaKg, m => m.nacSalidaKg, kg),
                    toneladas
                ], m => kilosDe(m) !== 0)}
                ${tabla([
                    { titulo: 'CARGA (KG.)', columnas: [
                        { ...kg, titulo: 'LLEGADA', valor: m => m.impKg + m.nacLlegadaKg },
                        { ...kg, titulo: 'SALIDA', valor: m => m.expKg + m.nacSalidaKg }
                    ] },
                    toneladas
                ], m => kilosDe(m) !== 0)}
            </div>
            <div class="conci-rep-rc-par">
                ${tabla([
                    lados('OPERACIONES INTERNACIONALES', m => m.opsIntLlegada, m => m.opsIntSalida, ops),
                    lados('OPERACIONES NACIONALES', m => m.opsNacLlegada, m => m.opsNacSalida, ops),
                    { titulo: '', columnas: [{ ...ops, titulo: 'TOTAL', valor: opsDe }] }
                ], m => opsDe(m) !== 0 || kilosDe(m) !== 0)}
                ${tabla([
                    lados('OPERACIONES', m => m.opsIntLlegada + m.opsNacLlegada, m => m.opsIntSalida + m.opsNacSalida, ops, 'TOTAL')
                ], m => opsDe(m) !== 0 || kilosDe(m) !== 0)}
            </div>
            <p class="conci-rep-aclaracion"><strong>NOTA:</strong> No se consideran operaciones mixtas.</p>`;

        return hoja(
            `REPORTE DE CARGA ${anio}`,
            `Fecha de actualización: <strong><u>${fechaLarga(fechaIso)}</u></strong>`,
            cuerpo,
            true
        );
    }

    /* ── Reporte 5: la presentación ─────────────────────────────────────── */

    const capital = s => s.charAt(0) + s.slice(1).toLowerCase();

    /**
     * Todo lo que lleva la baraja, ya con formato. La misma pieza alimenta la
     * vista en pantalla, la Hoja 2 y el .pptx, así que los tres dicen lo mismo.
     *
     * CARGA <año> va hasta el día anterior al corte y el renglón "Carga <fecha>"
     * es el día del SWEAR: así los suma el libro (27/11: 14,317 + 73 = 14,390;
     * 389,060.31 + 1,938.76 = 390,999.07). Las toneladas por aerolínea se
     * redondean a dos decimales y el total es la suma de las redondeadas.
     */
    /**
     * El renglón "Carga <fecha>" lleva el día del SWEAR (oficio a la
     * Subsecretaría): lo cerrado con CIERRE SUBSECRETARIA de esa fecha, con el
     * dato enviado o el saldo oficial si los hay, no los vuelos cuya FECHA es
     * ese día. Toneladas con dos decimales: las del libro (nacional más
     * internacional), sin la corrección en enteras del oficio. CARGA <año> sigue siendo el total del año
     * (Hoja 1) menos ese día, así el ACUMULADO no cambia.
     */
    function delDiaSwear(datos) {
        const bloque = datos.sub && datos.sub.actual && datos.sub.actual.dia;
        if (!bloque) return null;
        const t = totales(bloque);
        // Las toneladas son las del libro (nacional e internacional con dos
        // decimales), sin la corrección en enteras del oficio: el 14/12 el
        // oficio mandó 1,347 y la presentación original lleva 25.73 +
        // 1,322.05 = 1,347.78, no 1,346.77.
        const dos = kg => Math.round(kg / 10) / 100;
        return { ops: t.total.ops, ton: Math.round((dos(t.nacional.kg) + dos(t.internacional.kg)) * 100) / 100 };
    }

    function modeloPresentacion(datos) {
        const C = CAT();
        const { anio, mes, fechaIso, delDia } = datos;
        // Como la tabla de la Hoja 1 del libro (columnas L-N): toneladas por
        // aerolínea redondeadas a dos decimales, las mixtas con sus operaciones
        // fijas, y el TOTAL como la suma de sus renglones (27/11: 14,390 /
        // 390,999.07).
        const { catalogo, sinCatalogo } = C.cifras(datos.porAerolinea, anio);
        const ton = kg => C.round2(kg);
        const renglones = [...catalogo.values(), ...sinCatalogo];
        const total = {
            ops: renglones.reduce((a, v) => a + v.ops, 0),
            ton: Math.round(renglones.reduce((a, v) => a + ton(v.kg), 0) * 100) / 100
        };
        const dia = delDiaSwear(datos) || { ops: delDia.ops, ton: Math.round(delDia.kg / 10) / 100 };

        const anios = C.BASE_HISTORICA.filter(b => b.anio < anio)
            .map(b => ({ etiqueta: `CARGA ${b.anio}`, ops: b.ops, ton: b.ton }));
        anios.push({ etiqueta: `CARGA ${anio}`, ops: total.ops - dia.ops, ton: Math.round((total.ton - dia.ton) * 100) / 100 });
        const acumulado = {
            ops: anios.reduce((a, x) => a + x.ops, 0) + dia.ops,
            ton: anios.reduce((a, x) => a + x.ton, 0) + dia.ton
        };

        const conteos = C.conteos();
        const texto = {
            MES_ANIO: `${capital(MESES[mes - 1])} ${anio}`,
            DIA: fechaIso.slice(8, 10),
            MES_CORTO_ANIO: `${MES_CORTO[mes - 1]} ${anio}`,
            N_REGULAR: String(conteos.regular),
            N_FLETAMENTO: String(conteos.fletamento),
            N_MIXTA: String(conteos.mixta),
            DIA_FECHA: fechaLarga(fechaIso), DIA_OPS: entero(dia.ops), DIA_TON: dosDec(dia.ton),
            ACUM_OPS: entero(acumulado.ops), ACUM_TON: dosDec(acumulado.ton),
            H1_OPS_TOTAL: entero(total.ops), H1_TON_TOTAL: dosDec(total.ton)
        };
        anios.forEach((x, i) => {
            texto[`ANIO_${i + 1}_ETQ`] = x.etiqueta;
            texto[`ANIO_${i + 1}_OPS`] = entero(x.ops);
            texto[`ANIO_${i + 1}_TON`] = dosDec(x.ton);
        });
        const cifrasDe = nombre => {
            const v = catalogo.get(nombre);
            return v && v.hay ? { ops: entero(v.ops), ton: dosDec(ton(v.kg)) } : { ops: entero(0), ton: dosDec(0) };   // sin operaciones: 0, no en blanco
        };
        // Las de la baraja y, al final, las dadas de alta como carga en el
        // catálogo de la tabla (ConciCargaCatalogo.extras).
        const filas = C.lista().map((a, i) => {
            const c = cifrasDe(a.nombre);
            texto[`H1_OPS_${i + 1}`] = c.ops;
            texto[`H1_TON_${i + 1}`] = c.ton;
            return { nombre: a.nombre, grupo: a.grupo, nueva: !!a.nueva, ...c };
        });
        const porLamina = C.tarjetas();
        const tarjetas = {};
        for (const n of [3, 4, 5, 6]) {
            tarjetas[n] = porLamina[n].nombres.map(nombre => ({ nombre, logo: C.logoDe(nombre), ...cifrasDe(nombre) }));
        }
        return {
            texto, anios: anios.length, filas, tarjetas, sinCatalogo,
            razones: C.razones(), sinLugar: porLamina.sinLugar,
            resumen: { anios, dia, acumulado, total }
        };
    }

    /* Vista en pantalla: cada diapositiva es un lienzo de 10 × 7.5 pulgadas y
       cada pieza se coloca con las coordenadas que tiene en la baraja. Los
       tamaños de letra van en cqw para que escalen con el ancho del lienzo. */
    const RECURSOS = 'images/presentacion-carga/';
    const caja = (x, y, w, h) => `left:${(x * 10).toFixed(3)}%;top:${(y / 7.5 * 100).toFixed(3)}%;`
        + `width:${(w * 10).toFixed(3)}%;height:${(h / 7.5 * 100).toFixed(3)}%`;
    const pt = n => `font-size:${(n * 100 / 720).toFixed(3)}cqw`;
    const img = (src, x, y, w, h) => `<img class="cp-img" src="${RECURSOS}${src}" alt="" style="${caja(x, y, w, h)}">`;
    // Un solo hijo: si el texto, sus <b> y sus <br> quedaran sueltos, cada uno
    // sería un renglón del contenedor flexible y los <br> abrirían líneas en blanco.
    const txt = (x, y, w, h, html, estilo = '') => `<div class="cp-txt" style="${caja(x, y, w, h)};${estilo}">`
        + `<div class="cp-txt-in">${html}</div></div>`;
    const lamina = (n, html) => `<section class="cp-slide" aria-label="Diapositiva ${n}">${html}</section>`;
    const COLOR_ANIO = ['#BC945A', '#691B32', '#245C4F'];
    const COLOR_GRUPO = { regular: '#B4C6E7', mixta: '#C6E0B4', fletamento: '#FFE699' };

    function renderPresentacion(datos) {
        const m = modeloPresentacion(datos);
        const t = m.texto;
        const C = CAT();
        const P = window.ConciPresentacionCarga;
        // data-ph: el marcador de la plantilla que lleva ese valor. Así lo que se
        // corrija a mano aquí llega también al .pptx (aplicarEdicionesPresentacion).
        const ph = clave => `<span data-ph="${clave}">${escapar(t[clave])}</span>`;

        // La lámina 5 ya no lleva el avión (baraja del 29/11): en su lugar va
        // la tarjeta de FLY 7 AIR.
        const cabecera = n => `${img('fondo.svg', 0, 0, 10.04, 7.5)}${img('encabezado.svg', -0.02, 0, 10.04, 1.76)}`
            + `${n === 5 ? '' : img('avion.jpg', 4.90, 0.92, 5.10, 1.34)}${img('logo-defensa.svg', 7.18, 0.33, 2.29, 0.57)}`;

        const tarjetas = n => {
            const cuad = P.CUADRICULAS[n];
            return m.tarjetas[n].map((c, i) => {
                const { renglon, columna } = P.posicion(cuad, i);
                const x = cuad.columnas[columna];
                const y = cuad.tops[renglon];
                return `<div class="cp-logo" style="${caja(x, y - cuad.logoAlto - 0.02, cuad.ancho, cuad.logoAlto)}">`
                    + `<img src="${escapar(c.logo)}" alt="${escapar(c.nombre)}" loading="lazy" onerror="${LOGO_SIN_ARCHIVO}"></div>`
                    + `<div class="cp-card" data-tj="${n}:${i}" style="${caja(x, y, cuad.ancho, cuad.alto)};${pt(cuad.puntos)}">`
                    + `<span>No. de operaciones</span><b data-tj-campo="ops">${escapar(c.ops)}</b>`
                    + `<span>Total de carga en Tn.</span><b data-tj-campo="ton">${escapar(c.ton)}</b></div>`;
            }).join('');
        };
        const laminaTarjetas = n => lamina(n, cabecera(n)
            + txt(0.30, 0.30, 6.10, 0.95, `<b>${escapar(C.TARJETAS[n].titulo)}</b>`, `${pt(24)};text-align:center`)
            + tarjetas(n));

        const tablaCatalogo = (lista, tipo, puntos) => `
            <table class="cp-tabla cp-catalogo" style="${pt(puntos)}"><colgroup><col style="width:5%"><col style="width:44%"><col style="width:25.5%"><col style="width:25.5%"></colgroup>
                <thead><tr><th>No.</th><th>Aerolínea</th><th>Tipo de operación</th><th>Situación actual</th></tr></thead>
                <tbody>${lista.map((n, i) => `<tr><td>${i + 1}</td><td>${escapar(n)}</td>${i === 0
                    ? `<td rowspan="${lista.length}">${tipo}</td><td rowspan="${lista.length}">Operando</td>` : ''}</tr>`).join('')}
                </tbody>
            </table>`;

        const slides = [
            lamina(1, img('fondo-portada.svg', -0.02, -1.27, 10.02, 10.02)
                + img('franja-vino.svg', -0.02, 7.35, 10.04, 0.15)
                + img('ilustracion.png', 0, 1.33, 5.00, 6.05)
                + img('alas-aifa.png', 6.70, 1.33, 2.06, 1.26)
                + txt(5.73, 2.47, 4.05, 0.91, 'Aeropuerto Internacional<br><b>“Felipe Ángeles”</b>', `${pt(24)};text-align:center`)
                + img('linea-dorada.png', 5.50, 3.74, 4.52, 0.05)
                + img('logo-defensa.svg', 6.18, 4.67, 3.10, 0.77)
                + img('recuadro-fecha.svg', 6.14, 6.30, 3.87, 0.68)
                + txt(7.08, 6.42, 2.63, 0.44, ph('MES_ANIO'), `${pt(20)};text-align:right`)),

            lamina(2, img('fondo.svg', 0, 0.02, 10, 7.5)
                + txt(0.28, 0.17, 4.50, 0.67, `<b>Operaciones en la Terminal de Carga</b><br>01 Ene. al ${ph('DIA')} ${ph('MES_CORTO_ANIO')}`,
                    `${pt(17)};text-align:center`)
                + img('linea-dorada.png', 0.42, 0.81, 4.20, 0.06)
                + `<div class="cp-abs" style="${caja(1.55, 1.17, 2.27, 0.92)}"><table class="cp-tabla cp-t1" style="${pt(12)}"><colgroup><col style="width:40%"><col style="width:60%"></colgroup>
                    <tr><th colspan="2">OPERANDO ACTUALMENTE</th></tr>
                    <tr><td style="background:${COLOR_GRUPO.regular}" data-ph="N_REGULAR">${t.N_REGULAR}</td><td><b>CARGA REGULAR</b></td></tr>
                    <tr><td style="background:${COLOR_GRUPO.fletamento}" data-ph="N_FLETAMENTO">${t.N_FLETAMENTO}</td><td><b>FLETAMENTO</b></td></tr>
                    <tr><td style="background:${COLOR_GRUPO.mixta}" data-ph="N_MIXTA">${t.N_MIXTA}</td><td><b>CARGA MIXTA</b></td></tr>
                </table></div>`
                + `<div class="cp-abs" style="${caja(0.70, 2.35, 4.36, 1.40)}"><table class="cp-tabla cp-t9" style="${pt(12)}"><colgroup><col style="width:36.5%"><col style="width:39.5%"><col style="width:24%"></colgroup>
                    <tr><th></th><th>OPERACIONES</th><th>TONELADAS</th></tr>
                    ${m.resumen.anios.map((x, i) => `<tr><td class="cp-etq" style="background:${COLOR_ANIO[i % 3]}" data-ph="ANIO_${i + 1}_ETQ">${escapar(x.etiqueta)}</td>
                        <td data-ph="ANIO_${i + 1}_OPS">${entero(x.ops)}</td><td data-ph="ANIO_${i + 1}_TON">${dosDec(x.ton)}</td></tr>`).join('')}
                    <tr><td class="cp-etq" style="background:#305496">Carga ${ph('DIA_FECHA')}</td><td data-ph="DIA_OPS">${t.DIA_OPS}</td><td data-ph="DIA_TON">${t.DIA_TON}</td></tr>
                    <tr class="cp-acum"><td>ACUMULADO</td><td data-ph="ACUM_OPS">${t.ACUM_OPS}</td><td data-ph="ACUM_TON">${t.ACUM_TON}</td></tr>
                </table></div>`
                + `<div class="cp-abs" style="${caja(0.83, 4.23, 3.90, 1.11)}"><table class="cp-tabla cp-t19" style="${pt(12)}"><colgroup><col style="width:52.3%"><col style="width:47.7%"></colgroup>
                    <tr><th colspan="2" class="cp-titulo-tabla">AEROLÍNEAS QUE OPERAN AERONAVES BAJO LA FIGURA DE ARRENDAMIENTO HÚMEDO <b>(WET LEASE)</b></th></tr>
                    <tr><th>AEROLÍNEA</th><th>ARRENDADOR</th></tr>
                    ${C.WET_LEASE.map(([a, b]) => `<tr><td>${escapar(a)}</td><td>${escapar(b)}</td></tr>`).join('')}
                </table></div>`
                + img('avion-frente.jpg', -0.03, 5.50, 5.43, 1.84)
                + `<div class="cp-abs" style="${caja(5.40, 0.29, 4.33, 7.00)}"><table class="cp-tabla cp-t3" style="${pt(7 * Math.min(1, 62 / (m.filas.length + 2)))}"><colgroup><col style="width:39.8%"><col style="width:24.8%"><col style="width:35.4%"></colgroup>
                    <tr><th>AEROLÍNEA</th><th>OPERACIONES</th><th>CARGA EN TONELADAS</th></tr>
                    ${m.filas.map((f, i) => `<tr><td style="background:${COLOR_GRUPO[f.grupo]}">${escapar(f.nombre)}</td>
                        <td data-ph="H1_OPS_${i + 1}">${escapar(f.ops)}</td><td data-ph="H1_TON_${i + 1}">${escapar(f.ton)}</td></tr>`).join('')}
                    <tr class="cp-acum"><td>TOTAL</td><td data-ph="H1_OPS_TOTAL">${t.H1_OPS_TOTAL}</td><td data-ph="H1_TON_TOTAL">${t.H1_TON_TOTAL}</td></tr>
                </table></div>`),

            laminaTarjetas(3), laminaTarjetas(4), laminaTarjetas(5), laminaTarjetas(6),

            lamina(7, img('fondo.svg', 0.02, 0.18, 10, 7.5) + img('encabezado.svg', -0.02, 0, 10.04, 1.76)
                + img('logo-defensa.svg', 7.18, 0.33, 2.29, 0.57)
                + img('avion-frente.jpg', 1.04, 4.84, 7.91, 2.68)
                + `<div class="cp-marco" style="${caja(0.87, 1.53, 3.10, 4.16)}"></div>`
                + `<div class="cp-marco" style="${caja(6.03, 1.53, 3.10, 4.16)}"></div>`
                + img('icono-avion.png', 1.91, 1.94, 1.02, 1.02)
                + img('icono-carga.png', 7.11, 1.83, 1.02, 1.02)
                + txt(0.87, 3.05, 3.10, 0.75, '<b>Total de operaciones</b>', `${pt(24)};text-align:center;color:#6F7271`)
                + txt(6.03, 2.85, 3.10, 1.00, '<b>Total de carga transportada (tons.)</b>', `${pt(24)};text-align:center;color:#6F7271`)
                + `<div class="cp-cifra" data-ph="ACUM_OPS" style="${caja(1.04, 3.93, 2.67, 0.79)};${pt(32)}">${t.ACUM_OPS}</div>`
                + `<div class="cp-cifra" data-ph="ACUM_TON" style="${caja(6.28, 3.93, 2.67, 0.79)};${pt(32)}">${t.ACUM_TON}</div>`
                + txt(0.80, 0.22, 6.13, 0.91, '<b>Cifras acumuladas desde el inicio de operaciones de la Terminal de Carga:</b>', pt(24))),

            lamina(8, img('fondo.svg', 0, 0.02, 10, 7.5) + img('logo-defensa.svg', 7.18, 0.33, 2.29, 0.57)
                + txt(0.52, 0.28, 5.24, 1.04, '<b>Aerolíneas de carga que operan en el AIFA</b>', pt(28))
                + `<div class="cp-abs" style="${caja(0.57, 1.59, 8.87, 4.46)}">${tablaCatalogo(m.razones.regular,
                    '<b>Regular</b> con contrato de Servicios Aeroportuarios', 12)}</div>`
                + txt(0.52, 6.10, 8.87, 0.57, 'Las aerolíneas <b>Volaris, Conviasa, Mexicana, Viva Aerobús y Aeroméxico</b> '
                    + 'realizan operaciones mixtas <b>(pasajeros y carga)</b>.', `${pt(14)};color:#000;text-align:justify`)),

            // Con FLY 7 AIR son 37: título, logotipo y tabla más arriba, como
            // la baraja del 29/11.
            lamina(9, img('fondo.svg', 0, 0.02, 10, 7.5) + img('logo-defensa.svg', 7.18, 0.11, 2.29, 0.57)
                + txt(0.20, 0.18, 6.89, 0.50, '<b>Aerolíneas de carga que operan en el AIFA</b>', pt(24))
                + `<div class="cp-abs" style="${caja(0.11, 0.68, 9.61, 6.52)}">${tablaCatalogo(m.razones.fletamento,
                    '<b>Fletamento de Carga,</b><br>(no necesitan contrato)', 9.5 * Math.min(1, 38 / (m.razones.fletamento.length + 1)))}</div>`),

            lamina(10, img('recuadro-fecha.svg', 0, 2.69, 6.13, 1.49) + img('fondo.svg', 0, 0.02, 10, 7.5)
                + txt(0.80, 2.99, 4.91, 0.67, 'GRACIAS', pt(34))
                + img('logo-defensa.svg', 0.48, 5.59, 2.93, 0.73)
                + img('ilustracion.png', 3.81, 1.07, 5.92, 6.27))
        ];

        const aviso = m.sinCatalogo.length
            ? `<p class="conci-rep-aviso">Hay aerolíneas con manifiestos de carga que no están en el catálogo de la
                presentación: ${m.sinCatalogo.map(s => `${escapar(s.nombre)} (${entero(s.ops)} op.)`).join(', ')}.
                Cuentan en los totales, pero no tienen renglón ni tarjeta propios.</p>`
            : '';
        const avisoLugar = m.sinLugar && m.sinLugar.length
            ? `<p class="conci-rep-aviso">La lámina 5 ya no tiene lugar para la tarjeta de
                ${m.sinLugar.map(escapar).join(', ')}: sí lleva su renglón en la lámina 2, su conteo y su renglón en
                la lámina 9. Hace falta otra lámina de fletamento.</p>`
            : '';
        return `${aviso}${avisoLugar}<div class="cp-baraja" id="conci-rep-hoja">${slides.join('')}</div>`;
    }

    /**
     * Lleva al .pptx lo corregido a mano en la vista previa. Cada valor de la
     * vista lleva el marcador de la plantilla que lo contiene (data-ph) o su
     * tarjeta (data-tj); se compara con la misma pieza recién calculada y solo
     * lo que cambió se sobrescribe, diapositiva por diapositiva. Los marcatextos
     * viajan como color: celda pintada en las tablas, resaltado en los cuadros
     * de texto y recuadro coloreado en las tarjetas. Los textos fijos de la
     * plantilla (títulos, nombres de aerolínea) no tienen marcador: esos se
     * ajustan en PowerPoint.
     */
    function aplicarEdicionesPresentacion(modelo, vista, calculado) {
        const E = window.ConciReportesEdicion;
        if (!E || !vista || !calculado) return modelo;
        const texto = {};
        const marcas = {};
        const originales = calculado.querySelectorAll('.cp-slide');
        vista.querySelectorAll('.cp-slide').forEach((lamina, k) => {
            const n = k + 1;
            const original = originales[k];
            if (!original) return;
            const vistos = new Map();
            lamina.querySelectorAll('[data-ph]').forEach(nodo => {
                const clave = nodo.getAttribute('data-ph');
                if (!Object.prototype.hasOwnProperty.call(modelo.texto, clave)) return;
                const i = vistos.get(clave) || 0;
                vistos.set(clave, i + 1);
                const antes = original.querySelectorAll(`[data-ph="${clave}"]`)[i];
                const valor = E.textoDe(nodo);
                if (antes && valor !== E.textoDe(antes)) (texto[n] = texto[n] || {})[clave] = valor;
                const hex = E.marcaDe(nodo, lamina);
                if (hex) (marcas[n] = marcas[n] || {})[clave] = hex;
            });
            lamina.querySelectorAll('[data-tj]').forEach(tarjeta => {
                const clave = tarjeta.getAttribute('data-tj');
                if (!/^\d+:\d+$/.test(clave)) return;
                const [ln, i] = clave.split(':').map(Number);
                const destino = modelo.tarjetas[ln] && modelo.tarjetas[ln][i];
                if (!destino) return;
                const antes = original.querySelector(`[data-tj="${clave}"]`);
                for (const campo of ['ops', 'ton']) {
                    const v = tarjeta.querySelector(`[data-tj-campo="${campo}"]`);
                    const o = antes && antes.querySelector(`[data-tj-campo="${campo}"]`);
                    if (v && o && E.textoDe(v) !== E.textoDe(o)) destino[campo] = E.textoDe(v);
                }
                const hex = E.marcaDe(tarjeta, lamina);
                if (hex) destino.marca = hex;
            });
        });
        modelo.porLamina = { texto, marcas };
        return modelo;
    }

    const RENDERS = {
        subsecretaria: renderSubsecretaria,
        hoja1: renderHoja1,
        hoja2: renderHoja2,
        reportecarga: renderReporteCarga,
        presentacion: renderPresentacion
    };

    /* ── orquestación ───────────────────────────────────────────────────── */

    // Edición y marcatextos (js/conci-reportes-edicion.js); null si no cargó.
    let edicion = null;

    function pintar() {
        const salida = el('conci-rep-carga-salida');
        if (!salida || !ultimo) return;
        const calcular = () => (RENDERS[reporteActivo] || renderSubsecretaria)(ultimo);
        // Si el reporte de esa fecha se editó y guardó, se ve la versión editada.
        if (edicion) edicion.pintar(reporteActivo, ultimo.fechaIso, calcular);
        else salida.innerHTML = calcular();
    }

    function mostrar(datos) { ultimo = datos; pintar(); }

    const estado = t => { const e = el('conci-rep-carga-estado'); if (e) e.textContent = t || ''; };

    function error(mensaje) {
        const e = el('conci-rep-carga-error');
        if (!e) return;
        e.classList.toggle('d-none', !mensaje);
        e.textContent = mensaje || '';
    }

    async function generar() {
        if (edicion && !edicion.soltar()) return;
        const campo = el('conci-rep-carga-fecha');
        const fechaIso = campo && campo.value;
        if (!fechaIso) { error('Elige la fecha del reporte.'); return; }
        const boton = el('btn-conci-rep-carga-generar');
        if (boton) boton.disabled = true;
        error('');
        estado('Leyendo manifiestos…');
        try {
            if (typeof window._ensureConciAirlineCatalog === 'function') {
                try { await window._ensureConciAirlineCatalog(); } catch (_) {}
            }
            const datos = await descargar(corteDeLectura(fechaIso), n => estado(`Leyendo manifiestos… ${entero(n)}`));
            ultimo = agregar(datos, fechaIso);
            if (edicion) await edicion.cargar(fechaIso);
            pintar();
            const pax = ultimo.descartadosPax ? ` · ${entero(ultimo.descartadosPax)} de pasajeros descartados` : '';
            const invalidos = ultimo.invalidos ? ` · ${entero(ultimo.invalidos)} inválidos omitidos` : '';
            const leido = `${entero(ultimo.totalFilas)} manifiestos leídos${pax}${invalidos}`;
            estado(leido);
            // Sin el Cierre de Subsecretaría de carga de la fecha, el oficio y
            // la presentación salen sin ese día: se avisa.
            const modulo = window.conciCierreSubsecretaria;
            if (modulo && typeof modulo.cierresDeFecha === 'function') {
                let hayDia = false;
                try {
                    const t = totales(ultimo.sub.actual.dia).total;
                    hayDia = !!(t.kg || t.ops);
                } catch (_) { /* sin cifras del día: se pregunta sólo por el registro */ }
                modulo.cierresDeFecha(fechaIso, { carga: hayDia }).then(cierres => {
                    const falta = modulo.avisoCierreFaltante(cierres, fechaIso, ['carga']);
                    if (falta) estado(`${leido} · ⚠ ${falta}`);
                });
            }
        } catch (e) {
            console.error('[Reportes Carga]', e);
            error(`No se pudieron calcular los reportes: ${e.message || e}`);
            estado('');
        } finally {
            if (boton) boton.disabled = false;
        }
    }

    function elegirReporte(clave, boton) {
        if (edicion && !edicion.soltar()) return;
        reporteActivo = clave;
        document.querySelectorAll('[data-conci-rep-carga]')
            .forEach(b => b.classList.toggle('active', b === boton));
        // Solo la presentación se imprime y se descarga.
        const esPresentacion = clave === 'presentacion';
        el('btn-conci-rep-carga-imprimir')?.classList.toggle('d-none', !esPresentacion);
        el('btn-conci-rep-carga-descargar')?.classList.toggle('d-none', !esPresentacion);
        pintar();
    }

    /* ── imprimir y descargar (solo la presentación) ────────────────────── */

    function imprimir() {
        if (!ultimo) { error('Genera la presentación antes de imprimirla.'); return; }
        document.body.classList.add('conci-rep-imprimiendo');
        const limpiar = () => document.body.classList.remove('conci-rep-imprimiendo');
        window.addEventListener('afterprint', limpiar, { once: true });
        try { window.print(); } finally { setTimeout(limpiar, 1500); }
    }

    const nombreArchivo = base => String(base).replace(/[\\/:*?"<>|]/g, '-');

    /** Lee un archivo del sitio: la plantilla y los logotipos. */
    // Sube con cada cambio de la plantilla o de los logotipos: se piden con
    // force-cache y, sin esto, el navegador seguiría usando los anteriores.
    const VERSION_RECURSOS = '20261130-7air';
    async function leerDelSitio(ruta) {
        const r = await fetch(`${ruta}?v=${VERSION_RECURSOS}`, { cache: 'force-cache' });
        if (!r.ok) throw new Error(`No se pudo leer ${ruta} (${r.status})`);
        return r.arrayBuffer();
    }

    /**
     * Descarga la baraja armada sobre la plantilla original: los mismos fondos,
     * fuentes y logotipos, con las cifras del periodo en su lugar.
     */
    async function descargarPptx() {
        if (!ultimo) { error('Genera la presentación antes de descargarla.'); return; }
        const P = window.ConciPresentacionCarga;
        if (!P || !window.JSZip) { error('No se pudo cargar el generador de la presentación.'); return; }
        const boton = el('btn-conci-rep-carga-descargar');
        if (boton) boton.disabled = true;
        try {
            estado('Armando la presentación…');
            const modelo = modeloPresentacion(ultimo);
            // Lo corregido a mano en pantalla y sus colores también van al .pptx.
            const vista = el('conci-rep-carga-salida');
            if (vista && vista.querySelector('.cp-slide')) {
                const calculado = document.createElement('div');
                calculado.innerHTML = renderPresentacion(ultimo);
                aplicarEdicionesPresentacion(modelo, vista, calculado);
            }
            const bytes = await P.construir({ JSZip: window.JSZip, cargar: leerDelSitio }, modelo);
            const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const { anio, mes, fechaIso } = ultimo;
            a.href = url;
            a.download = nombreArchivo(`PRESENTACION CARGA ${fechaIso.slice(8, 10)} ${MESES[mes - 1]} ${anio}.pptx`);
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            estado(modelo.sinCatalogo.length
                ? `Presentación descargada · ${modelo.sinCatalogo.length} aerolínea(s) fuera del catálogo`
                : 'Presentación descargada.');
        } catch (e) {
            console.error('[Reportes Carga] descarga', e);
            error(`No se pudo generar la presentación: ${e.message || e}`);
        } finally {
            if (boton) boton.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const campo = el('conci-rep-carga-fecha');
        if (campo && !campo.value) {
            const hoy = new Date();
            campo.value = `${hoy.getFullYear()}-${dosDigitos(hoy.getMonth() + 1)}-${dosDigitos(hoy.getDate())}`;
        }
        // Se ve dd/mm/aaaa aunque el navegador esté en inglés. La máscara es
        // idempotente, así que no importa si la tabla de Manifiestos ya la montó.
        if (typeof window._conciInitCamposFecha === 'function') {
            window._conciInitCamposFecha(el('conci-rep-carga-fecha')?.parentElement || document);
        }
        el('btn-conci-rep-carga-generar')?.addEventListener('click', generar);
        el('btn-conci-rep-carga-imprimir')?.addEventListener('click', imprimir);
        el('btn-conci-rep-carga-descargar')?.addEventListener('click', descargarPptx);
        if (window.ConciReportesEdicion) {
            edicion = window.ConciReportesEdicion.crear({
                area: 'carga', prefijo: 'carga', alCambiar: pintar, avisar: estado, error
            });
        }
        campo?.addEventListener('change', () => { cache = null; });
        document.querySelectorAll('[data-conci-rep-carga]').forEach(boton => {
            boton.addEventListener('click', () => elegirReporte(boton.dataset.conciRepCarga, boton));
        });
    });

    window.conciReportesCarga = {
        generar, agregar, mostrar, imprimir,
        descargar: descargarPptx,
        filasHoja1, totales, toneladas, repartirEnteros, modeloPresentacion,
        aIso, nombreAerolinea, aplicarEdicionesPresentacion,
        // Las columnas de carga de unas filas ya descargadas: el mensaje para
        // WhatsApp (js/conci-mensaje-envio.js) reutiliza las del reporte de
        // pasajeros en vez de volver a pedirlas.
        columnas: detectarColumnas,
        _edicion: () => edicion
    };
})();
