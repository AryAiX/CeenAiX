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
import type { AdminUserRow } from '../../types';
import { AdminUsers } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminUser, emptyAdminHooks, manyAdminUsers, queryResult, usersPageAnswer } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);

/** Answers the list from `users`; the old frame hook answers with the newest 120 only. */
const renderUsers = (users: AdminUserRow[], { failList = false } = {}) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult(users.slice(0, 120)) as never);
  rpcMock.mockImplementation(((name: string, args?: Record<string, unknown>) => {
    if (name !== 'admin_list_users_page') return Promise.resolve({ data: null, error: null });
    if (failList) return Promise.resolve({ data: null, error: { message: 'permission denied for function', code: '42501' } });
    return Promise.resolve(usersPageAnswer(users, args));
  }) as never);
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <Routes>
        <Route path="/admin/users" element={<AdminUsers />} />
      </Routes>
    </MemoryRouter>
  );
};

const listCalls = () => rpcMock.mock.calls.filter(([name]) => name === 'admin_list_users_page').map(([, args]) => args);
const lastListCall = () => listCalls()[listCalls().length - 1];
const main = () => screen.getByRole('main');
const tableRows = () => within(main()).getAllByRole('row').slice(1);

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

describe('Users list: every user, 50 at a time (QA-473)', () => {
  it('shows 50 of all users and loads the next 50 on Show more', async () => {
    renderUsers(manyAdminUsers(130));

    await within(main()).findByText('Showing 50 of 130 users');
    expect(tableRows()).toHaveLength(50);
    expect(listCalls()[0]).toEqual({ p_search: null, p_role: null, p_limit: 50, p_offset: 0 });

    await act(async () => {
      fireEvent.click(within(main()).getByRole('button', { name: 'Show more (80 left)' }));
    });
    await within(main()).findByText('Showing 100 of 130 users');
    expect(lastListCall()).toEqual({ p_search: null, p_role: null, p_limit: 50, p_offset: 50 });
    expect(tableRows()).toHaveLength(100);

    await act(async () => {
      fireEvent.click(within(main()).getByRole('button', { name: 'Show more (30 left)' }));
    });
    await within(main()).findByText('Showing 130 of 130 users');
    expect(within(main()).queryByRole('button', { name: /show more/i })).not.toBeInTheDocument();
  });

  it('finds a user older than the newest 120, searching on the server with extra spaces ignored', async () => {
    renderUsers(manyAdminUsers(130));
    await within(main()).findByText('Showing 50 of 130 users');

    fireEvent.change(within(main()).getByRole('searchbox', { name: 'Search users' }), {
      target: { value: '  test.user.125@TEST.local  ' },
    });

    await within(main()).findByRole('cell', { name: 'Test User 125' });
    expect(lastListCall()).toEqual({ p_search: 'test.user.125@TEST.local', p_role: null, p_limit: 50, p_offset: 0 });
    expect(within(main()).getByText('Showing 1 of 1 user')).toBeInTheDocument();
  });

  it('a new search starts again at the first 50', async () => {
    renderUsers(manyAdminUsers(130));
    await within(main()).findByText('Showing 50 of 130 users');
    await act(async () => {
      fireEvent.click(within(main()).getByRole('button', { name: 'Show more (80 left)' }));
    });
    await within(main()).findByText('Showing 100 of 130 users');

    fireEvent.change(within(main()).getByRole('searchbox'), { target: { value: 'Test   User' } });

    await within(main()).findByText('Showing 50 of 130 users');
    expect(lastListCall()).toEqual({ p_search: 'Test User', p_role: null, p_limit: 50, p_offset: 0 });
  });

  it('no longer loads 120 users in the admin frame', async () => {
    renderUsers(manyAdminUsers(3));
    await within(main()).findByText('Showing 3 of 3 users');

    expect(hooks.useAdminUsers).not.toHaveBeenCalled();
  });

  it('says when a search matches nobody, with a Reset', async () => {
    renderUsers([adminUser()]);
    await within(main()).findByRole('cell', { name: 'Test Doctor One' });

    fireEvent.change(within(main()).getByRole('searchbox'), { target: { value: 'nobody-here' } });
    await within(main()).findByText('No users match this search.');

    await act(async () => {
      fireEvent.click(within(main()).getByRole('button', { name: 'Reset search' }));
    });
    await within(main()).findByRole('cell', { name: 'Test Doctor One' });
    expect(within(main()).getByRole('searchbox')).toHaveValue('');
  });

  it('says when there are no users at all', async () => {
    renderUsers([]);

    expect(await within(main()).findByText('No users yet.')).toBeInTheDocument();
  });

  it('a failed load gives a plain message with Try again, not the raw error', async () => {
    renderUsers([adminUser()], { failList: true });

    const alert = await within(main()).findByRole('alert');
    expect(alert).toHaveTextContent("Users couldn't be loaded.");
    expect(screen.queryByText(/permission denied/)).not.toBeInTheDocument();

    const before = listCalls().length;
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    await waitFor(() => expect(listCalls().length).toBeGreaterThan(before));
  });

  it('counts in Arabic with the right plural and Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    renderUsers(manyAdminUsers(130));

    expect(await within(main()).findByText('عرض ٥٠ من ١٣٠ مستخدمًا')).toBeInTheDocument();
    expect(within(main()).getByRole('button', { name: 'عرض المزيد (٨٠ متبقيًا)' })).toBeInTheDocument();
  });
});
