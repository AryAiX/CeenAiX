import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';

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
vi.mock('../../hooks', () => ({ usePharmacyPrescriptionQueue: vi.fn(), usePharmacyUnreadMessages: vi.fn() }));

import { usePharmacyPrescriptionQueue } from '../../hooks';
import { PharmacySettings } from './Settings';

const setting = (settingKey: string, title: string, enabled: boolean) => ({
  id: `id-${settingKey}`,
  settingKey,
  title,
  description: `${title} description`,
  enabled,
});

const showSettings = (settings: ReturnType<typeof setting>[], extra: Record<string, unknown> = {}) =>
  vi.mocked(usePharmacyPrescriptionQueue).mockReturnValue({
    data: {
      settings,
      profile: { displayName: 'QA Test Pharmacy', dhaConnected: false, nabidhConnected: false },
      organization: { id: 'org-1', name: 'QA Org' },
      lowStockAlerts: 0,
      queue: [],
      ...extra,
    },
    loading: false,
    error: null,
    refetch: vi.fn(),
  } as never);

const renderPage = () =>
  render(
    <MemoryRouter>
      <PharmacySettings />
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('PharmacySettings preferences (QA-298)', () => {
  const all = [
    setting('prescription_notifications', 'Prescription Notifications', true),
    setting('expiry_alerts', 'Expiry Alerts', true),
    setting('auto_submit_dha_records', 'Auto-submit DHA Records', true),
  ];

  it('shows the preferences as not active yet, with no switch that pretends to change something', () => {
    showSettings(all);
    renderPage();
    expect(screen.getAllByTestId('setting-row')).toHaveLength(3);
    expect(screen.getAllByText('Not active yet')).toHaveLength(3);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByRole('note')).toHaveTextContent('These preferences are not used by the portal yet');
  });

  it('shows the note in Arabic', async () => {
    await i18n.changeLanguage('ar');
    showSettings(all);
    renderPage();
    expect(screen.getAllByText('غير مفعّل بعد')).toHaveLength(3);
  });
});

describe('PharmacySettings status (QA-299)', () => {
  it('shows the stored DHA and NABIDH status, not fixed "Live / Enabled / Ready" texts', () => {
    showSettings([]);
    renderPage();
    expect(screen.getByTestId('status-dha')).toHaveTextContent('DHA licenceNot confirmed');
    expect(screen.getByTestId('status-nabidh')).toHaveTextContent('NABIDHNot connected');
    for (const text of ['Live', 'Enabled', 'Ready']) expect(screen.queryByText(text)).toBeNull();
    expect(screen.getByRole('link', { name: 'See Profile' })).toHaveAttribute('href', '/pharmacy/profile');
  });

  it('shows "Confirmed" and "Connected" when an administrator has set them', () => {
    showSettings([], { profile: { displayName: 'QA Test Pharmacy', dhaConnected: true, nabidhConnected: true } });
    renderPage();
    expect(screen.getByTestId('status-dha')).toHaveTextContent('Confirmed');
    expect(screen.getByTestId('status-nabidh')).toHaveTextContent('Connected');
  });

  it('shows the status in Arabic', async () => {
    await i18n.changeLanguage('ar');
    showSettings([]);
    renderPage();
    expect(screen.getByTestId('status-dha')).toHaveTextContent('غير مؤكد');
  });
});

describe('PharmacySettings language and layout (QA-300)', () => {
  it('shows one caption in the top bar and no second heading', () => {
    showSettings([]);
    renderPage();
    expect(screen.getByTestId('shell-header')).toHaveTextContent('QA Test Pharmacy · Portal preferences');
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });

  it('shows the preference names, descriptions and the empty text in Arabic', async () => {
    await i18n.changeLanguage('ar');
    showSettings([setting('expiry_alerts', 'Expiry Alerts', true)]);
    const { unmount } = renderPage();
    const row = screen.getByTestId('setting-row');
    expect(row).toHaveTextContent('تنبيهات انتهاء الصلاحية');
    expect(row).not.toHaveTextContent('Expiry Alerts');
    unmount();
    showSettings([]);
    renderPage();
    expect(screen.getByText('لا توجد تفضيلات بعد')).toBeInTheDocument();
    expect(screen.queryByText('No settings found')).toBeNull();
  });

  it('falls back to the stored text for a preference it does not know', () => {
    showSettings([setting('new_feature', 'New Feature', false)]);
    renderPage();
    expect(screen.getByTestId('setting-row')).toHaveTextContent('New Feature');
  });
});
