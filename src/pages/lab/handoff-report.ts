import type { TFunction } from 'i18next';
import type { LabPortalData, LabPortalSample, LabPriority } from '../../hooks';
import { clinicDateKey, clinicTimeOfDay, clinicTodayKey } from '../../lib/clinic-booking-time';
import { downloadCsv, type CsvCell } from '../../lib/csv-export';
import { sampleStage, type SampleStage } from './sample-stage';

/**
 * QA-609 (backlog B-L08): the shift handoff report. QA-390 removed a disabled "Generate Handoff
 * Report" button. The report is a snapshot of the real data when it is made: samples waiting,
 * results waiting to be checked and released, critical values the doctor has not been told
 * about, instruments that are not online or whose QC failed today, and the imaging reports
 * waiting. It names orders by their code and has no patient names or other patient details,
 * so it can be printed or saved as a CSV (formula-safe) without an audit record.
 */
const PRIORITY_RANK: Record<LabPriority, number> = { STAT: 0, Urgent: 1, Routine: 2 };
const WAITING_STAGES: ReadonlyArray<SampleStage> = ['ordered', 'collected', 'processing'];

export interface HandoffSampleRow {
  orderCode: string;
  priority: LabPriority;
  stage: SampleStage;
  tests: string[];
  since: string;
  minutes: number;
}

export interface HandoffCriticalRow {
  orderCode: string | null;
  testName: string;
  valueLabel: string;
  since: string;
  minutes: number;
}

export interface HandoffInstrumentRow {
  name: string;
  department: 'laboratory' | 'radiology';
  status: 'maintenance' | 'warning' | 'offline';
  alert: string | null;
}

export interface HandoffQcRow {
  instrumentName: string;
  department: 'laboratory' | 'radiology';
  lotNumber: string;
  runAt: string;
}

export interface HandoffReport {
  madeAt: string;
  labName: string | null;
  madeBy: string | null;
  waiting: HandoffSampleRow[];
  toRelease: HandoffSampleRow[];
  criticalPending: HandoffCriticalRow[];
  instrumentsDown: HandoffInstrumentRow[];
  qcFailedToday: HandoffQcRow[];
  imaging: { scanningNow: number; reportsToWrite: number; reportsToRelease: number };
}

const minutesSince = (iso: string, now: Date) => Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60000));

const sampleRow = (sample: LabPortalSample, since: string, now: Date): HandoffSampleRow => ({
  orderCode: sample.orderCode,
  priority: sample.priority,
  stage: sampleStage(sample),
  tests: sample.testNames,
  since,
  minutes: minutesSince(since, now),
});

/** STAT first, then Urgent, then Routine; the longest waiting first within each. */
const byUrgency = (a: HandoffSampleRow, b: HandoffSampleRow) =>
  PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.minutes - a.minutes || a.orderCode.localeCompare(b.orderCode);

export const buildHandoffReport = (
  data: Pick<LabPortalData, 'facility' | 'samples' | 'criticalValues' | 'equipment' | 'qcRuns' | 'imagingStudies'> | null | undefined,
  madeBy: string | null | undefined,
  now: Date = new Date()
): HandoffReport => {
  const samples = data?.samples ?? [];
  const todayKey = clinicTodayKey(now);
  const orderCodeByItem = new Map<string, string>();
  samples.forEach((sample) => sample.tests.forEach((test) => orderCodeByItem.set(test.itemId, sample.orderCode)));

  const waiting = samples
    .filter((sample) => WAITING_STAGES.includes(sampleStage(sample)))
    .map((sample) => sampleRow(sample, sample.orderedAt, now))
    .sort(byUrgency);
  const toRelease = samples
    .filter((sample) => sampleStage(sample) === 'resulted')
    .map((sample) => sampleRow(sample, sample.orderedAt, now))
    .sort(byUrgency);

  const criticalPending = (data?.criticalValues ?? [])
    .filter((value) => value.status === 'pending')
    .map((value) => ({
      orderCode: value.labOrderItemId ? orderCodeByItem.get(value.labOrderItemId) ?? null : null,
      testName: value.testName,
      valueLabel: value.valueLabel,
      since: value.observedAt,
      minutes: minutesSince(value.observedAt, now),
    }))
    .sort((a, b) => b.minutes - a.minutes);

  const instrumentsDown = (data?.equipment ?? [])
    .filter((item): item is typeof item & { status: HandoffInstrumentRow['status'] } => item.status !== 'online')
    .map((item) => ({ name: item.name, department: item.department, status: item.status, alert: item.alert }))
    .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));

  // The newest run today per instrument, when it failed.
  const newestToday = new Map<string, NonNullable<LabPortalData['qcRuns']>[number]>();
  (data?.qcRuns ?? [])
    .filter((run) => clinicDateKey(run.runAt) === todayKey)
    .forEach((run) => {
      const key = `${run.department}|${run.instrumentName}`;
      const current = newestToday.get(key);
      if (!current || run.runAt > current.runAt) newestToday.set(key, run);
    });
  const qcFailedToday = [...newestToday.values()]
    .filter((run) => run.status === 'failed')
    .map((run) => ({ instrumentName: run.instrumentName, department: run.department, lotNumber: run.lotNumber, runAt: run.runAt }))
    .sort((a, b) => a.instrumentName.localeCompare(b.instrumentName));

  const studies = (data?.imagingStudies ?? []).filter((study) => study.status !== 'rejected');
  return {
    madeAt: now.toISOString(),
    labName: data?.facility?.name ?? null,
    madeBy: madeBy ?? null,
    waiting,
    toRelease,
    criticalPending,
    instrumentsDown,
    qcFailedToday,
    imaging: {
      scanningNow: studies.filter((study) => study.status === 'scanning').length,
      reportsToWrite: studies.filter((study) => study.status === 'report_pending').length,
      reportsToRelease: studies.filter((study) => study.status === 'reported').length,
    },
  };
};

/** "YYYY-MM-DD HH:MM" in Dubai time. */
export const handoffTime = (iso: string): string => `${clinicDateKey(iso)} ${clinicTimeOfDay(iso)}`;

export const handoffReportTable = (report: HandoffReport, t: TFunction): CsvCell[][] => {
  const H = 'lab.handoff';
  const section = (key: string) => t(`${H}.section.${key}`);
  const rows: CsvCell[][] = [
    [t(`${H}.col.section`), t(`${H}.col.item`), t(`${H}.col.priority`), t(`${H}.col.status`), t(`${H}.col.detail`), t(`${H}.col.since`), t(`${H}.col.minutes`)],
    [section('about'), t(`${H}.lab`), '', '', report.labName ?? '', '', ''],
    [section('about'), t(`${H}.madeAt`), '', '', handoffTime(report.madeAt), '', ''],
    [section('about'), t(`${H}.madeBy`), '', '', report.madeBy ?? '', '', ''],
  ];
  const sampleRows = (key: string, list: HandoffSampleRow[]) =>
    list.forEach((row) =>
      rows.push([section(key), row.orderCode, t(`lab.priority.${row.priority}`), t(`lab.stage.${row.stage}`), row.tests.join('; '), handoffTime(row.since), row.minutes])
    );
  sampleRows('waiting', report.waiting);
  sampleRows('toRelease', report.toRelease);
  report.criticalPending.forEach((row) =>
    rows.push([section('critical'), row.orderCode ?? '—', '', t(`${H}.criticalStatus`), `${row.testName}: ${row.valueLabel}`, handoffTime(row.since), row.minutes])
  );
  report.instrumentsDown.forEach((row) =>
    rows.push([section('instruments'), row.name, '', t(`lab.equipment.status.${row.status}`), [t(`lab.home.sections.${row.department}`), row.alert].filter(Boolean).join(' · '), '', ''])
  );
  report.qcFailedToday.forEach((row) =>
    rows.push([section('qc'), row.instrumentName, '', t('lab.qcLog.statuses.failed'), t(`${H}.lot`, { lot: row.lotNumber }), handoffTime(row.runAt), ''])
  );
  rows.push([section('imaging'), t(`${H}.scanningNow`), '', '', report.imaging.scanningNow, '', '']);
  rows.push([section('imaging'), t(`${H}.reportsToWrite`), '', '', report.imaging.reportsToWrite, '', '']);
  rows.push([section('imaging'), t(`${H}.reportsToRelease`), '', '', report.imaging.reportsToRelease, '', '']);
  return rows;
};

export const handoffFileName = (labSlug: string | null | undefined, madeAt: string): string => {
  const slug = (labSlug ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return `lab-handoff${slug ? `-${slug}` : ''}-${clinicDateKey(madeAt)}-${clinicTimeOfDay(madeAt).replace(':', '')}.csv`;
};

export const downloadHandoffReport = (report: HandoffReport, labSlug: string | null | undefined, t: TFunction): void =>
  downloadCsv(handoffFileName(labSlug, report.madeAt), handoffReportTable(report, t));

/**
 * Prints the report in its own window, built from text nodes only (as the tube label, QA-407),
 * so no text from the data can run as HTML. Returns false when the browser blocked the window.
 */
export const printHandoffReport = (report: HandoffReport, t: TFunction, language: string): boolean => {
  const printWindow = window.open('', '_blank');
  if (!printWindow) return false;
  const doc = printWindow.document;
  const isArabic = language.startsWith('ar');
  doc.title = t('lab.handoff.title');
  doc.documentElement.lang = isArabic ? 'ar' : 'en';
  doc.documentElement.dir = isArabic ? 'rtl' : 'ltr';

  const style = doc.createElement('style');
  style.textContent = [
    'body { font-family: system-ui, sans-serif; padding: 24px; color: #0f172a; }',
    'h1 { font-size: 20px; margin: 0 0 4px; }',
    'h2 { font-size: 14px; margin: 20px 0 6px; }',
    'p { margin: 0 0 4px; font-size: 12px; }',
    'table { border-collapse: collapse; width: 100%; font-size: 11px; }',
    'th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: start; vertical-align: top; }',
    'th { background: #f1f5f9; }',
  ].join('\n');
  doc.head.appendChild(style);

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const table = (headers: string[], body: CsvCell[][], empty: string) => {
    if (body.length === 0) return el('p', empty);
    const node = el('table');
    const head = el('tr');
    headers.forEach((header) => head.appendChild(el('th', header)));
    node.appendChild(head);
    body.forEach((cells) => {
      const tr = el('tr');
      cells.forEach((cell) => tr.appendChild(el('td', cell === null || cell === undefined ? '' : String(cell))));
      node.appendChild(tr);
    });
    return node;
  };

  const H = 'lab.handoff';
  const sampleHeaders = [t(`${H}.col.item`), t(`${H}.col.priority`), t(`${H}.col.status`), t(`${H}.col.detail`), t(`${H}.col.since`), t(`${H}.col.minutes`)];
  const sampleBody = (list: HandoffSampleRow[]) =>
    list.map((row) => [row.orderCode, t(`lab.priority.${row.priority}`), t(`lab.stage.${row.stage}`), row.tests.join(', '), handoffTime(row.since), row.minutes]);
  const body = doc.body;
  body.replaceChildren(
    el('h1', t(`${H}.title`)),
    el('p', [report.labName, t(`${H}.madeAtLine`, { time: handoffTime(report.madeAt) }), report.madeBy ? t(`${H}.madeByLine`, { name: report.madeBy }) : null].filter(Boolean).join(' · ')),
    el('p', t(`${H}.privacyNote`)),
    el('h2', t(`${H}.heading.waiting`, { count: report.waiting.length })),
    table(sampleHeaders, sampleBody(report.waiting), t(`${H}.none`)),
    el('h2', t(`${H}.heading.toRelease`, { count: report.toRelease.length })),
    table(sampleHeaders, sampleBody(report.toRelease), t(`${H}.none`)),
    el('h2', t(`${H}.heading.critical`, { count: report.criticalPending.length })),
    table(
      [t(`${H}.col.item`), t(`${H}.col.detail`), t(`${H}.col.since`), t(`${H}.col.minutes`)],
      report.criticalPending.map((row) => [row.orderCode ?? '—', `${row.testName}: ${row.valueLabel}`, handoffTime(row.since), row.minutes]),
      t(`${H}.none`)
    ),
    el('h2', t(`${H}.heading.instruments`, { count: report.instrumentsDown.length + report.qcFailedToday.length })),
    table(
      [t(`${H}.col.item`), t(`${H}.col.status`), t(`${H}.col.detail`)],
      [
        ...report.instrumentsDown.map((row) => [row.name, t(`lab.equipment.status.${row.status}`), [t(`lab.home.sections.${row.department}`), row.alert].filter(Boolean).join(' · ')]),
        ...report.qcFailedToday.map((row) => [row.instrumentName, t(`${H}.qcFailed`), t(`${H}.qcFailedDetail`, { lot: row.lotNumber, time: handoffTime(row.runAt) })]),
      ],
      t(`${H}.none`)
    ),
    el('h2', t(`${H}.section.imaging`)),
    el('p', t(`${H}.imagingLine`, report.imaging))
  );
  printWindow.focus();
  printWindow.print();
  return true;
};
