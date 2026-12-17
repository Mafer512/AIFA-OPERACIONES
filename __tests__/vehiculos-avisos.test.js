/**
 * Vehículos: «Próximos vencimientos» y avisos al teléfono o la computadora.
 *  · La base decide qué vence y a quién avisar (db/vehiculos_avisos.sql): un aviso
 *    al día, a las 8:00, con lo que vence en 30, 15, 7, 3 o 1 día, hoy, o ya venció.
 *  · La función agenda-alertas lo manda (tipo veh_vence) y sw.js lo abre en vehículos.
 *  · En el módulo: botón «Avisos», y a quien tiene el módulo y aún no los recibe en
 *    este equipo, se le invita a activarlos.
 * Los nombres y vehículos de aquí son inventados.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { stripTypeScriptTypes } = require('node:module');

const raiz = path.resolve(__dirname, '..');
const leer = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');

function iso(dias) {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/* La función de avisos, sin Deno: sólo lo que arma el mensaje. */
function funcionAvisos() {
  let ts = leer('supabase/functions/agenda-alertas/index.ts');
  ts = ts.slice(0, ts.indexOf('Deno.serve(')).replace(/^import .*$/gm, '').replace(/^export function/gm, 'function');
  const js = stripTypeScriptTypes(ts);
  return new Function(js + '\nreturn { avisoVehiculos, armarAviso };')();
}

describe('la base (db/vehiculos_avisos.sql)', () => {
  const sql = leer('db/vehiculos_avisos.sql');

  test('un aviso al día con lo que toca, sin repetirse', () => {
    expect(sql).toMatch(/cron\.schedule\('vehiculos-avisos-diario', '0 14 \* \* \*'/);
    expect(sql).toMatch(/cron\.unschedule\(jobid\) FROM cron\.job WHERE jobname = 'vehiculos-avisos-diario'/);
    expect(sql).toMatch(/x\.dias IN \(30, 15, 7, 3, 1, 0\)\s+OR \(x\.dias < 0 AND x\.dias >= -365 AND \(-x\.dias\) % 7 = 0\)/);
    expect(sql).toMatch(/'veh:' \|\| v_hoy/);
    expect(sql).toMatch(/ON CONFLICT \(user_id, clave\) DO NOTHING/);
    // Verificación semestral, como en la pantalla; los dados de baja no cuentan.
    expect(sql).toMatch(/\(d\.fecha \+ interval '6 months'\)::date/);
    expect(sql).toMatch(/coalesce\(c\.estado, 'Activo'\) <> 'Baja'/);
  });

  test('a quién: quien tiene el módulo en su lista; quien ve todo, sólo si lo activa', () => {
    expect(sql).toMatch(/x\.s \? 'coord-auditoria' THEN 'explicito'/);
    expect(sql).toMatch(/p\.activo IS TRUE OR \(p\.activo IS NULL AND a\.acc = 'explicito'\)/);
    expect(sql).toMatch(/a\.clave = 'OPERACIONES' AND ua\.estado = 'ACTIVO'/);
  });

  test('nadie lee la tabla directo; elegir y probar piden tener el módulo', () => {
    expect(sql).toMatch(/REVOKE ALL ON public\.vehiculo_avisos_personas FROM anon, authenticated/);
    ['_vehiculos_acceso(uuid)', 'vehiculos_avisos_destinatarios()', '_vehiculos_vencimientos(date)', 'vehiculos_avisos_preparar(date)']
      .forEach((f) => expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon, authenticated`));
    expect((sql.match(/RAISE EXCEPTION 'No tienes acceso al módulo de vehículos'/g) || []).length).toBe(2);
  });

  test('la fila acepta el tipo nuevo, con los de antes, y la app de Android también los recibe', () => {
    expect(sql).toMatch(/DROP CONSTRAINT IF EXISTS agenda_alertas_envios_tipo_chk/);
    ['dia_antes', 'antes', 'seg_entrega', 'seg_subregreso', 'veh_vence'].forEach((t) => expect(sql).toMatch(new RegExp(`'${t}'`)));
    expect(sql).toMatch(/'avisos', v_avisos \|\| v_cal \|\| v_veh/);
    // Los de vehículos y los de la Agenda de Comités, nunca los de Seguimiento (llegan por su lado).
    expect(sql).toMatch(/e\.tipo NOT LIKE 'seg\\_%' AND e\.datos \? 'aviso_titulo'/);
    expect(sql).toMatch(/AND e\.creado_en > now\(\) - interval '60 minutes'/);
    expect(sql).toMatch(/WHEN e\.tipo = 'veh_vence' THEN 'veh@' \|\| e\.id ELSE 'ag@' \|\| coalesce\(e\.clave, e\.id::text\)/);
  });

  test('db/app_avisos_comites.sql es la misma app_avisos que la de vehículos', () => {
    const solo = fs.readFileSync(path.join(__dirname, '..', 'db', 'app_avisos_comites.sql'), 'utf8');
    const fn = t => t.slice(t.indexOf('CREATE OR REPLACE FUNCTION public.app_avisos'), t.indexOf('$function$;', t.indexOf('CREATE OR REPLACE FUNCTION public.app_avisos')));
    expect(fn(solo)).toBe(fn(sql));
    expect(solo).toMatch(/^BEGIN;$/m);
    expect(solo).toMatch(/^COMMIT;$/m);
  });
});

describe('la función agenda-alertas y el service worker', () => {
  const { avisoVehiculos, armarAviso } = funcionAvisos();

  test('deja el texto de cada aviso (menos los de Seguimiento) para la app de Android', () => {
    const ts = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'agenda-alertas', 'index.ts'), 'utf8');
    expect(ts).toMatch(/f\.tipo\.startsWith\('seg_'\) \? \{\}\s*: \{ datos: \{ \.\.\.\(f\.datos \|\| \{\}\), aviso_titulo: armado\.titulo, aviso_cuerpo: armado\.cuerpo \} \}/);
    // También cuando no tiene navegador registrado: justo ése es el que sólo tiene la app.
    expect(ts).toMatch(/estado: 'sin_dispositivo', dispositivos: 0, entregados: 0, enviado_en: new Date\(\)\.toISOString\(\), \.\.\.texto/);
  });
  const uno = { codigo: 'AIFA-07', nombre: 'Ford Prueba', rubro: 'poliza', fecha: '2026-12-21', dias: 7 };

  test('un vencimiento: el texto de la base, la fecha y abre vehículos', () => {
    const a = avisoVehiculos({ items: [uno], aviso_titulo: '🚗 AIFA-07 · Póliza vence en 7 días', aviso_cuerpo: 'Ford Prueba · póliza…' }, 5, '2026-12-14');
    expect(a).toMatchObject({ tipo: 'veh_vence', titulo: '🚗 AIFA-07 · Póliza vence en 7 días', url: '?veh_aviso=1#coord-auditoria', vehiculos: true, tag: 'veh-2026-12-14', insistente: false });
    expect(a.sesion).toMatchObject({ siglas: 'AIFA-07', etiqueta: 'EN 7 DÍAS', marca: 'AIFA · VEHÍCULOS', fecha: '2026-12-21', color: '#c2410c' });
    expect(a.sesion.bloques.map((b) => b.txt)).toEqual(['21 dic 2026', 'Póliza', 'Catálogo de vehículos']);
  });

  test('varios, con uno vencido: insiste y lo marca en rojo', () => {
    const items = [{ ...uno, rubro: 'verificacion', dias: -14, fecha: '2026-11-30' }, uno];
    const a = armarAviso({ id: 9, tipo: 'veh_vence', datos: { items, aviso_titulo: 't', aviso_cuerpo: 'c' } });
    expect(a.sesion).toMatchObject({ siglas: '2 avisos', etiqueta: 'VENCIDO', color: '#b91c1c' });
    expect(a.sesion.bloques[1].txt).toBe('Verificación, Póliza');
    expect(a.insistente).toBe(true);
    // La prueba no reemplaza al aviso del día.
    expect(avisoVehiculos({ items: [], prueba: true }, 41, '2026-12-14').tag).toBe('veh-prueba-41');
  });

  test('un equipo que rechaza los avisos con 403 (otra llave) se quita, como los que ya no existen', () => {
    expect(leer('supabase/functions/agenda-alertas/index.ts')).toMatch(/code === 404 \|\| code === 410 \|\| code === 403\) await sb\.from\('push_subscriptions'\)\.delete\(\)/);
  });

  test('sw.js: botón «Ver los vehículos» y, con la app abierta, va directo', () => {
    const sw = leer('sw.js');
    expect(sw).toMatch(/data\.tarea \|\| data\.calendario \|\| data\.vehiculos(?: \|\| data\.\w+)*\) acciones\.push/);
    expect(sw).toMatch(/else if \(d\.vehiculos\) mia\.postMessage\(\{ tipo: 'aifa-abrir-vehiculos'/);
    expect((sw.match(/data\.vehiculos \? \{ vehiculos: true \} : \{\}/g) || []).length).toBe(2);
  });
});

/* ---------- En la página ---------- */
const VEH = ['v1', 'v2', 'v3'];

function pagina({ estado = { acceso: 'explicito', activo: true, elegido: false }, equipo = 'inactivo', activar = { ok: true } } = {}) {
  const w = new JSDOM(`<!doctype html><html><head></head><body>
    <div id="main-app"></div>
    <div id="veh-toast-container"></div><input id="veh-search"><div id="veh-loading"></div><div id="veh-empty"></div>
    <div id="veh-kpi-row">${[['total', 'total'], ['activos', 'activos'], ['mantenimiento', 'mantenimiento'], ['poliza', 'vigencia'], ['verif', 'verif']]
      .map(([k, id]) => `<button class="veh-kpi" data-veh-kpi="${k}"><b id="veh-kpi-${id}"></b></button>`).join('')}</div>
    <select id="veh-filter-estado"><option value="all"></option><option>Activo</option><option>Mantenimiento</option><option>Baja</option></select>
    <div id="veh-venc" hidden></div>
    <button id="veh-avisos-btn"><i class="fas fa-bell"></i><span>Avisos</span></button>
    <div id="veh-grid-wrapper"><div id="veh-grid"></div></div>
    <div id="veh-list-wrapper"><table><tbody id="veh-table-body"></tbody></table></div>
  </body></html>`, { url: 'http://localhost/', runScripts: 'outside-only' }).window;
  w.sessionStorage.setItem('user_role', 'editor');
  const rpcs = [];
  const tablas = {
    catalogo_vehiculos: [
      { id: 'v1', codigo_aifa: 'AIFA-01', marca: 'Ford', submarca: 'Prueba', tipo_vehiculo: 'Camioneta', anio_modelo: 2022, placas: 'XYZ123', estado: 'Activo', vigencia_seguro: iso(5), responsable_nombre: 'Ing. Ana Demo Ejemplo' },
      { id: 'v2', codigo_aifa: 'AIFA-02', marca: 'Nissan', submarca: 'Demo', tipo_vehiculo: 'Camioneta', estado: 'Activo', vigencia_seguro: iso(200) },
      { id: 'v3', codigo_aifa: 'AIFA-03', marca: 'Ford', submarca: 'Baja', tipo_vehiculo: 'Camioneta', estado: 'Baja', vigencia_seguro: iso(-3) },
    ],
    vehiculo_documentos: [{ id: 'd1', vehiculo_id: 'v2', tipo: 'verificacion', fecha: iso(-190), created_at: '2026-01-01' }],
    vehiculo_mantenimientos: [{ id: 'm1', vehiculo_id: 'v2', tipo: 'Preventivo', descripcion: 'Servicio', fecha: iso(-60), proximo_mantenimiento: iso(12), created_at: '2026-01-01' }],
  };
  const consulta = (nombre) => {
    const q = { select() { return q; }, order() { return q; }, eq() { return q; },
      then(ok, ko) { return Promise.resolve({ data: (tablas[nombre] || []).map((r) => ({ ...r })), error: null }).then(ok, ko); } };
    return q;
  };
  w.ensureSupabaseClient = async () => ({
    from: consulta,
    auth: { getSession: async () => ({ data: { session: w.__sinSesion ? null : { user: { id: 'u1' } } } }) },
    rpc: async (nombre, args) => {
      rpcs.push([nombre, args]);
      if (nombre === 'vehiculos_avisos_elegir') { estado = { ...estado, activo: args.p_activo, elegido: true }; return { data: estado, error: null }; }
      if (nombre === 'vehiculos_avisos_mi_estado') return { data: estado, error: null };
      return { data: 1, error: null };
    },
  });
  const push = { estado: jest.fn(async () => equipo), activar: jest.fn(async () => { if (activar.ok) equipo = 'activo'; return activar; }), despachar: jest.fn(async () => ({ ok: true })) };
  w.AifaPush = push;
  const instancia = (el) => ({ show() { el.classList.add('show'); }, hide() { el.classList.remove('show'); } });
  w.bootstrap = { Modal: { getOrCreateInstance: instancia, getInstance: instancia } };
  w.HTMLElement.prototype.scrollIntoView = () => {};
  w.eval(leer('js/vehiculos.js'));
  const listo = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
  return { w, rpcs, push, listo, m: w.vehiculosModule, doc: w.document };
}

describe('en el módulo', () => {
  test('los indicadores sirven: al tocarlos salen justo los vehículos que cuentan, y se quitan', async () => {
    const p = pagina();
    p.m.init(); await p.listo();
    const kpi = (k) => p.doc.querySelector(`[data-veh-kpi="${k}"]`);
    const vistos = () => [...p.doc.querySelectorAll('#veh-grid [data-veh-id]')].map((x) => x.dataset.vehId);
    const barra = () => p.doc.getElementById('veh-foco');
    expect(vistos()).toEqual(['v1', 'v2', 'v3']);
    expect(barra().hidden).toBe(true);
    for (const k of ['poliza', 'verif', 'activos', 'mantenimiento']) {
      kpi(k).click();
      expect([k, vistos().length]).toEqual([k, Number(kpi(k).querySelector('b').textContent)]);
      expect(kpi(k).getAttribute('aria-pressed')).toBe('true');
      expect(p.doc.querySelectorAll('[data-veh-kpi].is-on')).toHaveLength(1);
    }
    expect(barra().textContent).toContain('Ningún vehículo está en mantenimiento');
    kpi('poliza').click();
    expect(vistos()).toEqual(['v1']);
    expect(barra().textContent).toContain('Pólizas por vencer · 1 vehículo');
    kpi('verif').click();
    expect(vistos()).toEqual(['v2', 'v1']);              // primero la vencida, al final la que no tiene registro
    // Con una búsqueda puesta, el indicador empieza limpio: salen todos los que cuenta.
    p.doc.getElementById('veh-search').value = 'nissan';
    kpi('poliza').click();
    expect(vistos()).toEqual(['v1']);
    kpi('poliza').click();                                // otra vez: se quita
    expect(vistos()).toHaveLength(3);
    kpi('verif').click();
    expect(barra().querySelector('button').getAttribute('onclick')).toBe("window.vehiculosModule.tocarIndicador('total')");
    p.m.tocarIndicador('total');                          // «Quitar filtro»
    expect(vistos()).toHaveLength(3);
    expect(barra().hidden).toBe(true);
  });

  test('sin sesión no pregunta a la base por los avisos (evita «permission denied» en Supabase)', async () => {
    const p = pagina();
    p.w.__sinSesion = true;
    p.m.init(); await p.listo();
    expect(p.rpcs.some(([n]) => n === 'vehiculos_avisos_mi_estado')).toBe(false);
    expect(p.doc.getElementById('veh-avisos-btn').hidden).toBe(true);
  });

  test('la tabla se ve limpia: placas, responsable con iniciales y lápiz sólo al pasar', async () => {
    const p = pagina();
    p.m.init(); await p.listo(); p.m.setView('list');
    const fila = p.doc.querySelector('#veh-table-body tr.veh-fila');
    expect(fila.querySelector('.veh-fija .veh-cod').textContent).toBe('AIFA-01');
    expect(fila.querySelector('.veh-v small').textContent).toBe('Camioneta · 2022');
    expect(fila.querySelector('.veh-placa').textContent).toBe('XYZ123');
    expect(fila.querySelector('.veh-resp .veh-ini').textContent).toBe('AD');        // sin el «Ing.»
    expect(fila.querySelector('.veh-lapiz')).not.toBeNull();
    expect(fila.querySelector('.veh-pill.is-mal').textContent).toBe('Vence en 5 d');
    expect(p.doc.getElementById('veh-docs-styles').textContent).toMatch(/tr\.veh-fila:hover \.veh-lapiz/);
    // Encabezado marino (con más peso que el casi blanco de style.css) que sigue arriba al bajar.
    expect(p.doc.getElementById('veh-docs-styles').textContent).toContain('table.veh-tabla.table > thead > tr > th{background:#12304f');
    await p.listo();
    expect(p.doc.getElementById('veh-thead-flota')).not.toBeNull();
    expect(p.doc.getElementById('veh-thead-flota').hidden).toBe(true);           // arriba de la tabla, no hace falta
  });

  test('próximos vencimientos: lo vencido o por vencer en 30 días, primero lo más urgente; sin los de baja', async () => {
    const p = pagina();
    p.m.init(); await p.listo();
    const box = p.doc.getElementById('veh-venc');
    expect(box.hidden).toBe(false);
    const items = [...box.querySelectorAll('.veh-venc-it b')].map((b) => b.textContent);
    expect(items).toEqual(['AIFA-02 · Verificación vehicular', 'AIFA-01 · Póliza de seguro', 'AIFA-02 · Próximo mantenimiento']);
    expect(box.textContent).not.toContain('AIFA-03');
    expect(box.textContent).toContain('1 ya vencido');
    expect(p.doc.getElementById('veh-kpi-verif').textContent).toBe('2');           // una vencida y uno sin verificación
  });

  test('a quien tiene el módulo y no recibe avisos en este equipo, se le invita; «Activar» hace las dos cosas', async () => {
    const p = pagina();
    p.w.dispatchEvent(new p.w.Event('aifa:login'));
    await new Promise((r) => setTimeout(r, 6100)); await p.listo();
    const card = p.doc.getElementById('veh-nudge');
    expect(card.textContent).toContain('Activa los avisos de vehículos');
    await p.m.activarAvisos(); await p.listo();
    expect(p.rpcs).toContainEqual(['vehiculos_avisos_elegir', { p_activo: true }]);
    expect(p.push.activar).toHaveBeenCalled();
    expect(p.doc.getElementById('veh-nudge')).toBeNull();
    expect(p.doc.getElementById('veh-avisos-body').textContent).toContain('¡Listo!');
    expect(p.doc.getElementById('veh-avisos-btn').textContent).toContain('Avisos activados');
  }, 15000);

  test('«Ahora no» lo guarda 3 días; quien ve todo y no lo pidió, no recibe la invitación', async () => {
    const p = pagina();
    p.w.dispatchEvent(new p.w.Event('aifa:login'));
    await new Promise((r) => setTimeout(r, 6100)); await p.listo();
    p.m.posponerAvisos();
    expect(p.doc.getElementById('veh-nudge')).toBeNull();
    expect(Number(p.w.localStorage.getItem('veh-avisos-pospuesto'))).toBeGreaterThan(0);

    const g = pagina({ estado: { acceso: 'general', activo: false, elegido: false } });
    g.w.dispatchEvent(new g.w.Event('aifa:login'));
    await new Promise((r) => setTimeout(r, 6100)); await g.listo();
    expect(g.doc.getElementById('veh-nudge')).toBeNull();
  }, 20000);

  test('si el equipo no puede, lo explica y deja activados los avisos para sus otros equipos', async () => {
    const p = pagina({ activar: { ok: false, motivo: 'bloqueado' } });
    p.m.init(); await p.listo();
    await p.m.activarAvisos(); await p.listo();
    const txt = p.doc.getElementById('veh-avisos-body').textContent;
    expect(txt).toContain('bloqueadas las notificaciones');
    expect(txt).toContain('quedaron activados para tus otros equipos');
    await p.m.probarAvisos();
    expect(p.rpcs.map((r) => r[0])).toContain('vehiculos_avisos_probar');
  });
});
