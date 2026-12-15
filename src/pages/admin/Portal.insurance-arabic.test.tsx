import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { mockScreen } from '../../test/phone-screen';
import { formatLocaleCurrency } from '../../lib/i18n-ui';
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

let plansFail = false;

const renderInsurance = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminInsurancePlans).mockReturnValue(
    (plansFail
      ? { data: null, loading: false, error: 'permission denied for function admin_list_insurance_plans', refetch: plansRefetch }
      : { ...queryResult([plan]), refetch: plansRefetch }) as never
  );
  rpcMock.mockImplementation(((name: string) =>
    Promise.resolve(
      name === 'admin_list_insurers_page'
        ? {
            data: {
              total: 1,
              rows: [
                {
                  organization_id: 'org-1', name: 'Test Insurer Org', status: 'active', city: 'Dubai', active_members: 2,
                  claims_today: 1, claims_today_aed: 100, claims_pending: 0, open_fraud_alerts: 0,
                },
              ],
              totals: { insurers: 1, active_members: 2, claims_today: 1, claims_today_aed: 100, open_fraud_alerts: 0 },
            },
            error: null,
          }
        : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={['/admin/insurance']}>
      <Routes>
        <Route path="/admin/insurance" element={<AdminInsurance />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByText('Test Insurer Org');
};

const TEST_DATA = ['Test Insurer Org', 'Dubai', 'Test Insurer', 'Test Gold', 'Inpatient'];
const pageText = () => TEST_DATA.reduce((text, value) => text.split(value).join(''), screen.getByRole('main').textContent ?? '');
const physicalClasses = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('[class]'))
    .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
    .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));

let restoreScreen: () => void = () => undefined;

beforeEach(() => {
  plansFail = false;
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Insurance page in Arabic and on a phone (QA-512)', () => {
  it('the Arabic page has no English text and start/end classes only', async () => {
    await i18n.changeLanguage('ar');
    await renderInsurance();

    expect(pageText().match(/[A-Za-z]{3,}/g)).toBeNull();
    expect(physicalClasses(screen.getByRole('main'))).toEqual([]);
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toHaveTextContent('التأمين');
  });

  it('the limit is in AED format and the old made-up title is gone', async () => {
    await renderInsurance();

    const row = screen.getByText('Test Gold').closest('tr') as HTMLElement;
    expect(row).toHaveTextContent(formatLocaleCurrency(100000, 'en').replace(/\s/g, ' '));
    expect(row).toHaveTextContent('20%');
    expect(screen.getByRole('main')).not.toHaveTextContent(/API health|Insurance Partners/);
  });

  it('on a phone the plans are cards, and Edit still works', async () => {
    restoreScreen = mockScreen(true);
    await renderInsurance();

    expect(within(screen.getByRole('main')).queryAllByRole('table')).toHaveLength(0);
    const card = screen.getByText('Test Gold').closest('li') as HTMLElement;
    expect(card).toHaveTextContent('Test Insurer');
    fireEvent.click(within(card).getByRole('button', { name: 'Edit Test Insurer · Test Gold' }));
    expect(screen.getByLabelText('Plan name')).toHaveValue('Test Gold');
  });

  it('a plans load error is a plain message with Try again', async () => {
    plansFail = true;
    await renderInsurance();

    // The message comes after the (mocked) database answer: wait for it (CI machines can be slower).
    const alert = await waitFor(() => {
      const found = screen.getAllByRole('alert').find((el) => el.textContent?.includes("Insurance plans couldn't be loaded."));
      expect(found).toBeDefined();
      return found as HTMLElement;
    });
    expect(alert).not.toHaveTextContent(/permission denied/);
    expect(screen.queryByText('No insurance plans yet.')).not.toBeInTheDocument();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(plansRefetch).toHaveBeenCalled();
  });
});
