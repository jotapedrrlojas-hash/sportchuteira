import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createStorefront } from '../server/storefront.mjs';
import { createParadiseClient, createParadiseWebhook } from '../server/paradise.mjs';
import { createOmegaPayClient, createOmegaPayWebhook } from '../server/omegapay.mjs';
import { createVizzionPayClient, createVizzionPayWebhook } from '../server/vizzionpay.mjs';
import Stripe from 'stripe';
import { createStripeCardClient, createStripeWebhook } from '../server/stripe-checkout.mjs';
import { createMercadoPagoCardClient, createMercadoPagoWebhook } from '../server/mercadopago-card.mjs';
import { createPagBankCardClient, createPagBankWebhook } from '../server/pagbank-card.mjs';
import { createAsaasCardClient, createAsaasWebhook } from '../server/asaas-card.mjs';
import { createInstallments } from '../server/parcelas.mjs';
import { createInfinitePayCardClient, createInfinitePayWebhook, infinitePaySchemaReady } from '../server/infinitepay-card.mjs';
import { createLojaCheckout, checkoutSchemaReady, checkoutSettings, validCpf, parseBuyer, parseCart, parseGiftSizes } from '../server/loja-checkout.mjs';
import { cpfKey as chaveCpf, decryptCpf } from '../server/cpf-cripto.mjs';
import { createPainelRoutes } from '../server/painel-api.mjs';
import { createMetaConversions } from '../server/meta-conversoes.mjs';
import { createHash } from 'node:crypto';

const origin = 'https://loja.example.test';
const token = 'w'.repeat(40);
const omegaToken = 'o'.repeat(40);
const vizzionToken = 'v'.repeat(40);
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

/** OmegaPay simulada (a VizzionPay usa a mesma API): valores em reais, consulta por id ou clientIdentifier. */
function fakeOmega(prefix = 'omg') {
  const charges = new Map();
  const calls = [];
  let next = 1;
  const fetchImpl = async (url, options) => {
    const u = new URL(url);
    calls.push({ host: u.host, path: u.pathname, method: options.method, headers: options.headers, body: options.body ? JSON.parse(options.body) : null, query: Object.fromEntries(u.searchParams) });
    if (u.pathname === '/api/v1/gateway/pix/receive') {
      const body = JSON.parse(options.body);
      const id = prefix + next++;
      charges.set(body.identifier, { id, clientIdentifier: body.identifier, currency: 'BRL', amount: body.amount, chargeAmount: body.amount, status: 'PENDING', paymentMethod: 'PIX', payedAt: null });
      return { ok: true, status: 200, json: async () => ({ transactionId: id, status: 'OK', fee: 1, order: { id: 'x' }, pix: { code: '00020126OMEGA' + id, image: 'https://img.example/qr', base64: '', expiresAt: '2099-01-01T00:00:00.000Z' } }) };
    }
    if (u.pathname === '/api/v1/gateway/transactions') {
      const row = u.searchParams.get('id') ? [...charges.values()].find((c) => c.id === u.searchParams.get('id')) : charges.get(u.searchParams.get('clientIdentifier'));
      return row ? { ok: true, status: 200, json: async () => ({ ...row }) } : { ok: false, status: 404, json: async () => ({ statusCode: 404, errorCode: 'NOT_FOUND' }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { charges, calls, fetchImpl };
}

const viaCep = async (url) => url.endsWith('/01001000/json/')
  ? { ok: true, json: async () => ({ cep: '01001-000', logradouro: 'Praça da Sé', bairro: 'Sé', localidade: 'São Paulo', uf: 'SP' }) }
  : { ok: true, json: async () => ({ erro: 'true' }) };

async function setup({ withParadise = true, withOmega = false, withVizzion = false, stripe = null, mp = null, pagbank = null, infinite = null, asaas = null, pixMercadoPago = 'principal', cpfKey = null, onPaid = null, notify = null, conversions = null } = {}) {
  const db = new PGlite();
  for (const n of ['001_base.sql', '002_catalogo.sql', '003_estoque_ilimitado.sql']) {
    await db.exec(await readFile(new URL('../db/migrations/' + n, import.meta.url), 'utf8'));
  }
  const combined = await readFile(new URL('../db/checkout-supabase.sql', import.meta.url), 'utf8');
  await db.exec(combined);
  await db.exec(combined); // pode rodar duas vezes
  await db.exec(await readFile(new URL('../db/migrations/015_cupons.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/migrations/034_clientes_dos_pedidos.sql', import.meta.url), 'utf8'));
  if (infinite) {
    assert.equal(await infinitePaySchemaReady(db), false);
    await db.exec('ALTER TABLE sports.payments ADD COLUMN IF NOT EXISTS method text');
    await db.exec(await readFile(new URL('../db/migrations/079_cartao_infinitepay.sql', import.meta.url), 'utf8'));
    assert.equal(await infinitePaySchemaReady(db), true);
  }
  await db.exec(`
    INSERT INTO sports.categories (slug, name) VALUES ('campo', 'Campo');
    INSERT INTO sports.products (category_id, slug, name, published_at) SELECT id, 'campo-teste', 'Chuteira Teste', now() - interval '1 day' FROM sports.categories;
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock)
      SELECT id, 'SC-campo-teste-' || n, n::text, 'Preta, branca', 14900, true FROM sports.products CROSS JOIN generate_series(39, 41) n;`);
  const paradise = fakeParadise();
  const client = createParadiseClient({ apiKey: 'k'.repeat(40), baseUrl: 'https://gateway.example.test', storeId: '8475', fetchImpl: paradise.fetchImpl });
  const omega = fakeOmega();
  const omegaClient = createOmegaPayClient({ publicKey: 'pk_' + 'p'.repeat(30), secretKey: 'sk_' + 's'.repeat(30), fetchImpl: omega.fetchImpl });
  const vizzion = fakeOmega('vzp');
  const vizzionClient = createVizzionPayClient({ publicKey: 'vk_' + 'p'.repeat(30), secretKey: 'vs_' + 's'.repeat(30), fetchImpl: vizzion.fetchImpl });
  let clock = new Date('2026-12-06T13:05:00.000Z');
  let loja;
  const logs = [];
  const app = express();
  const gateways = {};
  if (withParadise) {
    gateways.paradise = { client, webhookToken: token };
    app.use(createParadiseWebhook({ client, token, onVerifiedCharge: (c, id) => loja.applyVerifiedCharge(c, id) }));
  }
  if (withOmega) {
    gateways.omegapay = { client: omegaClient, webhookToken: omegaToken };
    app.use(createOmegaPayWebhook({ client: omegaClient, token: omegaToken, onVerifiedCharge: (c, id) => loja.applyVerifiedCharge(c, id) }));
  }
  if (withVizzion) {
    gateways.vizzionpay = { client: vizzionClient, webhookToken: vizzionToken };
    app.use(createVizzionPayWebhook({ client: vizzionClient, token: vizzionToken, onVerifiedCharge: (c, id) => loja.applyVerifiedCharge(c, id) }));
  }
  const mpCard = mp ? createMercadoPagoCardClient({ accessToken: 'TEST-1', publicKey: 'TEST-pk', collectorId: '777', threeDs: mp.threeDs === true, pro: mp.pro === true, fetchImpl: mp.fetchImpl, now: () => clock })
    : stripe ? createStripeCardClient({ stripe, publishableKey: 'pk_test_123', origin, now: () => clock }) : null;
  const asCard = asaas ? createAsaasCardClient({ apiKey: '$aact_hmlg_' + 'k'.repeat(40), ambiente: 'sandbox', fetchImpl: asaas.fetchImpl, now: () => clock }) : null;
  if (asCard) app.use(createAsaasWebhook({ token: asaasToken, client: asCard, onNotice: (id, tipo) => loja.applyAsaasNotice(id, tipo), log: (...a) => logs.push(a), info: () => {} }));
  const ip = infinite ? createInfinitePayCardClient({ apiKey: 'inchk_teste123', handle: 'loja', origin, fetchImpl: infinite.fetchImpl, now: () => clock }) : null;
  if (ip) app.use(createInfinitePayWebhook({ onNotice: (ref) => loja.applyInfinitePayNotice(ref), log: (...a) => logs.push(a), info: () => {} }));
  const card = asCard ?? ip ?? (pagbank ? createPagBankCardClient({ token: 'T'.repeat(40), origin, fetchImpl: pagbank.fetchImpl, now: () => clock }) : mpCard);
  if (pagbank) app.use(createPagBankWebhook({ token: 'T'.repeat(40), onNotice: (id) => loja.applyPagBankNotice(id), log: (...a) => logs.push(a), info: () => {} }));
  if (mp) app.use(createMercadoPagoWebhook({ client: mpCard, secret: null, onVerifiedCharge: (c, id) => loja.applyVerifiedCharge(c, id), log: (...a) => logs.push(a) }));
  if (card) app.use(createStripeWebhook({ stripe, secret: 'whsec_test', client: card, onVerifiedCharge: (c, id) => loja.applyVerifiedCharge(c, id), log: (...a) => logs.push(a) }));
  const capi = conversions ? conversions(db) : null;
  app.use(createStorefront({ db, conversions: capi, checkout: ({ render }) => (loja = createLojaCheckout({
    db, gateways, origin, render, card, mercadoPago: mp ? mpCard : null, infinitePay: ip, asaas: asCard, pixMercadoPago, fetchImpl: viaCep, now: () => clock, log: (...a) => logs.push(a), cpfKey, onPaid, notify, conversions: capi, ...(asaas ? { installments: createInstallments({ max: 6 }) } : {}) })) }));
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
  return { db, base, paradise, omega, vizzion, request, jar, logs, loja: () => loja, setClock: (d) => { clock = d; }, close: async () => { server.close(); await db.close(); } };
}

test('helpers: CPF, buyer form and cart cookie are validated', () => {
  assert.ok(validCpf(cpf));
  assert.ok(!validCpf('111.111.111-11'));
  assert.ok(!validCpf('529.982.247-24'));
  assert.equal(parseBuyer({}).errors.length, 11);
  assert.deepEqual([...parseCart('SC-a*2~bad sku*1~SC-b*99~SC-c*1')], [['SC-a', 2], ['SC-c', 1]]);
  // Tamanho da camisa de brinde: só SKU válido e tamanho PP–GG entram; o resto é ignorado.
  assert.deepEqual([...parseGiftSizes('SC-camisa*M~bad sku*G~SC-x*XG~SC-y*GG')], [['SC-camisa', 'M'], ['SC-y', 'GG']]);
  assert.deepEqual([...parseGiftSizes('')], []);
  assert.match(checkoutSettings({}).error, /CHECKOUT_ENABLED/);
  assert.match(checkoutSettings({ CHECKOUT_ENABLED: 'true', APP_ORIGIN: origin }).error, /VIZZIONPAY_\*, PARADISE_\*, OMEGAPAY_\* ou MERCADOPAGO_\*/);
  // Só Mercado Pago: o checkout liga com o Pix por ele (a menos que PIX_MERCADOPAGO=desligado).
  const mpEnv = { CHECKOUT_ENABLED: 'true', APP_ORIGIN: origin, MERCADOPAGO_PUBLIC_KEY: 'TEST-00000000-0000-0000-0000-000000000000',
    MERCADOPAGO_ACCESS_TOKEN: 'TEST-1234567-121212-' + 'a'.repeat(32) + '-777777' };
  assert.deepEqual(checkoutSettings(mpEnv), { gateways: {}, origin, pixMercadoPago: 'principal' });
  assert.match(checkoutSettings({ ...mpEnv, PIX_MERCADOPAGO: 'desligado' }).error, /faltam as variáveis/);
  assert.match(checkoutSettings({ CHECKOUT_ENABLED: 'true', APP_ORIGIN: origin, VIZZIONPAY_PUBLIC_KEY: 'vk_' + 'p'.repeat(30) }).error, /VIZZIONPAY_SECRET_KEY, VIZZIONPAY_WEBHOOK_TOKEN/);
  const withVizzion = checkoutSettings({ CHECKOUT_ENABLED: 'true', APP_ORIGIN: origin, VIZZIONPAY_PUBLIC_KEY: 'vk_' + 'p'.repeat(30), VIZZIONPAY_SECRET_KEY: 'vs_' + 's'.repeat(30), VIZZIONPAY_WEBHOOK_TOKEN: vizzionToken,
    OMEGAPAY_PUBLIC_KEY: 'pk_' + 'p'.repeat(30), OMEGAPAY_SECRET_KEY: 'sk_' + 's'.repeat(30), OMEGAPAY_WEBHOOK_TOKEN: omegaToken });
  assert.deepEqual(Object.keys(withVizzion.gateways).sort(), ['omegapay', 'vizzionpay']);
  assert.equal(withVizzion.gateways.vizzionpay.client.provider, 'vizzionpay');
  assert.equal(withVizzion.gateways.vizzionpay.client.maxCents, Number.POSITIVE_INFINITY);
  assert.match(checkoutSettings({ CHECKOUT_ENABLED: 'true', APP_ORIGIN: origin, OMEGAPAY_PUBLIC_KEY: 'pk_' + 'p'.repeat(30) }).error, /OMEGAPAY_SECRET_KEY, OMEGAPAY_WEBHOOK_TOKEN/);
  assert.match(checkoutSettings({ CHECKOUT_ENABLED: 'true', APP_ORIGIN: origin, OMEGAPAY_PUBLIC_KEY: 'pk_' + 'p'.repeat(30), OMEGAPAY_SECRET_KEY: 'sk_' + 's'.repeat(30), OMEGAPAY_WEBHOOK_TOKEN: 'curto' }).error, /32\+/);
  const onlyOmega = checkoutSettings({ CHECKOUT_ENABLED: 'true', APP_ORIGIN: origin, OMEGAPAY_PUBLIC_KEY: 'pk_' + 'p'.repeat(30), OMEGAPAY_SECRET_KEY: 'sk_' + 's'.repeat(30), OMEGAPAY_WEBHOOK_TOKEN: omegaToken });
  assert.deepEqual(Object.keys(onlyOmega.gateways), ['omegapay']);
  assert.match(checkoutSettings({ PARADISE_API_KEY: 'k'.repeat(40), PARADISE_API_BASE_URL: 'https://g.example.test', PARADISE_STORE_ID: '1',
    PARADISE_WEBHOOK_TOKEN: token, CHECKOUT_ENABLED: 'sim', APP_ORIGIN: origin }).error, /CHECKOUT_ENABLED/);
  const ok = checkoutSettings({ PARADISE_API_KEY: 'k'.repeat(40), PARADISE_API_BASE_URL: 'https://g.example.test', PARADISE_STORE_ID: '1',
    PARADISE_WEBHOOK_TOKEN: token, CHECKOUT_ENABLED: 'true', APP_ORIGIN: origin });
  assert.equal(ok.error, undefined);
  assert.equal(ok.origin, origin);
  assert.deepEqual(Object.keys(ok.gateways), ['paradise']);
});

test('calcular entrega: cotação pública por CEP no produto e no carrinho, igual à finalização e sem criar nada', async (t) => {
  const s = await setup();
  t.after(s.close);
  const count = async () => (await s.db.query('SELECT (SELECT count(*) FROM sports.orders)::int + (SELECT count(*) FROM sports.payments)::int AS n')).rows[0].n;
  const before = await count();

  const pdp = await s.request('/produto/campo-teste');
  // Bloco logo depois do formulário de compra (perto do Comprar), oculto sem JavaScript.
  assert.match(pdp.html, /<\/form><section class="ship-calc" data-ship-calc data-origem="produto"[^>]* hidden>/);
  assert.match(pdp.html, /<label class="visually-hidden" for="cep-calc">CEP de entrega<\/label><input id="cep-calc" name="cep" inputmode="numeric"/);
  assert.match(pdp.html, /data-ship-out role="status" aria-live="polite"/);

  const quote = async (q) => { const r = await s.request('/frete/cotacao?' + new URLSearchParams(q), { cookies: false }); return { status: r.res.status, headers: r.res.headers, body: JSON.parse(r.html) }; };
  const ok = await quote({ cep: '01001-000', slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '2' });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(ok.headers.get('set-cookie'), null, 'a cotação não grava cookie');
  assert.equal(ok.body.cep, '01001-000');
  assert.deepEqual(ok.body.local, { cidade: 'São Paulo', uf: 'SP' });
  assert.deepEqual(ok.body.itens, [{ sku: 'SC-campo-teste-40', numeracao: '40', quantidade: 2 }]);
  assert.deepEqual(ok.body.opcoes.map((o) => o.linha), ['Frete grátis · Grátis · 8 a 10 dias', 'Frete expresso · R$ 30,00 · até 3 dias']);
  assert.deepEqual(ok.body.opcoes.map((o) => [o.id, o.centavos, o.gratis, o.diasMin, o.diasMax]), [['gratis', 0, true, 8, 10], ['expresso', 3000, false, null, 3]]);
  // Relógio do teste: domingo 06/12/2026. Todos os dias contam (inclusive fim de semana), menos feriados nacionais, a partir de amanhã.
  assert.equal(ok.body.calculadoEm, '2026-12-06');
  assert.deepEqual(ok.body.opcoes.map((o) => o.previsao), [
    { de: '2026-12-14', ate: '2026-12-16', texto: 'Receba entre 14/12 e 16/12' }, { de: null, ate: '2026-12-09', texto: 'Receba até 09/12' }]);
  // Sem numeração escolhida: cota o produto (o Comprar continua exigindo a numeração).
  assert.equal((await quote({ cep: '01001000', slug: 'campo-teste' })).body.itens[0].quantidade, 1);

  // Validação no servidor.
  for (const cep of ['0100100', '010010001', 'abcde-fgh', '00000-000', '']) assert.equal((await quote({ cep, slug: 'campo-teste' })).body.erro, 'cep', cep);
  assert.equal((await quote({ cep: '99999-999', slug: 'campo-teste' })).status, 404, 'CEP inexistente');
  assert.equal((await quote({ cep: '01001-000', slug: 'campo-teste', variante: '99|Azul' })).status, 404);
  assert.equal((await quote({ cep: '01001-000', slug: 'nao-existe' })).status, 404);
  assert.equal((await quote({ cep: '01001-000', slug: 'campo-teste', quantidade: '11' })).status, 400);
  assert.equal((await quote({ cep: '01001-000', origem: 'carrinho' })).status, 409, 'carrinho vazio');

  // Carrinho: cotação com os itens reais; mesmo preço e prazo da finalização.
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '2' } });
  const cart = await s.request('/carrinho');
  assert.match(cart.html, /data-ship-calc data-origem="carrinho"/);
  const r = await s.request('/frete/cotacao?cep=01001-000&origem=carrinho');
  const fromCart = JSON.parse(r.html);
  assert.deepEqual(fromCart.itens, [{ sku: 'SC-campo-teste-40', numeracao: '40', quantidade: 2 }]);
  assert.deepEqual(fromCart.opcoes, ok.body.opcoes, 'produto e carrinho: mesma cotação para o mesmo CEP, item e quantidade');
  const checkout = await s.request('/finalizar');
  for (const o of ok.body.opcoes) {
    assert.ok(checkout.html.includes(`value="${o.id}" data-cents="${o.centavos}"`), o.id);
    assert.ok(checkout.html.includes(`<strong>${o.nome}</strong><small class="ship-card__meta">Entrega em ${o.prazo}</small>`), o.linha);
  }
  // Logo dos Correios aparece só no cartão do frete expresso (SEDEX), não nos demais.
  assert.equal((checkout.html.match(/class="carrier-logo"/g) || []).length, 1, 'logo dos Correios só no expresso');
  assert.ok(checkout.html.includes('ship-card--correios'), 'cartão do expresso marcado com Correios');
  assert.equal(await count(), before, 'consultar CEP não cria pedido nem cobrança');
});

test('Meta (API de Conversões): mesmos eventos do Pixel pelo servidor, só com consentimento, compra paga uma vez', async (t) => {
  const calls = [];
  const fetchMeta = async (url, o) => { calls.push({ url, body: JSON.parse(o.body) }); return { ok: true, status: 200, json: async () => ({ events_received: 1 }) }; };
  const s = await setup({ conversions: (db) => createMetaConversions({ db, token: 'T'.repeat(40), version: 'v27.0', origin, pixelId: () => '1687124762795546', fetchImpl: fetchMeta }) });
  t.after(s.close);
  await s.db.exec(await readFile(new URL('../db/migrations/040_meta_conversoes.sql', import.meta.url), 'utf8'));
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const events = () => calls.map((c) => c.body.data[0]);
  const payloadOf = (html) => JSON.parse(/data-analytics-payload="([^"]*)"/.exec(html)[1].replace(/&quot;/g, '"'));

  // Sem consentimento: nada sai do servidor.
  await s.request('/produto/campo-teste');
  await settle();
  assert.equal(calls.length, 0);

  s.jar.set('sc_consent', 'a1m1');
  s.jar.set('_fbp', 'fb.1.1700000000000.1234567890');
  const pdp = await s.request('/produto/campo-teste?fbclid=AbCdEfGhIjKlMnOp');
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://graph.facebook.com/v27.0/1687124762795546/events');
  assert.equal(calls[0].body.access_token, 'T'.repeat(40));
  const view = events()[0];
  assert.equal(view.event_name, 'ViewContent');
  assert.equal(view.action_source, 'website');
  assert.equal(view.event_id, payloadOf(pdp.html).event_id, 'mesmo event_id no navegador e no servidor');
  assert.equal(view.user_data.fbp, 'fb.1.1700000000000.1234567890');
  assert.match(view.user_data.fbc, /^fb\.1\.\d+\.AbCdEfGhIjKlMnOp$/);
  assert.ok(view.user_data.client_user_agent);
  assert.deepEqual(view.custom_data.content_ids, ['campo-teste']);
  assert.equal(pdp.html.includes('T'.repeat(40)), false, 'token nunca vai para a página');

  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '2', evento_id: 'cart-abc12345xyz' } });
  await settle();
  const cart = events()[1];
  assert.deepEqual([cart.event_name, cart.event_id, cart.custom_data.value, cart.custom_data.num_items], ['AddToCart', 'cart-abc12345xyz', 298, 2]);

  const checkout = await s.request('/finalizar');
  await settle();
  const ini = events()[2];
  assert.equal(ini.event_name, 'InitiateCheckout');
  assert.equal(ini.event_id, payloadOf(checkout.html).event_id);
  assert.equal(ini.custom_data.value, 298);

  const attempt = /name="tentativa" value="([^"]+)"/.exec(checkout.html)[1];
  const validade = /name="validade" value="([^"]+)"/.exec(checkout.html)[1];
  const done = await s.request('/finalizar', { method: 'POST', form: { tentativa: attempt, validade, nome: 'Cliente Teste da Silva', email: ' Cliente@Example.test ',
    telefone: '(11) 90000-0000', cpf, cep: '01001-000', rua: 'Praça da Sé', numero: '1', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP', aceite: 'on', frete: 'expresso' } });
  const orderId = done.res.headers.get('location').split('/').pop();
  assert.equal(calls.length, 3, 'criar o pedido não envia compra');
  const { rows: [sig] } = await s.db.query('SELECT fbp, purchase_sent_at FROM sports.order_meta_signals WHERE order_id = $1', [orderId]);
  assert.equal(sig.fbp, 'fb.1.1700000000000.1234567890');
  assert.equal(sig.purchase_sent_at, null);

  Object.assign(s.paradise.charges.get(orderId), { status: 'approved', updated_at: '2026-12-06 10:04:00' });
  await s.request('/webhooks/paradise/' + token, { method: 'POST', json: { external_id: orderId } });
  await s.request('/webhooks/paradise/' + token, { method: 'POST', json: { external_id: orderId } });
  const purchases = events().filter((e) => e.event_name === 'Purchase');
  assert.equal(purchases.length, 1, 'compra enviada uma vez, mesmo com webhook repetido');
  const p = purchases[0];
  const { rows: [o] } = await s.db.query('SELECT order_number::text AS n, total_cents FROM sports.orders WHERE id = $1', [orderId]);
  assert.equal(p.event_id, 'compra-' + o.n);
  assert.equal(p.custom_data.value, o.total_cents / 100);
  assert.equal(p.custom_data.currency, 'BRL');
  assert.deepEqual(p.custom_data.contents, [{ id: 'campo-teste', quantity: 2, item_price: 149 }]);
  const h = (v) => createHash('sha256').update(v).digest('hex');
  assert.deepEqual(p.user_data.em, [h('cliente@example.test')]);
  assert.deepEqual(p.user_data.ph, [h('5511900000000')]);
  assert.deepEqual([p.user_data.fn, p.user_data.ln, p.user_data.ct, p.user_data.st, p.user_data.zp], [[h('cliente')], [h('silva')], [h('saopaulo')], [h('sp')], [h('01001000')]]);
  assert.equal(p.user_data.fbp, 'fb.1.1700000000000.1234567890');
  assert.equal(JSON.stringify(p).includes('Cliente@Example'), false, 'nenhum dado pessoal em claro');
  const { rows: [after] } = await s.db.query('SELECT fbp, client_ip, user_agent, purchase_sent_at FROM sports.order_meta_signals WHERE order_id = $1', [orderId]);
  assert.deepEqual([after.fbp, after.client_ip, after.user_agent], [null, null, null], 'sinais apagados depois do envio');
  assert.ok(after.purchase_sent_at);
  const paid = await s.request('/pedido/' + orderId);
  assert.equal(payloadOf(paid.html).event_id, 'compra-' + o.n, 'navegador usa o mesmo event_id da compra');
});

test('cart → checkout → Pix → verified payment confirms the order once', async (t) => {
  const key = chaveCpf({ CPF_ENCRYPTION_KEY: 'k'.repeat(48) });
  const pagos = [], avisos = [];
  // Notificação do painel fora do ar (lança erro): a compra precisa seguir normalmente.
  const s = await setup({ cpfKey: key, onPaid: async (id) => { pagos.push(id); }, notify: (ev) => { avisos.push(ev); throw new Error('push fora do ar'); } });
  t.after(s.close);
  assert.equal(await checkoutSchemaReady(s.db), true);

  const pdp = await s.request('/produto/campo-teste');
  assert.match(pdp.html, /action="\/carrinho\/adicionar"/);
  assert.match(pdp.html, /<input type="radio" name="variante" value="40\|Preta, branca" data-cents="14900">/);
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
  assert.ok(details.cpf_ciphertext, 'CPF is stored');
  assert.ok(!Buffer.from(details.cpf_ciphertext).toString('latin1').includes('52998224725'), 'only encrypted');
  assert.equal(decryptCpf(details.cpf_ciphertext, key), '52998224725');
  // Cliente do painel (migração 034): criado pelo e-mail do pedido e ligado a ele, sem duplicar no duplo clique.
  const { rows: clientes } = await s.db.query('SELECT c.full_name, c.email, c.phone, (SELECT count(*)::int FROM sports.orders o WHERE o.customer_id = c.id) pedidos FROM sports.customers c');
  assert.deepEqual(clientes, [{ full_name: 'Cliente Teste', email: 'cliente@example.test', phone: '11900000000', pedidos: 1 }]);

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
  assert.deepEqual(pagos, [orderId], 'WhatsApp confirmation hook runs once, after the payment is saved');
  assert.deepEqual(avisos, [{ tipo: 'pagamento', orderId, metodo: 'pix' }], 'panel push: "Pix gerado" once, even when the notifier fails');

  const paid = await s.request(orderPath);
  assert.match(paid.html, /Pagamento confirmado/); assert.doesNotMatch(paid.html, /<!--canal-/);
  assert.match(paid.html, /Frete expresso: até 3 dias após a confirmação do pagamento/);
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
  // Não confirma, e também não pede para pagar de novo: o cliente vê "em conferência" e o painel é avisado.
  assert.match(tampered.html, /Pagamento em conferência/, 'amount mismatch is not accepted');
  assert.doesNotMatch(tampered.html, /Pagamento confirmado/);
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

const buyerFor = (html, frete = 'gratis') => ({ tentativa: /name="tentativa" value="([^"]+)"/.exec(html)[1], validade: /name="validade" value="([^"]+)"/.exec(html)[1],
  nome: 'Cliente Teste', email: 'c@example.test', telefone: '11900000000', cpf, cep: '01001000', rua: 'Rua A', numero: '10', bairro: 'Centro',
  cidade: 'São Paulo', uf: 'SP', aceite: 'on', frete });

test('orders up to R$ 200 go to OmegaPay; larger ones to Paradise', async (t) => {
  const s = await setup({ withOmega: true });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' } });
  const done = await s.request('/finalizar', { method: 'POST', form: buyerFor((await s.request('/finalizar')).html) });
  const orderPath = done.res.headers.get('location');
  const orderId = orderPath.split('/').pop();
  assert.equal(s.paradise.calls.length, 0, 'R$ 149,00 does not touch Paradise');
  const create = s.omega.calls.find((c) => c.path === '/api/v1/gateway/pix/receive');
  assert.equal(create.body.amount, 149, 'OmegaPay takes reais');
  assert.equal(create.body.identifier, orderId);
  assert.equal(create.body.client.document, '52998224725');
  assert.deepEqual(create.body.products.map((p) => [p.quantity, p.price]), [[1, 149]]);
  assert.equal(create.body.shippingFee, 0);
  assert.equal(create.body.callbackUrl, `${origin}/webhooks/omegapay/${omegaToken}`);
  assert.equal(create.headers['x-secret-key'], 'sk_' + 's'.repeat(30));
  const { rows: [pay] } = await s.db.query('SELECT provider, provider_charge_id, amount_cents, pix_qr_data_uri FROM sports.payments WHERE order_id = $1', [orderId]);
  assert.deepEqual([pay.provider, pay.provider_charge_id, pay.amount_cents], ['omegapay', 'omg1', 14900]);
  assert.match(pay.pix_qr_data_uri, /^data:image\/png;base64,/, 'QR is generated locally from the Pix code');

  const page = await s.request(orderPath);
  assert.match(page.html, /00020126OMEGAomg1/);
  assert.match(page.html, /<textarea id="pix-code" readonly/);
  assert.match(page.html, /<button type="button"[^>]*data-copy-pix aria-controls="pix-code" hidden>.*Copiar código Pix/);
  assert.match(page.html, /<img class="pix-qr" src="data:image\/png;base64,/);
  const queries = () => s.omega.calls.filter((c) => c.path === '/api/v1/gateway/transactions').length;
  assert.equal(queries(), 0, 'no polling right after the charge is created');

  // Webhook forjado: a consulta diz pendente → nada muda.
  const forged = await s.request('/webhooks/omegapay/' + omegaToken, { method: 'POST', json: { event: 'TRANSACTION_PAID', transaction: { id: 'omg1', status: 'COMPLETED' } } });
  assert.equal(forged.res.status, 200);
  assert.equal((await s.db.query('SELECT status FROM sports.orders WHERE id = $1', [orderId])).rows[0].status, 'awaiting_payment');
  assert.equal((await s.request('/webhooks/omegapay/errado', { method: 'POST', json: {} })).res.status, 404);

  Object.assign(s.omega.charges.get(orderId), { status: 'COMPLETED', payedAt: '2026-12-06T13:04:00.000Z' });
  await s.request('/webhooks/omegapay/' + omegaToken, { method: 'POST', json: { event: 'TRANSACTION_PAID', transaction: { id: 'omg1' } } });
  const { rows: [o] } = await s.db.query('SELECT o.status, p.status AS pay FROM sports.orders o JOIN sports.payments p ON p.order_id = o.id WHERE o.id = $1', [orderId]);
  assert.deepEqual([o.status, o.pay], ['confirmed', 'paid']);
  assert.match((await s.request(orderPath)).html, /Pagamento confirmado/);

  // Acima de R$ 200 → Paradise.
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '41|Preta, branca', quantidade: '2' } });
  await s.request('/finalizar', { method: 'POST', form: buyerFor((await s.request('/finalizar')).html) });
  assert.equal(s.paradise.calls.find((c) => c.path === '/api/v1/transaction').body.amount, 29800);
  assert.equal(s.omega.calls.filter((c) => c.path === '/api/v1/gateway/pix/receive').length, 1);
});

test('OmegaPay is only re-queried as a fallback when the webhook is late', async (t) => {
  const s = await setup({ withOmega: true });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
  const orderPath = (await s.request('/finalizar', { method: 'POST', form: buyerFor((await s.request('/finalizar')).html) })).res.headers.get('location');
  const orderId = orderPath.split('/').pop();
  await s.db.query("UPDATE sports.payments SET created_at = created_at - interval '3 minutes' WHERE order_id = $1", [orderId]);
  Object.assign(s.omega.charges.get(orderId), { status: 'COMPLETED', payedAt: new Date(Date.now() - 60_000).toISOString().replace(/\.\d{3}Z$/, '.000Z') });
  s.setClock(new Date(Date.now()));
  const page = await s.request(orderPath);
  assert.match(page.html, /Pagamento confirmado/);
  assert.deepEqual(s.omega.calls.filter((c) => c.path === '/api/v1/gateway/transactions').map((c) => c.query), [{ clientIdentifier: orderId }]);
});

test('with only OmegaPay, orders above R$ 200 are refused before creating anything', async (t) => {
  const s = await setup({ withParadise: false, withOmega: true });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '2' } });
  const res = await s.request('/finalizar', { method: 'POST', form: buyerFor((await s.request('/finalizar')).html) });
  assert.equal(res.res.status, 422);
  assert.match(res.html, /pedidos de até R\$\s?200,00/);
  assert.equal(s.omega.calls.length, 0);
  assert.equal((await s.db.query('SELECT count(*)::int n FROM sports.orders')).rows[0].n, 0);
});

test('VizzionPay is the primary Pix gateway, for any amount (also above R$ 200)', async (t) => {
  const s = await setup({ withOmega: true, withVizzion: true });
  t.after(s.close);
  // R$ 298,00 (acima do limite da OmegaPay): vai para a VizzionPay, sem tocar OmegaPay nem Paradise.
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '41|Preta, branca', quantidade: '2' } });
  const done = await s.request('/finalizar', { method: 'POST', form: buyerFor((await s.request('/finalizar')).html) });
  const orderPath = done.res.headers.get('location');
  const orderId = orderPath.split('/').pop();
  assert.equal(s.paradise.calls.length, 0);
  assert.equal(s.omega.calls.length, 0);
  const create = s.vizzion.calls.find((c) => c.path === '/api/v1/gateway/pix/receive');
  assert.equal(create.host, 'app.vizzionpay.com.br');
  assert.equal(create.method, 'POST');
  assert.equal(create.headers['x-public-key'], 'vk_' + 'p'.repeat(30));
  assert.equal(create.headers['x-secret-key'], 'vs_' + 's'.repeat(30));
  assert.equal(create.body.amount, 298, 'VizzionPay takes reais');
  assert.equal(create.body.identifier, orderId);
  assert.deepEqual(create.body.products.map((p) => [p.quantity, p.price]), [[2, 149]]);
  assert.equal(create.body.callbackUrl, `${origin}/webhooks/vizzionpay/${vizzionToken}`);
  const { rows: [pay] } = await s.db.query('SELECT provider, provider_charge_id, amount_cents FROM sports.payments WHERE order_id = $1', [orderId]);
  assert.deepEqual([pay.provider, pay.provider_charge_id, pay.amount_cents], ['vizzionpay', 'vzp1', 29800]);
  assert.match((await s.request(orderPath)).html, /00020126OMEGAvzp1/);
  assert.equal(s.vizzion.calls.filter((c) => c.path === '/api/v1/gateway/transactions').length, 0, 'no polling right after the charge is created');

  // Webhook com token errado: 404. Webhook forjado (a consulta diz pendente): nada muda.
  assert.equal((await s.request('/webhooks/vizzionpay/errado', { method: 'POST', json: {} })).res.status, 404);
  assert.equal((await s.request('/webhooks/omegapay/' + vizzionToken, { method: 'POST', json: {} })).res.status, 404, 'tokens are per gateway');
  await s.request('/webhooks/vizzionpay/' + vizzionToken, { method: 'POST', json: { event: 'TRANSACTION_PAID', transaction: { id: 'vzp1', status: 'COMPLETED' } } });
  assert.equal((await s.db.query('SELECT status FROM sports.orders WHERE id = $1', [orderId])).rows[0].status, 'awaiting_payment');

  // Pago de verdade: o webhook dispara a consulta autenticada e o pedido é confirmado.
  Object.assign(s.vizzion.charges.get(orderId), { status: 'COMPLETED', payedAt: '2026-12-06T13:04:00.000Z' });
  const hook = await s.request('/webhooks/vizzionpay/' + vizzionToken, { method: 'POST', json: { event: 'TRANSACTION_PAID', transaction: { id: 'vzp1' } } });
  assert.equal(hook.res.status, 200);
  const { rows: [o] } = await s.db.query('SELECT o.status, p.status AS pay FROM sports.orders o JOIN sports.payments p ON p.order_id = o.id WHERE o.id = $1', [orderId]);
  assert.deepEqual([o.status, o.pay], ['confirmed', 'paid']);
  assert.deepEqual(s.vizzion.calls.filter((c) => c.path === '/api/v1/gateway/transactions').map((c) => c.query), [{ id: 'vzp1' }, { id: 'vzp1' }]);

  // Pedido pequeno também vai para a VizzionPay (principal), não para a OmegaPay.
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
  await s.request('/finalizar', { method: 'POST', form: buyerFor((await s.request('/finalizar')).html) });
  assert.equal(s.vizzion.calls.filter((c) => c.path === '/api/v1/gateway/pix/receive').length, 2);
  assert.equal(s.omega.calls.length, 0);
});

test('VizzionPay is only re-queried as a fallback when the webhook is late', async (t) => {
  const s = await setup({ withParadise: false, withVizzion: true });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
  const orderPath = (await s.request('/finalizar', { method: 'POST', form: buyerFor((await s.request('/finalizar')).html) })).res.headers.get('location');
  const orderId = orderPath.split('/').pop();
  await s.request(orderPath);
  assert.equal(s.vizzion.calls.filter((c) => c.path === '/api/v1/gateway/transactions').length, 0, 'no query in the first 2 minutes');
  await s.db.query("UPDATE sports.payments SET created_at = created_at - interval '3 minutes' WHERE order_id = $1", [orderId]);
  Object.assign(s.vizzion.charges.get(orderId), { status: 'COMPLETED', payedAt: new Date(Date.now() - 60_000).toISOString().replace(/\.\d{3}Z$/, '.000Z') });
  s.setClock(new Date(Date.now()));
  assert.match((await s.request(orderPath)).html, /Pagamento confirmado/);
  assert.deepEqual(s.vizzion.calls.filter((c) => c.path === '/api/v1/gateway/transactions').map((c) => c.query), [{ clientIdentifier: orderId }]);
});

test('product page: size buttons, buy now and related products', async (t) => {
  const s = await setup();
  t.after(s.close);
  await s.db.exec(`
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock)
      SELECT id, 'SC-campo-teste-42', '42', 'Preta, branca', 14900, false FROM sports.products WHERE slug = 'campo-teste';
    INSERT INTO sports.products (category_id, slug, name, published_at) SELECT id, 'campo-outra', 'Chuteira Outra', now() - interval '2 day' FROM sports.categories;
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock)
      SELECT id, 'SC-campo-outra-40', '40', 'Azul', 19900, true FROM sports.products WHERE slug = 'campo-outra';`);
  const pdp = await s.request('/produto/campo-teste');
  assert.match(pdp.html, /name="variante" value="39\|Preta, branca" data-cents="14900" required>/, 'first available size carries required');
  assert.match(pdp.html, /<label class="size-option is-out"><input type="radio" name="variante" value="42\|Preta, branca" disabled>/, 'sold-out size is shown but disabled');
  assert.match(pdp.html, /name="destino" value="finalizar">Comprar agora /);
  assert.match(pdp.html, /href="\/guia#tamanhos"/);
  assert.match(pdp.html, /Veja também[\s\S]*\/produto\/campo-outra/, 'related product from the same category');
  assert.doesNotMatch(pdp.html.split('Veja também')[1], /\/produto\/campo-teste"/, 'current product not repeated');

  const buyNow = await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', destino: 'finalizar' } });
  assert.equal(buyNow.res.status, 303);
  assert.equal(buyNow.res.headers.get('location'), '/finalizar');
  const soldOut = await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '42|Preta, branca', destino: 'finalizar' } });
  assert.equal(soldOut.res.headers.get('location'), '/produto/campo-teste?erro=numeracao', 'server still refuses a sold-out size');
});

test('coupons: server computes the discount, checks rules again and counts uses', async (t) => {
  const s = await setup();
  t.after(s.close);
  await s.db.exec(`
    INSERT INTO sports.coupons (code, kind, value, min_subtotal_cents) VALUES ('DEZ', 'percent', 10, 0), ('FIXO20', 'fixed', 2000, 20000);
    INSERT INTO sports.coupons (code, kind, value, ends_at) VALUES ('VELHO', 'percent', 10, now() - interval '1 day');
    INSERT INTO sports.coupons (code, kind, value, max_uses) VALUES ('UMAVEZ', 'percent', 5, 1);`);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' } });
  const page = await s.request('/finalizar');
  assert.match(page.html, /Cupom de desconto/);
  const base = buyerFor(page.html);

  const old = await s.request('/finalizar', { method: 'POST', form: { ...base, cupom: 'velho', acao: 'cupom' } });
  assert.match(old.html, /Cupom inválido ou fora da validade/);
  const min = await s.request('/finalizar', { method: 'POST', form: { ...base, cupom: 'FIXO20', acao: 'cupom' } });
  assert.match(min.html, /a partir de R\$\s?200,00 em produtos/);
  const ok = await s.request('/finalizar', { method: 'POST', form: { ...base, cupom: ' dez ', acao: 'cupom' } });
  assert.match(ok.html, /Cupom <strong>DEZ<\/strong> aplicado: − R\$\s?14,90/);
  assert.match(ok.html, /data-subtotal="13410"/, 'live total starts from the discounted subtotal');
  assert.equal(s.paradise.calls.length, 0, 'applying a coupon creates nothing');

  // Valor enviado pelo navegador é ignorado: só o código conta.
  const done = await s.request('/finalizar', { method: 'POST', form: { ...buyerFor(ok.html), cupom: 'DEZ', desconto: '14900' } });
  assert.equal(done.res.status, 303);
  const charge = s.paradise.calls.find((c) => c.path === '/api/v1/transaction');
  assert.equal(charge.body.amount, 13410, '149,00 − 10% + frete grátis');
  const { rows: [o] } = await s.db.query('SELECT discount_cents, total_cents FROM sports.orders');
  assert.deepEqual(o, { discount_cents: 1490, total_cents: 13410 });
  const order = await s.request(done.res.headers.get('location'));
  assert.match(order.html, /Desconto do cupom<\/dt><dd>− R\$\s?14,90/);

  // Limite de usos: o segundo pedido é recusado; um pedido cancelado devolve o uso.
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '41|Preta, branca' } });
  const first = await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), cupom: 'UMAVEZ' } });
  assert.equal(first.res.status, 303);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
  const second = await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), cupom: 'UMAVEZ' } });
  assert.equal(second.res.status, 422);
  assert.match(second.html, /atingiu o limite de usos/);
  await s.db.query("UPDATE sports.orders SET status = 'cancelled' WHERE id = $1", [first.res.headers.get('location').split('/').pop()]);
  const again = await s.request('/finalizar', { method: 'POST', form: { ...base, cupom: 'UMAVEZ', acao: 'cupom' } });
  assert.match(again.html, /Cupom <strong>UMAVEZ<\/strong> aplicado/);

  // O banco também recusa direto: cupom fora da validade e pedido que já tem cobrança.
  const { rows: [fresh] } = await s.db.query("INSERT INTO sports.orders (status, subtotal_cents, shipping_cents) VALUES ('awaiting_payment', 14900, 0) RETURNING id");
  await assert.rejects(s.db.query("SELECT sports.apply_order_coupon($1, 'VELHO')", [fresh.id]), /invalido/);
  const paidOrder = done.res.headers.get('location').split('/').pop();
  await assert.rejects(s.db.query("SELECT sports.apply_order_coupon($1, 'FIXO20')", [paidOrder]), /outro cupom/);
});

test('coupon per customer (056): same e-mail (Gmail dots/+tag), phone or CPF counts as the same buyer', async (t) => {
  const s = await setup({ cpfKey: chaveCpf({ CPF_ENCRYPTION_KEY: 'k'.repeat(48) }) });
  t.after(s.close);
  // A 056 depende da tabela de campanhas da 020; aqui só a estrutura usada pelo cupom.
  await s.db.exec(`CREATE TABLE IF NOT EXISTS sports.order_campaign_runs (order_id uuid PRIMARY KEY REFERENCES sports.orders ON DELETE CASCADE,
    campaign_discount_cents integer NOT NULL DEFAULT 0, applied_at timestamptz NOT NULL DEFAULT now());`);
  await s.db.exec(await readFile(new URL('../db/migrations/056_cupom_por_cliente.sql', import.meta.url), 'utf8'));
  await s.db.exec("INSERT INTO sports.coupons (code, kind, value, max_uses_per_customer) VALUES ('UMPORCLIENTE', 'percent', 10, 1)");
  const comprar = async (dados) => {
    await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' } });
    return s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), cupom: 'UMPORCLIENTE', ...dados } });
  };
  const ana = await comprar({ email: 'Ana.Silva+promo@gmail.com', telefone: '(11) 98888-7777', cpf: '529.982.247-25' });
  assert.equal(ana.res.status, 303);
  const { rows: [r] } = await s.db.query('SELECT buyer_keys FROM sports.coupon_redemptions');
  assert.deepEqual(r.buyer_keys.slice(0, 2), ['e:anasilva@gmail.com', 't:11988887777']);
  assert.match(r.buyer_keys[2], /^c:[0-9a-f]{40}$/, 'CPF só como HMAC');
  assert.ok(!r.buyer_keys.join().includes('52998224725'));

  const mesmoEmail = await comprar({ email: 'anasilva@googlemail.com', telefone: '21977776666', cpf: '111.444.777-35' });
  assert.equal(mesmoEmail.res.status, 422);
  assert.match(mesmoEmail.html, /Você já usou este cupom/);
  const mesmoCelular = await comprar({ email: 'outra@example.test', telefone: '+55 11 98888-7777', cpf: '111.444.777-35' });
  assert.match(mesmoCelular.html, /Você já usou este cupom/);
  const mesmoCpf = await comprar({ email: 'mais@example.test', telefone: '31966665555', cpf: '52998224725' });
  assert.match(mesmoCpf.html, /Você já usou este cupom/);
  // O aviso aparece já ao aplicar o cupom, antes de criar pedido.
  const aplicar = await comprar({ email: 'ana.silva@gmail.com', acao: 'cupom' });
  assert.match(aplicar.html, /Você já usou este cupom/);

  const bia = await comprar({ email: 'bia@example.test', telefone: '11955554444', cpf: '111.444.777-35' });
  assert.equal(bia.res.status, 303, 'outra cliente usa normalmente');
  // Pedido cancelado (Pix expirado) devolve o uso daquela cliente.
  await s.db.query("UPDATE sports.orders SET status = 'cancelled' WHERE id = $1", [ana.res.headers.get('location').split('/').pop()]);
  assert.equal((await comprar({ email: 'ana.silva@gmail.com', telefone: '11988887777', cpf: cpf })).res.status, 303);
  // Corrida: o banco recusa direto, mesmo que o servidor não tenha pré-conferido.
  const { rows: [fresh] } = await s.db.query("INSERT INTO sports.orders (status, subtotal_cents, shipping_cents) VALUES ('awaiting_payment', 14900, 0) RETURNING id");
  await assert.rejects(s.db.query("SELECT sports.apply_order_coupon($1, 'UMPORCLIENTE', sports.chaves_cliente('bia@example.test', null, null))", [fresh.id]), /ja_usado/);
});

test('abandoned cart (057): reminder only with consent, hashed scope, recovery link and link to the order', async (t) => {
  const s = await setup();
  t.after(s.close);
  await s.db.exec(await readFile(new URL('../db/migrations/057_carrinho_abandonado.sql', import.meta.url), 'utf8'));
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' } });
  const lembrete = (json, headers = { origin }) => s.request('/finalizar/lembrete', { method: 'POST', json, headers });
  const pagina = (await s.request('/finalizar')).html;
  assert.match(pagina, /name="lembrete" data-lembrete>/, 'desmarcado por padrão');
  assert.equal((await lembrete({ lembrete: true, telefone: '11988887777' }, {})).res.status, 403, 'só pela loja');
  assert.equal((await lembrete({ lembrete: true, telefone: '123' })).res.status, 422);
  assert.equal((await lembrete({ lembrete: true, nome: ' Ana  Silva ', email: 'ANA@Example.test', telefone: '+55 (11) 98888-7777' })).res.status, 204);
  let { rows } = await s.db.query('SELECT * FROM sports.checkout_drafts');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].buyer_name, rows[0].buyer_email, rows[0].buyer_phone, rows[0].subtotal_cents], ['Ana Silva', 'ana@example.test', '11988887777', 14900]);
  assert.equal(rows[0].items[0].tamanho, '40');
  assert.match(rows[0].scope_hash, /^[0-9a-f]{64}$/);
  assert.ok(![...s.jar.values()].some((v) => rows[0].scope_hash.includes(v)), 'o cookie de escopo não vai para o banco');
  // Desmarcar apaga.
  assert.equal((await lembrete({ lembrete: false })).res.status, 204);
  assert.equal((await s.db.query('SELECT count(*)::int n FROM sports.checkout_drafts')).rows[0].n, 0);
  await lembrete({ lembrete: true, nome: 'Ana Silva', email: 'ana@example.test', telefone: '11988887777' });
  ({ rows } = await s.db.query('SELECT id, cart FROM sports.checkout_drafts'));

  // Link de recuperação em outro aparelho (carrinho vazio): refaz o carrinho e guarda o cupom do link.
  const salvo = new Map(s.jar); s.jar.clear();
  const volta = await s.request('/carrinho/recuperar/' + rows[0].id + '?cupom=volta10');
  assert.equal(volta.res.status, 303);
  assert.equal(volta.res.headers.get('location'), '/carrinho');
  assert.match((await s.request('/carrinho')).html, /Chuteira Teste/);
  assert.equal((await s.request('/carrinho/recuperar/00000000-0000-4000-8000-000000000000')).res.status, 303, 'link inválido só abre o carrinho');
  s.jar.clear(); for (const [k, v] of salvo) s.jar.set(k, v);

  // Pedido criado neste navegador fica ligado ao contato.
  const done = await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), lembrete: 'on' } });
  assert.equal(done.res.status, 303);
  const orderId = done.res.headers.get('location').split('/').pop();
  assert.equal((await s.db.query('SELECT order_id FROM sports.checkout_drafts')).rows[0].order_id, orderId);
});

test('screens: cart counter and photo, live total on checkout, CEP lookup', async (t) => {
  const s = await setup();
  t.after(s.close);
  assert.ok((await s.request('/catalogo')).html.includes('data-cart-count></b>'), 'empty cart shows no number');
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '2' } });
  const cart = await s.request('/carrinho');
  assert.ok(cart.html.includes('data-cart-count>2</b>'));
  assert.match(cart.html, /class="cart-thumb"/);
  const checkout = await s.request('/finalizar');
  assert.match(checkout.html, /data-subtotal="29800"/);
  assert.match(checkout.html, /data-cents="3000" data-name="Frete expresso"/);
  assert.match(checkout.html, /class="total"><dt>Total<\/dt><dd data-checkout-total>R\$\s?298,00/);
  assert.doesNotMatch(checkout.html, /class="pay-total"/);
  assert.match(checkout.html, /data-pay-value>R\$\s?298,00/);
  assert.doesNotMatch(checkout.html, /Total sem frete/);
  assert.match(checkout.html, /src="\/assets\/ui\.js\?v=[0-9a-f]{10}"/);
  const cep = await s.request('/cep/01001-000');
  assert.deepEqual(JSON.parse(cep.html), { rua: 'Praça da Sé', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP' });
  assert.equal((await s.request('/cep/99999999')).res.status, 404);
  assert.equal((await s.request('/cep/123')).res.status, 400);
  const catalog = await s.request('/catalogo');
  assert.doesNotMatch(catalog.html, /Tipo de piso/, 'empty filter is hidden');
  assert.match(catalog.html, /data-collapse-mobile data-active-filters="0"/);
});

/** Stripe simulada (sem rede): guarda as sessões criadas; a assinatura de webhook é a da biblioteca real. */
function fakeStripe() {
  const sessions = new Map();
  const created = [];
  return {
    sessions, created,
    webhooks: new Stripe('sk_test_fake').webhooks,
    checkout: { sessions: {
      create: async (params) => {
        created.push(params);
        const id = 'cs_test_' + (created.length);
        const s = { id, client_secret: id + '_secret_x', status: 'open', payment_status: 'unpaid', currency: params.line_items[0].price_data.currency,
          amount_total: params.line_items[0].quantity * params.line_items[0].price_data.unit_amount, expires_at: params.expires_at,
          metadata: params.metadata, client_reference_id: params.client_reference_id, payment_intent: null };
        sessions.set(id, s);
        return s;
      },
      retrieve: async (id) => { if (!sessions.has(id)) throw Object.assign(new Error('No such checkout.session'), { type: 'StripeInvalidRequestError' }); return sessions.get(id); },
    } },
  };
}

test('card (Stripe): the session charges exactly the order total from the database and confirms the order', async (t) => {
  const stripe = fakeStripe();
  const s = await setup({ stripe });
  t.after(s.close);
  // 3 chuteiras (R$ 149,00 cada) + frete escolhido: o total vem do pedido, nunca do navegador.
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '3' } });
  const form = await s.request('/finalizar');
  assert.match(form.html, /name="pagamento" value="cartao"/);
  // Parte 3: Pix recomendado, botão com valor e "Continuar com cartão".
  assert.match(form.html, /<strong>Pix <span class="pay-chip">Recomendado<\/span>/);
  assert.match(form.html, /data-label-cartao="Continuar com cartão"/);
  assert.match(form.html, /data-pay-value>R\$.447,00</);
  const done = await s.request('/finalizar', { method: 'POST', form: { ...buyerFor(form.html), pagamento: 'cartao', total: '1' } /* total do navegador é ignorado */ });
  const orderPath = done.res.headers.get('location');
  const orderId = orderPath.split('/').pop();
  const { rows: [order] } = await s.db.query('SELECT total_cents FROM sports.orders WHERE id = $1', [orderId]);
  assert.equal(order.total_cents, 44700);
  assert.equal(s.paradise.calls.length, 0, 'no Pix charge for a card order');
  assert.equal(stripe.created.length, 1);
  const params = stripe.created[0];
  assert.equal(params.line_items[0].price_data.unit_amount, 44700);
  assert.equal(params.line_items[0].price_data.currency, 'brl');
  assert.equal(params.ui_mode, 'form');
  assert.equal(params.integration_identifier, 'custom_embedded_web_0002');
  assert.equal(params.metadata.order_id, orderId);
  assert.equal(params.customer_email, 'c@example.test');
  assert.equal(params.return_url, `${origin}/pedido/${orderId}?session_id={CHECKOUT_SESSION_ID}`);
  assert.match(params.line_items[0].price_data.product_data.description, /3× Chuteira Teste/);
  const { rows: [pay] } = await s.db.query('SELECT provider, provider_charge_id, amount_cents, status FROM sports.payments WHERE order_id = $1', [orderId]);
  assert.deepEqual([pay.provider, pay.provider_charge_id, pay.amount_cents, pay.status], ['stripe', 'cs_test_1', 44700, 'pending']);

  // Página do pedido: formulário da Stripe com CSP liberando só os domínios dela.
  const page = await s.request(orderPath);
  assert.match(page.html, /<h2>Pagamento<\/h2>/);
  assert.match(page.html, /<div id="checkout-form" data-stripe-key="pk_test_123" data-endpoint="\/pedido\/[0-9a-f-]+\/cartao">/);
  assert.match(page.html, /<script src="https:\/\/js\.stripe\.com\/dahlia\/stripe\.js"><\/script>/);
  const csp = page.res.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'[^;]* https:\/\/js\.stripe\.com/);
  assert.match(csp, /frame-src https:\/\/js\.stripe\.com https:\/\/\*\.js\.stripe\.com https:\/\/hooks\.stripe\.com/);
  assert.match(csp, /script-src [^;]*https:\/\/\*\.js\.stripe\.com/);
  assert.match(csp, /connect-src 'self'[^;]* https:\/\/api\.stripe\.com/);
  assert.match((await s.request('/assets/stripe-form.js')).html, /initCheckoutFormSdk/);

  // client_secret: só pela própria loja e para o navegador do pedido.
  assert.equal((await s.request(orderPath + '/cartao', { method: 'POST', headers: { origin: 'https://evil.example' } })).res.status, 403);
  assert.equal((await s.request(orderPath + '/cartao', { method: 'POST', headers: { origin }, cookies: false })).res.status, 404);
  const secret = await s.request(orderPath + '/cartao', { method: 'POST', headers: { origin } });
  assert.deepEqual(JSON.parse(secret.html), { client_secret: 'cs_test_1_secret_x' });

  // Finalizar de novo o mesmo pedido não cria outra sessão.
  assert.equal(stripe.created.length, 1);

  // Webhook com assinatura inválida: recusado, nada muda.
  const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'checkout.session.completed', data: { object: { id: 'cs_test_1', object: 'checkout.session' } } });
  const bad = await s.request('/webhooks/stripe', { method: 'POST', json: JSON.parse(payload), headers: { 'stripe-signature': 't=1,v1=errado' } });
  assert.equal(bad.res.status, 400);
  // Assinatura válida, mas a Stripe ainda diz "não pago": nada muda (o corpo do webhook não é usado como verdade).
  const sign = () => stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test' });
  const post = (headers) => fetch(s.base + '/webhooks/stripe', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: payload });
  assert.equal((await post({ 'stripe-signature': sign() })).status, 200);
  assert.equal((await s.db.query('SELECT status FROM sports.orders WHERE id = $1', [orderId])).rows[0].status, 'awaiting_payment');

  // A Stripe confirma o pagamento: o webhook reconsulta a sessão e confirma o pedido.
  Object.assign(stripe.sessions.get('cs_test_1'), { status: 'complete', payment_status: 'paid',
    payment_intent: { id: 'pi_1', latest_charge: { id: 'ch_1', created: Math.floor(new Date('2026-12-06T13:04:30.000Z').getTime() / 1000) } } });
  assert.equal((await post({ 'stripe-signature': sign() })).status, 200);
  const { rows: [o] } = await s.db.query('SELECT o.status, p.status AS pay, p.paid_at FROM sports.orders o JOIN sports.payments p ON p.order_id = o.id WHERE o.id = $1', [orderId]);
  assert.deepEqual([o.status, o.pay], ['confirmed', 'paid']);
  assert.equal((await post({ 'stripe-signature': sign() })).status, 200, 'duplicate delivery is harmless');
  const after = await s.request(orderPath + '?session_id=cs_test_1');
  assert.match(after.html, /Pagamento com cartão aprovado/);
  assert.doesNotMatch(after.html, /checkout-form/);
  assert.equal((await s.request(orderPath + '/cartao', { method: 'POST', headers: { origin } })).res.status, 404);
});

test('card (Stripe): the order page confirms without the webhook; an amount mismatch never creates a payment', async (t) => {
  const stripe = fakeStripe();
  const s = await setup({ stripe });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
  const orderPath = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), pagamento: 'cartao' } })).res.headers.get('location');
  Object.assign(stripe.sessions.get('cs_test_1'), { status: 'complete', payment_status: 'paid',
    payment_intent: { id: 'pi_1', latest_charge: { id: 'ch_1', created: Math.floor(new Date('2026-12-06T13:04:30.000Z').getTime() / 1000) } } });
  assert.match((await s.request(orderPath)).html, /Pagamento confirmado/);

  // Stripe devolvendo outro valor: a cobrança não é registrada e o cliente pode refazer o pedido.
  const create = stripe.checkout.sessions.create;
  stripe.checkout.sessions.create = async (params) => ({ ...(await create(params)), amount_total: 100 });
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '41|Preta, branca' } });
  const second = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), pagamento: 'cartao' } })).res.headers.get('location');
  const { rows } = await s.db.query('SELECT 1 FROM sports.payments WHERE order_id = $1', [second.split('/').pop()]);
  assert.equal(rows.length, 0);
  assert.ok(s.logs.some((l) => l[0] === 'checkout.cartao.erro' && l[1] === 'AMOUNT_MISMATCH'));
  assert.match((await s.request(second)).html, /Refazer pedido/);
});

test('saved coupon (pop-up): applied by itself at the minimum, hint below it, removable, used once', async (t) => {
  const s = await setup();
  t.after(s.close);
  await s.db.exec("INSERT INTO sports.coupons (code, kind, value, min_subtotal_cents) VALUES ('BEMVINDO15', 'percent', 15, 20000), ('DEZ', 'percent', 10, 0)");
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' } });
  s.jar.set('sc_cupom', 'BEMVINDO15');

  let cart = await s.request('/carrinho');
  assert.match(cart.html, /Seu cupom de 15% \(BEMVINDO15\) será aplicado em compras acima de R\$\s?200,00/);
  assert.doesNotMatch(cart.html, /Cupom BEMVINDO15<\/dt>/);
  assert.equal(s.jar.get('sc_cupom'), 'BEMVINDO15', 'stays saved below the minimum');
  let page = await s.request('/finalizar');
  assert.match(page.html, /será aplicado em compras acima de R\$\s?200,00/);
  assert.doesNotMatch(page.html, /field-error/, 'no error shown for the saved coupon');

  await s.request('/carrinho/atualizar', { method: 'POST', form: { sku: 'SC-campo-teste-40', quantidade: '2' } });
  cart = await s.request('/carrinho');
  assert.match(cart.html, /Cupom <b>BEMVINDO15<\/b> aplicado ✅/);
  assert.match(cart.html, /Cupom BEMVINDO15<\/dt><dd>− R\$\s?44,70/);
  page = await s.request('/finalizar');
  assert.match(page.html, /Cupom <strong>BEMVINDO15<\/strong> aplicado: − R\$\s?44,70/);

  // Manual coupon still works and replaces the saved one; removing forgets it.
  const manual = await s.request('/finalizar', { method: 'POST', form: { ...buyerFor(page.html), cupom: 'DEZ', acao: 'cupom' } });
  assert.match(manual.html, /Cupom <strong>DEZ<\/strong> aplicado/);
  assert.equal(s.jar.get('sc_cupom'), 'DEZ');
  const removed = await s.request('/finalizar', { method: 'POST', form: { ...buyerFor(manual.html), acao: 'remover_cupom' } });
  assert.doesNotMatch(removed.html, /aplicado:/);
  assert.equal(s.jar.has('sc_cupom'), false);

  // Order with the saved coupon: discount recorded and the cookie is cleared.
  s.jar.set('sc_cupom', 'BEMVINDO15');
  page = await s.request('/finalizar');
  const done = await s.request('/finalizar', { method: 'POST', form: buyerFor(page.html) });
  assert.equal(done.res.status, 303);
  const { rows: [o] } = await s.db.query('SELECT discount_cents FROM sports.orders ORDER BY created_at DESC LIMIT 1');
  assert.equal(o.discount_cents, 4470);
  assert.equal(s.jar.has('sc_cupom'), false, 'used coupon is not reapplied next time');

  // Unknown code in the cookie is dropped silently.
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' } });
  s.jar.set('sc_cupom', 'NAOEXISTE');
  cart = await s.request('/carrinho');
  assert.doesNotMatch(cart.html, /NAOEXISTE/);
  assert.equal(s.jar.has('sc_cupom'), false);
});

/** Mercado Pago simulado (Checkout API via Orders): aprova ou recusa; a mesma chave de idempotência devolve a mesma order. */
function fakeMercadoPago() {
  const orders = new Map();
  const byKey = new Map();
  const created = [];
  let next = 1;
  let result = 'approved';
  let dropResponse = false;
  const order = (body, id) => {
    const pm = body.transactions.payments[0].payment_method;
    if (pm.id === 'pix') {
      // Pix: nasce aguardando a transferência, com o copia e cola.
      return { id, type: 'online', user_id: '777', external_reference: body.external_reference, total_amount: body.total_amount, currency: 'BRL',
        status: 'action_required', status_detail: 'waiting_transfer', last_updated_date: '2026-12-06T13:04:50.000Z',
        transactions: { payments: [{ id: 'PAY' + id.slice(3), amount: body.total_amount, status: 'action_required', status_detail: 'waiting_transfer',
          date_of_expiration: '2026-12-06T13:34:50.000+00:00',
          payment_method: { ...pm, qr_code: '00020126580014br.gov.bcb.pix0136' + id + '5204000053039865802BR6304ABCD' } }] } };
    }
    if (result === 'challenge') {
      return { id, type: 'online', user_id: '777', external_reference: body.external_reference, total_amount: body.total_amount, currency: 'BRL',
        status: 'action_required', status_detail: 'pending_challenge', last_updated_date: '2026-12-06T13:04:50.000Z',
        transactions: { payments: [{ id: 'PAY' + id.slice(3), amount: body.total_amount, status: 'action_required', status_detail: 'pending_challenge',
          payment_method: { ...pm, transaction_security: { url: 'https://www.mercadopago.com.br/auth/card/validation/pages/remedies/x?guest_token=segredo-' + id, validation: 'on_fraud_risk' } } }] } };
    }
    if (result === 'in_review' || result === 'status_novo') {
      return { id, type: 'online', user_id: '777', external_reference: body.external_reference, total_amount: body.total_amount, currency: 'BRL',
        status: result, status_detail: result, last_updated_date: '2026-12-06T13:04:50.000Z',
        transactions: { payments: [{ id: 'PAY' + id.slice(3), amount: body.total_amount, status: 'processing',
          status_detail: 'pending_review_manual', payment_method: { ...pm } }] } };
    }
    const ok = result === 'approved';
    return { id, type: 'online', user_id: '777', external_reference: body.external_reference, total_amount: body.total_amount, currency: 'BRL',
      status: ok ? 'processed' : 'failed', status_detail: ok ? 'accredited' : 'failed', last_updated_date: '2026-12-06T13:04:50.000Z',
      transactions: { payments: [{ id: 'PAY' + id.slice(3), amount: body.total_amount, status: ok ? 'processed' : 'failed',
        status_detail: ok ? 'accredited' : 'insufficient_amount', payment_method: { ...body.transactions.payments[0].payment_method } }] } };
  };
  const fetchImpl = async (url, options) => {
    const u = new URL(url);
    const res = (status, json) => ({ ok: status < 300, status, json: async () => json });
    if (u.pathname === '/v1/orders' && options.method === 'POST') {
      const key = options.headers['X-Idempotency-Key'];
      let o = byKey.get(key);
      if (!o) {
        const body = JSON.parse(options.body);
        created.push({ body, headers: options.headers });
        o = order(body, 'ORDTST' + String(next++).padStart(10, '0'));
        orders.set(o.id, o); byKey.set(key, o);
      }
      if (dropResponse) { dropResponse = false; throw new TypeError('fetch failed'); }
      return o.status === 'failed' ? res(402, { errors: [{ code: 'failed' }], data: o }) : res(201, o);
    }
    if (u.pathname === '/v1/orders') return res(200, { data: [...orders.values()].filter((o) => o.external_reference === u.searchParams.get('external_reference')) });
    const c = /^\/v1\/orders\/(ORD\w+)\/cancel$/.exec(u.pathname);
    if (c && options.method === 'POST') {
      if (orders.get(c[1])?.status !== 'action_required') return res(409, { errors: [{ code: 'cannot_cancel_order' }] });
      finish(c[1], 'canceled', 'canceled_transaction');
      return res(200, orders.get(c[1]));
    }
    const m = /^\/v1\/orders\/(ORD\w+)$/.exec(u.pathname);
    if (m && orders.has(m[1])) return res(200, orders.get(m[1]));
    return res(404, { errors: [{ code: 'not_found' }] });
  };
  // Pix pago: a order passa a processed/accredited (como o Mercado Pago faz quando o Pix cai).
  const payPix = (id) => { const o = orders.get(id); o.status = 'processed'; o.status_detail = 'accredited'; o.last_updated_date = '2026-12-06T13:05:10.000Z';
    Object.assign(o.transactions.payments[0], { status: 'processed', status_detail: 'accredited' }); };
  const finish = (id, status, detail) => { const o = orders.get(id); o.status = status; o.status_detail = status; o.last_updated_date = '2026-12-06T13:05:00.000Z';
    Object.assign(o.transactions.payments[0], { status, status_detail: detail }); };
  return { orders, created, fetchImpl, payPix, finish, set: (r) => { result = r; }, drop: () => { dropResponse = true; } };
}
/** Checkout Pro simulado: order "manual" nasce created com checkout_url (só sem shipment, como a API real) e muda por change(). */
function fakePro() {
  const orders = new Map(), created = [], cancelled = [], devices = [];
  let next = 1, down = false;
  const fetchImpl = async (url, options) => {
    const u = new URL(url), res = (status, json) => ({ ok: status < 300, status, json: async () => json });
    if (down) return res(503, {});
    if (u.pathname === '/v1/orders' && options.method === 'POST') {
      const body = JSON.parse(options.body), id = 'ORDTST' + String(next++).padStart(10, '0');
      created.push(body); devices.push(options.headers['X-meli-session-id'] ?? null);
      orders.set(id, { id, processing_mode: body.processing_mode, user_id: '777', external_reference: body.external_reference, total_amount: body.total_amount, currency: 'BRL',
        status: 'created', last_updated_date: '2026-12-06T13:04:00.000Z', ...(body.shipment ? {} : { checkout_url: 'https://www.mercadopago.com.br/checkout/v1/redirect?order_id=' + id + '&pref_id=1' }) });
      return res(201, orders.get(id));
    }
    if (u.pathname === '/v1/orders') return res(200, { data: [...orders.values()].filter((o) => o.external_reference === u.searchParams.get('external_reference')) });
    const m = /^\/v1\/orders\/(ORD\w+)(\/cancel)?$/.exec(u.pathname);
    if (m?.[2]) { cancelled.push(m[1]); return res(409, { errors: [{ code: 'cannot_cancel_order' }] }); }
    return m && orders.has(m[1]) ? res(200, orders.get(m[1])) : res(404, {});
  };
  const change = (id, status, detail, type = 'credit_card') => Object.assign(orders.get(id), { status, status_detail: detail, last_updated_date: '2026-12-06T13:04:50.000Z',
    transactions: { payments: [{ status_detail: detail, payment_method: { id: 'master', type } }] } });
  return { pro: true, orders, created, cancelled, devices, fetchImpl, change, setDown: (v) => { down = v; } };
}

/** PagBank simulado, no formato das respostas reais do ambiente de teste (28/12/2026). */
function fakePagBank() {
  const checkouts = new Map(), orders = new Map(), created = [], closed = [];
  let next = 1, down = false;
  const novoId = (p) => p + '_00000000-0000-4000-8000-' + String(next++).padStart(12, '0');
  const fetchImpl = async (url, options) => {
    const u = new URL(url), res = (status, json) => ({ ok: status < 300, status, json: async () => json });
    if (down) return res(503, null);
    if (u.pathname === '/checkouts' && options.method === 'POST') {
      const body = JSON.parse(options.body), id = novoId('CHEC');
      created.push(body);
      const { reference_id, expiration_date, items, shipping, discount_amount } = body;
      checkouts.set(id, { id, reference_id, expiration_date, items, shipping, discount_amount, status: 'ACTIVE', links: [{ rel: 'PAY', href: 'https://pagamento.pagbank.com.br/pagamento?code=' + id }] });
      return res(201, checkouts.get(id));
    }
    const c = /^\/checkouts\/(CHEC_[\w-]+)(\/inactivate)?$/.exec(u.pathname);
    if (c?.[2]) { closed.push(c[1]); checkouts.get(c[1]).status = 'INACTIVE'; return res(200, {}); }
    if (c) return checkouts.has(c[1]) ? res(200, checkouts.get(c[1])) : res(404, null);
    const o = /^\/orders\/(ORDE_[\w-]+)$/.exec(u.pathname);
    return o && orders.has(o[1]) ? res(200, orders.get(o[1])) : res(404, null);
  };
  /** O cliente envia o cartão na página: nasce uma order com a cobrança (juros do parcelamento somados ao valor). */
  const pay = (id, status = 'PAID', { interest = 0, value = 44700, message = 'SUCESSO', refunded = 0 } = {}) => {
    const k = checkouts.get(id), ord = novoId('ORDE');
    orders.set(ord, { id: ord, reference_id: k.reference_id, charges: [{ id: novoId('CHAR'), status, created_at: '2026-12-06T10:04:00.000-03:00', ...(['PAID', 'CANCELED'].includes(status) ? { paid_at: '2026-12-06T10:04:50.000-03:00' } : {}),
      amount: { value: value + interest, currency: 'BRL', summary: { refunded }, ...(interest ? { fees: { buyer: { interest: { total: interest, installments: 3 } } } } : {}) }, payment_response: { message } }] });
    (k.orders ??= []).push({ id: ord });
    return ord;
  };
  return { checkouts, orders, created, closed, fetchImpl, pay, setDown: (v) => { down = v; } };
}

async function pagBankOrder(t, opts = {}) {
  const pb = fakePagBank(), avisos = [];
  const s = await setup({ pagbank: pb, notify: (e) => avisos.push(e), ...opts });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '3' } });
  const form = await s.request('/finalizar');
  if (opts.down) pb.setDown(true);
  const location = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor(form.html), pagamento: opts.metodo ?? 'cartao' } })).res.headers.get('location');
  const path = location.split('?')[0], id = path.split('/').pop();
  const pay = async () => (await s.db.query('SELECT p.provider, p.provider_charge_id AS charge, p.status, o.status AS pedido FROM sports.payments p JOIN sports.orders o ON o.id = p.order_id WHERE o.id = $1', [id])).rows;
  const aviso = (assinatura, corpo = JSON.stringify({ id: 'ORDE_x', reference_id: id, charges: [{ status: 'PAID' }] })) => fetch(s.base + '/webhooks/pagbank', { method: 'POST', body: corpo,
    headers: { 'content-type': 'application/json', ...(assinatura === null ? {} : { 'x-authenticity-token': assinatura ?? createHash('sha256').update('T'.repeat(40) + '-' + corpo).digest('hex') }) } });
  return { s, pb, avisos, form, location, path, id, pay, aviso };
}

test('PagBank: hosted page with the exact total; the buyer interest does not block the confirmation; page is closed after paid', async (t) => {
  const { s, pb, avisos, form, location, path, id, pay } = await pagBankOrder(t);
  assert.match(form.html, /Você paga na página segura do PagBank/);
  assert.doesNotMatch(form.html, /security\.js|data-mp-device/, 'nada do Mercado Pago no cartão');
  assert.equal(location, path + '?abrir=1');
  const [b] = pb.created;
  assert.equal(b.items.reduce((n, i) => n + i.unit_amount * i.quantity, 0) + (b.shipping?.amount ?? 0) - (b.discount_amount ?? 0), 44700);
  assert.deepEqual([b.reference_id, b.payment_methods, b.redirect_url], [id, [{ type: 'CREDIT_CARD' }], origin + path + '?retorno=pagbank']);
  assert.deepEqual(b.payment_notification_urls, [origin + '/webhooks/pagbank']);
  const [antes] = await pay();
  assert.deepEqual([antes.provider, antes.status], ['pagbank', 'pending']);
  assert.match((await s.request(location)).html, /data-abrir href="https:\/\/pagamento\.pagbank\.com\.br\/pagamento\?code=CHEC_/);
  pb.pay(antes.charge, 'PAID', { interest: 3156 });
  assert.match((await s.request(path + '?retorno=pagbank')).html, /confirmado/i);
  assert.deepEqual((await pay()).map((p) => [p.status, p.pedido]), [['paid', 'confirmed']]);
  assert.deepEqual(pb.closed, [antes.charge]);
  assert.equal(avisos.filter((a) => a.tipo === 'revisao').length, 0);
});

test('PagBank: webhook confirms by re-reading the API; a wrong signature or an invented notice changes nothing', async (t) => {
  const { pb, pay, aviso, avisos } = await pagBankOrder(t);
  const [{ charge }] = await pay();
  assert.equal((await aviso()).status, 200);
  assert.equal((await pay())[0].status, 'pending', 'o aviso diz PAID, mas a API não');
  pb.pay(charge);
  assert.equal((await aviso('0'.repeat(64))).status, 401);
  assert.equal((await pay())[0].status, 'pending');
  assert.equal((await aviso()).status, 200);
  assert.deepEqual((await pay()).map((p) => [p.status, p.pedido]), [['paid', 'confirmed']]);
  pb.pay(charge);
  await aviso(); await aviso(null);
  assert.equal(avisos.filter((a) => a.tipo === 'revisao').length, 1, 'segundo pagamento no mesmo pedido avisa uma vez');
  pb.setDown(true);
  assert.equal((await aviso()).status, 500, 'API fora do ar: o PagBank reenvia');
});

test('PagBank: a refused card keeps the same page open for another try; analysis never invites a second payment', async (t) => {
  const { s, pb, path, pay } = await pagBankOrder(t);
  assert.equal((await s.request('/finalizar')).res.headers.get('location'), path, 'voltar da página de pagamento leva ao pedido, não ao carrinho vazio');
  const [{ charge }] = await pay();
  pb.pay(charge, 'DECLINED', { message: 'SALDO INSUFICIENTE' });
  const recusado = (await s.request(path)).html;
  assert.match(recusado, /não tem limite suficiente/);
  assert.match(recusado, /href="https:\/\/pagamento\.pagbank\.com\.br/);
  pb.pay(charge, 'IN_ANALYSIS');
  const analise = (await s.request(path)).html;
  assert.match(analise, /em análise<\/b> no PagBank/);
  assert.doesNotMatch(analise, /pagamento\.pagbank\.com\.br/);
  assert.deepEqual((await pay()).map((p) => [p.charge, p.status]), [[charge, 'pending']]);
});

test('PagBank: a different amount is never confirmed and the panel is alerted', async (t) => {
  const { s, pb, path, pay, avisos } = await pagBankOrder(t);
  pb.pay((await pay())[0].charge, 'PAID', { value: 10000 });
  await s.request(path);
  assert.deepEqual((await pay()).map((p) => [p.status, p.pedido]), [['pending', 'awaiting_payment']]);
  assert.equal(avisos.filter((a) => a.tipo === 'revisao').length, 1);
});

test('PagBank: down at checkout keeps the order; the customer opens the page later', async (t) => {
  const { s, pb, path, pay } = await pagBankOrder(t, { down: true });
  assert.match((await s.request(path)).html, /PagBank/);
  pb.setDown(false);
  assert.equal((await s.request(path + '/cartao/abrir', { method: 'POST', headers: { origin } })).res.headers.get('location'), path + '?abrir=1');
  assert.match((await pay())[0].charge, /^CHEC_/);
});

test('PagBank no cartão: o Pix continua no Mercado Pago', async (t) => {
  const mp = fakeMercadoPago();
  const { s, pb, path, pay, form } = await pagBankOrder(t, { mp, metodo: 'pix', withParadise: false });
  assert.match(form.html, /Pix processado com segurança pelo Mercado Pago e cartão pelo PagBank/);
  const [p] = await pay();
  assert.deepEqual([p.provider, p.status, pb.created.length], ['mercadopago', 'pending', 0]);
  mp.payPix(p.charge);
  await s.request(path);
  assert.deepEqual((await pay()).map((x) => [x.status, x.pedido]), [['paid', 'confirmed']]);
});

/** InfinitePay simulada, no formato da documentação (28/12/2026): cria link e só confirma a venda com os códigos certos. */
function fakeInfinitePay() {
  const links = [], vendas = new Map(), keys = [];
  let down = false;
  const fetchImpl = async (url, options) => {
    const res = (status, json) => ({ ok: status < 300, status, json: async () => json });
    if (down) return res(503, null);
    const body = JSON.parse(options.body), path = new URL(url).pathname;
    keys.push(options.headers['X-Api-Key']);
    if (path === '/links') { links.push(body); return res(200, { url: 'https://checkout.infinitepay.io/loja?lenc=' + links.length }); }
    if (path === '/payment_check') {
      const v = vendas.get(body.transaction_nsu);
      return res(200, v && v.order_nsu === body.order_nsu && v.slug === body.slug && body.handle === 'loja'
        ? { success: true, paid: true, amount: v.amount, paid_amount: v.paid_amount, installments: 3, capture_method: 'credit_card' } : { success: false, paid: false });
    }
    return res(404, {});
  };
  const pay = (order_nsu, { nsu = 'nsu-1', slug = 'abc1', amount = 44700, paid_amount = 49000 } = {}) => { vendas.set(nsu, { order_nsu, slug, amount, paid_amount }); return { order_nsu, slug, nsu }; };
  return { links, keys, fetchImpl, pay, setDown: (v) => { down = v; } };
}

async function infiniteOrder(t, opts = {}) {
  const ip = fakeInfinitePay(), avisos = [];
  const s = await setup({ infinite: ip, notify: (e) => avisos.push(e), ...opts });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '3' } });
  const form = await s.request('/finalizar');
  const location = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor(form.html), pagamento: opts.metodo ?? 'cartao' } })).res.headers.get('location');
  const path = location.split('?')[0], id = path.split('/').pop();
  const pay = async () => (await s.db.query('SELECT p.provider, p.provider_charge_id AS charge, p.status, p.checkout_ref AS ref, o.status AS pedido, sports.payment_method(p) AS metodo FROM sports.payments p JOIN sports.orders o ON o.id = p.order_id WHERE o.id = $1', [id])).rows;
  const aviso = (v) => s.request('/webhooks/infinitepay', { method: 'POST', json: { invoice_slug: v.slug, transaction_nsu: v.nsu, order_nsu: v.order_nsu, amount: 44700, paid_amount: 44700, capture_method: 'credit_card' }, cookies: false }).then((r) => r.res.status);
  const volta = (v) => path + '?' + new URLSearchParams({ receipt_url: 'https://x.example', order_nsu: v.order_nsu, slug: v.slug, capture_method: 'credit_card', transaction_nsu: v.nsu });
  return { s, ip, avisos, form, location, path, id, pay, aviso, volta };
}

test('InfinitePay: single-use link with the exact total, card only; the return is checked in the API and confirms once', async (t) => {
  const { s, ip, form, location, path, id, pay, aviso, volta } = await infiniteOrder(t);
  assert.match(form.html, /Você paga na página segura da InfinitePay\. À vista ou em até 12x/);
  assert.doesNotMatch(form.html, /security\.js/);
  const [l] = ip.links;
  assert.equal(l.items.reduce((n, i) => n + i.price * i.quantity, 0), 44700);
  assert.deepEqual([l.order_nsu, l.redirect_url, l.options.single_payment, l.options.payment_methods_enabled, l.webhook], [id, origin + path, true, ['credit_card'], { url: origin + '/webhooks/infinitepay', events: ['paid'] }]);
  assert.ok(Date.parse(l.options.valid_until) > Date.parse('2026-12-06T13:05:00Z') && ip.keys.every((k) => k === 'inchk_teste123'));
  assert.match((await s.request(location)).html, /data-abrir href="https:\/\/checkout\.infinitepay\.io\/loja\?lenc=1"/);
  await s.request(path);
  assert.equal(ip.links.length, 1, 'reabrir o pedido usa o mesmo link');
  const falsa = (await s.request(volta({ order_nsu: id, slug: 'abc1', nsu: 'inventado' }))).html;
  assert.match(falsa, /Conferindo o pagamento/);
  assert.doesNotMatch(falsa, /checkout\.infinitepay\.io/, 'nunca oferece pagar de novo a quem voltou');
  assert.equal((await pay())[0].status, 'pending', 'os códigos do endereço não são prova');
  const v = ip.pay(id);
  assert.equal((await s.request(volta(v))).res.headers.get('location'), path);
  assert.match((await s.request(path)).html, /Pagamento confirmado/);
  const [p] = await pay();
  assert.deepEqual([p.status, p.pedido, p.metodo, p.ref], ['paid', 'confirmed', 'cartao', 'abc1/nsu-1']);
  assert.equal(await aviso(v), 200, 'aviso repetido não muda nada');
});

test('InfinitePay: webhook alone never confirms; the API does; wrong amount and double payment alert the panel', async (t) => {
  const a = await infiniteOrder(t);
  assert.equal(await a.aviso({ order_nsu: a.id, slug: 'abc1', nsu: 'nsu-1' }), 400, 'não confirmado: pede reenvio');
  assert.equal((await a.pay())[0].status, 'pending');
  a.ip.setDown(true);
  assert.equal(await a.aviso(a.ip.pay(a.id)), 500);
  a.ip.setDown(false);
  assert.equal(await a.aviso(a.ip.pay(a.id)), 200);
  assert.deepEqual((await a.pay()).map((p) => [p.status, p.pedido]), [['paid', 'confirmed']]);
  const dois = a.ip.pay(a.id, { nsu: 'nsu-2', slug: 'abc2' });
  await a.aviso(dois); await a.aviso(dois);
  assert.equal(a.avisos.filter((x) => x.tipo === 'revisao').length, 1);
  assert.equal((await a.s.request('/webhooks/infinitepay', { method: 'POST', json: { x: 1 } })).res.status, 200);

  const b = await infiniteOrder(t);
  await b.aviso(b.ip.pay(b.id, { amount: 10000, paid_amount: 10000 }));
  assert.deepEqual((await b.pay()).map((p) => [p.status, p.pedido]), [['pending', 'awaiting_payment']]);
  assert.equal(b.avisos.filter((x) => x.tipo === 'revisao').length, 1);
});

test('InfinitePay: an unpaid link expires locally; Pix stays on Mercado Pago', async (t) => {
  const a = await infiniteOrder(t);
  a.s.setClock(new Date('2026-12-06T14:00:00.000Z'));
  assert.equal((await a.s.loja().recheckPayment(a.id)).situacao, 'expirado');
  const late = a.ip.pay(a.id);
  assert.equal(await a.aviso(late), 200);
  assert.equal(a.avisos.filter((x) => x.tipo === 'revisao').length, 1, 'pago depois de vencido: o painel é avisado');
  assert.equal((await a.s.loja().recheckPayment(a.id, { aceitarRevisao: true })).situacao, 'confirmado');

  const mp = fakeMercadoPago(), b = await infiniteOrder(t, { mp, metodo: 'pix', withParadise: false });
  assert.match(b.form.html, /Pix processado com segurança pelo Mercado Pago e cartão pela InfinitePay/);
  assert.deepEqual([(await b.pay())[0].provider, b.ip.links.length], ['mercadopago', 0]);
});

const asaasToken = 'whsec-' + 'w'.repeat(40);

/** Asaas simulado, no formato da documentação oficial (31/12/2026): cada parcela é uma cobrança e não há consulta do checkout. */
function fakeAsaas() {
  const checkouts = new Map(), payments = new Map(), installments = new Map(), created = [], cancelled = [];
  let next = 1, down = false, recusarDados = false;
  const uuid = () => '00000000-0000-4000-9000-' + String(next++).padStart(12, '0');
  const fetchImpl = async (url, options) => {
    const u = new URL(url), res = (status, json) => ({ ok: status < 300, status, json: async () => json });
    if (down) throw new TypeError('fetch failed');
    assert.equal(u.origin + '/v3', 'https://api-sandbox.asaas.com/v3');
    assert.match(options.headers.access_token, /^\$aact_hmlg_/);
    const path = u.pathname.replace('/v3', '');
    if (path === '/checkouts' && options.method === 'POST') {
      const body = JSON.parse(options.body), id = uuid();
      created.push(body);
      if (recusarDados && body.customerData) return res(400, { errors: [{ code: 'invalid_object', description: 'CPF 529.982.247-25 inválido' }] });
      checkouts.set(id, { status: 'ACTIVE', ...body });
      return res(200, { id, link: 'https://sandbox.asaas.com/checkoutSession/show/' + id, status: 'ACTIVE', externalReference: body.externalReference, items: body.items });
    }
    const c = /^\/checkouts\/([\w-]+)\/cancel$/.exec(path);
    if (c) { cancelled.push(c[1]); if (checkouts.get(c[1]).status !== 'ACTIVE') return res(400, { errors: [{ code: 'invalid_action' }] }); checkouts.get(c[1]).status = 'CANCELED'; return res(200, { id: c[1], status: 'CANCELED' }); }
    if (path === '/payments') return res(200, { data: [...payments.values()].filter((p) => p.checkoutSession === u.searchParams.get('checkoutSession')), hasMore: false });
    const p = /^\/payments\/([\w-]+)$/.exec(path), i = /^\/installments\/([\w-]+)$/.exec(path);
    if (p) return payments.has(p[1]) ? res(200, payments.get(p[1])) : res(404, {});
    return i && installments.has(i[1]) ? res(200, installments.get(i[1])) : res(404, {});
  };
  /** O cliente paga na página: nasce uma cobrança, ou uma por parcela (a última absorve o arredondamento). */
  const pay = (checkout, { parcelas = 1, status = 'CONFIRMED', total = 44700, billingType = 'CREDIT_CARD', reference = checkouts.get(checkout).externalReference } = {}) => {
    const inst = parcelas > 1 ? uuid() : null, base = Math.floor(total / parcelas), ids = [];
    if (inst) installments.set(inst, { id: inst, value: total / 100, installmentCount: parcelas, billingType, checkoutSession: checkout });
    for (let n = 1; n <= parcelas; n++) {
      const id = 'pay_' + String(next++).padStart(12, '0');
      payments.set(id, { object: 'payment', id, checkoutSession: checkout, installment: inst, installmentNumber: inst ? n : null, value: (n === parcelas ? total - base * (parcelas - 1) : base) / 100,
        billingType, status, externalReference: reference, dateCreated: '2026-12-06', clientPaymentDate: '2026-12-06', deleted: false });
      ids.push(id);
    }
    return ids;
  };
  const change = (ids, patch) => ids.forEach((id) => Object.assign(payments.get(id), patch));
  return { checkouts, payments, installments, created, cancelled, fetchImpl, pay, change, setDown: (v) => { down = v; }, setRecusarDados: (v) => { recusarDados = v; } };
}

async function asaasOrder(t, opts = {}) {
  const as = fakeAsaas(), avisos = [], pagos = [], compras = [];
  if (opts.recusarDados) as.setRecusarDados(true);
  const s = await setup({ asaas: as, notify: (e) => avisos.push(e), onPaid: (id) => pagos.push(id),
    conversions: () => ({ purchase: async (id) => { compras.push(id); }, pageEvent: async () => ({}), rememberOrder: async () => {}, send: async () => {} }), ...opts });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '3' } });
  const form = await s.request('/finalizar');
  if (opts.down) as.setDown(true);
  const location = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor(form.html), pagamento: opts.metodo ?? 'cartao' } })).res.headers.get('location');
  const path = location.split('?')[0], id = path.split('/').pop();
  const pay = async () => (await s.db.query('SELECT p.provider, p.provider_charge_id AS charge, p.status, p.amount_cents AS valor, o.status AS pedido FROM sports.payments p JOIN sports.orders o ON o.id = p.order_id WHERE o.id = $1', [id])).rows;
  const eventos = async () => (await s.db.query("SELECT event_type FROM sports.payment_events WHERE provider = 'asaas' ORDER BY received_at")).rows.map((e) => e.event_type);
  let n = 0;
  const aviso = async (event, corpo, token = asaasToken) => fetch(s.base + '/webhooks/asaas', { method: 'POST',
    body: typeof corpo === 'string' ? corpo : JSON.stringify({ id: 'evt_' + ++n, event, account: { id: 'conta' }, ...corpo }),
    headers: { 'content-type': 'application/json', ...(token ? { 'asaas-access-token': token } : {}) } });
  const cobranca = (payId) => ({ payment: as.payments.get(payId) });
  const situacao = async () => { const [p] = await pay(); return [p.status, p.pedido]; };
  return { s, as, avisos, pagos, compras, form, location, path, id, pay, eventos, aviso, cobranca, situacao };
}

test('Asaas: página hospedada só com cartão, até 6x e o total exato; à vista confirma uma vez, com um evento de compra', async (t) => {
  const { s, as, avisos, pagos, compras, form, location, path, id, pay, aviso, cobranca, situacao } = await asaasOrder(t);
  assert.match(form.html, /Você paga na página segura do Asaas/);
  assert.doesNotMatch(form.html, /security\.js|data-mp-device/);
  assert.equal(location, path + '?abrir=1');
  const [b] = as.created;
  assert.deepEqual([b.billingTypes, b.chargeTypes, b.installment, b.externalReference], [['CREDIT_CARD'], ['DETACHED', 'INSTALLMENT'], { maxInstallmentCount: 6 }, id]);
  assert.equal(b.items.reduce((x, i) => x + Math.round(i.value * 100) * i.quantity, 0), 44700);
  assert.ok(b.items.every((i) => i.name.length <= 30));
  assert.ok(b.customerData.name && b.customerData.email && b.customerData.cpfCnpj && b.customerData.phone);
  assert.deepEqual(Object.values(b.callback), ['asaas', 'asaas-cancelado', 'asaas-expirado'].map((r) => `${origin}${path}?retorno=${r}`));
  const [antes] = await pay();
  assert.deepEqual([antes.provider, antes.status], ['asaas', 'pending']);
  const pagina = (await s.request(location)).html;
  assert.match(pagina, new RegExp('data-abrir href="https://sandbox\\.asaas\\.com/checkoutSession/show\\?id=' + antes.charge));
  assert.match(pagina, /em até <b>6x<\/b>/);
  assert.doesNotMatch(pagina, /sem juros/, 'nunca promete sem juros antes da homologação');
  const [p] = as.pay(antes.charge);
  assert.equal((await aviso('PAYMENT_CONFIRMED', cobranca(p))).status, 200);
  assert.deepEqual(await situacao(), ['paid', 'confirmed']);
  // Aviso repetido, recebimento 32 dias depois e volta do cliente: nada conta de novo.
  await aviso('PAYMENT_CONFIRMED', cobranca(p));
  as.change([p], { status: 'RECEIVED' });
  await aviso('PAYMENT_RECEIVED', cobranca(p));
  await aviso('CHECKOUT_PAID', { checkout: { id: antes.charge, status: 'PAID' } });
  assert.match((await s.request(path + '?retorno=asaas')).html, /confirmado/i);
  assert.deepEqual([pagos, compras, avisos.filter((a) => a.tipo === 'revisao')], [[id], [id], []]);
});

test('Asaas: 6x é UMA venda com o total do pedido; só confirma com todas as parcelas aprovadas', async (t) => {
  const { as, pagos, compras, id, pay, aviso, cobranca, situacao } = await asaasOrder(t);
  const [{ charge }] = await pay();
  const ids = as.pay(charge, { parcelas: 6, total: 44700, status: 'PENDING' });
  as.change(ids.slice(0, 5), { status: 'CONFIRMED' });
  await aviso('PAYMENT_CONFIRMED', cobranca(ids[0]));
  assert.deepEqual(await situacao(), ['pending', 'awaiting_payment']);
  as.change(ids, { status: 'CONFIRMED' });
  for (const x of ids) assert.equal((await aviso('PAYMENT_CONFIRMED', cobranca(x))).status, 200);
  const linhas = await pay();
  assert.deepEqual(linhas.map((p) => [p.status, p.valor, p.pedido]), [['paid', 44700, 'confirmed']]);
  assert.deepEqual([pagos, compras], [[id], [id]]);
});

test('Asaas: parcelado com juros, valor menor, método ou pedido diferente nunca confirma e avisa o painel', async (t) => {
  for (const [nome, opcoes] of [['juros', { parcelas: 6, total: 47000 }], ['menor', { total: 100 }], ['pix', { billingType: 'PIX' }], ['outro pedido', { reference: '11111111-1111-4111-8111-111111111111' }]]) {
    const { as, avisos, compras, pay, aviso, cobranca, situacao } = await asaasOrder(t);
    const ids = as.pay((await pay())[0].charge, opcoes);
    await aviso('PAYMENT_CONFIRMED', cobranca(ids[0]));
    await aviso('PAYMENT_CONFIRMED', cobranca(ids[0]));
    assert.deepEqual([await situacao(), avisos.filter((a) => a.tipo === 'revisao').length, compras.length], [['pending', 'awaiting_payment'], 1, 0], nome);
  }
});

test('Asaas: aviso sem token, com token errado, inventado, inválido ou de outra cobrança não muda nada; fora do ar pede reenvio', async (t) => {
  const { as, pay, aviso, cobranca, situacao, avisos } = await asaasOrder(t);
  const [{ charge }] = await pay();
  const falso = { payment: { id: 'pay_falso000001', checkoutSession: charge, status: 'CONFIRMED', value: 447 } };
  assert.equal((await aviso('PAYMENT_CONFIRMED', falso)).status, 200);
  assert.deepEqual(await situacao(), ['pending', 'awaiting_payment'], 'o aviso diz pago, mas a API não');
  const [p] = as.pay(charge);
  assert.equal((await aviso('PAYMENT_CONFIRMED', cobranca(p), null)).status, 401);
  assert.equal((await aviso('PAYMENT_CONFIRMED', cobranca(p), 'x'.repeat(46))).status, 401);
  assert.equal((await aviso('', '{quebrado')).status, 200);
  assert.equal((await aviso('EVENTO_NOVO', cobranca(p))).status, 200);
  assert.equal((await aviso('PAYMENT_CONFIRMED', { payment: { id: 'pay_deoutrosistema' } })).status, 200);
  assert.deepEqual(await situacao(), ['pending', 'awaiting_payment']);
  as.setDown(true);
  assert.equal((await aviso('PAYMENT_CONFIRMED', cobranca(p))).status, 500);
  as.setDown(false);
  // Aviso sem checkoutSession: o vínculo é lido na API.
  assert.equal((await aviso('PAYMENT_CONFIRMED', { payment: { id: p } })).status, 200);
  assert.deepEqual(await situacao(), ['paid', 'confirmed']);
  assert.equal(avisos.filter((a) => a.tipo === 'revisao').length, 0);
});

test('Asaas: recusa mostra o motivo e mantém a página; vencida sem pagamento, fica recusada', async (t) => {
  const { s, path, pay, aviso, situacao, eventos } = await asaasOrder(t);
  const [{ charge }] = await pay();
  await aviso('PAYMENT_CREDIT_CARD_CAPTURE_REFUSED', { payment: { id: 'pay_recusada00001', checkoutSession: charge } });
  const html = (await s.request(path)).html;
  assert.match(html, /não foi aprovado/);
  assert.match(html, /checkoutSession\/show/);
  s.setClock(new Date('2026-12-06T13:45:00.000Z'));
  await s.request(path);
  assert.equal((await situacao())[0], 'refused');
  assert.ok((await eventos()).includes('refused'));
});

test('Asaas: voltar sem pagar nunca confirma; cancelar libera um novo link e fecha o anterior; expirar encerra', async (t) => {
  const { s, as, path, pay, aviso, situacao, compras, avisos } = await asaasOrder(t);
  const [{ charge }] = await pay();
  const volta = (await s.request(path + '?retorno=asaas')).html;
  assert.match(volta, /não pague de novo/);
  assert.doesNotMatch(volta, /checkoutSession/);
  assert.deepEqual(await situacao(), ['pending', 'awaiting_payment']);
  const cancelou = (await s.request(path + '?retorno=asaas-cancelado')).html;
  assert.match(cancelou, /\/cartao\/abrir/);
  assert.doesNotMatch(cancelou, /não foi aprovado/);
  assert.ok(as.cancelled.includes(charge));
  await aviso('CHECKOUT_CANCELED', { checkout: { id: charge, status: 'CANCELED' } });
  assert.equal((await s.request(path + '/cartao/abrir', { method: 'POST', headers: { origin } })).res.headers.get('location'), path + '?abrir=1');
  const [{ charge: novo }] = await pay();
  assert.notEqual(novo, charge);
  // Se mesmo assim o link antigo aparecer pago, o painel é avisado e nada some.
  const [velho] = as.pay(charge);
  await aviso('PAYMENT_CONFIRMED', { payment: as.payments.get(velho) });
  assert.equal(avisos.filter((a) => a.tipo === 'revisao').length, 1);
  await aviso('CHECKOUT_EXPIRED', { checkout: { id: novo, status: 'EXPIRED' } });
  assert.equal((await situacao())[0], 'expired');
  assert.equal(compras.length, 0);
});

test('Asaas: análise de risco não convida a pagar de novo; reprovada permite outro cartão', async (t) => {
  const { s, as, path, pay, aviso, cobranca } = await asaasOrder(t);
  const [{ charge }] = await pay();
  const [p] = as.pay(charge, { status: 'AWAITING_RISK_ANALYSIS' });
  await aviso('PAYMENT_AWAITING_RISK_ANALYSIS', cobranca(p));
  const analise = (await s.request(path)).html;
  assert.match(analise, /em análise<\/b> no Asaas/);
  assert.doesNotMatch(analise, /checkoutSession/);
  as.change([p], { status: 'REFUNDED' });
  await aviso('PAYMENT_REPROVED_BY_RISK_ANALYSIS', cobranca(p));
  const html = (await s.request(path)).html;
  assert.match(html, /análise de segurança do Asaas/);
  assert.match(html, /\/cartao\/abrir/);
});

test('Asaas: estorno parcial, total, contestação e pagamento em dobro chegam ao painel uma vez cada', async (t) => {
  const { as, avisos, pay, aviso, cobranca, situacao, eventos, compras } = await asaasOrder(t);
  const [{ charge }] = await pay();
  const ids = as.pay(charge, { parcelas: 3 });
  await aviso('PAYMENT_CONFIRMED', cobranca(ids[0]));
  const motivos = () => avisos.filter((a) => a.tipo === 'revisao').map((a) => a.motivo);
  as.change(ids, { status: 'CHARGEBACK_REQUESTED' });
  for (const x of ids) await aviso('PAYMENT_CHARGEBACK_REQUESTED', cobranca(x));
  assert.deepEqual([motivos(), await situacao()], [['contestacao'], ['paid', 'confirmed']]);
  assert.ok((await eventos()).includes('review:chargeback-requested'));
  as.change(ids, { status: 'CONFIRMED' });
  as.change([ids[0]], { status: 'REFUNDED' });
  await aviso('PAYMENT_REFUNDED', cobranca(ids[0]));
  await aviso('PAYMENT_REFUNDED', cobranca(ids[0]));
  assert.deepEqual([motivos(), (await situacao())[0]], [['contestacao', 'estorno_parcial'], 'paid']);
  as.change(ids, { status: 'REFUNDED' });
  for (const x of ids) await aviso('PAYMENT_REFUNDED', cobranca(x));
  assert.deepEqual([motivos(), (await situacao())[0], compras.length], [['contestacao', 'estorno_parcial', 'estorno'], 'refunded', 1]);
  as.pay(charge); as.pay(charge);
  await aviso('CHECKOUT_PAID', { checkout: { id: charge } });
  await aviso('CHECKOUT_PAID', { checkout: { id: charge } });
  assert.equal(motivos().filter((m) => m === 'duplicado').length, 1);
});

test('Asaas: dado do cliente recusado (400) não impede a compra; fora do ar mantém o pedido e abre depois, sem repetir a criação', async (t) => {
  const a = await asaasOrder(t, { recusarDados: true });
  assert.equal(a.as.created.at(-1).customerData, undefined);
  assert.equal(a.location, a.path + '?abrir=1');
  assert.doesNotMatch(JSON.stringify(a.s.logs), /529/);
  const b = await asaasOrder(t, { down: true });
  assert.match((await b.s.request(b.path)).html, /Pagar com cartão no Asaas/);
  b.as.setDown(false);
  assert.equal((await b.s.request(b.path + '/cartao/abrir', { method: 'POST', headers: { origin } })).res.headers.get('location'), b.path + '?abrir=1');
  assert.equal(b.as.created.length, 1);
  b.as.setDown(true);
  assert.match((await b.s.request(b.path)).html, /não pague de novo/);
});

test('Asaas no cartão: o Pix continua no Mercado Pago', async (t) => {
  const mp = fakeMercadoPago();
  const { s, as, path, pay, form } = await asaasOrder(t, { mp, metodo: 'pix', withParadise: false });
  assert.match(form.html, /Pix processado com segurança pelo Mercado Pago e cartão pelo Asaas/);
  const [p] = await pay();
  assert.deepEqual([p.provider, p.status, as.created.length], ['mercadopago', 'pending', 0]);
  mp.payPix(p.charge);
  await s.request(path);
  assert.deepEqual((await pay()).map((x) => [x.status, x.pedido]), [['paid', 'confirmed']]);
});

async function proOrder(t, opts = {}) {
  const mp = fakePro(), avisos = [];
  const s = await setup({ mp, notify: (e) => avisos.push(e), ...opts });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '3' } });
  const form = await s.request('/finalizar');
  if (opts.down) mp.setDown(true);
  const location = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor(form.html), pagamento: 'cartao', ...opts.extra } })).res.headers.get('location');
  const path = location.split('?')[0], id = path.split('/').pop();
  const pay = async () => (await s.db.query('SELECT p.provider_charge_id AS charge, p.status, p.expires_at, o.status AS pedido FROM sports.payments p JOIN sports.orders o ON o.id = p.order_id WHERE o.id = $1', [id])).rows;
  const webhook = (charge) => s.request('/webhooks/mercadopago?type=order&data.id=' + charge, { method: 'POST', json: {} });
  const abrir = (headers = { origin }, form) => s.request(path + '/cartao/abrir', { method: 'POST', headers, form });
  return { s, mp, avisos, form, location, path, id, pay, webhook, abrir };
}

test('Checkout Pro: goes to Mercado Pago with the exact total, card only, and confirms once on return', async (t) => {
  const { s, mp, form, location, path, id, pay, webhook } = await proOrder(t);
  assert.match(form.html, /Você paga na página segura do Mercado Pago/);
  assert.equal(location, path + '?abrir=1');
  const [b] = mp.created;
  assert.deepEqual([mp.created.length, b.processing_mode, b.total_amount, b.external_reference, 'shipment' in b], [1, 'manual', '447.00', id, false]);
  assert.equal(b.items.reduce((n, i) => n + Math.round(i.unit_price * 100) * i.quantity, 0), 44700);
  for (const tipo of ['bank_transfer', 'ticket', 'account_money']) assert.ok(b.config.payment_method.not_allowed_types.includes(tipo));
  assert.deepEqual([b.config.online.success_url, b.config.online.auto_return], [origin + path, 'all']);
  assert.ok(b.payer.email && b.payer.address.zip_code);
  const [antes] = await pay();
  assert.deepEqual([antes.charge, antes.status], ['ORDTST0000000001', 'pending']);

  const auto = await s.request(location);
  assert.match(auto.html, /data-mp-pro data-abrir href="https:\/\/www\.mercadopago\.com\.br\/checkout\/v1\/redirect\?order_id=ORDTST0000000001&amp;pref_id=1"/);
  assert.doesNotMatch(auto.html, /sdk\.mercadopago\.com|mp-card|em análise/);
  assert.doesNotMatch((await s.request(path)).html, /data-abrir/, 'voltar não reabre sozinho');

  // Outro navegador: nada do pedido aparece.
  const fora = await s.request(path + '?external_reference=' + id + '&status=approved', { cookies: false });
  assert.match(fora.html, /Você voltou do Mercado Pago/);
  assert.doesNotMatch(fora.html, /447|Chuteira Teste|Pedido nº/);
  assert.equal((await s.request(path, { cookies: false })).res.status, 404);

  // status=approved na URL não confirma nada; só a order relida na API.
  assert.match((await s.request(path + '?status=approved')).html, /data-mp-pro/);
  assert.equal((await pay())[0].pedido, 'awaiting_payment');
  mp.change('ORDTST0000000001', 'processed', 'accredited');
  assert.equal((await s.request(path)).res.status, 200);
  await webhook('ORDTST0000000001'); await webhook('ORDTST0000000001');
  const fim = await pay();
  assert.deepEqual([fim.length, fim[0].status, fim[0].pedido], [1, 'paid', 'confirmed']);
});

test('Checkout Pro: sends the Device ID and delivery data to the antifraud, never logs it, and works without it', async (t) => {
  const device = 'armor.' + 'a1'.repeat(40);
  const { s, mp, form, path, webhook, abrir } = await proOrder(t, { extra: { mp_device: device }, cpfKey: chaveCpf({ CPF_ENCRYPTION_KEY: 'k'.repeat(48) }) });
  assert.match(form.html, /name="mp_device" data-mp-device-campo/);
  const nonce = /<script nonce="([^"]+)" async src="https:\/\/www\.mercadopago\.com\/v2\/security\.js"/.exec(form.html)?.[1];
  const csp = form.res.headers.get('content-security-policy');
  assert.ok(nonce && csp.includes(`'nonce-${nonce}'`));
  assert.doesNotMatch(csp, /style-src[^;]*unsafe-inline/);
  assert.deepEqual(mp.devices, [device]);
  const info = mp.created[0].additional_info;
  assert.deepEqual([info['shipment.express'], info['shipment.local_pickup']], [false, false]);
  assert.ok(!JSON.stringify(s.logs).includes(device));
  // Depois da recusa, o botão manda o Device ID de novo; formato estranho é descartado e o pagamento segue.
  mp.change('ORDTST0000000001', 'failed', 'high_risk');
  await webhook('ORDTST0000000001');
  assert.match((await s.request(path)).html, /cartao\/abrir"><input type="hidden" name="mp_device"/);
  assert.equal((await abrir({ origin }, { mp_device: 'x\r\nInjetado: 1' })).res.headers.get('location'), path + '?abrir=1');
  assert.deepEqual(mp.devices, [device, null]);
  assert.ok(info['payer.registration_date']);
  assert.ok(mp.created[0].payer.identification?.number);
  assert.deepEqual(mp.created[1].payer.identification, mp.created[0].payer.identification, 'a nova tentativa leva o mesmo CPF');
});

test('Checkout Pro: analysis keeps the order waiting and never invites a second payment', async (t) => {
  const { s, mp, path, pay, webhook, abrir } = await proOrder(t);
  mp.change('ORDTST0000000001', 'processing', 'pending_review_manual');
  await webhook('ORDTST0000000001');
  s.setClock?.(new Date('2026-12-06T18:00:00.000Z'));
  const page = await s.request(path);
  assert.match(page.html, /em análise/);
  assert.doesNotMatch(page.html, /data-mp-pro|cartao\/abrir/);
  await abrir();
  assert.equal(mp.created.length, 1);
  mp.change('ORDTST0000000001', 'processed', 'accredited');
  await webhook('ORDTST0000000001');
  assert.equal((await pay())[0].pedido, 'confirmed');
});

test('Checkout Pro: a refusal explains why and opens a new link; an old link paid later alerts the panel', async (t) => {
  const { s, mp, avisos, path, pay, webhook, abrir } = await proOrder(t);
  mp.change('ORDTST0000000001', 'failed', 'insufficient_amount');
  await webhook('ORDTST0000000001');
  const page = await s.request(path);
  assert.match(page.html, /limite suficiente[^<]*Nada foi cobrado/);
  assert.match(page.html, /cartao\/abrir/);
  assert.equal((await abrir({ origin: 'https://evil.example' })).res.status, 403);
  assert.equal((await abrir()).res.headers.get('location'), path + '?abrir=1');
  assert.deepEqual(mp.cancelled, ['ORDTST0000000001'], 'o link antigo é encerrado antes');
  await abrir();
  assert.equal(mp.created.length, 2, 'com um link aberto, não cria outro');
  assert.equal((await pay())[0].charge, 'ORDTST0000000002');
  mp.change('ORDTST0000000001', 'processed', 'accredited');
  await webhook('ORDTST0000000001'); await webhook('ORDTST0000000001');
  assert.equal(avisos.filter((a) => a.tipo === 'revisao').length, 1);
  assert.equal((await pay())[0].pedido, 'awaiting_payment');
});

test('Checkout Pro: refused link paid before the retry confirms the order without a new charge', async (t) => {
  const { mp, pay, webhook, abrir } = await proOrder(t);
  mp.change('ORDTST0000000001', 'failed', 'high_risk');
  await webhook('ORDTST0000000001');
  mp.change('ORDTST0000000001', 'processed', 'accredited');
  await abrir();
  assert.equal(mp.created.length, 1);
  assert.deepEqual([(await pay())[0].charge, (await pay())[0].pedido], ['ORDTST0000000001', 'confirmed']);
});

test('Checkout Pro: Mercado Pago down at checkout keeps the order and lets the customer try again', async (t) => {
  const { s, mp, location, path, pay, abrir } = await proOrder(t, { down: true });
  assert.equal(location, path);
  assert.match((await s.request(path)).html, /cartao\/abrir/);
  assert.equal((await abrir()).res.headers.get('location'), path + '?erro=cartao');
  mp.setDown(false);
  assert.equal((await abrir()).res.headers.get('location'), path + '?abrir=1');
  mp.setDown(true);
  assert.match((await s.request(path)).html, /não pague de novo/);
  assert.equal((await pay())[0].charge, 'ORDTST0000000001');
});

const brick = (extra = {}) => ({ token: 'a'.repeat(32), issuer_id: '24', payment_method_id: 'master', transaction_amount: 1, installments: 3,
  payer: { email: 'outro@example.test', identification: { type: 'CPF', number: '12345678909' } }, ...extra });

test('card (Mercado Pago): Brick token pays exactly the order total; a refusal allows another card; approval confirms once', async (t) => {
  const mp = fakeMercadoPago();
  const s = await setup({ mp });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '3' } });
  const form = await s.request('/finalizar');
  assert.match(form.html, /ambiente seguro do Mercado Pago/);
  const orderPath = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor(form.html), pagamento: 'cartao' } })).res.headers.get('location');
  const orderId = orderPath.split('/').pop();
  assert.equal(mp.created.length, 0, 'no charge before the customer sends the card');
  const { rows: [pay] } = await s.db.query('SELECT provider, provider_charge_id, amount_cents, status FROM sports.payments WHERE order_id = $1', [orderId]);
  assert.deepEqual([pay.provider, pay.amount_cents, pay.status], ['mercadopago', 44700, 'pending']);
  assert.match(pay.provider_charge_id, /^mp-pendente:/);

  // Página do pedido: Brick com a chave pública e CSP liberando só os domínios do Mercado Pago.
  const page = await s.request(orderPath);
  assert.match(page.html, /<div id="mp-card" data-max="12" data-mp-nonce="[A-Za-z0-9+\/]{22}==" data-mp-key="TEST-pk" data-amount="447.00" data-email="c@example.test" data-endpoint="\/pedido\/[0-9a-f-]+\/cartao\/pagar">/);
  assert.match(page.html, /<script src="https:\/\/sdk\.mercadopago\.com\/js\/v2"><\/script>/);
  const csp = page.res.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'[^;]* https:\/\/sdk\.mercadopago\.com/);
  // Antifraude: o nonce da página é o mesmo da CSP (sem ele o Device ID é bloqueado) e muda a cada resposta.
  const nonceDe = (p) => p.html.match(/data-mp-nonce="([^"]+)"/)[1];
  assert.ok(csp.match(/script-src [^;]*/)[0].includes(`'nonce-${nonceDe(page)}'`));
  assert.doesNotMatch(csp.match(/script-src [^;]*/)[0], /unsafe-inline/);
  assert.notEqual(nonceDe(await s.request(orderPath)), nonceDe(page));
  assert.ok(page.html.includes(`<script nonce="${nonceDe(page)}" async src="https://www.mercadopago.com/v2/security.js" view="checkout"></script>`));
  assert.match((await s.request('/assets/mercadopago-card.js')).html, /deviceProfileCspNonce/);
  assert.match(csp, /frame-src [^;]*https:\/\/\*\.mercadopago\.com/);
  assert.match((await s.request('/assets/mercadopago-card.js')).html, /cardPayment/);

  const pagar = (json, headers = { origin }) => s.request(orderPath + '/cartao/pagar', { method: 'POST', json, headers });
  // Erro do formulário antes do envio: só registra a causa, sem tocar no pagamento.
  const erroForm = (origem) => s.request(orderPath + '/cartao/erro', { method: 'POST', json: { causa: 'secure_fields_card_token_creation_failed' }, headers: { origin: origem } });
  assert.equal((await erroForm(origin)).res.status, 204);
  assert.equal((await erroForm('https://evil.example')).res.status, 403);
  assert.equal(mp.created.length, 0);
  assert.equal((await pagar(brick(), { origin: 'https://evil.example' })).res.status, 403);
  assert.equal((await pagar(brick({ token: 'x' }))).res.status, 400);
  assert.equal((await pagar(brick({ payer: { identification: { type: 'CPF', number: '1' } } }))).res.status, 400);

  // Recusado: mensagem clara, pedido continua aguardando e aceita outro cartão.
  mp.set('rejected');
  const refused = await pagar(brick());
  assert.equal(refused.res.status, 402);
  assert.match(JSON.parse(refused.html).erro, /limite suficiente/);
  assert.equal((await s.db.query('SELECT status FROM sports.orders WHERE id = $1', [orderId])).rows[0].status, 'awaiting_payment');

  mp.set('approved');
  const deviceId = 'armor.' + 'a1'.repeat(96) + '.' + 'b2'.repeat(16); // formato real do security.js: 231 caracteres
  assert.equal(deviceId.length, 231);
  const approved = await pagar(brick({ deviceId }));
  assert.equal(mp.created.at(-1).headers['X-meli-session-id'], deviceId);
  assert.deepEqual(JSON.parse(approved.html), { status: 'aprovado' });
  const body = mp.created.at(-1).body;
  assert.equal(body.total_amount, '447.00', 'order total from the database, never the browser value');
  assert.equal(body.transactions.payments[0].amount, '447.00');
  assert.deepEqual(body.transactions.payments[0].payment_method, { id: 'master', type: 'credit_card', token: 'a'.repeat(32), installments: 3, statement_descriptor: 'SPORTSCHUTEIRAS' });
  assert.equal(body.external_reference, orderId);
  assert.ok(body.items.every((i) => i.external_code.length <= 30), 'Mercado Pago aceita external_code de até 30 caracteres');
  assert.equal(body.payer.email, 'c@example.test');
  // Primeira compra: o cadastro é o criado neste checkout (a tentativa recusada não conta como compra).
  const { rows: [novo] } = await s.db.query("SELECT created_at FROM sports.customers WHERE email = 'c@example.test'");
  assert.deepEqual(body.additional_info, { 'payer.registration_date': new Date(novo.created_at).toISOString(), 'payer.is_first_purchase_online': true });
  assert.equal(body.config, undefined, '3DS desligado: a order não muda');
  assert.equal(body.capture_mode, undefined);
  assert.ok(!JSON.stringify(s.logs).includes(deviceId) && s.logs.some((l) => l.join(' ') === 'checkout.cartao.device_id presente'), 'só a presença vai para o log');
  assert.deepEqual(body.payer.identification, { type: 'CPF', number: '12345678909' });
  assert.ok(mp.created.at(-1).headers['X-Idempotency-Key']);
  const { rows: [o] } = await s.db.query('SELECT o.status, p.status AS pay, p.provider_charge_id FROM sports.orders o JOIN sports.payments p ON p.order_id = o.id WHERE o.id = $1', [orderId]);
  assert.deepEqual([o.status, o.pay, o.provider_charge_id], ['confirmed', 'paid', 'ORDTST0000000002']);

  // Reenvio e webhook repetido não cobram nem confirmam de novo.
  assert.equal((await pagar(brick())).res.status, 409);
  const hook = await s.request('/webhooks/mercadopago?type=order&data.id=' + o.provider_charge_id.toLowerCase(), { method: 'POST', json: { type: 'order', data: { id: o.provider_charge_id } } });
  assert.equal(hook.res.status, 200);
  assert.equal(mp.created.length, 2);
  assert.match((await s.request(orderPath)).html, /Pagamento com cartão aprovado/);

  // Segunda compra do mesmo cliente: informa a data da última compra paga.
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
  const outro = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), pagamento: 'cartao' } })).res.headers.get('location');
  await s.request(outro + '/cartao/pagar', { method: 'POST', json: brick(), headers: { origin } });
  const info = mp.created.at(-1).body.additional_info;
  const { rows: [cli] } = await s.db.query("SELECT created_at FROM sports.customers WHERE email = 'c@example.test'");
  assert.equal(info['payer.registration_date'], new Date(cli.created_at).toISOString());
  assert.equal(info['payer.is_first_purchase_online'], false);
  assert.equal(info['payer.last_purchase'], '2026-12-06T13:04:50.000Z');
});

test('card (Mercado Pago): an instant refusal is recorded for the admin funnel without changing the charge, and never breaks the answer', async (t) => {
  const mp = fakeMercadoPago();
  const s = await setup({ mp });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
  const path = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), pagamento: 'cartao' } })).res.headers.get('location');
  const pagar = () => s.request(path + '/cartao/pagar', { method: 'POST', json: brick(), headers: { origin } });
  const eventos = async () => (await s.db.query(`SELECT e.event_type, p.status, p.provider_charge_id LIKE 'mp-pendente:%' AS aguardando
    FROM sports.payment_events e JOIN sports.payments p ON p.id = e.payment_id WHERE p.order_id = $1`, [path.split('/').pop()])).rows;
  mp.set('rejected');
  assert.equal((await pagar()).res.status, 402);
  assert.deepEqual(await eventos(), [{ event_type: 'card_refused:insufficient_amount', status: 'pending', aguardando: true }]);
  // O registro falhando, o cliente recebe a mesma resposta e ainda consegue pagar.
  await s.db.query("ALTER TABLE sports.payment_events ADD CONSTRAINT falha_teste CHECK (event_type NOT LIKE 'card_refused:%') NOT VALID");
  const r = await pagar();
  assert.equal(r.res.status, 402);
  assert.match(JSON.parse(r.html).erro, /limite suficiente/);
  mp.set('approved');
  assert.deepEqual(JSON.parse((await pagar()).html), { status: 'aprovado' });
  assert.equal((await eventos()).filter((e) => e.event_type === 'paid').length, 1);
});

test('card (Mercado Pago): a payment under review is never shown as refused, blocks a second charge and is confirmed later', async (t) => {
  const mp = fakeMercadoPago();
  const s = await setup({ mp });
  t.after(s.close);
  const novo = async () => {
    await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
    return (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), pagamento: 'cartao' } })).res.headers.get('location');
  };
  const linha = async (path) => (await s.db.query(`SELECT o.status AS pedido, p.status, p.provider_charge_id AS cobranca,
    p.expires_at > timestamptz '2026-12-08T12:00Z' AS prazo_longo
    FROM sports.payments p JOIN sports.orders o ON o.id = p.order_id WHERE o.id = $1`, [path.split('/').pop()])).rows[0];
  const avisar = (id) => s.request('/webhooks/mercadopago?type=order&data.id=' + id.toLowerCase(), { method: 'POST', json: {} });
  for (const status of ['in_review', 'status_novo']) { // status_novo: qualquer status que a loja ainda não conhece
    mp.set(status);
    const path = await novo();
    const pagar = () => s.request(path + '/cartao/pagar', { method: 'POST', json: brick(), headers: { origin } });
    const antes = mp.created.length;
    const r = await pagar();
    assert.equal(r.res.status, 200);
    assert.deepEqual(JSON.parse(r.html), { status: 'em_analise' });
    const l = await linha(path);
    assert.match(l.cobranca, /^ORDTST/);
    assert.deepEqual([l.pedido, l.status, l.prazo_longo], ['awaiting_payment', 'pending', true]);
    assert.equal((await pagar()).res.status, 409);
    assert.equal(mp.created.length, antes + 1, 'no second charge while the first is under review');
    const page = await s.request(path);
    assert.match(page.html, /Não pague de novo/);
    assert.doesNotMatch(page.html, /id="mp-card"|Refazer pedido/);
    if (status === 'in_review') {
      mp.payPix(l.cobranca); // análise aprovada
      assert.equal((await avisar(l.cobranca)).res.status, 200);
      assert.deepEqual([(await linha(path)).pedido, (await linha(path)).status], ['confirmed', 'paid']);
    } else {
      Object.assign(mp.orders.get(l.cobranca), { status: 'failed', status_detail: 'failed' }); // análise reprovada
      assert.equal((await avisar(l.cobranca)).res.status, 200);
      assert.deepEqual([(await linha(path)).pedido, (await linha(path)).status], ['awaiting_payment', 'refused']);
      assert.match((await s.request(path)).html, /Refazer pedido/);
    }
  }
});

test('card (Mercado Pago) 3DS: challenge shown in the order page, approved only by the server; failure, cancel and expiry let the customer retry', async (t) => {
  const mp = fakeMercadoPago();
  mp.threeDs = true;
  const s = await setup({ mp });
  t.after(s.close);
  let clock = new Date('2026-12-06T13:05:00.000Z');
  const novo = async () => {
    await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
    return (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), pagamento: 'cartao' } })).res.headers.get('location');
  };
  const linha = async (path) => (await s.db.query(`SELECT o.status AS pedido, p.status, p.provider_charge_id AS cobranca, p.expires_at AS prazo
    FROM sports.payments p JOIN sports.orders o ON o.id = p.order_id WHERE o.id = $1`, [path.split('/').pop()])).rows[0];
  const pagar = (path) => s.request(path + '/cartao/pagar', { method: 'POST', json: brick(), headers: { origin } });
  const situacao = async (path) => JSON.parse((await s.request(path + '/cartao/situacao')).html).status;
  const avisar = (id) => s.request('/webhooks/mercadopago?type=order&data.id=' + id.toLowerCase(), { method: 'POST', json: {} });

  // 1) Desafio aberto: a página mostra a tela do banco, sem gravar o endereço dela e sem aceitar segunda cobrança.
  mp.set('challenge');
  const path = await novo();
  const r = await pagar(path);
  assert.deepEqual(JSON.parse(r.html), { status: 'desafio' });
  assert.deepEqual(mp.created.at(-1).body.config, { online: { transaction_security: { validation: 'on_fraud_risk', liability_shift: 'required' } } });
  assert.equal(mp.created.at(-1).body.capture_mode, 'automatic_async');
  const l = await linha(path);
  assert.deepEqual([l.pedido, l.status, new Date(l.prazo).toISOString()], ['awaiting_payment', 'pending', '2026-12-06T13:50:00.000Z']);
  const page = await s.request(path);
  assert.match(page.html, /<iframe class="card-3ds" src="https:\/\/www\.mercadopago\.com\.br\//);
  assert.doesNotMatch(page.html, /http-equiv="refresh"|id="mp-card"/, 'a tela do banco não é recarregada no meio');
  const csp = page.res.headers.get('content-security-policy');
  assert.match(csp, /frame-src [^;]*https:\/\/\*\.mercadopago\.com\.br/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal((await pagar(path)).res.status, 409);
  assert.equal(await situacao(path), 'desafio');
  assert.equal((await s.request(path + '/cartao/situacao', { cookies: false })).res.status, 404, 'só o navegador do pedido consulta');
  assert.ok(!JSON.stringify(s.logs).includes('segredo-'));
  // Aprovado: quem confirma é a order relida, pelo aviso, sem o cliente voltar à página.
  mp.finish(l.cobranca, 'processed', 'accredited');
  mp.orders.get(l.cobranca).status_detail = 'accredited';
  assert.equal((await avisar(l.cobranca)).res.status, 200);
  assert.deepEqual([(await linha(path)).pedido, (await linha(path)).status], ['confirmed', 'paid']);
  assert.equal(await situacao(path), 'encerrado');

  // 2) Banco não confirmou: volta ao formulário com o motivo e outro cartão paga o mesmo pedido.
  const nega = await novo();
  await pagar(nega);
  const antiga = (await linha(nega)).cobranca;
  mp.finish(antiga, 'failed', '3ds_challenge_failed');
  assert.equal(await situacao(nega), 'encerrado');
  assert.match((await linha(nega)).cobranca, /^mp-pendente:/);
  const form = await s.request(nega);
  assert.match(form.html, /id="mp-card"/);
  assert.match(form.html, /data-mp-erro role="alert">O banco não confirmou a sua identidade[^<]*Nada foi cobrado\./);
  assert.equal((await avisar(antiga)).res.status, 200); // aviso atrasado da tentativa antiga não mexe na nova
  assert.match((await linha(nega)).cobranca, /^mp-pendente:/);
  mp.set('approved');
  assert.deepEqual(JSON.parse((await pagar(nega)).html), { status: 'aprovado' });

  // 3) Cancelar: só pela própria loja; cancela no Mercado Pago e libera nova tentativa. Se o banco já aprovou, vale o pagamento.
  mp.set('challenge');
  const cancela = await novo();
  await pagar(cancela);
  const id = (await linha(cancela)).cobranca;
  assert.equal((await s.request(cancela + '/cartao/cancelar', { method: 'POST', headers: { origin: 'https://evil.example' } })).res.status, 403);
  assert.equal((await s.request(cancela + '/cartao/cancelar', { method: 'POST', headers: { origin } })).res.status, 303);
  assert.equal(mp.orders.get(id).status, 'canceled');
  assert.match((await s.request(cancela)).html, /A confirmação com o banco foi cancelada\. Nada foi cobrado\./);
  await pagar(cancela);
  const id2 = (await linha(cancela)).cobranca;
  mp.finish(id2, 'processed', 'accredited');
  mp.orders.get(id2).status_detail = 'accredited';
  await s.request(cancela + '/cartao/cancelar', { method: 'POST', headers: { origin } });
  assert.deepEqual([(await linha(cancela)).pedido, (await linha(cancela)).status], ['confirmed', 'paid']);

  // 4) Confirmado no banco, mas em análise: a página não mostra mais o desafio e vale o prazo da análise.
  const analise = await novo();
  await pagar(analise);
  const id3 = (await linha(analise)).cobranca;
  mp.finish(id3, 'in_review', 'pending_review_manual');
  assert.equal(await situacao(analise), 'encerrado');
  assert.match((await s.request(analise)).html, /em análise/);
  assert.equal(new Date((await linha(analise)).prazo).toISOString(), '2026-12-09T13:05:00.000Z');

  // 5) Vencido: em até 1 h o cliente tenta de novo no mesmo pedido; bem depois, a cobrança é encerrada.
  const vence = await novo();
  await pagar(vence);
  mp.finish((await linha(vence)).cobranca, 'canceled', 'expired');
  s.setClock(clock = new Date('2026-12-06T13:47:00.000Z'));
  assert.match((await s.request(vence)).html, /O tempo para confirmar com o banco terminou\./);
  const tarde = await novo();
  await pagar(tarde);
  mp.finish((await linha(tarde)).cobranca, 'canceled', 'expired');
  s.setClock(clock = new Date(clock.getTime() + 3 * 3_600_000));
  assert.match((await s.request(tarde)).html, /Refazer pedido/);
  assert.equal((await linha(tarde)).status, 'cancelled');
});

test('card (Mercado Pago): a lost response is recovered with the same idempotency key, and the webhook adopts a paid order', async (t) => {
  const mp = fakeMercadoPago();
  const s = await setup({ mp });
  t.after(s.close);
  const novo = async () => {
    await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '39|Preta, branca' } });
    return (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), pagamento: 'cartao' } })).res.headers.get('location');
  };
  const first = await novo();
  mp.drop();
  const r = await s.request(first + '/cartao/pagar', { method: 'POST', json: brick(), headers: { origin } });
  assert.deepEqual(JSON.parse(r.html), { status: 'aprovado' });
  assert.equal(mp.created.length, 1, 'the retry returned the same order instead of charging twice');

  // Order paga que só chega pelo webhook: assume a cobrança pendente do pedido.
  const second = await novo();
  const secondId = second.split('/').pop();
  const paid = { id: 'ORDTST9000000001', user_id: '777', status: 'processed', status_detail: 'accredited', currency: 'BRL', total_amount: '149.00',
    external_reference: secondId, last_updated_date: '2026-12-06T13:04:00.000Z',
    transactions: { payments: [{ id: 'PAY1', status: 'processed', status_detail: 'accredited', payment_method: { id: 'visa', type: 'credit_card' } }] } };
  mp.orders.set(paid.id, paid);
  // Order de outra conta é ignorada (erro → o Mercado Pago reenvia).
  mp.orders.set('ORDTST9000000002', { ...paid, id: 'ORDTST9000000002', user_id: '1' });
  assert.equal((await s.request('/webhooks/mercadopago?type=order&data.id=ordtst9000000002', { method: 'POST', json: {} })).res.status, 500);
  assert.equal((await s.request('/webhooks/mercadopago?type=order&data.id=ordtst9000000001', { method: 'POST', json: {} })).res.status, 200);
  const { rows: [o] } = await s.db.query('SELECT o.status, p.provider_charge_id FROM sports.orders o JOIN sports.payments p ON p.order_id = o.id WHERE o.id = $1', [secondId]);
  assert.deepEqual([o.status, o.provider_charge_id], ['confirmed', 'ORDTST9000000001']);
});

test('pix (Mercado Pago): QR from the order total, confirmed once by webhook; "reserva" keeps the other gateway first', async (t) => {
  const mp = fakeMercadoPago();
  const s = await setup({ mp });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca', quantidade: '2' } });
  const form = await s.request('/finalizar');
  const orderPath = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor(form.html), pagamento: 'pix' } })).res.headers.get('location');
  const orderId = orderPath.split('/').pop();
  assert.equal(mp.created.length, 1);
  const body = mp.created[0].body;
  assert.deepEqual(body.transactions.payments[0].payment_method, { id: 'pix', type: 'bank_transfer' });
  assert.equal(body.transactions.payments[0].expiration_time, 'PT30M');
  assert.equal(body.external_reference, orderId);
  assert.equal(body.total_amount, body.transactions.payments[0].amount);
  const { rows: [pay] } = await s.db.query('SELECT provider, provider_charge_id, amount_cents, status, pix_code, pix_qr_data_uri, expires_at FROM sports.payments WHERE order_id = $1', [orderId]);
  assert.equal(pay.provider, 'mercadopago');
  assert.equal(pay.provider_charge_id, 'ORDTST0000000001');
  assert.equal(pay.amount_cents * 1, Number(body.total_amount.replace('.', '')));
  assert.match(pay.pix_code, /^000201/);
  assert.ok(pay.pix_qr_data_uri.startsWith('data:image/png;base64,'));
  assert.equal(new Date(pay.expires_at).toISOString(), '2026-12-06T13:34:50.000Z');
  const page = await s.request(orderPath);
  assert.match(page.html, /Pix copia e cola/);
  assert.doesNotMatch(page.html, /id="mp-card"/, 'Pix order does not show the card form');

  // Ainda não pago: o webhook não confirma nada.
  assert.equal((await s.request('/webhooks/mercadopago?type=order&data.id=ordtst0000000001', { method: 'POST', json: {} })).res.status, 200);
  assert.equal((await s.db.query('SELECT status FROM sports.orders WHERE id = $1', [orderId])).rows[0].status, 'awaiting_payment');
  mp.payPix('ORDTST0000000001');
  for (let i = 0; i < 2; i++) assert.equal((await s.request('/webhooks/mercadopago?type=order&data.id=ordtst0000000001', { method: 'POST', json: {} })).res.status, 200);
  const { rows: [o] } = await s.db.query('SELECT o.status, p.status AS pay FROM sports.orders o JOIN sports.payments p ON p.order_id = o.id WHERE o.id = $1', [orderId]);
  assert.deepEqual([o.status, o.pay], ['confirmed', 'paid']);
  assert.equal((await s.db.query("SELECT count(*)::int AS n FROM sports.order_history WHERE order_id = $1 AND status = 'confirmed'", [orderId])).rows[0].n, 1);
  assert.match((await s.request(orderPath)).html, /Recebemos seu Pix/);
  assert.equal(mp.created.length, 1, 'no second charge');

  // Reserva: com outro gateway que aceita o valor, ele continua sendo o principal.
  const mp2 = fakeMercadoPago();
  const r = await setup({ mp: mp2, pixMercadoPago: 'reserva' });
  t.after(r.close);
  await r.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' } });
  await r.request('/finalizar', { method: 'POST', form: { ...buyerFor((await r.request('/finalizar')).html), pagamento: 'pix' } });
  assert.equal(mp2.created.length, 0);
  assert.equal((await r.db.query('SELECT provider FROM sports.payments')).rows[0].provider, 'paradise');
});

test('after-sale page: real stages, delivery estimate, address, tracking and review links only for the buyer browser', async (t) => {
  const mp = fakeMercadoPago();
  const s = await setup({ mp });
  t.after(s.close);
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' } });
  const orderPath = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), pagamento: 'pix' } })).res.headers.get('location');
  const orderId = orderPath.split('/').pop();
  mp.payPix('ORDTST0000000001');
  await s.request('/webhooks/mercadopago?type=order&data.id=ordtst0000000001', { method: 'POST', json: {} });

  let html = (await s.request(orderPath)).html;
  assert.ok(html.includes('<h1 class="page-title">Obrigado pela compra, Cliente!</h1>'));
  assert.match(html, /Recebemos seu Pix/);
  assert.match(html, /<li class="is-done is-current" aria-current="step"><span class="after-dot">.*?<\/span><span class="after-label">Pagamento confirmado/);
  const stageClass = (label) => new RegExp('<li class="([^"]*)"[^>]*><span class="after-dot">(?:(?!<li)[^])*?<span class="after-label">' + label).exec(html.split('after-steps')[1])?.[1];
  assert.equal(stageClass('Em separação'), '', 'later stages are not shown as done');
  assert.equal(stageClass('Enviado'), '');
  assert.match(html, /Previsão: <b>até \d{2}\/\d{2}<\/b>/);
  assert.ok(html.includes('Rua A, 10<br>Centro · São Paulo/SP · CEP 01001-000'));
  assert.match(html, /o código de rastreio aparece aqui/);
  assert.doesNotMatch(html, /Como foi a sua chuteira/, 'review invite only after delivery');
  assert.doesNotMatch(html, /id="pix-code"/);

  // Postado com rastreio: etapa "Enviado", código e últimos eventos.
  await s.db.query("UPDATE sports.orders SET status = 'shipped' WHERE id = $1", [orderId]);
  await s.db.query("INSERT INTO sports.order_history (order_id, status) VALUES ($1, 'preparing'), ($1, 'shipped')", [orderId]);
  await s.db.query("INSERT INTO sports.shipments (order_id, service_label, carrier, estimated_business_days, tracking_code, shipped_at) VALUES ($1, 'PAC', 'Correios', 5, 'AB123456789BR', '2026-12-07T12:00:00Z')", [orderId]);
  await s.db.query("INSERT INTO sports.tracking_events (order_id, event_key, description, occurred_at) VALUES ($1, 'e1', 'Objeto postado', '2026-12-07T12:00:00Z')", [orderId]);
  html = (await s.request(orderPath)).html;
  assert.match(html, /Seu pedido está a caminho!/);
  assert.ok(html.includes('<b>AB123456789BR</b>'));
  assert.match(html, /Objeto postado/);
  assert.ok(html.includes('Previsão: <b>até 12/12</b>'), '5 dias após a postagem em 07/12 (fim de semana conta)');

  // Entregue: convite para avaliar com o nº do pedido (sem e-mail na URL).
  await s.db.query("UPDATE sports.orders SET status = 'delivered' WHERE id = $1", [orderId]);
  html = (await s.request(orderPath)).html;
  const number = /Pedido <b>nº (\d+)<\/b>/.exec(html)[1];
  assert.ok(html.includes('href="/produto/campo-teste?pedido=' + number + '#avaliacoes"'));
  const product = await s.request('/produto/campo-teste?pedido=' + number);
  assert.match(product.html, /<details class="review-form" open>/);
  assert.ok(product.html.includes('name="pedido" inputmode="numeric" maxlength="12" value="' + number + '"'));

  // Outro navegador não vê o pedido.
  assert.equal((await s.request(orderPath, { cookies: false })).res.status, 404);
});

test('empty cart page renders (no crash without items)', async (t) => {
  const s = await setup();
  t.after(s.close);
  const r = await s.request('/carrinho');
  assert.equal(r.res.status, 200);
});

test('painel: "Conferir pagamento" relê o Mercado Pago quando o aviso não chegou; pago fora do prazo só com confirmação de gerente', async (t) => {
  const mp = fakeMercadoPago();
  const s = await setup({ mp });
  t.after(s.close);
  const novoPedido = async () => {
    await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' } });
    const path = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), pagamento: 'pix' } })).res.headers.get('location');
    const id = path.split('/').pop();
    const { rows: [o] } = await s.db.query('SELECT order_number::text AS numero FROM sports.orders WHERE id = $1', [id]);
    return { id, numero: o.numero };
  };
  const situacao = async (id) => Object.values((await s.db.query(
    'SELECT o.status, p.status AS pay FROM sports.orders o JOIN sports.payments p ON p.order_id = o.id WHERE o.id = $1', [id])).rows[0]);

  // Rota do painel: sessão + perfil; atendimento confere, mas não aceita revisão.
  await s.db.exec("ALTER TYPE sports.admin_role ADD VALUE IF NOT EXISTS 'atendimento'");
  const tokens = { 'tk-admin': '11111111-1111-4111-8111-111111111111', 'tk-atend': '22222222-2222-4222-8222-222222222222' };
  await s.db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'store_admin'), ($2, 'atendimento')", [tokens['tk-admin'], tokens['tk-atend']]);
  const app = express();
  app.use(createPainelRoutes({ db: s.db, express, panelOrigins: ['https://painel.test'], pagamentos: () => s.loja(),
    auth: { getUser: async (tk) => (tokens[tk] ? { data: { user: { id: tokens[tk] } } } : { error: new Error('x') }) } }));
  const server = app.listen(0);
  t.after(() => server.close());
  const post = async (tk, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/painel/pagamento`, { method: 'POST',
      headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json', Origin: 'https://painel.test' }, body: JSON.stringify(body) });
    return [res.status, await res.json()];
  };

  // 1) Pago no Mercado Pago, sem webhook e sem o cliente voltar à página: o painel confirma.
  const a = await novoPedido();
  assert.equal((await post('tk-invalido', { acao: 'conferir', numero: a.numero }))[0], 401);
  let [st, r] = await post('tk-atend', { acao: 'conferir', numero: a.numero });
  assert.equal(st, 200);
  assert.equal(r.situacao, 'pendente', 'not paid yet: nothing changes');
  assert.deepEqual(await situacao(a.id), ['awaiting_payment', 'pending']);
  mp.payPix('ORDTST0000000001');
  [st, r] = await post('tk-atend', { acao: 'conferir', numero: a.numero });
  assert.equal(r.situacao, 'confirmado');
  assert.match(r.mensagem, /A preparar/);
  assert.deepEqual(await situacao(a.id), ['confirmed', 'paid']);
  assert.equal((await post('tk-atend', { acao: 'conferir', numero: a.numero }))[1].situacao, 'ja_processado');
  assert.equal((await s.db.query("SELECT count(*)::int AS n FROM sports.admin_audit WHERE action = 'pagamento.conferir'")).rows[0].n, 3);

  // 2) Pago depois do prazo do Pix: fica em revisão; só gerente/administrador confirma, e só se o gateway diz que pagou.
  const b = await novoPedido();
  s.setClock(new Date('2026-12-06T14:00:00.000Z'));
  mp.payPix('ORDTST0000000002');
  // O fake marca o pagamento às 13:05:10; simula um pagamento depois do vencimento (13:34:50 + 30 min do pedido).
  const { rows: [pb] } = await s.db.query('SELECT expires_at FROM sports.payments WHERE order_id = $1', [b.id]);
  await s.db.query("UPDATE sports.payments SET expires_at = '2026-12-06T13:00:00Z' WHERE order_id = $1", [b.id]);
  assert.ok(pb.expires_at);
  [st, r] = await post('tk-atend', { acao: 'conferir', numero: b.numero });
  assert.equal(r.situacao, 'revisao');
  assert.deepEqual(await situacao(b.id), ['awaiting_payment', 'pending']);
  assert.equal((await post('tk-atend', { acao: 'conferir', numero: b.numero, aceitarRevisao: true }))[0], 403);
  [st, r] = await post('tk-admin', { acao: 'conferir', numero: b.numero, aceitarRevisao: true });
  assert.equal(r.situacao, 'confirmado');
  assert.deepEqual(await situacao(b.id), ['confirmed', 'paid']);
  assert.equal((await s.db.query("SELECT count(*)::int AS n FROM sports.admin_audit WHERE action = 'pagamento.confirmar_revisao'")).rows[0].n, 1);
  // Aceitar revisão não confirma o que o gateway não diz que está pago.
  const c = await novoPedido();
  await s.db.query("UPDATE sports.payments SET expires_at = '2026-12-06T13:00:00Z' WHERE order_id = $1", [c.id]);
  assert.equal((await post('tk-admin', { acao: 'conferir', numero: c.numero, aceitarRevisao: true }))[1].situacao, 'pendente');
  assert.deepEqual(await situacao(c.id), ['awaiting_payment', 'pending']);

  // 3) Lista de pedidos: confere de uma vez os que aguardam pagamento (no máximo a cada 2 minutos).
  s.setClock(new Date('2026-12-06T13:05:00.000Z'));
  await s.db.query("UPDATE sports.payments SET expires_at = '2026-12-06T13:34:50Z' WHERE order_id = $1", [c.id]);
  mp.payPix('ORDTST0000000003');
  [st, r] = await post('tk-atend', { acao: 'pendentes' });
  assert.deepEqual(r.confirmados, [c.numero]);
  assert.deepEqual(await situacao(c.id), ['confirmed', 'paid']);
  assert.equal((await post('tk-atend', { acao: 'pendentes' }))[1].conferidos, 0, 'throttled');
});

// ---- Pix do Mercado Pago: tela e confirmação (aguardando, expirado, pago com pedido pendente, valor divergente, aviso repetido)
async function mpPixOrder({ notify = null, onPaid = null, withMethod = false } = {}) {
  const mp = fakeMercadoPago();
  const s = await setup({ mp, notify, onPaid });
  if (withMethod) await s.db.exec('ALTER TABLE sports.payments ADD COLUMN method text'); // migração 044
  await s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '40|Preta, branca' } });
  const orderPath = (await s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await s.request('/finalizar')).html), pagamento: 'pix' } })).res.headers.get('location');
  const orderId = orderPath.split('/').pop();
  const state = async () => (await s.db.query(
    'SELECT o.status AS order_status, p.status AS pay_status FROM sports.orders o JOIN sports.payments p ON p.order_id = o.id WHERE o.id = $1', [orderId])).rows[0];
  const confirmations = async () => (await s.db.query("SELECT count(*)::int AS n FROM sports.order_history WHERE order_id = $1 AND status = 'confirmed'", [orderId])).rows[0].n;
  const hook = () => s.request('/webhooks/mercadopago?type=order&data.id=ordtst0000000001', { method: 'POST', json: {} });
  return { mp, s, orderPath, orderId, state, confirmations, hook };
}

test('Pix MP aguardando: valor, aviso do Mercado Pago e copiar antes do QR Code; validade e "Já paguei" mantidos', async (t) => {
  const p = await mpPixOrder();
  t.after(p.s.close);
  const html = (await p.s.request(p.orderPath)).html;
  const box = html.slice(html.indexOf('<div class="pix-box pix-box--pix">'));
  assert.ok(box.length > 50, 'Pix box rendered');
  // Sem nome confirmado (MERCADOPAGO_PIX_RECEBEDOR vazio): só o texto curto, sem nome deduzido do QR Code.
  assert.match(box, /Seu Pix é processado pelo Mercado Pago\. Confira o valor antes de pagar\./);
  assert.doesNotMatch(box, /recebedor pode aparecer/);
  assert.match(box, /Valor do Pix<\/span><strong>R\$\s?149,00<\/strong>/);
  const at = (needle) => box.indexOf(needle);
  assert.ok(at('Valor do Pix') < at('processado pelo Mercado Pago'));
  assert.ok(at('processado pelo Mercado Pago') < at('Copiar código Pix'));
  assert.ok(at('Copiar código Pix') < at('class="pix-qr"'), 'copy button comes before the QR Code');
  assert.match(box, /Válido até/);
  assert.match(box, /Já paguei — verificar pagamento/);
  // Revisão: situação "aguardando pagamento" e tutorial em 3 passos (confirmação só no servidor).
  assert.match(box, /class="pix-status"[^>]*>.*aguardando o pagamento/);
  assert.match(box, /class="pix-passos"/);
  assert.equal((box.match(/class="pix-passo-n"/g) || []).length, 3, 'tutorial do Pix tem 3 passos');
  assert.deepEqual(await p.state(), { order_status: 'awaiting_payment', pay_status: 'pending' });
});

test('forma de pagamento gravada na cobrança quando a migração 044 existe (Pix e cartão do Mercado Pago)', async (t) => {
  const p = await mpPixOrder({ withMethod: true });
  t.after(p.s.close);
  assert.equal((await p.s.db.query('SELECT method FROM sports.payments WHERE order_id = $1', [p.orderId])).rows[0].method, 'pix');
  await p.s.request('/carrinho/adicionar', { method: 'POST', form: { slug: 'campo-teste', variante: '41|Preta, branca' } });
  const cardPath = (await p.s.request('/finalizar', { method: 'POST', form: { ...buyerFor((await p.s.request('/finalizar')).html), pagamento: 'cartao' } })).res.headers.get('location');
  assert.equal((await p.s.db.query('SELECT method FROM sports.payments WHERE order_id = $1', [cardPath.split('/').pop()])).rows[0].method, 'cartao');
});

test('Pix MP expirado sem pagamento: nada é confirmado, nenhuma revisão', async (t) => {
  const p = await mpPixOrder();
  t.after(p.s.close);
  p.s.setClock(new Date('2026-12-06T14:30:00.000Z'));
  await p.hook();
  const html = (await p.s.request(p.orderPath)).html;
  assert.notEqual((await p.state()).order_status, 'confirmed');
  assert.equal(await p.confirmations(), 0);
  assert.doesNotMatch(html, /Pagamento em conferência/);
  assert.equal((await p.s.db.query("SELECT count(*)::int AS n FROM sports.payment_events WHERE event_type LIKE 'review:%'")).rows[0].n, 0);
});

test('Pix MP aprovado no prazo, webhook perdido: "Já paguei" após o vencimento consulta o servidor e confirma uma vez', async (t) => {
  const paid = [];
  const p = await mpPixOrder({ onPaid: (o) => paid.push(o) });
  t.after(p.s.close);
  p.mp.payPix('ORDTST0000000001'); // pago às 13:05:10, dentro do prazo (13:34:50); nenhum webhook chegou
  p.s.setClock(new Date('2026-12-06T13:50:00.000Z')); // cliente volta depois do vencimento
  const html = (await p.s.request(p.orderPath)).html; // "Já paguei — atualizar" = esta mesma página
  assert.deepEqual(await p.state(), { order_status: 'confirmed', pay_status: 'paid' });
  assert.match(html, /Recebemos seu Pix/);
  await p.s.request(p.orderPath);
  await p.hook();
  assert.equal(await p.confirmations(), 1);
  assert.equal(paid.length, 1, 'WhatsApp/aviso de pago só uma vez');
});

test('Pix MP pago com valor divergente: pedido não é confirmado, painel avisado uma vez, cliente vê "em conferência"', async (t) => {
  const avisos = [];
  const p = await mpPixOrder({ notify: (ev) => avisos.push(ev) });
  t.after(p.s.close);
  p.mp.payPix('ORDTST0000000001');
  const o = p.mp.orders.get('ORDTST0000000001');
  o.total_amount = '1.49'; o.transactions.payments[0].amount = '1.49';
  for (let i = 0; i < 2; i++) await p.hook();
  const html = (await p.s.request(p.orderPath)).html;
  await p.s.request(p.orderPath);
  assert.deepEqual(await p.state(), { order_status: 'awaiting_payment', pay_status: 'pending' });
  assert.equal(await p.confirmations(), 0);
  assert.match(html, /Pagamento em conferência/);
  assert.match(html, /Não pague de novo/);
  assert.doesNotMatch(html, /Copiar código Pix/);
  const { rows } = await p.s.db.query("SELECT event_type FROM sports.payment_events WHERE event_type LIKE 'review:%'");
  assert.deepEqual(rows.map((r) => r.event_type), ['review:amount-mismatch']);
  assert.equal(avisos.filter((a) => a.tipo === 'revisao').length, 1);
});

test('Pix MP: notificação repetida e consultas repetidas não duplicam confirmação, aviso nem baixa de estoque', async (t) => {
  const paid = [], avisos = [];
  const p = await mpPixOrder({ onPaid: (o) => paid.push(o), notify: (ev) => avisos.push(ev) });
  t.after(p.s.close);
  await p.s.db.query("UPDATE sports.variants SET unlimited_stock = false WHERE sku = 'SC-campo-teste-40'");
  await p.s.db.query("INSERT INTO sports.inventory (variant_id, on_hand, reserved) SELECT id, 5, 0 FROM sports.variants WHERE sku = 'SC-campo-teste-40' ON CONFLICT (variant_id) DO UPDATE SET on_hand = 5");
  const { rows: [v] } = await p.s.db.query("SELECT id FROM sports.variants WHERE sku = 'SC-campo-teste-40'");
  await p.s.db.query("INSERT INTO sports.stock_reservations (order_id, variant_id, quantity, expires_at) VALUES ($1, $2, 1, now() + interval '1 hour')", [p.orderId, v.id]);
  await p.s.db.query('UPDATE sports.inventory SET reserved = reserved + 1 WHERE variant_id = $1', [v.id]);
  p.mp.payPix('ORDTST0000000001');
  for (let i = 0; i < 3; i++) await p.hook();
  for (let i = 0; i < 2; i++) await p.s.request(p.orderPath);
  assert.deepEqual(await p.state(), { order_status: 'confirmed', pay_status: 'paid' });
  assert.equal(await p.confirmations(), 1);
  assert.equal(paid.length, 1);
  assert.equal(avisos.filter((a) => a.tipo === 'revisao').length, 0);
  const { rows: [inv] } = await p.s.db.query('SELECT on_hand, reserved FROM sports.inventory WHERE variant_id = $1', [v.id]);
  assert.deepEqual([inv.on_hand, inv.reserved], [4, 0], 'stock consumed exactly once');
  assert.equal((await p.s.db.query("SELECT count(*)::int AS n FROM sports.stock_reservations WHERE order_id = $1 AND state = 'consumed'", [p.orderId])).rows[0].n, 1);
});
