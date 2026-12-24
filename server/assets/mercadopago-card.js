// Card Payment Brick do Mercado Pago (SDK carregado de sdk.mercadopago.com).
// Chave pública, valor exibido, e-mail e endereço de envio vêm do HTML (data-*), sem script inline, por causa da CSP.
// O servidor ignora o valor do navegador e cobra o total gravado do pedido.
(async () => {
  const box = document.getElementById('mp-card');
  const erro = document.querySelector('[data-mp-erro]');
  const mostrar = (texto) => { if (erro) { erro.textContent = texto; erro.hidden = !texto; } };
  if (!box) return;
  if (typeof MercadoPago !== 'function') return mostrar('Não foi possível carregar o pagamento com cartão. Atualize a página ou fale com o atendimento.');
  try {
    const mp = new MercadoPago(box.dataset.mpKey, { locale: 'pt-BR',
      // Sem o nonce, a CSP da loja bloqueia o script do antifraude e o Device ID não é criado.
      ...(box.dataset.mpNonce ? { deviceProfileCspNonce: box.dataset.mpNonce } : {}) });
    await mp.bricks().create('cardPayment', 'mp-card', {
      initialization: {
        amount: Number(box.dataset.amount),
        ...(box.dataset.email ? { payer: { email: box.dataset.email } } : {}),
      },
      customization: {
        paymentMethods: { maxInstallments: Number(box.dataset.max) || 12, types: { excluded: ['debit_card'] } },
        visual: { style: { theme: 'default', customVariables: { baseColor: '#111416', borderRadiusMedium: '8px' } } },
      },
      callbacks: {
        onReady: () => {},
        onError: (e) => { console.error('Mercado Pago:', e); },
        onSubmit: (dados) => new Promise((resolve, reject) => {
          mostrar('');
          // Device ID do dispositivo (o security.js do Mercado Pago o cria nesta variável): ajuda o antifraude a aprovar pagamentos legítimos.
          var deviceId = window.MP_DEVICE_SESSION_ID;
          var corpo = (deviceId && typeof deviceId === 'string') ? Object.assign({}, dados, { deviceId: deviceId }) : dados;
          fetch(box.dataset.endpoint, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(corpo),
          })
            .then((r) => r.json().catch(() => ({})).then((json) => ({ ok: r.ok, json })))
            .then(({ ok, json }) => {
              if (ok && ['aprovado', 'em_analise', 'processado'].includes(json.status)) {
                resolve();
                window.location.reload();
              } else {
                mostrar(json.erro || 'O pagamento não foi aprovado. Tente outro cartão ou pague com Pix.');
                reject(new Error(json.status || 'recusado'));
              }
            })
            .catch((e) => { mostrar('Falha de conexão. Confira sua internet e tente de novo.'); reject(e); });
        }),
      },
    });
  } catch (e) {
    console.error('Mercado Pago:', e);
    mostrar('Não foi possível carregar o pagamento com cartão. Atualize a página ou fale com o atendimento.');
  }
})();
