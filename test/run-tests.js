'use strict';
/*
 * Pruebas de extremo a extremo: levanta el servidor en un puerto aleatorio con un DATA_DIR temporal
 * y lo prueba con fetch. Uso:  node test/run-tests.js
 */
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const http = require('node:http');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0, skipped = 0;
const failures = [];
const servers = [];
const temps = [];

function ok(cond, name, extra) {
  if (cond) { passed++; console.log('  ✔ ' + name); }
  else { failed++; failures.push(name); console.log('  ✘ ' + name + (extra !== undefined ? '  → ' + JSON.stringify(extra).slice(0, 400) : '')); }
}
function skip(name, why) { skipped++; console.log(`  ○ OMITIDA: ${name} (${why})`); }
const section = (t) => console.log('\n# ' + t);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => { const s = net.createServer(); s.unref(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
}
async function startServer(env, label) {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tienda-test-'));
  temps.push(dir);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, env: { PATH: process.env.PATH, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  servers.push(child);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(base + '/health'); if (r.ok) break; } catch { /* aún no */ }
    if (child.exitCode !== null) throw new Error(`Servidor ${label} terminó: ${log}`);
    await sleep(100);
  }
  return { base, dir, child, log: () => log, port };
}

// Cliente HTTP con cookies + CSRF
function client(base) {
  let cookie = '', csrf = '';
  async function req(method, p, body, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (cookie && !opts.noCookie) headers.Cookie = cookie;
    if (csrf && method !== 'GET' && !opts.noCsrf) headers['x-csrf-token'] = csrf;
    let payload;
    if (body !== undefined) { headers['Content-Type'] = headers['Content-Type'] || 'application/json'; payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body); }
    const r = await fetch(base + p, { method, headers, body: payload, redirect: 'manual' });
    const sc = r.headers.get('set-cookie');
    if (sc && sc.startsWith('sid=')) cookie = sc.split(';')[0] === 'sid=' ? '' : sc.split(';')[0];
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* */ }
    return { status: r.status, headers: r.headers, text, json, setCookie: sc };
  }
  return {
    req, get: (p, o) => req('GET', p, undefined, o), post: (p, b, o) => req('POST', p, b, o), put: (p, b, o) => req('PUT', p, b, o), del: (p, o) => req('DELETE', p, undefined, o),
    async login(u, pw) { const r = await req('POST', '/api/admin/login', { username: u, password: pw }); if (r.json && r.json.csrf) csrf = r.json.csrf; return r; },
    get cookie() { return cookie; }, set cookie(v) { cookie = v; }, get csrf() { return csrf; },
  };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
function solidPng(w, h) {
  const zlib = require('node:zlib');
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    for (let x = 0; x < w; x++) {
      const i = row + 1 + x * 3;
      raw[i] = (x * 13) & 255; raw[i + 1] = (y * 7) & 255; raw[i + 2] = 40;
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const CUSTOMER = { name: 'Cliente Prueba', email: 'cliente@ejemplo.com', phone: '5512345678' };
const ADDRESS = { street: 'Av. Reforma 123', colonia: 'Juárez', cp: '06600', city: 'Ciudad de México', state: 'Ciudad de México', refs: '' };

async function main() {
  const ADMIN_PW = 'ClaveDePrueba-' + Math.random().toString(36).slice(2);
  const A = await startServer({ NODE_ENV: 'test', PAYPAL_MOCK: '1', ADMIN_USER: 'dueno', ADMIN_PASSWORD: ADMIN_PW, SHIPPING_COST: '120', WHATSAPP: '5215512345678' }, 'A');
  const pub = client(A.base);
  const adm = client(A.base);

  section('Arranque, salud y configuración');
  let r = await pub.get('/health');
  ok(r.status === 200 && r.json.ok === true && /application\/json/.test(r.headers.get('content-type')), 'GET /health responde 200 JSON');
  ok(fs.existsSync(path.join(A.dir, 'store.db')) && fs.existsSync(path.join(A.dir, 'uploads')) && fs.existsSync(path.join(A.dir, 'session_secret.txt')), 'DATA_DIR crea store.db, uploads y secreto de sesión');
  r = await pub.get('/api/config');
  ok(r.status === 200 && r.json.currency === 'MXN' && r.json.paypal.enabled && r.json.paypal.mock, '/api/config: MXN y PayPal simulado en modo test');
  ok(!/secret/i.test(JSON.stringify(r.json.paypal).replace('"mock"', '')) && r.json.shippingCost === 12000, '/api/config no expone el secret; envío configurable (SHIPPING_COST=120)');
  ok(r.json.conekta && r.json.conekta.enabled === false, '/api/config: Conekta desactivado sin llave ni mock');
  ok(!JSON.stringify(r.json).includes('BEGIN PUBLIC KEY') && !/key_/.test(JSON.stringify(r.json)), '/api/config no expone llaves de Conekta');
  ok(Array.isArray(r.json.estados) && r.json.estados.length === 32, '/api/config incluye los 32 estados');
  ok(r.json.tiktokPixelId === 'DC98URBC77UAR4RFDM7G', '/api/config expone el ID de píxel de TikTok por defecto');

  section('Cabeceras de seguridad y archivos estáticos');
  r = await pub.get('/');
  const csp = r.headers.get('content-security-policy') || '';
  ok(r.status === 200 && /text\/html/.test(r.headers.get('content-type')), 'GET / sirve index.html');
  ok(/paypal\.com/.test(csp) && /frame-ancestors 'none'/.test(csp) && !/script-src[^;]*unsafe-inline/.test(csp), 'CSP permite PayPal y no permite scripts inline');
  ok(/googletagmanager\.com/.test(csp) && /google-analytics\.com/.test(csp) && /googleads\.g\.doubleclick\.net/.test(csp) && /www\.google\.com/.test(csp) && /google\.com\.mx/.test(csp), 'CSP permite Google Tag Manager, Analytics y Ads');
  ok(/script-src[^;]*googletagmanager\.com/.test(csp) && /img-src[^;]*googletagmanager\.com/.test(csp) && /connect-src[^;]*googletagmanager\.com/.test(csp) && /frame-src[^;]*googletagmanager\.com/.test(csp), 'CSP incluye GTM en script-src, img-src, connect-src y frame-src');
  ok(/script-src[^;]*analytics\.tiktok\.com/.test(csp) && /img-src[^;]*analytics\.tiktok\.com/.test(csp) && /connect-src[^;]*analytics\.tiktok\.com/.test(csp), 'CSP permite analytics.tiktok.com en script-src, img-src y connect-src');
  ok(r.headers.get('x-content-type-options') === 'nosniff' && !!r.headers.get('referrer-policy') && !!r.headers.get('x-frame-options'), 'nosniff, Referrer-Policy y X-Frame-Options presentes');
  for (const bad of ['/../server.js', '/%2e%2e/server.js', '/..%2fserver.js', '/css/..%2f..%2fserver.js', '/.env', '/%2eenv', '/js/%00.js', '/admin/../server.js', '/uploads/../store.db', '/uploads/..%2fstore.db', '/uploads/session_secret.txt', '/package.json', '/data/store.db']) {
    const rr = await fetch(A.base + bad);
    const t = await rr.text();
    ok(rr.status === 404 && !/DatabaseSync|SQLite format|createServer/.test(t), 'Bloqueado path traversal / archivo privado: ' + bad, rr.status);
  }
  r = await pub.post('/api/contacto', 'x'.repeat(200 * 1024));
  ok(r.status === 413, 'Cuerpo demasiado grande → 413', r.status);
  r = await pub.post('/api/contacto', 'name=a', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  ok(r.status === 415, 'Content-Type no JSON → 415', r.status);
  r = await pub.post('/api/contacto', '{malo', {});
  ok(r.status === 400, 'JSON inválido → 400', r.status);
  r = await pub.get('/api/no-existe');
  ok(r.status === 404 && r.json.error, 'API inexistente → 404 JSON');

  section('Páginas públicas y referencias (JS/CSS/fetch)');
  function htmlSinInlinePeligroso(html) {
    const sinLd = html.replace(/<script\s+type="application\/ld\+json"[\s\S]*?<\/script>/gi, '');
    const sinPermitidos = sinLd.replace(/<script\s+nonce="[^"]+"[\s\S]*?<\/script>/gi, '');
    return !/<script(?![^>]*\bsrc=)[^>]*>/i.test(sinPermitidos) && !/\son[a-z]+=/i.test(sinPermitidos);
  }
  function htmlConGtm(html, csp, label) {
    const nonce = (csp.match(/'nonce-([^']+)'/) || [])[1];
    const headOk = !!(nonce && html.includes('<script nonce="' + nonce + '">') && html.includes('GTM-52RD5TBC') && html.includes("event:'gtm.js'") && /function gtag\(\)/.test(html) && /googletagmanager\.com\/gtm\.js/.test(html));
    const bodyOk = /<body[^>]*>\s*<noscript>\s*<iframe[^>]+src="https:\/\/www\.googletagmanager\.com\/ns\.html\?id=GTM-52RD5TBC"/i.test(html);
    const posHead = html.indexOf('googletagmanager.com/gtm.js');
    const posEndHead = html.toLowerCase().indexOf('</head>');
    const highInHead = posHead !== -1 && posEndHead !== -1 && posHead < posEndHead;
    ok(headOk && highInHead && bodyOk, 'GTM en head (con nonce) y noscript tras body en ' + label);
  }
  function htmlConTiktok(html, csp, label) {
    const nonce = (csp.match(/'nonce-([^']+)'/) || [])[1];
    const headOk = !!(nonce && html.includes('<script nonce="' + nonce + '">') && html.includes("ttq.load('DC98URBC77UAR4RFDM7G')") && html.includes('ttq.page()') && /analytics\.tiktok\.com\/i18n\/pixel\/events\.js/.test(html));
    const posHead = html.indexOf('analytics.tiktok.com/i18n/pixel/events.js');
    const posEndHead = html.toLowerCase().indexOf('</head>');
    const highInHead = posHead !== -1 && posEndHead !== -1 && posHead < posEndHead;
    ok(headOk && highInHead, 'Píxel de TikTok en head (con nonce) en ' + label);
  }
  function htmlConWhatsApp(html, path, label) {
    const a = html.match(/<a class="wa-float[^"]*" data-wa-float href="(https:\/\/wa\.me\/5215512345678\?text=[^"]+)" target="_blank" rel="noopener" aria-label="Escríbenos por WhatsApp">/);
    const href = a && a[1] ? a[1] : '';
    let text = '';
    try { text = href ? decodeURIComponent(href.split('text=')[1] || '') : ''; } catch { text = ''; }
    const svg = /<a class="wa-float[^"]*" data-wa-float[\s\S]*?<svg[\s\S]*?<\/svg>/i.test(html);
    const onlyOne = (html.match(/data-wa-float/g) || []).length === 1;
    const checkoutOk = path !== '/checkout.html' || /class="wa-float[^"]*wa-checkout"/.test(html);
    const expected = path === '/producto.html?id=1'
      ? /Hola, tengo una duda sobre /.test(text)
      : path === '/'
        ? text === 'Hola, tengo una duda sobre una eSIM'
        : text.includes('Hola, tengo una duda sobre una eSIM') && text.includes('Estoy en ');
    ok(!!a && svg && onlyOne && checkoutOk && expected && /^https:\/\/wa\.me\/5215512345678\?text=/.test(href), 'Botón flotante de WhatsApp en ' + label, { href, text });
  }
  function htmlConPagos(html, path, label) {
    const footer = /<div class="container pay-trust pay-trust-footer">[\s\S]*?<p class="pay-trust-title">Pagos seguros con<\/p>[\s\S]*?<ul class="pay-badges">[\s\S]*?<img src="\/img\/paypal\.svg" alt="PayPal"[\s\S]*?<img src="\/img\/transferencia\.svg" alt="Transferencia bancaria"[\s\S]*?<\/ul>/.test(html);
    const onlyOneFooter = (html.match(/pay-trust-footer/g) || []).length === 1;
    const noCdn = !/cdn\.|jsdelivr|unpkg|cloudflare\.com\/ajax|logo\.clearbit|githubusercontent/i.test(html);
    const noWallets = !/apple-pay\.svg|google-pay\.svg/.test(html);
    const noOld = !/\/img\/stripe\.svg|pago-seguro\.svg/.test(html);
    let checkoutOk = true;
    if (path === '/checkout.html') {
      const beforeBtn = html.indexOf('pay-trust-checkout') !== -1 && html.indexOf('id="place"') !== -1 && html.indexOf('pay-trust-checkout') < html.indexOf('id="place"');
      checkoutOk = beforeBtn
        && /Pago 100% seguro\. No guardamos los datos de tu tarjeta\./.test(html)
        && /role="group" aria-label="Pago seguro"/.test(html)
        && (html.match(/\/img\/paypal\.svg/g) || []).length === 2
        && (html.match(/\/img\/transferencia\.svg/g) || []).length === 2;
    }
    ok(footer && onlyOneFooter && noCdn && noWallets && noOld && checkoutOk, 'Logos de pago en el pie' + (path === '/checkout.html' ? ' y junto al botón de pagar' : '') + ' de ' + label);
  }
  function htmlConFavicon(html, label) {
    const ico = /<link rel="icon" href="\/favicon\.ico" sizes="16x16 32x32 48x48">/.test(html);
    const svg = /<link rel="icon" href="\/img\/favicon\.svg" type="image\/svg\+xml">/.test(html);
    const apple = /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png" sizes="180x180">/.test(html);
    ok(ico && svg && apple, 'Favicon (ico, SVG y apple-touch) en ' + label);
  }
  r = await pub.get('/index.html');
  ok(r.status === 301 && r.headers.get('location') === '/', '/index.html redirige 301 a /');
  const pages = [
    ['/', '/'],
    ['/productos.html', 'productos.html'],
    ['/producto.html?id=1', 'producto.html?id=1'],
    ['/carrito.html', 'carrito.html'],
    ['/checkout.html', 'checkout.html'],
    ['/contacto.html', 'contacto.html'],
    ['/estado.html', 'estado.html'],
    ['/gracias.html', 'gracias.html'],
    ['/aviso-privacidad.html', 'aviso-privacidad.html'],
    ['/terminos.html', 'terminos.html'],
    ['/devoluciones.html', 'devoluciones.html'],
    ['/guias', 'guias'],
    ['/guias/que-es-una-esim-mexico.html', 'guias/que-es-una-esim-mexico.html'],
    ['/guias/como-activar-esim-iphone-android.html', 'guias/como-activar-esim-iphone-android.html'],
    ['/guias/celulares-compatibles-esim-mexico.html', 'guias/celulares-compatibles-esim-mexico.html'],
    ['/guias/chip-registrado-y-vinculado.html', 'guias/chip-registrado-y-vinculado.html'],
  ];
  const assets = new Set();
  for (const [path, label] of pages) {
    r = await pub.get(path);
    ok(r.status === 200 && /lang="es-MX"/.test(r.text), 'Página ' + label + ' (es-MX)');
    ok(htmlSinInlinePeligroso(r.text), 'Sin scripts ni handlers inline en ' + label);
    ok(!r.text.includes('{tienda}'), 'Sin placeholder {tienda} en ' + label);
    htmlConGtm(r.text, r.headers.get('content-security-policy') || '', label);
    htmlConTiktok(r.text, r.headers.get('content-security-policy') || '', label);
    htmlConWhatsApp(r.text, path, label);
    htmlConPagos(r.text, path, label);
    htmlConFavicon(r.text, label);
    for (const m of r.text.matchAll(/(?:src|href)="([^"#?]+\.(?:js|css|svg))"/g)) assets.add(new URL(m[1], A.base + path).pathname);
  }
  r = await pub.get('/admin/');
  ok(r.status === 200 && /admin\.js/.test(r.text), 'Página /admin/');
  ok(!/GTM-52RD5TBC|googletagmanager/.test(r.text), 'Admin no incluye GTM');
  ok(!/ttq\.load|analytics\.tiktok\.com/.test(r.text), 'Admin no incluye el píxel de TikTok');
  ok(!/wa-float|data-wa-float|wa\.me\//.test(r.text), 'Admin no incluye el botón flotante de WhatsApp');
  ok(!/pay-trust|Pagos seguros con|No guardamos los datos de tu tarjeta/.test(r.text), 'Admin no incluye logos de pago');
  for (const m of r.text.matchAll(/(?:src|href)="([^"#?]+\.(?:js|css|svg))"/g)) assets.add(new URL(m[1], A.base + '/admin/').pathname);
  r = await fetch(A.base + '/admin'); ok(r.redirected || r.url.endsWith('/admin/'), '/admin redirige a /admin/');
  const apiUrls = new Set();
  for (const a of assets) {
    const rr = await fetch(A.base + a);
    const t = await rr.text();
    ok(rr.status === 200 && t.length > 0, 'Recurso referenciado existe: ' + a, rr.status);
    if (a.endsWith('.js')) {
      try { execFileSync(process.execPath, ['--check', path.join(ROOT, a.startsWith('/admin/') ? a.slice(1) : 'public' + a)]); ok(true, 'Sintaxis JS válida: ' + a); } catch (e) { ok(false, 'Sintaxis JS válida: ' + a, String(e.stderr)); }
      for (const m of t.matchAll(/['`](\/api\/[a-z0-9/_-]*)/gi)) apiUrls.add(m[1].replace(/\/$/, ''));
    }
  }
  ok(apiUrls.size >= 15, 'Se encontraron URLs de API en el JS (' + apiUrls.size + ')');
  for (const u of apiUrls) {
    const probe = u.endsWith('/productos') || u.endsWith('/pedidos') || u.endsWith('/mensajes') || u.endsWith('/inventario') ? u + (u.includes('/admin/') ? '' : '') : u;
    const g = await fetch(A.base + probe); const pz = await fetch(A.base + probe, { method: 'POST' });
    const exists = g.status !== 404 || pz.status !== 404 || (await fetch(A.base + probe + '/1')).status !== 404;
    ok(exists, 'URL de fetch del frontend existe en el servidor: ' + u, [g.status, pz.status]);
  }


  section('Píxel de TikTok desactivado por entorno');
  const TT = await startServer({ NODE_ENV: 'test', TIKTOK_PIXEL_ID: '0' }, 'TT');
  r = await client(TT.base).get('/');
  ok(!/ttq\.load|DC98URBC77UAR4RFDM7G/.test(r.text), 'TIKTOK_PIXEL_ID=0 no inyecta el píxel');
  ok(/analytics\.tiktok\.com/.test(r.headers.get('content-security-policy') || ''), 'CSP sigue permitiendo analytics.tiktok.com si se reactiva el píxel');
  TT.child.kill();

  section('Logos Apple Pay y Google Pay con Stripe');
  const S = await startServer({
    NODE_ENV: 'test', PAYPAL_MOCK: '1', STRIPE_SECRET_KEY: 'sk_test_logosdummy',
    ADMIN_USER: 'dueno', ADMIN_PASSWORD: ADMIN_PW, WHATSAPP: '5215512345678',
  }, 'S');
  const spub = client(S.base);
  r = await spub.get('/api/config');
  ok(r.status === 200 && r.json.stripe && r.json.stripe.enabled === true, '/api/config: Stripe activo para logos de billeteras');
  for (const [path, label] of [['/', 'inicio'], ['/checkout.html', 'checkout']]) {
    r = await spub.get(path);
    const hasWallets = /\/img\/apple-pay\.svg" alt="Apple Pay"/.test(r.text) && /\/img\/google-pay\.svg" alt="Google Pay"/.test(r.text);
    const hasCards = /\/img\/visa\.svg/.test(r.text) && /\/img\/mastercard\.svg/.test(r.text) && /\/img\/amex\.svg/.test(r.text);
    const footer = /Pagos seguros con/.test(r.text) && /pay-trust-footer/.test(r.text);
    const checkoutOk = path !== '/checkout.html' || (/pay-trust-checkout/.test(r.text) && (r.text.match(/\/img\/apple-pay\.svg/g) || []).length === 2 && (r.text.match(/\/img\/google-pay\.svg/g) || []).length === 2);
    ok(r.status === 200 && hasWallets && hasCards && footer && checkoutOk, 'Apple Pay y Google Pay en ' + label + ' cuando Stripe está activo');
  }
  for (const a of ['/img/apple-pay.svg', '/img/google-pay.svg']) {
    const rr = await fetch(S.base + a);
    const t = await rr.text();
    ok(rr.status === 200 && /image\/svg\+xml/.test(rr.headers.get('content-type') || '') && t.length > 0 && !/https?:\/\/(?!www\.w3\.org)/.test(t), 'Distintivo propio sin CDN: ' + a, rr.status);
  }

  section('SEO: títulos, canonical, JSON-LD, sitemap y 404');
  r = await pub.get('/');
  ok(/<title>eSIM y chips para México \| Telcel, AT&amp;T, Bait y más \| eSIMGO\.MX<\/title>/.test(r.text), 'Inicio: título único', (r.text.match(/<title>[^<]*<\/title>/) || [])[0]);
  ok(/<h1>eSIM y chips para todas las compañías de México<\/h1>/.test(r.text), 'Inicio: H1 en el HTML');
  ok(/rel="canonical" href="https:\/\/www\.esimgo\.mx\/"/.test(r.text), 'Inicio: canonical');
  ok(/property="og:locale" content="es_MX"/.test(r.text) && /property="og:title"/.test(r.text) && /property="og:image"/.test(r.text) && /name="twitter:card"/.test(r.text), 'Inicio: Open Graph y Twitter');
  ok(/"@type":"FAQPage"/.test(r.text) && (r.text.match(/"@type":"Question"/g) || []).length === 5 && /"@type":\["Store","Organization"\]/.test(r.text), 'Inicio: JSON-LD Store y 5 preguntas');
  ok(/producto\.html\?id=1/.test(r.text) && /aviso-privacidad\.html/.test(r.text) && /terminos\.html/.test(r.text), 'Inicio: productos y páginas legales en el HTML');
  r = await pub.get('/productos.html');
  ok(/<title>Catálogo de eSIM y chips: Telcel, AT&amp;T, Bait, Movistar y Unefon \| eSIMGO\.MX<\/title>/.test(r.text), 'Productos: título', (r.text.match(/<title>[^<]*<\/title>/) || [])[0]);
  ok(/rel="canonical" href="https:\/\/www\.esimgo\.mx\/productos\.html"/.test(r.text), 'Productos: canonical');
  ok((r.text.match(/producto\.html\?id=/g) || []).length >= 8, 'Catálogo renderizado en el HTML');
  ok(/data-share-product="/.test(r.text) && />Compartir<\/button>/.test(r.text), 'Catálogo: botón Compartir en las tarjetas');
  r = await pub.get('/contacto.html');
  ok(/<title>Contacto \| eSIMGO\.MX<\/title>/.test(r.text) && /<h1>Contacto<\/h1>/.test(r.text) && /rel="canonical" href="https:\/\/www\.esimgo\.mx\/contacto\.html"/.test(r.text), 'Contacto: título, H1 y canonical');
  r = await pub.get('/producto.html?id=1');
  ok(/<h1>\[EJEMPLO\] eSIM Telcel 5 GB/.test(r.text), 'Producto: H1 en el HTML', (r.text.match(/<h1>[^<]*<\/h1>/) || [])[0]);
  ok(/\$299\.00 MXN/.test(r.text), 'Producto: precio MXN en el HTML');
  ok(/Producto de EJEMPLO/.test(r.text), 'Producto: descripción en el HTML');
  ok(/<title>\[EJEMPLO\] eSIM Telcel 5 GB · 30 días \| eSIMGO\.MX<\/title>/.test(r.text), 'Producto: título con el nombre', (r.text.match(/<title>[^<]*<\/title>/) || [])[0]);
  ok(/rel="canonical" href="https:\/\/www\.esimgo\.mx\/producto\.html\?id=1"/.test(r.text), 'Producto: canonical');
  ok(/data-share-product="1"/.test(r.text) && /aria-label="Compartir enlace de /.test(r.text) && />Compartir<\/button>/.test(r.text), 'Producto: botón Compartir en el HTML');
  ok(/"@type":"Product"/.test(r.text) && /"priceCurrency":"MXN"/.test(r.text) && /"price":"299\.00"/.test(r.text) && /schema\.org\/InStock/.test(r.text), 'Producto: JSON-LD Offer');
  ok(!/<div class="spinner"/.test(r.text), 'Producto: el HTML no se queda en el spinner');
  r = await pub.get('/producto.html');
  ok(r.status === 404 && /<h1>Página no encontrada<\/h1>/.test(r.text) && /class="site-header"/.test(r.text), 'Producto sin id → 404 con layout');
  r = await pub.get('/producto.html?id=999');
  ok(r.status === 404 && /no existe o ya no está disponible/.test(r.text), 'Producto inexistente → 404');
  r = await pub.get('/producto.html?id=0');
  ok(r.status === 404, 'Producto id=0 → 404');
  r = await pub.get('/no-hay-esta-ruta');
  ok(r.status === 404 && /site-header/.test(r.text) && /<h1>Página no encontrada<\/h1>/.test(r.text), '404 genérico usa el layout');
  r = await pub.get('/favicon.ico');
  ok(r.status === 200 && /icon/.test(r.headers.get('content-type') || '') && r.text.length > 100, 'favicon.ico responde');
  ok(/public, max-age=86400/.test(r.headers.get('cache-control') || ''), 'favicon.ico se cachea un día');
  r = await pub.get('/img/favicon.svg');
  ok(r.status === 200 && /image\/svg\+xml/.test(r.headers.get('content-type') || '') && /#0b5fff/.test(r.text) && /#00b894/.test(r.text), 'favicon.svg con colores de la marca');
  ok(/public, max-age=86400/.test(r.headers.get('cache-control') || ''), 'favicon.svg se cachea un día');
  for (const [path, type, minLen] of [['/apple-touch-icon.png', 'image/png', 1000], ['/icon-192.png', 'image/png', 1000], ['/icon-512.png', 'image/png', 1000]]) {
    const rr = await fetch(A.base + path);
    const buf = Buffer.from(await rr.arrayBuffer());
    ok(rr.status === 200 && (rr.headers.get('content-type') || '').includes(type) && buf.length >= minLen && buf[0] === 0x89 && buf[1] === 0x50, 'Icono PNG disponible: ' + path, { status: rr.status, len: buf.length, type: rr.headers.get('content-type') });
    ok(/public, max-age=86400/.test(rr.headers.get('cache-control') || ''), 'Caché de un día en ' + path);
  }
  // Páginas SEO por compañía: /esim-telcel y /esim-bait (HTML del servidor, JSON-LD, canonical, sitemap, enlaces)
  {
    const cat = (await pub.get('/api/productos')).json.productos;
    const titles = new Set(), descs = new Set();
    for (const [slug, brand, h1, key] of [['esim-telcel', 'Telcel', 'eSIM Telcel en México', 'telcel'], ['esim-bait', 'Bait', 'eSIM Bait', 'bait']]) {
      r = await pub.get('/' + slug);
      const html = r.text;
      ok(r.status === 200 && /^text\/html/.test(r.headers.get('content-type') || ''), `/${slug} responde 200 text/html`, { status: r.status });
      ok(html.includes(`<h1>${h1}</h1>`) && (html.match(/<h1>/g) || []).length === 1, `/${slug}: un solo H1 «${h1}» en el HTML del servidor`);
      const title = (/<title>([^<]*)<\/title>/.exec(html) || [])[1] || '';
      const desc = (/<meta name="description" content="([^"]*)">/.exec(html) || [])[1] || '';
      ok(title.includes(brand) && title.length <= 70 && !titles.has(title), `/${slug}: title único con la compañía (${title.length} caracteres)`, title);
      ok(desc.includes(brand) && desc.length >= 80 && desc.length <= 160 && !descs.has(desc), `/${slug}: meta description única (${desc.length} caracteres)`, desc);
      titles.add(title); descs.add(desc);
      ok(html.includes(`<link rel="canonical" href="https://www.esimgo.mx/${slug}">`), `/${slug}: canonical limpio`);
      ok(/og:title/.test(html) && /og:url" content="https:\/\/www\.esimgo\.mx\/[a-z-]+"/.test(html), `/${slug}: Open Graph`);
      // Productos reales del catálogo
      const mine = cat.filter((p) => String(p.carrier).toLowerCase() === key);
      const cardIds = [...html.matchAll(/<article class="card">[\s\S]*?href="producto\.html\?id=(\d+)"/g)].map((m) => Number(m[1]));
      ok(mine.length > 0 && cardIds.length === mine.length && mine.every((p) => cardIds.includes(p.id)), `/${slug}: lista exactamente los productos ${brand} del catálogo (${mine.length})`, { cardIds, mine: mine.map((p) => p.id) });
      ok(mine.every((p) => html.includes(p.name.replace(/&/g, '&amp;')) && html.includes('$' + new Intl.NumberFormat('en-US', { minimumFractionDigits: 2 }).format(p.price / 100) + ' MXN')), `/${slug}: cada producto muestra nombre y precio del catálogo`);
      // Sin precios fuera de las tarjetas (en modo app solo viven en .card .price)
      const noCards = html.replace(/<article class="card">[\s\S]*?<\/article>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<head>[\s\S]*?<\/head>/, '');
      ok(!/\$\s?\d/.test(noCards) && !/\bMXN\b/.test(noCards.replace(/pesos mexicanos \(MXN\) con IVA incluido/g, '')), `/${slug}: ningún precio en el texto fuera de las tarjetas`);
      ok(/<div data-web-only>\s*<h2>Cómo comprar/.test(html) && /<details data-web-only><summary>¿Cuándo recibo/.test(html), `/${slug}: bloques de compra/pago marcados data-web-only (modo app)`);
      ok(!/data-app-only/.test(html), `/${slug}: no depende de data-app-only (no existe en main)`);
      ok(/href="\/guias"/.test(html) && /href="\/guias\/celulares-compatibles-esim-mexico\.html"/.test(html) && /href="\/guias\/como-activar-esim-iphone-android\.html"/.test(html) && /href="\/guias\/que-es-una-esim-mexico\.html"/.test(html), `/${slug}: enlaces internos a /guias y a las guías`);
      // JSON-LD
      const blocks = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      let ld = null; try { ld = JSON.parse(blocks[blocks.length - 1]); } catch { /* */ }
      const g = (ld && ld['@graph']) || [];
      ok(ld && ld['@context'] === 'https://schema.org' && blocks.length === 1, `/${slug}: un JSON-LD válido con @graph`);
      const bc = g.find((x) => x['@type'] === 'BreadcrumbList');
      ok(bc && bc.itemListElement.length === 2 && bc.itemListElement.every((e, i) => e['@type'] === 'ListItem' && e.position === i + 1 && e.name && /^https:\/\/www\.esimgo\.mx\//.test(e.item)) && bc.itemListElement[1].item === `https://www.esimgo.mx/${slug}`, `/${slug}: BreadcrumbList correcto`);
      const fq = g.find((x) => x['@type'] === 'FAQPage');
      const summaries = [...html.matchAll(/<summary>([^<]*)<\/summary>/g)].map((m) => m[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"'));
      ok(fq && fq.mainEntity.length >= 5 && fq.mainEntity.length === summaries.length && fq.mainEntity.every((e, i) => e['@type'] === 'Question' && e.name === summaries[i] && e.acceptedAnswer['@type'] === 'Answer' && e.acceptedAnswer.text.length > 20 && !/</.test(e.acceptedAnswer.text)), `/${slug}: FAQPage coincide con las preguntas visibles (${summaries.length})`);
      const prods = g.filter((x) => x['@type'] === 'Product');
      ok(prods.length === mine.length && prods.every((x) => x.name && x.url && x.sku && x.brand && x.brand.name === brand && x.offers && x.offers['@type'] === 'Offer' && /^\d+\.\d{2}$/.test(x.offers.price) && x.offers.priceCurrency === 'MXN' && /^https:\/\/schema\.org\/(InStock|OutOfStock)$/.test(x.offers.availability) && x.offers.url === x.url), `/${slug}: Product/Offer por producto (precio MXN, disponibilidad, marca)`);
      ok(prods.every((x) => { const p = mine.find((m) => String(m.id) === x.sku); return p && Number(x.offers.price) === p.price / 100; }), `/${slug}: precios del JSON-LD = catálogo`);
    }
    r = await pub.get('/esim-telcel/');
    ok(r.status === 301 && /\/esim-telcel$/.test(r.headers.get('location') || ''), '/esim-telcel/ redirige a la URL limpia');
    r = await pub.get('/esim-bait.html');
    ok(r.status === 301 && /\/esim-bait$/.test(r.headers.get('location') || ''), '/esim-bait.html redirige a la URL limpia');
    r = await pub.get('/sitemap.xml');
    ok(/<loc>[^<]*\/esim-telcel<\/loc><lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/.test(r.text) && /<loc>[^<]*\/esim-bait<\/loc>/.test(r.text), 'sitemap.xml incluye /esim-telcel y /esim-bait');
    for (const pg of ['/', '/productos.html', '/guias', '/contacto.html', '/terminos.html', '/producto.html?id=1', '/esim-bait']) {
      r = await pub.get(pg);
      ok(/<div class="menu" id="menu">[\s\S]*<a href="\/esim-telcel">eSIM Telcel<\/a>[\s\S]*<a href="\/esim-bait">eSIM Bait<\/a>[\s\S]*<\/div>/.test(r.text) && /<br><a href="\/esim-telcel">eSIM Telcel<\/a><br><a href="\/esim-bait">eSIM Bait<\/a><br>/.test(r.text), 'menú y pie enlazan a las páginas SEO en ' + pg);
    }
    r = await pub.get('/');
    ok(/Más información: <a href="\/esim-telcel">eSIM Telcel<\/a>/.test(r.text), 'inicio enlaza a las páginas SEO');
    r = await pub.get('/productos.html');
    ok(/Por compañía: <a href="\/esim-telcel">/.test(r.text), 'productos.html enlaza a las páginas SEO');
  }
  r = await pub.get('/sitemap.xml');
  ok(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/.test(r.text) && /aviso-privacidad\.html/.test(r.text) && /terminos\.html/.test(r.text) && /devoluciones\.html/.test(r.text) && /\/guias</.test(r.text) && /guias\/que-es-una-esim-mexico\.html/.test(r.text) && /producto\.html\?id=1/.test(r.text), 'sitemap con lastmod, legales, guías y productos');
  // App Android (TWA): Digital Asset Links y manifest web
  r = await pub.get('/.well-known/assetlinks.json');
  { let al = null; try { al = JSON.parse(r.text); } catch {}
    const tg = al && al[0] && al[0].target;
    ok(r.status === 200 && /^application\/json/.test(r.headers.get('content-type') || '') && tg && tg.namespace === 'android_app' && tg.package_name === 'com.esimgo.app' && tg.sha256_cert_fingerprints.includes('73:61:C7:CE:56:3A:9A:51:76:54:37:D9:2F:29:EA:2F:80:98:DD:11:FD:C9:18:18:AB:83:A2:1C:8F:90:A0:55') && al[0].relation[0] === 'delegate_permission/common.handle_all_urls', 'assetlinks.json con package y huella de subida', { status: r.status, text: r.text }); }
  r = await pub.get('/manifest.webmanifest');
  { let mf = null; try { mf = JSON.parse(r.text); } catch {}
    ok(r.status === 200 && /manifest\+json/.test(r.headers.get('content-type') || '') && mf && mf.start_url === '/' && mf.display === 'standalone' && mf.icons.length >= 3, 'manifest.webmanifest válido', { status: r.status, type: r.headers.get('content-type') }); }
  r = await pub.get('/');
  ok(/<link rel="manifest" href="\/manifest\.webmanifest">/.test(r.text), 'la portada enlaza el manifest web');
  r = await pub.get('/icon-maskable-512.png');
  ok(r.status === 200 && /image\/png/.test(r.headers.get('content-type') || ''), 'icono maskable disponible');
  // Modo app (Android/TWA): script de detección y marcas para ocultar precios/pagos solo en la app
  r = await pub.get('/js/appmode.js');
  ok(r.status === 200 && /javascript/.test(r.headers.get('content-type') || '') && /android-app:\/\/com\.esimgo\.app/.test(r.text) && /sessionStorage/.test(r.text) && !/localStorage|document\.cookie/.test(r.text), 'appmode.js se sirve (referrer android-app, solo sessionStorage)');
  r = await pub.get('/');
  ok(/<script src="\/js\/appmode\.js"><\/script>/.test(r.text), 'las páginas públicas cargan appmode.js en el head');
  for (const pg of ['/productos.html', '/terminos.html', '/devoluciones.html', '/contacto.html', '/guias']) {
    r = await pub.get(pg);
    ok(/<script src="\/js\/appmode\.js"><\/script>/.test(r.text), 'appmode.js presente en ' + pg);
  }
  // Descarga de la app Android: /app, APK, enlaces y banner
  {
    r = await pub.get('/app');
    const html = r.text;
    ok(r.status === 200 && /<h1>Descarga la app eSIMGO para Android<\/h1>/.test(html), '/app responde 200 con su H1', { status: r.status });
    ok(/<title>Descarga la app eSIMGO para Android \| /.test(html) && /<link rel="canonical" href="https:\/\/www\.esimgo\.mx\/app">/.test(html) && /<meta name="description" content="Descarga la app eSIMGO/.test(html), '/app: title, canonical y meta description');
    ok(/<meta name="msvalidate\.01" content="2156F3BFABBC8A368CC8BF9646D4A2C3">/.test(html) && /<meta name="google-adsense-account"/.test(html) && /<script src="\/js\/appmode\.js"><\/script>/.test(html), '/app: etiquetas Bing/AdSense y appmode.js');
    ok(/href="\/descargas\/eSIMGO\.apk" download="eSIMGO\.apk"/.test(html) && /Descargar app para Android/.test(html) && !/play-badge/.test(html), '/app: botón de descarga del APK (sin PLAY_STORE_URL no hay insignia de Play)');
    ok(/origen desconocido|orígenes desconocidos|apps desconocidas/i.test(html) && /compras se pueden completar dentro de la app/i.test(html), '/app: instrucciones de instalación y aviso de compras en la app');
    ok(/\/img\/app\/app-inicio\.webp/.test(html) && /src="\/icon-512\.png"/.test(html), '/app: icono y capturas');
    r = await pub.get('/app/');
    ok(r.status === 301 && r.headers.get('location') === '/app', '/app/ redirige 301 a /app');
    const apk = await fetch(A.base + '/descargas/eSIMGO.apk');
    const buf = Buffer.from(await apk.arrayBuffer());
    const fs2 = require('node:fs');
    const orig = fs2.readFileSync(path.join(__dirname, '..', 'public', 'descargas', 'eSIMGO.apk'));
    ok(apk.status === 200 && apk.headers.get('content-type') === 'application/vnd.android.package-archive' && /attachment; filename="eSIMGO\.apk"/.test(apk.headers.get('content-disposition') || '') && buf.length === orig.length && buf.equals(orig) && buf[0] === 0x50 && buf[1] === 0x4b, 'APK se sirve como application/vnd.android.package-archive con nombre eSIMGO.apk y bytes intactos', { status: apk.status, len: buf.length });
    for (const img of ['app-inicio', 'app-productos', 'app-cuenta']) {
      const ir = await pub.get('/img/app/' + img + '.webp');
      ok(ir.status === 200 && /image\/webp/.test(ir.headers.get('content-type') || ''), 'captura disponible: ' + img);
    }
    r = await pub.get('/sitemap.xml');
    ok(/<loc>[^<]*\/app<\/loc>/.test(r.text), 'sitemap.xml incluye /app');
    for (const pg of ['/', '/productos.html', '/guias', '/contacto.html', '/esim-bait', '/app']) {
      r = await pub.get(pg);
      const menu = /<div class="menu" id="menu">[\s\S]*?<a href="\/app" data-web-only data-app-link>Descarga la app<\/a>[\s\S]*?<\/div>/.test(r.text);
      const foot = /<br><a href="\/app" data-web-only data-app-link>Descarga la app<\/a><br>/.test(r.text);
      ok(menu && foot, 'menú y pie enlazan a /app (ocultos en modo app) en ' + pg);
    }
    r = await pub.get('/');
    ok(/data-app-banner hidden/.test(r.text) && /<script src="\/js\/app-banner\.js" defer><\/script>/.test(r.text), 'inicio incluye el banner de la app (oculto hasta detectar Android)');
    r = await pub.get('/productos.html');
    ok(!/data-app-banner/.test(r.text), 'el banner solo está en el inicio');
  }
  // AdSense: ads.txt y etiqueta de cuenta en el <head> de las páginas públicas
  r = await pub.get('/ads.txt');
  ok(r.status === 200 && /^text\/plain/.test(r.headers.get('content-type') || '') && r.text === 'google.com, pub-2396343201941892, DIRECT, f08c47fec0942fa0\n', '/ads.txt responde 200 text/plain con la línea de AdSense', { status: r.status, type: r.headers.get('content-type'), text: r.text });
  for (const page of ['/', '/productos.html', '/producto.html?id=1', '/contacto.html', '/aviso-privacidad.html', '/terminos.html', '/devoluciones.html', '/guias', '/guias/que-es-una-esim-mexico.html', '/carrito.html', '/cuenta.html', '/no-existe-xyz']) {
    const rr = await pub.get(page);
    const head = (rr.text.split('</head>')[0] || '');
    ok(head.includes('<meta name="google-adsense-account" content="ca-pub-2396343201941892">') && !/adsbygoogle/.test(rr.text), 'meta google-adsense-account en el head de ' + page);
  }
  // Bing Webmaster: etiqueta de verificación en el <head> de todas las páginas públicas (mismo criterio que AdSense)
  for (const page of ['/', '/productos.html', '/producto.html?id=1', '/contacto.html', '/aviso-privacidad.html', '/terminos.html', '/devoluciones.html', '/guias', '/guias/que-es-una-esim-mexico.html', '/carrito.html', '/cuenta.html', '/estado.html', '/checkout.html', '/restablecer.html', '/no-existe-xyz', '/esim-telcel', '/esim-bait']) {
    const rr = await pub.get(page);
    const head = (rr.text.split('</head>')[0] || '');
    ok((head.match(/<meta name="msvalidate\.01" content="2156F3BFABBC8A368CC8BF9646D4A2C3">/g) || []).length === 1, 'meta msvalidate.01 (Bing) una vez en el head de ' + page, { status: rr.status });
  }
  { const adm = await pub.get('/admin/'); ok(!/msvalidate/.test(adm.text), 'el panel de administración no incluye la etiqueta de Bing'); }
  // ChatGPT: etiqueta de verificación del perfil de negocio en el <head> del inicio
  {
    const tag = '<meta name="business-profile-verification" content="Jz3aA1X_aVVz0wcfYl1YxkPryA7EjL05p0K4GHbJdMo">';
    const home = await pub.get('/');
    const head = (home.text.split('</head>')[0] || '');
    ok(home.status === 200 && (head.match(/<meta name="business-profile-verification" content="Jz3aA1X_aVVz0wcfYl1YxkPryA7EjL05p0K4GHbJdMo">/g) || []).length === 1, 'meta business-profile-verification una vez en el head del inicio', { status: home.status });
    ok(head.includes(tag), 'el head del inicio incluye la etiqueta exacta de verificación de ChatGPT');
  }
  r = await pub.get('/guias/');
  ok(r.status === 301 && r.headers.get('location') === '/guias', '/guias/ redirige 301 a /guias', r.headers.get('location'));
  r = await pub.get('/guias/index.html');
  ok(r.status === 301 && r.headers.get('location') === '/guias', '/guias/index.html redirige 301 a /guias');
  r = await pub.get('/guias');
  ok(/<title>Guías de eSIM y chips en México \| eSIMGO\.MX<\/title>/.test(r.text) && /rel="canonical" href="https:\/\/www\.esimgo\.mx\/guias"/.test(r.text) && /href="\/guias">Guías<\/a>/.test(r.text), 'Guías: título, canonical y enlace en nav', (r.text.match(/<title>[^<]*<\/title>/) || [])[0]);
  r = await pub.get('/guias/que-es-una-esim-mexico.html');
  ok(/<title>Qué es una eSIM y cómo funciona en México \| eSIMGO\.MX<\/title>/.test(r.text) && /rel="canonical" href="https:\/\/www\.esimgo\.mx\/guias\/que-es-una-esim-mexico\.html"/.test(r.text) && /Una eSIM es un chip digital que ya viene integrado en tu celular/.test(r.text), 'Guía eSIM: título, canonical y texto');
  r = await pub.get('/devoluciones.html');
  ok(/<title>Política de devoluciones \| eSIMGO\.MX<\/title>/.test(r.text) && /rel="canonical" href="https:\/\/www\.esimgo\.mx\/devoluciones\.html"/.test(r.text), 'Devoluciones: título y canonical');
  r = await pub.get('/aviso-privacidad.html');
  ok(/<title>Aviso de privacidad \| eSIMGO\.MX<\/title>/.test(r.text) && /HEJM800306DK1/.test(r.text) && /Valles de Anáhuac/.test(r.text) && /27 de noviembre de 2026/.test(r.text) && !/Plantilla sin valor legal/.test(r.text) && !/\[COMPLETA:/.test(r.text) && /href="\/guias">Guías<\/a>/.test(r.text), 'Aviso de privacidad publicado con datos del responsable');
  r = await pub.get('/terminos.html');
  ok(/<title>Términos y condiciones \| eSIMGO\.MX<\/title>/.test(r.text) && /HEJM800306DK1/.test(r.text) && /Valles de Anáhuac/.test(r.text) && /tribunales competentes de Tamaulipas/.test(r.text) && !/Plantilla sin valor legal/.test(r.text) && !/\[COMPLETA:/.test(r.text), 'Términos publicados con datos del vendedor');
  r = await pub.get('/robots.txt');
  ok(r.status === 200 && /Disallow: \/admin\s*$/m.test(r.text) && /Disallow: \/admin\/\s*$/m.test(r.text), 'robots.txt bloquea /admin y /admin/', r.text);
  r = await pub.get('/admin/');
  ok(r.status === 200 && /<meta name="robots" content="noindex, nofollow">/.test(r.text) && /noindex,\s*nofollow/.test(r.headers.get('x-robots-tag') || ''), '/admin/ envía noindex en HTML y X-Robots-Tag', { tag: r.headers.get('x-robots-tag') });
  r = await fetch(A.base + '/admin', { redirect: 'manual' });
  ok(r.status === 301 && /noindex,\s*nofollow/.test(r.headers.get('x-robots-tag') || ''), '/admin redirige con X-Robots-Tag noindex, nofollow', r.headers.get('x-robots-tag'));
  r = await pub.get('/admin/admin.js');
  ok(r.status === 200 && /noindex,\s*nofollow/.test(r.headers.get('x-robots-tag') || ''), '/admin/admin.js envía X-Robots-Tag noindex, nofollow');
  r = await pub.get('/api/admin/me');
  ok(r.status === 401 && /noindex,\s*nofollow/.test(r.headers.get('x-robots-tag') || ''), 'API admin sin sesión envía X-Robots-Tag noindex, nofollow', { status: r.status, tag: r.headers.get('x-robots-tag') });
  r = await pub.get('/');
  ok((r.text.match(/<title>/g) || []).length === 1 && (r.text.match(/rel="canonical"/g) || []).length === 1 && (r.text.match(/property="og:title"/g) || []).length === 1 && (r.text.match(/application\/ld\+json/g) || []).length === 1, 'Inicio: title, canonical, Open Graph y JSON-LD sin duplicar');
  ok(/"@type":\["Store","Organization"\]/.test(r.text) && /"@type":"WebSite"/.test(r.text), 'Inicio: JSON-LD Organization y WebSite');

  section('Catálogo y filtros');
  r = await pub.get('/api/productos');
  const prods = r.json.productos;
  ok(prods.length === 8 && prods.every((p) => p.name.startsWith('[EJEMPLO]')), '8 productos [EJEMPLO] sembrados');
  ok(prods.every((p) => Number.isInteger(p.price)), 'Precios en centavos enteros');
  r = await pub.get('/api/productos?carrier=Telcel'); ok(r.json.productos.length >= 2 && r.json.productos.every((p) => p.carrier === 'Telcel'), 'Filtro por compañía');
  r = await pub.get('/api/productos?type=sim'); ok(r.json.productos.length === 3 && r.json.productos.every((p) => p.type === 'sim'), 'Filtro por tipo SIM');
  r = await pub.get('/api/productos?sort=precio_asc'); const ps = r.json.productos.map((p) => p.price); ok(ps.every((v, i) => i === 0 || ps[i - 1] <= v), 'Orden por precio ascendente');
  r = await pub.get('/api/productos?q=' + encodeURIComponent("%' OR 1=1 --")); ok(r.status === 200 && r.json.productos.length === 0, 'Búsqueda con inyección SQL no devuelve todo');
  r = await pub.get('/api/productos?q=Bait'); ok(r.json.productos.length === 2, 'Búsqueda por texto');
  r = await pub.get('/api/productos/9999'); ok(r.status === 404, 'Producto inexistente → 404');
  const esim = prods.find((p) => p.type === 'esim' && p.carrier === 'Telcel' && p.price === 29900);
  const esim2 = prods.find((p) => p.carrier === 'AT&T');
  const sim = prods.find((p) => p.type === 'sim' && p.carrier === 'Telcel');
  ok(esim.stock === 3 && sim.stock === 25, 'Stock inicial: 3 códigos eSIM, 25 chips');

  section('Admin: autenticación y seguridad');
  r = await adm.login('dueno', 'incorrecta');
  ok(r.status === 401, 'Login con contraseña incorrecta → 401');
  r = await adm.login('noexiste', 'x');
  ok(r.status === 401, 'Usuario inexistente → 401 (mismo mensaje)');
  r = await adm.get('/api/admin/dashboard');
  ok(r.status === 401, 'Ruta admin sin sesión → 401');
  r = await adm.login('dueno', ADMIN_PW);
  ok(r.status === 200 && r.json.csrf && !r.json.mustChange, 'Login correcto');
  ok(/HttpOnly/i.test(r.setCookie) && /SameSite=Lax/i.test(r.setCookie) && /Path=\//.test(r.setCookie), 'Cookie httpOnly + SameSite=Lax');
  ok(/noindex,\s*nofollow/.test(r.headers.get('x-robots-tag') || ''), 'Login admin envía X-Robots-Tag noindex, nofollow');

  section('SEO administrable desde /admin');
  r = await pub.get('/api/admin/seo');
  ok(r.status === 401, 'GET /api/admin/seo sin sesión → 401');
  r = await adm.get('/api/admin/seo');
  ok(r.status === 200 && r.json.adminBlocked === true && Array.isArray(r.json.pages) && r.json.pages.some((p) => p.key === '/') && Array.isArray(r.json.products) && r.json.products.length >= 8, 'GET /api/admin/seo entrega páginas, productos y bloqueo de /admin', r.json && { pages: r.json.pages && r.json.pages.length, products: r.json.products && r.json.products.length });
  r = await adm.put('/api/admin/seo', { global: { titleSuffix: '', defaultDescription: '', defaultOgImage: 'https://www.esimgo.mx/img/favicon.svg', robotsExtra: 'Disallow: /privado-seo' } });
  ok(r.status === 200 && /Disallow: \/privado-seo/.test(r.json.robotsPreview) && /Disallow: \/admin\s*$/m.test(r.json.robotsPreview), 'Guardar ajustes SEO globales y reglas extra de robots.txt');
  r = await pub.get('/robots.txt');
  ok(/Disallow: \/privado-seo/.test(r.text) && /Disallow: \/admin\s*$/m.test(r.text) && /Sitemap: https:\/\/www\.esimgo\.mx\/sitemap\.xml/.test(r.text), 'robots.txt publica las reglas extra y conserva el bloqueo de /admin');
  r = await adm.put('/api/admin/seo/pagina', { key: '/', title: 'Tienda eSIM México SEO prueba', description: 'Descripción personalizada de la página de inicio para la prueba SEO de eSIMGO.', ogTitle: 'Inicio OG prueba', ogDescription: 'Open Graph de inicio para la prueba.', canonical: '/', noindex: false });
  ok(r.status === 200, 'Guardar SEO de la página de inicio');
  r = await pub.get('/');
  ok(/<title>Tienda eSIM México SEO prueba<\/title>/.test(r.text) && /<meta name="description" content="Descripción personalizada de la página de inicio para la prueba SEO de eSIMGO\.">/.test(r.text), 'Inicio renderiza título y descripción personalizados', (r.text.match(/<title>[^<]*<\/title>/) || [])[0]);
  ok(/property="og:title" content="Inicio OG prueba"/.test(r.text) && /property="og:description" content="Open Graph de inicio para la prueba\."/.test(r.text) && /rel="canonical" href="https:\/\/www\.esimgo\.mx\/"/.test(r.text), 'Inicio renderiza Open Graph y canonical personalizados');
  ok((r.text.match(/<title>/g) || []).length === 1 && (r.text.match(/name="description"/g) || []).length === 1 && (r.text.match(/application\/ld\+json/g) || []).length === 1, 'Inicio personalizado no duplica title, description ni JSON-LD');
  ok(/"@type":"WebSite"/.test(r.text) && /"@type":\["Store","Organization"\]/.test(r.text), 'Inicio conserva JSON-LD Organization/WebSite tras el override');
  r = await adm.put('/api/admin/seo/pagina', { key: '/esim-telcel', title: 'eSIM Telcel SEO prueba | eSIMGO.MX', description: 'Página Telcel con SEO personalizado para comprobar el editor del panel.', noindex: true });
  ok(r.status === 200, 'Guardar SEO noindex de /esim-telcel');
  r = await pub.get('/esim-telcel');
  ok(/<title>eSIM Telcel SEO prueba \| eSIMGO\.MX<\/title>/.test(r.text) && /<meta name="robots" content="noindex, nofollow">/.test(r.text), '/esim-telcel aplica título y noindex');
  r = await pub.get('/sitemap.xml');
  ok(!/\/esim-telcel</.test(r.text) && /\/esim-bait</.test(r.text) && !/\/admin/.test(r.text), 'sitemap.xml excluye páginas noindex y /admin');
  r = await adm.put('/api/admin/seo/producto', { id: 1, title: 'eSIM Telcel 5 GB SEO producto', description: 'Descripción SEO personalizada del producto 1 para la prueba del panel.', ogImage: '/img/favicon.svg', noindex: true });
  ok(r.status === 200, 'Guardar SEO del producto 1');
  r = await pub.get('/producto.html?id=1');
  ok(/<title>eSIM Telcel 5 GB SEO producto<\/title>/.test(r.text) && /<meta name="description" content="Descripción SEO personalizada del producto 1 para la prueba del panel\.">/.test(r.text) && /noindex, nofollow/.test(r.text), 'Producto renderiza SEO personalizado y noindex');
  ok(/"@type":"Product"/.test(r.text) && /"priceCurrency":"MXN"/.test(r.text) && /schema\.org\/InStock/.test(r.text) && /Descripción SEO personalizada del producto 1/.test(r.text), 'Producto conserva JSON-LD Product con MXN y disponibilidad');
  ok(/property="og:image" content="https:\/\/www\.esimgo\.mx\/img\/favicon\.svg"/.test(r.text), 'Producto usa la imagen Open Graph personalizada');
  r = await pub.get('/sitemap.xml');
  ok(!/producto\.html\?id=1/.test(r.text) && /producto\.html\?id=2/.test(r.text), 'sitemap.xml excluye el producto marcado noindex');
  r = await adm.put('/api/admin/seo', { global: { robotsExtra: 'Allow: /admin' } });
  ok(r.status === 400, 'No se permite abrir /admin en robots.txt');
  // Restaurar valores para no alterar el resto de las pruebas
  await adm.put('/api/admin/seo/pagina', { key: '/', title: '', description: '', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false });
  await adm.put('/api/admin/seo/pagina', { key: '/esim-telcel', title: '', description: '', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false });
  await adm.put('/api/admin/seo/producto', { id: 1, title: '', description: '', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false });
  await adm.put('/api/admin/seo', { global: { titleSuffix: '', defaultDescription: '', defaultOgImage: '', robotsExtra: '' } });
  r = await pub.get('/');
  ok(/<title>eSIM y chips para México \| Telcel, AT&amp;T, Bait y más \| eSIMGO\.MX<\/title>/.test(r.text), 'Al limpiar el SEO personalizado vuelve el título original del inicio');
  const sid = adm.cookie;
  r = await adm.post('/api/admin/productos', { name: 'X' }, { noCsrf: true });
  ok(r.status === 403, 'POST admin sin token CSRF → 403');
  r = await adm.post('/api/admin/productos', { name: 'X' }, { headers: { Origin: 'https://malicioso.example' } });
  ok(r.status === 403, 'POST con Origin ajeno → 403');
  const forged = sid.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'));
  r = await client(A.base).req('GET', '/api/admin/me', undefined, { headers: { Cookie: forged } });
  ok(r.status === 401, 'Cookie con firma alterada → 401');
  r = await adm.get('/api/admin/me');
  ok(r.status === 200 && r.json.username === 'dueno', 'GET /api/admin/me');
  r = await adm.get('/api/admin/dashboard');
  ok(r.status === 200 && r.json.daily.length === 14 && r.json.today, 'Dashboard con serie de 14 días');

  section('Admin: productos e imágenes');
  r = await adm.post('/api/admin/upload', { filename: 'x.png', data: PNG.toString('base64') });
  ok(r.status === 200 && /^\/uploads\/[a-f0-9]+\.png$/.test(r.json.url), 'Subida PNG válida', r.json);
  const imgUrl = r.json.url;
  r = await pub.get(imgUrl);
  ok(r.status === 200 && r.headers.get('content-type') === 'image/png' && /sandbox/.test(r.headers.get('content-security-policy')) && r.headers.get('x-content-type-options') === 'nosniff', 'Imagen servida con tipo fijo, CSP sandbox y nosniff');
  let hasCwebp = false;
  try { execFileSync('cwebp', ['-version'], { stdio: 'ignore' }); hasCwebp = true; } catch { /* opcional */ }
  if (hasCwebp) {
    const up = await adm.post('/api/admin/upload', { filename: 'opt.png', data: solidPng(96, 64).toString('base64') });
    ok(up.status === 200 && /\.png$/.test(up.json.url), 'Subida PNG que se puede optimizar', up.json);
    const wr = await pub.get(up.json.url, { headers: { Accept: 'image/webp,image/png;q=0.8' } });
    ok(wr.status === 200 && wr.headers.get('content-type') === 'image/webp' && /Accept/.test(wr.headers.get('vary') || ''), 'Si el navegador acepta WebP, se sirve la versión optimizada', wr.headers.get('content-type'));
    const plain = await pub.get(up.json.url);
    ok(plain.headers.get('content-type') === 'image/png', 'Sin Accept webp se conserva el PNG original');
  } else skip('Versión WebP al subir', 'cwebp no está instalado; en Docker sí (paquete webp)');
  r = await adm.post('/api/admin/upload', { filename: 'x.png', data: Buffer.from('<html><script>alert(1)</script></html>').toString('base64') });
  ok(r.status === 415, 'Subida HTML disfrazado de PNG → rechazada');
  r = await adm.post('/api/admin/upload', { filename: 'x.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>').toString('base64') });
  ok(r.status === 415, 'Subida SVG → rechazada');
  r = await adm.post('/api/admin/upload', { filename: 'big.png', data: Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024)]).toString('base64') });
  ok(r.status === 413, 'Imagen mayor a 8 MB → rechazada', r.status);
  r = await adm.post('/api/admin/productos', { name: 'eSIM Prueba <b>1</b>', carrier: 'Telcel', type: 'esim', price: '150.50', description: 'desc', dataAmount: '3 GB', validityDays: 15, image: imgUrl.replace('/uploads/', ''), active: true, featured: false });
  ok(r.status === 200 && r.json.producto.price === 15050 && r.json.producto.image === imgUrl, 'Crear producto (precio en pesos → centavos, con imagen)', r.json);
  ok(r.json.producto.imageWidth === 1 && r.json.producto.imageHeight === 1, 'La API informa ancho y alto de la imagen');
  const newId = r.json.producto.id;
  r = await adm.post('/api/admin/productos', { name: 'Malo', carrier: 'Telcel', type: 'esim', price: '-5' });
  ok(r.status === 400, 'Precio negativo → 400');
  r = await adm.post('/api/admin/productos', { name: 'Malo', carrier: 'Telcel', type: 'raro', price: '5' });
  ok(r.status === 400, 'Tipo inválido → 400');
  r = await adm.post('/api/admin/productos', { name: 'Malo', carrier: 'Telcel', type: 'esim', price: '5', image: '../../server.js' });
  ok(r.status === 400, 'Imagen con ruta inválida → 400');
  r = await adm.put('/api/admin/productos/' + newId, { price: '199', featured: true });
  ok(r.status === 200 && r.json.producto.price === 19900 && r.json.producto.featured, 'Editar producto');
  r = await pub.get('/api/productos/' + newId);
  ok(r.json.producto.name === 'eSIM Prueba <b>1</b>' && r.json.producto.stock === 0, 'Nombre guardado tal cual (se muestra con textContent); stock 0 sin códigos');
  r = await adm.put('/api/admin/productos/' + newId, { active: false });
  r = await pub.get('/api/productos/' + newId);
  ok(r.status === 404, 'Producto oculto no es visible al público');
  r = await pub.get('/producto.html?id=' + newId);
  ok(r.status === 404, 'HTML de producto oculto → 404');
  r = await adm.post('/api/admin/productos', { name: 'Para borrar', carrier: 'Otro', type: 'sim', price: '10', stock: 1 });
  r = await adm.del('/api/admin/productos/' + r.json.producto.id);
  ok(r.status === 200 && r.json.archived === false, 'Borrar producto sin historial');

  section('Admin: inventario eSIM');
  r = await adm.post('/api/admin/inventario', { product_id: newId, code: 'ICCID-UNICO-0001', lpa: 'LPA:1$smdp.ejemplo$AAA', qr: { filename: 'qr.png', data: PNG.toString('base64') } });
  ok(r.status === 200 && r.json.added === 1, 'Agregar código individual con QR');
  r = await adm.post('/api/admin/inventario', { product_id: newId, bulk: 'codigo,lpa\nLOTE-0001,LPA:1$x$1\nLOTE-0002\n\nLOTE-0003;LPA:1$x$3\nICCID-UNICO-0001\n' });
  ok(r.status === 200 && r.json.added === 3 && r.json.duplicates === 1, 'Carga masiva/CSV con encabezado y duplicados', r.json);
  r = await adm.post('/api/admin/inventario', { product_id: newId, code: 'con espacio' });
  ok(r.status === 400, 'Código con caracteres inválidos → 400');
  r = await adm.post('/api/admin/inventario', { product_id: sim.id, code: 'ABCDEF' });
  ok(r.status === 400, 'No se pueden cargar códigos en producto SIM física');
  r = await adm.get('/api/admin/inventario?product_id=' + newId);
  ok(r.json.codigos.length === 4 && r.json.resumen.some((x) => x.id === newId && x.disponibles === 4), 'Listado de inventario y resumen');
  await adm.put('/api/admin/productos/' + newId, { active: true });

  section('Checkout: validaciones');
  r = await pub.post('/api/pedidos', { items: [], customer: CUSTOMER, payment: 'paypal' });
  ok(r.status === 400, 'Carrito vacío → 400');
  r = await pub.post('/api/pedidos', { items: [{ id: esim.id, qty: 1 }], customer: { ...CUSTOMER, email: 'no-es-correo' }, payment: 'paypal' });
  ok(r.status === 400 && /Correo/.test(r.json.error), 'Correo inválido → 400 en español');
  r = await pub.post('/api/pedidos', { items: [{ id: esim.id, qty: 1 }], customer: { ...CUSTOMER, phone: '123' }, payment: 'paypal' });
  ok(r.status === 400, 'Teléfono inválido → 400');
  r = await pub.post('/api/pedidos', { items: [{ id: sim.id, qty: 1 }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 400, 'SIM física sin dirección → 400');
  r = await pub.post('/api/pedidos', { items: [{ id: sim.id, qty: 1 }], customer: CUSTOMER, address: { ...ADDRESS, cp: '123' }, payment: 'manual' });
  ok(r.status === 400, 'Código postal inválido → 400');
  r = await pub.post('/api/pedidos', { items: [{ id: esim.id, qty: 11 }], customer: CUSTOMER, payment: 'paypal' });
  ok(r.status === 400, 'Cantidad > 10 → 400');
  r = await pub.post('/api/pedidos', { items: [{ id: esim.id, qty: 1 }], customer: CUSTOMER, payment: 'bitcoin' });
  ok(r.status === 400, 'Método de pago inválido → 400');
  r = await pub.post('/api/pedidos', { items: [{ id: esim.id, qty: 1 }], customer: CUSTOMER, payment: 'spei' });
  ok(r.status === 400, 'SPEI no disponible si Conekta no está configurado → 400');

  section('Checkout: clave LADA');
  r = await pub.get('/api/productos/' + esim.id);
  ok(r.json.producto.pedirLada === false, 'Un producto normal no pide LADA');
  r = await adm.post('/api/admin/productos', { name: 'eSIM LADA prueba', carrier: 'Telcel', type: 'esim', price: '120', dataAmount: '10 GB', validityDays: 30, active: true, pedirLada: true });
  ok(r.status === 200 && r.json.producto.pedirLada === true, 'Admin puede activar pedir LADA en un producto');
  const ladaP = r.json.producto;
  r = await pub.get('/api/productos/' + ladaP.id);
  ok(r.json.producto.pedirLada === true, 'El público ve pedirLada en la ficha');
  r = await pub.get('/producto.html?id=' + ladaP.id);
  ok(r.status === 200 && /Clave LADA que te interesa/.test(r.text) && /sujeto a disponibilidad/.test(r.text), 'SSR muestra el campo LADA y el texto de ayuda');
  r = await adm.post('/api/admin/inventario', { product_id: ladaP.id, bulk: 'LADA-A1\nLADA-A2\nLADA-A3\nLADA-A4\nLADA-A5\nLADA-A6\nLADA-A7\nLADA-A8' });
  ok(r.status === 200 && r.json.added === 8, 'Inventario para producto con LADA');
  r = await pub.post('/api/pedidos', { items: [{ id: ladaP.id, qty: 1 }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 400 && /LADA/i.test(r.json.error), 'Sin LADA en producto que la pide → 400');
  r = await pub.post('/api/pedidos', { items: [{ id: ladaP.id, qty: 1, lada: '5' }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 400, 'LADA de 1 dígito → 400');
  r = await pub.post('/api/pedidos', { items: [{ id: ladaP.id, qty: 1, lada: '5555' }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 400, 'LADA de 4 dígitos → 400');
  r = await pub.post('/api/pedidos', { items: [{ id: ladaP.id, qty: 1, lada: 'AB' }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 400, 'LADA no numérica → 400');
  r = await pub.post('/api/pedidos', { items: [{ id: ladaP.id, qty: 1, lada: '55' }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 200, 'LADA de 2 dígitos válida (55) → pedido creado');
  const oLada = r.json;
  r = await pub.get(`/api/pedidos/estado?n=${oLada.number}&t=${oLada.token}`);
  ok(r.json.pedido.items[0].lada === '55', 'El estado del pedido muestra la LADA al cliente');
  r = await adm.get('/api/admin/pedidos?q=' + oLada.number);
  const oLadaId = r.json.pedidos[0].id;
  r = await adm.get('/api/admin/pedidos/' + oLadaId);
  ok(r.json.pedido.items[0].lada === '55', 'El admin ve la LADA en el pedido');
  r = await pub.post('/api/pedidos', { items: [{ id: ladaP.id, qty: 1, lada: '33' }, { id: ladaP.id, qty: 2, lada: '81' }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 200, 'Dos LADA distintas del mismo producto quedan en líneas separadas');
  const oLada2 = r.json;
  r = await pub.get(`/api/pedidos/estado?n=${oLada2.number}&t=${oLada2.token}`);
  const ladaLines = r.json.pedido.items.slice().sort((a, b) => String(a.lada).localeCompare(String(b.lada)));
  ok(ladaLines.length === 2 && ladaLines[0].lada === '33' && ladaLines[0].qty === 1 && ladaLines[1].lada === '81' && ladaLines[1].qty === 2, 'Líneas 33 x1 y 81 x2 conservadas', r.json.pedido.items);
  r = await pub.post('/api/pedidos', { items: [{ id: ladaP.id, qty: 1, lada: '442' }, { id: ladaP.id, qty: 1, lada: '442' }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 200, 'Misma LADA en dos renglones se fusiona (3 dígitos, 442)');
  r = await pub.get(`/api/pedidos/estado?n=${r.json.number}&t=${r.json.token}`);
  ok(r.json.pedido.items.length === 1 && r.json.pedido.items[0].lada === '442' && r.json.pedido.items[0].qty === 2, 'Línea fusionada con LADA 442 y qty 2');
  r = await adm.post('/api/admin/productos', { name: 'eSIM sin LADA', carrier: 'Telcel', type: 'esim', price: '80', active: true, pedirLada: false });
  const noLadaP = r.json.producto;
  r = await adm.post('/api/admin/inventario', { product_id: noLadaP.id, code: 'SIN-LADA-1' });
  r = await pub.post('/api/pedidos', { items: [{ id: noLadaP.id, qty: 1, lada: '55' }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 200, 'LADA enviada en producto que no la pide se ignora y el pedido se crea');
  r = await pub.get(`/api/pedidos/estado?n=${r.json.number}&t=${r.json.token}`);
  ok(!r.json.pedido.items[0].lada, 'No se guarda LADA si el producto no la pide');
  r = await adm.put('/api/admin/productos/' + ladaP.id, { pedirLada: false });
  ok(r.status === 200 && r.json.producto.pedirLada === false, 'Admin puede apagar pedir LADA');

  section('PayPal (simulado): pago, verificación y entrega');
  r = await pub.post('/api/pedidos', { items: [{ id: newId, qty: 2 }], customer: CUSTOMER, payment: 'paypal', total: 1 });
  ok(r.status === 200 && r.json.number && r.json.token && r.json.total === 39800, 'Crear pedido PayPal (total calculado en servidor, ignora total del cliente)', r.json);
  const o1 = r.json;
  r = await pub.get(`/api/pedidos/estado?n=${o1.number}&t=${o1.token}`);
  ok(r.json.pedido.status === 'pendiente_pago' && r.json.pedido.items[0].codes.length === 0, 'Pedido pendiente: sin códigos visibles');
  r = await adm.get('/api/admin/inventario?product_id=' + newId);
  ok(r.json.resumen.find((x) => x.id === newId).reservados === 2, 'Stock reservado (2 códigos) al crear el pedido');
  r = await pub.post('/api/paypal/capturar', { number: o1.number, token: o1.token });
  ok(r.status === 400, 'Capturar sin crear orden PayPal → 400');
  r = await pub.post('/api/paypal/crear', { number: o1.number, token: 'token-incorrecto-123' });
  ok(r.status === 404, 'Crear orden PayPal con token incorrecto → 404');
  r = await pub.post('/api/paypal/crear', { number: o1.number, token: o1.token });
  ok(r.status === 200 && /^MOCK-/.test(r.json.id), 'Crear orden PayPal');
  const ppid = r.json.id;
  r = await pub.post('/api/paypal/crear', { number: o1.number, token: o1.token });
  ok(r.json.id === ppid, 'Crear orden PayPal es idempotente');
  const caps = await Promise.all(Array.from({ length: 6 }, () => pub.post('/api/paypal/capturar', { number: o1.number, token: o1.token })));
  ok(caps.every((c) => c.status === 200 && c.json.ok), '6 capturas simultáneas (Promise.all) responden OK', caps.map((c) => c.status));
  ok(caps.filter((c) => !c.json.already).length === 1, 'Solo una captura confirma el pedido (idempotente)', caps.map((c) => c.json));
  r = await pub.get(`/api/pedidos/estado?n=${o1.number}&t=${o1.token}`);
  const codes1 = r.json.pedido.items[0].codes;
  ok(r.json.pedido.status === 'entregado' && codes1.length === 2, 'Pedido entregado con exactamente 2 códigos', r.json.pedido);
  ok(codes1[0].code === 'ICCID-UNICO-0001' && codes1[0].lpa && /^data:image\/png;base64,/.test(codes1[0].qr), 'Código, LPA y QR (data URL) visibles con token');
  r = await adm.get('/api/admin/inventario?product_id=' + newId);
  const inv = r.json.resumen.find((x) => x.id === newId);
  ok(inv.asignados === 2 && inv.reservados === 0 && inv.disponibles === 2, 'Inventario: 2 asignados, 2 disponibles', inv);
  ok(r.json.codigos.filter((c) => c.status === 'asignado').every((c) => c.code.startsWith('••') && !c.code.includes('ICCID-UNICO')), 'Códigos asignados enmascarados en admin');
  r = await pub.post('/api/pedidos/consulta', { number: o1.number, email: CUSTOMER.email });
  ok(r.status === 200 && r.json.pedido.items[0].codes.length === 0 && !r.text.includes('ICCID-UNICO'), 'Consulta por número+correo no revela códigos');
  r = await pub.post('/api/pedidos/consulta', { number: o1.number, email: 'otro@ejemplo.com' });
  ok(r.status === 404, 'Consulta con correo distinto → 404');
  r = await pub.get(`/api/pedidos/estado?n=${o1.number}&t=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`);
  ok(r.status === 404, 'Estado con token incorrecto → 404');
  r = await pub.get(`/api/pedidos/estado?n=${o1.number}`);
  ok(r.status === 400, 'Estado sin token → 400');
  r = await pub.get(`/gracias.html?n=${o1.number}&t=${o1.token}`);
  ok(r.status === 200, 'Página de gracias carga');

  section('PayPal: monto manipulado no entrega');
  r = await pub.post('/api/pedidos', { items: [{ id: esim2.id, qty: 1 }], customer: CUSTOMER, payment: 'paypal' });
  const o2 = r.json;
  r = await pub.post('/api/paypal/crear', { number: o2.number, token: o2.token });
  await pub.post('/api/test/paypal-tamper', { id: r.json.id, value: '1.00' });
  r = await pub.post('/api/paypal/capturar', { number: o2.number, token: o2.token });
  ok(r.status === 402 && /monto/.test(r.json.error), 'Captura con monto distinto → 402', r.json);
  r = await pub.get(`/api/pedidos/estado?n=${o2.number}&t=${o2.token}`);
  ok(r.json.pedido.status === 'pendiente_pago' && r.json.pedido.items[0].codes.length === 0, 'Pedido manipulado sigue pendiente y sin códigos');

  section('Pago manual (transferencia/WhatsApp) y confirmaciones concurrentes');
  r = await pub.post('/api/pedidos', { items: [{ id: esim.id, qty: 2 }], customer: { ...CUSTOMER, email: 'manual@ejemplo.com' }, payment: 'manual' });
  ok(r.status === 200 && r.json.paymentMethod === 'manual', 'Crear pedido con pago manual');
  const o3 = r.json;
  r = await pub.get(`/api/pedidos/estado?n=${o3.number}&t=${o3.token}`);
  ok(r.json.pedido.bankInfo.length > 10, 'Estado muestra instrucciones de pago');
  r = await pub.post('/api/paypal/crear', { number: o3.number, token: o3.token });
  ok(r.status === 400, 'Pedido manual no puede usar PayPal');
  r = await adm.get('/api/admin/pedidos?q=' + o3.number);
  const o3id = r.json.pedidos[0].id;
  ok(r.json.pedidos.length === 1, 'Buscar pedido en admin');
  const confs = await Promise.all(Array.from({ length: 8 }, () => adm.post(`/api/admin/pedidos/${o3id}/confirmar`, {})));
  ok(confs.every((c) => c.status === 200), '8 confirmaciones simultáneas responden OK', confs.map((c) => c.status));
  ok(confs.filter((c) => !c.json.already).length === 1, 'Solo una confirmación asigna códigos');
  r = await adm.get('/api/admin/pedidos/' + o3id);
  ok(r.json.pedido.status === 'entregado' && r.json.pedido.items[0].codes.length === 2 && r.json.enlace.includes(o3.token), 'Pedido manual entregado con 2 códigos; enlace privado disponible');
  r = await adm.get('/api/admin/inventario?product_id=' + esim.id);
  const invE = r.json.resumen.find((x) => x.id === esim.id);
  ok(invE.asignados === 2 && invE.disponibles === 1, 'Sin doble asignación de códigos', invE);
  r = await pub.post('/api/pedidos', { items: [{ id: esim.id, qty: 2 }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 409, 'Sin stock suficiente → 409');
  const orders = await Promise.all(Array.from({ length: 5 }, () => pub.post('/api/pedidos', { items: [{ id: esim.id, qty: 1 }], customer: CUSTOMER, payment: 'manual' })));
  ok(orders.filter((x) => x.status === 200).length === 1 && orders.filter((x) => x.status === 409).length === 4, 'Pedidos simultáneos por el último código: solo 1 reserva', orders.map((x) => x.status));
  const o4 = orders.find((x) => x.status === 200).json;
  r = await adm.get('/api/admin/pedidos?q=' + o4.number);
  const o4id = r.json.pedidos[0].id;
  r = await adm.post(`/api/admin/pedidos/${o4id}/cancelar`, {});
  ok(r.status === 200 && r.json.pedido.status === 'cancelado', 'Cancelar pedido pendiente');
  r = await pub.get('/api/productos/' + esim.id);
  ok(r.json.producto.stock === 1, 'Cancelar libera el código reservado');
  r = await adm.post(`/api/admin/pedidos/${o4id}/confirmar`, {});
  ok(r.status === 409, 'No se puede confirmar un pedido cancelado');

  section('SIM física: envío, estados y guía');
  r = await pub.post('/api/pedidos', { items: [{ id: sim.id, qty: 2 }, { id: newId, qty: 1 }], customer: CUSTOMER, address: ADDRESS, payment: 'paypal' });
  ok(r.status === 200 && r.json.total === 2 * 14900 + 19900 + 12000, 'Pedido mixto con costo de envío', r.json);
  const o5 = r.json;
  r = await pub.get('/api/productos/' + sim.id);
  ok(r.json.producto.stock === 23, 'Stock físico reservado (25 → 23)');
  await pub.post('/api/paypal/crear', { number: o5.number, token: o5.token });
  r = await pub.post('/api/paypal/capturar', { number: o5.number, token: o5.token });
  ok(r.status === 200 && r.json.status === 'pagado', 'Pedido con SIM queda en "pagado"');
  r = await adm.get('/api/admin/pedidos?q=' + o5.number);
  const o5id = r.json.pedidos[0].id;
  r = await adm.get('/api/admin/pedidos/' + o5id);
  ok(r.json.pedido.address.cp === '06600' && r.json.pedido.items.find((i) => i.type === 'esim').codes.length === 1, 'Admin ve dirección; eSIM del pedido mixto entregada');
  r = await adm.post(`/api/admin/pedidos/${o5id}/estado`, { status: 'entregado' });
  ok(r.status === 400, 'Transición inválida pagado → entregado → 400');
  r = await adm.post(`/api/admin/pedidos/${o5id}/estado`, { status: 'preparando' });
  ok(r.status === 200 && r.json.pedido.status === 'preparando', 'pagado → preparando');
  r = await adm.post(`/api/admin/pedidos/${o5id}/estado`, { status: 'enviado' });
  ok(r.status === 400, 'Enviado sin número de guía → 400');
  r = await adm.post(`/api/admin/pedidos/${o5id}/estado`, { status: 'enviado', tracking: 'EST123456789', shipCarrier: 'Estafeta' });
  ok(r.status === 200 && r.json.pedido.tracking === 'EST123456789', 'preparando → enviado con guía');
  r = await pub.get(`/api/pedidos/estado?n=${o5.number}&t=${o5.token}`);
  ok(r.json.pedido.tracking === 'EST123456789' && r.json.pedido.status === 'enviado', 'Cliente ve la guía');
  r = await adm.post(`/api/admin/pedidos/${o5id}/estado`, { status: 'entregado' });
  ok(r.status === 200 && r.json.pedido.status === 'entregado', 'enviado → entregado');
  r = await adm.post(`/api/admin/pedidos/${o5id}/reembolso`, { note: 'Reembolso de prueba en PayPal' });
  ok(r.status === 200 && r.json.pedido.status === 'reembolsado', 'Marcar reembolsado');
  r = await pub.get(`/api/pedidos/estado?n=${o5.number}&t=${o5.token}`);
  ok(r.json.pedido.items.every((i) => i.codes.length === 0), 'Pedido reembolsado ya no muestra códigos');
  r = await adm.post(`/api/admin/pedidos/${o5id}/reenviar`, {});
  ok(r.status === 400, 'Reenviar correo en pedido reembolsado/sin SMTP → 400');
  r = await adm.post(`/api/admin/pedidos/${o3id}/reenviar`, {});
  ok(r.status === 400 && r.json.link && r.json.link.includes(o3.token), 'Sin SMTP: reenviar devuelve enlace privado para compartir');
  r = await adm.post(`/api/admin/pedidos/${o3id}/nota`, { notes: 'Cliente pidió factura' });
  ok(r.status === 200, 'Guardar notas internas');

  section('Contacto, clientes y ajustes');
  r = await pub.post('/api/contacto', { name: 'Ana', email: 'ana@ejemplo.com', phone: '', message: 'Hola, ¿tienen eSIM Bait?' });
  ok(r.status === 200, 'Enviar mensaje de contacto');
  r = await pub.post('/api/contacto', { name: 'A', email: 'malo', message: 'x' });
  ok(r.status === 400, 'Contacto inválido → 400');
  r = await adm.get('/api/admin/mensajes');
  ok(r.json.mensajes.length === 1, 'Admin ve mensajes');
  r = await adm.del('/api/admin/mensajes/' + r.json.mensajes[0].id);
  ok(r.status === 200, 'Borrar mensaje');
  r = await adm.get('/api/admin/clientes');
  ok(r.json.clientes.length >= 2 && r.json.clientes.some((c) => c.email === 'cliente@ejemplo.com' && c.gastado > 0), 'Clientes con total gastado');
  r = await adm.put('/api/admin/ajustes', { storeName: 'Mi Tienda Prueba', whatsapp: '5215512345678', shippingCost: '89.90', bankInfo: 'CLABE 000000000000000000', contactEmail: 'hola@ejemplo.com' });
  ok(r.status === 200, 'Guardar ajustes');
  r = await adm.get('/api/admin/ajustes');
  ok(r.json.tiktokPixelId === 'DC98URBC77UAR4RFDM7G' && r.json.tiktokPixelFromEnv === false, 'Ajustes muestran el píxel de TikTok por defecto');
  r = await adm.put('/api/admin/ajustes', { tiktokPixelId: 'no vale!' });
  ok(r.status === 400, 'ID de píxel de TikTok inválido → 400');
  r = await adm.put('/api/admin/ajustes', { tiktokPixelId: '0' });
  ok(r.status === 200, 'Desactivar píxel de TikTok desde admin');
  r = await pub.get('/');
  ok(!/ttq\.load/.test(r.text), 'Sin píxel de TikTok en páginas públicas cuando está en 0');
  r = await adm.put('/api/admin/ajustes', { tiktokPixelId: 'ABCDEFGH12345678' });
  ok(r.status === 200, 'Guardar un ID de píxel de TikTok personalizado');
  r = await pub.get('/');
  ok(r.text.includes("ttq.load('ABCDEFGH12345678')"), 'El HTML público usa el ID guardado en ajustes');
  r = await adm.put('/api/admin/ajustes', { tiktokPixelId: '' });
  ok(r.status === 200, 'Vaciar el ID restaura el píxel por defecto');
  r = await pub.get('/');
  ok(r.text.includes("ttq.load('DC98URBC77UAR4RFDM7G')"), 'Al vaciar el ajuste vuelve el ID por defecto');
  r = await adm.put('/api/admin/ajustes', { whatsapp: 'abc' });
  ok(r.status === 400, 'WhatsApp inválido → 400');
  r = await adm.put('/api/admin/ajustes', { paypal: { mode: 'sandbox', clientId: 'CLIENTE_ID_DE_PRUEBA', secret: 'SECRETO_SUPER_PRIVADO_123' } });
  ok(r.status === 200, 'Guardar credenciales PayPal desde el panel');
  r = await adm.get('/api/admin/ajustes');
  ok(r.json.paypal.secretSet && !r.text.includes('SECRETO_SUPER_PRIVADO_123') && r.json.paypal.secretMasked.endsWith('_123'), 'Secret de PayPal enmascarado en admin');
  r = await pub.get('/api/config');
  ok(r.json.storeName === 'Mi Tienda Prueba' && r.json.shippingCost === 8990 && !r.text.includes('SECRETO'), '/api/config refleja ajustes sin exponer el secret');
  r = await adm.post('/api/admin/smtp-test', { to: 'x@ejemplo.com' });
  ok(r.status === 400 && /SMTP/.test(r.json.error), 'Prueba SMTP sin configurar → 400 claro');
  r = await adm.post('/api/admin/paypal-test', {});
  ok(r.status === 200, 'Prueba PayPal (simulado)');
  r = await adm.post('/api/admin/password', { current: 'mala', password: 'NuevaClaveSegura123' });
  ok(r.status === 400, 'Cambio de contraseña con actual incorrecta → 400');
  r = await adm.post('/api/admin/password', { current: ADMIN_PW, password: 'corta' });
  ok(r.status === 400, 'Nueva contraseña corta → 400');
  r = await adm.post('/api/admin/password', { current: ADMIN_PW, password: 'NuevaClaveSegura123' });
  ok(r.status === 200, 'Cambiar contraseña');
  r = await client(A.base).login('dueno', 'NuevaClaveSegura123');
  ok(r.status === 200, 'Login con la nueva contraseña');
  r = await adm.post('/api/admin/logout', {});
  ok(r.status === 200, 'Logout');
  r = await adm.get('/api/admin/me');
  ok(r.status === 401, 'Sesión invalidada tras logout');
  r = await adm.get('/api/admin/dashboard', { headers: { Cookie: sid } });
  ok(r.status === 401, 'Cookie antigua ya no sirve');

  section('Sin variables de admin: contraseña temporal + cambio obligatorio + rate limit');
  const B = await startServer({ NODE_ENV: 'test' }, 'B');
  const m = B.log().match(/Contraseña:\s+(\S+)/);
  ok(!!m, 'Contraseña temporal impresa en logs');
  if (m) fs.writeFileSync(path.join(B.dir, 'admin_password_prueba.txt'), 'admin / ' + m[1] + '\n');
  const b = client(B.base);
  r = await b.login('admin', m ? m[1] : 'x');
  ok(r.status === 200 && r.json.mustChange === true, 'Login con contraseña temporal pide cambio');
  r = await b.get('/api/admin/dashboard');
  ok(r.status === 403 && r.json.mustChange, 'Bloqueado hasta cambiar la contraseña');
  r = await b.post('/api/admin/password', { current: m ? m[1] : '', password: 'OtraClaveSegura456' });
  ok(r.status === 200, 'Cambio obligatorio de contraseña');
  r = await b.get('/api/admin/dashboard');
  ok(r.status === 200, 'Acceso al panel tras el cambio');
  const rl = [];
  for (let i = 0; i < 12; i++) rl.push((await client(B.base).login('admin', 'mala' + i)).status);
  ok(rl.includes(429), 'Rate limit de login (429 tras varios intentos)', rl);
  r = await b.get('/api/config');
  ok(r.json.paypal.enabled === false && r.json.paypal.mock === false, 'Sin credenciales: PayPal desactivado (solo transferencia)');
  const bp = (await b.get('/api/productos')).json.productos.find((p) => p.type === 'esim');
  r = await b.post('/api/pedidos', { items: [{ id: bp.id, qty: 1 }], customer: CUSTOMER, payment: 'paypal' });
  ok(r.status === 400, 'Pedido PayPal rechazado si PayPal no está configurado');

  section('SETUP_TOKEN y expiración de reservas');
  const C = await startServer({ NODE_ENV: 'test', SETUP_TOKEN: 'token-de-instalacion-123', RESERVA_MANUAL_HORAS: '0.0003', EXPIRY_INTERVAL_MS: '200', SEED_EJEMPLOS: '1' }, 'C');
  const c = client(C.base);
  r = await c.get('/api/admin/setup');
  ok(r.json.needsSetup && r.json.setupTokenRequired, 'Setup pendiente con SETUP_TOKEN');
  ok(!/Contraseña:/.test(C.log()), 'Con SETUP_TOKEN no se genera contraseña temporal');
  r = await c.post('/api/admin/setup', { token: 'incorrecto', username: 'jefa', password: 'ClaveLarga12345' });
  ok(r.status === 403, 'Setup con token incorrecto → 403');
  r = await c.post('/api/admin/setup', { token: 'token-de-instalacion-123', username: 'jefa', password: 'ClaveLarga12345' });
  ok(r.status === 200, 'Setup con token correcto crea admin');
  r = await c.post('/api/admin/setup', { token: 'token-de-instalacion-123', username: 'otro', password: 'ClaveLarga12345' });
  ok(r.status === 409, 'Setup repetido → 409');
  r = await c.login('jefa', 'ClaveLarga12345');
  ok(r.status === 200 && !r.json.mustChange, 'Login del admin creado por setup');
  const cp = (await c.get('/api/productos')).json.productos;
  const ce = cp.find((p) => p.type === 'esim'), cs = cp.find((p) => p.type === 'sim');
  r = await c.post('/api/pedidos', { items: [{ id: ce.id, qty: 3 }, { id: cs.id, qty: 5 }], customer: CUSTOMER, address: ADDRESS, payment: 'manual' });
  ok(r.status === 200, 'Pedido manual con reserva corta (~1 s)');
  const oc = r.json;
  ok((await c.get('/api/productos/' + ce.id)).json.producto.stock === 0, 'Códigos reservados (stock 0)');
  await sleep(2000);
  r = await c.get(`/api/pedidos/estado?n=${oc.number}&t=${oc.token}`);
  ok(r.json.pedido.status === 'expirado', 'Pedido expira automáticamente', r.json.pedido.status);
  ok((await c.get('/api/productos/' + ce.id)).json.producto.stock === 3 && (await c.get('/api/productos/' + cs.id)).json.producto.stock === cs.stock + 0, 'Stock liberado tras expirar');
  const ocid = (await c.get('/api/admin/pedidos?q=' + oc.number)).json.pedidos[0].id;
  r = await c.post(`/api/admin/pedidos/${ocid}/confirmar`, {});
  ok(r.status === 200 && (r.json.pedido.status === 'pagado') && r.json.pedido.items.find((i) => i.type === 'esim').codes.length === 3, 'Pago tardío confirmado retoma stock y asigna códigos', r.json.pedido && r.json.pedido.status);

  section('Conekta SPEI (simulado): CLABE, webhook y confirmación');
  const { buildSpeiOrderPayload, formatConektaPhone, DIGITAL_SHIPPING_ADDRESS } = require('../lib/conekta');
  ok(formatConektaPhone('5512345678') === '+525512345678', 'Teléfono de 10 dígitos se formatea con +52');
  ok(formatConektaPhone('+52 55 1234 5678') === '+525512345678', 'Teléfono con +52 y espacios se normaliza');
  const unitEsim = buildSpeiOrderPayload({
    name: CUSTOMER.name, email: CUSTOMER.email, phone: CUSTOMER.phone,
    items: [{ name: 'eSIM SPEI 15', unit_price: 1500, qty: 1 }],
    shipping: 0, address: null, expiresAtMs: Date.now() + 48 * 3600 * 1000,
    metadata: { order_number: 'TEST-1', order_id: '1' },
  });
  ok(unitEsim.shipping_lines[0].amount === 0
    && unitEsim.shipping_contact
    && unitEsim.shipping_contact.address.street1 === DIGITAL_SHIPPING_ADDRESS.street1
    && unitEsim.shipping_contact.address.postal_code === '06600'
    && unitEsim.shipping_contact.address.country === 'MX'
    && unitEsim.customer_info.phone === '+525512345678'
    && unitEsim.line_items[0].quantity === 1
    && unitEsim.charges[0].payment_method.type === 'spei'
    && typeof unitEsim.charges[0].payment_method.expires_at === 'number',
    'Payload eSIM incluye shipping_contact digital y shipping_lines 0', unitEsim);
  const unitSim = buildSpeiOrderPayload({
    name: CUSTOMER.name, email: CUSTOMER.email, phone: CUSTOMER.phone,
    items: [{ name: 'Chip SPEI', unit_price: 1500, qty: 1 }],
    shipping: 9900, address: ADDRESS, expiresAtMs: Date.now() + 48 * 3600 * 1000,
    metadata: { order_number: 'TEST-2', order_id: '2' },
  });
  ok(unitSim.shipping_lines[0].amount === 9900
    && unitSim.shipping_contact.address.street1 === ADDRESS.street
    && unitSim.shipping_contact.address.postal_code === ADDRESS.cp
    && unitSim.shipping_contact.address.city === ADDRESS.city,
    'Payload físico usa la dirección del pedido', unitSim);
  const speiKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const speiPub = speiKeys.publicKey.export({ type: 'spki', format: 'pem' });
  const speiPriv = speiKeys.privateKey;
  const signDigest = (body) => {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
    return { raw, digest: crypto.sign('sha256', raw, speiPriv).toString('base64') };
  };
  const K = await startServer({
    NODE_ENV: 'test', CONEKTA_MOCK: '1', CONEKTA_WEBHOOK_PUBLIC_KEY: speiPub,
    ADMIN_USER: 'dueno', ADMIN_PASSWORD: ADMIN_PW, SHIPPING_COST: '99',
  }, 'K');
  const kpub = client(K.base);
  const kadm = client(K.base);
  r = await kadm.login('dueno', ADMIN_PW);
  ok(r.status === 200, 'Login admin en servidor Conekta');
  r = await kpub.get('/api/config');
  ok(r.status === 200 && r.json.conekta && r.json.conekta.enabled === true, '/api/config: Conekta activo en mock');
  ok(!JSON.stringify(r.json).includes('BEGIN PUBLIC KEY') && !JSON.stringify(r.json).includes(speiPub.slice(0, 20)), '/api/config no expone la PEM del webhook');
  r = await kadm.post('/api/admin/productos', { name: 'eSIM SPEI 10', carrier: 'Telcel', type: 'esim', price: '10', dataAmount: '1 GB', validityDays: 7, active: true });
  const cheapId = r.json.producto.id;
  r = await kadm.post('/api/admin/inventario', { product_id: cheapId, code: 'SPEI-CHEAP-0001' });
  r = await kpub.post('/api/pedidos', { items: [{ id: cheapId, qty: 1 }], customer: CUSTOMER, payment: 'spei' });
  ok(r.status === 400 && /15/.test(r.json.error || ''), 'Total SPEI menor a $15 → 400', r.json);
  r = await kadm.post('/api/admin/productos', { name: 'eSIM SPEI 15', carrier: 'Telcel', type: 'esim', price: '15', dataAmount: '1 GB', validityDays: 7, active: true });
  const speiProd = r.json.producto.id;
  await kadm.post('/api/admin/inventario', { product_id: speiProd, bulk: 'SPEI-OK-0001\nSPEI-OK-0002\nSPEI-OK-0003' });
  r = await kpub.post('/api/pedidos', { items: [{ id: speiProd, qty: 1 }], customer: CUSTOMER, payment: 'spei' });
  ok(r.status === 200 && r.json.paymentMethod === 'spei' && r.json.spei && /^\d{18}$/.test(r.json.spei.clabe), 'Crear pedido SPEI devuelve CLABE de 18 dígitos', r.json);
  const sOrd = r.json;
  const lastEsim = await kpub.get('/api/test/conekta-last');
  const slEsim = lastEsim.json && lastEsim.json.payload && lastEsim.json.payload.shipping_lines;
  ok(lastEsim.status === 200 && Array.isArray(slEsim) && slEsim[0] && slEsim[0].amount === 0, 'Pedido eSIM SPEI envía shipping_lines con monto 0', lastEsim.json);
  const scEsim = lastEsim.json.payload && lastEsim.json.payload.shipping_contact;
  ok(scEsim && scEsim.address && scEsim.address.country === 'MX' && scEsim.address.postal_code === '06600' && scEsim.address.street1 === DIGITAL_SHIPPING_ADDRESS.street1, 'Pedido eSIM SPEI envía shipping_contact digital', lastEsim.json);
  r = await kadm.post('/api/admin/productos', { name: 'Chip SPEI', carrier: 'Telcel', type: 'sim', price: '15', stock: 3, active: true });
  const speiSim = r.json.producto.id;
  const rSim = await kpub.post('/api/pedidos', { items: [{ id: speiSim, qty: 1 }], customer: { ...CUSTOMER, email: 'speisim@ejemplo.com' }, address: ADDRESS, payment: 'spei' });
  ok(rSim.status === 200 && rSim.json.spei && /^\d{18}$/.test(rSim.json.spei.clabe), 'Pedido SPEI con envío físico genera CLABE', rSim.json);
  const lastSim = await kpub.get('/api/test/conekta-last');
  const slSim = lastSim.json && lastSim.json.payload && lastSim.json.payload.shipping_lines;
  ok(lastSim.status === 200 && Array.isArray(slSim) && slSim[0] && slSim[0].amount === 9900, 'Pedido físico SPEI envía shipping_lines con el costo de envío', lastSim.json);
  const scSim = lastSim.json.payload && lastSim.json.payload.shipping_contact;
  ok(scSim && scSim.address && scSim.address.street1 === ADDRESS.street && scSim.address.postal_code === ADDRESS.cp, 'Pedido físico SPEI envía shipping_contact con la dirección', lastSim.json);
  const clabe1 = sOrd.spei.clabe;
  r = await kpub.get(`/api/pedidos/estado?n=${sOrd.number}&t=${sOrd.token}`);
  ok(r.json.pedido.status === 'pendiente_pago' && r.json.pedido.spei.clabe === clabe1 && r.json.pedido.items[0].codes.length === 0, 'Estado pendiente muestra CLABE y no revela códigos');
  r = await kpub.post('/api/conekta/crear', { number: sOrd.number, token: sOrd.token });
  ok(r.status === 200 && r.json.spei.clabe === clabe1, 'POST /api/conekta/crear es idempotente');
  const kPed = (await kadm.get('/api/admin/pedidos?q=' + sOrd.number)).json.pedidos[0];
  r = await kadm.post(`/api/admin/pedidos/${kPed.id}/confirmar`, {});
  ok(r.status === 400, 'Admin no confirma un SPEI impago');

  const evPaid = {
    livemode: false,
    id: 'evt_test_paid_1',
    object: 'event',
    type: 'order.paid',
    data: { object: { object: 'order', id: 'ord_does_not_exist', currency: 'MXN', amount: 1500, payment_status: 'paid' } },
  };
  r = await kpub.post('/api/conekta/webhook', evPaid, { noCsrf: true });
  ok(r.status === 400, 'Webhook sin firma → 400');
  let signed = signDigest(evPaid);
  r = await fetch(K.base + '/api/conekta/webhook', { method: 'POST', headers: { Digest: 'A'.repeat(344), 'Content-Type': 'application/json' }, body: signed.raw });
  ok(r.status === 400, 'Webhook con firma inválida → 400', r.status);

  const kDetail = (await kadm.get('/api/admin/pedidos/' + kPed.id)).json.pedido;
  evPaid.data.object.id = kDetail.conektaOrderId;
  evPaid.data.object.amount = 9999;
  signed = signDigest(evPaid);
  r = await fetch(K.base + '/api/conekta/webhook', { method: 'POST', headers: { Digest: signed.digest, 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: signed.raw });
  ok(r.status === 200, 'Webhook con firma válida acepta Origin externo (skipOrigin)');
  r = await kpub.get(`/api/pedidos/estado?n=${sOrd.number}&t=${sOrd.token}`);
  ok(r.json.pedido.status === 'pendiente_pago', 'Monto distinto no confirma el pedido');

  evPaid.data.object.amount = 1500;
  evPaid.id = 'evt_test_paid_2';
  signed = signDigest(evPaid);
  r = await fetch(K.base + '/api/conekta/webhook', { method: 'POST', headers: { digest: signed.digest, 'Content-Type': 'application/json' }, body: signed.raw });
  ok(r.status === 200 && (await r.json()).received === true, 'Webhook order.paid con monto correcto → 200');
  r = await kpub.get(`/api/pedidos/estado?n=${sOrd.number}&t=${sOrd.token}`);
  ok(r.json.pedido.status === 'entregado' && r.json.pedido.items[0].codes.length === 1 && r.json.pedido.items[0].codes[0].code === 'SPEI-OK-0001', 'Pedido SPEI entregado con código tras order.paid', r.json.pedido);
  const again = await fetch(K.base + '/api/conekta/webhook', { method: 'POST', headers: { Digest: signed.digest, 'Content-Type': 'application/json' }, body: signed.raw });
  ok(again.status === 200, 'Webhook order.paid es idempotente');
  r = await kpub.get(`/api/pedidos/estado?n=${sOrd.number}&t=${sOrd.token}`);
  ok(r.json.pedido.status === 'entregado' && r.json.pedido.items[0].codes.length === 1, 'Segundo webhook no duplica códigos');

  r = await kpub.post('/api/pedidos', { items: [{ id: speiProd, qty: 1 }], customer: { ...CUSTOMER, email: 'spei2@ejemplo.com' }, payment: 'spei' });
  ok(r.status === 200 && r.json.spei && r.json.spei.clabe, 'Segundo pedido SPEI');
  const sOrd2 = r.json;
  const d2 = (await kadm.get('/api/admin/pedidos?q=' + sOrd2.number)).json.pedidos[0];
  const det2 = (await kadm.get('/api/admin/pedidos/' + d2.id)).json.pedido;
  const evExp = {
    livemode: false, id: 'evt_test_exp', object: 'event', type: 'order.expired',
    data: { object: { object: 'order', id: det2.conektaOrderId, currency: 'MXN', amount: 1500 } },
  };
  signed = signDigest(evExp);
  r = await fetch(K.base + '/api/conekta/webhook', { method: 'POST', headers: { Digest: signed.digest, 'Content-Type': 'application/json' }, body: signed.raw });
  ok(r.status === 200, 'Webhook order.expired → 200');
  r = await kpub.get(`/api/pedidos/estado?n=${sOrd2.number}&t=${sOrd2.token}`);
  ok(r.json.pedido.status === 'expirado', 'order.expired marca el pedido como expirado', r.json.pedido.status);

  section('PAYPAL_MOCK no se activa fuera de NODE_ENV=test');
  const D = await startServer({ NODE_ENV: 'production', PAYPAL_MOCK: '1', CONEKTA_MOCK: '1', ADMIN_USER: 'x', ADMIN_PASSWORD: 'ClaveLarga12345' }, 'D');
  r = await client(D.base).get('/api/config');
  ok(r.json.paypal.mock === false && r.json.paypal.enabled === false, 'PAYPAL_MOCK=1 ignorado en producción');
  ok(r.json.conekta && r.json.conekta.enabled === false, 'CONEKTA_MOCK=1 ignorado en producción');
  r = await client(D.base).post('/api/test/paypal-tamper', { id: 'x', value: '1' });
  ok(r.status === 404, 'Ruta de prueba inexistente en producción');
  r = await client(D.base).get('/api/test/conekta-last');
  ok(r.status === 404, 'Ruta de prueba Conekta inexistente en producción');
  ok(/PAYPAL_MOCK=1 ignorado/.test(D.log()), 'Aviso en logs');
  ok(/CONEKTA_MOCK=1 ignorado/.test(D.log()), 'Aviso CONEKTA_MOCK en logs');
  r = await fetch(D.base + '/health');
  ok(r.status === 200, 'Arranca sin SMTP ni PayPal (config opcional)');

  section('Avisos de visita por Telegram');
  const visitas = require('../lib/visitas');
  const CHROME_MOBILE = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
  const CHROME_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  ok(visitas.isBotUserAgent('') && visitas.isBotUserAgent('   '), 'UA vacía se trata como bot');
  ok(visitas.isBotUserAgent('Googlebot/2.1') && visitas.isBotUserAgent('bingbot') && visitas.isBotUserAgent('facebookexternalhit/1.1') && visitas.isBotUserAgent('HeadlessChrome/120') && visitas.isBotUserAgent('curl/8.0') && visitas.isBotUserAgent('Wget/1.21') && visitas.isBotUserAgent('python-requests/2.31') && visitas.isBotUserAgent('Mozilla/5.0 compatible; crawler') && visitas.isBotUserAgent('Lighthouse'), 'Filtro de bots y crawlers');
  ok(!visitas.isBotUserAgent(CHROME_MOBILE) && !visitas.isBotUserAgent(CHROME_DESKTOP) && !visitas.isBotUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'), 'UA de navegador real no se filtra');
  ok(visitas.clientIp({ headers: { 'x-forwarded-for': '187.216.50.10, 10.0.0.5' }, socket: { remoteAddress: '127.0.0.1' } }) === '187.216.50.10', 'IP cliente: primer valor de x-forwarded-for');
  ok(visitas.clientIp({ headers: {}, socket: { remoteAddress: '::ffff:192.168.1.9' } }) === '192.168.1.9', 'IP cliente: fallback al socket (IPv4-mapeada)');
  ok(visitas.isPrivateIp('127.0.0.1') && visitas.isPrivateIp('10.1.2.3') && visitas.isPrivateIp('192.168.0.1') && !visitas.isPrivateIp('187.216.50.10'), 'Detección de IP privada');
  ok(visitas.visitasEnabled({}, true) && visitas.visitasEnabled({ TELEGRAM_VISITAS: '' }, true) && !visitas.visitasEnabled({ TELEGRAM_VISITAS: '0' }, true) && !visitas.visitasEnabled({ TELEGRAM_VISITAS: 'off' }, true) && !visitas.visitasEnabled({}, false), 'TELEGRAM_VISITAS enciende por defecto y se apaga con 0/off');
  ok(visitas.countryFlag('MX') === '🇲🇽' && visitas.countryFlag('mx') === '🇲🇽' && visitas.countryFlag('xx1') === '', 'Bandera a partir del código de país');
  ok(visitas.deviceInfo(CHROME_MOBILE).dispositivo === 'Móvil' && visitas.deviceInfo(CHROME_MOBILE).navegador === 'Chrome' && visitas.deviceInfo(CHROME_MOBILE).sistema === 'Android', 'Dispositivo móvil Chrome/Android');
  ok(visitas.deviceInfo(CHROME_DESKTOP).dispositivo === 'Computadora' && visitas.deviceInfo(CHROME_DESKTOP).sistema === 'Windows', 'Dispositivo computadora Windows');
  ok(visitas.deviceInfo('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1').dispositivo === 'Tablet', 'iPad se detecta como tablet');
  ok(visitas.referrerLabel('') === 'Directo' && visitas.referrerLabel('https://www.google.com/search?q=esim') === 'google.com' && visitas.referrerLabel('no-es-url') === 'Directo', 'Referrer: dominio o Directo');
  const camp = visitas.campaignInfo('https://www.esimgo.mx/?utm_source=google&utm_medium=cpc&utm_campaign=esim&gclid=ABC123');
  ok(camp.googleAds && camp.utm.includes('utm_source=google') && camp.utm.includes('utm_medium=cpc') && camp.utm.includes('utm_campaign=esim'), 'UTM y presencia de gclid (Google Ads)');
  const msg = visitas.formatVisitMessage({
    path: '/productos.html',
    url: 'https://www.esimgo.mx/productos.html?utm_source=google&utm_medium=cpc&utm_campaign=esim&gclid=ABC123',
    referer: 'https://www.google.com/',
    ua: CHROME_MOBILE,
    language: 'es-MX,es;q=0.9',
    ip: '187.216.50.10',
    geo: { country: 'México', countryCode: 'MX', region: 'Jalisco', city: 'Guadalajara', isp: 'Telmex' },
    now: Date.parse('2026-11-29T09:54:00Z'),
  });
  ok(/^👀 Nueva visita/.test(msg) && msg.includes('Página: /productos.html') && msg.includes('URL: https://www.esimgo.mx/productos.html?utm_source=google') && msg.includes('De dónde llegó: google.com') && msg.includes('UTM: utm_source=google, utm_medium=cpc, utm_campaign=esim') && msg.includes('Origen: Google Ads') && msg.includes('Dispositivo: Móvil · Chrome · Android') && msg.includes('Idioma: es-MX') && msg.includes('Ubicación: 🇲🇽 México, Jalisco, Guadalajara') && msg.includes('ISP: Telmex') && msg.includes('IP: 187.216.50.10') && msg.includes('hora de la Ciudad de México'), 'Formato del mensaje de visita', msg);

  const geoMx = { country: 'México', countryCode: 'MX', region: 'Jalisco', city: 'Guadalajara', isp: 'Telmex', connectionType: 'isp' };
  const geoUs = { country: 'United States', countryCode: 'US', region: 'Texas', city: 'Austin', isp: 'AT&T', connectionType: 'isp' };
  ok(visitas.parseNotifyCountries(undefined).has('MX') && visitas.parseNotifyCountries(undefined).has('US') && visitas.parseNotifyCountries(undefined).size === 2, 'VISIT_NOTIFY_COUNTRIES por defecto MX,US');
  ok(visitas.parseNotifyCountries('') == null && visitas.parseNotifyCountries('  ') == null, 'VISIT_NOTIFY_COUNTRIES vacío permite todos los países');
  ok(visitas.countryAllowed('mx', visitas.parseNotifyCountries('MX,US')) && visitas.countryAllowed('US', visitas.parseNotifyCountries('mx, us')) && !visitas.countryAllowed('PK', visitas.parseNotifyCountries(undefined)) && visitas.countryAllowed('AR', null), 'Filtro de país MX/US');
  ok(visitas.envFlagOn(undefined, true) && visitas.envFlagOn('', true) && !visitas.envFlagOn('0', true) && !visitas.envFlagOn('off', true), 'VISIT_NOTIFY_SKIP_HOSTING encendido por defecto');
  ok(visitas.isDatacenterOrProxy({ connectionType: 'hosting' }) && visitas.isDatacenterOrProxy({ hosting: true }) && visitas.isDatacenterOrProxy({ proxy: true }) && visitas.isDatacenterOrProxy({ vpn: true }) && !visitas.isDatacenterOrProxy(geoMx), 'Detecta hosting/proxy/VPN cuando el geo lo indica');

  const sent = [];
  const geoLogs = [];
  const t1 = visitas.createVisitTracker({ enabled: true, send: async (text) => { sent.push(text); }, lookupGeo: async () => { throw new Error('geo caído'); }, cooldownMs: 24 * 3600 * 1000, dailyCap: 300, now: () => 1_700_000_000_000, log: (m) => geoLogs.push(m) });
  const reqVisita = { method: 'GET', url: '/?utm_source=fb', headers: { 'user-agent': CHROME_MOBILE, host: 'www.esimgo.mx', 'x-forwarded-proto': 'https', 'x-forwarded-for': '187.216.50.10', referer: 'https://m.facebook.com/', 'accept-language': 'es-MX' }, socket: { remoteAddress: '127.0.0.1' } };
  const first = t1.consider(reqVisita);
  ok(!first.skipped && first.pending, 'Primera visita se acepta');
  const out1 = await first.pending;
  ok(!out1.sent && out1.skipped === 'geo' && sent.length === 0 && geoLogs.some((m) => /geolocalización falló/.test(m) && /no se envía aviso/.test(m)), 'Si la geolocalización falla, no se envía el aviso y se registra en el log');
  ok(t1.consider(reqVisita).skipped === 'dedupe', 'Misma IP+UA se deduplica en 24 h');
  const otherUa = { ...reqVisita, headers: { ...reqVisita.headers, 'user-agent': CHROME_DESKTOP } };
  const secondUa = t1.consider(otherUa);
  ok(!secondUa.skipped, 'Misma IP con otro UA cuenta como otro visitante');
  await secondUa.pending;

  const sentMx = [];
  const tMx = visitas.createVisitTracker({ enabled: true, send: async (text) => { sentMx.push(text); }, lookupGeo: async () => geoMx, cooldownMs: 24 * 3600 * 1000, dailyCap: 300, now: () => 1_700_000_000_000 });
  const mxOut = await tMx.consider(reqVisita).pending;
  ok(mxOut.sent && /Nueva visita/.test(mxOut.text) && /Ubicación:/.test(mxOut.text) && /De dónde llegó: m.facebook.com/.test(mxOut.text) && sentMx.length === 1, 'Visita de México con ISP residencial sí avisa');
  const usOut = await visitas.createVisitTracker({ enabled: true, send: async () => {}, lookupGeo: async () => geoUs, now: () => 1_700_000_000_000 }).consider({ ...reqVisita, headers: { ...reqVisita.headers, 'x-forwarded-for': '8.8.8.8' } }).pending;
  ok(usOut.sent, 'Visita de Estados Unidos con ISP residencial sí avisa');
  const pkOut = await visitas.createVisitTracker({ enabled: true, send: async () => {}, lookupGeo: async () => ({ country: 'Pakistan', countryCode: 'PK', city: 'Karachi', isp: 'Residential ISP', connectionType: 'isp' }), now: () => 1_700_000_000_000 }).consider({ ...reqVisita, headers: { ...reqVisita.headers, 'x-forwarded-for': '39.32.0.1' } }).pending;
  ok(!pkOut.sent && pkOut.skipped === 'country', 'Visita de Pakistán no genera aviso');
  const arOut = await visitas.createVisitTracker({ enabled: true, send: async () => {}, lookupGeo: async () => ({ country: 'Argentina', countryCode: 'AR', city: 'Buenos Aires', isp: 'Telecom', connectionType: 'isp' }), now: () => 1_700_000_000_000 }).consider({ ...reqVisita, headers: { ...reqVisita.headers, 'x-forwarded-for': '181.1.2.3' } }).pending;
  ok(!arOut.sent && arOut.skipped === 'country', 'Visita de Argentina no genera aviso');
  const hostOut = await visitas.createVisitTracker({ enabled: true, send: async () => {}, lookupGeo: async () => ({ ...geoUs, isp: 'Google LLC', connectionType: 'hosting' }), now: () => 1_700_000_000_000 }).consider({ ...reqVisita, headers: { ...reqVisita.headers, 'x-forwarded-for': '8.8.4.4' } }).pending;
  ok(!hostOut.sent && hostOut.skipped === 'hosting', 'IP de hosting en país permitido no genera aviso');
  const proxyOut = await visitas.createVisitTracker({ enabled: true, send: async () => {}, lookupGeo: async () => ({ ...geoMx, proxy: true }), now: () => 1_700_000_000_000 }).consider({ ...reqVisita, headers: { ...reqVisita.headers, 'x-forwarded-for': '187.216.50.11' } }).pending;
  ok(!proxyOut.sent && proxyOut.skipped === 'hosting', 'IP marcada como proxy/VPN no genera aviso');
  const hostOff = await visitas.createVisitTracker({ enabled: true, skipHosting: '0', send: async () => {}, lookupGeo: async () => ({ ...geoUs, connectionType: 'hosting' }), now: () => 1_700_000_000_000 }).consider({ ...reqVisita, headers: { ...reqVisita.headers, 'x-forwarded-for': '1.1.1.1' } }).pending;
  ok(hostOff.sent, 'VISIT_NOTIFY_SKIP_HOSTING=0 permite avisar IPs de hosting');
  const allCountries = await visitas.createVisitTracker({ enabled: true, notifyCountries: '', send: async () => {}, lookupGeo: async () => ({ country: 'Pakistan', countryCode: 'PK', city: 'Karachi', isp: 'PTCL', connectionType: 'isp' }), now: () => 1_700_000_000_000 }).consider({ ...reqVisita, headers: { ...reqVisita.headers, 'x-forwarded-for': '39.32.0.2' } }).pending;
  ok(allCountries.sent, 'VISIT_NOTIFY_COUNTRIES vacío avisa cualquier país');

  const capSent = [];
  const tCap = visitas.createVisitTracker({ enabled: true, dailyCap: 2, cooldownMs: 24 * 3600 * 1000, send: async (text) => { capSent.push(text); }, lookupGeo: async () => geoMx, now: () => 1_700_000_000_000 });
  for (let i = 0; i < 2; i++) {
    const rr = tCap.consider({ method: 'GET', url: '/', headers: { 'user-agent': CHROME_DESKTOP + ' X' + i, 'x-forwarded-for': '187.216.50.10' } });
    ok(!rr.skipped, 'Visita ' + (i + 1) + ' dentro del tope diario');
    const capOut = await rr.pending;
    ok(capOut.sent, 'Visita ' + (i + 1) + ' envía aviso dentro del tope');
  }
  const capThird = tCap.consider({ method: 'GET', url: '/', headers: { 'user-agent': CHROME_DESKTOP + ' X9', 'x-forwarded-for': '187.216.50.10' } });
  ok(capThird.skipped === 'cap', 'Tope diario de avisos');
  ok(capSent.length === 2, 'El tope diario cuenta solo avisos enviados');
  const tCapForeign = visitas.createVisitTracker({ enabled: true, dailyCap: 1, cooldownMs: 24 * 3600 * 1000, send: async () => {}, lookupGeo: async (ip) => (ip === '187.216.50.10' ? geoMx : { country: 'Pakistan', countryCode: 'PK', connectionType: 'isp' }), now: () => 1_700_000_000_000 });
  await tCapForeign.consider({ method: 'GET', url: '/', headers: { 'user-agent': CHROME_DESKTOP, 'x-forwarded-for': '39.32.0.3' } }).pending;
  const afterForeign = tCapForeign.consider({ method: 'GET', url: '/', headers: { 'user-agent': CHROME_DESKTOP + ' Y', 'x-forwarded-for': '187.216.50.10' } });
  ok(!afterForeign.skipped && (await afterForeign.pending).sent, 'Visitas filtradas por país no consumen el tope diario');
  ok(visitas.createVisitTracker({ enabled: false }).consider(reqVisita).skipped === 'disabled', 'Tracker desactivado no avisa');
  ok(visitas.createVisitTracker({ enabled: true, ignoreIps: '187.216.50.10', send: async () => {}, lookupGeo: async () => geoMx }).consider(reqVisita).skipped === 'ignored', 'IP en TELEGRAM_VISITAS_IGNORAR_IPS se omite');
  ok(visitas.createVisitTracker({ enabled: true }).consider({ method: 'HEAD', url: '/', headers: { 'user-agent': CHROME_MOBILE, 'x-forwarded-for': '8.8.8.8' } }).skipped === 'method', 'HEAD no genera aviso');
  ok((await visitas.lookupGeo('8.8.8.8', { fetchImpl: async () => { throw new Error('timeout'); } })) === null, 'lookupGeo devuelve null si fetch lanza');
  ok((await visitas.lookupGeo('8.8.8.8', { fetchImpl: async () => ({ json: async () => ({ success: false }) }) })) === null, 'lookupGeo devuelve null si la API falla');
  ok((await visitas.lookupGeo('127.0.0.1', { fetchImpl: async () => { throw new Error('no debería llamarse'); } })) === null, 'No se consulta geo para IP privada');
  const cached = await visitas.lookupGeo('1.1.1.1', {
    fetchImpl: async () => ({ json: async () => ({ success: true, country: 'Australia', country_code: 'AU', region: 'Queensland', city: 'Brisbane', connection: { isp: 'Cloudflare', type: 'hosting' } }) }),
    cache: new Map(),
    now: () => 1000,
  });
  ok(cached && cached.city === 'Brisbane' && cached.countryCode === 'AU' && cached.isp === 'Cloudflare' && cached.connectionType === 'hosting' && visitas.isDatacenterOrProxy(cached), 'lookupGeo parsea ipwho.is y connection.type');
  const ipapi = await visitas.lookupGeo('9.9.9.9', {
    fetchImpl: async () => ({ json: async () => ({ status: 'success', country: 'United States', countryCode: 'US', regionName: 'California', city: 'San Jose', isp: 'Example', hosting: true, proxy: false }) }),
  });
  ok(ipapi && ipapi.countryCode === 'US' && ipapi.hosting === true && visitas.isDatacenterOrProxy(ipapi), 'lookupGeo parsea flags hosting/proxy de un proveedor alternativo');

  const mockHits = { telegram: [], geo: [] };
  const mockSrv = http.createServer((req, res) => {
    if (req.method === 'POST' && /\/bot.*\/sendMessage/.test(req.url || '')) {
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => {
        try { mockHits.telegram.push(JSON.parse(b || '{}')); } catch { mockHits.telegram.push({ raw: b }); }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
      return;
    }
    if ((req.url || '').startsWith('/ipwho/')) {
      mockHits.geo.push(decodeURIComponent((req.url || '').slice('/ipwho/'.length)));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const ip = decodeURIComponent((req.url || '').slice('/ipwho/'.length));
      if (ip === '39.32.10.10') {
        res.end(JSON.stringify({ success: true, country: 'Pakistan', country_code: 'PK', region: 'Sindh', city: 'Karachi', connection: { isp: 'Residential ISP', type: 'isp' } }));
        return;
      }
      if (ip === '8.8.8.8') {
        res.end(JSON.stringify({ success: true, country: 'United States', country_code: 'US', region: 'California', city: 'San Jose', connection: { isp: 'Google LLC', type: 'hosting' } }));
        return;
      }
      res.end(JSON.stringify({ success: true, country: 'México', country_code: 'MX', region: 'Jalisco', city: 'Guadalajara', connection: { isp: 'Telmex', type: 'isp' } }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve, reject) => { mockSrv.listen(0, '127.0.0.1', resolve); mockSrv.on('error', reject); });
  servers.push(mockSrv);
  const mockPort = mockSrv.address().port;
  const mockBase = 'http://127.0.0.1:' + mockPort;
  const V = await startServer({
    NODE_ENV: 'test', PAYPAL_MOCK: '1', ADMIN_USER: 'dueno', ADMIN_PASSWORD: ADMIN_PW,
    TELEGRAM_BOT_TOKEN: '123456:TESTTOKEN', TELEGRAM_CHAT_ID: '111',
    TELEGRAM_API: mockBase, GEO_IP_URL: mockBase + '/ipwho/',
  }, 'V');
  const visitaHeaders = { 'user-agent': CHROME_MOBILE, 'x-forwarded-for': '187.216.50.10', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'www.esimgo.mx', referer: 'https://www.google.com/aclk', 'accept-language': 'es-MX,es;q=0.9' };
  await fetch(V.base + '/productos.html?utm_source=google&utm_medium=cpc&utm_campaign=esim&gclid=ABC123', { headers: visitaHeaders });
  let got = false;
  for (let i = 0; i < 40 && !got; i++) { if (mockHits.telegram.length) got = true; else await sleep(50); }
  const tg = mockHits.telegram[0] && mockHits.telegram[0].text || '';
  ok(got && /👀 Nueva visita/.test(tg) && /Página: \/productos.html/.test(tg) && /utm_source=google/.test(tg) && /Origen: Google Ads/.test(tg) && /De dónde llegó: google.com/.test(tg) && /Móvil/.test(tg) && /es-MX/.test(tg) && /187\.216\.50\.10/.test(tg) && /México/.test(tg) && /Guadalajara/.test(tg), 'GET de página pública envía aviso completo a Telegram', tg);
  const nAfterFirst = mockHits.telegram.length;
  await fetch(V.base + '/productos.html', { headers: visitaHeaders });
  await sleep(200);
  ok(mockHits.telegram.length === nAfterFirst, 'La segunda visita del mismo visitante no reenvía');
  const n0 = mockHits.telegram.length;
  await fetch(V.base + '/admin/', { headers: visitaHeaders });
  await fetch(V.base + '/api/config', { headers: visitaHeaders });
  await fetch(V.base + '/css/styles.css', { headers: visitaHeaders });
  await fetch(V.base + '/health', { headers: visitaHeaders });
  await fetch(V.base + '/', { method: 'HEAD', headers: visitaHeaders });
  await fetch(V.base + '/', { headers: { ...visitaHeaders, 'user-agent': 'Googlebot/2.1' } });
  await fetch(V.base + '/', { headers: { ...visitaHeaders, 'user-agent': '' } });
  await sleep(250);
  ok(mockHits.telegram.length === n0, 'Admin, API, estáticos, health, HEAD y bots no generan aviso');
  await fetch(V.base + '/', { headers: { ...visitaHeaders, 'x-forwarded-for': '39.32.10.10', 'user-agent': CHROME_DESKTOP } });
  await fetch(V.base + '/', { headers: { ...visitaHeaders, 'x-forwarded-for': '8.8.8.8', 'user-agent': CHROME_DESKTOP + ' Hosting' } });
  await sleep(250);
  ok(mockHits.telegram.length === n0, 'Visitas de otro país o de IP hosting no generan aviso');

  const Voff = await startServer({
    NODE_ENV: 'test', PAYPAL_MOCK: '1', ADMIN_USER: 'dueno', ADMIN_PASSWORD: ADMIN_PW,
    TELEGRAM_BOT_TOKEN: '123456:TESTTOKEN', TELEGRAM_CHAT_ID: '111',
    TELEGRAM_API: mockBase, TELEGRAM_VISITAS: '0',
  }, 'Voff');
  const nOff = mockHits.telegram.length;
  await fetch(Voff.base + '/', { headers: visitaHeaders });
  await sleep(250);
  ok(mockHits.telegram.length === nOff, 'TELEGRAM_VISITAS=0 no envía avisos de visita');

  section('Correo: Resend HTTPS y respaldo SMTP');
  const FAKE_RESEND_KEY = 're_test_clave_falsa_no_enviar';
  const resendHits = [];
  const resendSrv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let json = null; try { json = JSON.parse(body); } catch { /* */ }
      resendHits.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', json });
      if (req.method === 'POST' && req.url === '/emails') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'email_mock_' + resendHits.length }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'ruta mock desconocida' }));
    });
  });
  await new Promise((resolve, reject) => { resendSrv.listen(0, '127.0.0.1', resolve); resendSrv.on('error', reject); });
  servers.push(resendSrv);
  const resendBase = 'http://127.0.0.1:' + resendSrv.address().port;

  const smtpInbox = [];
  const smtpSrv = net.createServer((sock) => {
    sock.setEncoding('utf8');
    let buf = '', dataMode = false, data = '';
    sock.write('220 mock.smtp ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk;
      if (dataMode) {
        data += buf; buf = '';
        const end = data.indexOf('\r\n.\r\n');
        if (end >= 0) { smtpInbox.push(data.slice(0, end)); dataMode = false; data = ''; sock.write('250 OK\r\n'); }
        return;
      }
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const u = line.toUpperCase();
        if (u.startsWith('EHLO') || u.startsWith('HELO')) sock.write('250 mock.smtp\r\n');
        else if (u === 'DATA') { dataMode = true; sock.write('354 End data\r\n'); }
        else if (u === 'QUIT') { sock.write('221 Bye\r\n'); sock.end(); }
        else sock.write('250 OK\r\n');
      }
    });
  });
  await new Promise((resolve, reject) => { smtpSrv.listen(0, '127.0.0.1', resolve); smtpSrv.on('error', reject); });
  servers.push(smtpSrv);
  const smtpPort = smtpSrv.address().port;

  async function waitHits(arr, n, ms = 2000) {
    const t0 = Date.now();
    while (arr.length < n && Date.now() - t0 < ms) await sleep(40);
    return arr.length >= n;
  }

  const prevEnv = { NODE_ENV: process.env.NODE_ENV, RESEND_API_URL: process.env.RESEND_API_URL };
  process.env.NODE_ENV = 'test';
  process.env.RESEND_API_URL = resendBase;
  const { sendMail: sendResend } = require('../lib/resend');
  const qrPng = PNG;
  await sendResend({ apiKey: FAKE_RESEND_KEY, from: 'Tienda <ventas@esimgo.mx>' }, {
    to: 'cliente@ejemplo.com', subject: 'Pedido QR', text: 'Código: ABC',
    html: '<p>QR <img src="cid:qr-esim"/></p>',
    attachments: [{ filename: 'qr-esim.png', content: qrPng, contentId: 'qr-esim', contentType: 'image/png' }],
  });
  const unitHit = resendHits[resendHits.length - 1];
  ok(unitHit && unitHit.method === 'POST' && unitHit.url === '/emails', 'Resend: POST /emails al mock HTTP');
  ok(unitHit && unitHit.auth === 'Bearer ' + FAKE_RESEND_KEY, 'Resend: Authorization Bearer');
  ok(unitHit && unitHit.json && unitHit.json.from === 'Tienda <ventas@esimgo.mx>' && unitHit.json.to[0] === 'cliente@ejemplo.com' && unitHit.json.subject === 'Pedido QR' && unitHit.json.text === 'Código: ABC', 'Resend: from, to, subject y text');
  ok(unitHit && unitHit.json.html && /cid:qr-esim/.test(unitHit.json.html), 'Resend: HTML con imagen inline cid');
  ok(unitHit && unitHit.json.attachments && unitHit.json.attachments[0].filename === 'qr-esim.png' && unitHit.json.attachments[0].content_id === 'qr-esim' && unitHit.json.attachments[0].content === qrPng.toString('base64'), 'Resend: adjunto QR en base64 con content_id');
  let threw = false;
  try { await sendResend({ apiKey: FAKE_RESEND_KEY, from: '' }, { to: 'a@b.c', subject: 'x', text: 'y' }); } catch (e) { threw = /RESEND_FROM o SMTP_FROM/.test(e.message); }
  ok(threw, 'Resend: sin remitente → error claro');
  if (prevEnv.NODE_ENV === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv.NODE_ENV;
  if (prevEnv.RESEND_API_URL === undefined) delete process.env.RESEND_API_URL; else process.env.RESEND_API_URL = prevEnv.RESEND_API_URL;

  const R = await startServer({
    NODE_ENV: 'test', PAYPAL_MOCK: '1', CONEKTA_MOCK: '1', ADMIN_USER: 'dueno', ADMIN_PASSWORD: ADMIN_PW,
    RESEND_API_KEY: FAKE_RESEND_KEY, RESEND_API_URL: resendBase, SMTP_FROM: 'ventas@esimgo.mx',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), PUBLIC_URL: 'https://www.esimgo.mx',
  }, 'R');
  ok(/Correo: Resend HTTPS/.test(R.log()) && /ventas@esimgo.mx/.test(R.log()), 'Arranque: log indica transporte Resend HTTPS');
  ok(!R.log().includes(FAKE_RESEND_KEY), 'Arranque: el log no imprime RESEND_API_KEY');
  const rpub = client(R.base);
  const radm = client(R.base);
  r = await radm.login('dueno', ADMIN_PW);
  ok(r.status === 200, 'Login admin en servidor Resend');
  r = await radm.get('/api/admin/ajustes');
  ok(r.status === 200 && r.json.smtp.configured && r.json.smtp.transport === 'resend' && r.json.smtp.from === 'ventas@esimgo.mx' && !r.text.includes(FAKE_RESEND_KEY), 'Ajustes: correo configurado por Resend, sin filtrar la API key');
  const beforeTest = resendHits.length;
  r = await radm.post('/api/admin/smtp-test', { to: 'prueba@ejemplo.com' });
  ok(r.status === 200 && r.json.ok, 'Prueba de correo por Resend');
  ok(await waitHits(resendHits, beforeTest + 1) && resendHits[resendHits.length - 1].json.to[0] === 'prueba@ejemplo.com' && /prueba de correo/.test(resendHits[resendHits.length - 1].json.subject), 'Prueba de correo llega al mock Resend');
  ok(smtpInbox.length === 0, 'Con RESEND_API_KEY no se usa SMTP aunque SMTP_HOST esté definido');

  r = await radm.post('/api/admin/productos', { name: 'eSIM Resend', carrier: 'Telcel', type: 'esim', price: '99', dataAmount: '1 GB', validityDays: 7, active: true });
  const rid = r.json.producto.id;
  await radm.post('/api/admin/inventario', { product_id: rid, code: 'RESEND-CODE-0001', lpa: 'LPA:1$smdp.ejemplo$RRR', qr: { filename: 'qr.png', data: PNG.toString('base64') } });
  r = await rpub.post('/api/pedidos', { items: [{ id: rid, qty: 1 }], customer: { ...CUSTOMER, email: 'resend-pedido@ejemplo.com' }, payment: 'paypal' });
  ok(r.status === 200, 'Pedido PayPal en servidor Resend');
  const rOrd = r.json;
  await rpub.post('/api/paypal/crear', { number: rOrd.number, token: rOrd.token });
  const beforeDel = resendHits.length;
  r = await rpub.post('/api/paypal/capturar', { number: rOrd.number, token: rOrd.token });
  ok(r.status === 200 && r.json.ok, 'Captura PayPal dispara entrega');
  ok(await waitHits(resendHits, beforeDel + 1), 'Correo de entrega enviado por Resend');
  const delMail = resendHits[resendHits.length - 1].json;
  ok(delMail && delMail.to[0] === 'resend-pedido@ejemplo.com' && /RESEND-CODE-0001/.test(delMail.text) && /estado\.html/.test(delMail.text) && delMail.from === 'ventas@esimgo.mx', 'Entrega: destinatario, código eSIM, enlace del QR y remitente SMTP_FROM', delMail);

  r = await rpub.post('/api/cuenta/registro', { name: 'Reset', email: 'reset-resend@ejemplo.com', phone: '5512345678', password: 'ClaveCliente1' });
  ok(r.status === 200, 'Registro de cliente para restablecer contraseña');
  const beforeReset = resendHits.length;
  r = await rpub.post('/api/cuenta/recuperar', { email: 'reset-resend@ejemplo.com' });
  ok(r.status === 200, 'Solicitud de restablecer contraseña');
  ok(await waitHits(resendHits, beforeReset + 1), 'Correo de restablecer contraseña por Resend');
  const resetMail = resendHits[resendHits.length - 1].json;
  ok(resetMail && resetMail.to[0] === 'reset-resend@ejemplo.com' && /restablecer\.html\?reset=/.test(resetMail.text), 'Reset: destinatario y enlace');

  await radm.post('/api/admin/inventario', { product_id: rid, code: 'RESEND-CODE-0002', lpa: 'LPA:1$smdp.ejemplo$SSS' });
  r = await rpub.post('/api/pedidos', { items: [{ id: rid, qty: 1 }], customer: { ...CUSTOMER, email: 'resend-spei@ejemplo.com' }, payment: 'spei' });
  ok(r.status === 200 && r.json.spei && r.json.spei.clabe, 'Pedido SPEI en servidor Resend', r.json);
  const speiClabe = r.json.spei && r.json.spei.clabe;
  let speiMail = null;
  for (let i = 0; i < 50 && !speiMail; i++) {
    speiMail = [...resendHits].reverse().find((h) => h.json && h.json.to && h.json.to[0] === 'resend-spei@ejemplo.com') || null;
    if (!speiMail) await sleep(40);
  }
  ok(!!speiMail && /CLABE:/.test(speiMail.json.text) && speiMail.json.text.includes(speiClabe), 'SPEI: correo con CLABE por Resend', speiMail && speiMail.json);

  const RF = await startServer({
    NODE_ENV: 'test', ADMIN_USER: 'dueno', ADMIN_PASSWORD: ADMIN_PW,
    RESEND_API_KEY: FAKE_RESEND_KEY, RESEND_API_URL: resendBase,
    RESEND_FROM: 'Pedidos <pedidos@esimgo.mx>', SMTP_FROM: 'ventas@esimgo.mx',
  }, 'RF');
  const rfadm = client(RF.base);
  await rfadm.login('dueno', ADMIN_PW);
  const beforeFrom = resendHits.length;
  r = await rfadm.post('/api/admin/smtp-test', { to: 'from@ejemplo.com' });
  ok(r.status === 200 && await waitHits(resendHits, beforeFrom + 1) && resendHits[resendHits.length - 1].json.from === 'Pedidos <pedidos@esimgo.mx>', 'RESEND_FROM tiene prioridad sobre SMTP_FROM');

  const Smail = await startServer({
    NODE_ENV: 'test', ADMIN_USER: 'dueno', ADMIN_PASSWORD: ADMIN_PW,
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), SMTP_FROM: 'smtp@esimgo.mx',
  }, 'Smail');
  ok(/Correo: SMTP/.test(Smail.log()) && !/Resend/.test(Smail.log()), 'Sin RESEND_API_KEY el arranque indica SMTP');
  const sadm = client(Smail.base);
  await sadm.login('dueno', ADMIN_PW);
  r = await sadm.get('/api/admin/ajustes');
  ok(r.json.smtp.configured && r.json.smtp.transport === 'smtp' && r.json.smtp.host === '127.0.0.1', 'Ajustes: transporte SMTP cuando no hay Resend');
  const beforeSmtp = smtpInbox.length;
  const beforeResendSmtp = resendHits.length;
  r = await sadm.post('/api/admin/smtp-test', { to: 'smtp-dest@ejemplo.com' });
  ok(r.status === 200 && r.json.ok, 'Prueba de correo por SMTP (sin Resend)');
  ok(await waitHits(smtpInbox, beforeSmtp + 1) && /smtp-dest@ejemplo.com/.test(smtpInbox[smtpInbox.length - 1]), 'SMTP mock recibió la prueba');
  ok(resendHits.length === beforeResendSmtp, 'Sin RESEND_API_KEY no se llama a Resend');

  ok(/Correo: no configurado/.test(A.log()), 'Servidor sin correo: log de transporte no configurado');

  section('eSIM con entrega manual');
  r = await adm.login('dueno', 'NuevaClaveSegura123');
  ok(r.status === 200, 'Reingreso al panel para probar entrega manual');
  r = await pub.get('/api/productos/' + esim.id);
  ok(r.json.producto.entregaManual === false && r.json.producto.stock >= 0, 'eSIM normal sigue sin entrega manual');
  r = await adm.post('/api/admin/productos', { name: 'eSIM manual prueba', carrier: 'Telcel', type: 'esim', price: '180', dataAmount: '8 GB', validityDays: 30, stock: 2, active: true, entregaManual: true });
  ok(r.status === 200 && r.json.producto.entregaManual === true && r.json.producto.stock === 2, 'Admin crea eSIM con entrega manual y stock editable', r.json.producto);
  const man = r.json.producto;
  r = await pub.get('/api/productos/' + man.id);
  ok(r.json.producto.stock === 2 && r.json.producto.entregaManual === true, 'La tienda usa el stock manual, no el conteo de códigos');
  r = await pub.get('/producto.html?id=' + man.id);
  ok(r.status === 200 && /te enviaremos tu eSIM manualmente en breve por correo\/WhatsApp/i.test(r.text), 'Ficha pública avisa entrega manual');
  r = await adm.post('/api/admin/inventario', { product_id: man.id, code: 'MANUAL-NO-USAR-0001' });
  ok(r.status === 200 && r.json.added === 1, 'Se pueden guardar códigos, pero no definen el stock manual');
  r = await pub.get('/api/productos/' + man.id);
  ok(r.json.producto.stock === 2, 'Agregar un código no cambia el stock de entrega manual');
  r = await pub.post('/api/pedidos', { items: [{ id: man.id, qty: 1 }], customer: { ...CUSTOMER, email: 'manual-esim@ejemplo.com' }, payment: 'paypal' });
  ok(r.status === 200, 'Pedido de eSIM manual');
  const om = r.json;
  r = await pub.get('/api/productos/' + man.id);
  ok(r.json.producto.stock === 1, 'Al comprar se descuenta el stock manual (2 → 1)');
  await pub.post('/api/paypal/crear', { number: om.number, token: om.token });
  r = await pub.post('/api/paypal/capturar', { number: om.number, token: om.token });
  ok(r.status === 200 && r.json.status === 'pagado', 'Pago de eSIM manual queda en pagado, no entregado automático', r.json);
  r = await pub.get(`/api/pedidos/estado?n=${om.number}&t=${om.token}`);
  ok(r.json.pedido.items[0].entregaManual === true && r.json.pedido.items[0].codes.every((c) => c.manual) && r.json.pedido.items[0].codes.every((c) => !c.code), 'Cliente ve entrega manual y no recibe código', r.json.pedido.items[0]);
  r = await adm.get('/api/admin/inventario?product_id=' + man.id);
  ok(r.json.codigos.every((c) => c.status === 'disponible'), 'No se asigna el código guardado en inventario');
  r = await adm.get('/api/admin/pedidos?q=' + om.number);
  const omid = r.json.pedidos[0].id;
  ok(r.json.pedidos[0].manualDeliveryPending === true, 'Listado de pedidos marca entrega manual pendiente');
  r = await adm.get('/api/admin/pedidos/' + omid);
  ok(r.json.pedido.manualDeliveryPending === true && r.json.pedido.items[0].entregaManual && r.json.pedido.items[0].codes.length === 0, 'Detalle admin: entrega manual pendiente y sin códigos');
  r = await adm.get('/api/admin/dashboard');
  ok(r.json.pendingManualDelivery >= 1, 'Dashboard cuenta eSIM manual por enviar');
  r = await adm.post(`/api/admin/pedidos/${omid}/estado`, { status: 'entregado' });
  ok(r.status === 200 && r.json.pedido.status === 'entregado' && r.json.pedido.manualDeliveryPending === false, 'Admin marca la eSIM manual como entregada');
  r = await pub.post('/api/pedidos', { items: [{ id: man.id, qty: 1 }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 200, 'Segundo pedido manual reserva la última unidad');
  const om2 = r.json;
  r = await pub.get('/api/productos/' + man.id);
  ok(r.json.producto.stock === 0, 'Stock manual llega a 0');
  r = await pub.post('/api/pedidos', { items: [{ id: man.id, qty: 1 }], customer: CUSTOMER, payment: 'manual' });
  ok(r.status === 409, 'Sin stock manual → 409');
  r = await adm.get('/api/admin/pedidos?q=' + om2.number);
  r = await adm.post(`/api/admin/pedidos/${r.json.pedidos[0].id}/cancelar`, {});
  ok(r.status === 200, 'Cancelar pedido de eSIM manual');
  r = await pub.get('/api/productos/' + man.id);
  ok(r.json.producto.stock === 1, 'Cancelar devuelve el stock manual');
  r = await pub.get('/api/productos/' + esim.id);
  const autoStock = r.json.producto.stock;
  ok(autoStock >= 1 && r.json.producto.entregaManual === false, 'eSIM automática conserva stock por códigos');
  r = await pub.post('/api/pedidos', { items: [{ id: esim.id, qty: 1 }], customer: { ...CUSTOMER, email: 'auto-sigue@ejemplo.com' }, payment: 'paypal' });
  ok(r.status === 200, 'eSIM automática se puede seguir comprando');
  const oa = r.json;
  await pub.post('/api/paypal/crear', { number: oa.number, token: oa.token });
  r = await pub.post('/api/paypal/capturar', { number: oa.number, token: oa.token });
  ok(r.status === 200 && r.json.status === 'entregado', 'eSIM automática sigue entregándose sola');
  r = await pub.get(`/api/pedidos/estado?n=${oa.number}&t=${oa.token}`);
  ok(r.json.pedido.items[0].codes.length === 1 && r.json.pedido.items[0].codes[0].code && !r.json.pedido.items[0].entregaManual, 'eSIM automática sigue mostrando el código');
  r = await adm.put('/api/admin/productos/' + man.id, { entregaManual: false });
  ok(r.status === 200 && r.json.producto.entregaManual === false && r.json.producto.stock === 1, 'Al apagar entrega manual el stock vuelve a contar códigos disponibles', r.json.producto);
  r = await adm.put('/api/admin/productos/' + man.id, { entregaManual: true, stock: 4 });
  ok(r.json.producto.entregaManual === true && r.json.producto.stock === 4, 'Se puede reactivar entrega manual y fijar stock');
  r = await adm.post('/api/admin/productos', { name: 'SIM no manual', carrier: 'Telcel', type: 'sim', price: '50', stock: 3, entregaManual: true });
  ok(r.status === 200 && r.json.producto.entregaManual === false && r.json.producto.stock === 3, 'La casilla no aplica a SIM física');

  const migDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tienda-mig-'));
  temps.push(migDir);
  {
    const { DatabaseSync } = require('node:sqlite');
    const mig = new DatabaseSync(path.join(migDir, 'store.db'));
    mig.exec(`CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT NOT NULL, carrier TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('esim','sim','electronicos')), price INTEGER NOT NULL CHECK(price >= 0),
      description TEXT NOT NULL DEFAULT '', data_amount TEXT NOT NULL DEFAULT '', validity_days INTEGER NOT NULL DEFAULT 0,
      image TEXT NOT NULL DEFAULT '', stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0), active INTEGER NOT NULL DEFAULT 1,
      featured INTEGER NOT NULL DEFAULT 0, pedir_lada INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT);
      CREATE TABLE order_items(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, product_id INTEGER NOT NULL, name TEXT NOT NULL, carrier TEXT, type TEXT NOT NULL,
      qty INTEGER NOT NULL CHECK(qty > 0), unit_price INTEGER NOT NULL, lada TEXT);`);
    mig.prepare('INSERT INTO products(name, carrier, type, price, description, data_amount, validity_days, stock, featured, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run('eSIM previa', 'Telcel', 'esim', 10000, '', '5 GB', 30, 0, 0, new Date().toISOString(), new Date().toISOString());
    mig.close();
  }
  const MIG = await startServer({ NODE_ENV: 'test', DATA_DIR: migDir, ADMIN_USER: 'dueno', ADMIN_PASSWORD: ADMIN_PW, SEED_EJEMPLOS: '0' }, 'MIG');
  const migPub = client(MIG.base);
  r = await migPub.get('/api/productos');
  ok(r.status === 200 && r.json.productos.length === 1 && r.json.productos[0].entregaManual === false && r.json.productos[0].name === 'eSIM previa', 'Migración: base anterior arranca con entrega manual apagada', r.json);
  const migId = r.json.productos[0].id;
  const migAdm = client(MIG.base);
  await migAdm.login('dueno', ADMIN_PW);
  r = await migAdm.put('/api/admin/productos/' + migId, { entregaManual: true, stock: 7 });
  ok(r.status === 200 && r.json.producto.entregaManual === true && r.json.producto.stock === 7, 'Migración: se puede activar entrega manual y guardar stock');

  const mailInbox = [];
  const mailSrv = net.createServer((sock) => {
    sock.setEncoding('utf8');
    let buf = '', dataMode = false, data = '';
    sock.write('220 mock.smtp ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk;
      if (dataMode) {
        data += buf; buf = '';
        const end = data.indexOf('\r\n.\r\n');
        if (end >= 0) { mailInbox.push(data.slice(0, end)); dataMode = false; data = ''; sock.write('250 OK\r\n'); }
        return;
      }
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const u = line.toUpperCase();
        if (u.startsWith('EHLO') || u.startsWith('HELO')) sock.write('250 mock.smtp\r\n');
        else if (u === 'DATA') { dataMode = true; sock.write('354 End data\r\n'); }
        else if (u === 'QUIT') { sock.write('221 Bye\r\n'); sock.end(); }
        else sock.write('250 OK\r\n');
      }
    });
  });
  await new Promise((resolve, reject) => { mailSrv.listen(0, '127.0.0.1', resolve); mailSrv.on('error', reject); });
  servers.push(mailSrv);
  const MAIL = await startServer({ NODE_ENV: 'test', PAYPAL_MOCK: '1', ADMIN_USER: 'dueno', ADMIN_PASSWORD: ADMIN_PW, SMTP_HOST: '127.0.0.1', SMTP_PORT: String(mailSrv.address().port), SMTP_FROM: 'tienda@esimgo.mx' }, 'MAIL');
  const mailAdm = client(MAIL.base), mailPub = client(MAIL.base);
  await mailAdm.login('dueno', ADMIN_PW);
  r = await mailAdm.post('/api/admin/productos', { name: 'eSIM correo manual', carrier: 'Bait', type: 'esim', price: '99', stock: 1, active: true, entregaManual: true });
  const mailProd = r.json.producto;
  r = await mailPub.post('/api/pedidos', { items: [{ id: mailProd.id, qty: 1 }], customer: { ...CUSTOMER, email: 'correo-manual@ejemplo.com' }, payment: 'paypal' });
  const mailOrder = r.json;
  await mailPub.post('/api/paypal/crear', { number: mailOrder.number, token: mailOrder.token });
  r = await mailPub.post('/api/paypal/capturar', { number: mailOrder.number, token: mailOrder.token });
  ok(r.status === 200, 'Pago de eSIM manual con correo configurado');
  let mailBody = '';
  for (let i = 0; i < 40 && !mailBody; i++) {
    mailBody = mailInbox.find((t) => /correo-manual@ejemplo.com/.test(t)) || '';
    if (!mailBody) await sleep(50);
  }
  const mailText = (() => { const b64 = String(mailBody).split(/\r?\n\r?\n/).slice(1).join('').replace(/\s+/g, ''); try { return Buffer.from(b64, 'base64').toString('utf8'); } catch { return mailBody; } })();
  ok(/Te enviaremos tu eSIM manualmente en breve por correo\/WhatsApp/.test(mailText) && !/Código de activación:/.test(mailText), 'Correo de confirmación avisa entrega manual y no incluye código', mailText.slice(0, 300));

  section('Navegador (Chromium)');
  await browserTests(A);

}

// ---------------------------------------------------------------- Navegador real vía Chrome DevTools Protocol
async function browserTests(A) {
  const bin = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'].find((b) => { try { execFileSync('which', [b], { stdio: 'ignore' }); return true; } catch { return false; } });
  if (!bin) return skip('Pruebas en navegador real', 'Chromium no está instalado; se validaron sintaxis JS y referencias');
  if (typeof WebSocket !== 'function') return skip('Pruebas en navegador real', 'WebSocket global no disponible');
  const port = await freePort();
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'tienda-chrome-')); temps.push(prof);
  const ch = spawn(bin, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--disable-extensions', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
  servers.push(ch);
  let wsUrl;
  for (let i = 0; i < 50 && !wsUrl; i++) { await sleep(200); try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const pg = l.find((t) => t.type === 'page'); if (pg) wsUrl = pg.webSocketDebuggerUrl; } catch { /* */ } }
  if (!wsUrl) return skip('Pruebas en navegador real', 'Chromium no abrió el puerto de depuración');
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0; const pending = new Map(); const errors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception ? msg.params.exceptionDetails.exception.description : msg.params.exceptionDetails.text);
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error' && !/paypal\.com|favicon|\/api\/admin\/me|googletagmanager|google-analytics|doubleclick|googleadservices|google\.com|tiktok\.com/.test(msg.params.entry.url || '')) errors.push(msg.params.entry.text + ' ' + (msg.params.entry.url || ''));
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value || a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
  const waitFor = async (expr, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await evalJs(expr)) return true; } catch { /* */ } await sleep(100); } return false; };
  const nav = async (u) => { await send('Page.navigate', { url: A.base + u }); await sleep(150); await waitFor('document.readyState === "complete"'); };
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  try {
    for (const p of ['index.html', 'productos.html', 'carrito.html', 'contacto.html', 'estado.html', 'esim-telcel', 'esim-bait']) {
      errors.length = 0; await nav('/' + p); await sleep(400);
      ok(errors.length === 0, `Navegador: ${p} sin errores de JS/CSP`, errors);
    }
    // Páginas SEO por compañía: se renderizan en el servidor (sin JS) y respetan el modo app si existe
    for (const slug of ['esim-telcel', 'esim-bait']) {
      await nav('/' + slug);
      ok(await waitFor('document.querySelectorAll("article.card").length > 0 && !!document.querySelector("h1") && document.querySelectorAll("details").length >= 5'), `Navegador: /${slug} muestra productos y preguntas`);
      ok(await evalJs('[...document.querySelectorAll("article.card .price")].every(e => e.offsetParent !== null && /\\$/.test(e.textContent))'), `Navegador: /${slug} muestra precios en la web normal`);
    }
    if (fs.existsSync(path.join(__dirname, '..', 'public', 'js', 'appmode.js'))) {
      for (const slug of ['esim-telcel', 'esim-bait']) {
        await nav('/' + slug + '?app=android');
        ok(await waitFor('document.documentElement.classList.contains("app-mode") && document.querySelectorAll("article.card").length > 0'), `Modo app: /${slug} conserva el catálogo`);
        ok(await evalJs('[...document.querySelectorAll("article.card .price")].every(e => e.offsetParent !== null && /\\$/.test(e.textContent))'), `Modo app: /${slug} muestra precios en las tarjetas`);
        ok(await evalJs('!!document.querySelector("[data-web-only]") && !!document.querySelector(".menu a[href$=\\"carrito.html\\"], .menu a[href*=\\"carrito.html\\"]") && /cómo comprar/i.test(document.body.innerText)'), `Modo app: /${slug} muestra carrito y texto de compra`);
      }
      await nav('/?app=web');
    }
    // ---- Descarga de la app: página /app, banner y modo app
    {
      const vis = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>e.offsetParent!==null).length`;
      errors.length = 0;
      await nav('/app');
      ok(await waitFor('!!document.querySelector("a.app-dl") && document.querySelector("a.app-dl").offsetParent !== null'), 'Navegador: /app muestra el botón de descarga');
      ok(await evalJs('document.querySelectorAll(".app-shots img").length === 3 && [...document.querySelectorAll(".app-shots img, .app-icon")].every(i=>i.complete && i.naturalWidth>0)'), 'Navegador: /app carga icono y capturas');
      await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36' });
      await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 900, deviceScaleFactor: 2, mobile: true });
      await nav('/');
      await evalJs('localStorage.removeItem("esimgo_app_banner"); true');
      await nav('/');
      ok(await waitFor(`!document.querySelector("[data-app-banner]").hidden && ${vis('[data-app-banner]')} === 1`), 'Móvil Android: el banner de la app aparece en el inicio');
      await evalJs('document.querySelector(".app-banner-x").click(); true');
      ok(await evalJs('document.querySelector("[data-app-banner]").hidden === true'), 'Móvil Android: cerrar el banner lo oculta');
      await nav('/');
      ok(await evalJs('document.querySelector("[data-app-banner]").hidden === true'), 'Móvil Android: el banner cerrado no vuelve a aparecer');
      await evalJs('localStorage.removeItem("esimgo_app_banner"); true');
      await nav('/?app=android');
      ok(await waitFor('document.documentElement.classList.contains("app-mode")'), 'Modo app: activo');
      ok(await evalJs(`${vis('[data-app-banner]')} === 0 && ${vis('[data-app-link]')} === 0 && document.querySelectorAll('[data-app-link]').length === 0`), 'Modo app: sin banner ni enlaces "Descarga la app" en el inicio');
      await nav('/app');
      ok(await evalJs(`document.documentElement.classList.contains("app-mode") && ${vis('.app-cta, a.app-dl, .play-badge')} === 0 && ${vis('[data-app-link]')} === 0`), 'Modo app: /app no muestra la descarga ni los enlaces');
      await nav('/productos.html');
      ok(await evalJs('document.documentElement.classList.contains("app-mode")'), 'Modo app: se mantiene al navegar');
      await nav('/?app=web');
      await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' });
      await send('Emulation.clearDeviceMetricsOverride');
      await nav('/');
      ok(await evalJs(`document.querySelector("[data-app-banner]").hidden === true && ${vis('[data-app-link]')} >= 1`), 'Escritorio: sin banner, con enlace "Descarga la app" visible');
      ok(errors.length === 0, 'Descarga de la app: sin errores de JS/CSP', errors);
    }
    await nav('/index.html');
    ok(await waitFor('document.querySelectorAll("#featured .card").length > 0'), 'Navegador: inicio muestra destacados');
    await nav('/productos.html?type=sim');
    ok(await waitFor('document.querySelectorAll("#list .card").length > 0 && [...document.querySelectorAll("#list .tag.sim")].length === document.querySelectorAll("#list .card").length'), 'Navegador: filtro de productos desde la URL');
    ok(await evalJs('[...document.querySelectorAll("#list .card")].every(c=>!!c.querySelector("[data-share-product]") && c.querySelector("[data-share-product]").textContent==="Compartir")'), 'Navegador: cada tarjeta del catálogo tiene Compartir');
    await evalJs(`(()=>{window.__shareCalls=[];Object.defineProperty(navigator,"share",{configurable:true,writable:true,value:async(data)=>{window.__shareCalls.push(data)}});Object.defineProperty(navigator,"canShare",{configurable:true,writable:true,value:()=>true});const card=document.querySelector("#list .card");window.__cardShareId=card.querySelector("[data-share-product]").getAttribute("data-share-product");card.querySelector("[data-share-product]").click();return true})()`);
    ok(await waitFor('window.__shareCalls && window.__shareCalls.length===1 && location.pathname.endsWith("productos.html")'), 'Navegador: Compartir en la tarjeta no abre la ficha');
    ok(await evalJs('window.__shareCalls[0] && window.__shareCalls[0].url === "https://www.esimgo.mx/producto.html?id="+window.__cardShareId'), 'Navegador: la tarjeta comparte el enlace de ese producto');
    const pid = await evalJs('fetch("/api/productos?carrier=AT%26T").then(r=>r.json()).then(j=>j.productos[0].id)');
    await nav('/producto.html?id=' + pid);
    ok(await waitFor('[...document.querySelectorAll("#detail button")].some(b => b.textContent === "Agregar al carrito")'), 'Navegador: detalle de producto');
    ok(await waitFor('!!document.querySelector("#detail [data-share-product]") && document.querySelector("#detail [data-share-product]").textContent === "Compartir"'), 'Navegador: ficha muestra el botón Compartir');
    ok(await evalJs(`(()=>{const b=document.querySelector("#detail [data-share-product]");return !!(b && b.getAttribute("aria-label") && /^Compartir enlace de /.test(b.getAttribute("aria-label")) && b.getAttribute("data-share-product")===String(${pid}) && App.productShareUrl(${pid})==="https://www.esimgo.mx/producto.html?id="+${pid});})()`), 'Navegador: Compartir usa la URL pública canónica del producto');
    await evalJs(`(()=>{window.__shareCalls=[];Object.defineProperty(navigator,"share",{configurable:true,writable:true,value:async(data)=>{window.__shareCalls.push(data)}});Object.defineProperty(navigator,"canShare",{configurable:true,writable:true,value:()=>true});document.querySelector("#detail [data-share-product]").click();return true})()`);
    ok(await waitFor('window.__shareCalls && window.__shareCalls.length===1'), 'Navegador: Compartir abre el diálogo nativo cuando existe navigator.share');
    ok(await evalJs(`window.__shareCalls[0] && window.__shareCalls[0].url === "https://www.esimgo.mx/producto.html?id="+${pid} && !/app=android/.test(window.__shareCalls[0].url)`), 'Navegador: el enlace compartido es el de ese producto');
    await evalJs(`(()=>{window.__copied="";Object.defineProperty(navigator,"share",{configurable:true,writable:true,value:undefined});Object.defineProperty(navigator,"clipboard",{configurable:true,writable:true,value:{writeText:async(t)=>{window.__copied=t}}});document.querySelector("#detail [data-share-product]").click();return true})()`);
    ok(await waitFor('window.__copied === "https://www.esimgo.mx/producto.html?id="+'+pid+' && document.getElementById("toast") && document.getElementById("toast").textContent === "Enlace copiado"'), 'Navegador: sin share nativo copia el enlace y avisa');
    await evalJs(`(()=>{Object.defineProperty(navigator,"share",{configurable:true,writable:true,value:undefined});Object.defineProperty(navigator,"clipboard",{configurable:true,writable:true,value:{writeText:async()=>{throw new Error("no")}}});document.execCommand=()=>false;document.querySelector("#detail [data-share-product]").click();return true})()`);
    ok(await waitFor('!!document.querySelector("#detail .share-fallback:not(.hidden) input.share-url") && document.querySelector("#detail .share-url").value === "https://www.esimgo.mx/producto.html?id="+'+pid), 'Navegador: si copiar falla, muestra el enlace');
    ok(await evalJs('(window.__ttqEvents||[]).some(e=>e&&e.event==="ViewContent")'), 'Navegador: ViewContent de TikTok en la ficha');
    await evalJs('localStorage.clear(); [...document.querySelectorAll("#detail button")].find(b=>b.textContent==="Agregar al carrito").click(); true');
    ok(await evalJs('JSON.parse(localStorage.getItem("carrito_v1"))[0].qty === 1'), 'Navegador: agregar al carrito (localStorage)');
    ok(await evalJs('(window.__ttqEvents||[]).some(e=>e&&e.event==="AddToCart"&&e.params&&e.params.currency==="MXN")'), 'Navegador: AddToCart de TikTok');
    await nav('/carrito.html');
    ok(await waitFor('document.querySelectorAll("#items .cart-item").length === 1 && document.querySelector("[data-cart-count]").textContent === "1"'), 'Navegador: carrito muestra el producto y el contador');
    await nav('/checkout.html');
    ok(await waitFor('!!document.querySelector("input[name=payment][value=paypal]")'), 'Navegador: checkout ofrece PayPal');
    ok(await evalJs('(window.__ttqEvents||[]).some(e=>e&&e.event==="InitiateCheckout")'), 'Navegador: InitiateCheckout de TikTok');
    await evalJs(`(()=>{const f=document.getElementById("checkout-form").elements;f.name.value="Navegador Prueba";f.email.value="nav@ejemplo.com";f.phone.value="5511112222";f.payment.value="paypal";document.getElementById("place").click();return true})()`);
    ok(await waitFor('!!document.getElementById("mock-pay")'), 'Navegador: pedido creado y paso de pago visible');
    ok(await evalJs('(window.__ttqEvents||[]).some(e=>e&&e.event==="AddPaymentInfo")'), 'Navegador: AddPaymentInfo de TikTok al confirmar el pedido');
    await evalJs('document.getElementById("mock-pay").click(); true');
    ok(await waitFor('location.pathname.endsWith("gracias.html") && document.querySelectorAll(".code-box").length >= 1', 8000), 'Navegador: tras pagar, la página de gracias muestra el código eSIM');
    ok(await evalJs('document.body.textContent.includes("Entregado")'), 'Navegador: estado "Entregado"');
    const purchase = await evalJs(`(()=>{const ev=(window.dataLayer||[]).filter(e=>e&&e.event==='purchase');const p=ev[0]||{};return {count:ev.length,id:p.transaction_id,currency:p.currency,value:p.value,once:!!(p.transaction_id&&localStorage.getItem('gtm_purchase_'+p.transaction_id))};})()`);
    ok(purchase && purchase.count === 1 && purchase.id && purchase.currency === 'MXN' && typeof purchase.value === 'number' && purchase.value > 0 && purchase.once, 'Navegador: dataLayer purchase una vez (pesos, MXN)', purchase);
    const ttPay = await evalJs(`(()=>{const ev=(window.__ttqEvents||[]).filter(e=>e&&e.event==='CompletePayment');const p=ev[0]||{};return {count:ev.length,event_id:p.event_id,currency:p.params&&p.params.currency,value:p.params&&p.params.value,type:p.params&&p.params.content_type,once:!!(p.event_id&&localStorage.getItem('ttq_complete_'+p.event_id))};})()`);
    ok(ttPay && ttPay.count === 1 && ttPay.event_id && ttPay.event_id === purchase.id && ttPay.currency === 'MXN' && typeof ttPay.value === 'number' && ttPay.value > 0 && ttPay.type === 'product' && ttPay.once, 'Navegador: CompletePayment de TikTok una vez (event_id del pedido)', ttPay);
    const thanksPath = await evalJs('location.pathname + location.search');
    await nav(thanksPath);
    ok(await waitFor('document.querySelectorAll(".code-box").length >= 1', 8000), 'Navegador: gracias recarga el pedido');
    ok(await evalJs('(window.dataLayer||[]).filter(e=>e&&e.event==="purchase").length===0'), 'Navegador: purchase no se duplica al recargar gracias');
    ok(await evalJs('(window.__ttqEvents||[]).filter(e=>e&&e.event==="CompletePayment").length===0'), 'Navegador: CompletePayment no se duplica al recargar gracias');
    // Pago manual con SIM física
    const sid2 = await evalJs('fetch("/api/productos?type=sim").then(r=>r.json()).then(j=>j.productos[0].id)');
    await evalJs(`localStorage.setItem("carrito_v1", JSON.stringify([{id:${sid2},qty:1}])); true`);
    await nav('/checkout.html');
    await waitFor('!document.getElementById("address-box").classList.contains("hidden") && document.querySelectorAll("#a-state option").length > 30');
    await evalJs(`(()=>{const f=document.getElementById("checkout-form").elements;f.street.value="Calle 1 #2";f.colonia.value="Centro";f.cp.value="44100";f.city.value="Guadalajara";f.state.value="Jalisco";f.payment.value="manual";document.getElementById("place").click();return true})()`);
    ok(await waitFor('location.pathname.endsWith("gracias.html") && document.body.textContent.includes("Instrucciones de pago")', 8000), 'Navegador: pago manual con dirección muestra instrucciones');
    ok(await evalJs('(window.__ttqEvents||[]).filter(e=>e&&e.event==="CompletePayment").length===0'), 'Navegador: CompletePayment no se dispara en un pedido pendiente de pago');
    // Contacto
    await nav('/contacto.html');
    await evalJs(`(()=>{const f=document.getElementById("contact-form").elements;f.name.value="Nav";f.email.value="nav@ejemplo.com";f.message.value="Mensaje desde el navegador";document.querySelector("#contact-form button").click();return true})()`);
    ok(await waitFor('document.getElementById("contact-msg").textContent.includes("Gracias")'), 'Navegador: formulario de contacto');
    // ---- Modo app (Android/TWA): precios, carrito y checkout como en la web; la web normal no cambia
    errors.length = 0;
    await nav('/?app=android');
    ok(await waitFor('document.documentElement.classList.contains("app-mode") && window.APP_MODE === true'), 'Modo app: ?app=android activa el modo');
    ok(await evalJs('location.search === ""'), 'Modo app: el parámetro app se quita de la URL');
    ok(await waitFor('document.querySelectorAll("#featured .card").length > 0'), 'Modo app: el catálogo sigue visible');
    ok(await waitFor('[...document.querySelectorAll("#featured .card .price")].some(e=>e.offsetParent!==null && /\\$/.test(e.textContent)) && [...document.querySelectorAll("#featured .card")].some(c=>[...c.querySelectorAll("button")].some(b=>b.textContent==="Agregar") || [...c.querySelectorAll("a")].some(a=>a.textContent==="Elegir LADA"))'), 'Modo app: tarjetas con precio y botón de compra');
    for (const pg of ['/', '/productos.html', '/contacto.html', '/cuenta.html', '/terminos.html', '/devoluciones.html', '/estado.html', '/guias']) {
      await nav(pg); await sleep(500);
      ok(await evalJs('document.documentElement.classList.contains("app-mode") && !!document.querySelector("a[href$=\\"carrito.html\\"], a[href*=\\"carrito.html\\"]") && !!document.querySelector(".cart-mobile") && !!document.querySelector(".pay-trust")'), 'Modo app: ' + pg + ' conserva el modo y muestra carrito y logos de pago');
    }
    await nav('/productos.html?sort=precio_asc');
    ok(await waitFor('document.querySelectorAll("#list .card").length > 0 && !!document.querySelector("#f-sort option[value^=precio]") && document.getElementById("f-sort").value === "precio_asc"'), 'Modo app: orden por precio disponible');
    ok(await evalJs('[...document.querySelectorAll("#list .card .price")].every(e=>e.offsetParent!==null) && [...document.querySelectorAll("#list .card")].some(c=>[...c.querySelectorAll("button")].some(b=>b.textContent==="Agregar") || [...c.querySelectorAll("a")].some(a=>a.textContent==="Elegir LADA"))'), 'Modo app: catálogo con precios y Agregar o Elegir LADA');
    await nav('/producto.html?id=' + pid);
    ok(await waitFor('document.querySelector("#detail h1") && document.querySelector("#detail .price")'), 'Modo app: ficha del producto con precio');
    ok(await evalJs('[...document.querySelectorAll("#detail button")].some(b => b.textContent === "Agregar al carrito") && /IVA/.test(document.getElementById("detail").innerText)'), 'Modo app: ficha con precio y Agregar al carrito');
    ok(await evalJs('!!document.querySelector("#detail [data-share-product]") && document.querySelector("#detail [data-share-product]").offsetParent !== null && document.querySelector("#detail [data-share-product]").textContent === "Compartir"'), 'Modo app: ficha muestra Compartir');
    await evalJs(`(()=>{window.__shareCalls=[];Object.defineProperty(navigator,"share",{configurable:true,writable:true,value:async(data)=>{window.__shareCalls.push(data)}});Object.defineProperty(navigator,"canShare",{configurable:true,writable:true,value:()=>true});document.querySelector("#detail [data-share-product]").click();return true})()`);
    ok(await waitFor('window.__shareCalls && window.__shareCalls[0] && window.__shareCalls[0].url === "https://www.esimgo.mx/producto.html?id="+'+pid+' && !/app=/.test(window.__shareCalls[0].url)'), 'Modo app: Compartir usa el enlace público del producto, sin app=android');
    await evalJs('localStorage.clear(); [...document.querySelectorAll("#detail button")].find(b=>b.textContent==="Agregar al carrito").click(); true');
    ok(await evalJs('JSON.parse(localStorage.getItem("carrito_v1"))[0].qty === 1'), 'Modo app: agregar al carrito (localStorage)');
    await nav('/carrito.html');
    ok(await waitFor('document.querySelectorAll("#items .cart-item").length === 1 && document.querySelector("[data-cart-count]").textContent === "1"'), 'Modo app: carrito muestra el producto y el contador');
    await nav('/checkout.html');
    ok(await waitFor('!!document.querySelector("input[name=payment][value=paypal]") && !!document.getElementById("checkout-form")'), 'Modo app: checkout ofrece PayPal');
    ok(errors.length === 0, 'Modo app: sin errores de JS/CSP', errors);
    await evalJs(`(()=>{const f=document.getElementById("checkout-form").elements;f.name.value="App Prueba";f.email.value="app@ejemplo.com";f.phone.value="5511112222";f.payment.value="paypal";document.getElementById("place").click();return true})()`);
    ok(await waitFor('!!document.getElementById("mock-pay")'), 'Modo app: pedido creado y paso de pago visible');
    await evalJs('document.getElementById("mock-pay").click(); true');
    ok(await waitFor('location.pathname.endsWith("gracias.html") && document.querySelectorAll(".code-box").length >= 1', 8000), 'Modo app: tras pagar, gracias muestra el código eSIM');
    {
      const login = await fetch(A.base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'dueno', password: 'NuevaClaveSegura123' }) });
      const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
      const csrf = (await login.json()).csrf;
      const list = await (await fetch(A.base + '/api/admin/productos', { headers: { Cookie: cookie } })).json();
      const telcel = (list.productos || []).find((p) => p.carrier === 'Telcel' && p.type === 'esim' && p.active && p.stock > 0);
      if (telcel) await fetch(A.base + '/api/admin/productos/' + telcel.id, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'x-csrf-token': csrf }, body: JSON.stringify({ pedirLada: true }) });
      const ladaId = telcel && telcel.id;
      ok(!!ladaId, 'Modo app: hay un producto Telcel para exigir LADA', telcel);
      await nav('/producto.html?id=' + ladaId);
      ok(await waitFor('!!document.getElementById("lada") && [...document.querySelectorAll("#detail button")].some(b => b.textContent === "Agregar al carrito")'), 'Modo app: ficha Telcel pide LADA');
      await evalJs('localStorage.clear(); [...document.querySelectorAll("#detail button")].find(b=>b.textContent==="Agregar al carrito").click(); true');
      ok(await evalJs('!localStorage.getItem("carrito_v1") || JSON.parse(localStorage.getItem("carrito_v1")||"[]").length===0'), 'Modo app: sin LADA no se agrega el producto Telcel');
      await evalJs('document.getElementById("lada").value="55"; [...document.querySelectorAll("#detail button")].find(b=>b.textContent==="Agregar al carrito").click(); true');
      ok(await evalJs('JSON.parse(localStorage.getItem("carrito_v1")||"[]").some(i=>i.lada==="55")'), 'Modo app: con LADA 55 se agrega el producto Telcel');
    }
    // La web normal (sin modo app) no cambia
    await nav('/?app=web');
    await nav('/productos.html');
    ok(await waitFor('document.querySelectorAll("#list .card .price").length > 0 && document.querySelector("#list .card .price").offsetParent !== null && !document.documentElement.classList.contains("app-mode")'), 'Web normal: precios visibles tras ?app=web');
    ok(await evalJs('!!document.querySelector(".menu a[href=\\"carrito.html\\"]") && !!document.querySelector(".cart-mobile") && !!document.querySelector(".pay-trust")'), 'Web normal: carrito, carrito móvil y logos de pago siguen visibles');
    // Se detecta por el referrer de la app (android-app://) y se conserva al navegar
    // (Chrome real manda ese referrer en el primer arranque de una TWA; aquí se simula en document.referrer)
    const injected = await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'referrer',{configurable:true,get(){return 'android-app://com.esimgo.app'}})` });
    await nav('/productos.html');
    ok(await waitFor('document.documentElement.classList.contains("app-mode") && [...document.querySelectorAll("#list .card .price")].some(e=>e.offsetParent!==null)'), 'Modo app: se detecta por el referrer android-app://com.esimgo.app y muestra precios');
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injected.result.identifier });
    await nav('/index.html?app=web');
    ok(await evalJs('!document.documentElement.classList.contains("app-mode") && sessionStorage.getItem("esimgo_app_mode") === null'), 'Modo app: ?app=web lo desactiva');
    // Admin
    errors.length = 0;
    await nav('/admin/');
    ok(await waitFor('!!document.getElementById("login-user")'), 'Navegador: login del panel');
    await evalJs(`(()=>{document.getElementById("login-user").value="dueno";document.getElementById("login-pass").value="NuevaClaveSegura123";document.querySelector("form button[type=submit]").click();return true})()`);
    ok(await waitFor('!!document.querySelector("canvas.chart")'), 'Navegador: dashboard con gráfica');
    for (const tab of ['productos', 'inventario', 'pedidos', 'clientes', 'mensajes', 'seo', 'ajustes']) {
      await evalJs(`document.querySelector('[data-tab="${tab}"]').click(); true`);
      ok(await waitFor(`!document.querySelector("#main .spinner") && document.querySelector("#main h1") && !document.querySelector("#main > .notice.err")`), 'Navegador: pestaña ' + tab);
    }
    await evalJs(`document.querySelector('[data-tab="pedidos"]').click(); true`);
    await waitFor('document.querySelectorAll("#main tbody tr").length > 0');
    await evalJs('document.querySelector("#main tbody button").click(); true');
    ok(await waitFor('!!document.querySelector("dialog[open]")'), 'Navegador: detalle de pedido en diálogo');
    ok(errors.length === 0, 'Navegador: panel sin errores de JS/CSP', errors);
  } finally { try { ws.close(); } catch { /* */ } }
}

main().catch((e) => { failed++; failures.push('Excepción: ' + e.message); console.error(e); }).finally(async () => {
  for (const s of servers) try { s.kill('SIGTERM'); } catch { /* */ }
  await sleep(300);
  if (process.env.KEEP_TMP !== '1') for (const d of temps) fs.rmSync(d, { recursive: true, force: true });
  console.log(`\nResultado: ${passed} aprobadas, ${failed} fallidas, ${skipped} omitidas`);
  if (failures.length) console.log('Fallidas:\n - ' + failures.join('\n - '));
  process.exit(failed ? 1 : 0);
});
