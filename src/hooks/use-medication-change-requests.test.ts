import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../lib/supabase';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';
import type { MedicationChangeRequest } from '../types';
import {
  decideMedicationChangeRequest,
  latestMedicationChangeBy,
  submitMedicationChangeRequest,
  useDoctorPatientMedicationChanges,
  usePharmacyMedicationChanges,
} from './use-medication-change-requests';

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
}));

const request = (overrides: Partial<MedicationChangeRequest> = {}): MedicationChangeRequest => ({
  id: 'req-1',
  patient_id: 'patient-1',
  doctor_id: null,
  appointment_id: null,
  source: 'patient',
  change_kind: 'add',
  medication_name: 'Metformin',
  dosage: '500 mg',
  frequency: 'BID',
  duration: null,
  instructions: null,
  prescription_item_id: null,
  patient_reported_medication_id: 'med-1',
  ai_clinical_note_id: null,
  pharmacy_organization_id: null,
  reason: null,
  status: 'pending',
  decided_by: null,
  decided_at: null,
  decision_note: null,
  created_by: 'patient-1',
  created_at: '2026-11-30T10:00:00Z',
  updated_at: '2026-11-30T10:00:00Z',
  is_deleted: false,
  deleted_at: null,
  ...overrides,
});

describe('useMedicationChangeRequests (CLN-12)', () => {
  const fromMock = vi.mocked(supabase.from);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads a patient’s requests and attaches the deciding doctor’s name', async () => {
    const requestsBuilder = createSupabaseQueryBuilder({
      data: [
        request(),
        request({ id: 'req-2', status: 'approved', decided_by: 'doctor-1', decided_at: '2026-11-30T11:00:00Z' }),
      ],
      error: null,
    });
    const profilesBuilder = createSupabaseQueryBuilder({
      data: [{ user_id: 'doctor-1', full_name: 'Dr. Layla Hassan' }],
      error: null,
    });
    fromMock.mockImplementation(((table: string) =>
      table === 'user_profiles' ? profilesBuilder : requestsBuilder) as never);

    const { result } = renderHook(() => useDoctorPatientMedicationChanges('patient-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBeNull();
    expect(fromMock).toHaveBeenCalledWith('medication_change_requests');
    expect(requestsBuilder.eq).toHaveBeenCalledWith('is_deleted', false);
    expect(requestsBuilder.eq).toHaveBeenCalledWith('patient_id', 'patient-1');
    expect(profilesBuilder.in).toHaveBeenCalledWith('user_id', ['doctor-1']);
    expect(result.current.data?.map((item) => item.decided_by_name)).toEqual([null, 'Dr. Layla Hassan']);
  });

  it('does not query without a scope (e.g. before the pharmacy organisation is known)', async () => {
    const { result } = renderHook(() => usePharmacyMedicationChanges(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.data).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('filters pharmacy requests by organisation and source', async () => {
    const builder = createSupabaseQueryBuilder({ data: [], error: null });
    fromMock.mockReturnValue(builder as never);

    const { result } = renderHook(() => usePharmacyMedicationChanges('org-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(builder.eq).toHaveBeenCalledWith('pharmacy_organization_id', 'org-1');
    expect(builder.eq).toHaveBeenCalledWith('source', 'pharmacy');
  });

  it('surfaces a load error', async () => {
    fromMock.mockReturnValue(
      createSupabaseQueryBuilder({ data: null, error: new Error('permission denied') }) as never
    );

    const { result } = renderHook(() => useDoctorPatientMedicationChanges('patient-1'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBe('permission denied');
  });
});

describe('submitMedicationChangeRequest', () => {
  const rpcMock = vi.mocked(supabase.rpc);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls the database function with every argument named', async () => {
    rpcMock.mockResolvedValue({ data: 'req-9', error: null } as never);

    const id = await submitMedicationChangeRequest({
      source: 'pharmacy',
      changeKind: 'modify',
      prescriptionItemId: 'item-1',
      medicationName: 'Amoxicillin',
      reason: 'Substitute 2 x 250 mg',
    });

    expect(id).toBe('req-9');
    expect(rpcMock).toHaveBeenCalledWith('submit_medication_change_request', {
      p_source: 'pharmacy',
      p_change_kind: 'modify',
      p_medication_name: 'Amoxicillin',
      p_patient_id: null,
      p_dosage: null,
      p_frequency: null,
      p_duration: null,
      p_instructions: null,
      p_reason: 'Substitute 2 x 250 mg',
      p_prescription_item_id: 'item-1',
      p_patient_reported_medication_id: null,
      p_ai_clinical_note_id: null,
      p_pharmacy_organization_id: null,
    });
  });

  it('throws the database error', async () => {
    rpcMock.mockResolvedValue({ data: null, error: new Error('Only the pharmacy this prescription is assigned to') } as never);

    await expect(
      submitMedicationChangeRequest({ source: 'pharmacy', changeKind: 'modify', prescriptionItemId: 'item-2' })
    ).rejects.toThrow('Only the pharmacy');
  });
});

describe('decideMedicationChangeRequest', () => {
  const rpcMock = vi.mocked(supabase.rpc);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('refuses to reject without a note and does not call the database', async () => {
    await expect(decideMedicationChangeRequest('req-1', 'rejected', '   ')).rejects.toThrow('A note is required');
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('approves with a trimmed note', async () => {
    rpcMock.mockResolvedValue({ data: request({ status: 'approved' }), error: null } as never);

    const result = await decideMedicationChangeRequest('req-1', 'approved', '  ok  ');

    expect(result.status).toBe('approved');
    expect(rpcMock).toHaveBeenCalledWith('decide_medication_change_request', {
      p_request_id: 'req-1',
      p_decision: 'approved',
      p_note: 'ok',
    });
  });
});

describe('latestMedicationChangeBy', () => {
  it('keeps the newest request per key, case-insensitive for names', () => {
    const map = latestMedicationChangeBy(
      [
        request({ id: 'old', medication_name: 'Metformin', created_at: '2026-11-29T10:00:00Z' }),
        request({ id: 'new', medication_name: 'metformin ', created_at: '2026-11-30T10:00:00Z' }),
      ],
      'medication_name'
    );
    expect(map.get('metformin')?.id).toBe('new');
  });
});
