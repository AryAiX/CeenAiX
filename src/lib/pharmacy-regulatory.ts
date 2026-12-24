import { supabase } from './supabase';

// QA-623 / B-P06: the super admin confirms a pharmacy's licence and its DHA / NABIDH connection.

export interface PharmacyRegulatoryDetails {
  licenseNumber: string;
  licenseValidUntil: string;
  dhaConnected: boolean;
  nabidhConnected: boolean;
  evidence: string;
  confirmedAt: string | null;
}

export interface PharmacyRegulatoryInput {
  organizationId: string;
  licenseNumber: string;
  licenseValidUntil: string;
  dhaConnected: boolean;
  nabidhConnected: boolean;
  evidence: string;
}

/** The pharmacy's current values; empty ones when it has no profile yet. */
export async function loadPharmacyRegulatory(organizationId: string): Promise<PharmacyRegulatoryDetails> {
  const { data, error } = await supabase
    .from('pharmacy_facility_profiles')
    .select('license_number, license_valid_until, dha_connected, nabidh_connected, regulatory_evidence, regulatory_confirmed_at')
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error) throw error;
  const row = (data ?? null) as {
    license_number: string | null;
    license_valid_until: string | null;
    dha_connected: boolean | null;
    nabidh_connected: boolean | null;
    regulatory_evidence: string | null;
    regulatory_confirmed_at: string | null;
  } | null;
  return {
    licenseNumber: row?.license_number ?? '',
    licenseValidUntil: row?.license_valid_until?.slice(0, 10) ?? '',
    dhaConnected: Boolean(row?.dha_connected),
    nabidhConnected: Boolean(row?.nabidh_connected),
    evidence: row?.regulatory_evidence ?? '',
    confirmedAt: row?.regulatory_confirmed_at ?? null,
  };
}

export async function savePharmacyRegulatory(input: PharmacyRegulatoryInput): Promise<void> {
  const { error } = await supabase.rpc('admin_set_pharmacy_regulatory', {
    p_organization_id: input.organizationId,
    p_license_number: input.licenseNumber.trim(),
    p_license_valid_until: input.licenseValidUntil || null,
    p_dha_connected: input.dhaConnected,
    p_nabidh_connected: input.nabidhConnected,
    p_evidence: input.evidence.trim(),
  });
  if (error) throw error;
}

const REASONS: Array<{ match: string; key: string }> = [
  { match: 'Only a super admin', key: 'noPermission' },
  { match: 'licence number', key: 'needsNumber' },
  { match: 'expiry date that has not passed', key: 'needsFutureExpiry' },
  { match: 'how the licence was checked', key: 'needsEvidence' },
  { match: 'Pharmacy not found', key: 'notFound' },
];

/** Key under adminPharmacyLicence.errors for a failed save. The raw error goes to the console only. */
export function pharmacyRegulatoryErrorKey(error: unknown): string {
  const raw =
    error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message ?? '') : String(error ?? '');
  console.error('[admin] pharmacy licence save failed:', raw);
  return REASONS.find((reason) => raw.includes(reason.match))?.key ?? 'saveFailed';
}
