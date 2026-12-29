import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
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
import type { AdminAuditEventRow, Organization } from '../../types';
import { AdminDashboard } from './Portal';
import { organizationsByCity } from './dashboard-activity';
import { ADMIN_CONTEXT_HOOKS, adminOrganization, emptyAdminHooks, queryResult } from './test-fixtures';

/**
 * QA-611 (B-A08): QA-530 removed a seeded "Live Activity · REAL-TIME" list and an organizations
 * map at made-up spots. The dashboard now shows the newest audit-log events and the
 * organizations counted by their recorded city.
 */
const rpcMock = vi.mocked(supabase.rpc);

const event = (id: string, overrides: Partial<AdminAuditEventRow> = {}): AdminAuditEventRow => ({
  id,
  user_id: 'admin-1',
  actor_name: 'Test Admin',
  action: 'update',
  table_name: 'organizations',
  record_id: null,
  created_at: '2026-12-23T08:00:00.000Z',
  ...overrides,
});

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}</p>;
};

const renderDashboard = ({
  events = [] as AdminAuditEventRow[],
  orgs = [] as Organization[],
  complianceError = false,
} = {}) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(queryResult(orgs) as never);
  vi.mocked(hooks.useAdminCompliance).mockReturnValue(
    (complianceError
      ? { data: null, loading: false, error: 'boom', refetch: vi.fn() }
      : queryResult({ incidents: [], recentAuditEvents: events, auditEventCount30d: events.length, openIncidentCount: 0 })) as never
  );
  rpcMock.mockImplementation((() => Promise.resolve({ data: null, error: null })) as never);
  render(
    <MemoryRouter initialEntries={['/admin/dashboard']}>
      <Routes>
        <Route path="/admin/dashboard" element={<AdminDashboard />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  rpcMock.mockReset();
});

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Dashboard recent activity (QA-611, B-A08)', () => {
  it('lists the newest audit events first, ten at most, in Dubai time', async () => {
    const events = Array.from({ length: 12 }, (_, index) =>
      event(`e${index}`, { created_at: `2026-12-23T0${Math.floor(index / 2)}:${index % 2 ? '30' : '00'}:00.000Z`, actor_name: `Actor ${index}` })
    );
    events.push(event('sys', { actor_name: null, action: 'access', table_name: 'admin_export', created_at: '2026-12-23T07:00:00.000Z' }));
    renderDashboard({ events });

    const list = await screen.findByTestId('admin-recent-activity');
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(10);
    expect(items[0]).toHaveTextContent('System Viewed · Admin exports');
    expect(items[0]).toHaveTextContent('11:00');
    expect(items[1]).toHaveTextContent('Actor 11 Changed · Organization');
    expect(items[1]).toHaveTextContent('09:30');
    expect(list).not.toHaveTextContent('Actor 0 ');
  });

  it('says so when there is no activity, and opens the audit log', async () => {
    renderDashboard();
    const card = await screen.findByRole('region', { name: 'Recent activity' });
    expect(card).toHaveTextContent('No activity recorded yet.');
    expect(card).not.toHaveTextContent(/REAL-TIME|Seeded/);

    fireEvent.click(within(card).getByRole('button', { name: 'Open audit log' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/admin/audit');
  });

  it('offers a retry when the audit events could not be loaded', async () => {
    renderDashboard({ complianceError: true });
    const card = await screen.findByRole('region', { name: 'Recent activity' });
    expect(within(card).getByRole('alert')).toHaveTextContent("Recent activity couldn't be loaded.");
    fireEvent.click(within(card).getByRole('button', { name: 'Try again' }));
    const results = vi.mocked(hooks.useAdminCompliance).mock.results;
    expect(results[results.length - 1]?.value.refetch).toHaveBeenCalled();
  });
});

describe('Dashboard organizations by city (QA-611, B-A08)', () => {
  it('counts the organizations that are not archived by their recorded city', async () => {
    renderDashboard({
      orgs: [
        adminOrganization({ id: 'a', city: 'Dubai', kind: 'clinic', status: 'active' }),
        adminOrganization({ id: 'b', city: ' dubai ', kind: 'pharmacy', status: 'pending' }),
        adminOrganization({ id: 'c', city: 'Abu Dhabi', kind: 'lab', status: 'active' }),
        adminOrganization({ id: 'd', city: null, kind: 'insurance', status: 'active' }),
        adminOrganization({ id: 'e', city: 'Sharjah', kind: 'clinic', status: 'archived' }),
      ],
    });

    const list = await screen.findByTestId('admin-org-cities');
    const items = within(list).getAllByRole('listitem');
    expect(items.map((item) => item.getAttribute('aria-label'))).toEqual([
      'Dubai: 2 organizations',
      'Abu Dhabi: 1 organization',
      'City not set: 1 organization',
    ]);
    expect(items[0]).toHaveTextContent('Clinic 1 · Pharmacy 1');
    expect(list).not.toHaveTextContent('Sharjah');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderDashboard({ orgs: [adminOrganization({ city: 'Dubai', kind: 'clinic', status: 'active' })] });
    expect(await screen.findByRole('region', { name: 'الجهات حسب المدينة' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'آخر النشاطات' })).toHaveTextContent('لا توجد نشاطات مسجلة بعد.');
  });
});

describe('organizationsByCity (QA-611)', () => {
  it('puts the city that is not set last', () => {
    const groups = organizationsByCity([
      adminOrganization({ id: 'x', city: '', status: 'active' }),
      adminOrganization({ id: 'y', city: '', status: 'active' }),
      adminOrganization({ id: 'z', city: 'Ajman', status: 'active' }),
    ]);
    expect(groups.map((group) => [group.city, group.total])).toEqual([
      ['Ajman', 1],
      [null, 2],
    ]);
  });
});
