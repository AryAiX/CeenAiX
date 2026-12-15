import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

describe('Doctors page: no "Add Doctor" that signs the admin out (QA-479)', () => {
  it('has no "Add Doctor" button', async () => {
    await renderDoctors([adminDoctor()]);

    expect(screen.queryByRole('button', { name: /add doctor/i })).not.toBeInTheDocument();
  });

  it('"Link a doctor to a clinic" opens the admin Clinics page and keeps the admin signed in', async () => {
    await renderDoctors([adminDoctor()]);

    fireEvent.click(screen.getByRole('button', { name: 'Link a doctor to a clinic' }));

    expect(screen.getByText('Admin clinics page')).toBeInTheDocument();
    expect(screen.queryByText('Sign-up page')).not.toBeInTheDocument();
    expect(signOut).not.toHaveBeenCalled();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await renderDoctors([adminDoctor()]);

    expect(screen.getByRole('button', { name: 'ربط طبيب بعيادة' })).toBeInTheDocument();
  });
});
