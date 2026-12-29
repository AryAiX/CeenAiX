import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../lib/supabase';
import {
  setAdminInsurancePlanActive,
  updateAdminUserAccountStatus,
  updateAdminUserRole,
  upsertAdminInsurancePlan,
} from './use-admin-dashboard';

vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
  },
}));

const rpcMock = vi.mocked(supabase.rpc);

beforeEach(() => {
  rpcMock.mockReset();
  rpcMock.mockResolvedValue({ data: null, error: null, count: null, status: 200, statusText: 'OK' });
});

const savedUser = (userId: string) => ({
  data: { user_id: userId },
  error: null,
  count: null,
  status: 200,
  statusText: 'OK',
});

describe('admin mutation RPC helpers', () => {
  it('updates account lifecycle status through the audited RPC, with the reason (QA-472)', async () => {
    rpcMock.mockResolvedValueOnce(savedUser('user-1'));
    await updateAdminUserAccountStatus('user-1', 'suspended', '  Shared login  ');

    expect(rpcMock).toHaveBeenCalledWith('admin_update_user_account_status', {
      p_user_id: 'user-1',
      p_account_status: 'suspended',
      p_reason: 'Shared login',
    });
  });

  it('updates roles through the audited role RPC, with the reason (QA-472)', async () => {
    rpcMock.mockResolvedValueOnce(savedUser('user-1'));
    await updateAdminUserRole('user-1', 'facility_admin', 'Runs the clinic');

    expect(rpcMock).toHaveBeenCalledWith('admin_update_user_role', {
      p_user_id: 'user-1',
      p_role: 'facility_admin',
      p_reason: 'Runs the clinic',
    });
  });

  it('does not report a role or status change as saved when the database returns no user (QA-472)', async () => {
    await expect(updateAdminUserRole('user-1', 'doctor', 'Licensed')).rejects.toThrow(/not saved/i);
    await expect(updateAdminUserAccountStatus('user-1', 'active', 'Cleared')).rejects.toThrow(/not saved/i);
  });

  it('creates or updates insurance plans through admin plan RPCs', async () => {
    // QA-510: the saved plan is checked against what was sent.
    rpcMock.mockResolvedValueOnce({
      data: { id: 'plan-1', name: 'Enhanced', provider_company: 'Daman', tier: 'gold' },
      error: null,
      count: null,
      status: 200,
      statusText: 'OK',
    } as never);
    await upsertAdminInsurancePlan({
      planId: 'plan-1',
      name: 'Enhanced',
      providerCompany: 'Daman',
      coverageType: 'Gold',
      annualLimit: 100000,
      coPayPercentage: 20,
      networkType: 'UAE',
      tier: 'gold',
      isActive: true,
    });
    // QA-509: a reason is required, and the saved row is checked.
    rpcMock.mockResolvedValueOnce({
      data: { id: 'plan-1', is_active: false },
      error: null,
      count: null,
      status: 200,
      statusText: 'OK',
    } as never);
    await setAdminInsurancePlanActive('plan-1', false, ' Plan closed by the insurer ');

    expect(rpcMock).toHaveBeenCalledWith('admin_save_insurance_plan', {
      p_plan_id: 'plan-1',
      p_name: 'Enhanced',
      p_provider_company: 'Daman',
      p_coverage_type: 'Gold',
      p_annual_limit: 100000,
      p_co_pay_percentage: 20,
      p_network_type: 'UAE',
      p_is_active: true,
      p_tier: 'gold',
    });
    expect(rpcMock).toHaveBeenCalledWith('admin_set_insurance_plan_active', {
      p_plan_id: 'plan-1',
      p_is_active: false,
      p_reason: 'Plan closed by the insurer',
    });
  });

  it('a plan status change that does not come back saved is an error (QA-509)', async () => {
    rpcMock.mockResolvedValueOnce({
      data: { id: 'plan-1', is_active: true },
      error: null,
      count: null,
      status: 200,
      statusText: 'OK',
    } as never);
    await expect(setAdminInsurancePlanActive('plan-1', false, 'x')).rejects.toThrow(/not saved/i);
  });

  it('a plan that does not come back as sent is an error (QA-510)', async () => {
    rpcMock.mockResolvedValueOnce({
      data: { id: 'plan-1', name: 'Other', provider_company: 'Daman' },
      error: null,
      count: null,
      status: 200,
      statusText: 'OK',
    } as never);
    await expect(
      upsertAdminInsurancePlan({ planId: 'plan-1', name: 'Enhanced', providerCompany: 'Daman', tier: null, isActive: true })
    ).rejects.toThrow(/not saved/i);
  });
});
