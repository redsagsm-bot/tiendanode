'use strict';
// SEO administrable desde /admin: valores globales, overrides por página/producto,
// robots.txt y auditoría. Sin dependencias externas.

const TITLE_REC = 60;
const TITLE_MAX = 70;
const DESC_REC = 155;
const DESC_MAX = 160;

const PAGE_CATALOG = [
  { key: '/', file: 'index.html', label: 'Inicio', indexable: true },
  { key: '/productos.html', file: 'productos.html', label: 'Catálogo', indexable: true },
  { key: '/esim-telcel', file: 'landing:esim-telcel', label: 'eSIM Telcel', indexable: true },
  { key: '/esim-bait', file: 'landing:esim-bait', label: 'eSIM Bait', indexable: true },
  { key: '/guias', file: 'guias/index.html', label: 'Guías', indexable: true },
  { key: '/guias/que-es-una-esim-mexico.html', file: 'guias/que-es-una-esim-mexico.html', label: 'Guía: qué es una eSIM', indexable: true },
  { key: '/guias/como-activar-esim-iphone-android.html', file: 'guias/como-activar-esim-iphone-android.html', label: 'Guía: activar eSIM', indexable: true },
  { key: '/guias/celulares-compatibles-esim-mexico.html', file: 'guias/celulares-compatibles-esim-mexico.html', label: 'Guía: celulares compatibles', indexable: true },
  { key: '/guias/chip-registrado-y-vinculado.html', file: 'guias/chip-registrado-y-vinculado.html', label: 'Guía: chip registrado', indexable: true },
  { key: '/app', file: 'app.html', label: 'Descarga la app', indexable: true },
  { key: '/contacto.html', file: 'contacto.html', label: 'Contacto', indexable: true },
  { key: '/aviso-privacidad.html', file: 'aviso-privacidad.html', label: 'Aviso de privacidad', indexable: true },
  { key: '/terminos.html', file: 'terminos.html', label: 'Términos y condiciones', indexable: true },
  { key: '/devoluciones.html', file: 'devoluciones.html', label: 'Devoluciones', indexable: true },
  { key: '/carrito.html', file: 'carrito.html', label: 'Carrito', indexable: false },
  { key: '/checkout.html', file: 'checkout.html', label: 'Pago', indexable: false },
  { key: '/estado.html', file: 'estado.html', label: 'Estado del pedido', indexable: false },
  { key: '/gracias.html', file: 'gracias.html', label: 'Gracias por tu compra', indexable: false },
  { key: '/cuenta.html', file: 'cuenta.html', label: 'Mi cuenta', indexable: false },
];

const PAGE_BY_KEY = Object.fromEntries(PAGE_CATALOG.map((p) => [p.key, p]));
const PAGE_BY_FILE = Object.fromEntries(PAGE_CATALOG.filter((p) => !p.file.startsWith('landing:')).map((p) => [p.file, p]));

const ROBOTS_DISALLOWS = ['/admin', '/admin/', '/api/', '/carrito.html', '/checkout.html', '/gracias.html', '/estado.html'];

function emptyOverride() {
  return { title: '', description: '', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false };
}

function emptyGlobal() {
  return { titleSuffix: '', defaultDescription: '', defaultOgImage: '', robotsExtra: '' };
}

function parseJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : fallback;
  } catch {
    return fallback;
  }
}

function clip(s, max) {
  return String(s || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}

function isSafeHttpUrl(v) {
  if (!v) return true;
  if (v.startsWith('/') && !v.startsWith('//') && !v.includes('\\') && !v.includes('\0')) return v.length <= 300;
  try {
    const u = new URL(v);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && v.length <= 300;
  } catch {
    return false;
  }
}

function normalizeOverride(input, { fail } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const out = emptyOverride();
  out.title = clip(src.title, 120);
  out.description = clip(src.description, 320);
  out.canonical = clip(src.canonical, 300);
  out.ogTitle = clip(src.ogTitle, 120);
  out.ogDescription = clip(src.ogDescription, 320);
  out.ogImage = clip(src.ogImage, 300);
  out.noindex = src.noindex === true || src.noindex === 1 || src.noindex === '1' || src.noindex === 'true';
  if (out.canonical && !isSafeHttpUrl(out.canonical) && fail) fail(400, 'La URL canónica no es válida. Usa una ruta que empiece con / o una URL http(s).');
  if (out.ogImage && !isSafeHttpUrl(out.ogImage) && fail) fail(400, 'La imagen de Open Graph no es válida. Usa una ruta que empiece con / o una URL http(s).');
  if (out.canonical && !isSafeHttpUrl(out.canonical)) out.canonical = '';
  if (out.ogImage && !isSafeHttpUrl(out.ogImage)) out.ogImage = '';
  return out;
}

function normalizeGlobal(input, { fail } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const out = emptyGlobal();
  out.titleSuffix = clip(src.titleSuffix, 80);
  out.defaultDescription = clip(src.defaultDescription, 320);
  out.defaultOgImage = clip(src.defaultOgImage, 300);
  out.robotsExtra = String(src.robotsExtra || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').slice(0, 4000);
  if (out.defaultOgImage && !isSafeHttpUrl(out.defaultOgImage) && fail) fail(400, 'La imagen Open Graph por defecto no es válida.');
  if (out.defaultOgImage && !isSafeHttpUrl(out.defaultOgImage)) out.defaultOgImage = '';
  if (fail) validateRobotsExtra(out.robotsExtra, fail);
  return out;
}

function validateRobotsExtra(text, fail) {
  const lines = String(text || '').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (!/^(User-agent|Allow|Disallow|Sitemap|Crawl-delay)\s*:/i.test(line)) {
      fail(400, 'Cada regla extra de robots.txt debe empezar con User-agent, Allow, Disallow, Sitemap o Crawl-delay.');
    }
    if (/^Allow\s*:/i.test(line) && /\/admin/i.test(line)) {
      fail(400, 'No se puede permitir el rastreo de /admin.');
    }
  }
}

function loadGlobal(setting) {
  return normalizeGlobal(parseJson(setting('seo_global', ''), emptyGlobal()));
}

function loadPages(setting) {
  const raw = parseJson(setting('seo_pages', ''), {});
  const out = {};
  if (!raw || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (PAGE_BY_KEY[k]) out[k] = normalizeOverride(v);
  }
  return out;
}

function loadProducts(setting) {
  const raw = parseJson(setting('seo_products', ''), {});
  const out = {};
  if (!raw || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (/^\d{1,15}$/.test(k)) out[k] = normalizeOverride(v);
  }
  return out;
}

function saveGlobal(setSetting, global) {
  setSetting('seo_global', JSON.stringify(global));
}

function savePages(setSetting, pages) {
  setSetting('seo_pages', JSON.stringify(pages));
}

function saveProducts(setSetting, products) {
  setSetting('seo_products', JSON.stringify(products));
}

function pageKeyFromRender(file, opts = {}) {
  if (opts.landing && opts.landing.canonicalPath) return opts.landing.canonicalPath;
  if (opts.product && opts.product.id) return '/producto.html?id=' + opts.product.id;
  const page = PAGE_BY_FILE[file];
  if (page) return page.key;
  if (file === 'index.html') return '/';
  return '/' + String(file || '').replace(/\\/g, '/');
}

function applyTitleSuffix(title, storeName, suffix) {
  const t = String(title || '').trim();
  const suf = String(suffix || '').trim();
  if (!suf) return t;
  const cleanSuf = suf.replace(/^\|\s*/, '');
  let base = t.replace(new RegExp('\\s*\\|\\s*' + escapeReg(storeName) + '\\s*$'), '').trim();
  if (!base) return cleanSuf;
  if (base === cleanSuf || base.endsWith('| ' + cleanSuf)) return base;
  return base + ' | ' + cleanSuf;
}

function escapeReg(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveAbsolute(url, absoluteUrl) {
  if (!url) return '';
  return absoluteUrl(url);
}

function resolveSeo({
  pageKey, title, description, canonicalPath, image, noindex, storeName, global, override, absoluteUrl,
}) {
  const g = global || emptyGlobal();
  const o = override || emptyOverride();
  let nextTitle = o.title || title || storeName;
  if (!o.title) nextTitle = applyTitleSuffix(nextTitle, storeName, g.titleSuffix);
  let nextDesc = o.description || description || g.defaultDescription || '';
  const canonical = o.canonical ? resolveAbsolute(o.canonical, absoluteUrl) : (canonicalPath ? absoluteUrl(canonicalPath) : '');
  const ogTitle = o.ogTitle || nextTitle;
  const ogDescription = o.ogDescription || nextDesc;
  const ogImage = o.ogImage ? resolveAbsolute(o.ogImage, absoluteUrl) : (image || (g.defaultOgImage ? resolveAbsolute(g.defaultOgImage, absoluteUrl) : ''));
  const blocked = !!(noindex || o.noindex);
  return {
    title: nextTitle,
    description: nextDesc,
    canonical,
    ogTitle,
    ogDescription,
    image: ogImage,
    noindex: blocked,
    robots: blocked ? (o.noindex ? 'noindex, nofollow' : 'noindex') : '',
    pageKey,
  };
}

function robotsTxt(base, extra) {
  const groups = [
    ['*', false],
    ['OAI-SearchBot', true],
    ['GPTBot', true],
  ];
  const blocks = groups.map(([ua, allowAll]) => {
    const lines = ['User-agent: ' + ua];
    if (allowAll) lines.push('Allow: /');
    for (const d of ROBOTS_DISALLOWS) lines.push('Disallow: ' + d);
    return lines.join('\n');
  });
  let body = blocks.join('\n\n') + '\n';
  const extraClean = String(extra || '').trim();
  if (extraClean) body += '\n# Reglas extra del panel SEO\n' + extraClean + '\n';
  body += '\nSitemap: ' + base + '/sitemap.xml\n';
  return body;
}

function lengthStatus(text, rec, max) {
  const n = String(text || '').length;
  if (!n) return { n, level: 'missing', label: 'Falta' };
  if (n > max) return { n, level: 'long', label: 'Demasiado largo' };
  if (n > rec) return { n, level: 'warn', label: 'Un poco largo' };
  if (n < Math.round(rec * 0.4)) return { n, level: 'short', label: 'Muy corto' };
  return { n, level: 'ok', label: 'Bien' };
}

function auditEntry({ key, label, kind, title, description, noindex, indexable }) {
  const issues = [];
  const t = lengthStatus(title, TITLE_REC, TITLE_MAX);
  const d = lengthStatus(description, DESC_REC, DESC_MAX);
  if (indexable && !noindex) {
    if (t.level === 'missing') issues.push('Falta el título');
    else if (t.level === 'short') issues.push('Título muy corto');
    else if (t.level === 'long' || t.level === 'warn') issues.push('Título largo (' + t.n + ' caracteres)');
    if (d.level === 'missing') issues.push('Falta la descripción');
    else if (d.level === 'short') issues.push('Descripción muy corta');
    else if (d.level === 'long' || d.level === 'warn') issues.push('Descripción larga (' + d.n + ' caracteres)');
  }
  if (noindex) issues.push('Marcada como noindex');
  return {
    key, label, kind, title, description, noindex: !!noindex, indexable: !!indexable,
    titleLen: t.n, descriptionLen: d.n, titleStatus: t.level, descriptionStatus: d.level,
    issues, ok: issues.filter((x) => x !== 'Marcada como noindex').length === 0,
  };
}

function adminBlocked(robotsBody) {
  const text = String(robotsBody || '');
  return /Disallow:\s*\/admin\s*$/m.test(text) && /Disallow:\s*\/admin\/\s*$/m.test(text);
}

module.exports = {
  TITLE_REC, TITLE_MAX, DESC_REC, DESC_MAX,
  PAGE_CATALOG, PAGE_BY_KEY, PAGE_BY_FILE, ROBOTS_DISALLOWS,
  emptyOverride, emptyGlobal, parseJson, normalizeOverride, normalizeGlobal,
  loadGlobal, loadPages, loadProducts, saveGlobal, savePages, saveProducts,
  pageKeyFromRender, applyTitleSuffix, resolveSeo, robotsTxt, lengthStatus, auditEntry, adminBlocked,
  isSafeHttpUrl,
};
