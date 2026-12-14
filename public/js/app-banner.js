'use strict';
// Banner "App eSIMGO para Android" en el inicio: solo para visitantes Android que navegan en el navegador
// (no dentro de la app) y que no lo cerraron antes.
(function () {
  var b = document.querySelector('[data-app-banner]');
  if (!b) return;
  if (window.APP_MODE || document.documentElement.classList.contains('app-mode')) return;
  if (!/Android/i.test(navigator.userAgent || '')) return;
  try { if (localStorage.getItem('esimgo_app_banner') === 'off') return; } catch (e) { /* */ }
  b.hidden = false;
  var x = b.querySelector('.app-banner-x');
  if (x) x.addEventListener('click', function () { b.hidden = true; try { localStorage.setItem('esimgo_app_banner', 'off'); } catch (e) { /* */ } });
})();
