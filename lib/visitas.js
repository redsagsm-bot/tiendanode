'use strict';
// Avisos de visita al dueño por Telegram. Sin dependencias; fetch global.
const crypto = require('node:crypto');

const DEFAULT_COOLDOWN_MS = 24 * 3600 * 1000;
const DEFAULT_DAILY_CAP = 300;
const GEO_TTL_MS = 6 * 3600 * 1000;
const GEO_TIMEOUT_MS = 2500;
const DEFAULT_GEO_BASE = 'https://ipwho.is/';
const DEFAULT_NOTIFY_COUNTRIES = 'MX,US';

// Crawlers, previews, monitores y clientes de script. UA vacía también se omite.
const BOT_UA = /googlebot|bingbot|yandex(?:bot|images)|baiduspider|duckduckbot|slurp|crawler|spider|bot\b|preview|facebookexternalhit|facebot|lighthouse|headless|curl|wget|python(?:-|\d|\/)|httpclient|go-http|axios|postman|insomnia|uptime|monitor|healthcheck|pingdom|statuscake|bytespider|semrush|ahrefs|mj12bot|dotbot|petalbot|gptbot|chatgpt|claudebot|anthropic|ccbot|scrapy|phantomjs|puppeteer|playwright|selenium|prerender|applebot|twitterbot|linkedinbot|embedly|quora|whatsapp|discord|slackbot|telegram/i;

function isBotUserAgent(ua) {
  const s = String(ua || '').trim();
  if (!s) return true;
  return BOT_UA.test(s);
}

function clientIp(req) {
  const headers = (req && req.headers) || {};
  const xf = headers['x-forwarded-for'];
  const raw = xf ? String(xf).split(',')[0].trim() : (req && req.socket && req.socket.remoteAddress) || '';
  return String(raw).replace(/^::ffff:/, '') || 'unknown';
}

function visitorHash(ip, ua) {
  return crypto.createHash('sha256').update(String(ip || '') + '\0' + String(ua || '')).digest('hex');
}

function isPrivateIp(ip) {
  const s = String(ip || '').replace(/^::ffff:/, '');
  if (!s || s === 'unknown' || s === 'localhost') return true;
  if (s === '127.0.0.1' || s === '::1' || s === '0.0.0.0') return true;
  if (/^10\./.test(s) || /^192\.168\./.test(s) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(s)) return true;
  if (/^fc00:/i.test(s) || /^fe80:/i.test(s) || /^fd[0-9a-f]/i.test(s)) return true;
  return false;
}

function parseIgnoredIps(raw) {
  return new Set(String(raw || '').split(/[,;\s]+/).map((x) => x.trim().replace(/^::ffff:/, '')).filter(Boolean));
}

function visitasEnabled(env = process.env, telegramOn) {
  if (!telegramOn) return false;
  const v = String(env.TELEGRAM_VISITAS || '').trim();
  if (!v) return true;
  return !(/^(0|off|false|no)$/i.test(v));
}

function envFlagOn(raw, defaultOn = true) {
  const v = String(raw == null ? '' : raw).trim();
  if (!v) return defaultOn;
  return !(/^(0|off|false|no)$/i.test(v));
}

// undefined/null → MX,US. Cadena vacía → todos los países (null).
function parseNotifyCountries(raw) {
  if (raw == null) return new Set(DEFAULT_NOTIFY_COUNTRIES.split(','));
  const s = String(raw).trim();
  if (!s) return null;
  const set = new Set(s.split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter((x) => /^[A-Z]{2}$/.test(x)));
  return set;
}

function countryAllowed(countryCode, allowed) {
  if (!allowed) return true;
  const c = String(countryCode || '').trim().toUpperCase();
  return allowed.has(c);
}

function readBoolFlag(...vals) {
  for (const v of vals) {
    if (v === true || v === false) return v;
    if (v === 1 || v === '1' || v === 'true') return true;
    if (v === 0 || v === '0' || v === 'false') return false;
  }
  return undefined;
}

// ipwho.is gratis expone connection.type (hosting|isp|business|…).
// security.* es de pago; hosting/proxy de ip-api vienen en la raíz.
function networkFlagsFromGeoJson(j) {
  const conn = (j && j.connection) || {};
  const sec = (j && j.security) || {};
  return {
    connectionType: String(conn.type || j.connectionType || '').trim().toLowerCase(),
    hosting: readBoolFlag(sec.hosting, j.hosting, conn.hosting),
    proxy: readBoolFlag(sec.proxy, j.proxy),
    vpn: readBoolFlag(sec.vpn, j.vpn),
    tor: readBoolFlag(sec.tor, j.tor),
    anonymous: readBoolFlag(sec.anonymous, j.anonymous),
    relay: readBoolFlag(sec.relay, j.relay),
  };
}

function isDatacenterOrProxy(geo) {
  if (!geo) return false;
  if (geo.hosting === true || geo.proxy === true || geo.vpn === true || geo.tor === true) return true;
  if (geo.anonymous === true || geo.relay === true) return true;
  return String(geo.connectionType || '').toLowerCase() === 'hosting';
}

function countryFlag(code) {
  const c = String(code || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return '';
  return String.fromCodePoint(...[...c].map((ch) => 127397 + ch.charCodeAt(0)));
}

function deviceInfo(ua) {
  const s = String(ua || '');
  let dispositivo = 'Computadora';
  if (/iPad|Tablet|PlayBook|Silk/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s))) dispositivo = 'Tablet';
  else if (/Mobile|iPhone|iPod|Android|webOS|IEMobile|Opera Mini|BlackBerry/i.test(s)) dispositivo = 'Móvil';
  let navegador = 'Navegador';
  if (/Edg(?:e|A|iOS)?\//i.test(s)) navegador = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) navegador = 'Opera';
  else if (/SamsungBrowser/i.test(s)) navegador = 'Samsung Internet';
  else if (/Firefox|FxiOS/i.test(s)) navegador = 'Firefox';
  else if (/Chrome|CriOS/i.test(s)) navegador = 'Chrome';
  else if (/Safari/i.test(s)) navegador = 'Safari';
  let sistema = 'Sistema';
  if (/Android/i.test(s)) sistema = 'Android';
  else if (/iPhone|iPad|iPod/i.test(s)) sistema = 'iOS';
  else if (/Windows/i.test(s)) sistema = 'Windows';
  else if (/CrOS/i.test(s)) sistema = 'Chrome OS';
  else if (/Mac OS X|Macintosh/i.test(s)) sistema = 'macOS';
  else if (/Linux/i.test(s)) sistema = 'Linux';
  return { dispositivo, navegador, sistema };
}

function referrerLabel(referer) {
  const raw = String(referer || '').trim();
  if (!raw) return 'Directo';
  try {
    const u = new URL(raw);
    const host = (u.hostname || '').replace(/^www\./i, '');
    return host || 'Directo';
  } catch {
    return 'Directo';
  }
}

function campaignInfo(search) {
  let params = search;
  if (typeof search === 'string') {
    try { params = new URL(search, 'https://example.com').searchParams; } catch {
      try { params = new URLSearchParams(search.startsWith('?') ? search : '?' + search); } catch { params = new URLSearchParams(); }
    }
  }
  if (!(params instanceof URLSearchParams)) params = new URLSearchParams();
  const utm = [];
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const v = params.get(k);
    if (v) utm.push(k + '=' + v);
  }
  const googleAds = !!(params.get('gclid') || params.get('gbraid') || params.get('wbraid'));
  return { utm, googleAds };
}

function acceptLanguage(header) {
  const first = String(header || '').split(',')[0].trim();
  return first.split(';')[0].trim();
}

function formatCdmx(ts = Date.now()) {
  const d = new Intl.DateTimeFormat('es-MX', {
    timeZone: 'America/Mexico_City',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(ts));
  return d + ' (hora de la Ciudad de México)';
}

function cdmxDayKey(ts = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ts));
}

function pageUrl(req) {
  const headers = (req && req.headers) || {};
  const host = String(headers['x-forwarded-host'] || headers.host || '').split(',')[0].trim();
  const xfProto = String(headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = xfProto === 'https' || xfProto === 'http' ? xfProto : 'http';
  const path = req && req.url ? String(req.url) : '/';
  if (!host) return path;
  return proto + '://' + host + path;
}

function locationLines(geo) {
  if (!geo) return [];
  const flag = countryFlag(geo.countryCode);
  const parts = [geo.country, geo.region, geo.city].map((x) => String(x || '').trim()).filter(Boolean);
  const lines = [];
  if (parts.length) lines.push('Ubicación: ' + (flag ? flag + ' ' : '') + parts.join(', '));
  if (geo.isp) lines.push('ISP: ' + geo.isp);
  return lines;
}

function formatVisitMessage({ path, url, referer, ua, language, ip, geo, now } = {}) {
  const pathLabel = path || '/';
  const full = url || pathLabel;
  const { dispositivo, navegador, sistema } = deviceInfo(ua);
  const { utm, googleAds } = campaignInfo(full);
  const lines = [
    '👀 Nueva visita',
    '',
    'Página: ' + pathLabel,
    'URL: ' + full,
    '',
    'De dónde llegó: ' + referrerLabel(referer),
  ];
  if (utm.length) lines.push('UTM: ' + utm.join(', '));
  if (googleAds) lines.push('Origen: Google Ads');
  lines.push('', 'Dispositivo: ' + dispositivo + ' · ' + navegador + ' · ' + sistema);
  const lang = acceptLanguage(language);
  if (lang) lines.push('Idioma: ' + lang);
  const loc = locationLines(geo);
  if (loc.length) lines.push('', ...loc);
  lines.push('', 'IP: ' + (ip || 'unknown'), 'Hora: ' + formatCdmx(now));
  return lines.join('\n');
}

async function lookupGeo(ip, { fetchImpl = fetch, timeoutMs = GEO_TIMEOUT_MS, cache, baseUrl, now } = {}) {
  const addr = String(ip || '').replace(/^::ffff:/, '');
  if (!addr || isPrivateIp(addr)) return null;
  const t = (now || Date.now)();
  if (cache) {
    const hit = cache.get(addr);
    if (hit && hit.exp > t) return hit.data;
  }
  const root = String(baseUrl || DEFAULT_GEO_BASE);
  const href = root.endsWith('/') ? root + encodeURIComponent(addr) : root + '/' + encodeURIComponent(addr);
  try {
    const r = await fetchImpl(href, { signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json().catch(() => null);
    if (!j || j.success === false || j.status === 'fail') return null;
    const flags = networkFlagsFromGeoJson(j);
    const data = {
      country: j.country || '',
      countryCode: j.country_code || j.countryCode || '',
      region: j.region || j.regionName || '',
      city: j.city || '',
      isp: (j.connection && (j.connection.isp || j.connection.org)) || j.isp || j.org || '',
      ...flags,
    };
    if (!data.country && !data.city && !data.region) return null;
    if (cache) cache.set(addr, { exp: t + GEO_TTL_MS, data });
    return data;
  } catch {
    return null;
  }
}

function createVisitTracker(opts = {}) {
  const env = opts.env || process.env;
  const cooldownMs = opts.cooldownMs != null ? Number(opts.cooldownMs) : DEFAULT_COOLDOWN_MS;
  const dailyCap = opts.dailyCap != null ? Number(opts.dailyCap) : DEFAULT_DAILY_CAP;
  const seen = opts.seen || new Map();
  const geoCache = opts.geoCache || new Map();
  const ignoreIps = opts.ignoreIps instanceof Set ? opts.ignoreIps : parseIgnoredIps(opts.ignoreIps);
  const notifyCountries = opts.notifyCountries !== undefined
    ? (opts.notifyCountries instanceof Set || opts.notifyCountries == null ? opts.notifyCountries : parseNotifyCountries(opts.notifyCountries))
    : parseNotifyCountries(env.VISIT_NOTIFY_COUNTRIES);
  const skipHosting = opts.skipHosting !== undefined
    ? (typeof opts.skipHosting === 'boolean' ? opts.skipHosting : envFlagOn(opts.skipHosting, true))
    : envFlagOn(env.VISIT_NOTIFY_SKIP_HOSTING, true);
  const log = typeof opts.log === 'function' ? opts.log : (msg) => console.error(msg);
  const clock = opts.now || Date.now;
  let day = '';
  let sentToday = 0;

  function prune(now) {
    if (seen.size < 2000) return;
    for (const [k, exp] of seen) if (exp <= now) seen.delete(k);
  }

  function consider(req) {
    if (opts.enabled === false) return { skipped: 'disabled' };
    if (req && req.method && req.method !== 'GET') return { skipped: 'method' };
    const headers = (req && req.headers) || {};
    const ua = String(headers['user-agent'] || '');
    if (isBotUserAgent(ua)) return { skipped: 'bot' };
    const ip = clientIp(req);
    if (ignoreIps.has(ip)) return { skipped: 'ignored' };
    const now = clock();
    const today = (opts.dayKey || cdmxDayKey)(now);
    if (day !== today) { day = today; sentToday = 0; }
    if (sentToday >= dailyCap) return { skipped: 'cap' };
    const key = visitorHash(ip, ua);
    prune(now);
    if ((seen.get(key) || 0) > now) return { skipped: 'dedupe' };
    seen.set(key, now + cooldownMs);
    const path = (() => {
      try { return new URL(req.url || '/', 'http://localhost').pathname; } catch { return '/'; }
    })();
    const url = pageUrl(req);
    const referer = headers.referer || headers.referrer || '';
    const language = headers['accept-language'] || '';
    const payload = { path, url, referer, ua, language, ip, now };
    const work = (async () => {
      let geo = null;
      let geoErr = '';
      try {
        geo = await (opts.lookupGeo || lookupGeo)(ip, {
          fetchImpl: opts.fetchImpl || fetch,
          timeoutMs: opts.timeoutMs || GEO_TIMEOUT_MS,
          cache: geoCache,
          baseUrl: opts.geoBaseUrl,
          now: clock,
        });
      } catch (e) {
        geo = null;
        geoErr = (e && e.message) || String(e);
      }
      if (!geo) {
        log('[visita] geolocalización falló para ' + ip + (geoErr ? ' (' + geoErr + ')' : '') + '; no se envía aviso');
        return { sent: false, skipped: 'geo', geo: null };
      }
      if (!countryAllowed(geo.countryCode, notifyCountries)) {
        return { sent: false, skipped: 'country', geo };
      }
      if (skipHosting && isDatacenterOrProxy(geo)) {
        return { sent: false, skipped: 'hosting', geo };
      }
      const sendNow = clock();
      const sendDay = (opts.dayKey || cdmxDayKey)(sendNow);
      if (day !== sendDay) { day = sendDay; sentToday = 0; }
      if (sentToday >= dailyCap) return { sent: false, skipped: 'cap', geo };
      sentToday++;
      const text = formatVisitMessage({ ...payload, geo });
      if (typeof opts.send === 'function') await opts.send(text);
      return { sent: true, text, geo };
    })();
    return { skipped: null, pending: work };
  }

  return {
    consider,
    get sentToday() { return sentToday; },
    get size() { return seen.size; },
  };
}

module.exports = {
  BOT_UA,
  DEFAULT_COOLDOWN_MS,
  DEFAULT_DAILY_CAP,
  DEFAULT_NOTIFY_COUNTRIES,
  isBotUserAgent,
  clientIp,
  visitorHash,
  isPrivateIp,
  parseIgnoredIps,
  visitasEnabled,
  envFlagOn,
  parseNotifyCountries,
  countryAllowed,
  networkFlagsFromGeoJson,
  isDatacenterOrProxy,
  countryFlag,
  deviceInfo,
  referrerLabel,
  campaignInfo,
  acceptLanguage,
  formatCdmx,
  cdmxDayKey,
  pageUrl,
  formatVisitMessage,
  lookupGeo,
  createVisitTracker,
};
