import { fireEvent, render, screen, within } from '@testing-library/react';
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
vi.mock('../../lib/csv-export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/csv-export')>();
  return { ...actual, downloadCsv: vi.fn() };
});

import { useLabOpsPortal, type LabPortalData } from '../../hooks';
import i18n from '../../i18n';
import { downloadCsv, toCsv, type CsvCell } from '../../lib/csv-export';
import { supabase } from '../../lib/supabase';
import { LabDashboard } from './Portal';
import { buildHandoffReport, handoffFileName, printHandoffReport } from './handoff-report';
import { labCriticalValue, labEquipment, labImagingStudy, labPortalData, labQcRun, labSample, labSampleTest } from './test-fixtures';

/**
 * QA-609 (B-L08): QA-390 removed a disabled "Generate Handoff Report". The shift handoff report
 * now comes from the real data: samples waiting, results to release, critical values the doctor
 * has not been told about, instruments down or with failed QC today, and imaging reports waiting.
 * It names orders by code and has no patient details.
 */
const NOW = new Date('2026-12-08T08:00:00.000Z'); // 12:00 in Dubai

const data = (): Partial<LabPortalData> => ({
  samples: [
    labSample({ id: 's-routine', orderCode: 'LAB-R1', patientName: 'Test Patient Routine', priority: 'Routine', status: 'ordered', releasedAt: null, orderedAt: '2026-12-08T04:00:00.000Z', tests: [labSampleTest({ itemId: 'r1', testName: 'Ferritin', status: 'ordered', resultValue: null })] }),
    labSample({ id: 's-stat', orderCode: 'LAB-S1', patientName: 'Test Patient Stat', priority: 'STAT', status: 'collected', releasedAt: null, orderedAt: '2026-12-08T07:00:00.000Z', tests: [labSampleTest({ itemId: 's1', testName: 'Troponin', status: 'collected', resultValue: null })] }),
    labSample({ id: 's-done', orderCode: 'LAB-D1', patientName: 'Test Patient Done', status: 'resulted', releasedAt: null, orderedAt: '2026-12-08T02:00:00.000Z', tests: [labSampleTest({ itemId: 'd1', testName: 'Potassium' })] }),
    labSample({ id: 's-released', orderCode: 'LAB-X1', patientName: 'Test Patient Released', status: 'resulted', releasedAt: '2026-12-08T06:00:00.000Z' }),
  ],
  criticalValues: [
    labCriticalValue({ id: 'c1', patientName: 'Test Patient Critical', testName: 'Potassium', valueLabel: '6.9 mmol/L', status: 'pending', observedAt: '2026-12-08T07:30:00.000Z', labOrderItemId: 'd1' }),
    labCriticalValue({ id: 'c2', patientName: 'Test Patient Told', status: 'notified', notifiedInMinutes: 10 }),
  ],
  equipment: [
    labEquipment({ id: 'e1', name: 'Chem Analyser', status: 'online' }),
    labEquipment({ id: 'e2', name: 'Haem Analyser', status: 'maintenance', alert: 'Probe replaced' }),
    labEquipment({ id: 'e3', name: 'MRI 1', status: 'offline', department: 'radiology' }),
  ],
  qcRuns: [
    labQcRun({ id: 'q1', instrumentName: 'Chem Analyser', status: 'failed', lotNumber: 'LOT-9', runAt: '2026-12-08T05:00:00.000Z' }),
    labQcRun({ id: 'q2', instrumentName: 'Coag Analyser', status: 'failed', runAt: '2026-12-08T04:00:00.000Z' }),
    labQcRun({ id: 'q3', instrumentName: 'Coag Analyser', status: 'passed', runAt: '2026-12-08T06:00:00.000Z' }),
  ],
  imagingStudies: [
    labImagingStudy({ id: 'i1', status: 'report_pending', patientName: 'Test Patient Scan' }),
    labImagingStudy({ id: 'i2', status: 'reported' }),
    labImagingStudy({ id: 'i3', status: 'scanning' }),
  ],
});

const openReport = () => {
  vi.mocked(useLabOpsPortal).mockReturnValue({ data: labPortalData(data()), loading: false, error: null, refetch: vi.fn() });
  render(
    <MemoryRouter>
      <LabDashboard />
    </MemoryRouter>
  );
  fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Handoff report' }));
  return screen.getByRole('dialog', { name: 'Shift handoff report' });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('Lab shift handoff report (QA-609, B-L08)', () => {
  it('shows the real waiting work, STAT first, with no patient names', () => {
    const dialog = openReport();

    expect(within(dialog).getByTestId('handoff-made-at')).toHaveTextContent('QA Test Lab · Made at 2026-12-08 12:00 (Dubai time) · by Test Lab User');
    const waiting = within(dialog).getByRole('region', { name: 'Samples waiting (2)' });
    expect(within(waiting).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'LAB-S1STATCollectedTroponinwaiting 60 minutes',
      'LAB-R1RoutineOrderedFerritinwaiting 240 minutes',
    ]);
    expect(within(dialog).getByRole('region', { name: 'Results to check and release (1)' })).toHaveTextContent('LAB-D1');
    expect(within(dialog).getByRole('region', { name: 'Critical values, doctor not told yet (1)' })).toHaveTextContent('LAB-D1Potassium: 6.9 mmol/Lwaiting 30 minutes');
    const instruments = within(dialog).getByRole('region', { name: 'Instruments down or QC failed today (3)' });
    expect(instruments).toHaveTextContent('Haem AnalyserMaintenanceLaboratory · Probe replaced');
    expect(instruments).toHaveTextContent('MRI 1OfflineRadiology');
    expect(instruments).toHaveTextContent('Chem AnalyserQC failed todayLot LOT-9, at 2026-12-08 09:00');
    expect(instruments).not.toHaveTextContent('Coag Analyser');
    expect(dialog).toHaveTextContent('Scanning now: 1 · Reports to write: 1 · Reports to release: 1');
    expect(dialog).not.toHaveTextContent(/Test Patient/);
    expect(dialog).not.toHaveTextContent('LAB-X1');
  });

  it('downloads the same report as a formula-safe CSV, with no patient names and no database call', () => {
    const dialog = openReport();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Download CSV' }));

    expect(vi.mocked(downloadCsv).mock.calls[0][0]).toBe('lab-handoff-qa-lab-2026-12-08-1200.csv');
    const csv = toCsv(vi.mocked(downloadCsv).mock.calls[0][1] as CsvCell[][]);
    expect(csv.split('\r\n')[0]).toBe('Section,Order or instrument,Priority,Status,Detail,Since (Dubai time),Waiting (minutes)');
    expect(csv).toContain('Samples waiting,LAB-S1,STAT,Collected,Troponin,2026-12-08 11:00,60');
    expect(csv).toContain('Critical values not told,LAB-D1,,Doctor not told,Potassium: 6.9 mmol/L,2026-12-08 11:30,30');
    expect(csv).toContain('Instruments down,Haem Analyser,,Maintenance,Laboratory · Probe replaced,,');
    expect(csv).toContain('QC failed today,Chem Analyser,,Failed,Lot LOT-9,2026-12-08 09:00,');
    expect(csv).toContain('Imaging,Reports to write,,,1,,');
    expect(csv).not.toMatch(/Test Patient/);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('prints from text only, in its own window', () => {
    const printed = document.implementation.createHTMLDocument('print');
    const print = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({ document: printed, focus: vi.fn(), print } as unknown as Window);
    const dialog = openReport();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print' }));

    expect(print).toHaveBeenCalledTimes(1);
    expect(printed.body.textContent).toContain('Shift handoff report');
    expect(printed.body.textContent).toContain('LAB-S1');
    expect(printed.body.textContent).not.toMatch(/Test Patient/);
    expect(printed.querySelectorAll('script')).toHaveLength(0);
  });

  it('says so when the print window is blocked', () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    const dialog = openReport();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent('The print window was blocked.');
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    vi.mocked(useLabOpsPortal).mockReturnValue({ data: labPortalData(data()), loading: false, error: null, refetch: vi.fn() });
    render(
      <MemoryRouter>
        <LabDashboard />
      </MemoryRouter>
    );
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'تقرير تسليم المناوبة' }));
    const dialog = screen.getByRole('dialog', { name: 'تقرير تسليم المناوبة' });
    expect(dialog).toHaveAttribute('dir', 'rtl');
    expect(within(dialog).getByRole('region', { name: 'العينات المنتظرة (٢)' })).toBeInTheDocument();
  });
});

describe('handoff report helpers (QA-609)', () => {
  it('builds an empty report without data', () => {
    const report = buildHandoffReport(null, null, NOW);
    expect(report).toMatchObject({ waiting: [], toRelease: [], criticalPending: [], instrumentsDown: [], qcFailedToday: [], labName: null, madeBy: null });
  });

  it('counts QC "today" in Dubai time', () => {
    const late = buildHandoffReport(
      labPortalData({ qcRuns: [labQcRun({ status: 'failed', runAt: '2026-12-07T21:00:00.000Z' })] }),
      null,
      new Date('2026-12-08T06:00:00.000Z')
    );
    expect(late.qcFailedToday).toHaveLength(1);
    const before = buildHandoffReport(
      labPortalData({ qcRuns: [labQcRun({ status: 'failed', runAt: '2026-12-07T19:00:00.000Z' })] }),
      null,
      new Date('2026-12-08T06:00:00.000Z')
    );
    expect(before.qcFailedToday).toHaveLength(0);
  });

  it('prints a test name with HTML in it as plain text', () => {
    const printed = document.implementation.createHTMLDocument('print');
    vi.spyOn(window, 'open').mockReturnValue({ document: printed, focus: vi.fn(), print: vi.fn() } as unknown as Window);
    const report = buildHandoffReport(
      labPortalData({ samples: [labSample({ status: 'ordered', tests: [labSampleTest({ testName: '<img src=x onerror=alert(1)>' })] })] }),
      null,
      NOW
    );
    expect(printHandoffReport(report, i18n.t, 'en')).toBe(true);
    expect(printed.querySelectorAll('img')).toHaveLength(0);
    expect(printed.body.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('names the file after the lab and the Dubai time', () => {
    expect(handoffFileName('QA Lab', '2026-12-08T20:05:00.000Z')).toBe('lab-handoff-qa-lab-2026-12-09-0005.csv');
  });
});
