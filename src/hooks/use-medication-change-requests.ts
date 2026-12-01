import type {
  MedicationChangeDecision,
  MedicationChangeRequest,
  MedicationChangeRequestWithDecider,
  MedicationChangeSource,
  MedicationChangeStatus,
  SubmitMedicationChangeInput,
} from '../types';
import { useQuery } from './use-query';
import { supabase } from '../lib/supabase';

export interface MedicationChangeRequestFilter {
  patientId?: string | null;
  aiClinicalNoteId?: string | null;
  pharmacyOrganizationId?: string | null;
  source?: MedicationChangeSource;
  status?: MedicationChangeStatus;
  limit?: number;
}

const DEFAULT_LIMIT = 100;

const hasScope = (filter: MedicationChangeRequestFilter) =>
  Boolean(filter.patientId || filter.aiClinicalNoteId || filter.pharmacyOrganizationId || filter.status);

/**
 * Loads medication change requests (CLN-12). Row-level security decides what the caller sees:
 * patients their own, doctors the ones they may decide, pharmacies their own submissions.
 */
export async function loadMedicationChangeRequests(
  filter: MedicationChangeRequestFilter
): Promise<MedicationChangeRequestWithDecider[]> {
  let query = supabase
    .from('medication_change_requests')
    .select('*')
    .eq('is_deleted', false);

  if (filter.patientId) query = query.eq('patient_id', filter.patientId);
  if (filter.aiClinicalNoteId) query = query.eq('ai_clinical_note_id', filter.aiClinicalNoteId);
  if (filter.pharmacyOrganizationId) query = query.eq('pharmacy_organization_id', filter.pharmacyOrganizationId);
  if (filter.source) query = query.eq('source', filter.source);
  if (filter.status) query = query.eq('status', filter.status);

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(filter.limit ?? DEFAULT_LIMIT);

  if (error) throw error;

  const requests = (data ?? []) as MedicationChangeRequest[];
  const deciderIds = Array.from(
    new Set(requests.map((request) => request.decided_by).filter((id): id is string => Boolean(id)))
  );

  const nameById = new Map<string, string>();
  if (deciderIds.length > 0) {
    // The decider's name is optional: a profile the caller may not read just shows no name.
    const { data: profiles } = await supabase
      .from('user_profiles')
      .select('user_id, full_name')
      .in('user_id', deciderIds);
    for (const profile of (profiles ?? []) as Array<{ user_id: string; full_name: string | null }>) {
      if (profile.full_name?.trim()) nameById.set(profile.user_id, profile.full_name.trim());
    }
  }

  return requests.map((request) => ({
    ...request,
    decided_by_name: request.decided_by ? nameById.get(request.decided_by) ?? null : null,
  }));
}

export function useMedicationChangeRequests(filter: MedicationChangeRequestFilter) {
  return useQuery<MedicationChangeRequestWithDecider[]>(
    async () => (hasScope(filter) ? loadMedicationChangeRequests(filter) : []),
    [
      filter.patientId ?? '',
      filter.aiClinicalNoteId ?? '',
      filter.pharmacyOrganizationId ?? '',
      filter.source ?? '',
      filter.status ?? '',
      filter.limit ?? DEFAULT_LIMIT,
    ]
  );
}

/** Every request for one patient, for the doctor's patient page (pending and decided). */
export function useDoctorPatientMedicationChanges(patientId: string | null | undefined) {
  return useMedicationChangeRequests({ patientId: patientId ?? null });
}

/** Pending requests across all of the doctor's patients. */
export function useDoctorPendingMedicationChanges() {
  return useMedicationChangeRequests({ status: 'pending' });
}

export function useAiNoteMedicationChanges(aiClinicalNoteId: string | null | undefined) {
  return useMedicationChangeRequests({ aiClinicalNoteId: aiClinicalNoteId ?? null, source: 'ai_scribe' });
}

export function usePharmacyMedicationChanges(pharmacyOrganizationId: string | null | undefined) {
  return useMedicationChangeRequests({
    pharmacyOrganizationId: pharmacyOrganizationId ?? null,
    source: 'pharmacy',
  });
}

export function usePatientMedicationChanges(patientId: string | null | undefined) {
  return useMedicationChangeRequests({ patientId: patientId ?? null, source: 'patient' });
}

export async function submitMedicationChangeRequest(input: SubmitMedicationChangeInput): Promise<string> {
  const { data, error } = await supabase.rpc('submit_medication_change_request', {
    p_source: input.source,
    p_change_kind: input.changeKind,
    p_medication_name: input.medicationName ?? null,
    p_patient_id: input.patientId ?? null,
    p_dosage: input.dosage ?? null,
    p_frequency: input.frequency ?? null,
    p_duration: input.duration ?? null,
    p_instructions: input.instructions ?? null,
    p_reason: input.reason ?? null,
    p_prescription_item_id: input.prescriptionItemId ?? null,
    p_patient_reported_medication_id: input.patientReportedMedicationId ?? null,
    p_ai_clinical_note_id: input.aiClinicalNoteId ?? null,
    p_pharmacy_organization_id: input.pharmacyOrganizationId ?? null,
  });

  if (error) throw error;
  if (typeof data !== 'string') {
    throw new Error('The medication change request was not saved.');
  }
  return data;
}

export async function decideMedicationChangeRequest(
  requestId: string,
  decision: MedicationChangeDecision,
  note: string | null
): Promise<MedicationChangeRequest> {
  const trimmedNote = note?.trim() || null;
  if (decision === 'rejected' && !trimmedNote) {
    throw new Error('A note is required to reject a medication change.');
  }

  const { data, error } = await supabase.rpc('decide_medication_change_request', {
    p_request_id: requestId,
    p_decision: decision,
    p_note: trimmedNote,
  });

  if (error) throw error;
  return data as MedicationChangeRequest;
}

/** Newest request per key, e.g. per prescription item or reported medication. */
export function latestMedicationChangeBy(
  requests: MedicationChangeRequest[],
  key: 'prescription_item_id' | 'patient_reported_medication_id' | 'medication_name'
): Map<string, MedicationChangeRequest> {
  const latest = new Map<string, MedicationChangeRequest>();
  for (const request of requests) {
    const raw = request[key];
    if (!raw) continue;
    const mapKey = key === 'medication_name' ? raw.trim().toLowerCase() : raw;
    const existing = latest.get(mapKey);
    if (!existing || new Date(request.created_at).getTime() > new Date(existing.created_at).getTime()) {
      latest.set(mapKey, request);
    }
  }
  return latest;
}
