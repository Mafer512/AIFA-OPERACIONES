(function (root) {
    'use strict';

    /* Orden de servicio Aerocares con dos tabletas a la vez.

       Una tableta "comparte" la boleta y recibe un código de 4 dígitos; la
       otra la ve en la lista de boletas compartidas (o escribe el código) y se
       une. Desde ese momento lo que se captura en una aparece en la otra.

       Va por Supabase Realtime (broadcast + presence), sin tablas nuevas:
         · canal "aerocares-boletas-abiertas": presence con las boletas
           compartidas (para la lista de "Unirme").
         · canal "aerocares-boleta-<código>": los cambios de esa boleta.
       Cada cambio lleva un reloj lógico (Lamport) para que, si las dos
       tabletas tocan el mismo campo, ambas se queden con el mismo valor
       aunque sus relojes no coincidan. La boleta en sí la maneja
       js/abordadores-registro.js (window.aoBoleta). */

    if (!root || !root.document) return;
    const doc = root.document;

    const LOBBY = 'aerocares-boletas-abiertas';
    const yo = 'tab-' + Math.random().toString(36).slice(2, 10);
    const etiqueta = 'Tableta ' + yo.slice(-3).toUpperCase();
    const ESPERA_ENVIO = 120;     // ms para juntar lo que se escribe
    const ESPERA_RESPUESTA = 5000;

    let sb = null;
    let sesion = null;
    let lobby = null;
    let panelAbierto = false;
    let mensaje = '';
    let reloj = 0;

    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const boleta = () => root.aoBoleta;
    const hora = ms => new Date(ms).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });

    async function cliente() {
        if (!sb) sb = await root.ensureSupabaseClient();
        return sb;
    }

    // ── Reloj lógico ───────────────────────────────────────────────────────
    const marca = () => ({ n: ++reloj, de: yo });
    function ver(m) { if (m && m.n > reloj) reloj = m.n; }
    const masNuevo = (a, b) => !b || a.n > b.n || (a.n === b.n && a.de > b.de);

    // ── Envío ──────────────────────────────────────────────────────────────
    function enviar(msg) {
        if (!sesion || !sesion.conectado) return;
        if (msg.t !== 'campos') vaciar();
        try {
            const r = sesion.canal.send({ type: 'broadcast', event: 'm', payload: Object.assign({ de: yo }, msg) });
            if (r && r.catch) r.catch(e => console.warn('[aerocares-colabora] envío:', e));
        } catch (e) { console.warn('[aerocares-colabora] envío:', e); }
    }

    function encolar(k, v, ts) {
        sesion.pendientes.set(k, { k, v, ts });
        clearTimeout(sesion.timer);
        sesion.timer = setTimeout(vaciar, ESPERA_ENVIO);
    }

    function vaciar() {
        if (!sesion) return;
        clearTimeout(sesion.timer);
        if (!sesion.pendientes.size) return;
        const lista = [...sesion.pendientes.values()];
        sesion.pendientes.clear();
        enviar({ t: 'campos', lista });
    }

    function enviarEstado(para) {
        const e = boleta().estado();
        const firmas = {};
        Object.keys(e.firmas).forEach(k => { firmas[k] = ''; });
        enviar({ t: 'estado', para: para || null, estado: { campos: e.campos, filas: e.filas, firmas }, ts: sesion.ts, borradas: [...sesion.borradas], reloj });
        // Las firmas (imágenes) van aparte para no hacer un mensaje enorme.
        Object.entries(e.firmas).forEach(([k, v]) => {
            if (v) enviar({ t: 'campos', lista: [{ k, v, ts: sesion.ts[k] || { n: 0, de: yo } }] });
        });
    }

    // ── Lo que cambia en esta tableta ─────────────────────────────────────
    function local(tipo, d) {
        if (!sesion) return;
        if (tipo === 'campo') {
            const ts = marca();
            sesion.ts[d.k] = ts;
            encolar(d.k, d.v, ts);
            if (d.k === 'f:ao-no-vuelo' || d.k === 'f:ao-aerolinea') anunciarLuego();
        } else if (tipo === 'fila+') {
            enviar({ t: 'fila+', key: d.key });
        } else if (tipo === 'fila-') {
            sesion.borradas.add(d.key);
            enviar({ t: 'fila-', key: d.key });
        } else if (tipo === 'limpiar') {
            sesion.ts = {}; sesion.borradas.clear();
            enviar({ t: 'limpiar', gen: d.gen });
            anunciarLuego();
        } else if (tipo === 'guardando') {
            enviar({ t: 'guardando' });
        } else if (tipo === 'error-guardar') {
            enviar({ t: 'error-guardar' });
        } else if (tipo === 'guardada') {
            sesion.ts = {}; sesion.borradas.clear();
            enviar({ t: 'guardada', folio: d.folio, gen: d.gen });
            anunciarLuego();
        }
    }

    // ── Lo que llega de la otra tableta ───────────────────────────────────
    function aplicarSiNuevo(k, v, ts) {
        const fila = /^row:([^:]+):/.exec(k);
        if (fila && sesion.borradas.has(fila[1])) return;
        ver(ts);
        if (!masNuevo(ts, sesion.ts[k])) return;
        // Lo que esta tableta aún no manda gana sobre lo que llega con menor reloj.
        sesion.ts[k] = ts;
        sesion.pendientes.delete(k);
        boleta().aplicar(k, v);
    }

    function recibir(p) {
        if (!sesion || !p || p.de === yo) return;
        const b = boleta();
        switch (p.t) {
            case 'hola':
                if (!sesion.esperando) enviarEstado(p.de);
                break;
            case 'estado':
                if (p.para && p.para !== yo) return;
                if (typeof p.reloj === 'number' && p.reloj > reloj) reloj = p.reloj;
                if (sesion.esperando) {
                    sesion.esperando = false;
                    clearTimeout(sesion.timerEspera);
                    sesion.pendientes.clear();
                    b.reemplazar(p.estado);
                    sesion.ts = Object.assign({}, p.ts || {});
                    Object.values(sesion.ts).forEach(ver);
                    sesion.borradas = new Set(p.borradas || []);
                    avisar('Listo: esta tableta ya muestra la boleta compartida.');
                    anunciarLobby();
                } else {
                    (p.borradas || []).forEach(k => { sesion.borradas.add(k); b.quitarFila(k); });
                    (p.estado?.filas || []).forEach(k => { if (!sesion.borradas.has(k)) b.agregarFila(k); });
                    Object.entries(p.estado?.campos || {}).forEach(([k, v]) => {
                        const ts = (p.ts || {})[k];
                        if (ts) aplicarSiNuevo(k, v, ts);
                    });
                }
                break;
            case 'campos':
                (p.lista || []).forEach(c => aplicarSiNuevo(c.k, c.v, c.ts || { n: 0, de: p.de }));
                break;
            case 'fila+':
                if (!sesion.borradas.has(p.key)) b.agregarFila(p.key);
                break;
            case 'fila-':
                sesion.borradas.add(p.key);
                b.quitarFila(p.key);
                break;
            case 'limpiar':
                sesion.ts = {}; sesion.borradas.clear(); sesion.pendientes.clear();
                b.limpiar(p.gen);
                avisar('La otra tableta dejó la boleta en blanco.');
                break;
            case 'guardando':
                b.bloquearGuardar(true, 'Guardando en la otra tableta…');
                clearTimeout(sesion.timerGuardando);
                sesion.timerGuardando = setTimeout(() => b.bloquearGuardar(false), 60000);
                break;
            case 'error-guardar':
                clearTimeout(sesion.timerGuardando);
                b.bloquearGuardar(false);
                break;
            case 'guardada':
                clearTimeout(sesion.timerGuardando);
                sesion.ts = {}; sesion.borradas.clear(); sesion.pendientes.clear();
                b.recibirGuardada(p.folio, p.gen);
                anunciarLuego();
                break;
            case 'adios':
                avisar('La otra tableta salió de la boleta compartida.');
                break;
        }
    }

    // ── Sesión ─────────────────────────────────────────────────────────────
    async function conectar(codigo, unirme) {
        if (!boleta()) return;
        await salir(true);
        let supa;
        try { supa = await cliente(); } catch (e) {
            avisar('No hay conexión con el servidor. Revisa el internet de la tableta.');
            return;
        }
        if (!supa || typeof supa.channel !== 'function') { avisar('Esta versión no permite trabajar en dos tabletas.'); return; }

        const canal = supa.channel('aerocares-boleta-' + codigo, { config: { broadcast: { self: false }, presence: { key: yo } } });
        const s = sesion = {
            codigo, canal, ts: {}, borradas: new Set(), pendientes: new Map(),
            esperando: !!unirme, conectado: false, yaConecto: false, tabletas: 1, timer: null,
        };
        canal.on('broadcast', { event: 'm' }, msg => recibir(msg && msg.payload));
        canal.on('presence', { event: 'sync' }, () => {
            if (sesion !== s) return;
            const antes = s.tabletas;
            s.tabletas = Math.max(1, Object.keys(canal.presenceState() || {}).length);
            // Llegó otra tableta y seguimos esperando la boleta: se vuelve a pedir.
            if (s.esperando && s.tabletas > antes) enviar({ t: 'hola' });
            pintar();
        });
        canal.subscribe(status => {
            if (sesion !== s) return;
            if (status === 'SUBSCRIBED') {
                const reconexion = s.yaConecto;
                s.conectado = true; s.yaConecto = true;
                try { canal.track({ quien: nombreTableta(), desde: Date.now() }); } catch (_) { /* sin presence */ }
                if (s.esperando) {
                    enviar({ t: 'hola' });
                    clearTimeout(s.timerEspera);
                    s.timerEspera = setTimeout(() => {
                        if (sesion === s && s.esperando) avisar(`Nadie respondió con el código ${codigo}. Revisa que la otra tableta tenga la boleta compartida.`);
                    }, ESPERA_RESPUESTA);
                } else if (reconexion) {
                    enviarEstado();   // lo capturado sin conexión
                }
                anunciarLobby();
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                s.conectado = false;
            }
            pintar();
        });
        s.quitarOyente = boleta().alCambiar(local);
        mensaje = unirme ? `Uniéndose a la boleta ${codigo}…` : '';
        panelAbierto = false;
        await abrirLobby();
        pintar();
    }

    async function salir(silencioso) {
        const s = sesion;
        if (!s) return;
        vaciar();
        enviar({ t: 'adios' });
        sesion = null;
        clearTimeout(s.timer); clearTimeout(s.timerEspera); clearTimeout(s.timerGuardando);
        if (s.quitarOyente) s.quitarOyente();
        try { boleta()?.bloquearGuardar(false); } catch (_) { /* */ }
        try { if (sb) await sb.removeChannel(s.canal); } catch (_) { /* ya estaba cerrado */ }
        if (lobby) { try { await lobby.canal.untrack(); } catch (_) { /* */ } }
        if (!silencioso) { mensaje = ''; if (!panelAbierto) cerrarLobby(); }
        pintar();
    }

    function nombreTableta() {
        const coord = boleta()?.resumen().coordinador;
        return coord ? `${coord} · ${etiqueta}` : etiqueta;
    }

    // ── Lista de boletas compartidas (presence) ───────────────────────────
    async function abrirLobby() {
        if (lobby) return;
        let supa;
        try { supa = await cliente(); } catch (_) { return; }
        if (!supa || typeof supa.channel !== 'function' || lobby) return;
        const canal = supa.channel(LOBBY, { config: { presence: { key: yo } } });
        const l = lobby = { canal, lista: [], listo: false };
        canal.on('presence', { event: 'sync' }, () => {
            if (lobby !== l) return;
            const estado = canal.presenceState() || {};
            const porCodigo = new Map();
            Object.values(estado).forEach(arr => (arr || []).forEach(p => {
                if (!p || !p.codigo) return;
                const prev = porCodigo.get(p.codigo);
                if (!prev) porCodigo.set(p.codigo, Object.assign({}, p, { tabletas: 1 }));
                else {
                    prev.tabletas++;
                    if (!prev.vuelo && p.vuelo) Object.assign(prev, { vuelo: p.vuelo, aerolinea: p.aerolinea });
                    prev.desde = Math.min(prev.desde || Infinity, p.desde || Infinity);
                }
            }));
            l.lista = [...porCodigo.values()].sort((a, b) => (b.desde || 0) - (a.desde || 0));
            pintar();
        });
        canal.subscribe(status => {
            if (lobby !== l) return;
            if (status === 'SUBSCRIBED') { l.listo = true; anunciarLobby(); }
        });
    }

    function cerrarLobby() {
        const l = lobby;
        lobby = null;
        if (l && sb) { try { sb.removeChannel(l.canal); } catch (_) { /* */ } }
    }

    function anunciarLobby() {
        if (!lobby || !lobby.listo || !sesion || sesion.esperando) return;
        const r = boleta().resumen();
        try {
            lobby.canal.track({ codigo: sesion.codigo, vuelo: r.vuelo, aerolinea: r.aerolinea, quien: nombreTableta(), desde: sesion.desde || (sesion.desde = Date.now()) });
        } catch (_) { /* */ }
    }

    let timerAnuncio = null;
    function anunciarLuego() {
        clearTimeout(timerAnuncio);
        timerAnuncio = setTimeout(anunciarLobby, 800);
    }

    function codigoNuevo() {
        const usados = new Set((lobby?.lista || []).map(b => b.codigo));
        let c;
        do { c = String(1000 + Math.floor(Math.random() * 9000)); } while (usados.has(c));
        return c;
    }

    // ── Interfaz ───────────────────────────────────────────────────────────
    function avisar(texto) {
        mensaje = texto;
        pintar();
    }

    function zona() {
        let z = doc.getElementById('ao-colab');
        if (z) return z;
        const card = doc.getElementById('ao-boleta-card');
        if (!card) return null;
        z = doc.createElement('div');
        z.id = 'ao-colab';
        z.setAttribute('aria-live', 'polite');
        const cab = card.firstElementChild;
        if (cab) cab.insertAdjacentElement('afterend', z); else card.prepend(z);
        return z;
    }

    function pintar() {
        const btn = doc.getElementById('ao-colab-btn');
        if (btn) {
            btn.classList.toggle('is-vivo', !!sesion);
            btn.setAttribute('aria-expanded', panelAbierto ? 'true' : 'false');
            const txt = btn.querySelector('.ao-colab-btn-txt');
            if (txt) txt.textContent = sesion ? `En vivo · ${sesion.codigo}` : 'Dos tabletas';
        }
        const z = zona();
        if (!z) return;
        let html = '';
        if (sesion) {
            const n = sesion.tabletas;
            const estado = !sesion.conectado ? 'Reconectando…'
                : sesion.esperando ? 'Esperando la boleta…'
                : n > 1 ? `${n} tabletas conectadas` : 'Esperando a la otra tableta';
            html += `
                <div class="ao-colab-vivo${sesion.conectado ? '' : ' is-caido'}">
                    <span class="ao-colab-punto" aria-hidden="true"></span>
                    <b>Boleta compartida</b>
                    <span class="ao-colab-codigo" title="Código para unirse">${esc(sesion.codigo)}</span>
                    <span class="ao-colab-estado">${esc(estado)}</span>
                    <button type="button" class="ao-colab-salir" data-colab="salir"><i class="fas fa-right-from-bracket me-1"></i>Salir</button>
                </div>`;
        }
        if (panelAbierto && !sesion) {
            const lista = (lobby?.lista || []);
            const items = lista.length
                ? lista.map(b => `
                    <button type="button" class="ao-colab-boleta" data-colab-unir="${esc(b.codigo)}">
                        <span class="ao-colab-boleta-cod">${esc(b.codigo)}</span>
                        <span class="ao-colab-boleta-txt">
                            <b>${b.vuelo ? `Vuelo ${esc(b.vuelo)}` : 'Vuelo sin capturar'}${b.aerolinea ? ` · ${esc(b.aerolinea)}` : ''}</b>
                            <small>${esc(b.quien || 'Tableta')}${b.desde ? ` · desde ${esc(hora(b.desde))}` : ''}</small>
                        </span>
                        <span class="ao-colab-boleta-ir">Unirme <i class="fas fa-arrow-right"></i></span>
                    </button>`).join('')
                : `<div class="ao-colab-nada">${lobby ? 'No hay boletas compartidas en este momento.' : 'Buscando boletas compartidas…'}</div>`;
            html += `
                <div class="ao-colab-panel">
                    <div class="ao-colab-titulo">
                        <span><i class="fas fa-tablet-screen-button me-2"></i>Llenar esta boleta entre dos tabletas</span>
                        <button type="button" class="ao-colab-x" data-colab="cerrar" aria-label="Cerrar">&times;</button>
                    </div>
                    <div class="ao-colab-cols">
                        <div class="ao-colab-col">
                            <div class="ao-colab-paso">En la primera tableta</div>
                            <button type="button" class="ao-colab-compartir" data-colab="compartir">
                                <i class="fas fa-share-nodes"></i>
                                <span><b>Compartir esta boleta</b><small>Se genera un código; lo ya capturado se conserva.</small></span>
                            </button>
                        </div>
                        <div class="ao-colab-col">
                            <div class="ao-colab-paso">En la segunda tableta</div>
                            <div class="ao-colab-lista">${items}</div>
                            <div class="ao-colab-cod">
                                <input type="text" inputmode="numeric" maxlength="4" placeholder="Código" aria-label="Código de la boleta" autocomplete="off" data-colab-codigo>
                                <button type="button" data-colab="codigo">Unirme</button>
                            </div>
                        </div>
                    </div>
                </div>`;
        }
        if (mensaje) html += `<div class="ao-colab-msg"><i class="fas fa-circle-info me-1"></i>${esc(mensaje)}</div>`;
        // Lo que se esté escribiendo en el código no se pierde al repintar.
        const inPrevio = z.querySelector('[data-colab-codigo]');
        const codigoEscrito = inPrevio ? inPrevio.value : '';
        const conFoco = inPrevio && doc.activeElement === inPrevio;
        z.innerHTML = html;
        z.hidden = !html;
        const inNuevo = z.querySelector('[data-colab-codigo]');
        if (inNuevo && codigoEscrito) inNuevo.value = codigoEscrito;
        if (inNuevo && conFoco) inNuevo.focus();
    }

    async function unirme(codigo) {
        codigo = String(codigo || '').replace(/\D/g, '').slice(0, 4);
        if (codigo.length !== 4) { avisar('El código tiene 4 números.'); return; }
        if (boleta().tieneDatos() && !root.confirm('Lo que llevas capturado en esta tableta se reemplazará por la boleta compartida. ¿Continuar?')) return;
        await conectar(codigo, true);
    }

    function iniciar() {
        const btn = doc.getElementById('ao-colab-btn');
        if (!btn || btn.dataset.colabListo) return;
        btn.dataset.colabListo = '1';
        btn.addEventListener('click', async () => {
            if (sesion) { panelAbierto = false; pintar(); return; }
            panelAbierto = !panelAbierto;
            mensaje = '';
            pintar();
            if (panelAbierto) await abrirLobby(); else cerrarLobby();
            pintar();
        });
        doc.addEventListener('click', async e => {
            const z = doc.getElementById('ao-colab');
            if (!z || !z.contains(e.target)) return;
            const a = e.target.closest('[data-colab]');
            const u = e.target.closest('[data-colab-unir]');
            if (u) { await unirme(u.dataset.colabUnir); return; }
            if (!a) return;
            const accion = a.dataset.colab;
            if (accion === 'cerrar') { panelAbierto = false; cerrarLobby(); pintar(); }
            else if (accion === 'compartir') { await abrirLobby(); await conectar(codigoNuevo(), false); }
            else if (accion === 'salir') await salir(false);
            else if (accion === 'codigo') await unirme(z.querySelector('[data-colab-codigo]')?.value);
        });
        // Enter en el código: unirse (y que no se envíe la orden).
        doc.addEventListener('keydown', async e => {
            if (e.key !== 'Enter' || !e.target.matches || !e.target.matches('[data-colab-codigo]')) return;
            e.preventDefault();
            await unirme(e.target.value);
        }, true);
        root.addEventListener('pagehide', () => { if (sesion) salir(true); });
        pintar();
    }

    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();

    root.aerocaresColabora = {
        compartir: async () => { await abrirLobby(); await conectar(codigoNuevo(), false); return sesion?.codigo; },
        unirme: codigo => conectar(String(codigo), true),
        salir: () => salir(false),
        get sesion() { return sesion ? { codigo: sesion.codigo, conectado: sesion.conectado, esperando: sesion.esperando, tabletas: sesion.tabletas } : null; },
        _iniciar: iniciar,
    };
})(typeof window !== 'undefined' ? window : null);
