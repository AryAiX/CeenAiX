import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), auth: { getUser: vi.fn() } } }));
vi.mock('../../lib/auth-context', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));
vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks')>();
  return { ...actual, useInsurancePortal: vi.fn() };
});
vi.mock('../../lib/csv-export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/csv-export')>();
  return { ...actual, downloadCsv: vi.fn() };
});

import { useInsurancePortal, type InsurancePortalData, type InsuranceReportRun } from '../../hooks';
import i18n from '../../i18n';
import { clinicTodayKey } from '../../lib/clinic-booking-time';
import { downloadCsv } from '../../lib/csv-export';
import { supabase } from '../../lib/supabase';
import { InsuranceReports } from './Portal';
import {
  insuranceReportErrorKey,
  insuranceReportFileName,
  reportPeriodProblem,
  type InsuranceReportDownload,
} from './insurance-reports';

/**
 * QA-605 (B-I04): real report files. Staff create a totals-only report for a period; the database
 * builds and keeps it, and every download goes through an audited function.
 */
const portalData = (reportRuns: InsuranceReportRun[]): InsurancePortalData => ({
  organization: { id: 'org-1', name: 'QA Insurer', slug: 'qa-insurer', city: 'Dubai' },
  profile: null,
  preAuthorizations: [],
  claims: [],
  members: [],
  fraudAlerts: [],
  networkProviders: [],
  riskSegments: [],
  reportRuns,
  settings: [],
});

const createdRun: InsuranceReportRun = {
  id: 'run-1',
  reportName: 'Claims summary',
  periodLabel: '2026-12-01 – 2026-12-15',
  status: 'ready',
  storageUrl: null,
  updatedAt: '2026-12-16T08:00:00.000Z',
  reportKind: 'claims_summary',
};

const seededRun: InsuranceReportRun = {
  id: 'run-0',
  reportName: 'DHA monthly claims ledger',
  periodLabel: 'April 2026',
  status: 'ready',
  storageUrl: null,
  reportKind: null,
};

const download: InsuranceReportDownload = {
  report_name: 'Claims summary',
  period_label: '2026-12-01 – 2026-12-15',
  report_kind: 'claims_summary',
  report: {
    kind: 'claims_summary',
    period_start: '2026-12-01',
    period_end: '2026-12-15',
    generated_at: '2026-12-15T21:30:00.000Z',
    by_status: [
      { status: 'approved', count: 1, amount_aed: '1000.00', approved_amount_aed: '1000.00' },
      { status: 'denied', count: 1, amount_aed: 500, approved_amount_aed: null },
    ],
    by_provider: [
      { provider_name: '=Clinic A', count: 2, amount_aed: '1500.00', approved_count: 1, approved_amount_aed: '1000.00', denied_count: 1 },
    ],
    totals: { count: 2, amount_aed: '1500.00', approved_count: 1, approved_amount_aed: '1000.00', denied_count: 1 },
  },
};

const refetch = vi.fn();
const rpc = () => vi.mocked(supabase.rpc);
const renderPage = () =>
  render(
    <MemoryRouter>
      <InsuranceReports />
    </MemoryRouter>
  );

beforeEach(() => {
  refetch.mockReset();
  rpc().mockReset();
  vi.mocked(downloadCsv).mockReset();
  vi.mocked(useInsurancePortal).mockReturnValue({ data: portalData([createdRun, seededRun]), loading: false, error: null, refetch });
});

describe('Creating a report (QA-605)', () => {
  it('creates a claims summary for this month by default', async () => {
    rpc().mockResolvedValue({ data: 'run-2', error: null } as never);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Create report' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Create a report' }));
    expect(dialog.getByLabelText('Report')).toHaveValue('claims_summary');
    const today = clinicTodayKey();
    expect(dialog.getByLabelText('From')).toHaveValue(`${today.slice(0, 8)}01`);
    expect(dialog.getByLabelText('To')).toHaveValue(today);
    expect(screen.getByRole('dialog')).toHaveTextContent('No patient names or references.');

    fireEvent.change(dialog.getByLabelText('Report'), { target: { value: 'pre_auth_summary' } });
    fireEvent.change(dialog.getByLabelText('From'), { target: { value: '2026-11-01' } });
    fireEvent.change(dialog.getByLabelText('To'), { target: { value: '2026-11-30' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Create report' }));

    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(rpc()).toHaveBeenCalledWith('insurance_create_report', {
      p_organization_id: 'org-1',
      p_report_kind: 'pre_auth_summary',
      p_period_start: '2026-11-01',
      p_period_end: '2026-11-30',
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('refuses a start date after the end date before calling the database', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Create report' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('From'), { target: { value: '2026-11-20' } });
    fireEvent.change(dialog.getByLabelText('To'), { target: { value: '2026-11-10' } });
    expect(dialog.getByLabelText('From')).toHaveAccessibleDescription('Choose a start date on or before the end date.');
    expect(dialog.getByRole('button', { name: 'Create report' })).toBeDisabled();
    expect(rpc()).not.toHaveBeenCalled();
  });

  it('shows a plain message when the database refuses', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rpc().mockResolvedValue({ data: null, error: { code: '42501', message: 'Only staff of this insurer can create its reports.' } } as never);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Create report' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Create report' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent("You don't have permission to use this insurer's reports.");
    expect(refetch).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('Escape closes without creating', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Create report' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(rpc()).not.toHaveBeenCalled();
  });
});

describe('Downloading a report (QA-605)', () => {
  it('reads it through the audited function and downloads a safe CSV with totals only', async () => {
    rpc().mockResolvedValue({ data: download, error: null } as never);
    renderPage();
    expect(screen.getByText('Claims summary')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download Claims summary, 2026-12-01 – 2026-12-15' }));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    expect(rpc()).toHaveBeenCalledWith('insurance_download_report', { p_run_id: 'run-1' });

    const [fileName, rows] = vi.mocked(downloadCsv).mock.calls[0];
    expect(fileName).toBe('claims-summary-qa-insurer-2026-12-01-to-2026-12-15.csv');
    expect(rows.slice(0, 5)).toEqual([
      ['Report', 'Claims summary'],
      ['Insurer', 'QA Insurer'],
      ['Period', '2026-12-01 – 2026-12-15'],
      // 21:30 UTC on 15 Dec is 01:30 on 16 Dec in Dubai.
      ['Created at (Dubai time)', '2026-12-16 01:30'],
      ['Contents', 'Totals only, no patient data'],
    ]);
    expect(rows).toContainEqual(['Status', 'Count', 'Amount claimed (AED)', 'Amount approved (AED)']);
    expect(rows).toContainEqual(['Approved', 1, 1000, 1000]);
    expect(rows).toContainEqual(['Denied', 1, 500, 0]);
    expect(rows).toContainEqual(['Total', 2, 1500, 1000]);
    expect(rows).toContainEqual(['Provider', 'Count', 'Amount claimed (AED)', 'Approved', 'Amount approved (AED)', 'Denied']);
    // Cells go through csv-export, which writes "=Clinic A" as text.
    expect(rows).toContainEqual(['=Clinic A', 2, 1500, 1, 1000, 1]);
  });

  it('shows a plain message on the row when the download fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rpc().mockResolvedValue({ data: null, error: { code: '57014', message: 'canceling statement due to timeout' } } as never);
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Download Claims summary/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not finish. Try again.');
    expect(screen.queryByText(/canceling statement/)).not.toBeInTheDocument();
    expect(downloadCsv).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('older report runs still have no file', () => {
    renderPage();
    const row = within(screen.getByText('DHA monthly claims ledger').closest('div.flex.items-center') as HTMLElement);
    expect(row.getByRole('button', { name: 'File not available yet' })).toBeDisabled();
  });
});

describe('Report files in Arabic (QA-605)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('names the report, the dialog and the CSV headings in Arabic', async () => {
    rpc().mockResolvedValue({ data: download, error: null } as never);
    renderPage();
    expect(screen.getByText('ملخص المطالبات')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'إنشاء تقرير' }));
    expect(screen.getByRole('dialog', { name: 'إنشاء تقرير' })).toHaveAttribute('dir', 'rtl');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: /^تنزيل ملخص المطالبات/ }));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    const [, rows] = vi.mocked(downloadCsv).mock.calls[0];
    expect(rows[0]).toEqual(['التقرير', 'ملخص المطالبات']);
    expect(rows).toContainEqual(['معتمدة', 1, 1000, 1000]);
    expect(rows).toContainEqual(['الإجمالي', 2, 1500, 1000]);
  });
});

describe('Report period rules (QA-605)', () => {
  const now = new Date('2026-12-23T08:00:00.000Z');

  it('matches the database rules', () => {
    expect(reportPeriodProblem('2026-12-01', '2026-12-23', now)).toBeNull();
    expect(reportPeriodProblem('', '2026-12-23', now)).toBe('insurance.reportFiles.periodMissing');
    expect(reportPeriodProblem('2026-12-10', '2026-12-01', now)).toBe('insurance.reportFiles.periodOrder');
    expect(reportPeriodProblem('2026-12-01', '2026-12-24', now)).toBe('insurance.reportFiles.periodFuture');
    expect(reportPeriodProblem('2025-12-22', '2026-12-23', now)).toBe('insurance.reportFiles.periodTooLong');
    expect(reportPeriodProblem('2025-12-23', '2026-12-23', now)).toBeNull();
  });

  it('names files and errors plainly', () => {
    expect(insuranceReportFileName('QA Insurer!', { kind: 'pre_auth_summary', period_start: '2026-11-01', period_end: '2026-11-30' })).toBe(
      'pre-authorization-summary-qa-insurer-2026-11-01-to-2026-11-30.csv'
    );
    expect(insuranceReportErrorKey({ code: '22023', message: 'The period can be one year at most.' })).toBe('insurance.reportFiles.periodTooLong');
    expect(insuranceReportErrorKey({ code: 'P0002', message: 'This report has no file.' })).toBe('insurance.reportFiles.noFile');
    expect(insuranceReportErrorKey(new Error('boom'))).toBe('insurance.reportFiles.failed');
  });
});
