import { act, fireEvent, render, screen, within } from '@testing-library/react';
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
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import type { AdminUserRow } from '../../types';
import { AdminUsers } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminUser, emptyAdminHooks } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const renderUsers = (users: AdminUserRow[]) => {
  const results = emptyAdminHooks(users);
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <Routes>
        <Route path="/admin/users" element={<AdminUsers />} />
      </Routes>
    </MemoryRouter>
  );
  return results;
};

const row = (name: string) => screen.getByRole('cell', { name }).closest('tr') as HTMLElement;

beforeEach(() => {
  rpcMock.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Changing a user role needs a confirmation and a reason (QA-472)', () => {
  it('does not save on the dropdown change; the dialog shows who and what, and needs a reason', async () => {
    rpcMock.mockResolvedValue({ data: { user_id: 'user-1' }, error: null } as never);
    const results = renderUsers([adminUser()]);

    fireEvent.change(within(row('Test Doctor One')).getByRole('combobox'), { target: { value: 'facility_admin' } });

    expect(rpcMock).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: 'Change role' });
    expect(within(dialog).getByText('Test Doctor One')).toBeInTheDocument();
    expect(within(dialog).getByText('Doctor')).toBeInTheDocument();
    expect(within(dialog).getByText('Facility admin')).toBeInTheDocument();
    expect(within(row('Test Doctor One')).getByRole('combobox')).toHaveValue('doctor');

    const confirm = within(dialog).getByRole('button', { name: 'Change role' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: '   ' } });
    expect(confirm).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: ' Runs the JLT clinic ' } });
    await act(async () => {
      fireEvent.click(confirm);
    });

    expect(rpcMock).toHaveBeenCalledWith('admin_update_user_role', {
      p_user_id: 'user-1',
      p_role: 'facility_admin',
      p_reason: 'Runs the JLT clinic',
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Role changed for Test Doctor One.');
    expect(results.useAdminUsers.refetch).toHaveBeenCalled();
  });

  it('warns when making someone a super admin', () => {
    renderUsers([adminUser()]);

    fireEvent.change(within(row('Test Doctor One')).getByRole('combobox'), { target: { value: 'super_admin' } });

    expect(within(screen.getByRole('dialog')).getByText(/can see and change every user/i)).toBeInTheDocument();
  });

  it('warns when taking super admin away', () => {
    renderUsers([adminUser({ user_id: 'user-2', full_name: 'Other Admin', role: 'super_admin' })]);

    fireEvent.change(within(row('Other Admin')).getByRole('combobox'), { target: { value: 'patient' } });

    expect(within(screen.getByRole('dialog')).getByText(/removes the user's super admin access/i)).toBeInTheDocument();
  });

  it('Cancel and Escape close the dialog without saving', () => {
    renderUsers([adminUser()]);

    fireEvent.change(within(row('Test Doctor One')).getByRole('combobox'), { target: { value: 'lab' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.change(within(row('Test Doctor One')).getByRole('combobox'), { target: { value: 'lab' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('shows a plain message in the dialog when the database refuses, never the raw text', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'You cannot change your own admin role.', code: 'P0001' },
    } as never);
    renderUsers([adminUser()]);

    fireEvent.change(within(row('Test Doctor One')).getByRole('combobox'), { target: { value: 'patient' } });
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'Test' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Change role' }));
    });

    expect(within(dialog).getByRole('alert')).toHaveTextContent("You can't change your own role.");
    expect(screen.queryByText(/own admin role/)).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('Suspending and reactivating need a confirmation and a reason (QA-472)', () => {
  it('Suspend opens the dialog; the reason is sent and the user is told', async () => {
    rpcMock.mockResolvedValue({ data: { user_id: 'user-1' }, error: null } as never);
    renderUsers([adminUser()]);

    fireEvent.click(within(row('Test Doctor One')).getByRole('button', { name: 'Suspend' }));
    expect(rpcMock).not.toHaveBeenCalled();

    const dialog = screen.getByRole('dialog', { name: 'Suspend account' });
    expect(dialog).toHaveTextContent(/signed out/i);
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'Licence under review' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    });

    expect(rpcMock).toHaveBeenCalledWith('admin_update_user_account_status', {
      p_user_id: 'user-1',
      p_account_status: 'suspended',
      p_reason: 'Licence under review',
    });
    expect(screen.getByRole('status')).toHaveTextContent('Test Doctor One is suspended and signed out.');
  });

  it('Reactivate opens its own dialog', () => {
    renderUsers([adminUser({ account_status: 'suspended' })]);

    fireEvent.click(within(row('Test Doctor One')).getByRole('button', { name: 'Reactivate' }));

    expect(screen.getByRole('dialog', { name: 'Reactivate account' })).toHaveTextContent(/sign in again/i);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('does not say "suspended" when the database returned no user', async () => {
    rpcMock.mockResolvedValue({ data: null, error: null } as never);
    renderUsers([adminUser()]);

    fireEvent.click(within(row('Test Doctor One')).getByRole('button', { name: 'Suspend' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'Test' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    });

    expect(within(dialog).getByRole('alert')).toHaveTextContent("The change wasn't saved. Try again.");
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('The change dialog in Arabic (QA-472)', () => {
  it('has no English text and no left/right classes', async () => {
    await i18n.changeLanguage('ar');
    renderUsers([adminUser({ role: 'super_admin', full_name: 'Test Admin Two', email: 'admin.two@test.local' })]);

    fireEvent.change(within(row('Test Admin Two')).getByRole('combobox'), { target: { value: 'doctor' } });
    const dialog = screen.getByRole('dialog', { name: 'تغيير الدور' });

    const text = (dialog.textContent ?? '').replace('Test Admin Two', '').replace('admin.two@test.local', '');
    expect(text).not.toMatch(/[A-Za-z]{3,}/);
    expect(dialog).toHaveTextContent('مسؤول عام');
    expect(dialog).toHaveTextContent('طبيب');
    const classes = Array.from(dialog.querySelectorAll('[class]'))
      .map((el) => el.getAttribute('class') ?? '')
      .join(' ');
    expect(classes).not.toMatch(/(^|\s)(ml|mr|pl|pr|left|right)-|text-(left|right)\b/);
  });
});
