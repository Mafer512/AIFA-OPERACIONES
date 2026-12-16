/* ==========================================================================
   Catálogo de aerolíneas de carga de la presentación
   --------------------------------------------------------------------------
   Las 60 aerolíneas de la Hoja 1 del libro "BASE DE CARGA", en el orden de la
   tabla de la diapositiva 2, con su modalidad y su logotipo. Los logotipos se
   recortaron de las tarjetas de la presentación original (diapositivas 3 a 6),
   así que son exactamente los que ya se imprimen.

   Los manifiestos no traen el nombre de la Hoja 1: traen lo que resuelve el
   catálogo de aerolíneas de la tabla ("MAS AIR", "AWESOME CARGO", "LA NUEVA
   AEROLÍNEA"...). Cada entrada lleva sus alias, y además se compara por código
   IATA cuando el catálogo de la tabla lo conoce.
   ========================================================================== */
(function () {
    'use strict';

    const A = (nombre, grupo, alias = []) => ({ nombre, grupo, alias });

    /** Orden de la tabla de la diapositiva 2 (Hoja 1 del libro). */
    const AEROLINEAS = [
        A('AERONAVES TSM', 'regular', ['TSM', 'TSM AIRLINES', 'AERONAVES T S M']),
        A('AEROUNIÓN', 'regular', ['AEROUNION', 'AERO UNION', 'AEROTRANSPORTE DE CARGA UNION', 'AERO TRANSPORTES DE CARGA UNION']),
        A('AIR CANADA', 'regular', ['AIR CANADA CARGO']),
        A('AIR FRANCE CARGO', 'regular', ['AIR FRANCE', 'SOCIETE AIR FRANCE']),
        A('AMERIJET', 'regular', ['AMERIJET INTERNATIONAL']),
        A('CARGOJET', 'regular', ['CARGOJET AIRWAYS', 'DHL EXPRESS MEXICO']),
        A('CARGOLUX', 'regular', ['CARGOLUX AIRLINES INTERNATIONAL']),
        A('CATHAY PACIFIC', 'regular', ['CATHAY PACIFIC CARGO', 'CATHAY CARGO', 'CATHAY PACIFIC AIRWAYS']),
        A('COPA CARGO', 'regular', ['LA NUEVA AEROLINEA', 'COPA AIRLINES CARGO']),
        A('DHL GUATEMALA', 'regular', ['DHL AVIATION', 'DHL']),
        A('EMIRATES', 'regular', ['EMIRATES SKYCARGO', 'EMIRATES AIRLINES']),
        A('ESTAFETA', 'regular', ['ESTAFETA CARGA AEREA']),
        A('LUFTHANSA CARGO', 'regular', ['LUFTHANSA']),
        A('MAS DE CARGA', 'regular', ['MAS AIR', 'MASAIR', 'AEROTRANSPORTES MAS DE CARGA']),
        A('QATAR', 'regular', ['QATAR AIRWAYS', 'QATAR AIRWAYS CARGO', 'QATAR CARGO']),
        A('TM AEROLINEAS', 'regular', ['AWESOME CARGO', 'TM AEROLINEAS AWESOME CARGO']),
        A('TURKISH CARGO', 'regular', ['TURKISH AIRLINES', 'TURKISH']),
        A('UPS', 'regular', ['UPS AIRLINES', 'UNITED PARCEL SERVICE']),
        A('AEROMÉXICO', 'mixta', ['AEROMEXICO', 'AEROMEXICO CONNECT', 'AEROLITORAL']),
        A('CONVIASA', 'mixta'),
        A('MEXICANA', 'mixta', ['MEXICANA DE AVIACION']),
        A('VIVA AEROBUS', 'mixta', ['VIVA']),
        A('VOLARIS', 'mixta'),
        A('ABSA', 'fletamento', ['ABSA AEROLINHAS BRASILEIRAS', 'ABSA CARGO']),
        A('ABX AIR', 'fletamento'),
        A('AERO SUCRE', 'fletamento', ['AEROSUCRE']),
        A('AEROLINEAS ARGENTINAS CARGO', 'fletamento', ['AEROLINEAS ARGENTINAS']),
        A('AIR CLASS LINEAS AEREAS', 'fletamento', ['AIR CLASS', 'AIRCLASS', 'AIR CLASS LINEAS AEREAS SA']),
        A('AIR CHINA CARGO', 'fletamento', ['AIR CHINA']),
        A('AIR EXPRESS', 'fletamento', ['AIR EXPRESS CARGO']),
        A('ATLAS AIR INC', 'fletamento', ['ATLAS AIR', 'ATLAS AIR WORLDWIDE']),
        A('BERRY AVIATION INC', 'fletamento', ['BERRY AVIATION']),
        A('CHINA SOUTHERN CARGO', 'fletamento', ['CHINA SOUTHERN AIRLINES', 'CHINA SOUTHERN']),
        A('ETHIOPIAN CARGO', 'fletamento', ['ETHIOPIAN AIRLINES', 'ETHIOPIAN']),
        A('EVERST AIR CARGO', 'fletamento', ['EVERTS AIR CARGO', 'EVERTS']),
        A('FEDEX', 'fletamento', ['FEDEX EXPRESS', 'FEDERAL EXPRESS', 'FEDERAL EXPRESS CORPORATION']),
        A('GALISTAIR', 'fletamento', ['GALISTAIR TRADING LIMITED']),
        A('GLOBAL CROSSING AIRLINES', 'fletamento', ['GLOBALX', 'GLOBAL X']),
        A('IFL GROUP', 'fletamento'),
        A('KALITTA AIR', 'fletamento'),
        A('KALITTA CHARTERS', 'fletamento', ['KALITTA CHARTERS II']),
        A('LAN CARGO', 'fletamento'),
        A('LATAM CARGO', 'fletamento', ['LATAM AIRLINES CARGO']),
        A('LYNDEN AIR CARGO', 'fletamento', ['LYNDEN']),
        A('MCNEELY CHARTER', 'fletamento', ['MCNEELY CHARTER SERVICE', 'MC NEELY CHARTER', 'MCNELLY CHARTER']),
        A('NATIONAL AIR CARGO GROUP', 'fletamento', ['NATIONAL AIRLINES CARGO', 'NATIONAL AIR CARGO', 'NATIONAL AIRLINES']),
        A('SAUDI CARGO', 'fletamento', ['SAUDIA CARGO', 'SAUDIA']),
        A('SILKWAY WEST', 'fletamento', ['SILK WAY WEST AIRLINES', 'SILK WAY WEST', 'SILKWAY WEST AIRLINES']),
        A('SKY LEASE CARGO', 'fletamento', ['SKY LEASE']),
        A('SUPARNA AIRLINES', 'fletamento', ['SUPARNA']),
        A('UKRAINE', 'fletamento', ['UKRAINE AIR ALLIANCE', 'UKRAINE INTERNATIONAL AIRLINES']),
        A('UNIWORLD AIR CARGO', 'fletamento', ['UNIWORLD CARGO', 'UNIWORLD']),
        A('WESTERN GLOBAL', 'fletamento', ['WESTERN GLOBAL AIRLINES']),
        A('USAJET', 'fletamento', ['USA JET', 'USA JET AIRLINES']),
        A('LEGENDS AIRWAYS', 'fletamento', ['LEGENDS']),
        A('CAVOK AIR', 'fletamento', ['CAVOK', 'CAVOK AIRLINES']),
        A('CHINA CARGO AIRLINES', 'fletamento', ['CHINA CARGO']),
        A('AIR ATLANTA EUROPE', 'fletamento', ['AIR ATLANTA']),
        // Desde el libro del 30/11/2026 (2 ops, 14.50 t). Sin tarjeta: la lámina 5
        // ya está llena y la baraja todavía no trae su logotipo.
        A('FLY 7 AIR', 'fletamento', ['FLY7 AIR', 'FLY 7', 'FLY7']),
        A('AMERISTAR AIR CARGO', 'fletamento', ['AMERISTAR'])
    ];

    /** Qué tarjetas lleva cada diapositiva, en orden (la Hoja 2 del libro). */
    const TARJETAS = {
        3: {
            titulo: 'Aerolíneas que operan con un contrato de Servicios Aeroportuarios:',
            nombres: ['AERONAVES TSM', 'AEROUNIÓN', 'AIR CANADA', 'AIR FRANCE CARGO', 'AMERIJET', 'CARGOJET',
                'CARGOLUX', 'CATHAY PACIFIC', 'DHL GUATEMALA', 'EMIRATES', 'ESTAFETA', 'LUFTHANSA CARGO',
                'MAS DE CARGA', 'QATAR', 'TM AEROLINEAS', 'TURKISH CARGO', 'UPS', 'COPA CARGO']
        },
        4: {
            titulo: 'Aerolíneas que operan en la modalidad de fletamento de carga:',
            nombres: ['ATLAS AIR INC', 'CHINA SOUTHERN CARGO', 'KALITTA AIR', 'ETHIOPIAN CARGO', 'AIR CHINA CARGO',
                'NATIONAL AIR CARGO GROUP', 'SILKWAY WEST', 'USAJET', 'FEDEX', 'BERRY AVIATION INC', 'CAVOK AIR',
                'MCNEELY CHARTER', 'UNIWORLD AIR CARGO', 'UKRAINE', 'LYNDEN AIR CARGO', 'GALISTAIR',
                'SUPARNA AIRLINES', 'KALITTA CHARTERS']
        },
        5: {
            titulo: 'Aerolíneas que operan en la modalidad de fletamento de carga:',
            nombres: ['CHINA CARGO AIRLINES', 'AIR ATLANTA EUROPE', 'FLY 7 AIR', 'AEROLINEAS ARGENTINAS CARGO', 'LATAM CARGO',
                'WESTERN GLOBAL', 'LEGENDS AIRWAYS', 'LAN CARGO', 'AIR EXPRESS', 'EVERST AIR CARGO', 'IFL GROUP',
                'ABX AIR', 'GLOBAL CROSSING AIRLINES', 'SKY LEASE CARGO', 'AERO SUCRE', 'ABSA', 'SAUDI CARGO',
                'AMERISTAR AIR CARGO', 'AIR CLASS LINEAS AEREAS']
        },
        6: {
            titulo: 'Aerolíneas que realizan operaciones mixtas (carga y pasajeros):',
            nombres: ['VOLARIS', 'AEROMÉXICO', 'MEXICANA', 'CONVIASA', 'VIVA AEROBUS']
        }
    };

    /** Razones sociales de las diapositivas 8 y 9, tal como están en la baraja. */
    const RAZONES = {
        regular: [
            'Cathay Pacific Airways Limited', 'Turk Hava YOralli., A.O. (Turkish)', 'DHL Guatemala, S.A.',
            'Estafeta Carga Aérea, S.A. de C.V.', 'Societe Air France', 'Cargolux Airlines International, S.A.',
            'DHL Express México, S.A. de C.V. (Cargojet)', 'Emirates',
            'Aerotransportes Mas de Carga S.A. de C.V. (Mas Air)', 'Lufthansa Cargo Aktiengesellschaft',
            'Aero Transportes de Carga Unión, S.A. de C.V.', 'Amerijet International Inc.',
            'Qatar Airways Company Q.C.S.C.', 'United Parcel Service CO.',
            'TM Aerolíneas, S.A. de C.V. (Awesome Cargo)', 'Air Canadá', 'Aeronaves T S M, S.A. de C.V.',
            'La Nueva Aerolínea, S.A. (Copa Cargo)'
        ],
        fletamento: [
            'Absa Aerolinhas Brasileiras', 'ABX Air', 'Air China', 'Atlas Air Inc', 'Berry Aviation',
            'China Southern Airlines', 'Kalitta Air', 'Ethiopian Cargo', 'Federal Express Corporation',
            'Galistair Trading Limited', 'National Air Cargo', 'Silway West Airlines', 'Sky Lease Cargo',
            'Ukraine Air Alliance', 'Western Global Airlines', 'Lan Cargo', 'Mcnelly Charter', 'Usa Jet',
            'Lynden Air Cargo', 'Air Express', 'Everts Air Cargo', 'Kalitta Charters', 'Aero Sucre, S.A.',
            'Uniworld Air Cargo', 'Latam Cargo', 'Aerolíneas Argentinas Cargo', 'Global Crossing Airlines',
            'Saudía Cargo', 'IFL Group', 'Suparna Airlines', 'Legends Airways', 'Cavok Air',
            'China Cargo Airlines', 'Air Atlanta Europe', 'Ameristar Air Cargo', 'Air Class Lineas Aereas',
            'FLY 7 AIR'
        ]
    };

    /** Arrendamiento húmedo (wet lease), diapositiva 2. */
    const WET_LEASE = [['AEROUNION', 'AVIANCA CARGO'], ['MAS AIR', 'GALISTAIR']];

    /**
     * Años cerrados antes de que la operación viviera en este sistema. No hay
     * manifiestos capturados de esos años con los que calcularlos.
     */
    const BASE_HISTORICA = [
        { anio: 2023, ops: 6661, ton: 186634.24 },
        { anio: 2024, ops: 15719, ton: 447455.68 },
        { anio: 2025, ops: 14830, ton: 406192.76 }
    ];

    /* ── utilidades ─────────────────────────────────────────────────────── */

    const normaliza = t => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

    const slug = nombre => normaliza(nombre).toLowerCase().replace(/ /g, '-');

    const logoDe = nombre => `images/presentacion-carga/logos/${slug(nombre)}.png`;

    /** Kilos a toneladas truncadas a dos decimales (la columna J de los libros viejos). */
    const trunc2 = kg => Math.trunc((Number(kg) || 0) / 10 + 1e-7) / 100;

    /**
     * Kilos a toneladas redondeadas a dos decimales, como ROUND(x; 2) de Excel:
     * la columna "De Presentación" de la Hoja 1 del libro (desde el 27/11/2026
     * el libro redondea: AMERIJET 1,774.71983 t → 1,774.72).
     */
    const round2 = kg => {
        const v = (Number(kg) || 0) / 10;
        return Math.sign(v) * Math.round(Math.abs(v) + 1e-7) / 100;
    };

    /**
     * Operaciones de las aerolíneas mixtas en la presentación y en la Hoja 2:
     * el libro las dejó fijas cuando dejaron de contar como operación de carga
     * (oficio sin mixtas desde el 14/09/2026). Las mismas en los libros del
     * 20/10, 05/11, 22/11 y 27/11; sus toneladas sí siguen creciendo. Después
     * de 2026 no suman operaciones.
     */
    const OPS_MIXTAS = Object.freeze({
        2026: Object.freeze({ 'AEROMÉXICO': 3, 'CONVIASA': 18, 'MEXICANA': 447, 'VIVA AEROBUS': 2, 'VOLARIS': 1570 })
    });
    function opsMixta(nombre, anio, contadas) {
        const fijas = OPS_MIXTAS[anio];
        if (fijas && Object.prototype.hasOwnProperty.call(fijas, nombre)) return fijas[nombre];
        return Number(anio) > 2026 ? 0 : contadas;
    }

    const porNombre = new Map(AEROLINEAS.map(a => [a.nombre, a]));

    /* ── aerolíneas nuevas ──────────────────────────────────────────────── */

    // Lugares de la lámina 5 (la última de fletamento): 19 de la baraja más el
    // hueco de arriba a la derecha que dejó el avión.
    const LUGARES_LAMINA_5 = 20;

    let extrasCache = null;

    // Marcadas como carga en el catálogo de la tabla pero que la presentación
    // no lleva (16/12/2026: la única nueva es Personas y Paquetes por Aire).
    // Sus manifiestos de carga siguen en los totales ("Otras aerolíneas").
    const NO_VAN_EN_LA_PRESENTACION = new Set(['SUN COUNTRY AIRLINES', 'SUN COUNTRY', 'OMNI AIR INTERNATIONAL', 'OMNI AIR']);

    /**
     * Las aerolíneas que se dan de alta en el catálogo de la tabla
     * (conciliacion_catalogo_aerolineas) sólo como carga y que la baraja no
     * trae: entran como fletamento —las regulares necesitan contrato y las
     * mixtas llevan pasajeros—, con renglón en la tabla de la lámina 2, tarjeta
     * en la lámina 5, renglón en la lista de la lámina 9 y en el conteo de
     * "OPERANDO ACTUALMENTE". Su logotipo va en logos/<nombre>.png; sin él, la
     * tarjeta lleva el nombre.
     */
    function extras() {
        const filas = Array.isArray(window._conciCatalogoAerolineasFilas) ? window._conciCatalogoAerolineasFilas : [];
        const firma = filas.length + '|' + filas.map(f => `${f.id}:${f.name}:${f.iata}:${f.active}:${(f.types || []).join(',')}`).join(';');
        if (extrasCache && extrasCache.firma === firma) return extrasCache.lista;
        const fijos = new Map();
        for (const a of AEROLINEAS) for (const clave of [a.nombre, ...a.alias]) fijos.set(normaliza(clave), a);
        const lista = [];
        for (const f of filas) {
            if (!f || f.active === false) continue;
            const tipos = (Array.isArray(f.types) ? f.types : []).map(t => String(t || '').trim().toLowerCase());
            if (!tipos.some(t => t === 'carga' || t === 'cargo') || tipos.some(t => t.includes('pasajeros'))) continue;
            const razon = String(f.name || '').trim();
            if (!razon) continue;
            const alias = (Array.isArray(f.aliases) ? f.aliases : []).map(a => String(a || '').trim()).filter(Boolean);
            const iata = String(f.iata || '').trim().toUpperCase();
            // Ya está en la baraja con otro nombre (por nombre, alias o IATA).
            if ([razon, ...alias].some(c => fijos.has(normaliza(c)))) continue;
            if ([razon, ...alias].some(c => NO_VAN_EN_LA_PRESENTACION.has(normaliza(c)))) continue;
            if (iata && AEROLINEAS.some(a => [a.nombre, ...a.alias].some(c => iataDe(c) === iata))) continue;
            const nombre = normaliza(razon);
            if (lista.some(a => a.nombre === nombre)) continue;
            lista.push({ nombre, grupo: 'fletamento', alias: [...alias, ...(iata ? [iata] : [])], razon, nueva: true });
        }
        indice = null;
        extrasCache = { firma, lista };
        return lista;
    }

    /** Las de la baraja y, al final, las nuevas. */
    const lista = () => [...AEROLINEAS, ...extras()];

    /**
     * Las tarjetas de cada lámina con las nuevas al final de la 5. Las que ya
     * no caben quedan en `sinLugar` (no tienen tarjeta; sí renglón y conteo).
     */
    function tarjetas() {
        const nuevas = extras().map(a => a.nombre);
        const libres = Math.max(0, LUGARES_LAMINA_5 - TARJETAS[5].nombres.length);
        return {
            3: TARJETAS[3], 4: TARJETAS[4], 6: TARJETAS[6],
            5: { ...TARJETAS[5], nombres: [...TARJETAS[5].nombres, ...nuevas.slice(0, libres)] },
            sinLugar: nuevas.slice(libres)
        };
    }

    /** Las razones sociales de las láminas 8 y 9, con las nuevas al final de fletamento. */
    const razones = () => ({
        regular: RAZONES.regular,
        fletamento: [...RAZONES.fletamento, ...extras().map(a => a.razon)]
    });

    function iataDe(nombre) {
        try {
            const meta = typeof window._conciResolveAirlineMeta === 'function'
                ? window._conciResolveAirlineMeta(nombre) : null;
            return meta && meta.iata ? String(meta.iata).toUpperCase() : '';
        } catch (_) { return ''; }
    }

    let indice = null;

    /**
     * Índice de claves → entrada. Se arma la primera vez que se usa, cuando el
     * catálogo de aerolíneas de la tabla ya cargó y los IATA se pueden resolver.
     */
    function construirIndice() {
        const nombres = new Map();
        const iatas = new Map();
        for (const a of lista()) {
            for (const clave of [a.nombre, ...a.alias]) {
                nombres.set(normaliza(clave), a);
                const iata = iataDe(clave);
                if (iata && !iatas.has(iata)) iatas.set(iata, a);
            }
        }
        return { nombres, iatas };
    }

    /** La entrada del catálogo que corresponde a un nombre capturado, o null. */
    function entradaDe(nombre, iata) {
        extras();   // si cambió el catálogo de la tabla, rehace el índice
        if (!indice) indice = construirIndice();
        const directa = indice.nombres.get(normaliza(nombre));
        if (directa) return directa;
        const codigo = String(iata || iataDe(nombre) || '').toUpperCase();
        return (codigo && indice.iatas.get(codigo)) || null;
    }

    /**
     * Reparte lo capturado por aerolínea entre las entradas del catálogo.
     * Lo que no casa con ninguna se devuelve aparte, para no esconderlo.
     */
    // Con `anio`, las mixtas llevan las operaciones fijas del libro (OPS_MIXTAS).
    function cifras(porAerolinea, anio) {
        const catalogo = new Map(lista().map(a => [a.nombre, { ops: 0, kg: 0, hay: false }]));
        const sinCatalogo = [];
        for (const [nombre, v] of porAerolinea || []) {
            const e = entradaDe(nombre, v && v.iata);
            if (!e) { sinCatalogo.push({ nombre, ops: v.ops, kg: v.kg }); continue; }
            const acc = catalogo.get(e.nombre);
            acc.ops += v.ops; acc.kg += v.kg; acc.hay = true;
        }
        if (anio !== undefined) {
            for (const a of AEROLINEAS) {
                if (a.grupo !== 'mixta') continue;
                const acc = catalogo.get(a.nombre);
                if (acc.hay) acc.ops = opsMixta(a.nombre, anio, acc.ops);
            }
        }
        return { catalogo, sinCatalogo };
    }

    // "OPERANDO ACTUALMENTE" de la lámina 2: las aerolíneas de la tabla por
    // modalidad, como el libro (30/11: 18 / 37 / 5 con FLY 7 AIR).
    // Con las nuevas: una aerolínea dada de alta como carga suma a FLETAMENTO.
    const cuenta = grupo => lista().filter(a => a.grupo === grupo).length;
    const conteos = () => ({ regular: cuenta('regular'), fletamento: cuenta('fletamento'), mixta: cuenta('mixta') });

    window.ConciCargaCatalogo = {
        AEROLINEAS, TARJETAS, RAZONES, WET_LEASE, BASE_HISTORICA, LUGARES_LAMINA_5,
        porNombre, normaliza, slug, logoDe, trunc2, round2, OPS_MIXTAS, opsMixta, entradaDe, cifras, conteos,
        extras, lista, tarjetas, razones,
        _reiniciar: () => { indice = null; extrasCache = null; }
    };
})();
