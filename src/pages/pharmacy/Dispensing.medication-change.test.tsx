import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import {
  sendPharmacyHoldNotificationAndMessage,
  submitMedicationChangeRequest,
  updatePharmacyDispensingTaskStatus,
  usePharmacyMedicationChanges,
  usePharmacyPrescriptionQueue,
} from '../../hooks';
import type { PharmacyQueuePrescriptionItem } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import type { MedicationChangeRequestWithDecider } from '../../types';
import { PharmacyDispensing } from './Dispensing';

vi.mock('../../hooks', async () => {
  const changes = await vi.importActual<typeof import('../../hooks/use-medication-change-requests')>(
    '../../hooks/use-medication-change-requests'
  );
  return {
    PharmacyTaskChangeNotAllowedError: class PharmacyTaskChangeNotAllowedError extends Error {},
    fetchPharmacyPrescriptionDetails: vi.fn(),
    latestMedicationChangeBy: changes.latestMedicationChangeBy,
    sendPharmacyHoldNotificationAndMessage: vi.fn(),
    submitMedicationChangeRequest: vi.fn(),
    updatePharmacyDispensingTaskStatus: vi.fn(),
    usePharmacyMedicationChanges: vi.fn(),
    usePharmacyPrescriptionQueue: vi.fn(),
    usePharmacyUnreadMessages: vi.fn(() => 0),
  };
});
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../components/OpsShell', () => ({
  OpsShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const task = (overrides: Partial<PharmacyQueuePrescriptionItem> = {}): PharmacyQueuePrescriptionItem => ({
  id: 'task-1',
  prescriptionId: 'rx-ref-1',
  externalRef: 'rx-ref-1-item-1',
  patientName: 'Sara Ali',
  medication: 'Amoxicillin 500 mg',
  prescriber: 'Dr. Layla Hassan',
  priority: 'routine',
  status: 'verifying',
  workflowStatus: 'new',
  waitMinutes: 5,
  quantity: 21,
  isDispensed: false,
  insuranceProvider: 'Cash',
  copayAed: 0,
  receivedAt: '2026-11-30T10:00:00Z',
  allergyFlag: false,
  assignedTo: null,
  patientUserId: 'patient-1',
  prescriptionItemId: 'item-1',
  ...overrides,
});

const queueRefetch = vi.fn();
const changesRefetch = vi.fn();

const renderPage = (tasks: PharmacyQueuePrescriptionItem[], changes: MedicationChangeRequestWithDecider[] = []) => {
  vi.mocked(usePharmacyPrescriptionQueue).mockReturnValue({
    data: {
      organization: { id: 'org-1', name: 'Test Pharmacy', slug: 'test', city: null, notes: null },
      profile: null,
      staff: [],
      lowStockAlerts: 0,
      claimsInReview: 0,
      queue: tasks,
      inventory: [],
      claims: [],
      settings: [],
      tasksTruncated: false,
    },
    loading: false,
    error: null,
    refetch: queueRefetch,
  });
  vi.mocked(usePharmacyMedicationChanges).mockReturnValue({
    data: changes,
    loading: false,
    error: null,
    refetch: changesRefetch,
  });
  return render(
    <MemoryRouter>
      <PharmacyDispensing />
    </MemoryRouter>
  );
};

const openHoldWith = (reasonLabel: RegExp) => {
  fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
  fireEvent.click(screen.getByRole('button', { name: reasonLabel }));
};

describe('PharmacyDispensing prescriber change requests (CLN-12)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'pharmacist-1' } } as never);
    vi.mocked(updatePharmacyDispensingTaskStatus).mockResolvedValue();
    vi.mocked(sendPharmacyHoldNotificationAndMessage).mockResolvedValue({ notified: true, messaged: true });
    vi.mocked(submitMedicationChangeRequest).mockResolvedValue('req-1');
  });

  it('sends a modify request to the prescriber with the note when substitution is required', async () => {
    renderPage([task()]);
    openHoldWith(/Substitution Required/);

    const checkbox = screen.getByRole('checkbox', { name: 'Send a change request to the prescriber' });
    expect(checkbox).toBeChecked();
    const confirm = screen.getByRole('button', { name: 'Confirm Hold' });
    expect(confirm).toBeDisabled();
    expect(screen.getByText('Describe the change you propose to the prescriber.')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Add any additional details…'), {
      target: { value: 'Out of 500 mg; propose 2 x 250 mg' },
    });
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(submitMedicationChangeRequest).toHaveBeenCalledWith({
        source: 'pharmacy',
        changeKind: 'modify',
        prescriptionItemId: 'item-1',
        medicationName: 'Amoxicillin 500 mg',
        reason: 'Out of 500 mg; propose 2 x 250 mg',
      })
    );
    expect(updatePharmacyDispensingTaskStatus).toHaveBeenCalledWith('task-1', 'on_hold', {
      holdReasonCode: 'substitution_required',
      holdNote: 'Out of 500 mg; propose 2 x 250 mg',
    });
    expect(changesRefetch).toHaveBeenCalled();
  });

  it('does not send a request when the pharmacist unticks it, or for other hold reasons', async () => {
    renderPage([task()]);
    openHoldWith(/Doctor Clarification Needed/);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Send a change request to the prescriber' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Hold' }));
    await waitFor(() => expect(updatePharmacyDispensingTaskStatus).toHaveBeenCalled());
    expect(submitMedicationChangeRequest).not.toHaveBeenCalled();
  });

  it('explains when the task has no prescribed item to link', () => {
    renderPage([task({ prescriptionItemId: null })]);
    openHoldWith(/Substitution Required/);
    expect(
      screen.getByText('This prescription is not linked to a prescribed item, so a change request cannot be sent.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('shows the prescriber decision on the row', () => {
    renderPage(
      [task({ workflowStatus: 'on_hold' })],
      [
        {
          id: 'req-1',
          prescription_item_id: 'item-1',
          status: 'rejected',
          created_at: '2026-11-30T10:05:00Z',
        } as MedicationChangeRequestWithDecider,
      ]
    );
    expect(screen.getByTestId('prescriber-change-status')).toHaveTextContent('Prescriber: Not approved');
  });
});
