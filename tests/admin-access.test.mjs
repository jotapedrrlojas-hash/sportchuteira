import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAdminGuard } from '../server/admin-access.mjs';

const subjectId = '00000000-0000-4000-8000-000000000001';
const fakeDb = (rows) => ({
  query: async (sql, params) => {
    assert.match(sql, /subject_id = \$1 AND active/);
    assert.deepEqual(params, [subjectId]);
    return { rows };
  },
});

test('requires a verified session', async () => {
  const guard = makeAdminGuard({
    getVerifiedSession: async () => null,
    db: { query: () => assert.fail('must not fetch admin without verified session') },
  });
  await assert.rejects(guard({ role: 'superadmin' }, 'admins:manage'), { status: 401 });
});
test('store administrator can fulfill orders but cannot manage administrators, integrations or read payment records', async () => {
  const guard = makeAdminGuard({
    getVerifiedSession: async () => ({ subjectId, role: 'superadmin' }),
    db: fakeDb([{ subject_id: subjectId, role: 'store_admin' }]),
  });
  assert.deepEqual(await guard({}, 'orders:fulfill'), { subjectId, role: 'store_admin' });
  for (const capability of ['admins:manage', 'integrations:manage', 'payments:read', 'settings:manage']) {
    await assert.rejects(guard({}, capability), { status: 403 });
  }
});
test('superadmin can manage integrations but unknown capabilities are denied', async () => {
  const guard = makeAdminGuard({
    getVerifiedSession: async () => ({ subjectId }),
    db: fakeDb([{ subject_id: subjectId, role: 'superadmin' }]),
  });
  assert.equal((await guard({}, 'integrations:manage')).role, 'superadmin');
  await assert.rejects(guard({}, 'orders:mark-paid'), { status: 403 });
});
test('a missing or revoked administrator cannot act', async () => {
  const guard = makeAdminGuard({
    getVerifiedSession: async () => ({ subjectId }),
    db: fakeDb([]),
  });
  await assert.rejects(guard({}, 'catalog:manage'), { status: 403 });
});
