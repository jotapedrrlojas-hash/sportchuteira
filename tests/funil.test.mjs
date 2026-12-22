import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createFunnel, parseFunnelEvent } from '../server/funil.mjs';
import { discountPercent, savings } from '../server/store-markup.mjs';
import { parseCompare } from '../server/storefront.mjs';

async function setup(t, { upTo = '999' } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const nome of (await readdir(dir)).filter((s) => s.endsWith('.sql') && s.slice(0, 3) <= upTo).sort()) await db.exec(await readFile(new URL(nome, dir), 'utf8'));
  return db;
}
const asAdmin = async (db, who, sql, args = []) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [who]);
  await db.exec('set role authenticated');
  try { return (await db.query(sql, args)).rows[0]; } finally { await db.exec('reset role'); }
};

test('discount is never overstated and savings are exact', () => {
  assert.equal(discountPercent(19990, 15990), 20);
  assert.equal(discountPercent(10000, 7001), 29, 'rounds down');
  assert.equal(discountPercent(10000, 7000), 30);
  assert.equal(discountPercent(10000, 10000), 0);
  assert.equal(discountPercent(9000, 10000), 0, 'no fake discount when the "original" is lower');
  assert.equal(savings(19990, 15990), 4000);
  assert.equal(savings(100, 200), 0);
});

test('compare list accepts at most 3 valid, distinct slugs', () => {
  assert.deepEqual(parseCompare('a-b,a-b,../x,C,d,e,f'), ['a-b', 'd', 'e']);
  assert.deepEqual(parseCompare(undefined), []);
});

test('funnel events: allow-list and validation', () => {
  assert.equal(parseFunnelEvent('{"e":"purchase","v":100}'), null, 'purchases come from the orders table, not the browser');
  assert.equal(parseFunnelEvent('nada'), null);
  assert.equal(parseFunnelEvent({ e: 'search', q: '   ' }), null);
  assert.deepEqual(parseFunnelEvent({ e: 'search', q: '  Chuteira  NIKE ', n: 3 }), { event: 'search', slug: null, term: 'chuteira nike', results: 3, value: null, utmSource: null, utmCampaign: null });
  assert.deepEqual(parseFunnelEvent({ e: 'view_item', slug: 'Bad Slug', v: 15990 }), { event: 'view_item', slug: null, term: null, results: null, value: 15990, utmSource: null, utmCampaign: null });
  assert.deepEqual(parseFunnelEvent({ e: 'page_view', us: ' Meta ', uc: 'Black-Friday' }), { event: 'page_view', slug: null, term: null, results: null, value: null, utmSource: 'meta', utmCampaign: 'black-friday' });
  assert.equal(parseFunnelEvent({ e: 'view_item', us: 'meta', uc: 'x' }).utmCampaign, null, 'campaign only on the landing page view');
  assert.equal(parseFunnelEvent({ e: 'page_view', us: 'meta' }).utmSource, null, 'source without campaign is ignored');
});

test('funnel: anonymous daily visitors, rates from real paid orders, admin-only report', async (t) => {
  const db = await setup(t);
  const funnel = createFunnel({ db, log: () => {} });
  const a = { ip: '10.0.0.1', ua: 'Mozilla/5.0 A' }, b = { ip: '10.0.0.2', ua: 'Mozilla/5.0 B' };
  for (const [ev, who] of [[{ e: 'page_view' }, a], [{ e: 'page_view' }, a], [{ e: 'page_view' }, b],
    [{ e: 'view_item', slug: 'modelo-x', v: 19990 }, a], [{ e: 'view_item', slug: 'modelo-x' }, b],
    [{ e: 'add_to_cart', slug: 'modelo-x', v: 19990 }, a], [{ e: 'begin_checkout', v: 19990 }, a],
    [{ e: 'search', q: 'mercurial', n: 0 }, b]]) assert.equal(await funnel.record(parseFunnelEvent(ev), who), true);
  const { rows: stored } = await db.query('SELECT DISTINCT visitor FROM sports.funnel_events');
  assert.equal(stored.length, 2);
  assert.ok(stored.every((r) => /^[0-9a-f]{16}$/.test(r.visitor)), 'only a short hash is stored, never the IP');
  const { rows: [cols] } = await db.query("SELECT string_agg(column_name, ',') c FROM information_schema.columns WHERE table_schema='sports' AND table_name='funnel_events'");
  assert.doesNotMatch(cols.c, /ip|agent|email/);

  const { rows: [o] } = await db.query('INSERT INTO sports.orders (status, subtotal_cents, shipping_cents) VALUES ($1, 19990, 0) RETURNING id', ['confirmed']);
  await db.query("INSERT INTO sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, expires_at, paid_at) VALUES ($1, 'teste', 'c1', $2, 19990, 'paid', now() + interval '1 hour', now())", [o.id, randomUUID()]);
  await db.query('INSERT INTO sports.orders (status, subtotal_cents, shipping_cents) VALUES ($1, 5000, 0)', ['awaiting_payment']);

  const marketing = randomUUID(), estoque = randomUUID();
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'marketing'), ($2, 'estoque')", [marketing, estoque]);
  await assert.rejects(asAdmin(db, estoque, 'select public.sc_funil(30) r'), { code: '42501' });
  const { r } = await asAdmin(db, marketing, 'select public.sc_funil(7) r');
  assert.equal(r.visitantes, 2);
  assert.equal(r.viram_produto, 2);
  assert.equal(r.adicionaram, 1);
  assert.equal(r.checkout, 1);
  assert.equal(r.pedidos_criados, 2);
  assert.equal(r.pedidos_pagos, 1);
  assert.equal(Number(r.receita_centavos), 19990);
  assert.equal(r.por_dia.length, 7);
  assert.deepEqual(r.buscas, [{ termo: 'mercurial', vezes: 1, sem_resultado: true, resultados: 0, com_resultado_count: 0, sem_resultado_count: 1, sem_informacao_count: 0 }]);
  assert.deepEqual(r.produtos, [{ slug: 'modelo-x', visitantes: 2, adicionaram: 1 }]);
});

test('funnel endpoint is a silent no-op until migration 019 runs', async (t) => {
  const db = await setup(t, { upTo: '018' });
  const funnel = createFunnel({ db, log: () => {} });
  assert.equal(await funnel.record(parseFunnelEvent({ e: 'page_view' }), { ip: '1', ua: 'x' }), false);
});

test('sc_funil mantém o contrato e separa buscas por resultado e período', async (t) => {
  const db = await setup(t, { upTo: '067' });
  const marketing = randomUUID();
  await db.query("insert into sports.admins(subject_id, role) values ($1, 'marketing')", [marketing]);
  await db.exec(`
    insert into sports.funnel_events(day, event, visitor, search_term, results)
    select (now() at time zone 'America/Sao_Paulo')::date - atraso, 'search', '0123456789abcdef', termo, n
    from (values ('f50',0,0), ('f50',1,0), ('f50',4,0), ('f50',null,0), ('f50',0,10),
                 ('campo',0,0), ('campo',0,0), ('society',2,0), ('society',5,0), ('society',1,0),
                 ('futsal',null,0)) as buscas(termo,n,atraso)`);
  const report = async dias => (await asAdmin(db, marketing, 'select public.sc_funil($1) r', [dias])).r;
  const antes = await report(30);
  await db.exec(await readFile(new URL('../db/migrations/068_funil_buscas.sql', import.meta.url), 'utf8'));
  const mes = await report(30);
  const semana = await report(7);
  const legado = mes.buscas.map(({ termo, vezes, sem_resultado, resultados }) => ({ termo, vezes, sem_resultado, resultados }));
  assert.deepEqual({ ...mes, buscas: legado }, antes);
  const contagens = r => r.buscas.map(b => [b.termo, b.vezes, b.com_resultado_count, b.sem_resultado_count, b.sem_informacao_count]);
  assert.deepEqual(contagens(mes), [
    ['f50', 5, 2, 2, 1], ['society', 3, 3, 0, 0], ['campo', 2, 0, 2, 0], ['futsal', 1, 0, 0, 1]
  ]);
  assert.deepEqual(contagens(semana)[0], ['f50', 4, 2, 1, 1]);
});
