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
vi.mock('../../lib/csv-export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/csv-export')>();
  return { ...actual, downloadCsv: vi.fn() };
});

import { useLabOpsPortal } from '../../hooks';
import i18n from '../../i18n';
import { downloadCsv, toCsv, type CsvCell } from '../../lib/csv-export';
import { supabase } from '../../lib/supabase';
import { LabAnalytics } from './Portal';
import { analyticsFileName } from './analytics-export';
import { labCriticalValue, labImagingStudy, labNabidhEvent, labPortalData, labSample, labSampleTest } from './test-fixtures';

/**
 * QA-450 removed an Analytics "Export" that saved every patient's name and status, and "Export
 * Reports" named as DHA reports. QA-607 (B-L07) brings back a CSV of the figures on screen only:
 * counts, trend, top lists, notification times and NABIDH counts, with no patient details.
 */
const NOW = new Date('2026-12-08T08:00:00.000Z');

const renderAnalytics = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({
    data: labPortalData({
      samples: [
        labSample({
          id: 's1',
          patientName: '=HYPERLINK("x")',
          doctorName: 'Dr Secret',
          orderedAt: '2026-12-08T05:00:00.000Z',
          tests: [labSampleTest({ itemId: 's1-i', testName: 'Potassium' })],
        }),
        labSample({
          id: 's2',
          patientName: 'Test Patient Two',
          orderedAt: '2026-12-08T06:00:00.000Z',
          tests: [labSampleTest({ itemId: 's2-i', testName: 'Potassium' })],
        }),
      ],
      imagingStudies: [labImagingStudy({ patientName: 'Test Patient Scan', scheduledAt: '2026-12-08T05:00:00.000Z' })],
      criticalValues: [
        labCriticalValue({ id: 'c1', patientName: 'Test Patient Critical', status: 'notified', notifiedInMinutes: 10, observedAt: '2026-12-08T05:00:00.000Z' }),
        labCriticalValue({ id: 'c2', patientName: 'Test Patient Late', status: 'notified', notifiedInMinutes: 70, observedAt: '2026-12-08T06:00:00.000Z' }),
      ],
      nabidhEvents: [labNabidhEvent({ id: 'n1', status: 'submitted' }), labNabidhEvent({ id: 'n2', status: 'failed', patientName: 'Test Patient Nabidh' })],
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

const csvOf = (call = 0) => toCsv(vi.mocked(downloadCsv).mock.calls[call][1] as CsvCell[][]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
});

describe('Analytics figures CSV (QA-607, B-L07)', () => {
  it('downloads the figures on screen, with no patient details and no audit call', () => {
    const page = renderAnalytics();
    fireEvent.click(within(page).getByRole('button', { name: 'Export CSV' }));

    expect(downloadCsv).toHaveBeenCalledTimes(1);
    expect(vi.mocked(downloadCsv).mock.calls[0][0]).toBe('lab-analytics-qa-lab-today-2026-12-08.csv');
    const csv = csvOf();
    expect(csv.split('\r\n')[0]).toBe('Section,Measure,Value');
    expect(csv).toContain('About,Lab,QA Test Lab');
    expect(csv).toContain('About,Period,Today');
    expect(csv).toContain('Counts,Lab samples,2');
    expect(csv).toContain('Counts,Radiology studies,1');
    expect(csv).toContain('Counts,Total today,3');
    expect(csv).toContain('Last 7 days,Lab samples on 2026-12-08,2');
    expect(csv).toContain('Top lab tests,Potassium,2');
    expect(csv).toContain('Modalities,CT,1');
    expect(csv).toContain('Critical values today,Found,2');
    expect(csv).toContain('Critical values today,Average minutes to tell the doctor,40');
    expect(csv).toContain('Critical values today,Fastest (minutes),10');
    expect(csv).toContain('Critical values today,Slowest (minutes),70');
    expect(csv).toContain('Critical values today,Over the 60-minute target,1');
    expect(csv).toContain('NABIDH,Sent,1');
    expect(csv).toContain('NABIDH,Failed,1');
    expect(csv).toContain('NABIDH,Sent (%),50');
    expect(csv).not.toMatch(/Test Patient|HYPERLINK|Dr Secret/);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('follows the period and scope chosen', () => {
    const page = renderAnalytics();
    fireEvent.click(within(page).getByRole('button', { name: 'Last 7 days' }));
    fireEvent.click(within(page).getByRole('button', { name: 'Lab' }));
    fireEvent.click(within(page).getByRole('button', { name: 'Export CSV' }));

    expect(vi.mocked(downloadCsv).mock.calls[0][0]).toBe('lab-analytics-qa-lab-week-2026-12-08.csv');
    const csv = csvOf();
    expect(csv).toContain('About,Period,Last 7 days');
    expect(csv).toContain('Counts,Lab samples,2');
    expect(csv).not.toContain('Radiology studies');
    expect(csv).not.toContain('Modalities');
  });

  it('still has no export of patient names or "DHA reports"', () => {
    const page = renderAnalytics();
    expect(within(page).queryByRole('button', { name: /^Export$/ })).not.toBeInTheDocument();
    expect(within(page).queryByText(/Export Reports|DHA Monthly Lab Report|DHA Radiology Report|Critical Value Log|Full Diagnostics Ledger|QC Summary Report/)).not.toBeInTheDocument();
    within(page)
      .queryAllByRole('button')
      .forEach((button) => fireEvent.click(button));
    vi.mocked(downloadCsv).mock.calls.forEach((_, index) => expect(csvOf(index)).not.toMatch(/Test Patient|HYPERLINK/));
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    const page = renderAnalytics();
    fireEvent.click(within(page).getByRole('button', { name: 'تصدير CSV' }));
    const csv = csvOf();
    expect(csv.split('\r\n')[0]).toBe('القسم,المقياس,القيمة');
    expect(csv).toContain('القيم الحرجة اليوم,المكتشفة,2');
  });

  it('names the file after the lab, the period and the Dubai day', () => {
    expect(analyticsFileName('QA Lab', 'month', new Date('2026-12-22T21:00:00.000Z'))).toBe('lab-analytics-qa-lab-month-2026-12-23.csv');
  });
});
