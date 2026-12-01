// Pure FHIR R4 bundle builder for NABIDH encounter submissions (QA-231). No Deno APIs, so vitest
// can import it.
//
// The identifier systems are CeenAiX naming systems until the NABIDH implementation guide is
// available; swap them here when it is.
export const NABIDH_IDENTIFIER_SYSTEMS = {
  emiratesId: 'https://fhir.ceenaix.com/NamingSystem/uae-emirates-id',
  dhaProfessionalLicence: 'https://fhir.ceenaix.com/NamingSystem/dha-professional-licence',
  dhaFacilityLicence: 'https://fhir.ceenaix.com/NamingSystem/dha-facility-licence',
  nabidhFacilityCode: 'https://fhir.ceenaix.com/NamingSystem/nabidh-facility-code',
  encounter: 'https://fhir.ceenaix.com/NamingSystem/appointment-id',
  consultationNote: 'https://fhir.ceenaix.com/NamingSystem/consultation-note',
} as const;

/** Row returned by public.nabidh_claim_due_submissions(). */
export interface NabidhClaimRow {
  submission_id: string;
  facility_id: string;
  appointment_id: string;
  attempts: number;
  nabidh_facility_code: string | null;
  facility_name: string | null;
  facility_license_number: string | null;
  patient_id: string;
  patient_emirates_id: string | null;
  patient_full_name: string | null;
  patient_first_name: string | null;
  patient_last_name: string | null;
  patient_date_of_birth: string | null;
  patient_gender: string | null;
  doctor_id: string;
  doctor_full_name: string | null;
  doctor_license_number: string | null;
  appointment_type: string | null;
  scheduled_at: string;
  duration_minutes: number | null;
  encounter_closed_at: string;
  chief_complaint: string | null;
  note_subjective: string | null;
  note_objective: string | null;
  note_assessment: string | null;
  note_plan: string | null;
}

export type NabidhPayloadErrorCode =
  | 'invalid_emirates_id'
  | 'missing_patient_name'
  | 'missing_doctor_licence'
  | 'missing_facility_licence'
  | 'missing_facility_code';

export class NabidhPayloadError extends Error {
  readonly code: NabidhPayloadErrorCode;

  constructor(code: NabidhPayloadErrorCode, message: string) {
    super(message);
    this.name = 'NabidhPayloadError';
    this.code = code;
  }
}

type FhirResource = { resourceType: string } & Record<string, unknown>;

export interface FhirBundleEntry {
  fullUrl: string;
  resource: FhirResource;
  request: { method: 'PUT'; url: string };
}

export interface FhirBundle {
  resourceType: 'Bundle';
  id: string;
  type: 'transaction';
  timestamp: string;
  entry: FhirBundleEntry[];
}

const clean = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

/** 784-YYYY-NNNNNNN-C, from any spacing or dashes; null when it is not a UAE Emirates ID. */
export const normalizeEmiratesId = (value: string | null | undefined): string | null => {
  const digits = (value ?? '').replace(/[\s-]/g, '');
  if (!/^784\d{12}$/.test(digits)) return null;
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7, 14)}-${digits.slice(14)}`;
};

export const toFhirGender = (value: string | null | undefined): 'male' | 'female' | 'other' | 'unknown' => {
  const normalized = (value ?? '').trim().toLowerCase();
  if (normalized === 'male' || normalized === 'm') return 'male';
  if (normalized === 'female' || normalized === 'f') return 'female';
  if (normalized === 'other') return 'other';
  return 'unknown';
};

const escapeXhtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const narrative = (text: string) => ({
  status: 'generated',
  div: `<div xmlns="http://www.w3.org/1999/xhtml">${escapeXhtml(text)}</div>`,
});

const conditionalUrl = (resourceType: string, system: string, value: string) =>
  `${resourceType}?identifier=${encodeURIComponent(`${system}|${value}`)}`;

const encounterEnd = (row: NabidhClaimRow): string => {
  const start = new Date(row.scheduled_at).getTime();
  const closed = new Date(row.encounter_closed_at).getTime();
  if (Number.isFinite(closed) && closed >= start) return new Date(closed).toISOString();
  return new Date(start + Math.max(row.duration_minutes ?? 30, 1) * 60_000).toISOString();
};

/**
 * Patient, Practitioner, Organization and Encounter (plus a consultation-note Composition when the
 * doctor wrote one) as one FHIR transaction. Every entry is a conditional PUT on a stable
 * identifier, so sending the same encounter twice updates it instead of duplicating it.
 */
export const buildNabidhBundle = (row: NabidhClaimRow, now: Date = new Date()): FhirBundle => {
  const emiratesId = normalizeEmiratesId(row.patient_emirates_id);
  if (!emiratesId) {
    throw new NabidhPayloadError('invalid_emirates_id', 'The patient Emirates ID is not a valid UAE Emirates ID.');
  }
  const patientName = clean(row.patient_full_name);
  if (!patientName) {
    throw new NabidhPayloadError('missing_patient_name', 'The patient name is missing.');
  }
  const doctorLicence = clean(row.doctor_license_number);
  if (!doctorLicence) {
    throw new NabidhPayloadError('missing_doctor_licence', "The doctor's DHA licence number is missing.");
  }
  const facilityLicence = clean(row.facility_license_number);
  if (!facilityLicence) {
    throw new NabidhPayloadError('missing_facility_licence', 'The DHA facility licence number is missing.');
  }
  const facilityCode = clean(row.nabidh_facility_code);
  if (!facilityCode) {
    throw new NabidhPayloadError('missing_facility_code', 'The NABIDH facility code is missing.');
  }

  const S = NABIDH_IDENTIFIER_SYSTEMS;
  const patientRef = `urn:uuid:${row.patient_id}`;
  const doctorRef = `urn:uuid:${row.doctor_id}`;
  const facilityRef = `urn:uuid:${row.facility_id}`;
  const encounterRef = `urn:uuid:${row.appointment_id}`;

  const firstName = clean(row.patient_first_name);
  const lastName = clean(row.patient_last_name);
  const birthDate = clean(row.patient_date_of_birth);
  const patient: FhirResource = {
    resourceType: 'Patient',
    identifier: [{ use: 'official', system: S.emiratesId, value: emiratesId }],
    name: [{
      use: 'official',
      text: patientName,
      ...(lastName ? { family: lastName } : {}),
      ...(firstName ? { given: [firstName] } : {}),
    }],
    gender: toFhirGender(row.patient_gender),
    ...(birthDate ? { birthDate } : {}),
  };

  const doctorName = clean(row.doctor_full_name);
  const practitioner: FhirResource = {
    resourceType: 'Practitioner',
    identifier: [{ use: 'official', system: S.dhaProfessionalLicence, value: doctorLicence }],
    ...(doctorName ? { name: [{ text: doctorName }] } : {}),
  };

  const facilityName = clean(row.facility_name);
  const organization: FhirResource = {
    resourceType: 'Organization',
    identifier: [
      { use: 'official', system: S.dhaFacilityLicence, value: facilityLicence },
      { use: 'secondary', system: S.nabidhFacilityCode, value: facilityCode },
    ],
    active: true,
    ...(facilityName ? { name: facilityName } : {}),
  };

  const isVirtual = row.appointment_type === 'virtual';
  const chiefComplaint = clean(row.chief_complaint);
  const encounter: FhirResource = {
    resourceType: 'Encounter',
    identifier: [{ use: 'official', system: S.encounter, value: row.appointment_id }],
    status: 'finished',
    class: {
      system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
      code: isVirtual ? 'VR' : 'AMB',
      display: isVirtual ? 'virtual' : 'ambulatory',
    },
    subject: { reference: patientRef },
    participant: [{ individual: { reference: doctorRef } }],
    period: { start: new Date(row.scheduled_at).toISOString(), end: encounterEnd(row) },
    serviceProvider: { reference: facilityRef },
    ...(chiefComplaint ? { reasonCode: [{ text: chiefComplaint }] } : {}),
  };

  const entries: FhirBundleEntry[] = [
    { fullUrl: patientRef, resource: patient, request: { method: 'PUT', url: conditionalUrl('Patient', S.emiratesId, emiratesId) } },
    { fullUrl: doctorRef, resource: practitioner, request: { method: 'PUT', url: conditionalUrl('Practitioner', S.dhaProfessionalLicence, doctorLicence) } },
    { fullUrl: facilityRef, resource: organization, request: { method: 'PUT', url: conditionalUrl('Organization', S.nabidhFacilityCode, facilityCode) } },
    { fullUrl: encounterRef, resource: encounter, request: { method: 'PUT', url: conditionalUrl('Encounter', S.encounter, row.appointment_id) } },
  ];

  const noteParts: [string, string | null][] = [
    ['Subjective', clean(row.note_subjective)],
    ['Objective', clean(row.note_objective)],
    ['Assessment', clean(row.note_assessment)],
    ['Plan', clean(row.note_plan)],
  ];
  const sections = noteParts.flatMap(([title, text]) => (text ? [{ title, text: narrative(text) }] : []));

  if (sections.length > 0) {
    entries.push({
      fullUrl: `urn:uuid:${row.submission_id}`,
      resource: {
        resourceType: 'Composition',
        identifier: { system: S.consultationNote, value: row.appointment_id },
        status: 'final',
        type: { coding: [{ system: 'http://loinc.org', code: '11488-4', display: 'Consult note' }] },
        subject: { reference: patientRef },
        encounter: { reference: encounterRef },
        date: encounterEnd(row),
        author: [{ reference: doctorRef }],
        title: 'Consultation note',
        section: sections,
      },
      request: { method: 'PUT', url: conditionalUrl('Composition', S.consultationNote, row.appointment_id) },
    });
  }

  return {
    resourceType: 'Bundle',
    id: row.submission_id,
    type: 'transaction',
    timestamp: now.toISOString(),
    entry: entries,
  };
};
