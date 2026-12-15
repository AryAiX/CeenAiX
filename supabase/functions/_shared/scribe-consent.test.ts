import { describe, expect, it } from 'vitest';
import { hasValidScribeConsent, isValidScribeConsent, type ScribeConsentRow } from './scribe-consent';

const recording = {
  id: 'rec-1',
  appointment_id: 'appt-1',
  doctor_id: 'doc-1',
  patient_id: 'pat-1',
};

const consent: ScribeConsentRow = {
  recording_id: 'rec-1',
  appointment_id: 'appt-1',
  doctor_id: 'doc-1',
  patient_id: 'pat-1',
  informed_patient: true,
  verbal_consent: true,
};

describe('isValidScribeConsent', () => {
  it('accepts consent recorded for this recording with both confirmations', () => {
    expect(isValidScribeConsent(consent, recording)).toBe(true);
  });

  it('rejects a missing consent row', () => {
    expect(isValidScribeConsent(null, recording)).toBe(false);
    expect(isValidScribeConsent(undefined, recording)).toBe(false);
  });

  it('rejects consent without both confirmations', () => {
    expect(isValidScribeConsent({ ...consent, informed_patient: false }, recording)).toBe(false);
    expect(isValidScribeConsent({ ...consent, verbal_consent: false }, recording)).toBe(false);
  });

  it('rejects consent recorded for another recording, appointment, doctor or patient', () => {
    expect(isValidScribeConsent({ ...consent, recording_id: 'rec-2' }, recording)).toBe(false);
    expect(isValidScribeConsent({ ...consent, recording_id: null }, recording)).toBe(false);
    expect(isValidScribeConsent({ ...consent, appointment_id: 'appt-2' }, recording)).toBe(false);
    expect(isValidScribeConsent({ ...consent, doctor_id: 'doc-2' }, recording)).toBe(false);
    expect(isValidScribeConsent({ ...consent, patient_id: 'pat-2' }, recording)).toBe(false);
  });
});

describe('hasValidScribeConsent', () => {
  it('is true when any consent row is valid', () => {
    expect(hasValidScribeConsent([{ ...consent, verbal_consent: false }, consent], recording)).toBe(true);
  });

  it('is false for no rows or only invalid rows', () => {
    expect(hasValidScribeConsent([], recording)).toBe(false);
    expect(hasValidScribeConsent(null, recording)).toBe(false);
    expect(hasValidScribeConsent([{ ...consent, informed_patient: false }], recording)).toBe(false);
  });
});
