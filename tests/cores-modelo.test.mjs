import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { catalogRepository, parseCatalogQuery } from '../server/catalog-data.mjs';
import { createStorefront } from '../server/storefront.mjs';

const db = new PGlite();
const repo = catalogRepository(db);
const ids = { estoque: randomUUID(), atendimento: randomUUID() };
let server, base;

before(async () => {
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const nome of (await readdir(dir)).filter((s) => s.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(nome, dir), 'utf8'));
  await db.exec(await readFile(new URL('025_cores_por_modelo.sql', dir), 'utf8'));  // pode repetir
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'estoque'), ($2, 'atendimento')", [ids.estoque, ids.atendimento]);
  // Produtos cadastrados depois da migração: o modelo vem do nome (Modelo X em 3 cores + 1 rascunho; Modelo Y em 1 cor).
  await db.exec(`
    INSERT INTO sports.categories (slug, name) VALUES ('campo', 'Campo') ON CONFLICT (slug) DO NOTHING;
    INSERT INTO sports.products (category_id, slug, name, published_at)
    SELECT c.id, x.slug, x.name, x.pub FROM (VALUES
      ('modelo-x-azul', 'Modelo X Élite', now() - interval '3 day'),
      ('modelo-x-preta', 'modelo x elite', now() - interval '2 day'),
      ('modelo-x-branca', 'Modelo X Elite', now() - interval '1 day'),
      ('modelo-x-rosa', 'Modelo X Elite', NULL),
      ('modelo-y', 'Modelo Y', now()),
      ('modelo-x-chromatic', 'Modelo X Elite • Chromatic', NULL)) x(slug, name, pub) JOIN sports.categories c ON c.slug = 'campo';
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, active)
    SELECT p.id, x.sku, '40', x.cor, x.preco, true FROM (VALUES
      ('modelo-x-azul', 'X-AZ-40', 'Azul e branco', 19990),
      ('modelo-x-preta', 'X-PR-40', 'Preta', 15990),
      ('modelo-x-branca', 'X-BR-40', 'Branca', 17990),
      ('modelo-x-rosa', 'X-RO-40', 'Rosa', 17990),
      ('modelo-y', 'Y-40', 'Vermelha', 12990)) x(slug, sku, cor, preco) JOIN sports.products p ON p.slug = x.slug;
    INSERT INTO sports.inventory (variant_id, on_hand, reserved) SELECT id, 3, 0 FROM sports.variants;
    UPDATE sports.inventory SET on_hand = 0 WHERE variant_id = (SELECT id FROM sports.variants WHERE sku = 'X-BR-40');
  `);
  server = express().use(createStorefront({ db, productMediaBaseUrl: 'https://cdn.example.test/photos/' })).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
  server?.closeAllConnections();
  if (server) await new Promise((resolve) => server.close(resolve));
  await db.close();
});

const modelos = (who = ids.estoque) => async (acao, dados) => {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [who]);
  await db.exec('set role authenticated');
  try { return (await db.query('select public.sc_modelos($1, $2::jsonb) r', [acao, JSON.stringify(dados)])).rows[0].r; }
  finally { await db.exec('reset role'); }
};

test('modelo vem do nome (sem acento e sem diferença de maiúsculas) para produtos novos', async () => {
  const { rows } = await db.query("SELECT slug, model_key FROM sports.products ORDER BY slug");
  const chave = Object.fromEntries(rows.map((r) => [r.slug, r.model_key]));
  assert.equal(chave['modelo-x-azul'], 'campo-modelo-x-elite');
  for (const s of ['modelo-x-preta', 'modelo-x-branca', 'modelo-x-rosa']) assert.equal(chave[s], 'campo-modelo-x-elite');
  assert.equal(chave['modelo-y'], 'campo-modelo-y');
  assert.equal(chave['modelo-x-chromatic'], 'campo-modelo-x-elite', 'nome da cor depois de • não entra');
});

test('catálogo mostra um card por modelo, com a quantidade de cores publicadas', async () => {
  const data = await repo.list(parseCatalogQuery({ ordem: 'menor-preco' }));
  assert.equal(data.total, 2, 'Modelo X e Modelo Y');
  const x = data.products.find((p) => p.slug.startsWith('modelo-x'));
  assert.equal(x.slug, 'modelo-x-preta', 'menor preço escolhe a cor mais barata');
  assert.equal(x.model_colors, 3, 'rascunho não conta');
  assert.equal(data.products.find((p) => p.slug === 'modelo-y').model_colors, 1);

  // Filtro de cor mostra a versão daquela cor.
  const azul = await repo.list(parseCatalogQuery({ cor: 'azul' }));
  assert.deepEqual(azul.products.map((p) => p.slug), ['modelo-x-azul']);
  // Todas as cores de um modelo e o mapa do site listam cada cor.
  const todas = await repo.list(parseCatalogQuery({ modelo: 'campo-modelo-x-elite' }));
  assert.deepEqual(todas.products.map((p) => p.slug).sort(), ['modelo-x-azul', 'modelo-x-branca', 'modelo-x-preta']);
  assert.equal((await repo.list({ ...parseCatalogQuery(), ungrouped: true })).total, 4);
  // Cards escolhidos à mão (destaques, favoritos) também sabem quantas cores o modelo tem.
  assert.equal((await repo.cards(['modelo-x-branca']))[0].model_colors, 3);
});

test('outras cores na página do produto: atual primeiro, depois as com estoque', async () => {
  const c = await repo.colors('modelo-x-branca');
  assert.equal(c.total, 3);
  assert.equal(c.model, 'campo-modelo-x-elite');
  assert.deepEqual(c.items.map((i) => [i.slug, i.current, i.available]),
    [['modelo-x-branca', true, false], ['modelo-x-azul', false, true], ['modelo-x-preta', false, true]]);
  assert.equal(c.items[1].color, 'Azul e branco');
  assert.equal(await repo.colors('modelo-y'), null, 'uma cor só: sem bloco');

  const html = await (await fetch(base + '/produto/modelo-x-azul')).text();
  assert.match(html, /3 cores disponíveis/);
  assert.match(html, /href="\/produto\/modelo-x-preta"[^>]*title="Preta"/);
  assert.match(html, /href="\/produto\/modelo-x-azul"[^>]*aria-current="page"/);
  assert.match(html, /title="Branca \(esgotada\)"/);
  assert.doesNotMatch(html, /modelo-x-rosa/, 'rascunho não aparece');
  const cat = await (await fetch(base + '/catalogo')).text();
  assert.match(cat, /Disponível em 3 cores/);
  assert.equal((cat.match(/data-card>/g) ?? []).length, 2);
  const todas = await (await fetch(base + '/catalogo?modelo=campo-modelo-x-elite')).text();
  assert.equal((todas.match(/data-card>/g) ?? []).length, 3);
  assert.match(todas, /Todas as cores: /);
});

test('painel: juntar e tirar cores do modelo, com permissão e auditoria', async () => {
  const m = modelos();
  let r = await m('ver', { slug: 'modelo-y' });
  assert.equal(r.cores.length, 1);
  r = await m('juntar', { slug: 'modelo-y', slugs: ['modelo-x-rosa'] });
  assert.deepEqual(r.cores.map((c) => c.slug).sort(), ['modelo-x-rosa', 'modelo-y']);
  assert.equal(r.cores.find((c) => c.slug === 'modelo-y').atual, true);

  r = await m('separar', { slug: 'modelo-x-rosa' });
  assert.equal(r.modelo, 'unico-modelo-x-rosa');
  assert.equal(r.cores.length, 1);
  r = await m('juntar', { slug: 'modelo-x-azul', slugs: ['modelo-x-rosa'] });
  assert.equal(r.cores.length, 5, 'volta para o Modelo X (4 cores + rascunho Chromatic)');

  await assert.rejects(m('juntar', { slug: 'modelo-x-azul', slugs: ['nao-existe'] }), /não existe/);
  await assert.rejects(m('juntar', { slug: 'modelo-x-azul', slugs: [] }), /pelo menos uma/);
  await assert.rejects(m('ver', { slug: 'nao-existe' }), /não encontrado/);
  await assert.rejects(modelos(ids.atendimento)('ver', { slug: 'modelo-y' }), (e) => e.code === '42501');
  const { rows } = await db.query("SELECT action FROM sports.admin_audit WHERE action LIKE 'modelo_%' ORDER BY id");
  assert.deepEqual(rows.map((a) => a.action), ['modelo_juntar', 'modelo_separar', 'modelo_juntar']);
});
