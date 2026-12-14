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
import { updateOrganizationStatus } from '../../hooks';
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

const openDialog = (name = 'Test Pharmacy') => {
  fireEvent.click(screen.getByRole('button', { name: `Change the status of ${name}` }));
  return screen.getByRole('dialog', { name: 'Change organization status' });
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

describe('Change an organization status (QA-484)', () => {
  it('activates a pending organization with a reason, then reloads the list', async () => {
    rpcMock.mockResolvedValue({ data: adminOrganization({ status: 'active' }), error: null } as never);
    const orgResult = renderOrgs([adminOrganization()]);

    const dialog = openDialog();
    expect(within(dialog).getByText('Test Pharmacy')).toBeInTheDocument();
    expect(within(dialog).getByText('Pending')).toBeInTheDocument();
    const select = within(dialog).getByLabelText('New status');
    expect(within(select).queryByRole('option', { name: 'Pending' })).not.toBeInTheDocument();
    expect(select).toHaveValue('active');

    const save = within(dialog).getByRole('button', { name: 'Change status' });
    expect(save).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: '  BAA signed  ' } });
    await act(async () => {
      fireEvent.click(save);
    });

    expect(rpcMock).toHaveBeenCalledWith('admin_update_organization_status', {
      p_org_id: 'org-1',
      p_status: 'active',
      p_reason: 'BAA signed',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Test Pharmacy is now Active.');
    expect(orgResult.refetch).toHaveBeenCalled();
  });

  it('can suspend or archive an active organization', () => {
    renderOrgs([adminOrganization({ status: 'active' })]);

    const select = within(openDialog()).getByLabelText('New status');
    expect(select).toHaveValue('suspended');
    expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Pending',
      'Suspended',
      'Archived',
    ]);
  });

  it('shows a plain message when the database refuses, never the raw text', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { message: 'The organization already has this status.', code: 'P0001' },
    } as never);
    renderOrgs([adminOrganization()]);

    const dialog = openDialog();
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'x' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Change status' }));
    });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The organization already has this status.');

    rpcMock.mockResolvedValue({ data: null, error: { message: 'permission denied for table organizations' } } as never);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Change status' }));
    });
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent("The change couldn't be saved. Try again."));
    expect(within(dialog).getByRole('alert')).not.toHaveTextContent(/permission denied/);
  });

  it('does not say it changed when the database returned no organization', async () => {
    rpcMock.mockResolvedValue({ data: null, error: null } as never);
    renderOrgs([adminOrganization()]);

    const dialog = openDialog();
    fireEvent.change(within(dialog).getByLabelText('Reason (required)'), { target: { value: 'x' } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Change status' }));
    });

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("The change wasn't saved. Try again.");
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('Escape closes without saving', () => {
    renderOrgs([adminOrganization()]);

    openDialog();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(rpcMock.mock.calls.filter(([name]) => name === 'admin_update_organization_status')).toHaveLength(0);
  });

  it('the dialog is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderOrgs([adminOrganization()]);

    fireEvent.click(screen.getByRole('button', { name: 'تغيير حالة Test Pharmacy' }));
    const dialog = screen.getByRole('dialog', { name: 'تغيير حالة المنظمة' });
    expect((dialog.textContent ?? '').replace('Test Pharmacy', '')).not.toMatch(/[A-Za-z]{3,}/);
  });
});

describe('updateOrganizationStatus (QA-484)', () => {
  it('throws when the database answers with another organization', async () => {
    rpcMock.mockResolvedValue({ data: adminOrganization({ id: 'other' }), error: null } as never);
    await expect(updateOrganizationStatus('org-1', 'active', 'x')).rejects.toThrow(/not saved/i);
  });
});
