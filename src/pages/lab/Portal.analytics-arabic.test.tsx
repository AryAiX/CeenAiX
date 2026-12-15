import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockScreen } from '../../test/phone-screen';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { LabAnalytics } from './Portal';
import { labCriticalValue, labPortalData } from './test-fixtures';

let previousTz: string | undefined;
let restoreScreen: () => void = () => undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-08T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  restoreScreen();
  restoreScreen = () => undefined;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderAnalytics = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      criticalValues: [
        labCriticalValue({ id: 'a', patientName: 'Waiting Patient', status: 'pending', observedAt: '2026-12-08T05:00:00.000Z' }),
        labCriticalValue({ id: 'b', patientName: 'Late Patient', status: 'notified', notifiedInMinutes: 75, observedAt: '2026-12-08T05:00:00.000Z' }),
      ],
    }),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabAnalytics />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Analytics in Arabic and on a phone (QA-454)', () => {
  it('is in Arabic, with columns that follow the reading direction', async () => {
    await i18n.changeLanguage('ar');
    const page = renderAnalytics();

    expect(within(page).getByRole('columnheader', { name: 'القيمة الحرجة' })).toHaveClass('text-start');
    expect(within(page).getByRole('row', { name: /Waiting Patient/ })).toHaveTextContent('⚠️ بانتظار الإبلاغ');
    expect(within(page).getByRole('row', { name: /Late Patient/ })).toHaveTextContent('٧٥ دقيقة ⚠️');
    expect(page).not.toHaveTextContent(/Critical Value|Notified In|Pending|Notified|Total today|Lab samples|\d+ min/);
    expect(page.querySelector('.text-left, .text-right, [class*=" ml-"], [class*=" mr-"]')).toBeNull();
  });

  it('lists critical values as cards on a phone', () => {
    restoreScreen = mockScreen(true);
    const page = renderAnalytics();

    expect(within(page).queryByRole('table')).not.toBeInTheDocument();
    expect(within(page).getByText('Late Patient').closest('li')).toHaveTextContent('✅ Notified · 75 min ⚠️');
  });
});
