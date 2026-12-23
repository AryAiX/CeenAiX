import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth-context';
import { activePharmacyMemberships, pickMemberPharmacy, type PharmacyMembershipRow } from './use-pharmacy-prescription-queue';
import { queryCacheKey, useQuery } from './use-query';

/**
 * QA-601 (B-P05): the pharmacy the signed-in person works for, for the sidebar card: its name,
 * licence number and licence status from the pharmacy profile (set by a CeenAiX administrator,
 * QA-291). Same pharmacy as every pharmacy page (QA-313: the person's own membership, primary
 * first). Kept in memory per user so moving between pages does not flash.
 */
export interface PharmacyIdentity {
  name: string;
  licenseNumber: string | null;
  /** YYYY-MM-DD */
  licenseValidUntil: string | null;
  dhaConnected: boolean;
}

export type PharmacyLicenceStatus = 'active' | 'expires_soon' | 'expired' | 'not_confirmed' | 'not_on_file';

/** Days before the licence expiry when the card says "expires soon". */
export const PHARMACY_LICENCE_WARNING_DAYS = 30;

/**
 * QA-601: the licence status the card shows. No number: not on file. A past expiry (clinic day):
 * expired. Not confirmed by CeenAiX (dha_connected false): not confirmed. Otherwise active, or
 * "expires soon" within 30 days.
 */
export const pharmacyLicenceStatus = (
  identity: Pick<PharmacyIdentity, 'licenseNumber' | 'licenseValidUntil' | 'dhaConnected'>,
  todayKey: string
): PharmacyLicenceStatus => {
  if (!identity.licenseNumber?.trim()) return 'not_on_file';
  const expiry = identity.licenseValidUntil?.slice(0, 10) ?? null;
  if (expiry && expiry < todayKey) return 'expired';
  if (!identity.dhaConnected) return 'not_confirmed';
  if (expiry) {
    const limit = new Date(`${todayKey}T00:00:00Z`);
    limit.setUTCDate(limit.getUTCDate() + PHARMACY_LICENCE_WARNING_DAYS);
    if (expiry <= limit.toISOString().slice(0, 10)) return 'expires_soon';
  }
  return 'active';
};

interface OrganizationRow {
  id: string;
  name: string;
  created_at?: string;
}

interface ProfileRow {
  display_name: string | null;
  license_number: string | null;
  license_valid_until: string | null;
  dha_connected: boolean | null;
}

export async function fetchPharmacyIdentity(userId: string): Promise<PharmacyIdentity | null> {
  const { data: membershipRows, error: membershipError } = await supabase
    .from('organization_members')
    .select('organization_id, is_primary, starts_at, ends_at')
    .eq('user_id', userId);
  if (membershipError) throw membershipError;
  const memberships = activePharmacyMemberships((membershipRows ?? []) as PharmacyMembershipRow[]);
  if (memberships.length === 0) return null;

  const { data: organizationRows, error: orgError } = await supabase
    .from('organizations')
    .select('id, name, created_at')
    .in('id', memberships.map((membership) => membership.organization_id))
    .eq('kind', 'pharmacy')
    .eq('status', 'active')
    .order('created_at', { ascending: true });
  if (orgError) throw orgError;
  const organization = pickMemberPharmacy(memberships, (organizationRows ?? []) as OrganizationRow[]);
  if (!organization) return null;

  const { data: profile, error: profileError } = await supabase
    .from('pharmacy_facility_profiles')
    .select('display_name, license_number, license_valid_until, dha_connected')
    .eq('organization_id', organization.id)
    .maybeSingle();
  if (profileError) throw profileError;
  const row = (profile ?? null) as ProfileRow | null;

  return {
    name: row?.display_name?.trim() || organization.name,
    licenseNumber: row?.license_number?.trim() || null,
    licenseValidUntil: row?.license_valid_until ?? null,
    dhaConnected: Boolean(row?.dha_connected),
  };
}

export function usePharmacyIdentity() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  return useQuery<PharmacyIdentity | null>(
    () => (userId ? fetchPharmacyIdentity(userId) : Promise.resolve(null)),
    [userId],
    { cacheKey: queryCacheKey('pharmacy-identity', userId) }
  );
}
