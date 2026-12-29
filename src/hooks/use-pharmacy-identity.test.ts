import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('../lib/auth-context', () => ({ useAuth: vi.fn() }));

import { supabase } from '../lib/supabase';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';
import { fetchPharmacyIdentity, pharmacyLicenceStatus } from './use-pharmacy-identity';

const tables = (data: Record<string, unknown>) => {
  const calls: Record<string, ReturnType<typeof createSupabaseQueryBuilder>[]> = {};
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    const builder = createSupabaseQueryBuilder({ data: data[table] ?? null, error: null });
    (calls[table] ??= []).push(builder);
    return builder;
  }) as never);
  return calls;
};

afterEach(() => {
  vi.mocked(supabase.from).mockReset();
});

describe('fetchPharmacyIdentity (QA-601, B-P05)', () => {
  it("reads the person's own pharmacy (primary first) and its profile name and licence", async () => {
    const calls = tables({
      organization_members: [
        { organization_id: 'org-old', is_primary: false, starts_at: null, ends_at: null },
        { organization_id: 'org-main', is_primary: true, starts_at: null, ends_at: null },
      ],
      organizations: [
        { id: 'org-old', name: 'Older Pharmacy', created_at: '2026-01-01T00:00:00Z' },
        { id: 'org-main', name: 'Main Pharmacy Org', created_at: '2026-05-01T00:00:00Z' },
      ],
      pharmacy_facility_profiles: { display_name: ' QA Test Pharmacy ', license_number: 'DHA-PH-1234', license_valid_until: '2027-12-31', dha_connected: true },
    });

    expect(await fetchPharmacyIdentity('pharmacist-1')).toEqual({
      name: 'QA Test Pharmacy',
      licenseNumber: 'DHA-PH-1234',
      licenseValidUntil: '2027-12-31',
      dhaConnected: true,
    });
    expect(calls.organization_members[0].eq).toHaveBeenCalledWith('user_id', 'pharmacist-1');
    expect(calls.organizations[0].eq).toHaveBeenCalledWith('kind', 'pharmacy');
    expect(calls.pharmacy_facility_profiles[0].eq).toHaveBeenCalledWith('organization_id', 'org-main');
  });

  it('uses the organisation name when the profile has none, and null when the person is in no pharmacy', async () => {
    tables({
      organization_members: [{ organization_id: 'org-1', is_primary: true, starts_at: null, ends_at: null }],
      organizations: [{ id: 'org-1', name: 'Org Pharmacy' }],
      pharmacy_facility_profiles: null,
    });
    expect(await fetchPharmacyIdentity('pharmacist-1')).toEqual({
      name: 'Org Pharmacy',
      licenseNumber: null,
      licenseValidUntil: null,
      dhaConnected: false,
    });

    tables({ organization_members: [] });
    expect(await fetchPharmacyIdentity('pharmacist-1')).toBeNull();
  });
});

describe('pharmacyLicenceStatus (QA-601)', () => {
  const base = { licenseNumber: 'DHA-PH-1', licenseValidUntil: '2027-12-31', dhaConnected: true };
  it('follows the clinic day: expired before today, expires soon within 30 days', () => {
    expect(pharmacyLicenceStatus(base, '2026-12-23')).toBe('active');
    expect(pharmacyLicenceStatus({ ...base, licenseValidUntil: '2026-12-22' }, '2026-12-23')).toBe('expired');
    expect(pharmacyLicenceStatus({ ...base, licenseValidUntil: '2026-12-23' }, '2026-12-23')).toBe('expires_soon');
    expect(pharmacyLicenceStatus({ ...base, licenseValidUntil: '2027-01-22' }, '2026-12-23')).toBe('expires_soon');
    expect(pharmacyLicenceStatus({ ...base, licenseValidUntil: '2027-01-23' }, '2026-12-23')).toBe('active');
    expect(pharmacyLicenceStatus({ ...base, licenseValidUntil: null }, '2026-12-23')).toBe('active');
  });

  it('is not confirmed until CeenAiX confirms it, and not on file without a number', () => {
    expect(pharmacyLicenceStatus({ ...base, dhaConnected: false }, '2026-12-23')).toBe('not_confirmed');
    expect(pharmacyLicenceStatus({ ...base, dhaConnected: false, licenseValidUntil: '2026-01-01' }, '2026-12-23')).toBe('expired');
    expect(pharmacyLicenceStatus({ ...base, licenseNumber: '  ' }, '2026-12-23')).toBe('not_on_file');
  });
});
