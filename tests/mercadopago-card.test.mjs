import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mercadoPagoSettings, paymentSnapshot, validWebhookSignature, rejectionMessage } from '../server/mercadopago-card.mjs';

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
  assert.match(rejectionMessage('bad_filled_security_code'), /CVV/);
  assert.match(rejectionMessage('cc_rejected_insufficient_amount'), /limite/);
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
