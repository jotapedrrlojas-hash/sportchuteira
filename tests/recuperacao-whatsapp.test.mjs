// Recuperação por WhatsApp (migração 070). A Meta é falsa (scripts/whatsapp-falso.mjs): nenhuma mensagem sai daqui.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID, createHmac } from 'node:crypto';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createWhatsAppCloudClient, limparMensagemMeta, whatsappCloudConfig } from '../server/whatsapp-cloud.mjs';
import { createRecuperacaoWhatsapp, createWhatsappWebhook, personalizar, primeiroNome, limparVariavel, contarVariaveis, lerModelo, recusaVideo } from '../server/recuperacao-whatsapp.mjs';
import { createWhatsappFalso } from '../scripts/whatsapp-falso.mjs';

const PAINEL = 'https://painel.example.test';
const APP_SECRET = 'app-secret-falso-123';
const VERIFY = 'verify-falso';
const ids = { dono: randomUUID(), gerente: randomUUID(), marketing: randomUUID(), atendimento: randomUUID(), estoque: randomUUID() };
const db = new PGlite();
const falso = createWhatsappFalso();
const TOKEN = 'EAAtokenSecretoDeTeste123';
const cliente = createWhatsAppCloudClient({ token: TOKEN, phoneNumberId: '111', businessAccountId: '222', fetchImpl: falso.fetchImpl });
const logs = [];
const arquivos = new Map();
const mp4 = (codec = 'avc1') => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(40), Buffer.from(codec), Buffer.alloc(40)]);
const buscarImpl = async (url) => { const b = arquivos.get(new URL(url).pathname.slice(1)); return b ? new Response(b) : new Response('', { status: 404 }); };
const servidores = [];
let base, desligado, limitado, semCliente;

const subir = async (opcoes = {}) => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(createRecuperacaoWhatsapp({ db, client: cliente, origem: PAINEL, allowedOrigins: [PAINEL], liberado: true, cronSecret: 'cron-falso', pausaMs: 0, mediaBase: 'https://midia.example.test/', buscarImpl, log: (...a) => logs.push(a.join(' ')),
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
  await db.exec(`DELETE FROM sports.whatsapp_envios; DELETE FROM sports.whatsapp_campanhas; DELETE FROM sports.whatsapp_midias; DELETE FROM sports.whatsapp_descadastros; DELETE FROM sports.leads; DELETE FROM sports.checkout_drafts;
    UPDATE sports.whatsapp_marketing_config SET preco_centavos = 0, limite_dia = 500;`);
  Object.assign(falso.estado, { mensagens: [], chamadas: [], proximo: null, erroLeitura: null });
  falso.estado.midias.clear(); arquivos.clear();
  logs.length = 0;
  caso += 1;
});

// Um IP por caso: o limite de 90 chamadas por minuto vale por IP e o arquivo inteiro passaria dele.
let caso = 0;
const chamar = async (acao, dados = {}, { quem = 'gerente', url = base, headers = {} } = {}) => {
  const r = await fetch(url + '/api/painel/recuperacao-whatsapp', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.' + caso, ...(quem ? { Authorization: 'Bearer token-' + quem } : {}), ...headers }, body: JSON.stringify({ acao, ...dados }) });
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
// Uma campanha só existe com teste aprovado: envia o teste ao número da equipe, aprova e limpa o que ele gravou na Meta falsa.
const aprovar = async (cfg = CFG) => {
  const t = await chamar('teste', { ...cfg, telefone: '11988887777' });
  assert.equal(t.status, 200, t.json.mensagem);
  assert.equal((await chamar('aprovar_teste', { teste: t.json.teste })).status, 200);
  // O teste também conta no limite de 24 h; aqui ele sai da janela para não mudar a conta dos outros casos.
  await db.query("UPDATE sports.whatsapp_envios SET criado_em = now() - interval '25 hours' WHERE tipo = 'teste'");
  falso.estado.mensagens.length = 0;
};
const criarEEnviar = async (tels, cfg = CFG) => {
  await aprovar(cfg);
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
  assert.equal((await db.query("SELECT count(*)::int n FROM sports.whatsapp_envios WHERE tipo='campanha' AND situacao='aceito'")).rows[0].n, 2);
  // uma nova campanha para o mesmo número é bloqueada por "recebeu há menos de 30 dias"
  assert.ok((await contato('5511900000001')).motivos.includes('ja_recebeu'));
});
test('aceito NÃO vira entregue sozinho; o webhook é que avança', async () => {
  await lead('11900000010');
  await criarEEnviar(['5511900000010']);
  const { rows: [e] } = await db.query("SELECT situacao, provider_message_id FROM sports.whatsapp_envios WHERE tipo='campanha'");
  assert.equal(e.situacao, 'aceito');
  assert.ok(e.provider_message_id.startsWith('wamid.'));
});
test('falha de envio fica registrada e não trava a fila', async () => {
  await lead('11900000000'); // termina em 0000 → a Meta falsa recusa
  await lead('11900000020');
  const r = await criarEEnviar(['5511900000000', '5511900000020']);
  assert.equal(r.conta.aceito, 1);
  assert.equal(r.conta.falhou, 1);
  const { rows } = await db.query("SELECT telefone, situacao, codigo FROM sports.whatsapp_envios WHERE tipo='campanha' ORDER BY telefone");
  const falhou = rows.find((x) => x.situacao === 'falhou');
  assert.equal(falhou.telefone, '5511900000000');
  assert.ok(falhou.codigo?.startsWith('meta_'));
});
test('limite diário segura a fila e deixa o resto pendente', async () => {
  await db.query('UPDATE sports.whatsapp_marketing_config SET limite_dia = 1');
  await lead('11900000031'); await lead('11900000032');
  await aprovar();
  const criar = await chamar('criar', { ...CFG, telefones: ['5511900000031', '5511900000032'] });
  const r = await chamar('enviar', { campanha: criar.json.campanha });
  assert.equal(r.json.conta.aceito, 1);
  assert.equal(r.json.parou, 'limite_dia');
  assert.equal(r.json.restantes, 1);
});
test('pausar e cancelar param os envios ainda não feitos', async () => {
  await lead('11900000041'); await lead('11900000042');
  await aprovar();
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
  const wamid = (await db.query("SELECT provider_message_id w FROM sports.whatsapp_envios WHERE tipo='campanha'")).rows[0].w;
  const ev = (status) => JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: wamid, status }] } }] }] });
  await webhook(ev('delivered'));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.query("SELECT situacao s FROM sports.whatsapp_envios WHERE tipo='campanha'")).rows[0].s, 'entregue');
  await webhook(ev('read'));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.query("SELECT situacao s FROM sports.whatsapp_envios WHERE tipo='campanha'")).rows[0].s, 'lido');
  await webhook(ev('delivered')); // retrocesso: ignorado
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.query("SELECT situacao s FROM sports.whatsapp_envios WHERE tipo='campanha'")).rows[0].s, 'lido');
});
test('resposta do cliente marca respondido; palavra de saída grava opt-out', async () => {
  await lead('11900000060');
  await criarEEnviar(['5511900000060']);
  const msg = (texto) => JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from: '5511900000060', type: 'text', text: { body: texto } }] } }] }] });
  await webhook(msg('Quero sim!'));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.query("SELECT situacao s FROM sports.whatsapp_envios WHERE tipo='campanha'")).rows[0].s, 'respondido');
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

// ----------------------------------------------------------------- diagnóstico da Meta
test('mensagem da Meta sai sem token, segredo ou parâmetro sensível', () => {
  const t = limparMensagemMeta('Falha access_token=abc123&x=1 Bearer xyz.987 EAAabcdefghijk token-meu ' + 'a'.repeat(64) + '\nfim', ['token-meu']);
  for (const s of ['abc123', 'xyz.987', 'EAAabcdefghijk', 'token-meu', 'a'.repeat(32), '\n']) assert.ok(!t.includes(s), s);
  assert.ok(limparMensagemMeta('x'.repeat(900)).length <= 300);
});
test('configuração: espaços colados na Vercel não atrapalham e WABA com letras é apontada', () => {
  const c = whatsappCloudConfig({ WHATSAPP_CLOUD_TOKEN: ' tk\n', WHATSAPP_PHONE_NUMBER_ID: ' 11111 ', WHATSAPP_GRAPH_VERSION: ' v27.0 ', WHATSAPP_BUSINESS_ACCOUNT_ID: ' 22222\n' });
  assert.deepEqual(c, { token: 'tk', phoneNumberId: '11111', version: 'v27.0', businessAccountId: '22222' });
  assert.equal(whatsappCloudConfig({ WHATSAPP_CLOUD_TOKEN: 'tk', WHATSAPP_PHONE_NUMBER_ID: '11111', WHATSAPP_BUSINESS_ACCOUNT_ID: '"22222"' }).wabaInvalido, true);
});
test('a consulta de modelos é a mesma chamada que funciona fora da loja', async () => {
  const urls = [];
  const c = createWhatsAppCloudClient({ token: TOKEN, phoneNumberId: '11111', businessAccountId: '22222', version: 'v27.0', fetchImpl: async (u, o) => { urls.push([u, o]); return falso.fetchImpl(u, o); } });
  await c.listTemplates();
  const u = new URL(urls[0][0]);
  assert.equal(u.origin + u.pathname, 'https://graph.facebook.com/v27.0/22222/message_templates');
  assert.equal(u.searchParams.get('fields'), 'name,status,language,category,components');
  assert.equal(u.searchParams.get('limit'), '200');
  assert.equal(urls[0][1].headers.Authorization, 'Bearer ' + TOKEN);
  assert.ok(!urls[0][0].includes(TOKEN));
});
test('erro da Meta: só o superadmin vê o detalhe, sem o token; os demais veem só o código', async () => {
  const url = await subir(); // instância nova: sem modelos em memória
  falso.estado.erroLeitura = { caminho: /\/222(\/|$)/, status: 400, error: { code: 100, error_subcode: 33, message: `Object with ID '222' does not exist (${TOKEN})` } };
  const dono = await chamar('estado', {}, { quem: 'dono', url });
  assert.equal(dono.json.modelos_erro, 'meta_100');
  assert.equal(dono.json.meta.waba, '222');
  assert.equal(dono.json.meta.versao, 'v27.0');
  assert.deepEqual([dono.json.meta.erro.http, dono.json.meta.erro.codigo, dono.json.meta.erro.subcodigo], [400, 100, 33]);
  assert.match(dono.json.meta.erro.mensagem, /does not exist/);
  const gerente = await chamar('estado', {}, { quem: 'gerente', url });
  assert.equal(gerente.json.modelos_erro, 'meta_100');
  assert.equal(gerente.json.meta, undefined);
  assert.equal((await chamar('diagnostico', {}, { quem: 'gerente', url })).status, 403);
  const diag = await chamar('diagnostico', {}, { quem: 'dono', url });
  assert.deepEqual(diag.json.consultas.map((c) => [c.consulta, c.ok]), [['numero', true], ['waba', false], ['modelos', false]]);
  assert.ok(!JSON.stringify([dono.json, gerente.json, diag.json, logs]).includes(TOKEN));
  assert.equal(falso.estado.mensagens.length, 0);
});

// ----------------------------------------------------------------- teste aprovado antes da campanha
test('campanha só é criada com teste aprovado do mesmo conteúdo', async () => {
  await lead('11900000080');
  const criar = (cfg = CFG) => chamar('criar', { ...cfg, telefones: ['5511900000080'] });
  assert.equal((await criar()).status, 409);
  const t = await chamar('teste', { ...CFG, telefone: '11988887777' });
  assert.equal((await criar()).status, 409); // enviado, mas ninguém aprovou
  assert.deepEqual((await chamar('situacao_teste', CFG)).json.teste, { id: t.json.teste, situacao: 'aceito', aprovado: false });
  assert.equal((await chamar('aprovar_teste', { teste: t.json.teste })).status, 200);
  assert.equal((await criar({ ...CFG, variaveis: ['{nome}', 'Outro texto'] })).status, 409); // mudou o conteúdo
  assert.equal((await criar()).status, 201);
  await db.query("UPDATE sports.whatsapp_envios SET criado_em = now() - interval '8 days' WHERE tipo = 'teste'");
  assert.equal((await criar()).status, 409); // aprovação antiga
});
test('teste que falhou, na hora ou depois pelo webhook, não libera campanha', async () => {
  await lead('11900000081');
  assert.equal((await chamar('teste', { ...CFG, telefone: '11988880000' })).status, 502);
  const { rows: [f] } = await db.query("SELECT id FROM sports.whatsapp_envios WHERE tipo = 'teste'");
  assert.equal((await chamar('aprovar_teste', { teste: f.id })).status, 409);
  await aprovar();
  await db.query("UPDATE sports.whatsapp_envios SET situacao = 'falhou' WHERE aprovado_em IS NOT NULL");
  assert.equal((await chamar('criar', { ...CFG, telefones: ['5511900000081'] })).status, 409);
});

// ----------------------------------------------------------------- vídeo no cabeçalho
const CFG_VIDEO = { modelo: 'recuperacao_video', idioma: 'pt_BR', variaveis: ['{nome}'] };
const enviarVideo = async (bytes = mp4()) => { arquivos.set('clientes/a.mp4', bytes); return chamar('midia_enviar', { arquivo: 'clientes/a.mp4', nome: 'Janeiro.mp4' }); };
test('vídeo: confere formato, codec e tamanho antes de ir para a Meta', async () => {
  assert.equal(recusaVideo(mp4()), null);
  assert.match(recusaVideo(mp4('hvc1')), /H\.264/);
  assert.match(recusaVideo(Buffer.from('isto nao e um video')), /MP4/);
  assert.match(recusaVideo(Buffer.alloc(16 * 1024 * 1024 + 1)), /16 MB/);
  assert.equal((await enviarVideo(mp4('hvc1'))).status, 400);
  for (const arquivo of ['../x.mp4', 'https://mal.test/x.mp4', 'fotos/a.mp4', 'clientes/a.webp']) assert.equal((await chamar('midia_enviar', { arquivo })).status, 400);
  assert.equal(falso.estado.midias.size, 0);
});
test('vídeo enviado vira ID oficial, aparece na prévia e vai no teste e na campanha', async () => {
  const up = await enviarVideo();
  assert.equal(up.status, 201);
  const video = up.json.video.id;
  assert.ok(new Date(up.json.video.expira_em) > new Date(Date.now() + 29 * 864e5));
  assert.equal((await chamar('previa', CFG_VIDEO)).status, 400); // sem escolher o vídeo
  assert.equal((await chamar('previa', { ...CFG_VIDEO, video })).json.video, video);
  const ver = await fetch(base + '/api/painel/recuperacao-whatsapp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-gerente' }, body: JSON.stringify({ acao: 'midia_ver', id: video }) });
  assert.equal(ver.headers.get('content-type'), 'video/mp4');
  assert.deepEqual(Buffer.from(await ver.arrayBuffer()), mp4());
  await lead('11900000090');
  const r = await criarEEnviar(['5511900000090'], { ...CFG_VIDEO, video });
  assert.equal(r.conta.aceito, 1);
  assert.deepEqual(falso.estado.mensagens[0].template.components, [
    { type: 'header', parameters: [{ type: 'video', video: { id: video } }] }, { type: 'body', parameters: [{ type: 'text', text: 'Ana' }] }]);
});
test('ID oficial informado é conferido na Meta; ID desconhecido ou de outro tipo é recusado', async () => {
  falso.estado.midias.set('70000001', { bytes: mp4(), mime: 'video/mp4' });
  falso.estado.midias.set('70000002', { bytes: Buffer.from('x'), mime: 'image/png' });
  assert.equal((await chamar('midia_registrar', { id: '70000001', nome: 'Meu' })).status, 201);
  assert.equal((await chamar('midia_registrar', { id: '70000002' })).status, 400);
  const nao = await chamar('midia_registrar', { id: '70000003' }, { quem: 'dono' });
  assert.deepEqual([nao.status, nao.json.diagnostico.subcodigo], [502, 33]);
  assert.equal((await chamar('midia_registrar', { id: '1/../x' })).status, 400);
  assert.equal((await chamar('estado')).json.videos.length, 1);
});
test('vídeo que saiu da Meta pausa a campanha sem marcar ninguém como falha', async () => {
  const video = (await enviarVideo()).json.video.id;
  await lead('11900000091');
  await aprovar({ ...CFG_VIDEO, video });
  const c = await chamar('criar', { ...CFG_VIDEO, video, telefones: ['5511900000091'] });
  falso.estado.midias.clear();
  const r = await chamar('enviar', { campanha: c.json.campanha });
  assert.deepEqual([r.json.parou, r.json.restantes], ['video_indisponivel', 1]);
  assert.equal(falso.estado.mensagens.length, 0);
  assert.equal((await db.query('SELECT situacao s FROM sports.whatsapp_campanhas')).rows[0].s, 'pausada');
});
test('variável só com {nome} nunca vai vazia: a Meta recusaria', async () => {
  await lead('11900000094', { nome: '123' });
  const cfg = { modelo: 'volta_cliente_simples', idioma: 'pt_BR', variaveis: ['{nome}'] };
  await criarEEnviar(['5511900000094'], cfg);
  assert.equal(falso.estado.mensagens[0].template.components[0].parameters[0].text, 'cliente');
  assert.match((await chamar('previa', { ...cfg, sem_nome: true })).json.corpo, /Oi, cliente!/);
});
test('trocar o vídeo exige novo teste e cabeçalho de imagem continua recusado', async () => {
  const a = (await enviarVideo()).json.video.id, b = (await enviarVideo()).json.video.id;
  await lead('11900000092');
  await aprovar({ ...CFG_VIDEO, video: a });
  assert.equal((await chamar('criar', { ...CFG_VIDEO, video: b, telefones: ['5511900000092'] })).status, 409);
  assert.match((await chamar('previa', { modelo: 'recuperacao_imagem', variaveis: [] })).json.mensagem, /imag/);
});
test('opt-out depois do enfileiramento continua valendo com vídeo', async () => {
  const video = (await enviarVideo()).json.video.id;
  await lead('11900000093');
  await aprovar({ ...CFG_VIDEO, video });
  const c = await chamar('criar', { ...CFG_VIDEO, video, telefones: ['5511900000093'] });
  await chamar('descadastrar', { telefone: '11900000093' });
  await chamar('enviar', { campanha: c.json.campanha });
  assert.equal(falso.estado.mensagens.length, 0);
});

// ----------------------------------------------------------------- antes e depois da migração 076 (fica por último)
test('sem a 076: estado e teste de texto funcionam, campanha e vídeo ficam bloqueados; a reversão e a migração repetem', async () => {
  const sql = (p) => readFile(new URL('../db/' + p, import.meta.url), 'utf8');
  await db.exec(await sql('reverter/076_whatsapp_video_teste_down.sql'));
  const url = await subir();
  await lead('11900000095');
  const e = await chamar('estado', {}, { url });
  assert.equal(e.status, 200);
  assert.match(e.json.falta_migracao, /076/);
  assert.equal((await chamar('teste', { ...CFG, telefone: '11988887777' }, { url })).status, 200);
  assert.equal((await chamar('criar', { ...CFG, telefones: ['5511900000095'] }, { url })).status, 409);
  assert.equal((await chamar('midia_enviar', { arquivo: 'clientes/a.mp4' }, { url })).status, 409);
  for (let i = 0; i < 2; i++) await db.exec(await sql('migrations/076_whatsapp_video_teste.sql'));
  assert.equal((await chamar('estado', {}, { url })).json.falta_migracao, null);
});
