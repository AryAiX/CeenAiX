import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';

vi.mock('../../components/OpsShell', () => ({
  OpsShell: ({ children, title, subtitle }: { children: ReactNode; title?: string; subtitle?: string }) => (
    <div>
      <header data-testid="shell-header">
        <span>{title}</span>
        <span>{subtitle}</span>
      </header>
      {children}
    </div>
  ),
}));
vi.mock('../../hooks', () => ({
  usePharmacyPrescriptionQueue: vi.fn(() => ({ data: null, loading: false, error: null, refetch: vi.fn() })),
  usePharmacyUnreadMessages: vi.fn(() => 0),
}));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn(() => ({ user: { id: 'pharmacist-1' } })) }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn() } }));

import { supabase } from '../../lib/supabase';
import { NOTIFICATIONS_CHANGED_EVENT } from '../../lib/notification-events';
import { PharmacyNotifications } from './Notifications';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const rows = [
  { id: 'n1', type: 'medication', title: 'New prescription', body: 'Abud Test Patient · Amoxicillin 500 mg + 1', action_url: '/pharmacy/dispensing', is_read: false, created_at: minutesAgo(5) },
  { id: 'n2', type: 'system', title: 'Claim denied', body: 'DEMO-CLM-005 · Thiqa · AED 210.00', action_url: '/pharmacy/revenue', is_read: false, created_at: minutesAgo(60) },
  { id: 'n3', type: 'medication', title: 'Prescription picked up', body: 'Abud Test Patient · Ibuprofen 400 mg', action_url: 'https://evil.example/x', is_read: true, created_at: minutesAgo(600) },
];

let list: ReturnType<typeof createSupabaseQueryBuilder>;
let update: ReturnType<typeof createSupabaseQueryBuilder>;

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/pharmacy/notifications']}>
      <Routes>
        <Route path="/pharmacy/notifications" element={<PharmacyNotifications />} />
        <Route path="/pharmacy/dispensing" element={<p>Dispensing page</p>} />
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

describe('PharmacyNotifications page (QA-315)', () => {
  it('lists the signed-in person\'s notifications, newest first, with the unread ones marked', async () => {
    renderPage();
    const items = await screen.findAllByTestId('notification-row');
    expect(items.map((item) => within(item).getAllByText(/./)[0].textContent)).toEqual([
      'New prescription',
      'Claim denied',
      'Prescription picked up',
    ]);
    expect(items.map((item) => within(item).queryByText('Unread') !== null)).toEqual([true, true, false]);
    expect(list.eq).toHaveBeenCalledWith('user_id', 'pharmacist-1');
    expect(list.eq).toHaveBeenCalledWith('is_deleted', false);
    expect(screen.getByTestId('shell-header')).toHaveTextContent('2 unread');
  });

  it('only follows links to pharmacy pages', async () => {
    renderPage();
    const items = await screen.findAllByTestId('notification-row');
    expect(within(items[0]).getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/pharmacy/dispensing');
    expect(within(items[2]).queryByRole('link')).toBeNull();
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
    expect(update.select).toHaveBeenCalledWith('id');
    await waitFor(() => expect(screen.getByTestId('shell-header')).toHaveTextContent('0 unread'));
    expect(changed).toHaveBeenCalled();
    window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, changed);
  });

  it('says so when marking read is refused (0 rows), instead of pretending', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const user = userEvent.setup();
    update = createSupabaseQueryBuilder({ data: [], error: null });
    renderPage();
    const items = await screen.findAllByTestId('notification-row');
    await user.click(within(items[0]).getByRole('button', { name: 'Mark as read' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not update the notifications. Please try again.');
    warn.mockRestore();
  });

  it('shows a plain message when the list cannot load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    list = createSupabaseQueryBuilder({ data: null, error: { message: 'JWT expired' } });
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the notifications. Please try again.');
    expect(screen.queryByText(/JWT expired/)).toBeNull();
    warn.mockRestore();
  });

  it('shows the page in Arabic, titles included', async () => {
    await i18n.changeLanguage('ar');
    renderPage();
    const items = await screen.findAllByTestId('notification-row');
    expect(items[0]).toHaveTextContent('وصفة جديدة');
    expect(items[1]).toHaveTextContent('تم رفض المطالبة');
    expect(screen.getByRole('button', { name: 'تعليم الكل كمقروء' })).toBeInTheDocument();
  });

  it('says plainly when there is nothing yet', async () => {
    list = createSupabaseQueryBuilder({ data: [], error: null });
    renderPage();
    expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
  });
});

describe('PharmacyNotifications layout like the patient page (QA-317)', () => {
  it('uses the full width, with no narrow centred column', async () => {
    renderPage();
    await screen.findAllByTestId('notification-row');
    const page = screen.getByTestId('pharmacy-notifications-page');
    const classes = [page, ...Array.from(page.querySelectorAll('[class]'))].map((el) => el.getAttribute('class') ?? '');
    expect(classes.filter((c) => /(^|\s)(mx-auto|max-w-(xl|2xl|3xl|4xl|5xl))(\s|$)/.test(c))).toEqual([]);
  });

  it('shows a summary card with the unread count, Refresh and Mark all as read', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByTestId('notification-row');
    const summary = within(screen.getByTestId('notifications-summary'));
    expect(summary.getByText('Unread notifications')).toBeInTheDocument();
    expect(summary.getByText('2')).toBeInTheDocument();
    expect(summary.getByRole('button', { name: 'Mark all as read' })).toBeEnabled();
    expect(list.limit).toHaveBeenCalledTimes(1);
    await user.click(summary.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(list.limit).toHaveBeenCalledTimes(2));
  });

  it('puts the list in its own titled card with the filters', async () => {
    renderPage();
    await screen.findAllByTestId('notification-row');
    const section = screen.getByRole('region', { name: 'All notifications' });
    expect(within(section).getAllByTestId('notification-row')).toHaveLength(3);
    expect(within(section).getByRole('button', { name: 'Unread (2)' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows the summary and the badges in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderPage();
    await screen.findAllByTestId('notification-row');
    const summary = within(screen.getByTestId('notifications-summary'));
    expect(summary.getByText('الإشعارات غير المقروءة')).toBeInTheDocument();
    expect(summary.getByText('٢')).toBeInTheDocument();
    expect(summary.getByRole('button', { name: 'تحديث' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'كل الإشعارات' })).toBeInTheDocument();
    expect(screen.getAllByText('غير مقروء')).toHaveLength(2);
  });
});
