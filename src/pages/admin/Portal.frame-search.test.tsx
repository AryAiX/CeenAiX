import { render, screen } from '@testing-library/react';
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
import { AdminUsers } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const renderFrame = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <Routes>
        <Route path="/admin/users" element={<AdminUsers />} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('No dead search box in the top bar (QA-524)', () => {
  it('the top bar has no search box that searches nothing', () => {
    renderFrame();

    expect(screen.queryByPlaceholderText(/Search users, doctors, organizations, audit logs/)).not.toBeInTheDocument();
    // The page's own working search stays.
    expect(screen.getByRole('searchbox', { name: 'Search users' })).toBeInTheDocument();
  });
});
