import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../hooks', () => ({ useUserProfile: vi.fn() }));
vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { from: vi.fn() } }));
vi.mock('../../components/auth/UaePassLinkCard', () => ({ UaePassLinkCard: () => null }));

import { useUserProfile } from '../../hooks';
import i18n from '../../i18n';
import { setAppColourBlindSafe, setAppDarkMode, startAppLook } from '../../lib/app-look';
import { useAuth } from '../../lib/auth-context';
import { supabase } from '../../lib/supabase';
import { createSupabaseQueryBuilder } from '../../test/supabase-mock';
import { PatientSettings } from './Settings';

/**
 * B-M11: the patient Settings page had tests for its error messages only (QA-568). These cover what
 * the page does: the account summary, the saved language, the switches that are not live yet, the
 * password reset link, help and support, and the phone app's look switches.
 */
const requestPasswordReset = vi.fn();
const refetch = vi.fn();
let builders: ReturnType<typeof createSupabaseQueryBuilder>[] = [];

const Where = () => {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
};

const setProfile = (overrides: Record<string, unknown> = {}) =>
  vi.mocked(useUserProfile).mockReturnValue({
    data: {
      user_id: 'patient-1',
      full_name: 'Test Patient',
      email: 'test.patient@example.test',
      phone: null,
      city: 'Dubai',
      notification_preferences: { email: false, sms: true, push: true, shareWithInsurance: true, language: 'en' },
      ...overrides,
    },
    loading: false,
    error: null,
    refetch,
  } as never);

const renderSettings = (section?: string) =>
  render(
    <MemoryRouter initialEntries={[section ? `/patient/settings?section=${section}` : '/patient/settings']}>
      <Routes>
        <Route path="/patient/settings" element={<PatientSettings />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );

const sectionBox = () => screen.getByTestId('settings-section');

beforeEach(async () => {
  await i18n.changeLanguage('en');
  window.localStorage.clear();
  builders = [];
  vi.mocked(useAuth).mockReturnValue({
    user: { id: 'patient-1', email: 'test.patient@example.test' },
    requestPasswordReset,
  } as never);
  requestPasswordReset.mockResolvedValue({ error: null });
  vi.mocked(supabase.from).mockImplementation((() => {
    const builder = createSupabaseQueryBuilder({ data: null, error: null });
    builders.push(builder);
    return builder;
  }) as never);
  setProfile();
});

afterEach(async () => {
  act(() => {
    setAppDarkMode(false);
    setAppColourBlindSafe(false);
  });
  window.localStorage.clear();
  act(() => startAppLook());
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Patient Settings page (B-M11)', () => {
  it('lists the six sections and opens one', async () => {
    const user = userEvent.setup();
    renderSettings();

    const nav = screen.getByTestId('settings-desktop-nav');
    expect(within(nav).getAllByRole('button')).toHaveLength(6);
    expect(nav).toHaveTextContent('Account settings');
    expect(nav).toHaveTextContent('Help & support');

    await user.click(within(nav).getByRole('button', { name: /Security/ }));
    expect(within(sectionBox()).getByRole('heading', { level: 2 })).toHaveTextContent('Security');
    expect(within(nav).getByRole('button', { name: /Security/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows the account details, "Not set" for an empty one, and opens the profile to edit them', async () => {
    const user = userEvent.setup();
    renderSettings('account');

    const box = sectionBox();
    expect(within(box).getByText('Full name').nextSibling).toHaveTextContent('Test Patient');
    expect(within(box).getByText('Email').nextSibling).toHaveTextContent('test.patient@example.test');
    expect(within(box).getByText('Phone').nextSibling).toHaveTextContent('Not set');
    expect(within(box).getByText('City').nextSibling).toHaveTextContent('Dubai');

    await user.click(within(box).getAllByRole('button', { name: 'Edit profile' })[0]);
    expect(screen.getByTestId('where')).toHaveTextContent('/patient/profile');
  });

  it('saves the language with the other choices kept, and switches the page to it', async () => {
    const user = userEvent.setup();
    renderSettings('language');

    await user.selectOptions(screen.getByLabelText('Language'), 'ar');

    expect(await screen.findByText('تم الحفظ')).toBeInTheDocument();
    expect(i18n.language).toBe('ar');
    expect(supabase.from).toHaveBeenCalledWith('user_profiles');
    const update = builders[0];
    expect(update.update).toHaveBeenCalledWith({
      notification_preferences: {
        email: false,
        sms: true,
        push: true,
        shareWithDoctors: true,
        shareWithPharmacy: true,
        shareWithInsurance: true,
        language: 'ar',
        largeText: false,
        highContrast: false,
      },
    });
    expect(update.eq).toHaveBeenCalledWith('user_id', 'patient-1');
    expect(refetch).toHaveBeenCalled();
  });

  it('shows the privacy choices as "Coming soon", with no switch that does nothing', () => {
    renderSettings('privacy');

    const box = sectionBox();
    expect(within(box).getAllByText('Coming soon')).toHaveLength(3);
    expect(within(box).queryAllByRole('button', { pressed: true })).toHaveLength(0);
    expect(within(box).queryAllByRole('button', { pressed: false })).toHaveLength(0);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  // Push has its own tests (Settings.push.test.tsx, QA-632).
  it('shows email and SMS notifications as "Coming soon"', () => {
    renderSettings('notifications');

    expect(within(sectionBox()).getByText('Email notifications').parentElement).toHaveTextContent('Coming soon');
    expect(within(sectionBox()).getByText('SMS notifications').parentElement).toHaveTextContent('Coming soon');
  });

  it('emails a password reset link to the account email', async () => {
    const user = userEvent.setup();
    renderSettings('security');

    await user.click(screen.getByRole('button', { name: 'Email me a password reset link' }));

    expect(requestPasswordReset).toHaveBeenCalledWith('test.patient@example.test');
    expect(await screen.findByRole('alert')).toHaveTextContent('We just emailed a password reset link to');
    expect(screen.getByRole('alert')).toHaveTextContent('test.patient@example.test');
  });

  it('asks for an email first when the account has none', async () => {
    setProfile({ email: null });
    vi.mocked(useAuth).mockReturnValue({ user: { id: 'patient-1', email: '' }, requestPasswordReset } as never);
    const user = userEvent.setup();
    renderSettings('security');

    await user.click(screen.getByRole('button', { name: 'Email me a password reset link' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Add an email to your profile before requesting a password reset.');
    expect(requestPasswordReset).not.toHaveBeenCalled();
  });

  it('opens email support, bug report and the help center', async () => {
    const user = userEvent.setup();
    renderSettings('support');

    await user.click(screen.getByRole('button', { name: /Email support/ }));
    const email = screen.getByRole('link', { name: /Open email/ });
    expect(email.getAttribute('href')).toMatch(/^mailto:support@ceenaix\.com\?/);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('link', { name: /Open email/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Report a bug/ }));
    expect(screen.getByRole('link', { name: /bug report/i }).getAttribute('href')).toMatch(/^mailto:bugs@ceenaix\.com\?/);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: /Help center/ }));
    expect(screen.getByRole('dialog', { name: 'Help center' })).toBeInTheDocument();
  });

  it('has no dark mode or colour-blind switches on the website', () => {
    renderSettings('language');
    expect(screen.queryByTestId('app-appearance')).not.toBeInTheDocument();
  });

  it('in the phone app, switches dark mode and colour-blind safe colours on this phone', async () => {
    window.localStorage.setItem('ceenaix.appLook', '1');
    act(() => startAppLook());
    const user = userEvent.setup();
    renderSettings('language');

    const dark = screen.getByRole('switch', { name: 'Dark mode' });
    await user.click(dark);
    expect(dark).toHaveAttribute('aria-checked', 'true');
    expect(window.localStorage.getItem('ceenaix.app.darkMode')).toBe('1');

    const colourBlind = screen.getByRole('switch', { name: 'Colour-blind safe colours' });
    await user.click(colourBlind);
    expect(colourBlind).toHaveAttribute('aria-checked', 'true');
    // These look choices stay on the phone; nothing is saved to the account.
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderSettings('account');

    expect(screen.getByRole('heading', { level: 1, name: 'الإعدادات' })).toBeInTheDocument();
    expect(within(sectionBox()).getByRole('heading', { level: 2 })).toHaveTextContent('إعدادات الحساب');
    expect(within(sectionBox()).getByText('الهاتف').nextSibling).toHaveTextContent('غير محدد');
  });
});
