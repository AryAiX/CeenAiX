import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePatientDocumentVault, usePatientInsurance, usePatientRecords, useUserProfile } from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { Profile } from './Profile';

vi.mock('../../hooks', () => ({
  resolvePatientDocumentUrl: vi.fn(),
  softDeletePatientDocument: vi.fn(),
  uploadPatientDocument: vi.fn(),
  usePatientDocumentVault: vi.fn(),
  usePatientInsurance: vi.fn(),
  usePatientRecords: vi.fn(),
  useUserProfile: vi.fn(),
}));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn() } }));
vi.mock('../../components/patient/FamilyLinks', () => ({ FamilyLinks: () => <p>Family links</p> }));
vi.mock('../../components/AccountSecurityPanel', () => ({ PatientAccountSecurityBody: () => null }));

const RAW = 'new row violates row-level security policy for table "user_profiles"';

function respond(tables: Record<string, { data: unknown; error: unknown }>) {
  vi.mocked(supabase.from).mockImplementation(((table: string) =>
    createSupabaseQueryBuilder(tables[table] ?? { data: null, error: null })) as never);
}

function renderProfile() {
  return render(
    <MemoryRouter>
      <Profile />
    </MemoryRouter>
  );
}

describe('Patient Profile plain error messages (QA-567)', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1', email: 'test.patient@example.test' } } as never);
    vi.mocked(useUserProfile).mockReturnValue({
      data: { user_id: 'patient-1', full_name: 'Test Patient', emirates_id: null, date_of_birth: null, avatar_url: null },
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);
    vi.mocked(usePatientRecords).mockReturnValue({
      data: { conditions: [], allergies: [], vaccinations: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    } as never);
    vi.mocked(usePatientInsurance).mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() } as never);
    vi.mocked(usePatientDocumentVault).mockReturnValue({ data: [], loading: false, error: null, refetch: vi.fn() } as never);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('shows a plain message when the profile details cannot load', async () => {
    respond({ patient_profiles: { data: null, error: { message: 'permission denied for table patient_profiles' } } });
    renderProfile();

    expect(await screen.findByText('We could not load your profile details. Please try again.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('permission denied');
    expect(consoleError).toHaveBeenCalled();
  });

  it('opens the family section from a notification (QA-646)', async () => {
    respond({});
    render(
      <MemoryRouter initialEntries={['/patient/profile#profile-family']}>
        <Profile />
      </MemoryRouter>
    );
    expect(await screen.findByText('Family links')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Family/, expanded: true })).toBeInTheDocument();
    expect(screen.queryByText('Coming soon')).not.toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: 'Add member' })) expect(button).toBeEnabled();
  });

  it('shows a plain message when saving personal information fails', async () => {
    respond({
      patient_profiles: { data: null, error: null },
      user_profiles: { data: null, error: { message: RAW, code: '42501' } },
    });
    renderProfile();
    const user = userEvent.setup();

    await user.click((await screen.findAllByRole('button', { name: 'Edit profile' }))[0]);
    await user.click(screen.getAllByRole('button', { name: 'Save changes' })[0]);

    expect(await screen.findByText('We could not save your changes. Please try again.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('row-level security');
    expect(consoleError).toHaveBeenCalled();
  });
});
