import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import express from 'express';
import sharp from 'sharp';
import { PGlite } from '@electric-sql/pglite';
import { atender } from '../admin-web/sons-avisos.mjs';
import { TEXTOS, preencher, montarAviso, validarTexto } from '../admin-web/textos-aviso.mjs';
import { createResumoIA, numerosInventados } from '../server/resumo-ia.mjs';
import { pushoverConfig, createPushover } from '../server/pushover.mjs';
import { createNotificacoesPainel } from '../server/notificacoes-painel.mjs';

// ------------------------------------------------------------------ som de venda
test('open panel: the sale sound plays once per notice, never when off, locked or late', async () => {
  let tocou = 0, memoria = null;
  const d = { agora: () => 1000, pronto: async () => true, tocar: () => { tocou++; }, ligado: true, ler: () => memoria, gravar: (_, v) => { memoria = v; } };
  assert.equal(await atender({ id: 'a', ate: 1500 }, d), true);
  assert.equal(await atender({ id: 'a', ate: 1500 }, d), true, 'delivered twice: handled, not replayed');
  assert.equal(tocou, 1);
  assert.equal(await atender({ id: 'b', ate: 1500 }, { ...d, ligado: false }), false);
  assert.equal(await atender({ id: 'b', ate: 1500 }, { ...d, pronto: async () => false }), false, 'browser has not released audio');
  assert.equal(await atender({ id: 'b', ate: 900 }, d), false, 'frozen tab that woke up late');
  assert.equal(tocou, 1);
  memoria = 'x{';
  assert.equal(await atender({ id: 'b', ate: 1500 }, d), true);
});

const codigo = await readFile(new URL('../admin-web/sw.js', import.meta.url), 'utf8');
/** Service worker real, com navegador simulado. */
async function push(dados, abas = []) {
  const ouvintes = {}, mostradas = [], perguntas = [];
  const clientes = abas.map(({ url = 'https://p.test/admin#/', focused = false, visibilityState = 'visible', responde }, i) => ({ url, focused, visibilityState,
    postMessage: (_msg, [porta]) => { perguntas.push(i); if (responde !== undefined) porta.postMessage({ tocou: responde }); porta.close(); } }));
  const self = { addEventListener: (n, f) => { ouvintes[n] = f; }, clients: { matchAll: async () => clientes }, registration: { showNotification: async (titulo, o) => { mostradas.push({ titulo, ...o }); } } };
  vm.runInNewContext(codigo, { self, MessageChannel, setTimeout, clearTimeout, URL, Date });
  let fim;
  ouvintes.push({ data: { json: () => dados }, waitUntil: (p) => { fim = p; } });
  await fim;
  assert.equal(mostradas.length, 1, 'the notification is always shown (userVisibleOnly)');
  return { silent: mostradas[0].silent, perguntas };
}
const aviso = (extra = {}) => ({ titulo: 'T', corpo: 'C', url: '#/pedidos', tag: 'venda-1', tipo: 'venda', em: Date.now(), ...extra });

test('push: only a paid sale uses the panel sound, in one tab; everything else keeps the phone default sound', async () => {
  assert.deepEqual(await push(aviso(), [{ responde: true, visibilityState: 'hidden' }, { responde: true, focused: true }]), { silent: true, perguntas: [1] });
  assert.deepEqual(await push(aviso(), [{ responde: false, focused: true }, { responde: true }]), { silent: true, perguntas: [0, 1] }, 'locked tab: asks the next one');
  for (const tipo of ['pagamento', 'lead', 'resumo', 'revisao', 'teste']) assert.deepEqual(await push(aviso({ tipo }), [{ responde: true }]), { silent: false, perguntas: [] }, tipo);
  assert.deepEqual(await push(aviso()), { silent: false, perguntas: [] }, 'panel closed');
  assert.equal((await push(aviso(), [{}])).silent, false, 'frozen tab: default sound after the wait');
  assert.deepEqual(await push(aviso({ em: Date.now() - 10 * 60_000 }), [{ responde: true }]), { silent: false, perguntas: [] }, 'old notice');
  assert.deepEqual((await push(aviso(), [{ url: 'https://p.test/produto/x', responde: true }])).perguntas, []);
});

// ------------------------------------------------------------------ textos
test('texts: fields are filled, parts without a value disappear and every ready-made style is valid', () => {
  assert.equal(preencher('Pedido #{pedido} · {metodo}\n{produto}\nHoje: {vendas_hoje}', { pedido: '7', metodo: null, produto: '', vendas_hoje: '1 venda' }), 'Pedido #7\nHoje: 1 venda');
  assert.equal(preencher('{produto}', { produto: '{valor} $& x' }), '{valor} $& x', 'values are never read as templates');
  assert.deepEqual(montarAviso('venda', { valor: 'R$ 10,00' }, { titulo: '{metodo}', corpo: 'ok' }), { titulo: '💰 Venda paga · R$ 10,00', corpo: 'ok' }, 'empty title falls back');
  for (const [tipo, t] of Object.entries(TEXTOS)) {
    assert.deepEqual(Object.keys(t.exemplo).sort(), Object.keys(t.campos).sort());
    for (const e of Object.values(t.estilos)) {
      assert.deepEqual(validarTexto(tipo, e), { texto: e });
      assert.ok(!/[{}]/.test(Object.values(montarAviso(tipo, t.exemplo, e)).join()));
    }
  }
  assert.match(validarTexto('venda', { titulo: 'Oi {cliente}', corpo: '' }).erro, /\{cliente\} não existe/);
  assert.match(validarTexto('venda', { titulo: ' ', corpo: 'x' }).erro, /título/);
  assert.match(validarTexto('venda', { titulo: 'x'.repeat(121), corpo: '' }).erro, /longo/);
  assert.ok(validarTexto('constructor', { titulo: 'x' }).erro);
});

// ------------------------------------------------------------------ IA dos resumos
const resposta = (titulo, corpo, stop_reason = 'end_turn') => ({ stop_reason, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ titulo, corpo }) }] });
test('AI summary: only numbers from the data pass; refusal, cut-off and API errors become errors', async () => {
  const base = { titulo: '🌙 Fechamento: 3 vendas · R$ 1.049,70', corpo: 'ticket médio R$ 349,90' };
  assert.deepEqual(numerosInventados('3 vendas, R$ 1.049,70 e 15% off', base.titulo), ['15']);
  const pedidos = [];
  const ia = (r) => createResumoIA({ client: { beta: { messages: { create: async (...a) => { pedidos.push(a); if (r instanceof Error) throw r; return r; } } } } });
  assert.deepEqual(await ia(resposta(' 3  no placar ', 'R$ 1.049,70.'))({ turno: 'noite', base, anteriores: [{ titulo: 'Ontem', corpo: 'foi assim' }], estilo: 'narrador' }), { titulo: '3 no placar', corpo: 'R$ 1.049,70.' });
  const [corpo, opcoes] = pedidos[0];
  assert.match(corpo.messages[0].content, /R\$ 1\.049,70[\s\S]*Ontem\nfoi assim[\s\S]*narrador/);
  assert.deepEqual(opcoes, { timeout: 18_000, maxRetries: 0 });
  const falha = (r) => ia(r)({ turno: 'noite', base }).then(() => null, (e) => e.code);
  assert.equal(await falha(resposta('4 vendas', 'x')), 'numero_inventado');
  assert.equal(await falha(resposta('a', 'b', 'refusal')), 'recusado');
  assert.equal(await falha(resposta('a', 'b', 'max_tokens')), 'incompleto');
  assert.equal(await falha(resposta('', 'b')), 'tamanho');
  assert.equal(await falha(Object.assign(new Error('x'), { status: 401 })), 'chave_invalida');
  assert.equal(await falha(new Error('timeout')), 'sem_resposta');
});

// ------------------------------------------------------------------ lucro, ROAS e ROI no resumo
test('summary: ad spend, profit and ROI match the dashboard, and doubtful numbers are left out', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select null::uuid$$;');
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const f of (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(f, dir), 'utf8'));
  const n = createNotificacoesPainel({ db, verifyToken: async () => null, now: () => new Date('2026-12-13T18:00:00Z') });
  const linha = async (turno = 'tarde') => (await n.montarResumo(turno)).corpo.split('\n').find((l) => /Anúncios|lucro|prejuízo|Lucro/.test(l)) ?? '';
  const sinc = (em, ok = true) => db.query(`INSERT INTO sports.ads_sincronizacao (plataforma, ok, sincronizado_em) VALUES ('tiktok', $1, $2)
    ON CONFLICT (plataforma) DO UPDATE SET ok = excluded.ok, sincronizado_em = excluded.sincronizado_em`, [ok, em]);
  assert.equal(await linha(), '', 'nothing sold, nothing spent');
  await db.query("INSERT INTO sports.pix_avulso (amount_cents, description, payer_email, status, paid_at) VALUES (30000, 'Troca', 'a@x.test', 'paid', '2026-12-13T15:00:00Z')");
  assert.equal(await linha(), '💰 lucro estimado R$ 300,00', 'no ads: no ROAS or ROI');
  await db.query("INSERT INTO sports.ads_gastos_manuais (plataforma, campanha, dia, valor_cents) VALUES ('meta', 'c', '2026-12-13', 12000), ('meta', 'c', '2026-12-12', 5000)");
  assert.equal(await linha(), '💸 Anúncios R$ 120,00 · ROAS 2,5 · lucro estimado R$ 180,00 · ROI 150%');
  assert.equal(await linha('manha'), '💸 Anúncios R$ 50,00 · ROAS 0 · prejuízo estimado R$ 50,00 · ROI negativo de 100%');
  // TikTok: sem o gasto atualizado, nada de lucro.
  const velho = '💸 Lucro e ROI indisponíveis: gasto do TikTok desatualizado';
  await sinc('2026-12-13T09:00:00Z');
  assert.equal(await linha(), velho, 'only the 6 am sync: today is incomplete');
  assert.match(await linha('manha'), /prejuízo/, 'yesterday was already closed at 6 am');
  await sinc('2026-12-13T17:45:00Z');
  assert.match(await linha(), /ROI 150%/);
  await sinc('2026-12-13T17:45:00Z', false);
  assert.equal(await linha(), velho, 'failed sync');
  // Venda sem custo cadastrado: ROAS sim, lucro não.
  await sinc('2026-12-13T17:45:00Z');
  await db.exec(`create or replace function sports.dashboard_resultado(inicio date, fim date) returns jsonb language sql as
    $$ select '{"pedidos_valor": 30000, "anuncios": 12000, "custo_incompleto": 1}'::jsonb $$`);
  assert.equal(await linha(), '💸 Anúncios R$ 120,00 · ROAS 2,5 · lucro indisponível: 1 venda sem custo cadastrado');
  await db.exec('drop function sports.dashboard_resultado(date, date)');
  assert.equal(await linha(), '', 'without migration 058 the summary still goes out');
});

test('vercel.json refreshes the TikTok spend shortly before the afternoon and evening summaries', async () => {
  const { crons } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(crons.filter((c) => c.path === '/api/cron/tiktok-ads').map((c) => c.schedule), ['0 9 * * *', '45 17 * * *', '45 23 * * *']);
});

// ------------------------------------------------------------------ servidor com banco real (PGlite)
test('server: admins edit texts and AI; events and summaries use them; without migration 065 or with AI down, defaults go out', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select null::uuid$$;');
  const dir = new URL('../db/migrations/', import.meta.url);
  const sql = (f) => readFile(new URL(f, dir), 'utf8');
  for (const f of (await readdir(dir)).filter((n) => n.endsWith('.sql') && n < '065').sort()) await db.exec(await sql(f));
  const ids = { dono: randomUUID(), gerente: randomUUID() };
  await db.query("INSERT INTO sports.admins (subject_id, role, active) VALUES ($1, 'superadmin', true), ($2, 'gerente', true)", [ids.dono, ids.gerente]);
  for (const id of Object.values(ids)) await db.query("INSERT INTO sports.push_inscricoes (admin_id, endpoint, p256dh, auth, tipos) VALUES ($1, $2, $3, $4, '{venda,resumo}')", [id, 'https://web.push.apple.com/' + id, 'A'.repeat(87), 'B'.repeat(22)]);
  const enviados = []; let ia = async () => ({ titulo: 'IA', corpo: 'texto' }), chamadasIa = 0;
  const logs = [];
  const n = createNotificacoesPainel({ db, push: { publicKey: 'k', send: async (_s, m) => { enviados.push(m); return { ok: true }; } }, verifyToken: async (x) => ids[x], cronSecret: 'segredo',
    resumoIa: (p) => { chamadasIa++; return ia(p); }, log: (...a) => logs.push(a), now: () => new Date('2026-12-13T18:00:00Z') });
  const s = express().use(n.router).listen(0, '127.0.0.1');
  t.after(() => s.close());
  await new Promise((ok) => s.once('listening', ok));
  const call = async (path, body, token = 'dono') => {
    const r = await fetch(`http://127.0.0.1:${s.address().port}/api/painel/notificacoes${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const modelo = { tipo: 'pix_avulso', titulo: 'Pix recebido!', corpo: 'Valor: {valor}' };

  // Sem a 065: texto padrão e aviso para rodar a migração.
  assert.equal((await call('/estado')).json.textos.migracao, false);
  assert.equal((await call('/config', { modelo })).status, 409);
  await n.evento({ tipo: 'pix_avulso', id: 1, cents: 15000 });
  assert.equal(enviados[0].titulo, '💰 Pix avulso pago · R$ 150,00');

  for (let i = 0; i < 2; i++) await db.exec(await sql('065_textos_notificacoes.sql')); // pode repetir
  assert.equal((await call('/config', { modelo }, 'gerente')).status, 403);
  assert.equal((await call('/estado', null, 'gerente')).json.textos, undefined);
  assert.equal((await call('/config', { modelo: { ...modelo, corpo: '{cliente}' } })).status, 400);
  assert.equal((await call('/config', {})).status, 400);
  assert.equal((await call('/config', { modelo })).status, 200);
  assert.equal((await call('/config', { modelo: { tipo: 'venda', titulo: 'Venda aprovada!', corpo: '' } })).status, 200);
  assert.deepEqual(Object.keys((await call('/estado')).json.textos.modelos).sort(), ['pix_avulso', 'venda'], 'saving one keeps the other');
  enviados.length = 0;
  await n.evento({ tipo: 'pix_avulso', id: 2, cents: 15000 });
  assert.deepEqual([enviados[0].titulo, enviados[0].corpo, enviados[0].tipo], ['Pix recebido!', 'Valor: R$ 150,00', 'venda']);

  // Ícone do app: público, regravado em PNG quadrado; imagem inválida não troca nada; nulo volta ao padrão.
  const icone = async (lado) => { const r = await fetch(`http://127.0.0.1:${s.address().port}/api/painel/notificacoes/icone/${lado}`); return { status: r.status, dados: Buffer.from(await r.arrayBuffer()) }; };
  const cor = async (png) => [...(await sharp(png).resize(1, 1).removeAlpha().raw().toBuffer())];
  const original = (await icone(180)).dados;
  assert.equal((await sharp(original).metadata()).width, 180);
  const vermelho = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#ff0000' } }).jpeg().toBuffer();
  assert.equal((await call('/icone', { imagem: vermelho.toString('base64') }, 'gerente')).status, 403);
  assert.equal((await call('/icone', { imagem: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"/>').toString('base64') })).status, 400);
  assert.equal((await call('/icone', { imagem: 'não é base64' })).status, 400);
  assert.equal((await call('/icone', {})).status, 400);
  assert.equal((await call('/icone', { imagem: vermelho.toString('base64') + '' })).status, 200);
  const m = await sharp((await icone(512)).dados).metadata();
  assert.deepEqual([m.format, m.width, m.height], ['png', 512, 512]);
  const [r, g] = await cor((await icone(180)).dados);
  assert.ok(r > 240 && g < 15);
  assert.equal((await call('/estado')).json.textos.icone, true);
  const grande = await sharp(Buffer.from(Array.from({ length: 400 * 400 * 3 }, (_, i) => (i * 7919) % 251)), { raw: { width: 400, height: 400, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
  assert.equal((await call('/icone', { imagem: grande.toString('base64') })).status, 200, 'bigger than the 4 kB limit of the other routes');
  assert.equal((await call('/icone', { imagem: null })).status, 200);
  assert.deepEqual((await icone(180)).dados, original);
  assert.equal((await icone(999)).status, 404);

  // Exemplo: só para quem pediu, marcado como exemplo.
  enviados.length = 0;
  assert.equal((await call('/teste', { modelo, endpoint: 'https://web.push.apple.com/' + ids.dono })).status, 200);
  assert.deepEqual(enviados.map((m) => m.titulo), ['Pix recebido! (exemplo)']);
  assert.equal((await call('/teste', { modelo }, 'gerente')).status, 403);

  // IA desligada (padrão): resumo fixo, sem chamada paga. Ligada: texto da IA; repetido não paga de novo.
  await n.enviarResumo('manha');
  assert.match(enviados.at(-1).titulo, /Bom dia/);
  assert.equal(chamadasIa, 0);
  assert.equal((await call('/config', { resumo: { ia: true, estilo: 'narrador' } })).status, 200);
  await n.enviarResumo('tarde');
  assert.equal(enviados.at(-1).titulo, 'IA');
  assert.equal((await n.enviarResumo('tarde')).duplicado, true);
  assert.equal(chamadasIa, 1);
  ia = async (p) => ({ titulo: p.estilo, corpo: String(p.anteriores.length) });
  assert.deepEqual((await call('/previa-resumo', { turno: 'noite', estilo: 'seco' })).json, { titulo: 'seco', corpo: '2' });
  assert.equal((await call('/previa-resumo', { turno: 'noite' }, 'gerente')).status, 403);
  ia = async () => { throw Object.assign(new Error('x'), { code: 'chave_invalida' }); };
  assert.match((await call('/previa-resumo', { turno: 'noite' })).json.erro, /recusada/);
  await n.enviarResumo('noite');
  assert.match(enviados.at(-1).titulo, /Fechamento do dia/, 'AI down: the fixed summary still goes out');
  assert.deepEqual(logs.at(-1), ['notificacoes.resumo_ia', 'chave_invalida']);

  await db.exec(await readFile(new URL('../reverter/065_textos_notificacoes_down.sql', dir), 'utf8'));
  await n.evento({ tipo: 'pix_avulso', id: 3, cents: 15000 });
  assert.equal(enviados.at(-1).titulo, '💰 Pix avulso pago · R$ 150,00', 'rollback: back to the default text');
});

// ------------------------------------------------------------------ Pushover e disparo manual
test('Pushover: config never shows values; documented request; errors become codes', async () => {
  const token = 'a'.repeat(30), user = 'u'.repeat(30);
  assert.equal(pushoverConfig({}), null);
  assert.match(pushoverConfig({ PUSHOVER_TOKEN: token }).error, /Falta PUSHOVER_USER/);
  const curto = pushoverConfig({ PUSHOVER_TOKEN: 'segredo', PUSHOVER_USER: user }).error;
  assert.ok(/PUSHOVER_TOKEN inválido/.test(curto) && !curto.includes('segredo'));
  assert.ok(pushoverConfig({ PUSHOVER_TOKEN: token, PUSHOVER_USER: user, PUSHOVER_SOM: 'meu som' }).error);
  const cfg = pushoverConfig({ PUSHOVER_TOKEN: token, PUSHOVER_USER: user });
  assert.deepEqual(cfg, { token, user, som: 'cashregister' });
  const pedidos = [];
  const com = (status, json) => createPushover(cfg, { fetch: async (url, o) => { pedidos.push([url, o]); if (!status) throw Error('rede'); return new Response(JSON.stringify(json), { status }); } });
  assert.deepEqual(await com(200, { status: 1 }).send({ titulo: 'Só título', corpo: '' }), { ok: true });
  assert.equal(pedidos[0][0], 'https://api.pushover.net/1/messages.json');
  assert.deepEqual(JSON.parse(pedidos[0][1].body), { token, user, sound: 'cashregister', title: 'Só título', message: 'Só título' });
  assert.equal((await com(400, { status: 0, user: 'invalid' }).send({ titulo: 't', corpo: 'c' })).codigo, 'usuario_invalido');
  assert.equal((await com(429, {}).send({ titulo: 't', corpo: 'c' })).codigo, 'limite');
  assert.equal((await com(0).send({ titulo: 't', corpo: 'c' })).codigo, 'sem_resposta');
});

test('manual notice and sales: right devices, no duplicates with Pushover, and nothing is lost when it fails', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select null::uuid$$;');
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const f of (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(f, dir), 'utf8'));
  const ids = { dono: randomUUID(), gerente: randomUUID() };
  await db.query("INSERT INTO sports.admins (subject_id, role, active) VALUES ($1, 'superadmin', true), ($2, 'gerente', true)", [ids.dono, ids.gerente]);
  // O dono desmarcou "Venda paga" no painel, para não receber em dobro com o Pushover.
  for (const [quem, tipos] of [['dono', '{resumo}'], ['gerente', '{venda}']]) await db.query('INSERT INTO sports.push_inscricoes (admin_id, endpoint, p256dh, auth, tipos) VALUES ($1, $2, $3, $4, $5)', [ids[quem], 'https://web.push.apple.com/' + quem, 'A'.repeat(87), 'B'.repeat(22), tipos]);
  let web = [], cel = [], estado = { ok: true };
  const montar = async (pushover) => {
    const n = createNotificacoesPainel({ db, push: { publicKey: 'k', send: async (s, m) => { web.push([s.endpoint.split('/').pop(), m]); return { ok: true }; } }, verifyToken: async (x) => ids[x], log: () => {}, pushover });
    const s = express().use(n.router).listen(0, '127.0.0.1');
    t.after(() => s.close());
    await new Promise((ok) => s.once('listening', ok));
    return { n, disparar: async (body, token = 'dono') => {
      web = []; cel = [];
      const r = await fetch(`http://127.0.0.1:${s.address().port}/api/painel/notificacoes/disparar`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, json: await r.json(), web: web.map(([q]) => q).sort().join(), cel: cel.length };
    } };
  };
  const msg = { titulo: 'Bora vender! 🔥', corpo: 'Linha 1\nlinha {livre}' };
  const sem = await montar(null);
  assert.equal((await sem.disparar(msg, 'gerente')).status, 403);
  assert.equal((await sem.disparar({ titulo: ' ' })).status, 400);
  let r = await sem.disparar(msg);
  assert.deepEqual([r.status, r.web, r.json.enviados], [200, 'dono', 1]);
  assert.deepEqual([web[0][1].titulo, web[0][1].corpo, web[0][1].tipo], [msg.titulo, msg.corpo, 'aviso']);
  r = await sem.disparar({ ...msg, equipe: true, cash: true });
  assert.equal(r.web, 'dono,gerente', 'everyone, whatever they chose to receive');
  assert.equal(web[0][1].tipo, 'venda', 'sale sound when the panel is open');

  const com = await montar({ send: async (m) => { cel.push(m); return estado; } });
  r = await com.disparar(msg);
  assert.deepEqual([r.web, r.cel], ['dono', 0], 'no sale sound: normal notice');
  r = await com.disparar({ ...msg, cash: true });
  assert.deepEqual([r.web, r.cel, r.json.enviados], ['', 1, 1]);
  r = await com.disparar({ ...msg, cash: true, equipe: true });
  assert.deepEqual([r.web, r.cel], ['gerente', 1]);
  web = []; cel = [];
  await com.n.evento({ tipo: 'pix_avulso', id: 1, cents: 15000 });
  assert.deepEqual([web.map(([q]) => q).join(), cel.length, cel[0].titulo], ['gerente', 1, '💰 Pix avulso pago · R$ 150,00']);
  await com.n.evento({ tipo: 'pix_avulso', id: 1, cents: 15000 });
  assert.equal(cel.length, 1, 'repeated event: not sent twice');

  estado = { ok: false, codigo: 'token_invalido' };
  r = await com.disparar({ ...msg, cash: true });
  assert.deepEqual([r.status, r.web, r.json.pushover], [200, 'dono', 'token_invalido']);
  web = [];
  await com.n.evento({ tipo: 'pix_avulso', id: 2, cents: 15000 });
  assert.equal(web.map(([q]) => q).sort().join(), 'dono,gerente', 'Pushover down: the owner still gets the sale');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM sports.push_envios WHERE tipo = 'aviso'")).rows[0].n, 6, 'kept in the history');
});
