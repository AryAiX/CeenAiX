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
import { dashboardDayFigures } from './dashboard-figures';
import { LabDashboard } from './Portal';
import { labCriticalValue, labImagingStudy, labPortalData, labQcRun, labSample } from './test-fixtures';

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

// 01:00 on 7 Dec in Dubai, still 6 Dec in New York: today.
const EARLY_TODAY = '2026-12-06T21:00:00.000Z';
const LATER_TODAY = '2026-12-07T06:00:00.000Z';
// 23:00 on 6 Dec in Dubai: yesterday.
const YESTERDAY = '2026-12-06T19:00:00.000Z';

const busyDay = (): Partial<LabPortalData> => ({
  samples: [
    labSample({ id: 's1', orderedAt: EARLY_TODAY, releasedAt: LATER_TODAY }),
    labSample({ id: 's2', orderedAt: LATER_TODAY }),
    labSample({ id: 's3', orderedAt: YESTERDAY }),
    labSample({ id: 's4', orderedAt: YESTERDAY }),
    labSample({ id: 's5', orderedAt: YESTERDAY }),
  ],
  criticalValues: [
    labCriticalValue({ id: 'c1', observedAt: EARLY_TODAY, status: 'notified' }),
    labCriticalValue({ id: 'c2', observedAt: YESTERDAY, status: 'pending' }),
    labCriticalValue({ id: 'c3', observedAt: YESTERDAY, status: 'notified' }),
  ],
  qcRuns: [
    labQcRun({ id: 'q1', runAt: EARLY_TODAY, status: 'passed' }),
    labQcRun({ id: 'q2', runAt: LATER_TODAY, status: 'warning' }),
    labQcRun({ id: 'q3', runAt: YESTERDAY, status: 'failed' }),
  ],
  imagingStudies: [
    labImagingStudy({ id: 'i1', scheduledAt: EARLY_TODAY, status: 'scanning' }),
    labImagingStudy({ id: 'i2', scheduledAt: LATER_TODAY, status: 'scheduled' }),
    labImagingStudy({ id: 'i3', scheduledAt: '2026-12-07T12:00:00.000Z', status: 'scheduled' }),
    labImagingStudy({ id: 'i4', scheduledAt: '2026-12-07T13:00:00.000Z', status: 'scheduled' }),
    labImagingStudy({ id: 'i5', scheduledAt: '2026-12-07T14:00:00.000Z', status: 'scheduled' }),
    labImagingStudy({ id: 'i6', scheduledAt: YESTERDAY, status: 'report_pending' }),
    labImagingStudy({ id: 'i7', scheduledAt: YESTERDAY, status: 'reported' }),
    labImagingStudy({ id: 'i8', scheduledAt: YESTERDAY, status: 'released' }),
    labImagingStudy({ id: 'i9', scheduledAt: LATER_TODAY, status: 'rejected' }),
  ],
});

const renderDashboard = (overrides: Partial<LabPortalData>) => {
  const base = labPortalData(overrides);
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: { ...base, metrics: { ...base.metrics, nabidhSubmitted: 4, nabidhPending: 2, nabidhFailed: 1, labQueue: 4 } },
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  render(
    <MemoryRouter>
      <LabDashboard />
    </MemoryRouter>
  );
  return screen.getByRole('main');
};

const tile = (page: HTMLElement, label: string) => within(page).getByText(label).parentElement as HTMLElement;

describe('Lab dashboard figures (QA-389)', () => {
  it('counts today in Dubai time, from the real statuses', () => {
    expect(dashboardDayFigures(labPortalData(busyDay()), '2026-12-07')).toEqual({
      samplesToday: 2,
      releasedToday: 1,
      criticalToday: 1,
      criticalWaiting: 1,
      qcRunsToday: 2,
      qcPassedToday: 1,
      qcNotPassedToday: 1,
      studiesToday: 5,
      scanningNow: 1,
      reportsToWrite: 1,
      reportsToRelease: 1,
      scheduledRestOfToday: 4,
    });
  });

  it('shows today\'s laboratory figures, not every row ever', () => {
    const page = renderDashboard(busyDay());

    expect(tile(page, 'Samples today')).toHaveTextContent('Samples today21 released today');
    expect(tile(page, 'Critical values today')).toHaveTextContent('Critical values today11 waiting to be told');
    expect(tile(page, 'NABIDH records sent')).toHaveTextContent('42 waiting · 1 failed');
    expect(tile(page, 'QC passed today')).toHaveTextContent('1/21 not passed');
    expect(page).not.toHaveTextContent('in maintenance');
  });

  it('shows today\'s radiology figures with every scheduled study and only unsigned reports to write', () => {
    const page = renderDashboard(busyDay());

    expect(tile(page, 'Studies today')).toHaveTextContent('Studies today5');
    expect(tile(page, 'Scanning now')).toHaveTextContent('Scanning now1');
    expect(tile(page, 'Reports waiting')).toHaveTextContent('Reports waiting21 to write · 1 to release');
    expect(tile(page, 'Scheduled today')).toHaveTextContent('Scheduled today4Not started yet');
    expect(page).toHaveTextContent('2 lab + 5 radiology = 7 total');
    expect(page).toHaveTextContent('Lab: 1 critical waiting · 4 in queue · 2 NABIDH waiting');
  });

  it('shows zero today when nothing was ordered today (no fall back to all samples)', () => {
    const page = renderDashboard({
      samples: [labSample({ id: 'old-1', orderedAt: YESTERDAY }), labSample({ id: 'old-2', orderedAt: YESTERDAY })],
    });

    expect(tile(page, 'Samples today')).toHaveTextContent('Samples today00 released today');
    expect(tile(page, 'QC passed today')).toHaveTextContent('—No QC runs today');
    expect(page).toHaveTextContent('0 lab + 0 radiology = 0 total');
  });

  it('is in Arabic with Arabic digits', async () => {
    await i18n.changeLanguage('ar');
    const page = renderDashboard(busyDay());

    expect(tile(page, 'عينات اليوم')).toHaveTextContent('٢');
    expect(tile(page, 'تقارير بالانتظار')).toHaveTextContent('١ للكتابة · ١ للإصدار');
  });
});
