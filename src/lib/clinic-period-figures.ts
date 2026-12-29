import type { AnalyticsVisit } from './clinic-analytics';
import { clinicDateKey, clinicTimeOfDay, clinicTodayKey } from './clinic-booking-time';

/**
 * QA-636 (B-C01): the clinic's figures for the last 30, 90 or 365 days, next to the same number of days
 * before. Rules decided by Parnia on 24 Dec 2026:
 *   - no-show rate = no-shows / (completed + no-shows);
 *   - cancellation rate = cancelled / all booked;
 *   - a new patient is one whose first completed visit at this clinic is in the period;
 *   - days are Dubai days; today counts as a whole day;
 *   - under 10 visits: counts, not percentages;
 *   - no arrow when the period before is empty.
 * Booked value (Q1): the price saved at booking; cancelled visits and no-shows are left out.
 */
export const PERIOD_DAYS = [30, 90, 365] as const;
export type PeriodDays = (typeof PERIOD_DAYS)[number];

/** Below this number of visits a percentage says more than the data does. */
export const MIN_VISITS_FOR_PERCENT = 10;

export interface PeriodVisit extends AnalyticsVisit {
  price_amount?: number | string | null;
}

export interface Share {
  part: number;
  whole: number;
}

export interface PeriodFigures {
  booked: number;
  completed: number;
  noShow: number;
  cancelled: number;
  /** Scheduled, confirmed or in progress. */
  open: number;
  noShowShare: Share;
  cancelledShare: Share;
  newPatients: number;
  returningPatients: number;
  /** AED, or null when no visit of the period has a saved price. */
  bookedValue: number | null;
  /** Visits left out of the booked value because they have no saved price. */
  withoutPrice: number;
}

export interface PeriodResult {
  current: PeriodFigures;
  /** null when nothing was booked in the period before. */
  previous: PeriodFigures | null;
  /** Visits (not cancelled) per clinic hour, from the first busy hour to the last. */
  hours: { hour: number; count: number }[];
}

const addDays = (dateKey: string, days: number): string => {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const visitShares = (visits: { status: string }[]) => {
  const count = (status: string) => visits.filter((visit) => visit.status === status).length;
  const completed = count('completed');
  const noShow = count('no_show');
  const cancelled = count('cancelled');
  return {
    completed,
    noShow,
    cancelled,
    noShowShare: { part: noShow, whole: completed + noShow },
    cancelledShare: { part: cancelled, whole: visits.length },
  };
};

type DatedVisit = PeriodVisit & { day: string };

const figuresFor = (visits: DatedVisit[], firstCompleted: Map<string, string>, from: string): PeriodFigures => {
  const shares = visitShares(visits);
  const patients = new Set(visits.filter((visit) => visit.status === 'completed').map((visit) => visit.patient_id));
  const newPatients = [...patients].filter((id) => (firstCompleted.get(id) ?? '') >= from).length;
  const valued = visits.filter((visit) => visit.status !== 'cancelled' && visit.status !== 'no_show');
  const prices = valued
    .filter((visit) => visit.price_amount !== null && visit.price_amount !== undefined && visit.price_amount !== '')
    .map((visit) => Number(visit.price_amount))
    .filter(Number.isFinite);
  return {
    ...shares,
    booked: visits.length,
    open: visits.length - shares.completed - shares.noShow - shares.cancelled,
    newPatients,
    returningPatients: patients.size - newPatients,
    bookedValue: prices.length > 0 ? prices.reduce((total, price) => total + price, 0) : null,
    withoutPrice: valued.length - prices.length,
  };
};

/** `visits` must be every visit of the clinic: a new patient is only known from the whole history. */
export function clinicPeriodFigures(visits: PeriodVisit[], days: number, now: Date = new Date()): PeriodResult {
  const to = clinicTodayKey(now);
  const from = addDays(to, 1 - days);
  const previousFrom = addDays(from, -days);

  const dated: DatedVisit[] = visits.map((visit) => ({ ...visit, day: clinicDateKey(visit.scheduled_at) }));
  const firstCompleted = new Map<string, string>();
  for (const visit of dated) {
    if (visit.status !== 'completed') continue;
    const first = firstCompleted.get(visit.patient_id);
    if (first === undefined || visit.day < first) firstCompleted.set(visit.patient_id, visit.day);
  }

  const inPeriod = dated.filter((visit) => visit.day >= from && visit.day <= to);
  const before = dated.filter((visit) => visit.day >= previousFrom && visit.day < from);

  const perHour = new Map<number, number>();
  for (const visit of inPeriod) {
    if (visit.status === 'cancelled') continue;
    const hour = Number(clinicTimeOfDay(visit.scheduled_at).slice(0, 2));
    perHour.set(hour, (perHour.get(hour) ?? 0) + 1);
  }
  const busyHours = [...perHour.keys()];
  const firstHour = Math.min(...busyHours);
  const hours =
    busyHours.length === 0
      ? []
      : Array.from({ length: Math.max(...busyHours) - firstHour + 1 }, (_, index) => ({
          hour: firstHour + index,
          count: perHour.get(firstHour + index) ?? 0,
        }));

  return {
    current: figuresFor(inPeriod, firstCompleted, from),
    previous: before.length > 0 ? figuresFor(before, firstCompleted, previousFrom) : null,
    hours,
  };
}

/** No-shows and cancellations of each doctor, over all the visits given. */
export function doctorShares(visits: AnalyticsVisit[]): Map<string, { noShow: Share; cancelled: Share }> {
  const perDoctor = new Map<string, AnalyticsVisit[]>();
  for (const visit of visits) {
    const own = perDoctor.get(visit.doctor_id);
    if (own) own.push(visit);
    else perDoctor.set(visit.doctor_id, [visit]);
  }
  return new Map(
    [...perDoctor].map(([doctorId, own]) => {
      const { noShowShare, cancelledShare } = visitShares(own);
      return [doctorId, { noShow: noShowShare, cancelled: cancelledShare }];
    })
  );
}

/** The whole percentage, or null when there are too few visits for one. */
export const sharePercent = ({ part, whole }: Share): number | null =>
  whole >= MIN_VISITS_FOR_PERCENT ? Math.round((part / whole) * 100) : null;

/** 'percent': change in percent. 'count': plain difference. 'points': difference between two percentages. */
export interface Change {
  unit: 'percent' | 'count' | 'points';
  value: number;
}

/** Change of a number. `enoughVisits` is false when either period has under 10 visits. */
export function changeOfNumber(current: number, previous: number, enoughVisits: boolean): Change {
  return enoughVisits && previous > 0
    ? { unit: 'percent', value: Math.round(((current - previous) / previous) * 100) }
    : { unit: 'count', value: current - previous };
}

export function changeOfShare(current: Share, previous: Share): Change | null {
  const now = sharePercent(current);
  const before = sharePercent(previous);
  return now === null || before === null ? null : { unit: 'points', value: now - before };
}
