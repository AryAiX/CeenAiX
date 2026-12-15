import type { LabPortalCriticalValue, LabPortalNabidhEvent } from '../../hooks';
import { CLINIC_TIME_ZONE, calendarDayKeyInTimeZone } from '../../lib/i18n-ui';

export type NabidhDepartment = 'lab' | 'radiology';

/**
 * Which department a NABIDH record belongs to: imaging studies and radiology
 * reports (reference with "RAD") are radiology; observations and other
 * diagnostic reports are lab. Anything else counts in the total only.
 */
export const nabidhDepartment = (event: Pick<LabPortalNabidhEvent, 'resourceType' | 'referenceCode'>): NabidhDepartment | null => {
  if (event.resourceType === 'ImagingStudy') return 'radiology';
  if (event.resourceType === 'DiagnosticReport') {
    return event.referenceCode.toUpperCase().includes('RAD') ? 'radiology' : 'lab';
  }
  if (event.resourceType === 'Observation') return 'lab';
  return null;
};

export interface NabidhLineFigures {
  submitted: number;
  total: number;
  /** Whole percent sent, or null when there is nothing to send. */
  percent: number | null;
}

export interface NabidhSummary {
  lab: NabidhLineFigures;
  radiology: NabidhLineFigures;
  total: number;
  pending: number;
  failed: number;
}

const line = (events: LabPortalNabidhEvent[]): NabidhLineFigures => {
  const submitted = events.filter((event) => event.status === 'submitted').length;
  return {
    submitted,
    total: events.length,
    percent: events.length === 0 ? null : Math.round((submitted / events.length) * 100),
  };
};

/**
 * QA-387: the NABIDH card showed the same all-records figures on the Lab and the
 * Radiology lines, 0% when nothing was pending, and left failed records out.
 */
export const summarizeNabidh = (events: LabPortalNabidhEvent[]): NabidhSummary => ({
  lab: line(events.filter((event) => nabidhDepartment(event) === 'lab')),
  radiology: line(events.filter((event) => nabidhDepartment(event) === 'radiology')),
  total: events.length,
  pending: events.filter((event) => event.status === 'pending').length,
  failed: events.filter((event) => event.status === 'failed').length,
});

/** Minutes within which a critical value should be notified. */
export const CRITICAL_NOTIFY_TARGET_MINUTES = 60;

export interface CriticalTiming {
  /** Notified critical values with a recorded time. */
  notified: number;
  averageMinutes: number | null;
  fastestMinutes: number | null;
  slowestMinutes: number | null;
  overTarget: number;
}

/**
 * QA-451: the Analytics page showed fixed figures ("Avg 23 min · Fastest 8 · Slowest 76").
 * These come from the recorded notification times (QA-383: notified_in_minutes).
 */
export const summarizeCriticalTiming = (
  values: Array<Pick<LabPortalCriticalValue, 'status' | 'notifiedInMinutes'>>,
): CriticalTiming => {
  const minutes = values
    .filter((value) => value.status === 'notified' && typeof value.notifiedInMinutes === 'number')
    .map((value) => value.notifiedInMinutes as number);
  if (minutes.length === 0) {
    return { notified: 0, averageMinutes: null, fastestMinutes: null, slowestMinutes: null, overTarget: 0 };
  }
  return {
    notified: minutes.length,
    averageMinutes: Math.round(minutes.reduce((sum, value) => sum + value, 0) / minutes.length),
    fastestMinutes: Math.min(...minutes),
    slowestMinutes: Math.max(...minutes),
    overTarget: minutes.filter((value) => value > CRITICAL_NOTIFY_TARGET_MINUTES).length,
  };
};

export interface DashboardDayFigures {
  /** Lab orders placed today (Dubai day). */
  samplesToday: number;
  /** Of those, released today. */
  releasedToday: number;
  /** Critical values found today. */
  criticalToday: number;
  /** Critical values still waiting for the doctor to be told (any day). */
  criticalWaiting: number;
  qcRunsToday: number;
  qcPassedToday: number;
  /** QC runs today that did not pass (warning or failed). */
  qcNotPassedToday: number;
  /** Imaging studies scheduled today (rejected ones left out). */
  studiesToday: number;
  scanningNow: number;
  /** Studies waiting for their report to be written. */
  reportsToWrite: number;
  /** Written reports waiting to be released. */
  reportsToRelease: number;
  /** Studies scheduled today and not started yet. */
  scheduledRestOfToday: number;
}

type DayFigureInput = {
  samples: Array<{ orderedAt: string; releasedAt: string | null }>;
  criticalValues: Array<{ status: string; observedAt: string }>;
  qcRuns: Array<{ status: string; runAt: string }>;
  imagingStudies: Array<{ status: string; scheduledAt: string | null }>;
};

/**
 * QA-389: the dashboard's "today" figures counted every row ever (samples fell back to all
 * samples when there were none today), "in maintenance" counted failed QC runs, "Scheduled ·
 * today remaining" stopped at 3 and "Pending sign-off" included signed reports. Each figure
 * now counts the Dubai day (todayKey, as clinicTodayKey gives it) from the real statuses.
 */
export const dashboardDayFigures = (
  data: DayFigureInput | null | undefined,
  todayKey: string,
): DashboardDayFigures => {
  const isToday = (iso: string | null | undefined) =>
    Boolean(iso) && calendarDayKeyInTimeZone(iso as string, CLINIC_TIME_ZONE) === todayKey;
  const samples = data?.samples ?? [];
  const critical = data?.criticalValues ?? [];
  const qcToday = (data?.qcRuns ?? []).filter((run) => isToday(run.runAt));
  const studies = (data?.imagingStudies ?? []).filter((study) => study.status !== 'rejected');
  return {
    samplesToday: samples.filter((sample) => isToday(sample.orderedAt)).length,
    releasedToday: samples.filter((sample) => isToday(sample.releasedAt)).length,
    criticalToday: critical.filter((value) => isToday(value.observedAt)).length,
    criticalWaiting: critical.filter((value) => value.status === 'pending').length,
    qcRunsToday: qcToday.length,
    qcPassedToday: qcToday.filter((run) => run.status === 'passed').length,
    qcNotPassedToday: qcToday.filter((run) => run.status !== 'passed').length,
    studiesToday: studies.filter((study) => isToday(study.scheduledAt)).length,
    scanningNow: studies.filter((study) => study.status === 'scanning').length,
    reportsToWrite: studies.filter((study) => study.status === 'report_pending').length,
    reportsToRelease: studies.filter((study) => study.status === 'reported').length,
    scheduledRestOfToday: studies.filter((study) => study.status === 'scheduled' && isToday(study.scheduledAt)).length,
  };
};

export interface TurnaroundToday {
  /** Samples released today with a recorded collection time. */
  samples: number;
  /** Average minutes from collection to release, or null when there are none. */
  averageMinutes: number | null;
}

/**
 * QA-388: "3.2h Avg TAT" was a fixed number. This is the average time from sample collection
 * to release for the samples released today (Dubai day); samples without a collection time,
 * or with a release before the collection, are left out.
 */
export const turnaroundToday = (
  samples: Array<{ collectedAt: string | null; releasedAt: string | null }>,
  todayKey: string,
): TurnaroundToday => {
  const minutes = samples
    .filter(
      (sample) =>
        sample.collectedAt &&
        sample.releasedAt &&
        calendarDayKeyInTimeZone(sample.releasedAt, CLINIC_TIME_ZONE) === todayKey,
    )
    .map((sample) => (new Date(sample.releasedAt as string).getTime() - new Date(sample.collectedAt as string).getTime()) / 60_000)
    .filter((value) => Number.isFinite(value) && value >= 0);
  if (minutes.length === 0) return { samples: 0, averageMinutes: null };
  return {
    samples: minutes.length,
    averageMinutes: Math.round(minutes.reduce((sum, value) => sum + value, 0) / minutes.length),
  };
};
