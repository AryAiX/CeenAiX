import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: vi.fn(() => Promise.resolve({ data: { total: 0, rows: [], totals: {} }, error: null })), from: vi.fn() },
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
import { AdminInsurance } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const renderInsurance = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/insurance']}>
      <Routes>
        <Route path="/admin/insurance" element={<AdminInsurance />} />
        <Route path="/admin/organizations" element={<p>Organizations page</p>} />
        <Route path="/admin/ai-analytics" element={<p>AI analytics page</p>} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('Insurance page buttons (QA-511)', () => {
  it('has no Analytics button (it opened AI Analytics)', () => {
    renderInsurance();

    expect(screen.queryByRole('button', { name: /^Analytics$/ })).not.toBeInTheDocument();
  });

  it('Onboard Insurer Org still opens Organizations', () => {
    renderInsurance();

    fireEvent.click(screen.getByRole('button', { name: 'Onboard Insurer Org' }));
    expect(screen.getByText('Organizations page')).toBeInTheDocument();
  });
});
