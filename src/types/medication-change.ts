export type MedicationChangeSource = 'patient' | 'pharmacy' | 'ai_scribe';

export type MedicationChangeKind = 'add' | 'stop' | 'modify';

export type MedicationChangeStatus = 'pending' | 'approved' | 'rejected';

export type MedicationChangeDecision = Exclude<MedicationChangeStatus, 'pending'>;

/** Row of `medication_change_requests` (CLN-12). Written only through database functions. */
export interface MedicationChangeRequest {
  id: string;
  patient_id: string;
  doctor_id: string | null;
  appointment_id: string | null;
  source: MedicationChangeSource;
  change_kind: MedicationChangeKind;
  medication_name: string;
  dosage: string | null;
  frequency: string | null;
  duration: string | null;
  instructions: string | null;
  prescription_item_id: string | null;
  patient_reported_medication_id: string | null;
  ai_clinical_note_id: string | null;
  pharmacy_organization_id: string | null;
  reason: string | null;
  status: MedicationChangeStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  is_deleted: boolean;
  deleted_at: string | null;
}

export interface MedicationChangeRequestWithDecider extends MedicationChangeRequest {
  decided_by_name: string | null;
}

export interface SubmitMedicationChangeInput {
  source: MedicationChangeSource;
  changeKind: MedicationChangeKind;
  medicationName?: string | null;
  patientId?: string | null;
  dosage?: string | null;
  frequency?: string | null;
  duration?: string | null;
  instructions?: string | null;
  reason?: string | null;
  prescriptionItemId?: string | null;
  patientReportedMedicationId?: string | null;
  aiClinicalNoteId?: string | null;
  pharmacyOrganizationId?: string | null;
}
