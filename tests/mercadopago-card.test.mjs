import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import express from 'express';
import { createMercadoPagoWebhook, mercadoPagoSettings, paymentSnapshot, validWebhookSignature, rejectionMessage, createMercadoPagoCardClient, orderItems } from '../server/mercadopago-card.mjs';

// Valores fictícios no formato das credenciais (não são chaves reais).
const pk = 'APP_USR-00000000-0000-4000-8000-000000000000';
const at = 'APP_USR-1234567890123456-121210-' + '0'.repeat(32) + '-555000';

test('settings: needs both keys in the right format and takes the collector id from the token', () => {
  assert.match(mercadoPagoSettings({ APP_ORIGIN: 'https://x.test' }).error, /faltam/);
  assert.match(mercadoPagoSettings({ APP_ORIGIN: 'https://x.test', MERCADOPAGO_PUBLIC_KEY: pk, MERCADOPAGO_ACCESS_TOKEN: 'abc' }).error, /ACCESS_TOKEN/);
  assert.match(mercadoPagoSettings({ APP_ORIGIN: 'https://x.test', MERCADOPAGO_PUBLIC_KEY: 'TEST-' + pk.slice(8), MERCADOPAGO_ACCESS_TOKEN: at }).error, /tipos diferentes/);
  const ok = mercadoPagoSettings({ APP_ORIGIN: 'https://x.test/', MERCADOPAGO_PUBLIC_KEY: pk, MERCADOPAGO_ACCESS_TOKEN: at });
  assert.equal(ok.error, undefined);
  assert.equal(ok.collectorId, '555000');
  assert.equal(ok.pro, true, 'Checkout Pro é o padrão');
  const modo = (v) => mercadoPagoSettings({ APP_ORIGIN: 'https://x.test', MERCADOPAGO_PUBLIC_KEY: pk, MERCADOPAGO_ACCESS_TOKEN: at, MERCADOPAGO_CARTAO: v });
  assert.equal(modo('site').pro, false);
  assert.match(modo('outro').error, /MERCADOPAGO_CARTAO/);
  assert.equal(ok.origin, 'https://x.test');
});

test('snapshot: maps order statuses, cents and approval time', () => {
  const now = new Date('2026-12-06T13:05:00.000Z');
  const pay = (type, detail) => ({ payments: [{ status_detail: detail, payment_method: { id: 'master', type } }] });
  const s = paymentSnapshot({ id: 'ORDTST1', status: 'processed', status_detail: 'accredited', currency: 'BRL', total_amount: '449.90',
    external_reference: 'o1', user_id: '9', last_updated_date: '2026-12-06T13:04:00.000Z', transactions: pay('credit_card', 'accredited') }, now);
  assert.deepEqual([s.status, s.method, s.amountCents, s.paidAt, s.chargeId, s.collectorId], ['paid', 'card', 44990, '2026-12-06T13:04:00.000Z', 'ORDTST1', '9']);
  const failed = paymentSnapshot({ id: 'ORDTST2', status: 'failed', total_amount: '1.00', transactions: pay('credit_card', 'insufficient_amount') });
  assert.deepEqual([failed.status, failed.statusDetail], ['refused', 'insufficient_amount']);
  assert.equal(paymentSnapshot({ id: 'ORDTST3', status: 'action_required', total_amount: '1.00' }).status, 'pending');
  // Análise antifraude (order in_review, transação pending_review_manual): nem pago, nem recusado.
  const analise = paymentSnapshot({ id: 'ORDTST4', status: 'in_review', status_detail: 'in_review', total_amount: '1.00', transactions: pay('credit_card', 'pending_review_manual') });
  assert.deepEqual([analise.status, analise.statusDetail], ['pending', 'pending_review_manual']);
  assert.match(rejectionMessage('bad_filled_security_code'), /CVV/);
  assert.match(rejectionMessage('cc_rejected_insufficient_amount'), /limite/);
  // Antifraude do Mercado Pago não é recusa do banco; e motivo desconhecido não culpa o emissor.
  assert.match(rejectionMessage('high_risk'), /segurança do Mercado Pago/);
  assert.match(rejectionMessage('cc_rejected_high_risk'), /segurança do Mercado Pago/);
  assert.doesNotMatch(rejectionMessage('outro'), /emissor/);
});

test('createPayment: envia o Device ID no header X-meli-session-id (e não envia quando ausente)', async () => {
  const headersVistos = [];
  const fetchImpl = async (url, opts) => {
    headersVistos.push(opts.headers);
    return { ok: true, status: 201, json: async () => ({ id: 'ORDX', status: 'processed', status_detail: 'accredited',
      currency: 'BRL', total_amount: '149.00', external_reference: 'o1', user_id: '555000',
      transactions: { payments: [{ status_detail: 'accredited', payment_method: { id: 'master', type: 'credit_card' } }] } }) };
  };
  const client = createMercadoPagoCardClient({ accessToken: at, publicKey: pk, collectorId: '555000', fetchImpl });
  const form = { token: 'a'.repeat(32), payment_method_id: 'master', payment_type_id: 'credit_card', installments: 3,
    payer: { identification: { type: 'CPF', number: '12345678909' } } };
  const order = { id: 'o1', order_number: '1001', total_cents: 14900 };
  await client.createPayment({ order, items: [], buyer: { email: 'c@x.test' }, form, idempotencyKey: 'k1', deviceId: 'dev-ABC_123' });
  assert.equal(headersVistos[0]['X-meli-session-id'], 'dev-ABC_123');
  await client.createPayment({ order, items: [], buyer: { email: 'c@x.test' }, form, idempotencyKey: 'k2' });
  assert.equal(headersVistos[1]['X-meli-session-id'], undefined);
});

test('orderItems: a soma é sempre o total do pedido (frete como item, desconto no preço, sem brinde)', () => {
  const soma = (l) => l.reduce((s, i) => s + Math.round(Number(i.unit_price) * 100) * i.quantity, 0);
  const a = { sku: 'A', name: 'Chuteira', size: '40', quantity: 2, unit_price_cents: 14900 }, b = { sku: 'B', name: 'Meião', size: 'U', quantity: 3, unit_price_cents: 1999 };
  const brinde = { sku: 'G', name: 'Camisa', size: 'GG', quantity: 1, unit_price_cents: 0 };
  assert.deepEqual(orderItems({ items: [a, brinde], totalCents: 29800 }), [{ external_code: 'A', title: 'Chuteira nº 40', description: 'Chuteira, numeração 40', category_id: 'sports', quantity: 2, unit_price: '149.00' }]);
  assert.deepEqual(orderItems({ items: [a], shippingCents: 1990, totalCents: 31790 }).at(-1), { title: 'Frete', quantity: 1, unit_price: '19.90' });
  for (const [frete, desconto] of [[0, 1], [0, 2980], [1990, 3333], [1990, 35000], [0, 7]]) {
    const total = 29800 + 5997 + frete - desconto;
    const l = orderItems({ items: [a, b], shippingCents: frete, totalCents: total });
    assert.equal(soma(l), total);
    assert.equal(l.filter((i) => i.title !== 'Frete').reduce((s, i) => s + i.quantity, 0), 5);
  }
  // Não fecha a conta: segue sem itens em vez de ter o pagamento recusado.
  assert.deepEqual(orderItems({ items: [a], totalCents: 30000 }), []);
  assert.deepEqual(orderItems({ items: [], totalCents: 100 }), []);
});

test('createPayment: endereço completo no pagador e na entrega, nos limites da API', async () => {
  let body;
  const fetchImpl = async (url, opts) => { body = JSON.parse(opts.body); return { ok: true, status: 201, json: async () => ({ id: 'ORDX', status: 'processed', status_detail: 'accredited', currency: 'BRL', total_amount: '149.00', user_id: '555000' }) }; };
  const client = createMercadoPagoCardClient({ accessToken: at, publicKey: pk, collectorId: '555000', fetchImpl });
  const pagar = (address) => client.createPayment({ order: { id: 'o1', order_number: '1', total_cents: 14900 }, buyer: { email: 'c@x.test', address }, idempotencyKey: 'k', form: { token: 't', payment_method_id: 'visa', installments: 1 } });
  await pagar({ zipcode: '01310100', street: 'R'.repeat(150), number: '1000', complement: null, neighborhood: 'Bela Vista', city: 'São Paulo', state: 'SP' });
  assert.deepEqual(body.payer.address, { zip_code: '01310100', street_name: 'R'.repeat(100), street_number: '1000', neighborhood: 'Bela Vista', city: 'São Paulo', state: 'SP' });
  assert.deepEqual(body.shipment, { address: body.payer.address });
  assert.equal('items' in body, false);
  await pagar(null);
  assert.equal('shipment' in body || 'address' in body.payer, false);
});

test('settings and snapshot: 3DS can be switched off and only Mercado Pago pages are accepted as the bank screen', () => {
  const base = { APP_ORIGIN: 'https://x.test', MERCADOPAGO_PUBLIC_KEY: pk, MERCADOPAGO_ACCESS_TOKEN: at };
  assert.equal(mercadoPagoSettings(base).threeDs, true);
  assert.equal(mercadoPagoSettings({ ...base, MERCADOPAGO_3DS: 'desligado' }).threeDs, false);
  assert.match(mercadoPagoSettings({ ...base, MERCADOPAGO_3DS: 'sim' }).error, /MERCADOPAGO_3DS/);
  const snap = (url) => paymentSnapshot({ id: 'ORDTST1', status: 'action_required', status_detail: 'pending_challenge', total_amount: '1.00',
    transactions: { payments: [{ status_detail: 'pending_challenge', payment_method: { id: 'visa', type: 'credit_card', transaction_security: { url } } }] } });
  assert.equal(snap('https://www.mercadopago.com.br/auth/x?guest_token=1').challengeUrl, 'https://www.mercadopago.com.br/auth/x?guest_token=1');
  for (const url of ['http://www.mercadopago.com.br/x', 'https://mercadopago.com.br.evil.test/x', 'https://evilmercadopago.com/x', 'https://a@www.mercadopago.com/x', 'javascript:alert(1)', undefined]) {
    assert.deepEqual([snap(url).challenge, snap(url).challengeUrl], [true, null], String(url));
  }
});

test('3DS: only the card order asks for it, always by risk; Pix is untouched', async () => {
  const bodies = [];
  const fetchImpl = async (url, opts) => { const b = JSON.parse(opts.body); bodies.push(b); const pm = b.transactions.payments[0].payment_method;
    return { ok: true, status: 201, json: async () => ({ id: 'ORDTST0000000001', status: 'action_required', currency: 'BRL', total_amount: b.total_amount, user_id: '555000', external_reference: b.external_reference,
      transactions: { payments: [{ payment_method: { ...pm, qr_code: '000201TESTE' } }] } }) }; };
  const client = createMercadoPagoCardClient({ accessToken: at, publicKey: pk, collectorId: '555000', threeDs: true, fetchImpl });
  await client.createPayment({ order: { id: 'o1', order_number: '1', total_cents: 14900 }, buyer: { email: 'c@x.test' }, idempotencyKey: 'k', form: { token: 't', payment_method_id: 'visa', installments: 1 } });
  await client.createPix({ amountCents: 14900, reference: 'o1', customer: { name: 'A B', email: 'c@x.test' } });
  assert.equal(bodies[0].config.online.transaction_security.validation, 'on_fraud_risk');
  assert.equal(bodies[1].transactions.payments[0].payment_method.id, 'pix');
  assert.equal('config' in bodies[1] || 'capture_mode' in bodies[1], false);
});

test('webhook: received, ignored, rejected and processed are told apart', async (t) => {
  const secret = 's'.repeat(32), logs = [], aplicados = [];
  const charge = { chargeId: 'ORDTST0000000001', orderId: 'pedido', providerStatus: 'processed.accredited' };
  let leituras = 0;
  const client = { findPayment: async (id) => {
    if (id === charge.chargeId) return charge;
    leituras += 1;
    throw Object.assign(new Error('x'), { code: id.endsWith('5') ? 'MP_HTTP_500' : 'MP_HTTP_404' });
  } };
  const app = express();
  app.use(createMercadoPagoWebhook({ client, secret, waitMs: 1, log: (...a) => logs.push(a.join(' ')), info: (...a) => logs.push(a.join(' ')),
    onVerifiedCharge: async (c) => { aplicados.push(c.chargeId); return { action: aplicados.length === 1 ? 'transition' : 'ignore' }; } }));
  const server = app.listen(0);
  t.after(() => server.close());
  const enviar = async (id, { type = 'order', chave = secret, idade = 0, semAssinatura = false } = {}) => {
    const ts = String(Date.now() - idade);
    const v1 = createHmac('sha256', chave).update(`id:${id.toLowerCase()};request-id:r1;ts:${ts};`).digest('hex');
    const r = await fetch(`http://127.0.0.1:${server.address().port}/webhooks/mercadopago?type=${type}&data.id=${id}`, { method: 'POST', body: '{}',
      headers: { 'content-type': 'application/json', ...(semAssinatura ? {} : { 'x-request-id': 'r1', 'x-signature': `ts=${ts},v1=${v1}` }) } });
    return [r.status, logs.at(-1)];
  };
  assert.deepEqual(await enviar(charge.chargeId), [200, 'mercadopago.webhook.processado ORDTST0000000001 processed.accredited']);
  assert.deepEqual(await enviar(charge.chargeId), [200, 'mercadopago.webhook.sem_mudanca ORDTST0000000001 processed.accredited']);
  assert.deepEqual(await enviar(charge.chargeId, { chave: 'errada' }), [401, 'mercadopago.webhook.rejeitado assinatura']);
  assert.deepEqual(await enviar(charge.chargeId, { semAssinatura: true }), [401, 'mercadopago.webhook.rejeitado sem_assinatura']);
  assert.equal((await enviar(charge.chargeId, { idade: 3_600_000 }))[0], 200, 'reenvio de 1 h atrás ainda vale');
  assert.equal((await enviar(charge.chargeId, { idade: 25 * 3_600_000 }))[0], 401);
  assert.deepEqual(await enviar(charge.chargeId, { type: 'payment' }), [200, 'mercadopago.webhook.ignorado outro_evento']);
  assert.deepEqual(await enviar('123456'), [200, 'mercadopago.webhook.ignorado id_de_teste']);
  assert.deepEqual(await enviar('ORDTST9999999994'), [200, 'mercadopago.webhook.ignorado order_inexistente']);
  assert.equal(leituras, 2, 'confere de novo antes de ignorar');
  assert.deepEqual(await enviar('ORDTST9999999995'), [500, 'mercadopago.webhook.erro MP_HTTP_500']);
  assert.equal(aplicados.length, 3);
});

test('webhook signature: HMAC of id, request-id and ts', () => {
  const secret = 's'.repeat(32);
  const ts = String(Date.now());
  const v1 = createHmac('sha256', secret).update(`id:123;request-id:req-1;ts:${ts};`).digest('hex');
  assert.equal(validWebhookSignature({ secret, signature: `ts=${ts},v1=${v1}`, requestId: 'req-1', dataId: '123' }), true);
  assert.equal(validWebhookSignature({ secret, signature: `ts=${ts},v1=${v1}`, requestId: 'req-1', dataId: '124' }), false);
  assert.equal(validWebhookSignature({ secret, signature: `ts=1,v1=${v1}`, requestId: 'req-1', dataId: '123' }), false);
  assert.equal(validWebhookSignature({ secret, signature: 'lixo', dataId: '123' }), false);
});
