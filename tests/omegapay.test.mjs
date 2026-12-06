import test from 'node:test';
import assert from 'node:assert/strict';
import { createOmegaPayClient, buildReceiveBody, OMEGAPAY_MAX_CENTS } from '../server/omegapay.mjs';

const customer = { name: 'Cliente Teste', email: 'c@example.test', document: '529.982.247-25', phone: '(11) 90000-0000' };
const keys = { publicKey: 'pk_' + 'p'.repeat(30), secretKey: 'sk_' + 's'.repeat(30) };
const reply = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });

test('body: reais, limit of R$ 200 and products only when they add up', () => {
  assert.equal(OMEGAPAY_MAX_CENTS, 20000);
  const body = buildReceiveBody({ amountCents: 17900, reference: 'ord_abc123', customer, shippingCents: 3000,
    items: [{ id: 'SC-1', name: 'Chuteira', quantity: 1, unitCents: 14900 }], callbackUrl: 'https://loja.example/webhooks/omegapay/x' });
  assert.equal(body.amount, 179);
  assert.equal(body.shippingFee, 30);
  assert.deepEqual(body.client, { name: 'Cliente Teste', email: 'c@example.test', phone: '11900000000', document: '52998224725' });
  const loose = buildReceiveBody({ amountCents: 17900, reference: 'ord_abc123', customer, shippingCents: 0, items: [{ id: 'a', name: 'b', quantity: 1, unitCents: 100 }] });
  assert.equal(loose.products, undefined, 'mismatching items are not sent');
  assert.throws(() => buildReceiveBody({ amountCents: 20001, reference: 'ord_abc123', customer }), /AMOUNT_ABOVE_LIMIT/);
  assert.throws(() => buildReceiveBody({ amountCents: 100, reference: 'ord_abc123', customer, callbackUrl: 'http://x.test/' }), /CALLBACK_MUST_BE_HTTPS/);
});

test('client: needs both keys; maps errors, refusals and statuses', async () => {
  assert.equal(createOmegaPayClient({ publicKey: keys.publicKey }), null);
  const input = { amountCents: 14900, reference: 'ord_abc123', customer };
  const bad = createOmegaPayClient({ ...keys, fetchImpl: reply(400, { statusCode: 400, errorCode: 'GATEWAY_INVALID_DATA', message: 'Dados inválidos de c@example.test 12345678909' }) });
  await assert.rejects(bad.createPix(input), (e) => e.code === 'GATEWAY_INVALID_DATA' && !e.retryable && !/example|12345678909/.test(e.detail));
  const refused = createOmegaPayClient({ ...keys, fetchImpl: reply(200, { transactionId: 'x1', status: 'REJECTED', pix: { code: '' } }) });
  await assert.rejects(refused.createPix(input), /CHARGE_REJECTED/);
  const busy = createOmegaPayClient({ ...keys, fetchImpl: reply(429, { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'polling' } }) });
  await assert.rejects(busy.findByReference('ord_abc123'), (e) => e.code === 'TOO_MANY_REQUESTS' && e.retryable);
  const row = { id: 'x1', clientIdentifier: 'ord_abc123', currency: 'BRL', amount: 147.5, chargeAmount: 149, status: 'COMPLETED', paymentMethod: 'PIX', payedAt: '2026-12-06T13:04:00Z' };
  const ok = createOmegaPayClient({ ...keys, fetchImpl: reply(200, row) });
  const charge = await ok.findByReference('ord_abc123');
  assert.deepEqual([charge.provider, charge.chargeId, charge.orderId, charge.amountCents, charge.status, charge.paidAt],
    ['omegapay', 'x1', 'ord_abc123', 14900, 'paid', '2026-12-06T13:04:00.000Z'], 'amount the buyer paid (chargeAmount), in cents');
  const back = createOmegaPayClient({ ...keys, fetchImpl: reply(200, { ...row, status: 'CHARGED_BACK' }) });
  assert.equal((await back.getCharge('x1')).status, 'unknown:CHARGED_BACK');
});
