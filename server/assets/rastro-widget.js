/* Carrega o widget de rastreamento somente nesta página e apenas uma vez.
   Se o script não carregar, o visitante recebe a orientação de contato. */
(function () {
  'use strict';
  var mount = document.getElementById('rastro-widget');
  if (!mount) return;
  var src = mount.getAttribute('data-widget-src');
  var fallback = document.querySelector('[data-tracker-fallback]');
  var loading = mount.querySelector('.tracker-fallback');
  if (!src) { showFallback(); return; }
  if (document.querySelector('script[data-rastro-widget]')) { settle(); return; }

  var settled = false;
  function hideLoading() {
    if (loading) loading.hidden = true;
    if (fallback) fallback.hidden = true;
  }
  function showFallback() {
    if (settled) return;
    settled = true;
    if (loading) loading.hidden = true;
    if (fallback) fallback.hidden = false;
  }
  function settle() {
    // O widget monta seu próprio conteúdo dentro do contêiner.
    var check = 0;
    var timer = setInterval(function () {
      check += 1;
      if (mount.children.length > 1 || mount.textContent.trim().length > 40) { clearInterval(timer); hideLoading(); }
      else if (check > 24) { clearInterval(timer); showFallback(); }
    }, 500);
  }
  function load() {
    var script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.setAttribute('data-rastro-widget', '');
    script.addEventListener('load', settle);
    script.addEventListener('error', showFallback);
    document.head.appendChild(script);
    setTimeout(function () { if (loading && !loading.hidden && !settled) settle(); }, 8000);
  }
  load();
})();
