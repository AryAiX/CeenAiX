import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
import i18n from '../../i18n';
import { AdminUsers } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

// QA-531: the frame no longer loads admin_get_metrics; a frame query that is still loaded.
const organizationsRefetch = vi.fn();

const renderFrame = ({ failing = false, loading = false } = {}) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue({
    data: [],
    loading,
    error: failing ? 'permission denied for function admin_list_organizations' : null,
    refetch: organizationsRefetch,
  } as never);
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <Routes>
        <Route path="/admin/users" element={<AdminUsers />} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Admin frame load error and loading (QA-525)', () => {
  it('a failed frame query is a plain message with Try again; the raw error goes to the console', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderFrame({ failing: true });

    const alert = screen.getAllByRole('alert').find((el) => el.textContent?.includes("Some admin figures couldn't be loaded.")) as HTMLElement;
    expect(alert).toBeDefined();
    expect(document.body).not.toHaveTextContent(/permission denied|Failed to load admin data/);
    expect(consoleError).toHaveBeenCalledWith('[admin] frame data failed to load:', 'permission denied for function admin_list_organizations');

    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(organizationsRefetch).toHaveBeenCalled();
  });

  it('in Arabic, start/end classes only', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await i18n.changeLanguage('ar');
    renderFrame({ failing: true });

    const alert = screen.getAllByRole('alert').find((el) => el.textContent?.includes('تعذّر تحميل بعض بيانات لوحة المسؤول.')) as HTMLElement;
    expect(alert.textContent).not.toMatch(/[A-Za-z]{3,}/);
    expect(alert.className).not.toMatch(/\bm[lr]-/);
  });

  it('the loading message is translated', async () => {
    await i18n.changeLanguage('ar');
    renderFrame({ loading: true });

    expect(screen.getByText('جارٍ تحميل بوابة المسؤول…')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('Loading admin workspace');
  });
});
