import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } } }));
// QA-375: tests can set who is signed in.
const authState = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ signOut: vi.fn(), ...authState.value }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn() };
});

import { useInsurancePortal, type InsurancePortalData, type InsurancePreAuthorization } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import {
  InsuranceClaims,
  InsuranceFraudDetection,
  InsuranceMembers,
  InsuranceNetworkProviders,
  InsurancePortal,
  InsurancePreAuthorizations,
  InsuranceReports,
  InsuranceRiskAnalytics,
  InsuranceSettings,
} from './Portal';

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
  // Open rows: due far in the future unless saved as overdue (then long past), so tests don't depend on the clock.
  slaDueAt: status === 'overdue' ? '2026-11-01T00:00:00.000Z' : '2099-01-01T00:00:00.000Z',
  requestType: null,
  decisionAt: status === 'approved' || status === 'denied' ? '2026-11-30T08:00:00.000Z' : null,
  decisionNote: null,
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
});

// Rows as the database still has them (seeded AI columns), which the old code bulk-approved.
const aiApproved = (id: string, status: InsurancePreAuthorization['status']): InsurancePreAuthorization =>
  ({ ...preAuth(id, status), aiRecommendation: 'approve', aiConfidencePercent: 98 }) as InsurancePreAuthorization;

const rowFor = (ref: string) => screen.getByText(ref).closest('tr') as HTMLElement;
/** The Pre-Authorizations page opens on "Open" (QA-336); decided rows are under "All" / "Approved" / "Denied". */
const showAllTab = () => fireEvent.click(screen.getByRole('button', { name: /^All\b/ }));

beforeEach(() => {
  vi.mocked(useInsurancePortal).mockReturnValue({
    data: data([preAuth('A1', 'approved'), preAuth('D1', 'denied'), preAuth('O1', 'overdue')]),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
});

describe('Insurance dashboard pre-auth decisions (QA-318)', () => {
  it('offers no Approve / Review / Deny on approved or denied pre-auths (decisions are final)', () => {
    // The dashboard queue lists open pre-auths only (QA-325); decided ones are on the Pre-Authorizations page.
    // QA-334: decided rows show the decision instead of greyed-out buttons.
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    showAllTab();

    for (const ref of ['PA-A1', 'PA-D1']) {
      const row = within(rowFor(ref));
      for (const name of ['Approve', 'Review', 'Deny']) {
        expect(row.queryByRole('button', { name })).not.toBeInTheDocument();
      }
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

describe('Dashboard KPI cards use real rows, not fixed profile numbers (QA-321)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T10:00:00.000Z')); // 14:00 Dubai
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([
          { ...preAuth('A9', 'approved'), requestedAt: '2026-11-30T05:00:00.000Z', decisionAt: '2026-11-30T08:00:00.000Z' },
          preAuth('O9', 'review'),
        ]),
        // The fixed numbers saved on the payer profile by the setup data.
        profile: {
          displayName: 'QA Insurer',
          arabicName: null,
          regulatorName: 'Test',
          activeMembers: 7843,
          membersGold: 2847,
          membersSilver: 3104,
          membersBasic: 1892,
          officerName: 'Officer',
          officerTitle: 'Title',
          aiAutoApprovalPercent: 78.2,
          aiAutoApprovalChangePercent: 2.1,
          avgProcessingHours: 4.2,
          slaTargetStandardHours: 8,
          slaTargetUrgentHours: 4,
          preauthTargetOutpatientMinutes: null,
          preauthTargetInpatientMinutes: null,
          claimsTodayTotalAed: 1247840,
          claimsTodayCount: 312,
          claimsTodayApprovedCount: 244,
          claimsTodayApprovedAed: null,
          claimsTodayPendingCount: null,
          claimsTodayPendingAed: null,
          claimsTodayDeniedCount: null,
          claimsTodayDeniedAed: null,
          claimsTodayAppealedCount: null,
          claimsTodayAppealedAed: null,
          damanExposureTodayAed: null,
          claimsMtdAed: null,
          claimsBudgetAed: null,
          claimsBudgetPct: null,
          priorMonthGrowthPercent: null,
        },
        claims: [
          {
            id: 'c1',
            externalRef: 'CLM-1',
            patientName: 'Demo',
            planName: 'Plan',
            planTier: null,
            claimType: null,
            providerName: 'Clinic',
            amountAed: 450,
            status: 'submitted',
            submittedAt: '2026-11-30T07:00:00.000Z',
          },
        ],
        members: [
          { id: 'm1', externalMemberId: 'M1', patientName: 'Demo', planName: 'Plan', utilizationPercent: 0, claimCount: 0, riskLevel: 'low', isActive: true },
          { id: 'm2', externalMemberId: 'M2', patientName: 'Demo', planName: 'Plan', utilizationPercent: 0, claimCount: 0, riskLevel: 'low', isActive: false },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const card = (label: string) => screen.getByText(label).closest('article') as HTMLElement;

  it('shows the counts worked out from the rows', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    expect(within(card('Claims Submitted Today')).getByText('1')).toBeInTheDocument();
    expect(within(card('Pre-Auths Decided Today')).getByText('1')).toBeInTheDocument();
    expect(within(card('Avg Time to Decision')).getByText('3h')).toBeInTheDocument();
    expect(within(card('Active Members')).getByText('1')).toBeInTheDocument();
  });

  it('no longer shows the fixed profile numbers or the auto-approval rate', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    expect(screen.queryByText(/Auto-Approval/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/78\.2%/)).not.toBeInTheDocument();
    expect(screen.queryByText('312')).not.toBeInTheDocument();
    expect(screen.queryByText('4.2h')).not.toBeInTheDocument();
    expect(screen.queryByText(/Gold/)).not.toBeInTheDocument();
  });
});

describe('No DHA compliance claims or made-up SLA targets (QA-322)', () => {
  const baseProfile = {
    displayName: 'QA Insurer',
    arabicName: null,
    regulatorName: 'Test',
    activeMembers: 0,
    membersGold: null,
    membersSilver: null,
    membersBasic: null,
    officerName: 'Officer',
    officerTitle: 'Title',
    aiAutoApprovalPercent: null,
    aiAutoApprovalChangePercent: null,
    avgProcessingHours: null,
    slaTargetStandardHours: null as number | null,
    slaTargetUrgentHours: null as number | null,
    preauthTargetOutpatientMinutes: null,
    preauthTargetInpatientMinutes: null,
    claimsTodayTotalAed: null,
    claimsTodayCount: null,
    claimsTodayApprovedCount: null,
    claimsTodayApprovedAed: null,
    claimsTodayPendingCount: null,
    claimsTodayPendingAed: null,
    claimsTodayDeniedCount: null,
    claimsTodayDeniedAed: null,
    claimsTodayAppealedCount: null,
    claimsTodayAppealedAed: null,
    damanExposureTodayAed: null,
    claimsMtdAed: null,
    claimsBudgetAed: null,
    claimsBudgetPct: null,
    priorMonthGrowthPercent: null,
  };

  const showWith = (
    targets: { standard: number | null; urgent: number | null },
    own: { outpatient: number | null; inpatient: number | null } = { outpatient: null, inpatient: null }
  ) =>
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([{ ...preAuth('U1', 'overdue'), priority: 'urgent' }, preAuth('R1', 'review')]),
        profile: {
          ...baseProfile,
          slaTargetStandardHours: targets.standard,
          slaTargetUrgentHours: targets.urgent,
          preauthTargetOutpatientMinutes: own.outpatient,
          preauthTargetInpatientMinutes: own.inpatient,
        },
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

  const renderDashboard = () =>
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );

  it('makes no DHA claims and shows no always-on ✅', () => {
    showWith({ standard: 8, urgent: 4 });
    renderDashboard();
    expect(screen.queryByText(/DHA/)).not.toBeInTheDocument();
    expect(screen.queryByText(/✅/)).not.toBeInTheDocument();
    expect(screen.getByText('The response time for this pre-authorization has passed.')).toBeInTheDocument();
  });

  // QA-616 (Q5): the targets are now by request type (manager decision, 24 Dec 2026): the standard
  // ones, or the payer's own shorter ones. The old 8h / 4h "standard / urgent" figures are gone.
  it("shows the payer's own shorter targets when they are set", () => {
    showWith({ standard: 8, urgent: 4 }, { outpatient: 240, inpatient: 750 });
    renderDashboard();
    expect(screen.getByText('Your targets: 4h outpatient · 12h 30m inpatient · emergency immediately')).toBeInTheDocument();
    expect(screen.getByText('1 overdue')).toBeInTheDocument();
  });

  it('shows the standard targets when the payer has none, and no 4h / 8h', () => {
    showWith({ standard: null, urgent: null });
    renderDashboard();
    expect(screen.getByText('Your targets: 6h outpatient · 24h inpatient · emergency immediately')).toBeInTheDocument();
    expect(screen.queryByText(/\b4h\b|\b8h\b/)).not.toBeInTheDocument();
  });
});

describe('"Claims Today" card counts today only, with neutral labels (QA-323)', () => {
  const claimRow = (id: string, status: 'submitted' | 'approved' | 'denied', amountAed: number, submittedAt: string) => ({
    id,
    externalRef: id,
    patientName: 'Demo',
    planName: 'Plan',
    planTier: null,
    claimType: null,
    providerName: 'Clinic',
    amountAed,
    status,
    submittedAt,
  });
  const memberRow = (id: string) => ({
    id,
    externalMemberId: id,
    patientName: 'Demo',
    planName: 'Plan',
    utilizationPercent: 0,
    claimCount: 0,
    riskLevel: 'low' as const,
    isActive: true,
  });

  const show = (members: ReturnType<typeof memberRow>[]) =>
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        claims: [
          claimRow('today-open', 'submitted', 450, '2026-11-30T07:00:00.000Z'),
          claimRow('today-approved', 'approved', 1500, '2026-11-30T09:00:00.000Z'),
          claimRow('old-denied', 'denied', 900, '2026-11-20T09:00:00.000Z'),
        ],
        members,
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T10:00:00.000Z')); // 14:00 Dubai
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const claimsCard = () => screen.getByRole('heading', { name: 'Claims Today' }).closest('div.rounded-2xl') as HTMLElement;

  it('totals only the claims submitted today', () => {
    show([memberRow('m1'), memberRow('m2')]);
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    const card = within(claimsCard());
    expect(card.getByText('2 claims submitted today (Dubai time)')).toBeInTheDocument();
    expect(card.getAllByText('AED 1,950').length).toBeGreaterThan(0);
    expect(card.queryByText('AED 900')).not.toBeInTheDocument();
    expect(card.getByText('Claim value per active member').nextSibling).toHaveTextContent('AED 975');
  });

  it('uses neutral labels: no insurer name, no table name, no "Auto-approved"', () => {
    show([]);
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    const card = within(claimsCard());
    expect(card.queryByText(/Daman|insurance_claims|Auto-approved/)).not.toBeInTheDocument();
    expect(card.getByText('Approved')).toBeInTheDocument();
    expect(card.getByText('Claim value per active member').nextSibling).toHaveTextContent('—');
  });
});

describe('Claims chart and budget line come from the claims (QA-324)', () => {
  const claimRow = (id: string, amountAed: number, submittedAt: string) => ({
    id,
    externalRef: id,
    patientName: 'Demo',
    planName: 'Plan',
    planTier: null,
    claimType: null,
    providerName: 'Clinic',
    amountAed,
    status: 'submitted' as const,
    submittedAt,
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T10:00:00.000Z')); // 30 Nov, 14:00 Dubai
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        claims: [
          claimRow('nov-1', 1000, '2026-11-05T08:00:00.000Z'),
          claimRow('nov-2', 500, '2026-11-20T08:00:00.000Z'),
          claimRow('oct', 1200, '2026-10-15T08:00:00.000Z'),
          claimRow('sep', 1000, '2026-09-15T08:00:00.000Z'),
        ],
        profile: {
          displayName: 'QA Insurer',
          arabicName: null,
          regulatorName: 'Test',
          activeMembers: 0,
          membersGold: null,
          membersSilver: null,
          membersBasic: null,
          officerName: 'Officer',
          officerTitle: 'Title',
          aiAutoApprovalPercent: null,
          aiAutoApprovalChangePercent: null,
          avgProcessingHours: null,
          slaTargetStandardHours: null,
          slaTargetUrgentHours: null,
          preauthTargetOutpatientMinutes: null,
          preauthTargetInpatientMinutes: null,
          claimsTodayTotalAed: null,
          claimsTodayCount: null,
          claimsTodayApprovedCount: null,
          claimsTodayApprovedAed: null,
          claimsTodayPendingCount: null,
          claimsTodayPendingAed: null,
          claimsTodayDeniedCount: null,
          claimsTodayDeniedAed: null,
          claimsTodayAppealedCount: null,
          claimsTodayAppealedAed: null,
          damanExposureTodayAed: null,
          // Seeded values: 4.8M "of" 4.0M shown as 21.2% and "on-track".
          claimsMtdAed: 4800000,
          claimsBudgetAed: 3000,
          claimsBudgetPct: 21.2,
          priorMonthGrowthPercent: 5.1,
        },
        // What the old loader returned from the setup table.
        monthlyClaimsVolume: [
          { id: 'apr', year: 2026, month: 4, monthLabel: 'Apr', claimsCount: 890, claimsValueAed: 848000, growthPct: null, isCurrentMonth: true },
        ],
      } as InsurancePortalData,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const chartCard = () => screen.getByRole('heading', { name: /Claims Volume/ }).closest('article') as HTMLElement;

  it('shows the last 6 months up to this Dubai month, from the claims', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    const text = chartCard().textContent ?? '';
    for (const month of ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov']) expect(text).toContain(month);
    expect(text).not.toContain('Apr');
    expect(text).toContain('2 · 1.5K');
  });

  it('works out the budget % and the month names from the data', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    // Money uses the shared formatter (QA-331), which puts a no-break space after "AED".
    const text = (chartCard().textContent ?? '').replace(/\s/g, ' ');
    expect(text).toContain('November so far: AED 1,500 of AED 3,000 budget (50%)');
    expect(text).toContain('October: +20% claim value vs the month before');
    expect(text).not.toMatch(/April|March|on-track|21\.2%|4,800,000/);
  });
});

describe('Pre-auth queue: open rows only, overdue from the SLA time (QA-325)', () => {
  const at = (id: string, status: InsurancePreAuthorization['status'], slaDueAt: string, priority: InsurancePreAuthorization['priority'] = 'routine') => ({
    ...preAuth(id, status),
    slaDueAt,
    priority,
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T10:00:00.000Z'));
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([
        // Saved as "review", but its SLA passed an hour ago: overdue.
        at('LATE', 'review', '2026-11-30T09:00:00.000Z', 'urgent'),
        // Saved as "overdue", SLA passed 2 hours ago.
        at('LATE2', 'overdue', '2026-11-30T08:00:00.000Z'),
        // Open and still in time.
        at('OK', 'review', '2026-11-30T13:30:00.000Z'),
        // Decided long ago; SLA in the past but it is not open.
        at('DONE-A', 'approved', '2026-11-20T08:00:00.000Z'),
        at('DONE-D', 'denied', '2026-11-20T08:00:00.000Z'),
      ]),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const renderDashboard = () =>
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );

  it('the dashboard queue lists open pre-auths only', () => {
    renderDashboard();
    expect(screen.getByText('3 pending')).toBeInTheDocument();
    expect(screen.getByText('PA-LATE')).toBeInTheDocument();
    expect(screen.getByText('PA-OK')).toBeInTheDocument();
    expect(screen.queryByText('PA-DONE-A')).not.toBeInTheDocument();
    expect(screen.queryByText('PA-DONE-D')).not.toBeInTheDocument();
  });

  it('marks a pre-auth overdue once its SLA time has passed, even if saved as "review"', () => {
    renderDashboard();
    const late = within(rowFor('PA-LATE'));
    expect(late.getByText('OVERDUE')).toBeInTheDocument();
    expect(late.getByText('1h 0m overdue')).toBeInTheDocument();
    expect(within(rowFor('PA-OK')).getByText('3h 30m remaining')).toBeInTheDocument();
    expect(within(rowFor('PA-OK')).queryByText('OVERDUE')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Overdue\s*2/ })).toBeInTheDocument();
  });

  it('decided pre-auths show "Decided", not "… overdue"', () => {
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    showAllTab();
    expect(within(rowFor('PA-DONE-A')).getByText('Decided')).toBeInTheDocument();
    expect(within(rowFor('PA-DONE-A')).queryByText(/overdue/i)).not.toBeInTheDocument();
  });

  it('the header shows the real overdue count', () => {
    renderDashboard();
    // QA-379: the sidebar footer now says it too (it read "2 pre-auth overdue"); check the top bar.
    expect(within(screen.getByRole('banner')).getByText('2 pre-auths overdue')).toBeInTheDocument();
    expect(screen.queryByText(/1 pre-auth SLA OVERDUE/)).not.toBeInTheDocument();
  });
});

describe('Approve / Review / Deny ask first, with amount and reason (QA-326)', () => {
  const refetch = vi.fn();
  const rpc = () => vi.mocked(supabase.rpc);

  beforeEach(() => {
    refetch.mockReset();
    rpc().mockReset();
    rpc().mockImplementation(((_name: string, args?: Record<string, unknown>) =>
      Promise.resolve({ data: { id: args?.p_pre_authorization_id }, error: null })) as never);
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([preAuth('OPEN', 'review')]),
      loading: false,
      error: null,
      refetch,
    });
  });

  const renderDashboard = () =>
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
  const openRow = () => within(rowFor('PA-OPEN'));

  it('Approve opens a confirmation instead of approving on one click', () => {
    renderDashboard();
    fireEvent.click(openRow().getByRole('button', { name: 'Approve' }));
    expect(screen.getByRole('dialog', { name: 'Approve pre-authorization' })).toBeInTheDocument();
    expect(rpc()).not.toHaveBeenCalled();
  });

  it('approves a partial amount, never more than requested', async () => {
    renderDashboard();
    fireEvent.click(openRow().getByRole('button', { name: 'Approve' }));
    const dialog = within(screen.getByRole('dialog'));
    const amount = dialog.getByLabelText('Approved amount (AED)');
    expect(amount).toHaveValue(1000);

    fireEvent.change(amount, { target: { value: '1500' } });
    expect(dialog.getByText(/can't be more than/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Approve' })).toBeDisabled();

    fireEvent.change(amount, { target: { value: '600' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(rpc()).toHaveBeenCalledWith('insurance_decide_pre_authorization', {
      p_pre_authorization_id: 'OPEN',
      p_decision: 'approve',
      p_approved_amount_aed: 600,
      p_decision_note: null,
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Deny needs the officer’s own reason (no fixed English note)', async () => {
    renderDashboard();
    fireEvent.click(openRow().getByRole('button', { name: 'Deny' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Deny pre-authorization' }));
    expect(dialog.getByRole('button', { name: 'Deny' })).toBeDisabled();

    fireEvent.change(dialog.getByLabelText('Reason for denial'), { target: { value: 'Not covered by the plan' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(rpc()).toHaveBeenCalledWith(
      'insurance_decide_pre_authorization',
      expect.objectContaining({ p_decision: 'deny', p_decision_note: 'Not covered by the plan' })
    );
  });

  it('Review needs a note; Cancel and Escape close without saving', () => {
    renderDashboard();
    fireEvent.click(openRow().getByRole('button', { name: 'Review' }));
    let dialog = within(screen.getByRole('dialog', { name: 'Mark for review' }));
    expect(dialog.getByRole('button', { name: 'Mark for review' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(openRow().getByRole('button', { name: 'Deny' }));
    dialog = within(screen.getByRole('dialog'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(rpc()).not.toHaveBeenCalled();
  });

  it('keeps the dialog open and shows the refusal when saving fails', async () => {
    rpc().mockResolvedValueOnce({ data: null, error: { message: 'This pre-authorization has already been decided.' } } as never);
    renderDashboard();
    fireEvent.click(openRow().getByRole('button', { name: 'Approve' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already been decided');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(refetch).not.toHaveBeenCalled();
  });
});

describe('Top Network Providers shows true figures (QA-327)', () => {
  const provider = (id: string, claimsCount: number, approval: number, denial: number | null) => ({
    id,
    providerName: `Provider ${id}`,
    specialty: 'General',
    claimsCount,
    approvalRatePercent: approval,
    averageCostAed: 500,
    performanceFlag: 'Standard',
    denialRatePercent: denial,
    fraudScore: 'low' as const,
    networkNote: null,
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        // Already sorted by claims (the loader orders by claims_count).
        networkProviders: [
          provider('A', 90, 92, null),
          provider('B', 80, 97, 3),
          provider('C', 70, 90, 8),
          provider('D', 60, 90, 2),
          provider('E', 50, 90, 1),
          provider('F', 40, 90, 1),
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  const providersCard = () => screen.getByRole('heading', { name: 'Top Network Providers' }).closest('article') as HTMLElement;
  const providerRow = (name: string) => within(providersCard()).getByText(name).closest('tr') as HTMLElement;

  it('shows "—" when the denial rate is unknown, never the approval rate', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    // QA-365 added an Approval column (Provider, Claims, Avg Value, Approval, Denial, Fraud): check the Denial cell itself.
    const denialCell = (name: string) => within(providerRow(name)).getAllByRole('cell')[4];
    expect(denialCell('Provider A')).toHaveTextContent(/^—$/);
    expect(within(providerRow('Provider A')).getAllByRole('cell')[3]).toHaveTextContent('92%');
    expect(denialCell('Provider C')).toHaveTextContent(/^8%$/);
  });

  it('has no ✅ / ⚠ against a made-up line and no "this month"', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    const card = within(providersCard());
    expect(card.queryByText(/✅|⚠/)).not.toBeInTheDocument();
    expect(card.queryByText(/this month/)).not.toBeInTheDocument();
    expect(card.getByText('By number of claims')).toBeInTheDocument();
  });

  it('lists the top 5 only', () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    const card = within(providersCard());
    expect(card.getByText('Provider E')).toBeInTheDocument();
    expect(card.queryByText('Provider F')).not.toBeInTheDocument();
  });
});

describe('Resolve on a fraud alert asks for a note (QA-328)', () => {
  const refetch = vi.fn();
  const rpc = () => vi.mocked(supabase.rpc);

  beforeEach(() => {
    refetch.mockReset();
    rpc().mockReset();
    rpc().mockImplementation(((_name: string, args?: Record<string, unknown>) =>
      Promise.resolve({ data: { id: args?.p_alert_id }, error: null })) as never);
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        fraudAlerts: [
          {
            id: 'F1',
            externalRef: 'FRD-1',
            subjectName: 'Demo Clinic',
            subjectType: 'provider',
            reason: 'Repeat claims',
            score: 80,
            exposureAmountAed: 100,
            severity: 'high',
            status: 'open',
          },
        ],
      },
      loading: false,
      error: null,
      refetch,
    });
  });

  const renderDashboard = () =>
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );

  it('Resolve opens a confirmation instead of resolving on one click', () => {
    renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    expect(screen.getByRole('dialog', { name: 'Resolve fraud alert' })).toBeInTheDocument();
    expect(rpc()).not.toHaveBeenCalled();
  });

  it('saves the officer’s note (no fixed English note)', async () => {
    renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Resolve' })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('What was found'), { target: { value: 'Duplicate submission, provider told' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(rpc()).toHaveBeenCalledWith('insurance_update_fraud_alert_status', {
      p_alert_id: 'F1',
      p_status: 'resolved',
      p_resolution_note: 'Duplicate submission, provider told',
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Cancel closes without saving', () => {
    renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(rpc()).not.toHaveBeenCalled();
  });
});

describe('Plain error messages, raw error to the console only (QA-330)', () => {
  const rpc = () => vi.mocked(supabase.rpc);
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rpc().mockReset();
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  const showLoadError = (error: string) =>
    vi.mocked(useInsurancePortal).mockReturnValue({ data: null, loading: false, error, refetch: vi.fn() });

  it('a failed load shows a plain message with "Try again", not the raw error', () => {
    showLoadError('permission denied for table insurance_claims');
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    expect(screen.getByText('Could not load the insurance portal. Try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText(/permission denied/)).not.toBeInTheDocument();
    expect(consoleError).toHaveBeenCalledWith('[insurance] load failed:', 'permission denied for table insurance_claims');
  });

  it('no insurance membership says so in plain words', () => {
    showLoadError('No active insurance organization membership found.');
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    expect(screen.getByText(/isn't linked to an active insurance organisation/)).toBeInTheDocument();
  });

  it('a failed decision shows a plain message and keeps the raw error out of the page', async () => {
    rpc().mockResolvedValueOnce({
      data: null,
      error: { message: 'duplicate key value violates unique constraint "insurance_pre_authorizations_pkey"' },
    } as never);
    vi.mocked(useInsurancePortal).mockReturnValue({ data: data([preAuth('OPEN', 'review')]), loading: false, error: null, refetch: vi.fn() });
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    fireEvent.click(within(rowFor('PA-OPEN')).getByRole('button', { name: 'Approve' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the change. Try again.');
    expect(screen.queryByText(/duplicate key|_pkey/)).not.toBeInTheDocument();
    expect(consoleError).toHaveBeenCalled();
  });

  it('a known database refusal is explained in plain words', async () => {
    rpc().mockResolvedValueOnce({ data: null, error: { message: 'This pre-authorization has already been decided.' } } as never);
    vi.mocked(useInsurancePortal).mockReturnValue({ data: data([preAuth('OPEN', 'review')]), loading: false, error: null, refetch: vi.fn() });
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    fireEvent.click(within(rowFor('PA-OPEN')).getByRole('button', { name: 'Deny' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Reason for denial'), { target: { value: 'Not covered' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Deny' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already been decided. Refresh the page to see the latest.');
  });

  it('a failed "Investigate" on a fraud alert shows a plain message', async () => {
    rpc().mockResolvedValueOnce({ data: null, error: { message: 'JWT expired' } } as never);
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        fraudAlerts: [
          { id: 'F1', externalRef: 'FRD-1', subjectName: 'Demo', subjectType: 'provider', reason: 'r', score: 70, exposureAmountAed: 1, severity: 'high', status: 'open' },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: /Investigate/ }));
    expect(await screen.findByText('Could not save the change. Try again.')).toBeInTheDocument();
    expect(screen.queryByText(/JWT/)).not.toBeInTheDocument();
  });
});

describe('Dashboard on a phone, no duplicate buttons (QA-332)', () => {
  let restoreMatchMedia: (() => void) | null = null;
  const mockPhone = (isPhone: boolean) => {
    const previous = window.matchMedia;
    window.matchMedia = vi.fn(() => ({ matches: isPhone, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    restoreMatchMedia = () => {
      window.matchMedia = previous;
    };
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T10:00:00.000Z'));
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([
        { ...preAuth('LATE', 'review'), slaDueAt: '2026-11-30T09:00:00.000Z' },
        { ...preAuth('OK', 'review'), slaDueAt: '2026-11-30T12:15:00.000Z' },
      ]),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    restoreMatchMedia?.();
    restoreMatchMedia = null;
  });

  const renderDashboard = () =>
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
  const queueCard = () => within(screen.getByRole('heading', { name: 'Pre-Authorization Queue' }).closest('article') as HTMLElement);

  it('shows one card per pre-auth on a phone, with SLA, overdue badge and buttons (no wide table)', () => {
    mockPhone(true);
    renderDashboard();
    expect(queueCard().queryByRole('table')).not.toBeInTheDocument();
    const cards = screen.getAllByTestId('preauth-card');
    expect(cards).toHaveLength(2);
    const late = within(cards.find((card) => card.textContent?.includes('PA-LATE')) as HTMLElement);
    expect(late.getByText('OVERDUE')).toBeInTheDocument();
    expect(late.getByText('1h 0m overdue')).toBeInTheDocument();
    expect(late.getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('the buttons on a phone card open the same confirmation', () => {
    mockPhone(true);
    renderDashboard();
    const ok = within(screen.getAllByTestId('preauth-card').find((card) => card.textContent?.includes('PA-OK')) as HTMLElement);
    fireEvent.click(ok.getByRole('button', { name: 'Deny' }));
    expect(screen.getByRole('dialog', { name: 'Deny pre-authorization' })).toBeInTheDocument();
  });

  it('keeps the table on wider screens', () => {
    mockPhone(false);
    renderDashboard();
    expect(queueCard().getByRole('table')).toBeInTheDocument();
    expect(screen.queryAllByTestId('preauth-card')).toHaveLength(0);
  });

  it('has no bottom row of buttons that repeat the menu and the "View All" links', () => {
    renderDashboard();
    for (const label of ['Review Pre-Auths', 'Review Fraud', 'Generate Report', 'Member Search', 'Provider Query']) {
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    }
  });
});

describe('Decided pre-auths show the decision (QA-334)', () => {
  let restoreMatchMedia: (() => void) | null = null;

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([
        { ...preAuth('PART', 'approved'), approvedAmountAed: 600, decisionAt: '2026-11-30T08:05:00.000Z', decisionNote: 'Six of ten sessions' },
        { ...preAuth('FULL', 'approved'), approvedAmountAed: 1000, decisionAt: '2026-11-30T08:05:00.000Z' },
        { ...preAuth('NO', 'denied'), decisionAt: '2026-11-30T08:05:00.000Z', decisionNote: 'Not covered by the plan' },
        preAuth('OPEN', 'review'),
      ]),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    restoreMatchMedia?.();
    restoreMatchMedia = null;
  });

  const renderPage = () => {
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    showAllTab();
  };
  const decisionIn = (ref: string) => within(rowFor(ref)).getByTestId('preauth-decision').textContent?.replace(/\s/g, ' ') ?? '';

  it('a partial approval shows the approved amount against the request, the Dubai date and the note', () => {
    renderPage();
    const text = decisionIn('PA-PART');
    expect(text).toContain('Approved');
    expect(text).toContain('AED 600 of AED 1,000');
    expect(text).toContain('Nov 30, 2026, 12:05'); // 08:05 UTC is 12:05 in Dubai
    expect(text).toContain('Note: Six of ten sessions');
  });

  it('a full approval shows the amount only', () => {
    renderPage();
    const text = decisionIn('PA-FULL');
    expect(text).toContain('AED 1,000');
    expect(text).not.toContain(' of ');
  });

  it('a denial shows the reason', () => {
    renderPage();
    const text = decisionIn('PA-NO');
    expect(text).toContain('Denied');
    expect(text).toContain('Reason: Not covered by the plan');
  });

  it('open pre-auths keep their buttons and show no decision', () => {
    renderPage();
    const row = within(rowFor('PA-OPEN'));
    expect(row.getByRole('button', { name: 'Approve' })).toBeEnabled();
    expect(row.queryByTestId('preauth-decision')).not.toBeInTheDocument();
  });

  it('phone cards show the decision too', () => {
    const previous = window.matchMedia;
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    restoreMatchMedia = () => {
      window.matchMedia = previous;
    };
    renderPage();
    const card = screen.getAllByTestId('preauth-card').find((item) => item.textContent?.includes('PA-NO')) as HTMLElement;
    expect(within(card).getByText('Reason: Not covered by the plan')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Deny' })).not.toBeInTheDocument();
  });
});

describe('Pre-auth references are shown in full (QA-335)', () => {
  let restoreMatchMedia: (() => void) | null = null;

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([
        { ...preAuth('A', 'review'), externalRef: 'PA-20260407-00912' },
        { ...preAuth('B', 'review'), externalRef: 'PA-20260408-00912' },
      ]),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    restoreMatchMedia?.();
    restoreMatchMedia = null;
  });

  it('shows the full reference in the table, so two days with the same number stay apart', () => {
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    expect(screen.getByText('PA-20260407-00912')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByText('PA-20260408-00912')).toBeInTheDocument();
    expect(screen.queryByText('PA-00912')).not.toBeInTheDocument();
  });

  it('shows the full reference on phone cards', () => {
    const previous = window.matchMedia;
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    restoreMatchMedia = () => {
      window.matchMedia = previous;
    };
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    expect(screen.getByText('PA-20260407-00912')).toHaveAttribute('dir', 'ltr');
    expect(screen.queryByText('PA-00912')).not.toBeInTheDocument();
  });
});

describe('Pre-Authorizations tabs (QA-336)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T10:00:00.000Z'));
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([
        // Saved order is by SLA time, like the loader returns it.
        { ...preAuth('APP-OLD', 'approved'), priority: 'urgent', slaDueAt: '2026-11-20T08:00:00.000Z', decisionAt: '2026-11-21T08:00:00.000Z' },
        { ...preAuth('DEN', 'denied'), slaDueAt: '2026-11-25T08:00:00.000Z', decisionAt: '2026-11-29T08:00:00.000Z' },
        { ...preAuth('LATE', 'review'), slaDueAt: '2026-11-30T09:00:00.000Z' },
        { ...preAuth('SOON', 'review'), priority: 'urgent', slaDueAt: '2026-11-30T11:00:00.000Z' },
        { ...preAuth('LATER', 'review'), slaDueAt: '2026-11-30T15:00:00.000Z' },
        { ...preAuth('APP-NEW', 'approved'), slaDueAt: '2026-11-30T16:00:00.000Z', decisionAt: '2026-11-30T09:30:00.000Z' },
      ]),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const renderPage = () =>
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
  const refsShown = () =>
    [...document.querySelectorAll('tbody tr')]
      .map((row) => row.querySelector('[dir="ltr"]')?.textContent ?? '')
      .filter(Boolean);
  const tab = (name: RegExp) => screen.getByRole('button', { name });

  it('opens on "Open": waiting pre-auths only, overdue first, then by SLA time', () => {
    renderPage();
    expect(tab(/^Open \d/)).toHaveAttribute('aria-pressed', 'true');
    expect(refsShown()).toEqual(['PA-LATE', 'PA-SOON', 'PA-LATER']);
  });

  it('counts each tab correctly ("Urgent" counts open ones only)', () => {
    renderPage();
    expect(tab(/^Open \d/)).toHaveTextContent('Open 3');
    expect(tab(/^Urgent \d/)).toHaveTextContent('Urgent 1');
    expect(tab(/^Overdue \d/)).toHaveTextContent('Overdue 1');
    expect(tab(/^Approved \d/)).toHaveTextContent('Approved 2');
    expect(tab(/^Denied \d/)).toHaveTextContent('Denied 1');
    expect(tab(/^All \d/)).toHaveTextContent('All 6');
  });

  it('has a Denied tab, and decided tabs list the newest decision first', () => {
    renderPage();
    fireEvent.click(tab(/^Denied \d/));
    expect(refsShown()).toEqual(['PA-DEN']);
    fireEvent.click(tab(/^Approved \d/));
    expect(refsShown()).toEqual(['PA-APP-NEW', 'PA-APP-OLD']);
  });

  it('"All" lists open pre-auths first, then decided ones newest first', () => {
    renderPage();
    fireEvent.click(tab(/^All \d/));
    expect(refsShown()).toEqual(['PA-LATE', 'PA-SOON', 'PA-LATER', 'PA-APP-NEW', 'PA-DEN', 'PA-APP-OLD']);
  });
});

describe('Priority shown on each pre-auth (QA-337)', () => {
  let restoreMatchMedia: (() => void) | null = null;

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([
        { ...preAuth('U', 'review'), priority: 'urgent' },
        { ...preAuth('H', 'review'), priority: 'high' },
        { ...preAuth('R', 'review'), priority: 'routine' },
      ]),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    restoreMatchMedia?.();
    restoreMatchMedia = null;
  });

  it('each table row shows urgent / high / routine', () => {
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    expect(within(rowFor('PA-U')).getByTestId('preauth-priority')).toHaveTextContent('Urgent');
    expect(within(rowFor('PA-H')).getByTestId('preauth-priority')).toHaveTextContent('High');
    expect(within(rowFor('PA-R')).getByTestId('preauth-priority')).toHaveTextContent('Routine');
  });

  it('phone cards show the priority too', () => {
    const previous = window.matchMedia;
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    restoreMatchMedia = () => {
      window.matchMedia = previous;
    };
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
    const card = screen.getAllByTestId('preauth-card').find((item) => item.textContent?.includes('PA-H')) as HTMLElement;
    expect(within(card).getByTestId('preauth-priority')).toHaveTextContent('High');
  });
});

describe('Pre-Authorizations page shows 50 at a time (QA-338)', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({
    ...preAuth(`N${String(i).padStart(3, '0')}`, 'review' as const),
    slaDueAt: new Date(Date.UTC(2099, 0, 1, 0, i)).toISOString(),
  }));

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({ data: data(many), loading: false, error: null, refetch: vi.fn() });
  });

  const renderPage = () =>
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );
  const rowCount = () => document.querySelectorAll('tbody tr').length;

  it('draws the first 50 only, and says how many there are', () => {
    renderPage();
    expect(rowCount()).toBe(50);
    expect(screen.getByText('Showing 50 of 120')).toBeInTheDocument();
  });

  it('"Show more" adds 50 at a time and disappears at the end', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    expect(rowCount()).toBe(100);
    fireEvent.click(screen.getByRole('button', { name: 'Show more (20 left)' }));
    expect(rowCount()).toBe(120);
    expect(screen.getByText('Showing 120 of 120')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument();
  });

  it('a new search starts again from the first 50', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    expect(rowCount()).toBe(100);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search pre-authorizations' }), { target: { value: 'Patient N0' } });
    expect(rowCount()).toBe(50);
    expect(screen.getByText('Showing 50 of 100')).toBeInTheDocument();
  });
});

describe('Pre-Authorizations search (QA-339)', () => {
  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([
        { ...preAuth('ONE', 'review'), clinicianName: 'Dr. Layla Haddad' },
        { ...preAuth('TWO', 'review'), clinicianName: 'Dr. Omar Saleh' },
      ]),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  const renderPage = () =>
    render(
      <MemoryRouter>
        <InsurancePreAuthorizations />
      </MemoryRouter>
    );

  it('has a labelled search box', () => {
    renderPage();
    expect(screen.getByRole('searchbox', { name: 'Search pre-authorizations' })).toBeInTheDocument();
  });

  it('finds a pre-auth by the doctor, ignoring extra spaces and case', () => {
    renderPage();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search pre-authorizations' }), { target: { value: '  layla  ' } });
    expect(screen.getByText('PA-ONE')).toBeInTheDocument();
    expect(screen.queryByText('PA-TWO')).not.toBeInTheDocument();
  });
});

describe('Claims page: decided claims cannot be reopened (QA-340)', () => {
  const claimRow = (id: string, status: 'submitted' | 'under_review' | 'approved' | 'denied' | 'appealed') => ({
    id,
    externalRef: `CLM-${id}`,
    patientName: `Patient ${id}`,
    planName: 'Plan',
    planTier: null,
    claimType: null,
    providerName: 'Clinic',
    amountAed: 500,
    status,
    submittedAt: '2026-11-30T07:00:00.000Z',
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data([]), claims: [claimRow('A', 'approved'), claimRow('D', 'denied'), claimRow('S', 'submitted'), claimRow('P', 'appealed')] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  const claimRowEl = (ref: string) => within(screen.getByText(ref).closest('tr') as HTMLElement);

  it('offers no Approve / Review / Deny on approved and denied claims', () => {
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );
    // QA-344: decided claims are under "All" / "Approved" / "Denied" and show the decision instead of buttons.
    fireEvent.click(screen.getByRole('button', { name: /^All \d/ }));
    for (const ref of ['CLM-A', 'CLM-D']) {
      for (const name of ['Approve', 'Review', 'Deny']) {
        expect(claimRowEl(ref).queryByRole('button', { name })).not.toBeInTheDocument();
      }
    }
  });

  it('keeps the buttons on open claims, including an appealed one', () => {
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );
    for (const ref of ['CLM-S', 'CLM-P']) {
      expect(claimRowEl(ref).getByRole('button', { name: 'Approve' })).toBeEnabled();
      expect(claimRowEl(ref).getByRole('button', { name: 'Review' })).toBeEnabled();
      expect(claimRowEl(ref).getByRole('button', { name: 'Deny' })).toBeEnabled();
    }
  });
});

describe('Claim decisions ask first, with a reason to deny (QA-341)', () => {
  const refetch = vi.fn();
  const rpc = () => vi.mocked(supabase.rpc);
  const openClaim = {
    id: 'C1',
    externalRef: 'CLM-OPEN',
    patientName: 'Demo Member',
    planName: 'Plan',
    planTier: null,
    claimType: null,
    providerName: 'Demo Clinic',
    amountAed: 450,
    status: 'submitted' as const,
    submittedAt: '2026-11-30T07:00:00.000Z',
  };

  beforeEach(() => {
    refetch.mockReset();
    rpc().mockReset();
    rpc().mockImplementation(((_name: string, args?: Record<string, unknown>) =>
      Promise.resolve({ data: { id: args?.p_claim_id }, error: null })) as never);
    vi.mocked(useInsurancePortal).mockReturnValue({ data: { ...data([]), claims: [openClaim] }, loading: false, error: null, refetch });
  });

  const renderClaims = () =>
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );
  const claimRowEl = () => within(screen.getByText('CLM-OPEN').closest('tr') as HTMLElement);

  it('Approve opens a confirmation instead of approving on one click', () => {
    renderClaims();
    fireEvent.click(claimRowEl().getByRole('button', { name: 'Approve' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Approve claim' }));
    expect(dialog.getByText('Demo Member')).toBeInTheDocument();
    expect(rpc()).not.toHaveBeenCalled();
  });

  it('Deny needs the officer’s own reason (no fixed English note)', async () => {
    renderClaims();
    fireEvent.click(claimRowEl().getByRole('button', { name: 'Deny' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Deny claim' }));
    expect(dialog.getByRole('button', { name: 'Deny' })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Reason for denial'), { target: { value: 'Service not covered' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(rpc()).toHaveBeenCalledWith('insurance_adjudicate_claim', {
      p_claim_id: 'C1',
      p_decision: 'deny',
      p_adjudication_note: 'Service not covered',
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('an approval without a note saves no note', async () => {
    renderClaims();
    fireEvent.click(claimRowEl().getByRole('button', { name: 'Approve' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(rpc()).toHaveBeenCalledWith('insurance_adjudicate_claim', { p_claim_id: 'C1', p_decision: 'approve', p_adjudication_note: null });
  });

  it('Cancel and Escape close without saving', () => {
    renderClaims();
    fireEvent.click(claimRowEl().getByRole('button', { name: 'Review' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Put claim under review' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(claimRowEl().getByRole('button', { name: 'Deny' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(rpc()).not.toHaveBeenCalled();
  });

  it('explains an already decided claim in plain words and keeps the dialog open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rpc().mockResolvedValueOnce({ data: null, error: { message: 'This claim has already been decided.' } } as never);
    renderClaims();
    fireEvent.click(claimRowEl().getByRole('button', { name: 'Approve' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This claim has already been decided. Refresh the page to see the latest.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(refetch).not.toHaveBeenCalled();
  });
});

describe('Claims KPI cards use real figures (QA-343)', () => {
  const claim = (id: string, status: 'submitted' | 'under_review' | 'approved' | 'denied' | 'appealed', amountAed: number) => ({
    id,
    externalRef: `CLM-${id}`,
    patientName: 'Demo',
    planName: 'Plan',
    planTier: null,
    claimType: null,
    providerName: 'Clinic',
    amountAed,
    status,
    submittedAt: '2026-11-30T07:00:00.000Z',
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        // The fixed "auto-approval" number from the setup data must not show.
        profile: { aiAutoApprovalPercent: 78.2 } as InsurancePortalData['profile'],
        claims: [claim('1', 'approved', 1000), claim('2', 'approved', 500), claim('3', 'denied', 300), claim('4', 'submitted', 200), claim('5', 'under_review', 100), claim('6', 'appealed', 50)],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  // The KPI card is the article that has the big number (tabs and status pills use the same words).
  const card = (label: string) =>
    (screen
      .getAllByText(label)
      .map((element) => element.closest('article'))
      .find((article) => article?.querySelector('.text-2xl')) as HTMLElement).textContent?.replace(/\s/g, ' ') ?? '';

  it('shows approved and denied counts with their amounts, and no made-up captions', () => {
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );
    expect(card('Total claim value')).toContain('AED 2,150');
    expect(card('Total claim value')).toContain('6 claims (all time)');
    expect(card('Approved')).toContain('2');
    expect(card('Approved')).toContain('Total AED 1,500');
    expect(card('Denied')).toContain('Total AED 300');
    expect(card('Pending')).toContain('1 under review · 1 submitted');
    expect(card('Appealed')).toContain('Waiting for a new decision');
    expect(screen.queryByText(/Auto-Approved|auto-rate|AI auto-approved|this period|Awaiting appeal window|Re-adjudication queue|78\.2/)).not.toBeInTheDocument();
  });
});

describe('Claims: "To decide" by default, decided claims show the decision (QA-344)', () => {
  const claim = (id: string, status: 'submitted' | 'under_review' | 'approved' | 'denied' | 'appealed', extra: Record<string, unknown> = {}) => ({
    id,
    externalRef: `CLM-${id}`,
    patientName: `Patient ${id}`,
    planName: 'Plan',
    planTier: null,
    claimType: null,
    providerName: 'Clinic',
    amountAed: 500,
    status,
    submittedAt: '2026-11-30T07:00:00.000Z',
    ...extra,
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        claims: [
          claim('SUB', 'submitted'),
          claim('REV', 'under_review'),
          claim('APL', 'appealed'),
          claim('OK-OLD', 'approved', { adjudicatedAt: '2026-11-20T08:00:00.000Z' }),
          claim('OK-NEW', 'approved', { adjudicatedAt: '2026-11-30T08:05:00.000Z', adjudicationNote: 'Invoice checked' }),
          claim('NO', 'denied', { adjudicatedAt: '2026-11-29T10:00:00.000Z', adjudicationNote: 'Service not covered' }),
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  const renderClaims = () =>
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );
  const refsShown = () => [...document.querySelectorAll('tbody tr td:first-child')].map((cell) => cell.textContent ?? '');
  const tab = (name: RegExp) => screen.getByRole('button', { name });

  it('opens on "To decide": submitted, under review and appealed claims only', () => {
    renderClaims();
    expect(tab(/^To decide \d/)).toHaveAttribute('aria-pressed', 'true');
    expect(tab(/^To decide \d/)).toHaveTextContent('To decide 3');
    expect(refsShown().sort()).toEqual(['CLM-APL', 'CLM-REV', 'CLM-SUB']);
  });

  it('a denied claim shows the reason and the Dubai date instead of buttons', () => {
    renderClaims();
    fireEvent.click(tab(/^Denied \d/));
    const row = within(screen.getByText('CLM-NO').closest('tr') as HTMLElement);
    const text = row.getByTestId('claim-decision').textContent ?? '';
    expect(text).toContain('Denied');
    expect(text).toContain('Reason: Service not covered');
    expect(text).toContain('Nov 29, 2026, 14:00');
    expect(row.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('the Approved tab lists the newest decision first, with the note', () => {
    renderClaims();
    fireEvent.click(tab(/^Approved \d/));
    expect(refsShown()).toEqual(['CLM-OK-NEW', 'CLM-OK-OLD']);
    expect(within(screen.getByText('CLM-OK-NEW').closest('tr') as HTMLElement).getByTestId('claim-decision')).toHaveTextContent('Note: Invoice checked');
  });
});

describe('Claims: Dubai dates, translated status and type (QA-345)', () => {
  const claim = (id: string, submittedAt: string, claimType: string | null, status: 'submitted' | 'under_review' | 'appealed') => ({
    id,
    externalRef: `CLM-${id}`,
    patientName: 'Demo',
    planName: 'Plan',
    planTier: null,
    claimType,
    providerName: 'Clinic',
    amountAed: 100,
    status,
    submittedAt,
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        claims: [
          // 21:30 UTC on 30 Nov is already 1 Dec in Dubai.
          claim('LATE', '2026-11-30T21:30:00.000Z', 'consultation', 'under_review'),
          claim('ODD', '2026-11-30T08:00:00.000Z', 'Home visit', 'submitted'),
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const rowOf = (ref: string) => within(screen.getByText(ref).closest('tr') as HTMLElement);

  it('shows the Dubai date, a readable status and a readable type', () => {
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );
    expect(rowOf('CLM-LATE').getByText('Dec 1, 2026')).toBeInTheDocument();
    expect(rowOf('CLM-LATE').getByText('Under review')).toBeInTheDocument();
    expect(rowOf('CLM-LATE').getByText('Consultation')).toBeInTheDocument();
    expect(rowOf('CLM-ODD').getByText('Home visit')).toBeInTheDocument(); // unknown type shown as stored
  });

  it('shows status, type and date in Arabic', async () => {
    await i18n.changeLanguage('ar');
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );
    expect(rowOf('CLM-LATE').getByText('قيد المراجعة')).toBeInTheDocument();
    expect(rowOf('CLM-LATE').getByText('استشارة')).toBeInTheDocument();
    expect(rowOf('CLM-LATE').getByText(/ديسمبر/)).toBeInTheDocument();
  });
});

describe('Claims page shows 50 at a time (QA-346)', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({
    id: `K${i}`,
    externalRef: `CLM-K${String(i).padStart(3, '0')}`,
    patientName: `Member ${i}`,
    planName: 'Plan',
    planTier: null,
    claimType: null,
    providerName: i < 100 ? 'Clinic North' : 'Clinic South',
    amountAed: 100,
    status: 'submitted' as const,
    submittedAt: '2026-11-30T07:00:00.000Z',
  }));

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({ data: { ...data([]), claims: many }, loading: false, error: null, refetch: vi.fn() });
  });

  const renderClaims = () =>
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );
  const rowCount = () => document.querySelectorAll('tbody tr').length;

  it('draws the first 50 only, and "Show more" adds 50 at a time', () => {
    renderClaims();
    expect(rowCount()).toBe(50);
    expect(screen.getByText('Showing 50 of 120')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    expect(rowCount()).toBe(100);
    fireEvent.click(screen.getByRole('button', { name: 'Show more (20 left)' }));
    expect(rowCount()).toBe(120);
    expect(screen.queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument();
  });

  it('a new search starts again from the first 50', () => {
    renderClaims();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search claims' }), { target: { value: 'north' } });
    expect(rowCount()).toBe(50);
    expect(screen.getByText('Showing 50 of 100')).toBeInTheDocument();
  });
});

describe('Claims on a phone (QA-347)', () => {
  let restoreMatchMedia: (() => void) | null = null;
  const mockPhone = (isPhone: boolean) => {
    const previous = window.matchMedia;
    window.matchMedia = vi.fn(() => ({ matches: isPhone, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia;
    restoreMatchMedia = () => {
      window.matchMedia = previous;
    };
  };
  const claim = (id: string, status: 'submitted' | 'denied', extra: Record<string, unknown> = {}) => ({
    id,
    externalRef: `CLM-${id}`,
    patientName: `Member ${id}`,
    planName: 'Plan',
    planTier: null,
    claimType: 'lab',
    providerName: 'Demo Lab',
    amountAed: 320,
    status,
    submittedAt: '2026-11-30T07:00:00.000Z',
    ...extra,
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data([]), claims: [claim('OPEN', 'submitted'), claim('NO', 'denied', { adjudicatedAt: '2026-11-29T10:00:00.000Z', adjudicationNote: 'Not covered' })] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    restoreMatchMedia?.();
    restoreMatchMedia = null;
  });

  const renderClaims = () =>
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );

  it('shows one card per claim with amount, status, type and the buttons (no wide table)', () => {
    mockPhone(true);
    renderClaims();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const card = within(screen.getByTestId('claim-card'));
    expect(card.getByText('CLM-OPEN')).toBeInTheDocument();
    expect(card.getByText('AED 320')).toBeInTheDocument();
    expect(card.getByText('Submitted')).toBeInTheDocument();
    expect(card.getByText(/Demo Lab · Lab/)).toBeInTheDocument();
    fireEvent.click(card.getByRole('button', { name: 'Deny' }));
    expect(screen.getByRole('dialog', { name: 'Deny claim' })).toBeInTheDocument();
  });

  it('a decided claim card shows the decision instead of buttons', () => {
    mockPhone(true);
    renderClaims();
    fireEvent.click(screen.getByRole('button', { name: /^Denied \d/ }));
    const card = within(screen.getByTestId('claim-card'));
    expect(card.getByTestId('claim-decision')).toHaveTextContent('Reason: Not covered');
    expect(card.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('keeps the table on wider screens', () => {
    mockPhone(false);
    renderClaims();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.queryAllByTestId('claim-card')).toHaveLength(0);
  });
});

describe('Claims search (QA-348)', () => {
  const claim = (id: string, claimType: string) => ({
    id,
    externalRef: `CLM-${id}`,
    patientName: `Member ${id}`,
    planName: 'Plan',
    planTier: null,
    claimType,
    providerName: 'Clinic',
    amountAed: 100,
    status: 'submitted' as const,
    submittedAt: '2026-11-30T07:00:00.000Z',
  });

  it('has a labelled search box that also finds a claim by its type, ignoring extra spaces', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data([]), claims: [claim('LAB', 'lab'), claim('IMG', 'imaging')] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <InsuranceClaims />
      </MemoryRouter>
    );
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search claims' }), { target: { value: '  imaging ' } });
    expect(screen.getByText('CLM-IMG')).toBeInTheDocument();
    expect(screen.queryByText('CLM-LAB')).not.toBeInTheDocument();
  });
});

describe('Members KPI cards are counted from the member list (QA-349)', () => {
  const member = (id: string, isActive: boolean) => ({
    id,
    externalMemberId: `M-${id}`,
    patientName: `Member ${id}`,
    planName: 'Plan',
    utilizationPercent: 10,
    claimCount: 1,
    riskLevel: 'low' as const,
    isActive,
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        // Fixed numbers saved on the payer profile by the setup data.
        profile: { activeMembers: 7843, membersGold: 2847, membersSilver: 3104, membersBasic: 1892 } as InsurancePortalData['profile'],
        members: [member('1', true), member('2', true), member('3', true), member('4', false)],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  const card = (label: string) => (screen.getByText(label).closest('article') as HTMLElement).textContent ?? '';

  it('shows active, inactive and total from the list, not the profile numbers or plan tiers', () => {
    render(
      <MemoryRouter>
        <InsuranceMembers />
      </MemoryRouter>
    );
    expect(card('Active members')).toContain('3');
    expect(card('Inactive members')).toContain('1');
    expect(card('All members')).toContain('4');
    // The page content (the sidebar's member count belongs to the frame pass).
    expect(within(screen.getByRole('main')).queryByText(/7,843|7843|2,847|Gold Tier|Silver Tier|Basic Tier|On CeenAiX platform/)).not.toBeInTheDocument();
  });
});

describe('Members: active / inactive shown (QA-350)', () => {
  const member = (id: string, isActive: boolean) => ({
    id,
    externalMemberId: `M-${id}`,
    patientName: `Member ${id}`,
    planName: 'Plan',
    utilizationPercent: 10,
    claimCount: 1,
    riskLevel: 'low' as const,
    isActive,
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data([]), members: [member('ON', true), member('OFF', false)] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  const renderMembers = () =>
    render(
      <MemoryRouter>
        <InsuranceMembers />
      </MemoryRouter>
    );

  it('opens on active members only', () => {
    renderMembers();
    expect(screen.getByRole('button', { name: /^Active \d/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Member ON')).toBeInTheDocument();
    expect(screen.queryByText('Member OFF')).not.toBeInTheDocument();
  });

  it('the Inactive tab lists inactive members, marked as inactive', () => {
    renderMembers();
    fireEvent.click(screen.getByRole('button', { name: /^Inactive \d/ }));
    expect(screen.queryByText('Member ON')).not.toBeInTheDocument();
    const card = screen.getByText('Member OFF').closest('div.rounded-xl') as HTMLElement;
    expect(within(card).getByTestId('member-active')).toHaveTextContent('Inactive');
  });

  it('"All" shows both, each with its badge', () => {
    renderMembers();
    fireEvent.click(screen.getByRole('button', { name: /^All \d/ }));
    expect(screen.getAllByTestId('member-active').map((badge) => badge.textContent)).toEqual(['Active', 'Inactive']);
  });
});

describe('Members: claim count without "YTD" (QA-351)', () => {
  it('shows "N claims", not "claims YTD"', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        members: [
          { id: '1', externalMemberId: 'M-1', patientName: 'Member 1', planName: 'Plan', utilizationPercent: 10, claimCount: 12, riskLevel: 'low', isActive: true },
          { id: '2', externalMemberId: 'M-2', patientName: 'Member 2', planName: 'Plan', utilizationPercent: 10, claimCount: 1, riskLevel: 'low', isActive: true },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <InsuranceMembers />
      </MemoryRouter>
    );
    expect(screen.getByText('12 claims')).toBeInTheDocument();
    expect(screen.getByText('1 claim')).toBeInTheDocument();
    expect(screen.queryByText(/YTD/)).not.toBeInTheDocument();
  });
});

describe('Members page shows 50 at a time (QA-352)', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({
    id: `m${i}`,
    externalMemberId: `M-${String(i).padStart(3, '0')}`,
    patientName: `Member ${String(i).padStart(3, '0')}`,
    planName: i < 100 ? 'Gold Plan' : 'Basic Plan',
    utilizationPercent: 10,
    claimCount: 1,
    riskLevel: 'low' as const,
    isActive: true,
  }));

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({ data: { ...data([]), members: many }, loading: false, error: null, refetch: vi.fn() });
  });

  const renderMembers = () =>
    render(
      <MemoryRouter>
        <InsuranceMembers />
      </MemoryRouter>
    );
  const shown = () => screen.queryAllByTestId('member-active').length;

  it('draws the first 50 only, and "Show more" adds 50 at a time', () => {
    renderMembers();
    expect(shown()).toBe(50);
    expect(screen.getByText('Showing 50 of 120')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    expect(shown()).toBe(100);
    fireEvent.click(screen.getByRole('button', { name: 'Show more (20 left)' }));
    expect(shown()).toBe(120);
    expect(screen.queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument();
  });

  it('a new search starts again from the first 50', () => {
    renderMembers();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search members' }), { target: { value: 'gold' } });
    expect(shown()).toBe(50);
    expect(screen.getByText('Showing 50 of 100')).toBeInTheDocument();
  });
});

describe('Members search ignores extra spaces (QA-353)', () => {
  const member = (id: string, name: string, plan: string) => ({
    id, externalMemberId: `M-${id}`, patientName: name, planName: plan, utilizationPercent: 10, claimCount: 0, riskLevel: 'low' as const, isActive: true,
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data([]), members: [member('1', 'Sara Ahmed', 'Gold Plan'), member('2', 'Omar Ali', 'Basic Plan')] },
      loading: false, error: null, refetch: vi.fn(),
    });
  });

  it.each(['  sara', 'sara   ahmed ', ' GOLD  plan'])('finds Sara for %j', (query) => {
    render(
      <MemoryRouter>
        <InsuranceMembers />
      </MemoryRouter>
    );
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search members' }), { target: { value: query } });
    expect(screen.getByText('Sara Ahmed')).toBeInTheDocument();
    expect(screen.queryByText('Omar Ali')).not.toBeInTheDocument();
  });
});

describe('A resolved fraud alert is final (QA-354)', () => {
  const rpc = () => vi.mocked(supabase.rpc);
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    rpc().mockReset();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        fraudAlerts: [
          { id: 'F1', externalRef: 'FRD-1', subjectName: 'Demo', subjectType: 'provider', reason: 'r', score: 70, exposureAmountAed: 1, severity: 'high', status: 'open' },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  const renderDashboard = () =>
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );

  it('explains an alert someone else already resolved, when resolving it', async () => {
    rpc().mockResolvedValueOnce({ data: null, error: { message: 'This fraud alert has already been resolved.' } } as never);
    renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('What was found'), { target: { value: 'Checked' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Resolve' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'This fraud alert has already been resolved. Refresh the page to see the latest.',
    );
  });

  it('explains an alert someone else already resolved, when investigating it', async () => {
    rpc().mockResolvedValueOnce({ data: null, error: { message: 'This fraud alert has already been resolved.' } } as never);
    renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: /Investigate/ }));
    expect(
      await screen.findByText('This fraud alert has already been resolved. Refresh the page to see the latest.'),
    ).toBeInTheDocument();
  });

  it('explains a status move the database refuses', async () => {
    rpc().mockResolvedValueOnce({ data: null, error: { message: 'This fraud alert cannot move from investigating to open.' } } as never);
    renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: /Investigate/ }));
    expect(
      await screen.findByText("This fraud alert can't be changed this way. Refresh the page to see the latest."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/cannot move from/)).not.toBeInTheDocument();
  });
});

describe('Fraud alert cards show their real severity (QA-355)', () => {
  const alert = (id: string, severity: 'high' | 'medium' | 'low', score: number) => ({
    id, externalRef: `FRD-${id}`, subjectName: `Subject ${id}`, subjectType: 'provider', reason: 'r', score, exposureAmountAed: 1, severity, status: 'open' as const,
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data([]), fraudAlerts: [alert('H', 'high', 90), alert('M', 'medium', 60), alert('L', 'low', 30)] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  const cardFor = (subject: string) => screen.getByText(subject).closest('div.rounded-xl.border') as HTMLElement;

  it('labels and colours a low alert as low, not medium', () => {
    render(
      <MemoryRouter>
        <InsuranceFraudDetection />
      </MemoryRouter>
    );
    const low = cardFor('Subject L');
    expect(within(low).getByText(/LOW · Risk score 30/)).toBeInTheDocument();
    expect(within(low).queryByText(/MEDIUM/)).not.toBeInTheDocument();
    expect(low.className).toContain('bg-sky-50');
    expect(low.className).not.toContain('amber');
    expect(within(cardFor('Subject M')).getByText(/MEDIUM · Risk score 60/)).toBeInTheDocument();
    expect(cardFor('Subject M').className).toContain('bg-amber-50');
    expect(within(cardFor('Subject H')).getByText(/HIGH · Risk score 90/)).toBeInTheDocument();
    expect(cardFor('Subject H').className).toContain('bg-red-50');
  });
});

describe('Fraud page: status tabs, status badge and resolution (QA-356)', () => {
  const alert = (id: string, status: 'open' | 'investigating' | 'resolved', extra: Record<string, unknown> = {}) => ({
    id, externalRef: `FRD-${id}`, subjectName: `Subject ${id}`, subjectType: 'provider', reason: 'r', score: 70, exposureAmountAed: 1,
    severity: 'high' as const, status, ...extra,
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        fraudAlerts: [
          alert('O', 'open'),
          alert('I', 'investigating', { subjectType: 'member' }),
          // 21:30 UTC on 2 Dec is 3 Dec in Dubai.
          alert('R', 'resolved', { resolvedAt: '2026-12-02T21:30:00.000Z', resolutionNote: 'Duplicate submission, provider told' }),
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  const renderPage = () =>
    render(
      <MemoryRouter>
        <InsuranceFraudDetection />
      </MemoryRouter>
    );
  const tab = (name: RegExp) => within(screen.getByRole('group', { name: 'Alert status' })).getByRole('button', { name });
  const cardFor = (subject: string) => screen.getByText(subject).closest('div.rounded-xl.border') as HTMLElement;

  it('opens on the alerts to act on, without resolved ones', () => {
    renderPage();
    expect(tab(/^To act on 2$/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Subject O')).toBeInTheDocument();
    expect(screen.getByText('Subject I')).toBeInTheDocument();
    expect(screen.queryByText('Subject R')).not.toBeInTheDocument();
  });

  it('shows the status, the reference and the subject type on each card', () => {
    renderPage();
    expect(within(cardFor('Subject O')).getByTestId('fraud-status')).toHaveTextContent('Open');
    expect(within(cardFor('Subject I')).getByTestId('fraud-status')).toHaveTextContent('Investigating');
    expect(within(cardFor('Subject O')).getByText('FRD-O')).toBeInTheDocument();
    expect(within(cardFor('Subject O')).getByText(/Provider/)).toBeInTheDocument();
    expect(within(cardFor('Subject I')).getByText(/Member/)).toBeInTheDocument();
  });

  it('shows when and why a resolved alert was resolved, with no action buttons', () => {
    renderPage();
    fireEvent.click(tab(/^Resolved 1$/));
    const card = within(cardFor('Subject R'));
    expect(screen.queryByText('Subject O')).not.toBeInTheDocument();
    expect(card.getByTestId('fraud-status')).toHaveTextContent('Resolved');
    expect(card.getByText(/^Resolved Dec 3, 2026, /)).toBeInTheDocument();
    expect(card.getByText('Note: Duplicate submission, provider told')).toBeInTheDocument();
    expect(card.queryByRole('button')).not.toBeInTheDocument();
  });

  it('"All" lists every alert', () => {
    renderPage();
    fireEvent.click(tab(/^All 3$/));
    for (const subject of ['Subject O', 'Subject I', 'Subject R']) expect(screen.getByText(subject)).toBeInTheDocument();
  });
});

describe('Fraud page header and counts (QA-357)', () => {
  const alert = (id: string, severity: 'high' | 'medium' | 'low', status: 'open' | 'investigating' | 'resolved') => ({
    id, externalRef: `FRD-${id}`, subjectName: `Subject ${id}`, subjectType: 'provider', reason: 'r', score: 70, exposureAmountAed: 1, severity, status,
  });

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        fraudAlerts: [alert('1', 'high', 'open'), alert('2', 'medium', 'investigating'), alert('3', 'high', 'resolved'), alert('4', 'low', 'resolved')],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  const renderPage = () =>
    render(
      <MemoryRouter>
        <InsuranceFraudDetection />
      </MemoryRouter>
    );
  const page = () => within(screen.getByRole('heading', { name: 'Fraud Detection' }).closest('article') as HTMLElement);

  it('counts only the alerts to act on, with no made-up AI wording', () => {
    renderPage();
    expect(page().getByText('2 alerts to act on')).toBeInTheDocument();
    expect(page().queryByText(/AI flagged|total alerts/)).not.toBeInTheDocument();
  });

  it('severity filters show counts that follow the status tab', () => {
    renderPage();
    expect(page().getByRole('button', { name: /^high 1$/i })).toBeInTheDocument();
    expect(page().getByRole('button', { name: /^low 0$/i })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: 'Alert status' })).getByRole('button', { name: /^Resolved 2$/ }));
    expect(page().getByRole('button', { name: /^high 1$/i })).toBeInTheDocument();
    expect(page().getByRole('button', { name: /^medium 0$/i })).toBeInTheDocument();
    expect(page().getByRole('button', { name: /^low 1$/i })).toBeInTheDocument();
  });
});

describe('Fraud page: search and 50 at a time (QA-358)', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({
    id: `F${i}`,
    externalRef: `FRD-${String(i).padStart(3, '0')}`,
    subjectName: i === 7 ? 'Marina Family Clinic' : `Clinic ${String(i).padStart(3, '0')}`,
    subjectType: 'provider',
    reason: i === 9 ? 'Duplicate billing on the same day' : 'Unusual volume',
    score: 70,
    exposureAmountAed: 1,
    severity: (i < 100 ? 'high' : 'low') as 'high' | 'low',
    status: 'open' as const,
  }));

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({ data: { ...data([]), fraudAlerts: many }, loading: false, error: null, refetch: vi.fn() });
  });

  const renderPage = () =>
    render(
      <MemoryRouter>
        <InsuranceFraudDetection />
      </MemoryRouter>
    );
  const shown = () => screen.queryAllByTestId('fraud-status').length;
  const searchBox = () => screen.getByRole('searchbox', { name: 'Search fraud alerts' });

  it('draws the first 50 only, and "Show more" adds 50 at a time', () => {
    renderPage();
    expect(shown()).toBe(50);
    expect(screen.getByText('Showing 50 of 120')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    expect(shown()).toBe(100);
    fireEvent.click(screen.getByRole('button', { name: 'Show more (20 left)' }));
    expect(shown()).toBe(120);
    expect(screen.queryByRole('button', { name: /Show more/ })).not.toBeInTheDocument();
  });

  it('a new severity filter starts again from the first 50', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    fireEvent.click(screen.getByRole('button', { name: /^high 100$/i }));
    expect(shown()).toBe(50);
    expect(screen.getByText('Showing 50 of 100')).toBeInTheDocument();
  });

  it.each([
    ['  frd-007 ', 'Marina Family Clinic'],
    ['marina   family', 'Marina Family Clinic'],
    ['duplicate billing', 'Clinic 009'],
  ])('search %j finds %s only', (query, subject) => {
    renderPage();
    fireEvent.change(searchBox(), { target: { value: query } });
    expect(shown()).toBe(1);
    expect(screen.getByText(subject)).toBeInTheDocument();
  });
});

describe('Fraud page in English (QA-359)', () => {
  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        fraudAlerts: [
          { id: 'F1', externalRef: 'FRD-1', subjectName: 'Demo', subjectType: 'provider', reason: 'r', score: 70, exposureAmountAed: 1, severity: 'high', status: 'investigating' },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('names the severity filters and marks the selected one', () => {
    render(
      <MemoryRouter>
        <InsuranceFraudDetection />
      </MemoryRouter>
    );
    const group = within(screen.getByRole('group', { name: 'Severity' }));
    expect(group.getByRole('button', { name: 'Any severity 1' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(group.getByRole('button', { name: 'High 1' }));
    expect(group.getByRole('button', { name: 'High 1' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Investigating' })).toHaveClass('disabled:opacity-60');
  });
});

describe('Risk Analytics shows no made-up savings (QA-360, QA-604)', () => {
  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        fraudAlerts: [
          { id: 'F1', externalRef: 'FRD-1', subjectName: 'A', subjectType: 'provider', reason: 'r', score: 70, exposureAmountAed: 6400, severity: 'high', status: 'resolved' },
          { id: 'F2', externalRef: 'FRD-2', subjectName: 'B', subjectType: 'provider', reason: 'r', score: 70, exposureAmountAed: 1000, severity: 'high', status: 'open' },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('never builds "Savings found" from fraud alert amounts at risk', () => {
    // QA-604: the card is back, but only adds amounts recorded when resolving (none here).
    render(
      <MemoryRouter>
        <InsuranceRiskAnalytics />
      </MemoryRouter>
    );
    const main = within(screen.getByRole('main'));
    expect(main.queryByText(/7,400|6,400/)).not.toBeInTheDocument();
    expect(screen.getByTestId('risk-savings')).toHaveTextContent('No amounts recorded yet.');
  });
});

describe('Risk Analytics bars show what they say (QA-361)', () => {
  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        riskSegments: [
          { id: 's1', segmentName: 'Cardiology', utilizationPercent: 82, lossRatioPercent: 78, forecastNote: 'n' },
          { id: 's2', segmentName: 'Orthopedics', utilizationPercent: 76, lossRatioPercent: 112, forecastNote: 'n' },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('labels both figures and draws each on a real 0–100% scale', () => {
    render(
      <MemoryRouter>
        <InsuranceRiskAnalytics />
      </MemoryRouter>
    );
    const cardiology = within(screen.getByText('Cardiology').closest('[data-testid="risk-segment"]') as HTMLElement);
    expect(cardiology.getByText('Utilization 82%')).toBeInTheDocument();
    expect(cardiology.getByText('Loss ratio 78%')).toBeInTheDocument();
    expect(cardiology.getByTestId('risk-bar-utilization')).toHaveStyle({ width: '82%' });
    expect(cardiology.getByTestId('risk-bar-lossRatio')).toHaveStyle({ width: '78%' });
    const ortho = within(screen.getByText('Orthopedics').closest('[data-testid="risk-segment"]') as HTMLElement);
    expect(ortho.getByText('Loss ratio 112%')).toBeInTheDocument();
    expect(ortho.getByTestId('risk-bar-lossRatio')).toHaveStyle({ width: '100%' });
    expect(screen.queryByText(/% utilization$/)).not.toBeInTheDocument();
  });
});

describe('Risk Analytics says what its figures are (QA-362)', () => {
  const mockSegments = (riskSegments: unknown[]) =>
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data([]), riskSegments } as never,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  const renderPage = () =>
    render(
      <MemoryRouter>
        <InsuranceRiskAnalytics />
      </MemoryRouter>
    );

  it('shows a plain average, when the figures were updated and the note as a note, with no forecast wording', () => {
    mockSegments([
      // 21:30 UTC on 30 Nov is 1 Dec in Dubai.
      { id: 's1', segmentName: 'Cardiology', utilizationPercent: 82, lossRatioPercent: 78, forecastNote: 'PCI demand above plan', updatedAt: '2026-11-30T21:30:00.000Z' },
      { id: 's2', segmentName: 'Orthopedics', utilizationPercent: 76, lossRatioPercent: 81, forecastNote: '', updatedAt: '2026-11-20T08:00:00.000Z' },
    ]);
    renderPage();
    const main = within(screen.getByRole('main'));
    expect(main.getByRole('heading', { name: 'Loss ratio' })).toBeInTheDocument();
    expect(main.getByText('Average across 2 segments')).toBeInTheDocument();
    expect(main.getByText('Average loss ratio')).toBeInTheDocument();
    expect(main.getByText('80%')).toBeInTheDocument();
    expect(main.getByText('Figures updated Dec 1, 2026')).toBeInTheDocument();
    expect(main.getByText('Note: PCI demand above plan')).toBeInTheDocument();
    expect(main.queryByText(/Forecast|Reporting window|live workspace|Medical loss|cost trend signals/i)).not.toBeInTheDocument();
  });

  it('says when no segments are set up, and shows no 0% average', () => {
    mockSegments([]);
    renderPage();
    const main = within(screen.getByRole('main'));
    expect(main.getByText('No risk segments have been set up yet.')).toBeInTheDocument();
    expect(main.queryByText('0%')).not.toBeInTheDocument();
    // QA-604: "Savings found" also shows "—" with nothing recorded, so look in the average card.
    expect(within(main.getByText('Average loss ratio').closest('article') as HTMLElement).getByText('—')).toBeInTheDocument();
  });
});

describe('Network Providers KPIs say what the data holds (QA-364)', () => {
  const provider = (id: string, claimsCount: number, approvalRatePercent: number, fraudScore: 'low' | 'medium' | 'high', updatedAt: string) => ({
    id, providerName: `Provider ${id}`, specialty: 'General', claimsCount, approvalRatePercent, averageCostAed: 500, performanceFlag: 'Standard',
    denialRatePercent: 5, fraudScore, networkNote: null, updatedAt,
  });
  const renderPage = () =>
    render(
      <MemoryRouter>
        <InsuranceNetworkProviders />
      </MemoryRouter>
    );
  const kpi = (label: string) => screen.getByText(label).closest('article') as HTMLElement;

  it('weights the approval rate by claims and uses true captions', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        networkProviders: [
          // 21:30 UTC on 30 Nov is 1 Dec in Dubai.
          provider('A', 3, 10, 'high', '2026-11-30T21:30:00.000Z'),
          provider('B', 3000, 90, 'low', '2026-11-10T08:00:00.000Z'),
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(within(kpi('Average approval rate')).getByText('90%')).toBeInTheDocument();
    expect(within(kpi('Average approval rate')).getByText('Weighted by claims')).toBeInTheDocument();
    expect(within(kpi('Total claims')).getByText('Recorded for these providers')).toBeInTheDocument();
    expect(within(kpi('In-network providers')).getByText('In your provider list')).toBeInTheDocument();
    expect(within(kpi('Flagged for review')).getByText('Medium or high fraud score')).toBeInTheDocument();
    expect(screen.getByText('Figures updated Dec 1, 2026')).toBeInTheDocument();
    expect(screen.queryByText(/This month|Contracted facilities|Fraud \/ denial outliers|Across network/)).not.toBeInTheDocument();
  });

  it('shows "—" for the approval rate when there are no claims', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data([]), networkProviders: [provider('A', 0, 80, 'low', '2026-11-30T08:00:00.000Z')] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(within(kpi('Average approval rate')).getByText('—')).toBeInTheDocument();
  });
});

describe('Network Providers table shows what search uses (QA-365)', () => {
  const provider = (id: string, extra: Record<string, unknown> = {}) => ({
    id, providerName: `Provider ${id}`, specialty: 'Cardiology', claimsCount: 100, approvalRatePercent: 87, averageCostAed: 500,
    performanceFlag: 'Standard', denialRatePercent: 9, fraudScore: 'low' as const, networkNote: null, ...extra,
  });
  const mockProviders = (networkProviders: unknown[]) =>
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data([]), networkProviders } as never,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  const renderPage = () =>
    render(
      <MemoryRouter>
        <InsuranceNetworkProviders />
      </MemoryRouter>
    );

  it('shows the specialty, the approval rate and the note', () => {
    mockProviders([provider('A', { networkNote: 'Contract renewal due in January' })]);
    renderPage();
    const row = within(screen.getByText('Provider A').closest('tr') as HTMLElement);
    expect(screen.getByRole('columnheader', { name: 'Approval %' })).toBeInTheDocument();
    expect(row.getByText('Cardiology · Standard')).toBeInTheDocument();
    expect(row.getByText('87%')).toBeInTheDocument();
    expect(row.getByText('9%')).toBeInTheDocument();
    expect(row.getByText('Note: Contract renewal due in January')).toBeInTheDocument();
  });

  it('says so when no provider matches the search', () => {
    mockProviders([provider('A')]);
    renderPage();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search providers' }), { target: { value: 'zzz' } });
    expect(screen.getByText('No providers match your search.')).toBeInTheDocument();
  });

  it('says so when there are no providers yet', () => {
    mockProviders([]);
    renderPage();
    expect(screen.getByText('No network providers yet.')).toBeInTheDocument();
  });
});

describe('Network Providers: search and 50 at a time (QA-366)', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({
    id: `P${i}`,
    providerName: i === 7 ? 'Marina Family Clinic' : `Provider ${String(i).padStart(3, '0')}`,
    specialty: i === 9 ? 'Sports Medicine' : 'General',
    claimsCount: 1000 - i,
    approvalRatePercent: 90,
    averageCostAed: 500,
    performanceFlag: 'Standard',
    denialRatePercent: 5,
    fraudScore: 'low' as const,
    networkNote: null,
  }));

  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({ data: { ...data([]), networkProviders: many }, loading: false, error: null, refetch: vi.fn() });
  });

  const renderPage = () =>
    render(
      <MemoryRouter>
        <InsuranceNetworkProviders />
      </MemoryRouter>
    );
  const shown = () => within(screen.getByRole('main')).getAllByRole('row').length - 1;
  const searchBox = () => screen.getByRole('searchbox', { name: 'Search providers' });

  it('draws the first 50 only, and "Show more" adds 50 at a time', () => {
    renderPage();
    expect(shown()).toBe(50);
    expect(screen.getByText('Showing 50 of 120')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    expect(shown()).toBe(100);
    fireEvent.click(screen.getByRole('button', { name: 'Show more (20 left)' }));
    expect(shown()).toBe(120);
  });

  it('a new search starts again from the first 50', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    fireEvent.change(searchBox(), { target: { value: 'provider' } });
    expect(shown()).toBe(50);
    expect(screen.getByText('Showing 50 of 119')).toBeInTheDocument();
  });

  it.each([
    ['  marina   family ', 'Marina Family Clinic'],
    [' SPORTS  medicine', 'Provider 009'],
  ])('search %j finds %s only', (query, name) => {
    renderPage();
    fireEvent.change(searchBox(), { target: { value: query } });
    expect(shown()).toBe(1);
    expect(screen.getByText(name)).toBeInTheDocument();
  });
});

describe('Reports page makes no fake report file (QA-368)', () => {
  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        reportRuns: [{ id: 'r1', reportName: 'DHA monthly claims ledger', periodLabel: 'April 2026', status: 'ready', storageUrl: null }],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('offers no download that builds a file in the browser', () => {
    const createObjectURL = vi.fn(() => 'blob:fake');
    const original = URL.createObjectURL;
    URL.createObjectURL = createObjectURL as never;
    try {
      render(
        <MemoryRouter>
          <InsuranceReports />
        </MemoryRouter>
      );
      const row = within(screen.getByText('DHA monthly claims ledger').closest('div.flex.items-center') as HTMLElement);
      expect(row.queryByRole('button', { name: /^Download$/ })).not.toBeInTheDocument();
      const button = row.getByRole('button', { name: 'File not available yet' });
      expect(button).toBeDisabled();
      fireEvent.click(button);
      expect(createObjectURL).not.toHaveBeenCalled();
    } finally {
      URL.createObjectURL = original;
    }
  });
});

describe('Reports KPI captions say what the figures cover (QA-369)', () => {
  it('says the claims value covers all claims and the exposure covers open and investigating alerts', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        claims: [
          { id: 'c1', externalRef: 'CLM-1', patientName: 'P', planName: 'Plan', planTier: null, claimType: null, providerName: 'Clinic', amountAed: 1000, status: 'approved', submittedAt: '2025-01-15T07:00:00.000Z' },
          { id: 'c2', externalRef: 'CLM-2', patientName: 'P', planName: 'Plan', planTier: null, claimType: null, providerName: 'Clinic', amountAed: 500, status: 'submitted', submittedAt: '2026-12-01T07:00:00.000Z' },
        ],
        fraudAlerts: [
          { id: 'F1', externalRef: 'FRD-1', subjectName: 'A', subjectType: 'provider', reason: 'r', score: 70, exposureAmountAed: 300, severity: 'high', status: 'open' },
          { id: 'F2', externalRef: 'FRD-2', subjectName: 'B', subjectType: 'provider', reason: 'r', score: 70, exposureAmountAed: 200, severity: 'high', status: 'investigating' },
          { id: 'F3', externalRef: 'FRD-3', subjectName: 'C', subjectType: 'provider', reason: 'r', score: 70, exposureAmountAed: 9000, severity: 'high', status: 'resolved' },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <InsuranceReports />
      </MemoryRouter>
    );
    const kpi = (label: string) => within(screen.getByText(label).closest('article') as HTMLElement);
    expect(kpi('Claims value').getByText(/1,500/)).toBeInTheDocument();
    expect(kpi('Claims value').getByText('All claims, any date')).toBeInTheDocument();
    expect(kpi('Fraud exposure').getByText(/500/)).toBeInTheDocument();
    expect(kpi('Fraud exposure').getByText('Open and investigating alerts')).toBeInTheDocument();
    expect(screen.queryByText(/Current period|Open investigations/)).not.toBeInTheDocument();
  });
});

describe('Report rows say when they were updated (QA-370)', () => {
  it('shows the update date (Dubai) next to the status and period', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        reportRuns: [
          // 21:30 UTC on 30 Nov is 1 Dec in Dubai.
          { id: 'r1', reportName: 'Pre-authorization SLA report', periodLabel: 'November 2026', status: 'running', storageUrl: null, updatedAt: '2026-11-30T21:30:00.000Z' },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <InsuranceReports />
      </MemoryRouter>
    );
    const row = within(screen.getByText('Pre-authorization SLA report').parentElement as HTMLElement);
    expect(row.getByText('Running')).toBeInTheDocument();
    expect(row.getByText('November 2026')).toBeInTheDocument();
    expect(row.getByText('Updated Dec 1, 2026')).toBeInTheDocument();
  });
});

describe('Settings that do nothing are shown read-only (QA-372)', () => {
  beforeEach(() => {
    vi.mocked(supabase.rpc).mockReset();
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        settings: [
          { id: 's1', settingKey: 'auto_export_dha_ledger', title: 'Auto-export DHA ledger', description: 'Prepare monthly regulatory exports automatically', enabled: true },
          { id: 's2', settingKey: 'provider_cost_outlier_alerts', title: 'Provider cost outlier alerts', description: 'Flag providers', enabled: false },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('has no switch, shows On / Off and says the option is not active yet', () => {
    render(
      <MemoryRouter>
        <InsuranceSettings />
      </MemoryRouter>
    );
    const main = within(screen.getByRole('main'));
    expect(main.queryByRole('button', { name: /preference/i })).not.toBeInTheDocument();
    expect(main.queryAllByRole('button', { pressed: true })).toHaveLength(0);
    expect(main.getAllByTestId('setting-state').map((el) => el.textContent)).toEqual(['On', 'Off']);
    expect(main.getAllByText("Not active yet — this option doesn't change anything in the app yet.")).toHaveLength(2);
    // QA-640: the page also reads the insurer's contact details; it saves nothing by itself.
    expect(vi.mocked(supabase.rpc).mock.calls.map(([name]) => name)).toEqual(['insurance_contact_details']);
  });
});

describe('The frame has no one-click patient data export (QA-374)', () => {
  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([{ ...preAuth('A', 'review'), patientName: '=HYPERLINK("http://x")' }]),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('offers no Export button that builds a CSV of pre-auths in the browser', () => {
    const createObjectURL = vi.fn(() => 'blob:fake');
    const original = URL.createObjectURL;
    URL.createObjectURL = createObjectURL as never;
    try {
      render(
        <MemoryRouter>
          <InsurancePortal />
        </MemoryRouter>
      );
      expect(screen.queryByRole('button', { name: /Export/i })).not.toBeInTheDocument();
      expect(createObjectURL).not.toHaveBeenCalled();
    } finally {
      URL.createObjectURL = original;
    }
  });
});

describe('The frame shows the person signed in (QA-375)', () => {
  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        profile: { ...(data([]).profile ?? {}), officerName: 'Fixed Profile Officer', officerTitle: 'Head of claims' } as never,
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    authState.value = {};
  });

  const renderDashboard = () =>
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );

  it('names the signed-in user, not the officer saved on the payer profile', () => {
    authState.value = { profile: { full_name: 'Mariam Al Hashimi' }, user: { email: 'mariam@insurer.test' } };
    renderDashboard();
    expect(screen.getByTestId('insurance-signed-in-user')).toHaveTextContent('Mariam Al Hashimi');
    expect(screen.getByTitle('Mariam Al Hashimi')).toHaveTextContent('MA');
    expect(screen.queryByText(/Fixed Profile Officer/)).not.toBeInTheDocument();
  });

  it('uses the email name, and one-word Arabic names give two letters', () => {
    authState.value = { profile: { full_name: '' }, user: { email: 'omar.k@insurer.test' } };
    const { unmount } = renderDashboard();
    expect(screen.getByTestId('insurance-signed-in-user')).toHaveTextContent('omar.k');
    unmount();
    authState.value = { profile: { full_name: 'مريم' }, user: null };
    renderDashboard();
    expect(screen.getByTitle('مريم')).toHaveTextContent('مر');
  });
});

describe('Sign out on every screen size, with a confirmation (QA-376)', () => {
  const signOut = vi.fn();

  beforeEach(() => {
    signOut.mockReset();
    signOut.mockResolvedValue({ error: null });
    authState.value = { signOut, profile: { full_name: 'Mariam Al Hashimi' } };
    vi.mocked(useInsurancePortal).mockReturnValue({ data: data([]), loading: false, error: null, refetch: vi.fn() });
  });

  afterEach(() => {
    authState.value = {};
  });

  const renderDashboard = () =>
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );

  it('has a top-bar Sign out for phones and tablets (the sidebar is desktop only)', () => {
    renderDashboard();
    const topBar = screen.getByTestId('insurance-topbar-signout');
    expect(topBar).toHaveAccessibleName('Sign out');
    expect(topBar).toHaveClass('lg:hidden');
  });

  it('asks first, and Cancel keeps the user signed in', () => {
    renderDashboard();
    fireEvent.click(screen.getByTestId('insurance-topbar-signout'));
    const dialog = within(screen.getByRole('alertdialog', { name: 'Sign out' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('the sidebar button asks too, and "Yes, sign out" signs out', async () => {
    renderDashboard();
    const sidebarButton = screen.getAllByRole('button', { name: 'Sign out' }).find((el) => el !== screen.getByTestId('insurance-topbar-signout'));
    fireEvent.click(sidebarButton as HTMLElement);
    expect(signOut).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Yes, sign out' }));
    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
  });
});

describe('The frame has a language switch (QA-377)', () => {
  beforeEach(() => {
    vi.mocked(useInsurancePortal).mockReturnValue({ data: data([]), loading: false, error: null, refetch: vi.fn() });
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('switches the insurance pages to Arabic from the top bar', async () => {
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    const header = within(screen.getByRole('banner'));
    const switcher = within(header.getByRole('group', { name: 'Language' }));
    expect(switcher.getByRole('button', { name: 'EN' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(switcher.getByRole('button', { name: 'عربي' }));
    await waitFor(() => expect(i18n.language).toBe('ar'));
    const arabicSwitcher = within(within(screen.getByRole('banner')).getByRole('group', { name: 'اللغة' }));
    expect(arabicSwitcher.getByRole('button', { name: 'عربي' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('The sidebar shows real figures, no filler (QA-378)', () => {
  const member = (id: string, isActive: boolean) => ({
    id, externalMemberId: `M-${id}`, patientName: `Member ${id}`, planName: 'Plan', utilizationPercent: 10, claimCount: 0, riskLevel: 'low' as const, isActive,
  });
  const renderDashboard = () =>
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );

  it('counts active members from the member list, not the fixed profile number', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: {
        ...data([]),
        profile: { ...(data([]).profile ?? {}), activeMembers: 7843, regulatorName: 'DHA' } as never,
        members: [member('1', true), member('2', true), member('3', false)],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderDashboard();
    expect(screen.getByTestId('insurance-sidebar-members')).toHaveTextContent(/^2 active members$/);
    expect(screen.queryByText(/7,843|· CeenAiX|live workspace/)).not.toBeInTheDocument();
  });

  it('shows no "Regulator pending" or "UAE" filler when the data is missing', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: { ...data([]), organization: { ...data([]).organization, city: null } as never, profile: null },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderDashboard();
    expect(screen.queryByText('Regulator pending')).not.toBeInTheDocument();
    expect(screen.queryByText('UAE')).not.toBeInTheDocument();
  });
});

describe('Frame counts use the right plural (QA-379)', () => {
  it('says "2 pre-auths overdue" in the sidebar (it said "2 pre-auth overdue")', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({
      data: data([preAuth('A', 'overdue'), preAuth('B', 'overdue')]),
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );
    expect(screen.getAllByText('2 pre-auths overdue')).toHaveLength(2);
    expect(screen.queryByText('2 pre-auth overdue')).not.toBeInTheDocument();
    expect(screen.getByText('2 pre-auths pending review')).toBeInTheDocument();
  });
});

describe('The bell opens Notifications with the unread count (QA-382)', () => {
  const countBuilder = (count: number) => {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq']) builder[method] = vi.fn(() => builder);
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null, count }).then(resolve);
    return builder;
  };

  beforeEach(() => {
    authState.value = { user: { id: 'officer-1' }, profile: { full_name: 'Mariam Al Hashimi' } };
    vi.mocked(useInsurancePortal).mockReturnValue({ data: data([preAuth('A', 'overdue')]), loading: false, error: null, refetch: vi.fn() });
  });

  afterEach(async () => {
    authState.value = {};
    vi.mocked(supabase.from).mockReset();
    await i18n.changeLanguage('en');
  });

  const renderDashboard = () =>
    render(
      <MemoryRouter>
        <InsurancePortal />
      </MemoryRouter>
    );

  it('links to Notifications and shows the unread count on the bell and the menu', async () => {
    vi.mocked(supabase.from).mockImplementation((() => countBuilder(3)) as never);
    renderDashboard();
    const bell = await screen.findByRole('link', { name: 'Notifications, 3 unread' });
    expect(bell).toHaveAttribute('href', '/insurance/notifications');
    expect(bell).toHaveTextContent('3');
    expect(screen.getAllByRole('button', { name: /^Notifications 3$/ }).length).toBeGreaterThan(0);
    expect(supabase.from).toHaveBeenCalledWith('notifications');
  });

  it('shows no count and no red dot when nothing is unread, even with an open pre-auth', async () => {
    vi.mocked(supabase.from).mockImplementation((() => countBuilder(0)) as never);
    renderDashboard();
    const bell = await screen.findByRole('link', { name: 'Notifications' });
    await waitFor(() => expect(supabase.from).toHaveBeenCalledWith('notifications'));
    expect(bell.querySelector('span')).toBeNull();
  });

  it('words the bell in Arabic with Arabic digits', async () => {
    vi.mocked(supabase.from).mockImplementation((() => countBuilder(2)) as never);
    await i18n.changeLanguage('ar');
    renderDashboard();
    const bell = await screen.findByRole('link', { name: 'الإشعارات، إشعاران غير مقروءين' });
    expect(bell).toHaveTextContent('٢');
  });
});
