'use strict';
document.addEventListener('DOMContentLoaded', async () => {
  const { api, clear, h, $, money, thumb, Cart, toast } = App;
  const box = $('#detail');
  const id = Number(new URLSearchParams(location.search).get('id'));
  if (!Number.isInteger(id) || id < 1) { clear(box).append(h('p', { class: 'notice err', text: 'Producto no válido.' })); return; }
  try {
    const { producto: p } = await api('/api/productos/' + id);
    const store = (document.querySelector('[data-store-name]') || {}).textContent || 'eSIMGO.MX';
    document.title = p.name + ' | ' + store.trim();
    const out = p.stock < 1;
    let qty = 1;
    const qv = h('span', { text: '1', 'aria-live': 'polite' });
    const setQ = (n) => { qty = Math.max(1, Math.min(10, Math.min(p.stock || 1, n))); qv.textContent = String(qty); };
    const needLada = !!p.pedirLada;
    const ladaInput = !out && needLada ? h('input', { id: 'lada', name: 'lada', inputmode: 'numeric', pattern: '\\d{2,3}', maxlength: '3', required: true, autocomplete: 'off', 'aria-describedby': 'lada-help' }) : null;
    const readLada = () => {
      if (!needLada) return '';
      const v = String(ladaInput.value || '').replace(/\D/g, '').slice(0, 3);
      ladaInput.value = v;
      if (!App.validLada(v)) {
        ladaInput.setCustomValidity('Indica una clave LADA de 2 o 3 dígitos, por ejemplo 55, 33 o 81.');
        ladaInput.reportValidity();
        return null;
      }
      ladaInput.setCustomValidity('');
      return v;
    };
    const addToCart = () => {
      const lada = readLada();
      if (needLada && lada == null) return false;
      Cart.add(p.id, qty, lada ? { lada, product: p } : { product: p });
      return true;
    };
    const buy = out ? h('p', { class: 'notice', text: 'Este producto está agotado por el momento. Escríbenos para avisarte cuando vuelva.' }) :
      h('div', {},
        needLada ? h('div', { class: 'field lada-field' },
          h('label', { for: 'lada', text: 'Clave LADA que te interesa' }),
          ladaInput,
          h('p', { id: 'lada-help', class: 'muted', text: 'Ej. 55 CDMX, 33 Guadalajara, 81 Monterrey; sujeto a disponibilidad' })) : null,
        h('div', { style: { display: 'flex', gap: '.75rem', alignItems: 'center', flexWrap: 'wrap' } },
          h('div', { class: 'qty', role: 'group', 'aria-label': 'Cantidad' },
            h('button', { type: 'button', 'aria-label': 'Menos', onclick: () => setQ(qty - 1), text: '−' }), qv,
            h('button', { type: 'button', 'aria-label': 'Más', onclick: () => setQ(qty + 1), text: '+' })),
          h('button', { class: 'btn', type: 'button', onclick: () => { if (addToCart()) toast('Agregado al carrito'); }, text: 'Agregar al carrito' }),
          h('a', { class: 'btn green', href: 'carrito.html', onclick: (e) => { if (!addToCart()) e.preventDefault(); }, text: 'Comprar ahora' })));
    clear(box).append(h('div', { class: 'product-detail' },
      thumb(p, { loading: 'eager' }),
      h('div', {},
        h('div', { class: 'card-meta' }, h('span', { class: 'tag ' + p.type, text: App.typeLabel(p.type, true) }), ' ', h('span', { class: 'tag', text: p.carrier })),
        h('h1', { text: p.name }),
        App.shareButton(p),
        h('p', { class: 'price', style: { fontSize: '1.8rem', fontWeight: '800', margin: '0' }, text: money(p.price) }),
        h('p', { class: 'muted', text: 'Precio con IVA incluido.' }),
        h('ul', {},
          p.dataAmount ? h('li', { text: 'Datos: ' + p.dataAmount }) : null,
          p.validityDays ? h('li', { text: 'Vigencia: ' + p.validityDays + ' días' }) : null,
          h('li', { text: p.type === 'esim' ? (p.entregaManual ? 'Entrega: te enviaremos tu eSIM manualmente en breve por correo/WhatsApp' : 'Entrega: inmediata por código QR al confirmar tu pago') : 'Entrega: envío a domicilio con número de guía' }),
          h('li', { text: out ? 'Agotado' : p.stock <= 5 ? `¡Últimas ${p.stock} piezas!` : 'Disponible' })),
        h('p', { style: { whiteSpace: 'pre-line' }, text: p.description || '' }),
        buy)));
    const reviewsBox = h('section', { class: 'panel mt', id: 'product-reviews', 'aria-live': 'polite' },
      h('h2', { text: 'Opiniones de compradores' }),
      h('p', { class: 'muted', text: 'Las opiniones publicadas corresponden a compradores que realizaron una compra verificada.' }),
      h('p', { class: 'muted', text: 'Cargando opiniones…' }));
    box.append(reviewsBox);
    try {
      const data = await api('/api/productos/' + id + '/resenas');
      const summary = data.summary || { count: 0, average: 0 };
      const starText = summary.count ? '★'.repeat(Math.round(summary.average)) + '☆'.repeat(5 - Math.round(summary.average)) : 'Aún sin calificaciones';
      clear(reviewsBox).append(
        h('h2', { text: 'Opiniones de compradores' }),
        h('div', { style: { fontSize: '1.15rem', fontWeight: '700' } }, starText, summary.count ? ' ' + summary.average + '/5 · ' + summary.count + (summary.count === 1 ? ' opinión' : ' opiniones') : ''),
        h('p', { class: 'muted', text: 'Las opiniones publicadas corresponden a compradores que realizaron una compra verificada.' }),
        ...(data.reviews || []).map((r) => h('article', { class: 'panel mt' },
          h('div', { style: { color: '#b7791f', fontSize: '1.1rem' }, text: '★'.repeat(r.rating) + '☆'.repeat(5-r.rating) }),
          r.title ? h('h3', { text: r.title }) : null,
          h('p', { text: r.body, style: { whiteSpace: 'pre-wrap' } }),
          h('p', { class: 'muted', text: r.name + ' · Compra verificada' }))));
      if (!summary.count) reviewsBox.append(h('p', { class: 'muted', text: 'Este producto todavía no tiene opiniones publicadas.' }));
    } catch {
      clear(reviewsBox).append(h('h2', { text: 'Opiniones de compradores' }), h('p', { class: 'muted', text: 'Las opiniones estarán disponibles próximamente.' }));
    }
    App.trackTikTok('ViewContent', App.tiktokProductParams(p, 1));
  } catch (e) {
    if (e.status !== 404 && box.querySelector('h1')) return;
    clear(box).append(h('p', { class: 'notice err', text: e.status === 404 ? 'Este producto no existe o ya no está disponible.' : e.message }));
  }
});
