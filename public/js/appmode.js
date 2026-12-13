'use strict';
// Modo app (Android, Trusted Web Activity com.esimgo.app).
// La app abre /?app=android; además se detecta por document.referrer "android-app://com.esimgo.app".
// Google Play no permite cobrar bienes digitales con un procesador externo dentro de la app, así que en
// este modo se ocultan precios, carrito, checkout y todos los métodos de pago. Fuera de la app no cambia nada.
//
// El indicador vive en sessionStorage (solo esa pestaña de la app) y NO en cookie ni en almacenamiento persistente: la app
// comparte cookies y almacenamiento con Chrome del teléfono, y un indicador persistente escondería los
// precios también al visitar el sitio en el navegador normal.
// Se carga sin "defer" en el <head> para poner la clase antes de pintar y evitar parpadeos.
(function () {
  var KEY = 'esimgo_app_mode';
  var PKG = 'android-app://com.esimgo.app';
  var on = false;
  try {
    var q = new URLSearchParams(location.search);
    var fromApp = q.get('app') === 'android' || String(document.referrer || '').indexOf(PKG) === 0;
    if (q.get('app') === 'web') sessionStorage.removeItem(KEY);
    else if (fromApp) sessionStorage.setItem(KEY, '1');
    on = sessionStorage.getItem(KEY) === '1';
    if (q.has('app') && window.history && history.replaceState) {
      q.delete('app');
      var qs = q.toString();
      history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    }
  } catch (e) { on = false; }
  window.APP_MODE = on;
  if (!on) return;
  var root = document.documentElement;
  root.classList.add('app-mode');
  // Páginas de compra y pago: no existen en la app.
  var blocked = /^\/(carrito|checkout|gracias)\.html$/.test(location.pathname);
  window.APP_BLOCKED = blocked;
  if (blocked) root.classList.add('app-blocked');

  var PAY_LINKS = 'a[href$="carrito.html"], a[href*="carrito.html?"], a[href*="checkout.html"], a[href*="gracias.html"]';
  function clean() {
    var i, el;
    var marked = document.querySelectorAll('[data-web-only]');
    for (i = 0; i < marked.length; i++) if (marked[i].parentNode) marked[i].parentNode.removeChild(marked[i]);
    // Precios, logos de pago y WhatsApp (los inyecta el servidor con el mismo HTML de siempre).
    var extra = document.querySelectorAll('.card .price, .product-detail .price, .pay-trust, .wa-float');
    for (i = 0; i < extra.length; i++) if (extra[i].parentNode) extra[i].parentNode.removeChild(extra[i]);
    var links = document.querySelectorAll(PAY_LINKS);
    for (i = 0; i < links.length; i++) if (links[i].parentNode) links[i].parentNode.removeChild(links[i]);
    // Orden por precio: no aplica sin precios.
    var opts = document.querySelectorAll('option[value^="precio"]');
    for (i = 0; i < opts.length; i++) opts[i].parentNode.removeChild(opts[i]);
    if (blocked) {
      var main = document.getElementById('main') || document.querySelector('main');
      if (main) {
        while (main.firstChild) main.removeChild(main.firstChild);
        var sec = document.createElement('section');
        var box = document.createElement('div');
        box.className = 'container app-unavailable';
        var h1 = document.createElement('h1');
        h1.textContent = 'No disponible';
        var p = document.createElement('p');
        p.textContent = 'Esta función no está disponible en la app.';
        box.appendChild(h1); box.appendChild(p); sec.appendChild(box); main.appendChild(sec);
        document.title = 'No disponible';
        root.classList.add('app-blocked-done');
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', clean); else clean();
})();
