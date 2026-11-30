import type { InsuranceClaim, InsuranceMember, InsurancePreAuthorization } from '../../hooks';
import { clinicDateKey, clinicTodayKey } from '../../lib/clinic-booking-time';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Days looked back for the average time to a pre-auth decision. */
export const AVG_DECISION_WINDOW_DAYS = 30;

export interface InsuranceDashboardFigures {
  /** Claims submitted on the Dubai calendar day of `now`. */
  claimsToday: { count: number; amountAed: number };
  /** The claims themselves (QA-323: the "Claims Today" card used every claim ever). */
  todaysClaims: InsuranceClaim[];
  /** Pre-auths approved / denied on the Dubai calendar day of `now`. */
  decidedToday: { approved: number; denied: number };
  /**
   * Average hours from request to decision, over pre-auths decided in the last
   * AVG_DECISION_WINDOW_DAYS days. null when none were decided.
   */
  avgDecisionHours: number | null;
  decidedInWindow: number;
  members: { active: number; total: number };
}

const validTime = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
};

/**
 * QA-321: the dashboard KPI cards used fixed numbers saved on the payer profile
 * ("312 claims today", "78.2% auto-approved", "4.2h", member counts). These are
 * worked out from the loaded rows instead, with "today" in Dubai time.
 */
export const insuranceDashboardFigures = (
  input: {
    claims: ReadonlyArray<InsuranceClaim>;
    preAuthorizations: ReadonlyArray<InsurancePreAuthorization>;
    members: ReadonlyArray<InsuranceMember>;
  },
  now: Date = new Date()
): InsuranceDashboardFigures => {
  const todayKey = clinicTodayKey(now);
  const isToday = (value: string | null | undefined) => validTime(value) !== null && clinicDateKey(value as string) === todayKey;

  const claimsSubmittedToday = input.claims.filter((claim) => isToday(claim.submittedAt));

  const decided = input.preAuthorizations.filter(
    (item) => (item.status === 'approved' || item.status === 'denied') && validTime(item.decisionAt) !== null
  );
  const decidedToday = decided.filter((item) => isToday(item.decisionAt));

  const windowStart = now.getTime() - AVG_DECISION_WINDOW_DAYS * DAY_MS;
  const durations = decided
    .map((item) => {
      const decidedAt = validTime(item.decisionAt) as number;
      const requestedAt = validTime(item.requestedAt);
      if (requestedAt === null || decidedAt < windowStart || decidedAt > now.getTime() || decidedAt < requestedAt) return null;
      return (decidedAt - requestedAt) / HOUR_MS;
    })
    .filter((hours): hours is number => hours !== null);

  const avgDecisionHours =
    durations.length > 0 ? Math.round((durations.reduce((sum, hours) => sum + hours, 0) / durations.length) * 10) / 10 : null;

  return {
    claimsToday: {
      count: claimsSubmittedToday.length,
      amountAed: claimsSubmittedToday.reduce((sum, claim) => sum + claim.amountAed, 0),
    },
    todaysClaims: claimsSubmittedToday,
    decidedToday: {
      approved: decidedToday.filter((item) => item.status === 'approved').length,
      denied: decidedToday.filter((item) => item.status === 'denied').length,
    },
    avgDecisionHours,
    decidedInWindow: durations.length,
    members: {
      active: input.members.filter((member) => member.isActive).length,
      total: input.members.length,
    },
  };
};
