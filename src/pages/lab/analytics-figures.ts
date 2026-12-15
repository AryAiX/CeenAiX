import type { LabPortalImagingStudy, LabPortalSample } from '../../hooks';
import { clinicTodayKey } from '../../lib/clinic-booking-time';
import { CLINIC_TIME_ZONE, calendarDayKeyInTimeZone } from '../../lib/i18n-ui';

export type AnalyticsPeriod = 'today' | 'week' | 'month';
export type AnalyticsScope = 'all' | 'lab' | 'rad';

const PERIOD_DAYS: Record<AnalyticsPeriod, number> = { today: 1, week: 7, month: 30 };

/** The last `count` Dubai calendar days, oldest first, ending today ("YYYY-MM-DD"). */
export const lastDayKeys = (count: number, todayKey: string = clinicTodayKey()): string[] => {
  const [year, month, day] = todayKey.split('-').map(Number);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1, day - (count - 1 - index)));
    return date.toISOString().slice(0, 10);
  });
};

const dayKey = (iso: string | null | undefined) => (iso ? calendarDayKeyInTimeZone(iso, CLINIC_TIME_ZONE) : null);

export interface CountedLabel {
  label: string;
  count: number;
}

const topCounts = (labels: string[], limit: number): CountedLabel[] => {
  const counts = new Map<string, number>();
  labels.forEach((label) => counts.set(label, (counts.get(label) ?? 0) + 1));
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit);
};

export interface AnalyticsFigures {
  labCount: number;
  radCount: number;
  /** Seven days ending today: samples and studies per Dubai day. */
  trend: Array<{ dayKey: string; lab: number; rad: number }>;
  topLabTests: CountedLabel[];
  topImagingStudies: CountedLabel[];
  modalities: CountedLabel[];
}

/**
 * QA-452: the Analytics figures from the real samples and studies, for the chosen period in
 * Dubai time. The period and Lab/Radiology buttons did nothing, "Total Today" counted
 * everything ever, and the trend and top lists came from fixed seed tables.
 */
export const analyticsFigures = (
  samples: LabPortalSample[],
  studies: LabPortalImagingStudy[],
  period: AnalyticsPeriod,
  todayKey: string = clinicTodayKey(),
): AnalyticsFigures => {
  const periodKeys = new Set(lastDayKeys(PERIOD_DAYS[period], todayKey));
  const labInPeriod = samples.filter((sample) => periodKeys.has(dayKey(sample.orderedAt) ?? ''));
  const radInPeriod = studies.filter((study) => study.status !== 'rejected' && periodKeys.has(dayKey(study.scheduledAt) ?? ''));
  const trend = lastDayKeys(7, todayKey).map((key) => ({
    dayKey: key,
    lab: samples.filter((sample) => dayKey(sample.orderedAt) === key).length,
    rad: studies.filter((study) => study.status !== 'rejected' && dayKey(study.scheduledAt) === key).length,
  }));
  return {
    labCount: labInPeriod.length,
    radCount: radInPeriod.length,
    trend,
    topLabTests: topCounts(labInPeriod.flatMap((sample) => sample.testNames), 6),
    topImagingStudies: topCounts(radInPeriod.map((study) => study.studyName), 6),
    modalities: topCounts(radInPeriod.map((study) => study.modality), 20),
  };
};
