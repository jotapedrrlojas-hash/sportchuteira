// Área do cliente nova (migração 080): cadastro sem compra, favoritos, endereços, solicitações, recompra, retomada do pagamento,
// módulos do painel e isolamento por conta e por loja. Google e Gmail são falsos: nenhum e-mail sai daqui, nenhuma cobrança é criada.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createStorefront } from '../server/storefront.mjs';
import { createLojaCheckout } from '../server/loja-checkout.mjs';
import { createContaCliente } from '../server/conta-cliente.mjs';
import { previsaoEntrega } from '../server/previsao-entrega.mjs';
import { limparConta, moduloLigado } from '../admin-web/conta-textos.mjs';
import { createGmail } from '../server/gmail.mjs';
import { configurarLimiteBanco } from '../server/limite-banco.mjs';
import { createGmailFalso } from '../scripts/gmail-falso.mjs';

const ORIGEM = 'https://loja.example.test', ANA = 'ana@example.test', BIA = 'bia@example.test', NOVO = 'novo@example.test';
const ADMIN = randomUUID();
const db = new PGlite(), falso = createGmailFalso(), tarefas = [], servidores = [], logs = [];
const gmail = createGmail({ clientId: 'x.apps.googleusercontent.com', clientSecret: 'segredo-do-cliente-oauth-falso', redirectUri: ORIGEM + '/cb', fetchImpl: falso.fetchImpl });
const pasta = (p) => new URL('../db/' + p, import.meta.url);
const consulta = async (sql, v) => (await db.query(sql, v)).rows;
let base, ip = 0;

const subir = async (opcoes = {}) => {
  const app = express();
  app.set('trust proxy', 1);
  const conta = createContaCliente({ db, gmail, origem: ORIGEM, segundoPlano: (p) => tarefas.push(p), log: (...a) => logs.push(a.join(' ')), ...opcoes });
  app.use(createStorefront({ db, conta, checkout: (o) => createLojaCheckout({ db, gateways: {}, origin: ORIGEM, log: () => {}, ...o }) }));
  const s = await new Promise((ok) => { const x = app.listen(0, '127.0.0.1', () => ok(x)); });
  servidores.push(s);
  return `http://127.0.0.1:${s.address().port}`;
};
const navegador = (url = base) => {
  const jar = new Map(), meuIp = `203.0.113.${++ip % 250}`;
  const pedir = async (caminho, { method = 'GET', body, tipo, headers = {} } = {}) => {
    const res = await fetch(url + caminho, { method, redirect: 'manual', body, headers: { 'X-Forwarded-For': meuIp, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(tipo ? { 'content-type': tipo, origin: ORIGEM } : {}), ...headers } });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v); }
    return { status: res.status, local: res.headers.get('location'), html: await res.text() };
  };
  return { jar, ir: (c, form, headers) => pedir(c, form ? { method: 'POST', body: new URLSearchParams(form).toString(), tipo: 'application/x-www-form-urlencoded', headers } : { headers }),
    json: async (c, dados, headers) => { const r = await pedir(c, dados ? { method: 'POST', body: JSON.stringify(dados), tipo: 'application/json', headers } : { headers }); return { ...r, d: /^\{/.test(r.html) ? JSON.parse(r.html) : null }; } };
};
const emails = async () => { await Promise.all(tarefas.splice(0)); return falso.estado.mensagens; };
const entrar = async (email, n = navegador()) => {
  await n.ir('/minha-conta/codigo', { email });
  const m = (await emails()).at(-1);
  assert.equal(m?.para, email);
  assert.equal((await n.ir('/minha-conta/entrar', { codigo: /é: (\d{6})/.exec(m.texto)[1] })).status, 303);
  return n;
};
/** Chama uma função do painel como um administrador com o perfil dado. */
const painel = (perfil, fn, acao, dados = {}) => db.transaction(async (tx) => {
  await tx.query('UPDATE sports.admins SET role = $2::text::sports.admin_role WHERE subject_id = $1', [ADMIN, perfil]);
  await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [ADMIN]);
  await tx.query('SET LOCAL ROLE authenticated');
  return (await tx.query(`SELECT public.${fn}($1, $2) r`, [acao, JSON.stringify(dados)])).rows[0].r;
});
const criarPedido = async ({ email, status = 'confirmed', pag = 'paid', sku = 'SKU-41', loja = 'sportschuteiras' }) => {
  const [o] = await consulta('INSERT INTO sports.orders (status, subtotal_cents, shipping_cents, loja) VALUES ($1, 29990, 0, $2) RETURNING id, order_number::text AS numero, total_cents', [status, loja]);
  await db.query(`INSERT INTO sports.order_items (order_id, variant_id, sku_snapshot, product_snapshot, size_snapshot, color_snapshot, quantity, unit_price_cents)
    SELECT $1, id, sku, 'Chuteira do pedido', size_label, 'Preta', 1, 29990 FROM sports.variants WHERE sku = $2`, [o.id, sku]);
  await db.query(`INSERT INTO sports.order_private_details (order_id, buyer_name, buyer_email, buyer_phone, postal_code, street, street_number, neighborhood, city, state)
    VALUES ($1, 'Cliente Souza', $2, '11912345678', '01001000', 'Rua da Compra', '10', 'Sé', 'São Paulo', 'SP')`, [o.id, email]);
  await db.query(`INSERT INTO sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, expires_at, method, pix_code, paid_at)
    VALUES ($1, 'mercadopago', $2, gen_random_uuid(), $3, $4::text::sports.payment_status, now() + interval '20 minutes', 'pix', '00020126PIXDOPEDIDO', CASE WHEN $4::text = 'paid' THEN now() END)`, [o.id, 'c-' + o.id, o.total_cents, pag]);
  await db.query("INSERT INTO sports.order_assembly_requests (checkout_scope, request_key, request_spec, order_id, reservation_expires_at) VALUES ($1, $2, '{}', $3, now() + interval '20 minutes')", [randomUUID(), randomUUID(), o.id]);
  await db.query('SELECT sports.salvar_cliente_do_pedido($1)', [o.id]);
  return o;
};
const DADOS = { nome: 'Ana Lima', telefone: '(21) 98888-7777', cep: '20040-002', rua: 'Rua Nova', numero: '5', complemento: '', bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'RJ' };

before(async () => {
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to authenticated;");
  for (const nome of (await readdir(pasta('migrations/'))).filter((s) => s.endsWith('.sql')).sort()) await db.exec(await readFile(pasta('migrations/' + nome), 'utf8'));
  await db.exec(await readFile(pasta('checkout-supabase.sql'), 'utf8'));
  await db.exec(`INSERT INTO sports.categories (slug, name) VALUES ('campo', 'Campo') ON CONFLICT (slug) DO NOTHING;
    INSERT INTO sports.products (category_id, slug, name, published_at) SELECT id, s, 'Chuteira ' || s, CASE WHEN s <> 'oculta' THEN now() - interval '1 day' END FROM sports.categories, unnest(array['um', 'dois', 'oculta']) s WHERE slug = 'campo';
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock)
      SELECT id, CASE slug WHEN 'um' THEN 'SKU-41' WHEN 'dois' THEN 'SKU-42' ELSE 'SKU-OCULTA' END, '41', 'Preta', 29990, true FROM sports.products WHERE slug IN ('um', 'dois', 'oculta');`);
  await db.query("INSERT INTO sports.admins (subject_id, role, active) VALUES ($1, 'superadmin', true)", [ADMIN]);
  configurarLimiteBanco(db);
  base = await subir();
});
after(async () => { configurarLimiteBanco(null); for (const s of servidores) s.close(); await db.close(); });
beforeEach(async () => {
  await Promise.all(tarefas.splice(0));
  await db.exec(`DELETE FROM sports.conta_codigos; DELETE FROM sports.conta_sessoes; DELETE FROM sports.conta_perfis; DELETE FROM sports.conta_enderecos; DELETE FROM sports.conta_favoritos;
    DELETE FROM sports.chamados; DELETE FROM sports.rate_limits; DELETE FROM sports.gmail_conexao; DELETE FROM sports.email_aceites; DELETE FROM sports.email_descadastros;
    UPDATE sports.home_settings SET published = coalesce(published, '{}') - 'account_page';`);
  await db.query("INSERT INTO sports.gmail_conexao (token_cifrado, situacao, conectado_em) VALUES ($1, 'conectado', now())", [gmail.cifrar('refresh-falso-123')]);
  Object.assign(falso.estado, { mensagens: [], chamadas: [], proximo: null, refresh: null });
  logs.length = 0;
});

test('cadastro antes da primeira compra: conta vazia, sem aceite de ofertas; a compra feita depois aparece', async () => {
  const n = await entrar(NOVO);
  const r = await n.ir('/minha-conta');
  assert.equal(r.status, 200);
  assert.match(r.html, /\/catalogo/);
  assert.match((await n.ir('/minha-conta/pedidos')).html, /conta-vazio/);
  assert.deepEqual(await consulta('SELECT loja, email FROM sports.conta_perfis'), [{ loja: 'sportschuteiras', email: NOVO }]);
  assert.equal((await consulta('SELECT 1 FROM sports.email_aceites')).length, 0, 'cadastro não é consentimento de marketing');
  assert.match((await n.ir('/minha-conta/configuracoes')).html, /name="ofertas"(?![^>]*checked)/);
  assert.equal((await n.ir('/minha-conta/perfil', { nome: 'Novo Cliente', telefone: '(11) 98888-7777' })).status, 303);
  assert.match((await n.ir('/minha-conta')).html, /Olá, Novo!/);
  const o = await criarPedido({ email: ' NOVO@example.test' });
  assert.match((await n.ir('/minha-conta/pedidos')).html, new RegExp('nº ' + o.numero + '|#' + o.numero));
  // Volta a entrar: continua um cadastro só.
  await entrar(NOVO);
  assert.equal((await consulta('SELECT 1 FROM sports.conta_perfis')).length, 1);
});

test('cadastro: cota diária própria não bloqueia quem já é cliente; desligado no painel, e-mail novo não recebe código', async () => {
  await criarPedido({ email: ANA });
  const url = await subir({ limites: { novosDia: 1 } });
  await navegador(url).ir('/minha-conta/codigo', { email: 'a1@example.test' });
  await emails();
  await navegador(url).ir('/minha-conta/codigo', { email: 'a2@example.test' });
  await emails();
  await navegador(url).ir('/minha-conta/codigo', { email: ANA });
  assert.deepEqual((await emails()).map((m) => m.para), ['a1@example.test', ANA]);
  falso.estado.mensagens = [];
  await db.exec(`UPDATE sports.home_settings SET published = coalesce(published, '{}') || '{"account_page": {"off": ["cadastro"]}}'`);
  const fechada = await subir();
  assert.equal((await navegador(fechada).ir('/minha-conta/codigo', { email: 'a3@example.test' })).status, 303);
  assert.equal((await emails()).length, 0);
});

test('código: reenvio espera, mantém o e-mail e permite corrigir', async () => {
  const n = navegador();
  await n.ir('/minha-conta/codigo', { email: 'errado@example.test' });
  const tela = (await n.ir('/minha-conta')).html;
  assert.match(tela, /errado@example\.test/);
  assert.match(tela, /autocomplete="one-time-code"/);
  assert.match(tela, /inputmode="numeric"/);
  assert.equal((await n.ir('/minha-conta/codigo', { reenviar: '1' })).status, 429, 'cedo demais');
  assert.equal((await emails()).length, 1);
  assert.match((await n.ir('/minha-conta?novo=1')).html, /value="errado@example\.test"/);
  const rapido = await subir({ reenvioSegundos: 0 });
  const m = navegador(rapido);
  await m.ir('/minha-conta/codigo', { email: NOVO });
  assert.equal((await m.ir('/minha-conta/codigo', { reenviar: '1' })).local, '/minha-conta?reenviado=1');
  assert.deepEqual((await emails()).slice(-2).map((x) => x.para), [NOVO, NOVO]);
  // Só vale o código mais recente deste navegador.
  const [primeiro, segundo] = falso.estado.mensagens.slice(-2).map((x) => /é: (\d{6})/.exec(x.texto)[1]);
  if (primeiro !== segundo) assert.equal((await m.ir('/minha-conta/entrar', { codigo: primeiro })).status, 422);
  assert.equal((await m.ir('/minha-conta/entrar', { codigo: segundo })).status, 303);
});

test('favoritos: iguais em outro aparelho, separados por conta, só com sessão e da própria loja', async () => {
  const [a, b] = [await entrar(ANA), await entrar(BIA)].map((n) => n);
  assert.equal((await navegador().json('/minha-conta/favoritos.json')).status, 401);
  assert.equal((await a.json('/minha-conta/favoritos.json', { acao: 'adicionar', slugs: ['um'] }, { origin: 'https://golpe.example' })).status, 403);
  const r = await a.json('/minha-conta/favoritos.json', { acao: 'adicionar', slugs: ['um', 'dois', 'oculta', 'nao-existe', "x'; DROP"] });
  assert.deepEqual([...r.d.slugs].sort(), ['dois', 'um'], 'só produto publicado');
  const outro = await entrar(ANA);
  assert.deepEqual([...(await outro.json('/minha-conta/favoritos.json')).d.slugs].sort(), ['dois', 'um']);
  assert.match((await outro.ir('/minha-conta/favoritos')).html, /Chuteira um/);
  assert.deepEqual((await b.json('/minha-conta/favoritos.json')).d.slugs, []);
  assert.deepEqual((await outro.json('/minha-conta/favoritos.json', { acao: 'remover', slugs: ['um'] })).d.slugs, ['dois']);
  for (const corpo of [{ acao: 'adicionar', slugs: 'um' }, { acao: 'adicionar' }, { acao: 'x', slugs: [{}] }]) assert.equal((await outro.json('/minha-conta/favoritos.json', corpo)).status, 200);
});

test('endereços: um principal, limite, e ninguém lê, muda ou apaga o de outra conta', async () => {
  const a = await entrar(ANA), b = await entrar(BIA);
  await a.ir('/minha-conta/enderecos', DADOS);
  await a.ir('/minha-conta/enderecos', { ...DADOS, apelido: 'Trabalho', rua: 'Rua do Trabalho', principal: '1' });
  const linhas = () => consulta('SELECT id, rua, principal FROM sports.conta_enderecos ORDER BY criado_em');
  let [casa, trabalho] = await linhas();
  assert.deepEqual([casa.principal, trabalho.principal], [false, true]);
  for (const rota of ['', '/apagar', '/principal']) await b.ir(`/minha-conta/enderecos/${casa.id}${rota}`, { ...DADOS, rua: 'Invasão' });
  assert.equal((await b.ir('/minha-conta/enderecos/' + casa.id)).local, '/minha-conta/enderecos');
  assert.deepEqual(await linhas(), [casa, trabalho]);
  await a.ir(`/minha-conta/enderecos/${casa.id}`, { ...DADOS, rua: 'Rua Editada' });
  await a.ir(`/minha-conta/enderecos/${trabalho.id}/apagar`, { x: '1' });
  [casa] = await linhas();
  assert.deepEqual([casa.rua, casa.principal], ['Rua Editada', true], 'o que sobrou vira o principal');
  a.jar.set('sc_cart', 'SKU-41*1');
  assert.match((await a.ir('/finalizar')).html, /name="rua" value="Rua Editada"/);
  for (let i = 0; i < 9; i++) assert.equal((await a.ir('/minha-conta/enderecos', DADOS)).status, 303);
  assert.equal((await a.ir('/minha-conta/enderecos', DADOS)).status, 422, 'no máximo 10');
});

test('troca e devolução: ligada ao próprio pedido pago, sem duplicar; o painel responde e o cliente lê', async () => {
  const [pago, pendente, alheio] = [await criarPedido({ email: ANA, status: 'delivered' }), await criarPedido({ email: ANA, status: 'awaiting_payment', pag: 'pending' }), await criarPedido({ email: BIA })];
  const a = await entrar(ANA);
  const form = { tipo: 'troca', detalhes: 'Ficou apertada, <b>quero</b> o 42.' };
  for (const pedido of [alheio.numero, pendente.numero, '', '999999']) assert.equal((await a.ir('/minha-conta/trocas', { ...form, pedido })).status, 422, pedido);
  assert.equal((await consulta('SELECT 1 FROM sports.chamados')).length, 0);
  const url = await subir({ limites: { solicitar: 50 } });
  const n = navegador(url); n.jar.set('__Host-sc_conta', a.jar.get('__Host-sc_conta'));
  await db.exec('DELETE FROM sports.rate_limits');
  const r = await n.ir('/minha-conta/trocas', { ...form, pedido: pago.numero });
  assert.match(r.local, /ok=enviada&protocolo=\d+$/);
  assert.match((await n.ir('/minha-conta/trocas', { ...form, pedido: pago.numero })).local, /ok=repetida/);
  const chamados = await consulta('SELECT id::text, assunto, pedido_id, estado FROM sports.chamados');
  assert.equal(chamados.length, 1);
  assert.equal(chamados[0].pedido_id, pago.id);
  assert.doesNotMatch(chamados[0].assunto, /@|apertada/);
  let tela = (await n.ir('/minha-conta/pedido/' + pago.numero)).html;
  assert.match(tela, /Troca/);
  assert.doesNotMatch(tela, /<b>quero<\/b>/);
  // Painel
  const chamado = chamados[0].id;
  await assert.rejects(painel('estoque', 'sc_conta_clientes', 'solicitacao', { chamado }), /permission|privilege/i);
  assert.deepEqual((await painel('atendimento', 'sc_conta_clientes', 'solicitacoes', { chamados: [chamado, '1x'] })).map(String), [chamado]);
  assert.equal((await painel('atendimento', 'sc_conta_clientes', 'solicitacao', { chamado })).email, ANA);
  await painel('atendimento', 'sc_conta_clientes', 'responder', { chamado, resposta: 'Vamos enviar a etiqueta pelo WhatsApp.' });
  tela = (await n.ir('/minha-conta/trocas')).html;
  assert.match(tela, /Vamos enviar a etiqueta/);
  assert.match(tela, /Em atendimento/);
  const [{ id }] = await consulta('SELECT id FROM sports.customers WHERE email = $1', [ANA]);
  const ficha = await painel('gerente', 'sc_conta_clientes', 'cliente', { id });
  assert.equal(ficha.solicitacoes.length, 1);
  assert.ok(ficha.conta && ficha.historico.some((h) => h.tipo === 'solicitacao'));
  assert.ok((await consulta("SELECT 1 FROM sports.admin_audit WHERE action = 'responder_solicitacao'")).length >= 1);
  // A outra cliente não vê.
  assert.doesNotMatch((await (await entrar(BIA, navegador(url))).ir('/minha-conta/trocas')).html, /etiqueta|apertada/);
});

test('atendimento e limite de solicitações por conta', async () => {
  const a = await entrar(NOVO);
  assert.match((await a.ir('/minha-conta/atendimento', { detalhes: 'Quero ajuda para escolher o tamanho.' })).local, /ok=enviada/);
  for (let i = 0; i < 5; i++) await a.ir('/minha-conta/atendimento', { detalhes: 'curto' });
  assert.equal((await a.ir('/minha-conta/atendimento', { detalhes: 'Mais uma mensagem longa.' })).status, 429);
  assert.equal((await consulta('SELECT 1 FROM sports.chamados')).length, 1);
});

test('comprar novamente: preço e disponibilidade de agora; pedido de outra conta não', async () => {
  const [um, dois] = [await criarPedido({ email: ANA }), await criarPedido({ email: ANA, sku: 'SKU-42' })];
  const a = await entrar(ANA), b = await entrar(BIA);
  await db.exec("UPDATE sports.variants SET price_cents = 34990 WHERE sku = 'SKU-41'; UPDATE sports.products SET published_at = NULL WHERE slug = 'dois'");
  try {
    assert.match((await a.ir(`/minha-conta/pedido/${um.numero}/comprar-novamente`)).html, /349,90/);
    const r = await a.ir(`/minha-conta/pedido/${um.numero}/comprar-novamente`, { x: '1' });
    assert.equal(r.local, '/carrinho');
    assert.match((await a.ir('/carrinho')).html, /349,90/);
    assert.doesNotMatch((await a.ir('/carrinho')).html, /299,90/);
    const fora = navegador(); fora.jar.set('__Host-sc_conta', a.jar.get('__Host-sc_conta'));
    assert.match((await fora.ir(`/minha-conta/pedido/${dois.numero}/comprar-novamente`)).html, /conta-fora/);
    await fora.ir(`/minha-conta/pedido/${dois.numero}/comprar-novamente`, { x: '1' });
    assert.equal(fora.jar.has('sc_cart'), false, 'indisponível não entra no carrinho');
    assert.equal((await b.ir(`/minha-conta/pedido/${um.numero}/comprar-novamente`, { x: '1' })).status, 404);
    assert.equal(b.jar.has('sc_cart'), false);
  } finally { await db.exec("UPDATE sports.variants SET price_cents = 29990 WHERE sku = 'SKU-41'; UPDATE sports.products SET published_at = now() - interval '1 day' WHERE slug = 'dois'"); }
});

test('pagamento pendente: o dono logado retoma a mesma cobrança em outro aparelho; ninguém mais', async () => {
  const [pendente, pago] = [await criarPedido({ email: ANA, status: 'awaiting_payment', pag: 'pending' }), await criarPedido({ email: ANA })];
  const a = await entrar(ANA);
  const cobrancas = () => consulta('SELECT id, provider_charge_id, status FROM sports.payments ORDER BY id');
  const antes = await cobrancas();
  assert.match((await a.ir('/minha-conta/pedido/' + pendente.numero)).html, new RegExp('/pedido/' + pendente.id));
  const r = await a.ir('/pedido/' + pendente.id);
  assert.equal(r.status, 200);
  assert.match(r.html, /00020126PIXDOPEDIDO/);
  assert.deepEqual(await cobrancas(), antes, 'nenhuma cobrança nova');
  assert.equal((await a.ir('/pedido/' + pago.id)).local, '/minha-conta/pedido/' + pago.numero);
  assert.equal((await navegador().ir('/pedido/' + pendente.id)).status, 404);
  assert.equal((await (await entrar(BIA)).ir('/pedido/' + pendente.id)).status, 404);
  await a.ir('/minha-conta/sair', { x: '1' });
  assert.equal((await a.ir('/pedido/' + pendente.id)).status, 404, 'depois de sair, não abre mais');
});

test('linha do tempo só com o que aconteceu; previsão só com dado real', async () => {
  const feitas = async (n, o) => ((await n.ir('/minha-conta/pedido/' + o.numero)).html.split('class="conta-tempo"')[1]?.split('</ol>')[0].match(/is-feito/g) ?? []).length;
  const pedidos = [];
  for (const [status, pag] of [['awaiting_payment', 'pending'], ['confirmed', 'paid'], ['delivered', 'paid']]) pedidos.push(await criarPedido({ email: 'tempo@example.test', status, pag }));
  const n = await entrar('tempo@example.test');
  assert.equal(await feitas(n, pedidos[0]), 0);
  assert.equal(await feitas(n, pedidos[1]), 2, 'recebido e pago');
  assert.equal(await feitas(n, pedidos[2]), 6);
  assert.equal(previsaoEntrega({ shipment: null, pagoEm: null, frete: null }), null);
  assert.equal(previsaoEntrega({ shipment: null, pagoEm: '2026-03-02T12:00:00Z', frete: null }), null);
});

test('ofertas: escolha separada, com prova do texto; quem saiu pelo e-mail não é religado aqui', async () => {
  const a = await entrar(NOVO);
  await a.ir('/minha-conta/ofertas', { ofertas: '1' });
  const [prova] = await consulta('SELECT email, origem, texto FROM sports.email_aceites');
  assert.deepEqual([prova.email, prova.origem, prova.texto.length > 20], [NOVO, 'minha-conta', true]);
  await a.ir('/minha-conta/ofertas', { x: '1' });
  assert.deepEqual(await consulta('SELECT email, origem FROM sports.email_descadastros'), [{ email: NOVO, origem: 'conta' }]);
  await db.exec("UPDATE sports.email_descadastros SET origem = 'link'");
  await a.ir('/minha-conta/ofertas', { ofertas: '1' });
  assert.equal((await consulta('SELECT 1 FROM sports.email_descadastros')).length, 1);
});

test('excluir a conta: pede confirmação, apaga os dados salvos e mantém o pedido', async () => {
  const o = await criarPedido({ email: 'sair@example.test' });
  const a = await entrar('sair@example.test');
  await a.ir('/minha-conta/enderecos', DADOS);
  assert.equal((await a.ir('/minha-conta/excluir', { x: '1' })).status, 422);
  assert.equal((await a.ir('/minha-conta/excluir', { confirmo: '1' })).status, 303);
  for (const t of ['conta_perfis', 'conta_enderecos', 'conta_sessoes']) assert.equal((await consulta(`SELECT 1 FROM sports.${t} WHERE email = 'sair@example.test'`)).length, 0, t);
  assert.equal((await consulta('SELECT 1 FROM sports.orders WHERE id = $1', [o.id])).length, 1);
});

test('isolamento por loja: pedido, sessão e favoritos de outra marca não aparecem', async () => {
  const [daqui, deLa] = [await criarPedido({ email: 'duas@example.test' }), await criarPedido({ email: 'duas@example.test', loja: 'outra-marca' })];
  const outra = await subir({ loja: 'outra-marca' });
  const a = await entrar('duas@example.test'), b = await entrar('duas@example.test', navegador(outra));
  assert.equal((await a.ir('/minha-conta/pedido/' + deLa.numero)).status, 404);
  assert.equal((await b.ir('/minha-conta/pedido/' + daqui.numero)).status, 404);
  assert.equal((await b.ir('/minha-conta/pedido/' + deLa.numero)).status, 200);
  await a.json('/minha-conta/favoritos.json', { acao: 'adicionar', slugs: ['um'] });
  assert.deepEqual((await b.json('/minha-conta/favoritos.json')).d.slugs, []);
  const troca = navegador(outra); troca.jar.set('__Host-sc_conta', a.jar.get('__Host-sc_conta'));
  assert.equal((await troca.ir('/minha-conta/pedidos')).local, '/minha-conta', 'a sessão de uma marca não vale na outra');
  // O pedido pendente da outra marca também não abre pela página de pagamento desta.
  const pend = await criarPedido({ email: 'duas@example.test', loja: 'outra-marca', status: 'awaiting_payment', pag: 'pending' });
  assert.equal((await a.ir('/pedido/' + pend.id)).status, 404);
});

test('painel: rascunho não muda a loja, prévia mostra, publicar vale só para a área do cliente', async () => {
  const { revisao, publicado } = await painel('marketing', 'sc_home', 'obter');
  const r = await painel('marketing', 'sc_home', 'salvar_rascunho', { revisao, config: { ...(publicado ?? {}), account_page: { login_title: 'Título do painel <i>', off: ['cupons'] } } });
  assert.doesNotMatch((await navegador(await subir()).ir('/minha-conta')).html, /Título do painel/);
  const previa = await navegador().ir('/previa-conta/' + r.previa);
  assert.equal(previa.status, 200);
  assert.match(previa.html, /Título do painel &lt;i&gt;/);
  assert.equal((await navegador().ir('/previa-conta/' + randomUUID())).status, 404);
  await painel('marketing', 'sc_home', 'publicar_parte', { revisao: r.revisao, partes: ['account_page'] });
  const url = await subir();
  assert.match((await navegador(url).ir('/minha-conta')).html, /Título do painel/);
  const n = await entrar(NOVO, navegador(url));
  assert.doesNotMatch((await n.ir('/minha-conta')).html, /minha-conta\/cupons/);
  assert.equal((await n.ir('/minha-conta/cupons')).local, '/minha-conta');
  assert.deepEqual(limparConta({ login_title: ' x ', image: '../segredo', off: ['cupons', 'pedidos'], z: 1 }), { login_title: 'x', off: ['cupons'] });
  assert.equal(moduloLigado({}, 'favoritos'), true);
});

test('cupom guardado: só o que vale agora', async () => {
  const n = await entrar(NOVO);
  assert.equal((await n.ir('/minha-conta/cupons', { codigo: 'NAOEXISTE' })).status, 422);
  assert.equal(n.jar.has('sc_cupom'), false);
});

test('nenhuma tela da conta tem erro interno nem link quebrado', async () => {
  await criarPedido({ email: ANA });
  const n = await entrar(ANA);
  const vistos = new Set(), fila = ['/minha-conta'];
  while (fila.length) {
    const c = fila.pop();
    if (vistos.has(c)) continue;
    vistos.add(c);
    const r = await n.ir(c);
    assert.ok([200, 303].includes(r.status), `${c}: ${r.status}`);
    assert.doesNotMatch(r.html, /undefined|\[object|NaN/, c);
    for (const [, l] of r.html.matchAll(/href="(\/(?:minha-conta|rastrear|catalogo|favoritos)[^"#]*)"/g)) if (!vistos.has(l) && vistos.size + fila.length < 60) fila.push(l.replace(/&amp;/g, '&'));
  }
  assert.ok(vistos.size > 10);
  assert.deepEqual(logs, []);
});
