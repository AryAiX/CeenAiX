import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'admin-1' }, profile: { full_name: 'Test Admin' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return {
    ...actual,
    useAdminMetrics: vi.fn(),
    useAdminUsers: vi.fn(),
    useAdminOrganizations: vi.fn(),
    useAdminCompliance: vi.fn(),
    useAdminSystemHealth: vi.fn(),
    useAdminAiAnalytics: vi.fn(),
    useAdminDiagnostics: vi.fn(),
    useAdminDashboard: vi.fn(),
    useAdminDoctorDirectory: vi.fn(),
    useAdminPatientDirectory: vi.fn(),
    useAdminInsurancePartners: vi.fn(),
    useAdminInsurancePlans: vi.fn(),
    useAdminAiDashboard: vi.fn(),
  };
});

import * as hooks from '../../hooks';
import type { AdminUserRow } from '../../types';
import { supabase } from '../../lib/supabase';
import i18n from '../../i18n';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { AdminPatients } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminUser, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

type Args = { p_search: string | null; p_role: string | null; p_status?: string | null; p_limit: number; p_offset: number };
const users: AdminUserRow[] = [
  adminUser({ user_id: 'p1', full_name: 'Test Patient Active', role: 'patient', account_status: 'active' }),
  adminUser({ user_id: 'p2', full_name: 'Test Patient Suspended', role: 'patient', account_status: 'suspended' }),
];
let countsFail = false;

const page = (args: Args) => {
  const chosen = users.filter((u) => u.role === args.p_role && (!args.p_status || u.account_status === args.p_status));
  return { data: { total: chosen.length, rows: chosen }, error: null };
};

/** Seeded example figures the tiles used to show. */
const madeUpContext = {
  total_patients: 98765,
  patients_30d_active: 54321,
  patients_new_month: 4321,
  patients_flagged: 77,
  patients_suspended: 66,
  patient_change_pct: 12.4,
};

const renderPatients = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDashboard).mockReturnValue(
    queryResult({ context: madeUpContext, issues: [], portals: [], liveActivity: [], complianceChecklist: [], licenseAlerts: [], revenueDaily: [], orgsSummary: { total: 0 } }) as never
  );
  rpcMock.mockImplementation(((name: string, args: Args) =>
    Promise.resolve(
      name === 'admin_user_account_counts'
        ? countsFail
          ? { data: null, error: { message: 'permission denied for function admin_user_account_counts' } }
          : { data: { all: 1234, active: 1200, suspended: 34, new_this_month: 56, signed_in_30d: 789 }, error: null }
        : name === 'admin_list_users_page' || name === 'admin_list_users_by_status_page'
          ? page(args)
          : name === 'admin_update_user_account_status'
            ? { data: { ...users[0], account_status: 'suspended' }, error: null }
            : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={['/admin/patients']}>
      <Routes>
        <Route path="/admin/patients" element={<AdminPatients />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByText('Test Patient Active');
};

const tiles = () => screen.getByRole('region', { name: i18n.t('admin.portal.patients.tiles.label') });

beforeEach(() => {
  countsFail = false;
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const physicalClasses = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('[class]'))
    .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
    .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));

describe('Patients page buttons (QA-507)', () => {
  it('has no Register Patient or Analytics button', async () => {
    await renderPatients();

    expect(screen.queryByRole('button', { name: /Register Patient/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Analytics$/i })).not.toBeInTheDocument();
  });

  it('the Arabic page has no English text and start/end classes only', async () => {
    await i18n.changeLanguage('ar');
    await renderPatients();
    await waitFor(() => expect(tiles()).toHaveTextContent(formatLocaleDigits(1234, 'ar')));

    // names, email and city are the users' own data
    const testData = ['Test Patient Active', 'Test Patient Suspended', 'doctor.one@test.local', 'Dubai'];
    const text = testData.reduce((all, value) => all.split(value).join(''), screen.getByRole('main').textContent ?? '');
    expect(text.match(/[A-Za-z]{3,}/g)).toBeNull();
    expect(physicalClasses(screen.getByRole('main'))).toEqual([]);
  });
});
