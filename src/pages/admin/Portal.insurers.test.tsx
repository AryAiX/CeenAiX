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
import { formatLocaleCurrency, formatLocaleDigits } from '../../lib/i18n-ui';
import { AdminInsurance } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

/** A row of the old seeded example table (admin_insurance_partners). */
const madeUpPartner = {
  id: 'example-1',
  insurer_name: 'Example Madeup Insurer',
  partner_tier: 'premium',
  api_status: 'degraded',
  api_latency_ms: 1200,
  api_warning_label: 'Example API degraded since 1:20 PM',
  members: 8247,
  claims_today: 312,
  claim_value_today_aed: 98765,
  fraud_alert_count: 5,
  platform_revenue_label: 'AED 92,062/mo',
};

const insurer = (overrides: Record<string, unknown>) => ({
  organization_id: 'org-1',
  name: 'Test Insurer Alpha',
  status: 'active',
  city: 'Dubai',
  active_members: 4,
  claims_today: 2,
  claims_today_aed: 300.5,
  claims_pending: 3,
  open_fraud_alerts: 1,
  ...overrides,
});

let failLoad = false;
let rows = [insurer({}), insurer({ organization_id: 'org-2', name: 'Test Insurer Beta', status: 'suspended', open_fraud_alerts: 0 })];

const renderInsurance = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminInsurancePartners).mockReturnValue(queryResult([madeUpPartner]) as never);
  rpcMock.mockImplementation(((name: string, args: { p_search: string | null }) =>
    Promise.resolve(
      name === 'admin_list_insurers_page'
        ? failLoad
          ? { data: null, error: { message: 'permission denied for function admin_list_insurers_page' } }
          : {
              data: {
                total: rows.filter((r) => !args.p_search || String(r.name).toLowerCase().includes(args.p_search.toLowerCase())).length,
                rows: rows.filter((r) => !args.p_search || String(r.name).toLowerCase().includes(args.p_search.toLowerCase())),
                totals: { insurers: 2, active_members: 4, claims_today: 2, claims_today_aed: 300.5, open_fraud_alerts: 1 },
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
  await screen.findAllByText(/Showing \d+ of \d+ insurers?|couldn't be loaded|عرض/);
};

const card = (name: string) => screen.getByText(name).closest('li') as HTMLElement;

beforeEach(() => {
  failLoad = false;
  rows = [insurer({}), insurer({ organization_id: 'org-2', name: 'Test Insurer Beta', status: 'suspended', open_fraud_alerts: 0 })];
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

describe('Insurance page shows real insurers (QA-508)', () => {
  it('no made-up insurers, API warning, revenue or share; the frame no longer loads them', async () => {
    await renderInsurance();

    const main = screen.getByRole('main');
    expect(main).not.toHaveTextContent(/Example Madeup Insurer|degraded|1:20 PM|92,062|60\.2%|Premium Partner|Monthly claims|8,247|8247/);
    expect(screen.queryByRole('link', { name: 'Notify' })).not.toBeInTheDocument();
    expect(hooks.useAdminInsurancePartners).not.toHaveBeenCalled();
  });

  it('one card per real insurer with its real figures', async () => {
    await renderInsurance();

    const alpha = card('Test Insurer Alpha');
    expect(alpha).toHaveTextContent('Active');
    expect(alpha).toHaveTextContent('Active members4');
    expect(alpha).toHaveTextContent(`Claims today2 · ${formatLocaleCurrency(300.5, 'en')}`.replace(/\s/g, ' '));
    expect(alpha).toHaveTextContent('Claims waiting for a decision3');
    expect(alpha).toHaveTextContent('Open fraud alerts1');
    expect(card('Test Insurer Beta')).toHaveTextContent('Suspended');
  });

  it('tiles show the totals over every insurer', async () => {
    await renderInsurance();

    const tiles = screen.getByText('Claims today', { selector: 'p' }).closest('div.grid') as HTMLElement;
    expect(tiles).toHaveTextContent('Insurers2');
    expect(tiles).toHaveTextContent('Active members4');
    expect(tiles).toHaveTextContent('Open fraud alerts1');
  });

  it('search goes to the database', async () => {
    await renderInsurance();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search insurers' }), { target: { value: '  beta ' } });
    await waitFor(() => expect(screen.queryByText('Test Insurer Alpha')).not.toBeInTheDocument());
    expect(rpcMock).toHaveBeenLastCalledWith('admin_list_insurers_page', { p_search: 'beta', p_limit: 50, p_offset: 0 });
  });

  it('there is no Export of the made-up list', async () => {
    await renderInsurance();

    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument();
  });

  it('a load error is a plain message with Try again', async () => {
    failLoad = true;
    await renderInsurance();

    // The message comes after the (mocked) database answer: wait for it (CI machines can be slower).
    const alert = await waitFor(() => {
      const found = screen.getAllByRole('alert').find((el) => el.textContent?.includes("Insurers couldn't be loaded."));
      expect(found).toBeDefined();
      return found as HTMLElement;
    });
    expect(alert).not.toHaveTextContent(/permission denied/);
    failLoad = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    expect(await screen.findByText('Test Insurer Alpha')).toBeInTheDocument();
  });

  it('the insurer section in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    await renderInsurance();

    // Wait for the (mocked) database answer (CI machines can be slower).
    await screen.findByText('Test Insurer Alpha');
    const alpha = card('Test Insurer Alpha');
    expect(alpha).toHaveTextContent('الأعضاء النشطون');
    expect(alpha).toHaveTextContent(formatLocaleDigits(4, 'ar'));
  });
});
