import { describe, expect, it } from 'vitest';
import {
  buildNabidhBundle,
  NABIDH_IDENTIFIER_SYSTEMS,
  NabidhPayloadError,
  normalizeEmiratesId,
  toFhirGender,
  type NabidhClaimRow,
} from './nabidh-fhir';

const ROW: NabidhClaimRow = {
  submission_id: '11111111-1111-4111-8111-111111111111',
  facility_id: '22222222-2222-4222-8222-222222222222',
  appointment_id: '33333333-3333-4333-8333-333333333333',
  attempts: 0,
  nabidh_facility_code: 'CLINIC-A',
  facility_name: 'Clinic A',
  facility_license_number: 'DHA-F-123',
  patient_id: '44444444-4444-4444-8444-444444444444',
  patient_emirates_id: '784 1990 1234567 1',
  patient_full_name: 'Aisha Khan',
  patient_first_name: 'Aisha',
  patient_last_name: 'Khan',
  patient_date_of_birth: '1990-01-01',
  patient_gender: 'Female',
  doctor_id: '55555555-5555-4555-8555-555555555555',
  doctor_full_name: 'Dr Omar Saleh',
  doctor_license_number: 'DHA-P-0001',
  appointment_type: 'in_person',
  scheduled_at: '2026-11-30T09:00:00Z',
  duration_minutes: 30,
  encounter_closed_at: '2026-11-30T09:25:00Z',
  chief_complaint: 'Cough',
  note_subjective: 'Cough for 3 days <worse at night>',
  note_objective: null,
  note_assessment: 'Viral URTI',
  note_plan: '  ',
};

const NOW = new Date('2026-11-30T10:00:00Z');

const resource = (bundle: ReturnType<typeof buildNabidhBundle>, type: string) =>
  bundle.entry.find((entry) => entry.resource.resourceType === type);

describe('normalizeEmiratesId', () => {
  it('formats a 15-digit UAE ID starting with 784', () => {
    expect(normalizeEmiratesId('784199012345671')).toBe('784-1990-1234567-1');
    expect(normalizeEmiratesId('784-1990-1234567-1')).toBe('784-1990-1234567-1');
  });

  it('refuses anything else', () => {
    for (const value of [null, '', '123-1990-1234567-1', '78419901234567', '784-1990-1234567-12', 'abc']) {
      expect(normalizeEmiratesId(value)).toBeNull();
    }
  });
});

describe('toFhirGender', () => {
  it('maps the profile text to FHIR administrative gender', () => {
    expect(toFhirGender('Male')).toBe('male');
    expect(toFhirGender('f')).toBe('female');
    expect(toFhirGender('other')).toBe('other');
    expect(toFhirGender(null)).toBe('unknown');
    expect(toFhirGender('prefer not to say')).toBe('unknown');
  });
});

describe('buildNabidhBundle (QA-231)', () => {
  it('builds a FHIR R4 transaction with Patient, Practitioner, Organization, Encounter and the note', () => {
    const bundle = buildNabidhBundle(ROW, NOW);
    expect(bundle).toMatchObject({ resourceType: 'Bundle', id: ROW.submission_id, type: 'transaction', timestamp: NOW.toISOString() });
    expect(bundle.entry.map((entry) => entry.resource.resourceType)).toEqual([
      'Patient', 'Practitioner', 'Organization', 'Encounter', 'Composition',
    ]);
    expect(bundle.entry.every((entry) => entry.request.method === 'PUT' && entry.fullUrl.startsWith('urn:uuid:'))).toBe(true);
  });

  it('identifies the patient by Emirates ID', () => {
    const patient = resource(buildNabidhBundle(ROW, NOW), 'Patient');
    expect(patient?.resource).toEqual({
      resourceType: 'Patient',
      identifier: [{ use: 'official', system: NABIDH_IDENTIFIER_SYSTEMS.emiratesId, value: '784-1990-1234567-1' }],
      name: [{ use: 'official', text: 'Aisha Khan', family: 'Khan', given: ['Aisha'] }],
      gender: 'female',
      birthDate: '1990-01-01',
    });
    expect(patient?.request.url).toBe(
      `Patient?identifier=${encodeURIComponent(`${NABIDH_IDENTIFIER_SYSTEMS.emiratesId}|784-1990-1234567-1`)}`
    );
  });

  it('names the doctor by DHA licence and the clinic by facility licence and NABIDH code', () => {
    const bundle = buildNabidhBundle(ROW, NOW);
    expect(resource(bundle, 'Practitioner')?.resource.identifier).toEqual([
      { use: 'official', system: NABIDH_IDENTIFIER_SYSTEMS.dhaProfessionalLicence, value: 'DHA-P-0001' },
    ]);
    expect(resource(bundle, 'Organization')?.resource).toMatchObject({
      name: 'Clinic A',
      identifier: [
        { system: NABIDH_IDENTIFIER_SYSTEMS.dhaFacilityLicence, value: 'DHA-F-123' },
        { system: NABIDH_IDENTIFIER_SYSTEMS.nabidhFacilityCode, value: 'CLINIC-A' },
      ],
    });
  });

  it('builds a finished ambulatory Encounter keyed by the appointment, with references and period', () => {
    const encounter = resource(buildNabidhBundle(ROW, NOW), 'Encounter');
    expect(encounter?.resource).toMatchObject({
      identifier: [{ system: NABIDH_IDENTIFIER_SYSTEMS.encounter, value: ROW.appointment_id }],
      status: 'finished',
      class: { code: 'AMB' },
      subject: { reference: `urn:uuid:${ROW.patient_id}` },
      participant: [{ individual: { reference: `urn:uuid:${ROW.doctor_id}` } }],
      serviceProvider: { reference: `urn:uuid:${ROW.facility_id}` },
      period: { start: '2026-11-30T09:00:00.000Z', end: '2026-11-30T09:25:00.000Z' },
      reasonCode: [{ text: 'Cough' }],
    });
    expect(encounter?.request.url).toContain('Encounter?identifier=');
  });

  it('uses the virtual class and the booked length when the visit closed before its start time', () => {
    const encounter = resource(
      buildNabidhBundle({ ...ROW, appointment_type: 'virtual', encounter_closed_at: '2026-11-30T08:00:00Z' }, NOW),
      'Encounter'
    );
    expect(encounter?.resource).toMatchObject({
      class: { code: 'VR' },
      period: { start: '2026-11-30T09:00:00.000Z', end: '2026-11-30T09:30:00.000Z' },
    });
  });

  it('puts only the written note sections in the Composition, escaped', () => {
    const composition = resource(buildNabidhBundle(ROW, NOW), 'Composition')?.resource as unknown as {
      section: { title: string; text: { div: string } }[];
    };
    expect(composition.section.map((section) => section.title)).toEqual(['Subjective', 'Assessment']);
    expect(composition.section[0].text.div).toBe(
      '<div xmlns="http://www.w3.org/1999/xhtml">Cough for 3 days &lt;worse at night&gt;</div>'
    );
  });

  it('leaves out the Composition and optional fields when there is nothing to send', () => {
    const bundle = buildNabidhBundle(
      { ...ROW, note_subjective: null, note_assessment: null, chief_complaint: null, patient_date_of_birth: null, patient_first_name: null },
      NOW
    );
    expect(resource(bundle, 'Composition')).toBeUndefined();
    expect(resource(bundle, 'Encounter')?.resource).not.toHaveProperty('reasonCode');
    expect(resource(bundle, 'Patient')?.resource).not.toHaveProperty('birthDate');
    expect(resource(bundle, 'Patient')?.resource.name).toEqual([{ use: 'official', text: 'Aisha Khan', family: 'Khan' }]);
  });

  it.each([
    [{ patient_emirates_id: '12345' }, 'invalid_emirates_id'],
    [{ patient_emirates_id: null }, 'invalid_emirates_id'],
    [{ patient_full_name: ' ' }, 'missing_patient_name'],
    [{ doctor_license_number: null }, 'missing_doctor_licence'],
    [{ facility_license_number: '' }, 'missing_facility_licence'],
    [{ nabidh_facility_code: null }, 'missing_facility_code'],
  ] as const)('refuses an incomplete record (%o)', (patch, code) => {
    expect(() => buildNabidhBundle({ ...ROW, ...patch }, NOW)).toThrow(NabidhPayloadError);
    try {
      buildNabidhBundle({ ...ROW, ...patch }, NOW);
    } catch (error) {
      expect((error as NabidhPayloadError).code).toBe(code);
    }
  });
});
