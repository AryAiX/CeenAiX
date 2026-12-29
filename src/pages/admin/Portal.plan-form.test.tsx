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

// QA-640: the insurer links have their own tests.
vi.mock('./InsurerLinksSection', () => ({ InsurerLinksSection: () => null }));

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
  tier: null as string | null,
  created_at: '2026-12-01T08:00:00Z',
  updated_at: '2026-12-01T08:00:00Z',
};

let upsertAnswer: (args: Record<string, unknown>) => { data: unknown; error: unknown } = (args) => ({
  data: { ...plan, id: (args.p_plan_id as string) ?? 'plan-new', name: String(args.p_name).trim(), provider_company: String(args.p_provider_company).trim(), tier: args.p_tier },
  error: null,
});

const renderInsurance = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminInsurancePlans).mockReturnValue({
    ...queryResult([{ ...plan, network_type: 'UAE network' }, { ...plan, id: 'plan-2', name: 'Test Care', tier: 'platinum' }]),
    refetch: plansRefetch,
  } as never);
  rpcMock.mockImplementation(((name: string, args: Record<string, unknown>) =>
    Promise.resolve(
      name === 'admin_save_insurance_plan'
        ? upsertAnswer(args)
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

const upsertCalls = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_save_insurance_plan');
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = async (name = 'Create plan') => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
};

beforeEach(() => {
  upsertAnswer = (args) => ({
    data: { ...plan, id: (args.p_plan_id as string) ?? 'plan-new', name: String(args.p_name).trim(), provider_company: String(args.p_provider_company).trim(), tier: args.p_tier },
    error: null,
  });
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

describe('Insurance plan form (QA-510)', () => {
  it('every field has a label, including the network', async () => {
    await renderInsurance();

    for (const label of ['Insurer (provider)', 'Plan name', 'Coverage type', 'Network', 'Annual limit (AED)', 'Co-pay (%)']) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });

  it('creates a plan and says so', async () => {
    await renderInsurance();

    fill('Insurer (provider)', 'Test Insurer');
    fill('Plan name', 'Test Silver');
    fill('Network', 'Dubai network');
    fill('Annual limit (AED)', '50000');
    fill('Co-pay (%)', '10');
    await submit();

    expect(rpcMock).toHaveBeenCalledWith('admin_save_insurance_plan', {
      p_plan_id: null,
      p_name: 'Test Silver',
      p_provider_company: 'Test Insurer',
      p_coverage_type: null,
      p_annual_limit: 50000,
      p_co_pay_percentage: 10,
      p_network_type: 'Dubai network',
      p_is_active: true,
      p_tier: null,
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Insurance plan created.');
    expect(plansRefetch).toHaveBeenCalled();
  });

  it('a database refusal is a plain message, never the raw text', async () => {
    upsertAnswer = () => ({ data: null, error: { message: 'Provider company is required.' } });
    await renderInsurance();
    fill('Insurer (provider)', 'X');
    fill('Plan name', 'Y');
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the insurer (provider).');

    upsertAnswer = () => ({ data: null, error: { message: 'duplicate key value violates unique constraint "insurance_plans_pkey"' } });
    await submit();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("The change couldn't be saved. Try again."));
    expect(screen.getByRole('alert')).not.toHaveTextContent(/duplicate key/);
  });

  it('checks the limit and co-pay before saving', async () => {
    await renderInsurance();
    fill('Insurer (provider)', 'X');
    fill('Plan name', 'Y');

    fill('Co-pay (%)', '150');
    expect(screen.getByRole('alert')).toHaveTextContent('The co-pay must be between 0 and 100%.');
    expect(screen.getByRole('button', { name: 'Create plan' })).toBeDisabled();

    fill('Co-pay (%)', '20');
    fill('Annual limit (AED)', '-5');
    expect(screen.getByRole('alert')).toHaveTextContent('The annual limit must be 0 or more.');
    await submit();
    expect(upsertCalls()).toHaveLength(0);
  });

  it('a plan that does not come back as sent is reported as not saved', async () => {
    upsertAnswer = () => ({ data: { ...plan, id: 'plan-new', name: 'Something else' }, error: null });
    await renderInsurance();
    fill('Insurer (provider)', 'Test Insurer');
    fill('Plan name', 'Test Silver');
    await submit();

    expect(await screen.findByRole('alert')).toHaveTextContent("The change wasn't saved. Try again.");
    expect(plansRefetch).not.toHaveBeenCalled();
  });

  it('Edit fills the form, including the network, and saves the same plan', async () => {
    await renderInsurance();
    const row = screen.getByText('Test Gold').closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Edit Test Insurer · Test Gold' }));

    expect(screen.getByLabelText('Network')).toHaveValue('UAE network');
    fill('Plan name', 'Test Gold Plus');
    await submit('Save changes');
    expect(upsertCalls().slice(-1)[0][1]).toMatchObject({ p_plan_id: 'plan-1', p_name: 'Test Gold Plus', p_network_type: 'UAE network' });
    expect(await screen.findByRole('status')).toHaveTextContent('Insurance plan updated.');
  });
});

describe('Insurance plan tiers (QA-639, B-I02)', () => {
  const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

  it('the list shows the saved tier, and never guesses one from the name', async () => {
    await renderInsurance();
    expect(screen.getByRole('columnheader', { name: 'Tier' })).toBeInTheDocument();
    expect(within(rowOf('Test Care')).getByRole('cell', { name: 'Platinum' })).toBeInTheDocument();
    expect(within(rowOf('Test Gold')).getByRole('cell', { name: 'Not set' })).toBeInTheDocument();
  });

  it('a new plan is saved with the chosen tier', async () => {
    await renderInsurance();
    const tier = screen.getByLabelText('Tier');
    expect(within(tier).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Not set', 'Platinum', 'Gold', 'Silver', 'Bronze', 'Basic',
    ]);
    fill('Insurer (provider)', 'Test Insurer');
    fill('Plan name', 'Test Silver');
    fill('Tier', 'silver');
    await submit();
    expect(upsertCalls()[0][1]).toMatchObject({ p_plan_id: null, p_tier: 'silver' });
    expect(await screen.findByRole('status')).toHaveTextContent('Insurance plan created.');
    expect(tier).toHaveValue('');
  });

  it('Edit opens with the saved tier, and it can be cleared', async () => {
    await renderInsurance();
    fireEvent.click(within(rowOf('Test Care')).getByRole('button', { name: /^Edit/ }));
    expect(screen.getByLabelText('Tier')).toHaveValue('platinum');
    fill('Tier', '');
    await submit('Save changes');
    expect(upsertCalls()[0][1]).toMatchObject({ p_plan_id: 'plan-2', p_tier: null });
  });

  it('a tier that does not come back as sent is reported as not saved', async () => {
    upsertAnswer = () => ({ data: { ...plan, id: 'plan-new', name: 'Test Silver', provider_company: 'Test Insurer', tier: null }, error: null });
    await renderInsurance();
    fill('Insurer (provider)', 'Test Insurer');
    fill('Plan name', 'Test Silver');
    fill('Tier', 'silver');
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent("The change wasn't saved. Try again.");
  });

  it('a tier the database refuses is a plain message', async () => {
    upsertAnswer = () => ({ data: null, error: { message: 'Unknown plan tier.' } });
    await renderInsurance();
    fill('Insurer (provider)', 'X');
    fill('Plan name', 'Y');
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('This plan tier is not in the list.');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await renderInsurance();
    expect(screen.getByLabelText('الفئة')).toBeInTheDocument();
    expect(within(rowOf('Test Care')).getByRole('cell', { name: 'بلاتينية' })).toBeInTheDocument();
    expect(within(rowOf('Test Gold')).getByRole('cell', { name: 'غير محددة' })).toBeInTheDocument();
  });
});
