import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { metaRoutes } from '../server/meta-ads.mjs';

test('Meta exige sessão e perfil ativo de marketing e não oferece GET', async t => {
  let role = 'atendimento';
  const db = { query: async sql => {
    if (sql.includes('sports.admins')) {
      assert.match(sql, /active/);
      return { rows: [{ role }] };
    }
    return {};
  } };
  const auth = { getUser: async () => ({ data: { user: { id: crypto.randomUUID() } } }) };
  const app = express();
  app.use(metaRoutes({ db, env: {}, auth, express, panelOrigins: [] }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/meta-ads/sincronizar`;
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await fetch(url, { method: 'POST' })).status, 401);
  const post = () => fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + crypto.randomUUID() } });
  assert.equal((await post()).status, 403);
  role = 'marketing';
  const result = await post();
  assert.equal(result.status, 502);
  assert.match((await result.json()).mensagem, /configuração/);
});

test('Meta entrega só os IDs permitidos e processa apenas a conta solicitada pelo painel', async t => {
  const env = { META_ADS_ACCOUNT_IDS: 'act_123,456,123', META_ADS_ACCOUNT_ID: '789',
    META_ADS_ACCESS_TOKEN: crypto.randomUUID(), META_ADS_ACCESS_TOKEN_456: crypto.randomUUID() };
  const consultas = [];
  const db = { query: async sql => sql.includes('sports.admins') ? { rows: [{ role: 'marketing' }] } : {} };
  const auth = { getUser: async () => ({ data: { user: { id: crypto.randomUUID() } } }) };
  const fetchImpl = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer ' + env.META_ADS_ACCESS_TOKEN_456);
    consultas.push(url.pathname);
    return Response.json(url.pathname.endsWith('/insights') ? { data: [] } :
      { account_id: '456', name: 'Loja', currency: 'BRL', timezone_name: 'America/Sao_Paulo', account_status: 1 });
  };
  const app = express();
  app.use(metaRoutes({ db, env, auth, express, panelOrigins: ['https://painel.example'], fetchImpl }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const post = (acao, body) => fetch(`http://127.0.0.1:${server.address().port}/api/meta-ads/${acao}`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + crypto.randomUUID(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  assert.deepEqual(await (await post('contas')).json(), { ok: true, contas: ['123','456'] });
  assert.equal((await post('sincronizar', { conta: '789' })).status, 400);
  assert.deepEqual(consultas, []);
  const result = await (await post('sincronizar', { conta: '456' })).json();
  assert.equal(result.ok, true);
  assert.equal(result.conta, '456');
  assert.deepEqual(consultas, ['/v27.0/act_456','/v27.0/act_456/insights']);
  assert.ok(!JSON.stringify(result).includes(env.META_ADS_ACCESS_TOKEN_456));
});
