// ═══════════════════════════════════════════════════════════════════════════
// AIFA OPERACIONES — Edge Function: agenda-alertas
//
// Manda al teléfono los avisos de la Agenda de Comités:
//   · los automáticos que ya tocan (la base decide cuáles: agenda_alertas_preparar)
//   · los que un administrador mandó con «Enviar alerta»
//   · las pruebas de «Enviarme una prueba»
// y los de Seguimiento: «tarea entregada, lista para validar» a quien valida
// (db/seguimiento_entregas_push.sql), «tienes una tarea nueva», «validada»,
// «regresada» (db/seguimiento_notificaciones.sql), «incompleta» (db/seguimiento_incompleta.sql)
// y «te toca una subtarea» (db/seguimiento_subtareas_responsables.sql) y las entregas de subtareas
// (db/seguimiento_entrega_subtareas.sql), en la misma fila.
// Los recordatorios del Calendario privado van aparte, en su propia fila que nadie puede leer
// (db/calendario_avisos.sql).
//
// La llama el reloj de la base cada 10 minutos (db/agenda_alertas_push.sql) y la
// app justo después de «Enviar alerta». Sólo manda lo que está en la fila de la
// base; quién recibe qué lo decide la base, no quien la llama.
//
//   POST { modo: 'clave' }   → { clave }  la llave pública para suscribir teléfonos
//   POST { modo: 'enviar' }  → { preparadas, enviadas, entregados, sin_dispositivo, fallidas }
//   POST { modo: 'calendario' } → sólo los recordatorios del Calendario (su reloj de cada minuto)
//
// Secretos (Edge Functions → Secrets):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:…)
//   SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY ya vienen puestos por Supabase.
// ═══════════════════════════════════════════════════════════════════════════

import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/* Colores de cada área (los mismos de la Agenda, js/agenda.js AG_AREA). */
const AREA_COLOR: Record<string, string> = {
    DG: '#0ea5e9', DO: '#059669', DPE: '#12304f', DCS: '#2563eb', DA: '#d97706', DJ: '#ef4444',
    GPE: '#0284c7', SMS: '#06b6d4', 'SD-SO': '#0ea5e9', 'SD-SA': '#1f5f99', 'SD-ING': '#5d7422',
    'SD-SC': '#14b8a6', 'SD-CE': '#0ea5e9', 'SD-PROY': '#06b6d4', 'SD-SCPE': '#22d3ee', 'SD-CYS': '#3b82f6',
    'SD-SAYC': '#60a5fa', 'SD-MYC': '#93c5fd', 'SD-RH': '#f59e0b', 'SD-RM': '#d97706', 'SD-RF': '#b45309',
    'SD-SIS': '#5d7086', 'SD-CONS': '#ef4444', 'SD-CONT': '#dc2626', 'SD-ACORP': '#f87171',
    GSO: '#8f2746', GC: '#b9501a', UT: '#0891b2', AFAC: '#475569',
};

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'];

/* Seguimiento: color y nombre de cada subdirección (los de js/seguimiento-core.js). */
const SUBDIR: Record<string, { color: string; nombre: string }> = {
    SSO: { color: '#2b77b8', nombre: 'Seguridad Operacional' },
    SSA: { color: '#0f766e', nombre: 'Seguridad de la Aviación' },
    SSC: { color: '#b9501a', nombre: 'Servicios Conexos' },
    SI: { color: '#16a34a', nombre: 'Ingeniería' },
    SGE: { color: '#a86f12', nombre: 'Gestión Energética' },
    DO: { color: '#334155', nombre: 'Dirección' },
};
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

type DatosEntrega = {
    folio?: string; titulo?: string; subdireccion?: string; gerencia?: string | null; entregada_por?: string | null;
    responsable?: string | null; nota?: string | null; evidencias?: number; fecha_limite?: string | null;
};

/** «Tarea entregada, lista para validar»: lo mismo que la vista previa de la app (js/seguimiento.js, avisoEntrega). */
export function avisoEntrega(d: DatosEntrega, tareaId: string | null, hoy: string) {
    const folio = d.folio || 'Tarea';
    const quien = (d.entregada_por || '').trim() || 'El responsable';
    const sd = SUBDIR[d.subdireccion || ''] || { color: '#0a1f44', nombre: '' };
    const n = Number(d.evidencias) || 0;
    const lineas = [`De acuerdo con la tarea «${d.titulo || folio}», ${quien} informa que ya se le dio cumplimiento.`];
    if (d.nota) lineas.push(`📝 «${d.nota}»`);
    lineas.push(n ? `📎 ${n} ${n === 1 ? 'archivo' : 'archivos'} de evidencia` : '📎 Sin archivos de evidencia');
    lineas.push('Revísala para validarla o regresarla con observaciones.');
    const lim = d.fecha_limite ? diaDe(d.fecha_limite) : null;
    return {
        v: 2,
        tipo: 'seg_entrega',
        titulo: `📦 ${folio} · lista para validar`,
        cuerpo: lineas.join('\n'),
        tag: `seg-${tareaId}`,
        insistente: true,
        url: `?seg_tarea=${tareaId}#seguimiento`,
        accion: 'Revisar y validar',
        tarea: tareaId,
        sesion: {
            siglas: folio, nombre: d.titulo || '', color: sd.color, fecha: hoy, hora: '',
            etiqueta: 'POR VALIDAR', marca: 'AIFA · SEGUIMIENTO', icono: 'validar', area: d.subdireccion || '',
            bloques: [
                { ico: 'persona', txt: quien },
                { ico: 'calendario', txt: lim ? `Vence ${lim.getUTCDate()} ${MESES_CORTOS[lim.getUTCMonth()]}` : 'Sin fecha límite' },
                { ico: 'clip', txt: n ? `${n} ${n === 1 ? 'evidencia' : 'evidencias'}` : 'Sin evidencia' },
            ],
        },
    };
}

/* Seguimiento: te asignaron una tarea, la validaron o la regresaron. El texto lo arma
   la base (db/seguimiento_notificaciones.sql) y es el mismo de la campanita. */
const SEG_AVISO: Record<string, { etiqueta: string; accion: string; icono: string }> = {
    seg_asignada: { etiqueta: 'NUEVA TAREA', accion: 'Ver la tarea', icono: 'nueva' },
    seg_validada: { etiqueta: 'VALIDADA', accion: 'Ver la tarea', icono: 'validar' },
    seg_regresada: { etiqueta: 'REGRESADA', accion: 'Ver observaciones', icono: 'regresada' },
    seg_incompleta: { etiqueta: 'INCOMPLETA', accion: 'Ver qué falta', icono: 'regresada' },
    seg_subtarea: { etiqueta: 'TE TOCA', accion: 'Ver mi subtarea', icono: 'nueva' },
    seg_subentrega: { etiqueta: 'AVANCE', accion: 'Ver la tarea', icono: 'validar' },
    seg_subregreso: { etiqueta: 'REGRESADA', accion: 'Ver qué falta', icono: 'regresada' },
    // db/seguimiento_avisos_prorroga.sql
    seg_comentario: { etiqueta: 'COMENTARIO', accion: 'Ver el comentario', icono: 'nueva' },
    seg_mencion: { etiqueta: 'TE MENCIONARON', accion: 'Ver el comentario', icono: 'nueva' },
    seg_fecha: { etiqueta: 'CAMBIÓ LA FECHA', accion: 'Ver la tarea', icono: 'nueva' },
    seg_detenida: { etiqueta: 'DETENIDA', accion: 'Ver qué la detiene', icono: 'regresada' },
    seg_prorroga: { etiqueta: 'PIDEN MÁS TIEMPO', accion: 'Responder', icono: 'validar' },
    seg_prorroga_r: { etiqueta: 'MÁS TIEMPO', accion: 'Ver la respuesta', icono: 'validar' },
    seg_por_vencer: { etiqueta: 'POR VENCER', accion: 'Ver la tarea', icono: 'nueva' },
    seg_traspaso: { etiqueta: 'AHORA TE TOCA', accion: 'Ver la tarea', icono: 'nueva' },
};
// Informan, pero no urgen: no se quedan fijos en la pantalla.
const SEG_TRANQUILOS = ['seg_validada', 'seg_comentario', 'seg_fecha'];
type DatosSeg = DatosEntrega & { de?: string | null; aviso_titulo?: string | null; aviso_cuerpo?: string | null };

export function avisoSeguimiento(tipo: string, d: DatosSeg, tareaId: string | null, hoy: string) {
    const conf = SEG_AVISO[tipo] || SEG_AVISO.seg_asignada;
    const folio = d.folio || 'Tarea';
    const sd = SUBDIR[d.subdireccion || ''] || { color: '#0a1f44', nombre: '' };
    const lim = d.fecha_limite ? diaDe(d.fecha_limite) : null;
    return {
        v: 2,
        tipo,
        titulo: d.aviso_titulo || `${folio} · ${d.titulo || ''}`,
        cuerpo: d.aviso_cuerpo || '',
        tag: `seg-${tareaId}-${tipo}`,
        insistente: !SEG_TRANQUILOS.includes(tipo),
        url: `?seg_tarea=${tareaId}#seguimiento`,
        accion: conf.accion,
        tarea: tareaId,
        sesion: {
            siglas: folio, nombre: d.titulo || '', color: sd.color, fecha: hoy, hora: '',
            etiqueta: conf.etiqueta, marca: 'AIFA · SEGUIMIENTO', icono: conf.icono, area: d.subdireccion || '',
            bloques: [
                { ico: 'persona', txt: (d.de || '').trim() || 'Seguimiento' },
                { ico: 'calendario', txt: lim ? `Vence ${lim.getUTCDate()} ${MESES_CORTOS[lim.getUTCMonth()]}` : 'Sin fecha límite' },
                { ico: 'lugar', txt: sd.nombre || 'Dirección de Operación' },
            ],
        },
    };
}

/* El resumen de las 8:00 (db/seguimiento_resumen_diario.sql): uno por persona, con lo que le
   toca hoy. El título y el texto los arma la base (los mismos de la campanita). */
type DatosResumen = { total?: number; vencidas?: number; hoy?: number; validar?: number; area?: string | null; aviso_titulo?: string; aviso_cuerpo?: string };

export function avisoResumen(d: DatosResumen, hoy: string) {
    const n = (x: unknown) => Number(x) || 0;
    const vencidas = n(d.vencidas), validar = n(d.validar), deHoy = n(d.hoy);
    return {
        v: 2,
        tipo: 'seg_resumen',
        titulo: d.aviso_titulo || '📋 Tus pendientes de hoy',
        cuerpo: d.aviso_cuerpo || 'Abre Seguimiento para ver lo que te toca hoy.',
        tag: `seg-hoy-${hoy}`,
        insistente: false,
        url: '?seg_hoy=1#seguimiento',
        accion: 'Ver mis pendientes',
        hoy: true,
        sesion: {
            siglas: 'Hoy', nombre: 'Tus pendientes de hoy', color: (SUBDIR[d.area || ''] || { color: '#12304f' }).color, fecha: hoy, hora: '',
            etiqueta: vencidas ? 'HAY VENCIDAS' : 'PARA HOY', marca: 'AIFA · SEGUIMIENTO', icono: 'nueva', area: d.area || '',
            bloques: [
                { ico: 'calendario', txt: deHoy === 1 ? '1 vence hoy' : `${deHoy} vencen hoy` },
                { ico: 'clip', txt: vencidas === 1 ? '1 vencida' : `${vencidas} vencidas` },
                { ico: 'persona', txt: validar === 1 ? '1 por validar' : `${validar} por validar` },
            ],
        },
    };
}

/* Vehículos: vencimientos de póliza, verificación y próximo mantenimiento (db/vehiculos_avisos.sql).
   El título y el texto los arma la base (los mismos de la app de Android). */
type ItemVeh = { codigo?: string; nombre?: string; rubro?: string; fecha?: string; dias?: number };
const RUBRO_VEH: Record<string, string> = { poliza: 'Póliza', verificacion: 'Verificación', mantenimiento: 'Mantenimiento' };

export function avisoVehiculos(d: { items?: ItemVeh[]; aviso_titulo?: string; aviso_cuerpo?: string; prueba?: boolean }, id: number, hoy: string) {
    const items = Array.isArray(d.items) ? d.items : [];
    const primero = items[0] || {};
    const dias = Number(primero.dias);
    const vencido = items.some(i => Number(i.dias) < 0);
    const color = vencido ? '#b91c1c' : dias <= 7 ? '#c2410c' : '#12304f';
    const etiqueta = !items.length ? 'PRUEBA'
        : dias < 0 ? 'VENCIDO' : dias === 0 ? 'VENCE HOY' : dias === 1 ? 'VENCE MAÑANA' : `EN ${dias} DÍAS`;
    const f = primero.fecha ? diaDe(String(primero.fecha)) : null;
    return {
        v: 2,
        tipo: 'veh_vence',
        titulo: d.aviso_titulo || '🚗 Vencimientos de vehículos',
        cuerpo: d.aviso_cuerpo || '',
        tag: d.prueba ? `veh-prueba-${id}` : `veh-${hoy}`,
        insistente: vencido || dias <= 1,
        url: '?veh_aviso=1#coord-auditoria',
        accion: 'Ver los vehículos',
        vehiculos: true,
        sesion: {
            siglas: items.length > 1 ? `${items.length} avisos` : (primero.codigo || 'AIFA'),
            nombre: items.length > 1 ? 'Vencimientos de vehículos' : (primero.nombre || 'Vehículos'),
            color, fecha: primero.fecha || hoy, hora: '',
            etiqueta, marca: 'AIFA · VEHÍCULOS', area: '',
            bloques: [
                { ico: 'calendario', txt: f ? `${f.getUTCDate()} ${MESES_CORTOS[f.getUTCMonth()]} ${f.getUTCFullYear()}` : 'Sin fecha' },
                { ico: 'clip', txt: items.length > 1 ? [...new Set(items.map(i => RUBRO_VEH[i.rubro || ''] || ''))].filter(Boolean).join(', ') : (RUBRO_VEH[primero.rubro || ''] || 'Vehículos') },
                { ico: 'lugar', txt: 'Catálogo de vehículos' },
            ],
        },
    };
}

/* Colaboradores: vencimientos de TIA, INE, licencias y cursos, y correcciones por QR
   (db/colab_vigencias.sql). Sólo cuentas: aquí nunca viene el nombre de nadie. */
type DatosVig = { aviso_titulo?: string; aviso_cuerpo?: string; semana?: number; mes?: number; vencidas?: number; correcciones?: number };

export function avisoVigencias(tipo: string, d: DatosVig, hoy: string) {
    const n = (v: unknown) => Math.max(0, Number(v) || 0);
    const corrige = tipo === 'colab_correccion';
    const f = diaDe(hoy);
    const vencen = n(d.semana) + n(d.mes);
    return {
        v: 2,
        tipo,
        titulo: d.aviso_titulo || (corrige ? '🪪 Correcciones por aprobar' : '🪪 Vencimientos del personal'),
        cuerpo: d.aviso_cuerpo || '',
        tag: `${corrige ? 'colab-corr' : 'colab-vig'}-${hoy}`,
        insistente: false,
        url: corrige ? '?vigencias=aprobar#colaboradores' : '?vigencias=radar#colaboradores',
        accion: corrige ? 'Revisar' : 'Abrir el radar',
        vigencias: corrige ? 'aprobar' : 'radar',
        sesion: {
            siglas: corrige ? 'Por aprobar' : vencen ? `${vencen} por vencer` : 'Radar',
            nombre: corrige ? 'Correcciones del personal' : 'Radar de vencimientos',
            color: corrige ? '#0f766e' : n(d.semana) ? '#c2410c' : '#12304f',
            fecha: hoy, hora: '',
            etiqueta: corrige ? 'POR APROBAR' : n(d.semana) ? 'ESTA SEMANA' : 'VENCIMIENTOS', marca: 'AIFA · COLABORADORES', area: '',
            bloques: [
                { ico: 'calendario', txt: `${f.getUTCDate()} ${MESES_CORTOS[f.getUTCMonth()]} ${f.getUTCFullYear()}` },
                { ico: 'clip', txt: 'TIA, INE, licencias y cursos' },
                { ico: 'lugar', txt: 'Colaboradores' },
            ],
        },
    };
}

/* Calendario privado: «empieza en 5 min». Sin título si la persona pidió ocultarlo. */
type FilaCal = {
    id: number; user_id: string; intentos: number; agenda_id: string; agenda: string | null; fecha: string; hora: string; hora_fin: string | null;
    titulo: string | null; lugar: string | null; tipo: string | null; faltan: number;
};

/** «5 minutos», «1 hora», «2 h 30 min», «1 día». */
export function enCuanto(min: number) {
    if (min < 60) return min === 1 ? '1 minuto' : `${min} minutos`;
    if (min < 1440) {
        const h = Math.floor(min / 60), m = min % 60;
        return m ? `${h} h ${m} min` : h === 1 ? '1 hora' : `${h} horas`;
    }
    const d = Math.round(min / 1440);
    return d === 1 ? '1 día' : `${d} días`;
}

export function avisoCalendario(f: FilaCal) {
    const nombre = (f.titulo || '').trim();
    const faltan = Math.max(0, Number(f.faltan) || 0);
    const hora = hhmm(f.hora);
    const cuanto = faltan < 1 ? 'Empieza ahora' : `Empieza en ${enCuanto(faltan)}`;
    const lineas = [`${cuanto} · ${faltan >= 720 ? fechaLarga(f.fecha) + ', ' : ''}${hora}${f.hora_fin ? ' a ' + hhmm(f.hora_fin) : ''}`];
    if (f.lugar) lineas.push(`📍 ${f.lugar}`);
    return {
        v: 2,
        tipo: 'cal_aviso',
        titulo: `⏰ ${nombre || 'Tienes una actividad'}`,
        cuerpo: lineas.join('\n'),
        tag: `cal-${f.id}`,
        insistente: true,
        url: `?cal_fecha=${f.fecha}&cal_id=${f.agenda_id}#agenda-privada`,
        accion: 'Ver mi calendario',
        calendario: { fecha: f.fecha, id: f.agenda_id },
        sesion: {
            siglas: nombre || 'Calendario', nombre: nombre ? 'Calendario' : '', color: '#0f766e', fecha: f.fecha, hora, lugar: f.lugar || '',
            etiqueta: faltan < 1 ? 'AHORA' : faltan < 60 ? `EN ${faltan} MIN` : 'RECORDATORIO', marca: 'AIFA · CALENDARIO',
        },
    };
}

type Fila = {
    id: number; user_id: string; tipo: string; mensaje: string | null; reunion_id: string | null;
    tarea_id?: string | null; datos?: DatosSeg | null; intentos?: number | null;
    comite_siglas: string; comite_nombre: string | null; area: string | null; numero_sesion: string | null;
    fecha_sesion: string | null; hora_inicio: string | null; hora_fin: string | null;
    lugar: string | null; modalidad: string | null; estatus: string | null; enviado_por: string | null;
};

/** Fecha y hora de ahora en la Ciudad de México, como 'YYYY-MM-DD' y minutos del día. */
function ahoraCDMX() {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(new Date()).map(x => [x.type, x.value]));
    return { fecha: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

const diaDe = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const difDias = (a: string, b: string) => Math.round((diaDe(a).getTime() - diaDe(b).getTime()) / 86400000);
const hhmm = (h: string | null) => (h ? String(h).slice(0, 5) : '');
const minDe = (h: string | null) => { if (!h) return null; const [a, b] = String(h).split(':').map(Number); return a * 60 + (b || 0); };

function fechaLarga(iso: string) {
    const d = diaDe(iso);
    return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`;
}

/** «Hoy», «Mañana», «En 45 min»… para el título y la etiqueta de la imagen. */
function cuando(f: Fila, ahora: { fecha: string; min: number }) {
    if (!f.fecha_sesion) return { corto: 'AVISO', frase: '' };
    const dd = difDias(f.fecha_sesion, ahora.fecha);
    const ini = minDe(f.hora_inicio);
    if (dd === 0 && ini !== null && ini > ahora.min && ini - ahora.min <= 90) {
        const faltan = ini - ahora.min;
        const t = faltan >= 55 ? '1 hora' : `${faltan} min`;
        return { corto: `EN ${t.toUpperCase()}`, frase: `empieza en ${t}` };
    }
    if (dd === 0) return { corto: 'HOY', frase: 'hoy' };
    if (dd === 1) return { corto: 'MAÑANA', frase: 'mañana' };
    if (dd > 1 && dd < 7) return { corto: DIAS[diaDe(f.fecha_sesion).getUTCDay()].toUpperCase(), frase: `el ${DIAS[diaDe(f.fecha_sesion).getUTCDay()]}` };
    if (dd < 0) return { corto: 'AVISO', frase: '' };
    return { corto: 'PRÓXIMA', frase: `el ${fechaLarga(f.fecha_sesion)}` };
}

function linkGoogle(f: Fila, siglas: string) {
    if (!f.fecha_sesion) return '';
    const ini = hhmm(f.hora_inicio) || '09:00';
    const fin = hhmm(f.hora_fin) || `${String(Math.min(23, Number(ini.slice(0, 2)) + 2)).padStart(2, '0')}${ini.slice(2)}`;
    const t = (h: string) => f.fecha_sesion!.replace(/-/g, '') + 'T' + h.replace(':', '') + '00';
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE'
        + '&text=' + encodeURIComponent([siglas, f.numero_sesion].filter(Boolean).join(' – '))
        + '&dates=' + t(ini) + '/' + t(fin) + '&ctz=America/Mexico_City'
        + '&details=' + encodeURIComponent(f.comite_nombre || '')
        + '&location=' + encodeURIComponent(f.lugar || 'AIFA – Aeropuerto Internacional Felipe Ángeles');
}

/** Lo que recibe el teléfono. sw.js dibuja con «sesion» el ícono y la imagen. */
export function armarAviso(f: Fila, ahora = ahoraCDMX()) {
    if (f.tipo === 'seg_entrega') return avisoEntrega(f.datos || {}, f.tarea_id || null, ahora.fecha);
    if (f.tipo === 'seg_resumen') return avisoResumen((f.datos || {}) as DatosResumen, ahora.fecha);
    if (f.tipo === 'veh_vence') return avisoVehiculos(f.datos || {}, f.id, ahora.fecha);
    if (f.tipo.startsWith('colab_')) return avisoVigencias(f.tipo, (f.datos || {}) as DatosVig, ahora.fecha);
    if (SEG_AVISO[f.tipo]) return avisoSeguimiento(f.tipo, f.datos || {}, f.tarea_id || null, ahora.fecha);
    if (f.tipo === 'prueba') {
        return {
            v: 2, tipo: 'prueba', tag: 'aifa-prueba', url: '#agenda',
            titulo: '🔔 ¡Listo! Así te llegarán los avisos',
            cuerpo: 'Cuando se acerque una sesión de comité te avisaremos aquí, con la fecha, la hora y el lugar.',
            sesion: {
                siglas: 'AIFA', nombre: 'Agenda de Comités', color: '#0a1f44', fecha: ahora.fecha,
                hora: `${String(Math.floor(ahora.min / 60)).padStart(2, '0')}:${String(ahora.min % 60).padStart(2, '0')}`,
                lugar: 'Tu teléfono', etiqueta: 'PRUEBA',
            },
        };
    }
    const siglas = (f.comite_siglas || '').trim() || (f.comite_nombre || 'Comité').split(/\s+/).slice(0, 3).join(' ');
    const c = cuando(f, ahora);
    const hora = hhmm(f.hora_inicio);
    const color = AREA_COLOR[f.area || ''] || '#0a1f44';
    const cancelada = f.estatus === 'Cancelada';

    // «antes»: el tiempo que eligió cada quien (db/agenda_alertas_tiempos.sql).
    const recordatorio = f.tipo === 'hora_antes' || f.tipo === 'antes';
    const ini = minDe(f.hora_inicio);
    const faltan = f.fecha_sesion && ini !== null ? difDias(f.fecha_sesion, ahora.fecha) * 1440 + ini - ahora.min : null;
    const ico = cancelada ? '🚫' : recordatorio ? '⏰' : f.tipo === 'manual' ? '📣' : f.tipo === 'mismo_dia' ? '📌' : '📅';
    let titulo = `${ico} ${siglas}`;
    if (cancelada) titulo += ' · sesión cancelada';
    else if (recordatorio && faltan !== null && faltan < 1440) titulo += ` · ${faltan < 1 ? 'empieza ahora' : 'empieza en ' + enCuanto(faltan)}${hora ? ` (${hora} h)` : ''}`;
    else if (recordatorio) titulo += ` · ${c.frase}${hora ? ` a las ${hora} h` : ''}`;
    else if (c.frase) titulo += ` · ${c.frase}${hora ? ` a las ${hora} h` : ''}`;
    else if (hora) titulo += ` · ${hora} h`;

    const lineas: string[] = [];
    if (f.mensaje) lineas.push(f.mensaje);
    if (f.fecha_sesion) {
        const fl = fechaLarga(f.fecha_sesion);
        lineas.push(`🗓 ${fl.charAt(0).toUpperCase()}${fl.slice(1)}${hora ? ` · ${hora}${f.hora_fin ? '–' + hhmm(f.hora_fin) : ''} h` : ''}`);
    }
    const donde = [f.lugar, f.modalidad && f.modalidad !== 'Presencial' ? f.modalidad : ''].filter(Boolean).join(' · ');
    if (donde) lineas.push(`📍 ${donde}`);
    const sub = [f.numero_sesion, f.comite_nombre && f.comite_nombre !== siglas ? f.comite_nombre : ''].filter(Boolean).join(' · ');
    if (sub && !f.mensaje) lineas.push(sub);
    if (f.tipo === 'manual' && f.enviado_por) lineas.push(`— ${f.enviado_por}`);

    return {
        v: 2,
        tipo: f.tipo,
        titulo,
        cuerpo: lineas.join('\n'),
        tag: `ag-${f.reunion_id}-${f.tipo === 'manual' ? 'm' + f.id : f.tipo}`,
        // Las que importan se quedan en pantalla hasta que las vean.
        insistente: recordatorio || f.tipo === 'manual',
        url: `?ag_sesion=${f.reunion_id}#agenda`,
        gcal: cancelada ? '' : linkGoogle(f, siglas),
        sesion: {
            id: f.reunion_id, siglas, nombre: f.comite_nombre || '', color, area: f.area || '',
            fecha: f.fecha_sesion, hora, lugar: donde, numero: f.numero_sesion || '',
            etiqueta: cancelada ? 'CANCELADA' : f.tipo === 'manual' && !c.frase ? 'AVISO'
                : recordatorio && faltan !== null && faltan >= 1 && faltan < 1440 ? `EN ${enCuanto(faltan).toUpperCase()}` : c.corto,
        },
    };
}

/** Los recordatorios del Calendario que ya tocan. Si falta su script en la base, no hace nada. */
async function enviarCalendario(sb: any) {
    const res: Record<string, number> = { enviadas: 0, sin_dispositivo: 0, fallidas: 0 };
    const { data, error } = await sb.rpc('agpriv_avisos_tomar', { p_limite: 200 });
    if (error) {
        if (!/agpriv_avisos_tomar/.test(error.message || '')) console.error('[calendario]', error.message);
        return res;
    }
    const filas = (data || []) as FilaCal[];
    if (!filas.length) return res;
    const { data: subs } = await sb.from('push_subscriptions').select('*').in('user_id', [...new Set(filas.map(f => f.user_id))]);
    for (const f of filas) {
        const todos = (subs || []).filter((s: any) => s.user_id === f.user_id);
        // Si tiene la app instalada, sólo ahí: sale como de «AIFA Ops» y no se repite en el navegador.
        const enApp = todos.filter((s: any) => s.en_app === true);
        const suyos = enApp.length ? enApp : todos;
        let ok = 0, pasajeros = 0;
        const aviso = JSON.stringify(avisoCalendario(f));
        await Promise.all(suyos.map(async (s: any) => {
            try {
                // Un recordatorio que llega tarde ya no sirve: caduca poco después de la hora.
                await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth_key } }, aviso,
                    { TTL: Math.min(86400, Math.max(300, (Number(f.faltan) || 0) * 60 + 300)), urgency: 'high' });
                ok++;
            } catch (err: any) {
                const code = err?.statusCode;
                if (code === 404 || code === 410) await sb.from('push_subscriptions').delete().eq('id', s.id);
                else if (!code || code === 429 || code >= 500) pasajeros++;
            }
        }));
        const estado = ok ? 'enviada' : pasajeros ? (f.intentos < 5 ? 'pendiente' : 'fallida') : 'sin_dispositivo';
        if (ok) res.enviadas++; else if (estado === 'sin_dispositivo') res.sin_dispositivo++; else res.fallidas++;
        await sb.rpc('agpriv_avisos_cerrar', { p_id: f.id, p_estado: estado, p_entregados: ok });
    }
    return res;
}

Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    if (req.method !== 'POST') return json({ error: 'Usa POST' }, 405);

    const cuerpo = await req.json().catch(() => ({}));
    const modo = String(cuerpo?.modo || 'enviar');
    const publica = Deno.env.get('VAPID_PUBLIC_KEY') || '';
    const privada = Deno.env.get('VAPID_PRIVATE_KEY') || '';

    if (modo === 'clave') {
        if (!publica) return json({ error: 'Falta el secreto VAPID_PUBLIC_KEY en la función' }, 500);
        return json({ clave: publica });
    }
    if (!publica || !privada) return json({ error: 'Faltan los secretos VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY' }, 500);

    webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') || 'mailto:operaciones@aifa.aero', publica, privada);
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
        auth: { persistSession: false },
    });

    // El Calendario nunca detiene a los demás avisos, ni al revés.
    const calendario = await enviarCalendario(sb).catch(err => { console.error('[calendario]', err); return null; });
    if (modo === 'calendario') return json({ calendario });

    try {
        const { data: preparadas, error: e1 } = await sb.rpc('agenda_alertas_preparar');
        if (e1) throw new Error('agenda_alertas_preparar: ' + e1.message);
        const { data: filas, error: e2 } = await sb.rpc('agenda_alertas_tomar', { p_limite: 200 });
        if (e2) throw new Error('agenda_alertas_tomar: ' + e2.message);

        const lista = (filas || []) as Fila[];
        const res: Record<string, number> = { preparadas: preparadas || 0, enviadas: 0, entregados: 0, sin_dispositivo: 0, fallidas: 0 };
        if (!lista.length) return json(res);

        const usuarios = [...new Set(lista.map(f => f.user_id))];
        // «en_app»: el teléfono activó los avisos desde la app instalada (db/avisos_solo_app.sql).
        let { data: subs, error: e3 } = await sb.from('push_subscriptions')
            .select('id, user_id, endpoint, p256dh, auth_key, en_app').in('user_id', usuarios);
        if (e3 && /en_app/.test(e3.message || '')) {
            ({ data: subs, error: e3 } = await sb.from('push_subscriptions')
                .select('id, user_id, endpoint, p256dh, auth_key').in('user_id', usuarios));
        }
        if (e3) throw new Error('push_subscriptions: ' + e3.message);

        const ahora = ahoraCDMX();
        for (const f of lista) {
            // Los de Seguimiento sólo van a la app instalada: así el teléfono los muestra como de
            // «AIFA Ops», no como de Chrome. (Sin la columna en_app, a todos, como antes.)
            const suyos = (subs || []).filter(s => s.user_id === f.user_id
                && (!f.tipo.startsWith('seg_') || !('en_app' in s) || s.en_app === true));
            const armado = armarAviso(f, ahora);
            // El texto se queda en el renglón para la app de Android, que lo lee con app_avisos
            // (db/app_avisos_comites.sql). Los de Seguimiento llegan a la app por otro lado.
            const texto = f.tipo.startsWith('seg_') ? {}
                : { datos: { ...(f.datos || {}), aviso_titulo: armado.titulo, aviso_cuerpo: armado.cuerpo } };
            if (!suyos.length) {
                res.sin_dispositivo++;
                await sb.from('agenda_alertas_envios').update({
                    estado: 'sin_dispositivo', dispositivos: 0, entregados: 0, enviado_en: new Date().toISOString(), ...texto,
                }).eq('id', f.id);
                continue;
            }
            const aviso = JSON.stringify(armado);
            let ok = 0;
            let pasajeros = 0;          // fallas de red o del servidor de avisos: vale la pena reintentar
            const errores: string[] = [];
            await Promise.all(suyos.map(async s => {
                try {
                    await webpush.sendNotification(
                        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth_key } },
                        aviso,
                        { TTL: f.tipo === 'hora_antes' || f.tipo === 'antes' ? 3600 : f.tipo === 'seg_resumen' ? 10 * 3600 : f.tipo.startsWith('seg_') ? 24 * 3600 : f.tipo === 'veh_vence' || f.tipo.startsWith('colab_') ? 12 * 3600 : 6 * 3600, urgency: 'high' },
                    );
                    ok++;
                    await sb.from('push_subscriptions').update({ ultimo_envio: new Date().toISOString() }).eq('id', s.id);
                } catch (err: any) {
                    const code = err?.statusCode;
                    // El teléfono ya no existe (desinstaló, borró datos o quitó el permiso), o se suscribió
                    // con otra llave (403: nunca va a llegar; al volver a abrir la app se suscribe de nuevo).
                    if (code === 404 || code === 410 || code === 403) await sb.from('push_subscriptions').delete().eq('id', s.id);
                    else if (!code || code === 429 || code >= 500) pasajeros++;
                    errores.push(code ? `${code}` : String(err?.message || err).slice(0, 80));
                }
            }));
            const intentos = Number(f.intentos) || 0;
            // Ningún teléfono lo recibió por algo pasajero: vuelve a la fila (el reloj de cada minuto lo reintenta).
            if (!ok && pasajeros && intentos < 5) {
                res.reintentos = (res.reintentos || 0) + 1;
                await sb.from('agenda_alertas_envios').update({
                    // «intentos» existe con db/avisos_reintentos.sql (si no, el reloj lo vuelve a tomar igual).
                    estado: 'pendiente', ...('intentos' in f ? { intentos: intentos + 1 } : {}), dispositivos: suyos.length, entregados: 0,
                    error: errores.join(', ').slice(0, 300), ...texto,
                }).eq('id', f.id);
                continue;
            }
            if (ok) res.enviadas++; else res.fallidas++;
            res.entregados += ok;
            await sb.from('agenda_alertas_envios').update({
                estado: ok ? 'enviada' : (errores.length && !pasajeros ? 'sin_dispositivo' : 'fallida'), dispositivos: suyos.length, entregados: ok,
                error: errores.length ? errores.join(', ').slice(0, 300) : null, enviado_en: new Date().toISOString(), ...texto,
            }).eq('id', f.id);
        }
        return json(res);
    } catch (err) {
        console.error('[agenda-alertas]', err);
        return json({ error: String((err as Error)?.message || err) }, 500);
    }
});
