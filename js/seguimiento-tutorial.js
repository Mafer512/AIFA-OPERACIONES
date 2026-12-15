/**
 * Seguimiento · tutorial interactivo para quien empieza.
 *
 * Enseña a crear una tarea moviéndose por la página de verdad: un cursor guía
 * va a cada parte, la ilumina, da el clic y escribe, mientras una tarjeta
 * explica qué es y para qué sirve. Dos recorridos:
 *   · «Tarea rápida»: nombre, área, fecha, responsable y prioridad.
 *   · «Con subtareas»: lo mismo y, en «Más detalles», los pasos.
 * Nunca crea nada: al final se elige crearla de verdad o descartar la práctica.
 *
 * Se abre con el botón «Tutorial» de Seguimiento, desde la Guía, o sola la
 * primera vez que alguien que puede crear tareas entra al módulo (una vez).
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.SeguimientoTutorial = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    const doc = root.document;
    const VISTO = 'seg_tutorial_visto_v1';
    const quieto = () => { try { return root.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };
    const dormir = ms => new Promise(r => setTimeout(r, quieto() ? Math.min(ms, 60) : ms));
    // El primero que se ve (en el teléfono, «Nueva tarea» está en la barra de abajo).
    const $ = s => {
        if (!doc) return null;
        const todos = doc.querySelectorAll(s);
        for (const el of todos) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0) return el; }
        return todos[0] || null;
    };
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /* ---------- Los recorridos ---------- */
    // Cada paso: qué iluminar (sel), qué decir y qué hacer (accion) la primera vez que se llega.
    const ABRIR = {
        sel: '#seg-btn-nueva, #seg-nav-movil [data-mov="nueva"]', ico: 'plus', titulo: 'Todo empieza en «Nueva tarea»',
        texto: 'Arriba a la derecha (en el teléfono, el botón <b>+</b> de abajo). En la computadora también con la tecla <kbd>N</kbd>.',
        accion: async () => { await clic('#seg-btn-nueva, #seg-nav-movil [data-mov="nueva"]'); await esperarEl('#seg-dr-titulo', 2500); },
    };
    const NOMBRE = ejemplo => ({
        sel: '#seg-dr-titulo', ico: 'pen', titulo: '¿Qué hay que hacer?',
        texto: 'Escribe el resultado en una frase que empiece con verbo. Así cualquiera entiende la tarea sin preguntar.<br><small>Ej. «' + esc(ejemplo) + '»</small>',
        accion: () => escribir('#seg-dr-titulo', ejemplo),
    });
    const AREA = {
        sel: '[data-dr="q-sd"]', marco: '.seg-q-chips', ico: 'sitemap', titulo: '¿De qué área?',
        texto: 'Un clic en la subdirección. Con eso, <b>quien la encabeza queda como responsable</b> en automático (lo toma del organigrama).',
        sinEl: 'Tu usuario trabaja una sola área: la tarea va ahí sola, no hay nada que elegir.',
        accion: () => clic('[data-dr="q-sd"]'),
    };
    const FECHA = {
        sel: '[data-dr="q-fecha"]', marco: '[data-dr="q-fecha"]', marcoPadre: true, ico: 'calendar-check', titulo: '¿Para cuándo?',
        texto: 'Un clic: Hoy, Mañana, Viernes, En 1 semana o Fin de mes. O elige otra fecha en el calendario. Con fecha, el sistema avisa antes de que venza.',
        accion: () => clic('[data-dr="q-fecha"]:nth-of-type(4)', '[data-dr="q-fecha"]'),
    };
    const QUIEN = {
        sel: '[data-dr="responsable"]', ico: 'user', titulo: '¿Quién lo atiende?',
        texto: 'Ya quedó el titular del área. Si la atiende otra persona, tócalo y elígela o escribe su nombre. Con su WhatsApp le recuerdas con un clic.',
    };
    const PRIORIDAD = {
        sel: '[data-dr="q-prio"]', marco: '.seg-q-prio', ico: 'flag', titulo: 'Prioridad',
        texto: 'Urgente, Alta, Normal o Baja. La urgencia va aquí, no en el nombre.',
        accion: () => clic('[data-dr="q-prio"][data-v="alta"]', '[data-dr="q-prio"]'),
    };
    const CREAR = {
        sel: '[data-dr="crear"]', marco: '.seg-dr-foot', ico: 'check', titulo: 'Y listo: «Crear tarea»',
        texto: 'Con <kbd>Ctrl</kbd>+<kbd>Enter</kbd> también se crea. «Crear y otra» guarda y deja lista la siguiente, con la misma área y fecha.<br><small>En esta práctica no se crea nada: tú decides al final.</small>',
    };
    const DETALLES = {
        sel: '[data-dr="detalles"]', ico: 'sliders', titulo: '«Más detalles» guarda lo opcional',
        texto: 'Tipo, descripción, gerencia, si se repite… y las <b>subtareas</b>: los pasos para cumplirla.',
        accion: async () => { if (!$('#seg-ck-nuevo')) await clic('[data-dr="detalles"]'); await esperarEl('#seg-ck-nuevo', 2500); },
    };
    const SUBTAREAS = pasos => ({
        sel: '#seg-ck-nuevo', marco: '.seg-ck-new', ico: 'list-check', titulo: 'Cada paso, una subtarea',
        texto: 'Escribe el paso y presiona <kbd>Enter</kbd>. Cada una puede llevar su inicio y su fin, y a quién le toca.<br><small>¿Ya tienes la lista? Pégala y se agrega una por renglón.</small>',
        accion: async () => {
            for (const p of pasos) {
                await escribir('#seg-ck-nuevo', p);
                await dormir(250);
                const el = $('#seg-ck-nuevo');
                if (el) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
                await dormir(500);
            }
        },
    });
    const ASISTENTE = {
        sel: '[data-ck-accion="asistente"]', ico: 'calendar-week', titulo: 'Las fechas, con el Asistente',
        texto: 'No tienes que capturar fecha por fecha: el <b>Asistente de fechas</b> les pone inicio y fin a todos los pasos, uno tras otro.',
        accion: async () => { await clic('[data-ck-accion="asistente"]'); await esperarEl('#seg-asis .seg-asis-lista', 2500); },
    };
    const ASIS_DURACION = {
        sel: '#seg-asis .seg-asis-lista', ico: 'hourglass-half', titulo: '¿Cuánto dura cada paso?',
        texto: 'Ya los repartió parejo en el plazo. Ajusta con <b>−</b> y <b>+</b>: cada paso empieza el día siguiente al que termina el anterior, y la barra lo muestra. Si te pasas del plazo, te avisa y lo acomoda con un clic.',
        accion: async () => {
            // La instalación lleva más: un día más; las pruebas, uno menos.
            await clic('#seg-asis .seg-asis-fila:nth-child(2) [data-asis="mas"]');
            await clic('#seg-asis .seg-asis-fila:nth-child(3) [data-asis="menos"]');
        },
    };
    const ASIS_HABILES = {
        sel: '#seg-asis .seg-asis-ctl', ico: 'briefcase', titulo: 'Fines de semana y plazo',
        texto: 'Con <b>«Sólo días hábiles»</b> se brinca sábados y domingos. Abajo ves cuándo termina y si cabe en el plazo; «Repartir parejo» lo divide en partes iguales.',
    };
    const ASIS_APLICAR = {
        sel: '#seg-asis [data-asis="aplicar"]', ico: 'calendar-check', titulo: '«Poner fechas»',
        texto: 'Y cada paso queda con su inicio y su fin. Si la tarea no tenía inicio, también se lo pone.',
        accion: async () => { await clic('#seg-asis [data-asis="aplicar"]'); await esperarEl('.seg-ck-lista', 2500); },
    };
    const LISTA = {
        sel: '.seg-ck-lista', ico: 'bars-progress', titulo: 'Así quedan tus pasos',
        texto: 'Cada uno con sus fechas. Se palomean conforme se cumplen y la tarea avanza sola; en el Cronograma se ven como barras. En «¿A quién le toca?» arrastras a cada persona a su paso: se le avisa.',
    };

    const RECORRIDOS = {
        rapida: {
            nombre: 'Tarea rápida', ico: 'bolt', dura: '30 segundos',
            intro: 'Te enseño a dar de alta una tarea en menos de un minuto. Yo muevo el cursor y lleno los campos; tú sólo mira y avanza con <b>Siguiente</b>.',
            pasos: [ABRIR, NOMBRE('Revisar los extintores del edificio terminal'), AREA, FECHA, QUIEN, PRIORIDAD, CREAR],
        },
        subtareas: {
            nombre: 'Tarea con subtareas', ico: 'list-check', dura: '2 minutos',
            intro: 'Para lo que se cumple en varios pasos: la tarea y, dentro, cada paso como subtarea, con sus fechas puestas por el Asistente. Yo lo hago; tú mira y avanza.',
            pasos: [ABRIR, NOMBRE('Instalar antena VHF en la torre norte'), AREA, FECHA, DETALLES,
                SUBTAREAS(['Levantamiento en sitio', 'Instalación de la antena', 'Pruebas y acta de entrega']),
                ASISTENTE, ASIS_DURACION, ASIS_HABILES, ASIS_APLICAR, LISTA, CREAR],
        },
    };

    /* ---------- Cursor guía, iluminado y tarjeta ---------- */
    const CSS = `
.segt-velo{position:fixed;inset:0;z-index:2480;pointer-events:auto;background:transparent}
.segt-luz{position:fixed;z-index:2481;border-radius:14px;pointer-events:none;box-shadow:0 0 0 9999px rgba(8,18,40,.58);transition:all .45s cubic-bezier(.2,.8,.2,1)}
.segt-luz::after{content:'';position:absolute;inset:-4px;border-radius:16px;border:2px solid #2dd4bf;box-shadow:0 0 0 0 rgba(45,212,191,.6);animation:segtAnillo 1.8s ease-out infinite}
.segt-luz.is-centro{box-shadow:0 0 0 9999px rgba(8,18,40,.66)}.segt-luz.is-centro::after{display:none}
@keyframes segtAnillo{0%{box-shadow:0 0 0 0 rgba(45,212,191,.55)}70%,100%{box-shadow:0 0 0 12px rgba(45,212,191,0)}}
.segt-cursor{position:fixed;z-index:2483;left:0;top:0;width:30px;height:30px;pointer-events:none;transition:transform .7s cubic-bezier(.45,.05,.25,1),opacity .3s;filter:drop-shadow(0 6px 10px rgba(0,0,0,.35));opacity:0}
.segt-cursor.is-clic svg{transform:scale(.82)}.segt-cursor svg{transition:transform .12s}
.segt-onda{position:fixed;z-index:2482;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;border:2px solid #2dd4bf;pointer-events:none;animation:segtOnda .6s ease-out forwards}
@keyframes segtOnda{to{transform:scale(3.4);opacity:0}}
.segt-card{position:fixed;z-index:2484;width:min(380px,calc(100vw - 24px));background:#fff;color:#1e293b;border-radius:18px;overflow:hidden;box-shadow:0 30px 70px -20px rgba(8,18,40,.6),0 0 0 1px rgba(13,33,82,.06);transition:left .45s cubic-bezier(.2,.8,.2,1),top .45s cubic-bezier(.2,.8,.2,1),opacity .25s;font-size:14px}
.segt-barra{height:4px;background:#e6eaf1}.segt-barra i{display:block;height:100%;background:linear-gradient(90deg,#0d2152,#3b6e8f,#0f766e);transition:width .45s}
.segt-cuerpo{padding:16px 18px 14px}
.segt-cab{display:flex;align-items:center;gap:11px;margin-bottom:8px}
.segt-ico{width:38px;height:38px;flex:none;border-radius:12px;display:grid;place-items:center;color:#fff;background:linear-gradient(140deg,#0d2152,#3b6e8f 60%,#0f766e);box-shadow:0 8px 16px -8px rgba(13,33,82,.8)}
.segt-cab small{display:block;font-size:.66rem;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:#0f766e}
.segt-cab b{display:block;font-size:1rem;line-height:1.2;color:#0d2152}
.segt-txt{font-size:.86rem;line-height:1.5;color:#334155}.segt-txt small{display:block;margin-top:6px;color:#64748b}
.segt-txt kbd{padding:1px 6px;border-radius:5px;border:1px solid #d4dbe6;border-bottom-width:2px;background:#f8fafc;font-size:.74rem;color:#0d2152}
.segt-pie{display:flex;align-items:center;gap:8px;padding:10px 18px 14px}
.segt-puntos{display:flex;gap:5px;margin-right:auto}.segt-puntos i{width:7px;height:7px;border-radius:50%;background:#d4dbe6;transition:all .3s}.segt-puntos i.is-on{width:18px;border-radius:4px;background:#0f766e}.segt-puntos i.is-ok{background:#3b6e8f}
.segt-btn{height:36px;padding:0 14px;border-radius:10px;border:1px solid #d4dbe6;background:#fff;color:#0d2152;font:inherit;font-size:.82rem;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:7px}
.segt-btn:disabled{opacity:.5;cursor:default}
.segt-btn.pri{border:0;color:#fff;background:linear-gradient(135deg,#0d2152,#3b6e8f);box-shadow:0 8px 16px -8px rgba(13,33,82,.8)}
.segt-btn.pri:not(:disabled):hover{filter:brightness(1.1)}
.segt-x{position:absolute;top:10px;right:10px;width:30px;height:30px;border:0;border-radius:9px;background:transparent;color:#94a3b8;cursor:pointer}.segt-x:hover{background:#f1f5f9;color:#0d2152}
.segt-trabajando{display:inline-flex;align-items:center;gap:6px;font-size:.74rem;color:#0f766e;font-weight:700}
.segt-ops{display:grid;gap:10px;margin-top:12px}
.segt-op{display:flex;align-items:center;gap:12px;width:100%;padding:12px 14px;border-radius:14px;border:1px solid #d4dbe6;background:#fff;text-align:left;cursor:pointer;font:inherit;transition:transform .15s,border-color .15s,box-shadow .15s}
.segt-op:hover{transform:translateY(-2px);border-color:#3b6e8f;box-shadow:0 12px 24px -16px rgba(13,33,82,.7)}
.segt-op .segt-ico{width:42px;height:42px}.segt-op b{display:block;color:#0d2152}.segt-op small{color:#64748b;font-size:.76rem}
.segt-bienvenida{position:fixed;z-index:2475;right:20px;bottom:20px;width:min(360px,calc(100vw - 24px));background:#fff;border-radius:18px;box-shadow:0 30px 70px -24px rgba(8,18,40,.6),0 0 0 1px rgba(13,33,82,.06);overflow:hidden;animation:segtSube .45s cubic-bezier(.2,.8,.2,1)}
.segt-bienvenida .segt-cuerpo{padding-top:18px}
@keyframes segtSube{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}
@media (max-width:575.98px){.segt-card{left:12px!important;right:12px;top:auto!important;bottom:12px;width:auto}.segt-bienvenida{right:12px;bottom:12px}}
@media (prefers-reduced-motion:reduce){.segt-luz,.segt-card,.segt-cursor{transition:none}.segt-luz::after{animation:none}}
body.dark-mode .segt-card,body.dark-mode .segt-bienvenida{background:#111a2b;color:#e2e8f0}
body.dark-mode .segt-cab b,body.dark-mode .segt-op b{color:#e2e8f0}body.dark-mode .segt-txt{color:#cbd5e1}
body.dark-mode .segt-btn,body.dark-mode .segt-op{background:#0f1828;border-color:#2a3850;color:#e2e8f0}`;

    const CURSOR = '<svg viewBox="0 0 24 24" width="30" height="30"><path d="M4 2.5l15.5 9.2-6.6 1.5 3.9 7.4-3 1.5-3.9-7.4-4.9 4.6z" fill="#fff" stroke="#0d2152" stroke-width="1.6" stroke-linejoin="round"/></svg>';

    let tour = null;           // { id, i, hechos:Set, el:{velo,luz,card,cursor}, ocupado }

    function estilos() {
        if (doc.getElementById('segt-css')) return;
        const s = doc.createElement('style');
        s.id = 'segt-css'; s.textContent = CSS;
        doc.head.appendChild(s);
    }

    function visible(el) {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    }

    function objetivo(paso) {
        if (!paso || !paso.sel) return null;
        const el = $(paso.sel);
        if (!el) return null;
        if (paso.marco) {
            const m = paso.marcoPadre ? el.parentElement : (el.closest(paso.marco) || $(paso.marco));
            if (m && visible(m)) return m;
        }
        return visible(el) ? el : null;
    }

    async function esperarEl(sel, ms) {
        const fin = Date.now() + (ms || 2000);
        while (Date.now() < fin) {
            const el = $(sel);
            if (el && visible(el)) return el;
            await dormir(80);
        }
        return $(sel);
    }

    /* El cursor guía va al elemento y da el clic de verdad. */
    async function moverCursor(el) {
        if (!tour || !el) return;
        const c = tour.el.cursor;
        const r = el.getBoundingClientRect();
        c.style.opacity = '1';
        c.style.transform = 'translate(' + Math.round(r.left + Math.min(r.width / 2, 40)) + 'px,' + Math.round(r.top + r.height / 2) + 'px)';
        await dormir(720);
    }
    async function clic(sel, respaldo) {
        let el = $(sel) || (respaldo ? $(respaldo) : null);
        if (!el || !tour) return;
        el.scrollIntoView({ block: 'center', behavior: quieto() ? 'auto' : 'smooth' });
        await dormir(300);
        el = $(sel) || (respaldo ? $(respaldo) : null);
        if (!el) return;
        await moverCursor(el);
        const r = el.getBoundingClientRect();
        const onda = doc.createElement('span');
        onda.className = 'segt-onda';
        onda.style.left = (r.left + Math.min(r.width / 2, 40)) + 'px';
        onda.style.top = (r.top + r.height / 2) + 'px';
        doc.body.appendChild(onda);
        setTimeout(() => onda.remove(), 650);
        tour.el.cursor.classList.add('is-clic');
        await dormir(120);
        tour.el.cursor.classList.remove('is-clic');
        tour.clicPropio = true;
        el.click();
        tour.clicPropio = false;
        await dormir(380);
    }
    /* Escribe como una persona (el módulo recibe cada letra como si se tecleara). */
    async function escribir(sel, texto) {
        let el = await esperarEl(sel, 2000);
        if (!el || !tour) return;
        await moverCursor(el);
        el.focus();
        // El nombre de la tarea es un textarea: el «value» de su propio tipo.
        const valor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
        let actual = '';
        for (const ch of texto) {
            if (!tour) return;
            el = $(sel) || el;
            actual += ch;
            const dv = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value') || valor;
            if (dv && dv.set) dv.set.call(el, actual); else el.value = actual;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            await dormir(quieto() ? 0 : 32);
        }
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    /* Ilumina y acomoda la tarjeta junto al elemento (o al centro). */
    function acomodar() {
        if (!tour) return;
        const paso = tour.pasoActual;
        const { luz, card } = tour.el;
        const el = paso ? objetivo(paso) : null;
        const vw = root.innerWidth, vh = root.innerHeight;
        if (!el) {
            luz.classList.add('is-centro');
            Object.assign(luz.style, { left: vw / 2 + 'px', top: vh / 2 + 'px', width: '0px', height: '0px' });
            card.style.left = Math.max(12, (vw - card.offsetWidth) / 2) + 'px';
            card.style.top = Math.max(12, (vh - card.offsetHeight) / 2) + 'px';
            return;
        }
        luz.classList.remove('is-centro');
        const r = el.getBoundingClientRect();
        const pad = 8;
        Object.assign(luz.style, { left: (r.left - pad) + 'px', top: (r.top - pad) + 'px', width: (r.width + pad * 2) + 'px', height: (r.height + pad * 2) + 'px' });
        const cw = card.offsetWidth, ch = card.offsetHeight;
        let top = r.bottom + 18;
        if (top + ch > vh - 12) top = r.top - ch - 18;
        if (top < 12) top = Math.min(vh - ch - 12, Math.max(12, r.top + r.height / 2 - ch / 2));
        let left = r.left + r.width / 2 - cw / 2;
        // Si se encima con lo iluminado (no cupo ni arriba ni abajo), a un lado.
        if (top < r.bottom && top + ch > r.top) left = r.right + 18 + cw < vw ? r.right + 18 : Math.max(12, r.left - cw - 18);
        card.style.left = Math.max(12, Math.min(vw - cw - 12, left)) + 'px';
        card.style.top = Math.max(12, top) + 'px';
    }

    function pintarCard(html) {
        tour.el.card.innerHTML = html;
        requestAnimationFrame(acomodar);
    }

    function cardPaso(rec, i, paso, ocupado, sinEl) {
        const n = rec.pasos.length;
        const puntos = rec.pasos.map((_, k) => '<i class="' + (k === i ? 'is-on' : k < i ? 'is-ok' : '') + '"></i>').join('');
        return '<div class="segt-barra"><i style="width:' + Math.round(((i + 1) / (n + 1)) * 100) + '%"></i></div>' +
            '<button type="button" class="segt-x" data-segt="salir" aria-label="Salir del tutorial"><i class="fas fa-xmark"></i></button>' +
            '<div class="segt-cuerpo"><div class="segt-cab"><span class="segt-ico"><i class="fas fa-' + paso.ico + '"></i></span>' +
              '<div><small>' + esc(rec.nombre) + ' · paso ' + (i + 1) + ' de ' + n + '</small><b>' + paso.titulo + '</b></div></div>' +
              '<div class="segt-txt">' + (sinEl && paso.sinEl ? paso.sinEl : paso.texto) + '</div></div>' +
            '<div class="segt-pie"><span class="segt-puntos">' + puntos + '</span>' +
              (ocupado ? '<span class="segt-trabajando"><i class="fas fa-wand-magic-sparkles fa-beat-fade"></i>Mira…</span>' : '') +
              (i > 0 ? '<button type="button" class="segt-btn" data-segt="atras"' + (ocupado ? ' disabled' : '') + '><i class="fas fa-arrow-left"></i></button>' : '') +
              '<button type="button" class="segt-btn pri" data-segt="siguiente"' + (ocupado ? ' disabled' : '') + '>' + (i === n - 1 ? 'Terminar' : 'Siguiente') + '<i class="fas fa-arrow-right"></i></button></div>';
    }

    async function irA(i) {
        if (!tour) return;
        const rec = RECORRIDOS[tour.id];
        if (i >= rec.pasos.length) return final();
        tour.i = Math.max(0, i);
        const paso = rec.pasos[tour.i];
        tour.pasoActual = paso;
        const primeraVez = !tour.hechos.has(tour.i);
        // Mientras se acomoda, los botones no responden (un doble clic no se salta pasos).
        tour.ocupado = true;
        tour.el.card.querySelectorAll('[data-segt]').forEach(b => { if (b.dataset.segt !== 'salir') b.disabled = true; });
        let el = paso.sel ? $(paso.sel) : null;
        if (el) { el.scrollIntoView({ block: 'center', behavior: quieto() ? 'auto' : 'smooth' }); await dormir(280); }
        const hacer = primeraVez && typeof paso.accion === 'function' && (el || paso === DETALLES || paso === ABRIR || paso === ASIS_APLICAR);
        pintarCard(cardPaso(rec, tour.i, paso, hacer, !el));
        tour.ocupado = hacer;
        if (hacer) {
            try { await paso.accion(); } catch (e) { console.warn('[Tutorial]', e && e.message); }
            if (!tour) return;
            tour.ocupado = false;
            tour.hechos.add(tour.i);
            el = paso.sel ? $(paso.sel) : null;
            // Lo que se hizo pudo mover la página: que se vea lo iluminado.
            const ver = objetivo(paso);
            if (ver) { ver.scrollIntoView({ block: 'center', behavior: quieto() ? 'auto' : 'smooth' }); await dormir(320); }
            pintarCard(cardPaso(rec, tour.i, paso, false, !el));
        }
        tour.el.cursor.style.opacity = hacer ? '1' : '0';
    }

    function final() {
        const rec = RECORRIDOS[tour.id];
        tour.pasoActual = { sel: '[data-dr="crear"]', marco: '.seg-dr-foot' };
        pintarCard('<div class="segt-barra"><i style="width:100%"></i></div>' +
            '<div class="segt-cuerpo"><div class="segt-cab"><span class="segt-ico"><i class="fas fa-flag-checkered"></i></span>' +
              '<div><small>' + esc(rec.nombre) + '</small><b>¡Así de fácil!</b></div></div>' +
              '<div class="segt-txt">Ya viste cómo se hace. ¿Qué hacemos con esta tarea de práctica?<small>Si la creas, puedes cambiarle lo que quieras antes: todo sigue abierto.</small></div></div>' +
            '<div class="segt-pie"><button type="button" class="segt-btn" data-segt="descartar"><i class="fas fa-trash-can"></i>Descartar la práctica</button>' +
              '<button type="button" class="segt-btn pri" data-segt="quedar"><i class="fas fa-pen"></i>Ajustarla y crearla</button></div>');
        tour.el.cursor.style.opacity = '0';
    }

    async function descartar() {
        const x = $('#seg-drawer [data-dr="cerrar"]');
        cerrar();
        if (!x) return;
        x.click();
        const si = await esperarEl('#seg-confirm [data-cf="si"]', 1200);
        if (si && !si.closest('[hidden]')) si.click();
    }

    function cerrar() {
        if (!tour) return;
        const t = tour;
        tour = null;
        root.removeEventListener('resize', acomodar);
        root.removeEventListener('scroll', acomodar, true);
        doc.removeEventListener('keydown', tecla, true);
        cancelAnimationFrame(t.raf);
        Object.values(t.el).forEach(e => e && e.remove());
        try { root.localStorage.setItem(VISTO, '1'); } catch (_) { /* nada */ }
    }

    function tecla(e) {
        if (!tour) return;
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); return; }
        if (tour.ocupado) return;
        if (e.key === 'ArrowRight') { e.preventDefault(); irA(tour.i + 1); }
        if (e.key === 'ArrowLeft' && tour.i > 0) { e.preventDefault(); irA(tour.i - 1); }
    }

    /** Empieza un recorrido: 'rapida' o 'subtareas'. */
    function iniciar(id) {
        if (!doc || !RECORRIDOS[id]) return false;
        quitarBienvenida();
        if (tour) cerrar();
        estilos();
        const velo = doc.createElement('div'); velo.className = 'segt-velo';
        const luz = doc.createElement('div'); luz.className = 'segt-luz is-centro';
        const cursor = doc.createElement('div'); cursor.className = 'segt-cursor'; cursor.innerHTML = CURSOR;
        const card = doc.createElement('div'); card.className = 'segt-card'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-live', 'polite');
        [velo, luz, cursor, card].forEach(e => doc.body.appendChild(e));
        tour = { id, i: -1, hechos: new Set(), el: { velo, luz, cursor, card }, ocupado: false, pasoActual: null };
        // Lo de abajo no se toca mientras dura: sólo el cursor guía da los clics.
        velo.addEventListener('click', e => e.stopPropagation());
        card.addEventListener('click', e => {
            const b = e.target.closest('[data-segt]');
            if (!b || b.disabled || !tour) return;
            const a = b.dataset.segt;
            if (a === 'salir') cerrar();
            else if (a === 'siguiente') irA(tour.i + 1);
            else if (a === 'atras') irA(tour.i - 1);
            else if (a === 'empezar') irA(0);
            else if (a === 'quedar') cerrar();
            else if (a === 'descartar') descartar();
        });
        root.addEventListener('resize', acomodar);
        root.addEventListener('scroll', acomodar, true);
        doc.addEventListener('keydown', tecla, true);
        // Sigue al elemento si la página se mueve o se repinta.
        const seguir = () => { if (!tour) return; acomodar(); tour.raf = requestAnimationFrame(seguir); };
        tour.raf = requestAnimationFrame(seguir);
        const rec = RECORRIDOS[id];
        pintarCard('<div class="segt-barra"><i style="width:4%"></i></div>' +
            '<button type="button" class="segt-x" data-segt="salir" aria-label="Salir del tutorial"><i class="fas fa-xmark"></i></button>' +
            '<div class="segt-cuerpo"><div class="segt-cab"><span class="segt-ico"><i class="fas fa-' + rec.ico + '"></i></span>' +
              '<div><small>Tutorial · ' + esc(rec.dura) + '</small><b>' + esc(rec.nombre) + '</b></div></div>' +
              '<div class="segt-txt">' + rec.intro + '<small>Puedes salir cuando quieras con <kbd>Esc</kbd>. No se crea nada sin que tú lo decidas.</small></div></div>' +
            '<div class="segt-pie"><span class="segt-puntos"></span><button type="button" class="segt-btn pri" data-segt="empezar">Empezar<i class="fas fa-play"></i></button></div>');
        return true;
    }

    /* ---------- Elegir tutorial y bienvenida ---------- */
    function htmlOpciones() {
        return '<div class="segt-ops">' + Object.keys(RECORRIDOS).map(k => {
            const r = RECORRIDOS[k];
            return '<button type="button" class="segt-op" data-segt-tour="' + k + '"><span class="segt-ico"><i class="fas fa-' + r.ico + '"></i></span>' +
                '<span><b>' + esc(r.nombre) + '</b><small>' + (k === 'rapida' ? 'Nombre, área, fecha y responsable' : 'La tarea y sus pasos, con fechas') + ' · ' + esc(r.dura) + '</small></span></button>';
        }).join('') + '</div>';
    }

    function quitarBienvenida() { const b = doc && doc.getElementById('segt-bienvenida'); if (b) b.remove(); }

    /** Tarjeta para elegir el tutorial (primera vez: «¿Primera vez aquí?»). */
    function ofrecer(primera) {
        if (!doc || tour) return;
        estilos();
        quitarBienvenida();
        const b = doc.createElement('div');
        b.id = 'segt-bienvenida'; b.className = 'segt-bienvenida'; b.setAttribute('role', 'dialog');
        b.innerHTML = '<div class="segt-barra"><i style="width:100%"></i></div>' +
            '<button type="button" class="segt-x" data-segt="no" aria-label="Cerrar"><i class="fas fa-xmark"></i></button>' +
            '<div class="segt-cuerpo"><div class="segt-cab"><span class="segt-ico"><i class="fas fa-graduation-cap"></i></span>' +
              '<div><small>' + (primera ? '¿Primera vez en Seguimiento?' : 'Tutorial') + '</small><b>Te enseño a crear una tarea</b></div></div>' +
              '<div class="segt-txt">Yo muevo el cursor por la página y tú ves cómo se hace, paso a paso.</div>' + htmlOpciones() + '</div>' +
            (primera ? '<div class="segt-pie"><button type="button" class="segt-btn" data-segt="no">Ahora no</button></div>' : '');
        b.addEventListener('click', e => {
            const t = e.target.closest('[data-segt-tour]');
            if (t) { iniciar(t.dataset.segtTour); return; }
            if (e.target.closest('[data-segt="no"]')) { quitarBienvenida(); try { root.localStorage.setItem(VISTO, '1'); } catch (_) { /* nada */ } }
        });
        doc.body.appendChild(b);
    }

    function yaLoVio() { try { return root.localStorage.getItem(VISTO) === '1'; } catch (_) { return true; } }

    function enlazar() {
        if (!doc) return;
        // El botón «Tutorial» de Seguimiento y los de la Guía.
        doc.addEventListener('click', e => {
            const b = e.target.closest && e.target.closest('#seg-btn-tutorial, [data-segt-abrir]');
            if (!b) return;
            e.preventDefault();
            const id = b.getAttribute('data-segt-abrir');
            const m = doc.getElementById('seg-modal');
            if (m && !m.hidden && b.closest('#seg-modal')) { m.hidden = true; m.innerHTML = ''; }
            if (id && RECORRIDOS[id]) iniciar(id); else ofrecer(false);
        });
        // La primera vez que alguien que puede crear tareas entra a Seguimiento.
        const sec = () => doc.getElementById('seguimiento-section');
        const revisar = () => {
            const s = sec();
            if (!s || !s.classList.contains('active') || yaLoVio() || tour || doc.getElementById('segt-bienvenida')) return;
            const nueva = $('#seg-btn-nueva, #seg-nav-movil [data-mov="nueva"]');
            if (!nueva || !visible(nueva) || doc.getElementById('seg-drawer')?.classList.contains('is-open')) return;
            ofrecer(true);
        };
        // Una revisión ligera cada pocos segundos; se apaga en cuanto ya lo vio.
        const reloj = setInterval(() => { if (yaLoVio()) { clearInterval(reloj); return; } revisar(); }, 2500);
    }

    if (doc) {
        if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', enlazar, { once: true });
        else enlazar();
    }

    return Object.freeze({ iniciar, ofrecer, cerrar, RECORRIDOS, _activo: () => Boolean(tour) });
});
