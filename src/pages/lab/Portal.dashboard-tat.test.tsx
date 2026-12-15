import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock('../../lib/auth-context', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, profile: { full_name: 'Test Lab User' }, signOut: vi.fn() }),
}));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useLabOpsPortal: vi.fn(), useLabUnreadNotifications: vi.fn(() => 0) };
});

import { useLabOpsPortal, type LabPortalData } from '../../hooks';
import i18n from '../../i18n';
import { turnaroundToday } from './dashboard-figures';
import { LabDashboard } from './Portal';
import { labPortalData, labSample } from './test-fixtures';

let previousTz: string | undefined;

beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  vi.useFakeTimers({ toFake: ['Date'] });
  // 12:00 on 7 Dec in Dubai.
  vi.setSystemTime(new Date('2026-12-07T08:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  process.env.TZ = previousTz;
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

const samples = [
  // Released 01:30 on 7 Dec in Dubai (still 6 Dec in New York): 90 minutes.
  labSample({ id: 'a', collectedAt: '2026-12-06T20:00:00.000Z', releasedAt: '2026-12-06T21:30:00.000Z' }),
  // Released today: 210 minutes.
  labSample({ id: 'b', collectedAt: '2026-12-07T02:00:00.000Z', releasedAt: '2026-12-07T05:30:00.000Z' }),
  // Released yesterday in Dubai: left out.
  labSample({ id: 'c', collectedAt: '2026-12-06T10:00:00.000Z', releasedAt: '2026-12-06T19:00:00.000Z' }),
  // No collection time, or released before collection: left out.
  labSample({ id: 'd', collectedAt: null, releasedAt: '2026-12-07T05:00:00.000Z' }),
  labSample({ id: 'e', collectedAt: '2026-12-07T06:00:00.000Z', releasedAt: '2026-12-07T05:00:00.000Z' }),
];

const renderDashboard = (overrides: Partial<LabPortalData>) => {
  vi.mocked(useLabOpsPortal).mockReturnValue({ data: labPortalData(overrides), loading: false, error: null, refetch: vi.fn() });
  render(
    <MemoryRouter>
      <LabDashboard />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

describe('Lab dashboard turnaround (QA-388)', () => {
  it('averages collection to release for the samples released today (Dubai day)', () => {
    expect(turnaroundToday(samples, '2026-12-07')).toEqual({ samples: 2, averageMinutes: 150 });
    expect(turnaroundToday([], '2026-12-07')).toEqual({ samples: 0, averageMinutes: null });
  });

  it('shows the real average, not a fixed "3.2h"', () => {
    const page = renderDashboard({ samples });

    const tile = within(page).getByText('Avg turnaround today').parentElement as HTMLElement;
    expect(tile).toHaveTextContent('Avg turnaround today2.5hCollection to release · 2 samples');
    expect(page).not.toHaveTextContent('3.2h');
  });

  it('says so when nothing was released today', () => {
    const page = renderDashboard({ samples: [samples[2]] });

    const tile = within(page).getByText('Avg turnaround today').parentElement as HTMLElement;
    expect(tile).toHaveTextContent('Avg turnaround today—No samples released today');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderDashboard({ samples });

    const tile = within(page).getByText('متوسط زمن الإنجاز اليوم').parentElement as HTMLElement;
    expect(tile).toHaveTextContent('من الجمع حتى الإصدار · عينتان');
  });
});
