import type { TFunction } from 'i18next';
import { supabase } from '../../lib/supabase';
import { clinicDateKey, clinicTimeOfDay, clinicTodayKey } from '../../lib/clinic-booking-time';
import { downloadCsv, type CsvCell } from '../../lib/csv-export';

/**
 * QA-603 (B-I06): the pre-authorization export.
 *
 * The rows come from insurance_export_pre_authorizations, which allows only this insurer's staff
 * and writes the export to the audit log. Cells go through csv-export (formula-safe, Excel-ready);
 * times are in clinic (Dubai) time; headers, statuses and priorities in the page language.
 */
export interface PreAuthExportRow {
  external_ref: string;
  patient_name: string | null;
  clinician_name: string | null;
  provider_name: string | null;
  procedure_name: string | null;
  procedure_icd_code: string | null;
  priority: string | null;
  status: string | null;
  requested_amount_aed: number | string | null;
  approved_amount_aed: number | string | null;
  requested_at: string | null;
  sla_due_at: string | null;
  decision_at: string | null;
}

export interface PreAuthExport {
  rowCount: number;
  truncated: boolean;
  rows: PreAuthExportRow[];
}

export async function fetchPreAuthExport(organizationId: string): Promise<PreAuthExport> {
  const { data, error } = await supabase.rpc('insurance_export_pre_authorizations', { p_organization_id: organizationId });
  if (error) throw error;
  const raw = (data ?? {}) as { row_count?: number; truncated?: boolean; rows?: PreAuthExportRow[] };
  const rows = Array.isArray(raw.rows) ? raw.rows : [];
  return { rowCount: Number(raw.row_count ?? rows.length), truncated: Boolean(raw.truncated), rows };
}

const clinicDateTime = (value: string | null): string => (value ? `${clinicDateKey(value)} ${clinicTimeOfDay(value)}` : '');

const amount = (value: number | string | null): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const STATUS_KEYS: Record<string, string> = {
  review: 'insurance.preAuthExport.statusReview',
  overdue: 'insurance.preAuthExport.statusOverdue',
  approved: 'insurance.preAuthExport.statusApproved',
  denied: 'insurance.preAuthExport.statusDenied',
};

const PRIORITY_KEYS: Record<string, string> = {
  urgent: 'insurance.preAuth.priorityUrgent',
  high: 'insurance.preAuth.priorityHigh',
  routine: 'insurance.preAuth.priorityRoutine',
};

/** Header row + one row per pre-auth, ready for downloadCsv. */
export const preAuthExportTable = (rows: readonly PreAuthExportRow[], t: TFunction): CsvCell[][] => {
  const C = 'insurance.preAuthExport.col';
  return [
    [
      t(`${C}.ref`),
      t(`${C}.patient`),
      t(`${C}.doctor`),
      t(`${C}.provider`),
      t(`${C}.procedure`),
      t(`${C}.icd`),
      t(`${C}.priority`),
      t(`${C}.status`),
      t(`${C}.requested`),
      t(`${C}.approved`),
      t(`${C}.requestedAt`),
      t(`${C}.dueAt`),
      t(`${C}.decidedAt`),
    ],
    ...rows.map((row): CsvCell[] => [
      row.external_ref,
      row.patient_name,
      row.clinician_name,
      row.provider_name,
      row.procedure_name,
      row.procedure_icd_code,
      row.priority && PRIORITY_KEYS[row.priority] ? t(PRIORITY_KEYS[row.priority]) : row.priority,
      row.status && STATUS_KEYS[row.status] ? t(STATUS_KEYS[row.status]) : row.status,
      amount(row.requested_amount_aed),
      amount(row.approved_amount_aed),
      clinicDateTime(row.requested_at),
      clinicDateTime(row.sla_due_at),
      clinicDateTime(row.decision_at),
    ]),
  ];
};

export const preAuthExportFileName = (organizationSlug: string | null | undefined, now: Date = new Date()): string => {
  const slug = (organizationSlug ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return `pre-authorizations${slug ? `-${slug}` : ''}-${clinicTodayKey(now)}.csv`;
};

/** Reads the rows (recorded in the audit log) and downloads the file. Returns how many rows it has. */
export async function exportPreAuthorizations(
  organization: { id: string; slug?: string | null },
  t: TFunction
): Promise<PreAuthExport> {
  const result = await fetchPreAuthExport(organization.id);
  downloadCsv(preAuthExportFileName(organization.slug), preAuthExportTable(result.rows, t));
  return result;
}
