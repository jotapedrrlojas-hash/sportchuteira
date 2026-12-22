import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { proxyTrust, createServerApp } from '../server/app.mjs';

const env = {
  APP_ORIGIN: 'https://loja.example.test',
  SUPABASE_URL: 'https://projeto.example.test',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_teste',
  DATABASE_URL: 'postgresql://u:p@127.0.0.1:1/postgres',
};

const serve = async (handler, fn) => {
  const server = http.createServer(handler).listen(0);
  try { return await fn(`http://127.0.0.1:${server.address().port}`); } finally { server.close(); }
};

test('proxy trust: explicit CIDRs win, Vercel trusts one hop, otherwise nothing', () => {
  assert.deepEqual(proxyTrust({ TRUST_PROXY_CIDRS: '10.0.0.0/8, 172.16.0.0/12', VERCEL: '1' }), ['10.0.0.0/8', '172.16.0.0/12']);
  assert.equal(proxyTrust({ VERCEL: '1' }), 1);
  assert.equal(proxyTrust({}), false);
});

test('app factory refuses incomplete configuration', async () => {
  await assert.rejects(createServerApp({}), /APP_ORIGIN/);
});

test('the same app serves assets and SEO files without opening a port itself', async () => {
  const app = await createServerApp({ ...env, VERCEL: '1' });
  await serve(app, async (base) => {
    const css = await fetch(base + '/assets/store.css');
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);
    const robots = await fetch(base + '/robots.txt');
    assert.equal(robots.status, 200);
  });
});

test('vercel.json routes everything to the function and publishes no repository files', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(config.outputDirectory, 'public');
  assert.deepEqual(config.rewrites, [{ source: '/(.*)', destination: '/api' }]);
  assert.ok(config.functions['api/index.mjs']);
});

test('the static output folder is not empty (Vercel refuses an empty one) and holds no app files', async () => {
  const { readdir } = await import('node:fs/promises');
  assert.deepEqual(await readdir(new URL('../public/', import.meta.url)), ['healthz.txt']);
});

test('PR 94: prévia rejeita banco herdado e só publica o painel e a rota Meta isolados', async () => {
  const preview = { ...env, VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/meta-ads-insights',
    VERCEL_URL: 'homologacao.vercel.app', PR94_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_homologacao' };
  await assert.rejects(createServerApp(preview), /banco isolado/);
  const pool = ref => `postgresql://postgres.${ref}:fake@aws-0-us-west-2.pooler.supabase.com:6543/postgres`;
  await assert.rejects(createServerApp({ ...preview, PR94_DATABASE_URL: pool('nneaotdeglzugxyecztz') }), /banco isolado/);
  const isolated = pool('fcgjtxaxvtvriwzgilkb');
  await assert.rejects(createServerApp({ ...preview, PR94_DATABASE_URL: isolated + '?user=postgres' }), /banco isolado/);
  const app = await createServerApp({ ...preview, PR94_DATABASE_URL: isolated });
  await serve(app, async base => {
    for (const path of ['/admin', '/admin/conexao.js', '/admin/index.html']) {
      const res = await fetch(base + path);
      assert.equal(res.status, 200);
      const body = await res.text();
      assert.match(body, /fcgjtxaxvtvriwzgilkb/);
      assert.doesNotMatch(body, /nneaotdeglzugxyecztz|www\.sportschuteiras\.com|postgresql:/);
    }
    assert.equal((await fetch(base + '/admin/trafego.js')).status, 200);
    assert.equal((await fetch(base + '/api/meta-ads/sincronizar', { method: 'POST' })).status, 401);
    assert.equal((await fetch(base + '/api/cron/tiktok-ads')).status, 404);
    assert.equal((await fetch(base + '/api/checkout', { method: 'POST' })).status, 404);
  });
});
