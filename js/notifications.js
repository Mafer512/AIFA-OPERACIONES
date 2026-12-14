/* ===================================================================
   AIFA OPERACIONES — Notificaciones push (cliente)
   js/notifications.js

   window.AifaPush: activar / desactivar las notificaciones en ESTE
   teléfono o computadora, saber cómo están y mandarse una prueba.
   Cada teléfono queda registrado con push_registrar (una persona puede
   tener varios). Los avisos los manda supabase/functions/agenda-alertas;
   sw.js los muestra.
   =================================================================== */
(function () {
    'use strict';

    const FUNCION = 'agenda-alertas';
    const CLAVE_CACHE = 'aifa.push.clave';
    // Se activaron en este teléfono (para repararlas solas si el navegador las pierde).
    const ACTIVO = 'aifa.push.activo';
    const marcar = si => { try { if (si) localStorage.setItem(ACTIVO, '1'); else localStorage.removeItem(ACTIVO); } catch (_) { } };
    const marcado = () => { try { return localStorage.getItem(ACTIVO) === '1'; } catch (_) { return false; } };

    async function sb() {
        let c = window.supabaseClient || null;
        if (!c && typeof window.ensureSupabaseClient === 'function') {
            try { c = await window.ensureSupabaseClient(); } catch (_) { c = null; }
        }
        return c || window.supabaseClient || null;
    }

    function b64aBytes(b64) {
        const pad = '='.repeat((4 - b64.length % 4) % 4);
        const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
        return Uint8Array.from(raw, ch => ch.charCodeAt(0));
    }
    function mismosBytes(a, b) {
        if (!a || !b) return false;
        const x = new Uint8Array(a), y = new Uint8Array(b);
        return x.length === y.length && x.every((v, i) => v === y[i]);
    }

    const ua = () => navigator.userAgent || '';
    const esIOS = () => /iPhone|iPad|iPod/i.test(ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    /* La app de Android (android/, el APK): trae sus propios avisos, sin servicios de
       Google, para los teléfonos donde los del navegador no llegan (Huawei). */
    const nativa = () => (window.AifaApp && typeof window.AifaApp.estado === 'function' ? window.AifaApp : null);
    const instalada = () => Boolean(nativa()) || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    /* En Android hay dos formas de «agregar» la app y por fuera se ven igual:
       instalada (Chrome genera una app de verdad y los avisos salen como de
       «AIFA Ops») o acceso directo (los avisos salen como de Chrome). Chrome
       sólo reconoce la primera; el manifiesto se declara a sí mismo en
       «related_applications» para poder preguntarlo.
       → 'app' | 'acceso' | 'navegador' | 'desconocido' */
    async function tipoInstalacion() {
        if (nativa()) return 'app';
        if (!instalada()) return 'navegador';
        if (!/Android/i.test(ua())) return 'app';
        // Sólo Chrome lo informa con certeza; Edge, Brave, Firefox, Samsung… instalan a su modo.
        if (navigator.brave || /EdgA|OPR\/|SamsungBrowser|Firefox/i.test(ua())) return 'desconocido';
        if (typeof navigator.getInstalledRelatedApps !== 'function') return 'desconocido';
        try {
            const apps = await navigator.getInstalledRelatedApps();
            return apps.some(a => a.platform === 'webapp') ? 'app' : 'acceso';
        } catch (_) { return 'desconocido'; }
    }
    const esLocal = () => location.protocol === 'file:' || /^(localhost|127\.0\.0\.1)$/i.test(location.hostname) || !!window.__NO_SW__;

    /** «Android · Chrome», «iPhone», «Windows · Edge»… para saber qué teléfono es. */
    function nombreDispositivo() {
        const u = ua();
        const so = /Android/i.test(u) ? 'Android' : /iPhone/i.test(u) ? 'iPhone' : /iPad/i.test(u) ? 'iPad'
            : /Windows/i.test(u) ? 'Windows' : /Mac OS X/i.test(u) ? 'Mac' : /Linux/i.test(u) ? 'Linux' : 'Equipo';
        const nav = /Edg\//.test(u) ? 'Edge' : /SamsungBrowser/i.test(u) ? 'Samsung Internet' : /Firefox/i.test(u) ? 'Firefox'
            : /OPR\//.test(u) ? 'Opera' : /Chrome\//.test(u) ? 'Chrome' : /Safari/i.test(u) ? 'Safari' : '';
        return nav && so !== 'iPhone' ? `${so} · ${nav}` : so;
    }

    /** ¿Se puede en este teléfono? Devuelve el motivo cuando no. */
    function soporte() {
        if (nativa()) return { ok: true, motivo: null };
        if (esLocal()) return { ok: false, motivo: 'local' };
        const sw = 'serviceWorker' in navigator, push = 'PushManager' in window && 'Notification' in window;
        // En iPhone sólo funciona con la app agregada a la pantalla de inicio (iOS 16.4+).
        if (esIOS() && !instalada()) return { ok: false, motivo: 'ios_instalar' };
        if (!sw || !push) return { ok: false, motivo: 'sin_soporte' };
        if (Notification.permission === 'denied') return { ok: false, motivo: 'bloqueado' };
        return { ok: true, motivo: null };
    }

    async function registro() {
        if (!('serviceWorker' in navigator)) return null;
        let reg = await navigator.serviceWorker.getRegistration().catch(() => null);
        if (!reg) reg = await navigator.serviceWorker.register('sw.js').catch(() => null);
        if (!reg) return null;
        if (reg.active) return reg;
        return Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(reg), 8000))]);
    }

    async function suscripcionActual() {
        const reg = await registro();
        return reg ? reg.pushManager.getSubscription().catch(() => null) : null;
    }

    /** La llave pública la da la función (así siempre coincide con la privada). */
    async function clavePublica() {
        const c = await sb();
        if (c && c.functions) {
            try {
                const { data, error } = await c.functions.invoke(FUNCION, { body: { modo: 'clave' } });
                if (!error && data && data.clave) {
                    try { localStorage.setItem(CLAVE_CACHE, data.clave); } catch (_) { }
                    return data.clave;
                }
            } catch (_) { }
        }
        try { return localStorage.getItem(CLAVE_CACHE) || ''; } catch (_) { return ''; }
    }

    /** activo | inactivo | bloqueado | sin_soporte | ios_instalar | local */
    async function estado() {
        const s = soporte();
        if (!s.ok) return s.motivo;
        if (nativa()) { const e = nativa().estado(); return e.activo && e.permiso ? 'activo' : 'inactivo'; }
        if (Notification.permission !== 'granted') return 'inactivo';
        const sub = await suscripcionActual();
        if (!sub) return 'inactivo';
        const c = await sb();
        if (!c) return 'inactivo';
        try {
            const { data } = await c.from('push_subscriptions').select('id').eq('endpoint', sub.endpoint).maybeSingle();
            return data ? 'activo' : 'inactivo';
        } catch (_) { return 'inactivo'; }
    }

    /* Guarda este teléfono en la base. «en_app»: se activó desde la app instalada
       (los avisos de Seguimiento sólo van ahí, para que salgan como de la app y no de
       Chrome). Sin db/avisos_solo_app.sql, se registra como antes. */
    async function registrarEnBase(c, sub) {
        const k = sub.toJSON().keys || {};
        const base = { p_endpoint: sub.endpoint, p_p256dh: k.p256dh || '', p_auth: k.auth || '', p_dispositivo: nombreDispositivo() };
        const r = await c.rpc('push_registrar', Object.assign({ p_en_app: instalada() }, base));
        if (r.error && /p_en_app|PGRST202|Could not find the function/i.test((r.error.message || '') + (r.error.code || ''))) {
            return c.rpc('push_registrar', base);
        }
        return r;
    }

    /** La app pide el permiso al teléfono y avisa cuando ya se contestó. */
    function permisoNativo(app) {
        if (app.estado().permiso) return Promise.resolve(true);
        return new Promise(res => {
            const fin = () => { window.removeEventListener('aifa:app-permiso', fin); clearTimeout(t); res(Boolean(app.estado().permiso)); };
            const t = setTimeout(fin, 60000);
            window.addEventListener('aifa:app-permiso', fin);
            app.pedirPermiso();
        });
    }
    /** Le da a la app la llave con la que pregunta por los avisos de esta cuenta. */
    async function registrarNativa(app) {
        const c = await sb();
        if (!c) return { ok: false, motivo: 'sin_sesion', error: 'Inicia sesión para activar las notificaciones.' };
        const e = app.estado();
        const { data, error } = await c.rpc('app_registrar', { p_llave: e.llave || null, p_nombre: e.telefono || null, p_version: e.version || null });
        if (error) return { ok: false, motivo: 'guardar', error: /app_registrar|PGRST202|42883/i.test((error.message || '') + (error.code || '')) ? 'Falta correr db/app_android.sql en Supabase.' : error.message };
        if (!data || !data.llave || !app.activar(data.llave, window.SUPABASE_URL, window.SUPABASE_ANON_KEY)) return { ok: false, motivo: 'guardar', error: 'La app no pudo guardar los avisos. Actualízala.' };
        return { ok: true };
    }

    async function activar() {
        const s = soporte();
        if (!s.ok) return { ok: false, motivo: s.motivo };
        const app = nativa();
        if (app) {
            if (!await permisoNativo(app)) return { ok: false, motivo: 'bloqueado', error: 'Falta permitir las notificaciones de AIFA Ops en los ajustes del teléfono.' };
            const r = await registrarNativa(app);
            if (r.ok) { marcar(true); avisarCambio(); }
            return r;
        }
        const permiso = await Notification.requestPermission();
        if (permiso !== 'granted') return { ok: false, motivo: permiso === 'denied' ? 'bloqueado' : 'sin_permiso' };

        const reg = await registro();
        if (!reg) return { ok: false, motivo: 'sin_sw', error: 'No se pudo preparar el servicio de notificaciones.' };
        const clave = await clavePublica();
        if (!clave) return { ok: false, motivo: 'sin_funcion', error: 'Falta publicar la función agenda-alertas en Supabase.' };

        const llave = b64aBytes(clave);
        let sub = await reg.pushManager.getSubscription().catch(() => null);
        if (sub && sub.options && sub.options.applicationServerKey && !mismosBytes(sub.options.applicationServerKey, llave)) {
            await sub.unsubscribe().catch(() => { });
            sub = null;
        }
        try {
            if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: llave });
        } catch (err) {
            return { ok: false, motivo: 'suscripcion', error: err && err.message || String(err) };
        }

        const c = await sb();
        if (!c) return { ok: false, motivo: 'sin_sesion', error: 'Inicia sesión para activar las notificaciones.' };
        const { data, error } = await registrarEnBase(c, sub);
        if (error) {
            const falta = /push_registrar|PGRST202|42883|function/i.test(error.message || error.code || '');
            return { ok: false, motivo: falta ? 'sin_sql' : 'guardar', error: falta ? 'Falta correr db/agenda_alertas_push.sql en Supabase.' : error.message };
        }
        marcar(true);
        avisarCambio();
        return { ok: true, dispositivos: data && data.dispositivos };
    }

    async function desactivar() {
        marcar(false);
        if (nativa()) {
            const llave = nativa().estado().llave;
            const c = llave ? await sb() : null;
            if (c) { try { await c.rpc('app_quitar', { p_llave: llave }); } catch (_) { } }
            nativa().quitar();
            avisarCambio();
            return { ok: true };
        }
        const sub = await suscripcionActual();
        if (!sub) { avisarCambio(); return { ok: true }; }
        const c = await sb();
        if (c) { try { await c.rpc('push_quitar', { p_endpoint: sub.endpoint }); } catch (_) { } }
        await sub.unsubscribe().catch(() => { });
        avisarCambio();
        return { ok: true };
    }

    /** Pide a la función que mande lo que haya en la fila (pruebas, alertas). */
    async function despachar() {
        const c = await sb();
        if (!c || !c.functions) return { ok: false, error: 'Sin conexión con Supabase' };
        try {
            const { data, error } = await c.functions.invoke(FUNCION, { body: { modo: 'enviar' } });
            if (error) {
                let msg = error.message || String(error);
                try { const b = await error.context.json(); if (b && b.error) msg = b.error; } catch (_) { }
                return { ok: false, error: /not found|404|Failed to send/i.test(msg) ? 'Falta publicar la función agenda-alertas en Supabase.' : msg };
            }
            return { ok: true, ...(data || {}) };
        } catch (err) {
            return { ok: false, error: err && err.message || String(err) };
        }
    }

    async function probar() {
        if (nativa()) { nativa().probar(); return { ok: true }; }
        const c = await sb();
        if (!c) return { ok: false, error: 'Sin conexión con Supabase' };
        const { error } = await c.rpc('push_probar');
        if (error) return { ok: false, error: error.message };
        return despachar();
    }

    function avisarCambio() {
        try { window.dispatchEvent(new CustomEvent('aifa:push-cambio')); } catch (_) { }
    }

    /*
     * Que nunca se pierdan: cada vez que se abre la app (y al volver a ella),
     * si este teléfono tiene permiso, se vuelve a registrar su suscripción con
     * la cuenta actual. El navegador a veces la cambia o la borra (al limpiar
     * datos, al actualizarse, al instalar la app); sin esto, la base se queda
     * con una vieja y los avisos dejan de llegar sin que nadie lo note.
     */
    let sincronizando = null;
    async function sincronizar(forzar) {
        if (sincronizando) return sincronizando;
        sincronizando = (async () => {
            const s = soporte();
            if (nativa()) {
                // Activa en este teléfono: pasa a la cuenta que tiene la sesión (una vez por sesión).
                // Si se habían activado y la app los perdió (al actualizarla, o porque la base no
                // reconoció su llave), se vuelven a activar solos: nadie debe tener que activarlos otra vez.
                const e = nativa().estado();
                const recuperar = !e.activo && (e.deseado === true || marcado());
                if (!e.activo && !recuperar) return { ok: false, motivo: 'inactivo' };
                if (!forzar && !recuperar && sessionStorage.getItem('aifa.push.sync')) return { ok: true, motivo: 'reciente' };
                const c = await sb();
                const { data: ses } = c && c.auth && c.auth.getSession ? await c.auth.getSession() : { data: null };
                if (!ses || !ses.session) return { ok: false, motivo: 'sin_sesion' };
                const r = await registrarNativa(nativa());
                if (r.ok) { sessionStorage.setItem('aifa.push.sync', String(Date.now())); marcar(true); if (recuperar) avisarCambio(); }
                return r;
            }
            if (!s.ok || Notification.permission !== 'granted') return { ok: false, motivo: s.motivo || 'sin_permiso' };
            try {
                const ultimo = Number(sessionStorage.getItem('aifa.push.sync') || 0);
                if (!forzar && Date.now() - ultimo < 20 * 60 * 1000) return { ok: true, motivo: 'reciente' };
            } catch (_) { }
            const reg = await registro();
            if (!reg) return { ok: false, motivo: 'sin_sw' };
            let sub = await reg.pushManager.getSubscription().catch(() => null);
            const clave = await clavePublica();
            const llave = clave ? b64aBytes(clave) : null;
            // Con otra llave (cambió la del servidor), no sirve: se rehace.
            if (sub && llave && sub.options && sub.options.applicationServerKey && !mismosBytes(sub.options.applicationServerKey, llave)) {
                await sub.unsubscribe().catch(() => { });
                sub = null;
            }
            // Se perdió (o nunca se guardó) pero se habían activado: se vuelve a suscribir sin preguntar.
            if (!sub && llave && marcado()) {
                sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: llave }).catch(() => null);
            }
            if (!sub) return { ok: false, motivo: 'sin_suscripcion' };
            const c = await sb();
            if (!c) return { ok: false, motivo: 'sin_sesion' };
            const { data: ses } = c.auth && c.auth.getSession ? await c.auth.getSession() : { data: null };
            if (!ses || !ses.session) return { ok: false, motivo: 'sin_sesion' };
            const { error } = await registrarEnBase(c, sub);
            if (error) return { ok: false, motivo: 'guardar', error: error.message };
            marcar(true);
            try { sessionStorage.setItem('aifa.push.sync', String(Date.now())); } catch (_) { }
            return { ok: true };
        })().catch(err => ({ ok: false, motivo: 'error', error: err && err.message }))
            .finally(() => { sincronizando = null; });
        return sincronizando;
    }
    const sincronizarLuego = () => setTimeout(() => { sincronizar().catch(() => { }); }, 4000);
    window.addEventListener('aifa:login', () => { try { sessionStorage.removeItem('aifa.push.sync'); } catch (_) { } sincronizarLuego(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sincronizarLuego(); });
    if (document.readyState === 'complete') sincronizarLuego(); else window.addEventListener('load', sincronizarLuego);

    window.AifaPush = { soporte, estado, activar, desactivar, probar, despachar, sincronizar, nombreDispositivo, esIOS, instalada, tipoInstalacion, nativa };

    // Compatibilidad con el botón viejo de la Agenda.
    window.agNotificationsInit = function () { avisarCambio(); };
    window.agToggleNotifications = async function () {
        return (await estado()) === 'activo' ? desactivar() : activar();
    };
})();
