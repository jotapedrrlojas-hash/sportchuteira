// Confirmação do cartão com o banco (3DS 2.0). A tela do desafio é um iframe do Mercado Pago; a loja nunca vê o que é digitado nela.
// O aviso do iframe só diz que o cliente terminou: quem decide se foi pago é o servidor, relendo a order no Mercado Pago.
// https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-management/integrate-3ds
(function () {
  var box = document.querySelector('[data-mp-3ds]');
  if (!box) return;
  var aviso = box.querySelector('[data-3ds-aviso]');
  var frame = box.querySelector('iframe');
  var terminou = false, consultando = false, timer = null;
  function agendar(ms) { clearTimeout(timer); timer = setTimeout(consultar, ms); }
  function consultar() {
    if (consultando) return;
    consultando = true;
    fetch(box.dataset.endpoint, { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        consultando = false;
        if (j && j.status !== 'desafio') return window.location.reload();
        agendar(terminou ? 4000 : 10000);
      })
      .catch(function () { consultando = false; agendar(10000); });
  }
  window.addEventListener('message', function (e) {
    if (!/^https:\/\/([a-z0-9-]+\.)*mercadopago\.com(\.br)?$/.test(e.origin) || !e.data || e.data.status !== 'COMPLETE') return;
    terminou = true;
    if (frame) frame.hidden = true;
    if (aviso) aviso.hidden = false;
    agendar(1500);
  });
  agendar(10000);
})();
