import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { cpfKey, encryptCpf, decryptCpf } from '../server/cpf-cripto.mjs';
import { createPainelRoutes } from '../server/painel-api.mjs';
import { createPaymentWhatsApp, createWhatsAppCloudClient, telefoneWhatsapp, whatsappCloudConfig } from '../server/whatsapp-cloud.mjs';
import { integrationStatus } from '../server/integracoes.mjs';

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const nome of (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(nome, dir), 'utf8'));
  const { rows: [cat] } = await db.query("INSERT INTO sports.categories (slug, name) VALUES ('society', 'Society') RETURNING id");
  const { rows: [p] } = await db.query("INSERT INTO sports.products (category_id, slug, name, published_at) VALUES ($1, 'chuteira-teste', 'Chuteira Teste', now()) RETURNING id", [cat.id]);
  for (const [sku, tam, ilimitado, saldo] of [['T-40', '40', false, 2], ['T-41', '41', false, 0], ['T-42', '42', true, 0]]) {
    const { rows: [v] } = await db.query('INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock) VALUES ($1, $2, $3, $4, 29990, $5) RETURNING id', [p.id, sku, tam, 'Preta', ilimitado]);
    await db.query('INSERT INTO sports.inventory (variant_id, on_hand) VALUES ($1, $2)', [v.id, saldo]);
  }
  return db;
}
async function como(db, role, fn) {
  const admin = randomUUID();
  await db.query('INSERT INTO sports.admins (subject_id, role) VALUES ($1, $2)', [admin, role]);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [admin]);
  await db.exec('set role authenticated');
  try { return await fn(admin); } finally { await db.exec('reset role'); }
}
const rpc = async (db, fn, acao, dados) => (await db.query(`SELECT public.${fn}($1, $2::jsonb) r`, [acao, JSON.stringify(dados)])).rows[0].r;
const cliente = { nome: 'Ana Souza', telefone: '(11) 91234-5678', email: '', cep: '01001-000', rua: 'Rua das Flores', numero: '120', complemento: '', bairro: 'Centro', cidade: 'São Paulo', uf: 'SP' };

test('sc_pedido_manual: paid order with stock, payment, customer, attribution and audit', async (t) => {
  const db = await setup(t);
  const { variantes, r } = await como(db, 'atendimento', async () => ({
    variantes: await rpc(db, 'sc_pedido_manual', 'variantes', { slug: 'chuteira-teste' }),
    r: await rpc(db, 'sc_pedido_manual', 'criar', { cliente, forma: 'pix', frete_centavos: 1500, desconto_centavos: 1000,
      itens: [{ sku: 'T-40', quantidade: 2, preco_centavos: 25000 }, { sku: 'T-42', quantidade: 1, preco_centavos: 29990 }] }),
  }));
  assert.deepEqual(variantes.map((v) => [v.tamanho, v.disponivel, v.ilimitado]), [['40', 2, false], ['41', 0, false], ['42', null, true]]);
  const { rows: [o] } = await db.query('SELECT status, subtotal_cents, discount_cents, shipping_cents, total_cents, customer_id FROM sports.orders WHERE order_number = $1', [r.numero]);
  assert.deepEqual({ ...o, customer_id: Boolean(o.customer_id) }, { status: 'confirmed', subtotal_cents: 79990, discount_cents: 1000, shipping_cents: 1500, total_cents: 80490, customer_id: true });
  const { rows: [pay] } = await db.query("SELECT provider, status, amount_cents, paid_at IS NOT NULL pago FROM sports.payments WHERE order_id = $1", [r.id]);
  assert.deepEqual(pay, { provider: 'manual', status: 'paid', amount_cents: 80490, pago: true });
  const { rows: estoque } = await db.query("SELECT v.sku, i.on_hand FROM sports.inventory i JOIN sports.variants v ON v.id = i.variant_id ORDER BY v.sku");
  assert.deepEqual(estoque.map((e) => [e.sku, e.on_hand]), [['T-40', 0], ['T-41', 0], ['T-42', 0]]);
  const { rows: [d] } = await db.query('SELECT buyer_phone, postal_code FROM sports.order_private_details WHERE order_id = $1', [r.id]);
  assert.deepEqual(d, { buyer_phone: '11912345678', postal_code: '01001000' });
  const { rows: [a] } = await db.query('SELECT utm_source, utm_campaign FROM sports.order_attribution WHERE order_id = $1', [r.id]);
  assert.deepEqual(a, { utm_source: 'whatsapp', utm_campaign: 'venda-whatsapp' });
  assert.equal((await db.query("SELECT count(*)::int n FROM sports.admin_audit WHERE action = 'pedido_manual' AND entity_id = $1", [r.numero])).rows[0].n, 1);

  // Mesmo celular, sem e-mail: reaproveita o cliente.
  const r2 = await como(db, 'gerente', () => rpc(db, 'sc_pedido_manual', 'criar', { cliente, forma: 'dinheiro', itens: [{ sku: 'T-42', quantidade: 1, preco_centavos: 29990 }] }));
  const { rows: clientes } = await db.query('SELECT DISTINCT customer_id FROM sports.orders WHERE order_number IN ($1, $2)', [r.numero, r2.numero]);
  assert.equal(clientes.length, 1);
});

test('sc_pedido_manual: refuses missing stock, bad data and other profiles', async (t) => {
  const db = await setup(t);
  await assert.rejects(como(db, 'store_admin', () => rpc(db, 'sc_pedido_manual', 'criar', { cliente, forma: 'pix', itens: [{ sku: 'T-41', quantidade: 1, preco_centavos: 100 }] })), /saldo/);
  await assert.rejects(como(db, 'store_admin', () => rpc(db, 'sc_pedido_manual', 'criar', { cliente: { ...cliente, telefone: '123' }, forma: 'pix', itens: [{ sku: 'T-42', quantidade: 1, preco_centavos: 100 }] })), /celular/);
  await assert.rejects(como(db, 'store_admin', () => rpc(db, 'sc_pedido_manual', 'criar', { cliente, forma: 'pix', desconto_centavos: 500, itens: [{ sku: 'T-42', quantidade: 1, preco_centavos: 100 }] })), /desconto/);
  await assert.rejects(como(db, 'marketing', () => rpc(db, 'sc_pedido_manual', 'variantes', { slug: 'chuteira-teste' })), /permission|privilege/i);
  assert.equal((await db.query('SELECT count(*)::int n FROM sports.orders')).rows[0].n, 0);
});

test('CPF: encrypted at rest, readable only by allowed panel profiles, audited', async (t) => {
  const db = await setup(t);
  const key = cpfKey({ CPF_ENCRYPTION_KEY: 'x'.repeat(40) });
  assert.ok(Buffer.isBuffer(key));
  assert.deepEqual(cpfKey({ CPF_ENCRYPTION_KEY: 'curta' }), { error: 'CPF_ENCRYPTION_KEY precisa de 32+ caracteres' });
  const c = encryptCpf('529.982.247-25', key);
  assert.ok(!c.toString('latin1').includes('52998224725'));
  assert.equal(decryptCpf(c, key), '52998224725');
  assert.throws(() => decryptCpf(c, cpfKey({ CPF_ENCRYPTION_KEY: 'y'.repeat(40) })));

  const r = await como(db, 'atendimento', () => rpc(db, 'sc_pedido_manual', 'criar', { cliente, forma: 'pix', itens: [{ sku: 'T-42', quantidade: 1, preco_centavos: 29990 }] }));
  const tokens = {};
  for (const role of ['atendimento', 'marketing']) {
    const id = randomUUID(); tokens[role] = 'tok-' + role + '-xxxxxxxx';
    await db.query('INSERT INTO sports.admins (subject_id, role) VALUES ($1, $2)', [id, role]);
    tokens[tokens[role]] = id;
  }
  const auth = { getUser: async (tk) => (tokens[tk] ? { data: { user: { id: tokens[tk] } } } : { error: new Error('x') }) };
  const app = express();
  app.use(createPainelRoutes({ db, auth, express, cpfKey: key, panelOrigins: ['https://painel.test'] }));
  const server = app.listen(0);
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/api/painel/cpf`;
  const post = async (tk, body) => { const res = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json', Origin: 'https://painel.test' }, body: JSON.stringify(body) }); return [res.status, await res.json(), res.headers.get('access-control-allow-origin')]; };

  assert.deepEqual((await post(tokens.atendimento, { acao: 'ver', numero: r.numero })).slice(0, 2), [200, { ok: true, cpf: null, mensagem: 'CPF não registrado neste pedido.' }]);
  assert.equal((await post(tokens.atendimento, { acao: 'salvar', numero: r.numero, cpf: '111.111.111-11' }))[0], 400);
  assert.equal((await post(tokens.atendimento, { acao: 'salvar', numero: r.numero, cpf: '529.982.247-25' }))[0], 200);
  const { rows: [d] } = await db.query('SELECT cpf_ciphertext FROM sports.order_private_details WHERE order_id = $1', [r.id]);
  assert.ok(d.cpf_ciphertext && !Buffer.from(d.cpf_ciphertext).toString('latin1').includes('52998224725'));
  const [st, body, cors] = await post(tokens.atendimento, { acao: 'ver', numero: r.numero });
  assert.deepEqual([st, body.cpf, cors], [200, '529.982.247-25', 'https://painel.test']);
  assert.equal((await post(tokens.marketing, { acao: 'ver', numero: r.numero }))[0], 403);
  assert.equal((await post('invalido-xxxxxxxx', { acao: 'ver', numero: r.numero }))[0], 401);
  const { rows: audit } = await db.query("SELECT action FROM sports.admin_audit WHERE action IN ('salvar_cpf', 'ver_cpf') ORDER BY id");
  assert.deepEqual(audit.map((a) => a.action), ['salvar_cpf', 'ver_cpf']);
});

test('WhatsApp: template request shape, phone format and config', async () => {
  assert.equal(telefoneWhatsapp('(11) 91234-5678'), '+5511912345678');
  assert.equal(telefoneWhatsapp('5511912345678'), '+5511912345678');
  assert.equal(telefoneWhatsapp('1234'), null);
  assert.equal(whatsappCloudConfig({}), null);
  assert.deepEqual(whatsappCloudConfig({ WHATSAPP_CLOUD_TOKEN: 'x' }), { error: 'falta WHATSAPP_PHONE_NUMBER_ID' });
  let pedido;
  const client = createWhatsAppCloudClient({ token: 'TK', phoneNumberId: '1065403522', fetchImpl: async (url, o) => { pedido = { url, o }; return new Response(JSON.stringify({ messages: [{ id: 'wamid.ABC' }] }), { status: 200 }); } });
  assert.deepEqual(await client.sendTemplate({ to: '+5511912345678', name: 'pagamento_confirmado', params: ['Ana', '7', 'R$ 10,00'] }), { messageId: 'wamid.ABC' });
  assert.equal(pedido.url, 'https://graph.facebook.com/v27.0/1065403522/messages');
  assert.equal(pedido.o.headers.Authorization, 'Bearer TK');
  assert.deepEqual(JSON.parse(pedido.o.body), { messaging_product: 'whatsapp', recipient_type: 'individual', to: '+5511912345678', type: 'template',
    template: { name: 'pagamento_confirmado', language: { code: 'pt_BR' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ana' }, { type: 'text', text: '7' }, { type: 'text', text: 'R$ 10,00' }] }] } });
  const ruim = createWhatsAppCloudClient({ token: 'TK', phoneNumberId: '1065403522', fetchImpl: async () => new Response(JSON.stringify({ error: { code: 132001, message: 'x' } }), { status: 404 }) });
  await assert.rejects(ruim.sendTemplate({ to: '+5511912345678', name: 'x' }), (e) => e.code === 'meta_132001');
  const s = integrationStatus({ env: {}, checkout: { error: 'x' }, whatsapp: { phoneNumberId: '1065403522' }, cpf: null });
  assert.equal(s.itens.find((i) => i.id === 'whatsapp_api').estado, 'ligado');
  assert.equal(s.itens.find((i) => i.id === 'cpf').estado, 'desligado');
});

test('WhatsApp: payment confirmation sent once, only when switched on in the panel', async (t) => {
  const db = await setup(t);
  const r = await como(db, 'atendimento', () => rpc(db, 'sc_pedido_manual', 'criar', { cliente, forma: 'pix', itens: [{ sku: 'T-42', quantidade: 1, preco_centavos: 29990 }] }));
  const enviados = [];
  let falhar = false;
  const client = { sendTemplate: async (m) => { if (falhar) { const e = new Error('x'); e.code = 'meta_132001'; throw e; } enviados.push(m); return { messageId: 'wamid.1' }; } };
  const avisar = createPaymentWhatsApp({ db, client, log: () => {} });

  assert.equal(await avisar(r.id), 'desligado');
  await assert.rejects(como(db, 'store_admin', () => rpc(db, 'sc_whatsapp_confirmacao', 'salvar', { ligado: true, modelo: '' })), /modelo/);
  await assert.rejects(como(db, 'atendimento', () => rpc(db, 'sc_whatsapp_confirmacao', 'ver', {})), /permission|privilege/i);
  await como(db, 'store_admin', () => rpc(db, 'sc_whatsapp_confirmacao', 'salvar', { ligado: true, modelo: 'Pagamento_Confirmado', idioma: 'pt_BR' }));
  assert.equal(await avisar(r.id), 'sent');
  assert.equal(await avisar(r.id), 'duplicado');
  assert.deepEqual(enviados, [{ to: '+5511912345678', name: 'pagamento_confirmado', language: 'pt_BR', params: ['Ana', r.numero, 'R$ 299,90'] }]);

  const r2 = await como(db, 'atendimento', () => rpc(db, 'sc_pedido_manual', 'criar', { cliente, forma: 'pix', itens: [{ sku: 'T-42', quantidade: 1, preco_centavos: 29990 }] }));
  falhar = true;
  assert.equal(await avisar(r2.id), 'failed');
  const tela = await como(db, 'gerente', () => rpc(db, 'sc_whatsapp_confirmacao', 'ver', {}));
  assert.equal(tela.ligado, true);
  assert.deepEqual(tela.envios.map((e) => [e.numero, e.estado, e.motivo]), [[r2.numero, 'failed', 'meta_132001'], [r.numero, 'sent', null]]);
});
