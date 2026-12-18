/* ==========================================================================
   AIFA Ops · «Descarga la app» en Android

   Mucha gente guarda la plataforma como acceso directo del navegador y no
   instala la app (descargas/AIFA-Ops.apk), que es la que trae sus propios
   avisos y no depende de Chrome ni de Google. Aquí se le ofrece, sólo:
     · en Android (o HarmonyOS) y fuera de la app: la app se anuncia con
       «AIFAOpsApp» en su navegador interno;
     · con sesión iniciada;
     · si la base confirma que su cuenta no tiene la app (app_tengo_la_app(),
       db/app_tengo_la_app.sql). Si no lo puede confirmar, no se ofrece.
   Dos lugares: un aviso abajo, que se puede cerrar (vuelve en 14 días), y
   «Descargar la app» en el menú, que se queda mientras no la tenga.
   Dentro de la app, este mismo archivo anota que la cuenta la abrió
   (app_me_vi), para no ofrecérsela después desde el navegador.
   ========================================================================== */
(function () {
    'use strict';

    const APK = 'descargas/AIFA-Ops.apk';
    const CLAVE = 'aifa_app_descarga';
    const DIA = 864e5;
    const VUELVE_CERRADO = 14 * DIA;     // «Ahora no»
    const VUELVE_BAJADO = 3 * DIA;       // ya la bajó: le damos tiempo de instalarla

    const esAndroid = ua => /Android|HarmonyOS/i.test(ua || '');
    const esLaApp = (ua, w) => /AIFAOpsApp/.test(ua || '') || Boolean(w && w.AifaApp);

    /** ¿Se le ofrece? { ua, app, tiene, sesion } → menú; además, con { cerrado, bajado, ahora } → aviso. */
    function decidir(o) {
        const menu = esAndroid(o.ua) && !esLaApp(o.ua, o.app ? { AifaApp: o.app } : null) && Boolean(o.sesion) && o.tiene === false;
        const ahora = o.ahora || Date.now();
        const aviso = menu && !(o.cerrado && ahora - o.cerrado < VUELVE_CERRADO) && !(o.bajado && ahora - o.bajado < VUELVE_BAJADO);
        return { menu, aviso };
    }

    function leer() { try { return JSON.parse(localStorage.getItem(CLAVE) || '{}') || {}; } catch (_) { return {}; } }
    function guardar(o) { try { localStorage.setItem(CLAVE, JSON.stringify(Object.assign(leer(), o))); } catch (_) { /* sin almacenamiento */ } }

    const PASOS = '<ol class="aifa-app-pasos">' +
        '<li>Abre <b>AIFA-Ops.apk</b> desde tus descargas (o desde el aviso de descarga).</li>' +
        '<li>Si el teléfono lo pide, permite <b>instalar apps de este origen</b>.</li>' +
        '<li>Toca <b>Instalar</b>, luego <b>Abrir</b>, e inicia sesión.</li>' +
        '<li>Ya con la app, borra el acceso directo viejo de la pantalla de inicio.</li></ol>';

    function estilos() {
        if (document.getElementById('aifa-app-estilos')) return;
        const s = document.createElement('style');
        s.id = 'aifa-app-estilos';
        s.textContent =
            '.aifa-app-aviso{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:1045;max-width:460px;margin:0 auto;' +
            'background:#fff;color:#0f1f33;border:1px solid #d5dee8;border-left:4px solid #0e7f96;border-radius:14px;box-shadow:0 12px 32px rgba(10,31,68,.22);padding:12px 14px;' +
            'font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;animation:aifaAppSube .25s ease-out}' +
            '@media (max-width:767px){.aifa-app-aviso{bottom:calc(78px + env(safe-area-inset-bottom,0px))}}' +
            '@keyframes aifaAppSube{from{transform:translateY(12px);opacity:0}to{transform:none;opacity:1}}' +
            '.aifa-app-fila{display:flex;align-items:center;gap:12px}' +
            '.aifa-app-aviso img{width:44px;height:44px;border-radius:11px;flex:none}' +
            '.aifa-app-txt{min-width:0;flex:1}.aifa-app-txt b{display:block;font-size:15px;color:#12304f}.aifa-app-txt span{display:block;font-size:12.5px;color:#475569;margin-top:2px}' +
            '.aifa-app-btns{display:flex;gap:8px;margin-top:10px;justify-content:flex-end;flex-wrap:wrap}' +
            '.aifa-app-si{display:inline-flex;align-items:center;gap:6px;background:#0e7f96;color:#fff!important;border-radius:10px;padding:9px 16px;font-weight:700;text-decoration:none!important;min-height:42px}' +
            '.aifa-app-no{background:none;border:0;color:#475569;font-weight:600;padding:9px 10px;min-height:42px;cursor:pointer}' +
            '.aifa-app-pasos{margin:10px 0 0;padding-left:20px;font-size:13px;color:#1e293b}.aifa-app-pasos li{margin:3px 0}' +
            'body.dark-mode .aifa-app-aviso{background:#0f1f33;color:#e2e8f0;border-color:#29405c;border-left-color:#14a3bd}body.dark-mode .aifa-app-txt b{color:#e2e8f0}' +
            'body.dark-mode .aifa-app-txt span,body.dark-mode .aifa-app-no{color:#a3b4c8}body.dark-mode .aifa-app-pasos{color:#cbd5e1}';
        document.head.appendChild(s);
    }

    function quitarAviso() { const a = document.getElementById('aifa-app-aviso'); if (a) a.remove(); }

    /** El aviso de abajo. conPasos: ya tocó «Descargar» (desde aquí o desde el menú). */
    function pintarAviso(conPasos) {
        estilos();
        quitarAviso();
        const a = document.createElement('div');
        a.id = 'aifa-app-aviso';
        a.className = 'aifa-app-aviso';
        a.setAttribute('role', 'region');
        a.setAttribute('aria-label', 'Descargar la app de AIFA Ops');
        a.innerHTML = '<div class="aifa-app-fila"><img src="images/icons/aifa-app-icon-192.png?v=20251126" alt="">' +
            '<div class="aifa-app-txt">' + (conPasos
                ? '<b>Se está descargando la app</b><span>Cuando termine, instálala así:</span>'
                : '<b>Instala la app de AIFA Ops</b><span>Funciona mejor que el acceso directo: te llegan los avisos aunque no tengas abierto el navegador.</span>') +
            '</div></div>' + (conPasos ? PASOS : '') +
            '<div class="aifa-app-btns">' + (conPasos
                ? '<a class="aifa-app-si" href="' + APK + '" download="AIFA-Ops.apk" data-app="bajar">Descargar otra vez</a><button type="button" class="aifa-app-no" data-app="listo">Listo</button>'
                : '<button type="button" class="aifa-app-no" data-app="cerrar">Ahora no</button><a class="aifa-app-si" href="' + APK + '" download="AIFA-Ops.apk" data-app="bajar"><i class="fab fa-android" aria-hidden="true"></i>Descargar la app</a>') +
            '</div>';
        a.addEventListener('click', e => {
            const b = e.target.closest('[data-app]');
            if (!b) return;
            if (b.dataset.app === 'cerrar') { guardar({ cerrado: Date.now() }); quitarAviso(); }
            else if (b.dataset.app === 'listo') quitarAviso();
            else if (b.dataset.app === 'bajar') { guardar({ bajado: Date.now() }); if (!conPasos) setTimeout(() => pintarAviso(true), 0); }
        });
        document.body.appendChild(a);
    }

    function pintarMenu(ver) {
        const m = document.getElementById('menu-descargar-app');
        if (!m) return;
        m.classList.toggle('nav-hidden', !ver);
        m.setAttribute('aria-hidden', ver ? 'false' : 'true');
        if (ver && !m.dataset.listo) {
            m.dataset.listo = '1';
            m.addEventListener('click', () => { guardar({ bajado: Date.now() }); pintarAviso(true); });
        }
    }

    async function cliente() {
        for (let i = 0; i < 40; i++) {
            if (window.supabaseClient) return window.supabaseClient;
            if (typeof window.ensureSupabaseClient === 'function') {
                try { const c = await window.ensureSupabaseClient(); if (c) return c; } catch (_) { /* sigue */ }
            }
            await new Promise(r => setTimeout(r, 500));
        }
        return null;
    }

    /** true / false, o null si la base no lo sabe decir (sin el script). */
    async function tieneLaApp(c) {
        try {
            const r = await c.rpc('app_tengo_la_app');
            return r && !r.error && typeof r.data === 'boolean' ? r.data : null;
        } catch (_) { return null; }
    }

    let revisando = false;
    async function revisar() {
        const ua = navigator.userAgent || '';
        if (revisando || !esAndroid(ua) || esLaApp(ua, window)) return;
        revisando = true;
        try {
            const c = await cliente();
            if (!c || !c.auth) return;
            const { data } = await c.auth.getSession();
            const sesion = data && data.session;
            if (!sesion) { pintarMenu(false); quitarAviso(); return; }
            const guardado = leer();
            const d = decidir({ ua, app: window.AifaApp, sesion: true, tiene: await tieneLaApp(c), cerrado: guardado.cerrado, bajado: guardado.bajado });
            pintarMenu(d.menu);
            if (d.aviso) pintarAviso(false); else quitarAviso();
        } finally { revisando = false; }
    }

    /** Dentro de la app: anota que esta cuenta la tiene (una vez por sesión de la app). */
    let anotada = '';
    async function anotarQueLaTiene() {
        try {
            const c = await cliente();
            if (!c || !c.auth) return;
            const { data } = await c.auth.getSession();
            const id = data && data.session && data.session.user && data.session.user.id;
            if (!id || anotada === id) return;
            const v = ((navigator.userAgent || '').match(/AIFAOpsApp\/([\w.-]+)/) || [])[1] || null;
            const r = await c.rpc('app_me_vi', { p_version: v });
            if (r && !r.error) anotada = id;
        } catch (_) { /* sin red o sin el script: se intenta la próxima vez */ }
    }

    async function iniciar() {
        if (esLaApp(navigator.userAgent, window)) {
            setTimeout(anotarQueLaTiene, 2500);
            const c = await cliente();
            if (c && c.auth && typeof c.auth.onAuthStateChange === 'function') {
                c.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_IN') setTimeout(anotarQueLaTiene, 800); });
            }
            return;
        }
        if (!esAndroid(navigator.userAgent)) return;
        // Que primero cargue la página: el aviso no es urgente.
        setTimeout(revisar, 2500);
        const c = await cliente();
        if (c && c.auth && typeof c.auth.onAuthStateChange === 'function') {
            c.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') setTimeout(revisar, 800); });
        }
    }

    window.AifaDescargaApp = Object.freeze({ decidir, revisar, anotarQueLaTiene, APK });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
})();
