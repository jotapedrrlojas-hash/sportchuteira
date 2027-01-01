import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { BancoStore, configurarLimiteBanco, limitar } from '../server/limite-banco.mjs';

const pg = (db) => ({ query: (sql, params) => db.query(sql, params) });
const migracao = (n) => readFile(new URL('../db/' + n, import.meta.url), 'utf8');

test('BancoStore: counts in the database shared by two instances, resets after the window, stores no raw IP', async (t) => {
  const db = new PGlite();
  t.after(() => { configurarLimiteBanco(null); return db.close(); });
  await db.exec('create schema sports; create role anon; create role authenticated;');
  await db.exec(await migracao('migrations/047_limite_tentativas.sql'));
  configurarLimiteBanco(pg(db));
  const a = new BancoStore('login-admin'), b = new BancoStore('login-admin'), outro = new BancoStore('leads');
  // Janela longa: com a máquina carregada, uma janela curta vence entre uma chamada e outra e a contagem recomeça.
  for (const s of [a, b, outro]) s.init({ windowMs: 60_000 });
  assert.equal((await a.increment('203.0.113.9')).totalHits, 1);
  assert.equal((await b.increment('203.0.113.9')).totalHits, 2, 'segunda instância vê a contagem da primeira');
  assert.equal((await outro.increment('203.0.113.9')).totalHits, 1, 'limites com nomes diferentes não se misturam');
  await a.decrement('203.0.113.9');
  assert.equal((await a.increment('203.0.113.9')).totalHits, 2);
  const { rows } = await db.query('select chave from sports.rate_limits');
  assert.ok(rows.every((r) => /^[0-9a-f]{40}$/.test(r.chave) && !r.chave.includes('203')));
  const { rows: [janela] } = await db.query("select bool_and(reset_em > now() and reset_em <= now() + interval '60 seconds') as ok from sports.rate_limits");
  assert.equal(janela.ok, true, 'o vencimento segue o windowMs');
  // Vence a janela direto no banco, sem esperar o relógio.
  await db.query("update sports.rate_limits set reset_em = now() - interval '1 second'");
  const nova = await a.increment('203.0.113.9');
  assert.equal(nova.totalHits, 1, 'janela vencida recomeça');
  assert.ok(nova.resetTime > new Date(), 'e ganha um novo vencimento');
  await a.resetKey('203.0.113.9');
  assert.equal((await b.increment('203.0.113.9')).totalHits, 1);
});

test('BancoStore: falls back to memory when the table is missing, without blocking requests', async (t) => {
  const erros = [];
  configurarLimiteBanco({ query: async () => { throw Object.assign(Error('relation does not exist'), { code: '42P01' }); } });
  t.after(() => configurarLimiteBanco(null));
  const s = new BancoStore('rastreio', { log: (...a) => erros.push(a) });
  s.init({ windowMs: 60_000 });
  assert.equal((await s.increment('1.2.3.4')).totalHits, 1);
  assert.equal((await s.increment('1.2.3.4')).totalHits, 2);
  assert.deepEqual(erros, [['limite.banco', '42P01']], 'registra a falha uma vez e fica na memória');
});

test('limitar(): blocks with 429 after the limit through an express app', async (t) => {
  const db = new PGlite();
  t.after(() => { configurarLimiteBanco(null); return db.close(); });
  await db.exec('create schema sports; create role anon; create role authenticated;');
  await db.exec(await migracao('migrations/047_limite_tentativas.sql'));
  configurarLimiteBanco(pg(db));
  const app = express();
  app.post('/x', limitar('teste', { windowMs: 60_000, limit: 2, standardHeaders: false, legacyHeaders: false }), (_q, r) => r.send('ok'));
  const server = app.listen(0);
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/x`;
  const st = [];
  for (let i = 0; i < 3; i++) st.push((await fetch(url, { method: 'POST' })).status);
  assert.deepEqual(st, [200, 200, 429]);
  await db.exec(await migracao('reverter/047_limite_tentativas_down.sql'));
  assert.equal((await db.query("select to_regclass('sports.rate_limits') t")).rows[0].t, null);
});
