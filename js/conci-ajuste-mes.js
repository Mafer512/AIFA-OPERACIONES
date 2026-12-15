/* ==========================================================================
   Conciliación › Manifiestos: Conciliación del mes
   --------------------------------------------------------------------------
   En los primeros 15 días de cada mes se divide lo del mes en curso y lo del
   anterior: lo que se cerró (CIERRE SUBSECRETARIA) en este mes pero tiene
   FECHA del mes anterior pasa a ese mes. Ejemplo, 14/12/2026: 15,194
   pasajeros y 981 t de noviembre que se registraron en diciembre.

     · El cierre del último día del mes anterior suma la diferencia al mes, al
       año y al histórico ("Cierre al 30 Nov.").
     · Desde el cierre del ajuste, el acumulado del mes en curso la resta (en
       enero, también el año); el histórico no cambia ("Ajuste al 14 Dic.").

   El botón da un previo de las cantidades, pide confirmación y contraseña
   (como el Cierre de Subsecretaría), registra el ajuste en
   conciliacion_ajustes_mes (migración 080, una vez por mes) y arroja el
   mensaje para la Superioridad. Los reportes y el SWEAR lo aplican desde ahí
   (ConciSaldosOficio.deltaAjustes).
   ========================================================================== */
(function () {
    'use strict';

    const MES_CORTO = ['Ene.', 'Feb.', 'Mar.', 'Abr.', 'May.', 'Jun.',
        'Jul.', 'Ago.', 'Sep.', 'Oct.', 'Nov.', 'Dic.'];
    const MES_LARGO = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
        'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const DIA_LIMITE = 15;

    const el = id => document.getElementById(id);
    const dos = n => String(n).padStart(2, '0');
    const numero = n => Math.round(Number(n) || 0).toLocaleString('es-MX');
    // Como en el oficio: "163 (154 Nacionales, 09 Internacionales)".
    const cifra = n => {
        const v = Math.round(Number(n) || 0);
        return v >= 0 && v < 10 ? dos(v) : numero(v);
    };
    const esc = v => (typeof window.escapeHTML === 'function') ? window.escapeHTML(v) : String(v ?? '');

    function hoyIso(fecha = new Date()) {
        return `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}`;
    }

    /** "AAAA-MM" del mes anterior al de una fecha AAAA-MM-DD. */
    function mesAnterior(iso) {
        const [a, m] = iso.split('-').map(Number);
        return m === 1 ? `${a - 1}-12` : `${a}-${dos(m - 1)}`;
    }

    /** ¿Se puede hacer hoy? Del día 1 al 15 del mes. */
    function habilitado(iso = hoyIso()) {
        return Number(iso.slice(8, 10)) <= DIA_LIMITE;
    }

    /** "14 Dic. 2026". */
    function fechaTexto(iso) {
        const [a, m, d] = iso.split('-').map(Number);
        return `${dos(d)} ${MES_CORTO[m - 1]} ${a}`;
    }
    const nombreMes = mes => `${MES_LARGO[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;
    const fechaCorta = iso => iso.split('-').reverse().join('/');

    /* ── cifras ─────────────────────────────────────────────────────────── */

    function tercia(bloque, campo) {
        const nacional = bloque.LLEGADA.NACIONAL[campo] + bloque.SALIDA.NACIONAL[campo];
        const internacional = bloque.LLEGADA.INTERNACIONAL[campo] + bloque.SALIDA.INTERNACIONAL[campo];
        return { total: nacional + internacional, nacional, internacional };
    }

    /**
     * La diferencia: lo cerrado en el mes de fechaCorte (hasta ese cierre)
     * con FECHA del mes anterior, con las fórmulas del oficio (operaciones como
     * las cuenta el oficio, toneladas enteras repartidas día por día).
     */
    function diferencia(datos, colCarga, fechaCorte) {
        const P = window.conciReportesPasajeros;
        const C = window.conciReportesCarga;
        const mes = mesAnterior(fechaCorte);
        const colFecha = datos.columnas.fecha;
        const colCierre = datos.columnas.cierre;
        const filas = datos.filas.filter(f => {
            const fecha = P.aIso(f[colFecha]);
            const cierre = P.aIso(f[colCierre]);
            return fecha && cierre && fecha.slice(0, 7) === mes
                && cierre.slice(0, 7) === fechaCorte.slice(0, 7) && cierre <= fechaCorte;
        });
        const pax = P.agregar({ ...datos, filas, sinSaldos: true }, fechaCorte).sub.actual.mes;
        const carga = C.agregar({ filas, columnas: colCarga, sinSaldos: true }, fechaCorte).sub.actual.mes;
        const ton = C.toneladas(carga).enteras;
        const ops = C.totales(carga);
        return {
            mes,
            fecha: fechaCorte,
            renglones: filas.length,
            pasajeros: { pax: tercia(pax, 'pax'), ops: tercia(pax, 'ops') },
            carga: {
                ton: { total: ton.total, nacional: ton.nacional, internacional: ton.internacional },
                ops: { total: ops.total.ops, nacional: ops.nacional.ops, internacional: ops.internacional.ops }
            }
        };
    }

    const sinDiferencia = a => !a.pasajeros.pax.total && !a.pasajeros.ops.total && !a.carga.ton.total && !a.carga.ops.total;

    /**
     * Las cifras del mensaje SWEAR (conciMensajeEnvio.calcular) del cierre del
     * mes anterior y del corte del ajuste. Si el ajuste aún no se registra,
     * se calculan con él de prueba (el previo).
     */
    function cifrasAjuste(datos, colCarga, ajuste) {
        const M = window.conciMensajeEnvio;
        const S = window.ConciSaldosOficio;
        const calcular = () => ({
            cierre: M.calcular(datos, colCarga, S.finDeMes(ajuste.mes)),
            corte: M.calcular(datos, colCarga, ajuste.fecha)
        });
        return S.ajusteDeMes(ajuste.mes) ? calcular() : S.probarAjuste(ajuste, calcular);
    }

    /* ── texto ──────────────────────────────────────────────────────────── */

    /** El mensaje para la Superioridad, renglón por renglón. */
    function componer({ ajuste, cierre, corte }) {
        const finMes = cierre.fechaIso;
        const anioCierre = Number(finMes.slice(0, 4));
        const anio = Number(corte.fechaIso.slice(0, 4));
        const desglose = (inciso, etiqueta, c) =>
            `${inciso}.\t${etiqueta}: ${numero(c.total)} (${cifra(c.nacional)} Nacionales, ${cifra(c.internacional)} Internacionales).`;
        const bloque = c => [
            desglose('a', 'Pasajeros', c.pax),
            desglose('b', 'Operaciones', c.opsPax),
            '',
            desglose('c', 'Carga', c.carga),
            desglose('d', 'Operaciones', c.opsCarga)
        ];
        const totales = c => [
            `a.\tPasajeros: ${numero(c.pax.total)}`,
            `b.\tCarga (toneladas): ${numero(c.carga.total)}`
        ];
        const variacion = (actual, previo) => {
            if (!previo) return `(sin dato de ${anio - 1})`;
            const pct = ((actual - previo) / previo) * 100;
            const flecha = pct > 0 ? '⬆️' : pct < 0 ? '⬇️' : '➡️';
            return `(${flecha} ${Math.abs(pct).toFixed(2)} %)`;
        };
        const c = corte.cifras;
        const al = `del 1 de Ene. al ${fechaTexto(corte.fechaIso)}`;
        return [
            'En cumplimiento a lo ordenado, se remite a esa Superioridad el consolidado de los datos referente a los '
                + 'pasajeros y carga (en toneladas) que transitaron por el AIFA, en el concepto de que se realizó el ajuste '
                + 'de pasajeros y carga de conformidad con los registros operacionales definitivos, como a continuación se indica:',
            '',
            `I.\tCierre al ${fechaTexto(finMes)}:`,
            '',
            `A.\tAcumulado de ${nombreMes(ajuste.mes)}:`,
            ...totales(cierre.cifras.mes),
            '',
            `B.\tAcumulado ${anioCierre}:`,
            ...totales(cierre.cifras.anio),
            '',
            'C.\tAcumulado desde el inicio de operaciones:',
            ...totales(cierre.cifras.historico),
            '',
            `II.\tAjuste al ${fechaTexto(corte.fechaIso)}:`,
            '',
            `A.\t${fechaTexto(corte.fechaIso)}:`,
            ...bloque(c.dia),
            '',
            `B.\tAcumulado de ${nombreMes(corte.fechaIso.slice(0, 7))}:`,
            ...bloque(c.mes),
            '',
            `C.\tAcumulado en el año ${anio}:`,
            ...bloque(c.anio),
            '',
            'D.\tAcumulado desde el inicio de operaciones AIFA:',
            ...bloque(c.historico),
            '',
            `III.\tPorcentaje de variación en acumulados anuales (${anio - 1} vs ${anio})`,
            '',
            `A.\tAcumulado de pasajeros ${al}: ${numero(c.anio.pax.total)} ${variacion(c.anio.pax.total, corte.anioAnterior.pax)}.`,
            `B.\tAcumulado de carga ${al}: ${numero(c.anio.carga.total)} ${variacion(c.anio.carga.total, corte.anioAnterior.carga)}.`,
            '',
            `En el concepto de que la diferencia es de ${numero(ajuste.pasajeros.pax.total)} pasajeros y `
                + `${numero(ajuste.carga.ton.total)} toneladas de carga, datos que fueron registrados en el mes de `
                + `${MES_LARGO[Number(corte.fechaIso.slice(5, 7)) - 1]} y corresponden al mes de ${nombreMes(ajuste.mes)} `
                + 'realizándose el ajuste correspondiente.'
        ].join('\n');
    }

    /* ── ventana ────────────────────────────────────────────────────────── */

    let datos = null;
    let columnasCarga = null;
    let pendiente = null;      // el ajuste del previo, listo para registrar

    function estado(texto) {
        const e = el('conci-aj-estado');
        if (e) e.textContent = texto || '';
    }
    function alerta(id, html) {
        const a = el(id);
        if (!a) return;
        a.innerHTML = html || '';
        a.classList.toggle('d-none', !html);
    }
    const aviso = html => alerta('conci-aj-aviso', html);
    const error = html => alerta('conci-aj-error', html);
    const exito = html => alerta('conci-aj-exito', html);

    function puede() {
        const m = window.conciCierreSubsecretaria;
        return !m || typeof m.puedeCerrar !== 'function' || m.puedeCerrar();
    }

    /** El botón de la barra: del 1 al 15 y para quien puede cerrar. */
    function pintarBoton() {
        const b = el('btn-conci-ajuste-mes');
        if (!b) return;
        const hoy = hoyIso();
        const dentro = habilitado(hoy);
        b.disabled = !dentro;
        b.title = dentro
            ? `Conciliación del mes: pasar a ${nombreMes(mesAnterior(hoy))} lo que se registró este mes (hasta el día ${DIA_LIMITE})`
            : `La Conciliación del mes se habilita del 1 al ${DIA_LIMITE} de cada mes`;
    }

    function renglonTabla(etiqueta, antes, despues, campo) {
        const celda = (a, d) => a === d
            ? `<td class="text-end">${numero(d)}</td>`
            : `<td class="text-end"><span class="text-muted text-decoration-line-through me-1">${numero(a)}</span><strong>${numero(d)}</strong></td>`;
        return `<tr><th scope="row" class="fw-normal">${esc(etiqueta)}</th>`
            + celda(antes.pax[campo], despues.pax[campo]) + celda(antes.carga[campo], despues.carga[campo]) + '</tr>';
    }

    /** El previo: la diferencia y cómo quedan los acumulados. */
    function pintarPrevio(ajuste, antes, despues) {
        const p = ajuste.pasajeros;
        const c = ajuste.carga;
        const lado = t => `${numero(t.total)} <span class="text-muted small">(${numero(t.nacional)} nac. / ${numero(t.internacional)} int.)</span>`;
        const finMes = window.ConciSaldosOficio.finDeMes(ajuste.mes);
        const mesCorte = ajuste.fecha.slice(0, 7);
        const filas = [
            ['mes', `Acumulado de ${nombreMes(ajuste.mes)} (cierre ${fechaCorta(finMes)})`, 'cierre'],
            ['anio', `Acumulado ${finMes.slice(0, 4)} al ${fechaCorta(finMes)}`, 'cierre'],
            ['historico', `Desde el inicio al ${fechaCorta(finMes)}`, 'cierre'],
            ['mes', `Acumulado de ${nombreMes(mesCorte)} al ${fechaCorta(ajuste.fecha)}`, 'corte'],
            ['anio', `Acumulado ${ajuste.fecha.slice(0, 4)} al ${fechaCorta(ajuste.fecha)}`, 'corte'],
            ['historico', `Desde el inicio al ${fechaCorta(ajuste.fecha)}`, 'corte']
        ];
        const caja = el('conci-aj-previo');
        if (!caja) return;
        caja.innerHTML = `
            <p class="small mb-2">Registrado en <strong>${esc(nombreMes(mesCorte))}</strong> (cierres hasta el ${esc(fechaCorta(ajuste.fecha))})
               con FECHA de <strong>${esc(nombreMes(ajuste.mes))}</strong>${ajuste.renglones != null ? ` · ${numero(ajuste.renglones)} renglones` : ''}:</p>
            <table class="table table-sm table-bordered align-middle mb-3 conci-aj-tabla">
                <thead class="table-light"><tr><th></th><th class="text-end">Cantidad</th><th class="text-end">Operaciones</th></tr></thead>
                <tbody>
                    <tr><th scope="row" class="fw-normal">Pasajeros</th><td class="text-end">${lado(p.pax)}</td><td class="text-end">${lado(p.ops)}</td></tr>
                    <tr><th scope="row" class="fw-normal">Carga (toneladas)</th><td class="text-end">${lado(c.ton)}</td><td class="text-end">${lado(c.ops)}</td></tr>
                </tbody>
            </table>
            <p class="small mb-2">Así quedan los acumulados (tachado: sin el ajuste):</p>
            <table class="table table-sm table-bordered align-middle mb-0 conci-aj-tabla">
                <thead class="table-light"><tr><th></th><th class="text-end">Pasajeros</th><th class="text-end">Carga (t)</th></tr></thead>
                <tbody>
                    ${filas.map(([alcance, etiqueta, cual]) => renglonTabla(etiqueta,
                        resumen(antes[cual].cifras[alcance]), resumen(despues[cual].cifras[alcance]), 'total')).join('')}
                </tbody>
            </table>`;
    }
    const resumen = c => ({ pax: c.pax, carga: c.carga });

    function mostrarConfirmacion(visible) {
        el('conci-aj-confirmar')?.classList.toggle('d-none', !visible);
        const b = el('btn-conci-aj-realizar');
        if (b) { b.classList.toggle('d-none', !visible); b.disabled = true; }
        const pw = el('conci-aj-password');
        if (pw) pw.value = '';
        const ok = el('conci-aj-confirmo');
        if (ok) ok.checked = false;
    }

    function revisarListo() {
        const b = el('btn-conci-aj-realizar');
        if (b) b.disabled = !(pendiente && el('conci-aj-confirmo')?.checked && el('conci-aj-password')?.value);
    }

    function ponerMensaje(texto) {
        const t = el('conci-aj-texto');
        if (t) t.value = texto || '';
        const copiar = el('btn-conci-aj-copiar');
        if (copiar) copiar.disabled = !texto;
    }

    async function leerDatos(forzar) {
        const P = window.conciReportesPasajeros;
        const C = window.conciReportesCarga;
        const M = window.conciMensajeEnvio;
        if (!P || !C || !M || !window.ConciSaldosOficio) throw new Error('No se cargaron los reportes de Conciliación: recarga la página.');
        if (forzar || !datos) {
            window.dispatchEvent(new CustomEvent('conciliacion:manifiestos-cambiaron'));
            if (typeof window._ensureConciAirlineCatalog === 'function') {
                try { await window._ensureConciAirlineCatalog(); } catch (_) { /* se usa lo capturado */ }
            }
            datos = M.conCierre(await P.leer(hoyIso(), n => estado(`Leyendo manifiestos… ${numero(n)}`)));
            columnasCarga = { ...C.columnas(datos.filas[0] || {}), cierre: datos.columnas.cierre };
        }
    }

    async function preparar() {
        const S = window.ConciSaldosOficio;
        pendiente = null;
        error(''); aviso(''); exito('');
        ponerMensaje('');
        mostrarConfirmacion(false);
        const caja = el('conci-aj-previo');
        if (caja) caja.innerHTML = '';
        estado('Leyendo manifiestos…');
        try {
            if (S && typeof S.cargarAjustesMes === 'function') await S.cargarAjustesMes({ forzar: true });
            await leerDatos(true);
            const hoy = hoyIso();
            const mes = mesAnterior(hoy);
            const hecho = S.ajusteDeMes(mes);
            if (hecho) {
                const cifras = cifrasAjuste(datos, columnasCarga, hecho);
                pintarPrevio(hecho, cifras, cifras);
                ponerMensaje(hecho.mensaje || componer({ ajuste: hecho, ...cifras }));
                exito(hecho.enOficios
                    ? `El ajuste de ${esc(nombreMes(mes))} ya está en los oficios (cierre del ${esc(fechaCorta(hecho.fecha))}).`
                    : `El ajuste de ${esc(nombreMes(mes))} ya se realizó con el cierre del ${esc(fechaCorta(hecho.fecha))}`
                        + `${hecho.realizadoPor ? ` (${esc(hecho.realizadoPor)})` : ''}. Éste es su mensaje.`);
                estado('');
                return;
            }
            if (!habilitado(hoy)) {
                error(`La Conciliación del mes se hace del 1 al ${DIA_LIMITE} de cada mes; el ajuste de ${esc(nombreMes(mes))} ya no se registró a tiempo.`);
                estado('');
                return;
            }
            if (!puede()) {
                error('No tienes privilegio para la Conciliación del mes (el mismo del Cierre de Subsecretaría).');
                estado('');
                return;
            }
            const corte = window.conciMensajeEnvio.ultimoCierre(datos, hoy);
            if (!corte || corte.slice(0, 7) !== hoy.slice(0, 7)) {
                error('Aún no hay Cierre de Subsecretaría de este mes: haz primero el cierre del día.');
                estado('');
                return;
            }
            const ajuste = diferencia(datos, columnasCarga, corte);
            const antes = { cierre: window.conciMensajeEnvio.calcular(datos, columnasCarga, S.finDeMes(mes)),
                corte: window.conciMensajeEnvio.calcular(datos, columnasCarga, corte) };
            const despues = cifrasAjuste(datos, columnasCarga, ajuste);
            pintarPrevio(ajuste, antes, despues);
            ponerMensaje(componer({ ajuste, ...despues }));
            if (sinDiferencia(ajuste)) {
                aviso(`No hay nada de ${esc(nombreMes(mes))} cerrado en ${esc(nombreMes(corte.slice(0, 7)))}: no hay ajuste que hacer.`);
                estado('');
                return;
            }
            pendiente = ajuste;
            aviso(`Revisa las cantidades. Al confirmar, el ajuste de ${esc(nombreMes(mes))} queda registrado con el cierre del `
                + `${esc(fechaCorta(corte))} (una sola vez) y los reportes y el SWEAR lo toman desde ahí.`);
            mostrarConfirmacion(true);
            estado(`${numero(datos.filas.length)} manifiestos leídos · último cierre: ${fechaCorta(corte)}`);
        } catch (e) {
            console.error('[Conciliación del mes]', e);
            error(`No se pudo preparar la conciliación: ${esc(e.message || e)}`);
            estado('');
        }
    }

    async function reautenticar(password) {
        const email = sessionStorage.getItem('currentUser') || '';
        const { error: e } = await window.supabaseClient.auth.signInWithPassword({ email, password });
        if (e) throw new Error('Contraseña incorrecta. No se realizó ningún cambio.');
    }

    async function realizar() {
        if (!pendiente) return;
        const boton = el('btn-conci-aj-realizar');
        const pwEl = el('conci-aj-password');
        let password = pwEl ? pwEl.value : '';
        if (!password || !el('conci-aj-confirmo')?.checked) return;
        if (boton) boton.disabled = true;
        error('');
        estado('Verificando contraseña…');
        try {
            await reautenticar(password);
            password = '';
            if (pwEl) pwEl.value = '';
            estado('Registrando el ajuste…');
            const texto = el('conci-aj-texto')?.value || '';
            const { error: e } = await window.supabaseClient.rpc('conciliacion_registrar_ajuste_mes', {
                p_mes: `${pendiente.mes}-01`,
                p_fecha_corte: pendiente.fecha,
                p_pasajeros: pendiente.pasajeros,
                p_carga: pendiente.carga,
                p_mensaje: texto
            });
            if (e) throw e;
            const mes = pendiente.mes;
            pendiente = null;
            mostrarConfirmacion(false);
            await window.ConciSaldosOficio.cargarAjustesMes({ forzar: true });
            window.dispatchEvent(new CustomEvent('conciliacion:manifiestos-cambiaron'));
            aviso('');
            exito(`Ajuste de ${esc(nombreMes(mes))} realizado. Copia el mensaje para la Superioridad.`);
            estado('');
        } catch (e) {
            console.error('[Conciliación del mes]', e);
            error(esc(e.message || e));
            estado('');
            revisarListo();
        } finally {
            password = '';
            if (pwEl) pwEl.value = '';
        }
    }

    async function copiar() {
        const texto = el('conci-aj-texto');
        const boton = el('btn-conci-aj-copiar');
        if (!texto || !texto.value) return false;
        let copiado = false;
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                await navigator.clipboard.writeText(texto.value);
                copiado = true;
            }
        } catch (_) { /* sin permiso: respaldo */ }
        if (!copiado) {
            texto.focus();
            texto.select();
            try { copiado = document.execCommand('copy'); } catch (_) { copiado = false; }
        }
        if (boton) {
            clearTimeout(boton._conciRestaurar);
            const original = '<i class="fas fa-copy me-1" aria-hidden="true"></i>Copiar mensaje';
            boton.innerHTML = copiado
                ? '<i class="fas fa-check me-1" aria-hidden="true"></i>¡Copiado!'
                : '<i class="fas fa-keyboard me-1" aria-hidden="true"></i>Cópialo con Ctrl+C';
            boton._conciRestaurar = setTimeout(() => { boton.innerHTML = original; }, 2500);
        }
        return copiado;
    }

    function abrir() {
        const modal = el('modalConciAjusteMes');
        if (!modal) return undefined;
        if (window.bootstrap && window.bootstrap.Modal) window.bootstrap.Modal.getOrCreateInstance(modal).show();
        return preparar();
    }

    document.addEventListener('DOMContentLoaded', () => {
        pintarBoton();
        el('btn-conci-ajuste-mes')?.addEventListener('click', abrir);
        el('btn-conci-aj-realizar')?.addEventListener('click', realizar);
        el('btn-conci-aj-copiar')?.addEventListener('click', copiar);
        el('btn-conci-aj-actualizar')?.addEventListener('click', preparar);
        el('conci-aj-confirmo')?.addEventListener('change', revisarListo);
        el('conci-aj-password')?.addEventListener('input', revisarListo);
        el('conci-aj-password')?.addEventListener('keydown', ev => {
            if (ev.key === 'Enter' && !el('btn-conci-aj-realizar')?.disabled) realizar();
        });
        // Al cambiar de día con la página abierta.
        setInterval(pintarBoton, 10 * 60 * 1000);
    });

    window.conciAjusteMes = { abrir, preparar, diferencia, cifrasAjuste, componer, mesAnterior, habilitado, fechaTexto };
})();
