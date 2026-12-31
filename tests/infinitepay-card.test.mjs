import test from 'node:test';
import assert from 'node:assert/strict';
import { infinitePaySettings, infinitePayRef, createInfinitePayCardClient } from '../server/infinitepay-card.mjs';
import { pagBankSettings } from '../server/pagbank-card.mjs';
import { cardInstallments } from '../server/parcelas.mjs';

const env = { APP_ORIGIN: 'https://www.sportschuteiras.com', INFINITEPAY_API_KEY: 'inchk_abcdefgh', INFINITEPAY_HANDLE: '$minha-loja', CARTAO_PROVEDOR: 'infinitepay' };
const id = '11111111-1111-4111-8111-111111111111';

test('configuração: só liga com o provedor escolhido, a chave e a InfiniteTag', async () => {
  assert.deepEqual(infinitePaySettings(env), { apiKey: 'inchk_abcdefgh', handle: 'minha-loja', origin: env.APP_ORIGIN });
  assert.equal(infinitePaySettings({ ...env, CARTAO_PROVEDOR: '' }).desligado, true);
  assert.equal(infinitePaySettings({ ...env, CARTAO_PROVEDOR: 'mercadopago' }, { exigirProvedor: false }).handle, 'minha-loja');
  assert.match(infinitePaySettings({ ...env, INFINITEPAY_API_KEY: '' }).error, /falta INFINITEPAY_API_KEY/);
  assert.match(infinitePaySettings({ ...env, INFINITEPAY_API_KEY: 'abc' }).error, /inválida/);
  assert.match(infinitePaySettings({ ...env, INFINITEPAY_HANDLE: '' }).error, /falta INFINITEPAY_HANDLE/);
  assert.equal(pagBankSettings(env).desligado, true, 'o PagBank não acusa erro com outro provedor');
  const p = cardInstallments({ ...env, MERCADOPAGO_PUBLIC_KEY: 'TEST-x' });
  assert.deepEqual([p.max, await p.quote(1000)], [12, null], 'sem consulta de taxas: não mostra parcela de outro provedor');
});

test('códigos da venda: formato conferido antes de qualquer consulta', () => {
  assert.deepEqual(infinitePayRef({ order_nsu: id, invoice_slug: 'a', transaction_nsu: 'b' }), { orderId: id, slug: 'a', nsu: 'b' });
  for (const x of [{}, null, { order_nsu: id, slug: 'a/b', transaction_nsu: 'b' }, { order_nsu: 'avulso', slug: 'a', transaction_nsu: 'b' }, { order_nsu: id, slug: ['a', 'b'], transaction_nsu: 'b' }]) assert.equal(infinitePayRef(x), null);
});

test('link: cupom vira uma linha com o total certo; link fora da InfinitePay e pagamento menor não passam', async () => {
  let body, resposta = { url: 'https://evil.example/x' };
  const c = createInfinitePayCardClient({ ...infinitePaySettings(env), fetchImpl: async (_, o) => { body = JSON.parse(o.body); return { ok: true, status: 200, json: async () => resposta }; } });
  const r = await c.createCheckout({ order: { id, order_number: '9', total_cents: 900, shipping_cents: 0 }, items: [{ name: 'Chuteira', quantity: 1, unit_price_cents: 1000 }], buyer: {}, returnUrl: env.APP_ORIGIN });
  assert.deepEqual([body.items.length, body.items[0].price, r.checkoutUrl], [1, 900, null]);
  resposta = { success: true, paid: true, amount: 900, paid_amount: 800, capture_method: 'credit_card' };
  assert.equal((await c.checkPayment({ orderId: id, slug: 'a', nsu: 'b' })).amountCents, 800);
  resposta = { success: true, paid: false };
  assert.equal(await c.checkPayment({ orderId: id, slug: 'a', nsu: 'b' }), null);
});
