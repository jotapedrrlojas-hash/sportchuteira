import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createRastrocodeClient, createDispatcher, dispatchRepository, motivoBloqueio, retryAfterMs, ENVIO_PRESO_MS } from '../server/rastrocode.mjs';
import { createNotifier, outboxRepository, isEligible, renderNotification } from '../server/notifications.mjs';

const db = new PGlite();
const key = 'test-key-' + 'x'.repeat(24);
let paidOrder, unpaidOrder;

before(async () => {
  for (const file of ['001_base.sql', '012_shipping_dispatch.sql']) {
    await db.exec(await readFile(new URL('../db/migrations/' + file, import.meta.url), 'utf8'));
  }
  // Coluna de brinde da migração 020 (lida pelo envio à RastroCode).
  await db.exec('ALTER TABLE sports.order_items ADD COLUMN IF NOT EXISTS is_gift boolean NOT NULL DEFAULT false');
  const insert = async (status) => (await db.query(`INSERT INTO sports.orders (status, subtotal_cents, shipping_cents) VALUES ($1, 14900, 0) RETURNING id`, [status])).rows[0].id;
  paidOrder = await insert('confirmed');
  unpaidOrder = await insert('awaiting_payment');
  for (const id of [paidOrder, unpaidOrder]) {
    await db.query(`INSERT INTO sports.order_private_details (order_id, buyer_name, buyer_email, buyer_phone, postal_code, street, street_number, neighborhood, city, state)
      VALUES ($1, 'Cliente Teste', 'cliente@example.test', '5511900000000', '01001000', 'Rua Exemplo', '1', 'Centro', 'São Paulo', 'SP')`, [id]);
  }
  await db.query(`INSERT INTO sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, expires_at, paid_at)
    VALUES ($1, 'teste', 'charge-1', gen_random_uuid(), 14900, 'paid', now() + interval '1 day', now())`, [paidOrder]);
});
after(() => db.close());

const fakeFetch = (responses, calls = []) => async (url, options) => {
  calls.push({ url, options });
  const next = responses.shift();
  if (next instanceof Error) throw next;
  return { ok: next.status < 300, status: next.status, json: async () => next.body ?? {} };
};

test('client is disabled without a key and sends the key only in the X-API-Key header', async () => {
  assert.equal(createRastrocodeClient({ apiKey: '' }), null);
  assert.throws(() => createRastrocodeClient({ apiKey: key, baseUrl: 'http://app.rastrocode.site' }), /HTTPS/);
  const calls = [];
  const client = createRastrocodeClient({ apiKey: key, fetchImpl: fakeFetch([{ status: 201, body: { ok: true } }], calls) });
  const result = await client.createOrder({ any: 'mapped' });
  assert.equal(result.outcome, 'accepted');
  assert.equal(calls[0].url, 'https://app.rastrocode.site/api/v1/orders');
  assert.equal(calls[0].options.headers['X-API-Key'], key);
  assert.equal(calls[0].options.headers.Authorization, undefined, 'a RastroCode não aceita Bearer');
  assert.ok(!calls[0].options.body.includes(key));
});

test('only paid, confirmed orders are queued, and queueing twice does not duplicate', async () => {
  const repo = dispatchRepository(db);
  assert.equal(await repo.enqueue(unpaidOrder), false);
  assert.equal(await repo.enqueue(paidOrder), true);
  assert.equal(await repo.enqueue(paidOrder), false);
});

test('nothing is sent while the payload contract is unconfirmed', async () => {
  const calls = [];
  const client = createRastrocodeClient({ apiKey: key, fetchImpl: fakeFetch([], calls) });
  const dispatch = createDispatcher({ repo: dispatchRepository(db), client });
  assert.deepEqual(await dispatch(paidOrder), { state: 'contract_pending' });
  assert.equal(calls.length, 0);
  assert.equal((await dispatchRepository(db).status(paidOrder)).state, 'pending');
});

test('429 schedules a retry; timeout needs review and is never resent automatically; order status is untouched', async () => {
  const repo = dispatchRepository(db);
  const logs = [];
  let clock = new Date();
  const calls = [];
  const client = createRastrocodeClient({ apiKey: key, fetchImpl: fakeFetch([{ status: 429 }, Object.assign(new Error('t'), { name: 'TimeoutError' })], calls) });
  const dispatch = createDispatcher({ repo, client, mapOrder: (o) => ({ ref: o.order_number }), now: () => clock, log: (...a) => logs.push(a) });
  assert.equal((await dispatch(paidOrder)).state, 'retry');
  assert.equal((await dispatch(paidOrder)).skipped, true, 'backoff blocks an immediate resend');
  clock = new Date(clock.getTime() + 2 * 60000);
  assert.equal((await dispatch(paidOrder)).state, 'needs_review');
  clock = new Date(clock.getTime() + 24 * 3600000);
  const again = await dispatch(paidOrder);
  assert.equal(again.skipped, true);
  assert.equal(calls.length, 2);
  const { rows } = await db.query('SELECT status FROM sports.orders WHERE id = $1', [paidOrder]);
  assert.equal(rows[0].status, 'confirmed', 'a request never marks the order as shipped');
  assert.ok(!JSON.stringify(logs).includes(key) && !JSON.stringify(logs).includes('cliente@'));
});

test('notifications respect real state, use real data and never repeat', async () => {
  const order = { id: paidOrder, order_number: '1', status: 'confirmed', payment_status: 'pending', buyer_name: 'Cliente Teste', buyer_email: 'cliente@example.test', buyer_phone: '', total_cents: 14900, items: [{ name: 'Adidas F50', size: '40', quantity: 1 }] };
  assert.equal(isEligible('payment_confirmed', order), false, 'pending payment never triggers confirmation');
  const paid = { ...order, payment_status: 'paid' };
  const msg = renderNotification('payment_confirmed', paid, { origin: 'https://loja.example.test' });
  assert.match(msg.text, /Adidas F50 — nº 40 × 1/);
  assert.match(msg.text, /R\$\s?149,00/);
  const notify = createNotifier({ outbox: outboxRepository(db), origin: 'https://loja.example.test' });
  assert.deepEqual(await notify('payment_confirmed', paid), [{ channel: 'email', state: 'skipped' }]);
  assert.deepEqual(await notify('payment_confirmed', paid), [{ channel: 'email', state: 'duplicate' }]);
  const delivered = { ...paid, status: 'delivered', delivered_at: new Date().toISOString() };
  assert.equal(isEligible('review_request', delivered), false, 'review is not requested right after delivery');
});

test('balance check is read-only, authenticated, and does not create orders', async () => {
  const calls = [];
  const client = createRastrocodeClient({ apiKey: key, fetchImpl: fakeFetch([{ status: 200, body: { any: 1 } }, { status: 401 }], calls) });
  assert.deepEqual(await client.balance(), { ok: true, status: 200, response: { any: 1 } });
  assert.equal((await client.balance()).code, 'HTTP_401');
  assert.equal(calls[0].url, 'https://app.rastrocode.site/api/v1/balance');
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls[0].options.body, undefined);
});

test('ambiguous answers (409, 408, success: false) need review; Retry-After is respected and capped', async () => {
  const responses = [{ status: 409 }, { status: 408 }, { status: 200, body: { success: false } }, { status: 401 }];
  const client = createRastrocodeClient({ apiKey: key, fetchImpl: fakeFetch(responses) });
  const outcomes = [];
  for (let i = 0; i < 4; i++) { const r = await client.createOrder({}); outcomes.push([r.outcome, r.code]); }
  assert.deepEqual(outcomes, [['needs_review', 'HTTP_409'], ['needs_review', 'HTTP_408'], ['needs_review', 'SUCCESS_FALSE'], ['rejected', 'HTTP_401']]);
  assert.equal(retryAfterMs('120'), 120000);
  assert.equal(retryAfterMs('Sat, 26 Dec 2026 12:05:00 GMT', Date.parse('2026-12-26T12:00:00Z')), 300000);
  assert.equal(retryAfterMs('99999999'), 6 * 3600000);
  for (const v of [null, '', 'x', '-5']) assert.equal(retryAfterMs(v), 0);
  const limited = createRastrocodeClient({ apiKey: key, fetchImpl: async () => ({ ok: false, status: 429, headers: new Headers({ 'retry-after': '600' }), json: async () => ({}) }) });
  assert.equal((await limited.createOrder({})).retryAfter, 600000);
});

test('an interrupted send goes to review; an order cancelled or refunded while queued is never sent', async () => {
  const repo = dispatchRepository(db);
  const now = new Date();
  const set = (state, when) => db.query('UPDATE sports.shipping_dispatches SET state = $2, attempts = 0, next_attempt_at = $3, updated_at = $3 WHERE order_id = $1', [paidOrder, state, when]);
  await set('sending', new Date(now.getTime() - 5000));
  await repo.recuperarPresos(now);
  assert.equal((await repo.status(paidOrder)).state, 'sending', 'recent send is left alone');
  await set('sending', new Date(now.getTime() - ENVIO_PRESO_MS - 1000));
  await repo.recuperarPresos(now);
  const s = await repo.status(paidOrder);
  assert.deepEqual([s.state, s.last_error_code], ['needs_review', 'INTERROMPIDO']);

  const calls = [];
  const client = createRastrocodeClient({ apiKey: key, fetchImpl: fakeFetch([], calls) });
  const dispatch = createDispatcher({ repo, client, mapOrder: () => ({}), now: () => now });
  await set('retry', new Date(now.getTime() - 1000));
  await db.query("UPDATE sports.orders SET status = 'cancelled' WHERE id = $1", [paidOrder]);
  assert.equal((await dispatch(paidOrder)).skipped, true);
  await db.query("UPDATE sports.orders SET status = 'confirmed' WHERE id = $1", [paidOrder]).catch(() => {});
  await db.query("UPDATE sports.payments SET status = 'refunded' WHERE order_id = $1", [paidOrder]);
  assert.equal((await dispatch(paidOrder)).skipped, true);
  assert.equal(calls.length, 0);
});

test('every blocked situation has a reason; a sendable order has none', () => {
  const p = { envio: 'nao_enviado', status: 'confirmed', pago: true, tem_dados: true };
  assert.equal(motivoBloqueio(p), null);
  for (const status of ['preparing', 'shipped', 'in_transit']) assert.equal(motivoBloqueio({ ...p, status }), null, status);
  const casos = [[{ envio: 'accepted' }, 'ACEITO'], [{ envio: 'sending' }, 'ENVIANDO'], [{ envio: 'needs_review' }, 'CONFERIR'], [{ envio: 'rejected' }, 'RECUSADO'],
    [{ status: 'awaiting_payment', pago: false }, 'SEM_PAGAMENTO'], [{ status: 'cancelled' }, 'CANCELADO'], [{ status: 'refunded' }, 'ESTORNADO'], [{ status: 'delivered' }, 'ENTREGUE'],
    [{ pago: false }, 'SEM_PAGAMENTO'], [{ pago: false, estornado: true }, 'ESTORNADO'], [{ tem_dados: false }, 'SEM_ENDERECO'],
    [{ envio: 'retry', proxima_em: new Date(Date.now() + 60000) }, 'AGUARDAR']];
  for (const [extra, codigo] of casos) { const b = motivoBloqueio({ ...p, ...extra }); assert.equal(b?.codigo, codigo); assert.ok(b.texto.length > 10); }
  assert.equal(motivoBloqueio({ ...p, envio: 'retry', proxima_em: new Date(Date.now() - 1000) }), null);
});
