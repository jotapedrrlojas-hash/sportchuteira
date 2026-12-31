/* Área do cliente: melhora as telas de /minha-conta. Tudo funciona sem este arquivo. */
(function () {
  'use strict';
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* Envio: confirma o que não tem volta, mostra que está carregando e evita enviar duas vezes. */
  $$('form[data-conta-form]').forEach(function (f) {
    f.addEventListener('submit', function (e) {
      var pergunta = f.getAttribute('data-confirmar');
      if (f.getAttribute('aria-busy') === 'true' || (pergunta && !window.confirm(pergunta))) { e.preventDefault(); return; }
      f.setAttribute('aria-busy', 'true');
      var b = f.querySelector('button:not([type="button"])');
      if (b) b.classList.add('is-enviando');
    });
  });
  // Voltar no navegador pode trazer a página como estava: libera os botões.
  window.addEventListener('pageshow', function () {
    $$('form[aria-busy]').forEach(function (f) { f.removeAttribute('aria-busy'); $$('.is-enviando', f).forEach(function (b) { b.classList.remove('is-enviando'); }); });
  });

  /* Código: aceita colar com espaços, preenche pelo teclado do celular e entra sozinho com os 6 números. */
  $$('form[data-conta-codigo]').forEach(function (f) {
    var campo = f.querySelector('input[name="codigo"]');
    var enviado = '';
    campo.addEventListener('input', function () {
      var n = campo.value.replace(/\D/g, '').slice(0, 6);
      if (campo.value !== n) campo.value = n;
      if (n.length === 6 && n !== enviado) { enviado = n; if (f.requestSubmit) f.requestSubmit(); else f.submit(); }
    });
  });

  /* Reenvio: contagem regressiva (o servidor também confere). */
  $$('[data-reenviar]').forEach(function (b) {
    var falta = parseInt(b.getAttribute('data-reenviar'), 10) || 0;
    var texto = b.textContent;
    var pintar = function () {
      b.disabled = falta > 0;
      b.textContent = falta > 0 ? texto + ' em ' + falta + ' s' : texto;
      if (falta-- > 0) setTimeout(pintar, 1000);
    };
    pintar();
  });

  /* Copiar o código de rastreio. */
  if (navigator.clipboard) $$('[data-copiar]').forEach(function (b) {
    b.hidden = false;
    b.addEventListener('click', function () {
      navigator.clipboard.writeText(b.getAttribute('data-copiar')).then(function () { b.textContent = 'Copiado'; setTimeout(function () { b.textContent = 'Copiar'; }, 2000); }).catch(function () {});
    });
  });

  /* CEP: completa rua, bairro, cidade e estado (a mesma consulta da finalização). O cliente pode corrigir. */
  $$('[data-conta-cep]').forEach(function (campo) {
    var ultimo = campo.value.replace(/\D/g, '');
    campo.addEventListener('input', function () {
      var n = campo.value.replace(/\D/g, '').slice(0, 8);
      if (n.length !== 8 || n === ultimo || !window.fetch) return;
      ultimo = n;
      campo.value = n.slice(0, 5) + '-' + n.slice(5);
      fetch('/cep/' + n, { headers: { Accept: 'application/json' } }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
        if (!d || ultimo !== n) return;
        ['rua', 'bairro', 'cidade', 'uf'].forEach(function (k) { if (d[k]) campo.form.elements[k].value = d[k]; });
        if (d.rua) campo.form.elements.numero.focus();
      }).catch(function () { /* sem consulta: o cliente digita */ });
    });
  });
})();
