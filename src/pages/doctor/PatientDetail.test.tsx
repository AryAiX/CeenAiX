import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { useDoctorPatientDetail } from '../../hooks';
import type { DoctorPatientDetailData } from '../../hooks/use-doctor-patient-detail';
import { useAuth } from '../../lib/auth-context';
import type { UserProfile } from '../../types';
import { DoctorPatientDetail } from './PatientDetail';

vi.mock('../../hooks', () => ({ useDoctorPatientDetail: vi.fn() }));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn() } }));
vi.mock('./DoctorBookVisitDialog', () => ({
  default: ({ patientId, patientName, onBooked }: { patientId: string; patientName: string; onBooked: (message: string) => void }) => (
    <div role="dialog" aria-label={`Book for ${patientName}`}>
      <span>{patientId}</span>
      <button type="button" onClick={() => onBooked('Booked Dec 27 at 10:30 for Demo Patient. They have been notified.')}>
        stub book
      </button>
    </div>
  ),
}));
vi.mock('../../components/medication-change/MedicationChangeQueue', () => ({
  MedicationChangeQueue: ({ patientId }: { patientId: string }) => (
    <div data-testid="medication-change-queue">{patientId}</div>
  ),
}));

const emptyData = (patientProfile: UserProfile | null): DoctorPatientDetailData => ({
  patientProfile,
  patientExtensionProfile: null,
  appointments: [],
  medicalConditions: [],
  allergies: [],
  vaccinations: [],
  prescriptions: [],
  labOrders: [],
  canonicalUpdates: [],
  reportedMedications: [],
});

const renderPage = (data: DoctorPatientDetailData | null, error: string | null = null) => {
  vi.mocked(useAuth).mockReturnValue({ user: { id: 'doctor-1' } } as never);
  vi.mocked(useDoctorPatientDetail).mockReturnValue({ data, loading: false, error, refetch: vi.fn() } as never);
  return render(
    <MemoryRouter initialEntries={['/doctor/patients/patient-1']}>
      <Routes>
        <Route path="/doctor/patients/:patientId" element={<DoctorPatientDetail />} />
      </Routes>
    </MemoryRouter>
  );
};

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('DoctorPatientDetail access states (QA-132)', () => {
  it('shows "not available" instead of an empty chart when the profile cannot be read', () => {
    renderPage(emptyData(null));
    expect(screen.getByText(i18n.t('doctor.patientDetail.noAccessTitle'))).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('doctor.patientDetail.createPrescription'))).not.toBeInTheDocument();
    expect(screen.queryByText(i18n.t('doctor.patientDetail.createLabOrder'))).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: i18n.t('doctor.imaging.actionBackPatients') })).toBeInTheDocument();
  });

  it('shows the Arabic message in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderPage(emptyData(null));
    expect(screen.getByText('سجل المريض غير متاح')).toBeInTheDocument();
  });

  it('keeps the load-error state, with Retry, when the request fails', () => {
    renderPage(null, 'network down');
    expect(screen.getByText(i18n.t('doctor.patientDetail.loadError'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: i18n.t('shared.retry') })).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('doctor.patientDetail.noAccessTitle'))).not.toBeInTheDocument();
  });

  it('renders the workspace when the profile is readable, even with no appointments', () => {
    renderPage(emptyData({ user_id: 'patient-1', full_name: 'Demo Patient' } as UserProfile));
    expect(screen.getAllByText('Demo Patient').length).toBeGreaterThan(0);
    expect(screen.getByText(i18n.t('doctor.patientDetail.createPrescription'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('doctor.patientDetail.noAppointmentsTitle'))).toBeInTheDocument();
  });

  it('shows the medication change approval queue instead of the old "mark reviewed" button (CLN-12)', () => {
    renderPage({
      ...emptyData({ user_id: 'patient-1', full_name: 'Demo Patient' } as UserProfile),
      reportedMedications: [
        {
          id: 'med-1',
          patient_id: 'patient-1',
          source_update_request_id: null,
          medication_name: 'Metformin',
          dosage: null,
          frequency: null,
          duration: null,
          instructions: null,
          review_status: 'pending_review',
          is_current: true,
          is_deleted: false,
          deleted_at: null,
          created_at: '2026-11-30T10:00:00Z',
          updated_at: '2026-11-30T10:00:00Z',
        },
      ],
    });
    expect(screen.getByTestId('medication-change-queue')).toHaveTextContent('patient-1');
    expect(screen.queryByText(i18n.t('doctor.patientDetail.markMedicationReviewed'))).not.toBeInTheDocument();
  });
});

describe('DoctorPatientDetail book a visit (QA-621, B-D03)', () => {
  it('opens booking for this patient and shows the result', () => {
    const refetch = vi.fn();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'doctor-1' } } as never);
    vi.mocked(useDoctorPatientDetail).mockReturnValue({
      data: emptyData({ user_id: 'patient-1', full_name: 'Demo Patient' } as UserProfile),
      loading: false,
      error: null,
      refetch,
    } as never);
    render(
      <MemoryRouter initialEntries={['/doctor/patients/patient-1']}>
        <Routes>
          <Route path="/doctor/patients/:patientId" element={<DoctorPatientDetail />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Book a visit' }));
    const dialog = screen.getByRole('dialog', { name: 'Book for Demo Patient' });
    expect(dialog).toHaveTextContent('patient-1');
    fireEvent.click(screen.getByRole('button', { name: 'stub book' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Booked Dec 27 at 10:30 for Demo Patient. They have been notified.');
    expect(refetch).toHaveBeenCalled();
  });

  it('is offered in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    renderPage(emptyData({ user_id: 'patient-1', full_name: 'Demo Patient' } as UserProfile));
    expect(screen.getByRole('button', { name: 'حجز زيارة' })).toBeInTheDocument();
  });
});
