(function (root, factory) {
    'use strict';
    const cat = (root && root.ColaboradoresCatalogos)
        || (typeof module === 'object' && module.exports ? require('./colaboradores-catalogos.js') : null);
    const api = factory(root, cat);
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.ColabOrganigrama = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, C) {
    'use strict';

    /* Organigrama de Colaboradores.

       Dibuja la Dirección de Operación como está de verdad: cada persona en el
       área donde trabaja. Esa área sale de las columnas «… Comisionado» de
       agenda_2026; quien no tiene comisión capturada queda en su plaza (las
       columnas orgánicas). La estructura es el catálogo REAL de
       js/colaboradores-catalogos.js, y lo que venga capturado fuera de él se
       agrega con borde punteado para que nadie se pierda.

       Reacomodar es arrastrar a una persona a otra área (o «Mover…», que sirve
       también en el teléfono). Eso escribe las mismas columnas «… Comisionado»
       que la ficha, con su historial. El titular de cada área se deduce del
       puesto (Subdirector, Gerente, Coordinador…); si el puesto no lo dice, un
       editor lo fija a mano y se guarda en colab_organigrama_titulares.

       Privacidad: aquí sólo se ve nombre, puesto y foto, lo mismo que en la
       ficha. «Solo cargos» quita nombres y fotos. Nada sale a otro servicio. */

    const NIVELES = Object.freeze(['direccion', 'subdireccion', 'gerencia', 'coordinacion']);
    const ETIQUETA = Object.freeze({ direccion: 'Dirección', subdireccion: 'Subdirección', gerencia: 'Gerencia', coordinacion: 'Coordinación' });
    /* Tipos de área que se pueden agregar. La ficha sólo tiene cuatro columnas
       (dirección… coordinación): lo que no es subdirección ni gerencia se guarda
       en la de coordinación, como ya están en el catálogo las jefaturas, grupos
       y centros. De quién depende no lo limita el tipo. */
    const TIPOS = Object.freeze(['Subdirección', 'Gerencia', 'Coordinación', 'Jefatura', 'Departamento', 'Supervisión', 'Unidad', 'Grupo', 'Centro', 'Servicio']);
    const DO = 'Dirección de Operación';
    const VACIA = Object.freeze({ direccion: '', subdireccion: '', gerencia: '', coordinacion: '' });
    const SIN_AREA = '__sin_area__';
    const TABLA_TITULARES = 'colab_organigrama_titulares';
    const TABLA_AREAS = 'colab_organigrama_areas';

    /* ======================= Lógica (sin pantalla) ======================= */

    function limpiar(v) {
        const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
        return C.esVacio(s) ? '' : s;
    }

    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    /** Clave estable de un área: un tramo por nivel, aunque esté vacío. */
    function claveDe(ruta) {
        const r = ruta || VACIA;
        return NIVELES.map(k => C.normalize(r[k] || '')).join('|');
    }

    function nivelDe(ruta) {
        let nivel = null;
        NIVELES.forEach(k => { if (ruta && ruta[k]) nivel = k; });
        return nivel;
    }

    /** ¿Todo lo que dice a también lo dice b? (a es b o un área de arriba de b) */
    function esAncestro(a, b) {
        if (!a || !b) return false;
        return NIVELES.every(k => !a[k] || C.normalize(a[k]) === C.normalize(b[k] || ''));
    }

    function canonico(catalogo, nivel, valor) {
        return C.buscar(catalogo, nivel, valor) || C.buscar('real', nivel, valor);
    }

    /**
     * Lo capturado en las cuatro columnas → ruta dentro del catálogo real.
     * Toma el nivel más hondo con dato: si está en el catálogo, la ruta es la
     * suya (y llena lo de arriba aunque no se haya capturado); si no, cuelga de
     * lo que haya arriba con el texto tal cual (libre = fuera de catálogo).
     */
    const _rutas = new Map();
    function resolverRuta(valores, catalogo) {
        const v = valores || {};
        // Mucha gente comparte área: se resuelve una vez por combinación.
        const llave = catalogo + '' + NIVELES.map(k => (v[k] == null ? '' : String(v[k]))).join('');
        if (_rutas.has(llave)) return _rutas.get(llave);
        const r = resolverRutaSinMemo(v, catalogo);
        _rutas.set(llave, r);
        return r;
    }

    function resolverRutaSinMemo(v, catalogo) {
        let hondo = -1;
        NIVELES.forEach((k, i) => { if (!C.sinNivel(catalogo, k, v[k])) hondo = i; });
        if (hondo < 0) return null;
        const nivel = NIVELES[hondo];
        const raw = limpiar(v[nivel]);
        if (!raw) return null;
        const canon = canonico(catalogo, nivel, raw);
        if (canon) {
            const candidatos = C.CATALOGOS.real.filter(n => n.nivel === nivel && n.nombre === canon);
            if (candidatos.length) {
                const compatibles = candidatos.filter(n => NIVELES.slice(0, hondo).every(a => {
                    if (C.sinNivel(catalogo, a, v[a])) return true;
                    const ca = canonico(catalogo, a, v[a]);
                    return !ca || n.ruta[a] === ca;
                }));
                const n = compatibles[0] || candidatos[0];
                return { ruta: Object.assign({}, VACIA, n.ruta), libre: false };
            }
        }
        const arriba = Object.assign({}, v);
        NIVELES.slice(hondo).forEach(a => { arriba[a] = ''; });
        // Sin dirección capturada se entiende la de Operación: es su directorio.
        const padre = resolverRuta(arriba, catalogo) || (nivel !== 'direccion' ? { ruta: { direccion: DO } } : null);
        return { ruta: Object.assign({}, VACIA, padre ? padre.ruta : {}, { [nivel]: canon || raw }), libre: true };
    }

    function rutaPlaza(r, get) {
        const org = {};
        NIVELES.forEach(k => { org[k] = get(r, k); });
        return resolverRuta(org, 'organica');
    }

    /**
     * Dónde trabaja una persona. La comisión manda si está marcada como
     * comisionada, o si dice algo distinto de su plaza. Una comisión que sólo
     * repite lo de arriba de su plaza («Dirección de Operación» y nada más) no
     * le quita el detalle que trae la plaza.
     */
    function ubicar(r, get) {
        const com = {};
        NIVELES.forEach(k => { com[k] = get(r, k + '_comisionado'); });
        const rc = resolverRuta(com, 'real');
        const ro = rutaPlaza(r, get);
        const marcado = C.normalizarComisionado(get(r, 'comisionado')) === '1';
        if (rc && (marcado || !ro || !esAncestro(rc.ruta, ro.ruta))) return { ruta: rc.ruta, libre: rc.libre, origen: 'comision' };
        if (ro) return { ruta: ro.ruta, libre: ro.libre, origen: 'plaza' };
        return null;
    }

    /** K11 (Director) > M33 (Subdirector) > N32 (Gerente) > N7 > … > N1. */
    function puntajeNivel(nivel) {
        const m = /^\s*([KMN])\s*-?\s*(\d+)/i.exec(String(nivel || ''));
        if (!m) return 0;
        const n = Number(m[2]);
        const letra = m[1].toUpperCase();
        return letra === 'K' ? 300 - n : letra === 'M' ? 200 + n : 100 + n;
    }

    const JEFE = Object.freeze({
        direccion: /^directora?\b/,
        subdireccion: /^subdirectora?\b/,
        gerencia: /^gerente\b/,
        coordinacion: /^(?:coordinador|coordinadora|jefe|jefa|comandante)\b/,
    });

    /** ¿El puesto dice que manda en un área de ese nivel? */
    function esJefe(puesto, nivel) {
        const p = C.normalize(puesto);
        if (!p) return false;
        if (/\bencargad[oa]\b/.test(p)) return true;
        return Boolean(JEFE[nivel] && JEFE[nivel].test(p));
    }

    // Un solo comparador para todos: armar uno por cada comparación (localeCompare) es lo lento.
    const ALFABETO = new Intl.Collator('es');
    function porRango(a, b) {
        return (puntajeNivel(b.nivel) - puntajeNivel(a.nivel)) || ALFABETO.compare(a.nombre, b.nombre);
    }

    /**
     * Titular del área: el fijado a mano (si sigue ahí), si no el de puesto de
     * mando más alto. En una coordinación sin coordinador se toma a quien tenga
     * el nivel más alto, si es uno solo. Si no hay nadie: vacante.
     */
    function elegirTitular(nodo, fijos, todas) {
        const fijo = fijos && fijos.get ? fijos.get(nodo.clave) : null;
        if (fijo) {
            const p = nodo.personas.find(x => x.num && x.num === fijo);
            if (p) return { persona: p, fijo: true, encargado: !esJefe(p.puesto, nodo.nivel) || /\bencargad/.test(C.normalize(p.puesto)) };
            // A cargo de esta área sin dejar la suya (p. ej. un subdirector que también lleva una gerencia).
            const otra = todas && todas.get ? todas.get(fijo) : null;
            if (otra) return { persona: otra, fijo: true, deOtraArea: true, encargado: !esJefe(otra.puesto, nodo.nivel) || /\bencargad/.test(C.normalize(otra.puesto)) };
        }
        const jefes = nodo.personas.filter(p => esJefe(p.puesto, nodo.nivel)).sort(porRango);
        if (jefes.length) return { persona: jefes[0], fijo: false, encargado: /\bencargad/.test(C.normalize(jefes[0].puesto)) };
        if (nodo.nivel === 'coordinacion' && nodo.personas.length) {
            const orden = nodo.personas.slice().sort(porRango);
            const unico = orden.length === 1 || puntajeNivel(orden[0].nivel) > puntajeNivel(orden[1].nivel);
            if (unico) return { persona: orden[0], fijo: false, encargado: false, deducido: true };
        }
        return null;
    }

    function asegurarNodo(m, ruta, libre) {
        const clave = claveDe(ruta);
        if (m.nodos.has(clave)) {
            const ya = m.nodos.get(clave);
            if (!libre) ya.libre = false;
            return ya;
        }
        const nivel = nivelDe(ruta);
        const idx = NIVELES.indexOf(nivel);
        const rutaPadre = Object.assign({}, ruta);
        NIVELES.slice(idx).forEach(k => { rutaPadre[k] = ''; });
        const padre = nivelDe(rutaPadre) ? asegurarNodo(m, rutaPadre, true) : null;
        const nodo = {
            clave, nivel, nombre: ruta[nivel], ruta: Object.assign({}, VACIA, ruta), libre: Boolean(libre),
            padre, hijos: [], personas: [], vacantes: [], titular: null, total: 0,
        };
        m.nodos.set(clave, nodo);
        (padre ? padre.hijos : m.raices).push(nodo);
        return nodo;
    }

    /* ---------- Áreas acomodadas a mano (colab_organigrama_areas) ----------
       Nada de esto reescribe la ficha de nadie: son reglas de lectura.
         mover    · «clave» pasa a depender de otra área (ruta.padre). Su tarjeta,
                    su gente y sus áreas siguen igual; sólo cambia de quién cuelga,
                    sin límite de niveles.
                    Con unir = true es una tarjeta borrada: su gente se dibuja en
                    el área «ruta» (ruta.solo: las áreas a su cargo no se tocan).
                    Sin padre ni unir: reglas de la primera versión, que cambiaban
                    la ruta; se siguen leyendo.
         agregar  · un área que no estaba; se dibuja aunque no tenga a nadie.
         ocultar  · quita la tarjeta mientras esté vacía.
         distinta · dos áreas de nombre parecido que NO son la misma: ya no se
                    sugiere unirlas.
       Por ser reglas, una captura vieja («Coord. Rampa») cae sola en su lugar,
       y también la de gente nueva que se capture igual. */

    function rutaLimpia(r) {
        if (!r || typeof r !== 'object') return null;
        const o = Object.assign({}, VACIA);
        NIVELES.forEach(k => { o[k] = limpiar(r[k]); });
        return nivelDe(o) ? o : null;
    }

    function soloRuta(r) {
        const o = {};
        NIVELES.forEach(k => { o[k] = (r && r[k]) || ''; });
        return o;
    }

    function prepararAreas(filas) {
        const a = { mover: new Map(), depende: new Map(), agregar: [], ocultar: new Set(), distintas: new Set(), ajustes: new Map() };
        (filas || []).forEach(f => {
            if (!f || !f.clave) return;
            const clave = String(f.clave);
            const ruta = rutaLimpia(f.ruta);
            const padre = f.ruta && typeof f.ruta === 'object' ? rutaLimpia(f.ruta.padre) : null;
            const origen = rutaLimpia(f.origen);
            if (f.accion === 'mover' && padre && origen) a.depende.set(clave, { clave, padre, origen, por: f.ruta.por || null });
            else if (f.accion === 'mover' && ruta) a.mover.set(clave, { clave, hacia: ruta, origen, unir: Boolean(f.unir), solo: Boolean(f.ruta.solo) });
            else if (f.accion === 'agregar' && ruta) a.agregar.push({ clave: claveDe(ruta), ruta, tipo: limpiar(f.ruta.tipo).slice(0, 40) });
            else if (f.accion === 'ocultar') a.ocultar.add(clave);
            else if (f.accion === 'distinta') a.distintas.add(clave);
            else if (f.accion === 'ajuste' && f.ruta && typeof f.ruta === 'object') {
                a.ajustes.set(clave, {
                    nombre: limpiar(f.ruta.nombre).slice(0, 140),
                    cargo: limpiar(f.ruta.cargo).slice(0, 160),
                    sinLinea: f.ruta.sin_linea === true,
                });
            }
        });
        return a;
    }

    /** La ruta cortada en el nivel i (lo de abajo, vacío). */
    function hasta(ruta, i) {
        const r = Object.assign({}, VACIA);
        NIVELES.forEach((k, j) => { if (j <= i) r[k] = (ruta && ruta[k]) || ''; });
        return r;
    }

    /**
     * Ruta capturada → ruta donde se dibuja. Busca la regla del área más honda
     * que la contiene; lo que cuelga debajo se va con ella (y si cambia de
     * nivel, baja o sube los mismos niveles). Las reglas encadenadas se siguen
     * y una vuelta en círculo se corta.
     */
    function remapear(ruta, areas) {
        if (!ruta || !areas || !areas.mover || !areas.mover.size) return { ruta, movida: false, unida: false };
        let r = ruta;
        let movida = false;
        let unida = false;
        const vistas = new Set();
        for (;;) {
            let regla = null;
            let i = NIVELES.length - 1;
            for (; i >= 0; i--) {
                if (!r[NIVELES[i]]) continue;
                regla = areas.mover.get(claveDe(hasta(r, i)));
                // «solo»: la regla es de esa área, no de las que tiene a su cargo.
                if (regla && regla.solo && NIVELES.some((k, j) => j > i && r[k])) regla = null;
                if (regla) break;
            }
            if (!regla || vistas.has(regla.clave)) break;
            vistas.add(regla.clave);
            const delta = NIVELES.indexOf(nivelDe(regla.hacia)) - i;
            const nueva = Object.assign({}, VACIA, regla.hacia);
            let debajo = false;
            NIVELES.forEach((k, j) => {
                if (j <= i || !r[k]) return;
                debajo = true;
                if (j + delta < NIVELES.length) nueva[NIVELES[j + delta]] = r[k];
            });
            if (!debajo) { movida = true; if (regla.unir) unida = true; }
            r = nueva;
        }
        return { ruta: r, movida, unida };
    }

    function esRaiz(n) {
        return Boolean(n) && n.nivel === 'direccion' && C.normalize(n.nombre) === C.normalize(DO);
    }

    /** ¿«b» está a cargo de «a» (en el árbol dibujado)? */
    function cuelgaDe(b, a) {
        for (let x = b && b.padre; x; x = x.padre) if (x === a) return true;
        return false;
    }

    /** ¿Puede «a» pasar a depender de «b»? Sin límite de niveles. → { ok } o { motivo }. */
    function puedeDepender(a, b) {
        if (!a || !b || a === b) return { motivo: 'Es la misma área.' };
        if (esRaiz(a)) return { motivo: 'La Dirección de Operación es la cabeza del organigrama.' };
        if (cuelgaDe(b, a)) return { motivo: '«' + b.nombre + '» está a cargo de «' + a.nombre + '».' };
        if (a.padre === b) return { motivo: '«' + a.nombre + '» ya depende de «' + b.nombre + '».' };
        return { ok: true };
    }

    /** ¿Se puede unir «a» con «b»? (lo de «a» pasa a «b») → { ok } o { motivo }. */
    function puedeUnir(a, b) {
        if (!a || !b || a === b) return { motivo: 'Es la misma área.' };
        if (esRaiz(a)) return { motivo: 'La Dirección de Operación es la cabeza del organigrama.' };
        if (cuelgaDe(b, a)) return { motivo: '«' + b.nombre + '» está a cargo de «' + a.nombre + '».' };
        return { ok: true };
    }

    /** La ruta del área de arriba, según lo capturado. */
    function arribaDe(ruta) {
        const r = hasta(ruta, NIVELES.indexOf(nivelDe(ruta)) - 1);
        return r;
    }

    /** Nombres desde la cabeza hasta el área, como está dibujado. */
    function caminoDe(n) {
        const c = [];
        for (let x = n; x && c.length < 40; x = x.padre) c.unshift(x.nombre);
        return c;
    }

    /**
     * Cuelga cada área acomodada a mano de la que se eligió. Primero se decide
     * todo y luego se mueve, para que el orden de las reglas no importe; una
     * regla que cerraría un círculo se ignora.
     */
    function acomodar(m, areas, donde) {
        const nuevo = new Map();
        areas.depende.forEach(d => {
            const n = asegurarNodo(m, donde(d.origen).ruta, false);
            const p = asegurarNodo(m, donde(d.padre).ruta, true);
            if (n === p || esRaiz(n)) return;
            nuevo.set(n, { p, d });
        });
        const arriba = x => (nuevo.has(x) ? nuevo.get(x).p : x.padre);
        Array.from(nuevo.keys()).forEach(n => {
            const vistos = new Set([n]);
            for (let x = arriba(n); x; x = arriba(x)) {
                if (x === n) { nuevo.delete(n); return; }
                if (vistos.has(x)) return;
                vistos.add(x);
            }
        });
        nuevo.forEach(({ p, d }, n) => {
            const lista = n.padre ? n.padre.hijos : m.raices;
            lista.splice(lista.indexOf(n), 1);
            n.padreNatural = n.padre;
            n.padre = p;
            n.depende = d;
            p.hijos.push(n);
        });
    }

    /* ---------- Áreas que parecen la misma ---------- */

    // Palabras que no distinguen un área de otra («Coordinación de …»).
    const RELLENO = new Set(('coordinacion coord coordinador coordinadora gerencia gerente subdireccion subdir subdirector subdirectora '
        + 'direccion director directora jefatura jefe jefa departamento depto area oficina unidad encargado encargada '
        + 'de del la las el los y e en para a al por con').split(' '));

    function columnaDeTipo(tipo) {
        const t = C.normalize(tipo);
        return t === 'subdireccion' ? 'subdireccion' : t === 'gerencia' ? 'gerencia' : 'coordinacion';
    }

    /** «Jefatura», «Grupo»…: el que se eligió al agregarla, o el que dice su nombre. */
    function tipoDe(n) {
        if (n.tipo) return n.tipo;
        const primera = C.normalize(n.nombre).split(' ')[0];
        return TIPOS.find(t => C.normalize(t) === primera) || ETIQUETA[n.nivel];
    }

    function nombreBase(nombre) {
        return C.normalize(nombre).replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w && !RELLENO.has(w));
    }

    function distancia(a, b) {
        if (a === b) return 0;
        let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
        for (let i = 1; i <= a.length; i++) {
            const cur = [i];
            for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            prev = cur;
        }
        return prev[b.length];
    }

    /** 0…1: qué tanto se parecen dos nombres de área (sin «Coordinación de…»). */
    function parecido(a, b) {
        const x = Array.isArray(a) ? a : nombreBase(a);
        const y = Array.isArray(b) ? b : nombreBase(b);
        if (!x.length || !y.length) return 0;
        // «Turno 1» y «Turno 2», «Norte» y «Sur»: un número o una letra sueltos las hacen distintas.
        const marca = w => /^(\d+|[a-z]|i{1,3}|iv|vi{0,3}|ix|x)$/.test(w);
        const mx = x.filter(marca).sort().join(' ');
        const my = y.filter(marca).sort().join(' ');
        if (mx !== my) return 0;
        const sx = new Set(x);
        const sy = new Set(y);
        let comun = 0;
        sx.forEach(w => { if (sy.has(w)) comun++; });
        const jac = comun / (sx.size + sy.size - comun);
        if (jac >= UMBRAL_PARECIDO) return jac;
        const jx = x.join(' ');
        const jy = y.join(' ');
        const largo = Math.max(jx.length, jy.length);
        if (Math.abs(jx.length - jy.length) > largo * 0.3) return jac;
        return Math.max(jac, 1 - distancia(jx, jy) / largo);
    }
    const UMBRAL_PARECIDO = 0.8;

    function llaveDistintas(a, b) {
        return [a, b].sort().join('##');
    }

    /**
     * Pares de áreas que parecen la misma capturada de dos formas. Al menos una
     * debe venir de fuera del catálogo (o agregada a mano): el catálogo ya está
     * revisado. Una a cargo de la otra no cuenta («Gerencia de Rampa» y su
     * «Coordinación de Rampa» son dos).
     */
    function buscarParecidas(m, distintas) {
        const lista = [];
        m.nodos.forEach(n => { n.parecidas = []; const b = nombreBase(n.nombre); if (b.length && !esRaiz(n)) lista.push([n, b]); });
        const pares = [];
        for (let i = 0; i < lista.length; i++) {
            for (let j = i + 1; j < lista.length; j++) {
                const [a, ba] = lista[i];
                const [b, bb] = lista[j];
                if (!(a.libre || b.libre || a.agregada || b.agregada)) continue;
                if (cuelgaDe(a, b) || cuelgaDe(b, a)) continue;
                if (distintas && distintas.has(llaveDistintas(a.clave, b.clave))) continue;
                const s = parecido(ba, bb);
                if (s < UMBRAL_PARECIDO) continue;
                pares.push({ a, b, s });
                a.parecidas.push({ otro: b, s });
                b.parecidas.push({ otro: a, s });
            }
        }
        m.nodos.forEach(n => n.parecidas.sort((x, y) => y.s - x.s));
        return pares.sort((x, y) => y.s - x.s);
    }

    function personaDe(r, get) {
        return {
            num: limpiar(get(r, 'num')),
            nombre: limpiar(get(r, 'nombre')) || 'Sin nombre',
            puesto: limpiar(get(r, 'puesto')),
            nivel: limpiar(get(r, 'nivel')),
            foto: limpiar(get(r, 'foto')),
            registro: r,
        };
    }

    /**
     * Registros de agenda_2026 → árbol. Cuenta a la misma gente que el Resumen
     * (js/colaboradores-directory-policy.js): activos, sin duplicados ni bajas.
     * Las vacantes se cuelgan aparte, sólo como plazas.
     */
    function construirModelo(registros, opts) {
        const o = opts || {};
        const get = o.get || ((r, k) => r && r[k]);
        const policy = o.policy;
        const uni = policy.buildUniverse(registros || [], { get, today: o.today || new Date() });
        const areas = o.areas && o.areas.mover ? o.areas : prepararAreas(o.areas);
        const donde = ruta => remapear(ruta, areas);
        const m = { nodos: new Map(), raices: [], sinArea: [], personas: [], ocultos: [], vacantes: 0, ocultas: [], borradas: [], parecidas: [], areas };
        C.CATALOGOS.real.forEach(n => asegurarNodo(m, donde(Object.assign({}, VACIA, n.ruta)).ruta, false));
        areas.agregar.forEach(a => {
            const d = donde(a.ruta);
            if (d.unida) return;
            const n = asegurarNodo(m, d.ruta, false);
            n.agregada = a.clave;
            n.tipo = a.tipo;
        });

        uni.included.forEach(r => {
            const p = personaDe(r, get);
            const u = ubicar(r, get);
            p.origen = u ? u.origen : null;
            m.personas.push(p);
            if (!u) { p.clave = SIN_AREA; m.sinArea.push(p); return; }
            const d = donde(u.ruta);
            const nodo = asegurarNodo(m, d.ruta, u.libre && !d.movida);
            p.clave = nodo.clave;
            nodo.personas.push(p);
        });

        uni.excluded.filter(x => x.reason === policy.REASONS.VACANCY).forEach(x => {
            const u = ubicar(x.record, get);
            if (!u) return;
            asegurarNodo(m, donde(u.ruta).ruta, true).vacantes.push({ puesto: limpiar(get(x.record, 'puesto')) || 'Plaza sin puesto' });
            m.vacantes++;
        });

        /* Quien existe en el directorio pero no sale en el organigrama: se puede
           buscar y agregar a un área. Las bajas, vacantes y duplicados no. */
        const R = policy.REASONS;
        const motivos = { [R.COMMISSIONED_OUT]: 'comisionado fuera', [R.OUTSIDE_DIRECTION]: 'sin palomita de la Dirección', [R.OTHER]: 'sin estatus' };
        const vistos = new Set(m.personas.map(p => p.num).filter(Boolean));
        uni.excluded.forEach(x => {
            if (!motivos[x.reason]) return;
            if (x.reason === R.OTHER && C.normalize(get(x.record, 'estatus'))) return;   // otro estatus (licencia…): no se toca
            const p = personaDe(x.record, get);
            if (!p.num || !limpiar(get(x.record, 'nombre')) || vistos.has(p.num)) return;
            vistos.add(p.num);
            p.clave = null;
            p.oculto = x.reason;
            p.motivo = motivos[x.reason];
            m.ocultos.push(p);
        });
        m.ocultos.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

        acomodar(m, areas, donde);

        // Tarjetas borradas: se van mientras estén vacías (y las que quedan vacías al irse otra).
        for (let hubo = true; hubo;) {
            hubo = false;
            Array.from(m.nodos.values()).forEach(n => {
                if (!areas.ocultar.has(n.clave) || esRaiz(n)) return;
                if (n.personas.length || n.vacantes.length || n.hijos.length) { n.quitadaConGente = true; return; }
                const lista = n.padre ? n.padre.hijos : m.raices;
                lista.splice(lista.indexOf(n), 1);
                m.nodos.delete(n.clave);
                m.ocultas.push(n);
                hubo = true;
            });
        }
        areas.mover.forEach(r => {
            if (!r.unir || m.nodos.has(r.clave)) return;
            m.borradas.push({ clave: r.clave, nombre: r.origen ? r.origen[nivelDe(r.origen)] : 'Área', ruta: r.origen, destino: m.nodos.get(claveDe(donde(r.hacia).ruta)) || null });
        });
        m.ocultas.forEach(n => { if (!m.borradas.some(x => x.clave === n.clave)) m.borradas.push({ clave: n.clave, nombre: n.nombre, ruta: n.ruta, destino: null }); });
        m.borradas.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
        // Para el panel: qué se movió o se unió a cada área (y poder deshacerlo).
        areas.mover.forEach(regla => {
            const n = m.nodos.get(claveDe(donde(regla.hacia).ruta));
            if (n) (n.llegaron = n.llegaron || []).push(regla);
        });

        const total = n => { n.total = n.personas.length + n.hijos.reduce((s, h) => s + total(h), 0); return n.total; };
        m.raices.forEach(total);
        // Cómo se ve cada tarjeta (lo que se editó a mano). La clave y la ruta no cambian:
        // a la gente se le sigue escribiendo el nombre capturado.
        areas.ajustes.forEach((aj, clave) => {
            const n = m.nodos.get(clave);
            if (!n) return;
            if (aj.nombre && aj.nombre !== n.nombre) { n.nombreCapturado = n.nombre; n.nombre = aj.nombre; }
            if (aj.cargo) n.cargoTexto = aj.cargo;
            if (aj.sinLinea) n.sinLinea = true;
        });
        m.parecidas = buscarParecidas(m, areas.distintas);
        const porNum = new Map(m.personas.filter(p => p.num).map(p => [p.num, p]));
        m.nodos.forEach(n => { n.personas.sort(porRango); n.titular = elegirTitular(n, o.titulares, porNum); });
        // Lo que lleva además de su área, para decirlo en su ficha del organigrama.
        m.nodos.forEach(n => { const t = n.titular; if (t && t.deOtraArea) (t.persona.tambien = t.persona.tambien || []).push(n); });
        m.sinArea.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
        return m;
    }

    /**
     * Quién encabeza cada área según el mapa del organigrama, que es lo real: la
     * gente va donde está comisionada, con los titulares fijados a mano y las áreas
     * acomodadas. Para que otros módulos (Seguimiento) lo usen sin abrir el organigrama.
     * o: { filas, get, policy, cliente, nivel } → [{ clave, nivel, nombre, capturado,
     *     ruta, cargo, titular: { num, nombre, puesto, encargado, fijo } | null }]
     */
    async function titularesDelMapa(o) {
        const opts = o || {};
        const filas = Array.isArray(opts.filas) ? opts.filas : [];
        if (!filas.length || !opts.policy || typeof opts.get !== 'function') return [];
        const titulares = new Map();
        let areasFilas = [];
        try {
            const sb = typeof opts.cliente === 'function' ? await opts.cliente() : null;
            if (sb) {
                const leer = q => Promise.resolve(q).catch(e => ({ error: e }));
                const [t, a] = await Promise.all([
                    leer(sb.from(TABLA_TITULARES).select('area,num_empleado').limit(2000)),
                    leer(sb.from(TABLA_AREAS).select('clave,accion,ruta,origen,unir,actualizado_en').limit(5000)),
                ]);
                if (t && !t.error) (t.data || []).forEach(f => { if (f && f.area && f.num_empleado) titulares.set(String(f.area), String(f.num_empleado).trim()); });
                if (a && !a.error) areasFilas = (a.data || []).filter(f => f && f.clave && f.accion);
            }
        } catch (_) { /* sin esas tablas, el mapa sale sólo de lo capturado */ }
        const m = construirModelo(filas, { get: opts.get, policy: opts.policy, titulares, areas: prepararAreas(areasFilas) });
        const out = [];
        m.nodos.forEach(n => {
            if (opts.nivel && n.nivel !== opts.nivel) return;
            const t = n.titular;
            out.push({
                clave: n.clave, nivel: n.nivel, nombre: n.nombre, capturado: n.nombreCapturado || n.nombre,
                ruta: Object.assign({}, n.ruta), cargo: n.cargoTexto || '',
                // De quién depende (con las áreas acomodadas) y quiénes están ahí: para la cadena de validación.
                padre: n.padre ? n.padre.clave : null,
                nums: n.personas.map(p => p.num).filter(Boolean),
                titular: t ? { num: t.persona.num || null, nombre: t.persona.nombre, puesto: t.persona.puesto || '', encargado: Boolean(t.encargado), fijo: Boolean(t.fijo) } : null,
            });
        });
        return out;
    }

    /**
     * Qué columnas cambian al llevar a alguien a otra área. Si la lleva a su
     * propia plaza, deja de estar comisionado y se limpia la comisión; si no,
     * queda comisionado ahí, con «----» en los niveles que esa área no tiene
     * (como la planilla).
     */
    function cambiosParaMover(r, get, rutaDestino) {
        const ro = rutaPlaza(r, get);
        const aSuPlaza = Boolean(ro) && claveDe(ro.ruta) === claveDe(rutaDestino);
        const nuevos = { comisionado: aSuPlaza ? '0' : '1' };
        NIVELES.forEach(k => { nuevos[k + '_comisionado'] = aSuPlaza ? '' : (rutaDestino[k] || '----'); });
        const cambios = [];
        Object.keys(nuevos).forEach(campo => {
            const antes = String(get(r, campo) == null ? '' : get(r, campo)).trim();
            const despues = nuevos[campo];
            const igual = campo === 'comisionado'
                ? C.normalizarComisionado(antes) === despues
                : antes === despues || (C.esVacio(antes) && C.esVacio(despues));
            if (!igual) cambios.push({ campo, valor_anterior: antes || null, valor_nuevo: despues || null });
        });
        return cambios;
    }

    /** Lo que además hay que cambiar para que alguien que no salía, salga. */
    function cambiosParaIncluir(p, get, policy) {
        if (!p || !p.oculto) return [];
        const R = policy.REASONS;
        if (p.oculto === R.OUTSIDE_DIRECTION) {
            const antes = get(p.registro, 'pertenece_direccion');
            return [{ campo: 'pertenece_direccion', valor_anterior: antes == null ? null : String(antes), valor_nuevo: true, texto: 'Se marca que pertenece a la Dirección de Operación.' }];
        }
        if (p.oculto === R.OTHER) return [{ campo: 'estatus', valor_anterior: null, valor_nuevo: 'Activo', texto: 'No tenía estatus: queda como Activo.' }];
        return [];
    }

    /** Recorre el árbol en orden de dibujo. */
    function recorrer(m, fn) {
        const ir = (n, hondo) => { fn(n, hondo); n.hijos.forEach(h => ir(h, hondo + 1)); };
        m.raices.forEach(r => ir(r, 0));
    }

    function abreviar(nombre) {
        return String(nombre || '')
            .replace(/^Subdirección de /, 'Subdir. de ')
            .replace(/^Coordinación de /, 'Coord. de ')
            .replace(/^Dirección de /, 'Dirección de ');
    }

    /* La memoria de fotos la lleva js/employee-photo-upload.js (compartida con la ficha). */
    function fotoConocida(num) {
        const f = root && root.employeePhotoUpload;
        return f && typeof f.fotoConocida === 'function' ? f.fotoConocida(num) : undefined;
    }
    function recordarFoto(num, ext) {
        const f = root && root.employeePhotoUpload;
        if (f && typeof f.recordarFoto === 'function') f.recordarFoto(num, ext);
    }

    /* ---------- Miniaturas ----------
       Muchas fotos son de 4,000 × 4,000 puntos (más de 1 MB, y unos 60 MB ya abiertas) y aquí
       se ven en un círculo de 30 a 84. Con los equipos desplegados eran cientos a la vez y el
       mapa se trababa. Ahora de cada una se hace una miniatura fuera del hilo que dibuja, sólo
       cuando su círculo está a la vista y de tres en tres. Se quedan en memoria, no en el
       equipo: son fotos de personas. Donde el navegador no sepa hacerlo, la foto va directa. */
    const LADO_MINI = 176;
    const A_LA_VEZ = 3;
    let _minis = new Map();          // dirección de la foto → { promesa, url, blob, falta }
    let _minisDesde = 0;
    const _filaMinis = [];
    let _haciendo = 0;

    function hayMiniaturas() {
        return Boolean(root && typeof root.createImageBitmap === 'function' && typeof root.fetch === 'function' && typeof root.MutationObserver === 'function');
    }
    function imgMini(src, url, ini) {
        return '<img src="' + esc(url) + '" alt="" decoding="async" draggable="false" data-grande="' + esc(src) + '" data-ini="' + ini + '">';
    }
    /** Recorta al centro y deja la foto en un cuadrito ligero. */
    async function hacerMiniatura(src) {
        const r = await root.fetch(src);
        if (!r.ok) return { falta: r.status === 400 || r.status === 404 };
        // Se abre ya reducida (el navegador lo hace fuera del hilo que dibuja el mapa).
        const bmp = await root.createImageBitmap(await r.blob(), { resizeWidth: Math.round(LADO_MINI * 1.4), resizeQuality: 'medium' });
        const lado = Math.min(bmp.width, bmp.height);
        const c = root.document.createElement('canvas');
        c.width = c.height = LADO_MINI;
        c.getContext('2d').drawImage(bmp, (bmp.width - lado) / 2, (bmp.height - lado) / 2, lado, lado, 0, 0, LADO_MINI, LADO_MINI);
        bmp.close();
        const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.86));
        c.width = c.height = 0;
        return blob ? { blob, url: root.URL.createObjectURL(blob) } : {};
    }
    /** La miniatura de esa foto: hecha, en camino o a la fila. `sirve` avisa si ya no hace falta. */
    function miniatura(src, sirve) {
        const ya = _minis.get(src);
        if (ya) { ya.sirve = ya.sirve && sirve ? algunaDe(ya.sirve, sirve) : null; return ya.promesa; }
        const x = { sirve: sirve || null };
        x.promesa = new Promise(ok => { x.ok = ok; });
        _minis.set(src, x);
        _filaMinis.push([src, x]);
        avanzarMinis();
        return x.promesa;
    }
    function algunaDe(a, b) { return () => a() || b(); }
    function avanzarMinis() {
        while (_haciendo < A_LA_VEZ && _filaMinis.length) {
            const [src, x] = _filaMinis.pop();                       // primero lo último que se puso a la vista
            if (x.sirve && !x.sirve()) { if (_minis.get(src) === x) _minis.delete(src); x.ok({ saltada: true }); continue; }
            _haciendo++;
            hacerMiniatura(src).catch(() => ({})).then(m => {
                _haciendo--;
                Object.assign(x, m);
                if (!m.url && !m.falta && _minis.get(src) === x) _minis.delete(src);      // falló la red: se podrá volver a intentar
                x.ok(m);
                avanzarMinis();
            });
        }
    }
    /** Cada tanto se olvidan, por si alguien cambió su foto. */
    function renovarMinis() {
        if (Date.now() - _minisDesde < 10 * 60 * 1000) return;
        const viejas = _minis;
        _minis = new Map();
        _minisDesde = Date.now();
        setTimeout(() => viejas.forEach(x => { if (x.url) root.URL.revokeObjectURL(x.url); }), 60000);
    }

    const _esperan = new Set();      // círculos con iniciales que aún no tienen su foto
    let _fotosT = null;
    /** Su círculo está en la pantalla y a un tamaño en que se reconoce a alguien. */
    function seDistingue(span, cajas) {
        const M = 80;
        const dentro = r => r.right > -M && r.bottom > -M && r.left < root.innerWidth + M && r.top < root.innerHeight + M;
        if (!span.isConnected) return false;
        // Primero su equipo: si está fuera de la pantalla, ni se mide a cada quien.
        const eq = cajas && span.closest('.og-eq');
        if (eq) {
            if (!cajas.has(eq)) cajas.set(eq, dentro(eq.getBoundingClientRect()));
            if (!cajas.get(eq)) return false;
        }
        const r = span.parentElement.getBoundingClientRect();
        return r.width >= 13 && dentro(r);
    }
    /** Trae las fotos de lo que se está viendo. Se espera a que el mapa se quede quieto. */
    function programarFotos() {
        if (!_esperan.size) return;
        clearTimeout(_fotosT);
        _fotosT = setTimeout(() => {
            const cajas = new Map();
            const toca = [];
            _esperan.forEach(s => {
                if (!s.isConnected) _esperan.delete(s);
                else if (seDistingue(s, cajas)) toca.push(s);
            });
            toca.reverse().forEach(s => { _esperan.delete(s); traerFoto(s); });      // la fila atiende primero lo último
        }, 120);
    }
    /** Apunta los círculos con iniciales conforme se van dibujando, en el mapa y en el panel. */
    function vigilarFotos(el) {
        if (!hayMiniaturas()) return;
        const apuntar = x => { if (x.dataset.foto) _esperan.add(x); else x.querySelectorAll('[data-foto]').forEach(s => _esperan.add(s)); };
        new root.MutationObserver(ms => {
            ms.forEach(m => m.addedNodes.forEach(x => { if (x.nodeType === 1) apuntar(x); }));
            programarFotos();
        }).observe(el, { childList: true, subtree: true });
        el.addEventListener('scroll', programarFotos, { passive: true, capture: true });
        el.addEventListener('shown.bs.modal', programarFotos);
        apuntar(el);
        programarFotos();
    }
    async function traerFoto(span) {
        let src = span.dataset.foto;
        const num = span.dataset.num;
        let ext = span.dataset.ext;
        for (;;) {
            const m = await miniatura(src, () => seDistingue(span));
            if (m.url) {
                if (num && ext && ext !== 'jpg') recordarFoto(num, ext);
                if (span.isConnected) span.outerHTML = imgMini(src, m.url, esc(span.dataset.ini)).replace('<img ', '<img class="og-llega" ');
                return;
            }
            // Cuando le tocaba ya no se veía: se vuelve a vigilar por si regresa.
            if (m.saltada && span.isConnected) { _esperan.add(span); programarFotos(); }
            if (!m.falta) return;                                   // sin red: se queda con sus iniciales
            // Unos cuantos sólo tienen su foto en png o jpeg: se prueba y se recuerda.
            const otra = { jpg: 'png', png: 'jpeg' }[ext];
            if (!num || !otra) { if (num) recordarFoto(num, ''); return; }
            ext = otra;
            src = src.replace(/\.(?:jpg|png)(\?.*)?$/, '.' + otra);
        }
    }

    function iniciales(nombre) {
        return String(nombre || '').trim().split(/\s+/).slice(0, 2).map(w => w.charAt(0).toUpperCase()).join('') || '?';
    }

    /* ======================= Dibujo ======================= */

    function avatar(p, o, chico) {
        if (o.modo === 'cargos') return '<i class="fas fa-user-tie" aria-hidden="true"></i>';
        if (!p) return '<i class="fas fa-user-plus" aria-hidden="true"></i>';
        const ini = esc(iniciales(p.nombre));
        // Un solo intento por foto: probar cuatro extensiones por tarjeta eran
        // cientos de peticiones fallidas y hacía lenta la pantalla.
        const exts = o.fotoExts && o.fotoExts.length ? o.fotoExts : ['jpg'];
        // Quien ya se sabe que no tiene foto, ni se pide; quien la tiene en png, se pide en png.
        const sabida = !p.foto && o.fotoBase && p.num ? fotoConocida(p.num) : undefined;
        if (sabida === '') return '<span class="og-ini">' + ini + '</span>';
        const ext = sabida || exts[0];
        const src = p.foto || (o.fotoBase && p.num ? o.fotoBase + encodeURIComponent(p.num) + '.' + ext : '');
        if (!src) return '<span class="og-ini">' + ini + '</span>';
        const pista = !p.foto && o.fotoBase && p.num ? ' data-num="' + esc(p.num) + '" data-ext="' + esc(ext) + '"' : '';
        // En pantalla, la miniatura: si ya está hecha, sale de una vez; si no, sus iniciales mientras llega.
        if (!o.exportar && hayMiniaturas() && /^https?:/i.test(src)) {
            const lista = _minis.get(src);
            return lista && lista.url ? imgMini(src, lista.url, ini)
                : '<span class="og-ini" data-foto="' + esc(src) + '" data-ini="' + ini + '"' + pista + '>' + ini + '</span>';
        }
        return '<img src="' + esc(src) + '" alt="" loading="lazy" decoding="async" draggable="false"' + (chico ? ' width="34" height="34"' : '') + ' data-ini="' + ini + '"' + pista + '>';
    }

    /* ---------- El equipo de cada tarjeta: compacto (sólo el número) o desplegado ---------- */

    /** Si hay a quién enseñar, sin armar la lista (se pregunta por cada tarjeta). */
    function hayEquipo(n, o) {
        const p = n.titular && n.titular.persona;
        return n.personas.some(x => x !== p) || (o.modo === 'cargos' && n.vacantes.length > 0);
    }

    /** A quién se enseña al desplegar: la gente del área sin su titular (ya está en la tarjeta).
        En «Solo cargos», los puestos con cuántas plazas hay de cada uno, sin nombres. */
    function equipoDe(n, o) {
        const p = n.titular && n.titular.persona;
        const resto = n.personas.filter(x => x !== p);
        if (o.modo !== 'cargos') return resto.sort(porRango);
        const mapa = new Map();
        const suma = (puesto, k) => {
            const t = puesto || 'Sin puesto capturado';
            const x = mapa.get(t) || { puesto: t, o: 0, v: 0 };
            x[k]++;
            mapa.set(t, x);
        };
        resto.slice().sort(porRango).forEach(x => suma(x.puesto, 'o'));
        n.vacantes.forEach(v => suma(v.puesto, 'v'));
        return Array.from(mapa.values());
    }

    function estaAbierto(n, o) {
        return Boolean((o.todosAbiertos || (o.abiertos && o.abiertos.has(n.clave))) && hayEquipo(n, o));
    }

    /** Cuántas columnas: pocos, en una; muchos, a lo ancho, para que no quede una tira larguísima. */
    function columnasEquipo(cuantos, nivel) {
        const c = cuantos <= 3 ? 1 : cuantos <= 8 ? 2 : cuantos <= 18 ? 3 : cuantos <= 36 ? 4 : cuantos <= 60 ? 5 : 6;
        return nivel === 'direccion' ? Math.min(2, c) : c;        // junto al director está lo de sus lados
    }

    function personaEquipo(p, o, i) {
        const marcas = (p.nivel ? '<em class="og-per-niv" title="' + esc('Nivel ' + p.nivel) + '">' + esc(p.nivel) + '</em>' : '')
            + (p.origen === 'comision' ? '<em title="Ubicado por su comisión">comisión</em>' : '')
            + (p.tambien && p.tambien.length ? '<em class="og-per-mas" title="' + esc('También a cargo de: ' + p.tambien.map(x => x.nombre).join(', ')) + '">+' + p.tambien.length + ' a cargo</em>' : '');
        return '<div class="og-per" role="button" tabindex="0" data-num="' + esc(p.num) + '" style="--i:' + Math.min(i, 14) + '"'
            + ' aria-label="' + esc(p.nombre + ', ' + (p.puesto || 'sin puesto capturado') + (p.nivel ? ', nivel ' + p.nivel : '') + '. Ver en el panel') + '">'
            + '<span class="og-per-foto">' + avatar(p, o, true) + '</span>'
            + '<span class="og-per-txt"><b>' + esc(p.nombre) + '</b><small>' + esc(p.puesto || 'Sin puesto capturado') + '</small>' + marcas + '</span></div>';
    }

    function cargoEquipo(x, i) {
        const partes = [];
        if (x.o) partes.push(x.o + ' ocupada' + (x.o === 1 ? '' : 's'));
        if (x.v) partes.push(x.v + ' vacante' + (x.v === 1 ? '' : 's'));
        return '<div class="og-per og-per-cargo' + (x.o ? '' : ' og-per-vac') + '" style="--i:' + Math.min(i, 14) + '">'
            + '<span class="og-per-foto">' + (x.o + x.v) + '</span>'
            + '<span class="og-per-txt"><b>' + esc(x.puesto) + '</b><small>' + partes.join(' · ') + '</small></span></div>';
    }

    /** La caja que sale debajo de la tarjeta con su equipo. */
    function equipo(n, o) {
        const cargos = o.modo === 'cargos';
        const lista = equipoDe(n, o);
        if (!lista.length) return '';
        const plazas = cargos ? lista.reduce((t, x) => t + x.o + x.v, 0) : lista.length;
        const titulo = '<b>' + plazas + '</b> ' + (cargos ? 'plaza' + (plazas === 1 ? '' : 's')
            : (n.titular && n.titular.persona ? '' : 'persona' + (plazas === 1 ? '' : 's') + ' ') + (n.titular && n.titular.persona ? 'a su cargo' : 'en el área'));
        const cab = o.exportar ? '<div class="og-eq-tit">' + titulo + '</div>'
            : '<button type="button" class="og-eq-tit" data-equipo="' + esc(n.clave) + '" title="Compactar: dejar sólo el número" aria-label="' + esc('Compactar el equipo de ' + n.nombre) + '">' + titulo + '<i class="fas fa-chevron-up" aria-hidden="true"></i></button>';
        return '<div class="og-eq" data-clave="' + esc(n.clave) + '"><div class="og-eq-caja">' + cab
            + '<div class="og-eq-gente" role="group" aria-label="' + esc('Equipo de ' + n.nombre) + '" style="--c:' + columnasEquipo(lista.length, n.nivel) + '">'
            + lista.map((x, i) => (cargos ? cargoEquipo(x, i) : personaEquipo(x, o, i))).join('') + '</div>'
            + (!cargos && n.vacantes.length ? '<div class="og-eq-vac">' + n.vacantes.length + ' plaza' + (n.vacantes.length === 1 ? '' : 's') + ' vacante' + (n.vacantes.length === 1 ? '' : 's') + '</div>' : '')
            + '</div></div>';
    }

    function equipoAbierto(n, o) { return estaAbierto(n, o) ? equipo(n, o) : ''; }

    /** El número de la tarjeta. Si hay a quién enseñar, es el botón que despliega y compacta. */
    function numeroTarjeta(n, o, cuenta, cuentaTxt) {
        if (!cuenta) return '';
        if (o.exportar || !hayEquipo(n, o)) return '<span class="og-cnt" title="' + esc(cuentaTxt) + '">' + cuenta + '</span>';
        const abierto = estaAbierto(n, o);
        return '<button type="button" class="og-cnt og-cnt-b" data-equipo="' + esc(n.clave) + '" aria-expanded="' + abierto + '"'
            + ' title="' + esc(cuentaTxt + '. Toca para desplegar o compactar a su equipo') + '" aria-label="' + esc(cuentaTxt + '. Desplegar o compactar el equipo de ' + n.nombre) + '">'
            + cuenta + '<i class="fas fa-chevron-down" aria-hidden="true"></i></button>';
    }

    function tarjeta(n, o) {
        const cargos = o.modo === 'cargos';
        const t = n.titular;
        const p = t && t.persona;
        const etiqueta = n.cargoTexto || ((t && t.encargado ? 'Enc. ' : '') + abreviar(n.nombre));
        const vacia = n.vacantes.length ? 'Vacante' : 'Sin titular';
        const linea = cargos ? (p ? (p.puesto || 'Titular sin puesto capturado') : vacia) : (p ? p.nombre : vacia);
        const cuenta = cargos ? n.personas.length + n.vacantes.length : n.personas.length;
        const cuentaTxt = cargos
            ? cuenta + ' plaza' + (cuenta === 1 ? '' : 's') + ' en esta área (' + n.vacantes.length + ' vacante' + (n.vacantes.length === 1 ? '' : 's') + ')'
            : cuenta + ' persona' + (cuenta === 1 ? '' : 's') + ' en esta área · ' + n.total + ' con las áreas a su cargo';
        const clases = ['og-t', 'og-n-' + n.nivel];
        if (n.libre) clases.push('og-libre');
        if (n.agregada) clases.push('og-agregada');
        if (!p) clases.push('og-vacia');
        if (o.sel === n.clave) clases.push('og-sel');
        return '<div class="' + clases.join(' ') + '" data-clave="' + esc(n.clave) + '" tabindex="0" role="button"'
            + ' aria-label="' + esc(n.nombre + ': ' + linea) + '">'
            + '<div class="og-foto">' + avatar(p, o) + '</div>'
            + '<div class="og-caja">'
            + '<div class="og-cargo' + (etiqueta.length > 48 ? ' og-largo' : '') + '" title="' + esc(n.nombre + (n.libre ? ' (capturada fuera del catálogo)' : '')) + '">' + esc(etiqueta) + '</div>'
            + '<div class="og-nombre">' + esc(linea) + '</div>'
            + '</div>'
            + numeroTarjeta(n, o, cuenta, cuentaTxt)
            + (o.editable && o.areasOk && o.sel === n.clave ? '<button type="button" class="og-editar" data-editar="' + esc(n.clave) + '" title="Editar esta tarjeta: nombre, cargo y línea" aria-label="Editar la tarjeta de ' + esc(n.nombre) + '"><i class="fas fa-pen"></i></button>' : '')
            + '</div>';
    }

    function rama(n, o, aLoAncho) {
        // Debajo de una gerencia (o coordinación), las que no tienen a nadie a su
        // cargo van en columna; las que sí, abren su propia rama al lado.
        // Junto al director (aLoAncho) todo va en renglón: una columna ahí empuja
        // a las subdirecciones hacia abajo y despega al director de ellas.
        const hojas = !aLoAncho && (n.nivel === 'gerencia' || n.nivel === 'coordinacion') ? n.hijos.filter(h => h.nivel === 'coordinacion' && !h.hijos.length) : [];
        const ramas = n.hijos.filter(h => !hojas.includes(h));
        const columna = hojas.length ? '<div class="og-col">' + hojas.map(h => tarjeta(h, o).replace('class="og-t ', h.sinLinea ? 'class="og-t og-sin-linea ' : 'class="og-t ') + equipoAbierto(h, o)).join('') + '</div>' : '';
        let abajo = '';
        if (columna && !ramas.length) abajo = columna;
        else if (n.hijos.length) abajo = '<ul class="og-fila">' + (columna ? '<li class="og-li-col">' + columna + '</li>' : '') + ramas.map(h => rama(h, o, aLoAncho)).join('') + '</ul>';
        return '<li' + (n.sinLinea ? ' class="og-sin-linea"' : '') + '>' + tarjeta(n, o) + equipoAbierto(n, o) + abajo + '</li>';
    }

    function dibujarLienzo(m, opts) {
        const o = opts || {};
        const raiz = m.nodos.get(claveDe(Object.assign({}, VACIA, { direccion: DO })));
        const otras = m.raices.filter(n => n !== raiz && (n.total || n.vacantes.length || n.hijos.length));
        if (!raiz) return '<p class="og-nada">No se encontró la Dirección de Operación en el catálogo.</p>';
        const lados = raiz.hijos.filter(h => h.nivel !== 'subdireccion');
        const subs = raiz.hijos.filter(h => h.nivel === 'subdireccion');
        const mitad = Math.ceil(lados.length / 2);
        const suelto = n => '<ul class="og-fila og-suelta">' + rama(n, o, true) + '</ul>';
        let html = '<h2 class="og-h">' + esc(DO) + '</h2>'
            + '<div class="og-cima">'
            + '<div class="og-lado og-izq">' + (mitad ? '<div class="og-lado-in">' + lados.slice(0, mitad).map(suelto).join('') + '</div>' : '') + '</div>'
            + '<div class="og-centro' + (subs.length ? '' : ' og-sin-abajo') + '">' + tarjeta(raiz, o) + equipoAbierto(raiz, o) + '</div>'
            + '<div class="og-lado og-der">' + (lados.length > mitad ? '<div class="og-lado-in">' + lados.slice(mitad).map(suelto).join('') + '</div>' : '') + '</div>'
            + '</div>';
        if (subs.length) html += '<ul class="og-fila og-raiz">' + subs.map(n => rama(n, o)).join('') + '</ul>';
        if (otras.length) {
            html += '<div class="og-otras"><div class="og-otras-tit"><i class="fas fa-circle-info" aria-hidden="true"></i> '
                + 'Otras direcciones capturadas</div><div class="og-otras-lista">'
                + otras.map(suelto).join('') + '</div></div>';
        }
        return html;
    }

    function chip(p, nodo, o, titular) {
        const acciones = [];
        if (o.editable) {
            if (nodo && !titular && o.titularesOk) acciones.push('<button type="button" data-acc="titular" data-num="' + esc(p.num) + '" title="Hacerlo titular de esta área"><i class="fas fa-star"></i></button>');
            if (nodo && titular && titular.fijo) acciones.push('<button type="button" data-acc="quitar-titular" title="Quitar como titular fijado"><i class="fas fa-star-half-stroke"></i></button>');
            acciones.push('<button type="button" data-acc="colocar" data-num="' + esc(p.num) + '" title="Cambiarlo de área: después toca el área en el organigrama"><i class="fas fa-right-left"></i></button>');
        }
        if (o.ensayo) acciones.push('<button type="button" data-acc="ensayo-persona" data-num="' + esc(p.num) + '" title="¿Qué pasa si… se va, cambia de puesto o de área?"><i class="fas fa-flask"></i></button>');
        if (o.verFicha) acciones.push('<button type="button" data-acc="ficha" data-num="' + esc(p.num) + '" title="Ver su ficha"><i class="fas fa-id-card"></i></button>');
        const tag = (p.origen === 'comision' ? '<span class="og-tag" title="Ubicado por su comisión">comisión</span>' : '')
            + (titular && titular.deOtraArea ? '<span class="og-tag og-tag-tambien" title="Está en otra área y también tiene ésta a su cargo">también a cargo</span>' : '')
            + (p.tambien && p.tambien.length && !(titular && titular.deOtraArea) ? '<span class="og-tag og-tag-tambien" title="' + esc('También a cargo de: ' + p.tambien.map(x => x.nombre).join(', ')) + '">+' + p.tambien.length + ' a cargo</span>' : '');
        return '<div class="og-chip"' + (o.editable ? ' draggable="true"' : '') + ' data-num="' + esc(p.num) + '">'
            + '<span class="og-chip-foto">' + avatar(p, o, true) + '</span>'
            + '<span class="og-chip-txt"><b>' + esc(p.nombre) + '</b><small>' + esc(p.puesto || 'Sin puesto capturado') + '</small></span>'
            + tag + (acciones.length ? '<span class="og-chip-acc">' + acciones.join('') + '</span>' : '') + '</div>';
    }

    function tablaCargos(personas, vacantes) {
        const mapa = new Map();
        personas.forEach(p => { const k = p.puesto || 'Sin puesto capturado'; const x = mapa.get(k) || { o: 0, v: 0 }; x.o++; mapa.set(k, x); });
        vacantes.forEach(v => { const x = mapa.get(v.puesto) || { o: 0, v: 0 }; x.v++; mapa.set(v.puesto, x); });
        if (!mapa.size) return '<p class="og-vacio">Sin plazas en esta área.</p>';
        const filas = Array.from(mapa.entries()).sort((a, b) => (b[1].o + b[1].v) - (a[1].o + a[1].v) || a[0].localeCompare(b[0], 'es'));
        return '<table class="og-tabla"><thead><tr><th>Cargo</th><th>Ocupadas</th><th>Vacantes</th></tr></thead><tbody>'
            + filas.map(([k, x]) => '<tr><td>' + esc(k) + '</td><td>' + x.o + '</td><td>' + (x.v || '—') + '</td></tr>').join('')
            + '</tbody></table>';
    }

    function dibujarPanel(m, clave, opts) {
        const o = opts || {};
        const cargos = o.modo === 'cargos';
        const cerrar = '<button type="button" class="og-p-cerrar" data-acc="cerrar-panel" aria-label="Cerrar panel"><i class="fas fa-xmark"></i></button>';
        if (clave === SIN_AREA) {
            const lista = m.sinArea;
            return '<div class="og-p-cab">' + cerrar + '<div class="og-p-nivel">Por acomodar</div><h6>Personas sin área capturada</h6>'
                + '<div class="og-p-ruta">Ni su comisión ni su plaza dicen dónde trabajan.</div></div>'
                + (cargos
                    ? '<section><h6>Cargos (' + lista.length + ')</h6>' + tablaCargos(lista, []) + '</section>'
                    : '<section><h6>Personas (' + lista.length + ')</h6>'
                        + (o.editable ? '<p class="og-ayuda">Toca <i class="fas fa-right-left"></i> y luego el área donde trabaja, o arrástrala a su área.</p>' : '')
                        + (lista.length ? lista.map(p => chip(p, null, o, null)).join('') : '<p class="og-vacio">Todas tienen área.</p>') + '</section>');
        }
        const n = m.nodos.get(clave);
        if (!n) return '';
        const t = n.titular;
        const ruta = caminoDe(n).slice(0, -1).map(esc).join(' › ');
        let html = '<div class="og-p-cab">' + cerrar + '<div class="og-p-nivel">' + esc(tipoDe(n))
            + (n.libre ? ' · <span title="Así viene capturada; no está en el catálogo de áreas">fuera de catálogo</span>' : '') + '</div>'
            + '<h6>' + esc(n.nombre) + '</h6>' + (ruta ? '<div class="og-p-ruta">' + ruta + '</div>' : '') + '</div>';

        if (n.padre) {
            const pt = n.padre.titular && n.padre.titular.persona;
            html += '<div class="og-p-dep">Depende de <a href="#" data-acc="ir" data-clave="' + esc(n.padre.clave) + '">' + esc(abreviar(n.padre.nombre)) + '</a>'
                + (pt ? ' · ' + esc(cargos ? (pt.puesto || 'titular') : pt.nombre) : '') + '</div>';
        }

        if (o.editable && o.areasOk && n.parecidas && n.parecidas.length) html += avisoParecida(n);
        if (n.quitadaConGente) html += '<div class="og-p-nota">Esta tarjeta se había borrado, pero tiene personas o áreas a su cargo: por eso se ve.</div>';

        if (cargos) {
            html += '<section><h6>Titular</h6><p class="og-linea">' + esc(t && t.persona ? (t.persona.puesto || 'Titular sin puesto capturado') : (n.vacantes.length ? 'Vacante' : 'Sin titular')) + '</p></section>'
                + '<section><h6>Cargos del área (' + (n.personas.length + n.vacantes.length) + ')</h6>' + tablaCargos(n.personas, n.vacantes) + '</section>';
        } else {
            const p = t && t.persona;
            html += '<section class="og-drop" data-clave="' + esc(n.clave) + '"><h6>Titular' + (t && t.deOtraArea ? ' <small>también a cargo de otra área</small>' : t && t.fijo ? ' <small>fijado a mano</small>' : t && t.deducido ? ' <small>por ser el nivel más alto</small>' : '') + '</h6>'
                + (p ? chip(p, n, o, t) + (t.deOtraArea ? '<p class="og-ayuda">Su área es <b>' + esc(abreviar((m.nodos.get(p.clave) || {}).nombre || 'otra')) + '</b>; ahí sigue contando. Aquí aparece como titular.</p>' : '') : '<p class="og-vacio">' + (n.vacantes.length ? 'Plaza vacante.' : 'Sin titular.')
                    + (o.editable && o.titularesOk ? ' Arrastra aquí a quien la encabeza y elige «Como titular», o «Sólo a cargo» si también lleva otra área.' : '') + '</p>')
                + '</section>';
            const resto = n.personas.filter(x => x !== p);
            if (o.editable) {
                html += '<section class="og-agr-sec"><div class="og-agregar"><i class="fas fa-user-plus" aria-hidden="true"></i>'
                    + '<input type="search" data-agregar="' + esc(n.clave) + '" placeholder="Agregar persona a esta área…" autocomplete="off" aria-label="Agregar persona a esta área">'
                    + '</div><div class="og-agr-res" hidden></div></section>';
            }
            html += '<section class="og-drop" data-clave="' + esc(n.clave) + '"><h6>Integrantes (' + resto.length + ')</h6>'
                + (resto.length ? resto.map(x => chip(x, n, o, null)).join('') : '<p class="og-vacio">Nadie más en esta área.</p>') + '</section>';
            if (n.vacantes.length) {
                html += '<section><h6>Plazas vacantes (' + n.vacantes.length + ')</h6><ul class="og-vac">'
                    + n.vacantes.map(v => '<li>' + esc(v.puesto) + '</li>').join('') + '</ul></section>';
            }
        }

        if (n.hijos.length) {
            html += '<section><h6>Áreas a su cargo (' + n.hijos.length + ')</h6><ul class="og-sub">'
                + n.hijos.map(h => {
                    const ht = h.titular && h.titular.persona;
                    const quien = ht ? (cargos ? ht.puesto : ht.nombre) : (h.vacantes.length ? 'Vacante' : 'Sin titular');
                    return '<li><a href="#" data-acc="ir" data-clave="' + esc(h.clave) + '">' + esc(abreviar(h.nombre)) + '</a>'
                        + '<small>' + esc(quien || '') + ' · ' + (cargos ? (h.total + h.vacantes.length) + ' plazas' : h.total + ' personas') + '</small></li>';
                }).join('') + '</ul></section>';
        }
        if (o.editable && o.areasOk) html += seccionArea(m, n);
        return html;
    }

    function cuantosTexto(n) {
        const partes = [];
        if (n.personas.length) partes.push(n.personas.length + ' persona' + (n.personas.length === 1 ? '' : 's'));
        if (n.vacantes.length) partes.push(n.vacantes.length + ' vacante' + (n.vacantes.length === 1 ? '' : 's'));
        if (n.hijos.length) partes.push(n.hijos.length + ' área' + (n.hijos.length === 1 ? '' : 's') + ' a su cargo');
        return partes.length > 1 ? partes.slice(0, -1).join(', ') + ' y ' + partes[partes.length - 1] : (partes[0] || '');
    }

    function rutaCorta(n) {
        const arriba = caminoDe(n).slice(0, -1).map(abreviar);
        return arriba.length ? arriba.slice(-2).join(' › ') : 'Sin área de arriba';
    }

    function avisoParecida(n) {
        return '<div class="og-p-dup"><div class="og-p-dup-tit"><i class="fas fa-clone" aria-hidden="true"></i> Se parece a otra área</div>'
            + n.parecidas.slice(0, 3).map(x => '<div class="og-p-dup-fila"><div><a href="#" data-acc="ir" data-clave="' + esc(x.otro.clave) + '">' + esc(abreviar(x.otro.nombre)) + '</a>'
                + '<small>' + esc(rutaCorta(x.otro)) + ' · ' + x.otro.total + ' persona' + (x.otro.total === 1 ? '' : 's') + '</small></div>'
                + '<span><button type="button" data-acc="area-parecida" data-clave="' + esc(x.otro.clave) + '">Acomodar…</button>'
                + '<button type="button" data-acc="area-distinta" data-clave="' + esc(x.otro.clave) + '" title="No volver a sugerirlo">Son distintas</button></span></div>').join('')
            + '</div>';
    }

    function seccionArea(m, n) {
        const raiz = esRaiz(n);
        const bot = [];
        if (!raiz) bot.push('<button type="button" data-acc="area-mover"><i class="fas fa-arrows-up-down-left-right" aria-hidden="true"></i> Depender de otra o unir…</button>');
        bot.unshift('<button type="button" data-acc="area-editar"><i class="fas fa-pen" aria-hidden="true"></i> Editar tarjeta: nombre, cargo y línea</button>');
        bot.push('<button type="button" data-acc="area-nueva"><i class="fas fa-plus" aria-hidden="true"></i> Agregar área a su cargo</button>');
        if (!raiz) bot.push('<button type="button" data-acc="area-quitar" class="og-peligro"><i class="fas fa-trash-can" aria-hidden="true"></i> Borrar tarjeta</button>');
        const cambios = [];
        if (n.depende) {
            cambios.push('<li><span>Acomodada a mano' + (n.padreNatural ? ' (antes dependía de <b>' + esc(abreviar(n.padreNatural.nombre)) + '</b>)' : '')
                + '</span><button type="button" data-acc="area-deshacer" data-clave="' + esc(n.depende.clave) + '">Regresar</button></li>');
        }
        (n.llegaron || []).forEach(r => {
            const nombre = r.origen ? r.origen[nivelDe(r.origen)] : 'otra área';
            cambios.push(r.unir
                ? '<li><span>Se borró <b>' + esc(abreviar(nombre)) + '</b> y lo que tenía pasó aquí</span><button type="button" data-acc="area-restaurar" data-clave="' + esc(r.clave) + '">Regresarla</button></li>'
                : '<li><span>Acomodada a mano</span><button type="button" data-acc="area-deshacer" data-clave="' + esc(r.clave) + '">Regresar</button></li>');
        });
        if (n.agregada) cambios.push('<li><span>Área agregada a mano.</span></li>');
        if (n.nombreCapturado) cambios.push('<li><span>Nombre cambiado (capturado: <b>' + esc(n.nombreCapturado) + '</b>)</span></li>');
        if (n.cargoTexto) cambios.push('<li><span>Cargo en la tarjeta: <b>' + esc(n.cargoTexto) + '</b></span></li>');
        if (n.sinLinea) cambios.push('<li><span>Su línea está oculta.</span></li>');
        (m.ocultas || []).filter(x => x.padre === n).forEach(x => {
            cambios.push('<li><span>Borrada: <b>' + esc(abreviar(x.nombre)) + '</b></span><button type="button" data-acc="area-restaurar" data-clave="' + esc(x.clave) + '">Regresarla</button></li>');
        });
        return '<section class="og-area-acc"><h6>Esta área</h6>'
            + (bot.length ? '<div class="og-area-bot">' + bot.join('') + '</div>' : '')
            + (cambios.length ? '<ul class="og-cambios">' + cambios.join('') + '</ul>' : '')
            + (raiz ? '' : '<p class="og-ayuda">También puedes arrastrar su tarjeta sobre otra área (en el teléfono, mantenla presionada).</p>')
            + '</section>';
    }

    /* ======================= Estilos ======================= */

    const CSS = `
#colabOrgModal{--og-linea:#7a1f3d;--og-cargo1:#cf6a1d;--og-cargo2:#a24a0e;--og-navy:#0d2152;--og-tinta:#1f2937}
#colabOrgModal .modal-content{background:#f4f6fa;overflow:hidden}
.og-barra{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap;padding:.6rem 1rem;color:#fff;
  background:linear-gradient(135deg,var(--og-navy) 0%,#1a3a7e 60%,#1565c0 100%);box-shadow:0 2px 10px rgba(13,33,82,.25);position:relative;z-index:3}
.og-titulo{display:flex;align-items:center;gap:.6rem;margin-right:auto;min-width:0}
.og-titulo>i{font-size:1.25rem;color:#f0cf8a}
.og-titulo h5{margin:0;font-size:1.05rem;font-weight:800;letter-spacing:.01em}
.og-titulo small{display:block;color:#cfe0ff;font-size:.75rem}
.og-modos{display:inline-flex;background:rgba(255,255,255,.12);border-radius:999px;padding:3px}
.og-modos button{border:0;background:transparent;color:#e2ebff;font-size:.8rem;font-weight:700;padding:.3rem .8rem;border-radius:999px}
.og-modos button.on{background:#fff;color:var(--og-navy)}
.og-buscar{position:relative}
.og-buscar>i{position:absolute;left:.65rem;top:50%;transform:translateY(-50%);color:#94a3b8;font-size:.8rem}
.og-buscar input{width:15.5rem;max-width:62vw;border:0;border-radius:999px;padding:.38rem .8rem .38rem 1.9rem;font-size:.85rem}
.og-buscar input:focus{outline:2px solid #f0cf8a}
.og-res{position:absolute;top:calc(100% + 6px);left:0;width:22rem;max-width:90vw;max-height:60vh;overflow:auto;background:#fff;color:var(--og-tinta);
  border-radius:.7rem;box-shadow:0 18px 40px -12px rgba(16,24,40,.35);padding:.3rem;z-index:20}
.og-res button{display:block;width:100%;text-align:left;border:0;background:none;border-radius:.45rem;padding:.4rem .55rem;font-size:.82rem}
.og-res button:hover,.og-res button:focus{background:#eef4ff;outline:0}
.og-res small{display:block;color:#64748b;font-size:.72rem}
.og-zoom{display:inline-flex;align-items:center;gap:2px;background:rgba(255,255,255,.12);border-radius:999px;padding:2px}
.og-zoom button{border:0;background:transparent;color:#fff;width:1.9rem;height:1.7rem;border-radius:999px;font-weight:800}
.og-zoom button:hover{background:rgba(255,255,255,.18)}
.og-zoom span{font-size:.72rem;min-width:2.6rem;text-align:center;color:#dbe7ff}
.og-sin{border:1px solid rgba(240,207,138,.7);background:rgba(240,207,138,.15);color:#ffe7b3;border-radius:999px;font-size:.78rem;font-weight:700;padding:.3rem .75rem}
.og-sin b{color:#fff}
.og-aviso{background:#fff8e6;color:#7a5200;border-bottom:1px solid #f3dfa9;font-size:.8rem;padding:.45rem 1rem}
.og-cuerpo-modal{position:relative;display:flex;flex:1;min-height:0}
.og-scroll{flex:1;overflow:hidden;min-width:0;background:#fff;cursor:grab;position:relative;touch-action:none;overscroll-behavior:contain}
.og-scroll.og-paneando{cursor:grabbing}
.og-scroll.og-paneando .og-t{pointer-events:none}
.og-lienzo{display:inline-block;padding:1.2rem 1.5rem 3rem;color:var(--og-tinta);user-select:none;-webkit-user-select:none;transform-origin:0 0;position:absolute;left:0;top:0;will-change:transform}
.og-lienzo.og-nitido{will-change:auto}
.og-lienzo.og-animando{transition:transform .35s ease}
.og-lienzo img{-webkit-user-drag:none;-webkit-touch-callout:none}
.og-colocando .og-t{cursor:copy}
.og-colocando .og-t:hover .og-caja{box-shadow:0 0 0 3px #0f766e,0 6px 18px rgba(15,118,110,.35)}
.og-colocar{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;background:#0f766e;color:#fff;padding:.5rem 1rem;font-size:.86rem;position:relative;z-index:2}
.og-colocar>i{font-size:1rem}
.og-colocar span{flex:1;min-width:12rem}
.og-colocar button{border:0;border-radius:999px;padding:.28rem .8rem;font-size:.78rem;font-weight:700;background:rgba(255,255,255,.18);color:#fff}
.og-colocar button[data-acc=cancelar]{background:#fff;color:#0f766e}
.og-hint{position:absolute;left:1rem;bottom:1rem;background:rgba(15,23,42,.82);color:#e2e8f0;font-size:.75rem;border-radius:999px;padding:.35rem .8rem;
  pointer-events:none;transition:opacity .6s;z-index:4}
.og-hint.fuera{opacity:0}
.og-agregar-btn{border:0;background:#f0cf8a;color:#3b2a05;border-radius:999px;font-size:.8rem;font-weight:800;padding:.32rem .85rem}
.og-agregar-btn:hover{background:#f6dca5}
.og-agregar{position:relative}
.og-agregar>i{position:absolute;left:.7rem;top:50%;transform:translateY(-50%);color:#0f766e;font-size:.82rem}
.og-agregar input{width:100%;border:1.5px solid #b5e3da;background:#f3fbf9;border-radius:.65rem;padding:.5rem .7rem .5rem 2rem;font-size:.85rem}
.og-agregar input:focus{outline:0;border-color:#0f766e;background:#fff;box-shadow:0 0 0 3px rgba(15,118,110,.15)}
.og-agr-res{margin-top:.35rem;border:1px solid #e5e9f0;border-radius:.65rem;max-height:18rem;overflow:auto;background:#fff}
.og-agr-res button{display:flex;align-items:center;gap:.55rem;width:100%;border:0;background:none;text-align:left;padding:.45rem .55rem;border-bottom:1px solid #f1f5f9}
.og-agr-res button:hover,.og-agr-res button:focus{background:#eef8f6;outline:0}
.og-agr-res .og-chip-foto{width:30px;height:30px}
.og-agr-res .og-agr-donde{display:block;font-size:.68rem;color:#0f766e}
.og-agr-res .og-agr-donde.no{color:#b45309}
.og-agr-res .og-agr-tit{font-size:.66rem;font-weight:800;text-transform:uppercase;letter-spacing:.05em;color:#64748b;padding:.45rem .6rem .2rem}
.og-agr-dlg{max-height:50vh}
.og-carga{padding:4rem 1rem;text-align:center;color:#64748b}
.og-h{text-align:center;font-family:Georgia,'Times New Roman',serif;font-weight:900;font-size:2rem;color:#111;margin:0 0 1.2rem;letter-spacing:.01em}
.og-cima{display:grid;grid-template-columns:1fr auto 1fr;align-items:start;gap:0 18px}
.og-lado{display:flex;gap:14px;align-items:flex-start;position:relative;padding-top:20px;min-height:1px}
.og-izq{justify-content:flex-end}.og-der{justify-content:flex-start}
.og-lado-in{display:flex;gap:14px;align-items:flex-start;position:relative}
.og-lado-in::before{content:'';position:absolute;top:27px;left:30px;right:-18px;border-top:2px dashed var(--og-linea);z-index:0}
.og-der .og-lado-in::before{left:-18px;right:30px}
/* Medida en pantalla: la línea punteada llega sólo hasta la última tarjeta, no a todo su grupo. */
.og-lado-in.og-medido::before{left:var(--og-l-izq);right:auto;width:var(--og-l-ancho)}
.og-lado-in.og-sin-lado::before{display:none}
/* Una tarjeta con su línea oculta (Editar tarjeta → Ocultar su línea). */
ul.og-fila>li.og-sin-linea::after{border-left-color:transparent}
ul.og-fila>li.og-sin-linea:first-child:not(:only-child)::after,ul.og-fila>li.og-sin-linea:last-child:not(:only-child)::before{border-top-color:transparent;border-right-color:transparent}
.og-col>.og-t.og-sin-linea::before{display:none}
/* Abajo a la derecha: lejos de la foto y del número de personas. */
.og-editar{position:absolute;bottom:-9px;right:-9px;width:22px;height:22px;border-radius:50%;border:2px solid #fff;background:#0d2152;color:#fff;font-size:.58rem;
  display:flex;align-items:center;justify-content:center;z-index:4;box-shadow:0 2px 6px rgba(13,33,82,.3)}
.og-editar:hover{background:#1565c0}
.og-dlg .og-dlg-campo input.form-control{font-size:.88rem}
.og-dlg .og-dlg-ayuda{font-size:.74rem;color:#64748b;margin-top:3px}
.og-centro{position:relative;align-self:stretch;display:flex;flex-direction:column;align-items:center}
/* La línea del director baja hasta las subdirecciones, aunque lo de los lados sea más alto. */
.og-centro::after{content:'';flex:1 0 22px;width:0;border-left:2px solid var(--og-linea)}
.og-centro.og-sin-abajo::after{display:none}
ul.og-fila{display:flex;justify-content:center;margin:0;padding:22px 0 0;position:relative;list-style:none}
ul.og-fila::before{content:'';position:absolute;top:0;left:50%;height:22px;border-left:2px solid var(--og-linea)}
ul.og-raiz{padding-top:0}ul.og-raiz::before{display:none}
ul.og-fila>li{position:relative;display:flex;flex-direction:column;align-items:center;padding:22px 7px 0}
ul.og-fila>li::before,ul.og-fila>li::after{content:'';position:absolute;top:0;right:50%;width:50%;height:22px;border-top:2px solid var(--og-linea)}
ul.og-fila>li::after{right:auto;left:50%;border-left:2px solid var(--og-linea)}
ul.og-fila>li:only-child::before{display:none}
ul.og-fila>li:only-child::after{border-top:0;width:0}
ul.og-fila>li:first-child::before,ul.og-fila>li:last-child::after{border-top:0}
ul.og-fila>li:last-child::before{border-right:2px solid var(--og-linea);border-radius:0 8px 0 0}
ul.og-fila>li:first-child::after{border-radius:8px 0 0 0}
ul.og-fila>li:first-child:not(:only-child)::after{border-top:2px solid var(--og-linea)}
ul.og-fila>li:last-child:not(:only-child)::before{border-top:2px solid var(--og-linea)}
ul.og-suelta{padding-top:0}ul.og-suelta::before,ul.og-suelta>li::before,ul.og-suelta>li::after{display:none}
ul.og-suelta>li{padding-top:0}
.og-col{display:flex;flex-direction:column;align-items:center;gap:16px;padding-top:16px;position:relative}
.og-col>.og-t::before{content:'';position:absolute;left:50%;top:-16px;height:16px;border-left:2px solid var(--og-linea)}
.og-t{position:relative;width:162px;min-height:54px;padding-left:28px;cursor:pointer;z-index:1;outline:0;user-select:none}
.og-t[draggable=true]{cursor:grab}
.og-foto{position:absolute;left:0;top:50%;transform:translateY(-50%);width:54px;height:54px;border-radius:50%;background:#fff;
  border:2px solid var(--og-linea);display:flex;align-items:center;justify-content:center;z-index:2;
  box-shadow:0 2px 6px rgba(0,0,0,.18);color:#9aa3b2;font-size:1.3rem}
/* Redonda la foto misma, sin recortar su círculo: cientos de recortes hacen lento el mapa. */
.og-foto img,.og-per-foto img{width:100%;height:100%;object-fit:cover;border-radius:50%}
.og-ini{font-weight:800;font-size:1rem;color:var(--og-linea)}
.og-llega{animation:og-llega .25s ease-out}
@keyframes og-llega{from{opacity:0}}
.og-vacia .og-foto{background:#eef0f4;color:#6b7280}
.og-caja{background:#fff;border:1px solid var(--og-linea);border-radius:7px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.og-cargo{background:linear-gradient(180deg,var(--og-c-coordinacion,#cf6a1d),var(--og-c-coordinacion-2,#a24a0e));color:var(--og-c-coordinacion-t,#fff);font-weight:800;font-size:10.5px;line-height:1.2;
  padding:4px 13px 4px 30px;border-radius:6px 6px 0 0;text-align:center;overflow-wrap:break-word;hyphens:manual}
/* Nombres largos: letra un poco más chica, pero siempre completos. */
.og-cargo.og-largo{font-size:9.5px;line-height:1.15}
.og-nombre{font-size:10.5px;line-height:1.25;font-weight:600;padding:4px 6px 5px 30px;text-align:center;color:#111827;min-height:18px}
.og-vacia .og-nombre{color:#6b7280;font-style:italic}
.og-cnt{position:absolute;top:-7px;right:-7px;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--og-linea);color:#fff;
  font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2px solid #fff;z-index:3}
/* El número, cuando hay a quién enseñar, despliega a su equipo debajo de la tarjeta. */
button.og-cnt{font-family:inherit;line-height:1;gap:3px;padding:0 6px;cursor:pointer;transition:background .15s,color .15s,transform .15s,box-shadow .15s}
button.og-cnt::after{content:'';position:absolute;inset:-7px}
button.og-cnt i{font-size:7px;transition:transform .25s ease}
button.og-cnt:hover{transform:scale(1.14);box-shadow:0 3px 9px rgba(122,31,61,.4)}
button.og-cnt:focus-visible,.og-eq-tit:focus-visible,.og-per:focus-visible{outline:2px solid #f0cf8a;outline-offset:2px}
button.og-cnt[aria-expanded=true]{background:#f0cf8a;color:#3b2a05}
button.og-cnt[aria-expanded=true] i{transform:rotate(180deg)}
@media (pointer:coarse){button.og-cnt::after{inset:-13px}}
.og-eq{position:relative;display:flex;justify-content:center;padding-top:12px;z-index:0}
/* Sube un poco por detrás de la tarjeta: las bajitas miden menos que su foto. */
.og-eq::before{content:'';position:absolute;left:50%;top:-14px;height:26px;border-left:2px solid var(--og-linea)}
.og-col>.og-eq{margin-top:-16px}
.og-eq.og-eq-anim{overflow:hidden}
.og-eq-caja{flex:none;background:#fbf6ee;border:1px solid var(--og-linea);border-radius:10px;padding:0 5px 5px;box-shadow:0 1px 3px rgba(0,0,0,.1)}
.og-eq-tit{display:flex;align-items:center;justify-content:center;gap:4px;width:100%;border:0;background:none;color:var(--og-linea);font-family:inherit;font-size:9.5px;font-weight:700;line-height:1.2;padding:5px 4px;white-space:nowrap}
.og-eq-tit b{font-weight:800}
.og-eq-tit i{font-size:7px;margin-left:3px}
button.og-eq-tit:hover{text-decoration:underline}
.og-eq-gente{display:grid;grid-template-columns:repeat(var(--c,1),140px);gap:4px}
.og-per{display:flex;align-items:center;gap:6px;min-width:0;background:#fff;border:1px solid #eadfd2;border-radius:8px;padding:4px 5px;text-align:left;cursor:pointer;outline:0;transition:border-color .15s,box-shadow .15s,transform .15s}
.og-per:hover{border-color:var(--og-linea);box-shadow:0 4px 10px -4px rgba(122,31,61,.4);transform:translateY(-1px)}
.og-per.on{border-color:#b7791f;box-shadow:0 0 0 2px #f0cf8a}
.og-per-foto{flex:none;width:30px;height:30px;border-radius:50%;border:1.5px solid var(--og-linea);background:#fff;color:#9aa3b2;display:flex;align-items:center;justify-content:center;font-size:.75rem}
.og-per-foto .og-ini{font-size:.62rem}
.og-per-txt{flex:1;min-width:0;line-height:1.15}
.og-per-txt b{display:block;font-size:9px;font-weight:700;color:#111827;overflow-wrap:break-word}
.og-per-txt small{display:block;font-size:8px;color:#64748b;margin-top:1px;overflow-wrap:break-word}
.og-per-txt em{display:inline-block;margin:2px 3px 0 0;font-style:normal;font-size:7px;font-weight:800;color:#0f766e;background:#e6f6f3;border:1px solid #b5e3da;border-radius:999px;padding:0 4px}
.og-per-txt em.og-per-niv{font-size:8px;color:#fff;background:#0d2152;border-color:#0d2152}
.og-per-txt em.og-per-mas{color:#1e40af;background:#eef4ff;border-color:#bfd3f6}
.og-per-cargo,.og-per-cargo:hover{cursor:default;transform:none;box-shadow:none}
.og-per-cargo .og-per-foto{color:var(--og-linea);font-size:10px;font-weight:800}
.og-per-vac{border-style:dashed;background:transparent}
.og-eq-vac{margin-top:4px;border:1px dashed #cbb9a3;border-radius:8px;padding:3px 5px;text-align:center;font-size:8.5px;font-style:italic;color:#6b7280}
@keyframes og-per-entra{from{opacity:0;transform:translateY(-7px) scale(.95)}to{opacity:1;transform:none}}
.og-eq-nuevo .og-per{animation:og-per-entra .28s ease-out backwards;animation-delay:calc(var(--i,0)*16ms + 60ms)}
.og-per.og-luz{animation:og-luz 1.6s ease-out 2}
.og-chip.og-chip-on{border-color:#b7791f;box-shadow:0 0 0 2px #f0cf8a}
.og-sobre+.og-eq .og-eq-caja{box-shadow:0 0 0 3px #0f766e}
.og-equipos{padding-left:.7rem}
.og-equipos em{font-style:normal;font-size:.78rem;font-weight:700;color:#e2ebff;margin-right:.2rem}
.og-equipos button:disabled{opacity:.35;cursor:default;background:none}
/* En el teléfono, un solo botón: el que toca. */
@media (max-width:820px){.og-equipos{padding-left:2px}.og-equipos em,.og-equipos button:disabled,.og-equipos.og-alguno [data-equipos=abrir]{display:none}}
@media (prefers-reduced-motion:reduce){.og-llega{animation:none}.og-eq-nuevo .og-per{animation:none}.og-per,button.og-cnt,button.og-cnt i{transition:none}}
.og-n-direccion{width:300px;min-height:84px;padding-left:44px}
.og-n-direccion .og-foto{width:84px;height:84px;border-width:3px}
.og-n-direccion .og-cargo{background:#111;font-size:15px;padding:7px 10px 7px 48px}
.og-n-direccion .og-cargo.og-largo{font-size:13px}
.og-n-direccion .og-nombre{font-size:14px;padding:7px 10px 8px 48px;font-weight:700}
.og-n-subdireccion{width:178px;padding-left:34px}
.og-n-subdireccion .og-foto{width:62px;height:62px}
.og-n-subdireccion .og-cargo{font-size:11.5px;padding-left:34px}
.og-n-subdireccion .og-cargo{background:linear-gradient(180deg,var(--og-c-subdireccion,#cf6a1d),var(--og-c-subdireccion-2,#a24a0e));color:var(--og-c-subdireccion-t,#fff)}
.og-n-gerencia .og-cargo{background:linear-gradient(180deg,var(--og-c-gerencia,#cf6a1d),var(--og-c-gerencia-2,#a24a0e));color:var(--og-c-gerencia-t,#fff)}
.og-n-subdireccion .og-nombre{font-size:11px;padding-left:34px}
.og-libre .og-caja{border-style:dashed}
.og-gris-libres .og-libre .og-cargo{background:linear-gradient(180deg,#8a95a8,#5f6b80);color:#fff}
.og-t:hover .og-caja{box-shadow:0 4px 14px rgba(122,31,61,.25)}
.og-t:focus-visible .og-caja{outline:2px solid #f0cf8a;outline-offset:2px}
.og-sel .og-caja{box-shadow:0 0 0 3px #f0cf8a,0 6px 18px rgba(122,31,61,.3)}
.og-luz .og-caja{animation:og-luz 1.6s ease-out 2}
@keyframes og-luz{0%{box-shadow:0 0 0 0 rgba(240,207,138,.95)}100%{box-shadow:0 0 0 14px rgba(240,207,138,0)}}
.og-arrastrando .og-t .og-caja{transition:transform .12s}
.og-sobre .og-caja,.og-drop.og-sobre{box-shadow:0 0 0 3px #0f766e!important;transform:scale(1.03)}
.og-modo-cargos .og-foto{font-size:1.15rem;color:var(--og-linea)}
.og-otras{margin-top:2.5rem;padding-top:1rem;border-top:1px dashed #cbd5e1}
.og-otras-tit{font-size:.8rem;color:#64748b;font-weight:700;margin-bottom:.8rem}
.og-otras-lista{display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start}
.og-nada,.og-vacio{color:#64748b;font-size:.82rem;margin:.2rem 0}
.og-panel{width:360px;flex:none;background:#fff;border-left:1px solid #e2e8f0;overflow:auto;padding:0 0 1rem;box-shadow:-6px 0 18px rgba(13,33,82,.08)}
.og-p-cab{position:sticky;top:0;background:linear-gradient(180deg,#fff,#fbfcfe);padding:.9rem 1rem .7rem;border-bottom:1px solid #eef1f5;z-index:2}
.og-p-cab h6{margin:.15rem 2rem 0 0;font-weight:800;color:var(--og-navy);font-size:1rem}
.og-p-nivel{font-size:.68rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--og-cargo2)}
.og-p-ruta{font-size:.74rem;color:#64748b;margin-top:.2rem}
.og-p-cerrar{position:absolute;right:.6rem;top:.6rem;border:0;background:#f1f5f9;border-radius:50%;width:2rem;height:2rem;color:#475569}
.og-p-dep{font-size:.78rem;color:#475569;padding:.55rem 1rem;background:#f8fafc;border-bottom:1px solid #eef1f5}
.og-panel section{padding:.7rem 1rem .2rem}
.og-panel section h6{font-size:.72rem;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:#64748b;margin:0 0 .45rem}
.og-panel section h6 small{text-transform:none;letter-spacing:0;font-weight:600;color:#94a3b8}
.og-drop{border-radius:.6rem;transition:box-shadow .12s}
.og-ayuda{font-size:.76rem;color:#64748b}
.og-linea{font-size:.86rem;font-weight:700;margin:0}
.og-chip{display:flex;align-items:center;gap:.55rem;padding:.4rem .45rem;border:1px solid #e5e9f0;border-radius:.65rem;margin-bottom:.4rem;background:#fff}
.og-chip[draggable=true]{cursor:grab}
.og-chip:hover{border-color:#cbd5e1;box-shadow:0 2px 8px rgba(15,23,42,.06)}
.og-chip-foto{width:34px;height:34px;border-radius:50%;overflow:hidden;flex:none;border:2px solid var(--og-linea);display:flex;align-items:center;justify-content:center;background:#fff;color:#9aa3b2}
.og-chip-foto img{width:100%;height:100%;object-fit:cover}
.og-chip-foto .og-ini{font-size:.72rem}
.og-chip-txt{flex:1;min-width:0;line-height:1.2}
.og-chip-txt b{display:block;font-size:.8rem;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.og-chip-txt small{display:block;font-size:.7rem;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.og-presencia{display:inline-flex;align-items:center;gap:4px;background:rgba(255,255,255,.12);border-radius:999px;padding:3px 8px 3px 10px;color:#dbe7ff;font-size:.8rem}
.og-presencia[hidden]{display:none}
.og-pres-av{width:24px;height:24px;border-radius:50%;background:#f0cf8a;color:#3b2a05;font-size:.62rem;font-weight:800;display:inline-flex;align-items:center;justify-content:center;border:2px solid #0d2152;margin-left:-4px}
.og-pres-mas{font-size:.72rem;font-weight:700;margin-left:2px}
.og-p-junto{display:flex;gap:8px;align-items:flex-start;margin:.6rem 1rem 0;padding:.5rem .7rem;border-radius:.6rem;background:#eef4ff;color:#1e3a8a;font-size:.76rem}
.og-tag-tambien{color:#1e40af!important;background:#eef4ff!important;border-color:#bfd3f6!important}
.og-tag{flex:none;font-size:.62rem;font-weight:800;color:#0f766e;background:#e6f6f3;border:1px solid #b5e3da;border-radius:999px;padding:.05rem .4rem}
.og-chip-acc{display:flex;gap:2px;flex:none}
.og-chip-acc button{border:0;background:#f1f5f9;color:#475569;width:1.75rem;height:1.75rem;border-radius:.45rem;font-size:.72rem}
.og-chip-acc button:hover{background:#e2e8f0;color:#0d2152}
.og-chip-acc button[data-acc=titular]:hover{color:#b7791f}
.og-vac{margin:0;padding-left:1.1rem;font-size:.8rem;color:#475569}
.og-sub{list-style:none;margin:0;padding:0}
.og-sub li{display:flex;flex-direction:column;padding:.35rem 0;border-bottom:1px dashed #eef1f5}
.og-sub a,.og-p-dep a{font-weight:700;color:#1565c0;text-decoration:none;font-size:.8rem}
.og-sub small{font-size:.7rem;color:#64748b}
.og-tabla{width:100%;font-size:.78rem;border-collapse:collapse}
.og-tabla th{font-size:.66rem;text-transform:uppercase;color:#64748b;border-bottom:1px solid #e2e8f0;padding:.3rem .2rem;text-align:left}
.og-tabla td{border-bottom:1px solid #f1f5f9;padding:.35rem .2rem}
.og-tabla td+td,.og-tabla th+th{text-align:center;width:4.5rem}
.og-dialogo{position:absolute;inset:0;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;z-index:30;padding:1rem}
.og-dlg{background:#fff;border-radius:1rem;box-shadow:0 24px 60px -12px rgba(0,0,0,.45);width:min(460px,100%);padding:1.1rem 1.2rem 1rem}
.og-dlg h6{font-weight:800;color:var(--og-navy);margin:0 0 .4rem;font-size:1rem}
.og-dlg p{font-size:.85rem;color:#334155;margin:.25rem 0}
.og-dlg .og-dlg-de{font-size:.78rem;color:#64748b}
.og-dlg .og-dlg-campo{margin:.7rem 0 .2rem}
.og-dlg .og-dlg-campo label{font-size:.75rem;font-weight:700;color:#475569;margin-bottom:.25rem;display:block}
.og-dlg .og-dlg-campo .form-select{height:2.75rem}
.og-dlg-chk{display:flex;gap:.45rem;align-items:center;font-size:.82rem;margin-top:.6rem}
.og-dlg-bot{display:flex;flex-wrap:wrap;gap:.5rem;justify-content:flex-end;margin-top:1rem}
.og-dlg-bot button{border:0;border-radius:.6rem;padding:.45rem .9rem;font-size:.84rem;font-weight:700}
.og-b-sec{background:#f1f5f9;color:#334155}
.og-b-pri{background:#0d2152;color:#fff}
.og-b-ok{background:#0f766e;color:#fff}
.og-toast{position:absolute;left:50%;bottom:1.2rem;transform:translateX(-50%) translateY(150%);background:#0f172a;color:#fff;border-radius:.75rem;
  padding:.6rem 1rem;font-size:.85rem;box-shadow:0 12px 30px rgba(0,0,0,.3);transition:transform .25s,opacity .25s;z-index:40;max-width:90%;opacity:0;pointer-events:none}
.og-toast.on{transform:translateX(-50%) translateY(0);opacity:1}
.og-toast.error{background:#991b1b}
ul.og-fila>li.og-li-col{padding-top:6px}
ul.og-fila>li.og-li-col::after,ul.og-fila>li.og-li-col::before{height:8px}
.og-borrada{display:flex;align-items:center;justify-content:space-between;gap:.6rem}
.og-agregada .og-caja{border-color:#0f766e}
.og-levantada{opacity:.35}
.og-scroll.og-moviendo-area{cursor:grabbing}
.og-moviendo-area .og-t{cursor:grabbing}
.og-fantasma{position:fixed;z-index:60;pointer-events:none;background:#0d2152;color:#fff;border-radius:.6rem;padding:.4rem .7rem;font-size:.78rem;font-weight:700;
  box-shadow:0 10px 26px rgba(13,33,82,.35);max-width:20rem;transform:translate(14px,14px)}
.og-fantasma small{display:block;font-weight:600;color:#cfe0ff;font-size:.7rem}
.og-fantasma.og-no{background:#7f1d1d}
.og-vista-foto{position:fixed;z-index:60;pointer-events:none;width:232px;background:#fff;border-radius:1rem;padding:8px;box-shadow:0 18px 44px -10px rgba(13,33,82,.45);
  opacity:0;transform:scale(.96);transition:opacity .14s,transform .14s;text-align:center}
.og-vista-foto.on{opacity:1;transform:none}
.og-vista-foto img{display:block;width:216px;height:216px;object-fit:cover;object-position:center 22%;border-radius:.7rem;background:#eef0f4}
.og-vista-foto b{display:block;font-size:.84rem;color:#0f172a;margin-top:.45rem;line-height:1.2}
.og-vista-foto small{display:block;font-size:.72rem;color:#64748b;margin-top:.1rem}
.og-p-dup{margin:.6rem 1rem 0;padding:.55rem .7rem;border:1px solid #f3dfa9;background:#fff8e6;border-radius:.65rem}
.og-p-dup-tit{font-size:.74rem;font-weight:800;color:#7a5200;margin-bottom:.3rem}
.og-p-dup-fila{display:flex;align-items:center;gap:.5rem;justify-content:space-between;padding:.25rem 0;border-top:1px dashed #f3dfa9}
.og-p-dup-fila:first-of-type{border-top:0}
.og-p-dup-fila a{font-weight:700;color:#1565c0;text-decoration:none;font-size:.8rem}
.og-p-dup-fila small{display:block;font-size:.68rem;color:#7a6a45}
.og-p-dup-fila span{display:flex;gap:4px;flex:none}
.og-p-dup-fila button{border:0;border-radius:999px;font-size:.7rem;font-weight:700;padding:.2rem .6rem;background:#0d2152;color:#fff}
.og-p-dup-fila button[data-acc=area-distinta]{background:#f1e6c8;color:#5c4300}
.og-p-nota{margin:.6rem 1rem 0;font-size:.76rem;color:#7a5200;background:#fff8e6;border-radius:.5rem;padding:.4rem .6rem}
.og-area-acc{border-top:1px solid #eef1f5;margin-top:.6rem}
.og-area-bot{display:flex;flex-direction:column;gap:.35rem}
.og-area-bot button{display:flex;align-items:center;gap:.5rem;border:1px solid #dbe3ee;background:#f8fafc;color:#0d2152;border-radius:.6rem;padding:.42rem .65rem;font-size:.8rem;font-weight:700;text-align:left}
.og-area-bot button:hover{background:#eef4ff;border-color:#b8c9e6}
.og-area-bot button.og-peligro{color:#991b1b}
.og-area-bot button.og-peligro:hover{background:#fef2f2;border-color:#f5c2c2}
.og-cambios{list-style:none;margin:.6rem 0 0;padding:0;font-size:.76rem;color:#475569}
.og-cambios li{display:flex;align-items:center;justify-content:space-between;gap:.5rem;padding:.3rem 0;border-top:1px dashed #eef1f5}
.og-cambios button{border:0;background:#eef4ff;color:#1565c0;border-radius:999px;font-size:.7rem;font-weight:700;padding:.18rem .6rem;flex:none}
.og-opc{display:flex;gap:.7rem;align-items:flex-start;width:100%;text-align:left;border:1.5px solid #dbe3ee;background:#fff;border-radius:.75rem;padding:.65rem .8rem;margin:.5rem 0}
.og-opc:hover,.og-opc:focus-visible{border-color:#0d2152;background:#f5f8ff;outline:0}
.og-opc>i{color:#0d2152;font-size:1.05rem;margin-top:.15rem;width:1.3rem;text-align:center}
.og-opc b{display:block;font-size:.88rem;color:#0d2152}
.og-opc small{display:block;font-size:.77rem;color:#475569;line-height:1.35}
.og-dlg-tip{font-size:.78rem!important;color:#7a5200!important;background:#fff8e6;border-radius:.5rem;padding:.4rem .6rem}
.og-b-sec2{background:#e8eef9;color:#0d2152}
.og-b-peligro{background:#b91c1c;color:#fff}
.og-dlg .form-control{font-size:.88rem}
.og-na-aviso{font-size:.76rem;margin-top:.45rem}
.og-na-aviso .og-na-fila{display:flex;justify-content:space-between;gap:.5rem;align-items:center;padding:.2rem 0}
.og-na-aviso button{border:0;background:#eef4ff;color:#1565c0;border-radius:999px;font-size:.7rem;font-weight:700;padding:.15rem .55rem}
.og-dup-lista{max-height:52vh;overflow:auto;margin:.4rem 0}
.og-dup-par{border:1px solid #e5e9f0;border-radius:.65rem;padding:.45rem .6rem;margin-bottom:.4rem;font-size:.8rem}
.og-dup-par .og-dup-lado{display:flex;flex-direction:column}
.og-dup-par small{font-size:.68rem;color:#64748b}
.og-dup-par .og-dup-eq{font-size:.68rem;color:#94a3b8;margin:.1rem 0}
.og-dup-par .og-dup-bot{display:flex;gap:.35rem;justify-content:flex-end;margin-top:.3rem}
.og-dup-par .og-dup-bot button{white-space:nowrap;border:0;border-radius:999px;font-size:.72rem;font-weight:700;padding:.2rem .65rem;background:#f1f5f9;color:#334155}
.og-dup-par .og-dup-bot button[data-r=borrar]{background:#fef2f2;color:#991b1b}
.og-dup-par .og-dup-bot button[data-r=regresar],.og-dup-par .og-dup-bot button[data-r=acomodar]{background:#0d2152;color:#fff}
.og-col-fila{display:flex;align-items:center;gap:.6rem;padding:.55rem 0;border-top:1px solid #eef1f5;flex-wrap:wrap}
.og-col-fila:first-of-type{border-top:0}
.og-col-nom{flex:1 1 10rem;min-width:9rem}
.og-col-nom b{display:block;font-size:.84rem;color:#0d2152}
.og-col-muestra{display:inline-block;margin-top:.3rem;border-radius:5px;padding:2px 10px;font-size:10.5px;font-weight:800}
.og-col-sw{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.og-col-sw button{width:24px;height:24px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px #cbd5e1;padding:0}
.og-col-sw button.on{box-shadow:0 0 0 2px #0d2152}
.og-col-sw input[type=color]{width:30px;height:26px;border:1px solid #cbd5e1;border-radius:6px;padding:1px;background:#fff;cursor:pointer}
.og-colores-btn{border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12);color:#fff;border-radius:999px;width:2.1rem;height:2rem}
.og-colores-btn:hover{background:rgba(255,255,255,.22)}
.og-toast button{border:0;background:#f0cf8a;color:#3b2a05;border-radius:999px;font-size:.78rem;font-weight:800;padding:.15rem .7rem;margin-left:.7rem}
.og-toast.con-accion{pointer-events:auto}
@media (max-width:820px){
  .og-panel{position:absolute;left:0;right:0;bottom:0;width:auto;max-height:58%;border-left:0;border-top:1px solid #e2e8f0;border-radius:1rem 1rem 0 0;box-shadow:0 -10px 30px rgba(13,33,82,.2);z-index:5}
  .og-buscar input{width:11rem}
  .og-titulo small{display:none}
}
/* Barras de desplazamiento gruesas y siempre a la vista, con flechas: para quien
   no puede usar la rueda del mouse. Se arrastran, se pica en el carril o en las flechas. */
#colabOrgModal .og-panel::-webkit-scrollbar,#colabOrgModal .og-res::-webkit-scrollbar,#colabOrgModal .og-agr-res::-webkit-scrollbar,#colabOrgModal .og-dup-lista::-webkit-scrollbar,#colabOrgModal .og-dlg::-webkit-scrollbar{width:16px}
#colabOrgModal .og-panel::-webkit-scrollbar-track,#colabOrgModal .og-res::-webkit-scrollbar-track,#colabOrgModal .og-agr-res::-webkit-scrollbar-track,#colabOrgModal .og-dup-lista::-webkit-scrollbar-track,#colabOrgModal .og-dlg::-webkit-scrollbar-track{background:#e9eef6;border-left:1px solid #d6deea}
#colabOrgModal .og-panel::-webkit-scrollbar-thumb,#colabOrgModal .og-res::-webkit-scrollbar-thumb,#colabOrgModal .og-agr-res::-webkit-scrollbar-thumb,#colabOrgModal .og-dup-lista::-webkit-scrollbar-thumb,#colabOrgModal .og-dlg::-webkit-scrollbar-thumb{background:#3b5b8f;border-radius:10px;border:3px solid #e9eef6;min-height:48px}
#colabOrgModal .og-panel::-webkit-scrollbar-thumb:hover,#colabOrgModal .og-res::-webkit-scrollbar-thumb:hover,#colabOrgModal .og-agr-res::-webkit-scrollbar-thumb:hover,#colabOrgModal .og-dup-lista::-webkit-scrollbar-thumb:hover,#colabOrgModal .og-dlg::-webkit-scrollbar-thumb:hover,
#colabOrgModal .og-panel::-webkit-scrollbar-thumb:active,#colabOrgModal .og-res::-webkit-scrollbar-thumb:active,#colabOrgModal .og-agr-res::-webkit-scrollbar-thumb:active,#colabOrgModal .og-dup-lista::-webkit-scrollbar-thumb:active,#colabOrgModal .og-dlg::-webkit-scrollbar-thumb:active{background:#0d2152}
#colabOrgModal .og-panel::-webkit-scrollbar-button:single-button,#colabOrgModal .og-res::-webkit-scrollbar-button:single-button,#colabOrgModal .og-agr-res::-webkit-scrollbar-button:single-button,#colabOrgModal .og-dup-lista::-webkit-scrollbar-button:single-button,#colabOrgModal .og-dlg::-webkit-scrollbar-button:single-button{display:block;height:18px;background-color:#e9eef6;background-repeat:no-repeat;background-position:center;background-size:10px}
#colabOrgModal .og-panel::-webkit-scrollbar-button:single-button:vertical:decrement,#colabOrgModal .og-res::-webkit-scrollbar-button:single-button:vertical:decrement,#colabOrgModal .og-agr-res::-webkit-scrollbar-button:single-button:vertical:decrement,#colabOrgModal .og-dup-lista::-webkit-scrollbar-button:single-button:vertical:decrement,#colabOrgModal .og-dlg::-webkit-scrollbar-button:single-button:vertical:decrement{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 7'%3E%3Cpath d='M5 0l5 7H0z' fill='%230d2152'/%3E%3C/svg%3E")}
#colabOrgModal .og-panel::-webkit-scrollbar-button:single-button:vertical:increment,#colabOrgModal .og-res::-webkit-scrollbar-button:single-button:vertical:increment,#colabOrgModal .og-agr-res::-webkit-scrollbar-button:single-button:vertical:increment,#colabOrgModal .og-dup-lista::-webkit-scrollbar-button:single-button:vertical:increment,#colabOrgModal .og-dlg::-webkit-scrollbar-button:single-button:vertical:increment{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 7'%3E%3Cpath d='M0 0h10L5 7z' fill='%230d2152'/%3E%3C/svg%3E")}
#colabOrgModal .og-panel::-webkit-scrollbar-button:single-button:hover,#colabOrgModal .og-res::-webkit-scrollbar-button:single-button:hover,#colabOrgModal .og-agr-res::-webkit-scrollbar-button:single-button:hover,#colabOrgModal .og-dup-lista::-webkit-scrollbar-button:single-button:hover,#colabOrgModal .og-dlg::-webkit-scrollbar-button:single-button:hover{background-color:#d6deea}
@supports not selector(::-webkit-scrollbar){#colabOrgModal .og-panel,#colabOrgModal .og-res,#colabOrgModal .og-agr-res,#colabOrgModal .og-dup-lista,#colabOrgModal .og-dlg{scrollbar-width:auto;scrollbar-color:#3b5b8f #e9eef6}}
#colabOrgModal .og-dlg{max-height:calc(100% - .5rem);overflow-y:auto}
/* Flechas grandes para subir y bajar en el panel, sin rueda. */
.og-panel{padding-bottom:0}
.og-flechas{position:sticky;bottom:0;z-index:4;margin-top:1rem;background:rgba(255,255,255,.96);border-top:1px solid #e2e8f0;box-shadow:0 -6px 14px -8px rgba(13,33,82,.25);padding:.45rem .7rem}
.og-flechas>div{display:flex;gap:.5rem}
.og-flechas button{flex:1;height:38px;border-radius:.6rem;border:0;background:#0d2152;color:#fff;font-size:.82rem;font-weight:700;display:flex;align-items:center;justify-content:center;gap:.45rem;transition:opacity .15s,background .15s}
.og-flechas button:hover{background:#1565c0}
.og-flechas button:disabled{opacity:.3;cursor:default;background:#0d2152}
.og-flechas[hidden]{display:none}
/* Descargar */
.og-descargar-btn{border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12);color:#fff;border-radius:999px;height:2rem;padding:0 .8rem;font-size:.82rem;font-weight:700;white-space:nowrap}
.og-descargar-btn:hover{background:rgba(255,255,255,.22)}
.og-dsc{width:min(620px,100%)!important}
.og-dsc h6{display:flex;align-items:center;gap:.5rem}
.og-dsc-fmt{display:grid;grid-template-columns:repeat(3,1fr);gap:.6rem;margin:.7rem 0 .9rem}
.og-dsc-fmt button{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;border:2px solid #e2e8f0;background:#fff;border-radius:.9rem;padding:.8rem .5rem .7rem;text-align:center;transition:border-color .12s,box-shadow .12s,transform .12s;color:#0f172a}
.og-dsc-fmt button:hover{border-color:#cbd5e1;transform:translateY(-1px)}
.og-dsc-fmt button.on{border-color:var(--c);box-shadow:0 0 0 3px color-mix(in srgb,var(--c) 18%,transparent),0 8px 20px -10px var(--c)}
.og-dsc-fmt i{font-size:2rem;color:var(--c);display:block;margin-bottom:.35rem}
.og-dsc-fmt b{display:block;font-size:.92rem}
.og-dsc-fmt small{display:block;font-size:.7rem;color:#64748b;line-height:1.25;margin-top:.15rem}
.og-dsc-fila{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;margin:.45rem 0}
.og-dsc-fila>span{font-size:.78rem;font-weight:800;color:#475569;min-width:5.5rem}
.og-dsc-seg{display:inline-flex;border:1px solid #cbd5e1;border-radius:999px;overflow:hidden}
.og-dsc-seg button{border:0;background:#fff;padding:.3rem .85rem;font-size:.8rem;font-weight:700;color:#475569}
.og-dsc-seg button.on{background:#0d2152;color:#fff}
.og-dsc-res{font-size:.78rem;color:#334155;background:#f1f5f9;border-radius:.6rem;padding:.5rem .7rem;margin-top:.6rem}
.og-dsc-res i{color:#b7791f;margin-right:.3rem}
.og-prep{position:absolute;inset:0;z-index:40;background:rgba(13,33,82,.55);display:flex;align-items:center;justify-content:center;padding:1rem}
.og-prep-card{background:#fff;border-radius:1.1rem;box-shadow:0 30px 70px -15px rgba(0,0,0,.5);width:min(400px,100%);padding:1.4rem 1.4rem 1.2rem;text-align:center}
.og-prep-card .og-prep-ic{width:64px;height:64px;border-radius:50%;margin:0 auto .7rem;display:flex;align-items:center;justify-content:center;font-size:1.7rem;color:#fff;background:linear-gradient(135deg,#0d2152,#1565c0)}
.og-prep-card b{display:block;color:#0d2152;font-size:1rem}
.og-prep-card small{display:block;color:#64748b;font-size:.78rem;margin-top:.25rem;min-height:1.1rem}
.og-prep-barra{height:8px;border-radius:999px;background:#e2e8f0;overflow:hidden;margin-top:.9rem}
.og-prep-barra>div{height:100%;width:0;background:linear-gradient(90deg,#1565c0,#b7791f);border-radius:999px;transition:width .3s ease}
.og-export-caja{position:fixed;left:0;top:0;z-index:1;pointer-events:none;background:#fff}
.og-export-caja .og-lienzo{position:relative;display:block;width:max-content;transform:none!important;will-change:auto;padding:30px 40px 34px;background:#fff}
.og-export-caja .og-h{display:none}
/* html2canvas recorta mal lo que va movido con transform: la foto se centra con márgenes. */
.og-export-caja .og-foto{top:0;bottom:0;margin:auto 0;transform:none}
.og-export-caja .og-sel .og-caja{box-shadow:0 1px 3px rgba(0,0,0,.08)}
/* Y las sombras recogidas (con medida negativa) las pinta fuera de lugar. */
.og-export-caja .og-eq-caja,.og-export-caja .og-per{box-shadow:none}
@media (max-width:820px){.og-dsc-fmt{grid-template-columns:1fr}.og-dsc-fmt button{flex-direction:row;align-items:center;gap:.7rem;text-align:left}.og-dsc-fmt i{margin:0}.og-descargar-btn span{display:none}}
/* Ayuda */
.og-ayuda{width:min(760px,100%)!important;padding:0!important;overflow:hidden}
.og-ayuda-cab{display:flex;align-items:center;gap:.8rem;padding:1rem 1.2rem;color:#fff;background:linear-gradient(120deg,#0b1b33,#12304f 55%,#1f5f99)}
.og-ayuda-cab > i{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;background:rgba(255,255,255,.14);font-size:1.15rem;flex:none}
.og-ayuda-cab h6{margin:0;font-size:1rem;font-weight:800;color:#fff}
.og-ayuda-cab small{display:block;color:#bfd3f2;font-size:.76rem}
.og-ayuda-tabs{display:flex;gap:.3rem;padding:.6rem 1.2rem 0;border-bottom:1px solid #e5e9f0;flex-wrap:wrap}
.og-ayuda-tabs button{border:0;background:none;padding:.45rem .75rem;font-size:.8rem;font-weight:700;color:#64748b;border-bottom:2px solid transparent;margin-bottom:-1px;min-height:0}
.og-ayuda-tabs button.on{color:#12304f;border-bottom-color:#b7791f}
.og-ayuda-cuerpo{padding:1rem 1.2rem;max-height:min(60vh,520px);overflow-y:auto}
.og-ayuda-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.7rem}
@media (max-width:640px){.og-ayuda-grid{grid-template-columns:1fr}}
.og-ayuda-it{display:flex;gap:.65rem;padding:.7rem .75rem;border:1px solid #e9eef5;border-radius:12px;background:#fbfcfe}
.og-ayuda-it > i{flex:none;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;color:var(--c,#12304f);background:color-mix(in srgb,var(--c,#12304f) 11%,#fff);font-size:.9rem}
.og-ayuda-it > div > b{display:block;font-size:.84rem;color:#0f172a;margin-bottom:.15rem}
.og-ayuda-it p b{color:#0f172a}
.og-ayuda-pie .og-b-pri{padding:.45rem 1.2rem;border-radius:999px;font-weight:700}
.og-ayuda-it p{margin:0;font-size:.78rem;color:#475569;line-height:1.4}
.og-ayuda-it kbd{font:700 .7rem ui-monospace,Consolas,monospace;background:#fff;border:1px solid #cbd5e1;border-bottom-width:2px;border-radius:5px;padding:.05rem .3rem;color:#1e293b}
.og-ayuda-nota{margin-top:.8rem;font-size:.76rem;color:#64748b;background:#f6f8fb;border-radius:10px;padding:.55rem .75rem}
.og-ayuda-pie{display:flex;justify-content:flex-end;gap:.5rem;padding:.75rem 1.2rem;border-top:1px solid #e5e9f0;background:#fafbfd}
@media print{.og-barra,.og-panel,.og-aviso{display:none!important}}
`;

    function ponerEstilos(doc) {
        if (doc.getElementById('og-css')) return;
        const s = doc.createElement('style');
        s.id = 'og-css';
        s.textContent = CSS;
        doc.head.appendChild(s);
    }


    /* ======================= Pantalla ======================= */

    const st = {
        ctx: null, filas: [], modelo: null, modo: 'personas', sel: null, zoom: 1,
        titulares: new Map(), titularesOk: false, arrastre: null, ajustado: false,
        colocando: null, cola: Promise.resolve(), natural: null, tx: 0, ty: 0, zoomNitido: 1,
        areasFilas: [], areasOk: false, colocandoArea: null,
        abiertos: new Set(),        // tarjetas con su equipo desplegado (compactas al empezar)
        modoEsp: null, hoy: null,   // 'tiempo' o 'ensayo' (js/colab-organigrama-tiempo.js) y el día que se ve
    };
    let tiempo = null;              // la máquina del tiempo y los ensayos, si ese archivo está cargado

    function $(id) { return root.document.getElementById(id); }

    function opciones() {
        return {
            modo: st.modo,
            sel: st.sel,
            editable: Boolean(st.ctx && st.ctx.puedeEditar),
            titularesOk: st.titularesOk,
            areasOk: st.areasOk,
            fotoBase: st.ctx && st.ctx.fotoBase,
            fotoExts: st.ctx && st.ctx.fotoExts,
            verFicha: Boolean(st.ctx && typeof st.ctx.verFicha === 'function'),
            ensayo: st.modoEsp === 'ensayo',
            abiertos: st.abiertos,
        };
    }

    function mensaje(err) {
        return (err && (err.userMessage || err.message)) || String(err);
    }

    function esTactil() {
        return Boolean(root.matchMedia && root.matchMedia('(pointer: coarse)').matches);
    }

    function crearModal() {
        const doc = root.document;
        let el = $('colabOrgModal');
        if (el) return el;
        ponerEstilos(doc);
        el = doc.createElement('div');
        el.className = 'modal fade';
        el.id = 'colabOrgModal';
        el.tabIndex = -1;
        el.setAttribute('aria-labelledby', 'colabOrgTitulo');
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = '<div class="modal-dialog modal-fullscreen"><div class="modal-content">'
            + '<div class="og-barra">'
            + '<div class="og-titulo"><i class="fas fa-sitemap" aria-hidden="true"></i><div><h5 id="colabOrgTitulo">Organigrama</h5><small id="og-resumen">Cargando…</small></div></div>'
            + '<div class="og-presencia" id="og-presencia" hidden aria-live="polite"></div>'
            + '<div class="og-modos" role="group" aria-label="Qué mostrar"><button type="button" data-modo="personas" class="on" aria-pressed="true">Personas</button><button type="button" data-modo="cargos" aria-pressed="false">Solo cargos</button></div>'
            + '<div class="og-buscar"><i class="fas fa-search" aria-hidden="true"></i><input type="search" id="og-buscar" placeholder="Buscar persona, puesto o área…" autocomplete="off" aria-label="Buscar en el organigrama"><div class="og-res" id="og-res" hidden></div></div>'
            + '<div class="og-zoom" aria-label="Acercar o alejar"><button type="button" data-zoom="-" title="Alejar">−</button><span id="og-zoom-v">100%</span><button type="button" data-zoom="+" title="Acercar">+</button><button type="button" data-zoom="todo" title="Ver todo el organigrama"><i class="fas fa-expand" aria-hidden="true"></i></button></div>'
            + '<div class="og-zoom og-equipos" id="og-equipos" role="group" aria-label="Equipos de todas las tarjetas"><em>Equipos</em>'
            + '<button type="button" data-equipos="abrir" title="Desplegar el equipo de todas las tarjetas" aria-label="Desplegar el equipo de todas las tarjetas"><i class="fas fa-angles-down" aria-hidden="true"></i></button>'
            + '<button type="button" data-equipos="cerrar" title="Compactar todas: dejar sólo los números" aria-label="Compactar todas: dejar sólo los números"><i class="fas fa-angles-up" aria-hidden="true"></i></button></div>'
            + '<button type="button" class="og-colores-btn" id="og-ayuda" title="Cómo usar el organigrama" aria-label="Ayuda: cómo usar el organigrama"><i class="fas fa-circle-question" aria-hidden="true"></i></button>'
            + '<button type="button" class="og-colores-btn" id="og-colores" title="Colores de las tarjetas" aria-label="Colores de las tarjetas"><i class="fas fa-palette" aria-hidden="true"></i></button>'
            + '<button type="button" class="og-descargar-btn" id="og-descargar" title="Descargar el organigrama en PDF, Word o PowerPoint"><i class="fas fa-download" aria-hidden="true"></i> <span>Descargar</span></button>'
            + '<button type="button" class="og-agregar-btn" id="og-agregar-btn" hidden><i class="fas fa-user-plus" aria-hidden="true"></i> Agregar persona</button>'
            + '<button type="button" class="og-sin" id="og-sin" hidden title="Personas a las que falta capturar su área">Sin área <b>0</b></button>'
            + '<button type="button" class="og-sin" id="og-dup" hidden title="Áreas que parecen la misma capturada de dos formas">Parecidas <b>0</b></button>'
            + '<button type="button" class="og-sin" id="og-bor" hidden title="Tarjetas borradas: se pueden regresar">Borradas <b>0</b></button>'
            + '<button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Cerrar"></button>'
            + '</div>'
            + '<div class="og-aviso" id="og-aviso" hidden></div>'
            + '<div class="og-colocar" id="og-colocar" hidden role="status"></div>'
            + '<div class="og-cuerpo-modal">'
            + '<div class="og-scroll" id="og-scroll"><div class="og-lienzo" id="og-lienzo"></div></div>'
            + '<aside class="og-panel" id="og-panel" hidden aria-live="polite"></aside>'
            + '<div class="og-hint fuera" id="og-hint"></div>'
            + '</div>'
            + '<div class="og-dialogo" id="og-dialogo" hidden></div>'
            + '<div class="og-toast" id="og-toast" role="status" aria-live="polite"></div>'
            + '<div class="og-vista-foto" id="og-vista-foto" aria-hidden="true"></div>'
            + '</div></div>';
        ((st.ctx && st.ctx.contenedor) || doc.body).appendChild(el);
        ponerColores(leerColores());
        conectar(el);
        if (root.ColabOrganigramaTiempo) {
            tiempo = root.ColabOrganigramaTiempo.crear({
                st, SIN_AREA, abreviar, aviso, dialogo, mensaje, reconstruir, recargar, seleccionar, irAPersona, personaPorNum,
                empezarColocar, terminarColocar, limitar, aplicarVista,
                quitarAviso: () => { const t = $('og-toast'); if (t) t.classList.remove('on', 'con-accion'); },
                construir: (filas, titulares, areas, hoy) => construirModelo(filas, { get: st.ctx.get, policy: st.ctx.policy, titulares, areas: prepararAreas(areas), today: hoy }),
            });
            tiempo.conectar(el);
        }
        return el;
    }

    /* ---------- Colores de las tarjetas (de cada quien, en este navegador) ---------- */

    const LLAVE_COLORES = 'colab-organigrama-colores';
    const COLOR_DE_SIEMPRE = '#cf6a1d';
    const GRUPOS_COLOR = Object.freeze([
        { k: 'subdireccion', t: 'Subdirecciones' },
        { k: 'gerencia', t: 'Gerencias' },
        { k: 'coordinacion', t: 'Coordinaciones, jefaturas y grupos' },
    ]);
    // Los de la casa: naranja, guinda, marino, acero, verde, dorado y gris.
    const MUESTRARIO = Object.freeze(['#cf6a1d', '#7a1f3d', '#0d2152', '#1565c0', '#3b6e8f', '#0f766e', '#2e7d32', '#b7791f', '#d4a72c', '#5f6b80']);

    function leerColores() {
        try {
            const c = JSON.parse(root.localStorage.getItem(LLAVE_COLORES) || '{}');
            const o = {};
            GRUPOS_COLOR.forEach(g => { if (/^#[0-9a-f]{6}$/i.test(c[g.k] || '')) o[g.k] = c[g.k].toLowerCase(); });
            if (c.grisLibres === true) o.grisLibres = true;
            return o;
        } catch (_) { return {}; }
    }

    /** Los colores van en la base para que todos vean el organigrama igual (renglón especial
        de colab_organigrama_areas). En el navegador sólo queda una copia, por si la base no está. */
    const CLAVE_COLORES = '__colores__';
    function limpiarColores(c) {
        const o = {};
        GRUPOS_COLOR.forEach(g => { if (/^#[0-9a-f]{6}$/i.test((c && c[g.k]) || '')) o[g.k] = c[g.k].toLowerCase(); });
        if (c && c.grisLibres === true) o.grisLibres = true;
        return o;
    }
    /** Los que valen: los de la base; si no hay, los de este navegador. */
    function coloresVigentes() {
        const fila = (st.areasFilas || []).find(f => f.clave === CLAVE_COLORES && f.accion === 'ajuste');
        return fila ? limpiarColores(fila.ruta) : leerColores();
    }
    async function guardarColores(c) {
        try { root.localStorage.setItem(LLAVE_COLORES, JSON.stringify(c)); } catch (_) { /* sin espacio */ }
        if (!st.areasOk || !(st.ctx && st.ctx.puedeEditar)) return true;
        const fila = { clave: CLAVE_COLORES, accion: 'ajuste', ruta: Object.assign({}, c) };
        try {
            await guardarArea({ fila });
            st.areasFilas = st.areasFilas.filter(f => !(f.clave === CLAVE_COLORES && f.accion === 'ajuste')).concat(fila);
            return true;
        } catch (err) {
            aviso('Los colores no se guardaron para todos: ' + mensaje(err), true);
            return false;
        }
    }

    /** El mismo color, más oscuro (para el degradado de la franja). */
    function oscurecer(hex, f) {
        const n = parseInt(hex.slice(1), 16);
        const c = [n >> 16, (n >> 8) & 255, n & 255].map(x => Math.round(x * (1 - f)));
        return '#' + c.map(x => x.toString(16).padStart(2, '0')).join('');
    }

    /** Letra blanca sobre colores oscuros y oscura sobre claros, para que siempre se lea. */
    function letraPara(hex) {
        const n = parseInt(hex.slice(1), 16);
        const l = [n >> 16, (n >> 8) & 255, n & 255].map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
        const lum = 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
        return lum > 0.4 ? '#1f2937' : '#fff';
    }

    function ponerColores(c) {
        const el = $('colabOrgModal');
        if (!el) return;
        // Las capturadas fuera del catálogo llevan su color y borde punteado; en gris sólo si se pide.
        el.classList.toggle('og-gris-libres', Boolean(c.grisLibres));
        GRUPOS_COLOR.forEach(g => {
            const v = c[g.k];
            ['', '-2', '-t'].forEach(x => el.style.removeProperty('--og-c-' + g.k + x));
            if (!v) return;
            el.style.setProperty('--og-c-' + g.k, v);
            el.style.setProperty('--og-c-' + g.k + '-2', oscurecer(v, 0.22));
            el.style.setProperty('--og-c-' + g.k + '-t', letraPara(v));
        });
    }

    function dialogoColores() {
        const caja = $('og-dialogo');
        const antes = coloresVigentes();
        const c = Object.assign({}, antes);
        const paraTodos = st.areasOk && st.ctx && st.ctx.puedeEditar;
        const pintarFila = g => {
            const v = c[g.k] || COLOR_DE_SIEMPRE;
            return '<div class="og-col-fila" data-k="' + g.k + '"><div class="og-col-nom"><b>' + esc(g.t) + '</b>'
                + '<span class="og-col-muestra" style="background:linear-gradient(180deg,' + v + ',' + oscurecer(v, 0.22) + ');color:' + letraPara(v) + '">Así se ve</span></div>'
                + '<div class="og-col-sw">' + MUESTRARIO.map(m => '<button type="button" data-color="' + m + '" title="' + m + '" style="background:' + m + '"' + (m === v ? ' class="on"' : '') + '></button>').join('')
                + '<input type="color" value="' + v + '" title="Otro color" aria-label="Otro color para ' + esc(g.t) + '"></div></div>';
        };
        const pintar = () => {
            caja.querySelector('#og-col-filas').innerHTML = GRUPOS_COLOR.map(pintarFila).join('');
            ponerColores(c);
        };
        caja.innerHTML = '<div class="og-dlg" role="dialog" aria-modal="true" style="width:min(560px,100%)"><h6>Colores de las tarjetas</h6>'
            + '<p class="og-dlg-de">Se ven al momento. ' + (paraTodos ? 'Al darle <b>Listo</b> quedan para <b>todos</b> los que ven el organigrama, en cualquier equipo.'
                : 'Quedan sólo en este navegador (para todos los cambia un editor de Colaboradores).') + '</p>'
            + '<div id="og-col-filas"></div>'
            + '<label class="og-dlg-chk"><input type="checkbox" id="og-col-gris"' + (c.grisLibres ? ' checked' : '') + '> Resaltar en gris las áreas capturadas fuera del catálogo (siempre llevan borde punteado)</label>'
            + '<div class="og-dlg-bot"><button type="button" class="og-b-sec" data-r="siempre">Los de siempre</button>'
            + '<button type="button" class="og-b-sec" data-r="no">Cancelar</button><button type="button" class="og-b-pri" data-r="ok">Listo</button></div></div>';
        caja.hidden = false;
        pintar();
        const cerrar = ok => {
            if (ok) guardarColores(c).then(bien => { if (bien && paraTodos) aviso('Listo: colores guardados para todos.'); });
            else ponerColores(antes);
            caja.hidden = true; caja.innerHTML = ''; caja.onclick = null; caja.onkeydown = null; caja.oninput = null;
        };
        caja.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(false); } };
        caja.oninput = e => {
            if (e.target.id === 'og-col-gris') { if (e.target.checked) c.grisLibres = true; else delete c.grisLibres; ponerColores(c); return; }
            if (e.target.type !== 'color') return;
            c[e.target.closest('[data-k]').dataset.k] = e.target.value.toLowerCase();
            ponerColores(c);
            const fila = e.target.closest('.og-col-fila');
            const m = fila.querySelector('.og-col-muestra');
            m.style.background = 'linear-gradient(180deg,' + e.target.value + ',' + oscurecer(e.target.value, 0.22) + ')';
            m.style.color = letraPara(e.target.value);
            fila.querySelectorAll('button[data-color]').forEach(b => b.classList.toggle('on', b.dataset.color === e.target.value.toLowerCase()));
        };
        caja.onclick = e => {
            if (e.target === caja) { cerrar(false); return; }
            const sw = e.target.closest('button[data-color]');
            if (sw) { c[sw.closest('[data-k]').dataset.k] = sw.dataset.color; pintar(); return; }
            const b = e.target.closest('button[data-r]');
            if (!b) return;
            if (b.dataset.r === 'siempre') {
                GRUPOS_COLOR.forEach(g => { delete c[g.k]; });
                delete c.grisLibres;
                caja.querySelector('#og-col-gris').checked = false;
                pintar();
                return;
            }
            cerrar(b.dataset.r === 'ok');
        };
        const l = caja.querySelector('[data-r=ok]');
        if (l) l.focus();
    }

    let _toastT = null;
    function aviso(txt, error, fijo, accion) {
        const t = $('og-toast');
        if (!t) return;
        if (st.modoEsp === 'ensayo') {           // en un ensayo no se guarda nada: que no diga lo contrario
            if (txt === 'Guardando…') return;
            txt = String(txt).replace(/^Listo: /, 'Ensayo: ');
        }
        t.textContent = txt;
        if (accion) {
            const b = root.document.createElement('button');
            b.type = 'button';
            b.textContent = accion.txt;
            b.addEventListener('click', () => { t.classList.remove('on', 'con-accion'); accion.fn(); });
            t.appendChild(b);
        }
        t.classList.toggle('con-accion', Boolean(accion));
        t.classList.toggle('error', Boolean(error));
        t.classList.add('on');
        clearTimeout(_toastT);
        if (!fijo) _toastT = setTimeout(() => t.classList.remove('on', 'con-accion'), error ? 7000 : accion ? 9000 : 3500);
    }

    /** Diálogo dentro del modal. Resuelve con el valor del botón (o null). */
    function dialogo(html, botones) {
        const caja = $('og-dialogo');
        return new Promise(resolve => {
            caja.innerHTML = '<div class="og-dlg" role="dialog" aria-modal="true">' + html + '<div class="og-dlg-bot">'
                + botones.map((b, i) => b.arriba ? '' : '<button type="button" class="' + (b.clase || 'og-b-sec') + '" data-i="' + i + '">' + esc(b.txt) + '</button>').join('')
                + '</div></div>';
            caja.hidden = false;
            const fin = v => { caja.hidden = true; caja.innerHTML = ''; caja.onclick = null; caja.onkeydown = null; resolve(v); };
            caja.onclick = e => {
                if (e.target === caja) return fin(null);
                const b = e.target.closest('button[data-i]');
                if (b) fin(botones[Number(b.dataset.i)].valor);
            };
            caja.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); fin(null); } };
            const ultimo = caja.querySelector('.og-opc') || caja.querySelector('.og-dlg-bot button:last-child');
            if (ultimo) ultimo.focus();
        });
    }

    function pintarResumen() {
        const m = st.modelo;
        const r = $('og-resumen');
        if (!m || !r) return;
        let conGente = 0;
        m.nodos.forEach(n => { if (n.personas.length) conGente++; });
        r.textContent = st.modo === 'cargos'
            ? (m.personas.length + m.vacantes) + ' plazas · ' + m.vacantes + ' vacantes · ' + conGente + ' áreas ocupadas'
            : m.personas.length + ' personas · ' + conGente + ' áreas con gente · ' + m.vacantes + ' vacantes';
        const sin = $('og-sin');
        if (sin) {
            sin.hidden = !m.sinArea.length || st.modo === 'cargos';
            sin.querySelector('b').textContent = m.sinArea.length;
        }
        const agr = $('og-agregar-btn');
        if (agr) agr.hidden = !st.ctx.puedeEditar || st.modo === 'cargos';
        const dup = $('og-dup');
        if (dup) {
            dup.hidden = !st.ctx.puedeEditar || !st.areasOk || !m.parecidas.length;
            dup.querySelector('b').textContent = m.parecidas.length;
        }
        const bor = $('og-bor');
        if (bor) {
            bor.hidden = !st.ctx.puedeEditar || !st.areasOk || !m.borradas.length;
            bor.querySelector('b').textContent = m.borradas.length;
        }
    }

    function pintarMapa() {
        const lienzo = $('og-lienzo');
        if (!lienzo || !st.modelo) return;
        lienzo.className = 'og-lienzo og-modo-' + st.modo + (st.colocando ? ' og-colocando' : '');
        lienzo.innerHTML = dibujarLienzo(st.modelo, opciones());
        ajustarLineasLaterales();
        medirLienzo();
        aplicarVista();
        pintarBotonesEquipos();
        if (tiempo) tiempo.alPintar();
    }

    function pintar() {
        if (!$('og-lienzo') || !st.modelo) return;
        pintarMapa();
        pintarPanel();
        pintarResumen();
    }

    /* ---------- Desplegar y compactar equipos en el mapa ---------- */

    /** Las tarjetas que tienen a quién enseñar (tal como está el mapa ahora). */
    function conEquipo() {
        const o = opciones();
        const lista = [];
        if (st.modelo) st.modelo.nodos.forEach(n => { if (hayEquipo(n, o)) lista.push(n); });
        return lista;
    }

    function pintarBotonesEquipos() {
        const g = $('og-equipos');
        if (!g) return;
        const lista = conEquipo();
        const abiertas = lista.filter(n => st.abiertos.has(n.clave)).length;
        g.hidden = !lista.length;
        g.classList.toggle('og-alguno', abiertas > 0);
        g.querySelector('[data-equipos="abrir"]').disabled = abiertas === lista.length;
        g.querySelector('[data-equipos="cerrar"]').disabled = !abiertas;
    }

    function sinMovimiento() {
        return Boolean(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    /* Al abrir un equipo, lo de alrededor se recorre. La tarjeta que se tocó se queda
       quieta bajo el cursor: cada cuadro se corrige la vista lo que ella se haya movido. */
    let _ancla = null;
    function soltarAncla() { _ancla = null; }
    function corregirAncla(a) {
        if (!a || !a.t.isConnected) return;
        const r = a.t.getBoundingClientRect();
        const dx = r.left - a.x, dy = r.top - a.y;
        if (Math.abs(dx) < 0.6 && Math.abs(dy) < 0.6) return;
        st.tx -= dx;
        st.ty -= dy;
        aplicarVista();
    }
    function anclar(t) {
        const l = $('og-lienzo');
        if (l) l.classList.remove('og-animando');
        const r = t.getBoundingClientRect();
        _ancla = { t, x: r.left, y: r.top };
        return _ancla;
    }
    function seguirAncla(a) {
        if (!root.requestAnimationFrame) return;
        const paso = () => { if (_ancla !== a) return; corregirAncla(a); root.requestAnimationFrame(paso); };
        root.requestAnimationFrame(paso);
    }

    /** Que lo recién desplegado quede a la vista, moviendo lo menos posible. */
    function asomar(t, eq) {
        const s = $('og-scroll');
        if (!s || !t.isConnected || !eq.isConnected) return;
        // Viendo todo el organigrama de lejos no se leerían: se acerca a la tarjeta.
        if (st.zoom < 0.5) {
            const c = enLienzo(t);
            st.zoom = 0.85;
            st.tx = s.clientWidth / 2 - (c.x + c.w / 2) * st.zoom;
            st.ty = 40 - c.y * st.zoom;
            limitar();
            aplicarVista(true);
            return;
        }
        const b = s.getBoundingClientRect();
        const panel = $('og-panel');
        const pr = panel && !panel.hidden ? panel.getBoundingClientRect() : null;
        const fondo = pr && pr.left < b.right - 1 && pr.top > b.top ? pr.top : b.bottom;      // en el teléfono, el panel tapa abajo
        const a = t.getBoundingClientRect(), e = eq.getBoundingClientRect();
        const M = 22;
        const izq = Math.min(a.left, e.left), der = Math.max(a.right, e.right);
        let dx = 0, dy = 0;
        if (der - izq > b.width - 2 * M) dx = (b.left + b.right) / 2 - (izq + der) / 2;
        else if (izq < b.left + M) dx = b.left + M - izq;
        else if (der > b.right - M) dx = b.right - M - der;
        if (e.bottom > fondo - M) dy = fondo - M - e.bottom;
        if (a.top + dy < b.top + M) dy = b.top + M - a.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
        st.tx += dx;
        st.ty += dy;
        limitar();
        aplicarVista(true);
    }

    function marcarNumero(t, abierto) {
        const b = t.querySelector('button.og-cnt');
        if (b) b.setAttribute('aria-expanded', String(abierto));
    }

    function acomodarTrasEquipo(a) {
        ajustarLineasLaterales();
        medirLienzo();
        corregirAncla(a);
        limitar();
        aplicarVista();
    }

    /**
     * Despliega o compacta el equipo de una tarjeta, ahí mismo. Sólo se toca esa parte
     * del mapa. Con `quieto`, sin movimiento (para llevar la vista a una persona).
     */
    function alternarEquipo(clave, abrir, quieto) {
        const n = st.modelo && st.modelo.nodos.get(clave);
        const t = n && tarjetaDe(clave);
        if (!t) return null;
        const o = opciones();
        const abierto = st.abiertos.has(clave);
        const quiere = abrir == null ? !abierto : Boolean(abrir);
        const sig = t.nextElementSibling;
        let eq = sig && sig.classList.contains('og-eq') ? sig : null;
        if (quiere && !hayEquipo(n, o)) return null;
        if (quiere) st.abiertos.add(clave); else st.abiertos.delete(clave);
        marcarNumero(t, quiere);
        pintarBotonesEquipos();
        if (eq && eq._fin) eq._fin();                 // aún se estaba moviendo: termina ya
        if (eq && !eq.isConnected) eq = null;
        if (quiere === Boolean(eq)) return eq;

        const a = anclar(t);
        if (quiere) {
            t.insertAdjacentHTML('afterend', equipo(n, o));
            eq = t.nextElementSibling;
        } else if (eq.contains(root.document.activeElement)) {
            const b = t.querySelector('button.og-cnt');
            if (b) b.focus({ preventScroll: true });   // quien compacta con el teclado no se queda en la nada
        }
        const acabar = () => {
            if (!quiere) eq.remove();
            acomodarTrasEquipo(_ancla === a ? a : null);
            const propia = _ancla === a;
            if (propia) soltarAncla();
            if (quiere && propia && !quieto) asomar(t, eq);
        };
        if (quieto || typeof eq.animate !== 'function' || sinMovimiento()) { acabar(); return eq; }

        const W = eq.offsetWidth, H = eq.offsetHeight;
        const cerrado = { width: Math.min(W, t.offsetWidth) + 'px', height: '0px', paddingTop: '0px', opacity: 0.2 };
        const listo = { width: W + 'px', height: H + 'px', paddingTop: '12px', opacity: 1 };
        const ms = quiere ? 280 : 210;
        eq.classList.add('og-eq-anim');
        if (quiere && eq.querySelectorAll('.og-per').length <= 14) {  // más serían demasiadas capas a la vez
            eq.classList.add('og-eq-nuevo');
            setTimeout(() => eq.classList.remove('og-eq-nuevo'), 700);
        }
        const mov = eq.animate(quiere ? [cerrado, listo] : [listo, cerrado], { duration: ms, easing: 'cubic-bezier(.22,.8,.3,1)', fill: 'forwards' });
        let hecho = false;
        eq._fin = () => {
            if (hecho) return;
            hecho = true;
            eq._fin = null;
            eq.classList.remove('og-eq-anim');
            if (!quiere) eq.remove();
            mov.cancel();
            acabar();
        };
        mov.onfinish = () => { if (eq._fin) eq._fin(); };
        setTimeout(() => { if (eq._fin) eq._fin(); }, ms + 150);       // por si la pestaña está oculta
        seguirAncla(a);
        return eq;
    }

    /** Todas a la vez, dejando quieta la tarjeta que está al centro de la pantalla. */
    function todosLosEquipos(abrir) {
        const s = $('og-scroll');
        const l = $('og-lienzo');
        if (!s || !l || !st.modelo) return;
        soltarAncla();
        l.classList.remove('og-animando');
        const b = s.getBoundingClientRect();
        const cx = (b.left + b.right) / 2, cy = (b.top + b.bottom) / 2;
        let mejor = null, menos = Infinity;
        l.querySelectorAll('.og-t').forEach(t => {
            const r = t.getBoundingClientRect();
            const d = Math.hypot((r.left + r.right) / 2 - cx, (r.top + r.bottom) / 2 - cy);
            if (d < menos) { menos = d; mejor = { clave: t.dataset.clave, x: r.left, y: r.top }; }
        });
        st.abiertos = new Set(abrir ? conEquipo().map(n => n.clave) : []);
        pintarMapa();
        const t = mejor && tarjetaDe(mejor.clave);
        if (t) corregirAncla({ t, x: mejor.x, y: mejor.y });
        limitar();
        aplicarVista();
    }

    function chipDelPanel(num) {
        const panel = $('og-panel');
        return panel ? Array.from(panel.querySelectorAll('.og-chip')).find(c => c.dataset.num === num) || null : null;
    }

    /** Se tocó a alguien en el mapa: su área en el panel, con esa persona señalada. */
    function verPersona(clave, num) {
        seleccionar(clave, false);
        root.document.querySelectorAll('#og-lienzo .og-per.on').forEach(x => x.classList.remove('on'));
        if (!num) return null;
        const t = tarjetaDe(clave);
        const eq = t && t.nextElementSibling;
        const per = eq && eq.classList.contains('og-eq') ? Array.from(eq.querySelectorAll('.og-per')).find(x => x.dataset.num === num) : null;
        if (per) per.classList.add('on');
        const c = chipDelPanel(num);
        if (c) {
            const panel = $('og-panel');
            c.classList.add('og-chip-on');
            panel.scrollTop += c.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientHeight / 2 + c.offsetHeight / 2;
        }
        return per || null;
    }

    /** Del buscador a la persona: si está dentro de un equipo, se despliega y se señala. */
    function irAPersona(clave, num) {
        const n = st.modelo.nodos.get(clave);
        const p = n && num ? n.personas.find(x => x.num === num) : null;
        const esTitular = Boolean(n && n.titular && n.titular.persona === p);
        if (!p || esTitular || st.modo === 'cargos') { seleccionar(clave, true); return; }
        alternarEquipo(clave, true, true);
        const per = verPersona(clave, num);
        if (!per) { seleccionar(clave, true); return; }
        enfocar(per, st.zoom < 0.8 ? 1 : st.zoom, true);
        per.classList.add('og-luz');
        setTimeout(() => per.classList.remove('og-luz'), 3400);
    }

    /**
     * La línea punteada del director a lo que tiene a sus lados: de su orilla hasta la
     * tarjeta más lejana, no hasta el final de todo su grupo (si esa tarjeta tiene
     * áreas a su cargo en renglón, la línea se quedaba sola más allá). Lo que se pidió
     * sin línea no cuenta; si no queda ninguna, no hay línea.
     */
    function ajustarLineasLaterales(lienzo) {
        const l = lienzo || $('og-lienzo');
        if (!l) return;
        // En medidas del propio organigrama (offsetLeft), no de pantalla: así no importa el
        // zoom ni si la vista se está moviendo en ese momento.
        const izqEn = (el, caja) => { let x = 0; for (let e = el; e && e !== caja; e = e.offsetParent) x += e.offsetLeft; return x; };
        l.querySelectorAll('.og-lado-in').forEach(box => {
            const der = Boolean(box.closest('.og-der'));
            const cards = Array.from(box.children).filter(u => u.matches('ul.og-suelta'))
                .map(u => u.querySelector(':scope > li')).filter(li => li && !li.classList.contains('og-sin-linea'))
                .map(li => li.querySelector(':scope > .og-t')).filter(Boolean);
            box.classList.remove('og-medido', 'og-sin-lado');
            if (!cards.length) { box.classList.add('og-sin-lado'); return; }
            const ancho = box.offsetWidth;
            if (!ancho) return;                                // aún sin medidas (oculto): se queda como estaba
            const pos = cards.map(t => izqEn(t, box));
            if (der) {
                const fin = Math.max(...pos) + 30;
                box.style.setProperty('--og-l-izq', '-18px');
                box.style.setProperty('--og-l-ancho', Math.max(0, fin + 18) + 'px');
            } else {
                const ini = Math.min(...pos) + 30;
                box.style.setProperty('--og-l-izq', ini + 'px');
                box.style.setProperty('--og-l-ancho', Math.max(0, ancho + 18 - ini) + 'px');
            }
            box.classList.add('og-medido');
        });
    }

    function pintarPanel() {
        const panel = $('og-panel');
        if (!panel) return;
        if (!st.sel || (st.sel !== SIN_AREA && !st.modelo.nodos.has(st.sel))) { panel.hidden = true; panel.innerHTML = ''; return; }
        panel.innerHTML = dibujarPanel(st.modelo, st.sel, opciones())
            + '<div class="og-flechas" hidden><div><button type="button" data-flecha="-1" aria-label="Subir en el panel"><i class="fas fa-chevron-up" aria-hidden="true"></i> Subir</button>'
            + '<button type="button" data-flecha="1" aria-label="Bajar en el panel"><i class="fas fa-chevron-down" aria-hidden="true"></i> Bajar</button></div></div>';
        panel.hidden = false;
        revisarFlechas();
    }

    /** Las flechas sólo salen si hay más de lo que cabe; se apagan arriba del todo y al fondo. */
    function revisarFlechas() {
        const panel = $('og-panel');
        const f = panel && panel.querySelector('.og-flechas');
        if (!f) return;
        const sobra = panel.scrollHeight - panel.clientHeight;
        f.hidden = !(sobra > 8);
        if (f.hidden) return;
        f.querySelector('[data-flecha="-1"]').disabled = panel.scrollTop <= 2;
        f.querySelector('[data-flecha="1"]').disabled = panel.scrollTop >= sobra - 2;
    }

    function tarjetaDe(clave) {
        const lista = root.document.querySelectorAll('#og-lienzo .og-t');
        for (const t of lista) if (t.dataset.clave === clave) return t;
        return null;
    }

    /* ── La vista: como un mapa ─────────────────────────────────────────
       El organigrama se mueve y se acerca con un solo transform
       (translate + scale) sobre el lienzo, que vive en su propia capa de la
       tarjeta de video: arrastrar o girar la rueda no vuelve a acomodar ni a
       repintar las tarjetas. Al dejar de acercar, se vuelve a dibujar nítido
       una sola vez. Sin barras de desplazamiento: el punto bajo el cursor se
       queda quieto al acercar, también en las orillas. */

    /** Posición de un elemento en coordenadas del organigrama (sin escala). */
    function enLienzo(el) {
        const s = $('og-scroll');
        const a = el.getBoundingClientRect();
        const b = s.getBoundingClientRect();
        return {
            x: (a.left - b.left - st.tx) / st.zoom,
            y: (a.top - b.top - st.ty) / st.zoom,
            w: a.width / st.zoom,
            h: a.height / st.zoom,
        };
    }

    /** Lleva una tarjeta al centro de la vista, a la escala z (por omisión, la actual). */
    function enfocar(t, z, suave) {
        const s = $('og-scroll');
        if (!t || !s) return;
        const p = enLienzo(t);
        st.zoom = limitarZoom(z == null ? st.zoom : z);
        st.tx = s.clientWidth / 2 - (p.x + p.w / 2) * st.zoom;
        st.ty = s.clientHeight / 2 - (p.y + p.h / 2) * st.zoom;
        limitar();
        aplicarVista(suave);
    }

    function centrar(t, suave) { enfocar(t, null, suave); }

    function seleccionar(clave, llevarAVista) {
        st.sel = clave;
        root.document.querySelectorAll('#og-lienzo .og-t.og-sel').forEach(x => x.classList.remove('og-sel'));
        root.document.querySelectorAll('#og-lienzo .og-per.on').forEach(x => x.classList.remove('on'));
        root.document.querySelectorAll('#og-lienzo .og-editar').forEach(x => x.remove());
        const t = clave ? tarjetaDe(clave) : null;
        if (t) {
            t.classList.add('og-sel');
            // El lápiz para editar la tarjeta ahí mismo (quien puede acomodar áreas).
            const o = opciones();
            if (o.editable && o.areasOk && st.modelo.nodos.has(clave)) {
                t.insertAdjacentHTML('beforeend', '<button type="button" class="og-editar" data-editar="' + esc(clave) + '" title="Editar esta tarjeta: nombre, cargo y línea" aria-label="Editar esta tarjeta"><i class="fas fa-pen"></i></button>');
            }
            if (llevarAVista) {
                enfocar(t, st.zoom < 0.6 ? 0.85 : st.zoom, true);
                t.classList.remove('og-luz');
                void t.offsetWidth;
                t.classList.add('og-luz');
            }
        }
        pintarPanel();
        anunciarme();
        pintarAvisoMismaArea();
    }

    function medirLienzo() {
        const l = $('og-lienzo');
        if (!l) return;
        st.natural = { w: l.offsetWidth || 0, h: l.offsetHeight || 0 };
    }

    /** Que nunca se pierda el organigrama: siempre queda un pedazo a la vista. */
    function limitar() {
        const s = $('og-scroll');
        if (!s || !st.natural) return;
        const W = s.clientWidth, H = s.clientHeight;
        if (!W || !H) return;
        const cw = st.natural.w * st.zoom, ch = st.natural.h * st.zoom;
        const m = 120;
        st.tx = Math.min(W - m, Math.max(m - cw, st.tx));
        st.ty = Math.min(H - m, Math.max(m - ch, st.ty));
    }

    let _animFin = null;
    function aplicarVista(suave) {
        const l = $('og-lienzo');
        if (l) {
            if (suave) {
                l.classList.add('og-animando');
                clearTimeout(_animFin);
                _animFin = setTimeout(() => l.classList.remove('og-animando'), 380);
            }
            l.style.transform = 'translate(' + Math.round(st.tx) + 'px,' + Math.round(st.ty) + 'px) scale(' + st.zoom + ')';
        }
        const v = $('og-zoom-v');
        if (v) v.textContent = Math.round(st.zoom * 100) + '%';
        programarNitidez();
        programarFotos();
    }

    /* Mientras se acerca, la capa se estira (rápido pero algo borroso). Al
       soltar la rueda, se le pide al navegador redibujarla a la nueva escala:
       se le quita la capa un cuadro y se le devuelve. */
    let _nitidezT = null;
    function programarNitidez() {
        clearTimeout(_nitidezT);
        _nitidezT = setTimeout(() => {
            const l = $('og-lienzo');
            if (!l || st.zoomNitido === st.zoom) return;
            st.zoomNitido = st.zoom;
            l.classList.add('og-nitido');
            const raf = root.requestAnimationFrame || (fn => setTimeout(fn, 16));
            raf(() => raf(() => l.classList.remove('og-nitido')));
        }, 350);
    }

    function limitarZoom(z) {
        // Con los equipos desplegados el mapa crece: se puede alejar hasta que quepa completo.
        const s = $('og-scroll');
        const cabe = s && st.natural && st.natural.w && s.clientWidth ? (s.clientWidth - 16) / st.natural.w : 0.2;
        const piso = Math.max(0.05, Math.min(0.2, cabe));
        return Math.max(piso, Math.min(1.6, Math.round(z * 1000) / 1000));
    }

    /** Acerca o aleja dejando quieto el punto (x, y) de la pantalla (por omisión, el centro). */
    function zoomEn(z, x, y, suave) {
        const s = $('og-scroll');
        const z1 = limitarZoom(z);
        if (!s) { st.zoom = z1; return aplicarVista(); }
        const b = s.getBoundingClientRect();
        const mx = x == null ? s.clientWidth / 2 : x - b.left;
        const my = y == null ? s.clientHeight / 2 : y - b.top;
        const z0 = st.zoom;
        st.tx = mx - (mx - st.tx) * (z1 / z0);
        st.ty = my - (my - st.ty) * (z1 / z0);
        st.zoom = z1;
        limitar();
        aplicarVista(suave);
    }

    function ponerZoom(z) { zoomEn(z, null, null); }

    /* La rueda y el pellizco mandan muchos eventos por cuadro: se juntan y se
       aplica uno solo por cuadro de pantalla. */
    let _zoomPend = null;
    function zoomSuave(factor, x, y) {
        if (!_zoomPend) {
            _zoomPend = { f: 1, x, y };
            // Se aplica en el siguiente cuadro; si el navegador no da cuadro
            // pronto (pestaña ocupada), a los 50 ms de todos modos.
            const aplicar = () => {
                const p = _zoomPend;
                if (!p) return;
                _zoomPend = null;
                zoomEn(st.zoom * p.f, p.x, p.y);
            };
            if (typeof root.requestAnimationFrame === 'function') root.requestAnimationFrame(aplicar);
            setTimeout(aplicar, 50);
        }
        _zoomPend.f *= factor;
        _zoomPend.x = x;
        _zoomPend.y = y;
    }

    /** Vista de arranque: todo, si se lee; si no, la Dirección y sus subdirecciones a buen tamaño. */
    function vistaInicial(todo) {
        const l = $('og-lienzo');
        const s = $('og-scroll');
        if (!l || !s) return;
        medirLienzo();
        const W = s.clientWidth;
        const ancho = st.natural ? st.natural.w : 0;
        const cabe = ancho && W ? Math.min(1, (W - 16) / ancho) : 1;
        if (todo || cabe >= 0.62) {
            st.zoom = limitarZoom(cabe);
            st.tx = Math.max(8, (W - ancho * st.zoom) / 2);
            st.ty = 0;
            limitar();
            aplicarVista(Boolean(todo));
            return;
        }
        st.zoom = 0.75;
        st.tx = 0;
        st.ty = 0;
        aplicarVista();
        const raiz = l.querySelector('.og-n-direccion');
        if (raiz) {
            const p = enLienzo(raiz);
            st.tx = W / 2 - (p.x + p.w / 2) * st.zoom;
        }
        limitar();
        aplicarVista();
    }

    function personaPorNum(num) {
        if (!st.modelo || !num) return null;
        return st.modelo.personas.find(p => p.num === num) || st.modelo.ocultos.find(p => p.num === num) || null;
    }

    function nodoDePersona(p) {
        return p && p.clave && p.clave !== SIN_AREA ? st.modelo.nodos.get(p.clave) : null;
    }

    async function cargarTitulares() {
        st.titulares = new Map();
        st.titularesOk = false;
        try {
            const sb = await st.ctx.cliente();
            if (!sb) return;
            const { data, error } = await sb.from(TABLA_TITULARES).select('area,num_empleado').limit(2000);
            if (error) return;
            (data || []).forEach(f => { if (f && f.area && f.num_empleado) st.titulares.set(String(f.area), String(f.num_empleado).trim()); });
            st.titularesOk = true;
        } catch (_) { /* sin la tabla, el titular sale del puesto */ }
    }

    async function cargarAreas() {
        st.areasFilas = [];
        st.areasOk = false;
        try {
            const sb = await st.ctx.cliente();
            if (!sb) return;
            const { data, error } = await sb.from(TABLA_AREAS).select('clave,accion,ruta,origen,unir,actualizado_en').limit(5000);
            if (error) return;
            st.areasFilas = (data || []).filter(f => f && f.clave && f.accion);
            st.areasOk = true;
        } catch (_) { /* sin la tabla, las áreas salen sólo de lo capturado */ }
    }

    function pintarAviso() {
        const a = $('og-aviso');
        if (!a) return;
        let txt = '';
        if (st.modoEsp) txt = '';
        else if (!st.ctx.puedeEditar) txt = 'Solo consulta: para reacomodar personas se necesita permiso de edición en Colaboradores.';
        else if (!st.titularesOk || !st.areasOk) txt = 'Para fijar titulares a mano y acomodar áreas (que una dependa de otra, agregar o borrar tarjetas), corre db/colab_organigrama.sql en Supabase.';
        a.textContent = txt;
        a.hidden = !txt;
    }

    function reconstruir() {
        st.modelo = construirModelo(st.filas, { get: st.ctx.get, policy: st.ctx.policy, titulares: st.titulares, areas: prepararAreas(st.areasFilas), today: st.hoy || undefined });
        if (st.sel && st.sel !== SIN_AREA && !st.modelo.nodos.has(st.sel)) st.sel = null;
        pintarAviso();
        pintar();
        if (tiempo) tiempo.alReconstruir();
    }

    async function recargar(forzar) {
        const lienzo = $('og-lienzo');
        if (lienzo && !st.modelo) lienzo.innerHTML = '<div class="og-carga"><div class="spinner-border text-primary" role="status"></div><div class="mt-2">Armando el organigrama…</div></div>';
        const [filas] = await Promise.all([st.ctx.cargar(Boolean(forzar)), cargarTitulares(), cargarAreas()]);
        ponerColores(coloresVigentes());
        st.filas = filas || [];
        reconstruir();
    }

    /* ---------- Reacomodo: se ve al instante y se guarda detrás ---------- */

    async function guardarTitular(clave, num) {
        const sb = await st.ctx.cliente();
        if (!sb) throw new Error('Sin conexión con la base.');
        const r = num
            ? await sb.from(TABLA_TITULARES).upsert({ area: clave, num_empleado: num }, { onConflict: 'area' }).select('area')
            : await sb.from(TABLA_TITULARES).delete().eq('area', clave).select('area');
        if (r.error) throw r.error;
        if (num && (!r.data || !r.data.length)) throw new Error('La base no guardó al titular: revisa tu permiso de edición en Colaboradores.');
    }

    /** Cambia en memoria las filas de esa persona. Devuelve cómo deshacerlo. */
    function parchar(num, cambios) {
        const antes = [];
        st.filas.forEach(r => {
            if (limpiar(st.ctx.get(r, 'num')) !== num) return;
            cambios.forEach(c => {
                const col = st.ctx.columna(c.campo);
                if (!col) return;
                antes.push([r, col, r[col]]);
                r[col] = c.valor_nuevo;
            });
        });
        return () => antes.reverse().forEach(([r, col, v]) => { r[col] = v; });
    }

    function rutaTexto(n) {
        return n ? caminoDe(n).join(' › ') : 'Sin área';
    }

    function dondeEsta(p) {
        if (p.oculto) return 'No aparece en el organigrama (' + p.motivo + ')';
        const n = nodoDePersona(p);
        return n ? rutaTexto(n) : 'Sin área';
    }

    function ejecutar(p, destino, comoTitular) {
        const origen = nodoDePersona(p);
        const mismo = Boolean(origen) && origen.clave === destino.clave;
        const cambios = (mismo ? [] : cambiosParaMover(p.registro, st.ctx.get, destino.ruta))
            .concat(cambiosParaIncluir(p, st.ctx.get, st.ctx.policy));
        if (cambios.some(c => /_comisionado$/.test(c.campo) && !st.ctx.columna(c.campo))) {
            aviso('La tabla agenda_2026 no tiene las columnas de comisión; no se puede reacomodar.', true);
            return Promise.resolve();
        }
        const aplicar = cambios.filter(c => st.ctx.columna(c.campo))
            .map(c => ({ campo: c.campo, valor_anterior: c.valor_anterior, valor_nuevo: c.valor_nuevo }));
        const nombres = { [destino.clave]: destino.nombre };
        if (origen) nombres[origen.clave] = origen.nombre;
        const titulares = [];
        if (origen && !mismo && origen.titular && origen.titular.fijo && origen.titular.persona === p && st.titularesOk) titulares.push([origen.clave, null]);
        if (comoTitular && st.titularesOk) titulares.push([destino.clave, p.num]);
        const antesTitular = destino.titular && destino.titular.persona;
        if (!aplicar.length && !titulares.length) { aviso('No había nada que cambiar.'); return Promise.resolve(); }

        // 1. En pantalla, ya.
        const deshacer = parchar(p.num, aplicar);
        const seVaciaria = st.areasOk && origen && !mismo && origen.libre && origen.personas.length === 1 && !origen.vacantes.length && !origen.hijos.length;
        const guardaTarjeta = seVaciaria ? { clave: origen.clave, accion: 'agregar', ruta: soloRuta(origen.ruta) } : null;
        if (guardaTarjeta) st.areasFilas = st.areasFilas.concat(guardaTarjeta);
        const titAntes = new Map(st.titulares);
        titulares.forEach(([k, num]) => { if (num) st.titulares.set(k, num); else st.titulares.delete(k); });
        st.sel = destino.clave;
        reconstruir();
        seleccionar(destino.clave, true);
        aviso('Guardando…', false, true);

        // 2. En la base, uno tras otro; si falla, se regresa como estaba.
        st.cola = st.cola.then(async () => {
            let fichaGuardada = false;
            try {
                if (aplicar.length) { await st.ctx.guardar(p.num, aplicar); fichaGuardada = true; }
                if (guardaTarjeta) { try { await guardarArea({ fila: guardaTarjeta }); } catch (_) { /* la persona ya quedó */ } }
                const hist = [];
                for (const [k, num] of titulares) {
                    await guardarTitular(k, num);
                    hist.push({ campo: 'titular_organigrama', valor_anterior: num ? null : nombres[k], valor_nuevo: num ? nombres[k] : null });
                }
                if (hist.length) { try { await st.ctx.historial(p.num, hist); } catch (_) { /* el cambio ya quedó */ } }
                if (comoTitular && antesTitular && antesTitular !== p && antesTitular.num) {
                    try { await st.ctx.historial(antesTitular.num, [{ campo: 'titular_organigrama', valor_anterior: destino.nombre, valor_nuevo: null }]); } catch (_) { /* ya quedó */ }
                }
                aviso('Listo: ' + p.nombre + (comoTitular ? ' es titular de ' : ' quedó en ') + abreviar(destino.nombre) + '.');
            } catch (err) {
                if (!fichaGuardada) {
                    deshacer();
                    if (guardaTarjeta) st.areasFilas = st.areasFilas.filter(f => f !== guardaTarjeta);
                }
                st.titulares = titAntes;
                reconstruir();
                aviso((fichaGuardada ? 'Se cambió de área, pero no se guardó como titular: ' : 'No se guardó y quedó como estaba: ') + mensaje(err), true);
            }
        });
        return st.cola;
    }

    async function proponerMovimiento(p, clave) {
        const destino = st.modelo.nodos.get(clave);
        if (!p || !destino) return;
        const origen = nodoDePersona(p);
        const mismo = Boolean(origen) && origen.clave === destino.clave;
        const yaTitular = mismo && destino.titular && destino.titular.persona === p;
        if (mismo && (yaTitular || !st.titularesOk)) { aviso(p.nombre + ' ya está en ' + abreviar(destino.nombre) + '.'); return; }
        const extras = cambiosParaIncluir(p, st.ctx.get, st.ctx.policy).filter(c => st.ctx.columna(c.campo));
        const botones = [{ txt: 'Cancelar', valor: null }];
        if (!mismo) botones.push({ txt: 'Como integrante', clase: 'og-b-pri', valor: 'integrante' });
        if (st.titularesOk && !mismo && origen && !p.oculto) botones.push({ txt: 'Sólo a cargo (no cambia de área)', clase: 'og-b-sec2', valor: 'tambien' });
        if (st.titularesOk && !yaTitular) botones.push({ txt: 'Como titular', clase: 'og-b-ok', valor: 'titular' });
        const html = '<h6>' + (mismo ? '¿Hacerlo titular?' : (p.oculto || !origen ? '¿Agregar a esta área?' : '¿Cambiar de área?')) + '</h6>'
            + '<p><b>' + esc(p.nombre) + '</b>' + (p.puesto ? ' · ' + esc(p.puesto) : '') + '</p>'
            + (mismo ? '' : '<p class="og-dlg-de">Hoy: ' + esc(dondeEsta(p)) + '</p>')
            + '<p class="og-dlg-de">' + (mismo ? 'Área: ' : 'Pasa a: ') + '<b>' + esc(rutaTexto(destino)) + '</b></p>'
            + extras.map(c => '<p class="og-dlg-de">' + esc(c.texto) + '</p>').join('')
            + (!mismo ? '<p class="og-dlg-de">' + (st.modoEsp === 'ensayo' ? 'Es un ensayo: su ficha no cambia. ' : 'Como integrante o titular, se actualiza su comisión en la ficha y queda en su historial. ')
                + (st.titularesOk && origen && !p.oculto ? '<b>Sólo a cargo</b>: se queda en su área y además encabeza ésta (p. ej. un subdirector que también lleva una gerencia).' : '') + '</p>' : '');
        const r = await dialogo(html, botones);
        if (!r) return;
        // ¿Sigue como lo vi? (alguien más pudo moverla o cambiar el titular mientras tanto)
        if (r !== 'tambien' && !mismo && !(await personaVigente(p))) return;
        if ((r === 'titular' || r === 'tambien') && !(await titularVigente(clave))) return;
        const p2 = personaPorNum(p.num) || p;
        const d2 = st.modelo.nodos.get(clave) || destino;
        if (r === 'tambien') { await ponerTambienACargo(p2, d2); return; }
        await ejecutar(p2, d2, r === 'titular');
    }

    /** La persona encabeza también esta área, sin cambiarla de la suya. */
    async function ponerTambienACargo(p, destino) {
        if (!st.titularesOk || !p || !p.num) return;
        const antes = new Map(st.titulares);
        st.titulares.set(destino.clave, p.num);
        reconstruir();
        seleccionar(destino.clave, true);
        aviso('Guardando…', false, true);
        st.cola = st.cola.then(async () => {
            try {
                await guardarTitular(destino.clave, p.num);
                try { await st.ctx.historial(p.num, [{ campo: 'titular_organigrama', valor_anterior: null, valor_nuevo: destino.nombre + ' (también a cargo)' }]); } catch (_) { /* ya quedó */ }
                aviso('Listo: ' + p.nombre + ' también está a cargo de ' + abreviar(destino.nombre) + '.');
            } catch (err) {
                st.titulares = antes;
                reconstruir();
                aviso('No se guardó: ' + mensaje(err), true);
            }
        });
        return st.cola;
    }

    /* Colocar: elegir a alguien y después tocar su área en el organigrama. */
    function empezarColocar(p) {
        if (!p || !st.ctx.puedeEditar) return;
        st.colocando = p;
        const b = $('og-colocar');
        b.innerHTML = '<i class="fas fa-hand-pointer" aria-hidden="true"></i><span>Toca en el organigrama el área donde trabaja <b>'
            + esc(p.nombre) + '</b></span><button type="button" data-acc="lista">Elegir de una lista</button>'
            + '<button type="button" data-acc="cancelar">Cancelar</button>';
        b.hidden = false;
        $('og-lienzo').classList.add('og-colocando');
        if (st.zoom < 0.45) vistaInicial(false);
    }

    /* Mover un área tocando: elegir «Que dependa de otra área…» y tocar la otra. */
    function empezarColocarArea(clave) {
        const n = st.modelo && st.modelo.nodos.get(clave);
        if (!n || !st.ctx.puedeEditar) return;
        st.colocando = null;
        st.colocandoArea = clave;
        const b = $('og-colocar');
        b.innerHTML = '<i class="fas fa-sitemap" aria-hidden="true"></i><span>Toca el área de la que depende <b>'
            + esc(abreviar(n.nombre)) + '</b>, o con la que se une</span><button type="button" data-acc="lista">Elegir de una lista</button>'
            + '<button type="button" data-acc="cancelar">Cancelar</button>';
        b.hidden = false;
        $('og-lienzo').classList.add('og-colocando');
        if (st.zoom < 0.45) vistaInicial(false);
    }

    function terminarColocar() {
        st.colocando = null;
        st.colocandoArea = null;
        const b = $('og-colocar');
        if (b) { b.hidden = true; b.innerHTML = ''; }
        const l = $('og-lienzo');
        if (l) l.classList.remove('og-colocando');
    }

    async function dialogoLista(p) {
        if (!p) return;
        const origen = nodoDePersona(p);
        const grupos = [];
        let actual = null;
        recorrer(st.modelo, (n, hondo) => {
            if (n.nivel === 'direccion' || n.nivel === 'subdireccion' || hondo === 0) {
                actual = { titulo: n.nombre, ops: [] };
                grupos.push(actual);
            }
            const sangria = n.nivel === 'coordinacion' ? '↳ ' : '';
            actual.ops.push('<option value="' + esc(n.clave) + '"' + (origen && origen.clave === n.clave ? ' selected' : '') + '>' + esc(sangria + n.nombre) + '</option>');
        });
        const html = '<h6>Elegir el área</h6><p><b>' + esc(p.nombre) + '</b>' + (p.puesto ? ' · ' + esc(p.puesto) : '') + '</p>'
            + '<p class="og-dlg-de">Hoy: ' + esc(dondeEsta(p)) + '</p>'
            + '<div class="og-dlg-campo"><label for="og-mover-sel">Área donde trabaja</label><select id="og-mover-sel" class="form-select">'
            + (origen ? '' : '<option value="" selected>— Elige un área —</option>')
            + grupos.map(g => '<optgroup label="' + esc(g.titulo) + '">' + g.ops.join('') + '</optgroup>').join('') + '</select></div>';
        const espera = dialogo(html, [{ txt: 'Cancelar', valor: null }, { txt: 'Siguiente', clase: 'og-b-pri', valor: 'ok' }]);
        const caja = $('og-dialogo');
        const sel = caja.querySelector('#og-mover-sel');
        let elegido = null;
        const leer = () => { elegido = sel && sel.value; };
        caja.addEventListener('click', leer, true);   // antes de que el diálogo se cierre y se borre
        if (root.ComboBonito && sel) root.ComboBonito.mejorar(sel);
        const r = await espera;
        caja.removeEventListener('click', leer, true);
        if (r === 'ok' && elegido) await proponerMovimiento(p, elegido);
    }

    async function quitarTitular(clave) {
        const n = st.modelo.nodos.get(clave);
        if (!n || !n.titular || !n.titular.fijo) return;
        const p = n.titular.persona;
        const ok = await dialogo('<h6>¿Quitar como titular?</h6><p><b>' + esc(p.nombre) + '</b> sigue en ' + esc(abreviar(n.nombre))
            + ', pero el titular volverá a tomarse del puesto.</p>', [{ txt: 'Cancelar', valor: null }, { txt: 'Quitar', clase: 'og-b-pri', valor: 'ok' }]);
        if (ok !== 'ok') return;
        if (!(await titularVigente(clave))) return;
        const antes = new Map(st.titulares);
        st.titulares.delete(clave);
        reconstruir();
        seleccionar(clave, false);
        st.cola = st.cola.then(async () => {
            try {
                await guardarTitular(clave, null);
                try { await st.ctx.historial(p.num, [{ campo: 'titular_organigrama', valor_anterior: n.nombre, valor_nuevo: null }]); } catch (_) { /* ya quedó */ }
                aviso('Listo: el titular de ' + abreviar(n.nombre) + ' vuelve a salir del puesto.');
            } catch (err) {
                st.titulares = antes;
                reconstruir();
                aviso('No se guardó: ' + mensaje(err), true);
            }
        });
    }

    /* ======================= Tiempo real y cambios encimados =======================
       Mientras el organigrama está abierto, un canal de Supabase avisa de lo que cambian
       los demás (áreas, titulares y la ficha de las personas) y se redibuja solo, sin
       mover la vista. Además se ve quién más lo tiene abierto y en qué área anda.
       Antes de guardar, se revisa que lo que se va a cambiar siga como uno lo vio: si
       alguien más lo cambió mientras tanto, se enseña lo nuevo y se pregunta (personas)
       o se pide volver a intentarlo (áreas). Así nadie pisa el cambio de otro sin verlo.
       Requiere las tablas en la publicación de Realtime (db/colab_organigrama.sql). */

    const TABLA_PERSONAS = 'agenda_2026';
    const rt = { canal: null, cliente: null, yo: null, otros: [], timer: null, pend: null };
    const pendVacio = () => ({ areas: false, titulares: false, filas: new Map(), todo: false });

    function miNombre() {
        try { return (root.sessionStorage && (root.sessionStorage.getItem('user_fullname') || root.sessionStorage.getItem('currentUser'))) || 'Alguien'; } catch (_) { return 'Alguien'; }
    }

    async function conectarTiempoReal() {
        let c = null;
        try { c = await st.ctx.cliente(); } catch (_) { c = null; }
        if (rt.canal && rt.cliente === c) return;
        if (rt.canal) desconectarTiempoReal();          // otra sesión u otro cliente: canal nuevo
        if (!c || typeof c.channel !== 'function') return;
        rt.pend = pendVacio();
        rt.yo = { id: 'og-' + Math.random().toString(36).slice(2, 10), nombre: miNombre() };
        const ch = c.channel('colab-organigrama', { config: { presence: { key: rt.yo.id } } });
        const avisar = (tipo, payload) => remoto(tipo, payload);
        ch.on('postgres_changes', { event: '*', schema: 'public', table: TABLA_AREAS }, p => avisar('areas', p))
            .on('postgres_changes', { event: '*', schema: 'public', table: TABLA_TITULARES }, p => avisar('titulares', p))
            .on('postgres_changes', { event: '*', schema: 'public', table: TABLA_PERSONAS }, p => avisar('fila', p))
            .on('presence', { event: 'sync' }, () => { rt.otros = leerPresencia(ch); pintarPresencia(); });
        ch.subscribe(estado => { if (estado === 'SUBSCRIBED') anunciarme(); });
        rt.canal = ch;
        rt.cliente = c;
    }

    function desconectarTiempoReal() {
        clearTimeout(rt.timer);
        if (rt.canal && rt.cliente) { try { rt.cliente.removeChannel(rt.canal); } catch (_) { /* nada */ } }
        rt.canal = null;
        rt.otros = [];
        pintarPresencia();
    }

    /** Le dice a los demás que estoy aquí y qué área tengo abierta. */
    function anunciarme() {
        if (!rt.canal || typeof rt.canal.track !== 'function' || !rt.yo) return;
        const n = st.sel && st.modelo && st.modelo.nodos.get(st.sel);
        try { rt.canal.track({ nombre: rt.yo.nombre, sel: st.sel || null, area: n ? n.nombre : null }); } catch (_) { /* nada */ }
    }

    function leerPresencia(ch) {
        let estado = {};
        try { estado = ch.presenceState ? ch.presenceState() : {}; } catch (_) { estado = {}; }
        const otros = [];
        Object.keys(estado).forEach(k => {
            if (rt.yo && k === rt.yo.id) return;
            const ult = (estado[k] || [])[estado[k].length - 1];
            if (ult) otros.push({ id: k, nombre: ult.nombre || 'Alguien', sel: ult.sel || null, area: ult.area || null });
        });
        return otros;
    }

    function pintarPresencia() {
        const box = $('og-presencia');
        if (box) {
            const o = rt.otros;
            box.hidden = !o.length;
            box.innerHTML = o.length
                ? '<i class="fas fa-user-group" aria-hidden="true"></i>' + o.slice(0, 3).map(x => '<span class="og-pres-av" title="' + esc(x.nombre + (x.area ? ' · en ' + x.area : '')) + '">' + esc(iniciales(x.nombre)) + '</span>').join('')
                    + (o.length > 3 ? '<span class="og-pres-mas">+' + (o.length - 3) + '</span>' : '')
                : '';
            box.title = o.length ? 'También lo tienen abierto: ' + o.map(x => x.nombre + (x.area ? ' (en ' + x.area + ')' : '')).join(', ') : '';
        }
        pintarAvisoMismaArea();
    }

    /** Si otra persona tiene abierta la misma área, se avisa en el panel. */
    function pintarAvisoMismaArea() {
        const panel = $('og-panel');
        if (!panel) return;
        const viejo = panel.querySelector('.og-p-junto');
        if (viejo) viejo.remove();
        if (!st.sel || panel.hidden) return;
        const ahi = rt.otros.filter(x => x.sel === st.sel);
        if (!ahi.length) return;
        const cab = panel.querySelector('.og-p-cab');
        if (cab) cab.insertAdjacentHTML('afterend', '<div class="og-p-junto"><i class="fas fa-user-pen" aria-hidden="true"></i><span><b>'
            + esc(ahi.map(x => x.nombre).join(', ')) + '</b> también ' + (ahi.length === 1 ? 'tiene' : 'tienen') + ' abierta esta área. Lo que cambie se verá aquí al momento.</span></div>');
    }

    /** Llegó un cambio de la base: se junta lo que llegue en medio segundo y se aplica. */
    function remoto(tipo, payload) {
        // Viendo otro día o ensayando, lo de verdad se vuelve a leer al salir.
        if (tiempo && tiempo.remoto()) return;
        if (!rt.pend) rt.pend = pendVacio();
        if (tipo === 'areas') rt.pend.areas = true;
        else if (tipo === 'titulares') rt.pend.titulares = true;
        else if (tipo === 'fila') {
            const ev = payload && payload.eventType;
            const fila = payload && payload.new;
            const num = fila && limpiar(st.ctx.get(fila, 'num'));
            if (ev === 'UPDATE' && num) rt.pend.filas.set(num, fila);
            else rt.pend.todo = true;            // alta o baja de una persona: se vuelve a leer todo
        }
        clearTimeout(rt.timer);
        rt.timer = setTimeout(aplicarRemoto, 500);
    }

    async function aplicarRemoto() {
        const p = rt.pend || pendVacio();
        rt.pend = pendVacio();
        // Primero termina lo que uno mismo está guardando: si no, se vería un instante lo de antes.
        try { await st.cola; } catch (_) { /* nada */ }
        if (!st.modelo || !$('og-lienzo')) return;
        const antes = JSON.stringify([st.areasFilas.map(f => [f.clave, f.accion, f.ruta, f.unir]), [...st.titulares]]);
        if (p.todo) {
            try { st.filas = (await st.ctx.cargar(true)) || st.filas; } catch (_) { /* se queda lo que había */ }
        }
        const tareas = [];
        if (p.areas) tareas.push(cargarAreas());
        if (p.titulares) tareas.push(cargarTitulares());
        await Promise.all(tareas);
        let cambioFilas = p.todo;
        p.filas.forEach((fila, num) => {
            const i = st.filas.findIndex(r => limpiar(st.ctx.get(r, 'num')) === num);
            if (i < 0) { st.filas.push(fila); cambioFilas = true; return; }
            if (JSON.stringify(st.filas[i]) !== JSON.stringify(Object.assign({}, st.filas[i], fila))) { st.filas[i] = Object.assign({}, st.filas[i], fila); cambioFilas = true; }
        });
        const despues = JSON.stringify([st.areasFilas.map(f => [f.clave, f.accion, f.ruta, f.unir]), [...st.titulares]]);
        if (!cambioFilas && antes === despues) return;      // era el eco de un cambio propio
        if (p.areas) ponerColores(coloresVigentes());
        reconstruir();
        if (st.sel) seleccionar(st.sel, false);
        aviso('Se actualizó con un cambio de otra persona.');
    }

    /* ── Antes de guardar: ¿sigue como lo vi? ─────────────────────────────── */
    const CAMPOS_UBICACION = ['comisionado', 'direccion', 'subdireccion', 'gerencia', 'coordinacion',
        'direccion_comisionado', 'subdireccion_comisionado', 'gerencia_comisionado', 'coordinacion_comisionado', 'pertenece_direccion', 'estatus'];

    /**
     * Lee de la base la ficha de la persona. Si alguien la cambió mientras tanto, se
     * actualiza en pantalla y se pregunta si de todos modos se aplica el cambio.
     * true = seguir.
     */
    async function personaVigente(p) {
        if (!p || !p.num) return true;
        let fresca = null;
        try {
            const c = await st.ctx.cliente();
            const colNum = st.ctx.columna('num');
            if (!c || !colNum) return true;
            // «No. Empleado» lleva punto y espacio: sin comillas la base lo toma por otra tabla y
            // responde 400, y la revisión se daba por buena sin haber leído nada.
            const col = /[\s.]/.test(colNum) ? '"' + colNum + '"' : colNum;
            const { data, error } = await c.from(TABLA_PERSONAS).select('*').eq(col, p.num).limit(1);
            if (error || !data || !data[0]) return true;      // sin poder revisar, no se detiene a nadie
            fresca = data[0];
        } catch (_) { return true; }
        const i = st.filas.findIndex(r => limpiar(st.ctx.get(r, 'num')) === p.num);
        if (i < 0) return true;
        const local = st.filas[i];
        const distinto = CAMPOS_UBICACION.some(k => {
            const col = st.ctx.columna(k);
            return col && String(local[col] == null ? '' : local[col]).trim() !== String(fresca[col] == null ? '' : fresca[col]).trim();
        });
        if (!distinto) return true;
        st.filas[i] = Object.assign({}, local, fresca);
        const sel = st.sel;
        reconstruir();
        if (sel) seleccionar(sel, false);
        const ahora = personaPorNum(p.num);
        const r = await dialogo('<h6>Alguien más acaba de cambiar a esta persona</h6><p><b>' + esc(p.nombre) + '</b></p>'
            + '<p class="og-dlg-de">Mientras lo veías, la movieron. Ahora está en: <b>' + esc(ahora ? dondeEsta(ahora) : 'otra área') + '</b>.</p>'
            + '<p class="og-dlg-de">¿Aplicar tu cambio de todos modos?</p>',
            [{ txt: 'No, dejarlo así', valor: null }, { txt: 'Sí, aplicar el mío', clase: 'og-b-pri', valor: 'si' }]);
        return r === 'si';
    }

    /** ¿Las reglas de área que se van a tocar siguen como las cargué? Si no, se recargan. */
    async function reglasVigentes(ops) {
        const claves = [...new Set(ops.map(o => o.fila.clave))];
        if (!claves.length) return true;
        let data;
        try {
            const c = await st.ctx.cliente();
            const r = await c.from(TABLA_AREAS).select('clave,accion,actualizado_en').in('clave', claves);
            if (r.error || !Array.isArray(r.data)) return true;
            data = r.data;
        } catch (_) { return true; }
        const enBase = new Map(data.map(f => [f.clave + '##' + f.accion, String(f.actualizado_en || '')]));
        const mias = new Map(st.areasFilas.map(f => [f.clave + '##' + f.accion, String(f.actualizado_en || '')]));
        const choca = ops.some(o => {
            const k = o.fila.clave + '##' + o.fila.accion;
            const b = enBase.has(k) ? enBase.get(k) : null;
            const m = mias.has(k) ? mias.get(k) : null;
            if (b === null && m === null) return false;                 // no existe en ningún lado
            if (b === null || m === null) return true;                  // alguien la creó o la borró
            return Boolean(b && m && b !== m);                          // alguien la cambió
        });
        if (!choca) return true;
        await cargarAreas();
        reconstruir();
        aviso('Otra persona acaba de cambiar esta misma área. Ya ves lo último: revísalo y vuelve a intentarlo.', true);
        return false;
    }

    /** ¿El titular del área sigue siendo el que vi? */
    async function titularVigente(clave) {
        let actual = null;
        try {
            const c = await st.ctx.cliente();
            const r = await c.from(TABLA_TITULARES).select('area,num_empleado').eq('area', clave).limit(1);
            if (r.error || !Array.isArray(r.data)) return true;
            actual = r.data[0] ? String(r.data[0].num_empleado || '').trim() : null;
        } catch (_) { return true; }
        const mio = st.titulares.has(clave) ? st.titulares.get(clave) : null;
        if (actual === mio) return true;
        await cargarTitulares();
        reconstruir();
        aviso('Otra persona acaba de cambiar el titular de esta área. Ya ves lo último: vuelve a intentarlo.', true);
        return false;
    }

    /* ---------- Acomodar áreas: depender, unir, agregar y quitar ---------- */

    const SIN_TABLA_AREAS = 'Para acomodar áreas, corre db/colab_organigrama.sql en Supabase.';

    function llaveFila(f) { return f.clave + '##' + f.accion; }

    function nombreCorto(n) {
        const t = abreviar(n.nombre);
        return t.length > 34 ? t.slice(0, 33).trim() + '…' : t;
    }

    async function guardarArea(op) {
        const sb = await st.ctx.cliente();
        if (!sb) throw new Error('Sin conexión con la base.');
        const f = op.fila;
        const r = op.borrar
            ? await sb.from(TABLA_AREAS).delete().eq('clave', f.clave).eq('accion', f.accion).select('clave')
            : await sb.from(TABLA_AREAS).upsert({ clave: f.clave, accion: f.accion, ruta: f.ruta || null, origen: f.origen || null, unir: Boolean(f.unir) }, { onConflict: 'clave,accion' }).select('clave,actualizado_en');
        if (r.error) throw r.error;
        if (!r.data || !r.data.length) throw new Error('La base no guardó el cambio: revisa tu permiso de edición en Colaboradores.');
        if (!op.borrar && r.data[0].actualizado_en) f.actualizado_en = r.data[0].actualizado_en;
    }

    /**
     * Cambia las reglas de áreas: se ve al instante y se guarda detrás; si falla,
     * se vuelve a leer lo que de verdad quedó en la base. ops: [{ fila, borrar }].
     * irA: el área que queda seleccionada. Al terminar ofrece «Deshacer».
     */
    async function cambiarAreas(ops, listo, irA, sinDeshacer) {
        if (!(await reglasVigentes(ops))) return st.cola;
        return cambiarAreasYa(ops, listo, irA, sinDeshacer);
    }
    function cambiarAreasYa(ops, listo, irA, sinDeshacer) {
        const antes = new Map(st.areasFilas.map(f => [llaveFila(f), f]));
        // Borrar lo que no existe no es un cambio (y la base lo tomaría por error).
        const hacer = ops.filter(op => !op.borrar || antes.has(llaveFila(op.fila)));
        if (!hacer.length) return st.cola;
        const inversa = hacer.map(op => {
            const prev = antes.get(llaveFila(op.fila));
            return prev ? { fila: prev } : { fila: op.fila, borrar: true };
        }).reverse();
        const selAntes = st.sel;
        const despues = new Map(antes);
        hacer.forEach(op => { if (op.borrar) despues.delete(llaveFila(op.fila)); else despues.set(llaveFila(op.fila), op.fila); });
        st.areasFilas = Array.from(despues.values());

        if (irA !== undefined) st.sel = irA;
        reconstruir();
        if (st.sel) seleccionar(st.sel, true);
        aviso('Guardando…', false, true);

        st.cola = st.cola.then(async () => {
            try {
                for (const op of hacer) await guardarArea(op);
                if (!st.modoEsp && typeof root.logHistory === 'function') { try { await root.logHistory('EDITAR', 'Colaboradores', 'organigrama', { summary: listo }); } catch (_) { /* el cambio ya quedó */ } }
                aviso(listo, false, false, sinDeshacer ? null : { txt: 'Deshacer', fn: () => cambiarAreas(inversa, 'Listo: quedó como estaba.', selAntes, true) });
            } catch (err) {
                await cargarAreas();
                if (!st.areasOk) { st.areasFilas = Array.from(antes.values()); st.areasOk = true; }
                st.sel = selAntes;
                reconstruir();
                aviso('No se guardó y quedó como estaba: ' + mensaje(err), true);
            }
        });
        return st.cola;
    }

    /** La regla que hace que «a» dependa de «b». La tarjeta de «a» no cambia. */
    function filaDepende(a, b, por) {
        const ruta = { padre: soloRuta(b.ruta) };
        if (por) ruta.por = por;
        return { clave: a.clave, accion: 'mover', ruta, origen: soloRuta(a.ruta), unir: false };
    }

    /** «a» pasa a depender de «b», con su gente y sus áreas. Ninguna tarjeta se quita. */
    async function subordinar(claveA, claveB) {
        if (!st.areasOk) { aviso(SIN_TABLA_AREAS, true); return; }
        const a = st.modelo.nodos.get(claveA);
        const b = st.modelo.nodos.get(claveB);
        if (!a || !b) return;
        const r = puedeDepender(a, b);
        if (!r.ok) { aviso(r.motivo, true); return; }
        // De vuelta a donde estaba capturada: basta con quitar la regla.
        const op = a.padreNatural === b && a.depende
            ? { fila: { clave: a.depende.clave, accion: 'mover' }, borrar: true }
            : { fila: filaDepende(a, b) };
        await cambiarAreas([op], 'Listo: ' + nombreCorto(a) + ' ahora depende de ' + nombreCorto(b) + '.', a.clave);
    }

    /** De dos parecidas, se acomoda la capturada fuera del catálogo (o la de menos gente) sobre la otra. */
    function acomodarParecida(a, b) {
        const peso = n => (n.libre || n.agregada ? 0 : 1e6) + n.total;
        const [va, queda] = peso(a) <= peso(b) ? [a, b] : [b, a];
        return preguntarArea(va.clave, queda.clave);
    }

    function marcarDistintas(claveA, claveB) {
        return cambiarAreas([{ fila: { clave: llaveDistintas(claveA, claveB), accion: 'distinta' } }], 'Listo: ya no se avisará que se parecen.', st.sel);
    }

    /** Diálogo con una lista de áreas. Devuelve { r, clave }. */
    async function pedirArea(html, botones, sirve, elegida) {
        const grupos = [];
        let actual = null;
        recorrer(st.modelo, (n, hondo) => {
            if (n.nivel === 'direccion' || n.nivel === 'subdireccion' || hondo === 0) { actual = { titulo: n.nombre, ops: [] }; grupos.push(actual); }
            if (!sirve(n)) return;
            actual.ops.push('<option value="' + esc(n.clave) + '"' + (elegida === n ? ' selected' : '') + '>'
                + esc((n.nivel === 'coordinacion' ? '↳ ' : '') + n.nombre) + '</option>');
        });
        const espera = dialogo(html + '<div class="og-dlg-campo"><label for="og-area-sel">Área</label><select id="og-area-sel" class="form-select">'
            + (elegida ? '' : '<option value="" selected>— Elige un área —</option>')
            + grupos.filter(g => g.ops.length).map(g => '<optgroup label="' + esc(g.titulo) + '">' + g.ops.join('') + '</optgroup>').join('')
            + '</select></div>', botones);
        const caja = $('og-dialogo');
        const sel = caja.querySelector('#og-area-sel');
        let clave = sel.value;
        const leer = () => { clave = sel.value; };
        caja.addEventListener('click', leer, true);   // antes de que el diálogo se cierre y se borre
        if (root.ComboBonito) root.ComboBonito.mejorar(sel);
        const r = await espera;
        caja.removeEventListener('click', leer, true);
        return { r, clave };
    }

    async function elegirDeQuienDepende(claveA) {
        const a = st.modelo.nodos.get(claveA);
        if (!a) return;
        const { r, clave } = await pedirArea('<h6>¿Con qué área?</h6><p><b>' + esc(a.nombre) + '</b></p><p class="og-dlg-de">Hoy: ' + esc(rutaTexto(a)) + '</p>',
            [{ txt: 'Cancelar', valor: null }, { txt: 'Siguiente', clase: 'og-b-pri', valor: 'ok' }],
            n => Boolean(puedeUnir(a, n).ok), null);
        if (r === 'ok' && clave) await preguntarArea(claveA, clave);
    }

    /** Lo que tiene «n» pasa a «d» y su tarjeta se guarda en «Borradas». Las áreas a su cargo conservan la suya. */
    function pasarTodo(n, d, listo, irA) {
        const ops = n.hijos.filter(h => h !== d).map(h => ({ fila: filaDepende(h, d, n.clave) }));
        ops.push({ fila: { clave: n.clave, accion: 'mover', ruta: Object.assign(soloRuta(d.ruta), { solo: true }), origen: soloRuta(n.ruta), unir: true } });
        ops.push({ fila: { clave: n.clave, accion: 'ocultar', ruta: soloRuta(n.ruta) } });
        return cambiarAreas(ops, listo, irA);
    }

    /** «a» sobre «b»: se pregunta si depende de ella o si se unen, y se aplica. */
    async function preguntarArea(claveA, claveB) {
        if (!st.areasOk) { aviso(SIN_TABLA_AREAS, true); return; }
        const a = st.modelo.nodos.get(claveA);
        const b = st.modelo.nodos.get(claveB);
        if (!a || !b || a === b) return;
        const dep = puedeDepender(a, b);
        const uni = puedeUnir(a, b);
        if (!dep.ok && !uni.ok) { aviso(dep.motivo, true); return; }
        const A = '«' + esc(abreviar(a.nombre)) + '»';
        const B = '«' + esc(abreviar(b.nombre)) + '»';
        const lleva = cuantosTexto(a);
        const r = await dialogo('<h6>' + A + ' y ' + B + '</h6>'
            + (dep.ok
                ? '<button type="button" class="og-opc" data-i="1"><i class="fas fa-sitemap" aria-hidden="true"></i><span><b>Que dependa</b><small>' + A + ' queda a cargo de ' + B
                    + '. Se conservan las dos tarjetas.</small></span></button>'
                : '<p class="og-dlg-de">' + esc(dep.motivo) + '</p>')
            + (uni.ok
                ? '<button type="button" class="og-opc" data-i="2"><i class="fas fa-object-group" aria-hidden="true"></i><span><b>Unir</b><small>Son la misma: '
                    + (lleva ? 'lo de ' + A + ' (' + esc(lleva) + ') pasa a ' + B + ' y queda' : 'queda') + ' sólo la tarjeta ' + B + '. La otra se puede regresar desde «Borradas».</small></span></button>'
                : ''),
            [{ txt: 'Cancelar', valor: null }, { arriba: true, valor: 'dep' }, { arriba: true, valor: 'unir' }]);
        if (r === 'dep') await subordinar(claveA, claveB);
        else if (r === 'unir') await pasarTodo(a, b, 'Listo: ' + nombreCorto(a) + ' se unió con ' + nombreCorto(b) + '.', b.clave);
    }

    /**
     * Borrar una tarjeta: sólo esa. Si tiene gente o áreas a su cargo, primero
     * se dice a qué área pasan; las áreas a su cargo conservan su tarjeta.
     */
    async function borrarTarjeta(clave) {
        if (!st.areasOk) { aviso(SIN_TABLA_AREAS, true); return; }
        const n = st.modelo.nodos.get(clave);
        if (!n || esRaiz(n)) return;
        const nombre = '«' + esc(abreviar(n.nombre)) + '»';
        const esconder = { fila: { clave: n.clave, accion: 'ocultar', ruta: soloRuta(n.ruta) } };
        const tiene = cuantosTexto(n);
        if (!tiene) {
            const r = await dialogo('<h6>¿Borrar la tarjeta ' + nombre + '?</h6><p class="og-dlg-de">No tiene personas, vacantes ni áreas a su cargo. Se puede regresar desde «Borradas».</p>',
                [{ txt: 'Cancelar', valor: null }, { txt: 'Borrar tarjeta', clase: 'og-b-peligro', valor: 'ok' }]);
            if (r === 'ok') await cambiarAreas([esconder], 'Listo: se borró la tarjeta ' + nombreCorto(n) + '.', n.padre ? n.padre.clave : null);
            return;
        }
        const sirve = x => x !== n && !cuelgaDe(x, n);
        const parecida = n.parecidas.map(x => x.otro).find(sirve);
        const { r, clave: destino } = await pedirArea('<h6>¿Borrar la tarjeta ' + nombre + '?</h6><p>Tiene ' + esc(tiene) + '. ¿A qué área pasan?</p>'
            + '<p class="og-dlg-de">' + (n.hijos.length ? 'Las áreas a su cargo conservan su tarjeta. ' : '') + 'Se puede regresar desde «Borradas».</p>',
            [{ txt: 'Cancelar', valor: null }, { txt: 'Borrar tarjeta', clase: 'og-b-peligro', valor: 'ok' }], sirve, parecida || n.padre || null);
        if (r !== 'ok') return;
        const d = st.modelo.nodos.get(destino);
        if (!d) { aviso('Falta elegir a qué área pasan.', true); await borrarTarjeta(clave); return; }
        await pasarTodo(n, d, 'Listo: se borró la tarjeta ' + nombreCorto(n) + '; lo que tenía pasó a ' + nombreCorto(d) + '.', d.clave);
    }

    /** Una tarjeta borrada (o unida a otra) vuelve, con su gente y sus áreas. */
    function regresarTarjeta(clave) {
        const areas = st.modelo.areas;
        const ops = [{ fila: { clave, accion: 'ocultar' }, borrar: true }];
        const regla = areas.mover.get(clave);
        if (regla && regla.unir) ops.push({ fila: { clave, accion: 'mover' }, borrar: true });
        const b = st.modelo.borradas.find(x => x.clave === clave);
        areas.depende.forEach(d => {
            if (d.por !== clave) return;
            const natural = claveDe(arribaDe(d.origen)) === clave;
            ops.push(natural || !b || !b.ruta
                ? { fila: { clave: d.clave, accion: 'mover' }, borrar: true }
                : { fila: { clave: d.clave, accion: 'mover', ruta: { padre: soloRuta(b.ruta) }, origen: soloRuta(d.origen), unir: false } });
        });
        return cambiarAreas(ops, 'Listo: la tarjeta regresó al organigrama.', clave);
    }

    function dialogoBorradas() {
        const caja = $('og-dialogo');
        const lista = st.modelo.borradas;
        caja.innerHTML = '<div class="og-dlg" role="dialog" aria-modal="true"><h6>Tarjetas borradas (' + lista.length + ')</h6>'
            + '<p class="og-dlg-de">Al regresar una, vuelve a su lugar con las personas que tenía.</p>'
            + '<div class="og-dup-lista">' + lista.map(x => '<div class="og-dup-par og-borrada"><span class="og-dup-lado"><b>' + esc(abreviar(x.nombre)) + '</b><small>'
                + (x.destino ? 'Lo que tenía pasó a ' + esc(abreviar(x.destino.nombre)) : 'Estaba vacía') + '</small></span>'
                + '<div class="og-dup-bot"><button type="button" data-r="regresar" data-clave="' + esc(x.clave) + '">Regresar</button></div></div>').join('')
            + '</div><div class="og-dlg-bot"><button type="button" class="og-b-sec" data-cerrar>Cerrar</button></div></div>';
        caja.hidden = false;
        const cerrar = () => { caja.hidden = true; caja.innerHTML = ''; caja.onclick = null; caja.onkeydown = null; };
        caja.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } };
        caja.onclick = async e => {
            if (e.target === caja || e.target.closest('[data-cerrar]')) { cerrar(); return; }
            const b = e.target.closest('button[data-clave]');
            if (!b) return;
            cerrar();
            await regresarTarjeta(b.dataset.clave);
            if (st.modelo.borradas.length) dialogoBorradas();
        };
        caja.querySelector('[data-cerrar]').focus();
    }

    /** Un área que no está: se agrega a cargo de otra. */
    function dialogoNuevaArea(clave) {
        if (!st.areasOk) { aviso(SIN_TABLA_AREAS, true); return; }
        const padre = st.modelo.nodos.get(clave);
        if (!padre) return;
        const OTRO = '__otro__';
        // Los de siempre y los que ya se hayan escrito con «Otro».
        const tipos = TIPOS.slice();
        st.modelo.nodos.forEach(x => { if (x.tipo && !tipos.some(t => C.normalize(t) === C.normalize(x.tipo))) tipos.push(x.tipo); });
        const deInicio = { direccion: 'Subdirección', subdireccion: 'Gerencia' }[padre.nivel] || 'Coordinación';
        const caja = $('og-dialogo');
        caja.innerHTML = '<div class="og-dlg" role="dialog" aria-modal="true"><h6>Agregar área</h6>'
            + '<p class="og-dlg-de">A cargo de <b>' + esc(padre.nombre) + '</b></p>'
            + '<div class="og-dlg-campo"><label for="og-na-nivel">Tipo de área</label><select id="og-na-nivel" class="form-select">'
            + tipos.map(t => '<option value="' + esc(t) + '"' + (t === deInicio ? ' selected' : '') + '>' + esc(t) + '</option>').join('')
            + '<option value="' + OTRO + '">Otro (escribirlo)…</option></select></div>'
            + '<div class="og-dlg-campo" id="og-na-otro" hidden><label for="og-na-tipo">¿Qué tipo es?</label><input type="text" id="og-na-tipo" class="form-control" maxlength="40" autocomplete="off" placeholder="Por ejemplo: Oficina, Módulo, Turno…"></div>'
            + '<div class="og-dlg-campo"><label for="og-na-nombre">Nombre del área</label><input type="text" id="og-na-nombre" class="form-control" maxlength="140" autocomplete="off"></div>'
            + '<div class="og-na-aviso" id="og-na-aviso"></div>'
            + '<div class="og-dlg-bot"><button type="button" class="og-b-sec" data-r="no">Cancelar</button>'
            + '<button type="button" class="og-b-pri" data-r="ok">Agregar</button></div></div>';
        caja.hidden = false;
        const sel = caja.querySelector('#og-na-nivel');
        const input = caja.querySelector('#og-na-nombre');
        const av = caja.querySelector('#og-na-aviso');
        const cajaOtro = caja.querySelector('#og-na-otro');
        const otro = caja.querySelector('#og-na-tipo');
        const tipo = () => (sel.value === OTRO ? limpiar(otro.value) : sel.value);
        const prefijo = () => (tipo() ? tipo() + ' de ' : '');
        let puesto = prefijo();                 // lo que se escribió solo al elegir el tipo
        input.value = puesto;
        const cerrar = () => { caja.hidden = true; caja.innerHTML = ''; caja.onclick = null; caja.onkeydown = null; };
        // Completo si hay algo más que el tipo («Centro de» todavía no es un nombre).
        const completo = () => {
            const v = limpiar(input.value);
            return Boolean(v) && ![puesto.trim(), tipo()].some(x => x && C.normalize(x) === C.normalize(v));
        };
        // Al cambiar el tipo, cambia el principio del nombre y se respeta lo demás.
        const cambiarTipo = () => {
            cajaOtro.hidden = sel.value !== OTRO;
            const v = input.value;
            const nuevo = prefijo();
            if (!v.trim() || v.trim() === puesto.trim()) input.value = nuevo;
            else if (v.startsWith(puesto)) input.value = nuevo + v.slice(puesto.length);
            puesto = nuevo;
            revisar();
        };
        const revisar = () => {
            const ya = [];
            if (completo()) st.modelo.nodos.forEach(x => { if (parecido(x.nombre, input.value) >= UMBRAL_PARECIDO) ya.push(x); });
            av.innerHTML = ya.length
                ? '<div class="og-dlg-tip">Ya hay ' + (ya.length === 1 ? 'un área parecida' : 'áreas parecidas') + ':'
                    + ya.slice(0, 4).map(x => '<div class="og-na-fila"><span><b>' + esc(abreviar(x.nombre)) + '</b> · ' + esc(rutaCorta(x)) + '</span><button type="button" data-ver="' + esc(x.clave) + '">Ver</button></div>').join('')
                    + '</div>'
                : '';
        };
        const guardar = () => {
            if (!tipo()) { av.innerHTML = '<div class="og-dlg-tip">Escribe qué tipo de área es.</div>'; otro.focus(); return; }
            if (!completo()) { av.innerHTML = '<div class="og-dlg-tip">Escribe el nombre del área.</div>'; input.focus(); return; }
            const columna = columnaDeTipo(tipo());
            const ruta = hasta(padre.ruta, NIVELES.indexOf(columna) - 1);
            ruta[columna] = limpiar(input.value);
            const elTipo = tipo();
            const k = claveDe(ruta);
            cerrar();
            if (st.modelo.nodos.has(k)) { seleccionar(k, true); aviso('Esa área ya estaba: aquí la tienes.'); return; }
            if (st.modelo.borradas.some(x => x.clave === k)) { regresarTarjeta(k); return; }
            const ops = [{ fila: { clave: k, accion: 'agregar', ruta: Object.assign(soloRuta(ruta), { tipo: elTipo }) } }];
            // Si por sus columnas no cuelga sola de aquí (una gerencia bajo otra…), se le dice.
            if (claveDe(arribaDe(ruta)) !== padre.clave) ops.push({ fila: filaDepende({ clave: k, ruta }, padre) });
            cambiarAreas(ops, 'Listo: se agregó ' + ruta[nivelDe(ruta)] + '.', k);
        };
        sel.addEventListener('change', () => { cambiarTipo(); if (sel.value === OTRO) otro.focus(); });
        otro.addEventListener('input', cambiarTipo);
        let t = null;
        input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(revisar, 150); });
        caja.onkeydown = e => {
            if (e.key === 'Escape') { e.stopPropagation(); cerrar(); }
            else if (e.key === 'Enter' && (e.target === input || e.target === otro)) { e.preventDefault(); guardar(); }
        };
        caja.onclick = e => {
            if (e.target === caja) { cerrar(); return; }
            const ver = e.target.closest('button[data-ver]');
            if (ver) { const k = ver.dataset.ver; cerrar(); seleccionar(k, true); return; }
            const b = e.target.closest('button[data-r]');
            if (!b) return;
            if (b.dataset.r === 'ok') guardar(); else cerrar();
        };
        if (root.ComboBonito) root.ComboBonito.mejorar(sel);
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
    }

    /**
     * Editar la tarjeta: el nombre del área (en todo el organigrama), el texto del cargo en
     * su franja de color («Encargado de la Gerencia…») y si se oculta su línea. La ficha de
     * cada persona no cambia: ahí sigue lo capturado.
     */
    function dialogoEditarTarjeta(clave) {
        if (!st.areasOk) { aviso(SIN_TABLA_AREAS, true); return; }
        const n = st.modelo.nodos.get(clave);
        if (!n) return;
        const original = n.nombreCapturado || n.nombre;
        const t = n.titular;
        const defecto = (t && t.encargado ? 'Enc. ' : '') + abreviar(n.nombre);
        const caja = $('og-dialogo');
        caja.innerHTML = '<div class="og-dlg" role="dialog" aria-modal="true"><h6>Editar tarjeta</h6>'
            + '<div class="og-dlg-campo"><label for="og-et-nombre">Nombre del área</label><input type="text" id="og-et-nombre" class="form-control" maxlength="140" value="' + esc(n.nombre) + '">'
            + '<div class="og-dlg-ayuda">Así se llama en todo el organigrama.' + (n.nombreCapturado ? ' Capturado: «' + esc(original) + '».' : '') + ' La ficha de cada persona no cambia.</div></div>'
            + '<div class="og-dlg-campo"><label for="og-et-cargo">Cargo en la tarjeta <span style="font-weight:400;color:#94a3b8">(la franja de color)</span></label>'
            + '<input type="text" id="og-et-cargo" class="form-control" maxlength="160" value="' + esc(n.cargoTexto || '') + '" placeholder="' + esc(defecto) + '">'
            + '<div class="og-dlg-ayuda">Por ejemplo «Encargado de la Gerencia de Operaciones Edificio Terminal». Vacío: «' + esc(defecto) + '».</div></div>'
            + (esRaiz(n) ? '' : '<label class="og-dlg-chk"><input type="checkbox" id="og-et-linea"' + (n.sinLinea ? ' checked' : '') + '> Ocultar la línea que la une con su área de arriba</label>')
            + '<div class="og-dlg-bot"><button type="button" class="og-b-sec" data-r="no">Cancelar</button>'
            + '<button type="button" class="og-b-pri" data-r="ok">Guardar</button></div></div>';
        caja.hidden = false;
        const cerrar = () => { caja.hidden = true; caja.innerHTML = ''; caja.onclick = null; caja.onkeydown = null; };
        const guardar = () => {
            const nombre = limpiar($('og-et-nombre').value);
            const cargo = limpiar($('og-et-cargo').value);
            const sinLinea = Boolean($('og-et-linea') && $('og-et-linea').checked);
            const ruta = {};
            if (nombre && nombre !== original) ruta.nombre = nombre;
            if (cargo && cargo !== defecto) ruta.cargo = cargo;
            if (sinLinea) ruta.sin_linea = true;
            cerrar();
            const habia = Boolean(n.nombreCapturado || n.cargoTexto || n.sinLinea);
            if (!Object.keys(ruta).length && !habia) return;
            cambiarAreas([Object.keys(ruta).length ? { fila: { clave: n.clave, accion: 'ajuste', ruta } } : { fila: { clave: n.clave, accion: 'ajuste' }, borrar: true }],
                'Listo: tarjeta actualizada.', n.clave);
        };
        caja.onkeydown = e => {
            if (e.key === 'Escape') { e.stopPropagation(); cerrar(); }
            else if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type === 'text') { e.preventDefault(); guardar(); }
        };
        caja.onclick = e => {
            if (e.target === caja) { cerrar(); return; }
            const b = e.target.closest('button[data-r]');
            if (!b) return;
            if (b.dataset.r === 'ok') guardar(); else cerrar();
        };
        const i = $('og-et-nombre');
        i.focus();
        i.select();
    }

    /** Todas las parejas que parecen la misma área, de la más parecida a la menos. */
    function dialogoParecidas() {
        const caja = $('og-dialogo');
        const pares = st.modelo.parecidas;
        const lado = (n, cual) => '<div class="og-borrada"><span class="og-dup-lado"><b>' + esc(abreviar(n.nombre)) + '</b><small>' + esc(rutaCorta(n)) + ' · ' + esc(cuantosTexto(n) || 'sin personas') + '</small></span>'
            + '<div class="og-dup-bot"><button type="button" data-r="ver" data-cual="' + cual + '">Ver</button><button type="button" data-r="borrar" data-cual="' + cual + '">Borrar tarjeta</button></div></div>';
        caja.innerHTML = '<div class="og-dlg" role="dialog" aria-modal="true"><h6>Áreas que parecen la misma (' + pares.length + ')</h6>'
            + '<p class="og-dlg-de">Si son la misma, únelas. Si son distintas, márcalo y ya no salen aquí.</p>'
            + '<div class="og-dup-lista">' + pares.slice(0, 60).map((p, i) => '<div class="og-dup-par" data-i="' + i + '">' + lado(p.a, 'a')
                + '<div class="og-dup-eq">se parece a</div>' + lado(p.b, 'b')
                + '<div class="og-dup-bot"><button type="button" data-r="distinta">Son distintas</button><button type="button" data-r="acomodar">Unir o que dependa…</button></div></div>').join('')
            + '</div><div class="og-dlg-bot"><button type="button" class="og-b-sec" data-cerrar>Cerrar</button></div></div>';
        caja.hidden = false;
        const cerrar = () => { caja.hidden = true; caja.innerHTML = ''; caja.onclick = null; caja.onkeydown = null; };
        caja.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } };
        caja.onclick = e => {
            if (e.target === caja || e.target.closest('[data-cerrar]')) { cerrar(); return; }
            const b = e.target.closest('button[data-r]');
            if (!b) return;
            const par = pares[Number(b.closest('.og-dup-par').dataset.i)];
            cerrar();
            if (b.dataset.r === 'ver') seleccionar(par[b.dataset.cual].clave, true);
            else if (b.dataset.r === 'acomodar') acomodarParecida(par.a, par.b);
            else if (b.dataset.r === 'borrar') borrarTarjeta(par[b.dataset.cual].clave);
            else {
                Promise.resolve(marcarDistintas(par.a.clave, par.b.clave)).then(() => { if (st.modelo.parecidas.length) dialogoParecidas(); });
            }
        };
        caja.querySelector('[data-cerrar]').focus();
    }

    /* ---------- Foto en grande al pasar el mouse ---------- */

    function mostrarFoto(img) {
        const v = $('og-vista-foto');
        if (!v || !img.isConnected || !st.modelo) return;
        const t = img.closest('.og-t');
        const c = img.closest('[data-num]');
        let p = null;
        if (t) { const n = st.modelo.nodos.get(t.dataset.clave); p = n && n.titular && n.titular.persona; }
        else if (c) p = personaPorNum(c.dataset.num);
        v.innerHTML = '<img alt="" src="' + esc(img.dataset.grande || img.currentSrc || img.src) + '">'
            + (p ? '<b>' + esc(p.nombre) + '</b>' + (p.puesto ? '<small>' + esc(p.puesto) + '</small>' : '') : '');
        const r = img.getBoundingClientRect();
        const ancho = root.innerWidth || 1024;
        const alto = root.innerHeight || 768;
        const W = v.offsetWidth || 232;
        const H = v.offsetHeight || 290;
        let x = r.right + 14;
        if (x + W > ancho - 8) x = r.left - 14 - W;
        v.style.left = Math.max(8, Math.round(x)) + 'px';
        v.style.top = Math.round(Math.max(8, Math.min(alto - H - 8, r.top + r.height / 2 - H / 2))) + 'px';
        v.classList.add('on');
    }

    function esconderFoto() {
        const v = $('og-vista-foto');
        if (v) v.classList.remove('on');
    }

    /* ---------- Buscar y agregar ---------- */

    /** Gente que se puede llevar a un área: la que está en otra y la que no aparece. */
    function candidatos(q, excluir) {
        const n = C.normalize(q);
        const m = st.modelo;
        if (!m || n.length < 2) return [];
        return m.personas.concat(m.ocultos)
            .filter(p => p.clave !== excluir && C.normalize(p.nombre + ' ' + p.num + ' ' + p.puesto).includes(n))
            .slice(0, 12);
    }

    function filaCandidato(p) {
        const n = nodoDePersona(p);
        const donde = p.oculto ? 'No aparece: ' + p.motivo : n ? 'Hoy en ' + abreviar(n.nombre) : 'Sin área';
        return '<button type="button" data-num="' + esc(p.num) + '"><span class="og-chip-foto">' + avatar(p, opciones(), true) + '</span>'
            + '<span class="og-chip-txt"><b>' + esc(p.nombre) + '</b><small>' + esc(p.puesto || 'Sin puesto capturado') + '</small>'
            + '<span class="og-agr-donde' + (p.oculto || !n ? ' no' : '') + '">' + esc(donde) + '</span></span></button>';
    }

    function pintarCandidatos(caja, lista, vacio) {
        caja.innerHTML = lista.length ? lista.map(filaCandidato).join('') : '<p class="og-vacio" style="padding:.5rem .6rem">' + esc(vacio) + '</p>';
        caja.hidden = false;
    }

    /** «Agregar persona» de la barra: buscarla y luego tocar su área. */
    function dialogoAgregar() {
        const caja = $('og-dialogo');
        const m = st.modelo;
        const sugeridos = m.sinArea.concat(m.ocultos);
        caja.innerHTML = '<div class="og-dlg" role="dialog" aria-modal="true"><h6>Agregar persona al organigrama</h6>'
            + '<p class="og-dlg-de">Búscala por nombre o número de empleado y después toca el área donde trabaja.</p>'
            + '<div class="og-agregar"><i class="fas fa-search" aria-hidden="true"></i><input type="search" id="og-agr-global" placeholder="Nombre o número de empleado…" autocomplete="off"></div>'
            + '<div class="og-agr-res og-agr-dlg" id="og-agr-global-res"></div>'
            + '<div class="og-dlg-bot"><button type="button" class="og-b-sec" data-cerrar>Cancelar</button></div></div>';
        caja.hidden = false;
        const input = caja.querySelector('#og-agr-global');
        const res = caja.querySelector('#og-agr-global-res');
        const sugerir = () => {
            res.innerHTML = sugeridos.length
                ? '<div class="og-agr-tit">No aparecen en el organigrama (' + sugeridos.length + ')</div>' + sugeridos.slice(0, 40).map(filaCandidato).join('')
                : '<p class="og-vacio" style="padding:.5rem .6rem">Todos aparecen ya. Escribe un nombre para cambiar a alguien de área.</p>';
        };
        sugerir();
        const cerrar = () => { caja.hidden = true; caja.innerHTML = ''; caja.onclick = null; caja.onkeydown = null; };
        input.addEventListener('input', () => {
            if (C.normalize(input.value).length < 2) return sugerir();
            pintarCandidatos(res, candidatos(input.value, null), 'Nadie con ese nombre en el directorio.');
        });
        caja.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } };
        caja.onclick = e => {
            if (e.target === caja || e.target.closest('[data-cerrar]')) return cerrar();
            const b = e.target.closest('button[data-num]');
            if (!b) return;
            const p = personaPorNum(b.dataset.num);
            cerrar();
            empezarColocar(p);
        };
        input.focus();
    }

    function buscar(q) {
        const res = $('og-res');
        const n = C.normalize(q);
        if (!res) return;
        if (n.length < 2 || !st.modelo) { res.hidden = true; res.innerHTML = ''; return; }
        const items = [];
        st.modelo.nodos.forEach(x => { if (C.normalize(x.nombre).includes(n)) items.push({ clave: x.clave, t: x.nombre, s: tipoDe(x) }); });
        st.modelo.personas.forEach(p => {
            const nodo = nodoDePersona(p);
            const area = nodo ? abreviar(nodo.nombre) : 'Sin área';
            if (st.modo === 'cargos') {
                if (C.normalize(p.puesto).includes(n)) items.push({ clave: p.clave, t: p.puesto, s: area });
            } else if (C.normalize(p.nombre + ' ' + p.puesto + ' ' + p.num).includes(n)) {
                items.push({ clave: p.clave, per: p.num, t: p.nombre, s: (p.puesto ? p.puesto + ' · ' : '') + area });
            }
        });
        if (st.modo !== 'cargos') {
            st.modelo.ocultos.forEach(p => {
                if (C.normalize(p.nombre + ' ' + p.num).includes(n)) items.push({ num: p.num, t: p.nombre, s: 'No aparece (' + p.motivo + ')' + (st.ctx.puedeEditar ? ' · tócala para agregarla' : '') });
            });
        }
        const vistos = new Set();
        const unicos = items.filter(i => { const k = (i.clave || i.num) + '·' + i.t; if (vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 14);
        res.innerHTML = unicos.length
            ? unicos.map(i => '<button type="button" ' + (i.num ? 'data-num="' + esc(i.num) + '"' : 'data-clave="' + esc(i.clave) + '"' + (i.per ? ' data-per="' + esc(i.per) + '"' : '')) + '>' + esc(i.t) + '<small>' + esc(i.s) + '</small></button>').join('')
            : '<div class="og-vacio" style="padding:.5rem .6rem">Sin resultados.</div>';
        res.hidden = false;
    }

    /* ---------- Eventos ---------- */

    function conectar(el) {
        const lienzo = el.querySelector('#og-lienzo');
        // Si el lienzo cambia de tamaño (tipografía que termina de cargar, fotos),
        // la caja escalada se ajusta sola.
        const panel = el.querySelector('#og-panel');
        const scroll = el.querySelector('#og-scroll');
        if (typeof root.ResizeObserver === 'function') {
            const ro = new root.ResizeObserver(() => { ajustarLineasLaterales(); medirLienzo(); limitar(); aplicarVista(); });
            ro.observe(lienzo);
            ro.observe(scroll);
        }

        vigilarFotos(el);
        // Foto que no carga → iniciales (cuando va directa, sin miniatura).
        el.addEventListener('error', e => {
            const img = e.target;
            if (!img || img.tagName !== 'IMG') return;
            // Unos cuantos sólo tienen su foto en png o jpeg: se prueba y se recuerda.
            const otra = { jpg: 'png', png: 'jpeg' }[img.dataset.ext];
            if (img.dataset.num && otra) {
                img.dataset.ext = otra;
                img.setAttribute('src', img.getAttribute('src').replace(/\.(?:jpg|png)(\?.*)?$/, '.' + otra));
                return;
            }
            if (img.dataset.num) recordarFoto(img.dataset.num, '');
            const span = root.document.createElement('span');
            span.className = 'og-ini';
            span.textContent = img.dataset.ini || '?';
            img.replaceWith(span);
        }, true);
        el.addEventListener('load', e => {
            const img = e.target;
            if (img && img.tagName === 'IMG' && img.dataset.num && img.dataset.ext && img.dataset.ext !== 'jpg') recordarFoto(img.dataset.num, img.dataset.ext);
        }, true);

        /* Moverse: arrastrar el fondo (o una tarjeta) con el mouse o el dedo;
           la rueda acerca y aleja donde está el cursor; con dos dedos, pellizcar. */
        const dedos = new Map();
        let pan = null;
        let pellizco = null;
        let recienPaneo = false;
        const distancia = () => { const [a, b] = [...dedos.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
        const medio = () => { const [a, b] = [...dedos.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
        /* Arrastrar un área sobre otra (editores): con mouse, tomando la tarjeta;
           con el dedo, dejándola presionada (un deslizamiento normal recorre).
           Soltar en el fondo no hace nada. */
        let arr = null;
        // Soltar sobre el equipo desplegado es soltar sobre su tarjeta.
        const areaBajo = x => {
            if (!x || !x.closest) return null;
            const eq = x.closest('#og-lienzo .og-eq');
            return eq ? tarjetaDe(eq.dataset.clave) : x.closest('#og-lienzo .og-t');
        };
        const arrastrable = t => {
            if (!t || !st.ctx || !st.ctx.puedeEditar || !st.areasOk || st.colocando || st.colocandoArea || !st.modelo) return false;
            const n = st.modelo.nodos.get(t.dataset.clave);
            return Boolean(n) && !esRaiz(n);
        };
        const marcar = () => {
            const bajo = root.document.elementFromPoint ? root.document.elementFromPoint(arr.cx, arr.cy) : null;
            const t = areaBajo(bajo);
            const destino = t && t.dataset.clave !== arr.clave ? t : null;
            if (destino === arr.sobre) return;
            if (arr.sobre) arr.sobre.classList.remove('og-sobre');
            arr.sobre = destino;
            arr.vale = false;
            let nota = NOTA_ARRASTRE;
            if (destino) {
                const a = st.modelo.nodos.get(arr.clave);
                const b = st.modelo.nodos.get(destino.dataset.clave);
                const dep = puedeUnir(a, b);
                arr.vale = Boolean(dep.ok);
                if (arr.vale) destino.classList.add('og-sobre');
                nota = arr.vale ? 'Depender de ' + abreviar(b.nombre) + ' o unirse' : dep.motivo;
            }
            arr.fantasma.classList.toggle('og-no', Boolean(destino) && !arr.vale);
            arr.fantasma.querySelector('small').textContent = nota;
        };
        const seguir = () => {
            arr.fantasma.style.left = arr.cx + 'px';
            arr.fantasma.style.top = arr.cy + 'px';
            marcar();
        };
        /* Cerca de la orilla, el organigrama se recorre solo, pero sólo hacia donde
           queda algo por ver y después de haber salido una vez de la orilla: las
           áreas sueltas están arriba, y al tomarlas no debe irse todo. */
        const orilla = (ahora) => {
            if (!arr || !arr.activo) return;
            const b = scroll.getBoundingClientRect();
            const M = 48;
            const paso = 0.7 * Math.min(40, Math.max(0, ahora - (arr.antes || ahora)));   // 700 px por segundo
            arr.antes = ahora;
            const izq = arr.cx < b.left + M;
            const der = arr.cx > b.right - M;
            const arriba = arr.cy < b.top + M;
            const abajo = arr.cy > b.bottom - M;
            if (!izq && !der && !arriba && !abajo) arr.salio = true;
            else if (arr.salio && paso) {
                const l = lienzo.getBoundingClientRect();
                const dx = izq && l.left < b.left ? paso : der && l.right > b.right ? -paso : 0;
                const dy = arriba && l.top < b.top ? paso : abajo && l.bottom > b.bottom ? -paso : 0;
                if (dx || dy) { st.tx += dx; st.ty += dy; limitar(); aplicarVista(); marcar(); }
            }
            arr.raf = root.requestAnimationFrame(orilla);
        };
        const levantar = () => {
            const n = st.modelo.nodos.get(arr.clave);
            if (!n) { arr = null; return; }
            arr.activo = true;
            quitarVista();
            try { scroll.setPointerCapture(arr.id); } catch (_) { /* nada */ }
            arr.fantasma = root.document.createElement('div');
            arr.fantasma.className = 'og-fantasma';
            arr.fantasma.innerHTML = esc(abreviar(n.nombre)) + '<small>' + NOTA_ARRASTRE + '</small>';
            el.querySelector('.modal-content').appendChild(arr.fantasma);
            arr.t.classList.add('og-levantada');
            scroll.classList.add('og-moviendo-area');
            if (arr.dedo && root.navigator && root.navigator.vibrate) { try { root.navigator.vibrate(15); } catch (_) { /* nada */ } }
            seguir();
            if (root.requestAnimationFrame) arr.raf = root.requestAnimationFrame(orilla);
        };
        /** Termina el arrastre. Devuelve [área, destino] si se soltó sobre una que sirve. */
        const bajar = () => {
            const a = arr;
            arr = null;
            if (!a) return null;
            clearTimeout(a.espera);
            if (!a.activo) return null;
            if (a.raf && root.cancelAnimationFrame) root.cancelAnimationFrame(a.raf);
            a.fantasma.remove();
            a.t.classList.remove('og-levantada');
            if (a.sobre) a.sobre.classList.remove('og-sobre');
            scroll.classList.remove('og-moviendo-area');
            return a.sobre && a.vale ? [a.clave, a.sobre.dataset.clave] : null;
        };
        // Dejar presionado en el teléfono no debe abrir el menú del navegador.
        scroll.addEventListener('contextmenu', e => { if (arr && arr.dedo) e.preventDefault(); });

        const empezarPan = (e) => { pan = { x: e.clientX, y: e.clientY, tx: st.tx, ty: st.ty, id: e.pointerId, activo: false }; };
        scroll.addEventListener('pointerdown', e => {
            recienPaneo = false;
            soltarAncla();
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (e.target.closest('input,button,a,select,textarea')) return;
            quitarVista();
            const t = e.target.closest('.og-t');
            if (!dedos.size && arrastrable(t)) {
                arr = { clave: t.dataset.clave, t, x: e.clientX, y: e.clientY, cx: e.clientX, cy: e.clientY, id: e.pointerId, activo: false, dedo: e.pointerType === 'touch', sobre: null };
                if (!arr.dedo) return;
                arr.espera = setTimeout(() => {
                    if (!arr || arr.activo || dedos.size !== 1 || (pan && pan.activo)) return;
                    pan = null;
                    levantar();
                }, 450);
            }
            dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (dedos.size === 2) {
                bajar();
                // Segundo dedo: de arrastrar se pasa a pellizcar.
                const b = scroll.getBoundingClientRect();
                const m = medio();
                pellizco = { d0: distancia(), z0: st.zoom, cx: (m.x - b.left - st.tx) / st.zoom, cy: (m.y - b.top - st.ty) / st.zoom };
                if (pan) pan.activo = true;
                return;
            }
            if (dedos.size === 1) empezarPan(e);
        });
        scroll.addEventListener('pointermove', e => {
            if (dedos.has(e.pointerId)) dedos.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (arr && e.pointerId === arr.id) {
                arr.cx = e.clientX;
                arr.cy = e.clientY;
                const lejos = Math.abs(e.clientX - arr.x) + Math.abs(e.clientY - arr.y);
                if (!arr.activo && !arr.dedo && lejos >= 6) levantar();
                // Con el dedo, moverse antes de tiempo es recorrer, no tomar el área.
                else if (!arr.activo && arr.dedo && lejos >= 8) bajar();
                if (arr && arr.activo) { seguir(); return; }
                if (arr && !arr.dedo) return;
            }
            if (pellizco && dedos.size >= 2) {
                const b = scroll.getBoundingClientRect();
                const m = medio();
                st.zoom = limitarZoom(pellizco.z0 * distancia() / pellizco.d0);
                st.tx = m.x - b.left - pellizco.cx * st.zoom;
                st.ty = m.y - b.top - pellizco.cy * st.zoom;
                limitar();
                aplicarVista();
                return;
            }
            if (!pan || e.pointerId !== pan.id) return;
            const dx = e.clientX - pan.x;
            const dy = e.clientY - pan.y;
            if (!pan.activo) {
                if (Math.abs(dx) + Math.abs(dy) < 6) return;
                pan.activo = true;
                try { scroll.setPointerCapture(pan.id); } catch (_) { /* nada */ }
                scroll.classList.add('og-paneando');
            }
            st.tx = pan.tx + dx;
            st.ty = pan.ty + dy;
            limitar();
            aplicarVista();
        });
        // Se traga sólo el clic que llega pegado al arrastre; no el siguiente (ni el Enter del teclado).
        let tPaneo = null;
        const tragarClic = () => { recienPaneo = true; clearTimeout(tPaneo); tPaneo = setTimeout(() => { recienPaneo = false; }, 350); };
        const soltar = (e) => {
            if (arr && e && e.pointerId === arr.id) {
                const activo = arr.activo;
                const par = bajar();
                if (activo) {
                    tragarClic();
                    dedos.delete(e.pointerId);
                    if (par && e.type === 'pointerup') preguntarArea(par[0], par[1]);
                    return;
                }
            }
            dedos.delete(e && e.pointerId);
            if (dedos.size < 2) pellizco = null;
            if (pan && pan.activo) tragarClic();
            if (dedos.size === 1 && pan) {
                // Queda un dedo después de pellizcar: sigue arrastrando desde ahí.
                const [id, p] = [...dedos.entries()][0];
                pan = { x: p.x, y: p.y, tx: st.tx, ty: st.ty, id, activo: true };
                return;
            }
            if (!dedos.size) {
                scroll.classList.remove('og-paneando');
                pan = null;
            }
        };
        scroll.addEventListener('pointerup', soltar);
        scroll.addEventListener('pointercancel', soltar);
        // El clic que cierra un arrastre no selecciona nada.
        scroll.addEventListener('click', e => { if (recienPaneo) { recienPaneo = false; e.stopPropagation(); e.preventDefault(); } }, true);

        scroll.addEventListener('wheel', e => {
            /* La rueda SIEMPRE acerca o aleja (como en un mapa); moverse es
               arrastrando. Antes se intentaba adivinar si era rueda o touchpad
               por el tamaño del giro, y con ruedas de giro fino, escalas de
               pantalla de 125 % o el desplazamiento suave de Edge la adivinanza
               fallaba: por eso «a veces sí agarraba y a veces no».
               Con Mayús + rueda se recorre a los lados, como en todo Windows. */
            e.preventDefault();
            soltarAncla();
            if (e.shiftKey && !e.ctrlKey) {
                st.tx -= (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 40 : 1);
                limitar();
                aplicarVista();
                return;
            }
            const escala = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
            const d = Math.max(-300, Math.min(300, (e.deltaY || e.deltaX) * escala));
            if (!d) return;
            // El pellizco del touchpad llega con Ctrl y giros chicos: más sensible.
            const k = e.ctrlKey ? 0.01 : 0.0015;
            zoomSuave(Math.exp(-d * k), e.clientX, e.clientY);
        }, { passive: false });

        lienzo.addEventListener('click', e => {
            const ed = e.target.closest('[data-editar]');
            if (ed) { e.stopPropagation(); dialogoEditarTarjeta(ed.dataset.editar); return; }
            const num = e.target.closest('[data-equipo]');
            if (num) { alternarEquipo(num.dataset.equipo); return; }
            const t = areaBajo(e.target);
            if (!t) return;
            if (st.colocandoArea) {
                const a = st.colocandoArea;
                terminarColocar();
                preguntarArea(a, t.dataset.clave);
                return;
            }
            if (st.colocando) {
                const p = st.colocando;
                terminarColocar();
                proponerMovimiento(p, t.dataset.clave);
                return;
            }
            const per = e.target.closest('.og-per[data-num]');
            if (per) verPersona(t.dataset.clave, per.dataset.num);
            else seleccionar(t.dataset.clave, false);
        });
        lienzo.addEventListener('dblclick', e => {
            const t = e.target.closest('button') ? null : e.target.closest('.og-t,.og-per');
            if (!t) return;
            enfocar(t, Math.max(1, st.zoom), true);
        });
        lienzo.addEventListener('keydown', e => {
            if (e.target.closest('button')) return;             // el número y el lápiz se tocan solos
            const t = e.target.closest('.og-t,.og-per[data-num]');
            if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); t.click(); }
        });

        el.addEventListener('keydown', e => {
            if (e.key === 'Escape' && arr && arr.activo) { e.stopImmediatePropagation(); e.preventDefault(); bajar(); return; }
            if (e.key === 'Escape' && (st.colocando || st.colocandoArea)) { e.stopImmediatePropagation(); e.preventDefault(); terminarColocar(); }
        }, true);
        // Teclado: + y − acercan, 0 enseña todo, las flechas recorren.
        el.addEventListener('keydown', e => {
            if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.target.closest('input,textarea,select,[contenteditable="true"]')) return;
            if (!$('og-dialogo') || !$('og-dialogo').hidden) return;
            const paso = 90;
            const mover = { ArrowLeft: [paso, 0], ArrowRight: [-paso, 0], ArrowUp: [0, paso], ArrowDown: [0, -paso] }[e.key];
            if (mover) { st.tx += mover[0]; st.ty += mover[1]; limitar(); aplicarVista(true); }
            else if (e.key === '+' || e.key === '=') zoomEn(st.zoom * 1.25, null, null, true);
            else if (e.key === '-' || e.key === '_') zoomEn(st.zoom / 1.25, null, null, true);
            else if (e.key === '0') vistaInicial(true);
            else if (e.key === '?') dialogoAyuda();
            else return;
            e.preventDefault();
        });

        el.querySelector('#og-colocar').addEventListener('click', e => {
            const b = e.target.closest('button[data-acc]');
            if (!b) return;
            const p = st.colocando;
            const a = st.colocandoArea;
            terminarColocar();
            if (b.dataset.acc === 'lista') { if (a) elegirDeQuienDepende(a); else dialogoLista(p); }
        });

        panel.addEventListener('click', e => {
            const cand = e.target.closest('.og-agr-res button[data-num]');
            if (cand) {
                const input = panel.querySelector('[data-agregar]');
                const p = personaPorNum(cand.dataset.num);
                if (input && p) proponerMovimiento(p, input.dataset.agregar);
                return;
            }
            const fl = e.target.closest('[data-flecha]');
            if (fl) {
                e.preventDefault();
                panel.scrollBy({ top: Number(fl.dataset.flecha) * Math.max(120, panel.clientHeight * 0.75), behavior: 'smooth' });
                return;
            }
            const b = e.target.closest('[data-acc]');
            if (!b) return;
            e.preventDefault();
            const acc = b.dataset.acc;
            if (acc === 'cerrar-panel') { seleccionar(null); return; }
            if (acc === 'ir') { seleccionar(b.dataset.clave, true); return; }
            if (acc === 'colocar') { empezarColocar(personaPorNum(b.dataset.num)); return; }
            if (acc === 'ensayo-persona') { if (tiempo) tiempo.opcionesPersona(b.dataset.num); return; }
            if (acc === 'titular') { const p = personaPorNum(b.dataset.num); const n = nodoDePersona(p); if (p && n) ejecutar(p, n, true); return; }
            if (acc === 'quitar-titular') { quitarTitular(st.sel); return; }
            if (acc === 'area-mover') { empezarColocarArea(st.sel); return; }
            if (acc === 'area-nueva') { dialogoNuevaArea(st.sel); return; }
            if (acc === 'area-editar') { dialogoEditarTarjeta(st.sel); return; }
            if (acc === 'area-quitar') { borrarTarjeta(st.sel); return; }
            if (acc === 'area-parecida') { acomodarParecida(st.modelo.nodos.get(st.sel), st.modelo.nodos.get(b.dataset.clave)); return; }
            if (acc === 'area-distinta') { marcarDistintas(st.sel, b.dataset.clave); return; }
            if (acc === 'area-restaurar') { regresarTarjeta(b.dataset.clave); return; }
            if (acc === 'area-deshacer') {
                cambiarAreas([{ fila: { clave: b.dataset.clave, accion: 'mover' }, borrar: true }], 'Listo: volvió a donde estaba.', b.dataset.clave);
                return;
            }
            if (acc === 'ficha') {
                const p = personaPorNum(b.dataset.num);
                if (p && st.ctx.verFicha) {
                    const bs = root.bootstrap;
                    if (bs) bs.Modal.getOrCreateInstance(el).hide();
                    st.ctx.verFicha(p.registro);
                }
            }
        });
        let tAgr = null;
        panel.addEventListener('input', e => {
            const input = e.target.closest('[data-agregar]');
            if (!input) return;
            const caja = input.closest('section').querySelector('.og-agr-res');
            clearTimeout(tAgr);
            tAgr = setTimeout(() => {
                if (C.normalize(input.value).length < 2) { caja.hidden = true; caja.innerHTML = ''; return; }
                pintarCandidatos(caja, candidatos(input.value, input.dataset.agregar), 'Nadie con ese nombre en el directorio.');
            }, 120);
        });

        // Arrastrar a una persona del panel a un área (computadora).
        el.addEventListener('dragstart', e => {
            const d = e.target.closest && e.target.closest('.og-chip[draggable=true][data-num]');
            if (!d || !st.ctx.puedeEditar) return;
            st.arrastre = d.dataset.num;
            try { e.dataTransfer.setData('text/plain', 'colaborador'); e.dataTransfer.effectAllowed = 'move'; } catch (_) { /* sin datos */ }
            lienzo.classList.add('og-arrastrando');
        });
        el.addEventListener('dragend', () => {
            st.arrastre = null;
            lienzo.classList.remove('og-arrastrando');
            el.querySelectorAll('.og-sobre').forEach(x => x.classList.remove('og-sobre'));
        });
        const blanco = e => e.target.closest && (areaBajo(e.target) || e.target.closest('#og-panel .og-drop'));
        el.addEventListener('dragover', e => {
            if (!st.arrastre) return;
            const b = blanco(e);
            if (!b) return;
            e.preventDefault();
            try { e.dataTransfer.dropEffect = 'move'; } catch (_) { /* nada */ }
            if (!b.classList.contains('og-sobre')) {
                el.querySelectorAll('.og-sobre').forEach(x => x.classList.remove('og-sobre'));
                b.classList.add('og-sobre');
            }
        });
        el.addEventListener('dragleave', e => {
            const b = blanco(e);
            if (b && !b.contains(e.relatedTarget)) b.classList.remove('og-sobre');
        });
        el.addEventListener('drop', e => {
            const b = blanco(e);
            const num = st.arrastre;
            st.arrastre = null;
            el.querySelectorAll('.og-sobre').forEach(x => x.classList.remove('og-sobre'));
            lienzo.classList.remove('og-arrastrando');
            if (!b || !num) return;
            e.preventDefault();
            proponerMovimiento(personaPorNum(num), b.dataset.clave);
        });

        el.querySelector('.og-modos').addEventListener('click', e => {
            const b = e.target.closest('button[data-modo]');
            if (!b || b.dataset.modo === st.modo) return;
            st.modo = b.dataset.modo;
            terminarColocar();
            el.querySelectorAll('.og-modos button').forEach(x => {
                const on = x.dataset.modo === st.modo;
                x.classList.toggle('on', on);
                x.setAttribute('aria-pressed', String(on));
            });
            if (st.sel === SIN_AREA && st.modo === 'cargos') st.sel = null;
            pintar();
            const q = el.querySelector('#og-buscar');
            if (q && q.value) buscar(q.value);
        });

        el.querySelector('#og-equipos').addEventListener('click', e => {
            const b = e.target.closest('button[data-equipos]');
            if (b) todosLosEquipos(b.dataset.equipos === 'abrir');
        });

        el.querySelector('.og-zoom').addEventListener('click', e => {
            const b = e.target.closest('button[data-zoom]');
            if (!b) return;
            if (b.dataset.zoom === 'todo') vistaInicial(true);
            else zoomEn(st.zoom * (b.dataset.zoom === '+' ? 1.25 : 1 / 1.25), null, null, true);
        });

        // Foto en grande: sólo donde hay mouse, tras un momento encima.
        const FOTO = '.og-foto img, .og-chip-foto img, .og-per-foto img';
        let vistaT = null;
        let vistaImg = null;
        const quitarVista = () => { clearTimeout(vistaT); vistaImg = null; esconderFoto(); };
        const hayMouse = () => !root.matchMedia || !root.matchMedia('(hover: none)').matches;
        el.addEventListener('mouseover', e => {
            const img = e.target.closest && e.target.closest(FOTO);
            if (!img || img === vistaImg || (arr && arr.activo) || scroll.classList.contains('og-paneando') || !hayMouse()) return;
            quitarVista();
            vistaImg = img;
            vistaT = setTimeout(() => mostrarFoto(img), 220);
        });
        el.addEventListener('mouseout', e => { if (vistaImg && e.target === vistaImg) quitarVista(); });
        scroll.addEventListener('wheel', quitarVista, { passive: true });
        panel.addEventListener('scroll', quitarVista, { passive: true });
        panel.addEventListener('scroll', revisarFlechas, { passive: true });
        if (root.ResizeObserver) new root.ResizeObserver(() => revisarFlechas()).observe(panel);
        el.addEventListener('dragstart', quitarVista);

        el.querySelector('#og-sin').addEventListener('click', () => seleccionar(SIN_AREA, false));
        el.querySelector('#og-dup').addEventListener('click', () => dialogoParecidas());
        el.querySelector('#og-bor').addEventListener('click', () => dialogoBorradas());
        el.querySelector('#og-colores').addEventListener('click', () => dialogoColores());
        el.querySelector('#og-ayuda').addEventListener('click', () => dialogoAyuda());
        el.querySelector('#og-descargar').addEventListener('click', () => dialogoDescargar());
        el.querySelector('#og-agregar-btn').addEventListener('click', () => dialogoAgregar());

        const q = el.querySelector('#og-buscar');
        const res = el.querySelector('#og-res');
        let tq = null;
        q.addEventListener('input', () => { clearTimeout(tq); tq = setTimeout(() => buscar(q.value), 120); });
        q.addEventListener('keydown', e => {
            if (e.key === 'Escape') { res.hidden = true; return; }
            if (e.key === 'Enter') { const b = res.querySelector('button'); if (b) b.click(); }
        });
        res.addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b) return;
            res.hidden = true;
            if (b.dataset.num) {
                const p = personaPorNum(b.dataset.num);
                if (st.ctx.puedeEditar) empezarColocar(p);
                else aviso((p ? p.nombre : 'Esa persona') + ' no aparece en el organigrama: ' + (p ? p.motivo : '') + '.');
                return;
            }
            if (b.dataset.clave === SIN_AREA) { seleccionar(SIN_AREA, false); return; }
            irAPersona(b.dataset.clave, b.dataset.per);
        });
        el.addEventListener('click', e => { if (!e.target.closest('.og-buscar')) res.hidden = true; });

        el.addEventListener('shown.bs.modal', () => {
            if (!st.ajustado && st.modelo) { st.ajustado = true; vistaInicial(false); }
            mostrarPista();
        });
        el.addEventListener('hidden.bs.modal', () => { terminarColocar(); bajar(); quitarVista(); desconectarTiempoReal(); });
    }

    const NOTA_ARRASTRE = 'Suéltala sobre otra área: depender o unir';

    let _pistaT = null;
    /* ======================= Descargar: PDF, Word y PowerPoint ======================= */
    // Todo se arma aquí, en el navegador: el organigrama no sale a ningún servicio.
    // Las librerías se piden sólo la primera vez que alguien descarga.

    const LIBRERIAS = Object.freeze({
        html2canvas: { url: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js', hay: () => typeof root.html2canvas === 'function' },
        jspdf: { url: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/4.2.1/jspdf.umd.min.js', hay: () => Boolean(root.jspdf && root.jspdf.jsPDF) },
        jszip: { url: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js', hay: () => typeof root.JSZip === 'function' },
        pptx: { url: 'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js', hay: () => typeof root.PptxGenJS === 'function' },
    });
    const FORMATOS = Object.freeze({
        pdf: { t: 'PDF', i: 'fa-file-pdf', c: '#c62828', d: 'Para imprimir o mandarlo por correo', lib: 'jspdf', pag: 'páginas' },
        docx: { t: 'Word', i: 'fa-file-word', c: '#1565c0', d: 'Para meterlo en un documento y escribirle', lib: 'jszip', pag: 'páginas' },
        pptx: { t: 'PowerPoint', i: 'fa-file-powerpoint', c: '#c2410c', d: 'Para presentarlo en una junta', lib: 'pptx', pag: 'diapositivas' },
    });
    const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const _libs = {};
    const _fotosExport = new Map();
    const elegidoDescarga = { fmt: 'pdf', porArea: true, hoja: 'carta' };

    function cargarLibreria(k) {
        const lib = LIBRERIAS[k];
        if (lib.hay()) return Promise.resolve();
        if (_libs[k]) return _libs[k];
        _libs[k] = new Promise((ok, mal) => {
            const s = root.document.createElement('script');
            s.src = lib.url;
            s.async = true;
            s.onload = () => (lib.hay() ? ok() : mal(new Error('no se pudo preparar la descarga')));
            s.onerror = () => { delete _libs[k]; mal(new Error('no se pudo cargar lo necesario para descargar; revisa tu conexión')); };
            root.document.head.appendChild(s);
        });
        return _libs[k];
    }

    function fechaLarga(d) {
        return d.getDate() + ' de ' + MESES[d.getMonth()] + ' de ' + d.getFullYear();
    }

    function nombreDescarga(fmt, modo, d, prefijo) {
        const p = n => String(n).padStart(2, '0');
        return (prefijo || 'Organigrama') + ' ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
            + (modo === 'cargos' ? ' (solo cargos)' : '') + '.' + fmt;
    }

    /** Las tres cifras de la portada. */
    function resumenDescarga(m, modo) {
        let conGente = 0;
        m.nodos.forEach(n => { if (n.personas.length) conGente++; });
        return modo === 'cargos'
            ? [{ v: m.personas.length + m.vacantes, t: 'plazas' }, { v: m.vacantes, t: 'vacantes' }, { v: conGente, t: 'áreas ocupadas' }]
            : [{ v: m.personas.length, t: 'personas' }, { v: conGente, t: 'áreas con gente' }, { v: m.vacantes, t: 'vacantes' }];
    }

    function areasBajo(n) {
        return n.hijos.reduce((s, h) => s + 1 + areasBajo(h), 0);
    }

    /**
     * Qué lleva el archivo: la vista general y, si se pide, una página por cada
     * subdirección (y por cada área junto al director que tenga equipo), que es
     * como se lee bien impreso.
     */
    function paginasDescarga(m, o, porArea) {
        const pags = [{ titulo: 'Vista general', sub: 'Todo el organigrama de un vistazo', html: dibujarLienzo(m, o), general: true }];
        const raiz = m.nodos.get(claveDe(Object.assign({}, VACIA, { direccion: DO })));
        if (!raiz || !porArea) return pags;
        const conEquipo = raiz.hijos.filter(h => h.hijos.length);
        const orden = conEquipo.filter(h => h.nivel === 'subdireccion').concat(conEquipo.filter(h => h.nivel !== 'subdireccion'));
        orden.forEach(n => {
            const areas = areasBajo(n);
            const cuenta = o.modo === 'cargos'
                ? areas + ' área' + (areas === 1 ? '' : 's') + ' a su cargo'
                : n.total + ' persona' + (n.total === 1 ? '' : 's') + ' · ' + areas + ' área' + (areas === 1 ? '' : 's') + ' a su cargo';
            pags.push({ titulo: n.nombre, sub: 'Depende de la ' + DO + ' · ' + cuenta, html: '<ul class="og-fila og-raiz">' + rama(n, o) + '</ul>' });
        });
        return pags;
    }

    /** Foto cuadrada, recortada al centro, ya dentro del archivo (sin pedirla otra vez). */
    function fotoParaExportar(src) {
        if (!src) return Promise.resolve(null);
        if (_fotosExport.has(src)) return _fotosExport.get(src);
        const p = new Promise(ok => {
            const im = new root.Image();
            im.crossOrigin = 'anonymous';
            const t = setTimeout(() => ok(null), 15000);
            im.onload = () => {
                clearTimeout(t);
                try {
                    const lado = 192;
                    const c = root.document.createElement('canvas');
                    c.width = c.height = lado;
                    const s = Math.min(im.naturalWidth, im.naturalHeight);
                    c.getContext('2d').drawImage(im, (im.naturalWidth - s) / 2, (im.naturalHeight - s) / 2, s, s, 0, 0, lado, lado);
                    ok(c.toDataURL('image/jpeg', 0.9));
                } catch (e) { ok(null); }
            };
            im.onerror = () => { clearTimeout(t); ok(null); };
            im.src = src;
        });
        _fotosExport.set(src, p);
        return p;
    }

    async function fotosListas(caja) {
        await Promise.all(Array.from(caja.querySelectorAll('img')).map(async img => {
            const src = img.getAttribute('src');
            // Las miniaturas ya hechas sirven tal cual; las que falten se hacen de pocas en pocas.
            const mini = hayMiniaturas() && /^https?:/i.test(src) ? await miniatura(src) : null;
            let url = mini && mini.url ? mini.url : mini && mini.falta ? null : await fotoParaExportar(src);
            if (!url && img.dataset.ext === 'jpg') url = await fotoParaExportar(src.replace(/\.jpg(\?.*)?$/, '.png'));
            if (url) {
                img.removeAttribute('loading');
                img.src = url;
                if (img.decode) await img.decode().catch(() => {});
            } else {
                const ini = root.document.createElement('span');
                ini.className = 'og-ini';
                ini.textContent = img.dataset.ini || '';
                img.replaceWith(ini);
            }
        }));
    }

    /** Un respiro para que se pinte el avance (con tope: si la pestaña está oculta no hay cuadros). */
    function cuadro() {
        return new Promise(r => {
            const t = setTimeout(r, 60);
            if (root.requestAnimationFrame) root.requestAnimationFrame(() => { clearTimeout(t); r(); });
        });
    }

    /** El fondo siempre se pinta de blanco: si ni eso hay, el navegador soltó el dibujo. */
    function quedoEnBlanco(lienzo) {
        try {
            const x = lienzo.getContext && lienzo.getContext('2d');
            return Boolean(x) && x.getImageData(1, 1, 1, 1).data[3] === 0;
        } catch (_) { return false; }
    }

    /** Dibuja una página (detrás del aviso de «Preparando») y la vuelve imagen. */
    async function capturar(pag, modo) {
        const modal = $('colabOrgModal');
        const caja = root.document.createElement('div');
        caja.className = 'og-export-caja';
        caja.setAttribute('aria-hidden', 'true');
        caja.innerHTML = '<div class="og-lienzo og-modo-' + modo + '">' + pag.html + '</div>';
        (modal.querySelector('.modal-content') || modal).appendChild(caja);
        try {
            const l = caja.firstChild;
            await fotosListas(l);
            ajustarLineasLaterales(l);
            await cuadro();
            const w = Math.ceil(l.offsetWidth), h = Math.ceil(l.offsetHeight);
            // Nítido para imprimir, pero sin pasarse de lo que aguanta un canvas.
            let escala = Math.max(0.8, Math.min(2.5, 9000 / Math.max(w, h), Math.sqrt(24e6 / (w * h))));
            const dibujar = () => root.html2canvas(l, {
                scale: escala, backgroundColor: '#ffffff', useCORS: true, logging: false,
                width: w, height: h, x: 0, y: 0, scrollX: 0, scrollY: 0,
                windowWidth: Math.max(w + 40, 1280), windowHeight: Math.max(h + 40, 800),
                // Copiar sólo esta página y los estilos, no toda la plataforma: mucho más rápido.
                ignoreElements: el => !(el.contains(l) || l.contains(el) || el.tagName === 'HEAD' || (el.closest && el.closest('head'))),
            });
            // Con muchos equipos desplegados la página es grande, y al navegador a veces se le
            // acaba la memoria: la entrega en blanco. Se nota, y se dibuja otra vez más chica.
            for (let intento = 0; intento < 4; intento++) {
                const lienzo = await dibujar();
                const img = { url: lienzo.toDataURL('image/png'), w: lienzo.width, h: lienzo.height };
                const blanco = quedoEnBlanco(lienzo);
                lienzo.width = lienzo.height = 0;          // suelta la memoria ya, no cuando se pueda
                if (!blanco) return img;
                escala *= 0.75;
                await new Promise(r => setTimeout(r, 200));
            }
            throw new Error('la página «' + pag.titulo + '» es demasiado grande para este equipo. Prueba con «Solo el número».');
        } finally {
            caja.remove();
        }
    }

    function encajar(iw, ih, bw, bh) {
        const k = Math.min(bw / iw, bh / ih);
        return { w: iw * k, h: ih * k, dx: (bw - iw * k) / 2, dy: (bh - ih * k) / 2 };
    }

    function textoModo(modo) {
        return modo === 'cargos' ? 'Solo cargos y plazas, sin nombres' : 'Con los nombres de quienes ocupan cada área';
    }

    /* ---------- PDF ---------- */

    function hacerPdf(pags, imgs, info, nombre) {
        const pdf = new root.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: info.hoja === 'doble' ? 'tabloid' : 'letter', compress: true });
        const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight();
        const k = W / 279.4;
        const total = pags.length + 1;
        const velo = (op, fn) => { try { pdf.setGState(new pdf.GState({ opacity: op })); fn(); pdf.setGState(new pdf.GState({ opacity: 1 })); } catch (e) { /* sin transparencia */ } };

        // Portada
        pdf.setFillColor(13, 33, 82); pdf.rect(0, 0, W, H, 'F');
        velo(0.35, () => { pdf.setFillColor(21, 101, 192); pdf.circle(W - 22 * k, 18 * k, 78 * k, 'F'); });
        velo(0.18, () => { pdf.setFillColor(21, 101, 192); pdf.circle(W - 4 * k, H + 6 * k, 52 * k, 'F'); });
        velo(0.7, () => { pdf.setDrawColor(183, 121, 31); pdf.setLineWidth(0.8 * k); pdf.circle(W - 4 * k, H + 6 * k, 40 * k, 'S'); });
        pdf.setFillColor(183, 121, 31); pdf.rect(20 * k, 46 * k, 2.4 * k, 44 * k, 'F');
        pdf.setFont('helvetica', 'bold'); pdf.setFontSize(13 * k); pdf.setTextColor(224, 178, 90);
        pdf.text('O R G A N I G R A M A', 28 * k, 54 * k);
        pdf.setFontSize(32 * k); pdf.setTextColor(255, 255, 255);
        pdf.text(pdf.splitTextToSize(info.sub, 150 * k), 28 * k, 70 * k);
        pdf.setFont('helvetica', 'normal'); pdf.setFontSize(12.5 * k); pdf.setTextColor(191, 211, 242);
        pdf.text(textoModo(info.modo), 28 * k, 86 * k);
        info.cifras.forEach((c, i) => {
            const x = 28 * k + i * 50 * k, y = 104 * k;
            velo(0.12, () => { pdf.setFillColor(255, 255, 255); pdf.roundedRect(x, y, 45 * k, 28 * k, 3 * k, 3 * k, 'F'); });
            pdf.setFont('helvetica', 'bold'); pdf.setFontSize(24 * k); pdf.setTextColor(255, 255, 255);
            pdf.text(String(c.v), x + 5 * k, y + 14 * k);
            pdf.setFont('helvetica', 'normal'); pdf.setFontSize(10 * k); pdf.setTextColor(191, 211, 242);
            pdf.text(c.t, x + 5 * k, y + 22 * k);
        });
        pdf.setFontSize(10.5 * k); pdf.setTextColor(191, 211, 242);
        pdf.text('Actualizado al ' + info.fecha, 28 * k, H - 20 * k);
        if (pags.length > 1) {
            const x = W - 92 * k;
            let y = 54 * k;
            pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10.5 * k); pdf.setTextColor(224, 178, 90);
            pdf.text('EN ESTE DOCUMENTO', x, y);
            pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9.5 * k);
            const caben = Math.floor((H - 40 * k - y) / (7 * k));
            pags.slice(0, caben).forEach((p, i) => {
                y += 7 * k;
                pdf.setTextColor(224, 178, 90); pdf.text(String(i + 2), x, y);
                pdf.setTextColor(255, 255, 255); pdf.text(pdf.splitTextToSize(p.titulo, 74 * k)[0], x + 8 * k, y);
            });
            if (pags.length > caben) { y += 7 * k; pdf.setTextColor(191, 211, 242); pdf.text('… y ' + (pags.length - caben) + ' más', x + 8 * k, y); }
        }

        // Una hoja por página
        pags.forEach((p, i) => {
            pdf.addPage();
            pdf.setFillColor(13, 33, 82); pdf.rect(0, 0, W, 13 * k, 'F');
            pdf.setFillColor(183, 121, 31); pdf.rect(0, 13 * k, W, 0.9 * k, 'F');
            pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9.5 * k); pdf.setTextColor(255, 255, 255);
            pdf.text('ORGANIGRAMA', 12 * k, 8.3 * k);
            const ancho = pdf.getTextWidth('ORGANIGRAMA   ');
            pdf.setFont('helvetica', 'normal'); pdf.setTextColor(191, 211, 242);
            pdf.text(info.sub, 12 * k + ancho, 8.3 * k);
            pdf.text(info.fecha, W - 12 * k, 8.3 * k, { align: 'right' });
            pdf.setFont('helvetica', 'bold'); pdf.setFontSize(16 * k); pdf.setTextColor(13, 33, 82);
            pdf.text(pdf.splitTextToSize(p.titulo, W - 24 * k)[0], 12 * k, 23 * k);
            pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9 * k); pdf.setTextColor(100, 116, 139);
            pdf.text(p.sub, 12 * k, 29 * k);
            const bx = 10 * k, by = 33 * k, bw = W - 20 * k, bh = H - by - 11 * k;
            pdf.setDrawColor(226, 232, 240); pdf.setLineWidth(0.3); pdf.roundedRect(bx, by, bw, bh, 2.5 * k, 2.5 * k, 'S');
            const im = imgs[i];
            const e = encajar(im.w, im.h, bw - 6 * k, bh - 6 * k);
            pdf.addImage(im.url, 'PNG', bx + 3 * k + e.dx, by + 3 * k + e.dy, e.w, e.h, undefined, 'FAST');
            pdf.setFontSize(8 * k); pdf.setTextColor(148, 163, 184);
            pdf.text(textoModo(info.modo), 12 * k, H - 4.5 * k);
            pdf.text('Página ' + (i + 2) + ' de ' + total, W - 12 * k, H - 4.5 * k, { align: 'right' });
        });
        pdf.save(nombre);
    }

    /* ---------- PowerPoint ---------- */

    async function hacerPptx(pags, imgs, info, nombre) {
        const P = new root.PptxGenJS();
        P.layout = 'LAYOUT_WIDE';
        P.title = 'Organigrama · ' + info.sub;
        const W = 13.333, H = 7.5, sinLinea = { type: 'none' }, letra = 'Arial';
        const s = P.addSlide();
        s.background = { color: '0D2152' };
        s.addShape(P.ShapeType.ellipse, { x: 8.9, y: -2.6, w: 6.8, h: 6.8, fill: { color: '1565C0', transparency: 62 }, line: sinLinea });
        s.addShape(P.ShapeType.ellipse, { x: 10.9, y: 4.9, w: 4.2, h: 4.2, fill: { color: '1565C0', transparency: 80 }, line: sinLinea });
        s.addShape(P.ShapeType.ellipse, { x: 11.4, y: 5.4, w: 3.2, h: 3.2, fill: { type: 'none' }, line: { color: 'B7791F', width: 2, transparency: 30 } });
        s.addShape(P.ShapeType.rect, { x: 0.85, y: 1.75, w: 0.08, h: 1.95, fill: { color: 'B7791F' }, line: sinLinea });
        s.addText('ORGANIGRAMA', { x: 1.1, y: 1.7, w: 8, h: 0.45, fontFace: letra, fontSize: 16, bold: true, color: 'E0B25A', charSpacing: 6 });
        s.addText(info.sub, { x: 1.1, y: 2.15, w: 8.2, h: 1.0, fontFace: letra, fontSize: 40, bold: true, color: 'FFFFFF', fit: 'shrink' });
        s.addText(textoModo(info.modo), { x: 1.1, y: 3.2, w: 8, h: 0.45, fontFace: letra, fontSize: 16, color: 'BFD3F2' });
        info.cifras.forEach((c, i) => {
            const x = 1.1 + i * 2.55;
            s.addShape(P.ShapeType.roundRect, { x, y: 4.2, w: 2.3, h: 1.3, rectRadius: 0.12, fill: { color: 'FFFFFF', transparency: 88 }, line: sinLinea });
            s.addText(String(c.v), { x: x + 0.2, y: 4.3, w: 2, h: 0.7, fontFace: letra, fontSize: 30, bold: true, color: 'FFFFFF' });
            s.addText(c.t, { x: x + 0.2, y: 4.95, w: 2, h: 0.4, fontFace: letra, fontSize: 12, color: 'BFD3F2' });
        });
        s.addText('Actualizado al ' + info.fecha, { x: 1.1, y: 6.55, w: 7, h: 0.4, fontFace: letra, fontSize: 12, color: 'BFD3F2' });
        pags.forEach((p, i) => {
            const d = P.addSlide();
            d.background = { color: 'FFFFFF' };
            d.addShape(P.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.9, fill: { color: '0D2152' }, line: sinLinea });
            d.addShape(P.ShapeType.rect, { x: 0, y: 0.9, w: W, h: 0.05, fill: { color: 'B7791F' }, line: sinLinea });
            d.addText(p.titulo, { x: 0.45, y: 0.06, w: 9.8, h: 0.5, fontFace: letra, fontSize: 22, bold: true, color: 'FFFFFF', fit: 'shrink', margin: 0 });
            d.addText(p.sub, { x: 0.45, y: 0.53, w: 9.8, h: 0.3, fontFace: letra, fontSize: 11, color: 'BFD3F2', margin: 0 });
            d.addText(info.fecha, { x: 9.9, y: 0.25, w: 3.0, h: 0.4, fontFace: letra, fontSize: 11, color: 'BFD3F2', align: 'right', margin: 0 });
            const im = imgs[i];
            const e = encajar(im.w, im.h, W - 0.7, H - 1.15 - 0.45);
            d.addImage({ data: im.url, x: 0.35 + e.dx, y: 1.15 + e.dy, w: e.w, h: e.h });
            d.addText(String(i + 2), { x: W - 0.9, y: H - 0.4, w: 0.6, h: 0.3, fontFace: letra, fontSize: 9, color: '94A3B8', align: 'right', margin: 0 });
        });
        const blob = await P.write({ outputType: 'blob' });
        bajarBlob(blob, nombre);
    }

    function bajarBlob(blob, nombre) {
        const a = root.document.createElement('a');
        a.href = root.URL.createObjectURL(blob);
        a.download = nombre;
        root.document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => root.URL.revokeObjectURL(a.href), 60000);
    }

    /* ---------- Word (se arma a mano: es un zip con XML) ---------- */

    function xml(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    /** Los archivos del .docx (ruta → texto, o {base64}). Sin librerías: así también se prueba. */
    function armarDocx(pags, imgs, info) {
        const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
        const hoja = info.hoja === 'doble' ? { w: 24480, h: 15840 } : { w: 15840, h: 12240 };
        const mar = 864;
        const anchoTw = hoja.w - 2 * mar;
        const altoImgTw = hoja.h - 2 * mar - 1500;
        const run = (t, o) => {
            o = o || {};
            return '<w:r><w:rPr>' + (o.b ? '<w:b/><w:bCs/>' : '') + (o.color ? '<w:color w:val="' + o.color + '"/>' : '')
                + (o.esp ? '<w:spacing w:val="' + o.esp + '"/>' : '') + (o.sz ? '<w:sz w:val="' + o.sz + '"/><w:szCs w:val="' + o.sz + '"/>' : '')
                + '</w:rPr><w:t xml:space="preserve">' + xml(t) + '</w:t></w:r>';
        };
        const par = (runs, o) => {
            o = o || {};
            return '<w:p><w:pPr>' + (o.keep ? '<w:keepNext/>' : '') + (o.salto ? '<w:pageBreakBefore/>' : '')
                + '<w:spacing w:before="' + (o.antes || 0) + '" w:after="' + (o.despues || 0) + '"/>'
                + (o.jc ? '<w:jc w:val="' + o.jc + '"/>' : '') + '</w:pPr>' + runs + '</w:p>';
        };
        const imagen = (i, im) => {
            const e = encajar(im.w, im.h, anchoTw, altoImgTw);
            const cx = Math.round(e.w * 635), cy = Math.round(e.h * 635), id = i + 1;
            return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/>'
                + '<wp:docPr id="' + id + '" name="Organigrama ' + id + '"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
                + '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>'
                + '<pic:nvPicPr><pic:cNvPr id="' + id + '" name="organigrama' + id + '.png"/><pic:cNvPicPr/></pic:nvPicPr>'
                + '<pic:blipFill><a:blip r:embed="rIdImg' + id + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
                + '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
                + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
        };
        const sinBorde = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(b => '<w:' + b + ' w:val="nil"/>').join('');
        const cifras = info.cifras.map((c, i) => (i ? run('      ·      ', { color: '7F95BD', sz: 24 }) : '') + run(String(c.v) + ' ', { b: true, color: 'FFFFFF', sz: 32 }) + run(c.t, { color: 'BFD3F2', sz: 24 })).join('');
        const portada = '<w:tbl><w:tblPr><w:tblW w:w="' + anchoTw + '" w:type="dxa"/><w:tblBorders>' + sinBorde + '</w:tblBorders><w:tblLayout w:type="fixed"/>'
            + '<w:tblCellMar><w:top w:w="500" w:type="dxa"/><w:left w:w="800" w:type="dxa"/><w:bottom w:w="500" w:type="dxa"/><w:right w:w="800" w:type="dxa"/></w:tblCellMar></w:tblPr>'
            + '<w:tblGrid><w:gridCol w:w="' + anchoTw + '"/></w:tblGrid><w:tr><w:trPr><w:trHeight w:val="' + Math.round((hoja.h - 2 * mar) * 0.62) + '" w:hRule="atLeast"/></w:trPr>'
            + '<w:tc><w:tcPr><w:tcW w:w="' + anchoTw + '" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="0D2152"/><w:vAlign w:val="center"/></w:tcPr>'
            + par(run('ORGANIGRAMA', { b: true, color: 'E0B25A', sz: 28, esp: 60 }), { despues: 120 })
            + par(run(info.sub, { b: true, color: 'FFFFFF', sz: 72 }), { despues: 120 })
            + par(run(textoModo(info.modo), { color: 'BFD3F2', sz: 28 }), { despues: 480 })
            + par(cifras, { despues: 480 })
            + par(run('Actualizado al ' + info.fecha, { color: 'BFD3F2', sz: 22 }))
            + '</w:tc></w:tr></w:tbl>';
        const indice = pags.length > 1
            ? par(run('EN ESTE DOCUMENTO', { b: true, color: 'B7791F', sz: 20, esp: 20 }), { antes: 360, despues: 100 })
                + pags.map((p, i) => par(run(String(i + 2) + '   ', { b: true, color: 'B7791F', sz: 20 }) + run(p.titulo, { color: '0D2152', sz: 20 }), { despues: 40 })).join('')
            : par('');
        const cuerpo = pags.map((p, i) => par(run(p.titulo, { b: true, color: '0D2152', sz: 36 }), { salto: true, keep: true, despues: 40 })
            + par(run(p.sub, { color: '64748B', sz: 19 }), { keep: true, despues: 200 })
            + par(imagen(i, imgs[i]), { jc: 'center' })).join('');
        const documento = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            + '<w:document ' + NS + ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
            + '<w:body>' + portada + indice + cuerpo
            + '<w:sectPr><w:footerReference w:type="default" r:id="rIdPie"/><w:pgSz w:w="' + hoja.w + '" w:h="' + hoja.h + '" w:orient="landscape"/>'
            + '<w:pgMar w:top="' + mar + '" w:right="' + mar + '" w:bottom="' + mar + '" w:left="' + mar + '" w:header="432" w:footer="432" w:gutter="0"/></w:sectPr>'
            + '</w:body></w:document>';
        const gris = t => run(t, { color: '94A3B8', sz: 16 });
        const campo = c => '<w:fldSimple w:instr="' + c + '">' + gris('1') + '</w:fldSimple>';
        const pie = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ' + NS + '>'
            + '<w:p><w:pPr><w:tabs><w:tab w:val="right" w:pos="' + anchoTw + '"/></w:tabs></w:pPr>'
            + gris('Organigrama · ' + info.sub + ' · ' + info.fecha) + '<w:r><w:tab/></w:r>' + gris('Página ') + campo('PAGE') + gris(' de ') + campo('NUMPAGES') + '</w:p></w:ftr>';
        const estilos = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr>'
            + '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="es-MX"/>'
            + '</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
            + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>';
        const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
        const relsDoc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            + '<Relationship Id="rIdEstilos" Type="' + REL + 'styles" Target="styles.xml"/>'
            + '<Relationship Id="rIdPie" Type="' + REL + 'footer" Target="footer1.xml"/>'
            + imgs.map((im, i) => '<Relationship Id="rIdImg' + (i + 1) + '" Type="' + REL + 'image" Target="media/organigrama' + (i + 1) + '.png"/>').join('')
            + '</Relationships>';
        const ahora = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
        const archivos = {
            '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
                + '<Default Extension="png" ContentType="image/png"/>'
                + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
                + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
                + '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
                + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
            '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                + '<Relationship Id="rId1" Type="' + REL + 'officeDocument" Target="word/document.xml"/>'
                + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
            'docProps/core.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
                + '<dc:title>' + xml('Organigrama · ' + info.sub) + '</dc:title><dc:language>es-MX</dc:language>'
                + '<dcterms:created xsi:type="dcterms:W3CDTF">' + ahora + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + ahora + '</dcterms:modified></cp:coreProperties>',
            'word/document.xml': documento,
            'word/styles.xml': estilos,
            'word/footer1.xml': pie,
            'word/_rels/document.xml.rels': relsDoc,
        };
        imgs.forEach((im, i) => { archivos['word/media/organigrama' + (i + 1) + '.png'] = { base64: String(im.url).split(',')[1] || '' }; });
        return archivos;
    }

    async function hacerDocx(pags, imgs, info, nombre) {
        const zip = new root.JSZip();
        const archivos = armarDocx(pags, imgs, info);
        Object.keys(archivos).forEach(k => {
            const v = archivos[k];
            if (typeof v === 'string') zip.file(k, v); else zip.file(k, v.base64, { base64: true });
        });
        const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', compression: 'DEFLATE' });
        bajarBlob(blob, nombre);
    }

    /* ---------- Pantalla ---------- */

    function prepAbrir(fmt) {
        const cont = $('colabOrgModal').querySelector('.modal-content');
        let p = $('og-prep');
        if (!p) { p = root.document.createElement('div'); p.id = 'og-prep'; p.className = 'og-prep'; cont.appendChild(p); }
        p.innerHTML = '<div class="og-prep-card" role="status" aria-live="polite"><div class="og-prep-ic" style="background:linear-gradient(135deg,#0d2152,' + fmt.c + ')"><i class="fas ' + fmt.i + '"></i></div>'
            + '<b>Preparando tu ' + esc(fmt.t) + '…</b><small id="og-prep-txt"></small><div class="og-prep-barra"><div id="og-prep-barra"></div></div></div>';
        return (txt, avance) => {
            const t = $('og-prep-txt'), b = $('og-prep-barra');
            if (t) t.textContent = txt;
            if (b) b.style.width = Math.round(Math.max(0.04, Math.min(1, avance)) * 100) + '%';
        };
    }

    function prepCerrar() {
        const p = $('og-prep');
        if (p) p.remove();
    }

    let _descargando = false;
    /** Lo que se ve en el archivo: cada tarjeta con su número, o con su equipo desplegado. */
    function opcionesDescarga(ops) {
        return Object.assign({}, opciones(), {
            modo: ops.modo, sel: null, editable: false, exportar: true,
            todosAbiertos: ops.equipos === 'todos',
            abiertos: ops.equipos === 'mapa' ? st.abiertos : new Set(),
        });
    }

    async function descargar(ops) {
        if (_descargando || !st.modelo) return;
        _descargando = true;
        try { if (root && typeof root.colabBitacora === 'function') root.colabBitacora('descargar', null, { que: 'organigrama', formato: ops.fmt, modo: ops.modo }); } catch (_) { /* nunca estorba */ }
        const fmt = FORMATOS[ops.fmt];
        const avanza = prepAbrir(fmt);
        try {
            avanza('Un momento…', 0.03);
            await Promise.all([cargarLibreria('html2canvas'), cargarLibreria(fmt.lib)]);
            const o = opcionesDescarga(ops);
            const pags = paginasDescarga(st.modelo, o, ops.porArea);
            const otro = tiempo && tiempo.paraDescarga(new Date());       // otro día, o un ensayo
            const hoy = (otro && otro.fecha) || new Date();
            const info = { sub: DO, fecha: otro ? otro.texto : fechaLarga(hoy), modo: ops.modo, hoja: ops.hoja, cifras: resumenDescarga(st.modelo, ops.modo) };
            const imgs = [];
            for (let i = 0; i < pags.length; i++) {
                avanza('Dibujando ' + (i ? abreviar(pags[i].titulo) : 'la vista general') + ' · ' + (i + 1) + ' de ' + pags.length, (i + 0.3) / (pags.length + 1));
                await cuadro();
                imgs.push(await capturar(pags[i], ops.modo));
            }
            avanza('Armando el archivo…', pags.length / (pags.length + 1));
            await cuadro();
            const nombre = nombreDescarga(ops.fmt, ops.modo, hoy, otro && otro.prefijo);
            if (ops.fmt === 'pdf') hacerPdf(pags, imgs, info, nombre);
            else if (ops.fmt === 'docx') await hacerDocx(pags, imgs, info, nombre);
            else await hacerPptx(pags, imgs, info, nombre);
            prepCerrar();
            aviso('Listo: se descargó «' + nombre + '».');
        } catch (err) {
            prepCerrar();
            aviso('No se pudo descargar: ' + mensaje(err), true);
        } finally {
            _descargando = false;
        }
    }

    function dialogoDescargar() {
        if (!st.modelo) return;
        const caja = $('og-dialogo');
        const desplegadas = conEquipo().filter(n => st.abiertos.has(n.clave)).length;
        const ops = Object.assign({}, elegidoDescarga, { modo: st.modo, equipos: desplegadas ? 'mapa' : 'no' });
        const pintarD = () => {
            const f = FORMATOS[ops.fmt];
            const n = paginasDescarga(st.modelo, opcionesDescarga(ops), ops.porArea).length;
            const que = n > 1 ? 'la vista general y ' + (n - 1) + ' área' + (n - 1 === 1 ? '' : 's') : 'la vista general';
            caja.innerHTML = '<div class="og-dlg og-dsc" role="dialog" aria-modal="true" aria-labelledby="og-dsc-t">'
                + '<h6 id="og-dsc-t"><i class="fas fa-download" aria-hidden="true" style="color:#1565c0"></i> Descargar el organigrama</h6>'
                + '<p class="og-dlg-de">Se arma aquí mismo, con los colores y los nombres de áreas que ves ahora.</p>'
                + '<div class="og-dsc-fmt" role="radiogroup" aria-label="Formato">'
                + Object.keys(FORMATOS).map(k => {
                    const x = FORMATOS[k];
                    return '<button type="button" role="radio" aria-checked="' + (k === ops.fmt) + '" data-fmt="' + k + '" style="--c:' + x.c + '"' + (k === ops.fmt ? ' class="on"' : '') + '>'
                        + '<i class="fas ' + x.i + '" aria-hidden="true"></i><span><b>' + x.t + '</b><small>' + x.d + '</small></span></button>';
                }).join('') + '</div>'
                + '<div class="og-dsc-fila"><span>Qué muestra</span><div class="og-dsc-seg" role="group">'
                + '<button type="button" data-modo="personas"' + (ops.modo === 'personas' ? ' class="on"' : '') + '>Personas</button>'
                + '<button type="button" data-modo="cargos"' + (ops.modo === 'cargos' ? ' class="on"' : '') + '>Solo cargos</button></div></div>'
                + '<div class="og-dsc-fila"><span>Equipos</span><div class="og-dsc-seg" role="group" aria-label="Cómo salen los equipos">'
                + [['no', 'Solo el número']].concat(desplegadas ? [['mapa', 'Como en el mapa (' + desplegadas + ')']] : [], [['todos', 'Todos desplegados']])
                    .map(x => '<button type="button" data-equipos="' + x[0] + '"' + (ops.equipos === x[0] ? ' class="on"' : '') + '>' + x[1] + '</button>').join('')
                + '</div></div>'
                + (ops.fmt !== 'pptx' ? '<div class="og-dsc-fila"><span>Hoja</span><div class="og-dsc-seg" role="group">'
                    + '<button type="button" data-hoja="carta"' + (ops.hoja === 'carta' ? ' class="on"' : '') + '>Carta</button>'
                    + '<button type="button" data-hoja="doble"' + (ops.hoja === 'doble' ? ' class="on"' : '') + '>Doble carta</button></div></div>' : '')
                + '<label class="og-dlg-chk"><input type="checkbox" id="og-dsc-areas"' + (ops.porArea ? ' checked' : '') + '> Además, una ' + (ops.fmt === 'pptx' ? 'diapositiva' : 'página') + ' por cada subdirección y área con equipo (se lee mucho mejor)</label>'
                + '<div class="og-dsc-res"><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i>Saldrán <b>' + (n + 1) + ' ' + f.pag + '</b>: una portada, ' + que + '.</div>'
                + '<div class="og-dlg-bot"><button type="button" class="og-b-sec" data-r="no">Cancelar</button>'
                + '<button type="button" class="og-b-pri" data-r="ok"><i class="fas fa-download" aria-hidden="true"></i> Descargar ' + f.t + '</button></div></div>';
        };
        const cerrar = () => { caja.hidden = true; caja.innerHTML = ''; caja.onclick = null; caja.onkeydown = null; caja.onchange = null; };
        pintarD();
        caja.hidden = false;
        caja.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } };
        caja.onchange = e => { if (e.target.id === 'og-dsc-areas') { ops.porArea = e.target.checked; pintarD(); } };
        caja.onclick = e => {
            if (e.target === caja) { cerrar(); return; }
            const b = e.target.closest('button');
            if (!b) return;
            if (b.dataset.fmt) { ops.fmt = b.dataset.fmt; pintarD(); caja.querySelector('[data-fmt="' + ops.fmt + '"]').focus(); return; }
            if (b.dataset.modo) { ops.modo = b.dataset.modo; pintarD(); return; }
            if (b.dataset.equipos) { ops.equipos = b.dataset.equipos; pintarD(); return; }
            if (b.dataset.hoja) { ops.hoja = b.dataset.hoja; pintarD(); return; }
            if (b.dataset.r === 'no') { cerrar(); return; }
            if (b.dataset.r === 'ok') {
                Object.assign(elegidoDescarga, { fmt: ops.fmt, porArea: ops.porArea, hoja: ops.hoja });
                cerrar();
                descargar(ops);
            }
        };
        const ok = caja.querySelector('[data-r=ok]');
        if (ok) ok.focus();
    }


    /* ---------- Ayuda: cómo usar el organigrama ---------- */

    function dialogoAyuda(pestana) {
        const caja = $('og-dialogo');
        if (!caja) return;
        const editor = Boolean(st.ctx && st.ctx.puedeEditar);
        const tactil = esTactil();
        const it = (icono, color, titulo, texto) => '<div class="og-ayuda-it" style="--c:' + color + '"><i class="fas ' + icono + '" aria-hidden="true"></i><div><b>' + titulo + '</b><p>' + texto + '</p></div></div>';
        const PESTANAS = [
            { k: 'ver', t: 'Moverte y ver', html: () => '<div class="og-ayuda-grid">'
                + it('fa-hand', '#12304f', 'Moverte', tactil ? 'Desliza con un dedo para recorrer el organigrama.' : 'Arrastra el fondo con el mouse. También con las flechas <kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd>.')
                + it('fa-magnifying-glass-plus', '#1f5f99', 'Acercar y alejar', tactil ? 'Pellizca con dos dedos, o usa <b>−</b> y <b>+</b> de arriba.' : 'Con la rueda del mouse, donde esté el cursor. O con <b>−</b> / <b>+</b> de arriba, o <kbd>+</kbd> <kbd>−</kbd> del teclado.')
                + it('fa-expand', '#0f766e', 'Ver todo', 'El botón <i class="fas fa-expand"></i> (o la tecla <kbd>0</kbd>) acomoda el organigrama completo en la pantalla.')
                + it('fa-hand-pointer', '#b45309', 'Ver un área', (tactil ? 'Toca' : 'Haz clic en') + ' una tarjeta: a la derecha se abre quién está ahí, su titular y sus plazas. ' + (tactil ? '' : 'Con doble clic la acercas.'))
                + it('fa-users-viewfinder', '#8f2746', 'Desplegar a su equipo', (tactil ? 'Toca' : 'Haz clic en') + ' el <b>número</b> de una tarjeta: debajo salen las personas a su cargo, con su puesto y su nivel. Otra vez, y queda sólo el número. Con «Equipos» <i class="fas fa-angles-down"></i> <i class="fas fa-angles-up"></i>, arriba, se hace con todas.')
                + it('fa-search', '#12304f', 'Buscar', 'Escribe un nombre, puesto o área en «Buscar» y elige el resultado: te lleva directo a su tarjeta, o a la persona dentro de su equipo.')
                + it('fa-clock-rotate-left', '#b45309', 'En el tiempo', '«En el tiempo» enseña cómo estaba el organigrama en meses pasados: mueve la barra, o toca ▶ para verlo pasar. Las cifras dicen quién llegó, se fue o cambió de área desde entonces.')
                + it('fa-flask', '#0f766e', '¿Qué pasa si…?', 'Un ensayo: mueve personas y áreas, simula una baja o un ascenso y ve qué queda sin titular. Nada se guarda; lo puedes descargar o copiar.')
                + it('fa-image-portrait', '#8f2746', 'Foto en grande', tactil ? 'En el panel, toca la persona para ver su ficha.' : 'Pasa el mouse sobre una foto para verla en grande.')
                + it('fa-briefcase', '#5d7086', 'Personas o Solo cargos', '«Solo cargos» enseña los puestos y las vacantes, sin nombres: útil para presentar la estructura.')
                + it('fa-users', '#2b7a4b', 'Quién más lo ve', 'Arriba aparecen las iniciales de quien tiene abierto el organigrama al mismo tiempo. Lo que cambien se ve aquí solo.')
                + '</div>' },
            { k: 'personas', t: 'Acomodar personas', html: () => (editor ? '' : '<div class="og-ayuda-nota" style="margin:0 0 .7rem"><i class="fas fa-lock me-1"></i>Esto lo hace quien tiene permiso de edición en Colaboradores.</div>')
                + '<div class="og-ayuda-grid">'
                + it('fa-right-left', '#1f5f99', 'Cambiar a alguien de área', 'En el panel, junto a la persona, el botón <i class="fas fa-right-left"></i>; luego ' + (tactil ? 'toca' : 'haz clic en') + ' la tarjeta del área nueva. También puedes arrastrarla desde el panel hasta la tarjeta.')
                + it('fa-star', '#b45309', 'Titular del área', 'La <i class="fas fa-star"></i> la pone como quien encabeza el área (su foto sale en la tarjeta). Para quitarla, la media estrella.')
                + it('fa-sitemap', '#0f766e', 'A cargo de dos áreas', 'Al llevar a alguien a otra área, elige «Sólo a cargo (no cambia de área)»: se queda en la suya y además encabeza la otra.')
                + it('fa-user-plus', '#12304f', 'Agregar persona', '«Agregar persona» (arriba) o «Agregar persona a esta área» en el panel: busca a quien ya está en Colaboradores y llévala al área.')
                + it('fa-rotate-left', '#5d7086', 'Deshacer', 'Cada cambio muestra «Deshacer» unos segundos. Se guarda en la ficha de la persona y en su historial.')
                + it('fa-user-clock', '#8f2746', 'Sin área', 'El botón «Sin área» lista a quien le falta capturar dónde trabaja, para acomodarlo.')
                + '</div>' },
            { k: 'areas', t: 'Áreas y tarjetas', html: () => (editor ? '' : '<div class="og-ayuda-nota" style="margin:0 0 .7rem"><i class="fas fa-lock me-1"></i>Esto lo hace quien tiene permiso de edición en Colaboradores.</div>')
                + '<div class="og-ayuda-grid">'
                + it('fa-arrows-up-down-left-right', '#12304f', 'Que un área dependa de otra', (tactil ? 'Deja presionada una tarjeta y arrástrala' : 'Arrastra una tarjeta') + ' sobre otra. Te pregunta: «Que dependa» (queda a su cargo) o «Unir» (son la misma).')
                + it('fa-pen', '#1f5f99', 'Editar la tarjeta', 'Elige el área y toca el lápiz (abajo a la derecha de la tarjeta): nombre del área, texto del cargo y si se ve su línea.')
                + it('fa-plus', '#0f766e', 'Agregar un área', 'En el panel del área, «Agregar área a su cargo»: eliges el tipo (gerencia, coordinación, jefatura u otro) y el nombre.')
                + it('fa-trash-can', '#b91c1c', 'Borrar una tarjeta', 'En el panel, «Borrar tarjeta». Si tiene gente, te pregunta a dónde pasa. Nada se pierde: queda en «Borradas».')
                + it('fa-box-archive', '#5d7086', 'Borradas', 'El botón «Borradas» enseña las tarjetas que se quitaron o unieron; «Regresar» las pone de nuevo en su lugar.')
                + it('fa-clone', '#b45309', 'Parecidas', '«Parecidas» avisa de áreas que parecen la misma escrita de dos formas, para unirlas o marcar que son distintas.')
                + '</div>' },
            { k: 'mas', t: 'Colores y descargar', html: () => '<div class="og-ayuda-grid">'
                + it('fa-palette', '#8f2746', 'Colores', 'El botón <i class="fas fa-palette"></i> cambia el color de subdirecciones, gerencias y coordinaciones. Con permiso de edición, quedan para todos.')
                + it('fa-download', '#1f5f99', 'Descargar', '«Descargar» lo da en PDF, Word o PowerPoint, con portada, la vista general y una página por subdirección; eliges si salen sólo los números o los equipos desplegados. Se arma en tu equipo.')
                + it('fa-keyboard', '#12304f', 'Atajos', '<kbd>+</kbd> <kbd>−</kbd> acercar · <kbd>0</kbd> ver todo · flechas para recorrer · <kbd>?</kbd> esta ayuda · <kbd>Esc</kbd> cancelar.')
                + it('fa-circle-info', '#0f766e', '¿De dónde sale?', 'De Colaboradores: cada quien aparece donde está comisionado y, si no, en su plaza. Las vacantes se ven como «Vacante».')
                + '</div>' },
        ];
        let actual = PESTANAS.some(p => p.k === pestana) ? pestana : 'ver';
        const pintar = () => {
            caja.innerHTML = '<div class="og-dlg og-ayuda" role="dialog" aria-modal="true" aria-labelledby="og-ayuda-t">'
                + '<div class="og-ayuda-cab"><i class="fas fa-circle-question" aria-hidden="true"></i><div><h6 id="og-ayuda-t">Cómo usar el organigrama</h6>'
                + '<small>' + (editor ? 'Tienes permiso para acomodar personas y áreas.' : 'Puedes recorrerlo, buscar y descargarlo.') + '</small></div></div>'
                + '<div class="og-ayuda-tabs" role="tablist">' + PESTANAS.map(p => '<button type="button" role="tab" aria-selected="' + (p.k === actual) + '" data-tab="' + p.k + '"' + (p.k === actual ? ' class="on"' : '') + '>' + p.t + '</button>').join('') + '</div>'
                + '<div class="og-ayuda-cuerpo">' + PESTANAS.find(p => p.k === actual).html() + '</div>'
                + '<div class="og-ayuda-pie"><button type="button" class="og-b-pri" data-r="ok">Entendido</button></div></div>';
        };
        const cerrar = () => { caja.hidden = true; caja.innerHTML = ''; caja.onclick = null; caja.onkeydown = null; };
        pintar();
        caja.hidden = false;
        caja.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(); } };
        caja.onclick = e => {
            if (e.target === caja) { cerrar(); return; }
            const t = e.target.closest('[data-tab]');
            if (t) { actual = t.dataset.tab; pintar(); caja.querySelector('[data-tab="' + actual + '"]').focus(); return; }
            if (e.target.closest('[data-r="ok"]')) cerrar();
        };
        const ok = caja.querySelector('[data-r=ok]');
        if (ok) ok.focus();
    }

    function mostrarPista() {
        const h = $('og-hint');
        if (!h) return;
        const acomoda = Boolean(st.ctx && st.ctx.puedeEditar && st.areasOk);
        h.innerHTML = esTactil()
            ? '<i class="fas fa-hand-pointer" aria-hidden="true"></i> Desliza para moverte · pellizca para acercar · ' + (acomoda ? 'deja presionada un área para acomodarla' : 'toca un área para ver quién está')
            : '<i class="fas fa-hand" aria-hidden="true"></i> Arrastra ' + (acomoda ? 'el fondo ' : '') + 'para moverte · rueda para acercar o alejar · ' + (acomoda ? 'arrastra un área sobre otra para que dependa de ella o unirlas' : 'doble clic en un área para verla de cerca');
        h.innerHTML += ' · toca el <b>número</b> de una tarjeta para desplegar a su equipo · <b>?</b> ayuda';
        h.classList.remove('fuera');
        clearTimeout(_pistaT);
        _pistaT = setTimeout(() => h.classList.add('fuera'), 9000);
    }

    /**
     * Abre el organigrama. ctx (lo pone index.html):
     *   cargar(forzar) → registros de agenda_2026 · get(r, clave) · columna(clave)
     *   policy · puedeEditar · cliente() · guardar(num, cambios) · historial(num, cambios)
     *   fotoBase · fotoExts · verFicha(registro) · contenedor
     */
    async function abrir(ctx) {
        st.ctx = ctx;
        renovarMinis();
        const el = crearModal();
        if (tiempo) { tiempo.reiniciar(); st.ctx = ctx; }
        terminarColocar();           // cada vez que se abre, empieza limpio
        st.sel = null;
        const bs = root.bootstrap;
        if (bs) bs.Modal.getOrCreateInstance(el).show();
        try {
            await recargar(false);
            conectarTiempoReal();
            if (!st.ajustado && (el.classList.contains('show') || !bs)) { st.ajustado = true; vistaInicial(false); }
        } catch (err) {
            const l = $('og-lienzo');
            if (l) l.innerHTML = '<div class="og-carga">No se pudo armar el organigrama: ' + esc(mensaje(err)) + '</div>';
        }
    }

    return Object.freeze({
        NIVELES, SIN_AREA, TABLA_TITULARES, TABLA_AREAS,
        claveDe, resolverRuta, ubicar, esAncestro, puntajeNivel, esJefe, elegirTitular,
        prepararAreas, remapear, puedeDepender, puedeUnir, caminoDe, parecido, nombreBase, llaveDistintas,
        construirModelo, titularesDelMapa, cambiosParaMover, cambiosParaIncluir, abreviar, dibujarLienzo, dibujarPanel,
        paginasDescarga, resumenDescarga, armarDocx, nombreDescarga,
        abrir,
    });
});
