import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/auth-context', () => ({ useAuth: vi.fn() }));

import { APP_LOGOUT_REQUEST_EVENT } from '../../components/PortalShell';
import i18n from '../../i18n';
import { setAppColourBlindSafe, setAppDarkMode, setAppUnreadMessages, startAppLook } from '../../lib/app-look';
import { useAuth } from '../../lib/auth-context';
import { PatientAppMenu } from './AppMenu';

/** B-M11: the phone app's Menu page had no test. */
const Where = () => {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
};

const renderMenu = () =>
  render(
    <MemoryRouter initialEntries={['/patient/menu']}>
      <Routes>
        <Route path="/patient/menu" element={<PatientAppMenu />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );

const useAppLookOn = (on: boolean) => {
  if (on) window.localStorage.setItem('ceenaix.appLook', '1');
  else window.localStorage.removeItem('ceenaix.appLook');
  act(() => startAppLook());
};

beforeEach(async () => {
  await i18n.changeLanguage('en');
  window.localStorage.clear();
  vi.mocked(useAuth).mockReturnValue({
    user: { id: 'patient-1', email: 'test.patient@example.test' },
    profile: { full_name: 'Test Patient', first_name: 'Test' },
  } as never);
  useAppLookOn(true);
});

afterEach(async () => {
  act(() => {
    setAppDarkMode(false);
    setAppColourBlindSafe(false);
    setAppUnreadMessages(0);
  });
  window.localStorage.clear();
  act(() => startAppLook());
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Phone app Menu page (B-M11)', () => {
  it('is only in the phone app: the website goes to the dashboard', () => {
    useAppLookOn(false);
    renderMenu();

    expect(screen.getByTestId('where')).toHaveTextContent('/patient/dashboard');
  });

  it('opens the profile from the name card', async () => {
    const user = userEvent.setup();
    renderMenu();

    const profile = screen.getByTestId('app-menu-profile');
    expect(profile).toHaveTextContent('Test Patient');
    expect(profile).toHaveTextContent('Profile');
    await user.click(profile);
    expect(screen.getByTestId('where')).toHaveTextContent('/patient/profile');
  });

  it.each([
    ['My Health', '/patient/records'],
    ['Medications', '/patient/prescriptions'],
    ['Lab Results', '/patient/lab-results'],
    ['Imaging & Scans', '/patient/imaging'],
    ['Documents', '/patient/documents'],
    ['Messages', '/patient/messages'],
    ['Insurance', '/patient/insurance'],
    ['Settings', '/patient/settings'],
  ])('the %s tile opens %s', async (label, path) => {
    const user = userEvent.setup();
    renderMenu();

    await user.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
    expect(screen.getByTestId('where')).toHaveTextContent(path);
  });

  it('shows the unread messages count on the Messages tile only when there are some', () => {
    renderMenu();
    expect(screen.getByTestId('app-menu-messages')).toHaveTextContent(/^Messages$/);

    act(() => setAppUnreadMessages(3));
    expect(screen.getByTestId('app-menu-messages')).toHaveTextContent('Messages3');
  });

  it('switches dark mode and colour-blind safe colours, and remembers them on the phone', async () => {
    const user = userEvent.setup();
    renderMenu();
    const dark = screen.getByRole('switch', { name: 'Dark mode' });
    const colourBlind = screen.getByRole('switch', { name: 'Colour-blind safe colours' });
    expect(dark).toHaveAttribute('aria-checked', 'false');

    await user.click(dark);
    expect(dark).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement).toHaveClass('cx-dark');
    expect(window.localStorage.getItem('ceenaix.app.darkMode')).toBe('1');

    await user.click(colourBlind);
    expect(colourBlind).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement).toHaveClass('cx-cb');
    expect(window.localStorage.getItem('ceenaix.app.colourBlindSafe')).toBe('1');

    await user.click(dark);
    expect(document.documentElement).not.toHaveClass('cx-dark');
  });

  it('explains colour-blind safe colours in a small box', async () => {
    const user = userEvent.setup();
    renderMenu();
    const info = screen.getByRole('button', { name: 'Learn more' });
    expect(info).toHaveAttribute('aria-expanded', 'false');

    await user.click(info);
    expect(info).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('dialog', { name: 'Colour-blind safe colours' })).toBeInTheDocument();

    await user.click(info);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks the app to log out', async () => {
    const user = userEvent.setup();
    const logout = vi.fn();
    window.addEventListener(APP_LOGOUT_REQUEST_EVENT, logout);
    renderMenu();

    await user.click(screen.getByRole('button', { name: 'Log out' }));
    expect(logout).toHaveBeenCalledTimes(1);
    window.removeEventListener(APP_LOGOUT_REQUEST_EVENT, logout);
  });

  it('is in Arabic, with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    act(() => setAppUnreadMessages(12));
    renderMenu();

    expect(screen.getByRole('navigation', { name: 'القائمة' })).toBeInTheDocument();
    expect(screen.getByTestId('app-menu-messages')).toHaveTextContent('الرسائل١٢');
    expect(screen.getByRole('switch', { name: 'الوضع الداكن' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تسجيل الخروج' })).toBeInTheDocument();
  });
});
