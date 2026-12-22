import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePatientRecords } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { PatientRecords } from './Records';

vi.mock('../../components/Navigation', () => ({
  Navigation: () => <div data-testid="patient-navigation" />,
}));

vi.mock('../../hooks', () => ({
  usePatientRecords: vi.fn(),
}));

vi.mock('../../lib/auth-context', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
  },
}));

describe('PatientRecords', () => {
  const usePatientRecordsMock = vi.mocked(usePatientRecords);
  const useAuthMock = vi.mocked(useAuth);
  const fromMock = vi.mocked(supabase.from);

  beforeEach(() => {
    vi.clearAllMocks();
    useAuthMock.mockReturnValue({
      user: { id: 'patient-1' },
    } as never);
  });

  it('renders canonical record counts and supports filtering', async () => {
    usePatientRecordsMock.mockReturnValue({
      data: {
        conditions: [
          {
            id: 'condition-1',
            patient_id: 'patient-1',
            condition_name: 'Hypertension',
            icd_code: 'I10',
            diagnosed_date: '2024-09-14',
            status: 'active',
            notes: 'Monitor at home',
            is_deleted: false,
            deleted_at: null,
            created_at: '2024-09-14T00:00:00Z',
            updated_at: '2024-09-14T00:00:00Z',
          },
        ],
        allergies: [
          {
            id: 'allergy-1',
            patient_id: 'patient-1',
            allergen: 'Shellfish',
            severity: 'moderate',
            reaction: 'Rash',
            confirmed_by_doctor: false,
            is_deleted: false,
            deleted_at: null,
            created_at: '2026-03-21T00:00:00Z',
            updated_at: '2026-03-21T00:00:00Z',
          },
        ],
        vaccinations: [
          {
            id: 'vaccination-1',
            patient_id: 'patient-1',
            vaccine_name: 'Influenza',
            dose_number: 1,
            administered_date: '2025-10-02',
            administered_by: 'Clinic',
            next_dose_due: '2026-10-02',
            is_deleted: false,
            deleted_at: null,
            created_at: '2025-10-02T00:00:00Z',
            updated_at: '2025-10-02T00:00:00Z',
          },
        ],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<PatientRecords />);

    expect(screen.getByText('My Health')).toBeInTheDocument();
    // "At a glance" (approved redesign): one column per type with its count and record names; Total entries on top.
    const glance = within(screen.getByTestId('records-glance'));
    expect(glance.getByText('At a glance')).toBeInTheDocument();
    expect(glance.getByRole('button', { name: /Total entries\s*3/ })).toHaveAttribute('aria-pressed', 'true');
    expect(glance.getByRole('button', { name: /Conditions\s*1/ })).toBeInTheDocument();
    expect(glance.getByRole('button', { name: /Allergies\s*1/ })).toBeInTheDocument();
    expect(glance.getByRole('button', { name: /Vaccinations\s*1/ })).toBeInTheDocument();
    expect(
      screen.getByText((_, element) => element?.textContent === 'Showing 3 of 3 records')
    ).toBeInTheDocument();

    const list = within(screen.getByTestId('records-list'));
    expect(list.getByText('Hypertension')).toBeInTheDocument();
    expect(list.getByText('Shellfish')).toBeInTheDocument();
    expect(list.getByText('Influenza')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(
      screen.getByPlaceholderText('Search conditions, allergies, or vaccines...'),
      'shellfish'
    );

    expect(list.queryByText('Hypertension')).not.toBeInTheDocument();
    expect(list.getByText('Shellfish')).toBeInTheDocument();

    // The list is grouped by type; a search with no match in a type says so inside that section.
    expect(within(screen.getByTestId('records-section-condition')).getByText('No conditions match your search.')).toBeInTheDocument();

    // Tapping a type in the glance box no longer hides anything: every section stays, it glides to that one.
    await user.clear(screen.getByPlaceholderText('Search conditions, allergies, or vaccines...'));
    await user.click(glance.getByRole('button', { name: /Vaccinations\s*1/ }));
    expect(screen.getByText((_, element) => element?.textContent === 'Showing 3 of 3 records')).toBeInTheDocument();
    expect(screen.getByTestId('records-section-condition')).toBeInTheDocument();
    expect(within(screen.getByTestId('records-section-vaccination')).getByText('Influenza')).toBeInTheDocument();
  });

  it('submits a new condition and refetches the records', async () => {
    const refetch = vi.fn();
    const insertBuilder = createSupabaseQueryBuilder({
      data: null,
      error: null,
    });

    usePatientRecordsMock.mockReturnValue({
      data: {
        conditions: [],
        allergies: [],
        vaccinations: [],
      },
      loading: false,
      error: null,
      refetch,
    });
    fromMock.mockImplementation(
      ((table: string) => {
        if (table === 'medical_conditions') {
          return insertBuilder;
        }

        throw new Error(`Unexpected table ${table}`);
      }) as never
    );

    render(<PatientRecords />);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add condition' }));
    await user.type(screen.getByRole('textbox', { name: 'Condition name' }), 'Asthma');
    await user.type(screen.getByRole('textbox', { name: 'ICD code' }), 'J45');
    await user.type(screen.getByRole('textbox', { name: 'Notes' }), 'Triggered by dust exposure.');
    await user.click(screen.getByRole('button', { name: 'Save condition' }));

    await waitFor(() => {
      expect(fromMock).toHaveBeenCalledWith('medical_conditions');
    });

    expect(insertBuilder.insert).toHaveBeenCalledWith({
      patient_id: 'patient-1',
      condition_name: 'Asthma',
      icd_code: 'J45',
      diagnosed_date: null,
      status: 'active',
      notes: 'Triggered by dust exposure.',
    });

    await waitFor(() => {
      expect(refetch).toHaveBeenCalled();
    });

    expect(screen.getByText('Condition added to your medical record.')).toBeInTheDocument();
  });

  it('edits a record in the same window as Add, with the same field limits', async () => {
    const refetch = vi.fn();
    const updateBuilder = createSupabaseQueryBuilder({ data: null, error: null });
    usePatientRecordsMock.mockReturnValue({
      data: {
        conditions: [],
        allergies: [],
        vaccinations: [
          {
            id: 'vaccination-1',
            patient_id: 'patient-1',
            vaccine_name: 'Influenza',
            dose_number: 1,
            administered_date: '2025-10-02',
            administered_by: 'Clinic',
            next_dose_due: null,
            is_deleted: false,
            deleted_at: null,
            created_at: '2025-10-02T00:00:00Z',
            updated_at: '2025-10-02T00:00:00Z',
          },
        ],
      },
      loading: false,
      error: null,
      refetch,
    });
    fromMock.mockImplementation(((table: string) => {
      if (table === 'vaccinations') return updateBuilder;
      throw new Error(`Unexpected table ${table}`);
    }) as never);

    render(<PatientRecords />);
    const user = userEvent.setup();
    // The row has one Edit for the website and one for iPhone (CSS shows one of them).
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0]);

    const dialog = within(screen.getByRole('dialog', { name: 'Edit vaccination' }));
    expect(dialog.getByRole('textbox', { name: 'Vaccine name' })).toHaveValue('Influenza');
    expect(dialog.getByRole('textbox', { name: 'Vaccine name' })).toHaveAttribute('maxLength');

    const dose = dialog.getByRole('spinbutton', { name: 'Dose number' });
    expect(dose).toHaveAttribute('min', '1');
    await user.clear(dose);
    await user.type(dose, '2');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(updateBuilder.update).toHaveBeenCalledWith({
        vaccine_name: 'Influenza',
        dose_number: 2,
        administered_date: '2025-10-02',
        administered_by: 'Clinic',
        next_dose_due: null,
      });
    });
    expect(await screen.findByText('Record updated successfully.')).toBeInTheDocument();
    expect(refetch).toHaveBeenCalled();
  });

  it('lets the patient add an allergy, but not mark it as doctor-confirmed (QA-584)', async () => {
    const insertBuilder = createSupabaseQueryBuilder({ data: null, error: null });
    usePatientRecordsMock.mockReturnValue({
      data: { conditions: [], allergies: [], vaccinations: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    fromMock.mockImplementation(((table: string) => {
      if (table === 'allergies') return insertBuilder;
      throw new Error(`Unexpected table ${table}`);
    }) as never);

    render(<PatientRecords />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add allergy' }));
    // only a doctor can confirm an allergy, so the patient's form has no such tick
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('Mark this allergy as doctor-confirmed')).not.toBeInTheDocument();

    await user.type(screen.getByRole('textbox', { name: /Allergen/ }), 'Penicillin');
    await user.click(screen.getByRole('button', { name: 'Save allergy' }));

    await waitFor(() => {
      expect(insertBuilder.insert).toHaveBeenCalled();
    });
    const saved = vi.mocked(insertBuilder.insert).mock.calls[0][0] as Record<string, unknown>;
    expect(saved).toMatchObject({ patient_id: 'patient-1', allergen: 'Penicillin' });
    expect(saved).not.toHaveProperty('confirmed_by_doctor');
  });

  it('has no doctor-confirmed tick when the patient edits an allergy (QA-584)', async () => {
    const updateBuilder = createSupabaseQueryBuilder({ data: null, error: null });
    usePatientRecordsMock.mockReturnValue({
      data: {
        conditions: [],
        allergies: [
          {
            id: 'allergy-1',
            patient_id: 'patient-1',
            allergen: 'Shellfish',
            severity: 'moderate',
            reaction: 'Hives',
            confirmed_by_doctor: false,
            is_deleted: false,
            deleted_at: null,
            created_at: '2026-03-01T00:00:00Z',
            updated_at: '2026-03-01T00:00:00Z',
          },
        ],
        vaccinations: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    fromMock.mockImplementation(((table: string) => {
      if (table === 'allergies') return updateBuilder;
      throw new Error(`Unexpected table ${table}`);
    }) as never);

    render(<PatientRecords />);
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0]);

    const dialog = within(screen.getByRole('dialog', { name: 'Edit allergy' }));
    expect(dialog.getByRole('textbox', { name: /Allergen/ })).toHaveValue('Shellfish');
    expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(updateBuilder.update).toHaveBeenCalled();
    });
    expect(vi.mocked(updateBuilder.update).mock.calls[0][0]).not.toHaveProperty('confirmed_by_doctor');
  });
});
