import assert from 'node:assert/strict';
import { once } from 'node:events';
import { before, after, test } from 'node:test';
import { createAdminApp } from '../server/admin-app.mjs';

const origin = 'https://shop.example';
const admin = '00000000-0000-4000-8000-000000000002';
const owner = '00000000-0000-4000-8000-000000000001';
const roles = new Map([[admin, 'store_admin'], [owner, 'superadmin']]);
let audit = 0;
const db = { async query(sql, [id]) {
  const role = roles.get(id);
  if (sql.startsWith('INSERT')) { audit++; return { rows: [] }; }
  return { rows: role ? [{ subject_id: id, role }] : [] };
}};
const auth = {
  async signInWithPassword({ email, password }) {
    const id = { 'admin@example.test': admin, 'owner@example.test': owner }[email];
    if (password !== 'test-only' || !id) return { error: { status: 400 } };
    return { data: { user: { id }, session: { access_token: id, expires_at: Math.floor(Date.now()/1000) + 600 } } };
  },
  async getUser(token) {
    return [admin, owner].includes(token) ? { data: { user: { id: token } } } : { error: { status: 401 } };
  },
  admin: { async signOut() {} },
};
let base, server;
before(async () => {
  server = createAdminApp({ origin, auth, db }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => { server?.closeAllConnections(); await new Promise(resolve => server?.close(resolve) ?? resolve()); });
const request = (url, opts = {}) => fetch(base + url, { redirect: 'manual', ...opts });
const submit = (email, password, site = origin) => request('/admin/login', {
  method: 'POST', headers: { origin: site },
  body: new URLSearchParams({email, password}),
});
const cookieFor = (token) => ({ cookie: '__Host-sports-admin=' + token });

test('login page is available; protected page redirects unauthenticated visitors', async () => {
  const login = await request('/admin/login');
  assert.equal(login.status, 200);
  assert.match(await login.text(), /Acesso administrativo/);
  assert.equal(login.headers.get('cache-control'), 'no-store');
  assert.equal(login.headers.get('referrer-policy'), 'same-origin');
  const panel = await request('/admin');
  assert.equal(panel.status, 303);
  assert.equal(panel.headers.get('location'), '/admin/login');
});
test('rejects an untrusted origin and failed sign-in without setting cookies', async () => {
  assert.equal((await submit('admin@example.test', 'test-only', 'https://other.example')).status, 403);
  const failed = await submit('admin@example.test', 'wrong');
  assert.equal(failed.status, 401);
  assert.equal(failed.headers.get('set-cookie'), null);
});
test('login sets a protected cookie; store admin cannot open the integrations page', async () => {
  const login = await submit('admin@example.test', 'test-only');
  assert.equal(login.status, 303);
  const cookie = login.headers.get('set-cookie');
  for (const value of ['__Host-sports-admin=', 'HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(cookie.includes(value));
  assert.equal(audit, 1);
  const headers = cookieFor(admin);
  const panel = await request('/admin', { headers });
  assert.match(await panel.text(), /Administrador da loja/);
  assert.equal((await request('/admin/integracoes', { headers })).status, 403);
});
test('superadmin sees integrations; logout clears the cookie', async () => {
  const headers = cookieFor(owner);
  assert.equal((await request('/admin/integracoes', { headers })).status, 200);
  const result = await request('/admin/logout', { method: 'POST', headers: { ...headers, origin } });
  assert.equal(result.status, 303);
  assert.match(result.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/);
});
test('a disabled administrator loses access even with a valid login token', async () => {
  roles.delete(admin);
  try {
    assert.equal((await request('/admin', { headers: cookieFor(admin) })).status, 403);
    assert.equal((await submit('admin@example.test', 'test-only')).status, 401);
  } finally { roles.set(admin, 'store_admin'); }
});
test('blocks further sign-in attempts once the application rate limit is reached', async () => {
  let result;
  for (let i = 0; i < 11; i++) result = await submit('admin@example.test', 'wrong');
  assert.equal(result.status, 429);
});
