/** QA-428: the QC run form's limits, values and number parsing. */
/** Same limits as lab_log_qc_run (QA-424). */
export const LAB_QC_LOT_MAX_LENGTH = 60;
export const LAB_QC_UNIT_MAX_LENGTH = 20;
export const LAB_QC_NUMBER_MAX_LENGTH = 15;

export const LAB_QC_LEVELS = ['Level 1', 'Level 2', 'Level 3'] as const;
export type QcStatus = 'passed' | 'warning' | 'failed';
export const QC_STATUSES: QcStatus[] = ['passed', 'warning', 'failed'];

/** Stored result label (data, kept in English like the existing runs). */
export const QC_RESULT_LABEL: Record<QcStatus, string> = {
  passed: 'Within acceptable range',
  warning: 'Borderline — monitor closely',
  failed: 'Outside acceptable range',
};

export type QcLogInput = {
  instrumentName: string;
  department: 'laboratory';
  lotNumber: string;
  levelLabel: string;
  resultLabel: string;
  status: QcStatus;
  resultValue: number | null;
  targetValue: number | null;
  sdValue: number | null;
  unit: string | null;
};

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** '' → null; "4.2", "٤٫٢" → 4.2; anything else → NaN. */
export const parseQcNumber = (raw: string): number | null => {
  const text = raw
    .trim()
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
    .replace('٫', '.');
  if (!text) return null;
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
};
