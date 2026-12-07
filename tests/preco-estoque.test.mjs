import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const ids = { estoque: randomUUID(), marketing: randomUUID() };
before(async () => {
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const nome of (await readdir(dir)).filter((s) => s.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(nome, dir), 'utf8'));
  await db.exec(await readFile(new URL('027_preco_estoque_produto.sql', dir), 'utf8'));  // pode repetir
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'estoque'), ($2, 'marketing')", [ids.estoque, ids.marketing]);
  await db.exec(`
    INSERT INTO sports.categories (slug, name) VALUES ('campo', 'Campo') ON CONFLICT (slug) DO NOTHING;
    INSERT INTO sports.products (category_id, slug, name) SELECT id, x.slug, x.slug FROM sports.categories, (VALUES ('enc'), ('ctl')) x(slug) WHERE sports.categories.slug = 'campo';
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, sale_price_cents, unlimited_stock)
    SELECT p.id, x.sku, x.t, 'Preta', 14900, x.promo, x.ilim FROM (VALUES
      ('enc', 'ENC-40', '40', NULL::int, true), ('enc', 'ENC-41', '41', 12900, true), ('ctl', 'CTL-40', '40', NULL, false)) x(slug, sku, t, promo, ilim)
    JOIN sports.products p ON p.slug = x.slug;
    INSERT INTO sports.inventory (variant_id, on_hand, reserved) SELECT id, 5, 2 FROM sports.variants WHERE sku = 'CTL-40';
  `);
});
after(() => db.close());

const rpc = (who = ids.estoque) => async (acao, dados) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [who]);
  await db.exec('set role authenticated');
  try { return (await db.query('select public.sc_estoque_produto($1, $2::jsonb) r', [acao, JSON.stringify(dados)])).rows[0].r; }
  finally { await db.exec('reset role'); }
};
const estado = async (sku) => (await db.query(`SELECT v.price_cents preco, v.unlimited_stock ilimitado, i.on_hand saldo, i.reserved reservado,
    (SELECT coalesce(sum(m.quantity_delta), 0)::int FROM sports.stock_movements m WHERE m.variant_id = v.id) movimentado
  FROM sports.variants v LEFT JOIN sports.inventory i ON i.variant_id = v.id WHERE v.sku = $1`, [sku])).rows[0];

test('sob encomenda: muda o preço e pode passar a estoque controlado (com movimentação)', async () => {
  const r = rpc();
  assert.equal(await r('salvar', { slug: 'enc', itens: [{ sku: 'ENC-40', preco_centavos: '19990', ilimitado: true, preco_anterior: 14900, ilimitado_anterior: true }] }), 1);
  assert.deepEqual(await estado('ENC-40'), { preco: 19990, ilimitado: true, saldo: null, reservado: null, movimentado: 0 });

  await r('salvar', { slug: 'enc', itens: [{ sku: 'ENC-40', preco_centavos: '19990', ilimitado: false, saldo: '3', preco_anterior: 19990, ilimitado_anterior: true, saldo_anterior: null }] });
  assert.deepEqual(await estado('ENC-40'), { preco: 19990, ilimitado: false, saldo: 3, reservado: 0, movimentado: 3 });

  // Volta para sob encomenda: o saldo fica guardado, sem nova movimentação.
  await r('salvar', { slug: 'enc', itens: [{ sku: 'ENC-40', preco_centavos: '19990', ilimitado: true }] });
  assert.deepEqual(await estado('ENC-40'), { preco: 19990, ilimitado: true, saldo: 3, reservado: 0, movimentado: 3 });
});

test('estoque controlado: saldo não fica abaixo do reservado e edição simultânea é recusada', async () => {
  const r = rpc();
  await r('salvar', { slug: 'ctl', itens: [{ sku: 'CTL-40', preco_centavos: '15900', ilimitado: false, saldo: '8', preco_anterior: 14900, saldo_anterior: 5 }] });
  assert.deepEqual(await estado('CTL-40'), { preco: 15900, ilimitado: false, saldo: 8, reservado: 2, movimentado: 3 });
  await assert.rejects(r('salvar', { slug: 'ctl', itens: [{ sku: 'CTL-40', preco_centavos: '15900', ilimitado: false, saldo: '1' }] }), /abaixo do reservado/);
  await assert.rejects(r('salvar', { slug: 'ctl', itens: [{ sku: 'CTL-40', preco_centavos: '15900', ilimitado: false, saldo: '9', preco_anterior: 14900 }] }), /mudou/);
  await assert.rejects(r('salvar', { slug: 'ctl', itens: [{ sku: 'CTL-40', preco_centavos: '15900', ilimitado: false, saldo: '9', saldo_anterior: 5 }] }), /saldo .* mudou/);
  await assert.rejects(r('salvar', { slug: 'enc', itens: [{ sku: 'CTL-40', preco_centavos: '15900', ilimitado: true }] }), /não encontrado neste produto/);
  await assert.rejects(r('salvar', { slug: 'enc', itens: [{ sku: 'ENC-41', preco_centavos: '12900', ilimitado: true }] }), /promocional/);
  await assert.rejects(r('salvar', { slug: 'ctl', itens: [{ sku: 'CTL-40', preco_centavos: '15900' }] }), /tipo de estoque/);
  assert.equal((await estado('CTL-40')).saldo, 8, 'nada mudou nas tentativas recusadas');
});

test('CSV: preço de SKUs sob encomenda em lote; controlados ficam com a importação de saldos', async () => {
  const r = rpc();
  assert.equal(await r('precos', { itens: [{ sku: 'ENC-40', preco_centavos: '17990', preco_anterior: 19990 }, { sku: 'ENC-41', preco_centavos: '13990' }] }), 2);
  assert.equal((await estado('ENC-40')).preco, 17990);
  assert.equal((await estado('ENC-41')).preco, 13990);
  await assert.rejects(r('precos', { itens: [{ sku: 'CTL-40', preco_centavos: '17990' }] }), /estoque controlado/);
  await assert.rejects(r('precos', { itens: [{ sku: 'ENC-40', preco_centavos: '1' }] }), /Preço inválido/);
  await assert.rejects(rpc(ids.marketing)('precos', { itens: [{ sku: 'ENC-40', preco_centavos: '17990' }] }), (e) => e.code === '42501');
  const { rows } = await db.query("SELECT action, count(*)::int n FROM sports.admin_audit WHERE action IN ('estoque_preco', 'importar_preco') GROUP BY action ORDER BY action");
  assert.deepEqual(rows, [{ action: 'estoque_preco', n: 4 }, { action: 'importar_preco', n: 2 }]);
});
