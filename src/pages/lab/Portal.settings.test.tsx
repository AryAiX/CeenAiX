import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
import { LabSettings } from './Portal';
import { labPortalData } from './test-fixtures';

afterEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const option = (id: string, label: string, isSelected: boolean) => ({ id, label, isSelected });

const settings: LabPortalSetting[] = [
  {
    id: 'logout',
    labId: 'lab-1',
    section: 'General',
    label: 'Auto-logout timer',
    value: '15 minutes',
    enabled: true,
    options: [option('a', '15 minutes', true), option('b', '30 minutes', false)],
  },
  { id: 'escalation', labId: 'lab-1', section: 'Notifications', label: 'Critical value escalation', value: 'After 15 minutes', enabled: false, options: [] },
];

const renderSettings = (items: LabPortalSetting[]) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ settings: items }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabSettings />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Lab settings (QA-458)', () => {
  it('shows the settings as read-only values, with no buttons that do nothing', () => {
    const page = renderSettings(settings);

    expect(within(page).queryByRole('button', { name: /15 minutes|30 minutes|On|Off/ })).not.toBeInTheDocument();
    expect(within(page).getByText('Auto-logout timer').nextElementSibling).toHaveTextContent('15 minutes');
    expect(page).toHaveTextContent('Choices: 15 minutes · 30 minutes');
    expect(within(page).getByText('Critical value escalation').nextElementSibling).toHaveTextContent('After 15 minutes · off');
  });

  it("says they aren't in use yet", () => {
    const page = renderSettings(settings);

    expect(within(page).getByRole('note')).toHaveTextContent('not in use in the portal yet');
  });

  it('says so when there are no settings', () => {
    expect(renderSettings([])).toHaveTextContent('No settings recorded for this lab.');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderSettings(settings);

    expect(within(page).getByRole('note')).toHaveTextContent('غير مستخدمة في البوابة بعد');
    // QA-459: the recorded section name is translated too.
    expect(page).toHaveTextContent('إعدادات عامة');
  });
});
