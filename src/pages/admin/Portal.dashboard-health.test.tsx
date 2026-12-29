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
    useAdminOrganizations: vi.fn(),
    useAdminCompliance: vi.fn(),
    useAdminSystemHealth: vi.fn(),
    useAdminInsurancePlans: vi.fn(),
  };
});

import * as hooks from '../../hooks';
import i18n from '../../i18n';
import { AdminDashboard } from './Portal';
import { healthPayload, queryResult } from './test-fixtures';

const reload = vi.fn();

const renderDashboard = (health: unknown, error: string | null = null) => {
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminCompliance).mockReturnValue(queryResult(null) as never);
  vi.mocked(hooks.useAdminInsurancePlans).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminSystemHealth).mockReturnValue({ data: health, loading: false, error, refetch: reload } as never);
  render(
    <MemoryRouter initialEntries={['/admin/dashboard']}>
      <Routes>
        <Route path="/admin/dashboard" element={<AdminDashboard />} />
        <Route path="/admin/system-health" element={<p>Opened system health</p>} />
      </Routes>
    </MemoryRouter>
  );
};
const health = () => screen.getByRole('region', { name: 'Platform health' });
const portal = (name: string) =>
  within(screen.getByRole('region', { name: 'Portal status' })).getByText(name).closest('li') as HTMLElement;
const down = (reason_code = 'timeout') => ({ status: 'down' as const, latency_ms: null, reason_code });
const notSetUp = { status: 'unknown' as const, latency_ms: null, reason_code: 'not_configured' };

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Platform health and portal status on the dashboard (QA-629)', () => {
  it('counts the services by status, with the last check and a link to System Health', () => {
    renderDashboard(healthPayload({ nabidh: notSetUp }));

    expect(within(health()).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Healthy 8', 'Not set up 1']);
    expect(health().textContent).toMatch(/Last check: .+ · \d{2}:\d{2}/);
    fireEvent.click(within(health()).getByRole('button', { name: 'Open System Health' }));
    expect(screen.getByText('Opened system health')).toBeInTheDocument();
  });

  it('every portal is working when what it needs answered; "not set up" does not count against it', () => {
    renderDashboard(healthPayload({ nabidh: notSetUp }));
    for (const name of ['Patient portal and app', 'Doctor portal', 'Clinic portal', 'Pharmacy portal', 'Lab portal', 'Insurance portal']) {
      expect(portal(name)).toHaveTextContent(/Working$/);
    }
  });

  it('video visits down: patient and doctor are partly working, the others are not affected', () => {
    renderDashboard(healthPayload({ video_visits: down() }));

    expect(health()).toHaveTextContent('Down 1');
    expect(health()).toHaveTextContent('Video visits It did not answer within 8 seconds, twice.');
    expect(portal('Patient portal and app')).toHaveTextContent('Affected: Video visits');
    expect(portal('Patient portal and app')).toHaveTextContent('Partly working');
    expect(portal('Doctor portal')).toHaveTextContent('Partly working');
    expect(portal('Lab portal')).toHaveTextContent(/Working$/);
  });

  it('sign-in down: every portal is down', () => {
    renderDashboard(healthPayload({ sign_in: down() }));
    for (const name of ['Patient portal and app', 'Lab portal', 'Insurance portal']) {
      expect(portal(name)).toHaveTextContent('Not answering: Sign-in');
      expect(portal(name)).toHaveTextContent(/Down$/);
    }
  });

  it('a slow database makes the portals slow, not down', () => {
    renderDashboard(healthPayload({ database: { status: 'degraded', latency_ms: 4100, reason_code: 'slow' } }));
    expect(portal('Clinic portal')).toHaveTextContent('Slow: Database');
  });

  it('with no recent check nothing is green', () => {
    renderDashboard(healthPayload({}, 16));

    expect(within(health()).getByRole('status')).toHaveTextContent('The health monitor is not running');
    expect(health()).toHaveTextContent('Unknown 9');
    const portals = screen.getByRole('region', { name: 'Portal status' });
    expect(within(portals).getAllByText('Unknown')).toHaveLength(6);
    expect(within(portals).queryByText('Working')).not.toBeInTheDocument();
    expect(screen.getByRole('main').querySelector('[class*="emerald-700"]')).toBeNull();
  });

  it('a failed load says so with Try again, and shows no status', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderDashboard(null, 'permission denied for function admin_get_system_health');

    const alert = within(health()).getByRole('alert');
    expect(alert).toHaveTextContent("Health checks couldn't be loaded.");
    expect(alert).not.toHaveTextContent(/permission denied/);
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(reload).toHaveBeenCalled();
    expect(screen.getByRole('region', { name: 'Portal status' })).toHaveTextContent('Shown once the health checks are available.');
  });

  it('Arabic: both cards are translated, with no left / right classes', async () => {
    await i18n.changeLanguage('ar');
    renderDashboard(healthPayload({ video_visits: down(), database: { status: 'degraded', reason_code: 'slow' } }));

    for (const name of ['صحة المنصة', 'حالة البوابات']) {
      const card = screen.getByRole('region', { name });
      expect(card.textContent?.match(/[A-Za-z]{3,}/g)).toBeNull();
      const classes = Array.from(card.querySelectorAll('[class]')).flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/));
      expect(classes.filter((c) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r)-|^text-(left|right)$/.test(c))).toEqual([]);
    }
  });
});
