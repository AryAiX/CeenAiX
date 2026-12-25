import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: vi.fn(() => Promise.resolve({ data: { total: 0, rows: [] }, error: null })), from: vi.fn() },
}));
let profileName: string | null = 'Test Admin Real';
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'admin-1' }, profile: { full_name: profileName }, signOut: vi.fn() }),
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
import { AdminUsers } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

/** The seeded dashboard figures the frame used to show. */
const dashboard = {
  generatedAt: '2026-12-13T08:00:00Z',
  context: {
    super_admin_name: 'Dr. Example Seeded Name',
    super_admin_role_label: 'CEO & Co-Founder · Example LLC',
    environment_label: 'PRODUCTION',
    platform_version: 'v2.4.1',
    active_sessions: 8765,
    pending_doctors: 47,
    open_issues: 9,
  },
  issues: [{ id: 'i1' }, { id: 'i2' }, { id: 'i3' }],
  portals: [], liveActivity: [], complianceChecklist: [], licenseAlerts: [], revenueDaily: [],
  orgsSummary: { total: 321 },
};

const renderFrame = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDashboard).mockReturnValue(queryResult(dashboard) as never);
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <Routes>
        <Route path="/admin/users" element={<AdminUsers />} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(() => {
  profileName = 'Test Admin Real';
  vi.clearAllMocks();
});

describe('The admin frame shows the real admin and no made-up status (QA-523)', () => {
  it("shows the signed-in admin's own name and role, not the seeded name", () => {
    renderFrame();

    const side = screen.getByRole('complementary');
    expect(side).toHaveTextContent('Test Admin Real');
    expect(side).toHaveTextContent('Super admin');
    expect(document.body).not.toHaveTextContent(/Dr\. Example Seeded Name|CEO & Co-Founder|Parnia/);
  });

  it('falls back to "Super admin", never to a person\'s name', () => {
    profileName = null;
    renderFrame();

    expect(document.body).not.toHaveTextContent(/Parnia|Yazdkhasti/);
    expect(screen.getByRole('complementary')).toHaveTextContent('Super admin');
  });

  it('no made-up environment, version, access, "operational", sessions or issues', () => {
    renderFrame();

    expect(document.body).not.toHaveTextContent(
      /PRODUCTION|v2\.4\.1|Full Access|All Systems Operational|active sessions|issues detected|8765|8,765/i
    );
  });

  it('no seeded counts on the menu or the bell', () => {
    renderFrame();

    const side = screen.getByRole('complementary');
    expect(within(side).getByRole('link', { name: /Doctors/ }).textContent).toBe('Doctors');
    expect(within(side).getByRole('link', { name: /Organizations/ }).textContent).toBe('Organizations');
    expect(within(side).getByRole('link', { name: /Dashboard/ }).textContent).toBe('Dashboard');
    expect(screen.getByRole('link', { name: 'Notifications, none unread' }).textContent).toBe('');
  });
});
