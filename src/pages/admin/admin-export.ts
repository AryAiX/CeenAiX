import type { TFunction } from 'i18next';
import { clinicDateKey, clinicTodayKey } from '../../lib/clinic-booking-time';
import { downloadCsv, type CsvCell } from '../../lib/csv-export';
import { supabase } from '../../lib/supabase';

/**
 * QA-610 (backlog B-A01): admin CSV exports. The database (admin_export) checks the super admin,
 * picks the columns (patients: account id and name only), and records the export in the audit
 * log before any row comes back. The file is written formula-safe (csv-export), with headings
 * and statuses in the page language and dates as Dubai days.
 */
export const ADMIN_EXPORT_KINDS = ['doctors', 'organizations', 'patients', 'insurers', 'ai_usage'] as const;
export type AdminExportKind = (typeof ADMIN_EXPORT_KINDS)[number];

export interface AdminExportResult {
  rows: Array<Record<string, unknown>>;
  total: number;
  truncated: boolean;
}

export async function fetchAdminExport(kind: AdminExportKind): Promise<AdminExportResult> {
  const { data, error } = await supabase.rpc('admin_export', { p_kind: kind });
  if (error) throw error;
  const raw = (data ?? {}) as { rows?: unknown; total?: unknown; truncated?: unknown };
  const rows = Array.isArray(raw.rows) ? (raw.rows as Array<Record<string, unknown>>) : [];
  return { rows, total: Number(raw.total ?? rows.length), truncated: raw.truncated === true };
}

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
const num = (value: unknown): CsvCell => (value === null || value === undefined || value === '' ? '' : Number(value));
const day = (value: unknown): string => (typeof value === 'string' && value ? clinicDateKey(value) : '');
/** A status in the page language, or the stored word when there is no translation. */
const label = (t: TFunction, key: string, value: unknown): string =>
  value === null || value === undefined || value === '' ? '' : t(`${key}.${String(value)}`, { defaultValue: String(value) });

const AI_FIGURES = [
  ['sessions_today', 'sessionsToday'],
  ['sessions_7d', 'sessions7d'],
  ['sessions_30d', 'sessions30d'],
  ['signed_in_30d', 'signedIn30d'],
  ['guest_30d', 'guests30d'],
  ['questions_30d', 'questions30d'],
  ['replies_30d', 'replies30d'],
  ['helpful_30d', 'helpful30d'],
  ['not_helpful_30d', 'notHelpful30d'],
] as const;

export const adminExportTable = (kind: AdminExportKind, rows: ReadonlyArray<Record<string, unknown>>, t: TFunction): CsvCell[][] => {
  const C = `admin.portal.export.col`;
  const head = (...keys: string[]) => keys.map((key) => t(`${C}.${key}`));
  switch (kind) {
    case 'doctors':
      return [
        head('name', 'specialty', 'licenceNumber', 'licenceStatus', 'licenceExpiry', 'clinics', 'accountStatus', 'accountId'),
        ...rows.map((row) => [
          text(row.full_name),
          text(row.specialization),
          text(row.license_number),
          row.licence_group === 'blocked'
            ? t(`admin.portal.doctors.licence.${row.dha_status === 'rejected' ? 'rejected' : 'suspended'}`)
            : label(t, 'admin.portal.doctors.licence', row.licence_group),
          day(row.license_expiry),
          text(row.clinics),
          label(t, 'admin.portal.users.status', row.account_status),
          text(row.user_id),
        ]),
      ];
    case 'organizations':
      return [
        head('name', 'kind', 'city', 'status', 'contractStart', 'contractEnd', 'seatsAllocated', 'seatsUsed', 'created', 'organizationId'),
        ...rows.map((row) => [
          text(row.name),
          label(t, 'admin.portal.orgs.kind', row.kind),
          text(row.city),
          label(t, 'admin.portal.orgs.status', row.status),
          day(row.contract_started_at),
          day(row.contract_ends_at),
          num(row.seats_allocated),
          num(row.seats_used),
          day(row.created_at),
          text(row.id),
        ]),
      ];
    case 'patients':
      return [head('accountId', 'name'), ...rows.map((row) => [text(row.user_id), text(row.full_name)])];
    case 'insurers':
      return [
        head('name', 'status', 'city', 'activeMembers', 'claimsToday', 'claimsTodayAed', 'claimsPending', 'openFraudAlerts', 'organizationId'),
        ...rows.map((row) => [
          text(row.name),
          label(t, 'admin.portal.orgs.status', row.status),
          text(row.city),
          num(row.active_members),
          num(row.claims_today),
          num(row.claims_today_aed),
          num(row.claims_pending),
          num(row.open_fraud_alerts),
          text(row.organization_id),
        ]),
      ];
    case 'ai_usage': {
      const figures = rows[0] ?? {};
      return [
        head('measure', 'value'),
        ...AI_FIGURES.map(([field, key]) => [t(`admin.portal.export.ai.${key}`), num(figures[field] ?? 0)]),
      ];
    }
  }
};

export const adminExportFileName = (kind: AdminExportKind, now: Date = new Date()): string =>
  `ceenaix-${kind.replace('_', '-')}-${clinicTodayKey(now)}.csv`;

/** Reads the rows (the database records the export first), then downloads the file. */
export async function exportAdminData(kind: AdminExportKind, t: TFunction): Promise<AdminExportResult> {
  const result = await fetchAdminExport(kind);
  downloadCsv(adminExportFileName(kind), adminExportTable(kind, result.rows, t));
  return result;
}

export const adminExportErrorKey = (error: unknown): string => {
  const raw = error as { code?: string } | null;
  return raw?.code === '42501' ? 'admin.portal.export.noPermission' : 'admin.portal.export.failed';
};
