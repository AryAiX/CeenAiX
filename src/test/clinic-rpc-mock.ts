import type { Mock } from 'vitest';

export interface PatientFixture {
  user_id: string;
  full_name: string | null;
  phone?: string | null;
  email?: string | null;
  date_of_birth?: string | null;
  emirates_id?: string | null;
}

/**
 * QA-208: the clinic pages read patients through clinic_patient_profiles / clinic_search_patients.
 * This answers those two functions from the test's current patient list; every other database
 * function returns the test's current result (a value, or a promise the test resolves itself).
 * CLN-05: get_appointment_price_quote answers AED 300 (clinic fee), or the SERVICE_QUOTE_PRICE when
 * a service is chosen.
 * CLN-03/04: clinic_lookup_patient_by_emirates_id matches the fixture's emirates_id exactly, and
 * clinic_request_record_consent hands back RECEPTION_CODE.
 */
export const CLINIC_FEE_QUOTE = 300;
export const SERVICE_QUOTE_PRICE = 450;
export const RECEPTION_CODE = 'AB12CD34';

export const installClinicRpc = (
  rpc: Mock,
  getPatients: () => PatientFixture[],
  getResult: () => unknown
) => {
  rpc.mockImplementation((name: string, args: Record<string, unknown> = {}) => {
    if (name === 'clinic_patient_profiles') {
      const ids = (args.p_patient_ids as string[]) ?? [];
      return Promise.resolve({ data: getPatients().filter((p) => ids.includes(p.user_id)), error: null });
    }
    if (name === 'clinic_search_patients') {
      const query = String(args.p_query ?? '').toLowerCase();
      return Promise.resolve({
        data: getPatients().filter((p) => (p.full_name ?? '').toLowerCase().includes(query)),
        error: null,
      });
    }
    if (name === 'clinic_lookup_patient_by_emirates_id') {
      const digits = String(args.p_emirates_id ?? '').replace(/[\s-]/g, '');
      if (!/^784\d{12}$/.test(digits)) {
        return Promise.resolve({ data: [{ outcome: 'invalid' }], error: null });
      }
      const match = getPatients().find((p) => (p.emirates_id ?? '').replace(/[\s-]/g, '') === digits);
      return Promise.resolve({
        data: [
          match
            ? {
                outcome: 'matched',
                patient_id: match.user_id,
                full_name: match.full_name,
                birth_year: match.date_of_birth ? Number(match.date_of_birth.slice(0, 4)) : null,
                is_provisional: false,
                emirates_id_verified: true,
                has_record_consent: false,
              }
            : { outcome: 'no_match' },
        ],
        error: null,
      });
    }
    if (name === 'clinic_request_record_consent') {
      return Promise.resolve({
        data: [
          {
            consent_id: 'consent-1',
            status: 'pending',
            reception_code: RECEPTION_CODE,
            reception_code_expires_at: '2026-11-23T08:15:00Z',
          },
        ],
        error: null,
      });
    }
    if (name === 'get_appointment_price_quote') {
      const withService = Boolean(args.p_service_id);
      return Promise.resolve({
        data: [
          {
            facility_id: 'facility-1',
            amount: withService ? SERVICE_QUOTE_PRICE : CLINIC_FEE_QUOTE,
            currency: 'AED',
            source: withService ? 'facility_service' : 'clinic_fee',
          },
        ],
        error: null,
      });
    }
    const result = getResult();
    return result instanceof Promise ? result : Promise.resolve(result);
  });
};
