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
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { AdminDashboard } from './Portal';
import { complianceFactsPayload, licenceFacts } from './compliance-fixtures';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const seededDashboard = {
  generatedAt: '2026-12-13T08:00:00Z',
  context: { active_sessions: 8765 },
  issues: [
    { id: 'x1', title: 'Example seeded issue', detail: 'Example detail', severity: 'high', category: 'license', cta_label: 'Example action', cta_kind: null },
  ],
  portals: [], liveActivity: [], complianceChecklist: [], licenseAlerts: [], revenueDaily: [],
  orgsSummary: { total: 0 },
};

const incident = (id: string, severity: string, status: string) => ({
  id, title: `Test ${id}`, summary: 's', severity, status, detected_at: '2026-12-01T08:00:00Z', resolved_at: null,
  owner_user_id: null, affected_records: 0, regulator_reported: false, metadata: {}, created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-01T08:00:00Z',
});

let doctorCounts: Record<string, number> = { all: 10, pending: 2, active: 5, expiring: 1, expired: 1, blocked: 1 };
let nabidhTotals: Record<string, number> = { failed: 2, blocked: 1, queued: 0, pending: 0, sent_today: 0, clinics: 1, clinics_enabled: 1, labs: 0 };
let incidents = [incident('i1', 'critical', 'open'), incident('i2', 'high', 'closed'), incident('i3', 'low', 'open')];
let organizations = [{ id: 'o1', name: 'Test Org', status: 'pending' }, { id: 'o2', name: 'Test Org 2', status: 'active' }];
let failDoctors = false;
let facts: ReturnType<typeof complianceFactsPayload> | null = complianceFactsPayload();

const renderDashboard = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDashboard).mockReturnValue(queryResult(seededDashboard) as never);
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(queryResult(organizations) as never);
  vi.mocked(hooks.useAdminCompliance).mockReturnValue(
    queryResult({ incidents, recentAuditEvents: [], auditEventCount30d: 0, openIncidentCount: 2 }) as never
  );
  rpcMock.mockImplementation(((name: string) =>
    Promise.resolve(
      name === 'admin_list_doctors_page'
        ? failDoctors
          ? { data: null, error: { message: 'permission denied for function admin_list_doctors_page' } }
          : { data: { total: 0, rows: [], counts: doctorCounts }, error: null }
        : name === 'admin_list_nabidh_page'
          ? { data: { total: 0, rows: [], totals: nabidhTotals }, error: null }
          : name === 'admin_compliance_facts_page'
            ? { data: facts, error: null }
            : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={['/admin/dashboard']}>
      <Routes>
        <Route path="/admin/dashboard" element={<AdminDashboard />} />
        <Route path="/admin/compliance" element={<p>Compliance page</p>} />
        <Route path="/admin/nabidh" element={<p>NABIDH page</p>} />
        <Route path="/admin/doctors" element={<p>Doctors page</p>} />
        <Route path="/admin/organizations" element={<p>Organizations page</p>} />
      </Routes>
    </MemoryRouter>
  );
};

const attention = () => screen.getByRole('region', { name: i18n.t('admin.portal.dashboard.attention.title') });

beforeEach(() => {
  doctorCounts = { all: 10, pending: 2, active: 5, expiring: 1, expired: 1, blocked: 1 };
  nabidhTotals = { failed: 2, blocked: 1, queued: 0, pending: 0, sent_today: 0, clinics: 1, clinics_enabled: 1, labs: 0 };
  incidents = [incident('i1', 'critical', 'open'), incident('i2', 'high', 'closed'), incident('i3', 'low', 'open')];
  organizations = [{ id: 'o1', name: 'Test Org', status: 'pending' }, { id: 'o2', name: 'Test Org 2', status: 'active' }];
  failDoctors = false;
  facts = complianceFactsPayload();
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Dashboard "Needs attention" from real records (QA-527)', () => {
  it('no seeded issues, active sessions or "issues detected"', async () => {
    await renderDashboard();

    expect(document.body).not.toHaveTextContent(/Example seeded issue|Example action|active sessions|issues detected|8765|8,765/);
  });

  it('lists what needs attention, with real counts', async () => {
    await renderDashboard();

    await waitFor(() => expect(attention()).toHaveTextContent('3 NABIDH submissions failed or blocked'));
    expect(attention()).toHaveTextContent('1 open high or critical incident');
    expect(attention()).toHaveTextContent('1 doctor licence expired');
    expect(attention()).toHaveTextContent('1 doctor licence expires within 30 days');
    expect(attention()).toHaveTextContent('2 doctor licences waiting for a decision');
    expect(attention()).toHaveTextContent('1 organization pending');
  });

  it('each item opens its page', async () => {
    await renderDashboard();

    const nabidh = await within(attention()).findByRole('button', { name: /NABIDH submissions failed or blocked/ });
    fireEvent.click(nabidh);
    expect(screen.getByText('NABIDH page')).toBeInTheDocument();
  });

  it('says so when nothing needs attention', async () => {
    doctorCounts = { all: 1, pending: 0, active: 1, expiring: 0, expired: 0, blocked: 0 };
    nabidhTotals = { failed: 0, blocked: 0, queued: 0, pending: 0, sent_today: 0, clinics: 0, clinics_enabled: 0, labs: 0 };
    incidents = [];
    organizations = [];
    await renderDashboard();

    expect(await within(attention()).findByText('Nothing needs attention right now.')).toBeInTheDocument();
  });

  it('a failed check is said plainly, never "nothing needs attention"', async () => {
    failDoctors = true;
    doctorCounts = { all: 0, pending: 0, active: 0, expiring: 0, expired: 0, blocked: 0 };
    nabidhTotals = { failed: 0, blocked: 0, queued: 0, pending: 0, sent_today: 0, clinics: 0, clinics_enabled: 0, labs: 0 };
    incidents = [];
    organizations = [];
    await renderDashboard();

    const alert = await within(attention()).findByRole('alert');
    expect(alert).toHaveTextContent("Some items couldn't be checked.");
    expect(attention()).not.toHaveTextContent('Nothing needs attention right now.');
    failDoctors = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    await waitFor(() => expect(within(attention()).queryByRole('alert')).not.toBeInTheDocument());
  });

  it('counts clinic and pharmacy licences that are expired or not confirmed, and opens Compliance (QA-638)', async () => {
    facts = complianceFactsPayload({
      licences: {
        doctor: licenceFacts({ total: 9, expired: 9 }),
        clinic: licenceFacts({ total: 5, valid: 3, expired: 1, unconfirmed: 1 }),
        pharmacy: licenceFacts({ total: 2, unconfirmed: 1, expiring: 1 }),
      },
    });
    await renderDashboard();

    fireEvent.click(await within(attention()).findByRole('button', { name: '3 clinic or pharmacy licences expired or not confirmed' }));
    expect(screen.getByText('Compliance page')).toBeInTheDocument();
  });

  it('never says "nothing needs attention" when the licence records could not be read (QA-638)', async () => {
    doctorCounts = { all: 1, pending: 0, active: 1, expiring: 0, expired: 0, blocked: 0 };
    nabidhTotals = { failed: 0, blocked: 0, queued: 0, pending: 0, sent_today: 0, clinics: 0, clinics_enabled: 0, labs: 0 };
    incidents = [];
    organizations = [];
    facts = null;
    await renderDashboard();

    expect(await within(attention()).findByRole('alert')).toHaveTextContent("Some items couldn't be checked.");
    expect(attention()).not.toHaveTextContent('Nothing needs attention right now.');
  });

  it('in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await renderDashboard();

    await waitFor(() => expect(attention()).toHaveTextContent('مؤسسة واحدة قيد الانتظار'));
    expect(attention()).toHaveTextContent('يحتاج إلى متابعة');
  });
});
