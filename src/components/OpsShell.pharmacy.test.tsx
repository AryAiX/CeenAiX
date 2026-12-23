import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Pill } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n';

vi.mock('../lib/auth-context', () => ({ useAuth: vi.fn() }));
vi.mock('../hooks/use-pharmacy-notifications', () => ({ usePharmacyUnreadNotifications: vi.fn(() => 4) }));
// QA-601: the pharmacy shown on the sidebar card (null: not loaded / no pharmacy)
let pharmacyIdentity: unknown = null;
vi.mock('../hooks/use-pharmacy-identity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../hooks/use-pharmacy-identity')>()),
  usePharmacyIdentity: () => ({ data: pharmacyIdentity, loading: false, error: null, refetch: () => undefined }),
}));

import { useAuth } from '../lib/auth-context';
import { OpsShell } from './OpsShell';
import { PHARMACY_NAV_ITEMS } from '../pages/pharmacy/navItems';

const navItems = [
  { href: '/pharmacy/dashboard', label: 'Dashboard', icon: Pill, section: 'main' as const },
  { href: '/pharmacy/dispensing', label: 'Prescriptions', icon: Pill, section: 'main' as const, badge: 3 },
];

const renderShell = (path = '/pharmacy/dashboard') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <OpsShell title="Pharmacy dashboard" subtitle="QA Test Pharmacy · Nov 30, 2026" navItems={navItems} variant="pharmacy">
        <p>Page content</p>
      </OpsShell>
    </MemoryRouter>
  );

/** QA-601: sign out is in the account menu on every screen size. */
const openTopSignOut = async (user: ReturnType<typeof userEvent.setup>, signOutLabel = 'Sign out') => {
  await user.click(screen.getByTestId('pharmacy-account-menu'));
  await user.click(screen.getByRole('menuitem', { name: signOutLabel }));
};

beforeEach(() => {
  vi.clearAllMocks();
  pharmacyIdentity = null;
  vi.mocked(useAuth).mockReturnValue({
    profile: { full_name: 'Abud Test', role: 'pharmacy' },
    user: { email: 'pharmacy-portal-abud@test.com' },
    signOut: vi.fn().mockResolvedValue({ error: null }),
  } as never);
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('OpsShell pharmacy frame (QA-307)', () => {
  it('shows the signed-in person, not a made-up pharmacy, licence or status', () => {
    renderShell();
    expect(screen.getByTestId('pharmacy-user-card')).toHaveTextContent('Abud TestPharmacy team');
    const page = document.body.textContent ?? '';
    for (const madeUp of [
      'Al Shifa Pharmacy',
      'الشفاء للصيدلة',
      'Al Barsha',
      'DHA Licensed',
      'Head Pharmacist',
      'Active shift',
      'DHA COMPLIANT',
      'DHA-PHARM-2019-003481',
      'Live prescription queue',
      'DB-bound',
      'DHA sync ready',
      'synced from Supabase',
    ]) {
      expect(page).not.toContain(madeUp);
    }
    expect(page).not.toContain('✅');
  });

  it('shows the page caption the page gives, and nothing made up when there is none', () => {
    const { unmount } = renderShell();
    expect(screen.getByText('QA Test Pharmacy · Nov 30, 2026')).toBeInTheDocument();
    unmount();
    render(
      <MemoryRouter>
        <OpsShell title="Pharmacy" navItems={navItems} variant="pharmacy">
          <p>x</p>
        </OpsShell>
      </MemoryRouter>
    );
    expect(screen.queryByText('Live operations')).toBeNull();
  });

  it('shows the person card in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderShell();
    expect(screen.getByTestId('pharmacy-user-card')).toHaveTextContent('فريق الصيدلية');
  });
});

describe('OpsShell pharmacy top bar (QA-308)', () => {
  it('has no buttons that do nothing: no barcode, manual Rx, bell or menu arrow without a menu', () => {
    renderShell();
    const top = screen.getByTestId('pharmacy-top-actions');
    // Only the language toggle (QA-309) and the account menu (QA-601, which has Sign out).
    expect(Array.from(top.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') || b.textContent)).toEqual([
      'EN',
      'عربي',
      'Account menu',
    ]);
    expect(screen.getByTestId('pharmacy-account-menu')).toHaveAttribute('aria-haspopup', 'menu');
    expect(screen.queryByText('Scan Barcode')).toBeNull();
    expect(screen.queryByText('New Manual Rx')).toBeNull();
    expect(top).toHaveTextContent('ATAbud Test');
  });

  it('shows initials for a one-word Arabic name', () => {
    vi.mocked(useAuth).mockReturnValue({ profile: { full_name: 'مريم' }, user: null, signOut: vi.fn() } as never);
    renderShell();
    expect(screen.getByTestId('pharmacy-top-actions')).toHaveTextContent('مر');
  });
});

describe('OpsShell pharmacy language and sign-out (QA-309)', () => {
  it('has a language toggle that switches the portal to Arabic and back', async () => {
    const user = userEvent.setup();
    renderShell();
    const toggle = within(screen.getByRole('group', { name: 'Language' }));
    await user.click(toggle.getByRole('button', { name: 'عربي' }));
    expect(i18n.language).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByTestId('pharmacy-user-card')).toHaveTextContent('فريق الصيدلية');
    await user.click(within(screen.getByRole('group', { name: 'اللغة' })).getByRole('button', { name: 'EN' }));
    expect(i18n.language).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('can sign out from the top bar (the sidebar is hidden on a phone and tablet)', async () => {
    const user = userEvent.setup();
    renderShell();
    // the account menu is in the top bar on every screen size
    expect(screen.getByTestId('pharmacy-account-menu')).not.toHaveClass('lg:hidden');
    await openTopSignOut(user);
    expect(screen.getByText('Are you sure you want to sign out?')).toBeInTheDocument();
  });
});

describe('OpsShell pharmacy texts and sign-out dialog (QA-310)', () => {
  const renderWithPharmacyMenu = () =>
    render(
      <MemoryRouter initialEntries={['/pharmacy/dashboard']}>
        <OpsShell title="Pharmacy" navItems={PHARMACY_NAV_ITEMS(i18n.t, { prescriptions: 2 })} variant="pharmacy">
          <p>x</p>
        </OpsShell>
      </MemoryRouter>
    );

  it('shows the menu, the section titles and the collapse button in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderWithPharmacyMenu();
    for (const label of ['لوحة التحكم', 'الوصفات', 'المخزون', 'الرسائل', 'التقارير', 'الإيرادات', 'صيدليتي', 'الإعدادات']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    for (const title of ['الرئيسية', 'التحليلات', 'الحساب']) expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'طي القائمة' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/MAIN|ANALYTICS|ACCOUNT|PHARMACY PORTAL/);
  });

  it('shows the waiting-prescriptions badge once per menu, on Prescriptions only', () => {
    renderWithPharmacyMenu();
    const sidebar = document.querySelector('aside') as HTMLElement;
    expect(within(sidebar).getAllByText('2')).toHaveLength(1);
    expect(within(sidebar).getByText('Prescriptions').parentElement).toHaveTextContent('Prescriptions2');
  });

  it('asks in a real dialog that starts on Cancel and closes with Escape', async () => {
    const user = userEvent.setup();
    renderShell();
    await openTopSignOut(user);
    const dialog = screen.getByRole('alertdialog', { name: 'Sign out' });
    expect(dialog).toHaveAccessibleDescription('Are you sure you want to sign out?');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('says so when signing out fails', async () => {
    const user = userEvent.setup();
    vi.mocked(useAuth).mockReturnValue({
      profile: { full_name: 'Abud Test' },
      user: null,
      signOut: vi.fn().mockResolvedValue({ error: new Error('network') }),
    } as never);
    renderShell();
    await openTopSignOut(user);
    await user.click(screen.getByRole('button', { name: 'Yes, sign out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not sign out. Please try again.');
  });

  it('shows the dialog in Arabic', async () => {
    const user = userEvent.setup();
    await i18n.changeLanguage('ar');
    renderShell();
    await openTopSignOut(user, 'تسجيل الخروج');
    const dialog = screen.getByRole('alertdialog', { name: 'تسجيل الخروج' });
    expect(within(dialog).getByRole('button', { name: 'نعم، تسجيل الخروج' })).toBeInTheDocument();
  });
});

describe('OpsShell pharmacy menu links and right to left (QA-311)', () => {
  const renderAt = (path: string) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <OpsShell title="Pharmacy" navItems={PHARMACY_NAV_ITEMS(i18n.t, {})} variant="pharmacy">
          <p>x</p>
        </OpsShell>
      </MemoryRouter>
    );

  it('makes the menu items real links and marks the current page, also on a sub-page', () => {
    renderAt('/pharmacy/inventory/batch-1');
    const sidebar = within(screen.getAllByRole('navigation', { name: 'Menu' })[0]);
    const inventory = sidebar.getByRole('link', { name: /Inventory/ });
    expect(inventory).toHaveAttribute('href', '/pharmacy/inventory');
    expect(inventory).toHaveAttribute('aria-current', 'page');
    expect(sidebar.getByRole('link', { name: /Dashboard/ })).not.toHaveAttribute('aria-current');
    // The phone / tablet menu too.
    const phone = within(screen.getAllByRole('navigation', { name: 'Menu' })[1]);
    expect(phone.getByRole('link', { name: /Inventory/ })).toHaveAttribute('aria-current', 'page');
  });

  it('keeps the names of the links when the menu is collapsed', async () => {
    const user = userEvent.setup();
    renderAt('/pharmacy/dashboard');
    await user.click(screen.getByRole('button', { name: 'Collapse the menu' }));
    const sidebar = within(screen.getAllByRole('navigation', { name: 'Menu' })[0]);
    expect(sidebar.getByRole('link', { name: 'Revenue' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand the menu' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('uses start / end sides only in the pharmacy frame, so it mirrors in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const { container } = renderAt('/pharmacy/dashboard');
    const classes = Array.from(container.querySelectorAll('[class]')).map((el) => el.getAttribute('class') ?? '');
    expect(classes.filter((c) => /(^|\s)(-?right-|-?left-|border-l|text-left|text-right|ml-|mr-|pl-|pr-)/.test(c))).toEqual([]);
  });
});

describe('OpsShell pharmacy bell (QA-315)', () => {
  it('shows the bell with the unread count in the top bar', () => {
    renderShell();
    const bell = within(screen.getByTestId('pharmacy-top-actions')).getByRole('link', { name: 'Notifications, 4 unread' });
    expect(bell).toHaveAttribute('href', '/pharmacy/notifications');
  });
});

describe('OpsShell pharmacy Notifications in the menu (QA-316)', () => {
  const renderMenu = (path = '/pharmacy/dashboard') =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <OpsShell title="Pharmacy" navItems={PHARMACY_NAV_ITEMS(i18n.t, {})} variant="pharmacy">
          <p>x</p>
        </OpsShell>
      </MemoryRouter>
    );

  it('lists Notifications in the Account section with the unread count, in the sidebar and the phone menu', () => {
    renderMenu();
    const [sidebar, phone] = screen.getAllByRole('navigation', { name: 'Menu' });
    const accountSection = within(sidebar).getByText('Account').parentElement as HTMLElement;
    const link = within(accountSection).getByRole('link', { name: /Notifications/ });
    expect(link).toHaveAttribute('href', '/pharmacy/notifications');
    expect(within(link).getByTestId('nav-notifications-badge')).toHaveTextContent('4');
    const phoneLink = within(phone).getByRole('link', { name: /Notifications/ });
    expect(phoneLink).toHaveAttribute('href', '/pharmacy/notifications');
    expect(within(phoneLink).getByTestId('nav-notifications-badge')).toHaveTextContent('4');
  });

  it('marks it as the current page and keeps the count when the menu is collapsed', async () => {
    const user = userEvent.setup();
    renderMenu('/pharmacy/notifications');
    await user.click(screen.getByRole('button', { name: 'Collapse the menu' }));
    const sidebar = within(screen.getAllByRole('navigation', { name: 'Menu' })[0]);
    const link = sidebar.getByRole('link', { name: 'Notifications' });
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(within(link).getByTestId('nav-notifications-badge')).toHaveTextContent('4');
  });

  it('shows no badge when nothing is unread', async () => {
    const { usePharmacyUnreadNotifications } = await import('../hooks/use-pharmacy-notifications');
    vi.mocked(usePharmacyUnreadNotifications).mockReturnValue(0);
    renderMenu();
    expect(screen.queryAllByTestId('nav-notifications-badge')).toHaveLength(0);
    expect(screen.getAllByRole('link', { name: /Notifications/ }).length).toBeGreaterThan(0);
    vi.mocked(usePharmacyUnreadNotifications).mockReturnValue(4);
  });

  it('shows the item and the count in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderMenu();
    const sidebar = within(screen.getAllByRole('navigation', { name: 'القائمة' })[0]);
    const link = sidebar.getByRole('link', { name: /الإشعارات/ });
    expect(within(link).getByTestId('nav-notifications-badge')).toHaveTextContent('٤');
  });
});

describe('OpsShell pharmacy sidebar card (QA-601, B-P05)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-23T08:00:00Z')); // 23 Dec in Dubai
  });
  afterEach(() => vi.useRealTimers());

  it("shows the pharmacy's real name, licence number and status, and who is signed in", () => {
    pharmacyIdentity = { name: 'QA Test Pharmacy', licenseNumber: 'DHA-PH-1234', licenseValidUntil: '2027-12-31', dhaConnected: true };
    renderShell();
    const card = screen.getByTestId('pharmacy-user-card');
    expect(within(card).getByTestId('pharmacy-card-name')).toHaveTextContent('QA Test Pharmacy');
    expect(within(card).getByTestId('pharmacy-card-licence')).toHaveTextContent('Licence DHA-PH-1234');
    expect(within(card).getByTestId('pharmacy-card-licence-status')).toHaveTextContent('Licence active');
    expect(within(card).getByTestId('pharmacy-card-person')).toHaveTextContent('Signed in: Abud Test');
    expect(card).not.toHaveTextContent(/shift/i);
  });

  it('says when the licence has expired, is not confirmed, or is not on file', () => {
    pharmacyIdentity = { name: 'QA Test Pharmacy', licenseNumber: 'DHA-PH-1234', licenseValidUntil: '2026-12-22', dhaConnected: true };
    const { unmount } = renderShell();
    expect(screen.getByTestId('pharmacy-card-licence-status')).toHaveTextContent('Licence expired');
    expect(screen.getByTestId('pharmacy-card-licence-status')).toHaveAttribute('data-status', 'expired');
    unmount();

    pharmacyIdentity = { name: 'QA Test Pharmacy', licenseNumber: 'DHA-PH-1234', licenseValidUntil: null, dhaConnected: false };
    const second = renderShell();
    expect(screen.getByTestId('pharmacy-card-licence-status')).toHaveTextContent('Not confirmed by CeenAiX');
    second.unmount();

    pharmacyIdentity = { name: 'QA Test Pharmacy', licenseNumber: null, licenseValidUntil: null, dhaConnected: false };
    renderShell();
    expect(screen.getByTestId('pharmacy-card-licence')).toHaveTextContent('No licence on file');
    expect(screen.getByTestId('pharmacy-card-licence-status')).toHaveTextContent('Not on file');
  });

  it('shows the card in Arabic', async () => {
    await i18n.changeLanguage('ar');
    pharmacyIdentity = { name: 'صيدلية الاختبار', licenseNumber: 'DHA-PH-1234', licenseValidUntil: '2027-01-10', dhaConnected: true };
    renderShell();
    expect(screen.getByTestId('pharmacy-card-licence')).toHaveTextContent('الترخيص DHA-PH-1234');
    expect(screen.getByTestId('pharmacy-card-licence-status')).toHaveTextContent('الترخيص ينتهي قريبًا');
    expect(screen.getByTestId('pharmacy-card-person')).toHaveTextContent('مسجّل الدخول: Abud Test');
  });
});

describe('OpsShell pharmacy account menu (QA-601, B-P03)', () => {
  const renderWithRoutes = () =>
    render(
      <MemoryRouter initialEntries={['/pharmacy/dashboard']}>
        <Routes>
          <Route
            path="/pharmacy/dashboard"
            element={
              <OpsShell title="Pharmacy dashboard" navItems={navItems} variant="pharmacy">
                <p>Page content</p>
              </OpsShell>
            }
          />
          <Route path="/pharmacy/profile" element={<p>Profile page</p>} />
          <Route path="/pharmacy/settings" element={<p>Settings page</p>} />
        </Routes>
      </MemoryRouter>
    );

  it('offers Profile, Settings, the other language and Sign out', async () => {
    const user = userEvent.setup();
    renderShell();
    await user.click(screen.getByTestId('pharmacy-account-menu'));
    const menu = screen.getByRole('menu', { name: 'Account menu' });
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Pharmacy profile',
      'Settings',
      'العربية',
      'Sign out',
    ]);
  });

  it('opens the pharmacy profile and the settings', async () => {
    const user = userEvent.setup();
    renderWithRoutes();
    await user.click(screen.getByTestId('pharmacy-account-menu'));
    await user.click(screen.getByRole('menuitem', { name: 'Pharmacy profile' }));
    expect(screen.getByText('Profile page')).toBeInTheDocument();

    renderWithRoutes();
    await user.click(screen.getByTestId('pharmacy-account-menu'));
    await user.click(screen.getByRole('menuitem', { name: 'Settings' }));
    expect(screen.getByText('Settings page')).toBeInTheDocument();
  });

  it('switches the portal to Arabic and back from the menu', async () => {
    const user = userEvent.setup();
    renderShell();
    await user.click(screen.getByTestId('pharmacy-account-menu'));
    await user.click(screen.getByRole('menuitem', { name: 'العربية' }));
    expect(i18n.language).toBe('ar');
    await user.click(screen.getByTestId('pharmacy-account-menu'));
    const menu = screen.getByRole('menu', { name: 'قائمة الحساب' });
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'ملف الصيدلية',
      'الإعدادات',
      'English',
      'تسجيل الخروج',
    ]);
    await user.click(within(menu).getByRole('menuitem', { name: 'English' }));
    expect(i18n.language).toBe('en');
  });
});
