import { supabase } from '../lib/supabase';
import { queryCacheKey, useQuery } from './use-query';

export type ClinicRecordConsentStatus = 'pending' | 'approved' | 'declined' | 'revoked';

export interface PatientRecordConsent {
  id: string;
  facilityId: string;
  clinicName: string;
  status: ClinicRecordConsentStatus;
  requestedAt: string;
  decidedAt: string | null;
  expiresAt: string | null;
  approvalMethod: 'in_app' | 'reception_code' | null;
}

interface ConsentRow {
  id: string;
  facility_id: string;
  clinic_name: string | null;
  status: ClinicRecordConsentStatus;
  requested_at: string;
  decided_at: string | null;
  expires_at: string | null;
  approval_method: 'in_app' | 'reception_code' | null;
}

/** QA-192: clinics asking to open the signed-in patient's records (patient_record_consents). */
export const usePatientRecordConsents = (userId: string | null | undefined) =>
  useQuery<PatientRecordConsent[]>(async () => {
    if (!userId) return [];
    const { data, error } = await supabase.rpc('patient_record_consents');
    if (error) throw error;
    return ((data ?? []) as ConsentRow[]).map((row) => ({
      id: row.id,
      facilityId: row.facility_id,
      clinicName: row.clinic_name ?? '',
      status: row.status,
      requestedAt: row.requested_at,
      decidedAt: row.decided_at,
      expiresAt: row.expires_at,
      approvalMethod: row.approval_method,
    }));
  }, [userId], { cacheKey: queryCacheKey('patient-record-consents', userId) });

export type RecordConsentDecision = 'approve' | 'decline' | 'revoke';

export const decideRecordConsent = async (input: {
  consentId?: string;
  decision: RecordConsentDecision;
  receptionCode?: string;
}): Promise<ClinicRecordConsentStatus> => {
  const { data, error } = await supabase.rpc('patient_decide_record_consent', {
    p_consent_id: input.consentId ?? null,
    p_decision: input.decision,
    p_reception_code: input.receptionCode ?? null,
  });
  if (error) throw error;
  return data as ClinicRecordConsentStatus;
};
