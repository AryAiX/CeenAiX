import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import type { AdminUserRow } from '../../types';
import { supabase } from '../../lib/supabase';
import { AdminPatients } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminUser, emptyAdminHooks, manyAdminUsers, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

/** A row of the old made-up example table (admin_patient_directory). */
const madeUpExample = {
  id: 'example-1',
  initials: 'EX',
  full_name: 'Example Madeup Patient',
  age: 38,
  gender: 'female',
  blood_type: 'A+',
  patient_code: 'PT-001',
  emirates_id_masked: '784-●●●●-●●●●●●●-3',
  insurance_plan: 'Example Gold',
  insurance_member_id_masked: 'EX-2024…',
  city: 'Dubai',
  joined_label: 'Jan 2024',
  last_active_label: 'Just now',
  risk_level: 'high',
  status_label: 'active',
};

type Args = { p_search: string | null; p_role: string | null; p_limit: number; p_offset: number };
let users: AdminUserRow[] = [];

const answer = (args: Args) => {
  const term = (args.p_search ?? '').toLowerCase();
  const chosen = users.filter(
    (u) => (!args.p_role || u.role === args.p_role) && (term === '' || (u.full_name + (u.email ?? '')).toLowerCase().includes(term))
  );
  return { data: { total: chosen.length, rows: chosen.slice(args.p_offset, args.p_offset + args.p_limit) }, error: null };
};

const listCalls = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_list_users_page').map(([, args]) => args as Args);

const renderPatients = async () => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminPatientDirectory).mockReturnValue(queryResult([madeUpExample]) as never);
  rpcMock.mockImplementation(((name: string, args: Args) =>
    Promise.resolve(
      name === 'admin_list_users_page'
        ? answer(args)
        : name === 'admin_update_user_account_status'
          ? { data: { ...users[0], account_status: 'suspended' }, error: null }
          : { data: null, error: null }
    )) as never);
  render(
    <MemoryRouter initialEntries={['/admin/patients']}>
      <Routes>
        <Route path="/admin/patients" element={<AdminPatients />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findAllByText(/Showing \d+ of \d+ patients?|No users/);
};

beforeEach(() => {
  users = [
    ...manyAdminUsers(120),
    adminUser({ user_id: 'doctor-x', full_name: 'Test Doctor Not A Patient', role: 'doctor' }),
  ];
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('Patients page lists real patients (QA-504)', () => {
  it('reads real patients from the database, 50 at a time, patients only', async () => {
    await renderPatients();

    expect(listCalls()[0]).toMatchObject({ p_role: 'patient', p_limit: 50, p_offset: 0 });
    expect(screen.getByText('Showing 50 of 120 patients')).toBeInTheDocument();
    expect(screen.getByText('Test User 1')).toBeInTheDocument();
    expect(screen.queryByText('Test Doctor Not A Patient')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show more (70 left)' }));
    });
    await waitFor(() => expect(screen.getByText('Showing 100 of 120 patients')).toBeInTheDocument());
  });

  it('no made-up patients, and the frame no longer loads them', async () => {
    await renderPatients();

    expect(screen.queryByText('Example Madeup Patient')).not.toBeInTheDocument();
    expect(screen.queryByText('PT-001')).not.toBeInTheDocument();
    expect(hooks.useAdminPatientDirectory).not.toHaveBeenCalled();
  });

  it('shows no health data (blood type, risk) and no Emirates ID or insurance numbers', async () => {
    await renderPatients();

    const main = screen.getByRole('main');
    // ("Insurance" is a role name in the role menu, so the check is on the old columns.)
    expect(main).not.toHaveTextContent(/Blood|Risk|Emirates ID|784-|Member ID|PT ID/i);
  });

  it('searches on the server', async () => {
    await renderPatients();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search users' }), { target: { value: '  Test User 7 ' } });
    await waitFor(() => expect(listCalls().slice(-1)[0]).toMatchObject({ p_search: 'Test User 7', p_role: 'patient' }));
  });

  it('a patient can be suspended with a reason (QA-472 dialog)', async () => {
    await renderPatients();

    const row = screen.getByRole('cell', { name: 'Test User 1' }).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Suspend' }));
    const dialog = screen.getByRole('dialog', { name: 'Suspend account' });
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'Test reason' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    });
    expect(rpcMock).toHaveBeenCalledWith('admin_update_user_account_status', {
      p_user_id: 'user-001',
      p_account_status: 'suspended',
      p_reason: 'Test reason',
    });
  });

  it('has no one-click export of patient data (QA-610: Export asks first)', async () => {
    await renderPatients();
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));

    // QA-610 (B-A01): account id and name only; tested in Portal.exports.test.tsx.
    expect(await screen.findByRole('dialog', { name: 'Export patients' })).toHaveTextContent('account ID and name only');
    expect(rpcMock.mock.calls.some(([name]) => name === 'admin_export')).toBe(false);
  });
});
