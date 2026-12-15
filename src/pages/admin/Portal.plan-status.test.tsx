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
import { supabase } from '../../lib/supabase';
import i18n from '../../i18n';
import { AdminInsurance } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);
const plansRefetch = vi.fn(() => Promise.resolve());

const plan = {
  id: 'plan-1',
  name: 'Test Gold',
  provider_company: 'Test Insurer',
  coverage_type: 'Inpatient',
  annual_limit: 100000,
  co_pay_percentage: 20,
  network_type: null,
  is_active: true,
  created_at: '2026-12-01T08:00:00Z',
  updated_at: '2026-12-01T08:00:00Z',
};

let countAnswer: { data: unknown; error: unknown } = { data: 3, error: null };
let setAnswer: { data: unknown; error: unknown } = { data: { ...plan, is_active: false }, error: null };

const renderInsurance = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminInsurancePlans).mockReturnValue({ ...queryResult([plan]), refetch: plansRefetch } as never);
  rpcMock.mockImplementation(((name: string) =>
    Promise.resolve(
      name === 'admin_insurance_plan_patient_count'
        ? countAnswer
        : name === 'admin_set_insurance_plan_active'
          ? setAnswer
          : name === 'admin_list_insurers_page'
            ? { data: { total: 0, rows: [], totals: {} }, error: null }
            : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={['/admin/insurance']}>
      <Routes>
        <Route path="/admin/insurance" element={<AdminInsurance />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByText('Test Gold');
};

const statusCalls = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_set_insurance_plan_active');
const openDeactivate = async () => {
  const row = screen.getByText('Test Gold').closest('tr') as HTMLElement;
  await act(async () => {
    fireEvent.click(within(row).getByRole('button', { name: 'Deactivate' }));
  });
  // The dialog opens after the patient count comes back from the (mocked) database.
  return screen.findByRole('dialog', { name: 'Deactivate Test Insurer · Test Gold' });
};

beforeEach(() => {
  countAnswer = { data: 3, error: null };
  setAnswer = { data: { ...plan, is_active: false }, error: null };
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

describe('Deactivating an insurance plan needs a confirmation and a reason (QA-509)', () => {
  it('opens a confirmation with the number of patients; nothing is saved without a reason', async () => {
    await renderInsurance();
    const dialog = await openDeactivate();

    expect(dialog).toHaveTextContent('3 patients have this plan.');
    expect(statusCalls()).toHaveLength(0);
    const confirm = within(dialog).getByRole('button', { name: 'Deactivate' });
    expect(confirm).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: '  Plan closed by the insurer ' } });
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(rpcMock).toHaveBeenCalledWith('admin_set_insurance_plan_active', {
      p_plan_id: 'plan-1',
      p_is_active: false,
      p_reason: 'Plan closed by the insurer',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Insurance plan deactivated.')).toBeInTheDocument();
    expect(plansRefetch).toHaveBeenCalled();
  });

  it('says so when the patient count could not be checked', async () => {
    countAnswer = { data: null, error: { message: 'permission denied' } };
    await renderInsurance();
    const dialog = await openDeactivate();

    expect(dialog).toHaveTextContent("The number of patients with this plan couldn't be checked.");
  });

  it('a database refusal is a plain message in the dialog', async () => {
    setAnswer = { data: null, error: { message: 'The plan already has this status.' } };
    await renderInsurance();
    const dialog = await openDeactivate();

    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'x' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    });
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('The plan already has this status. Reload the page.'));
    expect(plansRefetch).not.toHaveBeenCalled();
  });

  it('Escape closes without saving', async () => {
    await renderInsurance();
    await openDeactivate();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(statusCalls()).toHaveLength(0);
  });
});
