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

let createAnswer: unknown = { data: null, error: null };

beforeEach(() => {
  rpcMock.mockReset();
  createAnswer = { data: null, error: null };
  rpcMock.mockImplementation(((name: string) => {
    if (name === 'admin_create_organization') return Promise.resolve(createAnswer);
    return Promise.resolve({ data: [], error: null });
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

const openOnboard = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Onboard lab' }));
  return screen.getByRole('dialog', { name: 'Onboard organization' });
};

const submit = async (dialog: HTMLElement, name = 'Test Lab') => {
  fireEvent.change(within(dialog).getByLabelText(/Organization name/), { target: { value: name } });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create organization' }));
  });
};

describe('Onboard an organization: plain messages (QA-490)', () => {
  it('a database refusal shows a plain message, the raw text goes to the console only', async () => {
    createAnswer = { data: null, error: { message: 'Only super_admin users can create organizations.', code: 'P0001' } };
    renderOrgs([]);

    const dialog = openOnboard();
    await submit(dialog);

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Only an active super admin can do this.');
    expect(alert).not.toHaveTextContent('super_admin');
    expect(console.error).toHaveBeenCalledWith('[admin] save failed:', 'Only super_admin users can create organizations.');
  });

  it('an unknown error says "Try again", not the raw text', async () => {
    createAnswer = { data: null, error: { message: 'duplicate key value violates unique constraint "organizations_slug_key"' } };
    renderOrgs([]);

    const dialog = openOnboard();
    await submit(dialog);

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("The change couldn't be saved. Try again.");
    expect(within(dialog).getByRole('alert')).not.toHaveTextContent(/duplicate key/);
  });

  it('does not say "created" when the database returned no organization', async () => {
    createAnswer = { data: null, error: null };
    renderOrgs([]);

    const dialog = openOnboard();
    await submit(dialog);

    expect(await within(dialog).findByRole('alert')).toHaveTextContent("The change wasn't saved. Try again.");
    expect(screen.queryByText(/was created/)).not.toBeInTheDocument();
  });

  it('the success notice is translated and names the type', async () => {
    createAnswer = { data: adminOrganization({ id: 'org-9', name: 'Test Lab', kind: 'lab' }), error: null };
    const orgResult = renderOrgs([]);

    const dialog = openOnboard();
    await submit(dialog);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Test Lab (Laboratory) was created as Pending.');
    expect(orgResult.refetch).toHaveBeenCalled();
  });

  it('the form is in Arabic, including its own checks', async () => {
    await i18n.changeLanguage('ar');
    renderOrgs([]);

    fireEvent.click(screen.getByRole('button', { name: 'إضافة مختبر' }));
    const dialog = screen.getByRole('dialog', { name: 'إضافة منظمة' });
    fireEvent.change(within(dialog).getByLabelText(/البريد الإلكتروني لجهة الاتصال/), { target: { value: 'bad' } });
    fireEvent.change(within(dialog).getByLabelText(/اسم المنظمة/), { target: { value: 'Test Lab' } });
    fireEvent.submit(within(dialog).getByRole('button', { name: 'إنشاء المنظمة' }).closest('form') as HTMLFormElement);

    expect(within(dialog).getByRole('alert')).toHaveTextContent('البريد الإلكتروني لجهة الاتصال غير صحيح.');
    const text = Array.from(dialog.querySelectorAll('label, legend, h2, p, button, [role="alert"]'))
      .map((el) => el.textContent ?? '')
      .join(' ');
    expect(text).not.toMatch(/[A-Za-z]{3,}/);
  });
});
