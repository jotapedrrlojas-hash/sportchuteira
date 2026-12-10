// Leads: importação em massa dos contatos de um formulário (migração 037, sc_leads_importar) e a leitura da lista
// colada no painel (admin-web/leads-contatos.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const modulo = async (nome) => import('data:text/javascript;base64,' + (await readFile(new URL('../admin-web/' + nome, import.meta.url))).toString('base64'));
const { lerContatos, normalizarWhatsapp } = await modulo('leads-contatos.js');

test('painel: lê a lista colada (Google Forms com títulos, planilha, CSV, só números)', () => {
  assert.equal(normalizarWhatsapp('(11) 91234-5678'), '5511912345678');
  assert.equal(normalizarWhatsapp('+55 21 3456-7890'), '552134567890');
  assert.equal(normalizarWhatsapp('011 91234-5678'), '5511912345678');
  for (const bad of ['', '1234', '(01) 91234-5678', '9123-4567']) assert.equal(normalizarWhatsapp(bad), null, bad);

  // Exportação do Google Forms: data/hora na 1ª coluna, títulos com pergunta.
  const forms = lerContatos('﻿"Carimbo de data/hora","Nome completo","Qual seu WhatsApp?","E-mail"\n' +
    '"10/12/2026 10:00:00","Silva, Maria","(11) 91234-5678","Maria@Email.com"\n' +
    '"10/12/2026 11:00:00","João","21 98765-4321",""\n' +
    '"10/12/2026 12:00:00","Sem contato","123",""\n' +
    '"10/12/2026 13:00:00","Maria de novo","11912345678",""\n');
  assert.equal(forms.cabecalho, true);
  assert.deepEqual(forms.validos.map(({ nome, whatsapp, email }) => [nome, whatsapp, email]),
    [['Silva, Maria', '5511912345678', 'maria@email.com'], ['João', '5521987654321', null]]);
  assert.deepEqual(forms.linhas.map((l) => l.erro), [null, null, 'invalido', 'repetido']);
  assert.equal(forms.linhas[2].linha, 4, 'número da linha no texto colado');

  // Colado do Google Planilhas (tabulação), sem títulos, colunas em qualquer ordem.
  const planilha = lerContatos('21987654321\tAna Paula\tana@x.com\n\n(31) 99999-0000\tBeto');
  assert.equal(planilha.cabecalho, false);
  assert.deepEqual(planilha.validos.map(({ nome, whatsapp, email }) => [nome, whatsapp, email]),
    [['Ana Paula', '5521987654321', 'ana@x.com'], ['Beto', '5531999990000', null]]);

  // Excel em português (ponto e vírgula) e lista só de números.
  assert.deepEqual(lerContatos('Nome;Telefone\nCaio;11 91111-2222').validos.map((l) => l.whatsapp), ['5511911112222']);
  assert.deepEqual(lerContatos('11912345678\n21987654321\n').validos.map((l) => [l.nome, l.whatsapp]), [[null, '5511912345678'], [null, '5521987654321']]);
  assert.deepEqual(lerContatos('').linhas, []);

  // Lista digitada à mão: vírgula numa linha, ponto e vírgula noutra, ou só espaço entre nome e número.
  assert.deepEqual(lerContatos('Ana, 11 95555-4444\nBeto; 21987650000; beto@x.com\nCarlos Lima 31 98888-7777\nsem numero').linhas.map((l) => [l.nome, l.whatsapp, l.email, l.erro]),
    [['Ana', '5511955554444', null, null], ['Beto', '5521987650000', 'beto@x.com', null], ['Carlos Lima', '5531988887777', null, null], ['sem numero', null, null, 'invalido']]);
});

test('sc_leads_importar: grava em massa, não duplica, completa o que faltava, exige consentimento e perfil', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  const files = (await readdir(dir)).filter((s) => s.endsWith('.sql')).sort();
  for (const n of files) await db.exec(await readFile(new URL(n, dir), 'utf8'));
  await db.exec(await readFile(new URL(files.find((f) => f.startsWith('037_')), dir), 'utf8')); // pode repetir

  const atendimento = randomUUID(), estoque = randomUUID();
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'atendimento'), ($2, 'estoque')", [atendimento, estoque]);
  // Já existe: lead do pop-up (só WhatsApp) e um do rodapé (só e-mail).
  await db.query("INSERT INTO sports.leads (whatsapp, origem, consentimento_em) VALUES ('5511912345678', 'popup', now())");
  await db.query("INSERT INTO sports.leads (nome, email, origem, consentimento_em) VALUES ('Bia', 'bia@x.com', 'rodape', now())");

  const rpc = async (who, dados) => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [who]);
    await db.exec('set role authenticated');
    try { return (await db.query('select public.sc_leads_importar($1::jsonb) r', [JSON.stringify(dados)])).rows[0].r; } finally { await db.exec('reset role'); }
  };
  const contatos = [
    { nome: '  Maria   Souza ', whatsapp: '5511912345678', email: 'maria@x.com' }, // completa o lead do pop-up
    { nome: 'Bia Lima', whatsapp: '5521987654321', email: 'BIA@x.com' },            // completa o lead do rodapé
    { nome: 'Caio', whatsapp: '5531999990000' },
    { nome: 'Lixo', whatsapp: '123', email: 'nao-e-email' },
  ];
  await assert.rejects(rpc(estoque, { consentimento: true, contatos }), { code: '42501' });
  await assert.rejects(rpc(atendimento, { contatos }), /autorizaram/);
  await assert.rejects(rpc(atendimento, { consentimento: true, origem: 'Form X!', contatos }), /Origem/);
  await assert.rejects(rpc(atendimento, { consentimento: true, contatos: [] }), /Nenhum contato/);
  await assert.rejects(rpc(atendimento, { consentimento: true, contatos: Array.from({ length: 2001 }, () => ({ whatsapp: '5511912345678' })) }), /2\.000/);

  assert.deepEqual(await rpc(atendimento, { consentimento: true, origem: 'formulario', contatos }), { novos: 1, atualizados: 2, ignorados: 1 });
  const { rows } = await db.query('SELECT nome, email, whatsapp, origem, status, cadastros FROM sports.leads ORDER BY id');
  assert.deepEqual(rows, [
    { nome: 'Maria Souza', email: 'maria@x.com', whatsapp: '5511912345678', origem: 'popup', status: 'novo', cadastros: 1 },
    { nome: 'Bia', email: 'bia@x.com', whatsapp: '5521987654321', origem: 'rodape', status: 'novo', cadastros: 1 },
    { nome: 'Caio', email: null, whatsapp: '5531999990000', origem: 'formulario', status: 'novo', cadastros: 1 },
  ]);
  // Importar a mesma lista de novo não duplica nada.
  assert.deepEqual(await rpc(atendimento, { consentimento: true, origem: 'formulario', contatos }), { novos: 0, atualizados: 3, ignorados: 1 });
  assert.equal((await db.query('SELECT count(*)::int n FROM sports.leads')).rows[0].n, 3);
  assert.deepEqual((await db.query("SELECT action, entity_id FROM sports.admin_audit WHERE action = 'leads_importar' ORDER BY id")).rows.map((r) => r.entity_id), ['formulario:1+2', 'formulario:0+3']);

  const painel = await readFile(new URL('../admin-web/leads.js', import.meta.url), 'utf8');
  assert.ok(painel.includes("'/rest/v1/rpc/sc_leads_importar'") && painel.includes('Importar contatos') && painel.includes('data-chamar'));
});
