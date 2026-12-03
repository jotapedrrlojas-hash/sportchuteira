import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
before(async () => {
  await db.exec(await readFile(new URL('../db/migrations/001_base.sql', import.meta.url), 'utf8'));
});
after(() => db.close());

test('catalog starts empty and administrators are not seeded', async () => {
  const { rows } = await db.query(`
    SELECT (SELECT count(*)::int FROM sports.products) AS products,
           (SELECT count(*)::int FROM sports.admins) AS admins
  `);
  assert.deepEqual(rows[0], { products: 0, admins: 0 });
});
test('schema denies default public access', async () => {
  await db.exec('CREATE ROLE anonymous_shop_test');
  const { rows } = await db.query(`
    SELECT has_schema_privilege('anonymous_shop_test', 'sports', 'USAGE') AS access
  `);
  assert.equal(rows[0].access, false);
});
test('computes total in integer cents and rejects invalid totals', async () => {
  const { rows } = await db.query(`
    INSERT INTO sports.orders (subtotal_cents, discount_cents, shipping_cents)
    VALUES (21990, 2000, 1490) RETURNING id, total_cents
  `);
  assert.equal(rows[0].total_cents, 21480);
  await assert.rejects(
    db.query('INSERT INTO sports.orders (subtotal_cents, discount_cents, shipping_cents) VALUES (100, 101, 0)'),
    { code: '23514' }
  );
});
test('rejects reserving more items than exist and discounts above list price', async () => {
  const { rows } = await db.query(`
    WITH c AS (INSERT INTO sports.categories (slug, name) VALUES ('teste', 'Teste') RETURNING id),
         p AS (INSERT INTO sports.products (category_id, slug, name) SELECT id, 'teste-produto', 'Teste' FROM c RETURNING id)
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents)
    SELECT id, 'TEST-40', '40', 'Preto', 10000 FROM p RETURNING id
  `);
  const [variant] = rows;
  await db.query('INSERT INTO sports.inventory (variant_id, on_hand) VALUES ($1, 1)', [variant.id]);
  await assert.rejects(
    db.query('UPDATE sports.inventory SET reserved = 2 WHERE variant_id = $1', [variant.id]),
    { code: '23514' }
  );
  await assert.rejects(
    db.query('UPDATE sports.variants SET sale_price_cents = 20000 WHERE id = $1', [variant.id]),
    { code: '23514' }
  );
});
test('rejects duplicate webhook event identifiers from the same provider', async () => {
  const event = "INSERT INTO sports.payment_events (provider, event_id, event_type) VALUES ('test-only', 'evt-1', 'paid')";
  await db.query(event);
  await assert.rejects(db.query(event), { code: '23505' });
});
