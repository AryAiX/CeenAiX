import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockScreen } from '../../test/phone-screen';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabPortalSetting } from '../../hooks';
import i18n from '../../i18n';
import { LabProfile, LabSettings } from './Portal';
import { labPortalData } from './test-fixtures';

let restoreScreen: () => void = () => undefined;

afterEach(async () => {
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const settings: LabPortalSetting[] = [
  {
    id: 'logout',
    labId: 'lab-1',
    section: 'General',
    label: 'Auto-logout timer',
    value: '15 minutes',
    enabled: true,
    options: [
      { id: 'a', label: '15 minutes', isSelected: true },
      { id: 'b', label: '30 minutes', isSelected: false },
    ],
  },
  { id: 'custom', labId: 'lab-1', section: 'General', label: 'A setting with no translation', value: 'Custom value', enabled: true, options: [] },
];

const mockData = (loading = false) =>
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: loading ? null : labPortalData({ settings }),
    loading,
    error: null,
    refetch: vi.fn(),
  });

const noPhysicalSides = (page: HTMLElement) =>
  expect(page.querySelector('.text-left, .text-right, [class*=" ml-"], [class*=" mr-"], [class*=" pl-"], [class*=" pr-"], .border-r, .border-l')).toBeNull();

describe('Profile and Settings in Arabic and on a phone (QA-459)', () => {
  it('settings texts are translated, unknown ones shown as recorded', async () => {
    await i18n.changeLanguage('ar');
    mockData();
    render(<MemoryRouter><LabSettings /></MemoryRouter>);
    const page = screen.getByRole('main');

    expect(page).toHaveTextContent('إعدادات عامة');
    expect(within(page).getByText('مؤقت تسجيل الخروج التلقائي').nextElementSibling).toHaveTextContent('١٥ دقيقة');
    expect(page).toHaveTextContent('الخيارات: ١٥ دقيقة · ٣٠ دقيقة');
    expect(page).toHaveTextContent('A setting with no translation');
    expect(page).not.toHaveTextContent(/Auto-logout timer|15 minutes|General settings/);
    noPhysicalSides(page);
  });

  it('the profile is in Arabic, with no left/right-only layout', async () => {
    await i18n.changeLanguage('ar');
    mockData();
    render(<MemoryRouter><LabProfile /></MemoryRouter>);
    const page = screen.getByRole('main');

    for (const name of ['🏥 معلومات المنشأة', '🧪 اعتماد المختبر', '🩻 اعتماد الأشعة', '📋 التحاليل والأشعة', '👥 الموظفون', '⚙️ التكاملات']) {
      expect(within(page).getByRole('tab', { name })).toBeInTheDocument();
    }
    expect(page).not.toHaveTextContent(/Opening hours|Facility info|Recorded accreditations/);
    noPhysicalSides(page);
  });

  it('the loading text is translated', async () => {
    await i18n.changeLanguage('ar');
    mockData(true);
    render(<MemoryRouter><LabProfile /></MemoryRouter>);

    expect(screen.getByRole('main')).toHaveTextContent('جارٍ تحميل مساحة عمل المختبر والأشعة');
  });

  it('works on a phone: no fixed side column, every tab reachable', () => {
    restoreScreen = mockScreen(true);
    mockData();
    render(<MemoryRouter><LabProfile /></MemoryRouter>);
    const page = screen.getByRole('main');

    expect(page.querySelector('[class*="360px"]')).toBeNull();
    fireEvent.click(within(page).getByRole('tab', { name: '⚙️ Integrations' }));
    expect(within(page).getByRole('tabpanel')).toHaveTextContent('NABIDH vendor ID');
  });
});
