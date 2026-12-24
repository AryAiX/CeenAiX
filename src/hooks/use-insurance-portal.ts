import { supabase } from '../lib/supabase';
import { fetchAllPages } from '../lib/supabase-batches';
import { useQuery } from './use-query';

export interface InsuranceOrganization {
  id: string;
  name: string;
  slug: string;
  city: string | null;
}

export interface InsurancePayerProfile {
  displayName: string;
  arabicName: string | null;
  regulatorName: string;
  activeMembers: number;
  membersGold: number | null;
  membersSilver: number | null;
  membersBasic: number | null;
  officerName: string;
  officerTitle: string;
  aiAutoApprovalPercent: number | null;
  aiAutoApprovalChangePercent: number | null;
  avgProcessingHours: number | null;
  slaTargetStandardHours: number | null;
  slaTargetUrgentHours: number | null;
  /** QA-616 (Q5): the insurer's own stricter pre-auth targets, in minutes (null = the standard 6 h / 24 h). */
  preauthTargetOutpatientMinutes: number | null;
  preauthTargetInpatientMinutes: number | null;
  claimsTodayTotalAed: number | null;
  claimsTodayCount: number | null;
  claimsTodayApprovedCount: number | null;
  claimsTodayApprovedAed: number | null;
  claimsTodayPendingCount: number | null;
  claimsTodayPendingAed: number | null;
  claimsTodayDeniedCount: number | null;
  claimsTodayDeniedAed: number | null;
  claimsTodayAppealedCount: number | null;
  claimsTodayAppealedAed: number | null;
  damanExposureTodayAed: number | null;
  claimsMtdAed: number | null;
  claimsBudgetAed: number | null;
  claimsBudgetPct: number | null;
  priorMonthGrowthPercent: number | null;
}

export type InsurancePreAuthRequestType = 'outpatient' | 'inpatient' | 'emergency';

export interface InsurancePreAuthorization {
  id: string;
  externalRef: string;
  patientName: string;
  patientAge: number | null;
  patientGender: string | null;
  planTier: string | null;
  planLabel: string | null;
  clinicianName: string;
  providerName: string;
  procedureName: string;
  procedureIcdCode: string | null;
  priority: 'urgent' | 'high' | 'routine';
  status: 'overdue' | 'review' | 'approved' | 'denied';
  requestedAmountAed: number;
  approvedAmountAed: number | null;
  coverageLabel: string | null;
  coveragePercent: number | null;
  isCeenaixEprescribed: boolean;
  requestedAt: string;
  slaDueAt: string;
  /** QA-616 (Q5): outpatient / inpatient / emergency; the deadline follows from it (null = not set yet). */
  requestType: InsurancePreAuthRequestType | null;
  /** When the pre-auth was approved or denied (null while open). */
  decisionAt: string | null;
  /** The officer's approval note or denial reason (QA-334). */
  decisionNote: string | null;
}

export interface InsuranceClaim {
  id: string;
  externalRef: string;
  patientName: string;
  planName: string;
  planTier: string | null;
  claimType: string | null;
  providerName: string;
  amountAed: number;
  status: 'submitted' | 'under_review' | 'approved' | 'denied' | 'appealed';
  submittedAt: string;
  /** When the claim was approved or denied, and the officer's note or denial reason (QA-344). */
  adjudicatedAt?: string | null;
  adjudicationNote?: string | null;
  /**
   * QA-617 (Q5): payment target. Set by the database: 45 days after the first submission, 30 days
   * after a resubmission (resubmittedAt). paidAt is when the insurer recorded the payment.
   */
  resubmittedAt?: string | null;
  paymentDueAt?: string | null;
  paidAt?: string | null;
}

export interface InsuranceMember {
  id: string;
  externalMemberId: string;
  patientName: string;
  planName: string;
  utilizationPercent: number;
  claimCount: number;
  riskLevel: 'low' | 'medium' | 'high';
  isActive: boolean;
}

export interface InsuranceFraudAlert {
  id: string;
  externalRef: string;
  subjectName: string;
  subjectType: string;
  reason: string;
  score: number;
  exposureAmountAed: number;
  severity: 'high' | 'medium' | 'low';
  status: 'open' | 'investigating' | 'resolved';
  /** QA-356: when and why the alert was resolved (null while open). */
  resolvedAt?: string | null;
  resolutionNote?: string | null;
  /** QA-604 (B-I03): amount recovered or prevented, recorded when resolving (null = not recorded). */
  savingsAmountAed?: number | null;
}

export interface InsuranceNetworkProvider {
  id: string;
  providerName: string;
  specialty: string;
  claimsCount: number;
  approvalRatePercent: number;
  averageCostAed: number;
  performanceFlag: string;
  denialRatePercent: number | null;
  fraudScore: 'low' | 'medium' | 'high' | null;
  networkNote: string | null;
  /** QA-364: when the provider figures were last changed (they are entered by hand, not worked out from claims). */
  updatedAt?: string | null;
}

export interface InsuranceRiskSegment {
  id: string;
  segmentName: string;
  utilizationPercent: number;
  lossRatioPercent: number;
  forecastNote: string;
  /** QA-362: when the segment figures were last changed (they are entered by hand, not worked out from claims). */
  updatedAt?: string | null;
}

export interface InsuranceReportRun {
  id: string;
  reportName: string;
  periodLabel: string;
  status: 'ready' | 'running' | 'failed';
  storageUrl: string | null;
  /** QA-370: when the report run last changed. */
  updatedAt?: string | null;
  /** QA-605 (B-I04): set on reports created in the portal (they have a file); null on older runs. */
  reportKind?: InsuranceReportKind | null;
}

/** QA-605 (B-I04): the report files an insurer can create (totals only). */
export type InsuranceReportKind = 'claims_summary' | 'pre_auth_summary';
export const INSURANCE_REPORT_KINDS: readonly InsuranceReportKind[] = ['claims_summary', 'pre_auth_summary'];

export interface InsuranceSetting {
  id: string;
  settingKey: string;
  title: string;
  description: string;
  enabled: boolean;
}

export interface InsurancePortalData {
  organization: InsuranceOrganization | null;
  profile: InsurancePayerProfile | null;
  preAuthorizations: InsurancePreAuthorization[];
  claims: InsuranceClaim[];
  members: InsuranceMember[];
  fraudAlerts: InsuranceFraudAlert[];
  networkProviders: InsuranceNetworkProvider[];
  riskSegments: InsuranceRiskSegment[];
  reportRuns: InsuranceReportRun[];
  settings: InsuranceSetting[];
}

type PreAuthorizationDecision = 'approve' | 'review' | 'deny';
/** QA-340: the insurer cannot appeal its own decision (an appeal comes from the patient or provider). */
type ClaimDecision = 'approve' | 'review' | 'deny';
type FraudAlertStatus = InsuranceFraudAlert['status'];

interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  city: string | null;
}

export interface InsuranceOrganizationMembershipRow {
  organization_id: string;
  is_primary: boolean | null;
  starts_at: string | null;
  ends_at: string | null;
}

interface PayerProfileRow {
  display_name: string;
  arabic_name: string | null;
  regulator_name: string;
  active_members: number;
  members_gold: number | null;
  members_silver: number | null;
  members_basic: number | null;
  officer_name: string;
  officer_title: string;
  ai_auto_approval_percent: number | string | null;
  ai_auto_approval_change_percent: number | string | null;
  avg_processing_hours: number | string | null;
  sla_target_standard_hours: number | string | null;
  sla_target_urgent_hours: number | string | null;
  preauth_target_outpatient_minutes?: number | string | null;
  preauth_target_inpatient_minutes?: number | string | null;
  claims_today_total_aed: number | string | null;
  claims_today_count: number | null;
  claims_today_approved_count: number | null;
  claims_today_approved_aed: number | string | null;
  claims_today_pending_count: number | null;
  claims_today_pending_aed: number | string | null;
  claims_today_denied_count: number | null;
  claims_today_denied_aed: number | string | null;
  claims_today_appealed_count: number | null;
  claims_today_appealed_aed: number | string | null;
  daman_exposure_today_aed: number | string | null;
  claims_mtd_aed: number | string | null;
  claims_budget_aed: number | string | null;
  claims_budget_pct: number | string | null;
  prior_month_growth_percent: number | string | null;
}

interface PreAuthRow {
  id: string;
  external_ref: string;
  patient_name: string;
  patient_age: number | null;
  patient_gender: string | null;
  plan_tier: string | null;
  plan_label: string | null;
  clinician_name: string;
  provider_name: string;
  procedure_name: string;
  procedure_icd_code: string | null;
  priority: InsurancePreAuthorization['priority'];
  status: InsurancePreAuthorization['status'];
  requested_amount_aed: number | string | null;
  approved_amount_aed: number | string | null;
  coverage_label: string | null;
  coverage_percent: number | null;
  is_ceenaix_eprescribed: boolean | null;
  requested_at: string;
  sla_due_at: string;
  request_type?: string | null;
  decision_at: string | null;
  decision_note: string | null;
}

interface ClaimRow {
  id: string;
  external_ref: string;
  patient_name: string;
  plan_name: string;
  plan_tier: string | null;
  claim_type: string | null;
  provider_name: string;
  amount_aed: number | string | null;
  status: InsuranceClaim['status'];
  submitted_at: string;
  adjudicated_at: string | null;
  adjudication_note: string | null;
  resubmitted_at?: string | null;
  payment_due_at?: string | null;
  paid_at?: string | null;
}

interface MemberRow {
  id: string;
  external_member_id: string;
  patient_name: string;
  plan_name: string;
  utilization_percent: number;
  claim_count: number;
  risk_level: InsuranceMember['riskLevel'];
  is_active: boolean;
}

interface FraudRow {
  id: string;
  external_ref: string;
  subject_name: string;
  subject_type: string;
  reason: string;
  score: number;
  exposure_amount_aed: number | string | null;
  severity: InsuranceFraudAlert['severity'];
  status: InsuranceFraudAlert['status'];
  resolved_at: string | null;
  resolution_note: string | null;
  savings_amount_aed: number | string | null;
}

interface NetworkProviderRow {
  id: string;
  provider_name: string;
  specialty: string;
  claims_count: number;
  approval_rate_percent: number;
  average_cost_aed: number | string | null;
  performance_flag: string;
  denial_rate_percent: number | string | null;
  fraud_score: InsuranceNetworkProvider['fraudScore'];
  network_note: string | null;
  updated_at: string | null;
}

interface RiskSegmentRow {
  id: string;
  segment_name: string;
  utilization_percent: number;
  loss_ratio_percent: number;
  forecast_note: string;
  updated_at: string | null;
}

interface ReportRunRow {
  id: string;
  report_name: string;
  period_label: string;
  status: InsuranceReportRun['status'];
  storage_url: string | null;
  updated_at: string | null;
  report_kind: string | null;
}

interface SettingRow {
  id: string;
  setting_key: string;
  title: string;
  description: string;
  enabled: boolean;
}

const toNumber = (value: number | string | null | undefined): number => {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

const isPreAuthRequestType = (value: unknown): value is InsurancePreAuthRequestType =>
  value === 'outpatient' || value === 'inpatient' || value === 'emergency';

const toNullableNumber = (value: number | string | null | undefined): number | null => {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    if (value.trim() === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

export const INSURANCE_PORTAL_DECISION_ACTION_UNAVAILABLE_MESSAGE =
  'Insurance decision update failed. Please retry or contact platform support.';

export const INSURANCE_PORTAL_DECISION_RPC_NAMES = [
  'insurance_decide_pre_authorization',
  'insurance_adjudicate_claim',
  'insurance_update_fraud_alert_status',
  'insurance_set_setting_enabled',
] as const;

/** QA-329: memberships running now (started, not ended). */
export const activeInsuranceMemberships = (
  rows: ReadonlyArray<InsuranceOrganizationMembershipRow>,
  now: Date = new Date()
): InsuranceOrganizationMembershipRow[] => {
  const nowMs = now.getTime();
  const started = (value: string | null) => {
    if (!value) return true;
    const time = Date.parse(value);
    return Number.isFinite(time) && time <= nowMs;
  };
  const notEnded = (value: string | null) => {
    if (!value) return true;
    const time = Date.parse(value);
    return Number.isFinite(time) && time > nowMs;
  };
  return rows.filter((row) => started(row.starts_at) && notEnded(row.ends_at));
};

/**
 * QA-329: of the active insurers the person is a member of, the primary one, otherwise the
 * oldest (same rule as the pharmacy portal, QA-313). It used to refuse to open ("Select an
 * insurance organization…", with nothing to select) as soon as the person had a second
 * membership of ANY kind (a clinic or pharmacy too), and ignored memberships not started yet.
 * Organisations the person is not a member of are never chosen.
 */
export const pickMemberInsurer = <T extends { id: string; created_at?: string | null }>(
  memberships: ReadonlyArray<InsuranceOrganizationMembershipRow>,
  organizations: ReadonlyArray<T>
): T | null => {
  const memberIds = new Set(memberships.map((membership) => membership.organization_id));
  const primaryIds = new Set(memberships.filter((membership) => membership.is_primary).map((m) => m.organization_id));
  const candidates = organizations
    .filter((organization) => memberIds.has(organization.id))
    .sort(
      (a, b) =>
        Number(primaryIds.has(b.id)) - Number(primaryIds.has(a.id)) ||
        (a.created_at ?? '').localeCompare(b.created_at ?? '')
    );
  return candidates[0] ?? null;
};

export const INSURANCE_NO_MEMBERSHIP_MESSAGE = 'No active insurance organization membership found.';

const throwIfRpcError = (error: Error | null, fallbackMessage: string) => {
  if (!error) return;
  throw new Error(error.message || fallbackMessage);
};

/** Same limit as the database (QA-318). */
export const INSURANCE_DECISION_NOTE_MAX_LENGTH = 1000;

/** Approved and denied pre-authorizations are final (QA-318). */
export const isPreAuthorizationDecided = (status: InsurancePreAuthorization['status']): boolean =>
  status === 'approved' || status === 'denied';

export async function decidePreAuthorization(
  preAuthId: string,
  decision: PreAuthorizationDecision,
  approvedAmountAed: number | null = null,
  decisionNote: string | null = null
): Promise<void> {
  const note = decisionNote?.trim() ? decisionNote.trim() : null;
  if (note && note.length > INSURANCE_DECISION_NOTE_MAX_LENGTH) {
    throw new Error('The decision note is too long (1,000 characters at most).');
  }
  if (decision === 'deny' && !note) {
    throw new Error('A reason is required to deny a pre-authorization.');
  }
  if (
    decision === 'approve' &&
    approvedAmountAed != null &&
    (!Number.isFinite(approvedAmountAed) || approvedAmountAed <= 0)
  ) {
    throw new Error('The approved amount must be above 0 and at most the requested amount.');
  }

  const { data, error } = await supabase.rpc('insurance_decide_pre_authorization', {
    p_pre_authorization_id: preAuthId,
    p_decision: decision,
    p_approved_amount_aed: approvedAmountAed,
    p_decision_note: note,
  });
  throwIfRpcError(error, INSURANCE_PORTAL_DECISION_ACTION_UNAVAILABLE_MESSAGE);
  // The function returns the updated row; no row means nothing was saved.
  const saved = data as { id?: string } | null;
  if (!saved || saved.id !== preAuthId) {
    throw new Error(INSURANCE_PORTAL_DECISION_ACTION_UNAVAILABLE_MESSAGE);
  }
}

export async function setInsuranceSettingEnabled(
  settingId: string,
  enabled: boolean
): Promise<void> {
  const { error } = await supabase.rpc('insurance_set_setting_enabled', {
    p_setting_id: settingId,
    p_enabled: enabled,
  });
  throwIfRpcError(error, INSURANCE_PORTAL_DECISION_ACTION_UNAVAILABLE_MESSAGE);
}

/** QA-326: no fixed notes; the officer's own words (or none, for an approval) are saved. */
export async function approvePreAuthorization(
  preAuthId: string,
  approvedAmountAed: number | null,
  decisionNote: string | null = null
): Promise<void> {
  await decidePreAuthorization(preAuthId, 'approve', approvedAmountAed, decisionNote);
}

/** A reason is required (QA-318 / QA-326). */
export async function denyPreAuthorization(preAuthId: string, reason: string): Promise<void> {
  await decidePreAuthorization(preAuthId, 'deny', 0, reason);
}

/** What needs reviewing is required (QA-326). */
export async function markPreAuthorizationForReview(preAuthId: string, note: string): Promise<void> {
  if (!note.trim()) throw new Error('Say what needs reviewing.');
  await decidePreAuthorization(preAuthId, 'review', null, note);
}

/** Approved and denied claims are final (QA-340). */
export const isClaimDecided = (status: InsuranceClaim['status']): boolean => status === 'approved' || status === 'denied';

/**
 * QA-340: same rules as the database — a denial needs a reason, notes are at most 1,000
 * characters. The function returns the updated row; no row means nothing was saved.
 */
export async function adjudicateInsuranceClaim(
  claimId: string,
  decision: ClaimDecision,
  adjudicationNote: string | null = null
): Promise<void> {
  const note = adjudicationNote?.trim() ? adjudicationNote.trim() : null;
  if (note && note.length > INSURANCE_DECISION_NOTE_MAX_LENGTH) {
    throw new Error('The decision note is too long (1,000 characters at most).');
  }
  if (decision === 'deny' && !note) {
    throw new Error('A reason is required to deny a claim.');
  }
  const { data, error } = await supabase.rpc('insurance_adjudicate_claim', {
    p_claim_id: claimId,
    p_decision: decision,
    p_adjudication_note: note,
  });
  throwIfRpcError(error, INSURANCE_PORTAL_DECISION_ACTION_UNAVAILABLE_MESSAGE);
  const saved = data as { id?: string } | null;
  if (!saved || saved.id !== claimId) {
    throw new Error(INSURANCE_PORTAL_DECISION_ACTION_UNAVAILABLE_MESSAGE);
  }
}

/**
 * QA-328: resolving needs the officer's note (same rule as the database); no fixed
 * English notes. The function returns the updated row; no row means nothing was saved.
 */
/** QA-604: the most an amount saved can be (numeric(12,2) in the database). */
export const INSURANCE_FRAUD_SAVINGS_MAX_AED = 9_999_999_999.99;

export async function updateInsuranceFraudAlertStatus(
  alertId: string,
  status: FraudAlertStatus,
  resolutionNote: string | null = null,
  savingsAmountAed: number | null = null
): Promise<void> {
  const note = resolutionNote?.trim() ? resolutionNote.trim() : null;
  if (note && note.length > INSURANCE_DECISION_NOTE_MAX_LENGTH) {
    throw new Error('The note is too long (1,000 characters at most).');
  }
  if (status === 'resolved' && !note) {
    throw new Error('A note is required to resolve a fraud alert.');
  }
  // QA-604 (B-I03): the amount recovered or prevented is optional and only recorded when resolving.
  if (savingsAmountAed !== null) {
    if (status !== 'resolved') {
      throw new Error('An amount saved can only be recorded when resolving a fraud alert.');
    }
    if (!Number.isFinite(savingsAmountAed) || savingsAmountAed < 0 || savingsAmountAed > INSURANCE_FRAUD_SAVINGS_MAX_AED) {
      throw new Error('The amount saved must be between 0 and 9,999,999,999.99 AED.');
    }
  }
  const { data, error } = await supabase.rpc('insurance_update_fraud_alert_status', {
    p_alert_id: alertId,
    p_status: status,
    p_resolution_note: status === 'resolved' ? note : null,
    // Sent only with an amount, so a resolve without one keeps the 3-argument call.
    ...(savingsAmountAed !== null ? { p_savings_amount_aed: Math.round(savingsAmountAed * 100) / 100 } : {}),
  });
  throwIfRpcError(error, INSURANCE_PORTAL_DECISION_ACTION_UNAVAILABLE_MESSAGE);
  const saved = data as { id?: string } | null;
  if (!saved || saved.id !== alertId) {
    throw new Error(INSURANCE_PORTAL_DECISION_ACTION_UNAVAILABLE_MESSAGE);
  }
}

export function useInsurancePortal() {
  return useQuery<InsurancePortalData>(async () => {
    const { data: userResult, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;

    if (!userResult.user) {
      throw new Error('Sign in with an insurance account to open the insurance portal.');
    }

    const { data: membershipRows, error: membershipError } = await supabase
      .from('organization_members')
      .select('organization_id, is_primary, starts_at, ends_at')
      .eq('user_id', userResult.user.id);
    if (membershipError) throw membershipError;

    const memberships = activeInsuranceMemberships((membershipRows ?? []) as InsuranceOrganizationMembershipRow[]);
    if (memberships.length === 0) throw new Error(INSURANCE_NO_MEMBERSHIP_MESSAGE);

    // Only insurance organisations count; a clinic or pharmacy membership no longer blocks the portal.
    const { data: organizationRows, error: orgError } = await supabase
      .from('organizations')
      .select('id, name, slug, city, created_at')
      .in('id', [...new Set(memberships.map((membership) => membership.organization_id))])
      .eq('kind', 'insurance')
      .eq('status', 'active')
      .order('created_at', { ascending: true });

    if (orgError) throw orgError;
    const organization = pickMemberInsurer(memberships, (organizationRows ?? []) as Array<OrganizationRow & { created_at?: string | null }>);
    if (!organization) {
      throw new Error(INSURANCE_NO_MEMBERSHIP_MESSAGE);
    }

    const org = organization as OrganizationRow;

    // QA-329: long lists are read page by page. The API returns at most 1,000 rows per request
    // and does not say when it stopped, so older pre-auths, claims, members or alerts vanished.
    // Each query ends with a unique column (id) so the pages do not overlap.

    const [
      profileResult,
      preAuthResult,
      claimResult,
      memberResult,
      fraudResult,
      providerResult,
      segmentResult,
      reportResult,
      settingResult,
    ] = await Promise.all([
      supabase
        .from('insurance_payer_profiles')
        .select(
          'display_name, arabic_name, regulator_name, active_members, members_gold, members_silver, members_basic, officer_name, officer_title, ai_auto_approval_percent, ai_auto_approval_change_percent, avg_processing_hours, sla_target_standard_hours, sla_target_urgent_hours, preauth_target_outpatient_minutes, preauth_target_inpatient_minutes, claims_today_total_aed, claims_today_count, claims_today_approved_count, claims_today_approved_aed, claims_today_pending_count, claims_today_pending_aed, claims_today_denied_count, claims_today_denied_aed, claims_today_appealed_count, claims_today_appealed_aed, daman_exposure_today_aed, claims_mtd_aed, claims_budget_aed, claims_budget_pct, prior_month_growth_percent'
        )
        .eq('organization_id', org.id)
        .maybeSingle(),
      fetchAllPages((from, to) =>
        supabase
          .from('insurance_pre_authorizations')
          .select(
            'id, external_ref, patient_name, patient_age, patient_gender, plan_tier, plan_label, clinician_name, provider_name, procedure_name, procedure_icd_code, priority, status, requested_amount_aed, approved_amount_aed, coverage_label, coverage_percent, is_ceenaix_eprescribed, requested_at, sla_due_at, request_type, decision_at, decision_note'
          )
          .eq('organization_id', org.id)
          .order('sla_due_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('insurance_claims')
          .select(
            'id, external_ref, patient_name, plan_name, plan_tier, claim_type, provider_name, amount_aed, status, submitted_at, adjudicated_at, adjudication_note, resubmitted_at, payment_due_at, paid_at'
          )
          .eq('organization_id', org.id)
          .order('submitted_at', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('insurance_members')
          .select('id, external_member_id, patient_name, plan_name, utilization_percent, claim_count, risk_level, is_active')
          .eq('organization_id', org.id)
          .order('patient_name', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('insurance_fraud_alerts')
          .select('id, external_ref, subject_name, subject_type, reason, score, exposure_amount_aed, severity, status, resolved_at, resolution_note, savings_amount_aed')
          .eq('organization_id', org.id)
          .order('score', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from('insurance_network_providers')
          .select('id, provider_name, specialty, claims_count, approval_rate_percent, average_cost_aed, performance_flag, denial_rate_percent, fraud_score, network_note, updated_at')
          .eq('organization_id', org.id)
          .order('claims_count', { ascending: false })
          .order('id', { ascending: true })
          .range(from, to)
      ),
      supabase
        .from('insurance_risk_segments')
        .select('id, segment_name, utilization_percent, loss_ratio_percent, forecast_note, updated_at')
        .eq('organization_id', org.id)
        .order('utilization_percent', { ascending: false }),
      supabase
        .from('insurance_report_runs')
        .select('id, report_name, period_label, status, storage_url, updated_at, report_kind')
        .eq('organization_id', org.id)
        .order('report_name', { ascending: true }),
      supabase
        .from('insurance_settings')
        .select('id, setting_key, title, description, enabled')
        .eq('organization_id', org.id)
        .order('created_at', { ascending: true }),
    ]);

    if (profileResult.error) throw profileResult.error;
    if (segmentResult.error) throw segmentResult.error;
    if (reportResult.error) throw reportResult.error;
    if (settingResult.error) throw settingResult.error;

    const profile = profileResult.data as PayerProfileRow | null;

    return {
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
        city: org.city,
      },
      profile: profile
        ? {
            displayName: profile.display_name,
            arabicName: profile.arabic_name,
            regulatorName: profile.regulator_name,
            activeMembers: profile.active_members,
            membersGold: profile.members_gold,
            membersSilver: profile.members_silver,
            membersBasic: profile.members_basic,
            officerName: profile.officer_name,
            officerTitle: profile.officer_title,
            aiAutoApprovalPercent: toNullableNumber(profile.ai_auto_approval_percent),
            aiAutoApprovalChangePercent: toNullableNumber(profile.ai_auto_approval_change_percent),
            avgProcessingHours: toNullableNumber(profile.avg_processing_hours),
            slaTargetStandardHours: toNullableNumber(profile.sla_target_standard_hours),
            slaTargetUrgentHours: toNullableNumber(profile.sla_target_urgent_hours),
            preauthTargetOutpatientMinutes: toNullableNumber(profile.preauth_target_outpatient_minutes ?? null),
            preauthTargetInpatientMinutes: toNullableNumber(profile.preauth_target_inpatient_minutes ?? null),
            claimsTodayTotalAed: toNullableNumber(profile.claims_today_total_aed),
            claimsTodayCount: profile.claims_today_count,
            claimsTodayApprovedCount: profile.claims_today_approved_count,
            claimsTodayApprovedAed: toNullableNumber(profile.claims_today_approved_aed),
            claimsTodayPendingCount: profile.claims_today_pending_count,
            claimsTodayPendingAed: toNullableNumber(profile.claims_today_pending_aed),
            claimsTodayDeniedCount: profile.claims_today_denied_count,
            claimsTodayDeniedAed: toNullableNumber(profile.claims_today_denied_aed),
            claimsTodayAppealedCount: profile.claims_today_appealed_count,
            claimsTodayAppealedAed: toNullableNumber(profile.claims_today_appealed_aed),
            damanExposureTodayAed: toNullableNumber(profile.daman_exposure_today_aed),
            claimsMtdAed: toNullableNumber(profile.claims_mtd_aed),
            claimsBudgetAed: toNullableNumber(profile.claims_budget_aed),
            claimsBudgetPct: toNullableNumber(profile.claims_budget_pct),
            priorMonthGrowthPercent: toNullableNumber(profile.prior_month_growth_percent),
          }
        : null,
      preAuthorizations: ((preAuthResult.rows) as PreAuthRow[]).map((row) => ({
        id: row.id,
        externalRef: row.external_ref,
        patientName: row.patient_name,
        patientAge: row.patient_age,
        patientGender: row.patient_gender,
        planTier: row.plan_tier,
        planLabel: row.plan_label,
        clinicianName: row.clinician_name,
        providerName: row.provider_name,
        procedureName: row.procedure_name,
        procedureIcdCode: row.procedure_icd_code,
        priority: row.priority,
        status: row.status,
        requestedAmountAed: toNumber(row.requested_amount_aed),
        approvedAmountAed: row.approved_amount_aed == null ? null : toNumber(row.approved_amount_aed),
        coverageLabel: row.coverage_label,
        coveragePercent: row.coverage_percent,
        isCeenaixEprescribed: row.is_ceenaix_eprescribed ?? false,
        requestedAt: row.requested_at,
        slaDueAt: row.sla_due_at,
        requestType: isPreAuthRequestType(row.request_type) ? row.request_type : null,
        decisionAt: row.decision_at ?? null,
        decisionNote: row.decision_note ?? null,
      })),
      claims: ((claimResult.rows) as ClaimRow[]).map((row) => ({
        id: row.id,
        externalRef: row.external_ref,
        patientName: row.patient_name,
        planName: row.plan_name,
        planTier: row.plan_tier,
        claimType: row.claim_type,
        providerName: row.provider_name,
        amountAed: toNumber(row.amount_aed),
        status: row.status,
        submittedAt: row.submitted_at,
        adjudicatedAt: row.adjudicated_at ?? null,
        adjudicationNote: row.adjudication_note ?? null,
        resubmittedAt: row.resubmitted_at ?? null,
        paymentDueAt: row.payment_due_at ?? null,
        paidAt: row.paid_at ?? null,
      })),
      members: ((memberResult.rows) as MemberRow[]).map((row) => ({
        id: row.id,
        externalMemberId: row.external_member_id,
        patientName: row.patient_name,
        planName: row.plan_name,
        utilizationPercent: row.utilization_percent,
        claimCount: row.claim_count,
        riskLevel: row.risk_level,
        isActive: row.is_active,
      })),
      fraudAlerts: ((fraudResult.rows) as FraudRow[]).map((row) => ({
        id: row.id,
        externalRef: row.external_ref,
        subjectName: row.subject_name,
        subjectType: row.subject_type,
        reason: row.reason,
        score: row.score,
        exposureAmountAed: toNumber(row.exposure_amount_aed),
        severity: row.severity,
        status: row.status,
        resolvedAt: row.resolved_at ?? null,
        resolutionNote: row.resolution_note ?? null,
        savingsAmountAed:
          row.savings_amount_aed === null || row.savings_amount_aed === undefined || row.savings_amount_aed === ''
            ? null
            : toNumber(row.savings_amount_aed),
      })),
      networkProviders: ((providerResult.rows) as NetworkProviderRow[]).map((row) => ({
        id: row.id,
        providerName: row.provider_name,
        specialty: row.specialty,
        claimsCount: row.claims_count,
        approvalRatePercent: row.approval_rate_percent,
        averageCostAed: toNumber(row.average_cost_aed),
        performanceFlag: row.performance_flag,
        denialRatePercent: toNullableNumber(row.denial_rate_percent),
        fraudScore: row.fraud_score,
        networkNote: row.network_note,
        updatedAt: row.updated_at ?? null,
      })),
      riskSegments: ((segmentResult.data ?? []) as RiskSegmentRow[]).map((row) => ({
        id: row.id,
        segmentName: row.segment_name,
        utilizationPercent: row.utilization_percent,
        lossRatioPercent: row.loss_ratio_percent,
        forecastNote: row.forecast_note,
        updatedAt: row.updated_at ?? null,
      })),
      reportRuns: ((reportResult.data ?? []) as ReportRunRow[]).map((row) => ({
        id: row.id,
        reportName: row.report_name,
        periodLabel: row.period_label,
        status: row.status,
        storageUrl: row.storage_url,
        updatedAt: row.updated_at ?? null,
        reportKind: (INSURANCE_REPORT_KINDS as readonly string[]).includes(row.report_kind ?? '')
          ? (row.report_kind as InsuranceReportKind)
          : null,
      })),
      settings: ((settingResult.data ?? []) as SettingRow[]).map((row) => ({
        id: row.id,
        settingKey: row.setting_key,
        title: row.title,
        description: row.description,
        enabled: row.enabled,
      })),
    };
  }, []);
}
