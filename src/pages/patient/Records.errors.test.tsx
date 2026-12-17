import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePatientRecords } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { PatientRecords } from './Records';

vi.mock('../../hooks', () => ({ usePatientRecords: vi.fn() }));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn() } }));

const RAW = 'new row violates row-level security policy for table "medical_conditions"';

const condition = {
  id: 'condition-1',
  patient_id: 'patient-1',
  condition_name: 'Hypertension',
  icd_code: 'I10',
  diagnosed_date: '2024-09-14',
  status: 'active',
  notes: null,
  is_deleted: false,
  deleted_at: null,
  created_at: '2024-09-14T00:00:00Z',
  updated_at: '2024-09-14T00:00:00Z',
};

function setRecords(conditions: unknown[], error: string | null = null) {
  vi.mocked(usePatientRecords).mockReturnValue({
    data: { conditions, allergies: [], vaccinations: [] },
    loading: false,
    error,
    refetch: vi.fn(),
  } as never);
}

function failEveryWrite() {
  vi.mocked(supabase.from).mockImplementation((() =>
    createSupabaseQueryBuilder({ data: null, error: { message: RAW, code: '42501' } })) as never);
}

describe('PatientRecords plain error messages (QA-557)', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1' } } as never);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('shows a plain message when the record cannot load', () => {
    setRecords([], 'permission denied for table allergies');
    render(<PatientRecords />);

    expect(screen.getByText('We could not load your medical record right now. Please try again shortly.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');
    expect(consoleError).toHaveBeenCalled();
  });

  it('shows a plain message when adding a condition fails', async () => {
    setRecords([]);
    failEveryWrite();
    render(<PatientRecords />);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Add condition' }));
    await user.type(screen.getByRole('textbox', { name: 'Condition name' }), 'Asthma');
    await user.click(screen.getByRole('button', { name: 'Save condition' }));

    expect(await screen.findByText('Could not save this to your record. Please try again.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('row-level security');
  });

  it('shows a plain message when removing a condition fails', async () => {
    setRecords([condition]);
    failEveryWrite();
    render(<PatientRecords />);
    const user = userEvent.setup();

    await user.click(within(screen.getByTestId('records-list')).getAllByRole('button', { name: 'Remove' })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));

    expect(await screen.findByText('Could not remove this from your record. Please try again.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('row-level security');
  });
});
