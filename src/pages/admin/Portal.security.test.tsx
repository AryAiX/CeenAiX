import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import i18n from '../../i18n';
import { AdminSecurity } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const securityEvent = (overrides: Record<string, unknown>) => ({
  id: 'event-1',
  created_at: '2026-11-30T20:30:00Z',
  kind: 'admin_granted',
  actor_id: 'admin-1',
  actor_name: 'Test Admin',
  actor_email: 'admin@test.local',
  target_id: 'user-1',
  target_name: 'Test User One',
  target_email: 'user1@test.local',
  from_value: 'patient',
  to_value: 'super_admin',
  reason: 'Covering the on-call admin',
  ...overrides,
});

let rows = [
  securityEvent({}),
  securityEvent({ id: 'event-2', kind: 'suspended', from_value: 'active', to_value: 'suspended', reason: 'Shared password', target_name: 'Test User Two', target_email: 'user2@test.local' }),
];
let failLoad = false;

type Args = { p_kind: string | null; p_search: string | null; p_from: string | null; p_to: string | null; p_limit: number; p_offset: number };
const calls = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_list_security_events_page').map(([, args]) => args as Args);
const lastCall = () => calls().slice(-1)[0];

const renderSecurity = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminCompliance).mockReturnValue(
    queryResult({
      incidents: [
        {
          id: 'incident-1',
          title: 'Test Incident Title',
          summary: 'Test incident summary',
          severity: 'high',
          status: 'open',
          detected_at: '2026-12-01T08:00:00Z',
        },
      ],
      recentAuditEvents: [],
      auditEventCount30d: 9,
      openIncidentCount: 7,
    }) as never
  );
  render(
    <MemoryRouter initialEntries={['/admin/security']}>
      <Routes>
        <Route path="/admin/security" element={<AdminSecurity />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findAllByText(/Showing \d+ of \d+ events?|No security events|couldn't be loaded|عرض/);
};

beforeEach(() => {
  rows = [
    securityEvent({}),
    securityEvent({ id: 'event-2', kind: 'suspended', from_value: 'active', to_value: 'suspended', reason: 'Shared password', target_name: 'Test User Two', target_email: 'user2@test.local' }),
  ];
  failLoad = false;
  rpcMock.mockReset();
  rpcMock.mockImplementation(((name: string, args: Args) =>
    Promise.resolve(
      name === 'admin_list_security_events_page'
        ? failLoad
          ? { data: null, error: { message: 'permission denied for function admin_list_security_events_page' } }
          : {
              data: {
                total: rows.filter((r) => !args.p_kind || r.kind === args.p_kind).length,
                rows: rows.filter((r) => !args.p_kind || r.kind === args.p_kind),
                counts_30d: { admin_granted: 1, admin_removed: 0, role_changed: 3, suspended: 1, reactivated: 0 },
              },
              error: null,
            }
        : { data: null, error: null }
    )) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Security page shows real account-security events (QA-501)', () => {
  it('no longer shows the incidents register or incident tiles', async () => {
    await renderSecurity();

    const main = screen.getByRole('main');
    expect(main).not.toHaveTextContent(/Test Incident Title|Security Events|Incidents Register|Open Incidents/i);
  });

  it('the menu has no incident count on Security', async () => {
    await renderSecurity();

    const link = within(screen.getByRole('complementary')).getByRole('link', { name: 'Security' });
    expect(link).not.toHaveTextContent('7');
  });

  it('shows each event: kind, whose account, the change in words, the reason, who and when (Dubai)', async () => {
    await renderSecurity();

    expect(calls()[0]).toEqual({ p_kind: null, p_search: null, p_from: null, p_to: null, p_limit: 50, p_offset: 0 });
    const granted = screen.getByText('Test User One').closest('li') as HTMLElement;
    expect(granted).toHaveTextContent('Admin access granted');
    expect(within(granted).getByText('user1@test.local')).toHaveAttribute('dir', 'ltr');
    expect(granted).toHaveTextContent('Patient → Super admin');
    expect(granted).toHaveTextContent('Reason: Covering the on-call admin');
    expect(granted).toHaveTextContent('By Test Admin');
    expect(granted).toHaveTextContent('Dec 1, 2026 · 00:30');

    const suspended = screen.getByText('Test User Two').closest('li') as HTMLElement;
    expect(suspended).toHaveTextContent('Active → Suspended');
  });

  it('tiles show the last 30 days and filter the list', async () => {
    await renderSecurity();

    const tiles = screen.getByRole('region', { name: 'Security events in the last 30 days' });
    const roleTile = within(tiles).getByRole('button', { name: /Role changed/ });
    expect(roleTile).toHaveTextContent('3');

    fireEvent.click(within(tiles).getByRole('button', { name: /Suspended/ }));
    await waitFor(() => expect(lastCall().p_kind).toBe('suspended'));
    await waitFor(() => expect(screen.queryByText('Test User One')).not.toBeInTheDocument());

    fireEvent.click(within(tiles).getByRole('button', { name: /Suspended/ }));
    await waitFor(() => expect(lastCall().p_kind).toBeNull());
  });

  it('search and dates go to the database', async () => {
    await renderSecurity();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search security events' }), { target: { value: '  user2@ ' } });
    fireEvent.change(screen.getByLabelText('From (Dubai date)'), { target: { value: '2026-12-01' } });
    await waitFor(() => expect(lastCall()).toMatchObject({ p_search: 'user2@', p_from: '2026-12-01', p_to: null }));
  });

  it('a load error is a plain message with Try again', async () => {
    failLoad = true;
    await renderSecurity();

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Security events couldn't be loaded.");
    expect(alert).not.toHaveTextContent(/permission denied/);
    failLoad = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    expect(await screen.findByText('Test User One')).toBeInTheDocument();
  });

  it('in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await renderSecurity();

    const granted = screen.getByText('Test User One').closest('li') as HTMLElement;
    expect(granted).toHaveTextContent('منح صلاحية المسؤول');
    expect(granted).toHaveTextContent('السبب:');
  });
});
