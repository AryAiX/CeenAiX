import { fireEvent, render, screen } from '@testing-library/react';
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
import type { Organization } from '../../types';
import { AdminOrganizations } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminOrganization, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const renderOrgs = (orgs: Organization[]) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  const orgResult = queryResult(orgs);
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(orgResult as never);
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/organizations']}>
      <Routes>
        <Route path="/admin/organizations" element={<AdminOrganizations />} />
      </Routes>
    </MemoryRouter>
  );
  return orgResult;
};

beforeEach(() => {
  rpcMock.mockReset();
  rpcMock.mockImplementation((() => Promise.resolve({ data: [], error: null })) as never);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('Organizations page export (QA-489, QA-610)', () => {
  it('has no one-click export: Export asks first and downloads nothing by itself', async () => {
    const createObjectURL = vi.fn(() => 'blob:test');
    const original = URL.createObjectURL;
    URL.createObjectURL = createObjectURL;
    try {
      renderOrgs([adminOrganization({ notes: 'Test free-text note' })]);
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));

      // QA-610 (B-A01): the safe export (no notes) is tested in Portal.exports.test.tsx.
      expect(await screen.findByRole('dialog', { name: 'Export organizations' })).toBeInTheDocument();
      expect(rpcMock.mock.calls.some(([name]) => name === 'admin_export')).toBe(false);
      expect(createObjectURL).not.toHaveBeenCalled();
    } finally {
      URL.createObjectURL = original;
    }
  });
});
