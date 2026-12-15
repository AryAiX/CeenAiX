import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
const callsTo = (name: string) => rpcMock.mock.calls.filter(([called]) => called === name).map(([, args]) => args as Args);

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

describe('Patients tiles and status filter (QA-505)', () => {
  it('tiles show real patient counts, none of the made-up figures', async () => {
    await renderPatients();

    await waitFor(() => expect(tiles()).toHaveTextContent('1234'));
    expect(callsTo('admin_user_account_counts')[0]).toEqual({ p_role: 'patient' });
    expect(within(tiles()).getByRole('button', { name: /Active/ })).toHaveTextContent('1200');
    expect(within(tiles()).getByRole('button', { name: /Suspended/ })).toHaveTextContent('34');
    expect(tiles()).toHaveTextContent('Joined this month56');
    expect(tiles()).toHaveTextContent('Signed in, last 30 days789');
    const main = screen.getByRole('main');
    expect(main).not.toHaveTextContent(/98765|98,765|54,321|12\.4%|auto-verified|Flagged|Inactive|Pending Verification/);
  });

  it('Suspended and Active filter the list on the server; All shows everyone again', async () => {
    await renderPatients();

    fireEvent.click(within(tiles()).getByRole('button', { name: /Suspended/ }));
    await waitFor(() => expect(screen.queryByText('Test Patient Active')).not.toBeInTheDocument());
    expect(screen.getByText('Test Patient Suspended')).toBeInTheDocument();
    expect(callsTo('admin_list_users_by_status_page').slice(-1)[0]).toMatchObject({ p_role: 'patient', p_status: 'suspended' });
    expect(within(tiles()).getByRole('button', { name: /Suspended/ })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(tiles()).getByRole('button', { name: /Active/ }));
    await waitFor(() => expect(screen.queryByText('Test Patient Suspended')).not.toBeInTheDocument());
    expect(callsTo('admin_list_users_by_status_page').slice(-1)[0]).toMatchObject({ p_status: 'active' });

    fireEvent.click(within(tiles()).getByRole('button', { name: /All patients/ }));
    await waitFor(() => expect(screen.getByText('Test Patient Suspended')).toBeInTheDocument());
    expect(screen.getByText('Test Patient Active')).toBeInTheDocument();
  });

  it('counts reload after a patient is suspended', async () => {
    await renderPatients();
    await waitFor(() => expect(tiles()).toHaveTextContent('1234'));
    const before = callsTo('admin_user_account_counts').length;

    const row = screen.getByRole('cell', { name: 'Test Patient Active' }).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Suspend' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'Test reason' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    });
    await waitFor(() => expect(callsTo('admin_user_account_counts').length).toBeGreaterThan(before));
  });

  it('the Patients menu entry has no made-up count', async () => {
    await renderPatients();

    const link = within(screen.getByRole('complementary')).getByRole('link', { name: /Patients/ });
    expect(link.textContent).toBe('Patients');
  });

  it('a counts load error is a plain message with Try again', async () => {
    countsFail = true;
    await renderPatients();

    const alert = await screen.findByText("Patient counts couldn't be loaded.");
    expect(alert.closest('[role="alert"]')).not.toHaveTextContent(/permission denied/);
  });

  it('in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    await renderPatients();

    await waitFor(() => expect(tiles()).toHaveTextContent(formatLocaleDigits(1234, 'ar')));
    expect(tiles()).toHaveTextContent('كل المرضى');
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toHaveTextContent('المرضى');
  });
});
