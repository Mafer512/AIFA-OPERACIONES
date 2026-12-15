/* ==========================================================================
   Pase de acceso — la tarjeta que se le comparte a un usuario nuevo
   (o a quien se le restableció la contraseña) para entrar por primera vez.

   TarjetaAcceso.abrir({
       nombre, usuario, password,        // obligatorios
       rol, modulos: ['Agenda', …] | 'todos', area, correo,
       forzarCambio: true,               // al entrar le pide su propia contraseña
       motivo: 'alta' | 'restablecida'
   })

   · El pase es interactivo: se inclina con el cursor, los datos se copian al
     tocarlos y la contraseña se muestra u oculta.
   · Se envía por cualquier medio: el botón Compartir del equipo (manda la
     imagen y el mensaje a WhatsApp, Teams, correo…), enlaces directos a
     WhatsApp, Correo, Outlook, Teams, Telegram y SMS, copiar el mensaje o la
     imagen, descargarla o imprimirla.
   · La contraseña puede ir aparte: se quita del mensaje y de la imagen.
   · El enlace y el QR abren el inicio de sesión con el usuario ya escrito
     (?usuario=…); este mismo archivo lo rellena al cargar la página.
   ========================================================================== */
(function () {
    'use strict';

    const LOGO = 'images/aifa-logo.png';
    const MESES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
    const C = { navy: '#0b2a4a', navy2: '#134e7c', verde: '#00684a', oro: '#bc955c', rojo: '#c8102e', tx: '#0f172a', mu: '#64748b', bd: '#e2e8f0' };

    let st = null;          // { d: datos, conPass, ver, png: {con, sin}, previo, temporizador }

    const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const $ = id => document.getElementById(id);

    /* ── Datos derivados ─────────────────────────────────────────────── */
    function base() {
        const l = window.location;
        const ruta = (l.pathname || '/').replace(/index\.html?$/i, '');
        return (l.origin && l.origin !== 'null' ? l.origin : '') + ruta;
    }
    function urlEntrada(usuario) {
        return base() + '?usuario=' + encodeURIComponent(usuario || '');
    }
    function sitio() {
        const l = window.location;
        const ruta = (l.pathname || '/').replace(/index\.html?$/i, '').replace(/\/$/, '');
        return (l.host || '') + ruta;
    }
    function primerNombre(n) {
        return String(n || '').trim().split(/\s+/)[0] || '';
    }
    function fechaCorta(d) {
        d = d || new Date();
        return String(d.getDate()).padStart(2, '0') + ' ' + MESES[d.getMonth()] + ' ' + d.getFullYear();
    }
    function modulosTxt(d) {
        if (d.modulos === 'todos') return 'Todos los módulos';
        const n = Array.isArray(d.modulos) ? d.modulos.length : 0;
        return n ? n + (n === 1 ? ' módulo' : ' módulos') : '';
    }
    function pasos(d) {
        return [
            'Escanea el código o entra a ' + sitio(),
            'Escribe tu usuario y tu contraseña',
            d.forzarCambio !== false ? 'Crea tu propia contraseña' : '¡Listo! Ya puedes trabajar',
        ];
    }

    /* El texto que se manda. En WhatsApp/Telegram el título va en negritas;
       los datos nunca llevan formato (la contraseña puede traer * o _). */
    function mensaje(d, conPass, fmt) {
        const neg = s => (fmt === 'chat' ? '*' + s + '*' : s);
        const hola = d.motivo === 'restablecida'
            ? 'Se restableció tu contraseña de la plataforma.'
            : 'Ya tienes cuenta en la plataforma.';
        const l = [
            '✈️ ' + neg('Acceso a AIFA Operaciones'),
            '',
            'Hola' + (primerNombre(d.nombre) ? ', ' + primerNombre(d.nombre) : '') + '. ' + hola,
            '',
            '🌐 Entra aquí: ' + urlEntrada(d.usuario),
            '👤 Usuario: ' + d.usuario,
            conPass ? '🔑 Contraseña temporal: ' + d.password : '🔑 Tu contraseña temporal te la mando por separado.',
        ];
        if (d.forzarCambio !== false) l.push('', 'Al entrar por primera vez te pedirá crear tu propia contraseña.');
        const extra = [d.rol, modulosTxt(d)].filter(Boolean).join(' · ');
        if (extra) l.push('', 'Acceso: ' + extra);
        return l.join('\n');
    }
    function asunto(d) {
        return d.motivo === 'restablecida' ? 'Tu nueva contraseña temporal · AIFA Operaciones' : 'Tu acceso a AIFA Operaciones';
    }
    function telefono(v) {
        let t = String(v || '').replace(/\D/g, '');
        if (t.length === 10) t = '52' + t;          // celular de México sin lada de país
        return t;
    }

    function enlaces(d, conPass, tel, correo) {
        const chat = encodeURIComponent(mensaje(d, conPass, 'chat'));
        const plano = encodeURIComponent(mensaje(d, conPass, 'plano'));
        const t = telefono(tel);
        const c = String(correo || '').trim();
        const okCorreo = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c);
        return {
            whatsapp: 'https://wa.me/' + (t || '') + '?text=' + chat,
            correo: 'mailto:' + (okCorreo ? encodeURIComponent(c) : '') + '?subject=' + encodeURIComponent(asunto(d)) + '&body=' + plano,
            outlook: 'https://outlook.office.com/mail/deeplink/compose?' + (okCorreo ? 'to=' + encodeURIComponent(c) + '&' : '') +
                'subject=' + encodeURIComponent(asunto(d)) + '&body=' + plano,
            teams: okCorreo ? 'https://teams.microsoft.com/l/chat/0/0?users=' + encodeURIComponent(c) + '&message=' + plano : '',
            telegram: 'https://t.me/share/url?url=' + encodeURIComponent(urlEntrada(d.usuario)) + '&text=' + chat,
            sms: 'sms:' + (t ? '+' + t : '') + '?&body=' + plano,
        };
    }

    /* ── Estilos ─────────────────────────────────────────────────────── */
    function estilos() {
        if ($('ta-estilos')) return;
        const s = document.createElement('style');
        s.id = 'ta-estilos';
        s.textContent = `
.ta-velo{position:fixed;inset:0;z-index:2000;display:flex;align-items:center;justify-content:center;padding:18px;
  background:radial-gradient(1200px 600px at 30% 20%,rgba(19,78,124,.55),rgba(2,6,23,.78));backdrop-filter:blur(6px);animation:taVelo .25s ease-out both}
.ta-dialogo{position:relative;box-sizing:border-box;width:min(880px,100%);display:grid;grid-template-columns:minmax(0,420px) minmax(0,380px);gap:26px;align-items:start;max-height:calc(100vh - 36px);overflow:auto;
  background:#f8fafc;border-radius:26px;padding:26px;box-shadow:0 30px 80px rgba(2,6,23,.45);animation:taSube .35s cubic-bezier(.2,.9,.3,1.2) both}
.ta-cerrar{position:absolute;top:12px;right:12px;width:36px;height:36px;border-radius:50%;border:0;background:#e2e8f0;color:#334155;display:grid;place-items:center;cursor:pointer;z-index:2}
.ta-cerrar:hover{background:#cbd5e1}
.ta-escena{perspective:1100px}
.ta-pase{position:relative;background:#fff;border-radius:22px;overflow:hidden;box-shadow:0 18px 40px rgba(11,42,74,.22),0 2px 6px rgba(11,42,74,.08);
  transform-style:preserve-3d;transition:transform .25s ease;animation:taImprime .7s cubic-bezier(.2,.8,.2,1) .1s both;color:${C.tx}}
.ta-brillo{position:absolute;inset:0;pointer-events:none;z-index:3;opacity:0;transition:opacity .3s;
  background:radial-gradient(420px circle at var(--mx,50%) var(--my,0%),rgba(255,255,255,.45),transparent 45%)}
.ta-escena:hover .ta-brillo{opacity:1}
.ta-cab{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:16px 20px 12px}
.ta-cab img{height:44px;width:auto}
.ta-cab-txt{text-align:right;line-height:1.1}
.ta-cab-txt span{display:block;font-size:.62rem;letter-spacing:.2em;text-transform:uppercase;color:${C.mu};font-weight:700}
.ta-cab-txt b{font-size:1rem;color:${C.navy}}
.ta-franja{height:5px;background:linear-gradient(90deg,${C.verde} 0 33.3%,${C.oro} 33.3% 66.6%,${C.rojo} 66.6%)}
.ta-hero{position:relative;padding:18px 20px 20px;color:#fff;overflow:hidden;background:linear-gradient(135deg,${C.navy},${C.navy2})}
.ta-hero::before,.ta-hero::after{content:"";position:absolute;border-radius:50%;border:2px solid rgba(255,255,255,.09)}
.ta-hero::before{width:260px;height:260px;right:-90px;top:-120px}
.ta-hero::after{width:180px;height:180px;right:-40px;top:-70px}
.ta-hero small{display:block;font-size:.64rem;letter-spacing:.2em;text-transform:uppercase;color:#9cc3e6;font-weight:700}
.ta-hero h3{margin:.25rem 0 .7rem;font-size:1.45rem;font-weight:800;line-height:1.15;color:#fff;word-break:break-word}
.ta-avion{position:absolute;right:18px;bottom:16px;font-size:1.6rem;color:rgba(255,255,255,.16);transform:rotate(-20deg)}
.ta-cargo{display:flex;align-items:center;gap:7px;margin:-.35rem 0 .7rem;font-size:.86rem;font-weight:600;color:#dbeafe;position:relative}
.ta-cargo i{color:${C.oro}}
.ta-meta{display:flex;flex-wrap:wrap;gap:6px;position:relative}
.ta-meta span{font-size:.7rem;font-weight:600;padding:3px 10px;border-radius:999px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.18)}
.ta-perfo{position:relative;height:22px;background:#fff}
.ta-perfo::before{content:"";position:absolute;left:18px;right:18px;top:50%;border-top:2px dashed ${C.bd}}
.ta-perfo i{position:absolute;top:50%;width:22px;height:22px;margin-top:-11px;border-radius:50%;background:#f8fafc;box-shadow:inset 0 0 0 1px rgba(11,42,74,.06)}
.ta-perfo i:first-child{left:-11px}.ta-perfo i:last-child{right:-11px}
.ta-datos{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:4px 20px 6px}
.ta-campo{position:relative;text-align:left;border:1px solid ${C.bd};background:#f8fafc;border-radius:14px;padding:9px 11px;min-width:0;cursor:pointer;
  transition:border-color .15s,background .15s,transform .15s;font:inherit;color:inherit}
.ta-campo:hover{border-color:#93c5fd;background:#eff6ff}
.ta-campo:active{transform:scale(.98)}
.ta-campo small{padding-right:30px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;font-size:.6rem;letter-spacing:.14em;text-transform:uppercase;color:${C.mu};font-weight:700;margin-bottom:2px}
.ta-campo code{display:block;font-family:"Roboto Mono",Consolas,monospace;font-size:.98rem;font-weight:700;color:${C.navy};background:none;padding:0;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ta-campo .ta-acc{position:absolute;right:5px;top:4px;display:flex;gap:2px}
.ta-campo .ta-acc button{width:26px;height:26px;border:0;background:none;padding:0;border-radius:8px;display:grid;place-items:center;color:${C.mu};font-size:.75rem;cursor:pointer}
.ta-campo .ta-acc button:hover,.ta-campo .ta-acc button:focus-visible{background:#dbeafe;color:${C.navy};outline:0}
#ta-campo-pass small{padding-right:56px}
.ta-campo.is-apagado #ta-ver{display:none}
#ta-campo-pass.is-apagado small{padding-right:30px}
.ta-campo.is-ok{border-color:#34d399;background:#ecfdf5}
.ta-campo.is-apagado code{color:${C.mu};font-family:inherit;font-weight:600;font-size:.8rem;font-style:italic}
.ta-mods{display:flex;flex-wrap:wrap;gap:5px;padding:6px 20px 2px}
.ta-mods span{font-size:.66rem;font-weight:600;padding:2px 8px;border-radius:999px;background:#eef2ff;color:#3730a3}
.ta-pie{display:grid;grid-template-columns:104px 1fr;gap:14px;align-items:center;padding:12px 20px 14px}
.ta-qr{width:104px;height:104px;border-radius:12px;border:1px solid ${C.bd};padding:6px;background:#fff;display:grid;place-items:center}
.ta-qr canvas,.ta-qr img{width:90px!important;height:90px!important;image-rendering:pixelated}
.ta-qr .ta-qr-no{font-size:.62rem;color:${C.mu};text-align:center}
.ta-pasos{list-style:none;margin:0;padding:0;counter-reset:p;display:grid;gap:6px}
.ta-pasos li{counter-increment:p;display:flex;gap:8px;align-items:flex-start;font-size:.78rem;line-height:1.3;color:#334155}
.ta-pasos li::before{content:counter(p);flex:0 0 20px;height:20px;border-radius:50%;background:${C.navy};color:#fff;font-size:.66rem;font-weight:800;display:grid;place-items:center}
.ta-pasos b{color:${C.navy};word-break:break-all}
.ta-codigo{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 20px 14px;border-top:1px solid #f1f5f9}
.ta-barras{display:flex;align-items:stretch;gap:2px;height:26px}
.ta-barras i{display:block;background:${C.navy};opacity:.85;border-radius:1px}
.ta-codigo span:last-child{font-size:.62rem;letter-spacing:.16em;color:${C.mu};font-weight:700;text-transform:uppercase}
.ta-tip i{margin-right:5px}
.ta-tip{margin:.7rem 0 0;text-align:center;font-size:.72rem;color:${C.mu}}
.ta-burbuja{position:absolute;left:50%;top:12px;transform:translateX(-50%);z-index:5;background:${C.tx};color:#fff;font-size:.75rem;font-weight:600;
  padding:6px 12px;border-radius:999px;box-shadow:0 8px 20px rgba(2,6,23,.3);animation:taBurbuja 1.6s ease both;pointer-events:none;white-space:nowrap}
.ta-envio h4{font-size:1.15rem;font-weight:800;color:${C.navy};margin:2px 0 2px}
.ta-envio > p{font-size:.8rem;color:${C.mu};margin:0 0 14px}
.ta-switch{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid ${C.bd};border-radius:14px;background:#fff;cursor:pointer;font-size:.84rem;font-weight:600;color:#334155;margin:0}
.ta-switch input{width:38px;height:22px;appearance:none;-webkit-appearance:none;border-radius:999px;background:#cbd5e1;position:relative;cursor:pointer;transition:background .2s;flex:0 0 auto;margin:0}
.ta-switch input::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .2s;box-shadow:0 1px 3px rgba(0,0,0,.25)}
.ta-switch input:checked{background:#059669}.ta-switch input:checked::after{left:19px}
.ta-switch input:focus-visible{outline:2px solid #2563eb;outline-offset:2px}
.ta-aviso[hidden]{display:none!important}
.ta-aviso{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0 0;padding:8px 12px;border-radius:12px;background:#fffbeb;border:1px solid #fde68a;font-size:.76rem;color:#92400e}
.ta-aviso button{border:0;background:#f59e0b;color:#fff;font-weight:700;font-size:.72rem;border-radius:999px;padding:3px 10px;cursor:pointer}
.ta-dest{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0}
.ta-dest label{display:block;font-size:.64rem;letter-spacing:.12em;text-transform:uppercase;font-weight:700;color:${C.mu};margin:0 0 3px}
.ta-dest input{box-sizing:border-box;width:100%;border:1px solid ${C.bd};border-radius:12px;padding:8px 10px;font-size:.84rem;background:#fff;color:${C.tx}}
.ta-dest input:focus{outline:0;border-color:#60a5fa;box-shadow:0 0 0 3px rgba(96,165,250,.25)}
.ta-compartir{width:100%;display:flex;align-items:center;gap:12px;border:0;border-radius:16px;padding:12px 16px;cursor:pointer;text-align:left;color:#fff;
  background:linear-gradient(135deg,${C.navy},#1d4ed8);box-shadow:0 10px 24px rgba(29,78,216,.3);transition:transform .15s,box-shadow .15s}
.ta-compartir:hover{transform:translateY(-1px);box-shadow:0 14px 28px rgba(29,78,216,.36)}
.ta-compartir:focus-visible{outline:3px solid #93c5fd;outline-offset:2px}
.ta-compartir i{font-size:1.2rem}
.ta-compartir b{display:block;font-size:.95rem}.ta-compartir small{display:block;font-size:.72rem;opacity:.85}
.ta-canales{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:12px 0}
.ta-canal{display:flex;flex-direction:column;align-items:center;gap:5px;padding:10px 4px;border-radius:14px;border:1px solid ${C.bd};background:#fff;color:#334155!important;
  text-decoration:none!important;font-size:.72rem;font-weight:600;transition:transform .15s,border-color .15s,box-shadow .15s;cursor:pointer}
.ta-canal i{width:34px;height:34px;border-radius:11px;display:grid;place-items:center;color:#fff;font-size:1rem;background:var(--c)}
.ta-canal:hover{transform:translateY(-2px);border-color:var(--c);box-shadow:0 8px 18px rgba(15,23,42,.08)}
.ta-canal[aria-disabled="true"]{opacity:.45;pointer-events:none}
.ta-mas{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ta-mas button{display:flex;align-items:center;gap:8px;justify-content:center;border:1px solid ${C.bd};background:#fff;border-radius:12px;padding:8px 6px;font-size:.76rem;font-weight:600;color:#334155;cursor:pointer}
.ta-mas button:hover{background:#f1f5f9}
.ta-mas button.is-ok{border-color:#34d399;background:#ecfdf5;color:#047857}
.ta-vista{margin-top:12px;font-size:.78rem}
.ta-vista summary{cursor:pointer;color:${C.mu};font-weight:600}
.ta-vista pre{white-space:pre-wrap;word-break:break-word;background:#fff;border:1px solid ${C.bd};border-radius:12px;padding:10px 12px;margin:8px 0 0;font-family:inherit;font-size:.78rem;color:#334155;max-height:200px;overflow:auto}
.ta-estado{min-height:1.2em;margin-top:8px;font-size:.76rem;color:#047857;font-weight:600}
.ta-estado.is-error{color:#b91c1c}
.ta-seg{display:flex;gap:6px;align-items:flex-start;margin-top:10px;font-size:.7rem;color:${C.mu}}
@keyframes taVelo{from{opacity:0}}
@keyframes taSube{from{opacity:0;transform:translateY(24px) scale(.97)}}
@keyframes taImprime{from{opacity:0;transform:translateY(-30px) rotateX(18deg);clip-path:inset(0 0 100% 0 round 22px)}to{clip-path:inset(0 0 0 0 round 22px)}}
@keyframes taBurbuja{0%{opacity:0;transform:translate(-50%,6px)}15%,80%{opacity:1;transform:translate(-50%,0)}100%{opacity:0}}
@media (max-width:860px){.ta-dialogo{grid-template-columns:minmax(0,1fr);width:min(480px,100%);padding:54px 18px 18px;gap:18px;border-radius:22px}.ta-velo{align-items:flex-start;padding:10px}}
@media (max-width:420px){.ta-datos,.ta-dest{grid-template-columns:1fr}.ta-hero h3{font-size:1.25rem}}
@media (prefers-reduced-motion:reduce){.ta-velo,.ta-dialogo,.ta-pase,.ta-burbuja{animation:none!important}.ta-pase{transition:none}}
body.dark-mode .ta-dialogo{background:#0f172a}
body.dark-mode .ta-envio h4{color:#e2e8f0}
body.dark-mode .ta-switch,body.dark-mode .ta-canal,body.dark-mode .ta-mas button,body.dark-mode .ta-dest input,body.dark-mode .ta-vista pre{background:#1e293b;border-color:#334155;color:#e2e8f0!important}
body.dark-mode .ta-perfo i{background:#0f172a}
`;
        document.head.appendChild(s);
    }

    /* ── Pase en pantalla ────────────────────────────────────────────── */
    function hash(s) {
        let h = 2166136261;
        for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
        return h >>> 0;
    }
    // Barras decorativas, siempre las mismas para el mismo usuario.
    function barras(usuario, n) {
        let h = hash(usuario || 'aifa');
        const out = [];
        for (let i = 0; i < n; i++) { h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; out.push(1 + (h % 4)); }
        return out;
    }

    function htmlPase(d) {
        const meta = [d.rol, modulosTxt(d), d.area].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('');
        const lista = Array.isArray(d.modulos) ? d.modulos : [];
        const mods = lista.length
            ? lista.slice(0, 6).map(m => `<span>${esc(m)}</span>`).join('') + (lista.length > 6 ? `<span>+${lista.length - 6}</span>` : '')
            : '';
        const p = pasos(d);
        return `<article class="ta-pase" id="ta-pase" aria-label="Pase de acceso de ${esc(d.nombre)}">
            <div class="ta-brillo"></div>
            <header class="ta-cab"><img src="${LOGO}" alt="Aeropuerto Internacional Felipe Ángeles">
                <div class="ta-cab-txt"><span>${d.motivo === 'restablecida' ? 'Nueva contraseña' : 'Pase de acceso'}</span><b>AIFA Operaciones</b></div></header>
            <div class="ta-franja"></div>
            <section class="ta-hero">
                <small>${d.motivo === 'restablecida' ? 'Tu acceso de nuevo' : 'Te damos la bienvenida'}</small>
                <h3 id="ta-titulo">${esc(d.nombre || d.usuario)}</h3>
                ${d.cargo ? `<div class="ta-cargo"><i class="fas fa-id-badge"></i>${esc(d.cargo)}</div>` : ''}
                ${meta ? `<div class="ta-meta">${meta}</div>` : ''}
                <i class="fas fa-plane ta-avion" aria-hidden="true"></i>
            </section>
            <div class="ta-perfo" aria-hidden="true"><i></i><i></i></div>
            <section class="ta-datos">
                <div class="ta-campo" data-ta="copiar-usuario" title="Toca para copiar">
                    <small>Usuario</small><code>${esc(d.usuario)}</code>
                    <span class="ta-acc"><button type="button" data-ta="copiar-usuario" aria-label="Copiar usuario"><i class="far fa-copy"></i></button></span></div>
                <div class="ta-campo" id="ta-campo-pass" data-ta="copiar-pass" title="Toca para copiar">
                    <small>Contraseña</small><code id="ta-pass"></code>
                    <span class="ta-acc"><button type="button" data-ta="ver" id="ta-ver" aria-label="Mostrar u ocultar la contraseña"><i class="fas fa-eye"></i></button><button type="button" data-ta="copiar-pass" aria-label="Copiar contraseña"><i class="far fa-copy"></i></button></span></div>
            </section>
            ${mods ? `<div class="ta-mods">${mods}</div>` : ''}
            <section class="ta-pie">
                <div class="ta-qr" id="ta-qr" title="Abre el inicio de sesión con su usuario"></div>
                <ol class="ta-pasos">
                    <li><span>Escanea el código o entra a <b>${esc(sitio())}</b></span></li>
                    <li><span>${esc(p[1])}</span></li>
                    <li><span>${esc(p[2])}</span></li>
                </ol>
            </section>
            <footer class="ta-codigo"><span class="ta-barras" aria-hidden="true">${barras(d.usuario, 34).map(w => `<i style="width:${w}px"></i>`).join('')}</span>
                <span>Emitido ${fechaCorta()}</span></footer>
        </article>`;
    }

    function pintarPass() {
        const code = $('ta-pass'), campo = $('ta-campo-pass'), ver = $('ta-ver');
        if (!code || !st) return;
        if (!st.conPass) {
            code.textContent = 'Te la mando aparte';
            campo.classList.add('is-apagado');
        } else {
            code.textContent = st.ver ? st.d.password : '•'.repeat(Math.min(12, st.d.password.length || 8));
            campo.classList.remove('is-apagado');
        }
        code.setAttribute('aria-label', st.ver && st.conPass ? 'Contraseña ' + st.d.password : 'Contraseña oculta');
        if (ver) ver.innerHTML = `<i class="fas fa-eye${st.ver ? '-slash' : ''}"></i>`;
    }

    function pintarQR() {
        const box = $('ta-qr');
        if (!box || !st) return;
        box.innerHTML = '';
        if (typeof window.QRCode !== 'function') { box.innerHTML = '<span class="ta-qr-no">Entra con el enlace</span>'; return; }
        try {
            new window.QRCode(box, { text: urlEntrada(st.d.usuario), width: 180, height: 180, colorDark: C.navy, colorLight: '#ffffff',
                correctLevel: window.QRCode.CorrectLevel ? window.QRCode.CorrectLevel.M : 0 });
            box.removeAttribute('title');
            box.setAttribute('title', 'Abre el inicio de sesión con su usuario');
        } catch (_) { box.innerHTML = '<span class="ta-qr-no">Entra con el enlace</span>'; }
    }

    /* ── Panel de envío ──────────────────────────────────────────────── */
    const CANALES = [
        ['whatsapp', 'WhatsApp', 'fab fa-whatsapp', '#25d366'],
        ['correo', 'Correo', 'fas fa-envelope', '#ea580c'],
        ['outlook', 'Outlook', 'fas fa-envelope-open-text', '#0a64d6'],
        ['teams', 'Teams', 'fas fa-users', '#5b5fc7'],
        ['telegram', 'Telegram', 'fab fa-telegram', '#229ed9'],
        ['sms', 'SMS', 'fas fa-comment-sms', '#16a34a'],
    ];

    function htmlEnvio(d) {
        const puede = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
        return `<div class="ta-envio">
            <h4>Envíale su pase</h4>
            <p>${esc(primerNombre(d.nombre) || d.usuario)} entra con estos datos. Elige cómo mandárselos.</p>
            <label class="ta-switch"><input type="checkbox" id="ta-con-pass" checked> Incluir la contraseña en el mensaje</label>
            <div class="ta-aviso" id="ta-aviso-pass" hidden><i class="fas fa-shield-halved"></i><span>Mándale la contraseña por otro medio.</span>
                <button type="button" data-ta="copiar-pass">Copiar contraseña</button></div>
            <div class="ta-dest">
                <div><label for="ta-tel">Celular</label><input id="ta-tel" type="tel" inputmode="tel" autocomplete="off" placeholder="Opcional · 10 dígitos"></div>
                <div><label for="ta-correo">Correo</label><input id="ta-correo" type="email" autocomplete="off" placeholder="Opcional" value="${esc(d.correo || '')}"></div>
            </div>
            ${puede ? `<button type="button" class="ta-compartir" data-ta="compartir" id="ta-btn-compartir"><i class="fas fa-share-nodes"></i>
                <span><b>Compartir pase…</b><small>Imagen y mensaje a WhatsApp, Teams, correo y más</small></span></button>` : ''}
            <div class="ta-canales">${CANALES.map(([k, t, ic, c]) =>
                `<a class="ta-canal" id="ta-c-${k}" data-canal="${k}" style="--c:${c}" href="#" ${k === 'correo' || k === 'sms' ? '' : 'target="_blank" rel="noopener"'}><i class="${ic}"></i>${t}</a>`).join('')}</div>
            <div class="ta-mas">
                <button type="button" data-ta="copiar-msg"><i class="far fa-copy"></i>Copiar mensaje</button>
                <button type="button" data-ta="copiar-img"><i class="far fa-image"></i>Copiar imagen</button>
                <button type="button" data-ta="descargar"><i class="fas fa-download"></i>Descargar imagen</button>
                <button type="button" data-ta="imprimir"><i class="fas fa-print"></i>Imprimir</button>
            </div>
            <details class="ta-vista"><summary>Ver el mensaje que se envía</summary><pre id="ta-msg"></pre></details>
            <div class="ta-estado" id="ta-estado" role="status" aria-live="polite"></div>
            <div class="ta-seg"><i class="fas fa-lock"></i><span>Mándalo directo a la persona, no a grupos.${d.forzarCambio !== false ? ' La contraseña es temporal: al entrar crea la suya.' : ''}</span></div>
        </div>`;
    }

    function actualizarEnvio() {
        if (!st) return;
        const tel = $('ta-tel') ? $('ta-tel').value : '';
        const correo = $('ta-correo') ? $('ta-correo').value : '';
        const e = enlaces(st.d, st.conPass, tel, correo);
        CANALES.forEach(([k]) => {
            const a = $('ta-c-' + k);
            if (!a) return;
            if (e[k]) { a.href = e[k]; a.removeAttribute('aria-disabled'); a.removeAttribute('title'); }
            else { a.href = '#'; a.setAttribute('aria-disabled', 'true'); a.title = 'Escribe su correo para abrir el chat de Teams'; }
        });
        const pre = $('ta-msg');
        if (pre) pre.textContent = mensaje(st.d, st.conPass, 'plano');
        const aviso = $('ta-aviso-pass');
        if (aviso) aviso.hidden = st.conPass;
        pintarPass();
    }

    function estado(t, error) {
        const el = $('ta-estado');
        if (!el) return;
        el.textContent = t || '';
        el.classList.toggle('is-error', !!error);
        clearTimeout(st && st.temporizador);
        if (st && t) st.temporizador = setTimeout(() => { if ($('ta-estado')) $('ta-estado').textContent = ''; }, 3500);
    }
    function burbuja(t) {
        const pase = $('ta-pase');
        if (!pase) return;
        const b = document.createElement('div');
        b.className = 'ta-burbuja';
        b.textContent = t;
        pase.appendChild(b);
        setTimeout(() => b.remove(), 1700);
    }
    async function copiar(texto) {
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(texto); return true; }
        } catch (_) { /* cae al respaldo */ }
        try {
            const ta = document.createElement('textarea');
            ta.value = texto; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
            document.body.appendChild(ta); ta.select();
            const ok = document.execCommand && document.execCommand('copy');
            ta.remove();
            return !!ok;
        } catch (_) { return false; }
    }
    function marcar(btn, cls) {
        if (!btn) return;
        btn.classList.add(cls || 'is-ok');
        setTimeout(() => btn.classList.remove(cls || 'is-ok'), 1400);
    }

    /* ── Imagen (canvas) ─────────────────────────────────────────────── */
    function cargarImg(src) {
        return new Promise(res => {
            const im = new Image();
            im.onload = () => res(im);
            im.onerror = () => res(null);
            im.src = src;
        });
    }
    function qrCanvas(texto, tam) {
        if (typeof window.QRCode !== 'function') return null;
        try {
            const div = document.createElement('div');
            new window.QRCode(div, { text: texto, width: tam, height: tam, colorDark: C.navy, colorLight: '#ffffff',
                correctLevel: window.QRCode.CorrectLevel ? window.QRCode.CorrectLevel.M : 0 });
            return div.querySelector('canvas');
        } catch (_) { return null; }
    }
    function redondo(x, cx, y, w, h, r) {
        x.beginPath();
        x.moveTo(cx + r, y); x.arcTo(cx + w, y, cx + w, y + h, r); x.arcTo(cx + w, y + h, cx, y + h, r);
        x.arcTo(cx, y + h, cx, y, r); x.arcTo(cx, y, cx + w, y, r); x.closePath();
    }
    const F = (peso, px, mono) => `${peso} ${px}px ${mono ? '"Roboto Mono", Consolas, "Courier New", monospace' : 'Roboto, "Segoe UI", system-ui, -apple-system, sans-serif'}`;
    function ajustar(x, texto, max, peso, px, min, mono) {
        let t = px;
        x.font = F(peso, t, mono);
        while (t > min && x.measureText(texto).width > max) { t -= 2; x.font = F(peso, t, mono); }
        if (x.measureText(texto).width > max) {
            let s = texto;
            while (s.length > 1 && x.measureText(s + '…').width > max) s = s.slice(0, -1);
            return s + '…';
        }
        return texto;
    }
    function espaciado(x, texto, X, Y, sep, alinear) {
        const chars = [...texto];
        const ancho = chars.reduce((a, c) => a + x.measureText(c).width + sep, -sep);
        let cx = alinear === 'right' ? X - ancho : X;
        const prev = x.textAlign;
        x.textAlign = 'left';
        chars.forEach(c => { x.fillText(c, cx, Y); cx += x.measureText(c).width + sep; });
        x.textAlign = prev;
    }
    function envolver(x, texto, max) {
        const pal = [], lineas = [];
        texto.split(/\s+/).forEach(p => {
            while (p.length > 1 && x.measureText(p).width > max) {
                let n = p.length - 1;
                while (n > 1 && x.measureText(p.slice(0, n)).width > max) n--;
                pal.push(p.slice(0, n)); p = p.slice(n);
            }
            pal.push(p);
        });
        let l = '';
        pal.forEach(p => {
            const prueba = l ? l + ' ' + p : p;
            if (x.measureText(prueba).width > max && l) { lineas.push(l); l = p; } else l = prueba;
        });
        if (l) lineas.push(l);
        return lineas;
    }

    async function dibujar(d, conPass) {
        const extra = d.cargo ? 52 : 0;     // renglón del cargo bajo el nombre
        const W = 1080, H = 1440 + extra;
        const cv = document.createElement('canvas');
        cv.width = W; cv.height = H;
        const x = cv.getContext && cv.getContext('2d');
        if (!x) return null;
        const logo = await cargarImg(LOGO);
        const X0 = 60, Y0 = 60, CW = 960, CH = 1320 + extra, R = 44;

        // Fondo
        const fondo = x.createLinearGradient(0, 0, W, H);
        fondo.addColorStop(0, '#e8eef7'); fondo.addColorStop(1, '#d6e2f0');
        x.fillStyle = fondo; x.fillRect(0, 0, W, H);

        // Tarjeta con sombra
        x.save();
        x.shadowColor = 'rgba(11,42,74,.25)'; x.shadowBlur = 50; x.shadowOffsetY = 18;
        redondo(x, X0, Y0, CW, CH, R); x.fillStyle = '#fff'; x.fill();
        x.restore();
        x.save();
        redondo(x, X0, Y0, CW, CH, R); x.clip();

        // Encabezado
        if (logo) { const lh = 104, lw = lh * (logo.width / logo.height || 1.77); x.drawImage(logo, X0 + 40, Y0 + 34, lw, lh); }
        x.textAlign = 'right'; x.textBaseline = 'alphabetic';
        x.fillStyle = C.mu; x.font = F(700, 22);
        espaciado(x, (d.motivo === 'restablecida' ? 'NUEVA CONTRASEÑA' : 'PASE DE ACCESO'), X0 + CW - 40, Y0 + 82, 4, 'right');
        x.fillStyle = C.navy; x.font = F(800, 40);
        x.fillText('AIFA Operaciones', X0 + CW - 40, Y0 + 130);

        // Franja tricolor
        const yF = Y0 + 170;
        [[C.verde, 0], [C.oro, 1], [C.rojo, 2]].forEach(([c, i]) => { x.fillStyle = c; x.fillRect(X0 + i * CW / 3, yF, CW / 3 + 1, 12); });

        // Banda azul
        const yB = yF + 12, hB = 330 + extra;
        const g = x.createLinearGradient(X0, yB, X0 + CW, yB + hB);
        g.addColorStop(0, C.navy); g.addColorStop(1, C.navy2);
        x.fillStyle = g; x.fillRect(X0, yB, CW, hB);
        x.strokeStyle = 'rgba(255,255,255,.09)'; x.lineWidth = 4;
        [[300, -40], [210, 10], [130, 50]].forEach(([r, dy]) => { x.beginPath(); x.arc(X0 + CW - 60, yB + dy, r, 0, Math.PI * 2); x.stroke(); });
        x.textAlign = 'left';
        x.fillStyle = '#9cc3e6'; x.font = F(700, 24);
        espaciado(x, d.motivo === 'restablecida' ? 'TU ACCESO DE NUEVO' : 'TE DAMOS LA BIENVENIDA', X0 + 48, yB + 72, 5);
        x.fillStyle = '#fff';
        const nombre = d.nombre || d.usuario;
        x.font = F(800, 68);
        let lineasN = [nombre];
        if (x.measureText(nombre).width > CW - 120) {
            x.font = F(800, 56);
            lineasN = envolver(x, nombre, CW - 120).slice(0, 2);
        }
        const tamN = lineasN.length > 1 ? 56 : 68;
        lineasN.forEach((l, i) => { const t = ajustar(x, l, CW - 120, 800, tamN, 40); x.fillText(t, X0 + 48, yB + 150 + i * (tamN + 8)); });
        if (d.cargo) {
            const yC = yB + 150 + (lineasN.length - 1) * (tamN + 8) + 46;
            x.fillStyle = C.oro; x.beginPath(); x.arc(X0 + 56, yC - 9, 7, 0, Math.PI * 2); x.fill();
            x.fillStyle = '#dbeafe';
            x.fillText(ajustar(x, d.cargo, CW - 140, 600, 30, 22), X0 + 74, yC);
        }
        // Etiquetas
        let cx = X0 + 48;
        const yE = yB + hB - 78;
        x.font = F(600, 24);
        [d.rol, modulosTxt(d), d.area].filter(Boolean).forEach(t => {
            const txt = ajustar(x, t, 360, 600, 24, 18);
            const w = x.measureText(txt).width + 36;
            if (cx + w > X0 + CW - 40) return;
            redondo(x, cx, yE, w, 46, 23); x.fillStyle = 'rgba(255,255,255,.14)'; x.fill();
            x.strokeStyle = 'rgba(255,255,255,.22)'; x.lineWidth = 2; x.stroke();
            x.fillStyle = '#fff'; x.fillText(txt, cx + 18, yE + 32);
            cx += w + 12;
        });

        // Perforación
        const yP = yB + hB + 30;
        x.restore();
        [X0, X0 + CW].forEach(px => {
            x.beginPath(); x.arc(px, yP, 26, px === X0 ? -Math.PI / 2 : Math.PI / 2, px === X0 ? Math.PI / 2 : Math.PI * 1.5);
            x.fillStyle = fondo; x.fill();
            x.strokeStyle = 'rgba(11,42,74,.08)'; x.lineWidth = 2; x.stroke();
        });
        x.save();
        redondo(x, X0, Y0, CW, CH, R); x.clip();
        x.strokeStyle = C.bd; x.lineWidth = 3; x.setLineDash([14, 12]);
        x.beginPath(); x.moveTo(X0 + 44, yP); x.lineTo(X0 + CW - 44, yP); x.stroke(); x.setLineDash([]);

        // Datos
        const yD = yP + 40, wD = (CW - 48 * 2 - 24) / 2, hD = 150;
        const campo = (cxD, etiqueta, valor, apagado) => {
            redondo(x, cxD, yD, wD, hD, 26); x.fillStyle = '#f8fafc'; x.fill();
            x.strokeStyle = C.bd; x.lineWidth = 2; x.stroke();
            x.fillStyle = C.mu; x.font = F(700, 20);
            espaciado(x, etiqueta, cxD + 26, yD + 46, 3);
            if (apagado) {
                x.fillStyle = C.mu; x.font = 'italic ' + F(600, 30);
                x.fillText(valor, cxD + 26, yD + 108);
            } else {
                x.fillStyle = C.navy;
                const t = ajustar(x, valor, wD - 52, 700, 44, 26, true);
                x.fillText(t, cxD + 26, yD + 110);
            }
        };
        campo(X0 + 48, 'USUARIO', d.usuario, false);
        campo(X0 + 48 + wD + 24, 'CONTRASEÑA TEMPORAL', conPass ? d.password : 'Te la mando aparte', !conPass);

        // Módulos
        let yM = yD + hD + 34;
        const lista = Array.isArray(d.modulos) ? d.modulos : [];
        if (lista.length) {
            x.font = F(600, 22);
            let mx = X0 + 48, filas = 0;
            const items = lista.slice(0, 8).concat(lista.length > 8 ? ['+' + (lista.length - 8)] : []);
            for (const m of items) {
                const t = ajustar(x, m, 380, 600, 22, 18);
                const w = x.measureText(t).width + 30;
                if (mx + w > X0 + CW - 48) { filas++; mx = X0 + 48; if (filas > 1) break; }
                redondo(x, mx, yM + filas * 50, w, 40, 20); x.fillStyle = '#eef2ff'; x.fill();
                x.fillStyle = '#3730a3'; x.fillText(t, mx + 15, yM + filas * 50 + 28);
                mx += w + 10;
            }
            yM += (filas + 1) * 50 + 10;
        }

        // QR y pasos
        const yQ = Math.max(yM + 10, yD + hD + 60);
        const tq = 250;
        redondo(x, X0 + 48, yQ, tq + 30, tq + 30, 28); x.fillStyle = '#fff'; x.fill();
        x.strokeStyle = C.bd; x.lineWidth = 2; x.stroke();
        const qr = qrCanvas(urlEntrada(d.usuario), 500);
        if (qr) { x.imageSmoothingEnabled = false; x.drawImage(qr, X0 + 63, yQ + 15, tq, tq); x.imageSmoothingEnabled = true; }
        else { x.fillStyle = C.mu; x.font = F(600, 22); x.textAlign = 'center'; x.fillText('Entra con el enlace', X0 + 48 + (tq + 30) / 2, yQ + (tq + 30) / 2); x.textAlign = 'left'; }
        const px0 = X0 + 48 + tq + 30 + 40, maxP = X0 + CW - 48 - px0;
        let py = yQ + 30;
        pasos(d).forEach((txt, i) => {
            x.beginPath(); x.arc(px0 + 20, py + 18, 20, 0, Math.PI * 2); x.fillStyle = C.navy; x.fill();
            x.fillStyle = '#fff'; x.font = F(800, 22); x.textAlign = 'center'; x.fillText(String(i + 1), px0 + 20, py + 26); x.textAlign = 'left';
            // El primer paso lleva la dirección en negritas, en su propio renglón.
            const partes = i === 0 ? [['Escanea el código o entra a', false], [sitio(), true]] : [[txt, false]];
            const lineas = [];
            partes.forEach(([t, neg]) => {
                x.font = F(neg ? 700 : 500, 28);
                envolver(x, t, maxP - 56).forEach(l => lineas.push([l, neg]));
            });
            lineas.splice(4);
            lineas.forEach(([l, neg], j) => {
                x.font = F(neg ? 700 : 500, 28); x.fillStyle = neg ? C.navy : '#334155';
                x.fillText(l, px0 + 56, py + 28 + j * 36);
            });
            py += Math.max(1, lineas.length) * 36 + 26;
        });

        // Pie: barras y fecha
        const yPie = Y0 + CH - 100;
        x.strokeStyle = '#f1f5f9'; x.lineWidth = 2;
        x.beginPath(); x.moveTo(X0, yPie - 22); x.lineTo(X0 + CW, yPie - 22); x.stroke();
        let bx = X0 + 48;
        x.fillStyle = C.navy;
        barras(d.usuario, 46).forEach(w => { x.fillRect(bx, yPie, w * 2.5, 60); bx += w * 2.5 + 5; });
        x.fillStyle = C.mu; x.font = F(700, 20); x.textAlign = 'right';
        espaciado(x, 'EMITIDO ' + fechaCorta(), X0 + CW - 48, yPie + 40, 3, 'right');
        x.restore();

        return new Promise(res => {
            try { cv.toBlob(b => res(b), 'image/png'); } catch (_) { res(null); }
        });
    }

    function preparar() {
        if (!st) return Promise.resolve(null);
        const clave = st.conPass ? 'con' : 'sin';
        if (!st.png[clave]) st.png[clave] = dibujar(st.d, st.conPass).catch(() => null);
        return st.png[clave];
    }
    function nombreArchivo() {
        return 'pase-acceso-' + String(st.d.usuario || 'aifa').replace(/[^\w.-]+/g, '-') + '.png';
    }

    /* ── Acciones ────────────────────────────────────────────────────── */
    async function accion(que, el) {
        if (!st) return;
        const d = st.d;
        if (que === 'cerrar') return cerrar();
        if (que === 'ver') { st.ver = !st.ver; pintarPass(); return; }
        if (que === 'copiar-usuario') {
            const ok = await copiar(d.usuario);
            marcar(el.closest('.ta-campo') || el); burbuja(ok ? 'Usuario copiado' : 'No se pudo copiar');
            return;
        }
        if (que === 'copiar-pass') {
            const ok = await copiar(d.password);
            marcar(el.closest('.ta-campo') || el); burbuja(ok ? 'Contraseña copiada' : 'No se pudo copiar');
            if (!el.closest('.ta-pase')) estado(ok ? 'Contraseña copiada. Pégala en otro chat o dísela en persona.' : 'No se pudo copiar.', !ok);
            return;
        }
        if (que === 'copiar-msg') {
            const ok = await copiar(mensaje(d, st.conPass, 'chat'));
            marcar(el); estado(ok ? 'Mensaje copiado: pégalo donde quieras.' : 'No se pudo copiar; ábrelo en “Ver el mensaje”.', !ok);
            return;
        }
        if (que === 'copiar-img') {
            try {
                if (!window.ClipboardItem || !navigator.clipboard || !navigator.clipboard.write) throw new Error('sin soporte');
                await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': preparar().then(b => { if (!b) throw new Error('sin imagen'); return b; }) })]);
                marcar(el); estado('Imagen copiada: pégala en WhatsApp, Teams o el correo (Ctrl+V).');
            } catch (_) {
                estado('Este navegador no deja copiar imágenes. Usa “Descargar imagen”.', true);
            }
            return;
        }
        if (que === 'descargar') {
            const b = await preparar();
            if (!b) { estado('No se pudo generar la imagen.', true); return; }
            const url = URL.createObjectURL(b);
            const a = document.createElement('a');
            a.href = url; a.download = nombreArchivo();
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
            marcar(el); estado('Imagen descargada.');
            return;
        }
        if (que === 'imprimir') {
            const w = window.open('', '_blank');
            if (!w) { estado('Permite las ventanas emergentes para imprimir.', true); return; }
            w.document.write('<!doctype html><title>Pase de acceso</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;font-family:sans-serif;color:#64748b">Preparando…</body>');
            const b = await preparar();
            if (!b) { w.close(); estado('No se pudo generar la imagen.', true); return; }
            const fr = new FileReader();
            fr.onload = () => {
                w.document.open();
                w.document.write(`<!doctype html><html><head><title>Pase de acceso · ${esc(d.usuario)}</title>
                    <style>@page{margin:12mm}body{margin:0;display:grid;place-items:center;min-height:100vh}img{width:100%;max-width:120mm;height:auto}</style></head>
                    <body><img src="${fr.result}" alt="Pase de acceso" onload="setTimeout(function(){window.print()},150)"></body></html>`);
                w.document.close();
            };
            fr.readAsDataURL(b);
            return;
        }
        if (que === 'compartir') {
            const texto = mensaje(d, st.conPass, 'chat');
            const b = await preparar();
            const datos = { title: asunto(d), text: texto };
            try {
                if (b && typeof File === 'function') {
                    const f = new File([b], nombreArchivo(), { type: 'image/png' });
                    if (!navigator.canShare || navigator.canShare({ files: [f] })) datos.files = [f];
                }
                await navigator.share(datos);
                estado('¡Listo! Pase compartido.');
            } catch (e) {
                if (e && e.name === 'AbortError') return;
                try { delete datos.files; await navigator.share(datos); estado('Mensaje compartido.'); }
                catch (e2) { if (!e2 || e2.name !== 'AbortError') estado('No se pudo compartir; usa un botón de abajo.', true); }
            }
        }
    }

    function alClic(e) {
        if (!st) return;
        if (e.target === $('ta-velo')) { cerrar(); return; }
        const canal = e.target.closest('[data-canal]');
        if (canal) {
            if (canal.getAttribute('aria-disabled') === 'true') { e.preventDefault(); return; }
            actualizarEnvio();
            const n = canal.dataset.canal;
            estado(n === 'whatsapp' && !telefono($('ta-tel') && $('ta-tel').value)
                ? 'Se abrió WhatsApp: elige el contacto y envía.' : 'Se abrió ' + canal.textContent.trim() + ' con el mensaje listo.');
            return;     // el enlace sigue su curso
        }
        const b = e.target.closest('[data-ta]');
        if (!b) return;
        e.preventDefault();
        e.stopPropagation();
        accion(b.dataset.ta, b);
    }
    function alTecla(e) {
        if (!st) return;
        if (e.key === 'Escape') { cerrar(); return; }
        if (e.key === 'Tab') {      // el foco no sale del diálogo
            const f = [...$('ta-velo').querySelectorAll('button,a[href],input,summary')].filter(n => !n.hidden && n.offsetParent !== null);
            if (!f.length) return;
            const i = f.indexOf(document.activeElement);
            if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
            else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }
    }
    function inclinar(e) {
        const pase = $('ta-pase');
        if (!pase || e.pointerType === 'touch') return;
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const r = pase.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
        pase.style.transform = `rotateY(${(px - 0.5) * 10}deg) rotateX(${(0.5 - py) * 8}deg)`;
        pase.style.setProperty('--mx', (px * 100) + '%');
        pase.style.setProperty('--my', (py * 100) + '%');
    }
    function enderezar() {
        const pase = $('ta-pase');
        if (pase) pase.style.transform = '';
    }

    function abrir(datos) {
        if (!datos || !datos.usuario) return null;
        cerrar(true);
        estilos();
        const d = Object.assign({ nombre: '', password: '', rol: '', modulos: [], area: '', correo: '', forzarCambio: true, motivo: 'alta' }, datos);
        st = { d, conPass: !!d.password, ver: false, png: {}, previo: document.activeElement, temporizador: null };
        const velo = document.createElement('div');
        velo.className = 'ta-velo';
        velo.id = 'ta-velo';
        velo.setAttribute('role', 'dialog');
        velo.setAttribute('aria-modal', 'true');
        velo.setAttribute('aria-labelledby', 'ta-titulo');
        velo.innerHTML = `<div class="ta-dialogo">
            <button type="button" class="ta-cerrar" data-ta="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button>
            <div><div class="ta-escena" id="ta-escena">${htmlPase(d)}</div>
                <p class="ta-tip"><i class="far fa-hand-pointer me-1"></i>Toca el usuario o la contraseña para copiarlos</p></div>
            ${htmlEnvio(d)}
        </div>`;
        document.body.appendChild(velo);
        if (!d.password) { const sw = $('ta-con-pass'); if (sw) { sw.checked = false; sw.disabled = true; } }
        velo.addEventListener('click', alClic);
        velo.addEventListener('keydown', alTecla);
        $('ta-escena').addEventListener('pointermove', inclinar);
        $('ta-escena').addEventListener('pointerleave', enderezar);
        $('ta-con-pass').addEventListener('change', e => { st.conPass = e.target.checked && !!d.password; actualizarEnvio(); preparar(); });
        ['ta-tel', 'ta-correo'].forEach(id => $(id).addEventListener('input', actualizarEnvio));
        pintarQR();
        actualizarEnvio();
        preparar();     // la imagen queda lista antes de pulsar Compartir
        const foco = $('ta-btn-compartir') || $('ta-c-whatsapp');
        if (foco) setTimeout(() => { try { foco.focus({ preventScroll: true }); } catch (_) { foco.focus(); } }, 60);
        return velo;
    }

    function cerrar(silencio) {
        const v = $('ta-velo');
        if (v) v.remove();
        if (st) {
            clearTimeout(st.temporizador);
            const previo = st.previo;
            st = null;
            if (!silencio && previo && typeof previo.focus === 'function' && document.contains(previo)) { try { previo.focus(); } catch (_) { /* nada */ } }
        }
    }

    /* ── Llegada desde el enlace o el QR: usuario ya escrito ─────────── */
    function rellenarDesdeEnlace() {
        let u = '';
        try { u = new URLSearchParams(window.location.search).get('usuario') || ''; } catch (_) { return; }
        u = u.trim().slice(0, 120);
        if (!u) return;
        const campo = $('username');
        if (campo && !campo.value) {
            campo.value = u;
            campo.dispatchEvent(new Event('input', { bubbles: true }));
            // El navegador pudo haber puesto una contraseña vieja guardada para
            // ese usuario: con la temporal nueva fallaría. Se deja vacío.
            const pass = $('password');
            if (pass) {
                pass.value = '';
                setTimeout(() => { try { if (pass.value && campo.value === u) pass.value = ''; pass.focus(); } catch (_) { /* nada */ } }, 120);
            }
        }
        try {
            const url = new URL(window.location.href);
            url.searchParams.delete('usuario');
            window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
        } catch (_) { /* nada */ }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', rellenarDesdeEnlace);
    else rellenarDesdeEnlace();

    window.TarjetaAcceso = { abrir, cerrar, mensaje, enlaces, urlEntrada, telefono, dibujar, _rellenar: rellenarDesdeEnlace };
})();
