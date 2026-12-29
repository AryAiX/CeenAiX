import type { ComplianceFactsData, LicenceFacts } from '../../hooks/use-admin-compliance-facts';

/** QA-638: licence figures of one kind, all zero unless given. */
export const licenceFacts = (overrides: Partial<LicenceFacts> = {}): LicenceFacts => ({
  total: 0, valid: 0, expiring: 0, expired: 0, unconfirmed: 0, blocked: 0, last_checked_at: null, ...overrides,
});

/** QA-638: what admin_compliance_facts_page returns, with nothing recorded unless given. */
export const complianceFactsPayload = (overrides: Partial<ComplianceFactsData> = {}) => ({
  generated_at: '2026-12-25T10:30:00Z',
  licences: { doctor: licenceFacts(), clinic: licenceFacts(), pharmacy: licenceFacts() },
  not_checked: { lab: 0, insurance: 0 },
  nabidh: { clinics: 0, set_up: 0, key_expired: 0, waiting: 0, blocked: 0, failed: 0, last_accepted_at: null },
  total: 0,
  rows: [],
  ...overrides,
});
