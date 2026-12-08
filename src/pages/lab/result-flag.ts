import type { LabPortalSample, LabResultFlag } from '../../hooks';

type SampleTest = LabPortalSample['tests'][number];

const NUMBER = /^[-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)$/;

const toNumber = (value: string | null | undefined): number | null => {
  const text = (value ?? '').trim();
  return NUMBER.test(text) ? Number(text) : null;
};

/**
 * QA-415: the flag the database will work out when the lab leaves it on "Auto"
 * (same rule as lab_record_item_result): H above the range, L below, N inside;
 * no range or not a number = no flag.
 */
export const autoResultFlag = (
  value: string,
  test: Pick<SampleTest, 'referenceMin' | 'referenceMax'>
): LabResultFlag | null => {
  const number = toNumber(value);
  const min = toNumber(test.referenceMin);
  const max = toNumber(test.referenceMax);
  if (number === null || (min === null && max === null)) return null;
  if (max !== null && number > max) return 'H';
  if (min !== null && number < min) return 'L';
  return 'N';
};

export const RESULT_FLAG_CHOICES: LabResultFlag[] = ['N', 'H', 'L', 'HH', 'LL'];

/** The flag the entry starts with: a saved critical flag is kept (the lab chose it), anything else is "Auto". */
export const initialFlagChoice = (test: Pick<SampleTest, 'flag'>): LabResultFlag | '' =>
  test.flag === 'HH' || test.flag === 'LL' ? test.flag : '';

export const resultFlagTone: Record<LabResultFlag, string> = {
  N: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  H: 'bg-amber-50 text-amber-700 ring-amber-200',
  L: 'bg-amber-50 text-amber-700 ring-amber-200',
  HH: 'bg-red-100 text-red-700 ring-red-200',
  LL: 'bg-red-100 text-red-700 ring-red-200',
};
