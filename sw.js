/* ===================================================================
   AIFA OPERACIONES — Service Worker v2
   Recibe y muestra las notificaciones push (Agenda de Comités y Seguimiento).

   Las rutas van contra el alcance del SW (registration.scope), no contra
   la raíz del dominio: la app vive en una subcarpeta (GitHub Pages).
   =================================================================== */

const SW_VERSION = 'aifa-sw-v8';

try { importScripts('js/notif-arte.js?v=20261209'); } catch (_) { /* sin arte: avisos sencillos */ }

const ruta = (p) => new URL(p, self.registration.scope).href;

/* ---------- Push ---------- */
self.addEventListener('push', function (event) {
    let data = {};
    try {
        data = event.data ? event.data.json() : {};
    } catch (e) {
        data = { title: 'AIFA Operaciones', body: event.data ? event.data.text() : '' };
    }
    event.waitUntil(mostrar(data));
});

async function mostrar(data) {
    // v2: avisos de la Agenda y de Seguimiento (supabase/functions/agenda-alertas)
    if (data && data.v === 2) {
        let opciones;
        try { opciones = await opcionesAgenda(data); } catch (_) { opciones = null; }
        // Si algo falla al armarlo, el aviso sale igual, sencillo: nunca se pierde.
        if (!opciones) {
            opciones = {
                body: data.cuerpo || '', icon: ruta('images/icons/aifa-app-icon-192.png'), badge: ruta('images/icons/notif-badge.png'),
                tag: data.tag || ('aifa-' + Date.now()), renotify: true, requireInteraction: !!data.insistente, silent: false, timestamp: Date.now(),
                data: Object.assign({ url: data.url || '#agenda', gcal: '', sesion: null }, data.tarea ? { tarea: data.tarea } : {}, data.calendario ? { calendario: data.calendario } : {}, data.vehiculos ? { vehiculos: true } : {}, data.hoy ? { hoy: true } : {}, data.vigencias ? { vigencias: data.vigencias } : {}),
            };
        }
        return self.registration.showNotification(data.titulo || 'AIFA Operaciones', opciones);
    }
    // v1: formato anterior (title / body)
    return self.registration.showNotification(data.title || 'AIFA Operaciones', {
        body: data.body || '',
        icon: ruta('images/icons/aifa-app-icon-192.png'),
        badge: ruta('images/icons/notif-badge.png'),
        tag: data.tag || ('aifa-notif-' + Date.now()),
        silent: false,
        vibrate: [200, 100, 200],
        timestamp: data.timestamp || Date.now(),
        data: { url: data.url || '#agenda' },
    });
}

async function opcionesAgenda(data) {
    const s = data.sesion || null;
    const arte = self.AifaNotifArte;
    let icono = ruta('images/icons/aifa-app-icon-192.png');
    let imagen;
    if (arte && s) {
        // El dibujo nunca detiene el aviso: si tarda más de 3 s, sale sin él.
        const aTiempo = (p) => Promise.race([p, new Promise(r => setTimeout(() => r(null), 3000))]).catch(() => null);
        const [ico, img] = await Promise.all([aTiempo(arte.icono(s, 192)), aTiempo(arte.portada(data, 1024))]);
        icono = ico || icono;
        imagen = img || undefined;
    }
    const acciones = [];
    // Seguimiento: «Revisar y validar» abre la tarea.
    if (data.tarea || data.calendario || data.vehiculos || data.hoy || data.vigencias) acciones.push({ action: 'ver', title: data.accion || 'Abrir la tarea' });
    else if (s && s.id) acciones.push({ action: 'ver', title: 'Ver la sesión' });
    if (data.gcal) acciones.push({ action: 'calendario', title: 'A mi calendario' });

    return {
        body: data.cuerpo || '',
        icon: icono,
        image: imagen,
        badge: ruta('images/icons/notif-badge.png'),
        tag: data.tag || ('aifa-ag-' + Date.now()),
        renotify: true,
        requireInteraction: !!data.insistente,
        silent: false,
        vibrate: data.tipo === 'hora_antes' || data.tipo === 'cal_aviso' ? [300, 120, 300, 120, 300] : [180, 90, 180],
        timestamp: Date.now(),
        actions: acciones,
        data: Object.assign({ url: data.url || '#agenda', gcal: data.gcal || '', sesion: s && s.id ? s.id : null }, data.tarea ? { tarea: data.tarea } : {}, data.calendario ? { calendario: data.calendario } : {}, data.vehiculos ? { vehiculos: true } : {}, data.hoy ? { hoy: true } : {}, data.vigencias ? { vigencias: data.vigencias } : {}),
    };
}

/* ---------- Clic en la notificación ---------- */
self.addEventListener('notificationclick', function (event) {
    const n = event.notification;
    const d = n.data || {};
    n.close();
    if (event.action === 'cerrar') return;

    if (event.action === 'calendario' && d.gcal) {
        event.waitUntil(clients.openWindow(d.gcal));
        return;
    }

    const destino = new URL(d.url || '#agenda', self.registration.scope).href;
    event.waitUntil((async () => {
        const abiertas = await clients.matchAll({ type: 'window', includeUncontrolled: true });
        const mia = abiertas.find(c => c.url.startsWith(self.registration.scope));
        if (mia) {
            // Ya está abierta: se trae al frente y la app abre la sesión (o la tarea) sin recargar.
            try { await mia.focus(); } catch (_) { }
            if (d.tarea) mia.postMessage({ tipo: 'aifa-abrir-tarea', url: destino, tarea: d.tarea });
            else if (d.calendario) mia.postMessage({ tipo: 'aifa-abrir-calendario', url: destino, calendario: d.calendario });
            else if (d.vehiculos) mia.postMessage({ tipo: 'aifa-abrir-vehiculos', url: destino });
            // El resumen de las 8:00 de Seguimiento: la lista de lo de hoy.
            else if (d.hoy) mia.postMessage({ tipo: 'aifa-abrir-hoy', url: destino });
            // Radar de vencimientos de Colaboradores.
            else if (d.vigencias) mia.postMessage({ tipo: 'aifa-abrir-vigencias', url: destino, vista: d.vigencias });
            else mia.postMessage({ tipo: 'aifa-abrir', url: destino, sesion: d.sesion || null });
            return;
        }
        if (clients.openWindow) await clients.openWindow(destino);
    })());
});

/* ---------- Ciclo de vida ---------- */
self.addEventListener('install', function () {
    self.skipWaiting();
});

self.addEventListener('activate', function (event) {
    event.waitUntil(clients.claim());
});

self.addEventListener('message', function (event) {
    if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
