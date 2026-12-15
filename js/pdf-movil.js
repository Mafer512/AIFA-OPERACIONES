/* ══════════════════════════════════════════════════════════════════════════
   PDF dentro de la página en teléfonos.

   Los navegadores de Android no muestran un PDF dentro de un recuadro
   (<iframe>): lo DESCARGAN. Como la plataforma llena sola el recuadro del
   parte de operaciones y el del itinerario mensual al abrir, cada apertura
   dejaba un PDF en Descargas sin que nadie lo pidiera.

   Regla: si el navegador no puede mostrar PDF, el recuadro nunca recibe el
   PDF; recibe un botón «Abrir PDF». Se descarga o se abre sólo al tocarlo.
   En computadora y en iPhone este archivo no cambia nada.

   Se carga en <head>, antes que cualquier código que llene recuadros.
   · <iframe data-es-pdf>: lo que llega ahí es un PDF aunque la dirección no
     termine en .pdf (blob:, enlaces firmados).
   · <iframe data-pdf-src="…">: PDF fijo en el HTML. No se escribe en src
     porque el navegador lo pediría antes de que se pueda decidir.
   · AifaPdf.atributos(url): para recuadros armados como texto (innerHTML).
   ══════════════════════════════════════════════════════════════════════════ */
(function (raiz) {
    'use strict';

    const nav = raiz.navigator || {};
    const ua = String(nav.userAgent || '');
    const android = /Android|HarmonyOS|AIFAOpsApp/i.test(ua);
    // Una tableta Android en «modo computadora» dice ser Linux: se reconoce por la pantalla táctil.
    // pdfViewerEnabled sólo no alcanza: Edge en Windows llega a decir que no tiene visor y sí lo tiene.
    const tabletaDisfrazada = /Linux/i.test(ua) && nav.maxTouchPoints > 0 && nav.pdfViewerEnabled === false;
    const sinVisor = android || tabletaDisfrazada;

    const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const absoluta = (url) => { try { return new URL(url, raiz.document.baseURI).href; } catch (_) { return String(url); } };

    function esPdf(url, marcado) {
        const u = String(url || '').trim();
        if (!u || /^(about|javascript):/i.test(u)) return false;
        if (/^data:/i.test(u)) return /^data:application\/pdf/i.test(u);
        const ruta = u.split(/[?#]/)[0];
        if (/\.pdf$/i.test(ruta)) return true;
        return !!marcado && !/\.(png|jpe?g|gif|webp|svg|html?)$/i.test(ruta);
    }

    function boton(url) {
        return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
            + '<body style="margin:0;min-height:100vh;display:grid;place-items:center;text-align:center;font-family:system-ui,sans-serif;background:#f8fafc;color:#475569">'
            + '<div style="padding:20px"><a href="' + esc(absoluta(url)) + '" target="_blank" rel="noopener"'
            + ' style="display:inline-block;background:#4f46e5;color:#fff;font-weight:700;font-size:16px;padding:15px 28px;border-radius:12px;text-decoration:none">Abrir PDF</a>'
            + '<p style="margin:14px 0 0;font-size:13px">Se abre o se descarga sólo si tocas el botón.</p></div>';
    }

    raiz.AifaPdf = {
        sinVisor,
        esPdf,
        /** Atributos del <iframe> para quien lo arma como texto. */
        atributos: (url, marcado) => (sinVisor && esPdf(url, marcado)
            ? `data-pdf="${esc(absoluta(url))}" srcdoc="${esc(boton(url))}"`
            : `src="${esc(url)}"`),
    };

    if (sinVisor && raiz.HTMLIFrameElement) {
        const P = raiz.HTMLIFrameElement.prototype;
        const src = Object.getOwnPropertyDescriptor(P, 'src');
        const poner = raiz.Element.prototype.setAttribute;
        const quitar = raiz.Element.prototype.removeAttribute;

        const limpiar = (f) => {
            if (!f.hasAttribute('data-pdf')) return;
            quitar.call(f, 'data-pdf');
            quitar.call(f, 'srcdoc');
        };
        const llenar = (f, url) => {
            if (esPdf(url, f.hasAttribute('data-es-pdf'))) {
                const destino = absoluta(url);
                if (f.getAttribute('data-pdf') === destino) return;
                quitar.call(f, 'src');
                poner.call(f, 'data-pdf', destino);
                poner.call(f, 'srcdoc', boton(url));
            } else {
                limpiar(f);
                poner.call(f, 'src', url);
            }
        };

        Object.defineProperty(P, 'src', {
            configurable: true,
            enumerable: src.enumerable,
            get() { return this.getAttribute('data-pdf') || src.get.call(this); },
            set(v) { llenar(this, v); },
        });
        P.setAttribute = function (n, v) {
            if (String(n).toLowerCase() === 'src') llenar(this, v); else poner.call(this, n, v);
        };
        P.removeAttribute = function (n) {
            if (String(n).toLowerCase() === 'src') limpiar(this);
            quitar.call(this, n);
        };
    }

    const fijos = () => raiz.document.querySelectorAll('iframe[data-pdf-src]').forEach((f) => {
        if (!f.getAttribute('src') && !f.hasAttribute('data-pdf')) f.setAttribute('src', f.getAttribute('data-pdf-src'));
    });
    if (raiz.document.readyState === 'loading') raiz.document.addEventListener('DOMContentLoaded', fijos);
    else fijos();
})(window);
