import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'admin-1' }, profile: { full_name: 'Test Admin' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return {
    ...actual,
    useAdminMetrics: vi.fn(),
    useAdminUsers: vi.fn(),
    useAdminOrganizations: vi.fn(),
    useAdminCompliance: vi.fn(),
    useAdminSystemHealth: vi.fn(),
    useAdminAiAnalytics: vi.fn(),
    useAdminDiagnostics: vi.fn(),
    useAdminDashboard: vi.fn(),
    useAdminDoctorDirectory: vi.fn(),
    useAdminPatientDirectory: vi.fn(),
    useAdminInsurancePartners: vi.fn(),
    useAdminInsurancePlans: vi.fn(),
    useAdminAiDashboard: vi.fn(),
  };
});

import * as hooks from '../../hooks';
import type { AdminDoctorListRow } from '../../hooks';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import type { AdminDoctorRow } from '../../types';
import { AdminDoctors } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminDoctor, doctorsPageAnswer, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);
const ORIGINAL_TZ = process.env.TZ;

/** A row of the old made-up example table (admin_doctor_directory). */
const madeUpExample = {
  id: 'example-row-1',
  initials: 'EX',
  full_name: 'Dr. Example Madeup',
  age: 45,
  gender: 'male',
  nationality: '',
  dha_license: 'EXAMPLE-LIC-1',
  dha_verified: false,
  specialty: 'Example Specialty',
  specialty_sub: null,
  clinic_name: 'Example Clinic',
  city: 'Dubai',
  consults_lifetime: 0,
  consults_recent_label: '',
  rating: null,
  rating_count: 0,
  license_expires_at: null,
  license_expires_label: '',
  reminder_status: null,
  status_label: 'pending',
  status_flag: null,
  badge_emoji: null,
  badge_label: null,
  sort_order: 1,
} as unknown as AdminDoctorRow;

const realActive = adminDoctor();
const realPending = adminDoctor({
  user_id: 'doc-2',
  full_name: 'Test Doctor Pending',
  email: 'doctor.pending@test.local',
  license_number: 'TEST-LIC-0002',
  specialization: 'Dermatology',
  dha_status: 'pending',
  license_expiry: null,
  dha_verification_evidence: null,
  dha_verified_at: null,
  verified_by_name: null,
  dha_license_verified: false,
  clinics: null,
  licence_group: 'pending',
});

const renderDoctors = async (doctors: AdminDoctorListRow[]) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(queryResult([madeUpExample]) as never);
  rpcMock.mockImplementation(((name: string, args?: Record<string, unknown>) => {
    if (name === 'admin_list_doctors_page') return Promise.resolve(doctorsPageAnswer(doctors, args));
    if (name === 'admin_list_dha_licences') return Promise.resolve({ data: [], error: null });
    return Promise.resolve({ data: null, error: null });
  }) as never);
  render(
    <MemoryRouter initialEntries={['/admin/doctors']}>
      <Routes>
        <Route path="/admin/doctors" element={<AdminDoctors />} />
      </Routes>
    </MemoryRouter>
  );
  if (doctors.length) await screen.findByText(doctors[0].full_name);
};

const doctorTable = () => {
  const tables = within(screen.getByRole('main')).getAllByRole('table');
  return tables[tables.length - 1];
};
/** List calls only (the summary tiles ask for p_limit 1, QA-477). */
const listCalls = () =>
  rpcMock.mock.calls
    .filter(([name, args]) => name === 'admin_list_doctors_page' && (args as { p_limit?: number }).p_limit !== 1)
    .map(([, args]) => args as Record<string, unknown>);
const lastListCall = () => listCalls()[listCalls().length - 1];

beforeEach(() => {
  process.env.TZ = 'America/New_York';
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  process.env.TZ = ORIGINAL_TZ;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Doctors page lists real doctors (QA-476)', () => {
  it('shows the doctors from the database, not the made-up example list', async () => {
    await renderDoctors([realActive, realPending]);

    const table = doctorTable();
    expect(within(table).getByText('Test Doctor Real')).toBeInTheDocument();
    expect(within(table).getByText('Test Doctor Pending')).toBeInTheDocument();
    expect(within(table).getByText('TEST-LIC-0001')).toBeInTheDocument();
    expect(within(table).getByText('Test Clinic JLT')).toBeInTheDocument();
    expect(screen.queryByText('Dr. Example Madeup')).not.toBeInTheDocument();
    expect(screen.getByText('Showing 2 of 2 doctors')).toBeInTheDocument();
    expect(lastListCall()).toEqual({ p_search: null, p_licence: null, p_specialty: null, p_limit: 50, p_offset: 0 });
  });

  it('"Review licence" saves the decision for the real doctor (it saved nothing before)', async () => {
    await renderDoctors([realActive, realPending]);

    fireEvent.click(within(doctorTable()).getByRole('button', { name: 'Review the licence of Test Doctor Pending' }));
    const form = screen.getByRole('dialog', { name: 'DHA licence decision' });
    expect(within(form).getByText('Test Doctor Pending')).toBeInTheDocument();

    fireEvent.change(within(form).getByLabelText('Status'), { target: { value: 'active' } });
    fireEvent.change(within(form).getByLabelText(/Licence number/), { target: { value: 'TEST-LIC-0002' } });
    fireEvent.change(within(form).getByLabelText(/Licence expiry/), { target: { value: '2027-12-31' } });
    fireEvent.change(within(form).getByLabelText(/Evidence/), { target: { value: 'Checked on the DHA register' } });
    const before = listCalls().length;
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Save decision' }));
    });

    expect(rpcMock).toHaveBeenCalledWith('admin_set_dha_licence_status', {
      p_subject_type: 'doctor',
      p_subject_id: 'doc-2',
      p_status: 'active',
      p_license_number: 'TEST-LIC-0002',
      p_license_expiry: '2027-12-31',
      p_evidence: 'Checked on the DHA register',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(listCalls().length).toBeGreaterThan(before));
  });

  it('opens the form with the doctor’s current licence details', async () => {
    await renderDoctors([realActive]);

    fireEvent.click(within(doctorTable()).getByRole('button', { name: 'Review the licence of Test Doctor Real' }));
    const form = screen.getByRole('dialog');
    expect(within(form).getByLabelText('Status')).toHaveValue('active');
    expect(within(form).getByLabelText(/Licence number/)).toHaveValue('TEST-LIC-0001');
    expect(within(form).getByLabelText(/Licence expiry/)).toHaveValue('2027-06-30');
    expect(within(form).getByLabelText(/Evidence/)).toHaveValue('Test evidence');
  });

  it('tabs show real counts and filter on the server', async () => {
    await renderDoctors([realActive, realPending]);

    const pendingTab = screen.getByRole('button', { name: 'Waiting for review (1)' });
    expect(screen.getByRole('button', { name: 'All (2)' })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(pendingTab);
    });

    await waitFor(() => expect(lastListCall()).toMatchObject({ p_licence: 'pending', p_offset: 0 }));
    await waitFor(() => expect(within(doctorTable()).queryByText('Test Doctor Real')).not.toBeInTheDocument());
    expect(within(doctorTable()).getByText('Test Doctor Pending')).toBeInTheDocument();
  });

  it('searches on the server with extra spaces ignored, and says when nothing matches', async () => {
    await renderDoctors([realActive, realPending]);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search doctors' }), { target: { value: '  TEST-LIC-0001  ' } });
    await waitFor(() => expect(lastListCall()).toMatchObject({ p_search: 'TEST-LIC-0001' }));
    await waitFor(() => expect(within(doctorTable()).queryByText('Test Doctor Pending')).not.toBeInTheDocument());

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search doctors' }), { target: { value: 'nobody' } });
    expect(await screen.findByText('No doctors match this search or tab.')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    });
    expect(await within(doctorTable()).findByText('Test Doctor Pending')).toBeInTheDocument();
  });

  it('shows 50 at a time with Show more', async () => {
    const many = Array.from({ length: 60 }, (_, index) =>
      adminDoctor({ user_id: `doc-${index + 10}`, full_name: `Test Doctor ${String(index + 10).padStart(3, '0')}` })
    );
    await renderDoctors(many);

    expect(screen.getByText('Showing 50 of 60 doctors')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show more (10 left)' }));
    });
    expect(await screen.findByText('Showing 60 of 60 doctors')).toBeInTheDocument();
    expect(lastListCall()).toMatchObject({ p_offset: 50, p_limit: 50 });
  });

  it('shows dates in Dubai time', async () => {
    await renderDoctors([realActive]);

    const row = within(doctorTable()).getByText('Test Doctor Real').closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Jun 30, 2027');
    // checked at 21:30 UTC on 30 Nov = 1 Dec in Dubai
    expect(row).toHaveTextContent('Test Admin · Dec 1, 2026');
  });
});
