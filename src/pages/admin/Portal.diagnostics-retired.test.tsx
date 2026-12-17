import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
import * as portal from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const renderSystemHealth = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/system-health']}>
      <Routes>
        <Route path="/admin/system-health" element={<portal.AdminSystemHealth />} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('The old Diagnostics page is retired (QA-588, A-015)', () => {
  it('the admin portal has no Diagnostics page any more', () => {
    expect(portal).not.toHaveProperty('AdminDiagnostics');
  });

  it('the admin frame no longer loads the feature flags, settings and metrics for it', () => {
    renderSystemHealth();

    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(hooks.useAdminDiagnostics).not.toHaveBeenCalled();
    expect(screen.getByRole('main')).not.toHaveTextContent(/Feature Flags|Platform Settings|Runtime diagnostics/);
  });

  it('the old /admin/diagnostics address opens System Health', () => {
    const router = readFileSync(join(process.cwd(), 'src/lib/router.tsx'), 'utf8');

    expect(router).toMatch(
      /path: '\/admin\/diagnostics',\s*element: <Navigate to="\/admin\/system-health" replace \/>/
    );
    expect(router).not.toMatch(/AdminDiagnostics/);
  });
});
