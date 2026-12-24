import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';

vi.mock('../../lib/auth-context', () => ({
  useAuth: vi.fn(() => ({ user: { id: 'officer-1' }, profile: { full_name: 'Mariam Al Hashimi' }, signOut: vi.fn() })),
}));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn(() => ({ data: null, loading: false, error: null, refetch: vi.fn() })) };
});

import { supabase } from '../../lib/supabase';
import { NOTIFICATIONS_CHANGED_EVENT } from '../../lib/notification-events';
import { InsuranceNotifications } from './Notifications';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const rows = [
  { id: 'n1', type: 'system', title: 'New pre-authorization', body: 'PA-1 · MRI knee · Demo Patient · urgent', action_url: '/insurance/preauth', is_read: false, created_at: minutesAgo(5) },
  { id: 'n2', type: 'alert', title: 'New fraud alert', body: 'FRD-1 · Demo Clinic · high', action_url: '/insurance/fraud', is_read: false, created_at: minutesAgo(60) },
  { id: 'n3', type: 'system', title: 'New claim', body: 'CLM-1 · Demo Clinic · AED 1,250', action_url: 'https://evil.example/x', is_read: true, created_at: minutesAgo(600) },
];

let list: ReturnType<typeof createSupabaseQueryBuilder>;
let update: ReturnType<typeof createSupabaseQueryBuilder>;

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/insurance/notifications']}>
      <Routes>
        <Route path="/insurance/notifications" element={<InsuranceNotifications />} />
        <Route path="/insurance/preauth" element={<p>Pre-auths page</p>} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  list = createSupabaseQueryBuilder({ data: rows, error: null });
  update = createSupabaseQueryBuilder({ data: [{ id: 'n1' }, { id: 'n2' }], error: null });
  vi.mocked(supabase.from).mockImplementation((() => {
    const builder = list;
    builder.update = vi.fn(() => update);
    return builder;
  }) as never);
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('Insurance Notifications page (QA-381)', () => {
  it("lists the signed-in person's notifications, newest first, with the unread ones marked", async () => {
    renderPage();
    const items = await screen.findAllByTestId('notification-row');
    expect(items.map((item) => within(item).getAllByText(/./)[0].textContent)).toEqual([
      'New pre-authorization',
      'New fraud alert',
      'New claim',
    ]);
    expect(items.map((item) => within(item).queryByText('Unread') !== null)).toEqual([true, true, false]);
    expect(list.eq).toHaveBeenCalledWith('user_id', 'officer-1');
    expect(list.eq).toHaveBeenCalledWith('is_deleted', false);
    expect(within(screen.getByTestId('notifications-summary')).getByText('2 unread')).toBeInTheDocument();
  });

  it('has a Notifications item in the menu and the page title', async () => {
    renderPage();
    await screen.findAllByTestId('notification-row');
    expect(within(screen.getByRole('banner')).getByText('Notifications')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Notifications/ }).length).toBeGreaterThan(0);
  });

  it('only follows links to insurance pages, and opening one marks it read', async () => {
    const user = userEvent.setup();
    renderPage();
    const items = await screen.findAllByTestId('notification-row');
    expect(within(items[2]).queryByRole('link')).toBeNull();
    const open = within(items[0]).getByRole('link', { name: 'Open' });
    expect(open).toHaveAttribute('href', '/insurance/preauth');
    await user.click(open);
    expect(await screen.findByText('Pre-auths page')).toBeInTheDocument();
    expect(update.in).toHaveBeenCalledWith('id', ['n1']);
  });

  it('filters the unread ones', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByTestId('notification-row');
    await user.click(screen.getByRole('button', { name: 'Unread (2)' }));
    expect(screen.getAllByTestId('notification-row')).toHaveLength(2);
  });

  it('marks all as read, checks the change, and tells the bell', async () => {
    const user = userEvent.setup();
    const changed = vi.fn();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, changed);
    renderPage();
    await screen.findAllByTestId('notification-row');
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(update.in).toHaveBeenCalledWith('id', ['n1', 'n2']);
    expect(update.eq).toHaveBeenCalledWith('user_id', 'officer-1');
    expect(update.select).toHaveBeenCalledWith('id');
    await waitFor(() => expect(within(screen.getByTestId('notifications-summary')).getByText('0 unread')).toBeInTheDocument());
    expect(changed).toHaveBeenCalled();
    window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, changed);
  });

  it('says so when marking read is refused (0 rows), instead of pretending', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = userEvent.setup();
    update = createSupabaseQueryBuilder({ data: [], error: null });
    renderPage();
    const items = await screen.findAllByTestId('notification-row');
    await user.click(within(items[0]).getByRole('button', { name: 'Mark as read' }));
    expect(await screen.findByText('Could not update the notifications. Try again.')).toBeInTheDocument();
    expect(within(items[0]).getByText('Unread')).toBeInTheDocument();
    consoleError.mockRestore();
  });

  it('shows a plain message when the list cannot load', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    list = createSupabaseQueryBuilder({ data: null, error: { message: 'JWT expired' } });
    renderPage();
    expect(await screen.findByText('Could not load the notifications. Try again.')).toBeInTheDocument();
    expect(screen.queryByText(/JWT expired/)).toBeNull();
    consoleError.mockRestore();
  });

  it('says plainly when there is nothing yet', async () => {
    list = createSupabaseQueryBuilder({ data: [], error: null });
    renderPage();
    expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
  });

  it('shows the page in Arabic, titles included', async () => {
    await i18n.changeLanguage('ar');
    renderPage();
    const items = await screen.findAllByTestId('notification-row');
    expect(items[0]).toHaveTextContent('طلب موافقة مسبقة جديد');
    expect(items[1]).toHaveTextContent('تنبيه احتيال جديد');
    expect(items[2]).toHaveTextContent('مطالبة جديدة');
    const summary = within(screen.getByTestId('notifications-summary'));
    expect(summary.getByText('٢')).toBeInTheDocument();
    expect(summary.getByText('إشعاران غير مقروءين')).toBeInTheDocument();
    expect(summary.getByRole('button', { name: 'تعليم الكل كمقروء' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'كل الإشعارات' })).toBeInTheDocument();
  });

  it('shows the "pre-authorization overdue" notice in the page language (QA-616)', async () => {
    const overdue = {
      id: 'n4',
      type: 'alert',
      title: 'Pre-authorization overdue',
      body: 'Pre-authorization PA-9 has passed its response target.',
      action_url: '/insurance/preauth',
      is_read: false,
      created_at: minutesAgo(2),
    };
    list = createSupabaseQueryBuilder({ data: [overdue], error: null });
    await i18n.changeLanguage('ar');
    renderPage();
    const [item] = await screen.findAllByTestId('notification-row');
    expect(item).toHaveTextContent('تجاوز طلب موافقة مسبقة موعد الرد');
    expect(item).not.toHaveTextContent('Pre-authorization overdue');
  });
});
