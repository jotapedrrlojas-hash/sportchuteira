const operational = [
  'catalog:manage',
  'inventory:manage',
  'orders:read',
  'orders:fulfill',
  'customers:read',
  'content:manage',
  'reports:commercial',
];
const grants = new Map([
  ['store_admin', new Set(operational)],
  ['superadmin', new Set([
    ...operational,
    'payments:read', 'integrations:manage', 'admins:manage',
    'audit:read', 'settings:manage', 'reports:financial',
  ])],
]);

export class AdminAccessError extends Error {
  constructor(status) {
    super(status === 401 ? 'Autenticação necessária.' : 'Acesso não autorizado.');
    this.name = 'AdminAccessError';
    this.status = status;
  }
}

/**
 * The host must supply a verified, unexpired session from its auth integration.
 * A plain object from a request body or decoded-but-unverified JWT is not a session.
 * The query-only database dependency is server-side and uses parameterized queries.
 */
export function makeAdminGuard({ db, getVerifiedSession }) {
  return async function requireAdmin(request, capability) {
    const session = await getVerifiedSession(request);
    if (!session?.subjectId) throw new AdminAccessError(401);
    const { rows: [admin] } = await db.query(
      'SELECT subject_id, role FROM sports.admins WHERE subject_id = $1 AND active',
      [session.subjectId],
    );
    if (!admin || !grants.get(admin.role)?.has(capability)) throw new AdminAccessError(403);
    return Object.freeze({ subjectId: admin.subject_id, role: admin.role });
  };
}
