import { fireEvent, render, screen, within } from '@testing-library/react';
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
import { AdminDashboard } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

/** The seeded widgets' data. */
const seededDashboard = {
  generatedAt: '2026-12-13T08:00:00Z',
  context: { pending_doctors: 47, revenue_today_aed: 123456, revenue_target_aed: 150000, ai_sessions_today: 7777, dha_score: 97.4 },
  issues: [],
  portals: [{ id: 'p1', portal_name: 'Seeded Patient Portal', status: 'online', active_users: 4321, latency_ms: 87 }],
  liveActivity: [{ id: 'a1', title: 'Seeded live event', detail: 'Seeded detail', ago_label: '2m ago' }],
  revenueDaily: [{ day_label: 'Mon', total_aed: 1000, consults_aed: 600, ai_aed: 300, lab_aed: 100, target_aed: 1200 }],
  complianceChecklist: [], licenseAlerts: [],
  orgsSummary: { total: 876 },
};
const organizations = [{ id: 'o1', name: 'Test Clinic Org', kind: 'clinic', status: 'active' }];

const renderDashboard = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDashboard).mockReturnValue(queryResult(seededDashboard) as never);
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(queryResult(organizations) as never);
  rpcMock.mockImplementation((() => Promise.resolve({ data: null, error: null })) as never);
  render(
    <MemoryRouter initialEntries={['/admin/dashboard']}>
      <Routes>
        <Route path="/admin/dashboard" element={<AdminDashboard />} />
        <Route path="*" element={<p>Opened {'page'}</p>} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const main = () => screen.getByRole('main');

describe('Dashboard made-up widgets (QA-530)', () => {
  it('no organization map, live activity, portal status, revenue or "All Healthy" card', async () => {
    renderDashboard();
    await screen.findByRole('heading', { name: 'Platform Dashboard' });

    for (const name of ['Connected Organizations — UAE', 'Live Activity', 'Portal Status', 'Platform Revenue', 'System Health']) {
      expect(within(main()).queryByRole('heading', { name })).not.toBeInTheDocument();
    }
    for (const text of [/Seeded live event/, /REAL-TIME/, /Seeded Patient Portal/, /87ms/, /AED/, /All Healthy/, /UAE · Dubai/]) {
      expect(within(main()).queryByText(text)).not.toBeInTheDocument();
    }
    for (const name of ['map', 'satellite', 'Pause', 'Daily', 'Weekly', 'Monthly']) {
      expect(within(main()).queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('shortcuts open real admin pages, with no seeded figures', async () => {
    renderDashboard();
    const shortcuts = await screen.findByRole('region', { name: 'Shortcuts' });

    expect(within(shortcuts).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Doctors', 'Organizations', 'AI usage', 'Compliance', 'Audit log', 'System health',
    ]);
    expect(within(main()).queryByText(/Fraud Review|Generate Report|April 2026|System Logs|47 pending|7,777 sessions/)).not.toBeInTheDocument();

    fireEvent.click(within(shortcuts).getByRole('button', { name: 'System health' }));
    expect(await screen.findByText('Opened page')).toBeInTheDocument();
  });
});
