import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../lib/supabase';
import {
  INSURANCE_PORTAL_DECISION_RPC_NAMES,
  adjudicateInsuranceClaim,
  approvePreAuthorization,
  decidePreAuthorization,
  denyPreAuthorization,
  markPreAuthorizationForReview,
  requireSingleActiveInsuranceMembership,
  setInsuranceSettingEnabled,
  updateInsuranceFraudAlertStatus,
} from './use-insurance-portal';

vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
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
            : null
      )
    )) as never);
});

describe('requireSingleActiveInsuranceMembership', () => {
  const now = new Date('2026-07-13T00:00:00.000Z');

  it('returns the only active insurance organization membership', () => {
    expect(
      requireSingleActiveInsuranceMembership(
        [{ organization_id: 'insurance-a', ends_at: null }],
        now,
      ),
    ).toBe('insurance-a');
  });

  it('treats future-ended memberships as active', () => {
    expect(
      requireSingleActiveInsuranceMembership(
        [{ organization_id: 'insurance-a', ends_at: '2026-07-14T00:00:00.000Z' }],
        now,
      ),
    ).toBe('insurance-a');
  });

  it('deduplicates repeated rows for the same organization', () => {
    expect(
      requireSingleActiveInsuranceMembership(
        [
          { organization_id: 'insurance-a', ends_at: null },
          { organization_id: 'insurance-a', ends_at: null },
        ],
        now,
      ),
    ).toBe('insurance-a');
  });

  it('fails closed when no active membership exists', () => {
    expect(() =>
      requireSingleActiveInsuranceMembership(
        [{ organization_id: 'insurance-a', ends_at: '2026-07-12T00:00:00.000Z' }],
        now,
      ),
    ).toThrow('No active insurance organization membership');
  });

  it('requires an explicit selector for multiple active memberships', () => {
    expect(() =>
      requireSingleActiveInsuranceMembership(
        [
          { organization_id: 'insurance-a', ends_at: null },
          { organization_id: 'insurance-b', ends_at: null },
        ],
        now,
      ),
    ).toThrow('Select an insurance organization');
  });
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
