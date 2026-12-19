'use strict';
// Utilidades compartidas. Nunca usamos innerHTML con datos: todo se construye con h() + textContent.
(function () {
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const fmt = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
  const money = (cents) => fmt.format((Number(cents) || 0) / 100) + ' MXN';
  const clear = (el) => { while (el && el.firstChild) el.removeChild(el.firstChild); return el; };
  const $ = (s, r = document) => r.querySelector(s);

  async function api(url, opts = {}) {
    const init = { method: opts.method || 'GET', headers: { Accept: 'application/json' }, credentials: 'same-origin' };
    if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    let res;
    try { res = await fetch(url, init); } catch { throw new Error('No hay conexión con el servidor. Revisa tu internet.'); }
    let data = {};
    try { data = await res.json(); } catch { /* */ }
    if (!res.ok) { const e = new Error(data.error || `Error ${res.status}`); e.status = res.status; e.data = data; throw e; }
    return data;
  }

  const KEY = 'carrito_v1';
  const validLada = (v) => /^\d{2,3}$/.test(String(v || ''));
  const itemLadaName = (name, lada) => (lada ? `${name} (LADA ${lada})` : name);
  const sameLine = (i, id, lada) => i.id === id && (i.lada || '') === (lada || '');
  const Cart = {
    get() {
      try {
        const c = JSON.parse(localStorage.getItem(KEY) || '[]');
        if (!Array.isArray(c)) return [];
        return c.filter((i) => i && Number.isInteger(i.id) && i.qty > 0 && (i.lada == null || i.lada === '' || validLada(i.lada)))
          .map((i) => (validLada(i.lada) ? { id: i.id, qty: i.qty, lada: String(i.lada) } : { id: i.id, qty: i.qty }));
      } catch { return []; }
    },
    save(items) { localStorage.setItem(KEY, JSON.stringify(items)); Cart.badge(); },
    add(id, qty = 1, opts = {}) {
      const lada = validLada(opts.lada) ? String(opts.lada) : '';
      const c = Cart.get();
      const it = c.find((i) => sameLine(i, id, lada));
      if (it) it.qty = Math.min(10, it.qty + qty);
      else c.push(lada ? { id, qty: Math.min(10, qty), lada } : { id, qty: Math.min(10, qty) });
      Cart.save(c);
      if (opts.product) trackTikTok('AddToCart', tiktokProductParams(opts.product, qty, lada));
    },
    set(id, qty, opts = {}) {
      const lada = validLada(opts.lada) ? String(opts.lada) : '';
      let c = Cart.get();
      if (qty <= 0) c = c.filter((i) => !sameLine(i, id, lada));
      else { const it = c.find((i) => sameLine(i, id, lada)); if (it) it.qty = Math.min(10, qty); }
      Cart.save(c);
    },
    clear() { Cart.save([]); },
    count() { return Cart.get().reduce((s, i) => s + i.qty, 0); },
    badge() { document.querySelectorAll('[data-cart-count]').forEach((b) => { b.textContent = String(Cart.count()); }); },
  };

  let cfgPromise = null;
  const config = () => (cfgPromise ||= api('/api/config').catch(() => ({ storeName: 'eSIMGO.MX', whatsapp: '', paypal: { enabled: false }, estados: [] })));

  const CARRIER_COLORS = { Telcel: '#0033a0', 'AT&T': '#00a8e0', Bait: '#d39e00', Movistar: '#5bc500', Unefon: '#c9a600', Virgin: '#cc0000', Otro: '#6b7280' };
  const carrierColor = (c) => CARRIER_COLORS[c] || '#475569';

  function thumb(p, opts = {}) {
    const t = h('div', { class: 'thumb', style: { '--c': carrierColor(p.carrier) } }, h('span', { text: p.carrier + (p.dataAmount ? ' · ' + p.dataAmount : '') }));
    if (p.image) {
      const attrs = { src: p.image, alt: p.name, loading: opts.loading || 'lazy', decoding: 'async' };
      if (p.imageWidth) attrs.width = p.imageWidth;
      if (p.imageHeight) attrs.height = p.imageHeight;
      t.append(h('img', attrs));
    }
    return t;
  }
  function productCard(p) {
    const out = p.stock < 1;
    return h('article', { class: 'card' },
      h('a', { href: 'producto.html?id=' + p.id, 'aria-label': p.name, style: { textDecoration: 'none' } }, thumb(p)),
      h('div', { class: 'body' },
        h('div', { class: 'meta' },
          h('span', { class: 'tag ' + p.type, text: typeLabel(p.type) }),
          p.validityDays ? h('span', { class: 'tag', text: p.validityDays + ' días' }) : null,
          /\[EJEMPLO\]/.test(p.name) ? h('span', { class: 'tag example', text: 'Ejemplo' }) : null,
          out ? h('span', { class: 'tag out', text: 'Agotado' }) : null),
        h('h3', {}, h('a', { href: 'producto.html?id=' + p.id, style: { color: 'inherit', textDecoration: 'none' }, text: p.name })),
        h('div', { class: 'price', text: money(p.price) }),
        h('div', { class: 'actions' },
          p.pedirLada && !out
            ? h('a', { class: 'btn sm', href: 'producto.html?id=' + p.id, text: 'Elegir LADA' })
            : h('button', { class: 'btn sm', type: 'button', disabled: out, onclick: () => { Cart.add(p.id, 1, { product: p }); toast('Agregado al carrito'); }, text: out ? 'Agotado' : 'Agregar' }),
          h('a', { class: 'btn sm secondary', href: 'producto.html?id=' + p.id, text: 'Ver detalle' }),
          shareButton(p, { compact: true }))));
  }

  const PUBLIC_ORIGIN = 'https://www.esimgo.mx';
  function productShareUrl(id) {
    const n = Number(id);
    if (!Number.isInteger(n) || n < 1) return PUBLIC_ORIGIN + '/productos.html';
    try {
      const canon = document.querySelector('link[rel="canonical"]');
      if (canon && canon.href) {
        const u = new URL(canon.href, location.href);
        if (/\/producto\.html$/i.test(u.pathname) && u.searchParams.get('id') === String(n)) {
          return PUBLIC_ORIGIN + '/producto.html?id=' + n;
        }
      }
    } catch { /* usar la URL pública canónica */ }
    return PUBLIC_ORIGIN + '/producto.html?id=' + n;
  }
  function shareButton(p, opts = {}) {
    const name = (p && p.name) || 'este producto';
    return h('div', { class: 'share-wrap' + (opts.compact ? ' share-compact' : '') },
      h('button', {
        class: opts.compact ? 'btn sm secondary' : 'btn secondary',
        type: 'button',
        'data-share-product': String(p.id),
        'data-share-name': name,
        'aria-label': 'Compartir enlace de ' + name,
        text: 'Compartir',
      }),
      h('div', { class: 'share-fallback hidden', role: 'status' }));
  }
  async function copyShareUrl(url) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(url);
        return;
      } catch { /* intentar el método antiguo */ }
    }
    const ta = document.createElement('textarea');
    ta.value = url;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.append(ta);
    ta.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    ta.remove();
    if (!copied) throw new Error('copy');
  }
  function showShareFallback(statusEl, url) {
    if (!statusEl) { toast('Copia este enlace: ' + url); return; }
    clear(statusEl);
    statusEl.classList.remove('hidden');
    statusEl.append(
      h('p', { class: 'muted', text: 'Copia este enlace:' }),
      h('input', { class: 'share-url', type: 'text', readonly: true, value: url, 'aria-label': 'Enlace del producto' }));
    const input = statusEl.querySelector('input');
    if (input) { input.focus(); input.select(); }
  }
  async function shareProduct(p, opts = {}) {
    const name = (p && p.name) || 'Producto';
    const url = productShareUrl(p && p.id);
    const statusEl = opts.statusEl;
    if (statusEl) { clear(statusEl); statusEl.classList.add('hidden'); }
    const payload = { title: name, text: name, url };
    if (typeof navigator.share === 'function') {
      let can = true;
      try { if (typeof navigator.canShare === 'function') can = navigator.canShare(payload); } catch { can = true; }
      if (can) {
        try {
          await navigator.share(payload);
          return 'shared';
        } catch (err) {
          if (err && err.name === 'AbortError') return 'cancelled';
        }
      }
    }
    try {
      await copyShareUrl(url);
      toast('Enlace copiado');
      return 'copied';
    } catch {
      showShareFallback(statusEl, url);
      return 'shown';
    }
  }

  let toastTimer;
  function toast(msg) {
    let t = $('#toast');
    if (!t) { t = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 2500);
  }
  function notice(el, msg, kind = 'err') { clear(el); el.className = 'notice ' + kind; el.textContent = msg; el.classList.remove('hidden'); el.setAttribute('role', kind === 'err' ? 'alert' : 'status'); }
  const waLink = (num, text) => 'https://wa.me/' + String(num).replace(/\D/g, '') + (text ? '?text=' + encodeURIComponent(text) : '');

  function layout() {
    const toggle = $('.nav-toggle'), menu = $('#menu');
    if (toggle && menu) toggle.addEventListener('click', () => { const o = menu.classList.toggle('open'); toggle.setAttribute('aria-expanded', String(o)); });
    // Agregar "Mi cuenta" al menú si no existe
    if (menu && !menu.querySelector('a[href="cuenta.html"], a[href="/cuenta.html"]')) {
      const cartLink = menu.querySelector('a[href="carrito.html"], a[href="/carrito.html"]');
      const accountLink = h('a', { href: '/cuenta.html', text: 'Mi cuenta' });
      if (cartLink) menu.insertBefore(accountLink, cartLink);
      else menu.append(accountLink);
    }
    // Carrito siempre visible en móviles (fuera del menú hamburguesa)
    const nav = document.querySelector('.nav');
    if (nav && !document.querySelector('.cart-mobile')) {
      const cartLink = h('a', { class: 'cart-mobile', href: '/carrito.html', 'aria-label': 'Carrito' },
        h('span', { text: '🛒' }),
        h('span', { class: 'badge', 'data-cart-count': '' }, '0'));
      nav.insertBefore(cartLink, toggle);
    }
    const path = location.pathname.replace(/\/+$/, '') || '/';
    const here = (path === '/' || path.endsWith('/index.html')) ? '/' : path.split('/').pop();
    document.querySelectorAll('#menu a').forEach((a) => {
      let href = (a.getAttribute('href') || '').split('#')[0].split('?')[0];
      if (href === 'index.html' || href === '/' || href === '') href = '/';
      const target = href === '/' ? '/' : href.split('/').pop();
      if (target && target === here) a.setAttribute('aria-current', 'page');
    });
    Cart.badge();
    window.addEventListener('storage', Cart.badge);
    const y = $('#year'); if (y) y.textContent = String(new Date().getFullYear());
    config().then((c) => {
      document.querySelectorAll('[data-store-name]').forEach((e) => { e.textContent = c.storeName; });
      const hb = document.querySelector('.hero-banner'); const bl = c.banners && c.banners.length ? c.banners : c.banner ? [c.banner] : []; if (hb && bl.length) { App.carousel(hb, bl, { alt: c.storeName || 'eSIMGO.MX', meta: c.bannerMeta || [] }); hb.hidden = false; }
      if (c.logo) document.querySelectorAll('.brand .logo').forEach((e) => {
        e.classList.add('has-img'); e.textContent = '';
        const attrs = { src: '/uploads/' + c.logo, alt: c.storeName || 'eSIMGO.MX', decoding: 'async' };
        if (c.logoWidth) attrs.width = c.logoWidth;
        if (c.logoHeight) attrs.height = c.logoHeight;
        e.append(h('img', attrs));
      });
      if (document.title.includes('{tienda}')) document.title = document.title.replace('{tienda}', c.storeName);
      if (c.whatsapp) {
        const f = $('#footer-wa'); if (f) f.append(h('a', { href: waLink(c.whatsapp), target: '_blank', rel: 'noopener', text: 'WhatsApp: +' + c.whatsapp }));
      }
      if (c.tidio && !document.querySelector('script[data-tidio]')) document.head.append(h('script', { src: 'https://code.tidio.co/' + encodeURIComponent(c.tidio) + '.js', async: '', 'data-tidio': '' }));
      const fb = $('#footer-email');
      if (fb && fb.parentElement) fb.parentElement.append(h('p', {}, h('a', { href: 'https://www.facebook.com/profile.php?id=61596325626434', target: '_blank', rel: 'noopener noreferrer', text: 'Facebook' })));
      const fe = $('#footer-email'); if (fe && c.contactEmail) fe.append(h('a', { href: 'mailto:' + c.contactEmail, text: c.contactEmail }));
    });
  }
  document.addEventListener('click', (e) => {
    const shareBtn = e.target.closest && e.target.closest('[data-share-product]');
    if (shareBtn) {
      e.preventDefault();
      e.stopPropagation();
      const wrap = shareBtn.closest('.share-wrap') || shareBtn.parentElement;
      let status = wrap && wrap.querySelector('.share-fallback');
      if (!status && wrap) {
        status = h('div', { class: 'share-fallback hidden', role: 'status' });
        wrap.append(status);
      }
      shareProduct({
        id: Number(shareBtn.getAttribute('data-share-product')),
        name: shareBtn.getAttribute('data-share-name') || '',
      }, { statusEl: status });
      return;
    }
    const a = e.target.closest && e.target.closest('[data-wa-float]');
    if (!a) return;
    try {
      window.dataLayer = window.dataLayer || [];
      dataLayer.push({ event: 'whatsapp_click', page: location.pathname });
    } catch { /* */ }
  });
  document.addEventListener('DOMContentLoaded', layout);
  const typeLabel = (t, long) => (t === 'esim' ? (long ? 'eSIM (digital)' : 'eSIM') : t === 'electronicos' ? 'Electrónicos' : (long ? 'SIM física (chip)' : 'SIM física'));
  const isPhysical = (t) => t === 'sim' || t === 'electronicos';
  const moneyValue = (cents) => Math.round(Number(cents) || 0) / 100;
  function tiktokProductParams(p, qty = 1, lada) {
    const quantity = Math.max(1, Number(qty) || 1);
    const unit = moneyValue(p && p.price);
    return {
      content_id: String(p && p.id != null ? p.id : ''),
      content_type: 'product',
      content_name: itemLadaName((p && p.name) || '', lada),
      value: unit * quantity,
      currency: 'MXN',
      quantity,
    };
  }
  function tiktokCartParams(lines, productOf, totalCents) {
    const contents = [];
    let quantity = 0;
    for (const it of lines || []) {
      const p = productOf ? productOf(it) : it;
      const qty = Math.max(1, Number(it.qty) || 1);
      quantity += qty;
      contents.push({
        content_id: String((p && (p.id != null ? p.id : p.productId)) || it.productId || it.id || ''),
        content_type: 'product',
        content_name: itemLadaName((p && p.name) || it.name || '', it.lada),
        quantity: qty,
        price: moneyValue((p && p.price != null) ? p.price : it.unitPrice),
      });
    }
    return { contents, content_type: 'product', value: moneyValue(totalCents), currency: 'MXN', quantity };
  }
  function trackTikTok(event, params, eventId) {
    const payload = Object.assign({ currency: 'MXN' }, params || {});
    const opts = eventId ? { event_id: String(eventId) } : undefined;
    try {
      window.__ttqEvents = window.__ttqEvents || [];
      window.__ttqEvents.push({ event, params: payload, event_id: eventId ? String(eventId) : '' });
    } catch { /* */ }
    try {
      if (typeof ttq === 'undefined' || typeof ttq.track !== 'function') return;
      if (opts) ttq.track(event, payload, opts);
      else ttq.track(event, payload);
    } catch { /* no bloquear la compra si el píxel falla */ }
  }

  window.App = { APP: !!window.APP_MODE, typeLabel, isPhysical, h, money, clear, $, api, Cart, config, productCard, thumb, toast, notice, waLink, carrierColor, validLada, itemLadaName, trackTikTok, tiktokProductParams, tiktokCartParams, productShareUrl, shareProduct, shareButton };
})();
// Carga del SDK de PayPal bajo demanda (client-id viene de /api/config).
App.loadPayPal = (clientId) => new Promise((resolve, reject) => {
  if (window.paypal) return resolve(window.paypal);
  const s = document.createElement('script');
  s.src = 'https://www.paypal.com/sdk/js?client-id=' + encodeURIComponent(clientId) + '&currency=MXN&intent=capture&locale=es_MX';
  s.onload = () => (window.paypal ? resolve(window.paypal) : reject(new Error('PayPal')));
  s.onerror = reject;
  document.head.append(s);
});

// Carrusel del banner de inicio: cambia solo cada 5 s, se pausa al pasar el mouse y tiene puntos para navegar.
App.carousel = (el, files, opts = {}) => {
  const h = App.h;
  const altBase = opts.alt || 'eSIMGO.MX';
  const meta = opts.meta || [];
  const slides = files.map((f, i) => {
    const m = meta[i] || {};
    const attrs = { src: '/uploads/' + f, alt: altBase + ' — banner ' + (i + 1), class: 'slide' + (i === 0 ? ' on' : ''), loading: i === 0 ? 'eager' : 'lazy', decoding: 'async' };
    if (m.width) attrs.width = m.width;
    if (m.height) attrs.height = m.height;
    return h('img', attrs);
  });
  el.append(...slides);
  if (slides.length < 2) return;
  let cur = 0, timer = null;
  const dots = slides.map((_, i) => h('button', { type: 'button', class: 'dot' + (i === 0 ? ' on' : ''), 'aria-label': 'Imagen ' + (i + 1), onclick: () => { go(i); start(); } }));
  el.append(h('div', { class: 'dots' }, ...dots));
  const go = (i) => { slides[cur].classList.remove('on'); dots[cur].classList.remove('on'); cur = (i + slides.length) % slides.length; slides[cur].classList.add('on'); dots[cur].classList.add('on'); };
  const stop = () => { if (timer) clearInterval(timer); timer = null; };
  const start = () => { stop(); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) timer = setInterval(() => go(cur + 1), 5000); };
  el.addEventListener('mouseenter', stop); el.addEventListener('mouseleave', start);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  start();
};
