import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createParadiseClient, createParadiseWebhook, buildTransactionBody, parseBrasiliaTime } from '../server/paradise.mjs';
import { decideVerifiedPixEvent } from '../server/pix-state.mjs';

const key = 'paradise_' + 'k'.repeat(40);
const base = 'https://gateway.example.test';
const customer = { name: 'Cliente Teste', email: 'Cliente@Example.test', document: '123.456.789-09', phone: '(11) 90000-0000' };

const fakeFetch = (responses, calls = []) => async (url, options) => {
  calls.push({ url, options });
  const next = responses.shift();
  if (next instanceof Error) throw next;
  return { ok: next.status < 300, status: next.status, json: async () => next.body };
};

test('client requires an explicit HTTPS origin, key and store id', () => {
  assert.equal(createParadiseClient({ apiKey: key }), null, 'no default host');
  assert.equal(createParadiseClient({ apiKey: '', baseUrl: base, storeId: '1' }), null);
  assert.throws(() => createParadiseClient({ apiKey: key, baseUrl: 'http://gateway.example.test', storeId: '1' }), /HTTPS/);
  assert.throws(() => createParadiseClient({ apiKey: key, baseUrl: base }), /STORE_ID/);
});

test('request body uses documented fields, integer cents and digits-only documents', () => {
  const body = buildTransactionBody({ amountCents: 16890, reference: 'ord_abc123', description: 'Adidas F50', customer, postbackUrl: 'https://loja.example.test/webhooks/paradise/x' });
  assert.deepEqual(body.customer, { name: 'Cliente Teste', email: 'cliente@example.test', document: '12345678909', phone: '11900000000' });
  assert.equal(body.amount, 16890);
  assert.equal(body.source, 'api_externa');
  assert.throws(() => buildTransactionBody({ amountCents: 168.9, reference: 'ord_abc123', customer }), /INVALID_AMOUNT/);
  assert.throws(() => buildTransactionBody({ amountCents: 16890, reference: 'ord_abc123', customer: { ...customer, document: '123' } }), /DOCUMENT/);
  assert.throws(() => buildTransactionBody({ amountCents: 16890, reference: 'ord_abc123', customer, postbackUrl: 'http://x.test/' }), /HTTPS/);
});

test('createPix sends X-API-Key, validates the response and rejects amount changes', async () => {
  const calls = [];
  const ok = { status: 'success', transaction_id: 238, id: 'ord_abc123', qr_code: '000201…', qr_code_base64: 'data:image/png;base64,AAAA', amount: 16890, expires_at: '2026-12-05 21:30:00' };
  const client = createParadiseClient({ apiKey: key, baseUrl: base, storeId: '8475', fetchImpl: fakeFetch([{ status: 200, body: ok }, { status: 200, body: { ...ok, amount: 100 } }], calls) });
  const pix = await client.createPix({ amountCents: 16890, reference: 'ord_abc123', customer });
  assert.equal(calls[0].url, base + '/api/v1/transaction');
  assert.equal(calls[0].options.headers['X-API-Key'], key);
  assert.equal(pix.chargeId, '238');
  assert.equal(pix.expiresAt, '2026-12-06T00:30:00.000Z');
  await assert.rejects(client.createPix({ amountCents: 16890, reference: 'ord_abc123', customer }), /AMOUNT_MISMATCH/);
});

test('timeouts are retryable errors but never resent automatically', async () => {
  const calls = [];
  const client = createParadiseClient({ apiKey: key, baseUrl: base, storeId: '8475', fetchImpl: fakeFetch([Object.assign(new Error('t'), { name: 'TimeoutError' })], calls) });
  await assert.rejects(client.createPix({ amountCents: 16890, reference: 'ord_abc123', customer }), (e) => e.code === 'TIMEOUT' && e.retryable);
  assert.equal(calls.length, 1);
});

test('verified query snapshot drives pix-state; amount mismatch is rejected', async () => {
  const row = { id: 238, external_id: 'ord_abc123', status: 'approved', amount: 16890, updated_at: '2026-12-05 20:00:00' };
  const client = createParadiseClient({ apiKey: key, baseUrl: base, storeId: '8475', fetchImpl: fakeFetch([{ status: 200, body: [row] }, { status: 200, body: [{ ...row, amount: 100 }] }]) });
  const orderId = 'ord_abc123';
  const payment = { provider: 'paradise', providerChargeId: '238', merchantId: '8475', orderId, amountCents: 16890, currency: 'BRL', status: 'pending', expiresAt: '2026-12-06T00:30:00.000Z' };
  const order = { id: orderId, totalCents: 16890, status: 'awaiting_payment', canConfirmPayment: true };
  const now = '2026-12-05T23:10:00.000Z';
  const charge = await client.findByReference(orderId);
  const ok = decideVerifiedPixEvent({ payment, order, charge, eventId: 'paradise:238:approved', now });
  assert.equal(ok.action, 'transition');
  assert.equal(ok.orderStatus, 'confirmed');
  const bad = decideVerifiedPixEvent({ payment, order, charge: await client.findByReference(orderId), eventId: 'paradise:238:approved', now });
  assert.equal(bad.reason, 'amount-mismatch');
});

test('webhook needs the secret token and re-queries instead of trusting the body', async () => {
  const token = 't'.repeat(40);
  const calls = [];
  const client = createParadiseClient({ apiKey: key, baseUrl: base, storeId: '8475',
    fetchImpl: fakeFetch([{ status: 200, body: [{ id: 238, external_id: 'ord_abc123', status: 'pending', amount: 16890 }] }], calls) });
  const seen = [];
  const app = express().use(createParadiseWebhook({ client, token, onVerifiedCharge: async (c, id) => seen.push([c.status, id]) }));
  const server = app.listen(0);
  const port = server.address().port;
  const post = (path, body) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    assert.equal((await post('/webhooks/paradise/wrong', { external_id: 'ord_abc123', status: 'approved' })).status, 404);
    assert.equal(calls.length, 0);
    assert.equal((await post('/webhooks/paradise/' + token, { external_id: 'ord_abc123', status: 'approved', amount: 1 })).status, 200);
    assert.deepEqual(seen, [['pending', 'paradise:238:pending']], 'forged "approved" body is ignored; API status wins');
  } finally { server.close(); }
});

test('Brasília timestamps are converted to UTC', () => {
  assert.equal(parseBrasiliaTime('2025-08-22 21:30:00'), '2025-08-23T00:30:00.000Z');
  assert.equal(parseBrasiliaTime('ontem'), null);
});

test('HTTP errors keep Paradise reason for the log, without personal data', async () => {
  const { providerDetail } = await import('../server/paradise.mjs');
  assert.equal(providerDetail({ message: 'O campo customer.document é inválido: 529.982.247-25 (cliente@example.test)' }),
    'O campo customer.document é inválido: [n] ([email])');
  assert.equal(providerDetail({ errors: { phone: ['obrigatório'] } }), '{"phone":["obrigatório"]}');
  const client = createParadiseClient({ apiKey: key, baseUrl: base, storeId: '8475',
    fetchImpl: fakeFetch([{ status: 400, body: { error: 'productHash obrigatório' } }]) });
  await assert.rejects(client.createPix({ amountCents: 16890, reference: 'ord_abc123', customer }),
    (e) => e.code === 'HTTP_400' && e.detail === 'productHash obrigatório' && !e.retryable);
});
