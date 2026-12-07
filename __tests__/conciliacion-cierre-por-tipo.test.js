/**
 * @jest-environment jsdom
 *
 * Cierre de Subsecretaría por tipo (migración 074): Pasajeros, Carga o Ambos,
 * la carga mixta de los manifiestos de pasajeros, el mensaje SWEAR por tipo y
 * el aviso cuando falta uno de los dos cierres.
 */
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const leer = archivo => fs.readFileSync(path.join(raiz, archivo), 'utf8').replace(/\r\n/g, '\n');
const sql = leer('supabase/migrations/074_cierre_por_tipo_y_carga_mixta.sql');

const esperar = () => new Promise(resolve => setTimeout(resolve, 0));

describe('migración 074', () => {
  test('un cierre por fecha y tipo; los históricos quedan como ambos', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'ambos'/);
    expect(sql).toMatch(/CHECK \(tipo IN \('ambos', 'pasajeros', 'carga'\)\)/);
    expect(sql).toMatch(/DROP CONSTRAINT IF EXISTS ux_conciliacion_cierres_fecha;/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS ux_conciliacion_cierres_fecha_tipo\s+ON public\.conciliacion_cierres_subsecretaria \(fecha_corte, tipo\)/);
    // Un 'ambos' anterior ocupa los dos tipos.
    expect(sql).toMatch(/WHERE c\.tipo IN \(v_tipo, 'ambos'\)/);
  });

  test('el RPC recibe sólo el tipo (nunca la fecha) y Ambos hace los dos en la misma transacción', () => {
    expect(sql).toMatch(/CREATE FUNCTION public\.conciliacion_cerrar_subsecretaria\(p_tipo text DEFAULT 'ambos'\)/);
    expect(sql).toMatch(/DROP FUNCTION IF EXISTS public\.conciliacion_cerrar_subsecretaria\(\);/);
    expect(sql).not.toMatch(/conciliacion_cerrar_subsecretaria\([^)]*p_fecha/);
    expect(sql).toMatch(/v_tipos := CASE p_tipo WHEN 'ambos' THEN ARRAY\['pasajeros', 'carga'\] ELSE ARRAY\[p_tipo\] END;/);
    expect(sql).toMatch(/PERFORM public\._conci_lock_contabilidad\(\);/);
    expect(sql).toMatch(/_conci_reautenticacion_reciente\(300\)/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.conciliacion_cerrar_subsecretaria\(text\) TO authenticated;/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\._conci_cerrar_tipo\(text, timestamptz, date, timestamptz, text\) FROM PUBLIC, anon, authenticated;/);
  });

  test('cada tipo cierra su lote con la misma clasificación que se congela al cerrar', () => {
    expect(sql).toMatch(/WHEN 'carga' THEN coalesce\(\(public\._conci_clasificacion_reportable\(p_datos\) ->> 'es_carga'\)::boolean, false\)/);
    expect(sql).toMatch(/AND public\._conci_manifiesto_es_de_tipo\(to_jsonb\(mm\), p_tipo\)/);
    expect(sql).toMatch(/AND public\._conci_ajuste_es_de_tipo\(aa\.datos_antes, aa\.datos_despues, p_tipo\)/);
  });

  test('carga mixta: sólo el cierre de carga, desde el 30/11, la diferencia contra lo ya tomado y sin duplicar el renglón aparte', () => {
    expect(sql).toMatch(/SET carga_mixta_desde = DATE '2026-11-30'/);
    expect(sql).toMatch(/IF p_tipo = 'carga' THEN\s+INSERT INTO _conci_mixta_tomar SELECT \* FROM public\._conci_carga_mixta_pendiente\(p_instante\);/);
    expect(sql).toMatch(/\) - s\.ya_nac AS d_nac/);
    expect(sql).toMatch(/AS tiene_renglon_carga/);
    expect(sql).toMatch(/'TOTAL PAX', 0,/);
    expect(sql).toMatch(/'cierre_es_carga_reportado', true,/);
  });

  test('la vista reportable sirve la carga mixta fechada en su cierre de carga y la marca', () => {
    const vista = sql.slice(sql.indexOf('CREATE VIEW public.v_conciliacion_manifiestos_reportable'));
    expect(vista).toMatch(/false AS _carga_mixta/);
    expect(vista).toMatch(/FROM public\.conciliacion_carga_mixta x\s+JOIN public\.conciliacion_cierres_subsecretaria c ON c\.id = x\.cierre_id/);
    expect(vista).toMatch(/'K' \|\| lpad\(x\.id::text, 18, '0'\), true/);
    expect(sql).toMatch(/"_carga_mixta"\s+boolean\s*\)/);
    expect(sql).toMatch(/v\.cierre_aerolinea_reportada, v\._carga_mixta/);
  });

  test('nadie escribe la carga mixta desde la API', () => {
    expect(sql).toMatch(/ALTER TABLE public\.conciliacion_carga_mixta ENABLE ROW LEVEL SECURITY;/);
    expect(sql).toMatch(/GRANT SELECT ON public\.conciliacion_carga_mixta TO authenticated;/);
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*conciliacion_carga_mixta/);
  });
});

describe('migración 076: carga mixta de cualquier día, sin contarla doble', () => {
  const sql076 = leer('supabase/migrations/076_carga_mixta_cualquier_fecha.sql');

  test('piso de noviembre, no sólo desde el 30/11', () => {
    expect(sql076).toMatch(/SET carga_mixta_desde = DATE '2026-11-01'/);
  });

  test('no toma lo que ya registró un archivo de carga mixta ni lo que tiene renglón de carga aparte en toda la tabla', () => {
    expect(sql076).toMatch(/WHERE NOT \(x\.datos \? '_origen'\)/);
    expect(sql076).toMatch(/WHERE x\.datos \? '_origen'/);
    expect(sql076).toMatch(/OR \(e\.vuelo = c\.vuelo AND e\.sentido = c\.sentido AND e\.fecha = c\.fecha AND e\.grupo = c\.grupo\)/);
    const aparte = sql076.slice(sql076.indexOf('aparte AS MATERIALIZED'), sql076.indexOf('con_kilos AS'));
    // En toda la tabla (también lo del libro), no sólo lo capturado desde el baseline.
    expect(aparte).not.toMatch(/cierre_capturado_en/);
    expect(aparte).toMatch(/IN \(SELECT c\.vuelo FROM candidatos c/);
  });

  test('la aerolínea se compara sin importar cómo venga escrita', () => {
    expect(sql076).toMatch(/WHEN t ~ '\(\^\| \)Y4\( \|\$\)' OR t LIKE '%VOLARIS%' THEN 'VOLARIS'/);
    expect(sql076).toMatch(/WHEN t ~ '\(\^\| \)XN\( \|\$\)' OR t LIKE '%MEXICANA%' THEN 'MEXICANA'/);
  });

  test('el resumen calcula la carga mixta sólo a pedido', () => {
    expect(sql076).toMatch(/CREATE FUNCTION public\.conciliacion_resumen_lote_abierto\(p_con_mixta boolean DEFAULT false\)/);
    expect(sql076).toMatch(/IF coalesce\(p_con_mixta, false\) THEN/);
  });
});

describe('reportes de carga: la carga mixta suma kilos, no operaciones', () => {
  let C;
  beforeAll(() => {
    for (const src of ['js/conci-reportes-pasajeros.js', 'js/conci-carga-catalogo.js', 'js/conci-presentacion-carga.js', 'js/conci-reportes-carga.js']) {
      new Function(leer(src))();
    }
    C = window.conciReportesCarga;
  });

  const fila = extra => ({
    id: 1, _uid: 'M1', _signo: 1, _es_ajuste: false,
    'CIERRE SUBSECRETARIA': '30/11/2026', FECHA: '30/11/2026', _portal_flight_date: null,
    'TIPO DE MANIFIESTO': 'LLEGADA', 'TIPO DE OPERACIÓN': 'NACIONAL', AEROLINEA: 'VOLARIS', '# DE VUELO': '123',
    'TOTAL PAX': 0, 'KGS. DE CARGA NACIONAL': 800, 'KGS. DE CARGA INTERNACIONAL': 0, 'KG DE CARGA TOTAL': '800',
    'HR. DE RECEPCIÓN': '10:00', cierre_es_carga_reportado: true, cierre_aerolinea_reportada: 'VOLARIS',
    _carga_mixta: false,
    ...extra
  });

  test('con _carga_mixta el oficio suma los 800 kg y ninguna operación', () => {
    const mixta = fila({ _carga_mixta: true, AEROLINEA: 'ESTAFETA', cierre_aerolinea_reportada: 'ESTAFETA' });
    const normal = fila({ id: 2, _uid: 'M2', AEROLINEA: 'ESTAFETA', cierre_aerolinea_reportada: 'ESTAFETA' });
    const columnas = C.columnas(mixta);
    expect(columnas.cargaMixta).toBe('_carga_mixta');
    const dia = filas => C.totales(C.agregar({ filas, columnas }, '2026-11-30').sub.actual.dia);
    const soloMixta = dia([mixta]);
    expect(soloMixta.total.kg).toBe(800);
    expect(soloMixta.total.ops).toBe(0);
    const soloNormal = dia([normal]);
    expect(soloNormal.total.kg).toBe(800);
    expect(soloNormal.total.ops).toBe(1);
  });
});

describe('mensaje SWEAR por tipo', () => {
  let api;
  const t = (total, nacional, internacional) => ({ total, nacional, internacional });
  const resumen = {
    fechaIso: '2026-11-30',
    cifras: {
      dia: { pax: t(19299, 17931, 1368), opsPax: t(148, 139, 9), carga: t(1450, 60, 1390), opsCarga: t(49, 7, 42) },
      mes: { pax: t(10, 5, 5), opsPax: t(1, 1, 0), carga: t(20, 10, 10), opsCarga: t(2, 1, 1) },
      anio: { pax: t(1000, 900, 100), opsPax: t(10, 9, 1), carga: t(500, 100, 400), opsCarga: t(5, 1, 4) },
      historico: { pax: t(2000, 1800, 200), opsPax: t(20, 18, 2), carga: t(900, 100, 800), opsCarga: t(9, 1, 8) }
    },
    anioAnterior: { pax: 800, carga: 400 }
  };

  beforeAll(() => {
    for (const src of ['js/conci-reportes-pasajeros.js', 'js/conci-carga-catalogo.js', 'js/conci-presentacion-carga.js',
      'js/conci-reportes-carga.js', 'js/conci-mensaje-envio.js']) new Function(leer(src))();
    api = window.conciMensajeEnvio;
  });

  test('con los dos, el mensaje de siempre', () => {
    const texto = api.componer(resumen);
    expect(texto).toBe(api.componer(resumen, { pax: true, carga: true }));
    expect(texto).toMatch(/^Se envía la información correspondiente \(carga y pasajeros\) al:/);
    expect(texto).toContain('c. Carga: 1,450 (60 Nacionales, 1,390 Internacionales).');
    expect(texto).toContain('B.\tAcumulado Carga del 1 de enero al 30 noviembre 2026: 500');
  });

  test('sólo pasajeros: sin renglones de carga', () => {
    const texto = api.componer(resumen, { pax: true, carga: false });
    expect(texto).toMatch(/^Se envía la información correspondiente \(pasajeros\) al:/);
    expect(texto).toContain('a.\tPasajeros: 19,299 (17,931 Nacionales, 1,368 Internacionales).');
    expect(texto).not.toMatch(/Carga/);
    expect(texto).toContain('A.\tAcumulado Pasajeros del 1 de enero al 30 noviembre 2026: 1,000');
  });

  test('sólo carga: sus renglones quedan como a. y b.', () => {
    const texto = api.componer(resumen, { pax: false, carga: true });
    expect(texto).toMatch(/^Se envía la información correspondiente \(carga\) al:/);
    expect(texto).toContain('a.\tCarga: 1,450 (60 Nacionales, 1,390 Internacionales).');
    expect(texto).toContain('b.\tOperaciones: 49 (7 Nacionales, 42 Internacionales).');
    expect(texto).not.toMatch(/Pasajeros/);
    expect(texto).toContain('A.\tAcumulado Carga del 1 de enero al 30 noviembre 2026: 500');
  });

  test('la ventana trae los botones Pasajeros y Carga junto a Actualizar', () => {
    const html = leer('index.html');
    const modal = html.slice(html.indexOf('id="modalConciMensaje"'));
    const actualizar = modal.indexOf('id="btn-conci-msg-actualizar"');
    const pax = modal.indexOf('id="btn-conci-msg-pax"');
    const carga = modal.indexOf('id="btn-conci-msg-carga"');
    expect(pax).toBeGreaterThan(actualizar);
    expect(carga).toBeGreaterThan(pax);
    expect(carga).toBeLessThan(modal.indexOf('id="conci-msg-texto"'));
  });
});

describe('qué cierres hay de una fecha', () => {
  let api;
  beforeAll(() => {
    document.body.innerHTML = '';
    new Function(leer('js/conci-cierre-subsecretaria.js'))();
    api = window.conciCierreSubsecretaria;
  });

  function clienteCon(filas, error = null) {
    const consulta = { select: () => consulta, eq: async () => ({ data: filas, error }) };
    return { from: () => consulta };
  }

  test('un cierre ambos cuenta para los dos; uno de carga sólo para carga', async () => {
    window.supabaseClient = clienteCon([{ id: 1, fecha_corte: '2026-11-29', tipo: 'ambos' }]);
    const ambos = await api.cierresDeFecha('2026-11-29');
    expect(ambos.pasajeros && ambos.carga).toBeTruthy();
    expect(api.avisoCierreFaltante(ambos, '2026-11-29')).toBe('');

    window.supabaseClient = clienteCon([{ id: 2, fecha_corte: '2026-11-30', tipo: 'pasajeros' }]);
    const soloPax = await api.cierresDeFecha('2026-11-30');
    expect(soloPax.carga).toBeNull();
    expect(api.avisoCierreFaltante(soloPax, '2026-11-30')).toBe('Falta el Cierre de Subsecretaría de carga del 30/11/2026.');
    expect(api.avisoCierreFaltante(soloPax, '2026-11-30', ['pasajeros'])).toBe('');
  });

  test('un día que cerró el libro (sin registro de cierre) cuenta si ya trae cifras de ese tipo', async () => {
    window.supabaseClient = clienteCon([]);
    const libro = await api.cierresDeFecha('2026-11-29', { pasajeros: true, carga: true });
    expect(api.avisoCierreFaltante(libro, '2026-11-29')).toBe('');
    const soloPax = await api.cierresDeFecha('2026-11-29', { pasajeros: true, carga: false });
    expect(api.avisoCierreFaltante(soloPax, '2026-11-29')).toBe('Falta el Cierre de Subsecretaría de carga del 29/11/2026.');
  });

  test('sin poder saberlo no se avisa nada', async () => {
    window.supabaseClient = clienteCon(null, { message: 'column tipo does not exist' });
    const cierres = await api.cierresDeFecha('2026-11-30');
    expect(cierres).toBeNull();
    expect(api.avisoCierreFaltante(cierres, '2026-11-30')).toBe('');
  });
});

describe('el botón del cierre: Pasajeros, Carga o Ambos', () => {
  const POR_TIPO = {
    pasajeros: {
      total_manifiestos: 120, ajustes_pendientes: 0, cierre_de_hoy_realizado: true, siguiente_fecha_corte: '2026-12-01',
      ultimo_cierre: { fecha_corte: '2026-11-30', cerrado_por_nombre: 'Jefa en turno', cerrado_en: '2026-11-30T23:10:00Z' }
    },
    carga: {
      total_manifiestos: 12, ajustes_pendientes: 1, cierre_de_hoy_realizado: false, siguiente_fecha_corte: '2026-11-30',
      carga_mixta_manifiestos: 3, carga_mixta_kg: 1520.4, ultimo_cierre: { fecha_corte: '2026-11-29' }
    }
  };

  function montar(respuestas) {
    document.body.innerHTML = '<button id="btn-conci-cierre-subsecretaria" class="d-none"></button>';
    window._conciCurrentUserRole = () => 'admin';
    window._conciCanCurrentUserEdit = () => true;
    window.dataManager = { permissions: {} };
    window.sessionStorage.setItem('currentUser', 'usuario@aifa.test');
    window.bootstrap = undefined;
    window.loadConciliacionManifiestos = jest.fn();
    const llamadas = [];
    window.supabaseClient = {
      auth: { signInWithPassword: jest.fn(async () => ({ error: null })) },
      rpc: jest.fn(async (nombre, params) => {
        llamadas.push({ nombre, params });
        const r = respuestas[nombre];
        return typeof r === 'function' ? r(params) : (r || { data: null, error: null });
      })
    };
    new Function(leer('js/conci-cierre-subsecretaria.js'))();
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    return llamadas;
  }

  const modal = () => document.getElementById('modal-conci-cierre-subsecretaria');
  const boton = tipo => modal().querySelector(`[data-cierre-tipo="${tipo}"]`);

  test('el tipo ya cerrado hoy se deshabilita (y Ambos); Carga dice lo pendiente y la carga mixta', async () => {
    montar({ conciliacion_resumen_lote_abierto: { data: { total_manifiestos: 132, por_tipo: POR_TIPO }, error: null } });
    window.conciCierreSubsecretaria.abrirModalCierre();
    await esperar(); await esperar();
    expect(boton('pasajeros').disabled).toBe(true);
    expect(modal().querySelector('#conci-cierre-info-pasajeros').textContent).toMatch(/Ya se realizó hoy, por Jefa en turno/);
    expect(boton('ambos').disabled).toBe(true);
    expect(boton('carga').disabled).toBe(false);
    expect(modal().querySelector('#conci-cierre-info-carga').textContent)
      .toBe('12 manifiesto(s) pendiente(s) · 1 ajuste(s) · más la carga de 3 vuelo(s) de pasajeros (1,520 kg)');
    expect(modal().querySelector('#conci-cierre-tipos-aviso').textContent).toBe('Falta el cierre de carga de hoy.');
  });

  test('debajo de cada opción, el total de pasajeros y de carga, nacionales e internacionales', async () => {
    const abiertos = { ...POR_TIPO, pasajeros: { ...POR_TIPO.pasajeros, cierre_de_hoy_realizado: false } };
    montar({ conciliacion_resumen_lote_abierto: { data: { total_manifiestos: 132, por_tipo: abiertos }, error: null } });
    window.conciReportesPasajeros = {};
    window.conciReportesCarga = {};
    window.ConciExportLoteCierre = {
      totalesDelLote: jest.fn(async () => ({
        pax: { total: 15915, nacional: 14593, internacional: 1322 },
        opsPax: { total: 128, nacional: 119, internacional: 9 },
        toneladas: { total: 1240, nacional: 53, internacional: 1187 },
        opsCarga: { total: 46, nacional: 11, internacional: 35 }
      }))
    };
    window.conciCierreSubsecretaria.abrirModalCierre();
    expect(modal().querySelector('#conci-cierre-totales-carga').textContent).toBe('Calculando pasajeros y carga…');
    await esperar(); await esperar();
    // Cada cifra en su renglón, y debajo sus operaciones.
    const renglones = t => [...modal().querySelectorAll(`#conci-cierre-totales-${t} > span`)].map(s => s.textContent);
    const PAX = ['Pasajeros: 15,915 (14,593 nacionales · 1,322 internacionales)', 'Operaciones: 128 (119 nacionales · 9 internacionales)'];
    const CARGA = ['Carga: 1,240 t (53 nacionales · 1,187 internacionales)', 'Operaciones: 46 (11 nacionales · 35 internacionales)'];
    expect(renglones('pasajeros')).toEqual(PAX);
    expect(renglones('carga')).toEqual(CARGA);
    expect(renglones('ambos')).toEqual([...PAX, ...CARGA]);
    delete window.ConciExportLoteCierre;
    delete window.conciReportesPasajeros;
    delete window.conciReportesCarga;
  });

  test('Carga: confirma, manda p_tipo carga y el resultado lo dice', async () => {
    const llamadas = montar({
      conciliacion_resumen_lote_abierto: { data: { total_manifiestos: 132, por_tipo: POR_TIPO }, error: null },
      conciliacion_cerrar_subsecretaria: {
        data: { tipo: 'carga', fecha_corte: '2026-11-30', cierres: [
          { tipo: 'carga', vacio: false, total_manifiestos: 12, total_ajustes_consumidos: 1, total_carga_mixta: 3 }
        ] },
        error: null
      }
    });
    window.conciCierreSubsecretaria.abrirModalCierre();
    await esperar(); await esperar();
    boton('carga').click();
    expect(modal().querySelector('#conci-cierre-tipo-texto').textContent).toBe('de carga');
    expect(modal().querySelector('#conci-cierre-detalle').textContent).toMatch(/12 manifiesto\(s\).*1 ajuste.*carga nacional e internacional de 3 vuelo\(s\) de pasajeros/);
    modal().querySelector('#conci-cierre-continuar').click();
    modal().querySelector('#conci-cierre-password').value = 'x';
    modal().querySelector('#conci-cierre-confirmar').click();
    await esperar(); await esperar();
    const cierre = llamadas.filter(l => l.nombre === 'conciliacion_cerrar_subsecretaria');
    expect(cierre).toHaveLength(1);
    expect(cierre[0].params).toEqual({ p_tipo: 'carga' });
    const res = modal().querySelector('#conci-cierre-resultado').textContent.replace(/\s+/g, ' ');
    expect(res).toMatch(/Carga: 12 manifiesto\(s\) cerrado\(s\), 1 ajuste\(s\) aplicado\(s\), la carga de 3 vuelo\(s\) de pasajeros\./);
    expect(res).toMatch(/Falta el Cierre de Subsecretaría de pasajeros de hoy/);
  });

  test('base sin la migración 074: sólo Ambos, y el cierre de siempre sin parámetros', async () => {
    const llamadas = montar({
      conciliacion_resumen_lote_abierto: { data: { total_manifiestos: 5, ajustes_pendientes: 0, siguiente_fecha_corte: '2026-11-30' }, error: null },
      conciliacion_cerrar_subsecretaria: params => (params
        ? { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
        : { data: { fecha_corte: '2026-11-30', total_manifiestos: 5, total_ajustes_consumidos: 0 }, error: null })
    });
    window.conciCierreSubsecretaria.abrirModalCierre();
    await esperar(); await esperar();
    expect(boton('pasajeros').disabled).toBe(true);
    expect(boton('carga').disabled).toBe(true);
    expect(boton('ambos').disabled).toBe(false);
    boton('ambos').click();
    modal().querySelector('#conci-cierre-continuar').click();
    modal().querySelector('#conci-cierre-password').value = 'x';
    modal().querySelector('#conci-cierre-confirmar').click();
    await esperar(); await esperar(); await esperar();
    const cierre = llamadas.filter(l => l.nombre === 'conciliacion_cerrar_subsecretaria');
    expect(cierre.map(c => c.params)).toEqual([{ p_tipo: 'ambos' }, undefined]);
    expect(modal().querySelector('#conci-cierre-resultado').textContent).toMatch(/5\s*manifiestos quedaron cerrados/);
  });

  test('al abrir el cierre se pide el resumen con la carga mixta; al refrescar la tabla, sin ella', async () => {
    const llamadas = montar({ conciliacion_resumen_lote_abierto: { data: { total_manifiestos: 132, por_tipo: POR_TIPO }, error: null } });
    window._conciCierreOnSummaryData([]);
    await esperar();
    window.conciCierreSubsecretaria.abrirModalCierre();
    await esperar(); await esperar();
    const resumenes = llamadas.filter(l => l.nombre === 'conciliacion_resumen_lote_abierto').map(l => l.params);
    expect(resumenes[0]).toBeUndefined();
    expect(resumenes).toContainEqual({ p_con_mixta: true });
  });

  test('Regresar vuelve a los tres botones', async () => {
    montar({ conciliacion_resumen_lote_abierto: { data: { total_manifiestos: 132, por_tipo: POR_TIPO }, error: null } });
    window.conciCierreSubsecretaria.abrirModalCierre();
    await esperar(); await esperar();
    boton('carga').click();
    expect(modal().querySelector('#conci-cierre-paso-0').classList.contains('d-none')).toBe(true);
    modal().querySelector('#conci-cierre-regresar').click();
    expect(modal().querySelector('#conci-cierre-paso-0').classList.contains('d-none')).toBe(false);
    expect(modal().querySelector('#conci-cierre-paso-1').classList.contains('d-none')).toBe(true);
  });
});

describe('el cierre con foto (078): entra exactamente lo revisado', () => {
  const ABIERTOS = {
    pasajeros: { total_manifiestos: 120, ajustes_pendientes: 0, cierre_de_hoy_realizado: false, siguiente_fecha_corte: '2026-12-07' },
    carga: { total_manifiestos: 12, ajustes_pendientes: 0, cierre_de_hoy_realizado: false, siguiente_fecha_corte: '2026-12-07' }
  };
  const enMinutos = m => new Date(Date.now() + m * 60000).toISOString();
  const foto = extra => ({
    foto_id: 'f-1', tipo: 'carga', instante: new Date().toISOString(), expira_en: enMinutos(50), fecha_corte: '2026-12-07',
    filas: [{ id: 1 }, { id: 2 }], ajustes: [], mixta: [{ manifiesto_id: 9, kg_nacional: 300, kg_internacional: 0 }], ...extra
  });

  function montar(respuestas) {
    document.body.innerHTML = '<button id="btn-conci-cierre-subsecretaria" class="d-none"></button>';
    window._conciCurrentUserRole = () => 'admin';
    window._conciCanCurrentUserEdit = () => true;
    window.dataManager = { permissions: {} };
    window.sessionStorage.setItem('currentUser', 'usuario@aifa.test');
    window.bootstrap = undefined;
    window.loadConciliacionManifiestos = jest.fn();
    window.conciReportesPasajeros = {};
    window.conciReportesCarga = {};
    window.ConciExportLoteCierre = {
      totalesDelLote: jest.fn(async () => null),
      analizarFoto: jest.fn(() => ({ cifras: {
        pax: { total: 0, nacional: 0, internacional: 0 }, opsPax: { total: 0, nacional: 0, internacional: 0 },
        toneladas: { total: 7, nacional: 2, internacional: 5 }, opsCarga: { total: 2, nacional: 1, internacional: 1 }
      } })),
      descargarFoto: jest.fn(async () => true)
    };
    const llamadas = [];
    window.supabaseClient = {
      auth: { signInWithPassword: jest.fn(async () => ({ error: null })) },
      rpc: jest.fn(async (nombre, params) => {
        llamadas.push({ nombre, params });
        const r = respuestas[nombre];
        return typeof r === 'function' ? r(params) : (r || { data: null, error: null });
      })
    };
    new Function(leer('js/conci-cierre-subsecretaria.js'))();
    document.dispatchEvent(new window.Event('DOMContentLoaded'));
    return llamadas;
  }
  afterEach(() => {
    delete window.ConciExportLoteCierre;
    delete window.conciReportesPasajeros;
    delete window.conciReportesCarga;
  });

  const modal = () => document.getElementById('modal-conci-cierre-subsecretaria');
  const resumen = { data: { total_manifiestos: 132, por_tipo: ABIERTOS }, error: null };
  const abrirYElegir = async tipo => {
    window.conciCierreSubsecretaria.abrirModalCierre();
    await esperar(); await esperar();
    modal().querySelector(`[data-cierre-tipo="${tipo}"]`).click();
    await esperar(); await esperar(); await esperar();
  };
  const recuadro = () => modal().querySelector('#conci-cierre-foto').textContent.replace(/\s+/g, ' ');

  test('al elegir el tipo se toma la foto: totales, Excel y vencimiento; el cierre usa la foto', async () => {
    const llamadas = montar({
      conciliacion_resumen_lote_abierto: resumen,
      conciliacion_cierre_tomar_foto: { data: foto(), error: null },
      conciliacion_cerrar_subsecretaria_foto: {
        data: { tipo: 'carga', fecha_corte: '2026-12-07', cierres: [{ tipo: 'carga', vacio: false, total_manifiestos: 2, total_carga_mixta: 1 }] },
        error: null
      }
    });
    await abrirYElegir('carga');
    expect(llamadas.filter(l => l.nombre === 'conciliacion_cierre_tomar_foto').map(l => l.params)).toEqual([{ p_tipo: 'carga' }]);
    expect(recuadro()).toMatch(/Lista del cierre congelada a las \d\d:\d\d\./);
    expect(recuadro()).toMatch(/Carga: 7 t \(2 nacionales · 5 internacionales\)/);
    expect(recuadro()).toMatch(/quedan 50 min/);
    expect(modal().querySelector('#conci-cierre-detalle').textContent).toMatch(/2 manifiesto\(s\) capturado\(s\) hasta las .* carga nacional e internacional de 1 vuelo/);

    const continuar = modal().querySelector('#conci-cierre-continuar');
    expect(continuar.textContent).toBe('Confirmar');
    expect(continuar.disabled).toBe(false);

    modal().querySelector('[data-foto-accion="descargar"]').click();
    await esperar();
    expect(window.ConciExportLoteCierre.descargarFoto).toHaveBeenCalledWith(expect.objectContaining({ foto_id: 'f-1' }));

    continuar.click();
    modal().querySelector('#conci-cierre-password').value = 'x';
    modal().querySelector('#conci-cierre-confirmar').click();
    await esperar(); await esperar();
    expect(llamadas.filter(l => l.nombre === 'conciliacion_cerrar_subsecretaria_foto').map(l => l.params)).toEqual([{ p_foto: 'f-1' }]);
    expect(llamadas.some(l => l.nombre === 'conciliacion_cerrar_subsecretaria')).toBe(false);
    expect(modal().querySelector('#conci-cierre-resultado').textContent).toMatch(/Carga:\s*2 manifiesto/);
  });

  test('si algo cambió desde la foto no se cierra nada y se ofrece tomar otra', async () => {
    let fotos = 0;
    const llamadas = montar({
      conciliacion_resumen_lote_abierto: resumen,
      conciliacion_cierre_tomar_foto: () => { fotos++; return { data: foto({ foto_id: `f-${fotos}` }), error: null }; },
      conciliacion_cerrar_subsecretaria_foto: {
        data: null,
        error: { code: '40001', hint: 'conci_foto_cambio', message: 'Desde la foto de las 10:00 cambió lo que entra al cierre: 1 manifiesto(s) se editaron (VIVA 1234 del 07/12/2026). No se cerró nada.' }
      }
    });
    await abrirYElegir('carga');
    modal().querySelector('#conci-cierre-continuar').click();
    modal().querySelector('#conci-cierre-password').value = 'x';
    modal().querySelector('#conci-cierre-confirmar').click();
    await esperar(); await esperar();
    const msg = modal().querySelector('#conci-cierre-msg');
    expect(msg.textContent).toMatch(/VIVA 1234 del 07\/12\/2026\)\. No se cerró nada/);
    expect(modal().querySelector('#conci-cierre-resultado').classList.contains('d-none')).toBe(true);

    msg.querySelector('[data-foto-accion="retomar"]').click();
    await esperar(); await esperar(); await esperar();
    expect(fotos).toBe(2);
    expect(modal().querySelector('#conci-cierre-paso-1').classList.contains('d-none')).toBe(false);
    expect(modal().querySelector('#conci-cierre-paso-2').classList.contains('d-none')).toBe(true);
    expect(modal().querySelector('#conci-cierre-continuar').disabled).toBe(false);

    modal().querySelector('#conci-cierre-continuar').click();
    modal().querySelector('#conci-cierre-password').value = 'x';
    modal().querySelector('#conci-cierre-confirmar').click();
    await esperar(); await esperar();
    expect(llamadas.filter(l => l.nombre === 'conciliacion_cerrar_subsecretaria_foto').map(l => l.params.p_foto)).toEqual(['f-1', 'f-2']);
  });

  test('una foto vencida no deja confirmar', async () => {
    const llamadas = montar({
      conciliacion_resumen_lote_abierto: resumen,
      conciliacion_cierre_tomar_foto: { data: foto({ expira_en: enMinutos(-1) }), error: null }
    });
    await abrirYElegir('carga');
    expect(recuadro()).toMatch(/La lista del cierre congelada venció a las \d\d:\d\d \(dura 50 minutos\)/);
    expect(modal().querySelector('#conci-cierre-continuar').disabled).toBe(true);
    expect(modal().querySelector('[data-foto-accion="descargar"]')).toBeNull();
    expect(llamadas.some(l => /cerrar_subsecretaria/.test(l.nombre))).toBe(false);
  });

  test('una foto sin nada no deja confirmar', async () => {
    montar({
      conciliacion_resumen_lote_abierto: resumen,
      conciliacion_cierre_tomar_foto: { data: foto({ filas: [], mixta: [] }), error: null }
    });
    await abrirYElegir('pasajeros');
    expect(recuadro()).toMatch(/No hay nada que cerrar en la lista/);
    expect(modal().querySelector('#conci-cierre-continuar').disabled).toBe(true);
  });

  test('sin la migración 078: el cierre de siempre, y lo dice', async () => {
    const llamadas = montar({
      conciliacion_resumen_lote_abierto: resumen,
      conciliacion_cierre_tomar_foto: { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } },
      conciliacion_cerrar_subsecretaria: { data: { tipo: 'pasajeros', fecha_corte: '2026-12-07', cierres: [] }, error: null }
    });
    await abrirYElegir('pasajeros');
    expect(recuadro()).toMatch(/congelar la lista del cierre .*corre la migración 078/);
    const continuar = modal().querySelector('#conci-cierre-continuar');
    expect(continuar.disabled).toBe(false);
    continuar.click();
    modal().querySelector('#conci-cierre-password').value = 'x';
    modal().querySelector('#conci-cierre-confirmar').click();
    await esperar(); await esperar();
    expect(llamadas.filter(l => l.nombre === 'conciliacion_cerrar_subsecretaria').map(l => l.params)).toEqual([{ p_tipo: 'pasajeros' }]);
  });

  test('migración 078: compara la foto bajo el lock y cierra en el instante de la foto', () => {
    const sql = leer('supabase/migrations/078_cierre_con_foto.sql');
    expect(sql).toMatch(/v_expira := v_instante \+ interval '50 minutes'/);
    // Tomar la foto y cerrar con ella, los dos con el lock de la contabilidad.
    expect(sql.match(/PERFORM public\._conci_lock_contabilidad\(\);/g)).toHaveLength(2);
    expect(sql).toMatch(/v_ahora := public\._conci_foto_contenido\(v_tipos, v_instante, v_baseline\);\s+IF v_ahora IS DISTINCT FROM v_antes THEN/);
    expect(sql).toMatch(/HINT = 'conci_foto_cambio'/);
    expect(sql).toMatch(/_conci_cerrar_tipo\(v_tipo, v_instante, v_hoy, v_baseline, v_nombre\)/);
    expect(sql).toMatch(/f\.creado_por IS DISTINCT FROM auth\.uid\(\)/);
  });
});

describe('Exportar › Próximo cierre: la carga mixta del lote', () => {
  const api = require('../js/conci-export-lote-cierre.js');
  const pax = extra => ({
    id: 10, FECHA: '30/11/2026', AEROLINEA: 'VOLARIS', '# DE VUELO': 'Y4 100', 'TIPO DE MANIFIESTO': 'LLEGADA',
    'TIPO DE OPERACIÓN': 'NACIONAL', 'TOTAL PAX': 150, 'KGS. DE CARGA NACIONAL': 300, 'KGS. DE CARGA INTERNACIONAL': 0,
    'KG DE CARGA TOTAL': null, cierre_es_carga_reportado: false, ...extra
  });

  test('toma los kilos de pasajeros de cualquier día desde noviembre (076) como carga sin pasajeros', () => {
    const filas = api.filasCargaMixta([pax(), pax({ id: 11, FECHA: '29/11/2026', '# DE VUELO': 'Y4 101' }), pax({ id: 12, FECHA: '31/10/2026' })]);
    expect(filas.map(f => f.id)).toEqual([10, 11]);
    expect(filas[0]).toMatchObject({ id: 10, 'TOTAL PAX': 0, 'KGS. DE CARGA NACIONAL': 300, cierre_es_carga_reportado: true, _carga_mixta: true });
  });

  test('si el vuelo ya trae su renglón de carga aparte, no se toma otra vez', () => {
    const aparte = pax({ id: 12, 'TOTAL PAX': 0, 'KGS. DE CARGA NACIONAL': 300, cierre_es_carga_reportado: true });
    expect(api.filasCargaMixta([pax(), aparte])).toHaveLength(0);
  });

  test('captura vieja sólo con el total: va del lado de TIPO DE OPERACIÓN', () => {
    const [f] = api.filasCargaMixta([pax({ 'KGS. DE CARGA NACIONAL': null, 'KG DE CARGA TOTAL': '700', 'TIPO DE OPERACIÓN': 'INTERNACIONAL' })]);
    expect(f['KGS. DE CARGA INTERNACIONAL']).toBe(700);
    expect(f['KGS. DE CARGA NACIONAL']).toBe(0);
  });
});
