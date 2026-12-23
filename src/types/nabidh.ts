export type NabidhSubmissionStatus = 'queued' | 'blocked' | 'sent' | 'accepted' | 'failed';

export type NabidhAttemptOutcome = 'sent' | 'accepted' | 'failed' | 'rejected' | 'not_configured';

export type NabidhSetupState = 'not_set_up' | 'off' | 'credentials_missing' | 'enabled';

export interface ClinicNabidhSettings {
  enabled: boolean;
  facilityCode: string | null;
  alertFailed: boolean;
  alertBlocked: boolean;
  alertUnsent: boolean;
  unsentAfterHours: number;
  alertExpiry: boolean;
}

export interface ClinicNabidhSubmission {
  id: string;
  appointmentId: string;
  patientName: string;
  status: NabidhSubmissionStatus;
  blockedReason: string | null;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string | null;
  lastOutcome: NabidhAttemptOutcome | null;
  lastError: string | null;
  encounterClosedAt: string;
}

export interface ClinicNabidhOverview {
  facilityId: string;
  isAdmin: boolean;
  canManage: boolean;
  settings: ClinicNabidhSettings | null;
  hasCredentials: boolean;
  credentialsExpiry: string | null;
  facilityLicenseNumber: string | null;
  facilityLicenseExpiry: string | null;
  counts: Record<NabidhSubmissionStatus, number>;
  recent: ClinicNabidhSubmission[];
}

export interface ClinicNabidhCredentialsInput {
  clientId: string;
  clientSecret: string;
  expiry: string;
}

/** QA-600 (B-C03): what the clinic dashboard's NABIDH card shows (no patient data). */
export interface ClinicNabidhStatusCard {
  state: NabidhSetupState;
  /** YYYY-MM-DD; only when credentials are saved */
  credentialsExpiry: string | null;
  /** YYYY-MM-DD */
  facilityLicenseExpiry: string | null;
  /** visits completed in the last 7 days, by submission status */
  last7Days: Record<NabidhSubmissionStatus, number>;
  /** failed or blocked visits of any date */
  needsAttention: number;
}
