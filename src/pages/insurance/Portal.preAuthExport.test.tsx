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

import { useInsurancePortal, type InsurancePortalData, type InsurancePreAuthorization } from '../../hooks';
import i18n from '../../i18n';
import { downloadCsv, toCsv } from '../../lib/csv-export';
import { supabase } from '../../lib/supabase';
import { InsurancePreAuthorizations } from './Portal';
import { preAuthExportFileName, preAuthExportTable, type PreAuthExportRow } from './pre-auth-export';

/**
 * QA-603 (B-I06): the pre-auth export is back, made safe. It asks first with the number of rows,
 * reads only this insurer's rows from the database (which writes the audit record), and downloads
 * a CSV whose cells can't run as formulas, with clinic (Dubai) times.
 */
const preAuth = (id: string, status: InsurancePreAuthorization['status']): InsurancePreAuthorization => ({
  id,
  externalRef: `PA-${id}`,
  patientName: `Patient ${id}`,
  patientAge: 40,
  patientGender: 'female',
  planTier: null,
  planLabel: null,
  clinicianName: 'Dr. Test',
  providerName: 'Test Clinic',
  procedureName: `Procedure ${id}`,
  procedureIcdCode: null,
  priority: 'routine',
  status,
  requestedAmountAed: 1000,
  approvedAmountAed: null,
  coverageLabel: null,
  coveragePercent: null,
  isCeenaixEprescribed: false,
  requestedAt: '2026-11-30T06:00:00.000Z',
  slaDueAt: '2099-01-01T00:00:00.000Z',
  requestType: null,
  decisionAt: null,
  decisionNote: null,
});

const portalData = (preAuthorizations: InsurancePreAuthorization[]): InsurancePortalData => ({
  organization: { id: 'org-1', name: 'QA Insurer', slug: 'qa-insurer', city: 'Dubai' },
  profile: null,
  preAuthorizations,
  claims: [],
  members: [],
  fraudAlerts: [],
  networkProviders: [],
  riskSegments: [],
  reportRuns: [],
  settings: [],
});

const exportRow = (overrides: Partial<PreAuthExportRow> = {}): PreAuthExportRow => ({
  external_ref: 'PA-1',
  patient_name: '=HYPERLINK("http://x","click")',
  clinician_name: 'Dr. Test',
  provider_name: 'Test Clinic',
  procedure_name: '+MRI',
  procedure_icd_code: 'M54.5',
  priority: 'urgent',
  status: 'review',
  requested_amount_aed: '1500.50',
  approved_amount_aed: null,
  requested_at: '2026-11-30T21:30:00.000Z',
  sla_due_at: '2026-12-01T06:00:00.000Z',
  decision_at: null,
  ...overrides,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <InsurancePreAuthorizations />
    </MemoryRouter>
  );

const openDialog = async () => {
  fireEvent.click(screen.getByTestId('preauth-export-button'));
  return screen.findByRole('dialog');
};

beforeEach(() => {
  vi.mocked(downloadCsv).mockReset();
  vi.mocked(supabase.rpc).mockReset();
  vi.mocked(useInsurancePortal).mockReturnValue({
    data: portalData([preAuth('1', 'review'), preAuth('2', 'approved'), preAuth('3', 'denied')]),
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
});

describe('Pre-authorization export (QA-603)', () => {
  it('asks first, with the number of pre-auths and a privacy note, before reading anything', async () => {
    renderPage();
    const dialog = await openDialog();
    expect(within(dialog).getByRole('heading', { name: 'Export pre-authorizations' })).toBeInTheDocument();
    expect(within(dialog).getByTestId('preauth-export-count')).toHaveTextContent('The file will have 3 pre-authorizations.');
    expect(dialog).toHaveTextContent('Each export is recorded in the audit log.');
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it('Cancel and Escape close it without exporting', async () => {
    renderPage();
    let dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    dialog = await openDialog();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(downloadCsv).not.toHaveBeenCalled();
  });

  it('reads the rows from the audited database function and downloads a safe CSV', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { row_count: 1, truncated: false, rows: [exportRow()] },
      error: null,
    } as never);
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Download CSV' }));

    expect(await within(dialog).findByTestId('preauth-export-done')).toHaveTextContent('Downloaded 1 pre-authorization.');
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith('insurance_export_pre_authorizations', { p_organization_id: 'org-1' });
    expect(downloadCsv).toHaveBeenCalledTimes(1);

    const [fileName, rows] = vi.mocked(downloadCsv).mock.calls[0];
    expect(fileName).toMatch(/^pre-authorizations-qa-insurer-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(rows[0]).toEqual([
      'Reference',
      'Patient',
      'Doctor',
      'Clinic / provider',
      'Procedure',
      'ICD code',
      'Priority',
      'Status',
      'Requested (AED)',
      'Approved (AED)',
      'Requested at (Dubai time)',
      'Due (Dubai time)',
      'Decided at (Dubai time)',
    ]);
    // Dubai time: 21:30 UTC on 30 Nov is 01:30 on 1 Dec.
    expect(rows[1]).toEqual([
      'PA-1',
      '=HYPERLINK("http://x","click")',
      'Dr. Test',
      'Test Clinic',
      '+MRI',
      'M54.5',
      'Urgent',
      'Under review',
      1500.5,
      null,
      '2026-12-01 01:30',
      '2026-12-01 10:00',
      '',
    ]);
    // The cells that start with = or + are written as text, so Excel won't run them.
    const csv = toCsv(rows);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""click"")"`);
    expect(csv).toContain(",'+MRI,");
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('says when the file holds only the first rows', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { row_count: 2, truncated: true, rows: [exportRow(), exportRow({ external_ref: 'PA-2' })] },
      error: null,
    } as never);
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Download CSV' }));
    expect(await within(dialog).findByTestId('preauth-export-done')).toHaveTextContent(
      'Downloaded the first 2 pre-authorizations (the most one export can hold).'
    );
  });

  it('shows a plain message and downloads nothing when the database refuses', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'Only insurance members of this organization can export pre-authorizations' },
    } as never);
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Download CSV' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "You don't have permission to export these pre-authorizations."
    );
    expect(dialog).not.toHaveTextContent('42501');
    expect(downloadCsv).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('shows "try again" when the export fails for another reason', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(supabase.rpc).mockResolvedValue({ data: null, error: { code: '57014', message: 'canceling statement' } } as never);
    renderPage();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Download CSV' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not export. Try again.');
    expect(dialog).not.toHaveTextContent('canceling statement');
    expect(downloadCsv).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('the Export button is off when there are no pre-auths', () => {
    vi.mocked(useInsurancePortal).mockReturnValue({ data: portalData([]), loading: false, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByTestId('preauth-export-button')).toBeDisabled();
  });
});

describe('Pre-authorization export in Arabic (QA-603)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('shows the button, the dialog and the file headers in Arabic', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { row_count: 1, truncated: false, rows: [exportRow({ status: 'approved', priority: 'routine' })] },
      error: null,
    } as never);
    renderPage();
    expect(screen.getByTestId('preauth-export-button')).toHaveTextContent('تصدير CSV');
    const dialog = await openDialog();
    expect(dialog).toHaveAttribute('dir', 'rtl');
    expect(within(dialog).getByRole('heading', { name: 'تصدير الموافقات المسبقة' })).toBeInTheDocument();
    expect(within(dialog).getByTestId('preauth-export-count')).toHaveTextContent('سيحتوي الملف على ٣ موافقات مسبقة.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'تنزيل ملف CSV' }));
    expect(await within(dialog).findByTestId('preauth-export-done')).toHaveTextContent('تم تنزيل موافقة مسبقة واحدة.');
    const [, rows] = vi.mocked(downloadCsv).mock.calls[0];
    expect(rows[0][0]).toBe('رقم الموافقة');
    expect(rows[0][1]).toBe('المريض');
    expect(rows[1][6]).toBe(i18n.t('insurance.preAuth.priorityRoutine'));
    expect(rows[1][7]).toBe('معتمدة');
    // Dates and amounts stay in Western digits in the file, so spreadsheets can sort them.
    expect(rows[1][10]).toBe('2026-12-01 01:30');
    expect(rows[1][8]).toBe(1500.5);
  });
});

describe('Pre-authorization export file (QA-603)', () => {
  const t = i18n.getFixedT('en');

  it('names the file after the insurer and the Dubai date', () => {
    // 21:00 UTC on 31 Dec is already 1 Jan in Dubai.
    expect(preAuthExportFileName('QA Insurer!', new Date('2026-12-31T21:00:00.000Z'))).toBe(
      'pre-authorizations-qa-insurer-2027-01-01.csv'
    );
    expect(preAuthExportFileName(null, new Date('2026-12-23T08:00:00.000Z'))).toBe('pre-authorizations-2026-12-23.csv');
  });

  it('keeps unknown statuses as they are and leaves bad amounts empty', () => {
    const rows = preAuthExportTable([exportRow({ status: 'pending_info', priority: null, requested_amount_aed: 'abc' })], t);
    expect(rows[1][6]).toBeNull();
    expect(rows[1][7]).toBe('pending_info');
    expect(rows[1][8]).toBeNull();
  });
});
