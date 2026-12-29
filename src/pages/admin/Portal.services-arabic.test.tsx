import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
import { mockScreen } from '../../test/phone-screen';
import { AdminIntegrations, AdminSystemHealth } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const observed = new Date(Date.now() - 2 * 60_000);
const live = (key: string, name: string, category: string, status: string, message: string | null) => ({
  id: key, service_key: key, service_name: name, category, status, latency_ms: 1480, region: null, message, monitored: true, reason_code: status === 'degraded' ? 'slow' : null,
  observed_at: observed.toISOString(), created_at: observed.toISOString(),
});
const health = {
  generatedAt: new Date().toISOString(),
  services: [live('db', 'Live Database', 'core', 'healthy', null)],
  integrations: [live('gw', 'Live Gateway', 'integration', 'degraded', 'Live monitor note')],
  aiServices: [],
};

const systemHealthRefetch = vi.fn();
let fails = false;

const renderAt = (path: '/admin/integrations' | '/admin/system-health') => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminSystemHealth).mockReturnValue(
    (fails
      ? { data: null, loading: false, error: 'permission denied for function admin_get_system_health', refetch: systemHealthRefetch }
      : { ...queryResult(health), refetch: systemHealthRefetch }) as never
  );
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/integrations" element={<AdminIntegrations />} />
        <Route path="/admin/system-health" element={<AdminSystemHealth />} />
      </Routes>
    </MemoryRouter>
  );
};

const physicalClasses = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('[class]'))
    .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
    .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));

let restoreScreen: () => void = () => undefined;

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  fails = false;
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Integrations and System Health in words, Arabic and on a phone (QA-520)', () => {
  it('status and category in words, response time, Dubai check time; no made-up region or "no incidents"', () => {
    renderAt('/admin/integrations');

    const card = screen.getByText('Live Gateway').closest('section') as HTMLElement;
    expect(card).toHaveTextContent('Slow');
    expect(card).toHaveTextContent('Integration');
    expect(card).toHaveTextContent('1480 ms');
    // QA-628: a translated reason instead of the monitor's free text.
    expect(card).toHaveTextContent('It answered, but took more than 3 seconds.');
    expect(card).not.toHaveTextContent('Live monitor note');
    expect(card).not.toHaveTextContent(/degraded|UAE/);
    expect(card.textContent).toMatch(/Checked .+ · \d{2}:\d{2}/);
  });

  it('System Health: no "No current incidents reported." when a check has no note', () => {
    renderAt('/admin/system-health');
    const db = screen.getByText('Live Database').closest('section') as HTMLElement;
    expect(db).toHaveTextContent('Healthy');
    expect(db).not.toHaveTextContent('No current incidents reported.');
  });

  it('the Arabic page has no English text except a service name we don\'t know', async () => {
    await i18n.changeLanguage('ar');
    renderAt('/admin/integrations');

    const text = ['Live Gateway'].reduce(
      (all, value) => all.split(value).join(''),
      screen.getByRole('main').textContent ?? ''
    );
    expect(text.match(/[A-Za-z]{3,}/g)).toBeNull();
    expect(physicalClasses(screen.getByRole('main'))).toEqual([]);
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toHaveTextContent('التكاملات');
  });

  it('a load error is a plain message with Try again, not "no checks"', () => {
    fails = true;
    renderAt('/admin/system-health');

    const alert = screen.getAllByRole('alert').find((el) => el.textContent?.includes("Health checks couldn't be loaded.")) as HTMLElement;
    expect(alert).not.toHaveTextContent(/permission denied/);
    expect(screen.queryByText(/No live health checks are recorded/)).not.toBeInTheDocument();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(systemHealthRefetch).toHaveBeenCalled();
  });

  it('on a phone the cards are in one column', () => {
    restoreScreen = mockScreen(true);
    renderAt('/admin/integrations');

    expect(within(screen.getByRole('main')).queryAllByRole('table')).toHaveLength(0);
    expect(screen.getByText('Live Gateway')).toBeInTheDocument();
  });
});
