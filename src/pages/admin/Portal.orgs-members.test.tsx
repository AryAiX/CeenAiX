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
import { addOrganizationMember, type AdminOrganizationMember } from '../../hooks';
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

const ORIGINAL_TZ = process.env.TZ;

const member = (overrides: Partial<AdminOrganizationMember> = {}): AdminOrganizationMember => ({
  id: 'm-1',
  user_id: 'u-1',
  full_name: 'Test Pharmacist',
  email: 'pharmacist@test.local',
  role: 'pharmacy',
  account_status: 'active',
  role_title: 'Head pharmacist',
  is_primary: true,
  starts_at: '2026-11-30T21:30:00.000Z',
  ends_at: null,
  is_current: true,
  ...overrides,
});

let memberRows: AdminOrganizationMember[] = [];
let listFails = false;
let changeAnswer: unknown = { data: null, error: null };

const routeRpc = () =>
  rpcMock.mockImplementation(((name: string) => {
    if (name === 'admin_list_organization_members') {
      return Promise.resolve(listFails ? { data: null, error: { message: 'boom' } } : { data: memberRows, error: null });
    }
    return Promise.resolve(changeAnswer);
  }) as never);

const openMembers = async (name = 'Test Pharmacy') => {
  fireEvent.click(screen.getByRole('button', { name: `Members of ${name}` }));
  const dialog = screen.getByRole('dialog', { name: `Members of ${name}` });
  await waitFor(() => expect(within(dialog).queryByText('Loading members…')).not.toBeInTheDocument());
  return dialog;
};
const listCalls = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_list_organization_members');

beforeEach(() => {
  process.env.TZ = 'America/New_York';
  rpcMock.mockReset();
  memberRows = [];
  listFails = false;
  changeAnswer = { data: null, error: null };
  routeRpc();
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

describe('Organization members (QA-485)', () => {
  it('lists current and past members, with job title and the Dubai date', async () => {
    memberRows = [
      member(),
      member({ id: 'm-2', user_id: 'u-2', full_name: 'Test Former', is_current: false, ends_at: '2026-12-05T08:00:00.000Z' }),
    ];
    renderOrgs([adminOrganization({ status: 'active' })]);

    const dialog = await openMembers();
    expect(within(dialog).getByText('Test Pharmacist')).toBeInTheDocument();
    expect(within(dialog).getByText('Head pharmacist · since Dec 1, 2026')).toBeInTheDocument();
    expect(within(dialog).getByText('Test Former · ended Dec 5, 2026')).toBeInTheDocument();
    expect(rpcMock).toHaveBeenCalledWith('admin_list_organization_members', { p_org_id: 'org-1' });
  });

  it('adds a member by email with a job title and a reason, then reloads the list', async () => {
    changeAnswer = { data: { id: 'm-9', organization_id: 'org-1', user_id: 'u-9', ends_at: null }, error: null };
    renderOrgs([adminOrganization({ status: 'active' })]);

    const dialog = await openMembers();
    expect(within(dialog).getByText('No members yet.')).toBeInTheDocument();
    const add = within(dialog).getByRole('button', { name: 'Add member' });
    expect(add).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Email of the account'), { target: { value: ' new.pharmacist@test.local ' } });
    fireEvent.change(within(dialog).getByLabelText('Job title'), { target: { value: ' Pharmacist ' } });
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: ' Joined the branch ' } });
    const before = listCalls().length;
    await act(async () => {
      fireEvent.click(add);
    });

    expect(rpcMock).toHaveBeenCalledWith('admin_add_organization_member', {
      p_org_id: 'org-1',
      p_email: 'new.pharmacist@test.local',
      p_role_title: 'Pharmacist',
      p_reason: 'Joined the branch',
    });
    expect(await within(dialog).findByRole('status')).toHaveTextContent('new.pharmacist@test.local was added.');
    expect(listCalls().length).toBeGreaterThan(before);
  });

  it('shows a plain message when the database refuses (role does not match)', async () => {
    changeAnswer = {
      data: null,
      error: { message: "This user's role does not match the organization type.", code: 'P0001' },
    };
    renderOrgs([adminOrganization({ status: 'active' })]);

    const dialog = await openMembers();
    fireEvent.change(within(dialog).getByLabelText('Email of the account'), { target: { value: 'patient@test.local' } });
    fireEvent.change(within(dialog).getByLabelText('Job title'), { target: { value: 'x' } });
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'x' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Add member' }));
    });

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("This account's role doesn't match the organization type.");
  });

  it('ends a membership with a reason', async () => {
    memberRows = [member()];
    changeAnswer = { data: { id: 'm-1', organization_id: 'org-1', user_id: 'u-1', ends_at: '2026-12-11T07:00:00Z' }, error: null };
    renderOrgs([adminOrganization({ status: 'active' })]);

    const dialog = await openMembers();
    fireEvent.click(within(dialog).getByRole('button', { name: 'End the membership of Test Pharmacist' }));
    const confirm = within(dialog).getByRole('button', { name: 'End membership' });
    expect(confirm).toBeDisabled();
    expect(within(dialog).getByText("They can no longer open this organization's portal.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getAllByLabelText('Reason (required)')[0], { target: { value: ' Left the pharmacy ' } });
    await act(async () => {
      fireEvent.click(confirm);
    });

    expect(rpcMock).toHaveBeenCalledWith('admin_end_organization_member', {
      p_org_id: 'org-1',
      p_user_id: 'u-1',
      p_reason: 'Left the pharmacy',
    });
    expect(await within(dialog).findByRole('status')).toHaveTextContent('The membership of Test Pharmacist has ended.');
  });

  it('lab organizations have no add form and say why', async () => {
    renderOrgs([adminOrganization({ id: 'org-lab', name: 'Test Lab', kind: 'lab', status: 'active' })]);

    const dialog = await openMembers('Test Lab');
    expect(within(dialog).queryByRole('button', { name: 'Add member' })).not.toBeInTheDocument();
    expect(within(dialog).getByText(/pharmacy and insurance organizations only/)).toBeInTheDocument();
  });

  it('a failed load gives a plain message with Try again', async () => {
    listFails = true;
    renderOrgs([adminOrganization({ status: 'active' })]);

    fireEvent.click(screen.getByRole('button', { name: 'Members of Test Pharmacy' }));
    const dialog = screen.getByRole('dialog', { name: 'Members of Test Pharmacy' });
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent("Members couldn't be loaded.");
    expect(alert).not.toHaveTextContent('boom');
    listFails = false;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    expect(await within(dialog).findByText('No members yet.')).toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    memberRows = [member()];
    renderOrgs([adminOrganization({ status: 'active' })]);

    fireEvent.click(screen.getByRole('button', { name: 'أعضاء Test Pharmacy' }));
    const dialog = screen.getByRole('dialog', { name: 'أعضاء Test Pharmacy' });
    await within(dialog).findByText('Test Pharmacist');
    const text = ['Test Pharmacy', 'Test Pharmacist', 'pharmacist@test.local', 'Head pharmacist'].reduce(
      (rest, value) => rest.split(value).join(''),
      dialog.textContent ?? ''
    );
    expect(text).not.toMatch(/[A-Za-z]{3,}/);
  });
});

describe('addOrganizationMember (QA-485)', () => {
  it('does not report a saved member when the row comes back ended', async () => {
    rpcMock.mockResolvedValue({ data: { id: 'm', organization_id: 'org-1', user_id: 'u', ends_at: '2026-12-11' }, error: null } as never);
    await expect(addOrganizationMember('org-1', 'a@test.local', 'x', 'x')).rejects.toThrow(/not saved/i);
  });
});
