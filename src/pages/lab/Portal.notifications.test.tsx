import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'lab-user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { NOTIFICATIONS_CHANGED_EVENT } from '../../lib/notification-events';
import { supabase } from '../../lib/supabase';
import { LabNotifications, LabQueue } from './Portal';
import { labPortalData } from './test-fixtures';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const rows = [
  { id: 'n1', type: 'lab_result', title: 'New lab order', body: 'LAB-001 · Test Patient', action_url: '/lab/queue', is_read: false, created_at: minutesAgo(5) },
  { id: 'n2', type: 'lab_result', title: 'New imaging order', body: 'ACC-9 · CT Chest · Test Patient', action_url: '/lab/imaging/orders', is_read: false, created_at: minutesAgo(90) },
  { id: 'n3', type: 'system', title: 'Report reviewed', body: 'ACC-7 · MRI Knee · Dr Test', action_url: 'https://evil.example/x', is_read: true, created_at: '2026-11-01T06:30:00Z' },
];

let list: ReturnType<typeof createSupabaseQueryBuilder>;
let count: ReturnType<typeof createSupabaseQueryBuilder>;
let update: ReturnType<typeof createSupabaseQueryBuilder>;
const updateCalls = vi.fn();

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const renderAt = (path: string) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({ data: labPortalData(), loading: false, error: null, refetch: vi.fn() });
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/lab/notifications" element={<LabNotifications />} />
        <Route path="/lab/queue" element={<LabQueue />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
};

beforeEach(() => {
  list = createSupabaseQueryBuilder({ data: rows, error: null });
  count = createSupabaseQueryBuilder({ data: null, error: null, count: 2 });
  update = createSupabaseQueryBuilder({ data: [{ id: 'n1' }, { id: 'n2' }], error: null });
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

describe('Lab notifications (QA-466)', () => {
  it('the bell shows the unread count and opens the Notifications page', async () => {
    renderAt('/lab/queue');
    const header = screen.getByRole('banner');

    const bell = await within(header).findByRole('button', { name: 'Notifications, 2 unread' });
    expect(count.eq).toHaveBeenCalledWith('user_id', 'lab-user-1');
    expect(count.eq).toHaveBeenCalledWith('is_read', false);
    expect(count.eq).toHaveBeenCalledWith('is_deleted', false);
    fireEvent.click(bell);
    expect(await screen.findByTestId('lab-notifications-page')).toBeInTheDocument();
  });

  it('the side menu has Notifications with the unread count', async () => {
    renderAt('/lab/queue');
    const menu = screen.getAllByRole('navigation')[0];

    const item = within(menu).getByRole('button', { name: /Notifications/ });
    await waitFor(() => expect(item).toHaveTextContent('2'));
  });

  it("lists the person's own notifications, newest first, in the page language", async () => {
    renderAt('/lab/notifications');
    const items = await screen.findAllByTestId('notification-row');

    expect(items.map((item) => within(item).getAllByText(/./)[0].textContent)).toEqual([
      'New lab order',
      'New imaging order',
      'Report reviewed',
    ]);
    expect(items.map((item) => within(item).queryByText('Unread') !== null)).toEqual([true, true, false]);
    expect(list.eq).toHaveBeenCalledWith('user_id', 'lab-user-1');
    expect(list.eq).toHaveBeenCalledWith('is_deleted', false);
    expect(within(items[0]).getByText('LAB-001 · Test Patient')).toBeInTheDocument();
    // Older than a week: the Dubai date and time (06:30 UTC is 10:30 in Dubai).
    expect(within(items[2]).getByText('Nov 1, 2026 · 10:30')).toBeInTheDocument();
  });

  it('only follows links to lab pages, and opening one marks it read', async () => {
    renderAt('/lab/notifications');
    const items = await screen.findAllByTestId('notification-row');

    expect(within(items[1]).getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/lab/imaging/orders');
    expect(within(items[2]).queryByRole('link')).toBeNull();
    fireEvent.click(within(items[0]).getByRole('link', { name: 'Open' }));
    expect(update.in).toHaveBeenCalledWith('id', ['n1']);
    await waitFor(() => expect(screen.getByRole('main')).toBeInTheDocument());
  });

  it('marks all as read, checks what changed and tells the bell', async () => {
    const announced = vi.fn();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, announced);
    renderAt('/lab/notifications');
    await screen.findAllByTestId('notification-row');

    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));

    await waitFor(() => expect(screen.queryByText('Unread')).not.toBeInTheDocument());
    expect(update.in).toHaveBeenCalledWith('id', ['n1', 'n2']);
    expect(update.eq).toHaveBeenCalledWith('user_id', 'lab-user-1');
    expect(announced).toHaveBeenCalled();
    window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, announced);
  });

  it('says so when nothing was changed', async () => {
    update = createSupabaseQueryBuilder({ data: [], error: null });
    renderAt('/lab/notifications');
    const items = await screen.findAllByTestId('notification-row');

    fireEvent.click(within(items[0]).getByRole('button', { name: 'Mark as read' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not update the notifications');
    expect(within(items[0]).getByText('Unread')).toBeInTheDocument();
  });

  it('dismisses one notification', async () => {
    update = createSupabaseQueryBuilder({ data: [{ id: 'n2' }], error: null });
    renderAt('/lab/notifications');
    const items = await screen.findAllByTestId('notification-row');

    fireEvent.click(within(items[1]).getByRole('button', { name: 'Dismiss "New imaging order"' }));

    await waitFor(() => expect(screen.getAllByTestId('notification-row')).toHaveLength(2));
    expect(update.in).toHaveBeenCalledWith('id', ['n2']);
    expect(updateCalls).toHaveBeenCalledWith({ is_deleted: true });
  });

  it('filters the unread ones and shows an empty state', async () => {
    list = createSupabaseQueryBuilder({ data: [rows[2]], error: null });
    renderAt('/lab/notifications');
    await screen.findAllByTestId('notification-row');

    fireEvent.click(screen.getByRole('button', { name: 'Unread (0)' }));

    expect(screen.getByText('No unread notifications')).toBeInTheDocument();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderAt('/lab/notifications');
    const items = await screen.findAllByTestId('notification-row');

    expect(within(items[0]).getByText('طلب مختبر جديد')).toBeInTheDocument();
    expect(within(items[1]).getByText('طلب أشعة جديد')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تعليم الكل كمقروء' })).toBeInTheDocument();
    expect(await within(screen.getByRole('banner')).findByRole('button', { name: 'الإشعارات، إشعاران غير مقروءين' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('الإشعارات');
  });

  it('shows the critical-result escalation in the page language (QA-618)', async () => {
    const escalation = {
      id: 'n9',
      type: 'alert',
      title: 'Critical result not acknowledged',
      body: 'A critical lab result on order LAB-9 has not been acknowledged by the doctor after 60 minutes.',
      action_url: '/lab/notifications',
      is_read: false,
      created_at: minutesAgo(1),
    };
    vi.mocked(supabase.from).mockImplementation(((table: string) => {
      if (table !== 'notifications') return createSupabaseQueryBuilder({ data: [], error: null });
      const builder = createSupabaseQueryBuilder({ data: [escalation], error: null });
      builder.select = vi.fn((_columns: string, options?: { head?: boolean }) =>
        options?.head ? count : createSupabaseQueryBuilder({ data: [escalation], error: null })
      );
      return builder;
    }) as never);
    await i18n.changeLanguage('ar');
    renderAt('/lab/notifications');
    const [item] = await screen.findAllByTestId('notification-row');
    expect(within(item).getByText('لم يتم تأكيد الاطلاع على نتيجة حرجة')).toBeInTheDocument();
  });
});
