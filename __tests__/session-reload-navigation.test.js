const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const script = fs.readFileSync(path.resolve(__dirname, '..', 'script.js'), 'utf8');

describe('restauracion de sesion y apartado durante reload', () => {
  test('el login inicia oculto mientras se valida la sesion', () => {
    expect(html).toMatch(/id="login-screen"\s+class="login-screen hidden"/);
    expect(html).toMatch(/id="main-app"\s+class="main-app hidden"/);
    expect(html).toContain('id="auth-boot-screen"');
    // El mismo logo con el avión que al iniciar sesión, dibujado ahí (los íconos llegan después).
    const arranque = html.slice(html.indexOf('id="auth-boot-screen"'), html.indexOf('id="login-screen"'));
    expect(arranque).toMatch(/plane-orbit[\s\S]*plane-icon"><svg[\s\S]*loader-aifa-logo/);
    expect(arranque).not.toContain('fa-plane');
    expect(html).toMatch(/id="global-loader"\s+class="global-loader"/);
    expect(html).toContain('Restaurando sesión...');
  });

  test('checkSession delega en un solo flujo de restauracion', () => {
    const start = script.indexOf('function checkSession()');
    const end = script.indexOf('// PDFs dinámicos', start);
    const block = script.slice(start, end);
    expect(block).toContain('showMainApp()');
    expect(block).not.toContain('verifyToken(token)');
    expect(block).not.toContain('restoreSessionFromSupabase().then');
  });

  test('showMainApp conserva enlaces explícitos y en la raíz abre el menú', () => {
    const start = script.indexOf('function showMainApp()');
    const end = script.indexOf('function checkSession()', start);
    const block = script.slice(start, end);
    expect(block).toContain('const requestedSectionKey');
    expect(block).toContain('const requestedAllowed');
    expect(block).toContain("if (typeof window._navdeckShowMenu === 'function')");
    expect(block).toContain("document.body.classList.remove('navdeck-active')");
    expect(block).toContain('location.pathname + location.search');
    expect(block).not.toContain('const remembered = sessionStorage.getItem(LAST_SECTION_STORAGE_KEY)');
    expect(block).not.toContain('data-section="operaciones-totales"');
    expect(block).not.toContain('if (!_isColabOnly) {');
  });

  test('un enlace específico permanece pendiente mientras se valida el login', () => {
    const start = script.indexOf('function showMainApp()');
    const end = script.indexOf('function checkSession()', start);
    const block = script.slice(start, end);
    expect(block).toContain("String(location.hash || '').replace(/^#/, '').trim()");
    expect(block).toContain('restoreSectionFromNavigation(requestedSectionKey)');
    expect(block.indexOf('const requestedSectionKey')).toBeLessThan(block.indexOf('verifyToken(token)'));
  });

  test('recuerda la seccion y la pestana interna activas', () => {
    expect(script).toContain("const LAST_SECTION_STORAGE_KEY = 'aifa.navigation.last_section'");
    expect(script).toContain("const LAST_TAB_STORAGE_PREFIX = 'aifa.navigation.last_tab.'");
    expect(script).toContain("document.addEventListener('shown.bs.tab', event => rememberActiveTab(event.target))");
    expect(script).toContain('rememberActiveSection(targetKey)');
    expect(script).toContain('restoreActiveTab(targetKey, target)');
  });

  test('Conciliacion solo se ve si el administrador la marco (ya no es modulo base)', () => {
    expect(script).not.toContain('authenticatedCoreSections');
    expect(script).not.toContain('isAuthenticatedCore');
    expect(script).not.toContain("requestedSectionKey === 'conciliacion'");
    expect(html).toMatch(/<script src="script\.js\?v=[^"]+" defer><\/script>/);
    // La restauracion de ruta revisa el permiso como en cualquier otro modulo.
    const restore = script.slice(script.indexOf('function restoreSectionFromNavigation'));
    expect(restore.slice(0, 600)).toContain('if (!isSectionAllowed(key)) return false;');
    expect(script).toContain("document.body.classList.add('navdeck-active')");
    expect(script).toContain('restoreSectionFromNavigation(requestedSectionKey)');
    // Y la otra capa de permisos tampoco la fuerza.
    const permissionsJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'permissions.js'), 'utf8');
    expect(permissionsJs).toContain("const alwaysVisible = ['historia', 'biblioteca'];");
  });

  // El sondeo ya NO reafirma la ruta. Reafirmarla era la navegacion que sobraba:
  // pasaba por showSection como si fuera un clic del menu y sacaba al usuario de
  // la sub-pestana en la que estaba trabajando. Ahora el sondeo solo mueve a
  // alguien en un caso: que los permisos hayan cambiado Y la seccion abierta
  // haya dejado de estar permitida. Ver navegacion-involuntaria.
  test('el sondeo no reafirma la ruta, solo saca a quien perdio el acceso', () => {
    const start = script.indexOf('async function refreshUserPermissionsFromServer()');
    const end = script.indexOf('// Polling ligero', start);
    const block = script.slice(start, end);
    expect(block).not.toContain('restoreSectionFromNavigation(routeKey');
    // Lo que quede de navegacion va dentro de la guarda, y detras de comprobar
    // que la seccion abierta dejo de estar permitida.
    expect(block.indexOf('if (permisosCambiaron)'))
      .toBeLessThan(block.indexOf('restoreSectionFromNavigation(destino)'));
    expect(block.indexOf('const sigueDentro'))
      .toBeLessThan(block.indexOf('restoreSectionFromNavigation(destino)'));
  });

  test('la restauracion tiene limite y nunca deja ambas pantallas ocultas', () => {
    expect(script).toContain('const AUTH_RESTORE_TIMEOUT_MS = 10000');
    expect(script).toContain('withAuthRestoreTimeout(verifyToken(token))');
    expect(script).toContain('withAuthRestoreTimeout(restoreSessionFromSupabase())');
    expect(script).toMatch(/withAuthRestoreTimeout\(\s*window\.supabaseClient\.auth\.getSession\(\)/);
    expect(script).toContain('getOperacionesAccess(sessionData?.session?.user)');
    const start = script.indexOf('function showMainApp()');
    const end = script.indexOf('function checkSession()', start);
    const block = script.slice(start, end);
    expect(block).toContain("login.classList.remove('hidden')");
    expect(block).toContain('hideGlobalLoader()');
    expect(block).toContain('hideAuthBootScreen()');
  });

  test('un rechazo de permisos muestra login antes de cerrar la sesion remota', () => {
    const start = script.indexOf('async function rejectOperacionesAccess(');
    const end = script.indexOf('function cacheSupabaseSession', start);
    const block = script.slice(start, end);
    expect(block.indexOf("login-screen')?.classList.remove('hidden')"))
      .toBeLessThan(block.indexOf("auth?.signOut()?.catch"));
  });

  test('la recuperacion automatica conserva query y hash del apartado', () => {
    expect(html).toContain('location.pathname + location.search + targetHash');
  });
});
