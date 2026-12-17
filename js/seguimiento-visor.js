/* ============================================================================
   Seguimiento · Visor de evidencias
   ----------------------------------------------------------------------------
   Lo adjunto se ve aquí mismo, a toda la pantalla, sin descargar nada:
     · fotos, con acercamiento;
     · PDF, página por página (pdf.js, el que ya usa la página);
     · Word (.docx), con su membrete, tablas, listas e imágenes;
     · Excel (.xlsx y .xls), con sus hojas.
   El Word de antes (.doc) no lo sabe leer un navegador: se dice y se ofrece
   descargarlo.

   El archivo se lee en este navegador: no se manda a ningún otro servicio.
   Nada del archivo se inserta tal cual: todo el texto pasa por esc() y sólo se
   dibujan las imágenes que trae dentro (nunca enlaces ni contenido de fuera).

   Los permisos son los de siempre: js/seguimiento.js le pasa cómo bajar y cómo
   descargar, con la sesión de quien está viendo.
   ============================================================================ */
(function (global) {
    'use strict';

    const MAX_FILAS = 1000, MAX_COLS = 60;
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /* ------------------------------------------------------------------------
       Word (.docx) → HTML. Un .docx es un ZIP con XML: se lee lo que se ve
       (texto, formato, listas, tablas, imágenes y membrete).
       ------------------------------------------------------------------------ */
    const hijos = (n, nombre) => (n ? Array.from(n.children).filter(x => !nombre || x.localName === nombre) : []);
    const hijo = (n, nombre) => hijos(n, nombre)[0] || null;
    const atr = (n, nombre) => {
        if (!n) return null;
        for (const a of Array.from(n.attributes)) if (a.localName === nombre) return a.value;
        return null;
    };
    const val = n => atr(n, 'val');
    const prendido = n => Boolean(n) && !['0', 'false', 'none', 'off'].includes(String(val(n)));
    const hex = v => (/^[0-9a-f]{6}$/i.test(v || '') ? '#' + v : '');
    const ALINEA = { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' };
    const IMAGEN = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };

    function letra(n) { let s = ''; for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + (k - 1) % 26) + s; return s; }
    function romano(n) {
        return [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
            .reduce((s, p) => { while (n >= p[0]) { s += p[1]; n -= p[0]; } return s; }, '');
    }
    function numero(n, formato) {
        if (formato === 'lowerLetter') return letra(n).toLowerCase();
        if (formato === 'upperLetter') return letra(n);
        if (formato === 'lowerRoman') return romano(n).toLowerCase();
        if (formato === 'upperRoman') return romano(n);
        return String(n);
    }

    /** Formato de letra y de párrafo que trae un rPr / pPr. */
    function formatoLetra(rPr) {
        const f = {};
        if (!rPr) return f;
        hijos(rPr).forEach(x => {
            if (x.localName === 'b') f.b = prendido(x);
            else if (x.localName === 'i') f.i = prendido(x);
            else if (x.localName === 'u') f.u = prendido(x);
            else if (x.localName === 'strike') f.s = prendido(x);
            else if (x.localName === 'caps') f.may = prendido(x);
            else if (x.localName === 'vanish') f.oculto = prendido(x);
            else if (x.localName === 'color') f.color = hex(val(x));
            else if (x.localName === 'highlight') f.marca = val(x) !== 'none';
            else if (x.localName === 'sz') { const n = +val(x) / 2; if (n > 0 && n < 200) f.sz = n; }
            else if (x.localName === 'vertAlign') f.va = val(x) === 'superscript' ? 'super' : val(x) === 'subscript' ? 'sub' : '';
        });
        return f;
    }
    function formatoParrafo(pPr) {
        const f = {};
        if (!pPr) return f;
        const jc = hijo(pPr, 'jc'), ind = hijo(pPr, 'ind'), esp = hijo(pPr, 'spacing'), num = hijo(pPr, 'numPr'), tit = hijo(pPr, 'outlineLvl');
        if (jc) f.jc = ALINEA[val(jc)] || '';
        if (ind) { const iz = +(atr(ind, 'left') || atr(ind, 'start')); if (iz > 0) f.izq = Math.min(iz / 15, 400); }
        if (esp) { ['before', 'after'].forEach(k => { const v = atr(esp, k); if (v != null && !isNaN(+v)) f[k] = Math.min(+v / 15, 80); }); }
        if (num) { f.numId = val(hijo(num, 'numId')); f.nivel = +(val(hijo(num, 'ilvl')) || 0); }
        if (tit) f.titulo = +val(tit);
        return f;
    }
    function cssLetra(f) {
        return (f.b ? 'font-weight:700;' : '') + (f.i ? 'font-style:italic;' : '') +
            (f.u || f.s ? 'text-decoration:' + [f.u && 'underline', f.s && 'line-through'].filter(Boolean).join(' ') + ';' : '') +
            (f.may ? 'text-transform:uppercase;' : '') + (f.color && f.color.toLowerCase() !== '#000000' ? 'color:' + f.color + ';' : '') +
            (f.marca ? 'background:#fff3a3;' : '') + (f.sz ? 'font-size:' + f.sz + 'pt;' : '') + (f.va ? 'vertical-align:' + f.va + ';font-size:.75em;' : '');
    }

    /** El .docx como HTML, listo para poner en la hoja: { html, ancho }. */
    async function docxAHtml(JSZip, bytes) {
        const zip = await JSZip.loadAsync(bytes);
        const leer = async ruta => {
            const f = zip.file(ruta);
            if (!f) return null;
            const x = new DOMParser().parseFromString(await f.async('string'), 'application/xml');
            return x.getElementsByTagName('parsererror').length ? null : x.documentElement;
        };
        const doc = await leer('word/document.xml');
        if (!doc) throw new Error('El archivo no trae un documento de Word.');

        // Estilos, con lo que heredan.
        const estilos = new Map();
        let base = { r: {}, p: {} };
        const st = await leer('word/styles.xml');
        if (st) {
            const def = hijo(st, 'docDefaults');
            base = { r: formatoLetra(hijo(hijo(def, 'rPrDefault'), 'rPr')), p: formatoParrafo(hijo(hijo(def, 'pPrDefault'), 'pPr')) };
            hijos(st, 'style').forEach(s => estilos.set(atr(s, 'styleId'), {
                de: val(hijo(s, 'basedOn')), r: formatoLetra(hijo(s, 'rPr')), p: formatoParrafo(hijo(s, 'pPr')),
                normal: atr(s, 'type') === 'paragraph' && ['1', 'true'].includes(atr(s, 'default')),
            }));
        }
        const normal = Array.from(estilos.entries()).find(x => x[1].normal);
        const hereda = (id, parte, n) => {
            const s = estilos.get(id);
            return !s || (n || 0) > 12 ? {} : Object.assign(hereda(s.de, parte, (n || 0) + 1), s[parte]);
        };

        // Listas: viñeta o número de cada nivel.
        const listas = new Map(), cuenta = new Map();
        const nu = await leer('word/numbering.xml');
        if (nu) {
            const abs = new Map(hijos(nu, 'abstractNum').map(a => [atr(a, 'abstractNumId'), new Map(hijos(a, 'lvl').map(l =>
                [+atr(l, 'ilvl'), { f: val(hijo(l, 'numFmt')) || 'decimal', t: val(hijo(l, 'lvlText')) || '', ini: +(val(hijo(l, 'start')) || 1), izq: formatoParrafo(hijo(l, 'pPr')).izq }]))]));
            hijos(nu, 'num').forEach(n => listas.set(atr(n, 'numId'), abs.get(val(hijo(n, 'abstractNumId')))));
        }
        const marcaLista = (numId, nivel) => {
            const lv = listas.get(numId), l = lv && lv.get(nivel);
            if (!l || l.f === 'none') return null;
            const c = cuenta.get(numId) || [];
            c[nivel] = c[nivel] == null ? l.ini : c[nivel] + 1;
            c.length = nivel + 1;
            cuenta.set(numId, c);
            if (l.f === 'bullet') return { t: nivel % 2 ? '◦' : '•', izq: l.izq };
            return { t: l.t.replace(/%(\d)/g, (_, k) => { const x = lv.get(k - 1); return x ? numero(c[k - 1] == null ? x.ini : c[k - 1], x.f) : ''; }), izq: l.izq };
        };

        // Imágenes de cada parte (documento, membrete, pie).
        const parte = async ruta => {
            const raiz = ruta === 'word/document.xml' ? doc : await leer(ruta);
            const rel = new Map();
            const rs = await leer(ruta.replace(/([^/]+)$/, '_rels/$1.rels'));
            hijos(rs, 'Relationship').forEach(r => { if (atr(r, 'TargetMode') !== 'External') rel.set(atr(r, 'Id'), String(atr(r, 'Target') || '').replace(/^\//, '')); });
            const img = new Map();
            for (const [id, t] of rel) {
                const ext = (/\.([a-z]+)$/i.exec(t) || [])[1];
                const mime = IMAGEN[(ext || '').toLowerCase()];
                const f = mime && (zip.file(t) || zip.file('word/' + t));
                if (f) img.set(id, 'data:' + mime + ';base64,' + await f.async('base64'));
            }
            return { raiz, rel, img };
        };

        const bloques = (nodo, ctx) => hijos(nodo).map(x => {
            if (x.localName === 'p') return parrafo(x, ctx);
            if (x.localName === 'tbl') return tabla(x, ctx);
            if (x.localName === 'sdt') return bloques(hijo(x, 'sdtContent'), ctx);
            if (['ins', 'customXml', 'smartTag'].includes(x.localName)) return bloques(x, ctx);
            return '';
        }).join('');

        const dibujo = (n, ctx) => {
            let s = '';
            const caja = Array.from(n.getElementsByTagName('*'));
            caja.filter(x => x.localName === 'txbxContent').forEach(x => { s += '<span class="segv-caja">' + bloques(x, ctx) + '</span>'; });
            const ext = caja.find(x => x.localName === 'extent');
            const ancho = ext ? Math.round(+atr(ext, 'cx') / 9525) : 0;
            caja.forEach(x => {
                const id = x.localName === 'blip' ? atr(x, 'embed') : x.localName === 'imagedata' ? atr(x, 'id') : null;
                if (id && ctx.img.has(id)) s += '<img alt="" src="' + ctx.img.get(id) + '"' + (ancho > 0 && ancho < 4000 ? ' style="width:' + ancho + 'px"' : '') + '>';
            });
            return s;
        };

        const trozos = (nodo, ctx, fp) => hijos(nodo).map(x => {
            if (x.localName === 'r') {
                const rPr = hijo(x, 'rPr');
                const f = Object.assign({}, fp, hereda(val(hijo(rPr, 'rStyle')), 'r'), formatoLetra(rPr));
                if (f.oculto) return '';
                const dentro = hijos(x).map(y => {
                    if (y.localName === 't') return esc(y.textContent);
                    if (y.localName === 'tab') return '<span class="segv-tab"></span>';
                    if (y.localName === 'br' || y.localName === 'cr') return atr(y, 'type') === 'page' ? '<span class="segv-salto"></span>' : '<br>';
                    if (y.localName === 'noBreakHyphen') return '-';
                    if (y.localName === 'drawing' || y.localName === 'pict') return dibujo(y, ctx);
                    if (y.localName === 'AlternateContent') { const c = hijo(y, 'Choice') || hijo(y, 'Fallback'); return c ? dibujo(c, ctx) : ''; }
                    return '';
                }).join('');
                const css = cssLetra(f);
                return !dentro ? '' : css ? '<span style="' + css + '">' + dentro + '</span>' : dentro;
            }
            if (x.localName === 'sdt') return trozos(hijo(x, 'sdtContent'), ctx, fp);
            if (['hyperlink', 'ins', 'smartTag', 'fldSimple', 'customXml'].includes(x.localName)) return trozos(x, ctx, fp);
            return '';
        }).join('');

        function parrafo(p, ctx) {
            const pPr = hijo(p, 'pPr');
            const id = val(hijo(pPr, 'pStyle')) || (normal && normal[0]);
            const f = Object.assign({}, base.p, hereda(id, 'p'), formatoParrafo(pPr));
            const fr = Object.assign({}, base.r, hereda(id, 'r'));
            const m = f.numId && f.numId !== '0' ? marcaLista(f.numId, f.nivel || 0) : null;
            const izq = f.izq || (m && m.izq) || (m ? 24 * ((f.nivel || 0) + 1) : 0);
            const css = (f.jc ? 'text-align:' + f.jc + ';' : '') + (izq ? 'padding-left:' + Math.round(izq) + 'px;' : '') +
                (f.before != null ? 'margin-top:' + Math.round(f.before) + 'px;' : '') + (f.after != null ? 'margin-bottom:' + Math.round(f.after) + 'px;' : '');
            const dentro = trozos(p, ctx, fr);
            return '<div class="segv-p' + (f.titulo >= 0 && f.titulo < 9 ? ' is-titulo' : '') + '"' + (css ? ' style="' + css + '"' : '') + '>' +
                (m ? '<span class="segv-num" style="' + cssLetra({ sz: fr.sz }) + '">' + esc(m.t) + '</span>' : '') + (dentro || '<br>') + '</div>';
        }

        function tabla(t, ctx) {
            // Las celdas unidas hacia abajo: cuántos renglones ocupa cada una.
            const filas = hijos(t, 'tr').map(tr => {
                let col = +(val(hijo(hijo(tr, 'trPr'), 'gridBefore')) || 0);
                return hijos(tr).flatMap(c => (c.localName === 'sdt' ? hijos(hijo(c, 'sdtContent'), 'tc') : c.localName === 'tc' ? [c] : [])).map(tc => {
                    const pr = hijo(tc, 'tcPr'), vm = hijo(pr, 'vMerge');
                    const c = { tc, pr, col, span: Math.max(1, +(val(hijo(pr, 'gridSpan')) || 1)), sigue: Boolean(vm) && val(vm) !== 'restart', abajo: 1 };
                    col += c.span;
                    return c;
                });
            });
            filas.forEach((fila, i) => fila.forEach(c => {
                if (c.sigue) return;
                for (let k = i + 1; k < filas.length && filas[k].some(x => x.col === c.col && x.sigue); k++) c.abajo++;
            }));
            return '<table class="segv-tabla">' + filas.map(fila => '<tr>' + fila.filter(c => !c.sigue).map(c => {
                const fondo = hex(atr(hijo(c.pr, 'shd'), 'fill'));
                return '<td' + (c.span > 1 ? ' colspan="' + c.span + '"' : '') + (c.abajo > 1 ? ' rowspan="' + c.abajo + '"' : '') + (fondo ? ' style="background:' + fondo + '"' : '') + '>' + bloques(c.tc, ctx) + '</td>';
            }).join('') + '</tr>').join('') + '</table>';
        }

        const cuerpo = hijo(doc, 'body');
        const ppal = await parte('word/document.xml');
        const sec = hijo(cuerpo, 'sectPr');
        const orilla = async que => {
            const refs = hijos(sec, que + 'Reference');
            const r = refs.find(x => atr(x, 'type') === 'default') || refs[0];
            const t = r && ppal.rel.get(atr(r, 'id'));
            if (!t) return '';
            const p = await parte(t.startsWith('word/') ? t : 'word/' + t);
            const h = p.raiz ? bloques(p.raiz, p) : '';
            return /<img|[^\s<>](?=[^<>]*<)/.test(h.replace(/<br>/g, '')) ? '<div class="segv-' + (que === 'header' ? 'membrete' : 'pie') + '">' + h + '</div>' : '';
        };
        const arriba = await orilla('header'), abajo = await orilla('footer');
        const pg = hijo(sec, 'pgSz'), mg = hijo(sec, 'pgMar');
        const px = (n, a, d) => { const v = +atr(n, a) / 15; return v > 0 && v < 4000 ? Math.round(v) : d; };
        return { html: arriba + bloques(cuerpo, ppal) + abajo, ancho: px(pg, 'w', 816), margen: Math.min(px(mg, 'left', 80), 120) };
    }

    /* ------------------------------------------------------------------------
       Excel: una hoja como tabla.
       ------------------------------------------------------------------------ */
    function hojaATabla(XLSX, hoja) {
        const celdas = Object.keys(hoja || {}).filter(k => k[0] !== '!').map(k => Object.assign(XLSX.utils.decode_cell(k), { x: hoja[k] }))
            .filter(c => c.x && (c.x.w != null || c.x.v != null) && String(c.x.w != null ? c.x.w : c.x.v) !== '');
        if (!celdas.length) return { html: '<p class="segv-vacia">Esta hoja está vacía.</p>', recortada: false };
        const uniones = hoja['!merges'] || [];
        let filas = 0, cols = 0;
        celdas.forEach(c => { if (c.r + 1 > filas) filas = c.r + 1; if (c.c + 1 > cols) cols = c.c + 1; });
        const total = hoja['!fullref'] ? XLSX.utils.decode_range(hoja['!fullref']).e.r + 1 : filas;
        const recortada = total > MAX_FILAS || cols > MAX_COLS;
        filas = Math.min(filas, MAX_FILAS); cols = Math.min(cols, MAX_COLS);
        const tapadas = new Set(), abre = new Map();
        uniones.forEach(u => {
            if (u.s.r >= filas || u.s.c >= cols) return;
            const fr = Math.min(u.e.r, filas - 1), fc = Math.min(u.e.c, cols - 1);
            abre.set(u.s.r + ',' + u.s.c, { r: fr - u.s.r + 1, c: fc - u.s.c + 1 });
            for (let r = u.s.r; r <= fr; r++) for (let c = u.s.c; c <= fc; c++) if (r !== u.s.r || c !== u.s.c) tapadas.add(r + ',' + c);
        });
        const mapa = new Map(celdas.map(c => [c.r + ',' + c.c, c.x]));
        const anchos = hoja['!cols'] || [];
        let h = '<table class="segv-excel"><colgroup><col class="segv-eje">';
        for (let c = 0; c < cols; c++) { const w = anchos[c] && (anchos[c].wpx || (anchos[c].wch ? anchos[c].wch * 7 + 6 : 0)); h += '<col' + (w ? ' style="width:' + Math.round(Math.min(Math.max(w + 16, 40), 460)) + 'px"' : '') + '>'; }
        h += '</colgroup><thead><tr><th></th>';
        for (let c = 0; c < cols; c++) h += '<th>' + XLSX.utils.encode_col(c) + '</th>';
        h += '</tr></thead><tbody>';
        for (let r = 0; r < filas; r++) {
            h += '<tr><th>' + (r + 1) + '</th>';
            for (let c = 0; c < cols; c++) {
                const k = r + ',' + c;
                if (tapadas.has(k)) continue;
                const x = mapa.get(k), u = abre.get(k);
                h += '<td' + (u && u.c > 1 ? ' colspan="' + u.c + '"' : '') + (u && u.r > 1 ? ' rowspan="' + u.r + '"' : '') + (x && (x.t === 'n' || x.t === 'd') ? ' class="is-num"' : '') + '>' +
                    (x ? esc(x.w != null ? x.w : x.v) : '') + '</td>';
            }
            h += '</tr>';
        }
        return { html: h + '</tbody></table>', recortada, total };
    }

    /* ------------------------------------------------------------------------
       El visor
       ------------------------------------------------------------------------ */
    const ZOOMS = [.25, .5, .75, 1, 1.25, 1.5, 2, 3, 4];

    /** P: { C, tamTxt, cuando(a), bajar(a) → Blob, descargar(a) } */
    function crear(P) {
        const doc = global.document;
        const v = { lista: [], i: 0, abierto: false, turno: 0, zoom: 1, guardados: new Map(), urls: new Set(), foco: null, limpiar: null, ajustar: null };
        const $ = s => v.el && v.el.querySelector(s);

        function asegurar() {
            if (v.el && v.el.isConnected) return;
            const el = doc.createElement('div');
            el.className = 'segv';
            el.hidden = true;
            el.tabIndex = -1;
            el.setAttribute('role', 'dialog');
            el.setAttribute('aria-modal', 'true');
            el.setAttribute('aria-label', 'Vista previa del archivo');
            el.innerHTML =
                '<header class="segv-head"><div class="segv-izq"><span class="segv-ico"></span><div class="segv-tit"><b></b><small></small></div></div>' +
                  '<span class="segv-logo" role="img" aria-label="Aeropuerto Internacional Felipe Ángeles"><img src="images/aifa-alas.png" alt="" width="440" height="172"><small>Aeropuerto Internacional</small><b>Felipe Ángeles</b></span>' +
                  '<div class="segv-der"><span class="segv-cuenta" hidden></span>' +
                  '<div class="segv-zoom" role="group" aria-label="Tamaño"><button type="button" data-v="menos" aria-label="Alejar" title="Alejar"><i class="fas fa-minus"></i></button>' +
                    '<button type="button" data-v="ajustar" aria-label="Ajustar a la pantalla" title="Ajustar a la pantalla"><span></span></button>' +
                    '<button type="button" data-v="mas" aria-label="Acercar" title="Acercar"><i class="fas fa-plus"></i></button></div>' +
                  '<button type="button" class="segv-bt" data-v="bajar" title="Descargar"><i class="fas fa-download"></i><span>Descargar</span></button>' +
                  '<button type="button" class="segv-bt segv-x" data-v="cerrar" aria-label="Cerrar la vista previa" title="Cerrar (Esc)"><i class="fas fa-xmark"></i></button></div></header>' +
                '<div class="segv-medio"><button type="button" class="segv-ir is-ant" data-v="ant" aria-label="Archivo anterior"><i class="fas fa-chevron-left"></i></button>' +
                  '<div class="segv-cuerpo" tabindex="0"></div>' +
                  '<button type="button" class="segv-ir is-sig" data-v="sig" aria-label="Archivo siguiente"><i class="fas fa-chevron-right"></i></button></div>' +
                '<nav class="segv-tira" aria-label="Archivos" hidden></nav>';
            (doc.getElementById('seg-portal') || doc.body).appendChild(el);
            v.el = el;
            el.addEventListener('click', e => {
                e.stopPropagation();
                const b = e.target.closest('[data-v]');
                if (!b) return;
                const k = b.dataset.v;
                if (k === 'cerrar') cerrar();
                else if (k === 'ant') ir(v.i - 1);
                else if (k === 'sig') ir(v.i + 1);
                else if (k === 'ir') ir(+b.dataset.i);
                else if (k === 'bajar') P.descargar(v.lista[v.i]);
                else if (k === 'otra') pintar();
                else if (k === 'ajustar') zoom(1);
                else if (k === 'mas') zoom(ZOOMS.find(z => z > v.zoom + .01) || v.zoom);
                else if (k === 'menos') zoom(ZOOMS.slice().reverse().find(z => z < v.zoom - .01) || v.zoom);
                else if (k === 'hoja' && v.hoja) v.hoja(+b.dataset.i);
            });
            // Doble clic: acercar a ese punto, o volver al tamaño de la pantalla.
            el.addEventListener('dblclick', e => { if (v.ajustar && e.target.closest('.segv-cuerpo') && !e.target.closest('button')) zoom(v.zoom > 1 ? 1 : 2, e); });
            el.addEventListener('wheel', e => {
                if (!e.ctrlKey || !v.ajustar) return;
                e.preventDefault();
                zoom(Math.min(4, Math.max(.25, v.zoom * (e.deltaY < 0 ? 1.12 : .89))), e);
            }, { passive: false });
            global.addEventListener('resize', () => { if (v.abierto && v.ajustar) v.ajustar(); });
        }

        function zoom(z, e) {
            if (!v.ajustar || z === v.zoom) return;
            const c = $('.segv-cuerpo'), r = c.getBoundingClientRect();
            // Se conserva el punto que se está viendo.
            const x = e ? e.clientX - r.left : c.clientWidth / 2, y = e ? e.clientY - r.top : c.clientHeight / 2;
            const fx = (c.scrollLeft + x) / (c.scrollWidth || 1), fy = (c.scrollTop + y) / (c.scrollHeight || 1);
            v.zoom = z;
            v.ajustar();
            c.scrollLeft = fx * c.scrollWidth - x;
            c.scrollTop = fy * c.scrollHeight - y;
            rotuloZoom();
        }
        function rotuloZoom() {
            $('.segv-zoom').hidden = !v.ajustar;
            $('[data-v="ajustar"] span').textContent = v.zoom === 1 ? 'Ajustado' : Math.round(v.zoom * 100) + '%';
        }

        function ir(i) {
            if (i < 0 || i >= v.lista.length || i === v.i) return;
            v.i = i;
            pintar();
        }

        const icono = a => { const d = P.C.datosArchivo(a.tipo); return '<i class="fas fa-' + d.icono + '"></i>'; };

        async function traer(a) {
            const k = a.file || a.path;
            if (!v.guardados.has(k)) {
                // Sólo los últimos: cada uno puede pesar hasta 25 MB.
                if (v.guardados.size >= 4) v.guardados.delete(v.guardados.keys().next().value);
                v.guardados.set(k, Promise.resolve(a.file || P.bajar(a)));
                v.guardados.get(k).catch(() => v.guardados.delete(k));
            }
            return v.guardados.get(k);
        }

        async function pintar() {
            const a = v.lista[v.i], turno = ++v.turno, vigente = () => v.abierto && turno === v.turno;
            if (v.limpiar) { v.limpiar(); v.limpiar = null; }
            v.ajustar = null; v.hoja = null; v.zoom = 1;
            const d = P.C.datosArchivo(a.tipo), n = v.lista.length;
            $('.segv-ico').innerHTML = icono(a);
            $('.segv-tit b').textContent = a.nombre || 'Archivo';
            $('.segv-tit small').textContent = [d.nombre, P.tamTxt(a.tam), a.subido_por, P.cuando(a)].filter(Boolean).join(' · ');
            $('.segv-cuenta').hidden = n < 2;
            $('.segv-cuenta').textContent = (v.i + 1) + ' de ' + n;
            $('.is-ant').hidden = $('.is-sig').hidden = n < 2;
            $('.is-ant').disabled = !v.i;
            $('.is-sig').disabled = v.i === n - 1;
            $('[data-v="bajar"]').hidden = Boolean(a.file);
            const tira = $('.segv-tira');
            tira.hidden = n < 2;
            tira.innerHTML = n < 2 ? '' : v.lista.map((x, i) => '<button type="button" data-v="ir" data-i="' + i + '"' + (i === v.i ? ' class="is-aqui" aria-current="true"' : '') + '>' + icono(x) + '<span>' + esc(x.nombre) + '</span></button>').join('');
            const aqui = tira.querySelector('.is-aqui');
            if (aqui && aqui.scrollIntoView) aqui.scrollIntoView({ block: 'nearest', inline: 'center' });
            rotuloZoom();
            const c = $('.segv-cuerpo');
            c.className = 'segv-cuerpo';
            c.scrollTop = c.scrollLeft = 0;
            c.innerHTML = '<div class="segv-aviso"><i class="fas fa-circle-notch fa-spin"></i><b>Abriendo…</b></div>';
            try {
                const blob = await traer(a);
                if (!vigente()) return;
                const bytes = ['jpg', 'png'].includes(a.tipo) ? null : new Uint8Array(await aBytes(blob));
                if (!vigente()) return;
                const esZip = bytes && bytes[0] === 0x50 && bytes[1] === 0x4B;
                if (a.tipo === 'jpg' || a.tipo === 'png') await verImagen(c, blob, a, vigente);
                else if (a.tipo === 'pdf') await verPdf(c, bytes, vigente);
                else if (a.tipo === 'xlsx' || a.tipo === 'xls') verExcel(c, bytes);
                else if (a.tipo === 'docx' || esZip) await verWord(c, bytes, vigente);
                else aviso(c, 'file-word', 'Este Word es del formato anterior (.doc)', 'El navegador no lo puede mostrar. Descárgalo para verlo, o pide que lo suban como .docx o PDF.', a);
            } catch (err) {
                if (!vigente()) return;
                console.warn('[seguimiento] vista previa:', err && (err.message || err));
                v.ajustar = null;
                if (err && err.name === 'PasswordException') aviso(c, 'lock', 'Este PDF tiene contraseña', 'Descárgalo para abrirlo con su contraseña.', a);
                else aviso(c, 'triangle-exclamation', 'No se pudo mostrar este archivo', 'Puede ser la conexión o que el archivo esté dañado. Inténtalo otra vez o descárgalo.', a, true);
            }
            if (vigente()) rotuloZoom();
        }

        const aBytes = b => (typeof b.arrayBuffer === 'function' ? b.arrayBuffer() : new Promise((si, no) => { const r = new FileReader(); r.onload = () => si(r.result); r.onerror = () => no(r.error); r.readAsArrayBuffer(b); }));

        function aviso(c, ico, t, txt, a, otra) {
            c.innerHTML = '<div class="segv-aviso"><i class="fas fa-' + ico + '"></i><b>' + esc(t) + '</b><p>' + esc(txt) + '</p><div>' +
                (otra ? '<button type="button" data-v="otra"><i class="fas fa-rotate-right"></i>Intentar otra vez</button>' : '') +
                (a.file ? '' : '<button type="button" data-v="bajar"><i class="fas fa-download"></i>Descargar</button>') + '</div></div>';
        }

        function verImagen(c, blob, a, vigente) {
            return new Promise((si, no) => {
                const url = URL.createObjectURL(blob);
                v.urls.add(url);
                const img = new Image();
                img.alt = a.nombre || '';
                img.draggable = false;
                img.onerror = () => no(new Error('imagen'));
                img.onload = () => {
                    if (!vigente()) return si();
                    c.classList.add('is-imagen');
                    c.innerHTML = '';
                    c.appendChild(img);
                    v.ajustar = () => {
                        // Con varios archivos se deja lugar a las flechas.
                        const orilla = v.lista.length > 1 && c.clientWidth > 700 ? 160 : 32;
                        const k = Math.min((c.clientWidth - orilla) / img.naturalWidth, (c.clientHeight - 32) / img.naturalHeight, 1) || 1;
                        img.style.width = Math.max(1, Math.round(img.naturalWidth * k * v.zoom)) + 'px';
                    };
                    v.ajustar();
                    si();
                };
                img.src = url;
            });
        }

        async function verPdf(c, bytes, vigente) {
            const lib = global.pdfjsLib;
            if (!lib) throw new Error('Falta pdf.js');
            const tarea = lib.getDocument({ isEvalSupported: false, data: bytes });
            let vivo = true, ojo = null;
            v.limpiar = () => { vivo = false; if (ojo) ojo.disconnect(); tarea.destroy(); };
            const pdf = await tarea.promise;
            const primera = (await pdf.getPage(1)).getViewport({ scale: 1 });
            if (!vigente()) return;
            c.innerHTML = Array.from({ length: pdf.numPages }, (_, i) => '<div class="segv-hoja is-pdf" data-p="' + (i + 1) + '"><canvas></canvas></div>').join('') +
                (pdf.numPages > 1 ? '<span class="segv-pag"></span>' : '');
            const hojas = Array.from(c.querySelectorAll('.segv-hoja')).map(el => ({ el, n: +el.dataset.p, w: primera.width, h: primera.height, cerca: false, hecho: 0 }));
            const ancho = p => Math.round(Math.min(c.clientWidth - 24, 900) * v.zoom * Math.min(1.4, p.w / primera.width));
            const tam = p => { const w = ancho(p); p.el.style.width = w + 'px'; p.el.style.height = Math.round(w * p.h / p.w) + 'px'; };
            const dibujar = async p => {
                const w = ancho(p);
                if (!p.cerca || p.hecho === w || p.ocupada) return;
                p.ocupada = true;
                try {
                    const pag = await pdf.getPage(p.n);
                    const uno = pag.getViewport({ scale: 1 });
                    if (uno.width !== p.w || uno.height !== p.h) { p.w = uno.width; p.h = uno.height; tam(p); }
                    const meta = ancho(p);
                    // Nítido en pantallas finas, sin pasar de lo que aguanta un teléfono.
                    const k = Math.min(meta * Math.min(global.devicePixelRatio || 1, 2), 3000) / uno.width;
                    const vp = pag.getViewport({ scale: k });
                    const nuevo = doc.createElement('canvas');
                    nuevo.width = Math.floor(vp.width); nuevo.height = Math.floor(vp.height);
                    await pag.render({ canvasContext: nuevo.getContext('2d'), viewport: vp }).promise;
                    if (!vivo) return;
                    p.el.replaceChildren(nuevo);
                    p.hecho = meta;
                } catch (e) { if (vivo) console.warn('[seguimiento] página del PDF:', e && (e.message || e)); p.hecho = w; }
                finally { p.ocupada = false; }
                if (vivo && p.cerca && p.hecho !== ancho(p)) dibujar(p);
            };
            const rotulo = () => {
                const r = c.querySelector('.segv-pag');
                if (!r) return;
                const y = c.scrollTop + c.clientHeight / 2;
                const p = hojas.find(x => x.el.offsetTop + x.el.offsetHeight > y) || hojas[hojas.length - 1];
                r.textContent = 'Página ' + p.n + ' de ' + hojas.length;
            };
            v.ajustar = () => { hojas.forEach(tam); hojas.forEach(dibujar); rotulo(); };
            c.onscroll = rotulo;
            v.ajustar();
            // Sólo se dibujan las páginas cercanas; las lejanas se sueltan (memoria del teléfono).
            if (typeof IntersectionObserver === 'function') {
                ojo = new IntersectionObserver(es => es.forEach(x => {
                    const p = hojas[+x.target.dataset.p - 1];
                    p.cerca = x.isIntersecting;
                    if (p.cerca) dibujar(p);
                    else if (p.hecho) { p.el.replaceChildren(); p.hecho = 0; }
                }), { root: c, rootMargin: '120% 0px' });
                hojas.forEach(p => ojo.observe(p.el));
            } else hojas.forEach(p => { p.cerca = true; dibujar(p); });
        }

        async function verWord(c, bytes, vigente) {
            if (!global.JSZip) throw new Error('Falta JSZip');
            const r = await docxAHtml(global.JSZip, bytes);
            if (!vigente()) return;
            c.innerHTML = '<div class="segv-marco"><article class="segv-hoja segv-word" style="width:' + r.ancho + 'px;padding:' + Math.round(r.margen * .8) + 'px ' + r.margen + 'px">' + r.html + '</article></div>' +
                '<p class="segv-nota"><i class="fas fa-circle-info"></i>Vista previa: el acomodo puede variar un poco respecto de Word.</p>';
            const hoja = c.querySelector('.segv-word');
            v.ajustar = () => { hoja.style.zoom = Math.min(1, (c.clientWidth - 24) / r.ancho) * v.zoom; };
            v.ajustar();
        }

        function verExcel(c, bytes) {
            const X = global.XLSX;
            if (!X) throw new Error('Falta el lector de Excel');
            const libro = X.read(bytes, { type: 'array', cellStyles: true, sheetRows: MAX_FILAS + 1 });
            const ocultas = ((libro.Workbook || {}).Sheets || []);
            const visibles = libro.SheetNames.filter((_, i) => !(ocultas[i] && ocultas[i].Hidden));
            const nombres = visibles.length ? visibles : libro.SheetNames;
            c.classList.add('is-excel');
            v.hoja = k => {
                const r = hojaATabla(X, libro.Sheets[nombres[k]]);
                c.innerHTML = '<div class="segv-libro">' + r.html + '</div>' +
                    '<div class="segv-hojas">' + nombres.map((x, i) => '<button type="button" data-v="hoja" data-i="' + i + '"' + (i === k ? ' class="is-aqui"' : '') + '>' + esc(x) + '</button>').join('') +
                    (r.recortada ? '<em>Se ven los primeros ' + MAX_FILAS.toLocaleString('es-MX') + ' renglones y ' + MAX_COLS + ' columnas. Descárgalo para verlo completo.</em>' : '') + '</div>';
                v.ajustar = () => { const t = c.querySelector('.segv-excel'); if (t) t.style.zoom = v.zoom; };
                v.ajustar();
            };
            v.hoja(0);
        }

        function abrir(lista, i) {
            v.lista = (lista || []).filter(Boolean);
            if (!v.lista.length) return;
            asegurar();
            v.i = Math.min(Math.max(0, i || 0), v.lista.length - 1);
            v.foco = doc.activeElement;
            v.abierto = true;
            v.el.hidden = false;
            doc.documentElement.classList.add('segv-on');
            v.el.focus({ preventScroll: true });
            return pintar();
        }

        function cerrar() {
            if (!v.abierto) return;
            v.abierto = false;
            v.turno++;
            if (v.limpiar) { v.limpiar(); v.limpiar = null; }
            v.ajustar = null; v.hoja = null;
            v.el.hidden = true;
            $('.segv-cuerpo').onscroll = null;
            $('.segv-cuerpo').innerHTML = '';
            v.urls.forEach(u => URL.revokeObjectURL(u));
            v.urls.clear();
            v.guardados.clear();
            doc.documentElement.classList.remove('segv-on');
            if (v.foco && v.foco.isConnected && v.foco.focus) v.foco.focus({ preventScroll: true });
        }

        /** Mientras está abierto, el teclado es suyo: Esc cierra, ← → cambian de archivo, + − acercan. */
        function tecla(e) {
            if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
            else if (e.key === 'ArrowLeft' && v.lista.length > 1) { e.preventDefault(); ir(v.i - 1); }
            else if (e.key === 'ArrowRight' && v.lista.length > 1) { e.preventDefault(); ir(v.i + 1); }
            else if (!e.ctrlKey && !e.metaKey && (e.key === '+' || e.key === '-')) { e.preventDefault(); $('[data-v="' + (e.key === '+' ? 'mas' : 'menos') + '"]').click(); }
            else if (e.key === 'Tab') {
                const f = Array.from(v.el.querySelectorAll('button, [tabindex="0"]')).filter(x => !x.disabled && x.offsetParent !== null);
                if (!f.length) return;
                const k = f.indexOf(doc.activeElement);
                if (e.shiftKey ? k <= 0 : k === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
            }
        }

        return { abrir, cerrar, tecla, abierto: () => v.abierto };
    }

    const api = Object.freeze({ crear, docxAHtml, hojaATabla });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else global.SeguimientoVisor = api;
})(typeof window !== 'undefined' ? window : globalThis);
