import { supabase } from '../lib/supabase';
import { isDhaLicenceStatus } from '../lib/dha-licence';
import type { DhaLicenceStatus } from '../types/database';
import { normalizeAdminSearch, useAdminPagedList } from './use-admin-paged-list';
import { useQuery } from './use-query';

export type DhaLicenceSubjectType = 'doctor' | 'facility';

export interface DhaLicenceRow {
  subjectType: DhaLicenceSubjectType;
  subjectId: string;
  displayName: string;
  status: DhaLicenceStatus;
  licenseNumber: string | null;
  licenseExpiry: string | null;
  evidence: string | null;
  verifiedAt: string | null;
  verifiedByName: string | null;
  badgeVisible: boolean;
}

export interface DhaLicenceRpcRow {
  subject_type: string;
  subject_id: string;
  display_name: string | null;
  dha_status: string;
  license_number: string | null;
  license_expiry: string | null;
  dha_verification_evidence: string | null;
  dha_verified_at: string | null;
  dha_verified_by_name: string | null;
  badge_visible: boolean | null;
}

export interface DhaLicenceDecisionInput {
  subjectType: DhaLicenceSubjectType;
  subjectId: string;
  status: DhaLicenceStatus;
  licenseNumber: string;
  licenseExpiry: string;
  evidence: string;
}

export const toDhaLicenceRow = (row: DhaLicenceRpcRow): DhaLicenceRow => ({
  subjectType: row.subject_type === 'facility' ? 'facility' : 'doctor',
  subjectId: row.subject_id,
  displayName: row.display_name ?? '',
  status: isDhaLicenceStatus(row.dha_status) ? row.dha_status : 'pending',
  licenseNumber: row.license_number,
  licenseExpiry: row.license_expiry,
  evidence: row.dha_verification_evidence,
  verifiedAt: row.dha_verified_at,
  verifiedByName: row.dha_verified_by_name,
  badgeVisible: Boolean(row.badge_visible),
});

/** QA-238: real doctor and clinic licences for the super admin review. */
export function useAdminDhaLicences() {
  return useQuery<DhaLicenceRow[]>(async () => {
    const { data, error } = await supabase.rpc('admin_list_dha_licences');
    if (error) throw error;
    return ((data as DhaLicenceRpcRow[] | null) ?? []).map(toDhaLicenceRow);
  }, []);
}

export type ClinicLicenceListRow = DhaLicenceRpcRow & Record<string, unknown>;

/**
 * QA-576: clinic licences for the panel on /admin/clinics, 50 at a time and searched on the
 * server (it loaded every doctor and facility licence and kept the clinics in the browser).
 */
export function useAdminClinicLicenceList(search: string) {
  const term = normalizeAdminSearch(search);
  return useAdminPagedList<ClinicLicenceListRow>(
    'admin_list_clinic_licences_page',
    { p_search: term || null },
    'subject_id'
  );
}

export async function recordDhaLicenceDecision(input: DhaLicenceDecisionInput) {
  const { error } = await supabase.rpc('admin_set_dha_licence_status', {
    p_subject_type: input.subjectType,
    p_subject_id: input.subjectId,
    p_status: input.status,
    p_license_number: input.licenseNumber.trim() || null,
    p_license_expiry: input.licenseExpiry || null,
    p_evidence: input.evidence.trim() || null,
  });
  if (error) throw error;
}
