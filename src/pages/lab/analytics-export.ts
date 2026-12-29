import type { TFunction } from 'i18next';
import { clinicTimeOfDay, clinicTodayKey } from '../../lib/clinic-booking-time';
import { downloadCsv, type CsvCell } from '../../lib/csv-export';
import type { AnalyticsFigures, AnalyticsPeriod, AnalyticsScope } from './analytics-figures';
import type { CriticalTiming } from './dashboard-figures';

/**
 * QA-607 (B-L07): a CSV of the Analytics figures on screen, for the chosen period and scope:
 * counts, the 7-day trend, top tests and studies, modalities, critical-value notification times
 * and NABIDH counts. No patient names or other patient details (the old "Export" of QA-450 had
 * them), so it needs no confirmation or audit record. Cells are formula-safe (csv-export).
 */
export interface AnalyticsExportInput {
  labName: string | null | undefined;
  period: AnalyticsPeriod;
  scope: AnalyticsScope;
  figures: AnalyticsFigures;
  criticalCount: number;
  criticalTiming: CriticalTiming;
  criticalTargetMinutes: number;
  nabidh: { total: number; sent: number; pending: number; failed: number; percent: number | null };
}

export const analyticsExportTable = (input: AnalyticsExportInput, t: TFunction, now: Date = new Date()): CsvCell[][] => {
  const A = 'lab.analyticsExport';
  const showLab = input.scope !== 'rad';
  const showRad = input.scope !== 'lab';
  const { figures } = input;
  const row = (section: string, measure: string, value: CsvCell): CsvCell[] => [t(`${A}.section.${section}`), measure, value];
  const rows: CsvCell[][] = [[t(`${A}.col.section`), t(`${A}.col.measure`), t(`${A}.col.value`)]];

  rows.push(row('about', t(`${A}.lab`), input.labName ?? ''));
  rows.push(row('about', t(`${A}.period`), t(`lab.analytics.period.${input.period}`)));
  rows.push(row('about', t(`${A}.scope`), t(`lab.analytics.scope.${input.scope}`)));
  rows.push(row('about', t(`${A}.madeAt`), `${clinicTodayKey(now)} ${clinicTimeOfDay(now)}`));

  if (showLab) rows.push(row('counts', t('lab.analytics.kpi.lab'), figures.labCount));
  if (showRad) rows.push(row('counts', t('lab.analytics.kpi.rad'), figures.radCount));
  rows.push(row('counts', t(`lab.analytics.kpi.total.${input.period}`), (showLab ? figures.labCount : 0) + (showRad ? figures.radCount : 0)));

  figures.trend.forEach((day) => {
    if (showLab) rows.push(row('trend', t(`${A}.trendLab`, { day: day.dayKey }), day.lab));
    if (showRad) rows.push(row('trend', t(`${A}.trendRad`, { day: day.dayKey }), day.rad));
  });

  if (showLab) figures.topLabTests.forEach((item) => rows.push(row('topLab', item.label, item.count)));
  if (showRad) {
    figures.topImagingStudies.forEach((item) => rows.push(row('topImaging', item.label, item.count)));
    figures.modalities.forEach((item) => rows.push(row('modalities', item.label, item.count)));
  }

  const timing = input.criticalTiming;
  rows.push(row('critical', t(`${A}.criticalFound`), input.criticalCount));
  rows.push(row('critical', t(`${A}.criticalNotified`), timing.notified));
  rows.push(row('critical', t(`${A}.criticalAverage`), timing.averageMinutes));
  rows.push(row('critical', t(`${A}.criticalFastest`), timing.fastestMinutes));
  rows.push(row('critical', t(`${A}.criticalSlowest`), timing.slowestMinutes));
  rows.push(row('critical', t(`${A}.criticalOverTarget`, { target: input.criticalTargetMinutes }), timing.overTarget));

  rows.push(row('nabidh', t(`${A}.nabidhTotal`), input.nabidh.total));
  rows.push(row('nabidh', t(`${A}.nabidhSent`), input.nabidh.sent));
  rows.push(row('nabidh', t(`${A}.nabidhPending`), input.nabidh.pending));
  rows.push(row('nabidh', t(`${A}.nabidhFailed`), input.nabidh.failed));
  rows.push(row('nabidh', t(`${A}.nabidhPercent`), input.nabidh.percent));
  return rows;
};

export const analyticsFileName = (labSlug: string | null | undefined, period: AnalyticsPeriod, now: Date = new Date()): string => {
  const slug = (labSlug ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return `lab-analytics${slug ? `-${slug}` : ''}-${period}-${clinicTodayKey(now)}.csv`;
};

export const exportAnalyticsFigures = (input: AnalyticsExportInput, labSlug: string | null | undefined, t: TFunction): void => {
  downloadCsv(analyticsFileName(labSlug, input.period), analyticsExportTable(input, t));
};
