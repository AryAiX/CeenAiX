import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import {
  submitMedicationChangeRequest,
  useAiNoteMedicationChanges,
} from '../../hooks/use-medication-change-requests';
import type { MedicationChangeRequestWithDecider } from '../../types';
import { ScribeMedicationApprovals } from './ScribeMedicationApprovals';

vi.mock('../../hooks/use-medication-change-requests', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/use-medication-change-requests')>();
  return {
    latestMedicationChangeBy: actual.latestMedicationChangeBy,
    useAiNoteMedicationChanges: vi.fn(),
    submitMedicationChangeRequest: vi.fn(),
  };
});

const refetch = vi.fn();

const sentRequest = {
  id: 'req-1',
  medication_name: 'Paracetamol',
  status: 'pending',
  source: 'ai_scribe',
  created_at: '2026-11-30T10:00:00Z',
} as MedicationChangeRequestWithDecider;

const medications = [
  { name: 'Paracetamol', dosage: '1 g', frequency: 'PRN', notes: null },
  { name: 'Omeprazole', dosage: '20 mg', frequency: 'OD', notes: 'Before breakfast' },
  { name: 'Vitamin D', dosage: null, frequency: null, notes: null },
];

describe('ScribeMedicationApprovals (CLN-12)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.clearAllMocks();
    vi.mocked(submitMedicationChangeRequest).mockResolvedValue('new-id');
  });

  it('shows the status of sent medications and offers to send the rest', () => {
    vi.mocked(useAiNoteMedicationChanges).mockReturnValue({ data: [sentRequest], loading: false, error: null, refetch });
    render(<ScribeMedicationApprovals noteId="note-1" medications={medications} />);

    expect(screen.getByText('AI-generated')).toBeInTheDocument();
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Send for approval' })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Send all for approval' })).toBeInTheDocument();
  });

  it('sends one medication as an AI Scribe request linked to the note', async () => {
    vi.mocked(useAiNoteMedicationChanges).mockReturnValue({ data: [sentRequest], loading: false, error: null, refetch });
    render(<ScribeMedicationApprovals noteId="note-1" medications={medications} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Send for approval' })[0]);

    await waitFor(() =>
      expect(submitMedicationChangeRequest).toHaveBeenCalledWith({
        source: 'ai_scribe',
        changeKind: 'add',
        aiClinicalNoteId: 'note-1',
        medicationName: 'Omeprazole',
        dosage: '20 mg',
        frequency: 'OD',
        instructions: 'Before breakfast',
      })
    );
    expect(refetch).toHaveBeenCalled();
  });

  it('sends every unsent medication with "Send all"', async () => {
    vi.mocked(useAiNoteMedicationChanges).mockReturnValue({ data: [], loading: false, error: null, refetch });
    render(<ScribeMedicationApprovals noteId="note-1" medications={medications} />);

    fireEvent.click(screen.getByRole('button', { name: 'Send all for approval' }));

    await waitFor(() => expect(submitMedicationChangeRequest).toHaveBeenCalledTimes(3));
  });

  it('shows an error when sending fails', async () => {
    vi.mocked(useAiNoteMedicationChanges).mockReturnValue({ data: [], loading: false, error: null, refetch });
    vi.mocked(submitMedicationChangeRequest).mockRejectedValue(new Error('denied'));
    render(<ScribeMedicationApprovals noteId="note-1" medications={medications.slice(0, 1)} />);

    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not send the medication for approval.');
  });
});
