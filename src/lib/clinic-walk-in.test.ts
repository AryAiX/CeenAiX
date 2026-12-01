import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  consentApprovalUrl,
  formatEmiratesId,
  lookupPatientByEmiratesId,
  normalizeEmiratesId,
  registerWalkInPatient,
  walkInErrorKey,
  WalkInError,
} from './clinic-walk-in';

describe('Emirates ID input (CLN-03)', () => {
  it('accepts only a full 15-digit ID starting with 784', () => {
    expect(normalizeEmiratesId('784-1990-1234567-1')).toBe('784199012345671');
    expect(normalizeEmiratesId(' 784 1990 1234567 1 ')).toBe('784199012345671');
    expect(normalizeEmiratesId('784-1990-12')).toBeNull();
    expect(normalizeEmiratesId('+971500000000')).toBeNull();
    expect(normalizeEmiratesId('Test Patient')).toBeNull();
  });

  it('formats as 784-XXXX-XXXXXXX-X while typing', () => {
    expect(formatEmiratesId('784199012345671')).toBe('784-1990-1234567-1');
    expect(formatEmiratesId('7841990')).toBe('784-1990');
  });
});

describe('lookupPatientByEmiratesId', () => {
  it('maps a match and treats a match without a patient as no match', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({
      data: [
        {
          outcome: 'matched',
          patient_id: 'p1',
          full_name: 'Amna',
          birth_year: 1990,
          is_provisional: true,
          emirates_id_verified: false,
          has_record_consent: false,
        },
      ],
      error: null,
    });
    const client = { rpc } as unknown as SupabaseClient;
    await expect(lookupPatientByEmiratesId(client, '784199012345671')).resolves.toEqual({
      outcome: 'matched',
      patient: {
        patientId: 'p1',
        fullName: 'Amna',
        birthYear: 1990,
        isProvisional: true,
        emiratesIdVerified: false,
        hasRecordConsent: false,
      },
    });
    rpc.mockResolvedValueOnce({ data: [{ outcome: 'matched', patient_id: null }], error: null });
    await expect(lookupPatientByEmiratesId(client, '784199012345671')).resolves.toEqual({ outcome: 'no_match' });
  });
});

describe('registerWalkInPatient (CLN-04)', () => {
  it('reads the error code from the Edge Function response', async () => {
    const invoke = vi.fn().mockResolvedValue({
      data: null,
      error: { message: 'Edge Function returned a non-2xx status code', context: { json: () => Promise.resolve({ error: 'exists', code: '23505' }) } },
    });
    const client = { functions: { invoke } } as unknown as SupabaseClient;
    const failure = registerWalkInPatient(client, { emiratesId: '784199012345671', fullName: ' Amna ', dateOfBirth: '', phone: '' });
    await expect(failure).rejects.toBeInstanceOf(WalkInError);
    await expect(failure).rejects.toMatchObject({ code: '23505' });
    expect(invoke).toHaveBeenCalledWith('clinic-walk-in-patient', {
      body: { emirates_id: '784199012345671', full_name: 'Amna', date_of_birth: null, phone: null },
    });
  });

  it('maps error codes to messages', () => {
    expect(walkInErrorKey(new WalkInError('x', '23505'))).toBe('exists');
    expect(walkInErrorKey(new WalkInError('x', 'PT429'))).toBe('rateLimited');
    expect(walkInErrorKey(new WalkInError('x', '42501'))).toBe('notAllowed');
    expect(walkInErrorKey(new Error('x'))).toBe('generic');
  });
});

it('builds the reception QR link to the patient consent page', () => {
  expect(consentApprovalUrl('https://app.ceenaix.com/', 'AB12CD34')).toBe(
    'https://app.ceenaix.com/patient/clinic-access?code=AB12CD34'
  );
});
