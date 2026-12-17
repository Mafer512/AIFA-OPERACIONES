/* Qué archivos del repositorio entrega el servidor. Todo lo demás (código del
   servidor, scripts, pruebas, documentos, exportaciones, dependencias) responde
   404: antes se servía la carpeta completa y cualquiera podía bajarlo sin sesión.

   Si la página necesita una carpeta o un archivo nuevo, se agrega aquí. */

// Páginas y archivos sueltos de la raíz (además de los .css, que son públicos).
const RAIZ = new Set([
  'script.js', 'auth.js', 'sw.js', 'manifest.webmanifest', 'favicon.ico', 'robots.txt',
  'index.html', 'colaborador-registro.html', 'mis-vigencias.html', 'instalar.html', 'portal.html',
  'parking.html', 'parking-admin.html', 'parking-demo.html', 'fids-display.html',
  'airport-map.html', 'airline-logos.html', 'aifa_plano_interactivo.html',
  'presentation_qr.png', 'presentation_qr_public.png', 'Capacidad_FBO.pdf'
]);

// Carpetas de la página y las extensiones que se sirven de cada una.
const IMAGEN = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'svg', 'ico'];
const WEB = ['html', 'css', 'js', 'mjs', 'map', 'wasm', 'woff', 'woff2', 'ttf'];
const CARPETAS = {
  js: ['js', 'mjs', 'css', 'map'],
  css: ['css', 'map'],
  images: [...IMAGEN, 'json', 'pdf', 'mp4', 'webm'],
  pdfs: ['pdf', ...IMAGEN],
  videos: ['mp4', 'webm', ...IMAGEN],
  sounds: ['wav', 'mp3', 'm4a', 'ogg'],
  vendor: [...WEB, ...IMAGEN, 'bcmap', 'pfb', 'json'],
  defaultLayout: ['html', 'css', 'js', ...IMAGEN],
  descargas: ['apk', 'json'],
  plantillas: ['pptx', 'xlsx', 'docx'],
  data: ['json', 'csv'],
  calidad: [...WEB, ...IMAGEN]
};

// Archivos sueltos de carpetas que no se publican completas.
const SUELTOS = new Set(['excel/itinerario_completo.xlsx', 'examples/manifiesto1.jpg']);

// Dentro de una carpeta pública, lo que no.
const NUNCA = [
  /^calidad\/(paquete\/|server\.js$|package(-lock)?\.json$|vercel\.json$)/i,
  /^data\/custom_parte_operaciones\.json$/i   // se lee con sesión: /api/parte-operaciones/custom
];

/** Ruta pedida («/js/core.js») → ruta relativa limpia, o null si no es válida. */
function normalizar(ruta) {
  let r;
  try { r = decodeURIComponent(String(ruta || '')); } catch (_) { return null; }
  if (r.includes('\0') || r.includes('\\')) return null;
  const partes = r.split('/').filter(Boolean);
  if (partes.some(p => p.startsWith('.'))) return null;   // «..», .env, .git
  return partes.join('/');
}

/** ¿Se puede entregar este archivo? */
function esPublico(ruta) {
  const r = normalizar(ruta);
  if (!r) return false;
  if (NUNCA.some(x => x.test(r))) return false;
  if (SUELTOS.has(r)) return true;
  const ext = (/\.([a-z0-9]+)$/i.exec(r) || [])[1]?.toLowerCase();
  const corte = r.indexOf('/');
  if (corte < 0) return RAIZ.has(r) || ext === 'css';
  const permitidas = CARPETAS[r.slice(0, corte)];
  return Boolean(permitidas && ext && permitidas.includes(ext));
}

module.exports = { esPublico, normalizar };
