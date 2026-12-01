import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * QA-192 / CLN-03, CLN-04: walk-in patients are found by their full Emirates ID only (exact match,
 * no name, mobile or partial search). The database logs and rate-limits every lookup
 * (clinic_lookup_patient_by_emirates_id, 20261201000003).
 */

/** Digits of a typed Emirates ID when it is a full 15-digit ID starting with 784, else null. */
export const normalizeEmiratesId = (value: string): string | null => {
  const digits = value.replace(/[\s-]/g, '');
  return /^784\d{12}$/.test(digits) ? digits : null;
};

/** 784XXXXXXXXXXXX -> 784-XXXX-XXXXXXX-X (as printed on the card); partial input is kept as typed. */
export const formatEmiratesId = (value: string): string => {
  const digits = value.replace(/\D/g, '').slice(0, 15);
  const parts = [digits.slice(0, 3), digits.slice(3, 7), digits.slice(7, 14), digits.slice(14, 15)].filter(Boolean);
  return parts.join('-');
};

export type WalkInLookupOutcome = 'matched' | 'no_match' | 'invalid' | 'ambiguous' | 'rate_limited';

export interface WalkInMatch {
  patientId: string;
  fullName: string;
  /** Only the year is shown (masked date of birth). */
  birthYear: number | null;
  isProvisional: boolean;
  emiratesIdVerified: boolean;
  hasRecordConsent: boolean;
}

export type WalkInLookupResult = { outcome: Exclude<WalkInLookupOutcome, 'matched'> } | { outcome: 'matched'; patient: WalkInMatch };

interface LookupRow {
  outcome: WalkInLookupOutcome;
  patient_id: string | null;
  full_name: string | null;
  birth_year: number | null;
  is_provisional: boolean | null;
  emirates_id_verified: boolean | null;
  has_record_consent: boolean | null;
}

export const lookupPatientByEmiratesId = async (client: SupabaseClient, emiratesId: string): Promise<WalkInLookupResult> => {
  const { data, error } = await client.rpc('clinic_lookup_patient_by_emirates_id', { p_emirates_id: emiratesId });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as LookupRow | null | undefined;
  if (!row) return { outcome: 'no_match' };
  if (row.outcome !== 'matched' || !row.patient_id) {
    return { outcome: row.outcome === 'matched' ? 'no_match' : row.outcome };
  }
  return {
    outcome: 'matched',
    patient: {
      patientId: row.patient_id,
      fullName: row.full_name ?? '',
      birthYear: row.birth_year,
      isProvisional: Boolean(row.is_provisional),
      emiratesIdVerified: Boolean(row.emirates_id_verified),
      hasRecordConsent: Boolean(row.has_record_consent),
    },
  };
};

export interface WalkInRegistration {
  emiratesId: string;
  fullName: string;
  /** YYYY-MM-DD, optional */
  dateOfBirth: string;
  /** Contact only, optional (never used to find the patient) */
  phone: string;
}

export class WalkInError extends Error {
  constructor(
    message: string,
    readonly code: string | undefined
  ) {
    super(message);
  }
}

interface FunctionErrorPayload {
  error?: string;
  code?: string;
}

interface FunctionErrorWithContext {
  context?: { json?: () => Promise<unknown> };
}

export const registerWalkInPatient = async (client: SupabaseClient, input: WalkInRegistration): Promise<WalkInMatch> => {
  const { data, error } = await client.functions.invoke('clinic-walk-in-patient', {
    body: {
      emirates_id: input.emiratesId,
      full_name: input.fullName.trim(),
      date_of_birth: input.dateOfBirth || null,
      phone: input.phone.trim() || null,
    },
  });
  if (error) {
    let payload: FunctionErrorPayload | null = null;
    try {
      payload = ((await (error as FunctionErrorWithContext).context?.json?.()) ?? null) as FunctionErrorPayload | null;
    } catch {
      payload = null;
    }
    throw new WalkInError(payload?.error ?? error.message, payload?.code);
  }
  const body = data as { success?: boolean; patient_id?: string; full_name?: string; birth_year?: number | null; error?: string; code?: string };
  if (!body?.success || !body.patient_id) {
    throw new WalkInError(body?.error ?? 'Could not register the patient', body?.code);
  }
  return {
    patientId: body.patient_id,
    fullName: body.full_name ?? input.fullName.trim(),
    birthYear: body.birth_year ?? null,
    isProvisional: true,
    emiratesIdVerified: false,
    hasRecordConsent: false,
  };
};

/** Message key under clinic.walkIn.errors for a failed registration. */
export const walkInErrorKey = (err: unknown): string => {
  switch ((err as { code?: string } | null)?.code) {
    case '23505':
      return 'exists';
    case '22023':
      return 'invalid';
    case '42501':
      return 'notAllowed';
    case 'PT429':
      return 'rateLimited';
    default:
      return 'generic';
  }
};

export interface RecordConsentRequest {
  consentId: string;
  status: 'pending' | 'approved' | 'declined' | 'revoked';
  /** One-time code for the patient to scan or type (null when access is already approved). */
  receptionCode: string | null;
  receptionCodeExpiresAt: string | null;
}

export const requestRecordConsent = async (client: SupabaseClient, patientId: string): Promise<RecordConsentRequest> => {
  const { data, error } = await client.rpc('clinic_request_record_consent', { p_patient_id: patientId });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as {
    consent_id: string;
    status: RecordConsentRequest['status'];
    reception_code: string | null;
    reception_code_expires_at: string | null;
  };
  return {
    consentId: row.consent_id,
    status: row.status,
    receptionCode: row.reception_code,
    receptionCodeExpiresAt: row.reception_code_expires_at,
  };
};

/** Link encoded in the reception QR code; the patient app opens it and approves. */
export const consentApprovalUrl = (origin: string, code: string) =>
  `${origin.replace(/\/$/, '')}/patient/clinic-access?code=${encodeURIComponent(code)}`;
