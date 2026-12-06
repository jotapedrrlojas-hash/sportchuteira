import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createStorefront } from '../server/storefront.mjs';
import { createParadiseClient, createParadiseWebhook } from '../server/paradise.mjs';
import { createLojaCheckout, checkoutSchemaReady, checkoutSettings, validCpf, parseBuyer, parseCart } from '../server/loja-checkout.mjs';

const origin = 'https://loja.example.test';
const token = 'w'.repeat(40);
const cpf = '529.982.247-25';

/** Paradise simulada: guarda as cobranças criadas e responde às consultas. */
function fakeParadise() {
  const charges = new Map();
  const calls = [];
  let next = 900;
  const fetchImpl = async (url, options) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, method: options.method, body: options.body ? JSON.parse(options.body) : null, query: Object.fromEntries(u.searchParams) });
    if (u.pathname === '/api/v1/transaction') {
      const body = JSON.parse(options.body);
      const id = next++;
      charges.set(body.reference, { id, external_id: body.reference, status: 'pending', amount: body.amount, updated_at: '2026-12-06 10:00:00' });
      return { ok: true, status: 200, json: async () => ({ status: 'success', transaction_id: id, id: body.reference, qr_code: '00020126PIXCODE' + id,
        qr_code_base64: 'data:image/png;base64,iVBORw0KGgo=', amount: body.amount, expires_at: '2026-12-06 23:59:00' }) };
    }
    if (u.pathname === '/api/v1/query') {
      const row = charges.get(u.searchParams.get('external_id'));
      return { ok: true, status: 200, json: async () => (row ? [{ ...row }] : []) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { charges, calls, fetchImpl };
}

async function setup() {
  const db = new PGlite();
  for (const n of ['001_base.sql', '002_catalogo.sql', '003_estoque_ilimitado.sql']) {
    await db.exec(await readFile(new URL('../db/migrations/' + n, import.meta.url), 'utf8'));
  }
  const combined = await readFile(new URL('../db/checkout-supabase.sql', import.meta.url), 'utf8');
  await db.exec(combined);
  await db.exec(combined); // pode rodar duas vezes
  await db.exec(`
    INSERT INTO sports.categories (slug, name) VALUES ('campo', 'Campo');
    INSERT INTO sports.products (category_id, slug, name, published_at) SELECT id, 'campo-teste', 'Chuteira Teste', now() - interval '1 day' FROM sports.categories;
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock)
      SELECT id, 'SC-campo-teste-' || n, n::text, 'Preta, branca', 14900, true FROM sports.products CROSS JOIN generate_series(39, 41) n;`);
  const paradise = fakeParadise();
  const client = createParadiseClient({ apiKey: 'k'.repeat(40), baseUrl: 'https://gateway.example.test', storeId: '8475', fetchImpl: paradise.fetchImpl });
  let clock = new Date('2026-12-06T13:05:00.000Z');
  let loja;
  const logs = [];
  const app = express();
  app.use(createParadiseWebhook({ client, token, onVerifiedCharge: (c, id) => loja.applyVerifiedCharge(c, id) }));
  app.use(createStorefront({ db, checkout: ({ render }) => (loja = createLojaCheckout({
    db, client, origin, webhookToken: token, render, now: () => clock, log: (...a) => logs.push(a) })) }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const jar = new Map();
  const request = async (path, { method = 'GET', form, json, headers = {}, cookies = true } = {}) => {
    const res = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { ...(cookies && jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
        ...(form ? { 'content-type': 'application/x-www-form-urlencoded', origin } : {}),
        ...(json ? { 'content-type': 'application/json' } : {}), ...headers },
      body: form ? new URLSearchParams(form).toString() : json ? JSON.stringify(json) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [k, v] = pair.split('=');
      if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v);
    }
    return { res, html: await res.text() };
  };
  return { db, paradise, request, jar, logs, setClock: (d) => { clock = d; }, close: async () => { server.close(); await db.close(); } };
}

test('helpers: CPF, buyer form and cart cookie are validated', () => {
  assert.ok(validCpf(cpf));
  assert.ok(!validCpf('111.111.111-11'));
  assert.ok(!validCpf('529.982.247-24'));
  assert.equal(parseBuyer({}).errors.length, 11);
  assert.deepEqual([...parseCart('SC-a*2~bad sku*1~SC-b*99~SC-c*1')], [['SC-a', 2], ['SC-c', 1]]);
  assert.match(checkoutSettings({}).error, /PARADISE_API_KEY/);
  assert.match(checkoutSettings({ PARADISE_API_KEY: 'k'.repeat(40), PARADISE_API_BASE_URL: 'https://g.example.test', PARADISE_STORE_ID: '1',
    PARADISE_WEBHOOK_TOKEN: token, CHECKOUT_ENABLED: 'sim', APP_ORIGIN: origin }).error, /CHECKOUT_ENABLED/);
  const ok = checkoutSettings({ PARADISE_API_KEY: 'k'.repeat(40), PARADISE_API_BASE_URL: 'https://g.example.test', PARADISE_STORE_ID: '1',
    PARADISE_WEBHOOK_TOKEN: token, CHECKOUT_ENABLED: 'true', APP_ORIGIN: origin });
  assert.equal(ok.error, undefined);
  assert.equal(ok.origin, origin);
});

test('cart → checkout → Pix → verified payment confirms the order once', async (t) => {
  const s = await setup();
  t.after(s.close);
  assert.equal(await checkoutSchemaReady(s.db), true);

  const pdp = await s.request('/produto/campo-teste');
  assert.match(pdp.html, /action="\/carrinho\/adicionar"/);
  assert.match(pdp.html, /<option value="40\|Preta, branca">40 — R\$\s?149,00<\/option>/);
  assert.match(pdp.html, /href="\/carrinho"/, 'header shows the cart');

  assert.equal((await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' }, headers: { origin: 'https://evil.example' } })).res.status, 403);
  const added = await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '2' } });
  assert.equal(added.res.status, 303);
  assert.equal(added.res.headers.get('location'), '/carrinho');
  const wrong = await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '99|Azul' } });
  assert.equal(wrong.res.headers.get('location'), '/produto/campo-teste?erro=numeracao');

  const cart = await s.request('/carrinho');
  assert.match(cart.html, /Numeração 40/);
  assert.match(cart.html, /R\$\s?298,00/, '2 × 149,00');
  assert.match(cart.html, /Frete expresso: entrega em até 3 dias \(R\$\s?30,00\)/);

  const checkout = await s.request('/finalizar');
  assert.ok(s.jar.has('sc_ck'), 'checkout scope cookie');
  const attempt = /name="tentativa" value="([^"]+)"/.exec(checkout.html)[1];
  const validade = /name="validade" value="([^"]+)"/.exec(checkout.html)[1];
  const buyer = { tentativa: attempt, validade, nome: 'Cliente Teste', email: 'cliente@example.test', telefone: '(11) 90000-0000', cpf,
    cep: '01001-000', rua: 'Praça da Sé', numero: '1', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP', aceite: 'on', frete: 'expresso' };

  const noShipping = await s.request('/finalizar', { method: 'POST', form: { ...buyer, frete: 'teletransporte' } });
  assert.match(noShipping.html, /Escolha o tipo de entrega/);
  const invalid = await s.request('/finalizar', { method: 'POST', form: { ...buyer, cpf: '123' } });
  assert.equal(invalid.res.status, 422);
  assert.match(invalid.html, /CPF válido/);
  assert.equal(s.paradise.calls.length, 0);

  const cartCookie = s.jar.get('sc_cart');
  const done = await s.request('/finalizar', { method: 'POST', form: buyer });
  assert.equal(done.res.status, 303);
  const orderPath = done.res.headers.get('location');
  const orderId = orderPath.split('/').pop();
  assert.ok(!s.jar.has('sc_cart'), 'cart is cleared after the order');
  const create = s.paradise.calls.find((c) => c.path === '/api/v1/transaction');
  assert.equal(create.body.amount, 32800, '298,00 + expresso 30,00');
  assert.equal(create.body.reference, orderId);
  assert.equal(create.body.customer.document, '52998224725');
  assert.equal(create.body.postback_url, `${origin}/webhooks/paradise/${token}`);

  // Duplo clique: mesmo formulário de novo → mesmo pedido, nenhuma cobrança nova.
  s.jar.set('sc_cart', cartCookie);
  const again = await s.request('/finalizar', { method: 'POST', form: buyer });
  assert.equal(again.res.headers.get('location'), orderPath);
  assert.equal(s.paradise.calls.filter((c) => c.path === '/api/v1/transaction').length, 1);

  const { rows: [details] } = await s.db.query('SELECT * FROM sports.order_private_details WHERE order_id = $1', [orderId]);
  assert.equal(details.buyer_phone, '11900000000');
  assert.equal(details.cpf_ciphertext, null, 'CPF is not stored');

  const page = await s.request(orderPath);
  assert.match(page.html, /Pague com Pix/);
  assert.match(page.html, /00020126PIXCODE900/);
  assert.match(page.res.headers.get('content-security-policy'), /img-src 'self' data:/);
  const stranger = await s.request(orderPath, { cookies: false });
  assert.equal(stranger.res.status, 404, 'only the browser that placed the order can see it');

  // Webhook falso dizendo "aprovado": a API ainda diz pendente → nada muda.
  const forged = await s.request('/webhooks/paradise/' + token, { method: 'POST', json: { external_id: orderId, status: 'approved', amount: 32800 } });
  assert.equal(forged.res.status, 200);
  assert.equal((await s.db.query('SELECT status FROM sports.orders WHERE id = $1', [orderId])).rows[0].status, 'awaiting_payment');

  // Pagamento real (segundo a consulta à API) → pedido confirmado.
  Object.assign(s.paradise.charges.get(orderId), { status: 'approved', updated_at: '2026-12-06 10:04:00' });
  assert.equal((await s.request('/webhooks/paradise/' + token, { method: 'POST', json: { external_id: orderId } })).res.status, 200);
  const { rows: [order] } = await s.db.query(`SELECT o.status, p.status AS pay, p.paid_at FROM sports.orders o JOIN sports.payments p ON p.order_id = o.id WHERE o.id = $1`, [orderId]);
  assert.deepEqual([order.status, order.pay], ['confirmed', 'paid']);
  assert.equal(new Date(order.paid_at).toISOString(), '2026-12-06T13:04:00.000Z');
  await s.request('/webhooks/paradise/' + token, { method: 'POST', json: { external_id: orderId } });
  assert.equal((await s.db.query("SELECT count(*)::int n FROM sports.order_history WHERE order_id = $1 AND status = 'confirmed'", [orderId])).rows[0].n, 1);

  const paid = await s.request(orderPath);
  assert.match(paid.html, /Pagamento confirmado/);
  assert.match(paid.html, /Frete expresso: entrega em até 3 dias/);
  assert.match(paid.html, /data-analytics-event="purchase"/);
});

test('order page checks Paradise itself (no webhook needed) and never trusts a wrong amount', async (t) => {
  const s = await setup();
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '41|Preta, branca' } });
  const checkout = await s.request('/finalizar');
  const attempt = /name="tentativa" value="([^"]+)"/.exec(checkout.html)[1];
  const validade = /name="validade" value="([^"]+)"/.exec(checkout.html)[1];
  const done = await s.request('/finalizar', { method: 'POST', form: { tentativa: attempt, validade, nome: 'Cliente Teste', email: 'c@example.test',
    telefone: '11900000000', cpf, cep: '01001000', rua: 'Rua A', numero: '10', bairro: 'Centro', cidade: 'São Paulo', uf: 'SP', aceite: 'on', frete: 'gratis' } });
  const orderPath = done.res.headers.get('location');
  const orderId = orderPath.split('/').pop();

  Object.assign(s.paradise.charges.get(orderId), { status: 'approved', amount: 100 });
  const tampered = await s.request(orderPath);
  assert.match(tampered.html, /Pague com Pix/, 'amount mismatch is not accepted');
  assert.ok(s.logs.some((l) => l[1] === 'amount-mismatch'));

  Object.assign(s.paradise.charges.get(orderId), { amount: 14900, updated_at: '2026-12-06 10:04:30' });
  const ok = await s.request(orderPath);
  assert.match(ok.html, /Pagamento confirmado/);
});

test('expired Pix lets the buyer rebuild the cart from the order', async (t) => {
  const s = await setup();
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
  const checkout = await s.request('/finalizar');
  const attempt = /name="tentativa" value="([^"]+)"/.exec(checkout.html)[1];
  const validade = /name="validade" value="([^"]+)"/.exec(checkout.html)[1];
  const done = await s.request('/finalizar', { method: 'POST', form: { tentativa: attempt, validade, nome: 'Cliente Teste', email: 'c@example.test',
    telefone: '11900000000', cpf, cep: '01001000', rua: 'Rua A', numero: '10', bairro: 'Centro', cidade: 'São Paulo', uf: 'SP', aceite: 'on', frete: 'gratis' } });
  const orderPath = done.res.headers.get('location');
  Object.assign(s.paradise.charges.get(orderPath.split('/').pop()), { status: 'failed' });
  s.setClock(new Date('2026-12-07T05:00:00.000Z'));
  const page = await s.request(orderPath);
  assert.match(page.html, /Refazer pedido/);
  const redo = await s.request(orderPath + '/refazer', { method: 'POST', form: {} });
  assert.equal(redo.res.headers.get('location'), '/carrinho');
  assert.match((await s.request('/carrinho')).html, /Numeração 39/);
});
