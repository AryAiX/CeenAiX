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

/** Names of every data hook the admin frame calls (useAdminContextValue). */
export const ADMIN_CONTEXT_HOOKS = [
  'useAdminMetrics',
  'useAdminUsers',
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

/** Empty results for every admin hook, with the given users. */
export const emptyAdminHooks = (users: AdminUserRow[]) => ({
  useAdminMetrics: queryResult(null),
  useAdminUsers: queryResult(users),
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
