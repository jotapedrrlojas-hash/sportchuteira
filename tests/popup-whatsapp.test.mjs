// Pop-up "Ganhe 15% OFF" (migração 032): WhatsApp validado no servidor, sem duplicar, primeira visita, cupom guardado
// no navegador e painel "Leads WhatsApp" (quem já comprou com o mesmo celular).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createLeads, normalizeWhatsapp, parsePopupLead } from '../server/leads.mjs';
import { whatsPopup, pageLayout } from '../server/store-markup.mjs';

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Safari/604.1';

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  const files = (await readdir(dir)).filter((s) => s.endsWith('.sql')).sort();
  for (const n of files) await db.exec(await readFile(new URL(n, dir), 'utf8'));
  await db.exec(await readFile(new URL(files.find((f) => f.startsWith('032_')), dir), 'utf8')); // pode repetir
  const app = express().use(createLeads({ db, log: () => {} }).router);
  const s = app.listen(0); t.after(() => s.close());
  const base = `http://127.0.0.1:${s.address().port}`;
  const post = (body, headers = {}) => fetch(base + '/leads/whatsapp', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': UA, 'Sec-Fetch-Site': 'same-origin', ...headers },
    body: new URLSearchParams(body).toString() });
  return { db, post };
}

test('WhatsApp do pop-up: máscara BR, 10–11 dígitos, 55 + DDD', () => {
  assert.equal(normalizeWhatsapp('(11) 91234-5678'), '5511912345678');
  assert.equal(normalizeWhatsapp('(21) 3456-7890'), '552134567890');
  assert.equal(normalizeWhatsapp('+55 11 91234-5678'), '5511912345678');
  for (const bad of ['', '1234', '(01) 91234-5678', '119123456789', 'abc']) assert.equal(normalizeWhatsapp(bad), undefined, bad);
  const v = parsePopupLead({ whatsapp: '11912345678', pagina: '//evil.example', utm_source: 'TikTok', utm_campaign: 'Black', ttclid: 'E.C.P.abc-123', utm_content: 'x'.repeat(300) });
  assert.equal(v.lead.pagina, '/');
  assert.deepEqual(v.lead.utm, { source: 'tiktok', medium: null, campaign: 'black', content: 'x'.repeat(100), term: null });
  assert.equal(v.lead.ttclid, 'E.C.P.abc-123');
  assert.equal(parsePopupLead({ whatsapp: '11912345678', ttclid: 'abc$%{}' }).lead.ttclid, null);
  assert.equal(parsePopupLead({ whatsapp: '11912345678', site: 'spam' }).bot, true);
});

test('POST /leads/whatsapp grava, não duplica, guarda a 1ª visita e o cupom', async (t) => {
  const { db, post } = await setup(t);
  let r = await post({ whatsapp: '(11) 91234-5678', pagina: '/produto/x', utm_source: 'tiktok', utm_medium: 'cpc', utm_campaign: 'lancamento', ttclid: 'abc123' });
  assert.equal(r.status, 201);
  assert.deepEqual(await r.json(), { ok: true, cupom: 'BEMVINDO15', percentual: 15, minimo_centavos: 10000 });
  assert.match(r.headers.get('set-cookie'), /^sc_cupom=BEMVINDO15; Max-Age=2592000; Path=\/; SameSite=Lax/);

  // Mesmo número de novo, com outra campanha: não duplica e mantém a da primeira visita.
  r = await post({ whatsapp: '11 912345678', pagina: '/catalogo', utm_source: 'meta', utm_campaign: 'outra' });
  assert.equal(r.status, 201);
  const { rows } = await db.query('SELECT whatsapp, origem, pagina, utm_source, utm_medium, utm_campaign, ttclid, user_agent, cadastros, popup_em IS NOT NULL AS popup FROM sports.leads');
  assert.equal(rows.length, 1);
  assert.deepEqual({ ...rows[0], user_agent: rows[0].user_agent.slice(0, 11) }, { whatsapp: '5511912345678', origem: 'popup', pagina: '/produto/x', utm_source: 'tiktok', utm_medium: 'cpc',
    utm_campaign: 'lancamento', ttclid: 'abc123', user_agent: 'Mozilla/5.0', cadastros: 2, popup: true });

  // Sem UTM da 1ª visita: usa o cookie de campanha da loja (último clique).
  await post({ whatsapp: '21987654321' }, { Cookie: 'sc_utm=google|cpc|busca-society||' });
  const { rows: [g] } = await db.query("SELECT utm_source, utm_campaign FROM sports.leads WHERE whatsapp = '5521987654321'");
  assert.deepEqual(g, { utm_source: 'google', utm_campaign: 'busca-society' });

  // Validação no servidor, robô, outro site.
  assert.equal((await post({ whatsapp: '1234' })).status, 400);
  assert.equal((await post({ whatsapp: '11912340000' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  const bot = await post({ whatsapp: '11912340000', site: 'http://spam' });
  assert.equal(bot.status, 200);
  assert.equal((await db.query("SELECT count(*)::int n FROM sports.leads WHERE whatsapp = '5511912340000'")).rows[0].n, 0);

  // Cupom já existente no painel não é alterado pela migração.
  await db.exec("UPDATE sports.coupons SET value = 20 WHERE code = 'BEMVINDO15'");
  await db.exec(await readFile(new URL('../db/migrations/032_popup_whatsapp.sql', import.meta.url), 'utf8'));
  assert.equal((await db.query("SELECT value FROM sports.coupons WHERE code = 'BEMVINDO15'")).rows[0].value, 20);
  // Cupom desativado: o lead é gravado, mas nenhum cupom é guardado.
  await db.exec("UPDATE sports.coupons SET active = false WHERE code = 'BEMVINDO15'");
  r = await post({ whatsapp: '31988887777' });
  assert.equal((await r.json()).cupom, null);
  assert.equal(r.headers.get('set-cookie'), null);
});

test('limite de tentativas por IP', async (t) => {
  const { post } = await setup(t);
  let last;
  for (let i = 0; i < 10; i++) last = await post({ whatsapp: '119' + String(10000000 + i) });
  assert.equal(last.status, 429);
});

test('painel Leads WhatsApp: comprou?, filtro "não compraram", perfis', async (t) => {
  const { db, post } = await setup(t);
  await post({ whatsapp: '11912345678' });
  await post({ whatsapp: '21987654321' });
  const marketing = randomUUID(); const estoque = randomUUID();
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'marketing'), ($2, 'estoque')", [marketing, estoque]);
  // Pedido pago com o celular 11 91234-5678 (o checkout grava sem o 55).
  const { rows: [o] } = await db.query("INSERT INTO sports.orders (status, subtotal_cents, shipping_cents) VALUES ('confirmed', 10000, 0) RETURNING id");
  {
    await db.query(`INSERT INTO sports.order_private_details (order_id, buyer_name, buyer_email, buyer_phone, postal_code, street, street_number, neighborhood, city, state)
      VALUES ($1, 'Ana', 'a@b.com', '11912345678', '01001000', 'Rua', '1', 'Sé', 'São Paulo', 'SP')`, [o.id]);
    await db.query("INSERT INTO sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, expires_at, paid_at) VALUES ($1, 'vizzionpay', 'ch1', $2, 10000, 'paid', now() + interval '1 hour', now())", [o.id, randomUUID()]);
  }
  const rpc = async (who, dados) => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [who]);
    await db.exec('set role authenticated');
    try { return (await db.query('select public.sc_leads_whatsapp($1, $2::jsonb) r', ['listar', JSON.stringify(dados)])).rows[0].r; } finally { await db.exec('reset role'); }
  };
  await assert.rejects(rpc(estoque, {}), { code: '42501' });
  const todos = await rpc(marketing, { filtro: 'todos' });
  assert.equal(todos.total, 2);
  assert.deepEqual(todos.leads.map((l) => l.whatsapp), ['5521987654321', '5511912345678'], 'mais recentes primeiro');
  {
    assert.equal(todos.compraram, 1);
    assert.deepEqual((await rpc(marketing, { filtro: 'nao_compraram' })).leads.map((l) => l.whatsapp), ['5521987654321']);
    assert.deepEqual((await rpc(marketing, { filtro: 'compraram' })).leads.map((l) => l.whatsapp), ['5511912345678']);
  }
  assert.deepEqual((await rpc(marketing, { busca: '(21) 98765' })).leads.map((l) => l.whatsapp), ['5521987654321']);
  await assert.rejects(rpc(marketing, { filtro: 'x' }), /Filtro/);
  const painel = await readFile(new URL('../admin-web/leads-whatsapp.js', import.meta.url), 'utf8');
  assert.ok(painel.includes("'Oi! Vi que você se interessou pelas nossas chuteiras 😊 Seu cupom de 15% (BEMVINDO15) já está ativo. Posso te ajudar a escolher o modelo?'"));
  assert.ok(painel.includes("'https://wa.me/'") && painel.includes('encodeURIComponent(MENSAGEM)'));
});

test('pop-up: textos pedidos, só nas páginas da loja (nunca na finalização)', () => {
  const html = whatsPopup();
  for (const text of ['Ganhe 15% OFF na sua primeira compra', 'Deixe seu WhatsApp e o desconto é aplicado automaticamente', 'Quero meu desconto', 'action="/leads/whatsapp"', 'aria-label="Fechar"']) assert.ok(html.includes(text), text);
  assert.match(pageLayout({ title: 'x', body: '' }), /data-wpop/);
  assert.doesNotMatch(pageLayout({ title: 'x', body: '', minimal: true }), /data-wpop/, 'checkout (layout mínimo) sem pop-up');
  assert.doesNotMatch(pageLayout({ title: 'x', body: '', preview: true }), /data-wpop/);
});
