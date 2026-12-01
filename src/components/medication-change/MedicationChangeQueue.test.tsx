import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import {
  decideMedicationChangeRequest,
  useDoctorPatientMedicationChanges,
} from '../../hooks/use-medication-change-requests';
import type { MedicationChangeRequestWithDecider } from '../../types';
import { MedicationChangeQueue } from './MedicationChangeQueue';

vi.mock('../../hooks/use-medication-change-requests', () => ({
  useDoctorPatientMedicationChanges: vi.fn(),
  decideMedicationChangeRequest: vi.fn(),
}));

const refetch = vi.fn();
const onDecided = vi.fn();

const request = (overrides: Partial<MedicationChangeRequestWithDecider>): MedicationChangeRequestWithDecider => ({
  id: 'req-1',
  patient_id: 'patient-1',
  doctor_id: null,
  appointment_id: null,
  source: 'patient',
  change_kind: 'add',
  medication_name: 'Metformin',
  dosage: '500 mg',
  frequency: null,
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
  decided_by_name: null,
  ...overrides,
});

const renderQueue = (requests: MedicationChangeRequestWithDecider[]) => {
  vi.mocked(useDoctorPatientMedicationChanges).mockReturnValue({
    data: requests,
    loading: false,
    error: null,
    refetch,
  });
  return render(
    <MemoryRouter>
      <MedicationChangeQueue patientId="patient-1" currentDoctorId="doctor-1" onDecided={onDecided} />
    </MemoryRouter>
  );
};

describe('MedicationChangeQueue (CLN-12)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('lists pending changes with their source and labels AI Scribe items as AI-generated', () => {
    renderQueue([
      request({ id: 'p1', source: 'patient', medication_name: 'Metformin' }),
      request({ id: 'p2', source: 'ai_scribe', medication_name: 'Paracetamol', doctor_id: 'doctor-1' }),
      request({ id: 'p3', source: 'pharmacy', change_kind: 'modify', medication_name: 'Amoxicillin', reason: 'Out of stock' }),
    ]);

    expect(screen.getByText('Medication changes awaiting your approval')).toBeInTheDocument();
    expect(screen.getByText('Patient')).toBeInTheDocument();
    expect(screen.getByText('AI Scribe')).toBeInTheDocument();
    expect(screen.getByText('Pharmacy')).toBeInTheDocument();
    expect(screen.getAllByText('AI-generated')).toHaveLength(1);
    expect(screen.getByText('Reason: Out of stock')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(3);
  });

  it('approves and refreshes the page', async () => {
    vi.mocked(decideMedicationChangeRequest).mockResolvedValue(request({ status: 'approved' }));
    renderQueue([request({ id: 'p1' })]);

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(decideMedicationChangeRequest).toHaveBeenCalledWith('p1', 'approved', null));
    expect(refetch).toHaveBeenCalled();
    expect(onDecided).toHaveBeenCalled();
  });

  it('needs a note before rejecting', async () => {
    vi.mocked(decideMedicationChangeRequest).mockResolvedValue(request({ status: 'rejected' }));
    renderQueue([request({ id: 'p1' })]);

    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Add a note to explain why you are rejecting this change.');
    expect(decideMedicationChangeRequest).not.toHaveBeenCalled();

    fireEvent.change(screen.getByPlaceholderText('Why are you rejecting this change? (required)'), {
      target: { value: 'Duplicate of current therapy' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));

    await waitFor(() =>
      expect(decideMedicationChangeRequest).toHaveBeenCalledWith('p1', 'rejected', 'Duplicate of current therapy')
    );
  });

  it('shows who decided and when in the history', () => {
    renderQueue([
      request({
        id: 'd1',
        status: 'approved',
        decided_by: 'doctor-1',
        decided_at: '2026-11-30T12:00:00Z',
      }),
      request({
        id: 'd2',
        status: 'rejected',
        medication_name: 'Ibuprofen',
        decided_by: 'doctor-2',
        decided_by_name: 'Dr. Omar Said',
        decided_at: '2026-11-30T13:00:00Z',
        decision_note: 'Kidney function',
      }),
    ]);

    expect(screen.getByText('No medication changes are waiting for your approval.')).toBeInTheDocument();
    const items = screen.getAllByTestId('medication-change-history-item');
    expect(within(items[0]).getByText(/^Approved by you · /)).toBeInTheDocument();
    expect(within(items[1]).getByText(/^Not approved by Dr\. Omar Said · /)).toBeInTheDocument();
    expect(within(items[1]).getByText('Note: Kidney function')).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderQueue([request({ id: 'p1', source: 'ai_scribe' })]);

    expect(screen.getByText('تغييرات أدوية بانتظار موافقتك')).toBeInTheDocument();
    expect(screen.getByText('مولّد بالذكاء الاصطناعي')).toBeInTheDocument();
  });
});
