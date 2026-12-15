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
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import type { Organization } from '../../types';
import { AdminOrganizations } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminOrganization, emptyAdminHooks, queryResult } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

const renderOrgs = (orgs: Organization[]) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  const orgResult = queryResult(orgs);
  vi.mocked(hooks.useAdminOrganizations).mockReturnValue(orgResult as never);
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult([]) as never);
  vi.mocked(hooks.useAdminDoctorDirectory).mockReturnValue(queryResult([]) as never);
  render(
    <MemoryRouter initialEntries={['/admin/organizations']}>
      <Routes>
        <Route path="/admin/organizations" element={<AdminOrganizations />} />
      </Routes>
    </MemoryRouter>
  );
  return orgResult;
};

let editAnswer: unknown = { data: null, error: null };

beforeEach(() => {
  rpcMock.mockReset();
  editAnswer = { data: null, error: null };
  rpcMock.mockImplementation(((name: string) => {
    if (name === 'admin_organization_member_counts') return Promise.resolve({ data: [], error: null });
    return Promise.resolve(editAnswer);
  }) as never);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {

  // Unmount before mocks are reset, so a late re-render can't run with reset hooks.

  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const org = adminOrganization({
  status: 'active',
  city: 'Dubai',
  primary_contact_name: 'Test Lead',
  primary_contact_email: 'lead@test.local',
  notes: 'Test note',
});
const editCalls = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_update_organization_details');
const openEdit = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Edit the details of Test Pharmacy' }));
  return screen.getByRole('dialog', { name: 'Edit Test Pharmacy' });
};

describe('Organization card buttons (QA-488)', () => {
  it('has no View, Billing or Audit buttons', () => {
    renderOrgs([org]);

    for (const name of ['View', 'Billing', 'Audit']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('Edit opens the details, saves them, and reloads the list', async () => {
    editAnswer = { data: { ...org, name: 'Test Pharmacy JLT' }, error: null };
    const orgResult = renderOrgs([org]);

    const dialog = openEdit();
    expect(within(dialog).getByLabelText('Organization name')).toHaveValue('Test Pharmacy');
    expect(within(dialog).getByLabelText('City')).toHaveValue('Dubai');
    expect(within(dialog).getByLabelText('Primary contact name')).toHaveValue('Test Lead');
    expect(within(dialog).getByLabelText('Primary contact email')).toHaveValue('lead@test.local');
    expect(within(dialog).getByLabelText('Notes')).toHaveValue('Test note');

    fireEvent.change(within(dialog).getByLabelText('Organization name'), { target: { value: '  Test Pharmacy JLT ' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    });

    expect(rpcMock).toHaveBeenCalledWith('admin_update_organization_details', {
      p_org_id: 'org-1',
      p_name: 'Test Pharmacy JLT',
      p_city: 'Dubai',
      p_contact_name: 'Test Lead',
      p_contact_email: 'lead@test.local',
      p_notes: 'Test note',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Test Pharmacy JLT was updated.');
    expect(orgResult.refetch).toHaveBeenCalled();
  });

  it('an empty name is caught before saving', () => {
    renderOrgs([org]);

    const dialog = openEdit();
    fireEvent.change(within(dialog).getByLabelText('Organization name'), { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter the organization name.');
    expect(editCalls()).toHaveLength(0);
  });

  it('shows plain messages for the database reasons', async () => {
    editAnswer = { data: null, error: { message: 'Nothing was changed.', code: 'P0001' } };
    renderOrgs([org]);

    const dialog = openEdit();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Nothing was changed.');

    editAnswer = { data: null, error: { message: 'The contact email is not valid.', code: '22023' } };
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    });
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent("The contact email doesn't look right."));
  });

  it('the edit dialog is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderOrgs([org]);

    fireEvent.click(screen.getByRole('button', { name: 'تعديل بيانات Test Pharmacy' }));
    const dialog = screen.getByRole('dialog', { name: 'تعديل Test Pharmacy' });
    const labels = Array.from(dialog.querySelectorAll('label, h3, button, p')).map((el) => el.textContent ?? '').join(' ');
    expect(labels.replace('Test Pharmacy', '')).not.toMatch(/[A-Za-z]{3,}/);
  });
});
