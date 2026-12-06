/* SportsChuteiras — comportamentos de tela (sem rastreamento, sem dados enviados a terceiros). */
(function () {
  'use strict';

  /* Catálogo: no celular os filtros começam fechados, a não ser que algum esteja em uso. */
  var panel = document.querySelector('.filter-panel[data-collapse-mobile]');
  if (panel && window.matchMedia('(max-width: 899px)').matches && panel.getAttribute('data-active-filters') !== '1') {
    panel.removeAttribute('open');
  }

  /* Finalização: total e frete acompanham a opção escolhida. */
  var brl = function (cents) {
    return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  };
  /* Produto: mostra o preço da numeração escolhida (o servidor recalcula no carrinho). */
  var buy = document.querySelector('form.buy-box');
  var sizePrice = buy && buy.querySelector('[data-size-price]');
  if (sizePrice) {
    buy.addEventListener('change', function (event) {
      var input = event.target;
      if (!input || input.name !== 'variante' || !input.checked) return;
      sizePrice.textContent = 'Numeração ' + input.value.split('|')[0] + ': ' + brl(Number(input.getAttribute('data-cents')) || 0);
    });
  }

  var form = document.querySelector('form.checkout-form[data-subtotal]');
  if (form) {
    var subtotal = Number(form.getAttribute('data-subtotal')) || 0;
    var update = function () {
      var chosen = form.querySelector('input[name="frete"]:checked');
      if (!chosen) return;
      var cents = Number(chosen.getAttribute('data-cents')) || 0;
      document.querySelectorAll('[data-checkout-total]').forEach(function (el) { el.textContent = brl(subtotal + cents); });
      document.querySelectorAll('[data-shipping-name]').forEach(function (el) { el.textContent = chosen.getAttribute('data-name'); });
      document.querySelectorAll('[data-shipping-price]').forEach(function (el) { el.textContent = cents ? brl(cents) : 'Grátis'; });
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
  }
})();
