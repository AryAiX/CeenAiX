import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn() };
});

import { useInsurancePortal, type InsurancePortalData, type InsurancePreAuthorization } from '../../hooks';
import { InsurancePortal, InsurancePreAuthorizations } from './Portal';

const preAuth = (id: string, status: InsurancePreAuthorization['status']): InsurancePreAuthorization => ({
  id,
  externalRef: `PA-${id}`,
  patientName: `Patient ${id}`,
  patientAge: 40,
  patientGender: 'female',
  planTier: null,
  planLabel: null,
  clinicianName: 'Dr. Test',
  providerName: 'Test Clinic',
  procedureName: `Procedure ${id}`,
  procedureIcdCode: null,
  priority: 'routine',
  status,
  requestedAmountAed: 1000,
  approvedAmountAed: status === 'approved' ? 1000 : null,
  coverageLabel: null,
  coveragePercent: null,
  isCeenaixEprescribed: false,
  requestedAt: '2026-11-30T06:00:00.000Z',
  slaDueAt: '2026-11-30T14:00:00.000Z',
});

const data = (preAuthorizations: InsurancePreAuthorization[]): InsurancePortalData => ({
  organization: { id: 'org-1', name: 'QA Insurer', slug: 'qa-insurer', city: 'Dubai' },
  profile: null,
  preAuthorizations,
  claims: [],
  members: [],
  fraudAlerts: [],
  networkProviders: [],
  riskSegments: [],
  reportRuns: [],
  settings: [],
  monthlyClaimsVolume: [],
});

// Rows as the database still has them (seeded AI columns), which the old code bulk-approved.
const aiApproved = (id: string, status: InsurancePreAuthorization['status']): InsurancePreAuthorization =>
  ({ ...preAuth(id, status), aiRecommendation: 'approve', aiConfidencePercent: 98 }) as InsurancePreAuthorization;

const rowFor = (ref: string) => screen.getByText(ref).closest('tr') as HTMLElement;

beforeEach(() => {
  vi.mocked(useInsurancePortal).mockReturnValue({
    data: data([preAuth('A1', 'approved'), preAuth('D1', 'denied'), preAuth('O1', 'overdue')]),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
});

describe('Insurance dashboard pre-auth decisions (QA-318)', () => {
  it('does not offer Review on approved or denied pre-auths (decisions are final)', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );

    for (const ref of ['PA-A1', 'PA-D1']) {
      const row = within(rowFor(ref));
      expect(row.getByRole('button', { name: 'Review' })).toBeDisabled();
    }
  });

  it('still offers Approve, Review and Deny on an open pre-auth', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );

    const row = within(rowFor('PA-O1'));
    expect(row.getByRole('button', { name: 'Approve' })).toBeEnabled();
    expect(row.getByRole('button', { name: 'Review' })).toBeEnabled();
    expect(row.getByRole('button', { name: 'Deny' })).toBeEnabled();
  });
});

describe('No bulk approval on AI scores (QA-319)', () => {
  beforeEach(() => {
    // Rows the old code would have bulk-approved, including a DENIED one.
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([aiApproved('B1', 'review'), aiApproved('B2', 'denied')]),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('the dashboard has no bulk approve button or tile', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    expect(screen.queryByRole('button', { name: /bulk approve/i })).not.toBeInTheDocument();
  });

  it('the pre-authorizations page has no bulk approve button', () => {
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    expect(screen.queryByRole('button', { name: /bulk approve/i })).not.toBeInTheDocument();
  });
});

describe('No made-up AI content (QA-320)', () => {
  const seededAi = (id: string, rec: string, confidence: number): InsurancePreAuthorization =>
    ({ ...preAuth(id, 'review'), aiRecommendation: rec, aiConfidencePercent: confidence }) as InsurancePreAuthorization;

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([seededAi('R1', 'review', 91), seededAi('X1', 'deny', 88)]),
        fraudAlerts: [
          {
            id: 'f1',
            externalRef: 'FRD-1',
            subjectName: 'Subject 1',
            subjectType: 'provider',
            reason: 'Reason',
            score: 80,
            exposureAmountAed: 100,
            severity: 'high',
            status: 'open',
          },
        ],
        // The old loader returned seeded insights; the page must not show them.
        aiInsights: [
          {
            id: 'i1',
            insightType: 'preventive',
            title: 'Seeded insight title',
            description: 'Seeded insight text',
            savingsLabel: 'AED 1M saved',
            savingsAedMin: null,
            savingsAedMax: null,
            subjectRef: null,
            primaryActionLabel: 'Open link',
            primaryActionUrl: 'javascript:alert(1)',
            secondaryActionLabel: null,
            secondaryActionUrl: null,
            displayOrder: 1,
          },
        ],
      } as InsurancePortalData,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('the dashboard shows no AI badges, AI filters, AI insights or "AI-flagged"', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    expect(screen.queryByText(/AI Risk Intelligence|Powered by CeenAiX AI|Seeded insight title|AI-flagged/)).not.toBeInTheDocument();
    expect(screen.queryByText(/AI: (REVIEW|DENY|APPROVE|PENDING)/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/% confidence/)).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /AI Rec/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open link' })).not.toBeInTheDocument();
  });

  it('the pre-authorizations page has no AI filters, AI column or "Run AI triage"', () => {
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    expect(screen.queryByRole('button', { name: /AI:|Run AI triage/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /AI Rec/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/% confidence/)).not.toBeInTheDocument();
  });
});
