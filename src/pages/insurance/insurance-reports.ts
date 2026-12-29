import type { TFunction } from 'i18next';
import type { InsuranceReportKind } from '../../hooks';
import { supabase } from '../../lib/supabase';
import { clinicDateKey, clinicTimeOfDay, clinicTodayKey } from '../../lib/clinic-booking-time';
import { downloadCsv, type CsvCell } from '../../lib/csv-export';

/**
 * QA-605 (B-I04): insurer report files.
 *
 * insurance_create_report builds a totals-only report (claims or pre-authorizations, one period) and
 * keeps it in a locked table; insurance_download_report returns it to the insurer's staff and writes
 * an audit record. The browser only turns the stored figures into a CSV (page language, formula-safe).
 */
export interface InsuranceReportStatusRow {
  status: string;
  count: number;
  amount_aed: number | string | null;
  approved_amount_aed: number | string | null;
}

export interface InsuranceReportProviderRow {
  provider_name: string | null;
  count: number;
  amount_aed: number | string | null;
  approved_count: number;
  approved_amount_aed: number | string | null;
  denied_count: number;
}

export interface InsuranceReportFile {
  kind: InsuranceReportKind;
  period_start: string;
  period_end: string;
  generated_at: string;
  by_status: InsuranceReportStatusRow[];
  by_provider: InsuranceReportProviderRow[];
  totals: {
    count: number;
    amount_aed: number | string | null;
    approved_count: number;
    approved_amount_aed: number | string | null;
    denied_count: number;
  };
}

export interface InsuranceReportDownload {
  report_name: string;
  period_label: string;
  report_kind: InsuranceReportKind;
  report: InsuranceReportFile;
}

export async function createInsuranceReport(
  organizationId: string,
  kind: InsuranceReportKind,
  periodStart: string,
  periodEnd: string
): Promise<string> {
  const { data, error } = await supabase.rpc('insurance_create_report', {
    p_organization_id: organizationId,
    p_report_kind: kind,
    p_period_start: periodStart,
    p_period_end: periodEnd,
  });
  if (error) throw error;
  if (typeof data !== 'string' || !data) throw new Error('The report was not created.');
  return data;
}

export async function fetchInsuranceReport(runId: string): Promise<InsuranceReportDownload> {
  const { data, error } = await supabase.rpc('insurance_download_report', { p_run_id: runId });
  if (error) throw error;
  const result = data as InsuranceReportDownload | null;
  if (!result?.report) throw new Error('This report has no file.');
  return result;
}

const money = (value: number | string | null | undefined): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
};

const STATUS_KEY = 'insurance.reportFiles.status';

/** The CSV rows: a short heading block, totals by status, then by provider. No patient data exists in the report. */
export const insuranceReportTable = (
  file: InsuranceReportFile,
  organizationName: string,
  t: TFunction
): CsvCell[][] => {
  const R = 'insurance.reportFiles';
  const amountLabel = t(file.kind === 'claims_summary' ? `${R}.col.amountClaimed` : `${R}.col.amountRequested`);
  const generated = file.generated_at ? `${clinicDateKey(file.generated_at)} ${clinicTimeOfDay(file.generated_at)}` : '';
  return [
    [t(`${R}.col.report`), t(`${R}.kind.${file.kind}`)],
    [t(`${R}.col.insurer`), organizationName],
    [t(`${R}.col.period`), `${file.period_start} – ${file.period_end}`],
    [t(`${R}.col.generatedAt`), generated],
    [t(`${R}.col.contents`), t(`${R}.totalsOnly`)],
    [],
    [t(`${R}.col.status`), t(`${R}.col.count`), amountLabel, t(`${R}.col.amountApproved`)],
    ...file.by_status.map((row): CsvCell[] => [
      t(`${STATUS_KEY}.${row.status}`, { defaultValue: row.status }),
      row.count,
      money(row.amount_aed),
      money(row.approved_amount_aed),
    ]),
    [t(`${R}.col.total`), file.totals.count, money(file.totals.amount_aed), money(file.totals.approved_amount_aed)],
    [],
    [
      t(`${R}.col.provider`),
      t(`${R}.col.count`),
      amountLabel,
      t(`${R}.col.approvedCount`),
      t(`${R}.col.amountApproved`),
      t(`${R}.col.deniedCount`),
    ],
    ...file.by_provider.map((row): CsvCell[] => [
      row.provider_name ?? '',
      row.count,
      money(row.amount_aed),
      row.approved_count,
      money(row.approved_amount_aed),
      row.denied_count,
    ]),
  ];
};

export const insuranceReportFileName = (
  organizationSlug: string | null | undefined,
  file: Pick<InsuranceReportFile, 'kind' | 'period_start' | 'period_end'>
): string => {
  const slug = (organizationSlug ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  const kind = file.kind === 'claims_summary' ? 'claims-summary' : 'pre-authorization-summary';
  return `${kind}${slug ? `-${slug}` : ''}-${file.period_start}-to-${file.period_end}.csv`;
};

/** Reads the report (audited) and downloads it as CSV. */
export async function downloadInsuranceReport(
  runId: string,
  organization: { name: string; slug?: string | null },
  t: TFunction
): Promise<void> {
  const result = await fetchInsuranceReport(runId);
  downloadCsv(insuranceReportFileName(organization.slug, result.report), insuranceReportTable(result.report, organization.name, t));
}

/** Default period: the 1st of this month (Dubai) to today. */
export const defaultReportPeriod = (now: Date = new Date()): { start: string; end: string } => {
  const today = clinicTodayKey(now);
  return { start: `${today.slice(0, 8)}01`, end: today };
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Same rules as the database: start ≤ end, not in the future, one year at most. Returns a locale key or null. */
export const reportPeriodProblem = (start: string, end: string, now: Date = new Date()): string | null => {
  const dateLike = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateLike.test(start) || !dateLike.test(end)) return 'insurance.reportFiles.periodMissing';
  if (start > end) return 'insurance.reportFiles.periodOrder';
  if (end > clinicTodayKey(now)) return 'insurance.reportFiles.periodFuture';
  if ((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS > 365) return 'insurance.reportFiles.periodTooLong';
  return null;
};

/** QA-605: plain messages for what the database refuses; the raw error goes to the console. */
export const insuranceReportErrorKey = (error: unknown): string => {
  const raw = error as { code?: string; message?: string } | null;
  const message = raw?.message ?? '';
  if (raw?.code === '42501') return 'insurance.reportFiles.noPermission';
  if (message.includes('on or before the end date')) return 'insurance.reportFiles.periodOrder';
  if (message.includes('end in the future')) return 'insurance.reportFiles.periodFuture';
  if (message.includes('one year at most')) return 'insurance.reportFiles.periodTooLong';
  if (message.includes('has no file')) return 'insurance.reportFiles.noFile';
  return 'insurance.reportFiles.failed';
};
