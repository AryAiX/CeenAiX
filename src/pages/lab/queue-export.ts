import type { TFunction } from 'i18next';
import type { LabPortalSample } from '../../hooks';
import { supabase } from '../../lib/supabase';
import { clinicDateKey, clinicTimeOfDay, clinicTodayKey } from '../../lib/clinic-booking-time';
import { downloadCsv, type CsvCell } from '../../lib/csv-export';
import { sampleStage } from './sample-stage';

/**
 * QA-607 (B-L01): the lab queue's department filter and CSV export.
 *
 * Departments come from the test catalogue (lab_test_catalog.category), not from guessing test
 * names (QA-398). The export is the rows the queue shows, recorded first in the audit log by
 * lab_record_queue_export (only orders of the caller's lab), then written formula-safe.
 */
export const DEPARTMENT_ALL = 'all';
/** Samples with a test that is not in the catalogue. */
export const DEPARTMENT_NONE = 'none';

export const sampleDepartments = (sample: LabPortalSample): string[] =>
  Array.from(new Set(sample.tests.map((test) => test.department ?? null).filter((value): value is string => Boolean(value))));

/** The departments in these samples (sorted), and whether any test is outside the catalogue. */
export const queueDepartments = (samples: readonly LabPortalSample[]): { departments: string[]; hasUncatalogued: boolean } => {
  const departments = new Set<string>();
  let hasUncatalogued = false;
  samples.forEach((sample) =>
    sample.tests.forEach((test) => {
      if (test.department) departments.add(test.department);
      else hasUncatalogued = true;
    })
  );
  return { departments: [...departments].sort((a, b) => a.localeCompare(b)), hasUncatalogued };
};

export const sampleMatchesDepartment = (sample: LabPortalSample, department: string): boolean => {
  if (department === DEPARTMENT_ALL) return true;
  if (department === DEPARTMENT_NONE) return sample.tests.some((test) => !test.department);
  return sample.tests.some((test) => test.department === department);
};

/** A catalogue category in the page language (the raw name when there is no translation). */
export const departmentLabel = (department: string, t: TFunction): string =>
  department === DEPARTMENT_NONE
    ? t('lab.queueExport.departmentNone')
    : t(`lab.departments.${department.replace(/[^a-z0-9]+/g, '_')}`, {
        defaultValue: department.charAt(0).toUpperCase() + department.slice(1),
      });

const clinicDateTime = (value: string | null | undefined): string =>
  value ? `${clinicDateKey(value)} ${clinicTimeOfDay(value)}` : '';

export const labQueueExportTable = (samples: readonly LabPortalSample[], t: TFunction): CsvCell[][] => {
  const C = 'lab.queueExport.col';
  return [
    [
      t(`${C}.order`),
      t(`${C}.patient`),
      t(`${C}.age`),
      t(`${C}.gender`),
      t(`${C}.doctor`),
      t(`${C}.clinic`),
      t(`${C}.tests`),
      t(`${C}.departments`),
      t(`${C}.priority`),
      t(`${C}.stage`),
      t(`${C}.orderedAt`),
      t(`${C}.receivedAt`),
      t(`${C}.tatMinutes`),
      t(`${C}.technician`),
    ],
    ...samples.map((sample): CsvCell[] => [
      sample.orderCode,
      sample.patientName,
      sample.patientAge,
      sample.patientGender,
      sample.doctorName,
      sample.clinicName,
      sample.testNames.join('; '),
      sampleDepartments(sample)
        .map((department) => departmentLabel(department, t))
        .join('; '),
      t(`lab.priority.${sample.priority}`),
      t(`lab.stage.${sampleStage(sample)}`),
      clinicDateTime(sample.orderedAt),
      clinicDateTime(sample.receivedAt),
      sample.tatMinutes,
      sample.technicianName,
    ]),
  ];
};

export const labQueueFileName = (labSlug: string | null | undefined, now: Date = new Date()): string => {
  const slug = (labSlug ?? '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return `lab-queue${slug ? `-${slug}` : ''}-${clinicTodayKey(now)}.csv`;
};

/** Records the export (audited, own lab's orders only), then downloads the file. */
export async function exportLabQueue(
  samples: readonly LabPortalSample[],
  labSlug: string | null | undefined,
  t: TFunction
): Promise<number> {
  const { data, error } = await supabase.rpc('lab_record_queue_export', { p_order_ids: samples.map((sample) => sample.id) });
  if (error) throw error;
  downloadCsv(labQueueFileName(labSlug), labQueueExportTable(samples, t));
  return typeof data === 'number' ? data : samples.length;
}

/** Plain messages for a refused export; the raw error goes to the console only. */
export const queueExportErrorKey = (error: unknown): string => {
  const raw = error as { code?: string; message?: string } | null;
  if (raw?.code === '42501' || (raw?.message ?? '').includes('not a member of any lab')) return 'lab.queueExport.noPermission';
  return 'lab.queueExport.failed';
};
