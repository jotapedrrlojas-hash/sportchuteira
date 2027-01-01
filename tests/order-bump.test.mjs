// Order bump (migração 082): carrinho, regras comerciais, pedido, pagamentos, painel e métricas, com todas as migrações.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createStorefront } from '../server/storefront.mjs';
import { createLojaCheckout } from '../server/loja-checkout.mjs';
import { createParadiseClient } from '../server/paradise.mjs';
import { createInfinitePayCardClient } from '../server/infinitepay-card.mjs';
import { parseExtra } from '../server/order-bump.mjs';
import { orderBumpCard, tamanhoTexto, precoOferta, paraCentavos } from '../admin-web/order-bump-card.mjs';

const origin = 'https://loja.example.test';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari';
const dir = new URL('../db/migrations/', import.meta.url);
const ha = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const em = (h) => ha(-h);
let db, server, base, loja, admin, craques;
let ips = 0;
const pix = new Map(), links = [], vendas = new Map(), logs = [];

/** Um navegador com cookies próprios. */
function navegador(ua = UA) {
  const jar = new Map(), ip = `10.0.0.${++ips}`; // um IP por cliente: /finalizar aceita 10 envios por minuto de cada um
  const ir = async (path, form = null, headers = {}) => {
    const res = await fetch(base + path, { method: form ? 'POST' : 'GET', redirect: 'manual', body: form ? new URLSearchParams(form).toString() : undefined,
      headers: { 'user-agent': ua, 'x-forwarded-for': ip, ...(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...(form ? { origin, 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers } });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v); }
    return { status: res.status, location: res.headers.get('location'), html: await res.text() };
  };
  const por = (slug, variante = '40|Preta', quantidade = 1) => ir('/carrinho/adicionar', { slug, variante, quantidade });
  const extra = (acao, d = {}) => ir('/carrinho/adicional', { acao, ...d });
  const carrinho = async () => (await ir('/carrinho')).html;
  const dados = (html, d = {}) => ({ nome: 'Cliente Teste', email: 'cliente@example.test', telefone: '(11) 90000-0000', cpf: '529.982.247-25', cep: '01001-000', rua: 'Praça da Sé', numero: '1', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP', aceite: 'on', pagamento: 'pix',
    frete: /name="frete" value="([^"]+)"/.exec(html)[1], ...Object.fromEntries(['tentativa', 'validade', 'adicional'].map((k) => [k, new RegExp(`name="${k}" value="([^"]*)"`).exec(html)[1]])), ...d });
  const finalizar = async (d) => { const f = await ir('/finalizar'); return { form: f.html, ...(await ir('/finalizar', dados(f.html, d))) }; };
  return { jar, ir, por, extra, carrinho, dados, finalizar };
}
const rpc = async (acao, dados = {}) => (await db.query('SELECT public.sc_order_bump($1, $2::jsonb) r', [acao, JSON.stringify(dados)])).rows[0].r;
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const total = (html) => /class="total"><dt>[^<]*<\/dt><dd[^>]*>([^<]+)</.exec(html)[1].replace(/\s/g, ' ');
const estado = (html) => /data-estado="(\w+)"/.exec(html)?.[1] ?? null;
const pedidoDe = async (location) => (await q('SELECT id, order_number::text numero, subtotal_cents, discount_cents, shipping_cents, total_cents, status FROM sports.orders WHERE id = $1', [location.split('?')[0].split('/').pop()]))[0];
const oferta = (d = {}) => ({ nome: 'Expositor LED', titulo: 'Complete seu pedido', produto: 'expositor-led', skus: [], modo: 'price', valor: 11600, escopo: 'all', alvos: [], qtd_minima: 1, qtd_maxima: 2, prioridade: 1, inicio: ha(1), fim: em(24), ativa: true, ...d });
/** Deixa só a oferta do teste no ar. */
const soEsta = async (d) => { await db.query('UPDATE sports.order_bumps SET active = false'); return (await rpc('salvar', oferta(d))).id; };
// Métricas são gravadas depois da resposta.
const ate = async (fn) => { for (let i = 0; i < 40; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail('não aconteceu a tempo'); };

before(async () => {
  db = new PGlite();
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  for (const n of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(n, dir), 'utf8'));
  await db.exec(`INSERT INTO sports.categories (slug, name, department) VALUES ('campo', 'Campo', 'chuteiras'), ('acess', 'Acessórios', 'acessorios') ON CONFLICT (slug) DO NOTHING;`);
  const produto = async (slug, nome, cat, variantes) => {
    const [p] = await q('INSERT INTO sports.products (category_id, slug, name, published_at) VALUES ((SELECT id FROM sports.categories WHERE slug = $1), $2, $3, now()) RETURNING id', [cat, slug, nome]);
    for (const [sku, tam, cor, preco, estoque] of variantes) {
      const [v] = await q('INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [p.id, sku, tam, cor, preco, estoque == null]);
      if (estoque != null) await q('INSERT INTO sports.inventory (variant_id, on_hand) VALUES ($1, $2)', [v.id, estoque]);
    }
  };
  await produto('craque-a', 'Chuteira Craque A', 'campo', [['A-40', '40', 'Preta', 20000]]);
  await produto('craque-b', 'Chuteira Craque B', 'campo', [['B-40', '40', 'Preta', 18000]]);
  await produto('comum', 'Chuteira Comum', 'campo', [['C-40', '40', 'Preta', 15000]]);
  await produto('expositor-led', 'Expositor LED de levitação', 'acess', [['LED-1', 'Único', 'Preto', 23200, 20]]);
  await produto('meiao', 'Meião', 'acess', [['M-P', 'P', 'Branco', 4000, 5], ['M-M', 'M', 'Branco', 4000, 5], ['M-G', 'G', 'Branco', 5000, 0], ['M-GG', 'GG', 'Branco', 5000, 5]]);
  admin = randomUUID();
  await q("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'marketing')", [admin]);
  await q("SELECT set_config('request.jwt.claim.sub', $1, false)", [admin]);
  [{ id: craques }] = await q(`INSERT INTO sports.campaigns (name, benefit, value, scope, product_slugs, min_quantity, starts_at, ends_at)
    VALUES ('Promoção dos Craques', 'percent', 20, 'products', '{craque-a,craque-b,expositor-led}', 2, now() - interval '1 hour', now() + interval '1 day') RETURNING id::text`);
  await q("INSERT INTO sports.coupons (code, kind, value, min_subtotal_cents, starts_at, ends_at) VALUES ('DEZ', 'percent', 10, 15000, now() - interval '1 hour', now() + interval '1 day')");

  let n = 900;
  const client = createParadiseClient({ apiKey: 'k'.repeat(40), baseUrl: 'https://gateway.example.test', storeId: '8475', fetchImpl: async (url, o) => {
    const u = new URL(url);
    if (u.pathname === '/api/v1/transaction') { const b = JSON.parse(o.body), id = n++; pix.set(b.reference, { id, external_id: b.reference, status: 'pending', amount: b.amount, updated_at: '2026-12-06 10:00:00' });
      return { ok: true, status: 200, json: async () => ({ status: 'success', transaction_id: id, id: b.reference, qr_code: '00020126PIX' + id, qr_code_base64: 'data:image/png;base64,iVBORw0KGgo=', amount: b.amount, expires_at: '2099-12-06 23:59:00' }) }; }
    const row = pix.get(u.searchParams.get('external_id'));
    return { ok: true, status: 200, json: async () => (row ? [{ ...row }] : []) };
  } });
  const card = createInfinitePayCardClient({ apiKey: 'inchk_teste123', handle: 'loja', origin, fetchImpl: async (url, o) => {
    const b = JSON.parse(o.body), res = (json) => ({ ok: true, status: 200, json: async () => json });
    if (new URL(url).pathname === '/links') { links.push(b); return res({ url: 'https://checkout.infinitepay.io/loja?lenc=' + links.length }); }
    const v = vendas.get(b.transaction_nsu);
    return res(v && v.order_nsu === b.order_nsu ? { success: true, paid: true, amount: v.amount, paid_amount: v.amount, installments: 3, capture_method: 'credit_card' } : { success: false, paid: false });
  } });
  const app = express();
  app.set('trust proxy', 1);
  app.use(createStorefront({ db, checkout: ({ render, thumb }) => (loja = createLojaCheckout({ db, gateways: { paradise: { client, webhookToken: 'w'.repeat(40) } }, origin, render, thumb, card, infinitePay: card,
    fetchImpl: async () => ({ ok: true, json: async () => ({ localidade: 'São Paulo', uf: 'SP' }) }), log: (...a) => logs.push(a) })) }));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.close(); await db?.close(); });

/** Paga o Pix na Paradise simulada e abre o pedido (a loja consulta o gateway). */
const pagar = async (nav, location) => { const id = location.split('/').pop(); pix.get(id).status = 'approved'; return (await nav.ir('/pedido/' + id)).html; };

test('cookie, card e contas: nada fora do formato, preço anterior só quando é real', () => {
  assert.deepEqual(parseExtra('12*LED-1*2'), { id: '12', sku: 'LED-1', quantity: 2 });
  for (const v of ['', '0*LED*1', '1*LED*11', "1*LE'D*1", '1*LED', 'x*LED*1']) assert.equal(parseExtra(v), null, v);
  assert.deepEqual([tamanhoTexto('42'), tamanhoTexto('Único'), tamanhoTexto('P')], ['nº 42', '', 'Tam. P']);
  const aux = { esc: (s) => String(s ?? '').replace(/</g, '&lt;'), icon: () => '' };
  const v = { sku: 'X', size: 'Único', color: 'Preto', normal_cents: 10000, price_cents: 10000, max: 1 };
  const semDesconto = orderBumpCard({ id: 1, estado: 'oferta', title: '<b>x', product_name: 'P', variants: [v] }, aux);
  assert.match(semDesconto, /<s data-bump-de hidden>/);
  assert.match(semDesconto, /data-bump-economia hidden/);
  assert.doesNotMatch(semDesconto, /<b>x|order-bump__nota|checked/);
  assert.deepEqual([precoOferta('price', 11600, 23200), precoOferta('price', 30000, 23200), precoOferta('percent', 15, 9999), precoOferta('amount', 5000, 4000)], [11600, 23200, 8499, 4000]);
  assert.deepEqual(['116', '116,00', 'R$ 1.234,50', '', 'abc'].map(paraCentavos), [11600, 11600, 123450, null, null]);
});

test('carrinho comum: uma oferta por vez, nunca marcada, adiciona, atualiza o total, remove e esconde', async () => {
  await soEsta({ prioridade: 5 });
  await rpc('salvar', oferta({ nome: 'Meião menor', produto: 'meiao', valor: 3000, prioridade: 1 }));
  const n = navegador();
  assert.equal(estado(await n.carrinho()), null, 'carrinho vazio não tem oferta');
  await n.por('comum');
  let html = await n.carrinho();
  assert.equal(html.match(/data-order-bump="/g).length, 1, 'uma só');
  assert.equal(estado(html), 'oferta');
  assert.match(html, /Expositor LED de levitação[\s\S]*De R\$\s232,00[\s\S]*R\$\s116,00[\s\S]*Economize R\$\s116,00[\s\S]*Adicionar/);
  assert.ok(html.indexOf('data-bump-area') > html.indexOf('cart-line"') && html.indexOf('data-bump-area') < html.indexOf('<dt>Subtotal'), 'depois dos produtos e antes do subtotal');
  assert.equal(total(html), 'R$ 150,00');
  const id = /data-order-bump="(\d+)"/.exec(html)[1];
  assert.equal((await n.extra('adicionar', { oferta: id, sku: 'LED-1' })).location, '/carrinho');
  html = await n.carrinho();
  assert.equal(estado(html), 'adicionado');
  assert.match(html, /Adicionado[\s\S]*Remover/);
  assert.equal(total(html), 'R$ 266,00');
  assert.match(html, /data-cart-count>2</);
  assert.deepEqual(JSON.parse((await n.ir('/carrinho/adicional', { acao: 'quantidade', quantidade: 1 }, { 'x-sem-recarregar': '1' })).html), { volta: '/carrinho' }, 'a tela troca só o card');
  await n.extra('quantidade', { quantidade: 9 });
  assert.equal(total(await n.carrinho()), 'R$ 382,00', 'respeita o máximo de 2 por pedido');
  await n.extra('remover');
  html = await n.carrinho();
  assert.deepEqual([estado(html), total(html)], ['oferta', 'R$ 150,00']);
  await n.extra('esconder');
  assert.equal(estado(await n.carrinho()), null, 'escondido, sem outra oferta no lugar');
  assert.equal((await n.ir('/finalizar')).status, 200, 'esconder não atrapalha a compra');
  assert.equal((await n.ir('/carrinho/adicional', { acao: 'adicionar', oferta: id, sku: 'LED-1' }, { origin: 'https://outro.example' })).status, 403);
});

test('o servidor não aceita oferta pausada, variação de fora ou preço do navegador', async () => {
  const id = await soEsta({ produto: 'meiao', valor: 3000, skus: ['M-P', 'M-M'] });
  const n = navegador();
  await n.por('comum');
  for (const sku of ['M-GG', 'LED-1', 'NAO-EXISTE']) assert.match((await n.extra('adicionar', { oferta: id, sku, preco: 1 })).location, /indisponivel/, sku);
  assert.equal(n.jar.has('sc_extra'), false);
  await rpc('pausar', { id });
  assert.match((await n.extra('adicionar', { oferta: id, sku: 'M-P' })).location, /indisponivel/);
  assert.equal(estado(await n.carrinho()), null);
});

test('produto com variação: escolhe o tamanho no card; esgotado não aparece; o item vai para o pedido com o SKU certo', async () => {
  const id = await soEsta({ produto: 'meiao', modo: 'percent', valor: 50, qtd_maxima: 1 });
  const n = navegador();
  await n.por('comum');
  const html = await n.carrinho();
  assert.match(html, /<select name="sku" required data-bump-variacao><option value="">Escolha o tamanho/);
  assert.deepEqual([...html.matchAll(/<option value="(M-\w+)"/g)].map((m) => m[1]), ['M-P', 'M-M', 'M-GG']);
  assert.match(html, /a partir de/);
  await n.extra('adicionar', { oferta: id, sku: 'M-GG' });
  assert.match(await n.carrinho(), /Tam\. GG · Branco/);
  const r = await n.finalizar();
  const o = await pedidoDe(r.location);
  assert.deepEqual(await q('SELECT sku_snapshot sku, unit_price_cents preco, quantity qtd FROM sports.order_items WHERE order_id = $1 ORDER BY 1', [o.id]), [{ sku: 'C-40', preco: 15000, qtd: 1 }, { sku: 'M-GG', preco: 2500, qtd: 1 }]);
});

test('dupla de craques: o adicional não conta como segunda chuteira nem recebe o desconto da promoção', async () => {
  const id = await soEsta({ nome: 'Expositor dos Craques', escopo: 'campaign', alvos: [craques], qtd_minima: 1 });
  const n = navegador();
  await n.por('comum');
  assert.equal(estado(await n.carrinho()), null, 'produto fora da promoção não libera');
  await n.por('craque-a');
  await n.extra('adicionar', { oferta: id, sku: 'LED-1' });
  let html = await n.carrinho();
  // O expositor está na lista da promoção de propósito: mesmo assim não fecha a dupla.
  assert.doesNotMatch(html, /<dt>Promoção dos Craques/);
  assert.equal(total(html), 'R$ 466,00');
  await n.por('craque-b');
  html = await n.carrinho();
  assert.match(html, /<dt>Promoção dos Craques<\/dt><dd>− R\$\s76,00/, '20% só sobre as duas chuteiras');
  assert.equal(total(html), 'R$ 570,00');
  const r = await n.finalizar();
  const o = await pedidoDe(r.location);
  assert.deepEqual([o.subtotal_cents, o.discount_cents, o.total_cents - o.shipping_cents], [64600, 7600, 57000]);
  assert.equal(pix.get(o.id).amount, o.total_cents, 'o Pix cobra o total do pedido');
});

test('qtd mínima 2: a oferta só aparece com a dupla', async () => {
  await soEsta({ escopo: 'campaign', alvos: [craques], qtd_minima: 2 });
  const n = navegador();
  await n.por('craque-a');
  assert.equal(estado(await n.carrinho()), null);
  await n.por('craque-b');
  assert.equal(estado(await n.carrinho()), 'oferta');
});

test('perdeu o direito: avisa, não cobra, e só compra pelo preço normal depois de confirmar', async () => {
  const id = await soEsta({ escopo: 'products', alvos: ['craque-a'] });
  const n = navegador();
  await n.por('craque-a'); await n.por('comum');
  await n.extra('adicionar', { oferta: id, sku: 'LED-1' });
  await n.ir('/carrinho/atualizar', { sku: 'A-40', quantidade: 0 });
  let html = await n.carrinho();
  assert.equal(estado(html), 'perdido');
  assert.match(html, /desconto perdeu a validade[\s\S]*Remover[\s\S]*Comprar por R\$\s232,00/);
  assert.equal(total(html), 'R$ 150,00', 'fora do total até decidir');
  const form = (await n.ir('/finalizar')).html;
  assert.match(form, /data-extra-fora/, 'não bloqueia e avisa que ficou de fora');
  // Preço diferente do que o cliente viu: não muda nada.
  await n.extra('manter', { preco: 11600 });
  assert.equal(estado(await n.carrinho()), 'perdido');
  await n.extra('manter', { preco: 23200 });
  html = await n.carrinho();
  assert.equal(total(html), 'R$ 382,00');
  assert.equal(n.jar.has('sc_extra'), false);
  assert.equal(estado(html), null, 'já está no carrinho como item comum');
  // Sem nenhum item comum: o aviso continua no carrinho vazio.
  const m = navegador();
  await m.por('craque-a'); await m.extra('adicionar', { oferta: id, sku: 'LED-1' });
  await m.ir('/carrinho/atualizar', { sku: 'A-40', quantidade: 0 });
  html = await m.carrinho();
  assert.match(html, /carrinho está vazio/);
  assert.equal(estado(html), 'perdido');
  await m.extra('remover');
  assert.equal(estado(await m.carrinho()), null);
  // O mesmo SKU também comprado pelo catálogo.
  const k = navegador();
  await k.por('craque-a'); await k.extra('adicionar', { oferta: id, sku: 'LED-1' }); await k.por('expositor-led', 'Único|Preto');
  assert.match(await k.carrinho(), /já está no seu carrinho/);
});

test('valor mínimo e categoria: o próprio adicional não ajuda a atingir', async () => {
  await soEsta({ escopo: 'category', alvos: ['campo'], minimo: 30000 });
  const n = navegador();
  await n.por('comum');
  assert.equal(estado(await n.carrinho()), null);
  await n.por('comum');
  assert.equal(estado(await n.carrinho()), 'oferta');
});

test('cupom: mínimo e desconto só sobre os itens comuns, no carrinho, na finalização e no banco', async () => {
  const id = await soEsta();
  const n = navegador();
  await n.por('comum');
  await n.extra('adicionar', { oferta: id, sku: 'LED-1' });
  const f = (await n.ir('/finalizar')).html;
  const aplicado = (await n.ir('/finalizar', n.dados(f, { acao: 'cupom', cupom: 'DEZ' }))).html;
  assert.match(aplicado, /Cupom DEZ<\/dt><dd>− R\$\s15,00/);
  const r = await n.ir('/finalizar', n.dados(aplicado, { cupom: 'DEZ' }));
  const o = await pedidoDe(r.location);
  assert.deepEqual([o.subtotal_cents, o.discount_cents, o.total_cents - o.shipping_cents], [26600, 1500, 25100]);
  // Campanha + cupom + adicional: cupom sobre (380 − 76), o adicional intacto.
  const m = navegador();
  await m.por('craque-a'); await m.por('craque-b'); await m.extra('adicionar', { oferta: id, sku: 'LED-1' });
  const p = await pedidoDe((await m.finalizar({ cupom: 'DEZ' })).location);
  assert.deepEqual([p.discount_cents, p.total_cents - p.shipping_cents], [7600 + 3040, 30400 - 3040 + 11600]);
  // Adicional não completa o mínimo do cupom.
  await q("INSERT INTO sports.coupons (code, kind, value, min_subtotal_cents, starts_at, ends_at) VALUES ('ALTO', 'percent', 10, 20000, now() - interval '1 hour', now() + interval '1 day')");
  const k = navegador();
  await k.por('comum'); await k.extra('adicionar', { oferta: id, sku: 'LED-1' });
  const g = (await k.ir('/finalizar')).html;
  assert.match((await k.ir('/finalizar', k.dados(g, { acao: 'cupom', cupom: 'ALTO' }))).html, /a partir de R\$\s200,00/);
});

test('brinde automático: o mesmo produto não é oferecido, e o adicional já escolhido não duplica', async () => {
  const id = await soEsta();
  const [{ id: brinde }] = await q(`INSERT INTO sports.campaigns (name, benefit, gift_variant_id, scope, product_slugs, min_quantity, starts_at, ends_at)
    VALUES ('Ganhe o expositor', 'gift', (SELECT id FROM sports.variants WHERE sku = 'LED-1'), 'products', '{comum}', 2, now() - interval '1 hour', now() + interval '1 day') RETURNING id`);
  const n = navegador();
  await n.por('comum'); await n.extra('adicionar', { oferta: id, sku: 'LED-1' });
  assert.doesNotMatch(await n.carrinho(), /cart-line--gift/);
  await n.por('comum');
  const html = await n.carrinho();
  assert.match(html, /cart-line--gift/);
  assert.deepEqual([estado(html), total(html)], ['perdido', 'R$ 300,00']);
  const r = await n.finalizar();
  assert.match(r.location, /^\/pedido\//);
  assert.equal((await pedidoDe(r.location)).subtotal_cents, 30000);
  await q('UPDATE sports.campaigns SET active = false WHERE id = $1', [brinde]);
});

test('frete: a cotação do carrinho leva o adicional; o total soma frete uma vez', async () => {
  const id = await soEsta();
  const n = navegador();
  await n.por('comum'); await n.extra('adicionar', { oferta: id, sku: 'LED-1' });
  const c = JSON.parse((await n.ir('/frete/cotacao?cep=01001-000&origem=carrinho')).html);
  assert.deepEqual(c.itens.map((i) => i.sku), ['C-40', 'LED-1']);
  const f = (await n.ir('/finalizar')).html;
  const pago = [...f.matchAll(/name="frete" value="([^"]+)" data-cents="(\d+)"/g)].find((m) => Number(m[2]) > 0);
  const o = await pedidoDe((await n.ir('/finalizar', n.dados(f, { frete: pago[1] }))).location);
  assert.deepEqual([o.shipping_cents, o.total_cents], [Number(pago[2]), 26600 + Number(pago[2])]);
});

test('a oferta muda com a finalização aberta: volta atualizada e nada é cobrado pelo preço que o cliente não viu', async () => {
  const id = await soEsta();
  const n = navegador();
  await n.por('comum'); await n.extra('adicionar', { oferta: id, sku: 'LED-1' });
  const f = (await n.ir('/finalizar')).html;
  const antes = pix.size;
  await rpc('salvar', oferta({ id, valor: 15000 }));
  let r = await n.ir('/finalizar', n.dados(f));
  assert.equal(r.status, 422);
  assert.match(r.html, /oferta adicional mudou/);
  assert.match(r.html, /R\$\s150,00<\/b><\/li>[\s\S]*R\$\s300,00/);
  await rpc('pausar', { id });
  r = await n.ir('/finalizar', n.dados(r.html));
  assert.equal(r.status, 422);
  assert.equal(pix.size, antes, 'nenhuma cobrança criada');
  r = await n.ir('/finalizar', n.dados(r.html));
  const o = await pedidoDe(r.location);
  assert.equal(o.subtotal_cents, 15000, 'sem o adicional, a compra continua');
  // E a trava do próprio banco, se a mudança cair entre a tela e a gravação.
  await assert.rejects(q('SELECT sports.apply_order_bump($1, $2, $3, 1, 11600)', [o.id, id, 'C-40']), (e) => e.code === 'P0130');
});

test('Pix pago: item real com preço e desconto, estoque baixado uma vez, painel, página do pedido e métricas', async () => {
  const id = await soEsta({ nome: 'Expositor pago' });
  const estoque = async () => (await q("SELECT on_hand, reserved FROM sports.inventory i JOIN sports.variants v ON v.id = i.variant_id WHERE v.sku = 'LED-1'"))[0];
  const inicio = await estoque();
  const n = navegador();
  await n.por('comum');
  await n.ir('/carrinho/adicional/visto', { oferta: id }); await n.ir('/carrinho/adicional/visto', { oferta: id });
  await n.extra('adicionar', { oferta: id, sku: 'LED-1' });
  const outro = navegador(UA + ' outro'), robo = navegador('Googlebot/2.1');
  await outro.por('comum'); await outro.ir('/carrinho/adicional/visto', { oferta: id });
  await outro.extra('adicionar', { oferta: id, sku: 'LED-1' }); await outro.extra('remover');
  await robo.ir('/carrinho/adicional/visto', { oferta: id });
  const r = await n.finalizar();
  assert.equal(n.jar.has('sc_extra'), false, 'o adicional sai com o carrinho');
  const o = await pedidoDe(r.location);
  assert.deepEqual([o.subtotal_cents, o.discount_cents], [26600, 0]);
  assert.equal(pix.get(o.id).amount, o.total_cents);
  assert.deepEqual(await q('SELECT quantity, normal_price_cents, charged_price_cents, discount_cents FROM sports.order_bump_lines WHERE order_id = $1', [o.id]), [{ quantity: 1, normal_price_cents: 23200, charged_price_cents: 11600, discount_cents: 11600 }]);
  assert.equal((await estoque()).reserved, inicio.reserved + 1, 'reservado junto com o pedido');
  const metrica = async () => (await rpc('listar')).find((x) => x.id === id);
  assert.deepEqual([(await metrica()).pedidos_pagos, (await metrica()).receita], [0, 0], 'pendente não conta');
  assert.match(await pagar(n, r.location), /Pagamento confirmado|oferta adicional/);
  await n.ir(r.location);
  assert.deepEqual(await estoque(), { on_hand: inicio.on_hand - 1, reserved: inicio.reserved });
  assert.match((await n.ir(r.location)).html, /oferta adicional · economia de R\$\s116,00/);
  await ate(async () => (await metrica()).remocoes === 1);
  const m = await metrica();
  assert.deepEqual([m.visualizacoes, m.adicoes, m.remocoes, m.pedidos_pagos, m.receita], [2, 2, 1, 1, 11600], 'uma vez por visitante; robô fora');
  assert.deepEqual(await rpc('pedido', { numero: o.numero }), { sku: 'LED-1', oferta: 'Expositor pago', preco_normal: 23200, preco: 11600, desconto: 11600 });
  // Estorno: deixa de ser receita recebida.
  await q("UPDATE sports.payments SET status = 'refunded' WHERE order_id = $1", [o.id]);
  assert.equal((await metrica()).receita, 0);
  await rpc('excluir', { id });
  assert.equal((await q('SELECT count(*)::int n FROM sports.order_bump_lines WHERE order_id = $1', [o.id]))[0].n, 1, 'excluir a oferta não mexe no pedido');
});

test('cartão: link com o total exato e itens reais; confirma pela consulta ao provedor', async () => {
  const id = await soEsta();
  const n = navegador();
  await n.por('craque-a'); await n.por('craque-b'); await n.extra('adicionar', { oferta: id, sku: 'LED-1' });
  const r = await n.finalizar({ pagamento: 'cartao' });
  const o = await pedidoDe(r.location), l = links.at(-1);
  assert.equal(l.order_nsu, o.id);
  assert.equal(l.items.reduce((s, i) => s + i.price * i.quantity, 0), o.total_cents);
  assert.equal(o.total_cents - o.shipping_cents, 30400 + 11600);
  vendas.set('nsu-9', { order_nsu: o.id, amount: o.total_cents });
  await n.ir(`/pedido/${o.id}?` + new URLSearchParams({ order_nsu: o.id, slug: 'abc', transaction_nsu: 'nsu-9', capture_method: 'credit_card' }));
  assert.equal((await pedidoDe('/pedido/' + o.id)).status, 'confirmed');
});

test('refazer o pedido: o adicional volta como oferta conferida, nunca sozinho pelo preço normal', async () => {
  const id = await soEsta();
  const n = navegador();
  await n.por('comum'); await n.extra('adicionar', { oferta: id, sku: 'LED-1' });
  const r = await n.finalizar();
  await n.ir(r.location + '/refazer', {});
  const html = await n.carrinho();
  assert.deepEqual([estado(html), total(html)], ['adicionado', 'R$ 266,00']);
});

test('painel: valida, edita, duplica pausada, pausa, exclui, respeita o perfil e registra na auditoria', async () => {
  for (const [d, erro] of [[{ nome: 'x' }, /nome/], [{ produto: 'nao-existe' }, /publicado/], [{ valor: 99999 }, /maior que o preço normal/], [{ modo: 'percent', valor: 95 }, /1 a 90/], [{ modo: 'amount', valor: 23200 }, /menor que o preço normal/],
    [{ skus: ['C-40'] }, /variações/], [{ escopo: 'products' }, /Escolha os produtos/], [{ escopo: 'campaign', alvos: ['999'] }, /não existe/], [{ fim: ha(5) }, /data final/], [{ qtd_maxima: 11 }, /1 a 10/]]) {
    await assert.rejects(rpc('salvar', oferta(d)), erro, JSON.stringify(d));
  }
  const { id } = await rpc('salvar', oferta({ escopo: 'campaign', alvos: [craques] }));
  await rpc('salvar', oferta({ id, nome: 'Editada', valor: 10000, prioridade: 9 }));
  const { id: copia } = await rpc('duplicar', { id });
  let l = await rpc('listar');
  assert.deepEqual(['nome', 'situacao', 'valor'].map((k) => l.find((x) => x.id === copia)[k]), ['Editada (cópia)', 'Pausada', 10000]);
  assert.equal(l[0].id === id || l[0].prioridade >= 9, true, 'em ordem de prioridade');
  await rpc('excluir', { id: copia });
  l = await rpc('listar', { dias: '30' });
  assert.equal(l.some((x) => x.id === copia), false);
  assert.equal((await rpc('opcoes')).campanhas.some((c) => c.nome === 'Promoção dos Craques'), true);
  assert.equal((await q("SELECT count(*)::int n FROM sports.admin_audit WHERE action = 'order_bump.excluir' AND entity_id = $1", [String(copia)]))[0].n, 1);
  await q("UPDATE sports.admins SET role = 'estoque' WHERE subject_id = $1", [admin]).catch(() => q("UPDATE sports.admins SET role = 'atendimento' WHERE subject_id = $1", [admin]));
  await assert.rejects(rpc('listar'), (e) => e.code === '42501');
  await q("UPDATE sports.admins SET role = 'marketing' WHERE subject_id = $1", [admin]);
});

test('reversão: sem a 082 o carrinho e a compra funcionam como antes; rodar de novo também', async () => {
  await db.exec(await readFile(new URL('../db/reverter/082_order_bump_down.sql', import.meta.url), 'utf8'));
  const app = express();
  app.set('trust proxy', 1);
  app.use(createStorefront({ db, checkout: ({ render, thumb }) => createLojaCheckout({ db, origin, render, thumb, gateways: { paradise: { client: { createPix: async (x) => ({ chargeId: 'x' + randomUUID(), amountCents: x.amountCents, pixCode: 'PIX', qrCodeDataUri: null, expiresAt: null }), findByReference: async () => null }, webhookToken: 'w'.repeat(40) } }, log: (...a) => logs.push(a) }) }));
  const s = app.listen(0), antiga = base;
  base = `http://127.0.0.1:${s.address().port}`;
  try {
    const n = navegador();
    await n.por('craque-a'); await n.por('craque-b');
    const html = await n.carrinho();
    assert.deepEqual([estado(html), total(html)], [null, 'R$ 304,00']);
    const o = await pedidoDe((await n.finalizar({ cupom: 'DEZ' })).location);
    assert.deepEqual([o.discount_cents, o.total_cents - o.shipping_cents], [10640, 27360]);
  } finally { s.close(); base = antiga; }
  const sql = await readFile(new URL('082_order_bump.sql', dir), 'utf8');
  await db.exec(sql); await db.exec(sql);
  assert.deepEqual(await rpc('listar'), []);
});
