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
import { AdminIntegrations, AdminNabidh, AdminSystemHealth } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const check = (key: string, name: string, category: string, status: string, observedAt: string) => ({
  id: key,
  service_key: key,
  service_name: name,
  category,
  status,
  latency_ms: 3200,
  region: 'Dubai',
  message: `${name} example message`,
  observed_at: observedAt,
  created_at: observedAt,
});

/** The seeded examples, stamped long ago, and one live check from the monitor (QA-628: `monitored`). */
const health = {
  generatedAt: new Date().toISOString(),
  services: [
    check('supabase_auth', 'Seeded Auth', 'core', 'healthy', '2026-05-10T08:00:00Z'),
    { ...check('live_db', 'Live Database', 'core', 'healthy', minutesAgo(2)), monitored: true },
  ],
  integrations: [
    check('nabidh_gateway', 'Seeded NABIDH Gateway', 'integration', 'degraded', '2026-05-10T08:00:00Z'),
    check('daman_api', 'Seeded Daman API', 'integration', 'degraded', minutesAgo(16)),
  ],
  aiServices: [check('ai_safety_filter', 'Seeded AI Safety Filter', 'ai', 'healthy', '2026-05-10T08:00:00Z')],
};

type Path = '/admin/integrations' | '/admin/nabidh' | '/admin/system-health';
const renderAt = (path: Path) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminSystemHealth).mockReturnValue(queryResult(health) as never);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/integrations" element={<AdminIntegrations />} />
        <Route path="/admin/nabidh" element={<AdminNabidh />} />
        <Route path="/admin/system-health" element={<AdminSystemHealth />} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(() => {
  vi.clearAllMocks();
});

const NO_LIVE = 'No services to show yet. The health monitor is not installed in this environment.';

describe('Only live health checks are shown (QA-518)', () => {
  it('Integrations: the seeded checks are not shown as live', () => {
    renderAt('/admin/integrations');

    const main = screen.getByRole('main');
    expect(main).not.toHaveTextContent(/Seeded NABIDH Gateway|Seeded Daman API|3200ms|degraded/);
    expect(screen.getByText(NO_LIVE)).toBeInTheDocument();
  });

  it('System Health shows a check from the last 15 minutes, not the seeded ones', () => {
    renderAt('/admin/system-health');

    expect(screen.getByText('Live Database')).toBeInTheDocument();
    expect(screen.getByRole('main')).not.toHaveTextContent(/Seeded Auth|Seeded AI Safety Filter/);
  });

  it('NABIDH: no seeded gateway status', () => {
    renderAt('/admin/nabidh');

    expect(screen.getByRole('main')).not.toHaveTextContent(/Seeded NABIDH Gateway|bundles pending|degraded/);
  });

  it('the Integrations menu entry has no warning from seeded checks', () => {
    renderAt('/admin/system-health');

    const link = within(screen.getByRole('complementary')).getByRole('link', { name: /Integrations/ });
    expect(link).not.toHaveTextContent('⚠️');
  });
});
