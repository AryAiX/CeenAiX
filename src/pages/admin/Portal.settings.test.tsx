import { render, screen, within } from '@testing-library/react';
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
import i18n from '../../i18n';
import { AdminPlatformSettings } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const flags = {
  queues: [],
  featureFlags: [
    { id: 'f1', key: 'telemedicine_consult', name: 'Telemedicine consult', description: 'Example flag', environment: 'production', is_enabled: false, rollout_percent: 0 },
    { id: 'f2', key: 'nabidh_submission_centre', name: 'NABIDH submission centre', description: 'Example flag', environment: 'production', is_enabled: true, rollout_percent: 80 },
  ],
};

const renderSettings = () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDiagnostics).mockReturnValue(queryResult(flags) as never);
  render(
    <MemoryRouter initialEntries={['/admin/platform-settings']}>
      <Routes>
        <Route path="/admin/platform-settings" element={<AdminPlatformSettings />} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Platform Settings shows no switches that control nothing (QA-522)', () => {
  it('does not list the unused feature flags', () => {
    renderSettings();

    const main = screen.getByRole('main');
    expect(main).not.toHaveTextContent(/Telemedicine consult|NABIDH submission centre|Rollout|80%|production/);
    expect(main).toHaveTextContent('No platform settings are managed here yet.');
  });

  it('in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderSettings();

    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toHaveTextContent('إعدادات المنصة');
    expect((screen.getByRole('main').textContent ?? '').match(/[A-Za-z]{3,}/g)).toBeNull();
  });
});
