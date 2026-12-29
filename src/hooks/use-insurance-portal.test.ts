import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../lib/supabase';
import {
  INSURANCE_PORTAL_DECISION_RPC_NAMES,
  adjudicateInsuranceClaim,
  approvePreAuthorization,
  decidePreAuthorization,
  denyPreAuthorization,
  markPreAuthorizationForReview,
  activeInsuranceMemberships,
  pickMemberInsurer,
  useInsurancePortal,
  setInsuranceSettingEnabled,
  updateInsuranceFraudAlertStatus,
} from './use-insurance-portal';

vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
    auth: { getUser: vi.fn() },
  },
}));

const rpcMock = vi.mocked(supabase.rpc);

const rpcOk = (data: unknown) => ({ data, error: null, count: null, status: 200, statusText: 'OK' });

beforeEach(() => {
  rpcMock.mockReset();
  // The decision functions return the updated row; echo the id like the database does.
  rpcMock.mockImplementation(((_name: string, args?: Record<string, unknown>) =>
    Promise.resolve(
      rpcOk(
        args?.p_pre_authorization_id
          ? { id: args.p_pre_authorization_id }
          : args?.p_alert_id
            ? { id: args.p_alert_id }
            : args?.p_claim_id
              ? { id: args.p_claim_id }
              : null
      )
    )) as never);
});

describe('insurance portal mutation surface', () => {
  it('has no bulk approval (QA-319: it approved on AI scores nothing calculates)', async () => {
    const hooks = await import('./use-insurance-portal');
    expect('bulkApprovePreAuthorizations' in hooks).toBe(false);
  });

  it('uses hardened decision RPCs for insurance writes', () => {
    expect(INSURANCE_PORTAL_DECISION_RPC_NAMES).toEqual([
      'insurance_decide_pre_authorization',
      'insurance_adjudicate_claim',
      'insurance_update_fraud_alert_status',
      'insurance_set_setting_enabled',
    ]);
  });

  it('approves pre-authorizations through the decision RPC', async () => {
    await approvePreAuthorization('00000000-0000-0000-0000-000000000001', 1000);

    expect(rpcMock).toHaveBeenCalledWith('insurance_decide_pre_authorization', {
      p_pre_authorization_id: '00000000-0000-0000-0000-000000000001',
      p_decision: 'approve',
      p_approved_amount_aed: 1000,
      p_decision_note: null,
    });
  });

  it('supports deny, claim, fraud, and settings RPC actions', async () => {
    await denyPreAuthorization('00000000-0000-0000-0000-000000000001', 'Not covered by the plan');
    await adjudicateInsuranceClaim('00000000-0000-0000-0000-000000000003', 'review');
    await updateInsuranceFraudAlertStatus('00000000-0000-0000-0000-000000000004', 'resolved', 'Duplicate submission, provider told');
    await setInsuranceSettingEnabled('00000000-0000-0000-0000-000000000005', true);

    expect(rpcMock).toHaveBeenCalledWith('insurance_decide_pre_authorization', {
      p_pre_authorization_id: '00000000-0000-0000-0000-000000000001',
      p_decision: 'deny',
      p_approved_amount_aed: 0,
      p_decision_note: 'Not covered by the plan',
    });
    expect(rpcMock).toHaveBeenCalledWith('insurance_adjudicate_claim', {
      p_claim_id: '00000000-0000-0000-0000-000000000003',
      p_decision: 'review',
      p_adjudication_note: null,
    });
    expect(rpcMock).toHaveBeenCalledWith('insurance_update_fraud_alert_status', {
      p_alert_id: '00000000-0000-0000-0000-000000000004',
      p_status: 'resolved',
      p_resolution_note: 'Duplicate submission, provider told',
    });
    expect(rpcMock).toHaveBeenCalledWith('insurance_set_setting_enabled', {
      p_setting_id: '00000000-0000-0000-0000-000000000005',
      p_enabled: true,
    });
  });
});

describe('pre-authorization decisions are checked (QA-318)', () => {
  const id = '00000000-0000-0000-0000-000000000001';

  it('refuses a denial without a reason before calling the database', async () => {
    await expect(decidePreAuthorization(id, 'deny', 0, '   ')).rejects.toThrow('A reason is required');
    await expect(denyPreAuthorization(id, '')).rejects.toThrow('A reason is required');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('refuses an approved amount of 0 or below', async () => {
    await expect(decidePreAuthorization(id, 'approve', -50, null)).rejects.toThrow('above 0');
    await expect(approvePreAuthorization(id, 0)).rejects.toThrow('above 0');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('refuses a note longer than 1,000 characters', async () => {
    await expect(markPreAuthorizationForReview(id, 'x'.repeat(1001))).rejects.toThrow('too long');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('reports "not saved" when the database returns no row', async () => {
    rpcMock.mockResolvedValueOnce(rpcOk(null) as never);
    await expect(approvePreAuthorization(id, 1000)).rejects.toThrow('Insurance decision update failed');
  });

  it('reports the database refusal (for example an already decided pre-auth)', async () => {
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'This pre-authorization has already been decided.' },
      count: null,
      status: 400,
      statusText: 'Bad Request',
    } as never);
    await expect(approvePreAuthorization(id, 1000)).rejects.toThrow('already been decided');
  });

  it('sends a trimmed note and resolves when the row comes back', async () => {
    await expect(denyPreAuthorization(id, '  Not medically necessary  ')).resolves.toBeUndefined();
    expect(rpcMock).toHaveBeenCalledWith('insurance_decide_pre_authorization', {
      p_pre_authorization_id: id,
      p_decision: 'deny',
      p_approved_amount_aed: 0,
      p_decision_note: 'Not medically necessary',
    });
  });
});

describe('no fixed decision notes (QA-326)', () => {
  const id = '00000000-0000-0000-0000-000000000009';

  it('approves the amount the officer chose, with their note or none', async () => {
    await approvePreAuthorization(id, 600, 'Partial: 6 of 10 sessions');
    expect(rpcMock).toHaveBeenLastCalledWith('insurance_decide_pre_authorization', {
      p_pre_authorization_id: id,
      p_decision: 'approve',
      p_approved_amount_aed: 600,
      p_decision_note: 'Partial: 6 of 10 sessions',
    });
    await approvePreAuthorization(id, 1000);
    expect(rpcMock).toHaveBeenLastCalledWith('insurance_decide_pre_authorization', expect.objectContaining({ p_decision_note: null }));
  });

  it('needs a note to mark for review', async () => {
    await expect(markPreAuthorizationForReview(id, '  ')).rejects.toThrow('Say what needs reviewing.');
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe('fraud alert status changes (QA-328)', () => {
  const id = '00000000-0000-0000-0000-000000000044';

  it('refuses to resolve without a note, before calling the database', async () => {
    await expect(updateInsuranceFraudAlertStatus(id, 'resolved')).rejects.toThrow('A note is required');
    await expect(updateInsuranceFraudAlertStatus(id, 'resolved', '   ')).rejects.toThrow('A note is required');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('refuses a note longer than 1,000 characters', async () => {
    await expect(updateInsuranceFraudAlertStatus(id, 'resolved', 'x'.repeat(1001))).rejects.toThrow('too long');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('investigating sends no fixed note', async () => {
    await updateInsuranceFraudAlertStatus(id, 'investigating');
    expect(rpcMock).toHaveBeenCalledWith('insurance_update_fraud_alert_status', {
      p_alert_id: id,
      p_status: 'investigating',
      p_resolution_note: null,
    });
  });

  it('reports "not saved" when the database returns no row', async () => {
    rpcMock.mockResolvedValueOnce(rpcOk(null) as never);
    await expect(updateInsuranceFraudAlertStatus(id, 'investigating')).rejects.toThrow('Insurance decision update failed');
  });
});

describe('which insurer opens (QA-329)', () => {
  const now = new Date('2026-11-30T10:00:00.000Z');
  const m = (organization_id: string, extra: Partial<{ is_primary: boolean; starts_at: string | null; ends_at: string | null }> = {}) => ({
    organization_id,
    is_primary: extra.is_primary ?? false,
    starts_at: extra.starts_at ?? null,
    ends_at: extra.ends_at ?? null,
  });

  it('keeps memberships that have started and not ended', () => {
    const rows = [
      m('running'),
      m('ends-later', { ends_at: '2026-12-01T00:00:00.000Z' }),
      m('ended', { ends_at: '2026-11-29T00:00:00.000Z' }),
      m('not-started', { starts_at: '2026-12-05T00:00:00.000Z' }),
    ];
    expect(activeInsuranceMemberships(rows, now).map((row) => row.organization_id)).toEqual(['running', 'ends-later']);
  });

  it('picks the primary insurer, otherwise the oldest; never one the person is not a member of', () => {
    const orgs = [
      { id: 'old', created_at: '2026-01-01' },
      { id: 'new', created_at: '2026-06-01' },
      { id: 'stranger', created_at: '2025-01-01' },
    ];
    expect(pickMemberInsurer([m('old'), m('new', { is_primary: true })], orgs)?.id).toBe('new');
    expect(pickMemberInsurer([m('old'), m('new')], orgs)?.id).toBe('old');
    expect(pickMemberInsurer([m('elsewhere')], orgs)).toBeNull();
  });
});

describe('useInsurancePortal loader (QA-329)', () => {
  const fromMock = vi.mocked(supabase.from);

  /** A query builder that pages like the API: at most 1,000 rows when read without .range(). */
  const tableBuilder = (rows: unknown[], single = false) => {
    const builder: Record<string, unknown> = {};
    const chain = () => builder;
    for (const name of ['select', 'eq', 'in', 'order', 'neq', 'is']) builder[name] = vi.fn(chain);
    builder.range = vi.fn((from: number, to: number) => Promise.resolve({ data: rows.slice(from, to + 1), error: null }));
    builder.maybeSingle = vi.fn(() => Promise.resolve({ data: single ? rows[0] ?? null : null, error: null }));
    const firstPage = Promise.resolve({ data: rows.slice(0, 1000), error: null });
    builder.then = firstPage.then.bind(firstPage);
    return builder;
  };

  const preAuthRow = (index: number) => ({
    id: `pa-${String(index).padStart(5, '0')}`,
    external_ref: `PA-${index}`,
    patient_name: 'Demo',
    patient_age: null,
    patient_gender: null,
    plan_tier: null,
    plan_label: null,
    clinician_name: 'Dr',
    provider_name: 'Clinic',
    procedure_name: 'Procedure',
    procedure_icd_code: null,
    priority: 'routine',
    status: 'review',
    requested_amount_aed: 100,
    approved_amount_aed: null,
    coverage_label: null,
    coverage_percent: null,
    is_ceenaix_eprescribed: false,
    requested_at: '2026-11-30T06:00:00.000Z',
    sla_due_at: '2026-11-30T14:00:00.000Z',
    decision_at: null,
  });

  const setup = ({
    memberships,
    insurers,
    preAuthCount = 0,
    fraudRows = [],
    reportRows = [],
    preAuthRows,
    profileRow,
    claimRows = [],
  }: {
    memberships: Array<{ organization_id: string; is_primary: boolean; starts_at: string | null; ends_at: string | null }>;
    insurers: Array<{ id: string; name: string; slug: string; city: string | null; created_at: string }>;
    preAuthCount?: number;
    fraudRows?: unknown[];
    reportRows?: unknown[];
    preAuthRows?: unknown[];
    profileRow?: unknown;
    claimRows?: unknown[];
  }) => {
    vi.mocked(supabase.auth.getUser).mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null } as never);
    const tables: Record<string, Record<string, unknown>> = {
      organization_members: tableBuilder(memberships),
      // The database applies kind = insurance; only insurers come back.
      organizations: tableBuilder(insurers),
      insurance_payer_profiles: tableBuilder(profileRow ? [profileRow] : [], true),
      insurance_pre_authorizations: tableBuilder(preAuthRows ?? Array.from({ length: preAuthCount }, (_, i) => preAuthRow(i))),
      insurance_claims: tableBuilder(claimRows),
      insurance_members: tableBuilder([]),
      insurance_fraud_alerts: tableBuilder(fraudRows),
      insurance_network_providers: tableBuilder([]),
      insurance_risk_segments: tableBuilder([]),
      insurance_report_runs: tableBuilder(reportRows),
      insurance_settings: tableBuilder([]),
    };
    fromMock.mockImplementation(((table: string) => {
      const builder = tables[table];
      if (!builder) throw new Error(`Unexpected table ${table}`);
      return builder;
    }) as never);
    return tables;
  };

  const insurer = (id: string, created_at = '2026-01-01T00:00:00.000Z') => ({ id, name: `Insurer ${id}`, slug: id, city: 'Dubai', created_at });
  const membership = (organization_id: string, is_primary = false) => ({ organization_id, is_primary, starts_at: null, ends_at: null });

  beforeEach(() => {
    fromMock.mockReset();
  });

  it('reads the amount saved on resolved fraud alerts (QA-604)', async () => {
    const fraud = (id: string, savings: number | string | null) => ({
      id,
      external_ref: id,
      subject_name: 'Clinic',
      subject_type: 'provider',
      reason: 'r',
      score: 50,
      exposure_amount_aed: '9000.00',
      severity: 'high',
      status: 'resolved',
      resolved_at: '2026-12-01T06:00:00.000Z',
      resolution_note: 'n',
      savings_amount_aed: savings,
    });
    const tables = setup({
      memberships: [membership('insurer-1', true)],
      insurers: [insurer('insurer-1')],
      fraudRows: [fraud('F1', '1250.50'), fraud('F2', null), fraud('F3', 0)],
    });
    const { result } = renderHook(() => useInsurancePortal());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(tables.insurance_fraud_alerts.select).toHaveBeenCalledWith(expect.stringContaining('savings_amount_aed'));
    expect(result.current.data?.fraudAlerts.map((alert) => alert.savingsAmountAed)).toEqual([1250.5, null, 0]);
  });

  it('reads which report runs have a file (QA-605)', async () => {
    const run = (id: string, report_kind: string | null) => ({
      id,
      report_name: id,
      period_label: 'p',
      status: 'ready',
      storage_url: null,
      updated_at: null,
      report_kind,
    });
    const tables = setup({
      memberships: [membership('insurer-1', true)],
      insurers: [insurer('insurer-1')],
      reportRows: [run('R1', 'claims_summary'), run('R2', null), run('R3', 'something_else')],
    });
    const { result } = renderHook(() => useInsurancePortal());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(tables.insurance_report_runs.select).toHaveBeenCalledWith(expect.stringContaining('report_kind'));
    expect(result.current.data?.reportRuns.map((r) => r.reportKind)).toEqual(['claims_summary', null, null]);
  });

  it('reads the request type of each pre-auth and the insurer\'s own response targets (QA-616)', async () => {
    const tables = setup({
      memberships: [membership('insurer-1', true)],
      insurers: [insurer('insurer-1')],
      preAuthRows: [
        { ...preAuthRow(1), request_type: 'outpatient' },
        { ...preAuthRow(2), request_type: 'emergency' },
        { ...preAuthRow(3), request_type: null },
        { ...preAuthRow(4), request_type: 'something_else' },
      ],
      profileRow: { display_name: 'QA Insurer', preauth_target_outpatient_minutes: 240, preauth_target_inpatient_minutes: null },
    });
    const { result } = renderHook(() => useInsurancePortal());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(tables.insurance_pre_authorizations.select).toHaveBeenCalledWith(expect.stringContaining('request_type'));
    expect(tables.insurance_payer_profiles.select).toHaveBeenCalledWith(expect.stringContaining('preauth_target_outpatient_minutes'));
    expect(result.current.data?.preAuthorizations.map((row) => row.requestType)).toEqual(['outpatient', 'emergency', null, null]);
    expect(result.current.data?.profile?.preauthTargetOutpatientMinutes).toBe(240);
    expect(result.current.data?.profile?.preauthTargetInpatientMinutes).toBeNull();
  });

  it('reads the payment target and payment of each claim (QA-617)', async () => {
    const claimRow = (id: string, extra: Record<string, unknown>) => ({
      id,
      external_ref: id,
      patient_name: 'P',
      plan_name: 'Gold',
      plan_tier: null,
      claim_type: null,
      provider_name: 'Clinic',
      amount_aed: '100.00',
      status: 'approved',
      submitted_at: '2026-12-01T06:00:00.000Z',
      adjudicated_at: null,
      adjudication_note: null,
      ...extra,
    });
    const tables = setup({
      memberships: [membership('insurer-1', true)],
      insurers: [insurer('insurer-1')],
      claimRows: [
        claimRow('C1', { payment_due_at: '2027-01-15T06:00:00.000Z', paid_at: '2026-12-10T08:00:00.000Z', resubmitted_at: null }),
        claimRow('C2', { payment_due_at: '2027-01-19T06:00:00.000Z', paid_at: null, resubmitted_at: '2026-12-20T06:00:00.000Z' }),
        claimRow('C3', {}),
      ],
    });
    const { result } = renderHook(() => useInsurancePortal());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(tables.insurance_claims.select).toHaveBeenCalledWith(expect.stringContaining('payment_due_at'));
    expect(tables.insurance_claims.select).toHaveBeenCalledWith(expect.stringContaining('paid_at'));
    expect(tables.insurance_claims.select).toHaveBeenCalledWith(expect.stringContaining('resubmitted_at'));
    expect(result.current.data?.claims.map((c) => [c.paymentDueAt, c.paidAt, c.resubmittedAt])).toEqual([
      ['2027-01-15T06:00:00.000Z', '2026-12-10T08:00:00.000Z', null],
      ['2027-01-19T06:00:00.000Z', null, '2026-12-20T06:00:00.000Z'],
      [null, null, null],
    ]);
  });

  it('opens the insurer even when the person also belongs to a pharmacy', async () => {
    setup({ memberships: [membership('pharmacy-1', true), membership('insurer-1')], insurers: [insurer('insurer-1')] });
    const { result } = renderHook(() => useInsurancePortal());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.data?.organization?.id).toBe('insurer-1');
  });

  it('opens the primary insurer when there are two', async () => {
    setup({
      memberships: [membership('insurer-a'), membership('insurer-b', true)],
      insurers: [insurer('insurer-a', '2026-01-01T00:00:00.000Z'), insurer('insurer-b', '2026-05-01T00:00:00.000Z')],
    });
    const { result } = renderHook(() => useInsurancePortal());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data?.organization?.id).toBe('insurer-b');
  });

  it('refuses a membership that has not started yet', async () => {
    setup({
      memberships: [{ organization_id: 'insurer-1', is_primary: true, starts_at: '2099-01-01T00:00:00.000Z', ends_at: null }],
      insurers: [insurer('insurer-1')],
    });
    const { result } = renderHook(() => useInsurancePortal());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBeFalsy();
    expect(String(result.current.error)).toContain('No active insurance organization membership');
  });

  it('reads every pre-auth, not only the first 1,000', async () => {
    const tables = setup({ memberships: [membership('insurer-1', true)], insurers: [insurer('insurer-1')], preAuthCount: 1005 });
    const { result } = renderHook(() => useInsurancePortal());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data?.preAuthorizations).toHaveLength(1005);
    expect(tables.insurance_pre_authorizations.order).toHaveBeenCalledWith('id', { ascending: true });
  });
});

describe('claim decisions are checked (QA-340)', () => {
  const id = '00000000-0000-0000-0000-000000000340';

  it('refuses a denial without a reason before calling the database', async () => {
    await expect(adjudicateInsuranceClaim(id, 'deny', '  ')).rejects.toThrow('A reason is required to deny a claim.');
    await expect(adjudicateInsuranceClaim(id, 'deny')).rejects.toThrow('A reason is required');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('refuses a note longer than 1,000 characters', async () => {
    await expect(adjudicateInsuranceClaim(id, 'approve', 'x'.repeat(1001))).rejects.toThrow('too long');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('reports "not saved" when the database returns no row', async () => {
    rpcMock.mockResolvedValueOnce(rpcOk(null) as never);
    await expect(adjudicateInsuranceClaim(id, 'approve')).rejects.toThrow('Insurance decision update failed');
  });

  it('reports the database refusal (for example an already decided claim)', async () => {
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'This claim has already been decided.' },
      count: null,
      status: 400,
      statusText: 'Bad Request',
    } as never);
    await expect(adjudicateInsuranceClaim(id, 'approve')).rejects.toThrow('already been decided');
  });

  it('sends a trimmed reason and resolves when the row comes back', async () => {
    await expect(adjudicateInsuranceClaim(id, 'deny', '  Not covered  ')).resolves.toBeUndefined();
    expect(rpcMock).toHaveBeenCalledWith('insurance_adjudicate_claim', {
      p_claim_id: id,
      p_decision: 'deny',
      p_adjudication_note: 'Not covered',
    });
  });
});

describe('amount saved on a fraud alert (QA-604)', () => {
  const id = '00000000-0000-0000-0000-000000000077';

  it('sends the amount, rounded to fils, only when resolving with one', async () => {
    await updateInsuranceFraudAlertStatus(id, 'resolved', 'Duplicate billing stopped', 1250.555);
    expect(rpcMock).toHaveBeenLastCalledWith('insurance_update_fraud_alert_status', {
      p_alert_id: id,
      p_status: 'resolved',
      p_resolution_note: 'Duplicate billing stopped',
      p_savings_amount_aed: 1250.56,
    });
    await updateInsuranceFraudAlertStatus(id, 'resolved', 'Nothing recovered', 0);
    expect(rpcMock).toHaveBeenLastCalledWith('insurance_update_fraud_alert_status', expect.objectContaining({ p_savings_amount_aed: 0 }));
  });

  it('keeps the 3-argument call when no amount is given', async () => {
    await updateInsuranceFraudAlertStatus(id, 'resolved', 'False alarm');
    expect(rpcMock).toHaveBeenLastCalledWith('insurance_update_fraud_alert_status', {
      p_alert_id: id,
      p_status: 'resolved',
      p_resolution_note: 'False alarm',
    });
  });

  it('refuses a negative, too large or non-resolving amount before calling the database', async () => {
    await expect(updateInsuranceFraudAlertStatus(id, 'resolved', 'n', -1)).rejects.toThrow('between 0 and');
    await expect(updateInsuranceFraudAlertStatus(id, 'resolved', 'n', 10_000_000_000)).rejects.toThrow('between 0 and');
    await expect(updateInsuranceFraudAlertStatus(id, 'resolved', 'n', Number.NaN)).rejects.toThrow('between 0 and');
    await expect(updateInsuranceFraudAlertStatus(id, 'investigating', null, 100)).rejects.toThrow('only be recorded when resolving');
    expect(rpcMock).not.toHaveBeenCalled();
  });
});
