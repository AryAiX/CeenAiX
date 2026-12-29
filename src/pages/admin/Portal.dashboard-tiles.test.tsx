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
import i18n from '../../i18n';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { supabase } from '../../lib/supabase';
import { AdminDashboard } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

/** The seeded figures the tiles used to show. */
const seededDashboard = {
  generatedAt: '2026-12-13T08:00:00Z',
  context: {
    total_patients: 98765, patients_30d_active: 54321, patient_change_pct: 12.4, verified_doctors: 4321, pending_doctors: 47,
    doctors_added_this_month: 33, connected_orgs: 876, orgs_clinics: 500, orgs_added_this_month: 21, ai_sessions_today: 7777,
    ai_sessions_month: 99999, revenue_today_aed: 123456, revenue_target_aed: 150000, revenue_change_pct: 9.9, uptime_pct: 99.97,
    uptime_incidents_month: 0,
  },
  issues: [], portals: [], liveActivity: [], complianceChecklist: [], licenseAlerts: [], revenueDaily: [],
  orgsSummary: { total: 876 },
};

const organizations = [
  { id: 'o1', name: 'Test Clinic Org', kind: 'clinic', status: 'active' },
  { id: 'o2', name: 'Test Clinic Org 2', kind: 'clinic', status: 'active' },
  { id: 'o3', name: 'Test Insurer', kind: 'insurance', status: 'active' },
];
let failPatients = false;

const renderDashboard = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDashboard).mockReturnValue(queryResult(seededDashboard) as never);
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(queryResult(organizations) as never);
  rpcMock.mockImplementation(((name: string) =>
    Promise.resolve(
      name === 'admin_user_account_counts'
        ? failPatients
          ? { data: null, error: { message: 'permission denied for function admin_user_account_counts' } }
          : { data: { all: 120, active: 118, suspended: 2, new_this_month: 9, signed_in_30d: 40 }, error: null }
        : name === 'admin_list_doctors_page'
          ? { data: { total: 0, rows: [], counts: { all: 30, pending: 4, active: 20, expiring: 3, expired: 2, blocked: 1 } }, error: null }
          : name === 'admin_get_ai_usage'
            ? { data: { sessions_today: 6, sessions_30d: 210 }, error: null }
            : name === 'admin_booked_value'
              ? {
                  data: {
                    from: '2026-11-26', to: '2026-12-25', places: [],
                    current: { booked_value: 4200, visits: 12, without_price: 1 },
                    previous: { booked_value: null, visits: 0, without_price: 0 },
                  },
                  error: null,
                }
            : name === 'admin_list_nabidh_page'
              ? { data: { total: 0, rows: [], totals: {} }, error: null }
              : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={['/admin/dashboard']}>
      <Routes>
        <Route path="/admin/dashboard" element={<AdminDashboard />} />
      </Routes>
    </MemoryRouter>
  );
};

const tiles = () => screen.getByRole('region', { name: i18n.t('admin.portal.dashboard.tiles.label') });

beforeEach(() => {
  failPatients = false;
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

describe('Dashboard tiles from real records (QA-528)', () => {
  it('patients, doctors, organizations and AI chats are real', async () => {
    renderDashboard();

    await waitFor(() => expect(tiles()).toHaveTextContent('Patients1209 joined this month · 40 signed in, last 30 days'));
    expect(tiles()).toHaveTextContent('Doctors3023 with a valid licence · 4 waiting for a decision');
    expect(tiles()).toHaveTextContent('Organizations32 clinics · 1 insurer');
    expect(tiles()).toHaveTextContent('AI chats today6210 in the last 30 days');
    expect(tiles()).toHaveTextContent('Booked value, 30 days (not payments)AED 4,20012 visits · Without a saved price: 1');
  });

  it('no seeded figures, growth, revenue or uptime', async () => {
    renderDashboard();
    await waitFor(() => expect(tiles()).toHaveTextContent('120'));

    expect(tiles()).not.toHaveTextContent(/98,765|98765|4,321|876|7,777|\+12\.4%|this month ↑|Revenue|Uptime|operational|123K|99\.97/);
  });

  it('a tile that fails says so instead of showing 0', async () => {
    failPatients = true;
    renderDashboard();

    await waitFor(() => expect(tiles()).toHaveTextContent("Patients—Couldn't be loaded."));
  });

  it('in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    renderDashboard();

    await waitFor(() => expect(tiles()).toHaveTextContent(formatLocaleDigits(120, 'ar')));
    expect(tiles()).toHaveTextContent('عيادة: ' + formatLocaleDigits(2, 'ar'));
  });
});
