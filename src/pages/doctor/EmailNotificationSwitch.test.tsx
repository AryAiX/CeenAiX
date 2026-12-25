import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { EmailNotificationSwitch } from './EmailNotificationSwitch';

vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn() } }));

const onSaved = vi.fn();
const answer = (result: { data: unknown; error: unknown }) => {
  const builder = createSupabaseQueryBuilder(result as never);
  vi.mocked(supabase.from).mockReturnValue(builder as never);
  return builder;
};
const show = (preferences: Record<string, unknown> | null = null) =>
  render(<EmailNotificationSwitch userId="doc-1" preferences={preferences} onSaved={onSaved} />);

beforeEach(() => vi.clearAllMocks());
afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('Doctor email notifications switch (QA-634)', () => {
  it('is on by default, and switching it off keeps the other choices', async () => {
    const builder = answer({ data: [{ user_id: 'doc-1' }], error: null });
    show({ shareCalendar: true });
    const email = screen.getByRole('switch', { name: 'Email notifications' });
    expect(email).toHaveAttribute('aria-checked', 'true');

    await userEvent.click(email);
    expect(builder.update).toHaveBeenCalledWith({ notification_preferences: { shareCalendar: true, email: false } });
    expect(builder.eq).toHaveBeenCalledWith('user_id', 'doc-1');
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(email).toHaveAttribute('aria-checked', 'false');
    expect(onSaved).toHaveBeenCalled();
  });

  it.each([
    { data: null, error: { message: 'offline' } },
    { data: [], error: null },
  ])('goes back and says so when nothing was saved', async (result) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answer(result);
    show({ email: false });
    const email = screen.getByRole('switch', { name: 'Email notifications' });
    await userEvent.click(email);
    expect(await screen.findByText('Your choice could not be saved. Please try again.')).toBeInTheDocument();
    expect(email).toHaveAttribute('aria-checked', 'false');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('speaks Arabic', async () => {
    await i18n.changeLanguage('ar');
    show();
    expect(screen.getByRole('switch', { name: 'إشعارات البريد الإلكتروني' })).toHaveAccessibleDescription(/ولا تُظهر أي تفاصيل عن المرضى/);
  });
});
