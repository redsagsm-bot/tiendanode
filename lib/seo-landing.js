'use strict';
// Páginas SEO por compañía (/esim-telcel y /esim-bait). El HTML se genera en el servidor con los productos
// reales del catálogo; los precios salen de la base de datos y no se escriben en los textos.
// Modo app (Android/TWA): los precios viven solo en las tarjetas (.card .price, que /js/appmode.js oculta) y los
// textos de compra/pago llevan data-web-only (appmode.js los quita). No se usan atributos que dependan del CSS del modo app.

const LASTMOD = '2026-12-13';

const BRANDS = {
  'esim-telcel': {
    key: 'telcel', brand: 'Telcel', slug: 'esim-telcel', other: 'esim-bait',
    h1: 'eSIM Telcel en México',
    title: (n) => `eSIM Telcel prepago en México: eSIM y chip Telcel | ${n}`,
    description: 'eSIM Telcel prepago para México: compara las eSIM y chips Telcel del catálogo, revisa si tu celular es compatible y consulta cómo se activa. Tienda eSIMGO.MX.',
    waTopic: 'una eSIM Telcel',
  },
  'esim-bait': {
    key: 'bait', brand: 'Bait', slug: 'esim-bait', other: 'esim-telcel',
    h1: 'eSIM Bait',
    title: (n) => `eSIM Bait y chip Bait en México | ${n}`,
    description: 'eSIM Bait y chip Bait para México: compara los productos del catálogo, revisa la compatibilidad con tu celular y consulta cómo se activa. Tienda eSIMGO.MX.',
    waTopic: 'una eSIM Bait',
  },
};

const GUIDES = {
  queEs: ['/guias/que-es-una-esim-mexico.html', 'Qué es una eSIM y cómo funciona en México'],
  activar: ['/guias/como-activar-esim-iphone-android.html', 'Cómo activar una eSIM en iPhone y Android'],
  compat: ['/guias/celulares-compatibles-esim-mexico.html', 'Celulares compatibles con eSIM en México'],
  registrado: ['/guias/chip-registrado-y-vinculado.html', 'Chip registrado y vinculado: qué significa'],
};

function stripTags(html, decode) {
  return decode(String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

// Productos reales de la compañía (la comparación ignora mayúsculas: en el catálogo hay "bait" y "Bait").
function carrierProducts(all, key) {
  return all.filter((p) => String(p.carrier || '').trim().toLowerCase() === key);
}

function buildLanding(slug, ctx) {
  const B = BRANDS[slug];
  if (!B) return null;
  const { products, storeName, shippingNote, escHtml, decodeBasic, absoluteUrl, productCardHtml, productJsonLd } = ctx;
  const list = carrierProducts(products, B.key);
  const esims = list.filter((p) => p.type === 'esim');
  const chips = list.filter((p) => p.type === 'sim');
  const hasLada = esims.some((p) => p.pedirLada);
  const A = (g) => `<a href="${g[0]}">${escHtml(g[1])}</a>`;
  const canonicalPath = '/' + B.slug;
  const pageUrl = absoluteUrl(canonicalPath);
  const otherBrand = BRANDS[B.other].brand;

  // ---- Preguntas frecuentes (el texto del JSON-LD sale del mismo HTML visible)
  const faq = [];
  const q = (question, answerHtml, webOnly) => faq.push({ question, answerHtml, webOnly: !!webOnly });
  if (B.key === 'telcel') {
    q('¿Qué es una eSIM Telcel?', `Es una línea Telcel prepago entregada como SIM digital: en vez de insertar una tarjeta, instalas el perfil de la línea desde los ajustes de tu celular, normalmente con un código QR. Es una línea mexicana para usar en México, no una eSIM de viaje. Más detalles en ${A(GUIDES.queEs)}.`);
    q('¿Mi celular es compatible con la eSIM Telcel?', `Tu celular debe admitir eSIM y estar liberado. La prueba más segura es que muestre el número EID. Telcel publica su lista de equipos compatibles en telcel.com/esim, y nuestra guía ${A(GUIDES.compat)} explica cómo revisar el EID en iPhone y Android.`);
  } else {
    q('¿Qué es una eSIM Bait?', `Es una línea Bait prepago entregada como SIM digital: instalas el perfil desde los ajustes de tu celular, normalmente con un código QR, sin insertar ninguna tarjeta. Más detalles en ${A(GUIDES.queEs)}.`);
    q('¿En qué red funciona Bait?', 'Según la descripción de los productos y la página de inicio de esta tienda, Bait opera en la red de Altán. Para conocer la cobertura en tu zona, consulta los medios oficiales de Bait: aquí no la garantizamos.');
    q('¿Mi celular es compatible con la eSIM Bait?', `Tu celular debe admitir eSIM y estar liberado, sobre todo si viene bloqueado a otra compañía. La prueba más segura es que muestre el número EID. Revisa nuestra guía ${A(GUIDES.compat)}.`);
  }
  q(`¿Cuándo recibo mi eSIM ${B.brand}?`, 'El código QR o el código de activación aparece en tu página de pedido cuando se confirma el pago. Con PayPal o tarjeta suele ser inmediato; con transferencia SPEI, cuando verificamos tu comprobante.', true);
  q('¿Cómo instalo la eSIM?', `Conéctate a una red Wi‑Fi estable y abre tu página de pedido. En iPhone ve a Ajustes › Celular › Agregar eSIM; en Android, a Ajustes › Conexiones › Administrador de SIM › Agregar eSIM (el menú cambia según la marca). Los pasos completos están en ${A(GUIDES.activar)}.`);
  q('¿Qué significa «registrada y vinculada»?', `Que la línea se presenta lista para usarse, no limitada a emergencias. Algunos productos de ${B.brand} se ofrecen así y otros no: revisa la ficha de cada uno para ver qué incluye. Explicamos el registro con CURP en ${A(GUIDES.registrado)}.`);
  if (hasLada) q('¿Qué es la LADA y para qué la piden?', 'La LADA es la clave de área del número de teléfono, de 2 o 3 dígitos (por ejemplo 55 para CDMX, 33 para Guadalajara o 81 para Monterrey). En las eSIM Telcel con LADA indicas la clave que te interesa en la ficha del producto; está sujeta a disponibilidad.');
  if (chips.length) q(`¿Y si mi celular no admite eSIM?`, `Puedes elegir el chip ${B.brand} físico del catálogo. Se envía a domicilio dentro de México; el tiempo estimado es de 2 a 5 días hábiles después de confirmado el pago${shippingNote ? ', ' + shippingNote : ''}.`, true);
  q('¿Puedo pedir un reembolso?', `Depende de si la eSIM ya se instaló o activó: si ya fue activada o el plan ya se usó, no procede el reembolso. Los casos y plazos completos están en la <a href="/devoluciones.html">política de devoluciones</a>.`);

  // ---- Tarjetas de producto (mismo HTML del catálogo: el precio va en .card .price)
  const cards = (arr) => `<div class="grid">${arr.map(productCardHtml).join('')}</div>`;
  let productsHtml;
  if (!list.length) productsHtml = `<p class="muted">Por ahora no hay productos ${escHtml(B.brand)} en el catálogo. Revisa el <a href="/productos.html">catálogo completo</a>.</p>`;
  else {
    productsHtml = '';
    if (esims.length) productsHtml += `<h3>eSIM ${escHtml(B.brand)} (digitales)</h3>${cards(esims)}`;
    if (chips.length) productsHtml += `<h3>Chip ${escHtml(B.brand)} (SIM física)</h3>${cards(chips)}`;
  }

  const ladaHtml = hasLada ? `
<h2>LADA en las eSIM Telcel</h2>
<p>Algunas eSIM Telcel del catálogo permiten elegir la LADA, es decir, la clave de área del número. En la ficha del producto escribes la clave que te interesa (por ejemplo 55 para CDMX, 33 para Guadalajara o 81 para Monterrey); está sujeta a disponibilidad.</p>` : '';

  const intro = B.key === 'telcel'
    ? `Aquí reunimos las eSIM Telcel prepago del catálogo de ${escHtml(storeName)} para usarlas en México. La eSIM es digital: el código QR o de activación aparece en tu página de pedido, sin esperar un chip por paquetería.${chips.length ? ' Si tu celular no admite eSIM, también hay chip Telcel físico.' : ''}`
    : `Aquí reunimos las eSIM Bait y los chips Bait del catálogo de ${escHtml(storeName)} para usarlos en México. Bait opera en la red de Altán. La eSIM es digital: el código QR o de activación aparece en tu página de pedido, sin esperar un chip por paquetería.`;

  const forWhom = B.key === 'telcel'
    ? 'Es para quien quiere una línea Telcel prepago y tiene un celular compatible con eSIM y liberado. Cada ficha indica qué incluye el producto (por ejemplo, si viene registrada y vinculada, la vigencia o si la recarga se compra aparte).'
    : 'Es para quien quiere una línea Bait prepago y tiene un celular compatible con eSIM y liberado. Cada ficha indica qué incluye el producto (datos, vigencia y si viene registrado y vinculado).';

  const chipVsEsim = B.key === 'bait' ? `
<h2>Chip Bait o eSIM Bait</h2>
<p>Con el chip Bait físico abres la bandeja del celular, lo insertas y, si cambias de equipo, lo pasas al nuevo. La eSIM no tiene tarjeta que se pierda y se instala en minutos, pero el perfil suele quedar ligado a ese celular. Si tu equipo no admite eSIM, elige el chip. Compara ambos en ${A(GUIDES.queEs)}.</p>` : '';

  const buyHtml = `
<div data-web-only>
<h2>Cómo comprar tu eSIM ${escHtml(B.brand)}</h2>
<ol>
<li>Elige un producto ${escHtml(B.brand)} de arriba y abre su ficha.</li>
<li>Agrégalo al carrito y captura tus datos en el checkout.</li>
<li>Paga con los métodos que aparezcan disponibles en el checkout (PayPal, tarjeta o transferencia SPEI). Los precios están en pesos mexicanos (MXN) con IVA incluido.</li>
<li>Recibe tu eSIM en tu página de pedido cuando se confirme el pago: de inmediato con PayPal o tarjeta y, con transferencia, cuando verifiquemos el comprobante.</li>
</ol>
</div>`;

  const faqHtml = faq.map((f) => `<details${f.webOnly ? ' data-web-only' : ''}><summary>${escHtml(f.question)}</summary><p>${f.answerHtml}</p></details>`).join('\n');

  const mainHtml = `
<section>
  <div class="container legal seo-landing">
<nav aria-label="Ruta de navegación" class="muted"><a href="/">Inicio</a> › ${escHtml(B.brand === 'Telcel' ? 'eSIM Telcel' : 'eSIM Bait')}</nav>
<h1>${escHtml(B.h1)}</h1>
<p>${intro}</p>
<h2>Productos ${escHtml(B.brand)} disponibles</h2>
${productsHtml}
<h2>Qué es una eSIM ${escHtml(B.brand)}</h2>
<p>Una eSIM es un chip digital integrado en tu celular. En lugar de insertar una tarjeta, instalas el perfil de tu línea desde los ajustes del teléfono, normalmente con un código QR. Una eSIM ${escHtml(B.brand)} es una línea prepago de ${escHtml(B.brand)} entregada en ese formato, para usarla en México (no es una eSIM de viaje). Lee más en ${A(GUIDES.queEs)}.</p>
<h2>Para quién es</h2>
<p>${forWhom}</p>
${ladaHtml}${chipVsEsim}${buyHtml}
<h2>Cómo se activa</h2>
<ol>
<li>Conéctate a una red Wi‑Fi estable.</li>
<li>Abre tu página de pedido: ahí verás el código QR o el código de activación.</li>
<li>iPhone: Ajustes › Celular › Agregar eSIM. Android: Ajustes › Conexiones › Administrador de SIM › Agregar eSIM (el menú cambia según la marca).</li>
<li>Sigue las indicaciones de tu pedido: algunas compañías piden un paso extra para activar la línea.</li>
</ol>
<p>La guía completa: ${A(GUIDES.activar)}.</p>
<h2>Celulares compatibles</h2>
<p>Tu celular debe admitir eSIM y estar liberado. Para comprobarlo, busca el número EID en los ajustes o marcando *#06#.${B.key === 'telcel' ? ' Telcel publica su lista de equipos en <a href="https://www.telcel.com/esim" rel="noopener">telcel.com/esim</a>; la lista se actualiza y no sustituye la revisión del EID.' : ''} Consulta ${A(GUIDES.compat)} antes de comprar.</p>
<h2>Preguntas frecuentes</h2>
${faqHtml}
<h2>Guías y más</h2>
<ul>
<li>${A(GUIDES.queEs)}</li>
<li>${A(GUIDES.activar)}</li>
<li>${A(GUIDES.compat)}</li>
<li>${A(GUIDES.registrado)}</li>
<li><a href="/guias">Todas las guías</a></li>
<li><a href="/productos.html?carrier=${encodeURIComponent(B.brand)}">Ver todo ${escHtml(B.brand)} en el catálogo</a> · <a href="/${B.other}">eSIM ${escHtml(otherBrand)}</a></li>
</ul>
  </div>
</section>
`;

  // ---- Datos estructurados (un solo script JSON-LD con @graph)
  const graph = [];
  graph.push({
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: absoluteUrl('/') },
      { '@type': 'ListItem', position: 2, name: B.key === 'telcel' ? 'eSIM Telcel' : 'eSIM Bait', item: pageUrl },
    ],
  });
  graph.push({
    '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: stripTags(f.answerHtml, decodeBasic) } })),
  });
  for (const p of list) {
    const pj = productJsonLd(p, storeName, absoluteUrl('/producto.html?id=' + p.id));
    delete pj['@context'];
    pj.brand = { '@type': 'Brand', name: B.brand };
    pj.url = absoluteUrl('/producto.html?id=' + p.id);
    graph.push(pj);
  }
  const jsonLd = { '@context': 'https://schema.org', '@graph': graph };

  return {
    title: B.title(storeName), description: B.description, canonicalPath, jsonLd, mainHtml, waTopic: B.waTopic,
  };
}

module.exports = { buildLanding, BRANDS, LASTMOD, carrierProducts };
