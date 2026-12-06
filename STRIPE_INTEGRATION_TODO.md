# Integração Stripe Checkout — pendências

Esta é a fonte única do que falta para colocar o pagamento com cartão (Stripe) em uso.

> **Situação atual:** o cartão aparece no checkout como segunda opção, ao lado do Pix, **somente** quando
> `STRIPE_SECRET_KEY` e `STRIPE_PUBLISHABLE_KEY` estão configuradas (e o checkout Pix já está ligado).
> O valor cobrado é **o total do pedido gravado no banco** (itens + promoções + cupom + frete). O navegador nunca informa valor.
> Ainda **não foi testado contra a API real da Stripe** — só com uma Stripe simulada nos testes automáticos.

## Valores a substituir

Não há placeholders no código. O que precisa ser preenchido são as variáveis de ambiente (ver "Configuração").

**Arquivos com os parâmetros de exemplo do Checkout Studio que foram adaptados à loja:**
- [server/stripe-checkout.mjs](server/stripe-checkout.mjs) (`orderSessionParams`)

| Campo | Valor na loja | Observação |
|-------|---------------|------------|
| mode | `payment` | Cobrança única por pedido. Assinatura (`subscription`) não se aplica a chuteiras; se um dia usar, inclua `payment_method_collection: "always"`. |
| return_url | `${APP_ORIGIN}/pedido/{id}?session_id={CHECKOUT_SESSION_ID}` | Volta para a página do pedido, que consulta a sessão na Stripe e mostra a situação real. |
| line_items | 1 linha `price_data` em BRL com `unit_amount = orders.total_cents` | Nome "Pedido nº X — SportsChuteiras" e descrição com os itens pagos. Uma linha só porque a Stripe não aceita itens negativos (descontos) e o banco já somou tudo. Brindes (R$ 0) não aparecem. |

## Parâmetros configurados

Estes parâmetros vieram do Checkout Studio e já estão corretos.

**Arquivos com estes parâmetros:**
- [server/stripe-checkout.mjs](server/stripe-checkout.mjs)

| Parâmetro | Valor |
|-----------|-------|
| ui_mode | form |
| billing_address_collection | auto |
| phone_number_collection | { enabled: false } |
| automatic_tax | { enabled: false } |
| payment_method_collection | always (só quando `mode` = `subscription`; não usado) |
| submit_type | auto |
| name_collection | { individual: { enabled: true } } |
| integration_identifier | custom_embedded_web_0002 |

Também enviados: `client_reference_id` e `metadata.order_id` / `order_number` (sessão e PaymentIntent), `customer_email` e `expires_at` (31 min; mínimo da Stripe é 30).

Aparência do formulário ([server/assets/stripe-form.js](server/assets/stripe-form.js)): tema `stripe`, rótulos `auto`, campos `spaced`, cor primária `#0570de`, borda 4px.

## Configuração

1. **Dependência:** `stripe` 23.2.0 (SDK oficial; API `2026-11-18.endive`, posterior à Dahlia) já está no `package.json`. Rode `npm ci`.
2. **Variáveis de ambiente** (Vercel → Settings → Environment Variables, e `.env` local — ver [.env.example](.env.example)):
   - `STRIPE_SECRET_KEY` — `sk_test_...` / `sk_live_...`. **Somente no servidor.** Prefira uma chave restrita (`rk_...`) com escrita em Checkout Sessions e leitura em PaymentIntents/Charges.
   - `STRIPE_PUBLISHABLE_KEY` — `pk_test_...` / `pk_live_...`. Vai para o navegador.
   - `STRIPE_WEBHOOK_SECRET` — `whsec_...`, do endpoint de webhook (passo 3).
   - Secret e publishable precisam ser do mesmo modo (test ou live); senão o cartão não liga e o log mostra o motivo.
3. **Webhook** (Dashboard → Developers → Webhooks → Add endpoint):
   - URL: `https://www.sportschuteiras.com/webhooks/stripe`
   - Eventos: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`
   - Copie o "Signing secret" para `STRIPE_WEBHOOK_SECRET`.
   - Sem webhook o pedido só é confirmado quando o cliente volta/abre a página do pedido.
4. No Dashboard, confirme que a conta aceita **BRL** e cartões.
5. Nunca coloque chaves no código nem as envie por chat/e-mail. Ver https://docs.stripe.com/keys-best-practices.

## Estrutura

```
server/stripe-checkout.mjs      Configuração, parâmetros da sessão, cliente (criar/consultar sessão) e webhook POST /webhooks/stripe
server/assets/stripe-form.js    Formulário incorporado (Checkout Form SDK), servido em /assets/stripe-form.js
server/loja-checkout.mjs        Opção "Cartão" no checkout, ensureCard, POST /pedido/:id/cartao, página do pedido
server/storefront.mjs           CSP liberando js.stripe.com / api.stripe.com só na página com o formulário
server/pix-state.mjs            Regra de confirmação aceita método "card" apenas para o provedor stripe
server/app.mjs                  Liga cartão e webhook quando as chaves existem
tests/stripe-checkout.test.mjs  Testes unitários (configuração, parâmetros, leitura da sessão)
tests/loja-checkout.test.mjs    Testes do fluxo completo com Stripe simulada
```

## Como funciona

1. No checkout (`/finalizar`) o cliente escolhe **Pix** ou **Cartão de crédito**.
2. Com cartão, a loja monta o pedido normalmente (preços, promoções, brindes, cupom e frete calculados no banco) e, com o pedido travado, cria **uma** Checkout Session com `unit_amount = total do pedido`. Se a Stripe devolver valor ou moeda diferente, a cobrança não é registrada.
3. A sessão é gravada em `sports.payments` (`provider = 'stripe'`, `provider_charge_id = cs_...`, validade da sessão). Reenviar o formulário não cria outra sessão.
4. A página `/pedido/:id` carrega Stripe.js direto de `https://js.stripe.com/dahlia/stripe.js` (exigência PCI) e `stripe-form.js` pede o `client_secret` em `POST /pedido/:id/cartao` (mesma origem, mesmo navegador do pedido, pedido aguardando pagamento). O cartão é digitado no iframe da Stripe e nunca passa pela loja.
5. Ao confirmar, a Stripe volta para a página do pedido. A confirmação acontece pelo webhook assinado **e** pela própria página do pedido; nos dois casos a loja **reconsulta a sessão na Stripe** e passa pelo mesmo `applyVerifiedCharge` do Pix (confere pedido, valor, moeda e prazo; confirma o pedido e baixa o estoque uma única vez).
6. Sessão expirada → o pedido mostra "Pagamento não disponível" e o botão **Refazer pedido**.

## Cartões de teste

Com chaves **de teste** (qualquer data futura, qualquer CVC):
- `4242 4242 4242 4242` — aprovado
- `4000 0025 0000 3155` — exige autenticação 3D Secure
- `4000 0000 0000 9995` — recusado (saldo insuficiente)
- Lista completa: https://docs.stripe.com/testing

Para testar o webhook localmente: `stripe listen --forward-to localhost:3030/webhooks/stripe` (Stripe CLI) e use o `whsec_` que ele mostra.

## Próximos passos

1. **Teste real em modo de teste:** configurar as chaves de teste, fazer um pedido com 2–3 chuteiras e conferir no Dashboard que o valor da sessão é igual ao total do pedido; testar aprovado, 3D Secure e recusado.
2. **Reembolsos:** não são automáticos. Reembolsar pelo Dashboard da Stripe e cancelar o pedido no painel; o evento `charge.refunded` ainda não é tratado.
3. **Painel administrativo:** mostrar "Cartão (Stripe)" e o `cs_...` no detalhe do pedido para conciliação (hoje aparece só o provedor gravado).
4. **Parcelamento:** cartões brasileiros parcelados exigem configuração específica na Stripe; ainda não habilitado.
5. **Pagamento expirado:** hoje o cliente refaz o pedido; avaliar um botão "gerar novo pagamento" no mesmo pedido.

## Recursos

- Suporte Stripe: https://support.stripe.com
- Stripe MCP: https://docs.stripe.com/mcp
