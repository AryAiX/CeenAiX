import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
const signOut = vi.fn();
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'admin-1' }, profile: { full_name: 'Test Admin' }, signOut }),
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

const renderDoctors = async (doctors: AdminDoctorListRow[], { keepDirectory = false } = {}) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  if (!keepDirectory) vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(queryResult([madeUpExample]) as never);
  rpcMock.mockImplementation(((name: string, args?: Record<string, unknown>) => {
    if (name === 'admin_list_doctors_page') return Promise.resolve(doctorsPageAnswer(doctors, args));
    if (name === 'admin_list_dha_licences') return Promise.resolve({ data: [], error: null });
    return Promise.resolve({ data: null, error: null });
  }) as never);
  render(
    <MemoryRouter initialEntries={['/admin/doctors']}>
      <Routes>
        <Route path="/admin/doctors" element={<AdminDoctors />} />
        <Route path="/admin/clinics" element={<p>Admin clinics page</p>} />
        <Route path="/auth/register" element={<p>Sign-up page</p>} />
      </Routes>
    </MemoryRouter>
  );
  if (doctors.length) await screen.findByText(doctors[0].full_name);
};

beforeEach(() => {
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const cardiologist = adminDoctor({ user_id: 'doc-c', full_name: 'Test Cardiologist', specialization: 'Cardiology' });
const dermatologist = adminDoctor({ user_id: 'doc-d', full_name: 'Test Dermatologist', specialization: 'Dermatology' });

const listCalls = () =>
  rpcMock.mock.calls
    .filter(([name, args]) => name === 'admin_list_doctors_page' && (args as { p_limit?: number }).p_limit !== 1)
    .map(([, args]) => args as Record<string, unknown>);
const lastListCall = () => listCalls()[listCalls().length - 1];

describe('Doctors page filters (QA-480)', () => {
  it('has no "Analytics" button (it opened AI analytics)', async () => {
    await renderDoctors([cardiologist]);

    expect(screen.queryByRole('button', { name: 'Analytics' })).not.toBeInTheDocument();
  });

  it('has no dropdowns that do nothing', async () => {
    await renderDoctors([cardiologist]);

    expect(screen.queryByRole('option', { name: 'Specialty: All' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'License: All' })).not.toBeInTheDocument();
  });

  it('filters by specialty on the server, with the specialties in use', async () => {
    await renderDoctors([cardiologist, dermatologist]);

    const select = screen.getByRole('combobox', { name: 'Filter by specialty' });
    await waitFor(() => expect(within(select).getByRole('option', { name: 'Dermatology' })).toBeInTheDocument());
    expect(within(select).getByRole('option', { name: 'Cardiology' })).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(select, { target: { value: 'Dermatology' } });
    });

    await waitFor(() => expect(lastListCall()).toMatchObject({ p_specialty: 'Dermatology', p_offset: 0 }));
  });

  it('Reset clears the specialty too', async () => {
    rpcMock.mockReset();
    await renderDoctors([cardiologist, dermatologist]);
    // The specialty filter returns nobody here, to show the Reset.
    rpcMock.mockImplementation(((name: string, args?: Record<string, unknown>) => {
      if (name === 'admin_list_doctors_page') {
        return Promise.resolve(doctorsPageAnswer(args?.p_specialty ? [] : [cardiologist, dermatologist], args));
      }
      return Promise.resolve({ data: [], error: null });
    }) as never);

    await act(async () => {
      fireEvent.change(screen.getByRole('combobox', { name: 'Filter by specialty' }), { target: { value: 'Cardiology' } });
    });
    // Wait for the empty result (and its Reset) outside act, then click.
    const reset = await screen.findByRole('button', { name: 'Reset' });
    await act(async () => {
      fireEvent.click(reset);
    });

    await waitFor(() => expect(lastListCall()).toMatchObject({ p_specialty: null }));
    expect(screen.getByRole('combobox', { name: 'Filter by specialty' })).toHaveValue('');
  });

  it('the specialty filter is labelled in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await renderDoctors([cardiologist]);

    const select = screen.getByRole('combobox', { name: 'التصفية حسب التخصص' });
    expect(within(select).getByRole('option', { name: 'جميع التخصصات' })).toBeInTheDocument();
  });
});
