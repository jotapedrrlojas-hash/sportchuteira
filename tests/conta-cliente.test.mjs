// Conta do cliente (migração 074). Google e Gmail são falsos (scripts/gmail-falso.mjs): nenhum e-mail sai daqui.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createStorefront } from '../server/storefront.mjs';
import { createLojaCheckout } from '../server/loja-checkout.mjs';
import { createContaCliente, mascararCpf, situacaoPagamento } from '../server/conta-cliente.mjs';
import { createGmail, montarMime } from '../server/gmail.mjs';
import { encryptCpf, cpfKey } from '../server/cpf-cripto.mjs';
import { configurarLimiteBanco } from '../server/limite-banco.mjs';
import { createGmailFalso } from '../scripts/gmail-falso.mjs';

const ORIGEM = 'https://loja.example.test';
const ANA = 'ana@example.test', BIA = 'bia@example.test';
const chave = cpfKey({ CPF_ENCRYPTION_KEY: 'c'.repeat(40) });
const db = new PGlite();
const falso = createGmailFalso();
const gmail = createGmail({ clientId: 'x.apps.googleusercontent.com', clientSecret: 'segredo-do-cliente-oauth-falso', redirectUri: ORIGEM + '/cb', fetchImpl: falso.fetchImpl });
const logs = [], tarefas = [], servidores = [];
const pasta = (p) => new URL('../db/' + p, import.meta.url);
const migracao = () => readFile(pasta('migrations/074_conta_cliente.sql'), 'utf8');
const reverter = () => readFile(pasta('reverter/074_conta_cliente_down.sql'), 'utf8');
const area = (qual) => readFile(pasta(qual === 'down' ? 'reverter/080_area_cliente_down.sql' : 'migrations/080_area_cliente.sql'), 'utf8');
let base, pedidos;

const subir = async (opcoes = {}, comConta = true) => {
  const app = express();
  app.set('trust proxy', 1);
  const conta = comConta ? createContaCliente({ db, gmail, origem: ORIGEM, cpfKey: chave, segundoPlano: (p) => tarefas.push(p), log: (...a) => logs.push(a.join(' ')), ...opcoes }) : null;
  app.use(createStorefront({ db, conta, checkout: (o) => createLojaCheckout({ db, gateways: {}, origin: ORIGEM, cpfKey: chave, log: () => {}, ...o }) }));
  const s = await new Promise((ok) => { const x = app.listen(0, '127.0.0.1', () => ok(x)); });
  servidores.push(s);
  return `http://127.0.0.1:${s.address().port}`;
};
let ip = 0;
/** Navegador de teste: guarda cookies e cada um vem de um IP. */
const navegador = (url = base) => {
  const jar = new Map(); const meuIp = `198.51.100.${++ip}`; const brutos = [];
  const ir = async (caminho, form, headers = {}) => {
    const res = await fetch(url + caminho, { method: form ? 'POST' : 'GET', redirect: 'manual', headers: { 'X-Forwarded-For': meuIp, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
      ...(form ? { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGEM } : {}), ...headers }, body: form ? new URLSearchParams(form).toString() : undefined });
    for (const c of res.headers.getSetCookie()) { brutos.push(c); const [k, v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v); }
    return { status: res.status, headers: res.headers, html: await res.text() };
  };
  return { ir, jar, brutos };
};
const emails = async () => { await Promise.all(tarefas.splice(0)); return falso.estado.mensagens; };
const codigoDe = (m) => /é: (\d{6})/.exec(m.texto)[1];
const pedirCodigo = async (n, email) => { const r = await n.ir('/minha-conta/codigo', { email }); const m = (await emails()).at(-1); return { r, codigo: m && codigoDe(m) }; };
const entrar = async (email, n = navegador()) => {
  const { codigo } = await pedirCodigo(n, email);
  const r = await n.ir('/minha-conta/entrar', { codigo });
  assert.equal(r.status, 303);
  return n;
};
const criarPedido = async ({ email, nome, rua, status = 'confirmed', pag = 'paid', cpf = null, dias = 1, pix = null }) => {
  const { rows: [o] } = await db.query("INSERT INTO sports.orders (status, subtotal_cents, shipping_cents, created_at) VALUES ($1, 29990, 0, now() - make_interval(days => $2)) RETURNING id, order_number::text AS numero, total_cents", [status, dias]);
  await db.query(`INSERT INTO sports.order_items (order_id, variant_id, sku_snapshot, product_snapshot, size_snapshot, color_snapshot, quantity, unit_price_cents)
    SELECT $1, id, sku, $2, '41', 'Preta', 1, 29990 FROM sports.variants WHERE sku = 'SKU-41'`, [o.id, 'Chuteira de ' + nome]);
  await db.query(`INSERT INTO sports.order_private_details (order_id, buyer_name, buyer_email, buyer_phone, postal_code, street, street_number, neighborhood, city, state, cpf_ciphertext)
    VALUES ($1, $2, $3, '11912345678', '01001000', $4, '10', 'Sé', 'São Paulo', 'SP', $5)`, [o.id, nome + ' Souza', email, rua, cpf ? encryptCpf(cpf, chave) : null]);
  await db.query(`INSERT INTO sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, expires_at, method, pix_code, paid_at) VALUES ($1, 'mercadopago', $2, gen_random_uuid(), $3, $4::text::sports.payment_status, now() + interval '20 minutes', 'pix', $5, CASE WHEN $4::text = 'paid' THEN now() END)`,
    [o.id, 'c-' + o.id, o.total_cents, pag, pix]);
  await db.query('SELECT sports.salvar_cliente_do_pedido($1)', [o.id]);
  return o;
};

before(async () => {
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  for (const nome of (await readdir(pasta('migrations/'))).filter((s) => s.endsWith('.sql')).sort()) await db.exec(await readFile(pasta('migrations/' + nome), 'utf8'));
  await db.exec(await readFile(pasta('checkout-supabase.sql'), 'utf8'));
  await db.exec(`INSERT INTO sports.categories (slug, name) VALUES ('campo', 'Campo') ON CONFLICT (slug) DO NOTHING;
    INSERT INTO sports.products (category_id, slug, name, published_at) SELECT id, 'campo-teste', 'Chuteira Teste', now() - interval '1 day' FROM sports.categories WHERE slug = 'campo';
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, unlimited_stock) SELECT id, 'SKU-41', '41', 'Preta', 29990, true FROM sports.products WHERE slug = 'campo-teste';`);
  pedidos = {
    ana: await criarPedido({ email: ' Ana@Example.test ', nome: 'Ana', rua: 'Rua da Ana', cpf: '52998224725' }),
    // Alguém digitou o e-mail da Ana com outro endereço e não pagou: não pode virar o endereço dela.
    falso: await criarPedido({ email: ANA, nome: 'Golpe', rua: 'Rua do Golpe', status: 'awaiting_payment', pag: 'pending', dias: 0, pix: '00020126PIXDAANA' }),
    bia: await criarPedido({ email: BIA, nome: 'Bia', rua: 'Rua da Bia' }),
  };
  configurarLimiteBanco(db);
  base = await subir();
});
after(async () => { configurarLimiteBanco(null); for (const s of servidores) s.close(); await db.close(); });
beforeEach(async () => {
  await Promise.all(tarefas.splice(0));
  await db.exec('DELETE FROM sports.conta_codigos; DELETE FROM sports.conta_sessoes; DELETE FROM sports.conta_dados; DELETE FROM sports.conta_perfis; DELETE FROM sports.conta_enderecos; DELETE FROM sports.rate_limits; DELETE FROM sports.gmail_conexao;');
  await db.query("INSERT INTO sports.gmail_conexao (token_cifrado, situacao, conectado_em) VALUES ($1, 'conectado', now())", [gmail.cifrar('refresh-falso-123')]);
  Object.assign(falso.estado, { mensagens: [], chamadas: [], proximo: null, refresh: null });
  logs.length = 0;
});

test('entrar com código: pedidos, pagamento e dados do próprio e-mail; cookies e cabeçalhos seguros', async () => {
  const n = navegador();
  assert.match((await n.ir('/minha-conta')).html, /Continuar com e-mail/);
  const { r, codigo } = await pedirCodigo(n, ' ANA@example.test ');
  assert.deepEqual([r.status, r.headers.get('location')], [303, '/minha-conta']);
  const [m] = falso.estado.mensagens;
  assert.equal(m.para, ANA);
  assert.equal(m.listUnsubscribe, '', 'aviso transacional, sem descadastro');
  assert.doesNotMatch(m.assunto, /\d{6}/, 'o código não aparece no assunto');
  assert.match((await n.ir('/minha-conta')).html, /autocomplete="one-time-code"/);

  const { rows: [linha] } = await db.query('SELECT * FROM sports.conta_codigos');
  assert.ok(!JSON.stringify(linha).includes(codigo) && ![...n.jar.values()].some((v) => JSON.stringify(linha).includes(v)), 'código e desafio só como hash');
  assert.ok(new Date(linha.expira_em) - new Date(linha.criado_em) <= 10 * 60_000 + 1000);

  assert.equal((await n.ir('/minha-conta/entrar', { codigo })).status, 303);
  for (const c of n.brutos.filter((x) => x.startsWith('__Host-sc_conta'))) assert.match(c, /Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/);
  const { rows: [s] } = await db.query('SELECT * FROM sports.conta_sessoes');
  assert.ok(!JSON.stringify(s).includes(n.jar.get('__Host-sc_conta')), 'sessão só como hash');

  const conta = await n.ir('/minha-conta');
  assert.equal(conta.status, 200);
  assert.match(conta.headers.get('cache-control'), /no-store/);
  assert.match(conta.headers.get('x-robots-tag'), /noindex/);
  assert.match(conta.html, /<meta name="robots" content="noindex,nofollow">/);
  assert.doesNotMatch(conta.html, /store\.js/, 'sem pixels na conta');
  assert.match(conta.html, /Olá, Ana!/);
  assert.match(conta.html, /Seu último pedido/);
  const lista = await n.ir('/minha-conta/pedidos');
  assert.match(lista.html, /Chuteira de Ana/);
  assert.match(lista.html, /Tamanho 41 · Pago · Pix/);
  assert.match((await n.ir('/minha-conta/enderecos/novo')).html, /value="Rua da Ana"/, 'sugere o endereço da última compra paga');
  assert.match((await n.ir('/minha-conta/configuracoes')).html, /•••\.982\.247-••/);
  for (const p of ['', '/pedidos', '/enderecos', '/enderecos/novo', '/configuracoes', '/cupons', '/trocas', '/atendimento', '/favoritos'])
    assert.doesNotMatch((await n.ir('/minha-conta' + p)).html, /529\.?982|Rua do Golpe|Chuteira de Bia|bia@/, p);
  // Código de uso único.
  const outro = navegador();
  outro.jar.set('__Host-sc_conta_codigo', n.brutos.find((c) => /^__Host-sc_conta_codigo=\S{43};/.test(c)).split(/[=;]/)[1]);
  assert.equal((await outro.ir('/minha-conta/entrar', { codigo })).status, 422);
});

test('um cliente não vê o pedido de outro, nem visitante sem entrar', async () => {
  const bia = await entrar(BIA);
  assert.equal((await bia.ir('/minha-conta/pedido/' + pedidos.bia.numero)).status, 200);
  const alheio = await bia.ir('/minha-conta/pedido/' + pedidos.ana.numero);
  const inexistente = await bia.ir('/minha-conta/pedido/99999999');
  assert.deepEqual([alheio.status, inexistente.status], [404, 404]);
  assert.equal(alheio.html, inexistente.html, 'mesma resposta para pedido alheio e inexistente');
  assert.doesNotMatch(alheio.html, /Ana/);
  for (const n of ['0', '1 OR 1=1', "1'--", 'abc']) assert.equal((await bia.ir('/minha-conta/pedido/' + encodeURIComponent(n))).status, 404);
  // Parâmetros não trocam o dono da sessão.
  assert.doesNotMatch((await bia.ir('/minha-conta?email=' + ANA)).html, /Chuteira de Ana/);

  const visita = await navegador().ir('/minha-conta/pedido/' + pedidos.ana.numero);
  assert.deepEqual([visita.status, visita.headers.get('location')], [303, '/minha-conta']);
  const forjado = navegador(); forjado.jar.set('__Host-sc_conta', 'A'.repeat(43));
  assert.equal((await forjado.ir('/minha-conta/pedido/' + pedidos.ana.numero)).status, 303);
  assert.match((await forjado.ir('/minha-conta')).html, /Continuar com e-mail/);
});

test('detalhe do pedido: etapas, Pix em aberto e total', async () => {
  const n = await entrar(ANA);
  const pago = await n.ir('/minha-conta/pedido/' + pedidos.ana.numero);
  assert.match(pago.html, /class="conta-tempo"/);
  assert.match(pago.html, /São Paulo\/SP/);
  assert.doesNotMatch(pago.html, /Rua da Ana|529/);
  assert.match((await n.ir('/minha-conta/pedido/' + pedidos.falso.numero)).html, /00020126PIXDAANA/);
});

test('não revela se o e-mail tem compra; sem vaga para cadastro novo, nada é enviado e a resposta é a mesma', async () => {
  const fechada = await subir({ limites: { novosDia: 0 } });
  const a = navegador(fechada), b = navegador(fechada);
  const [com, sem] = [(await pedirCodigo(a, ANA)).r, (await pedirCodigo(b, 'ninguem@example.test')).r];
  const limpo = (r) => [r.status, r.html, r.headers.get('location'), r.headers.getSetCookie().map((c) => c.replace(/=[\w-]{43};/, '=X;').replace(/=[\w-]+\.\d{13};/, '=E;'))];
  assert.deepEqual(limpo(com), limpo(sem));
  assert.equal((await emails()).length, 1);
  // Só muda o e-mail que a própria pessoa digitou (e a contagem do reenvio).
  const igual = (r, email) => r.html.replaceAll(email, 'E').replace(/data-reenviar="\d+"/, '');
  assert.equal(igual(await a.ir('/minha-conta'), ANA), igual(await b.ir('/minha-conta'), 'ninguem@example.test'));
  assert.equal(igual(await a.ir('/minha-conta/entrar', { codigo: 'abc' }), ANA), igual(await b.ir('/minha-conta/entrar', { codigo: 'abc' }), 'ninguem@example.test'));
  // A resposta sai antes de o servidor procurar a compra.
  let consultas = 0;
  const lento = { query: (...x) => { if (/INSERT INTO sports\.conta_codigos/.test(x[0])) consultas++; return db.query(...x); } };
  const guardadas = [];
  const url = await subir({ db: lento, segundoPlano: (p) => { guardadas.push(p); } });
  assert.equal((await navegador(url).ir('/minha-conta/codigo', { email: ANA })).status, 303);
  await Promise.all(guardadas);
  assert.deepEqual([guardadas.length, consultas], [1, 1]);
});

test('código: 5 tentativas, validade e preso ao navegador que pediu', async () => {
  const n = navegador();
  let { codigo } = await pedirCodigo(n, ANA);
  const errado = codigo === '000000' ? '111111' : '000000';
  // Outro navegador com o código certo não entra.
  assert.equal((await navegador().ir('/minha-conta/entrar', { codigo })).status, 422);
  for (let i = 0; i < 5; i++) assert.equal((await n.ir('/minha-conta/entrar', { codigo: errado })).status, 422);
  assert.equal((await n.ir('/minha-conta/entrar', { codigo })).status, 422, 'a 6ª tentativa falha mesmo com o código certo');

  ({ codigo } = await pedirCodigo(n, ANA));
  await db.exec("UPDATE sports.conta_codigos SET expira_em = now() - interval '1 second'");
  assert.equal((await n.ir('/minha-conta/entrar', { codigo })).status, 422);

  // Dois envios ao mesmo tempo: só um usa o código.
  ({ codigo } = await pedirCodigo(n, ANA));
  const juntos = await Promise.all([n.ir('/minha-conta/entrar', { codigo }), n.ir('/minha-conta/entrar', { codigo })]);
  assert.deepEqual(juntos.map((r) => r.status).sort(), [303, 422]);
});

test('limites no banco valem entre instâncias: por e-mail, por IP e por dia', async () => {
  const outraInstancia = await subir();
  const status = [];
  for (let i = 0; i < 6; i++) status.push((await navegador(i % 2 ? base : outraInstancia).ir('/minha-conta/codigo', { email: ANA })).status);
  assert.deepEqual(status, [303, 303, 303, 303, 303, 429]);
  for (let i = 0; i < 6; i++) status[i] = (await navegador().ir('/minha-conta/codigo', { email: 'ninguem@example.test' })).status;
  assert.deepEqual(status, [303, 303, 303, 303, 303, 429], 'o limite também não revela quem é cliente');

  const n = navegador();
  for (let i = 0; i < 30; i++) await n.ir('/minha-conta/entrar', { codigo: '123456' });
  assert.equal((await n.ir('/minha-conta/entrar', { codigo: '123456' })).status, 429);

  await emails();
  await db.exec('DELETE FROM sports.rate_limits; DELETE FROM sports.conta_codigos');
  const pequena = await subir({ limiteDia: 1 });
  assert.equal((await navegador(pequena).ir('/minha-conta/codigo', { email: ANA })).status, 303);
  await emails();
  assert.equal((await navegador(pequena).ir('/minha-conta/codigo', { email: BIA })).status, 503);
});

test('a cota da recuperação por e-mail não bloqueia o login, nem o contrário', async () => {
  await db.exec(`INSERT INTO sports.email_envios (tipo, email, token_hash, criado_por, situacao)
    SELECT 'teste', 'x@example.test', lpad(to_hex(n), 64, '0'), gen_random_uuid(), 'enviado' FROM generate_series(1, 100) n`);
  await entrar(ANA);
  const { rows: [u] } = await db.query('SELECT count(*)::int n FROM sports.email_envios');
  assert.equal(u.n, 100);
  await db.exec('DELETE FROM sports.email_envios');
});

test('CSRF: formulário de outro site é recusado', async () => {
  const n = await entrar(ANA);
  for (const rota of ['codigo', 'entrar', 'sair', 'dados', 'dados/apagar'])
    for (const origin of ['https://golpe.example', '']) assert.equal((await n.ir('/minha-conta/' + rota, { email: ANA }, { origin })).status, 403, rota);
  assert.match((await n.ir('/minha-conta')).html, /Meus pedidos/);
});

test('sair encerra a sessão no servidor; sair de todos encerra os outros aparelhos só daquele e-mail', async () => {
  const [a, b, bia] = [await entrar(ANA), await entrar(ANA), await entrar(BIA)];
  const antigo = a.jar.get('__Host-sc_conta');
  assert.equal((await a.ir('/minha-conta/sair', {})).status, 303);
  a.jar.set('__Host-sc_conta', antigo);
  assert.match((await a.ir('/minha-conta')).html, /Continuar com e-mail/, 'cookie copiado não volta a valer');
  assert.match((await b.ir('/minha-conta/pedidos')).html, /Chuteira de Ana/);
  const c = await entrar(ANA);
  await c.ir('/minha-conta/sair', { todos: '1' });
  assert.match((await b.ir('/minha-conta')).html, /Continuar com e-mail/);
  assert.match((await bia.ir('/minha-conta/pedidos')).html, /Chuteira de Bia/);
  await db.exec("UPDATE sports.conta_sessoes SET expira_em = now() - interval '1 second'");
  assert.match((await bia.ir('/minha-conta')).html, /Continuar com e-mail/, 'sessão vencida');
});

const DADOS = { nome: 'Ana Lima', telefone: '(21) 98888-7777', cep: '20040-002', rua: 'Rua Nova', numero: '5', complemento: '', bairro: 'Centro', cidade: 'Rio de Janeiro', uf: 'RJ' };
test('dados de entrega: preenchem a compra, podem ser alterados e apagados', async () => {
  const n = await entrar(ANA);
  n.jar.set('sc_cart', 'SKU-41*1');
  let html = (await n.ir('/finalizar')).html;
  assert.match(html, /name="rua" value="Rua da Ana"/, 'sem dados salvos: última compra paga, nunca o pedido não pago');
  assert.match(html, /name="cpf" value=""/);
  assert.match(html, /name="email" value="ana@example\.test"/);

  const ruim = await n.ir('/minha-conta/enderecos', { ...DADOS, cep: '1', rua: '"><script>x' });
  assert.equal(ruim.status, 422);
  assert.match(ruim.html, /CEP com 8 números/);
  assert.doesNotMatch(ruim.html, /<script>x/);
  // E-mail enviado no formulário é ignorado: vale o da sessão.
  assert.equal((await n.ir('/minha-conta/enderecos', { ...DADOS, email: BIA })).status, 303);
  const { rows } = await db.query('SELECT email, cep, telefone, principal FROM sports.conta_enderecos');
  assert.deepEqual(rows, [{ email: ANA, cep: '20040002', telefone: '21988887777', principal: true }]);
  html = (await n.ir('/finalizar')).html;
  assert.match(html, /name="rua" value="Rua Nova"/);
  assert.match(html, /name="cep" value="20040-002"/);
  const { rows: [e] } = await db.query('SELECT id FROM sports.conta_enderecos');
  assert.equal((await n.ir(`/minha-conta/enderecos/${e.id}/apagar`, {})).status, 303);
  assert.equal((await db.query('SELECT 1 FROM sports.conta_enderecos')).rows.length, 0);
});

test('compra sem login: a finalização é idêntica à da loja sem a conta', async () => {
  const sem = await subir({}, false);
  const ver = async (url) => { const n = navegador(url); n.jar.set('sc_cart', 'SKU-41*1');
    return (await n.ir('/finalizar')).html.replace(/name="(tentativa|validade)" value="[^"]+"/g, '$1'); };
  assert.equal(await ver(base), await ver(sem));
  // Falha na conta não derruba a finalização.
  const n = await entrar(ANA);
  const quebrado = await subir({ db: { query: (q, p) => (/conta_sessoes/.test(q) ? Promise.reject(Object.assign(Error('x'), { code: '57014' })) : db.query(q, p)) } });
  const m = navegador(quebrado); m.jar.set('__Host-sc_conta', n.jar.get('__Host-sc_conta')); m.jar.set('sc_cart', 'SKU-41*1');
  const r = await m.ir('/finalizar');
  assert.deepEqual([r.status, /name="rua" value=""/.test(r.html)], [200, true]);
});

test('cabeçalho e menu: "Entrar", "Minha conta" depois do login; escondido sem Gmail ou desligado', async () => {
  const inicio = (await navegador().ir('/catalogo')).html;
  assert.match(inicio, /head-conta" data-conta-estado="entrar" href="\/minha-conta" aria-label="Entrar na minha conta"/);
  assert.match(inicio, /mnav-conta" href="\/minha-conta">/);
  const n = await entrar(ANA);
  assert.match((await n.ir('/catalogo')).html, /aria-label="Minha conta"/);
  const escondida = async (url, status) => {
    const v = navegador(url); const h = (await v.ir('/catalogo')).html;
    assert.doesNotMatch(h, /minha-conta/); assert.match(h, /head-track" href="\/rastrear-pedido"/);
    assert.equal((await v.ir('/minha-conta')).status, status);
  };
  await escondida(await subir({ ligado: false }), 404);
  await escondida(await subir({ gmail: null }), 503);
  await db.exec("UPDATE sports.gmail_conexao SET situacao = 'expirado'");
  const semGmail = await subir();
  await escondida(semGmail, 503);
  // Quem já entrou continua com a conta.
  const m = navegador(semGmail); m.jar.set('__Host-sc_conta', n.jar.get('__Host-sc_conta'));
  assert.match((await m.ir('/minha-conta/pedidos')).html, /Chuteira de Ana/);
});

test('falha no Gmail: nada aparece para o cliente, a vaga do dia volta e a conexão vencida é marcada', async () => {
  const n = navegador();
  falso.estado.proximo = 400;
  assert.equal((await n.ir('/minha-conta/codigo', { email: ANA })).status, 303);
  await emails();
  assert.equal((await db.query('SELECT 1 FROM sports.conta_codigos')).rows.length, 0);
  falso.estado.proximo = 'queda';
  await n.ir('/minha-conta/codigo', { email: ANA });
  await emails();
  assert.equal((await db.query('SELECT 1 FROM sports.conta_codigos')).rows.length, 1, 'sem resposta: pode ter saído');
  falso.estado.refresh = 'invalid_grant';
  await n.ir('/minha-conta/codigo', { email: ANA });
  await emails();
  assert.equal((await db.query('SELECT situacao FROM sports.gmail_conexao')).rows[0].situacao, 'expirado');
  assert.doesNotMatch(logs.join('\n'), /@|\d{6}/, 'log sem e-mail nem código');
  assert.throws(() => montarMime({ para: ANA, assunto: 'Oferta', texto: 'x', html: 'x' }), { codigo: 'SEM_DESCADASTRO' });
});

test('LGPD: anonimizar o cliente apaga sessões, códigos e dados da conta', async () => {
  const n = await entrar(BIA);
  await n.ir('/minha-conta/enderecos', DADOS);
  await n.ir('/minha-conta/trocas', { pedido: pedidos.bia.numero, tipo: 'troca', detalhes: 'Quero trocar pelo 42.' });
  await db.exec('BEGIN');
  await db.query("UPDATE sports.customers SET full_name = 'Bia Alterada' WHERE email = $1", [BIA]);
  assert.equal((await db.query('SELECT 1 FROM sports.conta_sessoes')).rows.length, 1, 'mudar só o nome não encerra a sessão');
  await db.query("UPDATE sports.customers SET email = 'anonimizado-1@invalido.local' WHERE email = $1", [BIA]);
  for (const t of ['conta_sessoes', 'conta_codigos', 'conta_dados', 'conta_perfis', 'conta_enderecos', 'conta_solicitacoes']) assert.equal((await db.query(`SELECT 1 FROM sports.${t}`)).rows.length, 0, t);
  await db.exec('ROLLBACK');
});

test('banco: sem acesso público; antes da migração e depois de desfeita a loja segue com o login escondido', async () => {
  for (const t of ['conta_codigos', 'conta_sessoes', 'conta_dados', 'conta_perfis', 'conta_enderecos', 'conta_favoritos', 'conta_solicitacoes']) for (const p of ['anon', 'authenticated'])
    assert.equal((await db.query('SELECT has_table_privilege($1, $2, $3) ok', [p, 'sports.' + t, 'SELECT'])).rows[0].ok, false);
  const contar = async () => (await db.query('SELECT (SELECT count(*) FROM sports.orders)::int o, (SELECT count(*) FROM sports.customers)::int c, (SELECT count(*) FROM sports.order_private_details)::int d')).rows[0];
  const antes = await contar();
  await db.exec(await migracao()); // pode repetir
  await db.exec(await area('down'));
  await db.exec(await area('down'));
  await db.exec(await reverter());
  await db.exec(await reverter());
  assert.deepEqual(await contar(), antes);
  const semTabela = await subir();
  const n = navegador(semTabela); n.jar.set('sc_cart', 'SKU-41*1'); n.jar.set('__Host-sc_conta', 'A'.repeat(43));
  const h = await n.ir('/catalogo');
  assert.equal(h.status, 200);
  assert.doesNotMatch(h.html, /minha-conta/);
  assert.equal((await n.ir('/finalizar')).status, 200);
  assert.equal((await n.ir('/minha-conta')).status, 404);
  await db.exec(await migracao());
  await db.exec(await readFile(pasta('migrations/077_remetente_login.sql'), 'utf8')); // recoloca a coluna "remetente"
  await db.exec(await area());
  await db.exec(await area()); // pode repetir
  assert.deepEqual(await contar(), antes);
});

test('antes da migração 080: login de quem já comprou, pedidos e endereço único continuam; módulos novos escondidos', async () => {
  await db.exec(await area('down'));
  const url = await subir();
  const n = await entrar(ANA, navegador(url));
  const inicio = await n.ir('/minha-conta');
  assert.match(inicio.html, /Seu último pedido/);
  assert.doesNotMatch(inicio.html, /minha-conta\/(favoritos|enderecos|cupons|trocas)/);
  assert.equal((await n.ir('/minha-conta/trocas')).status, 303);
  assert.equal((await n.ir('/minha-conta/pedido/' + pedidos.ana.numero)).status, 200);
  assert.match((await n.ir('/minha-conta/configuracoes')).html, /value="Rua da Ana"/);
  assert.equal((await n.ir('/minha-conta/dados', DADOS)).status, 303);
  assert.deepEqual((await db.query('SELECT email, rua FROM sports.conta_dados')).rows, [{ email: ANA, rua: 'Rua Nova' }]);
  // Sem a 080 ninguém se cadastra: e-mail sem compra não recebe código.
  falso.estado.mensagens = [];
  await navegador(url).ir('/minha-conta/codigo', { email: 'ninguem@example.test' });
  assert.equal((await emails()).length, 0);
  // Ao rodar a 080, o endereço salvo vira o principal.
  await db.exec(await area());
  assert.deepEqual((await db.query('SELECT email, rua, principal FROM sports.conta_enderecos')).rows, [{ email: ANA, rua: 'Rua Nova', principal: true }]);
});

test('ajudantes: CPF mascarado e situação do pagamento', () => {
  assert.equal(mascararCpf('52998224725'), '•••.982.247-••');
  const s = (status, pag) => situacaoPagamento({ status }, pag).texto;
  assert.equal(s('confirmed', null), 'Pago');
  assert.equal(s('awaiting_payment', { status: 'pending', expires_at: '2020-01-01' }), 'Prazo encerrado');
  assert.equal(s('awaiting_payment', { status: 'refused' }), 'Recusado');
  assert.equal(s('refunded', { status: 'refunded' }), 'Reembolsado');
});
