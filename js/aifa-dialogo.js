/* ═══════════════════════════════════════════════════════════════════
   AIFA OPERACIONES — Avisos y confirmaciones con el diseño de la plataforma
   js/aifa-dialogo.js

   En lugar de los cuadros del navegador («127.0.0.1 dice…»):
     await AifaDialogo.confirmar({ titulo, mensaje, tipo, aceptar, cancelar })  → true / false
     await AifaDialogo.avisar({ titulo, mensaje, tipo, aceptar })               → cuando se cierra
   tipo: 'peligro' (rojo) · 'aviso' (ámbar) · 'ok' (verde) · 'info' (marino, el de siempre)
   «mensaje» es texto: los saltos de línea se respetan y las líneas que empiezan
   con «- » o «• » salen como lista. «detalle» va en una caja aparte (p. ej. 60-2 → 61-2).
   Enter acepta, Esc cancela; vuelve el foco a donde estaba.
   ═══════════════════════════════════════════════════════════════════ */
(function (root) {
    'use strict';

    const TIPOS = {
        info:    { icono: 'fa-circle-info',          color: '#12304f', suave: '#e8eff7' },
        ok:      { icono: 'fa-circle-check',         color: '#15803d', suave: '#e7f6ec' },
        aviso:   { icono: 'fa-triangle-exclamation', color: '#b45309', suave: '#fdf3e3' },
        peligro: { icono: 'fa-circle-exclamation',   color: '#b91c1c', suave: '#fdecec' },
    };

    const CSS = `
.aifa-dlg-fondo{position:fixed;inset:0;z-index:20000;display:flex;align-items:center;justify-content:center;padding:1rem;
  background:rgba(11,27,51,.48);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);animation:aifaDlgFondo .16s ease}
.aifa-dlg{width:min(460px,100%);max-height:calc(100vh - 2rem);overflow:auto;background:#fff;border-radius:18px;
  box-shadow:0 30px 80px -20px rgba(11,27,51,.55),0 0 0 1px rgba(15,23,42,.06);padding:1.4rem 1.4rem 1.1rem;color:#0f172a;
  font-family:inherit;animation:aifaDlgEntra .2s cubic-bezier(.2,.9,.3,1.2);text-align:left}
.aifa-dlg-cab{display:flex;align-items:flex-start;gap:.9rem}
.aifa-dlg-ic{flex:none;width:46px;height:46px;border-radius:14px;display:grid;place-items:center;font-size:1.25rem;color:var(--c);background:var(--s)}
.aifa-dlg h5{margin:.15rem 0 0;font-size:1.05rem;font-weight:800;line-height:1.3;color:#0f172a}
.aifa-dlg-txt{margin:.55rem 0 0;font-size:.9rem;line-height:1.5;color:#475569}
.aifa-dlg-txt p{margin:0 0 .45rem}.aifa-dlg-txt p:last-child{margin-bottom:0}
.aifa-dlg-txt ul{margin:.2rem 0 .45rem;padding-left:1.1rem}.aifa-dlg-txt li{margin:.1rem 0}
.aifa-dlg-det{margin-top:.8rem;padding:.65rem .8rem;border-radius:12px;background:var(--s);color:#0f172a;font-weight:700;font-size:.9rem;
  border:1px solid color-mix(in srgb,var(--c) 18%,transparent);white-space:pre-wrap}
.aifa-dlg-campo{display:block;width:100%;margin-top:.8rem;padding:.6rem .8rem;border:1.5px solid #cbd5e1;border-radius:12px;font:inherit;font-size:.92rem;color:#0f172a;background:#fff}
.aifa-dlg-campo:focus{outline:0;border-color:var(--c);box-shadow:0 0 0 3px color-mix(in srgb,var(--c) 18%,transparent)}
body.dark-mode .aifa-dlg-campo{background:#0f1827;border-color:#2c3a4f;color:#e6edf5}
.aifa-dlg-bot{display:flex;justify-content:flex-end;gap:.5rem;margin-top:1.25rem;flex-wrap:wrap}
.aifa-dlg-bot button{min-height:0;border-radius:999px;font-size:.88rem;font-weight:700;padding:.55rem 1.15rem;border:1px solid #cbd5e1;
  background:#fff;color:#334155;cursor:pointer;transition:background .12s,box-shadow .12s,transform .05s}
.aifa-dlg-bot button:hover{background:#f1f5f9}
.aifa-dlg-bot button:active{transform:translateY(1px)}
.aifa-dlg-bot button.is-pri{border-color:transparent;color:#fff;background:var(--c);box-shadow:0 8px 18px -10px var(--c)}
.aifa-dlg-bot button.is-pri:hover{filter:brightness(1.08);background:var(--c)}
.aifa-dlg-bot button:focus-visible{outline:3px solid color-mix(in srgb,var(--c) 35%,transparent);outline-offset:2px}
body.dark-mode .aifa-dlg{background:#131d2e;color:#e6edf5;box-shadow:0 30px 80px -20px rgba(0,0,0,.7),0 0 0 1px rgba(255,255,255,.06)}
body.dark-mode .aifa-dlg h5{color:#e6edf5}body.dark-mode .aifa-dlg-txt{color:#a8b5c7}
body.dark-mode .aifa-dlg-det{color:#e6edf5;background:rgba(255,255,255,.06)}
body.dark-mode .aifa-dlg-bot button{background:#1b2638;border-color:#2c3a4f;color:#d6dfeb}
@keyframes aifaDlgFondo{from{opacity:0}to{opacity:1}}
@keyframes aifaDlgEntra{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.aifa-dlg,.aifa-dlg-fondo{animation:none}}`;

    function estilos(doc) {
        if (doc.getElementById('aifa-dlg-css')) return;
        const s = doc.createElement('style');
        s.id = 'aifa-dlg-css';
        s.textContent = CSS;
        doc.head.appendChild(s);
    }

    function esc(t) {
        return String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    /** Texto → párrafos y listas («- » o «• » al inicio de la línea). */
    function textoHTML(texto) {
        const bloques = String(texto == null ? '' : texto).replace(/\r/g, '').split(/\n{2,}/);
        return bloques.map(b => {
            const lineas = b.split('\n').filter(l => l.trim() !== '');
            if (!lineas.length) return '';
            if (lineas.every(l => /^\s*[-•]\s+/.test(l))) {
                return '<ul>' + lineas.map(l => '<li>' + esc(l.replace(/^\s*[-•]\s+/, '')) + '</li>').join('') + '</ul>';
            }
            return '<p>' + lineas.map(esc).join('<br>') + '</p>';
        }).join('');
    }

    let abierto = Promise.resolve();

    function mostrar(op, conCancelar) {
        const doc = root.document;
        const correr = () => new Promise(resolve => {
            estilos(doc);
            const t = TIPOS[op.tipo] || TIPOS.info;
            const previo = doc.activeElement;
            const fondo = doc.createElement('div');
            fondo.className = 'aifa-dlg-fondo';
            const id = 'aifa-dlg-' + Date.now();
            fondo.innerHTML = '<div class="aifa-dlg" role="' + (conCancelar ? 'alertdialog' : 'dialog') + '" aria-modal="true" aria-labelledby="' + id + '-t" aria-describedby="' + id + '-m" style="--c:' + t.color + ';--s:' + t.suave + '">'
                + '<div class="aifa-dlg-cab"><span class="aifa-dlg-ic"><i class="fas ' + esc(op.icono || t.icono) + '" aria-hidden="true"></i></span>'
                + '<div class="min-w-0" style="flex:1"><h5 id="' + id + '-t">' + esc(op.titulo || (conCancelar ? '¿Continuar?' : 'Aviso')) + '</h5>'
                + '<div class="aifa-dlg-txt" id="' + id + '-m">' + textoHTML(op.mensaje) + '</div>'
                + (op.detalle ? '<div class="aifa-dlg-det">' + esc(op.detalle) + '</div>' : '')
                + (op.pregunta ? '<input type="text" class="aifa-dlg-campo" value="' + esc(op.valor || '') + '" placeholder="' + esc(op.placeholder || '') + '" aria-labelledby="' + id + '-t" autocomplete="off">' : '')
                + '</div></div>'
                + '<div class="aifa-dlg-bot">'
                + (conCancelar ? '<button type="button" data-r="no">' + esc(op.cancelar || 'Cancelar') + '</button>' : '')
                + '<button type="button" class="is-pri" data-r="si">' + esc(op.aceptar || (conCancelar ? 'Aceptar' : 'Entendido')) + '</button>'
                + '</div></div>';
            const campo = () => fondo.querySelector('.aifa-dlg-campo');
            const cerrar = valor => {
                if (op.pregunta) valor = valor ? campo().value : null;
                doc.removeEventListener('keydown', teclas, true);
                fondo.remove();
                try { if (previo && previo.focus) previo.focus(); } catch (_) { /* ya no existe */ }
                resolve(valor);
            };
            const teclas = e => {
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(conCancelar ? false : undefined); }
                else if (e.key === 'Enter' && !(e.target && e.target.closest && e.target.closest('[data-r="no"]'))) { e.preventDefault(); e.stopPropagation(); cerrar(conCancelar ? true : undefined); }
                else if (e.key === 'Tab') {
                    const bs = Array.from(fondo.querySelectorAll('button, .aifa-dlg-campo'));
                    const i = bs.indexOf(doc.activeElement);
                    e.preventDefault();
                    bs[(i + (e.shiftKey ? -1 : 1) + bs.length) % bs.length].focus();
                }
            };
            fondo.addEventListener('click', e => {
                const b = e.target.closest('button[data-r]');
                if (b) cerrar(conCancelar ? b.dataset.r === 'si' : undefined);
                else if (e.target === fondo && conCancelar) cerrar(false);
            });
            doc.addEventListener('keydown', teclas, true);
            doc.body.appendChild(fondo);
            // En lo peligroso el foco empieza en «Cancelar»: un Enter distraído no borra nada.
            const foco = op.pregunta ? campo() : fondo.querySelector(conCancelar && op.tipo === 'peligro' ? '[data-r="no"]' : '[data-r="si"]');
            if (foco) { foco.focus(); if (op.pregunta) foco.select(); }
        });
        // Uno a la vez: si llegan dos, el segundo espera a que se cierre el primero.
        const p = abierto.then(correr, correr);
        abierto = p.catch(() => {});
        return p;
    }

    function normal(op) { return typeof op === 'string' ? { mensaje: op } : (op || {}); }

    const api = {
        confirmar: op => mostrar(normal(op), true).then(Boolean),
        /** Pide un texto: devuelve lo escrito, o null si se canceló. */
        preguntar: op => mostrar(Object.assign({ aceptar: 'Aceptar' }, normal(op), { pregunta: true }), true),
        avisar: op => mostrar(normal(op), false),
        _textoHTML: textoHTML,
    };
    root.AifaDialogo = api;
    if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
