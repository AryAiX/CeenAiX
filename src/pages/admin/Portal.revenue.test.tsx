import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: vi.fn(() => Promise.resolve({ data: null, error: null })), from: vi.fn() },
}));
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
import { supabase } from '../../lib/supabase';
import { AdminRevenue } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

/** Seeded example figures the page used to show. */
const dashboard = {
  generatedAt: '2026-12-13T08:00:00Z',
  context: {
    revenue_today_aed: 123456, revenue_target_aed: 150000, ai_revenue_today_aed: 23456, ai_revenue_net_aed: 12345,
    ai_revenue_margin_pct: 52.6,
  },
  issues: [], portals: [], liveActivity: [], complianceChecklist: [], licenseAlerts: [],
  revenueDaily: [{ id: 'd1', day_label: 'Apr 1', total_aed: 98765, consults_aed: 50000, ai_aed: 48765, target_aed: 150000 }],
  orgsSummary: { total: 0 },
};

const renderRevenue = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDashboard).mockReturnValue(queryResult(dashboard) as never);
  render(
    <MemoryRouter initialEntries={['/admin/revenue']}>
      <Routes>
        <Route path="/admin/revenue" element={<AdminRevenue />} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const report = {
  from: '2026-11-26',
  to: '2026-12-25',
  current: { booked_value: 4200, visits: 12, without_price: 1 },
  previous: { booked_value: null, visits: 0, without_price: 0 },
  places: [{ facility_id: 'f1', organization_id: 'o1', name: 'Test Clinic', booked_value: 4200, visits: 12, without_price: 1 }],
};

beforeEach(() => {
  vi.mocked(supabase.rpc).mockImplementation(((name: string) =>
    Promise.resolve({ data: name === 'admin_booked_value' ? report : null, error: null })) as never);
});

describe('Revenue page has no made-up figures (QA-521)', () => {
  it('shows no seeded revenue, target, AI revenue, margin or trend', async () => {
    renderRevenue();
    await screen.findByTestId('booked-value-total');

    const main = screen.getByRole('main');
    expect(main).not.toHaveTextContent(/123|150K|23K|52\.6|April 2026|Daily Revenue Trend|Margin|AI Revenue|Target/);
  });

  it('shows the booked value of real visits and says it is not payments (QA-637)', async () => {
    renderRevenue();

    expect((await screen.findByTestId('booked-value-total')).textContent?.replace(/\u00a0/g, ' ')).toContain('AED 4,200');
    const main = within(screen.getByRole('main'));
    expect(main.getByRole('heading', { level: 1 })).toHaveTextContent('Booked value');
    expect(main.getByRole('heading', { level: 2 })).toHaveTextContent('Booked value (not payments)');
    expect(main.getByTestId('booked-value-place')).toHaveTextContent('Test Clinic');
    expect(screen.queryByText('Revenue')).not.toBeInTheDocument();
  });

  it('in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderRevenue();
    await screen.findByTestId('booked-value-total');

    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toHaveTextContent('قيمة الحجوزات');
    expect((screen.getByRole('main').textContent ?? '').replace('Test Clinic', '').match(/[A-Za-z]{3,}/g)).toBeNull();
  });
});
