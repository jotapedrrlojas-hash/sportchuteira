import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

test('overview pending counts come from real rows, for allowed roles only', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const nome of (await readdir(dir)).filter((s) => s.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(nome, dir), 'utf8'));
  const gerente = randomUUID();
  const marketing = randomUUID();
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'gerente'), ($2, 'marketing')", [gerente, marketing]);
  const call = async (who) => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [who]);
    await db.exec('set role authenticated');
    try { return (await db.query('select public.sc_pendencias() as r')).rows[0].r; } finally { await db.exec('reset role'); }
  };

  const empty = await call(gerente);
  assert.deepEqual([empty.a_preparar, empty.aguardando_pix, empty.pagamentos_revisar, empty.ultimos_pagos], [0, 0, 0, []]);
  await assert.rejects(call(marketing), { code: '42501' });

  const order = async (status, discount = 0) => (await db.query(
    'INSERT INTO sports.orders (status, subtotal_cents, discount_cents, shipping_cents) VALUES ($1, 14900, $2, 0) RETURNING id', [status, discount])).rows[0].id;
  const paid = await order('confirmed', 1490);
  const waiting = await order('awaiting_payment');
  const expired = await order('awaiting_payment');
  await order('preparing');
  await db.query(`INSERT INTO sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, expires_at, paid_at) VALUES
    ($1, 'omegapay', 'c1', gen_random_uuid(), 13410, 'paid', now() + interval '1 hour', now() - interval '3 hours'),
    ($2, 'omegapay', 'c2', gen_random_uuid(), 14900, 'pending', now() + interval '20 minutes', null),
    ($3, 'paradise', 'c3', gen_random_uuid(), 14900, 'pending', now() - interval '1 minute', null)`, [paid, waiting, expired]);
  const { rows: [pay] } = await db.query("SELECT id FROM sports.payments WHERE provider_charge_id = 'c1'");
  await db.query("INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type) VALUES ('omegapay', 'e1', $1, 'review:amount-mismatch')", [pay.id]);

  const r = await call(gerente);
  assert.equal(r.a_preparar, 1);
  assert.equal(r.em_preparacao, 1);
  assert.equal(r.aguardando_pix, 1, 'expired Pix is not counted as waiting');
  assert.equal(r.pagamentos_revisar, 1);
  assert.deepEqual(r.pix_7d, { gerados: 3, pagos: 1 });
  assert.equal(r.ultimos_pagos.length, 1);
  assert.deepEqual([r.ultimos_pagos[0].centavos, r.ultimos_pagos[0].desconto, r.ultimos_pagos[0].gateway], [13410, 1490, 'omegapay']);
  assert.ok(r.a_preparar_desde);
});
