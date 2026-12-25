import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';

vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: vi.fn(() => Promise.resolve({ data: { total: 0, rows: [] }, error: null })), from: vi.fn() },
}));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'admin-1' }, profile: { full_name: 'Test Admin' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return {
    ...actual,
    useAdminOrganizations: vi.fn(),
    useAdminCompliance: vi.fn(),
    useAdminSystemHealth: vi.fn(),
    useAdminInsurancePlans: vi.fn(),
  };
});

import * as hooks from '../../hooks';
import i18n from '../../i18n';
import { NOTIFICATIONS_CHANGED_EVENT } from '../../lib/notification-events';
import { supabase } from '../../lib/supabase';
import { AdminNotifications, AdminPlatformSettings } from './Portal';
import { emptyAdminHooks } from './test-fixtures';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const notification = (id: string, title: string, body: string | null, action_url: string, more: object = {}) => ({
  id,
  type: 'alert',
  title,
  body,
  action_url,
  is_read: false,
  created_at: minutesAgo(5),
  ...more,
});

const rows = [
  notification('n1', 'Health check failed', 'Sign-in', '/admin/system-health'),
  notification('n2', 'Licence expires soon', 'Dr Test · DHA-T-1 · 2027-01-20', '/admin/doctors'),
  notification('n3', 'Licence to review', 'Dr Test · DHA-T-1', '/admin/doctors'),
  notification('n4', 'New organization', 'Test Clinic · Dubai', '/admin/organizations'),
  notification('n5', 'Incident opened', 'Test incident', '/admin/compliance'),
  notification('n6', 'NABIDH submissions failed', 'Test Clinic', '/admin/nabidh'),
  notification('n7', 'Health monitor stopped', null, '/admin/system-health'),
  notification('n8', 'Something else', 'x', '/clinic/dashboard', { is_read: true, created_at: '2026-11-01T06:30:00Z' }),
];

let list: ReturnType<typeof createSupabaseQueryBuilder>;
let count: ReturnType<typeof createSupabaseQueryBuilder>;
let update: ReturnType<typeof createSupabaseQueryBuilder>;
const updateCalls = vi.fn();

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const renderAt = (path: string) => {
  const results = emptyAdminHooks();
  for (const name of ['useAdminOrganizations', 'useAdminCompliance', 'useAdminSystemHealth', 'useAdminInsurancePlans'] as const) {
    vi.mocked(hooks[name] as unknown as () => unknown).mockReturnValue(results[name]);
  }
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/notifications" element={<AdminNotifications />} />
        <Route path="/admin/platform-settings" element={<AdminPlatformSettings />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
};

const items = () => screen.findAllByTestId('notification-row');

beforeEach(() => {
  list = createSupabaseQueryBuilder({ data: rows, error: null });
  count = createSupabaseQueryBuilder({ data: null, error: null, count: 7 });
  update = createSupabaseQueryBuilder({ data: rows.slice(0, 7).map(({ id }) => ({ id })), error: null });
  vi.mocked(supabase.from).mockImplementation(((table: string) => {
    if (table !== 'notifications') return createSupabaseQueryBuilder({ data: [], error: null });
    const builder = createSupabaseQueryBuilder({ data: rows, error: null });
    builder.select = vi.fn((_columns: string, options?: { head?: boolean }) => (options?.head ? count : list));
    builder.update = vi.fn((patch: unknown) => {
      updateCalls(patch);
      return update;
    });
    return builder;
  }) as never);
});

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Admin notifications (QA-630)', () => {
  it("the bell shows the admin's own unread count and opens Notifications, not the audit log", async () => {
    renderAt('/admin/platform-settings');

    const bell = await within(screen.getByRole('banner')).findByRole('link', { name: 'Notifications, 7 unread' });
    expect(bell).toHaveTextContent('7');
    expect(count.eq).toHaveBeenCalledWith('user_id', 'admin-1');
    expect(count.eq).toHaveBeenCalledWith('is_read', false);
    expect(count.eq).toHaveBeenCalledWith('is_deleted', false);
    expect(screen.queryByRole('button', { name: 'Open audit log' })).not.toBeInTheDocument();
    fireEvent.click(bell);
    expect(await screen.findByTestId('admin-notifications-page')).toBeInTheDocument();
  });

  it('the side menu has Notifications with the unread count, and still has Audit Logs', async () => {
    renderAt('/admin/platform-settings');
    const side = within(screen.getByRole('complementary'));

    const item = side.getByRole('link', { name: /Notifications/ });
    expect(item).toHaveAttribute('href', '/admin/notifications');
    await waitFor(() => expect(item).toHaveTextContent('7'));
    expect(side.getByRole('link', { name: 'Audit Logs' })).toHaveAttribute('href', '/admin/audit');
  });

  it('lists every kind, with dates and times for Dubai', async () => {
    renderAt('/admin/notifications');
    const shown = await items();

    expect(shown).toHaveLength(8);
    expect(list.eq).toHaveBeenCalledWith('user_id', 'admin-1');
    expect(list.eq).toHaveBeenCalledWith('is_deleted', false);
    expect(shown[1]).toHaveTextContent('Dr Test · DHA-T-1 · Jan 20, 2027');
    expect(within(shown[7]).getByText('Nov 1, 2026 · 10:30')).toBeInTheDocument();
    expect(document.title).toBe('Notifications · CeenAiX Admin');
  });

  it('only follows links to admin pages, and opening one marks it read', async () => {
    renderAt('/admin/notifications');
    const shown = await items();

    expect(within(shown[7]).queryByRole('link')).toBeNull();
    fireEvent.click(within(shown[5]).getByRole('link', { name: 'Open' }));
    expect(update.in).toHaveBeenCalledWith('id', ['n6']);
    expect(updateCalls).toHaveBeenCalledWith({ is_read: true });
    expect(await screen.findByTestId('where')).toHaveTextContent('/admin/nabidh');
  });

  it('marks all as read, for this admin only, and tells the bell', async () => {
    const announced = vi.fn();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, announced);
    renderAt('/admin/notifications');
    await items();

    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));

    await waitFor(() => expect(screen.queryByText('Unread')).not.toBeInTheDocument());
    expect(update.in).toHaveBeenCalledWith('id', ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7']);
    expect(update.eq).toHaveBeenCalledWith('user_id', 'admin-1');
    expect(announced).toHaveBeenCalled();
    window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, announced);
  });

  it('dismisses one, and says so when nothing was changed', async () => {
    update = createSupabaseQueryBuilder({ data: [{ id: 'n5' }], error: null });
    renderAt('/admin/notifications');
    await items();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss "Incident opened"' }));
    await waitFor(() => expect(screen.getAllByTestId('notification-row')).toHaveLength(7));
    expect(updateCalls).toHaveBeenCalledWith({ is_deleted: true });

    update = createSupabaseQueryBuilder({ data: [], error: null });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss "New organization"' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not update the notifications');
    expect(screen.getAllByTestId('notification-row')).toHaveLength(7);
  });

  it('says so when the list cannot be loaded, and tries again', async () => {
    list = createSupabaseQueryBuilder({ data: null, error: { message: 'raw database text' } });
    renderAt('/admin/notifications');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load the notifications');
    expect(document.body).not.toHaveTextContent('raw database text');
    expect(screen.queryByText('No notifications yet')).not.toBeInTheDocument();
    list = createSupabaseQueryBuilder({ data: rows, error: null });
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await items()).toHaveLength(8);
  });

  it('is in Arabic: titles, the service, the date and the numbers', async () => {
    await i18n.changeLanguage('ar');
    renderAt('/admin/notifications');
    const shown = await items();

    expect(shown[0]).toHaveTextContent('فشل فحص الصحة');
    expect(shown[0]).toHaveTextContent('تسجيل الدخول');
    expect(shown[1]).toHaveTextContent('ترخيص يوشك على الانتهاء');
    expect(shown[1]).toHaveTextContent('٢٠ يناير ٢٠٢٧');
    expect(shown.slice(2, 7).map((row) => within(row).getAllByText(/./)[0].textContent)).toEqual([
      'ترخيص بحاجة إلى مراجعة',
      'مؤسسة جديدة',
      'تم فتح حادثة',
      'تعذّر الإرسال إلى نابض',
      'توقف نظام مراقبة الصحة',
    ]);
    expect(screen.getByRole('button', { name: 'غير المقروءة (٧)' })).toBeInTheDocument();
    expect(
      await within(screen.getByRole('banner')).findByRole('link', { name: 'الإشعارات، ٧ إشعارات غير مقروءة' })
    ).toBeInTheDocument();
  });
});
