// Remetente dos códigos de login separado do marketing (migração 077). Google e Gmail são falsos: nenhum e-mail sai daqui.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createGmail, gmailLoginConfig, mesmaConta, GMAIL_ESCOPO, GMAIL_REMETENTE } from '../server/gmail.mjs';
import { createRecuperacaoEmail } from '../server/recuperacao-email.mjs';
import { createContaCliente } from '../server/conta-cliente.mjs';
import { createGmailFalso } from '../scripts/gmail-falso.mjs';

const ORIGEM = 'https://loja.example.test', LOGIN = 'codigos@example.test', ANA = 'ana@example.test';
const SEGREDO = 'segredo-do-cliente-oauth-falso';
const db = new PGlite(), falso = createGmailFalso();
const cliente = (uso, clientId = 'x.apps.googleusercontent.com') => createGmail({ clientId, clientSecret: SEGREDO, uso, redirectUri: ORIGEM + '/api/gmail/callback', fetchImpl: falso.fetchImpl });
const gmail = cliente('marketing'), gmailLogin = cliente('login'), loginProprio = cliente('login', 'y.apps.googleusercontent.com');
const ids = { dono: randomUUID(), gerente: randomUUID() };
const logs = [], tarefas = [], servidores = [];
const sql = (p) => readFile(new URL('../db/' + p, import.meta.url), 'utf8');
let base, proprio;

const subir = async (opcoes = {}) => {
  const app = express();
  app.set('trust proxy', 1);
  const log = (...a) => logs.push(a.join(' '));
  app.use(createRecuperacaoEmail({ db, gmail, gmailLogin, origem: ORIGEM, liberado: true, pausaMs: 0, porMinuto: 1000, log,
    auth: { getUser: async (t) => { const k = t.replace('token-', ''); return { data: { user: { id: ids[k], email: k + '@equipe.test' } } }; } }, ...opcoes }));
  const conta = createContaCliente({ db, gmail, gmailLogin, limiteReserva: 2, origem: ORIGEM, limites: { pedirIp: 1000, pedirEmail: 1000 }, segundoPlano: (p) => tarefas.push(p), log, ...opcoes });
  app.use(conta.rotas({ render: (res, o, status = 200) => res.status(status).type('html').send(o.body ?? '') }));
  const s = await new Promise((ok) => { const x = app.listen(0, '127.0.0.1', () => ok(x)); });
  servidores.push(s);
  return `http://127.0.0.1:${s.address().port}`;
};
const chamar = async (acao, { quem = 'dono', url = base, ...dados } = {}) => {
  const r = await fetch(url + '/api/painel/recuperacao-email', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-' + quem }, body: JSON.stringify({ acao, ...dados }) });
  return { status: r.status, json: await r.json() };
};
/** Conecta como o dono faria: pede a autorização e volta do Google com a conta escolhida. */
const conectar = async (acao, conta, url = base) => {
  const r = await chamar(acao, { url });
  assert.equal(r.status, 200, r.json.mensagem);
  const v = await fetch(`${url}/api/gmail/callback?${new URLSearchParams({ code: 'conta:' + conta, state: new URL(r.json.url).searchParams.get('state') })}`);
  return { status: v.status, texto: await v.text(), url: new URL(r.json.url) };
};
const pedirCodigo = async (url = base) => {
  const r = await fetch(url + '/minha-conta/codigo', { method: 'POST', redirect: 'manual', headers: { origin: ORIGEM, 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=' + encodeURIComponent(ANA) });
  await Promise.all(tarefas.splice(0));
  return r.status;
};
const login = async (url = base) => (await chamar('estado', { url })).json.login;
const contas = () => falso.estado.mensagens.map((m) => m.conta);
const MARKETING = 'padrao';

before(async () => {
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  for (const nome of (await readdir(new URL('../db/migrations/', import.meta.url))).filter((s) => s.endsWith('.sql')).sort()) await db.exec(await sql('migrations/' + nome));
  await db.query("INSERT INTO sports.admins (subject_id, role, active) VALUES ($1, 'superadmin', true), ($2, 'gerente', true)", [ids.dono, ids.gerente]);
  await db.query("INSERT INTO sports.customers (full_name, email, phone) VALUES ('Ana', $1, '11912345678')", [ANA]);
  [base, proprio] = await Promise.all([subir(), subir({ gmailLogin: loginProprio })]);
});
after(async () => { for (const s of servidores) s.close(); await db.close(); });
beforeEach(async () => {
  await db.exec('DELETE FROM sports.conta_codigos; DELETE FROM sports.gmail_conexao; DELETE FROM sports.gmail_conexao_login; DELETE FROM sports.email_envios; DELETE FROM sports.email_campanhas; DELETE FROM sports.leads;');
  await db.query("INSERT INTO sports.gmail_conexao (token_cifrado, situacao, conectado_em) VALUES ($1, 'conectado', now())", [gmail.cifrar('refresh-falso-123')]);
  Object.assign(falso.estado, { mensagens: [], chamadas: [], proximo: null, refresh: null, bloqueadas: {}, escopo: GMAIL_ESCOPO, revogados: [] });
  logs.length = 0;
});

test('transição: sem a conta do login, o código segue pelo Gmail atual e o painel avisa', async () => {
  assert.equal(await pedirCodigo(), 303);
  assert.deepEqual(contas(), [MARKETING]);
  const l = await login();
  assert.deepEqual([l.situacao, l.separado, l.usados.marketing], ['desconectado', false, 1]);
});

test('separado: o código sai da conta do login e o marketing continua na dele', async () => {
  const r = await conectar('conectar_login', LOGIN);
  assert.equal(r.status, 200);
  assert.equal(r.url.searchParams.get('scope'), 'openid email ' + GMAIL_ESCOPO);
  assert.equal(r.url.searchParams.get('login_hint'), null, 'não sugere a conta do marketing');
  await pedirCodigo();
  assert.deepEqual(contas(), [LOGIN]);
  assert.match(falso.estado.mensagens[0].de, new RegExp(`<${LOGIN}>`));
  await chamar('teste', { assunto: 'Oferta', mensagem: 'Oi, {nome}! Novidades.' });
  assert.equal(contas().at(-1), MARKETING);
  assert.match(falso.estado.mensagens.at(-1).de, new RegExp(GMAIL_REMETENTE));
  assert.equal((await chamar('testar_login')).status, 200);
  assert.equal(contas().at(-1), LOGIN);
  const l = await login();
  assert.deepEqual([l.situacao, l.email, l.usados.login, l.falha], ['conectado', LOGIN, 1, null]);
  // Nenhum segredo na resposta; token cifrado com chave própria.
  const { rows: [c] } = await db.query('SELECT * FROM sports.gmail_conexao_login');
  assert.ok(!JSON.stringify(c).includes('refresh:'));
  assert.equal(gmailLogin.decifrar(c.token_cifrado), 'refresh:' + LOGIN);
  assert.throws(() => gmail.decifrar(c.token_cifrado), { codigo: 'AUTORIZACAO_EXPIRADA' });
  for (const s of ['refresh:', 'acesso:', 'sub-', c.token_cifrado, SEGREDO]) assert.ok(!JSON.stringify(l).includes(s), s);
});

test('marketing bloqueado: o login continua; e o marketing nunca usa a conta do login', async () => {
  await conectar('conectar_login', LOGIN);
  falso.estado.refresh = 'invalid_grant';
  assert.equal((await chamar('teste', { assunto: 'Oferta', mensagem: 'Oi, {nome}! Novidades.' })).status, 502);
  assert.deepEqual(contas(), []);
  const { rows: [c] } = await db.query('SELECT (SELECT situacao FROM sports.gmail_conexao) AS marketing, (SELECT situacao FROM sports.gmail_conexao_login) AS login');
  assert.deepEqual(c, { marketing: 'expirado', login: 'conectado' });
  assert.equal(await pedirCodigo(), 303);
  assert.deepEqual(contas(), [LOGIN]);
});

test('login bloqueado: o marketing continua e o código sai pela reserva, com teto próprio', async () => {
  await conectar('conectar_login', LOGIN);
  falso.estado.bloqueadas[LOGIN] = 429;
  for (let i = 0; i < 2; i++) await pedirCodigo();
  assert.deepEqual(contas(), [MARKETING, MARKETING]);
  await pedirCodigo();
  assert.equal(contas().length, 2, 'teto da reserva: não gasta mais a conta do marketing');
  let l = await login();
  assert.deepEqual([l.situacao, l.usados], ['conectado', { login: 0, marketing: 0, reserva: 2 }]);
  assert.match(l.falha.texto, /limite de envios/);
  assert.equal((await chamar('testar_login')).status, 502, 'o teste mostra a falha: não usa a reserva');
  assert.equal((await chamar('estado')).json.limite.usados, 0, 'a cota do marketing não muda');
  assert.equal((await chamar('teste', { assunto: 'Oferta', mensagem: 'Oi, {nome}! Novidades.' })).status, 200);
  // Voltou: usa de novo a conta do login e o aviso some.
  falso.estado.bloqueadas = {};
  await pedirCodigo();
  assert.equal(contas().at(-1), LOGIN);
  l = await login();
  assert.equal(l.falha, null);
  assert.doesNotMatch(logs.join('\n'), /@|\d{6}/, 'log sem e-mail nem código');
});

test('autorização do login vencida: reserva até reconectar; com a reserva cheia, a tela avisa que está indisponível', async () => {
  await conectar('conectar_login', LOGIN);
  falso.estado.bloqueadas[LOGIN] = 'invalid_grant';
  await pedirCodigo();
  assert.equal((await login()).situacao, 'expirado');
  assert.equal((await db.query('SELECT situacao FROM sports.gmail_conexao')).rows[0].situacao, 'conectado');
  await pedirCodigo();
  assert.deepEqual(contas(), [MARKETING, MARKETING]);
  const nova = await subir({ limiteReserva: 2 }); // outra instância, sem nada em memória
  assert.equal(await pedirCodigo(nova), 503);
});

test('login sem resposta do Gmail ou endereço recusado: não reenvia pela reserva', async () => {
  await conectar('conectar_login', LOGIN);
  for (const falha of ['queda', 500, 400]) { falso.estado.proximo = falha; await pedirCodigo(); }
  assert.deepEqual(contas(), []);
  const { rows } = await db.query('SELECT remetente FROM sports.conta_codigos');
  assert.deepEqual(rows, [{ remetente: 'login' }, { remetente: 'login' }], 'sem resposta conta como enviado; recusado devolve a vaga');
});

test('mesma conta nos dois é recusada, nos dois sentidos, sem derrubar a conexão que já funciona', async () => {
  // A conta fixa do marketing, mesmo que a conexão antiga não diga qual é.
  let r = await conectar('conectar_login', 'SportsChuteiras.Ofc@gmail.com');
  assert.equal(r.status, 409);
  assert.match(r.texto, /Conta repetida/);
  assert.equal((await login()).situacao, 'desconectado');
  // O marketing foi conectado com outra conta: o "sub" informado pelo Google é que decide.
  assert.equal((await conectar('conectar', 'outra@example.test')).status, 200);
  assert.equal((await conectar('conectar_login', 'outra@example.test')).status, 409);
  assert.equal((await conectar('conectar_login', LOGIN)).status, 200);
  assert.equal((await conectar('conectar', LOGIN)).status, 409);
  const l = await login();
  assert.deepEqual([l.situacao, l.email, l.marketing_confirmado], ['conectado', LOGIN, true]);
  assert.deepEqual(falso.estado.revogados, []);
  assert.ok(mesmaConta({ id: '1', email: 'a@x.test' }, { id: '1', email: 'b@x.test' }) && !mesmaConta(null, { id: '1' }) && !mesmaConta({ email: 'a.b@x.test' }, { email: 'ab@x.test' }));
});

test('login exige saber qual conta autorizou; permissão a mais é recusada', async () => {
  const estado = async () => new URL((await chamar('conectar_login')).json.url).searchParams.get('state');
  const volta = async (code) => (await fetch(`${base}/api/gmail/callback?${new URLSearchParams({ code, state: await estado() })}`)).status;
  assert.equal(await volta('codigo-sem-id-token'), 502);
  falso.estado.escopo = GMAIL_ESCOPO + ' https://www.googleapis.com/auth/gmail.readonly';
  assert.equal(await volta('conta:' + LOGIN), 502);
  assert.deepEqual(falso.estado.revogados, [], 'mesmo app e marketing sem conta confirmada: revogar poderia derrubar o marketing');
  assert.equal((await login()).situacao, 'desconectado');
  assert.equal((await chamar('estado')).json.conexao.situacao, 'conectado');
});

test('desconectar o login volta ao Gmail atual e só revoga quando não pode derrubar o marketing', async () => {
  await conectar('conectar_login', LOGIN);
  assert.equal((await chamar('desconectar_login')).status, 200);
  assert.deepEqual(falso.estado.revogados, []);
  assert.equal((await login()).email, null);
  await pedirCodigo();
  assert.deepEqual(contas(), [MARKETING]);
  await conectar('conectar_login', LOGIN, proprio); // app próprio no Google Cloud: pode revogar
  assert.equal((await login(proprio)).cliente_proprio, true);
  await chamar('desconectar_login', { url: proprio });
  assert.deepEqual(falso.estado.revogados, ['refresh:' + LOGIN]);
  assert.equal((await chamar('estado')).json.conexao.situacao, 'conectado');
});

test('permissões e variáveis: só o dono mexe; app próprio incompleto não usa o do marketing em silêncio', async () => {
  for (const acao of ['conectar_login', 'desconectar_login', 'testar_login']) assert.equal((await chamar(acao, { quem: 'gerente' })).status, 403);
  const comum = { GMAIL_OAUTH_CLIENT_ID: 'x.apps.googleusercontent.com', GMAIL_OAUTH_CLIENT_SECRET: SEGREDO };
  assert.equal(gmailLoginConfig(comum).clientId, 'x.apps.googleusercontent.com');
  assert.deepEqual(gmailLoginConfig({ ...comum, GMAIL_LOGIN_OAUTH_CLIENT_ID: 'y.apps.googleusercontent.com' }), { faltam: ['GMAIL_LOGIN_OAUTH_CLIENT_SECRET'] });
  for (const p of ['anon', 'authenticated']) {
    await db.exec('SET ROLE ' + p);
    try { await assert.rejects(db.query('SELECT * FROM sports.gmail_conexao_login'), /permission/i); } finally { await db.exec('RESET ROLE'); }
  }
});

test('antes da 077 e depois de desfeita tudo segue como hoje; a migração pode repetir', async () => {
  await conectar('conectar_login', LOGIN);
  await db.exec(await sql('reverter/077_remetente_login_down.sql'));
  try {
    const url = await subir();
    assert.equal(await pedirCodigo(url), 303);
    assert.deepEqual(contas(), [MARKETING]);
    assert.equal((await login(url)).situacao, 'sem_migracao');
    assert.equal((await chamar('conectar_login', { url })).status, 409);
    assert.equal((await chamar('testar_login', { url })).status, 409);
    const r = await conectar('conectar', 'outra@example.test', url);
    assert.equal(r.status, 200);
    assert.equal(r.url.searchParams.get('scope'), GMAIL_ESCOPO);
    assert.equal((await chamar('desconectar', { url })).status, 200);
  } finally { for (let i = 0; i < 2; i++) await db.exec(await sql('migrations/077_remetente_login.sql')); }
});
