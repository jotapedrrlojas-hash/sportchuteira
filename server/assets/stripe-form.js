// Formulário incorporado da Stripe (Checkout Form SDK, Stripe.js Dahlia carregado de js.stripe.com).
// A chave publicável (data-stripe-key) e o endereço da sessão do pedido (data-endpoint) vêm do HTML,
// sem script inline, por causa da CSP.
(async () => {
  const box = document.getElementById('checkout-form');
  const erro = document.querySelector('[data-stripe-erro]');
  const falhar = (e) => { console.error('Stripe:', e); if (erro) erro.hidden = false; };
  if (!box || typeof Stripe !== 'function') return falhar('Stripe.js não carregou');
  try {
    // Formulário em português (Stripe.js e sessão com locale pt-BR).
    const stripe = Stripe(box.dataset.stripeKey, { locale: 'pt-BR' });
    const appearance = {
      theme: 'stripe',
      labels: 'auto',
      inputs: 'spaced',
      variables: {
        borderRadius: '4px',
        colorBackground: '#ffffff',
        colorDanger: '#df1b41',
        colorPrimary: '#0570de',
        colorSuccess: '#00c853',
        colorText: '#30313d',
        // 'default' virava fonte serifada no Safari do iPhone; usamos a fonte do sistema, a mesma família da loja.
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        fontSizeBase: '16px',
        spacingUnit: '4px',
      },
    };
    // A sessão já foi criada pelo servidor com o total do pedido; aqui só buscamos o client_secret dela.
    const clientSecret = fetch(box.dataset.endpoint, { method: 'POST', credentials: 'same-origin' })
      .then((response) => { if (!response.ok) throw new Error('HTTP ' + response.status); return response.json(); })
      .then((json) => json.client_secret);
    clientSecret.catch(falhar);
    const checkout = stripe.initCheckoutFormSdk({ clientSecret, appearance });
    const form = checkout.createForm({ layout: 'expanded' });
    form.mount('#checkout-form');

    const loadActionsResult = await checkout.loadActions();
    if (loadActionsResult.type === 'success') {
      form.on('confirm', async (event) => {
        try {
          await loadActionsResult.actions.confirm({ formConfirmEvent: event });
        } catch (error) {
          console.error('Payment confirmation error:', error);
        }
      });
    } else {
      falhar(loadActionsResult.error ?? loadActionsResult);
    }
  } catch (e) { falhar(e); }
})();
