// SETP · Inicio y entrega de turno con la Tarjeta de novedades (PR-ET-S-01).
//
// Barra de turno dentro de "Reporte de hallazgos en recorridos":
//   · Sin iniciar → "Recibir e iniciar turno" (firma como entrante la tarjeta
//     del turno anterior) o "Iniciar turno" / "Iniciar sin entrega".
//   · En curso    → "Entregar turno": la tarjeta se llena sola con los
//     hallazgos del turno; se puede modificar completa y se firma en la tableta.
//   · "Unirme al turno" para el segundo supervisor.
//   · "Tarjetas": las tarjetas de los últimos días (ver, imprimir o PDF).
//
// Tablas: setp_turnos y setp_turno_firmas (db/setp_turnos.sql). Sin ellas la
// barra sólo avisa que falta el SQL y el resto del módulo sigue igual.
(function () {
    'use strict';

    const T_TURNOS = 'setp_turnos';
    const T_FIRMAS = 'setp_turno_firmas';
    const T_HALLAZGOS = 'setp_hallazgos';
    const CODIGO = 'PR-ET-S-01';
    const CARGO = 'El Coord. De Svs. Espzdos. Aerops.';
    // Minutos antes del cambio de turno en que ya se ofrece el siguiente.
    const ANTICIPO_MIN = 30;
    const LISTA = ['Escaleras eléctricas.', 'Aceras móviles.', 'Elevadores.', 'Puertas eléctricas', 'E-Gates', 'Sistema de iluminación',
        'Sistema Hidrosanitario', 'Pantallas de información', 'Infraestructura', 'Limpieza', 'Flujo de pasajeros', 'Quioscos interactivos'];
    const MESES = ['Ene.', 'Feb.', 'Mar.', 'Abr.', 'May.', 'Jun.', 'Jul.', 'Ago.', 'Sep.', 'Oct.', 'Nov.', 'Dic.'];

    var st = {
        el: null, bound: false, cargando: false,
        disponible: null, error: null,
        turnos: [], firmas: {}, k: null, mio: null, actual: null, anterior: null,
        cuentas: null, uid: null, msg: '', msgTipo: 'info'
    };
    var tj = null;   // tarjeta abierta

    // ---------- utilidades ----------
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function p2(n) { return n < 10 ? '0' + n : '' + n; }
    function ymd(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
    function fechaLocal(s, h) { var p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2], h || 0, 0, 0, 0); }
    function sumarDias(s, n) { var d = fechaLocal(s, 12); d.setDate(d.getDate() + n); return ymd(d); }
    function fmtFecha(s) { s = String(s || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : ''; }
    function fmtHora(iso) { if (!iso) return ''; var d = new Date(iso); return isNaN(d) ? '' : p2(d.getHours()) + ':' + p2(d.getMinutes()); }
    function fmtFechaIso(iso) { if (!iso) return ''; var d = new Date(iso); return isNaN(d) ? '' : p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear(); }
    function fechaLarga(s) { var d = fechaLocal(s, 12); return d.getDate() + ' de ' + MESES[d.getMonth()] + ', ' + d.getFullYear(); }
    function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim(); }
    function clonar(o) { return JSON.parse(JSON.stringify(o)); }

    async function getClient() {
        if (window.supabaseClient) return window.supabaseClient;
        if (typeof window.ensureSupabaseClient === 'function') return window.ensureSupabaseClient();
        throw new Error('Cliente Supabase no disponible');
    }
    function nivelAcceso() { return typeof window.setpAccessLevel === 'function' ? window.setpAccessLevel() : 'read'; }
    function puedeActuar() { return ['admin', 'edit', 'capture'].indexOf(nivelAcceso()) >= 0; }
    function nombreSesion() {
        try { return String(sessionStorage.getItem('user_fullname') || '').trim().replace(/\s+/g, ' '); } catch (_) { return ''; }
    }
    async function miUid() {
        if (st.uid) return st.uid;
        try {
            var sb = await getClient();
            var r = await sb.auth.getUser();
            st.uid = r && r.data && r.data.user ? r.data.user.id : null;
        } catch (_) { st.uid = null; }
        return st.uid;
    }
    function yo() {
        var no = window.setpRecorridos && window.setpRecorridos.seleccionado ? window.setpRecorridos.seleccionado() : '';
        return { nombre: nombreSesion() || 'Usuario', no_empleado: no || null, user_id: st.uid || null, unido_en: new Date().toISOString() };
    }
    function esYo(s) {
        if (!s) return false;
        if (st.uid && s.user_id && s.user_id === st.uid) return true;
        return norm(s.nombre) === norm(nombreSesion());
    }
    function soyDe(t) { return !!(t && (t.supervisores || []).some(esYo)); }
    function nombres(t) { return (t && t.supervisores || []).map(function (s) { return s.nombre; }).join(' y ') || '—'; }
    function errTexto(e) { return esc(e && e.message ? e.message : e); }
    function faltaTabla(e) {
        var m = String(e && (e.message || e.details) || '');
        return (e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST204')) || /setp_turno/i.test(m);
    }

    // ---------- turnos por hora ----------
    function turnoPorHora(ahora) {
        var t = new Date(ahora.getTime() + ANTICIPO_MIN * 60000);
        var h = t.getHours();
        if (h >= 7 && h < 19) return { fecha: ymd(t), turno: 'DIURNO' };
        if (h >= 19) return { fecha: ymd(t), turno: 'NOCTURNO' };
        var y = new Date(t); y.setDate(y.getDate() - 1);
        return { fecha: ymd(y), turno: 'NOCTURNO' };
    }
    function anteriorDe(k) { return k.turno === 'DIURNO' ? { fecha: sumarDias(k.fecha, -1), turno: 'NOCTURNO' } : { fecha: k.fecha, turno: 'DIURNO' }; }
    function ventana(k) {
        return k.turno === 'DIURNO'
            ? { ini: fechaLocal(k.fecha, 7), fin: fechaLocal(k.fecha, 19) }
            : { ini: fechaLocal(k.fecha, 19), fin: fechaLocal(sumarDias(k.fecha, 1), 7) };
    }
    function nombreTurno(t) { return t === 'NOCTURNO' ? 'Nocturno' : 'Diurno'; }
    function horario(t) { return t === 'NOCTURNO' ? '19:00 – 07:00 hrs' : '07:00 – 19:00 hrs'; }
    function orden(t) { return t.fecha + (t.turno === 'NOCTURNO' ? '2' : '1'); }
    function buscar(k) { return st.turnos.find(function (t) { return t.fecha === k.fecha && t.turno === k.turno; }) || null; }

    // ---------- carga ----------
    async function cargar() {
        var sb = await getClient();
        await miUid();
        st.k = turnoPorHora(new Date());
        var r = await sb.from(T_TURNOS).select('*').gte('fecha', sumarDias(st.k.fecha, -4)).order('fecha', { ascending: false }).limit(30);
        if (r.error) { st.disponible = false; st.error = r.error; return; }
        st.disponible = true;
        st.error = null;
        st.turnos = (r.data || []).sort(function (a, b) { return orden(b) < orden(a) ? -1 : 1; });
        st.mio = st.turnos.find(function (t) { return t.estado === 'ABIERTO' && soyDe(t); }) || null;
        st.actual = buscar(st.k);
        st.anterior = buscar(anteriorDe(st.k));
        st.firmas = {};
        var ids = st.turnos.map(function (t) { return t.id; });
        if (ids.length) {
            var f = await sb.from(T_FIRMAS).select('id, turno_id, rol, nombre, firmado_en').in('turno_id', ids);
            (f.data || []).forEach(function (x) { (st.firmas[x.turno_id] = st.firmas[x.turno_id] || []).push(x); });
        }
        st.cuentas = st.mio ? await contar(st.mio) : null;
    }

    async function contar(t) {
        try {
            var sb = await getClient();
            var w = ventana(t);
            var g = await sb.from(T_HALLAZGOS).select('id, duplicado_de').gte('created_at', w.ini.toISOString()).lt('created_at', w.fin.toISOString());
            var s = await sb.from(T_HALLAZGOS).select('id, confirmado_en').eq('estatus', 'SOLUCIONADO').gte('fecha_solucion', t.fecha).lte('fecha_solucion', ymd(w.fin));
            return {
                generados: (g.data || []).filter(function (h) { return !h.duplicado_de; }).length,
                solucionados: (s.data || []).filter(function (h) { return dentro(h.confirmado_en, w, true); }).length
            };
        } catch (_) { return null; }
    }
    function dentro(iso, w, siVacio) {
        if (!iso) return !!siVacio;
        var d = new Date(iso);
        return d >= w.ini && d < w.fin;
    }

    // ---------- barra ----------
    function ensureStyles() {
        if (document.getElementById('setp-turno-styles')) return;
        var s = document.createElement('style');
        s.id = 'setp-turno-styles';
        s.textContent = CSS_BARRA + CSS_MODAL + CSS_HOJA + CSS_PAD;
        document.head.appendChild(s);
    }

    function render() {
        if (!st.el) return;
        var html = '';
        if (st.disponible === null) {
            html = '<div class="st-bar st-gris"><div class="st-ico"><i class="fas fa-spinner fa-spin"></i></div><div class="st-txt st-sub">Cargando el turno…</div></div>';
        } else if (!st.disponible) {
            html = puedeActuar()
                ? '<div class="st-bar st-gris"><div class="st-ico"><i class="fas fa-database"></i></div><div class="st-txt"><b>Entrega de turno</b><br><span class="st-sub">' +
                  (faltaTabla(st.error) ? 'Falta aplicar <b>db/setp_turnos.sql</b> en Supabase para usar la tarjeta de novedades.' : 'No se pudo cargar el turno: ' + errTexto(st.error)) + '</span></div></div>'
                : '';
        } else {
            html = barraHtml();
        }
        if (st.msg) html += '<div class="st-msg st-msg-' + st.msgTipo + '">' + st.msg + '</div>';
        st.el.innerHTML = html;
    }

    function chip(icono, n, txt, color) {
        return '<span class="st-chip"' + (color ? ' style="color:' + color + '"' : '') + '><i class="fas ' + icono + '"></i><b>' + n + '</b> ' + txt + '</span>';
    }
    function boton(act, cls, icono, txt) {
        return '<button type="button" class="btn btn-sm ' + cls + ' st-btn" data-st="' + act + '"><i class="fas ' + icono + ' me-1"></i>' + txt + '</button>';
    }

    function barraHtml() {
        var accion = puedeActuar();
        var tarjetas = boton('lista', 'btn-outline-secondary', 'fa-folder-open', 'Tarjetas');
        var m = st.mio;
        if (m) {
            var vencido = new Date() >= ventana(m).fin;
            var ant = m.turno_anterior_id ? st.turnos.find(function (t) { return t.id === m.turno_anterior_id; }) : null;
            var otros = (m.supervisores || []).filter(function (s) { return !esYo(s); }).map(function (s) { return s.nombre; });
            var c = st.cuentas;
            return '<div class="st-bar st-curso"><div class="st-ico"><i class="fas fa-user-clock"></i></div>' +
                '<div class="st-txt"><b>Turno ' + nombreTurno(m.turno) + '</b>' +
                (vencido ? '<span class="st-badge st-b-warn">Por entregar</span>' : '<span class="st-badge st-b-ok">En curso</span>') +
                '<span class="st-sub"> desde ' + fmtHora(m.created_at) + ' hrs · ' +
                (m.sin_entrega ? 'iniciado sin entrega' : ant ? 'recibido de ' + esc(nombres(ant)) : 'turno ' + fmtFecha(m.fecha)) +
                (otros.length ? ' · con ' + esc(otros.join(' y ')) : '') + '</span><br>' +
                (c ? chip('fa-camera', c.generados, c.generados === 1 ? 'hallazgo' : 'hallazgos') + chip('fa-check', c.solucionados, c.solucionados === 1 ? 'solucionado' : 'solucionados', '#34d399') : '') +
                '</div>' + tarjetas + (accion ? boton('entregar', 'btn-outline-warning', 'fa-right-from-bracket', 'Entregar turno') : '') + '</div>';
        }
        var k = st.k, act = st.actual, prev = st.anterior;
        if (act && act.estado === 'ABIERTO') {
            return '<div class="st-bar st-curso"><div class="st-ico"><i class="fas fa-users"></i></div>' +
                '<div class="st-txt"><b>Turno ' + nombreTurno(k.turno) + '</b><span class="st-badge st-b-ok">En curso</span><br>' +
                '<span class="st-sub">Desde ' + fmtHora(act.created_at) + ' hrs con <b class="st-fuerte">' + esc(nombres(act)) + '</b></span></div>' +
                tarjetas + (accion ? boton('unirme', 'btn-primary', 'fa-user-plus', 'Unirme al turno') : '') + '</div>';
        }
        if (act) {
            return '<div class="st-bar st-gris"><div class="st-ico"><i class="fas fa-flag-checkered"></i></div>' +
                '<div class="st-txt"><b>Turno ' + nombreTurno(k.turno) + '</b><span class="st-badge st-b-gris">' + (act.estado === 'RECIBIDO' ? 'Recibido' : 'Entregado') + '</span><br>' +
                '<span class="st-sub">' + esc(nombres(act)) + '</span></div>' + tarjetas + '</div>';
        }
        var txt, btn = '';
        if (prev && prev.estado === 'ENTREGADO') {
            var fs = (st.firmas[prev.id] || []).filter(function (f) { return f.rol === 'SALIENTE'; });
            var ult = fs.map(function (f) { return f.firmado_en; }).sort().pop();
            var pend = prev.contenido && prev.contenido.pendientes ? prev.contenido.pendientes.length : 0;
            txt = 'Te entrega el turno ' + nombreTurno(prev.turno) + ' <b class="st-fuerte">' + esc(nombres(prev)) + '</b>' + (ult ? ' (' + fmtHora(ult) + ' hrs)' : '') +
                ' · <b style="color:#fbbf24">' + pend + (pend === 1 ? ' pendiente' : ' pendientes') + '</b>';
            if (accion) btn = boton('recibir', 'btn-primary', 'fa-right-to-bracket', 'Recibir e iniciar turno');
        } else if (prev && prev.estado === 'ABIERTO') {
            txt = 'El turno ' + nombreTurno(prev.turno) + ' (<b class="st-fuerte">' + esc(nombres(prev)) + '</b>) aún no entrega.';
            if (accion) btn = boton('iniciar', 'btn-outline-primary', 'fa-play', 'Iniciar sin entrega');
        } else {
            txt = 'Nadie ha iniciado este turno.';
            if (accion) btn = boton('iniciar', 'btn-primary', 'fa-play', 'Iniciar turno');
        }
        return '<div class="st-bar st-pend"><div class="st-ico"><i class="fas fa-right-left"></i></div>' +
            '<div class="st-txt"><b>Turno ' + nombreTurno(k.turno) + '</b><span class="st-badge st-b-warn">Sin iniciar</span><br><span class="st-sub">' + txt + '</span></div>' +
            tarjetas + btn + '</div>';
    }

    var avisoTimer = null;
    function aviso(html, tipo) {
        st.msg = html || '';
        st.msgTipo = tipo || 'info';
        render();
        clearTimeout(avisoTimer);
        if (st.msg && st.msgTipo !== 'danger') avisoTimer = setTimeout(function () { st.msg = ''; render(); }, 9000);
    }

    async function refrescar() {
        if (st.cargando) return;
        st.cargando = true;
        try { await cargar(); } catch (e) { st.disponible = false; st.error = e; }
        st.cargando = false;
        render();
    }

    // ---------- acciones de la barra ----------
    async function crearTurno(prev, sinEntrega) {
        var sb = await getClient();
        var k = st.k;
        var ins = await sb.from(T_TURNOS).insert({
            fecha: k.fecha, turno: k.turno, estado: 'ABIERTO', supervisores: [yo()],
            turno_anterior_id: prev ? prev.id : null, sin_entrega: !!sinEntrega
        }).select().single();
        if (ins.error && ins.error.code === '23505') {
            // Otro supervisor lo inició al mismo tiempo: se une a ese turno.
            await cargar();
            if (st.actual) return unirme(st.actual);
        }
        if (ins.error) throw ins.error;
        return ins.data;
    }

    async function unirme(t) {
        var sb = await getClient();
        var fr = await sb.from(T_TURNOS).select('*').eq('id', t.id).single();
        if (fr.error) throw fr.error;
        if (soyDe(fr.data)) return fr.data;
        var lista = (fr.data.supervisores || []).concat([yo()]);
        var up = await sb.from(T_TURNOS).update({ supervisores: lista }).eq('id', t.id).select().single();
        if (up.error) throw up.error;
        return up.data;
    }

    async function accion(act) {
        try {
            if (act === 'lista') return abrirLista();
            if (act === 'entregar' && st.mio) return abrirTarjeta(st.mio.id, 'entregar');
            if (act === 'recibir' && st.anterior) return abrirTarjeta(st.anterior.id, 'recibir');
            if (act === 'iniciar') {
                var sin = !!st.anterior;
                var ok = await confirmar({
                    titulo: sin ? 'Iniciar sin recibir el turno' : 'Iniciar el turno ' + nombreTurno(st.k.turno),
                    texto: sin ? 'El turno ' + nombreTurno(st.anterior.turno) + ' aún no entrega su tarjeta. Tu turno quedará marcado como <b>iniciado sin entrega</b>; ellos pueden firmar y entregar después.'
                        : 'Se abre la tarjeta de novedades del turno ' + nombreTurno(st.k.turno) + ' ' + fmtFecha(st.k.fecha) + ' a tu nombre.',
                    si: 'Iniciar turno'
                });
                if (!ok) return;
                await crearTurno(st.anterior, sin);
                aviso('<i class="fas fa-check-circle me-1"></i>Turno iniciado. Al terminar, usa <b>Entregar turno</b>.', 'success');
            } else if (act === 'unirme' && st.actual) {
                await unirme(st.actual);
                aviso('<i class="fas fa-check-circle me-1"></i>Te uniste al turno: firmarás la tarjeta como supervisor saliente.', 'success');
            }
            await refrescar();
        } catch (e) {
            aviso('No se pudo completar: ' + errTexto(e), 'danger');
        }
    }

    // ---------- tarjeta: contenido ----------
    function catalogo() { return window.setpCatalogo || null; }
    function modTexto(m) { return String(m || '').replace(/^m[oó]dulo\s+/i, '').trim(); }
    function nivTexto(n) { var x = parseFloat(String(n || '').replace(/^nivel\s*/i, '')); return isNaN(x) ? String(n || '') : String(x); }
    function sistemaTexto(h) {
        var cat = catalogo();
        if (h.item) return h.item;
        if (h.etiqueta && cat && cat.etiquetaTexto) return cat.etiquetaTexto(h.etiqueta);
        return '';
    }
    function areaTexto(h) {
        var cat = catalogo();
        var key = cat && cat.areaDe ? cat.areaDe(h) : null;
        var a = key && cat.area ? cat.area(key) : null;
        return a ? a.corto : 'A consideración';
    }
    function filaGen(h) {
        return { hid: h.id, no: h.folio || '', modulo: modTexto(h.modulo), nivel: nivTexto(h.nivel), fecha: fmtFecha(h.fecha_reporte),
            sistema: sistemaTexto(h), observacion: h.descripcion || '', area: areaTexto(h), imagen: h.evidencia_url || '' };
    }
    function filaSol(h) {
        var f = filaGen(h);
        delete f.imagen;
        f.acciones = h.solucion || '';
        f.fecha_sol = fmtFecha(h.fecha_solucion);
        return f;
    }
    function listaVacia() { return LISTA.map(function (d) { return { d: d, opn: '', fs: '', otros: '', obs: '' }; }); }

    async function hallazgosDelTurno(t) {
        var sb = await getClient();
        var w = ventana(t);
        var g = await sb.from(T_HALLAZGOS).select('*').gte('created_at', w.ini.toISOString()).lt('created_at', w.fin.toISOString()).order('created_at', { ascending: true });
        if (g.error) throw g.error;
        var s = await sb.from(T_HALLAZGOS).select('*').eq('estatus', 'SOLUCIONADO').gte('fecha_solucion', t.fecha).lte('fecha_solucion', ymd(w.fin)).order('fecha_solucion', { ascending: true });
        if (s.error) throw s.error;
        return {
            generados: (g.data || []).filter(function (h) { return !h.duplicado_de; }).map(filaGen),
            solucionados: (s.data || []).filter(function (h) { return !h.duplicado_de && dentro(h.confirmado_en, w, true); }).map(filaSol)
        };
    }

    async function construir(t) {
        var tablas = await hallazgosDelTurno(t);
        var pend = [];
        if (t.turno_anterior_id) {
            var sb = await getClient();
            var a = await sb.from(T_TURNOS).select('contenido').eq('id', t.turno_anterior_id).maybeSingle();
            if (a.data && a.data.contenido && Array.isArray(a.data.contenido.pendientes)) pend = a.data.contenido.pendientes.slice();
        }
        return { generados: tablas.generados, solucionados: tablas.solucionados, actividades: [], pendientes: pend, lista: listaVacia(), hora_lista: t.turno === 'NOCTURNO' ? '19:00' : '07:00' };
    }

    // ---------- tarjeta: hojas ----------
    function celda(path, valor, extra) {
        var ed = tj && tj.editable;
        return '<td' + (extra || '') + (ed ? ' class="e" contenteditable="plaintext-only" data-k="' + path + '"' : '') + '>' + esc(valor) + '</td>';
    }
    function quitar(lista, i) {
        return tj && tj.editable ? '<td class="st-del"><button type="button" data-tj="del" data-lista="' + lista + '" data-i="' + i + '" title="Quitar renglón">×</button></td>' : '';
    }
    function agregar(act, txt) {
        return tj && tj.editable ? '<button type="button" class="st-add" data-tj="' + act + '"><i class="fas fa-plus"></i>' + txt + '</button>' : '';
    }

    function hoja1(t, c) {
        var ed = tj && tj.editable;
        var gen = c.generados.map(function (r, i) {
            var p = 'generados.' + i + '.';
            return '<tr>' + celda(p + 'no', r.no) + celda(p + 'modulo', r.modulo) + celda(p + 'nivel', r.nivel) + celda(p + 'fecha', r.fecha) + celda(p + 'sistema', r.sistema) +
                celda(p + 'observacion', r.observacion) + celda(p + 'area', r.area) +
                '<td class="img">' + (r.imagen ? '<img src="' + esc(r.imagen) + '" alt="">' : '') + '</td>' + quitar('generados', i) + '</tr>';
        }).join('') || '<tr><td colspan="8" class="st-vacio">Sin reportes en el turno.</td></tr>';
        var sol = c.solucionados.map(function (r, i) {
            var p = 'solucionados.' + i + '.';
            return '<tr>' + celda(p + 'no', r.no) + celda(p + 'modulo', r.modulo) + celda(p + 'nivel', r.nivel) + celda(p + 'fecha', r.fecha) + celda(p + 'sistema', r.sistema) +
                celda(p + 'observacion', r.observacion) + celda(p + 'area', r.area) + celda(p + 'acciones', r.acciones) + celda(p + 'fecha_sol', r.fecha_sol) + quitar('solucionados', i) + '</tr>';
        }).join('') || '<tr><td colspan="9" class="st-vacio">Sin reportes solucionados en el turno.</td></tr>';
        var thDel = ed ? '<th class="st-del"></th>' : '';
        return '<div class="st-hoja' + (ed ? ' editando' : '') + '" data-hoja="1">' +
            '<table class="st-enc"><tr><td class="logo" rowspan="4"><img src="images/aifa-logo.png" alt="AIFA"></td><td class="c">FORMATO DE REPORTE.</td><td class="cod">' + CODIGO + '</td></tr>' +
            '<tr><td class="c" rowspan="3">Supervisión del Edificio Terminal de Pasajeros.</td><td class="k">Fecha:' + fmtFecha(t.fecha) + '.</td></tr>' +
            '<tr><td class="k">Versión: 1/a.</td></tr><tr><td class="k">Página: 1/2</td></tr></table>' +
            '<table class="st-enc" style="border-top:0"><tr><td style="font-weight:700;width:52%">Unidad Admtva:<br>Subdirección de Seguridad Operacional.</td><td style="font-weight:700">Área Responsable:<br>Supervisión de Edificio Terminal.</td></tr></table>' +
            '<div class="st-anexo">ANEXO-01.</div>' +
            '<p class="st-p"><b>d) Formato e instructivos:</b> Informe de sistemas de comunicación, equipos electromecánicos, mantenimiento, servicios, daños en infraestructura, atención a usuarios y pasajeros, coordinaciones con distintas áreas, me permito informar a esa superioridad, las novedades del turno ' +
            nombreTurno(t.turno).toLowerCase() + ' (' + horario(t.turno) + '), en relación con los recorridos de supervisión realizados dentro del Edificio Terminal de Pasajeros del ' + fechaLarga(t.fecha) + ', detectándose lo siguiente:</p>' +
            '<div class="st-sub-t">Reportes generados durante el turno.</div>' +
            '<table class="st-tab"><tr><th>No.</th><th>Módulo</th><th>Nivel</th><th>Fecha del reporte</th><th>Sistema, Equipo, Servicio o daños en Infraestructura</th><th>Observación</th><th>Supervisor o área que recibió el reporte</th><th>Imagen</th>' + thDel + '</tr>' + gen + '</table>' +
            agregar('add-gen', 'Agregar reporte') +
            '<div class="st-sub-t">Reportes solucionados durante el turno.</div>' +
            '<table class="st-tab"><tr><th>No.</th><th>Módulo</th><th>Nivel</th><th>Fecha del reporte.</th><th>Sistema, equipo, servicio o daños en infraestructura.</th><th>Observación.</th><th>Supervisor o área que recibió el reporte.</th><th>Acciones realizadas.</th><th>Fecha de la solución del reporte.</th>' + thDel + '</tr>' + sol + '</table>' +
            agregar('add-sol', 'Agregar reporte solucionado') +
            '<span class="st-numpag">Hoja 1 de 3</span></div>';
    }

    function lista(nombre, items) {
        var ed = tj && tj.editable;
        return '<ol class="st-lista">' + items.map(function (a, i) {
            return '<li><span' + (ed ? ' class="e" contenteditable="plaintext-only" data-k="' + nombre + '.' + i + '"' : '') + '>' + esc(a) + '</span>' +
                (ed ? '<button type="button" class="st-del-li" data-tj="del" data-lista="' + nombre + '" data-i="' + i + '" title="Quitar">×</button>' : '') + '</li>';
        }).join('') + '</ol>';
    }

    function firmaDe(rol, nombre) {
        return (tj.firmas || []).find(function (f) { return f.rol === rol && (!nombre || norm(f.nombre) === norm(nombre)); }) || null;
    }
    function metaFirma(f) { return 'Firmó el ' + fmtFechaIso(f.firmado_en) + ' a las ' + fmtHora(f.firmado_en) + ' hrs'; }

    function cajaFirma(rol, nombre, pad, meta) {
        return '<div class="st-firma"><div>Supervisor ' + rol + ':</div><div>' + CARGO + '</div>' + pad +
            '<div class="nom">' + esc(nombre) + '</div>' + (meta ? '<div class="meta">' + meta + '</div>' : '') + '</div>';
    }

    function firmasHoja2(t) {
        var abierta = !tj.imprimiendo && t.estado === 'ABIERTO' && tj.modo === 'entregar' && puedeActuar();
        var sal = (t.supervisores || []).map(function (s, i) {
            var f = firmaDe('SALIENTE', s.nombre);
            if (f) return cajaFirma('Saliente', s.nombre, '<div class="pad"><img src="' + esc(f.firma) + '" alt="Firma"></div>', metaFirma(f));
            if (abierta) {
                return cajaFirma('Saliente', s.nombre, '<div class="pad espera"><span>' + (esYo(s) ? 'Tu firma' : 'Falta su firma') + '</span>' +
                    '<button type="button" class="btn-mini' + (esYo(s) ? ' yo' : '') + '" data-tj="firmar" data-i="' + i + '">' + (esYo(s) ? 'Firmar' : 'Firmar en este dispositivo') + '</button></div>');
            }
            return cajaFirma('Saliente', s.nombre, '<div class="pad espera"><span>Sin firma</span></div>');
        }).join('');
        var fe = firmaDe('ENTRANTE');
        var ent;
        if (fe) ent = cajaFirma('Entrante', fe.nombre, '<div class="pad"><img src="' + esc(fe.firma) + '" alt="Firma"></div>', metaFirma(fe));
        else if (!tj.imprimiendo && tj.modo === 'recibir' && t.estado === 'ENTREGADO' && puedeActuar()) {
            ent = cajaFirma('Entrante', nombreSesion(), '<div class="pad espera"><span>Tu firma al recibir</span><button type="button" class="btn-mini yo" data-tj="firmar" data-i="entrante">Firmar</button></div>');
        } else ent = cajaFirma('Entrante', '—', '<div class="pad espera"><span>Firma al recibir el turno</span></div>');
        return sal + ent;
    }

    function firmasHoja3(t) {
        return (t.supervisores || []).map(function (s) {
            var f = firmaDe('SALIENTE', s.nombre);
            return f ? cajaFirma('Saliente', s.nombre, '<div class="pad"><img src="' + esc(f.firma) + '" alt="Firma"></div>', metaFirma(f))
                : cajaFirma('Saliente', s.nombre, '<div class="pad junto">Se coloca sola al firmar la hoja 2</div>');
        }).join('');
    }

    function sello(t) {
        var sal = (tj.firmas || []).filter(function (f) { return f.rol === 'SALIENTE'; });
        if (!sal.length || !t.codigo) return '';
        var ent = firmaDe('ENTRANTE');
        var q = function (f) { return esc(f.nombre) + ' (' + fmtFechaIso(f.firmado_en) + ' ' + fmtHora(f.firmado_en) + ')'; };
        return '<div class="st-sello"><i class="fas fa-shield-halved"></i><div><b>Firmado electrónicamente en el Portal de Operaciones AIFA.</b> ' +
            (sal.length > 1 ? 'Salientes: ' : 'Saliente: ') + sal.map(q).join(', ') + (ent ? ' · Entrante: ' + q(ent) : '') +
            ' · Horas del servidor · Código de verificación <b>' + esc(t.codigo) + (t.hash ? ' · ' + esc(t.hash.slice(0, 4).toUpperCase() + '-' + t.hash.slice(4, 8).toUpperCase()) : '') + '</b></div></div>';
    }

    function hoja2(t, c) {
        var ed = tj && tj.editable;
        return '<div class="st-hoja h2' + (ed ? ' editando' : '') + '" data-hoja="2">' +
            '<div class="st-bloque"><div class="st-h2t">Actividades, coordinaciones y eventos relevantes durante el turno:</div>' + lista('actividades', c.actividades) + agregar('add-act', 'Agregar actividad') +
            '<div class="st-h2t">Pendientes:</div>' + lista('pendientes', c.pendientes) + agregar('add-pen', 'Agregar pendiente') + '</div>' +
            '<div class="st-firmas">' + firmasHoja2(t) + '</div>' + sello(t) +
            '<span class="st-numpag">Hoja 2 de 3</span></div>';
    }

    function hoja3(t, c) {
        var ed = tj && tj.editable;
        var filas = (c.lista || listaVacia()).map(function (r, i) {
            var p = 'lista.' + i + '.';
            var chk = function (k) { return '<td class="chk' + (ed ? ' e' : '') + '"' + (ed ? ' data-tj="chk" data-k="' + p + k + '"' : '') + '>' + (r[k] ? '✓' : '') + '</td>'; };
            return '<tr><td>' + esc(r.d) + '</td>' + chk('opn') + chk('fs') + chk('otros') + celda(p + 'obs', r.obs, ' style="width:48%"') + '</tr>';
        }).join('');
        return '<div class="st-hoja h3' + (ed ? ' editando' : '') + '" data-hoja="3">' +
            '<table class="st-lv-enc"><tr><td style="width:34%;text-align:center;border-right:0"><img src="images/aifa-logo.png" alt="AIFA" style="width:130px"></td>' +
            '<td class="der" style="border-left:0">SUBDIRECCIÓN DE SEGURIDAD OPERACIONAL.<br>GERENCIA DE OPERACIONES DE EDIFICIO TERMINAL.<br>SUPERVISIÓN DEL EDIFICIO TERMINAL DE PASAJEROS.</td></tr></table>' +
            '<div class="st-lv-banda"></div>' +
            '<table class="st-lv-info"><tr><td style="width:34%;border-top:0">FECHA: ' + fmtFecha(t.fecha) + '<br>HORA: ' + esc(c.hora_lista || '07:00') + ' hrs</td>' +
            '<td class="obj" style="border-top:0">OBJETIVO: Supervisar la Operatividad del Edificio Terminal de Pasajeros a través de recorridos, verificando el estado operativo de equipos electromecánicos, pantallas de información, sistemas de iluminación e hidrosanitario detectar de manera proactiva cualquier anomalía o evento inesperado, informando a las áreas correspondientes y registrar el estado de los equipos.</td></tr></table>' +
            '<table class="st-lv"><tr><td class="tit" colspan="5">LISTA DE VERIFICACIÓN</td></tr>' +
            '<tr><th>Descripción</th><th>En<br>Opn.</th><th>F/S por<br>manto.</th><th>Otros</th><th>Observaciones</th></tr>' + filas + '</table>' +
            '<div class="st-firmas dos">' + firmasHoja3(t) + '</div>' +
            '<span class="st-numpag">Hoja 3 de 3</span></div>';
    }

    function hojas() {
        var t = tj.row, c = tj.contenido;
        return hoja1(t, c) + hoja2(t, c) + hoja3(t, c);
    }

    // ---------- tarjeta: ventana ----------
    async function abrirTarjeta(id, modo) {
        var sb = await getClient();
        var r = await sb.from(T_TURNOS).select('*').eq('id', id).single();
        if (r.error) throw r.error;
        var f = await sb.from(T_FIRMAS).select('*').eq('turno_id', id).order('firmado_en', { ascending: true });
        if (f.error) throw f.error;
        var t = r.data;
        // Desde "Tarjetas": quien no es del turno puede recibirlo; los del turno, entregarlo.
        if (modo === 'ver' && puedeActuar()) {
            if (t.estado === 'ENTREGADO' && !soyDe(t)) modo = 'recibir';
            else if (t.estado === 'ABIERTO' && soyDe(t)) modo = 'entregar';
        }
        var contenido = t.contenido;
        if (!contenido && modo === 'entregar') contenido = await construir(t);
        if (!contenido) contenido = { generados: [], solucionados: [], actividades: [], pendientes: [], lista: listaVacia(), hora_lista: '07:00' };
        tj = { row: t, contenido: clonar(contenido), firmas: f.data || [], modo: modo, sucio: !t.contenido && modo === 'entregar', el: null };
        tj.editable = modo === 'entregar' && !t.bloqueado && t.estado === 'ABIERTO' && puedeActuar();
        pintarTarjeta(true);
    }

    function pasos(t) {
        var p1 = 'ok';
        var p2 = t.estado === 'ABIERTO' ? 'on' : 'ok';
        var p3 = t.estado === 'RECIBIDO' ? 'ok' : t.estado === 'ENTREGADO' ? 'on' : '';
        return '<div class="st-steps"><span class="st-step ' + p1 + '">1 · Revisar</span><span class="st-step ' + p2 + '">2 · Firmas salientes</span><span class="st-step ' + p3 + '">3 · Firma entrante</span></div>';
    }

    function pie(t) {
        var b = '';
        var nota = '';
        var yoFirme = (t.supervisores || []).some(function (s) { return esYo(s) && firmaDe('SALIENTE', s.nombre); });
        if (tj.modo === 'entregar' && t.estado === 'ABIERTO' && puedeActuar()) {
            if (tj.editable) {
                nota = '<i class="fas fa-pen me-1"></i>Se llena sola con el turno. Revisa y corrige lo que haga falta antes de firmar.';
                b += '<button type="button" class="st-b st-no" data-tj="actualizar" title="Vuelve a traer los hallazgos del turno"><i class="fas fa-rotate"></i>Actualizar hallazgos</button>' +
                    '<button type="button" class="st-b st-no" data-tj="guardar"><i class="fas fa-floppy-disk"></i>Guardar</button>';
            } else nota = '<i class="fas fa-lock me-1"></i>Ya firmada: el contenido no se puede cambiar.';
            b += '<button type="button" class="st-b st-si warn" data-tj="entregar"><i class="fas fa-file-signature"></i>' + (yoFirme ? 'Entregar turno' : 'Firmar y entregar turno') + '</button>';
        } else if (tj.modo === 'recibir' && t.estado === 'ENTREGADO' && puedeActuar()) {
            nota = '<i class="fas fa-lock me-1"></i>Firmada por el turno saliente: el contenido ya no se puede cambiar.';
            b += '<button type="button" class="st-b st-si" data-tj="recibir"><i class="fas fa-check"></i>Firmar y recibir turno</button>';
        } else {
            nota = t.estado === 'RECIBIDO' ? '<i class="fas fa-circle-check me-1" style="color:#34d399"></i>Turno entregado y recibido. La tarjeta quedó cerrada.'
                : t.estado === 'ENTREGADO' ? '<i class="fas fa-hourglass-half me-1"></i>Entregada; falta la firma del supervisor entrante.'
                : '<i class="fas fa-hourglass-half me-1"></i>Turno en curso.';
        }
        return '<span class="st-nota">' + nota + '</span>' +
            '<button type="button" class="st-b st-no" data-tj="imprimir"><i class="fas fa-print"></i>Imprimir / PDF</button>' + b +
            '<button type="button" class="st-b st-no" data-tj="cerrar">Cerrar</button>';
    }

    function pintarTarjeta(nuevo) {
        var t = tj.row;
        var kicker = (tj.modo === 'entregar' ? 'Entrega de turno · ' : tj.modo === 'recibir' ? 'Inicio de turno · recibes el ' : 'Tarjeta de novedades · ') + nombreTurno(t.turno) + ' ' + fmtFecha(t.fecha);
        var titulo = tj.modo === 'recibir' ? 'Recibir el turno · ' + CODIGO : 'Tarjeta de novedades ' + CODIGO;
        var icono = tj.modo === 'entregar' ? ['fa-file-signature', 'rgba(245,158,11,.15)', '#fbbf24'] : tj.modo === 'recibir' ? ['fa-right-to-bracket', 'rgba(77,171,247,.15)', '#4dabf7'] : ['fa-file-circle-check', 'rgba(16,185,129,.15)', '#34d399'];
        var barra = tj.editable ? '<div class="st-ebar"><i class="fas fa-pen-to-square"></i><span><b>Modo edición:</b> toca cualquier dato para corregirlo. Todo se puede modificar hasta que firmes.</span></div>' : '';
        var html = '<div class="st-card" role="dialog" aria-modal="true" aria-label="' + esc(titulo) + '">' +
            '<div class="st-head"><div class="st-hico" style="background:' + icono[1] + ';color:' + icono[2] + '"><i class="fas ' + icono[0] + '"></i></div>' +
            '<div><div class="st-kicker">' + esc(kicker) + '</div><h3 class="st-title">' + esc(titulo) + '</h3></div>' + pasos(t) + '</div>' +
            '<div class="st-body">' + barra + hojas() + '</div>' +
            '<div class="st-foot">' + pie(t) + '</div></div>';
        if (nuevo || !tj.el) {
            cerrarModal();
            tj.el = document.createElement('div');
            tj.el.className = 'st-modal';
            document.body.appendChild(tj.el);
            document.body.classList.add('st-sin-scroll');
            bindTarjeta(tj.el);
        }
        var body = tj.el.querySelector('.st-body');
        var top = body ? body.scrollTop : 0;
        tj.el.innerHTML = html;
        tj.el.querySelector('.st-body').scrollTop = nuevo ? 0 : top;
    }

    function cerrarModal() {
        document.querySelectorAll('.st-modal').forEach(function (m) { m.remove(); });
        document.body.classList.remove('st-sin-scroll');
    }

    function fijar(path, valor) {
        var p = path.split('.');
        var o = tj.contenido;
        for (var i = 0; i < p.length - 1; i++) o = o[p[i]];
        o[p[p.length - 1]] = valor;
        tj.sucio = true;
    }
    function leer(path) {
        var p = path.split('.');
        var o = tj.contenido;
        for (var i = 0; i < p.length; i++) { if (o == null) return ''; o = o[p[i]]; }
        return o;
    }

    function bindTarjeta(el) {
        el.addEventListener('input', function (e) {
            var c = e.target.closest('[data-k][contenteditable]');
            if (c && tj && tj.editable) fijar(c.getAttribute('data-k'), c.innerText.replace(/\s+\n/g, '\n').trim());
        });
        el.addEventListener('click', function (e) {
            var b = e.target.closest('[data-tj]');
            if (!b || !tj) return;
            var a = b.getAttribute('data-tj');
            tarjetaAccion(a, b).catch(function (err) { alerta('No se pudo completar: ' + errTexto(err)); });
        });
    }

    async function tarjetaAccion(a, b) {
        var c = tj.contenido;
        if (a === 'cerrar') {
            if (tj.editable && tj.sucio) await guardar(true);
            tj = null;
            cerrarModal();
            return refrescar();
        }
        if (a === 'imprimir') return imprimir();
        if (a === 'chk' && tj.editable) {
            var k = b.getAttribute('data-k');
            fijar(k, leer(k) ? '' : '✓');
            b.textContent = leer(k) ? '✓' : '';
            return;
        }
        if (a === 'add-gen' || a === 'add-sol') {
            var nueva = { hid: null, no: '', modulo: '', nivel: '', fecha: fmtFecha(tj.row.fecha), sistema: '', observacion: '', area: '' };
            if (a === 'add-gen') { nueva.imagen = ''; c.generados.push(nueva); } else { nueva.acciones = ''; nueva.fecha_sol = fmtFecha(tj.row.fecha); c.solucionados.push(nueva); }
            tj.sucio = true;
            return pintarTarjeta(false);
        }
        if (a === 'add-act' || a === 'add-pen') {
            (a === 'add-act' ? c.actividades : c.pendientes).push('');
            tj.sucio = true;
            pintarTarjeta(false);
            var ul = tj.el.querySelectorAll('[data-hoja="2"] .st-lista')[a === 'add-act' ? 0 : 1];
            var ult = ul && ul.querySelector('li:last-child [contenteditable]');
            if (ult) ult.focus();
            return;
        }
        if (a === 'del' && tj.editable) {
            c[b.getAttribute('data-lista')].splice(Number(b.getAttribute('data-i')), 1);
            tj.sucio = true;
            return pintarTarjeta(false);
        }
        if (a === 'guardar') return guardar(false);
        if (a === 'actualizar') {
            var ok = await confirmar({ titulo: 'Actualizar hallazgos', texto: 'Se vuelven a traer los <b>reportes generados y solucionados</b> del turno. Lo que corregiste en esas dos tablas se reemplaza; actividades, pendientes y lista de verificación se quedan.', si: 'Actualizar' });
            if (!ok) return;
            var tablas = await hallazgosDelTurno(tj.row);
            c.generados = tablas.generados;
            c.solucionados = tablas.solucionados;
            tj.sucio = true;
            return pintarTarjeta(false);
        }
        if (a === 'firmar') {
            var i = b.getAttribute('data-i');
            return i === 'entrante' ? recibir() : firmarSaliente(Number(i));
        }
        if (a === 'entregar') return entregar();
        if (a === 'recibir') return recibir();
    }

    async function guardar(silencio) {
        if (!tj || !tj.editable) return;
        var sb = await getClient();
        var up = await sb.from(T_TURNOS).update({ contenido: tj.contenido }).eq('id', tj.row.id).select().single();
        if (up.error) throw up.error;
        tj.row = up.data;
        tj.sucio = false;
        if (!silencio) {
            var n = tj.el.querySelector('.st-nota');
            if (n) n.innerHTML = '<i class="fas fa-check-circle me-1" style="color:#34d399"></i>Guardado. Puedes seguir corrigiendo hasta firmar.';
        }
    }

    async function sha256(txt) {
        try {
            var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
            return Array.prototype.map.call(new Uint8Array(buf), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
        } catch (_) { return ''; }
    }

    // Primera firma de saliente: se guarda el contenido, su huella y el código; queda bloqueado.
    async function bloquear() {
        var t = tj.row;
        if (t.bloqueado) return;
        var sb = await getClient();
        var hash = await sha256(JSON.stringify(tj.contenido));
        var codigo = CODIGO + '-' + t.fecha.slice(2, 4) + t.fecha.slice(5, 7) + t.fecha.slice(8, 10) + '-' + (t.turno === 'NOCTURNO' ? 'N' : 'D');
        var up = await sb.from(T_TURNOS).update({ contenido: tj.contenido, bloqueado: true, hash: hash || null, codigo: codigo }).eq('id', t.id).select().single();
        if (up.error) throw up.error;
        tj.row = up.data;
        tj.editable = false;
        tj.sucio = false;
    }

    async function firmarSaliente(i) {
        var s = (tj.row.supervisores || [])[i];
        if (!s || firmaDe('SALIENTE', s.nombre)) return false;
        if (!tj.row.bloqueado) {
            var ok = await confirmar({ titulo: 'Firmar la tarjeta', texto: 'Al firmar, la tarjeta <b>queda bloqueada</b>: ya no se podrá modificar. Revisa las tres hojas antes de continuar.', si: 'Revisada, firmar' });
            if (!ok) return false;
        }
        var png = await padFirma({ kicker: 'Entrega de turno · ' + CODIGO, titulo: 'Firma del supervisor saliente', nombre: s.nombre });
        if (!png) return false;
        await bloquear();
        var sb = await getClient();
        var ins = await sb.from(T_FIRMAS).insert({ turno_id: tj.row.id, rol: 'SALIENTE', nombre: s.nombre, no_empleado: s.no_empleado || null, firma: png }).select().single();
        if (ins.error) throw ins.error;
        tj.firmas.push(ins.data);
        pintarTarjeta(false);
        return true;
    }

    async function entregar() {
        var t = tj.row;
        var mia = (t.supervisores || []).findIndex(esYo);
        if (mia >= 0 && !firmaDe('SALIENTE', t.supervisores[mia].nombre)) {
            var firmo = await firmarSaliente(mia);
            if (!firmo) return;
        }
        if (!(tj.firmas || []).some(function (f) { return f.rol === 'SALIENTE'; })) return alerta('Falta al menos una firma de supervisor saliente.');
        var faltan = (t.supervisores || []).filter(function (s) { return !firmaDe('SALIENTE', s.nombre); }).map(function (s) { return s.nombre; });
        var ok = await confirmar({
            titulo: 'Entregar el turno ' + nombreTurno(t.turno),
            texto: (faltan.length ? 'Falta la firma de <b>' + esc(faltan.join(' y ')) + '</b>. Si entregas ahora, su recuadro queda sin firma.<br><br>' : '') +
                'La tarjeta pasa al turno siguiente para que la firme el supervisor entrante. La hora de entrega la pone el sistema.',
            si: 'Entregar turno', warn: true
        });
        if (!ok) return;
        var sb = await getClient();
        var up = await sb.from(T_TURNOS).update({ estado: 'ENTREGADO' }).eq('id', t.id).select().single();
        if (up.error) throw up.error;
        tj = null;
        cerrarModal();
        aviso('<i class="fas fa-check-circle me-1"></i>Turno entregado. La tarjeta queda en <b>Tarjetas</b> hasta que la firme el supervisor entrante.', 'success');
        await refrescar();
    }

    async function recibir() {
        var t = tj.row;
        if (t.estado !== 'ENTREGADO' || firmaDe('ENTRANTE')) return;
        var me = yo();
        var png = await padFirma({ kicker: 'Inicio de turno · ' + CODIGO, titulo: 'Firma del supervisor entrante', nombre: me.nombre });
        if (!png) return;
        var sb = await getClient();
        var ins = await sb.from(T_FIRMAS).insert({ turno_id: t.id, rol: 'ENTRANTE', nombre: me.nombre, no_empleado: me.no_empleado, firma: png }).select().single();
        if (ins.error) throw ins.error;
        tj.firmas.push(ins.data);
        var up = await sb.from(T_TURNOS).update({ estado: 'RECIBIDO' }).eq('id', t.id).select().single();
        if (up.error) throw up.error;
        // Si es el turno anterior al actual y aún no hay turno, se inicia a su nombre.
        await cargar();
        var inicio = '';
        if (!st.mio && !st.actual && st.anterior && st.anterior.id === t.id) {
            await crearTurno(t, false);
            inicio = ' Tu turno ' + nombreTurno(st.k.turno) + ' quedó iniciado.';
        }
        tj = null;
        cerrarModal();
        aviso('<i class="fas fa-check-circle me-1"></i>Turno recibido y firmado.' + inicio, 'success');
        await refrescar();
    }

    // ---------- impresión ----------
    function imprimir() {
        var antes = tj.editable;
        tj.editable = false;
        tj.imprimiendo = true;
        var cuerpo = hojas();
        tj.editable = antes;
        tj.imprimiendo = false;
        var w = window.open('', '_blank');
        if (!w) return alerta('El navegador bloqueó la ventana de impresión. Permite las ventanas emergentes para este sitio.');
        var base = location.href.replace(/[#?].*$/, '').replace(/[^/]*$/, '');
        w.document.write('<!doctype html><html lang="es"><head><meta charset="utf-8"><base href="' + esc(base) + '"><title>' + CODIGO + ' ' + nombreTurno(tj.row.turno) + ' ' + fmtFecha(tj.row.fecha) + '</title>' +
            '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css">' +
            '<style>' + CSS_HOJA + CSS_IMPRESION + '</style></head><body class="st-impresion">' + cuerpo +
            '<script>window.onload=function(){setTimeout(function(){window.print();},300);};<\/script></body></html>');
        w.document.close();
    }

    // ---------- lista de tarjetas ----------
    async function abrirLista() {
        var sb = await getClient();
        var r = await sb.from(T_TURNOS).select('id, fecha, turno, estado, supervisores, sin_entrega, created_at').order('fecha', { ascending: false }).limit(60);
        if (r.error) throw r.error;
        var filas = (r.data || []).sort(function (a, b) { return orden(b) < orden(a) ? -1 : 1; });
        var ids = filas.map(function (t) { return t.id; });
        var ent = {};
        if (ids.length) {
            var f = await sb.from(T_FIRMAS).select('turno_id, rol, nombre').in('turno_id', ids).eq('rol', 'ENTRANTE');
            (f.data || []).forEach(function (x) { ent[x.turno_id] = x.nombre; });
        }
        var badge = function (e) {
            return e === 'RECIBIDO' ? '<span class="st-badge st-b-ok">Recibida</span>' : e === 'ENTREGADO' ? '<span class="st-badge st-b-warn">Entregada · falta entrante</span>' : '<span class="st-badge st-b-gris">En curso</span>';
        };
        var body = filas.length ? '<table class="table table-sm st-tlist"><thead><tr><th>Fecha</th><th>Turno</th><th>Salientes</th><th>Entrante</th><th>Estado</th><th></th></tr></thead><tbody>' +
            filas.map(function (t) {
                return '<tr><td>' + fmtFecha(t.fecha) + '</td><td>' + nombreTurno(t.turno) + '</td><td>' + esc(nombres(t)) + (t.sin_entrega ? '<div class="st-sub small">Iniciado sin entrega</div>' : '') + '</td>' +
                    '<td>' + esc(ent[t.id] || '—') + '</td><td>' + badge(t.estado) + '</td>' +
                    '<td class="text-end"><button type="button" class="btn btn-sm btn-outline-primary" data-ver="' + esc(t.id) + '"><i class="fas fa-eye me-1"></i>Ver</button></td></tr>';
            }).join('') + '</tbody></table>' : '<div class="st-sub p-3 text-center">Aún no hay tarjetas de novedades.</div>';
        cerrarModal();
        var el = document.createElement('div');
        el.className = 'st-modal';
        el.innerHTML = '<div class="st-card st-chica"><div class="st-head"><div class="st-hico" style="background:rgba(77,171,247,.15);color:#4dabf7"><i class="fas fa-folder-open"></i></div>' +
            '<div><div class="st-kicker">Supervisión del Edificio Terminal</div><h3 class="st-title">Tarjetas de novedades</h3></div></div>' +
            '<div class="st-body st-body-lista">' + body + '</div><div class="st-foot"><span class="st-nota"></span><button type="button" class="st-b st-no" data-cerrar>Cerrar</button></div></div>';
        document.body.appendChild(el);
        document.body.classList.add('st-sin-scroll');
        el.addEventListener('click', function (e) {
            if (e.target.closest('[data-cerrar]')) return cerrarModal();
            var v = e.target.closest('[data-ver]');
            if (v) abrirTarjeta(v.getAttribute('data-ver'), 'ver').catch(function (err) { alerta('No se pudo abrir: ' + errTexto(err)); });
        });
    }

    // ---------- confirmación y avisos ----------
    function confirmar(o) {
        return new Promise(function (res) {
            var el = document.createElement('div');
            el.className = 'st-modal st-sobre';
            el.innerHTML = '<div class="st-card st-conf"><div class="st-head"><div class="st-hico" style="background:' + (o.warn ? 'rgba(245,158,11,.15);color:#fbbf24' : 'rgba(77,171,247,.15);color:#4dabf7') + '"><i class="fas fa-circle-question"></i></div>' +
                '<div><h3 class="st-title">' + esc(o.titulo) + '</h3></div></div><div class="st-body st-body-conf">' + o.texto + '</div>' +
                '<div class="st-foot"><button type="button" class="st-b st-no" data-r="0">Cancelar</button><button type="button" class="st-b st-si' + (o.warn ? ' warn' : '') + '" data-r="1">' + esc(o.si || 'Aceptar') + '</button></div></div>';
            document.body.appendChild(el);
            el.addEventListener('click', function (e) {
                var b = e.target.closest('[data-r]');
                if (!b) return;
                el.remove();
                res(b.getAttribute('data-r') === '1');
            });
        });
    }
    function alerta(txt) {
        return confirmar({ titulo: 'Aviso', texto: txt, si: 'Entendido' });
    }

    // ---------- firma en la tableta ----------
    function padFirma(o) {
        return new Promise(function (resolve) {
            var el = document.createElement('div');
            el.className = 'st-pad';
            el.innerHTML = '<div class="sheet"><div class="st-kicker">' + esc(o.kicker || '') + '</div><div class="st-pad-t">' + esc(o.titulo) + '</div>' +
                '<div class="lienzo"><canvas aria-label="Recuadro de firma"></canvas><span class="x">✕</span><div class="linea"></div><div class="quien">' + esc(o.nombre) + ' · ' + CARGO + '</div></div>' +
                '<div class="ayuda"><i class="fas fa-hand-pointer me-1"></i>Firma con el dedo o con el lápiz. La firma se guarda con tu usuario y la hora del servidor.</div>' +
                '<div class="acc"><button type="button" class="b0" data-p="cancelar">Cancelar</button><button type="button" class="b1" data-p="borrar"><i class="fas fa-eraser me-1"></i>Borrar</button>' +
                '<button type="button" class="b2" data-p="usar" disabled><i class="fas fa-check me-1"></i>Usar esta firma</button></div></div>';
            document.body.appendChild(el);
            var cv = el.querySelector('canvas');
            var usar = el.querySelector('[data-p="usar"]');
            var g, dpr = Math.max(1, window.devicePixelRatio || 1), vacio = true, dibujando = false, ult = null;
            function tamano() {
                var r = cv.getBoundingClientRect();
                cv.width = Math.round(r.width * dpr);
                cv.height = Math.round(r.height * dpr);
                g = cv.getContext('2d');
                g.setTransform(dpr, 0, 0, dpr, 0, 0);
                g.lineWidth = 2.6; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#1e3a8a'; g.fillStyle = '#1e3a8a';
            }
            tamano();
            function pt(e) { var r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
            cv.addEventListener('pointerdown', function (e) {
                e.preventDefault();
                try { cv.setPointerCapture(e.pointerId); } catch (_) { }
                dibujando = true; ult = pt(e);
                g.beginPath(); g.arc(ult.x, ult.y, 1.3, 0, Math.PI * 2); g.fill();
                vacio = false; usar.disabled = false;
            });
            cv.addEventListener('pointermove', function (e) {
                if (!dibujando) return;
                e.preventDefault();
                var p = pt(e);
                g.beginPath(); g.moveTo(ult.x, ult.y); g.lineTo(p.x, p.y); g.stroke();
                ult = p;
            });
            ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { cv.addEventListener(ev, function () { dibujando = false; }); });
            function fin(v) { window.removeEventListener('resize', tamano); el.remove(); resolve(v); }
            window.addEventListener('resize', tamano);
            el.addEventListener('click', function (e) {
                var b = e.target.closest('[data-p]');
                if (!b) return;
                var p = b.getAttribute('data-p');
                if (p === 'cancelar') fin(null);
                else if (p === 'borrar') { g.clearRect(0, 0, cv.width, cv.height); vacio = true; usar.disabled = true; }
                else if (p === 'usar' && !vacio) fin(recortar(cv));
            });
        });
    }

    // PNG sólo con el trazo (sin el espacio en blanco), máx. 600 px de ancho.
    function recortar(cv) {
        var g = cv.getContext('2d');
        var w = cv.width, h = cv.height, d = g.getImageData(0, 0, w, h).data;
        var x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (var y = 0; y < h; y++) {
            for (var x = 0; x < w; x++) {
                if (d[(y * w + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
            }
        }
        if (x1 < 0) return null;
        var pad = 8;
        x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
        var cw = x1 - x0 + 1, ch = y1 - y0 + 1, k = Math.min(1, 600 / cw);
        var o = document.createElement('canvas');
        o.width = Math.round(cw * k); o.height = Math.round(ch * k);
        o.getContext('2d').drawImage(cv, x0, y0, cw, ch, 0, 0, o.width, o.height);
        return o.toDataURL('image/png');
    }

    // ---------- estilos ----------
    const CSS_BARRA = [
        '.st-bar{display:flex;align-items:center;gap:10px 12px;flex-wrap:wrap;margin:0 8px 10px;padding:9px 12px;border-radius:12px;border:1px solid var(--border-color);background:rgba(77,171,247,.06);font-size:.86rem;color:var(--text-color);}',
        '.st-ico{width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex:none;font-size:.95rem;background:rgba(148,163,184,.15);color:var(--text-muted-color);}',
        '.st-pend .st-ico{background:rgba(245,158,11,.15);color:#f59e0b;}',
        '.st-curso .st-ico{background:rgba(16,185,129,.15);color:#10b981;}',
        '.st-txt{flex:1 1 220px;min-width:0;line-height:1.45;}',
        '.st-sub{color:var(--text-muted-color);}',
        '.st-fuerte{color:var(--text-color);}',
        '.st-badge{display:inline-block;font-size:.68rem;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:2px 8px;border-radius:999px;margin-left:6px;vertical-align:1px;}',
        '.st-b-warn{background:rgba(245,158,11,.16);color:#d97706;}',
        '.st-b-ok{background:rgba(16,185,129,.16);color:#059669;}',
        '.st-b-gris{background:rgba(148,163,184,.18);color:var(--text-muted-color);}',
        'body.dark-mode .st-b-warn{color:#fbbf24;}body.dark-mode .st-b-ok{color:#34d399;}',
        '.st-chip{display:inline-flex;align-items:center;gap:5px;font-size:.78rem;font-weight:700;padding:3px 9px;border-radius:999px;border:1px solid var(--border-color);margin:3px 4px 0 0;white-space:nowrap;}',
        '.st-chip b{font-weight:800;}',
        '.st-btn{flex:none;font-weight:700;}',
        '.st-msg{margin:-4px 8px 10px;padding:7px 12px;border-radius:10px;font-size:.84rem;}',
        '.st-msg-success{background:rgba(16,185,129,.12);color:#059669;}.st-msg-danger{background:rgba(239,68,68,.12);color:#dc2626;}.st-msg-info{background:rgba(77,171,247,.12);color:#2563eb;}',
        'body.dark-mode .st-msg-success{color:#6ee7b7;}body.dark-mode .st-msg-danger{color:#fca5a5;}body.dark-mode .st-msg-info{color:#93c5fd;}',
        '@media (max-width:600px){.st-btn{flex:1 1 auto;}}'
    ].join('');

    const CSS_MODAL = [
        'body.st-sin-scroll{overflow:hidden;}',
        '.st-modal{position:fixed;inset:0;z-index:2000;display:flex;align-items:center;justify-content:center;padding:14px;background:rgba(0,0,0,.6);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);}',
        '.st-modal.st-sobre{z-index:2200;}',
        '.st-card{width:100%;max-width:1160px;height:calc(100vh - 28px);height:calc(100dvh - 28px);display:flex;flex-direction:column;background:var(--card-bg,#1e2739);border:1px solid var(--border-color);border-radius:18px;color:var(--text-color);box-shadow:0 24px 60px rgba(0,0,0,.5);overflow:hidden;}',
        '.st-card.st-chica{max-width:860px;height:auto;max-height:calc(100vh - 28px);}',
        '.st-card.st-conf{max-width:480px;height:auto;}',
        '.st-head{display:flex;align-items:center;gap:12px;padding:12px 18px;border-bottom:1px solid var(--border-color);flex-wrap:wrap;}',
        '.st-hico{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;flex:none;font-size:1.05rem;}',
        '.st-kicker{font-size:.68rem;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--text-muted-color);}',
        '.st-title{font-size:1.05rem;font-weight:800;margin:0;}',
        '.st-steps{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap;}',
        '.st-step{font-size:.74rem;font-weight:700;padding:4px 10px;border-radius:999px;border:1px solid var(--border-color);color:var(--text-muted-color);white-space:nowrap;}',
        '.st-step.ok{color:#059669;border-color:rgba(52,211,153,.4);background:rgba(16,185,129,.1);}',
        'body.dark-mode .st-step.ok{color:#34d399;}',
        '.st-step.on{color:#fff;background:#2563eb;border-color:#2563eb;}',
        '.st-body{flex:1;overflow:auto;padding:16px;background:#4b5563;-webkit-overflow-scrolling:touch;}',
        '.st-body-lista,.st-body-conf{background:transparent;}',
        '.st-body-conf{font-size:.92rem;line-height:1.5;}',
        '.st-foot{display:flex;align-items:center;gap:8px;padding:12px 18px;border-top:1px solid var(--border-color);flex-wrap:wrap;justify-content:flex-end;}',
        '.st-nota{font-size:.8rem;color:var(--text-muted-color);margin-right:auto;}',
        '.st-b{font:inherit;font-size:.88rem;font-weight:700;padding:8px 16px;border-radius:10px;display:inline-flex;align-items:center;gap:7px;cursor:pointer;}',
        '.st-no{background:transparent;color:var(--text-color);border:1px solid rgba(148,163,184,.5);}',
        '.st-si{background:#16a34a;color:#fff;border:1px solid #16a34a;}',
        '.st-si.warn{background:#d97706;border-color:#d97706;}',
        '.st-ebar{position:sticky;top:-16px;z-index:3;max-width:1080px;margin:-16px auto 12px;padding:9px 14px;display:flex;align-items:center;gap:10px;background:#1e3a8a;color:#dbeafe;font-size:.82rem;border-radius:0 0 12px 12px;box-shadow:0 6px 16px rgba(0,0,0,.25);}',
        '.st-ebar b{color:#fff;}',
        '.st-tlist{color:var(--text-color);margin:0;}',
        '.st-tlist th{font-size:.72rem;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted-color);}',
        '.st-tlist td{vertical-align:middle;background:transparent;color:var(--text-color);}',
        '@media (max-width:700px){.st-steps{margin-left:0;}.st-foot .st-b{flex:1 1 auto;justify-content:center;}.st-nota{flex-basis:100%;}}'
    ].join('');

    const CSS_HOJA = [
        '.st-hoja{background:#fff;color:#111;max-width:1080px;margin:0 auto 18px;padding:26px 30px 24px;font-family:"Noto Sans","Segoe UI",Arial,sans-serif;font-size:11.5px;line-height:1.3;box-shadow:0 6px 24px rgba(0,0,0,.35);position:relative;}',
        '.st-hoja.h2{min-height:620px;}',
        '.st-hoja.h3{max-width:820px;padding:30px 34px 26px;font-size:12px;}',
        '.st-numpag{position:absolute;right:14px;bottom:6px;font-size:9.5px;color:#64748b;}',
        '.st-hoja table{width:100%;border-collapse:collapse;}',
        '.st-hoja td,.st-hoja th{border:1px solid #222;padding:3px 6px;vertical-align:middle;}',
        '.st-enc .logo{width:170px;text-align:center;}.st-enc .logo img{width:140px;}',
        '.st-enc .c{text-align:center;font-weight:700;}',
        '.st-enc .cod{background:#d9d9d9;text-align:center;font-weight:700;width:190px;}',
        '.st-enc .k{font-weight:700;width:190px;}',
        '.st-anexo{text-align:center;font-weight:700;margin:2px 0 4px;}',
        '.st-p{text-align:justify;margin:0 0 4px;}',
        '.st-sub-t{font-weight:700;text-align:center;margin:4px 0 0;}',
        '.st-tab th{background:#d9d9d9;text-align:center;font-weight:700;font-size:11px;}',
        '.st-tab td{font-size:11px;text-align:center;}',
        '.st-tab td.img{width:140px;padding:2px;}',
        '.st-tab td.img img{width:128px;height:58px;object-fit:cover;display:block;margin:0 auto;}',
        '.st-vacio{color:#64748b;font-style:italic;}',
        '.st-hoja .st-del{width:26px;border:0 !important;padding:0 0 0 4px;background:transparent !important;}',
        '.st-del button,.st-del-li{border:0;background:#fee2e2;color:#b91c1c;border-radius:6px;width:22px;height:22px;min-height:0;min-width:0;line-height:1;font-weight:700;padding:0;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;}',
        '.st-del-li{margin-left:6px;width:18px;height:18px;font-size:11px;}',
        '.st-hoja.editando .e{background:#eef5ff;box-shadow:inset 0 -2px 0 #93c5fd;cursor:text;outline:none;}',
        '.st-hoja.editando .e:focus{background:#fff;outline:2px solid #2563eb;outline-offset:-2px;box-shadow:none;}',
        '.st-hoja.editando td.chk{cursor:pointer;}',
        '.st-hoja.editando .st-bloque{background:#f5f9ff;box-shadow:inset 0 0 0 1px #bfdbfe;}',
        '.st-hoja.editando .st-lista li span.e{display:inline-block;min-width:60%;padding:0 4px;border-radius:3px;}',
        '.st-add{display:inline-flex;align-items:center;gap:5px;margin:4px 0 2px;font-size:10.5px;font-weight:700;color:#2563eb;border:1px dashed #93c5fd;background:#f8fbff;border-radius:999px;padding:2px 10px;cursor:pointer;}',
        '.st-bloque{padding:4px 6px;border-radius:6px;}',
        '.st-h2t{font-weight:700;margin:0 0 2px 10px;}',
        '.st-lista{margin:0 0 4px;padding-left:22px;}.st-lista li{margin:1px 0;}',
        '.st-firmas{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:24px;margin-top:34px;text-align:center;font-size:10.5px;}',
        '.st-firmas.dos{max-width:560px;margin:46px auto 0;}',
        '.st-firma .pad{height:78px;margin:4px auto 0;max-width:260px;border-radius:10px;display:flex;align-items:center;justify-content:center;}',
        '.st-firma .pad img{max-width:230px;max-height:72px;}',
        '.st-firma .pad.espera{border:2px dashed #cbd5e1;background:#f8fafc;color:#64748b;font-size:10.5px;flex-direction:column;gap:5px;}',
        '.st-firma .pad.junto{border:1px dashed #cbd5e1;background:#f8fafc;color:#64748b;font-size:10px;padding:0 10px;}',
        '.st-firma .btn-mini{font-size:11px;font-weight:700;border:1px solid #2563eb;color:#2563eb;background:#fff;border-radius:999px;padding:4px 12px;cursor:pointer;}',
        '.st-firma .btn-mini.yo{background:#2563eb;color:#fff;}',
        '.st-firma .nom{font-size:11px;}',
        '.st-firma .meta{font-size:9.5px;color:#475569;margin-top:2px;}',
        '.st-sello{margin-top:22px;border:1px solid #94a3b8;border-radius:8px;padding:7px 10px;font-size:9.5px;color:#334155;display:flex;gap:10px;align-items:center;}',
        '.st-sello i{color:#16a34a;font-size:16px;}',
        '.st-lv-enc .der{font-size:10.5px;line-height:1.5;padding:6px 10px;}',
        '.st-lv-banda{height:9px;background:#8eaadb;border:1px solid #222;border-top:0;}',
        '.st-lv-info td{font-size:11px;vertical-align:top;}',
        '.st-lv-info .obj{font-size:9.5px;text-align:justify;}',
        '.st-lv th,.st-lv td{text-align:center;}',
        '.st-lv .tit{background:#b4c6e7;font-weight:700;font-size:13px;}',
        '.st-lv th{font-size:11.5px;}',
        '.st-lv td{height:34px;font-size:11.5px;}',
        '.st-lv td.chk{width:52px;font-size:15px;}'
    ].join('');

    const CSS_IMPRESION = [
        'body.st-impresion{margin:0;background:#fff;}',
        '.st-impresion .st-hoja{box-shadow:none;margin:0 auto;max-width:none;page:hor;break-after:page;}',
        '.st-impresion .st-hoja.h3{page:ver;break-after:auto;}',
        '.st-impresion .st-hoja.h2{min-height:0;}',
        '.st-impresion .st-numpag{display:none;}',
        '@page hor{size:letter landscape;margin:9mm;}',
        '@page ver{size:letter portrait;margin:10mm;}',
        '@media print{.st-hoja td,.st-hoja th{-webkit-print-color-adjust:exact;print-color-adjust:exact;}.st-lv .tit,.st-lv-banda,.st-tab th,.st-enc .cod{-webkit-print-color-adjust:exact;print-color-adjust:exact;}}'
    ].join('');

    const CSS_PAD = [
        '.st-pad{position:fixed;inset:0;z-index:2300;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.55);}',
        '.st-pad .sheet{width:100%;max-width:1000px;background:var(--card-bg,#1e2739);border-radius:20px 20px 0 0;border:1px solid var(--border-color);padding:18px 20px 22px;color:var(--text-color);}',
        '.st-pad-t{font-size:1.25rem;font-weight:800;}',
        '.st-pad .lienzo{background:#fff;border-radius:14px;height:min(330px,45vh);position:relative;margin:12px 0;}',
        '.st-pad canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:crosshair;z-index:2;border-radius:14px;}',
        '.st-pad .linea{position:absolute;left:8%;right:8%;bottom:62px;border-top:2px solid #cbd5e1;}',
        '.st-pad .x{position:absolute;left:8%;bottom:68px;color:#94a3b8;font-size:28px;font-weight:700;}',
        '.st-pad .quien{position:absolute;left:0;right:0;bottom:24px;text-align:center;color:#334155;font-weight:700;font-size:15px;}',
        '.st-pad .ayuda{font-size:.86rem;color:var(--text-muted-color);margin-bottom:12px;}',
        '.st-pad .acc{display:flex;gap:10px;}',
        '.st-pad .acc button{flex:1;font-size:1rem;font-weight:700;padding:13px;border-radius:12px;cursor:pointer;}',
        '.st-pad .b0,.st-pad .b1{background:transparent;color:var(--text-color);border:1px solid rgba(148,163,184,.5);}',
        '.st-pad .b2{background:#2563eb;color:#fff;border:1px solid #2563eb;}',
        '.st-pad .b2:disabled{opacity:.45;}'
    ].join('');

    // ---------- montaje ----------
    function bind(el) {
        el.addEventListener('click', function (e) {
            var b = e.target.closest('[data-st]');
            if (!b || b.disabled) return;
            b.disabled = true;
            accion(b.getAttribute('data-st')).finally(function () { b.disabled = false; });
        });
    }

    async function mount(el) {
        if (!el) return;
        ensureStyles();
        if (st.el !== el) {
            st.el = el;
            bind(el);
        }
        render();
        await refrescar();
    }

    // Recorridos y hallazgos nuevos: se actualizan los números de la barra.
    document.addEventListener('setp:recorridos-actualizados', function () {
        if (st.el && st.disponible && !tj) refrescar();
    });
    // El turno cambia con la hora: se revisa cada 5 minutos.
    setInterval(function () {
        if (st.el && st.el.isConnected && st.disponible && !tj && !document.hidden) refrescar();
    }, 5 * 60000);

    window.setpTurno = {
        mount: mount,
        refrescar: refrescar,
        abrirTarjeta: abrirTarjeta,
        abrirLista: abrirLista,
        _turnoPorHora: turnoPorHora
    };
})();
