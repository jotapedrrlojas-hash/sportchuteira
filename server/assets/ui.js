/* SportsChuteiras — comportamentos de tela (sem rastreamento, sem dados enviados a terceiros).
   Tudo aqui é melhoria progressiva: a loja funciona sem JavaScript. */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var mobile = window.matchMedia('(max-width: 899px)');
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  var brl = function (cents) {
    return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  };

  /* Aviso rápido no rodapé da tela. */
  var toastEl = $('[data-toast]');
  var toastTimer;
  var toast = function (text) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 3200);
  };

  /* Menu do celular: fecha no X, no Esc e ao tocar fora do painel. */
  var mnav = $('[data-mnav]');
  if (mnav) {
    var closeNav = function () { mnav.removeAttribute('open'); };
    $$('[data-close-mnav]', mnav).forEach(function (b) { b.addEventListener('click', closeNav); });
    mnav.addEventListener('click', function (e) { if (e.target === mnav) closeNav(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && mnav.open) { closeNav(); $('summary', mnav).focus(); } });
    mnav.addEventListener('toggle', function () {
      document.documentElement.style.overflow = mnav.open ? 'hidden' : '';
      if (mnav.open) { var s = $('input', mnav); if (s && !mobile.matches) s.focus(); }
    });
  }

  /* Catálogo: no celular os filtros viram gaveta, fechada por padrão. */
  var panel = $('.filter-panel[data-collapse-mobile]');
  if (panel) {
    if (mobile.matches) panel.removeAttribute('open');
    var closeFilters = function () { panel.removeAttribute('open'); };
    $$('[data-close-filters]', panel).forEach(function (b) { b.addEventListener('click', closeFilters); });
    panel.addEventListener('toggle', function () {
      if (mobile.matches) document.documentElement.style.overflow = panel.open ? 'hidden' : '';
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && panel.open && mobile.matches) closeFilters(); });
    panel.addEventListener('click', function (e) {
      if (mobile.matches && e.target === panel) closeFilters();
    });
    /* No computador, mudar um filtro já aplica (no celular o cliente confirma em "Ver resultados"). */
    var filtros = $('#filtros');
    if (filtros) {
      filtros.addEventListener('change', function (e) {
        var t = e.target;
        if (!t || mobile.matches || t.type === 'number' || t.type === 'search' || t.type === 'text') return;
        submitWithLoading(filtros);
      });
    }
  }
  var submitWithLoading = function (form) {
    var grid = $('[data-grid]');
    if (grid) grid.classList.add('is-loading');
    if (form.requestSubmit) form.requestSubmit(); else form.submit();
  };
  $$('[data-autosubmit]').forEach(function (el) {
    el.addEventListener('change', function () {
      var form = el.form || el.closest('form');
      if (form) submitWithLoading(form);
    });
  });

  /* Home: banner principal com troca automática (pausa ao interagir e respeita "reduzir movimento"). */
  var hero = $('[data-hero]');
  var track = hero && $('[data-hero-track]', hero);
  var dots = hero ? $$('[data-hero-dot]', hero) : [];
  if (track && dots.length > 1) {
    var current = 0;
    var go = function (i) {
      current = (i + dots.length) % dots.length;
      track.scrollTo({ left: track.clientWidth * current, behavior: calm.matches ? 'auto' : 'smooth' });
    };
    var mark = function () {
      var i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      current = i;
      dots.forEach(function (d, n) { d.setAttribute('aria-selected', n === i ? 'true' : 'false'); });
    };
    dots.forEach(function (d, i) { d.addEventListener('click', function (e) { e.preventDefault(); go(i); stop(); }); });
    track.addEventListener('scroll', function () { window.requestAnimationFrame(mark); }, { passive: true });
    var timer = null;
    var stop = function () { clearInterval(timer); timer = null; };
    var start = function () { if (!calm.matches && !timer) timer = setInterval(function () { go(current + 1); }, 6500); };
    hero.addEventListener('pointerenter', stop);
    hero.addEventListener('focusin', stop);
    hero.addEventListener('pointerleave', start);
    track.addEventListener('touchstart', stop, { passive: true });
    document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else start(); });
    start();
  }

  /* Produto: galeria com miniaturas, lupa ao passar o mouse e foto ampliada. */
  var gallery = $('[data-gallery]');
  if (gallery) {
    var slides = $$('[data-slide]', gallery);
    var thumbs = $$('[data-thumb]', gallery);
    var stage = $('[data-zoom]', gallery);
    var dialog = $('[data-zoom-dialog]');
    var showSlide = function (i) {
      slides.forEach(function (s, n) { s.classList.toggle('is-on', n === i); });
      thumbs.forEach(function (t, n) { t.classList.toggle('is-on', n === i); t.setAttribute('aria-pressed', n === i ? 'true' : 'false'); });
    };
    thumbs.forEach(function (t, i) { t.addEventListener('click', function () { showSlide(i); }); });
    var active = function () { return $('.slide.is-on img', gallery) || $('img', stage); };
    if (stage && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      stage.addEventListener('pointermove', function (e) {
        var r = stage.getBoundingClientRect();
        var img = active();
        if (!img) return;
        img.style.setProperty('--zx', ((e.clientX - r.left) / r.width * 100).toFixed(1) + '%');
        img.style.setProperty('--zy', ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%');
        stage.classList.add('is-zooming');
      });
      stage.addEventListener('pointerleave', function () { stage.classList.remove('is-zooming'); });
    }
    /* Deslizar no celular troca a foto. */
    if (stage && slides.length > 1) {
      var x0 = null;
      stage.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
      stage.addEventListener('touchend', function (e) {
        if (x0 == null) return;
        var dx = e.changedTouches[0].clientX - x0;
        x0 = null;
        if (Math.abs(dx) < 40) return;
        var i = slides.indexOf($('.slide.is-on', gallery));
        showSlide((i + (dx < 0 ? 1 : -1) + slides.length) % slides.length);
      });
    }
    var openZoom = function () {
      if (!dialog || !dialog.showModal) return;
      var img = active();
      var target = $('.zoom-stage img', dialog);
      if (img && target) {
        target.src = img.currentSrc || img.src;
        target.removeAttribute('srcset');
        target.alt = img.alt;
      }
      dialog.showModal();
    };
    var zoomBtn = $('[data-zoom-open]', gallery);
    if (zoomBtn) zoomBtn.addEventListener('click', function (e) { e.stopPropagation(); openZoom(); });
    if (stage) stage.addEventListener('click', function (e) { if (!e.target.closest('button')) openZoom(); });
    if (dialog) dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
  }

  /* Produto: numeração, quantidade e validação antes de enviar. */
  var buy = $('form.buy-box');
  if (buy) {
    var sizePrice = $('[data-size-price]', buy);
    buy.addEventListener('change', function (event) {
      var input = event.target;
      if (!input || input.name !== 'variante' || !input.checked) return;
      buy.classList.remove('needs-size');
      if (sizePrice) sizePrice.textContent = 'Numeração ' + input.value.split('|')[0] + ' selecionada · ' + brl(Number(input.getAttribute('data-cents')) || 0);
      var go = $('[data-buybar-go]');
      if (go) go.textContent = 'Comprar · nº ' + input.value.split('|')[0];
    });
    $$('[data-step]', buy).forEach(function (b) {
      b.addEventListener('click', function () {
        var field = $('input[name="quantidade"]', buy);
        var n = (Number(field.value) || 1) + Number(b.getAttribute('data-step'));
        field.value = String(Math.max(Number(field.min) || 1, Math.min(Number(field.max) || 10, n)));
      });
    });
    buy.addEventListener('invalid', function (e) {
      if (e.target && e.target.name === 'variante') {
        e.preventDefault();
        buy.classList.remove('needs-size');
        void buy.offsetWidth;
        buy.classList.add('needs-size');
        if (sizePrice) sizePrice.textContent = 'Escolha sua numeração para continuar.';
        var picker = $('.size-picker', buy);
        if (picker) picker.scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth', block: 'center' });
        toast('Escolha sua numeração antes de continuar.');
      }
    }, true);
    buy.addEventListener('submit', function (e) {
      var btn = e.submitter;
      if (btn) { btn.setAttribute('aria-busy', 'true'); setTimeout(function () { btn.disabled = true; }, 0); }
    });

    /* Barra de compra fixa no celular, quando o botão principal sai da tela. */
    var bar = $('[data-buybar]');
    var actions = $('.buy-actions', buy);
    if (bar && actions && 'IntersectionObserver' in window) {
      bar.hidden = false;
      new IntersectionObserver(function (entries) {
        var e = entries[0];
        bar.classList.toggle('is-on', mobile.matches && !e.isIntersecting && e.boundingClientRect.top < window.innerHeight);
      }).observe(actions);
      var goBtn = $('[data-buybar-go]', bar);
      if (goBtn) goBtn.addEventListener('click', function (e) {
        if (buy.querySelector('input[name="variante"]:checked')) { e.preventDefault(); buy.requestSubmit ? buy.requestSubmit($('button[value="carrinho"]', buy)) : buy.submit(); }
      });
    }
  }

  /* Contagem regressiva somente quando a campanha tem data real de término. */
  $$('[data-ends]').forEach(function (el) {
    var end = Date.parse(el.getAttribute('data-ends'));
    var out = $('[data-countdown]', el);
    if (!end || !out) return;
    var tick = function () {
      var s = Math.floor((end - Date.now()) / 1000);
      if (s <= 0) { el.hidden = true; return false; }
      var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
      var pad = function (n) { return n < 10 ? '0' + n : String(n); };
      out.textContent = (d ? d + 'd ' : '') + pad(h) + 'h ' + pad(m) + 'min ' + pad(sec) + 's';
      return true;
    };
    if (tick()) var iv = setInterval(function () { if (!tick()) clearInterval(iv); }, 1000);
  });

  /* Finalização: total e frete acompanham a opção escolhida. */
  var form = $('form.checkout-form[data-subtotal]');
  if (form) {
    var subtotal = Number(form.getAttribute('data-subtotal')) || 0;
    var discount = Number(form.getAttribute('data-discount')) || 0;
    var update = function () {
      var chosen = form.querySelector('input[name="frete"]:checked');
      if (!chosen) return;
      var cents = Number(chosen.getAttribute('data-cents')) || 0;
      $$('[data-checkout-total]').forEach(function (el) { el.textContent = brl(Math.max(0, subtotal - discount) + cents); });
      $$('[data-shipping-name]').forEach(function (el) { el.textContent = chosen.getAttribute('data-name'); });
      $$('[data-shipping-price]').forEach(function (el) { el.textContent = cents ? brl(cents) : 'Grátis'; });
    };
    form.addEventListener('change', function (event) { if (event.target && event.target.name === 'frete') update(); });
    update();

    /* CEP: preenche rua, bairro, cidade e estado (consulta feita pelo servidor da loja). */
    var cep = form.querySelector('input[name="cep"]');
    var last = '';
    var fill = function (name, value) {
      var field = form.querySelector('[name="' + name + '"]');
      if (field && value && !field.value) field.value = value;
    };
    var lookup = function () {
      var digits = cep.value.replace(/\D/g, '');
      if (digits.length !== 8 || digits === last) return;
      last = digits;
      cep.setAttribute('aria-busy', 'true');
      fetch('/cep/' + digits, { headers: { Accept: 'application/json' } })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (data) {
          if (!data) return;
          fill('rua', data.rua); fill('bairro', data.bairro); fill('cidade', data.cidade); fill('uf', data.uf);
          var next = form.querySelector('[name="numero"]');
          if (next && !next.value && data.rua) next.focus();
        })
        .catch(function () { /* sem CEP automático: o cliente digita */ })
        .then(function () { cep.removeAttribute('aria-busy'); });
    };
    if (cep) { cep.addEventListener('input', lookup); cep.addEventListener('change', lookup); }

    /* Cupom: Enter no campo do cupom aplica o cupom (em vez de enviar o pedido). */
    var cupom = form.querySelector('input[name="cupom"]:not([type="hidden"])');
    var aplicar = form.querySelector('button[name="acao"][value="cupom"]');
    if (cupom && aplicar) {
      cupom.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') { event.preventDefault(); aplicar.click(); }
      });
    }
    /* Evita pedido duplicado por clique duplo. */
    form.addEventListener('submit', function (e) {
      var btn = e.submitter;
      if (btn && btn.value !== 'cupom') setTimeout(function () { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }, 0);
    });
  }

  /* Carrinho: botões − / + enviam a nova quantidade. */
  $$('form.qty-form').forEach(function (f) {
    $$('[data-step]', f).forEach(function (b) {
      b.addEventListener('click', function () {
        var field = $('input[name="quantidade"]', f);
        var n = (Number(field.value) || 1) + Number(b.getAttribute('data-step'));
        field.value = String(Math.max(0, Math.min(Number(field.max) || 10, n)));
        f.requestSubmit ? f.requestSubmit() : f.submit();
      });
    });
  });

  /* Retorno do carrinho (?adicionado=1) vira aviso. */
  var params = new URLSearchParams(window.location.search);
  if (params.get('adicionado') === '1') toast('Chuteira adicionada ao carrinho.');
})();
