// Card Payment Brick do Mercado Pago (SDK carregado de sdk.mercadopago.com).
// Chave pública, valor exibido, e-mail e endereço de envio vêm do HTML (data-*), sem script inline, por causa da CSP.
// O servidor ignora o valor do navegador e cobra o total gravado do pedido.
(async () => {
  // Device ID: o security.js carrega em paralelo. Quem paga muito rápido espera até 3 s por ele; bloqueado, o pagamento segue sem.
  const esperarDevice = async () => {
    for (let i = 0; i < 30 && !window.MP_DEVICE_SESSION_ID; i++) await new Promise((r) => setTimeout(r, 100));
    return window.MP_DEVICE_SESSION_ID;
  };
  const box = document.getElementById('mp-card');
  const erro = document.querySelector('[data-mp-erro]');
  const mostrar = (texto) => { if (erro) { erro.textContent = texto; erro.hidden = !texto; } };
  if (!box) return;
  // Preenchimento automático do celular: o valor entra no campo sem avisar o formulário ("Dado obrigatório" com o campo cheio),
  // e o CPF/CNPJ entra sem pontuação ("Formato inválido"). Aqui a loja avisa o formulário e recoloca a pontuação.
  const vistos = new WeakMap();
  box.addEventListener('input', (e) => vistos.set(e.target, e.target.value), true);
  const pontuar = (valor) => {
    const tipo = [...box.querySelectorAll('select')].map((x) => x.value).find((v) => v === 'CPF' || v === 'CNPJ');
    const n = valor.replace(/[\s./-]/g, '');
    if (tipo === 'CPF' && /^\d{11}$/.test(n)) return n.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
    if (tipo === 'CNPJ' && /^\d{14}$/.test(n)) return n.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
    return valor;
  };
  // Só a causa vai para o log da loja, nunca o que foi digitado.
  const registrar = (causa) => fetch(box.dataset.endpoint.replace(/pagar$/, 'erro'), { method: 'POST', credentials: 'same-origin', keepalive: true,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ causa: causa.slice(0, 60) }) }).catch(() => {});
  // Campo cheio com "Dado obrigatório" na tela: o formulário guardou o campo como vazio, mesmo que a loja tenha visto o preenchimento.
  const dadoComoVazio = (campo) => /Dado obrigatório/.test(((campo.name === 'DOCUMENT' && campo.closest('section')) || campo.parentElement).textContent);
  let registrado = false;
  const conferirCampos = () => {
    for (const campo of box.querySelectorAll('input[name="HOLDER_NAME"], input[name="DOCUMENT"]')) {
      const certo = campo.name === 'DOCUMENT' ? pontuar(campo.value) : campo.value;
      if (!certo.trim()) continue;
      const vazio = dadoComoVazio(campo);
      if (!vazio && certo === campo.value && vistos.get(campo) === certo) continue;
      if (vazio) {
        // Passa por vazio antes: sem mudança de valor, o formulário ignora o aviso.
        campo.value = '';
        campo.dispatchEvent(new Event('change', { bubbles: true }));
        if (!registrado) { registrado = true; registrar('campo_cheio_dado_como_vazio'); }
      }
      campo.value = certo;
      campo.dispatchEvent(new Event('input', { bubbles: true }));
      vistos.set(campo, campo.value);
    }
  };
  setInterval(conferirCampos, 400);
  box.addEventListener('click', conferirCampos, true); // antes de o formulário validar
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
        // O formulário do Mercado Pago só diz "Ocorreu um erro". Aqui o cliente sabe o que fazer e a loja registra a causa (sem dados do cartão).
        onError: (e) => {
          console.error('Mercado Pago:', e);
          var causa = String((e && e.cause) || 'sem_causa');
          if (/card_token_creation_failed/.test(causa)) {
            mostrar('O Mercado Pago não conseguiu validar este cartão. Nada foi cobrado. Confira os dados e tente de novo em alguns minutos, ou use outro cartão.');
          } else if (e && e.type === 'critical') {
            mostrar('O formulário do Mercado Pago teve um problema. Nada foi cobrado. Atualize a página e tente de novo.');
          } else return; // campo incompleto: o próprio formulário já aponta
          registrar(causa);
        },
        onSubmit: (dados) => new Promise((resolve, reject) => {
          mostrar('');
          // Device ID do dispositivo (o security.js do Mercado Pago o cria nesta variável): ajuda o antifraude a aprovar pagamentos legítimos.
          esperarDevice().then((deviceId) => fetch(box.dataset.endpoint, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(deviceId && typeof deviceId === 'string' ? Object.assign({}, dados, { deviceId: deviceId }) : dados),
          }))
            .then((r) => r.json().catch(() => ({})).then((json) => ({ ok: r.ok, json })))
            .then(({ ok, json }) => {
              if (ok && ['aprovado', 'em_analise', 'processado', 'desafio'].includes(json.status)) {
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
