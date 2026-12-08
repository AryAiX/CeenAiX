import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn() };
});

import { useLabOpsPortal, type LabPortalCriticalValue } from '../../hooks';
import i18n from '../../i18n';
import { summarizeCriticalTiming } from './dashboard-figures';
import { LabAnalytics } from './Portal';
import { labCriticalValue, labPortalData } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  // 12:00 on 8 Dec in Dubai.
  vi.setSystemTime(new Date('2026-12-08T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const renderAnalytics = (criticalValues: LabPortalCriticalValue[]) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ criticalValues }),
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

const today = (id: string, minutes: number | null, status: 'pending' | 'notified' = 'notified') =>
  labCriticalValue({ id, patientName: `Patient ${id}`, notifiedInMinutes: minutes, status, observedAt: '2026-12-08T05:00:00.000Z' });

describe('Critical-value timing (QA-451)', () => {
  it('works out average, fastest, slowest and the target from the real times', () => {
    expect(summarizeCriticalTiming([today('a', 10), today('b', 30), today('c', 80), today('d', null, 'pending')])).toEqual({
      notified: 3,
      averageMinutes: 40,
      fastestMinutes: 10,
      slowestMinutes: 80,
      overTarget: 1,
    });
  });

  it('shows the real figures, not the fixed ones', () => {
    const page = renderAnalytics([today('a', 10), today('b', 30), today('c', 80)]);

    expect(page).not.toHaveTextContent(/23 min|Fastest: 8|76 min/);
    expect(page).toHaveTextContent('Time to notify: average 40 min · fastest 10 min · slowest 80 min');
    expect(page).toHaveTextContent('⚠️ 1 notified after the 60-minute target');
  });

  it('lists only today in Dubai time', () => {
    const page = renderAnalytics([
      // 01:00 on 8 Dec in Dubai (still 7 Dec in New York): today.
      labCriticalValue({ id: 't', patientName: 'Today Patient', observedAt: '2026-12-07T21:00:00.000Z' }),
      // 23:00 on 7 Dec in Dubai: yesterday.
      labCriticalValue({ id: 'y', patientName: 'Yesterday Patient', observedAt: '2026-12-07T19:00:00.000Z' }),
    ]);

    expect(within(page).getByRole('heading', { name: 'Critical values today (1)' })).toBeInTheDocument();
    expect(page).toHaveTextContent('Today Patient');
    expect(page).not.toHaveTextContent('Yesterday Patient');
    expect(page).toHaveTextContent('No critical value has been notified today.');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderAnalytics([today('a', 10)]);

    expect(page).toHaveTextContent('✅ أُبلغ عن الجميع ضمن هدف ٦٠ دقيقة');
  });
});
