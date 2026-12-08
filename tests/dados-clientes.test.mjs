import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const nome of (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(nome, dir), 'utf8'));
  return db;
}
async function pedido(db, { nome, email, quando, status = 'awaiting_payment', cidade = 'São Paulo', uf = 'SP', cep = '01001000', complemento = null }) {
  const { rows: [o] } = await db.query('INSERT INTO sports.orders (status, subtotal_cents, shipping_cents, created_at) VALUES ($1, 19990, 0, $2) RETURNING id, order_number', [status, quando]);
  await db.query(`INSERT INTO sports.order_private_details (order_id, buyer_name, buyer_email, buyer_phone, postal_code, street, street_number, complement, neighborhood, city, state)
    VALUES ($1, $2, $3, '11912345678', $4, 'Rua das Flores', '120', $5, 'Centro', $6, $7)`, [o.id, nome, email, cep, complemento, cidade, uf]);
  await db.query('SELECT sports.salvar_cliente_do_pedido($1)', [o.id]);
  return o;
}
async function como(db, role, fn) {
  const admin = randomUUID();
  await db.query('INSERT INTO sports.admins (subject_id, role) VALUES ($1, $2)', [admin, role]);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [admin]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const rpc = async (db, acao, dados) => (await db.query('SELECT public.sc_dados_clientes($1, $2::jsonb) r', [acao, JSON.stringify(dados)])).rows[0].r;

test('sc_dados_clientes: list with city, paid total and last order; detail with address and history; audited', async (t) => {
  const db = await setup(t);
  await pedido(db, { nome: 'Ana Souza', email: 'ana@example.test', quando: '2026-11-01T10:00:00Z', status: 'delivered', cidade: 'Campinas' });
  const ultimo = await pedido(db, { nome: 'Ana Souza', email: 'ana@example.test', quando: '2026-11-20T10:00:00Z', cidade: 'Santos', cep: '11010000', complemento: 'Apto 12' });
  await pedido(db, { nome: 'Bruno Alves', email: 'bruno@example.test', quando: '2026-11-05T10:00:00Z', status: 'confirmed', cidade: 'Rio de Janeiro', uf: 'RJ' });

  const { lista, busca, detalhe, comprador } = await como(db, 'atendimento', async () => {
    const lista = await rpc(db, 'listar', {});
    const busca = await rpc(db, 'listar', { busca: 'rio de janeiro' });
    const detalhe = await rpc(db, 'detalhe', { id: lista[0].id });
    const comprador = await rpc(db, 'comprador', { numero: String(ultimo.order_number) });
    return { lista, busca, detalhe, comprador };
  });
  assert.deepEqual(lista.map((c) => [c.nome, c.cidade, c.pedidos, c.pagos, c.total_pago]), [
    ['Ana Souza', 'Santos / SP', 2, 1, 19990], ['Bruno Alves', 'Rio de Janeiro / RJ', 1, 1, 19990]]);
  assert.deepEqual(busca.map((c) => c.nome), ['Bruno Alves']);
  assert.equal(detalhe.email, 'ana@example.test');
  assert.equal(detalhe.pedidos.length, 2);
  assert.deepEqual(detalhe.pedidos[0].endereco, { cep: '11010000', rua: 'Rua das Flores', numero: '120', complemento: 'Apto 12', bairro: 'Centro', cidade: 'Santos', uf: 'SP' });
  assert.equal(comprador.telefone, '11912345678');
  assert.equal(comprador.endereco.cidade, 'Santos');
  const { rows } = await db.query("SELECT action FROM sports.admin_audit WHERE action IN ('ver_cliente', 'ver_comprador') ORDER BY id");
  assert.deepEqual(rows.map((r) => r.action), ['ver_cliente', 'ver_comprador']);
});

test('sc_dados_clientes: marketing and anonymous users cannot read personal data', async (t) => {
  const db = await setup(t);
  await pedido(db, { nome: 'Ana Souza', email: 'ana@example.test', quando: '2026-11-01T10:00:00Z' });
  await assert.rejects(como(db, 'marketing', () => rpc(db, 'listar', {})), /permission|privilege/i);
  await db.exec('set role anon');
  try { await assert.rejects(rpc(db, 'listar', {}), /permission/i); } finally { await db.exec('reset role'); }
});

test('db/verificar_migracoes.sql reports every migration in this folder as applied', async (t) => {
  const db = await setup(t);
  const { rows } = await db.query(await readFile(new URL('../db/verificar_migracoes.sql', import.meta.url), 'utf8'));
  const nomes = (await readdir(new URL('../db/migrations/', import.meta.url))).filter((n) => n.endsWith('.sql') && n >= '013').map((n) => n.replace('.sql', ''));
  for (const n of nomes) assert.equal(rows.find((r) => r.migracao === n)?.situacao, 'ok', n);
});
