import type { InsuranceClaim, InsuranceMember, InsurancePreAuthorization } from '../../hooks';
import { clinicDateKey, clinicTodayKey } from '../../lib/clinic-booking-time';
import { resolveLocale, usesArabicEasternNumerals } from '../../lib/i18n-ui';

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

/** Months shown in the claims chart (the current Dubai month and the ones before it). */
export const CLAIMS_CHART_MONTHS = 6;

export interface MonthlyClaimsPoint {
  /** "2026-11" (Dubai month). */
  key: string;
  year: number;
  /** 1–12. */
  month: number;
  claimsCount: number;
  claimsValueAed: number;
  isCurrentMonth: boolean;
}

const monthKeysEndingAt = (currentKey: string, count: number): string[] => {
  const [year, month] = currentKey.split('-').map(Number);
  const keys: string[] = [];
  for (let back = count - 1; back >= 0; back -= 1) {
    const index = year * 12 + (month - 1) - back;
    const y = Math.floor(index / 12);
    const m = (index % 12) + 1;
    keys.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return keys;
};

/**
 * QA-324: the chart read a setup table (Jan–Apr 2026, April fixed as "this month").
 * It is now built from the loaded claims, by Dubai month of submission.
 */
export const monthlyClaimsVolume = (
  claims: ReadonlyArray<InsuranceClaim>,
  now: Date = new Date(),
  months: number = CLAIMS_CHART_MONTHS
): MonthlyClaimsPoint[] => {
  const currentKey = clinicTodayKey(now).slice(0, 7);
  const keys = monthKeysEndingAt(currentKey, months);
  const totals = new Map(keys.map((key) => [key, { count: 0, value: 0 }]));
  for (const claim of claims) {
    if (validTime(claim.submittedAt) === null) continue;
    const bucket = totals.get(clinicDateKey(claim.submittedAt).slice(0, 7));
    if (!bucket) continue;
    bucket.count += 1;
    bucket.value += claim.amountAed;
  }
  return keys.map((key) => {
    const [year, month] = key.split('-').map(Number);
    const bucket = totals.get(key) ?? { count: 0, value: 0 };
    return {
      key,
      year,
      month,
      claimsCount: bucket.count,
      claimsValueAed: bucket.value,
      isCurrentMonth: key === currentKey,
    };
  });
};

/** Percent change of a month's claim value against the month before (null when it can't be worked out). */
export const monthOverMonthPercent = (current: MonthlyClaimsPoint | undefined, previous: MonthlyClaimsPoint | undefined) => {
  if (!current || !previous || previous.claimsValueAed <= 0) return null;
  return Math.round(((current.claimsValueAed - previous.claimsValueAed) / previous.claimsValueAed) * 1000) / 10;
};

/** Short month name ("Nov" / "نوفمبر") for a calendar month, independent of the browser time zone. */
export const formatChartMonth = (year: number, month: number, language = 'en', length: 'short' | 'long' = 'short') =>
  new Intl.DateTimeFormat(resolveLocale(language), { month: length, timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 15)));

/** Compact AED value for chart labels ("1.9K", "3.8M"; Arabic digits and words in Arabic). */
export const formatCompactAed = (value: number, language = 'en') =>
  new Intl.NumberFormat(resolveLocale(language), {
    notation: 'compact',
    maximumFractionDigits: 1,
    ...(usesArabicEasternNumerals(language) ? { numberingSystem: 'arab' } : {}),
  }).format(value);
