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
  await db.exec(await readFile(new URL('028_editar_lote.sql', dir), 'utf8'));  // pode repetir
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'estoque'), ($2, 'marketing')", [ids.estoque, ids.marketing]);
  await db.exec(`
    INSERT INTO sports.categories (slug, name) VALUES ('campo', 'Campo') ON CONFLICT (slug) DO NOTHING;
    INSERT INTO sports.products (category_id, slug, name, description) SELECT id, x.slug, x.nome, 'Texto antigo' FROM sports.categories,
      (VALUES ('alfa', 'Alfa FG'), ('beta', 'Beta FG'), ('promo', 'Promo FG'), ('vazio', 'Vazio FG')) x(slug, nome) WHERE sports.categories.slug = 'campo';
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, sale_price_cents, unlimited_stock)
    SELECT p.id, x.sku, x.t, 'Preta', x.preco, x.promo, true FROM (VALUES
      ('alfa', 'A-40', '40', 14900, NULL::int), ('alfa', 'A-41', '41', 15900, NULL),
      ('beta', 'B-40', '40', 14900, NULL), ('promo', 'P-40', '40', 19900, 15900)) x(slug, sku, t, preco, promo)
    JOIN sports.products p ON p.slug = x.slug;
  `);
});
after(() => db.close());

const rpc = (who = ids.estoque) => async (acao, dados) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [who]);
  await db.exec('set role authenticated');
  try { return (await db.query('select public.sc_editar_lote($1, $2::jsonb) r', [acao, JSON.stringify(dados)])).rows[0].r; }
  finally { await db.exec('reset role'); }
};
const precos = async (slug) => (await db.query('SELECT array_agg(v.price_cents ORDER BY v.sku) a FROM sports.variants v JOIN sports.products p ON p.id = v.product_id WHERE p.slug = $1', [slug])).rows[0].a;
const descricao = async (slug) => (await db.query('SELECT description FROM sports.products WHERE slug = $1', [slug])).rows[0].description;

test('lista com faixa de preço e filtros', async () => {
  const r = rpc();
  const lista = await r('listar', {});
  assert.deepEqual(lista.map((p) => p.slug), ['alfa', 'beta', 'promo', 'vazio']);
  const alfa = lista[0];
  assert.equal(alfa.preco_min, 14900); assert.equal(alfa.preco_max, 15900); assert.equal(alfa.variantes, 2); assert.equal(alfa.descricao, 'Texto antigo');
  assert.deepEqual((await r('listar', { busca: 'B-40' })).map((p) => p.slug), ['beta']);
  assert.deepEqual(await r('listar', { situacao: 'publicado' }), []);
  await assert.rejects(rpc(ids.marketing)('listar', {}), (e) => e.code === '42501');
});

test('salva preço em todas as numerações e descrição de vários produtos de uma vez', async () => {
  const r = rpc();
  assert.equal(await r('salvar', { itens: [
    { slug: 'alfa', preco_centavos: '17990', preco_min_anterior: 14900, preco_max_anterior: 15900, descricao: 'Nova', descricao_anterior: 'Texto antigo' },
    { slug: 'beta', descricao: 'Só a descrição' },
    { slug: 'promo', preco_centavos: '21990' },
  ] }), 3);
  assert.deepEqual(await precos('alfa'), [17990, 17990]);
  assert.equal(await descricao('alfa'), 'Nova');
  assert.deepEqual(await precos('beta'), [14900]);
  assert.equal(await descricao('beta'), 'Só a descrição');
  assert.deepEqual(await precos('promo'), [21990]);
});

test('recusa o lote inteiro se um produto tiver problema', async () => {
  const r = rpc();
  const tenta = (itens, re) => assert.rejects(r('salvar', { itens }), re);
  await tenta([{ slug: 'beta', preco_centavos: '9990' }, { slug: 'promo', preco_centavos: '15900' }], /promocional/);
  assert.deepEqual(await precos('beta'), [14900], 'nada salvo');
  await tenta([{ slug: 'alfa', descricao: 'x', descricao_anterior: 'Texto antigo' }], /mudou/);
  await tenta([{ slug: 'alfa', preco_centavos: '18990', preco_min_anterior: 14900 }], /mudou/);
  await tenta([{ slug: 'vazio', preco_centavos: '18990' }], /numerações/);
  await tenta([{ slug: 'alfa', preco_centavos: '0' }], /Preço inválido/);
  await tenta([{ slug: 'alfa', descricao: 'x'.repeat(4001) }], /4\.000/);
  await tenta([{ slug: 'alfa' }], /Nada para salvar/);
  await tenta([{ slug: 'alfa', descricao: 'a' }, { slug: 'alfa', descricao: 'b' }], /repetido/);
  await tenta([{ slug: 'nao-existe', descricao: 'a' }], /não encontrado/);
  await assert.rejects(rpc(ids.marketing)('salvar', { itens: [{ slug: 'alfa', descricao: 'a' }] }), (e) => e.code === '42501');
  const { rows } = await db.query("SELECT count(*)::int n FROM sports.admin_audit WHERE action = 'editar_lote'");
  assert.equal(rows[0].n, 3);
});

test('publica e volta para rascunho em lote (029); perfil estoque não publica', async () => {
  await db.exec(await readFile(new URL('../db/migrations/029_publicar_lote.sql', import.meta.url), 'utf8'));
  const gerente = randomUUID();
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'gerente')", [gerente]);
  const r = rpc(gerente);
  const publicado = async (slug) => (await db.query('SELECT published_at IS NOT NULL p FROM sports.products WHERE slug = $1', [slug])).rows[0].p;
  assert.equal(await r('salvar', { itens: [{ slug: 'alfa', publicar: true, publicado_anterior: false }, { slug: 'beta', publicar: true, descricao: 'Pronta' }] }), 2);
  assert.equal(await publicado('alfa'), true);
  assert.equal(await publicado('beta'), true);
  assert.equal(await descricao('beta'), 'Pronta');
  await assert.rejects(r('salvar', { itens: [{ slug: 'promo', publicar: true }, { slug: 'vazio', publicar: true }] }), /numerações ativas/);
  assert.equal(await publicado('promo'), false, 'lote desfeito');
  await assert.rejects(r('salvar', { itens: [{ slug: 'alfa', publicar: false, publicado_anterior: false }] }), /mudou/);
  await assert.rejects(rpc()('salvar', { itens: [{ slug: 'alfa', publicar: false }] }), /perfil não pode publicar/);
  await assert.rejects(r('salvar', { itens: [{ slug: 'alfa', publicar: 'sim' }] }), /Situação inválida/);
  assert.equal(await r('salvar', { itens: [{ slug: 'alfa', publicar: false, publicado_anterior: true }] }), 1);
  assert.equal(await publicado('alfa'), false);
  assert.deepEqual((await r('listar', { situacao: 'publicado' })).map((p) => p.slug), ['beta']);
});
