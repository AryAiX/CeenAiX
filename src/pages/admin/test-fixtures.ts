import { vi } from 'vitest';
import type { AdminUserRow } from '../../types';

/** One query result as the admin hooks return it. */
export const queryResult = <T,>(data: T) => ({ data, loading: false, error: null, refetch: vi.fn() });

export const adminUser = (overrides: Partial<AdminUserRow> = {}): AdminUserRow => ({
  user_id: 'user-1',
  role: 'doctor',
  full_name: 'Test Doctor One',
  email: 'doctor.one@test.local',
  phone: null,
  city: 'Dubai',
  profile_completed: true,
  account_status: 'active',
  created_at: '2026-11-01T08:00:00.000Z',
  last_sign_in_at: '2026-12-09T08:00:00.000Z',
  is_dha_verified: true,
  ...overrides,
});

/** `count` made-up test users, newest first. */
export const manyAdminUsers = (count: number): AdminUserRow[] =>
  Array.from({ length: count }, (_, index) =>
    adminUser({
      user_id: `user-${String(index + 1).padStart(3, '0')}`,
      full_name: `Test User ${index + 1}`,
      email: `test.user.${index + 1}@test.local`,
      role: 'patient',
    })
  );

/** Names of every data hook the admin frame calls (useAdminContextValue). */
export const ADMIN_CONTEXT_HOOKS = [
  'useAdminMetrics',
  'useAdminOrganizations',
  'useAdminCompliance',
  'useAdminSystemHealth',
  'useAdminAiAnalytics',
  'useAdminDiagnostics',
  'useAdminDashboard',
  'useAdminDoctorDirectory',
  'useAdminPatientDirectory',
  'useAdminInsurancePartners',
  'useAdminInsurancePlans',
  'useAdminAiDashboard',
] as const;

/** Empty results for every admin frame hook. */
export const emptyAdminHooks = () => ({
  useAdminMetrics: queryResult(null),
  useAdminOrganizations: queryResult([]),
  useAdminCompliance: queryResult(null),
  useAdminSystemHealth: queryResult(null),
  useAdminAiAnalytics: queryResult(null),
  useAdminDiagnostics: queryResult(null),
  useAdminDashboard: queryResult(null),
  useAdminDoctorDirectory: queryResult([]),
  useAdminPatientDirectory: queryResult([]),
  useAdminInsurancePartners: queryResult([]),
  useAdminInsurancePlans: queryResult([]),
  useAdminAiDashboard: queryResult(null),
});

type RpcArgs = Record<string, unknown> | undefined;

/**
 * Answers admin_list_users_page like the database: search (spaces collapsed, any case)
 * on name, email and phone, newest first as given, then limit/offset.
 */
export const usersPageAnswer = (users: AdminUserRow[], args: RpcArgs) => {
  const term = String(args?.p_search ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const matching = users.filter((user) =>
    term === ''
      ? true
      : [user.full_name, user.email ?? '', user.phone ?? ''].some((value) => value.toLowerCase().includes(term))
  );
  const offset = Number(args?.p_offset ?? 0);
  const limit = Number(args?.p_limit ?? 50);
  return { data: { total: matching.length, rows: matching.slice(offset, offset + limit) }, error: null };
};
