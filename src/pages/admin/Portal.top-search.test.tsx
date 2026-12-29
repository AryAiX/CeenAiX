import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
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
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import type { AdminDoctorListRow } from '../../hooks';
import type { AdminUserRow, Organization } from '../../types';
import { AdminDoctors, AdminOrganizations, AdminPatients, AdminUsers } from './Portal';
import {
  ADMIN_CONTEXT_HOOKS,
  adminDoctor,
  adminOrganization,
  adminUser,
  doctorsPageAnswer,
  emptyAdminHooks,
  queryResult,
  usersPageAnswer,
} from './test-fixtures';

/**
 * QA-612 (B-A11): the admin top bar has a search box again. QA-524 removed the old one because
 * it searched nothing. This one finds doctors and patients with the admin list searches (the
 * database checks the super admin) and organizations from the list the frame already loads, shows
 * the first 5 of each, and opens the page with its search filled.
 */
const rpcMock = vi.mocked(supabase.rpc);
let consoleError: ReturnType<typeof vi.spyOn>;
let doctors: AdminDoctorListRow[] = [];
let users: AdminUserRow[] = [];
let failSearch = false;

const ShowAddress = () => {
  const location = useLocation();
  return <output data-testid="address">{`${location.pathname}${location.search}`}</output>;
};

const renderAdmin = (orgs: Organization[] = []) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(queryResult(orgs) as never);
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <Routes>
        <Route path="/admin/users" element={<AdminUsers />} />
        <Route path="/admin/doctors" element={<AdminDoctors />} />
        <Route path="/admin/organizations" element={<AdminOrganizations />} />
        <Route path="/admin/patients" element={<AdminPatients />} />
      </Routes>
      <ShowAddress />
    </MemoryRouter>
  );
};

const topSearch = () => screen.getByRole('searchbox', { name: 'Search doctors, organizations and patients' });
const results = () => screen.findByRole('region', { name: 'Search results' });
const searchCalls = (name: string) =>
  rpcMock.mock.calls.filter(([fn, args]) => fn === name && (args as { p_limit?: number })?.p_limit === 5);
const lastSearchArgs = (name: string) => {
  const calls = searchCalls(name);
  return calls[calls.length - 1]?.[1];
};

beforeEach(async () => {
  await i18n.changeLanguage('en');
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  doctors = [
    adminDoctor({ user_id: 'doc-1', full_name: 'Sara Haddad', specialization: 'Cardiology' }),
    adminDoctor({ user_id: 'doc-2', full_name: 'Omar Nasser', specialization: 'Dermatology' }),
  ];
  users = [
    adminUser({ user_id: 'pat-1', role: 'patient', full_name: 'Sara Test Patient', email: 'sara.patient@test.local' }),
    adminUser({ user_id: 'pat-2', role: 'patient', full_name: 'Ali Test Patient', email: 'ali.patient@test.local' }),
    adminUser({ user_id: 'adm-1', role: 'super_admin', full_name: 'Sara Admin', email: 'sara.admin@test.local' }),
  ];
  failSearch = false;
  rpcMock.mockImplementation(((name: string, args?: Record<string, unknown>) => {
    if (failSearch && args?.p_limit === 5) return Promise.resolve({ data: null, error: { message: 'boom' } });
    if (name === 'admin_list_doctors_page') return Promise.resolve(doctorsPageAnswer(doctors, args));
    if (name === 'admin_list_users_page') {
      const role = (args?.p_role as string | null) ?? null;
      return Promise.resolve(usersPageAnswer(role ? users.filter((user) => user.role === role) : users, args));
    }
    if (name === 'admin_list_user_account_counts' || name === 'admin_user_account_counts') {
      return Promise.resolve({ data: { all: 0, active: 0, suspended: 0, new_this_month: 0, signed_in_30d: 0 }, error: null });
    }
    return Promise.resolve({ data: { total: 0, rows: [] }, error: null });
  }) as never);
});

afterEach(async () => {
  consoleError.mockRestore();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Admin top-bar search (QA-612, B-A11)', () => {
  it('asks for 2 letters before it searches', async () => {
    renderAdmin();
    fireEvent.change(topSearch(), { target: { value: ' s ' } });

    expect(await results()).toHaveTextContent('Type at least 2 letters.');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(searchCalls('admin_list_doctors_page')).toHaveLength(0);
    expect(searchCalls('admin_list_users_page')).toHaveLength(0);
  });

  it('finds doctors, organizations and patients by name, with the admin searches', async () => {
    renderAdmin([
      adminOrganization({ id: 'org-1', name: 'Sara Medical Centre', kind: 'clinic', city: 'Dubai' }),
      adminOrganization({ id: 'org-2', name: 'Other Pharmacy', kind: 'pharmacy', city: 'Sharjah' }),
    ]);
    fireEvent.change(topSearch(), { target: { value: '  Sara  ' } });

    const region = await results();
    const doctorGroup = await within(region).findByRole('region', { name: 'Doctors (1)' });
    expect(doctorGroup).toHaveTextContent('Sara Haddad');
    expect(doctorGroup).toHaveTextContent('Cardiology');
    expect(within(region).getByRole('region', { name: 'Organizations (1)' })).toHaveTextContent('Sara Medical Centre');
    expect(within(region).getByRole('region', { name: 'Organizations (1)' })).toHaveTextContent('Clinic · Dubai');
    const patientGroup = within(region).getByRole('region', { name: 'Patients (1)' });
    expect(patientGroup).toHaveTextContent('Sara Test Patient');
    // Only patients (not the admin called Sara), and no email shown.
    expect(region).not.toHaveTextContent('Sara Admin');
    expect(region).not.toHaveTextContent('sara.patient@test.local');
    expect(region).not.toHaveTextContent('Omar Nasser');
    expect(region).not.toHaveTextContent('Other Pharmacy');

    expect(lastSearchArgs('admin_list_doctors_page')).toEqual({
      p_search: 'Sara',
      p_licence: null,
      p_specialty: null,
      p_limit: 5,
      p_offset: 0,
    });
    expect(lastSearchArgs('admin_list_users_page')).toEqual({
      p_search: 'Sara',
      p_role: 'patient',
      p_limit: 5,
      p_offset: 0,
    });
  });

  it('opens the doctor on the Doctors page with its search filled', async () => {
    renderAdmin();
    fireEvent.change(topSearch(), { target: { value: 'sara' } });
    fireEvent.click(await screen.findByRole('button', { name: /Sara Haddad/ }));

    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search doctors' })).toHaveValue('Sara Haddad'));
    // The link is taken out of the address once the page has its search.
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent(/^\/admin\/doctors$/));
    expect(screen.queryByRole('region', { name: 'Search results' })).not.toBeInTheDocument();
    expect(topSearch()).toHaveValue('');
    // The Doctors page lists the doctor it searched for.
    await waitFor(() => expect(screen.getAllByText('Sara Haddad').length).toBeGreaterThan(0));
  });

  it('opens organizations and patients the same way', async () => {
    renderAdmin([adminOrganization({ id: 'org-1', name: 'Sara Medical Centre', kind: 'clinic', city: 'Dubai' })]);
    fireEvent.change(topSearch(), { target: { value: 'sara' } });
    fireEvent.click(await screen.findByRole('button', { name: /Sara Medical Centre/ }));
    await waitFor(() =>
      expect(screen.getByRole('searchbox', { name: 'Search organizations' })).toHaveValue('Sara Medical Centre')
    );

    fireEvent.change(topSearch(), { target: { value: 'sara' } });
    fireEvent.click(await screen.findByRole('button', { name: /Sara Test Patient/ }));
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search users' })).toHaveValue('Sara Test Patient'));
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent(/^\/admin\/patients$/));
  });

  it('shows the first 5 of each and a link to see them all', async () => {
    doctors = Array.from({ length: 7 }, (_, index) =>
      adminDoctor({ user_id: `doc-${index}`, full_name: `Sara Doctor ${index + 1}` })
    );
    renderAdmin();
    fireEvent.change(topSearch(), { target: { value: 'sara doctor' } });

    const group = await screen.findByRole('region', { name: 'Doctors (7)' });
    expect(within(group).getAllByRole('button', { name: /^Sara Doctor/ })).toHaveLength(5);
    fireEvent.click(within(group).getByRole('button', { name: 'See all 7 doctors' }));
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search doctors' })).toHaveValue('sara doctor'));
  });

  it('says so when nothing matches, and when the search fails it can try again', async () => {
    renderAdmin();
    fireEvent.change(topSearch(), { target: { value: 'nobody here' } });
    expect(await screen.findByText('No doctors, organizations or patients match “nobody here”.')).toBeInTheDocument();

    failSearch = true;
    fireEvent.change(topSearch(), { target: { value: 'sara' } });
    expect(await screen.findByRole('alert')).toHaveTextContent("The search couldn't be done.");
    expect(consoleError).toHaveBeenCalled();

    failSearch = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'Doctors (1)' })).toBeInTheDocument();
  });

  it('closes with Escape and opens again when typing', async () => {
    renderAdmin();
    fireEvent.change(topSearch(), { target: { value: 'sara' } });
    await screen.findByRole('region', { name: 'Doctors (1)' });

    fireEvent.keyDown(topSearch(), { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Search results' })).not.toBeInTheDocument();
    fireEvent.change(topSearch(), { target: { value: 'sara h' } });
    expect(await screen.findByRole('region', { name: 'Search results' })).toBeInTheDocument();
  });

  it('is in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    renderAdmin();
    const box = screen.getByRole('searchbox', { name: 'البحث عن الأطباء والمؤسسات والمرضى' });
    fireEvent.change(box, { target: { value: 'sara' } });
    expect(await screen.findByRole('region', { name: 'الأطباء (١)' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'المرضى (١)' })).toBeInTheDocument();
  });
});
