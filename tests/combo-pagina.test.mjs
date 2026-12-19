// Página de combo (expositor): sem numeração nem "Leve mais", com escolha de uma chuteira que entra junto no carrinho.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createStorefront } from '../server/storefront.mjs';
import { createLojaCheckout } from '../server/loja-checkout.mjs';
import { createParadiseClient } from '../server/paradise.mjs';

const dir = new URL('../db/migrations/', import.meta.url);
const origin = 'https://loja.example.test';
const EXPO = 'campo-expositor-magnetico-com-led-para-chuteiras-e-tenis-branco-branco';

test('expositor: página própria, consulta da chuteira e os dois itens no carrinho com o desconto da regra', async (t) => {
  const db = new PGlite();
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  for (const n of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(n, dir), 'utf8'));
  await db.exec("INSERT INTO sports.categories (slug, name, department) VALUES ('campo', 'Campo', 'chuteiras') ON CONFLICT (slug) DO NOTHING");
  for (const [slug, nome, preco] of [[EXPO, 'Expositor LED', 23200], ['bota', 'Chuteira Bota', 14900]]) {
    await db.query("INSERT INTO sports.products (category_id, slug, name, published_at) SELECT id, $1, $2, now() FROM sports.categories WHERE slug = 'campo'", [slug, nome]);
    for (const n of ['32', '40']) await db.query("INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock) SELECT id, $2, $3, 'Branco', $4, true FROM sports.products WHERE slug = $1", [slug, slug + '-' + n, n, preco]);
  }
  await db.query(`INSERT INTO sports.campaigns (name, benefit, value, scope, product_slugs, min_quantity, min_subtotal_cents, starts_at, ends_at, combo_scope, combo_value, combo_label) VALUES
    ('Combo Expositor', 'percent', 50, 'products', ARRAY[$1], 1, 0, now() - interval '1 hour', now() + interval '1 day', 'department', 'chuteiras', 'uma chuteira'),
    ('Leve 2', 'fixed', 5000, 'all', '{}', 2, 5001, now() - interval '1 hour', now() + interval '1 day', null, null, null)`, [EXPO]);
  const client = createParadiseClient({ apiKey: 'k'.repeat(40), baseUrl: 'https://gateway.example.test', storeId: '1', fetchImpl: async () => { throw new Error('sem rede'); } });
  const app = express().use(createStorefront({ db, checkout: ({ render }) => createLojaCheckout({ db, gateways: { paradise: { client, webhookToken: 'w'.repeat(40) } }, origin, render, log: () => {} }) }));
  const server = app.listen(0);
  t.after(async () => { server.close(); await db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const html = async (p, cookie = '') => (await fetch(base + p, { headers: { cookie } })).text();
  const add = (body) => fetch(base + '/carrinho/adicionar', { method: 'POST', redirect: 'manual', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });

  const pdp = await html('/produto/' + EXPO);
  assert.match(pdp, /data-combo-pick/);
  assert.match(pdp, /type="hidden" name="variante" value="32\|Branco"/);
  assert.doesNotMatch(pdp, /class="size-picker"|data-vol-qty|Tabela de medidas|<summary>(Tamanhos|Numerações)/);
  const outra = await html('/produto/bota');
  assert.match(outra, /class="size-picker"/);
  assert.match(outra, /data-vol-qty/);
  assert.doesNotMatch(outra, /data-combo-pick|data-combo-dialog/);

  const lista = await (await fetch(base + '/combo/chuteiras')).json();
  assert.deepEqual([lista.itens.map((i) => i.slug), lista.mais], [['bota'], false], 'o expositor não aparece na lista');
  assert.deepEqual((await (await fetch(base + '/combo/chuteiras?q=inexistente')).json()).itens, []);
  const { tamanhos } = await (await fetch(`${base}/combo/chuteira/bota?com=${EXPO}`)).json();
  assert.deepEqual(tamanhos[1], { valor: '40|Branco', numero: '40', cor: '', separado: 38100, total: 19050 });
  assert.equal((await fetch(`${base}/combo/chuteira/bota?com=bota`)).status, 404);

  const ok = await add({ slug: EXPO, variante: '32|Branco', quantidade: '1', combo_slug: 'bota', combo_variante: '40|Branco' });
  assert.equal(ok.headers.get('location'), '/carrinho');
  const cart = await html('/carrinho', ok.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '));
  assert.match(cart, /Combo Expositor<\/dt><dd>− R\$\s190,50/);
  assert.match(cart, /Chuteira Bota <small>nº 40/);
  assert.match(cart, /Expositor LED <small>1×/, 'sem numeração no expositor');

  const semNumero = await add({ slug: EXPO, variante: '32|Branco', combo_slug: 'bota', combo_variante: '' });
  assert.match(semNumero.headers.get('location'), /erro=numeracao/);
  assert.equal(semNumero.headers.getSetCookie().some((c) => /bota/.test(decodeURIComponent(c))), false, 'nada entra pela metade');
  const sozinho = await add({ slug: EXPO, variante: '32|Branco' });
  assert.equal(sozinho.headers.get('location'), '/carrinho', 'dá para comprar só o expositor');
  // Em qualquer outro produto, os campos de combo são ignorados.
  const ignora = await add({ slug: 'bota', variante: '40|Branco', combo_slug: EXPO, combo_variante: '32|Branco' });
  assert.doesNotMatch(await html('/carrinho', ignora.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')), /Expositor LED/);
});
