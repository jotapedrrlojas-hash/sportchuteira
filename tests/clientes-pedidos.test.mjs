import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

async function setup(t, { ate = '999' } = {}) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const nome of (await readdir(dir)).filter((n) => n.endsWith('.sql') && n.slice(0, 3) <= ate).sort()) await db.exec(await readFile(new URL(nome, dir), 'utf8'));
  return db;
}
async function pedido(db, { nome, email, fone, quando }) {
  const { rows: [o] } = await db.query("INSERT INTO sports.orders (status, subtotal_cents, shipping_cents, created_at) VALUES ('awaiting_payment', 19990, 0, $1) RETURNING id", [quando]);
  await db.query(`INSERT INTO sports.order_private_details (order_id, buyer_name, buyer_email, buyer_phone, postal_code, street, street_number, neighborhood, city, state)
    VALUES ($1, $2, $3, $4, '01001000', 'Rua', '1', 'Centro', 'São Paulo', 'SP')`, [o.id, nome, email, fone]);
  return o.id;
}

test('migration 034 fills customers from past orders: one per e-mail, latest name and phone, orders linked', async (t) => {
  const db = await setup(t, { ate: '033' });
  await pedido(db, { nome: 'Ana Souza', email: 'ana@example.test', fone: '11911111111', quando: '2026-11-01T10:00:00Z' });
  await pedido(db, { nome: 'Ana S. Lima', email: 'ANA@example.test ', fone: '11922222222', quando: '2026-11-20T10:00:00Z' });
  await pedido(db, { nome: 'Bruno Alves', email: 'bruno@example.test', fone: '21933333333', quando: '2026-11-05T10:00:00Z' });
  await db.exec(await readFile(new URL('../db/migrations/034_clientes_dos_pedidos.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/migrations/034_clientes_dos_pedidos.sql', import.meta.url), 'utf8')); // pode repetir
  const { rows } = await db.query(`SELECT c.full_name, c.email, c.phone, count(o.id)::int pedidos FROM sports.customers c
    LEFT JOIN sports.orders o ON o.customer_id = c.id GROUP BY c.id ORDER BY c.email`);
  assert.deepEqual(rows, [
    { full_name: 'Ana S. Lima', email: 'ana@example.test', phone: '11922222222', pedidos: 2 },
    { full_name: 'Bruno Alves', email: 'bruno@example.test', phone: '21933333333', pedidos: 1 }]);
  assert.equal((await db.query('SELECT count(*)::int n FROM sports.orders WHERE customer_id IS NULL')).rows[0].n, 0);
});

test('panel "Clientes" lists the customer created by an order', async (t) => {
  const db = await setup(t);
  const id = await pedido(db, { nome: 'Carla Dias', email: 'carla@example.test', fone: '31944444444', quando: new Date().toISOString() });
  await db.query('SELECT sports.salvar_cliente_do_pedido($1)', [id]);
  const admin = randomUUID();
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'superadmin')", [admin]);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [admin]);
  await db.exec('set role authenticated');
  const { rows: [r] } = await db.query("SELECT public.sc_painel('clientes', '{}'::jsonb) r").catch(async (e) => {
    await db.exec('reset role'); throw e; });
  await db.exec('reset role');
  assert.equal(r.r.length, 1);
  assert.equal(r.r[0].nome, 'Carla Dias');
  assert.equal(r.r[0].email, 'carla@example.test');
  assert.equal(r.r[0].pedidos, 1);
});
