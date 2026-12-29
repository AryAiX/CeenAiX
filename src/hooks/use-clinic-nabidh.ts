import { supabase } from '../lib/supabase';
import type {
  ClinicNabidhCredentialsInput,
  ClinicNabidhOverview,
  ClinicNabidhSettings,
  ClinicNabidhStatusCard,
  ClinicNabidhSubmission,
  NabidhAttemptOutcome,
  NabidhSetupState,
  NabidhSubmissionStatus,
} from '../types/nabidh';
import { useQuery } from './use-query';

export const NABIDH_STATUSES: NabidhSubmissionStatus[] = ['queued', 'blocked', 'sent', 'accepted', 'failed'];
const OUTCOMES: NabidhAttemptOutcome[] = ['sent', 'accepted', 'failed', 'rejected', 'not_configured'];
export const DEFAULT_UNSENT_AFTER_HOURS = 48;

interface OverviewRpcSettings {
  enabled?: boolean | null;
  nabidh_facility_code?: string | null;
  alert_failed?: boolean | null;
  alert_blocked?: boolean | null;
  alert_unsent?: boolean | null;
  unsent_after_hours?: number | null;
  alert_expiry?: boolean | null;
}

interface OverviewRpcSubmission {
  id: string;
  appointment_id: string;
  patient_name: string | null;
  status: string;
  blocked_reason: string | null;
  attempts: number | null;
  max_attempts: number | null;
  next_attempt_at: string | null;
  last_outcome: string | null;
  last_error: string | null;
  encounter_closed_at: string;
}

interface OverviewRpc {
  facility_id: string;
  is_admin: boolean | null;
  can_manage: boolean | null;
  settings: OverviewRpcSettings | null;
  has_credentials: boolean | null;
  credentials_expiry: string | null;
  facility_license_number: string | null;
  facility_license_expiry: string | null;
  counts: Partial<Record<string, number>> | null;
  recent: OverviewRpcSubmission[] | null;
}

const isStatus = (value: string): value is NabidhSubmissionStatus =>
  (NABIDH_STATUSES as string[]).includes(value);
const isOutcome = (value: string | null): value is NabidhAttemptOutcome =>
  value !== null && (OUTCOMES as string[]).includes(value);

const toSettings = (raw: OverviewRpcSettings): ClinicNabidhSettings => ({
  enabled: Boolean(raw.enabled),
  facilityCode: raw.nabidh_facility_code ?? null,
  alertFailed: raw.alert_failed ?? true,
  alertBlocked: raw.alert_blocked ?? true,
  alertUnsent: raw.alert_unsent ?? true,
  unsentAfterHours: raw.unsent_after_hours ?? DEFAULT_UNSENT_AFTER_HOURS,
  alertExpiry: raw.alert_expiry ?? true,
});

const toSubmission = (raw: OverviewRpcSubmission): ClinicNabidhSubmission | null => {
  if (!isStatus(raw.status)) return null;
  return {
    id: raw.id,
    appointmentId: raw.appointment_id,
    patientName: raw.patient_name ?? '',
    status: raw.status,
    blockedReason: raw.blocked_reason,
    attempts: raw.attempts ?? 0,
    maxAttempts: raw.max_attempts ?? 0,
    nextAttemptAt: raw.next_attempt_at,
    lastOutcome: isOutcome(raw.last_outcome) ? raw.last_outcome : null,
    lastError: raw.last_error,
    encounterClosedAt: raw.encounter_closed_at,
  };
};

export const toClinicNabidhOverview = (raw: OverviewRpc): ClinicNabidhOverview => ({
  facilityId: raw.facility_id,
  isAdmin: Boolean(raw.is_admin),
  canManage: Boolean(raw.can_manage),
  settings: raw.settings ? toSettings(raw.settings) : null,
  hasCredentials: Boolean(raw.has_credentials),
  credentialsExpiry: raw.credentials_expiry,
  facilityLicenseNumber: raw.facility_license_number,
  facilityLicenseExpiry: raw.facility_license_expiry,
  counts: Object.fromEntries(NABIDH_STATUSES.map((status) => [status, Number(raw.counts?.[status] ?? 0)])) as Record<
    NabidhSubmissionStatus,
    number
  >,
  recent: (raw.recent ?? []).map(toSubmission).filter((row): row is ClinicNabidhSubmission => row !== null),
});

/** QA-231: what the status line may claim. "Enabled" never means NABIDH has received anything. */
export const nabidhSetupState = (overview: Pick<ClinicNabidhOverview, 'settings' | 'hasCredentials'>): NabidhSetupState => {
  const { settings, hasCredentials } = overview;
  if (!settings || (!settings.enabled && !settings.facilityCode && !hasCredentials)) return 'not_set_up';
  if (!settings.enabled) return 'off';
  if (!hasCredentials) return 'credentials_missing';
  return 'enabled';
};

export async function fetchClinicNabidhOverview(): Promise<ClinicNabidhOverview> {
  const { data, error } = await supabase.rpc('clinic_nabidh_overview');
  if (error) throw error;
  if (!data) throw new Error('No NABIDH overview returned.');
  return toClinicNabidhOverview(data as OverviewRpc);
}

/** QA-231: the clinic's NABIDH settings, queue counts and recent submissions. */
export function useClinicNabidh() {
  return useQuery<ClinicNabidhOverview>(fetchClinicNabidhOverview, []);
}

interface StatusCardRpc {
  has_settings?: boolean | null;
  enabled?: boolean | null;
  has_facility_code?: boolean | null;
  has_credentials?: boolean | null;
  credentials_expiry?: string | null;
  facility_license_expiry?: string | null;
  last_7_days?: Partial<Record<string, number>> | null;
  needs_attention?: number | null;
}

/** QA-600 (B-C03): the dashboard card; the setup state follows the same rules as the Settings page. */
export const toClinicNabidhStatusCard = (raw: StatusCardRpc): ClinicNabidhStatusCard => ({
  state: nabidhSetupState({
    settings: raw.has_settings
      ? toSettings({ enabled: raw.enabled, nabidh_facility_code: raw.has_facility_code ? 'on file' : null })
      : null,
    hasCredentials: Boolean(raw.has_credentials),
  }),
  credentialsExpiry: raw.credentials_expiry ?? null,
  facilityLicenseExpiry: raw.facility_license_expiry ?? null,
  last7Days: Object.fromEntries(NABIDH_STATUSES.map((status) => [status, Number(raw.last_7_days?.[status] ?? 0)])) as Record<
    NabidhSubmissionStatus,
    number
  >,
  needsAttention: Number(raw.needs_attention ?? 0),
});

export async function fetchClinicNabidhStatusCard(): Promise<ClinicNabidhStatusCard> {
  const { data, error } = await supabase.rpc('clinic_nabidh_status_card');
  if (error) throw error;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('No NABIDH status returned.');
  return toClinicNabidhStatusCard(data as StatusCardRpc);
}

export async function saveClinicNabidhSettings(settings: ClinicNabidhSettings): Promise<void> {
  const { error } = await supabase.rpc('clinic_update_nabidh_settings', {
    p_enabled: settings.enabled,
    p_nabidh_facility_code: settings.facilityCode?.trim() || null,
    p_alert_failed: settings.alertFailed,
    p_alert_blocked: settings.alertBlocked,
    p_alert_unsent: settings.alertUnsent,
    p_alert_expiry: settings.alertExpiry,
    p_unsent_after_hours: settings.unsentAfterHours,
  });
  if (error) throw error;
}

export async function saveClinicNabidhCredentials(input: ClinicNabidhCredentialsInput): Promise<void> {
  const { data, error } = await supabase.functions.invoke<{ success?: boolean }>('nabidh-credentials', {
    body: { client_id: input.clientId.trim(), client_secret: input.clientSecret, expiry: input.expiry },
  });
  if (error) throw error;
  if (data?.success !== true) throw new Error('NABIDH credentials were not saved.');
}

export async function retryClinicNabidhSubmission(id: string): Promise<void> {
  const { error } = await supabase.rpc('clinic_retry_nabidh_submission', { p_id: id });
  if (error) throw error;
}
