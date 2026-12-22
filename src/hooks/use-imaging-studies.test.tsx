import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../lib/supabase';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';
import { markDoctorImagingStudyReviewed, useImagingStudies } from './use-imaging-studies';

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
}));

const fromMock = vi.mocked(supabase.from);
const rpcMock = vi.mocked(supabase.rpc);

const releasedRow = {
  id: 'study-1',
  accession: 'IMG-0001',
  patient_id: 'patient-1',
  doctor_id: 'doctor-1',
  patient_name: 'Patient One',
  doctor_name: 'Dr One',
  clinic_name: 'CeenAiX',
  modality: 'MRI',
  study_name: 'MRI Brain',
  priority: 'Routine',
  status: 'released',
  room: null,
  scheduled_at: '2026-07-19T10:00:00Z',
  released_at: '2026-07-19T11:00:00Z',
  reviewed_at: null,
  findings: 'No acute abnormality.',
  impression: 'Normal MRI.',
  recommendations: null,
  report_status: 'final',
  alerts: null,
  is_deleted: false,
};

const scheduledRow = {
  ...releasedRow,
  id: 'study-2',
  accession: 'IMG-0002',
  status: 'scheduled',
  released_at: null,
  findings: null,
  impression: null,
  report_status: null,
  alerts: [],
};

const releasedRecord = {
  id: 'study-1',
  accession: 'IMG-0001',
  patientId: 'patient-1',
  doctorId: 'doctor-1',
  patientName: 'Patient One',
  doctorName: 'Dr One',
  clinicName: 'CeenAiX',
  modality: 'MRI',
  studyName: 'MRI Brain',
  priority: 'Routine',
  status: 'released',
  room: null,
  scheduledAt: '2026-07-19T10:00:00Z',
  releasedAt: '2026-07-19T11:00:00Z',
  reviewedAt: null,
  findings: 'No acute abnormality.',
  impression: 'Normal MRI.',
  recommendations: null,
  reportStatus: 'final',
  alerts: [],
  isDeleted: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  rpcMock.mockResolvedValue({ data: null, error: null, count: null, status: 200, statusText: 'OK' });
});

describe('useImagingStudies', () => {
  it('returns an empty list without a user id', async () => {
    const { result } = renderHook(() => useImagingStudies(null, 'patient'));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.data).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('loads patient imaging studies through patient_list_imaging_studies, never the table (QA-572)', async () => {
    rpcMock.mockResolvedValueOnce({
      data: [releasedRow, { ...scheduledRow }],
      error: null,
      count: null,
      status: 200,
      statusText: 'OK',
    } as never);

    const { result } = renderHook(() => useImagingStudies('patient-1', 'patient'));

    await waitFor(() => {
      expect(result.current.data).toHaveLength(2);
    });

    expect(rpcMock).toHaveBeenCalledWith('patient_list_imaging_studies');
    expect(fromMock).not.toHaveBeenCalled();
    expect(result.current.data?.[0]).toEqual(releasedRecord);
    expect(result.current.data?.[1]).toMatchObject({
      id: 'study-2',
      status: 'scheduled',
      findings: null,
      impression: null,
      alerts: [],
    });
  });

  it('shows the error when patient_list_imaging_studies fails', async () => {
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'permission denied' },
      count: null,
      status: 403,
      statusText: 'Forbidden',
    } as never);

    const { result } = renderHook(() => useImagingStudies('patient-1', 'patient'));

    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('loads doctor imaging studies from the table, scoped to the doctor', async () => {
    const builder = createSupabaseQueryBuilder({ data: [releasedRow], error: null });
    fromMock.mockReturnValue(builder as never);

    const { result } = renderHook(() => useImagingStudies('doctor-1', 'doctor'));

    await waitFor(() => {
      expect(result.current.data).toHaveLength(1);
    });

    expect(fromMock).toHaveBeenCalledWith('lab_portal_imaging_studies');
    expect(builder.eq).toHaveBeenCalledWith('is_deleted', false);
    expect(builder.eq).toHaveBeenCalledWith('doctor_id', 'doctor-1');
    expect(builder.eq).not.toHaveBeenCalledWith('patient_id', expect.anything());
    expect(rpcMock).not.toHaveBeenCalledWith('patient_list_imaging_studies');
    expect(result.current.data).toEqual([releasedRecord]);
  });

  it('marks a doctor imaging study reviewed through the scoped RPC', async () => {
    await markDoctorImagingStudyReviewed('study-1');

    expect(rpcMock).toHaveBeenCalledWith('doctor_review_imaging_study', {
      p_study_id: 'study-1',
    });
  });
});
