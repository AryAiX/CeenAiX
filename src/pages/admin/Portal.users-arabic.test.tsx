import { fireEvent, render, screen, within } from '@testing-library/react';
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
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import type { AdminUserRow } from '../../types';
import { AdminUsers } from './Portal';
import { ADMIN_CONTEXT_HOOKS, adminUser, emptyAdminHooks, queryResult, usersPageAnswer } from './test-fixtures';

const rpcMock = vi.mocked(supabase.rpc);
const ORIGINAL_TZ = process.env.TZ;
let restoreScreen: () => void = () => undefined;

// 21:30 UTC on 30 Nov is 1 Dec in Dubai, still 30 Nov in New York.
const lateJoiner = adminUser({
  user_id: 'user-late',
  full_name: 'Test Late Joiner',
  email: 'late.joiner@test.local',
  created_at: '2026-11-30T21:30:00.000Z',
  last_sign_in_at: null,
});
const suspended = adminUser({
  user_id: 'user-suspended',
  full_name: 'Test Suspended User',
  email: 'suspended.user@test.local',
  role: 'pharmacy',
  account_status: 'suspended',
});

const renderUsers = async (users: AdminUserRow[]) => {
  const results = emptyAdminHooks();
  for (const name of ADMIN_CONTEXT_HOOKS) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  // The old page read its rows from the frame; give it the same users so only the new behaviour is tested.
  vi.mocked(hooks.useAdminUsers).mockReturnValue(queryResult(users) as never);
  rpcMock.mockImplementation(((name: string, args?: Record<string, unknown>) =>
    Promise.resolve(name === 'admin_list_users_page' ? usersPageAnswer(users, args) : { data: null, error: null })) as never);
  render(
    <MemoryRouter initialEntries={['/admin/users']}>
      <Routes>
        <Route path="/admin/users" element={<AdminUsers />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findAllByText(users[0].full_name);
};

const main = () => screen.getByRole('main');

/** Text of the page without the test users' own data (name, email, city). */
const pageText = (users: AdminUserRow[]) =>
  users.reduce(
    (text, user) =>
      [user.full_name, user.email ?? '', user.city ?? ''].reduce((rest, value) => (value ? rest.split(value).join('') : rest), text),
    main().textContent ?? ''
  );

const physicalClasses = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('[class]'))
    .flatMap((el) => (el.getAttribute('class') ?? '').split(/\s+/))
    .filter((name) => /^-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r)-|^text-(left|right)$/.test(name));

beforeEach(() => {
  process.env.TZ = 'America/New_York';
  rpcMock.mockReset();
});

afterEach(async () => {
  process.env.TZ = ORIGINAL_TZ;
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Users page in Arabic (QA-475)', () => {
  it('has no English text on the page', async () => {
    await i18n.changeLanguage('ar');
    const users = [lateJoiner, suspended];
    await renderUsers(users);

    expect(pageText(users).match(/[A-Za-z]{3,}/g)).toBeNull();
    expect(within(main()).getByRole('heading', { level: 1 })).toHaveTextContent('جميع مستخدمي المنصة');
    expect(within(main()).getByText('موقوف')).toBeInTheDocument();
    expect(within(main()).getByRole('button', { name: 'إعادة التفعيل' })).toBeInTheDocument();
  });

  it('role names in the dropdown are translated', async () => {
    await i18n.changeLanguage('ar');
    await renderUsers([suspended]);

    const select = within(main()).getByRole('combobox', { name: 'دور Test Suspended User' });
    expect(within(select).getByRole('option', { name: 'صيدلية' })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'مسؤول عام' })).toBeInTheDocument();
  });

  it('uses start/end classes only (no left/right)', async () => {
    await i18n.changeLanguage('ar');
    await renderUsers([lateJoiner, suspended]);

    expect(physicalClasses(main())).toEqual([]);
  });
});

describe('Users page dates (QA-475)', () => {
  it('shows the Dubai date, and "Never" for a user who never signed in', async () => {
    await renderUsers([lateJoiner]);

    const row = within(main()).getByRole('cell', { name: 'Test Late Joiner' }).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Dec 1, 2026');
    expect(row).not.toHaveTextContent('Nov 30');
    expect(row).toHaveTextContent('Never');
  });
});

describe('Users page on a phone (QA-475)', () => {
  it('shows a card per user with role, status and the action, and no table', async () => {
    restoreScreen = mockScreen(true);
    await renderUsers([lateJoiner, suspended]);

    expect(within(main()).queryByRole('table')).not.toBeInTheDocument();
    const cards = within(main()).getAllByRole('listitem');
    expect(cards).toHaveLength(2);
    const card = cards.find((item) => item.textContent?.includes('Test Suspended User')) as HTMLElement;
    expect(within(card).getByRole('combobox')).toHaveValue('pharmacy');
    expect(within(card).getByText('Suspended')).toBeInTheDocument();

    fireEvent.click(within(card).getByRole('button', { name: 'Reactivate' }));
    expect(screen.getByRole('dialog', { name: 'Reactivate account' })).toBeInTheDocument();
  });
});
