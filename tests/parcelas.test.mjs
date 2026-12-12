import test from 'node:test';
import assert from 'node:assert/strict';
import { createInstallments, installmentText, maxInstallments } from '../server/parcelas.mjs';

const brl = (c) => 'R$ ' + (c / 100).toFixed(2).replace('.', ',');
// Formato da resposta pública do Mercado Pago (payment_methods/installments).
const costs = [
  { installments: 1, installment_rate: 0, installment_amount: 449.9, total_amount: 449.9 },
  { installments: 3, installment_rate: 0, installment_amount: 149.97, total_amount: 449.9 },
  { installments: 12, installment_rate: 22.11, installment_amount: 45.78, total_amount: 549.36 },
  { installments: 18, installment_rate: 29.99, installment_amount: 32.49, total_amount: 584.82 },
];

test('installments: real values up to the store maximum, cached, honest "sem juros"', async () => {
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url); return { ok: true, json: async () => [{ payer_costs: costs }] }; };
  const inst = createInstallments({ publicKey: 'APP_USR-pk', max: 12, fetchImpl });
  const q = await inst.quote(44990);
  assert.deepEqual(q, { max: 12, maxInterestFree: 3, last: { n: 12, installmentCents: 4578, totalCents: 54936, interestFree: false } });
  assert.equal(installmentText(q, brl), '12x de R$ 45,78');
  assert.match(calls[0], /amount=449\.90&payment_method_id=master/);
  await inst.quote(44990);
  assert.equal(calls.length, 1, 'cached');
  const free = createInstallments({ publicKey: 'x', max: 3, fetchImpl });
  assert.equal(installmentText(await free.quote(44990), brl), '3x de R$ 149,97 sem juros');
});

test('installments: no key or API failure shows nothing', async () => {
  assert.equal(await createInstallments({}).quote(100), null);
  const broken = createInstallments({ publicKey: 'x', log: () => {}, fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(await broken.quote(100), null);
  assert.equal(installmentText(null, brl), '');
  assert.equal(maxInstallments({ CARTAO_MAX_PARCELAS: '6' }), 6);
  assert.equal(maxInstallments({ CARTAO_MAX_PARCELAS: '40' }), 12);
});

test('installments: a slow lookup does not hold the page; the next visit gets the cached value', async () => {
  let release;
  const fetchImpl = () => new Promise((r) => { release = () => r({ ok: true, json: async () => [{ payer_costs: costs }] }); });
  const inst = createInstallments({ publicKey: 'x', max: 12, fetchImpl });
  assert.equal(await inst.quote(44990, { waitMs: 20 }), null);
  release();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await inst.quote(44990, { waitMs: 20 })).last.n, 12);
});
