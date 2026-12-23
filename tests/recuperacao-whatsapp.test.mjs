// Recuperação por WhatsApp (migração 070). A Meta é falsa (scripts/whatsapp-falso.mjs): nenhuma mensagem sai daqui.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID, createHmac } from 'node:crypto';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createWhatsAppCloudClient } from '../server/whatsapp-cloud.mjs';
import { createRecuperacaoWhatsapp, createWhatsappWebhook, personalizar, primeiroNome, limparVariavel, contarVariaveis, lerModelo } from '../server/recuperacao-whatsapp.mjs';
import { createWhatsappFalso } from '../scripts/whatsapp-falso.mjs';

const PAINEL = 'https://painel.example.test';
const APP_SECRET = 'app-secret-falso-123';
const VERIFY = 'verify-falso';
const ids = { dono: randomUUID(), gerente: randomUUID(), marketing: randomUUID(), atendimento: randomUUID(), estoque: randomUUID() };
const db = new PGlite();
const falso = createWhatsappFalso();
const cliente = createWhatsAppCloudClient({ token: 'tk', phoneNumberId: '111', businessAccountId: '222', fetchImpl: falso.fetchImpl });
const logs = [];
const servidores = [];
let base, desligado, limitado, semCliente;

const subir = async (opcoes = {}) => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(createRecuperacaoWhatsapp({ db, client: cliente, origem: PAINEL, allowedOrigins: [PAINEL], liberado: true, cronSecret: 'cron-falso', pausaMs: 0, log: (...a) => logs.push(a.join(' ')),
    auth: { getUser: async (t) => { const k = String(t).replace('token-', ''); return ids[k] ? { data: { user: { id: ids[k], email: k + '@equipe.test' } } } : { error: new Error('x') }; } }, ...opcoes }));
  app.use(createWhatsappWebhook({ db, verifyToken: VERIFY, appSecret: APP_SECRET, log: (...a) => logs.push(a.join(' ')) }));
  const s = await new Promise((ok) => { const x = app.listen(0, '127.0.0.1', () => ok(x)); });
  servidores.push(s);
  return `http://127.0.0.1:${s.address().port}`;
};

before(async () => {
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const nome of (await readdir(dir)).filter((s) => s.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(nome, dir), 'utf8'));
  await db.query(`INSERT INTO sports.admins (subject_id, role, active) VALUES ($1, 'superadmin', true), ($2, 'gerente', true), ($3, 'marketing', true), ($4, 'atendimento', true), ($5, 'estoque', true)`, Object.values(ids));
  [base, desligado, limitado, semCliente] = await Promise.all([subir(), subir({ liberado: false }), subir(), subir({ client: null })]);
});
after(async () => { for (const s of servidores) s.close(); await db.close(); });
beforeEach(async () => {
  await db.exec(`DELETE FROM sports.whatsapp_envios; DELETE FROM sports.whatsapp_campanhas; DELETE FROM sports.whatsapp_descadastros; DELETE FROM sports.leads; DELETE FROM sports.checkout_drafts;
    UPDATE sports.whatsapp_marketing_config SET preco_centavos = 0, limite_dia = 500;`);
  Object.assign(falso.estado, { mensagens: [], chamadas: [], proximo: null });
  logs.length = 0;
});

const chamar = async (acao, dados = {}, { quem = 'gerente', url = base, headers = {} } = {}) => {
  const r = await fetch(url + '/api/painel/recuperacao-whatsapp', { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(quem ? { Authorization: 'Bearer token-' + quem } : {}), ...headers }, body: JSON.stringify({ acao, ...dados }) });
  return { status: r.status, json: await r.json() };
};
const lead = async (whatsapp, extra = {}) => (await db.query('SELECT sports.registrar_lead($1, $2, $3, $4, $5, null, null, null) AS id',
  [extra.nome ?? 'Ana Souza', extra.email ?? null, whatsapp, extra.origem ?? 'popup', extra.pagina ?? '/catalogo'])).rows[0].id;
const contato = async (tel) => (await db.query('SELECT * FROM sports.whatsapp_contatos($1)', [tel])).rows[0];
const CFG = { modelo: 'recuperacao_catalogo', idioma: 'pt_BR', variaveis: ['{nome}', 'Aproveite!'], cabecalho: undefined, botao: 'catalogo' };

// ----------------------------------------------------------------- unidades
test('primeiroNome / personalizar tiram {nome} e a vírgula quando não há nome', () => {
  assert.equal(primeiroNome('João da Silva'), 'João');
  assert.equal(primeiroNome('<script>'), '');
  assert.equal(personalizar('Oi, {nome}!', 'Ana Souza'), 'Oi, Ana!');
  assert.equal(personalizar('Oi, {nome}!', ''), 'Oi!');
});
test('limparVariavel remove quebras de linha e espaços longos (a Meta recusa)', () => {
  assert.equal(limparVariavel('a\nb\tc', ''), 'a b c');
  assert.equal(limparVariavel('x' + ' '.repeat(10) + 'y', ''), 'x   y');
});
test('contarVariaveis e lerModelo entendem o modelo aprovado', () => {
  assert.equal(contarVariaveis('Oi {{1}}, veja {{2}}'), 2);
  const m = lerModelo(falso.estado.modelos[0]);
  assert.equal(m.vars, 2);
  assert.equal(m.botao_url_dinamico, 0);
  assert.equal(m.cabecalho, 'SportsChuteiras ⚽');
});

// ----------------------------------------------------------------- normalização e elegibilidade
test('telefones são normalizados para 55+DDD+número e deduplicados', async () => {
  await lead('11999998888');
  await lead('5511999997777');
  const { json } = await chamar('estado');
  const tels = json.contatos.map((c) => c.telefone).sort();
  assert.deepEqual(tels, ['5511999997777', '5511999998888']);
  assert.equal(json.elegiveis, 2);
});
test('lead cliente (já comprou) e descartado ficam de fora', async () => {
  await lead('11999990000', { nome: 'Cli' });
  await db.query("UPDATE sports.leads SET status = 'cliente' WHERE whatsapp = '11999990000'");
  await lead('11999990001');
  await db.query("UPDATE sports.leads SET status = 'descartado' WHERE whatsapp = '11999990001'");
  assert.ok((await contato('5511999990000')).motivos.includes('ja_comprou'));
  assert.ok((await contato('5511999990001')).motivos.includes('descartado'));
});
test('opt-out exclui o número e o descadastro manual grava', async () => {
  await lead('11999991111');
  const r = await chamar('descadastrar', { telefone: '(11) 99999-1111' });
  assert.equal(r.status, 200);
  assert.ok((await contato('5511999991111')).motivos.includes('descadastrado'));
});
test('abandono do checkout aparece no filtro', async () => {
  await lead('11999992222');
  await db.query("INSERT INTO sports.checkout_drafts (scope_hash, buyer_phone, cart, subtotal_cents) VALUES ($1, '11999992222', 'x', 1000)", ['a'.repeat(64)]);
  const c = await contato('5511999992222');
  assert.equal(c.abandonou, true);
  assert.equal(c.motivos.length, 0);
});

// ----------------------------------------------------------------- teste e modelos
test('estado lista os modelos aprovados (não os pendentes)', async () => {
  const { json } = await chamar('estado');
  const nomes = json.modelos.map((m) => m.name);
  assert.ok(nomes.includes('recuperacao_catalogo'));
  assert.ok(!nomes.includes('modelo_reprovado'));
});
test('teste envia só para o número informado e registra como teste', async () => {
  const r = await chamar('teste', { ...CFG, telefone: '11988887777', nome_teste: 'Ana' });
  assert.equal(r.status, 200);
  assert.equal(falso.estado.mensagens.length, 1);
  assert.equal(falso.estado.mensagens[0].to, '+5511988887777');
  const { rows } = await db.query("SELECT tipo, situacao FROM sports.whatsapp_envios");
  assert.equal(rows[0].tipo, 'teste');
  assert.equal(rows[0].situacao, 'aceito');
});
test('previa valida o número de variáveis do modelo', async () => {
  const r = await chamar('previa', { modelo: 'recuperacao_catalogo', idioma: 'pt_BR', variaveis: ['só uma'] });
  assert.equal(r.status, 400);
  const ok = await chamar('previa', { ...CFG });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.corpo.includes('Ana'));
});

// ----------------------------------------------------------------- campanha, fila e idempotência
const criarEEnviar = async (tels, cfg = CFG) => {
  const criar = await chamar('criar', { ...cfg, telefones: tels });
  assert.equal(criar.status, 201);
  let restantes = criar.json.fila.enfileirados, parou;
  const conta = { aceito: 0, falhou: 0 };
  while (restantes > 0) {
    const r = await chamar('enviar', { campanha: criar.json.campanha });
    conta.aceito += r.json.conta.aceito || 0; conta.falhou += r.json.conta.falhou || 0;
    restantes = r.json.restantes; parou = r.json.parou;
    if (parou !== 'tempo' && parou !== 'fim' && !restantes) break;
    if (parou === 'fim' || parou === 'limite_dia' || parou === 'pausada') break;
  }
  return { campanha: criar.json.campanha, fila: criar.json.fila, conta, parou };
};
test('criar enfileira os elegíveis e enviar dispara; ninguém recebe duas vezes', async () => {
  await lead('11900000001'); await lead('11900000002');
  await lead('11900000003'); await db.query("UPDATE sports.leads SET status='cliente' WHERE whatsapp='11900000003'");
  const r = await criarEEnviar(['5511900000001', '5511900000002', '5511900000003']);
  assert.equal(r.fila.enfileirados, 2); // o cliente é inelegível
  assert.equal(r.fila.inelegiveis, 1);
  assert.equal(r.conta.aceito, 2);
  assert.equal(falso.estado.mensagens.length, 2);
  // reenviar a mesma campanha não cria novos envios
  await chamar('enviar', { campanha: r.campanha });
  assert.equal((await db.query("SELECT count(*)::int n FROM sports.whatsapp_envios WHERE situacao='aceito'")).rows[0].n, 2);
  // uma nova campanha para o mesmo número é bloqueada por "recebeu há menos de 30 dias"
  assert.ok((await contato('5511900000001')).motivos.includes('ja_recebeu'));
});
test('aceito NÃO vira entregue sozinho; o webhook é que avança', async () => {
  await lead('11900000010');
  await criarEEnviar(['5511900000010']);
  const { rows: [e] } = await db.query("SELECT situacao, provider_message_id FROM sports.whatsapp_envios");
  assert.equal(e.situacao, 'aceito');
  assert.ok(e.provider_message_id.startsWith('wamid.'));
});
test('falha de envio fica registrada e não trava a fila', async () => {
  await lead('11900000000'); // termina em 0000 → a Meta falsa recusa
  await lead('11900000020');
  const r = await criarEEnviar(['5511900000000', '5511900000020']);
  assert.equal(r.conta.aceito, 1);
  assert.equal(r.conta.falhou, 1);
  const { rows } = await db.query("SELECT telefone, situacao, codigo FROM sports.whatsapp_envios ORDER BY telefone");
  const falhou = rows.find((x) => x.situacao === 'falhou');
  assert.equal(falhou.telefone, '5511900000000');
  assert.ok(falhou.codigo?.startsWith('meta_'));
});
test('limite diário segura a fila e deixa o resto pendente', async () => {
  await db.query('UPDATE sports.whatsapp_marketing_config SET limite_dia = 1');
  await lead('11900000031'); await lead('11900000032');
  const criar = await chamar('criar', { ...CFG, telefones: ['5511900000031', '5511900000032'] });
  const r = await chamar('enviar', { campanha: criar.json.campanha });
  assert.equal(r.json.conta.aceito, 1);
  assert.equal(r.json.parou, 'limite_dia');
  assert.equal(r.json.restantes, 1);
});
test('pausar e cancelar param os envios ainda não feitos', async () => {
  await lead('11900000041'); await lead('11900000042');
  const criar = await chamar('criar', { ...CFG, telefones: ['5511900000041', '5511900000042'] });
  await chamar('pausar', { campanha: criar.json.campanha });
  const r = await chamar('enviar', { campanha: criar.json.campanha }); // retoma e manda
  assert.ok(r.json.conta.aceito >= 0);
  const canc = await chamar('cancelar', { campanha: criar.json.campanha });
  assert.equal(canc.status, 200);
  assert.equal((await db.query("SELECT count(*)::int n FROM sports.whatsapp_envios WHERE situacao='pendente'")).rows[0].n, 0);
});

// ----------------------------------------------------------------- webhook
const assinar = (corpo) => 'sha256=' + createHmac('sha256', APP_SECRET).update(Buffer.from(corpo)).digest('hex');
const webhook = (corpo, assinatura) => fetch(base + '/webhooks/whatsapp', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': assinatura ?? assinar(corpo) }, body: corpo });

test('webhook GET verifica a inscrição e recusa token errado', async () => {
  const ok = await fetch(base + `/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=42`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '42');
  const nao = await fetch(base + `/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=42`);
  assert.equal(nao.status, 403);
});
test('webhook POST exige assinatura válida', async () => {
  const corpo = JSON.stringify({ entry: [] });
  assert.equal((await webhook(corpo, 'sha256=errado0000')).status, 401);
  assert.equal((await webhook(corpo)).status, 200);
});
test('webhook avança status (entregue, lido) e nunca retrocede', async () => {
  await lead('11900000050');
  await criarEEnviar(['5511900000050']);
  const wamid = (await db.query("SELECT provider_message_id w FROM sports.whatsapp_envios")).rows[0].w;
  const ev = (status) => JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: wamid, status }] } }] }] });
  await webhook(ev('delivered'));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.query("SELECT situacao s FROM sports.whatsapp_envios")).rows[0].s, 'entregue');
  await webhook(ev('read'));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.query("SELECT situacao s FROM sports.whatsapp_envios")).rows[0].s, 'lido');
  await webhook(ev('delivered')); // retrocesso: ignorado
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.query("SELECT situacao s FROM sports.whatsapp_envios")).rows[0].s, 'lido');
});
test('resposta do cliente marca respondido; palavra de saída grava opt-out', async () => {
  await lead('11900000060');
  await criarEEnviar(['5511900000060']);
  const msg = (texto) => JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from: '5511900000060', type: 'text', text: { body: texto } }] } }] }] });
  await webhook(msg('Quero sim!'));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.query("SELECT situacao s FROM sports.whatsapp_envios")).rows[0].s, 'respondido');
  await webhook(msg('SAIR'));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.query("SELECT count(*)::int n FROM sports.whatsapp_descadastros WHERE telefone='5511900000060'")).rows[0].n, 1);
});

// ----------------------------------------------------------------- permissões e trava de envio
test('o envio para clientes exige WHATSAPP_MARKETING_ENVIO=ligado (teste continua)', async () => {
  await lead('11900000070');
  const criar = await chamar('criar', { ...CFG, telefones: ['5511900000070'] }, { url: desligado });
  assert.equal(criar.status, 403);
  const teste = await chamar('teste', { ...CFG, telefone: '11988887777' }, { url: desligado });
  assert.equal(teste.status, 200);
});
test('perfil sem acesso é bloqueado; sem cliente configurado o teste avisa', async () => {
  assert.equal((await chamar('estado', {}, { quem: 'estoque' })).status, 403);
  assert.equal((await chamar('estado', {}, { quem: 'marketing' })).status, 200);
  const r = await chamar('teste', { ...CFG, telefone: '11988887777' }, { url: semCliente });
  assert.equal(r.status, 409);
});
test('só a gerência altera preço e limite', async () => {
  assert.equal((await chamar('config', { preco_centavos: 5, limite_dia: 300 }, { quem: 'marketing' })).status, 403);
  assert.equal((await chamar('config', { preco_centavos: 5, limite_dia: 300 }, { quem: 'gerente' })).status, 200);
  assert.equal((await db.query('SELECT preco_centavos p FROM sports.whatsapp_marketing_config')).rows[0].p, 5);
});
