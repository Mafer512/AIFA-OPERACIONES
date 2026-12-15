/**
 * Nieve de bienvenida, sólo en diciembre.
 *
 * Unos segundos de copos al abrir la plataforma y al iniciar sesión; después se
 * desvanece y se quita sola: no queda nada corriendo. Pensada para no estorbar:
 *   · No se puede tocar (pointer-events: none): nunca tapa un botón.
 *   · Copos en tres capas (lejos, medio, cerca): los de cerca son más grandes,
 *     caen más rápido y se ven un poco desenfocados, como con profundidad.
 *   · Se mueven con un viento suave que cambia, y se apartan un poco del puntero.
 *   · Se dibujan en un solo <canvas> con sprites hechos una vez; la cantidad
 *     depende del tamaño de la pantalla (menos en el teléfono).
 *   · Arranca cuando el navegador está desocupado, se pausa si la pestaña no se
 *     ve, Esc la quita, y no aparece si el sistema pide «reducir movimiento».
 *   · Una vez por sesión del navegador en cada momento (al abrir y al entrar).
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.AifaNieve = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    const DURACION = 9000;        // ms nevando
    const DESVANECER = 1800;      // ms para irse
    const LLAVE = 'aifa_nieve_';  // sessionStorage: una vez por momento

    /** ¿Toca nevar? Sólo en diciembre (o la fecha que se pase, para probar). */
    function esTemporada(fecha) {
        const d = fecha || new Date();
        return d.getMonth() === 11;
    }

    function prefiereQuieto() {
        try { return Boolean(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) { return false; }
    }

    /** Cuántos copos para una pantalla de ancho × alto (menos en pantallas chicas). */
    function cuantos(ancho, alto) {
        return Math.max(24, Math.min(110, Math.round((ancho * alto) / 16000)));
    }

    // Sprite de un copo: un punto suave con brillo; los «cerca» más difusos.
    function sprite(doc, radio, difuso) {
        const c = doc.createElement('canvas');
        const t = Math.ceil(radio * 2 + difuso * 2 + 8);
        c.width = c.height = t;
        const g = c.getContext('2d');
        if (!g) return null;
        const m = t / 2;
        // Un halo marino muy tenue: se ve también sobre fondos claros, sin ensuciar los oscuros.
        g.shadowColor = 'rgba(20,55,100,0.6)';
        g.shadowBlur = 2.5 + difuso;
        const gr = g.createRadialGradient(m, m, 0, m, m, radio + difuso);
        gr.addColorStop(0, 'rgba(255,255,255,0.95)');
        gr.addColorStop(radio / (radio + difuso) * 0.6, 'rgba(255,255,255,0.75)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(m, m, radio + difuso, 0, Math.PI * 2);
        g.fill();
        return c;
    }

    let activa = null;

    function nevar(opciones) {
        const o = opciones || {};
        const doc = root.document;
        if (!doc || !doc.body || activa) return false;
        if (!o.forzar && (!esTemporada() || prefiereQuieto())) return false;

        const lienzo = doc.createElement('canvas');
        lienzo.className = 'aifa-nieve';
        lienzo.setAttribute('aria-hidden', 'true');
        lienzo.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000;opacity:0;transition:opacity .9s ease';
        const g = lienzo.getContext('2d');
        if (!g) return false;
        doc.body.appendChild(lienzo);

        const dpr = Math.min(root.devicePixelRatio || 1, 1.5);
        let W = 0, H = 0;
        const medir = () => {
            W = root.innerWidth; H = root.innerHeight;
            lienzo.width = Math.round(W * dpr); lienzo.height = Math.round(H * dpr);
            g.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        medir();

        // Tres capas de profundidad: [radio, difuso, velocidad, opacidad, proporción]
        const CAPAS = [[1.4, 0.6, 38, 0.6, 0.5], [2.3, 1.0, 60, 0.85, 0.35], [3.4, 2.4, 92, 0.95, 0.15]];
        const sprites = CAPAS.map(c => sprite(doc, c[0], c[1]));
        const total = cuantos(W, H);
        const copos = [];
        CAPAS.forEach((c, i) => {
            const n = Math.round(total * c[4]);
            for (let k = 0; k < n; k++) {
                copos.push({
                    capa: i, x: Math.random() * W, y: Math.random() * H * 1.15 - H * 0.2,   // ya nevando desde el primer cuadro
                    v: c[2] * (0.75 + Math.random() * 0.5), a: c[3] * (0.7 + Math.random() * 0.3),
                    fase: Math.random() * Math.PI * 2, giro: 0.6 + Math.random() * 0.9, dx: 0,
                });
            }
        });

        let puntero = null;
        const alMover = e => { puntero = { x: e.clientX, y: e.clientY }; };
        const alTecla = e => { if (e.key === 'Escape') terminar(true); };
        const alVer = () => { if (!doc.hidden && !parado) { previo = 0; pedir(); } };
        root.addEventListener('pointermove', alMover, { passive: true });
        root.addEventListener('keydown', alTecla);
        root.addEventListener('resize', medir, { passive: true });
        doc.addEventListener('visibilitychange', alVer);

        const inicio = performance.now();
        let previo = 0, cuadro = 0, parado = false, yendose = false;
        const pedir = () => { cuadro = root.requestAnimationFrame(paso); };

        function paso(t) {
            if (parado) return;
            if (doc.hidden) return;                                  // se retoma al volver
            const dt = previo ? Math.min((t - previo) / 1000, 0.05) : 0.016;
            previo = t;
            const vida = t - inicio;
            if (vida > DURACION && !yendose) { yendose = true; lienzo.style.transition = 'opacity ' + DESVANECER + 'ms ease'; lienzo.style.opacity = '0'; }
            if (vida > DURACION + DESVANECER) { terminar(false); return; }
            const viento = Math.sin(vida / 2600) * 14 + Math.sin(vida / 900) * 4;   // ráfagas suaves
            g.clearRect(0, 0, W, H);
            for (let i = 0; i < copos.length; i++) {
                const c = copos[i];
                const prof = (c.capa + 1) / CAPAS.length;
                c.fase += dt * c.giro;
                // Se apartan un poco del puntero (más los cercanos), y vuelven solos.
                if (puntero) {
                    const ex = c.x - puntero.x, ey = c.y - puntero.y, d2 = ex * ex + ey * ey;
                    if (d2 < 9000) c.dx += (ex / Math.sqrt(d2 + 1)) * 60 * prof * dt;
                }
                c.dx *= 0.94;
                c.x += (Math.sin(c.fase) * 12 + viento) * prof * dt + c.dx;
                c.y += c.v * dt;
                if (c.y > H + 8) { if (yendose) continue; c.y = -8; c.x = Math.random() * W; }
                if (c.x > W + 8) c.x = -8; else if (c.x < -8) c.x = W + 8;
                const s = sprites[c.capa];
                if (!s || c.y < -8) continue;
                g.globalAlpha = c.a;
                g.drawImage(s, c.x - s.width / 2, c.y - s.height / 2);
            }
            g.globalAlpha = 1;
            pedir();
        }

        function terminar(rapido) {
            if (parado) return;
            parado = true;
            root.cancelAnimationFrame(cuadro);
            root.removeEventListener('pointermove', alMover);
            root.removeEventListener('keydown', alTecla);
            root.removeEventListener('resize', medir);
            doc.removeEventListener('visibilitychange', alVer);
            const quitar = () => { lienzo.remove(); activa = null; };
            if (rapido) { lienzo.style.transition = 'opacity .35s ease'; lienzo.style.opacity = '0'; setTimeout(quitar, 400); }
            else quitar();
        }

        activa = { terminar };
        root.requestAnimationFrame(() => { lienzo.style.opacity = '1'; });
        pedir();
        return true;
    }

    /** Una vez por sesión del navegador para cada momento («abrir», «entrar»). */
    function bienvenida(momento) {
        try {
            const k = LLAVE + momento;
            if (root.sessionStorage.getItem(k)) return false;
            if (!esTemporada() || prefiereQuieto()) return false;
            root.sessionStorage.setItem(k, '1');
        } catch (_) { /* sin sessionStorage: igual nieva */ }
        const ir = () => nevar();
        if (root.requestIdleCallback) root.requestIdleCallback(ir, { timeout: 1500 });
        else setTimeout(ir, 400);
        return true;
    }

    function iniciar() {
        const doc = root.document;
        if (!doc || !esTemporada()) return;                          // fuera de diciembre no hace nada
        const login = doc.getElementById('login-screen');
        const visible = el => el && !el.classList.contains('hidden') && el.offsetParent !== null;
        // Al abrir: cuando la página ya cargó y se ve.
        const alCargar = () => { if (!doc.hidden) bienvenida('abrir'); };
        if (doc.readyState === 'complete') alCargar(); else root.addEventListener('load', alCargar, { once: true });
        // Al entrar: cuando la pantalla de inicio de sesión se va.
        if (login && root.MutationObserver) {
            let estaba = visible(login);
            new root.MutationObserver(() => {
                const ahora = visible(login);
                if (estaba && !ahora) { root.sessionStorage && root.sessionStorage.removeItem(LLAVE + 'entrar'); bienvenida('entrar'); }
                estaba = ahora;
            }).observe(login, { attributes: true, attributeFilter: ['class', 'style'] });
        }
    }

    if (root.document) iniciar();

    return Object.freeze({ esTemporada, cuantos, nevar, bienvenida, detener: () => activa && activa.terminar(true) });
});
