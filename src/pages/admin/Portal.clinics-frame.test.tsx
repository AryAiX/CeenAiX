import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockScreen } from '../../test/phone-screen';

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
import { supabase } from '../../lib/supabase';
import { AdminClinics, AdminDoctors } from './Portal';
import { ADMIN_CONTEXT_HOOKS, doctorsPageAnswer, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const clinic = {
  facility_id: 'clinic-1',
  name: 'Test Clinic Frame',
  name_en: 'Test Clinic Frame',
  name_ar: null,
  city: 'Dubai',
  address: 'Test address',
  phone: null,
  email: null,
  license_number: null,
  is_active: true,
  organization_id: 'org-1',
  organization_name: 'Test Clinic Frame',
  organization_status: 'active',
  doctor_count: 0,
  admin_count: 1,
  pending_invitations: 0,
  created_at: '2026-12-01T08:00:00Z',
};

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

let failPanel = false;

const renderAt = (path: '/admin/clinics' | '/admin/doctors') => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  rpcMock.mockImplementation(((name: string, args?: Record<string, unknown>) => {
    if (name === 'admin_list_doctors_page') return Promise.resolve(doctorsPageAnswer([], args));
    if (name === 'admin_list_clinics_page') return Promise.resolve({ data: { total: 1, rows: [clinic] }, error: null });
    if (name === 'admin_list_clinic_licences_page') {
      return Promise.resolve(
        failPanel
          ? { data: null, error: { message: 'permission denied for function admin_list_clinic_licences_page' } }
          : { data: { total: 1, rows: [clinicLicence] }, error: null }
      );
    }
    return Promise.resolve({ data: null, error: null });
  }) as never);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/clinics" element={<AdminClinics />} />
        <Route path="/admin/doctors" element={<AdminDoctors />} />
      </Routes>
    </MemoryRouter>
  );
};

let restoreScreen: () => void = () => undefined;

beforeEach(() => {
  rpcMock.mockReset();
  failPanel = false;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('Clinics page inside the admin frame (QA-496)', () => {
  it('opens in the admin frame with Clinics marked as the current page', async () => {
    renderAt('/admin/clinics');

    // The frame's side menu comes first; the page has its own aside (the clinic's doctors).
    const side = screen.getAllByRole('complementary')[0];
    const link = within(side).getByRole('link', { name: 'Clinics' });
    expect(link).toHaveAttribute('href', '/admin/clinics');
    expect(link.className).toMatch(/teal-200/);
    // The same menu as the other admin pages (the old frame had no Users, Insurance or Audit Logs).
    expect(within(side).getByRole('link', { name: 'Users' })).toBeInTheDocument();
    expect(within(side).getByRole('link', { name: 'Audit Logs' })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1, name: 'Clinics' })).toBeInTheDocument();
    expect(await screen.findByText('Test Clinic Frame')).toBeInTheDocument();
  });

  it('the phone menu has a Clinics button', () => {
    renderAt('/admin/doctors');

    const navs = screen.getAllByRole('navigation');
    const phoneNav = navs.find((nav) => !screen.getByRole('complementary').contains(nav));
    expect(within(phoneNav as HTMLElement).getByRole('button', { name: 'Clinics' })).toBeInTheDocument();
  });
});

describe('Clinic licence panel on the Clinics page (QA-496)', () => {
  it('shows the clinic licences on the Clinics page', async () => {
    renderAt('/admin/clinics');

    const panel = screen.getByRole('region', { name: 'Clinic DHA licences' });
    expect(await within(panel).findByText(clinicLicence.display_name)).toBeInTheDocument();
  });

  it('is no longer on the Doctors page', async () => {
    renderAt('/admin/doctors');

    await screen.findByRole('heading', { level: 1, name: 'Doctors' });
    expect(screen.queryByRole('region', { name: 'Clinic DHA licences' })).not.toBeInTheDocument();
    expect(rpcMock.mock.calls.filter(([name]) => name === 'admin_list_clinic_licences_page')).toHaveLength(0);
    expect(rpcMock.mock.calls.filter(([name]) => name === 'admin_list_dha_licences')).toHaveLength(0);
  });

  it('a load error shows a plain message with Try again, not the raw error', async () => {
    failPanel = true;
    renderAt('/admin/clinics');

    const panel = screen.getByRole('region', { name: 'Clinic DHA licences' });
    const alert = await within(panel).findByRole('alert');
    expect(alert).toHaveTextContent("Clinic licences couldn't be loaded.");
    expect(alert).not.toHaveTextContent(/permission denied/);

    failPanel = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await within(panel).findByText(clinicLicence.display_name)).toBeInTheDocument();
  });

  it('on a phone it shows cards, and Record decision opens the form', async () => {
    restoreScreen = mockScreen(true);
    renderAt('/admin/clinics');

    const panel = screen.getByRole('region', { name: 'Clinic DHA licences' });
    const card = (await within(panel).findByText(clinicLicence.display_name)).closest('li') as HTMLElement;
    expect(within(panel).queryAllByRole('table')).toHaveLength(0);
    expect(card).toHaveTextContent('TEST-CL-1');

    fireEvent.click(within(card).getAllByRole('button')[0]);
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'DHA licence decision' })).toBeInTheDocument());
  });
});
