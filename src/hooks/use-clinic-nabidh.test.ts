import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../lib/supabase';
import {
  nabidhSetupState,
  retryClinicNabidhSubmission,
  saveClinicNabidhCredentials,
  saveClinicNabidhSettings,
  toClinicNabidhOverview,
  toClinicNabidhStatusCard,
  useClinicNabidh,
} from './use-clinic-nabidh';

vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn(), functions: { invoke: vi.fn() } } }));

const RAW = {
  facility_id: 'f1',
  is_admin: true,
  can_manage: true,
  settings: {
    enabled: true,
    nabidh_facility_code: 'CLINIC-A',
    alert_failed: true,
    alert_blocked: false,
    alert_unsent: true,
    unsent_after_hours: 48,
    alert_expiry: true,
  },
  has_credentials: false,
  credentials_expiry: null,
  facility_license_number: 'DHA-F-1',
  facility_license_expiry: '2027-01-01',
  counts: { queued: 2, blocked: 1, sent: 0, accepted: 3, failed: 1 },
  recent: [
    {
      id: 's1', appointment_id: 'a1', patient_name: 'Aisha Khan', status: 'blocked', blocked_reason: 'unverified_emirates_id',
      attempts: 0, max_attempts: 8, next_attempt_at: null, last_outcome: null, last_error: null, encounter_closed_at: '2026-11-30T09:00:00Z',
    },
    {
      id: 's2', appointment_id: 'a2', patient_name: null, status: 'queued', blocked_reason: null,
      attempts: 0, max_attempts: 8, next_attempt_at: '2026-11-30T10:00:00Z', last_outcome: 'not_configured',
      last_error: 'NABIDH endpoint is not configured', encounter_closed_at: '2026-11-30T08:00:00Z',
    },
    {
      id: 's3', appointment_id: 'a3', patient_name: 'X', status: 'mystery', blocked_reason: null,
      attempts: 0, max_attempts: 8, next_attempt_at: null, last_outcome: 'weird', last_error: null, encounter_closed_at: '2026-11-30T07:00:00Z',
    },
  ],
};

afterEach(() => {
  vi.mocked(supabase.rpc).mockReset();
  vi.mocked(supabase.functions.invoke).mockReset();
  vi.restoreAllMocks();
});

describe('toClinicNabidhOverview (QA-231)', () => {
  it('maps the RPC result and drops rows with an unknown status', () => {
    const overview = toClinicNabidhOverview(RAW);
    expect(overview).toMatchObject({
      facilityId: 'f1',
      isAdmin: true,
      canManage: true,
      hasCredentials: false,
      settings: { enabled: true, facilityCode: 'CLINIC-A', alertBlocked: false, unsentAfterHours: 48 },
      counts: { queued: 2, blocked: 1, sent: 0, accepted: 3, failed: 1 },
    });
    expect(overview.recent.map((row) => row.id)).toEqual(['s1', 's2']);
    expect(overview.recent[1]).toMatchObject({ patientName: '', lastOutcome: 'not_configured' });
  });

  it('fills zero counts and no settings for a clinic that never set NABIDH up', () => {
    const overview = toClinicNabidhOverview({ ...RAW, settings: null, counts: null, recent: null });
    expect(overview.settings).toBeNull();
    expect(overview.counts).toEqual({ queued: 0, blocked: 0, sent: 0, accepted: 0, failed: 0 });
    expect(overview.recent).toEqual([]);
  });
});

describe('nabidhSetupState', () => {
  const settings = toClinicNabidhOverview(RAW).settings!;

  it('only says enabled when NABIDH is on and credentials exist', () => {
    expect(nabidhSetupState({ settings: null, hasCredentials: false })).toBe('not_set_up');
    expect(nabidhSetupState({ settings: { ...settings, enabled: false, facilityCode: null }, hasCredentials: false })).toBe('not_set_up');
    expect(nabidhSetupState({ settings: { ...settings, enabled: false }, hasCredentials: true })).toBe('off');
    expect(nabidhSetupState({ settings, hasCredentials: false })).toBe('credentials_missing');
    expect(nabidhSetupState({ settings, hasCredentials: true })).toBe('enabled');
  });
});

describe('useClinicNabidh', () => {
  it('loads the clinic overview', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: RAW, error: null } as never);
    const { result } = renderHook(() => useClinicNabidh());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_nabidh_overview');
    expect(result.current.data?.counts.accepted).toBe(3);
    expect(result.current.error).toBeNull();
  });

  it('reports an error instead of an empty overview', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { message: 'Only active clinic staff can view NABIDH status.' } } as never);
    const { result } = renderHook(() => useClinicNabidh());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBeTruthy();
  });
});

describe('NABIDH clinic actions', () => {
  it('saves the settings through the clinic RPC', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    await saveClinicNabidhSettings({
      enabled: true, facilityCode: ' CLINIC-A ', alertFailed: true, alertBlocked: false, alertUnsent: true, unsentAfterHours: 24, alertExpiry: false,
    });
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_update_nabidh_settings', {
      p_enabled: true,
      p_nabidh_facility_code: 'CLINIC-A',
      p_alert_failed: true,
      p_alert_blocked: false,
      p_alert_unsent: true,
      p_alert_expiry: false,
      p_unsent_after_hours: 24,
    });
  });

  it('throws when the database refuses the settings', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: '42501' } } as never);
    await expect(saveClinicNabidhSettings(toClinicNabidhOverview(RAW).settings!)).rejects.toEqual({ code: '42501' });
  });

  it('sends credentials only to the nabidh-credentials edge function', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: { success: true }, error: null } as never);
    await saveClinicNabidhCredentials({ clientId: ' client-a ', clientSecret: 's3cret', expiry: '2027-06-30' });
    expect(supabase.functions.invoke).toHaveBeenCalledWith('nabidh-credentials', {
      body: { client_id: 'client-a', client_secret: 's3cret', expiry: '2027-06-30' },
    });
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('does not report credentials as saved unless the function says so', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: { success: false }, error: null } as never);
    await expect(saveClinicNabidhCredentials({ clientId: 'a', clientSecret: 'b', expiry: '2027-06-30' })).rejects.toThrow();
    vi.mocked(supabase.functions.invoke).mockResolvedValue({ data: null, error: new Error('403') } as never);
    await expect(saveClinicNabidhCredentials({ clientId: 'a', clientSecret: 'b', expiry: '2027-06-30' })).rejects.toThrow('403');
  });

  it('retries a submission through the clinic RPC', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: null } as never);
    await retryClinicNabidhSubmission('s9');
    expect(supabase.rpc).toHaveBeenCalledWith('clinic_retry_nabidh_submission', { p_id: 's9' });
  });
});

describe('toClinicNabidhStatusCard (QA-600)', () => {
  it('uses the same setup rules as Settings, and zero for missing counts', () => {
    expect(toClinicNabidhStatusCard({ has_settings: false }).state).toBe('not_set_up');
    expect(toClinicNabidhStatusCard({ has_settings: true, enabled: false, has_facility_code: false, has_credentials: false }).state).toBe('not_set_up');
    expect(toClinicNabidhStatusCard({ has_settings: true, enabled: false, has_facility_code: true }).state).toBe('off');
    expect(toClinicNabidhStatusCard({ has_settings: true, enabled: true, has_facility_code: true, has_credentials: false }).state).toBe('credentials_missing');
    const on = toClinicNabidhStatusCard({
      has_settings: true,
      enabled: true,
      has_facility_code: true,
      has_credentials: true,
      credentials_expiry: '2027-01-01',
      last_7_days: { accepted: 4 },
      needs_attention: 2,
    });
    expect(on).toEqual({
      state: 'enabled',
      credentialsExpiry: '2027-01-01',
      facilityLicenseExpiry: null,
      last7Days: { queued: 0, blocked: 0, sent: 0, accepted: 4, failed: 0 },
      needsAttention: 2,
    });
  });
});
