/** @jest-environment jsdom */
// Ficha de Muebles y Bienes e indicadores que filtran. Todos los datos son inventados.
const fs = require('fs');
const path = require('path');

const fuente = fs.readFileSync(path.join(__dirname, '..', 'js', 'muebles-bienes.js'), 'utf8');
const espera = () => new Promise(r => setTimeout(r, 20));
const $ = id => document.getElementById(id);

const BIENES = [
  { id: 'b1', familia: 'Equipo KW', descripcion: 'Radio de ejemplo', numero_serie: 'DEMO-1 REEMPLAZADO POR EL DEMO-9', cantidad: 1, area_responsable: 'Área Uno', resguardo_folio: 'DO/CA/1', fecha_resguardo: '2024-01-10', responsable: 'Ana Demo Ejemplo', observaciones: '<img src=x onerror=alert(1)>', fuente_hoja: null },
  { id: 'b2', familia: 'Equipo KW', descripcion: 'Radio de ejemplo', numero_serie: 'DEMO-2', cantidad: 5, area_responsable: 'Área Uno', resguardo_folio: 'DO/CA/1', responsable: 'Luis Prueba Muestra' },
  { id: 'b3', familia: 'Mobiliario Dir. Opn.', descripcion: 'Silla de ejemplo', numero_serie: 'DEMO-3', cantidad: 1, area_responsable: 'Área Dos', resguardo_folio: 'DO/CA/10', responsable: 'Ana Demo Ejemplo' },
  { id: 'b4', familia: 'Mobiliario Dir. Opn.', descripcion: 'Silla de ejemplo', numero_serie: 'DEMO-4', cantidad: 1, area_responsable: 'DISPONIBLE', resguardo_folio: 'DISPONIBLE', responsable: 'DISPONIBLE' }
];
const DOC = { id: 'd1', tipo_documento: 'click', nombre_original: 'ejemplo.pdf', storage_path: 'x', sha256: 'a', version: 2, tamano_bytes: 2097152, created_at: '2026-03-04T12:00:00Z' };

async function montar(rol = 'admin') {
  document.head.innerHTML = '';
  document.body.innerHTML = '<div><div id="coord-auditoria-section"></div></div>';
  sessionStorage.setItem('user_role', rol);
  delete window.dataManager;
  window.bootstrap = { Modal: {
    getOrCreateInstance: el => ({ show: () => el.classList.add('show'), hide: () => el.classList.remove('show') }),
    getInstance: el => ({ hide: () => el.classList.remove('show') })
  } };
  global.bootstrap = window.bootstrap;
  const consulta = tabla => {
    let bien = null;
    const q = { select: () => q, order: () => q, eq: (_c, v) => { bien = v; return q; }, then: ok => ok({ error: null, data:
      tabla === 'muebles_bienes' ? BIENES.map(b => ({ ...b }))
        : bien === null ? [{ bien_id: 'b1', documento_id: 'd1' }]
          : bien === 'b1' ? [{ documento: DOC }] : [] }) };
    return q;
  };
  window.ensureSupabaseClient = async () => ({ from: consulta, storage: { from: () => ({}) } });
  window.eval(fuente);
  window.mueblesBienesModule.init();
  await espera();
}
const visibles = () => [...document.querySelectorAll('[data-mb-card]')].map(x => x.dataset.mbCard);
const tocar = stat => document.querySelector(`[data-mb-stat="${stat}"]`).click();
const barra = () => ($('mb-foco').hidden ? '' : $('mb-foco').textContent);

describe('Muebles y Bienes: indicadores que filtran', () => {
  beforeEach(() => montar());

  test.each([['asignado', 'mb-kpi-asignados'], ['disponible', 'mb-kpi-disponibles'], ['sin-doc', 'mb-kpi-sin-doc']])('«%s» deja justo las unidades que dice el número', (stat, nodo) => {
    $('mb-search').value = 'algo que no existe';
    $('mb-filter-familia').value = 'Equipo KW';
    tocar(stat);
    const unidades = BIENES.filter(b => visibles().includes(b.id)).reduce((a, b) => a + b.cantidad, 0);
    expect(String(unidades)).toBe($(nodo).textContent);
    expect(barra()).toContain('Quitar filtro');
    expect(document.querySelector(`[data-mb-stat="${stat}"]`).getAttribute('aria-pressed')).toBe('true');
  });

  test('tocar el mismo indicador, o «Quitar filtro», muestra todo otra vez', () => {
    tocar('disponible');
    expect(visibles()).toEqual(['b4']);
    tocar('disponible');
    expect(visibles()).toHaveLength(4);
    expect(barra()).toBe('');
    tocar('sin-doc');
    document.querySelector('[data-mb-quitar]').click();
    expect(visibles()).toHaveLength(4);
  });

  test('tocar dos veces una familia la quita', () => {
    const familia = () => [...document.querySelectorAll('[data-mb-family]')].find(x => x.dataset.mbFamily === 'Equipo KW');
    familia().click();
    expect(visibles()).toEqual(['b1', 'b2']);
    familia().click();
    expect(visibles()).toHaveLength(4);
  });
});

describe('Muebles y Bienes: ficha', () => {
  test('abre al instante, separa la serie reemplazada y escapa lo capturado', async () => {
    await montar();
    window.mueblesBienesModule.openDetail('b1');
    expect($('mb-detail-modal').classList.contains('show')).toBe(true);
    expect($('mb-detail-title').textContent).toBe('Equipo KW · DEMO-9');
    const cuerpo = $('mb-detail-body');
    expect([...cuerpo.querySelectorAll('[data-mf-copia]')].map(b => b.dataset.mfCopia)).toEqual(['DEMO-9', 'DEMO-1', 'DO/CA/1']);
    expect(cuerpo.querySelector('img[src="x"]')).toBeNull();
    expect(cuerpo.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(cuerpo.textContent).not.toContain('fila');
    await espera();
    const docs = $('mb-ficha-docs');
    expect(docs.textContent).toContain('Sin clasificar');
    expect(docs.textContent).toContain('Versión 2 · 2.0 MB');
    ['openViewer', 'openDocument', 'reclassifyDocument', 'reassignDocument', 'deleteDocument'].forEach(a => expect(docs.innerHTML).toContain(a));
  });

  test('los accesos cuentan y filtran con el mismo criterio', async () => {
    await montar();
    const casos = { resguardo_folio: ['b1', 'b2'], responsable: ['b1', 'b3'], area_responsable: ['b1', 'b2'] };
    for (const [campo, ids] of Object.entries(casos)) {
      window.mueblesBienesModule.openDetail('b1');
      const boton = [...document.querySelectorAll('#mb-ficha-accesos button')].find(b => b.getAttribute('onclick').includes(`'${campo}'`));
      expect(boton.querySelector('b').textContent).toBe(`${ids.length} bienes`);
      window.mueblesBienesModule.verRelacionados('b1', campo);
      expect(visibles()).toEqual(ids);
      expect(barra()).toContain('Quitar filtro');
      expect($('mb-detail-modal').classList.contains('show')).toBe(false);
    }
  });

  test('«DISPONIBLE» no se presenta como persona, área ni folio', async () => {
    await montar();
    window.mueblesBienesModule.openDetail('b4');
    const texto = $('mb-detail-body').textContent;
    expect(texto).toContain('Listo para asignarse');
    expect(texto).toContain('Sin área asignada');
    expect($('mb-detail-body').innerHTML).not.toContain('DISPONIBLE');
  });

  test('quien sólo consulta no ve botones para editar, subir ni quitar', async () => {
    await montar('consulta');
    window.mueblesBienesModule.openDetail('b1');
    await espera();
    expect($('mb-edit-detail').classList.contains('d-none')).toBe(true);
    expect($('mb-delete-detail').classList.contains('d-none')).toBe(true);
    expect($('mb-detail-body').innerHTML).not.toMatch(/openDocument\(|deleteDocument|reassignDocument|reclassifyDocument/);
    expect($('mb-ficha-docs').innerHTML).toContain('openViewer');
  });
});

test('el botón «Subir» no pasa el evento: el tipo elegido es el que se guarda', () => {
  expect(fuente).toContain("$('mb-doc-upload')?.addEventListener('click', () => uploadDocumentSafe())");
});

test('el módulo ya no usa tonos morados', () => {
  expect(fuente).not.toMatch(/#4a3aa7|#4f46e5|#a5b4fc|#3730a3|#e0e7ff/i);
});
