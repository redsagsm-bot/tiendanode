'use strict';
// Modo app (Android, Trusted Web Activity com.esimgo.app).
// La app abre /?app=android; además se detecta por document.referrer "android-app://com.esimgo.app".
// Dentro de la app se ocultan el banner y los enlaces de descarga. Precios, carrito, checkout y pagos
// funcionan igual que en el sitio web. Fuera de la app no cambia nada.
//
// El indicador vive en sessionStorage (solo esa pestaña de la app) y NO en cookie ni en almacenamiento persistente: la app
// comparte cookies y almacenamiento con Chrome del teléfono, y un indicador persistente cambiaría el sitio
// también al visitarlo en el navegador normal.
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
  window.APP_BLOCKED = false;
  if (!on) return;
  document.documentElement.classList.add('app-mode');
  // Dentro de la app no se ofrece descargar la app otra vez.
  function hideDownload() {
    var nodes = document.querySelectorAll('[data-app-link], [data-app-banner], .app-cta');
    for (var i = 0; i < nodes.length; i++) if (nodes[i].parentNode) nodes[i].parentNode.removeChild(nodes[i]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hideDownload); else hideDownload();
})();
