/* ═══════════════════════════════════════════════════════════════════
   AIFA OPERACIONES — Arte de las notificaciones de la Agenda
   js/notif-arte.js

   Dibuja con canvas, en el color del área del comité:
     · el ícono: una hoja de calendario con el mes, el día y la hora;
     · la portada (la imagen grande que Android y Windows muestran al
       desplegar el aviso): siglas, nombre del comité, cuándo, hora y lugar.
   Lo usan sw.js (importScripts, con OffscreenCanvas) y la vista previa de
   «Enviar alerta» en la app, así lo que se ve antes de mandar es lo que
   llega. Si algo falla, quien lo llama sigue sin imagen.
   ═══════════════════════════════════════════════════════════════════ */
(function (root) {
    'use strict';

    const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const FUENTE = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

    function rgb(hex) {
        const h = String(hex || '#0a1f44').replace('#', '');
        const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h.slice(0, 6), 16);
        return isNaN(n) ? [10, 31, 68] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    /** Mezcla el color con otro (t = cuánto del otro). */
    function mezcla(hex, otro, t) {
        const a = rgb(hex), b = rgb(otro);
        return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;
    }
    const alfa = (hex, a) => `rgba(${rgb(hex).join(',')},${a})`;

    function fechaPartes(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
        if (!m) return null;
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        return { dia: d.getDate(), mes: MESES[d.getMonth()], dow: DIAS[d.getDay()] };
    }

    function redondo(ctx, x, y, w, h, r) {
        ctx.beginPath();
        if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    function espaciado(ctx, px) { try { ctx.letterSpacing = px + 'px'; } catch (_) { /* navegadores viejos */ } }

    /** Corta el texto con «…» para que quepa en `max` px. */
    function cabe(ctx, txt, max) {
        txt = String(txt || '');
        if (ctx.measureText(txt).width <= max) return txt;
        while (txt.length > 1 && ctx.measureText(txt + '…').width > max) txt = txt.slice(0, -1);
        return txt.trimEnd() + '…';
    }

    /** Parte el texto en renglones de `max` px (como mucho `lineas`). */
    function renglones(ctx, txt, max, lineas) {
        const palabras = String(txt || '').split(/\s+/).filter(Boolean);
        const out = [];
        let act = '';
        for (const p of palabras) {
            const prueba = act ? act + ' ' + p : p;
            if (ctx.measureText(prueba).width <= max || !act) act = prueba;
            else { out.push(act); act = p; }
        }
        if (act) out.push(act);
        if (out.length > lineas) {
            const resto = out.slice(lineas - 1).join(' ');
            out.length = lineas - 1;
            out.push(cabe(ctx, resto, max));
        }
        return out.map(l => cabe(ctx, l, max));
    }

    /* ── Iconitos (trazos simples, en el color del área) ─────────────── */
    function icoCalendario(ctx, x, y, s, color) {
        ctx.save();
        ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = s * 0.11; ctx.lineJoin = 'round';
        redondo(ctx, x - s / 2, y - s / 2 + s * 0.08, s, s * 0.86, s * 0.16); ctx.stroke();
        ctx.fillRect(x - s / 2, y - s / 2 + s * 0.08, s, s * 0.24);
        ctx.lineCap = 'round';
        [-0.22, 0.22].forEach(dx => { ctx.beginPath(); ctx.moveTo(x + dx * s, y - s * 0.55); ctx.lineTo(x + dx * s, y - s * 0.36); ctx.stroke(); });
        [[-0.2, 0.18], [0.05, 0.18], [-0.2, 0.38]].forEach(([dx, dy]) => ctx.fillRect(x + dx * s, y + dy * s - s * 0.08, s * 0.14, s * 0.12));
        ctx.restore();
    }
    function icoReloj(ctx, x, y, s, color) {
        ctx.save();
        ctx.strokeStyle = color; ctx.lineWidth = s * 0.11; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(x, y, s * 0.47, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x, y - s * 0.26); ctx.lineTo(x, y); ctx.lineTo(x + s * 0.2, y + s * 0.12); ctx.stroke();
        ctx.restore();
    }
    function icoLugar(ctx, x, y, s, color) {
        ctx.save();
        ctx.fillStyle = color;
        const r = s * 0.36, cy = y - s * 0.12;
        ctx.beginPath();
        ctx.arc(x, cy, r, Math.PI * 0.82, Math.PI * 0.18, false);
        ctx.lineTo(x, y + s * 0.5);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(x, cy, r * 0.42, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
    }

    function icoPersona(ctx, x, y, s, color) {
        ctx.save();
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(x, y - s * 0.2, s * 0.22, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(x, y + s * 0.36, s * 0.38, s * 0.26, 0, Math.PI, 0); ctx.fill();
        ctx.restore();
    }
    function icoClip(ctx, x, y, s, color) {
        ctx.save();
        ctx.strokeStyle = color; ctx.lineWidth = s * 0.1; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x + s * 0.16, y - s * 0.12);
        ctx.lineTo(x + s * 0.16, y + s * 0.22);
        ctx.arc(x, y + s * 0.22, s * 0.16, 0, Math.PI, false);
        ctx.lineTo(x - s * 0.16, y - s * 0.3);
        ctx.arc(x - s * 0.04, y - s * 0.3, s * 0.12, Math.PI, 0, false);
        ctx.lineTo(x + s * 0.08, y + s * 0.16);
        ctx.stroke();
        ctx.restore();
    }
    const ICONOS = { calendario: icoCalendario, reloj: icoReloj, lugar: icoLugar, persona: icoPersona, clip: icoClip };

    /** Ícono de «por validar»: las siglas del área y una palomita en un sello. */
    function dibujarIconoValidar(ctx, S, s) {
        const c = (s && s.color) || '#0a1f44';
        const g = ctx.createLinearGradient(0, 0, S, S);
        g.addColorStop(0, mezcla(c, '#ffffff', 0.12));
        g.addColorStop(1, mezcla(c, '#0b1220', 0.42));
        ctx.clearRect(0, 0, S, S);
        redondo(ctx, 0, 0, S, S, S * 0.23); ctx.fillStyle = g; ctx.fill();
        ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#fff';
        espaciado(ctx, S * 0.012);
        ctx.font = `800 ${Math.round(S * 0.14)}px ${FUENTE}`;
        ctx.globalAlpha = 0.92;
        ctx.fillText(cabe(ctx, String((s && s.area) || 'AIFA'), S * 0.8), S / 2, S * 0.25);
        ctx.globalAlpha = 1; espaciado(ctx, 0);
        // sello: palomita (validar), más (tarea nueva) o flecha de regreso (regresada)
        ctx.beginPath(); ctx.arc(S / 2, S * 0.6, S * 0.25, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.fill();
        ctx.strokeStyle = mezcla(c, '#0b1220', 0.2); ctx.lineWidth = S * 0.055; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath();
        if (s && s.icono === 'nueva') {
            ctx.moveTo(S * 0.5, S * 0.49); ctx.lineTo(S * 0.5, S * 0.71); ctx.moveTo(S * 0.39, S * 0.6); ctx.lineTo(S * 0.61, S * 0.6);
        } else if (s && s.icono === 'regresada') {
            ctx.arc(S * 0.52, S * 0.62, S * 0.1, -Math.PI * 0.5, Math.PI * 0.5, false);
            ctx.lineTo(S * 0.42, S * 0.72);
            ctx.moveTo(S * 0.52, S * 0.52); ctx.lineTo(S * 0.4, S * 0.52);
            ctx.moveTo(S * 0.45, S * 0.47); ctx.lineTo(S * 0.4, S * 0.52); ctx.lineTo(S * 0.45, S * 0.57);
        } else {
            ctx.moveTo(S * 0.39, S * 0.6); ctx.lineTo(S * 0.47, S * 0.68); ctx.lineTo(S * 0.62, S * 0.52);
        }
        ctx.stroke();
    }

    /* ── Ícono: hoja de calendario ───────────────────────────────────── */
    function dibujarIcono(ctx, S, s) {
        if (s && ['validar', 'nueva', 'regresada'].includes(s.icono)) { dibujarIconoValidar(ctx, S, s); return; }
        const c = (s && s.color) || '#0a1f44';
        const f = fechaPartes(s && s.fecha);
        const g = ctx.createLinearGradient(0, 0, S, S);
        g.addColorStop(0, mezcla(c, '#ffffff', 0.12));
        g.addColorStop(1, mezcla(c, '#0b1220', 0.42));
        ctx.clearRect(0, 0, S, S);
        redondo(ctx, 0, 0, S, S, S * 0.23); ctx.fillStyle = g; ctx.fill();
        // brillo arriba
        ctx.save(); redondo(ctx, 0, 0, S, S, S * 0.23); ctx.clip();
        ctx.fillStyle = 'rgba(255,255,255,.10)';
        ctx.beginPath(); ctx.arc(S * 0.85, S * 0.05, S * 0.55, 0, Math.PI * 2); ctx.fill();
        ctx.restore();

        ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#fff';
        if (f) {
            espaciado(ctx, S * 0.018);
            ctx.font = `800 ${Math.round(S * 0.15)}px ${FUENTE}`;
            ctx.globalAlpha = 0.9; ctx.fillText(f.mes.toUpperCase(), S / 2, S * 0.29); ctx.globalAlpha = 1;
            espaciado(ctx, 0);
            ctx.font = `800 ${Math.round(S * 0.46)}px ${FUENTE}`;
            ctx.fillText(String(f.dia), S / 2, S * 0.7);
            if (s.hora) {
                ctx.font = `700 ${Math.round(S * 0.13)}px ${FUENTE}`;
                ctx.globalAlpha = 0.92; ctx.fillText(s.hora, S / 2, S * 0.89); ctx.globalAlpha = 1;
            }
        } else {
            ctx.font = `800 ${Math.round(S * 0.3)}px ${FUENTE}`;
            ctx.fillText(cabe(ctx, (s && s.siglas) || 'AIFA', S * 0.8), S / 2, S * 0.6);
        }
    }

    /* ── Portada: la imagen grande del aviso (2:1) ───────────────────── */
    function dibujarPortada(ctx, W, H, aviso) {
        const s = (aviso && aviso.sesion) || {};
        const c = s.color || '#0a1f44';
        const k = W / 1024;                      // todo se mide sobre 1024 × 512
        const px = v => Math.round(v * k);

        const g = ctx.createLinearGradient(0, 0, W, H);
        g.addColorStop(0, mezcla(c, '#ffffff', 0.08));
        g.addColorStop(0.55, c);
        g.addColorStop(1, mezcla(c, '#0b1220', 0.5));
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

        // círculos de adorno
        ctx.fillStyle = 'rgba(255,255,255,.08)';
        ctx.beginPath(); ctx.arc(px(900), px(-30), px(300), 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.05)';
        ctx.beginPath(); ctx.arc(px(1010), px(330), px(170), 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = px(34);
        ctx.beginPath(); ctx.arc(px(70), px(600), px(250), 0, Math.PI * 2); ctx.stroke();
        // pista: tres rayas finas
        ctx.save(); ctx.translate(px(640), px(120)); ctx.rotate(-0.35);
        ctx.fillStyle = 'rgba(255,255,255,.07)';
        for (let i = 0; i < 5; i++) ctx.fillRect(i * px(62), 0, px(36), px(8));
        ctx.restore();

        ctx.textBaseline = 'middle';

        // marca arriba a la izquierda
        ctx.font = `700 ${px(21)}px ${FUENTE}`;
        espaciado(ctx, px(2.4));
        const marca = s.marca || 'AIFA · AGENDA DE COMITÉS';
        const wm = ctx.measureText(marca).width + px(36);
        redondo(ctx, px(48), px(40), wm, px(44), px(22)); ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.textAlign = 'left';
        ctx.fillText(marca, px(48) + px(18), px(62.5));

        // etiqueta arriba a la derecha: HOY, MAÑANA, EN 1 HORA…
        if (s.etiqueta) {
            ctx.font = `800 ${px(24)}px ${FUENTE}`;
            espaciado(ctx, px(1.6));
            const we = ctx.measureText(s.etiqueta).width + px(40);
            redondo(ctx, W - px(48) - we, px(38), we, px(48), px(24));
            ctx.fillStyle = '#fff'; ctx.fill();
            ctx.fillStyle = mezcla(c, '#0b1220', 0.35); ctx.textAlign = 'center';
            ctx.fillText(s.etiqueta, W - px(48) - we / 2, px(62.5));
        }
        espaciado(ctx, 0);

        // siglas grandes
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#fff';
        let t = px(124);
        const siglas = String(s.siglas || 'AIFA');
        do { ctx.font = `800 ${t}px ${FUENTE}`; t -= px(4); } while (ctx.measureText(siglas).width > px(920) && t > px(48));
        ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.18)'; ctx.shadowBlur = px(18); ctx.shadowOffsetY = px(4);
        ctx.fillText(cabe(ctx, siglas, px(928)), px(52), px(228));
        ctx.restore();

        // nombre del comité (dos renglones como mucho)
        const nombre = [s.numero, s.nombre && s.nombre !== siglas ? s.nombre : ''].filter(Boolean).join(' · ');
        if (nombre) {
            ctx.font = `500 ${px(31)}px ${FUENTE}`;
            ctx.fillStyle = 'rgba(255,255,255,.93)';
            renglones(ctx, nombre, px(920), 2).forEach((l, i) => ctx.fillText(l, px(54), px(286) + i * px(40)));
        }

        // panel de abajo: fecha · hora · lugar
        const y0 = px(384), alto = px(92);
        ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.22)'; ctx.shadowBlur = px(24); ctx.shadowOffsetY = px(8);
        redondo(ctx, px(40), y0, W - px(80), alto, px(26)); ctx.fillStyle = 'rgba(255,255,255,.97)'; ctx.fill();
        ctx.restore();
        const f = fechaPartes(s.fecha);
        const oscuro = '#0f172a', tinta = mezcla(c, '#0b1220', 0.15);
        // Otros avisos (Seguimiento) traen sus propios tres datos de abajo.
        const bloques = Array.isArray(s.bloques) && s.bloques.length
            ? s.bloques.slice(0, 3).map((b, i, l) => ({ ico: ICONOS[b.ico] || icoCalendario, txt: String(b.txt || ''), ancho: i === l.length - 1 ? 0 : (i === 0 ? 310 : 300) }))
            : [
                { ico: icoCalendario, txt: f ? `${f.dow} ${f.dia} ${f.mes}` : 'Fecha por confirmar', ancho: 268 },
                { ico: icoReloj, txt: s.hora ? `${s.hora} h` : 'Hora por confirmar', ancho: 212 },
                { ico: icoLugar, txt: s.lugar || 'Lugar por confirmar', ancho: 0 },
            ];
        let x = px(64);
        const yc = y0 + alto / 2;
        bloques.forEach((b, i) => {
            const libre = b.ancho ? px(b.ancho) : (W - px(64)) - x;
            ctx.fillStyle = alfa(c, 0.13);
            ctx.beginPath(); ctx.arc(x + px(27), yc, px(27), 0, Math.PI * 2); ctx.fill();
            b.ico(ctx, x + px(27), yc, px(26), tinta);
            ctx.fillStyle = oscuro; ctx.textBaseline = 'middle';
            ctx.font = `${i < 2 ? 800 : 700} ${px(i < 2 ? 30 : 27)}px ${FUENTE}`;
            ctx.fillText(cabe(ctx, b.txt, libre - px(80)), x + px(68), yc + px(1));
            x += libre;
            if (i < 2) { ctx.fillStyle = 'rgba(15,23,42,.10)'; ctx.fillRect(x - px(20), yc - px(24), px(2), px(48)); }
        });
    }

    /* ── A imagen (data URL), en la app o en el service worker ───────── */
    function lienzo(w, h) {
        if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
        if (root.document) { const c = root.document.createElement('canvas'); c.width = w; c.height = h; return c; }
        return null;
    }
    async function aDataURL(cv, tipo, calidad) {
        if (cv.toDataURL) return cv.toDataURL(tipo, calidad);
        const blob = await cv.convertToBlob({ type: tipo, quality: calidad });
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        return `data:${blob.type || tipo};base64,${btoa(bin)}`;
    }

    async function icono(sesion, S) {
        S = S || 192;
        const cv = lienzo(S, S);
        if (!cv) return null;
        const ctx = cv.getContext('2d');
        if (!ctx) return null;
        dibujarIcono(ctx, S, sesion);
        return aDataURL(cv, 'image/png');
    }
    async function portada(aviso, W) {
        W = W || 1024;
        const cv = lienzo(W, W / 2);
        if (!cv) return null;
        const ctx = cv.getContext('2d');
        if (!ctx) return null;
        dibujarPortada(ctx, W, W / 2, aviso);
        return aDataURL(cv, 'image/jpeg', 0.9);
    }

    root.AifaNotifArte = { icono, portada, dibujarIcono, dibujarPortada, fechaPartes };
})(typeof self !== 'undefined' ? self : this);
