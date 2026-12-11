import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { mockScreen } from '../../test/phone-screen';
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

let failPanel = false;
const clinicLicence = {
  subject_type: 'facility',
  subject_id: 'clinic-1',
  display_name: 'Test Clinic Licence',
  dha_status: 'active',
  license_number: 'TEST-CL-1',
  license_expiry: '2027-03-31',
  dha_verification_evidence: 'Test',
  dha_verified_at: '2026-11-30T21:30:00Z',
  dha_verified_by_name: 'Test Admin',
  badge_visible: true,
};

const renderDoctors = async (doctors: AdminDoctorListRow[], { keepDirectory = false } = {}) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  if (!keepDirectory) vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(queryResult([madeUpExample]) as never);
  rpcMock.mockImplementation(((name: string, args?: Record<string, unknown>) => {
    if (name === 'admin_list_doctors_page') return Promise.resolve(doctorsPageAnswer(doctors, args));
    if (name === 'admin_list_dha_licences') {
      return Promise.resolve(failPanel ? { data: null, error: { message: 'permission denied for function admin_list_dha_licences' } } : { data: [clinicLicence], error: null });
    }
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

let restoreScreen: () => void = () => undefined;

beforeEach(() => {
  rpcMock.mockReset();
  failPanel = false;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const doctor = adminDoctor({
  full_name: 'Test Doctor Arabic',
  email: 'doctor.arabic@test.local',
  license_number: 'TEST-LIC-AR',
  specialization: 'Cardiology',
  clinics: 'Test Clinic JLT',
  verified_by_name: 'Test Admin',
});

/** Page text without the test data (names, emails, licence numbers, specialty, clinics). */
const pageText = () =>
  [
    doctor.full_name,
    doctor.email ?? '',
    doctor.license_number ?? '',
    doctor.specialization ?? '',
    doctor.clinics ?? '',
    'Test Admin',
    clinicLicence.display_name,
    clinicLicence.license_number,
  ].reduce((text, value) => text.split(value).join(''), screen.getByRole('main').textContent ?? '');

const physicalClasses = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('[class]'))
    .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
    .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));

describe('Doctors page in Arabic (QA-483)', () => {
  it('has no English text on the page, including the clinic licence panel', async () => {
    await i18n.changeLanguage('ar');
    await renderDoctors([doctor]);
    await screen.findByText(clinicLicence.display_name);

    expect(pageText().match(/[A-Za-z]{3,}/g)).toBeNull();
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toHaveTextContent('الأطباء');
    expect(screen.getByRole('heading', { name: 'تراخيص العيادات من هيئة الصحة بدبي' })).toBeInTheDocument();
    expect(screen.getByText('ظاهرة')).toBeInTheDocument();
  });

  it('uses start/end classes only (no left/right)', async () => {
    await i18n.changeLanguage('ar');
    await renderDoctors([doctor]);
    await screen.findByText(clinicLicence.display_name);

    expect(physicalClasses(screen.getByRole('main'))).toEqual([]);
  });
});

describe('Clinic licence panel load error (QA-483)', () => {
  it('shows a plain message with Try again, not the raw error', async () => {
    failPanel = true;
    await renderDoctors([doctor]);

    const panel = screen.getByRole('region', { name: 'Clinic DHA licences' });
    const alert = await within(panel).findByRole('alert');
    expect(alert).toHaveTextContent("Clinic licences couldn't be loaded.");
    expect(alert).not.toHaveTextContent(/permission denied/);

    failPanel = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await within(panel).findByText(clinicLicence.display_name)).toBeInTheDocument();
  });
});

describe('Doctors page on a phone (QA-483)', () => {
  it('shows cards for doctors and clinic licences, no tables, and Review still works', async () => {
    restoreScreen = mockScreen(true);
    await renderDoctors([doctor]);
    await screen.findByText(clinicLicence.display_name);

    expect(within(screen.getByRole('main')).queryAllByRole('table')).toHaveLength(0);
    const card = screen.getByText('Test Doctor Arabic').closest('li') as HTMLElement;
    expect(card).toHaveTextContent('TEST-LIC-AR');
    expect(card).toHaveTextContent('Test Clinic JLT');

    fireEvent.click(within(card).getByRole('button', { name: 'Review the licence of Test Doctor Arabic' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'DHA licence decision' })).toBeInTheDocument());
  });
});
