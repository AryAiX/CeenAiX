import { vi } from 'vitest';
import type { AdminDoctorListRow } from '../../hooks';
import type { AdminSystemHealthPayload, AdminUserRow, Organization, ServiceHealthSnapshot } from '../../types';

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

/** One real doctor as admin_list_doctors_page returns it. */
export const adminDoctor = (overrides: Partial<AdminDoctorListRow> = {}): AdminDoctorListRow => ({
  user_id: 'doc-1',
  full_name: 'Test Doctor Real',
  email: 'doctor.real@test.local',
  account_status: 'active',
  specialization: 'Cardiology',
  license_number: 'TEST-LIC-0001',
  dha_status: 'active',
  license_expiry: '2027-06-30',
  dha_verification_evidence: 'Test evidence',
  dha_verified_at: '2026-11-30T21:30:00.000Z',
  verified_by_name: 'Test Admin',
  dha_license_verified: true,
  clinics: 'Test Clinic JLT',
  licence_group: 'active',
  ...overrides,
});

/** Answers admin_list_doctors_page like the database: search, licence group, paging, counts. */
export const doctorsPageAnswer = (doctors: AdminDoctorListRow[], args: RpcArgs) => {
  const term = String(args?.p_search ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const searched = doctors.filter((doctor) =>
    term === ''
      ? true
      : [doctor.full_name, doctor.email, doctor.license_number, doctor.specialization, doctor.clinics].some((value) =>
          (value ?? '').toLowerCase().includes(term)
        )
  );
  const licence = (args?.p_licence as string | null) ?? null;
  const chosen = licence ? searched.filter((doctor) => doctor.licence_group === licence) : searched;
  const offset = Number(args?.p_offset ?? 0);
  const limit = Number(args?.p_limit ?? 50);
  const count = (group: string) => searched.filter((doctor) => doctor.licence_group === group).length;
  return {
    data: {
      total: chosen.length,
      rows: chosen.slice(offset, offset + limit),
      counts: {
        all: searched.length,
        pending: count('pending'),
        active: count('active'),
        expiring: count('expiring'),
        expired: count('expired'),
        blocked: count('blocked'),
      },
      specialties: [...new Set(doctors.map((doctor) => doctor.specialization).filter(Boolean))].sort(),
    },
    error: null,
  };
};

/** One organization as admin_list_organizations returns it. */
export const adminOrganization = (overrides: Partial<Organization> = {}): Organization =>
  ({
    id: 'org-1',
    slug: 'test-pharmacy',
    name: 'Test Pharmacy',
    kind: 'pharmacy',
    city: 'Dubai',
    country: 'AE',
    primary_contact_name: null,
    primary_contact_email: null,
    baa_signed_at: null,
    contract_started_at: null,
    contract_ends_at: null,
    seats_allocated: 0,
    seats_used: 0,
    status: 'pending',
    notes: null,
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-01T08:00:00.000Z',
    ...overrides,
  }) as Organization;

/** The services the platform monitor checks (QA-628), as the migration lists them. */
export const monitoredServices = [
  { key: 'web_app', category: 'core' },
  { key: 'database', category: 'core' },
  { key: 'sign_in', category: 'core' },
  { key: 'file_storage', category: 'core' },
  { key: 'live_updates', category: 'core' },
  { key: 'ai_assistant', category: 'ai' },
  { key: 'ai_speech', category: 'ai' },
  { key: 'video_visits', category: 'integration' },
  { key: 'nabidh', category: 'integration' },
] as const;

/** admin_get_system_health with every service healthy, checked `minutesAgo`, except `overrides`. */
export const healthPayload = (
  overrides: Record<string, Partial<ServiceHealthSnapshot>> = {},
  minutesAgo = 2
): AdminSystemHealthPayload => {
  const observed = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const rows = monitoredServices.map(
    ({ key, category }): ServiceHealthSnapshot => ({
      id: key,
      service_key: key,
      service_name: key,
      category,
      status: 'healthy',
      latency_ms: 20,
      region: null,
      message: null,
      observed_at: observed,
      created_at: observed,
      monitored: true,
      reason_code: null,
      checks_24h: 10,
      checks_ok_24h: 10,
      ...overrides[key],
    })
  );
  return {
    generatedAt: new Date().toISOString(),
    services: rows.filter((row) => row.category === 'core'),
    integrations: rows.filter((row) => row.category === 'integration'),
    aiServices: rows.filter((row) => row.category === 'ai'),
  };
};
