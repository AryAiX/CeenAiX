import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';
import { createSupabaseQueryBuilder } from '../test/supabase-mock';

vi.mock('../lib/auth-context', () => ({ useAuth: vi.fn(() => ({ user: { id: 'pharmacist-1' } })) }));
vi.mock('../lib/supabase', () => ({ supabase: { from: vi.fn() } }));

import { supabase } from '../lib/supabase';
import { announceNotificationsChanged } from '../lib/notification-events';
import { PharmacyNotificationBell } from './PharmacyNotificationBell';

const countResult = (count: number) => createSupabaseQueryBuilder({ data: null, error: null, count });

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('PharmacyNotificationBell (QA-315)', () => {
  it('links to Notifications and shows the unread count of the signed-in person', async () => {
    const builder = countResult(3);
    vi.mocked(supabase.from).mockReturnValue(builder as never);
    render(
      <MemoryRouter>
        <PharmacyNotificationBell />
      </MemoryRouter>
    );
    const bell = await screen.findByRole('link', { name: 'Notifications, 3 unread' });
    expect(bell).toHaveAttribute('href', '/pharmacy/notifications');
    expect(bell).toHaveTextContent('3');
    expect(builder.eq).toHaveBeenCalledWith('user_id', 'pharmacist-1');
    expect(builder.eq).toHaveBeenCalledWith('is_read', false);
  });

  it('reloads the count when a page marks notifications read', async () => {
    vi.mocked(supabase.from).mockReturnValue(countResult(2) as never);
    render(
      <MemoryRouter>
        <PharmacyNotificationBell />
      </MemoryRouter>
    );
    await screen.findByRole('link', { name: 'Notifications, 2 unread' });
    vi.mocked(supabase.from).mockReturnValue(countResult(0) as never);
    act(() => announceNotificationsChanged());
    await waitFor(() => expect(screen.getByRole('link', { name: 'Notifications' })).not.toHaveTextContent(/\d/));
  });

  it('is named in Arabic', async () => {
    await i18n.changeLanguage('ar');
    vi.mocked(supabase.from).mockReturnValue(countResult(1) as never);
    render(
      <MemoryRouter>
        <PharmacyNotificationBell />
      </MemoryRouter>
    );
    expect(await screen.findByRole('link', { name: 'الإشعارات، إشعار واحد غير مقروء' })).toBeInTheDocument();
  });
});
