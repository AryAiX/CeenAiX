import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: vi.fn(() => Promise.resolve({ data: { sessions_today: 1 }, error: null })), from: vi.fn() },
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
import { AdminAiAnalytics } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const renderAi = async (dashboard: unknown = null) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminDashboard).mockReturnValue(queryResult(dashboard) as never);
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/ai']}>
      <Routes>
        <Route path="/admin/ai" element={<AdminAiAnalytics />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByText('Chats today');
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('No false AI safety claims (QA-515)', () => {
  it('has no Safety Monitor tab and none of its claims', async () => {
    await renderAi({
      context: { ai_safety_flags_today: 7, ai_safety_escalated: 3, ai_safety_resolved: 4 },
      issues: [], portals: [], liveActivity: [], complianceChecklist: [], licenseAlerts: [], revenueDaily: [], orgsSummary: { total: 0 },
    });

    expect(screen.queryByRole('button', { name: 'Safety Monitor' })).not.toBeInTheDocument();
    expect(screen.getByRole('main')).not.toHaveTextContent(
      /within 5 minutes|DHA notification|All reviewed|Within SLA|Flags Today|Escalated|clinical operations agent/i
    );
  });

  it('the frame no longer loads the keyword-based AI "flag" count', async () => {
    await renderAi();

    expect(hooks.useAdminAiAnalytics).not.toHaveBeenCalled();
  });
});
