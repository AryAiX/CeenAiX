import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { AdminDashboard, AdminOrganizations } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const renderAdmin = (path: string) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  rpcMock.mockImplementation(((name: string) =>
    Promise.resolve(
      name === 'admin_list_doctors_page'
        ? { data: { total: 0, rows: [], counts: { all: 3, pending: 1, active: 2, expiring: 0, expired: 0, blocked: 0 } }, error: null }
        : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/dashboard" element={<AdminDashboard />} />
        <Route path="/admin/organizations" element={<AdminOrganizations />} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Dashboard loading, Dubai date and language (QA-531)', () => {
  it('the frame no longer loads the seeded dashboard or the unused metrics, on any page', async () => {
    renderAdmin('/admin/organizations');
    await screen.findAllByText(/Organizations/);

    expect(hooks.useAdminDashboard).not.toHaveBeenCalled();
    expect(hooks.useAdminMetrics).not.toHaveBeenCalled();
  });

  it('today is shown in Dubai time, not the browser time zone with "GST"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 21:30 UTC on 13 December is 01:30 on 14 December in Dubai.
    vi.setSystemTime(new Date('2026-12-13T21:30:00Z'));
    renderAdmin('/admin/dashboard');

    expect(await screen.findByText('Dec 14, 2026 · 01:30 Dubai time')).toBeInTheDocument();
    expect(screen.queryByText(/GST/)).not.toBeInTheDocument();
  });

  it('the heading and date follow the page language', async () => {
    await i18n.changeLanguage('ar');
    renderAdmin('/admin/dashboard');

    expect(await screen.findByRole('heading', { level: 1, name: 'لوحة المنصة' })).toBeInTheDocument();
    expect(screen.getByText(/بتوقيت دبي/)).toBeInTheDocument();
  });

  it('doctor counts are requested once for "Needs attention" and the tiles', async () => {
    renderAdmin('/admin/dashboard');
    await waitFor(() => expect(screen.getByRole('region', { name: 'Platform figures' })).toHaveTextContent('Doctors3'));

    expect(rpcMock.mock.calls.filter(([name]) => name === 'admin_list_doctors_page')).toHaveLength(1);
  });
});
