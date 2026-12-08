import { fireEvent, render, screen, within } from '@testing-library/react';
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

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { analyticsFigures, lastDayKeys } from './analytics-figures';
import { LabAnalytics } from './Portal';
import { labImagingStudy, labPortalData, labSample } from './test-fixtures';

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

const samples = [
  // 01:00 on 8 Dec in Dubai (7 Dec in New York): today.
  labSample({ id: 's1', orderedAt: '2026-12-07T21:00:00.000Z', testNames: ['Glucose', 'HbA1c'] }),
  labSample({ id: 's2', orderedAt: '2026-12-08T05:00:00.000Z', testNames: ['Glucose'] }),
  // 3 Dec: inside the last 7 days.
  labSample({ id: 's3', orderedAt: '2026-12-03T05:00:00.000Z', testNames: ['Lipid Panel'] }),
  // 1 Nov: outside 30 days.
  labSample({ id: 's4', orderedAt: '2026-11-01T05:00:00.000Z', testNames: ['Old Test'] }),
];
const studies = [
  labImagingStudy({ id: 'i1', accession: 'A1', modality: 'Ultrasound', studyName: 'US Abdomen', status: 'scheduled', scheduledAt: '2026-12-08T05:00:00.000Z' }),
  labImagingStudy({ id: 'i2', accession: 'A2', modality: 'X-Ray', studyName: 'Chest X-Ray', status: 'released', scheduledAt: '2026-12-05T05:00:00.000Z' }),
  labImagingStudy({ id: 'i3', accession: 'A3', modality: 'CT', studyName: 'CT Head', status: 'rejected', scheduledAt: '2026-12-08T05:00:00.000Z' }),
];

const renderAnalytics = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({ samples, imagingStudies: studies }),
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

describe('Analytics filters and figures (QA-452)', () => {
  it('counts each period in Dubai time from the real samples and studies', () => {
    expect(lastDayKeys(3, '2026-12-01')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01']);
    const today = analyticsFigures(samples, studies, 'today', '2026-12-08');
    expect([today.labCount, today.radCount]).toEqual([2, 1]);
    expect(today.topLabTests).toEqual([
      { label: 'Glucose', count: 2 },
      { label: 'HbA1c', count: 1 },
    ]);
    const week = analyticsFigures(samples, studies, 'week', '2026-12-08');
    expect([week.labCount, week.radCount]).toEqual([3, 2]);
    expect(week.modalities.map((m) => m.label)).toEqual(['Ultrasound', 'X-Ray']);
    // 2–8 Dec: one sample on 3 Dec, two today.
    expect(week.trend.map((day) => day.lab)).toEqual([0, 1, 0, 0, 0, 0, 2]);
  });

  it('the period buttons change the figures', () => {
    const page = renderAnalytics();

    expect(within(page).getByText('Total today').parentElement).toHaveTextContent('3');
    fireEvent.click(within(page).getByRole('button', { name: 'Last 7 days' }));
    expect(within(page).getByText('Total, last 7 days').parentElement).toHaveTextContent('5');
    expect(within(page).queryByRole('button', { name: /Custom/ })).not.toBeInTheDocument();
  });

  it('the Lab / Radiology buttons change what is shown', () => {
    const page = renderAnalytics();

    fireEvent.click(within(page).getByRole('button', { name: 'Radiology' }));
    expect(within(page).queryByText('Lab samples')).not.toBeInTheDocument();
    expect(within(page).queryByText('🧪 Most requested lab tests')).not.toBeInTheDocument();
    expect(within(page).getByText('Total today').parentElement).toHaveTextContent('1');
    fireEvent.click(within(page).getByRole('button', { name: 'Lab' }));
    expect(within(page).queryByText('Radiology by modality')).not.toBeInTheDocument();
  });

  it('shows the real modalities and top lists (no fixed MRI/CT/USS/PET list)', () => {
    const page = renderAnalytics();
    fireEvent.click(within(page).getByRole('button', { name: 'Last 7 days' }));

    const modality = within(page).getByText('Radiology by modality').parentElement as HTMLElement;
    expect(modality).toHaveTextContent('Ultrasound50% (1)');
    expect(modality).not.toHaveTextContent(/USS|PET|MRI/);
    expect(page).toHaveTextContent('Lipid Panel');
    expect(page).not.toHaveTextContent('Old Test');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderAnalytics();

    expect(within(page).getByRole('button', { name: 'آخر ٧ أيام' })).toBeInTheDocument();
    expect(page).toHaveTextContent('الإجمالي اليوم');
  });
});
