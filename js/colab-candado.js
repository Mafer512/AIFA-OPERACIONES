/* ═══════════════════════════════════════════════════════════════════════════
   COLABORADORES · Confirmar la contraseña al entrar
   ---------------------------------------------------------------------------
   Al abrir el módulo se cubre con un candado y se pide la contraseña de la
   propia cuenta. Queda abierto mientras se use; tras 15 minutos sin
   actividad en el módulo se vuelve a pedir. Quien el administrador marcó
   como «entra sin confirmar» pasa directo.

   La contraseña se revisa en la base (colab_verificar_contrasena) sin abrir
   otra sesión, y cada entrada queda en el historial (colab_accesos). Si aún
   no se corre db/colaboradores_seguridad.sql, se revisa iniciando sesión
   otra vez con la misma cuenta.

   Los datos los protege la base (sólo los lee quien tiene Colaboradores);
   este candado es para que nadie más use una sesión abierta.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root) {
    'use strict';
    if (!root || !root.document) return;
    const doc = root.document;

    const MIN_INACTIVIDAD = 15;
    const LLAVE = 'colab_candado';
    const SECCION = 'colaboradores-section';

    const estado = { revisando: false, intentosLocales: 0, esperaHasta: 0, ultimaActividad: 0 };

    const sb = () => root.supabaseClient || null;
    const ahora = () => Date.now();
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const dispositivo = () => {
        const ua = (root.navigator && root.navigator.userAgent) || '';
        const so = /Windows/i.test(ua) ? 'Windows' : /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iOS' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : '';
        const nav = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
        return [nav, so].filter(Boolean).join(' · ') || ua.slice(0, 60);
    };
    const faltaSql = e => e && (e.code === 'PGRST202' || e.code === '42883' || e.code === '42P01' || e.code === 'PGRST205'
        || /could not find the function|does not exist|schema cache/i.test(e.message || ''));

    async function usuarioActual() {
        const c = sb();
        if (!c || !c.auth) return null;
        try {
            const { data } = await c.auth.getUser();
            return (data && data.user) || null;
        } catch (_) { return null; }
    }

    /* ── Estado abierto/cerrado (por pestaña del navegador) ── */
    function leerLlave() {
        try { return JSON.parse(root.sessionStorage.getItem(LLAVE) || 'null'); } catch (_) { return null; }
    }
    function guardarLlave(v) {
        try { v ? root.sessionStorage.setItem(LLAVE, JSON.stringify(v)) : root.sessionStorage.removeItem(LLAVE); } catch (_) {}
    }
    function abiertoPara(uid) {
        const k = leerLlave();
        return !!(k && uid && k.uid === uid && k.hasta > ahora());
    }
    function extender() {
        const k = leerLlave();
        if (!k) return;
        k.hasta = ahora() + MIN_INACTIVIDAD * 60000;
        guardarLlave(k);
    }

    const CSS = `
#colaboradores-section.colab-bloqueado{position:relative;min-height:560px}
#colaboradores-section.colab-bloqueado>:not(.colab-candado){visibility:hidden!important}
.colab-candado{position:absolute;inset:0;z-index:20;display:flex;justify-content:center;align-items:flex-start;padding:72px 16px 24px;
  background:radial-gradient(1200px 500px at 50% 0,rgba(37,99,235,.10),transparent 70%),#f1f5f9}
.colab-candado-card{width:100%;max-width:430px;background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:28px 28px 22px;
  box-shadow:0 24px 48px -20px rgba(15,23,42,.25);text-align:center;color:#0f172a;animation:colab-cand-in .18s ease-out}
@keyframes colab-cand-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.colab-candado-ico{width:60px;height:60px;margin:0 auto 12px;border-radius:18px;display:grid;place-items:center;font-size:1.5rem;color:#fff;
  background:linear-gradient(135deg,#2563eb,#4f46e5);box-shadow:0 10px 22px -8px rgba(37,99,235,.55)}
.colab-candado-card h3{font-size:1.3rem;font-weight:800;margin:0 0 6px}
.colab-candado-sub{font-size:.88rem;color:#64748b;margin:0 0 16px;line-height:1.45}
.colab-candado-cargando{padding:8px 0 4px;color:#64748b}
.colab-candado-yo{display:flex;align-items:center;gap:11px;text-align:left;padding:10px 12px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;margin-bottom:14px}
.colab-candado-yo>span{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:#dbeafe;color:#1d4ed8;font-weight:800;flex:0 0 auto}
.colab-candado-yo b{display:block;font-size:.9rem}.colab-candado-yo small{font-size:.76rem;color:#64748b}
.colab-candado-aviso{display:flex;gap:9px;align-items:flex-start;text-align:left;font-size:.83rem;padding:9px 12px;border-radius:11px;margin-bottom:12px;line-height:1.4}
.colab-candado-aviso>i{margin-top:2px}
.colab-candado-aviso.is-err{background:#fef2f2;border:1px solid #fecaca;color:#991b1b}
.colab-candado-aviso.is-info{background:#eff6ff;border:1px solid #bfdbfe;color:#1e3a8a}
#colab-candado-form{text-align:left}
#colab-candado-form label{font-size:.78rem;font-weight:700;color:#64748b;margin-bottom:5px;display:block}
.colab-candado-campo{position:relative}
.colab-candado-campo .form-control{height:46px;border-radius:12px;padding-right:46px;font-size:1rem}
.colab-candado-ojo{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:36px;height:36px;border:0;background:none;color:#64748b;border-radius:9px}
.colab-candado-ojo:hover{background:#f1f5f9}
.colab-candado-btn{width:100%;height:46px;margin-top:12px;border:0;border-radius:12px;background:#2563eb;color:#fff;font-weight:800;font-size:.95rem;
  display:inline-flex;align-items:center;justify-content:center;gap:8px;transition:filter .12s}
.colab-candado-btn:hover{filter:brightness(1.07)}.colab-candado-btn[disabled]{opacity:.6;cursor:not-allowed}
.colab-candado-nota{display:flex;gap:8px;text-align:left;font-size:.75rem;color:#64748b;margin:14px 0 0;line-height:1.45}
.colab-candado-nota>i{margin-top:2px}
body.dark-mode .colab-candado{background:radial-gradient(1200px 500px at 50% 0,rgba(96,165,250,.12),transparent 70%),#0f172a}
body.dark-mode .colab-candado-card{background:#1e293b;border-color:#334155;color:#e2e8f0}
body.dark-mode .colab-candado-yo{background:#0f172a;border-color:#334155}
body.dark-mode .colab-candado-ojo:hover{background:#0f172a}
`;
    function estilos() {
        if (doc.getElementById('colab-candado-css')) return;
        const st = doc.createElement('style');
        st.id = 'colab-candado-css';
        st.textContent = CSS;
        (doc.head || doc.documentElement).appendChild(st);
    }

    /* ── Pantalla del candado ── */
    function seccion() { return doc.getElementById(SECCION); }
    function activa() { const s = seccion(); return !!(s && s.classList.contains('active')); }

    function cubrir(html) {
        const s = seccion();
        if (!s) return;
        estilos();
        s.classList.add('colab-bloqueado');
        let capa = s.querySelector(':scope > .colab-candado');
        if (!capa) {
            capa = doc.createElement('div');
            capa.className = 'colab-candado';
            capa.setAttribute('role', 'dialog');
            capa.setAttribute('aria-modal', 'true');
            capa.setAttribute('aria-labelledby', 'colab-candado-t');
            s.insertBefore(capa, s.firstChild);
        }
        capa.innerHTML = `<div class="colab-candado-card">${html}</div>`;
    }
    function descubrir() {
        const s = seccion();
        if (!s) return;
        s.classList.remove('colab-bloqueado');
        const capa = s.querySelector(':scope > .colab-candado');
        if (capa) capa.remove();
    }

    function pintarRevisando() {
        cubrir(`<div class="colab-candado-ico"><i class="fas fa-shield-halved"></i></div>
            <h3 id="colab-candado-t">Verificando acceso…</h3>
            <div class="colab-candado-cargando"><span class="spinner-border spinner-border-sm"></span></div>`);
    }

    function pintarFormulario(user, aviso) {
        const correo = String((user && user.email) || '');
        const entra = correo.endsWith('@aifa.operaciones') ? correo.split('@')[0] : correo;
        const nombre = (user && user.user_metadata && user.user_metadata.full_name) || entra;
        const espera = estado.esperaHasta > ahora();
        cubrir(`<div class="colab-candado-ico"><i class="fas fa-lock"></i></div>
            <h3 id="colab-candado-t">Confirma que eres tú</h3>
            <p class="colab-candado-sub">Colaboradores tiene datos personales del equipo. Escribe tu contraseña para entrar.</p>
            <div class="colab-candado-yo"><span>${esc((nombre || '?').trim().charAt(0).toUpperCase())}</span>
                <div><b>${esc(nombre)}</b><small>Entra como ${esc(entra)}</small></div></div>
            ${aviso ? `<div class="colab-candado-aviso is-${aviso.tipo}"><i class="fas fa-${aviso.tipo === 'info' ? 'clock' : 'circle-exclamation'}"></i><span>${aviso.html}</span></div>` : ''}
            <form id="colab-candado-form" autocomplete="off" onsubmit="event.preventDefault();colabCandadoEntrar()">
                <label for="colab-candado-pwd">Tu contraseña</label>
                <div class="colab-candado-campo">
                    <input type="password" id="colab-candado-pwd" class="form-control" autocomplete="current-password" ${espera ? 'disabled' : ''} required>
                    <button type="button" class="colab-candado-ojo" onclick="colabCandadoOjo()" aria-label="Mostrar u ocultar la contraseña"><i class="fas fa-eye" id="colab-candado-ojo-i"></i></button>
                </div>
                <button type="submit" class="colab-candado-btn" id="colab-candado-entrar" ${espera ? 'disabled' : ''}><i class="fas fa-unlock"></i>Entrar a Colaboradores</button>
            </form>
            <p class="colab-candado-nota"><i class="fas fa-circle-info"></i>Se vuelve a pedir tras ${MIN_INACTIVIDAD} minutos sin usar el módulo. ¿Olvidaste tu contraseña? Pide a un administrador que la restablezca.</p>`);
        const inp = doc.getElementById('colab-candado-pwd');
        if (inp && !espera) setTimeout(() => { try { inp.focus(); } catch (_) {} }, 30);
    }

    root.colabCandadoOjo = function () {
        const inp = doc.getElementById('colab-candado-pwd');
        const ico = doc.getElementById('colab-candado-ojo-i');
        if (!inp) return;
        inp.type = inp.type === 'password' ? 'text' : 'password';
        if (ico) ico.className = inp.type === 'password' ? 'fas fa-eye' : 'fas fa-eye-slash';
    };

    function abrir(uid) {
        guardarLlave({ uid, hasta: ahora() + MIN_INACTIVIDAD * 60000 });
        estado.intentosLocales = 0;
        descubrir();
        avisarAbierto();
    }
    // Quien espera para abrir algo del módulo (el radar, desde un aviso) escucha esto.
    function avisarAbierto() { try { root.dispatchEvent(new CustomEvent('colab:desbloqueado')); } catch (_) {} }

    /* ── Al entrar al módulo ── */
    async function revisar(motivo) {
        if (estado.revisando || !activa()) return;
        const user = await usuarioActual();
        if (!user) { pintarFormulario(null, { tipo: 'err', html: 'No hay sesión. Vuelve a iniciar sesión.' }); return; }
        if (abiertoPara(user.id)) { descubrir(); avisarAbierto(); return; }
        estado.revisando = true;
        pintarRevisando();
        try {
            let exento = false;
            const c = sb();
            if (c && typeof c.rpc === 'function') {
                const { data, error } = await c.rpc('colab_acceso_inicio', { p_dispositivo: dispositivo() });
                if (!error && data) exento = !!data.exento;
                else if (error && !faltaSql(error)) console.warn('[Colaboradores] candado:', error.message);
            }
            if (exento) { abrir(user.id); return; }
            pintarFormulario(user, motivo === 'inactividad'
                ? { tipo: 'info', html: `Se cerró tras ${MIN_INACTIVIDAD} minutos sin uso. Vuelve a confirmar tu contraseña.` } : null);
        } finally {
            estado.revisando = false;
        }
    }

    root.colabCandadoEntrar = async function () {
        const inp = doc.getElementById('colab-candado-pwd');
        const btn = doc.getElementById('colab-candado-entrar');
        const pwd = inp ? inp.value : '';
        if (!pwd) { if (inp) inp.focus(); return; }
        if (estado.esperaHasta > ahora()) return;
        const user = await usuarioActual();
        if (!user) return;
        if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>Verificando…'; }
        let res = null;
        try {
            const c = sb();
            const { data, error } = await c.rpc('colab_verificar_contrasena', { p_password: pwd, p_dispositivo: dispositivo() });
            if (error) {
                if (!faltaSql(error)) throw error;
                // Sin el SQL: revisar iniciando sesión con la misma cuenta.
                const { error: e2 } = await c.auth.signInWithPassword({ email: user.email, password: pwd });
                res = { ok: !e2, motivo: e2 ? 'contrasena' : null, local: true };
            } else {
                res = data || { ok: false };
            }
        } catch (e) {
            pintarFormulario(user, { tipo: 'err', html: 'No se pudo verificar: ' + esc(e.message || e) + '. Intenta de nuevo.' });
            return;
        }
        if (res.ok) { abrir(user.id); return; }
        if (res.motivo === 'bloqueado') {
            estado.esperaHasta = ahora() + (res.minutos || 10) * 60000;
            pintarFormulario(user, { tipo: 'err', html: `Demasiados intentos. Espera <b>${res.minutos || 10} minutos</b> o pide a un administrador que revise tu cuenta.` });
            setTimeout(() => { if (activa() && seccion()?.classList.contains('colab-bloqueado')) pintarFormulario(user); }, (res.minutos || 10) * 60000 + 500);
            return;
        }
        if (res.local && ++estado.intentosLocales >= 5) {
            estado.esperaHasta = ahora() + 60000;
            pintarFormulario(user, { tipo: 'err', html: 'Demasiados intentos. Espera un minuto.' });
            setTimeout(() => { if (activa()) pintarFormulario(user); }, 60500);
            return;
        }
        const quedan = typeof res.restantes === 'number' ? res.restantes : null;
        pintarFormulario(user, { tipo: 'err', html: 'Contraseña incorrecta.'
            + (quedan !== null && quedan <= 2 ? ` Te ${quedan === 1 ? 'queda 1 intento' : `quedan ${quedan} intentos`} antes de esperar 10 minutos.` : '') });
    };

    /* ── Inactividad: sólo cuenta lo que se hace dentro del módulo ── */
    function actividad(ev) {
        if (!activa() || seccion().classList.contains('colab-bloqueado')) return;
        const s = seccion();
        // Modales del módulo (ficha, editor) viven fuera de la sección.
        const enModulo = ev && ev.target && (s.contains(ev.target) || (ev.target.closest && ev.target.closest('.modal')));
        if (!enModulo) return;
        if (ahora() - estado.ultimaActividad < 15000) return;
        estado.ultimaActividad = ahora();
        extender();
    }
    ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input'].forEach(t => doc.addEventListener(t, actividad, { capture: true, passive: true }));

    async function vigilar() {
        if (!activa() || seccion().classList.contains('colab-bloqueado')) return;
        const k = leerLlave();
        if (k && k.hasta > ahora()) return;
        // Se venció: cerrar los modales del módulo y volver a pedir.
        doc.querySelectorAll('.modal.show').forEach(m => {
            try { root.bootstrap && root.bootstrap.Modal.getInstance(m)?.hide(); } catch (_) {}
        });
        guardarLlave(null);
        const c = sb();
        if (k && c && typeof c.rpc === 'function') {
            c.rpc('colab_registrar_inactividad', { p_dispositivo: dispositivo() }).then(() => {}, () => {});
        }
        revisar(k ? 'inactividad' : '');
    }
    setInterval(vigilar, 20000);

    /* ── Cuándo revisar: cada vez que la sección queda activa ── */
    function conectar() {
        const s = seccion();
        if (!s || s._colabCandado) return !!s;
        s._colabCandado = true;
        let antes = s.classList.contains('active');
        new MutationObserver(() => {
            const ya = s.classList.contains('active');
            if (ya && !antes) revisar('');
            antes = ya;
        }).observe(s, { attributes: true, attributeFilter: ['class'] });
        if (antes) revisar('');
        return true;
    }
    if (!conectar()) doc.addEventListener('DOMContentLoaded', conectar);

    root.ColabCandado = Object.freeze({ revisar, vigilar, cerrar: () => { guardarLlave(null); if (activa()) revisar(''); }, MIN_INACTIVIDAD });
})(typeof window !== 'undefined' ? window : null);
