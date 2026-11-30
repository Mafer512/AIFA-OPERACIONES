(function (root) {
    'use strict';

    /* Firma grande: en lugar de firmar en el recuadro chico de la boleta, se
       abre un lienzo a pantalla casi completa. Sirve con el dedo y con lapicero
       digital: en cuanto se usa un lapicero, los toques de la palma se ignoran.

       FirmaGrande.abrir({ titulo, subtitulo, valor, nombre }) → Promise de
         null                      si se cancela,
         { firma, nombre }         al aceptar; firma = dataURL PNG recortado
                                   (o '' si se borró), nombre = lo escrito.
       nombre (opcional): { valor, etiqueta, placeholder, mayusculas }. */

    if (!root || !root.document) return;
    const doc = root.document;

    const CSS = `
.fg-fondo{position:fixed;inset:0;z-index:2050;display:flex;align-items:center;justify-content:center;padding:12px;
  background:rgba(15,23,42,.58);backdrop-filter:blur(2px);animation:fg-in .16s ease-out}
@keyframes fg-in{from{opacity:0}to{opacity:1}}
.fg-panel{display:flex;flex-direction:column;width:min(980px,100%);height:min(600px,100%);background:#fff;border-radius:18px;
  box-shadow:0 30px 80px -20px rgba(2,6,23,.55);overflow:hidden;color:#0f172a}
.fg-cab{display:flex;align-items:center;gap:12px;padding:14px 18px;background:linear-gradient(135deg,#1a3a6b,#2462af);color:#fff}
.fg-cab .fg-ico{flex:none;width:40px;height:40px;border-radius:12px;display:grid;place-items:center;background:rgba(255,255,255,.16);font-size:1.15rem}
.fg-cab h3{margin:0;font-size:1.08rem;font-weight:700;letter-spacing:.01em}
.fg-cab p{margin:2px 0 0;font-size:.82rem;opacity:.85}
.fg-cerrar{margin-left:auto;flex:none;width:44px;height:44px;border:0;border-radius:12px;background:rgba(255,255,255,.14);color:#fff;font-size:1.3rem;line-height:1}
.fg-cerrar:hover{background:rgba(255,255,255,.26)}
.fg-nombre{display:flex;align-items:center;gap:10px;padding:12px 18px 0}
.fg-nombre label{flex:none;font-size:.72rem;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:#64748b}
.fg-nombre input{flex:1;min-width:0;height:48px;padding:0 14px;border:1.5px solid #cbd5e1;border-radius:12px;font-size:1.1rem;font-weight:600;color:#0f172a;background:#fff}
.fg-nombre input:focus{outline:0;border-color:#2462af;box-shadow:0 0 0 .22rem rgba(36,98,175,.18)}
.fg-nombre input::placeholder{color:#b9c3d1;font-weight:400}
.fg-nombre input.fg-mayus{text-transform:uppercase}
.fg-nombre input.fg-mayus::placeholder{text-transform:none}
.fg-lienzo{position:relative;flex:1;min-height:160px;margin:14px 18px 0;border:2px dashed #c7d3e4;border-radius:16px;
  background:#fbfcfe;touch-action:none;overflow:hidden}
.fg-lienzo canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:crosshair}
.fg-guia{position:absolute;left:6%;right:6%;top:72%;border-top:2px solid #d5deea;pointer-events:none}
.fg-guia::before{content:'✕';position:absolute;left:0;top:-1.9rem;font-size:1.35rem;font-weight:700;color:#c3cedd}
.fg-aviso{position:absolute;left:0;right:0;top:34%;text-align:center;font-size:1.05rem;color:#a7b4c6;pointer-events:none;transition:opacity .15s}
.fg-lienzo.fg-con-trazo .fg-aviso{opacity:0}
.fg-previa{position:absolute;inset:10% 8% 22%;background:center/contain no-repeat;pointer-events:none;opacity:.95}
.fg-previa-txt{position:absolute;left:12px;top:10px;font-size:.72rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;
  color:#2462af;background:#eaf1fb;border-radius:999px;padding:3px 10px;pointer-events:none}
.fg-pie{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 18px 16px}
.fg-tip{flex:1 1 260px;font-size:.8rem;color:#64748b;display:flex;align-items:center;gap:8px}
.fg-tip b{color:#2462af}
.fg-btn{height:50px;min-width:50px;padding:0 18px;border-radius:12px;border:1.5px solid #cbd5e1;background:#fff;color:#334155;font-weight:600;font-size:1rem;
  display:inline-flex;align-items:center;justify-content:center;gap:8px}
.fg-btn:hover{background:#f1f5f9}
.fg-btn:disabled{opacity:.45}
.fg-btn.fg-ok{border-color:#2462af;background:#2462af;color:#fff;padding:0 26px;font-weight:700}
.fg-btn.fg-ok:hover{background:#1a3a6b}
.fg-btn.fg-borrar{color:#b42318;border-color:#f3c1bb}
@media (max-width:600px){.fg-fondo{padding:0}.fg-panel{border-radius:0;height:100%}.fg-tip{display:none}.fg-btn{flex:1}}
body.dark-mode .fg-panel{background:#111827;color:#e5e7eb}
body.dark-mode .fg-lienzo{background:#fbfcfe}
body.dark-mode .fg-nombre input{background:#1f2937;border-color:#374151;color:#e5e7eb}
body.dark-mode .fg-btn{background:#1f2937;border-color:#374151;color:#e5e7eb}
body.dark-mode .fg-btn.fg-ok{background:#2462af;border-color:#2462af;color:#fff}
`;

    const TINTA = '#0b1f44';
    const MAX_W = 640, MAX_H = 240;   // tamaño máximo de la imagen guardada (px)

    function estilos() {
        if (doc.getElementById('fg-estilos')) return;
        const s = doc.createElement('style');
        s.id = 'fg-estilos';
        s.textContent = CSS;
        doc.head.appendChild(s);
    }

    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    let abierto = null;

    /** Recorta la firma a lo dibujado y la reduce a un tamaño razonable. */
    function exportar(pad, canvas, ratio) {
        const grupos = pad.toData();
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        grupos.forEach(g => (g.points || []).forEach(p => {
            if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y;
            if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y;
        }));
        if (!isFinite(x0)) return '';
        const m = 8;
        x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m);
        x1 = Math.min(canvas.width / ratio, x1 + m); y1 = Math.min(canvas.height / ratio, y1 + m);
        const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
        const escala = Math.min(1, MAX_W / w, MAX_H / h);
        const out = doc.createElement('canvas');
        out.width = Math.max(1, Math.round(w * escala));
        out.height = Math.max(1, Math.round(h * escala));
        const ctx = out.getContext('2d');
        if (!ctx) return pad.toDataURL('image/png');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, x0 * ratio, y0 * ratio, w * ratio, h * ratio, 0, 0, out.width, out.height);
        return out.toDataURL('image/png');
    }

    function abrir(opc) {
        opc = opc || {};
        if (abierto) abierto.cerrar(null);
        estilos();

        return new Promise(resolver => {
            const fondo = doc.createElement('div');
            fondo.className = 'fg-fondo';
            fondo.setAttribute('role', 'dialog');
            fondo.setAttribute('aria-modal', 'true');
            fondo.setAttribute('aria-label', opc.titulo || 'Firma');
            const nom = opc.nombre || null;
            fondo.innerHTML = `
                <div class="fg-panel">
                    <div class="fg-cab">
                        <span class="fg-ico"><i class="fas fa-signature"></i></span>
                        <div style="min-width:0">
                            <h3>${esc(opc.titulo || 'Firma')}</h3>
                            ${opc.subtitulo ? `<p>${esc(opc.subtitulo)}</p>` : ''}
                        </div>
                        <button type="button" class="fg-cerrar" data-fg="cancelar" aria-label="Cerrar">&times;</button>
                    </div>
                    ${nom ? `<div class="fg-nombre"><label for="fg-nombre-in">${esc(nom.etiqueta || 'Nombre')}</label>
                        <input id="fg-nombre-in" type="text" maxlength="80" autocomplete="off" class="${nom.mayusculas ? 'fg-mayus' : ''}"
                            placeholder="${esc(nom.placeholder || 'Nombre completo')}" value="${esc(nom.valor || '')}"></div>` : ''}
                    <div class="fg-lienzo">
                        ${opc.valor ? `<div class="fg-previa" style="background-image:url('${esc(opc.valor)}')"></div><span class="fg-previa-txt">Firma actual · dibuje para reemplazarla</span>` : ''}
                        <div class="fg-guia"></div>
                        <div class="fg-aviso">${opc.valor ? '' : 'Firme aquí'}</div>
                        <canvas aria-label="Área de firma"></canvas>
                    </div>
                    <div class="fg-pie">
                        <div class="fg-tip"><i class="fas fa-pen-nib"></i><span>Con el dedo o con <b>lapicero digital</b>; con lapicero, la palma de la mano no marca.</span></div>
                        <button type="button" class="fg-btn" data-fg="deshacer" title="Deshacer el último trazo"><i class="fas fa-rotate-left"></i><span>Deshacer</span></button>
                        <button type="button" class="fg-btn fg-borrar" data-fg="borrar"><i class="fas fa-eraser"></i><span>Borrar</span></button>
                        <button type="button" class="fg-btn" data-fg="cancelar">Cancelar</button>
                        <button type="button" class="fg-btn fg-ok" data-fg="aceptar"><i class="fas fa-check"></i>Aceptar</button>
                    </div>
                </div>`;
            doc.body.appendChild(fondo);

            const lienzo = fondo.querySelector('.fg-lienzo');
            const canvas = lienzo.querySelector('canvas');
            const previa = lienzo.querySelector('.fg-previa');
            const previaTxt = lienzo.querySelector('.fg-previa-txt');
            const inNombre = fondo.querySelector('#fg-nombre-in');
            const SP = root.SignaturePad;
            let ratio = 1;
            let conPrevia = !!opc.valor;     // la firma anterior sigue puesta
            let pad = null;

            function marcarTrazo() {
                const hay = pad ? !pad.isEmpty() : false;
                lienzo.classList.toggle('fg-con-trazo', hay || conPrevia);
            }
            function ponerPrevia(si) {
                conPrevia = si && !!opc.valor;
                if (previa) previa.style.display = conPrevia ? '' : 'none';
                if (previaTxt) previaTxt.style.display = conPrevia ? '' : 'none';
                marcarTrazo();
            }

            function ajustar() {
                const w = canvas.offsetWidth, h = canvas.offsetHeight;
                if (!w || !h) return;
                ratio = Math.max(root.devicePixelRatio || 1, 1);
                const datos = pad ? pad.toData() : [];
                canvas.width = Math.round(w * ratio);
                canvas.height = Math.round(h * ratio);
                const ctx = canvas.getContext('2d');
                if (ctx) ctx.scale(ratio, ratio);
                if (pad) { pad.clear(); if (datos.length) pad.fromData(datos); }
            }

            if (SP) {
                ajustar();
                pad = new SP(canvas, {
                    penColor: TINTA, backgroundColor: 'rgba(0,0,0,0)',
                    minWidth: 1.3, maxWidth: 3.8, minDistance: 2, throttle: 8, velocityFilterWeight: 0.6,
                });
                pad.addEventListener && pad.addEventListener('beginStroke', () => { ponerPrevia(false); });
                pad.addEventListener && pad.addEventListener('endStroke', marcarTrazo);
            }
            const ro = root.ResizeObserver ? new root.ResizeObserver(ajustar) : null;
            if (ro) ro.observe(canvas); else root.addEventListener('resize', ajustar);

            // Lapicero y palma: en cuanto aparece un lapicero, los toques con
            // dedo/palma sobre el lienzo dejan de contar, y mientras dura un
            // trazo sólo cuenta el puntero que lo empezó.
            let lapicero = false, punteroActivo = null;
            function filtro(e) {
                const enLienzo = lienzo.contains(e.target);
                if (e.type === 'pointerdown' && e.pointerType === 'pen') lapicero = true;
                if (e.type === 'pointerdown' && enLienzo) {
                    if ((lapicero && e.pointerType === 'touch') || (punteroActivo !== null && e.pointerId !== punteroActivo)) {
                        e.stopImmediatePropagation(); e.preventDefault(); return;
                    }
                    punteroActivo = e.pointerId;
                    return;
                }
                if (punteroActivo !== null && e.pointerId !== punteroActivo && (e.type === 'pointermove' || e.type === 'pointerup')) {
                    e.stopImmediatePropagation();
                    return;
                }
                if ((e.type === 'pointerup' || e.type === 'pointercancel') && e.pointerId === punteroActivo) punteroActivo = null;
            }
            const tipos = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
            tipos.forEach(t => root.addEventListener(t, filtro, true));

            const overflowPrevio = doc.body.style.overflow;
            doc.body.style.overflow = 'hidden';

            function cerrar(res) {
                if (!abierto || abierto.fondo !== fondo) return;
                abierto = null;
                tipos.forEach(t => root.removeEventListener(t, filtro, true));
                if (ro) ro.disconnect(); else root.removeEventListener('resize', ajustar);
                doc.removeEventListener('keydown', teclas, true);
                if (pad && pad.off) pad.off();
                doc.body.style.overflow = overflowPrevio;
                fondo.remove();
                resolver(res);
            }

            function aceptar() {
                const nombre = inNombre ? inNombre.value.trim() : undefined;
                let firma;
                if (pad && !pad.isEmpty()) firma = exportar(pad, canvas, ratio);
                else firma = conPrevia ? opc.valor : '';
                cerrar({ firma, nombre: nom && nom.mayusculas && nombre ? nombre.toUpperCase() : nombre });
            }

            function teclas(e) {
                if (e.key === 'Escape') { e.preventDefault(); cerrar(null); }
                else if (e.key === 'Enter' && e.target === inNombre) { e.preventDefault(); aceptar(); }
            }
            doc.addEventListener('keydown', teclas, true);

            fondo.addEventListener('click', e => {
                const b = e.target.closest('[data-fg]');
                if (!b) return;
                const accion = b.dataset.fg;
                if (accion === 'cancelar') cerrar(null);
                else if (accion === 'aceptar') aceptar();
                else if (accion === 'borrar') { if (pad) pad.clear(); ponerPrevia(false); }
                else if (accion === 'deshacer') {
                    const datos = pad ? pad.toData() : [];
                    if (datos.length) { datos.pop(); pad.fromData(datos); if (!datos.length) ponerPrevia(true); }
                    else ponerPrevia(true);
                    marcarTrazo();
                }
            });

            abierto = { fondo, cerrar };
            ponerPrevia(conPrevia);
            if (inNombre && !inNombre.value) setTimeout(() => inNombre.focus(), 30);
        });
    }

    root.FirmaGrande = Object.freeze({
        abrir,
        cerrar() { if (abierto) abierto.cerrar(null); },
        get abierta() { return !!abierto; },
    });
})(typeof window !== 'undefined' ? window : null);
