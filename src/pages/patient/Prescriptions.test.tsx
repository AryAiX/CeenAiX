import type { ReactElement } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { markPatientPrescriptionPickedUp, usePatientPrescriptions } from '../../hooks/use-patient-prescriptions';
import { usePatientPrimaryInsurance } from '../../hooks/use-patient-primary-insurance';
import { usePatientDashboardAlert } from '../../hooks/use-patient-dashboard-alert';
import { usePatientMedicationChanges } from '../../hooks/use-medication-change-requests';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import type { MedicationChangeRequestWithDecider } from '../../types';
import { PatientPrescriptions } from './Prescriptions';

function renderWithRouter(ui: ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

vi.mock('../../components/Navigation', () => ({
  Navigation: () => <div data-testid="patient-navigation" />,
}));

vi.mock('../../hooks/use-patient-prescriptions', () => ({
  usePatientPrescriptions: vi.fn(),
  markPatientPrescriptionPickedUp: vi.fn(),
}));

vi.mock('../../hooks/use-patient-primary-insurance', () => ({
  usePatientPrimaryInsurance: vi.fn(),
}));

vi.mock('../../hooks/use-patient-dashboard-alert', () => ({
  usePatientDashboardAlert: vi.fn(),
}));

vi.mock('../../lib/auth-context', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../../hooks/use-medication-change-requests', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/use-medication-change-requests')>();
  return {
    latestMedicationChangeBy: actual.latestMedicationChangeBy,
    usePatientMedicationChanges: vi.fn(),
  };
});

describe('PatientPrescriptions', () => {
  const usePatientPrescriptionsMock = vi.mocked(usePatientPrescriptions);
  const usePatientPrimaryInsuranceMock = vi.mocked(usePatientPrimaryInsurance);
  const usePatientDashboardAlertMock = vi.mocked(usePatientDashboardAlert);
  const useAuthMock = vi.mocked(useAuth);

  beforeEach(() => {
    vi.clearAllMocks();
    useAuthMock.mockReturnValue({
      user: { id: 'patient-1' },
    } as never);
    usePatientPrimaryInsuranceMock.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() } as never);
    usePatientDashboardAlertMock.mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() } as never);
    vi.mocked(usePatientMedicationChanges).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() });
  });

  it('renders active and historical prescriptions from normalized data', async () => {
    usePatientPrescriptionsMock.mockReturnValue({
      data: [
        {
          id: 'prescription-1',
          patient_id: 'patient-1',
          doctor_id: 'doctor-1',
          appointment_id: 'appointment-1',
          status: 'active',
          prescribed_at: '2026-02-10T05:15:00Z',
          is_deleted: false,
          deleted_at: null,
          created_at: '2026-02-10T05:15:00Z',
          updated_at: '2026-02-10T05:15:00Z',
          doctorName: 'Doctor 1',
          doctorSpecialty: 'General Surgery',
          pharmacyStatus: 'not_sent',
          pharmacyName: null,
          items: [
            {
              id: 'item-1',
              prescription_id: 'prescription-1',
              medication_name: 'Losartan',
              medication_name_ar: null,
              dosage: '50 mg',
              frequency: 'Once daily',
              duration: '30 days',
              quantity: 30,
              instructions: 'Take in the morning',
              is_dispensed: true,
              created_at: '2026-02-10T05:15:00Z',
              updated_at: '2026-02-10T05:15:00Z',
            },
            {
              id: 'item-2',
              prescription_id: 'prescription-1',
              medication_name: 'Metformin',
              medication_name_ar: null,
              dosage: '500 mg',
              frequency: 'Twice daily',
              duration: '30 days',
              quantity: 60,
              instructions: 'Take with meals',
              is_dispensed: false,
              created_at: '2026-02-10T05:15:00Z',
              updated_at: '2026-02-10T05:15:00Z',
            },
          ],
        },
        {
          id: 'prescription-2',
          patient_id: 'patient-1',
          doctor_id: 'doctor-1',
          appointment_id: 'appointment-2',
          status: 'completed',
          prescribed_at: '2026-01-18T07:45:00Z',
          is_deleted: false,
          deleted_at: null,
          created_at: '2026-01-18T07:45:00Z',
          updated_at: '2026-01-18T07:45:00Z',
          doctorName: 'Doctor 1',
          doctorSpecialty: 'General Surgery',
          pharmacyStatus: 'not_sent',
          pharmacyName: null,
          items: [
            {
              id: 'item-3',
              prescription_id: 'prescription-2',
              medication_name: 'Vitamin D3',
              medication_name_ar: null,
              dosage: '2000 IU',
              frequency: 'Once daily',
              duration: '60 days',
              quantity: 60,
              instructions: 'Completed course',
              is_dispensed: true,
              created_at: '2026-01-18T07:45:00Z',
              updated_at: '2026-01-18T07:45:00Z',
            },
          ],
        },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithRouter(<PatientPrescriptions />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /My Medications/ })).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText(/Across 1 active care plan/)).toBeInTheDocument();
    });
    expect(screen.getAllByText('Active medications').length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Losartan/ })).toBeInTheDocument();
    });
    expect(screen.getAllByText('Metformin').length).toBeGreaterThan(0);

    const user = userEvent.setup();
    expect(screen.queryByText('Prescription history')).not.toBeInTheDocument();
    expect(screen.queryByText('Vitamin D3')).not.toBeInTheDocument();

    await user.click(
      await screen.findByRole('tab', {
        name: /Past Medications/i,
      })
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Past Medications/i })).toBeInTheDocument();
    });
    expect(screen.getAllByText('Vitamin D3').length).toBeGreaterThan(0);
  });

  it('exposes per-line drug cards and request refill for messaging', async () => {
    usePatientPrescriptionsMock.mockReturnValue({
      data: [
        {
          id: 'prescription-1',
          patient_id: 'patient-1',
          doctor_id: 'doctor-1',
          appointment_id: 'appointment-1',
          status: 'active',
          prescribed_at: '2026-02-10T05:15:00Z',
          is_deleted: false,
          deleted_at: null,
          created_at: '2026-02-10T05:15:00Z',
          updated_at: '2026-02-10T05:15:00Z',
          doctorName: 'Doctor 1',
          doctorSpecialty: 'General Surgery',
          pharmacyStatus: 'not_sent',
          pharmacyName: null,
          items: [
            {
              id: 'item-1',
              prescription_id: 'prescription-1',
              medication_name: 'Losartan',
              medication_name_ar: null,
              dosage: '50 mg',
              frequency: 'Once daily',
              duration: '30 days',
              quantity: 30,
              instructions: 'Take in the morning',
              is_dispensed: true,
              created_at: '2026-02-10T05:15:00Z',
              updated_at: '2026-02-10T05:15:00Z',
            },
            {
              id: 'item-2',
              prescription_id: 'prescription-1',
              medication_name: 'Metformin',
              medication_name_ar: null,
              dosage: '500 mg',
              frequency: 'Twice daily',
              duration: '30 days',
              quantity: 60,
              instructions: 'Take with meals',
              is_dispensed: false,
              created_at: '2026-02-10T05:15:00Z',
              updated_at: '2026-02-10T05:15:00Z',
            },
          ],
        },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithRouter(<PatientPrescriptions />);

    const user = userEvent.setup();
    const expand = await waitFor(() => screen.getAllByRole('button', { name: 'Show details and actions' })[0]);
    await user.click(expand);
    const followUps = await waitFor(() => screen.getAllByRole('button', { name: 'Mark for refill follow-up' }));
    expect(followUps.length).toBeGreaterThan(0);
  });

  it('renders schedule, reminders, and costs tabs from live prescription fields', async () => {
    usePatientPrimaryInsuranceMock.mockReturnValue({
      data: {
        planName: 'Enhanced Care',
        providerCompany: 'Daman',
        coPayPercent: 20,
        annualLimit: 25000,
        annualLimitUsed: 9250,
        validUntil: '2026-12-31',
        policyNumber: 'POL-1',
        isPrimary: true,
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);
    usePatientPrescriptionsMock.mockReturnValue({
      data: [
        {
          id: 'prescription-1',
          patient_id: 'patient-1',
          doctor_id: 'doctor-1',
          appointment_id: 'appointment-1',
          status: 'active',
          prescribed_at: '2026-02-10T05:15:00Z',
          is_deleted: false,
          deleted_at: null,
          created_at: '2026-02-10T05:15:00Z',
          updated_at: '2026-02-10T05:15:00Z',
          doctorName: 'Doctor 1',
          doctorSpecialty: 'General Surgery',
          pharmacyStatus: 'not_sent',
          pharmacyName: null,
          items: [
            {
              id: 'item-1',
              prescription_id: 'prescription-1',
              medication_name: 'Losartan',
              medication_name_ar: null,
              dosage: '50 mg',
              frequency: 'Once daily',
              duration: '30 days',
              quantity: 30,
              instructions: 'Take in the morning',
              is_dispensed: true,
              created_at: '2026-02-10T05:15:00Z',
              updated_at: '2026-02-10T05:15:00Z',
            },
            {
              id: 'item-2',
              prescription_id: 'prescription-1',
              medication_name: 'Metformin',
              medication_name_ar: null,
              dosage: '500 mg',
              frequency: 'Twice daily',
              duration: '30 days',
              quantity: 60,
              instructions: 'Take with meals',
              is_dispensed: false,
              created_at: '2026-02-10T05:15:00Z',
              updated_at: '2026-02-10T05:15:00Z',
            },
          ],
        },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithRouter(<PatientPrescriptions />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('tab', { name: /Today's Schedule/i }));
    expect((await screen.findAllByText(/not marked yet today/i)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Needs dose-level confirmation|Scheduled/i).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('tab', { name: /Reminders/i }));
    expect(await screen.findByText('Active reminders')).toBeInTheDocument();
    expect(screen.getAllByText(/This reminder is inferred/i).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('tab', { name: /Costs & Coverage/i }));
    expect(await screen.findByText('Coverage breakdown')).toBeInTheDocument();
    expect(screen.getAllByText(/With Enhanced Care/i).length).toBeGreaterThan(0);
    expect(screen.getByText('Medication coverage table')).toBeInTheDocument();
  });

  it('confirms a pickup for the prescription and shows a plain message if it is refused (QA-256)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(markPatientPrescriptionPickedUp).mockRejectedValue(
      new Error('Nothing from this prescription is ready for pickup.')
    );
    usePatientPrescriptionsMock.mockReturnValue({
      data: [
        {
          id: 'prescription-1',
          patient_id: 'patient-1',
          doctor_id: 'doctor-1',
          appointment_id: 'appointment-1',
          status: 'active',
          prescribed_at: '2026-02-10T05:15:00Z',
          is_deleted: false,
          deleted_at: null,
          created_at: '2026-02-10T05:15:00Z',
          updated_at: '2026-02-10T05:15:00Z',
          doctorName: 'Doctor 1',
          doctorSpecialty: 'General Surgery',
          pharmacyStatus: 'dispensed',
          pharmacyName: 'QA Pharmacy',
          items: [
            {
              id: 'item-1',
              prescription_id: 'prescription-1',
              medication_name: 'Losartan',
              medication_name_ar: null,
              dosage: '50 mg',
              frequency: 'Once daily',
              duration: '30 days',
              quantity: 30,
              instructions: 'Take in the morning',
              is_dispensed: true,
              created_at: '2026-02-10T05:15:00Z',
              updated_at: '2026-02-10T05:15:00Z',
            },
          ],
        },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);

    renderWithRouter(<PatientPrescriptions />);

    // Medicine cards are compact; pickup sits under "Show details and actions".
    await userEvent.click((await screen.findAllByRole('button', { name: 'Show details and actions' }))[0]);
    await userEvent.click(await screen.findByRole('button', { name: /Mark as picked up/ }));

    expect(markPatientPrescriptionPickedUp).toHaveBeenCalledWith('prescription-1');
    // The page may show more than one alert (QA-549: the reported-medications list has its own), so find this one by its text.
    const alert = (await screen.findByText('Could not mark this prescription as picked up.')).closest('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert).not.toHaveTextContent('Nothing from this prescription is ready for pickup.');
    warn.mockRestore();
  });

  it('shows the doctor approval status of reported medications (CLN-12)', async () => {
    usePatientPrescriptionsMock.mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() } as never);
    const originalFrom = supabase.from.bind(supabase);
    const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(((table: string) =>
      table === 'patient_reported_medications'
        ? createSupabaseQueryBuilder({
            data: [
              { id: 'med-1', medication_name: 'Metformin', dosage: null, frequency: null, duration: null, instructions: null, is_current: true, review_status: 'pending_review' },
              { id: 'med-2', medication_name: 'Ibuprofen', dosage: null, frequency: null, duration: null, instructions: null, is_current: true, review_status: 'reviewed' },
              { id: 'med-3', medication_name: 'Vitamin D', dosage: null, frequency: null, duration: null, instructions: null, is_current: true, review_status: 'reviewed' },
            ],
            error: null,
          })
        : originalFrom(table)) as never);
    const change = (overrides: Partial<MedicationChangeRequestWithDecider>) =>
      ({ source: 'patient', change_kind: 'add', created_at: '2026-11-30T10:00:00Z', decision_note: null, ...overrides }) as MedicationChangeRequestWithDecider;
    vi.mocked(usePatientMedicationChanges).mockReturnValue({
      data: [
        change({ id: 'r1', patient_reported_medication_id: 'med-1', medication_name: 'Metformin', status: 'pending' }),
        change({ id: 'r2', patient_reported_medication_id: 'med-2', medication_name: 'Ibuprofen', status: 'rejected', decision_note: 'Avoid with your kidney results' }),
        change({ id: 'r3', patient_reported_medication_id: 'med-3', medication_name: 'Vitamin D', status: 'approved' }),
        change({ id: 'r4', patient_reported_medication_id: 'med-old', medication_name: 'Aspirin', status: 'pending', change_kind: 'stop' }),
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithRouter(<PatientPrescriptions />);

    expect(await screen.findByText(/Waiting for doctor approval/)).toBeInTheDocument();
    expect(screen.getByText(/Not approved by your doctor/)).toBeInTheDocument();
    expect(screen.getByText('Doctor’s note: Avoid with your kidney results')).toBeInTheDocument();
    expect(screen.getByText(/Approved by your doctor/)).toBeInTheDocument();
    expect(screen.getByTestId('pending-medication-stops')).toHaveTextContent('Stop Aspirin — waiting for doctor approval');
    fromSpy.mockRestore();
  });
});
