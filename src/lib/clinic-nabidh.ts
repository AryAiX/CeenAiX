import type { ClinicNabidhCredentialsInput, ClinicNabidhSubmission } from '../types/nabidh';

/** i18n key under clinic.settingsPage.nabidh.errors */
export type NabidhFieldError =
  | 'codeRequired'
  | 'codeInvalid'
  | 'hoursRange'
  | 'clientIdRequired'
  | 'clientSecretRequired'
  | 'expiryRequired';

export const NABIDH_FACILITY_CODE_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
export const NABIDH_UNSENT_HOURS_MIN = 1;
export const NABIDH_UNSENT_HOURS_MAX = 720;

/** Same rules as clinic_update_nabidh_settings. */
export const validateNabidhSetup = (enabled: boolean, facilityCode: string): NabidhFieldError | null => {
  const code = facilityCode.trim();
  if (!code) return enabled ? 'codeRequired' : null;
  return NABIDH_FACILITY_CODE_PATTERN.test(code) ? null : 'codeInvalid';
};

export const parseUnsentHours = (value: string): { ok: true; value: number } | { ok: false; error: NabidhFieldError } => {
  const trimmed = value.trim();
  const hours = Number(trimmed);
  if (!/^\d+$/.test(trimmed) || hours < NABIDH_UNSENT_HOURS_MIN || hours > NABIDH_UNSENT_HOURS_MAX) {
    return { ok: false, error: 'hoursRange' };
  }
  return { ok: true, value: hours };
};

export type NabidhCredentialsErrors = Partial<Record<keyof ClinicNabidhCredentialsInput, NabidhFieldError>>;

/** Same rules as set_facility_nabidh_credentials; todayKey is the clinic (Dubai) date, YYYY-MM-DD. */
export const validateNabidhCredentials = (input: ClinicNabidhCredentialsInput, todayKey: string): NabidhCredentialsErrors => {
  const errors: NabidhCredentialsErrors = {};
  if (!input.clientId.trim()) errors.clientId = 'clientIdRequired';
  if (!input.clientSecret.trim()) errors.clientSecret = 'clientSecretRequired';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiry) || input.expiry < todayKey) errors.expiry = 'expiryRequired';
  return errors;
};

/** i18n key under clinic.settingsPage.nabidh.row for one submission, with its values. */
export const nabidhSubmissionLabel = (
  submission: Pick<ClinicNabidhSubmission, 'status' | 'lastOutcome' | 'attempts' | 'maxAttempts'>
): { key: string; values?: Record<string, number> } => {
  switch (submission.status) {
    case 'blocked':
      return { key: 'blocked' };
    case 'sent':
      return { key: 'sent' };
    case 'accepted':
      return { key: 'accepted' };
    case 'failed':
      return submission.lastOutcome === 'rejected'
        ? { key: 'rejected' }
        : { key: 'failed', values: { attempts: submission.attempts } };
    case 'queued':
      if (submission.lastOutcome === 'not_configured') return { key: 'notConfigured' };
      if (submission.lastOutcome === 'failed' && submission.attempts > 0) {
        return { key: 'retrying', values: { attempts: submission.attempts, max: submission.maxAttempts } };
      }
      return { key: 'queued' };
  }
};

/** Days before a DHA licence or NABIDH credentials expiry when the clinic is warned (same as nabidh_raise_clinic_alerts). */
export const NABIDH_EXPIRY_WARNING_DAYS = 30;

/** QA-600: 'expired' before the clinic (Dubai) day todayKey, 'soon' within 30 days, else null. Dates are YYYY-MM-DD. */
export const nabidhExpiryNotice = (expiry: string | null, todayKey: string): 'expired' | 'soon' | null => {
  if (!expiry || !/^\d{4}-\d{2}-\d{2}/.test(expiry)) return null;
  const day = expiry.slice(0, 10);
  if (day < todayKey) return 'expired';
  const limit = new Date(`${todayKey}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + NABIDH_EXPIRY_WARNING_DAYS);
  return day <= limit.toISOString().slice(0, 10) ? 'soon' : null;
};
