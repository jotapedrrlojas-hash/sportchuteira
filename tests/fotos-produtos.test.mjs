import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  const nomes = (await readdir(dir)).filter((s) => s.endsWith('.sql')).sort();
  for (const nome of nomes) await db.exec(await readFile(new URL(nome, dir), 'utf8'));
  // A migração pode ser rodada de novo sem efeito colateral.
  await db.exec(await readFile(new URL('024_fotos_produtos.sql', dir), 'utf8'));
  const ids = { estoque: randomUUID(), atendimento: randomUUID() };
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'estoque'), ($2, 'atendimento')", [ids.estoque, ids.atendimento]);
  const { rows: [c] } = await db.query("INSERT INTO sports.categories (slug, name) VALUES ('campo-teste', 'Campo') RETURNING id");
  const { rows: [p] } = await db.query("INSERT INTO sports.products (category_id, slug, name) VALUES ($1, 'chuteira-teste', 'Chuteira Teste') RETURNING id", [c.id]);
  // Foto que já veio do catálogo (Google Drive).
  await db.query("INSERT INTO sports.product_images (product_id, storage_key, alt_text, position) VALUES ($1, 'catalogo/chuteira-teste-1.webp', 'Chuteira Teste', 0)", [p.id]);
  const fotos = (who = ids.estoque) => async (acao, dados = {}) => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [who]);
    await db.exec('set role authenticated');
    try { return (await db.query('select public.sc_fotos_produto($1, $2::jsonb) r', [acao, JSON.stringify({ slug: 'chuteira-teste', ...dados })])).rows[0].r; }
    finally { await db.exec('reset role'); }
  };
  return { db, ids, fotos, produto: p.id };
}

test('fotos do produto: adicionar várias, mudar capa, reordenar e tirar', async (t) => {
  const { db, fotos } = await setup(t);
  const f = fotos();
  let lista = await f('listar');
  assert.equal(lista.length, 1, 'foto do catálogo continua');

  lista = await f('adicionar', { chaves: ['fotos/chuteira-teste/2026-12-06-aaaa1111.webp', 'fotos/chuteira-teste/2026-12-06-bbbb2222.jpg'] });
  assert.deepEqual(lista.map((x) => x.posicao), [0, 1, 2]);
  assert.equal(lista[0].chave, 'catalogo/chuteira-teste-1.webp', 'novas fotos entram no fim');

  // Repetir a mesma chave não duplica.
  lista = await f('adicionar', { chaves: ['fotos/chuteira-teste/2026-12-06-bbbb2222.jpg'] });
  assert.equal(lista.length, 3);

  // Nova capa: a última foto vai para o início.
  const ids = lista.map((x) => x.id);
  lista = await f('ordenar', { ids: [ids[2], ids[0], ids[1]] });
  assert.equal(lista[0].chave, 'fotos/chuteira-teste/2026-12-06-bbbb2222.jpg');
  assert.deepEqual(lista.map((x) => x.posicao), [0, 1, 2]);

  // A capa usada pela loja e pelo painel acompanha a ordem.
  const { rows: [capa] } = await db.query("select (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) k from sports.products p where p.slug = 'chuteira-teste'");
  assert.equal(capa.k, 'fotos/chuteira-teste/2026-12-06-bbbb2222.jpg');

  // Tirar a capa: as posições são refeitas e a próxima vira capa.
  lista = await f('remover', { id: lista[0].id });
  assert.equal(lista.length, 2);
  assert.deepEqual(lista.map((x) => x.posicao), [0, 1]);
  assert.equal(lista[0].chave, 'catalogo/chuteira-teste-1.webp');

  const { rows: auditoria } = await db.query("select action from sports.admin_audit where action like 'fotos_%' order by id");
  assert.deepEqual(auditoria.map((a) => a.action), ['fotos_adicionar', 'fotos_adicionar', 'fotos_ordenar', 'fotos_remover']);
});

test('fotos do produto: validações e permissões', async (t) => {
  const { fotos, ids } = await setup(t);
  const f = fotos();
  await assert.rejects(f('adicionar', { chaves: ['fotos/outro-produto/a.webp'] }), /inválido/, 'só a pasta do próprio produto');
  await assert.rejects(f('adicionar', { chaves: ['banners/a.webp'] }), /inválido/);
  await assert.rejects(f('adicionar', { chaves: ['fotos/chuteira-teste/../x.webp'] }), /inválido/);
  await assert.rejects(f('adicionar', { chaves: ['fotos/chuteira-teste/a.svg'] }), /inválido/, 'sem SVG');
  await assert.rejects(f('adicionar', { chaves: [] }), /Nenhuma foto/);
  await assert.rejects(f('listar', { slug: 'nao-existe' }), /não encontrado/);

  // Limite de 16 por produto (já tem 1 do catálogo).
  const chaves = Array.from({ length: 16 }, (_, i) => `fotos/chuteira-teste/foto-${i}.webp`);
  await assert.rejects(f('adicionar', { chaves }), /Limite de 16/);
  assert.equal((await f('adicionar', { chaves: chaves.slice(0, 15) })).length, 16);

  // Ordem precisa conter exatamente as fotos do produto.
  const lista = await f('listar');
  await assert.rejects(f('ordenar', { ids: lista.slice(1).map((x) => x.id) }), /mudou/);
  await assert.rejects(f('ordenar', { ids: [lista[0].id, ...lista.slice(0, -1).map((x) => x.id)] }), /mudou/, 'sem repetir');

  // Atendimento não altera fotos.
  await assert.rejects(fotos(ids.atendimento)('listar'), (e) => e.code === '42501');
});
