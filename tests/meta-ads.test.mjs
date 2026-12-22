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
