/**
 * Colaboradores · bitácora de consultas y archivos cerrados.
 *
 *   · window.colabBitacora(accion, num, detalle): anota quién consultó qué. La
 *     base pone quién, cuándo, la IP y el navegador (colab_bitacora_registrar,
 *     db/colab_bitacora.sql); nadie la edita ni la borra.
 *   · Los CV, amonestaciones, comentarios y PDF de cursos ya no son públicos:
 *     cada enlace se cambia al abrirlo por uno firmado de 5 minutos, y la
 *     apertura queda anotada.
 *   · Se anota al entrar a Colaboradores, al buscar, al abrir una ficha, un
 *     documento, la tabla completa o el organigrama, y al descargar o imprimir.
 *   · Sólo un superadministrador ve la bitácora (botón «Bitácora»).
 *   · Aviso en el módulo: las consultas quedan registradas.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ColabBitacora = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    const doc = root.document;
    const ACCIONES = ['entrar', 'buscar', 'ficha', 'documento', 'descargar', 'imprimir', 'tabla', 'organigrama'];
    const FIRMA_SEG = 300;                  // 5 minutos
    const PRIVADOS = /\/storage\/v1\/object\/(?:public|sign|authenticated)\/(employee-cvs|colab-cursos-pdfs)\/([^?#]+)/i;

    const cliente = async () => root.supabaseClient
        || (typeof root.ensureSupabaseClient === 'function' ? await root.ensureSupabaseClient() : null);

    /* ---------- Anotar ---------- */
    const recientes = new Map();            // lo mismo dos veces seguidas (doble clic) cuenta una
    let ultimaFicha = null;

    function anotar(accion, num, detalle) {
        if (ACCIONES.indexOf(accion) < 0) return Promise.resolve(false);
        const n = num == null ? null : String(num).trim() || null;
        const d = detalle && typeof detalle === 'object' ? detalle : {};
        if (accion === 'ficha' && n) ultimaFicha = n;
        const llave = accion + '|' + (n || '') + '|' + JSON.stringify(d);
        const ahora = Date.now();
        if (recientes.has(llave) && ahora - recientes.get(llave) < 4000) return Promise.resolve(false);
        recientes.set(llave, ahora);
        if (recientes.size > 200) recientes.clear();
        return cliente().then(sb => {
            if (!sb || typeof sb.rpc !== 'function') return false;
            return Promise.resolve(sb.rpc('colab_bitacora_registrar', { p_accion: accion, p_num: n, p_detalle: d }))
                .then(r => !(r && r.error)).catch(() => false);
        }).catch(() => false);
    }

    /* ---------- Archivos cerrados ---------- */
    function ruta(url) {
        const m = PRIVADOS.exec(String(url || ''));
        if (!m) return null;
        let path = m[2];
        try { path = decodeURIComponent(path); } catch (_) { /* tal cual */ }
        return { bucket: m[1].toLowerCase(), path };
    }

    function tipoDe(r) {
        if (r.bucket === 'colab-cursos-pdfs') return 'curso';
        if (/^amonest\//i.test(r.path)) return 'amonestacion';
        if (/^comentarios\//i.test(r.path)) return 'comentario';
        return 'cv';
    }

    /** El número de amonestación o comentario (archivo «1551_2.pdf» → 2). */
    function indiceDe(r) {
        const m = /_(\d+)\.[a-z0-9]+$/i.exec(r.path);
        return /^(amonest|comentarios)\//i.test(r.path) && m ? Number(m[1]) : undefined;
    }

    /** Qué dice el documento en la pantalla: el texto de la amonestación o comentario, o el nombre del curso. */
    function tituloDe(a) {
        if (!a || !a.closest) return undefined;
        const t = a.getAttribute('data-doc')
            || (a.closest('.ca-item') && a.closest('.ca-item').querySelector('.ca-text') && a.closest('.ca-item').querySelector('.ca-text').textContent)
            || (a.closest('.colab-curso-item') && a.closest('.colab-curso-item').querySelector('.colab-curso-name') && a.closest('.colab-curso-item').querySelector('.colab-curso-name').textContent)
            || '';
        const limpio = String(t).replace(/\s+/g, ' ').trim();
        return limpio ? limpio.slice(0, 160) : undefined;
    }

    function detalleDoc(r, a, extra) {
        const d = { tipo: tipoDe(r), archivo: r.path };
        const n = indiceDe(r);
        if (n) d.n = n;
        const t = tituloDe(a);
        if (t) d.titulo = t;
        return Object.assign(d, extra || {});
    }

    function numDe(r) {
        const partes = r.path.split('/');
        if (r.bucket === 'colab-cursos-pdfs') return partes.length > 1 ? partes[0] : null;
        const archivo = partes[partes.length - 1].replace(/\.[a-z0-9]+$/i, '');
        if (/^(amonest|comentarios)\//i.test(r.path)) return archivo.replace(/_\d+$/, '');
        return archivo;
    }

    async function firmar(url, opciones) {
        const r = ruta(url);
        if (!r) return url;
        const sb = await cliente();
        if (!sb || !sb.storage) throw new Error('Sin conexión con la base.');
        const o = opciones && opciones.descargar ? { download: true } : undefined;
        const { data, error } = await sb.storage.from(r.bucket).createSignedUrl(r.path, FIRMA_SEG, o);
        if (error || !data || !data.signedUrl) throw (error || new Error('No se pudo abrir el archivo.'));
        return data.signedUrl;
    }

    function avisoError() {
        const msg = 'No se pudo abrir el archivo. Revisa tu conexión o que tengas acceso a Colaboradores.';
        if (typeof root.colabAviso === 'function') root.colabAviso('No se pudo abrir el archivo', msg, 'peligro');
        else if (root.AifaDialogo && typeof root.AifaDialogo.avisar === 'function') root.AifaDialogo.avisar({ titulo: 'No se pudo abrir el archivo', mensaje: msg, tipo: 'peligro' });
        else if (typeof root.alert === 'function') root.alert(msg);
    }

    /** Abre (o descarga) un archivo cerrado y lo anota. */
    async function abrir(url, opciones) {
        const r = ruta(url);
        const enlace = opciones && opciones.enlace;
        if (!r) { root.open(url, '_blank', 'noopener'); return; }
        const descargar = Boolean(opciones && opciones.descargar);
        // La ventana se abre ya, con el clic: después de esperar la firma el navegador la bloquearía.
        const w = descargar ? null : root.open('', '_blank');
        try {
            const firmado = await firmar(url, { descargar });
            anotar(descargar ? 'descargar' : 'documento', numDe(r), detalleDoc(r, enlace));
            if (w) { try { w.opener = null; } catch (_) { /* nada */ } w.location.replace(firmado); return; }
            if (!w && !descargar) { root.open(firmado, '_blank', 'noopener'); return; }
            const a = doc.createElement('a');
            a.href = firmado; a.rel = 'noopener'; a.style.display = 'none';
            doc.body.appendChild(a); a.click(); a.remove();
        } catch (e) {
            if (w) try { w.close(); } catch (_) { /* nada */ }
            console.warn('[Colaboradores] Archivo:', e && e.message ? e.message : e);
            avisoError();
        }
    }

    // Cualquier enlace a un archivo cerrado, en cualquier parte de la página.
    function alClic(e) {
        if (e.defaultPrevented || e.button > 0) return;
        const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (!a || !ruta(a.getAttribute('href'))) return;
        e.preventDefault();
        e.stopPropagation();
        abrir(a.getAttribute('href'), { descargar: a.hasAttribute('download'), enlace: a });
    }

    // Vistas previas del CV (en la ficha y en el editor): se firman antes de mostrarse.
    function envolverVistaPrevia(nombre, idWrap) {
        const original = root[nombre];
        if (typeof original !== 'function' || original.__bitacora) return;
        const nueva = function (url) {
            const wrap = doc.getElementById(idWrap);
            const seVaAMostrar = !wrap || wrap.classList.contains('d-none');
            const r = ruta(url);
            if (!r || !seVaAMostrar) return original.apply(this, arguments);
            const yo = this;
            return firmar(url).then(f => {
                anotar('documento', numDe(r), detalleDoc(r, null, { vista: 'previa' }));
                return original.call(yo, f);
            }).catch(e => { console.warn('[Colaboradores] Vista previa:', e && e.message); avisoError(); });
        };
        nueva.__bitacora = true;
        root[nombre] = nueva;
    }

    // Funciones de la página que se anotan al usarse (sin tocar lo que hacen).
    function envolver(nombre, antes) {
        const original = root[nombre];
        if (typeof original !== 'function' || original.__bitacora) return;
        const nueva = function () {
            try { antes.apply(this, arguments); } catch (_) { /* la bitácora nunca estorba */ }
            return original.apply(this, arguments);
        };
        nueva.__bitacora = true;
        root[nombre] = nueva;
    }

    /* ---------- Bitácora para el superadministrador ---------- */
    const esSuper = () => {
        try { return String(root.sessionStorage.getItem('user_role') || '').toLowerCase().replace(/[^a-z]/g, '') === 'superadmin'; } catch (_) { return false; }
    };
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const NOMBRE_ACCION = {
        entrar: ['Entró al módulo', 'right-to-bracket', '#3b6e8f'], buscar: ['Buscó', 'magnifying-glass', '#0f766e'],
        ficha: ['Abrió una ficha', 'id-card', '#0d2152'], documento: ['Abrió un documento', 'file-pdf', '#b45309'],
        descargar: ['Descargó', 'download', '#b91c1c'], imprimir: ['Imprimió', 'print', '#b91c1c'],
        tabla: ['Abrió la tabla completa', 'table', '#3b6e8f'], organigrama: ['Abrió el organigrama', 'sitemap', '#3b6e8f'],
    };
    const TIPO_DOC = { cv: 'CV (currículum)', amonestacion: 'Amonestación', comentario: 'Comentario', curso: 'Constancia del curso' };

    /** «Amonestación #2: «Llegó tarde…»» · «Constancia del curso: «Inglés»» · «CV (currículum)». */
    function queDocumento(d) {
        let s = TIPO_DOC[d.tipo] || 'Documento';
        // Los anotados antes de guardar el número lo tienen en el archivo («1551_2.pdf»).
        const n = d.n || ((d.tipo === 'amonestacion' || d.tipo === 'comentario') && /_(\d+)\.[a-z0-9]+$/i.test(d.archivo || '') ? Number(/_(\d+)\.[a-z0-9]+$/i.exec(d.archivo)[1]) : 0);
        if (n) s += ' #' + n;
        if (d.titulo) s += ': «' + d.titulo + '»';
        if (d.vista) s += ' (vista previa)';
        const archivo = d.archivo ? String(d.archivo).split('/').pop() : '';
        if (archivo) s += ' · archivo ' + archivo;
        return s;
    }

    const DOC_ART = { cv: 'el CV', amonestacion: 'una amonestación', comentario: 'un comentario', curso: 'una constancia de curso' };
    /** El verbo con el documento: «Abrió una amonestación», «Descargó el CV». */
    function etiqueta(f) {
        const d = f.detalle || {};
        if ((f.accion === 'documento' || f.accion === 'descargar') && DOC_ART[d.tipo]) return (f.accion === 'documento' ? 'Abrió ' : 'Descargó ') + DOC_ART[d.tipo];
        if (f.accion === 'descargar' && d.que) return 'Descargó ' + (d.que === 'organigrama' ? 'el organigrama' : d.que === 'plazas vacantes' ? 'las plazas vacantes' : 'la ' + d.que);
        if (f.accion === 'imprimir' && d.que === 'ficha') return 'Imprimió la ficha';
        return (NOMBRE_ACCION[f.accion] || [f.accion])[0];
    }

    function describir(f) {
        const d = f.detalle || {};
        if (f.accion === 'buscar') return [d.num ? 'No. ' + d.num : '', d.texto ? '«' + d.texto + '»' : ''].filter(Boolean).join(' · ') + (d.encontrado ? ' → encontró No. ' + d.encontrado : d.encontrado === null ? ' → sin resultados' : '');
        if (f.accion === 'documento' || (f.accion === 'descargar' && d.tipo)) return queDocumento(d);
        if (f.accion === 'ficha') return Array.isArray(d.mostro) && d.mostro.length ? 'En la ficha se mostraron: ' + d.mostro.join(', ') : 'Datos de la ficha';
        if (f.accion === 'imprimir' && d.que === 'ficha') return 'La ficha completa (datos y documentos)';
        if (f.accion === 'tabla') return 'Lista de todo el personal';
        if (f.accion === 'organigrama') return 'Organigrama de la Dirección';
        if (f.accion === 'descargar' || f.accion === 'imprimir') {
            const fmt = { excel: 'Excel', csv: 'CSV', pdf: 'PDF', docx: 'Word', pptx: 'PowerPoint' }[String(d.formato || '').toLowerCase()] || (d.formato ? String(d.formato).toUpperCase() : '');
            return [fmt ? 'En ' + fmt : '', d.modo ? 'vista ' + d.modo : '', d.filas ? d.filas + ' renglones' : ''].filter(Boolean).join(' · ');
        }
        return '';
    }

    function fechaHora(iso) {
        const d = new Date(iso);
        return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }

    function navegador(ua) {
        const s = String(ua || '');
        const sis = /Android/i.test(s) ? 'Android' : /iPhone|iPad/i.test(s) ? 'iPhone' : /Windows/i.test(s) ? 'Windows' : /Mac OS/i.test(s) ? 'Mac' : /Linux/i.test(s) ? 'Linux' : '';
        const nav = /Edg\//.test(s) ? 'Edge' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : /AIFAOps|wv\)/.test(s) ? 'App' : '';
        return [sis, nav].filter(Boolean).join(' · ') || '—';
    }

    const CSS = `
.cbit-bd{position:fixed;inset:0;z-index:2000;background:rgba(10,20,40,.45);display:flex;align-items:flex-start;justify-content:center;padding:4vh 16px;overflow:auto}
.cbit{width:min(1180px,100%);background:var(--bs-body-bg,#fff);color:var(--bs-body-color,#1e293b);border-radius:18px;box-shadow:0 30px 80px -20px rgba(13,33,82,.55);overflow:hidden;font-size:14px}
.cbit-h{display:flex;align-items:center;gap:12px;padding:16px 20px;background:linear-gradient(120deg,#0d2152,#3b6e8f 70%,#0f766e);color:#fff}
.cbit-h .ico{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;background:rgba(255,255,255,.15)}
.cbit-h b{font-size:1.05rem}.cbit-h small{display:block;opacity:.8;font-size:.76rem}
.cbit-h .x{margin-left:auto;border:0;background:rgba(255,255,255,.15);color:#fff;width:34px;height:34px;border-radius:10px;cursor:pointer}
.cbit-f{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;padding:14px 20px;border-bottom:1px solid rgba(15,23,42,.08);align-items:end}
.cbit-f label{display:flex;flex-direction:column;gap:4px;font-size:.7rem;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.04em}
.cbit-f input,.cbit-f select{height:36px;border:1px solid #d4dbe6;border-radius:9px;padding:0 10px;font:inherit;font-size:.84rem;text-transform:none;letter-spacing:0;color:inherit;background:transparent}
.cbit-f .acc{display:flex;gap:8px}
.cbit-btn{height:36px;padding:0 14px;border-radius:9px;border:1px solid #d4dbe6;background:transparent;color:inherit;font:inherit;font-size:.82rem;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:7px;white-space:nowrap}
.cbit-btn.pri{background:#0d2152;border-color:#0d2152;color:#fff}
.cbit-res{display:flex;gap:10px;flex-wrap:wrap;padding:12px 20px;border-bottom:1px solid rgba(15,23,42,.08)}
.cbit-chip{display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border-radius:999px;background:rgba(59,110,143,.08);font-size:.8rem;cursor:pointer;border:1px solid transparent}
.cbit-chip:hover{border-color:rgba(59,110,143,.4)}.cbit-chip b{font-size:.9rem}
.cbit-t{max-height:58vh;overflow:auto}
.cbit-t table{width:100%;border-collapse:collapse}
.cbit-t th{position:sticky;top:0;background:#0d2152;color:#fff;text-align:left;font-size:.7rem;text-transform:uppercase;letter-spacing:.05em;padding:9px 12px;z-index:1}
.cbit-t td{padding:9px 12px;border-bottom:1px solid rgba(15,23,42,.07);vertical-align:top;font-size:.82rem}
.cbit-t tr:hover td{background:rgba(59,110,143,.05)}
.cbit-acc{display:inline-flex;align-items:center;gap:7px;font-weight:700;color:var(--c)}
.cbit-acc i{width:24px;height:24px;border-radius:7px;display:grid;place-items:center;background:color-mix(in srgb,var(--c) 12%,transparent);font-size:.7rem}
.cbit-sub{display:block;color:#64748b;font-size:.72rem;margin-top:2px}
.cbit-vacio{padding:40px;text-align:center;color:#64748b}
.cbit-pie{padding:10px 20px;font-size:.74rem;color:#64748b;display:flex;gap:6px;align-items:center}
body.dark-mode .cbit{background:#111a2b;color:#e2e8f0}body.dark-mode .cbit-f input,body.dark-mode .cbit-f select,body.dark-mode .cbit-btn{border-color:#2a3850}
@media (max-width:900px){.cbit-f{grid-template-columns:repeat(2,minmax(0,1fr))}.cbit-t td:nth-child(5),.cbit-t th:nth-child(5){display:none}}
.colab-aviso-bitacora{display:flex;align-items:center;gap:10px;margin:0 0 14px;padding:9px 14px;border-radius:12px;font-size:.8rem;line-height:1.35;color:#0d2152;background:#fff8e6;border:1px solid #f0cf8a;box-shadow:0 4px 14px -8px rgba(183,121,31,.6)}
.colab-aviso-bitacora .ico{flex:none;width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:#b7791f;color:#fff;font-size:.85rem}
.colab-aviso-bitacora b{color:#7a4f0e}
.colab-hero .colab-aviso-bitacora{position:relative;z-index:1;max-width:860px;color:#fff;background:rgba(255,255,255,.1);border-color:rgba(240,207,138,.55);box-shadow:none;backdrop-filter:blur(2px)}
.colab-hero .colab-aviso-bitacora b{color:#f9d976}
body.dark-mode .colab-aviso-bitacora:not(.colab-hero .colab-aviso-bitacora){color:#e2e8f0;background:rgba(183,121,31,.12)}`;

    let filas = [];

    function hoyISO(dias) {
        const d = new Date(); d.setDate(d.getDate() + (dias || 0));
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }

    async function consultar(f) {
        const sb = await cliente();
        if (!sb) throw new Error('Sin conexión con la base.');
        const fin = f.hasta ? new Date(f.hasta + 'T00:00:00') : null;
        if (fin) fin.setDate(fin.getDate() + 1);
        const { data, error } = await sb.rpc('colab_bitacora_consultar', {
            p_desde: f.desde ? new Date(f.desde + 'T00:00:00').toISOString() : null,
            p_hasta: fin ? fin.toISOString() : null,
            p_usuario: f.usuario || null, p_num: f.num || null, p_accion: f.accion || null, p_limite: 2000,
        });
        if (error) throw error;
        return data || [];
    }

    function pintarTabla(el) {
        const t = el.querySelector('.cbit-t');
        const res = el.querySelector('.cbit-res');
        if (!filas.length) { t.innerHTML = '<div class="cbit-vacio"><i class="fas fa-inbox"></i> Sin consultas con esos filtros.</div>'; res.innerHTML = ''; return; }
        // Quién consultó más, para ir directo a lo que importa.
        const porUsuario = new Map();
        filas.forEach(f => { const k = f.nombre || f.email || '—'; porUsuario.set(k, (porUsuario.get(k) || 0) + 1); });
        res.innerHTML = [...porUsuario.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
            .map(([k, n]) => '<button type="button" class="cbit-chip" data-usuario="' + esc(k) + '"><i class="fas fa-user"></i>' + esc(k) + ' <b>' + n + '</b></button>').join('');
        t.innerHTML = '<table><thead><tr><th>Fecha y hora</th><th>Quién</th><th>Qué hizo</th><th>Colaborador</th><th>Desde</th></tr></thead><tbody>' +
            filas.map(f => {
                const a = NOMBRE_ACCION[f.accion] || [f.accion, 'circle', '#64748b'];
                const det = describir(f);
                const lbl = etiqueta(f);
                return '<tr><td>' + esc(fechaHora(f.creado_en)) + '</td>' +
                    '<td><b>' + esc(f.nombre || f.email || '—') + '</b>' + (f.nombre && f.email ? '<span class="cbit-sub">' + esc(f.email) + '</span>' : '') + '</td>' +
                    '<td><span class="cbit-acc" style="--c:' + a[2] + '"><i class="fas fa-' + a[1] + '"></i>' + esc(lbl) + '</span>' + (det ? '<span class="cbit-sub">' + esc(det) + '</span>' : '') + '</td>' +
                    '<td>' + (f.num_empleado ? '<b>No. ' + esc(f.num_empleado) + '</b>' + (f.colaborador ? '<span class="cbit-sub">' + esc(f.colaborador) + '</span>' : '') : '—') + '</td>' +
                    '<td>' + esc(f.ip || '—') + '<span class="cbit-sub">' + esc(navegador(f.navegador)) + '</span></td></tr>';
            }).join('') + '</tbody></table>';
    }

    function exportarCSV() {
        if (!filas.length) return;
        const c = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
        const lineas = [['Fecha y hora', 'Nombre', 'Correo', 'Acción', 'Detalle', 'No. empleado', 'Colaborador', 'IP', 'Navegador'].map(c).join(',')]
            .concat(filas.map(f => [fechaHora(f.creado_en), f.nombre, f.email, etiqueta(f), describir(f), f.num_empleado, f.colaborador, f.ip, f.navegador].map(c).join(',')));
        const blob = new Blob(['﻿' + lineas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const a = doc.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = 'bitacora_colaboradores_' + hoyISO() + '.csv';
        doc.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }

    async function abrirBitacora(filtros) {
        if (!doc.getElementById('cbit-css')) { const s = doc.createElement('style'); s.id = 'cbit-css'; s.textContent = CSS; doc.head.appendChild(s); }
        const viejo = doc.getElementById('cbit-bd');
        if (viejo) viejo.remove();
        const f = Object.assign({ desde: hoyISO(-7), hasta: hoyISO(), usuario: '', num: '', accion: '' }, filtros || {});
        const bd = doc.createElement('div');
        bd.id = 'cbit-bd'; bd.className = 'cbit-bd';
        bd.innerHTML = '<div class="cbit" role="dialog" aria-modal="true" aria-labelledby="cbit-t">' +
            '<div class="cbit-h"><span class="ico"><i class="fas fa-shield-halved"></i></span><div><b id="cbit-t">Bitácora de Colaboradores</b><small>Quién consultó qué, cuándo y desde dónde. Nadie la puede editar ni borrar.</small></div>' +
              '<button type="button" class="x" data-c="cerrar" aria-label="Cerrar"><i class="fas fa-xmark"></i></button></div>' +
            '<div class="cbit-f">' +
              '<label>Desde<input type="date" name="desde" value="' + esc(f.desde) + '"></label>' +
              '<label>Hasta<input type="date" name="hasta" value="' + esc(f.hasta) + '"></label>' +
              '<label>Quién consultó<input type="text" name="usuario" placeholder="Nombre o correo" value="' + esc(f.usuario) + '"></label>' +
              '<label>No. del colaborador<input type="text" name="num" placeholder="Ej. 1525" value="' + esc(f.num) + '"></label>' +
              '<label>Qué hizo<select name="accion"><option value="">Todo</option>' + ACCIONES.map(a => '<option value="' + a + '"' + (f.accion === a ? ' selected' : '') + '>' + esc(NOMBRE_ACCION[a][0]) + '</option>').join('') + '</select></label>' +
              '<div class="acc"><button type="button" class="cbit-btn pri" data-c="buscar"><i class="fas fa-magnifying-glass"></i>Buscar</button><button type="button" class="cbit-btn" data-c="csv"><i class="fas fa-file-csv"></i>CSV</button></div>' +
            '</div>' +
            '<div class="cbit-res"></div><div class="cbit-t"><div class="cbit-vacio"><i class="fas fa-spinner fa-spin"></i> Cargando…</div></div>' +
            '<div class="cbit-pie"><i class="fas fa-circle-info"></i><span class="cbit-n"></span></div></div>';
        doc.body.appendChild(bd);
        const caja = bd.querySelector('.cbit');
        const leer = () => { const x = {}; caja.querySelectorAll('.cbit-f [name]').forEach(i => { x[i.name] = i.value.trim(); }); return x; };
        const correr = async () => {
            caja.querySelector('.cbit-t').innerHTML = '<div class="cbit-vacio"><i class="fas fa-spinner fa-spin"></i> Cargando…</div>';
            try {
                filas = await consultar(leer());
                pintarTabla(caja);
                caja.querySelector('.cbit-n').textContent = filas.length + (filas.length === 2000 ? '+ registros (acota las fechas para ver todos)' : ' registros') + '.';
            } catch (e) {
                filas = [];
                caja.querySelector('.cbit-t').innerHTML = '<div class="cbit-vacio"><i class="fas fa-lock"></i> ' + esc(/superadministrador/i.test(e && e.message) ? 'Sólo un superadministrador puede ver la bitácora.' : 'No se pudo leer la bitácora: ' + (e && e.message || e)) + '</div>';
            }
        };
        const cerrar = () => { bd.remove(); doc.removeEventListener('keydown', tecla); };
        const tecla = e => { if (e.key === 'Escape') cerrar(); if (e.key === 'Enter' && e.target.closest && e.target.closest('.cbit-f')) correr(); };
        doc.addEventListener('keydown', tecla);
        bd.addEventListener('click', e => {
            if (e.target === bd) { cerrar(); return; }
            const b = e.target.closest('[data-c],[data-usuario]');
            if (!b) return;
            if (b.dataset.usuario) { caja.querySelector('[name="usuario"]').value = b.dataset.usuario; correr(); return; }
            if (b.dataset.c === 'cerrar') cerrar();
            else if (b.dataset.c === 'buscar') correr();
            else if (b.dataset.c === 'csv') exportarCSV();
        });
        correr();
    }

    /* ---------- En la página ---------- */
    function ponerBotonYAviso() {
        const sec = doc.getElementById('colaboradores-section');
        if (!sec) return;
        if (!doc.getElementById('cbit-css')) { const s = doc.createElement('style'); s.id = 'cbit-css'; s.textContent = CSS; doc.head.appendChild(s); }
        // Aviso de datos personales: dentro del encabezado del módulo, donde se lee antes de buscar.
        if (!sec.querySelector('.colab-aviso-bitacora')) {
            const av = doc.createElement('div');
            av.className = 'colab-aviso-bitacora';
            av.setAttribute('role', 'note');
            av.innerHTML = '<span class="ico"><i class="fas fa-user-shield" aria-hidden="true"></i></span>' +
                '<span><b>Información confidencial con datos personales.</b> Úsala sólo para tus funciones. ' +
                'Cada búsqueda, ficha, documento, descarga e impresión queda registrada con tu usuario, la fecha y la hora.</span>';
            const p = sec.querySelector('.colab-hero p');
            if (p && p.parentNode) p.parentNode.insertBefore(av, p.nextSibling);
            else sec.insertBefore(av, sec.firstChild);
        }
        const barra = sec.querySelector('.cd-exec-actions');
        if (barra && esSuper() && !barra.querySelector('[data-bitacora]')) {
            const b = doc.createElement('button');
            b.type = 'button'; b.className = 'cd-exec-btn'; b.dataset.bitacora = '1';
            b.style.setProperty('--bc', '#fca5a5');
            b.title = 'Quién consultó qué en Colaboradores (sólo superadministradores)';
            b.innerHTML = '<i class="fas fa-shield-halved" aria-hidden="true"></i> Bitácora';
            b.addEventListener('click', () => abrirBitacora());
            barra.appendChild(b);
        }
    }

    function vigilarEntrada() {
        const sec = doc.getElementById('colaboradores-section');
        if (!sec || !root.MutationObserver) return;
        let estaba = sec.classList.contains('active');
        if (estaba) anotar('entrar', null, {});
        new root.MutationObserver(() => {
            const ahora = sec.classList.contains('active');
            if (ahora && !estaba) { anotar('entrar', null, {}); ponerBotonYAviso(); }
            estaba = ahora;
        }).observe(sec, { attributes: true, attributeFilter: ['class'] });
    }

    function iniciar() {
        if (!doc) return;
        doc.addEventListener('click', alClic, true);
        envolverVistaPrevia('colabToggleCvPreview', 'colab-cv-inline-preview');
        envolverVistaPrevia('colabToggleEditCvPreview', 'cedit-cv-preview-wrap');
        envolver('colabAbrirTabla', () => anotar('tabla', null, {}));
        envolver('colabAbrirOrganigrama', () => anotar('organigrama', null, {}));
        envolver('colabImprimirFicha', () => anotar('imprimir', ultimaFicha, { que: 'ficha' }));
        envolver('colabDescargarExcel', () => anotar('descargar', null, { que: 'tabla completa', formato: 'excel', filas: (root.ctblData || []).length || undefined }));
        envolver('colabDescargarCSV', () => anotar('descargar', null, { que: 'tabla completa', formato: 'csv' }));
        envolver('colabVacantesExcel', () => anotar('descargar', null, { que: 'plazas vacantes', formato: 'excel' }));
        ponerBotonYAviso();
        vigilarEntrada();
    }

    root.colabBitacora = anotar;
    if (doc) {
        if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', iniciar, { once: true });
        else iniciar();
    }

    return Object.freeze({ anotar, ruta, tipoDe, numDe, indiceDe, firmar, abrir, abrirBitacora, describir, etiqueta, navegador });
});
