// Fábrica de Criativos (migração 084): chave do Studio, regras do Storage, decisões e o que cada perfil pode fazer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { lerCodigo } from '../voidnexum-studio/compartilhado/conexao.ts';
import { codigoDeConexao, agrupar, nomeDoArquivo } from '../admin-web/fabrica-dados.mjs';

const mig = new URL('../db/migrations/', import.meta.url);
/** O pedaço do Supabase Storage que as regras usam: tabelas, RLS e foldername. */
export const STORAGE = `create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, metadata jsonb, unique (bucket_id, name));
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant usage on schema storage to anon, authenticated; grant select, insert, delete on storage.objects to anon, authenticated;`;

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to anon, authenticated;" + STORAGE);
  const files = (await readdir(mig)).filter((s) => s.endsWith('.sql')).sort();
  for (const n of files) await db.exec(await readFile(new URL(n, mig), 'utf8'));
  await db.exec(await readFile(new URL('084_fabrica_criativos.sql', mig), 'utf8')); // pode repetir
  const ids = { dono: randomUUID(), marketing: randomUUID(), estoque: randomUUID() };
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'superadmin'), ($2, 'marketing'), ($3, 'estoque')", Object.values(ids));
  const como = async (papel, quem, fn) => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [quem ?? '']);
    await db.exec('set role ' + papel);
    try { return await fn(); } finally { await db.exec('reset role'); }
  };
  const painel = (acao, dados = {}, quem = ids.dono) => como('authenticated', quem, async () => (await db.query('select public.sc_fabrica($1, $2::jsonb) r', [acao, JSON.stringify(dados)])).rows[0].r);
  const studio = (chave, acao, dados = {}) => como('anon', null, async () => (await db.query('select public.sc_estudio($1, $2, $3::jsonb) r', [chave, acao, JSON.stringify(dados)])).rows[0].r);
  const subir = (nome, tamanho, papel = 'anon', quem = null, bucket = 'criativos') => como(papel, quem, () =>
    db.query('insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3)', [bucket, nome, JSON.stringify({ size: tamanho })]));
  return { db, ids, como, painel, studio, subir };
}
const P1 = 'a'.repeat(16), P2 = 'b'.repeat(16);
const peca = (extra = {}) => ({ id: P1, nome: 'Dupla', tipo: 'imagem', formato: '1080x1080', status: 'concluido', progresso: 1, criado_em: new Date().toISOString(), ...extra });

test('chave: aparece uma vez, só o hash fica no banco, e desconectar corta na hora', async (t) => {
  const { db, ids, painel, studio, como } = await setup(t);
  const { id, chave } = await painel('conectar', { nome: 'PC da loja' });
  assert.match(chave, /^[0-9a-f]{64}$/);
  const guardado = JSON.stringify((await db.query('select * from sports.fabrica_estudios')).rows) + JSON.stringify((await db.query('select * from sports.admin_audit')).rows) + JSON.stringify(await painel('listar'));
  assert.ok(!guardado.includes(chave));
  await studio(chave, 'sincronizar', { motor: 'pronto', versao: '1' });
  assert.deepEqual((await painel('listar')).estudios.map((e) => [e.nome, e.online, 'chave_hash' in e]), [['PC da loja', true, false]]);
  await db.query("update sports.fabrica_estudios set visto_em = now() - interval '2 minutes'");
  assert.equal((await painel('listar')).estudios[0].online, false);
  for (const ruim of [null, '', 'f'.repeat(64), chave.slice(1)]) await assert.rejects(studio(ruim, 'sincronizar'), { code: '42501' });
  await assert.rejects(painel('conectar', { nome: 'x' }, ids.marketing), { code: '42501' });
  await assert.rejects(painel('listar', {}, ids.estoque), { code: '42501' });
  await assert.rejects(como('anon', null, () => db.query("select public.sc_fabrica('listar')")), { code: '42501' });
  await assert.rejects(como('anon', null, () => db.query('select * from sports.fabrica_pecas')), { code: '42501' });
  await painel('desconectar', { id });
  await assert.rejects(studio(chave, 'sincronizar'), { code: '42501' });
});

test('arquivos: só no endereço reservado, uma vez, e só quem tem perfil lê', async (t) => {
  const { db, ids, painel, studio, subir, como } = await setup(t);
  assert.deepEqual((await db.query("select public from storage.buckets where id = 'criativos'")).rows, [{ public: false }]);
  const { chave: k, id: estudio } = await painel('conectar', { nome: 'PC' });
  const { chave: k2 } = await painel('conectar', { nome: 'Outro' });
  await studio(k, 'sincronizar', { pecas: [peca(), peca({ id: P2, status: 'processando', progresso: 0.4, tipo: 'video', formato: '1080x1920' })] });
  await assert.rejects(studio(k, 'enviar', { id: P2, tipo: 'arquivo', tamanho: 10 }), /não está pronta/);
  await assert.rejects(studio(k, 'enviar', { id: P1, tipo: 'arquivo', tamanho: 52428801 }), /50 MB/);
  await assert.rejects(studio(k2, 'enviar', { id: P1, tipo: 'arquivo', tamanho: 10 }), /não encontrada/, 'um Studio não mexe na peça do outro');
  const { chave } = await studio(k, 'enviar', { id: P1, tipo: 'arquivo', tamanho: 1000 });
  assert.match(chave, new RegExp(`^${estudio}/[0-9a-f]{64}\\.png$`));
  await assert.rejects(subir(estudio + '/qualquer.png', 1000), { code: '42501' });
  await assert.rejects(subir(chave, 1000, 'anon', null, 'produtos'), /row-level security|foreign key/);
  await assert.rejects(subir(chave, 1000, 'authenticated', ids.dono), { code: '42501' });
  await assert.rejects(studio(k, 'enviado', { id: P1, chave }), /não chegou inteiro/);
  await subir(chave, 1000);
  await studio(k, 'enviado', { id: P1, chave });
  const ler = (papel, quem) => como(papel, quem, async () => (await db.query('select name from storage.objects')).rows.length);
  assert.deepEqual([await ler('anon', null), await ler('authenticated', ids.estoque), await ler('authenticated', ids.marketing)], [0, 0, 1]);
  await db.exec("delete from storage.objects");
  await assert.rejects(subir(chave, 1000), { code: '42501' }, 'o endereço usado não abre de novo');
  const l = await painel('listar');
  assert.deepEqual(l.pecas.map((p) => [p.nome, p.status, p.progresso, p.arquivo, p.tamanho]).sort(), [['Dupla', 'concluido', 1, chave, 1000], ['Dupla', 'processando', 0.4, null, null]]);
  assert.equal(l.usado, 1000);
  // Vencido ou de Studio desconectado: fechado.
  const { chave: c2 } = await studio(k, 'enviar', { id: P1, tipo: 'previa', tamanho: 10 });
  await db.query("update sports.fabrica_envios set expira_em = now() - interval '1 second' where chave = $1", [c2]);
  await assert.rejects(subir(c2, 10), { code: '42501' });
  const { chave: c3 } = await studio(k, 'enviar', { id: P1, tipo: 'previa', tamanho: 10 });
  await painel('desconectar', { id: estudio });
  await assert.rejects(subir(c3, 10), { code: '42501' });
});

test('espaço: a Fábrica para antes de tomar o Storage da loja', async (t) => {
  const { db, painel, studio } = await setup(t);
  const { chave: k } = await painel('conectar', { nome: 'PC' });
  await studio(k, 'sincronizar', { pecas: [peca(), peca({ id: P2 })] });
  await studio(k, 'enviar', { id: P1, tipo: 'arquivo', tamanho: 1 });
  await db.exec('update sports.fabrica_envios set tamanho = sports.fabrica_limite() - 100, usado = true');
  await assert.rejects(studio(k, 'enviar', { id: P2, tipo: 'arquivo', tamanho: 101 }), /espaço da Fábrica/);
  await studio(k, 'enviar', { id: P2, tipo: 'arquivo', tamanho: 100 });
});

test('decisões vão e voltam, sem eco, e removida não reaparece sozinha', async (t) => {
  const { db, ids, painel, studio, subir } = await setup(t);
  const { chave: k } = await painel('conectar', { nome: 'PC' });
  await studio(k, 'sincronizar', { pecas: [peca(), peca({ id: P2, status: 'processando' })] });
  let { pecas, versao } = await painel('listar');
  assert.equal((await painel('listar', { versao })).pecas, null, 'sem novidade, a lista não viaja');
  const [a, b] = ['concluido', 'processando'].map((s) => pecas.find((p) => p.status === s).id);
  await assert.rejects(painel('decidir', { ids: [b], decisao: 'aprovado' }), /prontas/);
  await assert.rejects(painel('decidir', { ids: [a], decisao: 'talvez' }), /inválida/);
  assert.deepEqual(await painel('decidir', { ids: [a, b], decisao: 'aprovado' }, ids.marketing), { mudou: 1 });
  let r = await studio(k, 'sincronizar', { cursor: 0 });
  assert.deepEqual(r.mudancas, [{ id: P1, decisao: 'aprovado', removida: false }]);
  assert.deepEqual((await studio(k, 'sincronizar', { cursor: r.cursor })).mudancas, []);
  // Decisão tomada no Studio aparece no painel e não volta para ele.
  r = await studio(k, 'sincronizar', { cursor: r.cursor, pecas: [peca({ decisao: 'rejeitado' })] });
  assert.deepEqual(r.mudancas, []);
  assert.equal((await painel('listar')).pecas.find((p) => p.id === a).decisao, 'rejeitado');
  const { chave } = await studio(k, 'enviar', { id: P1, tipo: 'arquivo', tamanho: 5 });
  await subir(chave, 5); await studio(k, 'enviado', { id: P1, chave });
  await painel('remover', { id: a });
  const l = await painel('listar');
  assert.deepEqual([l.pecas.length, l.usado, l.limpar], [1, 0, [chave]]);
  await painel('limpo', { chaves: [chave] });
  assert.deepEqual((await painel('listar')).limpar, []);
  r = await studio(k, 'sincronizar', { cursor: r.cursor, pecas: [peca()] });
  assert.deepEqual(r.mudancas, [{ id: P1, decisao: 'rejeitado', removida: true }]);
  assert.equal((await painel('listar')).pecas.length, 1);
  await studio(k, 'sincronizar', { cursor: r.cursor, pecas: [peca({ reenviar: true })] });
  assert.equal((await painel('listar')).pecas.length, 2);
  for (const ruim of [{ id: '../x' }, { tipo: 'exe' }, { formato: '<b>' }, { progresso: 9 }, { nome: '' }]) await assert.rejects(studio(k, 'sincronizar', { pecas: [peca(ruim)] }));
  await assert.rejects(studio(k, 'sincronizar', { pecas: Array(51).fill(peca()) }), /50 peças/);
  assert.ok((await db.query("select count(*)::int n from sports.admin_audit where action like 'fabrica.%'")).rows[0].n >= 3);
});

test('a reversão tira tudo e a migração pode voltar', async (t) => {
  const { db } = await setup(t);
  await db.exec(await readFile(new URL('../db/reverter/084_fabrica_criativos_down.sql', import.meta.url), 'utf8'));
  assert.equal((await db.query("select count(*)::int n from pg_policies where policyname like 'sc_fabrica%'")).rows[0].n, 0);
  assert.equal((await db.query("select to_regclass('sports.fabrica_pecas') r")).rows[0].r, null);
  await db.exec(await readFile(new URL('084_fabrica_criativos.sql', mig), 'utf8'));
});

test('código de conexão: o que o painel gera, o Studio lê; endereço estranho é recusado', () => {
  const chave = 'c'.repeat(64);
  const url = 'https://abcdefghijklmnopqrst.supabase.co';
  assert.deepEqual(lerCodigo(codigoDeConexao({ url, apikey: 'sb_publishable_x', chave })), { url, apikey: 'sb_publishable_x', chave });
  for (const ruim of ['http://abcdefghijklmnopqrst.supabase.co', 'https://supabase.co.mal.com', 'https://mal.com', 'https://u:p@abcdefghijklmnopqrst.supabase.co'])
    assert.throws(() => lerCodigo(codigoDeConexao({ url: ruim, apikey: 'x', chave })), /não é da loja/);
  for (const ruim of ['', 'abc', 'SCF1.@@', 'SCF1.' + btoa('{}')]) assert.throws(() => lerCodigo(ruim), /código/i);
});

test('lotes: junta por lote e Studio, soma o andamento e nomeia o arquivo sem surpresa', () => {
  const b = { estudio: 'e', lote: 'l', lote_nome: 'Craques', status: 'concluido', decisao: 'pendente', progresso: 1, criado_em: '2027-01-01T10:00:00Z' };
  const g = agrupar([{ ...b, id: 1 }, { ...b, id: 2, status: 'processando', progresso: 0.5 }, { ...b, id: 3, lote: null, nome: 'Solta' }, { ...b, id: 4, estudio: 'outro' }]);
  assert.deepEqual(g.map((x) => [x.nome, x.pecas.length, x.progresso, x.prontas]), [['Craques', 2, 0.75, 1], ['Solta', 1, 1, 1], ['Craques', 1, 1, 1]]);
  assert.equal(nomeDoArquivo({ id: 7, nome: 'Dupla Mbappé / "x" ', formato: '1080x1080', tipo: 'imagem' }), 'dupla-mbappe-x-1080x1080-7.png');
});
