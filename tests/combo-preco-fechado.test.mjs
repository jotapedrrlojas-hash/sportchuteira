// Combo com preço fechado (migração 063): "2 produtos por R$ X", no cálculo do carrinho, no pedido e na loja.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createStorefront } from '../server/storefront.mjs';
import { merchRepository } from '../server/catalogo-comercial.mjs';
import { textoRegra, faltaTexto } from '../admin-web/regra-promocao.mjs';

const dir = new URL('../db/migrations/', import.meta.url);
const brl = (c) => 'R$ ' + (c / 100).toFixed(2).replace('.', ',');
async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  for (const n of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(n, dir), 'utf8'));
  await db.exec("INSERT INTO sports.categories (slug, name, department) VALUES ('campo', 'Campo', 'chuteiras') ON CONFLICT (slug) DO NOTHING");
  const admin = randomUUID();
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'marketing')", [admin]);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [admin]);
  for (const [slug, nome, preco] of [['a', 'Chuteira A', 20000], ['b', 'Chuteira B', 15000], ['c', 'Chuteira C', 10000], ['fora', 'Fora do Combo', 50000]]) {
    await db.query("INSERT INTO sports.products (category_id, slug, name, published_at) SELECT id, $1, $2, now() FROM sports.categories WHERE slug = 'campo'", [slug, nome]);
    for (const tam of ['40', '41']) await db.query('INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock) SELECT id, $2, $3, $4, $5, true FROM sports.products WHERE slug = $1', [slug, slug + '-' + tam, tam, 'Preta', preco]);
  }
  const campanha = async (acao, dados = {}) => (await db.query('SELECT public.sc_campanha($1, $2::jsonb) r', [acao, JSON.stringify(dados)])).rows[0].r;
  const carrinho = async (linhas) => (await db.query('SELECT sports.campaign_benefits($1::jsonb) r', [JSON.stringify(Object.entries(linhas).map(([sku, quantity]) => ({ sku, quantity })))])).rows[0].r;
  return { db, campanha, carrinho };
}
const combo = (extra = {}) => ({ nome: 'Combo 2 produtos', beneficio: 'bundle', valor: 25000, escopo: 'products', produtos: ['a', 'b', 'c'], qtd_minima: 2,
  inicio: new Date(Date.now() - 3600e3).toISOString(), fim: new Date(Date.now() + 86400e3).toISOString(), ...extra });

test('quaisquer 2 por preço fechado: fecha o total, repete a cada par e nunca encarece', async (t) => {
  const { campanha, carrinho } = await setup(t);
  await campanha('criar', combo());
  const off = async (l) => (await carrinho(l)).discount_cents;
  assert.equal(await off({ 'a-40': 1 }), 0);
  assert.equal(await off({ 'a-40': 1, 'b-40': 1 }), 10000, '350 vira 250');
  assert.equal(await off({ 'a-40': 2 }), 15000, 'duas unidades do mesmo também valem');
  assert.equal(await off({ 'a-40': 1, 'a-41': 1 }), 15000);
  assert.equal(await off({ 'a-40': 1, 'b-40': 1, 'fora-40': 1 }), 10000, 'o item de fora é cobrado inteiro');
  assert.equal(await off({ 'b-40': 1, 'c-40': 1 }), 0, '250 separados: sem desconto');
  assert.equal(await off({ 'a-40': 2, 'b-40': 2 }), 15000 + 5000, 'dois combos');
  assert.equal(await off({ 'a-40': 2, 'b-40': 1 }), 15000, 'a 3ª unidade é cobrada inteira');
  const { hints } = await carrinho({ 'a-40': 1 });
  assert.equal(faltaTexto(hints[0], brl), 'Falta 1 item para fechar o combo de 2 por R$ 250,00');
  assert.deepEqual((await carrinho({ 'fora-40': 1 })).hints, []);
});

test('um de cada: só fecha com todos, e some se um deles sair da loja', async (t) => {
  const { db, campanha, carrinho } = await setup(t);
  await campanha('criar', combo({ produtos: ['a', 'b'], combo_cada: true, valor: 29990, qtd_minima: 1 }));
  const [linha] = await campanha('listar');
  assert.deepEqual([linha.combo_cada, linha.qtd_minima, linha.valor], [true, 2, 29990]);
  assert.equal((await carrinho({ 'a-40': 2 })).discount_cents, 0, 'dois do mesmo não fecham');
  assert.equal((await carrinho({ 'a-40': 1, 'b-41': 1 })).discount_cents, 5010);
  assert.equal((await carrinho({ 'a-40': 2, 'a-41': 1, 'b-41': 2 })).discount_cents, 10020);
  const { hints } = await carrinho({ 'a-40': 1 });
  assert.equal(faltaTexto(hints[0], brl), 'Adicione Chuteira B para fechar o combo por R$ 299,90');
  await db.exec("UPDATE sports.products SET name = 'Chuteira A' WHERE slug = 'b'; UPDATE sports.variants SET color_label = 'Azul' WHERE sku LIKE 'b-%'");
  assert.equal((await carrinho({ 'a-40': 1 })).hints[0].missing_combo, 'Chuteira A (Azul)', 'nomes iguais levam a cor');
  const repo = () => merchRepository(db, { log: () => {}, ttl: 0 });
  const [c] = (await repo().productCampaigns(['a'])).a;
  assert.deepEqual([c.bundle_each, c.bundle_products.map((p) => p.slug)], [true, ['a', 'b']]);
  await db.exec("UPDATE sports.variants SET active = false WHERE sku LIKE 'b-%'");
  assert.deepEqual((await carrinho({ 'a-40': 1 })).hints, []);
  assert.deepEqual((await repo().productCampaigns(['a'])).a, undefined);
  assert.deepEqual(await repo().activeCampaigns(), []);
});

test('travas do painel e maior desconto por compra', async (t) => {
  const { db, campanha, carrinho } = await setup(t);
  const recusa = (extra, re) => assert.rejects(campanha('criar', combo(extra)), re);
  await recusa({ valor: 40000 }, /menor que comprar os itens separados/);
  await recusa({ valor: 299 }, /mais de 90% de desconto/);
  await recusa({ valor: '' }, /Informe o preço/);
  await recusa({ qtd_minima: 1 }, /2 a 10 itens/);
  await recusa({ produtos: ['a'], combo_cada: true }, /2 a 10 itens/);
  await recusa({ escopo: 'all', combo_cada: true }, /escolha os produtos/);
  assert.equal((await db.query('SELECT count(*)::int n FROM sports.campaigns')).rows[0].n, 0, 'regra recusada não fica gravada');
  await campanha('criar', combo());
  await campanha('criar', combo({ nome: 'Dez por cento', beneficio: 'percent', valor: 10, escopo: 'all', produtos: [], qtd_minima: 1 }));
  assert.equal((await carrinho({ 'a-40': 1, 'b-40': 1 })).discount_cents, 10000, 'não soma com os 10%');
  assert.equal((await carrinho({ 'a-40': 1 })).discount_cents, 2000);
});

test('pedido grava o desconto do combo com os preços do banco', async (t) => {
  const { db, campanha } = await setup(t);
  await campanha('criar', combo());
  const { rows: [o] } = await db.query("INSERT INTO sports.orders (subtotal_cents, shipping_cents, discount_cents) VALUES (35000, 1500, 0) RETURNING id").catch((e) => { throw new Error('pedido: ' + e.message); });
  await db.query("INSERT INTO sports.order_items (order_id, variant_id, sku_snapshot, product_snapshot, size_snapshot, color_snapshot, quantity, unit_price_cents) SELECT $1, v.id, v.sku, v.sku, v.size_label, v.color_label, 1, v.price_cents FROM sports.variants v WHERE v.sku IN ('a-40', 'b-40')", [o.id]);
  const { rows: [{ r }] } = await db.query('SELECT sports.apply_order_campaigns($1::uuid) r', [o.id]);
  assert.deepEqual([r.discount_cents, r.total_cents], [10000, 26500]);
  assert.deepEqual((await db.query('SELECT campaign_name, benefit, discount_cents FROM sports.order_campaigns')).rows, [{ campaign_name: 'Combo 2 produtos', benefit: 'discount', discount_cents: 10000 }]);
});

test('página do produto mostra o combo e os outros produtos', async (t) => {
  const { db, campanha } = await setup(t);
  await campanha('criar', combo({ produtos: ['a', 'b'], combo_cada: true, valor: 29990, principal: true }));
  const app = express().use(createStorefront({ db, log: () => {} }));
  const server = app.listen(0); t.after(() => server.close());
  await new Promise((ok) => server.once('listening', ok));
  const get = async (p) => (await fetch(`http://127.0.0.1:${server.address().port}${p}`)).text();
  const html = await get('/produto/a');
  assert.match(html, /Combo: 2 por R\$\s299,90/);
  assert.match(html, /Leve Chuteira A \+ Chuteira B por R\$\s299,90\./);
  assert.match(html, /bundle-items"><li><a href="\/produto\/b"/);
  assert.doesNotMatch(html, /Leve mais, pague menos/);
  assert.match(await get('/'), /Leve Chuteira A \+ Chuteira B por R\$\s299,90/);
});

test('texto do combo e reversão sem apagar campanha', async (t) => {
  assert.equal(textoRegra({ benefit: 'bundle', value: 29990, scope: 'department', scope_value: 'chuteiras', min_quantity: 2 }, brl), 'Leve 2 chuteiras por R$ 299,90');
  const { db, campanha } = await setup(t);
  const { id } = await campanha('criar', combo());
  await db.exec(await readFile(new URL('../reverter/063_combo_preco_fechado_down.sql', dir), 'utf8'));
  assert.deepEqual((await db.query('SELECT benefit, active FROM sports.campaigns')).rows, [{ benefit: 'bundle', active: false }]);
  await assert.rejects(campanha('ativar', { id }), /campaigns_bundle_off/);
  for (let i = 0; i < 2; i++) await db.exec(await readFile(new URL('063_combo_preco_fechado.sql', dir), 'utf8'));
  await db.exec(await readFile(new URL('064_combo_produto_escolhido.sql', dir), 'utf8'));
  await campanha('ativar', { id });
});

// Migração 064: "qualquer chuteira + produto X".
const maisX = (extra = {}) => combo({ nome: 'Chuteira + X', beneficio: 'percent', valor: 10, escopo: 'department', alvo: 'chuteiras', produtos: [], qtd_minima: 1, combo_escopo: 'products', combo_produtos: ['x'], ...extra });
async function comX(t) {
  const s = await setup(t);
  await s.db.exec(`INSERT INTO sports.products (category_id, slug, name, published_at) SELECT id, 'x', 'Garrafa X', now() FROM sports.categories WHERE slug = 'garrafas-hidratacao';
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock) SELECT id, 'x-u', 'Único', 'Azul', 5000, true FROM sports.products WHERE slug = 'x'`);
  return s;
}

test('qualquer chuteira + produto X: só com os dois no carrinho', async (t) => {
  const { db, campanha, carrinho } = await comX(t);
  await campanha('criar', maisX());
  const off = async (l) => (await carrinho(l)).discount_cents;
  assert.equal(await off({ 'a-40': 2 }), 0);
  assert.equal(await off({ 'x-u': 2 }), 0);
  assert.equal(await off({ 'a-40': 1, 'x-u': 1 }), 2500);
  assert.equal(await off({ 'fora-40': 1, 'x-u': 1 }), 5500, 'qualquer chuteira');
  const falta = async (l) => faltaTexto((await carrinho(l)).hints[0], brl);
  assert.equal(await falta({ 'a-40': 1 }), 'Adicione Garrafa X para liberar o desconto');
  assert.equal(await falta({ 'x-u': 1 }), 'Falta 1 chuteira para liberar o desconto');
  await db.exec("UPDATE sports.variants SET active = false WHERE sku = 'x-u'");
  assert.deepEqual((await carrinho({ 'a-40': 1 })).hints, [], 'X esgotado: a loja não sugere');
  assert.equal((await merchRepository(db, { log: () => {}, ttl: 0 }).productCampaigns(['a'])).a, undefined);
});

test('produto X que também é chuteira não conta duas vezes; desconto em reais; validações', async (t) => {
  const { campanha, carrinho } = await comX(t);
  await campanha('criar', maisX({ combo_produtos: ['c'], beneficio: 'fixed', valor: 3000, minimo: 3001 }));
  const off = async (l) => (await carrinho(l)).discount_cents;
  assert.equal(await off({ 'c-40': 1 }), 0, 'uma unidade sozinha não é combo');
  assert.equal(faltaTexto((await carrinho({ 'c-40': 1 })).hints[0], brl), 'Falta 1 chuteira para liberar o desconto');
  assert.equal(await off({ 'c-40': 2 }), 3000);
  assert.equal(await off({ 'a-40': 1, 'c-40': 1 }), 3000);
  assert.equal(await off({ 'a-40': 1, 'b-40': 1 }), 0);
  await assert.rejects(campanha('criar', maisX({ combo_produtos: [] })), /escolha de 1 a 100/);
  await assert.rejects(campanha('criar', maisX({ combo_produtos: ['nao-existe'] })), /não existe/);
  assert.equal(textoRegra({ benefit: 'fixed', value: 3000, min_subtotal_cents: 3001, scope: 'department', scope_value: 'chuteiras', min_quantity: 1, combo_label: 'Garrafa X' }, brl), 'Na compra de 1 chuteira levando também Garrafa X, ganhe R$ 30,00 de desconto');
});

test('loja: chuteira leva ao produto X, e o produto X leva às chuteiras', async (t) => {
  const { db, campanha } = await comX(t);
  const { id } = await campanha('criar', maisX());
  const app = express().use(createStorefront({ db, log: () => {} }));
  const server = app.listen(0); t.after(() => server.close());
  await new Promise((ok) => server.once('listening', ok));
  const get = async (p) => (await fetch(`http://127.0.0.1:${server.address().port}${p}`)).text();
  const a = await get('/produto/a');
  assert.match(a, /Combo: 10% de desconto/);
  assert.match(a, /Na compra de 1 chuteira levando também Garrafa X, ganhe 10% de desconto\./);
  assert.match(a, /bundle-items"><li><a href="\/produto\/x"/);
  assert.match(await get('/produto/x'), /class="bundle-more" href="\/catalogo\?departamento=chuteiras"/);
  await db.exec(await readFile(new URL('../reverter/064_combo_produto_escolhido_down.sql', dir), 'utf8'));
  await assert.rejects(campanha('ativar', { id }), /campaigns_combo_products_off/);
  for (let i = 0; i < 2; i++) await db.exec(await readFile(new URL('064_combo_produto_escolhido.sql', dir), 'utf8'));
  await campanha('ativar', { id });
});
