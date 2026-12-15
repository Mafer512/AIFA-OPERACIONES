/* ==========================================================================
   El tono de AIFA en el iPhone
   Apple no deja que una app web elija el sonido de sus avisos: siempre usa el
   tono de «Alertas» del teléfono. Pero ese tono sí lo puede cambiar la persona, y
   desde iOS 26 cualquier audio corto se guarda como tono desde «Compartir».
   Aquí se comparte el nuestro y se explican los pasos. Lo abren el Calendario y
   el menú de avisos de Seguimiento: window.AifaTonoIphone.abrir().
   ========================================================================== */
(function () {
    'use strict';
    const ARCHIVO = 'sounds/tono-aifa.m4a';
    const NOMBRE = 'Tono AIFA.m4a';
    const esIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    /** Se baja al abrir la ventana: Safari sólo deja compartir justo después del toque. */
    let archivo = null;
    async function preparar() {
        if (archivo) return archivo;
        const r = await fetch(ARCHIVO);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        archivo = new File([await r.blob()], NOMBRE, { type: 'audio/mp4' });
        return archivo;
    }

    function descargar() {
        const a = document.createElement('a');
        a.href = ARCHIVO;
        a.download = NOMBRE;
        document.body.appendChild(a);
        a.click();
        a.remove();
    }

    function cerrar() { const m = document.getElementById('tono-iphone'); if (m) m.remove(); document.removeEventListener('keydown', alTeclear, true); }
    function alTeclear(e) { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } }

    function abrir() {
        cerrar();
        const m = document.createElement('div');
        m.id = 'tono-iphone';
        m.className = 'tono-ip';
        const paso = (n, t) => '<li><span>' + n + '</span><p>' + t + '</p></li>';
        m.innerHTML = '<div class="tono-ip-caja" role="dialog" aria-modal="true" aria-labelledby="tono-ip-t">' +
            '<div class="tono-ip-h"><b id="tono-ip-t">El sonido de AIFA en tu iPhone</b><button type="button" data-tono="cerrar" aria-label="Cerrar"><i class="fas fa-xmark" aria-hidden="true"></i></button></div>' +
            '<div class="tono-ip-c">' +
              '<p>Apple no deja que las apps web traigan su propio sonido: suenan con el tono de <b>Alertas</b> del iPhone. Se arregla una sola vez, poniendo ahí el de AIFA.</p>' +
              '<div class="tono-ip-b"><button type="button" data-tono="oir"><i class="fas fa-play" aria-hidden="true"></i>Escucharlo</button><button type="button" class="es-pri" data-tono="compartir"><i class="fas fa-arrow-up-from-bracket" aria-hidden="true"></i>Guardar el tono</button></div>' +
              '<ol>' +
                paso(1, 'Toca <b>Guardar el tono</b> y elige <b>Usar como tono</b>. Si no aparece, toca <b>Más</b>, o guárdalo en <b>Archivos</b> y compártelo desde ahí. <small>Necesita iOS 26 o más nuevo.</small>') +
                paso(2, 'Abre <b>Ajustes → Sonidos y vibración → Alertas por omisión</b> y elige <b>Tono AIFA</b>. <small>Según el iPhone, puede decir «Alertas predeterminadas».</small>') +
                paso(3, 'En <b>Ajustes → Notificaciones → AIFA Ops</b>, deja encendido <b>Sonidos</b>.') +
                paso(4, 'Revisa que el iPhone no esté en <b>silencio</b> ni en un modo de <b>Concentración</b>, y mándate una prueba.') +
              '</ol>' +
              '<p class="tono-ip-n"><i class="fas fa-circle-info" aria-hidden="true"></i>También sonarán así otras apps que usan el tono normal del iPhone. Las que traen el suyo, como WhatsApp, no cambian.</p>' +
            '</div></div>';
        document.body.appendChild(m);
        document.addEventListener('keydown', alTeclear, true);
        preparar().catch(() => { /* se intenta otra vez al tocar */ });
        m.addEventListener('click', async e => {
            if (e.target === m) { cerrar(); return; }
            const b = e.target.closest('[data-tono]');
            if (!b) return;
            if (b.dataset.tono === 'cerrar') { cerrar(); return; }
            if (b.dataset.tono === 'oir') { try { new Audio(ARCHIVO).play().catch(() => {}); } catch (_) { /* sin audio */ } return; }
            try {
                const f = archivo || await preparar();
                if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return; }
                descargar();
            } catch (err) { if (!err || err.name !== 'AbortError') descargar(); }
        });
        m.querySelector('[data-tono="compartir"]').focus({ preventScroll: true });
    }

    window.AifaTonoIphone = Object.freeze({ abrir, cerrar, esIOS });
})();
