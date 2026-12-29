import { render, screen } from '@testing-library/react';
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
import { supabase } from '../../lib/supabase';
import { AdminAudit, AdminCompliance, AdminSecurity } from './Portal';
import { complianceFactsPayload, licenceFacts } from './compliance-fixtures';
import { ADMIN_CONTEXT_HOOKS, emptyAdminHooks, queryResult } from './test-fixtures';

/** What the database holds today (seeded example rows), as the dashboard function returns it. */
const dashboard = {
  generatedAt: '2026-12-13T08:00:00Z',
  context: { dha_score: null },
  issues: [],
  portals: [],
  liveActivity: [],
  complianceChecklist: [
    { id: 'c1', label: 'DHA Platform License', detail: 'Valid until Dec 2026', is_compliant: true },
    { id: 'c2', label: 'ISO 27001', detail: 'Renewal due Aug 2026', is_compliant: false },
    { id: 'c3', label: 'Audit Logging', detail: 'All events logged · 7yr retention', is_compliant: true },
  ],
  licenseAlerts: [],
  revenueDaily: [],
  orgsSummary: { total: 0 },
};

const renderAt = (path: '/admin/compliance' | '/admin/security' | '/admin/audit') => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminDashboard).mockReturnValue(queryResult(dashboard) as never);
  vi.mocked(hooks.useAdminCompliance).mockReturnValue(
    queryResult({ incidents: [], recentAuditEvents: [], auditEventCount30d: 4, openIncidentCount: 0 }) as never
  );
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/compliance" element={<AdminCompliance />} />
        <Route path="/admin/security" element={<AdminSecurity />} />
        <Route path="/admin/audit" element={<AdminAudit />} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(() => {
  vi.clearAllMocks();
});

describe('No made-up compliance claims (QA-498)', () => {
  it('the DHA Compliance page has no checklist of licence, ISO or retention claims', () => {
    renderAt('/admin/compliance');

    const main = screen.getByRole('main');
    expect(screen.getByRole('heading', { level: 1, name: 'DHA Compliance' })).toBeInTheDocument();
    expect(main).not.toHaveTextContent(/Compliance Checklist|DHA Platform License|ISO 27001|7yr retention/);
  });

  it('shows the licence and NABIDH facts instead (QA-638)', async () => {
    vi.mocked(supabase.rpc).mockImplementation(((name: string) =>
      Promise.resolve({
        data: name === 'admin_compliance_facts_page' ? complianceFactsPayload({ licences: { doctor: licenceFacts({ total: 4, expired: 1 }), clinic: licenceFacts(), pharmacy: licenceFacts() } }) : null,
        error: null,
      })) as never);
    renderAt('/admin/compliance');

    expect(await screen.findByTestId('fact-doctor')).toHaveTextContent('Doctor licences: 4Expired: 1');
    expect(screen.getByText('Licences that need attention: 0')).toBeInTheDocument();
  });

  it('there is no DHA score, and never the made-up 97.4%', () => {
    renderAt('/admin/compliance');

    const main = screen.getByRole('main');
    expect(main).not.toHaveTextContent(/DHA Score/);
    expect(main).not.toHaveTextContent('97.4');
    // The real figures stay.
    expect(screen.getByText('Open incidents')).toBeInTheDocument();
    expect(screen.getByText('Audit events, last 30 days')).toBeInTheDocument();
  });

  it('the Security page has no DHA score either', () => {
    renderAt('/admin/security');

    expect(screen.getByRole('main')).not.toHaveTextContent(/DHA Score|97\.4/);
  });

  it('the Audit Logs page says what is true: no "7yr retention"', () => {
    renderAt('/admin/audit');

    const main = screen.getByRole('main');
    expect(main).not.toHaveTextContent(/7yr|retention/i);
    expect(main).toHaveTextContent("Changes recorded by the platform. They can't be edited or deleted.");
  });
});
