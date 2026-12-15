import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
import { mockScreen } from '../../test/phone-screen';
import { formatLocaleDigits } from '../../lib/i18n-ui';
import { AdminAudit, AdminCompliance, AdminSecurity } from './Portal';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);
const complianceRefetch = vi.fn();

const incidents = [
  {
    id: 'i1', title: 'Test Incident One', summary: 'Test Summary One', severity: 'high', status: 'open',
    detected_at: '2026-12-01T08:00:00Z', resolved_at: null, owner_user_id: null, affected_records: 2,
    regulator_reported: true, metadata: {}, created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-01T08:00:00Z',
  },
  {
    id: 'i2', title: 'Test Incident Two', summary: 'Test Summary Two', severity: 'critical', status: 'closed',
    detected_at: '2026-11-01T08:00:00Z', resolved_at: '2026-11-02T08:00:00Z', owner_user_id: null, affected_records: 0,
    regulator_reported: false, metadata: {}, created_at: '2026-11-01T08:00:00Z', updated_at: '2026-11-02T08:00:00Z',
  },
];
const auditRow = {
  id: 'a1', user_id: null, actor_name: null, actor_email: null, action: 'update', table_name: 'user_profiles',
  record_id: '00000000-0000-0000-0000-00000000000a', created_at: '2026-12-01T08:00:00Z',
  reason: 'Test Reason Text', changed_fields: ['role'],
};
const securityRow = {
  id: 's1', created_at: '2026-12-01T08:00:00Z', kind: 'suspended', actor_id: 'admin-1', actor_name: 'Test Admin',
  actor_email: 'admin@test.local', target_id: 'u1', target_name: 'Test Target', target_email: 'target@test.local',
  from_value: 'active', to_value: 'suspended', reason: 'Test Reason Text',
};
const TEST_DATA = [
  'Test Incident One', 'Test Summary One', 'Test Incident Two', 'Test Summary Two', 'Test Reason Text',
  'Test Admin', 'admin@test.local', 'Test Target', 'target@test.local', auditRow.record_id,
];

let complianceFails = false;
type Path = '/admin/compliance' | '/admin/audit' | '/admin/security';
const renderAt = async (path: Path) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminCompliance).mockReturnValue(
    (complianceFails
      ? { data: null, loading: false, error: 'permission denied for function admin_list_incidents', refetch: complianceRefetch }
      : {
          ...queryResult({ incidents, recentAuditEvents: [], auditEventCount30d: 1234, openIncidentCount: 1 }),
          refetch: complianceRefetch,
        }) as never
  );
  rpcMock.mockImplementation(((name: string) =>
    Promise.resolve(
      name === 'admin_list_audit_events_page'
        ? { data: { total: 1, rows: [auditRow], tables: ['user_profiles'] }, error: null }
        : name === 'admin_list_security_events_page'
          ? {
              data: {
                total: 1,
                rows: [securityRow],
                counts_30d: { admin_granted: 0, admin_removed: 0, role_changed: 0, suspended: 1, reactivated: 0 },
              },
              error: null,
            }
          : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/compliance" element={<AdminCompliance />} />
        <Route path="/admin/audit" element={<AdminAudit />} />
        <Route path="/admin/security" element={<AdminSecurity />} />
      </Routes>
    </MemoryRouter>
  );
  if (path === '/admin/audit') await screen.findAllByText(/Test Reason Text/);
  if (path === '/admin/security') await screen.findByText('Test Target');
};

/** Page text without the test data. */
const pageText = () => TEST_DATA.reduce((text, value) => text.split(value).join(''), screen.getByRole('main').textContent ?? '');
const physicalClasses = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('[class]'))
    .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
    .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));

let restoreScreen: () => void = () => undefined;

beforeEach(() => {
  complianceFails = false;
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Compliance, Audit Logs and Security in Arabic (QA-503)', () => {
  for (const path of ['/admin/compliance', '/admin/audit', '/admin/security'] as const) {
    it(`${path}: no English text and start/end classes only`, async () => {
      await i18n.changeLanguage('ar');
      await renderAt(path);

      expect(pageText().match(/[A-Za-z]{3,}/g)).toBeNull();
      expect(physicalClasses(screen.getByRole('main'))).toEqual([]);
    });
  }

  it('titles and numbers in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await renderAt('/admin/compliance');

    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toHaveTextContent('الامتثال لهيئة الصحة بدبي');
    expect(screen.getByRole('main')).toHaveTextContent(formatLocaleDigits(1234, 'ar'));
  });
});

describe('DHA Compliance figures and load error (QA-503)', () => {
  it('high-severity flags count open incidents only', async () => {
    await renderAt('/admin/compliance');

    const tile = screen.getByText('Open high or critical incidents').closest('div.rounded-2xl') as HTMLElement;
    expect(tile).toHaveTextContent('1');
    expect(tile).not.toHaveTextContent('2');
  });

  it('a failed load is a plain message with Try again, not zeros and "No incidents"', async () => {
    complianceFails = true;
    await renderAt('/admin/compliance');

    // (The frame's own error banner is a frame issue, handled with the frame.)
    const alert = screen.getAllByRole('alert').find((el) => el.textContent?.includes("Compliance data couldn't be loaded.")) as HTMLElement;
    expect(alert).toBeDefined();
    expect(alert).not.toHaveTextContent(/permission denied/);
    expect(screen.queryByText('No incidents recorded.')).not.toBeInTheDocument();
    expect(screen.queryByText('Open incidents')).not.toBeInTheDocument();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(complianceRefetch).toHaveBeenCalled();
  });
});

describe('Audit Logs on a phone (QA-503)', () => {
  it('shows cards, no table, with the reason and the area in words', async () => {
    restoreScreen = mockScreen(true);
    await renderAt('/admin/audit');

    expect(within(screen.getByRole('main')).queryAllByRole('table')).toHaveLength(0);
    const card = screen.getByText(/Test Reason Text/).closest('li') as HTMLElement;
    expect(card).toHaveTextContent('System');
    expect(card).toHaveTextContent('Changed · User account');
    expect(card).toHaveTextContent('Changed: Role');
    expect(card).toHaveTextContent('Dec 1, 2026 · 12:00');
  });
});
