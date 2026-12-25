import { act, cleanup, render, screen, within } from '@testing-library/react';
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
    useAdminOrganizations: vi.fn(),
    useAdminCompliance: vi.fn(),
    useAdminSystemHealth: vi.fn(),
    useAdminInsurancePlans: vi.fn(),
  };
});

import * as hooks from '../../hooks';
import i18n from '../../i18n';
import type { AdminSystemHealthPayload } from '../../types';
import { AdminIntegrations, AdminSystemHealth } from './Portal';
import { healthPayload, monitoredServices, queryResult } from './test-fixtures';

const reload = vi.fn();

const renderAt = (path: '/admin/integrations' | '/admin/system-health', payload: AdminSystemHealthPayload) => {
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminCompliance).mockReturnValue(queryResult(null) as never);
  vi.mocked(hooks.useAdminInsurancePlans).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminSystemHealth).mockReturnValue({ ...queryResult(payload), refetch: reload } as never);
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/integrations" element={<AdminIntegrations />} />
        <Route path="/admin/system-health" element={<AdminSystemHealth />} />
      </Routes>
    </MemoryRouter>
  );
};
const card = (name: string) => screen.getByRole('heading', { name }).closest('section') as HTMLElement;
const menuLink = (name: RegExp) => within(screen.getByRole('complementary')).getByRole('link', { name });

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Platform monitor on the admin pages (QA-628)', () => {
  it('shows every service with what was checked, the result and the last 24 hours', () => {
    renderAt('/admin/system-health', healthPayload({ database: { latency_ms: 42, checks_24h: 288, checks_ok_24h: 286 } }));

    expect(card('Database')).toHaveTextContent('Healthy');
    expect(card('Database')).toHaveTextContent('The database answers a small read.');
    expect(card('Database')).toHaveTextContent('42 ms');
    expect(card('Database')).toHaveTextContent('Last 24 hours: 286 of 288 checks answered');
    for (const name of ['Web app', 'Sign-in', 'File storage', 'Live updates', 'AI assistant', 'AI speech to text']) {
      expect(card(name)).toHaveTextContent('Healthy');
    }
    expect(screen.queryByText(/health monitor is not running/)).not.toBeInTheDocument();
  });

  it('a service that is down says why, and the menu entry has a warning', () => {
    renderAt('/admin/system-health', healthPayload({ sign_in: { status: 'down', latency_ms: null, reason_code: 'timeout' } }));

    expect(card('Sign-in')).toHaveTextContent('Down');
    expect(card('Sign-in')).toHaveTextContent('It did not answer within 8 seconds, twice.');
    expect(menuLink(/System Health/)).toHaveTextContent('⚠️');
    expect(menuLink(/Integrations/)).not.toHaveTextContent('⚠️');
  });

  it('a service that is not set up is not shown as down or healthy, and is no warning', () => {
    renderAt('/admin/integrations', healthPayload({ nabidh: { status: 'unknown', latency_ms: null, reason_code: 'not_configured' } }));

    expect(card('NABIDH')).toHaveTextContent('Not set up');
    expect(card('NABIDH')).toHaveTextContent('It is not set up in this environment, so it is not checked.');
    expect(card('NABIDH')).not.toHaveTextContent(/Down|Healthy/);
    expect(menuLink(/Integrations/)).not.toHaveTextContent('⚠️');
  });

  it('no check in 15 minutes is Unknown, never green, and the page says the monitor is not running', () => {
    renderAt('/admin/system-health', healthPayload({}, 16));

    expect(card('Database')).toHaveTextContent('Unknown');
    expect(card('Database')).toHaveTextContent('No check in the last 15 minutes.');
    expect(screen.getByRole('main')).not.toHaveTextContent(/Healthy|20 ms/);
    expect(screen.getByText(/The health monitor is not running/)).toBeInTheDocument();
  });

  it('before the first check a service is Unknown with no check time', () => {
    const payload = healthPayload();
    const never = { status: 'unknown' as const, latency_ms: null, observed_at: null, created_at: null, reason_code: 'never_checked' };
    renderAt('/admin/system-health', { ...payload, services: payload.services.map((s) => ({ ...s, ...never })), aiServices: [] });

    expect(card('Database')).toHaveTextContent('The monitor has not checked it yet.');
    expect(card('Database')).not.toHaveTextContent(/Checked/);
  });

  it('a page left open turns old checks to Unknown and asks again every 5 minutes', () => {
    vi.useFakeTimers();
    renderAt('/admin/system-health', healthPayload({}, 2));
    expect(card('Database')).toHaveTextContent('Healthy');

    act(() => void vi.advanceTimersByTime(12 * 60_000));
    expect(card('Database')).toHaveTextContent('Healthy');
    act(() => void vi.advanceTimersByTime(2 * 60_000));
    expect(card('Database')).toHaveTextContent('Unknown');
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("this computer's wrong clock does not make an old check look new", () => {
    const old = healthPayload({}, 16);
    // The same answer from a database whose clock is a day ahead of this computer.
    const ahead = (value: string | null) => new Date(Date.parse(value as string) + 86_400_000).toISOString();
    renderAt('/admin/system-health', {
      ...old,
      generatedAt: ahead(old.generatedAt),
      services: old.services.map((s) => ({ ...s, observed_at: ahead(s.observed_at) })),
      aiServices: [],
    });
    expect(card('Database')).toHaveTextContent('Unknown');
  });

  it('Arabic: every service, check and reason is translated', async () => {
    await i18n.changeLanguage('ar');
    const reasons = ['slow', 'timeout', 'unreachable', 'http_error', 'key_refused', 'bad_settings', 'not_configured'];
    const overrides = Object.fromEntries(
      monitoredServices.slice(0, 7).map((s, index) => [s.key, { status: 'down' as const, reason_code: reasons[index], checks_24h: 5, checks_ok_24h: 1 }])
    );
    renderAt('/admin/system-health', healthPayload(overrides));
    const main = screen.getByRole('main');
    expect(within(main).getAllByRole('heading', { level: 3 })).toHaveLength(7);
    expect(main.textContent?.match(/[A-Za-z]{3,}/g)).toBeNull();
  });
});
