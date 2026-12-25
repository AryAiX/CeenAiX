import { useAdminPagedList } from './use-admin-paged-list';

export type LicenceKind = 'doctor' | 'clinic' | 'pharmacy';
export type LicenceFactGroup = 'expired' | 'blocked' | 'unconfirmed' | 'expiring' | 'valid';

export interface LicenceFacts extends Record<LicenceFactGroup, number> {
  total: number;
  /** The latest check a super admin recorded; null when none was recorded. */
  last_checked_at: string | null;
}

export interface NabidhFacts {
  clinics: number;
  set_up: number;
  key_expired: number;
  waiting: number;
  blocked: number;
  failed: number;
  last_accepted_at: string | null;
}

export interface ComplianceFactsData {
  generated_at: string;
  licences: Record<LicenceKind, LicenceFacts>;
  /** Organizations whose licence CeenAiX does not check yet. */
  not_checked: { lab: number; insurance: number };
  nabidh: NabidhFacts;
}

/** A licence that is expired, blocked, not confirmed or about to expire. */
export interface LicenceProblemRow extends Record<string, unknown> {
  key: string;
  kind: LicenceKind;
  id: string;
  name: string;
  licence_group: Exclude<LicenceFactGroup, 'valid'>;
  license_expiry: string | null;
  last_checked_at: string | null;
}

/**
 * QA-638 (B-A02): facts the platform really holds about licences and NABIDH, each with its last
 * check, plus the licences that need attention, worst first. There is no score.
 */
export function useAdminComplianceFacts() {
  const list = useAdminPagedList<LicenceProblemRow>('admin_compliance_facts_page', {}, 'key');
  const facts = list.extra.licences ? (list.extra as unknown as ComplianceFactsData) : null;
  return { ...list, facts };
}
