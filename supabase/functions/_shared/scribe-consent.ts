export const SCRIBE_CONSENT_REQUIRED_CODE = 'scribe_consent_required';

export const SCRIBE_CONSENT_REQUIRED_MESSAGE =
  "Record the patient's consent before using the AI Scribe for this consultation.";

export type ScribeConsentRecording = {
  id: string;
  appointment_id: string;
  doctor_id: string;
  patient_id: string;
};

export type ScribeConsentRow = {
  recording_id: string | null;
  appointment_id: string;
  doctor_id: string;
  patient_id: string;
  informed_patient: boolean;
  verbal_consent: boolean;
};

// Same rule as ConsentModal: the patient was informed and agreed; a signature is optional.
export const isValidScribeConsent = (
  consent: ScribeConsentRow | null | undefined,
  recording: ScribeConsentRecording
): boolean => {
  if (!consent) return false;
  return (
    consent.recording_id === recording.id &&
    consent.appointment_id === recording.appointment_id &&
    consent.doctor_id === recording.doctor_id &&
    consent.patient_id === recording.patient_id &&
    consent.informed_patient === true &&
    consent.verbal_consent === true
  );
};

export const hasValidScribeConsent = (
  consents: ReadonlyArray<ScribeConsentRow> | null | undefined,
  recording: ScribeConsentRecording
): boolean => (consents ?? []).some((consent) => isValidScribeConsent(consent, recording));
