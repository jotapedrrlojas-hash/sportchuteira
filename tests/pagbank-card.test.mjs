import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pagBankSettings, checkoutSnapshot, validPagBankSignature, createPagBankCardClient } from '../server/pagbank-card.mjs';
import { cardInstallments, maxInstallments } from '../server/parcelas.mjs';
import { integrationStatus } from '../server/integracoes.mjs';

const T = 'T'.repeat(40), APP_ORIGIN = 'https://www.sportschuteiras.com';

test('configuração: só liga com CARTAO_PROVEDOR=pagbank e token; sandbox nunca na loja publicada', () => {
  assert.equal(pagBankSettings({ APP_ORIGIN, PAGBANK_TOKEN: T }).desligado, true);
  assert.equal(pagBankSettings({ APP_ORIGIN, PAGBANK_TOKEN: T }, { exigirProvedor: false }).token, T);
  assert.deepEqual(pagBankSettings({ APP_ORIGIN, PAGBANK_TOKEN: T, CARTAO_PROVEDOR: 'pagbank' }), { token: T, ambiente: 'producao', origin: APP_ORIGIN });
  assert.match(pagBankSettings({ APP_ORIGIN, CARTAO_PROVEDOR: 'pagbank' }).error, /falta PAGBANK_TOKEN/);
  const sb = { PAGBANK_AMBIENTE: 'sandbox', PAGBANK_TOKEN_SANDBOX: T, CARTAO_PROVEDOR: 'pagbank' };
  assert.match(pagBankSettings({ ...sb, APP_ORIGIN }).error, /não é aceito/);
  assert.match(pagBankSettings({ ...sb, APP_ORIGIN: 'https://x.vercel.app', VERCEL_ENV: 'production' }).error, /não é aceito/);
  assert.equal(pagBankSettings({ ...sb, APP_ORIGIN: 'http://127.0.0.1:3191' }).ambiente, 'sandbox');
  assert.equal(maxInstallments({ APP_ORIGIN, PAGBANK_TOKEN: T, CARTAO_PROVEDOR: 'pagbank', CARTAO_MAX_PARCELAS: '18' }), 12);
  assert.equal(cardInstallments({ APP_ORIGIN }).enabled, false);
  const st = integrationStatus({ mercadopago: { publicKey: 'TEST-x', webhookSecret: 's' }, pagbank: { error: 'falta PAGBANK_TOKEN' } });
  const cartao = JSON.stringify(st);
  assert.match(cartao, /Troca para o PagBank não aplicada: falta PAGBANK_TOKEN/);
});

test('assinatura do aviso: SHA-256 de token-corpo', () => {
  const rawBody = Buffer.from('{"a":"ç"}'), signature = createHash('sha256').update(`${T}-{"a":"ç"}`).digest('hex');
  assert.ok(validPagBankSignature({ token: T, signature, rawBody }));
  assert.ok(!validPagBankSignature({ token: T, signature, rawBody: Buffer.from('{}') }));
  assert.ok(!validPagBankSignature({ token: T, signature: 'x', rawBody }));
});

test('situações: vencido, encerrado, estorno total com juros e estorno parcial', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  const k = (over) => ({ id: 'CHEC_1', reference_id: 'p', status: 'ACTIVE', expiration_date: '2026-12-28T13:00:00Z', items: [{ quantity: 1, unit_amount: 1000 }], links: [{ rel: 'PAY', href: 'https://evil.example/pagamento' }], ...over });
  const cob = (over) => [{ reference_id: 'p', charges: [{ status: 'CANCELED', paid_at: '2026-12-28T11:00:00Z', amount: { value: 1100, currency: 'BRL', fees: { buyer: { interest: { total: 100 } } }, summary: { refunded: 1100 } }, ...over }] }];
  assert.deepEqual([checkoutSnapshot(k(), [], now).status, checkoutSnapshot(k(), [], now).checkoutUrl], ['pending', null], 'link fora do PagBank não é usado');
  assert.equal(checkoutSnapshot(k({ expiration_date: '2026-12-28T11:00:00Z' }), [], now).status, 'expired');
  assert.equal(checkoutSnapshot(k({ status: 'INACTIVE' }), [], now).status, 'cancelled');
  const total = checkoutSnapshot(k({ status: 'INACTIVE' }), cob(), now);
  assert.deepEqual([total.status, total.amountCents, total.refundedAmountCents], ['refunded', 1000, 1000]);
  const parcial = checkoutSnapshot(k({ status: 'INACTIVE' }), cob({ amount: { value: 1100, currency: 'BRL', summary: { refunded: 300 } } }), now);
  assert.notEqual(parcial.refundedAmountCents, 1000);
  assert.equal(checkoutSnapshot(k(), [{ reference_id: 'outro', charges: cob({ status: 'PAID' })[0].charges }], now).status, 'pending', 'order de outra referência não conta');
});

test('checkout: telefone fixo, nome simples e e-mail longo não vão; o cliente completa na página; erro não leva dados ao log', async () => {
  let body;
  const c = createPagBankCardClient({ token: T, origin: APP_ORIGIN, fetchImpl: async (_, o) => { body = JSON.parse(o.body); return { ok: false, status: 400, json: async () => ({ error_messages: [{ error: 'invalid', description: 'maria@x.com', parameter_name: 'customer.email' }] }) }; } });
  await assert.rejects(c.createCheckout({ order: { id: 'p', order_number: '9', total_cents: 900, shipping_cents: 0 }, items: [{ sku: 'a', name: 'Chuteira', quantity: 1, unit_price_cents: 1000 }],
    buyer: { name: 'Maria', phone: '1133334444', email: 'a'.repeat(60) + '@x.com' }, returnUrl: APP_ORIGIN }), (e) => e.code === 'PAGBANK_HTTP_400' && e.detail === 'invalid customer.email');
  assert.deepEqual([body.customer, body.customer_modifiable, body.discount_amount], [undefined, true, 100]);
});
