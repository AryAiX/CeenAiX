import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: vi.fn(() => Promise.resolve({ data: { total: 0, rows: [] }, error: null })), from: vi.fn() },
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
import { AdminInsurance, AdminUsers } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const renderAt = (path: '/admin/users' | '/admin/insurance') => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/users" element={<AdminUsers />} />
        <Route path="/admin/insurance" element={<AdminInsurance />} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('Users in the admin menu (QA-474)', () => {
  it('the side menu links to the Users page', () => {
    renderAt('/admin/insurance');

    const link = within(screen.getByRole('complementary')).getByRole('link', { name: 'Users' });
    expect(link).toHaveAttribute('href', '/admin/users');
  });

  it('the phone menu has a Users button too', () => {
    renderAt('/admin/insurance');

    const navs = screen.getAllByRole('navigation');
    const phoneNav = navs.find((nav) => !screen.getByRole('complementary').contains(nav));
    expect(phoneNav).toBeDefined();
    expect(within(phoneNav as HTMLElement).getByRole('button', { name: 'Users' })).toBeInTheDocument();
  });

  it('marks Users as the current page on /admin/users', () => {
    renderAt('/admin/users');

    const link = within(screen.getByRole('complementary')).getByRole('link', { name: 'Users' });
    expect(link.className).toMatch(/teal-200/);
  });
});
