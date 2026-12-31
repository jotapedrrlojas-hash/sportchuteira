import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { asaasSettings, asaasSnapshot, createAsaasCardClient, validAsaasToken } from '../server/asaas-card.mjs';
import { pagBankSettings } from '../server/pagbank-card.mjs';
import { cardInstallments, maxInstallments } from '../server/parcelas.mjs';
import { integrationStatus } from '../server/integracoes.mjs';

const APP_ORIGIN = 'https://www.sportschuteiras.com', PROD = '$aact_prod_' + 'p'.repeat(40), HMLG = '$aact_hmlg_' + 'h'.repeat(40), W = 'w'.repeat(40);
const prod = { APP_ORIGIN, CARTAO_PROVEDOR: 'asaas', ASAAS_API_KEY: PROD, ASAAS_AMBIENTE: 'producao', ASAAS_WEBHOOK_TOKEN: W };

test('configuração: as três variáveis, chave do ambiente certo e Sandbox nunca na loja publicada', () => {
  assert.deepEqual(asaasSettings(prod), { apiKey: PROD, ambiente: 'producao', webhookToken: W, origin: APP_ORIGIN });
  assert.equal(asaasSettings({ ...prod, CARTAO_PROVEDOR: '' }).desligado, true);
  assert.equal(asaasSettings({ ...prod, CARTAO_PROVEDOR: 'mercadopago' }, { exigirProvedor: false }).apiKey, PROD, 'voltar ao provedor anterior não abandona pedidos abertos');
  assert.match(asaasSettings({ APP_ORIGIN, CARTAO_PROVEDOR: 'asaas' }).error, /falta ASAAS_API_KEY, ASAAS_AMBIENTE, ASAAS_WEBHOOK_TOKEN/);
  const sb = { ...prod, ASAAS_API_KEY: HMLG, ASAAS_AMBIENTE: 'sandbox' };
  assert.match(asaasSettings(sb).error, /não são aceitas/);
  assert.match(asaasSettings({ ...prod, ASAAS_API_KEY: HMLG }).error, /não são aceitas/);
  assert.match(asaasSettings({ ...sb, APP_ORIGIN: 'https://x.vercel.app', VERCEL_ENV: 'production' }).error, /não são aceitas/);
  assert.equal(asaasSettings({ ...sb, APP_ORIGIN: 'https://x.vercel.app', VERCEL_ENV: 'preview' }).ambiente, 'sandbox');
  assert.match(asaasSettings({ ...prod, APP_ORIGIN: 'https://x.vercel.app', VERCEL_ENV: 'preview' }).error, /Preview/);
  assert.match(asaasSettings({ ...sb, ASAAS_API_KEY: PROD, APP_ORIGIN: 'http://127.0.0.1:3000' }).error, /não é do ambiente sandbox/);
  for (const ruim of ['curto', 'com espaco '.repeat(5), PROD]) assert.match(asaasSettings({ ...prod, ASAAS_WEBHOOK_TOKEN: ruim }).error, /ASAAS_WEBHOOK_TOKEN/);
  assert.equal(pagBankSettings(prod).desligado, true);
  assert.equal(maxInstallments(prod), 6);
  assert.equal(maxInstallments({ ...prod, CARTAO_MAX_PARCELAS: '3' }), 3);
  assert.equal(cardInstallments(prod).enabled, false, 'sem valor de parcela nem "sem juros" antes da homologação');
  assert.ok(validAsaasToken(W, W) && !validAsaasToken(undefined, W) && !validAsaasToken('', '') && !validAsaasToken(W + 'x', W));
});

test('painel: mostra ambiente e o que falta, sem nenhuma credencial', () => {
  const ver = (env) => integrationStatus({ env, mercadopago: { publicKey: 'TEST-x', webhookSecret: 's' }, pagbank: pagBankSettings(env), asaas: asaasSettings(env) });
  const item = (env, id) => ver(env).itens.find((i) => i.id === id);
  assert.deepEqual([item(prod, 'cartao').nome, item(prod, 'cartao').estado, item(prod, 'asaas')], ['Cartão de crédito (Asaas)', 'ligado', undefined]);
  assert.match(item({ ...prod, CARTAO_PROVEDOR: '' }, 'asaas').detalhe, /continua no provedor atual/);
  assert.match(item({ ...prod, ASAAS_WEBHOOK_TOKEN: '' }, 'cartao').detalhe, /Troca para o Asaas não aplicada: falta ASAAS_WEBHOOK_TOKEN/);
  assert.equal(item({ APP_ORIGIN }, 'asaas'), undefined);
  for (const env of [prod, { ...prod, CARTAO_PROVEDOR: '' }, { ...prod, ASAAS_WEBHOOK_TOKEN: 'curto-secreto' }]) assert.doesNotMatch(JSON.stringify(ver(env)), /aact_|w{10}|curto-secreto/);
});

test('leitura das cobranças: parcela faltando, total divergente, excluída e de outro checkout; hora do pagamento', () => {
  const K = 'checkout-0001', now = new Date('2026-12-28T12:00:00Z');
  const p = (over) => ({ id: 'pay_' + Math.random(), checkoutSession: K, installment: 'inst-0001', value: 100, billingType: 'CREDIT_CARD', status: 'CONFIRMED', externalReference: 'ped', clientPaymentDate: '2026-12-28', ...over });
  const ler = (lista, inst) => asaasSnapshot(K, lista, new Map([['inst-0001', inst]]), { observedAt: now });
  const ok = ler([p(), p(), p()], { installmentCount: 3, value: 300 });
  assert.deepEqual([ok.status, ok.amountCents, ok.paidAt, ok.pagamentos], ['paid', 30000, now.toISOString(), 1]);
  assert.equal(ler([p(), p()], { installmentCount: 3, value: 300 }).status, 'pending');
  assert.ok(Number.isNaN(ler([p(), p(), p()], { installmentCount: 3, value: 330 }).amountCents));
  assert.equal(ler([p({ deleted: true }), p({ checkoutSession: 'outro-checkout' }), p({ checkoutSession: null })], undefined).aguardando, true);
  assert.equal(ler([p({ installment: null, clientPaymentDate: '2026-12-26' })]).paidAt, '2026-12-27T02:59:59.000Z');
  assert.equal(ler([p({ installment: null, value: '100' })]).status, 'paid');
  assert.ok(Number.isNaN(ler([p({ installment: null, value: '100' })]).amountCents), 'valor fora do formato nunca bate com o pedido');
  assert.equal(ler([p({ installment: null, status: 'REFUND_IN_PROGRESS' })]).status, 'unknown');
  const parcial = ler([p({ installment: null, refunds: [{ status: 'DONE', value: 30 }, { status: 'CANCELLED', value: 70 }] })]);
  assert.deepEqual([parcial.status, parcial.refundedAmountCents], ['refunded', 3000]);
});

test('checkout: cupom vira uma linha com o total; link fora do Asaas não é usado; cancelar com falha não libera outro link', async () => {
  const corpos = [];
  let resposta = (b) => ({ id: 'checkout-0002', link: 'https://asaas.com.evil.example/checkoutSession/show/1', externalReference: b.externalReference, items: b.items }), status = 200;
  const c = createAsaasCardClient({ apiKey: PROD, fetchImpl: async (_, o) => { const b = o.body ? JSON.parse(o.body) : null; if (b) corpos.push(b); return { ok: status < 300, status, json: async () => (b ? resposta(b) : {}) }; } });
  const pedido = { order: { id: 'p', order_number: '9', total_cents: 90050, shipping_cents: 1990 }, items: [{ sku: 'a', name: 'Chuteira', size: '40', quantity: 2, unit_price_cents: 50000 }, { name: 'Brinde', quantity: 1, unit_price_cents: 0 }], returnUrl: APP_ORIGIN + '/pedido/p' };
  const r = await c.createCheckout({ ...pedido, maxInstallments: 12 });
  assert.deepEqual([r.amountCents, r.checkoutUrl, corpos[0].items.length, corpos[0].items[0].value, corpos[0].installment.maxInstallmentCount], [90050, null, 1, 900.5, 6]);
  assert.match(corpos[0].items[0].description, /2x Chuteira nº 40/);
  await c.createCheckout({ ...pedido, maxInstallments: 1 });
  assert.deepEqual([corpos[1].chargeTypes, corpos[1].installment], [['DETACHED'], undefined]);
  status = 500;
  await assert.rejects(c.cancelPayment('checkout-0002'), { code: 'ASAAS_HTTP_500' });
});

test('migração 081: Asaas aparece como cartão, repete sem erro e a reversão volta à 079', async () => {
  const db = new PGlite(), sql = (f) => readFile(new URL('../db/' + f, import.meta.url), 'utf8');
  for (const f of ['migrations/001_base.sql', 'migrations/002_catalogo.sql', 'migrations/003_estoque_ilimitado.sql', 'checkout-supabase.sql']) await db.exec(await sql(f));
  await db.exec('ALTER TABLE sports.payments ADD COLUMN IF NOT EXISTS method text');
  const forma = async (provider) => (await db.query("SELECT sports.payment_method(jsonb_populate_record(null::sports.payments, jsonb_build_object('provider', $1::text, 'provider_charge_id', 'x'))) AS m", [provider])).rows[0].m;
  await db.exec(await sql('migrations/081_cartao_asaas.sql'));
  await db.exec(await sql('migrations/081_cartao_asaas.sql'));
  assert.deepEqual([await forma('asaas'), await forma('infinitepay'), await forma('paradise')], ['cartao', 'cartao', 'pix']);
  await db.exec(await sql('reverter/081_cartao_asaas_down.sql'));
  assert.deepEqual([await forma('asaas'), await forma('infinitepay')], ['pix', 'cartao']);
  await db.close();
});
